# Drive activity

Shows what changed recently in each space's Google Drive folder. The portal only has Google's narrowest
Drive permission (the files someone picks), so it can't list a folder itself. This Google Apps Script runs
under the account that owns the Firebase project. Every 15 minutes it looks through each space's linked
folder, and its subfolders three levels down, for the files changed in the last 30 days. It saves the
latest 12 at `driveActivity/{spaceId}`, and the portal lists them under the space's Google Drive folder.

- `Code.gs`: the whole script. Paste it into the Apps Script project.
- `appsscript.json`: the project's manifest (time zone, permissions, and the Drive API turned on).
- `activity.test.mjs`: tests against a pretend Drive and database. Run them with
  `node --test drive-activity/activity.test.mjs`.

Setup is in `SETUP.md`, step 10.
