# 本机移植验收记录

日期：2026-12-26。原项目基线：`4cba8d1d06b188ad312ae096d415731d1d0bc3db`，174 个原跟踪文件。

## 已完成的实际验证

- 本机构建生产镜像 `proxmox-backup:local`，linux/amd64，包含 Node 22.24.0 与固定 PBS CLI 4.0.11-1；CLI 包及二进制 SHA-256 与锁定文件一致。
- 原文件路径、执行位和内容摘要全部一致；Git 原样导入基线为 `6d13f4b`，之后改动均在 docker/。
- 本机 macOS 源项目回归：335 PASS，147 Linux 平台条件 SKIP，0 FAIL（当时新增适配测试为3项）。
- Linux 容器适配测试：7 PASS，0 FAIL，0 SKIP，涵盖真实 Unix socket、挂载权限、代理身份头覆盖、原 API、数据库独占及启停。
- 本机完整 x86 Linux 虚拟机中的独立真实 PBS：完成连接测试、真实备份、快照查询和跨文件系统恢复；文本、二进制、中文路径三类文件 SHA-256 一致。
- 同名恢复返回 target_exists，原文件内容不变；本次恢复未留下私有暂存目录。
- 实际 Cron 每15秒触发真实 PBS 备份，运行记录包含 scheduledAt、triggerKey 和执行 UID；验收后关闭该计划。
- 真实重建应用容器后，目标、凭据、任务、稳定 share id、运行记录保留；使用保留的凭据再次备份成功。
- 正常停止应用后退出码为0。

## 本机环境与验证边界

宿主为 Apple Silicon，原有 Colima Docker 使用 ARM Linux。它的 amd64 用户态仿真对 PR_SET_CHILD_SUBREAPER 返回 EINVAL，因此原监管器无法启动。该结果用独立最小 C 程序复现，没有通过改动原监管器、关闭隔离或提高应用权限来规避。

真实 PBS 闭环改在本机完整 x86 Linux 内核虚拟机完成，Docker 仅监听 Unix socket，通过专用 SSH 密钥转发到当前用户可访问的本地 Unix socket。没有安装 fnOS、连接用户 PBS、部署真实设备或推送镜像。

Docker 29 保存、Docker 26 加载镜像后 config 归一化使 image ID 改变；两个引擎中的生产镜像全部 RootFS diff ID 完全相同，核心源码及 CLI 内容核对独立于 image ID。

完整 x86 仿真下的原回归正在汇总，已观察到与1秒执行预算和性能阈值相关的失败，不将这轮写为全绿。为区分源码行为与全系统仿真性能，补充使用原生 CPU 的 Linux 源码测试镜像；它使用原项目合成 CLI 夹具，不是生产镜像，也不代表原生 ARM PBS CLI 支持。最终统计将在汇总后更新。

## 复现入口

- 原文件核对：`node docker/verify-upstream.mjs`。
- 生产构建：`node docker/build.mjs -t proxmox-backup:local`。
- 完整 Linux amd64 验收：`bash docker/check.sh`；测试使用独立数据卷和本机真实 PBS。
- 原生 CPU 源码测试镜像：`docker/source-tests.Dockerfile`；与生产镜像区分，供本机原回归验证。

所有上述源码测试与功能验收均未修改原项目的文件内容或相对位置。第一版制品支持 linux/amd64；尚不声称生产镜像原生支持 ARM 或所有历史 Linux 内核。
