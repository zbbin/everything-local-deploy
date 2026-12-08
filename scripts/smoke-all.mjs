import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'everything', 'src');
const BASE = process.argv[2] || 'http://127.0.0.1:8099';
const PORT = 9224;
const CHROME = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/usr/bin/google-chrome');
const PROFILE = path.join(os.tmpdir(), 'everything-smoke-profile');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const apps = fs.readdirSync(ROOT, { withFileTypes: true })
  .filter((d) => d.isDirectory() && fs.existsSync(path.join(ROOT, d.name, 'dist', 'index.html')))
  .map((d) => d.name).sort();

fs.rmSync(PROFILE, { recursive: true, force: true });
const proc = spawn(CHROME, [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`,
  '--window-size=1400,1000', 'about:blank',
], { stdio: 'ignore' });

let target;
for (let i = 0; i < 60; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    target = list.find((t) => t.type === 'page');
    if (target) break;
  } catch {}
  await wait(200);
}
if (!target) { console.log('NO_CHROME_TARGET'); proc.kill(); process.exit(1); }

const ws = new WebSocket(target.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
let current = '';
const logs = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (!current) return;
  if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params.exceptionDetails;
    logs.push({ app: current, kind: 'exception', text: d.exception?.description || d.text || 'exception' });
  } else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) {
    const text = m.params.args.map((a) => a.description || (a.value ?? '')).join(' ');
    logs.push({ app: current, kind: m.params.type, text });
  } else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
    logs.push({ app: current, kind: 'log', text: m.params.entry.text });
  }
};
await new Promise((r) => { ws.onopen = r; });
const send = (method, params = {}) => new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
const evalJs = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) return { evalError: r.result.exceptionDetails.text };
  return r.result?.result?.value;
};
await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');

const results = [];
for (const app of apps) {
  current = app;
  logs.length = 0;
  const url = `${BASE}/${app}/`;
  try { await send('Page.navigate', { url }); } catch (e) { results.push({ app, fail: 'navigate: ' + e.message }); continue; }
  let ready = '';
  for (let i = 0; i < 50; i++) { ready = await evalJs('document.readyState'); if (ready === 'complete') break; await wait(200); }
  await wait(2200);
  const info = await evalJs(`(() => ({
    title: document.title || '',
    text: (document.body?.innerText || '').replace(/\\s+/g,' ').slice(0,260),
    nodes: document.querySelectorAll('body *').length,
    canvases: document.querySelectorAll('canvas').length,
    html: document.documentElement.outerHTML.length,
    url: location.href,
    offline: !!window.__everythingOffline,
    puter: typeof window.puter
  }))()`);
  const errors = logs.filter((l) => l.kind === 'exception' || l.kind === 'error' || l.kind === 'log')
    .filter((l) => !/favicon\.ico/i.test(l.text))
    .map((l) => l.text.replace(/\s+/g, ' ').slice(0, 240));
  results.push({ app, ready, ...(info || {}), errors, errorCount: errors.length });
  const flag = errors.length ? 'ERR' : ' OK';
  console.log(`${flag} ${app.padEnd(18)} nodes=${String(info?.nodes ?? 0).padStart(5)} canvas=${String(info?.canvases ?? 0).padStart(2)} err=${errors.length}`);
}

fs.writeFileSync('smoke-report.json', JSON.stringify({ base: BASE, apps: apps.length, results, logs }, null, 2));
ws.close(); proc.kill();
console.log(`DONE ${apps.length} apps, with errors: ${results.filter((r) => r.errorCount).length}`);
