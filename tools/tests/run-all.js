// Runs every *.test.js in this folder in turn (works on Windows, macOS and Linux): `npm test`.
// Prints each file's PASS / FAIL / OK lines and stops with exit code 1 at the first file that fails.
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const files = fs.readdirSync(__dirname).filter(f => f.endsWith(".test.js")).sort();
for (const f of files) {
  console.log("== " + f);
  const r = spawnSync(process.execPath, [path.join(__dirname, f)], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const lines = (r.stdout || "").split(/\r?\n/).filter(l => /^(PASS|FAIL|OK|ALL PASSED)/.test(l));
  for (const l of lines) console.log(l);
  if (r.status !== 0 || !lines.length || lines.some(l => l.startsWith("FAIL"))) {
    if (r.stderr) console.log(r.stderr.trim());
    console.log(`FAIL ${f} (exit ${r.status})`);
    process.exit(1);
  }
}
console.log(`ALL ${files.length} FILES PASSED`);
