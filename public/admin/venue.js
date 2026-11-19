// Box office additions for the theatre: events with posters, venue hire (quotes, deposits, balances),
// the calendar with closures, the payments ledger, and the hire rate card. Loaded by admin.js.
import { estimate } from '/shared/hire.js';
import { confirmBox, promptBox, choiceBox } from '/shared/dialog.js';

export function initVenue(ctx) {
  const { $, $$, esc, api, toast, money, fmtDate, ago, openDrawer, closeDrawer, refresh } = ctx;
  const S = () => ctx.settings();
  const day = (d, o = { weekday: 'short', day: 'numeric', month: 'short' }) => new Date(d + 'T12:00:00+05:30').toLocaleDateString('en-GB', { ...o, timeZone: 'Asia/Colombo' });
  const HSTATUS = { enquiry: 'New request', quoted: 'Quoted', confirmed: 'Confirmed', paid: 'Paid in full', declined: 'Declined', cancelled: 'Cancelled', expired: 'Expired' };
  const hpill = (st) => `<span class="pill p-h-${st}">${HSTATUS[st] || st}</span>`;
  const sess = (s) => S().hire?.sessions?.[s]?.name || s;
  const raw = (path, body) => fetch('/api/admin' + path, { method: 'POST', body }).then(async (r) => {
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Upload failed');
    return d;
  });

  // ---------------------------------------------------------------- overview extras
  ctx.overviewExtras = (o) => {
    const h = o.hire;
    $('#hireKpis').innerHTML = `
      <a class="kpi ${h.counts.enquiry ? 'alert' : ''}" href="#hires" data-hst="enquiry"><span>New hire requests</span><b>${h.counts.enquiry}</b><small>waiting for a quote</small></a>
      <a class="kpi ${h.receipts ? 'alert' : ''}" href="#hires" data-hst="quoted"><span>Hire receipts to check</span><b>${h.receipts}</b><small>${h.counts.quoted} quote${h.counts.quoted === 1 ? '' : 's'} out</small></a>
      <div class="kpi"><span>Hire income received</span><b>${money(h.revenue)}</b><small>${h.counts.confirmed + h.counts.paid} confirmed booking${h.counts.confirmed + h.counts.paid === 1 ? '' : 's'}</small></div>
      <div class="kpi"><span>Still to collect</span><b>${money(h.outstanding)}</b><small>deposits and balances</small></div>`;
    const by = {};
    for (const a of o.agenda) (by[a.date] ??= []).push(a);
    const days = Object.keys(by).sort();
    $('#agenda').innerHTML = days.length ? days.map((d) => `
      <div class="ag-day${d === o.today ? ' today' : ''}"><b>${esc(day(d))}</b><div>${by[d].map((a) => `
        <span class="ag-item k-${a.kind} st-${a.state}" ${a.ref ? `data-hire="${a.ref}"` : ''}><em>${a.slot === 'morning' ? 'Day' : 'Eve'}</em>${esc(a.label)}${a.kind === 'hire' ? ` · ${esc(a.org || '')}` : ''}</span>`).join('')}</div></div>`).join('')
      : '<p class="empty">Nothing in the next two weeks.</p>';
  };
  document.addEventListener('click', (e) => {
    const k = e.target.closest('[data-hst]');
    if (k) hireFilter = k.dataset.hst;
    const a = e.target.closest('[data-hire]');
    if (a) openHire(a.dataset.hire);
  });

  // ---------------------------------------------------------------- venue hire list
  let hireFilter = 'enquiry';
  const ORDER = ['enquiry', 'quoted', 'confirmed', 'paid', 'expired', 'declined', 'cancelled'];
  ctx.loadHires = async () => {
    const [all, list] = await Promise.all([api('/hires'), api(`/hires?${new URLSearchParams({ status: hireFilter, q: $('#hireSearch').value })}`)]);
    const counts = Object.fromEntries(ORDER.map((st) => [st, all.filter((h) => h.status === st).length]));
    const pending = (h) => h.payments.some((p) => p.status === 'pending_review');
    $('#hireTabs').innerHTML = ORDER.map((st) => `<button data-hs="${st}" class="${st === hireFilter ? 'on' : ''} ${(st === 'enquiry' && counts[st]) || (st === 'quoted' && all.some((h) => h.status === st && pending(h))) ? 'hot' : ''}">${HSTATUS[st]} <i>${counts[st]}</i></button>`).join('')
      + `<button data-hs="" class="${hireFilter === '' ? 'on' : ''}">All</button>`;
    $('#hireEmpty').hidden = list.length > 0;
    $('#hireEmpty').textContent = hireFilter === 'enquiry' ? 'No new requests. All answered.' : 'Nothing here.';
    $('#hireTable').innerHTML = list.length ? `
      <thead><tr><th>Ref</th><th>Event</th><th>Hirer</th><th class="hide-sm">Dates</th><th class="num">Total</th><th class="num hide-sm">Paid</th><th>Status</th><th class="hide-sm">Received</th></tr></thead>
      <tbody>${list.map((h) => `
        <tr data-href="${h.ref}">
          <td class="ref">${h.ref}</td>
          <td><b>${esc(h.event.title)}</b><span class="sub">${esc(h.event.type)}${h.event.audience ? ` · ${h.event.audience} expected` : ''}</span></td>
          <td><b>${esc(h.contact.org || h.contact.name)}</b><span class="sub">${esc(h.contact.phone)}</span></td>
          <td class="hide-sm">${h.dates.map((d) => `<span class="sub">${esc(day(d.date))} · ${esc(sess(d.session))}</span>`).join('')}</td>
          <td class="num">${money(h.total)}</td>
          <td class="num hide-sm">${money(h.paid)}</td>
          <td>${hpill(h.status)}${pending(h) ? '<span class="sub hot-text">Receipt to check</span>' : ''}${h.clashes?.length ? '<span class="sub hot-text">Date clash!</span>' : ''}</td>
          <td class="hide-sm"><span class="sub">${ago(h.createdAt)}</span></td>
        </tr>`).join('')}</tbody>` : '';
  };
  $('#hireTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-hs]'); if (b) { hireFilter = b.dataset.hs; ctx.loadHires(); } });
  let ht;
  $('#hireSearch').addEventListener('input', () => { clearTimeout(ht); ht = setTimeout(ctx.loadHires, 250); });
  $('#hireTable').addEventListener('click', (e) => { const tr = e.target.closest('[data-href]'); if (tr) openHire(tr.dataset.href); });
  $('#exportHires').addEventListener('click', (e) => { e.preventDefault(); window.open('/api/admin/hires.csv'); });

  // ---------------------------------------------------------------- one hire (drawer)
  async function openHire(ref) {
    const h = await api(`/hires/${ref}`);
    const pk = S().hire.packages.find((p) => p.id === h.packageId);
    const lines = (h.quote?.lines || h.estimate.lines);
    const editable = ['enquiry', 'quoted', 'expired'].includes(h.status);
    const receipts = h.payments.map((p) => {
      const url = p.receipt ? `/api/admin/receipts/${encodeURIComponent(p.receipt.file)}` : '';
      return `<div class="pay-row st-${p.status}">
        <div><b>${money(p.amount)}</b> · ${esc(p.part)} · ${esc(p.method === 'payhere' ? 'card (PayHere)' : p.method)}<span class="sub">${fmtDate(p.at)}${p.reviewedBy ? ` · ${esc(p.reviewedBy)}` : ''}${p.note ? ` · ${esc(p.note)}` : ''}</span></div>
        <span class="pill p-${p.status === 'paid' ? 'confirmed' : p.status}">${p.status === 'pending_review' ? 'To check' : p.status}</span>
        ${p.receipt ? `<div class="receipt sm">${p.receipt.mime === 'application/pdf' ? `<iframe src="${url}" title="Receipt"></iframe>` : `<a href="${url}" target="_blank"><img src="${url}" alt="Receipt" /></a>`}</div>` : ''}
        ${p.status === 'pending_review' ? `<div class="row-actions"><button class="btn ok sm" data-pay-ok="${p.id}">Accept</button><button class="btn danger sm" data-pay-no="${p.id}">Reject</button></div>` : ''}
      </div>`;
    }).join('');
    $('#dBody').innerHTML = `
      <div class="dl">
        <div class="wide"><span>Event</span><b class="amount-big">${esc(h.event.title)}</b><span class="sub">${esc(h.event.type)}${h.event.audience ? ` · ${h.event.audience} expected` : ''}${h.event.sellOnSite ? ' · wants online ticketing' : ''}</span></div>
        <div><span>Hirer</span><b>${esc(h.contact.name)}</b></div>
        <div><span>Company</span><b>${esc(h.contact.org || '—')}</b></div>
        <div><span>Phone</span><b><a href="tel:${esc(h.contact.phone)}" style="color:inherit">${esc(h.contact.phone)}</a></b></div>
        <div><span>Email</span><b><a href="mailto:${esc(h.contact.email)}" style="color:inherit">${esc(h.contact.email)}</a></b></div>
        <div class="wide"><span>Package</span><b>${esc(pk?.name || h.packageId)}</b></div>
        <div class="wide"><span>Dates</span><b>${h.dates.map((d) => `${esc(day(d.date, { weekday: 'long', day: 'numeric', month: 'long' }))} · ${esc(sess(d.session))}`).join('<br>')}</b>${h.clashes?.length ? `<span class="sub hot-text">Clash: ${h.clashes.map((c) => `${day(c.date)} ${c.slot} (${c.state})`).join(', ')}</span>` : ''}</div>
        ${h.event.description ? `<div class="wide"><span>About the event</span>${esc(h.event.description)}</div>` : ''}
        ${h.techNotes ? `<div class="wide"><span>Technical needs</span>${esc(h.techNotes)}</div>` : ''}
        ${h.pencilUntil && h.status === 'quoted' ? `<div class="wide"><span>Dates held until</span><b>${fmtDate(h.pencilUntil)}</b></div>` : ''}
        ${h.balanceDueBy && h.status === 'confirmed' ? `<div class="wide"><span>Balance due by</span><b>${esc(day(h.balanceDueBy, { day: 'numeric', month: 'long', year: 'numeric' }))}</b></div>` : ''}
      </div>
      <p class="section-t">${h.quote ? 'Quote' : 'Estimate from the website'}${editable ? ' <small>(edit, then send)</small>' : ''}</p>
      <div class="quote" id="quoteBox">
        ${lines.map((l) => `<div class="q-line"><input data-q="name" value="${esc(l.name)}" ${editable ? '' : 'disabled'} /><input data-q="qty" type="number" min="1" value="${l.qty}" ${editable ? '' : 'disabled'} /><input data-q="unit" type="number" step="500" value="${l.unit}" ${editable ? '' : 'disabled'} /><b>${money(l.amount)}</b>${editable ? '<button class="icon" type="button" data-qdel aria-label="Remove line">×</button>' : ''}</div>`).join('')}
        ${editable ? '<button class="btn ghost sm" type="button" id="qAdd">Add line</button>' : ''}
        <div class="q-total"><span>Total</span><b id="qTotal">${money(h.total)}</b></div>
        ${editable ? `<div class="grid3">
          <label>Deposit<input id="qDeposit" type="number" step="500" value="${h.quote?.deposit ?? h.estimate.deposit}" /></label>
          <label>Hold the dates for (days)<input id="qHold" type="number" min="1" max="60" value="${S().hire.pencilDays}" /></label>
        </div>
        <label>Note to the hirer<textarea id="qNotes" rows="2">${esc(h.quote?.notes || '')}</textarea></label>` : `<div class="q-total"><span>Deposit</span><b>${money(h.quote?.deposit || 0)}</b></div><div class="q-total"><span>Paid</span><b>${money(h.paid)}</b></div>`}
        ${(h.estimate.notes || []).map((n) => `<p class="sub">${esc(n)}</p>`).join('')}
      </div>
      <p class="section-t">Payments</p>
      ${receipts || '<p class="sub">No payments yet.</p>'}
      ${['quoted', 'confirmed'].includes(h.status) ? `<form class="inline-form" id="recordPay"><label>Amount<input name="amount" type="number" min="1" value="${h.due?.amount || ''}" /></label><label>Method<select name="method"><option value="cash">Cash</option><option value="bank">Bank (seen on statement)</option><option value="card">Card at the counter</option><option value="cheque">Cheque</option></select></label><button class="btn ghost sm" type="submit">Record payment</button></form>` : ''}
      <p class="section-t">Private notes</p>
      <textarea id="hNotes" rows="3" placeholder="Only admins see this">${esc(h.adminNotes || '')}</textarea>
      <p class="section-t">History</p>
      <ul class="history">${h.history.slice().reverse().map((x) => `<li><span><b>${HSTATUS[x.status] || x.status}</b> · ${esc(x.by)} · ${fmtDate(x.at)}${x.note ? `: ${esc(x.note)}` : ''}</span></li>`).join('')}</ul>`;
    const acts = [];
    if (editable) acts.push(`<button class="btn primary" data-hact="quote">${h.quote ? 'Send revised quote' : 'Send quote'}</button>`);
    if (['enquiry', 'quoted'].includes(h.status)) acts.push('<button class="btn ok" data-hact="confirmed" title="Confirm without waiting for the deposit">Confirm now</button>', '<button class="btn danger" data-hact="declined">Decline</button>');
    if (['confirmed', 'paid'].includes(h.status)) acts.push('<button class="btn ghost" data-hact="listing">Put on What’s On</button>', '<button class="btn ghost" data-hact="cancelled">Cancel booking</button>');
    $('#dActions').innerHTML = acts.join('');
    openDrawer(h.ref, HSTATUS[h.status], `p-h-${h.status}`);
    const box = $('#quoteBox');
    const recalc = () => {
      let t = 0;
      $$('.q-line', box).forEach((row) => {
        const a = Number($('[data-q="qty"]', row).value || 0) * Number($('[data-q="unit"]', row).value || 0);
        $('b', row).textContent = money(a);
        t += a;
      });
      $('#qTotal').textContent = money(t);
      return t;
    };
    box.addEventListener('input', recalc);
    box.addEventListener('click', (e) => {
      if (e.target.closest('[data-qdel]')) { e.target.closest('.q-line').remove(); recalc(); }
      if (e.target.id === 'qAdd') {
        e.target.insertAdjacentHTML('beforebegin', '<div class="q-line"><input data-q="name" placeholder="Item" /><input data-q="qty" type="number" min="1" value="1" /><input data-q="unit" type="number" step="500" value="0" /><b></b><button class="icon" type="button" data-qdel aria-label="Remove line">×</button></div>');
        recalc();
      }
    });
    $('#hNotes').addEventListener('change', async (e) => { await api(`/hires/${h.ref}/notes`, { method: 'PUT', body: { notes: e.target.value } }); toast('Note saved'); });
    $('#recordPay')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api(`/hires/${h.ref}/payments`, { method: 'POST', body: { amount: Number(e.target.amount.value), method: e.target.method.value } });
        toast('Payment recorded');
        openHire(h.ref);
      } catch (ex) { toast(ex.message, 'err'); }
    });
    $('#dBody').onclick = async (e) => {
      const okB = e.target.closest('[data-pay-ok]'), noB = e.target.closest('[data-pay-no]');
      if (!okB && !noB) return;
      let note = '';
      if (noB) { note = await promptBox({ kicker: `Hire ${h.ref}`, title: 'Why are you rejecting this receipt?', message: 'The hirer sees this reason and can upload a new one.', value: 'We could not match this transfer to our account.', confirm: 'Reject receipt', required: true }); if (note === null) return; }
      try {
        await api(`/hires/${h.ref}/payments/${(okB || noB).dataset[okB ? 'payOk' : 'payNo']}`, { method: 'POST', body: { accept: !!okB, note } });
        toast(okB ? 'Payment accepted' : 'Receipt rejected');
        openHire(h.ref);
        refresh();
      } catch (ex) { toast(ex.message, 'err'); }
    };
    $('#dActions').onclick = async (e) => {
      const b = e.target.closest('[data-hact]');
      if (!b) return;
      const act = b.dataset.hact;
      try {
        if (act === 'quote') {
          const body = {
            lines: $$('.q-line', box).map((row) => ({ name: $('[data-q="name"]', row).value, qty: Number($('[data-q="qty"]', row).value), unit: Number($('[data-q="unit"]', row).value) })),
            deposit: Number($('#qDeposit').value), holdDays: Number($('#qHold').value), notes: $('#qNotes').value,
          };
          await api(`/hires/${h.ref}/quote`, { method: 'POST', body });
          toast('Quote sent. The hirer sees it on their booking page; call or message them too');
        } else if (act === 'listing') {
          await api(`/hires/${h.ref}/listing`, { method: 'POST' });
          toast('Event created (hidden). Set its prices and switch it on in Events');
          location.hash = 'shows';
          return closeDrawer();
        } else {
          let note = '';
          if (act === 'declined' || act === 'cancelled') {
            note = await promptBox(act === 'declined'
              ? { kicker: `Hire ${h.ref}`, title: 'Decline this request?', message: 'The dates are released and the hirer is told by email. Add a reason for them (optional).', placeholder: 'e.g. The theatre is closed that week', confirm: 'Decline request' }
              : { kicker: `Hire ${h.ref}`, title: 'Cancel this booking?', message: 'The dates are released and the hirer is told by email. Add a reason (optional).', placeholder: 'Reason', confirm: 'Cancel booking', cancel: 'Keep it' });
            if (note === null) return;
          }
          await api(`/hires/${h.ref}/status`, { method: 'POST', body: { status: act, note } });
          toast(act === 'confirmed' ? 'Booking confirmed' : act === 'declined' ? 'Request declined; dates released' : 'Booking cancelled; dates released');
        }
        openHire(h.ref);
        refresh();
      } catch (ex) { toast(ex.message, 'err'); }
    };
  }
  ctx.openHire = openHire;

  // a booking taken on the phone
  $('#newHire').addEventListener('click', () => {
    const hire = S().hire;
    $('#dBody').innerHTML = `
      <form id="newHireForm" class="settings">
        <div class="grid2">
          <label>Event title<input name="title" required /></label>
          <label>Kind<input name="type" value="Performance" /></label>
          <label>Hirer's name<input name="name" required /></label>
          <label>Company<input name="org" /></label>
          <label>Mobile<input name="phone" required /></label>
          <label>Email<input name="email" type="email" required /></label>
          <label>Package<select name="packageId">${hire.packages.map((p) => `<option value="${p.id}">${esc(p.name)} · ${money(p.price)}</option>`).join('')}</select></label>
          <label>Session<select name="session"><option value="evening">${esc(sess('evening'))}</option><option value="morning">${esc(sess('morning'))}</option><option value="full">${esc(sess('full'))}</option></select></label>
        </div>
        <label>Dates <small>(one per line, YYYY-MM-DD)</small><textarea name="dates" rows="3" placeholder="2026-12-10"></textarea></label>
        <p class="sub" id="nhEst"></p>
        <button class="btn primary" type="submit">Create booking request</button>
      </form>`;
    $('#dActions').innerHTML = '';
    openDrawer('New hire', 'Phone / counter', 'p-h-enquiry');
    const f = $('#newHireForm');
    const req = () => ({ packageId: f.packageId.value, addons: [], dates: f.dates.value.split(/\s+/).filter(Boolean).map((date) => ({ date, session: f.session.value })) });
    const est = () => { const e = estimate(hire, req()); $('#nhEst').textContent = e.lines.length ? `Estimate ${money(e.total)} · deposit ${money(e.deposit)}` : ''; };
    f.addEventListener('input', est);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const h = await api('/hires', { method: 'POST', body: { ...req(), contact: { name: f.name.value, org: f.org.value, phone: f.phone.value, email: f.email.value }, event: { title: f.title.value, type: f.type.value } } });
        toast(`Created ${h.ref}`);
        openHire(h.ref);
        refresh();
      } catch (ex) { toast(ex.message, 'err'); }
    });
  });

  // ---------------------------------------------------------------- calendar
  let calMonth = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Colombo' }).slice(0, 7);
  ctx.loadCalendar = async () => {
    const data = await api(`/calendar?from=${calMonth}&months=1`);
    const first = new Date(calMonth + '-01T12:00:00Z');
    $('#calTitle').textContent = first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const lead = (first.getUTCDay() + 6) % 7;
    const n = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    const cells = Array.from({ length: lead }, () => '<div class="acal-day blank"></div>');
    for (let d = 1; d <= n; d++) {
      const key = `${calMonth}-${String(d).padStart(2, '0')}`;
      const info = data.days[key];
      const items = info?.items || [];
      cells.push(`<div class="acal-day${key === data.today ? ' today' : ''}${key < data.today ? ' past' : ''}" data-day="${key}"><b>${d}</b>${items.map((i) => `
        <span class="ag-item k-${i.kind} st-${i.state}" ${i.ref ? `data-hire="${i.ref}"` : ''} ${i.kind === 'closure' ? `data-closure="${i.id}"` : ''} title="${esc(i.label)}"><em>${i.slot === 'morning' ? 'D' : 'E'}</em>${esc(i.label)}</span>`).join('')}</div>`);
    }
    $('#adminCal').innerHTML = `<div class="acal-grid">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((x) => `<span class="acal-dow">${x}</span>`).join('')}${cells.join('')}</div>`;
  };
  $$('[data-acal]').forEach((b) => b.addEventListener('click', () => {
    const d = new Date(calMonth + '-01T12:00:00Z');
    d.setUTCMonth(d.getUTCMonth() + Number(b.dataset.acal));
    calMonth = d.toISOString().slice(0, 7);
    ctx.loadCalendar();
  }));
  $('#adminCal').addEventListener('click', async (e) => {
    if (e.target.closest('[data-hire]')) return;
    const cl = e.target.closest('[data-closure]');
    try {
      if (cl) {
        if (!(await confirmBox({ title: 'Open this day again?', message: 'The closure is removed and the day can be hired again.', confirm: 'Remove closure' }))) return;
        await api(`/closures/${cl.dataset.closure}`, { method: 'DELETE' });
        toast('Closure removed');
        return ctx.loadCalendar();
      }
      const cell = e.target.closest('[data-day]');
      if (!cell) return;
      const when = day(cell.dataset.day, { weekday: 'long', day: 'numeric', month: 'long' });
      const reason = await promptBox({ kicker: 'Block a day', title: `Block ${when} for hire?`, message: 'Hirers see the day as unavailable. The reason is for the box office (e.g. maintenance, our own production).', value: 'Not available', confirm: 'Next', required: true });
      if (reason === null) return;
      const slots = await choiceBox({ kicker: 'Block a day', title: 'Which sessions?', message: when, choices: [{ value: ['morning', 'evening'], label: 'The whole day' }, { value: ['morning'], label: 'Day session only' }, { value: ['evening'], label: 'Evening session only' }] });
      if (slots === null) return;
      await api('/closures', { method: 'POST', body: { date: cell.dataset.day, slots, reason } });
      toast('Day blocked');
      ctx.loadCalendar();
    } catch (ex) { toast(ex.message, 'err'); }
  });

  // ---------------------------------------------------------------- payments ledger
  let payFilter = 'all';
  ctx.loadPayments = async () => {
    const p = await api('/payments');
    $('#payhereMode').textContent = p.payhere === 'off' ? 'Card payments off' : p.payhere === 'sandbox' ? 'PayHere: test mode' : 'PayHere: live';
    $('#payhereMode').className = `pill ${p.payhere === 'live' ? 'p-confirmed' : p.payhere === 'sandbox' ? 'p-awaiting_payment' : 'p-expired'}`;
    $('#payKpis').innerHTML = `
      <div class="kpi"><span>Ticket income</span><b>${money(p.totals.tickets)}</b><small>confirmed bookings</small></div>
      <div class="kpi"><span>Hire income</span><b>${money(p.totals.hire)}</b><small>deposits and balances</small></div>
      <div class="kpi"><span>Paid by card</span><b>${money(p.totals.online)}</b><small>through PayHere</small></div>
      <div class="kpi ${p.totals.pending ? 'alert' : ''}"><span>To check</span><b>${money(p.totals.pending)}</b><small>bank receipts waiting</small></div>`;
    const tabs = { all: 'All', tickets: 'Tickets', hire: 'Venue hire', pending_review: 'To check' };
    $('#payTabs').innerHTML = Object.entries(tabs).map(([k, v]) => `<button data-pf="${k}" class="${k === payFilter ? 'on' : ''}">${v}</button>`).join('');
    const rows = p.rows.filter((r) => payFilter === 'all' || r.kind === payFilter || r.status === payFilter);
    $('#payEmpty').hidden = rows.length > 0;
    const M = { bank: 'Bank transfer', payhere: 'Card (PayHere)', cash: 'Cash', card: 'Card at counter', cheque: 'Cheque' };
    $('#payTable').innerHTML = rows.length ? `
      <thead><tr><th>When</th><th>Ref</th><th>For</th><th class="hide-sm">Who</th><th>Method</th><th class="num">Amount</th><th>Status</th></tr></thead>
      <tbody>${rows.map((r) => `<tr data-pref="${r.ref}" data-kind="${r.kind}"><td><span class="sub">${fmtDate(r.at)}</span></td><td class="ref">${r.ref}</td><td>${esc(r.what)}</td><td class="hide-sm">${esc(r.who)}</td><td>${M[r.method] || r.method}</td><td class="num">${money(r.amount)}</td><td><span class="pill p-${r.status === 'paid' ? 'confirmed' : r.status}">${r.status === 'paid' ? 'Paid' : r.status === 'pending_review' ? 'To check' : r.status}</span></td></tr>`).join('')}</tbody>` : '';
  };
  $('#payTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-pf]'); if (b) { payFilter = b.dataset.pf; ctx.loadPayments(); } });
  $('#payTable').addEventListener('click', (e) => {
    const tr = e.target.closest('[data-pref]');
    if (!tr) return;
    if (tr.dataset.kind === 'hire') openHire(tr.dataset.pref);
    else ctx.openBooking(tr.dataset.pref);
  });
  $('#exportPayments').addEventListener('click', (e) => { e.preventDefault(); window.open('/api/admin/payments.csv'); });

  // ---------------------------------------------------------------- events (productions) with posters
  let events = [];
  let categories = [];
  ctx.events = () => events;
  const IMAGES = ['stage-from-stalls', 'hall-wide', 'hall-from-stage', 'stage-from-aisle', 'balcony-view', 'balcony-row', 'wings', 'stalls', 'clay-corner', 'lobby-skylight', 'lobby-door', 'stairs'];
  ctx.loadEvents = async () => {
    ({ events, categories } = await api('/events'));
    $('#addEvent').category.innerHTML = categories.map((c) => `<option>${c}</option>`).join('');
    $('#addShowEvent').innerHTML = events.map((e) => `<option value="${e.id}">${esc(e.title)}</option>`).join('');
    $('#eventList').innerHTML = events.map((e) => `
      <article class="card ev-edit${e.active ? '' : ' off'}" data-ev="${e.id}">
        <div class="ev-art">
          <img src="${esc(e.poster || e.image)}" alt="" />
          <label class="btn ghost sm">Upload poster<input type="file" accept="image/jpeg,image/png,image/webp" data-poster hidden /></label>
          ${e.poster ? '<button class="btn ghost sm" type="button" data-unposter>Use a photo instead</button>' : `<select data-e="image" aria-label="Photo">${IMAGES.map((n) => `<option value="/img/punchi/${n}.webp" ${e.image === `/img/punchi/${n}.webp` ? 'selected' : ''}>Photo: ${n.replace(/-/g, ' ')}</option>`).join('')}</select>`}
        </div>
        <div class="ev-fields">
          <div class="se-head">
            <input class="se-title" data-e="title" value="${esc(e.title)}" aria-label="Title" />
            <div class="se-actions">
              ${e.sample ? '<span class="pill p-awaiting_payment" title="Sample content from set-up">Sample</span>' : ''}
              ${e.hireRef ? `<span class="pill p-pending_review">From hire ${esc(e.hireRef)}</span>` : ''}
              <span class="se-visible"><button class="switch ${e.active ? 'on' : ''}" data-etoggle="active" aria-pressed="${e.active}" aria-label="On the website"></button>${e.active ? 'On the site' : 'Hidden'}</span>
              <span class="se-visible"><button class="switch ${e.featured ? 'on' : ''}" data-etoggle="featured" aria-pressed="${e.featured}" aria-label="Featured"></button>Featured</span>
              <button class="btn ghost sm" type="button" data-edel>Delete</button>
            </div>
          </div>
          <div class="se-grid">
            <label>Company<input data-e="company" value="${esc(e.company)}" /></label>
            <label>Kind<select data-e="category">${categories.map((c) => `<option ${c === e.category ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
            <label>Running time<input data-e="duration" value="${esc(e.duration)}" placeholder="e.g. 90 min" /></label>
            <label>Language<input data-e="language" value="${esc(e.language)}" /></label>
            <label>Age guidance<input data-e="ageRating" value="${esc(e.ageRating)}" placeholder="e.g. 12+" /></label>
          </div>
          <label class="se-note">Summary <small>(one or two lines on the cards)</small><input data-e="summary" value="${esc(e.summary)}" maxlength="240" /></label>
          <label class="se-note">Description <small>(the event page; blank line = new paragraph)</small><textarea data-e="description" rows="3">${esc(e.description)}</textarea></label>
          <p class="sub">${e.performances} performance${e.performances === 1 ? '' : 's'} · <a href="/#/event/${encodeURIComponent(e.id)}" target="_blank">open the event page ↗</a></p>
        </div>
      </article>`).join('');
  };
  $('#addEventBtn').addEventListener('click', () => { $('#addEvent').hidden = !$('#addEvent').hidden; });
  $('#addEvent').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await api('/events', { method: 'POST', body: { title: f.title.value, company: f.company.value, category: f.category.value } });
      f.reset();
      f.hidden = true;
      toast('Event created. Add its performances below');
      ctx.loadShowsTab();
    } catch (ex) { toast(ex.message, 'err'); }
  });
  $('#eventList').addEventListener('change', async (e) => {
    const card = e.target.closest('[data-ev]');
    if (!card) return;
    const id = card.dataset.ev;
    try {
      if (e.target.matches('[data-poster]')) {
        const file = e.target.files[0];
        if (!file) return;
        const fd = new FormData();
        fd.append('poster', await ctx.shrink(file, 1600));
        await raw(`/events/${id}/poster`, fd);
        toast('Poster uploaded');
        return ctx.loadEvents();
      }
      const f = e.target.dataset.e;
      if (!f) return;
      await api(`/events/${id}`, { method: 'PUT', body: { [f]: e.target.value } });
      toast('Event updated. Live on the website');
      if (f === 'image' || f === 'title') ctx.loadEvents();
    } catch (ex) { toast(ex.message, 'err'); ctx.loadEvents(); }
  });
  $('#eventList').addEventListener('click', async (e) => {
    const card = e.target.closest('[data-ev]');
    if (!card) return;
    const id = card.dataset.ev;
    const ev = events.find((x) => x.id === id);
    try {
      const t = e.target.closest('[data-etoggle]');
      if (t) {
        const k = t.dataset.etoggle;
        await api(`/events/${id}`, { method: 'PUT', body: { [k]: !ev[k], ...(k === 'active' && !ev.active ? { sample: false } : {}) } });
        toast(k === 'active' ? (ev.active ? 'Hidden from the website' : 'Now on the website') : ev.featured ? 'No longer featured' : 'Featured on the home page');
        return ctx.loadEvents();
      }
      if (e.target.closest('[data-unposter]')) {
        await api(`/events/${id}/poster`, { method: 'DELETE' });
        return ctx.loadEvents();
      }
      if (e.target.closest('[data-edel]')) {
        if (!(await confirmBox({ title: `Delete “${ev.title}”?`, message: 'The event and all its performances disappear from the site. This can’t be undone.', confirm: 'Delete event', danger: true }))) return;
        await api(`/events/${id}`, { method: 'DELETE' });
        toast('Event deleted');
        ctx.loadShowsTab();
      }
    } catch (ex) { toast(ex.message, 'err'); }
  });

  // ---------------------------------------------------------------- hire rate card
  const pkgRow = (p = {}) => `<div class="rate-row" data-id="${esc(p.id || '')}">
    <input data-r="name" value="${esc(p.name || '')}" placeholder="Package name" />
    <select data-r="slot"><option value="single" ${p.slot !== 'full' ? 'selected' : ''}>One session</option><option value="full" ${p.slot === 'full' ? 'selected' : ''}>Full day</option></select>
    <input data-r="price" type="number" min="0" step="500" value="${p.price ?? ''}" placeholder="Price" />
    <input data-r="blurb" class="wide" value="${esc(p.blurb || '')}" placeholder="One-line description" />
    <textarea data-r="includes" class="wide" rows="2" placeholder="What's included, one per line">${esc((p.includes || []).join('\n'))}</textarea>
    <button class="icon" type="button" data-rdel aria-label="Remove">×</button></div>`;
  const addonRow = (a = {}) => `<div class="rate-row addon" data-id="${esc(a.id || '')}">
    <input data-r="name" value="${esc(a.name || '')}" placeholder="Extra" />
    <select data-r="unit">${['day', 'event', 'percent'].map((u) => `<option value="${u}" ${a.unit === u ? 'selected' : ''}>${u === 'percent' ? '% of ticket sales' : `per ${u}`}</option>`).join('')}</select>
    <input data-r="price" type="number" min="0" value="${a.price ?? ''}" placeholder="Price" />
    <button class="icon" type="button" data-rdel aria-label="Remove">×</button></div>`;
  ctx.fillHireRates = () => {
    const h = S().hire;
    const f = $('#hireRates');
    for (const k of ['depositPct', 'pencilDays', 'balanceDaysBefore', 'multiDayFrom', 'multiDayDiscountPct', 'terms']) f[k].value = h[k] ?? '';
    $('#pkgRows').innerHTML = h.packages.map(pkgRow).join('');
    $('#addonRows').innerHTML = h.addons.map(addonRow).join('');
  };
  $('#addPkg').addEventListener('click', () => $('#pkgRows').insertAdjacentHTML('beforeend', pkgRow()));
  $('#addAddon').addEventListener('click', () => $('#addonRows').insertAdjacentHTML('beforeend', addonRow()));
  $('#hireRates').addEventListener('click', (e) => { if (e.target.closest('[data-rdel]')) e.target.closest('.rate-row').remove(); });
  $('#hireRates').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const read = (row) => Object.fromEntries($$('[data-r]', row).map((i) => [i.dataset.r, i.type === 'number' ? Number(i.value) : i.value]));
    const body = {
      ...Object.fromEntries(['depositPct', 'pencilDays', 'balanceDaysBefore', 'multiDayFrom', 'multiDayDiscountPct'].map((k) => [k, Number(f[k].value)])),
      terms: f.terms.value,
      packages: $$('#pkgRows .rate-row').map((r) => ({ id: r.dataset.id, ...read(r) })),
      addons: $$('#addonRows .rate-row').map((r) => ({ id: r.dataset.id, ...read(r) })),
    };
    try {
      S().hire = await api('/settings/hire', { method: 'PUT', body });
      ctx.fillHireRates();
      toast('Hire rates saved. Live on the hire page');
    } catch (ex) { toast(ex.message, 'err'); }
  });
}
