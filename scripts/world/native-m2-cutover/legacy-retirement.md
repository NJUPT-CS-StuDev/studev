# M2 下线边界：旧体素不再被请求

只读盘点 StuDev `92f932a` 和同提交的本地生产快照。以下是切换后的验收输入，不是删文件、改 CDN 或发布的授权。旧壳的升级恢复路径见[发布窗口](release-window.md)。

## P17：网页、构建和 EdgeOne 一起核

| 边界 | 切换后不应再出现 | 不要误删 |
| --- | --- | --- |
| 页面入口 | 正式 `/world/` 不再嵌入 `iframe[data-world-engine]`，不再导航 `/world/runtime/`；`/world/runtime`、带斜线及 `index.html` 均不应再交旧 HTML。后继预览若保留书签跳转，只可进入同一正式页面，不留另一套可玩的世界或旧「返回世界」链接。 | 正式 `/world/`、两壳的 `?embed=app` 和现有地图/课表入口意图。旧 `at` 的真实地点意图单独核，不复用体素坐标表。 |
| 网络资源 | 不再拉取旧 `/world/release.json` 的 schema 1 指针；不再请求其中四个哈希下的旧 `/world/assets/`。快照共 17 件：引擎 14 件（含 launcher.js、luanti.js/wasm、worker.js、volworker.js、lockworker.js、base/certs packs、xterm 等），外加 world.pack、bridge.pack、places.json。places.json 仅 `at` 等分支会触发，不能只跑无参首页。 | 按路径和旧哈希识别，不禁所有 WASM、Worker、`places.json` 或整个 `/world/assets/*`。Three 模型、Basis 转码器、物理 WASM、共享实体/楼层/路网、`/sw.js` 都不属于旧引擎。 |
| 构建 | `package.json` 的 build 不再调用旧 `scripts/world/prepare.mjs`，也不再需要 `world.release.json` / `world.rev` 来构建正式页；旧 `stage.py`、Lua bridge、体素抵达绑定和仅旧引擎 smoke 分开退。旧组件位于 `src/campus/game`，不能按整个 campus 目录删。 | 保留 next 场景 staging、完整部署门禁；同步改写旧站点测试中对 iframe、旧隔离头、旧许可链接的断言，不能用跳过整个 test:site 代替。新场景来源和许可证仍需保留。 |
| CDN 与缓存 | [edgeone.json](../../../edgeone.json) 有 8 条旧范围 COOP/COEP/DIP（根页三式、runtime 三式、旧 assets 和旧指针），另有 2 条缓存规则（旧 assets immutable 与旧指针 no-cache）。与新页切换一起处理已无消费方的旧特例，检查重定向后的实际响应；若路径继续承载新资源，单独定义新缓存策略。 | 旧世界还在线时不先撤隔离。保留普通站点安全头和静态缓存；不清账户或整站离线数据。现有 Worker 跳过整个 `/world` 子树，这不等于新页自动离线。新地图如果需要预存，要按同页方案单独验证。 |

## 两端正式壳：新探针替换旧探针，不改安全边界

- **Android**：[WorldGame.kt](../../../android/app/src/main/java/top/hicancan/studev/app/WorldGame.kt) 旧壳把 `MULTI_PROFILE` 与 `CROSS_ORIGIN_ISOLATED_ALLOWLIST` 同时作为前置条件，对 `CampusWorld` profile 设置源 allowlist，并在页面检测跨源隔离、SAB 和 JSPI。正式新壳只去掉体素所需的隔离例外与旧探针，保留独立新 profile、白名单和新场景就绪/Retry，不清旧 profile 或账号数据。
- **Windows**：[WorldGameScreen.cs](../../../windows/StuDev/World/WorldGameScreen.cs) 同样先测跨源隔离、SAB、JSPI。正式新壳用新场景就绪，保留同源 URL 校验、独立 UDF、离开恢复和焦点行为。新包验收后才移除旧原生地图挂载（两端 `MapScreen` 和各自渲染面）；路网、查课、搜索、楼层及外部深链所用的公共数据和调用入口不能跟着删。
- 已装旧壳不会被这次发布改写；旧壳错配和升级路径按发布窗口另验，不因新网页通过而记旧壳通过。不设第二套引擎兼容页。`c8df02d` 不在这次修改范围内。

## 实际验收要抓什么

1. **干净产物**：从没有旧 `public/world` staging 的工作树构建正式候选；记录 scene SHA，找出 `dist/world` 的旧 iframe、旧指针和上表旧哈希（预期都没有）。在旧构建上先确认检查会找到这些文件，避免得到空跑结果。
2. **线上端点与缓存**：P17 核正式 URL（含带嵌入参数）、旧 runtime 三个形式、旧指针、用旧清单展开的至少一个引擎/WASM 和两个旧包 URL。记录状态、最终 URL、Content-Type 与隔离/缓存头。旧 URL 即使返回 200 通用页也不能当作仍有旧引擎或资源；用实际内容辨别。受发布控制的旧对象不应继续由 CDN 分发；历史浏览器 immutable 缓存可能仍有文件，不能以清空所有资料证明移除。
3. **浏览器和已更新的两壳**：分别用冷启动与从旧版升级的存储，保留文档、iframe、Worker 与请求日志，从普通入口及一个真实地点意图打开，走动、切俯瞰、重进、Retry，证明新场景实际渲染且旧请求为 0，而非页面没加载。优先记录实际 URL 与场景锁；Windows/Android 要真实装上新包，云端浏览器不代签。旧安装与设备离线单列。
