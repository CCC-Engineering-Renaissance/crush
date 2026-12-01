# Discord relay

A Cloudflare Worker that passes the portal bot's requests on to Discord. Discord turns away most requests that
come straight from Google Apps Script (403, "internal network error", code 40333), because Apps Script always
sends a browser-like user agent. Through the relay, the same requests reach Discord as a bot's.

- `worker.js`: the whole relay. Paste it into a Cloudflare Worker and give the Worker a `RELAY_KEY` secret.
- `relay.test.mjs`: tests against a pretend Discord. Run them with `node --test discord-relay/relay.test.mjs`.

Only requests carrying the key get through, they only go to `discord.com/api`, and nothing is kept or logged.
The bot uses it when its `DISCORD_RELAY_URL` and `DISCORD_RELAY_KEY` script properties are set.

Setup is in `SETUP.md`, step 8a.5.
