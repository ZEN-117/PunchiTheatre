// PayHere (Sri Lanka) card / wallet payments, optional. Turned on by setting PAYHERE_MERCHANT_ID and
// PAYHERE_MERCHANT_SECRET in .env; PAYHERE_SANDBOX=0 switches from the sandbox to live payments.
// The browser posts a signed form to PayHere's checkout; PayHere then calls our notify URL server-to-server,
// and only that signed callback marks anything as paid (the return URL proves nothing).
import crypto from 'node:crypto';

const MID = () => (process.env.PAYHERE_MERCHANT_ID || '').trim();
const SECRET = () => (process.env.PAYHERE_MERCHANT_SECRET || '').trim();
const SANDBOX = () => process.env.PAYHERE_SANDBOX !== '0';

export const payhereEnabled = () => !!(MID() && SECRET());
export const payhereMode = () => (payhereEnabled() ? (SANDBOX() ? 'sandbox' : 'live') : 'off');
export const checkoutUrl = () => (SANDBOX() ? 'https://sandbox.payhere.lk/pay/checkout' : 'https://www.payhere.lk/pay/checkout');

const md5 = (s) => crypto.createHash('md5').update(s).digest('hex').toUpperCase();
const amount2 = (n) => Number(n).toFixed(2); // "1500.00": no thousands separator, two decimals

// The fields for PayHere's checkout form, signed with the merchant secret.
export function checkoutFields({ orderId, amount, items, name = '', email = '', phone = '', returnUrl, cancelUrl, notifyUrl, custom1 = '', custom2 = '' }) {
  const [first, ...rest] = String(name).trim().split(/\s+/);
  const amt = amount2(amount);
  return {
    merchant_id: MID(),
    return_url: returnUrl,
    cancel_url: cancelUrl,
    notify_url: notifyUrl,
    order_id: orderId,
    items: String(items).slice(0, 100),
    currency: 'LKR',
    amount: amt,
    first_name: first || 'Guest',
    last_name: rest.join(' ') || '-',
    email,
    phone,
    address: 'Colombo',
    city: 'Colombo',
    country: 'Sri Lanka',
    custom_1: custom1,
    custom_2: custom2,
    hash: md5(MID() + orderId + amt + 'LKR' + md5(SECRET())),
  };
}

// The notify callback's signature: md5(merchant_id + order_id + amount + currency + status_code + md5(secret)).
// status_code 2 = success, 0 = pending, -1 = cancelled, -2 = failed, -3 = charged back.
export function verifyNotify(body = {}) {
  if (!payhereEnabled()) return false;
  const { merchant_id, order_id, payhere_amount, payhere_currency, status_code, md5sig } = body;
  if (merchant_id !== MID() || !md5sig) return false;
  const local = md5(String(merchant_id) + order_id + payhere_amount + payhere_currency + status_code + md5(SECRET()));
  const a = Buffer.from(local), b = Buffer.from(String(md5sig).toUpperCase());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
