// Note lock: a drawn pattern over 8 dots, per device, plus fingerprint / face / Windows Hello where the
// device has it (WebAuthn). This is a privacy lock for whoever picks up the phone or PC:
// locked notes are hidden in the app until unlocked. The text itself stays plain in the
// private GitHub repo (so Claude can still read and sort it); it is not encrypted.

import { db } from './db.js';

const enc = (s) => new TextEncoder().encode(s);
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));

// The pattern is never stored, only a slow salted hash of it (PBKDF2), so it can't be read back.
// A pattern is written as the dot numbers in drawing order, e.g. "0-3-5-7".
async function hashPin(pin, saltHex) {
  const key = await crypto.subtle.importKey('raw', enc(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: unhex(saltHex), iterations: 150000, hash: 'SHA-256' }, key, 256);
  return hex(bits);
}

export const lock = {
  unlocked: false,
  hiddenAt: 0,

  async hasPin() { return !!(await db.meta.get('lockPattern')); },

  async setPin(pin) {
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    await db.meta.set('lockPattern', { salt, hash: await hashPin(pin, salt) });
    this.unlocked = true;
  },

  async checkPin(pin) {
    const p = await db.meta.get('lockPattern');
    const ok = !!p && (await hashPin(pin, p.salt)) === p.hash;
    if (ok) this.unlocked = true;
    return ok;
  },

  async clearPin() { await db.meta.set('lockPattern', null); await db.meta.set('lockBio', null); },

  // ---- fingerprint / face / Windows Hello ----
  bioSupported() { return !!(window.PublicKeyCredential && navigator.credentials && window.isSecureContext); },
  async bioAvailable() {
    if (!this.bioSupported()) return false;
    try { return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch { return false; }
  },
  async hasBio() { return !!(await db.meta.get('lockBio')); },

  async enableBio() {
    const cred = await navigator.credentials.create({ publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { name: 'Notes', id: location.hostname },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'notes-lock', displayName: 'Notes lock' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
      timeout: 60000,
    } });
    await db.meta.set('lockBio', hex(cred.rawId));
  },
  async disableBio() { await db.meta.set('lockBio', null); },

  // Asks the device to check your fingerprint/face. The device only answers after it has
  // verified you, so a successful answer is enough to unlock here.
  async unlockWithBio() {
    const id = await db.meta.get('lockBio');
    if (!id) return false;
    try {
      await navigator.credentials.get({ publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: 'public-key', id: unhex(id) }],
        userVerification: 'required', timeout: 60000,
      } });
      this.unlocked = true;
      return true;
    } catch { return false; }
  },

  relock() { this.unlocked = false; },
};
