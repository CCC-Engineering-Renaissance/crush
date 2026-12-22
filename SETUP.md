# Member portal setup

The member portal lives at **engineeringrenaissance.org/portal**. It's part of this repository and
GitHub Pages hosts it like the rest of the site. Google sign-in and the database run on
**Firebase**, Google's free backend for websites.

Setup takes about 30 minutes and happens once. Do it while signed in to the **club Google account**
(cccengineeringrenaissance@gmail.com), not a personal one. That way the portal stays with the club
when officers graduate.

Until step 2 is done, /portal shows an "opens soon" page.

---

## What you'll end up with

| Piece | Where it lives | Cost |
|---|---|---|
| Website and portal code | This GitHub repository (GitHub Pages) | Free |
| Google sign-in | Firebase Authentication | Free |
| Hours, pages, tasks, events, members | Cloud Firestore (Spark plan) | Free: 50,000 reads and 20,000 writes a day, 1 GiB stored. A club of ~100 uses a small slice of that. No credit card needed. |
| Files | Your existing Google Drive | Free |
| Discord announcements bot (optional) | Google Apps Script, under the club Google account | Free |
| Notifications on phones and computers (optional) | The same bot, plus its Cloudflare relay | Free |
| Calendar subscriptions (optional) | Google Apps Script, under the club Google account | Free |
| Recent Drive changes in spaces (optional) | Google Apps Script, under the club Google account | Free |

---

## 1. Create the Firebase project

1. Go to **console.firebase.google.com** and click **Create a project**.
2. Name it something like `er-portal`. Turn **Google Analytics off** (the portal doesn't use it).
3. Stay on the free **Spark** plan.

## 2. Add a web app and paste its settings into `portal/config.js`

1. In the project, open **Project settings** (gear icon) → **General** → **Your apps** → the **`</>`** (Web) button.
2. Nickname: `ER portal`. Leave **Firebase Hosting unchecked** (GitHub Pages hosts the site). Click **Register app**.
3. Firebase shows a `firebaseConfig` block. Copy four of its values into the `firebase` section of
   **`portal/config.js`**, and leave `apiKey` blank there (the next step keeps it out of the repository):

   ```js
   firebase: {
     apiKey: '',
     authDomain: 'er-portal.firebaseapp.com',
     projectId: 'er-portal',
     appId: '1:…:web:…',
     messagingSenderId: '…',
   },
   ```

4. Put the `apiKey` in a GitHub secret instead. In this repository on GitHub, open **Settings → Secrets
   and variables → Actions → New repository secret**, name it `FIREBASE_API_KEY` and paste the key. Then
   open **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**. From then on,
   `.github/workflows/publish.yml` publishes the site on every push and adds the key to `portal/config.js`
   as it goes. (Check that **Custom domain** still says `engineeringrenaissance.org`.)
5. The key still reaches visitors' browsers, because Firebase needs it, so limit it to the site. In
   **console.cloud.google.com → APIs & Services → Credentials → Browser key (auto created by Firebase)**,
   set **Application restrictions → Websites** to `https://engineeringrenaissance.org/*`,
   `https://www.engineeringrenaissance.org/*` and `https://<your project>.firebaseapp.com/*` (Google's
   sign-in popup runs there). Leave its API restrictions as Firebase set them. The data itself is
   protected by the security rules in step 4.

## 3. Turn on Google sign-in

1. **Build → Authentication → Get started → Sign-in method → Google → Enable.**
   Set the support email to the club account and **Save**.
2. **Authentication → Settings → Authorized domains → Add domain:** `engineeringrenaissance.org`.
   (`localhost` is already there for testing on your own computer.)
3. Name the sign-in screen. Open **console.cloud.google.com** with the same project selected, then
   **Google Auth Platform** (older consoles call it **OAuth consent screen**):
   - **Branding:** App name `Engineering Renaissance Portal`, support email, and add
     `engineeringrenaissance.org` under **Authorized domains**. Skip the logo: uploading one
     triggers a Google review.
   - **Audience:** User type **External**. Under **Publishing status**, click **Publish app** so
     it says **In production**. If it stays in "Testing", only listed test users can sign in.

## 4. Create the database and lock it down

1. **Build → Firestore Database → Create database.**
   - Edition: **Standard**.
   - Location: **`us-west2` (Los Angeles)**, the closest to Fresno. *This can't be changed later.*
   - Start in **production mode**.
2. Open the **Rules** tab, delete what's there, paste the whole contents of
   **`firebase/firestore.rules`** from this repository, and click **Publish**.
3. Open the **Indexes** tab → **Composite** → **Create index**:
   - Collection ID: `timeEntries`
   - Fields: `uid` **Ascending**, then `start` **Ascending**
   - Query scope: **Collection**

   It takes a few minutes to build. (If you skip this, the first person to open **My time** sees an
   error in the browser console with a link that creates the same index in one click.)

## 5. Make yourself the first admin

Nobody can get admin rights from the website itself, so the first admin is set in the console:

1. **Firestore Database → Data → + Start collection.**
2. Collection ID: `invites`.
3. Document ID: **the Google account email you'll sign in with, all lowercase**, for example
   `santino.gonzales@gmail.com`.
4. Add four fields:

   | Field | Type | Value |
   |---|---|---|
   | `email` | string | the same email, lowercase |
   | `role` | string | `admin` |
   | `title` | string | `Treasurer` (or your title) |
   | `subteams` | array | leave empty |

5. Save. Add a second admin the same way now, so the club never gets locked out.

## 6. Publish the files and sign in

1. Upload the new and changed files to this repository (drag the folders onto **Add file → Upload
   files** on GitHub) and commit to `main`. GitHub Pages republishes in a minute or two.
2. Open **engineeringrenaissance.org/portal** and click **Sign in with Google** with the email from
   step 5. You land in the portal as an admin.
3. Go to **Admin**. Click **Add starter content**. It creates Crush Depth and Prosthetic as
   subsidiaries, with a subteam and a space for each of Crush Depth's Discord channels
   (mate-club-mgmt and tech-leads start out private), a club-wide club-hq space, and the clock-in
   activities. Prosthetic's three subteams (electrical, mechanical, signal-processing) are a guess,
   so rename them to match its channels. Change any of it later under **Admin → Subsidiaries and
   subteams** and **Admin → Spaces**.
   If you tried the portal before this version and added starter content then, delete the
   `subteams`, `activities`, `spaces`, `pages` and `tasks` collections in **Firestore → Data** first,
   so the new set starts clean.
4. **Admin → Settings:** set the term name, start and end dates, the hour goals, and the longest
   session allowed before a lead has to approve it (10 hours by default).
5. **Admin → Invites:** paste the officers' emails with the **Lead** role. Invited people skip
   approval the first time they sign in. Everyone else signs in, fills out the join form, and an admin
   approves them under **Admin → Members**.
6. **Private spaces.** A private space (lock icon in the sidebar) opens only for admins and the people
   you add. Add people from the space (**Who can open it**, which can add a whole subteam at once) or
   from the person (**Admin → Members → Manage → Private spaces they can open**). When you approve
   someone, the private spaces tied to the subteams they picked are already ticked.
7. **Space icons.** Each starter space comes with an emoji. Leads change one by clicking the big icon
   at the top of the space (or in its settings): pick an emoji, type any emoji, upload a picture, or
   go back to a plain #. Pictures are cropped to a small square and saved in the space itself, so
   you don't need Firebase Storage. Logos and simple pictures read best at sidebar size.

The public site's **Get Involved** buttons and the **Member portal** link in the menu now lead here.

## 7. Connect Google Drive (recommended)

This lets people attach Drive files to pages with Google's own file picker, link a Drive folder to
each space, and export reports straight to Google Sheets. Without it, people can still paste Drive
links into pages.

The portal asks only for Drive's narrowest permission (`drive.file`): it can open the files someone
picks and the spreadsheets it creates, nothing else in anyone's Drive. Google classifies it as
non-sensitive, so no app review is needed.

In **console.cloud.google.com** (same project):

1. **APIs & Services → Library:** enable **Google Picker API** and **Google Drive API**.
2. **Google Auth Platform → Data Access → Add or remove scopes:** add
   `https://www.googleapis.com/auth/drive.file` and **Save**.
3. **APIs & Services → Credentials → OAuth 2.0 Client IDs → "Web client (auto created by Google
   Service)":** under **Authorized JavaScript origins** add `https://engineeringrenaissance.org`
   and **Save**. Copy the **Client ID**.
4. **Credentials → + Create credentials → API key.** Edit the new key:
   - **Application restrictions → Websites:** `https://engineeringrenaissance.org/*` **and**
     `https://docs.google.com/*` (the picker fails without the second one).
   - **API restrictions → Restrict key:** Google Picker API and Google Drive API.
5. Find the **project number** under **IAM & Admin → Settings** (also shown in Firebase project
   settings).
6. Fill in the `google` section of `portal/config.js` and upload it again:

   ```js
   google: {
     oauthClientId: '1234567890-abc….apps.googleusercontent.com',
     pickerApiKey: 'AIza…',
     projectNumber: '1234567890',
   },
   ```

Files still follow Drive's own sharing. Keep team files in a shared Drive folder that club members can
open, or the preview inside a page will ask them to request access.

## 8. The portal bot: Discord, DMs and notifications (optional)

Leads already announce things in Discord. With the portal bot in the server, a Discord post that
mentions the bot is copied into the portal's **Announcements** too, so nobody posts twice:

- `@ER Portal @Chassis Pool test moved to 10 AM` is posted for the Chassis subteam.
- `@ER Portal @MATE Registration is due Friday` is posted for every Crush Depth subteam, once the MATE
  role is linked to the Crush Depth subsidiary (step 8c).
- `@ER Portal @everyone …`, or a post with no role, is for everyone.

New posts appear within a minute. Editing the Discord post updates the announcement, and deleting it
(or editing out the bot's mention) takes it down, within 10 minutes. The bot reacts ✅ when a post is
on the portal, 🚫 when the person isn't allowed to post, and replies when a role isn't linked to a
subteam yet. Only officers can post this way: people whose Discord roles can @everyone, manage messages
or manage the server.

In the portal, leads can pin a Discord post or hide it from members; edits happen in Discord.

The bot also sends members direct messages, checking every five minutes:

- **New tasks:** when someone assigns them a task in the portal. Assigning yourself sends nothing.
- **Long clock-ins:** once per session, when they've been clocked in longer than **Admin → Settings →
  Longest session without approval** (10 hours unless you change it). That's usually a forgotten clock-out.

Members opt in by adding their Discord username under **Profile → Discord username**. The bot skips
anyone without one, and anyone whose Discord privacy settings block DMs from server members.

The same bot sends the portal's own notifications to members' phones and computers, without Discord:
see 8d.

The bot is a Google Apps Script that runs under the club Google account every minute. There's no
server to keep running and it's free.

### 8a. Create the bot in Discord

1. Go to **discord.com/developers/applications → New Application** and name it `ER Portal`. That's
   the name people will @.
2. **Bot:** click **Reset Token** and copy the token. Treat it like a password: anyone with it can act as
   the bot. Turn off **Public Bot**. Under **Privileged Gateway Intents**, turn on **Message Content
   Intent**, so the bot can read posts that mention its role as well as the bot itself, and **Server
   Members Intent**, so it can find members by their Discord username to DM them.
3. **OAuth2 → URL Generator:** tick `bot`, then under **Bot Permissions** tick **View Channels**,
   **Read Message History**, **Add Reactions** and **Send Messages**. Open the URL it makes and add
   the bot to the club's server.
4. Your MATE channels are private, so let the bot into them: right-click the category →
   **Edit Category → Permissions → Add members or roles → ER Portal**, allow **View Channel** and
   **Read Message History**, and sync the channels. The bot only sees channels it's allowed into.
5. **Give the bot a relay.** Discord turns away most requests that come straight from Google Apps Script
   (403, "internal network error", code 40333), so the bot talks to Discord through a tiny Cloudflare
   Worker, `discord-relay/worker.js`. It's free, keeps nothing, and only works with the key you give it.
   1. Make a key: in Terminal, `openssl rand -hex 24 | tr -d '\n' | pbcopy`. It's on your clipboard for the next steps.
   2. Sign in at **dash.cloudflare.com** (a free account on the club Google account is fine), then
      **Workers & Pages → Create → Create Worker**. Name it `er-discord-relay` and click **Deploy**.
   3. Click **Edit code**, replace everything with `discord-relay/worker.js`, and click **Deploy**.
   4. In the Worker's **Settings → Variables and Secrets → Add**: type **Secret** (not Text, which shows the
      key to anyone who opens the Worker), name `RELAY_KEY`, and paste the key as the value. Click **Deploy**.
   5. Copy the Worker's address from its overview page, like `https://er-discord-relay.yourname.workers.dev`.

### 8b. Set up the script (club Google account)

If the Firebase project belongs to a personal account rather than the club account, first give the club
account access to the database, as in step 10.1: **Cloud Datastore User** and **Service Usage Consumer**.
Do the rest signed in as the club account, in a private window so Google doesn't pick another account.

1. Open **script.google.com → New project** and name it `ER portal Discord bot`.
2. Replace everything in **Code.gs** with `discord-bot/Code.gs` from this repository.
3. **Project Settings** (gear icon) → tick **Show "appsscript.json" manifest file in editor**. Open
   `appsscript.json` in the editor and replace it with `discord-bot/appsscript.json`.
4. **Project Settings → Script properties → Add script property:**
   - `DISCORD_BOT_TOKEN`: the token from 8a.
   - `FIREBASE_PROJECT_ID`: the Project ID from **Firebase → Project settings**, like `er-portal-19d4a`.
   - `DISCORD_RELAY_URL`: the relay's address from 8a.5.
   - `DISCORD_RELAY_KEY`: the same key you gave the relay.
5. In the editor, pick **setup** in the function menu and click **Run**. Google asks you to allow it:
   choose the club account → **Advanced → Go to ER portal Discord bot (unsafe) → Allow**. It says
   "unsafe" only because it's your own script that Google hasn't reviewed. The log lists the channels
   the bot watches and which Discord roles go with which subteams.

If the log says the Firestore API isn't turned on for this script's project, open **Project Settings
→ Google Cloud Platform (GCP) Project → Change project**, enter the **Project number** from
**Firebase → Project settings**, click **Set project**, and run **setup** again. If it says the account
can't reach the database, the club account is missing the two roles above.

### 8c. Link Discord roles to subteams

In the portal, open **Admin → Subsidiaries and subteams** and fill in each subteam's **Discord role**
with the role's name (like `Chassis`) or its ID. You can skip a subteam whose name matches a role
exactly, unless two subteams share the name: Crush Depth and Prosthetic both have an Electrical, so
link each to its own role. Fill in a subsidiary's **Discord role** (like `MATE`) to post for all its
subteams at once. Run **checkSetup** in the script editor any time to see the current links.

### Posting a space's new tasks in a Discord channel

So a whole group sees what's been assigned (the officers, say), a space can name a Discord channel. Each time one of
its tasks is assigned, the bot posts the task, who has it and its due date there. The person still gets their own DM.

1. In Discord, right-click the channel and choose **Copy Link**. If the channel is private, add the bot to it first
   (channel settings → Permissions → add the bot, with View Channel and Send Messages).
2. In the portal, open the space → **Space settings** (admins only) → paste the link under
   **Discord channel for new tasks** → Save.

The bot picks the change up within ten minutes. Posts use names, not @mentions, so nobody is pinged twice. Everyone
in that channel can read the task names, so think before pointing a private space at a public channel.

### 8d. Notifications on phones and computers

Members can get notifications that pop up as **ER Portal** on their phone or computer, even with the
portal closed: events 15 minutes before they start, new tasks, tasks due tomorrow (at 4 PM), new
announcements, and clock-ins that ran too long. Each member turns them on per device under **Your
profile → Notifications** and picks which kinds they want. The portal bot sends them through the relay
from 8a.5, which encrypts each one for the one device it's for. It's free.

1. **Update the relay.** In Cloudflare, open the `er-discord-relay` Worker → **Edit code**, replace
   everything with `discord-relay/worker.js`, and click **Deploy**. Keep the same `RELAY_KEY`: the key
   that signs notifications is worked out from it, so there's no new secret to add.
2. **Update the bot.** In the Apps Script project, replace everything in **Code.gs** with
   `discord-bot/Code.gs` and save. The one-minute trigger keeps running the new code.
3. **Publish the rules** (step 4.2), so members can save their devices.
4. In the script editor, run **checkSetup**. The log should say "Notifications: on." Running it also
   publishes the key devices sign up with (in `config/push`). Then open **Your profile → Notifications**
   in the portal, turn them on and press **Send a test**.
5. If the log also says the bot checks tasks space by space, open the link it gives and click **Save**.
   That adds one database index, so the bot looks for new tasks with one request instead of one per
   space. It works without it, but the index keeps the bot well inside Google's daily limits.

Good to know:

- **iPhone and iPad:** Apple only lets a website send notifications from the Home Screen (iOS 16.4 or
  later). Members add the portal to their Home Screen (the portal shows them how), open it from there,
  sign in, and turn notifications on.
- **Android, Mac, Windows and Chromebooks:** members turn them on in the browser they use. Home shows
  a one-time **Turn on** prompt where the browser allows it.
- What members turn off under **Your profile → Notifications** also stops the bot's Discord DMs about
  the same things. Signing out turns notifications off on that device.
- If you change `RELAY_KEY`, devices sign up again by themselves the next time their owners open the
  portal.

Optional script properties:

| Property | What it does |
|---|---|
| `DISCORD_CHANNELS` | Only watch these channels (names or IDs, separated by commas). |
| `POSTER_ROLES` | Only these roles (and server admins) can post through the bot. |
| `DISCORD_GUILD_ID` | Which server to use, if the bot is in more than one. |
| `PORTAL_URL` | The portal's address for links in DMs. Default: `https://engineeringrenaissance.org/portal/`. |
| `DIRECT_MESSAGES` | Set to `off` to stop the DMs and keep the announcements. |
| `NOTIFICATIONS` | Set to `off` to stop the notifications on phones and computers (8d). |

To turn the bot off, run **stop** in the script editor. Good to know:

- Every member can read every announcement. The @role decides who it's for and powers the **Only for
  my subteams** filter; it doesn't hide the post from anyone.
- Images and files stay in Discord. The announcement says how many there are and links to the post.
- Posts in threads and forum channels aren't picked up. Post in a regular channel.
- Posts from before you ran setup aren't copied.

## 9. Calendar subscriptions (optional)

Members can subscribe to club events from Google Calendar, Apple Calendar or Outlook, so events land
in the calendar they already use and update by themselves. Each person gets their own link under
**Calendar → Subscribe** and picks what's on it: club-wide events plus the subteams they choose (say,
just Electrical), or everything. A link stops working if its owner turns it off or is no longer an
active member.

Like the bot, it's a Google Apps Script under the club account, so it's free and there's no server.

1. Open **script.google.com → New project** and name it `ER portal calendar feed`.
2. Replace everything in **Code.gs** with `calendar-feed/Code.gs`.
3. **Project Settings → Show "appsscript.json" manifest file in editor**, then replace
   `appsscript.json` with `calendar-feed/appsscript.json`.
4. **Project Settings → Script properties → Add script property:** `FIREBASE_PROJECT_ID`, the same
   Project ID you used for the bot.
5. Pick **checkSetup** in the function menu and click **Run**. Allow it as the club account, the same way
   as the bot (**Advanced → Go to ER portal calendar feed (unsafe) → Allow**). The log should say
   "Firestore OK". If it says the Firestore API isn't turned on, set the script's Google Cloud project
   to your Firebase project number, as in step 8b.
6. **Deploy → New deployment → gear icon → Web app.** Leave **Execute as: Me** and set **Who has
   access: Anyone**, then **Deploy** and copy the **Web app URL** (it ends in `/exec`).
7. In the portal, open **Admin → Settings → Calendar subscriptions**, paste the address and save.
   **Subscribe** now shows on the Calendar page for everyone.

Good to know:

- "Anyone" here means anyone with a member's link. Without a valid link the script returns an empty
  calendar, and it only ever hands out events.
- After you change `Code.gs`, use **Deploy → Manage deployments → edit (pencil) → Version: New version
  → Deploy**. That keeps the same address, so nobody has to subscribe again. A brand-new deployment
  gets a new address, and you'd have to paste it into Settings and everyone would have to resubscribe.
- Calendar apps decide how often they check. Google Calendar can take up to a day to show a change;
  Apple Calendar and Outlook are usually quicker. The event's own page in the portal is always current.

## 10. Recent Drive changes in spaces (optional)

A space's **Google Drive folder** panel can list what changed lately in that folder and its subfolders:
the file, who changed it and when, like "Power board schematic v3 · Edited by Zoe Park · 2 hours ago".
The portal itself can only see the Drive files people pick, so a third small Apps Script does the
looking. It runs as the club Google account and checks every 15 minutes.

1. Publish the latest **`firebase/firestore.rules`** first (Firestore → Rules → paste → Publish). They
   let members read this list for the spaces they can open.
   - If the Firebase project belongs to a personal account rather than the club account, let the club
     account save the list without owning the project. Signed in as the owner, open
     **console.cloud.google.com → IAM & Admin → IAM → Grant access**, enter the club account and give it
     two roles: **Cloud Datastore User** (read and write the portal's database) and **Service Usage
     Consumer** (use the project's database service). It can't change the project's settings, rules or
     billing.
2. Signed in as the club account, open **script.google.com → New project** and name it
   `ER portal Drive activity`. A private window signed in to only that account avoids Google picking
   another account you're signed in to.
3. Replace **Code.gs** with `drive-activity/Code.gs`. Then **Project Settings → Show "appsscript.json"
   manifest file in editor**, and replace `appsscript.json` with `drive-activity/appsscript.json`.
4. **Project Settings → Script properties → Add script property:** `FIREBASE_PROJECT_ID`, your Project ID.
5. Pick **setup** in the function menu and click **Run**, then allow it (**Advanced → Go to ER portal
   Drive activity (unsafe) → Allow**). The log says "Firestore OK" and "Drive OK, running as …", and
   it starts checking every 15 minutes.
   - If it says the Google Drive API is off, open the link it prints, click **Enable**, wait a minute and
     run **setup** again.
   - If it says the Firestore API isn't turned on, set the script's Google Cloud project to your Firebase
     project number, as in step 8b, then run **setup** again.
6. The account needs to be able to open each space's folder. If someone else owns a folder, share it
   with that account as a **Viewer**. Until then, the space's leads see a note saying which account to
   share it with.

Good to know:
- It looks back 30 days and three subfolders deep, and keeps the latest 12 changes for each space.
- File names and who changed them show to everyone who can open the space, even people who can't open
  the files in Drive, so only link folders meant for the team.
- Its Drive permission is "See information about your Google Drive files": names, dates and who changed
  them. It can't open, download or change any file.
- Members never get the account's permissions. They only read the list the script saves. Don't share
  the script project with anyone, because an editor could change what it does.
- Run **stop** to turn it off.

---

## 11. Finance, Forms and Workflows

Nothing to install. Publish the latest `firebase/firestore.rules` (step 4) and they work.

- **Forms** (everyone): ask to buy something, turn in the receipt, confirm you were paid.
- **Finance** (Treasurers and the officers who approve): one list of what needs doing, from approval to ASG to paid.
- **Workflows** (leads and admins): fills in the college's Fundraising Event Request as a PDF and tracks its deadlines.

Until someone is picked, admins act as Treasurer. Open **Finance → Settings** and choose:

- **Treasurers**, who sign the financial approval, check receipts and track ASG.
- **Officers who can approve**, the Executive Board officers who give the second approval.

A purchase needs both signatures from two different people, and nobody can approve their own. The rules enforce that,
not just the website.

Things to know:

- Receipt photos are shrunk and kept in the database, so there is no file storage to set up. PDF receipts go in the
  club Drive and are linked. To keep using your Requisition Google Form for uploads, paste its link in Finance → Settings.
- The portal never stores student IDs. Keep those on the Reimbursement Ledger, where ASG needs them.
- **Export** in Finance gives CSV files in the Master Finance sheet's own columns (Purchase App and Reimbursement Ledger).
  **Totals** shows the Encumbrances and Accrued numbers for MAIN.
- The club account number typed into a fundraiser request is saved with that request, which only leads and admins can read.
  It is never in the website's code.
- If the college changes the Fundraising Event Request, replace `portal/assets/forms/fundraising-event-request.pdf` and
  update the line positions at the top of `portal/js/lib/fundraiser-pdf.js`.

---

## How the portal keeps things secure

- **Only approved members see anything.** A new Google account can only ask to join. Until an admin
  approves it, it sees its own request and nothing else.
- **Private spaces stay private.** The rules check every page, task and page list against the people
  an admin added, and nobody can add themselves. Signed-in members can see a private space's name
  and description, but not its pages, tasks or Drive folder.
- **The Discord bot holds no keys to the database.** It runs as the club Google account, which already
  owns the Firebase project, and its Discord token lives in the script's properties, which only that
  account can see. It only acts on posts from officers.
- **Notifications stay between the portal and each device.** A device's notification address and keys
  are readable only by its owner and the bot, each notification is encrypted for that one device, and
  they only go to Apple's, Google's, Mozilla's or Microsoft's push services.
- **The rules run on Google's servers.** The website's code is public, so every permission lives in
  `firebase/firestore.rules`, which Firestore checks on every read and write. Changing the website's
  JavaScript can't get around it.
- **Hours can't be backdated.** Clock-in and clock-out use Google's server clock, not the phone's.
  A forgotten clock-out becomes a fix request that a lead approves. Leads can't approve their own.
- **Every lead and admin change is logged.** Approvals, edits to hours, role changes, settings and
  deletions go to **Admin → Audit log**, which nobody can edit or delete from the portal.
- **No passwords.** People sign in with Google, so Google's protections (including 2-step
  verification) apply.
- **Injected scripts are blocked.** The portal page has a Content Security Policy that only allows
  code from this site and Google's sign-in, database and Drive services. Text members write is
  sanitized before it's shown.
- **No location tracking.** The portal never asks for or stores anyone's location, and the rules
  reject a session that tries to include one.

## Hardening (optional, do after everything works)

- **Restrict the Firebase API key.** Credentials → **Browser key (auto created by Firebase)** →
  Websites: `https://engineeringrenaissance.org/*` and `https://YOUR-PROJECT.firebaseapp.com/*`
  (sign-in breaks without the second one). Then sign in again to confirm it still works.
- **App Check** blocks scripts that aren't running on your site from using the database. Firebase
  console → **App Check** → register the web app with **reCAPTCHA Enterprise**, put the site key in
  `appCheckSiteKey` in `portal/config.js`, upload, wait a few days to confirm the metrics show
  verified requests, then click **Enforce** for Cloud Firestore.
- **Keep at least two admins**, and mark people who leave as **Inactive** instead of deleting them so
  their hours stay attached to a name.
- **Back up each term.** Reports → Export → **Every session as CSV** (or to Google Sheets) at the end
  of every term, and keep the file in the club Drive.

## Each term

1. **Admin → Settings:** new term name, dates and goals.
2. **Admin → Members:** mark graduated members **Inactive**.
3. Export last term's hours (above).

## Troubleshooting

| What you see | Fix |
|---|---|
| "This web address isn't on the Firebase authorized domains list" | Step 3.2. |
| Sign-in window flashes and closes, or "Your browser blocked the Google sign-in window" | Allow pop-ups for engineeringrenaissance.org. On iPhone, open the portal in Safari rather than inside another app. |
| Only some people can sign in | The Google Auth Platform publishing status is still "Testing" (step 3.3). |
| "A database index is still being set up" | Step 4.3, then wait a few minutes. |
| "You don't have permission to do that" | The rules in step 4.2 weren't published, or the person's role doesn't allow it. |
| Drive picker says "API developer key is invalid" | Add `https://docs.google.com/*` to the picker key's website list (step 7.4). |
| A Google feature stops loading | Open the browser console. A "Content Security Policy" message names the blocked address; add it to the matching line at the top of `portal/index.html`. |
| A Discord post that mentions the bot gets no ✅ | Check that the bot can see that channel (step 8a.4) and that the post mentions the bot itself, not just its name in text. The script's **Executions** page at script.google.com shows each run and any error. |
| A member gets no DMs | Their **Profile → Discord username** must be their username, not their display name, and they must allow DMs from server members (in Discord: the server's name → **Privacy Settings → Direct Messages**). The script's **Executions** page says why each DM was skipped. If **checkSetup** says Discord won't let the bot look members up, turn on **Server Members Intent** (Discord developer portal → your app → **Bot**). |
| A member gets no notifications | **Your profile → Notifications** on that device should say "On for this …". On iPhone and iPad they must open the portal from the Home Screen and turn them on there. **Send a test**; if nothing pops up, check the phone's Focus or Do Not Disturb, and that the browser may show notifications (system settings). **checkSetup** shows how many devices have them on. |
| checkSetup says the relay can't send notifications yet | Paste the new `discord-relay/worker.js` into the Worker and click **Deploy** (step 8d.1). |
| The bot's log says code 40333 | Discord turned away a request from Google Apps Script. Set up the relay (step 8a.5) and add `DISCORD_RELAY_URL` and `DISCORD_RELAY_KEY` to the script properties. |
| The bot replied that a role isn't linked | Link the role to a subteam (step 8c), then edit the Discord post. It goes up within 10 minutes. |
| Everything says "Quota exceeded" | Over the free daily limit; it resets at midnight Pacific time. If it happens often, upgrade the Firebase project to the Blaze plan, where the same usage costs cents. |

## For developers

- **No build step.** The portal is plain ES modules (`portal/js`), styled by `portal/app.css`.
  Edit, commit, and GitHub Pages serves it.
- **Try it locally:** from the repository root run `python3 -m http.server 8000` and open
  `http://localhost:8000/portal/?demo` for the demo (sample data, kept in the browser), or fill in `config.js`
  to use Firebase (`localhost` is an authorized domain by default). The demo opens only on `localhost`: the live
  site has no way into it.
- **Libraries** (Firebase, Preact + htm, DOMPurify, Editor.js) and fonts are bundled into
  `portal/vendor` and `portal/assets/fonts` so the site loads nothing from outside CDNs. To upgrade
  one: `cd portal/tools && npm install && npm run vendor`.
- **Rules tests:** `cd firebase && npm install && npm test` (needs Java 21+ for the Firestore
  emulator). Run them after any change to `firestore.rules`. GitHub runs them too, along with the
  Discord bot's tests, whenever `firebase/` or `discord-bot/` changes: see the **Actions** tab
  (`.github/workflows/portal-checks.yml`).
- **Home Screen app:** on phones, `portal/js/views/install.js` offers to add the portal to the Home
  Screen: a one-tap Install button where the browser allows it (Chrome, Edge and Samsung Internet on
  Android), and step-by-step instructions on iPhone and iPad, which don't let websites prompt. "Not
  now" hides it for two weeks; it's always in the menu as **Add to Home Screen**. The app's name,
  icons and colors are in `portal/manifest.webmanifest`.
- **Discord bot:** `discord-bot/Code.gs` is the whole bot. `node --test discord-bot/bot.test.mjs`
  runs it against a pretend Discord server and database. After changing it, paste it into the Apps
  Script project again.
- **Notifications:** `portal/sw.js` is the service worker (it shows each notification and opens its page
  when tapped), `portal/js/lib/push.js` signs a device up, and `portal/js/views/notifications.js` is the
  section on Your profile and the prompt on Home. Devices are `pushSubs/{SHA-256 of the push address}`,
  choices are `users/{uid}.notify`, and the bot publishes the public key in `config/push`. The bot decides
  who hears about what (`discord-bot/Code.gs`, "Telling people"); the relay encrypts and signs each one
  (RFC 8291 and 8292). `node --test discord-relay/relay.test.mjs` checks the encryption against RFC 8291's
  worked example.
- **Spaces:** `spaces/{id}` holds a space's name, subsidiary and whether it's private; its page list
  and Drive folder are in `spaceContent/{id}` and its tasks in `spaces/{id}/tasks`, so the rules can
  check access by the space id in the path. `users/{uid}.spaces` lists the private spaces someone can
  open. A space's icon is `icon` (an emoji) or `iconImage`, a picture of at most 128 px that
  `portal/js/lib/picture.js` makes in the browser and stores as a data: URL. The rules accept only
  PNG, JPEG or WebP data URLs up to 50,000 characters, so an icon can't be a link to another site.
- **Calendar feed:** `calendar-feed/Code.gs` serves `calendarFeeds/{id}` links (a random 32-character
  id plus the subteams to show) as iCalendar. It reads Firestore as the club account and caches each
  feed for 5 minutes. Members create and change only their own links (`firestore.rules`).
- **Guided tour:** `portal/js/views/tour.js`. Steps point at elements with `data-tour="…"`; a step
  whose element isn't on screen is skipped. In the live portal it starts on a member's first visit
  and saves `tourDone` on their profile; in the demo it starts after every sign-in. **Take the tour**
  in the menu runs it again.
- **Deploying rules from the command line** instead of pasting them: copy
  `firebase/.firebaserc.example` to `firebase/.firebaserc`, set your project ID, then
  `npx firebase login` and `npm run deploy:rules`.
- Map of the code: `portal/js/data/` (Firebase and demo backends behind one API),
  `portal/js/views/` (one file per screen), `portal/js/lib/` (store, router, dates, UI kit),
  `portal/js/google/drive.js` (picker, previews, Sheets export).
- **ASCII logos:** the bull on the sign-in screens and both logos on the public site are drawn by
  `portal/js/art/engine.js` from class maps of `logo.png` and `crushdepth.png`
  (`portal/js/art/bull-map.js`, `crush-map.js`). If a logo changes, rebuild its map from
  `portal/tools`: `python3 ascii-logo.py ../../logo.png ../js/art/bull-map.js` or
  `python3 ascii-logo.py ../../crushdepth.png ../js/art/crush-map.js --width 200` (needs Pillow).
  Every animation has a pause button, stops when the tab is hidden, and stays still for anyone
  who has reduced motion turned on.
- **Pool water:** the Crush Depth sections use `caustics.png`, a seamless light texture, drifting
  over a blue gradient (`.pool` in `index.html`).
- **Sponsors:** edit `sponsorTiersData` near the bottom of `index.html`; each logo is an image file
  next to it (`sponsor-*.png`). Wordmarks that are white in the original are saved in dark ink so
  they show on the white site.
- **Public site fonts and art:** `index.html` loads its fonts from `portal/assets/fonts` and the
  ASCII art from `portal/js/art`, so keep those folders when moving files around.
