/* ============================================================
 * MTSE systems/mechanics.js —— 扩展机制运行时
 *
 * 这些规则原先由 mods/advanced-combat、tank-damage、artillery-protocol、
 * urban-destruction、air-superiority、logistics、c2-morale、
 * realistic-vision 通过 monkey patch 注入。现在统一放进核心：
 *   - 每个机制都有独立开关（localStorage.mtse_mechanics）
 *   - 关掉即回到该项加入之前的行为
 *   - UI 由 js/ui/mechanics-panel.js 在“机制”页渲染
 *
 * 纯计算部分在 js/kernel/mechanics.js，Worker 可直接调用。
 * 本文件只负责游戏对象接线，仍保持主线程同步语义。
 * ============================================================ */
(function () {
  'use strict';
  if (window.MTSE_MECH) return;

  var K = (window.MTSE_KERNEL && window.MTSE_KERNEL.mechanics) || null;
  if (!K) { console.warn('[mechanics] kernel/mechanics.js 未加载'); return; }

  var LS = 'mtse_mechanics';
  var DEFAULTS = K.DEFAULT_FLAGS;
  var PRESETS = K.PRESETS;
  var flags = Object.assign({}, DEFAULTS);

  try {
    var raw = JSON.parse(localStorage.getItem(LS) || '{}');
    if (raw && typeof raw === 'object') {
      Object.keys(DEFAULTS).forEach(function (k) {
        if (raw[k] !== undefined) flags[k] = !!raw[k];
      });
    }
  } catch (e) { /* 损坏配置用默认 */ }

  function isOn(k) { return flags[k] !== false; }
  function save() {
    try { localStorage.setItem(LS, JSON.stringify(flags)); } catch (e) {}
  }
  function capOf(u) { return String((u && u.def && u.def.cap) || ''); }
  function catOf(u) { return (u && u.def && u.def.cat) || ''; }
  function mobOf(u) { return (u && u.def && u.def.mob) || ''; }
  function hasCap(u, txt) { return capOf(u).indexOf(txt) >= 0; }
  function addText(c, r, text, color) {
    if (typeof addEffect === 'function') {
      try { addEffect('text', c, r, { dur: 45, text: text, color: color || '#d29922' }); } catch (e) {}
    }
  }
  function say(msg, cls) {
    if (typeof log === 'function') { try { log(msg, cls || 'lg-sys'); } catch (e) {} }
  }
  function redraw() {
    try { if (typeof draw === 'function') draw(); } catch (e) {}
  }
  function refresh() {
    try { if (typeof recalcVisibility === 'function') recalcVisibility(); } catch (e) {}
    try { if (typeof updateUI === 'function') updateUI(); } catch (e) {}
    redraw();
  }

  /* ============================================================
   * 1) 烟幕 / 遮挡
   * ============================================================ */
  if (typeof G !== 'undefined') G.smokeCells = G.smokeCells || {};

  function smokeCells() {
    if (typeof G === 'undefined') return {};
    return G.smokeCells || (G.smokeCells = {});
  }

  function smokeKeys() { return Object.keys(smokeCells()); }

  function smokeAt(c, r) {
    var v = smokeCells()[c + ',' + r];
    return !!v;
  }

  function placeSmoke(c, r, turns) {
    smokeCells()[c + ',' + r] = { turns: turns === undefined ? 2 : turns };
  }

  function tickSmoke() {
    var cells = smokeCells();
    Object.keys(cells).forEach(function (k) {
      cells[k].turns--;
      if (cells[k].turns <= 0) delete cells[k];
    });
  }

  function smokeBlocks(a, b) {
    if (!isOn('smoke')) return null;
    return K.smokeBlocked(a, b, smokeKeys());
  }

  /* 烟幕可见图层：核心 draw 之后叠加，关掉烟幕开关就消失。 */
  wrap('draw', function (orig) {
    return function () {
      var r = orig.apply(this, arguments);
      if (!isOn('smoke')) return r;
      try {
        if (typeof ctx === 'undefined' || typeof hexCenter !== 'function' || typeof worldToScreen !== 'function') return r;
        var hs = HS * (G.cam ? G.cam.z : 1);
        Object.keys(smokeCells()).forEach(function (k) {
          var p = k.split(',').map(Number);
          var wc = hexCenter(p[0], p[1], HS);
          var sc = worldToScreen(wc.x, wc.y);
          ctx.fillStyle = 'rgba(185,185,185,0.62)';
          ctx.beginPath();
          ctx.arc(sc.x, sc.y, hs * 0.9, 0, Math.PI * 2);
          ctx.fill();
        });
      } catch (e) {}
      return r;
    };
  });

  /* ============================================================
   * 2) 通用包装
   * ============================================================ */
  function wrap(name, factory) {
    var orig = window[name];
    if (typeof orig !== 'function') {
      console.warn('[mechanics] 找不到函数，跳过包装: ' + name);
      return;
    }
    window[name] = factory(orig);
  }

  /* ============================================================
   * 3) 生成：燃油 / 坦克部件 / 多弹种 / 火炮部署 / 雷达
   * ============================================================ */
  var TANK_CATS = ['ARM', 'IFV', 'APC', 'NAV', 'HELI'];
  var HP_MULT = { ARM: 6, IFV: 4, APC: 3, NAV: 4, HELI: 4 };
  var PART_DEFS = {
    hull: { n: '车体', ratio: 1.2 },
    turret: { n: '炮塔', ratio: 0.9 },
    track: { n: '履带', ratio: 0.6 },
    engine: { n: '发动机', ratio: 0.4 },
    gun: { n: '火炮', ratio: 0.5 },
    ammo: { n: '弹药架', ratio: 0.3 }
  };

  function makeParts(u) {
    var ar = (u.def && u.def.armor) || {};
    var base = 100 + Math.max(0, u.maxHp || 0) * 5 + ((ar.f || 0) + (ar.s || 0)) * 0.1;
    var parts = {};
    Object.keys(PART_DEFS).forEach(function (k) {
      var max = base * PART_DEFS[k].ratio;
      parts[k] = { hp: max, max: max, destroyed: false };
    });
    return parts;
  }

  function ensureParts(u) {
    if (!u.parts) u.parts = makeParts(u);
  }

  function applyVehicleHp(u) {
    var mult = HP_MULT[catOf(u)] || 1;
    if (mult > 1 && u.maxHp === u.men) {
      u.maxHp = Math.max(1, u.def.men) * mult;
      u.hp = u.maxHp;
    }
  }

  function initFuel(u) {
    if (['wheel', 'track', 'air'].indexOf(mobOf(u)) >= 0) {
      u.fuel = 100;
      u.maxFuel = 100;
    } else {
      u.fuel = 0;
      u.maxFuel = 0;
    }
  }

  /* 多弹种：只改当前单位实例的 def，不影响同类单位。 */
  var AMMO_WEAPONS = [
    ['120mm APFSDS', 'cannon', 9, 850, 0.82, 2, 22],
    ['125mm APFSDS', 'cannon', 9, 900, 0.82, 2, 22],
    ['105mm APFSDS', 'cannon', 8, 600, 0.82, 2, 20],
    ['120mm HEAT', 'cannon', 9, 700, 0.85, 2, 16],
    ['125mm HEAT', 'cannon', 9, 750, 0.85, 2, 16],
    ['120mm HESH', 'cannon', 9, 500, 0.80, 2, 12, 0, 0, 1],
    ['125mm HESH', 'cannon', 9, 520, 0.80, 2, 12, 0, 0, 1],
    ['120mm HE', 'cannon', 9, 100, 0.88, 2, 24, 0, 0, 1],
    ['125mm HE', 'cannon', 9, 120, 0.88, 2, 24, 0, 0, 1],
    ['105mm HE', 'cannon', 8, 80, 0.86, 2, 24, 0, 0, 1],
    ['100mm HE', 'cannon', 9, 90, 0.86, 2, 40, 0, 0, 1]
  ];

  function ensureAmmoWeapons() {
    if (typeof WEAPON_LIB === 'undefined' || typeof WPN_BY_NAME === 'undefined') return;
    AMMO_WEAPONS.forEach(function (a) {
      if (WPN_BY_NAME[a[0]]) return;
      var row = [a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7] || 0, a[8] || 0, a[9] || 0, a[10] || ''];
      WEAPON_LIB.push(row);
      WPN_BY_NAME[a[0]] = row;
    });
  }
  ensureAmmoWeapons();

  function weaponByName(name) {
    if (typeof WPN_BY_NAME !== 'undefined' && WPN_BY_NAME[name]) return WPN_BY_NAME[name];
    if (typeof wpn === 'function') return wpn(name);
    return null;
  }

  function restoreTankWeapons(u) {
    if (!u || !u._multiAmmo || !u._baseDef) return;
    u.def = u._baseDef;
    u.ammo = (u._baseAmmo || u.def.weapons.map(function (w) { return w.ammo; })).slice();
    u.fired = (u._baseFired || u.def.weapons.map(function () { return 0; })).slice();
    u.mainGunFired = false;
    delete u._multiAmmo;
    delete u._baseDef;
    delete u._baseAmmo;
    delete u._baseFired;
  }

  function upgradeTankWeapons(u) {
    var def = u.def;
    if (!def || catOf(u) !== 'ARM' || def._multiAmmo) return false;
    var mainIdx = (def.weapons || []).findIndex(function (w) { return w.t === 'cannon'; });
    if (mainIdx < 0) return false;
    var mainW = def.weapons[mainIdx];
    var n = String(mainW.n || '');
    var names = null;
    if (n.indexOf('120mm') >= 0) names = ['120mm APFSDS', '120mm HEAT', '120mm HE'];
    else if (n.indexOf('125mm') >= 0) names = ['125mm APFSDS', '125mm HEAT', '125mm HE'];
    else if (n.indexOf('105mm') >= 0) names = ['105mm APFSDS'];
    else if (n.indexOf('100mm') >= 0) names = ['100mm HE'];
    if (!names) return false;

    var others = def.weapons.filter(function (_, i) { return i !== mainIdx; }).map(function (w) { return w.n; });
    var newNames = names.concat(others);
    var newWeapons = [];
    for (var i = 0; i < newNames.length; i++) {
      var a = weaponByName(newNames[i]);
      if (!a) return false;
      newWeapons.push({
        n: a[0], t: a[1], r: a[2], pen: a[3], acc: a[4], rof: a[5], ammo: a[6],
        guid: a[7] || 0, top: a[8] || 0, sup: a[9] || 0, band: a[10] || ''
      });
    }
    var newDef = Object.assign({}, def, {
      weapons: newWeapons,
      name: def.name.indexOf('多弹种') >= 0 ? def.name : def.name + ' (多弹种)',
      cap: capOf(u) + ',多弹种',
      _multiAmmo: true,
      _baseId: def.id
    });
    u._baseDef = def;
    u._baseAmmo = (u.ammo || []).slice();
    u._baseFired = (u.fired || []).slice();
    u._multiAmmo = true;
    u.def = newDef;
    u.ammo = newWeapons.map(function (w) { return w.ammo; });
    u.fired = newWeapons.map(function () { return 0; });
    u.mainGunFired = false;
    return true;
  }

  function initTank(u) {
    if (TANK_CATS.indexOf(catOf(u)) < 0) return;
    if (isOn('tankParts') || isOn('tankAmmo')) applyVehicleHp(u);
    if (isOn('tankParts')) ensureParts(u);
    if (isOn('tankAmmo') && catOf(u) === 'ARM') upgradeTankWeapons(u);
  }

  wrap('spawn', function (orig) {
    return function (defId, side, c, r, facing) {
      var u = orig.apply(this, arguments);
      if (!u) return u;
      if (isOn('fuel')) initFuel(u);
      initTank(u);
      if (isOn('airSuperiority')) u.radarOn = true;
      if (isOn('artilleryProtocol') && catOf(u) === 'ARTY') u._isDeployed = true;
      return u;
    };
  });

  /* ============================================================
   * 4) 视线：烟幕 + 真实视野
   * ============================================================ */
  wrap('hasLOS', function (orig) {
    return function (a, b) {
      if (a && b && smokeBlocks(a, b)) return false;
      return orig.apply(this, arguments);
    };
  });

  var CAT_BASE_SIGHT = {
    INF: 11, ENG: 11, MEDIC: 11, SF: 13, RECON: 19,
    ARM: 22, IFV: 20, APC: 18, NAV: 15, ARTY: 14, AD: 25,
    HELI: 35, AIR: 50, UAV: 40, EW: 18, LOG: 8, FORT: 15, MINE: 1
  };
  var CAP_BONUS = {
    '夜视': 2, '红外': 6, '热像': 6, '热成像': 6,
    '狙击': 4, '侦察': 4, '光学': 3, '光电': 4
  };
  var VISION = {
    base: 11,
    stealthThreshold: 0.4,
    airNoRadar: 0.7
  };

  function realisticRange(u) {
    if (!u || !u.def) return VISION.base;
    var cat = catOf(u);
    var cap = capOf(u);
    var range = (CAT_BASE_SIGHT[cat] !== undefined) ? CAT_BASE_SIGHT[cat] : VISION.base;
    cap.split(',').map(function (s) { return s.trim(); }).filter(Boolean).forEach(function (t) {
      range += (CAP_BONUS[t] || 0);
    });
    if (cat === 'UAV') range = Math.max(range, 25 + ((u.def.sens && u.def.sens.t) || 5) * 2);
    else if (cat === 'AIR') range = Math.max(range, 40 + ((u.def.sens && u.def.sens.t) || 5) * 2);
    else if (cat === 'HELI') range = Math.max(range, 20 + ((u.def.sens && u.def.sens.t) || 5));
    else if (cat === 'AD' && ((u.def.sens && u.def.sens.radar) || 0) > 0) range = Math.max(range, 30);

    var isInf = ['INF', 'SF', 'RECON', 'FORT'].indexOf(cat) >= 0 && mobOf(u) !== 'air';
    if (!isInf) {
      range *= Math.max(0.15, Math.min(1, 1 - (u.jamming || 0) / 30));
      if (G.commLinks && G.commLinks[u.side] && G.commLinks[u.side].strength < 50) range *= 0.8;
    }
    if (u.stance === 'defense') range *= 1.15;
    if (u.stance === 'attack') range *= 0.9;
    if (u.sensorDown > 0) range *= 0.4;
    return Math.max(1, range);
  }

  function terrainIdAt(c, r) {
    try {
      var cell = cellAt(c, r);
      return cell && TERRAIN[cell.t] ? TERRAIN[cell.t].id : '';
    } catch (e) { return ''; }
  }

  function realisticCanSee(observer, target) {
    if (!observer || !target) return false;
    if (observer.side === target.side) return true;
    if (observer.dead || target.dead || observer.carriedBy) return false;
    var d = hexDist(observer, target);
    var sr = sensorRange(observer);
    if (d > sr) return false;
    if (!hasLOS(observer, target)) return false;

    if (target.def.mob === 'air') {
      var rp = (typeof radarParams === 'function') ? radarParams(observer) : null;
      if (rp && observer.radarOn !== false) {
        if (typeof radarSNR === 'function') return radarSNR(observer, target) > 10;
        return true;
      }
      return d <= sr * VISION.airNoRadar;
    }

    var cell = cellAt(target.c, target.r);
    var terr = cell ? TERRAIN[cell.t] : { con: 0 };
    var isStill = !target.moving && ((target.moved || 0) === 0);
    var isDefending = (target.stance === 'defense') || ((target.dugIn || 0) > 0);
    var isGoodCover = (terr.con || 0) >= VISION.stealthThreshold;
    var hasFired = target.fired && target.fired.some(function (f) { return f > 0; });
    var capStr = capOf(observer);
    var hasThermal = capStr.indexOf('热像') >= 0 || capStr.indexOf('红外') >= 0 || capStr.indexOf('热成像') >= 0;
    var hasRadar = (typeof radarParams === 'function' && radarParams(observer) !== null) && observer.radarOn !== false;
    var isRecon = (catOf(observer) === 'RECON' || catOf(observer) === 'SF');

    if (isStill && isDefending && isGoodCover && !hasFired) {
      var detectRange = sr * 0.5;
      if (['ARM', 'IFV', 'APC'].indexOf(catOf(target)) >= 0) detectRange *= 1.5;
      if (hasThermal || hasRadar || isRecon) return d <= sr * 0.8;
      return d <= 2;
    }
    return true;
  }

  wrap('sensorRange', function (orig) {
    return function (u) {
      var base = isOn('realisticVision') ? realisticRange(u) : orig.apply(this, arguments);
      if (isOn('urbanDestruction')) base = K.urbanSensor(base, terrainIdAt(u.c, u.r));
      // 天气由 ultimate-upgrade 的外层 sensorRange 统一处理，这里不要重复乘。
      return base;
    };
  });

  wrap('canSee', function (orig) {
    return function (observer, target) {
      if (isOn('airSuperiority') && target && target.def && target.def.mob === 'air') {
        var hasRadar = false;
        try {
          hasRadar = G.units.some(function (u) {
            return !u.dead && u.side === observer.side && u.radarOn && u.def.sens && u.def.sens.radar >= 5;
          });
        } catch (e) {}
        if (K.iadsCanSee(
          { cat: catOf(observer) },
          { mob: target.def.mob },
          { hasRadar: hasRadar, dist: hexDist(observer, target) }
        )) return true;
      }
      if (isOn('realisticVision')) return realisticCanSee(observer, target);
      return orig.apply(this, arguments);
    };
  });

  /* ============================================================
   * 5) 命中率修正
   * ============================================================ */
  function cellElev(c, r) {
    try { var cell = cellAt(c, r); return cell ? (cell.elev || 0) : 0; } catch (e) { return 0; }
  }

  wrap('hitChance', function (orig) {
    return function (shooter, target, w, dist) {
      var p = orig.apply(this, arguments);
      if (p <= 0) return p;
      var ctx = {};
      if (isOn('realisticVision') || isOn('tankParts') || isOn('turretPenalty')) {
        ctx.moving = !!shooter.moving;
        ctx.moved = shooter.moved || 0;
        ctx.vehicle = ['ARM', 'IFV', 'APC'].indexOf(catOf(shooter)) >= 0;
        ctx.targetElev = cellElev(target.c, target.r);
        ctx.shooterElev = cellElev(shooter.c, shooter.r);
        ctx.indirect = ['howitzer', 'mortar', 'mlrs'].indexOf(w.t) >= 0;
        ctx.turretDamaged = !!shooter.turretDamaged;
        // 天气命中修正由 ultimate-upgrade 的外层 hitChance 处理，避免双乘。
      }
      if (isOn('airSuperiority') && G._aiThreat && G._aiThreat[shooter.side]) {
        ctx.aiThreat = !!G._aiThreat[shooter.side].highThreatSet && G._aiThreat[shooter.side].highThreatSet.has(target.uid);
      }
      if (G._threatMemory && G._threatMemory[target.uid] && (G._threatMemory[target.uid][shooter.side] || 0) > 0) {
        ctx.threatMemory = true;
      }
      return K.hitModifiers(p, ctx);
    };
  });

  /* ============================================================
   * 6) 伤害：坦克分层装甲 + 部位
   * ============================================================ */
  var FACING_CN = { front: '正面', side: '侧面', rear: '后方', top: '顶甲', belly: '底甲' };

  function detectAmmoType(w) {
    var n = String((w && w.n) || '');
    if (/APFSDS|APDS|脱壳穿甲/.test(n)) return 'APFSDS';
    if (/HEAT|破甲/.test(n)) return 'HEAT';
    if (/HESH|碎甲/.test(n)) return 'HESH';
    if (/\bHE\b|HE-FRAG|榴弹/.test(n) || (w && ['howitzer', 'mortar', 'mlrs'].indexOf(w.t) >= 0)) return 'HE';
    return 'AP';
  }

  function rollPart(hitFacing, isTop) {
    var r = Math.random();
    if (isTop) return r < 0.5 ? 'turret' : r < 0.8 ? 'ammo' : 'hull';
    if (hitFacing === 'front') return r < 0.6 ? 'hull' : r < 0.9 ? 'turret' : 'track';
    if (hitFacing === 'side') return r < 0.3 ? 'hull' : r < 0.7 ? 'track' : r < 0.9 ? 'turret' : 'engine';
    return r < 0.2 ? 'hull' : r < 0.7 ? 'engine' : 'turret';
  }

  function partDamage(u, partKey, dmg) {
    if (!u.parts || !u.parts[partKey]) return;
    var p = u.parts[partKey];
    if (p.destroyed) return;
    p.hp -= dmg * 10;
    if (p.hp > 0) return;
    p.hp = 0;
    p.destroyed = true;
    if (partKey === 'track') {
      u.mp = Math.floor(u.mp / 2);
      addText(u.c, u.r, '履带断裂', '#d29922');
      say('💥 ' + u.def.name + ' 履带断裂，机动减半', 'lg-hit');
    } else if (partKey === 'engine') {
      u.mp = 0;
      addText(u.c, u.r, '发动机损毁', '#f85149');
      say('💥 ' + u.def.name + ' 发动机损毁，无法移动', 'lg-hit');
    } else if (partKey === 'gun') {
      u.fired = (u.fired || []).map(function () { return 1; });
      addText(u.c, u.r, '火炮损毁', '#f85149');
      say('💥 ' + u.def.name + ' 火炮损毁，无法开火', 'lg-hit');
    } else if (partKey === 'turret') {
      u.turretDamaged = true;
      addText(u.c, u.r, '炮塔卡死', '#d29922');
      say('💥 ' + u.def.name + ' 炮塔卡死，命中率下降', 'lg-hit');
    } else if (partKey === 'ammo') {
      u.hp = 0;
      u.dead = true;
      addText(u.c, u.r, '弹药架殉爆', '#f85149');
      say('💥💥 ' + u.def.name + ' 弹药架殉爆！', 'lg-hit');
      if (typeof addEffect === 'function') addEffect('explosion', u.c, u.r, { dur: 60, size: 2.5, color: '#ff6020' });
      // 残骸由 resolveShot/orderFire/area-fire 统一生成，避免重复。
    } else if (partKey === 'hull') {
      u.hp -= 2;
      if (u.hp <= 0) {
        u.dead = true;
        if (typeof addEffect === 'function') addEffect('explosion', u.c, u.r, { dur: 50, size: 2, color: '#ff6020' });
      }
    }
  }

  wrap('computeDamage', function (orig) {
    return function (w, target, isSoft, hitFacing, isTop, geom) {
      if (isSoft || !target.def || TANK_CATS.indexOf(catOf(target)) < 0) {
        return orig.apply(this, arguments);
      }
      var partsOn = isOn('tankParts') &&
        !(window.MTSE_BAL && window.MTSE_BAL.FLAGS && window.MTSE_BAL.FLAGS.parts === false);
      if (partsOn) ensureParts(target);
      var ammoType = detectAmmoType(w);

      // 高爆靠爆轰超压，不吃斜厚/转正；与原 tank-damage 一致。
      if (ammoType === 'HE') {
        var baseArmor = armorAt(target, hitFacing, isTop);
        if (w.pen < baseArmor * 0.3) return rnd(0.2, 0.6);
        return rnd(0.8, 1.8);
      }

      if (window.MTSE_BAL && !isSoft) {
        var g = geom || window.MTSE_BAL.geomFromFace(hitFacing, isTop);
        // 装甲只给"基甲 + 附加装甲"，爆反由 MTSE_BAL 的分层模型单独加成，避免重复计算
        var rep = window.MTSE_BAL.resolveGeom(w, target, g,
          function (face) { return armorAt(target, face, face === 'top', 'kin', true); }, ammoType);
        if (partsOn && rep.part && rep.dmg > 0.05) partDamage(target, rep.part.part, rep.dmg);
        if (rep.crewWounded) {
          target.crewWounded = (target.crewWounded || 0) + 1;
          if (rep.loaderHit) {
            target.loaderWounded = true;
            say('💥 ' + target.def.name + ' 装填手伤亡，装填变慢', 'lg-hit');
          }
        }
        if (rep.ricochet) {
          addText(target.c, target.r, '跳弹', '#8b949e');
          say('↗ ' + w.n + ' 命中 ' + target.def.name + ' ' + (FACING_CN[g.face] || g.face) + ' 跳弹', 'lg-hit');
        }
        target._lastHit = rep;
        return rep.dmg;
      }

      var dmg = orig.apply(this, arguments);
      if (partsOn && dmg > 0.5) partDamage(target, rollPart(hitFacing, isTop), dmg);
      return dmg;
    };
  });

  /* ============================================================
   * 7) 射击后效果：压制 / 反辐射 / 指挥部被毁
   * ============================================================ */
  wrap('resolveShot', function (orig) {
    return function (shooter, target, wIdx, mode) {
      var res = orig.apply(this, arguments);
      if (!res || !res.ok) return res;
      var w = shooter.def.weapons[wIdx];

      if (isOn('suppression') && w && w.t === 'mg' && res.effectiveHits > 0) {
        target.sup = Math.min(20, target.sup + 6);
        target.morale = Math.max(1, target.morale - 1.2);
        addText(target.c, target.r, '火力压制!', '#d29922');
      }

      if (isOn('airSuperiority') && res.hits > 0 && w && String(w.n).indexOf('反辐射') >= 0 &&
          target.def.sens && target.def.sens.radar > 0) {
        target.radarOn = false;
        target._radarOffTurns = 3;
        say('🚨 ' + target.def.name + ' 遭到反辐射打击，雷达被迫关机 3 回合！', 'lg-comm');
      }

      if (isOn('c2Morale') && target.dead && hasCap(target, '指挥')) {
        var side = target.side;
        say('💀 噩耗！' + target.def.name + ' 被摧毁，' + (side === 0 ? '蓝' : '红') + '方指挥链瘫痪！', 'lg-hit');
        G.units.forEach(function (u) {
          if (u.side !== side || u.dead) return;
          u.mp = Math.max(0, Math.floor(u.mp * 0.5));
          u.morale = Math.max(1, u.morale - 3);
          if (G.ai[side]) { u.aiControlled = true; u._macro = { cmd: 'retreat' }; }
        });
      }
      return res;
    };
  });

  /* ============================================================
   * 8) 火炮协议 / 制空权
   * ============================================================ */
  var ARTY_WEAPONS = ['howitzer', 'mlrs', 'mortar'];

  wrap('performMove', function (orig) {
    return function (unit, target) {
      var res = orig.apply(this, arguments);
      if (!res || !unit) return res;
      if (isOn('fuel') && unit.fuel !== undefined) {
        var cost = (unit.moveTarget && unit.moveTarget.cost) || hexDist(unit, target);
        unit.fuel = Math.max(0, unit.fuel - cost * 5);
        if (unit.fuel <= 0 && unit.mp > 0) {
          unit.mp = 0;
          say('⛽ ' + unit.def.name + ' 燃油耗尽，无法移动！', 'lg-hit');
        }
      }
      if (isOn('artilleryProtocol') && catOf(unit) === 'ARTY' && unit._isDeployed) {
        unit._isDeployed = false;
        say('🚚 ' + unit.def.name + ' 移动中，已收起阵地', 'lg-sys');
      }
      return res;
    };
  });

  wrap('orderFire', function (orig) {
    return function (shooter, target, wIndices, mode) {
      if (!shooter || !target || shooter.dead || target.dead) return;
      var isArty = catOf(shooter) === 'ARTY' ||
        (wIndices || []).some(function (i) { return ARTY_WEAPONS.indexOf((shooter.def.weapons[i] || {}).t) >= 0; });

      if (isOn('artilleryProtocol') && isArty && !shooter._isDeployed) {
        if (shooter.mp < 1) {
          say('⏳ ' + shooter.def.name + ' 正在架设中，无法开火', 'lg-sys');
          return;
        }
        shooter.mp -= 1;
        shooter._isDeployed = true;
        addText(shooter.c, shooter.r, '架设阵地', '#f0b72f');
        say('🎯 ' + shooter.def.name + ' 耗费1MP完成阵地架设，下回合可开火', 'lg-ok');
        return;
      }

      if (isOn('airSuperiority') && shooter.def.mob === 'air' && target.def.mob !== 'air') {
        var myAir = G.units.filter(function (u) { return !u.dead && u.side === shooter.side && u.def.cat === 'AIR'; }).length;
        var enAir = G.units.filter(function (u) { return !u.dead && u.side !== shooter.side && u.def.cat === 'AIR'; }).length;
        if (enAir > myAir * 2 && Math.random() < 0.4) {
          say('✈️ ' + shooter.def.name + ' 在缺乏制空权的情况下出击，被敌方战机拦截击落！', 'lg-hit');
          shooter.dead = true;
          if (typeof spawnWreck === 'function') { try { spawnWreck(shooter); } catch (e) {} }
          return;
        }
      }
      return orig.apply(this, arguments);
    };
  });

  /* ============================================================
   * 9) 区域火力：散布 / 城市破坏
   * ============================================================ */
  wrap('executeAreaFire', function (orig) {
    return function (shooter, center, wIndices, mode) {
      var c = center;
      var hasIndirect = (wIndices || []).some(function (i) {
        return ARTY_WEAPONS.indexOf((shooter.def.weapons[i] || {}).t) >= 0;
      });
      if (isOn('artilleryDrift') && hasIndirect) {
        var drift = K.artilleryDrift(center, true);
        if (drift.drift) {
          c = { c: drift.c, r: drift.r };
          say('💥 火炮散布：落点偏移至 (' + c.c + ',' + c.r + ')', 'lg-ranged');
        }
      }
      var res = orig.call(this, shooter, c, wIndices, mode);
      if (isOn('urbanDestruction') && res && hasIndirect) {
        var cell = cellAt(c.c, c.r);
        if (cell) {
          var tid = TERRAIN[cell.t] ? TERRAIN[cell.t].id : '';
          var changed = false;
          if (cell.fort > 0) { cell.fort = 0; changed = true; }
          if (['city', 'capital', 'village'].indexOf(tid) >= 0) {
            cell.t = T_IDX['rubble']; changed = true;
          } else if (['forest', 'dforest'].indexOf(tid) >= 0) {
            cell.t = T_IDX['mud']; changed = true;
          }
          if (changed) {
            say('💥 重火力将 (' + c.c + ',' + c.r + ') 的地形彻底摧毁！', 'lg-ranged');
            if (typeof addEffect === 'function') addEffect('explosion', c.c, c.r, { dur: 60, size: 2.5, color: '#ff0000' });
            try { recalcVisibility(); } catch (e) {}
          }
        }
      }
      return res;
    };
  });

  /* ============================================================
   * 10) 回合末：后勤 / 包围 / 烟幕 / 雷达 / 弹幕
   * ============================================================ */
  function tickCreepingBarrage() {
    if (!isOn('creepingBarrage') || !G.creepingBarrage) return;
    var cb = G.creepingBarrage;
    G.units.filter(function (u) { return !u.dead && u.side === cb.side && catOf(u) === 'ARTY'; }).forEach(function (arty) {
      var list = (arty.def.weapons || []).map(function (w, i) { return i; }).filter(function (i) {
        return ARTY_WEAPONS.indexOf(arty.def.weapons[i].t) >= 0;
      });
      if (!list.length) return;
      var old = (arty.fired || []).slice();
      arty.fired = arty.fired.map(function () { return 0; });
      try { executeAreaFire(arty, { c: cb.c, r: cb.r }, list, 'suppress'); } catch (e) {}
      arty.fired = old;
    });
    cb.turns--;
    cb.r -= 1;
    if (cb.turns <= 0) G.creepingBarrage = null;
  }

  wrap('endTurn', function (orig) {
    return function () {
      if (isOn('c2Morale')) {
        G.units.forEach(function (u) {
          if (u.dead || u.hp > u.maxHp * 0.2 || ['FORT', 'MINE'].indexOf(catOf(u)) >= 0) return;
          var enemy = 0, ally = 0;
          hexNeighbors(u.c, u.r).forEach(function (n) {
            var v = unitAt(n.c, n.r);
            if (!v) return;
            if (v.side === u.side) ally++; else enemy++;
          });
          if (enemy >= 3 && ally === 0 && u.morale < 5) {
            u.dead = true;
            addText(u.c, u.r, '投降', '#ffffff');
            say('🏳️ ' + u.def.name + ' 陷入重围且士气崩溃，放下武器投降！', 'lg-sys');
          }
        });
      }

      if (isOn('smoke')) tickSmoke();
      tickCreepingBarrage();

      if (isOn('airSuperiority')) {
        G.units.forEach(function (u) {
          if (u._radarOffTurns > 0) {
            u._radarOffTurns--;
            if (u._radarOffTurns <= 0) {
              u.radarOn = true;
              say('📡 ' + u.def.name + ' 雷达重新开机', 'lg-comm');
            }
          }
        });
      }

      var r = orig.apply(this, arguments);

      if (isOn('fuel')) {
        G.units.forEach(function (u) {
          if (u.dead || u.carriedBy || u.fuel === undefined || !u.maxFuel) return;
          var supplier = G.units.find(function (s) {
            return !s.dead && s.side === u.side &&
              (hasCap(s, '补给') || hasCap(s, '指挥')) && hexDist(u, s) <= 4;
          });
          if (supplier) u.fuel = Math.min(100, u.fuel + 30);
          else {
            u.fuel = Math.max(0, u.fuel - 5);
            if (u.fuel <= 0) u.mp = 0;
          }
        });
      }
      return r;
    };
  });

  /* ============================================================
   * 11) 快捷键：烟幕 T / 徐进弹幕 B
   * ============================================================ */
  window.addEventListener('keydown', function (e) {
    var tag = (document.activeElement && document.activeElement.tagName) || '';
    if (['INPUT', 'TEXTAREA', 'SELECT'].indexOf(tag) >= 0) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (isOn('smoke') && (e.key === 't' || e.key === 'T')) {
      if (G.side !== 0 || !G.sel || G.sel.dead || !G.hover) return;
      var u = G.sel;
      if (u.mp < 1) { say('MP不足，无法释放烟幕', 'lg-sys'); return; }
      u.mp -= 1;
      placeSmoke(G.hover.c, G.hover.r, 2);
      if (typeof addEffect === 'function') addEffect('smoke', G.hover.c, G.hover.r, { dur: 200, color: '#cccccc' });
      say('💨 ' + u.def.name + ' 在 (' + G.hover.c + ',' + G.hover.r + ') 投放烟幕弹', 'lg-ok');
      redraw();
    }

    if (isOn('creepingBarrage') && (e.key === 'b' || e.key === 'B')) {
      if (G.side !== 0 || !G.sel || !G.hover) return;
      if (catOf(G.sel) !== 'ARTY') { say('只有火炮单位可呼叫徐进弹幕', 'lg-sys'); return; }
      G.creepingBarrage = { c: G.hover.c, r: G.hover.r, side: G.side, turns: 3 };
      say('💥 ' + G.sel.def.name + ' 呼叫徐进弹幕：目标区 (' + G.hover.c + ',' + G.hover.r + ')，持续 3 回合', 'lg-ranged');
    }
  });

  /* ============================================================
   * 12) UI 状态
   * ============================================================ */
  wrap('updateUI', function (orig) {
    return function () {
      var r = orig.apply(this, arguments);
      try {
        var si = document.getElementById('selInfo');
        if (!si || !G.sel || G.sel.dead) return r;
        var old = document.getElementById('mechArtyState');
        if (old) old.remove();
        if (isOn('artilleryProtocol') && catOf(G.sel) === 'ARTY') {
          var row = document.createElement('div');
          row.id = 'mechArtyState';
          row.className = 'row';
          row.innerHTML = '<span class="k">火炮状态</span><span class="v" style="color:' +
            (G.sel._isDeployed ? '#3fb950' : '#d29922') + '">' +
            (G.sel._isDeployed ? '已架设' : '未架设') + '</span>';
          si.appendChild(row);
        }
      } catch (e) {}
      return r;
    };
  });

  /* ============================================================
   * 13) 对外 API
   * ============================================================ */
  function applyToExisting() {
    if (typeof G === 'undefined' || !G.units) return;
    G.units.forEach(function (u) {
      if (!u || u.dead) return;
      if (isOn('fuel') && u.fuel === undefined) initFuel(u);
      if (!isOn('tankAmmo') && u._multiAmmo) restoreTankWeapons(u);
      initTank(u);
      if (isOn('airSuperiority')) u.radarOn = true;
      if (isOn('artilleryProtocol') && catOf(u) === 'ARTY' && u._isDeployed === undefined) u._isDeployed = true;
    });
  }

  function setFlags(patch, opts) {
    if (patch && typeof patch === 'object') {
      Object.keys(DEFAULTS).forEach(function (k) {
        if (patch[k] !== undefined) flags[k] = !!patch[k];
      });
    }
    save();
    applyToExisting();
    if (!opts || opts.recalc !== false) refresh();
    return Object.assign({}, flags);
  }

  function setFlag(k, on, opts) {
    if (!(k in DEFAULTS)) return isOn(k);
    var p = {};
    p[k] = !!on;
    setFlags(p, opts);
    return !!on;
  }

  function applyPreset(name) {
    var p = PRESETS[name];
    if (!p) return Object.assign({}, flags);
    return setFlags(p, { recalc: true });
  }

  function reset() { return setFlags(DEFAULTS, { recalc: true }); }

  window.MTSE_MECH = {
    version: '1.0.0',
    get flags() { return Object.assign({}, flags); },
    defaults: DEFAULTS,
    groups: K.FLAG_GROUPS,
    presets: PRESETS,
    isOn: isOn,
    setFlag: setFlag,
    setFlags: setFlags,
    applyPreset: applyPreset,
    reset: reset,
    smokeCells: smokeCells,
    smokeKeys: smokeKeys,
    smokeAt: smokeAt,
    smokeBlocks: smokeBlocks,
    placeSmoke: placeSmoke,
    tickSmoke: tickSmoke,
    losBetween: function (f, a, b, opts) {
      return K.losVisible(f, a, b, Object.assign({}, opts || {}, { smoke: smokeKeys() }));
    }
  };

  // 让 Worker 的侦察查询也能带上烟幕；shell 会读取这个数组。
  window.MTSE_MECH.smokeList = smokeKeys;

  console.log('[mechanics] 扩展机制运行时已加载（' + Object.keys(flags).length + ' 项开关）');
})();