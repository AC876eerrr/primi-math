// lib/totp.js — Time-based one-time passwords (RFC 6238) for the
// organizer account, using Node's built-in crypto only. No dependency.
//
// The organizer signs in with the organizer password plus a 6-digit
// code from an authenticator app (Google Authenticator, Authy,
// Microsoft Authenticator, or any RFC 6238 app). The secret is a
// random 160-bit value, stored base32; the app is enrolled by typing
// that secret (or the otpauth URL) into the authenticator app by hand.
const crypto = require('crypto');

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TIME_STEP_SECONDS = 30;
const CODE_DIGITS = 6;

// 20 random bytes (160 bits, the RFC 4226 recommendation) as base32.
function generateSecret() {
  return base32Encode(crypto.randomBytes(20));
}

function base32Encode(buf) {
  let out = '';
  let bits = 0;
  let value = 0;
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  while (out.length % 8 !== 0) out += '=';
  return out;
}

// Base32 (RFC 4648, upper case, padding optional) back to bytes.
// Returns null for anything that is not valid base32.
function base32Decode(text) {
  const clean = String(text || '').replace(/[\s=]/g, '').toUpperCase();
  if (!/^[A-Z2-7]*$/.test(clean) || clean.length === 0) return null;
  const bytes = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    value = (value << 5) | BASE32_ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

// The otpauth URL the organizer pastes into the authenticator app
// (or types the secret from by hand). The label names the account.
function otpauthUrl(secret, account, issuer) {
  const label = encodeURIComponent((issuer || 'Primi Math') + ':' + (account || 'organizer'));
  const params = new URLSearchParams({
    secret: String(secret || '').replace(/=/g, ''),
    issuer: issuer || 'Primi Math',
    algorithm: 'SHA1',
    digits: String(CODE_DIGITS),
    period: String(TIME_STEP_SECONDS),
  });
  return 'otpauth://totp/' + label + '?' + params.toString();
}

// The 6-digit code for one 30-second counter value.
function codeForCounter(secret, counter) {
  const key = base32Decode(secret);
  if (!key) return null;
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary = ((hmac[offset] & 0x7f) << 24)
    | ((hmac[offset + 1] & 0xff) << 16)
    | ((hmac[offset + 2] & 0xff) << 8)
    | (hmac[offset + 3] & 0xff);
  return String(binary % 10 ** CODE_DIGITS).padStart(CODE_DIGITS, '0');
}

// Verify a 6-digit code, accepting the previous, current and next
// 30-second step so a code typed at the edge of a step still works.
// Constant-time compare against each accepted code.
function verifyCode(secret, code, windowSteps) {
  const given = String(code || '').trim();
  if (!/^\d{6}$/.test(given)) return false;
  const window = windowSteps == null ? 1 : windowSteps;
  const nowStep = Math.floor(Date.now() / 1000 / TIME_STEP_SECONDS);
  const givenBuf = Buffer.from(given, 'utf8');
  for (let delta = -window; delta <= window; delta++) {
    const expected = codeForCounter(secret, nowStep + delta);
    if (!expected) return false;
    if (crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), givenBuf)) return true;
  }
  return false;
}

module.exports = { generateSecret, base32Encode, base32Decode, otpauthUrl, codeForCounter, verifyCode, TIME_STEP_SECONDS, CODE_DIGITS };
