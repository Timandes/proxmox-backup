# 本机移植验收记录

日期：2026-12-26。原项目基线：`4cba8d1d06b188ad312ae096d415731d1d0bc3db`（0.2.1），174 个原跟踪文件。

## GitHub 自动事件排查（2026-12-27）

初始自动推送没有产生 Actions 检查套件，只有手动运行。已核实 Git 和 gh 使用相同的 Timandes 用户 OAuth 身份，具备 repo/workflow 权限；没有使用会抑制自动触发的 GITHUB_TOKEN。远端工作流字节与本地一致，仓库 Actions 开启，Docker 工作流 active，分支过滤匹配 main，提交没有 skip 标记。

单独给 on 键加引号仍未触发，不能把 YAML 1.1 的解析差异当成根因，因此撤销该实验。重新启用 Docker 工作流，并用临时无过滤 push 探针重新登记工作流后，原 Docker 工作流 ID 收到真实 push 事件：[首个自动 main 运行](https://github.com/Timandes/proxmox-backup/actions/runs/52046873849)，对应 c5b0248；该中间构建主动取消，由移除探针后的正式推送重新验收。现象定位在仓库端自动事件登记/索引链路，GitHub 外部 API 没有提供更细的内部故障原因。

最终保留原 main/版本标签触发规则，移除临时探针；发布验证要求分别实际推送 main 与新版本标签，确认 event=push、SHA 匹配、完整回归与真实 PBS 验收通过、GHCR 推送成功，并匿名核对镜像版本/提交元数据。不会用 workflow_dispatch 的成功代替自动触发证据。实际记录见 [Docker push 运行列表](https://github.com/Timandes/proxmox-backup/actions/workflows/docker.yml?query=event%3Apush)。私有原始诊断证据保存在忽略目录 docker/.local/publication-audit/。

## 根 README 的项目差异（2026-12-27）

使用者明确允许根 README 因项目而不同。根 README 现为 Docker 项目的简介、快速启动、用户手册和开发者手册；docker/README.md 保留跳转入口。上游清单仍记录原 README 摘要，readmeOverride 只允许 README.md 并核对当前项目摘要；不能用于放行业务源码差异。其余 173 个原文件保持原内容、模式与相对路径。下方最初 174 文件一致的记录为该文档例外之前的验收结果。

## 最终制品

- 本机镜像：`proxmox-backup:local`，linux/amd64。
- 构建引擎中的镜像 ID：`sha256:f3f78ebd902c35286f33e3df08d18b2d8e3ff127644c2f4d9ec2fe3352b1b051`。
- 本机 x86 Linux 测试引擎加载后的 ID：`sha256:cca191954973ea21eba8faeda1ef4bbc7335ccabd6c926243d9f5c83a63fa4a0`。Docker 29→26 加载时 config 归一化导致 ID 不同，RootFS diff ID 一致。
- 镜像内置 tini init，直接docker run无需额外 --init；Node.js 22.24.0，PBS CLI 4.0.11-1；包和二进制 SHA-256 与 cli.lock.json 一致。
- 真实隔离 PBS 服务版本：4.2.16-3。
- 镜像生成 docker/build-artifacts.json，校验原文件、当前 Docker 可执行模块/构建与测试配置、四个原生程序和 CLI。宿主 check-image.mjs 同时比较当前工作区；人类说明文档不参与运行版本核对。

## 已完成的实际验证

| 检查 | 结果 |
| --- | --- |
| 原文件路径、类型/执行位、SHA-256及Git blob | 174 个全部与源提交一致 |
| Git 原样导入后的改动位置 | 仅 docker/；原代码、前端、包文件、测试和文案未改 |
| 原生 Linux 全量回归，含新增适配回归 | 501 项：495 PASS，6 条件 SKIP，0 FAIL（最终运行提供256MiB共享内存） |
| 原调度/迁移/监管完整验收脚本 | PASS；包含FIFO、并发、replace、排队预算、超时、停止/崩溃回收 |
| 实际 Docker 上下文与镜像层 | 根/嵌套的合成 key、p12、pfx、db 文件均未进入 |
| 实际 bind mount | ro/rw、嵌套只读、UID拒绝、漏挂载全部通过 |
| 实际私有数据别名挂载 | 来源包含 /data 的宿主目录时，启动前拒绝 |
| 调度器健康、端口冲突、初始化 SIGTERM | 对应失败回归修复后通过，清理释放锁 |
| 系统CA | 默认 OpenSSL bundle 路径及全部哈希证书链接可读 |
| 不带 --init 的直接启动 | 真实CLI监管正常，停止退出码0；不改原PID1防护 |
| 真实 PBS 连接与备份 | 固定CLI、只读挂载来源，成功 |
| 真实跨文件系统恢复 | 文本、二进制、中文路径文件 SHA-256 一致 |
| 同名恢复 | target_exists，既有文件不变 |
| 实际 Cron | 每15秒计划成功触发真实PBS备份，记录scheduledAt/triggerKey/UID，随后关闭 |
| 最终镜像重建容器 | 目标、保存凭据、任务、share ID和历史保留，再次备份成功 |
| 最终镜像停止 | 退出码0，无本次恢复暂存残留 |
| 原65MiB跨文件系统恢复补验 | 提供256MiB tmpfs后单独PASS，原文件哈希一致 |

最终6个条件跳过分别为：两个非Linux守卫在Linux不适用；一个需要专用trimacl目录；两个需要隔离root mount能力；一个独立UID测试需要root测试runner。前一轮默认64MiB共享内存还跳过了65MiB用例，已单独补验并在最终完整套件中提供256MiB共享内存后实际通过。没有修改原测试或取消其检查条件。

## 审阅与修复

完成一次独立全分支审阅。两个Critical（构建私有文件、实际挂载来源重叠）和三个Important（假健康、初始化停止、旧镜像验收）均只在docker/修复，新增回归先复现失败再验证通过。实际镜像层与真实bind检查也已完成。最终设施检查另复现并补全了系统CA路径，以及原监管器的父进程PID1限制；镜像内置tini并通过不带 --init 的直接运行验收，随后真实PBS闭环再次通过。按执行流程未做第二次审阅，修复结论依据回归及最终制品验证。

保留的一项Minor测试缺口：没有新增针对授权服务超过4096字节请求体的专项回归；现有私有socket服务已经实施4096字节上限，正常原协议和错误token/UID/未知接口均已测试。

## 本机环境与边界

宿主为Apple Silicon，原有Colima为ARM Linux。amd64用户态仿真对PR_SET_CHILD_SUBREAPER返回EINVAL，独立最小C程序复现；没有修改原监管器、取消隔离或提高应用权限。

真实amd64制品闭环在本机完整x86 Linux内核虚拟机完成。Docker仅监听Unix socket，通过专用SSH密钥转发到当前用户可访问的本地Unix socket；没有Docker TCP控制端口。没有安装fnOS、访问用户PBS、部署真实设备或推送镜像。

x86全系统TCG源码回归为492项：482 PASS、3 FAIL、7 SKIP。失败为 successful_result_waits_for_descendant_reaping、cached next-occurrence calculations remain practical for many daily tasks、real scheduler child admits automatic runs without manual prerequisite or dedicated token scope；原调度脚本另在1秒预算的CLI descendants等待处超时。这些原用例在原生ARM Linux中不改源码全部通过，完整原调度脚本也通过；最终495 PASS/6 SKIP统计来自原生Linux CPU回归。源码测试使用原合成CLI夹具，真实PBS闭环则使用实际amd64 CLI，两者没有混称。

第一版生产制品仅支持linux/amd64，尚不声称原生ARM生产支持或兼容所有历史Linux内核。

## 复现与证据

- 原文件核对：node docker/verify-upstream.mjs。
- 构建：node docker/build.mjs -t proxmox-backup:local。
- 制品核对：node docker/check-image.mjs proxmox-backup:local proxmox-backup:test。
- 系统CA/真实bind：node docker/check-ca.mjs；node docker/check-bind.mjs。
- 完整Linux amd64流程：bash docker/check.sh；测试使用独立数据卷和本机真实PBS。
- ARM开发机原生源码回归：docker/source-tests.Dockerfile，详见README。

本次本机完整日志与构建、审阅、红绿回归证据保存在忽略的 docker/.local/evidence/。测试容器与数据卷在结束后清理，构建镜像保留。新建本机x86测试虚拟机停止后保留其本次专用资源供后续复现；不影响原有容器。
