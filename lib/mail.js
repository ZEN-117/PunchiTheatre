// Outgoing email: booking and venue-hire messages to customers, and alerts to the box office.
//
// Sent through Resend's HTTP API (https://resend.com) when RESEND_API_KEY is set; no SDK needed. Without a key
// nothing is sent: each message is logged and, when not running on Netlify, saved as an HTML preview under
// <DATA_DIR>/mail-preview so the wording and layout can be checked.
//
// On Netlify a request may be run more than once (see netlify/functions/api.mjs: when two requests save at the same
// moment, the later one is replayed on top of the newer data). So the function holds messages while a request
// runs and releases them only after its data is safely saved: a replay can never email twice.
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './db.js';

let held = null; // messages waiting for the current request's save (Netlify)

export const mailEnabled = () => !!(process.env.RESEND_API_KEY || '').trim();

// Start holding messages (the Netlify function, before running a request)
export function hold() {
  held = [];
}

// Send what was held (send: true, after a successful save) or drop it (the request is about to be replayed)
export async function release({ send = true } = {}) {
  const list = held || [];
  held = null;
  if (send && list.length) await Promise.allSettled(list.map(deliver));
}

// Queue (or, on the Node server, send straight away) one message: { to, subject, html, text, replyTo }
export function mail(msg) {
  if (!msg?.to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(msg.to)) return;
  if (held) held.push(msg);
  else deliver(msg).catch((err) => console.error('[mail] send failed', err?.message || err));
}

const mask = (to) => to.replace(/^(.).*?(@.*)$/, '$1***$2');

async function deliver(msg) {
  if (!mailEnabled()) return preview(msg);
  const from = (process.env.MAIL_FROM || 'Punchi Theatre <tickets@punchitheatre.lk>').trim();
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY.trim()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from,
      to: [msg.to],
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
      ...(msg.replyTo ? { reply_to: msg.replyTo } : {}),
    }),
  }).catch((err) => ({ ok: false, status: 0, text: async () => String(err?.message || err) }));
  if (!res.ok) console.error(`[mail] not sent to ${mask(msg.to)} (${res.status}): ${(await res.text()).slice(0, 300)}`);
}

function preview(msg) {
  console.log(`[mail] not sent (no RESEND_API_KEY) · to ${mask(msg.to)} · ${msg.subject}`);
  if (process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME) return;
  try {
    const dir = path.join(DATA_DIR, 'mail-preview');
    fs.mkdirSync(dir, { recursive: true });
    const slug = msg.subject.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
    fs.writeFileSync(path.join(dir, `${Date.now()}-${slug}.html`), msg.html);
  } catch (err) {
    console.error('[mail] preview not saved', err?.message || err);
  }
}
