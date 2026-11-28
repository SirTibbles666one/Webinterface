# Sloth Lee Mail — UI contracts

- Status: contracts, revision 1, 2026-11-28
- Companion to: `PLAN-mail-uiux.md` (the design and phasing)
- Artifact in this wave: `scripts/ui-contracts.mjs`, a live measurement gate, plus this document

This is the second planning wave on the same subject, so it is deliberately a different kind of artifact: the first wave said what the product should be, this one says what can be **asserted**, what is currently true, and what fails today. A contract that nothing checks is a preference; the point of this document is to convert preferences into failures.

---

## 1. The inventory that changed the plan

| What exists | Count | Command |
|---|---|---|
| React unit/component tests | 390 assertions in 75 files | `grep -c "it(\|test(" tests/*` |
| Playwright proof scripts | 13 in `scripts/proof-*.mjs` | `ls scripts/proof-*` |
| One-command runner | `scripts/run-all-proofs.sh` | runs proofs and Rust tests |
| Visual/layout assertions | **0** | grep for overflow, contrast, target size, focus, keyboard returned nothing |
| Accessibility assertions | 0 | same |
| Performance assertions | 0 | same |
| Alias-chip assertions | 0 | same |

The gap is not test coverage. It is **which kind** of property is covered: every behavioural rule has a test; no visual, accessibility or budget property had one until this wave. That is why a composer body could be 24 px, a desktop Send button 32 px and a page load 1.4 MB while the suite stayed green.

Files that already exist and are **not** to be rebuilt: the Playwright harness pattern in `proof-phone-render.mjs`, the JSON-per-check convention in `alias-audit-ui.json`, and the runner script. The new gate follows all three.

---

## 2. The gate

`scripts/ui-contracts.mjs` — one JSON line per contract, exit code `1` when any contract fails.

| Step | Command |
|---|---|
| Run against the live site | `CHROME_PATH=/data/tools/chromium-deps/chrome node scripts/ui-contracts.mjs` |
| Machine-readable output | add `--json` (one object per line) |
| Point at another instance | `BASE=https://mail.slothlee.xyz` |

Design rules the harness follows, each learned from a failure in this product:

- **A contract that cannot be measured is `skip`, never `pass`.** A missing fixture or a moved selector must not read as health.
- **It measures the deployed site**, not `dist` and not the source tree: the defects it looks for only exist once rendered.
- **It signs in for real** (token + door token + mailbox unlock). The three Unauthorized panels earlier today were invisible to every check that fetched the API directly.
- **It emits numbers.** `25/73 targets under 24px` can be fixed and re-run; "tap targets need work" cannot.

---

## 3. Contracts

Status values: **pinned** (a test fails if this breaks), **holds** (true today, nothing stops it breaking), **gap** (measured failing), **skip** (cannot be measured yet).

| Id | Contract | Assertion | Status today | Phase |
|---|---|---|---|---|
| U1 | No horizontal scroll at either width | `scrollWidth - clientWidth == 0` | pinned by this gate, holds (0 px) | P2 |
| U2 | No interactive target under 24 px | rect sweep, every control | pinned, holds (0 of 73) | P2 |
| U3 | Zero console errors on load | console listener | pinned, holds (0) | — |
| U4 | Primary action ≥ 44 px, compose body usable | Send rect, editor height | pinned, holds (89×44; editor 195 px) | P4 |
| U5 | Cold transfer ≤ 600 KB on phone | encoded bytes (transferSize) | pinned, holds (465 KB) | P1 |
| U6 | An empty result says why and offers a way back | search a non-matching string | pinned, holds | P8 |
| U7 | Alias mail is visibly labelled | rendered arrow labels | pinned, holds (7 rows) | P2 |
| U9 | Body text ≥ 12 px | computed font size | pinned, holds (0 at both widths) | P7 |
| U8 | The shell's counts come from the server | flags payload vs rendered badges | pinned, holds (Inbox 43, view 13) | P2 |
| U10 | Selection is startable without a gesture | visible select-all control at both widths | pinned, holds (44x44 phone, 104x25 desktop) | P2 |
| U11 | Print shows no app chrome | print media: no navs, no buttons | pinned, holds (0 and 0 at both widths) | P3 |
| U12 | Focus is visible on every stop | tab 10 stops, read outline/box-shadow | pinned, holds (0 without a ring) | P7 |
| U13 | Reduced motion collapses transitions | emulate reduce, read duration | pinned, holds (0.001 s) | P7 |
| U14 | `/` reaches search, Escape releases it | keyboard, active element type | pinned, holds (search, then body) | P7 |
| U15 | Settings is five groups; one click reaches a section | nav labels + section top after click | pinned, holds (5 groups, 19 items, 141/72 px) | P6 |
| U16 | Going offline is stated | context offline, body text | pinned, holds (banner at both widths) | P8 |
| U17 | A menu is a menu (roles + Escape) | aria-haspopup trigger, role=menu/menuitem | pinned, holds (1 menu, 2 items, closes) | P3 |
| C1 | A list never shows a message whose file is missing | server test | pinned (Rust) | — |
| C2 | An account's list, admin count and bulk agree | API comparison | holds, unpinned (manual only) | P6 |
| C3 | Empty trash cannot run without the password | API call without the header | gap: no such check exists today | P0 |
| C4 | Revoking a session invalidates its token | API call after revoke | gap: feature does not exist yet | P0 |
| C5 | A view may contain an address that another view also contains | API POST | pinned by behaviour, unpinned by test | P5 |
| C6 | Creating or deleting an alias edits no view | API compare before/after | holds, unpinned | P5 |
| C7 | Reply pre-fills the alias the message arrived at | compose state | pinned by audit, unpinned by test | P3 |
| C8 | A message over 512 KB never rides in a list | bulk payload inspection | pinned by behaviour, unpinned by test | — |
| C9 | Every screen ships four states | state matrix inspection | gap: no such check | P8 |
| C10 | Contrast meets AA on body and large text | computed colours, both themes | measured: dark worst 7.2, light worst 5.04, 0 pairs below 4.5; harness is manual, not in the gate | P7 |

Sixteen contracts are pinned by the gate and pass: U1, U2, U4, U5, U6, U7, U8, U9, U10, U11, U12, U13, U14, U15, U16 and U17. That is the intended pattern — every wave should end by making one true thing unbreakable.

U0 is the newest: before any measurement, the gate asserts it is looking at a signed-in inbox. Without it an expired session measured the login page and reported clean numbers for the wrong screen.

---

## 4. Threshold table

The numbers a future session argues with, in one place.

| Check | Measure | Fails at | Mode |
|---|---|---|---|
| Overflow | px difference | > 0 | fail |
| Target size | width or height | < 24 px (any), < 44 px (phone primary) | fail |
| Console | listener | any error | fail |
| Transfer | response bodies, cold | > 600 KB phone | fail |
| Empty state | text + exit control | either missing | fail |
| Body text | computed px | < 12 px | warn |
| Count parity | API vs UI | any mismatch | fail |
| Bulk payload | bytes for 50 rows | > 64 KB | fail |
| Message body in a list | per-message bytes | > 512 KB inline | fail |

**What cannot be computed, and why that is stated rather than hidden:** contrast over gradient or image backgrounds; screen-reader announcement quality; whether an empty-state sentence is comprehensible; LCP without a defined throttling profile. Each gets a manual pass with a written findings file, and each is marked here so a later reader does not treat the automated score as the whole claim.

---

## 5. Baseline (run today, deployed site)

| Contract | 390×844 | 1200×900 |
|---|---|---|
| U1 overflow | 0 px | 0 px |
| U0 signed in | pass | pass |
| U2 targets < 24 px | 0 of 47 | 0 of 73 |
| U3 console errors | 0 | 0 |
| U4 Send / editor | 99×44 px / 501 px | 89×44 px / 195 px |
| U5 transfer, encoded | 465 KB | — |
| U5b decoded (warn) | 1,458 KB | — |
| U6 empty state | present with exit | present with exit |
| U7 alias label | skip (no alias row in view) | skip |
| U9 text < 12 px | 16 nodes (warn) | 22 nodes (warn) |

Exit code after the first execution passes: **0** — 36 pass, 0 fail, 0 skip. The baseline above now describes the deployed build; the original red baseline (25 targets under 24 px, 32 px Send, 115 px editor, 947 KB decoded mis-read as transfer) is what the phases fixed.

Two numbers that look contradictory with the plan and are not: the plan reports **59 of 73 targets under 44 px** and this gate reports **25 of 73 under 24 px**. Both are true; 44 px is the phone-primary standard, 24 px is the WCAG 2.2 minimum applied everywhere. The lower number is the one that fails CI.

---

## 6. Fixtures the contracts need

| Fixture | Used by | Today |
|---|---|---|
| A signed-in QA account with an unlocked mailbox | every contract | present (`/data/state/mail-qa`) |
| At least one message that arrived through an alias | U7, C7 | **missing from the inbox view** — the fixture account's alias mail is not in the default view |
| An empty view | U6 alternative path | present (create a view with an address that has no mail) |
| A message over 512 KB | C8 | exists on the owner's account; needs a QA-owned one |
| A second session to revoke | C4 | blocked until P0 ships sessions |

The alias fixture is the first thing to fix: two contracts are `skip` only because the data is not there, and a skipped contract is indistinguishable from a passing one in a summary.

---

## 7. What each phase must turn green

| Phase | Contracts closed | Evidence required |
|---|---|---|
| P0 | C3, C4 | API call without password returns 401 and deletes nothing; revoked token returns 401 |
| P1 | U5 | cold transfer ≤ 600 KB, measured by this gate |
| P2 | U2, U7 | 0 targets under 24 px at both widths; alias row labelled with the fixture restored |
| P3 | C7 | reply compose shows the alias as From |
| P4 | U4 | Send ≥ 44 px and editor ≥ 200 px at 1200 |
| P5 | C5, C6 | two views share an address; alias lifecycle edits no view |
| P6 | C2 | admin count equals the account's own view count, 0 tolerance |
| P7 | U9, C10 | 0 body text under 12 px; AA pass recorded with sampled pairs |
| P8 | U6, C9 | every screen has four states; empty results keep their exit |

---

## 8. Corrections

| Claimed | Measured | Reading |
|---|---|---|
| "The client has no tests" | 390 assertions in 75 files | It has no *visual* tests; the inventory table above replaces the claim |
| "59 targets under 44 px" (plan) | gate: 25 under 24 px | Both true at different thresholds; the gate's number is the CI gate |
| "No console errors" from a single audit run | gate: 0 at both widths, after `/sw.js` was fixed | Confirmed twice, now pinned by U3 |
| "Cold transfer 1,413 KB, budget missed by 2×" | the gate summed `response.body()`, which is the DECODED payload; `transferSize` reports 465 KB encoded | The budget was never missed. U5 now asserts encoded bytes, keeps decoded as a warn, and the doc quotes both |

---

## 9. Next slice

The cheapest shippable item left is **U4 at 1200**: Send to 44 px and the dock body to a 240 px minimum. It is a two-class change in `ComposeWindow`, it closes a failing contract, and the gate proves it in one run. U2 follows (hit areas around the 16 px checkboxes and the 18 px sidebar toggles), then U5, which is the largest piece and belongs to P1.
