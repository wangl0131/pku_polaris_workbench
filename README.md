北极星工作台

在 Windows 版 VS Code 里浏览和编辑北京大学北极星的远程文件，同时使用集群的 Linux 终端。工作台是一个独立的非官方扩展，适用于已有北极星访问权限的用户。

第一次使用，按以下顺序操作。已经能在 Windows PowerShell 里执行 `ssh pku-polaris` 并进入北极星的读者，可以从第 4 步开始。

1. [准备账号、网络和软件](#1-准备账号网络和软件)
2. [填写 Windows SSH 配置](#2-填写-windows-ssh-配置)
3. [在 PowerShell 验证登录](#3-在-powershell-验证登录)
4. [安装扩展并打开工作区](#4-安装扩展并打开工作区)
5. [连接文件树和 Linux 终端](#5-连接文件树和-linux-终端)
6. [编辑、刷新和传输文件](#6-编辑刷新和传输文件)

[遇到报错时按现象排查](#常见问题)

## 1. 准备账号、网络和软件

### 找齐四项登录信息

从平台开通通知、堡垒机的「工作台 → 资产访问」或课题组联系人处核对下表。若只有校园网账号，先向课题组联系人或北极星管理员确认账号开通和设备绑定。北极星的个人登录账号和集群的 Linux 系统账号可以是两个不同的名字。[北极星账号使用说明](https://www.aais.pku.edu.cn/clshpc/info/1041/1074.htm) · [堡垒机操作指南](https://www.aais.pku.edu.cn/clshpc/info/1042/3011.htm)

| 信息             | 怎么识别                                                                                               | 填写       |
| ---------------- | ------------------------------------------------------------------------------------------------------ | --------------- |
| 堡垒机 IPv4 地址 | SSH 首先连接的平台入口。本教程使用官方指南中的 `10.100.1.89`。如果平台给你另一个入口，用平台提供的地址 | `HostName`      |
| 堡垒机登录账号   | 通过堡垒机认证的个人账号                                                                               | `User` 的第一段 |
| 登录节点 IP      | 你在堡垒机里选中的、获准访问的登录节点的 IPv4 地址                                                     | `User` 的第二段 |
| 系统账号         | 在该节点上选择的 Linux 账号。登录后运行 `whoami` 会显示这个名字                                        | `User` 的第三段 |

### 接入北极星网络

按北极星平台的登录指南接入相应网络或 VPN。需要 VPN 时，在 Windows 上连好平台要求的客户端和入口，再继续 PowerShell 测试。网页能打开时，也以第 3 步的 SSH 结果来确认本机是否能访问节点。[北极星平台登录流程](https://www.aais.pku.edu.cn/clshpc/info/1042/1139.htm)

### 检查 Windows 软件

- 安装 **VS Code 桌面版 1.95 或更高版本**。已安装的用户可以打开「帮助 → 关于」查看版本。[下载 VS Code](https://code.visualstudio.com/download)
- 从 Windows 开始菜单打开 **PowerShell**，运行下面的命令。看到 `OpenSSH_for_Windows` 和版本号即可继续。如果提示找不到文件，在 Windows 设置中搜索「可选功能」，添加 **OpenSSH 客户端**，重新打开 PowerShell 再试。[微软 OpenSSH 客户端安装说明](https://learn.microsoft.com/zh-cn/windows-server/administration/openssh/openssh_install_firstuse)
- 需要使用「系统 SSH」连接方式时，安装 **Git for Windows**。保留默认安装位置，工作台会用其中的组件显示登录弹窗。[下载 Git for Windows](https://gitforwindows.org/)

```powershell
& "$env:WINDIR\System32\OpenSSH\ssh.exe" -V
```

## 2. 填写 Windows SSH 配置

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

把下面这段放进 `config`，可以通过vscode使用ctrl+shift+p打开指令，选择SSH配置，再替换 `User` 行的三个占位符。若已有 `Host pku-polaris`，直接修改原段。若文件里有 `Host *` 通用设置，将北极星配置段放在它前面。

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

- **`Host` 保持 `pku-polaris`**。这是工作台查找这段配置时用的别名。
- **`HostName` 填堡垒机的地址**。自己的登录节点 IP 填在 `User` 中间。这里的地址和三段式写法来自北极星官方指南。[北极星堡垒机操作指南](https://www.aais.pku.edu.cn/clshpc/info/1042/3011.htm)
- **`User` 保留两条半角斜杠 `/`**，去掉占位符两侧的尖括号。三段之间不加空格。形状类似 `User example_login/192.0.2.24/example_hpc`，里面的账号和节点 IP 都是示例。
- 密码和动态码在登录时输入。请勿把它们填进配置文件。

安装包里的 `ssh-config.example` 可作为抄写模板。最终保存给 SSH 使用的文件是个人目录下的 `.ssh\config`。

## 3. 在 PowerShell 验证登录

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
2. **看到密码提示**时，按平台当前要求认证。北极星的登录流程中，单个 SSH 密码提示要求把静态密码、一个半角空格和当次动态码输入在同一行。若客户端分开询问，就按提示分别输入。PowerShell 的密码输入通常不显示字符，输完按 Enter。[北极星平台登录流程](https://www.aais.pku.edu.cn/clshpc/info/1042/1139.htm)
3. **进入 Linux 提示符**后，在远端执行下面三条命令。节点名、系统账号和目录都符合预期，就可以继续安装工作台。

```bash
hostname
whoami
pwd
```

输入 `exit` 退出本次测试，终端会回到 `PS ...>`。若此处还进不了远端，先按[常见问题](#常见问题)检查网络和认证。

## 4. 安装扩展并打开工作区

### 从 VSIX 安装

1. 下载 ZIP，在 Windows 资源管理器右键选择「全部解压缩」，记住解压的位置。[下载 v2.0.2 Windows 安装包](./releases/polaris-workbench-2.0.2-windows.zip?raw=1)
2. 打开本机 VS Code，点击左侧四方块的「扩展」图标，或按 **Ctrl+Shift+X**。
3. 点扩展面板右上角的 **「…」→「从 VSIX 安装…」**，选中刚解压出来的 `polaris-files-2.0.2.vsix`。[VS Code 官方 VSIX 安装说明](https://code.visualstudio.com/docs/configure/extensions/extension-marketplace#_install-from-a-vsix)
4. 安装结束后，扩展列表里应出现 **「北极星工作台」**。如果提示重载窗口，点「重载」。

### 打开随包工作区

在 VS Code 顶部点 **「文件 → 从文件打开工作区…」**，选择解压目录里的 `北极星工作台.code-workspace`。若出现「工作区信任」对话框，先核对这是刚解压的工作区，再决定是否信任。受限模式会停在连接前。

确认打开后，点击最左边的 **「资源管理器」**图标，也可按 **Ctrl+Shift+E**。应当能看到 **「北极星 · 远程主目录」**。连接前它可能是空的。

## 5. 连接文件树和 Linux 终端

### 直接连接

1. 点击左下角状态栏的 **「连接北极星」**，在 VS Code 顶部认证框核对地址，按提示输入密码或动态码。
2. 左下角显示 **「北极星 · 已连接」** 后，点击左侧「北极星 · 远程主目录」前的小三角展开目录。
3. 成功时，下方会自动打开 **「北极星 Linux」** 终端。运行 `hostname` 或 `pwd`，即可确认命令在远端执行。关闭终端后可以点左下角「终端」重新打开。

这个入口会尝试在同一条 SSH 连接上打开文件服务和终端，有机会只认证一次。实际提示次数和是否允许共用连接由堡垒机决定。若文件树已打开，终端却请求单独登录，请按新终端里的提示认证。

## 6. 编辑、刷新和传输文件

| 要做的事                 | 在哪里操作                                                                                            |
| ------------------------ | ----------------------------------------------------------------------------------------------------- |
| 编辑远端文件             | 在「北极星 · 远程主目录」展开文件夹，点开文件，按 **Ctrl+S** 写回北极星                               |
| 刷新文件树               | 点击资源管理器顶部 **↻**，或点击左下角 **「北极星 · 已连接」**。v2.0.2 在终端里增删文件后需要手动刷新 |
| 回到 Linux 终端          | 点击左下角 **「终端」**。点终端面板的 `+` 通常会新建本机 PowerShell                                   |
| 同时看本机项目           | 点击 **「本地文件夹」**，选择电脑上的任意项目目录。这个根目录里的文件继续保存在本机                   |
| 下载一份到电脑           | 右键远端文件 → **「下载到本机…」**，选择保存位置和文件名                                              |
| 上传一个新文件           | 右键目标远端目录 → **「上传到此目录…」**，选择本机文件                                                |
| 打开其他有权限的远端目录 | 从「查看 → 命令面板」运行 **「北极星: 添加远程目录」**，输入以 `/` 开头的远端路径                     |

远端和本机目录分别保存，工作台不会在它们之间自动同步。单文件编辑和内置传输支持最多 **16 MiB**。遇到保存冲突时，先把未保存内容另存一份，再重新打开远端版本并比对。

## 常见问题

| 看到的现象                                                                                  | 处理方法                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Could not resolve hostname pku-polaris`                                                    | 用 `ssh -G -T pku-polaris` 检查别名是否生效，确认文件是 `.ssh\config`，且没有保存成 `config.txt`                                                                                                     |
| `Connection timed out` 或 `No route to host`                                                | 核对平台要求的 VPN、实际堡垒机地址和端口。可在 PowerShell 执行 `Test-NetConnection 10.100.1.89 -Port 22`，有其他入口时把地址换掉。若 `TcpTestSucceeded` 为 `False`，先处理网络连通性                 |
| 输入密码后反复提示，或出现 `Permission denied`                                              | 用 PowerShell 单独试 `ssh pku-polaris`。依次核对登录账号、节点权限、系统账号、静态密码与当次动态码，并按平台要求完成设备绑定                                                                         |
| `Host key verification failed` 或出现主机密钥变动警告                                       | 停下来向管理员核对主机指纹。核实后按平台指引处理对应的 `known_hosts` 记录                                                                                                                            |
| PowerShell 正常，Remote - SSH 报 `dynamic port forwarding` 或 `administratively prohibited` | Remote - SSH 需要额外的转发通道，普通 SSH 登录成功仅说明登录路径可用。回到本机 VS Code，打开本教程的 `.code-workspace`，从状态栏进入工作台。若平台明确拒绝工作台的文件服务，请向管理员核实权限       |
| 工作台提示未收到 SFTP 应答                                                                  | 先用系统 SSH 方式重试，并留意独立认证弹窗。认证完成仍收不到文件服务响应时，可先使用官方堡垒机的「文件传输」，并向管理员确认该节点支持的文件访问方式                                                  |
| 左边只有「远程资源管理器」，看不到文件树                                                    | 点最左边的 **「资源管理器」**图标，确认打开的是 `北极星工作台.code-workspace`。若显示「北极星 · 受限」，核对工作区后处理信任提示                                                                     |
| Ctrl+Shift+P 没反应                                                                         | 从菜单打开 **「查看 → 命令面板…」**。如果只要刷新，直接点文件树上方的 **↻**                                                                                                                          |
| 终端是 `PS ...>` 或显示「install - 本地」                                                   | 这里运行的是本机终端或安装过程。连接完成后点左下角「终端」，用 `hostname` 和 `pwd` 确认进入集群                                                                                                      |
| 终端运行 `rm test.txt` 报 `No such file or directory`                                       | 先用 `pwd` 看当前目录，再按文件树核对完整路径。若文件在主目录的 `demo` 子目录，应先用 `ls -l -- "$HOME/demo/test.txt"` 核对。确认要删时，用 `rm -i -- "$HOME/demo/test.txt"`，按提示确认后刷新文件树 |

v2.0.2 的文件树不支持直接删除远端文件。需要向平台求助时，提供到达的步骤、具体报错、是否已连接 VPN 和软件版本。公开截图中请遮住账户信息、个人路径及认证内容。[北极星平台联系方式](https://www.aais.pku.edu.cn/clshpc/lxwm.htm)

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

下载包中的第三方依赖许可也可以在仓库里查看。[THIRD_PARTY
