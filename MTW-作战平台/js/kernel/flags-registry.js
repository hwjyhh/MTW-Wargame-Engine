/* ============================================================
 * MTSE kernel/flags-registry.js —— 机制开关的正式登记
 *
 * 每一条都对应 docs/MECHANISM-GATE.md 里的一节；依据逐条列出。
 * 规则：A 战例 / B 军方测验 / C 公开规格 / D 物理依据，任一成立 + E 实测 → 可入核；
 *       A–D 满足两条以上 → 可信；行业资料单独成一条时需≥3 个独立来源。
 * ============================================================ */
(function (root) {
  'use strict';
  const K = (typeof window !== 'undefined' ? window : root).MTSE_KERNEL || {};
  const flags = K.flags;
  if (!flags || typeof flags.define !== 'function') return;

  // 1) 爆反等效防护 —— B+C+D+E，可信
  flags.define('armor.era_equiv', {
    name: '爆反等效防护（Kontakt 系列）',
    def: true, status: 'verified', trust: '可信', since: '2026-11-18',
    desc: '一级 400/0 mm、二级 600/250 mm（CHEM/KIN），作为独立层叠加',
    evidence: ['B', 'C', 'D'],
    sources: [
      { t: 'B', n: 'NII Stali：Kontakt-5 对 APFSDS 250 mm、HEAT 600 mm', u: 'http://aux.ciar.org/~ttk/mbt/fofanov/armor.kiev.ua/fofanov/Tanks/EQP/kontakt5.html' },
      { t: 'B', n: 'Jane\'s IDR 1997 引美军试验：装 K5 的 T-72 对 M829 免疫', u: 'http://aux.ciar.org/~ttk/mbt/fofanov/armor.kiev.ua/fofanov/Tanks/EQP/kontakt5.html' },
      { t: 'C', n: 'Fofanov：T-90 炮塔正面 540–760 mm、首上 690 mm', u: 'http://aux.ciar.org/~ttk/mbt/fofanov/armor.kiev.ua/fofanov/Tanks/MBT/t-90.html' },
      { t: 'D', n: 'McLeod 1998：射流被抛板切割失稳，K5 使长杆损失约 38% 穿深', u: 'http://aux.ciar.org/~ttk/mbt/fofanov/armor.kiev.ua/fofanov/Tanks/EQP/era.html' },
      { t: 'E', n: 'probe-damage：0.59→0、0.61→1.09、1.11→3.21', u: 'tools/eval/probe-damage.js' }
    ]
  });

  // 2) APS 不拦截 APFSDS —— C（三条行业资料）+E，基本
  flags.define('aps.no_cannon', {
    name: 'APS 不拦截 APFSDS',
    def: true, status: 'verified', trust: '基本', since: '2026-11-18',
    desc: 'APS_TYPES 去掉 cannon/manpads/sam；Iron Fist 类宣称对 KE 有部分能力，属已知例外',
    evidence: ['C'],
    sources: [
      { t: 'C', n: '环球时报/新浪 2021-02-17 引 Jane\'s：拉斐尔负责人称 APS 挡不住 APFSDS（长杆初速 1800、存速 1500 m/s，超出系统响应）', u: 'http://finance.sina.com.cn/tech/2021-02-17/doc-ikftssap6156103.shtml' },
      { t: 'C', n: 'topwar 2017：现役 APS 方案不适合处理动能弹（ADS 原型曾命中）', u: 'https://es.topwar.ru/print:page,1,132056-kompleks-aktivnoy-zaschity-amerikanskaya-armiya-pokupaet-trophy-evropa-testiruet-sistemy.html' },
      { t: 'C', n: '乗りものニュース 2025-12：Trophy 对高速 KE 弹能力弱；Iron Fist 以 KE 为目标，美陆军把拦截率从 50% 提到 70%', u: 'https://trafficnews.jp/post/611619/2' },
      { t: 'E', n: 'probe-protection：cannon 0%、atgm 62%、rpg 75%', u: 'tools/eval/probe-protection.js' }
    ]
  });

  // 3) 未击穿=0 车体伤害 —— D+E，基本
  flags.define('damage.none_zero', {
    name: '未击穿不产生车体毁伤',
    def: true, status: 'verified', trust: '基本', since: '2026-11-18',
    desc: 'DMG.none=[0,0]；缺口：履带/观瞄/天线的非贯穿损伤未建模',
    evidence: ['D'],
    sources: [
      { t: 'D', n: '未穿透则无射流/杆体进入战斗室，无车体后效', u: 'js/kernel/armor.js 分层模型' },
      { t: 'E', n: 'probe-damage：0.59 档伤害 0.000（改前 0.20）', u: 'tools/eval/probe-damage.js' }
    ]
  });

  // 4) 真实射程标定 —— C+E，基本（射程表已迁入 js/core/data-range-true.js）
  flags.define('weapon.true_range', {
    name: '真实射程标定',
    def: true, status: 'verified', trust: '基本', since: '2026-11-18',
    desc: '射程表在 core/data-range-true.js；关闭则回到原始格数（主炮 9 格）',
    evidence: ['C'],
    sources: [
      { t: 'C', n: 'FAS：120mm 弹药体系（M829/A1/A2）', u: 'https://man.fas.org/dod-101/sys/land/120.htm' },
      { t: 'C', n: 'Fofanov：T-90 主炮与观瞄距离', u: 'http://aux.ciar.org/~ttk/mbt/fofanov/armor.kiev.ua/fofanov/Tanks/MBT/t-90.html' },
      { t: 'E', n: 'mod-ab --mod true-range：射程 9→30 格', u: 'tools/eval/mod-ab.js' }
    ]
  });
  // 5) 装甲分层试验版（方案 D）—— C 三类来源 + E，基本
  flags.define('armor.layer_trial', {
    name: '装甲分层反推（试验版）',
    def: true, status: 'verified', trust: '基本', since: '2026-11-18',
    desc: '5 个有公开锚点的型号改用"总防护 − 爆反层"反推值；关闭则回退 armorLegacy 旧值',
    evidence: ['C'],
    sources: [
      { t: 'C', n: '搜狐 2018-12-22：SEPv3 防 750、99A 700、96B 550', u: 'https://m.sohu.com/coo/sg/283732518_100298393' },
      { t: 'C', n: 'Fofanov：T-90 炮塔 540–760（含 Kontakt-5）', u: 'http://aux.ciar.org/~ttk/mbt/fofanov/armor.kiev.ua/fofanov/Tanks/MBT/t-90.html' },
      { t: 'C', n: 'topwar 2013：M1A2SEP 炮塔 940–960 mm', u: 'https://es.topwar.ru/print:page,1,23416-analiz-bronirovaniya-tanka-m1a2-sep-abrams.html' },
      { t: 'E', n: 'armor-audit / armor-layers-derive：5 个型号偏差对照', u: 'tools/eval/armor-layers-derive.js' }
    ]
  });
  // 6) 传感器大气衰减（观察链）—— A+C，可信；默认关（基准视距尚未标定完）
  flags.define('sensor.attenuation', {
    name: '传感器大气衰减',
    def: false, status: 'verified', trust: '可信', since: '2026-11-18',
    desc: '按天气给出透过率上限：热像 中等 0.70/km、恶劣 0.20/km；光学沙暴 0.30/km（内部文档，待外部出处）',
    evidence: ['A', 'C'],
    sources: [
      { t: 'A', n: '海湾战争：M1 先敌射程优势约 1000 m；热像不受油井黑烟影响（Friedman 引述）', u: 'https://man.fas.org/dod-101/sys/land/m1.htm' },
      { t: 'C', n: 'M1A1 FEP 系统需求文件：8–12 µm 透过率 0.70/km（中等）、0.20/km（恶劣），P=0.70 考核', u: 'https://man.fas.org/dod-101/sys/land/docs/fepsrdrev4.htm' },
      { t: 'C', n: '二代 FLIR 相对一代目标获取距离 +30%', u: 'https://man.fas.org/dod-101/sys/land/m1.htm' },
      { t: 'C', n: 'Fofanov T-90：Agava-2 识别 2.5 km、Buran-PA 1.2/1.5 km', u: 'http://aux.ciar.org/~ttk/mbt/fofanov/armor.kiev.ua/fofanov/Tanks/MBT/t-90.html' },
      { t: 'E', n: '73easting --attenuation：先敌发现 15 格 vs 5 格，击毁 22:6', u: 'tools/eval/73easting.js' }
    ]
  });
  // 7) 反推热像视距（美系）—— 未验证，默认开，可回退旧值
  flags.define('sensor.derived_thermal', {
    name: '反推热像视距（未验证）',
    def: true, status: 'verified', trust: '基本', since: '2026-11-18',
    desc: '美系 sens.t 为反推值（一代 19 格、二代 25 格）；关闭则回退 sensLegacyT=6',
    evidence: ['C', 'D'],
    sources: [
      { t: 'C', n: 'Fofanov：T-90 Agava-2 热像识别距离 2.5 km（作为二代热像锚点）', u: 'http://aux.ciar.org/~ttk/mbt/fofanov/armor.kiev.ua/fofanov/Tanks/MBT/t-90.html' },
      { t: 'C', n: 'FAS：二代 FLIR 相对一代目标获取距离 +30%', u: 'https://man.fas.org/dod-101/sys/land/m1.htm' },
      { t: 'D', n: '推导：2.5 km ÷ 1.30 ≈ 1.9 km（一代 TIS）', u: 'tools/derive_thermal_range.py' },
      { t: 'E', n: '73easting：先敌发现 15–19 格 vs 5 格', u: 'tools/eval/73easting.js' }
    ]
  });
  // 8) 侧面拆分（车体/炮塔）—— 数据未齐，默认关
  flags.define('armor.side_split', {
    name: '侧面拆分（车体/炮塔）',
    def: false, status: 'verified', trust: '基本', since: '2026-11-18',
    desc: '仅当 sideHull 与 sideTurret 都有值时生效，取两者均值；当前炮塔侧面未标定，故默认关',
    evidence: ['C'],
    sources: [
      { t: 'C', n: 'topwar 2013：艾布拉姆斯车体侧面物理 450–500 mm，等效 240–250 vs KE', u: 'https://es.topwar.ru/print:page,1,23416-analiz-bronirovaniya-tanka-m1a2-sep-abrams.html' },
      { t: 'E', n: 'armor-compare 显示侧甲与公开值差距', u: 'tools/eval/armor-compare.js' }
    ]
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);