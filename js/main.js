// BREACH PROTOCOL — game shell: planning UI, playback, HUD.
// Two command modes share the same sim core: Tactical (per-turn WEGO) and
// Commander (full pre-planned execution; input only at decision points).
(function () {
  var st = null;
  var game = {
    selOp: null, tool: null, selDoor: null, executing: false, seed: 0,
    gameMode: 'tactical', speed: 1, cmdDraft: null, cmdEditWp: null
  };
  var canvas, logEl, hudTurn, hudClock, hudAlert, hudExec, hudSeed;
  var tickAcc = 0, lastTs = 0, ticksLeft = 0;

  var HELP_TAC = 'CLICK ground: move · SHIFT+CLICK: add waypoint · CLICK door: breach method · ' +
    'F: flash target · B: wall breach · R: walk/run · G: hold fire · X: clear · SPACE: execute turn. ' +
    'Suppressed weapons stay quiet; loud noise alerts the cell and starts the execution timer. ' +
    'Secure hostages by moving next to them, then escort to the green zone.';
  var HELP_CMD = 'CLICK ground: add waypoint · CLICK door: breach waypoint (pick method) · ' +
    'F: flash waypoint · B: wall-charge waypoint · R: run/walk last leg · H: tag hold-for-orders · ' +
    'W: +2s wait (authored timing offset) · X: undo waypoint · C: clear plan · SPACE: commit &amp; execute. ' +
    'After commit, the only legal input is at decision points — operators holding for orders.';

  function $(id) { return document.getElementById(id); }
  function commander() { return game.gameMode === 'commander'; }

  function newMission(seed) {
    game.seed = seed >>> 0;
    st = Sim.makeState(game.seed, { mode: game.gameMode });
    game.selOp = firstOp().id;
    game.tool = null;
    game.selDoor = null;
    game.cmdEditWp = null;
    game.executing = false;
    ticksLeft = 0;
    tickAcc = 0;
    if (commander()) CmdUI.reset(st, game);
    logEl.innerHTML = '';
    $('debrief').style.display = 'none';
    addLog('MISSION: ' + MAPDEF.name);
    addLog(MAPDEF.briefing);
    addLog(commander()
      ? 'COMMANDER MODE: author every operator\'s full plan, then COMMIT & EXECUTE. Once running, input is only accepted at decision points.'
      : 'Plan your turn, then EXECUTE (Space). Each turn = 3 seconds.');
    $('help').innerHTML = commander() ? HELP_CMD : HELP_TAC;
    buildSquadPanel();
    updatePanels();
  }

  function firstOp() {
    for (var i = 0; i < st.units.length; i++) if (st.units[i].side === 'op') return st.units[i];
    return null;
  }
  function ops() { return st.units.filter(function (u) { return u.side === 'op'; }); }
  function selUnit() { return Sim.byId(st, game.selOp); }

  function addLog(msg) {
    var div = document.createElement('div');
    div.className = 'logline' + (msg.indexOf('***') >= 0 ? ' crit' : '') + (msg.indexOf('◆') >= 0 ? ' amber' : '');
    div.textContent = msg;
    logEl.insertBefore(div, logEl.firstChild);
    while (logEl.children.length > 60) logEl.removeChild(logEl.lastChild);
  }

  function drainSim() {
    st.sfx.forEach(function (ev) { AudioFx.play(ev); });
    st.sfx.length = 0;
    st.logq.forEach(addLog);
    st.logq.length = 0;
  }

  // ---------- commander orders (all validated by the sim core) ----------
  function proceedOp(id) {
    var r = Sim.cmdOrder(st, { type: 'proceed', opId: id });
    if (!r.ok) addLog('✗ ' + r.err);
    drainSim();
    updatePanels();
  }
  function resumeExec() {
    var r = Sim.cmdOrder(st, { type: 'resume' });
    if (!r.ok) addLog('✗ ' + r.err);
    drainSim();
    updatePanels();
  }

  // ---------- squad panel ----------
  function buildSquadPanel() {
    var panel = $('squad');
    panel.innerHTML = '';
    ops().forEach(function (u) {
      var card = document.createElement('div');
      card.className = 'opcard';
      card.id = 'opcard' + u.id;
      card.onclick = function () {
        if (commander() || !game.executing) { game.selOp = u.id; game.tool = null; updatePanels(); }
      };
      panel.appendChild(card);
    });
  }

  function updateSquadPanel() {
    ops().forEach(function (u, i) {
      var card = $('opcard' + u.id);
      if (!card) return;
      var w = Sim.WEAPONS[u.weapon];
      var hp = '';
      for (var h = 0; h < u.maxHp; h++) hp += h < u.hp ? '▰' : '▱';
      var order = u.dead ? 'KIA' : commander() ? cmdOrderLine(u) : tacOrderLine(u);
      card.className = 'opcard' + (game.selOp === u.id ? ' sel' : '') + (u.dead ? ' dead' : '');
      card.innerHTML =
        '<div class="opname">[' + (i + 1) + '] ' + u.name + ' <span class="oprole">' + u.role + '</span></div>' +
        '<div class="oprow"><span class="hp">' + hp + '</span> ' + w.name + (w.sup ? ' ⭘' : '') + '</div>' +
        '<div class="oprow dim">FLASH×' + u.flash + '  CHARGE×' + u.charges +
        (u.holdFire ? '  <span class="warn">HOLD FIRE</span>' : '') +
        (!commander() && u.run ? '  <span class="amber">RUN</span>' : '') + '</div>' +
        '<div class="oprow order">' + order + '</div>';
      var pb = card.querySelector('button.proceed');
      if (pb) pb.onclick = function (ev) { ev.stopPropagation(); proceedOp(u.id); };
    });
  }

  function tacOrderLine(u) {
    return u.busy ? busyLabel(u.busy) :
      u.orders.wall ? 'BREACH WALL' :
      u.orders.flash ? 'THROW FLASH' :
      u.path.length ? (u.run ? 'RUN' : 'MOVE') + ' →' : 'HOLD';
  }

  function cmdOrderLine(u) {
    var c = st.cmd;
    if (c.phase === 'planning') {
      var d = game.cmdDraft[u.id];
      var n = d ? d.waypoints.length : 0;
      if (!n) return 'NO PLAN (holds position)';
      var extra = [];
      d.waypoints.forEach(function (wp) {
        if (wp.action === 'breach') extra.push('BREACH');
        if (wp.action === 'flash') extra.push('FLASH');
        if (wp.action === 'wallcharge') extra.push('WALL');
        if (wp.tag === 'hold-for-orders') extra.push('⏸');
      });
      return 'PLAN: ' + n + ' WP' + (extra.length ? ' · ' + extra.join(' ') : '');
    }
    var p = c.prog[u.id];
    if (!p) return 'NO PLAN';
    var pl = c.plans[u.id];
    if (!pl.waypoints || !pl.waypoints[p.i]) return 'PLAN COMPLETE';
    var k = (p.i + 1) + '/' + pl.waypoints.length;
    if (p.stage === 'hold') return '⏸ AWAITING ORDERS <button class="proceed">PROCEED ▸</button>';
    if (u.busy) return busyLabel(u.busy);
    if (p.stage === 'wait' && p.waitT > 0) return 'WP ' + k + ': WAIT ' + Math.ceil(p.waitT / 10) + 's';
    return 'WP ' + k + (u.path.length ? (u.run ? ': RUNNING' : ': MOVING') : '');
  }

  function busyLabel(b) {
    if (b.type === 'door') return b.method === 'kick' ? 'KICKING DOOR' : b.method === 'charge' ? 'SETTING CHARGE' : 'OPENING DOOR';
    if (b.type === 'flash') return 'THROWING FLASH';
    if (b.type === 'wallcharge') return 'SETTING CHARGE';
    return '...';
  }

  // ---------- door panel ----------
  function updateDoorPanel() {
    var el = $('doorpanel');
    if (commander()) {
      // edits the METHOD of a breach waypoint in the draft plan
      var ew = game.cmdEditWp;
      var wp = ew && game.cmdDraft[ew.opId] ? game.cmdDraft[ew.opId].waypoints[ew.i] : null;
      if (st.cmd.phase !== 'planning' || !wp || wp.action !== 'breach') { el.style.display = 'none'; return; }
      var d = st.doors[wp.door];
      var u = Sim.byId(st, ew.opId);
      el.style.display = 'block';
      var lockTxt = d.locked ? ' (LOCKED)' : '';
      var canCharge = u && u.charges > 0;
      el.innerHTML = '<div class="ptitle">WP ' + (ew.i + 1) + ' — ' + d.label + lockTxt + ' — ' + d.mat.toUpperCase() + '</div>' +
        '<div class="pbtns">' +
        mbtn('quiet', wp.method === 'quiet', d.locked ? 'PICK (slow, silent)' : 'OPEN (quiet)') +
        mbtn('kick', wp.method === 'kick', d.mat === 'glass' ? 'SMASH (instant, loud)' : 'KICK (fast, loud' + (d.mat === 'metal' ? ', unlikely' : '') + ')') +
        (canCharge ? mbtn('charge', wp.method === 'charge', 'CHARGE (breach + stun, very loud)') : '') +
        '</div>' +
        '<div class="dim" style="margin-top:4px">' + (u ? u.name : '') + ' breaches with the selected method.</div>';
      Array.prototype.forEach.call(el.querySelectorAll('button'), function (b) {
        b.onclick = function () { wp.method = b.getAttribute('data-m'); updatePanels(); };
      });
      return;
    }
    var dd = game.selDoor !== null ? st.doors[game.selDoor] : null;
    if (!dd || dd.state !== 'closed') { el.style.display = 'none'; return; }
    el.style.display = 'block';
    var lockTxt2 = dd.locked ? ' (LOCKED)' : '';
    var canCharge2 = ops().some(function (u) { return !u.dead && u.charges > 0; });
    el.innerHTML = '<div class="ptitle">' + dd.label + lockTxt2 + ' — ' + dd.mat.toUpperCase() + '</div>' +
      '<div class="pbtns">' +
      mbtn('quiet', dd.plan === 'quiet', dd.locked ? 'PICK (slow, silent)' : 'OPEN (quiet)') +
      mbtn('kick', dd.plan === 'kick', dd.mat === 'glass' ? 'SMASH (instant, loud)' : 'KICK (fast, loud' + (dd.mat === 'metal' ? ', unlikely' : '') + ')') +
      (canCharge2 ? mbtn('charge', dd.plan === 'charge', 'CHARGE (breach + stun, very loud)') : '') +
      '</div>' +
      '<div class="dim" style="margin-top:4px">Whoever reaches this door uses the selected method.</div>';
    Array.prototype.forEach.call(el.querySelectorAll('button'), function (b) {
      b.onclick = function () { dd.plan = b.getAttribute('data-m'); updatePanels(); };
    });
  }
  function mbtn(m, on, label) {
    return '<button data-m="' + m + '" class="' + (on ? 'on' : '') + '">' + label + '</button>';
  }

  // ---------- HUD ----------
  function updateHUD() {
    if (commander()) {
      hudTurn.textContent = st.cmd.phase === 'planning' ? 'PLANNING' : st.cmd.pause ? '◆ DECISION POINT' : 'EXECUTING';
      hudTurn.className = st.cmd.pause ? 'amber' : '';
    } else {
      hudTurn.textContent = 'TURN ' + st.turn;
      hudTurn.className = '';
    }
    hudClock.textContent = (st.tick / 10).toFixed(1) + 's';
    var anyCombat = st.units.some(function (u) { return u.side === 'enemy' && !u.dead && u.ai.state === 'combat'; });
    var anySus = st.units.some(function (u) { return u.side === 'enemy' && !u.dead && u.ai.state === 'suspicious'; });
    if (st.alert.global || anyCombat) { hudAlert.textContent = 'ALERTED'; hudAlert.className = 'red'; }
    else if (anySus) { hudAlert.textContent = 'SUSPICIOUS'; hudAlert.className = 'amber'; }
    else { hudAlert.textContent = 'UNDETECTED'; hudAlert.className = 'green'; }
    if (st.alert.global && st.exec.timer >= 0 && !st.over) {
      var s = Math.ceil(st.exec.timer / 10);
      hudExec.style.display = 'inline';
      hudExec.textContent = st.exec.timer > 0 ? 'EXECUTION IN ' + s + 's' : 'EXECUTION IMMINENT';
    } else hudExec.style.display = 'none';
    hudSeed.textContent = 'SEED ' + game.seed;
  }

  // ---------- decision-point banner ----------
  function updateBanner() {
    var el = $('banner');
    if (!commander() || !st.cmd.pause || st.over) { el.style.display = 'none'; return; }
    el.style.display = 'block';
    var html = '<div class="btitle">◆ REQUESTING ORDERS — EXECUTION HOLDS</div>';
    st.cmd.pause.opIds.forEach(function (id) {
      var u = Sim.byId(st, id);
      html += '<div class="brow"><span>' + (u ? u.name : '?') + ' in position</span>' +
        '<button class="bproceed" data-op="' + id + '">PROCEED ▸</button></div>';
    });
    html += '<div class="brow"><span class="dim">Leave them holding, keep watching</span>' +
      '<button id="bresume">RESUME ▸</button></div>';
    el.innerHTML = html;
    Array.prototype.forEach.call(el.querySelectorAll('button.bproceed'), function (b) {
      b.onclick = function () { proceedOp(+b.getAttribute('data-op')); };
    });
    var br = el.querySelector('#bresume');
    if (br) br.onclick = resumeExec;
  }

  function updatePanels() {
    updateSquadPanel();
    updateDoorPanel();
    updateHUD();
    updateBanner();
    $('controls').style.display = commander() ? 'none' : 'grid';
    $('cmdcontrols').style.display = commander() ? 'grid' : 'none';
    $('modeBtn').textContent = 'MODE: ' + game.gameMode.toUpperCase() + ' ⇄';
    $('modeSub').textContent = commander() ? 'COMMANDER MODE (PLAN → EXECUTE)' : 'TACTICAL MODE (WEGO)';
    var u = selUnit();
    if (commander()) {
      var planning = st.cmd.phase === 'planning';
      $('execute').textContent = planning ? '▶ COMMIT & EXECUTE' : st.cmd.pause ? '◆ DECISION POINT' : '● EXECUTING…';
      $('execute').disabled = !planning || !!st.over;
      var d = u && game.cmdDraft ? game.cmdDraft[u.id] : null;
      var lw = d && d.waypoints.length ? d.waypoints[d.waypoints.length - 1] : null;
      $('btnCmdRun').textContent = 'LAST LEG: ' + (lw && lw.run ? 'RUN' : 'WALK') + ' (R)';
      $('btnCmdRun').className = lw && lw.run ? 'ctl amberb' : 'ctl';
      $('btnCmdHold').className = lw && lw.tag === 'hold-for-orders' ? 'ctl amberb' : 'ctl';
      $('btnCmdWait').textContent = 'WAIT: ' + (lw && lw.wait ? lw.wait + 's' : '0s') + ' (W)';
      ['btnCmdRun', 'btnCmdHold', 'btnCmdWait', 'btnCmdFlash', 'btnCmdWall', 'btnCmdUndo', 'btnCmdClear'].forEach(function (id) {
        $(id).disabled = !planning || !u || u.dead;
      });
      if (planning) {
        $('btnCmdFlash').disabled = !u || u.dead || u.flash <= 0;
        $('btnCmdWall').disabled = !u || u.dead || u.charges <= 0;
        $('btnCmdUndo').disabled = !lw;
        $('btnCmdClear').disabled = !lw;
        $('btnCmdRun').disabled = !lw;
        $('btnCmdHold').disabled = !lw;
        $('btnCmdWait').disabled = !lw;
      }
      $('btnSpeed').textContent = 'SPEED ×' + game.speed;
      $('btnSpeed').disabled = false;
    } else {
      $('execute').textContent = '▶ EXECUTE TURN';
      $('execute').disabled = game.executing || !!st.over;
      $('btnRun').textContent = u && u.run ? 'SPEED: RUN (R)' : 'SPEED: WALK (R)';
      $('btnRun').className = u && u.run ? 'ctl amberb' : 'ctl';
      $('btnFire').textContent = u && u.holdFire ? 'HOLD FIRE (G)' : 'WEAPONS FREE (G)';
      $('btnFire').className = u && u.holdFire ? 'ctl amberb' : 'ctl';
      $('btnFlash').disabled = !u || u.dead || u.flash <= 0;
      $('btnWall').disabled = !u || u.dead || u.charges <= 0;
    }
  }

  // ---------- input ----------
  function canvasClick(e) {
    if (st.over) return;
    AudioFx.ensure();
    var w = Render.toWorld(e.clientX, e.clientY);
    if (commander()) {
      CmdUI.canvasClick(st, game, w, e, addLog);
      updatePanels();
      return;
    }
    if (game.executing) return;
    var u = selUnit();

    if (game.tool === 'flash' && u && !u.dead) {
      var from = u.path.length ? u.path[u.path.length - 1] : u;
      if (GEOM.dist(from.x, from.y, w.x, w.y) > 12) { addLog('Flash target out of range (12m from end of movement).'); return; }
      if (GEOM.segBlocked(from.x, from.y, w.x, w.y, Sim.moveBlockers(st))) { addLog('No throwing lane — open the door first or move.'); return; }
      u.orders.flash = { x: w.x, y: w.y };
      game.tool = null;
      updatePanels();
      return;
    }
    if (game.tool === 'wall' && u && !u.dead) {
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
      var sideA = { x: bp.x + nx * 0.7, y: bp.y + ny * 0.7 };
      var sideB = { x: bp.x - nx * 0.7, y: bp.y - ny * 0.7 };
      var pa = Sim.findPath(st, u.x, u.y, sideA.x, sideA.y);
      var pb = Sim.findPath(st, u.x, u.y, sideB.x, sideB.y);
      var stand = null, path = null;
      if (pa && (!pb || pathLen(pa) <= pathLen(pb))) { stand = sideA; path = pa; }
      else if (pb) { stand = sideB; path = pb; }
      if (!stand) { addLog('No route to that wall.'); return; }
      u.orders.wall = { seg: best, x: bp.x, y: bp.y, sx: stand.x, sy: stand.y };
      u.path = path;
      game.tool = null;
      updatePanels();
      return;
    }

    // click an operator?
    var clickedOp = null;
    ops().forEach(function (o) {
      if (!o.dead && GEOM.dist(o.x, o.y, w.x, w.y) < 0.6) clickedOp = o;
    });
    if (clickedOp) { game.selOp = clickedOp.id; game.selDoor = null; updatePanels(); return; }

    // click a door?
    var doorHit = null;
    st.doors.forEach(function (d) {
      if (d.state !== 'closed') return;
      if (GEOM.closestOnSeg(w.x, w.y, d).d < 0.7) doorHit = d.idx;
    });
    if (doorHit !== null) { game.selDoor = doorHit; updatePanels(); return; }
    game.selDoor = null;

    // ground click → move order
    if (u && !u.dead) {
      var fromP = e.shiftKey && u.path.length ? u.path[u.path.length - 1] : { x: u.x, y: u.y };
      var p = Sim.findPath(st, fromP.x, fromP.y, w.x, w.y);
      if (!p) { addLog('No route there.'); return; }
      if (e.shiftKey && u.path.length) u.path = u.path.concat(p);
      else u.path = p;
      updatePanels();
    }
  }

  function pathLen(p) {
    var L = 0;
    for (var i = 1; i < p.length; i++) L += GEOM.dist(p[i - 1].x, p[i - 1].y, p[i].x, p[i].y);
    return L;
  }

  function onKey(e) {
    if (e.repeat) return;
    var k = e.key.toLowerCase();
    if (k === ' ' || k === 'enter') { e.preventDefault(); execute(); return; }
    // operator selection is not a sim input — legal any time
    if (k >= '1' && k <= '9') {
      var list = ops();
      var idx = +k - 1;
      if (idx < list.length && !list[idx].dead) { game.selOp = list[idx].id; game.tool = null; updatePanels(); }
      return;
    }
    if (k === 'tab') {
      e.preventDefault();
      var l = ops().filter(function (o) { return !o.dead; });
      var i = l.findIndex(function (o) { return o.id === game.selOp; });
      game.selOp = l[(i + 1) % l.length].id;
      updatePanels();
      return;
    }
    if (commander()) {
      CmdUI.key(st, game, k, addLog);
      updatePanels();
      return;
    }
    if (game.executing) return;
    var u = selUnit();
    if (k === 'r' && u) { u.run = !u.run; updatePanels(); }
    else if (k === 'g' && u) { u.holdFire = !u.holdFire; updatePanels(); }
    else if (k === 'f' && u && u.flash > 0) { game.tool = game.tool === 'flash' ? null : 'flash'; }
    else if (k === 'b' && u && u.charges > 0) { game.tool = game.tool === 'wall' ? null : 'wall'; }
    else if (k === 'x' && u) { u.path = []; u.orders.flash = null; u.orders.wall = null; updatePanels(); }
    else if (k === 'escape') { game.tool = null; game.selDoor = null; updatePanels(); }
  }

  // ---------- execution ----------
  function execute() {
    if (st.over) return;
    AudioFx.ensure();
    if (commander()) {
      if (st.cmd.phase !== 'planning') return;
      var res = CmdUI.commit(st, game);
      if (!res.ok) { addLog('✗ ' + res.err); return; }
      game.executing = true;
      game.tool = null;
      game.cmdEditWp = null;
      tickAcc = 0;
      drainSim();
      updatePanels();
      return;
    }
    if (game.executing) return;
    game.executing = true;
    game.tool = null;
    ticksLeft = Sim.TPT;
    tickAcc = 0;
    updatePanels();
  }

  function stepTick() {
    Sim.runTick(st);
    drainSim();
    if (st.over) { endMission(); return; }
    if (commander()) {
      if (st.cmd.pause) updatePanels(); // decision point — world holds, banner up
      return;
    }
    ticksLeft--;
    if (ticksLeft <= 0) {
      game.executing = false;
      st.turn++;
      updatePanels();
    }
  }

  function endMission() {
    game.executing = false;
    var o = st.over;
    AudioFx.play({ k: o.win ? 'win' : 'lose' });
    var s = st.stats;
    var undetected = s.firstAlertTick < 0;
    var timeS = st.tick / 10;
    var score = 1000
      + s.hostagesOut * 500
      - s.hostagesDead * 600
      - s.opsKIA * 300
      - s.roe * 400
      + (undetected ? 300 : 0)
      - Math.floor(timeS) * 2;
    score = Math.max(0, score);
    $('dbTitle').textContent = o.win ? 'MISSION COMPLETE' : 'MISSION FAILED';
    $('dbTitle').className = o.win ? 'green' : 'red';
    $('dbReason').textContent = o.reason;
    $('dbStats').innerHTML =
      row('Score', score) +
      row('Mode', commander() ? 'Commander' : 'Tactical') +
      row('Time', timeS.toFixed(1) + 's' + (commander() ? '' : ' (' + st.turn + ' turns)')) +
      row('Stealth', undetected ? 'Never detected (+300)' : 'Alerted at ' + (s.firstAlertTick / 10).toFixed(1) + 's') +
      row('Hostages rescued', s.hostagesOut + ' / ' + MAPDEF.hostages.length) +
      row('Hostages lost', s.hostagesDead) +
      row('Hostiles neutralized', s.enemiesKIA + ' / ' + MAPDEF.enemies.length) +
      row('Operators lost', s.opsKIA) +
      row('ROE violations', s.roe) +
      row('Shots fired', s.shotsFired);
    $('debrief').style.display = 'flex';
    function row(k, v) { return '<div class="dbrow"><span>' + k + '</span><span>' + v + '</span></div>'; }
  }

  // ---------- main loop ----------
  function frame(ts) {
    if (!lastTs) lastTs = ts;
    var running = st && !st.over && (commander()
      ? (st.cmd.phase === 'executing' && !st.cmd.pause)
      : (game.executing && ticksLeft > 0));
    if (running) {
      tickAcc += (ts - lastTs) * (commander() ? game.speed : 1);
      while (tickAcc >= 100) {
        tickAcc -= 100;
        stepTick();
        if (st.over) break;
        if (commander() && st.cmd.pause) break;
        if (!commander() && ticksLeft <= 0) break;
      }
      updateHUD();
      updateSquadPanel();
    } else tickAcc = 0;
    lastTs = ts;
    if (st) Render.draw(st, game);
    requestAnimationFrame(frame);
  }

  // ---------- boot ----------
  window.addEventListener('DOMContentLoaded', function () {
    canvas = $('view');
    logEl = $('log');
    hudTurn = $('hudTurn'); hudClock = $('hudClock'); hudAlert = $('hudAlert');
    hudExec = $('hudExec'); hudSeed = $('hudSeed');
    Render.init(canvas);
    canvas.addEventListener('mousedown', canvasClick);
    window.addEventListener('keydown', onKey);
    $('execute').onclick = execute;
    $('btnRun').onclick = function () { var u = selUnit(); if (u) { u.run = !u.run; updatePanels(); } };
    $('btnFire').onclick = function () { var u = selUnit(); if (u) { u.holdFire = !u.holdFire; updatePanels(); } };
    $('btnFlash').onclick = function () { game.tool = game.tool === 'flash' ? null : 'flash'; };
    $('btnWall').onclick = function () { game.tool = game.tool === 'wall' ? null : 'wall'; };
    $('btnClear').onclick = function () { var u = selUnit(); if (u) { u.path = []; u.orders.flash = null; u.orders.wall = null; updatePanels(); } };
    // commander controls mirror the planning keys
    function cmdKey(k) { return function () { CmdUI.key(st, game, k, addLog); updatePanels(); }; }
    $('btnCmdRun').onclick = cmdKey('r');
    $('btnCmdHold').onclick = cmdKey('h');
    $('btnCmdWait').onclick = cmdKey('w');
    $('btnCmdFlash').onclick = cmdKey('f');
    $('btnCmdWall').onclick = cmdKey('b');
    $('btnCmdUndo').onclick = cmdKey('x');
    $('btnCmdClear').onclick = cmdKey('c');
    $('btnSpeed').onclick = function () { game.speed = game.speed === 4 ? 1 : game.speed * 2; updatePanels(); };
    $('modeBtn').onclick = function () {
      game.gameMode = commander() ? 'tactical' : 'commander';
      newMission(game.seed);
    };
    $('dbRestart').onclick = function () { newMission(game.seed); };
    $('dbNew').onclick = function () { newMission((Math.random() * 1e9) | 0); };
    var params = new URLSearchParams(location.search);
    if (params.get('mode') === 'commander') game.gameMode = 'commander';
    var urlSeed = params.get('seed');
    newMission(urlSeed ? (+urlSeed >>> 0) : (Math.random() * 1e9) | 0);
    requestAnimationFrame(frame);
  });
})();
