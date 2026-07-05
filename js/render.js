// Canvas renderer — blueprint tactical style with LOS fog of war.
var Render = (function () {
  var S = 30; // px per meter
  var canvas, ctx, fogCanvas, fogCtx;

  var MAT_STYLE = {
    bound: { c: '#1b2636', w: 2 },
    concrete: { c: '#98a6b8', w: 5 },
    brick: { c: '#b07a58', w: 4 },
    drywall: { c: '#5f6c82', w: 3 },
    glass: { c: '#69d2e7', w: 2 }
  };
  var DOOR_STYLE = {
    wood: '#c9a06a', metal: '#93a0b8', glass: '#69d2e7'
  };

  function init(cv) {
    canvas = cv;
    canvas.width = MAPDEF.W * S;
    canvas.height = MAPDEF.H * S;
    ctx = canvas.getContext('2d');
    fogCanvas = document.createElement('canvas');
    fogCanvas.width = canvas.width;
    fogCanvas.height = canvas.height;
    fogCtx = fogCanvas.getContext('2d');
  }
  function toScreen(x, y) { return { x: x * S, y: y * S }; }
  function toWorld(px, py) {
    var r = canvas.getBoundingClientRect();
    return {
      x: (px - r.left) * (canvas.width / r.width) / S,
      y: (py - r.top) * (canvas.height / r.height) / S
    };
  }

  function drawMap(st) {
    ctx.fillStyle = '#0a1220';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // outside ground
    ctx.fillStyle = '#0d1626';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // building interior floor
    ctx.fillStyle = '#101b2e';
    ctx.fillRect(2 * S, 2 * S, 32 * S, 18 * S);
    // grid
    ctx.strokeStyle = 'rgba(90,130,180,0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var gx = 0; gx <= MAPDEF.W; gx += 2) { ctx.moveTo(gx * S, 0); ctx.lineTo(gx * S, canvas.height); }
    for (var gy = 0; gy <= MAPDEF.H; gy += 2) { ctx.moveTo(0, gy * S); ctx.lineTo(canvas.width, gy * S); }
    ctx.stroke();
    // extraction zone
    var ex = MAPDEF.extract;
    ctx.fillStyle = 'rgba(70,220,130,0.10)';
    ctx.fillRect(ex.x * S, ex.y * S, ex.w * S, ex.h * S);
    ctx.strokeStyle = 'rgba(70,220,130,0.55)';
    ctx.setLineDash([6, 5]);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(ex.x * S, ex.y * S, ex.w * S, ex.h * S);
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(70,220,130,0.8)';
    ctx.font = '600 11px ui-monospace, Menlo, monospace';
    ctx.fillText('EXTRACTION', ex.x * S + 8, ex.y * S + 16);
    // room labels
    ctx.fillStyle = 'rgba(120,160,210,0.30)';
    ctx.font = '600 12px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'center';
    MAPDEF.rooms.forEach(function (r) {
      ctx.fillText(r.name, (r.x + r.w / 2) * S, (r.y + r.h / 2) * S + 4);
    });
    ctx.textAlign = 'left';
    // walls
    st.walls.forEach(function (w) {
      if (w.breached) return;
      var s = MAT_STYLE[w.mat] || MAT_STYLE.drywall;
      ctx.strokeStyle = s.c;
      ctx.lineWidth = s.w;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ctx.moveTo(w.x1 * S, w.y1 * S);
      ctx.lineTo(w.x2 * S, w.y2 * S);
      ctx.stroke();
    });
    // doors
    st.doors.forEach(function (d) {
      var c = DOOR_STYLE[d.mat] || '#c9a06a';
      var mx = (d.x1 + d.x2) / 2, my = (d.y1 + d.y2) / 2;
      if (d.state === 'closed') {
        ctx.strokeStyle = c;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(d.x1 * S, d.y1 * S);
        ctx.lineTo(d.x2 * S, d.y2 * S);
        ctx.stroke();
        if (d.locked) {
          ctx.fillStyle = c;
          ctx.font = '9px ui-monospace, monospace';
          ctx.fillText('🔒', mx * S - 5, my * S - 6);
        }
      } else if (d.state === 'open') {
        ctx.strokeStyle = c;
        ctx.lineWidth = 2;
        ctx.setLineDash([3, 4]);
        ctx.beginPath();
        ctx.moveTo(d.x1 * S, d.y1 * S);
        ctx.lineTo(d.x2 * S, d.y2 * S);
        ctx.stroke();
        ctx.setLineDash([]);
      } else { // broken
        ctx.strokeStyle = 'rgba(200,120,80,0.5)';
        ctx.lineWidth = 2;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(d.x1 * S, d.y1 * S);
        ctx.lineTo(d.x2 * S, d.y2 * S);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      // planned breach method tag
      if (d.state === 'closed' && d.plan !== 'quiet') {
        ctx.fillStyle = d.plan === 'charge' ? '#ff7043' : '#ffb454';
        ctx.font = '600 9px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(d.plan.toUpperCase(), mx * S, my * S + (d.y1 === d.y2 ? 14 : 0));
        ctx.textAlign = 'left';
      }
    });
  }

  function drawUnit(st, u, selected) {
    var p = toScreen(u.x, u.y);
    var r = 0.36 * S;
    if (u.dead) {
      ctx.strokeStyle = u.side === 'op' ? 'rgba(80,190,255,0.35)' : u.side === 'enemy' ? 'rgba(255,90,100,0.35)' : 'rgba(255,210,90,0.35)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(p.x - r * 0.8, p.y - r * 0.8); ctx.lineTo(p.x + r * 0.8, p.y + r * 0.8);
      ctx.moveTo(p.x + r * 0.8, p.y - r * 0.8); ctx.lineTo(p.x - r * 0.8, p.y + r * 0.8);
      ctx.stroke();
      return;
    }
    var color = u.side === 'op' ? '#4fd1ff' : u.side === 'enemy' ? '#ff4f5e' : '#ffd24f';
    if (selected) {
      ctx.strokeStyle = 'rgba(79,209,255,0.5)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 5, 0, Math.PI * 2);
      ctx.stroke();
    }
    // facing wedge
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.arc(p.x, p.y, r * 2.2, u.facing - 0.5, u.facing + 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(10,20,35,0.9)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // stun / suppression markers
    if (u.stun > 0) {
      ctx.fillStyle = '#fff';
      ctx.font = '600 11px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('✶', p.x, p.y - r - 4);
      ctx.textAlign = 'left';
    }
    if (u.side === 'op') {
      ctx.fillStyle = '#062033';
      ctx.font = '700 10px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(String(unitNumber(st, u)), p.x, p.y + 3.5);
      ctx.textAlign = 'left';
      // hp pips
      for (var i = 0; i < u.maxHp; i++) {
        ctx.fillStyle = i < u.hp ? '#4fd1ff' : 'rgba(79,209,255,0.18)';
        ctx.fillRect(p.x - 10 + i * 7, p.y + r + 4, 5, 3);
      }
    }
    if (u.side === 'hostage' && u.securedBy) {
      ctx.strokeStyle = 'rgba(70,220,130,0.8)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 3, 0, Math.PI * 2);
      ctx.stroke();
    }
    // enemy alert state
    if (u.side === 'enemy') {
      var tag = null;
      if (u.ai.state === 'suspicious') tag = '?';
      else if (u.ai.state === 'alerted' || u.ai.state === 'combat') tag = '!';
      if (tag) {
        ctx.fillStyle = tag === '?' ? '#ffb454' : '#ff4f5e';
        ctx.font = '700 13px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(tag, p.x, p.y - r - 4);
        ctx.textAlign = 'left';
      }
    }
  }

  function unitNumber(st, u) {
    var n = 0;
    for (var i = 0; i < st.units.length; i++) {
      if (st.units[i].side === 'op') {
        n++;
        if (st.units[i] === u) return n;
      }
    }
    return n;
  }

  function drawPlans(st, game) {
    st.units.forEach(function (u) {
      if (u.side !== 'op' || u.dead) return;
      var sel = game.selOp === u.id;
      if (u.path.length) {
        ctx.strokeStyle = sel ? (u.run ? 'rgba(255,180,84,0.9)' : 'rgba(79,209,255,0.9)') : (u.run ? 'rgba(255,180,84,0.35)' : 'rgba(79,209,255,0.35)');
        ctx.lineWidth = sel ? 2 : 1.2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(u.x * S, u.y * S);
        u.path.forEach(function (pp) { ctx.lineTo(pp.x * S, pp.y * S); });
        ctx.stroke();
        ctx.setLineDash([]);
        var last = u.path[u.path.length - 1];
        ctx.fillStyle = sel ? '#4fd1ff' : 'rgba(79,209,255,0.5)';
        ctx.beginPath();
        ctx.arc(last.x * S, last.y * S, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
      if (u.orders.flash) {
        var f = u.orders.flash;
        ctx.strokeStyle = 'rgba(255,235,130,0.8)';
        ctx.setLineDash([2, 3]);
        ctx.lineWidth = 1.2;
        var ox = u.path.length ? u.path[u.path.length - 1] : u;
        ctx.beginPath();
        ctx.moveTo(ox.x * S, ox.y * S);
        ctx.lineTo(f.x * S, f.y * S);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = '#ffeb82';
        ctx.beginPath();
        ctx.arc(f.x * S, f.y * S, 6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#ffeb82';
        ctx.font = '600 9px ui-monospace, monospace';
        ctx.fillText('FLASH', f.x * S + 8, f.y * S + 3);
      }
      if (u.orders.wall) {
        var wc = u.orders.wall;
        ctx.fillStyle = '#ff7043';
        ctx.beginPath();
        ctx.arc(wc.x * S, wc.y * S, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = '600 9px ui-monospace, monospace';
        ctx.fillText('BREACH', wc.x * S + 7, wc.y * S + 3);
      }
    });
    drawToolHint(game);
  }

  function drawToolHint(game) {
    if (!game.tool) return;
    ctx.fillStyle = 'rgba(255,235,130,0.9)';
    ctx.font = '600 13px ui-monospace, monospace';
    ctx.fillText(game.tool === 'flash' ? 'CLICK FLASHBANG TARGET (ESC to cancel)' : 'CLICK A DRYWALL / BRICK WALL TO BREACH (ESC to cancel)', 12, 22);
  }

  // Commander Mode: authored routes with numbered waypoints, action tags,
  // hold-for-orders markers. During execution, draws each operator's
  // remaining waypoints and holding badges.
  function drawCmd(st, game) {
    var planning = st.cmd.phase === 'planning';
    var draft = game.cmdDraft || {};
    st.units.forEach(function (u) {
      if (u.side !== 'op' || u.dead) return;
      var sel = game.selOp === u.id;
      var pl, startIdx;
      if (planning) { pl = draft[u.id]; startIdx = 0; }
      else {
        pl = st.cmd.plans[u.id];
        var pr = st.cmd.prog[u.id];
        startIdx = pr ? pr.i : 0;
      }
      if (!pl || !pl.waypoints || startIdx >= pl.waypoints.length) return;
      var a = sel ? 0.95 : 0.3;
      // legs
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = sel ? 2 : 1.2;
      var prev = { x: u.x, y: u.y };
      for (var i = startIdx; i < pl.waypoints.length; i++) {
        var wp = pl.waypoints[i];
        ctx.strokeStyle = (wp.run ? 'rgba(255,180,84,' : 'rgba(79,209,255,') + (a * 0.8) + ')';
        ctx.beginPath();
        ctx.moveTo(prev.x * S, prev.y * S);
        if (planning && wp._path) wp._path.forEach(function (pp) { ctx.lineTo(pp.x * S, pp.y * S); });
        else ctx.lineTo(wp.x * S, wp.y * S);
        ctx.stroke();
        prev = wp;
      }
      ctx.setLineDash([]);
      // waypoint markers + tags
      for (i = startIdx; i < pl.waypoints.length; i++) {
        var wp2 = pl.waypoints[i];
        var px = wp2.x * S, py = wp2.y * S;
        var hold = wp2.tag === 'hold-for-orders';
        if (sel && wp2.action === 'flash') {
          ctx.strokeStyle = 'rgba(255,235,130,0.75)';
          ctx.setLineDash([2, 3]);
          ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(wp2.tx * S, wp2.ty * S); ctx.stroke();
          ctx.setLineDash([]);
          ctx.strokeStyle = '#ffeb82';
          ctx.beginPath(); ctx.arc(wp2.tx * S, wp2.ty * S, 6, 0, Math.PI * 2); ctx.stroke();
        }
        if (sel && wp2.action === 'wallcharge') {
          ctx.fillStyle = 'rgba(255,112,67,' + a + ')';
          ctx.beginPath(); ctx.arc(wp2.wx * S, wp2.wy * S, 5, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = hold ? 'rgba(255,180,84,' + a + ')' : 'rgba(79,209,255,' + a + ')';
        ctx.beginPath(); ctx.arc(px, py, 7, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#06121f';
        ctx.font = '700 9px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(String(i + 1), px, py + 3);
        if (sel) {
          var tags = [];
          if (wp2.action === 'breach') tags.push(wp2.method.toUpperCase() + ' DOOR');
          if (wp2.action === 'flash') tags.push('FLASH');
          if (wp2.action === 'wallcharge') tags.push('WALL CHARGE');
          if (wp2.wait) tags.push('WAIT ' + wp2.wait + 's');
          if (hold) tags.push('⏸ HOLD FOR ORDERS');
          if (tags.length) {
            ctx.fillStyle = hold ? 'rgba(255,180,84,0.95)' : 'rgba(79,209,255,0.9)';
            ctx.font = '600 9px ui-monospace, monospace';
            ctx.fillText(tags.join(' · '), px, py - 11);
          }
        }
        ctx.textAlign = 'left';
      }
      // holding badge during execution
      if (!planning) {
        var pr2 = st.cmd.prog[u.id];
        if (pr2 && pr2.stage === 'hold') {
          ctx.fillStyle = '#ffb454';
          ctx.font = '700 10px ui-monospace, monospace';
          ctx.textAlign = 'center';
          ctx.fillText('⏸ AWAITING ORDERS', u.x * S, (u.y - 0.8) * S);
          ctx.textAlign = 'left';
        }
      }
    });
    drawToolHint(game);
  }

  function drawFx(st) {
    // tracers
    st.shots.forEach(function (s) {
      var a = s.ttl / 3;
      ctx.strokeStyle = s.side === 'op' ? 'rgba(150,230,255,' + (0.7 * a) + ')' : 'rgba(255,150,120,' + (0.7 * a) + ')';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(s.x1 * S, s.y1 * S);
      ctx.lineTo(s.x2 * S, s.y2 * S);
      ctx.stroke();
    });
    // noise rings
    st.noiseFx.forEach(function (n) {
      var t = 1 - n.ttl / n.max;
      var r = (0.5 + t * (n.level / 28)) * S;
      ctx.strokeStyle = 'rgba(255,220,120,' + (0.35 * (1 - t)) + ')';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(n.x * S, n.y * S, r, 0, Math.PI * 2);
      ctx.stroke();
    });
    // explosions / flashes
    st.boomFx.forEach(function (b) {
      var t = 1 - b.ttl / b.max;
      var r = (b.flash ? 7 : 4.5) * t * S;
      ctx.fillStyle = b.flash ? 'rgba(255,250,220,' + (0.55 * (1 - t)) + ')' : 'rgba(255,150,70,' + (0.5 * (1 - t)) + ')';
      ctx.beginPath();
      ctx.arc(b.x * S, b.y * S, Math.max(2, r), 0, Math.PI * 2);
      ctx.fill();
    });
    // grenade flights
    st.flights.forEach(function (f) {
      var t = 1 - f.t / f.max;
      var x = f.x0 + (f.x1 - f.x0) * t, y = f.y0 + (f.y1 - f.y0) * t;
      ctx.fillStyle = '#ffeb82';
      ctx.beginPath();
      ctx.arc(x * S, y * S, 3, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function drawGhosts(st) {
    // last-known enemy positions with growing uncertainty
    Object.keys(st.intel).forEach(function (id) {
      var e = Sim.byId(st, +id);
      if (!e || e.dead) return;
      if (Sim.visibleByOps(st, e)) return;
      var g = st.intel[id];
      var age = st.tick - g.tick;
      if (age > 900) return;
      var r = Math.min(5, 0.6 + age * 0.006) * S;
      var a = Math.max(0.12, 0.5 - age / 1800);
      ctx.strokeStyle = 'rgba(255,90,100,' + a + ')';
      ctx.setLineDash([3, 4]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(g.x * S, g.y * S, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255,90,100,' + a + ')';
      ctx.font = '700 12px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('?', g.x * S, g.y * S + 4);
      ctx.textAlign = 'left';
    });
    // audio pings
    st.pings.forEach(function (p) {
      var age = st.tick - p.tick;
      var a = Math.max(0, 0.6 - age / 60);
      ctx.strokeStyle = 'rgba(255,220,120,' + a + ')';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(p.x * S, p.y * S, 6 + age * 0.15, 0, Math.PI * 2);
      ctx.stroke();
    });
  }

  function drawFog(st) {
    fogCtx.globalCompositeOperation = 'source-over';
    fogCtx.clearRect(0, 0, fogCanvas.width, fogCanvas.height);
    fogCtx.fillStyle = 'rgba(4,8,18,0.72)';
    fogCtx.fillRect(0, 0, fogCanvas.width, fogCanvas.height);
    fogCtx.globalCompositeOperation = 'destination-out';
    var blockers = Sim.sightBlockers(st);
    st.units.forEach(function (u) {
      if (u.side !== 'op' || u.dead) return;
      var rays = 90;
      fogCtx.beginPath();
      for (var i = 0; i <= rays; i++) {
        var ang = (i / rays) * Math.PI * 2;
        var dx = Math.cos(ang), dy = Math.sin(ang);
        var hit = GEOM.rayHit(u.x, u.y, dx, dy, Sim.OP_VISION, blockers);
        var d = hit ? Math.min(hit.d + 0.15, Sim.OP_VISION) : Sim.OP_VISION;
        var px = (u.x + dx * d) * S, py = (u.y + dy * d) * S;
        if (i === 0) fogCtx.moveTo(px, py);
        else fogCtx.lineTo(px, py);
      }
      fogCtx.closePath();
      fogCtx.fill();
    });
    ctx.drawImage(fogCanvas, 0, 0);
  }

  function draw(st, game) {
    drawMap(st);
    // hostages & enemies only when visible
    st.units.forEach(function (u) {
      if (u.side === 'op') return;
      if (u.side === 'hostage' && u.extracted) return;
      var vis = Sim.visibleByOps(st, u);
      if (u.side === 'hostage' && u.securedBy) vis = true;
      if (vis) drawUnit(st, u, false);
    });
    st.units.forEach(function (u) {
      if (u.side === 'op') drawUnit(st, u, game.selOp === u.id);
    });
    drawFx(st);
    drawFog(st);
    drawGhosts(st);
    if (st.cmd) drawCmd(st, game);
    else if (!game.executing) drawPlans(st, game);
  }

  return { init: init, draw: draw, toWorld: toWorld, S: S };
})();
