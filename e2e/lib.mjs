/**
 * Minimal end-to-end harness: starts the API and the web client, drives a real
 * headless Chrome over the DevTools protocol. No dependencies beyond Node >= 22
 * (global WebSocket) and an installed Chrome/Chromium.
 *
 *   CHROME_PATH   path to Chrome if it is not in a standard location
 *   E2E_ARTIFACTS directory for failure screenshots (default e2e/artifacts)
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const APP = 'http://localhost:3000';
export const API = 'http://localhost:5001';
const ARTIFACTS = process.env.E2E_ARTIFACTS || path.join(ROOT, 'e2e', 'artifacts');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ servers */

async function up(url) {
  try { return (await fetch(url)).ok; } catch { return false; }
}

async function waitUp(url, what, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await up(url)) return;
    await sleep(150);
  }
  throw new Error(`${what} did not start (${url})`);
}

/**
 * Start the API (in-memory store, no real email) and the web client on the ports
 * the pages expect in development (3000 and 5001).
 */
export async function startServers() {
  for (const [url, name] of [[API + '/api/health', 'API'], [APP + '/health', 'client']]) {
    if (await up(url)) throw new Error(`Something is already running for the ${name} (${url}). Stop it before running the E2E tests.`);
  }
  const quiet = { stdio: ['ignore', 'pipe', 'pipe'] };
  const logs = { api: '', client: '' };
  const api = spawn(process.execPath, ['src/index.js'], {
    ...quiet,
    cwd: path.join(ROOT, 'server'),
    env: {
      ...process.env,
      PORT: '5001',
      NODE_ENV: 'test',
      DATABASE_URL: 'postgres://invalid:invalid@127.0.0.1:1/none',
      DB_HOST: '127.0.0.1',
      DB_PORT: '1',
      SEED_DEMO_DATA: 'false',
      AUTH_SECRET: 'e2e-secret-e2e-secret-e2e-secret-0001',
      DISABLE_RATE_LIMIT: 'true',
      MAIL_PROVIDER: 'none',
      MAILTRAP_API_TOKEN: '',
      RESEND_API_KEY: '',
      BREVO_API_KEY: '',
      CLIENT_URL: APP,
      PUBLIC_URL: ''
    }
  });
  const client = spawn(process.execPath, ['server.js'], { ...quiet, cwd: path.join(ROOT, 'client'), env: { ...process.env, PORT: '3000', BRANDING_TTL_MS: '300' } });
  api.stdout.on('data', (d) => { logs.api += d; });
  api.stderr.on('data', (d) => { logs.api += d; });
  client.stderr.on('data', (d) => { logs.client += d; });
  try {
    await waitUp(API + '/api/health', 'API');
    await waitUp(APP + '/health', 'client');
  } catch (err) {
    api.kill(); client.kill();
    throw new Error(err.message + '\n' + logs.api.slice(-2000) + logs.client.slice(-1000));
  }
  return { stop: () => { api.kill(); client.kill(); }, logs };
}

/* ------------------------------------------------------------------ API helpers */

export async function api(method, url, { token, body } = {}) {
  const res = await fetch(API + url, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text };
}

let seq = 0;
/** Register a fresh member; returns { email, token, user, alumni }. */
export async function member(role, extra = {}) {
  const tag = `${Date.now().toString(36)}${(seq++).toString(36)}`;
  const email = `${role.toLowerCase()}.${tag}@e2e.test`;
  const name = extra.name || (role === 'ALUMNI' ? 'Ayla Mezun' : 'Can Öğrenci');
  const res = await api('POST', '/api/register', { body: { name, email, password: 'password123', role, department: 'Computer Engineering', ...extra } });
  if (res.status !== 201) throw new Error(`register failed: ${res.text}`);
  return { email, password: 'password123', token: res.json.token, user: res.json.user, alumni: res.json.alumniProfile, devVerifyToken: res.json.devVerifyToken };
}

/* ------------------------------------------------------------------ browser */

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ].filter(Boolean);
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error('Chrome not found. Set CHROME_PATH.');
  return found;
}

export class Browser {
  static async launch(attempt = 1) {
    const dir = mkdtempSync(path.join(tmpdir(), 'alumni-e2e-'));
    const proc = spawn(findChrome(), [
      '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
      '--no-default-browser-check', '--disable-dev-shm-usage', '--disable-features=Translate,MediaRouter',
      '--remote-debugging-port=0', `--user-data-dir=${dir}`, 'about:blank'
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    let exited = null;
    proc.stderr.on('data', (d) => { stderr = (stderr + d).slice(-3000); });
    proc.on('exit', (code, signal) => { exited = signal || code; });
    let port;
    // Cold CI machines can take a while to start Chrome the first time.
    for (let i = 0; i < 300 && !port && exited === null; i++) {
      try { port = readFileSync(path.join(dir, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { await sleep(100); }
    }
    if (!port) {
      proc.kill();
      if (attempt < 2) return Browser.launch(attempt + 1);
      throw new Error(`Chrome did not start${exited !== null ? ` (exited: ${exited})` : ''}\n${stderr}`);
    }
    const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    const ws = new WebSocket(webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve); ws.addEventListener('error', reject); });
    return new Browser(proc, ws, dir);
  }

  constructor(proc, ws, dir) {
    this.proc = proc; this.ws = ws; this.dir = dir;
    this.id = 0; this.pending = new Map(); this.listeners = new Set();
    ws.addEventListener('message', (e) => {
      const msg = JSON.parse(e.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
      } else if (msg.method) {
        this.listeners.forEach((fn) => fn(msg));
      }
    });
  }

  send(method, params = {}, sessionId) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  /** A fresh, isolated tab (own cookies and localStorage). */
  async newPage({ width = 1280, height = 900, mobile = false } = {}) {
    const { browserContextId } = await this.send('Target.createBrowserContext', { disposeOnDetach: true });
    const { targetId } = await this.send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    const page = new Page(this, sessionId, targetId, browserContextId);
    await page.init({ width, height, mobile });
    return page;
  }

  async close() {
    try { this.ws.close(); } catch { /* ignore */ }
    this.proc.kill();
    await sleep(200);
    try { rmSync(this.dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

export class Page {
  constructor(browser, sessionId, targetId, contextId) {
    this.b = browser; this.sid = sessionId; this.targetId = targetId; this.contextId = contextId;
    this.errors = [];
    this.loaded = null;
    browser.listeners.add((msg) => {
      if (msg.sessionId !== sessionId) return;
      if (msg.method === 'Runtime.exceptionThrown') this.errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
      // Content-Security-Policy violations count as page errors: the site must run under its own policy.
      if (msg.method === 'Log.entryAdded' && msg.params.entry.source === 'security') this.errors.push('CSP: ' + msg.params.entry.text);
      if (msg.method === 'Page.javascriptDialogOpening') this.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
      if (msg.method === 'Page.loadEventFired' && this.loaded) { this.loaded(); this.loaded = null; }
    });
  }

  send(method, params) { return this.b.send(method, params, this.sid); }

  async init({ width, height, mobile }) {
    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Log.enable');
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  }

  /** Evaluate an expression in the page (awaits promises, returns plain values). */
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(`eval failed: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}\n${expression}`);
    return res.result.value;
  }

  async goto(pathOrUrl) {
    const done = new Promise((resolve) => { this.loaded = resolve; });
    await this.send('Page.navigate', { url: pathOrUrl.startsWith('http') ? pathOrUrl : APP + pathOrUrl });
    await Promise.race([done, sleep(15000)]);
  }

  /** Wait until the expression is truthy; returns its value. */
  async waitFor(expression, { timeout = 8000, message } = {}) {
    const end = Date.now() + timeout;
    let last;
    while (Date.now() < end) {
      try { last = await this.eval(`(() => { try { return (${expression}); } catch (e) { return null; } })()`); } catch { last = null; }
      if (last) return last;
      await sleep(100);
    }
    throw new Error(`Timed out waiting for: ${message || expression}`);
  }

  async text(selector) {
    return this.eval(`(document.querySelector(${JSON.stringify(selector)}) || {}).textContent || ''`);
  }

  async click(selector) {
    await this.waitFor(`document.querySelector(${JSON.stringify(selector)})`, { message: `element ${selector}` });
    await this.eval(`document.querySelector(${JSON.stringify(selector)}).click(), true`);
  }

  async fill(selector, value) {
    await this.waitFor(`document.querySelector(${JSON.stringify(selector)})`, { message: `element ${selector}` });
    await this.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  }

  /** Sign in as a member by writing the session the app keeps in localStorage. */
  async signIn(m, { lang } = {}) {
    if (!(await this.eval('location.origin')).startsWith(APP)) await this.goto('/404-blank');
    const user = { ...m.user, ...(m.userOverrides || {}) };
    await this.eval(`localStorage.setItem('alumni_auth_token', ${JSON.stringify(m.token)});
      localStorage.setItem('alumni_auth_user', ${JSON.stringify(JSON.stringify(user))});
      ${lang ? `localStorage.setItem('alumni_lang', ${JSON.stringify(lang)});` : ''} true`);
  }

  /** Run a script before any page script, on every navigation. */
  async beforeLoad(source) {
    await this.send('Page.addScriptToEvaluateOnNewDocument', { source });
  }

  async screenshot(name) {
    mkdirSync(ARTIFACTS, { recursive: true });
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(ARTIFACTS, `${name.replace(/[^a-z0-9-]+/gi, '_')}.png`);
    writeFileSync(file, Buffer.from(data, 'base64'));
    return file;
  }

  async close() {
    await this.b.send('Target.closeTarget', { targetId: this.targetId }).catch(() => {});
    await this.b.send('Target.disposeBrowserContext', { browserContextId: this.contextId }).catch(() => {});
  }
}
