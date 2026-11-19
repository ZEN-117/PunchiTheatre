// The look of every email: the PUNCHI THEATRE. wordmark on a warm-black band, a light card (email apps render light
// reliably), a table of the facts that matter, one red button and the theatre's contact details at the foot.
// Table layout and inline styles only, because that is what email apps support. Plain text goes alongside.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const INK = '#0b0908', CREAM = '#efe6d6', PAPER = '#fbf8f2', RED = '#d8322b', TEXT = '#1d1815', MUTED = '#6f665d', LINE = '#e6ddcf';
const FONT = "'Inter Tight','Helvetica Neue',Helvetica,Arial,sans-serif";

// { to, subject, preheader, heading, intro: [paragraphs], facts: [[label, value]], button: { label, url }, after: [paragraphs], contact }
export function compose({ to, subject, preheader = '', heading, intro = [], facts = [], button = null, after = [], contact = {}, replyTo }) {
  const rows = facts.filter(([, v]) => v != null && v !== '');
  const p = (t) => `<p style="margin:0 0 14px;font:400 15px/1.6 ${FONT};color:${TEXT};">${esc(t)}</p>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${CREAM};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${CREAM};"><tr><td align="center" style="padding:28px 14px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;border-radius:18px;overflow:hidden;background:${PAPER};">
<tr><td style="background:${INK};padding:26px 30px;"><span style="font:800 22px/1 ${FONT};letter-spacing:-0.8px;color:${CREAM};">PUNCHI THEATRE<span style="color:${RED};">.</span></span><br><span style="font:600 10px/2.4 ${FONT};letter-spacing:2.4px;text-transform:uppercase;color:#a99d8f;">Namel Malini Punchi Theatre · Colombo</span></td></tr>
<tr><td style="padding:32px 30px 10px;">
<h1 style="margin:0 0 16px;font:800 28px/1.12 ${FONT};letter-spacing:-0.8px;color:${INK};">${esc(heading)}<span style="color:${RED};">.</span></h1>
${intro.map(p).join('')}
${rows.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 22px;border-top:1px solid ${LINE};">${rows.map(([k, v]) => `<tr><td style="padding:11px 0;border-bottom:1px solid ${LINE};font:600 10.5px/1.4 ${FONT};letter-spacing:1.6px;text-transform:uppercase;color:${MUTED};width:38%;vertical-align:top;">${esc(k)}</td><td style="padding:11px 0;border-bottom:1px solid ${LINE};font:600 15px/1.4 ${FONT};color:${TEXT};">${esc(v)}</td></tr>`).join('')}</table>` : ''}
${button ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 24px;"><tr><td style="border-radius:999px;background:${RED};"><a href="${esc(button.url)}" style="display:inline-block;padding:15px 28px;font:600 12px/1 ${FONT};letter-spacing:2px;text-transform:uppercase;color:#ffffff;text-decoration:none;">${esc(button.label)} &rarr;</a></td></tr></table>` : ''}
${after.map(p).join('')}
</td></tr>
<tr><td style="padding:20px 30px 28px;border-top:1px solid ${LINE};font:400 12.5px/1.7 ${FONT};color:${MUTED};">
${esc(contact.address || '')}${contact.phone ? `<br>${esc(contact.phone)}` : ''}${contact.email ? ` · <a href="mailto:${esc(contact.email)}" style="color:${MUTED};">${esc(contact.email)}</a>` : ''}${contact.boxOfficeHours ? `<br>${esc(contact.boxOfficeHours)}` : ''}
</td></tr>
</table></td></tr></table></body></html>`;
  const text = [
    `${heading}.`,
    '',
    ...intro,
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    ...(button ? ['', `${button.label}: ${button.url}`] : []),
    ...(after.length ? ['', ...after] : []),
    '',
    '—',
    'Namel Malini Punchi Theatre',
    contact.address || '',
    [contact.phone, contact.email].filter(Boolean).join(' · '),
  ].join('\n');
  return { to, subject, html, text, ...(replyTo ? { replyTo } : {}) };
}
