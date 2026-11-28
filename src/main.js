/**
 * Block Drift — 主循环：input → sim.step(dt) → render.sync(state)
 *
 * 严格按 sim 层（src/sim/vehicle.js）实际存在的接口对接：
 *   - 更新入口：vehicle.step(dt, input)（没有 update(dt)）
 *   - 状态读取：vehicle.getVehicleState()
 *   - 复位：vehicle.reset()（R 键）
 *   - 参数：模块级 tuning / setTuning / getTuning（调参面板直接传 sim 模块）
 *   - 坐标：state.x / state.z / state.yaw，forward = (cos yaw, 0, sin yaw)，yaw=0 → +X
 *
 * 本文件不修改 sim 状态，只做输入翻译、调度与渲染同步。
 */
import * as sim from './sim/vehicle.js';
import { createKeyboard, createSimInput } from './input/keyboard.js';
import { createScene } from './render/scene.js';
import { createVehicleMesh } from './render/vehicleMesh.js';
import { createSkidmarks, SKID_LIFETIME } from './render/skidmarks.js';
import { createHUD } from './ui/hud.js';
import { createTuningPanel } from './ui/tuningPanel.js';

// ---------- 初始化 ----------
const vehicle = new sim.Vehicle();   // 独立实例；也可用模块级单例
const keyboard = createKeyboard();
const { scene, camera, renderer, updateCamera, onResize } = createScene();
const carMesh = createVehicleMesh();
const hud = createHUD();
const skidmarks = createSkidmarks(scene);
// 调参面板直接接收 sim 模块（内含 setTuning / getTuning），且不参与每帧更新
createTuningPanel(sim, document.body, { setSkidLifetime: skidmarks.setSkidLifetime });

scene.add(carMesh.group);

// ---------- 窗口 resize ----------
window.addEventListener('resize', onResize);

// ---------- 主循环 ----------
let last = performance.now();

// 胎痕生成频率控制：已由 skidmarks 内部按 >0.15m 判定，main 只负责取坐标
let prevSkidState = 'normal';

function frame(now) {
  requestAnimationFrame(frame);

  // dt 单位秒，clamp 防止切标签页后跳帧（sim 内部还会再 clamp 一次）
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;

  // 1) 读取输入并组装成 sim 层接受的对象
  const input = createSimInput(keyboard);
  const nowSec = now / 1000;

  // 2) 复位 + 推进一步仿真
  //    R 的按下沿在 keyboard.consumePress('KeyR') 里读取。
  //    复位时清空胎痕（视觉层），不改 sim 逻辑。
  if (input.reset) {
    vehicle.reset();
    skidmarks.clear();
  }
  vehicle.step(dt, { ...input, reset: false });

  // 3) 读取状态快照（只读）
  const state = vehicle.getVehicleState();

  // 4) 渲染同步
  carMesh.sync(state, dt, scene);

  // 5) 胎痕：漂移 / 回正期间且速度 > 15 km/h 时生成
  //    后轮世界坐标由 vehicleMesh 的只读方法取得（经 group.localToWorld）
  if ((state.state === 'drifting' || state.state === 'recovering') && state.speed > 15) {
    const { left, right } = carMesh.getRearWheelWorldPositions();
    // 漂移强度用 charge/100 作为可选增益（仅影响颜色深浅，不影响生成逻辑）
    skidmarks.emit(left, right, {
      now: nowSec,
      driftIntensity: state.charge / 100,
    });
  }
  // 无条件回收超龄胎痕（内部按 SKID_LIFETIME=4s 判定）
  skidmarks.update(nowSec);
  prevSkidState = state.state;

  updateCamera(state);
  hud.update(state, dt);

  // 6) 真正绘制
  renderer.render(scene, camera);
}

requestAnimationFrame(frame);
