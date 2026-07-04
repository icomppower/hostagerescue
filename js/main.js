// BREACH PROTOCOL — game shell: planning UI, WEGO turn playback, HUD.
(function () {
  var st = null;
  var game = { selOp: null, mode: null, selDoor: null, executing: false, seed: 0 };
  var canvas, logEl, hudTurn, hudClock, hudAlert, hudExec, hudSeed;
  var tickAcc = 0, lastTs = 0, ticksLeft = 0;

  function $(id) { return document.getElementById(id); }

  function newMission(seed) {
    game.seed = seed >>> 0;
    st = Sim.makeState(game.seed);
    game.selOp = firstOp().id;
    game.mode = null;
    game.selDoor = null;
    game.executing = false;
    ticksLeft = 0;
    logEl.innerHTML = '';
    $('debrief').style.display = 'none';
    addLog('MISSION: ' + MAPDEF.name);
    addLog(MAPDEF.briefing);
    addLog('Plan your turn, then EXECUTE (Space). Each turn = 3 seconds.');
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
    div.className = 'logline' + (msg.indexOf('***') >= 0 ? ' crit' : '');
    div.textContent = msg;
    logEl.insertBefore(div, logEl.firstChild);
    while (logEl.children.length > 60) logEl.removeChild(logEl.lastChild);
  }

  // ---------- squad panel ----------
  function buildSquadPanel() {
    var panel = $('squad');
    panel.innerHTML = '';
    ops().forEach(function (u, i) {
      var card = document.createElement('div');
      card.className = 'opcard';
      card.id = 'opcard' + u.id;
      card.onclick = function () { if (!game.executing) { game.selOp = u.id; game.mode = null; updatePanels(); } };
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
      var order = u.dead ? 'KIA' :
        u.busy ? busyLabel(u.busy) :
        u.orders.wall ? 'BREACH WALL' :
        u.orders.flash ? 'THROW FLASH' :
        u.path.length ? (u.run ? 'RUN' : 'MOVE') + ' →' : 'HOLD';
      card.className = 'opcard' + (game.selOp === u.id ? ' sel' : '') + (u.dead ? ' dead' : '');
      card.innerHTML =
        '<div class="opname">[' + (i + 1) + '] ' + u.name + ' <span class="oprole">' + u.role + '</span></div>' +
        '<div class="oprow"><span class="hp">' + hp + '</span> ' + w.name + (w.sup ? ' ⭘' : '') + '</div>' +
        '<div class="oprow dim">FLASH×' + u.flash + '  CHARGE×' + u.charges +
        (u.holdFire ? '  <span class="warn">HOLD FIRE</span>' : '') +
        (u.run ? '  <span class="amber">RUN</span>' : '') + '</div>' +
        '<div class="oprow order">' + order + '</div>';
    });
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
    var d = game.selDoor !== null ? st.doors[game.selDoor] : null;
    if (!d || d.state !== 'closed') { el.style.display = 'none'; return; }
    el.style.display = 'block';
    var lockTxt = d.locked ? ' (LOCKED)' : '';
    var canCharge = ops().some(function (u) { return !u.dead && u.charges > 0; });
    el.innerHTML = '<div class="ptitle">' + d.label + lockTxt + ' — ' + d.mat.toUpperCase() + '</div>' +
      '<div class="pbtns">' +
      btn('quiet', d.plan === 'quiet', d.locked ? 'PICK (slow, silent)' : 'OPEN (quiet)') +
      btn('kick', d.plan === 'kick', d.mat === 'glass' ? 'SMASH (instant, loud)' : 'KICK (fast, loud' + (d.mat === 'metal' ? ', unlikely' : '') + ')') +
      (canCharge ? btn('charge', d.plan === 'charge', 'CHARGE (breach + stun, very loud)') : '') +
      '</div>' +
      '<div class="dim" style="margin-top:4px">Whoever reaches this door uses the selected method.</div>';
    Array.prototype.forEach.call(el.querySelectorAll('button'), function (b) {
      b.onclick = function () {
        d.plan = b.getAttribute('data-m');
        updatePanels();
      };
    });
    function btn(m, on, label) {
      return '<button data-m="' + m + '" class="' + (on ? 'on' : '') + '">' + label + '</button>';
    }
  }

  // ---------- HUD ----------
  function updateHUD() {
    hudTurn.textContent = 'TURN ' + st.turn;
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

  function updatePanels() {
    updateSquadPanel();
    updateDoorPanel();
    updateHUD();
    $('execute').disabled = game.executing || !!st.over;
    var u = selUnit();
    $('btnRun').textContent = u && u.run ? 'SPEED: RUN (R)' : 'SPEED: WALK (R)';
    $('btnRun').className = u && u.run ? 'ctl amberb' : 'ctl';
    $('btnFire').textContent = u && u.holdFire ? 'HOLD FIRE (G)' : 'WEAPONS FREE (G)';
    $('btnFire').className = u && u.holdFire ? 'ctl amberb' : 'ctl';
    $('btnFlash').disabled = !u || u.dead || u.flash <= 0;
    $('btnWall').disabled = !u || u.dead || u.charges <= 0;
  }

  // ---------- input ----------
  function canvasClick(e) {
    if (game.executing || st.over) return;
    AudioFx.ensure();
    var w = Render.toWorld(e.clientX, e.clientY);
    var u = selUnit();

    if (game.mode === 'flash' && u && !u.dead) {
      var from = u.path.length ? u.path[u.path.length - 1] : u;
      if (GEOM.dist(from.x, from.y, w.x, w.y) > 12) { addLog('Flash target out of range (12m from end of movement).'); return; }
      if (GEOM.segBlocked(from.x, from.y, w.x, w.y, Sim.moveBlockers(st))) { addLog('No throwing lane — open the door first or move.'); return; }
      u.orders.flash = { x: w.x, y: w.y };
      game.mode = null;
      updatePanels();
      return;
    }
    if (game.mode === 'wall' && u && !u.dead) {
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
      game.mode = null;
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
    if (game.executing) return;
    var u = selUnit();
    if (k >= '1' && k <= '9') {
      var list = ops();
      var idx = +k - 1;
      if (idx < list.length && !list[idx].dead) { game.selOp = list[idx].id; game.mode = null; updatePanels(); }
    } else if (k === 'tab') {
      e.preventDefault();
      var l = ops().filter(function (o) { return !o.dead; });
      var i = l.findIndex(function (o) { return o.id === game.selOp; });
      game.selOp = l[(i + 1) % l.length].id;
      updatePanels();
    } else if (k === 'r' && u) { u.run = !u.run; updatePanels(); }
    else if (k === 'g' && u) { u.holdFire = !u.holdFire; updatePanels(); }
    else if (k === 'f' && u && u.flash > 0) { game.mode = game.mode === 'flash' ? null : 'flash'; }
    else if (k === 'b' && u && u.charges > 0) { game.mode = game.mode === 'wall' ? null : 'wall'; }
    else if (k === 'x' && u) { u.path = []; u.orders.flash = null; u.orders.wall = null; updatePanels(); }
    else if (k === 'escape') { game.mode = null; game.selDoor = null; updatePanels(); }
  }

  // ---------- turn execution ----------
  function execute() {
    if (game.executing || st.over) return;
    AudioFx.ensure();
    game.executing = true;
    game.mode = null;
    ticksLeft = Sim.TPT;
    tickAcc = 0;
    updatePanels();
  }

  function stepTick() {
    Sim.runTick(st);
    st.sfx.forEach(function (ev) { AudioFx.play(ev); });
    st.sfx.length = 0;
    st.logq.forEach(addLog);
    st.logq.length = 0;
    ticksLeft--;
    if (st.over) { endMission(); return; }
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
      row('Time', timeS.toFixed(1) + 's (' + st.turn + ' turns)') +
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
    if (game.executing && ticksLeft > 0) {
      if (!lastTs) lastTs = ts;
      tickAcc += ts - lastTs;
      while (tickAcc >= 100 && ticksLeft > 0) {
        tickAcc -= 100;
        stepTick();
      }
      updateHUD();
      updateSquadPanel();
    }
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
    $('btnFlash').onclick = function () { game.mode = game.mode === 'flash' ? null : 'flash'; };
    $('btnWall').onclick = function () { game.mode = game.mode === 'wall' ? null : 'wall'; };
    $('btnClear').onclick = function () { var u = selUnit(); if (u) { u.path = []; u.orders.flash = null; u.orders.wall = null; updatePanels(); } };
    $('dbRestart').onclick = function () { newMission(game.seed); };
    $('dbNew').onclick = function () { newMission((Math.random() * 1e9) | 0); };
    var urlSeed = new URLSearchParams(location.search).get('seed');
    newMission(urlSeed ? (+urlSeed >>> 0) : (Math.random() * 1e9) | 0);
    requestAnimationFrame(frame);
  });
})();
