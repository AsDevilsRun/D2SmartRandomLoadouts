const { load, waitIdle } = require("./harness");
const assert = require("assert");
const { IDBFactory } = require("fake-indexeddb");
// Parity: with no team exotic (the chance missed), a fireteam.html roll is exactly a build.html roll. Both pages get the
// same inventory, subclass and random numbers (Math.random seeded just before the roll), so any rolling logic added to
// fireteam.html, or any difference in rules or data between the pages, makes the builds differ.
// fireteam.html rolls through its real team path: a plan message from the room, then rollForPlan.

// The harness has no subclasses: one Arc subclass with a few plugs per slot, and the harness armor equipped.
const SUB = `(() => {
  log = () => {};
  const P = (h, n, c, k) => { state.plugDefs[h] = { n, c, k: k || 0 }; return h; };
  const supers = [P(501, "Thundercrash", "titan.arc.supers"), P(511, "Fists of Havoc", "titan.arc.supers")];
  const gren = [P(502, "Pulse Grenade", "shared.arc.grenades"), P(512, "Storm Grenade", "shared.arc.grenades"), P(522, "Flashbang Grenade", "shared.arc.grenades")];
  const asp = [P(503, "Juggernaut", "titan.arc.aspects", 2), P(513, "Knockout", "titan.arc.aspects", 2), P(523, "Touch of Thunder", "titan.arc.aspects", 2)];
  const frag = [P(504, "Spark of Shock", "shared.arc.fragments"), P(514, "Spark of Ions", "shared.arc.fragments"), P(524, "Spark of Magnitude", "shared.arc.fragments"), P(534, "Spark of Resistance", "shared.arc.fragments"), P(544, "Spark of Feedback", "shared.arc.fragments")];
  const s = { id: "S1", hash: 7000, owner: selectedChar(), equipped: true, def: { name: "Striker", itemType: ITEMTYPE_SUBCLASS, bucket: BUCKET.SUBCLASS, icon: "" } };
  state.items.push(s);
  const opts = { 0: supers, 1: gren, 2: asp, 3: asp, 4: frag, 5: frag, 6: frag, 7: frag };
  const info = { s, element: 2, def: { e: [] }, cur: [501, 502, 503, 513, 504, 514, 0, 0],
    groups: { supers: [0], abilities: [1], aspects: [2, 3], fragments: [4, 5, 6, 7] }, choices: idx => opts[idx] || [], avail: {} };
  getSubclassInfo = async () => [info];
})()`;

// Every Math.random call after this comes from the same seeded sequence (mulberry32).
const seed = n => `(() => { let a = ${n} >>> 0; Math.random = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })()`;

const BUILD = `JSON.stringify({
  sub: state.roll.subclass && [state.roll.subclass.info.s.def.name, state.roll.subclass.abilities.map(a => a.hash), state.roll.subclass.aspects, state.roll.subclass.fragments],
  weapons: (state.roll.weapons || []).map(i => i.id || i.def.name),
  armor: (state.roll.armor || []).map(i => i.id),
  mods: (state.roll.mods || []).map(p => [p.item.id, p.placed.map(x => x.hash)]),
  artifact: state.roll.artifact && [state.roll.artifact.art.name, state.roll.artifact.perks.map(p => p.hash)],
})`;

const fakeWS = class { constructor() { this.readyState = 1; this.sent = []; } send(s) { this.sent.push(JSON.parse(s)); } close() {} };

(async () => {
  const b = await load("build.html", { idb: new IDBFactory() });
  const f = await load("fireteam.html", { idb: new IDBFactory() });
  for (const h of [b, f]) h.ev(SUB);
  // fireteam.html: in a room of one, with no server traffic.
  f.ev(`TEAM.you = "1"; TEAM.ws = new (${fakeWS.toString()})(); TEAM.members = [{ id: "1", name: "Tester", summary: { owned: [] } }]`);
  assert.equal(b.ev(`JSON.stringify(state.rules)`), f.ev(`JSON.stringify(state.rules)`), "both pages start with the same rules");

  const rollBuild = async n => { b.ev(seed(n)); await b.ev(`doRoll({ subclass: true, weapons: true, armor: true })`); return b.ev(BUILD); };
  const rollTeam = async n => {
    f.ev(seed(n));
    await f.ev(`rollForPlan({ roll: ${n}, by: "1", plan: { hit: false, chance: 0, exotic: null, holder: null, parts: {} } })`);
    await waitIdle(f.w);
    return f.ev(BUILD);
  };
  let differ = 0;
  for (let n = 1; n <= 40; n++) {
    const x = await rollBuild(n), y = await rollTeam(n);
    if (x !== y) { differ++; if (differ <= 3) console.log(`seed ${n}:\n  build.html    ${x}\n  fireteam.html ${y}`); }
  }
  assert.equal(differ, 0, `${differ} of 40 seeded full rolls differ between build.html and fireteam.html`);
  // The rolls aren't all the same build (so the comparison means something).
  const seen = new Set();
  for (let n = 1; n <= 10; n++) seen.add(await rollBuild(n * 7));
  assert.ok(seen.size > 3, "different seeds give different builds");
  console.log("PASS 40 seeded full rolls are identical on build.html and fireteam.html (team chance missed)");

  // Partial rolls from the same build: rerolling weapons, subclass and armor give the same results on both pages.
  for (const [what, args] of [["weapons", "{ weapons: true }"], ["subclass", "{ subclass: true }"], ["armor", "{ armor: \"only\" }"]]) {
    for (let n = 1; n <= 10; n++) {
      await rollBuild(100 + n); await rollTeam(100 + n);
      b.ev(seed(200 + n)); await b.ev(`doRoll(${args})`);
      f.ev(seed(200 + n)); await f.ev(`doRoll(${args})`);
      assert.equal(b.ev(BUILD), f.ev(BUILD), `rerolling ${what} differs (seed ${200 + n})`);
    }
  }
  console.log("PASS rerolling weapons, subclass or armor is identical on both pages");
  console.log("OK");
  process.exit(0);
})().catch(e => { console.log("FAIL", e.message); process.exit(1); });
