# Everything 51 应用离线冒烟测试报告

- 测试时间：2026-12-05
- 测试环境：测试机 Chrome 无头浏览器（CDP 驱动），访问 `http://127.0.0.1:8099/`（`--offline`），每次使用全新浏览器配置。
- 判定标准：页面加载完成、DOM 正常渲染、无未捕获异常 / 控制台 error；每个应用等待约 2.2 秒。
- **结果：51/51 可打开；50/51 零报错。** `records` 仅有 1 条 Chrome 自动化环境提示（beforeunload 无用户手势），非应用故障。

> 这是启动与界面冒烟测试，不等于把所有编辑/保存功能逐项走完。Video Studio 的「新建项目 + 导入媒体」已单独实测通过。

## 本次修复的问题

| 问题 | 涉及应用 | 处理 |
|---|---|---|
| 离线替身找不到文件时抛中文消息，不匹配应用的 missing-file 判定 | Video Studio | 改为带 `code: subject_does_not_exist` / `status: 404` 的错误 |
| 应用写死 `/assets/...`、`/manifest.json`、`url(/assets/x.woff2)` 等根路径，单端口下互相串台 | 3d / contacts / meetings / photo-studio / whiteboard 等 | 服务端按来源应用重写为 `/<app>/assets/...`；缺失文件不再回退成 HTML |
| `puter.notifications` 缺少 `on/onPush/status/enable` 等方法 | Calendar | 离线替身补齐通知接口 |
| `puter.kv.add` 缺失 | Cap Table | 实现原子列表追加；传数组时展开，避免嵌套导致读取失败 |
| 根路径 `/favicon.ico`、`/organization.json` 404 | Assets / Whiteboard | 服务端返回兜底响应 |

## 逐应用结果

| 应用 | 状态 | DOM 节点 | 备注 |
|---|---|---:|---|
| 3d | 通过 | 1311 |  |
| accounting | 通过 | 11 |  |
| api-client | 通过 | 8 |  |
| assets | 通过 | 17 |  |
| audio-studio | 通过 | 641 |  |
| backgammon | 通过 | 433 |  |
| building-design | 通过 | 467 |  |
| cad | 通过 | 759 |  |
| calendar | 通过 | 282 |  |
| cap-table | 通过 | 305 |  |
| checkers | 通过 | 410 |  |
| chess | 通过 | 456 |  |
| childcare | 通过 | 326 |  |
| circuits | 通过 | 204 |  |
| contacts | 通过 | 88 |  |
| contracts | 通过 | 187 |  |
| crm | 通过 | 172 |  |
| documents | 通过 | 5319 |  |
| email | 通过 | 13 |  |
| expense | 通过 | 165 |  |
| field-service | 通过 | 475 |  |
| fleet | 通过 | 413 |  |
| help-desk | 通过 | 41 |  |
| hiring | 通过 | 321 |  |
| inventory | 通过 | 276 |  |
| invoicing | 通过 | 198 |  |
| legal | 通过 | 423 |  |
| meetings | 通过 | 53 |  |
| music-studio | 通过 | 2310 |  |
| notes | 通过 | 556 |  |
| parametric | 通过 | 507 |  |
| pdf | 通过 | 710 |  |
| photo-studio | 通过 | 935 |  |
| pos | 通过 | 202 |  |
| presentation | 通过 | 4276 |  |
| projects | 通过 | 137 |  |
| property-management | 通过 | 551 |  |
| records | 可用（提示） | 111 | 仅 Chrome 自动化提示：beforeunload 无用户手势，界面正常 |
| shifts | 通过 | 200 |  |
| signatures | 通过 | 131 |  |
| solitaire | 通过 | 206 |  |
| spreadsheet | 通过 | 4455 |  |
| sudoku | 通过 | 1197 |  |
| survey | 通过 | 3 |  |
| tasks | 通过 | 184 |  |
| teamchat | 通过 | 232 |  |
| time-tracking | 通过 | 159 |  |
| vector-studio | 通过 | 5 |  |
| video-studio | 通过 | 269 |  |
| whiteboard | 通过 | 311 |  |
| wiki | 通过 | 402 |  |

## 结论

全部 51 个应用在离线模式下均可正常打开并渲染界面，源码仓库未被修改。若某个应用的具体操作（保存、导出、AI 功能）仍报错，把应用名和提示发来单独处理。
