/**
 * 方块化大脚雷诺外观（雷诺经典蓝）：BoxGeometry + 多边形轮胎，零外部模型/贴图。
 *
 * 坐标约定（与 sim 对齐，见 src/sim/vehicle.js）：
 *   - 车头局部 +X，车宽沿 Z，y 向上；group 原点在车辆水平中心、地面高度 y=0。
 *   - group.rotation.y = -state.yaw（Three 绕 Y 角 θ 把 +X 映到 (cosθ,0,-sinθ)，
 *     取 θ=-yaw 才等于 sim 的 forward=(cos yaw, sin yaw)）。
 *   - 车轮轴沿 Z（左右方向），因此车轮自转绕 Z 轴（见下方滚动公式）。
 *
 * 本模块只读取 state，不修改 sim 状态；对外接口保持不变：
 *   createVehicleMesh() → { group, sync(state, dt, scene), getRearWheelWorldPositions() }
 */
import * as THREE from 'three';

// ---------- 配色：雷诺经典蓝 + 深黑 + 亮色点缀 ----------
const COLOR_BODY = 0x0f3fa8;       // 雷诺宝蓝（偏深的“油漆蓝”），金属漆质感
const COLOR_BODY_DARK = 0x0d3a8c;  // 鼻锥/驾驶舱：略深蓝，避免整车一个平色块
const COLOR_DARK = 0x1a1a1a;       // 轮胎 / 侧裙 / 驾驶舱 / 喷口 / 立柱
const COLOR_DARK2 = 0x242424;      // 前铲 / 喷口壳
const COLOR_TREAD = 0x2c2c2c;      // 胎面颗粒：比轮胎略浅的深灰
const COLOR_SILVER = 0xb0b5bd;     // 方块轮毂 / 喷口银边
const COLOR_GLASS = 0x9fb4c4;      // 风挡反光
const COLOR_HEADLIGHT = 0xffcc00;  // 车灯（emissive）
const COLOR_NITRO = 0x4fc3ff;      // 氮气亮蓝
const COLOR_SMALL = 0xffe45e;      // 小喷亮黄

// ---------- 几何常量 ----------
export const POLYGON_SIDES = 10;   // 轮胎多边形边数（10 边，可在 8–12 间微调）
export const TREAD_BANDS = 3;      // 每条轮胎的胎面纹理条数（3 条沿轴向并排的凸起花纹带）
export const TREAD_COUNT = 12;     // 每条纹理带沿圆周的颗粒数（3 带 ×12 ×4 轮 = 144 个小 Mesh）
const WHEEL_R = 0.475;             // 轮胎半径（保持原有大脚尺寸：直径 0.95m）
const WHEEL_W = 0.55 * 1.05;       // 轮胎宽度（轴向厚度，略加宽增强越野感）
const WHEEL_X = 1.15;              // 前后轴 ±1.15（轴距 2.3m）
const WHEEL_Z = 0.92;              // 左右轮距 ±0.92
const REAR_CONTACT_Y = 0;          // 后轮接地点 y = 轮心 y(0.475) − 半径(0.475) = 0
const NOZZLE_Z = [-0.45, 0.45];    // 2×2 喷口：左右两列
const NOZZLE_Y = [1.00, 0.75];     // 2×2 喷口：上排 / 下排

export function createVehicleMesh() {
  const group = new THREE.Group();

  // 材质集中创建（共享材质，减少资源）
  const matBody = new THREE.MeshStandardMaterial({ color: COLOR_BODY, roughness: 0.4, metalness: 0.55 });
  const matBodyDark = new THREE.MeshStandardMaterial({ color: COLOR_BODY_DARK, roughness: 0.4, metalness: 0.55 });
  const matDark = new THREE.MeshStandardMaterial({ color: COLOR_DARK, roughness: 0.95, metalness: 0.05 });
  const matTread = new THREE.MeshStandardMaterial({ color: COLOR_TREAD, roughness: 0.85, metalness: 0.1 });
  const matDark2 = new THREE.MeshStandardMaterial({ color: COLOR_DARK2, roughness: 0.8, metalness: 0.15 });
  const matSilver = new THREE.MeshStandardMaterial({ color: COLOR_SILVER, roughness: 0.25, metalness: 0.85 });
  const matGlass = new THREE.MeshStandardMaterial({ color: COLOR_GLASS, roughness: 0.25, metalness: 0.3 });
  const matLight = new THREE.MeshStandardMaterial({ color: COLOR_HEADLIGHT, emissive: COLOR_HEADLIGHT, emissiveIntensity: 0.9 });
  const matFlame = new THREE.MeshBasicMaterial({ color: COLOR_NITRO, transparent: true, opacity: 0.9 });

  // 辅助：添加 Box；rotZ/rotY/rotX 为可选旋转弧度
  const addBox = (geo, mat, x, y, z, rotZ = 0, rotY = 0, rotX = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    if (rotZ) m.rotation.z = rotZ;
    if (rotY) m.rotation.y = rotY;
    if (rotX) m.rotation.x = rotX;
    group.add(m);
    return m;
  };

  // ====================================================================
  // 1) 车轮：wheelGroup（绕 Z 轴自转）
  //     层级：wheelGroup → tireMesh(Cylinder) + hubMesh(Box) + treadParticles(12 Box)
  //     ★ 车轮轴沿 Z（本工程车宽方向），所以自转轴是 Z 而非 X；
  //       规格里的 rotation.z=π/2 是“X 为左右”的通用写法，与本工程坐标不符，
  //       这里用 rotation.x=π/2 把 Cylinder 的 Y 轴转到 Z 轴，物理含义一致。
  // ====================================================================
  const tireGeo = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, WHEEL_W, POLYGON_SIDES, 1);
  const hubGeo = new THREE.BoxGeometry(WHEEL_R * 1.1, WHEEL_R * 1.1, 0.06);
  const hubOffset = WHEEL_W / 2 + 0.03; // 轮毂贴到轮胎外侧面
  // 颗粒：X=径向厚度 0.10、Y=切向 0.06、Z=沿轴向宽 0.055
  // 3 条纹理带沿轴向（Z）并排，每条带是一圈 12 个凸起方块
  const treadGeo = new THREE.BoxGeometry(0.10, 0.06, 0.055);
  const BAND_STEP = WHEEL_W / (TREAD_BANDS + 1); // 轴向等分出 3 条带的中心位置
  const wheelGroups = []; // 四个 wheelGroup，sync 中统一设置 rotation.z

  for (const x of [WHEEL_X, -WHEEL_X]) {
    for (const side of [1, -1]) { // +1 左(+Z)，-1 右(-Z)
      const z = side * WHEEL_Z;

      const wheelGroup = new THREE.Group();
      wheelGroup.position.set(x, WHEEL_R, z); // 轮心位置保持不变
      group.add(wheelGroup);

      // 轮胎：Cylinder 默认轴 Y，绕 X 转 90° → 轴沿 Z（左右方向）
      const tire = new THREE.Mesh(tireGeo, matDark);
      tire.rotation.x = Math.PI / 2;
      wheelGroup.add(tire);

      // 方块轮毂：相对轮心仅沿 Z 外移 side*hubOffset，随 wheelGroup 一起滚动
      const hub = new THREE.Mesh(hubGeo, matSilver);
      hub.position.set(0, 0, side * hubOffset);
      wheelGroup.add(hub);

      // 胎面纹理：3 条沿轴向（Z）并排的花纹带，每条带沿圆周（XY 平面）均匀 12 个颗粒。
      // 带中心 z = (band+1 - (TREAD_BANDS+1)/2) × BAND_STEP，左右对称分布。
      // θ = 2πi/N，颗粒中心放在 R+0.01（一半露出胎面），
      // rotation.z = θ 使 Box 的 X（径向厚度 0.10）朝外、Y（切向 0.06）贴圆周。
      for (let band = 0; band < TREAD_BANDS; band++) {
        const bandZ = (band + 1 - (TREAD_BANDS + 1) / 2) * BAND_STEP;
        for (let i = 0; i < TREAD_COUNT; i++) {
          const theta = (2 * Math.PI * i) / TREAD_COUNT;
          const particle = new THREE.Mesh(treadGeo, matTread);
          particle.position.set(
            (WHEEL_R + 0.01) * Math.cos(theta),
            (WHEEL_R + 0.01) * Math.sin(theta),
            bandZ,
          );
          particle.rotation.z = theta;
          wheelGroup.add(particle);
        }
      }

      wheelGroups.push(wheelGroup);
    }
  }

  // ====================================================================
  // 2) 宽体车身：主体 + 装甲上层（增厚）+ 侧裙 + 前铲
  // ====================================================================
  addBox(new THREE.BoxGeometry(3.2, 0.45, 1.9), matBody, 0, 0.78, 0);
  // 装甲上层：宽 1.9×0.92=1.748，高 0.2，顶面 1.205；主体顶面 1.005，中心 1.105
  addBox(new THREE.BoxGeometry(3.1, 0.2, 1.748), matBody, 0, 1.105, 0);
  for (const side of [1, -1]) {
    addBox(new THREE.BoxGeometry(2.8, 0.26, 0.1), matDark, -0.1, 0.60, side * 0.99);
  }
  addBox(new THREE.BoxGeometry(0.4, 0.14, 1.8), matDark2, 1.75, 0.42, 0); // 前铲：车头下方略前伸

  // ====================================================================
  // 3) 硬朗车头 + 车头侧翼 + 驾驶舱 + 风挡 + 车灯
  // ====================================================================
  // 鼻锥：绕 Z 轴微倾 -0.08 rad，使前端(x大)略低，形成前低后高姿态
  addBox(new THREE.BoxGeometry(0.8, 0.3, 1.6), matBodyDark, 1.35, 0.72, 0, -0.08);
  // 车头两侧伸出式侧翼：绕 Y 轴 ±20°（约 0.35rad），左右镜像。
  // Three 中 rotY=+θ 把 +X 转向 -Z，所以左翼(+Z)取 -θ，右翼(-Z)取 +θ。
  const wingAngle = 0.35;
  for (const side of [1, -1]) {
    addBox(new THREE.BoxGeometry(0.9, 0.08, 0.25), matBody, 1.05, 0.95, side * 1.05, 0, -side * wingAngle);
    addBox(new THREE.BoxGeometry(0.9, 0.03, 0.25), matDark, 1.05, 0.895, side * 1.05, 0, -side * wingAngle); // 黑色下沿
  }
  // 驾驶舱上移到装甲上层顶面(1.205)之上：中心 1.205 + 0.175 = 1.38
  addBox(new THREE.BoxGeometry(1.4, 0.35, 1.1), matBodyDark, -0.25, 1.38, 0);
  addBox(new THREE.BoxGeometry(0.1, 0.22, 0.95), matGlass, 0.42, 1.52, 0);   // 风挡反光面
  for (const side of [1, -1]) {
    addBox(new THREE.BoxGeometry(0.08, 0.15, 0.22), matLight, 1.72, 0.86, side * 0.55); // 车灯（侧翼在外侧不遮挡）
  }

  // ====================================================================
  // 4) 四喷口 2×2 布局（上二下二）：每口 = 黑壳 + 银边 + 焰芯
  //    列 z=±0.45（距中轴 0.45m），行 y=1.00(上)/0.75(下)，行距 0.25m。
  //    焰芯默认缩放 0 隐藏，sync 中四者同步切换颜色/闪烁/放大。
  // ====================================================================
  const nozzleShellGeo = new THREE.BoxGeometry(0.14, 0.2, 0.2);
  const nozzleRimGeo = new THREE.BoxGeometry(0.04, 0.24, 0.24);
  const flameCoreGeo = new THREE.BoxGeometry(0.05, 0.13, 0.13); // 焰芯沿 -X 向外喷
  const flames = [];
  for (const z of NOZZLE_Z) {
    for (const y of NOZZLE_Y) {
      addBox(nozzleShellGeo, matDark2, -1.64, y, z);  // 喷口壳
      addBox(nozzleRimGeo, matSilver, -1.73, y, z);   // 喷口银边
      const core = addBox(flameCoreGeo, matFlame, -1.79, y, z); // 焰芯
      core.scale.set(0, 0, 0);
      flames.push(core);
    }
  }

  // ====================================================================
  // 5) 上翘式双层尾翼（位于 2×2 喷口上方，不遮挡焰芯）
  //    下层 rotX=-8°、上层 rotX=-14°；蓝色翼面 + 黑色立柱。
  // ====================================================================
  addBox(new THREE.BoxGeometry(0.28, 0.05, 1.5), matBody, -1.45, 1.58, 0, 0, 0, -8 * Math.PI / 180);
  addBox(new THREE.BoxGeometry(0.24, 0.05, 1.3), matBody, -1.50, 1.76, 0, 0, 0, -14 * Math.PI / 180);
  for (const side of [1, -1]) {
    addBox(new THREE.BoxGeometry(0.08, 0.18, 0.08), matDark, -1.45, 1.44, side * 0.5);
  }

  // ---------- 漂移烟雾（保留原逻辑）----------
  const smokeGeo = new THREE.BoxGeometry(0.35, 0.35, 0.35);
  const smokeMat = new THREE.MeshBasicMaterial({ color: 0xaaaaaa, transparent: true, opacity: 0.35, depthWrite: false });
  const smokePool = [];
  const MAX_SMOKE = 20;
  let smokeSpawnAcc = 0;
  let visualTime = 0;
  let sceneRef = null;
  let wheelRotation = 0; // 累计滚动角（弧度）

  function spawnSmoke() {
    if (!sceneRef) return;
    if (smokePool.length >= MAX_SMOKE) return;
    const mesh = new THREE.Mesh(smokeGeo, smokeMat.clone());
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
   * 只更新 position / yaw / 漂移 roll / 车轮滚动 / 尾焰 / 烟雾，不写 sim。
   */
  function sync(state, dt = 0, scene) {
    if (scene) sceneRef = scene;
    visualTime += dt;

    // position / yaw：赋值方式与换模型前完全一致
    group.position.set(state.x, 0, state.z);
    group.rotation.y = -state.yaw;

    // 漂移 roll：逻辑原样保留（幅度沿用 ±0.15，未放大）
    let targetRoll = 0;
    if (state.state === 'drifting') {
      targetRoll = THREE.MathUtils.clamp(-state.slipAngle * 0.3, -0.15, 0.15);
    }
    group.rotation.x += (targetRoll - group.rotation.x) * Math.min(1, dt * 10);

    // ---------- 车轮滚动（纯视觉）----------
    // speed/speedMps 是 |v| 恒非负，故用带符号的 vx/vz 投影到车头方向：
    //   v = vx*cos(yaw) + vz*sin(yaw)   （m/s，前进为正、倒车为负）
    // 接地点相对轮心 (0,-R,0)，绕 +Z 转 ω 时该点速度 (ωR,0,0)；
    // 要与地面无滑动需 ωR = -v → ω = -v/R。故滚动角递减对应前进。
    const vForward = (state.vx || 0) * Math.cos(state.yaw || 0) +
                     (state.vz || 0) * Math.sin(state.yaw || 0);
    wheelRotation += (-vForward / WHEEL_R) * dt;
    for (const wg of wheelGroups) wg.rotation.z = wheelRotation;

    // ---------- 尾焰：四个焰芯同步（颜色/闪烁节奏沿用原实现，仅布局由横向变为 2×2）----------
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
   * ★ 仍返回“后轮接地点”而非轮心：轮心 y=WHEEL_R=0.475、半径 0.475 → 接地点 y=0。
   *   车轮重构为 wheelGroup 并加入滚动后，轮心位置与半径均未变，
   *   滚动角只影响外观，不影响接地点；x=-1.15、z=±0.92 保持不变。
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
