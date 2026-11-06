// Tiny JSON-file store. One process, everything in memory, atomic writes to disk.
// Plenty for one theatre with a few hundred seats per performance.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const DATA_DIR = path.resolve(process.env.DATA_DIR || 'data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'receipts');
export const MEDIA_DIR = path.join(DATA_DIR, 'media'); // event posters uploaded in Admin
export const DB_FILE = path.join(DATA_DIR, 'db.json');
const SCHEMA = 4;

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(MEDIA_DIR, { recursive: true });

// Venue-hire price list. All amounts are placeholders until the theatre confirms its rates (Admin → Venue hire → Rates).
export function defaultHire() {
  return {
    depositPct: 30, // paid to confirm a booking, deducted from the total
    pencilDays: 5, // a quoted date is held this long for the deposit, then released
    balanceDaysBefore: 7, // the rest is due this many days before the first date
    multiDayFrom: 3, // dates booked together from which the run discount applies
    multiDayDiscountPct: 10,
    sessions: {
      morning: { name: 'Day session', time: '8:00 am – 1:00 pm' },
      evening: { name: 'Evening session', time: '2:00 pm – 10:00 pm' },
      full: { name: 'Full day', time: '8:00 am – 10:00 pm' },
    },
    packages: [
      { id: 'rehearsal', name: 'Rehearsal block', slot: 'single', price: 25000, blurb: 'One session on stage with work lights and house sound. No audience.', includes: ['Stage, wings and dressing room', 'Work lights and house PA', 'In-house duty manager'] },
      { id: 'performance', name: 'Performance session', slot: 'single', price: 55000, blurb: 'Get in, tech and one performance in a single session.', includes: ['Everything in Rehearsal', 'House lighting rig and desk', 'Foyer and box-office counter', 'Air-conditioned hall for the show'] },
      { id: 'fullday', name: 'Full day', slot: 'full', price: 90000, blurb: 'The whole building from 8 am to 10 pm: get in, tech, up to two performances.', includes: ['Everything in Performance', 'Up to two performances', 'Both dressing rooms', 'Get out after the last show'] },
    ],
    addons: [
      { id: 'light-tech', name: 'Lighting technician', unit: 'day', price: 8000 },
      { id: 'sound-tech', name: 'Sound operator', unit: 'day', price: 7000 },
      { id: 'projector', name: 'Projector and screen', unit: 'day', price: 6000 },
      { id: 'mics', name: 'Wireless microphones (set of 4)', unit: 'day', price: 4000 },
      { id: 'haze', name: 'Haze machine', unit: 'day', price: 3000 },
      { id: 'ushers', name: 'Front-of-house ushers (team of 3)', unit: 'day', price: 6000 },
      { id: 'cleaning', name: 'Deep clean after the event', unit: 'event', price: 5000 },
      { id: 'box-office', name: 'Online box office on this website', unit: 'percent', price: 10 },
    ],
    terms: 'The deposit confirms your dates and is non-refundable within 30 days of the first date. The balance is due 7 days before your first date. Get-in and get-out happen within your booked sessions. Hirers are responsible for their own performance licences and for leaving the stage as they found it.',
  };
}

// Sample programme so the site isn't empty on day one. Every item is marked `sample`; replace or hide them in Admin.
const at = (d, t) => `${d}T${t}:00+05:30`;
function sampleProgramme() {
  const prices = (front, down, bal) => ({ front, downstairs: down, balcony: bal });
  const events = [
    {
      id: 'maname', title: 'Maname', company: 'Sample production', category: 'Theatre',
      summary: 'A nadagam-style classic of Sinhala theatre, staged in the round of music and drum.',
      description: 'Replace this sample with your own production in Admin → Events. Add the company, a synopsis, the running time, a poster and as many performances as you like. Each performance gets its own seat map and box office.',
      duration: '2 hrs, one interval', language: 'Sinhala', ageRating: 'All ages', image: '/img/punchi/stage-from-stalls.webp',
      featured: true, active: true, sample: true,
    },
    {
      id: 'echoes', title: 'Echoes in Clay', company: 'Sample production', category: 'Music',
      summary: 'An intimate acoustic evening under the old lights: strings, voice and the warm walls of the Punchi.',
      description: 'A sample concert listing. In Admin → Events you can switch it off, edit it or upload a poster.',
      duration: '90 min', language: 'Instrumental', ageRating: 'All ages', image: '/img/punchi/hall-wide.webp',
      featured: false, active: true, sample: true,
    },
    {
      id: 'little-stage', title: 'The Little Stage Workshop', company: 'Sample workshop', category: 'Workshop',
      summary: 'A weekend acting workshop for young performers on the Punchi stage.',
      description: 'A sample workshop with general admission places instead of seats.',
      duration: '2 days, 9 am – 1 pm', language: 'English & Sinhala', ageRating: '12 – 18', image: '/img/punchi/wings.webp',
      featured: false, active: true, sample: true,
    },
  ];
  const shows = [
    { id: 'maname-1', eventId: 'maname', label: '', venueId: 'punchi', startsAt: at('2026-12-04', '19:00'), prices: prices(2500, 2000, 1000) },
    { id: 'maname-2', eventId: 'maname', label: 'Matinee', venueId: 'punchi', startsAt: at('2026-12-05', '15:00'), prices: prices(2000, 1500, 800), altLabel: 'Student', altPrices: prices(null, 1000, 500) },
    { id: 'maname-3', eventId: 'maname', label: '', venueId: 'punchi', startsAt: at('2026-12-05', '19:00'), prices: prices(2500, 2000, 1000) },
    { id: 'echoes-1', eventId: 'echoes', label: '', venueId: 'punchi', startsAt: at('2026-12-12', '19:30'), prices: prices(3000, 2500, 1500) },
    { id: 'little-stage-1', eventId: 'little-stage', label: 'Weekend workshop', venueId: 'studio', startsAt: at('2026-12-19', '09:00'), endsAt: at('2026-12-20', '13:00'), capacity: 16, ticketLabel: 'Participant', prices: { general: 6000 } },
  ].map((s) => ({ endsAt: null, ticketLabel: 'Standard', note: '', blocked: [], active: true, ...s }));
  return { events, shows };
}

function defaultData() {
  return {
    schema: SCHEMA,
    secret: crypto.randomBytes(32).toString('hex'),
    settings: {
      brand: 'Namel Malini Punchi Theatre',
      shortName: 'Punchi Theatre',
      localName: 'නාමල් මාලිනී පුංචි රඟහල',
      tagline: 'Colombo’s little theatre with the clay walls',
      description: 'An intimate 202-seat playhouse in Borella, built by Namel and Malini Weeramuni. Hand-sculpted clay walls, a wooden stage that curves out to meet the front row, and a balcony close enough to hear every breath.',
      currency: 'LKR',
      defaultPrice: 2000,
      holdMinutes: 30,
      requireLogin: true,
      bank: {
        bankName: 'Bank name (set in Admin)',
        accountName: 'Account name',
        accountNumber: '0000000000',
        branch: 'Branch',
        note: 'Use your booking reference as the transfer remark.',
      },
      contact: {
        phone: '+94 11 000 0000', whatsapp: '077 000 0000', email: 'hello@punchitheatre.lk', instagram: 'punchitheatre', facebook: '',
        address: '37 Dr. N. M. Perera Mawatha (Cotta Road), Borella, Colombo 08',
        mapUrl: 'https://www.google.com/maps/search/?api=1&query=Namel+Malini+Punchi+Theatre+Borella',
        boxOfficeHours: 'Box office opens one hour before every performance',
      },
      tour360: '', // address of the 360° tour once it exists (shown on the Theatre page)
      hire: defaultHire(),
    },
    // layout = key in public/shared/layout.js; venues without a layout are unseated (general admission)
    venues: [
      { id: 'punchi', name: 'Namel Malini Punchi Theatre', city: 'Colombo', layout: 'punchi', note: '' },
      { id: 'studio', name: 'Punchi Theatre (general admission)', city: 'Colombo', layout: null, note: 'Unreserved places on the stage floor or in the hall, no seat plan' },
    ],
    ...sampleProgramme(),
    bookings: [],
    hires: [],
    closures: [], // dates the theatre isn't available: { id, date, slots: ['morning','evening'], reason }
    users: [],
    sessions: [],
  };
}

// Older data format (the Absurd Dreams box office this grew from): start the theatre's programme fresh,
// but keep the server secret, customer and admin accounts and door-scanner logins.
function upgraded(old) {
  const keep = { secret: old.secret, users: old.users, sessions: old.sessions, generatedAdminPassword: old.generatedAdminPassword, generatedAdminUsername: old.generatedAdminUsername, staff: old.staff, scanners: old.scanners, adminVersion: old.adminVersion };
  return { ...defaultData(), ...Object.fromEntries(Object.entries(keep).filter(([, v]) => v !== undefined)) };
}

// Added after the first release — fill in without touching existing data
function fillIn(d) {
  d.users ??= [];
  d.sessions ??= [];
  d.staff ??= [];
  d.events ??= [];
  d.hires ??= [];
  d.closures ??= [];
  d.settings.hire ??= defaultHire();
  const h = d.settings.hire;
  for (const [k, v] of Object.entries(defaultHire())) h[k] ??= v;
  d.settings.contact ??= {};
  d.settings.tour360 ??= '';
  // every performance belongs to an event (production); stray ones get an event of their own
  for (const s of d.shows) {
    if (s.eventId && d.events.some((e) => e.id === s.eventId)) continue;
    const id = 'ev-' + crypto.randomBytes(3).toString('hex');
    d.events.push({ id, title: s.label || 'Event', company: '', category: 'Theatre', summary: s.note || '', description: '', duration: '', language: '', ageRating: '', image: '/img/punchi/stage-from-stalls.webp', featured: false, active: true });
    s.eventId = id;
  }
  return d;
}

let data;
if (fs.existsSync(DB_FILE)) {
  data = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  if (data.schema !== SCHEMA) {
    const backup = path.join(DATA_DIR, `db.backup-${Date.now()}.json`);
    fs.copyFileSync(DB_FILE, backup);
    console.warn(`[db] Old data format — backed up to ${backup}; loaded the Punchi Theatre set-up.`);
    data = upgraded(data);
    writeNow();
  }
} else {
  data = defaultData();
  writeNow();
}
fillIn(data);

let timer = null;
function writeNow() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

export function save() {
  clearTimeout(timer);
  timer = setTimeout(writeNow, 50);
}

export function flush() {
  clearTimeout(timer);
  writeNow();
}

// Swap in data saved elsewhere (the Netlify function loads the latest copy from Netlify Blobs)
export function replaceData(next) {
  clearTimeout(timer);
  data = fillIn(next);
}

export function db() {
  return data;
}
