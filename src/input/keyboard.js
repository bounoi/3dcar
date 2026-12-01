/**
 * 键盘输入层：只负责把物理按键翻译成 sim 层能接受的抽象输入。
 *
 * sim 层 normalizeInput 接受的字段（见 src/sim/vehicle.js）:
 *   accelerate / brake / left / right / drift / nitro / reset
 * steerDir = (left ? 1 : 0) - (right ? 1 : 0)
 *   修复后约定：sim 中 yaw 增大 = 俯视顺时针 = 右转，yaw 减小 = 左转。
 *   因此本层把 ← 映射到 right:true（steerDir=-1 → yaw 减小 → 左转），
 *   → 映射到 left:true（steerDir=+1 → yaw 增大 → 右转），使按键与视觉一致。
 *
 * 本模块对外提供 createKeyboard()，返回 { isDown(code), consumePress(code), ... }。
 * main.js 再用 isDown/consumePress 组装 sim 输入对象。
 *
 * 漂移/氮气键位不再硬编码，改为从 keybindings.js 读取；
 * 新增“捕获模式”：设置面板改键时，键盘不产出游戏动作，只回传按下的 code。
 */
import { loadBindings, getActionForCode } from './keybindings.js';

// 浏览器默认会用方向键和空格滚动页面；这些键必须 preventDefault。
const PREVENT_DEFAULT_CODES = new Set([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space',
]);

export function createKeyboard() {
  // 使用 event.code（物理键位），避免 Shift/Ctrl 组合时 event.key 变化的问题。
  const down = new Set();
  // consumePress 用的“本帧新按下”队列；按下沿只消费一次。
  const pendingPress = new Set();
  // 当前键位配置（漂移/氮气可自定义）
  let bindings = loadBindings();
  // 捕获模式：改键时开启，键盘不产出游戏动作，只把 code 交给回调
  let captureMode = false;
  let onCaptureKey = null;

  const handleKeyDown = (event) => {
    if (PREVENT_DEFAULT_CODES.has(event.code)) event.preventDefault();

    if (captureMode) {
      // 捕获模式：不更新 down / pendingPress，避免触发游戏动作；
      // 只把首次按下的 code 交给设置面板（忽略自动重复）。
      if (!event.repeat && onCaptureKey) onCaptureKey(event.code);
      return;
    }

    // 忽略操作系统的按键自动重复：只在首次按下时入队 pressed 边沿。
    if (!down.has(event.code)) pendingPress.add(event.code);
    down.add(event.code);
  };

  const handleKeyUp = (event) => {
    if (PREVENT_DEFAULT_CODES.has(event.code)) event.preventDefault();
    down.delete(event.code);
  };

  // 切出标签页时清空，防止“按键卡住”。
  const handleBlur = () => {
    down.clear();
    pendingPress.clear();
  };

  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('keyup', handleKeyUp);
  window.addEventListener('blur', handleBlur);

  return {
    /** 该物理键当前是否处于按下状态 */
    isDown(code) {
      return down.has(code);
    },

    /**
     * 消费一次“新按下”边沿（keydown 且之前未按下）。
     * 返回 true 后该边沿被清除；自动重复不会重复触发。
     * main.js 用它实现 R 复位与小喷触发（消费 boost 键的按下沿）。
     * 与 isDown(level 语义) 独立：持续按住键不会再次产生边沿。
     */
    consumePress(code) {
      if (!pendingPress.has(code)) return false;
      pendingPress.delete(code);
      return true;
    },

    /**
     * 每帧末尾由 main.js 调用，清除本帧未被消费的按下边沿。
     * 保证“窗口外按 W”不会残留到之后开窗时误触发小喷。
     */
    endFrame() {
      pendingPress.clear();
    },

    /** createSimInput 用：当前是否处于捕获模式 */
    isCapturing() {
      return captureMode;
    },

    /**
     * 捕获模式：设置面板改键时调用。
     * true 时键盘不输出任何游戏动作（isDown 仍可读旧状态，但不会更新），
     * 所有 keydown 的 code 通过 callback 回传；Esc 也照常回传，由面板处理取消。
     */
    setCaptureMode(enabled, callback = null) {
      captureMode = !!enabled;
      onCaptureKey = callback;
      if (captureMode) {
        // 进入捕获时清空按键状态，防止改键瞬间残留的 Shift/Ctrl 继续触发漂移/氮气
        down.clear();
        pendingPress.clear();
      }
    },

    /** 设置面板保存新配置后调用，让键盘层立即使用新映射 */
    refreshBindings(newBindings) {
      bindings = newBindings;
    },

    /** 供 createSimInput 查询某个 code 当前属于哪个动作 */
    getActionForCode(code) {
      return getActionForCode(code, bindings);
    },

    /** 当前键位配置（只读副本，含 boost） */
    getBindings() {
      return {
        drift: [...bindings.drift],
        nitro: [...bindings.nitro],
        boost: [...(bindings.boost || ['KeyW'])], // 兼容旧 localStorage 配置（无 boost 字段）
      };
    },

    /** 可选：页面销毁时解绑监听器 */
    dispose() {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    },
  };
}

/**
 * 把 keyboard 的 code 层 API 翻译成 sim 层输入对象。
 * 键位与 QQ飞车端游 / apex-velocity 对齐：
 *   ↑/W 加速，↓/S 刹车，←/A 左转，→/D 右转，
 *   Shift 漂移，Ctrl 氮气（Space 给 Mac 替代），R 复位。
 */
export function createSimInput(keyboard) {
  // 捕获模式下不向游戏层输出任何动作（方向/加速也停），避免改键时误操作
  if (keyboard.isCapturing && keyboard.isCapturing()) {
    return {
      accelerate: false, brake: false, left: false, right: false,
      drift: false, nitro: false, reset: false,
    };
  }

  // 漂移/氮气：遍历当前配置里的任意绑定键
  const anyDown = (codes) => codes.some((code) => keyboard.isDown(code));
  const bindings = keyboard.getBindings();

  return {
    accelerate: keyboard.isDown('ArrowUp') || keyboard.isDown('KeyW'),
    brake: keyboard.isDown('ArrowDown') || keyboard.isDown('KeyS'),
    // 方向修复：sim 中 yaw 增大 = 俯视顺时针 = 右转；
    // ← 走 right 字段（steerDir=-1 → yaw 减小 → 视觉左转），→ 走 left 字段（+1 → 视觉右转）。
    left: keyboard.isDown('ArrowRight') || keyboard.isDown('KeyD'),
    right: keyboard.isDown('ArrowLeft') || keyboard.isDown('KeyA'),
    drift: anyDown(bindings.drift),
    nitro: anyDown(bindings.nitro),
    reset: keyboard.consumePress('KeyR'),
  };
}
