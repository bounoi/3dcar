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
 * 本模块对外提供 createKeyboard()，返回 { isDown(code), consumePress(code) }。
 * main.js 再用 isDown/consumePress 组装 sim 输入对象。
 */

// 浏览器默认会用方向键和空格滚动页面；这些键必须 preventDefault。
const PREVENT_DEFAULT_CODES = new Set([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space',
]);

export function createKeyboard() {
  // 使用 event.code（物理键位），避免 Shift/Ctrl 组合时 event.key 变化的问题。
  const down = new Set();
  // consumePress 用的“本帧新按下”队列；按下沿只消费一次。
  const pendingPress = new Set();

  const handleKeyDown = (event) => {
    if (PREVENT_DEFAULT_CODES.has(event.code)) event.preventDefault();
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
     * main.js 用它实现 R 复位与小喷所需的 ↑ 松开再按。
     */
    consumePress(code) {
      if (!pendingPress.has(code)) return false;
      pendingPress.delete(code);
      return true;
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
  return {
    accelerate: keyboard.isDown('ArrowUp') || keyboard.isDown('KeyW'),
    brake: keyboard.isDown('ArrowDown') || keyboard.isDown('KeyS'),
    // 方向修复：sim 中 yaw 增大 = 俯视顺时针 = 右转；
    // ← 走 right 字段（steerDir=-1 → yaw 减小 → 视觉左转），→ 走 left 字段（+1 → 视觉右转）。
    left: keyboard.isDown('ArrowRight') || keyboard.isDown('KeyD'),
    right: keyboard.isDown('ArrowLeft') || keyboard.isDown('KeyA'),
    drift: keyboard.isDown('ShiftLeft') || keyboard.isDown('ShiftRight'),
    nitro: keyboard.isDown('ControlLeft') || keyboard.isDown('ControlRight') || keyboard.isDown('Space'),
    reset: keyboard.consumePress('KeyR'),
  };
}
