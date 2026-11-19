// Proves that simultaneous requests on Netlify can't overwrite each other's data.
//
// Starts several processes, each one a separate "Netlify instance" of netlify/functions/api.mjs with its own /tmp,
// all sharing one stand-in for Netlify Blobs (a folder) that enforces the same conditional-write rules. They fire
// at the same moment:
//   · N bookings for N different seats  → all N must be in the saved data
//   · M bookings for ONE seat           → exactly one booking; the others are told the seat was just taken
//   · K venue-hire enquiries            → all K saved, and each sends its two emails exactly once
// Run: node scripts/test-concurrency.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- the shared stand-in store
class FolderStore {
  constructor(dir) { this.dir = dir; fs.mkdirSync(dir, { recursive: true }); }
  file(key) { return path.join(this.dir, encodeURIComponent(key)); }
  async lock(fn) {
    const lock = path.join(this.dir, '.lock');
    for (;;) {
      try { fs.mkdirSync(lock); break; } catch { await sleep(2 + Math.random() * 4); }
    }
    try { return await fn(); } finally { fs.rmSync(lock, { recursive: true, force: true }); }
  }
  meta(key) { try { return JSON.parse(fs.readFileSync(this.file(key) + '.meta', 'utf8')); } catch { return null; } }
  async getWithMetadata(key) {
    return this.lock(() => {
      const m = this.meta(key);
      if (!m) return null;
      return { data: fs.readFileSync(this.file(key), 'utf8'), etag: m.etag, metadata: m.metadata || {} };
    });
  }
  async get(key, { type } = {}) {
    if (!fs.existsSync(this.file(key))) return null;
    const buf = fs.readFileSync(this.file(key));
    return type === 'arrayBuffer' ? buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) : buf.toString('utf8');
  }
  async set(key, data, opts = {}) {
    return this.lock(() => {
      const m = this.meta(key);
      if (opts.onlyIfNew && m) return { modified: false };
      if (opts.onlyIfMatch && (!m || m.etag !== opts.onlyIfMatch)) return { modified: false };
      const etag = `"${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}"`;
      fs.writeFileSync(this.file(key), typeof data === 'string' ? data : Buffer.from(data));
      fs.writeFileSync(this.file(key) + '.meta', JSON.stringify({ etag, metadata: opts.metadata || {} }));
      return { modified: true, etag };
    });
  }
  async list({ prefix = '' } = {}) {
    const blobs = fs.readdirSync(this.dir).filter((f) => !f.endsWith('.meta') && !f.startsWith('.')).map(decodeURIComponent).filter((k) => k.startsWith(prefix)).map((key) => ({ key }));
    return { blobs };
  }
  async delete(key) { fs.rmSync(this.file(key), { force: true }); fs.rmSync(this.file(key) + '.meta', { force: true }); }
}

// ---------------------------------------------------------------- one instance (child process)
async function worker([, , , storeDir, dataDir, startAt, action, arg, n]) {
  process.env.DATA_DIR = dataDir;
  process.env.ADMIN_USERNAME = 'test';
  process.env.ADMIN_PASSWORD = 'test-password-123';
  delete process.env.RESEND_API_KEY;
  globalThis.__punchiTestStore = new FolderStore(storeDir);
  const { handler } = await import(pathToFileURL(path.join(ROOT, 'netlify/functions/api.mjs')).href);
  let cookie = '';
  const who = ['Ama', 'Bandu', 'Chamari', 'Dilan', 'Eranga', 'Farah', 'Gayan', 'Hasini'].at(Number(n) - 1) + ' Perera';
  const call = async (method, p, body) => {
    const headers = { host: 'test.local', origin: 'https://test.local', 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${n}`, ...(cookie ? { cookie } : {}) };
    const res = await handler({ httpMethod: method, path: p, headers, body: body ? JSON.stringify(body) : null, isBase64Encoded: false, requestContext: { identity: { sourceIp: `10.0.0.${n}` } } }, {});
    const set = [].concat(res.multiValueHeaders?.['set-cookie'] || res.headers?.['set-cookie'] || []);
    if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
    return { status: res.statusCode, body: JSON.parse(res.body || '{}') };
  };
  const cfg = await call('GET', '/api/config');
  // an account to book with (these sign-ups race each other too)
  const reg = await call('POST', '/api/auth/register', { name: who, email: `guest${n}-${action}-${process.pid}@example.com`, phone: `07700000${String(n).padStart(2, '0')}`, password: 'a-long-test-password-1' });
  if (reg.status !== 201) { process.stdout.write(JSON.stringify({ n, status: reg.status, error: 'register: ' + reg.body.error, mails: 0 })); return; }
  const show = cfg.body.shows.find((s) => s.seated && s.onSale);
  while (Date.now() < Number(startAt)) await sleep(1);
  let r;
  if (action === 'book') r = await call('POST', '/api/bookings', { showId: show.id, seats: [arg], name: who, phone: `07700000${String(n).padStart(2, '0')}`, email: `guest${n}@example.com` });
  if (action === 'hire') r = await call('POST', '/api/hire', { packageId: 'rehearsal', dates: [{ date: arg, session: 'morning' }], contact: { name: who, phone: `07711111${String(n).padStart(2, '0')}`, email: `hirer${n}@example.com` }, event: { title: `Test event ${n}` } });
  const mails = fs.existsSync(path.join(dataDir, 'mail-preview')) ? fs.readdirSync(path.join(dataDir, 'mail-preview')).length : 0;
  process.stdout.write(JSON.stringify({ n, action, arg, status: r.status, ref: r.body.ref || null, error: r.body.error || null, mails }));
}

// ---------------------------------------------------------------- the test
async function round(name, jobs, storeDir, base) {
  const startAt = Date.now() + 4000; // every instance boots first, then they all fire at this moment
  const runs = jobs.map(([action, arg], i) => new Promise((resolve) => {
    const dataDir = path.join(base, `${name}-${i}`);
    const p = spawn(process.execPath, [fileURLToPath(import.meta.url), 'worker', storeDir, dataDir, String(startAt), action, arg, String(i + 1)], { cwd: ROOT, env: { ...process.env, NODE_NO_WARNINGS: '1' } });
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', () => {
      const replays = (err.match(/save clashed/g) || []).length;
      try { resolve({ ...JSON.parse(out.trim().split('\n').pop()), replays }); } catch { resolve({ crashed: true, out: out.slice(-400), err: err.slice(-1200) }); }
    });
  }));
  return Promise.all(runs);
}

async function main() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'punchi-race-'));
  const storeDir = path.join(base, 'blobs');
  const store = new FolderStore(storeDir);
  const saved = async () => JSON.parse((await store.getWithMetadata('db.json')).data);
  let ok = true;
  const check = (cond, label) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`); ok &&= cond; };

  const seats = ['E4', 'E5', 'E6', 'E7', 'E8', 'E9'];
  const r1 = await round('different-seats', seats.map((s) => ['book', s]), storeDir, base);
  if (r1.some((r) => r.crashed)) console.log(r1.find((r) => r.crashed));
  const d1 = await saved();
  const booked1 = d1.bookings.filter((b) => b.seats?.some((s) => seats.includes(s)));
  check(r1.every((r) => r.status === 201), `${seats.length} simultaneous bookings for different seats all succeeded (${r1.map((r) => r.status).join(' ')})`);
  if (r1.some((r) => r.status !== 201)) console.log('      errors:', [...new Set(r1.map((r) => r.error))].join(' | '));
  check(booked1.length === seats.length, `all ${seats.length} are in the saved data (found ${booked1.length})`);
  console.log(`      saves that clashed and were run again: ${r1.reduce((a, r) => a + (r.replays || 0), 0)}`);

  const r2 = await round('same-seat', Array.from({ length: 5 }, () => ['book', 'G10']), storeDir, base);
  const d2 = await saved();
  const g10 = d2.bookings.filter((b) => b.seats?.includes('G10') && ['awaiting_payment', 'pending_review', 'confirmed'].includes(b.status));
  check(r2.filter((r) => r.status === 201).length === 1, `5 people after seat G10 at once: exactly one got it (${r2.map((r) => r.status).join(' ')})`);
  check(g10.length === 1, `G10 is held by exactly one booking in the saved data (found ${g10.length})`);
  console.log(`      saves that clashed and were run again: ${r2.reduce((a, r) => a + (r.replays || 0), 0)}`);
  console.log('      the others were told:', [...new Set(r2.filter((r) => r.status !== 201).map((r) => r.error))].join(' | '));

  const day = (k) => new Date(Date.now() + (40 + k) * 864e5).toISOString().slice(0, 10);
  const r3 = await round('hires', [0, 1, 2, 3].map((k) => ['hire', day(k)]), storeDir, base);
  const d3 = await saved();
  check(r3.every((r) => r.status === 201), `4 simultaneous hire enquiries all succeeded (${r3.map((r) => r.status).join(' ')})`);
  if (r3.some((r) => r.status !== 201)) console.log('      errors:', [...new Set(r3.map((r) => r.error))].join(' | '));
  console.log(`      saves that clashed and were run again: ${r3.reduce((a, r) => a + (r.replays || 0), 0)}`);
  check(d3.hires.filter((h) => /^Test event/.test(h.event.title)).length === 4, 'all 4 are in the saved data');
  check(r3.every((r) => r.mails === 2), `each enquiry emailed exactly twice, customer + box office, even when replayed (${r3.map((r) => r.mails).join(' ')})`);

  fs.rmSync(base, { recursive: true, force: true });
  console.log(ok ? '\nAll checks passed.' : '\nSome checks FAILED.');
  process.exit(ok ? 0 : 1);
}

if (process.argv[2] === 'worker') worker(process.argv).catch((err) => { console.error(err); process.exit(1); });
else main();
