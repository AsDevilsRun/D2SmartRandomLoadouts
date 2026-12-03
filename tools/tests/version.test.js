// Both pages must load the same core.js?v=N, and N must change whenever core.js changes: browsers keep core.js for up to
// 10 minutes, so a new page with an old cached core.js (or the reverse) breaks. fixtures/core_version.json records the
// version and a hash of core.js; when core.js changes, bump ?v= on both pages and update the fixture to match.
const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const REPO = path.resolve(__dirname, "..", "..");
const read = f => fs.readFileSync(path.join(REPO, f), "utf8");
const versionOf = page => {
  const m = [...read(page).matchAll(/core\.js\?v=(\d+)/g)].map(x => Number(x[1]));
  assert.equal(m.length, 1, `${page}: expected one core.js?v= reference, found ${m.length}`);
  return m[0];
};
// Line endings don't count, so a checkout with CRLF matches one with LF.
const hash = crypto.createHash("sha256").update(read("core.js").replace(/\r\n/g, "\n")).digest("hex").slice(0, 16);
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "core_version.json"), "utf8"));

try {
  const vi = versionOf("index.html"), vb = versionOf("build.html");
  assert.equal(vi, vb, `index.html loads core.js?v=${vi} but build.html loads v=${vb}`);
  if (hash !== fixture.hash) {
    assert.notEqual(vb, fixture.version, `core.js changed: bump ?v= on both pages and update the fixture (version ${vb + 1}, hash ${hash})`);
    assert.fail(`core.js changed and the pages load v=${vb}: update fixtures/core_version.json to {"version": ${vb}, "hash": "${hash}"}`);
  }
  assert.equal(vb, fixture.version, `core.js is unchanged but the pages load v=${vb}, not v=${fixture.version}: update the fixture`);
  console.log("OK");
} catch (e) {
  console.log("FAIL", e.message);
  process.exit(1);
}
