# Task Retention Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 实现已批准的任务保留策略、原生预览和备份成功后 Prune，保留顺畅的创建流程。

**Architecture:** React / Node22 / SQLite、现有原生监督器及PBS CLI4.0.11。一个backup Run包含受监管backup/prune阶段；成功检查点与清理意图分别持久化，组占用连续保持，结果分别展示。

**Tech Stack:** React19、Node22.13+、node:sqlite、原生ARM Linux源码测试、完整x86 Linux Docker及隔离真实PBS。

**Spec:** `docs/superpowers/specs/2026-12-27-task-retention-design.md`（用户于2026-12-28批准按Spec和Demo实现）。

## Global Constraints

- 创建仅“来源 → PBS目标 → 确认”；名称/路径默认、更多来源项折叠，保留规则创建后配置。
- 新旧任务默认keep-all，rules至少一项整数1..2147483647；restore拒绝retention。
- 精确host/gui-UUID组、冻结repository/namespace、组级接口固有不递归（不传服务端拒绝的max-depth）、原生prune；不实现淘汰算法或自动GC。
- backup成功检查点后才可登记并启动prune；旧结果、备份成功与清理失败分别保留。
- 原Run deadline，prune至多300秒；不确定结果不重试，无法证明进程退出不释放占用。
- 策略更新参与CAS但不改变源executionKey；已受理Run冻结策略，旧客户端省略策略保留原值。
- 不操作生产PBS/NAS-4，不推送或部署；本地更新保留用户数据，先备份。所有新增共享文件进显式镜像清单。

## Review Focus

- 备份已提交但数据库写入/下一阶段启动失败：Task1/3注入，禁止prune、保留事实。
- Prune结果丢失与OS退出是两回事：Task2/3测试不确定分类和占用不提前释放。
- 策略在等待/运行期间编辑：Task1/3验证CAS变更、manual基线不失效、已受理请求继续旧策略。
- 同组重复目标、restore、delete和skip/replace：Task3覆盖双向准入及连续阶段占用。
- 预览输出过大/异常/跨组与保护计数：Task2拒绝截断或越界结果，Task5真实PBS作对照。

## Task 1: 策略、持久化与成功检查点

**Files:** 新建 `proxmox-backup-retention-policy.mjs`、`proxmox-backup-retention-store.test.mjs`；修改 model/history/task-revision/schema/store/store-upgrade/run-store及对应测试。

**Interfaces:** `normalizeRetention(value)`严格返回keep-all或六类rules；`validateRunRetention(run)`校验可选backup检查点和retention元数据。Store增加 `saveRetention(id,policy,expectedRevision)`、`checkpointBackup(runId,{snapshot,archive,finishedAt})`、`startRetention(runId,startedAt)`；checkpoint与intention仅对活动backup Run允许，事务/CAS及白名单维护不可逆事实。

- [x] 写默认/组合/非法输入、restore拒绝、旧式编辑保留、CAS与executionKey稳定测试并观察失败。
- [x] 新建DB用schema3；v2升级前持久私有备份，事务加retention列并赋默认，v1经既有迁移进入v2后升级，坏版本/坏JSON拒绝。
- [x] 写checkpoint/start/结算/重启恢复测试并观察失败；成功检查点不可改写，意图后未知不得改成未执行。
- [x] 实现政策模型、schema3与Run元数据，覆盖v1/v2升级与最小Node22兼容；运行store/model/history相关套件为绿色，提交。

## Task 2: PBS原生Prune和只读预览

**Files:** 新建 `proxmox-backup-prune.mjs`、`proxmox-backup-prune.test.mjs`、`proxmox-backup-retention-workflow.test.mjs`；修改 query-worker/workflow/gateway/errors及构建清单。

**Interfaces:** `pruneBackupGroup(plan,options)`、`previewRetention(plan,options)`使用冻结connection、backupId、policy；`workflow.configureRetention(uid,id,body)`、`workflow.previewRetention(uid,id,body,signal)`；两个POST端点与Spec一致。规范公开行 `{snapshot,keep,protected?}`，完整成功结果提供summary；raw JSON不公开。

- [x] 写六参数、根/非根namespace、depth0、secret FD和dry-run无删除测试，观察失败。
- [x] 写无本地来源权限可预览、陈旧/缺失版本、越权/跨组/非JSON/超限以及网关CSRF等测试，观察失败。
- [x] 实现参数白名单、受监管query预览、原生结果严格验证；真实提交后非明确拒绝错误分类为uncertain，不重试。
- [x] 运行prune/query/workflow/gateway相关套件通过后提交。

## Task 3: 同Run两阶段与连续准入

**Files:** executor、run-worker、run-store、store-upgrade、test-fixtures/workflow和executor/进程/工作流测试。

**Interfaces:** backup使用原Run监督器标识，prune使用新UUID监督器标识并带 `parentRunId`；worker内部 `taskType:'prune'` 只调用Task2原生函数。executor拥有事务检查点和阶段转换，`resources`与远端组排他占用直到所有阶段已证退出。

- [x] 写backup失败/成功后prune、keep-all不调用、明确拒绝/网络不确定、意图保存失败和总预算测试，观察失败。
- [x] 写checkpoint前后及意图前后崩溃恢复、服务stop、missing result/failed exit proof测试，观察失败。
- [x] 写同组跨任务restore/delete双向排他、排队锁、重复目标/IP、不同组并行及同任务skip/replace测试，观察失败。
- [x] 实现两阶段；backup成功写盘后再登记prune意图，复用总deadline和300秒上限；等待/执行策略冻结，禁止追读当前策略。
- [x] 运行完整executor/run-store/supervisor/operations套件通过后提交。

## Task 4: 顺畅创建、策略表单与警告

**Files:** 新建 `src/proxmox-backup-retention-form.jsx`、`proxmox-backup-retention-ui.test.mjs`；修改panels/app/automation/ui/API/CSS及已有UI测试。

**Interfaces:** `RetentionForm({task,disabled,onDirty,onSave,onPreview,onCancel})`；API新增configureRetention/previewRetention；共享摘要 `retentionLabel(policy)`与运行警告 `RetentionOutcome({run})`。表单默认keep-all，recent N为常用入口，日/周/月等仅高级展开，使用明确解释而非简写组合预设。

- [x] 写创建不填可选、唯一选择可预选、多选择须选、旧任务编辑保留策略的交互测试，观察失败。
- [x] 写空rules禁用、各规则校验、draft保持/CAS失效、只读预览、保护计数及本地时间测试，观察失败。
- [x] 写运行阶段、成功但清理失败/不确定、旧Run未记录、任务列表警告测试，观察失败。
- [x] 实现独立策略页签与概览摘要，更新创建向导默认和折叠；新建不含保留设置步骤。完成UI相关测试、两种Vite构建后提交。

## Task 5: 完整验收、本地服务与文档

**Files:** `docker/tests/acceptance.mjs`或独立隔离retention验收、test PBS初始化、构建清单、README与本轮验收记录。

**Interfaces:** 隔离真实PBS任务keepLast2、保护快照、其他组/子namespace、backup-only身份无prune；手动/Cron/重建策略和Run检查点持久化，与保留快照实际恢复hash核对。

- [x] 扩充验收夹具（受限身份与私有卷），只用合成数据；运行原生CLI真实preview/prune/restore及重建。
- [x] 完整npm test、两种前端构建、amd64镜像、进程/CA/挂载及原有真实PBS验收通过；明确记录平台条件跳过。
- [x] 按executing-plans要求做一次整分支独立审阅，必要问题一次RED→GREEN修复；记录全部结论。
- [x] 备份本地现有数据和旧镜像，再只重建本地app，验证目标/任务/凭据/共享不变、页面可访问；不创建真实生产清理规则。
- [x] 写实际验收结果、更新计划并提交，报告本地地址、测试与限制，不擅自推送或部署NAS。
