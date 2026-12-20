/* D2 Fireteam room server (Cloudflare Worker + one Durable Object per fireteam).
   It only relays: every roll happens in the players' browsers. See server/README.md.

   1. POST /join with the player's Bungie access token (Authorization: Bearer …). The Worker asks Bungie who the token
      belongs to and reads that player's fireteam (Transitory component 1000), then returns a short-lived signed ticket
      naming the room. The room is the fireteam leader's membership id (the whole party sees the same leader), or the
      player's own id when solo. The token is used for those two reads only and never stored.
   2. GET /room?ticket=… upgrades to a WebSocket in that room's Durable Object.
   3. The room relays messages (see Room.webSocketMessage) and keeps the team exotic chance and the last roll. */

const BUNGIE = "https://www.bungie.net/Platform";
const TICKET_SECONDS = 120;
const FIRETEAM_MEMBER = 1, PARTY_LEADER = 8;          // DestinyPartyMemberStates flags
const MAX_MESSAGE = 64 * 1024;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const cors = corsHeaders(req, env);
    if (req.method === "OPTIONS") return new Response(null, { status: cors ? 204 : 403, headers: cors || {} });
    if (!cors) return new Response("Origin not allowed", { status: 403 });
    try {
      if (url.pathname === "/join" && req.method === "POST") return json(await join(req, env), 200, cors);
      if (url.pathname === "/room") {
        if (req.headers.get("Upgrade") !== "websocket") return new Response("Expected a WebSocket", { status: 426, headers: cors });
        const t = await readTicket(url.searchParams.get("ticket") || "", env);
        if (!t) return new Response("Ticket expired or invalid", { status: 401, headers: cors });
        const stub = env.ROOMS.get(env.ROOMS.idFromName(t.room));
        const fwd = new URL(req.url); fwd.search = "";
        fwd.searchParams.set("id", t.id); fwd.searchParams.set("name", t.name); fwd.searchParams.set("room", t.room);
        return stub.fetch(new Request(fwd, req));
      }
      return new Response("Not found", { status: 404, headers: cors });
    } catch (e) {
      return json({ error: e.message }, e.status || 500, cors);
    }
  },
};

function corsHeaders(req, env) {
  const origin = req.headers.get("Origin");
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return null;
  return { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "POST, GET, OPTIONS", "Vary": "Origin" };
}

const json = (body, status, headers) => new Response(JSON.stringify(body), { status, headers: { ...headers, "Content-Type": "application/json" } });
const fail = (msg, status) => Object.assign(new Error(msg), { status });

/* Bungie reads with the site's own API key: a sign-in token only works with the app that issued it. The key is limited to the
   site's Origin in the Bungie portal, so the Worker sends that Origin. */
async function bungie(path, token, env, fetchImpl = fetch) {
  const r = await fetchImpl(BUNGIE + path, { headers: { "X-API-Key": env.BUNGIE_API_KEY, "Authorization": "Bearer " + token, "Origin": env.BUNGIE_ORIGIN } });
  let body = null;
  try { body = await r.json(); } catch { /* not JSON */ }
  if (r.status === 401 || body?.ErrorCode === 99 || body?.ErrorCode === 2111 || body?.ErrorCode === 22) throw fail("Bungie refused the sign-in token", 401);
  if (!r.ok || body?.ErrorCode !== 1) throw fail("Bungie: " + (body?.Message || r.status), 502);
  return body.Response;
}

export async function join(req, env, fetchImpl = fetch) {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) throw fail("Missing token", 401);
  const me = await bungie("/User/GetMembershipsForCurrentUser/", token, env, fetchImpl);
  const ms = me.destinyMemberships || [];
  // The same pick as core.js: the cross-save primary, else a membership that isn't overridden.
  const m = ms.find(x => x.membershipId === me.primaryMembershipId) || ms.find(x => x.crossSaveOverride === 0 || x.crossSaveOverride === x.membershipType) || ms[0];
  if (!m) throw fail("No Destiny account on this Bungie account", 404);
  const prof = await bungie(`/Destiny2/${m.membershipType}/Profile/${m.membershipId}/?components=1000`, token, env, fetchImpl);
  const party = (prof.profileTransitoryData?.data?.partyMembers || []).filter(p => p.status & FIRETEAM_MEMBER);
  const leader = party.find(p => p.status & PARTY_LEADER);
  const room = party.length > 1 && leader ? leader.membershipId : m.membershipId;
  const name = m.bungieGlobalDisplayName || m.displayName || "Guardian";
  const ticket = await signTicket({ id: m.membershipId, name, room, exp: Math.floor(Date.now() / 1000) + TICKET_SECONDS }, env);
  return { ticket, room, id: m.membershipId, name, party: party.map(p => ({ id: p.membershipId, name: p.displayName })) };
}

/* ---------- tickets: base64url(JSON) + "." + base64url(HMAC-SHA256) ---------- */
const b64u = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const hmacKey = env => crypto.subtle.importKey("raw", new TextEncoder().encode(env.TICKET_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

export async function signTicket(payload, env) {
  if (!env.TICKET_SECRET) throw fail("Server is missing TICKET_SECRET", 500);
  const body = b64u(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(env), new TextEncoder().encode(body));
  return body + "." + b64u(sig);
}

export async function readTicket(ticket, env) {
  const [body, sig] = ticket.split(".");
  if (!body || !sig || !env.TICKET_SECRET) return null;
  let ok = false;
  try { ok = await crypto.subtle.verify("HMAC", await hmacKey(env), unb64u(sig), new TextEncoder().encode(body)); } catch { return null; }
  if (!ok) return null;
  const t = JSON.parse(new TextDecoder().decode(unb64u(body)));
  return t.exp >= Math.floor(Date.now() / 1000) ? t : null;
}

/* ---------- the room ----------
   Messages from a page (JSON):
     { t: "summary", summary }   what this player can do for team rolls (owned team exotics …); kept and shown to the room
     { t: "chance", value }      the team exotic chance in percent, 0–100; kept for the room
     { t: "plan", plan }         a team roll worked out by the page that pressed "Roll team"; sent to everyone with a roll id
     { t: "result", roll, build } this player's rolled build for that roll; sent to everyone
   Messages to a page:
     { t: "state", you, members: [{ id, name, summary }], chance, plan, results }   on joining and whenever members change
     { t: "chance", value, by } · { t: "plan", roll, plan, by } · { t: "result", roll, id, build } · { t: "error", message } */
export class Room {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(req) {
    const url = new URL(req.url);
    const id = url.searchParams.get("id"), name = url.searchParams.get("name") || "Guardian";
    // One connection per player: a second tab replaces the first.
    for (const ws of this.ctx.getWebSockets(id)) { try { ws.close(4000, "Opened in another tab"); } catch { /* gone */ } }
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [id]);
    pair[1].serializeAttachment({ id, name, summary: null });
    await this.sendState();
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  sockets(skip = null) { return this.ctx.getWebSockets().filter(ws => ws !== skip); }

  async get(key, dflt) { const v = await this.ctx.storage.get(key); return v === undefined ? dflt : v; }

  /* skip: a socket that is closing (it can still be listed while its close is handled). */
  async sendState(skip = null) {
    const members = this.sockets(skip).map(ws => ws.deserializeAttachment()).filter(Boolean);
    const base = { t: "state", members, chance: await this.get("chance", 5), plan: await this.get("plan", null), results: await this.get("results", {}) };
    for (const ws of this.sockets(skip)) {
      const a = ws.deserializeAttachment();
      this.send(ws, { ...base, you: a?.id });
    }
  }

  send(ws, msg) { try { ws.send(JSON.stringify(msg)); } catch { /* closed */ } }
  broadcast(msg) { for (const ws of this.sockets()) this.send(ws, msg); }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== "string" || raw.length > MAX_MESSAGE) return this.send(ws, { t: "error", message: "Message too large" });
    let m;
    try { m = JSON.parse(raw); } catch { return this.send(ws, { t: "error", message: "Not JSON" }); }
    const me = ws.deserializeAttachment();
    if (m.t === "summary") {
      ws.serializeAttachment({ ...me, summary: m.summary ?? null });
      await this.sendState();
    } else if (m.t === "chance") {
      const v = Number(m.value);
      if (!(v >= 0 && v <= 100)) return this.send(ws, { t: "error", message: "Chance must be 0–100" });
      await this.ctx.storage.put("chance", v);
      this.broadcast({ t: "chance", value: v, by: me.id });
    } else if (m.t === "plan") {
      const roll = (await this.get("roll", 0)) + 1;
      await this.ctx.storage.put({ roll, plan: { roll, by: me.id, plan: m.plan }, results: {} });
      this.broadcast({ t: "plan", roll, plan: m.plan, by: me.id });
    } else if (m.t === "result") {
      if (m.roll !== await this.get("roll", 0)) return; // a result for an older roll
      const results = { ...(await this.get("results", {})), [me.id]: m.build };
      await this.ctx.storage.put("results", results);
      this.broadcast({ t: "result", roll: m.roll, id: me.id, build: m.build });
    } else {
      this.send(ws, { t: "error", message: "Unknown message" });
    }
  }

  async webSocketClose(ws) {
    try { ws.close(); } catch { /* already closed */ }
    await this.sendState(ws);
  }

  async webSocketError(ws) { await this.sendState(ws); }
}
