/**
 * 地图配置注册表：地图切换的唯一来源。
 * 只描述“如何构造 track + 能力开关”，不涉及渲染与 DOM。
 */
import { createShiyichengTrack, createTestFlatTrack } from './track.js';

export const MAPS = {
  shiyicheng: {
    id: 'shiyicheng',
    name: '十一城',
    hasFence: true,          // 有围栏、有碰撞
    hasLapTimer: true,       // 有检查点与圈速
    hasMinimap: true,        // 显示小地图
    buildTrack: () => createShiyichengTrack({ hasFence: true, hasLapTimer: true, hasMinimap: true }),
  },
  testFlat: {
    id: 'testFlat',
    name: '测试平面',
    hasFence: false,
    hasLapTimer: false,
    hasMinimap: false,
    buildTrack: () => createTestFlatTrack({ hasFence: false, hasLapTimer: false, hasMinimap: false }),
  },
};

export const DEFAULT_MAP_ID = 'shiyicheng';

/** 未知 id 回退默认地图 */
export function getMap(id) {
  return MAPS[id] ?? MAPS[DEFAULT_MAP_ID];
}
