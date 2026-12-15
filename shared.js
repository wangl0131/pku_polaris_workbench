'use strict';
const { Client } = require('ssh2');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { join } = require('node:path');
const { EventEmitter } = require('node:events');
const { Session, err } = require('./sftp');
const run = promisify(execFile);
const SERVER = '/usr/libexec/openssh/sftp-server';
const { isIPv4 } = require('node:net');
async function profile() {
  const cwd = process.env.USERPROFILE;
  const opts = { cwd, windowsHide: true, timeout: 8000, maxBuffer: 128 * 1024 };
  const bin = join(process.env.SystemRoot || process.env.windir, 'System32', 'OpenSSH');
  let config, lines;
  try {
    config = (await run(join(bin, 'ssh.exe'), ['-G', '-T', 'pku-polaris'], opts)).stdout;
  } catch {
    throw err('CONFIG', '无法核实本地 SSH 配置或已信任的主机公钥。请先用系统 SSH 核对。');
  }
  const item = (name) => config.match(new RegExp('^' + name + ' (.+)$', 'm'))?.[1].trim();
  const username = item('user'),
    host = item('hostname');
  if (
    !isIPv4(host || '') ||
    item('port') !== '22' ||
    !/^[-.\w]+\/[\d.]+\/[-.\w]+$/.test(username || '') ||
    item('proxyjump') ||
    item('proxycommand')
  )
    throw err('CONFIG', '请检查 pku-polaris 的堡垒机 IPv4 地址、端口和用户名格式。');
  try {
    lines = (
      await run(
        join(bin, 'ssh-keygen.exe'),
        ['-F', host, '-f', join(cwd, '.ssh', 'known_hosts')],
        opts,
      )
    ).stdout;
  } catch {
    throw err('KEY', '请先用 ssh pku-polaris 核对并信任主机指纹。');
  }
  if (/^@revoked /m.test(lines))
    throw err('KEY', '检测到已撤销的主机密钥。请先向北极星管理员核对。');
  const keys = lines
    .split(/\r?\n/)
    .filter((l) => l && !/^[#@]/.test(l))
    .map((l) => l.trim().split(/\s+/))
    .filter((a) => a[2] && /^(ssh-rsa|ssh-ed25519|ecdsa-sha2-nistp\d+)$/.test(a[1]))
    .map((a) => Buffer.from(a[2], 'base64'));
  if (!keys.length) throw err('KEY', '没有找到已信任的北极星主机公钥。');
  return { host, port: 22, username, keys };
}

// Only a live SSH connection is shared. Nothing is written to settings or a
// password store, and credentials are not given to any terminal process.
function authenticate(cfg, ask, notify, token) {
  const client = new Client();
  const { username, host, port, keys } = cfg;
  return new Promise((resolve, reject) => {
    let verified = false,
      ended = false,
      attempt = false,
      finished = false;
    const fail = (code, msg) => {
      if (ended || finished) return;
      ended = true;
      cancel?.dispose();
      client.destroy();
      reject(err(code, msg));
    };
    const cancel = token?.onCancellationRequested(() => fail('CANCEL', '已取消登录。'));
    const abort = () => fail('CANCEL', '已取消登录。');
    if (token?.isCancellationRequested) return abort();
    client.on('error', (e) => {
      if (finished) return;
      if (e.level === 'client-authentication')
        return fail('AUTH', '认证未通过，请核对当次登录凭据。');
      fail('SSH', '无法建立共享 SSH 会话。');
    });
    client.on('close', () => fail('CLOSED', '堡垒机在认证完成前关闭了连接。'));
    client.once('ready', () => {
      if (ended) return;
      finished = true;
      cancel?.dispose();
      notify('AUTH_OK');
      resolve(client);
    });
    const interactive = async (_name, _instructions, _lang, prompts, finish) => {
      try {
        if (!prompts.length) {
          finish([]);
          return;
        }
        const answers = [];
        for (const q of prompts) {
          if (ended) return;
          const value = await ask(
            /otp|verification|动态|验证码|token/i.test(q.prompt)
              ? '请输入本次动态验证码'
              : 'SSH 登录密码',
          );
          if (value === undefined || ended) return abort();
          answers.push(value);
        }
        finish(answers);
      } catch {
        abort();
      }
    };
    try {
      client.connect({
        host,
        port,
        username,
        readyTimeout: 150000,
        keepaliveInterval: 30000,
        keepaliveCountMax: 3,
        hostVerifier: (key) => {
          verified = keys.some((k) => k.length === key.length && k.equals(key));
          if (!verified)
            queueMicrotask(() =>
              fail('KEY', '堡垒机公钥与 known_hosts 不一致。已停止连接，请核对主机。'),
            );
          return verified;
        },
        authHandler(methods, _partial, next) {
          if (!verified || ended || attempt) return false;
          if (methods === null) return 'none';
          attempt = true;
          notify('LOGIN');
          if (methods.includes('keyboard-interactive'))
            return { type: 'keyboard-interactive', username, prompt: interactive };
          if (!methods.includes('password')) return false;
          ask('SSH 登录密码')
            .then((value) => {
              if (ended || value === undefined) return abort();
              next({ type: 'password', username, password: value });
            })
            .catch(abort);
        },
      });
    } catch {
      fail('SSH', '本机无法启动共享 SSH 客户端。');
    }
  });
}
function channel(client, type, size) {
  return new Promise((resolve, reject) => {
    let done = false;
    function finish(e, ch) {
      if (done) {
        ch?.destroy();
        return;
      }
      done = true;
      clearTimeout(timer);
      client.removeListener('close', closed);
      if (e || !ch)
        return reject(
          err(
            'CHANNEL',
            type === 'exec' ? '节点未打开文件服务。' : '当前 SSH 连接未能再打开终端。',
          ),
        );
      ch.on('error', () => {});
      resolve(ch);
    }
    const closed = () => finish(true);
    const timer = setTimeout(closed, 18000);
    client.once('close', closed);
    try {
      if (type === 'exec') client.exec(SERVER, finish);
      else
        client.shell(
          {
            term: 'xterm-256color',
            cols: size?.columns || 100,
            rows: size?.rows || 30,
            width: 0,
            height: 0,
          },
          finish,
        );
    } catch {
      closed();
    }
  });
}
async function sharedFiles(client, notify) {
  const ch = await channel(client, 'exec');
  const io = new EventEmitter();
  io.stdin = io.stdout = ch;
  io.stderr = ch.stderr;
  io.kill = () => {
    ch.destroy();
    client.end();
  };
  ch.once('close', () => io.emit('close'));
  client.once('close', () => io.emit('close'));
  const session = new Session(io, notify);
  session.client = client;
  session.accepted = true;
  session.waitForSubsystem = async () => {
    session.step('ACCEPTED');
    await new Promise((r) => setTimeout(r, 1200));
    session.step('INIT');
  };
  return session;
}
function terminalPty(vscode, client, report) {
  const data = new vscode.EventEmitter(),
    closed = new vscode.EventEmitter();
  let stream,
    stopped = false,
    dimensions;
  function close(code) {
    if (stopped) return;
    stopped = true;
    stream?.destroy();
    closed.fire(code);
    data.dispose();
    closed.dispose();
    report('CLOSED');
  }
  const resize = () => {
    if (stream && dimensions && !stopped)
      try {
        stream.setWindow(dimensions.rows, dimensions.columns, 0, 0);
      } catch {}
  };
  return {
    onDidWrite: data.event,
    onDidClose: closed.event,
    async open(dims) {
      dimensions = dims;
      try {
        const ch = await channel(client, 'shell', dims);
        if (stopped) {
          ch.destroy();
          return;
        }
        stream = ch;
        resize();
        ch.once('close', () => close());
        ch.once('error', () => close(1));
        ch.setEncoding('utf8');
        ch.stderr.setEncoding('utf8');
        ch.on('data', (d) => {
          if (!stopped) data.fire(d);
        });
        ch.stderr.on('data', (d) => {
          if (!stopped) data.fire(d);
        });
        report('OPEN');
      } catch {
        if (!stopped) {
          report('DENIED');
          close(1);
        }
      }
    },
    close: () => close(),
    handleInput: (d) => {
      if (stream && !stopped && stream.writable) stream.write(d);
    },
    setDimensions: (d) => {
      dimensions = d;
      resize();
    },
  };
}
module.exports = { profile, authenticate, sharedFiles, terminalPty };
