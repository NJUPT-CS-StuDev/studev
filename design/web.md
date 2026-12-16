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

## 6.1.0 的共用界面

- 日程页头把标题、所看学期、学年或日期、日程管理和视图栏分别交给 Linen。等数据的首屏和实际页面保留相同的账号位置。切换学期不必打开系统菜单，「本学期」仍随南京日期。
- 账号各行与两端原生应用使用同一组动作名与线条图标。实验课标题左侧定位课程，右侧能单独改变参与状态，展开只看各次记录。折叠、选中、开关和键盘焦点各自表达一种状态。
- 长列表在 Picker 中筛选。选择地图起点、终点或图谱焦点后先提交目的地，收起浮层不会覆盖新地址。编辑层由 Linen 管理前进、返回、取消和焦点恢复。Astro 页面在前端路由之前接入这套行为。
- 表单使用 Linen 的输入、选择、标签和确认面板。密码规则来自服务端共用契约。文件选择、日期、浏览器自动填充和地图等专用交互保留宿主语义。静态文章里的勾选状态不提供编辑操作。
- 账号的「日程管理」统一承载导入、实验、显示、导出和同步。待办建议默认收起。对话拟出的修改、建议、未确认的公开考试都不写入个人日程。保存失败不提示成功。
- 说明文字随校园快照更新。浏览器保存新版本前再次核对当前版本，多窗口晚返回的老内容不能覆盖新稿。已能离线打开的版本在新资源未就绪时保留可用。

## 实测范围

[站点输出](../web/site/tests)检查构建资源和离线依赖。[交互场景](../scripts/smoke/web.mjs)覆盖五种日程视图、上下学期、建议的取消和保存、存储失败、菜单返回、导入导出、搜索、知识、收集入口和工具。以 B240402 做新旧对照，日历导出的 87 条事件与原文件逐字节相同。另用同一构建换稿、撤回、模拟旧请求晚到、无效稿和离线重开。

本地生产构建的 46 个 HTML 页面各用 320、390、844、1440 像素视口检查，184 个样本没有整页横向溢出或未捕获异常。周、学期和考试页另取六种宽度。带登录跳转的页面等跳转完成再测。地图分别走桌面和触屏路径。方块世界从[公开入口启动](../scripts/smoke/world-web.mjs)，验证按键、拖动、重进位置和地点跳转。单独打开运行时文件不能证明世界可用。

[路线回放](../scripts/smoke/routes-web.mjs)同时检查位置说明、真实路网与返回。选择骑行、查看教室楼层后，当前地址只描述地点。浏览器返回会恢复原起终点和骑行选项。另从教1-108 的同点路线进入同一教室，分别查 2026 年 12 月 15 日和 16 日的 08:10。手机与桌面视口各切换五次，前一天上课到 11:25，后一天空闲到 09:50。离开时撤销标签排版，旧场景销毁后不再处理深度查询的回调。

这些是独立浏览器里的检查。视口模拟不能代替手机系统文件管理器和读屏器。首屏扫描也不包含以真实账号提交表单、修改成员权限、发送邮件等操作。
