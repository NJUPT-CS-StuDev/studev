# 世界统一路线 · 原生第一步

Default 只做 Android / Windows 的宿主和真机验收。网页、场景、地图功能由 P17 维护，外观与资产构建由 P14 维护。体素线只修线上故障。当前不改 production URL、发版号、原生地图或现网 Luanti；M2 才统一替换并删除旧渲染，不做兼容层。

## 先接同一个预览页面

网页锚点：`twin-world-three-web@837583857c5a378d09c601f6b30d6ed580643949`，路径 `/world/next/`。该提交的正式路由是等资产的占位页，独立的无隔离渲染探针能跑；不把探针、占位页或外部 Chrome 当成可玩场景。

1. **P17 交可测构建时**：锁定同一个静态产物、预览 HTTPS 地址、网页 SHA、资产清单 SHA、three.js 版本。浏览器与两个 WebView 加载同一页面；与 P17 对齐 `embed=app` 和仅预览启用的后端选择方式。先用实际模型替换探针，再测相同场景版本。原生不同时开第二个场景或替两种镜头做导航。
2. **双端只做 debug 入口**：Android WebView 与 Windows WebView2 白名单限定确切预览 origin 和顶层路径；拒绝非预期重定向及证书例外，不开通用 JS bridge，不把本机 debug 地址加入发行包。保持 Android MATCH_PARENT、两端可见且正尺寸才首次导航。试点单独走图形能力探测，不继承 Luanti 的 COOP/COEP/DIP、SAB/JSPI 和 provider feature 硬门槛；旧正式入口原样保留。
3. **宿主管理输入与生命期**：验证触控、键鼠、焦点和返回；切到后台停动画、输入与可停的请求，恢复后保持同一场景状态。渲染崩溃、GPU device loss、WebGL context loss 有可见失败或恢复，不留白。地图与行走是网页内相机切换；搜楼、楼层与标签做到不退步之前不替换原生地图。

## 实机表和验收

| 测量位 | Auto：WebGPU 优先 | 强制 WebGL2 | 现状 |
|---|---|---|---|
| 中端 Android 真机 · Android System WebView | 待测 | 待测 | 连接清点未见非模拟器 ADB 设备；不以 M161 模拟器替代 |
| Windows · 实际 WebView2 | 待测 | 待测 | 只读看到安装版本 158.0.4370.61；实际启用的 Runtime 与物理 GPU 仍由试跑回读 |
| 云端 Chromium 149 / SwiftShader · 独立探针 | WebGPU 离屏读回成功 | WebGL2 屏上呈现成功，禁用 WebGPU 后自动回退同样呈现 | 只证构建与管线，不给真机 FPS |

- 同一候选、同一资产、视口/DPR、刷新率、路线、光照和分辨率分别做 Auto 与 forced；如 Auto 得到 WebGL2，记录回退原因，不强行打开不支持的 WebGPU。能力记录分 `navigator.gpu`、adapter/device、实际后端、可见 textured frame 四步。仅有 API、离屏纹理或软件后端都不算硬件首帧通过。
- Android 记机型/SoC、系统、WebView provider/版本和温度状态；Windows 记 Runtime、实际适配器/驱动、电源模式、显示器与窗口 DIP/DPI。每格至少 3 次冷启动，10 秒预热后跑同一段 60 秒路线，记帧时间 median/p95、1% low、最差连续 10 秒 FPS、丢帧数和异常。网页帧时间另用设备端呈现记录交叉验证：Android Perfetto FrameTimeline、Windows PresentMon/ETW。记录实际画布像素和截图；不拿 rAF 单独签收。
- 首帧从宿主发起导航到首个真正呈现、已驻留出生区可走几何的纹理帧。初始下载统计冷缓存下、首次可走必需的应用脚本、地图、资产与解码资源的实际传输字节，旁路服务端/CDP 交叉核对，另报后续路线流量。生产风格测量不启用 GPU 强制特性 flags，不使用内网暖缓存冒充冷机。
- 保留三条门槛：桌面首帧 ≤5 s，中端手机稳定 ≥30 FPS，首次下载 ≤30 MB。试点只交能力矩阵。M1 再用南门到南一真线路，同时以至少 4 位独立评审和同设备对照旧版的搜索、楼层、标签、走路体验；不把只有局部模型的 M0 数字当 M1 成绩。真机未接或未测标记为待测，不填估算值。

## 运行时边界（仅预留，不提前做玩法）

- `njupt-map` 是唯一真值。资产与 Blender Python 作者文件按稳定地点/实体 ID 连接；场景坐标用统一米制原点。外观顺序：收实景/全景/视频/测绘 → 逐件建模 → 后台同角度对比，每轮修最大差距 → 搭建者不打分、独立盲评 → Cycles 烘焙、分块和植被实例化。原生不导入实景或造第二份地图。
- 网页可提前预留独立运行时容器：角色（玩家/NPC）、载具（自行车/校车）、情景/任务、玩家建造层。实体生命周期与流式渲染块分离；位置引用真值坐标与地点 ID；步行/载具控制复用动作输入；玩家构件单独持久化和碰撞，不回写地图骨架。课表、占用、活动、人流、真实昼夜天气是只读动态数据，宿主只拿必要的诊断回执。先定边界，不提前实现 M3/M4，也不借用外部作品素材、名称或画风。

参考：[three.js WebGPURenderer 与 WebGL2 后端](https://threejs.org/manual/pages/webgpurenderer)、[Microsoft WebView2 Runtime 分发](https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution)。浏览器版本是排障线索，设备实际呈现才是证据。

## Windows probe completed

[Raw Windows WebView2 screenshots and JSON](windows-webview-probe-evidence/README.md):
Runtime 158.0.4370.61 selected WebGPU by default and ran both explicitly
selected backends. This isolated probe does not change the native app or
measure the campus scene. Next: reuse the pinned probe on a midrange Android
device when available, then time the same playable build on both platforms.
