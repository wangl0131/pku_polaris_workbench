# 版本更新

## v2.2.0

- **沿用已有 SSH 配置。** 首次配置时可以选择任意已有的 `Host` 别名。工作台显示主机、端口和用户名供确认，确认后通过这个别名使用系统 SSH。支持读取用户设置中的 `remote.SSH.configFile`。
- **文件树自动刷新。** 连接后默认每 8 秒刷新。VS Code 设置项 `polarisFiles.refreshInterval` 以秒为单位，修改后即时生效，设为 `0` 可关闭。
- **首次安装与后续切换。** Windows 用户可以解压安装包并运行 `Open-Polaris.cmd`。已配置的用户可以先断开连接，再运行「北极星: 配置连接」切换别名或填写新的堡垒机地址和三段式用户名。

用 Windows 版 VS Code 和已有 SSH 别名登录真实北极星集群后，成功展开远程主目录，Linux 终端执行 `uname -s` 返回 `Linux`。在终端建立并改名一个临时空目录后，左侧文件树在三次约 8 秒的间隔中显示了目录的改名和清理。

解压后运行 `Open-Polaris.cmd`，安装 v2.2.0 并打开工作区。[下载 Windows 安装包](./releases/polaris-workbench-2.2.0-windows.zip?raw=1) · [配置与排查指南](./README.md)
