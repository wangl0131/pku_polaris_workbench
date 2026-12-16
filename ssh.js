'use strict';

const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const { isIPv4 } = require('node:net');
const { basename, dirname, isAbsolute, join, resolve } = require('node:path');
const { promisify } = require('node:util');
const { err } = require('./sftp');

const run = promisify(execFile);
const sshAlias = 'pku-polaris';
const sshDir = join(
  process.env.SystemRoot || process.env.windir || 'C:\\Windows',
  'System32',
  'OpenSSH',
);
const sshExe = join(sshDir, 'ssh.exe');
const supportedKey = /^(ssh-rsa|ssh-ed25519|ecdsa-sha2-nistp(256|384|521))$/;

function validUsername(value) {
  const [login, node, system, extra] = value.split('/');
  return (
    extra === undefined &&
    /^[-.\w]+$/.test(login) &&
    isIPv4(node || '') &&
    typeof system === 'string' &&
    /^[-.\w]+$/.test(system)
  );
}

function managedTarget({ host, username }) {
  if (!isIPv4(host) || typeof username !== 'string' || !validUsername(username))
    throw err('CONFIG', '请填写堡垒机 IPv4 地址和“登录账号/登录节点IP/系统账号”。');
  return {
    alias: sshAlias,
    host,
    username,
    port: 22,
    options: ['-F', 'none', '-o', 'HostName=' + host, '-o', 'User=' + username, '-p', '22'],
    managed: true,
  };
}

function validAlias(value) {
  return typeof value === 'string' && /^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u.test(value);
}

// Discover explicit names without executing Match commands. OpenSSH resolves the selected name.
async function listAliases(
  configFile,
  userProfile = process.env.USERPROFILE,
  programData = process.env.ProgramData,
) {
  const aliases = new Map();
  const seen = new Set();
  async function readConfig(filename, base) {
    try {
      const real = await fs.realpath(filename);
      if (seen.has(real) || !(await fs.stat(real)).isFile()) return;
      seen.add(real);
      const config = await fs.readFile(real, 'utf8');
      for (const line of config.split(/\r?\n/)) {
        const directive = line.match(/^\s*(Host|Include)(?:\s*=\s*|\s+)(.*)$/i);
        if (!directive) continue;
        const words = [];
        for (const token of directive[2].match(/"[^"]*"|'[^']*'|\S+/g) || []) {
          if (token.startsWith('#')) break;
          words.push(token.replace(/^(['"])(.*)\1$/, '$2'));
        }
        if (directive[1].toLowerCase() === 'host') {
          for (const alias of words) if (validAlias(alias)) aliases.set(alias.toLowerCase(), alias);
        } else {
          for (const include of words) {
            const path = resolve(base, include.replace(/^~[\\/]/, userProfile + '/'));
            if (!/[*?]/.test(path)) {
              await readConfig(path, base);
              continue;
            }
            const directory = dirname(path);
            if (/[*?]/.test(directory)) continue;
            const pattern = basename(path)
              .split(/([*?])/)
              .map((part) => {
                if (part === '*') return '.*';
                if (part === '?') return '.';
                return part.replace(/[.*+?^{}()|[\]\\]/g, '\\$&');
              })
              .join('');
            const matches = new RegExp('^' + pattern + '$', 'i');
            const entries = await fs.readdir(directory).catch(() => []);
            for (const entry of entries.sort()) {
              if (matches.test(entry)) await readConfig(join(directory, entry), base);
            }
          }
        }
      }
    } catch {
      // An inaccessible include does not prevent choosing or entering another alias.
    }
  }
  const userBase = join(userProfile, '.ssh');
  await readConfig(configFile || join(userBase, 'config'), userBase);
  if (!configFile && programData) {
    const systemBase = join(programData, 'ssh');
    await readConfig(join(systemBase, 'ssh_config'), systemBase);
  }
  return [...aliases.values()].sort((a, b) => a.localeCompare(b));
}

async function existingTarget(alias, configFile) {
  if (!validAlias(alias)) throw err('CONFIG', '请输入 SSH 配置里的 Host 别名。');
  if (configFile && !isAbsolute(configFile)) throw err('CONFIG', 'SSH 配置文件必须使用绝对路径。');
  const options = configFile ? ['-F', configFile] : [];
  let config;
  try {
    config = (
      await run(sshExe, [...options, '-G', '-T', alias], {
        windowsHide: true,
        timeout: 8000,
        maxBuffer: 128 * 1024,
      })
    ).stdout;
  } catch (error) {
    if (error.code === 'ENOENT')
      throw err('CONFIG', '找不到 Windows OpenSSH 客户端。请在 Windows 设置的“可选功能”中安装。');
    throw err('CONFIG', '无法读取该 SSH 别名。请在 PowerShell 中用 ssh -G -T 加别名核对。');
  }
  const item = (name) => config.match(new RegExp('^' + name + ' (.+)$', 'm'))?.[1].trim();
  const host = item('hostname');
  return {
    alias,
    host,
    port: Number(item('port')),
    username: item('user') || '',
    proxy: [item('proxyjump'), item('proxycommand')].some((option) => option && option !== 'none'),
    options,
  };
}

async function readHostKeys(host, filename) {
  try {
    await fs.stat(filename);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw err('KEY', '无法访问已知主机文件。请检查 Windows OpenSSH 的配置。');
  }
  try {
    const { stdout } = await run(join(sshDir, 'ssh-keygen.exe'), ['-F', host, '-f', filename], {
      windowsHide: true,
      timeout: 8000,
      maxBuffer: 128 * 1024,
    });
    return stdout.split(/\r?\n/).filter((line) => line && !line.startsWith('#'));
  } catch (error) {
    if (error.code === 1 && !error.stdout?.trim() && !error.stderr?.trim()) return [];
    throw err('KEY', '无法读取已知主机文件。请检查 Windows OpenSSH 的配置。');
  }
}

async function sharedProfile(target, approve, userProfile = process.env.USERPROFILE) {
  const { host, port, username } = target;
  if (!isIPv4(host) || port !== 22 || !validUsername(username) || target.proxy)
    throw err('CONFIG', '共享连接要求堡垒机 IPv4、22 端口和三段式用户名。可尝试使用系统 SSH。');

  const knownHosts = join(userProfile, '.ssh', 'known_hosts');
  const files = [knownHosts, join(userProfile, '.ssh', 'known_hosts2')];
  if (process.env.ProgramData) files.push(join(process.env.ProgramData, 'ssh', 'ssh_known_hosts'));
  async function getKeys() {
    const lines = (await Promise.all(files.map((filename) => readHostKeys(host, filename)))).flat();
    if (lines.some((line) => /^@revoked\s/.test(line)))
      throw err('KEY', '检测到已撤销的主机密钥。请向北极星管理员核对。');
    const keys = lines
      .map((line) => line.trim().split(/\s+/))
      .filter(([, type, data]) => supportedKey.test(type) && data)
      .map(([, , data]) => Buffer.from(data, 'base64'));
    if (lines.length && !keys.length)
      throw err('KEY', '没有可用的已知主机公钥。请用系统 SSH 核对当前配置。');
    return keys;
  }

  const keys = await getKeys();
  if (keys.length) return { host, port, username, keys };
  if (!approve) {
    const message = target.managed
      ? '请先点击“连接北极星”核对首次连接的主机指纹。'
      : '请先用 ssh pku-polaris 核对并信任主机指纹。';
    throw err('KEY', message);
  }

  return {
    host,
    port,
    username,
    keys,
    async approveHostKey(key, isActive) {
      const typeLength = key.length >= 4 ? key.readUInt32BE(0) : 0;
      const type = typeLength <= key.length - 4 ? key.toString('ascii', 4, 4 + typeLength) : '';
      if (!supportedKey.test(type)) throw err('KEY', '此主机公钥类型不受支持。');
      const fingerprint =
        'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
      if (!(await approve(fingerprint, type)) || !isActive()) throw err('CANCEL', '已取消连接。');
      // Another window may have trusted this host while the confirmation was open.
      const current = await getKeys();
      if (current.some((known) => known.equals(key))) return true;
      if (current.length) throw err('KEY', '主机公钥记录已变化。请重新核对指纹。');
      if (!isActive()) throw err('CANCEL', '已取消连接。');
      try {
        await fs.mkdir(dirname(knownHosts), { recursive: true });
        await fs.appendFile(
          knownHosts,
          '\n' + host + ' ' + type + ' ' + key.toString('base64') + '\n',
          {
            mode: 0o600,
          },
        );
      } catch {
        throw err('KEY', '无法保存已核对的主机指纹。请检查本机 .ssh 文件夹权限。');
      }
      return true;
    },
  };
}

module.exports = {
  sshAlias,
  sshExe,
  validAlias,
  validUsername,
  listAliases,
  managedTarget,
  existingTarget,
  sharedProfile,
};
