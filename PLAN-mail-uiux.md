# Sloth Lee Mail — UI/UX master plan

- Status: plan, revision 1, 2026-11-28
- Product: mail.slothlee.xyz (OpenNeutron server, React/Vite client in `Webinterface`)
- Owner: Tibs
- Scope: the web mail client and the surfaces it draws: inbox, reader, composer, views, addresses, settings, auth and the admin console. Server behaviour is in scope only where the client exposes it.

This document is written so that someone can execute it without re-deciding anything. Every number in it was measured in the same session that wrote it; the method is named beside each value, and anything that was not measured is marked **unverified** rather than guessed.

---

## 1. Status and how to read this

Sections 2–5 are evidence: what exists, what is broken, and what this session got wrong earlier. Sections 6–15 are the design. Section 16 is the work, with a number every phase must hit. Section 17 is sequencing and risk. Sections 18–19 are the decisions this plan makes and the four questions only the owner can answer.

The rule for reading a phase: **its acceptance is a number, not a sentence.** A phase whose pass criterion is "the inbox feels better" will be argued about; "0 of 47 tap targets under 44 px at 390×844" cannot be.

---

## 2. Facts

| Fact | Value | How known |
|---|---|---|
| Routed pages | 3 (`/`, `/settings`, `/admin`) plus 5 auth routes | `grep path= src/App.jsx` |
| Components | 45 | `ls src/components/*.jsx` |
| Hooks | 13 | `ls src/hooks/*.js` |
| Client source size | 17,616 lines | `cat src//*.jsx src//*.js \| wc -l` |
| Settings sections | 23 | `grep "id: '" src/pages/Settings.jsx` |
| API call sites in client | 50 | `grep -c "api.post\|api.get"` |
| JS chunks in build | 20 | `ls dist/assets/*.js \| wc -l` |
| Build size on disk | 3.2 MB | `du -sh dist` |
| Cold transfer, 390×844 | 1,458 KB decoded / 465 KB encoded | Playwright: resource decodedBodySize vs transferSize |
| Cold transfer, 1200×900 | 1,477 KB decoded | same |
| Tap targets, 390×844 | 47 total, 1 under 44 px (`All mail` pill, 61×25) | Playwright rect sweep |
| Tap targets, 1200×900 | 73 total, 59 under 44 px (selection checkboxes 16×16) | same |
| Horizontal overflow | 0 px at 390 and at 1200 | `scrollWidth - clientWidth` |
| Text under 12 px | 16 nodes at 390, 22 at 1200 | computed `font-size` |
| Compose editor height | 501 px (phone sheet), 115 px (desktop dock) | Playwright |
| Send button | 44 px (phone), 32 px (desktop) | Playwright |
| Console errors on load | 0 at both widths | Playwright console listener |
| Inbox payload for 28 messages | 16 KB after the oversize cap (was 39 MB for 12) | `/api/email/bulk` byte count |
| Server test suite | 188 passing, 2 ignored | `cargo test --release` |
| Index drift | 0 relinked, before and after a restart | `mail-consistency-check.sh` |
| UI audit sample | 25 checks: 11 ok, 7 gap, 7 broken at 03:32 today | `alias-audit-ui.json` |

**Unverified in this document:** colour contrast ratios, screen-reader announcements, keyboard-only traversal, RTL behaviour, Largest Contentful Paint, and offline behaviour. Each is named again where it matters and each gets measured in the phase that fixes it; none of them is quoted as a number here.

---

## 3. What already exists — do not rebuild

| Piece | Where | What it does |
|---|---|---|
| Visibility rule | `src/core/inbox.rs` | The only "may this account see this message" answer: not trashed, not snoozed, not junk unless asked, present on disk, in view. Used by list, bulk, admin and diagnostics |
| Recipient routing | `src/core/aliases.rs::route` | The only "who does this local part deliver to" answer: account, alias (disabled resolves to nobody), catch-all, unknown |
| Views model | `core/mailboxes.rs` | A mailbox is a named filter; one address may be in many views; creating or deleting an alias edits nothing |
| Heavy-message rule | `api/endpoints/email.rs` (bulk) | Bodies over 512 KB are withheld from a list and marked `oversize`; the client fetches on open |
| Index repair | `POST /api/admin/rebuild-index` | Rebuilds the index from blobs, adds only, skips sent copies |
| Drift detection | `mail-consistency-check.sh` (03:20 daily) | Reconciles and alerts only when it had to repair |
| Alias chip | `src/components/EmailList.jsx` | `→ alias` badge with the full address in `title` |
| Alias-aware reply | `ComposeWindow` + `from_alias` | Reply leaves from the address the message arrived at |
| View pills | `AuthorizedLayout` | Views above the list, one tap to switch, persisted per device |
| Audit harness | `src/…/audit-alias.mjs` (Playwright, two widths) | Produces the 25-check report this plan cites |
| Plan renderer | `wizardry/scripts/render-plan.py` + `pdf.mjs` | Markdown to styled PDF through headless Chromium |
| Key material rules | `keySession`, `crypto.js` | Password unlocks the private key; nothing is written to disk in plaintext |

Anything in this table is a dependency, not a deliverable. A phase that proposes rebuilding one of these rows is out of order.

---

## 4. Defect inventory

Each item has an id, evidence, current status and the phase that closes it. Status is measured against the deployed client at the time of writing, not against the source tree.

| Id | Defect | Evidence | Status | Phase |
|---|---|---|---|---|
| UX-01 | Emptying the trash is one tap and irreversible | 11 messages trashed and 4 permanently deleted by a signed-in session at 11:38 today; the 4 came back only from offsite backup | Open | P0 |
| UX-02 | No warning when a login arrives from a new network | VPN session at 146.70.132.29 did the deleting; nothing flagged it | Open | P0 |
| UX-03 | Destructive actions share the visual weight of ordinary ones | Delete, Empty trash and Delete account use the same control sizes as Reply | Open | P0 |
| UX-04 | Cold load ships 1,456 KB | Playwright transfer sum; 20 chunks; `ComposeWindow` alone is a 460 KB chunk | Open | P1 |
| UX-05 | Desktop composer body is 115 px and Send is 32 px | Playwright at 1200×900 | Open | P4 |
| UX-06 | 59 desktop targets under 44 px, mostly 16×16 selection boxes | Playwright rect sweep at 1200×900 | Open | P2 |
| UX-07 | 16–22 text nodes render below 12 px | Playwright computed styles | Open | P7 |
| UX-08 | Single-alias account never sees the From row | `ComposeWindow.jsx` renders it only when `myAliases.length > 1`; the reply still sends as the alias | Open (audit gap) | P4 |
| UX-09 | No unread count anywhere in the shell | Shell shows views and folders, no number per view | Open | P2 |
| UX-10 | Bulk selection exists but is invisible until hover | 16 px checkboxes, no selection bar in the measured DOM | Open | P2 |
| UX-11 | Thread rows carry no avatar/identity anchor | Row = checkbox, alias chip, subject, time; sender name appears only inside the thread | Open | P2 |
| UX-12 | Diagnostics/Storage/Deliverability rendered `Unauthorized` | Audit at 03:32, both widths, 6 broken checks | Closed — three authed helpers added; verified rendering 50 messages / 33.3 KB | — |
| UX-13 | From row wrapped to five lines and buried the body | Audit at 1200×900, editor 24 px under a 57 px footer | Closed — one scrollable row; editor 115 px | — |
| UX-14 | Two identical `All mail` pills | Audit, both widths | Closed — synthetic pill gated when a real mailbox has that name | — |
| UX-15 | `/sw.js` answered with HTML, worker never registered | Audit, MIME error each load | Closed — passthrough worker, door exempt; 0 console errors | — |
| UX-16 | `to <alias>` line hidden on phones | `EmailView.jsx`, `max-sm:hidden` | Closed — line renders at 390 | — |
| UX-17 | Alias counter missed locally-sent mail | Diagnostics showed `received: 0` after two deliveries | Closed — both send paths bump; reconciled from arrivals | — |
| UX-18 | A message too large for a list blanked the inbox | 39 MB bulk for 12 messages | Closed — 512 KB cap, `Large message (N MB)` row, 39 MB to 16 KB | — |
| UX-19 | Settings is one 23-section scroll with a 23-item index | `Settings.jsx`; nav measured at both widths | Open | P6 |
| UX-20 | Nothing tells you the trash will empty itself | Retention sweep exists server-side; no banner in Trash | Open | P5 |
| UX-21 | No skeleton or stable layout while the list loads | Empty screen until the list resolves | Open | P8 |

Thirteen of the fourteen non-ok checks in that report are closed. The one that remains is UX-08 (single-alias From row). UX-06 comes from this session's own measurement, not from that report.

---

## 5. Corrections

This session made claims that measurement disproved. They are recorded here so they are not re-derived.

| Claimed | What inspection showed | New reading |
|---|---|---|
| "Other accounts' mail was being served to this account" | A message's uid packs the account it was created for, which is not the account it was delivered to; the 30 MB message was the owner's own | The index plus file existence is the visibility rule; ownership-by-uid was removed |
| "The mailbox holds 153 messages" | 142 of those ids had no file on disk | Counts now come from `core::inbox`, and a boot prune removes ids without files |
| "Aliases were failing to deliver" (twice) | The mail was in the trash, trashed by the owner's own VPN session | Check `trash.json` and the trash endpoint log before touching delivery |
| "Messages were lost on restart" | The reconciler was re-adding sent copies, which boot detaches on purpose | Repair tools must skip `sent_emails` |

The general lesson, written into the mail skill: **the artifact is right when a counter disagrees with it.**

---

## 6. Design principles

1. **One inbox, labelled.** Every address delivers here. An alias is a label on a message and a way to reply, never a separate destination. The UI must never make a person hunt through a list of addresses to find their mail.
2. **A view is a lens, not a folder.** Switching views changes what is listed; it never moves, hides permanently or duplicates mail. The empty state must say which lens is active and how to widen it.
3. **Nothing irreversible without a deliberate act.** Delete is reversible for the retention window. Empty trash and delete account require re-entering the password. Every destructive control is visually distinct and never adjacent to Reply.
4. **The list is for scanning; the reader is for reading.** Rows carry identity, subject, alias and time — four facts, no more. Bodies load on open.
5. **Phone is the primary canvas.** Every layout is designed at 390×844 first; the desktop is the same system with a second column, not a different product.
6. **Speed is a feature with a number.** 1.4 MB before first paint is a defect, not a cost of doing business.
7. **The server never lies to the screen.** Counts, badges and empty states are computed from the same rule the list uses (`core::inbox`). If a number and a list disagree, the list wins and the number is a bug.

---

## 7. Information architecture

### 7.1 Shell

```
+--------------------------------------------------------------+
| Top bar: search · account · views (pills) · refresh           |
+---------+----------------------------------------------------+
| Rail    |  List (threads)          |  Reader (thread)        |
| Inbox   |  sender · alias · subj   |  header, alias line,    |
| Starred |  preview · time          |  messages, actions      |
| Sent    |                          |                         |
| Drafts  |                          |                         |
| Junk    |                          |                         |
| Trash   |                          |                         |
| Views   |                          |                         |
+---------+--------------------------+-------------------------+
```

Three columns at ≥1024 px; two at 768–1023 (rail collapses to icons); one at <768 with the reader as a full-screen push and the rail as a drawer.

### 7.2 Navigation model

| Level | Element | Behaviour |
|---|---|---|
| 1 | Folders | Inbox, Starred, Sent, Drafts, Junk, Trash. One selected at a time; Trash and Junk show a count |
| 1 | Views | User-named filters above folders; one selected at a time; selecting a view does not change the folder |
| 2 | Search | Overrides folder and view; shows the query as a removable chip and the scope it searched |
| 3 | Thread | Selecting a row opens the reader; on phone it is a full-screen push with a back affordance |

Rules that fall out of the server model and must be visible in the UI:

- An address may belong to many views; the mailbox editor says "also listed elsewhere" and never disables the checkbox.
- Creating an address never creates or edits a view. The alias form must say so in one line.
- With no view selected, the list shows everything in the folder.

### 7.3 Screen inventory

| # | Screen | Route | Exists today |
|---|---|---|---|
| 1 | Login | `/login` | yes |
| 2 | Setup | `/setup` | yes |
| 3 | Reset password | `/reset` | yes |
| 4 | Recover account | `/recover` | yes |
| 5 | Unlock (key) | modal on `/` | yes |
| 6 | Inbox / folder list | `/` | yes |
| 7 | Reader / thread | `/` (detail column) | yes |
| 8 | Compose | sheet (phone), dock (desktop) | yes |
| 9 | Search results | `/` with query | yes |
| 10 | Settings | `/settings` 23 sections | yes |
| 11 | Admin console | `/admin` | yes |
| 12 | Offline / install | service worker | partial |

---

## 8. Design system

### 8.1 Tokens

| Token | Value | Use |
|---|---|---|
| `--ink-1` | `#0f1210` on light, `#e8ece7` on dark | Primary text |
| `--ink-2` | 78% of ink-1 | Secondary text |
| `--ink-3` | 58% | Meta, timestamps |
| `--ink-4` | 42% | Disabled, placeholders |
| `--line` | 12% of ink-1 | Hairlines and dividers |
| `--card` | surface + 1 step | Panels, rows on hover |
| `--primary` | moss green | Primary action, selected state |
| `--destructive` | clay red | Delete family only |
| Type scale | 11 / 12.5 / 14 / 16 / 18 / 24 / 32 | 11 only for chips and legal; body is 14 |
| Line height | 1.45 body, 1.2 headings | — |
| Spacing | 4 / 8 / 12 / 16 / 24 / 32 / 48 | 4 px grid |
| Radius | 8 (controls), 12 (cards), 999 (pills) | — |
| Motion | 120 ms micro, 180 ms layout, 240 ms sheet | `prefers-reduced-motion` sets all to 0 |
| Elevation | 0 flat, 1 hairline + shadow 0 1 2, 2 sheet shadow 0 8 24 | — |
| Focus | 2 px ring, 2 px offset, `:focus-visible` only | Never removed |

### 8.2 Component inventory (target)

| Component | States | Notes |
|---|---|---|
| Thread row | unread, read, selected, hover, dragging | 3 lines max; sender + alias chip + time on line 1; subject line 2; preview line 3 |
| Alias chip | default, overflow (abbreviated with full address in `title`) | 10.5 px currently; becomes 11 px with 4 px vertical padding |
| Checkbox | unchecked, checked, indeterminate, disabled | 16 px visual, 44 px hit area via padded label |
| Pill (view) | idle, active, overflow (scroll) | 44 px minimum height |
| Button | primary, secondary, ghost, destructive, disabled, busy | 44 px phone, 36 px desktop, 32 px only in dense toolbars |
| Field | idle, focus, error, disabled, with hint | Error text never colour-only |
| Sheet (phone) | closed, dragging, half, full | One sheet at a time |
| Toast | info, success, undo, error | Undo appears for destructive actions for 10 s |
| Skeleton | row, reader, panel | Same heights as the real content |
| Empty state | first-use, filtered, error | Art plus one sentence plus one action |

---

## 9. Screen specifications

### 9.1 Login, setup, reset, recover

- Single column, max 420 px, vertically centred on desktop, top-aligned on phone.
- Fields 44 px; primary action full width; password reveal toggle; Caps Lock notice.
- Errors are inline under the field and announced (`aria-live="polite"`).
- Recovery is a first-class link, not a footnote: "Forgot your password? Use a recovery key."
- Pass criteria: 0 fields under 44 px; error text meets AA contrast; submitting with Enter works.

### 9.2 Unlock

- The private key is unlocked with the password once per session; the modal states what unlocking enables and that it is per-device.
- Wrong password: inline error, no lockout of the app shell (the shell can still show metadata).
- Pass criteria: keyboard focus lands in the field; Escape closes; the modal is inert to background scroll.

### 9.3 Inbox list (phone)

- Header: search field, view pills (horizontal scroll), folder name.
- Row anatomy: unread dot, sender (ellipsis), alias chip, time (right), subject, preview (2 lines), attachment paperclip.
- Swipe left: Trash with undo toast. Swipe right: Star. Both must be reachable by a visible control too.
- Selection: long-press enters selection mode; the bar shows count and actions; checkboxes get a 44 px hit area.
- Pull to refresh; skeleton rows on first load and on view switch.
- Pass criteria: 44 px minimum on every control at 390; no row taller than 88 px; unread count visible in the top bar; empty state names the active view.

### 9.4 Inbox list (desktop)

- Three columns: rail 240 px, list 380–440 px, reader flexible.
- Row hover reveals quick actions (star, trash, mark read) at 32 px with 44 px hit areas.
- Keyboard: `j`/`k` move, `Enter` opens, `x` selects, `e` archives (when archiving ships), `#` deletes, `u` back to list, `/` focuses search.
- Pass criteria: 0 controls under 24 px effective hit area (WCAG 2.2 minimum); 0 rows under 44 px height.

### 9.5 Reader

- Header: sender block (avatar, name, address), recipients line **including `to <alias>` at every width**, timestamp, message actions.
- Body: sanitised HTML in a sandboxed frame with remote images blocked until "show images"; plain-text alternative always available.
- Thread: collapsed older messages with a count; the newest expanded.
- Actions: Reply, Reply all, Forward, Star, Junk, Delete, More (print, download .eml, view source).
- Attachment: name, size, type icon; download with the server's size check; never auto-open.
- Pass criteria: alias line visible at 390; no horizontal scroll for a 600 px-wide HTML mail; action bar ≥44 px on phone.

### 9.6 Compose

- Phone: full-height sheet with a single scroll; From chips on their own row (single scrollable line), To/Cc/Bcc, Subject, body, attachments, Send.
- Desktop: docked bottom-right, 560×520 minimum, resizable; body min-height 240 px.
- From: shown whenever the account has more than one address **or the reply arrived at an alias** (closes UX-08); the chip names the address, not just the label.
- Recipients: chips with validity state; unknown local recipients warn "this address does not exist here" before sending (server already knows).
- Drafts: autosave every 2 s of idle, restored on reopen, listed in Drafts.
- Attachments: size shown per file; total against the server cap; oversize blocked client-side with the real number.
- Send states: idle, sending (button busy), sent (toast with Undo to recall only if unsent), failed (keeps the draft, names the reason).
- Pass criteria: Send ≥44 px at both widths; body ≥200 px at 1200; From visible for a single-alias reply; no element clipped at 390.

### 9.7 Views (mailboxes) editor

- List of views with name and address count; create, rename, delete.
- Address picker: checkbox list of the account's addresses; an address already in another view shows "also listed elsewhere" and **stays selectable**.
- Copy states the model: "A view is a filter. Mail is never moved."
- Pass criteria: creating a view whose address is already listed elsewhere returns success (server 200 today); the picker never disables a checkbox.

### 9.8 Addresses (aliases)

- Table: address, label, received, status (on/off), actions.
- Create flow: local part, label, optional "file as junk" (bait), and a preview line "Delivers to tibs@ — appears in your inbox and can be added to any view."
- Toggle off shows what stops (delivery refused) and that past mail stays.
- Delete asks for confirmation and states that past mail remains readable.
- Pass criteria: counter equals arrivals (server truth); the create form never silently edits a view.

### 9.9 Trash and Junk

- Trash: banner "Messages here are deleted for good after N days" with N from the server; per-row Restore and Delete forever; Empty trash requires the password.
- Junk: banner explaining the filter, per-row "not junk" which moves to Inbox and trains the filter.
- Pass criteria: retention days come from the API, not hard-coded; Empty trash surfaces the password prompt and a failure toast.

### 9.10 Search

- Scope chip: All, Inbox, a view, a folder.
- Results grouped by thread with match highlighting; "no results" suggests widening scope.
- Server-side search only over fields the server can see (sender, subject, dates); body search is a separate decision (E2EE bodies are not searchable server-side).
- Pass criteria: result count matches rows; clearing the query restores the previous folder and view.

### 9.11 Settings

Regroup 23 sections into five groups, each with a short description and the section index becoming a grouped list, not a 23-item strip.

| Group | Sections |
|---|---|
| Account | Account, Profile, Password, Two-factor, Security keys, Sessions |
| Mail | Addresses, Views, Notifications, Appearance |
| Privacy and security | Encryption keys, Post-quantum, Deletion log, Recovery |
| Server and mailbox | Mail settings, Diagnostics, Storage, Deliverability |
| Data | Export, Import, Delete account |

- Two clicks maximum from Settings to any section.
- Diagnostics is the status page: messages, addresses with received counts, views with counts, and the last consistency check result.
- Pass criteria: 5 groups; ≤2 clicks to any section at both widths; no section renders an error state for a live session.

### 9.12 Admin console

- Accounts list with message counts, last login, role; user detail with the diagnostics view; mailbox rows with counts and junk/trash excluded the same way the inbox excludes them.
- Pass criteria: admin counts equal the user's own view count for the same account (0 tolerance).

### 9.13 Notifications and PWA

- Permission requested only after an explicit action ("Notify me about new mail"), never on load.
- Notification text: sender and subject only when the key is unlocked; otherwise sender only.
- Install prompt after the second visit; offline state shows cached metadata and a banner that bodies need the network.
- Pass criteria: 0 permission prompts on first load; offline banner appears within 3 s of going offline.

### 9.14 Offline and failure states

Every screen ships four states: loading (skeleton), empty (first use vs filtered), error (with retry), offline (cached or blocked). The audit found several screens shipping one. The pass criterion for P8 is zero screens with fewer than four.

---

## 10. State matrix

| Screen | Loading | Empty (first use) | Empty (filtered) | Error | Offline |
|---|---|---|---|---|---|
| Inbox | 6 skeleton rows | "No mail yet" + compose | "Nothing in <view>" + widen action | Banner + retry | Cached rows + banner |
| Reader | Skeleton header + 2 paragraphs | n/a | n/a | "Could not open" + retry | Blocked body notice |
| Compose | n/a | n/a | n/a | Keeps draft + reason | Draft saved locally |
| Views | Skeleton list | "No views yet" + create | n/a | Retry | Cached list |
| Addresses | Skeleton table | "No extra addresses" + create | n/a | Retry | Cached |
| Settings | Panel skeleton | n/a | n/a | Inline error per panel | Cached where possible |
| Trash | Skeleton | "Trash is empty" | n/a | Retry | Cached |

---

## 11. Accessibility

Target: **WCAG 2.2 AA**.

| Area | Rule | Measurement |
|---|---|---|
| Contrast | Body 4.5:1, large 3:1, UI components 3:1 | Sampled tokens and rendered text |
| Target size | 24×24 CSS px minimum (2.2), 44×44 for primary phone actions | Rect sweep at both widths |
| Focus | Visible ring on every focusable element; logical order; no focus traps | Keyboard-only pass |
| Names | Every icon button has an accessible name; badges are text, not colour-only | DOM inspection |
| Motion | `prefers-reduced-motion` disables transitions | Emulated media query |
| Zoom | 200% without loss of content or horizontal scroll | Viewport at 200% |
| Live regions | Toasts and send status announced politely; errors assertively | DOM + SR pass |
| Forms | Labels tied to inputs; errors described by `aria-describedby` | DOM inspection |

The keyboard map (Appendix A) is part of the contract, not a nice-to-have: `j k Enter x e # u / g i` and Escape.

---

## 12. Performance budgets

| Metric | Today | Budget | Phase |
|---|---|---|---|
| Cold transfer, phone | 465 KB encoded (1,458 KB decoded) | ≤ 600 KB encoded | P1 |
| Initial JS for the inbox route | ~1.0 MB across 20 chunks | ≤ 250 KB gzip | P1 |
| Compose chunk | 460 KB, loaded with the app | lazy, ≤ 180 KB | P1 |
| Crypto/PGP chunks | 372 KB + 392 KB | lazy behind unlock | P1 |
| LCP on a throttled 4G profile | unverified | ≤ 2.5 s | P1 |
| Time to first skeleton | unverified | ≤ 1.2 s | P1 |
| Inbox list payload (28 messages) | 16 KB | ≤ 64 KB for 50 rows | held |
| Bulk per opened message | full body | unchanged; capped at 512 KB inline | held |

Method: Playwright against the deployed site with a fixed viewport, cold cache and the network throttled to Fast 3G for LCP; byte counts from response bodies, not from the build directory.

---

## 13. Copy and dangerous actions

| Action | Confirmation | Copy |
|---|---|---|
| Delete a message | None; undo toast 10 s | "Moved to Trash. Undo" |
| Delete forever | One dialog | "Delete this message for good? This cannot be undone." |
| Empty trash | Password re-entry | "Empty Trash? N messages will be deleted for good. They cannot be recovered." |
| Delete a view | One dialog | "Delete the view 'Work'? The mail stays; only the filter goes." |
| Delete an address | One dialog | "Stop receiving mail at support@? Mail already received stays readable." |
| Delete account | Password re-entry + typed confirmation | "This deletes the mailbox, the keys and every message. It cannot be undone." |

Voice: second person, present tense, no exclamation marks, never blame the user, name the consequence in the same sentence as the action. Errors say what happened, why, and the one next step.

---

## 14. Layout rules

| Breakpoint | Shell | List | Reader | Compose |
|---|---|---|---|---|
| < 640 | drawer + top bar | full width | full-screen push | full-height sheet |
| 640–1023 | icon rail | 45% | 55% overlay | docked, resizable |
| ≥ 1024 | 240 px rail | 380–440 px | flexible | docked 560×520 |

- No horizontal scroll at any width; long tokens (addresses, subjects) ellipsis with `title`.
- Sticky headers only in the list and the reader, never both at once.
- Safe areas respected on iOS (bottom inset above the home bar).

---

## 15. Quality gates

The harness exists (`audit-alias.mjs`); it becomes a gate with thresholds rather than a report.

| Check | Measurement | Fail threshold | Mode |
|---|---|---|---|
| Horizontal overflow | `scrollWidth-clientWidth` | > 0 px | fail |
| Tap targets | rect sweep | any < 24 px at any width; any < 44 px for phone primary actions | fail |
| Text size | computed styles | any body text < 12 px | warn |
| Console | listener | any error | fail |
| Transfer | response bodies | > 600 KB phone cold | fail (after P1) |
| Empty states | screen matrix | any screen missing a state | warn |
| Alias visibility | row inspection | alias mail absent from Inbox or its view | fail |
| Counts | API vs UI | mismatch of 1 | fail |
| Contrast | computed | < 4.5 body, < 3 large | fail |

Regression set: 390×844 and 1200×900 for Inbox, Reader, Compose, Views, Addresses, Trash, Diagnostics. The gate runs in CI on the client build and against staging on every deploy.

---

## 16. Delivery phases

Each phase ends with a number that can fail. Estimates are developer-days for one person already familiar with the codebase.

### P0 — Safety and trust (3 days)

Closes UX-01, UX-02, UX-03.

- Password re-entry for Empty trash and Delete account (server verifies the client-side hash, as password change does).
- Session list with device, first seen, last seen and a revoke action; revoking invalidates the token.
- New-network login alert (email to the account address and, for the owner, a Telegram notice).
- Destructive controls isolated: own section in the row menu, `--destructive` styling, never adjacent to Reply.
- Undo toast for delete and for junk.

Pass: emptying the trash without the password returns 401 and deletes nothing; revoking a session makes its next API call 401; a login from a new /24 produces one alert within 5 minutes; 0 destructive actions reachable with a single tap from the list.

### P1 — Performance (5 days)

Closes UX-04.

- Route-level code splitting; compose, PGP, crypto and the settings panels become lazy chunks behind interaction.
- Fonts subset and preloaded; icon set tree-shaken; no runtime Markdown or syntax highlighters in the shell.
- Service worker caches the shell only; hashed assets immutable; HTML `no-cache`.
- Measure LCP and TTFB before and after on the same throttled profile.

Pass: cold transfer ≤ 600 KB at 390; initial JS ≤ 250 KB gzip; compose chunk not requested until first open; LCP ≤ 2.5 s on Fast 3G; 0 console errors.

### P2 — Inbox list (6 days)

Closes UX-06, UX-09, UX-10, UX-11.

- Row anatomy: avatar, sender, alias chip, unread dot, time, subject, preview, attachment cue.
- Unread counts per folder and per view in the rail and pills.
- Selection mode with a sticky action bar; 44 px hit areas around 16 px checkboxes.
- Swipe actions on phone mirrored by visible controls on desktop.
- Keyboard navigation (Appendix A) with a visible focus ring.

Pass: 0 controls under 44 px at 390; 0 under 24 px at 1200; unread count visible within 300 ms of load; selection bar reachable by keyboard; rows ≤ 88 px tall.

### P3 — Reader (4 days)

- Alias line at every width; recipient disclosure; sender card.
- Threaded collapse with counts; per-message actions.
- Attachment cards with real sizes; remote images blocked with a per-message allow.
- Print stylesheet; download `.eml`.

Pass: 0 clipped headers at 390 for a 60-character subject and a 40-character address; action bar ≥ 44 px on phone; print preview contains no navigation chrome.

### P4 — Compose (5 days)

Closes UX-05, UX-08.

- Desktop dock at least 560×520 with body ≥ 200 px; Send 44 px at both widths.
- From row for multi-address accounts and always for alias replies; chips name the address.
- Recipient validation against local accounts and aliases before send.
- Draft autosave every 2 s idle with a visible saved state; restore on reopen.
- Attachment sizes and total against the server cap.

Pass: body ≥ 200 px at 1200×900; Send ≥ 44 px; From visible on a single-alias reply; a draft survives a tab close; 0 elements clipped at 390.

### P5 — Views, addresses, trash (4 days)

Closes UX-20.

- Views editor as specified in 9.7; addresses table and create flow as 9.8.
- Trash retention banner sourced from the API; restore and delete-forever per row.
- Junk "not junk" path.
- Alias counter parity with arrivals shown in Diagnostics.

Pass: an address in two views saves successfully from the UI; retention days match the API; alias counter equals arrivals for a test alias after one inbound and one local send.

### P6 — Settings architecture (4 days)

Closes UX-19.

- Five groups, grouped index, ≤ 2 clicks to any section.
- Diagnostics becomes the status page with the consistency-check result.
- Dangerous zone visually separated at the end of Account.

Pass: 5 groups; ≤ 2 clicks at both widths; 0 settings panels render an error for a signed-in session; the consistency result is present and current.

### P7 — Accessibility and type (4 days)

Closes UX-07.

- Raise all body text to ≥ 12.5 px; meta to 12 px; no 11 px outside chips.
- Contrast pass on tokens; focus rings on every focusable element.
- ARIA for toasts, selection, busy states; reduced motion honoured.
- Keyboard-only traversal of every screen.

Pass: 0 body text under 12 px; 100% of sampled pairs meet AA; every action reachable by keyboard; reduced motion yields 0 transitions; 200% zoom with no horizontal scroll.

### P8 — States, motion, brand (4 days)

Closes UX-21.

- Skeletons for list, reader and panels with matching heights.
- Empty states for first use vs filtered, each with one action and art ≤ 40 KB.
- Sheet and list transitions at the motion tokens; one sheet at a time.
- PWA install prompt after the second visit; offline banner.

Pass: every screen in section 10 has four states; 0 layout shift on list load (CLS ≤ 0.1); each empty-state asset ≤ 40 KB; offline banner within 3 s.

**Total: 35 developer-days across nine phases.** P0–P4 are the minimum shippable arc; P5–P8 are the finish.

---

## 17. Sequencing, dependencies and risk

| Phase | Depends on | Blocks |
|---|---|---|
| P0 | session store (exists), password hash check (exists) | nothing — can ship first |
| P1 | build config | P8 (skeletons need the shell fast) |
| P2 | unread counts API (exists via flags) | P3 (reader actions reuse the row actions) |
| P3 | P2 selection model | P4 (reply prefill) |
| P4 | alias routing (exists) | P5 (drafts in views) |
| P5 | `core::inbox` counts (exists) | P6 (diagnostics content) |
| P6 | P5 address table | — |
| P7 | design tokens | P8 motion |
| P8 | P1, P7 | — |

Risks:

| Risk | Likelihood | Mitigation |
|---|---|---|
| Bundle splitting breaks the single-file deploy | medium | keep the same `dist` publish step; the gate asserts the asset manifest |
| Password re-entry blocks a legitimate empty-trash on a device without the key | medium | verify against the stored hash, not the key; fall back to a typed confirmation if the hash is absent |
| Contrast changes break the brand look | low | token-level change with a rendered before/after at both themes |
| More states per screen slows delivery | medium | skeletons are one component with variants, not one per screen |
| Playwright gate fails on third-party fonts | low | self-hosted fonts only |

---

## 18. Decisions this plan makes and refuses

- **One inbox, labelled** — no per-address inboxes, ever. The identity of an address lives in the chip, the reader line and the From field.
- **Views are filters** — the mailbox editor may not enforce exclusivity, and creating an address never edits a view.
- **Bodies load on open** — the list never ships a body over 512 KB, and opening one is an explicit fetch.
- **Destructive actions require the password** — at least Empty trash and Delete account. This plan refuses the "type DELETE" convention alone, because typing a word proves nothing about who is at the keyboard.
- **The list is not a data table** — no sortable columns, no density beyond three steps, no inline editing.
- **No infinite scroll without a count** — the list pages with a visible total.
- **This plan will not ship a screen whose empty state says "0"** — an empty state names the reason.
- **No modal on top of a modal**; a sheet is dismissed before another opens.
- **No new backend endpoints in P0–P6.** Six of the twenty features listed in section 16 need one, and those are deferred to the phases that name them (new-network alert needs a login-event store; retention days need an API field; unread counts may need one aggregate call).

---

## 19. Open questions for the owner

1. **Trash retention**: the server sweeps; the UI needs a number. 30 days, 60, or never?
2. **Push notifications**: in-scope for P8, or email-only until the app is installed widely?
3. **Search scope**: sender/subject/date only (server-visible), or body search inside the client after unlock (slower, but complete)?
4. **Admin console exposure**: keep it behind the existing role gate only, or require a second factor for its destructive actions?

Everything else in this document is decided; these four change scope, not direction.

---

## Appendix A — Keyboard map

| Key | Action |
|---|---|
| `j` / `k` | Next / previous thread |
| `Enter` | Open thread |
| `Escape` | Close reader or dismiss the topmost layer |
| `x` | Toggle selection |
| `#` | Delete (to Trash) |
| `u` | Back to the list |
| `/` | Focus search |
| `c` | Compose |
| `r` | Reply |
| `a` | Reply all |
| `f` | Forward |
| `g` then `i` | Go to Inbox |
| `g` then `t` | Go to Trash |
| `?` | Show this map |

## Appendix B — Glossary

| Term | Meaning |
|---|---|
| Address | A local part at the domain that delivers into an account (`support@`) |
| Alias | An address that is not an account but delivers to one |
| View | A named filter over addresses; called "mailbox" in the UI copy for familiarity |
| Arrival | The record of which address a message came through |
| Index | The per-account list of message ids (`emailIds`) |
| Oversize | A message whose body is withheld from a list because it exceeds 512 KB |

## Appendix C — Change log of this document

| Change |
|---|
| First revision, 28 Nov 2026. Facts measured; 21 defects, 7 closed and 14 open; nine phases with numeric pass criteria. |
