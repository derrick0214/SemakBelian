# 团队测试环境部署与验收

目标：从 `main` 部署一个团队共用的测试版，连独立 PostgreSQL，用两家虚构企业跑通上传、核对、审批、导出，并确认重启后数据还在、两家企业互相看不到。只用虚构或脱敏单据。

## 1. 准备数据库

团队测试库已建在 Neon（项目 `divine-bonus-13681743`，区域 AWS Asia Pacific (Singapore)，分支 `production`）。仓库里的 `neon.ts` 记录这个项目的设置。

在自己电脑上取连接字符串（写入根目录 `.env.local`，已被 git 忽略，后端启动时会读取）：

```sh
npm i -g neon@latest
neon login
neon init -y --org-id org-icy-hill-38039172 --project-id divine-bonus-13681743
```

`.env.local` 里有 `DATABASE_URL`（经连接池）和 `DATABASE_URL_UNPOOLED`（直连）。应用和 Render 用 `DATABASE_URL`；`pg_dump` 备份用 `DATABASE_URL_UNPOOLED`。持久化模式还需要在 `backend/.env` 里设 `SEMAK_TENANTS`，否则启动时会提示。

建一个独立 PostgreSQL 14 及以上的库（Render PostgreSQL、Neon、Supabase 均可）。应用启动时自动创建 `semak_workspace_state` 表，不需要手动跑迁移。

托管数据库的连接串末尾通常要加 `?sslmode=require`。

部署前先在本地验证这个库（需要先 `npm ci && npm run build`）：

```sh
DATABASE_URL="postgres://user:password@host:5432/db?sslmode=require" npm run verify:postgres
```

脚本会新建两家临时企业，跑完 RM180 差额、搁置、CSV、批准、重复发票拦截、价格历史、应用重启恢复和互相隔离，结束时删除这两家企业的数据。

## 2. 生成两家测试企业的令牌

```sh
node -e "const r=()=>require('crypto').randomBytes(24).toString('hex');console.log(JSON.stringify([{id:'cafe-a',token:r()},{id:'cafe-b',token:r()}]))"
```

输出整段就是 `SEMAK_TENANTS` 的值。令牌只放在部署平台的环境变量里，不要提交到仓库或贴进聊天。把各自的令牌分别发给负责 A、B 两家的组员。

令牌登录后是该企业的所有者（管理员）。在左侧 **People** 里给每个人建个人账号（财务、分店经理或管理员），系统生成一个初始密码，当面或电话告诉对方；之后大家用邮箱和密码登录，审批和修改都按账号记名。令牌只留给管理员备用，不再给日常使用的人。

Render 在代理后面，`render.yaml` 设了 `TRUST_PROXY=1`，登录失败的限流才按访客的真实地址计算（每个邮箱 15 分钟内 8 次，每个地址 30 次）。

## 2b. ILMU API key（可选）

AI 功能（扫描件识别、商品配对、异常说明和供应商沟通稿、采购分析）需要 ILMU API key。在 [ILMU Console](https://console.ilmu.ai/dashboard/keys) 为测试环境单独创建一个 key（例如 `semakbelian-render`），只填在 Render 的 `ILMU_API_KEY` 环境变量里。不填时 AI 按钮不显示，扫描件只用本地 OCR，其他流程照常。

`ILMU_MODEL` 默认 `ilmu-mini-v3.3`（按量付费可用）。账号是 Claw 套餐才能改用 `nemo-super`。按量付费余额用完时，AI 功能返回 `503 AI_UNAVAILABLE`，扫描件退回本地 OCR，核对和审批不受影响。

部署前可在本地先验证 key：

```sh
ILMU_API_KEY=sk-... npm run verify:ilmu
```

## 3. 部署到 Render

1. Render 控制台 → New → Blueprint，选这个仓库的 `main` 分支。`render.yaml` 已声明 Docker 构建和健康检查。
2. 按提示填 `DATABASE_URL`；需要 AI 时再填 `ILMU_API_KEY`。
3. 选模式：`SEMAK_DEMO=1`（`render.yaml` 的默认）是公开演示，不用登录；`SEMAK_DEMO=0` 是团队测试，要登录，同时填 `SEMAK_TENANTS`。
4. 等健康检查 `/api/v1/health` 变绿。

**一定要填 `DATABASE_URL`。** 没填时应用改用内存数据库（PGlite），启动峰值约 800 MiB，512 MiB 的实例一启动就被系统杀掉（2026-12-08 在 Render 上发生过，本地用 512 MiB 上限复现）。连独立 PostgreSQL 后启动约 125 MiB。

### 公开演示（`SEMAK_DEMO=1`）

- 打开网址直接进入演示工作区，不用登录；企业令牌在这个模式下不能用。也可以在 People 里建账号试登录。
- 演示工作区为空时，服务器自动放入三张示例核对：RM180 待决定、分两次送货加退货和 credit note 已批准、另一分店较低价已批准。
- 每天马来西亚时间凌晨 3 点后，演示工作区被清空并重新放入示例（重置时间记在 `app_state`，重启不会重复清空）。同一数据库里的其他企业不受影响。
- 访客上传的东西所有人都看得到，到第二天才清掉。页面写着只用合成样本，不要上传真实单据。
- 检查：`DATABASE_URL=<空的测试库> node backend/demo-data/verify-demo-database.mjs`。

### 内存（512 MiB 实例实测，`SEMAK_DEMO=1` 连 PostgreSQL 16）

| 时刻 | 峰值 |
|---|---|
| 启动 | 125 MiB |
| OCR 一张手机照片 | 271 MiB |
| 连续 OCR 三份扫描件，再两人同时传扫描件、三人同时传照片 | 385 MiB（控制组峰值 335 MiB，未碰到上限） |

两个设置让它稳定在 512 MiB 以内：读单据（PDF 渲染和 OCR）全局一次一个，后来的排队；镜像设 `MALLOC_ARENA_MAX=2`，否则每次 OCR 后常驻内存上涨，同样测试会顶到 512 MiB。

部署后（`SEMAK_DEMO=0`）打开 URL 应该看到登录页。如果直接进了工作台，说明没读到 `DATABASE_URL`，正在内存演示模式运行，重启后数据会丢。

镜像里 `NODE_ENV=production`，登录 Cookie 只在 HTTPS 下发送。Render 默认就是 HTTPS；如果在本地用 `http://` 跑这个镜像，浏览器登录会失败，但用 Bearer 令牌调 API 不受影响。

## 4. 线上验收

```sh
BASE_URL=https://<服务名>.onrender.com TOKEN_A=<A 的令牌> TOKEN_B=<B 的令牌> node backend/demo-data/verify-deployment.mjs
```

通过后，在 Render 控制台对服务做一次 Manual Deploy 或 Restart，然后：

```sh
BASE_URL=... TOKEN_A=... TOKEN_B=... node backend/demo-data/verify-deployment.mjs --after-restart
```

两次都通过即满足 TODO 第 3 项的完成标准：同一个 URL 能登录、上传、核对、审批、导出；重启后原件、审批、价格和 CSV 都在；A 企业看不到 B 企业的记录、原件和报表。脚本每次用新的发票编号，可以在同一个库上重复跑。

最后请一位组员用浏览器手动走一遍：登录 → 上传 `backend/demo-data/` 的三份 PDF → Run Audit Agent → Hold → Download CSV → 退出后用另一家企业的令牌登录，确认看不到刚才的记录。

## 5. 已知限制

- 数据存在正式业务表里（`backend/database/migrations/001_core_schema.sql`），应用启动时自动建表。旧版的 JSONB 快照会在第一次启动时自动搬进新表，旧表改名为 `semak_workspace_state_v1` 保留。
- 两人同时修改**同一条**核对记录，后提交的一方会收到 `409 STATE_CONFLICT`，刷新后重试即可；改不同的记录互不影响。
- 原始 PDF 暂时存在 PostgreSQL 的 `document_files` 表里。Neon 免费版每个项目 1 GB，测试够用；接收真实单据前改用私有对象存储。
- 个人账号已上线：管理员、财务、分店经理三种角色。用令牌登录的所有者和演示模式访客仍按填写的名字记录。还没有邮件找回密码，忘记密码由管理员在 People 里重置。
