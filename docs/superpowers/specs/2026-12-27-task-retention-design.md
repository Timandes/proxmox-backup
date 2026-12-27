# 任务保留策略与备份成功后的 PBS 原生 Prune

状态：草案，供用户审阅。用户已指定“任务配置保留策略，备份成功后调用 PBS 原生 prune”；文中的默认值、状态与并发处理是本稿提出的设计选择，尚未视为用户批准实现。

日期：2026-12-27。基线：当前项目 `main` 的 `081feb1`。本轮只写 spec 并盘点 PVE 配置差异，不修改产品代码、不执行清理、不更新运行容器。代码 spec 留在本项目，事实资料另记用户指定的 LLMKB。

## 1. 目标与范围

给文件备份任务增加可保存、可预览的保留策略。手动或定时备份成功，并确认新快照与 `data.pxar` 归档存在后，对本次执行的精确 PBS 备份组调用原生 `prune`。

保留算法、受保护快照处理、日/周/月分桶和不完整快照语义使用 PBS 实现。应用负责策略配置、作用域、准入、生命周期、结果展示及凭据传递，不自行挑选待删快照再逐个 `forget`。

本轮交付包括规则表单、只读预览、成功后清理、执行记录、数据库兼容与隔离验收。附录的其他 PVE 能力只是研究结果，不自动进入本轮实现范围。

不增加独立定时清理任务、目标层继承策略、任意 CLI 参数、独立 prune Run 类型、“立即执行清理”按钮或自动 GC；不调整 PBS 的 ACL、原生清理计划、保护标记或其他客户端的策略。

## 2. 已核实的现状与依据

- `proxmox-backup-operations.mjs` 目前执行 `backup`，随后查询组和归档确认成功；没有自动清理。
- 每个任务的组由服务端生成 `host/gui-<task UUID>`，命名空间来自目标；用户不能直接指定组标识。
- `proxmox-backup-executor.mjs` 已有 Run 串行准入、冻结执行计划、总 deadline、同任务冲突策略和手动快照删除占用。只有监督器证明进程树退出，才释放占用。
- 现有 worker 协议只返回 ready/result，Run 只有一个最终状态。直接把 prune 接在现有备份 worker 末尾，会丢失“备份已成功但清理失败”的事实，需要显式分阶段。
- 模型、前后端 CAS 摘要、数据库和历史校验均为字段白名单，不能只加表单或只改 CLI 参数。
- 镜像固定 CLI **4.0.11**。已实际检查其 `help prune`：支持六类 `--keep-*`、`--dry-run`、`--repository`、`--ns`、`--max-depth` 及 JSON 输出。`backup` 本身没有保留参数。
- PVE 的 PBS 插件将保留配置转换成客户端 `prune` 调用。因此本项目可复用相同底层能力，无须 PVE 独有组件或 fnOS。

## 3. 保留策略模型

在 backup Task 顶层增加 `retention`，与来源、调度和执行限制分开：

```json
{"retention":{"mode":"keep-all"}}
```

```json
{"retention":{"mode":"rules","keepLast":7,"keepDaily":14,"keepWeekly":8,"keepMonthly":12}}
```

| 字段 | PBS 参数 | UI 含义 |
| --- | --- | --- |
| `keepLast` | `--keep-last` | 最近 N 个快照 |
| `keepHourly` | `--keep-hourly` | 最近 N 个有备份的小时，每小时保留一个 |
| `keepDaily` | `--keep-daily` | 最近 N 个有备份的日期，每日保留一个 |
| `keepWeekly` | `--keep-weekly` | 最近 N 个有备份的周，每周保留一个 |
| `keepMonthly` | `--keep-monthly` | 最近 N 个有备份的月，每月保留一个 |
| `keepYearly` | `--keep-yearly` | 最近 N 个有备份的年，每年保留一个 |

设计选择：

1. 新任务及所有旧任务默认 `keep-all`；默认值不会删除任何已有备份。
2. `rules` 至少有一个规则；规则值仅接受 JSON 整数 `1..2147483647`。空输入表示未设置，提交时省略。拒绝 0、负数、小数、字符串数字、未知字段和所有规则为空。
3. `keep-all` 不得携带规则字段；restore Task 不提供此配置，拒绝请求中附带 `retention`。
4. 组合规则遵循 PBS 原生顺序和语义，不能解释成“所有字段相加后精确保留这么多份”。仅 `keepLast` 时也不能保证远端总数恰好为 N：保护、未来时间戳、不完整备份及并发外部操作按 PBS 处理。
5. 规则作用于整个精确备份组，包括该组里的手动与定时快照，不能按本地 Run 记录过滤。其他客户端若写入同一个组，也会受组策略影响。
6. API 创建时省略字段默认保留全部；编辑时省略字段保留已有策略，防止旧客户端把配置重置。显式修改或关闭策略均通过 CAS。

任务保存不会立即清理旧快照。新策略从之后受理的备份 Run 开始生效；已受理的等待/运行请求使用其冻结策略。表单保存结果明确提示这一点。

## 4. UI 行为

### 4.1 配置入口

新建/编辑备份任务包含“保留策略”；任务详情增加同名页签，概览展示简短摘要。恢复任务隐藏该页签。

```text
保留策略
● 保留全部备份（默认）
○ 按规则保留
    最近快照数    [ 7 ]
    高级规则      [展开]
    每小时 [ ]  每日 [ ]  每周 [ ]  每月 [ ]  每年 [ ]

在下一次成功备份后，由 PBS 清理本任务备份组。
保存配置不会立即删除；已受理执行使用原策略。
[预览清理]                          [取消] [保存]
```

数值只是示例，不是自动填充的生效默认。选择“按规则保留”但没有填入任何规则时禁止保存。

### 4.2 原生只读预览

已保存的备份任务可对当前草稿策略调用原生 `prune --dry-run`。新任务须先保存，才有服务端分配的组，不能替用户猜组名。`keep-all` 在本地直接说明“不执行清理”，不启动 CLI。

预览显示服务器、Datastore、命名空间、组、策略、本地显示时间、保留/预计删除/保护结果及计数；原始 UTC 快照标识可以展开。列表与计数全部来自原生结果，不用现有最多1000条的快照页面拼出近似结果。

请求使用打开表单时的 `expectedRevision`。目标、任务或策略变化后旧预览失效。预览允许查看未保存草稿，但不保存策略，也不是执行授权或后续真实删除清单。UI 提示实际结果会随新快照、保护标记及其他客户端操作变化。

查询失败保留草稿。没有来源共享或共享授权服务暂不可用，不影响远端预览；本地写操作仍遵守原同源、管理员身份与 CSRF 校验。

### 4.3 运行显示

活动中的备份 Run 明确显示当前阶段：备份中 / 备份已成功，正在清理。清理期间仍算活动执行，不能提前显示整个流程结束。

结束时分别展示：

- `备份成功；保留清理成功`，可显示已删除和保留计数。
- `备份成功；已跳过清理（保留全部）`。
- `备份成功；保留清理失败`，显示脱敏原因，不把成功快照说成备份失败。
- `备份成功；清理结果待核对`，对断连或无法确定提交结果的情况不承诺“没有删除”。
- 备份失败/取消/超时：保持现有备份结果，同时说明清理未执行。

任务列表及执行详情均展示警告，不能只有绿色“成功”徽章而把清理失败隐藏在详情里。历史 Run 使用当时冻结策略，不读取当前策略来覆盖历史。

## 5. 单个 Run 的两阶段执行

设计采用一个业务 backup Run、两个可监管阶段：backup 和 prune。两个阶段各自等待监督器的真实进程树退出证明；不把两个业务 Run 拼在一起，也不启动脱管后台命令。阶段之间不得释放该 Run 的远端组占用或定时并发名额。

```text
受理：冻结目标、凭据、组、策略与 deadline
  → 受监管备份阶段
  → 核对新快照和归档 + 证明备份进程树已退出
  → 事务持久化 backup 成功检查点
  → 保留全部？跳过清理
  → 截止/停止？记录清理未开始
  → 事务登记 prune 启动意图
  → 受监管原生 prune 阶段
  → 证明清理进程树已退出 + 持久化结果
  → 结算 Run，释放组占用与并发名额
```

### 5.1 原生调用的限定范围

仅使用服务端冻结的配置构造参数数组，示意：

```text
proxmox-backup-client prune host/gui-<task UUID>
  --repository <本次备份的 repository>
  [--ns <本次备份的 namespace>]
  --max-depth 0
  --keep-last 7
  --output-format json
```

实际参数不经过 shell。根命名空间省略 `--ns`，不能把 UI 的 `Root` 当作 namespace 值。六类规则按固定映射添加，绝不接受组、repository、额外 namespace、深度或任意参数覆盖。

`--max-depth 0` 将调用限定在该命名空间的精确组，不递归子命名空间。不得以省略 group、全 datastore 清理、循环 `snapshot forget` 或直接删数据文件作为失败回退。

凭据继续走私有 FD，沿用 TLS CA/指纹验证；不进入命令行、日志、公开结果或浏览器存储。

### 5.2 持久化边界

备份阶段成功及进程树退出后，先在 Run 中持久化 `backup` 检查点，包括成功时间、快照和归档，再允许启动 prune。检查点写入失败时停止流程，不执行清理。

prune 执行前先持久化 `retention.state=running` 的启动意图。这样即使进程崩溃，也不会把“可能已提交清理”误报为“从未执行”。启动意图之后至 CLI 完整成功回执之间发生崩溃，保守记为结果不确定。

两个阶段的内部监督器标识必须唯一且关联同一个业务 Run；不能复用尚未清理的 lease/proof 路径。不得通过删除旧 proof 文件或跳过身份校验来启动第二阶段。具体进程管理接口由实施计划细化，但分阶段监管、持久检查点、先存意图和连续占用是必需行为。

### 5.3 成功、失败、超时与恢复

| 条件 | 结果与动作 |
| --- | --- |
| 备份、快照核对或归档核对失败 | 原备份失败语义；不调用 prune |
| 备份成功，策略为 keep-all | Run 成功；清理 skipped，reason=keep_all |
| 备份成功、prune 成功且完整回执合法 | Run 成功；清理 succeeded |
| prune 明确被认证/权限/PBS 锁等拒绝 | Run 成功并带清理警告；清理 failed；不回滚备份、不自动换凭据或重试 |
| 提交后断连、TLS错误、超时、回执缺失/损坏 | Run 的已确认备份仍成功；清理 uncertain，计数未知；不自动重试 |
| 备份检查点已持久化，但 prune 未登记启动前截止或停服 | 备份成功；清理 skipped，说明预算耗尽/服务中断 |
| 备份检查点之前中断 | 保留现有 failed/interrupted/timed_out 等语义，不推断远端没有快照，也不启动 prune |
| 监督器尚不能证明退出 | 保持 stopping/活动占用；即使备份已成功也不能提前结算释放锁 |
| 服务重启 | 先回收、核实所有旧监督器。已持久化成功检查点的 Run 保留备份成功；未开始清理标记 skipped，启动意图后没有完整回执标记 uncertain；不自动重跑备份或 prune |

设计选择：沿用现有 Run 总 deadline，不给 prune 另加一段不受原 deadline 约束的时间。prune 自身最多300秒，实际预算为“剩余 Run 预算”与300秒中的较小者。预算不足时跳过/中断清理并明确说明。备份成功检查点先于截止事件持久化时，后续 deadline 只能改变清理结果，不能抹掉已确认备份成功；事件按执行器串行队列确定先后。

PBS 受保护快照继续受保护；保护额外占用的数量不会由应用私自解除。PBS Prune 权限与备份写入权限不是同一能力，最终以 PBS 原生权限及组所有权检查为准。启用策略不会自动授予权限；预览成功也不能保证随后有权实际清理。

## 6. 并发、编辑与外部客户端

远端资源键沿用规范化 host/IP、port、Datastore、namespace、backup-type和backup-id，不含凭据。等价 IPv6 字面量和同组重复目标必须共享占用。

1. 带规则的 backup Run 从受理/排队到全部阶段证明退出期间，对同组维持排他占用。其他任务的 backup、restore、手工 delete 不得插入备份和 prune 的间隙；反向也要阻止新 Run 越过已有删除或恢复。
2. 手工跨任务冲突返回 `operation_busy`；计划冲突记录可见的 skipped/operation_busy，不丢失计划发生事实。其他组不受影响。
3. 同任务维持既有 skip/replace 语义；replace 必须等前驱整个进程树退出，再启动替代 Run。前驱若已完成备份，保留其检查点并标记清理中断/不确定；不得因为替代而隐藏已成功快照或释放无法确认退出的占用。
4. keep-all 的普通 backup/restore 维持现有并发规则，但遇到同组带清理的 Run 时服从新增排他准入。
5. 启用/关闭/修改策略只改变之后受理的请求；等待/运行 Run 的冻结策略、目标及凭据都不能被原地替换。UI 说明关闭策略不会撤销已经受理的清理。
6. 清理结果未知时不自动重试、不依据旧预览逐个删除。进程退出证明与远端提交结果是不同事实；前者不能证明后者是否执行。
7. 应用不能统一协调 DNS 别名、其他容器或 PBS 原生 Prune Job。外部并发仍依赖 PBS 锁及保护检查；外部与本项目策略作用于同一组时，各次清理都会生效，不能假设“保留更久”的配置具有优先级。

## 7. API、数据与兼容

### 7.1 任务与版本

- 创建/更新 backup Task 的现有接口接受 `retention`；新增 `POST /api/tasks/:id/retention` 供页签独立保存，只接受 `{retention,expectedRevision}`。
- 增加 `POST /api/tasks/:id/retention/preview`，接受 `{retention,expectedRevision}`，草稿策略只用于 `--dry-run`。API 不接收目标覆盖或任何快照组参数。
- 预览/保存均沿用管理员身份、同源、CSRF、请求体上限、任务存在性及 CAS；新接口错误仍用固定脱敏分类。
- 修改保留策略递增普通 Task revision并参与前后端一致的 CAS；不改变源备份的 `executionRevision/configurationKey`，避免仅改清理规则就要求再次手动备份才能调度。队列中已受理请求冻结旧策略，策略必须单独存入执行计划，不能只依赖 configurationKey。
- 数据库升级增加 `tasks.retention` JSON字段，原 backup Task 填 keep-all，restore填NULL。新增 schema版本与约束；旧客户端编辑省略字段须保留原值；非法持久数据按现有方式拒绝，不悄悄改成删除规则。

### 7.2 Run 结果

Run 保持 kind=backup、既有顶层状态，不新增独立 prune Run。新增兼容可选字段示意：

```json
{
  "backup":{"state":"succeeded","finishedAt":"2026-12-27T14:00:00.000Z","snapshot":"host/gui-<task UUID>/<UTC>","archive":"data.pxar"},
  "retention":{
    "policy":{"mode":"rules","keepLast":7},
    "state":"succeeded",
    "startedAt":"2026-12-27T14:00:00.000Z",
    "finishedAt":"2026-12-27T14:00:01.000Z",
    "summary":{"kept":7,"removed":1,"protected":0}
  }
}
```

`retention.state` 使用 `pending/running/succeeded/failed/uncertain/skipped`；原因使用固定枚举，禁止原始stderr、命令和秘密。summary只在完整可验证原生结果及成功回执下提供；`kept`是原生结果中保留的快照总数（包含保护快照），`protected`是其中的保护数量，不能再相加；`removed`是原生成功结果确认删除的数量。原生输出无法确认某个计数时省略该计数；回执不确定时summary置空/省略，不能显示删除0个。旧 Run 没有字段时显示“未记录保留清理”，不虚构执行结果或在升级时补执行。

保留现有顶层成功快照字段，方便旧消费者读取；新增检查点、结算和启动恢复校验必须互相一致。原500条已结束 Run轮换策略不受远端保留数量影响。

### 7.3 预览与输出验证

原生 JSON仅提取该组的规范快照标识、keep/保护信息及固定结果字段。拒绝其他组、子命名空间、异常时间、重复/无效记录；超过既有受控输出上限时明确失败，不返回截断列表或伪完整计数。未来版本若返回新字段不能因此接收任意公开输出。

真实prune由PBS原生算法直接执行，预览结果只提供说明，不作为后续参数。请求超时、权限变化、保护变更或新快照都需覆盖回归。

## 8. 对实施计划的约束

预计涉及模型/版本摘要/数据库迁移、Run存储及恢复、执行器、监督器阶段接口、原生prune模块、网关、任务表单/详情/执行结果和相关测试。新增共享模块保持现有相对路径，Docker设施继续放docker/。

新增文件和测试须纳入当前项目显式构建清单，不改历史上游摘要伪装字节一致。恢复流程、手工单快照删除、现有计划及UID绑定均回归验证。不能复用快照页面截断列表来实现自动清理。

本稿只锁定可观察行为和关键持久边界；具体函数名、组件拆分、SQL版本号、内部阶段ID编码和错误枚举命名由实施计划确定。它们不能改变本稿的默认、作用域、预算、成功检查点、未知结果及锁释放语义。

## 9. 验收标准

- 新旧任务默认keep-all，CLI不被调用；编辑省略策略、迁移/重开与非法输入有正反例，restore不能配置。
- 六类规则、组合规则、根/非根命名空间及深度0的参数映射正确，秘密不出现在argv、环境、公开结果或日志。
- 预览真实执行dry-run，无删除；保护/未来/不完整快照等以固定CLI版本原生结果作对照，不复刻算法断言。
- 备份未成功、阶段确认失败或检查点持久化失败均不prune。已成功备份遇到清理拒绝、超时、断连、错误JSON及失去回执时，备份与清理结果分别正确。
- 在持久化备份检查点前后、登记清理意图前后、CLI提交后、回执保存前后、进程退出证明前后注入崩溃，验证恢复不误报、不自动重试、不提前释放占用。
- 旧策略已受理后编辑/关闭、同任务skip/replace、不同任务重复目标、目标编辑、同组restore/delete与计划受理竞态、其他组并行均有覆盖。
- 历史和任务表同时显示清理警告；UTC数据不变，UI使用浏览器时区；输入错误/网络错误不丢草稿。
- 隔离真实PBS创建多个精确测试组和命名空间，keepLast=2保留正确快照，保护数据额外保留，其他组及子命名空间逐字段不变；Prune后能恢复被保留快照且SHA-256一致。
- 独立“可写备份但无Prune权限”的测试身份证明备份成功、清理明确失败，不误判整次备份失败；若CLI可预览也不假定实际删除有权限。
- 手动与真实Cron均走成功后prune；重建应用后策略、检查点和历史保留，不补跑清理。全量源码测试、当前Docker构建、进程/挂载检查及真实PBS验收全部通过再报告。
- 不使用PBS-2/NAS-4生产数据做删除测试。本轮spec阶段不执行任何测试清理或部署。

## 10. PVE 与本项目的 PBS 配置差异盘点

核对范围：截至2026-12-27的PVE官方PBS存储插件、vzdump/pvesm文档、PBS客户端文档，以及本项目081feb1。这里的“PVE支持”不代表用户每台PVE已启用，也不把PVE集群专用参数直接移植到文件备份客户端。

### 10.1 值得后续引入的通用能力

| 配置/能力 | PVE入口或参数 | 当前项目 | 与当前文件备份的关系 |
| --- | --- | --- | --- |
| 保留规则 | `prune-backups`、keep-last/hourly/daily/weekly/monthly/yearly | 尚未接入；本稿覆盖 | 优先完成本轮；任务成功后调用原生prune |
| 传输/I/O限速 | 任务`bwlimit` | 没有配置入口 | 通用；PBS CLI有`--rate/--burst`，需区分PVE KiB/s与CLI字节单位，不能原样混用数值 |
| 文件/目录排除 | CT任务`exclude-path`、`stdexcludes` | 用户不能自定义；容器mount只是来源边界 | 适合文件备份；应以共享内路径为边界定义规则，不能照搬CT根目录或排除VM参数 |
| 快照备注与模板 | `notes-template`，快照notes | 任务名仅本地显示，无远端备注管理 | 适合记录主机、任务、来源和执行信息；不把路径/凭据不加区分写进PBS |
| 新快照保护、手动切换保护 | `protected`，PBS保护接口 | 能读保护标记并阻止删除，但不能设置/解除 | 已有部分基础；需单独设计权限、确认及与prune共存 |
| 受保护快照数量限制 | 存储`max-protected-backups` | 没有 | PVE自身的每guest管理限制，不是PBS统一强制配额；本项目可设计每任务限制但不能伪称服务端硬限制 |
| 客户端加密与密钥管理 | PBS存储`encryption-key` | 明确使用`--crypt-mode none` | 适用，但须一起设计私钥持久化、导出、恢复与遗失处理，不能只有一个开关 |
| 主恢复公钥 | `master-pubkey` | 没有 | 依赖客户端加密；使用标准工具管理密钥，不新增密码学实现 |
| 文件变化检测模式 | CT任务`pbs-change-detection-mode` | 未指定，固定CLI默认legacy | CLI4.0.11具备data/metadata/legacy；涉及性能、漏检假设、归档与后续恢复兼容，需独立验收 |
| 文件条目规模限制 | `performance: pbs-entries-max` | 未指定，使用CLI默认值 | CLI的entries-max可配置；区别于VM max-workers，重点是大目录树内存/规模约束 |
| 成功/失败通知 | PVE通知系统及任务通知模式 | 仅页面和运行记录 | 适合无人值守，需把“备份成功但清理失败”纳入事件；不是PBS CLI的通知参数 |
| 备份前后Hook | 任务`script` | 没有 | 可用于应用一致性，但容器内命令/授权/超时边界须独立设计，不能开放任意宿主命令 |
| 离线后补跑计划 | PVE计划`repeat-missed` | 当前明确不补跑 | 调度编排能力，适用但非PBS参数；需明确重启补跑、排队及deadline语义 |
| 禁用目标 | PBS存储`disable` | 可停任务计划，但无目标禁用开关 | 可考虑；影响引用任务和待执行请求，不能等同删除目标或凭据 |

本轮外后续顺序建议：先限速、排除、备注与保护，再单独设计加密/密钥恢复；变化检测、通知和Hook按使用场景推进。此顺序为建议，不是用户已批准的开发范围。

### 10.2 已支持或不应算作缺口

- 当前已经支持服务器、端口、Datastore、命名空间、密码/API Token、CA或指纹验证、任务计划、超时与同任务冲突、远端快照查询、单快照删除和新目录恢复。保留策略不足不代表这些PBS连接能力也缺失。
- PVE的snapshot/stop/suspend备份模式、QEMU guest agent冻结、VM dirty bitmap、fleecing、VM max-workers、集群nodes/pool/guest选择与live restore针对VM/CT生命周期，不作为本文件备份项目可直接添加的PBS选项。
- vzdump的gzip/lzo/zstd/pigz归档设置主要属于传统dump归档，不能当成PBS文件备份的同名压缩开关。
- PBS服务端GC、Verify、Sync、ACL和原生Prune Job是服务端管理能力；不因为当前UI没有就归类成“PVE客户端支持而本项目漏做”。此稿不代替管理员配置这些服务端任务。

## 11. 参考资料

1. [PBS客户端Prune与保留规则](https://pbs.proxmox.com/docs/backup-client.html#pruning-and-removing-backups)。
2. [PBS原生CLI参数](https://pbs.proxmox.com/docs/proxmox-backup-client/man1.html)，同时以实际锁定4.0.11的help为兼容验收依据。
3. [PBS Prune与GC关系](https://pbs.proxmox.com/docs/maintenance.html)。
4. [PVE官方PBS插件prune_backups](https://github.com/proxmox/pve-storage/blob/master/src/PVE/Storage/PBSPlugin.pm#L398)。
5. [PVE PBS存储配置](https://github.com/proxmox/pve-docs/blob/master/pve-storage-pbs.adoc)。
6. [PVE vzdump参数](https://github.com/proxmox/pve-docs/blob/master/generated/vzdump.1-synopsis.adoc)。
7. [PVE pvesm参数及保护快照限制](https://github.com/proxmox/pve-docs/blob/master/generated/pvesm.1-synopsis.adoc)。
8. [PVE备份计划、保护及保留说明](https://github.com/proxmox/pve-docs/blob/master/vzdump.adoc)。
9. [PBS权限及Token交集](https://pbs.proxmox.com/docs/user-management.html#access-control)。

引用的在线文档可能比固定CLI新，任何新增参数须以镜像内4.0.11实测确认。本稿阶段没有实际调用prune。
