# studev-ops

运维人员和受信作业按需从源码构建。官网、客户端包、MCP 工具列表均不分发此程序。平台账号、职务和两步验证只用于应用业务，不能代替这里的服务凭据。每项作业只注入下表需要的权限。凭据、解密身份、生产参数、备份和恢复结果均留在受控环境。

```sh
cargo build --locked --release --manifest-path ops/Cargo.toml
cargo test --locked --manifest-path ops/Cargo.toml
node --test ops/tools/recovered-store.test.mjs
```

## 作业与权限

| studev-ops 子命令 | 执行所需权限 | 结果 |
| --- | --- | --- |
| `snapshot` | 状态导出、age 收件人公钥、专用快照桶列读写及保留期删除 | 加密并校验后发布清单，随后裁剪过期快照 |
| `snapshot list`、`snapshot verify --id ID` | 快照桶列读 | 查看完整快照，核对密文长度与摘要 |
| `restore --id ID --check` | 备份读取、独立恢复环境的 age 解密身份 | 逐条解密校验，账号服务停机也可执行 |
| `restore --id ID --into-new ABSOLUTE_FILE` | 同上，另有本地目标目录写权限 | 创建新的机密开发用 Blob 文件，不覆盖现有文件 |
| `mirror` | 附件清单、源桶只读、独立镜像桶列读写 | 补缺并校验，保留来源和目标现有内容 |
| `move --from ID --to ID` | 附件清单、源和目标读取 | 核查迁移范围并返回计划摘要 |
| 上一条加 `--confirm DIGEST` | 另须目标写权限和 `STUDEV_MOVE_PREPARE=FROM:TO` | 复查计划、复制缺项、重新枚举和校验，输出配置修改建议 |

`--confirm` 校验的是本次计划，授权由服务端和存储提供方判断。切换生产主存储是独立发布动作。迁移前暂停写入，准备回滚，待最终校验通过再改 `product.json` 的 `storage.store`。遇到目标已有不同内容、无法校验的分片 ETag 或清单变化会停止。

## 配置

- 状态导出和附件清单使用 `STUDEV_PLATFORM_URL` 与机器凭据 `STUDEV_STATE_EXPORT_TOKEN`。后者只有 [两个分页读取接口](docs/platform-state-export.md) 的权限，不能写入平台或操作云资源。获取新清单依赖导出服务可用。列举、验证和恢复已有快照无需这两个参数。
- 快照使用 `STUDEV_AGE_RECIPIENT` 和 `STUDEV_SNAPSHOT_KEEP`（默认 30，范围 1–3650）。快照、镜像分别使用不同的 `STUDEV_R2_ENDPOINT`、`STUDEV_R2_BUCKET`、`STUDEV_R2_ACCESS_KEY_ID`、`STUDEV_R2_SECRET_ACCESS_KEY`。每个环境独占快照桶，串行运行，保留策略管理 `snapshots/v1/`。
- 镜像使用 `STUDEV_SOURCE_S3_{ENDPOINT,BUCKET,REGION,ACCESS_KEY_ID,SECRET_ACCESS_KEY}` 读取当前附件源。迁移按 `product.json` 的存储 ID 读取双方的 `STORAGE_<大写ID>_ACCESS_KEY_ID` 和 `STORAGE_<大写ID>_SECRET_ACCESS_KEY`。
- 恢复只在受信环境中指定 `STUDEV_AGE_IDENTITY_FILE`，使用备份专用 X25519 身份文件的绝对路径。日常备份作业不需要解密身份。恢复文件用 [recoveredStore](tools/recovered-store.mjs) 接入隔离的开发环境。仅本地演练时，可用已存在的绝对目录 `STUDEV_DEV_BACKUP_DIR` 代替 R2，不能同时指定 R2 端点。
- [备份作业](../.github/workflows/platform-state.yml) 在受保护的主分支和指定环境内运行，源码构建步骤没有备份权限。部署、云配置和 DNS 使用单独的供应商授权，见[基础设施](docs/platform-infra.md)。

快照逐页读取，每条记录校验后立即加密。上传后回读密文，最后创建清单。失败的扫描不会发布清单或裁剪历史，可能留下孤立密文。摘要能发现损坏，无法证明拥有备份写权限的主体没有伪造内容。滚动扫描不保证同一时刻的一致性，附件和平台记录分别备份，个人日程不在导出范围内。恢复演练只生成本地结果，不包含生产回灌或自动切主。
