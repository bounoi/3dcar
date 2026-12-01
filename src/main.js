/**
 * Block Drift — 主循环：input → sim.step(dt) → 碰撞/计圈 → 音效 → render.sync(state)
 *
 * 严格按 sim 层实际接口对接：
 *   - vehicle.step(dt, input)、vehicle.getVehicleState()、vehicle.reset()
 *   - track.resolveCollision(vehicle)、track.applySpawn(vehicle)（sim 纯逻辑）
 *   - lapTimer.update({x,z}, now)、lapTimer.getState()、lapTimer.reset()
 *   - 坐标：state.x / state.z / state.yaw，forward = (cos yaw, sin yaw)，yaw=0 → +X
 *
 * 本文件不修改 sim 状态机，只做输入翻译、调度与渲染同步。
 */
import * as sim from './sim/vehicle.js';
import { createTrack } from './sim/track.js';
import { createLapTimer } from './sim/lapTimer.js';
import { createKeyboard, createSimInput } from './input/keyboard.js';
import { createScene } from './render/scene.js';
import { createVehicleMesh } from './render/vehicleMesh.js';
import { createTrackMesh } from './render/trackMesh.js';
import { createSkidmarks } from './render/skidmarks.js';
import { createHUD } from './ui/hud.js';
import { createTuningPanel } from './ui/tuningPanel.js';
import { createSettingsPanel } from './ui/settingsPanel.js';
import { createSFX } from './audio/sfx.js';

// ---------- 初始化 ----------
const vehicle = new sim.Vehicle();
const keyboard = createKeyboard();
const { scene, camera, renderer, updateCamera, onResize } = createScene();
const carMesh = createVehicleMesh();
const skidmarks = createSkidmarks(scene);

// 音效引擎（AudioContext 将在首次用户手势时创建）
const sfx = createSFX();

// HUD：静音按钮回调切换静音状态
const hud = createHUD(document.getElementById('hud-root'), {
  onToggleMute: () => {
    const muted = !sfx.isMuted();
    sfx.setMuted(muted);
    return muted;
  },
});

// 赛道与计圈
const track = createTrack();
const lapTimer = createLapTimer(track);
const trackMesh = createTrackMesh(track, scene);
track.applySpawn(vehicle); // 车辆出生在起跑线后方并对准赛道方向

// 调参面板直接接收 sim 模块（内含 setTuning / getTuning），且不参与每帧更新
createTuningPanel(sim, document.body, { setSkidLifetime: skidmarks.setSkidLifetime });
// 按键设置面板（默认折叠，挂在 body 左上调参面板旁）
createSettingsPanel(keyboard);

scene.add(carMesh.group);

// ---------- 首次用户交互：初始化 AudioContext（避免自动播放策略警告） ----------
const initAudioOnce = () => {
  sfx.init();
  window.removeEventListener('keydown', initAudioOnce);
  window.removeEventListener('pointerdown', initAudioOnce);
};
window.addEventListener('keydown', initAudioOnce);
window.addEventListener('pointerdown', initAudioOnce);

// ---------- 窗口 resize ----------
window.addEventListener('resize', onResize);

// ---------- 主循环 ----------
let last = performance.now();

function frame(now) {
  requestAnimationFrame(frame);

  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  const nowSec = now / 1000;

  // 1) 读取输入（捕获模式下 createSimInput 返回全 false，不会误触发游戏动作）
  const input = createSimInput(keyboard);

  // 小喷：按下 boost 键（默认 W）的边沿信号。
  // W 的双重语义：isDown('KeyW') 仍作为加速（level），此处 consumePress 取“新按下”沿（edge），
  // 两者独立——持续按住 W 不会重复产生边沿，不会自动小喷。
  const bindings = keyboard.getBindings();
  const boostKey = bindings.boost[0] || 'KeyW';
  const smallBoostPressed = keyboard.consumePress(boostKey);

  // 2) 复位：车辆回 spawn、胎痕清空、计时器归零
  if (input.reset) {
    vehicle.reset();
    track.applySpawn(vehicle);
    skidmarks.clear();
    lapTimer.reset();
  }
  vehicle.step(dt, { ...input, reset: false, smallBoostPressed });

  // 3) 赛道碰撞：撞墙被挡回并失速（sim 纯逻辑，改 vehicle 的位置/速度）
  track.resolveCollision(vehicle);

  // 4) 计圈：基于车辆当前位置与顺序检查点
  const state = vehicle.getVehicleState();
  lapTimer.update({ x: state.x, z: state.z }, nowSec);

  // 5) 音效：由车辆状态驱动，纯输出，不写回 sim
  sfx.update(state, dt);

  // 6) 渲染同步
  carMesh.sync(state, dt, scene);

  // 7) 胎痕：漂移 / 回正期间且速度 > 15 km/h
  if ((state.state === 'drifting' || state.state === 'recovering') && state.speed > 15) {
    const { left, right } = carMesh.getRearWheelWorldPositions();
    skidmarks.emit(left, right, { now: nowSec, driftIntensity: state.charge / 100 });
  }
  skidmarks.update(nowSec);

  // 8) 检查点高亮 + HUD
  const lap = lapTimer.getState();
  trackMesh.highlightCheckpoint(lap.nextCheckpointIndex);
  updateCamera(state);
  hud.update(state, dt, boostKey); // 小喷窗口提示显示当前 boost 键名
  hud.updateLap(lap);

  // 9) 绘制
  renderer.render(scene, camera);

  // 10) 帧末：清除本帧未被消费的按下边沿，防止窗口外按键残留到后续误触发
  keyboard.endFrame();
}

requestAnimationFrame(frame);
