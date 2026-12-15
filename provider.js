'use strict';
const vscode = require('vscode'),
  path = require('node:path').posix;
const { isDir, isLink, hash, err } = require('./sftp');
const FT = vscode.FileType,
  FE = vscode.FileSystemError,
  CE = vscode.FileChangeType;
const entryType = (a) => (isDir(a) ? FT.Directory : isLink(a) ? FT.SymbolicLink : FT.File);
const fileStat = (a) => ({ type: entryType(a), size: a.size, mtime: a.mtime, ctime: 0 });
const quietDirectory = () => ({ type: FT.Directory, size: 0, mtime: 0, ctime: 0 });
const errors = {
  2: 'FileNotFound',
  3: 'NoPermissions',
  EXISTS: 'FileExists',
  DIR: 'FileIsADirectory',
  OFF: 'Unavailable',
  TIME: 'Unavailable',
  CONFLICT: 'NoPermissions',
  TYPE: 'NoPermissions',
};
const scheme = 'pkusftp';
function localError(e, uri) {
  if (e instanceof FE) return e;
  const method = errors[e.code];
  if (method) return FE[method](e.code === 'CONFLICT' || e.code === 'TYPE' ? e.message : uri);
  return new FE(e.message || '远程文件操作失败。');
}
function validate(uri) {
  if (
    uri.scheme !== scheme ||
    !['home', 'node'].includes(uri.authority) ||
    !uri.path.startsWith('/') ||
    /[\0\r\n]/.test(uri.path) ||
    uri.path.split('/').includes('..')
  )
    throw FE.NoPermissions(uri);
}
const parent = (uri) => uri.with({ path: path.dirname(uri.path) });
const isRoot = (u) => u.authority === 'home' && u.path === '/';
class Files {
  constructor() {
    this.changes = new vscode.EventEmitter();
    this.onDidChangeFile = this.changes.event;
    this.session = null;
    this.versions = new Map();
    this.writes = new Set();
    this.watched = new Map();
  }
  watch(uri) {
    const id = Symbol();
    this.watched.set(id, uri);
    return new vscode.Disposable(() => this.watched.delete(id));
  }
  invalidate(...items) {
    this.changes.fire(items.map(([uri, type]) => ({ uri, type: type || CE.Changed })));
  }
  refresh() {
    const folders = (vscode.workspace.workspaceFolders || [])
      .filter((x) => x.uri.scheme === scheme)
      .map((x) => x.uri);
    const all = new Map([...folders, ...this.watched.values()].map((u) => [u.toString(), u]));
    this.invalidate(...[...all.values()].map((u) => [u]));
  }
  get online() {
    return this.session && !this.session.dead;
  }
  resolve(uri) {
    validate(uri);
    if (!this.online && uri.path.startsWith('/.vscode/')) throw FE.FileNotFound(uri);
    if (!this.online) throw FE.Unavailable('请先连接北极星。');
    return uri.authority === 'home'
      ? path.join(this.session.home, uri.path)
      : path.normalize(uri.path);
  }
  async call(uri, fn) {
    const p = this.resolve(uri);
    try {
      return await fn(this.session, p);
    } catch (e) {
      throw localError(e, uri);
    }
  }
  async stat(u) {
    if (isRoot(u) && !this.online) return quietDirectory();
    return this.call(u, async (s, p) => {
      const a = await s.stat(p, false),
        st = fileStat(a);
      if (isLink(a)) {
        const target = await s.stat(p);
        return {
          ...fileStat(target),
          type: entryType(target) | FT.SymbolicLink,
          permissions: vscode.FilePermission.Readonly,
        };
      }
      return st;
    });
  }
  async readDirectory(u) {
    if (isRoot(u) && !this.online) return [];
    return this.call(u, async (s, p) => {
      const seed = s.initialEntries;
      const entries =
        seed && seed.path === p && Date.now() - seed.at < 5000 ? seed.entries : await s.list(p);
      if (seed === s.initialEntries && seed?.path === p) s.initialEntries = null;
      const result = entries.map(([name, a]) => [name, entryType(a)]);
      const links = [];
      entries.forEach(([name, a], i) => {
        if (isLink(a) || !a.mode) links.push(i);
      });
      const resolveTypes = async () => {
        while (links.length) {
          const i = links.pop(),
            [name, a] = entries[i];
          try {
            result[i][1] =
              entryType(await s.stat(path.join(p, name))) | (isLink(a) ? FT.SymbolicLink : 0);
          } catch {
            result[i][1] = FT.Unknown;
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, links.length) }, resolveTypes));
      return result;
    });
  }
  async readFile(u) {
    return this.call(u, async (s, p) => {
      const a = await s.stat(p);
      const b = await s.read(p, a);
      if (
        !this.writes.has(p) &&
        !vscode.workspace.textDocuments.some((d) => d.isDirty && d.uri.toString() === u.toString())
      )
        this.versions.set(p, { ...a, hash: hash(b) });
      return b;
    });
  }
  async writeFile(u, data, opts) {
    await this.call(u, async (s, p) => {
      if (this.writes.has(p)) throw err('BUSY', '上次保存尚未完成。');
      this.writes.add(p);
      try {
        const base = this.versions.get(p);
        const a = await s.save(p, Buffer.from(data), opts, base);
        this.versions.set(p, a);
        this.invalidate([u, base ? CE.Changed : CE.Created], [parent(u)]);
      } finally {
        this.writes.delete(p);
      }
    });
  }
  async createDirectory(u) {
    await this.call(u, (s, p) => s.mkdir(p));
    this.invalidate([u, CE.Created], [parent(u)]);
  }
  async rename(a, b) {
    const dst = this.resolve(b);
    await this.call(a, async (s, src) => {
      if (src === s.home || src === '/' || (await s.optional(dst)))
        throw FE.NoPermissions('不能移动根目录或覆盖已有路径。');
      if (this.writes.size) throw FE.Unavailable('请等待保存结束。');
      await s.rename(src, dst);
      for (const [k, v] of [...this.versions]) {
        if (k === src || k.startsWith(src + '/')) {
          this.versions.delete(k);
          this.versions.set(dst + k.slice(src.length), v);
        }
      }
    });
    this.invalidate([a, CE.Deleted], [b, CE.Created], [parent(a)], [parent(b)]);
  }
  delete() {
    throw FE.NoPermissions('此扩展未开放删除远程文件的操作。');
  }
  dispose() {
    this.session?.stop();
    this.changes.dispose();
  }
}
module.exports = { Files, scheme };
