# 校园数据发布

Web、Android、Windows 和 CLI 共用 [当前快照](https://data.studev.cn/campus-release-v5.json)。
[在线入口](https://data.studev.cn/campus-pointer-v5.json) 只省略资源清单和字节数。
应用站点的 `app-release.json` 给出同一个快照地址和应用版本。

## 从学校发布到客户端

1. 地图、校园事实和知识库分别发布。上游通过 `upstream-release` 触发
   `main` 的 **Publish campus data**，手动运行也走同一条队列。
2. `npm run data:inputs` 固定三份输入的版本，核对线上两个入口，选择可复用的地图、
   知识库与搜索缓存。`npm run digest` 根据输入生成新快照。
3. 先运行 `npm run core` 构建当前业务内核。`npm run test:data` 用上游原始数据验证分片和课程、考试、教室关联。
   `npm run test:campus` 检查客户端规则、资源路径、地图格式和发布行为。
4. `npm run data:publish` 只把清单内的资源和两个入口放入新的临时目录，
   检查当前提交仍是主线最新提交，向既有的 `studev-data` 项目部署一次完整目录。
   发布后回读两个入口、资源清单、地图、搜索、知识库和场景包的字节范围。
   边缘节点生效期间只重试读取。部署状态不明时先检查生产地址和控制台。
5. 三端构建执行 `npm run data:pull`，使用已发布的快照。日常数据更新与应用发版独立。
   老客户端遇到无法读取的格式会保留本机数据，须更新应用才能继续获得新安排。

校历的每个学期都保留自己的教学周、课程、实验和考试。`calendar.json` 的 `terms[].schedule` 指向该学期的资料。默认学期由南京当天的日期决定，寒暑假仍归上一学期。提前发布的下学期课表不改变当前课表。搜索结果带学期和日期，缺少实验或考试数据时不借用其他学期的安排。

学校官网由 [njupt-data](https://github.com/hicancan/njupt-data) 独立巡检。北京时间每天 08:55 到 21:55，每小时检查通知、链接和附件内容。常规检查一致时结束，变化时请求独立的考试更新。遇到需要深入重验的公告也交给上游处理。06:47 的全量刷新独立运行，覆盖其他来源和夜间变化。只有正式上游版本进入本仓的数据发布流程。

## 本地验证

在项目根目录安装依赖后执行 `npm run data:pull`。将
`STUDEV_V5_CAMPUS_ENTRY` 设置为待核对的完整快照 URL，执行
`npm run data:publish -- --verify-only`，将线上结果与本机文件逐项核对。

`npm run data:publish -- --prepare-only` 输出本地 `site` 目录和大小记录。
在另一份已安装依赖的工作目录执行 `node scripts/data/local-v5.mjs <site目录>`
即可通过临时回环服务安装这份完整快照。该命令先核对路网、三维场景和清单文件，
再交给与正式构建相同的安装器。测试完成后回环端口自动关闭。
