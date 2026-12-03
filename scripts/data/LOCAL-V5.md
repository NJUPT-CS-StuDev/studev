# 本地加载完整 v5 数据（不部署）

在 StuDev 仓库根目录执行这一条命令（先按该提交的锁文件安装依赖，并使用已验证的本地 Twinview 包；已从干净的 `twin-map@016cf8b` 复测）：

```powershell
node "D:\Temp\claude-wsl\twin\data\local-v5.mjs" "D:\Temp\claude-wsl\twin\data\local-v5-stage-complete\additive"
```

最后一个参数是已准备好的完整 v5 数据目录，内含 `campus-release-v5.json` 和清单列出的全部文件；从本分支使用时也可把脚本路径改为 `scripts/data/local-v5.mjs`。如换一批数据，只替换最后一个参数，仍指向 `npm run data:publish -- --prepare-only` 生成的 `additive` 目录。

命令先校验 Graph/2 和 Twinview，再通过临时回环端口写入正常生成的 `src/data/campus-release.json`、`public/{data,space,knowledge,search,texts}` 下的 v5 资源；结束即关闭端口。不访问正式 v5 地址，不上传、不部署，不改动跟踪的源码。缺少任何清单文件便不会启用这个快照。

## 此目录的验证结果

- 快照：`v5-r20261202225623660-authentic-h3`。清单 SHA-256：`a5ac21bebd269cc6afec6713604a331481df194d18aeffc1ef3b0cf80cfcd7ab`。指针 SHA-256：`19397ac3c0321599659ced3d1cdd10e5ee4c82f7bb6dfcd9975aa54a46f91a11`。
- 共 6,246 项：5 个已核验的 H3 地图文件及 6,241 个来自正式发布的非地图资源。包含 56 门课程、4,017 篇知识文档、256 个正文分片，以及 10 个主搜索包和 2 个课程搜索包。保留正式发布的内容、索引包和正文原始字节；只改了主搜索清单中指向稳定包的 v5 相对路径，没有重编原始学业数据。
- 在 Windows 上从无校园数据的干净 `5fb4eacd7c1e09d77b8bb764f574f584e87efc6b` 检出开始，安装全部 6,246 项后，`npx.cmd --no-install vitest run src` 全量 **32/32 文件、182/182 测试通过**，Git 无跟踪文件变更。原 959 项测试目录仅保留作诊断，不用于开发。

| 原先失败的检查 | 小测试目录缺什么；完整目录如何补齐 |
| --- | --- |
| 知识课程目录 | 原测试替代索引没有课程记录；完整目录包含正式的 `knowledge-catalog.json` 和 56 门课程。 |
| 军事理论段落锚点 | 缺失真实军事理论题集 Markdown 及索引；完整目录保留原文和发布锚点。 |
| TCP 真题检索 | 测试搜索包没编入正式 TCP 真题段落；完整目录保留真实主/稳定搜索包。 |
| 社区来源检索 | 测试包没有 `njupt-general-free-exams` / `njupt-survival-guide` 源文档；完整包包含这两个来源。 |
| TCP 知识工具正文 | 缺失课程、主题、引用的原始正文分片（包括 `3a.json`）；完整目录按发布的精确 ID 提供这些文本。 |
| 知识材料按 ID 分页 | 测试索引没有正式首条主题/材料及其正文；完整目录含对应 `7f.json` 和 `22.json` 条目。 |

同样六项失败在无代码改动的原分支用旧 959 项输入也能复现；更换完整的已发布资料后全部通过。问题是原诊断输入不完整，不是 Graph/2、Twinview 或发布器丢掉正式数据。

## 当前分支复测：Windows `twin-map@016cf8b`

- 精确提交 `016cf8b8165b2c8c311cd797c813ce141fe3eebe`，独立检出，测试后 Git 跟踪文件无改动。先按原锁文件 `npm.cmd ci`，安装官方 Wayfind 0.4.1；其 WASM SHA-256 为 `7ce90f74384601faa9fc795f259f06726821d6bea793055b9744f743c0804222`。本地 Twinview 使用 `a5cc474` 对应的 `D:\Temp\claude-wsl\twin\release\twinview-0.1.0.tgz`，SHA-256 `54f8f4121782d7d2da34c07b7f15cd1d0b37208a032902e1968eb336cc5f33f3`；仅解包到此检出的 `node_modules/twinview`，不改依赖锁文件。
- 使用上面的同一份 `additive`，无预缓存下载全部 6,246 项。逐项对比验证安装后仍为原始字节，共 482,536,205 B；清单 SHA-256 仍为 `a5ac21bebd269cc6afec6713604a331481df194d18aeffc1ef3b0cf80cfcd7ab`。覆盖 1,955 个学业数据文件、4,018 个知识文件（含目录）、12 个搜索文件、256 个正文分片及 5 个地图文件。
- 原样运行 `npx.cmd --no-install vitest run src`：**32/32 个文件、182/182 项通过**；上表六项均在逐测试 JSON 中单独确认，无新增失败。场景为已验证的 H3、路线数据为 `d6012e9a` 的 Graph/2。这项知识与搜索复测无需替换成尚待核验的 `7be80c4`；结果不代表图线路段的实体步行验收，也没有发布任何数据。
- 证据：`D:\Temp\claude-wsl\twin\data\windows-v5-proof-016cf8b\` 下的 `setup-receipt.json`、`installed-byte-audit.json`、`vitest-src.log`、`vitest-cases.json`。
