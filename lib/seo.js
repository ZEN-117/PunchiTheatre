// Search engine bits: absolute URLs in the page head, structured data (the theatre itself plus every upcoming
// performance) built from the live programme, robots.txt and sitemap.xml. The site address comes from SITE_URL,
// or from the request when it's unset.
import fs from 'node:fs';
import path from 'node:path';
import { db } from './db.js';

const ROOT = process.env.APP_ROOT || path.resolve('.');
export const PAGES = { '/': 'index.html', '/terms': 'terms.html', '/privacy': 'privacy.html', '/cookies': 'cookies.html' };

export function siteUrl(req) {
  const fixed = (process.env.SITE_URL || '').trim().replace(/\/+$/, '');
  return fixed || `${req.protocol}://${req.get('host')}`;
}

// Templates are read once; edits to public/*.html need a restart (as with any deploy).
const cache = new Map();
const template = (file) => {
  if (!cache.has(file)) cache.set(file, fs.readFileSync(path.join(ROOT, 'public', file), 'utf8'));
  return cache.get(file);
};
const iso = (d) => (d ? new Date(d).toISOString().replace('.000Z', 'Z') : undefined);

function jsonLd(base) {
  const { settings, shows, venues, events } = db();
  const c = settings.contact || {};
  const theatre = {
    '@type': 'PerformingArtsTheater', '@id': base + '/#theatre', name: settings.brand, alternateName: [settings.shortName, settings.localName].filter(Boolean),
    url: base + '/', image: base + '/img/punchi/exterior.jpg', description: settings.description,
    address: { '@type': 'PostalAddress', streetAddress: c.address, addressLocality: 'Colombo', addressCountry: 'LK' },
    telephone: c.phone || undefined, email: c.email || undefined, maximumAttendeeCapacity: 202,
    sameAs: [c.instagram && `https://www.instagram.com/${c.instagram}/`, c.facebook].filter(Boolean),
  };
  const now = Date.now();
  const list = shows.filter((s) => s.active !== false && Date.parse(s.endsAt || s.startsAt) > now).map((s) => {
    const e = events.find((x) => x.id === s.eventId) || {};
    if (e.active === false) return null;
    const v = venues.find((x) => x.id === s.venueId) || {};
    const all = [...Object.values(s.prices || {}), ...Object.values(s.altPrices || {})].filter((p) => typeof p === 'number');
    return {
      '@type': e.category === 'Music' ? 'MusicEvent' : e.category === 'Workshop' ? 'EducationEvent' : e.category === 'Dance' ? 'DanceEvent' : 'TheaterEvent',
      name: [e.title, s.label].filter(Boolean).join(' · '), startDate: s.startsAt, ...(s.endsAt ? { endDate: s.endsAt } : {}),
      eventStatus: 'https://schema.org/EventScheduled', eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
      location: { '@id': base + '/#theatre', '@type': 'PerformingArtsTheater', name: v.name || settings.brand, address: theatre.address },
      image: [base + (e.poster ? `/media/${e.poster}` : e.image || '/img/punchi/exterior.jpg')],
      description: e.summary || settings.description, inLanguage: e.language || undefined,
      organizer: e.company ? { '@type': 'Organization', name: e.company } : { '@id': base + '/#theatre' },
      ...(all.length ? { offers: { '@type': 'AggregateOffer', url: `${base}/#/event/${e.id}`, priceCurrency: settings.currency || 'LKR', lowPrice: Math.min(...all), highPrice: Math.max(...all), availability: 'https://schema.org/InStock' } } : {}),
    };
  }).filter(Boolean);
  const graph = [theatre, { '@type': 'WebSite', '@id': base + '/#site', url: base + '/', name: settings.brand, inLanguage: 'en' }, ...list];
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\u003c');
}

export function renderPage(file, req) {
  const base = siteUrl(req);
  let html = template(file).replaceAll('%SITE_URL%', base);
  if (file === 'index.html') html = html.replace('<!-- SEO:JSONLD -->', `<script type="application/ld+json">${jsonLd(base)}</script>`);
  return html;
}

export function robots(req) {
  return `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /scan\nDisallow: /api/\n\nSitemap: ${siteUrl(req)}/sitemap.xml\n`;
}

export function sitemap(req) {
  const base = siteUrl(req);
  const mtime = (f) => iso(fs.statSync(path.join(ROOT, 'public', f)).mtime).slice(0, 10);
  const urls = Object.entries(PAGES).map(([p, f]) => `  <url><loc>${base}${p === '/' ? '/' : p}</loc><lastmod>${mtime(f)}</lastmod><priority>${p === '/' ? '1.0' : '0.3'}</priority></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}
