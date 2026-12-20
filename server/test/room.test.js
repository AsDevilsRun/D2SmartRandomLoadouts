// Tests for the fireteam server without Cloudflare: /join against a mocked Bungie, the tickets, and the room's messages
// with fake WebSockets and storage. Run: npm test (in server/).
import assert from "node:assert";
import worker, { join, signTicket, readTicket, Room } from "../src/index.js";

const env = { TICKET_SECRET: "test-secret", BUNGIE_API_KEY: "key", BUNGIE_ORIGIN: "https://site.test", ALLOWED_ORIGINS: "https://site.test" };
let failed = 0;
const test = async (name, fn) => { try { await fn(); console.log("PASS " + name); } catch (e) { failed++; console.log("FAIL " + name + ": " + e.message); } };

const ok = r => ({ ok: true, status: 200, json: async () => ({ ErrorCode: 1, Response: r }) });
function bungieMock(party, calls = []) {
  return async (url, init) => {
    calls.push({ url, headers: init.headers });
    if (url.includes("GetMembershipsForCurrentUser")) return ok({ primaryMembershipId: "111", destinyMemberships: [{ membershipId: "999", membershipType: 1, crossSaveOverride: 3 }, { membershipId: "111", membershipType: 3, crossSaveOverride: 3, bungieGlobalDisplayName: "Ashfall" }] });
    if (url.includes("/Profile/")) return ok({ profileTransitoryData: party ? { data: { partyMembers: party } } : undefined });
    throw new Error("unexpected " + url);
  };
}
const req = token => new Request("https://w.test/join", { method: "POST", headers: token ? { Authorization: "Bearer " + token } : {} });

await test("join: room is the fireteam leader's id; Bungie gets the site's key, the token and the site's Origin", async () => {
  const calls = [];
  const party = [{ membershipId: "111", displayName: "Ashfall", status: 1 }, { membershipId: "222", displayName: "Kestrel", status: 1 | 8 }, { membershipId: "333", displayName: "Ghost", status: 2 }];
  const r = await join(req("tok"), env, bungieMock(party, calls));
  assert.equal(r.room, "222");
  assert.equal(r.id, "111");
  assert.equal(r.name, "Ashfall");
  assert.deepEqual(r.party.map(p => p.id), ["111", "222"], "only fireteam members count");
  assert.ok(calls[1].url.includes("/Destiny2/3/Profile/111/?components=1000"), "reads the cross-save primary's profile");
  for (const c of calls) { assert.equal(c.headers["X-API-Key"], "key"); assert.equal(c.headers.Authorization, "Bearer tok"); assert.equal(c.headers.Origin, "https://site.test"); }
  const t = await readTicket(r.ticket, env);
  assert.deepEqual([t.id, t.room, t.name], ["111", "222", "Ashfall"]);
});

await test("join: solo, or no transitory data, is a room of one's own", async () => {
  assert.equal((await join(req("tok"), env, bungieMock([{ membershipId: "111", status: 1 | 8 }]))).room, "111");
  assert.equal((await join(req("tok"), env, bungieMock(null))).room, "111");
});

await test("join: no token, or a token Bungie refuses, is a 401", async () => {
  await assert.rejects(join(req(""), env, bungieMock([])), e => e.status === 401);
  const refused = async () => ({ ok: false, status: 401, json: async () => ({ ErrorCode: 99, Message: "WebAuthRequired" }) });
  await assert.rejects(join(req("tok"), env, refused), e => e.status === 401);
});

await test("tickets: tampered, wrong secret or expired are refused", async () => {
  const now = Math.floor(Date.now() / 1000);
  const t = await signTicket({ id: "1", name: "a", room: "r", exp: now + 60 }, env);
  assert.ok(await readTicket(t, env));
  const [body, sig] = t.split(".");
  const forged = btoa(JSON.stringify({ id: "2", name: "a", room: "r", exp: now + 60 })).replace(/=+$/, "") + "." + sig;
  assert.equal(await readTicket(forged, env), null);
  assert.equal(await readTicket(t, { ...env, TICKET_SECRET: "other" }), null);
  assert.equal(await readTicket(await signTicket({ id: "1", name: "a", room: "r", exp: now - 1 }, env), env), null);
  assert.equal(await readTicket("garbage", env), null);
});

await test("worker: other Origins are refused; a WebSocket needs a valid ticket", async () => {
  const bad = await worker.fetch(new Request("https://w.test/join", { method: "POST", headers: { Origin: "https://evil.test" } }), env);
  assert.equal(bad.status, 403);
  const pre = await worker.fetch(new Request("https://w.test/join", { method: "OPTIONS", headers: { Origin: "https://site.test" } }), env);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("Access-Control-Allow-Origin"), "https://site.test");
  const noTicket = await worker.fetch(new Request("https://w.test/room?ticket=x", { headers: { Origin: "https://site.test", Upgrade: "websocket" } }), env);
  assert.equal(noTicket.status, 401);
});

/* ---------- the room, with fake sockets and storage ---------- */
class FakeWS {
  constructor(id) { this.id = id; this.sent = []; this.att = null; this.closed = false; }
  send(s) { if (this.closed) throw new Error("closed"); this.sent.push(JSON.parse(s)); }
  close() { this.closed = true; }
  serializeAttachment(a) { this.att = structuredClone(a); }
  deserializeAttachment() { return this.att; }
  last(t) { return [...this.sent].reverse().find(m => m.t === t); }
}
function makeRoom() {
  const socks = [], store = new Map();
  const ctx = {
    getWebSockets: tag => socks.filter(s => !s.closed && (!tag || s.id === tag)),
    storage: { get: async k => store.get(k), put: async (k, v) => { if (typeof k === "object") for (const [a, b] of Object.entries(k)) store.set(a, structuredClone(b)); else store.set(k, structuredClone(v)); } },
  };
  const room = new Room(ctx, env);
  const add = async (id, name) => { const ws = new FakeWS(id); ws.serializeAttachment({ id, name, summary: null }); socks.push(ws); await room.sendState(); return ws; };
  const msg = (ws, m) => room.webSocketMessage(ws, JSON.stringify(m));
  return { room, add, msg, socks };
}

await test("room: state lists members with their summaries; chance defaults to 5 and is shared", async () => {
  const { add, msg } = makeRoom();
  const a = await add("1", "Ashfall"), b = await add("2", "Kestrel");
  assert.deepEqual(b.last("state").members.map(m => m.name), ["Ashfall", "Kestrel"]);
  assert.equal(b.last("state").you, "2");
  assert.equal(a.last("state").chance, 5);
  await msg(a, { t: "summary", summary: { owned: ["Rat King"] } });
  assert.deepEqual(b.last("state").members[0].summary, { owned: ["Rat King"] });
  await msg(b, { t: "chance", value: 20 });
  assert.deepEqual(a.last("chance"), { t: "chance", value: 20, by: "2" });
  const c = await add("3", "Nyx");
  assert.equal(c.last("state").chance, 20, "a late joiner gets the room's chance");
  await msg(b, { t: "chance", value: 150 });
  assert.equal(b.last("error").message, "Chance must be 0–100");
});

await test("room: a plan goes to everyone with a new roll id; results for that roll only", async () => {
  const { add, msg } = makeRoom();
  const a = await add("1", "Ashfall"), b = await add("2", "Kestrel");
  await msg(a, { t: "plan", plan: { hit: false } });
  const p = b.last("plan");
  assert.deepEqual([p.roll, p.by, p.plan.hit], [1, "1", false]);
  await msg(b, { t: "result", roll: 1, build: { weapons: ["Rose"] } });
  assert.deepEqual(a.last("result"), { t: "result", roll: 1, id: "2", build: { weapons: ["Rose"] } });
  await msg(a, { t: "plan", plan: { hit: true } });
  const n = a.sent.length;
  await msg(b, { t: "result", roll: 1, build: {} });
  assert.equal(a.sent.length, n, "a result for an older roll is dropped");
  const late = await add("3", "Nyx");
  assert.equal(late.last("state").plan.roll, 2, "a late joiner sees the current roll");
});

await test("room: a closing socket drops out of the member list; bad messages get an error", async () => {
  const { room, add, msg } = makeRoom();
  const a = await add("1", "Ashfall"), b = await add("2", "Kestrel");
  await room.webSocketClose(b);
  assert.deepEqual(a.last("state").members.map(m => m.id), ["1"]);
  await room.webSocketMessage(a, "not json");
  assert.equal(a.last("error").message, "Not JSON");
  await msg(a, { t: "nope" });
  assert.equal(a.last("error").message, "Unknown message");
});

console.log(failed ? `${failed} FAILED` : "ALL PASSED");
process.exit(failed ? 1 : 0);
