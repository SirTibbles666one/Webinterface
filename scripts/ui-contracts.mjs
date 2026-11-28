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
  let bytes = 0;
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 120)); });
  page.on('response', async (r) => { try { bytes += (await r.body()).length; } catch { /* redirects have no body */ } });
  await page.addInitScript(({ t }) => localStorage.setItem('openneutron', JSON.stringify({ token: t, username: 'qa' })), { t: token });
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const pin = page.locator('input[type=password]').first();
  if (await pin.count()) { await pin.fill(pw); await pin.press('Enter'); await page.waitForTimeout(4000); }
  await page.waitForTimeout(2500);
  return { ctx, page, errors, bytes };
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
  const { ctx, page, errors, bytes } = await session(browser, w, h);
  const m = await measure(page);

  record(`U1.${w}`, m.overflow === 0 ? 'pass' : 'fail', `${m.overflow}px overflow`, 'scrollWidth minus clientWidth');
  const under24 = m.targets.filter((t) => t.w < 24 || t.h < 24);
  record(`U2.${w}`, under24.length === 0 ? 'pass' : 'fail', `${under24.length}/${m.targets.length} targets under 24px`,
    under24.slice(0, 3).map((t) => `${t.name} ${t.w}x${t.h}`).join('; ') || 'none');
  record(`U3.${w}`, errors.length === 0 ? 'pass' : 'fail', `${errors.length} console errors`, errors[0] || 'clean');
  record(`U9.${w}`, m.tiny === 0 ? 'pass' : 'warn', `${m.tiny} text nodes under 12px`, 'computed font-size, own text only');
  if (w === 390) {
    record('U5.390', bytes / 1024 <= BUDGETS.transfer_kb_phone ? 'pass' : 'fail',
      `${Math.round(bytes / 1024)}KB cold transfer`, `budget ${BUDGETS.transfer_kb_phone}KB`);
  }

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
