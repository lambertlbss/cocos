import { spawn } from 'child_process';
import { lstat, stat } from 'fs/promises';
import { dirname, delimiter, isAbsolute, join, relative, sep } from 'path';
import { createInterface } from 'readline';
import { checkedPath, missing, root } from './assets-core';

// This is a local completeness check, not an SVN update or a check of teammates'
// private edits. Do not resolve executables from the current project directory.
async function executable(names: string[]): Promise<string | undefined> {
    for (const name of names) {
        for (const folder of (process.env.PATH ?? '').split(delimiter)) {
            if (!isAbsolute(folder)) continue;
            const path = join(folder, process.platform === 'win32' ? name + '.exe' : name);
            const rel = relative(root(), path);
            if (!isAbsolute(rel) && !rel.startsWith('..' + sep)) continue;
            try { if ((await stat(path)).isFile()) return path; } catch { /* next PATH entry */ }
        }
    }
    return undefined;
}

function run(file: string, args: string[], inspect: (line: string) => void): Promise<void> {
    return new Promise((resolve, reject) => {
        const proc = spawn(file, args, { windowsHide: true, cwd: dirname(file), stdio: ['ignore', 'pipe', 'pipe'] });
        let message = '';
        const timer = setTimeout(() => { message = 'SVN 工作副本检查超时。'; proc.kill(); }, 120000);
        proc.stderr.on('data', () => { message ||= 'SVN 工作副本检查返回警告。'; });
        proc.once('error', () => { clearTimeout(timer); reject(new Error('无法启动本地 SVN 工作副本检查。')); });
        const lines = createInterface({ input: proc.stdout, crlfDelay: Infinity });
        lines.on('line', line => {
            try { if (!message) inspect(line); }
            catch (err) { message = (err as Error).message; proc.kill(); }
        });
        proc.once('close', code => {
            clearTimeout(timer);
            if (message || code !== 0) reject(new Error(message || '无法核实 SVN 工作副本完整性。'));
            else resolve();
        });
    });
}

async function checkClient(svn: string, assets: string): Promise<void> {
    let depth = false;
    await run(svn, ['info', '--non-interactive', '--no-auth-cache', '--xml', '--depth', 'infinity', assets + '@'], line => {
        const m = /<depth>([^<]+)<\/depth>/.exec(line);
        if (!m) return;
        if (m[1] !== 'infinity') throw new Error('发现 SVN 稀疏检出，禁止清理。');
        depth = true;
    });
    if (!depth) throw new Error('无法确认 SVN 检出深度。');
    let image = false;
    await run(svn, ['status', '--non-interactive', '--no-auth-cache', '--xml', '--ignore-externals', assets + '@'], line => {
        if (line.includes('path="')) image = /\.(png|jpe?g|webp)(\.meta)?"/i.test(line);
        if (/(?:item|props)="(?:conflicted|incomplete|external|obstructed)"|tree-conflicted="true"/.test(line)
            || (!image && /item="(?:missing|deleted)"/.test(line))) {
            throw new Error('SVN 工作副本有冲突、外部目录或缺失项，禁止清理。');
        }
    });
}

// TortoiseSVN installations may omit svn.exe. Only read the local wc-ng DB
// through the standard library, in isolated mode, with an immutable connection.
// User paths are argv and bound SQL parameters. Never run project Python modules.
const inspectWorkingCopy = String.raw`
import pathlib, sqlite3, sys
db = sqlite3.connect(pathlib.Path(sys.argv[1]).as_uri() + '?mode=ro&immutable=1', uri=True)
db.execute("PRAGMA query_only=ON")
db.execute("PRAGMA trusted_schema=OFF")
p = sys.argv[2]
scope = "(? = '' OR local_relpath = ? OR substr(local_relpath,1,length(?)+1) = ? || '/')"
args = (p,p,p,p)
def exists(table, cond):
    return db.execute("SELECT 1 FROM " + table + " WHERE " + scope + " AND (" + cond + ") LIMIT 1", args).fetchone()
valid = db.execute("SELECT 1 FROM NODES WHERE local_relpath=? AND kind='dir' AND presence='normal' AND depth='infinity'", (p,)).fetchone()
invalid = exists("NODES", "presence IN ('excluded','server-excluded','incomplete') OR (kind='dir' AND presence='normal' AND depth IS NOT 'infinity')")
invalid = invalid or exists("ACTUAL_NODE", "conflict_data IS NOT NULL")
invalid = invalid or db.execute("SELECT 1 FROM WC_LOCK LIMIT 1").fetchone()
wc = pathlib.Path(sys.argv[1]).parent.parent
if valid and not invalid:
    for (path,) in db.execute("SELECT local_relpath FROM NODES WHERE " + scope + " AND kind='file' AND presence='normal'", args):
        if path.lower().removesuffix('.meta').endswith(('.png','.jpeg','.jpg','.webp')):
            continue
        if pathlib.Path(path).anchor or '..' in pathlib.Path(path).parts or not (wc / path).is_file():
            invalid = True
            break
db.close()
print('complete' if valid and not invalid else 'blocked')
`;

async function idleDatabase(db: string): Promise<void> {
    for (const suffix of ['-journal', '-wal']) {
        try {
            if ((await lstat(db + suffix)).size > 0) throw new Error('SVN 正在修改工作副本，请稍后重试。');
        } catch (error) { if (!missing(error)) throw error; }
    }
}

async function checkLocalDb(db: string, prefix: string): Promise<void> {
    const python = await executable(process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python']);
    if (!python) throw new Error('无法确认 SVN 检出范围。缺少本地 SVN 命令行或 Python 3。');
    let valid = false;
    await run(python, ['-I', '-B', '-S', '-c', inspectWorkingCopy, db, prefix], line => { valid = line === 'complete'; });
    if (!valid) throw new Error('SVN 检出不完整、存在冲突或工作副本已锁定。');
}

/** Recheck the DB file after scanning to catch an intervening update/checkout. */
export async function checkWorkingCopy(): Promise<() => Promise<void>> {
    const assets = await checkedPath(join(root(), 'assets'), true);
    let cursor = assets;
    while (true) {
        const admin = join(cursor, '.svn');
        try {
            const entry = await lstat(admin);
            if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error('SVN 目录异常。');
            break;
        } catch (e) { if (!missing(e)) throw e; }
        if (dirname(cursor) === cursor) return async () => {};
        cursor = dirname(cursor);
    }
    const db = join(cursor, '.svn', 'wc.db');
    const before = await lstat(db);
    if (!before.isFile() || before.isSymbolicLink()) throw new Error('无法确认 SVN 数据库。');
    await idleDatabase(db);
    const svn = await executable(['svn']);
    if (svn) await checkClient(svn, assets);
    else await checkLocalDb(db, relative(cursor, assets).split(sep).join('/'));
    return async () => {
        await idleDatabase(db);
        const now = await lstat(db);
        if (before.ino !== now.ino || before.mtimeMs !== now.mtimeMs || before.size !== now.size) {
            throw new Error('检查期间 SVN 工作副本发生变化，暂时禁止清理。');
        }
    };
}
