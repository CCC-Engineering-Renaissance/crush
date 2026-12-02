# Relay (Discord and notifications)

A Cloudflare Worker with two jobs for the portal bot:

- **Discord:** passes the bot's requests on to Discord. Discord turns away most requests that come straight
  from Google Apps Script (403, "internal network error", code 40333), because Apps Script always sends a
  browser-like user agent. Through the relay, the same requests reach Discord as a bot's.
- **Notifications:** sends the portal's notifications to members' devices (web push). Apps Script can't do
  the encryption web push needs, so the bot hands each notification here; the relay encrypts it for that
  one device (RFC 8291), signs it as the portal (RFC 8292), and posts it to the device's push service:
  Apple, Google, Mozilla or Microsoft, nowhere else. The signing key is worked out from `RELAY_KEY`.

- `worker.js`: the whole relay. Paste it into a Cloudflare Worker and give the Worker a `RELAY_KEY` secret.
- `relay.test.mjs`: tests against a pretend Discord and push service, including RFC 8291's worked example.
  Run them with `node --test discord-relay/relay.test.mjs`.

Only requests carrying the key get through, and nothing is kept or logged. The bot uses it when its
`DISCORD_RELAY_URL` and `DISCORD_RELAY_KEY` script properties are set.

Setup is in `SETUP.md`, steps 8a.5 and 8d.
