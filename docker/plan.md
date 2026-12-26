# Docker Port Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在本机完成保持全部原文件不变的独立 Docker 移植，实际构建镜像并验证备份、恢复和定时任务。

**Architecture:** 新增 docker/ 入口复用原 createGatewayApp，通过 Node HTTP 代理提供内部身份，通过私有兼容服务将两个飞牛目录 API 映射至实际 bind mounts。原工作流、调度、存储、前端及原生辅助程序保持原样。

**Tech Stack:** Node.js 22、node:http、Express/React 原依赖、Linux mountinfo、原 C 辅助程序、固定 PBS CLI 4.0.11-1、Docker Compose。

**Spec:** [design.md](design.md)

## Global Constraints

- 全部 174 个源项目跟踪文件的相对路径、类型、执行位及内容不变。
- 所有新增交付文件放入 docker/，不修改原 package.json、README、文案或构建流程。
- 不新增登录、内置账号、PAM 或密码管理；数字 UID/GID 仅用于文件权限。
- linux/amd64；Node.js 22 至少 22.13；CLI 固定 4.0.11-1 并验证包和二进制 SHA-256。
- 原同源/CSRF、调度预算、进程监管、恢复不覆盖和清理语义保持。
- 新项目使用 feature/docker-port；不推送、不发布、不连接真实设备或用户 PBS。

## Review Focus

- 同名路径前缀、路径转义、嵌套只读挂载和链接不能扩大挂载授权范围。
- 代理不能透传伪造 X-Trim 身份或通过 Connection 头移除内部身份。
- 初始化失败或端口冲突必须退出，不能留下看似健康的容器。
- 停止期间授权服务必须保留到任务监管与恢复清理完成。
- 容器重建后路径派生 share id、数据库、凭据、任务和运行记录应保持可用。

---

### Task 1: Source integrity and mount authorization bridge

**Files:** Create docker/verify-upstream.mjs, docker/mounts.mjs, docker/authorization.mjs, docker/tests/mounts.test.mjs, docker/tests/authorization.test.mjs; consume docker/upstream.json.

**Interfaces:**
- verifyUpstream(root, manifest) → Promise<{count}>，路径/type/mode/SHA 不符时抛错。
- parseMountInfo(text) → mount records；createMountAccess({root='/shares', uid, readMountInfo}) → {list, check(path)}。
- startAuthorization({socketPath,token,uid,access}) → Promise<{close}>；实现原 POST /api/v1/trimapp 的两个接口。

- [x] Step 1: 新增测试：只列 /shares 下直接挂载；正确解析空格转义；ro 挂载和嵌套 ro 不可写；相似前缀和链接不能授权；未挂载目录不授权。
- [x] Step 2: 运行 node --test docker/tests/mounts.test.mjs docker/tests/authorization.test.mjs，确认缺少实现失败。
- [x] Step 3: 实现 mount 解析、实际权限检查及私有服务；以原 createShareProvider 进行真实 socket 协议测试，拒绝错误 token/UID、未知接口和过大 body。
- [x] Step 4: 运行上述测试及 node docker/verify-upstream.mjs；期望全部通过且 174 个原文件相同。
- [x] Step 5: 提交 feat(docker): bridge mounted directories to existing authorization APIs。

### Task 2: Proxy and container lifecycle

**Files:** Create docker/proxy.mjs, docker/runtime.mjs, docker/entrypoint.mjs, docker/tests/proxy.test.mjs, docker/tests/runtime.test.mjs.

**Interfaces:**
- startProxy({socketPath,uid,host,port,healthy}) → Promise<{server,close}>，root redirect、health、流式代理与身份头覆盖。
- startRuntime({dataDir,shareRoot,cliPath,host,port}) → Promise<{port,close}>，复用原模块；入口从可信环境读取配置。

- [x] Step 1: 测试代理真实转发到 Unix socket、覆盖伪造重复身份头、Connection 头不能删除内部身份、请求取消、上游失败和健康状态。
- [x] Step 2: 运行 node --test docker/tests/proxy.test.mjs，确认缺少实现失败。
- [x] Step 3: 实现代理和生命周期；创建私有 runtime 工作区，使用原工厂参数注入 CLI/socket/stateDir；初始化完成后才开放代理。
- [x] Step 4: 在 Linux 容器内验证原 API、CSRF、启动失败、非 root、SIGTERM 后进程退出和幂等关闭。
- [x] Step 5: 提交 feat(docker): run unchanged application behind container gateway。

### Task 3: Build image and isolated end-to-end acceptance

**Files:** Create docker/Dockerfile, docker/Dockerfile.dockerignore, docker/compose.yaml, docker/cli.lock.json, docker/install-cli.mjs, docker/tests/acceptance.mjs, docker/test-pbs.Dockerfile, docker/test-pbs-entrypoint.sh, docker/test-compose.yaml.

**Interfaces:**
- Dockerfile build targets build/test/runtime；runtime ENTRYPOINT node docker/entrypoint.mjs。
- install-cli.mjs 下载固定官方 deb，核对 package SHA、版本和 ELF SHA，保留版权。
- test-compose 提供独立本机 PBS 服务、被测应用和验收 runner；不涉及 fnOS 或用户 PBS。

- [x] Step 1: 先写容器验收脚本，通过实际 HTTP API 创建目标、备份任务、读取快照、恢复并比较字节，配置15秒 Cron 等待实际定时结果。
- [x] Step 2: 创建 Dockerfile 多阶段构建、只读来源/可写恢复/data Compose 映射；测试层安装原开发依赖并执行原回归。
- [x] Step 3: 实际构建 proxmox-backup:local，确认 CLI 4.0.11、原 C 程序和非 root 运行；运行验收并修复适配问题，绝不改原文件。
- [x] Step 4: 重新创建应用容器，验证目标、任务、凭据、运行记录保留；验证同名恢复冲突、跨文件系统恢复和无遗留进程。
- [x] Step 5: 提交 build(docker): package standalone image and local backup acceptance。

### Task 4: Documentation, complete verification and review

**Files:** Create docker/README.md, docker/VALIDATION.md, docker/check.sh；更新 docker/design.md、docker/plan.md 进度及 docker/ 内实现问题。

**Interfaces:**
- docker/check.sh 运行一致性、单元、原回归、镜像、Compose及闭环检查。
- docker/README.md 提供宿主目录和权限准备、build/up、挂载、更新、备份配置及本机验收命令。

- [x] Step 1: 从空目录执行文档中的部署与测试步骤，记录真实命令、镜像 ID、测试统计和限制。
- [x] Step 2: 最终逐文件验证原 174 文件，与源 git 树比较确保没有修改、删除或移动；git diff 仅含 docker/ 新增。
- [x] Step 3: 按执行技能进行一次独立全分支审阅，Critical/Important 用失败回归先复现再修复，重新执行受影响完整验收。
- [x] Step 4: 提交 docs(docker): document deployment and verified local workflows；报告镜像标签、功能验证及实际限制。

## Execution decisions

用户已经明确批准开始实施，本计划直接在本会话执行，不追加执行方式确认。新建独立项目且只有 feature/docker-port 分支，无既有开发工作需要额外 worktree 隔离。若本机不能获取真实 PBS 构建依赖，则先保留真实 CLI 与本机容器验证，并明确区分合成闭环与真实 PBS 互通，不将二者混称。
