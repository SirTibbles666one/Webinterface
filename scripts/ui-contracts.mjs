#!/usr/bin/env node
/**
 * ui-contracts.mjs — the layout, accessibility and budget contracts for the mail client.
 *
 * The product already has 390 React tests; none of them can see a tap target 16 px wide, a page
 * that scrolls sideways, a composer whose body is 115 px, or a load that ships 1.4 MB. Those are
 * measured here, against the deployed site with a real signed-in session, at two widths.
 *
 * Each contract prints one JSON line and the process exits non-zero if any FAILS. A contract that
 * cannot be measured (missing fixture, missing route) is SKIP with the reason — never a pass, because
 * a suite that treats "could not look" as "fine" is the failure mode this file exists to prevent.
 *
 *   node scripts/ui-contracts.mjs                    # live site, QA account
 *   node scripts/ui-contracts.mjs --json             # one JSON object per line, no prose
 *   BASE=https://mail.slothlee.xyz node scripts/ui-contracts.mjs
 *
 * Credentials: /data/state/mail-qa/{token.txt,door-token.txt,qa.json}. Nothing is written back to
 * the account; the harness only reads.
 */
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const BASE = process.env.BASE || 'https://mail.slothlee.xyz';
const CHROME = process.env.CHROME_PATH || '/data/tools/chromium-deps/chrome';
const QA = '/data/state/mail-qa';
const JSON_ONLY = process.argv.includes('--json');

// Budgets. The phone number is the one a person on 4G actually pays; today's value is in the plan.
const BUDGETS = { transfer_kb_phone: 600, min_target_px: 24, primary_target_px: 44, body_text_px: 12 };

const results = [];
function record(id, verdict, value, evidence) {
  results.push({ id, verdict, value, evidence });
  if (!JSON_ONLY) {
    const mark = { pass: ' ok ', fail: 'FAIL', warn: 'warn', skip: 'skip' }[verdict];
    console.log(`[${mark}] ${id}  ${value}  ${evidence}`);
  }
}

async function session(browser, width, height) {
  const token = readFileSync(`${QA}/token.txt`, 'utf8').trim();
  const door = readFileSync(`${QA}/door-token.txt`, 'utf8').trim();
  const pw = JSON.parse(readFileSync(`${QA}/qa.json`, 'utf8')).password;
  const ctx = await browser.newContext({ viewport: { width, height }, extraHTTPHeaders: { 'x-door-machine': door } });
  const page = await ctx.newPage();
  const errors = [];
  let decoded = 0;
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 120)); });
  // Do not sum response bodies: body() returns the DECODED payload, so 1.4 MB of JavaScript counted as
  // 1.4 MB of transfer when the wire carried 464 KB. performance entries report transferSize (encoded).
  page.on('response', async (r) => { try { decoded += (await r.body()).length; } catch { /* redirects have no body */ } });
  await page.addInitScript(({ t }) => localStorage.setItem('openneutron', JSON.stringify({ token: t, username: 'qa' })), { t: token });
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const pin = page.locator('input[type=password]').first();
  if (await pin.count()) { await pin.fill(pw); await pin.press('Enter'); await page.waitForTimeout(4000); }
  await page.waitForTimeout(2500);
  return { ctx, page, errors, decoded };
}

const measure = (page) => page.evaluate(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const nodes = [...document.querySelectorAll('button,a,[role=button],input[type=checkbox],select')].filter(vis);
  const targets = nodes.map((e) => {
    const r = e.getBoundingClientRect();
    return { name: (e.innerText || e.getAttribute('aria-label') || e.tagName).trim().slice(0, 30), w: Math.round(r.width), h: Math.round(r.height) };
  });
  const tiny = [...document.querySelectorAll('p,span,div,li')].filter(vis).filter((e) => {
    const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 3);
    return own && parseFloat(getComputedStyle(e).fontSize) < 12;
  }).length;
  return {
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    targets,
    tiny,
    // The arrow sits inside the chip, beside the address, so counting elements that *begin* with it
    // missed every row. What the contract asserts is that alias labelling is on screen at all.
    aliasRows: ((document.body.innerText || '').match(/→/g) || []).length,
  };
});

const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
for (const [w, h] of [[390, 844], [1200, 900]]) {
  const { ctx, page, errors, decoded } = await session(browser, w, h);

  // A session that has expired lands on /login, and every measurement after that reads the sign-in
  // page while looking healthy. Assert the screen before trusting anything it says.
  const signedIn = await page.evaluate(() => {
    const body = document.body.innerText || '';
    const hasCompose = /new mail|write a message|new message/i.test(body);
    const hasPassword = [...document.querySelectorAll('input[type=password]')].some((i) => i.offsetParent !== null);
    return hasCompose && !hasPassword;
  });
  if (!signedIn) {
    record(`U0.${w}`, 'fail', 'not signed in', 'session expired: measurements below are the login page');
    await ctx.close();
    continue;
  }
  record(`U0.${w}`, 'pass', 'signed in', 'inbox rendered with a compose control, no password field');

  // U17 — a menu is a menu: role=menu/menuitem for the screen reader, Escape to close. Whichever
  // Radix menu this surface offers (account menu on desktop, message actions on a phone) — Radix
  // marks its trigger with aria-haspopup="menu".
  const menuTrigger = page.locator('button[aria-haspopup="menu"]').first();
  if (await menuTrigger.count()) {
    await menuTrigger.click();
    await page.waitForTimeout(700);
    const menuCount = await page.locator('[role=menu]').count();
    const itemCount = await page.locator('[role=menuitem]').count();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    const menuClosed = (await page.locator('[role=menu]').count()) === 0;
    record(`U17.${w}`, menuCount === 1 && itemCount >= 1 && menuClosed ? 'pass' : 'fail',
      `${menuCount} menu, ${itemCount} items, closed=${menuClosed}`, 'aria-haspopup="menu" trigger');
  } else {
    record(`U17.${w}`, 'skip', 'no menu trigger found', 'no aria-haspopup="menu" control on this surface');
  }

  const wire = await page.evaluate(() => {
    const entries = performance.getEntriesByType('resource');
    return {
      encoded: entries.reduce((sum, e) => sum + (e.transferSize || 0), 0),
      decoded: entries.reduce((sum, e) => sum + (e.decodedBodySize || 0), 0),
    };
  });
  const m = await measure(page);

  record(`U1.${w}`, m.overflow === 0 ? 'pass' : 'fail', `${m.overflow}px overflow`, 'scrollWidth minus clientWidth');
  const under24 = m.targets.filter((t) => t.w < 24 || t.h < 24);
  record(`U2.${w}`, under24.length === 0 ? 'pass' : 'fail', `${under24.length}/${m.targets.length} targets under 24px`,
    under24.slice(0, 3).map((t) => `${t.name} ${t.w}x${t.h}`).join('; ') || 'none');
  record(`U3.${w}`, errors.length === 0 ? 'pass' : 'fail', `${errors.length} console errors`, errors[0] || 'clean');
  record(`U9.${w}`, m.tiny === 0 ? 'pass' : 'warn', `${m.tiny} text nodes under 12px`, 'computed font-size, own text only');
  if (w === 390) {
    record('U5.390', wire.encoded / 1024 <= BUDGETS.transfer_kb_phone ? 'pass' : 'fail',
      `${Math.round(wire.encoded / 1024)}KB on the wire`, `budget ${BUDGETS.transfer_kb_phone}KB encoded`);
    record('U5b.390', wire.decoded / 1024 <= 2000 ? 'pass' : 'warn',
      `${Math.round(wire.decoded / 1024)}KB decoded`, 'regression signal, not a budget');
  }

  // U10 — a selection must be startable without a gesture. Long-press is a shortcut, not a control a
  // person can find, and it was the only way in on a phone until this pass.
  const selectAll = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('button')];
    const b = buttons.find((x) => /select all|clear the selection/i.test((x.innerText || '') + ' ' + (x.getAttribute('aria-label') || '')));
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  });
  record(`U10.${w}`, selectAll && selectAll.w >= 24 && selectAll.h >= 24 ? 'pass' : 'fail',
    selectAll ? `control ${selectAll.w}x${selectAll.h}` : 'no visible select-all control',
    'selection entry point without a long-press');

  // U15 — Settings is five scannable groups, and one click reaches any section. The page used to be
  // a 23-item strip; a flat list that long is a search problem wearing navigation clothes.
  await page.goto('https://mail.slothlee.xyz/settings', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const settings = await page.evaluate(() => {
    const nav = document.querySelector('nav[aria-label="Settings sections"]');
    if (!nav) return null;
    const labels = [...nav.querySelectorAll('.label, p')].map((e) => e.innerText.trim()).filter((t) => t && t.length < 24);
    return { groups: [...new Set(labels)].length, items: nav.querySelectorAll('a, button').length };
  });
  if (!settings) {
    record(`U15.${w}`, 'fail', 'no settings nav', '#/settings did not render its navigation');
  } else {
    const storage = page.getByRole('link', { name: /^Storage$/ }).first().or(page.getByRole('button', { name: /^Storage$/ }).first());
    let landed = null;
    if (await storage.count()) {
      await storage.click();
      await page.waitForTimeout(700);
      landed = await page.evaluate(() => {
        const s = document.querySelector('#storage');
        return s ? Math.round(s.getBoundingClientRect().top) : null;
      });
    }
    const ok = settings.groups === 5 && settings.items >= 15 && landed !== null && landed < 400;
    record(`U15.${w}`, ok ? 'pass' : 'fail', `${settings.groups} groups, ${settings.items} items, Storage at ${landed}px`,
      'one click must reach a section');
  }
  await page.goto('https://mail.slothlee.xyz/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);

  // U16 — going offline is stated, not silent. The list keeps showing what was fetched, so without a
  // banner an offline app looks like an empty mailbox.
  await ctx.setOffline(true);
  await page.waitForTimeout(900);
  const offlineText = await page.evaluate(() => document.body.innerText);
  await ctx.setOffline(false);
  await page.waitForTimeout(600);
  record(`U16.${w}`, /you are offline/i.test(offlineText) ? 'pass' : 'fail',
    /you are offline/i.test(offlineText) ? 'banner shown' : 'no banner while offline',
    'context.setOffline(true)');

  // U12 — focus is visible on every stop. A focus ring that exists on inputs but not on buttons is
  // the common half-implementation; tabbing is the only way to see it.
  await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => {});
  const rings = [];
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const cs = getComputedStyle(el);
      return { ring: (parseFloat(cs.outlineWidth) || 0) > 0 || (cs.boxShadow && cs.boxShadow !== 'none') };
    });
    if (info) rings.push(info);
  }
  const noRing = rings.filter((r) => !r.ring).length;
  record(`U12.${w}`, rings.length > 0 && noRing === 0 ? 'pass' : 'fail', `${rings.length} stops, ${noRing} without a ring`, 'tab through the shell');

  // U13 — reduced motion collapses transitions to nothing.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(200);
  const motion = await page.evaluate(() => {
    const el = document.querySelector('button');
    return el ? parseFloat(getComputedStyle(el).transitionDuration) : null;
  });
  await page.emulateMedia({ reducedMotion: null });
  record(`U13.${w}`, motion !== null && motion <= 0.01 ? 'pass' : 'fail', `transition ${motion}s`, 'prefers-reduced-motion: reduce');

  // U14 — "/" reaches search and Escape gives focus back.
  await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => {});
  await page.keyboard.press('/');
  await page.waitForTimeout(300);
  const slash = await page.evaluate(() => document.activeElement?.getAttribute('type'));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  record(`U14.${w}`, slash === 'search' ? 'pass' : 'fail', `slash focused ${slash || 'nothing'}`, 'keyboard shortcut and its exit');

  // U8 — the number in the shell comes from the server, not from the page of ids this tab fetched.
  const counts = await page.evaluate(async () => {
    const raw = localStorage.getItem('openneutron');
    if (!raw) return null;
    const token = JSON.parse(raw).token;
    const r = await fetch('/api/email/flags', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: '{}' });
    if (!r.ok) return null;
    return (await r.json()).counts ?? null;
  });
  if (!counts) {
    record(`U8.${w}`, 'fail', 'no counts from the server', '/api/email/flags returned none');
  } else {
    const shell = await page.evaluate(() => {
      const inbox = [...document.querySelectorAll('nav[aria-label=Folders] button')].find((b) => /inbox/i.test(b.innerText));
      const pills = [...document.querySelectorAll('nav[aria-label=Mailboxes] button')].map((b) => b.innerText.replace(/\n/g, ' '));
      return { inbox: inbox?.innerText ?? '', pills };
    });
    const showsInbox = shell.inbox.includes(String(counts.inbox.unread));
    const view = counts.views?.[0];
    const showsView = !view || shell.pills.some((t) => t.includes(view.name) && t.includes(String(view.unread)));
    record(`U8.${w}`, showsInbox && showsView ? 'pass' : 'fail',
      `inbox badge ${showsInbox ? 'matches' : 'missing'} (${counts.inbox.unread}), view ${showsView ? 'matches' : 'missing'}`,
      shell.inbox.replace(/\n/g, ' '));
  }

  // U11 — printing a message prints the letter. Checked in print media, where the failure mode is
  // "the whole app, screenshot-style" or, worse, a blank page when a CSS rule hides too much.
  await page.emulateMedia({ media: 'print' });
  await page.waitForTimeout(500);
  const printState = await page.evaluate(() => {
    const visible = (sel) => [...document.querySelectorAll(sel)].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(e).display !== 'none';
    }).length;
    return { buttons: visible('button'), svgs: visible('svg'), navs: visible('nav') };
  });
  await page.emulateMedia({ media: 'screen' });
  // Glyphs are content here (a paperclip on an attachment, a lock on an encrypted message), so the
  // contract is about chrome: nothing clickable and no navigation may print.
  record(`U11.${w}`, printState.navs === 0 && printState.buttons === 0 ? 'pass' : 'fail',
    `print: ${printState.navs} nav, ${printState.buttons} buttons, ${printState.svgs} content glyphs`,
    'app chrome must not print');

  // U7 — an alias row must be visible when the fixture account holds alias mail.
  if (m.aliasRows > 0) record(`U7.${w}`, 'pass', `${m.aliasRows} alias rows`, 'row begins with the arrow chip');
  else record(`U7.${w}`, 'skip', 'no alias rows in view', 'search for an alias subject, or the fixture has none');

  // U6 — an empty result must say why and offer a way back.
  const search = page.locator('input[type=search], input[placeholder*="Search" i]').first();
  if (await search.count()) {
    await search.fill('zzzz-no-such-mail-zzzz');
    await page.waitForTimeout(2500);
    const text = await page.locator('body').innerText();
    const hasMessage = /no results|nothing|no mail/i.test(text);
    const hasExit = await page.locator('button, a').filter({ hasText: /clear|reset|all mail|inbox/i }).count();
    record(`U6.${w}`, hasMessage && hasExit > 0 ? 'pass' : 'fail', `empty=${hasMessage} exit=${hasExit > 0}`,
      'searched a string that cannot match');
    await search.fill('');
    await page.waitForTimeout(1500);
  } else {
    record(`U6.${w}`, 'skip', 'no search field found', 'selector needs updating');
  }

  // U4 — compose: the primary action must be a real target, and the body must be usable.
  const compose = page.getByRole('button', { name: /new mail|new message|write/i }).first();
  if (await compose.count()) {
    await compose.click();
    await page.waitForTimeout(2000);
    const c = await page.evaluate(() => {
      const ed = document.querySelector('.tiptap,[contenteditable=true]');
      const er = ed?.getBoundingClientRect();
      const send = [...document.querySelectorAll('button')].find((b) => /^send$/i.test((b.innerText || '').trim()));
      const sr = send?.getBoundingClientRect();
      return { editor: er ? Math.round(er.height) : null, send: sr ? { w: Math.round(sr.width), h: Math.round(sr.height) } : null };
    });
    if (!c.send) record(`U4.${w}`, 'skip', 'no Send button matched', 'compose may not have opened');
    else record(`U4.${w}`, c.send.w >= BUDGETS.primary_target_px && c.send.h >= BUDGETS.primary_target_px ? 'pass' : 'fail',
      `send ${c.send.w}x${c.send.h}, editor ${c.editor}px`, `primary needs ${BUDGETS.primary_target_px}px`);
  } else {
    record(`U4.${w}`, 'skip', 'no compose control found', 'selector needs updating');
  }

  await ctx.close();
}
await browser.close();

const fails = results.filter((r) => r.verdict === 'fail');
if (JSON_ONLY) for (const r of results) console.log(JSON.stringify(r));
if (!JSON_ONLY) {
  const skip = results.filter((r) => r.verdict === 'skip').length;
  console.log(`\n${results.length - fails.length - skip} pass, ${fails.length} fail, ${skip} skip`);
}
process.exit(fails.length === 0 ? 0 : 1);
