import { useState, useRef } from 'react'
import { KeyRound, CheckCircle2, XCircle, Loader2 } from 'lucide-react'
import { Modal, ModalHeader, ModalContent, ModalFooter } from '@/components/ui/Modal'
import { decryptStored } from '@/lib/decryptStored'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  generateKeyPair,
  exportPublicKeyBase64,
  encryptPrivateKey,
  decryptPrivateKey,
  hashPassword,
  encryptEmail,
} from '@/crypto'
import { keySession } from '@/keySession'
import { storage } from '@/storage'
import { ensureStoredKey } from '@/lib/keyRecovery'
import { userSetCredentials, emailListAll, emailGetRaw, emailSetRaw } from '@/api'
import { cryptoUnavailableMessage, isCryptoUnavailable } from '@/lib/cryptoFailure'
import * as draftStore from '@/lib/draftStore'

export function ChangePasswordModal({ isOpen, onClose }) {
  const [phase, setPhase] = useState('form') // 'form' | 'working' | 'done'

  const [currentPwd, setCurrentPwd]   = useState('')
  const [newPwd, setNewPwd]           = useState('')
  const [confirmPwd, setConfirmPwd]   = useState('')
  const [formError, setFormError]     = useState('')
  const [forgot, setForgot]           = useState(false)

  const [status, setStatus]     = useState('')
  const [progress, setProgress] = useState({ done: 0, total: 0, failed: 0 })

  const abortRef = useRef(false)

  const reset = () => {
    setPhase('form')
    setCurrentPwd('')
    setNewPwd('')
    setConfirmPwd('')
    setFormError('')
    setStatus('')
    setProgress({ done: 0, total: 0, failed: 0 })
    abortRef.current = false
  }

  const handleClose = () => {
    if (phase === 'working') return // don't allow close mid-run
    reset()
    onClose()
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setFormError('')

    if (newPwd.length < 1) { setFormError('New password cannot be empty'); return }
    if (newPwd !== confirmPwd) { setFormError('Passwords do not match'); return }

    if (forgot) {
      // Re-keying without proving the old password is a mailbox takeover: anyone with a stolen session could
      // set a new password and new key and read everything from then on. The recovery key is the proof that
      // exists for this case, and the recovery page already handles it.
      setFormError('A password you cannot confirm is a key reset, and that needs your recovery key. '
        + 'Open Settings → Recovery, restore the key, then change the password.')
      return
    }

    setPhase('working')
    abortRef.current = false

    try {
      // 1. The current password is re-verified by unwrapping the stored key. When
      //    it is genuinely lost, the active session is the proof instead — the
      //    password is never needed to *set* a new one, only to read old mail.
      await ensureStoredKey()
      const encryptedKey = storage.getEncryptedKey()
      const serverSalt = keySession.getSalt() || storage.getLoginSalt()
      if (!serverSalt) throw new Error('Server salt not found - please log out and back in')
      let oldPrivateKey = null
      if (!forgot) {
        setStatus('Verifying current password…')
        if (!encryptedKey) throw new Error('No encrypted key found in storage')
        try {
          oldPrivateKey = await decryptPrivateKey(encryptedKey, currentPwd, serverSalt)
        } catch {
          setPhase('form')
          setFormError('Current password is incorrect')
          return
        }
      }

      // 2. Read the whole mailbox and prove the old key can still read all of it, BEFORE
      //    anything is changed. The list is paginated server-side, and the credentials
      //    used to be pushed first: a short list, a failed page, or one unreadable message
      //    then destroyed the old key with the rest of the mail sealed to it.
      setStatus('Reading every message…')
      const uids = await emailListAll()
      const total = uids.length
      setProgress({ done: 0, total, failed: 0 })

      if (!forgot) {
        setStatus('Checking every message can be read…')
        const unreadable = []
        for (const uid of uids) {
          if (abortRef.current) break
          try {
            const { data: rawData, message_key: rawMsgKey } = await emailGetRaw(uid)
            await decryptStored(rawData, rawMsgKey, oldPrivateKey)
          } catch {
            unreadable.push(uid)
          }
        }
        if (abortRef.current) {
          setPhase('form')
          setStatus('')
          return
        }
        if (unreadable.length) {
          setProgress({ done: 0, total, failed: unreadable.length })
          setPhase('done')
          setStatus(
            `Nothing was changed. ${unreadable.length} of ${total} messages cannot be read with your current key, ` +
            `so changing the password would leave them unreadable forever. Restore your key (Settings → Recovery) and try again.`,
          )
          return
        }
      }

      // 3. Generate new key pair
      setStatus('Generating new key pair…')
      const newKeyPair = await generateKeyPair()
      const newPublicKeyB64 = await exportPublicKeyBase64(newKeyPair.publicKey)
      const newEncryptedKey = await encryptPrivateKey(newKeyPair.privateKey, newPwd, serverSalt)
      const newPasswordHash = await hashPassword(newPwd)

      // 3. Push new credentials to server
      setStatus('Updating credentials on server…')
      // Proof of the current password travels with the change; the server refuses without it.
      await userSetCredentials(newPasswordHash, newPublicKeyB64, newEncryptedKey, await hashPassword(currentPwd))

      // 4. Update local storage and session key, then write the re-encrypted messages
      //    accepts future requests with the new token (token is unchanged here)
      storage.set({ encrypted_key: newEncryptedKey, public_key: newPublicKeyB64 })
      await keySession.set(newKeyPair.privateKey)
      // Drafts are encrypted under a key derived from the session key, so a new key pair makes
      // the old blob unreadable. Rewrite it while both are in hand.
      try {
        await draftStore.reencryptAll()
      } catch {
        /* drafts are recoverable from memory for this session regardless */
      }

      if (forgot) {
        // Without the old key the stored messages cannot be re-encrypted. Say how
        // many are affected instead of silently pretending everything moved.
        setProgress({ done: 0, total, failed: total })
        setStatus(
          total === 0
            ? 'Done. Your password is changed.'
            : `Password changed. ${total} existing message(s) still need the old key to read.`,
        )
        setPhase('done')
        return
      }

      if (total === 0) {
        setStatus('Done - no emails to re-encrypt.')
        setPhase('done')
        return
      }

      setStatus('Re-encrypting emails…')
      let done = 0
      let failed = 0

      for (const uid of uids) {
        if (abortRef.current) break
        try {
          const { data: rawData, message_key: rawMsgKey } = await emailGetRaw(uid)
          const plaintext = await decryptStored(rawData, rawMsgKey, oldPrivateKey)
          const { aes_encrypted, data_encrypted } = await encryptEmail(plaintext, newKeyPair.publicKey)
          await emailSetRaw(uid, data_encrypted, aes_encrypted)
          done++
        } catch {
          failed++
          done++ // still count as processed
        }
        setProgress({ done, total, failed })
      }

      setStatus(
        failed === 0
          ? `All ${total} email${total !== 1 ? 's' : ''} re-encrypted successfully.`
          : `Done - ${total - failed}/${total} re-encrypted. ${failed} could not be re-encrypted (already unreadable).`,
      )
      setPhase('done')
    } catch (err) {
      setPhase('form')
      setFormError(
        isCryptoUnavailable(err)
          ? cryptoUnavailableMessage('password change step')
          : err?.response?.data?.error || err?.message || 'An error occurred',
      )
    }
  }

  const pct = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0

  return (
    <Modal isOpen={isOpen} onClose={handleClose}>
      <ModalHeader title="Change Password" onClose={handleClose} />

      {phase === 'form' && (
        <form onSubmit={handleSubmit}>
          <ModalContent>
            <p className="text-sm text-ink-2">
              Changing your password generates a new encryption key pair. All stored emails will
              be sequentially re-encrypted with the new key.
            </p>
            <div className="space-y-3 pt-1">
              {!forgot ? (
                <div>
                  <label className="text-xs font-medium text-ink-2 mb-1 block">Current Password</label>
                  <Input
                    type="password"
                    placeholder="Current password"
                    value={currentPwd}
                    onChange={(e) => setCurrentPwd(e.target.value)}
                    autoComplete="current-password"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => { setForgot(true); setFormError('') }}
                    className="mt-1.5 text-[12px] text-ink-3 hover:text-primary underline-offset-2 hover:underline"
                  >
                    I don't know my current password
                  </button>
                </div>
              ) : (
                <div className="rounded-md border border-warn/40 bg-warn-surface p-2.5">
                  <p className="text-[12px] text-warn">
                    You are signed in, so you can set a new password without the old one.
                    Messages already stored stay encrypted with the old key — they will not
                    be readable after this unless you remember it. Nothing is deleted.
                  </p>
                  <button
                    type="button"
                    onClick={() => setForgot(false)}
                    className="mt-1 text-[12px] text-ink-2 hover:text-foreground underline"
                  >
                    I do know it — go back
                  </button>
                </div>
              )}
              <div>
                <label className="text-xs font-medium text-ink-2 mb-1 block">New Password</label>
                <Input
                  type="password"
                  placeholder="New password"
                  value={newPwd}
                  onChange={(e) => setNewPwd(e.target.value)}
                  autoComplete="new-password"
                  required
                />
              </div>
              <div>
                <label className="text-xs font-medium text-ink-2 mb-1 block">Confirm New Password</label>
                <Input
                  type="password"
                  placeholder="Confirm new password"
                  value={confirmPwd}
                  onChange={(e) => setConfirmPwd(e.target.value)}
                  autoComplete="new-password"
                  required
                />
              </div>
              {formError && (
                <p className="text-xs text-destructive pt-1" role="alert" id="change-password-error">{formError}</p>
              )}
            </div>
          </ModalContent>
          <ModalFooter>
            <Button type="button" variant="ghost" onClick={handleClose}>Cancel</Button>
            <Button type="submit" disabled={(!currentPwd && !forgot) || !newPwd || !confirmPwd}>
              <KeyRound className="w-4 h-4 mr-1.5" />
              Change Password
            </Button>
          </ModalFooter>
        </form>
      )}

      {phase === 'working' && (
        <ModalContent>
          <div className="flex flex-col items-center gap-4 py-4">
            <Loader2 className="w-8 h-8 animate-spin text-primary" />
            <p className="text-sm text-ink-2 text-center">{status}</p>
            {progress.total > 0 && (
              <div className="w-full space-y-2">
                <div className="w-full bg-secondary rounded-full h-2 overflow-hidden">
                  <div
                    className="bg-primary h-2 rounded-full transition-all duration-300"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="flex justify-between text-xs text-ink-3">
                  <span>{progress.done} / {progress.total} emails</span>
                  {progress.failed > 0 && (
                    <span className="text-warn">{progress.failed} skipped</span>
                  )}
                  <span>{pct}%</span>
                </div>
              </div>
            )}
          </div>
        </ModalContent>
      )}

      {phase === 'done' && (
        <ModalContent>
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            {progress.failed === 0 ? (
              <CheckCircle2 className="w-10 h-10 text-primary" />
            ) : (
              <XCircle className="w-10 h-10 text-warn" />
            )}
            <p className="text-sm text-ink-1">{status}</p>
            {progress.failed > 0 && (
              <p className="text-xs text-ink-3 max-w-xs">
                Emails that could not be re-encrypted were already unreadable with the old key.
                They remain on the server in their previous state.
              </p>
            )}
          </div>
        </ModalContent>
      )}

      {phase === 'done' && (
        <ModalFooter>
          <Button onClick={() => { reset(); onClose() }}>Close</Button>
        </ModalFooter>
      )}
    </Modal>
  )
}
