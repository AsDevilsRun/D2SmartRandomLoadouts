const { load, waitIdle } = require("./harness");
const assert = require("assert");
// fireteam.html: joining the room, the summary of team exotics owned, the team plan (chance, holder, Same / Weapon / Same or
// weapon with Max copies), and rolling to fit a plan, against a fake fireteam server.

const sockets = [];
class FakeWS {
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
  send(s) { this.sent.push(JSON.parse(s)); }
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
  recv(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
  last(t) { return [...this.sent].reverse().find(m => m.t === t); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, what, ms = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(25); }
  throw new Error("timed out waiting for " + what);
}

const party = [{ id: "1", name: "Tester" }, { id: "2", name: "Kestrel" }, { id: "3", name: "Wren" }];
const joins = [];
const fetchHook = async (url, init) => {
  if (!url.startsWith("https://ft.test/join")) return null;
  joins.push(init);
  return { ok: true, status: 200, json: async () => ({ ticket: "T.1", room: "R", id: "1", name: "Tester", party }) };
};

// Team exotics and legendaries for the tests (the harness inventory has none).
const setup = `(() => {
  const W = (h, name, bucket, ammo, dmg, tier, typeName) => { state.defs[h] = { name, icon: "", itemType: 3, tier, bucket, ammo, classType: 3, typeName, dmg, coll: 1, breaker: 0, set: 0 }; };
  const own = (id, h) => state.items.push({ id, hash: h, def: state.defs[h], owner: "vault", equipped: false, power: 10, dmg: state.defs[h].dmg, energyCap: 0 });
  W(9101, "Rat King", BUCKET.KINETIC, 1, 1, 6, "Sidearm");
  W(9102, "Gjallarhorn", BUCKET.POWER, 3, 3, 6, "Rocket Launcher");
  W(9103, "Ergo Sum", BUCKET.POWER, 3, 2, 6, "Sword");
  W(9104, "Hierarchy of Needs", BUCKET.ENERGY, 2, 3, 6, "Combat Bow");
  W(9105, "Heirloom", BUCKET.ENERGY, 1, 7, 5, "Combat Bow");
  W(9106, "Le Fleuve", BUCKET.ENERGY, 1, 2, 5, "Combat Bow");
  own("gj", 9102); own("ergo", 9103); own("hb", 9105); own("bow", 9106);
  state.plugDefs[8801] = { n: "Wolfpack Rounds" };
  state.socketData = state.socketData || { sockets: {} };
  state.socketData.sockets.ergo = { sockets: [{ plugHash: 8801 }] };
  state.champs = null;
  // The harness has no subclasses: the subclass, armor and balancing steps of a full roll are stubbed; weapons roll for real.
  pickSubclassAndExotic = async () => ({ info: null, exotic: "Exotic Helm" });
  rollSubclass = async () => null;
  ensureAbilityBalance = async () => {};
  ensureWeaponBalance = async () => {};
  rollArmor = async () => state.roll.armor;
  state.rules.mods = false; state.rules.artifact = false;
})()`;

(async () => {
  const h = await load("fireteam.html", { ls: { d2f_server: "https://ft.test" }, fetchHook, WebSocket: FakeWS });
  h.ev(`window.LOGS = []; log = m => LOGS.push(m)`);

  // Joins with the Bungie token, then opens the room with the ticket.
  const ws = await until(() => sockets[0], "the room connection");
  assert.equal(joins[0].headers.Authorization, "Bearer t");
  assert.equal(ws.url, "wss://ft.test/room?ticket=T.1");
  await h.ev(`ensureChampData()`);
  h.ev(setup);
  ws.open();
  const summary = (await until(() => ws.last("summary"), "the summary")).summary;
  assert.deepEqual(summary.owned.sort(), ["Ergo Sum", "Gjallarhorn"], "owned team exotics; Rat King isn't owned");
  // Ergo Sum counts only with Wolfpack Rounds plugged.
  h.ev(`state.socketData.sockets.ergo = { sockets: [] }`);
  assert.deepEqual(JSON.parse(await h.ev(`teamSummary().then(s => JSON.stringify(s.owned))`)), ["Gjallarhorn"]);
  h.ev(`state.socketData.sockets.ergo = { sockets: [{ plugHash: 8801 }] }`);
  console.log("PASS joins the room and sends the team exotics owned (Ergo Sum only with Wolfpack Rounds)");

  // The room: members on the page, party members not on the page are listed as ignored; Roll team is enabled.
  const members = [{ id: "1", name: "Tester", summary: { owned: ["Gjallarhorn", "Ergo Sum"] } }, { id: "2", name: "Kestrel", summary: { owned: ["Rat King"] } }];
  ws.recv({ t: "state", you: "1", members, chance: 5, plan: null, results: {} });
  const doc = h.w.document;
  assert.match(doc.getElementById("teamStatus").textContent, /Connected · 2 on this page/);
  assert.match(doc.getElementById("teamMembers").textContent, /Tester \(you\).*Kestrel.*Wren.*Not on the page · ignored/);
  assert.equal(doc.getElementById("teamChance").value, "5");
  assert.equal(doc.getElementById("btnRollTeam").disabled, false);
  ws.recv({ t: "chance", value: 20, by: "2" });
  assert.equal(doc.getElementById("teamChance").value, "20");
  doc.getElementById("teamChance").value = "250";
  doc.getElementById("teamChance").onchange();
  assert.deepEqual(ws.last("chance"), { t: "chance", value: 100 }, "chance is kept within 0–100");
  console.log("PASS room panel, shared chance");

  // Plans. Chance 0: never a team exotic. Chance 100: always one someone owns, given to an owner.
  const plans = (chance, mem, n = 300) => JSON.parse(h.ev(`(() => { TEAM.chance = ${chance}; TEAM.members = ${JSON.stringify(mem)};
    return JSON.stringify(Array.from({ length: ${n} }, () => makePlan())); })()`));
  assert.ok(plans(0, members).every(p => !p.hit && !p.exotic && !Object.keys(p.parts).length));
  const hits = plans(100, members);
  const seen = new Set(hits.map(p => p.exotic));
  assert.deepEqual([...seen].sort(), ["Ergo Sum", "Gjallarhorn", "Rat King"], "only exotics someone owns");
  for (const p of hits) {
    const holder = members.find(m => m.id === p.holder);
    assert.ok(holder.summary.owned.includes(p.exotic), "the holder owns it");
    assert.deepEqual(p.parts[p.holder], { kind: "exotic", name: p.exotic });
    const other = p.parts[p.holder === "1" ? "2" : "1"];
    if (p.exotic === "Rat King") assert.deepEqual(other, { kind: "exotic", name: "Rat King" }, "Same: everyone");
    if (p.exotic === "Gjallarhorn") assert.deepEqual(other, { kind: "weapon", type: "Rocket Launcher", names: [], word: "rocket launcher" });
    if (p.exotic === "Ergo Sum") assert.deepEqual(other, { kind: "weapon", type: "Sword", names: [], word: "sword" }, "others get a legendary sword, never Ergo Sum");
  }
  assert.ok(plans(100, members.map(m => ({ ...m, summary: { owned: [] } }))).every(p => p.hit && !p.exotic && p.note), "nobody owns one: a normal roll");
  // Hierarchy of Needs: at most 3 in a team of 6 owners; the rest get a legendary crossbow.
  const six = Array.from({ length: 6 }, (_, k) => ({ id: String(k + 1), name: "P" + k, summary: { owned: ["Hierarchy of Needs"] } }));
  for (const p of plans(100, six, 100)) {
    const parts = Object.values(p.parts);
    assert.equal(parts.length, 6);
    assert.equal(parts.filter(x => x.kind === "exotic").length, 3);
    assert.ok(parts.filter(x => x.kind === "weapon").every(x => x.word === "crossbow" && x.names.includes("Heirloom")));
  }
  // Who gets the 2 extra copies is random among the owners.
  const extra = {};
  for (const p of plans(100, six, 600)) for (const [id, x] of Object.entries(p.parts)) if (x.kind === "exotic" && id !== p.holder) extra[id] = (extra[id] || 0) + 1;
  assert.equal(Object.keys(extra).length, 6);
  console.log("PASS team plans: chance, holder owns it, Same / Weapon / Same or weapon, at most 3 Hierarchy");

  // Rolling for a plan. Gjallarhorn went to Kestrel: this player gets a legendary rocket launcher, and still an exotic elsewhere.
  h.ev(`TEAM.members = ${JSON.stringify(members)}; state.rules.guaranteedExoticWeapon = true; state.rules.noDoubleSpecial = false; state.rules.mono = false`);
  const roll = async (plan, n) => {
    ws.sent.length = 0;
    ws.recv({ t: "plan", roll: n, by: "2", plan });
    await sleep(60); await waitIdle(h.w);
    return (await until(() => ws.last("result"), "the result")).build;
  };
  let b = await roll({ hit: true, chance: 5, exotic: "Gjallarhorn", holder: "2", parts: { "1": { kind: "weapon", type: "Rocket Launcher", names: [], word: "rocket launcher" }, "2": { kind: "exotic", name: "Gjallarhorn" } } }, 1);
  const power = b.weapons.find(w => w.slot === "Power"); if (process.env.DBG) console.log(JSON.stringify(b), h.ev("LOGS.slice(-15).join(\"\\n\")"));
  assert.deepEqual([power.name, power.exotic, power.fit], ["Arc Rocket", false, true], "a legendary rocket launcher, marked as the team fit");
  assert.ok(b.weapons.some(w => w.exotic), "the exotic moves to another slot");
  assert.equal(b.status, "Rolled, not equipped");
  assert.match(doc.getElementById("teamBannerTitle").textContent, /Team exotic: Gjallarhorn/);
  assert.match(doc.getElementById("teamBannerText").textContent, /went to Kestrel; everyone else gets a legendary rocket launcher/);
  console.log("PASS a Gjallarhorn plan gives this player a legendary rocket launcher, exotic elsewhere");

  // Or weapon rows (Celestial Nighthawk: Still Hunt on any subclass) can't take the loose path when the team's weapon needs the
  // same slot: the team need would drop Still Hunt, leaving Nighthawk with neither Golden Gun nor Still Hunt.
  const orFit = JSON.parse(h.ev(`(() => {
    state.defs[9107] = { name: "Still Hunt", icon: "", itemType: 3, tier: 6, bucket: BUCKET.POWER, ammo: 3, classType: 3, typeName: "Sniper Rifle", dmg: 3, coll: 1, breaker: 0, set: 0 };
    state.items.push({ id: "sh", hash: 9107, def: state.defs[9107], owner: "vault", equipped: false, power: 10, dmg: 3, energyCap: 0 });
    const nh = () => ({ orWeapon: true, weaponTypes: [], weapons: ["Still Hunt"] });
    const bow = { orWeapon: true, weaponTypes: ["Combat Bow"], weapons: [] };
    const out = { team: orWeaponReady(nh()), teamBow: orWeaponReady(bow), sameNeed: state.team.need === teamNeed() };
    const team = state.team; state.team = null; out.solo = orWeaponReady(nh()); state.team = team;
    state.items.splice(state.items.findIndex(i => i.id === "sh"), 1);
    return JSON.stringify(out);
  })()`));
  assert.deepEqual(orFit, { team: false, teamBow: true, sameNeed: true, solo: true });
  console.log("PASS an Or weapon in the team weapon's slot can't excuse the subclass rules");

  // Rat King, not owned: pulled from Collections, overriding the other exotics.
  for (let k = 0; k < 5; k++) {
    b = await roll({ hit: true, chance: 5, exotic: "Rat King", holder: "2", parts: { "1": { kind: "exotic", name: "Rat King" }, "2": { kind: "exotic", name: "Rat King" } } }, 2 + k);
    const kin = b.weapons.find(w => w.slot === "Kinetic");
    assert.deepEqual([kin.name, kin.pull, kin.fit], ["Rat King", true, true]);
    assert.equal(b.weapons.filter(w => w.exotic).length, 1);
  }
  console.log("PASS a Rat King plan pulls an unowned Rat King from Collections");

  // Hierarchy's crossbow part: a legendary from the crossbow list, never another Combat Bow.
  for (let k = 0; k < 10; k++) {
    b = await roll({ hit: true, chance: 5, exotic: "Hierarchy of Needs", holder: "2", parts: { "1": { kind: "weapon", type: "Combat Bow", names: ["Opaque Hourglass", "A Good Shout", "Submersion", "Heirloom"], word: "crossbow" } } }, 10 + k);
    assert.equal(b.weapons.find(w => w.slot === "Energy").name, "Heirloom");
  }
  console.log("PASS a Hierarchy plan gives a legendary crossbow, not a bow");

  // Ergo Sum for this player: only the copy with Wolfpack Rounds counts.
  b = await roll({ hit: true, chance: 5, exotic: "Ergo Sum", holder: "1", parts: { "1": { kind: "exotic", name: "Ergo Sum" } } }, 30);
  assert.deepEqual(b.weapons.find(w => w.slot === "Power").name, "Ergo Sum");
  // Ergo Sum went to a teammate: this player gets a legendary sword, never Ergo Sum, though they own a Wolfpack copy.
  for (let k = 0; k < 20; k++) {
    b = await roll({ hit: true, chance: 5, exotic: "Ergo Sum", holder: "2", parts: { "1": { kind: "weapon", type: "Sword", names: [], word: "sword" } } }, 40 + k);
    const pw = b.weapons.find(w => w.slot === "Power");
    assert.deepEqual([pw.name, pw.fit], ["Solar Sword", true]);
  }
  assert.match(doc.getElementById("teamBannerText").textContent, /went to Kestrel; everyone else gets a legendary sword\./);
  // A normal roll: no team need, nothing marked.
  b = await roll({ hit: false, chance: 5, exotic: null, holder: null, parts: {} }, 131);
  assert.ok(b.weapons.every(w => !w.fit));
  assert.match(doc.getElementById("teamBannerText").textContent, /chance missed/);
  // The team need stays for rerolls of this build until the next team roll.
  await roll({ hit: true, chance: 5, exotic: "Gjallarhorn", holder: "2", parts: { "1": { kind: "weapon", type: "Rocket Launcher", names: [], word: "rocket launcher" } } }, 132);
  for (let k = 0; k < 5; k++) {
    doc.getElementById("btnRollWeapons").click();
    await sleep(60); await waitIdle(h.w);
    assert.equal(h.ev(`state.roll.weapons.find(i => i.def.bucket === BUCKET.POWER).def.name`), "Arc Rocket");
  }
  console.log("PASS Ergo Sum: its holder needs the perk; teammates get a legendary sword, never Ergo Sum; normal rolls; rerolls keep the team fit");

  // Divinity: the plan gives everyone else a preference, not a need; their rolls favor linear fusion rifles and sniper rifles.
  const div = plans(100, [{ id: "1", name: "Tester", summary: { owned: [] } }, { id: "2", name: "Kestrel", summary: { owned: ["Divinity"] } }], 20);
  for (const p of div) {
    assert.equal(p.exotic, "Divinity");
    assert.deepEqual(p.parts["1"], { kind: "prefer", types: ["Sniper Rifle", "Linear Fusion Rifle"], boost: 4, word: "sniper rifle or linear fusion rifle" });
  }
  h.ev(`TEAM.members = ${JSON.stringify(members)}`);
  const lfr = async (plan, base) => { let n = 0; for (let k = 0; k < 60; k++) { const r = await roll(plan, base + k); if (r.weapons.some(w => w.type === "Linear Fusion Rifle")) n++; } return n; };
  const pref = await lfr({ hit: true, chance: 5, exotic: "Divinity", holder: "2", parts: { "1": div[0].parts["1"] } }, 300);
  const none = await lfr({ hit: false, chance: 5, exotic: null, holder: null, parts: {} }, 400);
  assert.ok(pref > none * 1.5 && pref < 60, `Divinity: linear fusion rifle in ${pref} of 60 rolls with the preference, ${none} without`);
  assert.match(doc.getElementById("teamBannerText").textContent, /chance missed/);
  console.log(`PASS Divinity makes teammates' precision weapons more likely (LFR ${pref}/60 against ${none}/60), not required`);

  // Equip reports Equipped to the room.
  ws.sent.length = 0;
  doc.getElementById("btnEquip").click();
  await sleep(60); await waitIdle(h.w);
  assert.equal((await until(() => ws.last("result"), "the equip result")).build.status, "Equipped");
  console.log("PASS equipping tells the room");

  // "Show equipped" clears the rolled weapons: the section shows the equipped ones, and the room gets the new build (sent only when
  // the card changes, so roll until a weapon name differs from the equipped ones).
  await roll({ hit: false, chance: 5, exotic: null, holder: null, parts: {} }, 500);
  const showEq = doc.getElementById("btnEquippedWeapons");
  for (let k = 0; k < 20 && h.ev(`(() => { const eq = new Set(state.items.filter(i => i.owner === selectedChar() && i.equipped).map(i => i.def.name)); return state.roll.weapons.every(i => eq.has(i.def.name)); })()`); k++) await roll({ hit: false, chance: 5, exotic: null, holder: null, parts: {} }, 501 + k);
  assert.equal(showEq.disabled, false);
  ws.sent.length = 0;
  showEq.click();
  await sleep(60); await waitIdle(h.w);
  assert.equal(h.ev(`isFromEquipped("weapons") && state.roll.weapons.every(i => i.equipped && i.owner === selectedChar())`), true);
  const eqNames = JSON.parse(h.ev(`JSON.stringify(state.roll.weapons.map(i => i.def.name))`));
  assert.deepEqual((await until(() => ws.last("result"), "the result after Show equipped")).build.weapons.map(w => w.name), eqNames);
  assert.equal(showEq.disabled, true, "nothing rolled to clear");
  console.log("PASS Show equipped clears the rolled weapons and tells the room");

  // build.html never sets a team need.
  const bh = await load("build.html");
  assert.equal(bh.ev(`state.team === undefined && teamNeed() === null`), true);
  console.log("OK");
  process.exit(0);
})().catch(e => { console.log("FAIL", e.message); process.exit(1); });
