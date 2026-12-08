#!/usr/bin/env node
/**
 * Everything 本地静态站点（零依赖）
 *   node everything-server.mjs [--port 8099] [--root <path/to/everything>]
 *
 * 把每个已构建的 src/<app>/dist 挂到 http://127.0.0.1:<port>/<app>/
 * 根路径 / 是导航页：图标、名称和分类取自仓库 README.md / src/<app>/icon-128.png。
 * 先用 everything-deploy.mjs build 构建应用，再启动本服务。
 */
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const flag = (n, d) => {
  const i = argv.indexOf(n);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d;
};
const ROOT = path.resolve(flag('--root', process.env.EVERYTHING_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'everything')));
const PORT = Number(flag('--port', 8099)) || 8099;
const OFFLINE = argv.includes('--offline');
const SRC = path.join(ROOT, 'src');
const ASSETS = path.join(ROOT, 'assets');
const README = path.join(ROOT, 'README.md');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
  '.webmanifest': 'application/manifest+json',
};

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** 从上游 README.md 解析官方应用名、分类和“替代什么”，不写死在脚本里 */
const catalog = (() => {
  const map = new Map();
  if (!fs.existsSync(README)) return map;
  let category = '其他';
  for (const line of fs.readFileSync(README, 'utf8').split(/\r?\n/)) {
    const heading = line.match(/^##\s+(.+?)\s*$/);
    if (heading) { category = heading[1].trim(); continue; }
    if (!line.startsWith('<tr>') || line.includes('<th')) continue;
    const icon = line.match(/src="(?:\.\/)?src\/([^/"']+)\/icon-128\.png"/);
    if (!icon) continue;
    const name = line.match(/<strong>(?:<a[^>]*>)?([^<]+)(?:<\/a>)?<\/strong>/);
    const cells = [...line.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
    const desc = (cells[1] || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();
    map.set(icon[1], {
      name: name ? name[1].trim() : icon[1],
      category,
      desc: desc.replace(/&amp;/g, '&'),
    });
  }
  return map;
})();

const deployed = () =>
  fs.existsSync(SRC)
    ? fs.readdirSync(SRC, { withFileTypes: true })
        .filter((d) => d.isDirectory() && fs.existsSync(path.join(SRC, d.name, 'dist', 'index.html')))
        .map((d) => d.name)
        .sort()
    : [];

/* ---------- 应用更新：走 GitHub REST API，服务启动时检查一次并缓存 ----------
 * 不用 git fetch：正式服务以 LocalSystem 运行，无系统代理，git.exe 直连 github.com
 * 会被重置/超时。api.github.com 与 codeload.github.com 直连可达，且不依赖代理设置。 */
const GH_REPO = 'HeyPuter/everything';
// 放在仓库 .git/ 内：不污染工作区，且不同 --root 各自独立
const UPD_STATE = path.join(ROOT, '.git', 'everything-local-update.json');
const GIT = process.env.GIT_EXE || 'git';
const git = (args, opts = {}) =>
  execFileSync(GIT, ['-c', 'safe.directory=*', ...args], {
    cwd: ROOT, encoding: 'utf8', windowsHide: true, timeout: 60000, ...opts,
  });

/** 通用 HTTPS 请求：支持重定向；传 binaryPath 时直接落盘 */
const httpsRequest = (url, timeout, binaryPath) => new Promise((resolve, reject) => {
  const req = https.get(url, {
    headers: { 'User-Agent': 'everything-local-deploy', Accept: 'application/vnd.github+json' },
    timeout,
  }, (res) => {
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      res.resume();
      return httpsRequest(res.headers.location, timeout, binaryPath).then(resolve, reject);
    }
    if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode}`)); }
    if (binaryPath) {
      const f = fs.createWriteStream(binaryPath);
      res.pipe(f);
      f.on('finish', () => f.close(resolve));
      f.on('error', reject);
      return;
    }
    const bufs = [];
    res.on('data', (c) => bufs.push(c));
    res.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(bufs).toString('utf8'))); }
      catch { reject(new Error('响应解析失败')); }
    });
  });
  req.on('timeout', () => req.destroy(new Error('连接超时')));
  req.on('error', reject);
});
const ghJson = (p) => httpsRequest(`https://api.github.com${p}`, 12000);

/** 本地源码对应的上游提交号。服务启动时锁定一次，之后只从内存读，不在请求里调 git。
 *  state 记录 { head: 已同步的上游 sha, gitHead: 记录时的本地 git HEAD }。
 *  若 git HEAD 后来变了（用户手动 pull/reset），说明手工动过仓库，改以 git HEAD 为准。 */
let localHeadCache = '';
const currentGitHead = () => {
  try { const h = git(['rev-parse', 'HEAD']).trim(); return /^[0-9a-f]{40}$/i.test(h) ? h : ''; } catch { return ''; }
};
const resolveLocalHead = () => {
  if (/^[0-9a-f]{40}$/i.test(localHeadCache)) return localHeadCache;
  const gh = currentGitHead();
  let st = null;
  try { st = JSON.parse(fs.readFileSync(UPD_STATE, 'utf8')); } catch {}
  if (st && /^[0-9a-f]{40}$/i.test(st.head)) {
    // git 没被动过，或从未记录 gitHead → 沿用 REST 更新后的上游版本
    if (!st.gitHead || !gh || st.gitHead.toLowerCase() === gh.toLowerCase()) {
      localHeadCache = st.head;
      return st.head;
    }
  }
  if (gh) { localHeadCache = gh; writeStateHead(gh); return gh; }
  return '';
};
const writeStateHead = (sha) => {
  if (!/^[0-9a-f]{40}$/i.test(sha)) return;
  localHeadCache = sha;
  try {
    fs.mkdirSync(path.dirname(UPD_STATE), { recursive: true });
    fs.writeFileSync(UPD_STATE, JSON.stringify({ head: sha, gitHead: currentGitHead(), at: new Date().toISOString() }, null, 2));
  } catch {}
};

let updateCache = { data: {} };
let updateChecking = null;

/** 一次完整检查：拿远端 main 的 sha，与本地对比，按 src/<app>/ 归类改动 */
const runUpdateCheck = () => {
  if (updateChecking) return updateChecking;
  updateChecking = (async () => {
    try {
      const remote = await ghJson(`/repos/${GH_REPO}/commits/main`);
      const remoteSha = String(remote.sha || '');
      if (!/^[0-9a-f]{40}$/i.test(remoteSha)) throw new Error('GitHub 未返回有效提交号');
      const head = resolveLocalHead();
      if (!head) throw new Error('无法读取本地版本（git 仓库不可用）');
      let apps = [], behind = 0, approx = false;
      if (head.toLowerCase() !== remoteSha.toLowerCase()) {
        try {
          const cmp = await ghJson(`/repos/${GH_REPO}/compare/${head}...${remoteSha}`);
          const set = new Set();
          for (const f of (cmp.files || [])) {
            const m = String(f.filename || '').match(/^src\/([^/]+)\//);
            if (m) set.add(m[1]);
          }
          apps = [...set];
          behind = Number(cmp.ahead_by || cmp.total_commits || 0);
        } catch { approx = true; behind = 1; }  // 本地 HEAD 不在远端历史里时退化
      }
      updateCache = { data: {
        _apps: apps, _behind: behind, _approx: approx,
        _head: head.slice(0, 7), _remote: remoteSha.slice(0, 7),
        _checked: new Date().toLocaleString('zh-CN', { hour12: false }),
      } };
    } catch (err) {
      updateCache = { data: { _offline: true, _error: String(err.message || err).split('\n')[0] } };
    } finally { updateChecking = null; }
    return updateCache.data;
  })();
  return updateChecking;
};

/** 默认只读缓存（启动那一次的结果）；?force=1 才重新联网检查 */
const fetchUpdates = async (force = false) => {
  if (force) return runUpdateCheck();
  if (updateChecking) return { _checking: true };
  return updateCache.data;
};

/** 取上游某个路径的文件内容（base64 解码）；本地工作区不依赖 git 网络 */
const ghFile = async (rel, sha) => {
  const j = await ghJson(`/repos/${GH_REPO}/contents/${encodeURI(rel)}?ref=${sha}`);
  if (typeof j.content !== 'string' || j.encoding !== 'base64') throw new Error(`${rel} 无法读取（${j.message || '非 base64 响应'}）`);
  return Buffer.from(j.content.replace(/\s+/g, ''), 'base64');
};

const updateJobs = new Map();
let updateRunning = false;
const runAppUpdate = async (app) => {
  const valid = deployed();
  if (!valid.includes(app)) return { ok: false, msg: '未知应用' };
  if (updateRunning) return { ok: false, msg: '另一个更新任务正在进行，请稍后重试' };
  const id = `${Date.now()}-${app}`;
  const job = { id, app, state: 'running', log: [], started: Date.now() };
  updateJobs.set(id, job);
  const push = (s) => job.log.push(String(s).replace(/\s+/g, ' ').trim().slice(0, 240));
  const NPM = path.join(path.dirname(process.execPath), 'npm.cmd');
  updateRunning = true;
  (async () => {
    try {
      push('读取上游 main 提交');
      const remote = await ghJson(`/repos/${GH_REPO}/commits/main`);
      const remoteSha = String(remote.sha || '');
      if (!/^[0-9a-f]{40}$/i.test(remoteSha)) throw new Error('上游提交号无效');
      const head = resolveLocalHead();
      if (!head) throw new Error('无法读取本地版本（git 仓库不可用）');
      push(`比对 ${head.slice(0, 7)} → ${remoteSha.slice(0, 7)}`);
      const cmp = await ghJson(`/repos/${GH_REPO}/compare/${head}...${remoteSha}`);
      if (cmp.status === 'identical') { push('已是最新，无需更新'); job.state = 'done'; return; }
      const files = (cmp.files || []).filter((f) => {
        const p = String(f.filename || '');
        return p.startsWith('src/') || p === 'README.md' || p === 'package.json';
      });
      if (!files.length) throw new Error('未获取到变更文件（可能超过 GitHub 单页上限）');
      if (files.length > 55) throw new Error(`本次变更 ${files.length} 个文件，超出 API 安全额度，请在仓库目录手动 git pull 后重建`);

      const touched = new Set([app]);
      const depChanged = new Set();
      let done = 0;
      // 并发 4 路下载，避免 GitHub 未认证接口限流（60 次/小时）与线性等待
      const queue = [...files];
      const worker = async () => {
        while (queue.length) {
          const f = queue.shift();
          const rel = String(f.filename || '');
          const dest = path.join(ROOT, rel);
          if (f.status === 'removed') {
            try { fs.unlinkSync(dest); } catch {}
          } else {
            const buf = await ghFile(rel, remoteSha);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.writeFileSync(dest, buf);
          }
          const m = rel.match(/^src\/([^/]+)\//);
          if (m) {
            touched.add(m[1]);
            if (/\/(package\.json|package-lock\.json|vite\.config\.(js|ts|mjs))$/.test(rel)) depChanged.add(m[1]);
          }
          done++;
          if (done % 10 === 0 || done === files.length) push(`已同步 ${done}/${files.length} 个文件`);
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      push(`本次涉及 ${touched.size} 个应用：${[...touched].join(', ')}`);

      for (const name of touched) {
        const appDir = path.join(SRC, name);
        if (!fs.existsSync(path.join(appDir, 'package.json'))) continue;
        if (depChanged.has(name) && fs.existsSync(NPM)) {
          const ci = fs.existsSync(path.join(appDir, 'package-lock.json'));
          push(`[${name}] 依赖变化，运行 ${ci ? 'npm ci' : 'npm install'}`);
          const r = spawnSync(NPM, [ci ? 'ci' : 'install', '--no-audit', '--no-fund'], { cwd: appDir, shell: true, encoding: 'utf8', windowsHide: true, timeout: 600000 });
          if (r.status !== 0) throw new Error(`[${name}] 依赖安装失败: ${(r.stderr || '').split('\n').slice(-2).join(' ')}`);
        }
        const childEnv = { ...process.env, EVERYTHING_ROOT: ROOT };
        const fix = spawnSync(process.execPath, [path.join(WORKSPACE, 'everything-deploy.mjs'), 'fix-rolldown', name], { cwd: WORKSPACE, env: childEnv, encoding: 'utf8', windowsHide: true, timeout: 300000 });
        push(`[${name}] rolldown ${fix.status === 0 ? '已就绪' : '跳过'}`);
        const build = spawnSync(process.execPath, [path.join(WORKSPACE, 'everything-deploy.mjs'), 'build', name], { cwd: WORKSPACE, env: childEnv, encoding: 'utf8', windowsHide: true, timeout: 600000 });
        push(`[${name}] 构建 ${build.status === 0 ? '成功' : '失败'}`);
        if (build.status !== 0) throw new Error(`[${name}] 构建失败: ${(build.stderr || build.stdout || '').split('\n').slice(-3).join(' ')}`);
      }
      writeStateHead(remoteSha);
      updateCache = { data: { _apps: [], _behind: 0, _head: remoteSha.slice(0, 7), _remote: remoteSha.slice(0, 7), _checked: new Date().toLocaleString('zh-CN', { hour12: false }) } };
      push('完成：源码已同步，应用已重新构建');
      job.state = 'done';
    } catch (err) {
      job.state = 'error';
      push(`失败：${err.message.split('\n')[0]}`);
    } finally {
      updateRunning = false;
    }
  })();
  return { ok: true, id };
};

const homePage = (apps) => {
  const groups = new Map();
  for (const app of apps) {
    const meta = catalog.get(app) || { name: app, category: '其他', desc: `/${app}/ · 本地静态构建产物` };
    if (!groups.has(meta.category)) groups.set(meta.category, []);
    groups.get(meta.category).push({ app, ...meta });
  }
  const sections = [...groups].map(([cat, list]) => `
    <section><h2>${esc(cat)} <em>${list.length}</em></h2><div class="grid">
      ${list.map((x) => `<div class="card-wrap"><a class="card" href="/${encodeURIComponent(x.app)}/" data-q="${esc((x.name + ' ' + x.app + ' ' + x.desc).toLowerCase())}">
        <img src="/icon/${encodeURIComponent(x.app)}.png" alt="" width="44" height="44" loading="lazy">
        <div><b>${esc(x.name)}</b><span>/${esc(x.app)}/</span>${x.desc ? `<p>${esc(x.desc)}</p>` : ''}</div>
      </a><div class="upd" data-app="${esc(x.app)}"><span class="ustate">检查中…</span></div></div>`).join('')}
    </div></section>`).join('');

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Everything · 本地部署</title>
<link rel="icon" type="image/png" href="/logo.png">
<style>
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:#0f1115;color:#e6e8eb;font:15px/1.55 system-ui,"Microsoft YaHei",sans-serif}
main{max-width:1180px;margin:0 auto;padding:42px 24px 64px}
header{display:flex;align-items:center;gap:16px;flex-wrap:wrap}
header img{width:52px;height:52px}
h1{font-size:26px;margin:0 0 4px}
small{color:#8b93a1}
p.intro{color:#a8b0bd;margin:20px 0 22px;max-width:820px}
code{background:#181b22;padding:2px 6px;border-radius:4px;color:#9db4ff}
#q{width:100%;max-width:420px;padding:11px 14px;margin-bottom:26px;background:#181b22;border:1px solid #2b3240;border-radius:9px;color:#e6e8eb;font-size:14px;outline:none}
#q:focus{border-color:#4d7cff}
section{margin-bottom:30px}
h2{font-size:14px;letter-spacing:.08em;text-transform:uppercase;color:#7f8898;margin:0 0 12px;border-bottom:1px solid #222733;padding-bottom:8px}
h2 em{font-style:normal;color:#4d7cff}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(268px,1fr));gap:11px}
.card-wrap{position:relative}
.upd{border-top:1px solid #262b36;padding:6px 14px 9px;display:flex;align-items:center;gap:8px;min-height:32px;font-size:11px}
.ustate{color:#6f7a8c;flex:1}
.ustate.has{color:#ffb454}
.ustate.ok{color:#3ecf8e}
.ustate.err{color:#ff6b6b}
.upd button{background:#2a3346;border:1px solid #43527a;color:#cdd8ff;border-radius:6px;padding:3px 9px;font-size:11px;cursor:pointer}
.upd button:hover{background:#34415e;color:#fff}
.upd button:disabled{opacity:.5;cursor:not-allowed}
a.card{display:flex;align-items:flex-start;gap:12px;padding:14px;background:#181b22;border:1px solid #262b36;border-radius:10px 10px 0 0;border-bottom:0;color:#e6e8eb;text-decoration:none;transition:.15s;min-height:78px}
a.card:hover{border-color:#4d7cff;background:#1d2230;transform:translateY(-1px)}
a.card img{border-radius:9px;flex:0 0 auto;background:#fff}
a.card b{display:block;font-size:14px}
a.card span{display:block;color:#6f7a8c;font-size:11px;font-family:ui-monospace,Consolas,monospace;margin-top:1px}
a.card p{margin:5px 0 0;color:#99a2b1;font-size:12px;line-height:1.4}
.hide{display:none!important}
.ops{background:#151820;border:1px solid #262b36;border-radius:12px;padding:16px 18px;margin:0 0 26px}
.ops h2{border:0;margin:0 0 10px;padding:0}
.ops-row{display:flex;align-items:center;gap:12px;padding:9px 0;border-top:1px solid #222733;flex-wrap:wrap}
.ops-row:first-of-type{border-top:0}
.ops-row .nm{font-weight:500;min-width:180px}
.ops-row .meta{color:#7f8898;font-size:12px;flex:1}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:7px;background:#6f7a8c}
.dot.on{background:#3ecf8e}
.ops button{background:#202634;border:1px solid #2f3747;color:#cdd5e3;padding:5px 11px;border-radius:7px;font-size:12px;cursor:pointer}
.ops button:hover{border-color:#4d7cff;color:#fff}
.ops button:disabled{opacity:.45;cursor:not-allowed}
.ops a{color:#9db4ff;font-size:12px}
.ops-note{color:#6f7a8c;font-size:11px;margin-top:10px}
.updbar{display:flex;align-items:center;gap:12px;flex-wrap:wrap;font-size:13px;color:#c9d1de}
.updbar .tag{color:#8b93a1;font-size:12px}
.updbar button{background:#2a3346;border:1px solid #43527a;color:#cdd8ff;border-radius:6px;padding:5px 12px;font-size:12px;cursor:pointer}
.updbar button:hover{background:#34415e;color:#fff}
.updbar button:disabled{opacity:.5;cursor:not-allowed}
footer{margin-top:36px;font-size:12px;color:#6f7a8c}
</style></head><body><main>
<header><img src="/logo.png" alt="Everything"><div><h1>Everything · 本地部署</h1><small>HeyPuter/everything · ${apps.length} 个应用 · 主站点开机自启</small></div></header>
<p class="intro">图标与名称使用仓库官方资源（<code>src/&lt;app&gt;/icon-128.png</code>、README）。点击打开任意应用。${OFFLINE ? '当前为离线模式：Puter.js 已替换成本地替身，账号/存储/AI 不联网。' : '当前为云端模式：登录、存储与 AI 走官方服务。'}</p>
<section class="ops"><h2>服务状态与操作</h2><div id="opsRows">读取中…</div><div class="ops-note">三个服务均为 Windows 服务：主站点开机自启，Notes / Spreadsheet 手动启动。主站点不能从这里停止；开发服务器可随时启停，不影响 51 个应用。</div></section>
<section class="ops"><h2>应用更新</h2><div id="updSummary" class="updbar">读取中…</div><div class="ops-note">服务启动时检查一次 GitHub 上游；页面打开只读取结果，不会重复联网。点「重新检查」可手动查一次。</div></section>
<input id="q" type="search" placeholder="搜索应用名称 / 目录 / 用途…" autocomplete="off">
${sections}
<footer>源码：${esc(ROOT.replace(/\\/g, '/'))} · 服务管理：services.msc 或 install-services.cmd</footer>
</main>
<script>
const q=document.getElementById('q');
q.addEventListener('input',()=>{
  const v=q.value.trim().toLowerCase();
  document.querySelectorAll('a.card').forEach(c=>c.classList.toggle('hide',!!v&&!c.dataset.q.includes(v)));
  document.querySelectorAll('.card-wrap').forEach(w=>w.classList.toggle('hide',!!w.querySelector('a.card.hide')));
  document.querySelectorAll('section').forEach(s=>{if(!s.classList.contains('ops'))s.classList.toggle('hide',!s.querySelector('.card-wrap:not(.hide)'));});
});
let waitTries=0;
async function refreshUpdates(){
  const rows=[...document.querySelectorAll('.upd')];
  const bar=document.getElementById('updSummary');
  let data={};
  try{data=await (await fetch('/api/updates')).json();}
  catch(e){rows.forEach(r=>{r.querySelector('.ustate').className='ustate err';r.querySelector('.ustate').textContent='检查失败';});return;}
  if(data._checking){
    if(waitTries++>12){bar.textContent='启动检查耗时过长，请点「重新检查」';return;}
    bar.textContent='正在读取启动检查结果…';
    setTimeout(refreshUpdates,1200);return;
  }
  waitTries=0;
  const changed=new Set(data._apps||[]);
  const clearBtns=r=>{const b=r.querySelector('button');if(b)b.remove();};
  if(data._offline){
    bar.innerHTML='<span class="tag">启动检查未能连接 GitHub：'+esc0(data._error||'网络不可达')+'。本地应用不受影响。</span><button id="recheck">重新检查</button>';
    rows.forEach(r=>{clearBtns(r);const st=r.querySelector('.ustate');st.className='ustate';st.textContent='未检查（离线）';});
  }else if(data._error){
    bar.innerHTML='<span class="tag">检查失败：'+esc0(data._error)+'</span><button id="recheck">重新检查</button>';
    rows.forEach(r=>{clearBtns(r);const st=r.querySelector('.ustate');st.className='ustate err';st.textContent='检查失败';});
  }else{
    const n=changed.size;
    bar.innerHTML='<span class="tag">上次检查 '+esc0(data._checked||'')+' · 本地 '+esc0(data._head||'')+' / 上游 '+esc0(data._remote||'')+' · 落后 '+(data._behind||0)+' 个提交 · '+(n?n+' 个应用有新版本':'全部已是最新')+(data._approx?' · 无法逐文件比对':'')+'</span><button id="recheck">重新检查</button>';
    rows.forEach(r=>{
      const st=r.querySelector('.ustate');st.className='ustate';
      if(changed.has(r.dataset.app)){
        st.classList.add('has');st.textContent='有新版本';
        if(!r.querySelector('button')){const b=document.createElement('button');b.textContent='更新';r.appendChild(b);}
      }else{st.classList.add('ok');st.textContent='已是最新';const b=r.querySelector('button');if(b)b.remove();}
    });
  }
  const rc=document.getElementById('recheck');
  if(rc)rc.addEventListener('click',async()=>{
    rc.disabled=true;rc.textContent='检查中…';
    try{await (await fetch('/api/updates?force=1')).json();}catch(e){}
    await refreshUpdates();
  });
}
function esc0(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
refreshUpdates();
document.addEventListener('click',async function(e){
  const b=e.target.closest('.upd button');if(!b)return;
  const row=b.closest('.upd'),app=row.dataset.app,st=row.querySelector('.ustate');
  b.disabled=true;b.textContent='更新中…';st.textContent='正在更新';
  try{
    const r=await (await fetch('/api/update/'+encodeURIComponent(app),{method:'POST'})).json();
    if(!r.ok)throw new Error(r.msg);
    st.textContent='更新中…';
    const poll=setInterval(async()=>{
      const j=await (await fetch('/api/update/job/'+encodeURIComponent(r.id))).json();
      if(j.state==='running'){st.textContent=j.log.at(-1)||'更新中…';return;}
      clearInterval(poll);
      st.className='ustate '+(j.state==='done'?'ok':'err');
      st.textContent=j.state==='done'?'更新完成':((j.log.at(-1)||'更新失败'));
      if(j.state==='done'){setTimeout(refreshUpdates,1500);}else{b.disabled=false;b.textContent='重试';}
    },1500);
  }catch(err){st.className='ustate err';st.textContent=err.message;b.disabled=false;b.textContent='重试';}
});
const opsRows=document.getElementById('opsRows');
async function refreshOps(){
  try{
    const list=await (await fetch('/api/status')).json();
    opsRows.innerHTML=list.map(function(s){
      const dot='<i class="dot'+(s.running?' on':'')+'"></i>';
      const act=s.kind==='main'?'<span class="meta">运行中 · 开机自启</span>':'<button data-k="'+s.key+'" data-a="'+(s.running?'stop':'start')+'">'+(s.running?'停止':'启动')+'</button><a href="http://127.0.0.1:'+s.port+'/" target="_blank" rel="noopener">打开</a>';
      return '<div class="ops-row"><span class="nm">'+dot+s.name+'</span><span class="meta">127.0.0.1:'+s.port+' · '+s.desc+'</span>'+act+'</div>';
    }).join('');
  }catch(e){opsRows.textContent='状态读取失败：'+e.message;}
}
refreshOps();setInterval(refreshOps,5000);
opsRows.addEventListener('click',async function(e){
  const b=e.target.closest('button[data-k]');if(!b)return;
  b.disabled=true;b.textContent='处理中…';
  try{await fetch('/api/service/'+b.dataset.k+'/'+b.dataset.a,{method:'POST'});}catch(err){}
  await refreshOps();
});
</script></body></html>`;
};

const send = (res, status, body, type = 'text/plain; charset=utf-8') => {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
  res.end(body);
};

const sendFile = (res, file, type, cache = 'no-cache') => {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, 'Not found');
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': cache });
  fs.createReadStream(file).pipe(res);
};

const WORKSPACE = path.dirname(fileURLToPath(import.meta.url));
const SERVICES = [
  { key: 'main', svc: 'EverythingMain', name: 'Everything 主站点', port: PORT, desc: 'Windows 服务 · 开机自启', kind: 'main' },
  { key: 'notes', svc: 'EverythingNotes', name: 'Notes 开发服务器', port: 5231, desc: 'Windows 服务 · Vite HMR', script: 'notes' },
  { key: 'spreadsheet', svc: 'EverythingSpreadsheet', name: 'Spreadsheet 开发服务器', port: 5173, desc: 'Windows 服务 · Vite HMR', script: 'spreadsheet' },
];
const children = new Map();

/** 通过 Windows 服务控制管理器启停；服务未安装时返回 null，交给进程方式兜底。
 *  net.exe 输出是 GBK，必须解码后再判断，否则中文系统上全是乱码。 */
const decodeGbk = (buf) => {
  if (!buf || !buf.length) return '';
  try { return new TextDecoder('gbk').decode(buf).replace(/\s+/g, ' ').trim(); } catch { return String(buf); }
};

const scControl = (svc, action) => {
  try {
    const out = execFileSync('net', [action, svc], { encoding: 'buffer', windowsHide: true });
    return { ok: true, msg: `已${action === 'start' ? '启动' : '停止'}服务 ${svc}` };
  } catch (err) {
    const text = decodeGbk(err.stderr) || decodeGbk(err.stdout);
    if (/服务名无效|service name is invalid|2185/i.test(text)) return null;   // 未安装为服务
    if (/拒绝访问|Access is denied|5\b/.test(text) && err.status === 5) return { ok: false, msg: '需要管理员权限' };
    if (/已经启动|already started|2182/i.test(text)) return { ok: true, msg: `${svc} 已在运行` };
    if (/没有启动|not started|2184/i.test(text)) return { ok: true, msg: `${svc} 已是停止状态` };
    if (err.status === 5) return { ok: false, msg: '需要管理员权限' };
    return { ok: false, msg: `net ${action} ${svc} 失败：${text || '错误码 ' + err.status}` };
  }
};

const portOpen = (port) => new Promise((resolve) => {
  const socket = net.createConnection({ host: '127.0.0.1', port });
  const done = (v) => { socket.destroy(); resolve(v); };
  socket.setTimeout(800);
  socket.once('connect', () => done(true));
  socket.once('error', () => done(false));
  socket.once('timeout', () => done(false));
});

const pidOnPort = (port) => {
  try {
    const out = execFileSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true });
    for (const line of out.split(/\r?\n/)) {
      if (!/\bLISTENING\b/.test(line)) continue;
      const m = line.match(/127\.0\.0\.1:(\d+)\s+.*?\s+(\d+)\s*$/);
      if (m && Number(m[1]) === port) return Number(m[2]);
    }
  } catch {}
  return null;
};

const waitPort = async (port, want, timeout = 15000) => {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if ((await portOpen(port)) === want) return true;
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
};

const serviceStatus = async () => Promise.all(SERVICES.map(async (s) => ({
  key: s.key, name: s.name, port: s.port, desc: s.desc,
  running: s.kind === 'main' ? true : await portOpen(s.port),
  kind: s.kind,
})));

const startService = async (key) => {
  const s = SERVICES.find((x) => x.key === key && x.script);
  if (!s) return { ok: false, msg: '未知服务' };
  if (await portOpen(s.port)) return { ok: true, msg: '已经在运行' };
  if (s.svc) {
    const r = scControl(s.svc, 'start');
    if (r) {
      const up = await waitPort(s.port, true, 25000);
      return { ok: up, msg: up ? `已启动服务 ${s.svc}` : `${r.msg}（端口未就绪）` };
    }
  }
  const child = spawn(process.execPath, [path.join(WORKSPACE, 'everything-deploy.mjs'), 'start', s.script, '--port', String(s.port)], {
    cwd: WORKSPACE, stdio: 'ignore', windowsHide: true,
  });
  children.set(key, child);
  child.once('exit', () => children.delete(key));
  const up = await waitPort(s.port, true);
  return { ok: up, msg: up ? '已启动（进程方式）' : '启动超时，请稍后刷新状态' };
};

const stopService = async (key) => {
  const s = SERVICES.find((x) => x.key === key && x.script);
  if (!s) return { ok: false, msg: '未知服务或不可停止' };
  if (s.svc) {
    const r = scControl(s.svc, 'stop');
    if (r) {
      const down = await waitPort(s.port, false, 8000);
      return { ok: down, msg: down ? `已停止服务 ${s.svc}` : `${r.msg}（端口仍被占用）` };
    }
  }
  const child = children.get(key);
  if (child && !child.killed) child.kill();
  const pid = pidOnPort(s.port);
  if (pid) { try { process.kill(pid); } catch {} }
  const down = await waitPort(s.port, false, 5000);
  return { ok: down, msg: down ? '已停止' : '停止超时，请刷新状态后重试' };
};

/** 把应用里写死的根路径静态资源（/assets/x.js、/manifest.json、url(/assets/x.woff2)…）
 *  改写成 /<app>/…。这些路径在官方单应用域名下正确，但在 51 应用共用一个端口时会
 *  落到别的应用甚至撞上名为 assets 的应用。 */
const rewriteAppPaths = (text, app) => {
  const distDir = path.resolve(SRC, app, 'dist');
  const staticExt = 'js|mjs|css|json|webmanifest|wasm|woff2?|ttf|png|jpe?g|svg|ico|webp|gif|map|txt';
  const re = new RegExp(`(["'(])\\/([A-Za-z0-9._~/-]+?\\.(?:${staticExt}))(?=[")'\\s?])`, 'gi');
  return text.replace(re, (match, quote, rel) => {
    const clean = decodeURIComponent(rel).split('?')[0];
    const file = path.resolve(distDir, clean);
    if (!file.startsWith(distDir) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return match;
    return `${quote}/${app}/${rel}`;
  });
};

/** 离线模式：把 CDN 脚本改成本地替身，并注入提示条 */
const offlineTransform = (text, ext) => {
  let out = text;
  if (ext === '.html') {
    out = out
      .replace(/<script\b[^>]*\bsrc\s*=\s*["']https:\/\/js\.puter\.com\/v2\/["'][^>]*>\s*<\/script>/gi, '<script src="/offline/puter.js"></script>')
      .replace(/<script\b[^>]*\bsrc\s*=\s*["']https:\/\/plausible\.io\/[^"']+["'][^>]*>\s*<\/script>/gi, '')
      .replace(/<link\b[^>]*\bhref\s*=\s*["']https:\/\/js\.puter\.com[^"']*["'][^>]*>/gi, '')
      .replace(/(?:https:\/\/)?js\.puter\.com(?:\/v2\/?)?/g, '/offline/puter.js');
    if (!out.includes('/offline/puter.js')) {
      out = out.replace(/<head[^>]*>/i, (m) => m + '<script src="/offline/puter.js"></script>');
    }
    out = out.replace(/<\/head>/i, `<style>.everything-offline-bar{position:relative;z-index:9999;padding:7px 14px;background:#1d2230;color:#9db4ff;border-bottom:1px solid #2b3240;font:12px/1.4 system-ui,sans-serif;text-align:center}.everything-offline-bar b{color:#e6e8eb}</style></head>`);
    out = out.replace(/<body[^>]*>/i, (m) => m + '<div class="everything-offline-bar"><b>离线模式</b> · 账号/存储/AI 走本地替身，不联网</div>');
  } else {
    out = out.replace(/(?:https:\/\/)?js\.puter\.com(?:\/v2\/?)?/g, '/offline/puter.js');
    out = out.replace(/https:\/\/plausible\.io\/[^"'\s)]+/g, '/offline/empty.js');
  }
  return out;
};

const server = http.createServer(async (req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const parts = pathname.split('/').filter(Boolean);

  if (parts[0] === 'api' && parts[1] === 'status' && parts.length === 2) {
    return send(res, 200, JSON.stringify(await serviceStatus()), 'application/json; charset=utf-8');
  }
  if (parts[0] === 'api' && parts[1] === 'updates' && parts.length === 2) {
    const force = new URL(req.url, 'http://localhost').searchParams.has('force');
    return send(res, 200, JSON.stringify(await fetchUpdates(force)), 'application/json; charset=utf-8');
  }
  if (parts[0] === 'api' && parts[1] === 'update' && parts.length === 3) {
    return send(res, 200, JSON.stringify(await runAppUpdate(parts[2])), 'application/json; charset=utf-8');
  }
  if (parts[0] === 'api' && parts[1] === 'update' && parts[2] === 'job' && parts.length === 4) {
    return send(res, 200, JSON.stringify(updateJobs.get(parts[3]) || { state: 'unknown' }), 'application/json; charset=utf-8');
  }
  if (parts[0] === 'api' && parts[1] === 'service' && parts.length === 4) {
    const [, , key, action] = parts;
    let result;
    try {
      result = action === 'start' ? await startService(key) : action === 'stop' ? await stopService(key) : { ok: false, msg: '未知操作' };
    } catch (err) {
      result = { ok: false, msg: err.message };
    }
    return send(res, 200, JSON.stringify(result), 'application/json; charset=utf-8');
  }

  if (parts.length === 0) {
    const html = homePage(deployed());
    return send(res, 200, OFFLINE ? offlineTransform(html, '.html') : html, 'text/html; charset=utf-8');
  }
  if (parts[0] === 'offline' && parts.length === 2) {
    if (parts[1] === 'puter.js') {
      return sendFile(res, path.join(path.dirname(fileURLToPath(import.meta.url)), 'offline-puter.js'), 'text/javascript; charset=utf-8', 'no-cache');
    }
    if (parts[1] === 'empty.js') return send(res, 200, '', 'text/javascript; charset=utf-8');
  }
  if (parts[0] === 'logo.png' && parts.length === 1) return sendFile(res, path.join(ASSETS, 'everything.png'), 'image/png', 'public, max-age=86400');
  // 官方部署会在根路径放 favicon / organization.json；本地没有时给个空响应，
  // 避免浏览器控制台 404（whiteboard 把 organization.json 当作可选配置）。
  if (parts[0] === 'favicon.ico' && parts.length === 1) {
    return sendFile(res, path.join(WORKSPACE, 'everything-icon.ico'), 'image/x-icon', 'public, max-age=86400');
  }
  if (parts[0] === 'organization.json' && parts.length === 1) {
    return send(res, 200, 'null', 'application/json; charset=utf-8');
  }
  if (parts[0] === 'icon' && parts.length === 2 && parts[1].endsWith('.png')) {
    const name = parts[1].slice(0, -4);
    if (/^[a-z0-9-]+$/.test(name)) {
      return sendFile(res, path.join(SRC, name, 'icon-128.png'), 'image/png', 'public, max-age=86400');
    }
  }

  // 有些应用（3d / contacts / meetings / photo-studio / whiteboard …）把资源写成
  // 绝对路径 /assets/xxx.js、/manifest.json。单端口托管时这些请求会落到根路径，
  // 甚至撞上名为 assets 的应用。用 Referer 找回来源应用，再从它的 dist 里取文件。
  let refApp = null;
  try {
    const ref = new URL(req.headers.referer || 'http://localhost/');
    const seg = ref.pathname.split('/').filter(Boolean)[0];
    if (deployed().includes(seg)) refApp = seg;
  } catch {}

  const app = parts[0];
  const knownApps = deployed();
  const isApp = /^[a-z0-9-]+$/.test(app) && knownApps.includes(app);
  let file = null;

  if (isApp) {
    const distDir = path.resolve(SRC, app, 'dist');
    const candidate = path.resolve(distDir, parts.slice(1).join('/') || 'index.html');
    if (!candidate.startsWith(distDir)) return send(res, 403, 'Forbidden');
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) file = candidate;
  }

  if (!file && refApp && parts.length) {
    const refDir = path.resolve(SRC, refApp, 'dist');
    const candidate = path.resolve(refDir, parts.join('/'));
    if (candidate.startsWith(refDir) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) file = candidate;
  }

  // 只对导航请求做 SPA 回退；脚本/样式缺失时返回 404，避免把 index.html 当 JS 加载。
  if (!file && isApp && (parts.length === 1 || /text\/html/.test(req.headers.accept || ''))) {
    file = path.join(SRC, app, 'dist', 'index.html');
  }
  if (!file) return send(res, 404, `Not found: ${pathname}\n`);

  const ext = path.extname(file).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const textExt = ['.html', '.js', '.mjs', '.css', '.json', '.webmanifest'];
  const servedApp = [app, refApp].find((name) => {
    if (!name) return false;
    const dir = path.resolve(SRC, name, 'dist') + path.sep;
    return file.startsWith(dir);
  });
  if (servedApp && textExt.includes(ext)) {
    let text = rewriteAppPaths(fs.readFileSync(file, 'utf8'), servedApp);
    if (OFFLINE) text = offlineTransform(text, ext);
    return send(res, 200, text, type);
  }
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.log(`端口 ${PORT} 已被占用：服务可能已在运行，无需重复启动。`);
    process.exit(0);
  }
  console.error(err);
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Everything 本地站点: http://127.0.0.1:${PORT}/ ${OFFLINE ? '[离线模式 · Puter.js 已替换成本地替身]' : '[云模式]'}`);
  console.log(`已部署: ${deployed().join(', ') || '(无，先执行 build)'}`);
  console.log('Ctrl+C 停止');
  // 启动时检查一次上游更新（唯一一次自动联网检查），结果缓存供页面读取
  runUpdateCheck().then((d) => {
    console.log(d._offline
      ? `启动检查：无法连接 GitHub（${d._error}），应用仍可离线使用`
      : `启动检查：本地 ${d._head} / 上游 ${d._remote}，落后 ${d._behind} 个提交，${d._apps.length} 个应用有更新`);
  });
});
