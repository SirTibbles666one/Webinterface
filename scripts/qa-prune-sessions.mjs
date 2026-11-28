#!/usr/bin/env node
/**
 * qa-prune-sessions.mjs — tidy the QA account's session list before a gate run.
 *
 * Every harness run signs in and leaves a session behind; after a day of measurements the list shows
 * forty "signed-in devices" and a stale token can quietly land the harness on the login page. This
 * revokes sessions of the QA account that are not the one this script is using, older than an hour.
 *
 * It touches only the QA account. It is not part of the contract gate: the gate measures the product,
 * and a test that mutates sessions while measuring would be measuring itself.
 *
 *   node scripts/qa-prune-sessions.mjs [--all]
 */
import { readFileSync } from 'node:fs';

const QA = '/data/state/mail-qa';
const BASE = process.env.BASE || 'https://mail.slothlee.xyz';
const token = readFileSync(`${QA}/token.txt`, 'utf8').trim();
const door = readFileSync(`${QA}/door-token.txt`, 'utf8').trim();
const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'x-door-machine': door };

const all = process.argv.includes('--all');
const oneHourAgo = Math.floor(Date.now() / 1000) - 60 * 60;

const list = await (await fetch(`${BASE}/api/user/sessions`, { headers })).json();
const sessions = list.sessions ?? [];
const stale = sessions.filter((s) => !s.current && (all || (s.last_seen_at ?? 0) < oneHourAgo));

let revoked = 0;
for (const s of stale) {
  const r = await fetch(`${BASE}/api/user/sessions/revoke`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ id: s.id }),
  });
  if (r.ok) revoked += 1;
}

console.log(`sessions: ${sessions.length} total, ${stale.length} stale, ${revoked} revoked, ${sessions.length - revoked} left`);
