/**
 * 程序化音效引擎（Web Audio API，零外部音频文件）
 *
 * 节点图：
 *   漂移：白噪声 Buffer(循环) → BiquadFilter(bandpass) → Gain → destination
 *   氮气：锯齿波 Osc(90→160Hz) + 高通白噪声 → Gain → destination
 *
 * 平滑：所有音量变化用 gain.setTargetAtTime(target, now, 0.05)，避免爆音。
 * 初始化：init() 幂等，必须在用户手势（keydown/pointerdown）后调用，
 *         若 AudioContext 为 suspended 则 resume()，避免自动播放策略警告。
 */

function makeNoiseBuffer(ctx, seconds = 2) {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

export function createSFX() {
  let ctx = null;
  let muted = false;
  let driftGain = null;
  let driftFilter = null;
  let nitroGain = null;
  let nitroOsc = null;
  let noiseSources = []; // 所有 BufferSource，dispose 时统一 stop

  /** 首次用户交互时调用；重复调用安全 */
  function init() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return; // 浏览器不支持则静默降级
    ctx = new AudioCtx();

    const noiseBuffer = makeNoiseBuffer(ctx, 2);

    // ---------- 漂移：噪声 → 带通 → Gain ----------
    const driftNoise = ctx.createBufferSource();
    driftNoise.buffer = noiseBuffer;
    driftNoise.loop = true;
    driftFilter = ctx.createBiquadFilter();
    driftFilter.type = 'bandpass';
    driftFilter.frequency.value = 1100;
    driftFilter.Q.value = 1.2;
    driftGain = ctx.createGain();
    driftGain.gain.value = 0;
    driftNoise.connect(driftFilter).connect(driftGain).connect(ctx.destination);
    driftNoise.start();
    noiseSources.push(driftNoise);

    // ---------- 氮气：锯齿波 + 高通噪声 → Gain ----------
    nitroGain = ctx.createGain();
    nitroGain.gain.value = 0;
    nitroGain.connect(ctx.destination);

    nitroOsc = ctx.createOscillator();
    nitroOsc.type = 'sawtooth';
    nitroOsc.frequency.value = 90;
    nitroOsc.connect(nitroGain);
    nitroOsc.start();

    const nitroNoise = ctx.createBufferSource();
    nitroNoise.buffer = noiseBuffer;
    nitroNoise.loop = true;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1200;
    const nitroNoiseGain = ctx.createGain();
    nitroNoiseGain.gain.value = 0.35; // 噪声层比振荡器稍弱
    nitroNoise.connect(hp).connect(nitroNoiseGain).connect(nitroGain);
    nitroNoise.start();
    noiseSources.push(nitroNoise);

    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  }

  /**
   * 每帧调用：根据车辆状态平滑调整增益与频率。
   * @param {object} state getVehicleState() 的快照
   * @param {number} dt 本帧秒数（本实现未用到，保留参数以对齐接口）
   */
  function update(state, dt = 0) {
    if (!ctx) return;
    const now = ctx.currentTime;

    // ---------- 漂移音 ----------
    const drifting = (state.state === 'drifting' || state.state === 'recovering') && state.speed > 15;
    let driftTarget = 0;
    if (drifting && !muted) {
      const s = Math.min(Math.max(state.speed / 120, 0), 1);
      driftTarget = 0.15 + s * 0.15;             // 0.15 ~ 0.30
      driftFilter.frequency.setTargetAtTime(900 + s * 700, now, 0.05); // 900~1600Hz
    }
    driftGain.gain.setTargetAtTime(driftTarget, now, 0.05);

    // ---------- 氮气音 ----------
    const nitroOn = !!state.nitroActive && !muted;
    nitroGain.gain.setTargetAtTime(nitroOn ? 0.25 : 0, now, 0.05);
    // 氮气持续期内频率 90→160Hz 线性上升（nitroTimer 从 2.0 倒数到 0）；
    // 结束后回落到 90Hz。
    let freq = 90;
    if (nitroOn) {
      const remain = Math.min(Math.max(state.nitroTimer ?? 0, 0), 2.0);
      const progress = 1 - remain / 2.0;      // 0→1
      freq = 90 + progress * 70;              // 90→160Hz
    }
    nitroOsc.frequency.setTargetAtTime(freq, now, 0.05);
  }

  function setMuted(value) {
    muted = !!value;
    if (!ctx) return;
    const now = ctx.currentTime;
    // 静音立即把两路目标置 0（平滑过渡，避免爆音）
    if (muted) {
      driftGain.gain.setTargetAtTime(0, now, 0.05);
      nitroGain.gain.setTargetAtTime(0, now, 0.05);
    } else if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }

  function isMuted() {
    return muted;
  }

  function dispose() {
    for (const src of noiseSources) {
      try { src.stop(); } catch {}
      try { src.disconnect(); } catch {}
    }
    try { nitroOsc?.stop(); } catch {}
    try { ctx?.close(); } catch {}
    ctx = null;
    noiseSources = [];
  }

  return { init, update, setMuted, isMuted, dispose };
}
