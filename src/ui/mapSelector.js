/**
 * 地图切换下拉框：挂在 HUD 面板顶部，选项来自 MAPS 注册表。
 * change 事件调用 main.js 传入的 onChange(mapId)。
 */
import { MAPS, DEFAULT_MAP_ID } from '../sim/maps.js';

export function createMapSelector(onChange, root = document.getElementById('hud-root')) {
  const wrap = document.createElement('div');
  // #hud-root 设了 pointer-events:none，交互控件必须显式恢复 auto，否则点击穿透到 canvas
  wrap.style.cssText = 'position:absolute;top:16px;right:272px;z-index:11;pointer-events:auto;'
    + 'background:rgba(16,16,24,0.82);padding:6px 8px;border-radius:8px;'
    + 'border:1px solid rgba(120,140,180,0.6);font:12px system-ui;color:#eef3ff;';

  const label = document.createElement('span');
  label.textContent = '地图 ';
  const select = document.createElement('select');
  select.style.cssText = 'font:12px system-ui;background:#2b3a52;color:#eef3ff;'
    + 'border:1px solid #4a6285;border-radius:4px;padding:2px 4px;cursor:pointer;';
  for (const [id, cfg] of Object.entries(MAPS)) {
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = cfg.name;
    select.appendChild(opt);
  }
  select.value = DEFAULT_MAP_ID;
  select.addEventListener('change', () => onChange(select.value));

  wrap.appendChild(label);
  wrap.appendChild(select);
  root?.appendChild(wrap);

  return {
    element: wrap,
    /** 外部（如 switchMap 回退）同步下拉框显示 */
    setValue(id) { select.value = id in MAPS ? id : DEFAULT_MAP_ID; },
  };
}
