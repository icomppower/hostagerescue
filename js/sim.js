// BREACH PROTOCOL — deterministic tick-based simulation core.
// Pure logic, no DOM. tick(state) advances 0.1s. 1 tactical turn = 30 ticks = 3s.
var Sim = (function () {
  var DT = 0.1;
  var TPT = 30;              // ticks per turn
  var CELL = 0.4;            // nav grid cell size (m)
  var OP_VISION = 22;        // operators: 360 deg vision, LOS-limited
  var EN_VISION = 13;        // enemy vision range
  var EN_FOV = 0.96;         // enemy half-FOV in radians (~55 deg)
  var EXEC_TIMER = 400;      // ticks from global alert to first execution attempt
  var EXEC_REPEAT = 150;

  var WEAPONS = {
    mp5sd: { name: 'MP5-SD', range: 14, acc: 0.78, rof: 4, noise: 92, dmg: 1, sup: true },
    m870: { name: 'M870', range: 8, acc: 0.85, rof: 9, noise: 142, dmg: 2, sup: false },
    dmr: { name: 'SR-25 SD', range: 30, acc: 0.92, rof: 8, noise: 105, dmg: 2, sup: true },
    m4: { name: 'M4A1', range: 22, acc: 0.80, rof: 5, noise: 142, dmg: 1, sup: false },
    ak: { name: 'AKM', range: 20, acc: 0.50, rof: 6, noise: 140, dmg: 1, sup: false }
  };

  // ---------- state construction ----------
  function makeState(seed, opts) {
    var st = {
      seed: seed, rng: RNG.make(seed), tick: 0, turn: 1,
      walls: MAPDEF.walls.map(function (w) { return { x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2, mat: w.mat, breached: false }; }),
      doors: MAPDEF.doors.map(function (d, i) {
        return { idx: i, id: d.id, label: d.label, x1: d.x1, y1: d.y1, x2: d.x2, y2: d.y2, mat: d.mat, locked: d.locked, state: d.state, plan: 'quiet' };
      }),
      units: [], flights: [], shots: [], noiseFx: [], boomFx: [], pings: [],
      sfx: [], logq: [], intel: {},
      alert: { global: false, tick: -1 },
      exec: { timer: -1, executorId: null, reassignIn: 0 },
      stats: { shotsFired: 0, roe: 0, firstAlertTick: -1, hostagesDead: 0, hostagesOut: 0, enemiesKIA: 0, opsKIA: 0 },
      over: null,
      _dirty: true, _sight: null, _move: null, grid: null
    };
    var id = 1;
    MAPDEF.operators.forEach(function (o) {
      st.units.push({
        id: id++, side: 'op', name: o.name, role: o.role, weapon: o.weapon,
        x: o.x, y: o.y, facing: -Math.PI / 2, hp: 3, maxHp: 3, dead: false,
        stun: 0, supp: 0, cool: 0, path: [], busy: null, run: false, holdFire: false,
        flash: o.flash, charges: o.charges, orders: { flash: null, wall: null },
        stepAcc: 0
      });
    });
    MAPDEF.enemies.forEach(function (e) {
      st.units.push({
        id: id++, side: 'enemy', weapon: 'ak',
        x: e.x, y: e.y, facing: e.face, hp: 2, maxHp: 2, dead: false,
        stun: 0, supp: 0, cool: 0, path: [], busy: null, run: false, stepAcc: 0,
        ai: {
          state: 'unaware', role: e.role, meter: 0, radio: -1,
          patrol: e.patrol || null, pIdx: 1, pWait: 0,
          home: { x: e.x, y: e.y, face: e.face },
          inv: null, dwell: 0, target: null, lastSeen: null, lostT: 0,
          dp: -1, goal: null, repath: 0, seenBodies: {}
        }
      });
    });
    MAPDEF.hostages.forEach(function (h, i) {
      st.units.push({
        id: id++, side: 'hostage', name: 'HOSTAGE ' + (i + 1),
        x: h.x, y: h.y, facing: Math.PI, hp: 1, maxHp: 1, dead: false,
        stun: 0, supp: 0, cool: 0, path: [], busy: null, run: false, stepAcc: 0,
        securedBy: null, extracted: false, repath: 0
      });
    });
    buildGrid(st);
    if (opts && opts.mode === 'commander') st.cmd = makeCmd();
    return st;
  }

  // ---------- blockers ----------
  function refreshBlockers(st) {
    if (!st._dirty) return;
    var sight = [], move = [];
    st.walls.forEach(function (w) {
      if (w.breached) return;
      sight.push(w); move.push(w);
    });
    st.doors.forEach(function (d) {
      if (d.state !== 'closed') return;
      move.push(d);
      if (d.mat !== 'glass') sight.push(d);
    });
    st._sight = sight; st._move = move; st._dirty = false;
  }
  function sightBlockers(st) { refreshBlockers(st); return st._sight; }
  function moveBlockers(st) { refreshBlockers(st); return st._move; }
  function losClear(st, x1, y1, x2, y2) {
    return !GEOM.segBlocked(x1, y1, x2, y2, sightBlockers(st));
  }
  function moveClear(st, x1, y1, x2, y2) {
    return !GEOM.segBlocked(x1, y1, x2, y2, moveBlockers(st));
  }

  // ---------- nav grid ----------
  function buildGrid(st) {
    var w = Math.round(MAPDEF.W / CELL), h = Math.round(MAPDEF.H / CELL);
    var blocked = new Uint8Array(w * h);
    var doorIdx = new Int8Array(w * h); doorIdx.fill(-1);
    function mark(seg, val, arr) {
      var len = GEOM.dist(seg.x1, seg.y1, seg.x2, seg.y2);
      var n = Math.max(2, Math.ceil(len / 0.08));
      for (var i = 0; i <= n; i++) {
        var t = i / n;
        var x = seg.x1 + (seg.x2 - seg.x1) * t, y = seg.y1 + (seg.y2 - seg.y1) * t;
        var cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
        if (cx >= 0 && cy >= 0 && cx < w && cy < h) arr[cy * w + cx] = val;
      }
    }
    // Doors first (walkable, tagged), walls after — junction cells shared by a
    // door end and a wall end stay blocked, so A* can't squeeze past wall tips.
    st.doors.forEach(function (d) {
      var len = GEOM.dist(d.x1, d.y1, d.x2, d.y2);
      var n = Math.max(2, Math.ceil(len / 0.08));
      for (var i = 0; i <= n; i++) {
        var t = i / n;
        var x = d.x1 + (d.x2 - d.x1) * t, y = d.y1 + (d.y2 - d.y1) * t;
        var cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
        if (cx >= 0 && cy >= 0 && cx < w && cy < h) doorIdx[cy * w + cx] = d.idx;
      }
    });
    st.walls.forEach(function (wl) { if (!wl.breached) mark(wl, 1, blocked); });
    st.grid = { w: w, h: h, blocked: blocked, doorIdx: doorIdx };
  }
  function cellOf(x, y) {
    return { cx: Math.floor(x / CELL), cy: Math.floor(y / CELL) };
  }

  // Binary heap keyed on f-score
  function Heap() { this.a = []; }
  Heap.prototype.push = function (node) {
    var a = this.a; a.push(node);
    var i = a.length - 1;
    while (i > 0) {
      var p = (i - 1) >> 1;
      if (a[p].f <= a[i].f) break;
      var tmp = a[p]; a[p] = a[i]; a[i] = tmp; i = p;
    }
  };
  Heap.prototype.pop = function () {
    var a = this.a;
    if (!a.length) return null;
    var top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last;
      var i = 0;
      for (;;) {
        var l = i * 2 + 1, r = l + 1, m = i;
        if (l < a.length && a[l].f < a[m].f) m = l;
        if (r < a.length && a[r].f < a[m].f) m = r;
        if (m === i) break;
        var tmp = a[m]; a[m] = a[i]; a[i] = tmp; i = m;
      }
    }
    return top;
  };

  function findPath(st, sx, sy, tx, ty) {
    var g = st.grid, W = g.w, H = g.h;
    var s = cellOf(sx, sy), t = cellOf(tx, ty);
    function free(cx, cy) {
      if (cx < 0 || cy < 0 || cx >= W || cy >= H) return false;
      return !g.blocked[cy * W + cx];
    }
    // nudge endpoints to nearest free cell (small spiral)
    function nudge(c) {
      if (free(c.cx, c.cy)) return c;
      for (var r = 1; r <= 4; r++)
        for (var dy = -r; dy <= r; dy++)
          for (var dx = -r; dx <= r; dx++)
            if (Math.max(Math.abs(dx), Math.abs(dy)) === r && free(c.cx + dx, c.cy + dy))
              return { cx: c.cx + dx, cy: c.cy + dy };
      return null;
    }
    s = nudge(s); t = nudge(t);
    if (!s || !t) return null;
    var N = W * H;
    var gCost = new Float32Array(N); gCost.fill(Infinity);
    var came = new Int32Array(N); came.fill(-1);
    var closed = new Uint8Array(N);
    var si = s.cy * W + s.cx, ti = t.cy * W + t.cx;
    var open = new Heap();
    gCost[si] = 0;
    open.push({ i: si, f: 0 });
    var found = false;
    while (true) {
      var node = open.pop();
      if (!node) break;
      var i = node.i;
      if (closed[i]) continue;
      closed[i] = 1;
      if (i === ti) { found = true; break; }
      var cx = i % W, cy = (i / W) | 0;
      for (var d = 0; d < 8; d++) {
        var dx = [1, -1, 0, 0, 1, 1, -1, -1][d], dy = [0, 0, 1, -1, 1, -1, 1, -1][d];
        var nx = cx + dx, ny = cy + dy;
        if (!free(nx, ny)) continue;
        if (dx && dy && (!free(cx + dx, cy) || !free(cx, cy + dy))) continue; // no corner cutting
        var ni = ny * W + nx;
        if (closed[ni]) continue;
        var step = (dx && dy) ? 1.4142 : 1;
        var di = g.doorIdx[ni];
        if (di >= 0 && st.doors[di].state === 'closed')
          step += st.doors[di].locked ? 40 : 12; // opening/picking time cost — discourage cross-building "shortcuts"
        var ng = gCost[i] + step;
        if (ng < gCost[ni]) {
          gCost[ni] = ng; came[ni] = i;
          var hx = Math.abs(nx - t.cx), hy = Math.abs(ny - t.cy);
          var hh = Math.max(hx, hy) + 0.4142 * Math.min(hx, hy);
          open.push({ i: ni, f: ng + hh });
        }
      }
    }
    if (!found) return null;
    // reconstruct
    var cells = [], cur = ti;
    while (cur !== -1) { cells.push(cur); cur = came[cur]; }
    cells.reverse();
    var pts = cells.map(function (ci) {
      return { x: (ci % W) * CELL + CELL / 2, y: ((ci / W) | 0) * CELL + CELL / 2 };
    });
    pts[pts.length - 1] = { x: tx, y: ty };
    return smoothPath(st, { x: sx, y: sy }, pts);
  }

  // String-pull with clearance; closed doors block the pull ray, so paths keep their door legs.
  function smoothPath(st, start, pts) {
    var out = [], cur = start, i = 0;
    var blockers = moveBlockers(st);
    function clear(a, b) {
      var dx = b.x - a.x, dy = b.y - a.y;
      var len = Math.sqrt(dx * dx + dy * dy);
      if (len < 1e-6) return true;
      var px = -dy / len * 0.28, py = dx / len * 0.28;
      return !GEOM.segBlocked(a.x, a.y, b.x, b.y, blockers) &&
        !GEOM.segBlocked(a.x + px, a.y + py, b.x + px, b.y + py, blockers) &&
        !GEOM.segBlocked(a.x - px, a.y - py, b.x - px, b.y - py, blockers);
    }
    while (i < pts.length) {
      var j = pts.length - 1, best = i;
      for (; j > i; j--) {
        if (clear(cur, pts[j])) { best = j; break; }
      }
      out.push(pts[best]);
      cur = pts[best];
      i = best + 1;
    }
    return out;
  }

  // ---------- noise propagation (Dijkstra flood over walkable cells, dB attenuation) ----------
  function propagate(st, sx, sy, level) {
    var g = st.grid, W = g.w, H = g.h, N = W * H;
    var cost = new Float32Array(N); cost.fill(Infinity);
    var s = cellOf(sx, sy);
    function free(cx, cy) {
      if (cx < 0 || cy < 0 || cx >= W || cy >= H) return false;
      return !g.blocked[cy * W + cx];
    }
    if (!free(s.cx, s.cy)) {
      outer:
      for (var r = 1; r <= 3; r++)
        for (var dy = -r; dy <= r; dy++)
          for (var dx = -r; dx <= r; dx++)
            if (free(s.cx + dx, s.cy + dy)) { s = { cx: s.cx + dx, cy: s.cy + dy }; break outer; }
    }
    if (!free(s.cx, s.cy)) return cost;
    var si = s.cy * W + s.cx;
    cost[si] = 0;
    var heap = new Heap();
    heap.push({ i: si, f: 0 });
    var maxCost = level - 30;
    while (true) {
      var node = heap.pop();
      if (!node) break;
      var i = node.i;
      if (node.f > cost[i]) continue;
      if (node.f > maxCost) continue;
      var cx = i % W, cy = (i / W) | 0;
      for (var d = 0; d < 8; d++) {
        var dx = [1, -1, 0, 0, 1, 1, -1, -1][d], dy = [0, 0, 1, -1, 1, -1, 1, -1][d];
        var nx = cx + dx, ny = cy + dy;
        if (!free(nx, ny)) continue;
        var ni = ny * W + nx;
        var step = 2.4 * CELL * ((dx && dy) ? 1.4142 : 1);
        var di = g.doorIdx[ni];
        if (di >= 0 && st.doors[di].state === 'closed') step += 9;
        var nc = cost[i] + step;
        if (nc < cost[ni]) { cost[ni] = nc; heap.push({ i: ni, f: nc }); }
      }
    }
    return cost;
  }

  function noise(st, x, y, level, kind, side) {
    st.noiseFx.push({ x: x, y: y, level: level, ttl: 8, max: 8 });
    var cost = propagate(st, x, y, level);
    var W = st.grid.w;
    st.units.forEach(function (u) {
      if (u.dead) return;
      var c = cellOf(u.x, u.y);
      var idx = c.cy * W + c.cx;
      if (idx < 0 || idx >= cost.length) return;
      var rec = level - cost[idx];
      if (!isFinite(rec)) return;
      if (u.side === 'enemy' && side === 'op') {
        enemyHears(st, u, x, y, rec, kind);
      } else if (u.side === 'op' && side === 'enemy') {
        if (rec >= 42) {
          var err = (100 - Math.min(rec, 95)) / 100 * 3;
          st.pings.push({
            x: x + (st.rng() - 0.5) * err * 2,
            y: y + (st.rng() - 0.5) * err * 2,
            tick: st.tick, kind: kind
          });
        }
      }
    });
  }

  function enemyHears(st, e, x, y, rec, kind) {
    if (e.stun > 0) return;
    var ai = e.ai;
    if (rec >= 85) {
      if (!st.alert.global) {
        log(st, 'Loud noise (' + kind + ') — hostiles are alerted!');
        applyAlert(st);
      }
      if (ai.state === 'unaware' || ai.state === 'suspicious') ai.state = 'alerted';
      return;
    }
    if (rec >= 40 && (ai.state === 'unaware' || ai.state === 'suspicious')) {
      var err = (100 - rec) / 100 * 6;
      ai.inv = {
        x: x + (st.rng() - 0.5) * err * 2,
        y: y + (st.rng() - 0.5) * err * 2,
        urgent: rec >= 55
      };
      ai.state = 'suspicious';
      ai.dwell = 0;
      ai.goal = null;
    }
  }

  // ---------- alert & execution ----------
  function applyAlert(st) {
    if (st.alert.global) return;
    st.alert.global = true;
    st.alert.tick = st.tick;
    if (st.stats.firstAlertTick < 0) st.stats.firstAlertTick = st.tick;
    st.exec.timer = EXEC_TIMER;
    log(st, '*** RADIO CHATTER — CELL IS ALERTED. EXECUTION THREAT ACTIVE. ***');
    st.sfx.push({ k: 'alarm' });
    assignExecutor(st);
    // assign defense points
    var taken = {};
    st.units.forEach(function (u) {
      if (u.side !== 'enemy' || u.dead) return;
      var ai = u.ai;
      if (ai.state === 'combat') return;
      ai.state = 'alerted';
      if (u.id === st.exec.executorId) return;
      var best = -1, bd = 1e9;
      MAPDEF.defensePoints.forEach(function (dp, i) {
        if (taken[i]) return;
        var d = GEOM.dist(u.x, u.y, dp.x, dp.y);
        if (d < bd) { bd = d; best = i; }
      });
      if (best >= 0) { taken[best] = true; ai.dp = best; }
      ai.goal = null;
    });
  }

  function assignExecutor(st) {
    var hr = MAPDEF.hostageRoom;
    var cx = hr.x + hr.w / 2, cy = hr.y + hr.h / 2;
    var best = null, bd = 1e9;
    st.units.forEach(function (u) {
      if (u.side !== 'enemy' || u.dead) return;
      var d = GEOM.dist(u.x, u.y, cx, cy);
      if (u.ai.role === 'executor') d -= 100;
      if (d < bd) { bd = d; best = u; }
    });
    st.exec.executorId = best ? best.id : null;
    if (best) {
      best.ai.state = best.ai.state === 'combat' ? 'combat' : 'alerted';
      best.ai.goal = null;
      log(st, 'An enemy is moving toward the hostages!');
    }
  }

  function inRect(x, y, r) {
    return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  }

  function execTick(st) {
    if (!st.alert.global) return;
    var ex = st.exec;
    var executor = ex.executorId ? byId(st, ex.executorId) : null;
    if (!executor || executor.dead) {
      ex.executorId = null;
      if (ex.reassignIn > 0) ex.reassignIn--;
      else {
        var alive = st.units.some(function (u) { return u.side === 'enemy' && !u.dead; });
        if (alive) { ex.reassignIn = 60; assignExecutor(st); }
      }
      return;
    }
    if (ex.timer > 0) {
      ex.timer--;
      if (ex.timer === 100) st.sfx.push({ k: 'warn' });
      return;
    }
    // timer expired — execute if possible
    if (executor.stun > 0 || executor.busy) return;
    if (!inRect(executor.x, executor.y, MAPDEF.hostageRoom)) return;
    var victim = null, bd = 1e9;
    st.units.forEach(function (u) {
      if (u.side !== 'hostage' || u.dead || u.extracted || u.securedBy) return;
      if (!inRect(u.x, u.y, MAPDEF.hostageRoom)) return;
      var d = GEOM.dist(executor.x, executor.y, u.x, u.y);
      if (d < bd) { bd = d; victim = u; }
    });
    if (victim) {
      if (bd > 1.5) return; // executor still approaching; movement handled by AI
      victim.dead = true;
      st.stats.hostagesDead++;
      log(st, '*** ' + victim.name + ' HAS BEEN EXECUTED. ***');
      st.sfx.push({ k: 'shot', sup: false });
      st.sfx.push({ k: 'hit' });
      noise(st, executor.x, executor.y, 140, 'gunshot', 'enemy');
      ex.timer = EXEC_REPEAT;
    }
  }

  // ---------- damage ----------
  function applyDamage(st, victim, dmg, shooter) {
    if (victim.dead) return;
    victim.hp -= dmg;
    victim.supp = Math.min(1, victim.supp + 0.5);
    st.sfx.push({ k: 'hit' });
    if (victim.hp > 0) return;
    victim.dead = true;
    victim.busy = null;
    victim.path = [];
    if (victim.side === 'enemy') {
      st.stats.enemiesKIA++;
      log(st, 'Hostile down.' + (shooter && shooter.side === 'op' ? ' (' + shooter.name + ')' : ''));
      if (st.exec.executorId === victim.id) {
        st.exec.executorId = null;
        st.exec.reassignIn = 60;
        if (st.alert.global) log(st, 'Executor neutralized — they will send another.');
      }
    } else if (victim.side === 'op') {
      st.stats.opsKIA++;
      log(st, '*** ' + victim.name + ' IS DOWN. ***');
      st.units.forEach(function (h) {
        if (h.side === 'hostage' && h.securedBy === victim.id) {
          h.securedBy = null;
          log(st, h.name + ' is no longer escorted!');
        }
      });
    } else {
      st.stats.hostagesDead++;
      if (shooter && shooter.side === 'op') {
        st.stats.roe++;
        log(st, '*** ROE VIOLATION — ' + victim.name + ' KILLED BY FRIENDLY FIRE. ***');
      } else {
        log(st, '*** ' + victim.name + ' KILLED IN CROSSFIRE. ***');
      }
    }
  }

  // ---------- shooting ----------
  var PENETRABLE = { drywall: true, wood: true, glass: true };
  function fireShot(st, shooter, target) {
    var w = WEAPONS[shooter.weapon];
    shooter.cool = w.rof;
    if (shooter.side === 'op') st.stats.shotsFired++;
    var d = GEOM.dist(shooter.x, shooter.y, target.x, target.y);
    var p = w.acc;
    p *= d <= w.range ? (1 - 0.45 * (d / w.range)) : 0.35;
    if (shooter.weapon === 'm870' && d < 5) p += 0.12;
    if (shooter.path.length) p *= 0.65;
    else p *= 1.15; // steady
    if (target.path.length) p *= 0.8;
    if (shooter.supp > 0.5) p *= 0.55;
    p = Math.max(0.05, Math.min(0.95, p));
    shooter.facing = Math.atan2(target.y - shooter.y, target.x - shooter.x);
    st.shots.push({ x1: shooter.x, y1: shooter.y, x2: target.x, y2: target.y, ttl: 3, side: shooter.side });
    st.sfx.push({ k: 'shot', sup: w.sup });
    noise(st, shooter.x, shooter.y, w.noise, 'gunshot', shooter.side);
    if (st.rng() < p) {
      applyDamage(st, target, w.dmg, shooter);
    } else {
      target.supp = Math.min(1, target.supp + 0.35);
      if (st.rng() < 0.3) strayBullet(st, shooter, target, w);
    }
  }

  // A missed round keeps flying — can punch through drywall/doors and hit anyone.
  function strayBullet(st, shooter, target, w) {
    var ang = Math.atan2(target.y - shooter.y, target.x - shooter.x) + (st.rng() - 0.5) * 0.14;
    var dx = Math.cos(ang), dy = Math.sin(ang);
    var maxD = w.range * 1.3;
    // find stop distance: allow up to 1 penetrable surface
    var pen = 0, stopD = maxD;
    var hits = [];
    var blockers = moveBlockers(st);
    for (var i = 0; i < blockers.length; i++) {
      var s = blockers[i];
      var t = GEOM.segSeg(shooter.x, shooter.y, shooter.x + dx * maxD, shooter.y + dy * maxD, s.x1, s.y1, s.x2, s.y2);
      if (t !== null && t > 0.001) hits.push({ d: t * maxD, mat: s.mat });
    }
    hits.sort(function (a, b) { return a.d - b.d; });
    for (var j = 0; j < hits.length; j++) {
      if (PENETRABLE[hits[j].mat] && pen === 0) { pen = 1; continue; }
      stopD = hits[j].d; break;
    }
    var victim = null, vd = 1e9;
    st.units.forEach(function (u) {
      if (u.dead || u === shooter || u === target) return;
      var rp = GEOM.rayPoint(shooter.x, shooter.y, dx, dy, u.x, u.y);
      if (rp.proj > 0.5 && rp.proj < stopD && rp.perp < 0.45 && rp.proj < vd) {
        vd = rp.proj; victim = u;
      }
    });
    if (victim && st.rng() < (pen ? 0.25 : 0.45)) {
      log(st, pen ? 'Stray round punched through the wall...' : 'Stray round...');
      applyDamage(st, victim, 1, shooter);
    }
  }

  // ROE: refuse the shot if line of fire passes near a hostage or friendly
  function lineOfFireSafe(st, shooter, target) {
    var d = GEOM.dist(shooter.x, shooter.y, target.x, target.y);
    if (d < 0.01) return true;
    var dx = (target.x - shooter.x) / d, dy = (target.y - shooter.y) / d;
    for (var i = 0; i < st.units.length; i++) {
      var u = st.units[i];
      if (u.dead || u === shooter || u === target) continue;
      if (u.side === 'enemy') continue;
      var rp = GEOM.rayPoint(shooter.x, shooter.y, dx, dy, u.x, u.y);
      if (rp.proj > 0 && rp.proj < d + 2 && rp.perp < 0.6) return false;
    }
    return true;
  }

  function firePass(st) {
    st.units.forEach(function (u) {
      if (u.dead || u.stun > 0 || u.busy) return;
      if (u.cool > 0) { u.cool--; return; }
      var w = WEAPONS[u.weapon];
      if (!w) return;
      if (u.side === 'op') {
        if (u.holdFire) return;
        var best = null, bd = 1e9;
        st.units.forEach(function (t) {
          if (t.side !== 'enemy' || t.dead) return;
          var d = GEOM.dist(u.x, u.y, t.x, t.y);
          if (d > w.range * 1.15 || d > OP_VISION) return;
          if (!losClear(st, u.x, u.y, t.x, t.y)) return;
          if (d < bd) { bd = d; best = t; }
        });
        if (best && lineOfFireSafe(st, u, best)) fireShot(st, u, best);
      } else if (u.side === 'enemy') {
        var ai = u.ai;
        if (ai.state !== 'combat') return;
        var tgt = ai.target ? byId(st, ai.target) : null;
        if (!tgt || tgt.dead || !losClear(st, u.x, u.y, tgt.x, tgt.y)) {
          tgt = null;
          st.units.forEach(function (t) {
            if (t.side !== 'op' || t.dead || tgt) return;
            if (GEOM.dist(u.x, u.y, t.x, t.y) <= w.range && losClear(st, u.x, u.y, t.x, t.y)) tgt = t;
          });
          if (tgt) ai.target = tgt.id;
        }
        if (tgt && GEOM.dist(u.x, u.y, tgt.x, tgt.y) <= w.range) fireShot(st, u, tgt);
      }
    });
  }

  // ---------- vision / detection ----------
  function byId(st, id) {
    for (var i = 0; i < st.units.length; i++) if (st.units[i].id === id) return st.units[i];
    return null;
  }
  function visibleByOps(st, unit) {
    for (var i = 0; i < st.units.length; i++) {
      var o = st.units[i];
      if (o.side !== 'op' || o.dead) continue;
      var d = GEOM.dist(o.x, o.y, unit.x, unit.y);
      if (d <= OP_VISION && losClear(st, o.x, o.y, unit.x, unit.y)) return true;
    }
    return false;
  }
  function enemySees(st, e, target) {
    var d = GEOM.dist(e.x, e.y, target.x, target.y);
    if (d > EN_VISION) return false;
    var ang = Math.atan2(target.y - e.y, target.x - e.x);
    if (Math.abs(GEOM.normAng(ang - e.facing)) > EN_FOV) return false;
    return losClear(st, e.x, e.y, target.x, target.y);
  }

  function detectTick(st, e) {
    var ai = e.ai;
    var spotted = null, rate = 0;
    st.units.forEach(function (o) {
      if (o.side !== 'op' || o.dead) return;
      if (!enemySees(st, e, o)) return;
      var d = GEOM.dist(e.x, e.y, o.x, o.y);
      var r = 0.05 + 0.25 * (1 - d / EN_VISION);
      if (o.path.length && o.run) r *= 1.6;
      if (st.alert.global || ai.state === 'alerted' || ai.state === 'suspicious') r *= 2.2;
      if (r > rate) { rate = r; spotted = o; }
    });
    if (spotted) {
      ai.meter = Math.min(1.2, ai.meter + rate);
      if (ai.meter >= 1 || st.alert.global) toCombat(st, e, spotted);
    } else {
      ai.meter = Math.max(0, ai.meter - 0.03);
    }
    // spot bodies
    if ((st.tick + e.id) % 5 === 0) {
      st.units.forEach(function (b) {
        if (!b.dead || b.side === 'hostage') return;
        if (ai.seenBodies[b.id]) return;
        if (enemySees(st, e, b)) {
          ai.seenBodies[b.id] = true;
          if (!st.alert.global) {
            log(st, 'A hostile found a body — radioing it in!');
            ai.state = 'alerted';
            if (ai.radio < 0) ai.radio = 9;
          }
        }
      });
    }
  }

  function toCombat(st, e, target) {
    var ai = e.ai;
    if (ai.state !== 'combat') {
      ai.state = 'combat';
      st.sfx.push({ k: 'spot' });
      log(st, 'CONTACT — a hostile has spotted the squad!');
      noise(st, e.x, e.y, 72, 'shout', 'enemy');
      if (!st.alert.global && ai.radio < 0) ai.radio = 9;
    }
    ai.target = target.id;
    ai.lastSeen = { x: target.x, y: target.y };
    ai.lostT = 0;
  }

  // ---------- movement ----------
  function pointToward(u, p, dd) {
    var d = GEOM.dist(u.x, u.y, p.x, p.y);
    if (d < 1e-6) return { x: u.x, y: u.y };
    return { x: u.x + (p.x - u.x) / d * dd, y: u.y + (p.y - u.y) / d * dd };
  }

  function doorAhead(st, u, p) {
    var ahead = pointToward(u, p, 0.8);
    for (var i = 0; i < st.doors.length; i++) {
      var d = st.doors[i];
      if (d.state !== 'closed') continue;
      var t = GEOM.segSeg(u.x, u.y, ahead.x, ahead.y, d.x1, d.y1, d.x2, d.y2);
      if (t !== null) return d;
      // also catch standing right next to it
      if (GEOM.closestOnSeg(u.x, u.y, d).d < 0.35) {
        var t2 = GEOM.segSeg(u.x, u.y, pointToward(u, p, 1.4).x, pointToward(u, p, 1.4).y, d.x1, d.y1, d.x2, d.y2);
        if (t2 !== null) return d;
      }
    }
    return null;
  }

  function startDoorAction(st, u, door) {
    var method = u.side === 'op' ? door.plan : 'enemy';
    var t, m = door.mat;
    if (method === 'enemy') {
      t = door.locked ? 25 : 15; // they have keys
    } else if (method === 'kick') {
      t = 5;
    } else if (method === 'charge') {
      var hasCharge = u.charges > 0;
      if (!hasCharge) { method = 'kick'; t = 5; log(st, u.name + ' has no charges — kicking instead!'); }
      else t = 20;
    } else { // quiet
      if (!door.locked) t = 15;
      else t = m === 'metal' ? 90 : m === 'glass' ? 50 : 60; // lockpick
    }
    u.busy = { type: 'door', door: door.idx, t: t, method: method };
  }

  function finishDoorAction(st, u, busy) {
    var door = st.doors[busy.door];
    if (door.state !== 'closed') return;
    var m = busy.method;
    if (m === 'enemy' || m === 'quiet') {
      door.state = 'open';
      st._dirty = true;
      st.sfx.push({ k: 'door' });
      noise(st, (door.x1 + door.x2) / 2, (door.y1 + door.y2) / 2, m === 'quiet' && door.locked ? 30 : 44, 'door', u.side);
      if (u.side === 'op' && door.locked) log(st, u.name + ' picked the ' + door.label.toLowerCase() + '.');
    } else if (m === 'kick') {
      var cx = (door.x1 + door.x2) / 2, cy = (door.y1 + door.y2) / 2;
      if (door.mat === 'glass') {
        door.state = 'broken'; st._dirty = true;
        st.sfx.push({ k: 'glass' });
        noise(st, cx, cy, 122, 'breaking glass', u.side);
        log(st, u.name + ' smashed the ' + door.label.toLowerCase() + '!');
      } else {
        var p = door.mat === 'metal' ? 0.2 : door.locked ? 0.7 : 0.85;
        st.sfx.push({ k: 'kick' });
        noise(st, cx, cy, 96, 'kicked door', u.side);
        if (st.rng() < p) {
          door.state = 'broken'; st._dirty = true;
          log(st, u.name + ' kicked in the ' + door.label.toLowerCase() + '!');
        } else {
          log(st, u.name + '\'s kick failed to open the ' + door.label.toLowerCase() + '.');
          u.busy = { type: 'door', door: door.idx, t: 5, method: 'kick' };
        }
      }
    } else if (m === 'charge') {
      u.charges--;
      door.state = 'broken'; st._dirty = true;
      var bx = (door.x1 + door.x2) / 2, by = (door.y1 + door.y2) / 2;
      explosion(st, bx, by, u);
      log(st, u.name + ' blew the ' + door.label.toLowerCase() + '!');
    }
  }

  function explosion(st, x, y, owner) {
    st.boomFx.push({ x: x, y: y, ttl: 10, max: 10 });
    st.sfx.push({ k: 'boom' });
    noise(st, x, y, 165, 'explosion', owner ? owner.side : 'op');
    st.units.forEach(function (u) {
      if (u.dead) return;
      var d = GEOM.dist(x, y, u.x, u.y);
      if (d < 2 && u !== owner) applyDamage(st, u, 2, owner);
      else if (d < 5 && losClear(st, x, y, u.x, u.y)) {
        u.stun = Math.max(u.stun, u.side === 'op' ? 15 : 35);
      }
    });
  }

  function flashDetonate(st, x, y) {
    st.boomFx.push({ x: x, y: y, ttl: 8, max: 8, flash: true });
    st.sfx.push({ k: 'flash' });
    noise(st, x, y, 150, 'flashbang', 'op');
    var n = 0;
    st.units.forEach(function (u) {
      if (u.dead) return;
      var d = GEOM.dist(x, y, u.x, u.y);
      if (u.side === 'enemy') {
        if (d < 7 && losClear(st, x, y, u.x, u.y)) { u.stun = Math.max(u.stun, 45); n++; }
        else if (d < 3) { u.stun = Math.max(u.stun, 15); n++; }
      } else if (u.side === 'op') {
        if (d < 5 && losClear(st, x, y, u.x, u.y)) u.stun = Math.max(u.stun, 25);
      }
    });
    if (n) log(st, 'Flashbang — ' + n + ' hostile' + (n > 1 ? 's' : '') + ' stunned!');
  }

  function breachWall(st, wallIdx, px, py, owner) {
    var w = st.walls[wallIdx];
    var len = GEOM.dist(w.x1, w.y1, w.x2, w.y2);
    var cp = GEOM.closestOnSeg(px, py, w);
    var GAP = 1.4;
    if (len <= GAP + 0.6) {
      w.breached = true;
    } else {
      var t = Math.max(GAP / 2 / len, Math.min(1 - GAP / 2 / len, cp.t));
      var t1 = t - GAP / 2 / len, t2 = t + GAP / 2 / len;
      var ux = w.x2 - w.x1, uy = w.y2 - w.y1;
      st.walls.push({ x1: w.x1 + ux * t2, y1: w.y1 + uy * t2, x2: w.x2, y2: w.y2, mat: w.mat, breached: false });
      w.x2 = w.x1 + ux * t1; w.y2 = w.y1 + uy * t1;
    }
    st._dirty = true;
    buildGrid(st);
    explosion(st, cp.x, cp.y, owner);
    log(st, owner.name + ' breached the wall!');
  }

  function moveAlong(st, u, speed) {
    var moved = 0, budget = speed * DT;
    while (budget > 1e-6 && u.path.length) {
      var p = u.path[0];
      var door = doorAhead(st, u, p);
      if (door) { startDoorAction(st, u, door); break; }
      var d = GEOM.dist(u.x, u.y, p.x, p.y);
      var step = Math.min(d, budget);
      if (d > 1e-6) {
        var nx = u.x + (p.x - u.x) / d * step, ny = u.y + (p.y - u.y) / d * step;
        if (!moveClear(st, u.x, u.y, nx, ny)) {
          // blocked — replan to the final destination instead of eroding waypoints
          if (u._replanT === st.tick) { u.path = []; break; }
          u._replanT = st.tick;
          var dest = u.path[u.path.length - 1];
          var np = findPath(st, u.x, u.y, dest.x, dest.y);
          u.path = np || [];
          break;
        }
        u.facing = Math.atan2(ny - u.y, nx - u.x);
        u.x = nx; u.y = ny;
        moved += step;
        budget -= step;
      }
      if (GEOM.dist(u.x, u.y, p.x, p.y) < 0.12) u.path.shift();
    }
    if (moved > 0) {
      u.stepAcc += moved;
      if (u.stepAcc > 1.1) {
        u.stepAcc = 0;
        var lvl = (u.run ? (u.side === 'enemy' ? 68 : 66) : 40);
        noise(st, u.x, u.y, lvl, 'footsteps', u.side);
      }
    }
    return moved;
  }

  function goTo(st, u, x, y, run) {
    var ai = u.ai;
    u.run = !!run;
    if (ai.goal && GEOM.dist(ai.goal.x, ai.goal.y, x, y) < 0.5 && u.path.length && ai.repath > 0) {
      ai.repath--;
      return;
    }
    ai.goal = { x: x, y: y };
    ai.repath = 40;
    var path = findPath(st, u.x, u.y, x, y);
    u.path = path || [];
  }

  // ---------- per-side ticks ----------
  function busyTick(st, u) {
    u.busy.t--;
    if (u.busy.t > 0) return;
    var b = u.busy;
    u.busy = null;
    if (b.type === 'door') finishDoorAction(st, u, b);
    else if (b.type === 'flash') {
      u.flash--;
      var fx = u.orders.flash;
      u.orders.flash = null;
      st.flights.push({ x0: u.x, y0: u.y, x1: fx.x, y1: fx.y, t: 8, max: 8 });
      st.sfx.push({ k: 'throw' });
    } else if (b.type === 'wallcharge') {
      u.charges--;
      var wc = u.orders.wall;
      u.orders.wall = null;
      if (wc) breachWall(st, wc.seg, wc.x, wc.y, u);
    }
  }

  function opTick(st, u) {
    if (u.busy) { busyTick(st, u); return; }
    if (u.path.length) { moveAlong(st, u, u.run ? 3.1 : 1.7); return; }
    var o = u.orders;
    if (o.wall) {
      if (GEOM.dist(u.x, u.y, o.wall.sx, o.wall.sy) < 0.6) {
        u.busy = { type: 'wallcharge', t: 25 };
      } else {
        var p = findPath(st, u.x, u.y, o.wall.sx, o.wall.sy);
        if (p) u.path = p;
        else { log(st, u.name + ' cannot reach the breach point.'); o.wall = null; }
      }
      return;
    }
    if (o.flash && u.flash > 0) {
      u.busy = { type: 'flash', t: 6 };
      return;
    }
    // secure hostages nearby
    st.units.forEach(function (h) {
      if (h.side !== 'hostage' || h.dead || h.extracted || h.securedBy) return;
      if (GEOM.dist(u.x, u.y, h.x, h.y) < 1.6) {
        h.securedBy = u.id;
        log(st, u.name + ' secured ' + h.name + ' — escort to extraction!');
        st.sfx.push({ k: 'rescue' });
      }
    });
  }

  function enemyTick(st, e) {
    var ai = e.ai;
    if (ai.radio > 0) {
      ai.radio--;
      if (ai.radio === 0 && !e.dead) {
        st.sfx.push({ k: 'radio' });
        applyAlert(st);
      }
    }
    if (e.busy) { busyTick(st, e); return; }
    detectTick(st, e);
    var isExecutor = st.exec.executorId === e.id && st.alert.global;

    if (ai.state === 'combat') {
      var tgt = ai.target ? byId(st, ai.target) : null;
      if (tgt && !tgt.dead && losClear(st, e.x, e.y, tgt.x, tgt.y) && GEOM.dist(e.x, e.y, tgt.x, tgt.y) < EN_VISION + 4) {
        ai.lastSeen = { x: tgt.x, y: tgt.y };
        ai.lostT = 0;
        e.path = [];
        e.facing = Math.atan2(tgt.y - e.y, tgt.x - e.x);
      } else {
        ai.lostT++;
        if (isExecutor) {
          // executor breaks off pursuit — hostages first
          ai.state = 'alerted'; ai.goal = null;
        } else if (ai.lastSeen && ai.lostT > 20 && ai.lostT < 160) {
          goTo(st, e, ai.lastSeen.x, ai.lastSeen.y, true);
          moveAlong(st, e, 2.8);
          if (GEOM.dist(e.x, e.y, ai.lastSeen.x, ai.lastSeen.y) < 1) ai.lostT = 160;
        } else if (ai.lostT >= 160) {
          ai.state = st.alert.global ? 'alerted' : 'suspicious';
          if (!st.alert.global) ai.inv = { x: ai.lastSeen ? ai.lastSeen.x : e.x, y: ai.lastSeen ? ai.lastSeen.y : e.y, urgent: true };
          ai.goal = null;
        }
      }
      return;
    }

    if (isExecutor) {
      var ep = MAPDEF.execPoint;
      // if a live unsecured hostage remains, go execute; else defend hostage room door
      var anyHostage = st.units.some(function (h) { return h.side === 'hostage' && !h.dead && !h.extracted && !h.securedBy && inRect(h.x, h.y, MAPDEF.hostageRoom); });
      var dest = ep;
      if (anyHostage && st.exec.timer <= 0) {
        // walk right up to the nearest hostage
        var v = null, bd = 1e9;
        st.units.forEach(function (h) {
          if (h.side !== 'hostage' || h.dead || h.extracted || h.securedBy) return;
          var d = GEOM.dist(e.x, e.y, h.x, h.y);
          if (d < bd) { bd = d; v = h; }
        });
        if (v) dest = { x: v.x, y: v.y };
      }
      if (GEOM.dist(e.x, e.y, dest.x, dest.y) > 0.9) {
        goTo(st, e, dest.x, dest.y, true);
        moveAlong(st, e, 2.8);
      } else {
        e.path = [];
        e.facing = Math.atan2(MAPDEF.hostageRoom.y + 8 - e.y, 27.5 - e.x);
      }
      return;
    }

    if (ai.state === 'alerted') {
      var dp = ai.dp >= 0 ? MAPDEF.defensePoints[ai.dp] : null;
      if (dp && GEOM.dist(e.x, e.y, dp.x, dp.y) > 0.7) {
        goTo(st, e, dp.x, dp.y, true);
        moveAlong(st, e, 2.8);
      } else if (dp) {
        e.path = [];
        e.facing = Math.atan2(dp.ly - e.y, dp.lx - e.x);
      }
      return;
    }

    if (ai.state === 'suspicious') {
      if (ai.inv) {
        if (GEOM.dist(e.x, e.y, ai.inv.x, ai.inv.y) > 1.0) {
          goTo(st, e, ai.inv.x, ai.inv.y, ai.inv.urgent);
          moveAlong(st, e, ai.inv.urgent ? 2.8 : 1.5);
        } else {
          ai.inv = null;
          ai.dwell = 100;
        }
      } else if (ai.dwell > 0) {
        ai.dwell--;
        e.facing += 0.045;
        if (ai.dwell === 0) {
          ai.state = st.alert.global ? 'alerted' : 'unaware';
          ai.goal = null;
        }
      } else {
        ai.state = 'unaware';
      }
      return;
    }

    // unaware
    if (ai.patrol) {
      var wp = ai.patrol[ai.pIdx];
      if (ai.pWait > 0) { ai.pWait--; return; }
      if (GEOM.dist(e.x, e.y, wp[0], wp[1]) < 0.6) {
        ai.pIdx = (ai.pIdx + 1) % ai.patrol.length;
        ai.pWait = 50;
        return;
      }
      goTo(st, e, wp[0], wp[1], false);
      moveAlong(st, e, 1.4);
    } else {
      // return home if displaced
      if (GEOM.dist(e.x, e.y, ai.home.x, ai.home.y) > 1) {
        goTo(st, e, ai.home.x, ai.home.y, false);
        moveAlong(st, e, 1.4);
      } else {
        e.path = [];
        e.facing = ai.home.face;
      }
    }
  }

  function hostageTick(st, h) {
    if (h.extracted) return;
    if (h.securedBy) {
      var op = byId(st, h.securedBy);
      if (!op || op.dead) { h.securedBy = null; return; }
      var d = GEOM.dist(h.x, h.y, op.x, op.y);
      if (d > 1.3) {
        if (moveClear(st, h.x, h.y, op.x, op.y) && d < 6) {
          h.path = [{ x: op.x, y: op.y }];
        } else if (h.repath <= 0) {
          var p = findPath(st, h.x, h.y, op.x, op.y);
          if (p) h.path = p;
          h.repath = 15;
        }
        h.repath--;
        moveAlong(st, h, 2.5);
      }
      if (inRect(h.x, h.y, MAPDEF.extract)) {
        h.extracted = true;
        st.stats.hostagesOut++;
        log(st, '*** ' + h.name + ' EXTRACTED. ***');
        st.sfx.push({ k: 'rescue' });
      }
    }
  }

  // ---------- flights & end ----------
  function flightsTick(st) {
    for (var i = st.flights.length - 1; i >= 0; i--) {
      var f = st.flights[i];
      f.t--;
      if (f.t <= 0) {
        st.flights.splice(i, 1);
        flashDetonate(st, f.x1, f.y1);
      }
    }
  }

  function checkEnd(st) {
    if (st.over) return;
    var opsAlive = 0, enAlive = 0, hAlive = 0, hOut = 0, hTotal = 0;
    st.units.forEach(function (u) {
      if (u.side === 'op' && !u.dead) opsAlive++;
      if (u.side === 'enemy' && !u.dead) enAlive++;
      if (u.side === 'hostage') {
        hTotal++;
        if (!u.dead) hAlive++;
        if (u.extracted) hOut++;
      }
    });
    if (opsAlive === 0) { st.over = { win: false, reason: 'Squad eliminated.' }; return; }
    if (hAlive === 0) { st.over = { win: false, reason: 'All hostages are dead.' }; return; }
    if (enAlive === 0) {
      // area secure — remaining live hostages are safe
      st.units.forEach(function (u) {
        if (u.side === 'hostage' && !u.dead && !u.extracted) { u.extracted = true; st.stats.hostagesOut++; }
      });
      st.over = { win: true, reason: 'All hostiles neutralized — area secure.' };
      return;
    }
    if (hOut === hAlive && hOut > 0) {
      st.over = { win: true, reason: 'All surviving hostages extracted.' };
    }
  }

  function log(st, msg) {
    var pre = st.cmd ? '[' + (st.tick / 10).toFixed(1) + 's] ' : '[T' + st.turn + '] ';
    st.logq.push(pre + msg);
  }

  // ---------- COMMANDER MODE (plan -> execute, decision-point gated) ----------
  // Plans drive operators through the exact same primitives Tactical Mode uses
  // (findPath/moveAlong, door plans, orders.flash, orders.wall). Player input is
  // only accepted at the decision-point windows from the spec — validated here
  // in the core via cmdOrder(), not in the UI. Cross-team timing offsets are
  // authored into the plan as per-waypoint `wait` values, never improvised live.
  //
  // Plan {
  //   operatorId,
  //   waypoints: [{ x, y, action?: 'breach'|'flash'|'wallcharge', run?, wait?,
  //                 tag?: 'hold-for-orders',
  //                 door?/method? (breach) | tx?/ty? (flash) | seg?/wx?/wy? (wallcharge) }],
  //   conditionals: [],           // step 3 — must be empty for now
  //   goCodeGate: 'Alpha'|'Bravo'|'Charlie'|null   // step 2 — release gating
  // }

  var GO_CODES = { Alpha: true, Bravo: true, Charlie: true };
  var WP_ACTIONS = { breach: true, flash: true, wallcharge: true };

  function makeCmd() {
    return {
      phase: 'planning',   // 'planning' | 'executing'
      plans: {},           // operatorId -> Plan
      prog: {},            // operatorId -> { i, stage, waitT, acted, blockedN, retryAt, done }
      pause: null,         // { kind: 'hold-for-orders', opIds: [] } — open decision point
      allDone: false,
      ordersLog: []        // { tick, order } — every accepted commander order (replayable)
    };
  }

  function validatePlans(st, plans) {
    if (!plans || typeof plans !== 'object') return 'No plans submitted.';
    var ids = Object.keys(plans);
    for (var k = 0; k < ids.length; k++) {
      var u = byId(st, +ids[k]);
      if (!u || u.side !== 'op') return 'Plan assigned to a non-operator.';
      var pl = plans[ids[k]];
      if (pl.goCodeGate != null && !GO_CODES[pl.goCodeGate]) return 'Unknown go-code "' + pl.goCodeGate + '".';
      if (pl.conditionals && pl.conditionals.length) return 'Conditional orders are not implemented yet.';
      if (!pl.waypoints) continue; // no waypoints — operator holds position, legal
      var flashN = 0, chargeN = 0;
      for (var i = 0; i < pl.waypoints.length; i++) {
        var wp = pl.waypoints[i];
        var lbl = u.name + ' waypoint ' + (i + 1);
        if (!(isFinite(wp.x) && isFinite(wp.y)) || wp.x < 0 || wp.x > MAPDEF.W || wp.y < 0 || wp.y > MAPDEF.H)
          return lbl + ' is out of bounds.';
        if (wp.wait != null && !(isFinite(wp.wait) && wp.wait >= 0)) return lbl + ': bad wait time.';
        if (wp.tag != null && wp.tag !== 'hold-for-orders') return lbl + ': unknown tag "' + wp.tag + '".';
        if (wp.action == null) continue;
        if (!WP_ACTIONS[wp.action]) return lbl + ': unknown action "' + wp.action + '".';
        if (wp.action === 'breach') {
          if (!(wp.door >= 0 && wp.door < st.doors.length)) return lbl + ': bad door.';
          if (wp.method !== 'quiet' && wp.method !== 'kick' && wp.method !== 'charge') return lbl + ': bad breach method.';
          if (wp.method === 'charge') chargeN++;
        } else if (wp.action === 'flash') {
          if (!(isFinite(wp.tx) && isFinite(wp.ty))) return lbl + ': flash has no target.';
          flashN++;
        } else if (wp.action === 'wallcharge') {
          if (!(wp.seg >= 0 && wp.seg < st.walls.length)) return lbl + ': bad wall.';
          if (!(isFinite(wp.wx) && isFinite(wp.wy))) return lbl + ': bad breach point.';
          chargeN++;
        }
      }
      if (flashN > u.flash) return u.name + ' plans ' + flashN + ' flashbangs but carries ' + u.flash + '.';
      if (chargeN > u.charges) return u.name + ' plans ' + chargeN + ' charges but carries ' + u.charges + '.';
    }
    return null;
  }

  // The only legal player inputs, each tied to a decision-point window (spec §1).
  // Anything else — or any of these outside its window — is rejected right here.
  function cmdOrder(st, order) {
    var c = st.cmd;
    if (!c) return { ok: false, err: 'Not in Commander Mode.' };
    if (st.over) return { ok: false, err: 'Mission is over.' };
    var res;
    if (order.type === 'commit') {
      if (c.phase !== 'planning') res = { ok: false, err: 'Plans are locked — execution has begun.' };
      else {
        var err = validatePlans(st, order.plans);
        if (err) res = { ok: false, err: err };
        else {
          c.plans = JSON.parse(JSON.stringify(order.plans));
          st.units.forEach(function (u) {
            if (u.side === 'op' && c.plans[u.id])
              c.prog[u.id] = { i: 0, stage: 'travel', waitT: 0, acted: false, blockedN: 0, retryAt: -1, done: false };
          });
          c.phase = 'executing';
          log(st, 'PLAN COMMITTED — commander execution running.');
          res = { ok: true };
        }
      }
    } else if (order.type === 'proceed') {
      var p = c.prog[order.opId];
      var u2 = byId(st, order.opId);
      if (c.phase !== 'executing' || !p || p.stage !== 'hold')
        res = { ok: false, err: 'No open request-orders window for that operator.' };
      else {
        cmdAdvance(p);
        if (c.pause) {
          c.pause.opIds = c.pause.opIds.filter(function (id) { return id !== order.opId; });
          if (!c.pause.opIds.length) c.pause = null;
        }
        log(st, (u2 ? u2.name : '?') + ' — proceed. Executing next leg.');
        res = { ok: true };
      }
    } else if (order.type === 'resume') {
      // close the pause moment without releasing anyone — holders keep holding
      // and their windows stay open (they hold until told to proceed).
      if (!c.pause) res = { ok: false, err: 'Nothing to resume.' };
      else { c.pause = null; res = { ok: true }; }
    } else res = { ok: false, err: 'Illegal input — not a decision point.' };
    if (res.ok) c.ordersLog.push({ tick: st.tick, order: JSON.parse(JSON.stringify(order)) });
    return res;
  }

  function cmdAdvance(p) {
    p.i++; p.stage = 'travel'; p.waitT = 0; p.acted = false; p.blockedN = 0; p.retryAt = -1;
  }

  function cmdTick(st) {
    var c = st.cmd;
    st.units.forEach(function (u) {
      if (u.side !== 'op' || u.dead) return;
      var plan = c.plans[u.id], p = c.prog[u.id];
      if (!plan || !p) return;
      var wp = plan.waypoints ? plan.waypoints[p.i] : null;
      if (!wp) {
        if (!p.done) { p.done = true; cmdCheckAllDone(st, c); }
        return;
      }
      if (u.busy) return; // door/throw/charge in progress — the primitives own this
      if (p.stage === 'travel') {
        // keep the authored breach method on the door while this leg runs
        if (wp.action === 'breach') st.doors[wp.door].plan = wp.method;
        if (u.path.length) return;
        if (GEOM.dist(u.x, u.y, wp.x, wp.y) < 0.5) { p.stage = 'act'; return; }
        if (st.tick >= p.retryAt) {
          var path = findPath(st, u.x, u.y, wp.x, wp.y);
          if (path) { u.path = path; u.run = !!wp.run; p.blockedN = 0; }
          else {
            // unreachable waypoint = plan-authoring gap, NOT an input opportunity
            // (spec §5). Keep retrying — a teammate's breach may open the route.
            p.retryAt = st.tick + 20;
            p.blockedN++;
            if (p.blockedN === 3)
              log(st, '⚠ ' + u.name + ' cannot reach waypoint ' + (p.i + 1) + ' — planning gap. Holding position, will keep trying.');
          }
        }
        return;
      }
      if (p.stage === 'act') {
        if (!p.acted) {
          p.acted = true;
          if (wp.action === 'flash') {
            if (u.flash <= 0) log(st, u.name + ' has no flashbangs left — skipping.');
            else if (GEOM.segBlocked(u.x, u.y, wp.tx, wp.ty, moveBlockers(st)))
              log(st, '⚠ ' + u.name + ': no throwing lane to flash target — skipping.');
            else u.orders.flash = { x: wp.tx, y: wp.ty };
          } else if (wp.action === 'wallcharge') {
            if (u.charges <= 0) log(st, u.name + ' has no charges left — skipping wall breach.');
            else u.orders.wall = { seg: wp.seg, x: wp.wx, y: wp.wy, sx: wp.x, sy: wp.y };
          }
          // 'breach' resolves during travel via the door-plan primitive
        }
        if (u.orders.flash || u.orders.wall) return; // opTick runs these to completion
        p.stage = 'wait';
        p.waitT = Math.round((wp.wait || 0) * 10);
        return;
      }
      if (p.stage === 'wait') {
        if (p.waitT > 0) { p.waitT--; return; }
        if (wp.tag === 'hold-for-orders') {
          p.stage = 'hold';
          if (!c.pause) c.pause = { kind: 'hold-for-orders', opIds: [] };
          c.pause.opIds.push(u.id);
          log(st, '◆ ' + u.name + ' in position — REQUESTING ORDERS.');
          st.sfx.push({ k: 'radio' });
          return;
        }
        cmdAdvance(p);
        return;
      }
      // stage 'hold': window open — only a 'proceed' order moves this operator
    });
  }

  function cmdCheckAllDone(st, c) {
    if (c.allDone) return;
    var all = true;
    st.units.forEach(function (u) {
      if (u.side !== 'op' || u.dead) return;
      var p = c.prog[u.id];
      if (p && !p.done) all = false;
    });
    if (all) { c.allDone = true; log(st, 'All commander plans complete.'); }
  }

  // ---------- main tick ----------
  function runTick(st) {
    if (st.over) return;
    if (st.cmd) {
      if (st.cmd.phase !== 'executing') return; // planning — world holds
      if (st.cmd.pause) return;                 // decision point open — world holds
    }
    st.tick++;
    // fx decay
    for (var i = st.shots.length - 1; i >= 0; i--) if (--st.shots[i].ttl <= 0) st.shots.splice(i, 1);
    for (i = st.noiseFx.length - 1; i >= 0; i--) if (--st.noiseFx[i].ttl <= 0) st.noiseFx.splice(i, 1);
    for (i = st.boomFx.length - 1; i >= 0; i--) if (--st.boomFx[i].ttl <= 0) st.boomFx.splice(i, 1);
    for (i = st.pings.length - 1; i >= 0; i--) if (st.tick - st.pings[i].tick > 60) st.pings.splice(i, 1);
    flightsTick(st);
    if (st.cmd) cmdTick(st);
    st.units.forEach(function (u) {
      if (u.dead) return;
      if (u.stun > 0) { u.stun--; return; }
      u.supp = Math.max(0, u.supp - 0.015);
      if (u.side === 'op') opTick(st, u);
      else if (u.side === 'enemy') enemyTick(st, u);
      else hostageTick(st, u);
    });
    firePass(st);
    execTick(st);
    // intel: remember enemy positions seen by the squad
    st.units.forEach(function (u) {
      if (u.side !== 'enemy' || u.dead) return;
      if (visibleByOps(st, u)) st.intel[u.id] = { x: u.x, y: u.y, tick: st.tick };
    });
    checkEnd(st);
  }

  return {
    DT: DT, TPT: TPT, CELL: CELL, WEAPONS: WEAPONS,
    OP_VISION: OP_VISION, EN_VISION: EN_VISION, EN_FOV: EN_FOV,
    makeState: makeState, runTick: runTick, findPath: findPath,
    cmdOrder: cmdOrder,
    losClear: losClear, moveClear: moveClear,
    sightBlockers: sightBlockers, moveBlockers: moveBlockers,
    visibleByOps: visibleByOps, byId: byId, inRect: inRect, log: log
  };
})();
