// Seat tickets: one image per seat, drawn on a canvas in the theatre's design (the event's poster or photo on
// top, a lime-washed stub with the date, the seat in big type and that seat's own QR code, a clay footer with
// the theatre's name), plus a small PDF builder so "Download all" gives one file with a ticket per page.

export const TICKET_W = 900;
export const TICKET_H = 1680;

const TZ = 'Asia/Colombo';
const imgCache = new Map();

function loadImage(src) {
  if (!imgCache.has(src)) {
    imgCache.set(src, new Promise((ok, no) => {
      const im = new Image();
      im.onload = () => ok(im);
      im.onerror = () => {
        imgCache.delete(src);
        no(new Error('image'));
      };
      im.src = src;
    }));
  }
  return imgCache.get(src);
}

// The QR is the server's SVG for that seat; loaded from a same-origin blob it can be drawn onto the canvas
async function loadQr(b, t) {
  const url = `/api/bookings/${encodeURIComponent(b.ref)}/tickets/${encodeURIComponent(t.key)}.svg?key=${encodeURIComponent(b.accessKey || '')}`;
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error('qr');
  let svg = await res.text();
  if (!/<svg[^>]*\swidth=/.test(svg)) svg = svg.replace('<svg', '<svg width="600" height="600"');
  const blobUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    return await loadImage(blobUrl);
  } finally {
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  }
}

const part = (iso, o) => new Date(iso).toLocaleString('en-GB', { ...o, timeZone: TZ });

// shrink the font until the text fits the width
function fit(c, text, weight, size, maxW, family) {
  let s = size;
  do c.font = `${weight} ${s}px ${family}`; while (c.measureText(text).width > maxW && --s > 10);
  return s;
}
function spaced(c, text, x, y, spacing, align = 'center') {
  if ('letterSpacing' in c) c.letterSpacing = `${spacing}px`;
  c.textAlign = align;
  c.fillText(text, x, y);
  if ('letterSpacing' in c) c.letterSpacing = '0px';
}
// draw an image to cover a box (like CSS object-fit: cover)
function cover(c, im, x, y, w, h) {
  const s = Math.max(w / im.width, h / im.height);
  const sw = w / s, sh = h / s;
  c.drawImage(im, (im.width - sw) / 2, (im.height - sh) / 2, sw, sh, x, y, w, h);
}

const INK = '#1d140e', CLAY = '#c48a2c', VELVET = '#8c0f2c', PAPER = '#f4ead8';
const SERIF = '"Fraunces", Georgia, serif';

/**
 * Draws one seat's ticket.
 * b = the booking (ref, accessKey, name, show {title, label, full, startsAt, venue, city, poster, image})
 * t = the ticket {key, short, label, zone, type}
 * ctx = { brand, localName, email, phone, typeNote, duration }
 */
export async function drawSeatTicket(b, t, ctx = {}) {
  const W = TICKET_W, H = TICKET_H;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const c = cv.getContext('2d');
  const sans = getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif';
  await Promise.all([`600 60px ${SERIF}`, `italic 400 40px ${SERIF}`, `700 40px ${sans}`, `500 26px ${sans}`].map((f) => document.fonts?.load(f).catch(() => {})));

  const show = b.show || {};
  const artSrc = show.poster || show.image || '/img/punchi/stage-from-stalls.webp';
  const [art, qr] = await Promise.all([loadImage(artSrc).catch(() => null), loadQr(b, t)]);

  // ---- artwork, darkened at its foot so the title reads
  const ART_H = 860;
  c.fillStyle = INK;
  c.fillRect(0, 0, W, H);
  if (art) cover(c, art, 0, 0, W, ART_H);
  const shade = c.createLinearGradient(0, ART_H * 0.35, 0, ART_H);
  shade.addColorStop(0, 'rgba(29,20,14,0)');
  shade.addColorStop(1, 'rgba(29,20,14,0.95)');
  c.fillStyle = shade;
  c.fillRect(0, 0, W, ART_H);
  c.fillStyle = PAPER;
  c.textBaseline = 'alphabetic';
  fit(c, show.title || show.label || 'Performance', 600, 92, W - 120, SERIF);
  c.textAlign = 'left';
  c.fillText(show.title || show.label || 'Performance', 60, ART_H - 70);
  if (show.label && show.title) {
    c.font = `italic 400 38px ${SERIF}`;
    c.fillStyle = '#e8c27a';
    c.fillText(show.label, 60, ART_H - 22);
  }

  // ---- the stub: lime-wash paper with a perforated tear line
  const Y = ART_H + 10;
  c.fillStyle = PAPER;
  c.fillRect(0, Y, W, H - Y);
  c.fillStyle = INK;
  for (let x = 18; x < W; x += 36) { c.beginPath(); c.arc(x, Y, 9, 0, Math.PI * 2); c.fill(); }

  c.fillStyle = INK;
  const when = show.startsAt ? `${part(show.startsAt, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}` : '';
  const time = show.startsAt ? part(show.startsAt, { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase() : '';
  fit(c, when, 700, 40, W - 120, sans);
  c.textAlign = 'left';
  c.fillText(when, 60, Y + 90);
  c.fillStyle = VELVET;
  c.font = `700 40px ${sans}`;
  c.fillText(time + (ctx.duration ? `  ·  ${ctx.duration}` : ''), 60, Y + 144);
  c.fillStyle = '#6b5a48';
  c.font = `500 26px ${sans}`;
  c.fillText([show.venue, show.city].filter(Boolean).join(', '), 60, Y + 190);

  // seat block (left) and QR (right)
  const QR = 300, QX = W - 60 - QR, QY = Y + 260;
  c.fillStyle = '#ffffff';
  c.fillRect(QX - 16, QY - 16, QR + 32, QR + 32);
  c.drawImage(qr, QX, QY, QR, QR);
  c.fillStyle = '#6b5a48';
  c.font = `600 26px ${sans}`;
  spaced(c, t.key.startsWith('P') && !t.zone ? 'PLACE' : 'SEAT', 60, QY + 30, 6, 'left');
  c.fillStyle = INK;
  const seatText = String(t.short || t.key).toUpperCase();
  fit(c, seatText, 600, 170, QX - 120, SERIF);
  c.textAlign = 'left';
  c.fillText(seatText, 54, QY + 200);
  const sub = [t.zone, ctx.typeNote ? t.type : ''].filter(Boolean).join(' · ');
  if (sub) {
    c.fillStyle = CLAY;
    fit(c, sub.toUpperCase(), 700, 28, QX - 120, sans);
    spaced(c, sub.toUpperCase(), 60, QY + 252, 3, 'left');
  }
  c.fillStyle = '#6b5a48';
  c.font = `500 22px ${sans}`;
  c.textAlign = 'center';
  c.fillText(`${b.ref}${b.name ? ' · ' + b.name : ''}`, QX + QR / 2, QY + QR + 58);
  c.fillStyle = INK;
  c.font = `italic 400 30px ${SERIF}`;
  c.textAlign = 'left';
  c.fillText('Doors open 30 minutes before. Show this at the door.', 60, Y + 690);

  // ---- clay footer with the theatre's name
  const FY = H - 120;
  c.fillStyle = CLAY;
  c.fillRect(0, FY, W, 120);
  c.fillStyle = INK;
  c.font = `600 38px ${SERIF}`;
  c.textAlign = 'left';
  c.fillText(ctx.brand || 'Namel Malini Punchi Theatre', 60, FY + 56);
  c.font = `500 22px ${sans}`;
  c.fillText([ctx.localName, ctx.phone, ctx.email].filter(Boolean).join('   ·   '), 60, FY + 94);
  return cv;
}

export const canvasBlob = (cv, type = 'image/png', q) => new Promise((ok) => cv.toBlob(ok, type, q));

export function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// One PDF, a ticket per page: each page is the ticket as a JPEG. Written by hand (a PDF of images needs
// only a handful of objects), so no library is loaded.
export async function ticketsPdf(canvases) {
  const enc = new TextEncoder();
  const chunks = [];
  const offsets = [];
  let size = 0;
  const push = (part) => {
    const bytes = typeof part === 'string' ? enc.encode(part) : part;
    chunks.push(bytes);
    size += bytes.length;
  };
  const obj = (n, body) => {
    offsets[n] = size;
    push(`${n} 0 obj\n`);
    for (const p of [].concat(body)) push(p);
    push('\nendobj\n');
  };
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const pw = 360; // points (5 inches) wide; the height keeps the ticket's shape
  const n = canvases.length;
  // objects: 1 catalog, 2 pages, then per ticket: page, contents, image
  const kids = canvases.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${kids}] /Count ${n} >>`);
  for (let i = 0; i < n; i++) {
    // a page is a canvas, or { jpeg: Blob, width, height } already encoded (saves memory with many tickets)
    const cv = canvases[i];
    const ph = Math.round((pw * cv.height) / cv.width);
    const jpg = new Uint8Array(await (cv.jpeg || (await canvasBlob(cv, 'image/jpeg', 0.9))).arrayBuffer());
    const p = 3 + i * 3;
    const draw = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`;
    obj(p, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${p + 2} 0 R >> >> /Contents ${p + 1} 0 R >>`);
    obj(p + 1, [`<< /Length ${draw.length} >>\nstream\n`, draw, '\nendstream']);
    obj(p + 2, [`<< /Type /XObject /Subtype /Image /Width ${cv.width} /Height ${cv.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`, jpg, '\nendstream']);
  }
  const xref = size;
  const count = 3 + n * 3;
  push(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let i = 1; i < count; i++) push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks, { type: 'application/pdf' });
}
