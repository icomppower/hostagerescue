// BREACH PROTOCOL — Commander Mode authoring UI: builds per-operator plans
// (waypoints + actions + hold-for-orders tags) during the planning phase.
// This file only AUTHORS plans; all order acceptance/rejection lives in the
// sim core (Sim.cmdOrder), so the decision-point contract holds even if the
// UI misbehaves.
var CmdUI = (function () {

  function reset(st, game) {
    var draft = {};
    st.units.forEach(function (u) {
      if (u.side === 'op') draft[u.id] = { operatorId: u.id, waypoints: [], conditionals: [], goCodeGate: null };
    });
    game.cmdDraft = draft;
    game.cmdEditWp = null;
    game.speed = game.speed || 1;
  }

  function planOf(game, u) { return u ? game.cmdDraft[u.id] : null; }
  function lastWp(pl) { return pl.waypoints.length ? pl.waypoints[pl.waypoints.length - 1] : null; }
  function fromPos(u, pl) { return lastWp(pl) || u; }

  function pathLen(p) {
    var L = 0;
    for (var i = 1; i < p.length; i++) L += GEOM.dist(p[i - 1].x, p[i - 1].y, p[i].x, p[i].y);
    return L;
  }

  // _path is a planning-screen preview only (doors closed, walls intact);
  // execution re-paths live against the world as it actually is.
  function addWp(st, game, pl, wp, u) {
    var from = fromPos(u, pl);
    wp._path = Sim.findPath(st, from.x, from.y, wp.x, wp.y) || null;
    if (wp.run === undefined) { var lw = lastWp(pl); wp.run = lw ? !!lw.run : false; }
    pl.waypoints.push(wp);
    game.cmdEditWp = wp.action === 'breach' ? { opId: u.id, i: pl.waypoints.length - 1 } : null;
  }

  function canvasClick(st, game, w, e, addLog) {
    // selecting an operator is not a sim order — legal any time
    var hit = null;
    st.units.forEach(function (o) {
      if (o.side === 'op' && !o.dead && GEOM.dist(o.x, o.y, w.x, w.y) < 0.6) hit = o;
    });
    if (hit) { game.selOp = hit.id; game.tool = null; game.cmdEditWp = null; return; }
    if (st.cmd.phase !== 'planning') return;
    var u = Sim.byId(st, game.selOp);
    if (!u || u.dead) return;
    var pl = planOf(game, u);

    if (game.tool === 'flash') {
      var from = fromPos(u, pl);
      if (GEOM.dist(from.x, from.y, w.x, w.y) > 12) { addLog('Flash target out of range (12m from that point in the plan).'); return; }
      addWp(st, game, pl, { x: from.x, y: from.y, action: 'flash', tx: w.x, ty: w.y }, u);
      game.tool = null;
      return;
    }
    if (game.tool === 'wall') {
      // same wall picker as Tactical Mode
      var best = -1, bd = 1e9, bp = null;
      st.walls.forEach(function (wl, i) {
        if (wl.breached) return;
        if (wl.mat !== 'drywall' && wl.mat !== 'brick') return;
        var cp = GEOM.closestOnSeg(w.x, w.y, wl);
        if (cp.d < bd) { bd = cp.d; best = i; bp = cp; }
      });
      if (best < 0 || bd > 1.0) { addLog('Click closer to a drywall or brick wall.'); return; }
      var wl = st.walls[best];
      var nx = -(wl.y2 - wl.y1), ny = (wl.x2 - wl.x1);
      var nl = Math.sqrt(nx * nx + ny * ny); nx /= nl; ny /= nl;
      var from2 = fromPos(u, pl);
      var sideA = { x: bp.x + nx * 0.7, y: bp.y + ny * 0.7 };
      var sideB = { x: bp.x - nx * 0.7, y: bp.y - ny * 0.7 };
      var pa = Sim.findPath(st, from2.x, from2.y, sideA.x, sideA.y);
      var pb = Sim.findPath(st, from2.x, from2.y, sideB.x, sideB.y);
      var stand = null;
      if (pa && (!pb || pathLen(pa) <= pathLen(pb))) stand = sideA;
      else if (pb) stand = sideB;
      if (!stand) { addLog('No route to that wall from the previous waypoint.'); return; }
      addWp(st, game, pl, { x: stand.x, y: stand.y, action: 'wallcharge', seg: best, wx: bp.x, wy: bp.y }, u);
      game.tool = null;
      return;
    }

    // click a door -> breach waypoint (re-click to edit its method)
    var doorIdx = null;
    st.doors.forEach(function (d) {
      if (d.state !== 'closed') return;
      if (GEOM.closestOnSeg(w.x, w.y, d).d < 0.7) doorIdx = d.idx;
    });
    if (doorIdx !== null) {
      for (var i = 0; i < pl.waypoints.length; i++) {
        if (pl.waypoints[i].action === 'breach' && pl.waypoints[i].door === doorIdx) {
          game.cmdEditWp = { opId: u.id, i: i };
          return;
        }
      }
      var d = st.doors[doorIdx];
      addWp(st, game, pl, { x: (d.x1 + d.x2) / 2, y: (d.y1 + d.y2) / 2, action: 'breach', door: doorIdx, method: 'quiet' }, u);
      return;
    }

    // ground -> move waypoint
    var from3 = fromPos(u, pl);
    var path = Sim.findPath(st, from3.x, from3.y, w.x, w.y);
    if (!path) { addLog('No route there from the previous waypoint.'); return; }
    addWp(st, game, pl, { x: w.x, y: w.y, action: null }, u);
  }

  function key(st, game, k, addLog) {
    if (k === 'escape') { game.tool = null; game.cmdEditWp = null; return; }
    if (st.cmd.phase !== 'planning') return;
    var u = Sim.byId(st, game.selOp);
    if (!u || u.dead) return;
    var pl = planOf(game, u), lw = lastWp(pl);
    if (k === 'f') { if (u.flash > 0) game.tool = game.tool === 'flash' ? null : 'flash'; }
    else if (k === 'b') { if (u.charges > 0) game.tool = game.tool === 'wall' ? null : 'wall'; }
    else if (k === 'r') { if (lw) lw.run = !lw.run; }
    else if (k === 'h') { if (lw) lw.tag = lw.tag === 'hold-for-orders' ? null : 'hold-for-orders'; }
    else if (k === 'w') { if (lw) lw.wait = ((lw.wait || 0) + 2) % 10; } // 0→2→4→6→8→0s authored offset
    else if (k === 'x') { pl.waypoints.pop(); game.cmdEditWp = null; }
    else if (k === 'c') { pl.waypoints = []; game.cmdEditWp = null; }
  }

  function commit(st, game) {
    var plans = {};
    Object.keys(game.cmdDraft).forEach(function (k) {
      var d = game.cmdDraft[k];
      plans[k] = {
        operatorId: d.operatorId,
        goCodeGate: d.goCodeGate,
        conditionals: [],
        waypoints: d.waypoints.map(function (wp) {
          var c = {};
          Object.keys(wp).forEach(function (key) { if (key.charAt(0) !== '_') c[key] = wp[key]; });
          return c;
        })
      };
    });
    return Sim.cmdOrder(st, { type: 'commit', plans: plans });
  }

  return { reset: reset, canvasClick: canvasClick, key: key, commit: commit };
})();
