/**
 * Block Drift — 车辆仿真层（纯逻辑，无 Three.js / 无 DOM）
 *
 * 约定：
 *   - 平面赛道，只用 (x, z) 和朝向角 yaw；y 轴、坡度、腾空、翻滚一概不处理。
 *   - 内部速度单位 m/s；对外 getVehicleState().speed 单位 km/h（与 30 km/h 阈值一致）。
 *   - 世界坐标下 forward = (cos yaw, sin yaw)，right = (sin yaw, -cos yaw)。
 *     lateralSpeed > 0 表示速度方向偏向车头右侧。
 *
 * 主循环调用方式：
 *   import { step, getVehicleState, resetVehicle } from './sim/vehicle.js';
 *   step(dt, input);            // dt 单位秒
 *   const state = getVehicleState();
 *
 * 也可用面向对象方式：
 *   import { Vehicle } from './sim/vehicle.js';
 *   const car = new Vehicle();
 *   car.step(dt, input);
 */

// ============================================================================
// 可调参数（运行时可变对象）
//
// ★ 本轮改动说明（机械替换）：
//   1. 原 VEHICLE_PARAMS(Object.freeze) 的所有数值项，原样迁入下面的 tuning 对象；
//      名称与默认值严格不变。
//   2. 状态机中所有 `p.xxx` 引用改为 `tuning.xxx`——表达式结构一字不动，
//      没有改任何 if 条件 / 比较运算符 / 乘除关系 / 状态转换规则。
//   3. 保留 VEHICLE_PARAMS 作为“默认值的冻结快照”，供 HUD 退化路径等旧代码读取；
//      它与 tuning 的初始值一致，但不会被 setTuning 修改。
//   4. tuning 本身是模块级可变对象：setTuning 改它的属性，下一帧 step 立即生效。
// ============================================================================
export const VEHICLE_PARAMS = Object.freeze({
  // ---------- 纵向动力 ----------
  engineAccel: 20,            // 油门加速度 (m/s²)
  brakeDecel: 30,             // 刹车减速度 (m/s²)
  coastFriction: 4,           // 松开油门后的滚动阻力 (m/s²)
  reverseMaxSpeed: 8,         // 倒车最高速度 (m/s)
  maxSpeed: 62,               // 基础最高速度 (m/s)，约 223 km/h；加速/氮气另算倍率
  dragCoeff: 0.0015,          // 空气阻力系数（与 speed² 成正比）

  // ---------- 转向 ----------
  steerRate: 2.0,             // normal 状态基础转向角速度 (rad/s)
  driftSteerRate: 1.5,        // drifting 状态基础转向角速度 (rad/s)
  steerSpeedFalloff: 0.35,    // 高速转向衰减系数：实际转向 = 基础 × (1 - 该值 × speed/maxSpeed)

  // ---------- 抓地力 / 侧滑 ----------
  gripNormal: 30,             // normal 状态侧向速度衰减率 (1/s)：大 → 不侧滑
  gripDrift: 2.5,             // drifting 状态侧向速度衰减率 (1/s)：小 → 允许滑行
  gripRecovering: 6,          // recovering 状态侧向速度衰减率 (1/s)
  counterSteerGripMul: 2.2,   // 漂移中反打方向时的抓地力倍率（帮助车身回正）
  driftSlipInject: 4,         // 漂移时每秒人为注入的侧向速度 (m/s²)，产生侧滑角
  maxDriftAngle: 0.85,        // 漂移最大侧滑角 (rad)，约 49°，防止原地打转
  counterSteerYawRate: 2.2,   // 漂移中反打方向时车身回正的角速度 (rad/s)
  recoverAlignRate: 3.5,      // recovering 状态车身自动回正的角速度 (rad/s)
  alignThreshold: 0.15,       // 车身朝向与速度方向夹角阈值 (rad)，小于它即回正完成

  // ---------- 漂移触发 ----------
  driftEntrySpeedKmh: 30,     // 进入漂移的最低速度 (km/h)

  // ---------- 集气 ----------
  driftChargeRate: 35,        // 漂移集气速率（每秒，满值 100）
  chargeMax: 100,             // 集气上限；满时兑换一瓶氮气并把 charge 归零

  // ---------- 小喷 ----------
  smallBoostWindow: 0.2,      // 回正后允许“松开再按 ↑”的时间窗口 (s)
  smallBoostDuration: 0.8,    // 小喷持续时间 (s)
  smallBoostMultiplier: 1.3,  // 小喷速度乘数

  // ---------- 氮气 ----------
  nitroDuration: 2.0,         // 氮气持续时间 (s)
  nitroMultiplier: 1.6,       // 氮气速度乘数
  maxTotalMultiplier: 2.0,    // 小喷 + 氮气叠加后的总乘数上限（1.6×1.3=2.08 → 截断到 2.0）

  // ---------- 数值稳定 ----------
  minAlignSpeed: 0.5,         // 速度低于此值时直接结束 recovering，避免低速卡死
  maxStepDt: 0.05,            // 单帧最大步长 (s)，防止掉帧导致物理爆炸
});

/**
 * 运行时可调参数。字段与 VEHICLE_PARAMS 逐一对应，默认值严格沿用原常量。
 * 注意：smallBoostWindow 的单位是“秒”（0.2s = 200ms），与状态机里的
 * `this.time - this.boostWindowStart <= tuning.smallBoostWindow` 对齐。
 */
export const tuning = {
  // ---------- 纵向动力 ----------
  engineAccel: 20,            // 油门加速度 (m/s²)
  brakeDecel: 30,             // 刹车减速度 (m/s²)
  coastFriction: 4,           // 松开油门后的滚动阻力 (m/s²)
  reverseMaxSpeed: 8,         // 倒车最高速度 (m/s)
  maxSpeed: 62,               // 基础最高速度 (m/s)
  dragCoeff: 0.0015,          // 空气阻力系数（与 speed² 成正比）

  // ---------- 转向 ----------
  steerRate: 2.0,             // normal 状态基础转向角速度 (rad/s)
  driftSteerRate: 1.5,        // drifting 状态基础转向角速度 (rad/s)
  steerSpeedFalloff: 0.35,    // 高速转向衰减系数

  // ---------- 抓地力 / 侧滑 ----------
  gripNormal: 30,             // normal 状态侧向速度衰减率 (1/s)
  gripDrift: 2.5,             // drifting 状态侧向速度衰减率 (1/s)
  gripRecovering: 6,          // recovering 状态侧向速度衰减率 (1/s)
  counterSteerGripMul: 2.2,   // 反打方向时的抓地力倍率
  driftSlipInject: 4,         // 漂移时每秒人为注入的侧向速度 (m/s²)
  maxDriftAngle: 0.85,        // 漂移最大侧滑角 (rad)
  counterSteerYawRate: 2.2,   // 反打方向时车身回正的角速度 (rad/s)
  recoverAlignRate: 3.5,      // recovering 状态车身自动回正的角速度 (rad/s)
  alignThreshold: 0.15,       // 回正完成夹角阈值 (rad)

  // ---------- 漂移触发 ----------
  driftEntrySpeedKmh: 30,     // 进入漂移的最低速度 (km/h)

  // ---------- 集气 ----------
  driftChargeRate: 35,        // 漂移集气速率（每秒，满值 100）
  chargeMax: 100,             // 集气上限

  // ---------- 小喷 ----------
  smallBoostWindow: 0.2,      // 回正后允许“松开再按 ↑”的时间窗口 (s)
  smallBoostDuration: 0.8,    // 小喷持续时间 (s)
  smallBoostMultiplier: 1.3,  // 小喷速度乘数

  // ---------- 氮气 ----------
  nitroDuration: 2.0,         // 氮气持续时间 (s)
  nitroMultiplier: 1.6,       // 氮气速度乘数
  maxTotalMultiplier: 2.0,    // 小喷 + 氮气叠加后的总乘数上限

  // ---------- 数值稳定 ----------
  minAlignSpeed: 0.5,         // 低速回正兜底 (m/s)
  maxStepDt: 0.05,            // 单帧最大步长 (s)
};

/** 只修改已存在的键，避免拼错键名污染 tuning 对象 */
export function setTuning(key, value) {
  if (key in tuning) tuning[key] = value;
}

/** 返回 tuning 的浅拷贝，供 HUD “复制当前参数”使用 */
export function getTuning() {
  return { ...tuning };
}

const KMH_PER_MPS = 3.6;
const TAU = Math.PI * 2;

// 小喷新规则：漂移键 + 左右方向键持续按住多久后开启小喷窗口（秒）。
// 不再要求“松开漂移键 / 车身回正”，漂移中按 W 即可触发。
const DRIFT_BOOST_READY_TIME = 1.0;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function wrapAngle(a) {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}

/**
 * 输入对象归一化。
 * input/keyboard.js 只要产出下面这 7 个布尔字段即可（见交付说明）。
 */
function normalizeInput(raw) {
  const r = raw || {};
  const on = (...keys) => keys.some((k) => !!r[k]);
  return {
    accelerate: on('accelerate', 'up', 'forward'),
    brake: on('brake', 'down'),
    left: on('left', 'arrowLeft'),
    right: on('right', 'arrowRight'),
    drift: on('drift', 'shift'),
    nitro: on('nitro', 'ctrl'),
    reset: on('reset'),
    // 小喷触发：外部传入的边沿信号（按下 boost 键的那一帧为 true）
    smallBoostPressed: !!r.smallBoostPressed,
  };
}

// ============================================================================
// 车辆仿真
// ============================================================================
export class Vehicle {
  constructor() {
    // 参数统一从模块级 tuning 读取（机械替换：不再维护实例级 params 快照，
    // 这样 setTuning 修改后下一帧 step 立即生效）。
    this.reset();
  }

  /** 完全复位（外部调用，例如 R 长按后的显式重置） */
  reset() {
    this._resetState();
    this.prevAccelerate = false;
    this.prevNitro = false;
    this.prevReset = false;
  }

  /** 只复位物理与状态机，不动边沿检测缓存 */
  _resetState() {
    this.x = 0;
    this.z = 0;
    this.yaw = 0;
    this.vx = 0;
    this.vz = 0;

    this.state = 'normal';          // 'normal' | 'drifting' | 'recovering'
    this.charge = 0;                // 0..100
    this.nitroAvailable = false;    // 最多同时存在 1 瓶
    this.smallBoostTimer = 0;       // 剩余小喷时间 (s)
    this.nitroTimer = 0;            // 剩余氮气时间 (s)

    this.time = 0;                  // 仿真累计时间 (s)，用于小喷窗口判定
    this.driftDir = 0;              // 进入漂移时的方向：+1 左，-1 右
    this.driftHoldTime = 0;         // 漂移键 + 方向键持续按住的时间（秒），用于 2s 小喷开窗
    this.driftBoostReady = false;   // 本次漂移是否已达到 2s（开窗）
    this.boostWindowStart = -Infinity; // 最近一次开启小喷窗口的时刻

    this.slipAngle = 0;
    this._speedMultiplier = 1;
    this.lastEvent = null;          // 'smallBoost' | 'nitro' | 'nitroReady' | null
  }

  /** 把世界速度分解到车身坐标系 */
  _decompose() {
    const c = Math.cos(this.yaw);
    const s = Math.sin(this.yaw);
    return {
      forward: this.vx * c + this.vz * s,   // forward = (cos yaw, sin yaw)
      lateral: this.vx * s - this.vz * c,   // right   = (sin yaw, -cos yaw)
    };
  }

  /** 主循环调用：推进一步仿真 */
  step(dt, rawInput) {
    // 机械替换：原 `const p = this.params;` → 直接引用模块级 tuning
    dt = clamp(Number.isFinite(dt) ? dt : 0, 0, tuning.maxStepDt);
    if (dt <= 0) return;

    const input = normalizeInput(rawInput);

    // ---------- 按键边沿检测 ----------
    // 小喷改为读取外部传入的 smallBoostPressed 边沿（W 等 boost 键的按下沿）。
    const nitroPressed = input.nitro && !this.prevNitro;
    const resetPressed = input.reset && !this.prevReset;
    this.prevAccelerate = input.accelerate;
    this.prevNitro = input.nitro;
    this.prevReset = input.reset;

    this.lastEvent = null;
    this.time += dt;

    if (resetPressed) {
      this._resetState();
      return;
    }

    // steerDir: +1 = 左转（yaw 增大），-1 = 右转（yaw 减小），0 = 无转向
    const steerDir = (input.left ? 1 : 0) - (input.right ? 1 : 0);
    const baseSpeed = Math.hypot(this.vx, this.vz);
    const cur = this._decompose();
    const slipAngle = Math.atan2(cur.lateral, cur.forward); // >0：速度在车头右侧

    // ====================================================================
    // 状态机
    // ====================================================================
    const holdingDriftSteer = input.drift && steerDir !== 0; // 漂移键 + 方向键是否同时按住

    if (this.state === 'normal') {
      // 规则 1：speed > 30 km/h 且 Shift + 方向键 → drifting
      const canDrift =
        baseSpeed * KMH_PER_MPS > tuning.driftEntrySpeedKmh &&
        input.drift &&
        steerDir !== 0;
      if (canDrift) {
        this.state = 'drifting';
        this.driftDir = steerDir;
        this.driftHoldTime = 0;
        this.driftBoostReady = false;
      }
    } else if (this.state === 'drifting') {
      // 规则 2：松开 Shift 不立即退出，而是进入 recovering
      if (!input.drift) {
        this.state = 'recovering';
      } else if (holdingDriftSteer) {
        // ★ 新小喷前置：漂移键 + 方向键持续按住满 2s 即开窗，
        //   不再要求松开漂移键或车身回正。
        this.driftHoldTime += dt;
        if (this.driftHoldTime >= DRIFT_BOOST_READY_TIME) {
          this.driftBoostReady = true;
        }
      }
    } else if (this.state === 'recovering') {
      // 规则 2：夹角 < alignThreshold 才算回正完成
      if (Math.abs(slipAngle) < tuning.alignThreshold || baseSpeed < tuning.minAlignSpeed) {
        this.state = 'normal';
        this.boostWindowStart = this.time; // 兼容旧路径：回正也开窗
        this.driftDir = 0;
      }
    }

    // ====================================================================
    // 规则 3：小喷窗口 —— 满足任一前置即开窗，窗口内按下 boost 键（W）触发
    //   前置 A（新）：漂移键 + 方向键按住满 2s，且此刻仍在漂移中（无需松键/回正）
    //   前置 B（旧）：recovering → normal 回正瞬间，持续 smallBoostWindow
    // ====================================================================
    const driftWindowOpen =
      this.state === 'drifting' && this.driftBoostReady && holdingDriftSteer;
    const recoverWindowOpen =
      this.state === 'normal' &&
      this.time >= this.boostWindowStart &&
      this.time - this.boostWindowStart <= tuning.smallBoostWindow;
    const windowOpen = driftWindowOpen || recoverWindowOpen;

    if (windowOpen && input.smallBoostPressed) {
      this.smallBoostTimer = tuning.smallBoostDuration;
      this.boostWindowStart = -Infinity; // 防止旧路径重复触发
      this.driftBoostReady = false;      // 防止新路径重复触发
      this.driftHoldTime = 0;
      this.lastEvent = 'smallBoost';
    }

    // ====================================================================
    // 规则 4：氮气
    // ====================================================================
    if (nitroPressed && this.nitroAvailable) {
      this.nitroAvailable = false;
      this.nitroTimer = tuning.nitroDuration;
      this.lastEvent = 'nitro';
    }

    // 计时器倒计时（先触发，再倒计时，保证触发当帧倍率立即生效）
    if (this.smallBoostTimer > 0) {
      this.smallBoostTimer = Math.max(0, this.smallBoostTimer - dt);
    }
    if (this.nitroTimer > 0) {
      this.nitroTimer = Math.max(0, this.nitroTimer - dt);
    }

    // 集气：只在 drifting 状态累积；已持有一瓶时不再积攒（最多 1 瓶）
    if (this.state === 'drifting') {
      if (this.nitroAvailable) {
        this.charge = 0;
      } else {
        this.charge += tuning.driftChargeRate * dt;
        if (this.charge >= tuning.chargeMax) {
          this.charge = 0;
          this.nitroAvailable = true;
          this.lastEvent = 'nitroReady';
        }
      }
    }

    // ====================================================================
    // 转向（先转 yaw，速度向量不动 → 自然产生侧滑角）
    // ====================================================================
    const speedRatio = clamp(baseSpeed / tuning.maxSpeed, 0, 1);
    const steerScale = 1 - tuning.steerSpeedFalloff * speedRatio;
    const counterSteering =
      steerDir !== 0 && Math.sign(steerDir) !== Math.sign(this.driftDir);

    if (this.state === 'normal') {
      this.yaw += steerDir * tuning.steerRate * steerScale * dt;
    } else if (this.state === 'drifting') {
      // 漂移中始终响应方向键：反打方向时也必须让车头真正转过去，
      // 否则只靠下面的 slipAngle 回正，车身一旦对齐速度方向(slipAngle≈0)就不再转向。
      if (steerDir !== 0) {
        this.yaw += steerDir * tuning.driftSteerRate * steerScale * dt;
      }
      if (counterSteering) {
        // 规则 2：反打方向 → 车身额外朝速度方向回正（原回正效果保留）。
        // 注意：slipAngle≈0 时这一项为 0，不再额外回正。
        this.yaw -= clamp(slipAngle, -tuning.counterSteerYawRate * dt, tuning.counterSteerYawRate * dt);
        // 车身已基本对齐速度方向（夹角小于阈值）：反打完成，
        // 此时把 driftDir 切到新方向，退出“反打”模式，
        // 后续 → 就是正常的漂移转向，侧滑注入也按新方向进行，不再与转向互相抵消。
        if (Math.abs(slipAngle) < tuning.alignThreshold) {
          this.driftDir = Math.sign(steerDir);
        }
      }
    } else { // recovering
      // 自动回正；玩家往回正方向打方向会加速这一过程
      this.yaw -= clamp(slipAngle, -tuning.recoverAlignRate * dt, tuning.recoverAlignRate * dt);
      if (steerDir !== 0 && Math.sign(steerDir) === -Math.sign(slipAngle)) {
        this.yaw -= clamp(slipAngle, -tuning.recoverAlignRate * dt, tuning.recoverAlignRate * dt);
      }
    }
    this.yaw = wrapAngle(this.yaw);

    // ====================================================================
    // 用新 yaw 重新分解速度，再施加纵向力 / 侧向抓地
    // ====================================================================
    let { forward, lateral } = this._decompose();

    // 纵向
    if (input.accelerate) {
      forward += tuning.engineAccel * dt;
    } else if (!input.brake) {
      const dec = tuning.coastFriction * dt;
      forward = Math.abs(forward) <= dec ? 0 : forward - Math.sign(forward) * dec;
    }
    if (input.brake) {
      const dec = tuning.brakeDecel * dt;
      if (forward > 0) forward = Math.max(0, forward - dec);
      else forward = Math.max(-tuning.reverseMaxSpeed, forward - dec * 0.5);
    }
    forward -= tuning.dragCoeff * forward * Math.abs(forward) * dt;
    forward = clamp(forward, -tuning.reverseMaxSpeed, tuning.maxSpeed);

    // 侧向抓地（指数衰减，数值稳定）
    let grip = tuning.gripNormal;
    if (this.state === 'drifting') {
      grip = tuning.gripDrift;
      if (counterSteering) grip *= tuning.counterSteerGripMul;
    } else if (this.state === 'recovering') {
      grip = tuning.gripRecovering;
    }
    lateral *= Math.exp(-grip * dt);

    if (this.state === 'drifting') {
      // 人为注入侧向速度，让侧滑角持续增大；方向固定为入漂方向
      lateral += this.driftDir * tuning.driftSlipInject * dt;
      if (forward > 0.1) {
        const maxLat = forward * Math.tan(tuning.maxDriftAngle);
        lateral = clamp(lateral, -maxLat, maxLat);
      } else {
        lateral = 0;
      }
    }

    // 重建世界速度并积分位置
    const c = Math.cos(this.yaw);
    const s = Math.sin(this.yaw);
    this.vx = forward * c + lateral * s;
    this.vz = forward * s - lateral * c;
    this.x += this.vx * dt;
    this.z += this.vz * dt;

    const after = this._decompose();
    this.slipAngle = Math.atan2(after.lateral, after.forward);

    // 总速度乘数：氮气 × 小喷，上限 2.0x
    this._speedMultiplier = Math.min(
      (this.nitroTimer > 0 ? tuning.nitroMultiplier : 1) *
      (this.smallBoostTimer > 0 ? tuning.smallBoostMultiplier : 1),
      tuning.maxTotalMultiplier,
    );
  }

  /**
   * 供 render / HUD 读取的状态快照。
   * 前 6 个字段是约定的必需字段；其余是给渲染与 HUD 用的附加信息。
   * speed 单位 km/h（已包含小喷/氮气倍率），speedMps 单位 m/s。
   */
  getVehicleState() {
    const baseSpeedMps = Math.hypot(this.vx, this.vz);
    const effectiveMps = baseSpeedMps * this._speedMultiplier;
    const windowOpen =
      (this.state === 'drifting' && this.driftBoostReady) || // 新：漂移中按住满 2s
      (this.state === 'normal' &&
        this.time >= this.boostWindowStart &&
        this.time - this.boostWindowStart <= tuning.smallBoostWindow); // 旧：回正窗口

    return {
      // —— 必需字段 ——
      speed: effectiveMps * KMH_PER_MPS,
      state: this.state,
      charge: this.charge,
      nitroAvailable: this.nitroAvailable,
      smallBoostActive: this.smallBoostTimer > 0,
      nitroActive: this.nitroTimer > 0,

      // —— 附加字段（render/HUD 可直接用）——
      speedMps: effectiveMps,
      baseSpeedMps,
      multiplier: this._speedMultiplier,
      x: this.x,
      z: this.z,
      yaw: this.yaw,
      vx: this.vx,
      vz: this.vz,
      slipAngle: this.slipAngle,
      boostWindowActive: windowOpen,   // HUD “小喷窗口”提示
      smallBoostTimer: this.smallBoostTimer,
      nitroTimer: this.nitroTimer,
      lastEvent: this.lastEvent,
    };
  }
}

// ============================================================================
// 模块级单例与便捷函数（main.js 可直接用）
// ============================================================================
export const vehicle = new Vehicle();

export function step(dt, input) {
  return vehicle.step(dt, input);
}

export function getVehicleState() {
  return vehicle.getVehicleState();
}

export function resetVehicle() {
  vehicle.reset();
}

export default vehicle;
