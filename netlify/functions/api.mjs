// The box office API on Netlify: the same Express app as `npm start`, run inside a Netlify Function.
// Netlify Functions have no lasting disk, so the data (db.json) and uploaded files (receipts, posters) are kept in
// Netlify Blobs: loaded into /tmp when an instance starts, reloaded when another instance has changed them, and
// saved back after every request. Without a Blobs context (e.g. a local test) it simply runs on /tmp.
//
// Several instances can run at once, so saves are conditional. Each save carries the version tag (etag) of the copy
// it started from, and Netlify Blobs refuses it if anyone saved in between. The request is then run again on top of
// the newer copy, so two people booking in the same second can never overwrite each other (and two people after the
// same seat get one booking and one "just taken"). Each save also carries a version number, so a slightly stale
// cached read is never loaded over newer data. Emails go out only once a request's save has succeeded.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import serverless from 'serverless-http';
import { connectLambda, getStore } from '@netlify/blobs';

let here = process.cwd();
try { here = path.dirname(fileURLToPath(import.meta.url)); } catch {}
// where the project files (public/…) ended up in the deployed bundle
const root = [process.env.LAMBDA_TASK_ROOT, path.resolve(here, '../..'), process.cwd(), here]
  .filter(Boolean)
  .find((d) => fs.existsSync(path.join(d, 'public', 'index.html'))) || process.cwd();
process.env.APP_ROOT ||= root;
process.env.DATA_DIR ||= '/tmp/punchi-data';
process.env.COOKIE_SECURE ||= '1';
process.env.TRUST_PROXY ||= '1';
if (!process.env.SITE_URL && process.env.URL) process.env.SITE_URL = process.env.URL;

const DIR = process.env.DATA_DIR;
const DB_PATH = path.join(DIR, 'db.json');
const SUBDIRS = ['receipts', 'media'];
const TRIES = 5; // a request runs at most this many times when its saves keep clashing
let app, run, dbmod, mailmod, store = null;
let etag = null, version = 0, savedText = ''; // the copy this instance holds: its tag, its version, its text
const known = new Set(); // file keys already in the store

const fileKey = (sub, name) => `files/${sub}/${name}`;
const localPath = (key) => path.join(DIR, key.replace(/^files\//, ''));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function useStore(event) {
  // a local test can hand in a stand-in store (scripts/test-concurrency.mjs)
  if (globalThis.__punchiTestStore) { store = globalThis.__punchiTestStore; return; }
  try {
    connectLambda(event);
    store = getStore('punchi-theatre');
  } catch {
    store = null; // no Blobs here: data lives on this instance's /tmp only
  }
}

// The freshest read the environment allows. A strong read needs Netlify's uncached address, which some setups
// don't provide; then an ordinary (cached) read, whose staleness the version number guards against.
async function readRemote() {
  try {
    return await store.getWithMetadata('db.json', { type: 'text', consistency: 'strong' });
  } catch {
    return await store.getWithMetadata('db.json', { type: 'text' });
  }
}

function load(r) {
  etag = r.etag || null;
  version = Number(r.metadata?.v) || 0;
  savedText = r.data;
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(DB_PATH, r.data);
  if (dbmod) dbmod.replaceData(JSON.parse(r.data));
}

// Take the stored copy if it is newer than ours (never an older cached one)
async function pullDb() {
  if (!store) return;
  const r = await readRemote();
  if (!r?.data || r.etag === etag) return;
  if ((Number(r.metadata?.v) || 0) < version) return;
  load(r);
}

// After a clash: wait for the newer copy someone else saved (a cached read can lag a moment)
async function pullNewer() {
  for (let i = 0; i < 6; i++) {
    const r = await readRemote().catch(() => null);
    if (r?.data && r.etag !== etag && (Number(r.metadata?.v) || 0) >= version) return load(r);
    await sleep(120 * (i + 1));
  }
  // nothing newer readable yet: at least drop this run's unsaved changes, so the next run starts clean
  if (savedText) load({ data: savedText, etag, metadata: { v: version } });
}

async function pullFiles() {
  if (!store) return;
  const { blobs } = await store.list({ prefix: 'files/' }).catch((err) => {
    console.error('[blobs] list failed', err);
    return { blobs: [] };
  });
  for (const b of blobs) {
    known.add(b.key);
    const p = localPath(b.key);
    if (fs.existsSync(p)) continue;
    const buf = await store.get(b.key, { type: 'arrayBuffer' });
    if (buf) fs.writeFileSync(p, Buffer.from(buf));
  }
}

async function pushFiles() {
  const present = new Set();
  for (const sub of SUBDIRS) {
    for (const name of fs.readdirSync(path.join(DIR, sub))) {
      if (name.endsWith('.upload') || name.startsWith('.')) continue;
      const key = fileKey(sub, name);
      present.add(key);
      if (!known.has(key)) {
        await store.set(key, fs.readFileSync(path.join(DIR, sub, name)));
        known.add(key);
      }
    }
  }
  for (const key of [...known]) {
    if (!present.has(key)) { await store.delete(key).catch(() => {}); known.delete(key); }
  }
}

// Save this request's changes, only if the stored copy is still the one we started from.
// 'saved' | 'unchanged' | 'clash'
async function commit() {
  if (!store) return 'unchanged';
  dbmod.flush();
  const text = fs.readFileSync(DB_PATH, 'utf8');
  let outcome = 'unchanged';
  if (text !== savedText) {
    const next = version + 1;
    const w = await store.set('db.json', text, etag ? { onlyIfMatch: etag, metadata: { v: next } } : { onlyIfNew: true, metadata: { v: next } });
    if (!w?.modified) return 'clash';
    etag = w.etag || null;
    version = next;
    savedText = text;
    outcome = 'saved';
  }
  await pushFiles();
  return outcome;
}

async function boot(event) {
  for (const sub of SUBDIRS) fs.mkdirSync(path.join(DIR, sub), { recursive: true });
  await useStore(event);
  // storage problems must never stop the box office: carry on from /tmp and log them
  await pullDb().catch((err) => console.error('[blobs] load failed', err));
  await pullFiles().catch((err) => console.error('[blobs] files failed', err));
  dbmod = await import('../../lib/db.js');
  mailmod = await import('../../lib/mail.js');
  ({ default: app } = await import('../../server.js'));
  run = serverless(app, { binary: ['image/*', 'application/pdf', 'application/octet-stream'] });
  // the very first start: store the starting data (if another instance beat us to it, take theirs)
  if (store && !savedText) {
    const first = await commit().catch((err) => (console.error('[blobs] first save failed', err), 'failed'));
    if (first === 'clash') await pullNewer();
  }
}

export const handler = async (event, context) => {
  // requests arrive either as /api/… or rewritten to /.netlify/functions/api/api/…
  event.path = String(event.path || '/').replace(/^\/\.netlify\/functions\/api/, '') || '/';
  if (!app) {
    try {
      await boot(event);
    } catch (err) {
      console.error('[api] start failed', err);
      app = null;
      return { statusCode: 500, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ error: 'The box office could not start.', detail: String(err?.stack || err).slice(0, 1500), root }) };
    }
  } else {
    await useStore(event);
    await pullDb().catch((err) => console.error('[blobs] reload failed', err));
    // a receipt or poster uploaded through another instance
    const m = event.path.match(/^\/(?:api\/admin\/receipts|media)\/([\w.-]+)$/);
    if (m && store && !fs.existsSync(path.join(DIR, event.path.startsWith('/media') ? 'media' : 'receipts', m[1]))) await pullFiles().catch(() => {});
  }

  const original = JSON.stringify(event); // each run gets a fresh copy of the request
  for (let attempt = 1; attempt <= TRIES; attempt++) {
    mailmod.hold();
    const res = await run(JSON.parse(original), context);
    let outcome;
    try {
      outcome = await commit();
    } catch (err) {
      console.error('[blobs] save failed', err); // storage trouble: answer anyway, as before
      outcome = 'failed';
    }
    if (outcome !== 'clash') {
      await mailmod.release({ send: true });
      return res;
    }
    // someone else saved first: drop this run (and its emails), load their copy and run the request again
    console.warn(`[blobs] save clashed with another request; running ${event.httpMethod} ${event.path} again (try ${attempt + 1})`);
    await mailmod.release({ send: false });
    await sleep(40 * attempt + Math.random() * 60);
    await pullNewer();
  }
  console.error('[blobs] gave up after repeated clashes', event.path);
  return { statusCode: 503, headers: { 'content-type': 'application/json', 'retry-after': '2' }, body: JSON.stringify({ error: 'The box office is very busy right now. Please try again in a moment.' }) };
};
