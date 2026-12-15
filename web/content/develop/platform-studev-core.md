---
title: "从课表找到教室，StuDev 怎样让三个客户端给出相同的答案"
shortTitle: "StuDev 平台自研架构"
kicker: "ARCHITECTURE & DIGITAL TWIN"
description: "沿着查课、核对考试和找空教室三件事，看看 Web、Android、Windows 与命令行怎样共用校园数据和 Rust 业务内核。"
pubDate: "2026-09-22"
tags: ["开源与代码", "数字孪生", "跨端开发", "云原生基建"]
order: 1
status: published
repository: "https://github.com/NJUPT-CS-StuDev/studev"
demo: "/"
---


## 01 · 一间教室，三个问题

周三上午，你要去教 4 上课。点开课表，能不能直接看到教室在哪一层？下课后想找个地方写报告，隔壁教室能用多久？如果老师提前结课，把最后一节标在自己的课表上，这间教室就会对全校显示空闲吗？

前两个问题需要把时间和地点连起来，第三个问题还要分清谁改了什么。老师提前结束本班的课，你可以隐藏以后的课次。那间教室在学校发布的排课里仍可能被占用。StuDev 让两个答案各有依据。

![周课表中相同时间的课程和实验](../../../README.assets/02-timetable-week.png)
*周课表保留每项安排的实际时间。点开重叠处可以逐项查看。*

![三维校园地图：室内分层几何剖切、全校空闲教室实时绿标与跨楼层步行寻路](../../../README.assets/04-map-3d.png)
*三维校园地图：点击任意教学楼即可逐层剖切（1F–6F），绿色房间代表当前空闲自习教室，蓝色代表正在上课。*

---

## 02 · 怎样把课表和地图连起来

一条排课记录里有课程、日期、节次、教师和教室。教室属于某栋楼，楼里有门和楼梯，出入口连接到室外道路。这样一来，「上课地点」和「导航终点」就能指向同一个房间。只拿到教室文字时，课表仍能显示校方原文。路线需要地图中已有的接入点。

我们把校园里的对象归为**空间、时间、事件、主体和信息**。教学楼包含教室，入口连到步道，考试发生在某时某地，学生参加考试，学校通知规定安排，排课表引用教室。每条记录还有自己的适用范围。只改了两周的通知，不能覆盖其他周次。

```mermaid
flowchart TB
    map["校园地图"] --> data["当前校园快照"]
    facts["校历、课程与考试"] --> data
    data --> core["StuDev 业务内核 · Rust"]
    local["设备上的个人文件"] --> core
    core --> web["Web"]
    core --> android["Android"]
    core --> windows["Windows"]
    core --> cmd["命令行与 MCP 的公开查询"]
    ui["Linen UI 与产品设计"] --> web
    ui --> android
    ui --> windows
```

三端各自负责读取本机资料、调用系统功能和呈现页面。[业务内核](https://github.com/NJUPT-CS-StuDev/studev/tree/main/core)统一计算教学周、课次和教室可用时段。命令行也能查询公开课表、考试和教室。浏览器用 WebAssembly，Android 和 Windows 调用本地库。

同一套算法也可能在传参时出错。例如星期日被写成 0，整周最后一天的实验就会消失。[跨端回放](https://github.com/NJUPT-CS-StuDev/studev/tree/main/scripts/parity)用已发布的学校数据核对日期、节次、教室和路线。升级算法前先保留旧结果，出现差异再逐项核对来源。

## 03 · 界面背后的几个选择

### 1. 为什么隐藏实验时，课程颜色不会跟着变

先用整份课表为课程分色，再根据显示选项绘制。每门课用七个二进制位记下在哪些星期几上课。两个集合有交集，就优先让这两门课的颜色容易分辨。实验沿用所关联课程的颜色。临时关掉实验，其他课不需要重新分色。

课程、考试、实验、早锻炼和个人任务各自可以勾选、调序。冲突处保留实际时间，可以把其中一次放到最前面。周三写报告、周五交报告，周三会有一段执行时间，周五另有截止提示。移动执行时间时，截止时间不变。

考试还要回答「这一场轮到我吗」。学校发布的公共安排和本科教务系统的个人考表各有用途。可以在本机导入学校导出的个人课表 PDF 和个人考表 Excel、DBF 或 TXT，先预览变化再保存。原件留在设备上。时间或考场有出入时，请回[本科教务系统](http://jwglxt.njupt.edu.cn/)核对并留意学院通知。

![周次、调休和考务通知按日期汇集的学期视图](../../../README.assets/03-timetable-term.png)
*学期视图把课程、考试、实践周和调休放在同一张日历上。*

### 2. 预烘焙三维建筑缓冲与教学楼逐层剖切

要在浏览器与手机端同时流畅渲染校园 **129 栋三维建筑模型**（目前开放仙林，三牌楼、锁金村资料收集中） 与教学楼室内分层平面，传统的运行时 glTF 解析器会带来巨大的包体积与首屏解析延迟。

StuDev 采用了**编译期几何烘焙 + 统一渲染内核直绘**方案：

- **单一孪生包 `twin.pack`**：构建期把全校建筑、地面与室内编译成一份按楼栋分块的二进制包和一份清单，首屏只取远景粗模，拉近后再按 HTTP Range 取对应楼栋细节；三端共用 Rust 渲染内核 [`twinview`](https://github.com/hicancan/twinview)（wgpu），Web 端优先 WebGPU、不支持时回落 WebGL 2，Android 与 Windows 原生端调用同一内核；
- **游戏级第一人称**：双指拉近到地面即进入 1.6 米视高步行，摇杆或键盘移动，自动识别门、楼梯与电梯，可上下楼层；
- **1F–6F 教学楼剖切与时空咬合**：点击任意教学楼即可切换楼层剖面，实时渲染每间教室的当前占用详情（课程名称、任课教师、上课班级、节次时段）或全天各节次空闲绿标；
- **跨楼层无障碍步行寻路**：由底层 Rust 寻路内核 [`wayfind`](https://github.com/hicancan/wayfind) 驱动，将室外校园路网、教学楼出入口与室内走廊、楼梯、电梯统一建模为三维连通图；内核已支持“无障碍电梯优先”的跨楼层路线，客户端开关随后开放。

### 3. 端侧 Rust + WebAssembly / JNI 毫秒级检索

校园搜索覆盖全校课程、教师、班级、教室、公开通知及 `.docx` / `.xlsx` / `.pdf` 附件正文，以及《南邮生存手册》与历年学业资料。

![端侧全文检索：Rust + WebAssembly 倒排索引毫秒级检索](../../../README.assets/05-search-wasm.png)
*端侧全文检索：基于 Rust 编译的紧凑二进制倒排索引，在本地毫秒级检索课程、教师、教室、通知附件与社团文章。*

依托通用检索内核 [`wasm-search`](https://github.com/hicancan/wasm-search)，所有语料在构建期被编译为内容寻址的紧凑二进制倒排分片。检索过程在浏览器 WebAssembly 或 Android NDK JNI 本地内存中于 **`< 1 ms`** 内完成分词、BM25 相关性打分、多维分面过滤与正文高亮摘要回填。**用户输入的每一个检索词均留在终端本地，无需任何后端搜索服务器。**

### 4. 构建期静态排版管道与 `< 40 KB` 首屏预算

作为学生发展中心的知识门户，[`/study/`](/study/)、[`/develop/`](/develop/)、[`/life/`](/life/)、[`/history/`](/history/)、[`/about/`](/about/) 五大专栏全部采用 Git 驱动的结构化 Markdown 协作流，并在 Astro 7 构建期完成全静态预渲染：

| 构建期管线模块 | 核心工程实现 |
| :--- | :--- |
| **首屏体积硬门禁** | 自动化测试强制校验首页初始 JavaScript 总体积 `< 40 KB`，零外部 CDN 运行时脚本。 |
| **文章与图表、公式** | 文章在编译期由 Rust 文档内核 docstream 排成 HTML：Mermaid 图表与公式直出随文字颜色变化的 SVG，一份图同时适配亮色与暗色；与 AI 回答、知识板块和博客是同一次解析。Shiki 双主题（`github-light` / `github-dark`）零客户端开销代码着色。 |
| **中文字体按页子集化** | `local-fonts.mjs` 扫描全站每个构建页面的真实字符集，将霞鹜文楷动态切分为跨页共享集与单页增量集（`.woff2`）。 |
| **响应式图像与图注契约** | 自动生成多倍率 WebP `srcset`，并由测试门禁强制校验全站所有图片均具备显式宽高比与配对 `<figcaption>`。 |

---

## 04 · 与“创新杯”零碳园区数字孪生底座的双向赋能

StuDev 不仅服务于全校师生的日常教学与生活，同时也是南京邮电大学第二十八届“创新杯”大学生课外学术科技作品竞赛终审决赛重点培育项目 **《碳尽其用——AI驱动的零碳园区碳能管控系统》** 的校园时空数字孪生实证底座。

```math
\text{Campus Digital Twin} = \underbrace{\text{StuDev (师生高频数字校园)}}_{\text{空间底图沉淀 + 全校排课潮汐先验}} \Longleftrightarrow \underbrace{\text{Carbentra (零碳园区碳能管控)}}_{\text{分项碳核算 + 边缘硬件受控减碳编排}}
```

在高校园区中，教学楼与公共场馆的空调、照明及新风占建筑碳排放的绝大部分，而决定每一间教室用能需求的根本变量正是**教学排程与室内人流潮汐**。`StuDev` 与姊妹开源仓库 [**`hicancan/carbentra-campus-platform`**](https://github.com/hicancan/carbentra-campus-platform) 共用同一套**三校区 129 栋建筑三维空间包与全学期排课时间线**：

- **`StuDev` 向零碳管控输送高精时空先验**：全校 564 个教室区域的课表排程、考试占用与空闲窗口，直接作为 `carbentra-campus-platform` 的房间级负荷预测先验与安全排程约束；
- **想要深入了解支撑这两大平台的底层 Rust 内核、QGIS/Blender 三维测绘与 AIoT 硬件开源矩阵**，请继续阅读本专栏第二篇长文：[《从三维空间测绘到端侧 Rust 内核：南邮开源数字校园与零碳孪生基建矩阵》](/develop/campus-open-source-matrix/)。

---

## 05 · 在本机运行

准备 Node.js、Rust 和 WebAssembly 编译目标。以下命令使用当前发布的校园数据，数据与网站独立更新。

```sh
git clone https://github.com/NJUPT-CS-StuDev/studev.git
cd studev
rustup target add wasm32-unknown-unknown
npm ci
npm run data:pull
npm run dev -- --background
```

在浏览器打开开发命令列出的地址。修改教学规则时，先对照具体课程和日期，再运行相关测试。

```sh
cargo test --locked --manifest-path core/Cargo.toml
npm run typecheck
npm run test:campus
npm run test:platform
npm run build
npm run test:site
```

想把这套做法用在其他学校，可以先验证一个真实教学周，包括一次调课、一次不同班级共用的考试和一间教室。从[项目说明](https://github.com/NJUPT-CS-StuDev/studev)了解各端的构建条件、文件格式和数据来源。
