import { useState, useCallback, useEffect, useMemo, useRef, Suspense, lazy } from 'react'
import { useNavigate } from 'react-router-dom'
import { Inbox, PenLine, X } from 'lucide-react'
import Sidebar from '@/components/Sidebar'
import { OfflineBanner } from '@/components/OfflineBanner'
import { hashPassword } from '@/crypto'
import EmailList from '@/components/EmailList'
import ScheduledPanel from '@/components/ScheduledPanel'
import EmailView from '@/components/EmailView'
import { ConfirmModal, PasswordConfirmModal, InputModal } from '@/components/ui/Modal'
import { SenderRulesModal } from '@/components/SenderRulesModal'
import { toast } from '@/lib/toast'
import { groupEmail } from '@/lib/groupEmail'
import { TopBar } from '@/components/TopBar'
import SetupStrip from '@/components/SetupStrip'
import { fetchPostQuantumStatus } from '@/lib/pqSetup'
import { hasIdentity } from '@/lib/pgpRing'
import { UnlockModal } from '@/components/UnlockModal'
import { EmailToolbar } from '@/components/EmailToolbar'
import { ThreadView } from '@/components/ThreadView'
import * as draftStore from '@/lib/draftStore'
import { formatClock } from '@/lib/appearance'
import { htmlToText } from '@/lib/text'
import { loadProfile } from '@/lib/profile'
import { useEmailFetch } from '@/hooks/useEmailFetch'
import { listMailboxes } from '@/api'
import { useSentEmails } from '@/hooks/useSentEmails'
import { useTrash } from '@/hooks/useTrash'
import { listShortcut, neighbourAfterRemoval, stepThrough } from '@/lib/mailNav'
import { useEmailActions } from '@/hooks/useEmailActions'
import { useGroupActions } from '@/hooks/useGroupActions'
import { useSnoozed, snoozeLabel, snoozePresets } from '@/hooks/useSnoozed'
import { listJunk } from '@/api'
import { keySession } from '@/keySession'
import { mergeServerFlags } from '@/lib/mailboxState'
import { storage } from '@/storage'
import { buildQuotedHtml } from '@/emailParser'
import api, { userRecoveryKeyStatus } from '@/api'
import useSearchShortcut from '@/hooks/useSearchShortcut'

// The editor (Tiptap) and the sending code load when a message is first written.
const ComposeWindow = lazy(() => import('@/components/ComposeWindow'))

const AuthorizedLayout = () => {
  const [selectedUid, setSelectedUid] = useState(null)
  const [navOpen, setNavOpen] = useState(false)
  const [selectedFolder, setSelectedFolder] = useState('inbox')
  useSearchShortcut()
  // Inline reading is a phone shape: the desktop keeps its two panes.
  const [isPhone, setIsPhone] = useState(() => (
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 767px)').matches : false
  ))
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)')
    const onChange = () => setIsPhone(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  // Two panes need room for a sidebar, a list and a readable column. Below this the reader
  // takes the whole screen instead of squeezing into a strip: at 768px it was 112px wide
  // with a 64px body — present, but not readable.
  const [wideForPane, setWideForPane] = useState(() => (
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1200px)').matches : true
  ))
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1200px)')
    const onChange = () => setWideForPane(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  // Times are formatted at render from the reader's clock preference, so a change made in
  // Settings has to re-render the rows that are already on screen.
  const [, bumpAppearance] = useState(0)
  useEffect(() => {
    const onChange = () => bumpAppearance((n) => n + 1)
    window.addEventListener('sloth:appearance', onChange)
    return () => window.removeEventListener('sloth:appearance', onChange)
  }, [])

  // A conversation opened as its own screen, rather than expanded in the list.
  const [openThread, setOpenThread] = useState(null)
  const [searchQuery, setSearchQuery] = useState('')
  // Search used to read only the page that had been paged in, so a query for older
  // mail came back empty and looked broken. A query now pages the rest in.
  const [searchLoadingMore, setSearchLoadingMore] = useState(false)
  const searchExpandRef = useRef(false)
  const uidsRef = useRef([])
  const [filterMode, setFilterMode] = useState('all')
  const [emailMeta, setEmailMeta] = useState(() => storage.getEmailMeta())
  const [groups, setGroups] = useState([])
  const [checkedUids, setCheckedUids] = useState(new Set())
  const [modalState, setModalState] = useState({ type: null })
  const [composeOpen, setComposeOpen] = useState(false)
  const [replyData, setReplyData] = useState(null)
  const [composeDraftId, setComposeDraftId] = useState(null)
  // Set when the composer was opened from a held message, so sending it edits that
  // message instead of queueing a second one.
  const [composeReplaceId, setComposeReplaceId] = useState(null)
  // Bumped whenever a held message changes, so the panel does not wait a minute
  // to show the edit the sender just made.
  const [scheduledVersion, setScheduledVersion] = useState(0)
  const [drafts, setDrafts] = useState(() => draftStore.drafts())
  const navigate = useNavigate()
  const [userEmail, setUserEmail] = useState('')
  const [isAdmin, setIsAdmin] = useState(() => storage.getIsAdmin())
  const [setupDismissed, setSetupDismissed] = useState(false)
  // null = unknown (not fetched yet), false = no recovery key on file.
  const [recoveryKeySet, setRecoveryKeySet] = useState(null)

  useEffect(() => {
    let cancelled = false
    userRecoveryKeyStatus()
      .then((data) => { if (!cancelled) setRecoveryKeySet(!!data.set) })
      .catch(() => { if (!cancelled) setRecoveryKeySet(null) })

  return () => { cancelled = true }
  }, [])
  const [hasOwnKey, setHasOwnKey] = useState(true)
  // null = not known yet. An unanswered request must not be drawn as a gap.
  const [pqEnabled, setPqEnabled] = useState(null)

  // Every incomplete security step, gathered so one strip can carry them all.
  const setupGaps = []
  if (recoveryKeySet === false) {
    setupGaps.push({
      id: 'recovery',
      label: 'Recovery key',
      href: '/settings#recovery',
      note: 'Without one, a forgotten password means your encrypted mail cannot be read again — the reset link cannot open it either.',
    })
  }
  if (!hasOwnKey) {
    setupGaps.push({
      id: 'openpgp',
      label: 'OpenPGP key',
      note: 'Mail between mailboxes here is already encrypted with your account key. An OpenPGP key is what lets you exchange encrypted mail with people on other providers.',
      href: '/settings#keys',
    })
  }
  if (pqEnabled === false) {
    setupGaps.push({
      id: 'post-quantum',
      label: 'Post-quantum protection',
      note: 'Mail is sealed with RSA alone, and RSA is the part a quantum computer breaks. Turning it on adds a quantum-resistant half to every new message.',
      href: '/settings#post-quantum',
    })
  }
  const dismissSetup = () => setSetupDismissed(true)
  const [needsUnlock, setNeedsUnlock] = useState(false)
  const [counts, setCounts] = useState(null)
  // Locked mail stays readable as a list; only the bodies need the key. Dismissing the
  // prompt must not strand the account, so it is a state with a way back.
  const [unlockDismissed, setUnlockDismissed] = useState(false)
  const [serverStatus, setServerStatus] = useState('checking')

  // A mailbox is a named set of the account's own addresses. Selecting one filters the read; "All mail" sends no filter,
  // because the server treats a missing filter as every message. The choice lives in the URL so a phone tab reloaded an
  // hour later comes back to the same mailbox.
  const [mailboxes, setMailboxes] = useState([])
  const [selectedMailbox, setSelectedMailbox] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('mailbox') ?? ''
    } catch {
      return ''
    }
  })
  const mailboxAddresses = mailboxes.find((m) => m.name === selectedMailbox)?.addresses ?? null
  useEffect(() => {
    let alive = true
    listMailboxes()
      .then((data) => {
        if (alive) setMailboxes(Array.isArray(data?.mailboxes) ? data.mailboxes : [])
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])
  const chooseMailbox = useCallback((name) => {
    setSelectedMailbox(name ?? '')
    try {
      const url = new URL(window.location.href)
      if (name) url.searchParams.set('mailbox', name)
      else url.searchParams.delete('mailbox')
      window.history.replaceState({}, '', url)
    } catch {
      /* a browser that refuses the history call still gets the filtered list */
    }
  }, [])

  const { uids, setUids, previews, setPreviews, loading, hasMore, error: listError, fetchEmails, loadMore, fetchPreviewsFor, reload, checkNew } = useEmailFetch(mailboxAddresses)
  const { sentUids, setSentUids, fetchSentUids, fetchSentPreviews } = useSentEmails(setPreviews)
  // After a restore (Undo, or from Trash) the folders are read again: the server knows where
  // each message goes back to, in its order.
  const reloadFolders = useCallback(async () => {
    await fetchEmails(0)
    const sent = await fetchSentUids()
    if (sent.length) await fetchSentPreviews(sent)
  }, [fetchEmails, fetchSentUids, fetchSentPreviews])
  const trash = useTrash({ fetchPreviewsFor, fetchSentPreviews, setPreviews, onRestored: reloadFolders })
  const snoozed = useSnoozed({ fetchPreviewsFor })
  // Junk is server-side: this is only the list of what the filter or its owner convicted.
  const [junkUids, setJunkUids] = useState([])
  const fetchJunk = useCallback(async () => {
    try {
      const list = await listJunk()
      setJunkUids(list)
      if (list.length) await fetchPreviewsFor(list).catch(() => {})
    } catch {
      setJunkUids([])
    }
  }, [fetchPreviewsFor])
  const { markRead, markUnread, toggleStar, deleteEmail, deleteMany, undoLast, moveToGroup, removeFromGroup, forget } = useEmailActions({
    emailMeta, setEmailMeta, setUids, setPreviews, setSelectedUid, setGroups, groups, setSentUids,
    onTrashed: trash.addTrashed,
    onRestored: async (back) => {
      if (back.length) trash.fetchTrash()
      await reloadFolders()
    },
  })
  const { createGroup, renameGroup, deleteGroup, setSenderRules } = useGroupActions({ setGroups, setSelectedFolder, setModalState })

  useEffect(() => {
    let alive = true
    fetchPostQuantumStatus()
      .then((s) => { if (alive && !s?.unavailable) setPqEnabled(!!s?.enabled) })
      .catch(() => { /* unknown stays unknown; no gap is invented */ })
    return () => { alive = false }
  }, [])

  const checkServer = useCallback(async () => {
    // Signed out, or never signed in: there is nothing to ask the server, and a 30 s loop of 401s
    // is how a session that was ended keeps being replayed in the logs and on the wire.
    if (!storage.getToken()) return
    try {
      const token = storage.getToken()
      const res = await api.get('/user/me', { headers: { Authorization: `Bearer ${token}` } })
      const user = res.data
      if (user) {
        setUserEmail(user.email ?? user.username ?? '')
        const admin = user.is_admin ?? false
        setIsAdmin(admin)
        storage.set({ is_admin: admin })
      }
      setServerStatus('ok')
    } catch {
      // A 401 is handled once, centrally, by the api client's interceptor: it verifies the token
      // with the server, clears the session and sends the reader to sign in. Retrying here would
      // be a second mechanism doing the same job with a different opinion.
      setServerStatus('unreachable')
    }
  }, [])

  const fetchGroups = useCallback(async () => {
    try {
      const token = storage.getToken()
      const res = await api.get('/group/list', { headers: { Authorization: `Bearer ${token}` } })
      setGroups(res.data.groups ?? [])
    } catch {
      // A folder list that cannot be read leaves the sidebar as it was; the inbox still loads.
    }
  }, [])

  // Refresh reads the folder on screen. It used to read the inbox whatever was showing, so
  // Refresh in Sent or Trash spun and changed nothing there.
  const [refreshing, setRefreshing] = useState(false)
  const handleRefresh = useCallback(async () => {
    setRefreshing(true)
    try {
      if (selectedFolder === 'sent') {
        const sent = await fetchSentUids()
        if (sent.length) await fetchSentPreviews(sent)
      } else if (selectedFolder === 'trash') {
        await trash.fetchTrash()
      } else if (selectedFolder === 'snoozed') {
        await snoozed.fetchSnoozed()
      } else if (selectedFolder === 'junk') {
        await fetchJunk()
      } else {
        await reload()
        if (selectedFolder !== 'inbox' && selectedFolder !== 'starred' && selectedFolder !== 'drafts') await fetchGroups()
      }
    } finally {
      setRefreshing(false)
    }
  }, [selectedFolder, fetchSentUids, fetchSentPreviews, trash, snoozed, reload, fetchGroups])

  // New mail arrives without a tap: once a minute while the app is on screen, and at once when
  // it comes back (a phone switching back to the tab, a laptop waking). Hidden tabs do not poll.
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'visible' && navigator.onLine !== false) checkNew()
    }
    const timer = setInterval(check, 60_000)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('online', check)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('online', check)
    }
  }, [checkNew])

  useEffect(() => {
    checkServer()
    fetchEmails(0)
    fetchGroups()
    // The private key lives only in the session; a reload drops it, and without
    // it every message renders as undecryptable. Ask once, up front.
    keySession.get().then((k) => { if (!k) setNeedsUnlock(true) })

    // Adopt the server's read/starred state so this browser agrees with every
    // other one. Until this lands, meta is treated as a cache, not the truth.
    api.post('/email/flags', {}, { headers: { Authorization: `Bearer ${storage.getToken()}` } })
      .then((res) => {
        const flags = res.data?.flags ?? []
        // Badges for the folders and views, computed by the server from the same rule the list uses.
        setCounts(res.data?.counts ?? null)
        if (!flags.length) return
        setEmailMeta((prev) => {
          const merged = mergeServerFlags(prev, flags)
          storage.saveEmailMeta(merged)
          return merged
        })
      })
      .catch(() => {})
    const serverPollId = setInterval(() => checkServer(), 30000)
    return () => {
      clearInterval(serverPollId)
    }
  }, [])

  // Drafts are encrypted at rest, so they arrive after the first render.
  useEffect(() => {
    let alive = true
    draftStore.loadDrafts().then((loaded) => {
      if (alive) setDrafts(loaded)
    })
    return () => { alive = false }
  }, [])

  useEffect(() => {
    try {
      setHasOwnKey(hasIdentity())
    } catch {
      setHasOwnKey(true)
    }
  }, [])

  const visibleUids = (() => {
    if (selectedFolder === 'inbox') return uids
    if (selectedFolder === 'starred') return uids.filter((uid) => emailMeta[uid]?.starred)
    if (selectedFolder === 'sent') return sentUids
    if (selectedFolder === 'drafts') return drafts.map((d) => d.id)
    if (selectedFolder === 'trash') return trash.items.map((item) => item.uid)
    if (selectedFolder === 'snoozed') return snoozed.items.map((item) => item.uid)
    if (selectedFolder === 'junk') return junkUids
    const group = groups.find((g) => g.uid === selectedFolder)
    if (group) return group.email_uids.filter((uid) => uids.includes(uid) || sentUids.includes(uid))
    return uids
  })()

  // ── Senders ────────────────────────────────────────────────────────────────
  const senderOf = (uid) => (previews[uid]?.from?.email || '').toLowerCase()
  /** The messages in the folder on screen from one sender (what is loaded here). */
  const uidsFromSender = (address) => visibleUids.filter((uid) => senderOf(uid) === address)

  /**
   * A rule only files mail that arrives after it; the messages from those senders already here
   * are filed now, so the group is right the moment the rule is saved.
   */
  const fileExisting = async (group, addresses) => {
    const wanted = new Set(addresses)
    const have = new Set((group.email_uids ?? []).map(String))
    const list = uids.filter((uid) => wanted.has(senderOf(uid)) && !have.has(String(uid)))
    const filed = []
    for (const uid of list) {
      try {
        await groupEmail('add', group.uid, uid)
        filed.push(String(uid))
      } catch {
        // silent: counted below; the rule itself is saved and will file what arrives next.
      }
    }
    if (filed.length) {
      setGroups((prev) => prev.map((g) => (g.uid === group.uid ? { ...g, email_uids: [...new Set([...(g.email_uids ?? []).map(String), ...filed])] } : g)))
    }
    return { filed: filed.length, missed: list.length - filed.length }
  }

  const fileSender = async (address, groupUid) => {
    const group = groups.find((g) => g.uid === groupUid)
    if (!group) return
    const updated = await setSenderRules(groupUid, [...(group.filter_addresses ?? []), address])
    if (!updated) return
    const { filed, missed } = await fileExisting({ ...group, ...updated }, [address])
    toast(`Mail from ${address} now goes to ${group.title} as it arrives.${filed ? ` ${filed} already here filed too.` : ''}${missed ? ` ${missed} could not be filed.` : ''}`)
  }

  const saveSenderRules = async (addresses, subjects = []) => {
    const group = groups.find((g) => g.uid === modalState.groupUid)
    setModalState({ type: null })
    if (!group) return
    const before = new Set(group.filter_addresses ?? [])
    const updated = await setSenderRules(group.uid, addresses, subjects)
    if (!updated) return
    const added = (updated.filter_addresses ?? []).filter((address) => !before.has(address))
    const { filed } = added.length ? await fileExisting({ ...group, ...updated }, added) : { filed: 0 }
    const subjectCount = updated.filter_subjects?.length ?? 0
    const addressCount = updated.filter_addresses?.length ?? 0
    const total = addressCount + subjectCount
    toast(
      `${group.title}: ${total ? `${total} rule${total === 1 ? '' : 's'} saved` : 'rules removed'}.` +
        `${filed ? ` ${filed} message${filed === 1 ? '' : 's'} already here filed.` : ''}` +
        `${subjectCount ? ' Subject rules apply to new mail only.' : ''}`,
    )
  }

  const draftPreviews = useMemo(() => {
    const map = {}
    for (const d of drafts) {
      map[d.id] = {
        subject:  d.subject || '(no subject)',
        from:     { email: '', name: d.to?.filter(Boolean)?.[0] ? `To: ${d.to.filter(Boolean)[0]}` : 'Draft' },
        date:     d.updatedAt ? new Date(d.updatedAt) : null,
        // The body is HTML; a preview is a sentence.
        preview:  htmlToText(d.body).slice(0, 100),
        isDraft:  true,
      }
    }
    return map
  }, [drafts])

  // In the Snoozed folder the useful line on a row is when it comes back. The list
  // takes that as its own prop rather than rewriting previews, so a row that cannot
  // be decrypted still says when it returns instead of only why it will not open.
  const snoozedLabels = useMemo(() => {
    if (selectedFolder !== 'snoozed') return null
    const map = {}
    for (const item of snoozed.items) map[item.uid] = snoozeLabel(item.until)
    return map
  }, [snoozed.items, selectedFolder])

  const allPreviews = selectedFolder === 'drafts' ? draftPreviews : previews

  useEffect(() => { uidsRef.current = uids }, [uids])

  // While a query is live, walk the remaining pages so the result covers the mailbox
  // rather than the first screen of it. Bounded, cancellable, and silent when there is
  // nothing left to fetch.
  useEffect(() => {
    const q = searchQuery.trim()
    if (q.length < 2 || selectedFolder !== 'inbox' || !hasMore) {
      setSearchLoadingMore(false)
      searchExpandRef.current = false
      return undefined
    }
    if (searchExpandRef.current) return undefined
    searchExpandRef.current = true
    let cancelled = false
    setSearchLoadingMore(true)
    ;(async () => {
      let seen = -1
      for (let page = 0; page < 12 && !cancelled; page += 1) {
        if (uidsRef.current.length === seen) break
        seen = uidsRef.current.length
        loadMore()
        await new Promise((resolve) => setTimeout(resolve, 400))
      }
      if (!cancelled) setSearchLoadingMore(false)
      searchExpandRef.current = false
    })()
    return () => {
      cancelled = true
      searchExpandRef.current = false
      setSearchLoadingMore(false)
    }
  }, [searchQuery, selectedFolder, hasMore, loadMore])

  const filteredUids = useMemo(() => {
    if (selectedFolder === 'drafts') return visibleUids
    let result = visibleUids
    if (filterMode === 'unread') result = result.filter((uid) => emailMeta[uid]?.unread !== false)
    else if (filterMode === 'read') result = result.filter((uid) => emailMeta[uid]?.unread === false)
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase()
      result = result.filter((uid) => {
        const p = previews[uid]
        if (!p) return false
        return (
          p.subject?.toLowerCase().includes(q) ||
          p.from?.name?.toLowerCase().includes(q) ||
          p.from?.email?.toLowerCase().includes(q)
        )
      })
    }
    return result
  }, [visibleUids, filterMode, searchQuery, emailMeta, previews, selectedFolder])

  const totalFiltered = filteredUids.length
  // The bar's badge counts what the inbox holds, not whatever list happens to be open.
  const inboxUnread = useMemo(
    () => (selectedFolder === 'inbox' ? uids.filter((uid) => emailMeta[uid]?.unread !== false).length : 0),
    [uids, emailMeta, selectedFolder],
  )
  // The unread count where a phone and a tab strip show it: in the title, and on the app icon
  // when Sloth Mail is installed. Counted over the inbox whatever folder is open.
  const unreadForBadge = useMemo(() => uids.filter((uid) => emailMeta[uid]?.unread !== false).length, [uids, emailMeta])
  useEffect(() => {
    document.title = unreadForBadge ? `(${unreadForBadge}) Sloth Lee Mail` : 'Sloth Lee Mail'
    try {
      if (unreadForBadge) navigator.setAppBadge?.(unreadForBadge)?.catch?.(() => {})
      else navigator.clearAppBadge?.()?.catch?.(() => {})
    } catch {
      // silent: the badge is a courtesy; a browser without it simply shows none.
    }
  }, [unreadForBadge])
  useEffect(() => () => { document.title = 'Sloth Lee Mail' }, [])

  // One list, not pages. The list used to show 20 loaded messages per page while "Load older mail"
  // appended the next 20 to page two, so pressing it changed nothing on screen; and twenty alerts
  // in one conversation filled page one with a single row, hiding everything older. Everything
  // loaded is shown, and Load older mail (or reaching the end of the list) adds to the bottom.
  const pageCount = 1
  const safePage = 0
  const pageStart = totalFiltered === 0 ? 0 : 1
  const pageEnd = totalFiltered
  const pagedUids = filteredUids

  const { fetchTrash } = trash
  useEffect(() => {
    if (selectedFolder === 'trash') fetchTrash()
  }, [selectedFolder, fetchTrash])

  // The Junk view is read when opened, and only then: nothing else shows these messages.
  useEffect(() => {
    if (selectedFolder === 'junk') fetchJunk()
  }, [selectedFolder, fetchJunk])

  // Snoozed mail appears in no other folder, so the list is read once the account is
  // known — the bar's count needs it — and again whenever the folder is opened.
  // Nothing here filters the inbox: the server is what keeps a sleeping message out of it.
  const { fetchSnoozed } = snoozed
  useEffect(() => {
    if (!userEmail) return
    fetchSnoozed().catch(() => {})
  }, [userEmail, fetchSnoozed])

  useEffect(() => {
    if (selectedFolder !== 'snoozed') return
    fetchSnoozed().catch(() => {})
  }, [selectedFolder, fetchSnoozed])

  useEffect(() => {
    if (selectedFolder === 'sent') {
      fetchSentUids().then((uids) => {
        const missing = uids.filter((uid) => !previews[uid])
        if (missing.length > 0) fetchSentPreviews(missing)
      })
    }
  }, [selectedFolder])

  // A new mailbox is a new list: read it from the first page rather than appending to the old filter's pages.
  useEffect(() => {
    if (selectedMailbox && !mailboxAddresses) return // the list has not arrived yet
    fetchEmails(0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedMailbox])

  const folderLabel = (() => {
    if (selectedFolder === 'inbox') return 'Inbox'
    if (selectedFolder === 'starred') return 'Starred'
    if (selectedFolder === 'sent') return 'Sent'
    if (selectedFolder === 'drafts') return 'Drafts'
    if (selectedFolder === 'trash') return 'Trash'
    if (selectedFolder === 'snoozed') return 'Snoozed'
    if (selectedFolder === 'junk') return 'Junk'
    return groups.find((g) => g.uid === selectedFolder)?.title ?? 'Inbox'
  })()

  const handleSelect = (uid) => {
    if (String(uid).startsWith('draft_')) {
      const draft = drafts.find((d) => d.id === uid)
      if (draft) {
        setReplyData({ to: draft.to ?? [], cc: draft.cc ?? [], bcc: draft.bcc ?? [], subject: draft.subject ?? '', body: draft.body ?? '' })
        setComposeDraftId(draft.id)
        setComposeOpen(true)
      }
      return
    }
    // On a phone the message opens under its own row, so tapping that row again is
    // the natural way to close it. The desktop pane keeps its selection.
    if (isPhone && selectedUid != null && String(selectedUid) === String(uid)) {
      setSelectedUid(null)
      return
    }
    setSelectedUid(uid)
    markRead(uid)
  }

  const handleLogout = () => {
    keySession.clear()
    storage.clear()
    window.location.reload()
  }

  const handleCheck = (uid) => {
    setCheckedUids(prev => {
      const next = new Set(prev)
      if (next.has(uid)) next.delete(uid)
      else next.add(uid)
      return next
    })
  }

  // A conversation is selected as one: if every message in it is checked, the press clears them;
  // otherwise it checks them all.
  const handleCheckThread = (list) => {
    setCheckedUids((prev) => {
      const next = new Set(prev)
      const all = list.every((uid) => next.has(uid))
      for (const uid of list) {
        if (all) next.delete(uid)
        else next.add(uid)
      }
      return next
    })
  }

  const handleToggleSelectAll = () => {
    // Page-scoped, and it does not throw away a selection made on another page: the control says
    // "select all N on this page", so it must mean exactly that.
    setCheckedUids(prev => {
      const next = new Set(prev)
      const allOnPage = pagedUids.length > 0 && pagedUids.every(uid => next.has(uid))
      for (const uid of pagedUids) {
        if (allOnPage) next.delete(uid)
        else next.add(uid)
      }
      return next
    })
  }

  // After the open message is deleted, the next one opens — on a screen wide enough to show
  // the list and the message side by side. On a phone the reader is the whole screen, and
  // going back to the list is what people expect there.
  // The rows in the order they are shown (EmailList reports it); the server's order is not it.
  const [displayOrder, setDisplayOrder] = useState([])
  // Same rows, same array: the list re-reports on every render, and a new array each time
  // would render the page again, forever.
  const handleOrder = useCallback((order) => {
    setDisplayOrder((prev) => (prev.length === order.length && prev.every((uid, i) => uid === order[i]) ? prev : order))
  }, [])
  const listOrder = useMemo(() => {
    const visible = new Set(pagedUids.map(String))
    const shown = displayOrder.filter((uid) => visible.has(String(uid)))
    return shown.length ? shown : pagedUids
  }, [displayOrder, pagedUids])

  const openNeighbour = (removed) => {
    if (!selectedUid || !removed.map(String).includes(String(selectedUid))) return
    const wide = typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches
    const next = wide ? neighbourAfterRemoval(listOrder, removed) : null
    setSelectedUid(next)
  }

  /** Several at once: to Trash (with one Undo), or in Trash, delete for good after asking. */
  const deleteUids = async (list) => {
    if (!list.length) return
    if (selectedFolder === 'trash') {
      setModalState({ type: 'delete-forever', uids: list })
      return
    }
    const { gone, failed, missingRoute } = await deleteMany(list)
    // A server without Trash moved nothing. Say so and offer the delete it can do, rather than a
    // delete button that does nothing.
    if (missingRoute && !gone.length) {
      setModalState({ type: 'delete-forever', uids: list, noTrash: true })
      return list
    }
    openNeighbour(gone)
    return failed
  }

  /** Everything here from one sender, to Trash with one Undo — the cure for a noisy alert. */
  const deleteFromSender = async (address) => {
    const list = uidsFromSender(address)
    if (!list.length) return
    const failed = await deleteUids(list)
    if (failed?.length) setCheckedUids(new Set(failed))
  }

  // Delete moves to Trash with an Undo, so it no longer asks first. Only in Trash is a delete
  // permanent, and only there does it ask.
  const deleteSelected = async () => {
    const toDelete = [...checkedUids]
    setModalState({ type: null })
    // A delete the server refuses must not vanish from the screen; what did not move stays checked.
    const failed = await deleteUids(toDelete)
    if (failed) setCheckedUids(new Set(failed))
  }

  const restoreSelected = async () => {
    const { failed } = await trash.restore([...checkedUids])
    setCheckedUids(new Set(failed))
  }

  const deleteOne = async (uid) => {
    if (String(uid).startsWith('draft_')) return handleDeleteDraft(uid)
    if (selectedFolder === 'trash') return setModalState({ type: 'delete-forever', uids: [uid] })
    const next = neighbourAfterRemoval(listOrder, [uid])
    const wasOpen = String(selectedUid) === String(uid)
    const outcome = await deleteEmail(uid)
    if (outcome === 'no-trash') {
      setModalState({ type: 'delete-forever', uids: [uid], noTrash: true })
      return
    }
    if (outcome && wasOpen) {
      const wide = typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches
      setSelectedUid(wide ? next : null)
    }
  }

  // The list's keyboard: Delete or # deletes what is checked, or else the open message;
  // Z takes back the last delete; J and K move through the list. Nothing fires while a box
  // is open, while composing, or while typing.
  useEffect(() => {
    const onKey = (event) => {
      if (composeOpen || modalState.type || needsUnlock) return
      const action = listShortcut(event, document.activeElement)
      if (!action) return
      if (action === 'undo') {
        if (selectedFolder === 'trash') return
        event.preventDefault()
        undoLast()
        return
      }
      if (action === 'next' || action === 'prev') {
        const next = stepThrough(listOrder, selectedUid, action === 'next' ? 1 : -1)
        if (next == null) return
        event.preventDefault()
        handleSelect(next)
        return
      }
      if (action === 'delete' && selectedFolder !== 'drafts') {
        if (checkedUids.size) {
          event.preventDefault()
          deleteSelected()
        } else if (selectedUid) {
          event.preventDefault()
          deleteOne(selectedUid)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const markSelectedRead = () => {
    checkedUids.forEach(uid => markRead(uid))
    setCheckedUids(new Set())
  }

  const markSelectedUnread = () => {
    checkedUids.forEach(uid => markUnread(uid))
    setCheckedUids(new Set())
  }

  const moveSelectedToGroup = (groupId) => {
    checkedUids.forEach(uid => moveToGroup(uid, groupId))
    setCheckedUids(new Set())
  }

  const handleRemoveFromGroup = useCallback((uid) => removeFromGroup(uid, selectedFolder), [removeFromGroup, selectedFolder])

  const handleSent = useCallback((newUid) => {
    if (!newUid) return
    const uid = String(newUid)
    setSentUids((prev) => (prev.includes(uid) ? prev : [uid, ...prev]))
    fetchSentPreviews([uid])
  }, [fetchSentPreviews])

  // The signature belongs in the body the composer *opens* with: the editor initialises its
  // content once, so a body changed after it mounts is never rendered (which is why an
  // effect that inserted it later appeared to do nothing).
  const withSignature = (rest) => {
    const text = (loadProfile().signature || '').trim()
    if (!text) return rest
    const html = text
      .split('\n')
      .map((line) => line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'))
      .join('<br>')
    return `<p><br></p><p>${html}</p>${rest}`
  }

  // A new message opens on the same empty box with the signature under it.
  const openCompose = useCallback(() => {
    setReplyData({ to: [], subject: '', body: withSignature('') })
    setComposeOpen(true)
  }, [])

  const handleComposeClose = useCallback((savedDraft) => {
    if (savedDraft) {
      draftStore.put(savedDraft)
      setDrafts(draftStore.drafts())
    }
    setComposeOpen(false)
    setReplyData(null)
    setComposeDraftId(null)
    setComposeReplaceId(null)
  }, [])

  const handleScheduled = useCallback(({ id, sendAt, draft }) => {
    if (!id || !draft) return
    storage.saveScheduledDraft(id, sendAt, draft)
    setDrafts(draftStore.drafts())
    setScheduledVersion((n) => n + 1)
  }, [])

  const handleEditScheduled = useCallback((item) => {
    const draft = storage.getScheduledDraft(item.id)
    if (!draft) {
      // Only reachable from another device: the copy that could be edited lives
      // on the one that composed it.
      return
    }
    setReplyData({
      to: draft.to ?? [], cc: draft.cc ?? [], bcc: draft.bcc ?? [],
      subject: draft.subject ?? '', body: draft.body ?? '',
      // Opens on the time it is already held for, so the button says "Update"
      // instead of offering to send a second copy now.
      sendAt: item.send_at ?? draft.sendAt ?? null,
    })
    setComposeDraftId(draft.id)
    setComposeReplaceId(item.id)
    setComposeOpen(true)
  }, [])

  const handleCancelledScheduled = useCallback((id) => {
    draftStore.remove(`sched_${id}`)
    setDrafts(draftStore.drafts())
  }, [])

  const handleScheduledItems = useCallback((items) => {
    const live = new Set(items.filter((i) => i.status === 'pending').map((i) => i.id))
    const next = storage.pruneScheduledDrafts(live)
    setDrafts(next)
  }, [])

  const handleDeleteDraft = useCallback((draftId) => {
    draftStore.remove(draftId)
    setDrafts(draftStore.drafts())
  }, [])

  const handleComposeTo = useCallback((emailAddr) => {
    setReplyData({ to: [emailAddr], subject: '', body: '' })
    setComposeDraftId(null)
    setComposeOpen(true)
  }, [])

  // Everyone the message already went to who is not me: the sender, the other To's,
  // and the Cc list. Reply-all without them is a reply that quietly drops people.
  const handleReplyAll = useCallback((email) => {
    const addr = (a) => (a?.email ?? '').toLowerCase()
    const me = String(userEmail ?? '').toLowerCase()
    // The account identity in this app can be a bare username while the header carries
    // name@domain, so compare local parts too — otherwise you reply-all to yourself.
    const meLocal = me.split('@')[0]
    const isMe = (e) => e === me || (meLocal && e.split('@')[0] === meLocal)
    const seen = new Set()
    if (me) seen.add(me)
    const out = []
    for (const a of [...(email.replyTo ?? []), email.from, ...(email.to ?? []), ...(email.cc ?? [])]) {
      const e = addr(a)
      if (!e || isMe(e) || seen.has(e)) continue
      seen.add(e)
      out.push(a.email)
    }
    const subj = /^Re:/i.test(email.subject ?? '') ? email.subject : `Re: ${email.subject ?? ''}`
    setReplyData({
      to: out,
      subject: subj,
      body: withSignature(buildQuotedHtml(email)),
      inReplyTo: email.messageId ?? '',
      references: email.messageId ?? '',
      fromAlias: email.alias ?? '',
    })
    setComposeOpen(true)
  }, [userEmail])

  // Forward is the same quoted body with no threading: it is a new conversation, and
  // pretending otherwise would file the reply under the original.
  const handleForward = useCallback((email) => {
    const subj = /^Fwd:/i.test(email.subject ?? '') ? email.subject : `Fwd: ${email.subject ?? ''}`
    setReplyData({
      to: [],
      subject: subj,
      body: withSignature(buildQuotedHtml(email)),
      inReplyTo: '',
      references: '',
      fromAlias: email.alias ?? '',
    })
    setComposeOpen(true)
  }, [])

  const handleReply = useCallback((email) => {
    const sender = email.replyTo?.[0] ?? email.from
    const replyAddr = sender?.email ?? ''
    const subj = /^Re:/i.test(email.subject ?? '') ? email.subject : `Re: ${email.subject ?? ''}`
    setReplyData({
      to:        replyAddr ? [replyAddr] : [],
      subject:   subj,
      // An empty paragraph first: the quote alone left nowhere to type, which is what a
      // reply opening looked like — a page of someone else's words and no box.
      body:      withSignature(buildQuotedHtml(email)),
      inReplyTo: email.messageId ?? '',
      references: email.messageId ?? '',
      // Answer from the address they wrote to, not from the real one.
      fromAlias: email.alias ?? '',
    })
    setComposeOpen(true)
  }, [])

  // The four times the menu offers, worked out from the moment it is drawn.
  const snoozeOptions = snoozePresets()

  // Putting a message away: the server keeps it asleep and the inbox no longer lists
  // it, so it leaves this list at once rather than after a reload.
  const snoozeMessage = async (uid, until) => {
    const [done] = await snoozed.snooze([uid], until)
    if (!done) {
      toast('That message could not be put away')
      return
    }
    setUids((prev) => prev.filter((item) => String(item) !== String(uid)))
    setSelectedUid(null)
    toast(`Snoozed — ${snoozeLabel(until)}`)
  }

  // Waking it early is the server's job too: the message goes back where its folder
  // rules put it, so the lists are read again instead of guessed at.
  const wakeMessage = async (uid) => {
    const woken = await snoozed.wake([uid])
    if (!woken.length) {
      toast('That message could not be brought back')
      return
    }
    setSelectedUid(null)
    await reloadFolders()
    toast('Back in the inbox')
  }

  // One reader, two homes: the desktop pane and (on a phone) the row that was tapped.
  // One card per message: who sent it, when, and whether it has been read.
  // A conversation is read to work out when things were said, and "18 Nov" alone cannot answer
  // "did this arrive before or after the one above it". Today shows the clock, as the list does
  // (24-hour, matching rowTime); anything older shows the day and the clock.
  const cardWhen = (value) => {
    if (!value) return ''
    const d = new Date(value)
    if (Number.isNaN(d.getTime())) return ''
    const time = formatClock(d)
    const now = new Date()
    const sameDay =
      d.getDate() === now.getDate() &&
      d.getMonth() === now.getMonth() &&
      d.getFullYear() === now.getFullYear()
    if (sameDay) return time
    const sameYear = d.getFullYear() === now.getFullYear()
    const day = d.toLocaleDateString(
      [],
      sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: '2-digit' },
    )
    return `${day}, ${time}`
  }

  const threadCards = (threadUids, threadLabel = '') =>
    [...threadUids].reverse().map((uid) => ({
      uid,
      sender: previews[uid]?.from?.name || previews[uid]?.from?.email || '',
      // The address, not just the display name: "eleven" alone does not say which address sent it, and the
      // name often is the local part, so nothing else on the card would reveal it.
      senderAddress: previews[uid]?.from?.email || '',
      when: cardWhen(previews[uid]?.date),
      unread: emailMeta[uid]?.unread !== false,
      starred: !!emailMeta[uid]?.starred,
      // A clip says which message carried files without opening it, and the subject is what
      // tells two messages from one sender apart — shown only when it is not the thread's title.
      attachments: (previews[uid]?.attachments || []).length,
      subject:
        previews[uid]?.subject && previews[uid].subject !== threadLabel && previews[uid].subject !== '(no subject)'
          ? previews[uid].subject
          : '',
    }))

  const renderReader = (inline, uidOverride) => renderEmail(
    uidOverride ?? selectedUid,
    inline,
  )

  const renderEmail = (uid, inline) => (
    <EmailView
                key={uid}
                uid={uid}
                onBack={() => setSelectedUid(null)}
                myEmail={userEmail}
                onRequestUnlock={() => setUnlockDismissed(false)}
                emailMeta={uid ? (emailMeta[uid] ?? {}) : null}
                arrivedAt={uid ? (previews[uid]?.alias ?? null) : null}
                inJunk={selectedFolder === 'junk'}
                onReported={(reportedUid, verdict) => {
                  // Move it locally so the change is immediate, then let the server be the
                  // authority on the next refresh.
                  if (verdict === 'spam') {
                    setUids((prev) => prev.filter((u) => u !== reportedUid))
                    setJunkUids((prev) => [...new Set([...prev, reportedUid])])
                  } else {
                    setJunkUids((prev) => prev.filter((u) => u !== reportedUid))
                    setUids((prev) => [...new Set([reportedUid, ...prev])])
                  }
                  // Deliberately not closing the reader: the confirmation line lives in it,
                  // and a report that silently vanishes the screen tells the person nothing
                  // about whether it worked. The row is already gone from the list behind.
                }}
                onToggleStar={toggleStar}
                onMarkRead={markRead}
                onMarkUnread={markUnread}
                onDeleteEmail={deleteOne}
                onRestore={selectedFolder === 'trash' ? (uid) => trash.restore([uid]).then(() => setSelectedUid(null)) : null}
                onMessageDeleted={(uid) => {
                  // The server already deleted it, so drop the row without asking
                  // the delete endpoint again. The open message stays on screen:
                  // it is the last time it can be read.
                  setUids((prev) => prev.filter((u) => u !== uid))
                  setPreviews((prev) => {
                    const next = { ...prev }
                    delete next[uid]
                    return next
                  })
                }}
                onMoveToGroup={moveToGroup}
                onRemoveFromGroup={handleRemoveFromGroup}
                groups={groups}
                selectedFolder={selectedFolder}
                onReply={handleReply}
                onReplyAll={handleReplyAll}
                onForward={handleForward}
                onComposeTo={handleComposeTo}
                onFileSender={selectedFolder === 'trash' || selectedFolder === 'sent' ? null : fileSender}
                onDeleteFromSender={selectedFolder === 'trash' ? null : deleteFromSender}
                countFromSender={(address) => uidsFromSender(address).length}
                onSnooze={snoozeMessage}
                onWake={wakeMessage}
                snoozedUntil={uid ? snoozed.untilFor(uid) : null}
                snoozeOptions={snoozeOptions}
    inline={inline}
    />
  )
  return (
    <div className="flex h-screen bg-background overflow-hidden">
      <div className="flex flex-1 overflow-hidden">
        <div className="hidden md:block w-64 shrink-0" data-print-hide>
          <Sidebar
            counts={counts}
            selectedFolder={selectedFolder}
            onSelectFolder={setSelectedFolder}
            mailboxes={mailboxes}
            selectedMailbox={selectedMailbox}
            onSelectMailbox={chooseMailbox}
            groups={groups}
            onRequestCreateGroup={() => setModalState({ type: 'create-group' })}
            onRequestRenameGroup={(id, name) => setModalState({ type: 'rename-group', id, name })}
            onRequestDeleteGroup={(id, name) => setModalState({ type: 'delete-group', id, name })}
            onRequestSenderRules={(groupUid) => setModalState({ type: 'sender-rules', groupUid })}
            emailMeta={emailMeta}
            uids={uids}
            sentCount={sentUids.length}
            draftsCount={drafts.length}
            trashCount={trash.items.length}
            snoozeCount={snoozed.count}
            onCompose={openCompose}
            onOpenSettings={() => navigate('/settings')}
          />
        </div>
        {/* Mobile folder drawer */}
        {navOpen && (
          <div className="fixed inset-0 z-50 md:hidden">
            <div
              className="absolute inset-0 bg-black/60"
              onClick={() => setNavOpen(false)}
            />
            {/* Clear of the notch and the home indicator when the app runs full-screen. */}
            <div
              className="absolute inset-y-0 left-0 w-72 max-w-[85vw] overflow-y-auto overscroll-contain border-r border-border bg-background shadow-2xl"
              style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
            >
              {/* A drawer whose only exit is a tap on a dimmed strip or the system
                  back gesture strands anyone who does not know that gesture exists. */}
              <button
                type="button"
                onClick={() => setNavOpen(false)}
                aria-label="Close folders"
                style={{ top: 'calc(0.375rem + env(safe-area-inset-top))' }}
                className="absolute right-1.5 z-10 flex size-11 items-center justify-center rounded-md text-ink-3 transition-colors duration-120 hover:bg-accent hover:text-ink-1"
              >
                <X className="size-5" />
              </button>
              <Sidebar
                counts={counts}
                selectedFolder={selectedFolder}
                onSelectFolder={(folder) => { setSelectedFolder(folder); setNavOpen(false) }}
                mailboxes={mailboxes}
                selectedMailbox={selectedMailbox}
                onSelectMailbox={chooseMailbox}
                groups={groups}
                onRequestCreateGroup={() => { setNavOpen(false); setModalState({ type: 'create-group' }) }}
                onRequestRenameGroup={(id, name) => { setNavOpen(false); setModalState({ type: 'rename-group', id, name }) }}
                onRequestDeleteGroup={(id, name) => { setNavOpen(false); setModalState({ type: 'delete-group', id, name }) }}
                onRequestSenderRules={(groupUid) => { setNavOpen(false); setModalState({ type: 'sender-rules', groupUid }) }}
                emailMeta={emailMeta}
                uids={uids}
                sentCount={sentUids.length}
                draftsCount={drafts.length}
                trashCount={trash.items.length}
                snoozeCount={snoozed.count}
                onCompose={() => { setNavOpen(false); setComposeOpen(true) }}
                onOpenSettings={() => { setNavOpen(false); navigate('/settings') }}
              />
            </div>
          </div>
        )}
        <div className="flex-1 flex flex-col min-w-0">
          <TopBar
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            userEmail={userEmail}
            isAdmin={isAdmin}
            serverStatus={serverStatus}
            onLogout={handleLogout}
            onRetryServer={checkServer}
            
            onOpenNav={() => setNavOpen(true)}
            
          />
          <OfflineBanner />
          {/* One strip above the list, never two: while the mailbox is locked the unlock
              is the thing that matters, so the setup gaps wait their turn. */}
          <SetupStrip
            items={needsUnlock && unlockDismissed ? [] : setupDismissed ? [] : setupGaps}
            onOpen={(href) => navigate(href || '/settings')}
            onDismiss={dismissSetup}
          />
          {searchLoadingMore && (
            <div className="flex items-center gap-2 border-b border-line bg-secondary/30 px-4 py-1.5 text-[12px] text-ink-3">
              <span className="size-3 animate-spin rounded-full border-2 border-primary border-t-transparent" aria-hidden="true" />
              Searching the rest of the mailbox…
            </div>
          )}
          {needsUnlock && unlockDismissed && (
            <div className="flex items-center gap-2 border-b border-line bg-secondary/40 px-4 py-1.5">
              <span className="min-w-0 flex-1 text-[12.5px] text-ink-2">
                Mail is locked — message bodies stay sealed until you unlock.
              </span>
              <button
                type="button"
                onClick={() => setUnlockDismissed(false)}
                className="shrink-0 rounded-md border border-line px-2.5 text-[12px] text-ink-1 transition-colors duration-120 hover:bg-accent max-sm:min-h-[44px] sm:min-h-7"
              >
                Unlock
              </button>
            </div>
          )}
          <div
            /* The phone bar is fixed to the bottom edge; reserve its height here so the
               list ends above it instead of being clipped mid-row behind it. */
            className="flex-1 flex min-h-0 max-sm:pb-[72px]"
          >
            {/* With nothing open the list takes the whole width. An empty reading
                pane on a resting screen is half the app showing nothing. */}
            <div
              data-print-hide={selectedUid ? true : undefined}
              className={`flex w-full flex-col overflow-hidden ${
                selectedUid ? 'md:w-[400px] md:shrink-0 md:border-r md:border-line' : ''
              }`}
            >
              {selectedFolder !== 'drafts' && (
              <EmailToolbar
                pagedUids={pagedUids}
                checkedUids={checkedUids}
                totalFiltered={totalFiltered}
                pageStart={pageStart}
                pageEnd={pageEnd}
                safePage={safePage}
                pageCount={pageCount}
                hasMore={selectedFolder === 'inbox' && hasMore}
                groups={groups}
                filterMode={filterMode}
                onFilterModeChange={setFilterMode}
                onToggleSelectAll={handleToggleSelectAll}
                allChecked={pagedUids.length > 0 && pagedUids.every(uid => checkedUids.has(uid))}
                anyChecked={checkedUids.size > 0}
                onDeleteSelected={deleteSelected}
                onRestoreSelected={selectedFolder === 'trash' ? restoreSelected : null}
                onMarkSelectedRead={markSelectedRead}
                onMarkSelectedUnread={markSelectedUnread}
                onMoveSelectedToGroup={moveSelectedToGroup}
                onRefresh={handleRefresh}
                refreshing={loading || refreshing}
              />
              )}
              {selectedFolder === 'trash' && (
                <div className="border-b border-line">
                  <div className="mx-auto flex w-full max-w-[1040px] items-center gap-3 px-4 py-2 text-[12px] text-ink-2">
                    <span className="min-w-0 flex-1">
                      {trash.available
                        ? `Deleted mail waits here for ${trash.retentionDays} days, then it is deleted for good. Restore puts it back where it was.`
                        : 'Trash needs the latest mail server. Until it is updated, nothing can be moved here.'}
                    </span>
                    {trash.available && trash.items.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setModalState({ type: 'empty-trash' })}
                        className="shrink-0 rounded-md px-2 py-1 font-medium text-destructive transition-colors duration-120 hover:bg-destructive/10 max-sm:min-h-11"
                      >
                        Empty trash
                      </button>
                    )}
                  </div>
                </div>
              )}
              {selectedFolder === 'junk' && (
                <div className="border-b border-line">
                  <div className="mx-auto flex w-full max-w-[1040px] items-center gap-3 px-4 py-2 text-[12px] text-ink-2">
                    <span className="min-w-0 flex-1">
                      Messages you reported as spam. They are out of the Inbox, and opening one
                      here does not bring it back — report it as not spam to do that.
                    </span>
                  </div>
                </div>
              )}
              {selectedFolder === 'snoozed' && (
                <div className="border-b border-line">
                  <div className="mx-auto flex w-full max-w-[1040px] items-center gap-3 px-4 py-2 text-[12px] text-ink-2">
                    <span className="min-w-0 flex-1">
                      {snoozed.available
                        ? 'Put away until a time you chose. These are out of every other folder and come back to the inbox by themselves.'
                        : 'Snoozing needs the latest mail server. Until it is updated, nothing can be put away.'}
                    </span>
                  </div>
                </div>
              )}
              {selectedFolder === 'sent' && (
                <ScheduledPanel
                  editableIds={new Set(drafts.filter((d) => d.scheduledId).map((d) => d.scheduledId))}
                  onEdit={handleEditScheduled}
                  onCancelled={handleCancelledScheduled}
                  onItems={handleScheduledItems}
                  version={scheduledVersion}
                />
              )}
              {/* Opening a message used to expand it inside its own row, which left the rest
                  of the list above and below and gave the body a ~250px window — the mail
                  was cut off mid-sentence. The reader now takes the screen on a phone
                  exactly as it does in the desktop pane. */}
              {mailboxes.length > 0 && (
                <nav aria-label="Mailboxes" className="flex flex-wrap items-center gap-1.5 border-b border-line px-3 py-2">
                  {!mailboxes.some((b) => (b.name ?? '').toLowerCase() === 'all mail') && (
                  <button
                    type="button"
                    onClick={() => chooseMailbox('')}
                    aria-pressed={!selectedMailbox}
                    className={`rounded-full px-2.5 py-1 text-[12px] ${selectedMailbox ? 'text-ink-3' : 'bg-primary/15 font-medium text-primary'}`}
                  >
                    All mail
                  </button>
                  )}
                  {mailboxes.map((box) => (
                    <button
                      key={box.name}
                      type="button"
                      onClick={() => chooseMailbox(box.name)}
                      aria-pressed={selectedMailbox === box.name}
                      title={(box.addresses ?? []).join(', ')}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] ${selectedMailbox === box.name ? 'bg-primary/15 font-medium text-primary' : 'text-ink-3'}`}
                    >
                      {box.name}
                      {(() => {
                        const v = counts?.views?.find((x) => x.name === box.name)
                        return v?.unread > 0 ? (
                          <span className="mono text-[12px] text-ink-3">{v.unread}</span>
                        ) : null
                      })()}
                    </button>
                  ))}
                </nav>
              )}
              <EmailList
                searchQuery={searchQuery}
                filterMode={filterMode}
                uids={pagedUids}
                previews={allPreviews}
                untilLabels={snoozedLabels}
                onCompose={openCompose}
                onClearSearch={() => setSearchQuery('')}
                onClearFilter={() => setFilterMode('all')}
                inlineUid={null}
                inlineSlot={null}
                emailMeta={emailMeta}
                selectedUid={selectedUid}
                checkedUids={checkedUids}
                onSelect={handleSelect}
                onCheck={handleCheck}
                onCheckThread={handleCheckThread}
                openThreadInPane={wideForPane}
                onOpenThread={
                  wideForPane
                    ? null
                    : (thread) =>
                        setOpenThread({
                          uids: thread.uids,
                          count: thread.count,
                          label: previews[thread.latestUid]?.subject || 'Conversation',
                        })
                }
                loading={loading}
                error={listError}
                onRetry={() => fetchEmails(0)}
                hasMore={selectedFolder === 'inbox' && hasMore}
                onLoadMore={loadMore}
                onMarkRead={markRead}
                onMarkUnread={markUnread}
                onToggleStar={toggleStar}
                onDeleteEmail={deleteOne}
                onDeleteThread={deleteUids}
                onOrder={handleOrder}
                onMoveToGroup={moveToGroup}
                onRemoveFromGroup={handleRemoveFromGroup}
                groups={groups}
                folderLabel={folderLabel}
                selectedFolder={selectedFolder}
                onRefresh={handleRefresh}
              />
            </div>
            {/* A conversation is its own screen on anything without a pane beside it. */}
            {openThread && !selectedUid && (
              <ThreadView
                cards={threadCards(openThread.uids, openThread.label)}
                label={openThread.label}
                count={openThread.count}
                onBack={() => setOpenThread(null)}
                renderMessage={(uid) => renderEmail(uid, true)}
                messageActions={{
                  toggleStar,
                  markRead,
                  markUnread,
                  remove: (uid) => {
                    deleteOne(uid)
                    setOpenThread((t) =>
                      t ? { ...t, uids: t.uids.filter((u) => String(u) !== String(uid)), count: Math.max(1, t.count - 1) } : t,
                    )
                  },
                }}
              />
            )}

            {selectedUid && (
              <div className="fixed inset-0 z-40 flex min-w-0 flex-1 flex-col bg-background min-[1200px]:static min-[1200px]:z-auto min-[1200px]:block">
                {renderReader(false)}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* A phone gets a bar, not a floating button: the action that defines the app on
          the right, and the drawer's only other job — switching folder — on the left,
          where a thumb can reach it. Hidden while composing or reading, because both
          take the bottom of the screen for themselves. */}
      {!composeOpen && !selectedUid && !openThread && (
        <nav
          aria-label="Mail actions"
          data-testid="phone-bar"
          data-print-hide
          className="fixed inset-x-0 bottom-0 z-40 flex items-center justify-between gap-3 border-t border-line bg-card/95 px-4 backdrop-blur sm:hidden"
          style={{ paddingBottom: 'calc(0.5rem + env(safe-area-inset-bottom))', paddingTop: '0.5rem' }}
        >
          <button
            type="button"
            onClick={() => setNavOpen(true)}
            aria-label={inboxUnread ? `Folders and mailboxes, ${inboxUnread} unread in the inbox` : 'Folders and mailboxes'}
            className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-[13px] text-ink-2 transition-colors duration-120 active:bg-accent"
          >
            <Inbox className="size-4.5" />
            <span>Folders</span>
            {/* No badge here. A bare number beside "Folders" reads as a folder count, and
                the toolbar above already says "6 messages" — two numbers meaning different
                things, next to each other, is worse than one. */}
            {inboxUnread > 0 && <span className="sr-only">{inboxUnread} unread</span>}
          </button>
          <button
            type="button"
            onClick={() => setComposeOpen(true)}
            aria-label="New message"
            data-testid="compose-fab"
            className="flex min-h-11 items-center gap-2 rounded-full bg-primary px-4 text-[13.5px] font-semibold text-primary-foreground transition-transform duration-120 active:scale-[0.98]"
          >
            <PenLine className="size-4" strokeWidth={2.4} />
            <span>New mail</span>
          </button>
        </nav>
      )}

      {/* No floating compose button while a message is open. It existed because inline reading
          hid the action bar, and now that the reader takes the screen it lands on top of that
          bar's own controls. Replying is the right action here, and it is the first one. */}

      <InputModal
        isOpen={modalState.type === 'create-group'}
        onClose={() => setModalState({ type: null })}
        title="Create New Group"
        label="Group Name"
        placeholder="e.g. Work, Family"
        onConfirm={createGroup}
      />
      <InputModal
        isOpen={modalState.type === 'rename-group'}
        onClose={() => setModalState({ type: null })}
        title="Rename Group"
        label="New Group Name"
        initialValue={modalState.name}
        onConfirm={(name) => renameGroup(modalState.id, name)}
      />
      <ConfirmModal
        isOpen={modalState.type === 'delete-forever'}
        onClose={() => setModalState({ type: null })}
        title="Delete for good"
        description={`${modalState.noTrash ? 'This mail server has no Trash yet, so a delete cannot be taken back. ' : ''}Delete ${modalState.uids?.length === 1 ? 'this message' : `${modalState.uids?.length ?? 0} messages`} for good? This cannot be undone.`}
        confirmText={modalState.uids?.length === 1 ? 'Delete for good' : `Delete ${modalState.uids?.length ?? 0} for good`}
        onConfirm={async () => {
          const list = modalState.uids ?? []
          setModalState({ type: null })
          const { gone, failed } = await trash.deleteForever(list, { sentUids })
          // Off every list the screen holds, not only the trash's.
          if (gone.length) forget(gone)
          setCheckedUids(new Set(failed))
          openNeighbour(gone)
        }}
      />
      <SenderRulesModal
        isOpen={modalState.type === 'sender-rules'}
        group={groups.find((g) => g.uid === modalState.groupUid) ?? null}
        onSave={saveSenderRules}
        onClose={() => setModalState({ type: null })}
      />
      <PasswordConfirmModal
        isOpen={modalState.type === 'empty-trash'}
        onClose={() => setModalState({ type: null })}
        title="Empty trash"
        description={`Delete all ${trash.items.length} message${trash.items.length !== 1 ? 's' : ''} in Trash for good? This cannot be undone.`}
        confirmText="Empty trash"
        onConfirm={async (password) => {
          // Hash exactly as login does, so the server verifies the same value it stores.
          const hashed = await hashPassword(password)
          await trash.empty(hashed)
          setModalState({ type: null })
          setSelectedUid(null)
          setCheckedUids(new Set())
        }}
      />
      <ConfirmModal
        isOpen={modalState.type === 'delete-group'}
        onClose={() => setModalState({ type: null })}
        title="Delete Group"
        description={`Are you sure you want to delete the group "${modalState.name}"? This cannot be undone.`}
        confirmText="Delete"
        onConfirm={() => deleteGroup(modalState.id)}
      />

      {composeOpen && (
        <Suspense fallback={null}>
        <ComposeWindow
          myEmail={userEmail}
          onClose={handleComposeClose}
          onSent={handleSent}
          replyData={replyData}
          draftId={composeDraftId}
          onDeleteDraft={handleDeleteDraft}
          onScheduled={handleScheduled}
          replaceId={composeReplaceId}
        />
        </Suspense>
      )}

      <UnlockModal
        isOpen={needsUnlock && !unlockDismissed}
        onUnlocked={() => {
          // This used to reload the page, which was right while the key lived in sessionStorage:
          // the reload restored it. Now the key is memory-only, so reloading would wipe the key
          // that was just entered and re-open this dialog — a mailbox nobody could open again.
          setNeedsUnlock(false)
          setUnlockDismissed(false)
          // Everything that failed to decrypt while locked is fetched again now that it can.
          handleRefresh()
          draftStore.loadDrafts().then(setDrafts).catch(() => {})
        }}
        onDismiss={() => setUnlockDismissed(true)}
      />
    </div>
  )
}

export default AuthorizedLayout
