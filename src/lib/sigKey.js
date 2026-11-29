// The signing key: generated once, wrapped like the encryption key, published so others
// can verify signatures, and kept out of anything a server can read.
//
// Two halves matter. The public half is published (POST /api/user/sigkey) and its hash is
// witnessed by key transparency, so a recipient can check a signature against a key the
// directory cannot swap. The private half is wrapped with the same password KDF as the
// mailbox key and never leaves the browser: the server has no use for it and no way to
// use it.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { wrapSecretBytes, unwrapSecretBytes } from '@/crypto'
import { toB64, fromB64 } from '@/lib/msgSign'

export const SIG_PUB = 'openneutron.sig_key_public'
export const SIG_WRAPPED = 'openneutron.sig_key_wrapped'
const SESSION_KEY = 'openneutron.sig_private'

/** Generate a fresh ML-DSA-65 keypair. 1952-byte verifying key, 4032-byte secret. */
export function generateSigKeyPair() {
  const seed = crypto.getRandomValues(new Uint8Array(32))
  const { publicKey, secretKey } = ml_dsa65.keygen(seed)
  return { publicKey, secretKey }
}

/** Sign message bytes. Injected everywhere else as `sign` so nothing else imports the library. */
export function signBytes(secretKey, message) {
  return ml_dsa65.sign(message, secretKey)
}

/** Verify. Returns a boolean; callers turn that into a reader state, never a silent pass. */
export function verifyBytes(publicKey, signature, message) {
  try {
    return ml_dsa65.verify(signature, message, publicKey) === true
  } catch {
    return false
  }
}

/**
 * Unwrap the signing key into this session, or create one if the account has none.
 *
 * Creation is silent on purpose: a security feature that needs a separate ceremony is one
 * most people never complete. The key is generated on the device, wrapped with the
 * password that is already in hand, and published — no server involvement in generating it.
 */
/**
 * Read this tab's signing key, but only for the account that put it there.
 *
 * Measured 2026-11-28: the raw ML-DSA-65 secret sat in sessionStorage, unbound and never cleared, so after
 * one person signed out and another signed in in the same tab the second account signed its mail with the
 * first account's key — and anyone with that tab could read the key. A cached key now carries its owner;
 * a mismatch drops it and the wrapped copy is re-unwrapped with the new account's password.
 */
function readSessionKey(session, username = '') {
  const raw = session.getItem(SESSION_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed.k === 'string' && typeof parsed.u === 'string' && 'u' in parsed) {
      if (username && parsed.u !== username) {
        session.removeItem(SESSION_KEY)
        return null
      }
      return fromB64(parsed.k)
    }
  } catch {
    // A bare base64 value is the old, unbound format. Treat it as belonging to nobody.
  }
  session.removeItem(SESSION_KEY)
  return null
}

function writeSessionKey(session, username, secretKey) {
  session.setItem(SESSION_KEY, JSON.stringify({ u: username ?? '', k: toB64(secretKey) }))
}

export async function ensureSigningKey({ password, serverSalt, publish, fetchCurrent, username = '', storage = globalThis.localStorage, session = globalThis.sessionStorage }) {
  const existing = readSessionKey(session, username)
  if (existing) return existing

  const wrapped = storage.getItem(SIG_WRAPPED)
  const publishedKey = storage.getItem(SIG_PUB)
  if (wrapped && publishedKey) {
    const secret = await unwrapSecretBytes(wrapped, password, serverSalt)
    writeSessionKey(session, username, secret)
    // Another browser may have published a different key since this one was stored, which silently leaves this
    // device signing with a key the directory no longer serves: no sender can verify it and the reader refuses
    // the message. Republish ours instead. History keeps the other device's key verifiable, so nothing is lost.
    if (typeof fetchCurrent === 'function') {
      try {
        const current = await fetchCurrent()
        if (current && current !== publishedKey) await publish(publishedKey)
      } catch {
        // Offline: sign as before. The reader has the history fallback, and refusing to sign helps nobody.
      }
    }
    return secret
  }

  const { publicKey, secretKey } = generateSigKeyPair()
  const wrappedSecret = await wrapSecretBytes(secretKey, password, serverSalt)
  await publish(toB64(publicKey))
  storage.setItem(SIG_PUB, toB64(publicKey))
  storage.setItem(SIG_WRAPPED, wrappedSecret)
  writeSessionKey(session, username, secretKey)
  return secretKey
}

/**
 * Make sure the directory serves the key this browser signs with.
 *
 * A device can keep signing with a key another device has replaced. Nothing on this device looks wrong — it
 * holds a valid key and signs correctly — but no recipient can look that key up, so the message is refused as
 * a forgery. Called before sealing, so a send repairs the directory instead of producing unverifiable mail.
 * Returns true when it republished; never throws, because a failed repair must not block a send.
 */
export async function republishIfStale({ publish, fetchCurrent, storage = globalThis.localStorage }) {
  const local = storage.getItem(SIG_PUB)
  if (!local || typeof fetchCurrent !== 'function' || typeof publish !== 'function') return false
  try {
    const current = await fetchCurrent()
    if (!current || current === local) return false
    await publish(local)
    return true
  } catch {
    return false
  }
}

/** The session's signing key, if this tab has unlocked one. */
export function sessionSigningKey(session = globalThis.sessionStorage, username = '') {
  return readSessionKey(session, username)
}

/**
 * Publish the signing key after an unlock, and never let that block the unlock.
 *
 * Called from both unlock paths. A signing key is worth having, but a mailbox that will
 * not open because key generation failed is worse than an unsigned one — so this reports
 * the failure through its return value and swallows nothing else.
 */
export async function publishSigningKeyAfterUnlock({ password, serverSalt, publish, fetchCurrent, storage, session, username = '' }) {
  try {
    await ensureSigningKey({ password, serverSalt, publish, fetchCurrent, storage, session, username })
    return { ok: true }
  } catch (error) {
    return { ok: false, reason: error?.message || 'signing key unavailable' }
  }
}

export function clearSigningKey(session = globalThis.sessionStorage) {
  session.removeItem(SESSION_KEY)
}
