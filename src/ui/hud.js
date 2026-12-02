/**
 * HUD：纯 DOM overlay，位于页面右上角。
 * 只读取 sim 状态，不修改 sim。
 *
 * 依赖 state 字段（见 src/sim/vehicle.js getVehicleState）:
 *   speed(km/h), state, charge, nitroAvailable, smallBoostActive,
 *   nitroActive, boostWindowActive。
 *
 * 小喷窗口提示：sim 已直接暴露 boostWindowActive，优先使用；
 * 若该字段不存在则退化为“state 从 recovering 切回 normal 的瞬间自行计时 200ms”。
 */
import { VEHICLE_PARAMS } from '../sim/vehicle.js';
import { formatKeyName } from '../input/keybindings.js';

const STATE_TEXT = {
  normal: 'normal 正常',
  drifting: 'drifting 漂移中',
  recovering: 'recovering 回正中',
};

export function createHUD(root = document.getElementById('hud-root'), options = {}) {
  const panel = document.createElement('div');
  // #hud-root 设了 pointer-events:none；面板整体不拦截鼠标，但内部静音按钮单独恢复 auto
  panel.style.cssText = [
    'position:absolute',
    'top:16px',
    'right:16px',
    'width:240px',
    'padding:14px 16px',
    'background:rgba(16,16,24,0.82)',
    'border:2px solid rgba(120,140,180,0.6)',
    'border-radius:10px',
    'color:#eef3ff',
    'font:14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif',
    'transition:border-color 0.1s, box-shadow 0.1s',
  ].join(';');
  panel.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
      <span style="font-size:16px;font-weight:700;letter-spacing:1px;">BLOCK DRIFT</span>
      <button id="hud-mute-btn" title="静音/取消静音" style="pointer-events:auto;font:12px system-ui;cursor:pointer;padding:2px 8px;
        background:#2b3a52;color:#e8eefc;border:1px solid #4a6285;border-radius:5px;">🔊 音效</button>
    </div>
    <div>速度：<span id="hud-speed" style="font-size:22px;font-weight:700;">0.0</span> km/h</div>
    <div>状态：<span id="hud-state" style="font-weight:700;">normal</span></div>
    <div style="margin-top:10px;">集气 <span id="hud-charge-label">0%</span></div>
    <div style="height:12px;background:#333; border-radius:6px; overflow:hidden; margin:4px 0 6px;">
      <div id="hud-charge-bar" style="height:100%;width:0%;background:#4fc3f7;transition:width 0.05s linear;"></div>
    </div>
    <div id="hud-nitro-ready" style="min-height:20px;font-weight:700;color:#ffd54f;"></div>
    <div id="hud-boost-window" style="min-height:26px;margin-top:6px;text-align:center;
         border:2px solid transparent; border-radius:6px; font-weight:700;"></div>
    <!-- 圈速区域（本轮新增，与上方速度/集气/漂移显示互不影响） -->
    <div id="hud-lap-section" style="margin-top:10px;padding-top:8px;border-top:1px solid rgba(120,140,180,0.4);font-size:13px;">
      <div style="font-weight:700;margin-bottom:4px;color:#8fd6a0;">🏁 圈速</div>
      <div>圈数：<span id="hud-lap-count" style="font-weight:700;">0</span></div>
      <div>当前圈：<span id="hud-lap-current" style="font-weight:700;">0.00</span> s</div>
      <div>上圈：<span id="hud-lap-last">--</span></div>
      <div>最佳：<span id="hud-lap-best" style="color:#ffd54f;">--</span></div>
    </div>
  `;
  root?.appendChild(panel);

  const elSpeed = panel.querySelector('#hud-speed');
  const elState = panel.querySelector('#hud-state');
  const elChargeLabel = panel.querySelector('#hud-charge-label');
  const elChargeBar = panel.querySelector('#hud-charge-bar');
  const elNitroReady = panel.querySelector('#hud-nitro-ready');
  const elBoostWindow = panel.querySelector('#hud-boost-window');
  // 圈速区域 DOM（本轮新增）
  const elLapCount = panel.querySelector('#hud-lap-count');
  const elLapCurrent = panel.querySelector('#hud-lap-current');
  const elLapLast = panel.querySelector('#hud-lap-last');
  const elLapBest = panel.querySelector('#hud-lap-best');

  // 静音按钮：点击时调用 main 传入的回调，并切换图标文字
  const elMuteBtn = panel.querySelector('#hud-mute-btn');
  elMuteBtn.addEventListener('click', () => {
    const muted = options.onToggleMute ? options.onToggleMute() : false;
    elMuteBtn.textContent = muted ? '🔇 静音' : '🔊 音效';
  });

  // 退化路径用的状态跟踪（sim 暴露 boostWindowActive 时不用）
  let prevState = 'normal';
  let fallbackWindowUntil = -Infinity;
  let perfNow = 0;

  function update(state, dt = 0, boostKey = 'KeyW') {
    perfNow += dt;

    // ---------- 速度 ----------
    elSpeed.textContent = Number(state.speed).toFixed(1);

    // ---------- 状态文字 ----------
    elState.textContent = STATE_TEXT[state.state] || state.state;
    elState.style.color = state.state === 'drifting' ? '#ffb74d' : '#eef3ff';

    // ---------- 集气条 ----------
    const charge = Math.max(0, Math.min(100, state.charge || 0));
    elChargeLabel.textContent = `${charge.toFixed(0)}%`;
    elChargeBar.style.width = `${charge}%`;
    if (charge >= 100 || state.nitroAvailable) {
      elChargeBar.style.background = '#ffd54f'; // 满时金色
    } else {
      elChargeBar.style.background = '#4fc3f7';
    }
    elNitroReady.textContent = state.nitroAvailable ? '★ 氮气可用（Ctrl）' : '';

    // ---------- 小喷窗口提示 ----------
    let windowActive = state.boostWindowActive;
    if (typeof windowActive !== 'boolean') {
      // 退化路径：recovering → normal 的瞬间自行计时 200ms
      if (prevState === 'recovering' && state.state === 'normal') {
        fallbackWindowUntil = perfNow + VEHICLE_PARAMS.smallBoostWindow;
      }
      windowActive = perfNow <= fallbackWindowUntil;
    }
    if (windowActive) {
      // 文案动态读取当前 boost 键名（默认 KeyW → “按W”）
      elBoostWindow.textContent = `小喷窗口 按${formatKeyName(boostKey)}`;
      elBoostWindow.style.borderColor = '#69f0ae';
      elBoostWindow.style.color = '#69f0ae';
      elBoostWindow.style.background = 'rgba(105,240,174,0.12)';
    } else {
      elBoostWindow.textContent = '';
      elBoostWindow.style.borderColor = 'transparent';
      elBoostWindow.style.background = 'transparent';
    }
    prevState = state.state;

    // ---------- 氮气激活：整个 HUD 边框闪蓝 ----------
    if (state.nitroActive) {
      const glow = 0.5 + 0.5 * Math.sin(perfNow * 14);
      panel.style.borderColor = '#4fc3ff';
      panel.style.boxShadow = `0 0 ${12 + glow * 18}px rgba(79,195,255,${0.5 + glow * 0.4})`;
    } else {
      panel.style.borderColor = 'rgba(120,140,180,0.6)';
      panel.style.boxShadow = 'none';
    }

    // 小喷激活时给速度数字上色（附加反馈）
    elSpeed.style.color = state.smallBoostActive ? '#ffe45e' : '#eef3ff';
  }

  /**
   * 本轮新增：更新圈速显示。
   * @param {object} lap lapTimer.getState() 的返回值（只读）
   */
  function updateLap(lap) {
    if (!lap) return;
    elLapCount.textContent = String(lap.lapCount ?? 0);
    elLapCurrent.textContent = (lap.currentLapTime ?? 0).toFixed(2);
    elLapLast.textContent = lap.lastLapTime == null ? '--' : `${lap.lastLapTime.toFixed(2)} s`;
    elLapBest.textContent = lap.bestLapTime == null ? '--' : `${lap.bestLapTime.toFixed(2)} s`;
  }

  /** 切图时用：测试地图隐藏圈速区域 */
  function setLapVisible(visible) {
    const el = panel.querySelector('#hud-lap-section');
    if (el) el.style.display = visible ? '' : 'none';
  }

  return { update, updateLap, setLapVisible };
}
