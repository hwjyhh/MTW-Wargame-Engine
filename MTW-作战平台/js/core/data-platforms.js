/* ============================================================
 * MTSE core/data-platforms.js —— 平台层（只分类型，不留具体型号）
 *
 * 平台只描述"这是哪一类车"：类别、机动方式、挂点布局、基础移动力。
 * 具体型号的基甲、乘员、空重、动力、武器、传感器、防护全部是挂件
 * （见 data-attachments.js），型号与挂件的对应关系在 data-packages.js。
 * ============================================================ */
'use strict';

const MTSE_PLATFORMS = {
  plt_armor: {
    id: 'plt_armor', name: '装甲平台（主战坦克级）',
    cat: 'ARM', mob: 'track', ech: 'TM', mp: 4,
    mounts: { gun: 1, sight: 1, power: 1, addon: 2 }
  },
  plt_ifv: {
    id: 'plt_ifv', name: '步战车平台',
    cat: 'IFV', mob: 'track', ech: 'TM', mp: 5,
    mounts: { gun: 1, sight: 1, power: 1, addon: 2 }
  },
  plt_apc: {
    id: 'plt_apc', name: '装甲输送车平台',
    cat: 'APC', mob: 'wheel', ech: 'TM', mp: 6,
    mounts: { gun: 1, sight: 1, power: 1, addon: 2 }
  }
};

if (typeof window !== 'undefined') window.MTSE_PLATFORMS = MTSE_PLATFORMS;