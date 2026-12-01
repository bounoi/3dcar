/**
 * 小地图：独立 2D canvas（不参与 Three.js 渲染），固定 200×200 CSS 像素。
 * 仅当 mapMeta.hasMinimap === true 时显示（由 main.js 控制可见性）。
 *
 * ★ 世界坐标 → canvas 坐标映射约定（写死，勿随意翻转）：
 *   bbox = path 的 (minX,maxX,minZ,maxZ)，留 10% 边距后等比缩放到内容区；
 *   canvasX = pad + (worldX - minX) / (maxX-minX) * contentW;
 *   canvasY = pad + (worldZ - minZ) / (maxZ-minZ) * contentH;
 *   本游戏俯视时 +z 朝屏幕“下方”，与 canvasY 向下一致，因此【不翻转 y】。
 *   车辆朝向：sim 的 forward=(cos yaw, sin yaw)；canvas 中 +x 向右、+y(=+z)向下，
 *   故箭头直接画成指向 (cos yaw, sin yaw)，无需额外负号。
 *
 * 性能：赛道轮廓预渲染到离屏 canvas，update 时先 drawImage 再叠加车辆/检查点。
 */
export function createMinimap(track, root = document.getElementById('hud-root')) {
  const SIZE = 200;
  const PAD = 16;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;bottom:16px;right:16px;'
    + `width:${SIZE}px;height:${SIZE}px;border-radius:10px;`
    + 'border:1px solid rgba(120,140,180,0.6);background:rgba(16,16,24,0.78);z-index:10;';
  canvas.width = SIZE * dpr;
  canvas.height = SIZE * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  root?.appendChild(canvas);

  // 离屏轮廓缓存
  const bg = document.createElement('canvas');
  bg.width = SIZE * dpr;
  bg.height = SIZE * dpr;
  const bgctx = bg.getContext('2d');
  bgctx.scale(dpr, dpr);

  let bbox = null;
  let currentTrack = null;

  /** 根据当前 track 重算 bbox 与轮廓缓存（切图时调用） */
  function setTrack(newTrack) {
    currentTrack = newTrack;
    const pts = newTrack.path || [];
    if (!pts.length) {
      bbox = { minX: -1, maxX: 1, minZ: -1, maxZ: 1 };
    } else {
      bbox = {
        minX: Math.min(...pts.map(p => p.x)),
        maxX: Math.max(...pts.map(p => p.x)),
        minZ: Math.min(...pts.map(p => p.z)),
        maxZ: Math.max(...pts.map(p => p.z)),
      };
    }
    // 避免除零
    if (bbox.maxX === bbox.minX) { bbox.minX -= 1; bbox.maxX += 1; }
    if (bbox.maxZ === bbox.minZ) { bbox.minZ -= 1; bbox.maxZ += 1; }
    rebuildBackground();
  }

  function toCanvas(worldX, worldZ) {
    const content = SIZE - PAD * 2;
    const sx = content / (bbox.maxX - bbox.minX);
    const sz = content / (bbox.maxZ - bbox.minZ);
    const scale = Math.min(sx, sz); // 等比缩放，居中留白
    const usedW = (bbox.maxX - bbox.minX) * scale;
    const usedH = (bbox.maxZ - bbox.minZ) * scale;
    const ox = PAD + (content - usedW) / 2;
    const oy = PAD + (content - usedH) / 2;
    return {
      x: ox + (worldX - bbox.minX) * scale,
      y: oy + (worldZ - bbox.minZ) * scale, // +z 向下，不翻转
    };
  }

  /** 预渲染：深色圆角背景 + 赛道折线 + 起终点线段 */
  function rebuildBackground() {
    bgctx.clearRect(0, 0, SIZE, SIZE);
    // 背景（canvas 自带圆角边框，这里再填一层深色）
    bgctx.fillStyle = 'rgba(16,16,24,0.78)';
    bgctx.fillRect(0, 0, SIZE, SIZE);

    const pts = currentTrack.path || [];
    if (pts.length >= 2) {
      bgctx.strokeStyle = '#b8c4d8';
      bgctx.lineWidth = 3;
      bgctx.lineJoin = 'round';
      bgctx.beginPath();
      pts.forEach((p, i) => {
        const c = toCanvas(p.x, p.z);
        if (i === 0) bgctx.moveTo(c.x, c.y); else bgctx.lineTo(c.x, c.y);
      });
      bgctx.closePath();
      bgctx.stroke();
    }

    // 起终点：垂直于方向的白色小线段
    const sf = currentTrack.startFinish;
    if (sf) {
      const c = toCanvas(sf.position.x, sf.position.z);
      const perp = { x: sf.direction.z, z: -sf.direction.x }; // 门宽方向
      const half = 6;
      bgctx.strokeStyle = '#ffffff';
      bgctx.lineWidth = 3;
      bgctx.beginPath();
      bgctx.moveTo(c.x - perp.x * half, c.y - perp.z * half);
      bgctx.lineTo(c.x + perp.x * half, c.y + perp.z * half);
      bgctx.stroke();
    }
  }

  /** 每帧：drawImage 背景 + 当前目标检查点 + 车辆箭头 */
  function update(vehicleState, lapTimer) {
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.drawImage(bg, 0, 0, SIZE, SIZE);

    // 当前目标检查点高亮（黄色圆点）
    if (lapTimer && currentTrack.checkpoints && currentTrack.checkpoints.length) {
      const idx = lapTimer.getState().nextCheckpointIndex;
      const cp = currentTrack.checkpoints[idx];
      if (cp) {
        const c = toCanvas(cp.position.x, cp.position.z);
        ctx.fillStyle = '#ffd54f';
        ctx.beginPath();
        ctx.arc(c.x, c.y, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 车辆：亮橙色三角箭头，指向 forward=(cos yaw, sin yaw)
    if (vehicleState) {
      const c = toCanvas(vehicleState.x, vehicleState.z);
      const a = vehicleState.yaw || 0;
      const dx = Math.cos(a);
      const dy = Math.sin(a); // +z 向下，与 canvas y 一致
      const px = -dy, py = dx; // 垂直方向
      const tip = 7, back = 4, half = 4;
      ctx.fillStyle = '#ff9100';
      ctx.beginPath();
      ctx.moveTo(c.x + dx * tip, c.y + dy * tip);
      ctx.lineTo(c.x - dx * back + px * half, c.y - dy * back + py * half);
      ctx.lineTo(c.x - dx * back - px * half, c.y - dy * back - py * half);
      ctx.closePath();
      ctx.fill();
    }
  }

  function setVisible(v) { canvas.style.display = v ? '' : 'none'; }

  setTrack(track); // 初始化 bbox 与背景
  return { element: canvas, update, setTrack, setVisible };
}
