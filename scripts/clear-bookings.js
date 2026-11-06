// Removes every customer booking, uploaded receipt, customer account and sign-in session — e.g. test data
// before going live. Keeps the event set-up (venues, shows, prices, settings) and the admin accounts.
// Stop the server first: it keeps the data in memory and would write the old copy back.
import '../lib/env.js';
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
  console.error(`Port ${port} is in use — stop the server first, then run this again.`);
  process.exit(1);
}
if (!fs.existsSync(file)) {
  console.log('No data yet — nothing to clear.');
  process.exit(0);
}

const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const counts = { bookings: data.bookings?.length || 0, accounts: data.users?.length || 0, sessions: data.sessions?.length || 0 };
data.bookings = [];
data.users = [];
data.sessions = [];
fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 2));
fs.renameSync(file + '.tmp', file);

const receiptDir = path.join(dir, 'receipts');
let receipts = 0;
for (const f of fs.existsSync(receiptDir) ? fs.readdirSync(receiptDir) : []) {
  fs.rmSync(path.join(receiptDir, f), { force: true });
  receipts++;
}
// copies kept by data-format upgrades hold old bookings and accounts too
const backups = fs.readdirSync(dir).filter((f) => /^db\.backup-\d+\.json$/.test(f));
for (const f of backups) fs.rmSync(path.join(dir, f));

console.log(`Cleared ${counts.bookings} bookings, ${receipts} receipts, ${counts.accounts} customer accounts, ${counts.sessions} sessions, ${backups.length} old backups.`);
console.log('Kept: shows, prices, settings and admin accounts.');
