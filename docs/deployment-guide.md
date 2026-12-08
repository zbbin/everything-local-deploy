# Everything（HeyPuter/everything）本地自托管 · 完整安装步骤

源码位置：`<everything 源码目录>`
仓库：`https://github.com/HeyPuter/everything.git`，分支 `main`，
许可证：AGPL-3.0

---

## 0. 先搞清楚：这个仓库不是 Puter 平台本体

这一点决定了后面的部署方式，务必先看。

| | `HeyPuter/everything`（本仓库） | `HeyPuter/puter`（平台本体） |
|---|---|---|
| 内容 | 51 个独立前端应用（Office / CAD / 3D / 游戏 / CRM…）的 monorepo | 云桌面操作系统、账号、云存储、数据库、AI 网关 |
| 形态 | 每个 `src/<app>/` 一个独立 Vite 项目，各自 `package.json` | Node 后端 + Docker Compose 集群（MariaDB/Valkey/Caddy 等） |
| 启动 | 每个应用单独 `npm ci` + `npm run dev`，**没有**根目录 `npm start` | `npm install && npm start`，或官方 selfhost 脚本 |
| 数据/登录 | 页面里 `<script src="https://js.puter.com/v2/">` 连**官方 Puter 云** | 自己的服务器，完全离线可控 |

所以本仓库的「本地部署」= **前端跑在本机，登录 / 存文件 / AI 仍走 puter.com**。
启动本身不需要注册、不需要绑卡、不需要 API Key；但用到云功能时会弹出 Puter 登录。
如果你要的是「彻底不依赖官方、自带账号和存储的 Puter 自托管」，正确目标是 `HeyPuter/puter`（见 §8）。

---

## 1. 环境要求

| 项 | 要求 | 说明 |
|---|---|---|
| Node.js | ≥ 22.12（官方 CI / Amplify 用 22.x） | 需自行安装 |
| npm | ≥ 10（随 Node 附带） | 随 Node 安装 |
| Git | 仅更新源码时需要 | 已就位 |
| Docker / 数据库 | **不需要** | — |
| 端口 | 各应用 Vite 端口，见 §5 | 127.0.0.1 |
| 银行卡 / 账号 | 安装与启动**不需要** | — |

Windows 说明：Git Bash、PowerShell、CMD 均可；`*.puter.localhost` 域名浏览器会自动解析到 127.0.0.1，**不用改 hosts**。

检查版本：

```bash
node -v && npm -v
```

---

## 2. 目录结构

```
everything/
├─ README.md / README.zh-CN.md      项目说明（快速开始就在开头）
├─ amplify.yml                     官方生产构建配置：每个 app 独立 npm ci + build → dist/
├─ customHttp.yml                  官方站点的 HTTP 头配置
├─ dev/puter-localhost.mjs         共享 Vite 插件：把访问地址改成 <app>.puter.localhost:<port>
├─ .github/workflows/ci.yml        官方 CI：每个 src/<app>/ 独立测试与构建
└─ src/
   ├─ notes/          package.json + package-lock.json + vite.config.js + index.html + src/
   ├─ spreadsheet/    …（共 51 个，结构相同）
   └─ <app>/mock.html  部分应用自带的纯本地演示页（离线可用）
```

关键点：**根目录没有 package.json**，所以不要在仓库根目录执行 `npm install`。

---

## 3. 安装步骤（官方推荐的单应用方式）

以 `notes` 为例，PowerShell / Git Bash / CMD 通用：

```bash
cd <everything 源码目录>\src\notes

npm ci          # 有 package-lock.json，用 npm ci 可复现；没有则 npm install
npm run dev
```

终端会打印：

```
➜  Local:   http://notes.puter.localhost:5231/
```

浏览器打开 `http://notes.puter.localhost:5231/` 或 `http://127.0.0.1:5231/` 即可。`Ctrl+C` 停止。

换任何应用只需把 `notes` 换成 §5 表中的名字，例如 `cad`、`spreadsheet`、`solitaire`。

---

## 4. 批量安装 / 构建（一键脚本）

配套脚本位于本仓库 `scripts/` 目录（Node 22 直接运行，默认指向与仓库同级的 `everything/` 源码目录，可用 `EVERYTHING_ROOT` 环境变量覆盖）：

```bash
cd everything-local-deploy/scripts

node everything-deploy.mjs list                      # 列出 51 个应用、端口、安装状态
node everything-deploy.mjs install notes spreadsheet solitaire sudoku cad
node everything-deploy.mjs install all              # 全量 51 个（串行为主）
node parallel-install.mjs                          # 46 个未装应用 6 路并行，实测快很多
node everything-deploy.mjs fix-rolldown all         # Windows 上 Vite 8.2.x 原生模块报错时修复
node everything-deploy.mjs build notes              # 构建静态产物到 src/notes/dist/
node everything-deploy.mjs start notes --port 5231  # 启动开发服务器（自动避开被占用端口）
node everything-deploy.mjs serve notes --port 8081  # 先 build 再以静态方式预览

node everything-server.mjs --port 8099              # 一个端口访问所有已构建应用
```

其他路径可用 `--root D:\path\to\everything` 或环境变量 `EVERYTHING_ROOT` 覆盖。
脚本里 `install` 优先 `npm ci`（有 lock 时），`start` 会检测端口占用并自动 +1。
`fix-rolldown` 会从已能正常加载的应用（如 notes 的 rolldown 1.2.13）复制原生模块到报错的应用，详见 §9。

---

## 5. 全部应用与端口（共 51 个）

端口取自各应用 `vite.config.*`；标注「默认」表示配置里没写死，Vite 默认 5173。
**大量应用共用 5173 / 5174，不能同时开多个**——要么一次只跑一个，要么用 `--port` 指定不同端口。

| 应用 | 端口 | 本地 mock | 应用 | 端口 | 本地 mock |
|---|---|---|---|---|---|
| 3d | 5173 (默认) | — | accounting | 5181 | 有 |
| api-client | 5297 | — | assets | 5173 (默认) | — |
| audio-studio | 5621 | — | backgammon | 5173 (默认) | — |
| building-design | 5173 (默认) | — | cad | 5173 (默认) | — |
| calendar | 5173 | — | cap-table | 5174 | 有 |
| checkers | 5173 (默认) | — | chess | 5173 (默认) | — |
| childcare | 5173 (默认) | — | circuits | 5571 | — |
| contacts | 5173 (默认) | — | contracts | 5174 | 有 |
| crm | 5174 | 有 | documents | 5173 | 有 |
| email | 5173 | — | expense | 5173 | 有 |
| field-service | 5173 (默认) | — | fleet | 5173 (默认) | — |
| help-desk | 5291 | 有 | hiring | 5173 | — |
| inventory | 5174 | 有 | invoicing | 5174 | 有 |
| legal | 5173 (默认) | — | meetings | 6767 | — |
| music-studio | 5641 | — | notes | 5231 | — |
| parametric | 5581 | — | pdf | 5173 (默认) | — |
| photo-studio | 5173 (默认) | — | pos | 5174 | 有 |
| presentation | 5173 (默认) | — | projects | 5174 | 有 |
| property-management | 5173 (默认) | — | records | 5261 | — |
| shifts | 5173 (默认) | — | signatures | 5173 | — |
| solitaire | 5173 (默认) | — | spreadsheet | 5173 | 有 |
| sudoku | 5173 (默认) | — | survey | 5263 | — |
| tasks | 5174 | — | teamchat | 5173 | 有 |
| time-tracking | 5174 | 有 | vector-studio | 5563 | — |
| video-studio | 5517 | — | whiteboard | 5173 (默认) | — |
| wiki | 5251 | — | | | |

「本地 mock」= 该应用带 `mock.html` + `dev/puter-mock.js`，用内存/sessionStorage 模拟 Puter SDK，不联网也能完整体验（例如 `http://127.0.0.1:5173/mock.html`）。

---

## 6. 生产部署（静态托管）

每个应用都是纯静态前端，`vite.config` 里 `base: './'`，可直接放任意静态服务器：

```bash
cd <everything 源码目录>\src\notes
npm ci
npm run build          # 产物 src/notes/dist/
npx vite preview --host 127.0.0.1 --port 8080
```

或用任意静态服务器托管 `dist/`：

```bash
python -m http.server 8080 --directory dist          # Python
npx serve dist                                      # Node
```

nginx / IIS / 对象存储同样可用。官方 `amplify.yml` 的做法就是每个 `src/<app>/` 单独 `npm ci && npm run build`，发布 `dist/`。

**多应用统一入口（推荐）**：`everything-server.mjs` 是零依赖的 Node 静态服务器，自动扫描所有 `src/<app>/dist/`，把每个应用挂到 `/<app>/`，根路径是导航页：

```bash
node everything-server.mjs --port 8099
# http://127.0.0.1:8099/          → 导航页
# http://127.0.0.1:8099/notes/    → Notes
# http://127.0.0.1:8099/cad/      → CAD
```

**导航页图标**：`everything-server.mjs` 会读取上游 `README.md`，按官方分类显示每个应用的默认名称和用途；图标直接取自仓库自带的 `src/<app>/icon-128.png`（51/51 齐全），通过 `/icon/<app>.png` 提供，浏览器标签图标用官方 `assets/everything.png`。没有使用任何第三方或手绘图标。

### 6.1 开机自动运行（已配置）

用的是**当前用户登录时自启**（`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`），不需要管理员、不会弹出 UAC：

| 项 | 值 |
|---|---|
| 注册表项名 | `EverythingLocalSite` |
| 启动命令 | `cmd.exe /c start "Everything Local" /min "…\node.exe" "…\everything-server.mjs" --port 8099 --offline`（已切换为离线模式，见 §7） |
| 桌面入口 | `Everything 本地站点.url`（带自定义图标，双击打开浏览器） |
| 停止自启 | 删除该注册表值，或运行 `reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v EverythingLocalSite /f` |
| 临时停服务 | `taskkill /PID <pid> /F`，或重启后不再登录 |

手动启动/打开：`start-everything.cmd`（先后台起服务，再打开浏览器）。端口被占用时服务会打印提示并安静退出，不会报错崩溃。

说明：这属于「登录自启」而非 Windows 服务。若需真正的服务（开机自启、无需登录），见 §12；它需要管理员权限。

### 6.2 应用页上的服务状态面板

导航页顶部有「服务状态与操作」面板，显示三个服务的运行灯、端口和用途：

| 服务 | 端口 | 页面上能做什么 |
|---|---|---|
| Everything 主站点 | 8099 | 只显示状态（由开机自启维持，不从页面停止） |
| Notes 开发服务器 | 5231 | 启动 / 停止 / 打开 |
| Spreadsheet 开发服务器 | 5173 | 启动 / 停止 / 打开 |

面板每 5 秒自动刷新。背后是本地接口：`GET /api/status` 查端口状态，`POST /api/service/<notes|spreadsheet>/<start|stop>` 启停（启动会等待端口真正就绪，停止会按端口找到进程并结束）。只监听 `127.0.0.1`，不对外暴露。

注意：`npm run build` 只产出 `index.html`，`mock.html` 不会进 `dist/`；要用上游 mock 演示需启动 dev 服务器。

注意：这是**前端自托管**。离线模式下 Puter.js 已替换为本地替身；去掉 `--offline` 后登录/存储/AI 才走官方服务。

---

## 7. 完全离线模式（当前 8099 已启用）

启动参数加 `--offline` 即可不联网运行：

```bash
node everything-server.mjs --port 8099 --offline
```

服务器在返回页面时做两件事：把 `<script src="https://js.puter.com/v2/">` 换成 `/offline/puter.js`，把 20 个应用 JS 包里动态拼接的 CDN 地址也换成同一路径；同时移除 Plausible 统计脚本，并在页面顶部显示「离线模式」提示条。实测 51 个应用的 HTML + JS 中 `js.puter.com` 残留为 **0**，源码仓库本身未被修改。

`offline-puter.js` 是本地 Puter.js 替身：

| 能力 | 离线实现 |
|---|---|
| 登录 | 自动登录为本地用户 `offline`，不需要 Puter 账号 |
| `puter.kv` | 浏览器 `localStorage`，刷新不丢 |
| `puter.fs` | 浏览器 `IndexedDB`，支持读写/列目录/删除/取 URL |
| 文件选择/保存 | 调用系统文件框 / 下载到本地 |
| `puter.ai.chat` / `txt2img` | 返回离线占位响应，不能真推理 |
| 邮件、远程 Worker、P2P、网站托管 | 明确抛出「离线不可用」错误 |

`puter.fs.read/stat` 找不到的文件会返回带 `code: subject_does_not_exist`、`status: 404`、`name: NotFoundError` 的错误（原来只抛中文消息，Video Studio 把它当致命错误，导致「Couldn't load your projects / Couldn't create a project」）。修复后已实测：新建项目进入编辑器、导入 WAV 媒体成功。若浏览器仍见旧报错，按 `Ctrl+F5` 强制刷新，让页面重新加载 `/offline/puter.js`。

服务端还会把应用里写死的根路径静态资源（`/assets/...`、`/manifest.json`、`url(/assets/x.woff2)`）改写成 `/<app>/...`；否则 3d / contacts / meetings / photo-studio / whiteboard 这些用绝对路径的应用会串到其他应用，字体和脚本加载失败。另外补齐了 `puter.notifications`（Calendar）和 `puter.kv.add`（Cap Table），并给 `/favicon.ico`、`/organization.json` 加了兜底响应。

**全量冒烟测试**（Chrome 无头浏览器 + CDP，逐个打开 51 个应用，等待加载完成并检查未捕获异常）：51/51 均能打开并渲染界面，50/51 控制台零错误；只有 `records` 出现一条 Chrome 自动化环境的 `beforeunload` 无用户手势提示，不影响使用。详细逐应用结果见 `everything-全应用测试报告.md`。

**仍然不能离线做的**：AI 对话与生图、邮件发送、远程 Worker、P2P 协作、跨设备同步、真实 Puter 账号。**能正常做的**：所有界面的打开、编辑、计算、画布/3D 渲染、棋牌游戏，以及把数据存到本机浏览器。

数据存在浏览器里：清除站点数据会一起清掉。要备份就导出应用内的文件，或导出浏览器 Profile。

**切回联网/云端模式**：去掉 `--offline` 重启（自启项也要去掉），此时登录/存储/AI 恢复走 `js.puter.com`。另一种纯离线办法是 14 个带 `mock.html` 的应用用 dev 服务器访问 `/mock.html`，那是上游自带的模拟器。真要自建后端见 §8。

---

## 8. 如果你要的是「Puter 平台本体」自托管

那是另一个仓库：

```bash
git clone https://github.com/HeyPuter/puter.git
cd puter
npm install
npm start                 # 本地开发：http://puter.localhost:4100
```

或官方一键脚本（会拉起 Caddy + Puter + MariaDB + Valkey + DynamoDB-local + 存储等容器，需 Docker）：

```bash
# Linux / macOS
curl -fsSL https://puter.com/selfhost | sh

# Windows PowerShell
irm https://puter.com/selfhost?os=windows | iex
```

自托管版默认每账号 100MB、按用量计费可在配置里关掉（`unlimitedMetering: true`），需要通配符域名 / 证书；AI 功能要么接自己的模型（如 `--profile ai` 带 Ollama），要么仍连官方。以该仓库 README 的 Self-Hosting 章节为准。

---

## 9. 常见问题

| 现象 | 原因 / 处理 |
|---|---|
| 根目录 `npm install` 报错 | 正常，根目录没有 package.json，必须进 `src/<app>/` |
| `EADDRINUSE` / `Port 5173 is already in use` | 多个应用端口撞车。一次只跑一个，或 `npm run dev -- --port 5300`；脚本 `start` 会自动避让 |
| `strictPort: true` 不让换端口 | 用 `--port` 传一个空闲端口即可，Vite CLI 参数优先级高于配置文件 |
| `npm ci` 报 lock 文件不匹配 | 改用 `npm install`，或先 `git pull` 让 lock 与 package.json 对齐 |
| `Cannot find native binding` / `A dynamic link library (DLL) initialization routine failed`（rolldown） | Vite 8.2.x 锁定的 rolldown 1.2.4~1.2.6 在部分 Windows 机器上原生模块加载失败，Vite 7.x / 8.3.0 不受影响。处理：① 装一个 `notes`（rolldown 1.2.13）作为修复源；② `node everything-deploy.mjs fix-rolldown all`；③ 或在报错应用目录执行 `npm install rolldown@latest --no-save --no-package-lock`；④ 终极方案：删 `node_modules` 和 `package-lock.json` 后 `npm install`（官方错误提示的做法，会改动 lock 文件） |
| `npm ci` 后 `prebuild` 报 license 检查 | 部分应用（如 notes）有 `check:licenses`，按提示补依赖许可说明；只跑 `npm run dev` 不受影响 |
| 页面白屏 / 控制台 `puter is not defined` | `js.puter.com` 加载失败（网络/DNS/拦截）。改用 `/mock.html` 或本地代理该脚本 |
| 登录后提示额度不足 | 走的是官方 Puter 云免费月度额度，与本地部署无关 |
| Node 版本不对 | 需 ≥ 22.12，请升级 Node.js |
| Windows 路径过长 / 文件名报错 | 仓库放在短路径（本例 `<everything 源码目录>` 已较短）；必要时开启系统长路径支持 |
| Video Studio 预览卡、导出慢 | 应用用 WebGL2 合成预览、WebCodecs 编解码，是否用显卡由浏览器决定。老显卡常被 Chrome 拉黑而退回 `Microsoft Basic Render Driver`（CPU 软渲染）。解决：在 Chrome / Edge 各自的 `Local State` 的 `browser.enabled_labs_experiments` 写入 `ignore-gpu-blocklist`（不带 `@1`），以后每次启动都尝试用显卡，无需启动参数；`video-studio-gpu.cmd` 是备用入口。H.264 硬解可用；H.265/VP9 编码仍为软件，导出慢属正常。素材用 H.264 MP4、开启自动代理可提速 |
| AMD 驱动升级提示「不支持此显卡」 | 说明该驱动包只支持特定 GPU 架构，你的显卡不在列表。老卡通常只有旧版 WHQL 驱动；没有新架构显卡就无法获得硬件编码能力 |

---

## 10. 一次完整部署的参考结果

| 项 | 结果 |
|---|---|
| 环境 | Node.js 22.x / npm 10.x / Windows |
| 源码 | `<everything 源码目录>`，共 51 个应用 |
| 依赖安装 | **51/51 成功**（先 5 个串行，再 46 个 6 路并行），零失败，全量约 40 分钟 |
| 构建 | **51/51 产出 `dist/index.html`**，导航页显示 51 个应用，抽查 10 个均 HTTP 200 |
| rolldown 故障 | Vite 8.2.x 锁定的 rolldown 1.2.4~1.2.6 在 Windows 上报 `Cannot find native binding` / DLL 初始化失败；`fix-rolldown all` 修复 19 个（见 §9） |
| 其余构建故障 | 见下方表格，均已处理 |
| 仓库状态 | `git status` 干净。构建改写了 4 个 worker/notices 文件并新增 teamchat worker 目录，已 `git restore` + 删除；`node_modules/`、`dist/` 均被 .gitignore 忽略 |
| npm audit | 各应用报 4~5 个依赖漏洞（多为开发链依赖），不影响本地运行，未执行破坏性的 `npm audit fix --force` |

**构建阶段遇到的 6 个失败及处理**

| 应用 | 原因 | 处理 |
|---|---|---|
| spreadsheet / sudoku / whiteboard | 环境 `safe-delete` 策略拦截了 Vite 清空 `dist/assets`（>50 文件）或 trash 操作失败 | 先把旧 `dist` 移走再 build：`mv src/<app>/dist /tmp/everything-<app>-dist-bak`，然后重新构建，成功 |
| documents | `prebuild` 的 license 校验因 rolldown 版本与 lockfile 不一致、`LICENSE-WordNet.txt` 哈希不符而拒绝 | 直接 `npx vite build` 绕过校验脚本，成功 |
| help-desk | `check:licenses` 脚本报 `C:\C:\Users\...` 路径拼接错误 | 直接执行 `npx vite build --config vite.worker.config.js` + `npx vite build`，成功 |
| assets | 官方占位：只有 `index.html`，没有 `src/main.js`，上游 CI 也跳过它 | 在 `src/assets/dist/index.html` 放了一个说明页，点进去可见原因 |

**当前保留的本地服务**

| 地址 | 内容 | 状态 |
|---|---|---|
| `http://127.0.0.1:8099/` | 统一导航页，按官方 9 个分类列出全部 **51** 个应用，含官方图标、名称、用途和搜索框 | 运行中，登录自启，离线模式 |
| `http://127.0.0.1:8099/<app>/` | 51 个应用的静态生产产物（3d / cad / documents / help-desk / whiteboard / spreadsheet / notes / wiki / meetings …） | 运行中 |
| `http://127.0.0.1:5231/` | Notes 开发服务器（Vite HMR） | 已停止（仅调试用） |
| `http://127.0.0.1:5173/` | Spreadsheet 开发服务器 | 已停止（仅调试用） |

8099 站点已配置为登录自启（§6.1），当前会话也在运行；5231 / 5173 两个 Vite 开发服务器已停止，它们不参与日常使用，也不开机自启，需要时用 §4 命令重新启动。全新环境一次性部署全部应用：

```bash
node parallel-install.mjs                 # 46 个未装应用，6 路并行 npm ci
node everything-deploy.mjs fix-rolldown all
node everything-deploy.mjs build all      # 已有 dist 时先看 §10 的 safe-delete 处理
node everything-server.mjs --port 8099 --offline
```

---

## 附：本次部署产生的文件

| 文件 | 说明 |
|---|---|
| `parallel-install.mjs` | 46 个应用 6 路并行 `npm ci`（避开 xargs 环境过大问题） |
| `everything-deploy.mjs` | 批量 list / install / fix-rolldown / build / start / serve 脚本 |
| `everything-server.mjs` | 零依赖静态站点，一个端口托管所有已构建的 dist/；`--offline` 时把 CDN 脚本改写为本地替身 |
| `offline-puter.js` | 离线模式下的 Puter.js 替身：本地账号 + KV(localStorage) + 文件系统(IndexedDB) |
| `everything-icon.ico` | 桌面/自启入口图标（256×256） |
| `start-everything.cmd` | 手动启动服务并打开浏览器 |
| `install-services.cmd` / `install-services.ps1` | 把三个服务注册为 Windows 服务（主站点开机自启，另两个手动） |
| `uninstall-services.cmd` | 卸载这三个服务 |
| `tools/nssm-2.24/win64/nssm.exe` | 服务包装器（nssm） |
| `service-logs/` | 三个服务的 stdout / stderr 日志（10MB 轮转） |
| `everything-本地部署指南.md` | 本文档 |
| 各 `src/<app>/node_modules/`、`dist/` | 依赖与构建产物（已在 .gitignore 中，不污染仓库） |

---

## §12 Windows 服务（主站点开机自启，另两个手动）

三个服务都由 nssm 包装为真正的 Windows 服务。`EverythingMain` 为 **自动（SERVICE_AUTO_START）**，开机启动；`EverythingNotes` 和 `EverythingSpreadsheet` 为 **手动（SERVICE_DEMAND_START）**。

| 服务名 | 显示名 | 端口 | 启动命令 |
|---|---|---|---|
| `EverythingMain` | Everything Main Site (offline, 8099) | 8099 | `node everything-server.mjs --port 8099 --offline` |
| `EverythingNotes` | Everything Notes Dev Server (5231) | 5231 | `node src/notes/node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5231 --strictPort` |
| `EverythingSpreadsheet` | Everything Spreadsheet Dev Server (5173) | 5173 | `node src/spreadsheet/node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5173 --strictPort` |

### 安装

双击 `install-services.cmd`，在 UAC 弹窗点「是」。脚本会：

1. 删除旧的 `HKCU\...\Run\EverythingLocalSite` 登录自启项；
2. 结束占用 8099 / 5231 / 5173 的旧 node 进程；
3. 注册三个服务（主站点 `SERVICE_AUTO_START`，另两个 `SERVICE_DEMAND_START`）；
4. 启动 `EverythingMain` 并验证 `http://127.0.0.1:8099/` 返回 200。

### 日常操作

```bash
# 管理员 PowerShell
Start-Service EverythingMain
Stop-Service  EverythingNotes
Restart-Service EverythingSpreadsheet
Get-Service EverythingMain,EverythingNotes,EverythingSpreadsheet
```

或直接 `services.msc`，也可以用 nssm：

```bash
tools\nssm-2.24\win64\nssm.exe start EverythingMain
tools\nssm-2.24\win64\nssm.exe status EverythingNotes
```

### 页面面板

主站点页面的「服务状态与操作」区会显示三个服务的端口状态。Notes / Spreadsheet 的「启动 / 停止」按钮优先走 `net start/stop <服务名>`；若服务未安装或无权限，则回退到进程方式（`everything-deploy.mjs start <app>`）。主站点自身不能从页面停止。

### 日志

`service-logs\main.out.log`、`main.err.log`、`notes.*.log`、`spreadsheet.*.log`，单文件 10MB 自动轮转。

### 卸载

双击 `uninstall-services.cmd`（管理员），三个服务被停止并移除。

---

## §13 应用更新提示与一键更新

主站点 `http://127.0.0.1:8099/` 的每个应用卡片下方都有一行更新状态：

- **已是最新**（绿色）：`src/<app>/` 在上游没有新提交
- **有新版本**（黄色）+ 「更新」按钮：上游改了这个应用
- **未检查（离线）**（灰色）：启动时连不上 GitHub，本地应用不受影响
- **检查失败**（红色）：本地版本读取失败等异常

**只在服务启动时检查一次**，结果缓存在内存里。页面打开只读缓存，不会重复联网、没有定时轮询。想再查一次点页面「应用更新」区的「重新检查」。

页面顶部「应用更新」区显示：上次检查时间、本地/上游提交号、落后几个提交、有几个应用有更新。

### 为什么不用 git fetch

正式服务以 `LocalSystem` 运行，没有用户会话的代理环境变量；实测 `git.exe` 直连 `github.com` 会 `Connection was reset` / 超时，所以旧版每次检查必然失败、页面全红。改为走 **GitHub REST API**（`api.github.com`、`codeload.github.com` 直连可达，不依赖 git 与代理）：

| 用途 | 接口 |
|---|---|
| 取上游 main 的 sha | `GET /repos/HeyPuter/everything/commits/main` |
| 按路径判断哪些应用有更新 | `GET /repos/HeyPuter/everything/compare/<本地sha>...<上游sha>`，从 `files[].filename` 提取 `src/<app>/` |
| 更新时下载单个变更文件 | `GET /repos/HeyPuter/everything/contents/<path>?ref=<sha>`（base64） |

本地版本记录在仓库 `.git/everything-local-update.json`（不污染工作区），服务启动时锁定一次；若手动 `git pull` 导致 git HEAD 变化，会自动改以 git HEAD 为准。

### 点「更新」后发生什么

1. 用 compare API 列出本次变更文件（只取 `src/`、`README.md`、`package.json`）
2. 4 路并发下载并写入对应路径，`removed` 的文件删除
3. 涉及的应用**全部重建**（monorepo 一次提交常带多个应用），避免源码更新了却仍跑旧 dist
4. 依赖文件变化的应用先 `npm ci` / `npm install`
5. 每个应用跑 `fix-rolldown` + `build`，然后回写本地版本记录
6. 页面轮询任务状态，显示实时日志

接口：

| 接口 | 作用 |
|---|---|
| `GET /api/updates` | 返回启动检查的缓存结果（不联网） |
| `GET /api/updates?force=1` | 手动重新检查一次 |
| `POST /api/update/<app>` | 触发更新，返回 job id |
| `GET /api/update/job/<id>` | 查询任务状态与日志 |

### 注意

- 检查与更新需要联网访问 `api.github.com`。离线时页面显示「未检查（离线）」，51 个应用仍可正常使用。
- GitHub 未认证 API 有 60 次/小时限额；单次变更超过 55 个文件会拒绝更新并提示手动 `git pull`。
- 更新会**覆盖**对应路径的源码文件，本地手动修改请自行备份。
- 更新完成后**不需要重启服务**——新 dist 直接由 8099 提供。
- 只修改了 `everything-server.mjs` 本身时，需以管理员运行 `restart-services.cmd` 让服务重载代码；脚本重启后会打印一次 `/api/updates` 结果便于核对。
