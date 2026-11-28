/**
 * 方块车外观：全部由 BoxGeometry 拼装，零外部模型/贴图。
 *
 * 坐标约定（与 sim 对齐，见 src/sim/vehicle.js）：
 *   - 车头局部方向为 +X（sim 中 forward = (cos yaw, 0, sin yaw)，yaw=0 → +X）。
 *   - 因此车身 Box 的长边沿 X 轴，宽度沿 Z 轴；轮子也按 X 为前后排布。
 *   - group.rotation.y 与 sim 的 yaw 关系：Three 中绕 Y 旋转角 θ 会把局部 +X
 *     映射到世界 (cos θ, 0, -sin θ)。要让它等于 sim 的 forward (cos yaw, 0, sin yaw)，
 *     必须取 θ = -yaw。
 *
 * 本模块只读取 state，不修改 sim 状态。
 */
import * as THREE from 'three';

const COLOR_BODY = 0x00e5ff;   // 亮青，与深灰地面形成对比
const COLOR_CABIN = 0x1a1a2e;  // 深色驾驶舱
const COLOR_WHEEL = 0x222228;  // 深灰轮胎
const COLOR_NITRO = 0x4fc3ff;  // 亮蓝氮气
const COLOR_SMALL = 0xffe45e;  // 亮黄小喷

export function createVehicleMesh() {
  const group = new THREE.Group();

  // 车身：Box(1.8, 0.5, 3.5) 规格来自需求；长边我们放在 X 轴（车头方向）
  const bodyGeo = new THREE.BoxGeometry(3.5, 0.5, 1.8);
  const bodyMat = new THREE.MeshStandardMaterial({ color: COLOR_BODY, roughness: 0.4, metalness: 0.35 });
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.position.y = 0.55;
  group.add(body);

  // 驾驶舱：较小的深色 Box
  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 0.4, 1.2),
    new THREE.MeshStandardMaterial({ color: COLOR_CABIN, roughness: 0.6 }),
  );
  cabin.position.set(-0.1, 0.95, 0); // 略微靠后
  group.add(cabin);

  // 四个轮子：Box(0.3, 0.4, 0.6)，贴在车身四角
  const wheelGeo = new THREE.BoxGeometry(0.6, 0.4, 0.3);
  const wheelMat = new THREE.MeshStandardMaterial({ color: COLOR_WHEEL, roughness: 0.9 });
  const wheelPositions = [
    [1.15, 0.2, 0.95],   // 左前（+X 前，+Z 左）
    [1.15, 0.2, -0.95],  // 右前
    [-1.15, 0.2, 0.95],  // 左后
    [-1.15, 0.2, -0.95], // 右后
  ];
  const wheels = [];
  for (const [x, y, z] of wheelPositions) {
    const wheel = new THREE.Mesh(wheelGeo, wheelMat);
    wheel.position.set(x, y, z);
    group.add(wheel);
    wheels.push(wheel);
  }

  // 尾焰：车尾中央（-X 方向），默认隐藏
  const flameMat = new THREE.MeshBasicMaterial({ color: COLOR_NITRO, transparent: true, opacity: 0.9 });
  const flame = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.4, 0.6), flameMat);
  flame.position.set(-1.85, 0.55, 0);
  flame.visible = false;
  group.add(flame);

  // ---------- 漂移烟雾（可选反馈）：半透明小方块 ----------
  const smokeGeo = new THREE.BoxGeometry(0.35, 0.35, 0.35);
  const smokeMat = new THREE.MeshBasicMaterial({ color: 0xaaaaaa, transparent: true, opacity: 0.35, depthWrite: false });
  const smokePool = [];
  const MAX_SMOKE = 20;
  let smokeSpawnAcc = 0;
  let visualTime = 0;
  // 烟雾挂到场景根节点（不是车 group），这样车转向时烟不会跟着转；
  // scene 引用在首次 sync(state, dt, scene) 时注入。
  let sceneRef = null;

  function spawnSmoke() {
    if (!sceneRef) return;
    if (smokePool.length >= MAX_SMOKE) return;
    const mesh = new THREE.Mesh(smokeGeo, smokeMat.clone());
    // 在车尾两侧生成，位置用世界坐标（不随 group 旋转）
    const c = Math.cos(group.rotation.y);
    const s = Math.sin(group.rotation.y);
    const localX = -1.5;
    const localZ = (Math.random() < 0.5 ? 1 : -1) * 0.95;
    mesh.position.set(
      group.position.x + localX * c + localZ * s,
      0.25,
      group.position.z - localX * s + localZ * c,
    );
    mesh.userData.life = 0.5;
    // 烟雾挂到场景根节点（不是车 group），这样车转向时烟不会跟着转
    if (sceneRef) sceneRef.add(mesh);
    smokePool.push(mesh);
  }

  /**
   * sync：根据 sim 状态更新外观。
   * @param {object} state  getVehicleState() 的返回值（只读）
   * @param {number} dt     本帧时间步长（秒），用于烟雾生命周期与闪烁
   * @param {THREE.Scene} [scene]  场景引用，用于挂载烟雾粒子（可选）
   */
  function sync(state, dt, scene) {
    if (scene) sceneRef = scene;
    visualTime += dt;

    // 位置 / 朝向：sim 的 (x, z, yaw) → Three 的 (x, y, z)，yaw 取负号（见文件头注释）
    group.position.set(state.x, 0, state.z);
    group.rotation.y = -state.yaw;

    // ---------- 漂移车身 roll ----------
    // slipAngle > 0 表示速度偏向车头右侧，车身向内侧倾（视觉反馈）
    let targetRoll = 0;
    if (state.state === 'drifting') {
      targetRoll = THREE.MathUtils.clamp(-state.slipAngle * 0.3, -0.15, 0.15);
    }
    // 回正后平滑归零；Three 中 roll 是绕局部 X 轴（车头方向）
    group.rotation.x += (targetRoll - group.rotation.x) * Math.min(1, dt * 10);

    // ---------- 尾焰 ----------
    flame.visible = state.nitroActive || state.smallBoostActive;
    if (flame.visible) {
      if (state.nitroActive) {
        // 氮气：亮蓝并放大
        flameMat.color.setHex(COLOR_NITRO);
        const pulse = 1 + 0.15 * Math.sin(visualTime * 18);
        flame.scale.set(1.8 * pulse, 1, 1);
      } else {
        // 小喷：亮黄，用正弦闪烁
        flameMat.color.setHex(COLOR_SMALL);
        const pulse = 1 + 0.4 * Math.sin(visualTime * 30);
        flame.scale.set(1.2 * pulse, 1, 1);
      }
    } else {
      flame.scale.set(1, 1, 1);
    }

    // ---------- 轮胎烟 ----------
    if (state.state === 'drifting') {
      smokeSpawnAcc += dt;
      if (smokeSpawnAcc >= 0.1) {
        smokeSpawnAcc -= 0.1;
        spawnSmoke();
      }
    } else {
      smokeSpawnAcc = 0;
    }
    for (let i = smokePool.length - 1; i >= 0; i--) {
      const s = smokePool[i];
      s.userData.life -= dt;
      s.position.y += dt * 0.8;
      s.scale.multiplyScalar(1 + dt * 2);
      s.material.opacity = Math.max(0, s.userData.life / 0.5) * 0.35;
      if (s.userData.life <= 0) {
        s.parent?.remove(s);
        s.material.dispose();
        smokePool.splice(i, 1);
      }
    }
  }

  /**
   * 只读方法：返回两个后轮的世界坐标（供胎痕 emit 使用）。
   * 后轮在 group 本地坐标中的位置（见文件头 wheelPositions）：
   *   左后 = (-1.15, 0.2, +0.95)，右后 = (-1.15, 0.2, -0.95)
   * 用 group.localToWorld 转换到世界空间；调用前需保证 group 的 matrixWorld 已更新
   * （main.js 在 carMesh.sync 之后调用，Three 会在渲染时自动更新，这里手动
   *  调用 updateMatrixWorld 以确保拿到当帧最新位置）。
   * 返回两个 THREE.Vector3，不修改 sim 状态，也不改现有渲染逻辑。
   */
  function getRearWheelWorldPositions() {
    group.updateMatrixWorld(true);
    const left = group.localToWorld(new THREE.Vector3(-1.15, 0.2, 0.95));
    const right = group.localToWorld(new THREE.Vector3(-1.15, 0.2, -0.95));
    return { left, right };
  }

  return { group, sync, getRearWheelWorldPositions };
}
