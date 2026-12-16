'use strict';
const vscode = require('vscode'),
  fs = require('node:fs'),
  { spawn } = require('node:child_process');
const { Session, err } = require('./sftp');
const { Files, scheme } = require('./provider');
const { authenticate, sharedFiles, terminalPty } = require('./shared');
const {
  sshExe,
  validAlias,
  validUsername,
  listAliases,
  managedTarget,
  existingTarget,
  sharedProfile,
} = require('./ssh');
const { isIPv4 } = require('node:net');
const { basename, isAbsolute, join, normalize } = require('node:path');
const win = vscode.window,
  ws = vscode.workspace,
  cmd = vscode.commands;
const root = vscode.Uri.from({ scheme, authority: 'home', path: '/' });
const getRoots = () => (ws.workspaceFolders || []).filter((f) => f.uri.scheme === scheme);
const connectionKey = 'connection';
const defaultHost = '10.100.1.89';
const refreshSetting = 'polarisFiles.refreshInterval';
const defaultRefreshSeconds = 8;

function newSession(notify, viaSSH, target) {
  if (!ws.isTrusted) throw Error('工作区处于受限模式。请先核对工作区信任设置。');
  const exe = sshExe;
  const bases = [
    process.env.ProgramFiles,
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs'),
  ].filter(Boolean);
  const git = bases
    .flatMap((base) =>
      ['ucrt64', 'mingw64'].map((d) => join(base, 'Git', d, 'bin', 'git-askpass.exe')),
    )
    .find((f) => fs.existsSync(f));
  if (!fs.existsSync(exe)) throw Error('请检查本机的 Windows OpenSSH 客户端。');
  let ask = git && fs.realpathSync.native(git);
  const short = join(
    process.env.SystemDrive || 'C:',
    'PROGRA~1',
    'Git',
    'ucrt64',
    'bin',
    'GIT-AS~1.EXE',
  );
  if (ask && fs.existsSync(short) && fs.realpathSync.native(short) === ask)
    ask = short.replaceAll('/', '\\');
  // Fixed command corresponding to the remote server path supported by sftp -s.
  // No path or command supplied by a workspace is executed.
  const remote = viaSSH
    ? [target.alias, '/usr/libexec/openssh/sftp-server']
    : ['-s', target.alias, 'sftp'];
  const proc = spawn(
    exe,
    [
      '-vv',
      '-T',
      '-a',
      '-x',
      ...target.options,
      '-o',
      'ClearAllForwardings=yes',
      '-o',
      'RemoteCommand=none',
      '-o',
      'StrictHostKeyChecking=yes',
      ...(ask ? [] : ['-o', 'BatchMode=yes']),
      '-o',
      'NumberOfPasswordPrompts=1',
      '-o',
      'ConnectTimeout=20',
      '-o',
      'ServerAliveInterval=45',
      '-o',
      'ServerAliveCountMax=3',
      ...remote,
    ],
    {
      shell: false,
      windowsHide: true,
      cwd: process.env.USERPROFILE,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, SSH_ASKPASS: ask, SSH_ASKPASS_REQUIRE: ask ? 'force' : 'never' },
    },
  );
  return new Session(proc, notify, !ask);
}
function activate(context) {
  const files = new Files();
  const output = win.createOutputChannel('北极星文件树', { log: true });
  const log = (s) => output.info('[polaris-files] ' + s);
  const sshWindow = () =>
    ws.workspaceFile?.scheme === 'file' &&
    /\/北极星 SSH 文件\.code-workspace$/i.test(ws.workspaceFile.path);
  const legacySftp = () =>
    /北极星(?:远程文件|文件树)\.code-workspace$/i.test(ws.workspaceFile?.path || '');
  const workbench = () => !sshWindow() && !legacySftp();
  const bar = win.createStatusBarItem(vscode.StatusBarAlignment.Left, 101);
  bar.name = '北极星远程文件';
  const shellButton = win.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  shellButton.name = '北极星 Linux';
  shellButton.text = '$(terminal) 终端';
  shellButton.command = 'polarisFiles.terminal';
  shellButton.tooltip = '显示或重新打开北极星终端';
  const folderButton = win.createStatusBarItem(vscode.StatusBarAlignment.Left, 99);
  folderButton.name = '本地项目';
  folderButton.text = '$(folder-opened) 本地文件夹';
  folderButton.command = 'polarisFiles.local';
  folderButton.tooltip = '选择 Windows 本机文件夹，文件保留在原位置';
  let terminal, terminalSession, asking, refreshTimer, explorerRefresh;
  let refreshSeconds = 0;
  let connecting,
    starting,
    disposed = false,
    firstOpenChecked = false;
  function askConnection(current, token, manual = false) {
    if (asking) return asking;
    const cancelled = () => disposed || token?.isCancellationRequested;
    const pending = async () => {
      const configuredFile = ws.getConfiguration('remote.SSH').inspect('configFile')?.globalValue;
      const candidate =
        typeof configuredFile === 'string'
          ? configuredFile.trim().replace(/^~[\\/]/, process.env.USERPROFILE + '/')
          : '';
      const defaultFile = join(process.env.USERPROFILE, '.ssh', 'config');
      const customFile =
        isAbsolute(candidate) && normalize(candidate).toLowerCase() !== defaultFile.toLowerCase()
          ? candidate
          : undefined;
      const [aliases, customAliases] = await Promise.all([
        listAliases(),
        customFile ? listAliases(customFile) : [],
      ]);
      if (cancelled()) return;
      const existing = [
        ...aliases.map((alias) => ({ label: alias, alias, description: '系统 SSH 配置' })),
        ...customAliases.map((alias) => ({
          label: alias,
          alias,
          configFile: customFile,
          description: 'Remote - SSH 配置',
        })),
      ];
      if (
        current?.alias &&
        !existing.some(
          ({ alias, configFile }) => alias === current.alias && configFile === current.configFile,
        )
      )
        existing.unshift({
          label: current.alias,
          alias: current.alias,
          configFile: current.configFile,
          description: '当前连接',
        });
      if (existing.length || customFile || manual) {
        const choices = [
          ...existing,
          { label: '输入其他 SSH 别名…', enterAlias: true },
          ...(customFile
            ? [{ label: '输入自定义配置中的别名…', configFile: customFile, enterAlias: true }]
            : []),
          { label: '新建工作台连接…', create: true },
        ];
        const choice = await win.showQuickPick(
          choices,
          {
            title: '配置北极星连接',
            placeHolder: '选择原来的 Host 别名，或新建连接',
          },
          token,
        );
        if (!choice || cancelled()) return;
        if (!choice.create) {
          const value = choice.enterAlias
            ? await win.showInputBox(
                {
                  title: '使用已有 SSH 配置',
                  prompt: '输入 SSH 配置文件中 Host 后的别名。',
                  validateInput: (name) =>
                    validAlias(name.trim()) ? undefined : '请输入有效的 Host 别名。',
                },
                token,
              )
            : choice.alias;
          if (value === undefined || cancelled()) return;
          const target = await existingTarget(value.trim(), choice.configFile);
          if (cancelled()) return;
          const confirm = '使用此配置';
          const selected = await win.showInformationMessage(
            '让北极星工作台使用 ' + target.alias + '？',
            {
              modal: true,
              detail:
                '主机 ' +
                target.host +
                '，端口 ' +
                target.port +
                '\n用户名 ' +
                target.username +
                '\n\n工作台将通过系统 SSH 沿用这个别名。',
            },
            confirm,
          );
          if (selected !== confirm || cancelled()) return;
          await context.globalState.update(connectionKey, {
            alias: target.alias,
            ...(choice.configFile ? { configFile: choice.configFile } : {}),
          });
          return target;
        }
      }
      const host = await win.showInputBox(
        {
          title: '配置北极星 · 1/2 主机地址',
          prompt: '填写堡垒机 IPv4 地址。登录节点 IP 填在下一步。',
          value: current?.host && isIPv4(current.host) ? current.host : defaultHost,
          ignoreFocusOut: true,
          validateInput: (value) => (isIPv4(value.trim()) ? undefined : '请输入有效的 IPv4 地址。'),
        },
        token,
      );
      if (host === undefined || cancelled()) return;
      const username = await win.showInputBox(
        {
          title: '配置北极星 · 2/2 登录用户名',
          prompt: '填写完整的三段式用户名，不要输入密码或动态码。',
          placeHolder: '登录账号/登录节点IP/系统账号',
          value: current?.username || '',
          ignoreFocusOut: true,
          validateInput: (value) =>
            validUsername(value.trim())
              ? undefined
              : '请填写 登录账号/登录节点IP/系统账号，保留两条斜杠。',
        },
        token,
      );
      if (username === undefined || cancelled()) return;
      const data = { host: host.trim(), username: username.trim() };
      const target = managedTarget(data);
      await context.globalState.update(connectionKey, data);
      return target;
    };
    asking = pending().finally(() => {
      asking = undefined;
    });
    return asking;
  }
  async function getTarget(token) {
    if (asking) return asking;
    const saved = context.globalState.get(connectionKey);
    if (saved?.alias) return existingTarget(saved.alias, saved.configFile);
    return saved ? managedTarget(saved) : askConnection(undefined, token);
  }
  function checkFirstOpen() {
    if (
      firstOpenChecked ||
      disposed ||
      !ws.isTrusted ||
      vscode.env.remoteName ||
      !getRoots().some((folder) => folder.uri.authority === 'home')
    )
      return;
    firstOpenChecked = true;
    if (context.globalState.get(connectionKey)) return;
    async function setup() {
      if ((await askConnection()) && !disposed && !connecting)
        await cmd.executeCommand('polarisFiles.connect');
    }
    void setup().catch((error) => {
      if (!disposed) win.showErrorMessage('北极星 · ' + error.message);
    });
  }
  function refreshExplorer() {
    if (!explorerRefresh) {
      explorerRefresh = Promise.resolve(
        cmd.executeCommand('workbench.files.action.refreshFilesExplorer'),
      ).finally(() => {
        explorerRefresh = undefined;
      });
    }
    return explorerRefresh;
  }
  function updateRefreshTimer() {
    const setting = ws
      .getConfiguration('polarisFiles')
      .get('refreshInterval', defaultRefreshSeconds);
    const interval =
      Number.isInteger(setting) && setting >= 0 && setting <= 2147483
        ? setting
        : defaultRefreshSeconds;
    const seconds = files.online && ws.isTrusted && getRoots().length ? interval : 0;
    if (seconds === refreshSeconds) return;
    clearInterval(refreshTimer);
    refreshSeconds = seconds;
    if (!seconds) return;
    refreshTimer = setInterval(() => {
      if (disposed || !files.online || !ws.isTrusted || files.writes.size || explorerRefresh)
        return;
      void refreshExplorer().catch(() => log('自动刷新文件树失败'));
    }, seconds * 1000);
  }
  function update() {
    if (disposed) return;
    const here = getRoots().length > 0;
    cmd.executeCommand('setContext', 'polarisFiles.here', here);
    cmd.executeCommand('setContext', 'polarisFiles.online', !!files.online);
    bar.text = !ws.isTrusted
      ? '$(shield) 北极星 · 受限'
      : files.online
        ? '$(remote) 北极星 · 已连接'
        : starting
          ? '$(sync~spin) 北极星 · 连接中'
          : sshWindow()
            ? '$(plug) 连接 SSH 文件'
            : '$(plug) 连接北极星';
    bar.command = files.online ? 'polarisFiles.refresh' : 'polarisFiles.connect';
    bar.tooltip = !ws.isTrusted
      ? '当前为受限模式。点击查看工作区信任设置。'
      : files.online
        ? '刷新北极星远程目录（SFTP）'
        : '连接文件树和 Linux 终端';
    if (here || files.online || starting) bar.show();
    else bar.hide();
    if (here || files.online) folderButton.show();
    else folderButton.hide();
    if (files.online) shellButton.show();
    else shellButton.hide();
    updateRefreshTimer();
  }
  function nativeTerminal(session) {
    if (!ws.isTrusted || !session?.target) return;
    terminalSession = session;
    terminal = win.createTerminal({
      name: '北极星 Linux · SSH',
      shellPath: sshExe,
      shellArgs: [
        '-t',
        '-a',
        '-x',
        ...session.target.options,
        '-o',
        'ClearAllForwardings=yes',
        '-o',
        'StrictHostKeyChecking=yes',
        session.target.alias,
      ],
      cwd: process.env.USERPROFILE,
      isTransient: true,
      iconPath: new vscode.ThemeIcon('terminal-linux'),
    });
    terminal.show();
  }
  async function showShell() {
    const session = files.session;
    if (terminal && terminalSession === session && win.terminals.includes(terminal)) {
      terminal.show();
      return;
    }
    if (!files.online || !session?.client) {
      nativeTerminal(session);
      return;
    }
    const pty = terminalPty(vscode, session.client, (state) => {
      log('terminal ' + state);
      if (state === 'DENIED' && files.session === session && !disposed) {
        win.showWarningMessage('SSH 未能共用第二个会话。已保留文件树，将在独立终端中登录。');
        nativeTerminal(session);
      }
    });
    terminalSession = session;
    terminal = win.createTerminal({
      name: '北极星 Linux',
      pty,
      isTransient: true,
      iconPath: new vscode.ThemeIcon('terminal-linux'),
    });
    terminal.show();
  }
  async function addLocal() {
    const selected = await win.showOpenDialog({
      title: '选择本机项目文件夹',
      canSelectFolders: true,
      canSelectFiles: false,
      canSelectMany: false,
      defaultUri: vscode.Uri.file(process.env.USERPROFILE),
      openLabel: '添加到工作台',
    });
    const u = selected?.[0];
    if (!u) return;
    if (u.scheme !== 'file') throw Error('请选择 Windows 本地目录。');
    if (
      !(ws.workspaceFolders || []).some(
        (f) => f.uri.scheme === 'file' && f.uri.fsPath.toLowerCase() === u.fsPath.toLowerCase(),
      )
    )
      add(u, '本机 · ' + (basename(u.fsPath) || u.fsPath));
    await cmd.executeCommand('workbench.files.action.focusFilesExplorer');
  }
  async function download(u) {
    if (!u || u.scheme !== scheme) u = win.activeTextEditor?.document.uri;
    if (!u || u.scheme !== scheme) throw Error('请先打开或右键选择一个远程文件。');
    const local = (ws.workspaceFolders || []).find((f) => f.uri.scheme === 'file')?.uri.fsPath;
    const filename = u.path
      .split('/')
      .pop()
      .replace(/[<>:"/\\|?*]/g, '_');
    const dest = await win.showSaveDialog({
      title: '保存远程文件的本机副本',
      saveLabel: '保存副本',
      defaultUri: vscode.Uri.file(
        join(local || join(process.env.USERPROFILE, 'Downloads'), filename),
      ),
    });
    if (!dest) return;
    if (dest.scheme !== 'file') throw Error('请选择本机保存路径。');
    const dirty = ws.textDocuments.some((d) => d.uri.toString() === u.toString() && d.isDirty);
    if (dirty) throw Error('文件有未保存改动，请先保存或撤销改动，再下载远端版本。');
    const bytes = await files.readFile(u);
    await fs.promises.writeFile(dest.fsPath, bytes, { flag: 'wx' }).catch((e) => {
      throw Error(
        e.code === 'EEXIST' ? '本机同名文件已存在，请换一个文件名。' : '无法写入该本机路径。',
      );
    });
    win.setStatusBarMessage('已下载', 2500);
  }
  async function upload(u) {
    if (!u || u.scheme !== scheme) u = root;
    const picked = await win.showOpenDialog({
      title: '选择要上传到当前远程目录的本机文件',
      openLabel: '上传新文件',
      defaultUri:
        (ws.workspaceFolders || []).find((f) => f.uri.scheme === 'file')?.uri ||
        vscode.Uri.file(process.env.USERPROFILE),
      canSelectFiles: true,
      canSelectFolders: false,
      canSelectMany: false,
    });
    const src = picked?.[0];
    if (!src) return;
    if (src.scheme !== 'file' || (await fs.promises.stat(src.fsPath)).size > 16 * 1024 * 1024)
      throw Error('请选择 16 MiB 以内的本机文件。');
    const target = vscode.Uri.joinPath(u, basename(src.fsPath));
    await files.writeFile(target, await fs.promises.readFile(src.fsPath), {
      create: true,
      overwrite: false,
    });
    win.setStatusBarMessage('已上传', 2500);
  }
  function add(uri, name) {
    if (getRoots().some((f) => f.uri.toString() === uri.toString())) return;
    if (!ws.updateWorkspaceFolders((ws.workspaceFolders || []).length, 0, { uri, name }))
      throw Error('无法添加目录，请先打开北极星工作区。');
  }
  async function login(viaSSH = workbench() ? 'auto' : sshWindow()) {
    if (!ws.isTrusted) throw Error('此窗口处于受限模式，未发起连接。');
    if (files.online) return files.session;
    if (connecting) return connecting;
    connecting = win.withProgress(
      { location: vscode.ProgressLocation.Notification, title: '连接北极星', cancellable: true },
      async (progress, token) => {
        let shared = false;
        const trace = (state) => {
          log('phase ' + state);
          const msg = {
            CONNECTED: '已连接堡垒机',
            LOGIN: '请在 SSH 弹窗中认证',
            AUTH_OK: '已认证',
            SUBSYSTEM: '正在请求 SFTP',
            ACCEPTED: '服务器已接受请求',
            INIT: '正在等待文件服务响应',
            HOME: '正在读取主目录',
            ROOT_OK: '正在加载文件树',
          }[state];
          if (msg)
            progress.report({
              message: shared && state === 'LOGIN' ? '请在 VS Code 顶部完成认证' : msg,
            });
        };
        let s, client, cancel;
        starting = {
          stop() {
            client?.end();
          },
        };
        update();
        try {
          const target = await getTarget(token);
          if (!target || disposed || token.isCancellationRequested)
            throw err('CANCEL', '已取消连接。');
          shared = viaSSH === 'auto' && target.managed;
          log(shared ? 'start SHARED' : viaSSH ? 'start SSH_FILES' : 'start SFTP');
          if (shared) {
            const cfg = await sharedProfile(
              target,
              target.managed
                ? async (fingerprint, type) => {
                    if (disposed || token.isCancellationRequested) return false;
                    const action = '指纹一致，保存并继续';
                    const choice = await win.showWarningMessage(
                      '首次连接 ' + target.host,
                      {
                        modal: true,
                        detail: '请向北极星管理员核对主机指纹。\n\n' + type + ' ' + fingerprint,
                      },
                      action,
                    );
                    return choice === action && !disposed && !token.isCancellationRequested;
                  }
                : undefined,
            );
            client = await authenticate(
              cfg,
              (prompt) =>
                win.showInputBox(
                  { title: '北极星 · ' + cfg.host, password: true, ignoreFocusOut: true, prompt },
                  token,
                ),
              trace,
              token,
            );
            if (disposed || token.isCancellationRequested) throw Error('已取消连接。');
            s = await sharedFiles(client, trace);
          } else {
            if (target.managed) await sharedProfile(target);
            s = newSession(trace, viaSSH, target);
          }
          s.target = target;
          starting = s;
          cancel = token.onCancellationRequested(() => s.stop());
          await s.waitForSubsystem();
          await s.init();
          if (s.dead) throw s.failure;
          const names = await s.list(s.home);
          log(names.length ? 'directory loaded' : 'directory empty');
          s.initialEntries = { path: s.home, entries: names, at: Date.now() };
          files.session = s;
          log('SFTP ready');
          s.onClose = () => {
            if (files.session === s && !disposed) {
              files.session = null;
              update();
              win.showWarningMessage('连接已断开。请保留未保存的编辑，重新连接。');
            }
          };
          return s;
        } catch (e) {
          if (shared) e.sharedConnection = true;
          log('SFTP unavailable: ' + String(e.code || 'unknown'));
          s?.stop();
          client?.end();
          throw e;
        } finally {
          cancel?.dispose();
          starting = null;
          update();
        }
      },
    );
    try {
      return await connecting;
    } finally {
      connecting = null;
      update();
    }
  }
  async function mount(viaSSH = workbench() ? 'auto' : sshWindow()) {
    await login(viaSSH);
    add(root, '北极星 · 远程主目录');
    files.refresh();
    await cmd.executeCommand('workbench.files.action.focusFilesExplorer');
    await refreshExplorer();
    try {
      await cmd.executeCommand('revealInExplorer', root);
    } catch {}
    await showShell();
  }
  async function open() {
    const s = await login();
    const input = await win.showInputBox({
      title: '添加有访问权限的北极星远程目录',
      prompt: '填写远端绝对路径，或输入 ~ 打开主目录',
      value: s.home,
      ignoreFocusOut: true,
    });
    if (!input) return;
    if (input === '~' || input === s.home) return mount();
    if (!input.startsWith('/') || input.split('/').includes('..') || /[\r\n\0]/.test(input))
      throw Error('请填写以 / 开头的远程绝对路径。');
    const uri = vscode.Uri.from({ scheme, authority: 'node', path: input });
    if (!((await files.stat(uri)).type & vscode.FileType.Directory)) throw Error('请选择目录。');
    add(uri, '北极星 · ' + input);
    await cmd.executeCommand('workbench.view.explorer');
  }
  function disconnect() {
    if (files.writes.size) throw Error('有文件正在保存，请稍后断开。');
    const current = files.session;
    files.session = null;
    current?.stop();
    starting?.stop();
    update();
  }
  const actions = {
    connect: () => mount(),
    configure: async () => {
      if (files.online || connecting) throw Error('请先断开当前文件连接，再修改配置。');
      if (ws.textDocuments.some((doc) => doc.uri.scheme === scheme && doc.isDirty))
        throw Error('请先处理未保存的远程文件，再切换连接。');
      const current = context.globalState.get(connectionKey);
      if (await askConnection(current, undefined, true)) await mount();
    },
    viaSSH: () => mount(true),
    viaSubsystem: () => mount(false),
    open,
    disconnect,
    terminal: () => (files.online ? showShell() : mount()),
    local: addLocal,
    download,
    upload,
    refresh: async () => {
      if (!files.online) return mount();
      files.refresh();
      await refreshExplorer();
    },
  };
  context.subscriptions.push(
    files,
    bar,
    output,
    shellButton,
    folderButton,
    win.onDidCloseTerminal((t) => {
      if (terminal === t) {
        terminal = undefined;
        terminalSession = undefined;
      }
    }),
    ws.onDidChangeWorkspaceFolders(() => {
      update();
      checkFirstOpen();
    }),
    ws.onDidGrantWorkspaceTrust(() => {
      update();
      checkFirstOpen();
    }),
    ws.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(refreshSetting)) updateRefreshTimer();
    }),
    ws.registerFileSystemProvider(scheme, files, { isCaseSensitive: true, isReadonly: false }),
    {
      dispose() {
        disposed = true;
        clearInterval(refreshTimer);
        starting?.stop();
      },
    },
  );
  for (const [id, fn] of Object.entries(actions)) {
    context.subscriptions.push(
      cmd.registerCommand('polarisFiles.' + id, async (u) => {
        try {
          if (!ws.isTrusted && id !== 'disconnect') {
            await cmd.executeCommand('workbench.trust.manage');
            return;
          }
          await fn(u);
        } catch (e) {
          if (e.code === 'CANCEL') return;
          if (
            e.sharedConnection &&
            !files.online &&
            !['viaSSH', 'viaSubsystem'].includes(id) &&
            ['AUTH', 'SSH', 'CLOSED', 'CHANNEL', 'TIME', 'OFF'].includes(e.code)
          ) {
            const choice = await win.showWarningMessage(e.message, '系统 SSH');
            if (choice === '系统 SSH' && !disposed)
              return cmd.executeCommand('polarisFiles.viaSSH');
          } else win.showErrorMessage('北极星 · ' + e.message);
        }
      }),
    );
  }
  update();
  checkFirstOpen();
  log(
    'registered v' +
      context.extension.packageJSON.version +
      ' trusted=' +
      ws.isTrusted +
      ' roots=' +
      getRoots().length,
  );
}
module.exports = { activate };
