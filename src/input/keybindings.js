/**
 * 键位配置：漂移键 / 氮气键的持久化唯一来源。
 *
 * 使用 KeyboardEvent.code（物理键位），不受输入法 / 大小写 / Shift 组合影响。
 * localStorage key：blockdrift.keybindings.v1；读取失败时回退默认值。
 */

export const DEFAULT_BINDINGS = {
  drift: ['ShiftLeft', 'ShiftRight'],       // 漂移，默认左右 Shift 均可
  nitro: ['ControlLeft', 'ControlRight'],   // 氮气，默认左右 Ctrl 均可
  boost: ['KeyW'],                          // 小喷触发键，默认 W（与加速键 W 重叠是设计允许）
};

const STORAGE_KEY = 'blockdrift.keybindings.v1';

/**
 * 核心保留键：这些键不能被自定义给 drift/nitro/boost（否则破坏驾驶）。
 * 注意：KeyW 已从保留表移除——boost 默认就是 KeyW；
 * 加速键 W 不在 keybindings 管理范围内，靠三者互斥检测（boost 占着 W 时 drift/nitro 不能设 W）。
 */
export const RESERVED_CODES = new Set([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'KeyA', 'KeyS', 'KeyD',
  'KeyR', 'Space', 'Escape',
]);

/** 从 localStorage 读取并与默认值合并；任何异常都回退到默认值 */
export function loadBindings() {
  const result = {
    drift: [...DEFAULT_BINDINGS.drift],
    nitro: [...DEFAULT_BINDINGS.nitro],
    boost: [...DEFAULT_BINDINGS.boost],
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return result;
    const parsed = JSON.parse(raw);
    for (const action of Object.keys(result)) {
      if (Array.isArray(parsed[action])) {
        result[action] = parsed[action].filter((c) => typeof c === 'string');
      }
    }
  } catch {
    // 存储不可用 / JSON 损坏 → 回退默认值
  }
  return result;
}

/** 写入 localStorage；写入失败（隐私模式等）静默忽略 */
export function saveBindings(bindings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(bindings));
  } catch {
    // 忽略
  }
}

/** 该 code 属于哪个动作（'drift' | 'nitro' | 'boost'），不属于则返回 null */
export function getActionForCode(code, bindings) {
  for (const action of Object.keys(bindings)) {
    if (bindings[action].includes(code)) return action;
  }
  return null;
}

/**
 * 判断 code 是否被“其他动作”占用，或属于核心保留键。
 * @param {string} code 待检查的 KeyboardEvent.code
 * @param {object} bindings 当前配置
 * @param {string} excludeAction 正在配置的动作（该动作自身的旧绑定不算冲突）
 * @returns {boolean} true=冲突
 */
export function isConflict(code, bindings, excludeAction) {
  if (RESERVED_CODES.has(code)) return true;
  for (const action of Object.keys(bindings)) {
    if (action === excludeAction) continue;
    if (bindings[action].includes(code)) return true;
  }
  return false;
}

/** 把 KeyboardEvent.code 转成可读键名（设置面板显示用） */
export function formatKeyName(code) {
  if (!code) return '--';
  if (code === 'ShiftLeft') return '左Shift';
  if (code === 'ShiftRight') return '右Shift';
  if (code === 'ControlLeft') return '左Ctrl';
  if (code === 'ControlRight') return '右Ctrl';
  if (code === 'AltLeft') return '左Alt';
  if (code === 'AltRight') return '右Alt';
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);       // KeyK → K
  if (/^Digit\d$/.test(code)) return code.slice(5);        // Digit1 → 1
  if (code.startsWith('Arrow')) {
    return { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' }[code] || code;
  }
  return code; // 其他 code 直接显示（如 F1、Tab）
}
