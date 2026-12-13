# M2 同页验收索引

这里是回放入口，不是发布签字。日志、截图和 JSON 必须注明实际跑的是**旧网页基线、冻结预演、M1 预览，还是正式候选**。M2 同一被测组合至少记网页提交、归档/场景清单 SHA、公共 v5 版本、安装包／进程实际版本、入口和渲染后端。输出与组合不齐就不填通过，禁止把别的提交的首帧或碰撞拼进来。

| 场景 | 可从哪里复跑 | 现有回执能证明什么 / 还缺什么 |
| --- | --- | --- |
| 地点、楼层、路线和查询时刻 | `95afb4c` 的 `scripts/world/overview-intents/check.mjs CORE_DIRECTORY RELEASE_JSON` 核冻结目录；[冷启／热接七组](map-intent-transitions.json) 用实际入口做序列；[旧地图对照](map-intents.md) 含具体结果。 | 已确认 11 组输入与目录匹配，旧地图教3-201 归二层。候选仍需跑相同地点、日期、线路、重复链接和晚回结果；有效地点无可画几何只显示可证的文本。 |
| 预存后首次离线打开 | `MAP_OFFLINE_DIAGNOSTIC=1 node scripts/world/native-m2-cutover/check-offline-map.cjs DIST PUBLIC_DATA RELEASE_JSON OUT`，见 [旧地图运行说明](map-intents.md)。 | `84e04ac` 的 Chromium 旧地图基线 9 次显示教3二层，不代签新页；同页候选需在另一个新标签断源首次打开。日片、按需搜索数据无缓存分别记录，不能把缺数据当空闲或无结果。 |
| 开着旧页跨内容部署 | 按 `b4db4b8` 的 `scripts/world/preview-012/GENERATION.md` 跑 `scripts/smoke/world-next-generation.mjs`；[原始旧对照](preview-generation-receipt.json)用于确认实验看得见失败。 | P17 的本地预览已见 A 拒收 B 并提示，刷新/新页可加载；正式锁仍需一次**正常缓存**下 A/B 回放。不能用 no-store 夹具签真实 CDN。 |
| 返回、全屏、横屏、触摸、Retry、存储 | [历史对照](history-exit.md)；在冻结 `c8df02d` 的 `scripts/world/native-cutover/` 可复跑 `node --test recovery-origin.test.cjs`。实验端口只对回环开放；实机按 owner 安排。 | 浏览器三次切镜头不重载，Back 回来处。回环测试能证明拒绝/延迟只影响场景清单，不代表 WebView 确实恢复。正式两端要实看状态栏、焦点、姿态、Retry 后能走和新旧储存隔离。 |
| 线路、物理、画面与设备门槛 | [固定包碰撞回执](collision-contract-review.md)；正式候选按 P17 已交路线脚本重跑两后端，P14 与盲评对留出，实机用同一锁测门槛。 | 固定 v0.1.2 的局部双后端不代签新归档、全路线或 ≥30 fps。没有真机时不追加测量工具，不拿模拟器数据代签。 |
| 不再请求旧体素；升级仍可恢复 | [旧入口/资产/响应头边界](legacy-retirement.md)、[公共 v5](campus-data-compatibility.md)、[发布窗口顺序](release-window.md)。用新装、原位升级、离线三套独立回执；换页后逐项核已更新端的请求及原进程版本。 | 网页、Android 公告、Windows feed 与进程安装完成是独立事实。删 Luanti 与撤仍服务旧 App/网页的公共 v5 不是同一步。没有额外发布授权。 |

## 给 P17：私有活动字段不走世界 URL

Android 已有 `Route.open` 本地解析 `event/ll/near/at/note`，旧分享动作则明确生成链接；普通进世界不能隐式变成分享。公开地点 ID／楼层和用户主动分享的旧合同分开。私人活动文本、说明、精确设备位置、个人身份或课表上下文不进入新世界的 HTTPS query、请求头/体、远端日志、常规诊断或新持久化副本。若尚无合适的同页本地能力，先保留本地呈现并标活动功能缺项，不增加通用桥；不把 URL fragment 当成保险箱。

带合成文字 `fixture-private-event-9b37a1` 与坐标 `12.345678,34.567891` 的 Android 本地输入进同页，公开目标仍为南门。用受控测试确认打开的就是南门，且文档/子请求/Referer/诊断/额外持久化未出现两个标记（含常见编码形态）；负控故意把测试标记放到回环 query，检测须抓到。不要用真实个人内容或线上日志跑负控。[回环对照脚本](check-private-intent-transport.mjs)和[回执](private-intent-transport-receipt.json)只证明请求目标的传输区别，**不是原生、WebView 或产品隐私通过**。
