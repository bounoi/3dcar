/**
 * 圈速计时（纯逻辑，不 import Three.js / 不碰 DOM）
 *
 * 规则：必须按 0→1→2→…→N→0 顺序通过检查点，最后再次通过 0（起终点）才计一圈；
 *       穿过“非下一个”检查点一律忽略，防止抄近道 / 倒车刷圈。
 *
 * 判定方法：对当前目标检查点，计算车辆相对门的位置：
 *   signed = (pos - cp.position) · cp.direction   // 沿赛道前进方向的有向距离
 *   lateral = (pos - cp.position) · right         // 横向距离，right = (dz, -dx)
 * 当上一帧 signed < 0、本帧 signed >= 0 且 |lateral| < halfWidth 时算穿过门。
 * 首帧（上一帧位置未知）只记录位置，不做判定。
 */

export function createLapTimer(track) {
  const checkpoints = track.checkpoints;

  const state = {
    nextCheckpointIndex: 0,      // 下一个必须通过的检查点（0 = 起终点）
    lapStartTime: null,          // 当前圈开始时刻（秒），null 表示尚未起跑
    currentLapTime: 0,           // 当前圈已用时间（秒）
    lastLapTime: null,           // 上一圈用时
    bestLapTime: null,           // 最佳圈速
    lapCount: 0,                 // 已完成圈数
    totalTime: 0,                // session 总时间（首次 update 起累加）
    started: false,              // 是否已经通过起点开始计时
  };

  let prevPos = null; // 上一帧车辆位置 {x,z}
  let sessionStart = null;

  /** 计算车辆相对某个检查点门的有向距离与横向距离 */
  function gateMetrics(cp, pos) {
    const dx = pos.x - cp.position.x;
    const dz = pos.z - cp.position.z;
    const d = cp.direction;
    const signed = dx * d.x + dz * d.z;       // 沿前进方向：正=已过门
    const lateral = dx * d.z - dz * d.x;      // 右向量 (dz,-dx) 的点积
    return { signed, lateral };
  }

  /** 是否本帧穿过了指定检查点门（从门后侧 → 前侧） */
  function crossedGate(cp, prev, curr) {
    if (!prev) return false;
    const a = gateMetrics(cp, prev);
    const b = gateMetrics(cp, curr);
    return a.signed < 0 && b.signed >= 0 && Math.abs(b.lateral) < cp.halfWidth;
  }

  /**
   * 每帧调用。
   * @param {{x:number,z:number}} pos 车辆当前位置（来自 getVehicleState）
   * @param {number} now 当前时间（秒）
   */
  function update(pos, now) {
    if (sessionStart === null) sessionStart = now;
    state.totalTime = now - sessionStart;

    // 尚未通过起点门：只检测起点门，通过后开始计时，next 指向 1
    if (!state.started) {
      if (crossedGate(checkpoints[0], prevPos, pos)) {
        state.started = true;
        state.lapStartTime = now;
        state.currentLapTime = 0;
        state.nextCheckpointIndex = 1 % checkpoints.length;
      }
      prevPos = { x: pos.x, z: pos.z };
      return;
    }

    // 已起跑：当前圈持续计时
    state.currentLapTime = now - state.lapStartTime;

    const target = checkpoints[state.nextCheckpointIndex];
    if (crossedGate(target, prevPos, pos)) {
      if (state.nextCheckpointIndex === 0) {
        // 按顺序回到了起点 → 完成一圈
        const lap = now - state.lapStartTime;
        state.lapCount += 1;
        state.lastLapTime = lap;
        if (state.bestLapTime === null || lap < state.bestLapTime) {
          state.bestLapTime = lap;
        }
        state.lapStartTime = now;
        state.currentLapTime = 0;
        state.nextCheckpointIndex = 1 % checkpoints.length;
      } else {
        // 通过中间检查点 → 顺序前进；若下一个又是 0（回到起点）则等待冲线
        state.nextCheckpointIndex = (state.nextCheckpointIndex + 1) % checkpoints.length;
      }
    }
    // 穿过“非目标”检查点不做任何处理（抄近道/倒车无效）

    prevPos = { x: pos.x, z: pos.z };
  }

  /** R 复位：计时器回到初始状态 */
  function reset() {
    Object.assign(state, {
      nextCheckpointIndex: 0,
      lapStartTime: null,
      currentLapTime: 0,
      lastLapTime: null,
      bestLapTime: null,
      lapCount: 0,
      totalTime: 0,
      started: false,
    });
    prevPos = null;
    sessionStart = null;
  }

  /** 供 HUD 只读展示 */
  function getState() {
    return {
      lapCount: state.lapCount,
      currentLapTime: state.currentLapTime,
      lastLapTime: state.lastLapTime,
      bestLapTime: state.bestLapTime,
      totalTime: state.totalTime,
      nextCheckpointIndex: state.nextCheckpointIndex,
      started: state.started,
    };
  }

  return { update, reset, getState, state };
}
