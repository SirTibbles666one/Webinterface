import { describe, it, expect } from 'vitest'
import {
  generateRecoveryKey,
  newRecoverySalt,
  wrapPrivateKeyWithRecovery,
  unwrapRecoveryBundle,
} from '../src/lib/recoveryKey'

const b64 = (buffer) => Buffer.from(new Uint8Array(buffer)).toString('base64')

async function rsaKeyPair() {
  return crypto.subtle.generateKey(
    {
      name: 'RSA-OAEP',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['encrypt', 'decrypt'],
  )
}

describe('recovery key wrapping', () => {
  it('round-trips the private key and prefixes a random nonce', async () => {
    const { text } = await generateRecoveryKey()
    const salt = newRecoverySalt()
    const pair = await rsaKeyPair()
    const pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey)

    const blob = await wrapPrivateKeyWithRecovery(pair.privateKey, text, salt, null)
    expect(atob(blob).slice(0, 4)).toBe('SLR2')

    const opened = await unwrapRecoveryBundle(blob, text, salt)
    expect(b64(await crypto.subtle.exportKey('pkcs8', opened.privateKey))).toBe(b64(pkcs8))
  })

  it('uses a fresh nonce for every wrap under the same key and salt', async () => {
    const { text } = await generateRecoveryKey()
    const salt = newRecoverySalt()
    const pair = await rsaKeyPair()

    const first = await wrapPrivateKeyWithRecovery(pair.privateKey, text, salt, null)
    const second = await wrapPrivateKeyWithRecovery(pair.privateKey, text, salt, null)
    expect(second).not.toBe(first)
  })
})
