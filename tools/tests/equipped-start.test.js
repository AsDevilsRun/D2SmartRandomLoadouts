const { load } = require("./harness");
const assert = require("assert");
// Before anything is rolled, each section shows what the selected character has equipped ("(equipped)" after its heading),
// so partial rolls start from it. Rolls replace a section; Equip leaves sections that still show what's equipped alone;
// Refresh and a character switch fill those sections again but never touch a rolled one.
let failed = 0;
async function t(name, fn) {
  try { await fn(); console.log("PASS", name); }
  catch (e) { failed++; console.log("FAIL", name, "\n   ", e.stack.split("\n").slice(0, 3).join("\n    ")); }
}

// In-page setup: equip the test armor on C1, stub an equipped subclass (empty sockets skipped), add a second character C2.
const SETUP = `
  log = () => {};
  const C1 = selectedChar();
  for (const n of ["Helm", "Gaunt", "Chest", "Legs", "Mark"]) { const i = state.items.find(x => x.def.name === n); i.owner = C1; i.equipped = true; }
  state.plugDefs[501] = { n: "Thundercrash", c: "titan.arc.supers" };
  state.plugDefs[502] = { n: "Pulse Grenade", c: "shared.arc.grenades" };
  state.plugDefs[503] = { n: "Juggernaut", c: "titan.arc.aspects", k: 2 };
  state.plugDefs[504] = { n: "Spark of Shock", c: "shared.arc.fragments" };
  state.plugDefs[509] = { n: "Empty Fragment Socket", c: "shared.fragments" };
  const subItem = (cid, id) => { const s = { id, hash: 7000, owner: cid, equipped: true, def: { name: "Striker", itemType: ITEMTYPE_SUBCLASS, bucket: BUCKET.SUBCLASS, icon: "" } }; state.items.push(s); return s; };
  const info = s => ({ s, element: 2, def: { e: [] }, cur: [501, 502, 503, 504, 509],
    groups: { supers: [0], abilities: [1], aspects: [2], fragments: [3, 4] }, choices: () => [], avail: {} });
  const infos = { [C1]: [info(subItem(C1, "S1"))], C2: [info(subItem("C2", "S2"))] };
  getSubclassInfo = async cid => infos[cid] || [];
`;

(async () => {
  await t("index.html: equipped gear fills the boxes; rolls, Equip, Refresh and character switch", async () => {
    const h = await load("index.html");
    const doc = h.w.document;
    const tag = id => { const s = doc.getElementById(id).closest(".card").querySelector(".from-equipped"); return !!s && !s.hidden; };
    // On load: the harness equips only weapons, so only Weapons is filled.
    assert.deepEqual(h.ev(`state.roll.weapons.map(i => i.def.name)`), ["Kinetic Primary", "Arc Primary", "Arc Rocket"]);
    assert.equal(h.ev(`isFromEquipped("weapons")`), true);
    assert.equal(tag("weaponTable"), true);
    assert.equal(doc.querySelectorAll("#weaponTable tr").length, 3);
    assert.equal(h.ev(`$("btnEquip").disabled`), true, "nothing rolled: nothing to equip");

    const r = JSON.parse(await h.ev(`(async () => {
      ${SETUP}
      const out = {};
      await fillFromEquipped(); renderRoll();
      out.armor = state.roll.armor.map(i => i.def.name);
      out.armorFrom = isFromEquipped("armor");
      const sub = state.roll.subclass;
      out.sub = { name: sub.info.s.def.name, abilities: sub.abilities.map(a => [a.idx, a.hash, a.kind]), aspects: sub.aspects, fragments: sub.fragments, element: sub.element };
      out.subTable = $("subclassTable").textContent;
      // Rolling the armor replaces that section only.
      const keepSub = state.roll.subclass, keepW = state.roll.weapons;
      await doRoll({ armor: true });
      out.afterArmor = { armorFrom: isFromEquipped("armor"), subSame: state.roll.subclass === keepSub, wSame: state.roll.weapons === keepW, equip: !$("btnEquip").disabled };
      // Equip: only the rolled armor is moved and equipped; the equipped weapons and subclass are left alone.
      const applied = [];
      applySubclass = async r => { applied.push(r.info.s.def.name); };
      const rolledArmor = state.roll.armor.map(i => i.id);
      await equipRoll();
      out.applied = applied;
      out.rolledArmor = rolledArmor;
      out.weaponIds = keepW.map(i => i.id);
      // After Equip, weapons and subclass still show as equipped; armor is still the roll.
      out.afterEquip = { w: isFromEquipped("weapons"), sub: isFromEquipped("subclass"), armor: isFromEquipped("armor") };
      return JSON.stringify(out);
    })()`));
    assert.deepEqual(r.armor, ["Helm", "Gaunt", "Chest", "Legs", "Mark"]);
    assert.equal(r.armorFrom, true);
    assert.deepEqual(r.sub, { name: "Striker", abilities: [[0, 501, "supers"], [1, 502, "grenades"]], aspects: [503], fragments: [504], element: 2 });
    assert.match(r.subTable, /Thundercrash.*Pulse Grenade.*Juggernaut.*Spark of Shock/);
    assert.deepEqual(r.afterArmor, { armorFrom: false, subSame: true, wSame: true, equip: true });
    assert.deepEqual(r.applied, [], "equipped subclass not reapplied");
    const equipBodies = h.calls.filter(c => /EquipItems/.test(c.url)).flatMap(c => JSON.parse(c.body).itemIds);
    assert.ok(r.rolledArmor.every(id => equipBodies.includes(id)), "rolled armor equipped");
    assert.ok(!r.weaponIds.some(id => equipBodies.includes(id)), "equipped weapons left alone");
    assert.deepEqual(r.afterEquip, { w: true, sub: true, armor: false });

    // Character switch: rolled weapons stay; the equipped ones are replaced by the new character's.
    const s = JSON.parse(await h.ev(`(async () => {
      const out = {};
      state.characters.C2 = { classType: 1, light: 1990, dateLastPlayed: "2025-01-01" };
      populateChars();
      const add = (n, b) => { const src = state.items.find(x => x.def.name === n); const i = { ...src, id: "C2" + n, owner: "C2", equipped: true }; state.items.push(i); return i; };
      const c2w = [add("Kinetic Primary"), add("Solar Fusion"), add("Solar Sword")];
      for (const n of ["Helm", "Gaunt", "Chest", "Legs", "Mark"]) add(n);
      // Equip re-read the inventory, so C2's subclass item goes back in (the getSubclassInfo stub still knows it).
      state.items.push({ id: "S2", hash: 7000, owner: "C2", equipped: true, def: { name: "Striker", itemType: ITEMTYPE_SUBCLASS, bucket: BUCKET.SUBCLASS, icon: "" } });
      $("charSelect").value = "C2"; await switchChar();
      out.weapons = state.roll.weapons.map(i => i.id);
      out.c2w = c2w.map(i => i.id);
      out.armorOwner = [...new Set(state.roll.armor.map(i => i.owner))];
      out.armorFrom = isFromEquipped("armor");
      out.subChar = state.roll.subclass.charId;
      // Back to C1, roll weapons, switch again: the rolled weapons stay.
      $("charSelect").value = Object.keys(state.characters).find(c => c !== "C2"); await switchChar();
      await doRoll({ weapons: true });
      const rolled = state.roll.weapons;
      $("charSelect").value = "C2"; await switchChar();
      out.rolledKept = state.roll.weapons === rolled;
      return JSON.stringify(out);
    })()`));
    assert.deepEqual(s.weapons, s.c2w);
    assert.deepEqual(s.armorOwner, ["C2"]);
    assert.equal(s.armorFrom, true);
    assert.equal(s.subChar, "C2");
    assert.equal(s.rolledKept, true);
  });

  await t("index.html: Refresh fills equipped sections again and keeps rolled ones", async () => {
    const h = await load("index.html");
    const r = JSON.parse(await h.ev(`(async () => {
      log = () => {};
      const out = {};
      const before = state.roll.weapons;
      await new Promise(res => { $("btnRefresh").onclick(); const w = () => isBusy ? setTimeout(w, 10) : res(); setTimeout(w, 10); });
      out.refilled = state.roll.weapons !== before && isFromEquipped("weapons") && state.roll.weapons.every(i => state.items.includes(i));
      await doRoll({ weapons: true });
      const rolled = state.roll.weapons;
      await new Promise(res => { $("btnRefresh").onclick(); const w = () => isBusy ? setTimeout(w, 10) : res(); setTimeout(w, 10); });
      out.kept = state.roll.weapons === rolled;
      return JSON.stringify(out);
    })()`));
    assert.deepEqual(r, { refilled: true, kept: true });
  });

  await t("build.html: a full equipped loadout enables partial rolls; the subclass gets tags; the equipped artifact shows", async () => {
    const h = await load("build.html");
    const ids = ["btnRollSubclass", "btnRollWeapons", "btnRollArmor", "btnRollArmorSub", "btnRollArtifact"];
    assert.deepEqual(ids.map(id => h.ev(`$("${id}").disabled`)), [true, true, true, true, true], "no armor or subclass equipped yet");
    const r = JSON.parse(await h.ev(`(async () => {
      ${SETUP}
      const out = {};
      state.plugDefs[601] = { n: "Anti-Barrier Scout Rifle", ch: PC_ARTIFACT_PERK };
      state.plugDefs[602] = { n: "Some Unknown Perk", ch: PC_ARTIFACT_PERK };
      state.plugDefs[699] = { n: "Empty Artifact Slot" };
      const art = { item: { id: "A1", hash: 8000, owner: C1, equipped: true }, name: "Test Artifact", icon: "",
        sockets: [{ idx: 0, empty: 699, options: [601] }, { idx: 1, empty: 699, options: [602] }, { idx: 2, empty: 699, options: [601, 602] }], cur: [601, 602, 699] };
      loadArtifacts = async () => [art]; artCache.items = null;
      WEIGHT_PLUGS["juggernaut"] = { k: "aspect", w: 1, t: ["testtag"] };
      await fillFromEquipped(); renderRoll();
      out.enabled = ${JSON.stringify(ids)}.map(id => !$(id).disabled);
      out.tags = state.roll.subclass.tags;
      out.art = { name: state.roll.artifact.art.name, perks: state.roll.artifact.perks.map(p => [p.idx, p.hash, p.name]), from: isFromEquipped("artifact") };
      out.artTable = $("artifactTable").textContent;
      out.artTag = !$("artifactTable").closest(".card").querySelector(".from-equipped").hidden;
      out.equip = !$("btnEquip").disabled;
      // Reroll weapons: armor and subclass stay as equipped; the artifact is rolled again to fit.
      const sub = state.roll.subclass, armor = state.roll.armor;
      await doRoll({ weapons: true });
      out.after = { sub: state.roll.subclass === sub && isFromEquipped("subclass"), armor: state.roll.armor === armor && isFromEquipped("armor"),
        weapons: isFromEquipped("weapons"), artifact: isFromEquipped("artifact"), equip: !$("btnEquip").disabled };
      return JSON.stringify(out);
    })()`));
    assert.deepEqual(r.enabled, [true, true, true, true, true]);
    assert.ok(r.tags.includes("testtag"), "aspect tags on the equipped subclass");
    assert.deepEqual(r.art.perks, [[0, 601, "Anti-Barrier Scout Rifle"], [1, 602, "Some Unknown Perk"]]);
    assert.equal(r.art.from, true);
    assert.match(r.artTable, /Test Artifact.*Anti-Barrier Scout Rifle/);
    assert.equal(r.artTag, true);
    assert.equal(r.equip, false);
    assert.deepEqual(r.after, { sub: true, armor: true, weapons: false, artifact: false, equip: true });
  });

  if (failed) { console.log(`FAIL ${failed} test(s)`); process.exit(1); }
  console.log("ALL PASSED");
  process.exit(0);
})();
