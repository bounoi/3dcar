/**
 * 赛道视觉：全部由 BoxGeometry 拼装，不加载外部模型/贴图。
 * 只读 track 对象的数据，不反向写 track 状态。
 *
 * 坐标约定与 sim 一致：XZ 平面，y 向上；路面 y=0.05，护栏 y=0.4，
 * 检查点门沿赛道方向（dir=(dx,0,dz)）垂直于行进方向摆放。
 */
import * as THREE from 'three';

const COLOR_ROAD = 0x383840;         // 深灰沥青
const COLOR_RAIL_A = 0x4fc3f7;       // 青色护栏（都市感）
const COLOR_RAIL_B = 0xffb74d;       // 橙色护栏（交替）
const COLOR_GATE_IDLE = 0x3a4050;    // 未激活检查点：暗灰
const COLOR_GATE_ACTIVE = 0xffd54f;  // 当前目标：高亮黄
const COLOR_GATE_DONE = 0x22304a;    // 已通过：更暗

export function createTrackMesh(track, scene) {
  const group = new THREE.Group();

  // ====================================================================
  // 分支：测试平面地图（hasFence === false）
  // 不生成围栏/检查点/起终点线，只放一个大地面 + 出生点周围的参照方块。
  // 十一城分支（下方 hasFence === true）代码完全不变。
  // ====================================================================
  if (track.mapMeta && track.mapMeta.hasFence === false) {
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(400, 400),
      new THREE.MeshStandardMaterial({ color: 0x2b2b33, roughness: 0.95 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.01;
    group.add(ground);

    // 出生点周围 100m 半径内每 20m 一圈参照方块（感知速度与位置）
    const refGeo = new THREE.BoxGeometry(1, 1, 1);
    const refMatA = new THREE.MeshStandardMaterial({ color: COLOR_RAIL_A, roughness: 0.8 });
    const refMatB = new THREE.MeshStandardMaterial({ color: COLOR_RAIL_B, roughness: 0.8 });
    const spawn = track.getSpawn();
    for (let ring = 20; ring <= 100; ring += 20) {
      const count = Math.floor((2 * Math.PI * ring) / 20);
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2;
        const block = new THREE.Mesh(refGeo, i % 2 === 0 ? refMatA : refMatB);
        block.position.set(
          spawn.position.x + Math.cos(a) * ring,
          0.5,
          spawn.position.z + Math.sin(a) * ring,
        );
        group.add(block);
      }
    }

    scene.add(group);
    return {
      group,
      highlightCheckpoint() {}, // 空实现：测试地图无检查点
      dispose() { disposeGroup(group); },
    };
  }

  // ====================================================================
  // 十一城分支（hasFence !== false）：以下所有代码保持原样
  // ====================================================================

  // ---------- 路面：每个路径段一个细长 Box + 每个节点一个方块接头（无缝） ----------
  // ★ 几何朝向：seg 绕 Y 旋转 -atan2(dz,dx) 后，局部 +X 对齐“段方向”，
  //   因此 BoxGeometry 的 X 尺寸必须是【段长】、Z 尺寸必须是【路宽】。
  //   （旧代码把两者写反，导致实际路宽≈段长 5~10m，而非设定的 12m。）
  // ★ 相邻直段在弯道外侧会留下三角形缝隙：在每个路径节点补一个 width×width 的
  //   方块接头（同样高 0.1、同 y=0.05），让路面首尾相接、转角不留缝。
  const roadMat = new THREE.MeshStandardMaterial({ color: COLOR_ROAD, roughness: 0.95, metalness: 0 });
  const path = track.path;
  const n = path.length;
  const halfW = track.width / 2;
  for (let i = 0; i < n; i++) {
    const a = path[i];
    const b = path[(i + 1) % n];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    const seg = new THREE.Mesh(new THREE.BoxGeometry(len + 0.1, 0.1, track.width), roadMat);
    seg.position.set((a.x + b.x) / 2, 0.05, (a.z + b.z) / 2);
    seg.rotation.y = -Math.atan2(dz, dx); // 局部 +X 对齐段方向
    group.add(seg);
    // 节点接头：方块覆盖转角外侧，保证连续无缝
    const joint = new THREE.Mesh(new THREE.BoxGeometry(track.width, 0.1, track.width), roadMat);
    joint.position.set(a.x, 0.05, a.z);
    group.add(joint);
  }

  // ---------- 线性围栏（本轮替换原低矮方块护栏）----------
  // 方案 1 + InstancedMesh：每路径段每侧 1 个细长 Box（厚 0.08、高 0.8、长度=段长），
  // 首尾相接形成连续栏杆；2×n 个实例合并为 1 次 draw call。
  // 碰撞仍由 sim/track.js 按 path + halfWidth 处理，render 层不参与。
  const railGeo = new THREE.BoxGeometry(1, 0.8, 0.08); // 长度沿 X（实例按段长缩放），厚 0.08 沿 Z
  const railMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0.2 });
  const railCount = n * 2;
  const railMesh = new THREE.InstancedMesh(railGeo, railMat, railCount);
  railMesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  const dummy = new THREE.Object3D();
  const railColorA = new THREE.Color(COLOR_RAIL_A);
  const railColorB = new THREE.Color(COLOR_RAIL_B);
  let ri = 0;
  for (let i = 0; i < n; i++) {
    const a = path[i];
    const b = path[(i + 1) % n];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.01) continue;
    const ux = dx / len, uz = dz / len;
    const nx = uz, nz = -ux;                       // 左侧法线
    const angle = -Math.atan2(dz, dx);             // 局部 +X 对齐段方向
    for (const side of [-1, 1]) {
      dummy.position.set(
        (a.x + b.x) / 2 + nx * side * (track.halfWidth + 0.08),
        0.4,
        (a.z + b.z) / 2 + nz * side * (track.halfWidth + 0.08),
      );
      dummy.rotation.set(0, angle, 0);
      // 几何长度沿局部 X，按段长缩放并略加长以消除相邻段之间的缝隙
      dummy.scale.set(len + 0.1, 1, 1);
      dummy.updateMatrix();
      railMesh.setMatrixAt(ri, dummy.matrix);
      railMesh.setColorAt(ri, i % 2 === 0 ? railColorA : railColorB);
      ri++;
    }
  }
  railMesh.count = ri;
  railMesh.instanceMatrix.needsUpdate = true;
  if (railMesh.instanceColor) railMesh.instanceColor.needsUpdate = true;
  railMesh.frustumCulled = false;
  group.add(railMesh);

  // 可选：每 9 米一根细立柱，增强“围栏”感（第二个 InstancedMesh，仍只 1 次 draw call）
  const postGeo = new THREE.BoxGeometry(0.1, 0.9, 0.1);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x9fd8e8, roughness: 0.6 });
  const postList = [];
  for (let i = 0; i < n; i++) {
    const a = path[i];
    const b = path[(i + 1) % n];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.01) continue;
    const ux = dx / len, uz = dz / len;
    const nx = uz, nz = -ux;
    const steps = Math.max(1, Math.floor(len / 9));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const cx = a.x + dx * t;
      const cz = a.z + dz * t;
      for (const side of [-1, 1]) {
        postList.push({
          x: cx + nx * side * (track.halfWidth + 0.08),
          z: cz + nz * side * (track.halfWidth + 0.08),
        });
      }
    }
  }
  const postMesh = new THREE.InstancedMesh(postGeo, postMat, postList.length);
  postList.forEach((p, idx) => {
    dummy.position.set(p.x, 0.45, p.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    postMesh.setMatrixAt(idx, dummy.matrix);
  });
  postMesh.instanceMatrix.needsUpdate = true;
  postMesh.frustumCulled = false;
  group.add(postMesh);

  // ---------- 检查点门：两根立柱 + 一根横梁 ----------
  const gateMats = track.checkpoints.map(() =>
    new THREE.MeshBasicMaterial({ color: COLOR_GATE_IDLE }));
  const pillarGeo = new THREE.BoxGeometry(0.3, 2.4, 0.3);
  const beamGeo = new THREE.BoxGeometry(0.3, 0.3, track.width * 0.8);
  const gatePivots = [];
  for (const cp of track.checkpoints) {
    const pivot = new THREE.Group();
    // 门的中心在 cp.position，绕 Y 旋转使局部 Z 轴沿“门的宽度方向”
    // dir=(dx,dz)，宽度方向 right=(dz,-dx)；Three 绕 Y 角 θ 把局部 +Z 映到 (sinθ,0,cosθ)
    // 要等于 (dz,-dx) → sinθ=dz, cosθ=-dx → θ = atan2(dz, -dx)
    pivot.position.set(cp.position.x, 0, cp.position.z);
    pivot.rotation.y = Math.atan2(cp.direction.z, -cp.direction.x);
    const hw = cp.halfWidth;
    const left = new THREE.Mesh(pillarGeo, gateMats[cp.index]);
    left.position.set(0, 1.2, hw);
    const right = new THREE.Mesh(pillarGeo, gateMats[cp.index]);
    right.position.set(0, 1.2, -hw);
    const beam = new THREE.Mesh(beamGeo, gateMats[cp.index]);
    beam.position.set(0, 2.4, 0);
    pivot.add(left, right, beam);
    group.add(pivot);
    gatePivots.push(pivot);
  }

  // ---------- 起终点格纹线：横向排布的小黑白方块 ----------
  const sf = track.startFinish;
  const cellGeo = new THREE.BoxGeometry(0.6, 0.02, 0.6);
  const whiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const blackMat = new THREE.MeshBasicMaterial({ color: 0x101014 });
  const sfPivot = new THREE.Group();
  sfPivot.position.set(sf.position.x, 0.12, sf.position.z);
  sfPivot.rotation.y = Math.atan2(sf.direction.z, -sf.direction.x); // 局部 Z 沿门宽方向
  const cols = Math.floor((sf.halfWidth * 2) / 0.6);
  for (let i = 0; i < cols; i++) {
    for (let row = 0; row < 2; row++) {
      const cell = new THREE.Mesh(cellGeo, (i + row) % 2 ? whiteMat : blackMat);
      cell.position.set(row === 0 ? -0.3 : 0.3, 0, -sf.halfWidth + 0.3 + i * 0.6);
      sfPivot.add(cell);
    }
  }
  group.add(sfPivot);

  scene.add(group);

  let currentIndex = -1;
  /** 每帧调用：高亮当前目标检查点，已通过的点变暗 */
  function highlightCheckpoint(index) {
    if (index === currentIndex) return;
    currentIndex = index;
    track.checkpoints.forEach((cp, i) => {
      // 通过“索引小于当前目标”粗略判断已通过（CP0 在最后时特殊处理）
      const done = i !== index && ((index === 0 && i > 0) || (index > 0 && i < index));
      gateMats[i].color.setHex(i === index ? COLOR_GATE_ACTIVE : done ? COLOR_GATE_DONE : COLOR_GATE_IDLE);
    });
  }

  return {
    group,
    highlightCheckpoint,
    /** 切图时释放本 group 的几何与材质，避免内存泄漏 */
    dispose() { disposeGroup(group); },
  };
}

/** 递归释放 group 内所有几何与材质（同一几何/材质被多对象共享时可安全重复 dispose） */
function disposeGroup(group) {
  group.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) m.dispose();
    }
  });
}
