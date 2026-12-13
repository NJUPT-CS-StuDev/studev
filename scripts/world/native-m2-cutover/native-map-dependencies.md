# M2 原生地图边界：删画面，不删调用和数据

只读对照 `92f932a`。先把真实入口接到同一世界页，再移除原生绘制。以下文件是定位点，不是整目录删除清单；`c8df02d` 冻结不动。

| 路径 | Android 现行调用 | Windows 现行调用 | M2 需保留的行为 |
| --- | --- | --- | --- |
| 主入口 / 外部深链 | `app/Route.kt` 的 `open` 校验同源，`/map` 读 `place/f/nav/from/mode/t` 与活动字段；`/world` 选世界。 `CampusApp.kt` 现在分别挂 `MapScreen` 和世界 WebView。 | `App.xaml.cs` 将 `/map` 和 `/world` 交给同一壳分流；`WorldGameScreen.Shown` 目前把地图参数送 `MapScreen.Shown`，后者读 URI 或 `("place"/"nav", id)`。已核的 Windows URI 解析不读 Android 活动字段。 | 用明确意图进同一已校验 URL，旧书签不落到另一引擎。地点选择不改出生；步行和俯瞰切换不重开 WebView。活动意图另核，不当作两端同等已交付。 |
| 课表、找空教室、搜索 | `app/Sheets.kt` 的活动卡用 `route.map(place, at)`；「去这里」用 `nav`；`RoomsBrowse.kt` 有地图坐标才带日期分钟进地图，否则开房间课表；`SearchScreen.kt` 的链接经 `route.open`。 | `Timetable/Events.cs`、`DayView.cs` 送地点或导航元组；`Search/SearchScreen.cs` 里的房间点击送地点元组。当前元组没有时刻，即便外部 URI 支持 `t`。 | 房间登记楼层优先，未知几何不画伪点；没有地图位置仍能看课表。日期只作上海查询时刻，不改太阳。 |
| 持续导航 / 通知 | `NavigationRuntime`、`Wayfind` 还调用 `map/Routing.kt`；`NavigationScreen` 引用原生控制器做跟随和布局。 | `App/Reminders.cs`、`App/Widgets/DeskWidget.cs` 直接送 `nav` 元组；`Ai/CampusTools.cs` 用 `Map.Routing` 产生同楼层段、入口、线路。 | 只替换画面耦合，不删除路由状态、语音或路线记录能力。留已知终点等起点；坏的明确起点不偷偷改定位。通知冷启动、运行中重进都要验。 |
| 助手和文本数据 | `world/CampusTools.kt` 引用 `map/Find.kt`；`ai/AiScreen.kt` 有单独的地图链接分发（保留 place 或 nav/from/mode，但该分支不传 f/t）。 | `Ai/CampusTools.cs` 使用 Find、Routing；助手资源链接还会生成公开 `/map/` 路径，不能只测试桌面搜索入口。 | 保留地点与路径数据接口，并验用户点击助手生成的链接。不要悄悄扩大或丢弃 f/t，候选按明确合同处理。 |

## 删除前要解开的一处数据依赖

- Android：`MapScreen → CampusMap → TwinSurface` 是原生绘制链；Gradle 的 Twinview pin、库、绑定可随渲染链一起退，但与 `wasm_search`、`wayfind`、`docstream` 分开。**`AcademicFacts.supportsNativeV5` 和 `AcademicRepository` 的发布校验／必需路径也依赖 Twinview**；包删除后如果旧条件仍在，会连校园数据更新一起拒绝。只让新原生包退出旧渲染依赖，不能为省事绕过 schema、哈希/大小、课表与路网可读性，也不能先撤仍服务旧安装的数据。
- Windows：`WorldGameScreen → MapScreen → MapSurface → TwinPanelRenderer` 是原生绘制链；正式壳换挂载后核不再附带 Twinview DLL。**`Repository` 仍调用 `TwinAssets.DescribedBy`，`MapData` 使用其 Wayfind 格式常量**。先分离渲染包检测与路网格式常量；保留地点/网络/房间/楼层索引及搜索内核的验证。生产 DLL 的移除不代表独立诊断工程、资料或旧端数据也可一起删。
- 验收至少覆盖：原有可读发布下先跑课表、地点搜索、房间、助手路线和通知；用同版新壳的候选数据模拟只有旧 Twinview 渲染包缺失，新的地图与普通 App 仍可走通；再故意让真实路网/房间数据不可用，验证正常报错和离线回退。真实两壳通过之前不签发布。

## 给 runtime（P17）：已打开页面跨部署

冻结本地预览 `92f932a` 云端 Chromium 连跑两次：W1 先开 A，不取 `blocks/3_6.json`；原子切到 B（只给该 JSON 加一个换行，更新 B 清单哈希），旧页切俯瞰。旧页请求同路径三次，哈希正确拒收，最后 4 块成功、1 块失败，没有可见提示；新页读 B 后 5 块成功、0 块失败。不是线上事故或正式 M2 结论；`417c7fe` 源仍用固定资产基址。

[复跑夹具](check-preview-generation.cjs)与[回执](preview-generation-receipt.json)只用于本地快照，传入冻结生产 dist；设 `CHROME_BIN`、`PLAYWRIGHT_MODULE` 可复用现有浏览器。不改任何产品。M2 同类对照应保证旧页只收到原代资源，或明确提示刷新，新页正常进入 B；不放宽哈希、不把稳定指针标 immutable，也不保留第二个可玩的世界。
