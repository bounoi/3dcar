/**
 * 十一城风格方块赛道（纯逻辑，不 import Three.js / 不碰 DOM）
 *
 * 坐标约定与 sim/vehicle.js 完全一致：
 *   - 平面 XZ，点为 {x, z}；yaw = atan2(dir.z, dir.x)（forward=(cos yaw, sin yaw)）。
 *   - 路径点按行驶顺序排列，闭合（最后一点接回第 0 点，不重复首点）。
 *
 * 数据来源：手写 26 个控制点 → 闭合 Catmull-Rom 样条密采样 → 按曲率自适应抽稀。
 * 段落节奏：底部长直道（起终点）→ 3 个串联 U 弯 + 短直道（前半段“手指”）
 *           → 顶部直道 → 2 个 90° 折角 + 左侧回程直道（后半段捷径区）→ 回到起点。
 * 路宽 16m（约四台大脚车并排），U 弯半径约 13m，总长约 890m。
 */

export const TRACK_WIDTH = 16;                 // 赛道总宽度（米）：约四台车宽（单车视觉宽约 2.5m，按 4m/车道计）
export const CAR_HALF_WIDTH = 1.0;             // 方块车半宽（车身 1.8m，留余量）
export const CHECKPOINT_WIDTH_RATIO = 0.8;     // 检查点门宽 = 0.8 × 路宽

// 控制点（闭合环，行驶顺序）
const CONTROL_POINTS = [
  [0, 0], [40, 0], [70, 0],          // 起终点直道，向 +X
  [83, 13], [70, 26],                // U 弯 1（右端，掉头向 -X）
  [40, 26], [-40, 26], [-70, 26],    // 中段直道
  [-83, 39], [-70, 52],              // U 弯 2（左端，掉头向 +X）
  [-40, 52], [40, 52], [70, 52],     // 中段直道
  [83, 65], [70, 78],                // U 弯 3（右端，掉头向 -X）
  [40, 78], [-40, 78], [-70, 78],    // 顶部直道
  [-88, 78], [-95, 60], [-95, 20], [-95, -10], // 两个 90° 折角 + 左侧回程直道
  [-80, -20], [-40, -20], [-20, -12],           // 底部左侧回到起点
];

// 检查点锚点（U 弯出口必须有门，防止抄近道）；最终按路径索引重新排序
const CHECKPOINT_ANCHORS = [
  [0, 0],        // CP0 起终点
  [70, 26],      // CP1 U 弯 1 出口
  [-70, 52],     // CP2 U 弯 2 出口
  [70, 78],      // CP3 U 弯 3 出口
  [-70, 78],     // CP4 顶部直道末端
  [-95, 20],     // CP5 回程直道中段
  [-40, -20],    // CP6 回到起点前的最后折角
];

function dist2(a, b) {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return dx * dx + dz * dz;
}

/** 闭合 Catmull-Rom 插值：p0/p1/p2/p3 为四点，t∈[0,1) */
function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  const f = (a, b, c, d) =>
    0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
  return {
    x: f(p0.x, p1.x, p2.x, p3.x),
    z: f(p0.z, p1.z, p2.z, p3.z),
  };
}

/** 生成中心线路径点（弯道 5m、直道 10m 自适应密度） */
function buildPath() {
  const cps = CONTROL_POINTS.map(([x, z]) => ({ x, z }));
  const n = cps.length;
  const SUB = 40;
  const dense = [];
  for (let i = 0; i < n; i++) {
    const p0 = cps[(i - 1 + n) % n];
    const p1 = cps[i];
    const p2 = cps[(i + 1) % n];
    const p3 = cps[(i + 2) % n];
    for (let s = 0; s < SUB; s++) {
      dense.push(catmullRom(p0, p1, p2, p3, s / SUB));
    }
  }

  const m = dense.length;
  // 曲率估计：比较前后各 3 个密集采样点的方向夹角
  const curved = new Array(m).fill(false);
  for (let i = 0; i < m; i++) {
    const a = dense[(i - 3 + m) % m];
    const b = dense[i];
    const c = dense[(i + 3) % m];
    const v1x = b.x - a.x, v1z = b.z - a.z;
    const v2x = c.x - b.x, v2z = c.z - b.z;
    const dot = (v1x * v2x + v1z * v2z) /
      (Math.hypot(v1x, v1z) * Math.hypot(v2x, v2z) || 1);
    curved[i] = Math.acos(Math.max(-1, Math.min(1, dot))) > 0.22; // ≈12.6°
  }

  const path = [dense[0]];
  let acc = 0;
  for (let i = 1; i < m; i++) {
    acc += Math.sqrt(dist2(dense[i - 1], dense[i]));
    const spacing = curved[i] ? 5 : 10;
    if (acc >= spacing) {
      path.push(dense[i]);
      acc = 0;
    }
  }
  return path;
}

/**
 * 十一城赛道构造（原 createTrack 的行为原样封装，路径/检查点/碰撞参数一字不改）。
 * mapMeta 从地图配置透传，供下游决定碰撞/圈速/小地图。
 */
export function createShiyichengTrack(mapMeta = {}) {
  const path = buildPath();
  const width = TRACK_WIDTH;
  const halfWidth = width / 2;
  const cpHalfWidth = width * CHECKPOINT_WIDTH_RATIO / 2;

  // 累计弧长（cum[i] 为 path[0]→path[i] 的长度，total 含闭合段）
  const cum = [0];
  for (let i = 1; i < path.length; i++) {
    cum[i] = cum[i - 1] + Math.sqrt(dist2(path[i - 1], path[i]));
  }
  const totalLength = cum[cum.length - 1] + Math.sqrt(dist2(path[path.length - 1], path[0]));

  /**
   * 最近点查询：返回中心线上距 (x,z) 最近的点、距离、所在段与进度。
   * 遍历所有段（~120 段），每帧一次开销可忽略。
   */
  function nearestOnPath(x, z) {
    let best = { dist2: Infinity, x: 0, z: 0, segIndex: 0, t: 0 };
    const n = path.length;
    for (let i = 0; i < n; i++) {
      const a = path[i];
      const b = path[(i + 1) % n];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / len2));
      const px = a.x + t * dx;
      const pz = a.z + t * dz;
      const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
      if (d2 < best.dist2) {
        const segLen = Math.sqrt(len2);
        best = {
          dist2: d2,
          x: px,
          z: pz,
          segIndex: i,
          t,
          progress: (cum[i] + t * segLen) / totalLength,
        };
      }
    }
    best.distance = Math.sqrt(best.dist2);
    return best;
  }

  // ---------- 检查点：按锚点找最近路径索引，再按路径顺序编号 ----------
  const rawCps = CHECKPOINT_ANCHORS.map(([ax, az]) => {
    let idx = 0;
    let best = Infinity;
    for (let i = 0; i < path.length; i++) {
      const d = dist2(path[i], { x: ax, z: az });
      if (d < best) { best = d; idx = i; }
    }
    const prev = path[(idx - 1 + path.length) % path.length];
    const next = path[(idx + 1) % path.length];
    let dx = next.x - prev.x;
    let dz = next.z - prev.z;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len; dz /= len;
    return { index: idx, position: { x: path[idx].x, z: path[idx].z }, direction: { x: dx, z: dz }, halfWidth: cpHalfWidth };
  }).sort((a, b) => a.index - b.index);

  const checkpoints = rawCps.map((cp, i) => ({ ...cp, index: i }));
  const startFinish = { ...checkpoints[0] };

  /** 出生点：起终点后方 8m，朝向赛道前进方向（vehicle 的 yaw 约定） */
  function getSpawn() {
    const d = startFinish.direction;
    return {
      position: {
        x: startFinish.position.x - d.x * 8,
        z: startFinish.position.z - d.z * 8,
      },
      yaw: Math.atan2(d.z, d.x),
    };
  }

  /** 把车辆放到出生点（sim 层直接写 vehicle 对象，供 R 复位调用） */
  function applySpawn(vehicle) {
    const spawn = getSpawn();
    vehicle.x = spawn.position.x;
    vehicle.z = spawn.position.z;
    vehicle.yaw = spawn.yaw;
    vehicle.vx = 0;
    vehicle.vz = 0;
  }

  function getNearestProgress(x, z) {
    return nearestOnPath(x, z).progress;
  }

  function isOnTrack(x, z) {
    return nearestOnPath(x, z).distance <= halfWidth;
  }

  /**
   * 撞墙挡回：若车心到中心线距离超过 halfWidth - carHalfWidth，
   * 沿法线推回边界内；把向外的速度分量反射 (-0.2) 并对整体速度轻微衰减。
   * @returns {boolean} 是否发生了碰撞（可用于音效/HUD）
   */
  function resolveCollision(vehicle, carHalfWidth = CAR_HALF_WIDTH) {
    const near = nearestOnPath(vehicle.x, vehicle.z);
    const limit = halfWidth - carHalfWidth;
    if (near.distance <= limit) return false;

    let nx = vehicle.x - near.x;
    let nz = vehicle.z - near.z;
    const len = Math.hypot(nx, nz) || 1;
    nx /= len; nz /= len; // 由中心线指向车外侧的单位法线

    // 推回边界内（贴着护栏）
    vehicle.x = near.x + nx * limit;
    vehicle.z = near.z + nz * limit;

    // 向外速度分量：置零并反向 0.2 倍；向内分量保留
    const vOut = vehicle.vx * nx + vehicle.vz * nz;
    if (vOut > 0) {
      vehicle.vx -= vOut * nx * 1.2;
      vehicle.vz -= vOut * nz * 1.2;
    }
    // 撞墙整体失速
    vehicle.vx *= 0.85;
    vehicle.vz *= 0.85;
    return true;
  }

  return {
    path,
    width,
    halfWidth,
    checkpoints,
    startFinish,
    totalLength,
    getSpawn,
    applySpawn,
    getNearestProgress,
    isOnTrack,
    nearestOnPath,
    resolveCollision,
    // 地图元信息（由 maps.js 透传；缺省时按十一城语义兜底为 true）
    mapMeta: {
      hasFence: mapMeta.hasFence ?? true,
      hasLapTimer: mapMeta.hasLapTimer ?? true,
      hasMinimap: mapMeta.hasMinimap ?? true,
    },
  };
}

/** 兼容旧调用名（main.js 等外部代码若仍引用 createTrack） */
export const createTrack = createShiyichengTrack;

/**
 * 测试平面地图：结构与十一城一致（字段齐全），但无围栏、无碰撞、无检查点。
 * - path：300×300 闭合矩形（仅提供 spawn / getNearestProgress 兜底，不画路面）。
 * - width/halfWidth：400/200，保证 isOnTrack 恒为 true（车可在任意位置自由驾驶）。
 * - checkpoints：空；startFinish：null；resolveCollision 为空操作。
 * - getSpawn：矩形中心附近，朝 +X（与 yaw 约定一致）。
 */
export function createTestFlatTrack(mapMeta = {}) {
  const S = 150; // 矩形半边长 → 300×300m
  const path = [
    { x: -S, z: -S }, { x: S, z: -S },
    { x: S, z: S }, { x: -S, z: S },
  ];
  const width = 400;
  const halfWidth = 200;
  const noopCollision = () => false;

  return {
    path,
    width,
    halfWidth,
    checkpoints: [],
    startFinish: null,
    totalLength: S * 8,
    getSpawn() {
      return { position: { x: 0, z: 0 }, yaw: 0 }; // 中心，朝 +X
    },
    applySpawn(vehicle) {
      vehicle.x = 0; vehicle.z = 0; vehicle.yaw = 0;
      vehicle.vx = 0; vehicle.vz = 0;
    },
    getNearestProgress() { return 0; },
    isOnTrack() { return true; }, // 测试平面无边界，永远在赛道内
    nearestOnPath(x, z) {
      return { dist2: 0, distance: 0, x, z, segIndex: 0, t: 0, progress: 0 };
    },
    resolveCollision: noopCollision, // 不挡回、不减速
    mapMeta: {
      hasFence: mapMeta.hasFence ?? false,
      hasLapTimer: mapMeta.hasLapTimer ?? false,
      hasMinimap: mapMeta.hasMinimap ?? false,
    },
  };
}
