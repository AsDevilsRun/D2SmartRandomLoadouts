// Every page that loads a shared script (core.js, smart.js) must load the same ?v=N, and N must change whenever the script
// changes: browsers keep these scripts for up to 10 minutes, so a new page with an old cached script (or the reverse) breaks.
// fixtures/script_versions.json records each script's version and a hash of it; when a script changes, bump ?v= on every
// page that loads it and update the fixture to match.
const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const REPO = path.resolve(__dirname, "..", "..");
const read = f => fs.readFileSync(path.join(REPO, f), "utf8");
const PAGES = fs.readdirSync(REPO).filter(f => f.endsWith(".html"));
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "script_versions.json"), "utf8"));

try {
  for (const [script, want] of Object.entries(fixture)) {
    const re = new RegExp(script.replace(".", "\\.") + "(\\?v=(\\d+))?\"", "g");
    const loads = PAGES.map(p => [p, [...read(p).matchAll(re)]]).filter(([, m]) => m.length);
    assert.ok(loads.length, `no page loads ${script}`);
    const versions = loads.map(([p, m]) => {
      assert.equal(m.length, 1, `${p}: expected one ${script} reference, found ${m.length}`);
      assert.ok(m[0][2], `${p}: loads ${script} without ?v=`);
      return [p, Number(m[0][2])];
    });
    const [p0, v] = versions[0];
    for (const [p, x] of versions) assert.equal(x, v, `${p0} loads ${script}?v=${v} but ${p} loads v=${x}`);
    // Line endings don't count, so a checkout with CRLF matches one with LF.
    const hash = crypto.createHash("sha256").update(read(script).replace(/\r\n/g, "\n")).digest("hex").slice(0, 16);
    const pages = versions.map(([p]) => p).join(", ");
    if (hash !== want.hash) {
      assert.notEqual(v, want.version, `${script} changed: bump ?v= on ${pages} and update the fixture (version ${v + 1}, hash ${hash})`);
      assert.fail(`${script} changed and ${pages} load v=${v}: update fixtures/script_versions.json to "${script}": {"version": ${v}, "hash": "${hash}"}`);
    }
    assert.equal(v, want.version, `${script} is unchanged but ${pages} load v=${v}, not v=${want.version}: update the fixture`);
  }
  console.log("OK");
} catch (e) {
  console.log("FAIL", e.message);
  process.exit(1);
}
