# M2 校园数据：先解耦新壳，不先改旧端公共发布

基线 StuDev `92f932a`。以下是数据消费者和验证清单，不是发布、数据改版或新增兼容渲染器的授权。

| 环节 | Android | Windows | 去掉原生渲染后仍须保留 |
| --- | --- | --- | --- |
| 发现和启动 | `AcademicRepository.open` 先尝试本机 active 清单，否则读 APK 内置 `data/release.json`；`discover` 从数据站 `/campus-release-v5.json` 读 v5。当前 `DataRelease` 强制有 twin 字段，`supportsNativeV5` 同时要求搜索、路网、Twinview。 | `Repository.Open` 优先用有效 active 清单及本地启动事实，或匹配的 `campus.zip`，再尝试线上发现。当前 `Readable` 还查 `TwinAssets.DescribedBy`，缺少 Twinview 元数据可让更新变成「当前版本不支持」。 | 校验版本化基址、教学期、搜索原生内核格式、路网格式和本地完整性；App 版本公告另走 `/app-release.json`。无网、缺文件、真的不兼容要分别处理。 |
| 切 active 之前 | `activate` 实读搜索 manifest、Twinview 包及 Wayfind，可读才继续；并检查学期、节次、班级、房间、考试和实验索引、课程计划、教学班，以及针对已选班级的应有切片。当前旧包下载或校验失败能阻住整次数据启用。 | `Campus.Fetch` 实读 term、periods、classes、calendar 和已选班级的 PersonalLine，成功才写 active；`MapScreen.Load` 才下载并验证 Twinview，地图与搜索的实际读取并非都在切 active 前。 | Android 只移除旧绘制包预检，不能删其它现行检查；Windows 不把「激活课表成功」冒签整套地图/搜索，须另验实际读取。失败保留上一可用版本，避免新旧组件跨版本混配。 |
| 安装包预存 | Gradle `CampusDataTask` 检查五件地图文件和 Twinview SHA/大小；常规裁剪保留内置课表/房间索引、课程与知识数据、搜索清单和首包（可选底座/小增量），包含指定班级切片，不保证每班每条数据首次离线可用。 | `windows/campus.ps1` 从锁定 v5 快照生成 `campus.zip`，放课程/考试/实验的相应班级切片、基础事实、五件地图文件和搜索首包（同样有可选底座/小增量）；它从内置清单去掉完整 `core/all`，不等于公开清单。 | 保留实体、楼层模型、路网、小时/校历、房间索引、班级课表与索引、搜索清单和可证明的预存块。房间日片及大型搜索块是按需，断线时不能把「未知」显示为「空闲」或「没结果」。APK/ZIP 预存和网页 Worker 预存应各自验收，不能互相代签。 |

## 仍由旧 v5 客户端和旧网页消费的发布物

- 公共 `/campus-release-v5.json`、`/campus-pointer-v5.json` 的 v5 结构及各版本资源仍服务现有消费者。旧网页 `/map/` 的 Twinview 页面直接读 `<map_base>/仙林/twin/{manifest.json,twin.pack}`，现有 Worker 和数据发布/拉取工具也把这两件作为必需地图文件。原生新包不再携带它们，不意味着可以同一提交就从公共 v5 指针、清单或存储删除。
- [冻结回执](campus-data-receipt.json)锁 `v5-r20261210230631643`、`map-v1.1.2`：10 个 core / 6,363 个 all，旧 manifest 252,125 B、旧 pack 5,825,891 B，与清单 SHA 和大小一致。只对内存副本做两个反例：删 twin 元数据时旧网页 `validV5Release` 拒收；仅从 core/all 摘掉两件时元数据虽过，`v5ResourcePaths` 仍拒收。没有运行原生、动发布站或确认线上当前数据指针。
- 公共资源保留期限和旧公共客户端停止支持，由 hicancan 在切换窗口决定；这不要求新壳保留 Twinview 或第二套渲染。新壳实现时先分离自身对旧字段与渲染包的依赖，同时仍能读取既有 v5 的课表、搜索、路网与楼层；未证明各公共消费者退场，不改公共契约。旧 Luanti 的 `/world/assets/`、旧 Twinview 数据的 `/space/v5-…/仙林/twin/` 与 Three 场景资产是不同路径。

## 正式候选最小对照

1. 新壳在同一锁定快照中仅不携带或不下载旧 Twinview 两件，仍可启动、升级缓存、看课表、搜已预存的地点、规划已知线路、打开对应楼层；记录 APK/ZIP 文件清单以及是否实际发出旧包请求。
2. 分开注入损坏路网/异常搜索格式和缺失当日日片/未预存搜索块。前者正常拒绝或回退；后者只降级对应功能。另验断网升级的 active 回退，不清账号资料。
3. 旧壳以同一个仍受支持的 v5 发布核本地预存、网络拉取和地图加载。缺旧渲染包的反例只在受控夹具跑，不通过删正式公共对象检测。

冻结快照的 `release.test.ts`、`twin.test.ts`、`pull.test.ts` 用现有 Vitest 串行跑过，共 25 项。该结果只覆盖网页/构建消费契约，不替代上面的两端联验。
