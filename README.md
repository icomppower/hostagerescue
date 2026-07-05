# ⬢ BREACH PROTOCOL — Turn-Based Hostage Rescue Simulator

A tactical WEGO hostage-rescue sim in the spirit of Rainbow Six (1998)'s planning screen.
You are the squad commander: information, planning, synchronization — and living with consequences.

Built from the Notion design doc: [Breach Protocol — Design Doc](https://app.notion.com/p/3921f269eaea81bc918ef6951035d189)

**Zero dependencies** — vanilla Canvas + Web Audio. Just open `index.html` in a browser
(or `python3 -m http.server` and browse to it).

## How to play

Each turn you give orders to all 4 operators, then press **EXECUTE** — everyone
(including the enemy) acts simultaneously for 3 seconds of sim time. Repeat.

- **Click** ground — move order (pathfinds). **Shift+click** — add waypoint.
- **Click a door** — choose breach method: quiet open/pick, kick, or charge.
- **F** — throw flashbang (click target). **B** — wall charge on drywall/brick (click wall).
- **R** — walk/run (running is fast but loud). **G** — weapons free / hold fire.
- **1–4 / Tab** — select operator. **X** — clear orders. **Space** — execute turn.

**Mission:** two hostages in the NE conference room, 7 hostiles. Secure hostages by
moving next to them, escort them to the green extraction zone. If the cell realizes an
assault is underway (loud noise, radioed contact, discovered bodies), an **executioner
moves on the hostages and a visible execution timer starts** — your breach speed vs.
that timer is the game.

Suppressed weapons (Reyes' MP5-SD, Tanaka's SR-25) kill quietly; a sentry who is heard
but not silenced will radio the whole cell. Bullets penetrate drywall and doors — stray
rounds can kill hostages (ROE collapse). Friendly fire is fully on.

Deterministic seeded sim — retry the same seed to iterate on your plan, or share seeds
(`?seed=12345` in the URL).

## Implemented (design-doc build order, steps 1–4)

- Deterministic tick sim core (10 ticks/s, WEGO turns = 30 ticks), seeded RNG
- Continuous 2D positions on a polygon floor plan, raycast LOS, fog of war
- Material system: concrete / brick / drywall / glass / metal; wall penetration by stray rounds
- Sound propagation with per-material/door attenuation; noise-vs-speed tradeoffs everywhere
- Enemy AI: Unaware → Suspicious (investigates bearing) → Alerted (defensive plan) → Combat,
  radio contact reports, body discovery, patrols, and the **Crisis executioner + execution timer**
- Intel decay: ghost markers with growing uncertainty, audio pings
- Breaching: quiet open, lockpick, kick (can fail), door charge, **wall charge** (makes new entries),
  glass smash; flashbangs (LOS-dependent stun)
- Hostage securing + escort + extraction; ROE scoring; full debrief with score

## Commander Mode (in progress — spec step 1 of 5)

Toggle with the **MODE** button in the header (or `?mode=commander`). Author every
operator's complete plan up front — waypoints, breach methods, flash/wall-charge
actions, per-waypoint `wait` offsets (the authored timing primitive for go-code
staggers), and `hold-for-orders` tags — then **COMMIT & EXECUTE**. Execution runs
uninterrupted; the only legal input after commit is at a decision point (an operator
holding for orders), and that rule is enforced in the sim core (`Sim.cmdOrder`
rejects everything else), not just hidden in the UI. Plans drive operators through
the same movement/action primitives Tactical Mode uses.

Still to come per the spec's build order: go-code gating (Alpha/Bravo/Charlie
release events), conditional orders (IF contact THEN …), the full trigger set +
decision-point UI polish, and the scoring hook.

## Roadmap (later build-order steps)

- Commander Mode steps 2–5: go-codes, conditional orders, full trigger set, scoring hook
- Replay timeline + shareable run codes (the sim is already deterministic + order-logged-ready)
- Operator persistence: wounds, trauma, permadeath campaign roster, memorial wall
- Campaign layer: incident generation, org management, nemesis adaptation, daily seed
- More archetypes (Fanatic/Hired Gun/Leader/Nervous), radio check-in bluffing, drones/snake cams
