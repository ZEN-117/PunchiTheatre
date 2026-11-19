// The house dialog: replaces the browser's alert / confirm / prompt boxes on the site, the box office and the door
// scanner, plus the browser's grey "Please fill out this field" bubbles. One dark card in the PUNCHI THEATRE. style
// (cream type, a red signal, pill buttons), the same everywhere because it carries its own styles.
//
//   await confirmBox({ title, message, confirm: 'Delete', danger: true })        → true | false
//   await promptBox({ title, message, value, placeholder, confirm, required })   → text | null (cancelled)
//   await choiceBox({ title, message, choices: [{ value, label }, …] })          → value | null
//
// Keyboard: Enter confirms, Escape cancels, Tab stays inside the card; focus returns to where it was.

const CSS = `
.pd-scrim { position: fixed; inset: 0; z-index: 2147483000; display: grid; place-items: center; padding: 20px; background: rgba(8, 6, 5, 0.66); opacity: 0; transition: opacity .22s ease; }
.pd-scrim.on { opacity: 1; }
.pd-card { width: min(440px, 100%); padding: 28px 26px 22px; border-radius: 22px; background: #151110; border: 1px solid rgba(239, 230, 214, .14); box-shadow: 0 40px 90px -30px rgba(0, 0, 0, .9); color: #efe6d6; font: 400 15px/1.55 var(--sans, 'Inter', system-ui, sans-serif); transform: translateY(14px) scale(.98); transition: transform .32s cubic-bezier(.22, 1, .36, 1); }
.pd-scrim.on .pd-card { transform: none; }
.pd-card { max-height: calc(100vh - 40px); max-height: calc(100dvh - 40px); overflow-y: auto; overscroll-behavior: contain; }
.pd-kicker { margin: 0 0 10px; display: flex; align-items: center; gap: 8px; font: 600 10.5px/1 var(--sans, 'Inter', sans-serif); letter-spacing: .22em; text-transform: uppercase; color: #a99d8f; }
.pd-kicker::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: #d8322b; }
.pd-title { margin: 0 0 8px; font: 800 24px/1.12 var(--serif, 'Inter Tight', 'Inter', sans-serif); letter-spacing: -.03em; color: #efe6d6; }
.pd-msg { margin: 0 0 18px; color: #c9bdae; }
.pd-input { width: 100%; box-sizing: border-box; height: 48px; margin: 0 0 6px; padding: 0 16px; border-radius: 14px; border: 1px solid rgba(239, 230, 214, .2); background: rgba(239, 230, 214, .05); color: #efe6d6; font: 500 15px var(--sans, 'Inter', sans-serif); outline: none; transition: border-color .45s, box-shadow .45s; }
.pd-input:focus { border-color: rgba(216, 50, 43, .75); box-shadow: 0 0 0 4px rgba(216, 50, 43, .15); }
.pd-err { min-height: 18px; margin: 0 0 8px; font-size: 13px; color: #ef6a5f; }
.pd-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 10px; margin-top: 8px; }
.pd-choices { display: grid; gap: 8px; margin: 4px 0 6px; }
.pd-btn { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; padding: 0 22px; border-radius: 999px; border: 1px solid rgba(239, 230, 214, .22); background: transparent; color: #efe6d6; font: 600 12px var(--sans, 'Inter', sans-serif); letter-spacing: .14em; text-transform: uppercase; cursor: pointer; transition: background .45s, border-color .45s, color .45s; }
.pd-btn:hover { background: rgba(239, 230, 214, .08); border-color: rgba(239, 230, 214, .4); }
.pd-btn:focus-visible { outline: 2px solid #efe6d6; outline-offset: 2px; }
.pd-btn.go { background: #d8322b; border-color: #d8322b; color: #fff; box-shadow: 0 14px 30px -14px rgba(216, 50, 43, .85); }
.pd-btn.go:hover { background: #ef4a3f; border-color: #ef4a3f; }
.pd-btn.danger { background: #d8322b; border-color: #d8322b; color: #fff; }
.pd-choices .pd-btn { justify-content: space-between; width: 100%; letter-spacing: .1em; }
.pd-choices .pd-btn::after { content: '→'; letter-spacing: 0; opacity: .6; }
.pd-field-err { display: block; margin-top: 6px; font: 600 12.5px/1.4 var(--sans, 'Inter', sans-serif); color: #ef6a5f; }
.pd-field-err::before { content: ''; display: inline-block; width: 5px; height: 5px; margin: 0 7px 2px 0; border-radius: 50%; background: #d8322b; }
@media (prefers-reduced-motion: reduce) { .pd-scrim, .pd-card { transition: none; } }
@media (max-width: 480px) { .pd-actions .pd-btn { flex: 1; } }
`;

let styled = false;
function style() {
  if (styled) return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = CSS;
  document.head.append(s);
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function open({ kicker = '', title, message = '', body = '', actions = '', onKey, init }) {
  style();
  return new Promise((resolve) => {
    const back = document.activeElement;
    const scrim = document.createElement('div');
    scrim.className = 'pd-scrim';
    scrim.innerHTML = `<div class="pd-card" role="dialog" aria-modal="true" aria-labelledby="pd-title">${kicker ? `<p class="pd-kicker">${esc(kicker)}</p>` : ''}<h2 class="pd-title" id="pd-title">${esc(title)}</h2>${message ? `<p class="pd-msg">${esc(message)}</p>` : ''}${body}${actions ? `<div class="pd-actions">${actions}</div>` : ''}</div>`;
    document.body.append(scrim);
    requestAnimationFrame(() => scrim.classList.add('on'));
    const card = scrim.firstElementChild;
    const done = (value) => {
      document.removeEventListener('keydown', key, true);
      scrim.classList.remove('on');
      setTimeout(() => scrim.remove(), 240);
      back?.focus?.({ preventScroll: true });
      resolve(value);
    };
    const key = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return done(null); }
      if (e.key === 'Enter') e.stopPropagation();
      if (e.key === 'Tab') { // keep focus inside the card
        const f = [...card.querySelectorAll('button, input')];
        if (!f.length) return;
        const i = f.indexOf(document.activeElement);
        if (e.shiftKey && i <= 0) { e.preventDefault(); f.at(-1).focus(); }
        else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
        return;
      }
      onKey?.(e, done);
    };
    document.addEventListener('keydown', key, true);
    scrim.addEventListener('pointerdown', (e) => { if (e.target === scrim) done(null); });
    card.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pd]');
      if (b) b.dataset.pd === 'cancel' ? done(null) : init?.submit?.(done, b.dataset.pd);
    });
    init?.ready?.(card, done);
  });
}

export async function confirmBox({ kicker = 'Please confirm', title, message = '', confirm = 'Yes', cancel = 'Cancel', danger = false } = {}) {
  const r = await open({
    kicker, title, message,
    actions: `<button type="button" class="pd-btn" data-pd="cancel">${esc(cancel)}</button><button type="button" class="pd-btn ${danger ? 'danger' : 'go'}" data-pd="ok">${esc(confirm)}</button>`,
    onKey: (e, done) => { if (e.key === 'Enter' && !e.target.closest?.('[data-pd="cancel"]')) { e.preventDefault(); done(true); } },
    init: { ready: (card) => card.querySelector('[data-pd="ok"]').focus(), submit: (done) => done(true) },
  });
  return r === true;
}

export async function promptBox({ kicker = '', title, message = '', value = '', placeholder = '', confirm = 'Save', cancel = 'Cancel', required = false, type = 'text', check } = {}) {
  let input, err;
  const submit = (done) => {
    const v = input.value.trim();
    const problem = (required && !v ? 'Please fill this in.' : '') || check?.(v) || '';
    if (problem) { err.textContent = problem; input.focus(); return; }
    done(v);
  };
  return open({
    kicker, title, message,
    body: `<input class="pd-input" type="${type === 'password' ? 'password' : 'text'}" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off" aria-label="${esc(title)}" /><p class="pd-err" role="alert"></p>`,
    actions: `<button type="button" class="pd-btn" data-pd="cancel">${esc(cancel)}</button><button type="button" class="pd-btn go" data-pd="ok">${esc(confirm)}</button>`,
    onKey: (e, done) => { if (e.key === 'Enter' && e.target === input) { e.preventDefault(); submit(done); } },
    init: {
      ready: (card) => { input = card.querySelector('.pd-input'); err = card.querySelector('.pd-err'); input.focus(); input.select(); },
      submit: (done) => submit(done),
    },
  });
}

export async function choiceBox({ kicker = '', title, message = '', choices = [], cancel = 'Cancel' } = {}) {
  return open({
    kicker, title, message,
    body: `<div class="pd-choices">${choices.map((c, i) => `<button type="button" class="pd-btn${i === 0 ? ' go' : ''}" data-pd="c${i}">${esc(c.label)}</button>`).join('')}</div>`,
    actions: `<button type="button" class="pd-btn" data-pd="cancel">${esc(cancel)}</button>`,
    init: { ready: (card) => card.querySelector('[data-pd="c0"]')?.focus(), submit: (done, which) => done(choices[Number(which.slice(1))]?.value ?? null) },
  });
}

// The browser's "Please fill out this field" bubbles become a short message under the field, in the house style
export function themeFormChecks(root = document) {
  style();
  root.addEventListener('invalid', (e) => {
    const field = e.target;
    if (!(field instanceof HTMLElement)) return;
    e.preventDefault();
    const form = field.form;
    // one message per submit: the first invalid field gets it, and focus
    if (form && form.querySelector(':invalid') !== field) return;
    const label = field.closest('label');
    const host = label || field.parentElement;
    host.querySelector(':scope > .pd-field-err')?.remove();
    const msg = document.createElement('span');
    msg.className = 'pd-field-err';
    msg.setAttribute('role', 'alert');
    msg.textContent = field.validity.valueMissing ? 'Please fill this in.' : field.validity.typeMismatch ? 'That doesn’t look right.' : field.validity.rangeUnderflow || field.validity.rangeOverflow ? 'That number is out of range.' : 'Please check this.';
    host.append(msg);
    field.focus({ preventScroll: false });
    const clear = () => { msg.remove(); field.removeEventListener('input', clear); };
    field.addEventListener('input', clear);
  }, true);
}
