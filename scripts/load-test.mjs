#!/usr/bin/env node
/**
 * Load test: many simultaneous visitors reading the busiest public pages and APIs.
 * Read-only (GET requests only), so it is safe to point at staging. Do not point it at
 * production during the day: it is meant to find limits, and it will use them up.
 *
 *   node scripts/load-test.mjs [base URL] [--users 100] [--seconds 30]
 *   node scripts/load-test.mjs https://staging-1-2-3-4.sslip.io --users 200 --seconds 60
 *
 * Each virtual user loops: pick a route by weight, request it, wait 0–200 ms, repeat.
 * Reports requests per second, latency percentiles and errors per route, and exits with
 * code 1 when more than 1% of requests failed or p95 is above --max-p95 (default 800 ms).
 *
 * The server's per-address rate limit would stop a test from one machine after a few
 * hundred requests; start the server with DISABLE_RATE_LIMIT=true for the run.
 */
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const BASE = (args.find((a) => /^https?:\/\//.test(a)) || 'http://localhost:5001').replace(/\/$/, '');
const USERS = Math.max(1, Number(flag('users', 50)));
const SECONDS = Math.max(1, Number(flag('seconds', 20)));
const MAX_P95 = Number(flag('max-p95', 800));

// What real visitors open most, roughly in proportion.
const ROUTES = [
  ['GET /api/health', '/api/health', 1],
  ['GET /api/alumni', '/api/alumni', 6],
  ['GET /api/jobs', '/api/jobs', 6],
  ['GET /api/events', '/api/events', 4],
  ['GET /api/announcements', '/api/announcements', 3],
  ['GET /api/groups', '/api/groups', 2],
  ['GET /api/stories', '/api/stories', 2],
  ['GET /api/companies', '/api/companies', 2],
  ['GET /api/campaigns', '/api/campaigns', 1],
  ['GET /api/newsletters', '/api/newsletters', 1],
  ['GET /api/branding', '/api/branding', 2],
  ['GET /api/calendar.ics', '/api/calendar.ics', 1]
];
const TOTAL_WEIGHT = ROUTES.reduce((s, r) => s + r[2], 0);
const pick = () => {
  let n = Math.random() * TOTAL_WEIGHT;
  for (const r of ROUTES) { n -= r[2]; if (n <= 0) return r; }
  return ROUTES[0];
};

const stats = new Map(ROUTES.map(([name]) => [name, { times: [], errors: 0, codes: {} }]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = Date.now() + SECONDS * 1000;

async function visitor() {
  while (Date.now() < until) {
    const [name, path] = pick();
    const s = stats.get(name);
    const t0 = performance.now();
    try {
      const res = await fetch(BASE + path, { headers: { 'Accept-Encoding': 'gzip, br', 'User-Agent': 'alumni-load-test' } });
      await res.arrayBuffer();
      s.codes[res.status] = (s.codes[res.status] || 0) + 1;
      if (res.status >= 500 || res.status === 429) s.errors += 1;
    } catch (err) {
      s.errors += 1;
      s.codes[err.cause && err.cause.code ? err.cause.code : 'network'] = (s.codes[err.cause && err.cause.code ? err.cause.code : 'network'] || 0) + 1;
    }
    s.times.push(performance.now() - t0);
    await sleep(Math.random() * 200);
  }
}

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : 0);
const ms = (v) => `${Math.round(v)} ms`.padStart(8);

console.log(`Load test: ${USERS} visitors for ${SECONDS}s against ${BASE}\n`);
const started = Date.now();
await Promise.all(Array.from({ length: USERS }, visitor));
const elapsed = (Date.now() - started) / 1000;

let all = [];
let errors = 0;
console.log('Route'.padEnd(26) + 'requests'.padStart(9) + '     p50     p95     p99  errors  status codes');
for (const [name, s] of stats) {
  const sorted = s.times.slice().sort((a, b) => a - b);
  all = all.concat(sorted);
  errors += s.errors;
  if (!sorted.length) continue;
  console.log(name.padEnd(26) + String(sorted.length).padStart(9) + ms(pct(sorted, 50)) + ms(pct(sorted, 95)) + ms(pct(sorted, 99)) + String(s.errors).padStart(8) + '  ' + JSON.stringify(s.codes));
}
all.sort((a, b) => a - b);
const p95 = pct(all, 95);
const errorRate = all.length ? errors / all.length : 1;
console.log(`\nTotal: ${all.length} requests in ${elapsed.toFixed(1)}s = ${(all.length / elapsed).toFixed(0)} req/s`);
console.log(`Latency: p50 ${Math.round(pct(all, 50))} ms, p95 ${Math.round(p95)} ms, p99 ${Math.round(pct(all, 99))} ms`);
console.log(`Errors: ${errors} (${(errorRate * 100).toFixed(2)}%)`);
const ok = errorRate <= 0.01 && p95 <= MAX_P95;
console.log(ok ? '\nPASS' : `\nFAIL (allowed: ≤1% errors, p95 ≤ ${MAX_P95} ms)`);
process.exit(ok ? 0 : 1);
