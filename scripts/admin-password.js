// Admin (step 2) password reset, for when an admin can't sign in.
//   npm run admin-password                 → lists the admin account emails
//   npm run admin-password -- you@mail.com → sets a new random password for that account and prints it once
// The new password is generated (never typed), so it doesn't end up in the shell history. Change it to one
// of your own afterwards in Admin → Settings. The account is signed out everywhere else.
// Stop the server first: it keeps the data in memory and would write the old copy back.
import '../lib/env.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const dir = path.resolve(process.env.DATA_DIR || 'data');
const file = path.join(dir, 'db.json');
const port = Number(process.env.PORT || 3000);

const inUse = await new Promise((resolve) => {
  const probe = net.createServer().once('error', () => resolve(true)).once('listening', () => probe.close(() => resolve(false)));
  probe.listen(port);
});
if (inUse) {
  console.error(`Port ${port} is in use — stop the server first (systemctl stop absurddreams), then run this again.`);
  process.exit(1);
}
if (!fs.existsSync(file)) {
  console.error('No data yet: no admin accounts exist. Open /admin and create the first one.');
  process.exit(1);
}

const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const staff = data.staff || [];
const email = String(process.argv[2] || '').trim().toLowerCase();

if (!email) {
  if (!staff.length) console.log('No admin accounts yet. Open /admin and create the first one.');
  else console.log(`Admin accounts:\n${staff.map((s) => `  ${s.email}`).join('\n')}\n\nReset one with: npm run admin-password -- <email>`);
  process.exit(0);
}

const s = staff.find((x) => x.email === email);
if (!s) {
  console.error(`No admin account for ${email}. Run "npm run admin-password" to list them.`);
  process.exit(1);
}

// Same scheme as lib/auth.js hashPassword (scrypt, per-user salt), so the server checks it as usual
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const password = crypto.randomBytes(12).toString('base64url'); // 16 characters
const salt = crypto.randomBytes(16);
s.passHash = `scrypt$${salt.toString('base64')}$${crypto.scryptSync(password, salt, 64, SCRYPT).toString('base64')}`;
s.sv = (s.sv || 0) + 1; // existing admin sign-ins for this account stop working

fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 2));
fs.renameSync(file + '.tmp', file);
console.log(`New password for ${email}:\n\n  ${password}\n\nSign in at /admin, then change it in Settings → Admin accounts. Start the server again now.`);
