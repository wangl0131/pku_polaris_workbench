# 北极星工作台

在 VS Code 里打开北京大学北极星集群的文件树，编辑远程文件，并在同一窗口使用 Linux 终端。适用于 Windows 的非官方扩展，独立于 Remote - SSH。

**[下载 Windows 安装包 · v2.0.2](./releases/polaris-workbench-2.0.2-windows.zip?raw=1)**　·　[快速开始](./QUICKSTART.md)　·　[SHA-256](./releases/SHA256SUMS.txt)

## 开始使用

1. 解压下载包。在 PowerShell 中确认 `ssh pku-polaris` 能登录自己的节点。首次使用请先看[配置示例](./templates/ssh-config.example)和[配置步骤](./QUICKSTART.md)。
2. 在 VS Code 扩展面板的「…」菜单选择「从 VSIX 安装」，选中解压出的 `.vsix`。
3. 打开解压出的 `北极星工作台.code-workspace`，点击左下角 **连接北极星**。认证后展开「北极星 · 远程主目录」。

| 操作 | 方法 |
| --- | --- |
| 编辑远程文件 | 在远程目录中打开文件，按 Ctrl+S 保存到集群 |
| 打开 Linux 终端 | 连接后自动打开，关闭后点状态栏「终端」 |
| 同时浏览本地项目 | 点「本地文件夹」，选择任意本机目录 |
| 传输单个文件 | 右键远程文件下载，右键远程目录上传 |
| 切换登录方式 | 按 F1，选择「北极星: 使用系统 SSH 连接」 |

共享 SSH 会尝试复用一次认证。平台可能要求多次认证，也可能限制会话。使用前请确认有相应权限。文件大小上限为 16 MiB，扩展不提供远程删除功能。

## 从源码构建

使用 Windows、Node.js 22 或 24、npm 和 PowerShell 7。在仓库根目录运行以下命令。

```powershell
npm ci --omit=optional --ignore-scripts
npm run build
```

`dist/` 下会生成 VSIX、Windows 下载包和 SHA-256 校验文件。构建只读取仓库中的模板及依赖，不读取个人 SSH 配置。发布新版本时，将下载包和校验文件复制到 `releases/`，并更新本页下载链接。

运行 `npm test` 需要本机有 Windows OpenSSH 的 `sftp-server.exe`。测试使用临时目录和回环地址，覆盖读写、冲突保护、主机密钥校验和共享终端，无需集群账号。

## 项目结构

- `extension.js` 注册命令、状态栏和系统 SSH 连接。
- `provider.js` 将远程目录接入 VS Code 资源管理器。
- `shared.js` 管理共享 SSH 连接和交互式终端。
- `sftp.js` 处理文件协议、保存前检查和临时文件替换。
- `templates/` 存放工作区模板和 SSH 示例。个人配置和已使用的工作区请留在本机。

下载包中的 `THIRD_PARTY_NOTICES.md` 收录随附依赖的许可文本。
