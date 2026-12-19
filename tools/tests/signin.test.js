// 90-day sign-in: with CONFIG.clientSecret the app is a confidential client (as DIM is). The code exchange sends the
// secret, the token carries a refresh token, an expired or refused access token is renewed (one refresh at a time,
// one retry), a refused refresh token shows the sign-in button, and a refresh that can't reach Bungie keeps the token.
const { load, waitIdle } = require("./harness");
const assert = require("assert");
let failed = 0;
async function t(name, fn) {
  try { await fn(); console.log("PASS", name); }
  catch (e) { failed++; console.log("FAIL", name, "\n   ", e.stack.split("\n").slice(0, 3).join("\n    ")); }
}

const DAY = 864e5;
// Token endpoint that issues access token "A<n>" and refresh token "R<n>" on every call, and records each request.
function issuer(seen) {
  let n = 0;
  return body => {
    seen.push(Object.fromEntries(body));
    n++;
    return { status: 200, body: { access_token: "A" + n, expires_in: 3600, refresh_token: "R" + n, refresh_expires_in: 7776000, membership_id: "1" } };
  };
}
const token = (h) => JSON.parse(h.w.localStorage.getItem("d2r_token"));
const signinShown = h => !h.w.document.getElementById("signin").hidden;
const refresh = async h => { h.w.document.getElementById("btnRefresh").click(); await waitIdle(h.w); };
const withRefresh = (over = {}) => ({ access: "old", expires: Date.now() + 3600e3, refresh: "R0", refreshExpires: Date.now() + 80 * DAY, ...over });

(async () => {
  await t("code exchange sends the client secret and stores the refresh token", async () => {
    const seen = [];
    const h = await load("index.html", { tokenEndpoint: issuer(seen) });
    h.ev(`CONFIG.clientSecret = "sec"; localStorage.setItem("d2r_oauth_state", JSON.stringify("S")); history.replaceState(null, "", "?code=C1&state=S")`);
    await h.ev(`handleRedirect()`);
    assert.deepEqual(seen[0], { grant_type: "authorization_code", code: "C1", client_id: "56646", client_secret: "sec" });
    const tk = token(h);
    assert.equal(tk.access, "A1");
    assert.equal(tk.refresh, "R1");
    assert.ok(Math.abs(tk.refreshExpires - (Date.now() + 90 * DAY)) < 2 * 60e3, "refresh token lasts 90 days");
  });

  await t("without a client secret the exchange sends none and there's no refresh token", async () => {
    const seen = [];
    const h = await load("index.html", { tokenEndpoint: b => { seen.push(Object.fromEntries(b)); return { status: 200, body: { access_token: "P", expires_in: 3600 } }; } });
    h.ev(`CONFIG.clientSecret = ""; localStorage.setItem("d2r_oauth_state", JSON.stringify("S")); history.replaceState(null, "", "?code=C1&state=S")`);
    await h.ev(`handleRedirect()`);
    assert.equal(seen[0].client_secret, undefined);
    assert.equal(token(h).refresh, undefined);
  });

  await t("an expired access token is renewed before the request, with the new refresh token kept", async () => {
    const seen = [];
    const h = await load("build.html", { tokenEndpoint: issuer(seen), token: withRefresh({ expires: Date.now() - 1000 }) });
    assert.ok(!signinShown(h));
    assert.match(h.log(), /Inventory loaded/);
    assert.equal(seen.length, 1);
    assert.deepEqual({ g: seen[0].grant_type, r: seen[0].refresh_token }, { g: "refresh_token", r: "R0" });
    assert.equal(token(h).access, "A1");
    assert.equal(token(h).refresh, "R1");
  });

  await t("requests at the same time share one refresh", async () => {
    const seen = [];
    const h = await load("index.html", { tokenEndpoint: issuer(seen), token: withRefresh() });
    h.ev(`state.token.expires = 0`);
    await h.ev(`Promise.all([1, 2, 3, 4, 5].map(() => bungie("/Destiny2/Manifest/")))`);
    assert.equal(seen.length, 1);
  });

  for (const [what, reply] of [["a 401", { ok: false, status: 401, json: async () => ({}) }],
                               ["error code AccessTokenHasExpired", { ok: true, status: 200, json: async () => ({ ErrorCode: 2111, ErrorStatus: "AccessTokenHasExpired" }) }]]) {
    await t(`${what} renews the token and retries once`, async () => {
      const seen = [];
      const h = await load("index.html", { tokenEndpoint: issuer(seen), token: withRefresh() });
      const orig = h.w.fetch;
      let refused = 0;
      h.w.fetch = async (u, i) => {
        if (String(u).includes("/Profile/") && i?.headers?.Authorization === "Bearer old") { refused++; return reply; }
        return orig(u, i);
      };
      await refresh(h);
      assert.equal(refused >= 1, true);
      assert.equal(seen.length, 1);
      assert.ok(!signinShown(h));
      assert.doesNotMatch(h.log(), /Error:/);
      assert.equal(token(h).access, "A1");
    });
  }

  await t("a token refused even after renewing shows the sign-in button", async () => {
    const seen = [];
    const h = await load("index.html", { tokenEndpoint: issuer(seen), token: withRefresh() });
    const orig = h.w.fetch;
    h.w.fetch = async (u, i) => String(u).includes("/Profile/") ? { ok: false, status: 401, json: async () => ({}) } : orig(u, i);
    await refresh(h);
    assert.equal(seen.length, 1, "one refresh, no loop");
    assert.ok(signinShown(h));
    assert.match(h.log(), /Session expired/);
    assert.equal(h.w.localStorage.getItem("d2r_token"), null);
  });

  await t("a refused refresh token shows the sign-in button", async () => {
    const h = await load("index.html", { token: withRefresh(),
      tokenEndpoint: () => ({ status: 400, body: { error: "server_error", error_description: "AuthorizationRecordExpired" } }) });
    h.ev(`state.token.expires = 0`);
    await refresh(h);
    assert.ok(signinShown(h));
    assert.equal(h.w.localStorage.getItem("d2r_token"), null);
  });

  await t("an expired refresh token shows the sign-in button without asking Bungie", async () => {
    const seen = [];
    const h = await load("index.html", { tokenEndpoint: issuer(seen), token: withRefresh() });
    h.ev(`state.token.expires = 0; state.token.refreshExpires = Date.now() - 1000`);
    await refresh(h);
    assert.equal(seen.length, 0);
    assert.ok(signinShown(h));
  });

  await t("a stored token with an expired refresh token isn't used at all", async () => {
    const h = await load("index.html", { token: withRefresh({ expires: Date.now() - 1000, refreshExpires: Date.now() - 1000 }) });
    assert.ok(signinShown(h));
    assert.ok(h.w.document.getElementById("app").hidden);
  });

  for (const [what, endpoint] of [["no connection", () => { throw new TypeError("Failed to fetch"); }],
                                  ["maintenance", () => ({ status: 400, body: { error: "server_error", error_description: "SystemDisabled" } })],
                                  ["a server error", () => ({ status: 503, body: {} })]]) {
    await t(`a refresh that fails from ${what} keeps the token`, async () => {
      const h = await load("index.html", { token: withRefresh() });
      const orig = h.w.fetch;
      h.w.fetch = async (u, i) => {
        if (String(u).includes("/App/OAuth/Token/")) { const r = endpoint(); return { ok: false, status: r.status, json: async () => r.body }; }
        return orig(u, i);
      };
      h.ev(`state.token.expires = 0`);
      await refresh(h);
      assert.ok(!signinShown(h));
      assert.match(h.log(), /Couldn't renew the Bungie sign-in/);
      assert.equal(token(h).refresh, "R0");
    });
  }

  console.log(failed ? `${failed} FAILED` : "ALL PASSED");
  process.exit(failed ? 1 : 0);
})();
