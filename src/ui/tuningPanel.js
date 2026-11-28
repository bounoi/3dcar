/**
 * 调参面板：左上角折叠面板，为 tuning 中每个数值参数生成滑块。
 *
 * 只做两件事：
 *   - 滑块 input 事件 → sim.setTuning(key, Number(value))，下一帧 step 立即生效；
 *   - 初始化时快照默认值，供“重置默认”按钮恢复。
 *
 * 不参与主循环帧更新（update() 为空实现），零每帧开销。
 * 不引第三方 UI 库，样式全部内联。
 */
import { getTuning, setTuning } from '../sim/vehicle.js';

// 参数中文名（按 sim/vehicle.js 中 tuning 字段顺序排列）
const LABELS = {
  engineAccel: '引擎加速度',
  brakeDecel: '刹车减速度',
  coastFriction: '滑行阻力',
  reverseMaxSpeed: '倒车最高速',
  maxSpeed: '基础最高速',
  dragCoeff: '空气阻力系数',
  steerRate: '转向速率',
  driftSteerRate: '漂移转向速率',
  steerSpeedFalloff: '高速转向衰减',
  gripNormal: '正常抓地力',
  gripDrift: '漂移抓地力',
  gripRecovering: '回正抓地力',
  counterSteerGripMul: '反打抓地倍率',
  driftSlipInject: '漂移侧滑注入',
  maxDriftAngle: '最大漂移角',
  counterSteerYawRate: '反打回正速率',
  recoverAlignRate: '自动回正速率',
  alignThreshold: '回正夹角阈值',
  driftEntrySpeedKmh: '入漂最低速',
  driftChargeRate: '集气速率',
  chargeMax: '集气上限',
  smallBoostWindow: '小喷窗口(s)',
  smallBoostDuration: '小喷时长(s)',
  smallBoostMultiplier: '小喷倍率',
  nitroDuration: '氮气时长(s)',
  nitroMultiplier: '氮气倍率',
  maxTotalMultiplier: '总倍率上限',
  minAlignSpeed: '低速回正阈值',
  maxStepDt: '最大帧步长',
};

// 渲染侧参数：不属于 sim.tuning，单独处理滑动与生效路径
const RENDER_PARAMS = {
  skidLifetime: { label: '胎痕寿命(s)', value: 4.0 },
};

/**
 * 滑块范围规则（按需求）：
 *   - 原值 > 1  → [原值×0.3, 原值×2.5]
 *   - 原值 ≤ 1  → [原值×0.2, 原值×2.0]
 * step 取合适精度，保证拖动有 2–3 位有效变化。
 */
function sliderRange(v) {
  const min = v > 1 ? v * 0.3 : v * 0.2;
  const max = v > 1 ? v * 2.5 : v * 2.0;
  // step 取范围的 1/400，再取“1/2/5 × 10^n”的整齐数值
  const raw = (max - min) / 400;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3.5 ? 2 : norm < 7.5 ? 5 : 10) * mag;
  return { min, max, step };
}

/** 数值显示精度：<=1 保留 4 位（如 0.0015），否则保留 2 位 */
function formatValue(v) {
  return Math.abs(v) < 1 ? Number(v).toFixed(4) : Number(v).toFixed(2);
}

export function createTuningPanel(sim, root = document.body, options = {}) {
  // 渲染侧 setter（由 main.js 传入 skidmarks.setSkidLifetime），可选
  const setSkidLifetime = options.setSkidLifetime || null;
  // 面板初始化时快照一份默认值（此时尚未被任何滑块改动）
  const defaults = sim.getTuning ? sim.getTuning() : getTuning();
  const current = sim.getTuning ? sim.getTuning() : getTuning();
  const apply = sim.setTuning || setTuning;

  const panel = document.createElement('div');
  panel.style.cssText = [
    'position:fixed', 'top:12px', 'left:12px', 'width:300px',
    'max-height:calc(100vh - 24px)', 'overflow-y:auto',
    'background:rgba(14,16,24,0.88)', 'border:1px solid rgba(120,140,180,0.5)',
    'border-radius:8px', 'color:#e8eefc', 'font:12px/1.5 system-ui, -apple-system, sans-serif',
    'z-index:10', 'box-shadow:0 4px 18px rgba(0,0,0,0.4)',
  ].join(';');

  const title = document.createElement('div');
  title.textContent = '⚙ 漂移参数（点击折叠）';
  title.style.cssText = 'padding:8px 10px;cursor:pointer;font-weight:700;background:rgba(80,100,140,0.25);user-select:none;';
  panel.appendChild(title);

  const body = document.createElement('div');
  body.style.cssText = 'padding:6px 10px 10px;';
  panel.appendChild(body);

  title.addEventListener('click', () => {
    body.style.display = body.style.display === 'none' ? '' : 'none';
  });

  const rows = {}; // key → { slider, label }

  for (const key of Object.keys(current)) {
    const v = current[key];
    // 防御：非数值参数不生成滑块（当前 tuning 全部是数值型）
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;

    const { min, max, step } = sliderRange(v);
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:6px;margin:3px 0;';

    const name = document.createElement('span');
    name.textContent = LABELS[key] || key;
    name.style.cssText = 'width:88px;flex:none;color:#b9c6e0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    name.title = key;

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = String(min);
    slider.max = String(max);
    slider.step = String(step);
    slider.value = String(v);
    slider.style.cssText = 'width:120px;flex:none;accent-color:#4fc3f7;';

    const val = document.createElement('span');
    val.textContent = formatValue(v);
    val.style.cssText = 'width:52px;flex:none;text-align:right;font-variant-numeric:tabular-nums;color:#ffe45e;';

    slider.addEventListener('input', () => {
      const n = Number(slider.value);
      apply(key, n);           // 立即写入 sim 的 tuning，下一帧 step 生效
      val.textContent = formatValue(n);
    });

    row.appendChild(name);
    row.appendChild(slider);
    row.appendChild(val);
    body.appendChild(row);
    rows[key] = { slider, val };
  }

  // ---------- 底部按钮 ----------
  const btnBar = document.createElement('div');
  btnBar.style.cssText = 'display:flex;gap:8px;margin-top:10px;';

  const makeBtn = (text) => {
    const b = document.createElement('button');
    b.textContent = text;
    b.style.cssText = 'flex:1;padding:5px 4px;font:12px system-ui;cursor:pointer;'
      + 'background:#2b3a52;color:#e8eefc;border:1px solid #4a6285;border-radius:5px;';
    return b;
  };

  const copyBtn = makeBtn('复制当前参数');
  copyBtn.addEventListener('click', async () => {
    const json = JSON.stringify(sim.getTuning ? sim.getTuning() : getTuning(), null, 2);
    try {
      await navigator.clipboard.writeText(json);
      copyBtn.textContent = '✓ 已复制';
    } catch {
      // 非安全上下文（如 http://localhost 以外）可能拒绝剪贴板，降级为 console 输出
      console.log('当前参数 JSON（剪贴板不可用，请手动复制）：\n' + json);
      copyBtn.textContent = '见 console';
    }
    setTimeout(() => { copyBtn.textContent = '复制当前参数'; }, 1200);
  });

  const resetBtn = makeBtn('重置默认');
  resetBtn.addEventListener('click', () => {
    for (const [key, d] of Object.entries(defaults)) {
      apply(key, d);
      if (rows[key]) {
        rows[key].slider.value = String(d);
        rows[key].val.textContent = formatValue(d);
      }
    }
  });

  btnBar.appendChild(copyBtn);
  btnBar.appendChild(resetBtn);
  body.appendChild(btnBar);

  // ---------- 渲染侧参数：胎痕寿命（不影响 sim） ----------
  for (const [key, cfg] of Object.entries(RENDER_PARAMS)) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:6px;margin:3px 0;border-top:1px solid #33415c;padding-top:6px;';

    const name = document.createElement('span');
    name.textContent = cfg.label;
    name.style.cssText = 'width:88px;flex:none;color:#8fd6a0;';

    const { min, max, step } = sliderRange(cfg.value);
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = String(min);
    slider.max = String(max);
    slider.step = String(step);
    slider.value = String(cfg.value);
    slider.style.cssText = 'width:120px;flex:none;accent-color:#8fd6a0;';

    const val = document.createElement('span');
    val.textContent = formatValue(cfg.value);
    val.style.cssText = 'width:52px;flex:none;text-align:right;color:#8fd6a0;';

    slider.addEventListener('input', () => {
      const n = Number(slider.value);
      val.textContent = formatValue(n);
      if (setSkidLifetime) setSkidLifetime(n);
    });

    row.appendChild(name);
    row.appendChild(slider);
    row.appendChild(val);
    body.appendChild(row);
    rows[key] = { slider, val, default: cfg.value };
  }

  // 重置默认也要恢复渲染侧参数
  resetBtn.addEventListener('click', () => {
    for (const [key, cfg] of Object.entries(RENDER_PARAMS)) {
      const r = rows[key];
      if (!r) continue;
      r.slider.value = String(cfg.value);
      r.val.textContent = formatValue(cfg.value);
      if (setSkidLifetime) setSkidLifetime(cfg.value);
    }
  });

  root.appendChild(panel);

  return {
    // 面板不需要每帧刷新；保留空 update 以符合接口约定
    update() {},
  };
}
