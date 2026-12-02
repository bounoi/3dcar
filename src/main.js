/**
 * Block Drift — 主循环：input → sim.step(dt) → 碰撞/计圈 → 音效 → render.sync(state)
 *
 * 地图切换：switchMap(mapId) 原子重置所有依赖旧地图的状态（见函数内注释）。
 * 主循环对 trackMesh / lapTimer / minimap 均做 null 防御。
 */
import * as sim from './sim/vehicle.js';
import { getMap, DEFAULT_MAP_ID } from './sim/maps.js';
import { createLapTimer } from './sim/lapTimer.js';
import { createKeyboard, createSimInput } from './input/keyboard.js';
import { createScene } from './render/scene.js';
import { createVehicleMesh } from './render/vehicleMesh.js';
import { createTrackMesh } from './render/trackMesh.js';
import { createSkidmarks } from './render/skidmarks.js';
import { createHUD } from './ui/hud.js';
import { createTuningPanel } from './ui/tuningPanel.js';
import { createSettingsPanel } from './ui/settingsPanel.js';
import { createMapSelector } from './ui/mapSelector.js';
import { createMinimap } from './ui/minimap.js';
import { createSFX } from './audio/sfx.js';

// ---------- 初始化（renderer / scene / camera / 车辆 mesh 只创建一次） ----------
const vehicle = new sim.Vehicle();
const keyboard = createKeyboard();
const { scene, camera, renderer, updateCamera, snapCamera, onResize } = createScene();
const carMesh = createVehicleMesh();
scene.add(carMesh.group);
const skidmarks = createSkidmarks(scene);
const sfx = createSFX();

const hud = createHUD(document.getElementById('hud-root'), {
  onToggleMute: () => {
    const muted = !sfx.isMuted();
    sfx.setMuted(muted);
    return muted;
  },
});

// 调参面板 / 设置面板（切图不重建）
createTuningPanel(sim, document.body, { setSkidLifetime: skidmarks.setSkidLifetime });
createSettingsPanel(keyboard);

// 地图相关可变状态（由 switchMap 原子替换）
let currentMapId = DEFAULT_MAP_ID;
let track = null;
let trackMesh = null;
let lapTimer = null;
const minimap = createMinimap(getMap(DEFAULT_MAP_ID).buildTrack());
const mapSelector = createMapSelector((id) => switchMap(id));

/**
 * 原子切图，严格按 A3 的 10 步执行：
 *  1) 清胎痕  2) 移除+dispose 旧 trackMesh  3) 销毁旧 lapTimer
 *  4) buildTrack  5) 建新 trackMesh  6) 车辆 reset+spawn
 *  7) 按 hasLapTimer 建/毁 lapTimer  8) snap 相机  9) 更新 HUD/小地图  10) 记录 id
 */
function switchMap(mapId) {
  const map = getMap(mapId);
  // 1) 清旧地图胎痕
  skidmarks.clear();
  // 2) 移除旧 trackMesh 并释放几何/材质
  if (trackMesh) {
    scene.remove(trackMesh.group);
    trackMesh.dispose?.();
    trackMesh = null;
  }
  // 3) 销毁旧 lapTimer
  lapTimer = null;
  // 4) 构造新 track
  track = map.buildTrack();
  // 5) 新 trackMesh
  trackMesh = createTrackMesh(track, scene);
  // 6) 车辆完全归零并放到 spawn（reset 清状态机/集气/氮气，applySpawn 设位置/速度）
  vehicle.reset();
  track.applySpawn(vehicle);
  // 7) 计时器（测试地图为 null）
  lapTimer = map.hasLapTimer ? createLapTimer(track) : null;
  // 8) 相机瞬间 snap（不 lerp）
  snapCamera(vehicle.getVehicleState());
  // 9) HUD / 小地图可见性
  hud.setLapVisible(!!lapTimer);
  if (!lapTimer) hud.updateLap(null); // 清空显示
  minimap.setTrack(track);
  minimap.setVisible(map.hasMinimap);
  // 10) 记录当前地图 id（并同步下拉框）
  currentMapId = map.id;
  mapSelector.setValue(currentMapId);
  // 切图那一帧吞掉所有输入边沿，防止误触发小喷/氮气
  keyboard.endFrame();
}

// 初始化到默认地图（走同一套原子流程）
switchMap(DEFAULT_MAP_ID);

// ---------- 首次用户交互：初始化 AudioContext ----------
const initAudioOnce = () => {
  sfx.init();
  window.removeEventListener('keydown', initAudioOnce);
  window.removeEventListener('pointerdown', initAudioOnce);
};
window.addEventListener('keydown', initAudioOnce);
window.addEventListener('pointerdown', initAudioOnce);

window.addEventListener('resize', onResize);

// ---------- 主循环 ----------
let last = performance.now();
let wasDrifting = false; // 上一次的漂移状态，用于检测“进入漂移”的上升沿

function frame(now) {
  requestAnimationFrame(frame);

  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  const nowSec = now / 1000;

  // 1) 输入 + boost 边沿
  const input = createSimInput(keyboard);
  const bindings = keyboard.getBindings();
  const boostKey = bindings.boost[0] || 'KeyW';
  const smallBoostPressed = keyboard.consumePress(boostKey);

  // 2) R 复位
  if (input.reset) {
    vehicle.reset();
    track.applySpawn(vehicle);
    skidmarks.clear();
    lapTimer?.reset(); // 测试地图 lapTimer 为 null
  }
  vehicle.step(dt, { ...input, reset: false, smallBoostPressed });

  // 3) 赛道碰撞：仅 fenced 地图调用（测试地图无碰撞）
  if (track.mapMeta.hasFence) track.resolveCollision(vehicle);

  // 4) 计圈：仅 hasLapTimer 时更新（null 防御）
  const state = vehicle.getVehicleState();
  lapTimer?.update({ x: state.x, z: state.z }, nowSec);

  // 5) 音效
  sfx.update(state, dt);

  // 6) 渲染同步
  carMesh.sync(state, dt, scene);

  // 7) 胎痕：进入漂移的那一帧重置轨迹起点，避免与上一条痕迹连成长直线
  const driftingNow = state.state === 'drifting' || state.state === 'recovering';
  if (driftingNow && !wasDrifting) skidmarks.beginTrail();
  wasDrifting = driftingNow;

  if (driftingNow && state.speed > 15) {
    const { left, right } = carMesh.getRearWheelWorldPositions();
    skidmarks.emit(left, right, { now: nowSec, driftIntensity: state.charge / 100 });
  }
  skidmarks.update(nowSec);

  // 8) HUD / 小地图（null 防御）
  const lap = lapTimer ? lapTimer.getState() : null;
  if (lap && trackMesh) trackMesh.highlightCheckpoint(lap.nextCheckpointIndex);
  updateCamera(state);
  hud.update(state, dt, boostKey);
  if (lap) hud.updateLap(lap);
  if (track.mapMeta.hasMinimap) minimap.update(state, lapTimer);

  // 9) 绘制
  renderer.render(scene, camera);

  // 10) 帧末清未消费边沿
  keyboard.endFrame();
}

requestAnimationFrame(frame);
