/* ============================================================
 * MTSE core/formations.js
 * 多层编队：营/连/排/班/组
 *
 * 约定：
 *  - G.formations 是扁平节点表，parentId 是唯一父子真相；
 *  - childIds / unit.chain / f.depth / f.code 都是派生缓存；
 *  - 一个单位只有一个 organic formationId；
 *  - 上级节点默认不占格、不参战，只负责指挥与编成；
 *  - G.taskForces 继续保留，作为旧的扁平战斗群兼容层。
 * ============================================================ */
'use strict';

var FORMATION_RANKS = {
  TF: 0,
  BN: 5,
  CO: 4,
  PLT: 3,
  SQD: 2,
  TM: 1
};

var FORMATION_LABELS = {
  TF: '战斗群',
  BN: '营',
  CO: '连',
  PLT: '排',
  SQD: '班',
  TM: '组'
};

var FORMATION_COLORS = {
  TF: '#a371f7',
  BN: '#4a90d9',
  CO: '#39c5bb',
  PLT: '#f0b72f',
  SQD: '#8b949e',
  TM: '#8b949e'
};

function formationRank(echelon) {
  return FORMATION_RANKS[echelon] != null ? FORMATION_RANKS[echelon] : 0;
}

function formationLabel(echelon) {
  return FORMATION_LABELS[echelon] || echelon || '编队';
}

function formationList() {
  return Array.isArray(G.formations) ? G.formations : [];
}

function formationById(id) {
  if (!id) return null;
  return formationList().find(function (f) { return f.id === id; }) || null;
}

function formationChildren(f) {
  if (!f) return [];
  return formationList().filter(function (x) { return x.parentId === f.id; });
}

function formationRoots(side) {
  return formationList().filter(function (f) {
    return (side == null || f.side === side) && !f.parentId;
  });
}

function formationForSide(side) {
  return formationList().filter(function (f) { return f.side === side; });
}

function formationDepth(f) {
  var d = 0;
  var cur = f;
  var guard = 0;
  while (cur && cur.parentId && guard++ < 32) {
    cur = formationById(cur.parentId);
    if (!cur) break;
    d++;
  }
  return d;
}

function formationPath(f) {
  var names = [];
  var cur = f;
  var guard = 0;
  while (cur && guard++ < 32) {
    names.unshift(cur.name || formationLabel(cur.echelon));
    cur = cur.parentId ? formationById(cur.parentId) : null;
  }
  return names.join(' / ');
}

/**
 * 递归取叶子单位（含直接挂在当前节点的单位）。
 * 不去重单位“是否同一对象”，按 uid 去重。
 */
function formationUnitList(f, includeDead) {
  var out = [];
  var seen = Object.create(null);
  function walk(node) {
    if (!node) return;
    (node.unitUids || []).forEach(function (uid) {
      if (seen[uid]) return;
      seen[uid] = 1;
      var u = (G.units || []).find(function (x) { return x.uid === uid; });
      if (u && (includeDead || !u.dead)) out.push(u);
    });
    formationChildren(node).forEach(walk);
  }
  walk(f);
  return out;
}

function formationAllUnitUids(f) {
  return formationUnitList(f, true).map(function (u) { return u.uid; });
}

function formationAliveCount(f) {
  return formationUnitList(f, false).length;
}

function formationTotalCount(f) {
  return formationUnitList(f, true).length;
}

function formationCanContain(parent, childEchelon) {
  if (!parent) return true;
  return formationRank(parent.echelon) > formationRank(childEchelon);
}

function formationNextEchelon(parent) {
  if (!parent) return 'BN';
  var order = ['BN', 'CO', 'PLT', 'SQD', 'TM'];
  var idx = order.indexOf(parent.echelon);
  if (idx >= 0 && idx < order.length - 1) return order[idx + 1];
  if (parent.echelon === 'TF') return 'BN';
  return 'TM';
}

function formationShortCode(f) {
  if (!f) return '';
  var names = [];
  var cur = f;
  var guard = 0;
  while (cur && guard++ < 32) {
    names.unshift(cur.name || '');
    cur = cur.parentId ? formationById(cur.parentId) : null;
  }
  var nums = names.map(function (n) {
    var m = String(n).match(/(\d+)/);
    return m ? m[1] : '';
  }).filter(Boolean);
  return nums.length ? nums.join('-') : formationLabel(f.echelon);
}

function formationNameFor(parent, echelon) {
  var siblings = parent
    ? formationChildren(parent)
    : formationRoots(parent ? parent.side : (G.side || 0));
  var base = formationLabel(echelon);
  var used = Object.create(null);
  siblings.forEach(function (f) { used[f.name] = 1; });
  var n = siblings.length + 1;
  var name = n + base;
  while (used[name]) { n++; name = n + base; }
  return name;
}

function formationNewId(side) {
  return 'fm_' + (side == null ? 0 : side) + '_' + Date.now().toString(36) + '_' +
    Math.random().toString(36).slice(2, 6);
}

/**
 * 重建所有派生字段，修复悬挂 parent / 循环 / 重复单位。
 * 可反复调用，幂等。
 */
function formationNormalize() {
  if (!Array.isArray(G.formations)) G.formations = [];
  var list = G.formations.filter(function (f) { return f && f.id; });
  G.formations = list;

  var byId = Object.create(null);
  list.forEach(function (f) {
    byId[f.id] = f;
    if (!f.echelon) f.echelon = 'TF';
    if (!Array.isArray(f.unitUids)) f.unitUids = [];
    if (f.side == null) f.side = G.side || 0;
    if (!f.name) f.name = formationNameFor(null, f.echelon);
    if (!f.mission) f.mission = 'defend';
    if (f.leaderUid == null) f.leaderUid = null;
  });

  // 清理 parentId：必须存在、不能自指、不能成环、不能层级倒挂
  list.forEach(function (f) {
    if (!f.parentId) { f.parentId = null; return; }
    if (f.parentId === f.id || !byId[f.parentId]) { f.parentId = null; return; }
    if (!formationCanContain(byId[f.parentId], f.echelon)) f.parentId = null;
    // 环检测
    var seen = Object.create(null);
    var cur = f;
    var guard = 0;
    while (cur && cur.parentId && guard++ < 64) {
      if (seen[cur.id]) { f.parentId = null; break; }
      seen[cur.id] = 1;
      cur = byId[cur.parentId];
    }
  });

  // 清理 unitUids：只保留真实单位；同一单位只允许一个 organic 归属
  var owner = Object.create(null);
  list.forEach(function (f) {
    var uniq = [];
    (f.unitUids || []).forEach(function (uid) {
      if (uid == null || owner[uid]) return;
      var exists = (G.units || []).some(function (u) { return u.uid === uid; });
      if (!exists) return;
      owner[uid] = f.id;
      if (uniq.indexOf(uid) < 0) uniq.push(uid);
    });
    f.unitUids = uniq;
  });

  // 派生 childIds / depth / code
  list.forEach(function (f) { f.childIds = []; });
  list.forEach(function (f) {
    if (f.parentId && byId[f.parentId]) byId[f.parentId].childIds.push(f.id);
  });
  list.forEach(function (f) {
    f.depth = formationDepth(f);
    f.code = formationShortCode(f);
    f.color = FORMATION_COLORS[f.echelon] || '#8b949e';
  });

  // 单位侧缓存
  (G.units || []).forEach(function (u) {
    u.formationId = owner[u.uid] || null;
    u.chain = [];
    var cur = u.formationId ? byId[u.formationId] : null;
    var guard = 0;
    while (cur && guard++ < 32) {
      u.chain.unshift(cur.id);
      cur = cur.parentId ? byId[cur.parentId] : null;
    }
  });

  if (G.formationSelId && !byId[G.formationSelId]) G.formationSelId = null;
  return G.formations;
}

function formationCreate(opts) {
  opts = opts || {};
  var side = opts.side != null ? opts.side : (G.side || 0);
  var echelon = FORMATION_RANKS[opts.echelon] != null ? opts.echelon : 'BN';
  var parent = opts.parentId ? formationById(opts.parentId) : (opts.parent || null);
  if (parent && !formationCanContain(parent, echelon)) parent = null;

  var f = {
    id: opts.id || formationNewId(side),
    side: side,
    echelon: echelon,
    name: opts.name || formationNameFor(parent, echelon),
    parentId: parent ? parent.id : null,
    childIds: [],
    unitUids: [],
    leaderUid: opts.leaderUid != null ? opts.leaderUid : null,
    mission: opts.mission || 'defend',
    aiControlled: !!opts.aiControlled,
    macro: opts.macro || null,
    attachedTo: opts.attachedTo || null,
    formedAt: opts.formedAt != null ? opts.formedAt : G.turn,
    color: FORMATION_COLORS[echelon] || '#8b949e'
  };
  G.formations.push(f);
  formationAttachUnits(opts.units || [], f);
  formationNormalize();
  return f;
}

/**
 * 把单位挂到编队；从原 organic 编队自动移除。
 */
function formationAttachUnits(units, f) {
  if (!f || !units || !units.length) return 0;
  var moved = 0;
  units.forEach(function (u) {
    if (!u) return; // 死亡单位也允许保留/挂入
    var old = u.formationId ? formationById(u.formationId) : null;
    if (old && old.unitUids) old.unitUids = old.unitUids.filter(function (x) { return x !== u.uid; });
    if (f.unitUids.indexOf(u.uid) < 0) f.unitUids.push(u.uid);
    u.formationId = f.id;
    moved++;
  });
  formationNormalize();
  return moved;
}

function formationDetachUnits(units) {
  if (!units || !units.length) return 0;
  var n = 0;
  units.forEach(function (u) {
    if (!u) return;
    var f = u.formationId ? formationById(u.formationId) : null;
    if (f && f.unitUids) f.unitUids = f.unitUids.filter(function (x) { return x !== u.uid; });
    u.formationId = null;
    u.chain = [];
    n++;
  });
  formationNormalize();
  return n;
}

function formationAddChild(parent, opts) {
  opts = opts || {};
  if (!parent) return null;
  var ech = opts.echelon || formationNextEchelon(parent);
  if (!formationCanContain(parent, ech)) return null;
  return formationCreate({
    side: parent.side,
    echelon: ech,
    parentId: parent.id,
    name: opts.name,
    units: opts.units || [],
    mission: opts.mission || parent.mission
  });
}

/**
 * 解散节点：直属单位上移到父节点（没有父则释放），子节点升一级。
 */
function formationRemove(id) {
  var f = formationById(id);
  if (!f) return false;
  var parent = f.parentId ? formationById(f.parentId) : null;
  var units = (f.unitUids || []).map(function (uid) {
    return (G.units || []).find(function (u) { return u.uid === uid; });
  }).filter(Boolean);

  formationChildren(f).forEach(function (child) { child.parentId = parent ? parent.id : null; });

  if (parent) {
    units.forEach(function (u) {
      if (parent.unitUids.indexOf(u.uid) < 0) parent.unitUids.push(u.uid);
      u.formationId = parent.id;
    });
  } else {
    units.forEach(function (u) { u.formationId = null; u.chain = []; });
  }

  G.formations = G.formations.filter(function (x) { return x.id !== f.id; });
  if (G.formationSelId === f.id) G.formationSelId = parent ? parent.id : null;
  formationNormalize();
  return true;
}

/** 选中编队时，返回其全部存活叶子单位。 */
function formationSelectedUnits() {
  var f = G.formationSelId ? formationById(G.formationSelId) : null;
  return f ? formationUnitList(f, false) : [];
}

function formationSummary(f) {
  var alive = formationAliveCount(f);
  var total = formationTotalCount(f);
  return {
    id: f.id,
    name: f.name,
    path: formationPath(f),
    echelon: f.echelon,
    label: formationLabel(f.echelon),
    code: f.code || formationShortCode(f),
    alive: alive,
    total: total,
    color: f.color || FORMATION_COLORS[f.echelon] || '#8b949e'
  };
}

/**
 * 旧存档兼容：如果没有 formations，但存在扁平 taskForces，
 * 把每个战斗群包成一个 TF 节点；没有 taskForces 则什么都不做。
 */
function formationMigrateLegacy(taskForces) {
  if (formationList().length) return;
  if (!Array.isArray(taskForces) || !taskForces.length) return;
  taskForces.forEach(function (tf) {
    var units = (tf.units || []).filter(function (u) {
      return u && (G.units || []).indexOf(u) >= 0;
    });
    formationCreate({
      id: 'fm_legacy_' + tf.id,
      side: tf.side != null ? tf.side : (G.side || 0),
      echelon: 'TF',
      name: tf.name || '战斗群',
      units: units,
      mission: tf.mission || 'defend'
    });
  });
}

var MTSE_FORMATIONS = {
  ranks: FORMATION_RANKS,
  labels: FORMATION_LABELS,
  colors: FORMATION_COLORS,
  rank: formationRank,
  label: formationLabel,
  list: formationList,
  byId: formationById,
  children: formationChildren,
  roots: formationRoots,
  forSide: formationForSide,
  depth: formationDepth,
  path: formationPath,
  unitList: formationUnitList,
  aliveCount: formationAliveCount,
  totalCount: formationTotalCount,
  canContain: formationCanContain,
  nextEchelon: formationNextEchelon,
  shortCode: formationShortCode,
  normalize: formationNormalize,
  create: formationCreate,
  attachUnits: formationAttachUnits,
  detachUnits: formationDetachUnits,
  addChild: formationAddChild,
  remove: formationRemove,
  selectedUnits: formationSelectedUnits,
  summary: formationSummary,
  migrateLegacy: formationMigrateLegacy
};

(function () {
  if (typeof window !== 'undefined') window.MTSE_FORMATIONS = MTSE_FORMATIONS;
})();