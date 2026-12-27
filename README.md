# Proxmox Backup Docker 版

[简介](#简介) · [快速启动](#快速启动) · [用户手册](#用户手册) · [开发者手册](#开发者手册)

## 简介

通过 Docker 在 Linux 上使用 Proxmox Backup Server（PBS）图形客户端：管理备份目标与凭据、手动或定时备份文件、查询快照、恢复到新目录，以及查看任务和执行记录。开发、测试和运行均不依赖 fnOS。

- 镜像：`ghcr.io/timandes/proxmox-backup`，支持匿名拉取，当前生产架构为 **linux/amd64**。
- `latest` 跟随最近成功验收的 `main`；固定版本可使用 `0.2.2` 等标签。
- 容器内已包含 Node.js 22、PBS CLI 4.0.11-1、原前端、原生辅助程序和 tini。宿主只需 Docker；使用 Compose 时另需 Docker Compose。
- 应用不设置登录、内置用户或密码。访问入口即可管理全部功能；PBS 目标仍需配置自己的 API Token 或用户凭据。
- 支持文件备份与恢复；恢复目标必须是新目录。当前不提供覆盖恢复、保留清理、VM 备份或客户端备份加密。

源码仓库：[Timandes/proxmox-backup](https://github.com/Timandes/proxmox-backup)。上游业务代码及相对路径保持原样；根 README 是使用者明确允许的项目文档例外。容器适配集中在 `docker/`，GitHub 工作流位于 `.github/workflows/docker.yml`。上游文案中的“飞牛共享授权”在容器部署中对应目录挂载与文件权限。

## 快速启动

以下示例使用非 root 的数字 UID/GID `1000:1000`。请替换为有权读取来源目录、写入恢复目录的实际身份，并将 `/srv/documents` 替换为已经存在的备份来源目录。

### 1. 准备应用数据与恢复目录

```sh
sudo install -d -o 1000 -g 1000 -m 0700 /srv/proxmox-backup/data
sudo install -d -o 1000 -g 1000 -m 0755 /srv/proxmox-backup/restore
```

应用数据、备份来源、恢复目的地须彼此分离；不要将包含应用数据的父目录挂成来源。

### 2. 启动容器

```sh
docker run -d \
  --name proxmox-backup \
  --restart unless-stopped \
  --stop-timeout 45 \
  --user 1000:1000 \
  -p 127.0.0.1:4173:4173 \
  --mount type=bind,src=/srv/proxmox-backup/data,dst=/data \
  --mount type=bind,src=/srv/documents,dst=/shares/documents,readonly \
  --mount type=bind,src=/srv/proxmox-backup/restore,dst=/shares/restore \
  ghcr.io/timandes/proxmox-backup:0.2.2
```

镜像自带 init，直接 `docker run` 无需额外 `--init`。`--mount` 指定的宿主目录必须已存在。

### 3. 打开界面并创建任务

访问 [http://127.0.0.1:4173/app/proxmox-backup/](http://127.0.0.1:4173/app/proxmox-backup/)。

1. 在“备份目标”中填写 PBS 服务器、Datastore、命名空间及认证信息，测试连接后保存。
2. 创建备份任务，选择 `documents` 共享及要备份的相对路径，执行一次手动备份。
3. 在运行记录中确认成功后，再设置每日、每周、每月或 Cron 计划。
4. 从快照创建恢复任务，选择 `restore` 共享下尚不存在的新目录。

示例只监听宿主回环地址。在 NAS 或其他服务器上使用时，可将端口映射中的 `127.0.0.1` 改成宿主的局域网 IP，然后通过该 IP 访问。需要登录控制或 HTTPS 时，在部署环境的外部代理中配置。

## 用户手册

### 使用 Docker Compose

克隆仓库后，在项目根目录准备 `.env`，填写本机实际路径与数字身份。该文件已被 Git 忽略。

```dotenv
PB_IMAGE=ghcr.io/timandes/proxmox-backup:0.2.2
PB_UID=1000
PB_GID=1000
PB_DATA_PATH=/srv/proxmox-backup/data
PB_SOURCE_PATH=/srv/documents
PB_RESTORE_PATH=/srv/proxmox-backup/restore
PB_BIND_ADDRESS=127.0.0.1
PB_HOST_PORT=4173
```

```sh
docker compose --env-file .env -f docker/compose.yaml up -d --no-build --pull always
```

| 参数 | 默认值 | 含义 |
| --- | --- | --- |
| `PB_IMAGE` | `proxmox-backup:local` | 本地或 GHCR 镜像 |
| `PB_UID` / `PB_GID` | `1000` / `1000` | 容器的非 root 数字身份 |
| `PB_DATA_PATH` | `/srv/proxmox-backup/data` | 配置、PBS 凭据、任务及运行记录 |
| `PB_SOURCE_PATH` | `/srv/proxmox-backup/source` | 已存在的备份来源，只读挂载 |
| `PB_RESTORE_PATH` | `/srv/proxmox-backup/restore` | 已存在的恢复目的地，可写挂载 |
| `PB_BIND_ADDRESS` | `127.0.0.1` | 宿主监听地址 |
| `PB_HOST_PORT` | `4173` | 宿主访问端口 |

后续执行 Compose 时继续使用同一份 `.env`。示例使用 `create_host_path: false`，路径写错时会明确失败，不自动创建空目录。

### 目录挂载与文件权限

| 容器路径 | 用途 | 权限要求 |
| --- | --- | --- |
| `/data` | 应用私有数据库、配置、凭据、任务、运行记录与暂存 | 运行 UID/GID 可写，目录模式 `0700` |
| `/shares/<名称>` | 界面中可选的共享目录 | 来源至少可读、可进入；恢复位置还需可写 |
| PBS Datastore | 保存真正的备份内容 | 由 PBS 目标凭据及服务端 ACL 决定 |

`/shares/<名称>` 是容器运行时的挂载约定，与源码路径无关。直接挂在 `/shares` 下的目录会出现在共享列表中，无需额外授权 JSON。

```yaml
volumes:
  - type: bind
    source: /srv/documents
    target: /shares/documents
    read_only: true
    bind:
      create_host_path: false
  - type: bind
    source: /srv/restore
    target: /shares/restore
    bind:
      create_host_path: false
```

容器 UID/GID 必须具有实际文件权限；应用不递归修改宿主来源或恢复目录的属主。只读挂载可用于备份，可写挂载才可接收恢复。每次操作都会重新核对挂载、权限、链接及路径边界；恢复不覆盖已有目录。

`/data` 不作为共享目录显示，也不能通过别名、父目录或嵌套挂载混入共享。不要把 `/srv` 等包含应用数据的父目录整体挂成来源。

### PBS 目标与凭据

目标支持 API Token 或 PBS 用户凭据；任务引用已保存的目标。编辑目标时可以保留或更换凭据，有任务引用的目标不能直接删除。

TLS 使用系统 CA，或独立核对后的 SHA-256 证书指纹；不提供跳过验证选项。连接测试只证明当前目标可查询，仍需通过实际任务验证写入或恢复权限。

凭据沿用原应用的私有明文 SQLite 存储方式，API 不回显秘密。`/data` 的访问权限应只授予应用运行身份及需要管理该目录的管理员。

### 定时执行与恢复

- 计划支持每日、每周、每月指定日期、月底及五段/六段 Cron，使用 IANA 时区并预览未来执行时间。
- 定时并发默认 2，可设置为 1–8；同任务冲突可跳过或替换旧执行。手动任务不占定时并发额度。
- 执行记录用于判断最终成功或失败；请求被受理不代表备份已经完成。
- 重启不补跑、不恢复等待项，也不自动重试中断任务。关闭计划不会停止已经开始的执行。
- 恢复必须选择可写共享下的新目录，支持跨文件系统；同名目录已存在时拒绝覆盖。

### 查看状态、更新与保留数据

```sh
docker compose --env-file .env -f docker/compose.yaml ps
docker compose --env-file .env -f docker/compose.yaml logs --tail=100 proxmox-backup
```

镜像健康检查访问 `/healthz`，同时检查原应用调度器的真实运行状态。

更新时先将 `.env` 中的 `PB_IMAGE` 改为所需版本，再执行：

```sh
docker compose --env-file .env -f docker/compose.yaml up -d --no-build --pull always
```

保留同一个 `/data`、数字 UID/GID 和 `/shares/<名称>` 路径，重建容器后即可保留目标、凭据、任务和历史。同一数据目录只允许一个实例使用。

停止或删除容器不会删除宿主挂载数据。备份应用配置时先停止服务，再复制完整数据目录，避免直接复制正在写入的 SQLite。数据库迁移可能是单向的，回退前须停服务并核对迁移副本及后续写入。

### 常见问题

| 现象 | 检查方向 |
| --- | --- |
| 共享列表为空 | 目录是否直接挂到 `/shares/<名称>`，运行 UID/GID 是否可读、可进入 |
| 备份失败或权限不足 | 宿主文件权限、只读来源挂载、PBS 目标权限及执行记录 |
| 无法选择恢复位置 | 目的共享是否可写，目的目录是否尚不存在 |
| 启动报目录重叠 | 来源是否包含 `/data` 对应的宿主目录或其别名 |
| 容器不健康 | 查看日志，核对数据目录权限、端口占用、CLI 和调度器状态 |
| Apple Silicon 上 amd64 仿真失败 | 使用完整 x86 Linux 内核虚拟机；部分用户态仿真缺少原程序需要的进程监管接口 |

## 开发者手册

### 源码结构与同步

上游基线和各文件摘要见 [upstream.json](docker/upstream.json)，容器设计见 [design.md](docker/design.md)，实际验收和环境限制见 [VALIDATION.md](docker/VALIDATION.md)。

原目录、前端、后台工作流、包文件及飞牛打包内容保持原样。根 `README.md` 为唯一明确允许的上游文件差异；其项目版本摘要记录在 `docker/upstream.json` 的 `readmeOverride` 中，原始 README 摘要仍保留在上游文件清单里。其余 173 个原文件继续严格核对。根 README 更新后，使用 `shasum -a 256 README.md` 获取摘要并更新 `readmeOverride.sha256`。后续可以按原相对路径在两个项目间同步修改；更新基线时同时更新 `docker/upstream.json` 中的提交、文件清单和摘要。校验不一致会明确失败，不会自动覆盖文件。

容器适配位于 `docker/`。私有 Unix socket 兼容服务回答原来的目录列表与路径权限请求；Node.js `node:http` 代理转发 Web 请求并注入固定运行身份。原前端仍保留部分飞牛授权文案。

### 本地构建

需要完整 Linux 内核支持原进程监管、pidfd 和原子文件发布接口。生产制品支持 `linux/amd64`；Apple Silicon 可通过本机完整 x86 Linux 虚拟机开发和验收。

在项目根目录使用支持 Dockerfile 专属忽略文件的 BuildKit：

```sh
docker build --platform linux/amd64 -f docker/Dockerfile -t proxmox-backup:local .
```

也可使用 Node.js 22 和 tar 执行白名单构建，兼容旧 Docker 构建器：

```sh
node docker/build.mjs -t proxmox-backup:local
```

构建核对原文件及官方 CLI 包的版本、架构和 SHA-256，不执行该 deb 的维护脚本。构建代理通过标准 `--build-arg http_proxy=... --build-arg https_proxy=...` 传入，运行容器不继承这些代理。

构建上下文由 `docker/upstream.json` 与 `docker/context-files.json` 逐项放行，排除 Git、本机依赖、私有配置、证据及 `docker/.local/`。增加适配文件时显式更新清单并生成忽略文件：

```sh
node docker/context.mjs
node docker/verify-upstream.mjs
node docker/check-image.mjs proxmox-backup:local
```

镜像核对涵盖当前可执行适配、构建与测试配置、原生程序及固定 CLI；人类说明文档不参与运行版本核对。

### 测试与验收

完整测试需要宿主 Node.js 22、tar、Docker 和 Compose：

```sh
bash docker/check.sh
```

测试使用隔离数据卷与一次性真实 PBS，不连接用户 PBS、不安装 fnOS、不发布宿主端口。覆盖原项目回归、原调度验收，以及真实 CLI 备份、快照、恢复 SHA-256、同名恢复拒绝、实际 Cron、容器重建持久化和正常退出；完成后清理本次测试容器及数据卷。

三个测试镜像已构建时可用 `bash docker/check.sh --no-build`。独立 Compose 可执行文件通过 `PB_COMPOSE=/absolute/path/docker-compose` 指定；`DOCKER_HOST` 可指向受控的本机完整 x86 Linux Docker socket。

单独执行源码回归：

```sh
node docker/build.mjs --target test -t proxmox-backup:test
docker run --rm --platform linux/amd64 --init --shm-size=256m \
  proxmox-backup:test npm test -- --test-concurrency=1
```

部分原测试有 1 秒预算或性能断言，完整 CPU 仿真可能超时。在 ARM 开发机上，可另外执行原生 CPU 源码回归：

```sh
docker build --platform linux/arm64 -f docker/source-tests.Dockerfile -t proxmox-backup:source-tests-native .
docker run --rm --platform linux/arm64 --init --shm-size=256m \
  proxmox-backup:source-tests-native npm test -- --test-concurrency=1
```

该补充镜像使用原合成 CLI 夹具，不是 ARM 生产制品；256 MiB 共享内存供原 65 MiB 跨文件系统用例使用。生产 amd64 制品仍须在完整 x86 Linux 内核上完成真实 PBS 闭环。

### GHCR 发布与版本规则

工作流：[Docker / GHCR](https://github.com/Timandes/proxmox-backup/actions/workflows/docker.yml)。

| 事件 | 行为 |
| --- | --- |
| 推送 `main` | 验收后发布 `ghcr.io/timandes/proxmox-backup:latest` |
| 推送 `v0.2.2` 等版本标签 | 验收后发布对应的 `0.2.2` 等镜像标签 |
| 推送 `v0.2.3-rc.1` 等预发布标签 | 发布对应预发布镜像，不更新 `latest` |
| 向 `main` 提交 PR | 构建与验收，不登录或推送 GHCR |
| 手动运行工作流 | 按所选 main 或版本引用构建发布 |

版本发布不更新 `latest`。容器版本独立于保留不变的原项目包版本；不要移动已发布标签。

工作流固定官方 Actions 提交，使用自动 `GITHUB_TOKEN` 与 `packages: write`，无需配置个人发布 Token。测试/生产镜像与隔离 PBS 构建完成，且 `docker/check.sh --no-build` 全部通过后，直接推送刚验收过的同一生产镜像。原上游 fnOS/FPK 工作流保留原文件，在本仓库设置中禁用。

自动发布验收必须实际推送分支和新版本标签，在运行记录中确认 `event=push`、提交 SHA 一致、验收与 GHCR 推送成功，再匿名核对镜像元数据。手动运行不能代替自动触发证据。GHCR package 的可见性需单独核对为 public。

### 许可证与对应源码

原创应用及本目录适配沿用 [Apache-2.0](LICENSE)。独立 PBS CLI 保留 AGPL-3.0-or-later 和依赖许可证，声明位于镜像 `/opt/pbs-client/usr/share/doc/proxmox-backup-client-static/`；二进制及源码对应关系见 [cli.lock.json](docker/cli.lock.json)。

固定 CLI 的上游提交为 `47eda6ec591aafceaf836e1f477c09e48c5b71c7`，可从 [Proxmox 官方对应提交](https://git.proxmox.com/?p=proxmox-backup.git;a=tree;h=47eda6ec591aafceaf836e1f477c09e48c5b71c7) 或 [源码归档](https://git.proxmox.com/?p=proxmox-backup.git;a=snapshot;h=47eda6ec591aafceaf836e1f477c09e48c5b71c7;sf=tgz) 获取，包含 Cargo 依赖定义和上游 Debian 构建材料。

应用与容器适配源码由当前公开 GitHub 仓库提供，镜像 `org.opencontainers.image.revision` 标识具体提交。Node.js、Debian 和 CLI 的依赖声明及许可证随各自组件保留；公开分发镜像时须提供对应源码、依赖及必要构建材料。
