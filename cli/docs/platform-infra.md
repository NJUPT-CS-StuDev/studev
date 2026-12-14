# 平台基础设施：公开控制面与权限

核对日期：2026-12-11。范围：EdgeOne Makers 工作空间 `hicancan` / 项目 `studev`（用户给定）、Cloudflare、DNSPod。以下是**官方接口文档核对**，不是该账户的开通、授权或线上实测。未读取生产数据、未调用账户接口、未创建凭据。只读状态也不应泄露变量值、上传凭据或密钥。

## 哪些操作有公开接口

| 供应商／能力 | 已核实的入口 | 边界与实现建议 |
| --- | --- | --- |
| Makers：部署 | [官方 CLI](https://pages.edgeone.ai/document/edgeone-cli) 可部署；[Makers 公共 API 目录](https://pages.edgeone.ai/document/api-86313) 包括 `DescribeCosTempToken`、`CreateDeployment`、`DescribeDeployments`、`DescribeDeploymentLog`、撤销与回退。 | 单二进制可实现签名 HTTPS，不必嵌入 Node。国际站示例主机为 `makers.intl.tencentcloudapi.com`、版本 `2026-11-13`；先确认工作空间所在站点，不跨区域猜地址。预览/生产必须显式选择，不自动发布。 |
| Makers：项目环境变量 | [项目环境 SDK](https://pages.edgeone.ai/document/environment-variable) 和 [官方 CLI](https://pages.edgeone.ai/document/edgeone-cli) 可列、设、删；公共动作 `DescribeProjectEnvs`、`ModifyProjectEnvs`、`DeleteProjectEnvs`。 | CLI/构建指南与 SDK 页面关于环境隔离的说明并不完全一致。输入必须显式带环境；后端无法证明目标只影响预览时拒绝写入。默认列名称而非值，不写日志。[构建环境](https://pages.edgeone.ai/document/build-guide) |
| Makers：域名与权属 | [域名接入与校验流程](https://edgeone.ai/document/226351994856046592)、[API 目录](https://pages.edgeone.ai/document/api-86313)：`CreateZoneCustomDomain`、`DescribeZoneCustomDomains`、`VerifyOwnership`、`CheckCnameStatus` 等。 | 先建绑定、按返回的 challenge 验证权属，取得**非空 CNAME** 再向权威 DNS 添加记录；轮询到生效才处理证书。域名绑定不是 DNS 托管。 |
| Makers：免费证书 | [域名 SDK](https://edgeone.ai/document/226351994856046592) 和 [证书设置](https://pages.edgeone.ai/document/configuring-an-https-certificate)：申请 `ApplyFreeCertificate`，轮询 `CheckFreeCertificateVerification`，部署 `ModifyHostsCertificate`，查询 `DescribeHostCertificates`。 | [SDK 鉴权矩阵](https://pages.edgeone.ai/document/sdk-overview)：项目和基本域名操作支持工作空间令牌；高级权属/CNAME/证书动作要求腾讯云 API 密钥和对应 CAM 权限。申请成功不等于证书已部署；自定义域没有绑定就不能声称已有 HTTPS。 |
| Makers：强制 HTTPS | [域名详情](https://pages.edgeone.ai/document/api-86320) 可读 `ForceRedirect`；[Makers HTTPS 配置](https://pages.edgeone.ai/document/configuring-an-https-certificate) 记载控制台设置重定向及 HSTS。 | 目前仅核到 **Makers 控制台写入**，未核到适用于免费项目的公开 Makers 写接口；不是证明世界上不存在 API。通用 EdgeOne 有 [ModifyL7AccSetting](https://cloud.tencent.com/document/product/1552/80721)，不能由此推出可写 Makers 项目。HSTS 不代替重定向。 |
| 腾讯 DNSPod：权威 DNS | [DNSPod API](https://cloud.tencent.com/document/api/1427/56194)：`DescribeRecordList`、`CreateRecord`、`ModifyRecord`、`DeleteRecord`，支持 TXT/CNAME 等。 | 仅写实际托管域，按域授权；先比对记录 ID、类型、值、TTL 和冲突，再显式提交。DNSPod 不负责设置 Makers 站点的重定向。 |
| Cloudflare Pages：部署、变量与域名 | [Deployments.create](https://developers.cloudflare.com/api/pages/deployments/methods/create/)、[Projects.edit](https://developers.cloudflare.com/api/pages/methods/edit/)、[Domains.create](https://developers.cloudflare.com/api/pages/domains/methods/create/)。 | Pages 项目有生产/预览各自的 deployment configs，变量区分普通值与 secret；绑定域名后仍要完成对应 DNS/校验。Pages 写权限不等于 DNS 写权限。 |
| Cloudflare：权威 DNS、边缘证书、HTTPS | [DNS records](https://developers.cloudflare.com/api/dns/records/methods/create/)、[Universal SSL](https://developers.cloudflare.com/api/ssl/universal/settings/methods/edit/)、[Always Use HTTPS](https://developers.cloudflare.com/ssl/edge-certificates/additional-options/always-use-https/)。 | 免费边缘证书与切换目标站点的 `always_use_https` 有公开 API；针对符合条件的 Cloudflare 代理流量，不会改变源站 TLS 配置，也不会替外部 DNS-only 站点重定向。特定账区的资格、签发状态、高级证书不据此推断。 |
| Cloudflare R2：附件与密文归档 | [S3 兼容操作及差异](https://developers.cloudflare.com/r2/api/s3/api/)、[R2 桶级令牌](https://developers.cloudflare.com/r2/api/tokens/)。 | 用 HTTPS 签名访问对象，不发 Cloudflare 账户管理令牌。大附件分段流式传输；multipart ETag 不是整文件 SHA-256。校验字节数与内容摘要，重新校验成功后方可执行用户配置的保留策略。 |

[免费版说明](https://pages.edgeone.ai/document/billing-free-plan) 和 [规格与配额](https://pages.edgeone.ai/document/limits-and-quotas) 说明套餐与运行约束，不能代替工作空间实际权限检查。区分 Makers API、站点级 EdgeOne API、权威 DNS 三种控制面；CLI 遇到未核实的能力应报“不支持／需要控制台”，不回退到模拟点击、私有接口或更大权限。合同要求**单个导出响应不超过 6 MB、单次运行不超过 120 秒**；不要把文档中的请求体限制当作响应分页的证明，应按序列化字节和时间做本地边界测试。记录分页与附件流分开。

## 每日备份最小授权（名称建议，尚未配置）

| 配置 | 类型与用途 |
| --- | --- |
| `STUDEV_STATE_EXPORT_TOKEN` | 机器应用凭据，仅 `state:export`；服务端逐页校验。无恢复、迁移、成员数据写入、域名、DNS、部署或环境变量权限。 |
| `STUDEV_R2_ACCESS_KEY_ID`、`STUDEV_R2_SECRET_ACCESS_KEY` | R2 对象凭据，只能访问快照专用桶。列/读/写用于存档及校验；删除仅用于保留策略。若镜像另设桶，单设镜像桶凭据，切勿用账号级管理密钥。 |
| 附件来源只读凭据（仅在需要时） | 优先用应用服务签出的短期、逐对象只读 URL。现有来源不能签发时才配置只读凭据，例如 `STUDEV_SOURCE_S3_ACCESS_KEY_ID` / `STUDEV_SOURCE_S3_SECRET_ACCESS_KEY`；无源端增删改、无切主能力。不把长期签名 URL 写入日志。 |
| age 收件人公钥、R2 endpoint、桶名、保留数 | 普通配置，不属于秘密。解密身份只留站长本地；CI 不保管 age 私钥。定时作业先完成副本校验再裁剪；不调用 restore/move。 |

站长或有明确基础设施授权的独立 CI 才能用对应云凭据；定时快照 CI **没有**部署、改 DNS/证书或迁移主存储的凭据。组织管理员、成员的应用授权不能兑换成云授权。机器恢复须另行取得站长授权和本地解密能力。以上只提议如何配置，不创建 secret、不触碰线上。

### 每日作业启用门禁

- 平台 Node 函数配置机器令牌的 SHA-256 摘要 `PLATFORM_STATE_EXPORT_TOKEN_SHA256`；GitHub 环境只持有原始 `STUDEV_STATE_EXPORT_TOKEN`。该凭据只授予 `state:export`，不使用站长身份或 EdgeOne 控制面令牌。
- 快照桶使用 `STUDEV_R2_ACCESS_KEY_ID`、`STUDEV_R2_SECRET_ACCESS_KEY`；镜像另用目标桶的 `STUDEV_MIRROR_R2_ACCESS_KEY_ID`、`STUDEV_MIRROR_R2_SECRET_ACCESS_KEY`，以及来源桶只读 `STUDEV_SOURCE_S3_ACCESS_KEY_ID`、`STUDEV_SOURCE_S3_SECRET_ACCESS_KEY`。快照保留策略只删除快照对象；镜像不删除源端或目标附件。
- 平台 URL、age 公钥、保留数、对象存储端点/桶/区域用 Actions 变量。保护默认 `main` 并限制 `platform-state` 环境；预发布还原及镜像验收后才设 `STUDEV_STATE_JOBS_ENABLED=true`。不要向 Actions 提供 age 私钥。

两步读取是独立的滚动扫描。并发替换或删除附件时，某份记录快照里引用的旧文件未必还在镜像里；快照与镜像两步成功并不等于该快照的附件完整。需要全量可恢复的归档时，应冻结相关写入并核验指定快照的引用对象清单。
