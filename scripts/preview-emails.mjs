// Runs the real booking and venue-hire flows through the API (no email service needed) and saves every email they
// would send as HTML, to check the wording and the look:
//   · a booking: receipt uploaded → confirmed by the box office · another rejected · another cancelled by its owner
//   · a hire enquiry → quoted → deposit recorded (confirmed) → balance recorded (paid)
// Run: node scripts/preview-emails.mjs [output folder]   (default: ./mail-preview)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.resolve(process.argv[2] || 'mail-preview');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'punchi-mail-'));
process.env.DATA_DIR = DATA;
process.env.ADMIN_USERNAME = 'preview';
process.env.ADMIN_PASSWORD = 'preview-password-123';
process.env.SITE_URL = 'https://namel-malini-punchi-theatre.netlify.app';
delete process.env.RESEND_API_KEY;
delete process.env.NETLIFY;

const { handler } = await import(pathToFileURL(path.join(ROOT, 'netlify/functions/api.mjs')).href);
const jar = () => ({ cookie: '' });
async function call(who, method, p, body, extra = {}) {
  const headers = { host: 'preview.local', origin: 'https://preview.local', 'x-forwarded-for': `10.1.0.${Math.floor(Math.random() * 200) + 1}`, ...(who.cookie ? { cookie: who.cookie } : {}), ...extra.headers };
  let raw = null, b64 = false;
  if (extra.multipart) { headers['content-type'] = extra.multipart.type; raw = extra.multipart.body.toString('base64'); b64 = true; }
  else if (body) { headers['content-type'] = 'application/json'; raw = JSON.stringify(body); }
  const res = await handler({ httpMethod: method, path: p, headers, body: raw, isBase64Encoded: b64, requestContext: { identity: { sourceIp: headers['x-forwarded-for'] } } }, {});
  const set = [].concat(res.multiValueHeaders?.['set-cookie'] || res.headers?.['set-cookie'] || []);
  if (set.length) who.cookie = [...new Map([...who.cookie.split('; ').filter(Boolean), ...set.map((c) => c.split(';')[0])].map((c) => [c.split('=')[0], c])).values()].join('; ');
  const out = { status: res.statusCode, body: JSON.parse(res.body || '{}') };
  if (out.status >= 400) throw new Error(`${method} ${p} → ${out.status} ${out.body.error}`);
  return out.body;
}
const receipt = () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const boundary = '----punchi' + Date.now();
  const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="receipt"; filename="receipt.png"\r\nContent-Type: image/png\r\n\r\n`), png, Buffer.from(`\r\n--${boundary}--\r\n`)]);
  return { type: `multipart/form-data; boundary=${boundary}`, body };
};

const anon = jar();
const cfg = await call(anon, 'GET', '/api/config');
const show = cfg.body?.shows ? cfg.body.shows.find((s) => s.seated && s.onSale) : cfg.shows.find((s) => s.seated && s.onSale);

const customer = async (name, n) => {
  const who = jar();
  await call(who, 'POST', '/api/auth/register', { name, email: `${name.split(' ')[0].toLowerCase()}@example.com`, phone: `07722222${n}`, password: 'a-long-preview-password-1' });
  return who;
};
const book = (who, seat, name, n) => call(who, 'POST', '/api/bookings', { showId: show.id, seats: [seat], name, phone: `07722222${n}`, email: `${name.split(' ')[0].toLowerCase()}@example.com` });

// the box office
const staff = jar();
await call(staff, 'POST', '/api/admin/gate', { username: 'preview', password: 'preview-password-123' });
await call(staff, 'POST', '/api/admin/setup', { email: 'boxoffice@example.com', password: 'a-long-staff-password-1' });

// booking 1: receipt uploaded, then confirmed
const ama = await customer('Ama Perera', '11');
const b1 = await book(ama, 'D7', 'Ama Perera', '11');
await call(ama, 'POST', `/api/bookings/${b1.ref}/receipt`, null, { multipart: receipt(), headers: { 'x-access-key': b1.accessKey } });
await call(staff, 'POST', `/api/admin/bookings/${b1.ref}/status`, { status: 'confirmed' });
// booking 2: rejected
const dilan = await customer('Dilan Silva', '12');
const b2 = await book(dilan, 'D8', 'Dilan Silva', '12');
await call(staff, 'POST', `/api/admin/bookings/${b2.ref}/status`, { status: 'rejected', note: 'The transfer amount didn’t match the booking total.' });
// booking 3: cancelled by its owner
const farah = await customer('Farah Ismail', '13');
const b3 = await book(farah, 'D9', 'Farah Ismail', '13');
await call(farah, 'POST', `/api/bookings/${b3.ref}/cancel`, {}, { headers: { 'x-access-key': b3.accessKey } });

// a venue hire: enquiry → quote → deposit → balance
const day = (k) => new Date(Date.now() + (45 + k) * 864e5).toISOString().slice(0, 10);
const h = await call(anon, 'POST', '/api/hire', { packageId: 'performance', dates: [{ date: day(0), session: 'evening' }, { date: day(1), session: 'evening' }], addons: ['light-tech'], contact: { name: 'Nadeesha Fernando', org: 'Lumbini Drama Circle', phone: '0773333333', email: 'nadeesha@example.com' }, event: { title: 'Sanda Kinduru', description: 'A two-night run of a new musical play, about 150 in the audience each night.' } });
const q = await call(staff, 'POST', `/api/admin/hires/${h.ref}/quote`, { lines: [{ name: 'Performance session', qty: 2, unit: 55000 }, { name: 'Lighting technician', qty: 2, unit: 8000 }], deposit: 37800 });
await call(staff, 'POST', `/api/admin/hires/${h.ref}/payments`, { amount: 37800, method: 'bank', note: 'Deposit' });
await call(staff, 'POST', `/api/admin/hires/${h.ref}/payments`, { amount: q.quote ? q.quote.total - 37800 : 88200, method: 'bank', note: 'Balance' });

const dir = path.join(DATA, 'mail-preview');
fs.mkdirSync(OUT, { recursive: true });
const files = fs.readdirSync(dir).sort();
for (const f of files) fs.copyFileSync(path.join(dir, f), path.join(OUT, f));
console.log(`${files.length} emails saved to ${OUT}:\n` + files.map((f) => '  ' + f).join('\n'));
fs.rmSync(DATA, { recursive: true, force: true });
process.exit(0); // (skip the last delayed save into the folder just removed)
