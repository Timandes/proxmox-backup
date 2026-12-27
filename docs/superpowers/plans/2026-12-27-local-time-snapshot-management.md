# Local Time and Snapshot Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 实现已批准的时间、恢复入口、单快照删除及目标默认值，并在本机启动可用服务。

**Architecture:** 保持 React / Node 22 / SQLite / PBS CLI，直接迭代共享模块。删除使用受监管 worker 与 executor 的统一准入互斥，不新增业务 Run 类型；构建清单与历史来源摘要解耦。

**Tech Stack:** React 19、Node.js 22、PBS CLI 4.0.11、Docker linux/amd64；macOS 辅助 UI 测试、ARM Linux 原生源码测试、本机完整 x86 Linux 真实 PBS 验收。

**Spec:** `docs/superpowers/specs/2026-12-27-local-time-and-snapshot-management-design.md`

## Global Constraints

- 当前项目优先迭代，不改 fnOS 原仓库；容器专用设施位于 docker/。
- UI 时区来自浏览器；数据库/API/快照标识保留 UTC。
- 只删除当前任务单快照，不解除保护、不删除组、不发起 GC、不修改真实 PBS 数据。
- 目标名称上限512、任务名称260；根命名空间连接值仍为空字符串。
- 保持来源只读与不覆盖恢复；本地服务使用专用测试数据。
- 不新增应用用户或密码；不得将私有文件纳入镜像；commit 使用英文 Conventional Commits，无 Co-Authored-By。

## Review Focus

- 来源丢失与 shares 查询失败不影响远端管理：由 Task 4 的 UI/工作流测试覆盖。
- 删除受理与后续调度/恢复并发：由 Task 3 的 executor 准入交错测试覆盖。
- 目标编辑及重复目标指向同一远端组：由 Task 3 的冻结配置与远端资源键测试覆盖。
- 命名空间很长导致保存后读回失败：由 Task 2 的真实 store 保存/重开测试覆盖。
- 删除成功但回复丢失：由 Task 4 的不自动重试与查询核对测试覆盖。

## Task 1: 当前构建清单

**Files:** `docker/context.mjs`、`docker/verify-upstream.mjs`、`docker/context-files.json`、新增 `docker/project-files.json`，相关 Dockerfile/.dockerignore/CI 与 `docker/tests/context.test.mjs`、`docker/tests/upstream.test.mjs`。

**Interfaces:** 历史 `docker/upstream.json` 不重写来源摘要；当前项目清单列举构建文件。`getContextFiles(root)` 返回经过路径、类型、符号链接、重复与敏感文件校验的精确列表，不按历史字节拒绝业务迭代。

- [x] 先编写允许受控源码变更、拒绝未列出私有文件/逃逸/符号链接/重复的行为测试；执行并观察失败。
- [x] 解耦来源记录与当前构建清单，更新调用方及构建上下文。
- [x] 运行 `node --test docker/tests/context.test.mjs docker/tests/upstream.test.mjs`，通过后提交。

## Task 2: 时间与目标默认值

**Files:** `src/proxmox-backup-ui.jsx`、`src/proxmox-backup-app.jsx`、`src/proxmox-backup-schedule-form.jsx`、`src/proxmox-backup-targets.jsx`、目标模型/存储/历史校验模块，新增或扩充对应 UI 与 store 测试。

**Interfaces:** `Time` 保持原 props，按运行浏览器本地时区显示；目标默认名称为规范化 `host:port/namespace-or-Root`；Target 名称512、Task260。新密码认证用户名 `root@pam`，编辑及手改值保留。

- [x] 编写上海/纽约冬夏/UTC 时间、页脚、预览说明、目标空名/IPv6/长名称重开及用户名切换测试，观察失败。
- [x] 实现最小修改；原始快照标识保留为明确标记的详情。
- [x] 运行相关测试与前端构建，通过后提交。

## Task 3: 远端删除工作流与互斥

**Files:** `proxmox-backup-workflow.mjs`、`proxmox-backup-executor.mjs`、`proxmox-backup-query-worker.mjs`、新增 `proxmox-backup-snapshots.mjs`、`proxmox-backup-gateway.mjs`、错误分类与对应测试。

**Interfaces:** `workflow.deleteSnapshot(uid,id,{snapshot,expectedRevision},signal)`；`executor.withSnapshotMutation(resource, callback)` 在与 Run 准入相同串行队列内占用远端组，并在 worker 证明退出后释放。备份与恢复 Run 均声明其远端组。`POST tasks/:id/snapshots/delete` 返回 `{deleted:true,snapshot}`，读取与删除无需来源授权。

- [x] 编写严格标识、陈旧/缺失版本、保护状态、PBS 拒绝、私有凭据与无源授权测试，观察失败。
- [x] 编写活动/等待 Run 与删除双向竞态、两次删除及不同组并行测试，观察失败。
- [x] 实现统一资源键、互斥及 worker 删除：固定目标重新查精确快照，再 `snapshot forget`；保护/缺失/不确定结果输出固定分类。
- [x] 添加写接口并执行网关同源、CSRF、身份与请求体负例；运行 executor/workflow/query/gateway 回归，通过后提交。

## Task 4: 删除 UI 与恢复可用性

**Files:** `src/proxmox-backup-app.jsx`、`src/proxmox-backup-panels.jsx`、`src/proxmox-backup-workflow-api.mjs`、必要的快照展示组件及 UI 测试。

**Interfaces:** 删除确认冻结打开面板时的任务版本与快照；提交一次后重新查询。来源权限只控制备份，远端操作与恢复目的权限各自计算。

- [x] 编写确认/取消、受保护/最后一条、刷新后收敛、网络结果未知不重试、source/shares 不可用及只读恢复提示测试，观察失败。
- [x] 实现确认面板、错误说明、快照列表刷新和可访问禁用说明。
- [x] 运行 UI 与工作流回归，通过后提交。

## Task 5: 验收、本地服务与文档

**Files:** `docker/tests/acceptance.mjs`、本地开发 Compose/启动资料、README/历史设计状态与本轮验收文档。

**Interfaces:** 本地 `localhost` 访问完整应用，测试 source/restore 与私有 data 位于项目忽略目录或专用 VM 数据目录；不读取 NAS/PBS 真实数据。

- [x] 扩充隔离真实 PBS 验收：namespace、保护快照、另一组、删除一个/最后一个、备份恢复 hash 和调度/重启持久化。
- [x] 运行完整 `npm test` 与前端/Docker 构建；源码完整测试使用本机原生 ARM Linux，真实 CLI 使用完整 x86 Linux。明确记录任何平台跳过或失败。
- [x] 启动本地完整服务与独立 PBS，验证健康、CLI、挂载权限和浏览器实际交互；保留服务供用户访问。
- [x] 更新开发与运行说明，完成整分支审阅与必要修复，提交并报告访问地址、测试证据及限制。

验收结果及边界见 [本轮验收记录](../../local-time-snapshot-management-acceptance.md)。
