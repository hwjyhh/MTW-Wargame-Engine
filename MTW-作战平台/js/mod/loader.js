/* ============================================================
 * MTSE mod/loader.js
 * Mod 发现 / 依赖与冲突判定 / 加载 / 原生钩子注入 / 重建
 *
 * 加载清单 mods/index.json 每项支持的字段：
 *   id          必填，唯一
 *   script      必填，相对 index.html 的脚本路径
 *   name/version 展示用
 *   defaultOff  true = 默认不加载，需在 localStorage.mtse_enabled_mods 里显式启用
 *   requires    依赖的 mod id 数组（依赖必须排在前面，且未被禁用）
 *   conflicts   互斥的 mod id 数组（已加载则跳过本项）
 *   provides    声明本 mod 提供的能力（给别处检查用）
 *
 * 本地存储：
 *   mtse_disabled_mods  强制禁用清单
 *   mtse_enabled_mods   显式启用清单（用于 defaultOff 的 mod）
 * ============================================================ */
(function () {
  'use strict';

  const LS_DISABLED = 'mtse_disabled_mods';
  const LS_ENABLED  = 'mtse_enabled_mods';

  /* 核心界面 mod：雷达面板与电子战控制台（调频/干扰/破译）属于主 UI。
   * 被 Mod 管理器的禁用清单整体摘掉时，右栏「控制台」只剩空白面板 —— 这正是
   * 「密码破译/电子战/调频没有显示在 UI 上」的根因。核心 mod 不再接受禁用清单，
   * 真要关闭请用模块开关 MTSE.modules.setOn('ew'|'radar', false)。 */
  const CORE_UI_MODS = ['radar', 'electronic-warfare'];
  window.MTSE_CORE_UI_MODS = CORE_UI_MODS;

  function readIds(key) {
    try {
      const v = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(v) ? v.map(String) : [];
    } catch { return []; }
  }

  /* 旧版本 Mod 管理器可能把核心 mod 写进 mtse_disabled_mods；这里摘掉并回写，
   * 刷新后核心界面自动恢复，用户无需再手动去 Mod 管理器勾回来。 */
  function sanitizeDisabled(ids) {
    const removed = ids.filter(id => CORE_UI_MODS.indexOf(id) >= 0);
    if (!removed.length) return ids;
    const kept = ids.filter(id => CORE_UI_MODS.indexOf(id) < 0);
    try { localStorage.setItem(LS_DISABLED, JSON.stringify(kept)); } catch (e) {}
    console.log('[loader] 雷达/电子战属于核心界面，已忽略禁用清单中的：' + removed.join(', '));
    return kept;
  }

  async function discoverMods() {
    if (window.MTSE_NATIVE?.listMods) {
      const ids = await window.MTSE_NATIVE.listMods();
      const list = [];
      for (const id of ids) {
        try {
          const txt = await window.MTSE_NATIVE.readModFile(id, 'mod.json');
          const m = JSON.parse(txt);
          m._dir = id;
          list.push(m);
        } catch (e) {}
      }
      return list;
    }
    try {
      const res = await fetch('mods/index.json', {cache: 'no-store'});
      if (!res.ok) return [];
      return await res.json();
    } catch { return []; }
  }

  /* 纯函数：按启用/禁用清单与依赖关系挑选要加载的 mod。
   * 顺序即 index.json 的顺序，依赖必须排在前面。 */
  function selectMods(list, disabled, enabled) {
    const chosen = [];
    const skipped = [];
    const chosenIds = new Set();
    for (const m of list) {
      if (!m || !m.id || !m.script) {
        skipped.push({id: (m && m.id) || '?', why: '无效条目（缺 id/script）'});
        continue;
      }
      if (disabled.includes(m.id)) { skipped.push({id: m.id, why: '已禁用'}); continue; }
      if (m.defaultOff && !enabled.includes(m.id)) {
        skipped.push({id: m.id, why: '默认关闭（需在 mtse_enabled_mods 中启用）'});
        continue;
      }
      const miss = (m.requires || []).filter(d => !chosenIds.has(d));
      if (miss.length) {
        skipped.push({id: m.id, why: '缺少依赖: ' + miss.join(', ')});
        continue;
      }
      const clash = (m.conflicts || []).filter(d => chosenIds.has(d));
      if (clash.length) {
        skipped.push({id: m.id, why: '与已加载的 ' + clash.join(', ') + ' 冲突'});
        continue;
      }
      chosen.push(m);
      chosenIds.add(m.id);
    }
    return {chosen, skipped};
  }

  function loadScript(url) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = url;
      s.onload = resolve;
      s.onerror = () => reject(new Error('脚本加载失败: ' + url));
      document.head.appendChild(s);
    });
  }

  async function loadAll() {
    const list = await discoverMods();
    const report = {total: list.length, loaded: 0, skipped: [], failed: [], loadedIds: []};

    if (!list.length) {
      console.log('[loader] 未发现 mod（mods/index.json 缺失，或当前是非 HTTP 环境）');
      window.MTSE_MODS = report;
      return 0;
    }

    const rawDisabled = readIds(LS_DISABLED);
    const disabled = sanitizeDisabled(rawDisabled);
    const {chosen, skipped} = selectMods(list, disabled, readIds(LS_ENABLED));
    report.skipped = skipped;
    report.coreReEnabled = rawDisabled.filter(id => CORE_UI_MODS.indexOf(id) >= 0);
    report.disabledIds = disabled;

    for (const m of chosen) {
      const url = m._dir ? `mods/${m._dir}/mod.js` : m.script;
      try {
        await loadScript(url);
        report.loaded++;
        report.loadedIds.push(m.id);
      } catch (e) {
        report.failed.push({id: m.id, script: url, why: String((e && e.message) || e)});
        console.error(`[loader] ${m.id} 加载失败（${url}）`, e);
      }
    }

    window.MTSE_MODS = report;
    console.log(`[loader] 清单 ${report.total} 项 → 加载 ${report.loaded}，跳过 ${skipped.length}，失败 ${report.failed.length}`);
    if (skipped.length) console.log('[loader] 跳过明细', skipped);
    if (report.failed.length) console.error('[loader] 失败明细', report.failed);
    return report.loaded;
  }

  function installNativeHooks() {
    const origEndTurn = window.endTurn;
    window.endTurn = function () {
      MTSE.fire('beforeTurnEnd', {side: G.side, turn: G.turn});
      const r = origEndTurn.apply(this, arguments);
      MTSE.fire('afterTurnEnd', {side: G.side, turn: G.turn});
      return r;
    };

    const origSpawn = window.spawn;
    window.spawn = function (defId, side, c, r, facing) {
      const u = origSpawn(defId, side, c, r, facing);
      if (u) MTSE.fire('unitSpawn', {unit: u, defId, side});
      return u;
    };

    const origResolveShot = window.resolveShot;
    if (typeof origResolveShot === 'function') {
      window.resolveShot = function (shooter, target, wIdx, mode) {
        const ev = {shooter, target, weapon: shooter.def.weapons[wIdx], mode, result: null};
        MTSE.fire('beforeShot', ev);
        const res = origResolveShot.apply(this, arguments);
        ev.result = res;
        MTSE.fire('afterShot', ev);
        if (res?.ok && res.kills) MTSE.fire('unitKilled', {unit: target, by: shooter});
        return res;
      };
    }

    const origDraw = window.draw;
    window.draw = function () {
      const r = origDraw.apply(this, arguments);
      try { MTSE.fire('postDraw', {ctx, cam: G.cam, HS}); } catch (e) { console.error(e); }
      return r;
    };

    const origInit = window.initGame;
    window.initGame = function (a, b) {
      origInit(a, b);
      MTSE.fire('afterInit', {map: G.map, units: G.units});
    };
  }

  async function boot() {
    installNativeHooks();
    const before = MTSE.list().length;
    await loadAll();
    const after = MTSE.list().length;
    if (after > before) {
      console.log(`[loader] 已加载 ${after - before} 个 mod，重建游戏`);
      try {
        initGame(G.mapType || 'encounter', G.mapSize || 'medium');
      } catch (e) {
        console.error('[loader] 重建游戏失败', e);
      }
    }
  }

  // 供测试/控制台使用
  window.__MTSE_selectMods = selectMods;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();