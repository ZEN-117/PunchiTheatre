// Daily backup of everything the site keeps (bookings, accounts, settings, receipts):
//   npm run backup   → copies data/db.json and data/receipts/ into data/backups/<date>/ and keeps the last 14 days.
// Safe while the server runs (db.json is always written whole). Run it every night from cron, as www-data:
//   15 3 * * * cd /var/www/absurddreams && sudo -u www-data npm run backup >/dev/null 2>&1
// To restore a day: systemctl stop absurddreams, copy that folder's db.json and receipts/ back into data/, start.
import '../lib/env.js';
import fs from 'node:fs';
import path from 'node:path';

const KEEP_DAYS = 14;
const dir = path.resolve(process.env.DATA_DIR || 'data');
const file = path.join(dir, 'db.json');
if (!fs.existsSync(file)) {
  console.log('No data yet: nothing to back up.');
  process.exit(0);
}

const day = new Date().toISOString().slice(0, 10);
const root = path.join(dir, 'backups');
const dest = path.join(root, day);
fs.mkdirSync(dest, { recursive: true });
fs.copyFileSync(file, path.join(dest, 'db.json'));
const receipts = path.join(dir, 'receipts');
if (fs.existsSync(receipts)) fs.cpSync(receipts, path.join(dest, 'receipts'), { recursive: true });

// keep the newest KEEP_DAYS days
const days = fs.readdirSync(root).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
for (const old of days.slice(0, Math.max(0, days.length - KEEP_DAYS))) fs.rmSync(path.join(root, old), { recursive: true, force: true });

const n = fs.existsSync(path.join(dest, 'receipts')) ? fs.readdirSync(path.join(dest, 'receipts')).length : 0;
console.log(`Backed up to ${dest} (db.json + ${n} receipt${n === 1 ? '' : 's'}); keeping the last ${KEEP_DAYS} days.`);
