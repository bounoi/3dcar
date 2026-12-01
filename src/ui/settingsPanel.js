/**
 * 按键设置面板：可折叠，默认折叠，放在左上角调参面板右侧（left:324px）。
 *
 * 改键流程：
 *   点击 [修改] → keyboard.setCaptureMode(true, callback) → 按钮变“请按键…”
 *   → 捕获 keydown：Esc 取消 / 冲突拒绝 / 合法则 saveBindings + refreshBindings + 刷新显示
 *   → keyboard.setCaptureMode(false)
 */
import {
  DEFAULT_BINDINGS,
  isConflict,
  saveBindings,
  formatKeyName,
} from '../input/keybindings.js';

const ACTION_LABELS = { drift: '漂移', nitro: '氮气', boost: '小喷' };
const ACTION_ORDER = ['drift', 'nitro', 'boost'];

/** 显示某动作当前绑定（多个键用 / 分隔） */
function displayBindings(codes) {
  return codes.map(formatKeyName).join(' / ') || '--';
}

export function createSettingsPanel(keyboard) {
  const panel = document.createElement('div');
  panel.style.cssText = [
    'position:fixed', 'top:12px', 'left:324px', 'width:250px',
    'background:rgba(14,16,24,0.88)', 'border:1px solid rgba(120,140,180,0.5)',
    'border-radius:8px', 'color:#e8eefc', 'font:12px/1.5 system-ui, -apple-system, sans-serif',
    'z-index:10', 'box-shadow:0 4px 18px rgba(0,0,0,0.4)',
  ].join(';');

  const title = document.createElement('div');
  title.textContent = '⌨ 按键设置（点击展开）';
  title.style.cssText = 'padding:8px 10px;cursor:pointer;font-weight:700;background:rgba(80,100,140,0.25);user-select:none;';
  panel.appendChild(title);

  const body = document.createElement('div');
  body.style.cssText = 'padding:6px 10px 10px;display:none;'; // 默认折叠
  panel.appendChild(body);

  title.addEventListener('click', () => {
    body.style.display = body.style.display === 'none' ? '' : 'none';
  });

  const rows = {}; // action → { valueEl, changeBtn, capturing }
  let bindings = keyboard.getBindings();
  const status = document.createElement('div');
  status.style.cssText = 'min-height:18px;margin-top:6px;color:#ffb74d;font-size:11px;';

  for (const action of ACTION_ORDER) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:6px;margin:4px 0;';

    const label = document.createElement('span');
    label.textContent = ACTION_LABELS[action];
    label.style.cssText = 'width:36px;flex:none;';

    const value = document.createElement('span');
    value.textContent = displayBindings(bindings[action]);
    value.style.cssText = 'flex:1;color:#ffe45e;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';

    const changeBtn = document.createElement('button');
    changeBtn.textContent = '修改';
    changeBtn.style.cssText = btnStyle();

    const resetBtn = document.createElement('button');
    resetBtn.textContent = '恢复默认';
    resetBtn.style.cssText = btnStyle();

    row.appendChild(label);
    row.appendChild(value);
    row.appendChild(changeBtn);
    row.appendChild(resetBtn);
    body.appendChild(row);

    rows[action] = { valueEl: value, changeBtn, capturing: false };

    changeBtn.addEventListener('click', () => {
      beginCapture(action);
    });

    resetBtn.addEventListener('click', () => {
      // 恢复默认：取消可能正在进行的捕获
      if (rows[action].capturing) endCapture();
      bindings[action] = [...DEFAULT_BINDINGS[action]];
      keyboard.refreshBindings(bindings);
      refreshDisplay();
      status.textContent = `${ACTION_LABELS[action]}已恢复默认`;
    });
  }

  const hint = document.createElement('div');
  hint.textContent = '点击“修改”后按下新键；Esc 取消。';
  hint.style.cssText = 'margin-top:6px;color:#9fb0cc;font-size:11px;';
  body.appendChild(hint);
  body.appendChild(status);

  document.body.appendChild(panel);

  function btnStyle() {
    return 'padding:3px 6px;font:11px system-ui;cursor:pointer;background:#2b3a52;'
      + 'color:#e8eefc;border:1px solid #4a6285;border-radius:4px;flex:none;';
  }

  function refreshDisplay() {
    for (const action of ACTION_ORDER) {
      rows[action].valueEl.textContent = displayBindings(bindings[action]);
    }
  }

  function beginCapture(action) {
    // 若已有捕获在进行，先退出
    if (ACTION_ORDER.some((a) => rows[a].capturing)) endCapture();

    bindings = keyboard.getBindings();
    rows[action].capturing = true;
    rows[action].changeBtn.textContent = '请按键…';
    status.textContent = `按下新键设置${ACTION_LABELS[action]}（Esc 取消）`;
    keyboard.setCaptureMode(true, (code) => onCaptured(action, code));
  }

  function endCapture() {
    for (const action of ACTION_ORDER) {
      if (rows[action].capturing) {
        rows[action].capturing = false;
        rows[action].changeBtn.textContent = '修改';
      }
    }
    keyboard.setCaptureMode(false);
  }

  function onCaptured(action, code) {
    // Esc 取消
    if (code === 'Escape') {
      endCapture();
      status.textContent = '已取消';
      return;
    }

    // 冲突检查：其他动作占用 或 核心保留键（加速/刹车/转向/复位）
    if (isConflict(code, bindings, action)) {
      status.textContent = `“${formatKeyName(code)}”已被占用，请换一个键`;
      // 保持捕获，允许用户立即再按
      return;
    }

    // 合法：单键绑定（替换原配置）
    bindings[action] = [code];
    keyboard.refreshBindings(bindings);
    saveBindings(bindings);
    refreshDisplay();
    endCapture();
    status.textContent = `${ACTION_LABELS[action]}已设为 ${formatKeyName(code)}`;
  }

  return { element: panel, refreshDisplay };
}
