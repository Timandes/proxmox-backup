# Proxmox Backup Docker 版

在通用 Linux 上通过容器使用原应用的 PBS 目标管理、手动备份、恢复、定时任务和运行记录。开发、构建、测试及运行均不需要 fnOS。

原项目 0.2.1 的全部 174 个跟踪文件保留原内容和相对路径，包括 README、package.json、前端、测试、飞牛脚本及文案。所有新增适配都在本目录；原文件清单与 SHA-256 位于 [upstream.json](upstream.json)，设计见 [design.md](design.md)。

## 环境

- Linux amd64 Docker Engine；使用 Compose 示例时需要 Docker Compose。
- 需要完整 Linux 内核提供原程序使用的子进程监管、pidfd 和原子文件发布接口。
- Apple Silicon 上仅使用 `--platform linux/amd64` 的用户态仿真可能不支持 `PR_SET_CHILD_SUBREAPER`；本机开发可使用完整的 x86 Linux 虚拟机运行 Docker。原代码不会为兼容仿真而关闭进程监管。
- 镜像内置 tini init、Node.js 22、生产 npm 依赖、原前端、四个原生辅助程序和固定 PBS CLI 4.0.11-1。宿主无需安装这些运行依赖；直接 docker run 无需另加 --init。

## GHCR 镜像与 CI

公开仓库为 [Timandes/proxmox-backup](https://github.com/Timandes/proxmox-backup)，Docker 发布工作流为 `.github/workflows/docker.yml`。原项目的文件仍全部保持不变；这一新增 GitHub 工作流是 `docker/` 以外唯一的容器适配入口。上游 fnOS/FPK 工作流保留原文件，在本仓库设置中禁用。

| 事件 | 发布镜像 |
| --- | --- |
| 推送 `main`，或在 `main` 手动运行 Docker 工作流 | `ghcr.io/timandes/proxmox-backup:latest` |
| 推送 `v0.2.1` 等版本标签 | `ghcr.io/timandes/proxmox-backup:0.2.1` |
| 推送 `v0.2.2-rc.1` 等预发布标签 | 对应预发布版本，不更新 `latest` |
| 向 `main` 提交 PR | 构建与验收，不登录或推送 GHCR |

版本标签不更新 `latest`；`latest` 始终代表最近成功验收的 `main` 构建。版本号独立于保留不变的原项目包版本，允许容器适配单独发布。使用受信任的不可变版本标签，不要移动已发布标签。

自动发布验收需要分别实际推送 `main` 和单个新版本标签，并在 Actions 运行记录中确认事件为 `push`、提交 SHA 与推送一致、完整验收及 GHCR 推送均成功。`workflow_dispatch` 只用于手动构建，不替代自动触发的验证。

工作流固定官方 Actions 提交、使用自动 `GITHUB_TOKEN` 与 `packages: write` 权限，无需配置个人 Token。先构建测试/生产镜像和隔离真实 PBS，再运行 `docker/check.sh --no-build`，全部通过后直接推送刚验收过的同一生产镜像。PR 不执行登录/发布。首次创建 GHCR package 后需要将 package 可见性设为 public，仓库公开不会自动改变 package 可见性。

直接使用已发布镜像时，在下方准备目录后运行：

```sh
PB_IMAGE=ghcr.io/timandes/proxmox-backup:latest \
PB_SOURCE_PATH=/srv/documents \
docker compose -f docker/compose.yaml up -d --no-build --pull always
```

固定版本时将 `latest` 替换成对应版本号。`PB_IMAGE` 不设置时保留本地构建镜像 `proxmox-backup:local`。

## 本地构建

从项目根目录使用支持 Dockerfile 专属忽略文件的 BuildKit：

```sh
docker build --platform linux/amd64 -f docker/Dockerfile -t proxmox-backup:local .
```

开发者也可用 Node.js 22 和 tar 执行白名单上下文构建。它只发送清单中的原文件和本目录新增文件，兼容旧 Docker 构建器，自动排除 Git、本机依赖、证据和 `docker/.local/`：

```sh
node docker/build.mjs -t proxmox-backup:local
```

构建会核对全部原文件，以及从 Proxmox 官方获取的 CLI 包版本、架构、包与二进制摘要；不会运行该 deb 的维护脚本。使用网络代理时按 Docker 标准传入 `--build-arg http_proxy=... --build-arg https_proxy=...`，运行容器不继承这些构建代理。

构建输入由 `docker/context-files.json` 与原文件清单逐项放行；三个 Dockerfile 的忽略文件默认拒绝其他文件。旧版构建器请使用上述 Node 构建入口。增加适配文件时显式更新清单，再运行 `node docker/context.mjs` 生成忽略文件，不要把整个 `docker/` 作为隐式允许范围。`node docker/check-image.mjs proxmox-backup:local` 可核对镜像中的当前运行代码、原文件、原生程序与 CLI，拒绝过期镜像；人类说明文档不参与运行代码版本核对。

## 启动

准备独立的应用数据目录与恢复目录。示例使用数字 UID/GID 1000；替换为有权读取来源文件、写入恢复位置的实际数字身份，不要使用 root。

```sh
sudo install -d -o 1000 -g 1000 -m 0700 /srv/proxmox-backup/data
sudo install -d -o 1000 -g 1000 -m 0755 /srv/proxmox-backup/restore
```

将下面的 `/srv/documents` 替换为已有备份来源目录，再启动：

```sh
PB_SOURCE_PATH=/srv/documents \
docker compose -f docker/compose.yaml up -d
```

访问 [http://127.0.0.1:4173/app/proxmox-backup/](http://127.0.0.1:4173/app/proxmox-backup/)。镜像没有应用登录、内置应用用户、密码文件或 PAM。PBS 目标仍按原功能配置 API Token 或 PBS 用户凭据。

Compose 可用环境变量：

| 变量 | 默认值 | 含义 |
| --- | --- | --- |
| `PB_UID` / `PB_GID` | `1000` / `1000` | 容器数字运行身份 |
| `PB_IMAGE` | `proxmox-backup:local` | 本地或 GHCR 镜像标签 |
| `PB_DATA_PATH` | `/srv/proxmox-backup/data` | 应用配置、凭据、任务和记录 |
| `PB_SOURCE_PATH` | `/srv/proxmox-backup/source` | 实际已存在的来源目录 |
| `PB_RESTORE_PATH` | `/srv/proxmox-backup/restore` | 实际已存在的恢复目录 |
| `PB_BIND_ADDRESS` | `127.0.0.1` | 宿主监听地址 |
| `PB_HOST_PORT` | `4173` | 宿主访问端口 |

这些是 Compose 启动参数，需要在每次运行 Compose 时保持相同，可通过自己维护的环境文件传入。所有目录必须已存在；`create_host_path: false` 防止路径写错时自动创建空目录。应用不递归修改来源或恢复目录的属主。

## 挂载如何对应原授权

`/shares/<名称>` 是容器运行时的挂载约定，与源码路径无关。直接挂载在 `/shares` 下的目录会自动出现在原界面的共享列表；不需要额外的授权 JSON。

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

只读来源可备份，可写目录可接收恢复。容器 UID/GID 还必须具备实际文件权限。原应用继续进行路径、链接、特殊文件与不覆盖检查；每次操作由适配服务重新查询挂载及权限。`/data` 不会作为共享目录显示。

宿主的来源、恢复目录必须与应用数据目录分离，不能把包含应用数据的父目录（例如 `/srv`）整体挂作共享。适配层还会根据 mountinfo 的设备和实际文件系统根检查别名、父子和嵌套挂载重叠，防止把私有凭据数据库与运行暂存当成来源。

原飞牛授权模块仍向私有 Unix socket 发送同样的两个请求：列出授权目录、检查路径权限。容器内兼容服务按 mount 回答；Node.js `node:http` 代理则转发 Web 请求并注入固定运行身份。原工作流、后台执行与前端文件均不修改，因此界面仍保留部分“飞牛授权”文案，在本部署中对应 Docker 挂载。

默认仅监听宿主回环地址。若改变监听地址，能够连接该端口的人即可使用全部应用功能。需要登录控制或 HTTPS 时可在部署环境的外部代理中配置，应用自身不管理账号。

## 数据与更新

`/data` 保存原 SQLite 数据库、PBS 凭据、任务、调度配置、运行记录及私有暂存；凭据仍沿用原应用的私有明文 SQLite 存储方式。备份内容位于 PBS，恢复内容位于用户指定的新目录。

更新镜像后，用相同 `/data`、数字 UID/GID 和 `/shares/<名称>` 路径重新创建容器即可保留配置与历史。一个数据目录只允许一个实例使用。变更运行 UID 或共享挂载路径会改变权限或任务引用，请保持稳定。

```sh
docker compose -f docker/compose.yaml down
# 重新构建镜像后，使用原来的环境变量启动
PB_SOURCE_PATH=/srv/documents docker compose -f docker/compose.yaml up -d
```

停止/删除容器不会执行原飞牛卸载脚本，也不会自动删除宿主挂载数据。备份应用配置时先停止容器，再复制完整数据目录，避免直接复制正在写入的 SQLite。

## 本机完整测试

测试使用隔离 Docker 数据卷和独立的真实 PBS 服务，不连接用户 PBS，不安装 fnOS，不发布网络端口。测试凭据仅供这个一次性 PBS 使用。

```sh
bash docker/check.sh
```

需要宿主 Node.js 22、tar、Docker 和 Compose。脚本构建测试、生产及 PBS 测试镜像，执行原项目完整回归与调度验收，再验证真实 CLI 备份、快照、恢复文件 SHA-256、同名恢复拒绝、实际 Cron、容器重建后的数据保留和正常退出。测试结束删除本次测试容器及数据卷。

已经构建好三个镜像时可运行 `bash docker/check.sh --no-build`。若使用独立 Compose 可执行文件，设置 `PB_COMPOSE=/absolute/path/docker-compose`；`DOCKER_HOST` 可指向本机完整 x86 Linux 虚拟机的受控 Docker socket。

单独执行：

```sh
node docker/verify-upstream.mjs
node docker/build.mjs --target test -t proxmox-backup:test
docker run --rm --platform linux/amd64 --init proxmox-backup:test npm test -- --test-concurrency=1
```

原回归含1秒预算和性能断言，完整 x86 CPU 仿真可能无法满足这些阈值。在 ARM 开发机上，可另外用原生 CPU 运行未修改的源码回归，生产 amd64 镜像的真实 PBS 闭环仍在完整 x86 Linux 内核验证：

```sh
docker build --platform linux/arm64 -f docker/source-tests.Dockerfile -t proxmox-backup:source-tests-native .
docker run --rm --platform linux/arm64 --init --shm-size=256m proxmox-backup:source-tests-native npm test -- --test-concurrency=1
```

该补充镜像使用原合成 CLI 夹具，不是 ARM 生产制品。`--shm-size=256m` 为原65MiB跨文件系统用例提供足够的独立文件系统空间。

实际完成的验证和环境限制见 [VALIDATION.md](VALIDATION.md)。

## 后续在两项目间同步

直接按原相对路径同步原项目修改，不需要移动或重排源码。更新上游基线时同步更新 `docker/upstream.json` 中的提交、文件清单和摘要；构建遇到不一致会明确失败，不会自动覆盖任何文件。容器适配单独在 `docker/` 维护。

## 许可证

原创应用及本目录适配沿用项目的 Apache-2.0。独立 PBS CLI 保留其 AGPL-3.0-or-later 和依赖许可证，镜像保留 `/opt/pbs-client/usr/share/doc/proxmox-backup-client-static/` 的上游声明，固定来源记录于 [cli.lock.json](cli.lock.json)。对应上游源提交为 `47eda6ec591aafceaf836e1f477c09e48c5b71c7`，上游源码入口见锁定文件；公开分发镜像时须随版本提供对应源码、依赖及必要构建材料，原应用 Apache 许可不替代这些义务。

当前固定 CLI 的源代码可从 [Proxmox 官方对应提交](https://git.proxmox.com/?p=proxmox-backup.git;a=tree;h=47eda6ec591aafceaf836e1f477c09e48c5b71c7) 或 [源码归档](https://git.proxmox.com/?p=proxmox-backup.git;a=snapshot;h=47eda6ec591aafceaf836e1f477c09e48c5b71c7;sf=tgz) 获取，其中保留 Cargo 依赖定义及上游 Debian 构建材料。应用及容器适配源码由当前公开 GitHub 仓库提供；镜像的 `org.opencontainers.image.revision` 标签标识具体提交，`docker/cli.lock.json` 标识二进制/源码对应关系。Node.js、Debian 和 CLI 的依赖声明及许可证仍随各自组件保留。
