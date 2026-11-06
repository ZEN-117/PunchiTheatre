// The box office API on Netlify: the same Express app as `npm start`, run inside a Netlify Function.
// Netlify Functions have no lasting disk, so the data (db.json) and uploaded files (receipts, posters) are kept in
// Netlify Blobs: loaded into /tmp when an instance starts, reloaded when another instance has changed them, and
// saved back after every request. Without a Blobs context (e.g. a local test) it simply runs on /tmp.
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
const SUBDIRS = ['receipts', 'media'];
let app, run, dbmod, store = null;
let etag = null, savedText = '';
const known = new Set(); // file keys already in the store

const fileKey = (sub, name) => `files/${sub}/${name}`;
const localPath = (key) => path.join(DIR, key.replace(/^files\//, ''));

async function useStore(event) {
  try {
    connectLambda(event);
    store = getStore('punchi-theatre');
  } catch {
    store = null; // no Blobs here: data lives on this instance's /tmp only
  }
}

async function pullDb() {
  if (!store) return;
  const meta = await store.getMetadata('db.json').catch(() => null);
  if (!meta || meta.etag === etag) return;
  const text = await store.get('db.json', { type: 'text' }).catch(() => null);
  if (!text) return;
  etag = meta.etag;
  savedText = text;
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(path.join(DIR, 'db.json'), text);
  if (dbmod) dbmod.replaceData(JSON.parse(text));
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

async function push() {
  if (!store) return;
  dbmod.flush();
  const text = fs.readFileSync(path.join(DIR, 'db.json'), 'utf8');
  if (text !== savedText) {
    await store.set('db.json', text);
    savedText = text;
    etag = (await store.getMetadata('db.json'))?.etag || null;
  }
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

async function boot(event) {
  for (const sub of SUBDIRS) fs.mkdirSync(path.join(DIR, sub), { recursive: true });
  await useStore(event);
  // storage problems must never stop the box office: carry on from /tmp and log them
  await pullDb().catch((err) => console.error('[blobs] load failed', err));
  await pullFiles().catch((err) => console.error('[blobs] files failed', err));
  dbmod = await import('../../lib/db.js');
  ({ default: app } = await import('../../server.js'));
  run = serverless(app, { binary: ['image/*', 'application/pdf', 'application/octet-stream'] });
  if (store && !savedText) await push().catch((err) => console.error('[blobs] first save failed', err));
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
  const res = await run(event, context);
  await push().catch((err) => console.error('[blobs] save failed', err));
  return res;
};
