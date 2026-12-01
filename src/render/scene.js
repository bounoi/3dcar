/**
 * 渲染层：Three.js 场景、地面、参照方块、光照、第三人称跟随相机。
 *
 * 坐标约定必须和 sim 对齐（见 src/sim/vehicle.js）：
 *   - forward = (cos yaw, 0, sin yaw)，yaw=0 时车头朝 +X（不是 +Z）。
 *   - right   = (sin yaw, 0, -cos yaw)。
 *   - 位置字段是 state.x / state.z（y 恒为 0，平面赛道）。
 *
 * 本模块只读取 state，不修改 sim 状态。
 */
import * as THREE from 'three';

const GROUND_SIZE = 400;
const MARKER_SPACING = 20;   // 沿 z 轴每 20 米一对参照方块
const MARKER_COUNT = 20;     // 正负方向各 20 对，覆盖 ±400m

export function createScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x101018);
  scene.fog = new THREE.Fog(0x101018, 80, 260);

  // ---------- 相机 ----------
  const camera = new THREE.PerspectiveCamera(
    60,
    window.innerWidth / window.innerHeight,
    0.1,
    1000,
  );
  camera.position.set(-8, 4, 0); // 初始在车后方（yaw=0 → 车头 +X，后方 -X）

  // ---------- 渲染器 ----------
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  document.body.appendChild(renderer.domElement);

  // ---------- 光照 ----------
  const hemi = new THREE.HemisphereLight(0xffffff, 0x404050, 1.0);
  scene.add(hemi);
  const dir = new THREE.DirectionalLight(0xffffff, 1.2);
  dir.position.set(30, 60, 20);
  scene.add(dir);

  // ---------- 地面 ----------
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE),
    new THREE.MeshStandardMaterial({ color: 0x2b2b33, roughness: 0.95, metalness: 0 }),
  );
  ground.rotation.x = -Math.PI / 2; // PlaneGeometry 默认在 XY 平面，转到 XZ 水平面
  ground.position.y = -0.01;        // 略低于轮胎，避免 z-fighting
  scene.add(ground);

  // GridHelper 让速度可感知；尺寸与地面一致，分格 400/20 = 20 格
  const grid = new THREE.GridHelper(GROUND_SIZE, GROUND_SIZE / MARKER_SPACING, 0x555566, 0x3a3a46);
  grid.position.y = 0;
  scene.add(grid);

  // ---------- 参照方块：沿 z 轴成对摆放，颜色交替 ----------
  const markerGeo = new THREE.BoxGeometry(1, 1, 1);
  const matA = new THREE.MeshStandardMaterial({ color: 0x4fc3f7, roughness: 0.8 });
  const matB = new THREE.MeshStandardMaterial({ color: 0xffb74d, roughness: 0.8 });
  for (let i = -MARKER_COUNT; i <= MARKER_COUNT; i++) {
    if (i === 0) continue; // 出发点留空，避免和车重叠
    const mat = (i % 2 === 0) ? matA : matB;
    const z = i * MARKER_SPACING;
    for (const x of [-6, 6]) {
      const marker = new THREE.Mesh(markerGeo, mat);
      marker.position.set(x, 0.5, z);
      scene.add(marker);
    }
  }

  // ---------- 跟随相机 ----------
  const cameraTarget = new THREE.Vector3();
  const desiredPosition = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();
  const SMOOTH = 0.1;

  /**
   * 每帧更新相机。
   * 目标位置 = 车位置 + 车后方 8m + 上方 4m；
   * lookAt 车前方 5m。使用 lerp(0.1) 平滑跟随。
   */
  function updateCamera(state) {
    const c = Math.cos(state.yaw);
    const s = Math.sin(state.yaw);
    // 车前方 = (c, 0, s)；车后方 = (-c, 0, -s)
    desiredPosition.set(
      state.x - c * 8,
      4,
      state.z - s * 8,
    );
    lookTarget.set(
      state.x + c * 5,
      0.5,
      state.z + s * 5,
    );

    camera.position.lerp(desiredPosition, SMOOTH);
    cameraTarget.lerp(lookTarget, SMOOTH);
    camera.lookAt(cameraTarget);
  }

  /**
   * 切图时用：一次性把相机 snap 到目标位置（不经过 updateCamera 的 lerp 路径），
   * 避免从旧地图位置“飞”到新位置。
   */
  function snapCamera(state) {
    const c = Math.cos(state.yaw);
    const s = Math.sin(state.yaw);
    camera.position.set(state.x - c * 8, 4, state.z - s * 8);
    cameraTarget.set(state.x + c * 5, 0.5, state.z + s * 5);
    camera.lookAt(cameraTarget);
  }

  // ---------- 窗口自适应 ----------
  function onResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  }

  return { scene, camera, renderer, updateCamera, snapCamera, onResize };
}
