# Windows 界面与内容审查

## 范围和证据

审查对象是 [Windows 客户端](../windows/StuDev/)，下文路径均相对此目录，C# 文件省略 `.cs`。包含主窗口、所有导航目的地、子页、弹层、托盘、小组件、通知和外部交接。外部浏览器打开的收集、学生发展中心、成员、协议等页面由 Web 端审查。排除测试、构建产物、内核绑定和开发用的 PanelProbe。

**源码结论**　已经接入 Linen 的主题、排版和常用控件。页面布局、表单、操作菜单、焦点管理仍由多处代码分别处理。最容易显得不协调的地方，是同一种操作在不同模块分别用了 Linen、直接创建的 WinUI 控件和临时拼装的行。

**本轮实测**　Windows x64 Release 编译通过，零警告、零错误，Windows 程序测试 4,747 项全部通过。在独立非输入桌面上通过了[离线界面冒烟测试](../scripts/smoke/windows.ps1)，日志记录 180 个通过步骤。采用临时配置与校园数据 `v5-r20261215185318934`，在 216 DPI 下检查了 600 × 880 和 1280 × 880 两种窗口，尺寸单位为有效像素。覆盖首次启动、五个日程视图、实践课、早锻炼、考表更新记录、搜索、地图和路线、知识、对话记录与工具设置、个人菜单及日历小组件。窄窗截图中学期选择在标题下方独立成行，宽窗考试页中选择与标题并排。切到第二学期再看周表，落在 2 月 22 日至 28 日的第 1 周。

**验证边界**　没有使用真实账号、在线模型或生产写入。对话验收使用已保存的会话。未逐页验证读屏、高对比度、系统文字放大、跨显示器缩放和触控。下文各页的验收项包含后续工作，源码命中次数不能代表完成率。

## 七个观察维度

| 维度 | 已有机制 | 复用缺口与验收目标 |
| --- | --- | --- |
| 设计基础 | [StuDev.csproj](../windows/StuDev/StuDev.csproj) 导入 `@hicancan/linen-ui` 0.1.3 的 `windows/Linen.UI.props`，合入 `ui/*.cs`、`Controls.xaml` 与 `tokens/values.json`。[App.xaml](../windows/StuDev/App.xaml) 和 [App.xaml.cs](../windows/StuDev/App.xaml.cs) 加载 `LinenTheme`。应用用 `Ui/CampusStyle` 和 `Ui/Icons` 补充课程颜色、地图场景与图标 | 页面有直接设字号、圆角和边距的地方。把普通标题、正文、次要说明和操作区对应到 Linen 的文字层级。地图标注、公式排版、课程冲突色单独验收，深浅主题下仍须辨认 |
| 布局 | [Ui/Pages](../windows/StuDev/Ui/Pages.cs) 的 `Frame`、`Centre`、`Header` 管理居中、滚动和标题区。Linen 提供 `Kit.Line`、`Kit.Column`、`WrapRow` | 页面各自决定单双栏、最大宽度和何时换行。优先以控件实际占宽判断是否能同行，标题、辅助信息、主操作都有留白。验证窗口连续缩放、长标题和系统文字放大 |
| 基础控件 | `Kit.Text`、`Icon`、`Button`、`Action`、`TextAction`、`Field`、`SearchField`、`Switch`、`Choice`、`Tabs`、`Disclosure`，以及 `Tap`、`SelectionButton` | 短互斥选项、长列表、复选、即时开关语义不同。按操作选择控件。密码、输入法、日期选择保留 WinUI 行为。统一显式标签、目标大小、禁用和焦点 |
| 组合 | `Kit.Row`、`Pages.Section`、`Pages.Empty`、`Ui/PersonalMenu`、`Ui/OrderEditor`、`Ui/TaskMark` | 说明、错误、按钮、右侧数值的组合重复。常见设置行和带错误的输入组应能把说明换到下一行，右侧操作不挤占标题。新建和编辑用同一套校验位置 |
| 弹层与导航 | [App/Shell](../windows/StuDev/App/Shell.cs) 持有各页，[App/Sheets](../windows/StuDev/App/Sheets.cs) 管理菜单栈、弹层和焦点。桌面菜单跟随打开位置，窄于 600 个有效像素时改用底部面板 | 普通菜单、重度编辑、局部操作、系统对话框分开。验证从头像和日程管理进入的返回层数、点外部、Esc、弹层关闭后的焦点、滚动位置和模态焦点循环 |
| 交互与动效 | Linen 折叠箭头检查系统动画设置，选择按钮处理左右、Home 和 End。主页面有 `EntranceThemeTransition`，地图、小组件另有手势和拖动 | 选择后整页重建可能使焦点离开原控件。检查连续键盘选择、取消编辑、跨页返回、关闭动画、地图拖动与父级滚动争用 |
| 状态与适配 | `Me/Appearance`、`Paint.Turn`、`World/Campus`、`Data/ScheduleReads`、`Me/UpdateSheet` 分别处理主题和数据状态 | 同页核对首次加载、离线可读、部分来源缺失、空数据、权限拒绝、失败重试和更新完成。系统高对比度、文字缩放和读屏需分别实测，普通深色模式无法覆盖这些情况 |

## 控件落点

在客户端 C# 源码中按构造与调用位置计数。重复生成多行的同一段代码只算一处。WinUI 控件可能已经继承 Linen 的颜色资源，计数只说明谁负责结构和行为。

| 模式 | 现状 | 下一步 |
| --- | --- | --- |
| 短选择和标签 | `Kit.Choice` 6 处，`Kit.Tabs` 3 处。学期选择来自 [Timetable/TermView.SemesterChoice](../windows/StuDev/Timetable/TermView.cs)，天、周、学期、考试共用 | 检查主题的三选一是否可直接显示。导航标签用于切换视图，学期用于选择当前数据范围 |
| 下拉和日期 | `new ComboBox` 5 处，分别位于 `Ui/Pages`、`Search/SearchScreen`、`Knowledge/KnowledgeScreen` 两处和 `Timetable/TaskSheet`。其中 `Pages.ChoiceField` 供主题、提醒提前量、起止节次共 4 处调用。日期见待办、手动考试、早锻炼 | 长选项统一选中态、禁用、最大宽度和标签。保留日期弹出日历以及手动输入。日程页切学期无需弹出菜单 |
| 展开与收起 | `Kit.Disclosure` 19 处，覆盖日程、考试和对话。知识页另有 1 处 `Expander` | 检查未收录课程列表能否改用同一折叠标题，保留读屏状态。检验一行只有一个箭头，展开后焦点仍在标题 |
| 多选与开关 | 7 处 `new CheckBox` 分布在模型、工具、待办提案、自定义课、注册和排序。`Kit.Switch` 3 处，`Ai/ToolSettings` 还使用 1 处 `ToggleSwitch` | 区分勾选后提交和当场生效的开关。迁移前核对开关状态能被读屏读出，操作后画面立即跟随实际设置 |
| 输入与提示 | 6 处直接创建 `TextBox`，涉及对话、待办和桌面输入。6 处 `PasswordBox`，涉及登录、账号、模型和工具。更新页有 `ProgressRing` | 确认多行、快捷回车、中文输入法、密码遮蔽和只读复制分别可用。等待结果时可见、不可重复提交，错误可恢复 |
| 操作菜单 | 6 处 `new MenuFlyout`，对话、项目、桌面卡片各 2 处。另有对话页 1 处 `Flyout` | 先分清动作列表和切换选项。检查键盘打开、方向键、删除确认、外部点击、关闭归位。托盘的 Win32 菜单独立保留 |

## 按学生操作逐页核查

下表的控件归属描述当前源码。最后一列是验收操作。

| 入口和代码路径 | 当前实现及复用缺口 | 操作验收 |
| --- | --- | --- |
| 启动和主导航　`Program`、`App.xaml.cs`、`App/Shell`、`Me/PrimaryTabs`、`Ui/OrderEditor` | WinUI 窗口和标题栏，Linen 图标、文字与按钮。应用测算拖动区、导航、分享、主题和昵称的宽度 | 用长昵称和全部入口缩窄窗口。检查仅剩日程时收起导航、跨页仍可返回、排序与恢复默认、标题栏可拖动、图标有名称 |
| 头像和个人菜单　`App/Sheets`、`Ui/PersonalMenu`、`Me/ProfileMenu`、`Me/AccountAvatar`、`Me/Appearance` | 应用根据 [navigation.json](navigation.json) 拼菜单，复用 Linen 行和返回键。头像用图像、首字或图标。主题通过 WinUI 下拉选择 | 从头像进日程管理，再进实验或导入，逐级返回。头像缺失、已退出登录、跟随系统切换深浅均能辨认。打开反馈、成员和学生发展中心时只交接到正确页面 |
| 日与周　`Timetable/TimetableScreen`、`DayView`、`WeekView`、`Lane`、`Tiles` | Linen 标题、视图标签和学期选择。应用绘制周格、时间线、课程块和冲突叠放。页宽及日期导航由视图判断 | 第一学期切第二学期看开学周，再回本学期和今天。跨假期、长课程名、同一时间多门课、公开班级和个人课表都能切换并打开详情 |
| 学期、早锻炼和图层　`Timetable/TermView`、`RunPanel`、`LayerSheet`、`Ui/OrderEditor` | 学期网格和进度是业务图形，选择、按钮和标签用 Linen，起止日用 WinUI。图层顺序与导航排序共用编辑器 | 排跑操前后格子对齐。无学校通知时可选日期。已跑、奖励、已排未跑、未排合计可核对。验证开关图层、移动优先级、恢复默认、换学期不串计划 |
| 事件与待办　`Timetable/Events`、`EventChoices`、`ListView`、`TaskSheet`、`Ui/TaskMark` | 详情和冲突切换由应用组合。范围选择用 Linen，待办时长、日期、自由输入仍由 WinUI 呈现 | 区分本次和整门课，验证隐藏、恢复、提前结课、实践课、实验独立显示。快速输入与详情编辑同一待办，确认截止、子项、完成和撤销一致 |
| 课表来源与课程　`Timetable/Personal/PersonalSheet`、`Me/ClassPicker`、`CourseManager`、`CourseInfo`、`CustomCourseSheet`、`ProfileMenu.Labs` | 菜单、检索、行与开关基于 Linen。星期复选和节次下拉为 WinUI。文件打开由系统负责 | 从日程管理选班级、添加课程、导入个人课表、取消核对和重新导入。检查班级、官方课表、个人改名和自定义课程的来源。实验按课表、整门课和单次更改后逐项恢复 |
| 考试与变更　`Timetable/TermView`、`ExamHistory`、`Timetable/Personal/ExamNotice`、`ExamReviews`、`RelatedExams`、`ManualExam` | Linen 可折叠标题与按钮。应用组织考试时间线、核对卡、班级通知和历史。手动日期为 WinUI | 班级和个人考表来回切换，检查通知与来源。分别测试无变更分组、已更新、单考场、多考场、隐藏和恢复。窄窗历史移至列表后，宽窗并排。核对前先取消一次 |
| 同步与导出　`Timetable/Personal/SyncDetails`、`Me/Sync`、`Timetable/CalendarSheet` | 应用管理本机、账号和学期范围，Linen 呈现摘要与选项。保存文件由系统完成 | 本地有修改时依次验证离线、重连、冲突、停用和切换测试账户。区分清除和停止。导出取消不丢失选项，确认导出的课程、考试、提醒和隐藏项 |
| 搜索　`Search/SearchScreen`、`CourseSheet` | Linen 搜索与标签。动态筛选为 WinUI 下拉，结果高亮、类型标记和空教室浏览由应用绘制 | 输入中文、换筛选、清空、零结果、加载失败、选教室和课程。进入地图或日程再返回，检查查询词、滚动位置和焦点 |
| 知识　`Knowledge/KnowledgeScreen`、`Ai/Doc` | Linen 搜索和选择，应用组合培养方案、目录、课程关系和正文。存在独立原生折叠和下拉。知识与对话共享文档展示 | 选择专业与课程，展开尚未收录课程，查看目录锚点、图片、公式、长表和关系图。缩窄窗口后仍能返回目录，图片失败时正文可读 |
| 世界与地图　`World/WorldGameScreen`、`Map/MapScreen`、`MapSurface`、`TwinPanelRenderer`、`Ball`、`Labels`、`LabelPlacement` | 地图由本机渲染，方块世界由 WebView2 承载。定位、楼层、朝向球、时间尺与标签采用专门布局，步行和骑行用 Linen 选择 | 切换两种世界、全屏进出、切页再回来、定位拒绝、选楼层和教室、查时段、规划路线。核对遮挡、点选与缩放、退出时键盘归还、网页加载失败和重试 |
| 对话和项目　`Ai/AiScreen`、`AiScreen.Projects`、`ProjectFiles`、`Doc` | 历史和工具步骤使用 Linen 文字及折叠。应用处理消息流、版本、资源链接、记忆和待办确认。项目和历史有 WinUI 操作菜单 | 搜索与切换项目、输入法选字、发送与停止、重试、切版本、滚动查看旧消息、打开文件、预览待办和取消。流式更新不能抢走输入焦点 |
| 模型与工具　`Me/MeScreen`、`Ai/ModelSettings`、`ToolSettings`、`ToolAccess` | 从对话进入设置。模型弹层、权限菜单、服务商密钥、外部 MCP 与实验功能混用 WinUI 和 Linen | 测试默认关闭的实验功能、手动启用、下载入口、连接失败、移除密钥和权限变更。拒绝一次工具请求，检查状态及继续对话。只使用隔离配置 |
| 登录与账号　`Me/SignIn`、`AccountScreen`、`AccountScreen.Security`、`AccountAvatar` | Linen 输入、标签与操作，密码框和协议复选为 WinUI。验证、设备列表、会话操作由应用控制 | 测试账户检查注册条件、错误提示、设备列表、退出确认、取消敏感操作、返回后清空敏感输入。验证忙碌时重复提交和键盘次序 |
| 更新、后台与系统通知　`Me/UpdateSheet`、`Updates`、`Device`、`App/Tray`、`Native`、`Reminders` | Linen 弹层与 WinUI 进度环。Win32 托盘、系统通知、开机启动和外部链接保留系统交互 | 区分数据刷新与安装包升级。检查失败重试、关窗留驻、托盘恢复、提醒跳转和退出。实测限隔离配置，避免改变在用设备的启动项与提醒 |
| 桌面小组件　`Me/WidgetSheet`、`App/Widgets/DeskWidget`、`CalendarWidget`、`ListWidget`、`Surface`、`Snapping`、`Frost` | 独立窗口，自绘日历、待办、拖拽吸附和背景。控件复用部分 Linen，保留紧凑菜单和快捷输入 | 建立两张卡片，切换日期和视图、拖过不同缩放的显示器、调透明度、锁定、快速新增与完成待办、移除。检查与主界面使用同一学期、课程简称和日期 |

## 内容更新与界面的交界

校历是读取内容的边界。[Data/Repository](../windows/StuDev/Data/Repository.cs) 先读 `calendar.json`，其中 `terms` 和 `guide` 属于同一批数据。[Data/CampusGuide](../windows/StuDev/Data/CampusGuide.cs) 校验学校链接、学期、段落、导入步骤及简称。只有校历没有 `guide` 字段时才使用打包的 [campus/guide.json](../campus/guide.json)。存在的指引整份生效，空的 `notices` 表示本版无公告。无效新稿不能覆盖已使用的快照。

[World/Campus](../windows/StuDev/World/Campus.cs) 将同一份校历传给各学期。`World/PersonalLine`、`CampusLine` 让个人、公开和过滤后的视图读取同一份校内指引。课程简称还影响 `World/Suggestions`、待办和桌面卡片。导入引导、考场核对和学校链接跟随校历。`Ai/CampusTools` 的考试结果带有 `note`、`verify` 和当学期的 `notice` 数组。应用操作名称与版式仍由 [产品语言](strings.json)、Linen 和客户端负责。

[Tests/TimetableSourcesTest](../windows/Tests/TimetableSourcesTest.cs) 在实际校历上替换指引，核对首次读取、收起记忆、正文变动、无关字段更新、撤回、离线重读和无效稿后的重试。收起只记当前学期的标题和段落，改正文会重新展开。没有本学期公告或已撤回时，隐藏警告底色、标题和展开按钮，保留核对提示和学校链接。已导入的个人考表只显示个人核对提示与链接。

**考试页专项复测**　窄窗补测发现未发布考表的学期仍有「更新记录 0 版」。修正后重新编译，单独复测个人页与搜索进入的班级页。第一学期收起公告、切第二学期，只保留普通核对提示和两条学校链接，空历史已隐藏，切回仍收起。从教务搜索打开 B240402，第一学期有公开场次，第二学期显示「本学期暂无公开考表」。判断依据是所选学期的公开考表发布状态，个人导入不受影响。

## 后续迁移顺序

1. **标题与选择。** 沿天、周、学期、考试四条路径实测标题层级。测试 600、900、1100 个有效像素两侧和 100%、150%、200% 文字大小。记录选择前后焦点、长文字换行、最窄可用宽度，再把相同约束应用到搜索和知识。
2. **表单和设置。** 从主题、提醒、工具、注册和课程表单抽取复选、即时开关、动态选择、带说明的输入组。可在不同产品复用的尺寸和交互交给 Linen。学期、课程、账号权限与错误解释留在 StuDev。
3. **菜单、反馈和导航。** 用日程管理、工具授权、账号和更新重试验证锚定、返回、排错与焦点。统一同类操作后再处理对话、项目和小组件的局部菜单。
4. **高密度内容。** 对比周表、考试历史、培养方案、消息流、地图和两类卡片。保留空间与时间含义的图形，周边的标题、说明、按钮和状态复用通用控件。以相同课表、窗口尺寸、系统主题和输入方式对照改动前后。
