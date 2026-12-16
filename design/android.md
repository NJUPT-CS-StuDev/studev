# Android 界面与交互盘点

用户切到第二学期，要能辨认「当前查看」和「今天所在」两个状态。打开考试页，先看到自己的考试，能区分班级参考。换一次通知，这些操作、当前学期、个人导入内容都应原样保留。按这条路径检查，可把三件事分开处理。

- 什么时候跳到哪一周、出现哪些工具，由 StuDev 根据学期、身份与个人选择决定。
- 页头怎么让出空间、哪个项高亮、触摸和键盘怎样选中，由 Linen 的通用组件决定。
- 学校改了什么、哪里核对、文件怎样导出，由已经发布的校园指引提供。读得懂这份数据的安装包可以直接接收改稿。

## 范围与依据

以下路径从 [Android 源码](../android/app/src/main/kotlin/cn/studev/) 起算，表格中省略后缀 `.kt` 和同一单元格内重复的目录名。覆盖生产目录中的 Compose 页面、独立绘制、宿主窗口、系统入口和桌面小组件。构建接线见 [app/build.gradle.kts](../android/app/build.gradle.kts)。不把测试代码、自动生成的常量或依赖源码计入应用页数。

本地预览版共 133 个 Kotlin 源文件，其中 50 个含 `@Composable`。按直接导入统计，18 个只引入 Linen，23 个同时引入 Linen 和 Material 3，3 个只引入 Material 3，6 个两者都没直接引入。后六个是模型目录状态、沉浸式窗口及地图绘制。这个统计只能定位依赖，不能当作完成率。一个文件即使只引入 Linen，也可能自行规定字号、行距和点击范围。

[设计约定](linen.md)中的公共控件来自项目锁定的 `@hicancan/linen-ui`。Android 编译包含包内 `android/ui/src/main/kotlin/dev/linen/ui` 与 `dist/android`，不依赖旁边的开发仓库。`Theme.kt` 提供主题，`Controls.kt` 提供文字、分隔线、设置行、页签、单选、开关、按钮、标签、底部面板，`Disclosure.kt` 提供折叠和箭头，`Form.kt` 提供标题、单行输入、说明与确认。库内部调用 Material 是其平台实现。下面标出的 Material 是应用还在直接决定的部分。

## 七项检查

| 方面 | 现状与缺口 | 迁移后检查 |
| --- | --- | --- |
| 设计基础 | `app/Theme` 接 LinenTheme，`Marks`、`world/CourseTones` 表达业务颜色。若干页还各写字号、圆角、描边和箭头字符 | 中性色、文字层级、焦点与普通图标取自库。课程色、楼层符号、地图标注保留业务含义。浅色与深色下，选中、停用、警示不只靠颜色区分 |
| 布局骨架 | `app/CampusHeader` 预留头像，`timetable/TimetableHeader` 按窗口和字号放置日期、切换及管理。筛选页、工具面板另有固定高度 | 标题、范围、操作、页签按实测宽度换行。320 dp、横屏分屏、两倍字号和键盘弹出时仍有可滚动的正文，最后一项可操作 |
| 基础控件 | 已用 Choice、TextTabs、Toggle、Chevron。搜索和表单仍有 BasicTextField、OutlinedTextField，另有 Checkbox、RadioButton、文字箭头 | 单选、复选和开关各自说明状态。焦点与选中可区分。输入保留光标、错误、密码遮挡和软键盘动作 |
| 组合控件 | `app/SelectionField` 已承接筛选、节次和小组件范围。菜单行、任务行、模型选择、时间轴还各有排列规则 | 通用库只接收选项、内容、动作和状态。长标题、副文、右侧开关和箭头共存，点击行或开关都只生效一次 |
| 空间与导航 | 多数 Sheet 已用 PlainSheet，登录、对话抽屉、路线规划、退出确认仍有单独实现 | 保留系统返回、外部跳转和草稿语义。返回只退一层，关闭恢复触发项与滚动位置，窄屏避开键盘和系统栏 |
| 交互与动效 | Disclosure 使用库的旋转箭头。周表缩放、手势翻页、知识锚点、地图相机和聊天滚动归各场景 | 快速连点、反向操作、外接键盘与减少动画下，终态一致。滚动、返回和横向手势不抢事件 |
| 状态与适配 | 账号、校园数据、地图、搜索、对话有独立的加载与失败分支。小组件用 Glance | 区分未登录、未发布、无结果、文件不符、缓存可用与网络错误。错误有下一步，重试保留输入，读屏能识别范围、状态和动作 |

## 页面、控件与操作

表格为源码检查结果。最后一列列出每组操作的验收终态，已经执行的项目单列于页尾。

### 外壳、个人与平台

| 入口和源码 | 当前归属与迁移方向 | 操作与验收 |
| --- | --- | --- |
| `MainActivity`、`app/CampusApp`、`Route`、`CampusModel` | 系统窗口与深链接，Material Scaffold、SnackbarHost，应用自排底栏和图标。保留路由，将底栏、提示和安全区纳入公共布局 | 冷启动、返回、外部链接、进后台再恢复。五个默认入口顺序正确，只留日程时收起底栏，仍可从头像恢复 |
| `app/CampusHeader`、`MeAvatar`、`me/PersonalMenu`、`PrimaryTabs`、`OrderEditor`、`app/Sheets` 的 MeSheet | Linen 设置行、选择、开关和面板，应用自排头像及菜单，Material Surface、Checkbox、IconButton。通用库补可排序列表、行尾状态和账号入口尺寸 | 未登录、加载、昵称过长时都能打开菜单。改外观、调整顺序和隐藏入口后重开仍有效，日程固定。二级页返回头像，直接打开日程管理不多退一层 |
| `account/AccountHost`、`AccountScreen`、`AccountClient`、`AccountStorage`、`AvatarCache` | 大量直接使用 Material 顶栏、输入、进度、确认，部分 Linen 单选和设置行。应先补通用密码、校验与提交状态 | 登录、注册、找回、资料、设备、认证器、退出与注销分开验收。按服务端要求显示二次验证，错误保留输入，敏感字段不回显。破坏性步骤只用隔离账号 |
| `app/CollectionLink`、`me/PersonalMenu`、`app/AppUpdates`、`CampusApp` 的 UpdateDialog / AppRequired | 收集、成员、学生发展中心、协议、关于和下载通过浏览器打开。分享交系统，版本提示为 Material 对话框。统一提示和跳转结果 | 核对已登录与未登录可见入口、预填参数、来源许可链接、分享取消、无浏览器、更新失败。返回原页，原生客户端不维护第二份网页内容 |

### 日程

| 入口和源码 | 当前归属与迁移方向 | 操作与验收 |
| --- | --- | --- |
| `timetable/TimetableScreen`、`TimetableHeader`、`WeekView`、`EventTile` | 天、周、学期、考试共用 SemesterChoice 和 Linen Choice。页签用 TextTabs。周格、节次、叠层、时间线由应用绘制，部分分隔和图标使用 Material。待提取能容纳副标题和操作的页头 | 从当前周选另一个学期，落在第 1 周。回本学期或点今天，日期正确。天、周、学期、考试保留所选范围。检查重叠、隐藏、假期、空课表、他人课表和周末显示 |
| `app/Sheets` 的 EventSheet、PracticeSheet、LabSheet、ClassPickSheet，`timetable/EventChoices`、`LayerSheet` | Linen 面板、行、按钮和开关，应用绘制颜色与选择项，仍用 Material 单选。统一整行选择、展开与行尾动作 | 详情进教室、教师、资料后能返回。整门课、一次实验、实践安排分别取消和恢复。层顺序改变后周表与学期格同步，早锻炼计划仍叠在原格上 |
| `timetable/personal/PersonalSheet`、`ManualExam`、`Reader`、`Schedule`、`PlanStore` | Linen 菜单和面板，应用核对与草稿，Material 确认，系统文件和日期选择。保留文件解码与提交边界 | 个人课表 PDF，考表 Excel、DBF、TXT，含 `.xlsx.xls`。取消、损坏、错学期不写入。预览后确认只写所选学期，手动增删及清除可核对 |
| `timetable/ManagedCoursesSheet`、`CustomCourseSheet`、`CourseCatalog`、`WeekPattern` | Linen 分段、行和操作，起止节次用 SelectionField。跟待办共用应用输入。待统一输入与错误行 | 搜索课程、添加自定义安排、切换显示与隐藏。起止节次联动，非法周次留住输入，保存后周表与列表一致 |
| `timetable/personal/ExamNotice`、`ExamReviews`、`RelatedExams`、`timetable/ExamHistory`、`ExamAttendance` | Linen Disclosure、标签、链接和行，应用判断适用范围、分组、绘制记录轴。提取通用通知与变更列表，保留考试来源和比对 | 个人考表不显示班级公告。切回班级参考可查来源，展开相关场次、核对多考场、查看变更。连续无变化可展开原记录，状态同时有文字和视觉提示 |
| `timetable/RunMode`、`TaskScreens`、`world/Mornings`、`Planning` | 进度条、任务状态、标签、筛选和输入由应用组合，配 Linen 面板和按钮，日期使用系统选择器。通用层补分段进度和多行字段 | 有无学校通知均能排计划。改起止日、奖励、已跑、计划后总数可核对。待办添加、改时、完成、撤销、筛选与日程显示一致 |
| `timetable/personal/SyncDetails`、`me/Sync`、`timetable/CalendarSheet`、`device/TimetableCalendar`、`CalendarScope` | Linen 状态行、选择和操作，应用处理同步冲突，Android 处理日历权限与写入 | 离线修改、切换账号、冲突和重试保留个人内容。手机日历拒权可返回，重复写入不重复建项，停用不影响其他日历 |

### 搜索、知识与世界

| 入口和源码 | 当前归属与迁移方向 | 操作与验收 |
| --- | --- | --- |
| `search/SearchScreen`、`RoomsBrowse`、`NativeSearch` | Linen 页签、标签、面板，应用的 SearchField、SelectionField、分页、教室块和带高亮文字。通用层补可清空搜索框和横向筛选条 | 输入、清空、切换来源 / 类型 / 排序、翻页、查看课程或空教室后返回。过滤条件变化回第一页，空结果与失败分开，长来源名称不挡住邻项 |
| `knowledge/KnowledgeScreen`、`CourseRelations` | Linen 分段、折叠、设置行与标签，SelectionField 筛选，Material Surface 和应用自绘关系视图。课程、专题、资料详情共用阅读组件 | 切年级和专业、取消 / 应用筛选、选关系节点、打开目录与资料后返回。图与列表指向同一课程，锚点不被图片延迟加载冲走 |
| `world/Doc`、`Drawing` | Linen 正文色、Material 富文本和分隔，应用负责链接、表格、公式、图片与图解。保留专业排版，统一加载、选中和失败提示 | 长文、宽表、公式、缺图、外链、放大及选字。水平拖动不触发返回，复制不带控件文字，重新打开锚点可定位 |
| `map/MapScreen`、`CampusMap`、`Ball`、`BaseMapMarks`、`TwinSurface`、`Labels`、`LabelPlacement`、`RouteOverlay` | Linen 操作与底部面板，应用绘制地物、标注、罗盘、比例尺、时间条，三维视图走 AndroidView。通用库负责浮动按钮、搜索和面板，地图负责投影与命中 | 选校区、找建筑 / 教室、换楼层和时间、缩放旋转、回正、长按标记、分享、打开路线。面板不遮选中位置，平面与三维切换保留目标，授权说明可从关于访问 |
| `app/WorldGame`、`WorldImmersiveWindow`、`WorldNavigation` | 系统 WebView 承载方块世界，窗口控制沉浸模式，应用处理可信页面与能力检测，Linen 负责提示和恢复动作 | 首次进入、初始化失败、系统返回、深链接切换页、反复进出。未就绪不吞触摸，离开恢复状态栏、方向、底栏与地图 |
| `navigation/NavigationScreen`、`NavigationRuntime`、`NavigationService`、`VoiceGuide`、`location/LocationPermission`、`CampusLocation` | 导航页直接用 Material 按钮、筛选、底部面板、确认和模拟菜单，应用绘制转向图。系统管理权限、通知与语音。先统一面板和按钮，保留导航运行状态 | 起终点互换、避楼梯、开始、静音、偏航、到达、取消退出再退出。拒绝定位、失去信号、后台恢复都能继续操作，结束后不残留导航通知。模拟菜单只在调试场景核对 |

### 对话、设备与系统

| 入口和源码 | 当前归属与迁移方向 | 操作与验收 |
| --- | --- | --- |
| `ai/AiScreen`、`ChatDrawer`、`Conversations`、`Thread`、`Steps`、`Memory` | Linen 面板、过程折叠与标签，Material 抽屉、更多菜单、勾选和对话框，应用输入器、分支、记忆与滚动。将选择菜单与命令菜单分开复用 | 新建、搜索、置顶、归档、移入项目、改名、分支、停止、复制、查看工具步骤和草稿。切走再回来不丢回答，停止只影响当前对话，多选取消不改数据 |
| `ai/Instructions`、`ModelPreferences`、`ModelSettings`、`ToolSettings`、`RemoteMcp` | Linen 设置行、开关、折叠和面板，Material 文本框与确认，系统选择指令文件。通用输入需支持密文和多行，工具权限归业务 | 导入指令、编辑模型、停用服务、更改默认项、展开 StuDev MCP、添加和移除外部服务。失败保留草稿，禁用后不可调用，密钥不出现在列表或错误提示 |
| `widget/CampusWidget`、`WidgetReceivers`、`WidgetRefreshWorker`、`world/Glance` | Android Glance 独立宿主，消费 Linen 明暗色与 StuDev 品牌色，字号和格子受宿主限制。配置页复用 SelectionField | 固定到桌面、自适应尺寸、下一项 / 天 / 周 / 学期、跳回应用。改变范围、切换账号、更新数据后刷新。无安排、无权限、重启与旧系统圆角分别检查 |
| `device/BackgroundSettings`、`LessonReminders`、`ReminderDelivery`、`DeviceRefreshWorker`、`DeviceSchedule`、`res/` | Android 通知渠道、权限、系统设置页、图标及启动窗口。应用负责理由、消息、动作和同步结果，公共库负责应用内引导 | 开关提醒、拒权后从设置返回、取消单次课程、变更考试、点击通知。时间与课表一致，停用后不重复投递。厂商后台限制另需真机 |

## 内容更新与布局分工

- [编译入口](../android/app/build.gradle.kts)从 [同一份指引](../campus/guide.json) 生成离线初稿。`data/AcademicRepository` 读取 `calendar.json` 时解析 `world/CalendarFile` 中的 `guide`，与学期表共享一份数据快照。日历没有这个字段时才使用初稿。新稿缺漏必需字段、公告学期无效或链接不合约时拒绝激活新快照。撤回某学期公告后，黄底、标题和折叠一起消失，只保留普通核对提示和学校链接。
- `data/CampusGuide` 提供学校入口、班级公告、核对说明、个人考表提示、导入步骤、课程简称和工具回答说明。个人课表、公开参照、图层过滤、任务快捷选择和桌面小组件通过 `world/CampusLine` 与 `Courses` 保留同一稿。`world/CampusTools` 给助手提供班级参考，沿用 `CampusModel.sharedLine` 的个人数据边界。
- `ExamNotice` 按学期记录收起时的标题与段落。改正文会重新展开，只改其他指引不打扰用户。切换到已导入的个人考表不显示班级公告。原始考试的来源链接仍跟随该场考试的发布记录。
- 应用标签、权限流程、文件识别、可执行操作、三维引擎、证书和安装版本仍随包更新。菜单顺序和界面文案有一部分来自构建时的 `design/` 数据，一部分直接写在 Kotlin 中。文案是否需要随时可改，按[内容分发边界](../scripts/data/README.md)继续逐项判断。

## 迁移顺序

1. **页头和单选**。本地预览先复用现有 Choice，合并知识、搜索、节次及小组件范围的选择入口。下一步用非校园页面验证通用页头和选择字段，再移出应用内的布局阈值与 Material 菜单。
2. **行、面板与导航**。以个人菜单、设置行、资料详情和对话列表验证长文本、副文、状态及行尾动作。命令菜单不显示单选状态。以返回栈、遮罩和焦点恢复验收。
3. **输入与反馈**。从待办、账号、模型和导入核对提取单行、多行、密文、错误、进度与确认。保留系统输入法和文件选择。先确认校验与提交结果再替换旧包装。
4. **逐页复核**。按上表执行完整任务。相同数据下对比动作次数、可见信息、首屏和滚动。加测浅深色、横竖屏、长文本、离线、读屏、外接键盘。
5. **清理重复实现**。只有公共库的能力进入项目锁定版本并完成回归，才删除对应的应用样式和临时包装。保留地图、日历坐标、专业图解和系统宿主所需实现。

## 本轮实测与未覆盖范围

- **本地构建**。JDK 21 下通过 `assembleDebug`、`assembleDebugAndroidTest`、`testDebugUnitTest` 和 `lintDebug`。103 项 JVM 测试通过。Lint 有 82 个警告和 1 条提示，未发现错误。
- **首次回归**。修正公开考表空状态前，Android 模拟器完整执行 23 项用例并通过。测试时仅为调试包临时授予系统日历权限，结束后已恢复。涵盖启动、登录验证条件、对话并发、收集链接、沉浸模式、导入与校历、路线结果和阅读锚点。
- **同一安装包换稿**。`data/V5ActivationTest` 用已打包的真实校园文件、隔离存储和本地请求回放走正式数据激活流程。验证首发、改稿、拒绝非法来源、撤稿及离线重开。`timetable/GuideTest` 验证按正文和学期记忆收起状态，个人视图不展示班级公告，并检查 320 dp 双倍字号下能选择学期、进入日程管理。`data/AcademicFactsTest` 覆盖课程简称与工具回答。
- **模拟器看图**。核对周视图、第二学期第 1 周、已导入个人考表及另一学期空状态。通过搜索分别找到 B240402 两学期的课表，第一学期公开考表显示 9 场及两段调整说明。第二学期第 1 周显示课程，考试页没有黄底、公告标题或折叠控件。个人视图的标题与学年同一行，学期和管理在下一行，选中与本学期标识同时可见。社区搜索的来源菜单可展开、取消。
- **修正空状态后的验证**。重新执行 103 项 JVM 测试和 9 项模拟器专项测试并通过。9 项含原有 8 项指引、激活、导入用例，以及新增的「显示历史 → 空历史 → 恢复历史」。本轮未重跑先前全部 23 项。模拟器从搜索进入 B240402，第一学期显示 9 场、15 版和 2 次影响本班。切到第二学期显示「本学期暂无公开考表」，没有「0 场」「0 版」或历史标题。切回第一学期仍能查看历史。
- **公开考表空状态**。`timetable/TimetableScreen` 与 `timetable/personal/ExamNotice` 都按 `examTerm` 判断发布状态。未发布的班级考表显示「本学期暂无公开考表」，个人视图保留导入与手动添加入口。已发布的场次数量由待考列表决定。`timetable/ExamHistory` 只在 `record.history` 有内容时显示更新记录。
- **仍需实机或后续验证**。没有公开发布新数据或新包。未验证生产网络推送、华为真机文件管理器、不同桌面宿主、厂商后台限制、户外导航、完整读屏及所有页面的深色和大字组合。上面的逐页验收条件不应当作已经跑完的测试。
