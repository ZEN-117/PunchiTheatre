# Namel Malini Punchi Theatre

The website and box office for the Namel Malini Punchi Theatre, Borella, Colombo: what's on, 3D seat booking,
venue hire with quotes and deposits, card or bank-transfer payments, e-tickets with a door scanner, and an admin
dashboard.

## Run it locally

Needs Node 20+.

```bash
npm install
cp .env.example .env      # then set ADMIN_USERNAME and ADMIN_PASSWORD (10+ characters)
npm start                 # http://localhost:3000 · admin at /admin · door scanner at /scan
```

`npm run dev` restarts on file changes. Data lives in `data/` (`db.json`, uploaded receipts and posters).
`npm run reset` starts again from the sample programme; `npm run clear-bookings` removes bookings and customers but
keeps events, prices, settings and admin accounts.

**Admin sign-in** takes two steps: the shared `ADMIN_USERNAME` / `ADMIN_PASSWORD` from `.env`, then your own email and
password. The very first time, step 2 creates the first admin account; add colleagues in Settings.

## Deploy a demo on Netlify

The repository is ready for Netlify: `netlify.toml` builds the static site into `dist/` and runs the box office API as
one Netlify Function (`netlify/functions/api.mjs`, the same Express app as `npm start`). Data and uploaded files are
kept in **Netlify Blobs**, so they survive between requests.

1. In Netlify: **Add new site → Import an existing project**, pick this GitHub repository. The build settings come
   from `netlify.toml` (build `npm run build:netlify`, publish `dist`).
2. **Site configuration → Environment variables**, add:
   - `ADMIN_USERNAME` and `ADMIN_PASSWORD` (step 1 of the admin sign-in)
   - optional: `PAYHERE_MERCHANT_ID`, `PAYHERE_MERCHANT_SECRET` (sandbox by default; `PAYHERE_SANDBOX=0` for live)
   - optional: `GOOGLE_CLIENT_ID` for "Continue with Google" (add the Netlify address to its authorised origins)
   - optional: `RESEND_API_KEY`, `MAIL_FROM`, `MAIL_BOX_OFFICE` for emails (see **Emails** below)
   - give each variable the **Functions** scope (or all scopes), and **deploy again** after adding or changing one:
     Netlify applies environment variables only to new deploys. If step 1 of the admin sign-in says the username or
     password is incorrect, this is almost always why (the function logs then show a generated username).
3. Deploy. Open `https://<your-site>.netlify.app/admin` and create the first admin account.

Simultaneous changes are safe: every save to Netlify Blobs is conditional on the copy it started from, and a request
that clashes with another is run again on the newer data (two people after one seat: one gets it, the other is told
it was just taken). `node scripts/test-concurrency.mjs` proves it with several instances firing at once. Rate limits
are still counted per function instance.

## Deploy for real (VPS or Render)

A plain Node server: `npm ci --omit=dev`, a `.env` with `PORT`, `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `COOKIE_SECURE=1`,
`TRUST_PROXY=1`, `SITE_URL=https://your-domain`, then run `node server.js` under systemd behind nginx/Apache with
HTTPS. Example files are in `deploy/` (rename the service from the original project). `render.yaml` sets it up on
Render with a persistent disk. Back up the `data/` folder (`npm run backup` makes dated copies).

## Payments

- **Bank transfer** always works: customers upload a receipt, the box office confirms it in Admin.
- **Card / mobile wallet (PayHere)** turns on when `PAYHERE_MERCHANT_ID` and `PAYHERE_MERCHANT_SECRET` are set. Only
  PayHere's signed server-to-server notification marks anything paid. It needs a public address, so it can't
  complete on `localhost`.

## Emails

The site emails customers when a booking is confirmed (with a link that opens their e-tickets), when a receipt is
received, rejected or cancelled, and at every venue-hire step (enquiry, quote, dates confirmed, paid, declined). The
box office gets an email for every receipt to check and every new hire enquiry.

Emails go through [Resend](https://resend.com) (free for low volumes): create an account, verify the theatre's domain,
make an API key, then set:

- `RESEND_API_KEY`: the key (until it is set, nothing is sent and each message is only logged)
- `MAIL_FROM`: the sender, e.g. `Punchi Theatre <tickets@punchitheatre.lk>` (an address on the verified domain)
- `MAIL_BOX_OFFICE`: where box-office alerts go (defaults to the contact email in Admin → Settings)
- `SITE_URL`: the public address, used in the links (on Netlify the site's own address is used by default)

`node scripts/preview-emails.mjs` runs every booking and hire flow and saves each email as HTML in `mail-preview/`.

## What's where

| | |
|---|---|
| `public/index.html`, `public/css/site.css` | The website (one page, hash routes: `#/whats-on`, `#/hire`, `#/theatre`, …) |
| `public/js/app.js` | Router, ticket flow, My bookings, accounts |
| `public/js/pages.js`, `public/js/hire.js` | What's on and event pages; venue hire calendar, estimate and status |
| `public/js/scene.js`, `public/js/textures.js` | The 3D theatre (three.js), modelled on photos of the hall |
| `public/shared/layout.js` | The 202-seat plan (rows A–H stalls, I–L balcony) used by the 3D hall, admin and server |
| `public/shared/hire.js` | Hire pricing, shared by the hire page and the server |
| `public/admin/` | Box office: bookings, venue hire, calendar, seat map, events, payments, customers, settings |
| `server.js`, `lib/` | Express API, JSON store, security, PayHere, emails (`lib/mail.js`, `lib/emails.js`), SEO |
| `netlify.toml`, `netlify/`, `scripts/build-netlify.js` | Netlify deployment |

## Before going live

- Replace the **sample events**, the **placeholder hire rates**, **bank details** and **contact details** in Admin.
- Check the venue facts on the Theatre and Hire pages (history, stage size approx. 9.4 m × 3.7 m) with the theatre.
- The terms, privacy and cookie pages are a starting draft, not legal advice.
- The 360° tour: paste its address in Admin → Settings → The theatre and it appears on the Theatre page.
