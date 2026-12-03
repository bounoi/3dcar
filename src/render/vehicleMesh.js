/**
 * 方块化大脚雷诺外观：全部由 BoxGeometry 拼装，零外部模型/贴图。
 *
 * 坐标约定（与 sim 对齐，见 src/sim/vehicle.js）：
 *   - 车头局部方向为 +X（sim 中 forward = (cos yaw, sin yaw)，yaw=0 → +X）。
 *   - 车宽沿 Z，y 向上；group 原点在车辆水平中心、地面高度 y=0。
 *   - group.rotation.y = -state.yaw（Three 绕 Y 角 θ 把 +X 映到 (cosθ,0,-sinθ)，
 *     取 θ=-yaw 才等于 sim 的 forward=(cos yaw, sin yaw)）。
 *
 * 本模块只读取 state，不修改 sim 状态；对外接口保持不变：
 *   createVehicleMesh() → { group, sync(state, dt, scene), getRearWheelWorldPositions() }
 */
import * as THREE from 'three';

// ---------- 配色：钢铁 + 深黑 + 亮色点缀 ----------
const COLOR_BODY = 0x5c6168;       // 深枪灰：比亮钢铁灰更厚重，避免与护栏撞色
const COLOR_DARK = 0x1a1a1a;       // 轮胎 / 侧裙 / 驾驶舱 / 喷口：深黑
const COLOR_DARK2 = 0x242424;      // 前铲 / 喷口壳：略亮的深灰
const COLOR_SILVER = 0xb0b5bd;     // 轮毂 / 喷口银边：金属银
const COLOR_GLASS = 0x9fb4c4;      // 风挡反光：浅蓝灰（不透明）
const COLOR_HEADLIGHT = 0xffcc00;  // 车灯：亮黄（emissive）
const COLOR_NITRO = 0x4fc3ff;      // 氮气：亮蓝
const COLOR_SMALL = 0xffe45e;      // 小喷：亮黄

// ---------- 几何布局常量（供 sync 与 getRearWheelWorldPositions 共用）----------
const WHEEL_R = 0.475;             // 轮胎半径（Box 半高），直径 0.95m ≥ 车身高 0.45 的 2 倍
const WHEEL_X = 1.15;              // 轮轴距中心（前后轴 ±1.15 → 轴距 2.3m）
const WHEEL_Z = 0.92;              // 轮距中心（左右 ±0.92 → 轮距 1.84m）
const REAR_CONTACT_Y = 0;          // 后轮接地点高度（轮胎中心 y − 半径 = 0）
const FLAME_Z = [-0.81, -0.27, 0.27, 0.81]; // 四喷口横向一字排开的 z 坐标

export function createVehicleMesh() {
  const group = new THREE.Group();

  // 材质集中创建（同色部件共享材质，减少资源）
  const matBody = new THREE.MeshStandardMaterial({ color: COLOR_BODY, roughness: 0.45, metalness: 0.7 });
  const matDark = new THREE.MeshStandardMaterial({ color: COLOR_DARK, roughness: 0.95, metalness: 0.05 });
  const matDark2 = new THREE.MeshStandardMaterial({ color: COLOR_DARK2, roughness: 0.8, metalness: 0.15 });
  const matSilver = new THREE.MeshStandardMaterial({ color: COLOR_SILVER, roughness: 0.3, metalness: 0.8 });
  const matGlass = new THREE.MeshStandardMaterial({ color: COLOR_GLASS, roughness: 0.25, metalness: 0.3 });
  const matLight = new THREE.MeshStandardMaterial({ color: COLOR_HEADLIGHT, emissive: COLOR_HEADLIGHT, emissiveIntensity: 0.9 });
  const matFlame = new THREE.MeshBasicMaterial({ color: COLOR_NITRO, transparent: true, opacity: 0.9 });

  const addBox = (geo, mat, x, y, z, rotateZ = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    if (rotateZ) m.rotation.z = rotateZ;
    group.add(m);
    return m;
  };

  // ====================================================================
  // 1) 超大越野轮胎 + 金属轮毂（大脚雷诺的灵魂）
  //    轮胎 Box 0.95×0.95×0.55（直径 0.95m，宽 0.55m ≥ 0.45m）
  // ====================================================================
  const tireGeo = new THREE.BoxGeometry(0.95, 0.95, 0.55);
  const hubGeo = new THREE.BoxGeometry(0.55, 0.55, 0.04);
  for (const x of [WHEEL_X, -WHEEL_X]) {
    for (const side of [1, -1]) { // +1 左(+Z)，-1 右(-Z)
      const z = side * WHEEL_Z;
      addBox(tireGeo, matDark, x, WHEEL_R, z);
      // 轮毂贴在轮胎外侧：外侧 z = 轮心 z + side×(轮胎半宽 0.275 + 轮毂半厚 0.02)
      addBox(hubGeo, matSilver, x, WHEEL_R, z + side * 0.295);
    }
  }

  // ====================================================================
  // 2) 宽体钢铁车身 + 侧裙 + 前铲
  // ====================================================================
  addBox(new THREE.BoxGeometry(3.2, 0.45, 1.9), matBody, 0, 0.78, 0);
  for (const side of [1, -1]) {
    addBox(new THREE.BoxGeometry(2.8, 0.2, 0.1), matDark, -0.1, 0.58, side * 0.99);
  }
  addBox(new THREE.BoxGeometry(0.4, 0.12, 1.8), matDark2, 1.75, 0.42, 0); // 前铲：车头下方略前伸

  // ====================================================================
  // 3) 硬朗车头（前低后高的楔形）+ 驾驶舱 + 风挡 + 车灯
  // ====================================================================
  // 鼻锥：绕 Z 轴微倾 -0.08 rad，使前端(x大)略低，形成攻击姿态
  addBox(new THREE.BoxGeometry(0.8, 0.3, 1.6), matBody, 1.35, 0.70, 0, -0.08);
  addBox(new THREE.BoxGeometry(1.4, 0.35, 1.1), matDark, -0.25, 1.16, 0);            // 驾驶舱
  addBox(new THREE.BoxGeometry(0.1, 0.22, 0.95), matGlass, 0.42, 1.30, 0);            // 风挡反光面
  for (const side of [1, -1]) {
    addBox(new THREE.BoxGeometry(0.08, 0.15, 0.22), matLight, 1.72, 0.86, side * 0.55); // 车灯
  }

  // ====================================================================
  // 4) 一字并列四喷口：每口 = 黑色喷口壳 + 金属银边 + 焰芯
  //    焰芯默认缩放 0 隐藏；sync 中按氮气/小喷状态统一切换颜色与缩放。
  // ====================================================================
  const nozzleShellGeo = new THREE.BoxGeometry(0.15, 0.22, 0.22);
  const nozzleRimGeo = new THREE.BoxGeometry(0.04, 0.26, 0.26);
  const flameCoreGeo = new THREE.BoxGeometry(0.05, 0.14, 0.14); // 焰芯沿 -X 向外喷
  const flames = [];
  for (const z of FLAME_Z) {
    addBox(nozzleShellGeo, matDark2, -1.64, 0.72, z);  // 喷口壳
    addBox(nozzleRimGeo, matSilver, -1.73, 0.72, z);   // 喷口银边（金属圈）
    const core = addBox(flameCoreGeo, matFlame, -1.79, 0.72, z); // 焰芯
    core.scale.set(0, 0, 0); // 默认隐藏（靠缩放归零，沿用原实现思路）
    flames.push(core);
  }

  // ====================================================================
  // 5) 尾翼：横向细长板 + 两根立柱（增强“稳”的视觉印象）
  // ====================================================================
  addBox(new THREE.BoxGeometry(0.3, 0.06, 1.4), matBody, -1.45, 1.42, 0);
  for (const side of [1, -1]) {
    addBox(new THREE.BoxGeometry(0.1, 0.36, 0.1), matDark, -1.45, 1.20, side * 0.5);
  }

  // ---------- 漂移烟雾（保留原逻辑）----------
  const smokeGeo = new THREE.BoxGeometry(0.35, 0.35, 0.35);
  const smokeMat = new THREE.MeshBasicMaterial({ color: 0xaaaaaa, transparent: true, opacity: 0.35, depthWrite: false });
  const smokePool = [];
  const MAX_SMOKE = 20;
  let smokeSpawnAcc = 0;
  let visualTime = 0;
  let sceneRef = null;

  function spawnSmoke() {
    if (!sceneRef) return;
    if (smokePool.length >= MAX_SMOKE) return;
    const mesh = new THREE.Mesh(smokeGeo, smokeMat.clone());
    // 烟雾从后轮外侧生成（世界坐标，不随车转）
    const c = Math.cos(group.rotation.y);
    const s = Math.sin(group.rotation.y);
    const localX = -1.5;
    const localZ = (Math.random() < 0.5 ? 1 : -1) * WHEEL_Z;
    mesh.position.set(
      group.position.x + localX * c + localZ * s,
      0.25,
      group.position.z - localX * s + localZ * c,
    );
    mesh.userData.life = 0.5;
    sceneRef.add(mesh);
    smokePool.push(mesh);
  }

  /**
   * sync：根据 sim 状态更新外观（对外签名不变）。
   * 只更新 position / yaw / 漂移 roll / 尾焰 / 烟雾，不写 sim。
   */
  function sync(state, dt = 0, scene) {
    if (scene) sceneRef = scene;
    visualTime += dt;

    // 位置 / 朝向：赋值方式与换模型前完全一致
    group.position.set(state.x, 0, state.z);
    group.rotation.y = -state.yaw;

    // 漂移 roll：逻辑原样保留（车身变宽但幅度不放大）
    let targetRoll = 0;
    if (state.state === 'drifting') {
      targetRoll = THREE.MathUtils.clamp(-state.slipAngle * 0.3, -0.15, 0.15);
    }
    group.rotation.x += (targetRoll - group.rotation.x) * Math.min(1, dt * 10);

    // ---------- 尾焰：从单个 Box 迁移为四个焰芯（颜色/闪烁节奏沿用原实现）----------
    const active = state.nitroActive || state.smallBoostActive;
    if (active) {
      matFlame.color.setHex(state.nitroActive ? COLOR_NITRO : COLOR_SMALL);
      const pulse = state.nitroActive
        ? 1 + 0.15 * Math.sin(visualTime * 18)   // 氮气：蓝，放大 + 慢脉冲
        : 1 + 0.4 * Math.sin(visualTime * 30);   // 小喷：黄，快闪烁
      const scaleX = (state.nitroActive ? 1.8 : 1.2) * pulse;
      for (const core of flames) core.scale.set(scaleX, 1, 1);
    } else {
      for (const core of flames) core.scale.set(0, 0, 0);
    }

    // ---------- 轮胎烟（原逻辑）----------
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
   * 只读：返回两个后轮的世界坐标（供胎痕 emit 使用）。
   * ★ 本轮换大轮胎后必须更新：轮胎中心 y=0.475、半径 0.475 → 接地点 y=0；
   *   后轮本地坐标从旧的 (-1.15,0.2,±0.95) 改为 (-1.15,0,±0.92)，
   *   其中 z=±0.92 是新轮距（WHEEL_Z），x 不变（轴距未变），
   *   这样胎痕才从新的后轮接地点发出而不是车身中部/空中。
   *   函数签名与返回格式不变。
   */
  function getRearWheelWorldPositions() {
    group.updateMatrixWorld(true);
    const left = group.localToWorld(new THREE.Vector3(-WHEEL_X, REAR_CONTACT_Y, WHEEL_Z));
    const right = group.localToWorld(new THREE.Vector3(-WHEEL_X, REAR_CONTACT_Y, -WHEEL_Z));
    return { left, right };
  }

  return { group, sync, getRearWheelWorldPositions };
}
