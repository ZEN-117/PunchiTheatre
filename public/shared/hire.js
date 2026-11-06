// Venue-hire pricing, shared by the hire page (live estimate) and the server (the stored estimate),
// so the number a hirer sees is the number the box office gets.
//
// A request is a list of dates, each with a session ('morning' | 'evening' | 'full'), one package and add-ons.
// Packages with slot 'single' take one session per date; 'full' packages take the whole day.

export const SLOTS = ['morning', 'evening'];
export const slotsOf = (session) => (session === 'full' ? ['morning', 'evening'] : [session]);
export const MAX_HIRE_DATES = 14;

const day = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));

// Clean up a raw request: valid dates only, one entry per date, sessions that fit the package.
export function normaliseRequest(hire, req) {
  const pkg = hire.packages.find((p) => p.id === req?.packageId) || null;
  const seen = new Set();
  const dates = (Array.isArray(req?.dates) ? req.dates : [])
    .filter((d) => d && day(d.date) && !seen.has(d.date) && seen.add(d.date))
    .map((d) => ({ date: d.date, session: pkg?.slot === 'full' ? 'full' : (SLOTS.includes(d.session) ? d.session : 'evening') }))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, MAX_HIRE_DATES);
  const addons = [...new Set((Array.isArray(req?.addons) ? req.addons : []).map(String))].filter((id) => hire.addons.some((a) => a.id === id));
  return { pkg, dates, addons };
}

// Price lines for a request: [{ name, qty, unit, amount }], a total, the deposit and any notes.
export function estimate(hire, req) {
  const { pkg, dates, addons } = normaliseRequest(hire, req);
  const lines = [];
  const notes = [];
  const n = dates.length;
  if (pkg && n) lines.push({ name: pkg.name, qty: n, unit: pkg.price, amount: pkg.price * n });
  for (const id of addons) {
    const a = hire.addons.find((x) => x.id === id);
    if (a.unit === 'percent') { notes.push(`${a.name}: ${a.price}% of ticket sales, settled after the event`); continue; }
    const qty = a.unit === 'day' ? n : 1;
    if (qty) lines.push({ name: a.name, qty, unit: a.price, amount: a.price * qty });
  }
  let total = lines.reduce((s, l) => s + l.amount, 0);
  if (pkg && n >= hire.multiDayFrom && hire.multiDayDiscountPct > 0) {
    const off = Math.round((pkg.price * n * hire.multiDayDiscountPct) / 100);
    lines.push({ name: `Run discount (${n} dates, ${hire.multiDayDiscountPct}% off the venue)`, qty: 1, unit: -off, amount: -off });
    total -= off;
  }
  const deposit = Math.round((total * (hire.depositPct || 0)) / 100);
  return { lines, total, deposit, notes, dates, packageId: pkg?.id || null, addons };
}
