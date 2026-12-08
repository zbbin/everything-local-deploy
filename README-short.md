# Everything 本地部署工具包

把 [HeyPuter/everything](https://github.com/HeyPuter/everything) 的 51 个前端应用部署为本机离线站点：批量安装构建、单端口统一入口、离线 Puter.js 替身、Windows 服务、应用更新检测与一键更新。

**特性**
- 一个端口访问全部应用，带图标、分类、搜索的导航页
- `--offline` 模式：登录/存储走浏览器本地，无需官方账号
- Windows 服务：主站点开机自启，两个开发服务器手动启停
- 每个应用卡片显示更新状态，可一键更新

**快速开始**

```bash
git clone https://github.com/HeyPuter/everything.git
cd everything-local-deploy/scripts
node parallel-install.mjs
node everything-deploy.mjs fix-rolldown all
node everything-deploy.mjs build all
node everything-server.mjs --port 8099 --offline
```

打开 <http://127.0.0.1:8099/>。源码不在默认的 `../everything` 时，设置 `EVERYTHING_ROOT` 环境变量。

完整文档：[deployment-guide.md](docs/deployment-guide.md) · 测试结果：[smoke-test-report.md](docs/smoke-test-report.md)
