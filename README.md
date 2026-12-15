<div align="center">

# StuDev

**南邮计软网安学生发展中心官网与社团平台 · 时空联动的开源数字校园**
*中心官网 · 社团协作 ｜ 时空联动 · 聚合搜索 · 数字孪生*

[![Website](https://img.shields.io/badge/在线访问-studev.cn-2563eb?style=flat-square)](https://studev.cn/)
[![Downloads](https://img.shields.io/github/v/release/NJUPT-CS-StuDev/studev?label=Android%20%2B%20Windows&style=flat-square)](https://studev.cn/download/)
[![Astro](https://img.shields.io/badge/Astro-7.4-ff5d01?style=flat-square&logo=astro&logoColor=white)](https://astro.build/)
[![React](https://img.shields.io/badge/React-19.3-087ea4?style=flat-square&logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Kotlin](https://img.shields.io/badge/Kotlin-Compose-7f52ff?style=flat-square&logo=kotlin&logoColor=white)](https://developer.android.com/compose)
[![Rust Wasm](https://img.shields.io/badge/Rust-WebAssembly_%26_JNI-000000?style=flat-square&logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![Twinview](https://img.shields.io/badge/3D-Twinview-396cb2?style=flat-square)](https://github.com/hicancan/twinview)
[![CI](https://github.com/NJUPT-CS-StuDev/studev/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/NJUPT-CS-StuDev/studev/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/License-AGPL--3.0-f59e0b?style=flat-square)](./LICENSE)

**简体中文** · [English](./README.en.md)

[**在线访问 studev.cn**](https://studev.cn/) · [**下载 Android 和 Windows 客户端**](https://studev.cn/download/) · [**站内架构全景**](https://studev.cn/about/) · [**学生发展中心专栏**](https://studev.cn/club/) · [**用户协议**](https://studev.cn/terms/) · [**隐私政策**](https://studev.cn/privacy/)

</div>

---

**StuDev**（**Stu**dent **Dev**elopment）是**南京邮电大学计软网安学生发展中心**（计算机学院 · 软件学院 · 网络空间安全学院）自研并开源的平台。它有两重身份：

1. **学生发展中心的官网与社团平台**：我们是谁、学习 / 开发 / 生活 / 历史四大专栏、历届成员与活动、招新入口，以及成员账号、表单收集与审核、管理后台，让中心的日常运转和知识沉淀都在一个地方完成。
2. **中心为全校同学做的数字校园**，由三根支柱撑起：
   - **时空联动**：课表、考场、校历与三维校园在同一条时间轴上推演，拨到任意时刻，哪间教室空着、下一节课在哪、怎么走过去一眼可见；
   - **聚合搜索**：课程、教师、班级、教室、通知、附件正文与学习资料，一次输入全部搜到，搜索词不离开本地设备；
   - **数字孪生**：3 校区、129 栋三维建筑与 564 间教室的空间底座，与姊妹开源仓库 [**碳迹未来 · CARBENTRA Campus（`hicancan/carbentra-campus-platform`）**](https://github.com/hicancan/carbentra-campus-platform) 共用，共同构成南京邮电大学第二十八届“创新杯”大学生课外学术科技作品竞赛终审决赛重点培育项目 **《碳尽其用——AI驱动的零碳园区碳能管控系统》** 的校园时空数字孪生工程体系。

> **为什么数字校园与零碳园区共用同一套时空数字孪生底座？**
> 在高校园区中，教学楼与公共场馆的照明、空调及新风占建筑碳排放的大头，而决定每一间教室实时用能需求的根本变量，正是全校的教学排程与教室占用状态。我们围绕同一套**校园三维空间包（3 校区、129 栋三维建筑模型、室内分层教室单元）与全学期排课考务时间轴**构建了双模态开源体系：
> - **面向全校师生（本仓库 `studev`）**：将 20 周教学周历、课表考务、节假日调休与三维教学楼剖面实时联动，提供零门槛、免登录的日常**课表查询、实时空教室定位与室内外步行导航**；
> - **面向 AIoT 智慧能碳管控（[`carbentra-campus-platform`](https://github.com/hicancan/carbentra-campus-platform)）**：复用同一套校园三维空间基准与排课维护约束，结合边缘网关与智能插座、毫米波存在传感、三路照明开关等硬件遥测，在房间与回路粒度上完成**能碳独立核算、负荷预测、策略评估与受控调度**。

<table>
  <tr>
    <td width="50%">
      <img src="./README.assets/02-timetable-week.png" alt="一周的课程、实验与其他安排" />
      <p align="center"><sub><b>周课表</b>　同一门课沿用同一颜色，点开重叠处可以逐项查看。</sub></p>
    </td>
    <td width="50%">
      <img src="./README.assets/03-timetable-term.png" alt="学期全景网格与考务校历同构" />
      <p align="center"><sub><b>学期全景网格</b>：20 周教学进程、琥珀色期末考表、法定节假日与调休补课同屏展示</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="./README.assets/04-map-3d.png" alt="三维教学楼楼层剖面与实时空教室" />
      <p align="center"><sub><b>三维校园与空教室</b>：129 栋三维建筑、564 间教室实时空闲剖面与室内外步行导航</sub></p>
    </td>
    <td width="50%">
      <img src="./README.assets/05-search-wasm.png" alt="端侧 WebAssembly 全文检索" />
      <p align="center"><sub><b>端侧全文检索</b>：Rust + WebAssembly 驱动，按需加载索引分片，搜索词不上传服务器</sub></p>
    </td>
  </tr>
</table>

---

## 为什么构建 StuDev

在绝大多数高校里，日常教学与校园生活信息长期散落在彼此孤立的系统中：查课表与期末考场需要翻阅层层教务表格，找一间自习空教室需要逐层推门碰运气，查一份培养方案或通知附件需要遍历十几个二级网站，而学生社团历年沉淀的技术文章与学业经验则随着换届散落在群聊与网盘里。

StuDev 用两重身份回应这些问题：学生发展中心的官网与社团平台，以及一套**时空联动的数字校园模型**：

1. **学生发展中心的官网与协作平台，知识代代相传**：学生发展中心的学习专栏、开发手记、活动纪实与骨干档案全部以结构化 Markdown 托管于 Git 仓库，每一次修订公开可查，让每一届学生的思考与作品可检索、可传承。 成员账号、表单报名与审核也在同一个平台完成，社团事务不再散落在群聊与网盘。
2. **无需登录即可导入个人日程**。课表、考试、校历、地图和搜索均可直接使用。登录后开启日程同步，课程、考试、待办和课表偏好即可在多台设备间同步。导入的原文件保留在本机。
3. **教学、考务与校历同轴推演**：日常课程、期末考试、集中实践周、法定节假日、调休补课、运动会、校庆日与早锻炼在同一时间轴上统一计算，支持按“天 / 周 / 学期”三级尺度自由切换，并可一键写入手机系统日历。
4. **三维校园数字孪生与教学状态时空联动**：拨动时间刻度尺至任意时刻，三维教学楼剖面图即刻映射出每一层、每一间教室的实时空闲与课程占用状态，并可通过端侧寻路引擎一键发起跨楼栋、跨楼层步行导航。

---

## 核心功能全景

### 1. 学生发展中心官网与社团平台 (`/club/` · `/forms/` · `/account/`)

- **四大内容专栏**：涵盖**学习**（党员科学家精神、高数与前沿数学推导）、**开发**（平台自研架构与开源工程手记）、**生活**（西部支教纪实与校园人文）与**历史**（历年时间线与社团骨干档案），构建期自动编译双主题 Mermaid 矢量图表与 MathJax 数学公式，并按页面字符集对本地霞鹜文楷字体生成精简子集；
- **社团成员认证与内务协作**：面向社团内部事务填报与在校生志愿勘误，提供基于 `scrypt` 单向加盐散列、`RFC 6238` TOTP 动态口令（`AES-256-GCM` 加密存储）、设备会话管理与对象存储预签名直传的完整工作流。

![南邮计软网安学生发展中心专栏](./README.assets/06-club-portal.png)

### 2. 时空联动：课表、考务与学期全景日历 (`/`)

输入班级代码，或从搜索中打开任意教师、课程、教室课表，即可在**天视图、周视图、学期全景网格**之间自由切换。

- **课程颜色**按整份课表分配。同一天出现的课程优先用不同的颜色，实验沿用所属课程的颜色。临时隐藏实验，其他课程的颜色保持不变。
- **课表显示与顺序**可以勾选、调整考试、个人任务、实验、课程和早锻炼的先后。时间重叠时，点开可以逐项查看，也能把某一次置顶。单周或双周课在本周停开时，空着的位置会显示浅灰提示。
- **个人日程**。点头像 →「我的日程」，选择「个人考表」或「个人课表」，按页面提示从本科教务系统导出。考表选 .xlsx、.txt 或 .dbf 中的任意一份，课表选「输出PDF」生成的表格或列表原件。核对学期和变动后再保存，原文件留在本机。课程提前结束时，点开最后一次上课的安排，选择「设为最后一节课」。
- **考试核对**　2026 年 12 月 14 日，教务处对[本学期的两份公开考表](https://jwc.njupt.edu.cn/2026/1214/c1594a313631/page.htm)作了历史性调整，删去班级和任课教师等信息。StuDev 只为安排未变且能与旧表唯一对应的场次沿用原有班级。新增、调整的场次可能漏列，选修、重修或分考场时也可能多列或显示其他考场。请在[本科教务系统](http://jwglxt.njupt.edu.cn/)的「考试信息查询」核对本人时间和考场，留意学委及学院通知。

### 3. 数字孪生：三维校园地图、空教室与步行导航 (`/map/`)

基于自研渲染内核 twinview、Blender 建模的 129 栋三维建筑与 564 间教室室内平面构建的数字孪生校园。
- **世界**默认打开三维地图。需要时通过地图的视图切换进入「方块世界（实验功能）」，再加载对应资源。
- **教学楼逐层剖切与实时空教室**：拨动左上角 `07:00–22:00` 时间标尺，三维楼层剖面实时高亮当前空闲教室（翡翠绿）与上课中教室（浅灰），并列出每间教室的座位数与空闲截止时刻；
- **端侧离线寻路与语音导航**：内置由 Rust 编写的 [`wayfind`](https://github.com/hicancan/wayfind) 寻路内核（Web 端运行于 WebAssembly，Android 端经 CMake/JNI 原生调用），支持步行路线规划、偏航实时重算与息屏语音引导。

### 4. 聚合搜索：端侧 WebAssembly 毫秒级全文检索 (`/search/`)

由自研 Rust 检索引擎 [`wasm-search`](https://github.com/hicancan/wasm-search) 驱动的无后端搜索系统。

- **多源统一检索**：一次输入即可同时检索全校公开课程、任课教师、班级、教室实时状态、教务通知、Word/Excel/PDF 附件正文、历年课程资料与校园生活指南；
- **索引分片按需加载**：浏览器与手机客户端通过 WebAssembly 在本地内存完成中文分词、同义词扩展与 BM25 相关性排序，仅通过 HTTP Range 按需加载命中的倒排索引分片，搜索词不离开本地设备。

---

## 系统架构与工程设计
[21 仓分工](6.0.0.md)把可独立使用的引擎与框架分开发布。StuDev 的四个入口共享同一份[业务内核](core/)，三个图形端使用 [Linen UI](https://github.com/hicancan/linen-ui) 和同一份[产品设计](design/README.md)。[架构说明](ARCHITECTURE.md)列出每类数据的来源与边界。
下图描述当前实现。下一版已确定 [6.0.0 的 21 仓分工与交付计划](6.0.0.md)，包括 `collect-kit` 和 `linen-ui` 独立成仓。详见[架构与边界](ARCHITECTURE.md)及[产品与界面](design/README.md)。

```mermaid
flowchart TB
    upstream["地图 · 校园事实 · 知识"] --> data["公开数据与检索索引"]
    data --> rules["StuDev 业务内核 · Rust"]
    files["本机教务文件"] --> rules
    rules --> clients["Web · Android · Windows"]
    rules --> tools["CLI 与 MCP · 校园与账号业务"]
    ui["Linen UI · 产品设计"] --> clients
    clients <-->|按需同步个人日程| platform["StuDev 平台 · 账号、表单和同步"]
    framework["Collect Kit · 通用收集规则"] --> platform
    tools -->|经授权的账号操作| platform
```

### 技术栈一览

| 架构层级 | 核心技术选型 | 工程职责与关键设计 |
| :--- | :--- | :--- |
| **Web** | Astro · React · TypeScript | 静态页面、按需加载的校园功能及离线资源 |
| **Android 原生端** | Kotlin · Jetpack Compose · Material 3 · Glance Widget | 原生声明式界面、桌面下一节课小组件、系统日历 `CalendarContract` 增量同步 |
| **Windows** | C# · .NET · WinUI | 桌面课表、地图、搜索、组件和更新 |
| **三维空间与地图** | Twinview · Wayfind · Blender · QGIS | 仙林 117 栋精细建筑、室内楼层与房间，楼层与时间轴联动染色 |
| **端侧检索与寻路** | Rust · WebAssembly · Android NDK (CMake / JNI) | [`wasm-search`](https://github.com/hicancan/wasm-search) 无后端 BM25 全文检索与 [`wayfind`](https://github.com/hicancan/wayfind) 离线步行寻路 |
| **平台** | EdgeOne 云函数 · Blob · 对象存储 | 账号、收集、附件授权和个人同步 |
| **出版与编译工具链** | docstream · Shiki · `subset-font` | 文章在构建期由 docstream 排成 HTML，公式与 Mermaid 图表直出随主题变色的 SVG，与 AI 回答、知识板块和博客同一个内核；按页提取字符集生成轻量 WebFont |

### 模块边界

1. [core](./core/) 计算教学周、可用教室、课次与重叠关系，在本机解析教务文件并核对安排。公开查询也供 CLI 和 MCP 调用。个人选择只影响本人的日程，空教室仍按公共排课计算。
2. 三端用[同一批真实样本](./scripts/parity/)验证校历、上课节次、导航和提醒规则。「最后一节」保留所选节次，只截断本学期同一教学班的后续课程。
3. [Collect Kit](https://github.com/hicancan/collect-kit) 负责通用收集规则。[StuDev 平台](./server/)负责身份、权限、存储和接口。[CLI 与 MCP](./cli/)共用业务命令，沿用同一账号和服务端授权。
4. [studev-ops](./ops/) 供维护者和自动化作业自行构建，按作业使用独立凭据，不随客户端分发。

---

## 仓库目录结构

```text
studev/
├── web/
│   ├── campus/            # 校园服务界面、数据读取与交互
│   │   ├── timetable/     # 日、周、学期、考试、任务与个人日程
│   │   ├── map/           # Twinview 3D 建筑与楼层室内剖面渲染、时间轴空教室与步行导航
│   │   ├── search/        # Wasm 全文检索客户端与多维分面筛选器
│   │   └── world/         # 校园数据、运行时绑定和场景共享状态
│   ├── platform/          # 浏览器会话、收集与同步客户端
│   ├── site/              # 静态出版布局、双主题 Mermaid 编译、本地字体按页子集化与构建契约测试
│   ├── content/           # 计软网安学生发展中心学习、开发、生活、历史与关于专栏 Markdown
│   └── pages/             # Astro 路由入口（含 /terms/ 用户协议与 /privacy/ 隐私政策）
├── android/               # 原生 Android 客户端（Kotlin, Compose, Twinview, Rust JNI, 桌面小组件）
├── windows/               # 原生 Windows 客户端与跨端测试
├── core/                  # StuDev 业务内核，编译为 WebAssembly、原生库并链接到 CLI
├── cli/                   # 命令行与 MCP 共用命令表
├── ops/                   # 备份、验证、恢复和迁移
├── server/                # 授权服务、公共协议与服务测试
├── scripts/               # 数据发布、跨端回放与打包工具
├── design/                # 三端共用文案和设计变量
├── campus.config.ts       # 检索同义词词典、频道分类规则与空教室场地类别配置
└── product.json           # 服务地址与统一版本信息
```

---

## 点亮你的大学 · 全国高校时空共建指南

**StuDev 从架构设计之初就不仅局限于单一高校，而是致力于成为全国高校开源数字校园的通用底座。**

移植时先挑一所学校的一个学期、一张课表和一个教室。让课表、地图和查询指向同一间教室，再把其他校区、考试、登录和附件逐步接进来。学校的时间规则、导出格式和认证方式都要单独验证。

1. **准备标准化的教学与空间数据（[`web/campus/world/facts.ts`](./web/campus/world/facts.ts)）**
   无论贵校采用哪套教务或场馆系统，只需将公开的教学周历（`TeachingTerm`）、作息节次（`TeachingPeriod`）、排课记录（`TeachingMeeting`）、考场安排（`Exam`）与教室列表（`Room`）转换为 `facts.ts` 定义的轻量静态 JSON 结构，即可直接驱动 Web 与 Android 双端课表、考务与空教室系统。
2. **修改校区坐标与检索配置（[`product.json`](./product.json) & [`campus.config.ts`](./campus.config.ts)）**
   - 在 [`product.json`](./product.json) 中配置学校与社团名称、正式域名、校区列表及中心经纬度坐标（`campus.centre`）；
   - 在 [`campus.config.ts`](./campus.config.ts) 中配置贵校常用的检索同义词、通知分类规则与自习教室场地类别；
   - 使用 [`wasm-search`](https://github.com/hicancan/wasm-search) 与 [`wayfind`](https://github.com/hicancan/wayfind) 编译贵校的检索分片与 GeoJSON 校区步行路网。
3. **定制学校主题色板（[`design/tokens.json`](./design/tokens.json)）**
   在 [`design/tokens.json`](./design/tokens.json) 中调整品牌主色与明暗色板，构建脚本会自动同步生成 Web 端 CSS 变量与 Android Compose `Tokens.kt` 源码。

**我们热忱欢迎全国各高校的学生开发者、技术社团与开源爱好者 Fork 本仓库或参与上游共建，为你的母校构建一座零广告、重隐私、极速纯净的数字校园平台！**

---

## 数据与应用独立发布

`studev.cn` 发布应用界面和账号 API，`data.studev.cn` 发布公共校园数据。
两个入口由 `product.json` 配置。Web 使用构建时的资源描述和离线更新清单，原生端从配置的数据源读取兼容的校园快照。
地图、校园事实、知识与检索资源各自保留版本，数据清单选择当前组合。数据更新不会重建网站或要求安装新版客户端。

上游发布触发独立的数据工作流：读取 map / data / knowledge → 编译变化部分 → 校验 → 发布数据。
应用构建只运行 `npm run data:pull` 消费已经发布的快照，不在发版时重新选择上游或推进数据版本。
免费静态托管当前仍按完整部署压缩包上传；本地编译和客户端缓存复用未变化的资源，不代表托管平台只传变化文件。
考试公开最新安排、变更记录、本班影响和官方来源，不向用户归档旧原件。

## 安装包和命令行

[正式发行页](https://github.com/NJUPT-CS-StuDev/studev/releases) 提供签名 APK、Windows 便携包和完整更新包。自动化和终端用户可下载对应操作系统的 [CLI](cli/README.md)，同一可执行文件提供 MCP。核对 `SHA256SUMS` 后解压运行。开发者发布步骤见 [6.0.0 交付说明](6.0.0.md#正式交付的先后约束)。

## 本地开发与质量门禁

推荐使用 Node.js 24、Rust stable、Python 3 和 zstd。Android 需要 JDK 21、Android SDK 和 NDK。Windows 客户端还需要 Windows、.NET 10 和 MSVC。

```powershell
rustup target add wasm32-unknown-unknown
npm ci
npm run data:pull
npm run core
npm run typecheck
npm run test:campus
npm run test:platform
npm run build
npm run test:site
cargo test --locked --manifest-path core/Cargo.toml
cargo test --locked --manifest-path cli/Cargo.toml

# 启动本地开发服务器
npm run dev -- --background
```

---

## 合规声明、备案信息与开源协议

- **非官方系统声明**：**StuDev 不是南京邮电大学的官方行政或教务系统，与学校及其各职能部门不存在行政隶属或官方授权关系。** 平台所呈现的课表、考场、校历与教室状态均整理自学校面向全体在校学生公开的教学安排，仅供日常学习规划参考；**一切调课、停课及考务安排均以学校教务处及所在学院发布的最新正式通知为准。**
- **纠错与下线响应**：若学校相关部门、教师或同学认为某项信息存在偏差或不宜展示，请发送邮件至 `studev@hicancan.top`，我们在核实后将及时予以更正或下线。
- **合规备案**：网站 [苏ICP备2026038426号-3](https://beian.miit.gov.cn/) · Android App [苏ICP备2026038426号-2A](https://beian.miit.gov.cn/) · [苏公网安备32011302323512号](https://beian.mps.gov.cn/#/query/webSearch?code=32011302323512) · [用户协议](https://studev.cn/terms/) · [隐私政策](https://studev.cn/privacy/)
- **开源许可证**：本项目源代码采用 [GNU Affero General Public License v3.0](./LICENSE)（`AGPL-3.0`）协议开源。
  Copyright © 2026 StuDev Studio.
