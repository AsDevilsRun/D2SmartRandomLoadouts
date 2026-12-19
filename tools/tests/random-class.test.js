// Rule "Random class": Roll all / Roll build picks a class evenly among the account's classes, then that class's most
// recently played character, and switches the Character dropdown to it. Partial rolls don't switch.
const { load, waitIdle } = require("./harness");
const assert = require("assert");
let failed = 0;
async function t(name, fn) {
  try { await fn(); console.log("PASS", name); }
  catch (e) { failed++; console.log("FAIL", name, "\n   ", e.stack.split("\n").slice(0, 3).join("\n    ")); }
}

// C1 Titan (from the harness), C2 Hunter (older), C3 Warlock, C4 Hunter (most recent Hunter).
const addChars = h => h.ev(`
  Object.assign(state.characters, {
    C2: { classType: 1, light: 2000, dateLastPlayed: "2025-01-01" },
    C3: { classType: 2, light: 2000, dateLastPlayed: "2025-06-01" },
    C4: { classType: 1, light: 2000, dateLastPlayed: "2025-12-01" },
  });
  populateChars();
  $("charSelect").value = "C1";`);

(async () => {
  for (const page of ["index.html", "build.html"]) {
    await t(`${page}: Random class is off by default and then never switches`, async () => {
      const h = await load(page);
      addChars(h);
      assert.equal(h.ev(`!!state.rules.randomClass`), false);
      for (let k = 0; k < 50; k++) h.ev(`pickRandomClass()`);
      assert.equal(h.ev(`selectedChar()`), "C1");
    });

    await t(`${page}: Random class picks each class about 1 in 3, Hunter always the latest Hunter`, async () => {
      const h = await load(page);
      addChars(h);
      const n = 3000;
      const counts = JSON.parse(h.ev(`
        state.rules.randomClass = true;
        const c = {};
        for (let k = 0; k < ${n}; k++) { pickRandomClass(); c[selectedChar()] = (c[selectedChar()] || 0) + 1; }
        JSON.stringify(c)`));
      assert.equal(counts.C2, undefined, "older Hunter never picked");
      for (const cid of ["C1", "C3", "C4"]) {
        const r = (counts[cid] || 0) / n;
        assert.ok(Math.abs(r - 1 / 3) < 0.04, `${cid}: ${r}`);
      }
    });

    await t(`${page}: Random class with one class does nothing`, async () => {
      const h = await load(page);
      h.ev(`state.rules.randomClass = true; pickRandomClass();`);
      assert.equal(h.ev(`selectedChar()`), "C1");
      assert.doesNotMatch(h.log(), /Random class:/);
    });

    await t(`${page}: switching clears the other character's subclass and armor`, async () => {
      const h = await load(page);
      addChars(h);
      h.ev(`state.rules.randomClass = true;
        state.roll.subclass = { charId: "C1" }; state.roll.armor = []; state.roll.armorClass = 0;
        let g = 0; while (selectedChar() === "C1" && g++ < 200) pickRandomClass();`);
      assert.notEqual(h.ev(`selectedChar()`), "C1");
      assert.equal(h.ev(`state.roll.subclass`), null);
      assert.equal(h.ev(`state.roll.armor`), null);
    });

    await t(`${page}: Roll button switches class; Roll weapons doesn't`, async () => {
      const h = await load(page);
      addChars(h);
      h.ev(`state.rules.randomClass = true`);
      const seen = new Set();
      for (let k = 0; k < 15; k++) {
        h.w.document.getElementById("btnRollAll").click();
        await waitIdle(h.w);
        seen.add(h.ev(`selectedChar()`));
      }
      assert.ok(seen.size >= 2, [...seen].join());
      assert.match(h.log(), /Random class: (Titan|Hunter|Warlock)\./);
      if (page === "index.html") {
        h.ev(`$("charSelect").value = "C1"`);
        for (let k = 0; k < 10; k++) { h.w.document.getElementById("btnRollWeapons").click(); await waitIdle(h.w); }
        assert.equal(h.ev(`selectedChar()`), "C1");
      }
    });
  }
  console.log(failed ? `${failed} FAILED` : "ALL PASSED");
  process.exit(failed ? 1 : 0);
})();
