import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Lock, Loader2 } from 'lucide-react'
import { Modal, ModalHeader, ModalContent, ModalFooter } from '@/components/ui/Modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { decryptPrivateKey, hashPassword, generateKeyPair, exportPublicKeyBase64, encryptPrivateKey } from '@/crypto'
import { userSetCredentials } from '@/api'
import { keySession } from '@/keySession'
import { storage } from '@/storage'
import { ensureStoredKey } from '@/lib/keyRecovery'
import { loadPostQuantumKey } from '@/lib/pqSetup'

/**
 * Shown when the tab was reloaded (or reopened) and the private key is no longer
 * in the session. The key is deliberately never persisted in a recoverable form,
 * so the password is needed again — this is the prompt that makes that a small
 * step instead of a full logout.
 */
export function UnlockModal({ isOpen, onUnlocked, onDismiss = null }) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [keyProblem, setKeyProblem] = useState(false)

  const startNewKey = async () => {
    setBusy(true)
    setError('')
    try {
      const salt = keySession.getSalt() || storage.getLoginSalt()
      if (!salt) throw new Error('no salt in this tab — sign in again first')
      // Make the key here, wrap it with the password already typed, and send it in one call. The earlier
      // version reset the account and bounced through sign-in, which could not work: the server's "needs a
      // fresh setup" test is a missing password hash, not a missing key, so the account came back to this same
      // dialog. Measured 2026-11-28: three presses, three sign-ins, no setup screen.
      const pair = await generateKeyPair()
      const publicKeyB64 = await exportPublicKeyBase64(pair.publicKey)
      const wrapped = await encryptPrivateKey(pair.privateKey, password, salt)
      const proof = await hashPassword(password)
      await userSetCredentials(undefined, publicKeyB64, wrapped, proof)
      storage.set?.({ encrypted_key: wrapped, public_key: publicKeyB64 })
      await keySession.set(pair.privateKey)
      await loadPostQuantumKey(password, salt)
      setPassword('')
      onUnlocked()
    } catch (err) {
      const message = err?.response?.data?.error
      setError(message || 'Could not create a new key — check the password and try once more.')
    } finally {
      setBusy(false)
    }
  }

  const unlock = async () => {
    setError('')
    setKeyProblem(false)
    setBusy(true)
    try {
      const haveKey = await ensureStoredKey()
      const encrypted = storage.getEncryptedKey()
      const salt = keySession.getSalt() || storage.getLoginSalt()
      if (!encrypted || !salt) {
        // A reset can leave this tab without a wrapped key to open at all. Saying "log in again" was a loop
        // (measured 2026-11-28, an account spent an evening in it): signing in again lands on this same
        // dialog. Both real ways forward are offered instead, and they work whether or not the key is here.
        setKeyProblem(true)
        setError(haveKey === false
          ? 'Signed out — sign in again, then choose one of the options below if the mailbox stays shut.'
          : 'This tab has no mailbox key to open. If you have just changed or reset your password, that is why.')
        return
      }
      const key = await decryptPrivateKey(encrypted, password, salt)
      await keySession.set(key)
      // The other half of the hybrid envelope. Sign-in loads it; unlocking did not — so on a
      // post-quantum account every message sealed since PQ was switched on failed with
      // `pq_key_missing`, and the list read "(encrypted)" while the mailbox was unlocked.
      // Silent by design: an account without one is normal, and a failure here must not
      // block a mailbox that is otherwise open.
      await loadPostQuantumKey(password, salt)
      setPassword('')
      onUnlocked()
    } catch {
      // Deliberately no server check here: posting the password to /auth/login on every failed attempt spends
      // the account's ten-failure budget, so a few typos would lock someone out of the mailbox they are trying
      // to open. The two options below are correct in both cases — a wrong password simply fails them too.
      setKeyProblem(true)
      setError('That password did not open the mailbox key on this device. If you have just reset your '
        + 'password, this is expected: a reset changes the password the key is wrapped with.')
    } finally {
      setBusy(false)
    }
  }

  return (
    // The gate used to render a close control wired to nothing: a false affordance
    // exactly where a phone user has no password to hand. "Not now" is real, and the
    // shell keeps a way back in.
    <Modal isOpen={isOpen} onClose={onDismiss || (() => {})} dismissible={!!onDismiss}>
      <ModalHeader title="Unlock mailbox" onClose={onDismiss || (() => {})} dismissible={!!onDismiss} />
      <ModalContent>
        <p className="text-sm text-foreground/70">
          Your messages are decrypted in this browser only. After closing or reloading
          the tab, enter your password once to unlock them again.
        </p>
        <Input
          type="password"
          aria-label="Password"
          className="max-sm:min-h-[44px]"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && password) unlock()
          }}
          placeholder="Password"
          autoComplete="current-password"
          autoFocus
        />
        {error && <p className="text-xs text-destructive">{error}</p>}
        {keyProblem && (
          <div className="space-y-2">
            <p className="text-xs">
              <Link className="underline" to="/recover">Restore your mailbox key with your recovery key</Link>
            </p>
            <p className="text-xs text-ink-3">
              No recovery key? Starting a new mailbox key gets you in, but mail from before will not open.
            </p>
            <Button size="sm" variant="ghost" onClick={startNewKey} disabled={busy || !password} className="max-sm:min-h-[44px]">
              Start a new mailbox key
            </Button>
          </div>
        )}
      </ModalContent>
      <ModalFooter>
        {onDismiss && (
          <Button variant="ghost" onClick={onDismiss} disabled={busy} className="max-sm:min-h-[44px]">
            Not now
          </Button>
        )}
        <Button size="sm" onClick={unlock} disabled={busy || !password} className="max-sm:min-h-[44px]">
          {busy ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Lock className="w-3.5 h-3.5 mr-1.5" />}
          Unlock
        </Button>
      </ModalFooter>
    </Modal>
  )
}
