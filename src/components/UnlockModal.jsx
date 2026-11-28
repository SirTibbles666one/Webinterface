import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Lock, Loader2 } from 'lucide-react'
import { Modal, ModalHeader, ModalContent, ModalFooter } from '@/components/ui/Modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { decryptPrivateKey, hashPassword } from '@/crypto'
import api, { userStartNewKey } from '@/api'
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
      // Proof first: the server will not clear a mailbox key without the password being presented.
      await userStartNewKey(await hashPassword(password))
      storage.clear?.()
      keySession.clear?.()
      // A full navigation on purpose: the key material this tab held is being thrown away, so a clean
      // load is the state we want, and the component stays renderable without a router in tests.
      window.location.assign('/login')
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not start a new key — sign in again and try once more.')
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
        // A revoked or expired session cannot fetch the wrapped key at all, and "log in again" is then the
        // accurate instruction. Measured 2026-11-28: after a password reset revoked the sessions, an open tab
        // showed this and looping through sign-in changed nothing — so say which of the two it is.
        setError(haveKey === false && !encrypted
          ? 'This tab is signed out — sign in again to unlock.'
          : 'This session cannot be unlocked — please log in again.')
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
      // The password may be perfectly good: a reset changes the password the mailbox key is wrapped with, so
      // the wrap cannot open even though sign-in accepts the credential. Ask the server which it is — that
      // single question is the difference between "typo" and "go and fetch your recovery key".
      let serverAccepts = false
      try {
        const presented = await hashPassword(password)
        await api.post('/auth/login', { username: storage.getUsername(), password: presented })
        serverAccepts = true
      } catch {
        serverAccepts = false
      }
      if (serverAccepts) {
        setKeyProblem(true)
        setError('That password is correct, but this mailbox\'s key was wrapped with a different one — a reset '
          + 'changes it. Restore the key with your recovery key to read mail you already have.')
      } else {
        setError('That password did not unlock the mailbox')
      }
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
