# M2 切换窗口：公告不等于装好

只读核对 StuDev `92f932a`，不改发布脚本、产品版本、网页或 `c8df02d`。以下是现有机制和待验顺序，不是发布授权。

## 现有安装在哪里看到更新

| 安装 | 触发与实际动作 | 不能据此判定 |
| --- | --- | --- |
| Android | [AcademicRepository](../../../android/app/src/main/java/top/hicancan/studev/data/AcademicRepository.kt) 读首方 `/app-release.json`，请求失败回读上次清单；[CampusModel](../../../android/app/src/main/java/top/hicancan/studev/app/CampusModel.kt) 比较 versionCode。数据未判不可读时，新版本自动弹窗至多显示一次；课表仍可显示版本提示，「检查更新」可手动复查。用户经浏览器下载并安装。 | APK 上传不等于被公告，已提示过不保证再弹，离线清单也可能还是旧版。切世界不触发强制更新；强制条件是数据不可读且有更高 App 版本。 |
| Windows 安装版 | [Updates](../../../windows/StuDev/Me/Updates.cs) 用 Velopack 读 Windows feed，启动时及驻留每六小时检查，也可手动查。新版下载完成才进入等待重启，重启后才是新壳。 | 网页或下载页换了不表示 feed 已换，更不表示进程已重启。切世界和 [Campus](../../../windows/StuDev/World/Campus.cs) 的数据不兼容提示是两回事。 |
| Windows 便携版 | [UpdateSheet](../../../windows/StuDev/Me/UpdateSheet.cs) 识别未安装版，手动检查提供下载页入口，无 Velopack 自动更新。 | 仅发布 feed 不覆盖便携版；还要用新 ZIP 真正替换并启动。 |

2026-12-13 11:02（中国时间）从云端匿名 GET：[/app-release.json](https://studev.cn/app-release.json) HTTP 200，Android 5.1.6/115；[下载页](https://studev.cn/download/) HTTP 200，链到 5.1.6 APK 与 Windows ZIP；[Windows feed](https://dl.hicancan.top/windows/releases.win.json) HTTP 200，5.1.6 full.nupkg。只核元数据和链接，没有下载、验证签名或启动包。

## 脚本实际顺序和要防的缺口

[release.ps1](../../../scripts/release/release.ps1) 先上传并验证版本化下载物，再公开 GitHub Release（触发网页部署）；等线上 Android 版本及校园数据可读才发 Windows feed。现有 `Wait-PublishedApp` **不**核 `/world/` 的渲染器、首场景、Windows feed 或用户进程版本。公开 Release 已可下载；不要把它当私下备料。不能把现有流程描述成三端原子切换或 Windows 先通知。

若新网页已经生效、Windows feed 还旧，旧壳仍按 Luanti 能力探针进同一个 URL；若新区撤去旧隔离头，旧探针可直接拒绝，即使通过了也不是新壳，原生地图不会跟着变。反过来，新壳若提前公开又收到旧 HTML，新的就绪合同也可能不成立。两种错配都应在对应受控构建上实测，不靠旧引擎兼容或故意让课表数据不可读。

## 切换顺序与回执

1. **备料，不公告。** hicancan 锁定网页/场景和两端构建提交；离线备齐签名产物，核 APK 版本码和签名、Windows 安装更新包与便携包版本及哈希，并用同锁定网页完成本机联验。另验旧壳从普通 App 页面进入更新或下载路径，即使世界打不开也能离开。不得把 Debug 验收当正式产物。
2. **先演练两个错配，再定窗口。** 记下旧壳→新页及新壳→旧页在两端到底显示什么、能否退出、能否到达更新入口。若旧壳无可达恢复路径、新壳可被提前安装后卡住，或 Windows 只能在换页后才见新 feed，先向 hicancan 明示非原子窗口；由其决定是否调整发布编排或接受有明确恢复路径的短窗，不隐含授权修改脚本。
3. **公告与切页同窗核实。** P17 记线上 `/world/` 新渲染器标记、场景锁和有效首场景；hicancan 分别记 Android 公告及下载、Windows feed 与便携下载读回的时刻和版本。任何端点滞后单独留记录。若仍用现有编排，从页面变更到 Windows feed 核实前的间隔必须显式记为待恢复，不报「三端已可用」。
4. **验证用户实际装上。** 旧 Android 从已提醒及未提醒两态走手动入口，原位安装后重开；旧 Windows 安装版分别核更新前、等待重启、重启后；便携版重新取 ZIP 并启动。记录本机实际版本、线上网页/场景锁、首个有效场景、地图意图、返回和账号/课表保留。只有安装且加载成功才记该端通过。
5. **离线分开。** 无网络、未经预存时不能承诺取得公告/安装包或加载新世界。Android 可能显示缓存公告；Windows 已下载的待重启更新与尚未下载是不同状态。分别核退出与联网后 Retry；已预存的旧地图浏览器基线见 [离线对照](map-intents.md)，不拿它代签新世界、真壳或离线搜索/占用。记录缓存来自哪一版，不清除全部账户数据。

最小证据：日期、安装类型和实际进程版本、网页/场景锁、三个公告端点、安装前后状态和离线/联网恢复。签名、原生联验及正式发布仍由 hicancan 决定。

## 给 P17：`95afb4c` 同页用例回执

在冻结数据上复跑候选的 `overview-intents/check.mjs`，11 组通过，JSON 与已提交回执逐字一致；这仅证明约定输入与已发布目录匹配。教3-201 的真实二层优先于误传的一层；`t=09:42` 是上海查询时刻，不是太阳时钟。95afb4c 未覆盖含重复键、place/nav 冲突时的原生分发，也未覆盖已预存后首次离线打开。保留这些待新页跑实入口的用例，不用旧渲染器或 oracle 签通过。
