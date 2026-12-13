# M2 正式切换：两端最小改动清单

**交接文档，不是发布指令。** 对照现行主线 `92f932a`、冻结 Debug 候选
[`c8df02d`](https://github.com/NJUPT-CS-StuDev/studev/tree/c8df02d9e3d1f326d7d0c74758534a5a3089d872/scripts/world/native-cutover)
和 [P17 网页复核 `b6fddcb`](https://github.com/NJUPT-CS-StuDev/studev/commit/b6fddcb)。
冻结候选、现网、发版和数据都不动。hicancan 回本机联验结果后再开正式实现。
本单不改变发布门槛，也不要求保留 Luanti 兼容模式。

## 1. 入口：三端只开一份世界

- [ ] **P17** 把正式 three.js 页面放到现有首方 HTTPS 的 `/world/`。浏览器直开，Windows 和 Android 用同一地址加 `embed=app`。现有 Android 壳的安全区标记如仍有用，可以保留为纯显示参数；不分叉页面、资产或玩法，不把 M0 的 `/world/next/` 固定成正式端点。
- [ ] **两端** 保持正式顶层 WebView 精确锁定该 origin 和路径；不顺外链或跳转扩大白名单，不接受 Debug URL、回环或任意 origin 进入正式包。可有经验证的镜头/地点参数，不能把原始深链当 WebView URL，也不为此加 Javascript bridge。
- [ ] **地图承接**：保留 `/map/`、课表「去这里」、搜索地点、提醒等现有**入口意图**，转成同页俯瞰及已核地点，不创建第二个 WebView 或保留旧 native 渲染。P17 先定统一参数合同；旧参数的 `place/nav/from/f`、出行模式及已承诺的事件/时刻逐项对照，缺项记为地图功能未对齐，而不是悄悄丢弃或猜 ID。步行和俯瞰在已开的世界里切换不导航；从其他原生页面唤起时才传入一次已校验目标。
- [ ] **原生最小入口改动点**：Android 的 [Gradle 发布 URL](../../../android/app/build.gradle.kts)、[Route.kt](../../../android/app/src/main/java/top/hicancan/studev/app/Route.kt)、[CampusApp.kt](../../../android/app/src/main/java/top/hicancan/studev/app/CampusApp.kt)；Windows 的 [App.OpenLink](../../../windows/StuDev/App.xaml.cs) 和 [WorldGameScreen](../../../windows/StuDev/World/WorldGameScreen.cs)。保留外部深链分发与调用侧，把原 `MapScreen` 分支替换为同一页面的意图入口。不要顺手删除课表、房间或搜索仍依赖的地图数据、寻路接口和内核。
- [ ] **就绪/故障**：正式入口直接使用「首个有效场景渲染后才给输入」的就绪合同，不按路径把 `/world/` 继续当 Luanti，也不复用 SAB/JSPI 能力门槛。加载中、场景失败、超时、Retry 和离场重进都保留。Android 的 `onPageStarted` 和主文档网络/HTTP 失败先核当前 WebView 及导航代际，避免旧文档回调覆盖新场景；这是冻结版保留项，不在这次文档中修改。Windows 也核异步回调与关闭后重进。就绪信号不是物理呈现或帧率数据。

## 2. 返回：页面管镜头，外壳管离开

- [ ] **页面**：步行/俯瞰是原地状态切换，不写浏览历史；移除「返回现有世界」链接。一个地点面板关闭不应把人踢出 App。离场清按键、触摸和拖拽状态；未有可靠暂停确认时沿用挂起或释放，不以保留 WebView 为承诺。
- [ ] **Android**：沿用 [WorldImmersiveWindow](../../../android/app/src/main/java/top/hicancan/studev/app/WorldImmersiveWindow.kt) 对双向横屏与系统栏的控制。旧浮动「地图」若还有退出职责，就换成一个明确的返回动作；俯瞰由页面接管，不保留第二套模式按钮。系统 Back/原生退出须恢复应用视图、方向和系统栏；现行默认回课表，若引入入口来源恢复，先锁合同，不能通过 WebView 历史回到体素、浏览器或直接退出进程。
- [ ] **Windows**：沿用 [Shell.cs](../../../windows/StuDev/App/Shell.cs) 的可选全屏按钮/F11 和离场还原原 presenter；地图不再开第二个原生表面。回别的应用入口正常恢复导航区/焦点，Esc 不扩大成全局快捷键。WebView 焦点下的 F11 仍须实机验证。

## 3. 存储：新世界不读取旧存档，也不清账户

- [ ] **Android**：正式新世界用专用 `CampusWorldNext` profile，不复用旧 `CampusWorld` 或普通账户 WebView。保留 `MULTI_PROFILE` 能力检查，不支持时提示更新，不能退到默认账号 profile。只撤旧世界专用的跨源隔离例外，不扩大任何别的权限。参见 [AndroidX WebViewCompat](https://developer.android.com/reference/androidx/webkit/WebViewCompat)。
- [ ] **Windows**：当前候选调用无参数 `EnsureCoreWebView2Async()`，**尚未隔离**新旧 WebView2 存储。最小做法是给正式新世界初始化独立 WebView2 user-data folder（例如从 [Storage.CacheFor](../../../windows/StuDev/Data/Storage.cs) 分配 `world-next-webview`），不要把 WebView2 文件写到漫游账户目录，也不要复用旧默认 UDF。选定 SDK 重载后在真壳验证初始化、Retry 和升级保留行为；不得一键清 WebView2 或 StuDev 全部数据。参见 [WinUI 初始化重载](https://learn.microsoft.com/en-us/windows/windows-app-sdk/api/winrt/microsoft.ui.xaml.controls.webview2.ensurecorewebview2async) 与 [WebView2 用户数据目录](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/user-data-folder)。
- [ ] **普通浏览器**：同 origin 换路径不是储存隔离。在同 origin 下给世界新状态独立、带版本的键/库/缓存前缀，只访问新命名空间；不导入体素方块、存档、旧 worker 或整体目录。仅当已有明确合同才转轻量偏好与能在新地图校验的落点，否则用新出生点。系统登录、课表、账号、离线数据不属于世界存储，不能清除；旧存档不必读取或迁移，也不以删除物理文件为切换条件。参见 [浏览器按 origin 隔离](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)。现行站点 [Worker](../../../src/pwa/worker.js) 对 `/world` 子树绕过拦截，切换继续核实旧 worker/缓存不会交旧文档。

## 4. 发布当天：只切一次，不留旧引擎

- [ ] **切换前先锁**：P17 的正式世界构建、网页/场景 SHA、完整 M1 路线和地图功能合同；对同包 Windows、Android 测真实原生返回、焦点、重试、双横屏、摇杆、深链和升级数据隔离。验证现有首帧/帧率/下载门槛、1.0.26 固定画面不退和独立留出；作者线外签 diff，构建/测试全通过。已有日志不能代替同包联验。
- [ ] **旧安装是切换风险**：现有签名壳同样指向 `/world/`，却硬查 Luanti 隔离、SAB/JSPI；把网页单独换掉会让这些安装打开新页后仍报不支持。先在受控入口核签名候选与已安装旧版的升级提醒、下载路径及前后操作。当前两端的强制更新条件跟数据可读性相关，**不能假定换世界会触发**；不为触发它破坏校园数据。发布安排由 hicancan 确认：新签名包和升级入口就绪后同一发布窗口切网页；若旧安装不能先获得可见的升级路径，先不切。不要加旧引擎兼容页。
- [ ] **唯一新版落定后删旧产物**：P17 停 Luanti 构建入口、旧引擎/世界包锁与 `/world/runtime/`，清理只给旧引擎的 EdgeOne 隔离头/缓存规则；不要在切换前拆线上隔离头，也不把旧 `/world/assets/` 一锅端误删新资产。两端删 native 渲染挂载和只由它消费的资源；保留共享数据/API。验收实际发布 `/world/` 不请求旧 worker/WASM/世界包，页面标记、场景锁和三端返回都对，再确认没有并存的第二入口。不保留运行时兼容层，不自动销毁账户或发布签名。
- [ ] **上线分工**：P17 跑验证后按看板签字规则负责网页合并、部署和线上观察；hicancan 做两端安全签名、正式发版与本机联验。当前冻结分支始终是 `c8df02d`，本清单不改那条分支。

**最少回执**：三端正式入口及场景锁、步行↔俯瞰不重载、旧地图意图可达对应点/层、
退出恢复原壳、失败后 Retry 真能走、升级后新旧世界不互读且账号课表仍在、旧引擎不再请求。
任一项不能证明，记卡点，不当作已经切换。

续：见 [地图深链与离线验收对照](map-intents.md) 与 [发布窗口及更新触发对照](release-window.md)，以及 [旧体素入口和资产下线边界](legacy-retirement.md)，以及 [原生地图入口与共享数据边界](native-map-dependencies.md)；另见 [原生预存与公共数据发布兼容](campus-data-compatibility.md)，以及 [新链接的状态重置](map-intent-transitions.md)，另见 [返回与历史边界](history-exit.md) 和 [P17 碰撞声明独立审查](collision-contract-review.md)；正式候选按 [M2 同页验收索引](acceptance-index.md)收回执；[南门声明第二次复核](collision-contract-followup.md)单列。
