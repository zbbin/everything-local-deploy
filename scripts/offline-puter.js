/* Everything 离线模式：Puter.js 本地替身
 * 用浏览器 localStorage + IndexedDB 模拟账号、KV 和文件系统。
 * 不联网、不需要 Puter 账号；AI / 邮件 / Worker / P2P 等云端能力不可用。
 */
(() => {
  const KV_PREFIX = 'everything.offline.kv:';
  const USER_KEY = 'everything.offline.user';
  const DB_NAME = 'everything_offline_files';
  const STORE = 'files';

  const appName = (location.pathname.split('/').filter(Boolean)[0] || 'app');
  const appDir = `/apps/${appName}`;

  const norm = (p) => {
    let s = String(p ?? '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (s.startsWith('~/')) s = s.slice(2);
    if (s.startsWith(appDir + '/')) s = s.slice(appDir.length + 1);
    return s.split('/').filter(Boolean).join('/');
  };
  const joinPath = (...parts) => parts.map(norm).filter(Boolean).join('/');

  const user = { username: 'offline', uuid: 'offline-user', email: 'offline@localhost', display_name: '本地用户' };
  localStorage.setItem(USER_KEY, JSON.stringify(user));

  const kv = {
    async get(key) {
      const raw = localStorage.getItem(KV_PREFIX + key);
      return raw === null ? null : JSON.parse(raw);
    },
    async set(key, value) {
      localStorage.setItem(KV_PREFIX + key, JSON.stringify(value));
      return true;
    },
    async del(key) {
      localStorage.removeItem(KV_PREFIX + key);
      return true;
    },
    // cap-table 用 puter.kv.add 做原子列表追加（CAS 快照）；没有它就会拒绝保存。
    async add(key, value) {
      const current = await kv.get(key);
      const list = Array.isArray(current) ? current : (current === null || current === undefined ? [] : [current]);
      // Puter 的 add 用 DynamoDB list_append：传数组时展开追加，而不是塞成嵌套数组。
      const next = [...list, ...(Array.isArray(value) ? value : [value])];
      localStorage.setItem(KV_PREFIX + key, JSON.stringify(next));
      return next;
    },
    async list(pattern = '*') {
      const re = new RegExp('^' + String(pattern).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
      return Object.keys(localStorage)
        .filter((k) => k.startsWith(KV_PREFIX))
        .map((k) => k.slice(KV_PREFIX.length))
        .filter((k) => re.test(k));
    },
    async flush() {
      Object.keys(localStorage).filter((k) => k.startsWith(KV_PREFIX)).forEach((k) => localStorage.removeItem(k));
      return true;
    },
  };

  const db = () => new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const tx = (mode, fn) => db().then((d) => new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
  // Puter 客户端用 code/status/message 识别“文件不存在”；中文提示匹配不上，
  // 会让应用把正常的首次读取当成致命错误（Video Studio 新建项目即因此失败）。
  const missingFile = (path) => Object.assign(new Error(`File does not exist: ${path}`), {
    code: 'subject_does_not_exist',
    status: 404,
    name: 'NotFoundError',
  });

  const entry = (path, blob) => ({
    name: path.split('/').pop() || '',
    path: '/' + path,
    dir: '/' + (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''),
    size: blob?.size ?? 0,
    type: blob?.type || 'application/octet-stream',
    is_dir: false,
    created: new Date().toISOString(),
    modified: new Date().toISOString(),
  });

  const fs = {
    async write(path, data, opts = {}) {
      const p = norm(path);
      let blob;
      if (data instanceof Blob) blob = data;
      else if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) blob = new Blob([data]);
      else if (data && typeof data === 'object' && data.blob instanceof Blob) blob = data.blob;
      else blob = new Blob([String(data ?? '')], { type: 'text/plain;charset=utf-8' });
      await tx('readwrite', (s) => s.put(blob, p));
      return entry(p, blob);
    },
    async read(path) {
      const p = norm(path);
      const blob = await tx('readonly', (s) => s.get(p));
      if (!blob) throw missingFile(p);
      return blob;
    },
    async delete(path) {
      const p = norm(path);
      const keys = await tx('readonly', (s) => s.getAllKeys());
      for (const k of keys) if (k === p || k.startsWith(p + '/')) await tx('readwrite', (s) => s.delete(k));
      return true;
    },
    async stat(path) {
      const p = norm(path);
      const blob = await tx('readonly', (s) => s.get(p));
      if (blob) return entry(p, blob);
      const keys = await tx('readonly', (s) => s.getAllKeys());
      if (keys.some((k) => k.startsWith(p + '/'))) return { name: p.split('/').pop(), path: '/' + p, is_dir: true, size: 0 };
      throw missingFile(p);
    },
    async readdir(path = '') {
      const p = norm(path);
      const keys = await tx('readonly', (s) => s.getAllKeys());
      const out = new Map();
      for (const k of keys) {
        if (p && !k.startsWith(p + '/')) continue;
        const rest = p ? k.slice(p.length + 1) : k;
        if (!rest) continue;
        const first = rest.split('/')[0];
        const child = p ? p + '/' + first : first;
        if (rest.includes('/')) out.set(child, { name: first, path: '/' + child, is_dir: true, size: 0 });
        else out.set(child, entry(child, await tx('readonly', (s) => s.get(k))));
      }
      return [...out.values()];
    },
    async exists(path) {
      try { await fs.stat(path); return true; } catch { return false; }
    },
    async mkdir() { return true; },
    async copy(src, dst) { return fs.write(dst, await fs.read(src)); },
    async move(src, dst) { const r = await fs.copy(src, dst); await fs.delete(src); return r; },
    async rename(src, dst) { return fs.move(src, dst); },
    async getReadURL(path) { return URL.createObjectURL(await fs.read(path)); },
    async getWriteURL() { throw new Error('离线模式不支持 getWriteURL'); },
  };

  const placeholderSVG = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="#181b22"/><text x="256" y="266" text-anchor="middle" fill="#9db4ff" font-family="sans-serif" font-size="24">离线模式：AI 生图不可用</text></svg>`;
  const dataURL = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(placeholderSVG)));

  const pickFile = (multiple = false, accept = '') => new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = multiple;
    if (accept) input.accept = accept;
    input.style.display = 'none';
    document.body.appendChild(input);
    input.addEventListener('change', () => {
      const files = [...input.files];
      input.remove();
      resolve(files.map((f) => ({ name: f.name, path: '/' + f.name, getFile: async () => f, file: f })));
    }, { once: true });
    input.click();
  });

  const offlineNotice = (what) => `【离线模式】${what} 需要 Puter 云端服务，本地无法执行。`;

  const core = {
    APIOrigin: location.origin,
    appDir,
    authToken: 'offline-token',
    env: { appName, appID: appName, user, isOffline: true },
    auth: {
      async isSignedIn() { return true; },
      async getUser() { return user; },
      async getuser() { return user; },
      async signIn() { return { user }; },
      async signOut() { return true; },
      async getProfilePicture() { return ''; },
    },
    kv,
    fs,
    ai: {
      async chat(prompt) { return offlineNotice('AI 对话'); },
      async txt2img() { return dataURL; },
      async img2txt() { return offlineNotice('图片识别'); },
      async speech2txt() { return offlineNotice('语音识别'); },
      async txt2speech() { return offlineNotice('语音合成'); },
    },
    ui: {
      async showOpenFilePicker(options = {}) { return pickFile(options.multiple, options.accept); },
      async showSaveFilePicker(options = {}) {
        const name = options?.suggestedName || 'download.txt';
        return { name, createWritable: async () => ({ write: async (blob) => {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob); a.download = name; a.click();
        }, close: async () => {} }) };
      },
      async showDirectoryPicker() { return pickFile(false); },
      async launchApp(name) { window.open('/' + name + '/', '_blank'); },
      async contextMenu() {}, async hideWindow() {}, async showWindow() {},
      get parentApp() { return { name: '' }; },
    },
    workers: {
      async create() { throw new Error(offlineNotice('远程 Worker')); },
      async exec() { throw new Error(offlineNotice('远程 Worker')); },
      async list() { return []; },
    },
    email: { async send() { throw new Error(offlineNotice('邮件发送')); } },
    notifications: {
      async show() {}, async requestPermission() { return 'denied'; },
      on() {}, off() {}, onPush() { return Promise.resolve(null); },
      async hasPermission() { return false; },
      async status() { return 'off'; },
      async enable() { return false; },
      async disable() { return true; },
      async notify() { return { scheduleId: 'offline-notification' }; },
      async cancel() { return true; },
      async dismiss() { return true; },
    },
    perms: { async request() { return true; }, async has() { return true; } },
    events: { on() {}, onLocal() {}, off() {}, emit() {} },
    peer: { async serve() { throw new Error(offlineNotice('P2P')); }, async connect() { throw new Error(offlineNotice('P2P')); } },
    site: { async create() { throw new Error(offlineNotice('网站托管')); }, async list() { return []; } },
    joinPath,
    isDir: async (p) => { try { return (await fs.stat(p)).is_dir === true; } catch { return false; } },
    readFile: async (p, o) => { const b = await fs.read(p); return o?.encoding === 'utf8' || o === 'utf8' ? b.text() : b; },
    writeFile: async (p, d) => fs.write(p, d),
    exists: async (p) => fs.exists(p),
    pickFiles: async (o) => pickFile(o?.multiple !== false, o?.accept),
    pickDirectory: async () => pickFile(false),
    signIn: async () => ({ user }),
    isSignedIn: async () => true,
    exit: () => {},
  };

  const anything = new Proxy(function () { return Promise.resolve(undefined); }, {
    get: (t, p) => (p === 'then' ? undefined : anything),
    apply: () => Promise.resolve(undefined),
  });
  window.puter = new Proxy(core, {
    get: (t, p) => (p in t ? t[p] : anything),
  });
  window.__everythingOffline = true;
  document.documentElement.setAttribute('data-everything-offline', '1');
})();
