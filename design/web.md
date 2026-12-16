# Web 界面审查

范围取自 [页面入口](../web/pages)、[校园客户端](../web/campus)、[平台](../web/platform)、[站点](../web/site) 和 [离线与更新](../web/pwa)。本轮对照 30 个 Astro 页面模板及它们进入的组件、样式和交互。构建得到 46 个 HTML 页面，其中多篇文章共用一个模板。一个日程入口又有五种视图、多层编辑与权限状态。三种数字不能互换。

[框架边界](linen.md)给出共用的七个方面。下表按用户到达的地方归组，同一控件的缺口集中在后文。每行最后一栏是应走到的终点，不能从源码推定已经通过。路径省略 `web/` 和文件扩展名。

## 页面与操作

| 页面族与位置 | 产品负责的内容 | 要在真实界面检查的操作 |
| --- | --- | --- |
| 全站外壳 · `site/SiteLayout、Navigation、global.css`，`campus/app/CampusHeader、HeaderActions` | 品牌、五项默认导航、可选入口、主题、分享、账号、页尾 | 从日程进搜索再回来。收起可选入口，只留日程，仍能到达账号与恢复设置。宽度越过移动断点时，标题、分享、账号只出现一套 |
| 个人菜单 · `campus/me/MeApp、MePanel、Menu、AppearanceMenu、menu.css` | 日程管理、外观、排序、收集、学生发展中心、下载与关于 | 头像慢加载时首击可用。进入二级再返回，滚动位置与焦点不丢。换主题、关菜单、重开。用未登录和有组织权限的账号分别核对 |
| 共用操作 · `campus/ui/Controls、Sheet、Icons、OrderEditor、Document、WeekGlyph`，`campus/campus.css` | 产品图标、周历、文档内容、排序含义、路径与草稿 | 拖动和键盘操作结果一致。长文回原段，关闭只退一层，输入法收起后末行可点。焦点和按下不改变元素尺寸 |
| 日程入口 · `pages/index`，`campus/timetable/TimetableApp、SemesterChoice、CalendarSheet` | 当前日期、学期、身份、视图和共享链接 | 查看本人、班级、教师、课程，切学期、前进、返回、今天。下学期第一周有课且未发考表时仍能查看课表 |
| 天、周、学期、待办 · `views/DayView、WeekView、WeekView.css、TermView、ListView` | 日历坐标、课程层叠、截止、校历、周末和当天 | 第 16 周用真实长课名与重叠实验。点被遮住的课、取消，临时隐藏整层再恢复。手机横屏、桌面窄窗检查首节和末节 |
| 添加与调整 · `ClassPicker、CourseManager、AddCourse、CustomCourses、PreviewDock` | 选班、按教学班加课、自定义课程、改名、隐藏 | 在同一周表预览再取消。保存后重开、编辑、撤销。课程改名不能改动关联考试与实验 |
| 事件和图层 · `EventChoices、EventSheet、LayerSheet、PracticeSheet、LabSettings` | 选择冲突事件、提前结课、实践、实验整门和单次参加 | 展开长课程名，行尾可见次数。整门关闭再开启，区分单次覆盖、业务开关和临时隐藏。取消确认不改动安排 |
| 早锻炼与待办 · `RunPanel、TaskSheet` | 学校默认值、个人区间、奖励、实跑、计划、剩余和截止 | 无通知时自定区间。排跑操前后日期格相同，跨学期不串计划。颜色之外还能读出次数。时间不合法能原地纠正 |
| 考试 · `ExamHistory`，`personal/ExamNotice、ExamReviews、RelatedExams、ManualExam` | 班级参考、个人考表、公开候选、变更与核对 | 先看受影响的科目，再看原安排和依据。连续无关版本可追溯。折叠公告、改稿、撤回、换学期。手动添加只从管理流程进入 |
| 个人导入与同步 · `personal/PersonalSheet、ScheduleSync、personal.css` | 导入步骤、预览、确认、同步对象与冲突决定 | 取消选文件、选同名文件、双扩展名、错误格式、保存。对比本机和云端，断网再试、冲突选择、换账号。区分停止同步、清本机与清云端 |
| 搜索 · `pages/search/index`，`campus/search/SearchApp、RoomsBrowse` | 频道、筛选、历史、教室时段与来源 | 键入、按来源和类型过滤、清除，打开结果再返回原位置。慢响应后输入更新不显示过期结果。读不到占用信息时不能显示空闲 |
| 知识与文档 · `pages/knowledge`，`campus/knowledge/KnowledgeApp、ui/Document` | 年级、培养方案、课程图谱、资料、引用回链 | 修改筛选先取消再应用。长专业名和大字号能选。图谱进资料、原文、精确片段再回链，失败可重试 |
| 三维地图 · `pages/map`，`campus/map/MapApp、map.css、scene` | 相机、楼层、起终点、路线、教室与地点 | 搜索到楼、选楼层、改起点、返回。控件避让选中标记和底板。应用明暗与地图昼夜交叉验证，网络失败保留可用内容 |
| 方块世界 · `pages/world、world/runtime、world/next、world/next/probe`，`campus/game/WorldGame、game.css、runtime` | 场景、控制、加载、返回地图。独立运行页和探针单列 | 验主站入口、进入、离开、输入焦点和异常恢复。探针按调试用途验收。画布渲染留在场景，通用加载与提示交给界面框架 |
| StuDev AI · `pages/ai`，`campus/ai/AiApp、ProjectFiles、ProjectSettings、FreeServiceAvatar` | 历史、项目、附件、记忆、回复和工具调用 | 手机输入法、长回复、滚动追随、停止、错误与重试。打开项目或记忆，关闭回到原对话，切账号不带出上一位的信息 |
| 模型与工具 · `ModelSettings、ToolSettings、RemoteMcpSettings、host` | 模型、StuDev MCP、外部 MCP、Local Runtime 授权与启停 | 检查初始关闭，按需进入实验功能。无连接、重试、拒绝、撤销都可理解。普通聊天不被实验提示干扰 |
| 账号与设备 · `pages/login、signed-in、account`，`platform/PlatformStartup、login、account、devices、auth-status、platform.css` | 注册、登录、安全、会话与设备 | 回原页、自动填充、输入错误、链接失效、重发、退出。原表单内容保留。检查回调页独立打开与弹窗关闭两种情况 |
| 成员、组织与管理 · `pages/members`，`platform/members、member-record、manage、owner、members.css` | 可见资料、组织层级、权限、导入和治理 | 登录与角色变化后筛选、开详情、编辑、批量预览、取消。确认框在上层，关闭后回原行。公开卡片不出现管理字段 |
| 收集入口与填报 · `pages/forms`，`platform/collections/Entry、Workspace、Detail、Submission、CoursePicker、Progress、Dialog` | 反馈、校园资料与组织表单、题目、附件、草稿和回执 | 进入同一收集入口，分别找到反馈与资料。必填失败定位到题目，选课、上传中断、重试、撤销、登录返回后不重复提交 |
| 收集管理 · `Editor、ExportDialog、Board.css、Export.css、workspace.css` | 发布身份、名单、题型、截止、状态、统计和导出 | 长名单、嵌套选择、增加删除题目、预览、取消、按范围导出。检查键盘重排与滚动到末项，区别失败、未交和空表 |
| 学生发展中心 · `pages/club/index、about、about/[slug]`，`study、develop、life、history` 各自的列表与正文 | 文章、栏目、招新、组织历史、任职、图文排版 | 目录跳转、长表、代码、公式、图注、分享、回列表。`site/history/EventTimeline、HistoryTermView` 查任职，`RecruitmentGroup` 查开关、二维码和关闭 |
| 下载与更新 · `pages/download`，`pwa/PwaPanel、client、pwa.css` | 四端获取方式、版本、提示词、离线安装和更新时机 | 切设备推荐，复制提示词失败可恢复。浏览器安装由系统接管。编辑中出现新数据或新版本时，保留草稿与当前焦点 |
| 说明与异常 · `pages/terms、privacy、moved、404` | 协议、许可、隐私、迁移提示和恢复路径 | 从关于进入长文再返回，检查链接和深色、窄屏排版。旧入口与不存在的路径可找到正确去处 |

## 从重复出现的实现找到框架缺口

### 选择与日期

基线有 35 处原生 `select`。本轮日程学期改为 `SemesterChoice`，与学期视图共用 Linen `Choice`。外观和课程显示范围也复用单选。剩余 34 处按实际用途归组，同一个动态字段可能渲染多次。

| 用途 | 源位置和数量 | 迁移原则 |
| --- | --- | --- |
| 课表与待办 | `CustomCourses` 2、`TaskSheet` 1 | 节次和时长有顺序，支持键盘与触摸。保留起止联动 |
| 查询和地点 | `SearchApp` 3、`KnowledgeApp` 6、`MapApp` 1 | 简短互斥项可直接选择。长列表需要定位已选项、搜索与清除 |
| 成员和任职 | `members.astro` 6、`HistoryTermView` 1 | 组织、角色和历史身份区分只读、无权与加载中。静态页面也要能用同一套样式与行为 |
| 表单 | `Editor` 8、`Detail` 2、`ExportDialog` 3、`Submission` 1 | 保留控件名称、提交值、必填、禁用、重置、错误定位与动态题目语义。先统一字段容器，再决定是否替换系统选项列表 |

另有日期或时间输入 9 处，分布在 `RunPanel、TaskSheet、Editor`。保留可用的系统日期和时间选择器。把标签、提示、错误、键盘路径和显示格式纳入公共字段契约。浏览器附件选择的类型过滤要与真实文件兼容，选取后由导入逻辑解析内容。

### 展开、浮层和焦点

- 26 个 TSX 和 Astro 文件有 109 处 `<input`。三个样式文件中取消默认焦点轮廓的声明分布在 `campus.css` 12 行、`map.css` 和 `workspace.css` 各 1 行。这些是源码命中数，包含文件选择、隐藏字段等用途。按实际键盘路径复核有无替代指示、焦点遮挡和重复停留。
- 13 个文件共有 23 处 `details`。现有 Linen 样式已经处理原生标记和箭头。逐项检验嵌套、键盘、展开记忆、警告底色、减少动效和高对比。受控通知用 `aria-expanded`，信息架构中就地展开与进入下一级要能分辨。
- 10 个对话框落点包括站点分享、招新、PWA 各 1 个，成员页 4 个，收集 `Dialog`、校园 `Sheet` 和 `AiApp` 各 1 个。`Sheet` 另管锚点、滚动位置、历史、焦点和退出。先把可以复用的定位和焦点机制提给 Linen，再由 StuDev 提供路由与未保存决定。
- 对 `confirm / alert / prompt` 的 11 个文本命中逐项复核。8 个是日程的 `window.confirm`，其余是 AI 的同名函数与 PWA 系统安装提示的声明及调用。把 8 处按后果与可撤销性迁入明确确认或撤销流程。保留浏览器安装的原生手势要求。
- `ui/Controls` 中 `TextAction` 已使用 Linen 按钮，`Toggle` 仍为视觉标记。检查整行开关是否只有一个焦点与一个状态来源。通用行尾数值和次级操作与学生姓名、长课程名同测。

### 布局与主题

1. `site/build/web-tokens.mjs` 既绑定品牌，也处理尺寸单位、衍生表面和别名。与 Linen 主题生成逻辑逐项对比。确认站内正文、历史页、深色嵌套容器和系统主题的实际使用，再清理无消费者的变量。
2. `site/global.css`、`campus/campus.css` 与 `platform/platform.css` 各有页面基础样式。先明确公共页头、字段和操作行的布局职责，随后移走覆盖控件内部字号、焦点、圆角和命中区的选择器。正文排版、周表网格、图谱和场景按内容需要保留。
3. 对照 320、390、手机横屏、999 与 1000 附近、桌面宽窗，检查触摸目标、标题、菜单和日期换行。长教师名与自己的课表分别验证。在相同宽度切换日、周、学期、考试和待办时，内容区起点有稳定规则。打开系统大字、强制色、减少动效与键盘遍历单独核验。

### 标题区实测

本地预览用 B240402，在 320、390、568、640、844、999、1000、1280、1366 九种窗口宽度分别打开天、周、学期与考试。以元素外框测量，1366 宽的考试标题与学期组水平相隔 24 CSS 像素。390 与 320 宽时，标题底边到单选组顶边相隔 19 CSS 像素，单选组和管理操作同高 44 CSS 像素。320 宽时学年独立换行，管理操作保持与单选组对齐。这些数值是本地样本，用于复核改进，不能代替不同字体下的实测。

键盘有一个单击查不出的故障。切换学期会重新挂载日程页，第一次按方向键后焦点落到页面，第二次按键就无法切回。现在只在键盘焦点发起切换、目标学期已就绪且用户没有移到别处时恢复焦点。本地用周、学期、考试三个视图连续往返，均回到选中项。周视图往返已纳入自动测试。

从搜索打开 B240402 班级课表，切到考试再选第二学期。`TimetableApp` 先读 `academicData(semester).examsPublished`，没有发布时显示「本学期暂无公开考表」，不计算待考数作标题，也不展示第一学期的调整说明。

## 本轮证据边界

用已发布数据和本地生产构建运行 [Web 场景](../scripts/smoke/web.mjs)。覆盖桌面与手机视口的五种日程视图、跨学期、班级变更、菜单返回、加课、筛选、搜索、知识回链、工具与空教室，以及同一构建换稿、撤回、无效稿和离线恢复。本地构建的 46 个页面分别用 320 像素深色触屏与 1366 像素浅色桌面打开，92 个首屏样本没有整页横向溢出和未捕获的脚本异常。测试使用独立浏览器环境，阻断外站请求，只检查首屏几何和运行错误，不证明网络服务可用、正文无遮挡、长列表底部可达或授权流程通过。站点输出测试在 [site/tests](../web/site/tests)。模拟手机尺寸只能验证浏览器布局。授权写入、系统文件面板、真实读屏与每个入口的全部交互仍需分端走查。
