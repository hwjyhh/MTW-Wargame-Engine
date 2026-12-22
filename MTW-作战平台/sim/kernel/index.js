/* ============================================================
 * 内核层（kernel）：无状态物理与概率
 *
 * 说明：真正的物理计算仍复用 js/kernel/* 与 js/core/data-cep.js，
 * 这里只提供一个"按种子取内核"的入口，并保证：
 *   - 不写任何世界状态；
 *   - 同一 seed 下同一调用返回同一结果（评估可复现）。
 * ============================================================ */
'use strict';
const path = require('path');
const env = require(path.join(__dirname, '..', '..', 'tools', 'headless', 'env.js'));

function makeKernel(seed) {
  const e = env.createEnv({ seed: seed || 1 });
  const api = {
    seed,
    /** 取引擎里的任意函数/变量（只读） */
    get: (name) => e.run(name),
    /** CEP：口径 + 射程 + 武器类型 + 名称 */
    cepFor: (cal, rangeM, type, name) => e.run('cepFor')(cal, rangeM, type, name),
    /** 杀伤半径：口径 + 是否装甲目标 */
    lethalRadius: (cal, armored) => e.run('lethalRadius')(cal, armored),
    /** 单发落在目标杀伤半径内的概率 */
    pLandOnTarget: (cep, distM, R) => e.run('pLandOnTarget')(cep, distM, R),
    /** 伤害档位（复用 combat 的 computeDamage，纯读目标 def） */
    damage: (weapon, targetDef, isTop) =>
      e.run('computeDamage')(weapon, { def: targetDef, hp: 1, sup: 0 }, false, 'front', !!isTop),
    /** 单位定义 */
    def: (id) => e.run('DEF_BY_ID[' + JSON.stringify(id) + ']'),
    /** 随机源：与引擎同一 mulberry32 流 */
    random: () => e.run('Math.random')(),
    /** 六角距离 */
    hexDist: (a, b) => e.run('hexDist')(a, b)
  };
  return api;
}

module.exports = { makeKernel };
