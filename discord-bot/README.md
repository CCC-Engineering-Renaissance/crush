# Portal bot (Discord and notifications)

Copies Discord posts that mention the portal bot into the member portal's announcements, for the
subteams whose roles the post mentions, or for everyone. It also DMs members when someone assigns them a
task in the portal, and when they've been clocked in longer than the portal's session limit.

It sends the portal's notifications too: the ones that pop up as ER Portal on members' phones and
computers, from every device where they turned them on (Your profile → Notifications). Events 15
minutes before they start, new tasks, tasks due tomorrow (at 4 PM), new announcements and long
clock-ins. The relay (`discord-relay/worker.js`) encrypts and sends each one.

It runs as a Google Apps Script under the club Google account, checking Discord and upcoming events once
a minute and the rest every five minutes. Each five-minute check reads only the tasks that changed, and
the full task list is read once a day, to stay well inside Firebase's free daily limits.

- `Code.gs`: the whole bot. Paste it into the Apps Script project.
- `appsscript.json`: the project's manifest (time zone, runtime and permissions).
- `bot.test.mjs`: tests against a pretend Discord server, relay and database. Run them with
  `node --test discord-bot/bot.test.mjs`.

Setup is in `SETUP.md`, step 8 (notifications: 8d).
