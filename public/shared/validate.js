// Customer-detail rules shared by the booking form and the server.
// Each validator returns an error message, or '' when the value is fine.

export function validateName(raw) {
  const v = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (!v) return 'Please enter your full name.';
  if (/\d/.test(v)) return 'Names can’t contain numbers.';
  if (!/^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u.test(v)) return 'Use letters, spaces and . \' - only.';
  if ((v.match(/\p{L}/gu) || []).length < 2) return 'Name is too short.';
  if (v.length > 80) return 'Name is too long (80 characters max).';
  return '';
}

// Sri Lankan mobiles (07X XXX XXXX, 7X…, +94 7X…) or any international number with a leading +.
export function normalizePhone(raw) {
  const s = String(raw ?? '').trim();
  const digits = s.replace(/\D/g, '');
  if (/^0?7\d{8}$/.test(digits) && !s.startsWith('+')) return '+94' + digits.slice(-9);
  if (/^947\d{8}$/.test(digits)) return '+' + digits;
  if (s.startsWith('+') && !digits.startsWith('94') && digits.length >= 8 && digits.length <= 15) return '+' + digits;
  return null;
}

export function validatePhone(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return 'Please enter your mobile number.';
  if (/[^\d\s()+-]/.test(s) || s.lastIndexOf('+') > 0) return 'Use digits only (a leading + is fine).';
  if (!normalizePhone(s)) return 'Enter a valid mobile, e.g. 077 123 4567 or +94 77 123 4567.';
  return '';
}

// Pretty form: +94 77 123 4567 for Sri Lanka, +<digits> otherwise
export function formatPhone(raw) {
  const n = normalizePhone(raw);
  if (!n) return String(raw ?? '').trim();
  return n.startsWith('+94') ? `+94 ${n.slice(3, 5)} ${n.slice(5, 8)} ${n.slice(8)}` : n;
}

export function validateEmail(raw) {
  const v = String(raw ?? '').trim();
  if (!v) return '';
  if (v.length > 120) return 'Email is too long.';
  if (!/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[a-z]{2,}$/i.test(v)) return 'Please check your email address.';
  return '';
}

export function validateEmailRequired(raw) {
  return String(raw ?? '').trim() ? validateEmail(raw) : 'Please enter your email address.';
}

export function validatePassword(raw) {
  const v = String(raw ?? '');
  if (v.length < 8) return 'Use at least 8 characters.';
  if (v.length > 128) return 'Password is too long.';
  if (!/[A-Za-z]/.test(v) || !/\d/.test(v)) return 'Mix letters and at least one number.';
  if (/^(.)\1+$/.test(v) || /^(password|12345678|qwerty)/i.test(v)) return 'That password is too easy to guess.';
  return '';
}

export function validateNote(raw) {
  return String(raw ?? '').length > 300 ? 'Please keep the note under 300 characters.' : '';
}
