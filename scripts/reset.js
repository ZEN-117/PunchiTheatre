// Wipes data/ (bookings, receipts, settings) so the next start begins from the defaults.
import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve(process.env.DATA_DIR || 'data');
fs.rmSync(dir, { recursive: true, force: true });
console.log('Data reset. Defaults will be loaded on next start.');
