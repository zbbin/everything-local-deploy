# Everything 本地部署工具包

把 [`HeyPuter/everything`](https://github.com/HeyPuter/everything) 的 51 个前端应用一次性部署为本机离线站点的完整方案：批量安装、构建、统一入口、Windows 服务、离线 Puter.js 替身、应用更新检测与一键更新。

> 本仓库只放**部署工具与文档**，不含上游源码、依赖和构建产物。

## 它能做什么

- 一键安装 / 构建 51 个应用，解决 Windows 上 Vite/rolldown 原生模块报错
- 一个端口（`127.0.0.1:8099`）访问全部应用，带图标、分类、搜索的导航页
- `--offline` 离线模式：把官方 `js.puter.com` 换成本地替身（本地账号 + localStorage KV + IndexedDB 文件系统），51 个应用无需联网即可打开
- 注册为 Windows 服务：主站点开机自启，Notes / Spreadsheet 手动启停
- 每个应用卡片显示更新状态，可一键更新（走 GitHub REST API，启动时检查一次）

## 目录

```
.
├── README.md
├── docs/
│   ├── deployment-guide.md      # 完整部署步骤、架构、端口表、FAQ、服务与更新机制
│   └── smoke-test-report.md     # 51 个应用离线冒烟测试逐项结果
└── scripts/
    ├── everything-deploy.mjs    # list / install / fix-rolldown / build / start / serve
    ├── everything-server.mjs    # 零依赖静态服务器 + 导航页 + 更新检测/更新接口
    ├── offline-puter.js         # 离线 Puter.js 替身（KV / FS / 通知 / 文件选择）
    ├── parallel-install.mjs     # 多应用并行 npm ci
    ├── smoke-all.mjs            # Chrome CDP 全量冒烟测试
    ├── install-services.ps1     # Windows 服务安装（nssm）
    ├── install-services.cmd     # 一键提权安装入口
    ├── uninstall-services.cmd   # 卸载服务
    ├── restart-services.cmd     # 重启主服务以加载新代码
    ├── start-everything.cmd     # 手动启动站点并打开浏览器
    ├── video-studio-gpu.cmd     # 备用：带 GPU 参数启动 Chrome
    └── everything-icon.ico      # 站点图标
```

## 快速开始

前置：Node.js ≥ 22.12、npm ≥ 10、Git。

```bash
# 1. 拉取上游源码（51 个应用的 monorepo）
git clone https://github.com/HeyPuter/everything.git
cd everything-local-deploy/scripts

# 2. 源码不在默认的 ../everything 时，先设置路径
#    export EVERYTHING_ROOT=/path/to/everything        # Linux/macOS/Git Bash
#    set EVERYTHING_ROOT=D:\path\to\everything          # CMD

# 3. 批量安装依赖并构建
node parallel-install.mjs
node everything-deploy.mjs fix-rolldown all
node everything-deploy.mjs build all

# 4. 启动统一入口
node everything-server.mjs --port 8099 --offline
```

打开 <http://127.0.0.1:8099/>。更完整的说明（含逐应用端口、生产静态托管、服务安装、更新机制、故障排查）见 [`docs/deployment-guide.md`](docs/deployment-guide.md)。

## 说明

- 上游 `HeyPuter/everything` 是 **前端应用集合**，不是 Puter 平台本体；登录 / 存储 / AI 默认连官方 `js.puter.com`。本工具包的 `--offline` 模式把这些调用替换为浏览器本地实现。要自建完整后端应部署 `HeyPuter/puter`。
- 源码仓库本身不会被修改：离线改写发生在 HTTP 响应阶段。
- Windows 服务需要下载 [nssm 2.24](https://nssm.cc/release/nssm-2.24.zip)，把 `win64/nssm.exe` 放到 `scripts/tools/nssm-2.24/win64/` 后再运行 `install-services.cmd`。
- 上游源码遵循 AGPL-3.0；本仓库中的脚本与文档按原样提供，使用前请自行确认符合你的场景。

## 测试

`docs/smoke-test-report.md` 记录了在离线模式下用无头 Chrome 逐个打开 51 个应用的结果：51/51 可打开，50/51 控制台零错误。可用 `scripts/smoke-all.mjs` 复测。
