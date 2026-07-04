// Mission floor plan: "GREENFIELD OFFICE SIEGE" — hand-authored polygon plan.
// Materials: concrete (unbreachable by charge v1), brick (charge only),
// drywall (charge + bullets penetrate), glass (see-through, loud break), bound (world edge)
var MAPDEF = {
  W: 36, H: 22,
  name: 'GREENFIELD OFFICE SIEGE',
  briefing: 'Armed cell holding 2 hostages in the conference room (NE). ' +
    'Estimated hostiles: 6–9. Main entrance is watched. Service door north is locked. ' +
    'Get the hostages to the extraction zone (green, SW). If they realize an assault is underway, ' +
    'an executioner moves on the hostages — watch the timer.',
  walls: [
    // world boundary
    { x1: 0.15, y1: 0.15, x2: 35.85, y2: 0.15, mat: 'bound' },
    { x1: 35.85, y1: 0.15, x2: 35.85, y2: 21.85, mat: 'bound' },
    { x1: 35.85, y1: 21.85, x2: 0.15, y2: 21.85, mat: 'bound' },
    { x1: 0.15, y1: 21.85, x2: 0.15, y2: 0.15, mat: 'bound' },
    // building exterior (concrete)
    { x1: 2, y1: 2, x2: 16.4, y2: 2, mat: 'concrete' },
    { x1: 17.6, y1: 2, x2: 34, y2: 2, mat: 'concrete' },
    { x1: 2, y1: 20, x2: 16.2, y2: 20, mat: 'concrete' },
    { x1: 19.8, y1: 20, x2: 34, y2: 20, mat: 'concrete' },
    { x1: 2, y1: 2, x2: 2, y2: 20, mat: 'concrete' },
    { x1: 34, y1: 2, x2: 34, y2: 20, mat: 'concrete' },
    // north rooms dividers
    { x1: 12, y1: 2, x2: 12, y2: 10, mat: 'drywall' },
    { x1: 22, y1: 2, x2: 22, y2: 10, mat: 'brick' },
    // corridor north wall (y=10)
    { x1: 2, y1: 10, x2: 6.4, y2: 10, mat: 'drywall' },
    { x1: 7.6, y1: 10, x2: 15.4, y2: 10, mat: 'drywall' },
    { x1: 16.6, y1: 10, x2: 22, y2: 10, mat: 'drywall' },
    { x1: 22, y1: 10, x2: 27.4, y2: 10, mat: 'brick' },
    { x1: 28.6, y1: 10, x2: 34, y2: 10, mat: 'brick' },
    // corridor south wall (y=13), lobby opening 14..20
    { x1: 2, y1: 13, x2: 5.4, y2: 13, mat: 'drywall' },
    { x1: 6.6, y1: 13, x2: 14, y2: 13, mat: 'drywall' },
    { x1: 20, y1: 13, x2: 28.4, y2: 13, mat: 'drywall' },
    { x1: 29.6, y1: 13, x2: 34, y2: 13, mat: 'drywall' },
    // south rooms dividers
    { x1: 10, y1: 13, x2: 10, y2: 20, mat: 'drywall' },
    { x1: 24, y1: 13, x2: 24, y2: 15.4, mat: 'drywall' },
    { x1: 24, y1: 16.6, x2: 24, y2: 20, mat: 'drywall' }
  ],
  doors: [
    { id: 'main', label: 'MAIN ENTRANCE', x1: 16.2, y1: 20, x2: 19.8, y2: 20, mat: 'glass', locked: true, state: 'closed' },
    { id: 'serv', label: 'SERVICE DOOR', x1: 16.4, y1: 2, x2: 17.6, y2: 2, mat: 'metal', locked: true, state: 'closed' },
    { id: 'nw', label: 'NW OFFICE DOOR', x1: 6.4, y1: 10, x2: 7.6, y2: 10, mat: 'wood', locked: false, state: 'closed' },
    { id: 'nmid', label: 'OPS ROOM DOOR', x1: 15.4, y1: 10, x2: 16.6, y2: 10, mat: 'wood', locked: false, state: 'closed' },
    { id: 'hst', label: 'CONFERENCE DOOR', x1: 27.4, y1: 10, x2: 28.6, y2: 10, mat: 'wood', locked: true, state: 'closed' },
    { id: 'sw', label: 'STORAGE DOOR', x1: 5.4, y1: 13, x2: 6.6, y2: 13, mat: 'wood', locked: false, state: 'closed' },
    { id: 'se', label: 'BREAK ROOM DOOR', x1: 28.4, y1: 13, x2: 29.6, y2: 13, mat: 'wood', locked: false, state: 'open' },
    { id: 'brk', label: 'LOBBY-BREAK DOOR', x1: 24, y1: 15.4, x2: 24, y2: 16.6, mat: 'wood', locked: false, state: 'closed' }
  ],
  rooms: [
    { name: 'NW OFFICE', x: 2, y: 2, w: 10, h: 8 },
    { name: 'OPS ROOM', x: 12, y: 2, w: 10, h: 8 },
    { name: 'CONFERENCE', x: 22, y: 2, w: 12, h: 8 },
    { name: 'STORAGE', x: 2, y: 13, w: 8, h: 7 },
    { name: 'LOBBY', x: 10, y: 13, w: 14, h: 7 },
    { name: 'BREAK ROOM', x: 24, y: 13, w: 10, h: 7 },
    { name: 'CORRIDOR', x: 2, y: 10, w: 32, h: 3 }
  ],
  hostageRoom: { x: 22, y: 2, w: 12, h: 8 },
  execPoint: { x: 29.8, y: 4.8 },
  extract: { x: 1.0, y: 20.4, w: 10, h: 1.4 },
  defensePoints: [
    { x: 21.2, y: 11.5, lx: 14, ly: 12.5 },
    { x: 13.0, y: 11.6, lx: 17, ly: 13.5 },
    { x: 17.0, y: 15.5, lx: 17.9, ly: 19.5 },
    { x: 26.5, y: 11.8, lx: 20, ly: 11.5 },
    { x: 30.5, y: 8.6, lx: 28, ly: 10 },
    { x: 16.9, y: 4.5, lx: 17, ly: 2.2 }
  ],
  operators: [
    { name: 'REYES', role: 'Pointman', weapon: 'mp5sd', flash: 2, charges: 0, x: 3.5, y: 21.0 },
    { name: 'KOWALSKI', role: 'Breacher', weapon: 'm870', flash: 1, charges: 2, x: 5.0, y: 21.3 },
    { name: 'TANAKA', role: 'Marksman', weapon: 'dmr', flash: 1, charges: 0, x: 6.5, y: 21.3 },
    { name: 'OKAFOR', role: 'Support', weapon: 'm4', flash: 2, charges: 1, x: 8.0, y: 21.0 }
  ],
  enemies: [
    { x: 4.0, y: 11.5, face: 0, role: 'patrol', patrol: [[4, 11.5], [31, 11.5]] },
    { x: 17.2, y: 16.5, face: 1.5708, role: 'guard' },   // lobby, faces main door
    { x: 5.0, y: 5.0, face: 1.5708, role: 'guard' },     // NW office
    { x: 16.8, y: 6.5, face: -1.5708, role: 'guard' },   // ops room, watches service door
    { x: 29.0, y: 17.0, face: 3.1416, role: 'guard' },   // break room
    { x: 24.5, y: 4.5, face: 0, role: 'executor' },      // conference
    { x: 31.0, y: 8.5, face: 3.1416, role: 'guard' }     // conference
  ],
  hostages: [
    { x: 31.5, y: 3.5 },
    { x: 32.2, y: 5.8 }
  ]
};
