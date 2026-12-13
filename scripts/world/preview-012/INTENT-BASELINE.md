# 同页深链现状：公开 v0.1.2 的运行时基线

StuDev `91e17b7` 的生产静态构建，清单 SHA-256
`807468144ec19528cd84148bbbcdfb7eab8ee2e61a76b98f5247336cc3cca079`。
对照 [native 七组验收](https://github.com/NJUPT-CS-StuDev/studev/blob/8e48daf/scripts/world/native-m2-cutover/map-intent-transitions.json)。
云端 Chromium + SwiftShader / WebGL2；回环服务。用真实浏览器历史制造同页
`popstate`，**没有**模拟原生接收端、路由响应或导航会话。

| 项目 | 已观察 | 未通过或未覆盖 |
| --- | --- | --- |
| 教3-201、二层、09:42 冷开 | 仍在 W1；没有楼层、房间或查询时刻 UI | M2 合同未实现，不能签教学楼落位或时刻消费 |
| 先骑行预览，再普通查看南门 | 同一 document，没有路线请求或面板 | 未实际清掉旧路线、楼层或活动 |
| 有楼层后收到导航通知 | 只将其 URL 写进同页历史；没有换楼层或开路线 | 原生通知未触发，不签清理状态 |
| 显式坏起点 | 没有请求路线，也没有展示无效起点错误 | 无法签错误反馈或不触发定位的产品合同 |
| 迟到 | 扣住真正的 manifest，首帧前换 URL；放行仍从 W1 启动 | 没有 route／RoomDay 请求可扣，不签业务晚回 |
| 重复链接后再走 | 同一 URL 两次均产生浏览器事件；俯瞰切回步行，眼点约差 0.10 mm；可信 W 移动 0.39 m，没有新 document | 没有业务面板或目的地，不签重复激活重开 |
| 活动导航 | 当前没有活动导航 UI 或会话 | 未测，不能把不替换当通过 |

同页七次历史事件全程只有一个 document，旧世界/iframe 请求为零，无 page error。
两个真正的冷开各会触发站点级 `campus-pointer-v5.json`，测试拦住了这两个
外部请求；同页切换没有重请求。不能据此说正式 M2 在离线或数据层可用时会怎样。

复跑：用锁定的 v0.1.2 归档先运行 `scripts/world/prepare-next.py`，按现有站点
构建流程生成 `dist/`；再用云端 Chromium：

```sh
CHROME_BIN=/path/to/chrome WORLD_NEXT_EVIDENCE=/path/to/output \
  node scripts/smoke/world-next-intent-baseline.mjs
```

旁边的 JSON 是实跑回执；截图由复跑生成。看图确认仍是有廊柱斜影的 W1
书店外场，不是教3；仅为同页产品差距证据，不作原生验收或上线签字。
