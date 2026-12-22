/* ============================================================
 * mods/situation-awareness/mod.js
 * 全局态势感知：把"玩家视野内"的敌情与战况，实时汇总成
 *   ① 事件播报（新接触 / 损失 / 击毁）
 *   ② 回合态势摘要（双方兵力、接触、方向、上回合得失、建议）
 *   ③ 给大模型指挥官的结构化 sitrep（MTSE.sitrep.data）
 *
 * 只使用玩家可见信息：己方单位 + u.spotted[side] 的敌方单位。
 * ============================================================ */
(function () {
  if (!window.MTSE) return;

  const CAT_CN = {
    INF: '步兵', ARM: '坦克', IFV: '步战', APC: '装甲车', RECON: '侦察',
    ARTY: '炮兵', AD: '防空', EW: '电子战', LOG: '后勤', HELI: '直升机',
    AIR: '固定翼', UAV: '无人机', SF: '特战', HQ: '指挥', NAV: '舟桥', ENG: '工兵'
  };
  const DIRS = ['东', '东南', '南', '西南', '西', '西北', '北', '东北'];

  MTSE.defineMod({
    id: 'situation-awareness',
    name: '全局态势感知',
    version: '1.0.0',

    setup(api) {
      const G = api.game;
      const WATCH = {
        0: {alive: new Set(), hp: new Map(), spotted: new Set(), ready: false},
        1: {alive: new Set(), hp: new Map(), spotted: new Set(), ready: false}
      };
      // 本回合累计（每方）：射击 / 命中 / 击毁；publish 后清零
      const st = {0: {shots: 0, hits: 0, kills: 0}, 1: {shots: 0, hits: 0, kills: 0}};
      const alerts = [];     // {side, text, key}
      const reports = {0: [], 1: []};
      const lastAlertAt = {0: 0, 1: 0};

      const alive = u => u && !u.dead && !u.carriedBy;
      const mine = side => G.units.filter(u => alive(u) && u.side === side);
      const foes = side => G.units.filter(u => alive(u) && u.side !== side && u.spotted[side]);
      const isHuman = side => !G.ai || G.ai[side] !== true;

      function centroid(list) {
        if (!list.length) return {c: G.map ? G.map.cols / 2 : 10, r: G.map ? G.map.rows / 2 : 10};
        let c = 0, r = 0;
        list.forEach(u => { c += u.c; r += u.r; });
        return {c: c / list.length, r: r / list.length};
      }

      function dirWord(from, to) {
        const idx = Math.round(Math.atan2(to.r - from.r, to.c - from.c) / (Math.PI / 4));
        return DIRS[(idx + 8) % 8];
      }

      function catList(list) {
        const m = {};
        list.forEach(u => { const k = CAT_CN[u.def.cat] || u.def.cat; m[k] = (m[k] || 0) + 1; });
        return Object.keys(m).sort((a, b) => m[b] - m[a]).slice(0, 4)
          .map(k => k + '×' + m[k]).join('、');
      }

      function snapshotInto(side) {
        const w = WATCH[side];
        w.alive = new Set(mine(side).map(u => u.uid));
        w.hp = new Map(mine(side).map(u => [u.uid, u.hp]));
        w.spotted = new Set(foes(side).map(u => u.uid));
        w.ready = true;
      }

      /* 一条射击是否属于该方"看得见"的事 */
      function visibleTo(side, ev) {
        const s = ev.shooter, t = ev.target;
        if (!s || !t) return false;
        if (s.side === side || t.side === side) return true;
        return !!(t.spotted && t.spotted[side] && s.spotted && s.spotted[side]);
      }

      function pushAlert(side, text, key) {
        const now = Date.now();
        if (key && lastAlertAt[side] && now - lastAlertAt[side] < 1200) {
          if (alerts.some(a => a.side === side && a.key === key)) return;
        }
        lastAlertAt[side] = now;
        alerts.push({side, text, key: key || '', at: now});
        if (alerts.length > 120) alerts.shift();
        if (!isHuman(side)) return;
        if (key === 'contact' && now - (lastAlertAt[side] || 0) < 0) return;
        api.log(text, /击毁|新接触/.test(text) ? 'lg-ok' : 'lg-warn');
        render();
      }

      /* ---------------- 事件采集 ---------------- */
      api.on('afterShot', ev => {
        const r = ev.result || {};
        const hit = (r.effectiveHits || 0) > 0;
        const killed = !!(r.ok && r.kills > 0);
        [0, 1].forEach(side => {
          if (!visibleTo(side, ev)) return;
          st[side].shots++;
          if (hit) st[side].hits++;
          if (killed && ev.shooter.side === side) st[side].kills++;
        });

        if (ev.target && r.ok && r.kills) {
          [0, 1].forEach(side => {
            if (!visibleTo(side, ev)) return;
            const own = ev.target.side === side;
            pushAlert(side, (own ? '⚠ 损失：' : '💥 击毁：') + ev.target.def.name +
              '（' + ev.target.c + ',' + ev.target.r + '）' +
              (own ? ' 被 ' + (ev.shooter.def.name || '敌方火力') : ' 由 ' + (ev.shooter.def.name || '友军')), 'kill');
          });
        }
      });

      api.on('unitKilled', ev => {
        if (!ev || !ev.unit) return;
        [0, 1].forEach(side => {
          if (!WATCH[side].ready) return;
          if (ev.unit.side !== side && !ev.unit.spotted[side]) return;
          const own = ev.unit.side === side;
          if (own) pushAlert(side, '⚠ 损失：' + ev.unit.def.name + ' 被击毁', 'kill');
        });
      });

      /* ---------------- 态势计算 ---------------- */
      function compute(side) {
        const own = mine(side);
        const en = foes(side);
        const myC = centroid(own);
        const totalMax = own.reduce((s, u) => s + u.maxHp, 0) || 1;
        const totalHp = own.reduce((s, u) => s + u.hp, 0);
        const sup = own.filter(u => u.sup >= 6).length;
        const lowAmmo = own.filter(u => (u.ammo || []).some(a => a === 0)).length;

        let near = null;
        en.forEach(e => {
          const d = hexDist(myC, e);
          if (!near || d < near.d) near = {d, u: e};
        });

        const prev = WATCH[side];
        const nowIds = new Set(own.map(u => u.uid));
        const nowSpotted = new Set(en.map(u => u.uid));
        let lost = [], gained = [];
        if (prev.ready) {
          prev.alive.forEach(id => { if (!nowIds.has(id)) lost.push(id); });
          nowSpotted.forEach(id => { if (!prev.spotted.has(id)) gained.push(id); });
        }

        const cur = st[side];
        const shotsN = cur.shots, hits = cur.hits, kills = cur.kills;

        return {
          turn: G.turn,
          own: {
            alive: own.length,
            hpPct: Math.round(100 * totalHp / totalMax),
            suppressed: sup,
            lowAmmo,
            center: {c: +myC.c.toFixed(1), r: +myC.r.toFixed(1)}
          },
          contacts: {
            n: en.length,
            byCat: catList(en),
            nearest: near ? {d: +near.d.toFixed(1), dir: dirWord(myC, near.u), name: near.u.def.name} : null,
            mass: en.length ? (() => {
              const ec = centroid(en);
              return {c: +ec.c.toFixed(0), r: +ec.r.toFixed(0), dir: dirWord(myC, ec), d: +hexDist(myC, ec).toFixed(1)};
            })() : null
          },
          lastTurn: {
            ourLosses: lost.length,
            newContacts: gained.length,
            shots: shotsN,
            hits,
            kills,
            hitRate: shotsN ? Math.round(100 * hits / shotsN) : 0
          },
          threat: Math.round(en.reduce((s, e) => s + (e.def.pts || 1) * (e.maxHp > 0 ? e.hp / e.maxHp : 1), 0)),
          alerts: alerts.filter(a => a.side === side).slice(-6).map(a => a.text)
        };
      }

      function advise(d) {
        const n = d.contacts.nearest;
        const en = d.contacts.n;
        if (!en) return '未接触，继续前推侦察，炮兵预设压制目标';
        if (n && n.d <= 3) return '近距接触，抢占掩体并集火反装甲';
        if (d.lastTurn.ourLosses > d.lastTurn.kills) return '我方吃亏，收缩至掩体、呼叫炮兵压制';
        if (d.lastTurn.kills > 0) return '保持接触，追击残敌但注意侧翼';
        return '保持接触，先敌展开，电子战优先压制其指挥链路';
      }

      function reportLine(side) {
        const d = compute(side);
        const l = [];
        l.push('第' + d.turn + '回合');
        l.push('我方 ' + d.own.alive + ' 单位/' + d.own.hpPct + '%' + (d.own.suppressed ? '，' + d.own.suppressed + ' 被压制' : ''));
        if (d.contacts.n) {
          l.push('接触 ' + d.contacts.n + '（' + d.contacts.byCat + '）' +
            (d.contacts.nearest ? '，最近 ' + d.contacts.nearest.d + ' 格' + d.contacts.nearest.dir : ''));
          if (d.contacts.mass) l.push('敌主力在 ' + d.contacts.mass.dir + ' ' + d.contacts.mass.d + ' 格');
        } else {
          l.push('视野内无接触');
        }
        if (prevTurnLost(side) || d.lastTurn.kills || d.lastTurn.newContacts) {
          l.push('本回合损失 ' + d.lastTurn.ourLosses + '、击毁 ' + d.lastTurn.kills +
            '、新接触 ' + d.lastTurn.newContacts + '、射击 ' + d.lastTurn.shots + '（命中率 ' + d.lastTurn.hitRate + '%）');
        }
        l.push('建议：' + advise(d));
        return l.join('｜');
      }

      function prevTurnLost(side) {
        const p = WATCH[side];
        return p.ready ? p.alive.size - mine(side).length : 0;
      }

      function publish(side) {
        const text = reportLine(side);
        reports[side].push({turn: G.turn, text});
        if (reports[side].length > 30) reports[side].shift();
        if (isHuman(side)) api.log('📋 ' + text, 'lg-info');
        st[side].shots = st[side].hits = st[side].kills = 0;
        snapshotInto(side);
        render();
        return text;
      }

      /* ---------------- 回合钩子 ---------------- */
      api.on('afterTurnEnd', ev => {
        const side = ev && ev.side != null ? ev.side : G.side;
        try {
          if (!WATCH[side].ready) snapshotInto(side);
          publish(side);
        } catch (e) { console.warn('[sitrep] publish failed', e); }
      });

      api.on('afterInit', () => {
        [0, 1].forEach(side => { WATCH[side].ready = false; snapshotInto(side); });
        alerts.length = 0;
        [0, 1].forEach(s => { st[s].shots = st[s].hits = st[s].kills = 0; });
        reports[0].length = 0; reports[1].length = 0;
        render();
      });

      /* 视野内出现新目标 → 立刻播报（每 1.2s 至多一条） */
      setInterval(() => {
        [0, 1].forEach(side => {
          if (!isHuman(side)) return;
          const w = WATCH[side];
          if (!w.ready) return;
          const now = foes(side);
          const fresh = now.filter(u => !w.spotted.has(u.uid));
          if (!fresh.length) return;
          const d = compute(side);
          const n = d.contacts.nearest;
          pushAlert(side, '🔎 新接触：' + fresh.length + ' 个目标（' + catList(fresh) + '）' +
            (n ? '，最近 ' + n.d + ' 格' + n.dir : ''), 'contact-' + G.turn);
          snapshotInto(side);
          render();
        });
      }, 1500);

      /* ---------------- 面板 ---------------- */
      function render() {
        const box = document.getElementById('sitBody');
        if (!box) return;
        const side = G.side || 0;
        const rep = reports[side].slice(-1)[0];
        const al = alerts.filter(a => a.side === side).slice(-3);
        box.innerHTML =
          '<div class="sit-sum">' + (rep ? rep.text : '等待首回合结算…') + '</div>' +
          (al.length ? '<div class="sit-alerts">' + al.map(a => '<div>' + a.text + '</div>').join('') + '</div>' : '');
      }

      function buildPanel() {
        const left = document.getElementById('left');
        if (!left || document.getElementById('sitPanel')) return;
        const css = document.createElement('style');
        css.textContent =
          '#sitBody{font-size:10.5px;line-height:1.45;color:#c9d1d9}' +
          '#sitBody .sit-sum{color:#e6edf3}' +
          '#sitBody .sit-alerts{margin-top:4px;color:#8b949e}';
        left.appendChild(css);
        const p = document.createElement('div');
        p.className = 'panel';
        p.id = 'sitPanel';
        p.innerHTML = '<h3>态势播报</h3><div id="sitBody"><div class="hint">等待首回合结算…</div></div>';
        left.appendChild(p);
      }

      /* ---------------- 对外接口（供 llm-ai 等消费） ---------------- */
      window.MTSE.sitrep = {
        data: side => { try { return compute(side == null ? G.side : side); } catch (e) { return null; } },
        text: side => reports[side == null ? G.side : side].slice(-1)[0] || null,
        history: side => reports[side == null ? G.side : side].slice(-10),
        alerts: side => alerts.filter(a => a.side === (side == null ? G.side : side)).slice(-5),
        refresh: side => { try { return publish(side == null ? G.side : side); } catch (e) { return null; } }
      };

      if (document.readyState !== 'loading') buildPanel();
      else window.addEventListener('DOMContentLoaded', buildPanel);
      console.log('[situation-awareness] ✔ 全局态势感知已加载');
    }
  });
})();



