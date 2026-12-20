# Fireteam server

A Cloudflare Worker with one Durable Object per fireteam, used only by `fireteam.html`. It relays messages between the
teammates' open pages; every roll still happens in the browser. GitHub Pages keeps serving the site.

- `POST /join`: the page sends its Bungie access token. The Worker asks Bungie who it belongs to and reads that player's
  fireteam (profile component 1000, Transitory), then answers with a signed ticket (2 minutes) for the room. The room is the
  fireteam leader's membership id, or the player's own id when solo. The token is used for those two reads and never stored.
- `GET /room?ticket=…`: the WebSocket into the room. The room keeps who is connected (with what team exotics each owns),
  the team exotic chance and the last team roll with its results.

Bungie calls use the site's own API key (a sign-in token only works with the app that issued it), sent with the site's
Origin, which the key is limited to in the Bungie portal.

## Setup (once)

From this folder (`server/`), in a terminal:

1. `npm install`
2. `npx wrangler login` (opens the browser to connect your Cloudflare account)
3. `npx wrangler secret put TICKET_SECRET`, then paste any long random string (it signs the tickets; nobody needs to know it).
   One way to make one: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
4. `npx wrangler deploy`. It prints the Worker's address, like `https://d2-fireteam.<your-subdomain>.workers.dev`.
5. Put that address in `FIRETEAM_SERVER` near the top of the script in `fireteam.html` and push.

`ALLOWED_ORIGINS` in `wrangler.toml` lists the pages that may use the server (the GitHub Pages site, and
`http://localhost:8000` for a local copy). To try the page against a server without changing `fireteam.html`, set
`localStorage.d2f_server` in the browser console to the server's address.

## Updating

After changing `src/index.js`: `npm test`, then `npx wrangler deploy`. Rooms in use reconnect on their own.

## Limits

Workers Free plan: 100,000 requests a day and SQLite-backed Durable Objects only (`new_sqlite_classes` in `wrangler.toml`).
Each page makes one `/join` a minute while open (to follow fireteam changes) plus its WebSocket messages.
