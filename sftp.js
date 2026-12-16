'use strict';
// SFTP v3 on the standard streams of an OpenSSH subsystem process.
const { randomBytes, createHash } = require('node:crypto');
const posix = require('node:path').posix;
const LIMIT = 16 * 1024 * 1024;
const uint = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const offset = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(n));
  return b;
};
const str = (v) => {
  const b = Buffer.from(v);
  return Buffer.concat([uint(b.length), b]);
};
const err = (code, msg) => Object.assign(new Error(msg), { code });
const hash = (b) => createHash('sha256').update(b).digest('hex');
const problem = () => err('BAD', '收到无效的 SFTP 数据，请检查是否已开通 SFTP。');
class Reader {
  constructor(b) {
    this.b = b;
    this.i = 0;
  }
  take(n) {
    if (n > this.b.length - this.i) throw problem();
    const i = this.i;
    this.i += n;
    return this.b.subarray(i, i + n);
  }
  int() {
    return this.take(4).readUInt32BE();
  }
  bytes() {
    return this.take(this.int());
  }
  text() {
    return this.bytes().toString('utf8');
  }
  attrs() {
    const flags = this.int(),
      a = { size: 0, mtime: 0, mode: 0 };
    if (flags & 1) a.size = Number(this.take(8).readBigUInt64BE());
    if (flags & 2) {
      a.uid = this.int();
      a.gid = this.int();
    }
    if (flags & 4) a.mode = this.int();
    if (flags & 8) {
      this.int();
      a.mtime = this.int() * 1000;
    }
    if (flags & 0x80000000)
      for (let i = this.int(); i > 0; i--) {
        this.bytes();
        this.bytes();
      }
    return a;
  }
}
const messages = {
  2: '远端路径不存在。',
  3: '当前系统账号没有此路径的访问权限。',
  4: '远端 SFTP 拒绝了文件操作，请检查路径、权限和磁盘配额。',
  8: '远端 SFTP 不支持此操作。',
};
const isDir = (a) => (a.mode & 0xf000) === 0x4000;
const isLink = (a) => (a.mode & 0xf000) === 0xa000;
class Session {
  constructor(proc, notify = () => {}, batchMode = false) {
    this.proc = proc;
    this.id = 0;
    this.pending = new Map();
    this.rx = Buffer.alloc(0);
    this.extensions = new Set();
    this.dead = false;
    this.sshError = '';
    this.notify = notify;
    this.phase = 'CONNECT';
    this.accepted = false;
    proc.stdout.on('data', (b) => {
      try {
        this.receive(b);
      } catch (e) {
        this.stop(e);
      }
    });
    proc.stderr.on('data', (b) => {
      const t = b.toString();
      // Only classify known diagnostics. Never store the session's output.
      if (/Connection established/i.test(t)) this.step('CONNECTED');
      if (
        /Next authentication method: (keyboard-interactive|password)|Password authentication/i.test(
          t,
        )
      )
        this.step('LOGIN');
      if (/Authenticated to /i.test(t)) this.step('AUTH_OK');
      if (/Sending subsystem: sftp/i.test(t)) this.step('SUBSYSTEM');
      if (/Sending command: .*sftp-server/i.test(t)) this.step('EXEC');
      if (/(?:subsystem|exec) request accepted/i.test(t)) {
        this.accepted = true;
        this.step('ACCEPTED');
      }
      if (/Host key verification failed|IDENTIFICATION HAS CHANGED/i.test(t)) {
        this.step('HOST_KEY');
        this.sshError = '主机密钥校验失败。请先向平台核实指纹。';
      } else if (/sftp-server.*(?:No such file|not found)|Exit status 127/i.test(t)) {
        this.step('NOT_FOUND');
        this.sshError = '节点未提供所选路径的 OpenSSH 文件服务。请联系平台确认服务路径。';
      } else if (/(?:subsystem|exec) request failed|administratively prohibited/i.test(t)) {
        this.step('REJECTED');
        this.sshError = '此入口拒绝了文件服务请求。请核对平台授权。';
      } else if (/ssh_askpass: posix_spawn|askpass.*(?:not found|failed)/i.test(t)) {
        this.step('PROMPT_FAILED');
        this.sshError = '无法启动 OpenSSH 登录对话框，请检查 Git for Windows。';
      } else if (/permission denied|authentication failed/i.test(t)) {
        this.step('DENIED');
        this.sshError = batchMode
          ? '系统 SSH 未能使用现有密钥完成认证。若此配置需要输入密码或密钥口令，请安装 Git for Windows。'
          : '登录或节点授权失败，请检查认证信息和系统账号。';
      } else if (/timed out|no route|connection refused|unreachable/i.test(t)) {
        this.step('TIMEOUT');
        this.sshError = '连接等待超时，请检查 VPN 并及时完成认证。';
      }
    });
    const closed = () =>
      this.stop(
        err(
          'OFF',
          this.sshError ||
            {
              LOGIN: '登录完成前连接已关闭。请在独立的 OpenSSH 认证弹窗中完成登录。',
              SUBSYSTEM:
                '已通过 SSH 认证，但未收到 SFTP 应答。请用本地 sftp 和当前别名核实该入口。',
              ACCEPTED: '服务器已接受 SFTP 请求，但未完成协议握手。',
              INIT: '服务端接受了 SFTP 请求，尚未回复版本信息就断开了连接。',
              HOME: '已接通 SFTP，但读取主目录时连接关闭。',
            }[this.phase] ||
            'SFTP 连接已关闭。可先在本地终端验证 sftp pku-polaris。',
        ),
      );
    proc.on('error', closed);
    proc.on('close', closed);
    for (const s of [proc.stdin, proc.stdout, proc.stderr]) s.on('error', closed);
  }
  step(name) {
    if (!this.dead && this.phase !== name) {
      this.phase = name;
      this.notify(name);
    }
  }
  stop(reason = err('OFF', 'SFTP 已断开，请重新连接。')) {
    if (this.dead) return;
    this.dead = true;
    this.failure = reason;
    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
      item.reject(reason);
    }
    this.pending.clear();
    this.proc.stdin.end();
    this.proc.kill();
    this.onClose?.(reason);
  }
  receive(chunk) {
    this.rx = this.rx.length ? Buffer.concat([this.rx, chunk]) : chunk;
    while (this.rx.length >= 4) {
      const n = this.rx.readUInt32BE(0);
      if (n < 5 || n > 4194304) throw problem();
      if (this.rx.length < n + 4) return;
      const kind = this.rx[4],
        r = new Reader(this.rx.subarray(5, 4 + n));
      this.rx = this.rx.subarray(4 + n);
      const id = kind === 2 ? 0 : r.int(),
        item = this.pending.get(id);
      if (!item) throw problem();
      let failure;
      if (kind === 101) {
        const code = r.int();
        if (code !== 0) failure = err(code, messages[code] || 'SFTP 操作失败，状态码 ' + code);
        else if (item.want !== kind) throw problem();
      } else if (item.want !== kind) throw problem();
      this.pending.delete(id);
      clearTimeout(item.timer);
      if (failure) item.reject(failure);
      else item.resolve(r);
    }
  }
  req(kind, want, ...parts) {
    if (this.dead) return Promise.reject(this.failure);
    const id = kind === 1 ? 0 : ++this.id;
    const b = Buffer.concat([Buffer.from([kind]), uint(kind === 1 ? 3 : id), ...parts]);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () =>
          this.stop(
            err(
              'TIME',
              !id && this.accepted
                ? '已通过认证，SFTP 服务未返回协议版本。未读取或修改远端文件。'
                : 'SFTP 等待超时。请检查登录提示和 VPN。',
            ),
          ),
        id ? 45000 : this.accepted ? 30000 : 150000,
      );
      this.pending.set(id, { resolve, reject, timer, want });
      this.proc.stdin.write(Buffer.concat([uint(b.length), b]));
    });
  }
  async waitForSubsystem() {
    // Allow the SSH server to finish handling the subsystem request before
    // sending the first binary packet. Never resend a request on the stream.
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const deadline = Date.now() + 150000;
    let sentAt;
    while (!this.accepted) {
      if (this.dead) throw this.failure;
      if (this.phase === 'SUBSYSTEM' || this.phase === 'EXEC') sentAt = sentAt || Date.now();
      if (sentAt && Date.now() - sentAt > 6000) break;
      if (Date.now() > deadline) throw err('TIME', '未收到 SFTP 会话确认，请检查登录窗口。');
      await sleep(100);
    }
    await sleep(1800);
    if (this.dead) throw this.failure;
    this.step('INIT');
  }
  async init() {
    const r = await this.req(1, 2);
    if (r.int() !== 3) throw problem();
    this.step('HOME');
    while (r.i < r.b.length) {
      this.extensions.add(r.text());
      r.bytes();
    }
    const a = await this.req(16, 104, str('.'));
    if (!a.int()) throw problem();
    this.home = a.text();
    if (!this.home.startsWith('/')) throw problem();
    this.step('ROOT_OK');
    return this;
  }
  async stat(p, follow = true) {
    return (await this.req(follow ? 17 : 7, 105, str(p))).attrs();
  }
  async optional(p) {
    try {
      return await this.stat(p, false);
    } catch (e) {
      if (e.code === 2) return null;
      throw e;
    }
  }
  close(h) {
    return this.req(4, 101, str(h));
  }
  async list(p) {
    const h = (await this.req(11, 102, str(p))).bytes(),
      out = [];
    try {
      while (true) {
        let r;
        try {
          r = await this.req(12, 104, str(h));
        } catch (e) {
          if (e.code === 1) break;
          throw e;
        }
        const count = r.int();
        if (!count) break;
        for (let i = 0; i < count; i++) {
          const name = r.text();
          r.bytes();
          const a = r.attrs();
          if (name && name !== '.' && name !== '..' && !name.includes('/') && !name.includes('\0'))
            out.push([name, a]);
        }
        if (out.length > 100000) throw err('LIMIT', '此目录超过十万项，请直接连接更小的子目录。');
      }
      return out;
    } finally {
      await this.close(h);
    }
  }
  async read(p, a) {
    a = a || (await this.stat(p));
    if (isDir(a)) throw err('DIR', '请选择文件。');
    if (a.size > LIMIT) throw err('LIMIT', '仅编辑 16 MiB 以内的文件。大文件请用 SFTP 传输。');
    const h = (await this.req(3, 102, str(p), uint(1), uint(0))).bytes();
    try {
      const data = Buffer.alloc(a.size);
      for (let k = 0; k < data.length; ) {
        const len = Math.min(32768, data.length - k);
        const d = (await this.req(5, 103, str(h), offset(k), uint(len))).bytes();
        if (!d.length || d.length > len) throw problem();
        d.copy(data, k);
        k += d.length;
      }
      return data;
    } finally {
      await this.close(h);
    }
  }
  async stage(p, data, mode) {
    const h = (await this.req(3, 102, str(p), uint(2 | 8 | 32), uint(4), uint(mode))).bytes();
    try {
      try {
        for (let k = 0; k < data.length; k += 32768) {
          await this.req(6, 101, str(h), offset(k), str(data.subarray(k, k + 32768)));
        }
      } finally {
        await this.close(h);
      }
    } catch (e) {
      await this.removeTemp(p);
      throw e;
    }
  }
  rename(a, b) {
    return this.req(18, 101, str(a), str(b));
  }
  mkdir(p) {
    return this.req(14, 101, str(p), uint(0));
  }
  async removeTemp(p) {
    try {
      await this.req(13, 101, str(p));
    } catch {}
  }
  async save(p, data, opts, base) {
    if (data.length > LIMIT) throw err('LIMIT', '最大可编辑文件为 16 MiB。');
    const orig = await this.optional(p);
    if (!orig && !opts.create) throw err(2, messages[2]);
    if (orig && !opts.overwrite) throw err('EXISTS', '文件已存在。');
    if (orig && isDir(orig)) throw err('DIR', '不能以文件覆盖目录。');
    if (orig && (isLink(orig) || (orig.mode & 0xf000) !== 0x8000 || orig.mode & 0o7000))
      throw err('TYPE', '仅允许保存常规文件。请打开链接指向的原文件。');
    const conflict = () =>
      err(
        'CONFLICT',
        '远端有更改或缺少原始版本。请将本地改动另存一份，再重新打开远程文件进行比较。',
      );
    if ((orig && !base) || (!orig && base)) throw conflict();
    if (orig && (orig.mtime !== base.mtime || orig.size !== base.size || orig.mode !== base.mode))
      throw conflict();
    // Verify write access without creation or truncation before staging a replacement.
    if (orig) await this.close((await this.req(3, 102, str(p), uint(2), uint(0))).bytes());
    const suffix = '.pku-edit-' + randomBytes(12).toString('hex');
    const tmp = posix.join(posix.dirname(p), suffix);
    await this.stage(tmp, data, orig ? orig.mode & 0o777 : 0o600);
    let staged = true;
    try {
      const next = await this.stat(tmp);
      if (next.size !== data.length) throw err('SIZE', '上传长度不匹配，未替换原文件。');
      if (orig) {
        if (next.uid !== orig.uid)
          throw err('TYPE', '文件属主不同，请另存为新文件以保留原文件属性。');
        if ((next.mode & 0o777) !== (orig.mode & 0o777))
          await this.req(9, 101, str(tmp), uint(4), uint(orig.mode & 0o777));
        const check = await this.optional(p);
        if (
          !check ||
          check.mtime !== orig.mtime ||
          check.mode !== orig.mode ||
          check.size !== orig.size ||
          hash(await this.read(p, check)) !== base.hash
        )
          throw conflict();
        if (this.extensions.has('posix-rename@openssh.com')) {
          await this.req(200, 101, str('posix-rename@openssh.com'), str(tmp), str(p));
        } else {
          const backup = tmp + '.prev';
          await this.rename(p, backup);
          try {
            await this.rename(tmp, p);
          } catch (e) {
            try {
              await this.rename(backup, p);
            } catch {
              throw err('RECOVER', '远端恢复失败。请检查原文件备份 ' + backup);
            }
            throw e;
          }
          await this.removeTemp(backup);
        }
      } else await this.rename(tmp, p);
      staged = false;
      const a = await this.stat(p);
      return { ...a, hash: hash(data) };
    } finally {
      if (staged) await this.removeTemp(tmp);
    }
  }
}
module.exports = { Session, err, isDir, isLink, hash };
