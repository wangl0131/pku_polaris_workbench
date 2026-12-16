'use strict';
const { Client } = require('ssh2');
const { EventEmitter } = require('node:events');
const { Session, err } = require('./sftp');
const SERVER = '/usr/libexec/openssh/sftp-server';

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
        hostVerifier: (key, verify) => {
          verified = keys.some((k) => k.length === key.length && k.equals(key));
          if (verified) return true;
          if (keys.length || !cfg.approveHostKey) {
            queueMicrotask(() => fail('KEY', '堡垒机公钥与已核对的记录不一致。请联系平台核对。'));
            return false;
          }
          cfg
            .approveHostKey(key, () => !ended && !finished)
            .then(
              () => {
                if (ended || finished) return;
                verified = true;
                verify(true);
              },
              (error) => fail(error.code || 'KEY', error.message),
            );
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
module.exports = { authenticate, sharedFiles, terminalPty };
