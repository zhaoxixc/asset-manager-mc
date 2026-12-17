# 企业设备资产管理系统

> 当前版本：**v6.09** · GitHub 分支：`6.09_ai` · 容器镜像：`asset-manager:6.09_ai`

基于 React、Express 和 SQLite 的企业设备管理系统，支持资产登记、使用人关联、二维码、转交审批、盘点、邮件通知和 LDAP 域账号登录。

## 功能

| 模块 | 支持的操作 |
| --- | --- |
| 资产列表 | 搜索、筛选、表头排序、自定义列、Excel／CSV 导入导出；点击资产编号打开详情。默认「详细位置」紧跟「位置」，内容区约为 10 个汉字宽，可拖动表头右边缘调宽；横向滚动时，右侧「操作」列固定不动。普通用户不能查看资产备注。 |
| 资产位置 | 在「资产位置 → 详细位置」管理预设。新增或编辑资产时可选预设，也可直接填写房间、工位或机柜等位置。资产列表可按详细位置筛选，可在列设置中显示或隐藏。升级时已有的非空详细位置会加入预设；删除预设会保留资产上已填写的值。 |
| 编号与使用人 | 按部门自动生成编号；超级管理员可直接更正已录入的资产编号和使用人。选择登录账号可明确绑定；手输姓名时，只有唯一匹配到已启用账号才自动绑定，也可选「仅登记姓名，不绑定账号」。 |
| 二维码 | 单张下载 PNG 或打印；批量 A4 纵向打印可选每行 3 张或 4 张，长编号自动换行。扫码页适配手机。 |
| 资产转交 | 普通用户可申请转交自己名下已关联账号的资产，由超级管理员审批；超级管理员也可直接转交。审批与记录支持搜索、表头排序、每页条数和页码跳转。超级管理员可删除记录；删除待审批申请会取消申请并通知申请人，删除已完成记录不改变资产归属。 |
| 站内消息 | 默认显示全部，可切换已读／未读，支持单条查看、全部标为已读、表头排序和分页跳转。超级管理员可从待审批消息直达对应申请，也可删除自己收件箱中的消息。 |
| 转交邮件 | 转交完成后，原使用人和新使用人都收到站内通知，系统也向双方已配置的邮箱发送邮件。邮件包含转交信息和资产链接。超级管理员可在「转交审批与记录」的「操作」列查看每位收件人的发送结果和失败原因，并重试失败邮件。 |
| 盘点任务 | 按部门、资产类型、位置和详细位置多选创建任务。同一栏命中任一项，不同栏同时满足。任务清单显示详细位置，支持打印和导出 Word／PDF／Excel（`.xlsx`）／CSV，可逐列选择填写系统值、留空或省略。 |
| 长期盘点清单 | 自动纳入当前全部在册资产，显示详细位置，保留每台资产最新一次扫码盘点结果和时间。支持按资产编号、名称、使用人或详细位置搜索，并按盘点状态筛选；可将当前筛选结果导出为 Excel 或 CSV，导出范围不限于当前页。 |
| 统计看板 | 资产状态、类型和部门统计，近期变动，使用人设备数量排行，以及账号关联和邮件提醒。 |
| 用户管理 | 中文姓名、用户名、真实姓名和邮箱搜索，点击表头排序，预览并关联未绑定的资产，支持角色管理、密码重置和 LDAP 同步。 |
| 系统管理 | 部门、资产类型、位置、状态及编号前缀设置，SMTP、审计日志、数据库备份与恢复。管理员可用 AI 助手查询资产。 |

### 手机扫码

- **查看使用人／查看资产详情**：持有有效二维码即可免登录查看。扫码详情包含存放位置和详细位置，不显示登录账号或管理员备注。
- **资产转交**：登录后打开对应资产的转交表单；系统校验当前账号权限。
- **盘点**：超级管理员登录后可查看详细位置并标记「盘点完成」或「盘点异常」，结果写入长期盘点清单。
- **登录系统查看**：登录后直接打开对应资产，无需重新扫描或搜索。转交邮件中的「系统查看」链接也支持直达。

二维码和邮件链接所用的站点地址可通过 `ASSET_QR_BASE_URL` 固定。请使用手机和邮件收件人实际能访问的地址，包含协议及必要的端口。使用 HTTPS 时，证书应受设备信任且与所用域名匹配。

如果扫码应用提示「未知的二维码/条码/小程序码」，可用手机相机确认标签内容：旧标签若只显示资产编号，需要重新打印；若已识别出网址但无法打开，可用手机浏览器访问该地址，检查网络、域名解析和证书。

## 本地开发

需要 Node.js 18+ 和 npm。在对应版本的源码根目录执行：

```bash
# 终端 1：后端，默认 http://localhost:3001
cd server
npm ci
cp -n .env.example .env
# 编辑 .env，设置 JWT_SECRET，并按需配置 LDAP
npm run dev
```

```bash
# 终端 2：在源码根目录启动前端
npm ci
npm run dev
```

前端默认访问 `http://localhost:3000`，Vite 将 `/api` 代理到后端 `3001`。

## 容器部署

### 准备镜像

在对应版本源码目录构建：

```bash
docker build -t asset-manager:6.09_ai .
```

也可从阿里云镜像仓库拉取发布镜像，再加上启动脚本使用的本地标签：

```bash
image=registry.cn-hangzhou.aliyuncs.com/wuxidocker/asset-manager:6.09_ai
docker pull "$image" && docker tag "$image" asset-manager:6.09_ai
```

离线交付可导出压缩包及 SHA-256 校验文件：

```bash
set -o pipefail
image_file=asset-manager_6.09_ai_linux-amd64.tar.gz
docker save asset-manager:6.09_ai | gzip -c > "$image_file"
sha256sum "$image_file" > "$image_file.sha256"
```

将两个文件传到目标服务器后，在同一目录校验和导入。文件名中的 `linux-amd64` 适用于 x86-64 构建；部署前请确认镜像与目标服务器架构一致。

```bash
image_file=asset-manager_6.09_ai_linux-amd64.tar.gz
sha256sum -c "$image_file.sha256" && docker load -i "$image_file"
# 如果生产环境使用 Podman，将 docker 换成 podman。
```

### 启动服务

升级已有实例时，沿用原来的环境文件和数据目录。先停止旧容器并备份数据目录，再启动新版，避免两个实例同时占用端口或写入同一个数据库。新安装可参考 `server/.env.example` 准备环境文件，并创建 `/opt/asset-manager/data`。

使用 [`start_v6.09_ai.sh`](start_v6.09_ai.sh) 启动本地镜像。默认使用 Docker；生产使用 Podman 时，指定容器工具和生产环境文件：

```bash
./start_v6.09_ai.sh
# Podman 示例：将 ENV_FILE 换成生产原有 .env 路径
CONTAINER_ENGINE=podman ENV_FILE=/opt/asset-manager/.env ./start_v6.09_ai.sh
```

脚本默认使用容器名 `asset-manager-v6.09_ai`、外部端口 `8092`、数据目录 `/opt/asset-manager/data`、环境文件 `/opt/asset-manager/.env`。可分别通过 `CONTAINER_NAME`、`PORT`、`DATA_DIR` 和 `ENV_FILE` 覆盖。

发布时用版本对应的容器名和正式镜像标签创建容器。对于本版本，默认使用 `asset-manager-v6.09_ai` 和 `asset-manager:6.09_ai`。给镜像补打标签不会改变现有容器显示的镜像标签；核对运行版本时，应以容器实际使用的镜像 ID 为准。

访问 `https://<服务器域名或 IP>:8092`。容器默认启用 HTTPS，首次启动可生成自签证书，证书和数据库都保存在挂载的数据目录。生产环境可沿用现有的受信任 HTTPS 配置。

### 发布维护

每次上线发布都要同步更新本 `README.md`，记录该次发布的功能和操作变化。涉及配置、数据库迁移、镜像标签或启动方式的变更，也要更新对应章节。源码获准推送时，将 README 一并提交到对应发布分支；部署后验证 `/api/health` 和本次变更涉及的页面或操作。

## 配置与运维

| 配置项 | 说明 |
| --- | --- |
| `JWT_SECRET` | JWT 签名密钥；生产环境使用独立、随机的密钥。 |
| `DB_PATH` | 数据库路径，默认 `./data/asset-manager.db`。 |
| `PORT` / `API_PORT` | `PORT` 是 Nginx 对外端口，以上示例为 `8092`；`API_PORT` 默认 `3001`。 |
| `ASSET_QR_BASE_URL` | 可选，固定二维码和转交邮件链接的站点地址，例如 `https://assets.example.com:8092`。无需追加 `/api` 或 `/scan`。 |
| `LDAP_ENABLED` / `LDAP_URL` | LDAP 开关及服务器地址。 |
| `LDAP_BIND_DN` / `LDAP_BIND_PASSWORD` | LDAP 搜索绑定账号及密码。 |
| `LDAP_SEARCH_BASE` / `LDAP_SEARCH_FILTER` | 多个搜索基址用竖线分隔；用户名过滤器按目录类型配置。 |
| `LDAP_DEFAULT_ROLE` | LDAP 用户默认角色，默认 `user`。 |

SMTP 在「系统设置 → 邮件通知（SMTP）」中配置并测试。站内通知不依赖 SMTP；邮件投递要求账号存在有效邮箱且 SMTP 可用。调整容器的环境文件后，需要重新创建容器才能读取新值。

首次初始化空数据库时会创建 `admin`（超级管理员）、`qianjie`（管理员）和 `qiansy`（普通用户）。初始密码以源码中的种子配置为准；正式使用前请立即修改或禁用不需要的初始化账号。

## 技术栈与项目结构

React 18、TypeScript、Vite 5、Material UI 5、Zustand、Recharts；Express、SQLite（sql.js）、JWT、LDAP 和 Nodemailer。容器使用 Nginx 与 Node.js。

| 路径 | 说明 |
| --- | --- |
| `src/components/` | 资产列表、扫码页、转交、盘点、用户管理等页面。 |
| `src/utils/` | 盘点打印、Word／PDF／Excel／CSV 导出等客户端工具。 |
| `server/src/routes/`、`server/src/services/` | API 路由及业务逻辑。 |
| `server/src/database/` | SQLite 表定义、迁移和初始化数据。 |
| `Dockerfile`、`docker/start.sh` | 容器构建与启动入口。 |

## 使用许可

仅供内部使用（Internal Use Only）。
