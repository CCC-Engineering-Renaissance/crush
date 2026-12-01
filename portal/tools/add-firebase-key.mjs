// Run by .github/workflows/publish.yml while the site publishes: puts the Firebase API key from the
// FIREBASE_API_KEY secret into portal/config.js, so the key isn't kept in the repository.
// Needs nothing installed:  FIREBASE_API_KEY=AIza… node portal/tools/add-firebase-key.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const file = new URL('../config.js', import.meta.url);
const key = (process.env.FIREBASE_API_KEY || '').trim();
if (!/^AIza[0-9A-Za-z_-]{35}$/.test(key)) {
  console.error('The FIREBASE_API_KEY secret is missing or isn’t a Google API key. Add it in GitHub: Settings → Secrets and variables → Actions.');
  process.exit(1);
}
const before = readFileSync(file, 'utf8');
const after = before.replace(/(firebase:\s*\{[^}]*?\bapiKey:\s*)'[^']*'/, `$1'${key}'`);
if (after === before) {
  console.error('Couldn’t find firebase.apiKey in portal/config.js.');
  process.exit(1);
}
writeFileSync(file, after);
console.log('Added the Firebase API key to portal/config.js.');
