# 北极星工作台

在 Windows 版 VS Code 里浏览和编辑北京大学北极星的远程文件，同时使用集群的 Linux 终端。工作台是一个独立的非官方扩展，适用于已有北极星访问权限的用户。

**[下载 v2.2.0 Windows 安装包](./releases/polaris-workbench-2.2.0-windows.zip?raw=1)** · [版本更新](./CHANGELOG.md) · [常见问题](#常见问题) · [SHA-256 校验值](./releases/SHA256SUMS.txt)

v2.2.0 已在 Windows 上连接真实北极星集群，验证了沿用已有 SSH 配置、展开远程主目录和在 Linux 终端执行命令。远端临时目录的改名和清理都能通过自动刷新显示在文件树中。

## 第一次打开

1. 按平台要求接入北极星网络，确认电脑已安装 **VS Code 桌面版**和 **Windows OpenSSH 客户端**。安装方法见[环境准备](#1-准备账号网络和软件)。
2. 将 ZIP 解压到单独的文件夹，双击 **`Open-Polaris.cmd`**。它会安装随包的 VS Code 扩展并打开工作区。也可以[手动安装 VSIX](#4-手动安装扩展和工作区)。
3. 核对工作区来源，信任后会自动打开向导。
   - **已有 SSH 配置**。从列表选平时 `ssh` 后面输入的北极星别名。核对显示的主机、端口和用户名后，点「使用此配置」。别名不在列表时选「输入其他 SSH 别名」。
   - **首次配置 SSH**。选择「新建工作台连接」或直接填写两项。堡垒机 IPv4 地址默认是 `10.100.1.89`。用户名按 `登录账号/登录节点IP/系统账号` 填写，保留两条斜杠。[北极星堡垒机操作指南](https://www.aais.pku.edu.cn/clshpc/info/1042/3011.htm)
4. 新建连接遇到未知主机时，向管理员核对显示的指纹，确认一致后再继续。沿用别名时，若系统 SSH 提示主机还未信任，用 PowerShell 运行 `ssh 你的别名`，核对指纹后再回到工作台。按提示完成认证后，左侧展开「北极星 · 远程主目录」，下方会打开 Linux 终端。

工作台沿用别名时会引用原来的 SSH 配置，端口、私钥和跳板机仍由 OpenSSH 读取。列表也可以读取 VS Code 用户设置中的自定义 `remote.SSH.configFile`。取消向导后可点 **「连接北极星」**继续。已用过工作台的用户要换到现有配置，先断开文件连接，再从「查看 → 命令面板」运行 **「北极星: 配置连接」**，选择需要的别名。

## 配置与使用详解

1. [准备账号、网络和软件](#1-准备账号网络和软件)
2. [可选的手动 SSH 配置](#2-可选的手动-ssh-配置)
3. [用 PowerShell 排查登录](#3-用-powershell-排查登录)
4. [手动安装扩展和工作区](#4-手动安装扩展和工作区)
5. [连接文件树和 Linux 终端](#5-连接文件树和-linux-终端)
6. [编辑、刷新和传输文件](#6-编辑刷新和传输文件)

[遇到报错时按现象排查](#常见问题)

## 1. 准备账号、网络和软件

### 找齐四项登录信息

从平台开通通知、堡垒机的「工作台 → 资产访问」或课题组联系人处核对下表。若只有校园网账号，先向课题组联系人或北极星管理员确认账号开通和设备绑定。北极星的个人登录账号和集群的 Linux 系统账号可以是两个不同的名字。[北极星账号使用说明](https://www.aais.pku.edu.cn/clshpc/info/1041/1074.htm) · [堡垒机操作指南](https://www.aais.pku.edu.cn/clshpc/info/1042/3011.htm)

| 信息 | 怎么识别 | 填在哪里 |
| --- | --- | --- |
| 堡垒机 IPv4 地址 | SSH 首先连接的平台入口。本教程使用官方指南中的 `10.100.1.89`。如果平台给你另一个入口，用平台提供的地址 | `HostName` |
| 堡垒机登录账号 | 通过堡垒机认证的个人账号 | `User` 的第一段 |
| 登录节点 IP | 你在堡垒机里选中的、获准访问的登录节点的 IPv4 地址 | `User` 的第二段 |
| 系统账号 | 在该节点上选择的 Linux 账号。登录后运行 `whoami` 会显示这个名字 | `User` 的第三段 |

### 接入北极星网络

按北极星平台的登录指南接入相应网络或 VPN。需要 VPN 时，在 Windows 上连好平台要求的客户端和入口，再继续 PowerShell 测试。网页能打开时，也以第 3 步的 SSH 结果来确认本机是否能访问节点。[北极星平台登录流程](https://www.aais.pku.edu.cn/clshpc/info/1042/1139.htm)

### 检查 Windows 软件

- 安装 **VS Code 桌面版 1.95 或更高版本**。已安装的用户可以打开「帮助 → 关于」查看版本。[下载 VS Code](https://code.visualstudio.com/download)
- 从 Windows 开始菜单打开 **PowerShell**，运行下面的命令。看到 `OpenSSH_for_Windows` 和版本号即可继续。如果提示找不到文件，在 Windows 设置中搜索「可选功能」，添加 **OpenSSH 客户端**，重新打开 PowerShell 再试。[微软 OpenSSH 客户端安装说明](https://learn.microsoft.com/zh-cn/windows-server/administration/openssh/openssh_install_firstuse)
- 「系统 SSH」需要输入密码或密钥口令时，安装 **Git for Windows**。保留默认安装位置，工作台会用其中的组件显示登录弹窗。[下载 Git for Windows](https://gitforwindows.org/)

```powershell
& "$env:WINDIR\System32\OpenSSH\ssh.exe" -V
```

## 2. 可选的手动 SSH 配置

希望同时使用 PowerShell 的 `ssh pku-polaris`，或希望手动维护配置，可以按本节设置 Windows OpenSSH。工作台向导填写的地址和用户名仅供工作台使用。已有手动配置的用户可以直接用第 3 步检查。

### 打开自己的 config 文件

在 **Windows PowerShell** 中逐行执行下列命令。它会创建缺少的目录或文件，然后用记事本打开配置。已有内容会保留。

```powershell
$polarisSshDir = Join-Path $env:USERPROFILE '.ssh'
$polarisConfig = Join-Path $polarisSshDir 'config'
New-Item -ItemType Directory -Path $polarisSshDir -Force | Out-Null
if (-not (Test-Path -LiteralPath $polarisConfig)) {
    New-Item -ItemType File -Path $polarisConfig | Out-Null
}
notepad.exe $polarisConfig
```

这个文件的完整位置是 `%USERPROFILE%\.ssh\config`。文件名是 **`config`**，没有 `.txt` 后缀。用记事本直接按 Ctrl+S 保存即可。

### 添加 pku-polaris 配置段

把下面这段放进 `config`，再替换 `User` 行的三个占位符。若已有 `Host pku-polaris`，直接修改原段。若文件里有 `Host *` 通用设置，将北极星配置段放在它前面。

```sshconfig
Host pku-polaris
    HostName 10.100.1.89
    Port 22
    User <登录账号>/<登录节点IP>/<系统账号>
    ServerAliveInterval 45
    ServerAliveCountMax 3
    ForwardAgent no
    ForwardX11 no
    ClearAllForwardings yes
```

- **`Host` 是以后用来登录的别名**。示例用 `pku-polaris`。已有其他名字时，可以用原名并在工作台向导中选择它。
- **`HostName` 填堡垒机的地址**。自己的登录节点 IP 填在 `User` 中间。这里的地址和三段式写法来自北极星官方指南。[北极星堡垒机操作指南](https://www.aais.pku.edu.cn/clshpc/info/1042/3011.htm)
- **`User` 保留两条半角斜杠 `/`**，去掉占位符两侧的尖括号。三段之间不加空格。形状类似 `User example_login/192.0.2.24/example_hpc`，里面的账号和节点 IP 都是示例。
- 密码和动态码在登录时输入。请勿把它们填进配置文件。

安装包里的 `ssh-config.example` 可作为抄写模板。最终保存给 SSH 使用的文件是个人目录下的 `.ssh\config`。

## 3. 用 PowerShell 排查登录

先检查 OpenSSH 是否读到了正确的配置。此命令只解析本机配置。

```powershell
ssh -G -T pku-polaris | Select-String '^(hostname|port|user)\s'
```

核对输出中的 `hostname` 是堡垒机 IP，`port` 是 `22`，`user` 是刚填好的三段式账号。若 `hostname` 仍显示 `pku-polaris`，回到第 2 步检查文件名、目录和 `Host` 拼写。

然后真正登录。

```powershell
ssh pku-polaris
```

1. **看到首次连接的指纹提示**时，向北极星管理员核对指纹。一致后再输入 `yes`，OpenSSH 会将记录保存到 `.ssh\known_hosts`。
2. **看到密码提示**时，按平台当前要求认证。北极星的登录流程中，单个 SSH 密码提示可能要求把静态密码、一个半角空格和当次动态码输入在同一行。若客户端分开询问，就按提示分别输入。PowerShell 的密码输入通常不显示字符，输完按 Enter。[北极星平台登录流程](https://www.aais.pku.edu.cn/clshpc/info/1042/1139.htm)
3. **进入 Linux 提示符**后，在远端执行下面三条命令。节点名、系统账号和目录都符合预期，就可以继续安装工作台。

```bash
hostname
whoami
pwd
```

输入 `exit` 退出本次测试，终端会回到 `PS ...>`。若此处还进不了远端，先按[常见问题](#常见问题)检查网络和认证。

## 4. 手动安装扩展和工作区

### 从 VSIX 安装

1. 下载 ZIP，在 Windows 资源管理器右键选择「全部解压缩」，记住解压的位置。[下载 v2.2.0 Windows 安装包](./releases/polaris-workbench-2.2.0-windows.zip?raw=1)
2. 打开本机 VS Code，点击左侧四方块的「扩展」图标，或按 **Ctrl+Shift+X**。
3. 点扩展面板右上角的 **「…」→「从 VSIX 安装…」**，选中刚解压出来的 `polaris-files-2.2.0.vsix`。[VS Code 官方 VSIX 安装说明](https://code.visualstudio.com/docs/configure/extensions/extension-marketplace#_install-from-a-vsix)
4. 安装结束后，扩展列表里应出现 **「北极星工作台」**。如果提示重载窗口，点「重载」。

### 打开随包工作区

在 VS Code 顶部点 **「文件 → 从文件打开工作区…」**，选择解压目录里的 `北极星工作台.code-workspace`。若出现「工作区信任」对话框，先核对这是刚解压的工作区，再决定是否信任。受限模式会停在连接前。

确认打开后，点击最左边的 **「资源管理器」**图标，也可按 **Ctrl+Shift+E**。应当能看到 **「北极星 · 远程主目录」**。连接前它可能是空的。

## 5. 连接文件树和 Linux 终端

### 直接连接

1. 点击左下角状态栏的 **「连接北极星」**，在 VS Code 顶部认证框核对地址，按提示输入密码或动态码。
2. 左下角显示 **「北极星 · 已连接」** 后，点击左侧「北极星 · 远程主目录」前的小三角展开目录。
3. 成功时，下方会自动打开 **「北极星 Linux」** 终端。运行 `hostname` 或 `pwd`，即可确认命令在远端执行。关闭终端后可以点左下角「终端」重新打开。

通过向导新建的连接会尝试共用一次 SSH 认证。沿用现有别名的连接使用系统 SSH，文件树和 Linux 终端可能分别要求认证。

### 切换到系统 SSH

PowerShell 能登录，而上面的共享连接认证失败时，可以让工作台使用同一套 Windows OpenSSH 客户端。

1. 点击 **「查看 → 命令面板…」**，也可以先点编辑区再按 **F1**。
2. 如果文件树当前已连接，先运行「北极星: 断开文件连接」，再打开命令面板。
3. 搜索 **「使用系统 SSH 连接」**，选中带「北极星」前缀的命令。
4. 按 Git for Windows/OpenSSH 弹窗的提示完成文件认证。文件树连好后，独立的 Linux 终端可能再要求认证一次。

共享模式使用向导新建的配置，适用于堡垒机 IPv4、22 端口和密码或交互式认证。需要代理跳转或自定义密钥时，在向导里选择现有 SSH 别名。系统 SSH 使用现有密钥可直接认证，需要开启密码或密钥口令提示时请安装 Git for Windows。文件树还需要服务器允许工作台打开文件服务。

## 6. 编辑、刷新和传输文件

| 要做的事 | 在哪里操作 |
| --- | --- |
| 编辑远端文件 | 在「北极星 · 远程主目录」展开文件夹，点开文件，按 **Ctrl+S** 写回北极星 |
| 刷新文件树 | 已连接时默认每 **8 秒**刷新。也可点击资源管理器顶部 **↻**，或点击左下角 **「北极星 · 已连接」** |
| 回到 Linux 终端 | 点击左下角 **「终端」**。点终端面板的 `+` 通常会新建本机 PowerShell |
| 同时看本机项目 | 点击 **「本地文件夹」**，选择电脑上的任意项目目录。这个根目录里的文件继续保存在本机 |
| 下载一份到电脑 | 右键远端文件 → **「下载到本机…」**，选择保存位置和文件名 |
| 上传一个新文件 | 右键目标远端目录 → **「上传到此目录…」**，选择本机文件 |
| 打开其他有权限的远端目录 | 从「查看 → 命令面板」运行 **「北极星: 添加远程目录」**，输入以 `/` 开头的远端路径 |

远端和本机目录分别保存，工作台不会在它们之间自动同步。单文件编辑和内置传输支持最多 **16 MiB**。遇到保存冲突时，先把未保存内容另存一份，再重新打开远端版本并比对。

要调整自动刷新间隔，按 **Ctrl+,** 打开 VS Code 设置，搜索 **`@id:polarisFiles.refreshInterval`**。单位为秒，默认 `8`，填 `0` 可关闭自动刷新。修改后即时生效。

## 常见问题

| 看到的现象 | 处理方法 |
| --- | --- |
| 启动文件找不到 VS Code，或安装失败 | 先解压完整的 ZIP。已装在自定义路径时，按第 4 步在 VS Code 内手动安装 VSIX，再打开随包工作区 |
| 关闭了向导，或地址、用户名填错 | 点「连接北极星」可重新进入未完成的向导。已保存时，运行「北极星: 配置连接」修改 |
| `Could not resolve hostname pku-polaris` | 用 `ssh -G -T pku-polaris` 检查别名是否生效，确认文件是 `.ssh\config`，且没有保存成 `config.txt` |
| `Connection timed out` 或 `No route to host` | 核对平台要求的 VPN、实际堡垒机地址和端口。可在 PowerShell 执行 `Test-NetConnection 10.100.1.89 -Port 22`，有其他入口时把地址换掉。若 `TcpTestSucceeded` 为 `False`，先处理网络连通性 |
| 输入密码后反复提示，或出现 `Permission denied` | 依次核对登录账号、节点权限、系统账号、静态密码与当次动态码，并按平台要求完成设备绑定。已做手动 SSH 配置时，可在 PowerShell 单独试 `ssh pku-polaris` |
| 使用系统 SSH 时停在认证阶段，但没看到密码框 | 查看任务栏或按 Alt+Tab 找到 OpenSSH 或 Git 的登录弹窗。文件树连上后，Linux 终端有时会单独提示认证 |
| `Host key verification failed` 或出现主机密钥变动警告 | 停下来向管理员核对主机指纹。核实后按平台指引处理对应的 `known_hosts` 记录 |
| PowerShell 正常，Remote - SSH 报 `dynamic port forwarding` 或 `administratively prohibited` | Remote - SSH 需要额外的转发通道，普通 SSH 登录成功仅说明登录路径可用。回到本机 VS Code，打开本教程的 `.code-workspace`，从状态栏进入工作台。若平台明确拒绝工作台的文件服务，请向管理员核实权限 |
| 工作台提示未收到 SFTP 应答 | 先用系统 SSH 方式重试，并留意独立认证弹窗。认证完成仍收不到文件服务响应时，可先使用官方堡垒机的「文件传输」，并向管理员确认该节点支持的文件访问方式 |
| 左边只有「远程资源管理器」，看不到文件树 | 点最左边的 **「资源管理器」**图标，确认打开的是 `北极星工作台.code-workspace`。若显示「北极星 · 受限」，核对工作区后处理信任提示 |
| Ctrl+Shift+P 没反应 | 从菜单打开 **「查看 → 命令面板…」**。如果只要刷新，直接点文件树上方的 **↻** |
| 终端是 `PS ...>` 或显示「install - 本地」 | 这里运行的是本机终端或安装过程。连接完成后点左下角「终端」，用 `hostname` 和 `pwd` 确认进入集群 |
| 终端运行 `rm test.txt` 报 `No such file or directory` | 先用 `pwd` 看当前目录，再按文件树核对完整路径。若文件在主目录的 `demo` 子目录，应先用 `ls -l -- "$HOME/demo/test.txt"` 核对。确认要删时，用 `rm -i -- "$HOME/demo/test.txt"`，按提示确认后刷新文件树 |

工作台的文件树暂未开放远端删除。需要向平台求助时，提供到达的步骤、具体报错、是否已连接 VPN 和软件版本。公开截图中请遮住账户信息、个人路径及认证内容。[北极星平台联系方式](https://www.aais.pku.edu.cn/clshpc/lxwm.htm)

## 从源码构建

使用 Windows、Node.js 22 或 24、npm 和 PowerShell 7。在仓库根目录运行下列命令。

```powershell
npm ci --omit=optional --ignore-scripts
npm run build
```

`dist/` 下会生成 VSIX、Windows 下载包和 SHA-256 校验文件。运行 `npm test` 需要本机有 Windows OpenSSH 的 `sftp-server.exe`。测试使用临时目录和本地回环地址，无需集群账号。

- `extension.js` 注册命令、状态栏和系统 SSH 连接。
- `provider.js` 将远端目录接入 VS Code 资源管理器。
- `shared.js` 管理共享 SSH 连接和交互式终端。
- `sftp.js` 处理文件读写、保存前检查和临时文件替换。
- `templates/` 存放工作区模板和 SSH 示例。

下载包中的第三方依赖许可也可以在仓库里查看。[THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)
