"use strict";

/* Smart Build: weighting, synergy rules, balancing, artifact and mods. Shared by build.html and fireteam.html,
   loaded after core.js (each page defines PAGE first). */

/* Your exotic synergy rules (one row per exotic armor) and Focus -> archetype table, kept in this repo. See data/README.md. */
const SHEET = {
  synergy: "data/exotic_synergy.csv",
  focus:   "data/focus.csv",
};
/* ================================================== */

/* ---------- weapon synergy ----------
   Needs: weapon types / weapons from the exotic armor's sheet row, plus super-based ones.
   Exotic weapons are weighted toward the build's tags (Data Compendium exotic weapon text). */
/* Supers that make some weapon types more likely (weighting only, never forced). */
const SUPER_WEAPONS = { "shadowshot: moebius quiver": ["Combat Bow"] };
const SUPER_WEAPON_BOOST = 4;
const SOFT_WEAPON_BOOST = 4; // exotic armor rows with Force weapon = N
let EXW_TAGS = null;
const exwTags = name => {
  if (!EXW_TAGS) EXW_TAGS = Object.fromEntries(Object.entries(BUILD_WEIGHTS.exw || {}).map(([k, v]) => [norm(k), v]));
  return EXW_TAGS[norm(name)] || [];
};


/* The exotic armor's weapons. Forced unless its sheet row has Force weapon = N; then they are only weighted (soft = true). */
function weaponNeed(soft = false) {
  const types = [], names = [], excl = [];
  const exo = state.roll.armorClass === selectedClass() ? (state.roll.armor || []).find(isExo) : null;
  const rule = exo ? exoticRule(exo.def.name) : null;
  let els = [], elLabel = "", preferAmmo = 0;
  const sub = state.roll.subclass && state.roll.subclass.charId === selectedChar() ? state.roll.subclass : null;
  // Or-weapon rows: required only when the rolled subclass doesn't meet the row; otherwise just more likely.
  const forced = rule?.orWeapon ? !(sub && fitsRolledSubclass(rule, sub)) : rule?.forceWeapon !== false;
  if (rule && forced !== soft) {
    types.push(...(rule.weaponTypes || []));
    names.push(...(rule.weapons || []));
    excl.push(...(rule.excludedWeapons || []));
    // "Weapon element": the weapon matches the element of any listed rolled ability (e.g. Foetracer: grenade, melee, super).
    const srcs = rule.weaponElement || [];
    els = [...new Set(srcs.map(rolledAbilityElement).filter(Boolean))];
    if (els.length) elLabel = `${els[0] === 2 ? "an" : "a"} ${els.map(e => DMG_NAME[e]).join("/")} weapon (matches your ${srcs.length < 2 ? srcs[0] : srcs.slice(0, -1).join(", ") + " or " + srcs[srcs.length - 1]})`;
    preferAmmo = rule.preferredAmmo || 0;
  }
  if (!types.length && !names.length && !els.length) return null;
  const need = { types: types.map(norm), names: names.map(norm), excl: excl.map(norm), els, chance: rule?.weaponChance || 0, label: [...types, ...names, ...(elLabel ? [elLabel] : [])].join(" / ") };
  // "Preferred ammo": weapons of that ammo type are PREFERRED_AMMO_BOOST times as likely when this need picks its weapon.
  if (preferAmmo) need.prefer = i => i.def.ammo === preferAmmo ? PREFERRED_AMMO_BOOST : 1;
  return need;
}

/* Element of the rolled grenade / melee / super / subclass ("Weapon element" sheet column). 0 if unknown. */
const PREFERRED_AMMO_BOOST = 4;
const AMMO_BY_WORD = { primary: 1, special: 2, heavy: 3, power: 3 };
function rolledAbilityElement(src) {
  const sub = state.roll.subclass && state.roll.subclass.charId === selectedChar() ? state.roll.subclass : null;
  if (!sub) return 0;
  const subEl = typeof sub.element === "number" ? sub.element : 0; // rolled subclass element (Prismatic: the super's)
  if (src === "subclass" || src === "super") return subEl;
  const kind = { grenade: "grenades", melee: "melee" }[src];
  const a = kind && sub.abilities.find(x => x.kind === kind);
  return (a && ABILITY_EL[norm(plugName(a.hash))]) || (isPrismaticRoll(sub) ? 0 : subEl);
}

const isPrismaticRoll = sub => /prismatic/i.test(sub.info?.s?.def?.name || "");

function meetsNeed(i, need) {
  if (!need) return true;
  const t = weaponTypeKey(i.def.typeName || ""), n = norm(i.def.name);
  if (need.any) return need.any.some(x => (!x.el || x.el === i.dmg) && (!x.ammo || x.ammo === i.def.ammo) && (!x.type || weaponTypeKey(x.type) === t));
  if (need.excl?.includes(n)) return false; // e.g. crossbows are typed "Combat Bow" in the game data
  if (need.els?.includes(i.dmg)) return true;
  return need.names.includes(n) || need.types.some(x => weaponTypeKey(x) === t);
}

/* Weapon types compare exactly (so Fusion Rifle never matches Linear Fusion Rifle), after plurals and
   short names in the sheet are mapped to the in-game type name. */
const WEAPON_TYPE_ALIAS = {
  "bow": "combat bow", "fusion": "fusion rifle", "linear fusion": "linear fusion rifle", "lfr": "linear fusion rifle",
  "gl": "grenade launcher", "smg": "submachine gun", "hc": "hand cannon", "rocket": "rocket launcher",
  "sniper": "sniper rifle", "scout": "scout rifle", "pulse": "pulse rifle", "auto": "auto rifle", "trace": "trace rifle",
  "lmg": "machine gun",
};
function weaponTypeKey(x) {
  const n = norm(x), one = n.replace(/s$/, "");
  return WEAPON_TYPE_ALIAS[n] || WEAPON_TYPE_ALIAS[one] || one;
}

function superWeaponTypes() {
  const sub = state.roll.subclass && state.roll.subclass.charId === selectedChar() ? state.roll.subclass : null;
  const sup = sub?.abilities.find(a => a.kind === "supers");
  return sup ? (SUPER_WEAPONS[norm(plugName(sup.hash))] || []).map(norm) : [];
}

/* The super's weapon types and the soft weapon need depend only on the rolled subclass and armor, so they are
   worked out once per roll (and once per simulated build while balancing), not once per weapon. */
let weightCtx = null;
function weaponWeightCtx() {
  const k = [state.roll.subclass, state.roll.armor, state.roll.armorClass, selectedChar(), state.characters, state.sheet];
  if (!weightCtx || weightCtx.k.some((x, n) => x !== k[n])) {
    const boostTypes = superWeaponTypes();
    weightCtx = { k, boost: boostTypes.length ? { types: boostTypes, names: [] } : null, soft: weaponNeed(true) };
  }
  return weightCtx;
}

function weaponWeight(i, tags) {
  let w = 1;
  if (isExo(i) && tags) {
    const score = exwTags(i.def.name).reduce((sum, t) => sum + (tags.has(t) ? (BUILD_WEIGHTS.tagw[t] || 1) : 0), 0);
    w = Math.min(1 + Math.min(score, 6), 10);
  }
  const { boost, soft } = weaponWeightCtx();
  if (boost && meetsNeed(i, boost)) w *= SUPER_WEAPON_BOOST;
  if (soft && !soft.chance && meetsNeed(i, soft)) w *= SOFT_WEAPON_BOOST; // rows with a Weapon chance get no 4x on their other rolls
  if (state.team?.prefer) w *= state.team.prefer(i); // fireteam.html: weapon types a teammate's exotic favors (Divinity)
  return w * balanceFactor(i);
}

/* Copies grouped by name, in one pass. */
function groupByName(items) {
  const m = new Map();
  for (const i of items) { if (!m.has(i.def.name)) m.set(i.def.name, []); m.get(i.def.name).push(i); }
  return m;
}

/* Like pickByName, but weighted per name (weight of a name = its best copy). */
function pickByNameWeighted(cands, tags, prefer) {
  const groups = groupByName(cands);
  if (!groups.size) return null;
  const wByName = new Map([...groups].map(([n, g]) => [n, Math.max(...g.map(i => weaponWeight(i, tags) * (prefer ? prefer(i) : 1)))]));
  const name = weightedPick([...groups.keys()], n => wByName.get(n));
  return pick(groups.get(name));
}

const buildTags = () => {
  const sub = state.roll.subclass && state.roll.subclass.charId === selectedChar() ? state.roll.subclass : null;
  return sub ? new Set(sub.tags || []) : null;
};

/* A weapon need as core.js's weapon rolling takes it: { test(item), label }. */
const needTest = need => need && { ...need, test: i => meetsNeed(i, need) };

/* "Weapon need" in subclass_plugs.csv: a rolled aspect or fragment needs one weapon matching any listed item.
   An item is any of an element, an ammo type and a weapon type, e.g. "Arc Special, Arc Heavy" (Spark of Beacons). */
const EL_BY_WORD = Object.fromEntries(Object.entries(DMG_NAME).map(([k, v]) => [norm(v), +k]));
function parseWeaponNeed(cell) {
  return splitList(cell).map(x => x.trim()).filter(Boolean).map(item => {
    const out = { el: 0, ammo: 0, type: "" }, rest = [];
    for (const w of item.split(/\s+/)) {
      const k = norm(w);
      if (!out.el && EL_BY_WORD[k]) out.el = EL_BY_WORD[k];
      else if (!out.ammo && AMMO_BY_WORD[k]) out.ammo = AMMO_BY_WORD[k];
      else rest.push(w);
    }
    out.type = rest.join(" ");
    return out;
  });
}
function plugNeed(h) {
  const name = plugName(h), p = WEIGHT_PLUGS[norm(name)];
  if (!p?.wn?.length) return null;
  return { any: p.wn, label: `${p.wnText} weapon (${name})` };
}
/* Weapon needs of the rolled aspects and fragments. */
function plugNeeds() {
  const sub = state.roll.subclass && state.roll.subclass.charId === selectedChar() ? state.roll.subclass : null;
  return sub ? [...(sub.aspects || []), ...(sub.fragments || [])].map(plugNeed).filter(Boolean) : [];
}
/* Every weapon need of the build: the exotic armor's, then the aspects' and fragments'. */
/* Fireteam page: state.team = { need, rules } fits this build to the team (need: { test, label }; rules: overrides such as
   unownedExotics for a team exotic pulled from Collections). It comes first and overrides the exotic armor's weapon rule. */
const teamNeed = () => state.team?.need || null; // state.team.prefer(item): a weight multiplier instead (weaponWeight)
const teamRules = () => state.team?.rules ? { ...state.rules, ...state.team.rules } : state.rules;
const allNeeds = () => [teamNeed(), ...[weaponNeed(), ...plugNeeds()].filter(Boolean).map(needTest)].filter(Boolean);

/* After armor or subclass changes, swap weapons until every weapon need is met again. */
function ensureWeaponNeed(rules, E = 0) {
  for (const need of allNeeds()) {
    const cur = state.roll.weapons;
    if (!cur || cur.some(need.test)) continue;
    let done = false;
    for (const b of shuffle(WEAPON_BUCKETS)) {
      try {
        // Every need the other two slots don't meet goes to the new weapon, so a need met before stays met.
        state.roll.weapons = rerollWeaponSlotPaired(rules, E, b, allNeeds(), true);
        log(`Swapped a weapon to add ${need.label}.`);
        done = true;
        break;
      } catch { /* try another slot */ }
    }
    if (!done) log(`Couldn't fit ${need.label} with the weapon rules.`);
  }
}

/* The weapon needs for a full weapon roll: the exotic's required weapons, or (rows with a "Weapon chance" whose weapons are only
   preferred) that share of rolls; then the aspects' and fragments'. A need no eligible weapon meets is dropped with a note. */
function rollNeed(rules, E) {
  let need = weaponNeed();
  if (!need) {
    const soft = weaponNeed(true);
    if (soft?.chance && Math.random() < soft.chance) { need = soft; log(`Weapon chance: including ${soft.label}.`); }
  }
  const out = [];
  for (const n of [need, ...plugNeeds()]) {
    if (!n) continue;
    if (!weaponPool(rules, E).some(i => meetsNeed(i, n))) {
      const why = [];
      if (E && weaponPool(rules, 0).some(i => meetsNeed(i, n))) why.push(`${DMG_NAME[E]} Monochromatic`);
      if (rules.guaranteedDoubleSpecial && weaponPool({ ...rules, guaranteedDoubleSpecial: false }, E).some(i => meetsNeed(i, n))) why.push("Guaranteed double special");
      log(why.length ? `${why.join(" and ")} rules out ${n.label}; ignoring that weapon synergy.` : `You have no eligible ${n.label}; ignoring that weapon synergy.`);
      continue;
    }
    out.push(needTest(n));
  }
  if (teamNeed()) out.unshift(teamNeed());
  return out;
}

/* A full weapon roll. If the needs can't all be met together, the aspects' and fragments' needs drop from last to first. */
function rollWeaponsNeeds(rules, E, needs) {
  for (let k = needs.length; ; k--) {
    try { return rollWeaponsPaired(rules, E, needs.slice(0, k)); }
    catch (e) {
      // With a team need first, every need after it can drop (the team exotic overrides the exotic armor's weapon).
      if (k === 0 || !(needs[k - 1].any || (k > 1 && needs[0] === teamNeed()))) throw e;
      log(`Couldn't fit ${needs[k - 1].label} with the other weapon rules; ignoring it.`);
    }
  }
}

/* ---------- Sturm + Together Forever ----------
   Sturm always rolls with a weapon that has the Together Forever perk (Drang, Unfall), or an owned Drang, in another slot. The pair overrides
   "No double primary"; every other weapon rule still holds for the partner (Monochromatic, No double special, champions,
   the build's weapon need). Only a player who owns no Drang or Together Forever weapon gets a Drang placeholder to pull from
   Collections (or the Postmaster); if they own one and the rules rule it out, that roll goes without Sturm. index.html doesn't pair. */
const TOGETHER_FOREVER = "together forever";
const isSturm = i => !!i && norm(i.def.name) === "sturm";
/* A plugged plug counts if its name is Together Forever, or if it carries the Together Forever perk. Plug names aren't always
   in the downloaded definitions (the lite download can lack them), but the plugs' perk hashes are: ensureChampData looks them
   up for every plugged weapon plug. */
function hasTogetherForever(i) {
  if (i.togetherForever) return true;
  const socks = state.socketData?.sockets?.[i.id]?.sockets;
  if (!socks) return false;
  const tf = new Set(entCache.data.tfPerks || []);
  return socks.some(({ plugHash: h }) => {
    if (!h) return false;
    if (norm(plugName(h)) === TOGETHER_FOREVER) return true;
    const p = state.plugDefs[h]?.pk ? state.plugDefs[h] : entCache.data["pp" + h];
    return !!p?.pk?.some(x => tf.has(x) || tf.has(Number(x)));
  });
}

/* Sturm's partner: a weapon with Together Forever, or one the player owns named Drang (any version), even if its perks can't be read. */
const isDrang = i => /^drang\b/.test(norm(i.def.name));
const isSturmPartner = i => hasTogetherForever(i) || (!i.virtual && isDrang(i));
const ownsSturmPartner = () => state.items.some(i => i.def.itemType === ITEMTYPE_WEAPON && isSturmPartner(i));

/* Hashes of the Together Forever perk, from Bungie's perk names (one download per game update, then cached).
   Only needed when Sturm can roll. A failed download isn't cached, so the next roll tries again. */
async function ensureTogetherForever() {
  await entCache.open();
  if (entCache.data.tfPerks || !weaponPool(state.rules, 0).some(isSturm)) return;
  try {
    log("Reading Together Forever perk…");
    const all = await (await fetch(BUNGIE + state.manifestPaths.DestinySandboxPerkDefinition)).json();
    entCache.data.tfPerks = Object.keys(all).filter(h => norm(all[h].displayProperties?.name || "") === TOGETHER_FOREVER).map(Number);
    entCache.save();
  } catch (e) { log("Couldn't read perk names (" + e.message + "); Together Forever is matched by plug name only."); }
}

function drangPlaceholder(E) {
  let best = null;
  for (const [h, d] of Object.entries(state.defs)) {
    if (d.itemType !== ITEMTYPE_WEAPON || norm(d.name) !== "drang" || !d.ammo || !WEAPON_BUCKETS.includes(d.bucket)) continue;
    if (!elementOK(d.bucket, d.dmg, E) || (best && (best.def.coll || !d.coll))) continue;
    const pm = state.postmaster.has(d.name);
    best = { id: null, hash: Number(h), def: d, owner: pm ? "postmaster" : "collections", equipped: false, power: 0, dmg: d.dmg, virtual: true, postmaster: pm, togetherForever: true };
  }
  return best;
}

/* weapons with Sturm's partner chosen (or kept, if one is already there). null if no partner fits the rules.
   avoid: a weapon to replace with a different name if possible. force: choose a partner even if one is already there.
   forceNeed: the partner itself must meet need. */
function pairSturm(weapons, rules, E, need, { avoid = null, force = false, forceNeed = false } = {}) {
  const sturm = weapons?.find(isSturm);
  if (!sturm) return weapons;
  if (!force && weapons.some(i => i !== sturm && isSturmPartner(i))) return weapons;
  const fits = c => {
    if (c.def.bucket === sturm.def.bucket || (isExo(c) && isExo(sturm))) return false;
    const set = [...weapons.filter(i => i.def.bucket !== c.def.bucket), c];
    if (!specialAmmoOK(rules, set)) return false;   // No double special, and a Special trace rifle keeps its Special partner
    if (!requiredChamps(rules).every(ch => set.some(i => champsOf(i).has(ch)))) return false;
    if (!needList(need).every(n => set.some(n.test))) return false;
    return true;
  };
  let cands = weaponPool(rules, E).filter(i => isSturmPartner(i) && fits(i));
  if (!cands.length) {
    // Pull a Drang only if the player owns none; an owned one that the rules rule out means no Sturm this roll.
    if (ownsSturmPartner()) { log("Sturm: your Drang / Together Forever weapons don't fit this roll's rules (Monochromatic, champions, double special or the build's weapon need); rolling without Sturm."); return null; }
    const d = drangPlaceholder(E); if (d && fits(d)) cands = [d];
  }
  if (!cands.length) return null;
  const fresh = avoid ? cands.filter(i => norm(i.def.name) !== norm(avoid.def.name)) : cands;
  const p = pickWeapon(fresh.length ? fresh : cands);
  log(`Sturm: paired with ${p.def.name} (Together Forever)${p.virtual ? "; pull it to use it" : ""}.`);
  return WEAPON_BUCKETS.map(b => b === p.def.bucket ? p : weapons.find(i => i.def.bucket === b));
}

function rollWeaponsPaired(rules, E, need) {
  for (let k = 0; k < 50; k++) {
    const w = pairSturm(rollWeapons(rules, E, need), rules, E, need);
    if (w) return w;
  }
  throw new Error("Couldn't pair Sturm with a Together Forever weapon under the weapon rules.");
}

function rerollWeaponSlotPaired(rules, E, bucket, need = null, forceNeed = false) {
  const cur = state.roll.weapons || [];
  const old = cur.find(i => i.def.bucket === bucket);
  if (cur.some(isSturm) && old && !isSturm(old) && isSturmPartner(old)) {
    // Rerolling Sturm's partner: another Together Forever weapon, or the same one if it's the only one.
    const w = pairSturm(cur, rules, E, need, { avoid: old, force: true, forceNeed });
    if (!w) throw new Error(`No Together Forever weapon fits the rules alongside Sturm.`);
    if (norm(w.find(i => i.def.bucket === bucket).def.name) === norm(old.def.name)) log(`${old.def.name} is the only Together Forever weapon that fits; reroll Sturm's slot to change both.`);
    return w;
  }
  // Rerolling Sturm: its partner was there only for Sturm, so that slot rerolls too (first, with Sturm still fixed).
  const partner = isSturm(old) ? cur.find(i => i !== old && isSturmPartner(i)) : null;
  for (let k = 0; k < 20; k++) {
    let w;
    if (partner) {
      try { state.roll.weapons = rerollWeaponSlot(rules, E, partner.def.bucket, need); w = rerollWeaponSlot(rules, E, bucket, need, forceNeed); }
      catch { w = null; }
      finally { state.roll.weapons = cur; }
    }
    w = w || rerollWeaponSlot(rules, E, bucket, need, forceNeed);
    const p = pairSturm(w, rules, E, need);
    if (p && !p.some(isSturm) && p.some(i => i.togetherForever)) continue;   // the Drang placeholder only stays with Sturm
    if (p) {
      if (partner && !p.includes(partner)) log(`Rerolled ${SLOT_NAME[partner.def.bucket]} too: ${partner.def.name} was there for Sturm.`);
      return p;
    }
  }
  throw new Error(`No other ${SLOT_NAME[bucket]} weapon fits the rules with the other two weapons.`);
}

/* ---------- exotic weapon balancing ----------
   Each exotic weapon gets a factor so that, within a class, every exotic comes up equally often over many "Roll all" presses,
   while tags and the synergy rules still decide which builds it lands on (the same idea as balanceSubclassWeights).
   The factors come from simulating builds (subclass, aspects, fragments; nothing equipped) for every exotic armor piece in turn,
   BALANCE_BUILDS_PER_ARMOR each. "Roll all" picks every eligible piece with equal odds, so equal counts match real rolls, and a
   piece that forces a weapon (Necrotic Grip, Triton Vice, Stronghold) is never short of samples. Every exotic weapon in the game
   counts as owned. They are cached in the browser and recomputed only when the class,
   the data files, the rules, the exotic armor list or the inventory change.
   Weapons a sheet row names directly (Still Hunt for Celestial Nighthawk, Thorn and Osteo Striga for Necrotic Grip) are
   picked before any weighting, so balancing can only lower their other appearances. */
const BALANCE_BUILDS_PER_ARMOR = 20;   // simulated builds for each exotic armor piece (stratified: every piece gets the same number)
const BALANCE_VERSION = 2;
const wbal = { key: "", f: null, failKey: "", fails: 0 };   // current factors, by normalized exotic name; failures per key
/* A failed balancing run (often a Bungie hiccup) is retried on the next rolls, at most BALANCE_TRIES times per key. */
const BALANCE_TRIES = 3;
let wbalRaw = false;                 // true while simulating: weights without factors
const balanceFactor = i => {
  if (wbalRaw || !wbal.f || !isExo(i)) return 1;
  const f = wbal.f[norm(i.def.name)];
  return f == null ? 1 : f;
};

function strHash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

function balanceKey(cls) {
  const r = state.rules;
  const rules = ["mono", "noDoublePrimary", "noDoubleSpecial", "guaranteedDoubleSpecial", "guaranteedExoticWeapon", "champBarrier", "champOverload", "champUnstoppable"]
    .map(k => (r[k] ? 1 : 0)).join("");
  const own = state.items.filter(i => i.def.itemType === ITEMTYPE_WEAPON || (i.def.itemType === ITEMTYPE_ARMOR && isExo(i))).map(i => i.hash).sort().join(",");
  const parts = [window.tagDataText || "", window.sheetText || "", rules, [...exoticOff("a")].sort().join("|"), own];
  return `wbal${BALANCE_VERSION}_${cls}_${state.manifestVersion}_${strHash(parts.join("\u0001"))}`;
}

/* Every weapon a roll could use for this build, counting every exotic in the game as owned. */
function balancePool(rules, E) {
  const ok = i => i.def.ammo && elementOK(i.def.bucket, i.dmg, E);
  const legs = state.items.filter(i => i.def.itemType === ITEMTYPE_WEAPON && i.def.tier === TIER_LEGENDARY && ok(i));
  const exos = [...state.items.filter(i => i.def.itemType === ITEMTYPE_WEAPON && isExo(i)), ...unownedExoticWeapons(new Set())].filter(ok);
  const pool = [...legs, ...exos];
  return rules.guaranteedDoubleSpecial ? pool.filter(i => i.def.bucket === BUCKET.POWER || i.def.ammo === 2) : pool;
}

/* One simulated build's exotic weapon odds, kept as raw weights so they can be re-weighed by any factors:
   pf = chance the build's weapon rule picks first (required weapon, or its Weapon chance); forced = exotic
   candidates for that pick plus the total weight of legendary candidates; free = the usual exotic pick. */
function buildOdds(rules, E, tags, index) {
  const pool = balancePool(rules, E);
  const byName = (list, prefer) => {
    const m = new Map();
    for (const i of list) { const k = norm(i.def.name); m.set(k, Math.max(m.get(k) || 0, weaponWeight(i, tags) * (prefer ? prefer(i) : 1))); }
    return m;
  };
  const toIdx = m => [...m].filter(([k]) => index.has(k)).map(([k, w]) => [index.get(k), w]);
  const free = toIdx(byName(pool.filter(isExo)));
  const hard = weaponNeed(), soft = weaponNeed(true);
  const need = hard || (soft?.chance ? soft : null);
  const pf = hard ? 1 : soft?.chance || 0;
  if (!need || !pf) return { pf: 0, free };
  const cands = pool.filter(i => meetsNeed(i, need));
  if (!cands.length) return { pf: 0, free };
  const legW = [...byName(cands.filter(i => !isExo(i)), need.prefer).values()].reduce((a, b) => a + b, 0);
  return { pf, free, forced: toIdx(byName(cands.filter(isExo), need.prefer)), legW };
}

function balanceShares(builds, f, n) {
  const s = new Float64Array(n);
  for (const b of builds) {
    let tf = 0;
    for (const [i, w] of b.free) tf += f[i] * w;
    let toFree = 1;
    if (b.pf) {
      let tc = b.legW;
      for (const [i, w] of b.forced) tc += f[i] * w;
      if (tc > 0) {
        for (const [i, w] of b.forced) s[i] += b.pf * f[i] * w / tc;
        toFree = 1 - b.pf + b.pf * b.legW / tc;
      }
    }
    if (tf > 0) for (const [i, w] of b.free) s[i] += toFree * f[i] * w / tf;
  }
  for (let i = 0; i < n; i++) s[i] /= builds.length || 1;
  return s;
}

/* Balancing always works out the solo odds: a fireteam roll's team need or preference (state.team) is set aside meanwhile. */
async function withoutTeam(fn) { const team = state.team; state.team = null; try { return await fn(); } finally { state.team = team; } }
function ensureWeaponBalance(cid, cls) { return withoutTeam(() => ensureWeaponBalanceSolo(cid, cls)); }
function ensureAbilityBalance(cid, cls) { return withoutTeam(() => ensureAbilityBalanceSolo(cid, cls)); }

async function ensureWeaponBalanceSolo(cid, cls) {
  const key = balanceKey(cls);
  if (wbal.key === key || (wbal.failKey === key && wbal.fails >= BALANCE_TRIES)) return;
  const cached = await idb.get(key);
  if (cached) { wbal.key = key; wbal.f = cached; return; }
  log(`Balancing exotic weapons for ${CLASS_NAME[cls]} (once, until your data or inventory changes)…`);
  const t0 = performance.now();
  const names = [...new Set([...state.items.filter(i => i.def.itemType === ITEMTYPE_WEAPON && isExo(i)), ...unownedExoticWeapons(new Set())]
    .filter(i => i.def.ammo).map(i => norm(i.def.name)))];
  const index = new Map(names.map((n, k) => [n, k]));
  const saved = { ...state.roll }, quietLog = log, builds = [];
  wbalRaw = true;
  try {
    log = () => {};
    const { infos, options } = await subclassOptions(cid, cls);
    if (!options.length) throw new Error("no exotic armor fits a subclass");
    const w = balanceSubclassWeights(options, infos);
    for (const o of options) {
      const odds = subclassOdds(o.rule, o.infos, w);
      const exo = state.items.find(i => isExo(i) && i.def.itemType === ITEMTYPE_ARMOR && i.def.classType === cls && i.def.name === o.n);
      for (let k = 0; k < BALANCE_BUILDS_PER_ARMOR; k++) {
        const sub = await rollSubclass(cid, o.n, weightedPick(o.infos, i => odds.get(i)));
        state.roll.subclass = sub; state.roll.armor = exo ? [exo] : []; state.roll.armorClass = cls;
        const E = await weaponElement(cid);
        builds.push(buildOdds(state.rules, E, new Set(sub.tags || []), index));
      }
    }
  } catch (e) {
    log = quietLog;
    wbal.fails = wbal.failKey === key ? wbal.fails + 1 : 1; wbal.failKey = key;
    log(`Couldn't balance exotic weapons; rolling without balancing${wbal.fails < BALANCE_TRIES ? " (the next roll tries again)" : ""}: ` + e.message);
    wbal.key = ""; wbal.f = null;
    return;
  } finally {
    log = quietLog; wbalRaw = false;
    Object.assign(state.roll, saved);
  }
  const n = names.length, f = new Float64Array(n).fill(1), target = 1 / n;
  for (let it = 0; it < 150; it++) {
    const s = balanceShares(builds, f, n);
    for (let i = 0; i < n; i++) if (s[i] > 0) f[i] = Math.min(1000, Math.max(0.001, f[i] * Math.sqrt(target / s[i])));
  }
  const out = Object.fromEntries(names.map((nm, i) => [nm, +f[i].toPrecision(4)]));
  const s = balanceShares(builds, f, n);
  const hi = names.map((nm, i) => [nm, s[i]]).filter(([, x]) => x > target * 1.15);
  wbal.key = key; wbal.f = out;
  await idb.prune(`wbal${BALANCE_VERSION}_${cls}_`, key);
  await idb.set(key, out);
  log(`Exotic weapons balanced for ${CLASS_NAME[cls]} (${n} exotics, ${builds.length} simulated builds, ${Math.round(performance.now() - t0)} ms).` +
    (hi.length ? ` Above even odds because a synergy row names them: ${hi.map(([nm, x]) => `${nm} ${(100 * x).toFixed(2)}%`).join(", ")}.` : ""));
}

/* Exotic first, then any set-bonus pieces, then random legendaries for the rest. Runs after weapons so set bonuses can weigh them. */
/* Raids by name: Collections often names the raid without the word "raid" (e.g. "Source: Root of Nightmares"). */
const RAID_NAMES = ["raid", "leviathan", "eater of worlds", "spire of stars", "last wish", "scourge of the past", "crown of sorrow",
  "garden of salvation", "deep stone crypt", "vault of glass", "vow of the disciple", "king's fall", "root of nightmares",
  "crota's end", "salvation's edge", "desert perpetual", "pantheon"];

/* Old raid armor: no archetype (from before Armor 3.0) and a raid as its Collections source. */
async function oldRaidArmor(items) {
  try {
    if (!state.sources) {
      // Cached per manifest version: 1 = a raid source, 0 = another source (empty sources are left out, as before).
      const key = "src_" + SLIM_VERSION + "_" + state.manifestVersion;
      state.sources = await idb.get(key);
      if (!state.sources) {
        log("Downloading Collections sources…");
        const raw = await (await fetch(BUNGIE + state.manifestPaths.DestinyCollectibleDefinition)).json();
        const byColl = {}, byItem = {}, byName = {};
        const raid = src => RAID_NAMES.some(r => norm(src).includes(r)) ? 1 : 0;
        for (const [h, d] of Object.entries(raw)) {
          const src = d.sourceString || "";
          if (!src) continue;
          byColl[h] = raid(src);
          if (d.itemHash) byItem[d.itemHash] = raid(src);
          const n = norm(d.displayProperties?.name || "");
          if (n && !(n in byName)) byName[n] = raid(src);
        }
        state.sources = { byColl, byItem, byName };
        await idb.prune("src_", key);
        await idb.set(key, state.sources);
      }
    }
    const arch = await armorArchetypes(items, true);
    const S = state.sources;
    const isRaid = i => (S.byColl[i.def.coll] ?? S.byItem[i.hash] ?? S.byName[norm(i.def.name)] ?? 0) === 1;
    // Only pieces whose sockets were read can be judged (no socket data isn't "no archetype").
    const out = new Set(items.filter(i => state.socketData.sockets[i.id] && !arch[i.id] && isRaid(i)).map(i => i.id));
    if (out.size) log(`Avoiding ${out.size} old raid armor pieces.`);
    return out;
  } catch (e) {
    log("Couldn't check for old raid armor: " + e.message);
    return new Set();
  }
}

async function rollArmor(rules, cls, exoticName) {
  const off = exoticOff("a");
  const pool = state.items.filter(i => i.def.itemType === ITEMTYPE_ARMOR && i.def.classType === cls
    && (i.def.tier === TIER_LEGENDARY || (isExo(i) && !off.has(i.def.name))));
  const allLegendaries = pool.filter(i => !isExo(i));
  // Avoid old raid armor (from a raid, from before archetypes) unless a slot has nothing else.
  const oldRaid = await oldRaidArmor(allLegendaries);
  const legendaries = allLegendaries.filter(i => !oldRaid.has(i.id) || !allLegendaries.some(j => j.def.bucket === i.def.bucket && !oldRaid.has(j.id)));
  const exoName = exoticName || pickByName(pool.filter(isExo))?.def.name;
  if (!exoName) throw new Error(`No eligible exotic armor for ${CLASS_NAME[cls]} (check the exotic list).`);
  const fa = await focusArchetypes({ def: { name: exoName } }, pool, true);
  const copies = pool.filter(i => isExo(i) && i.def.name === exoName);
  const goodCopies = fa ? copies.filter(fa.okArch) : [];
  const exo = pick(goodCopies.length ? goodCopies : copies);
  const free = ARMOR_BUCKETS.filter(b => b !== exo.def.bucket);
  for (const b of free) if (!legendaries.some(i => i.def.bucket === b)) throw new Error(`No legendary ${SLOT_NAME[b]} for ${CLASS_NAME[cls]}.`);

  const picks = { [exo.def.bucket]: exo };
  const sets = await planSetBonus(exo, free, legendaries);
  for (const c of sets) for (const b of c.buckets) {
    const cands = c.items[b];
    const good = fa ? cands.filter(fa.okArch) : [];
    picks[b] = pickByName(good.length ? good : cands);
  }
  // Random fill avoids sets already in the build, so extra bonuses only show up when nothing else fits.
  const setName = await armorSetNames(legendaries);
  const usedSets = () => new Set(Object.values(picks).map(i => setName[i.id]).filter(Boolean));
  for (const b of shuffle(free)) {
    if (picks[b]) continue;
    const all = legendaries.filter(i => i.def.bucket === b);
    const used = usedSets();
    const fresh = all.filter(i => !used.has(setName[i.id]));
    const cands = fresh.length ? fresh : all;
    const good = fa ? cands.filter(fa.okArch) : [];
    if (fa && !good.length) log(`No ${SLOT_NAME[b]} with ${[...fa.allowed].join("/")}; picking any.`);
    picks[b] = pickByName(good.length ? good : cands);
  }
  if (sets.length) log("Set bonus: " + sets.map(c => {
    const pcs = c.buckets.length >= 4 ? "4" : "2";
    const bonus = SET_BY_NORM[norm(c.name)];
    return `${c.name} ${pcs}-piece (${(pcs === "4" ? ["2", "4"] : ["2"]).map(p => bonus?.[p]?.n).filter(Boolean).join(" + ") || "unranked"})`;
  }).join("; ") + ".");
  return ARMOR_BUCKETS.map(b => picks[b]);
}

/* Archetypes allowed by the exotic's Focus, and a test for armor pieces; null when the Focus names none. */
async function focusArchetypes(exo, pool, verbose) {
  const focus = exo ? (state.sheet?.[norm(exo.def.name)]?.focus || []) : [];
  const allowed = new Set(focus.flatMap(f => state.focusMap[norm(f)] || []));
  if (!allowed.size) return null;
  if (verbose) log(`Archetypes for ${exo.def.name} (${focus.join(", ")}): ${[...allowed].join(", ")}. Reading armor archetypes…`);
  const arch = await armorArchetypes(pool);
  return { allowed, okArch: i => allowed.has(arch[i.id]) };
}

/* ---------- armor set bonuses ----------
   Rankings and tags from the Endgame Analysis "Set Bonuses" tab (tier) and the Compendium "Armor Perks" tab (triggers).
   w = tier weight (S 2.0 … F 0.5, PvP-only 0.3), t = mechanic tags, wt = weapon types the bonus needs. */
const SET_BONUSES = {}; // filled from data/set_bonuses.csv (loadTagData)
// How often a roll aims for each outcome: nothing, one 2-piece, two 2-pieces, one 4-piece.
const SET_ODDS = [[0, 0.45], [1, 0.40], [2, 0.10], [4, 0.05]];
const SET_BY_NORM = {};

/* Set name for each legendary armor piece (id -> name, "" if none). */
const defsHaveSets = { defs: null, v: false };
async function armorSetNames(items) {
  // Whether the downloaded definitions carry set hashes; checked once per definitions download.
  if (defsHaveSets.defs !== state.defs) Object.assign(defsHaveSets, { defs: state.defs, v: Object.values(state.defs || {}).some(d => d.itemType === ITEMTYPE_ARMOR && d.set) });
  const anySet = defsHaveSets.v;
  if (!anySet) await fetchEntities("is", items.map(i => i.hash), d => d.equippingBlock?.equipableItemSetHash || 0);
  const setHash = i => i.def.set || entCache.data["is" + i.hash] || 0;
  await fetchEntities("eis", items.map(setHash), d => d.displayProperties?.name || "", "DestinyEquipableItemSetDefinition");
  return Object.fromEntries(items.map(i => [i.id, entCache.data["eis" + setHash(i)] || ""]));
}

function setBonusWeight(setName, pcs, ctx) {
  const b = SET_BY_NORM[norm(setName)]?.[pcs];
  if (!b) return 1;
  let score = Math.min(b.t.reduce((sum, t) => sum + (ctx.tags.has(t) ? (BUILD_WEIGHTS.tagw[t] || 1) : 0), 0), 6);
  if (b.wt.some(t => ctx.wtypes.has(weaponTypeKey(t)))) score += 3;
  return b.w * Math.min(1 + score, 10);
}

/* Sometimes aim for set bonuses: pick which sets and slots, weighted by tier and fit with the exotic, subclass and weapons. */
async function planSetBonus(exo, free, legendaries) {
  const target = weightedPick(SET_ODDS, o => o[1])[0];
  if (!target) return [];
  const names = await armorSetNames(legendaries);
  const bySet = {};
  for (const i of legendaries) {
    const n = names[i.id];
    if (n && free.includes(i.def.bucket)) ((bySet[n] ||= {})[i.def.bucket] ||= []).push(i);
  }
  const sub = buildTags();
  const ctx = {
    tags: new Set([...buildContext(exo?.def.name).tags, ...(sub || [])]),
    wtypes: new Set((state.roll.weapons || []).map(w => weaponTypeKey(w.def.typeName || ""))),
  };
  const covered = (n, avail) => avail.filter(b => bySet[n][b]);
  const choose = (need, avail, exclude, wf) => {
    const ok = Object.keys(bySet).filter(n => !exclude.includes(n) && covered(n, avail).length >= need);
    if (!ok.length) return null;
    const n = weightedPick(ok, wf);
    return { name: n, items: bySet[n], buckets: shuffle(covered(n, avail)).slice(0, need) };
  };
  const w2 = n => setBonusWeight(n, "2", ctx);
  const w4 = n => setBonusWeight(n, "2", ctx) + setBonusWeight(n, "4", ctx);
  if (target === 4) { const c = choose(4, free, [], w4); if (c) return [c]; }
  const a = choose(2, free, [], w2);
  if (!a) return [];
  if (target < 2) return [a];
  const b = choose(2, free.filter(x => !a.buckets.includes(x)), [a.name], w2);
  return b ? [a, b] : [a];
}

/* One pick per requirement group of a synergy rule: an ability if one meets it, else an aspect. */
function forceRulePicks(rule, info, w, onMiss) {
  const forced = {}, forcedAspects = [];
  const abilityIdx = [...info.groups.supers, ...info.groups.abilities], aIdx = info.groups.aspects;
  const union = idxs => [...new Set(idxs.flatMap(idx => info.choices(idx)))];
  for (const g of ruleGroups(rule, info)) {
    if ([...Object.values(forced), ...forcedAspects].some(h => plugMeets(h, g))) continue;
    const opts = abilityIdx.filter(idx => !(idx in forced)).flatMap(idx => info.choices(idx).filter(h => plugMeets(h, g)).map(h => ({ idx, h })));
    const aspectOpts = g.abilityOnly || forcedAspects.length >= aIdx.length ? [] : union(aIdx).filter(h => plugMeets(h, g) && !forcedAspects.includes(h));
    if (opts.length) { const o = weightedPick(opts, x => w(x.h)); forced[o.idx] = o.h; }
    else if (aspectOpts.length) forcedAspects.push(weightedPick(aspectOpts, w));
    else if (onMiss) onMiss(g);
  }
  return { forced, forcedAspects };
}

/* ---------- ability balancing ----------
   Each ability (super, grenade, melee, class ability, jump) gets a factor so that, on each subclass, every option in a slot
   comes up equally often over many "Roll all" presses. Tags and the synergy rules still decide which exotic armor an ability
   tends to come with: an ability with no matching tags fills in on builds where nothing else matches. Abilities are picked
   before aspects and fragments, so their odds depend only on the exotic armor, the subclass and the rules, and the factors
   are worked out from those directly (only the synergy rules' own picks are sampled, ABILITY_RULE_SAMPLES times).
   Abilities a synergy row requires are picked before any weighting, so they can end up above an even share. */
const ABILITY_RULE_SAMPLES = 40;
const abal = { key: "", f: new Map(), failKey: "", fails: 0 };   // "<subclass item id>|<socket index>" -> Map(plug hash -> factor)
const abilityFactor = (info, idx, h) => abal.f.get(info.s.id + "|" + idx)?.get(h) ?? 1;

async function ensureAbilityBalanceSolo(cid, cls) {
  const key = balanceKey(cls).replace(/^wbal\d+/, "abal1");
  if (abal.key === key || (abal.failKey === key && abal.fails >= BALANCE_TRIES)) return;
  abal.key = ""; abal.f = new Map();
  let opt;
  try { opt = await subclassOptions(cid, cls); }
  catch (e) {
    abal.fails = abal.failKey === key ? abal.fails + 1 : 1; abal.failKey = key;
    log(`Couldn't balance abilities${abal.fails < BALANCE_TRIES ? " (the next roll tries again)" : ""}: ` + e.message);
    return;
  }
  const { infos, options } = opt;
  if (!options.length) { abal.key = key; return; }
  const sw = balanceSubclassWeights(options, infos);
  const parts = new Map();   // socket key -> [{mass, forced: [[h, p]], free, w: [[h, weight]]}]
  for (const o of options) {
    const odds = subclassOdds(o.rule, o.infos, sw);
    const ctx = buildContext(o.n);
    const w = h => plugWeight(h, ctx);
    for (const info of o.infos) {
      const mass = odds.get(info) / options.length;
      const n = o.rule && strictSubclassFits(o.rule, info) ? ABILITY_RULE_SAMPLES : 0;
      const counts = new Map();
      for (let k = 0; k < n; k++) {
        const { forced } = forceRulePicks(o.rule, info, w, null);
        for (const [idx, h] of Object.entries(forced)) {
          if (!counts.has(idx)) counts.set(idx, new Map());
          counts.get(idx).set(h, (counts.get(idx).get(h) || 0) + 1);
        }
      }
      for (const idx of [...info.groups.supers, ...info.groups.abilities]) {
        const choices = info.choices(idx);
        if (!choices.length) continue;
        const fc = counts.get(String(idx)) || new Map();
        const forced = [...fc].map(([h, c]) => [h, c / n]);
        const pForced = forced.reduce((a, [, p]) => a + p, 0);
        const sk = info.s.id + "|" + idx;
        if (!parts.has(sk)) parts.set(sk, []);
        parts.get(sk).push({ mass, forced, free: 1 - pForced, w: choices.map(h => [h, w(h)]) });
      }
    }
  }
  for (const [sk, list] of parts) {
    const hs = [...new Set(list.flatMap(p => p.w.map(([h]) => h)))];
    if (hs.length < 2) continue;
    const total = list.reduce((a, p) => a + p.mass, 0), target = 1 / hs.length;
    const f = new Map(hs.map(h => [h, 1]));
    for (let it = 0; it < 120; it++) {
      const share = new Map(hs.map(h => [h, 0]));
      for (const p of list) {
        for (const [h, q] of p.forced) share.set(h, share.get(h) + p.mass * q / total);
        const t = p.w.reduce((a, [h, x]) => a + f.get(h) * x, 0);
        if (t > 0) for (const [h, x] of p.w) share.set(h, share.get(h) + p.mass * p.free * f.get(h) * x / t / total);
      }
      for (const h of hs) if (share.get(h) > 0) f.set(h, Math.min(1000, Math.max(0.001, f.get(h) * Math.sqrt(target / share.get(h)))));
    }
    abal.f.set(sk, f);
  }
  abal.key = key;
  log(`Abilities balanced for ${CLASS_NAME[cls]} (${parts.size} ability slots across ${infos.length} subclasses).`);
}

async function rollSubclass(cid, exoticName, chosenInfo) {
  const infos = await getSubclassInfo(cid);
  if (!infos.length) throw new Error("Couldn't read subclasses for this character.");
  const { cands, rule, why } = synergyCandidates(infos, exoticName);
  if (why) log(why);
  const odds = subclassOdds(rule, cands, null);
  const info = chosenInfo && cands.includes(chosenInfo) ? chosenInfo : weightedPick(cands, i => odds.get(i));
  const ctx = buildContext(exoticName);
  if (ctx.tags.size || ctx.mentions.size) log(`Weighting for ${exoticName}: ${[...ctx.tags].join(", ") || "—"}${ctx.mentions.size ? " · mentions " + [...ctx.mentions].join(", ") : ""}`);
  if (!info.groups.supers.length && !info.groups.abilities.length) log(`${info.s.def.name}: couldn't read its sockets; only the subclass itself will change.`);
  const w = h => plugWeight(h, ctx);
  const union = idxs => [...new Set(idxs.flatMap(idx => info.choices(idx)))];
  const abilityIdx = [...info.groups.supers, ...info.groups.abilities];
  const aIdx = info.groups.aspects;

  // Force one pick per requirement group from the synergy rules.
  let forced = {}, forcedAspects = [];
  if (rule && !strictSubclassFits(rule, info)) log(`${info.s.def.name} doesn't meet ${exoticName}'s subclass rules; it rolls freely and ${[...rule.weaponTypes, ...rule.weapons].join(" / ")} is required instead.`);
  else if (rule) {
    ({ forced, forcedAspects } = forceRulePicks(rule, info, w, g => log(`${info.s.def.name}: couldn't meet "${g.label}".`)));
    log(`Synergy for ${exoticName}: ${synergyText(exoticName)}`);
  }

  const abilities = [];
  for (const idx of abilityIdx) {
    const choices = info.choices(idx);
    if (!choices.length) continue;
    const hash = forced[idx] || weightedPick(choices, h => w(h) * abilityFactor(info, idx, h));
    abilities.push({ idx, hash, kind: info.groups.supers.includes(idx) ? "supers" : (plugKind(hash) || "ability") });
  }
  // Aspects and fragments with a Weapon need roll only if an eligible weapon meets it (Monochromatic: this subclass's element).
  const monoE = state.rules.mono ? resolveElement(infos, info, abilities.find(a => a.kind === "supers")?.hash || 0) || 0 : 0;
  const pool = weaponPool(state.rules, monoE);
  const usable = h => { const n = plugNeed(h); return !n || pool.some(i => meetsNeed(i, n)); };
  const aspects = [...forcedAspects, ...weightedSample(union(aIdx).filter(h => !forcedAspects.includes(h) && usable(h)), aIdx.length - forcedAspects.length, w)];
  // Fragments also lean toward what the rolled aspects do.
  for (const h of aspects) for (const t of WEIGHT_PLUGS[norm(plugName(h))]?.t || []) ctx.tags.add(t);
  let cap = aspects.reduce((sum, h) => sum + (plugDef(h)?.k || 0), 0);
  const fIdx = info.groups.fragments;
  if (aspects.length && !cap) { cap = Math.min(4, fIdx.length); log("Aspect fragment capacity unavailable; assuming 4 fragments."); }
  const fragments = weightedSample(union(fIdx).filter(usable), Math.min(cap, fIdx.length), w);
  const superHash = abilities.find(a => a.kind === "supers")?.hash || 0;
  for (const h of fragments) for (const t of WEIGHT_PLUGS[norm(plugName(h))]?.t || []) ctx.tags.add(t);
  return { charId: cid, info, abilities, aspects, fragments, element: resolveElement(infos, info, superHash), tags: [...ctx.tags] };
}

/* ---------- build weighting ----------
   Tags derived from the Destiny Data Compendium (exotic armor and ability text) and
   Destiny 2: Endgame Analysis (fragment/aspect tags and tiers). Plugs sharing mechanics
   with the exotic armor (and, for fragments, with the rolled aspects) are more likely. */
const BUILD_WEIGHTS = { tagw: {}, plugs: {}, exotics: {}, exw: {} }; // filled from data/*.csv (loadTagData)
const WEIGHT_PLUGS = {};
const WEIGHT_EXOTICS = {};

/* ---------- tag data (data/*.csv) ----------
   Every tag-based synergy is read from CSV files next to this page, so they can be edited without touching the HTML:
     tag_points.csv      Tag, Points                                  points a shared tag is worth
     tiers.csv           Tier, Weight                                 tier letter -> weight multiplier
     exotic_weapons.csv  Exotic, Tags                                 exotic weapon weighting
     exotic_armor.csv    Exotic, Class, Tags, Mentions                build tags and boosted plugs per exotic armor
     subclass_plugs.csv  Name, Kind, Tier, Tags                       aspects, fragments and abilities
     set_bonuses.csv     Set, Pieces, Bonus, Tier, Tags, Weapon types armor set bonuses
   Lists inside a cell are comma-separated. Names match the game's names (case and curly quotes don't matter). */
const TAG_FILES = ["tag_points", "tiers", "exotic_weapons", "exotic_armor", "subclass_plugs", "set_bonuses"];
async function loadTagData() {
  const text = {};
  try {
    await Promise.all(TAG_FILES.map(async f => {
      const res = await fetch(`data/${f}.csv`, { cache: "no-cache" });
      if (!res.ok) throw new Error(`data/${f}.csv: HTTP ${res.status}`);
      text[f] = await res.text();
      window.tagDataText = TAG_FILES.map(x => text[x] || "").join("\n");
    }));
  } catch (e) {
    log("Couldn't load the tag files; rolls won't be weighted by synergy tags: " + e.message);
    return;
  }
  const table = f => {
    const rows = parseCSV(text[f]).filter(r => r.some(c => c.trim()));
    const head = (rows.shift() || []).map(norm);
    return rows.map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] || "").trim()])));
  };
  const list = v => splitList(v).map(x => x.trim()).filter(Boolean);
  const problems = [];
  const badTags = new Set();
  const tagList = v => { const t = list(v).map(norm); for (const x of t) if (!(x in BUILD_WEIGHTS.tagw)) badTags.add(x); return t; };

  for (const r of table("tag_points")) if (r.tag) BUILD_WEIGHTS.tagw[norm(r.tag)] = r.points === "" || isNaN(Number(r.points)) ? 1 : Number(r.points);
  const tier = {};
  for (const r of table("tiers")) if (r.tier) tier[norm(r.tier)] = Number(r.weight);
  BUILD_WEIGHTS.tiers = tier;
  const tierW = (t, where) => {
    if (!t) return 1;
    const w = tier[norm(t)];
    if (w == null || isNaN(w)) { problems.push(`unknown tier "${t}" (${where})`); return 1; }
    return w;
  };
  for (const r of table("exotic_weapons")) if (r.exotic) BUILD_WEIGHTS.exw[r.exotic] = tagList(r.tags);
  for (const r of table("exotic_armor")) if (r.exotic) BUILD_WEIGHTS.exotics[r.exotic] = { t: tagList(r.tags), m: list(r.mentions), c: r.class };
  for (const r of table("subclass_plugs")) {
    if (!r.name) continue;
    const wn = parseWeaponNeed(r["weapon need"] || "");
    for (const x of wn) if (!x.el && !x.ammo && !x.type) problems.push(`subclass_plugs.csv: empty Weapon need item for ${r.name}`);
    BUILD_WEIGHTS.plugs[r.name] = { k: norm(r.kind), w: tierW(r.tier, r.name), t: tagList(r.tags), wn, wnText: list(r["weapon need"] || "").join(" or ") };
  }
  for (const r of table("set_bonuses")) {
    if (!r.set || !r.pieces) continue;
    (SET_BONUSES[r.set] ||= {})[r.pieces] = { n: r.bonus, w: tierW(r.tier, `${r.set} ${r.pieces}-piece`), t: tagList(r.tags), wt: list(r["weapon types"]) };
  }
  for (const [src, dst] of [[BUILD_WEIGHTS.plugs, WEIGHT_PLUGS], [BUILD_WEIGHTS.exotics, WEIGHT_EXOTICS], [SET_BONUSES, SET_BY_NORM]]) {
    for (const k of Object.keys(dst)) delete dst[k];
    for (const [k, v] of Object.entries(src)) dst[norm(k)] = v;
  }
  EXW_TAGS = null;

  // Names that match nothing in the game would silently do nothing; list them.
  const gameNames = (type, tier) => new Set(Object.values(state.defs || {}).filter(d => d.itemType === type && d.tier === tier).map(d => norm(d.name)));
  const wNames = gameNames(ITEMTYPE_WEAPON, TIER_EXOTIC), aNames = gameNames(ITEMTYPE_ARMOR, TIER_EXOTIC);
  const unknownW = Object.keys(BUILD_WEIGHTS.exw).filter(n => wNames.size && !wNames.has(norm(n)));
  const unknownA = Object.keys(BUILD_WEIGHTS.exotics).filter(n => aNames.size && !aNames.has(norm(n)));
  if (unknownW.length) problems.push(`exotic_weapons.csv: no exotic weapon named ${unknownW.map(n => `"${n}"`).join(", ")}`);
  if (unknownA.length) problems.push(`exotic_armor.csv: no exotic armor named ${unknownA.map(n => `"${n}"`).join(", ")}`);
  if (badTags.size) problems.push(`tags not in tag_points.csv (count 1 point): ${[...badTags].map(t => `"${t}"`).join(", ")}`);
  log(`Tag data loaded: ${Object.keys(BUILD_WEIGHTS.exw).length} exotic weapons, ${Object.keys(BUILD_WEIGHTS.exotics).length} exotic armor, ${Object.keys(BUILD_WEIGHTS.plugs).length} subclass plugs, ${Object.keys(SET_BONUSES).length} armor sets.`);
  if (problems.length) log("Tag data warnings: " + problems.join("; ") + ".");
}

function buildContext(exoticName) {
  const ex = exoticName ? WEIGHT_EXOTICS[norm(exoticName)] : null;
  return { tags: new Set(ex?.t || []), mentions: new Set((ex?.m || []).map(norm)), name: exoticName };
}

function plugWeight(h, ctx) {
  const p = WEIGHT_PLUGS[norm(plugName(h))];
  const base = p?.w || 1;
  let boost = 1;
  if (p && ctx) {
    const score = (p.t || []).reduce((sum, t) => sum + (ctx.tags.has(t) ? (BUILD_WEIGHTS.tagw[t] || 1) : 0), 0);
    boost *= 1 + Math.min(score, 6);
  }
  if (ctx && ctx.mentions.has(norm(plugName(h)))) boost *= 3;
  return base * Math.min(boost, 10);
}

function weightedPick(list, wf) {
  const ws = list.map(wf);
  const total = ws.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return pick(list);
  let r = Math.random() * total;
  for (let i = 0; i < list.length; i++) { r -= ws[i]; if (r <= 0) return list[i]; }
  return list[list.length - 1];
}

function weightedSample(list, n, wf) {
  const pool = list.slice(), out = [];
  while (out.length < n && pool.length) {
    const x = weightedPick(pool, wf);
    out.push(x);
    pool.splice(pool.indexOf(x), 1);
  }
  return out;
}

/* ---------- synergy rules (data/exotic_synergy.csv) ---------- */
const EL_NUM = { arc: 2, solar: 3, void: 4, stasis: 6, strand: 7, prismatic: "prism" };
const elementalOnly = els => els.filter(e => typeof e === "number");
const splitList = v => String(v || "").split(",").map(x => x.trim()).filter(Boolean);

function parseCSV(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

async function loadSheet() {
  try {
    const timed = url => {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 15000);
      return fetch(url, { signal: ctl.signal, cache: "no-cache" }).finally(() => clearTimeout(t));
    };
    let a, b;
    try { [a, b] = await Promise.all([timed(SHEET.synergy), timed(SHEET.focus)]); }
    catch (e) { throw new Error(e.name === "AbortError" ? "the file didn't load within 15 seconds" : "the download failed (" + e.message + ")"); }
    if (!a.ok) throw new Error(`${SHEET.synergy}: HTTP ${a.status}`);
    const synText = await a.text();
    window.sheetText = synText;
    const rows = parseCSV(synText);
    const head = (rows[0] || []).map(norm);
    const get = (r, name) => { const i = head.indexOf(norm(name)); return i >= 0 ? (r[i] || "").trim() : ""; };
    const sheet = {};
    for (const r of rows.slice(1)) {
      const name = get(r, "Exotic");
      if (!name) continue;
      sheet[norm(name)] = {
        name,
        elements: splitList(get(r, "Elements")).map(e => EL_NUM[norm(e)]).filter(Boolean),
        supers: splitList(get(r, "Supers")), grenades: splitList(get(r, "Grenades")),
        melees: splitList(get(r, "Melees")), aspects: splitList(get(r, "Aspects")),
        classAbilities: splitList(get(r, "Class abilities")), movement: splitList(get(r, "Movement")),
        prism: get(r, "Prismatic OK").toUpperCase(), forceEl: get(r, "Force element ability").toUpperCase(),
        prismNeeds: splitList(get(r, "Prismatic needs")), focus: splitList(get(r, "Focus")),
        weaponTypes: splitList(get(r, "Weapon types")), weapons: splitList(get(r, "Weapons")), excludedWeapons: splitList(get(r, "Excluded weapons")),
        forceWeapon: (get(r, "Force weapon") || get(r, "Force weapons")).toUpperCase() !== "N",
        weaponElement: splitList(get(r, "Weapon element")).map(norm),
        preferredAmmo: AMMO_BY_WORD[norm(get(r, "Preferred ammo"))] || 0,
        orWeapon: /^y/i.test(get(r, "Or weapon")),
        orWeaponShare: parseShare(get(r, "Or weapon share"), OR_WEAPON_SHARE),
        weaponChance: parseShare(get(r, "Weapon chance"), 0),
      };
    }
    state.sheet = sheet;
    if (b.ok) {
      for (const r of parseCSV(await b.text()).slice(1)) if ((r[0] || "").trim()) state.focusMap[norm(r[0])] = splitList(r[1]).map(norm);
    }
    log(`Synergy sheet loaded (${Object.keys(sheet).length} exotics, ${Object.keys(state.focusMap).length} focus mappings).`);
    $("sheetStatus").textContent = `Synergy sheet: loaded (${Object.keys(sheet).length} exotics, ${Object.keys(state.focusMap).length} focus mappings)`;
    $("sheetStatus").style.color = "";
  } catch (e) {
    state.sheet = null;
    log("Couldn't load your synergy sheet; rolling without synergy rules: " + e.message);
    $("sheetStatus").textContent = "Synergy sheet: NOT loaded — rolling without synergy rules (" + e.message + ")";
    $("sheetStatus").style.color = "var(--bad)";
  }
}

/* The rules for an exotic: its row in the synergy sheet, or null (no restriction) if it has none. */
function exoticRule(name) {
  if (!name) return null;
  return state.sheet?.[norm(name)] || null;
}

const hasReqs = r => [r.supers, r.grenades, r.melees, r.aspects].some(l => l.length);

/* Requirement groups for one subclass; each group must be met by at least one pick. */
function ruleGroups(rule, info) {
  const prism = info.element === "prism";
  const groups = [];
  const lists = prism && rule.prismNeeds.length ? rule.prismNeeds.map(x => [x]) : [rule.supers, rule.grenades, rule.melees, rule.aspects];
  for (const l of [...lists, rule.classAbilities, rule.movement]) if (l.length) groups.push({ label: l.join(" / "), names: new Set(l.map(norm)) });
  // Element-only rows: on Prismatic, make sure an ability of that element is equipped.
  const els = elementalOnly(rule.elements);
  if (prism && els.length && rule.forceEl !== "N" && !hasReqs(rule) && !rule.prismNeeds.length) {
    groups.push({ label: "a " + els.map(e => DMG_NAME[e]).join("/") + " grenade or melee", element: new Set(els), abilityOnly: true });
  }
  return groups;
}

/* Element of each grenade and melee, by name (from the Data Compendium), so Prismatic plugs resolve too. */
const ABILITY_EL = {"arcbolt grenade":2,"flashbang grenade":2,"touch of thunder":2,"flux grenade":2,"lightning grenade":2,"pulse grenade":2,"skip grenade":2,"storm grenade":2,"combination blow":2,"disorienting blow":2,"ballistic slam":2,"seismic strike":2,"thunderclap":2,"ball lightning":2,"chain lightning":2,"firebolt grenade":3,"touch of flame":3,"fusion grenade":3,"healing grenade":3,"incendiary grenade":3,"solar grenade":3,"swarm grenade":3,"thermite grenade":3,"tripmine grenade":3,"knife trick":3,"lightweight knife":3,"proximity explosive knife":3,"weighted throwing knife":3,"hammer strike":3,"throwing hammer":3,"celestial fire":3,"incinerator snap":3,"axion bolt":4,"chaos accelerant":4,"handheld supernova chaos accelerant":4,"magnetic grenade":4,"scatter grenade":4,"suppressor grenade":4,"void spike":4,"void wall":4,"vortex grenade":4,"phantom surge":4,"snare bomb":4,"shield bash":4,"shield throw":4,"pocket singularity":4,"coldsnap grenade":6,"touch of winter":6,"duskfield grenade":6,"glacier grenade":6,"shatter grenade":6,"withering blade":6,"shiver strike":6,"penumbral blast":6,"grapple":7,"mindspun invocation":7,"shackle grenade":7,"slicewire":7,"threadling grenade":7,"threaded spike":7,"frenzied blade":7,"arcane needle":7};
function plugMeets(h, g) {
  if (g.names) return g.names.has(norm(plugName(h)));
  const el = ABILITY_EL[norm(plugName(h))];
  return el ? g.element.has(el) : (["grenades", "melee"].includes(plugKind(h)) && g.element.has(plugElement(h)));
}

/* "Or weapon" rows: any subclass works as long as the row's weapon is also rolled (forced when the subclass doesn't meet the row). */
/* The answer per rule is remembered until something the weapon list depends on changes: the inventory (a new list on every
   profile load), the exotic weapon list, or the "unowned exotics" and "guaranteed double special" settings. */
const orReady = { ctx: null, byRule: new Map() };
function orWeaponReady(rule) {
  if (!rule?.orWeapon || !(rule.weaponTypes?.length || rule.weapons?.length)) return false;
  let off = "";
  try { off = localStorage.getItem("d2r_off_w") || ""; } catch { /* storage unavailable */ }
  const ctx = [state.items, state.postmaster, !!state.rules.unownedExotics, !!state.rules.guaranteedDoubleSpecial, off];
  if (!orReady.ctx || orReady.ctx.some((x, k) => x !== ctx[k])) { orReady.ctx = ctx; orReady.byRule = new Map(); }
  if (!orReady.byRule.has(rule)) {
    const need = { types: rule.weaponTypes.map(norm), names: rule.weapons.map(norm), excl: (rule.excludedWeapons || []).map(norm) };
    orReady.byRule.set(rule, weaponPool(state.rules, 0).some(i => meetsNeed(i, need)));
  }
  return orReady.byRule.get(rule) && orWeaponFitsTeam(rule);
}

/* Fireteam: the Or weapon must also fit beside the team's weapon (Gjallarhorn's legendary rocket launcher takes the Power
   slot Still Hunt needs). One weapon meeting both, or two in different slots whose ammo fits together (not two exotics).
   Remembered per team need; balancing runs without the team, so it never sees this. */
const orTeamFit = new WeakMap();
function orWeaponFitsTeam(rule) {
  const tn = teamNeed();
  if (!tn) return true;
  let byRule = orTeamFit.get(tn);
  if (!byRule) orTeamFit.set(tn, byRule = new Map());
  if (!byRule.has(rule)) {
    const rules = teamRules(), pool = weaponPool(rules, 0), sb = specialBuckets(pool);
    const need = { types: rule.weaponTypes.map(norm), names: rule.weapons.map(norm), excl: (rule.excludedWeapons || []).map(norm) };
    const teamW = pool.filter(tn.test), orW = pool.filter(i => meetsNeed(i, need));
    byRule.set(rule, orW.some(b => teamW.some(a => a === b
      || (a.def.bucket !== b.def.bucket && !(isExo(a) && isExo(b)) && ammoFits(rules, sb, [a], b)))));
  }
  return byRule.get(rule);
}

function subclassFits(rule, info) {
  if (!rule) return true;
  return strictSubclassFits(rule, info) || orWeaponReady(rule);
}

function strictSubclassFits(rule, info) {
  if (info.element === "prism") {
    const agnostic = !elementalOnly(rule.elements).length && !hasReqs(rule);
    if (rule.prism !== "Y" && !rule.elements.includes("prism") && !agnostic) return false;
  } else {
    const els = elementalOnly(rule.elements);
    if (rule.elements.includes("prism") && !els.length) return false;   // Prismatic only
    if (els.length && !els.includes(info.element)) return false;
  }
  const abilityPlugs = [...info.groups.supers, ...info.groups.abilities].flatMap(idx => info.choices(idx));
  const aspectPlugs = info.groups.aspects.flatMap(idx => info.choices(idx));
  return ruleGroups(rule, info).every(g => abilityPlugs.some(h => plugMeets(h, g)) || (!g.abilityOnly && aspectPlugs.some(h => plugMeets(h, g))));
}

/* Does this exotic's rule hold for the subclass exactly as rolled (its chosen abilities and aspects)? */
function fitsRolledSubclass(rule, sub) {
  if (!rule) return true;
  const info = sub.info;
  if (info.element === "prism") {
    const agnostic = !elementalOnly(rule.elements).length && !hasReqs(rule);
    if (rule.prism !== "Y" && !rule.elements.includes("prism") && !agnostic) return false;
  } else {
    const els = elementalOnly(rule.elements);
    if (rule.elements.includes("prism") && !els.length) return false;
    if (els.length && !els.includes(info.element)) return false;
  }
  const chosen = [...sub.abilities.map(a => a.hash), ...sub.aspects];
  return ruleGroups(rule, info).every(g => chosen.some(h => plugMeets(h, g)));
}

function synergyCandidates(infos, exoticName) {
  const rule = exoticRule(exoticName);
  if (!rule) return { cands: infos, rule: null };
  const cands = infos.filter(i => subclassFits(rule, i));
  if (cands.length) return { cands, rule };
  return { cands: infos, rule: null, why: `${exoticName}: none of your subclasses meet its synergy rules; subclass not constrained.` };
}

function synergyText(name) {
  const r = exoticRule(name);
  if (!r) return "";
  const parts = [];
  parts.push(r.elements.length ? r.elements.map(e => e === "prism" ? "Prismatic" : DMG_NAME[e]).join(", ") : "Any element");
  for (const l of [r.supers, r.grenades, r.melees, r.classAbilities, r.movement, r.aspects]) if (l.length) parts.push(l.join(" / "));
  if (!(r.elements.length === 1 && r.elements[0] === "prism")) parts.push(r.prism === "Y" || r.elements.includes("prism") || (!elementalOnly(r.elements).length && !hasReqs(r)) ? "Prismatic OK" : "No Prismatic");
  if (r.orWeapon) parts.push(`or any subclass with ${[...r.weaponTypes, ...r.weapons].join(" / ")}`);
  if (r.focus.length) parts.push("Focus: " + r.focus.join(", "));
  return parts.join(" · ");
}

/* Armor archetype names for the given items (from their sockets). */
const ARCHETYPE_NAMES = new Set(["brawler", "bulwark", "demolitionist", "grenadier", "gunner", "paragon", "powerhouse", "reaver", "siegebreaker", "skirmisher", "specialist"]);

async function armorArchetypes(items, quiet = false) {
  await ensureSocketData();
  const sd = state.socketData;
  const hashes = [...new Set(items.flatMap(i => (sd.sockets[i.id]?.sockets || []).map(x => x.plugHash).filter(Boolean)))];
  await fetchEntities("p", hashes, slimPlug);
  const out = {};
  const isArch = h => plugDef(h)?.ch === 778194869 || ARCHETYPE_NAMES.has(norm(plugName(h)));
  for (const i of items) {
    const h = (sd.sockets[i.id]?.sockets || []).map(x => x.plugHash).find(isArch);
    if (h) out[i.id] = norm(plugName(h));
  }
  const legend = items.filter(i => !isExo(i));
  const withSockets = legend.filter(i => sd.sockets[i.id]).length;
  const found = legend.filter(i => out[i.id]).length;
  const counts = {};
  for (const i of legend) if (out[i.id]) counts[out[i.id]] = (counts[out[i.id]] || 0) + 1;
  if (!quiet) log(`Archetypes: read sockets for ${withSockets} of ${legend.length} legendary pieces; ${found} have an archetype (${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}).`);
  return out;
}

/* ---------- mods ---------- */
const ARMOR_MODS_CATEGORY = 590099826;
const EL_WORD = { 1: "Kinetic", 2: "Arc", 3: "Solar", 4: "Void", 6: "Stasis", 7: "Strand" };
const elWord = d => EL_WORD[d] || "Kinetic";

/* The default mod layout, by slot, in priority order (later mods drop first if energy runs out). */
function wantedMods(weapons) {
  const prim = weapons.find(w => w.def.ammo === 1) || weapons[0];
  const spec = weapons.find(w => w.def.ammo === 2) || prim;
  const heavy = weapons.find(w => w.def.ammo === 3) || spec;
  const sameSH = spec && heavy && spec !== heavy && spec.dmg === heavy.dmg;
  return {
    [BUCKET.HELMET]: [`${elWord(prim.dmg)} Siphon`, "Heavy Ammo Scout", "Special Ammo Scout"],
    [BUCKET.GAUNTLETS]: [`${elWord(sameSH ? spec.dmg : prim.dmg)} Loader`, "Grenade Font", "Melee Font"],
    [BUCKET.CHEST]: ["Concussive Dampener", "Melee Damage Resistance", "Harmonic Resistance"],
    [BUCKET.LEGS]: [`${elWord(heavy.dmg)} Weapon Surge`, "Better Already", sameSH ? `${elWord(spec.dmg)} Scavenger` : `${elWord(spec.dmg)} Weapon Surge`],
    [BUCKET.CLASS]: ["Class Font", "Time Dilation", "Powerful Attraction"],
  };
}

async function armorSocketInfo(items) {
  await ensureSocketData();
  const sd = state.socketData;
  await fetchEntities("s", items.map(i => i.hash), d => ({
    e: (d.sockets?.socketEntries || []).map(s => ({ i: s.singleInitialItemHash || 0, t: s.socketTypeHash || 0, r: s.reusablePlugSetHash || 0, ri: (s.reusablePlugItems || []).map(p => p.plugItemHash) })),
    cats: (d.sockets?.socketCategories || []).map(c => ({ h: c.socketCategoryHash, idx: c.socketIndexes || [] })),
    h: 0,
  }));
  const defs = items.map(i => entCache.data["s" + i.hash]).filter(Boolean);
  const modIdx = d => d.cats.filter(c => c.h === ARMOR_MODS_CATEGORY).flatMap(c => c.idx);
  await fetchEntities("ps", defs.flatMap(d => modIdx(d).map(idx => d.e[idx].r)), d => (d.reusablePlugItems || []).map(p => p.plugItemHash), "DestinyPlugSetDefinition");
  await fetchEntities("st", defs.flatMap(d => modIdx(d).map(idx => d.e[idx].t)), d => (d.plugWhitelist || []).map(w => w.categoryHash), "DestinySocketTypeDefinition");
  // Unlocked mods: Bungie's "enabled" flag, as DIM uses for mods.
  const unlocked = setHash => {
    const out = new Set();
    let any = false;
    const add = list => { for (const p of list || []) { any = true; if (p.enabled) out.add(p.plugItemHash); } };
    add(sd.profilePlugs[setHash]);
    for (const c of Object.values(sd.charPlugs)) add(c?.plugs?.[setHash]);
    return any ? out : null;
  };
  const infos = items.map(item => {
    const def = entCache.data["s" + item.hash];
    if (!def) return null;
    const cur = (sd.sockets[item.id]?.sockets || []).map(x => x.plugHash || 0);
    const sockets = modIdx(def).map(idx => {
      const e = def.e[idx];
      const all = [...new Set([...(entCache.data["ps" + e.r] || []), ...e.ri])];
      const un = e.r ? unlocked(e.r) : null;
      return { idx, empty: e.i, wl: entCache.data["st" + e.t] || [], options: un ? all.filter(h => un.has(h)) : all };
    });
    return { item, cur, sockets };
  }).filter(Boolean);
  await fetchEntities("p", infos.flatMap(x => [...x.sockets.flatMap(sk => sk.options), ...x.cur]), slimPlug);
  return infos;
}

const STAT_MODS = ["Weapons", "Class", "Grenade", "Super", "Melee"]; // Health is never picked
const FOCUS_STAT_WEIGHT = 4;

/* Items in random order, each next one drawn with probability proportional to its weight. */
function weightedOrder(items, weight) {
  const left = items.map(x => ({ x, w: weight(x) })), out = [];
  while (left.length) {
    let r = Math.random() * left.reduce((s, o) => s + o.w, 0), k = 0;
    while (k < left.length - 1 && (r -= left[k].w) >= 0) k++;
    out.push(left.splice(k, 1)[0].x);
  }
  return out;
}

async function planMods(weapons, armor) {
  const wants = wantedMods(weapons);
  const exo = armor.find(isExo);
  const focus = new Set((exo ? state.sheet?.[norm(exo.def.name)]?.focus || [] : []).map(norm));
  const infos = await armorSocketInfo(armor);
  return infos.map(({ item, cur, sockets }) => {
    const want = wants[item.def.bucket] || [];
    const fits = (sk, h) => { const ch = plugDef(h)?.ch; return !sk.wl.length || !ch || sk.wl.includes(ch); };
    const candidates = name => sockets.map(sk => ({ sk, hash: sk.options.find(h => norm(plugDef(h)?.n || "") === norm(name) && fits(sk, h)) })).filter(x => x.hash);
    // Assign the most constrained mods first.
    const order = want.map((name, prio) => ({ name, prio, c: candidates(name) })).sort((a, b) => a.c.length - b.c.length);
    const used = new Set(), placed = [], missing = [];
    for (const w of order) {
      const pickC = w.c.find(x => !used.has(x.sk.idx));
      if (!pickC) { missing.push({ name: w.name, why: w.c.length ? "no free socket" : "not available on this piece or not unlocked" }); continue; }
      used.add(pickC.sk.idx);
      placed.push({ idx: pickC.sk.idx, hash: pickC.hash, name: w.name, prio: w.prio, cost: plugDef(pickC.hash)?.e || 0 });
    }
    // Energy. The stat socket (first) is filled last, so its current mod never counts against the other mods.
    // Old mods in other untouched sockets are cleared before any wanted mod is dropped.
    const cap = item.energyCap || 10;
    const cost = h => plugDef(h)?.e || 0;
    const first = sockets[0] && !used.has(sockets[0].idx) ? sockets[0] : null;
    const untouched = sockets.filter(sk => !used.has(sk.idx) && sk !== first);
    placed.sort((a, b) => a.prio - b.prio);
    let total = placed.reduce((sum, p) => sum + p.cost, 0) + untouched.reduce((sum, sk) => sum + cost(cur[sk.idx]), 0);
    for (const sk of [...untouched].sort((a, b) => cost(cur[b.idx]) - cost(cur[a.idx]))) {
      if (total <= cap) break;
      const c = cost(cur[sk.idx]);
      if (!c || !sk.empty) continue;
      total -= c;
      used.add(sk.idx);
      placed.push({ idx: sk.idx, hash: sk.empty, name: `remove ${plugName(cur[sk.idx])}`, prio: 100, cost: 0 });
    }
    for (let k = placed.length - 1; total > cap && k >= 0; k--) {
      if (placed[k].prio >= 100) continue;
      const [drop] = placed.splice(k, 1);
      total -= drop.cost;
      missing.push({ name: drop.name, why: `not enough energy (${cap})` });
    }
    // Stat mod in the first mod socket with whatever energy is left (full, else Minor): random per piece, weighted toward the exotic's Focus, never Health.
    if (first) {
      const curCost = cost(cur[first.idx]);
      const budget = cap - total;
      total += curCost;
      found: for (const stat of weightedOrder(STAT_MODS, st => focus.has(norm(st)) ? FOCUS_STAT_WEIGHT : 1)) {
        for (const name of [`${stat} Mod`, `Minor ${stat} Mod`]) {
          const h = first.options.find(x => norm(plugDef(x)?.n || "") === norm(name) && fits(first, x));
          const cost = h ? (plugDef(h)?.e || 0) : Infinity;
          if (h && cost <= budget) {
            used.add(first.idx);
            placed.push({ idx: first.idx, hash: h, name, prio: 99, cost });
            total += cost - curCost;
            break found;
          }
        }
      }
      // Nothing fits: empty the socket if its current mod would push the piece over its energy.
      if (!used.has(first.idx) && curCost > budget && first.empty) {
        used.add(first.idx);
        placed.push({ idx: first.idx, hash: first.empty, name: `remove ${plugName(cur[first.idx])}`, prio: 100, cost: 0 });
        total -= curCost;
      }
    }
    return { item, cur, placed, missing, empties: Object.fromEntries(sockets.map(sk => [sk.idx, sk.empty])) };
  });
}

async function applyMods(plans, cid) {
  const m = state.membership;
  const problems = [];
  for (const plan of plans) {
    const cur = plan.cur.slice();
    const changes = plan.placed.filter(p => cur[p.idx] !== p.hash)
      .map(p => ({ ...p, delta: p.cost - (plugDef(cur[p.idx])?.e || 0) }))
      .sort((a, b) => a.delta - b.delta); // free energy before spending it
    for (const ch of changes) {
      try {
        await socketGap();
        const res = await bungie("/Destiny2/Actions/Items/InsertSocketPlugFree/", {
          method: "POST",
          body: { plug: { socketIndex: ch.idx, socketArrayType: 0, plugItemHash: ch.hash }, itemId: plan.item.id, characterId: cid, membershipType: m.type },
        });
        const sockets = res?.item?.sockets?.data?.sockets;
        if (sockets) sockets.forEach((sk, i) => { cur[i] = sk.plugHash || 0; }); else cur[ch.idx] = ch.hash;
      } catch (e) {
        if (/SocketAlreadyHasPlug/i.test(e.message)) cur[ch.idx] = ch.hash;
        else ch.error = e.message;
      }
    }
    for (const p of plan.placed) {
      if (cur[p.idx] !== p.hash) problems.push(`${p.name} on ${plan.item.def.name}${changes.find(c => c.idx === p.idx)?.error ? ` (${changes.find(c => c.idx === p.idx).error})` : ""}`);
    }
    plan.cur = cur;
  }
  if (problems.length) log("Mods — not applied: " + problems.join("; "));
  else log("Mods applied.");
}

/* Or-weapon rows: share of rolls that take a subclass the row doesn't meet (and so require the weapon instead).
   "Or weapon share" in the sheet sets it per row: 20%, 0.2 and 20 all mean one roll in five. */
const OR_WEAPON_SHARE = 0.2;
function parseShare(v, dflt) {
  const t = String(v || "").trim();
  if (!t) return dflt;
  let x = parseFloat(t);
  if (isNaN(x)) return dflt;
  if (t.endsWith("%") || x > 1) x /= 100;
  return Math.min(1, Math.max(0, x));
}

/* Odds of each subclass for one exotic, given subclass weights w. For an Or-weapon row whose rule some subclasses meet,
   the ones that don't meet it share orWeaponShare of the rolls and the rest share what is left; otherwise odds follow w. */
function subclassOdds(rule, infos, w) {
  const wt = i => (w ? w.get(i) : 1) || 0;
  const norm1 = list => { const t = list.reduce((s, i) => s + wt(i), 0); return new Map(list.map(i => [i, t > 0 ? wt(i) / t : 1 / list.length])); };
  if (rule?.orWeapon && orWeaponReady(rule)) {
    const strict = infos.filter(i => strictSubclassFits(rule, i)), loose = infos.filter(i => !strict.includes(i));
    if (strict.length && loose.length) {
      const p = rule.orWeaponShare ?? OR_WEAPON_SHARE, out = new Map();
      for (const [i, x] of norm1(strict)) out.set(i, x * (1 - p));
      for (const [i, x] of norm1(loose)) out.set(i, x * p);
      return out;
    }
  }
  return norm1(infos);
}

/* The class's eligible exotic armor, each with the subclasses it works with. */
async function subclassOptions(cid, cls) {
  const infos = await getSubclassInfo(cid);
  const off = exoticOff("a");
  const names = [...new Set(state.items.filter(i => i.def.itemType === ITEMTYPE_ARMOR && i.def.classType === cls && isExo(i) && !off.has(i.def.name)).map(i => i.def.name))];
  if (!names.length) throw new Error(`No eligible exotic armor for ${CLASS_NAME[cls]} (check the exotic list).`);
  const options = names.map(n => ({ n, rule: exoticRule(n), infos: infos.filter(info => subclassFits(exoticRule(n), info)) })).filter(o => o.infos.length);
  return { infos, names, options };
}

async function pickSubclassAndExotic(cid, cls) {
  const { infos, names, options } = await subclassOptions(cid, cls);
  if (!options.length) { log("No exotic fits any subclass; rolling without synergy."); return { info: null, exotic: pick(names) }; }
  const o = pick(options);
  const w = balanceSubclassWeights(options, infos);
  log(`${o.n}: works with ${o.infos.map(i => i.s.def.name).join(", ")} (${options.length} of your exotics fit a subclass).`);
  const odds = subclassOdds(o.rule, o.infos, w);
  return { info: weightedPick(o.infos, i => odds.get(i)), exotic: o.n };
}

/* Subclass weights so that, with every exotic equally likely, each subclass comes up as evenly as your exotics allow.
   An exotic's subclass is drawn in proportion to these weights among the subclasses it works with, so
   subclass-agnostic exotics lean toward the subclasses few exotics support, and away from crowded ones (often Prismatic). */
function balanceSubclassWeights(options, infos) {
  const w = new Map(infos.map(i => [i, 1]));
  const target = 1 / infos.filter(i => options.some(o => o.infos.includes(i))).length;
  for (let it = 0; it < 200; it++) {
    const share = new Map(infos.map(i => [i, 0]));
    for (const o of options) {
      const odds = subclassOdds(o.rule, o.infos, w);
      for (const i of o.infos) share.set(i, share.get(i) + odds.get(i) / options.length);
    }
    for (const i of infos) if (share.get(i) > 0) w.set(i, w.get(i) * Math.sqrt(target / share.get(i)));
  }
  return w;
}

/* Everything except "Roll all" changes part of a build, so it needs a full build for the selected character first. */
const PARTIAL_ROLL_IDS = ["btnRollSubclass", "btnRollWeapons", "btnRollArmor", "btnRollArmorSub", "btnRollArtifact"];
const hasBuild = () => {
  const cid = selectedChar();
  return !!(cid && state.roll.subclass?.charId === cid && state.roll.weapons?.length && state.roll.armor?.length && state.roll.armorClass === selectedClass());
};
/* ---------- artifact ----------
   Rolled last, from what the build already has; it never changes the rest of the build.
   data/artifacts.csv: Artifact, Season, Elements, Weapon types (the artifact's focus).
   data/artifact_perks.csv: Artifact, Perk, Column (I / II / III), Tier, Tags, Weapon types, Weapon element, Weapon perks, Weapon champion, Subclass, Abilities, Boost.
   Which perk fits which slot comes from the artifact's own sockets (a slot lists the perks it takes), so the 2 / 3 / 2 slot layout
   and "a slot takes perks of its tier or lower" aren't written down here. A perk with Weapon types / Weapon element, Subclass or
   Abilities only rolls when the build meets them. */
const BUCKET_ARTIFACT = 1506418338;
const PC_ARTIFACT_PERK = 3878350949;      // plug category of artifact perks (DIM: PlugCategoryHashes.ArtifactPerks)
const ARTIFACT_TIER_POWER = 3;            // perk weight = tier weight ^ 3 × (1 + shared tag points, capped at 6): S 8, A 4.1, B 2.2, C 1, D 0.5
const ARTIFACT_FIT_POWER = 3;             // artifact weight = (average weight of its best perks × focus bonus) ^ 3
const ARTIFACT_FOCUS_BONUS = 0.25;        // per focus element / weapon type (artifacts.csv) the build has
const ART = { arts: {}, perks: {}, loaded: false };

async function loadArtifactData() {
  const text = {};
  try {
    for (const f of ["artifacts", "artifact_perks"]) {
      const res = await fetch(`data/${f}.csv`, { cache: "no-cache" });
      if (!res.ok) throw new Error(`data/${f}.csv: HTTP ${res.status}`);
      text[f] = await res.text();
    }
  } catch (e) { log("Couldn't load the artifact files; no artifact will roll: " + e.message); return; }
  const table = f => {
    const rows = parseCSV(text[f]).filter(r => r.some(c => c.trim()));
    const head = (rows.shift() || []).map(norm);
    return rows.map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] || "").trim()])));
  };
  const els = v => splitList(v).map(x => EL_BY_WORD[norm(x)] || (norm(x) === "prismatic" ? "prism" : 0)).filter(Boolean);
  const problems = [];
  ART.arts = {}; ART.perks = {};
  for (const r of table("artifacts")) if (r.artifact) ART.arts[norm(r.artifact)] = { name: r.artifact, els: els(r.elements), wt: splitList(r["weapon types"]) };
  for (const r of table("artifact_perks")) {
    if (!r.artifact || !r.perk) continue;
    const tw = BUILD_WEIGHTS.tiers?.[norm(r.tier)];
    if (tw == null) problems.push(`unknown tier "${r.tier}" (${r.perk})`);
    const abil = splitList(r.abilities).map(x => {
      const m = norm(x).match(/^(\w+) (grenade|melee|super|class)$/);
      return m && EL_BY_WORD[m[1]] ? { el: EL_BY_WORD[m[1]], slot: m[2] } : { name: norm(x) };
    });
    const tags = splitList(r.tags).map(norm);
    for (const t of tags) if (!(t in BUILD_WEIGHTS.tagw)) problems.push(`tag "${t}" not in tag_points.csv (${r.perk})`);
    (ART.perks[norm(r.artifact)] ||= {})[norm(r.perk)] = {
      name: r.perk, col: r.column, tw: tw ?? 1, tags,
      types: splitList(r["weapon types"]), els: els(r["weapon element"]).filter(e => e !== "prism"), wperks: splitList(r["weapon perks"]).map(norm),
      // "Super", "Grenade" or "Melee" in Weapon element: the weapon matches that rolled ability's element.
      elAbil: splitList(r["weapon element"]).map(norm).filter(x => ["super", "grenade", "melee"].includes(x)),
      wchamp: splitList(r["weapon champion"]).map(norm).filter(x => x in CHAMP_LABEL),
      boost: Number(r.boost) > 0 ? Number(r.boost) : 1,
      sub: els(r.subclass), abil,
    };
  }
  ART.loaded = true;
  log(`Artifact data loaded: ${Object.keys(ART.arts).length} artifacts, ${Object.values(ART.perks).reduce((s, p) => s + Object.keys(p).length, 0)} perks.`);
  if (problems.length) log("Artifact data warnings: " + problems.join("; ") + ".");
}

/* The character's artifacts with their perk slots: [{ item, name, icon, sockets: [{ idx, empty, options }], cur }].
   Read fresh from Bungie on each call (sockets included); definitions are cached like other lookups. */
async function loadArtifacts(cid) {
  const m = state.membership;
  log("Reading artifacts from Bungie…");
  const r = await bungie(`/Destiny2/${m.type}/Profile/${m.id}/?components=102,201,205,305`);
  const found = new Map();
  const add = (it, equipped) => {
    if (it.bucketHash !== BUCKET_ARTIFACT || !it.itemInstanceId) return;
    if (!found.has(it.itemHash) || equipped) found.set(it.itemHash, { id: it.itemInstanceId, hash: it.itemHash, owner: cid, equipped });
  };
  for (const it of r.profileInventory?.data?.items || []) add(it, false);
  for (const it of r.characterInventories?.data?.[cid]?.items || []) add(it, false);
  for (const it of r.characterEquipment?.data?.[cid]?.items || []) add(it, true);
  const items = [...found.values()];
  if (!items.length) return [];
  await fetchEntities("af", items.map(i => i.hash), d => ({
    n: d.displayProperties?.name || "", i: d.displayProperties?.icon || "",
    e: (d.sockets?.socketEntries || []).map(s => ({ i: s.singleInitialItemHash || 0, r: s.reusablePlugSetHash || 0, ri: (s.reusablePlugItems || []).map(p => p.plugItemHash) })),
  }));
  const defs = items.map(i => entCache.data["af" + i.hash]).filter(Boolean);
  await fetchEntities("ps", defs.flatMap(d => d.e.map(e => e.r)), d => (d.reusablePlugItems || []).map(p => p.plugItemHash), "DestinyPlugSetDefinition");
  await fetchEntities("p", defs.flatMap(d => d.e.flatMap(e => [e.i, ...e.ri, ...(entCache.data["ps" + e.r] || [])])), slimPlug);
  const sockets = r.itemComponents?.sockets?.data || {};
  return items.map(item => {
    const def = entCache.data["af" + item.hash];
    if (!def) return null;
    const slots = def.e.map((e, idx) => ({ idx, empty: e.i,
      options: [...new Set([...(entCache.data["ps" + e.r] || []), ...e.ri])].filter(h => plugDef(h)?.ch === PC_ARTIFACT_PERK && !isEmptyPlug(h)) }))
      .filter(s => s.options.length);
    return { item, name: def.n, icon: def.i, sockets: slots, cur: (sockets[item.id]?.sockets || []).map(x => x.plugHash || 0) };
  }).filter(a => a && a.sockets.length);
}

/* Artifacts per character, read once and kept until the inventory is reloaded (Refresh, or the check at the end of Equip, both
   make a new state.items), so a roll needs no profile read. applyArtifact always reads fresh and leaves its result here. */
const artCache = { items: null, byChar: new Map() };
function artCacheMap() {
  if (artCache.items !== state.items) { artCache.items = state.items; artCache.byChar = new Map(); }
  return artCache.byChar;
}
async function artifactsFor(cid) {
  const m = artCacheMap();
  if (!m.has(cid)) m.set(cid, await loadArtifacts(cid));
  return m.get(cid);
}

/* Does a set of perk hashes fit the slots (each perk in its own slot that takes it)? Returns slot index -> hash, or null.
   fixed: slot index -> hash to keep where possible. */
function matchPerks(sockets, hashes, fixed = {}) {
  const tryMatch = keep => {
    const at = {}, owner = {}, locked = new Set();   // slot idx -> hash, hash -> slot idx; locked: kept slots
    for (const s of sockets) {
      const h = keep[s.idx];
      if (h && hashes.includes(h) && owner[h] == null && s.options.includes(h)) { at[s.idx] = h; owner[h] = s.idx; locked.add(s.idx); }
    }
    const aug = (h, seen) => {
      for (const s of sockets) {
        if (!s.options.includes(h) || seen.has(s.idx) || locked.has(s.idx)) continue;
        seen.add(s.idx);
        if (at[s.idx] == null || aug(at[s.idx], seen)) { at[s.idx] = h; owner[h] = s.idx; return true; }
      }
      return false;
    };
    for (const h of hashes) if (owner[h] == null && !aug(h, new Set())) return null;
    return at;
  };
  return tryMatch(fixed) || (Object.keys(fixed).length ? tryMatch({}) : null);
}

/* What the build offers an artifact perk: subclass, abilities, weapons and tags. */
function artifactContext() {
  const cid = selectedChar();
  const sub = state.roll.subclass?.charId === cid ? state.roll.subclass : null;
  const weapons = state.roll.weapons || [];
  const tags = new Set(sub?.tags || []);
  for (const w of weapons) if (isExo(w)) for (const t of exwTags(w.def.name)) tags.add(t);
  return { sub, weapons, tags, prism: !!sub && isPrismaticRoll(sub), subEl: sub ? (isPrismaticRoll(sub) ? "prism" : sub.info?.element) : 0 };
}

function perkMeets(p, ctx) {
  if (p.types.length || p.els.length || p.elAbil.length || p.wperks.length || p.wchamp.length) {
    const abilEls = p.elAbil.map(rolledAbilityElement).filter(Boolean);
    if (p.elAbil.length && !abilEls.length) return false;
    const ok = ctx.weapons.some(i => (!p.types.length || p.types.some(t => weaponTypeKey(t) === weaponTypeKey(i.def.typeName || "")))
      && (!p.els.length || p.els.includes(i.dmg)) && (!abilEls.length || abilEls.includes(i.dmg))
      && (!p.wperks.length || weaponHasPerk(i, p.wperks)) && (!p.wchamp.length || p.wchamp.some(c => champsOf(i).has(c))));
    if (!ok) return false;
  }
  if (p.sub.length && !p.sub.includes(ctx.subEl)) return false;
  if (p.abil.length) {
    const abil = ctx.sub?.abilities || [];
    const ok = p.abil.some(a => a.name ? abil.some(x => norm(plugName(x.hash)) === a.name)
      : rolledAbilityElement(a.slot === "class" ? "subclass" : a.slot) === a.el);
    if (!ok) return false;
  }
  return true;
}

/* A plugged perk or frame on the weapon, by name (e.g. Micro-Missile Frame). Weapons to pull from Collections have none to read. */
function weaponHasPerk(i, names) {
  const socks = state.socketData?.sockets?.[i.id]?.sockets || [];
  return socks.some(({ plugHash: h }) => h && names.includes(norm(plugName(h))));
}

function perkWeight(p, tags) {
  const pts = p.tags.reduce((s, t) => s + (tags.has(t) ? (BUILD_WEIGHTS.tagw[t] || 1) : 0), 0);
  return Math.pow(p.tw, ARTIFACT_TIER_POWER) * (1 + Math.min(pts, 6)) * (p.boost || 1);
}

/* Perks for one artifact: weighted picks one at a time, each keeping the set placeable; each pick's tags count for the next.
   best = true takes the heaviest perk each time (used to judge how well the artifact fits). */
function pickArtifactPerks(art, ctx, best = false) {
  const table = ART.perks[norm(art.name)] || {};
  const unknown = new Set();
  const all = [...new Set(art.sockets.flatMap(s => s.options))].map(h => {
    const p = table[norm(plugName(h))];
    if (!p) unknown.add(plugName(h));
    return { h, p: p || { name: plugName(h), tw: 1, tags: [], types: [], els: [], elAbil: [], wperks: [], wchamp: [], sub: [], abil: [], boost: 1 } };
  }).filter(x => perkMeets(x.p, ctx));
  const tags = new Set(ctx.tags), chosen = [];
  while (chosen.length < art.sockets.length) {
    const hs = chosen.map(x => x.h);
    const cands = all.filter(x => !hs.includes(x.h) && matchPerks(art.sockets, [...hs, x.h]));
    if (!cands.length) break;
    const w = x => perkWeight(x.p, tags);
    const next = best ? cands.reduce((a, b) => (w(b) > w(a) ? b : a)) : weightedPick(cands, w);
    chosen.push({ ...next, w: w(next) });
    for (const t of next.p.tags) tags.add(t);
  }
  return { chosen, unknown };
}

function artifactWeight(art, ctx) {
  const { chosen } = pickArtifactPerks(art, ctx, true);
  if (!chosen.length) return 0;
  const fit = chosen.reduce((s, x) => s + x.w, 0) / art.sockets.length;
  const focus = ART.arts[norm(art.name)];
  let matches = 0;
  if (focus) {
    if (ctx.subEl && focus.els.includes(ctx.subEl)) matches++;
    const types = new Set(ctx.weapons.map(i => weaponTypeKey(i.def.typeName || "")));
    for (const t of focus.wt) if (types.has(weaponTypeKey(t))) matches++;
  }
  return Math.pow(fit * (1 + ARTIFACT_FOCUS_BONUS * matches), ARTIFACT_FIT_POWER);
}

async function rollArtifact(cid) {
  if (!ART.loaded) return null;
  const arts = await artifactsFor(cid);
  if (!arts.length) { log("No artifacts found on this character."); return null; }
  const ctx = artifactContext();
  const ws = new Map(arts.map(a => [a, artifactWeight(a, ctx)]));
  const art = weightedPick(arts.filter(a => ws.get(a) > 0), a => ws.get(a));
  if (!art) { log("No artifact perks fit this build."); return null; }
  const { chosen, unknown } = pickArtifactPerks(art, ctx);
  if (unknown.size) log(`${art.name}: perks not in artifact_perks.csv (tier C, no tags): ${[...unknown].join(", ")}.`);
  const fixed = {};
  for (const s of art.sockets) if (art.cur[s.idx]) fixed[s.idx] = art.cur[s.idx];
  const at = matchPerks(art.sockets, chosen.map(x => x.h), fixed) || {};
  const perks = art.sockets.filter(s => at[s.idx]).map(s => {
    const x = chosen.find(c => c.h === at[s.idx]);
    return { idx: s.idx, hash: at[s.idx], name: x.p.name, col: x.p.col || "" };
  });
  if (perks.length < art.sockets.length) log(`${art.name}: only ${perks.length} of ${art.sockets.length} slots have a perk that fits this build.`);
  return { charId: cid, art, perks };
}

/* Equip the artifact if needed, then plug the perks. Perks already in their slot stay; a wanted perk sitting in another slot is
   cleared out of it first, since a perk can only be in one slot. */
async function applyArtifact(roll, cid) {
  const m = state.membership;
  const problems = [];
  const fresh = await loadArtifacts(cid);
  artCacheMap().set(cid, fresh);
  const art = fresh.find(a => a.item.hash === roll.art.item.hash) || roll.art;
  if (!art.item.equipped) {
    try {
      await bungie("/Destiny2/Actions/Items/EquipItem/", { method: "POST", body: { itemId: art.item.id, characterId: cid, membershipType: m.type } });
      art.item.equipped = true;
    } catch (e) { problems.push(`${art.name} not equipped (${e.message})`); return problems; }
  }
  const cur = art.cur.slice();
  const want = Object.fromEntries(roll.perks.map(p => [p.idx, p.hash]));
  const errors = {};
  const insert = async (idx, hash) => {
    try {
      await socketGap();
      const res = await bungie("/Destiny2/Actions/Items/InsertSocketPlugFree/", {
        method: "POST",
        body: { plug: { socketIndex: idx, socketArrayType: 0, plugItemHash: hash }, itemId: art.item.id, characterId: cid, membershipType: m.type },
      });
      const sk = res?.item?.sockets?.data?.sockets;
      if (sk) sk.forEach((x, i) => { cur[i] = x.plugHash || 0; }); else cur[idx] = hash;
    } catch (e) {
      if (/SocketAlreadyHasPlug/i.test(e.message)) cur[idx] = hash; else errors[idx] = e.message;
    }
  };
  const wanted = new Set(Object.values(want));
  for (const s of art.sockets) {
    if (cur[s.idx] && wanted.has(cur[s.idx]) && want[s.idx] !== cur[s.idx] && s.empty) await insert(s.idx, s.empty);
  }
  for (const [idx, h] of Object.entries(want)) if (cur[idx] !== h) await insert(+idx, h);
  for (const p of roll.perks) if (cur[p.idx] !== p.hash) problems.push(`${p.name}${errors[p.idx] ? ` (${errors[p.idx]})` : ""}`);
  roll.cur = cur;
  art.cur = cur.slice(); // the cached artifact now shows the perks as applied
  if (problems.length) log("Artifact — not applied: " + problems.join("; "));
  else log(`Artifact applied: ${art.name}.`);
  return problems;
}

async function rerollArtifact() {
  if (!state.rules.artifact) { state.roll.artifact = null; return; }
  try { state.roll.artifact = await rollArtifact(selectedChar()); }
  catch (e) { state.roll.artifact = null; log("Couldn't roll the artifact: " + e.message); }
}

function requireBuild() { if (!hasBuild()) throw new Error('Roll a full build first ("Roll all").'); }

async function rerollOne(bucket) {
  requireBuild();
  await ensureChampData();
  await ensureTogetherForever();
  await ensureWeaponBalance(selectedChar(), selectedClass());
  state.roll.weapons = rerollWeaponSlotPaired(teamRules(), await weaponElement(selectedChar()), bucket, allNeeds());
  if (state.rules.mods && state.roll.armor) {
    try { state.roll.mods = await planMods(state.roll.weapons, state.roll.armor); }
    catch (e) { log("Couldn't plan mods: " + e.message); }
  }
  await rerollArtifact();
  renderRoll();
}

async function doRoll({ subclass, weapons, armor }) {
  if (!(subclass && weapons && armor === true)) requireBuild();
  await ensureChampData();
  await ensureTogetherForever();
  await ensureAbilityBalance(selectedChar(), selectedClass());
  await ensureWeaponBalance(selectedChar(), selectedClass());
  const cid = selectedChar();
  const cls = selectedClass();
  const rules = teamRules();
  let armorExotic = null;
  if (armor === "only" && state.roll.subclass && state.roll.subclass.charId === cid) {
    // Keep the subclass as rolled; pick an exotic that works with it.
    const sub = state.roll.subclass;
    const off = exoticOff("a");
    const names = [...new Set(state.items.filter(i => i.def.itemType === ITEMTYPE_ARMOR && i.def.classType === cls && isExo(i) && !off.has(i.def.name)).map(i => i.def.name))];
    const weaponsOK = n => {
      const r = exoticRule(n);
      const need = r && r.forceWeapon !== false && (r.weaponTypes?.length || r.weapons?.length) ? { types: r.weaponTypes.map(norm), names: r.weapons.map(norm), excl: (r.excludedWeapons || []).map(norm) } : null;
      return !need || !state.roll.weapons || state.roll.weapons.some(i => meetsNeed(i, need));
    };
    let exact = names.filter(n => fitsRolledSubclass(exoticRule(n), sub) || orWeaponReady(exoticRule(n)));
    if (exact.some(weaponsOK)) exact = exact.filter(weaponsOK);
    let exotic;
    if (exact.length) {
      exotic = pick(exact);
    } else {
      const loose = names.filter(n => subclassFits(exoticRule(n), sub.info));
      if (!loose.length) throw new Error(`No eligible exotic works with ${sub.info.s.def.name}.`);
      exotic = pick(loose);
      log(`No exotic fits ${sub.info.s.def.name} as rolled; re-rolling its abilities and aspects for ${exotic}.`);
      state.roll.subclass = await rollSubclass(cid, exotic, sub.info);
    }
    armorExotic = exotic;
  } else if (armor) {
    const { info, exotic } = await pickSubclassAndExotic(cid, cls);
    armorExotic = exotic;
    state.roll.subclass = await rollSubclass(cid, exotic, info);
  } else if (subclass) {
    const exo = state.roll.armorClass === cls ? (state.roll.armor || []).find(isExo) : null;
    state.roll.subclass = await rollSubclass(cid, exo?.def.name);
  }
  if (armorExotic) {
    // Only the exotic until weapons are known (weapon needs read it); the legendaries come after.
    state.roll.armor = [pick(state.items.filter(i => isExo(i) && i.def.itemType === ITEMTYPE_ARMOR && i.def.classType === cls && i.def.name === armorExotic))];
    state.roll.armorClass = cls;
  }
  const E = await weaponElement(cid);
  if (E && (weapons || state.roll.weapons)) log(`Monochromatic: ${DMG_NAME[E]}.`);
  if (!weapons && E && state.roll.weapons && !state.roll.weapons.every(i => elementOK(i.def.bucket, i.dmg, E))) {
    log("Weapons don't match the new subclass element; rerolling weapons.");
    weapons = true;
  }
  if (weapons) state.roll.weapons = rollWeaponsNeeds(rules, E, rollNeed(rules, E));
  else if (armor || subclass) ensureWeaponNeed(rules, E);
  if (armorExotic) state.roll.armor = await rollArmor(rules, cls, armorExotic);
  state.roll.mods = null;
  if (rules.mods && state.roll.weapons && state.roll.armor) {
    try { state.roll.mods = await planMods(state.roll.weapons, state.roll.armor); }
    catch (e) { log("Couldn't plan mods: " + e.message); }
  }
  await rerollArtifact(); // last: it fits whatever the build now is
  renderRoll();
}


/* ---------- page hooks for core.js ---------- */
PAGE.updateButtons = busyNow => {
  const ok = hasBuild();
  for (const id of PARTIAL_ROLL_IDS) {
    const b = $(id);
    if (!b) continue;
    b.disabled = busyNow || !ok;
    b.title = ok ? "" : 'Roll a full build first ("Roll all").';
  }
  for (const el of document.querySelectorAll("[data-reroll]")) el.disabled = busyNow || !ok;
};
/* Weapon picks weigh each name by synergy; the complete search tries names in weighted order. */
PAGE.pickWeapon = (cands, need) => pickByNameWeighted(cands, buildTags(), need?.prefer);
PAGE.weaponSearchOrder = pool => {
  const tags = buildTags(), byName = groupByName(pool);
  const nameW = n => Math.max(...(byName.get(n) || []).map(i => weaponWeight(i, tags)));
  return names => weightedSample(names, names.length, nameW);
};

PAGE.renderExtra = () => {
  renderArtifact();
  const mt = $("modTable"); mt.replaceChildren();
  for (const plan of state.roll.mods || []) {
    const tr = document.createElement("tr");
    const a = document.createElement("td"); a.className = "label"; a.textContent = SLOT_NAME[plan.item.def.bucket];
    const b = document.createElement("td"); b.className = "icons";
    for (const p of plan.placed.slice().sort((x, y) => x.idx - y.idx)) {
      const span = document.createElement("span");
      span.style.marginRight = "14px";
      span.style.whiteSpace = "nowrap";
      if (plugDef(p.hash)?.i) { const img = document.createElement("img"); img.src = BUNGIE + plugDef(p.hash).i; img.alt = ""; span.append(img); }
      span.append(document.createTextNode(p.name));
      b.append(span);
    }
    if (plan.missing.length) {
      const d = document.createElement("div");
      d.className = "missing";
      d.textContent = "Skipped: " + plan.missing.map(x => `${x.name} (${x.why})`).join("; ");
      b.append(d);
    }
    tr.append(a, b);
    mt.append(tr);
  }
};

function renderArtifact() {
  const t = $("artifactTable"); t.replaceChildren();
  const a = state.roll.artifact;
  showFromEquipped("artifactTable", isFromEquipped("artifact") && a.charId === selectedChar());
  if (!a || a.charId !== selectedChar()) return;
  const row = (label, hash, text) => {
    const tr = document.createElement("tr");
    const l = document.createElement("td"); l.className = "label"; l.textContent = label;
    const v = document.createElement("td"); v.className = "icons";
    const icon = hash ? plugDef(hash)?.i : a.art.icon;
    if (icon) { const img = document.createElement("img"); img.src = BUNGIE + icon; img.alt = ""; v.append(img); }
    v.append(document.createTextNode(text));
    tr.append(l, v); t.append(tr);
  };
  row("Artifact", 0, a.art.name);
  for (const p of a.perks) row(`Perk${p.col ? " (" + p.col + ")" : ""}`, p.hash, p.name);
}

/* The equipped subclass (shown before anything is rolled) gets the tags rollSubclass would give it: the exotic armor's,
   then its aspects' and fragments'. */
PAGE.equippedSubclass = sub => {
  const exo = state.roll.armorClass === selectedClass() ? (state.roll.armor || []).find(isExo) : null;
  const tags = buildContext(exo?.def.name).tags;
  for (const h of [...sub.aspects, ...sub.fragments]) for (const t of WEIGHT_PLUGS[norm(plugName(h))]?.t || []) tags.add(t);
  sub.tags = [...tags];
};

/* The equipped artifact and its plugged perks, in the shape rollArtifact returns. */
PAGE.fillExtra = async cid => {
  const a = state.roll.artifact;
  if (a && a.charId === cid && !isFromEquipped("artifact")) return;
  state.roll.artifact = state.fromEquipped.artifact = null;
  if (!state.rules.artifact) return;
  let art = null;
  try { art = (await artifactsFor(cid)).find(x => x.item.equipped) || null; }
  catch (e) { log("Couldn't read the equipped artifact: " + e.message); }
  if (!art || state.roll.artifact) return;
  const table = ART.perks[norm(art.name)] || {};
  const perks = art.sockets.filter(s => art.cur[s.idx] && s.options.includes(art.cur[s.idx])).map(s => {
    const h = art.cur[s.idx], p = table[norm(plugName(h))];
    return { idx: s.idx, hash: h, name: p?.name || plugName(h), col: p?.col || "" };
  });
  state.roll.artifact = state.fromEquipped.artifact = { charId: cid, art, perks };
};
PAGE.rolledExtra = () => !!(state.roll.artifact && state.roll.artifact.charId === selectedChar() && !isFromEquipped("artifact"));

/* Then the artifact, then mods, after weapons, armor and subclass. The artifact is left alone while it shows what's equipped. */
PAGE.equipExtra = (cid, cls, toast) => {
  const art = state.rules.artifact && state.roll.artifact?.charId === cid && !isFromEquipped("artifact") ? state.roll.artifact : null;
  const mods = state.rules.mods && state.roll.mods && state.roll.armorClass === cls;
  if (!art && !mods) return null;
  if (art) toast.icons([{ key: "artifact", icon: art.art.icon, name: art.art.name }, ...art.perks.map(p => ({ key: "art:" + p.idx, icon: plugDef(p.hash)?.i, name: p.name }))]);
  if (mods) toast.icons(state.roll.mods.flatMap(plan => plan.placed.map(pl => ({ key: "mod:" + plan.item.id + ":" + pl.idx, icon: plugDef(pl.hash)?.i, name: pl.name }))));
  return async problems => {
    if (art) {
      toast.phase("Applying artifact");
      let ap;
      try { ap = await applyArtifact(art, cid); } catch (e) { ap = [e.message]; }
      toast.mark("artifact", !ap.some(p => p.includes("not equipped")));
      for (const p of art.perks) toast.mark("art:" + p.idx, (art.cur || [])[p.idx] === p.hash);
      problems.push(...ap.map(p => "Artifact: " + p));
    }
    if (!mods) return;
    toast.phase("Applying mods");
    try { await applyMods(state.roll.mods, cid); } catch (e) { problems.push("Mods: " + e.message); }
    for (const plan of state.roll.mods) for (const pl of plan.placed) {
      const ok = (plan.cur || [])[pl.idx] === pl.hash;
      toast.mark("mod:" + plan.item.id + ":" + pl.idx, ok);
      if (!ok) problems.push(`${pl.name} on ${plan.item.def.name}`);
    }
  };
};


/* Loads the data files Smart Build reads on every page load. Pass to init(). */
async function smartInit() {
  await loadTagData();
  await loadArtifactData();
  log("Loading your synergy sheet…");
  await loadSheet();
}
