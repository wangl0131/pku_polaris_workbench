'use strict';
const vscode = require('vscode'),
  fs = require('node:fs'),
  { spawn } = require('node:child_process');
const { Session } = require('./sftp');
const { Files, scheme } = require('./provider');
const { profile, authenticate, sharedFiles, terminalPty } = require('./shared');
const { basename, join } = require('node:path');
const win = vscode.window,
  ws = vscode.workspace,
  cmd = vscode.commands;
const sshExe = join(process.env.SystemRoot || process.env.windir, 'System32', 'OpenSSH', 'ssh.exe');
const root = vscode.Uri.from({ scheme, authority: 'home', path: '/' });
const getRoots = () => (ws.workspaceFolders || []).filter((f) => f.uri.scheme === scheme);

function newSession(notify, viaSSH) {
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
  if (!git || !fs.existsSync(exe)) throw Error('请检查本机的 Windows OpenSSH 和 Git for Windows。');
  let ask = fs.realpathSync.native(git);
  const short = join(
    process.env.SystemDrive || 'C:',
    'PROGRA~1',
    'Git',
    'ucrt64',
    'bin',
    'GIT-AS~1.EXE',
  );
  if (fs.existsSync(short) && fs.realpathSync.native(short) === ask)
    ask = short.replaceAll('/', '\\');
  // Fixed command corresponding to the remote server path supported by sftp -s.
  // No path or command supplied by a workspace is executed.
  const remote = viaSSH
    ? ['pku-polaris', '/usr/libexec/openssh/sftp-server']
    : ['-s', 'pku-polaris', 'sftp'];
  const proc = spawn(
    exe,
    [
      '-vv',
      '-T',
      '-a',
      '-x',
      '-o',
      'ClearAllForwardings=yes',
      '-o',
      'StrictHostKeyChecking=yes',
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
      env: { ...process.env, SSH_ASKPASS: ask, SSH_ASKPASS_REQUIRE: 'force' },
    },
  );
  return new Session(proc, notify);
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
  let terminal;
  let connecting,
    starting,
    disposed = false;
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
  }
  function nativeTerminal() {
    if (!ws.isTrusted) return;
    terminal = win.createTerminal({
      name: '北极星 Linux · SSH',
      shellPath: sshExe,
      shellArgs: [
        '-t',
        '-a',
        '-x',
        '-o',
        'ClearAllForwardings=yes',
        '-o',
        'StrictHostKeyChecking=yes',
        'pku-polaris',
      ],
      cwd: process.env.USERPROFILE,
      isTransient: true,
      iconPath: new vscode.ThemeIcon('terminal-linux'),
    });
    terminal.show();
  }
  async function showShell() {
    if (terminal && win.terminals.includes(terminal)) {
      terminal.show();
      return;
    }
    const session = files.session;
    if (!files.online || !session?.client) {
      nativeTerminal();
      return;
    }
    const pty = terminalPty(vscode, session.client, (state) => {
      log('terminal ' + state);
      if (state === 'DENIED' && files.session === session && !disposed) {
        win.showWarningMessage('SSH 未能共用第二个会话。已保留文件树，将在独立终端中登录。');
        nativeTerminal();
      }
    });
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
  async function login(viaSSH = workbench() ? 'shared' : sshWindow()) {
    if (!ws.isTrusted) throw Error('此窗口处于受限模式，未发起连接。');
    if (files.online) return files.session;
    if (connecting) return connecting;
    connecting = win.withProgress(
      { location: vscode.ProgressLocation.Notification, title: '连接北极星', cancellable: true },
      async (progress, token) => {
        const shared = viaSSH === 'shared';
        log(shared ? 'start SHARED' : viaSSH ? 'start SSH_FILES' : 'start SFTP');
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
          if (shared) {
            const cfg = await profile();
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
          } else s = newSession(trace, viaSSH);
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
  async function mount(viaSSH = workbench() ? 'shared' : sshWindow()) {
    await login(viaSSH);
    add(root, '北极星 · 远程主目录');
    files.refresh();
    await cmd.executeCommand('workbench.files.action.focusFilesExplorer');
    await cmd.executeCommand('workbench.files.action.refreshFilesExplorer');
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
      await cmd.executeCommand('workbench.files.action.refreshFilesExplorer');
    },
  };
  context.subscriptions.push(
    files,
    bar,
    output,
    shellButton,
    folderButton,
    win.onDidCloseTerminal((t) => {
      if (terminal === t) terminal = undefined;
    }),
    ws.onDidChangeWorkspaceFolders(update),
    ws.onDidGrantWorkspaceTrust(update),
    ws.registerFileSystemProvider(scheme, files, { isCaseSensitive: true, isReadonly: false }),
    {
      dispose() {
        disposed = true;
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
            workbench() &&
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
