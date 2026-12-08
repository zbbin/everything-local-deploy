#!/usr/bin/env node
/** 并行 npm ci：把 src/ 下所有未装依赖的应用装好，最多 6 个并发。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'everything');
const SRC = path.join(ROOT, 'src');
const CONC = 6;
const LOGDIR = process.env.TEMP || '/tmp';

const apps = fs.readdirSync(SRC, { withFileTypes: true })
  .filter((d) => d.isDirectory() && fs.existsSync(path.join(SRC, d.name, 'package.json')) && !fs.existsSync(path.join(SRC, d.name, 'node_modules')))
  .map((d) => d.name)
  .sort();

const keys = ['PATH', 'Path', 'HOME', 'USERPROFILE', 'TEMP', 'TMP', 'TMPDIR', 'SystemRoot', 'ComSpec', 'APPDATA', 'LOCALAPPDATA', 'NUMBER_OF_PROCESSORS', 'OS', 'PATHEXT', 'NODE_OPTIONS'];
const env = {};
for (const k of keys) if (process.env[k]) env[k] = process.env[k];

let idx = 0, ok = 0, fail = 0;
const total = apps.length;
console.log(`待安装 ${total} 个应用，并发 ${CONC}`);

const next = () => {
  if (idx >= total) {
    if (ok + fail === total) console.log(`\n完成: OK=${ok} FAIL=${fail}`);
    return;
  }
  const app = apps[idx++];
  const log = path.join(LOGDIR, `everything-${app}-install.log`);
  const fd = fs.openSync(log, 'w');
  const p = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci'], {
    cwd: path.join(SRC, app), env, shell: true, stdio: ['ignore', fd, fd],
  });
  p.on('exit', (code) => {
    fs.closeSync(fd);
    if (code === 0) { ok++; console.log(`OK   ${app}`); }
    else { fail++; console.log(`FAIL ${app}  日志: ${log}`); }
    next();
  });
};
for (let i = 0; i < Math.min(CONC, total); i++) next();
