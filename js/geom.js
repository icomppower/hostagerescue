// Geometry helpers — segments, raycasts, LOS
var GEOM = (function () {
  function dist(x1, y1, x2, y2) {
    var dx = x2 - x1, dy = y2 - y1;
    return Math.sqrt(dx * dx + dy * dy);
  }
  // Segment AB vs segment CD. Returns t along AB in [0,1] or null.
  function segSeg(ax, ay, bx, by, cx, cy, dx, dy) {
    var r1x = bx - ax, r1y = by - ay, r2x = dx - cx, r2y = dy - cy;
    var den = r1x * r2y - r1y * r2x;
    if (Math.abs(den) < 1e-10) return null;
    var t = ((cx - ax) * r2y - (cy - ay) * r2x) / den;
    var u = ((cx - ax) * r1y - (cy - ay) * r1x) / den;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return t;
    return null;
  }
  // Is segment (x1,y1)-(x2,y2) blocked by any segment in segs?
  function segBlocked(x1, y1, x2, y2, segs) {
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      var t = segSeg(x1, y1, x2, y2, s.x1, s.y1, s.x2, s.y2);
      if (t !== null && t > 0.0005 && t < 0.9995) return true;
    }
    return false;
  }
  // Nearest hit distance of ray (origin, unit dir, maxD) against segs. {d, seg} or null.
  function rayHit(ox, oy, dx, dy, maxD, segs) {
    var ex = ox + dx * maxD, ey = oy + dy * maxD;
    var best = null, bestT = 2;
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      var t = segSeg(ox, oy, ex, ey, s.x1, s.y1, s.x2, s.y2);
      if (t !== null && t < bestT) { bestT = t; best = s; }
    }
    if (best) return { d: bestT * maxD, seg: best };
    return null;
  }
  // Closest point on segment to p. Returns {x,y,t,d}
  function closestOnSeg(px, py, s) {
    var vx = s.x2 - s.x1, vy = s.y2 - s.y1;
    var len2 = vx * vx + vy * vy;
    var t = len2 < 1e-12 ? 0 : ((px - s.x1) * vx + (py - s.y1) * vy) / len2;
    t = Math.max(0, Math.min(1, t));
    var x = s.x1 + vx * t, y = s.y1 + vy * t;
    return { x: x, y: y, t: t, d: dist(px, py, x, y) };
  }
  // Perpendicular distance from point to infinite line through ray, plus projection length
  function rayPoint(ox, oy, dx, dy, px, py) {
    var rx = px - ox, ry = py - oy;
    var proj = rx * dx + ry * dy;
    var perp = Math.abs(rx * dy - ry * dx);
    return { proj: proj, perp: perp };
  }
  function normAng(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }
  return {
    dist: dist, segSeg: segSeg, segBlocked: segBlocked, rayHit: rayHit,
    closestOnSeg: closestOnSeg, rayPoint: rayPoint, normAng: normAng
  };
})();
