/**
 * 漂移胎痕：InstancedMesh 实现，零 shader 依赖。
 *
 * 设计：
 *   - 600 个实例容量，左右两条痕迹各自独立环形写入（互不干扰）。
 *   - 基础几何 PlaneGeometry(1,1) 绕 X 轴 -90° 平躺在地面（法线 +Y）。
 *   - 材质 MeshBasicMaterial 深灰、不透明、depthWrite=false（避免与地面 z-fighting；
 *     靠把缩放设为 0 来隐藏实例，避免 alpha 混合的复杂度）。
 *   - update(now) 只遍历活跃实例回收超龄段，见下方环形区间说明。
 *
 * 坐标约定：世界 XZ 平面，y 向上；段中心 y=0.02 抬升防 z-fighting。
 * 本模块只做视觉，不 import sim，不写回 sim 状态。
 */
import * as THREE from 'three';

export const SKID_CAPACITY = 600;          // 总容量（左右各 300）
export const SKID_LIFETIME = 4.0;          // 默认生命周期（秒），可在调参面板中修改
export const SKID_WIDTH = 0.25;            // 段宽（米）
// 最小段长（米）：只用于避免零长度实例；位移不足时【保留 last 累积到下一帧】，
// 绝不能丢弃这段位移，否则低速/高转向速率时会出现断缝。
export const MIN_SEGMENT_LENGTH = 0.08;
// 抬升高度（米）：路面 Box 高 0.1、中心 y=0.05 → 顶面 y=0.10；
// 胎痕必须高于 0.10 才不会被路面遮住（原 0.02 会把胎痕埋在路面下方，看不见）。
// 测试平面地图的地面在 y=-0.01，0.12 同样在其上方。
export const SKID_Y = 0.12;

const HIDDEN_SCALE = new THREE.Vector3(0, 0, 0);

export function createSkidmarks(scene) {
  // ---- 几何：平面平躺，法线朝 +Y ----
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.rotateX(-Math.PI / 2);

  const material = new THREE.MeshBasicMaterial({
    color: 0x1a1a1a,
    transparent: false,
    // 关键：必须写深度，否则后续渲染的路面会直接盖掉胎痕
    // （路面 Box 顶面 y=0.10，胎痕 y=0.12，本应可见；但 depthWrite=false 时
    //  胎痕不写深度缓冲，后画的路面不受深度测试阻挡，就把胎痕覆盖了）。
    depthWrite: true,
  });

  const mesh = new THREE.InstancedMesh(geometry, material, SKID_CAPACITY);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false; // 实例矩阵频繁变动，关掉视锥剔除避免闪烁
  // 关键：强制在路面之后渲染（路面 renderOrder 默认 0）。
  // 双保险：即使将来有材质排序变化，胎痕也始终画在路面之上。
  mesh.renderOrder = 10;
  scene.add(mesh);
  const group = mesh; // 对外暴露（main.js 用它加入 scene 的场景已 add）

  // ---- 两条独立环形队列 ----
  const lanes = [0, 1].map(() => ({
    writeIndex: 0,
    count: 0,
    // -Infinity 表示该槽位为空；写入段时才填真实的 birthTime
    birth: new Float64Array(SKID_CAPACITY / 2).fill(-Infinity),
    last: null,          // THREE.Vector3，上一帧后轮世界坐标
  }));
  const PER_LANE = SKID_CAPACITY / 2;

  // 生命周期（秒），可由调参面板通过 setSkidLifetime 实时修改
  let currentLifetime = SKID_LIFETIME;

  // 复用的临时对象，避免每帧分配
  const dummy = new THREE.Object3D();
  const dir = new THREE.Vector3();
  const center = new THREE.Vector3();
  const color = new THREE.Color();

  // 全部初始化为 0 缩放（不可见）
  function hideAll() {
    dummy.position.set(0, 0, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.copy(HIDDEN_SCALE);
    dummy.updateMatrix();
    for (let i = 0; i < SKID_CAPACITY; i++) mesh.setMatrixAt(i, dummy.matrix);
    mesh.instanceMatrix.needsUpdate = true;
  }
  hideAll();

  /** 写入一段胎痕：prev → curr 构成一段，中心在两者中点，+X 对齐 dir */
  function writeSegment(laneIndex, prev, curr, now, driftIntensity) {
    const lane = lanes[laneIndex];
    const idx = lane.writeIndex; // 0..PER_LANE-1，映射到实例索引时加 laneIndex*PER_LANE

    dir.subVectors(curr, prev);
    const len = Math.hypot(dir.x, dir.z);
    if (len < 1e-4) return; // 零长度不写

    center.addVectors(prev, curr).multiplyScalar(0.5);
    center.y = SKID_Y;

    dummy.position.copy(center);
    // 绕 Y 旋转，使局部 +X 对齐 dir=(dx,0,dz)：
    // Three 中绕 Y 角 θ 把 +X 映到 (cosθ,0,-sinθ)，故 θ = -atan2(dz, dx)
    dummy.rotation.set(0, -Math.atan2(dir.z, dir.x), 0);
    dummy.scale.set(len, 1, SKID_WIDTH);
    dummy.updateMatrix();

    const instanceId = laneIndex * PER_LANE + idx;
    mesh.setMatrixAt(instanceId, dummy.matrix);

    // 可选增益：漂移强度越大颜色越深（#1a1a1a → #0a0a0a）
    const t = Math.max(0, Math.min(1, driftIntensity || 0));
    color.setHex(0x1a1a1a).lerp(new THREE.Color(0x0a0a0a), t);
    mesh.setColorAt(instanceId, color);
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

    lane.birth[idx] = now;
    lane.count = Math.min(PER_LANE, lane.count + 1);
    lane.writeIndex = (idx + 1) % PER_LANE;
    mesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * 开始一条新痕迹：清掉上一次漂移残留的 last 位置。
   * 必须由 main.js 在“进入 drifting 的那一帧”调用一次，
   * 否则会从上次漂移终点连出一条横跨赛道的长直线（或触发误判）。
   */
  function beginTrail() {
    for (const lane of lanes) lane.last = null;
  }

  /**
   * emit(leftPos, rightPos)
   * @param {THREE.Vector3} leftPos  左后轮世界坐标
   * @param {THREE.Vector3} rightPos 右后轮世界坐标
   * @param {object} [opts] { now, driftIntensity }
   *
   * 位移不足 MIN_SEGMENT_LENGTH 时【不更新 lane.last】——让位移累积到下一帧，
   * 直到足够长才写一段。这样无论车速快慢、转向速率怎么调，痕迹都连续无断缝。
   */
  function emit(leftPos, rightPos, opts = {}) {
    const now = opts.now ?? performance.now() / 1000;
    const intensity = opts.driftIntensity ?? 0;

    for (let laneIndex = 0; laneIndex < 2; laneIndex++) {
      const lane = lanes[laneIndex];
      const curr = laneIndex === 0 ? leftPos : rightPos;
      if (!lane.last) {
        lane.last = curr.clone();
        continue;
      }
      const dx = curr.x - lane.last.x;
      const dz = curr.z - lane.last.z;
      const d = Math.hypot(dx, dz);
      // 位移太小：保留起点，等累积够了再一次性写出（关键：不能更新 last）
      if (d < MIN_SEGMENT_LENGTH) continue;
      writeSegment(laneIndex, lane.last, curr, now, intensity);
      // 用 clone 保存，避免调用方复用同一个 Vector3 对象
      lane.last = curr.clone();
    }
  }

  /**
   * update(now)：回收超龄实例。
   * 遍历每条 lane 的 PER_LANE(300) 个槽位（共 600，性能足够），
   * 只处理 birth 有效且已超龄的槽位：缩放归零隐藏 + 标记为空。
   * birth === -Infinity 表示空槽或未初始化，直接跳过（避免被误判为超龄）。
   */
  function update(now) {
    // 生命周期可由调参面板通过 setSkidLifetime 实时修改（默认 SKID_LIFETIME）
    const lifetime = currentLifetime;
    let changed = false;
    for (let laneIndex = 0; laneIndex < 2; laneIndex++) {
      const lane = lanes[laneIndex];
      for (let idx = 0; idx < PER_LANE; idx++) {
        const birth = lane.birth[idx];
        if (birth === -Infinity || now - birth <= lifetime) continue;
        // 超龄：缩放归零隐藏
        dummy.position.set(0, 0, 0);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.copy(HIDDEN_SCALE);
        dummy.updateMatrix();
        mesh.setMatrixAt(laneIndex * PER_LANE + idx, dummy.matrix);
        lane.birth[idx] = -Infinity; // 标记为空
        changed = true;
      }
    }
    if (changed) mesh.instanceMatrix.needsUpdate = true;
  }

  /** R 复位时清空所有胎痕 */
  function clear() {
    for (const lane of lanes) {
      lane.writeIndex = 0;
      lane.count = 0;
      lane.last = null;
      lane.birth.fill(-Infinity);
    }
    hideAll();
  }

  /** 调参面板用：实时设置胎痕生命周期（秒） */
  function setSkidLifetime(seconds) {
    if (Number.isFinite(seconds) && seconds > 0) currentLifetime = seconds;
  }

  return { group, emit, update, clear, beginTrail, setSkidLifetime };
}
