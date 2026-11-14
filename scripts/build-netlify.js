// Builds the static half of the site for Netlify into dist/: the public pages and images, the site's scripts
// bundled and minified, the browser libraries other pages load from /vendor (three.js, Lenis, jsQR), the site address filled in, and Netlify's _headers
// (the same security headers the Node server sends) and _redirects (API and uploads → the Netlify Function).
// Run by Netlify (see netlify.toml), or locally with `npm run build:netlify`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inlineScriptHashes } from '../lib/security.js';
import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const SITE = (process.env.SITE_URL || process.env.URL || '').replace(/\/+$/, '');

const copy = (from, to) => fs.cpSync(path.join(ROOT, from), path.join(DIST, to), { recursive: true });
fs.rmSync(DIST, { recursive: true, force: true });
copy('public', '.');

// browser libraries (served by the Node server from node_modules; copied here for the CDN)
copy('node_modules/three/build/three.module.min.js', 'vendor/three/build/three.module.min.js');
for (const dir of ['controls', 'utils', 'geometries', 'postprocessing', 'shaders', 'math', 'environments']) copy(`node_modules/three/examples/jsm/${dir}`, `vendor/three/examples/jsm/${dir}`);
copy('node_modules/lenis/dist', 'vendor/lenis');
copy('node_modules/jsqr/dist', 'vendor/jsqr');

// the site's own scripts as one minified bundle: app.js and everything it imports (Lenis, and only the parts of
// three.js the hall uses, tree-shaken). The 3D hall stays a separate chunk loaded after first paint, as before.
// Chunk names carry a content hash, so they can be cached for a year. (The unbundled files stay alongside for
// the admin and door-scanner pages, which import some of them directly.)
await build({
  entryPoints: [path.join(ROOT, 'public/js/app.js')],
  bundle: true,
  splitting: true,
  format: 'esm',
  minify: true,
  target: 'es2020',
  outdir: path.join(DIST, 'js'),
  entryNames: '[name]',
  chunkNames: 'chunks/[name]-[hash]',
  legalComments: 'none',
  logLevel: 'warning',
});

// the site address in canonical links and link previews
for (const f of ['index.html', 'terms.html', 'privacy.html', 'cookies.html']) {
  const p = path.join(DIST, f);
  let html = fs.readFileSync(p, 'utf8').replaceAll('%SITE_URL%', SITE);
  html = html.replace('<!-- SEO:JSONLD -->', '');
  fs.writeFileSync(p, html);
}

// security headers, as lib/security.js sends them from the Node server
const html = ['public/index.html', 'public/admin/index.html'].map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
const hashes = [...new Set(inlineScriptHashes(html))].join(' ');
const google = 'https://accounts.google.com/gsi/';
const csp = [
  "default-src 'self'",
  `script-src 'self' ${hashes} ${google}client`,
  `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com ${google}style`,
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://*.googleusercontent.com",
  `connect-src 'self' ${google}`,
  `frame-src 'self' ${google}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https://sandbox.payhere.lk https://www.payhere.lk",
  "frame-ancestors 'none'",
].join('; ');
const common = [
  `  Content-Security-Policy: ${csp}`,
  '  X-Content-Type-Options: nosniff',
  '  X-Frame-Options: DENY',
  '  Referrer-Policy: strict-origin-when-cross-origin',
  '  Cross-Origin-Opener-Policy: same-origin-allow-popups',
  '  Strict-Transport-Security: max-age=31536000; includeSubDomains',
];
fs.writeFileSync(path.join(DIST, '_headers'), [
  // (no Cache-Control here: Netlify merges matching rules, so a blanket no-cache would cancel the long caching
  // below; pages, scripts and styles are revalidated by Netlify's default anyway)
  '/*', ...common, '  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()', '',
  '/scan', '  Permissions-Policy: camera=(self), microphone=(), geolocation=(), payment=()', '',
  '/scan.html', '  Permissions-Policy: camera=(self), microphone=(), geolocation=(), payment=()', '',
  '/vendor/*', '  Cache-Control: public, max-age=2592000, immutable', '',
  '/img/*', '  Cache-Control: public, max-age=2592000', '',
  '/js/chunks/*', '  Cache-Control: public, max-age=31536000, immutable', '',
  '/admin/*', '  X-Robots-Tag: noindex', '',
].join('\n'));

fs.writeFileSync(path.join(DIST, '_redirects'), [
  '/api/*        /.netlify/functions/api/api/:splat   200',
  '/media/*      /.netlify/functions/api/media/:splat 200',
  '/robots.txt   /.netlify/functions/api/robots.txt   200',
  '/sitemap.xml  /.netlify/functions/api/sitemap.xml  200',
  '/admin        /admin/index.html                    200',
  '/scan         /scan.html                           200',
  '',
].join('\n'));

const size = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? size(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0);
console.log(`dist/ ready (${(size(DIST) / 1e6).toFixed(1)} MB)${SITE ? ` for ${SITE}` : ''}`);
