#!/usr/bin/env node
/**
 * HeyPuter/everything 本地部署助手
 *
 *   node everything-deploy.mjs list [--markdown]
 *   node everything-deploy.mjs install <app ...|all>
 *   node everything-deploy.mjs build   <app ...|all>
 *   node everything-deploy.mjs fix-rolldown <app ...|all>   # 修复 Vite 8.2.x 的 Windows 原生模块报错
 *   node everything-deploy.mjs start   <app> [--port N] [--host 127.0.0.1]
 *   node everything-deploy.mjs serve   <app> [--port N]   # 先 build 再静态预览
 *
 * 源码目录默认与本仓库同级的 everything/ 目录，可用 --root 或环境变量 EVERYTHING_ROOT 覆盖。
 */
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync, spawn } from 'node:child_process';

const require = createRequire(import.meta.url);

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'everything');
const argv = process.argv.slice(2);
const cmd = argv[0];
const flag = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const root = path.resolve(flag('--root', process.env.EVERYTHING_ROOT || DEFAULT_ROOT));
const srcDir = path.join(root, 'src');
const rest = argv.slice(1).filter((a) => !a.startsWith('--') && a !== 'all');
const all = argv.includes('all');
const isWin = process.platform === 'win32';
const NPM = isWin ? 'npm.cmd' : 'npm';

if (!fs.existsSync(srcDir)) {
  console.error(`找不到源码目录: ${srcDir}\n用 --root 指定 everything 仓库路径`);
  process.exit(1);
}

const apps = fs
  .readdirSync(srcDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && fs.existsSync(path.join(srcDir, d.name, 'package.json')))
  .map((d) => {
    const dir = path.join(srcDir, d.name);
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const cfg = ['vite.config.js', 'vite.config.mjs', 'vite.config.ts']
      .map((f) => path.join(dir, f))
      .find((f) => fs.existsSync(f));
    const portMatch = cfg ? fs.readFileSync(cfg, 'utf8').match(/port:\s*(\d{4,5})/) : null;
    return {
      name: d.name,
      dir,
      port: portMatch ? Number(portMatch[1]) : 5173,
      portExplicit: !!portMatch,
      installed: fs.existsSync(path.join(dir, 'node_modules')),
      built: fs.existsSync(path.join(dir, 'dist')),
      lock: fs.existsSync(path.join(dir, 'package-lock.json')),
      mock: fs.existsSync(path.join(dir, 'mock.html')),
      scripts: Object.keys(pkg.scripts || {}),
    };
  })
  .sort((a, b) => a.name.localeCompare(b.name));

const targets = all ? apps : apps.filter((a) => rest.includes(a.name));
if ((cmd === 'install' || cmd === 'build') && targets.length === 0) {
  console.error('未指定应用。用 list 查看名称，或直接写 all。');
  process.exit(1);
}

const run = (cwd, command, opts = {}) => {
  console.log(`\n>>> [${path.basename(cwd)}] ${command}`);
  const r = spawnSync(command, { cwd, shell: true, stdio: 'inherit', ...opts });
  return r.status === 0;
};

const freePort = (start) =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(freePort(start + 1)));
    s.once('listening', () => s.close(() => resolve(start)));
    s.listen(start, '127.0.0.1');
  });

switch (cmd) {
  case 'list': {
    if (argv.includes('--markdown')) {
      console.log('| 应用 | 端口 | 依赖已装 | 已构建 | 本地 mock |');
      console.log('|---|---|---|---|---|');
      for (const a of apps)
        console.log(`| ${a.name} | ${a.port}${a.portExplicit ? '' : ' (默认)'} | ${a.installed ? '是' : '否'} | ${a.built ? '是' : '否'} | ${a.mock ? '有' : '—'} |`);
    } else {
      console.log(`源码: ${root}\n应用总数: ${apps.length}\n`);
      console.log('应用'.padEnd(22) + '端口'.padEnd(10) + '已装依赖  已构建  mock');
      for (const a of apps)
        console.log(
          a.name.padEnd(22) +
            String(a.port + (a.portExplicit ? '' : '*')).padEnd(10) +
            (a.installed ? ' 是      ' : ' 否      ') +
            (a.built ? ' 是    ' : ' 否    ') +
            (a.mock ? ' 有' : ' —')
        );
      console.log('\n* = vite.config 未写死端口，Vite 默认 5173');
      console.log('访问地址: http://<应用名>.puter.localhost:<端口>/ 或 http://127.0.0.1:<端口>/');
    }
    break;
  }

  case 'install': {
    let ok = 0;
    for (const a of targets) {
      const command = a.lock ? 'npm ci' : 'npm install';
      if (run(a.dir, command)) ok++;
      else console.error(`!! ${a.name} 安装失败`);
    }
    console.log(`\n完成: ${ok}/${targets.length} 个应用依赖已安装`);
    break;
  }

  case 'build': {
    let ok = 0;
    for (const a of targets) {
      if (!a.installed && !fs.existsSync(path.join(a.dir, 'node_modules')))
        console.warn(`!! ${a.name} 尚未安装依赖，先执行 install`);
      if (run(a.dir, 'npm run build')) ok++;
      else console.error(`!! ${a.name} 构建失败`);
    }
    console.log(`\n完成: ${ok}/${targets.length} 个应用已构建 (产物在各 app 的 dist/)`);
    break;
  }

  case 'fix-rolldown': {
    // Vite 8.2.x 锁定的 rolldown 1.2.4~1.2.6 在部分 Windows 机器上原生 DLL 初始化失败。
    // 从已能正常加载的应用（如 notes 的 1.2.13）复制 rolldown 与 win32 binding 即可修复。
    const bindingPath = (a) =>
      path.join(a.dir, 'node_modules', '@rolldown', 'binding-win32-x64-msvc', 'rolldown-binding.win32-x64-msvc.node');
    const works = (a) => {
      const p = bindingPath(a);
      if (!fs.existsSync(p)) return null;
      try { require(p); return true; } catch { return false; }
    };
    const donor = apps.find((a) => works(a) === true);
    if (!donor) {
      console.error('没有找到可正常加载的 rolldown binding。请先安装 notes（vite 8.3 / rolldown 1.2.13），或执行:\n  npm install rolldown@latest --no-save --no-package-lock');
      process.exit(1);
    }
    const donorVer = JSON.parse(fs.readFileSync(path.join(donor.dir, 'node_modules/rolldown/package.json'), 'utf8')).version;
    console.log(`使用 ${donor.name} 的 rolldown ${donorVer} 作为修复源`);
    const list = all ? apps : apps.filter((a) => rest.includes(a.name));
    let fixed = 0;
    for (const a of list) {
      if (a.name === donor.name || works(a) !== false) continue;
      for (const sub of ['rolldown', '@rolldown/binding-win32-x64-msvc']) {
        const from = path.join(donor.dir, 'node_modules', sub);
        const to = path.join(a.dir, 'node_modules', sub);
        if (fs.existsSync(from)) {
          fs.mkdirSync(to, { recursive: true });
          fs.cpSync(from, to, { recursive: true, force: true });
        }
      }
      console.log(`  ${a.name}: ${works(a) ? '已修复' : '仍失败'}`);
      if (works(a)) fixed++;
    }
    console.log(`\n修复 ${fixed} 个应用。之后可重新 build / start。`);
    break;
  }

  case 'start':
  case 'serve': {
    const a = apps.find((x) => x.name === rest[0]);
    if (!a) {
      console.error('用法: start <应用名>');
      process.exit(1);
    }
    if (!fs.existsSync(path.join(a.dir, 'node_modules'))) {
      console.error(`${a.name} 还没安装依赖，先运行: node everything-deploy.mjs install ${a.name}`);
      process.exit(1);
    }
    const wanted = Number(flag('--port', a.port)) || a.port;
    const host = flag('--host', '127.0.0.1');
    const command =
      cmd === 'serve'
        ? `${NPM} run preview -- --host ${host} --port ${wanted}`
        : `${NPM} run dev -- --host ${host} --port ${wanted}`;
    const port = cmd === 'serve' ? wanted : undefined;
    (async () => {
      const finalPort = cmd === 'start' ? await freePort(wanted) : port;
      const finalCmd = command.replace(/--port \d+/, `--port ${finalPort}`);
      console.log(`\n>>> [${a.name}] ${finalCmd}`);
      console.log(`\n打开: http://${host}:${finalPort}/`);
      console.log(`或:   http://${a.name}.puter.localhost:${finalPort}/`);
      console.log('Ctrl+C 停止\n');
      const child = spawn(finalCmd, { cwd: a.dir, shell: true, stdio: 'inherit' });
      child.on('exit', (code) => process.exit(code ?? 0));
      process.on('SIGINT', () => child.kill('SIGINT'));
    })();
    break;
  }

  default:
    console.log(`用法:
  node everything-deploy.mjs list [--markdown]
  node everything-deploy.mjs install <app ...|all>
  node everything-deploy.mjs build   <app ...|all>
  node everything-deploy.mjs fix-rolldown <app ...|all>
  node everything-deploy.mjs start   <app> [--port N]
  node everything-deploy.mjs serve   <app> [--port N]
源码目录: ${root} (--root 可覆盖)`);
}
