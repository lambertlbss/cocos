"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.checkWorkingCopy = checkWorkingCopy;
const child_process_1 = require("child_process");
const promises_1 = require("fs/promises");
const path_1 = require("path");
const readline_1 = require("readline");
const assets_core_1 = require("./assets-core");
// This is a local completeness check, not an SVN update or a check of teammates'
// private edits. Do not resolve executables from the current project directory.
async function executable(names) {
    var _a;
    for (const name of names) {
        for (const folder of ((_a = process.env.PATH) !== null && _a !== void 0 ? _a : '').split(path_1.delimiter)) {
            if (!(0, path_1.isAbsolute)(folder))
                continue;
            const path = (0, path_1.join)(folder, process.platform === 'win32' ? name + '.exe' : name);
            const rel = (0, path_1.relative)((0, assets_core_1.root)(), path);
            if (!(0, path_1.isAbsolute)(rel) && !rel.startsWith('..' + path_1.sep))
                continue;
            try {
                if ((await (0, promises_1.stat)(path)).isFile())
                    return path;
            }
            catch { /* next PATH entry */ }
        }
    }
    return undefined;
}
function run(file, args, inspect) {
    return new Promise((resolve, reject) => {
        const proc = (0, child_process_1.spawn)(file, args, { windowsHide: true, cwd: (0, path_1.dirname)(file), stdio: ['ignore', 'pipe', 'pipe'] });
        let message = '';
        const timer = setTimeout(() => { message = 'SVN 工作副本检查超时。'; proc.kill(); }, 120000);
        proc.stderr.on('data', () => { message || (message = 'SVN 工作副本检查返回警告。'); });
        proc.once('error', () => { clearTimeout(timer); reject(new Error('无法启动本地 SVN 工作副本检查。')); });
        const lines = (0, readline_1.createInterface)({ input: proc.stdout, crlfDelay: Infinity });
        lines.on('line', line => {
            try {
                if (!message)
                    inspect(line);
            }
            catch (err) {
                message = err.message;
                proc.kill();
            }
        });
        proc.once('close', code => {
            clearTimeout(timer);
            if (message || code !== 0)
                reject(new Error(message || '无法核实 SVN 工作副本完整性。'));
            else
                resolve();
        });
    });
}
async function checkClient(svn, assets) {
    let depth = false;
    await run(svn, ['info', '--non-interactive', '--no-auth-cache', '--xml', '--depth', 'infinity', assets + '@'], line => {
        const m = /<depth>([^<]+)<\/depth>/.exec(line);
        if (!m)
            return;
        if (m[1] !== 'infinity')
            throw new Error('发现 SVN 稀疏检出，禁止清理。');
        depth = true;
    });
    if (!depth)
        throw new Error('无法确认 SVN 检出深度。');
    let image = false;
    await run(svn, ['status', '--non-interactive', '--no-auth-cache', '--xml', '--ignore-externals', assets + '@'], line => {
        if (line.includes('path="'))
            image = /\.(png|jpe?g|webp)(\.meta)?"/i.test(line);
        if (/(?:item|props)="(?:conflicted|incomplete|external|obstructed)"|tree-conflicted="true"/.test(line)
            || (!image && /item="(?:missing|deleted)"/.test(line))) {
            throw new Error('SVN 工作副本有冲突、外部目录或缺失项，禁止清理。');
        }
    });
}
// TortoiseSVN installations may omit svn.exe. Only read the local wc-ng DB
// through the standard library, in isolated mode, with an immutable connection.
// User paths are argv and bound SQL parameters. Never run project Python modules.
const inspectWorkingCopy = String.raw `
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
async function idleDatabase(db) {
    for (const suffix of ['-journal', '-wal']) {
        try {
            if ((await (0, promises_1.lstat)(db + suffix)).size > 0)
                throw new Error('SVN 正在修改工作副本，请稍后重试。');
        }
        catch (error) {
            if (!(0, assets_core_1.missing)(error))
                throw error;
        }
    }
}
async function checkLocalDb(db, prefix) {
    const python = await executable(process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python']);
    if (!python)
        throw new Error('无法确认 SVN 检出范围。缺少本地 SVN 命令行或 Python 3。');
    let valid = false;
    await run(python, ['-I', '-B', '-S', '-c', inspectWorkingCopy, db, prefix], line => { valid = line === 'complete'; });
    if (!valid)
        throw new Error('SVN 检出不完整、存在冲突或工作副本已锁定。');
}
/** Recheck the DB file after scanning to catch an intervening update/checkout. */
async function checkWorkingCopy() {
    const assets = await (0, assets_core_1.checkedPath)((0, path_1.join)((0, assets_core_1.root)(), 'assets'), true);
    let cursor = assets;
    while (true) {
        const admin = (0, path_1.join)(cursor, '.svn');
        try {
            const entry = await (0, promises_1.lstat)(admin);
            if (!entry.isDirectory() || entry.isSymbolicLink())
                throw new Error('SVN 目录异常。');
            break;
        }
        catch (e) {
            if (!(0, assets_core_1.missing)(e))
                throw e;
        }
        if ((0, path_1.dirname)(cursor) === cursor)
            return async () => { };
        cursor = (0, path_1.dirname)(cursor);
    }
    const db = (0, path_1.join)(cursor, '.svn', 'wc.db');
    const before = await (0, promises_1.lstat)(db);
    if (!before.isFile() || before.isSymbolicLink())
        throw new Error('无法确认 SVN 数据库。');
    await idleDatabase(db);
    const svn = await executable(['svn']);
    if (svn)
        await checkClient(svn, assets);
    else
        await checkLocalDb(db, (0, path_1.relative)(cursor, assets).split(path_1.sep).join('/'));
    return async () => {
        await idleDatabase(db);
        const now = await (0, promises_1.lstat)(db);
        if (before.ino !== now.ino || before.mtimeMs !== now.mtimeMs || before.size !== now.size) {
            throw new Error('检查期间 SVN 工作副本发生变化，暂时禁止清理。');
        }
    };
}
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiYXNzZXRzLXdvcmt0cmVlLmpzIiwic291cmNlUm9vdCI6IiIsInNvdXJjZXMiOlsiLi4vLi4vc291cmNlL29wdGltaXphdGlvbi9hc3NldHMtd29ya3RyZWUudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6Ijs7QUEwR0EsNENBMkJDO0FBcklELGlEQUFzQztBQUN0QywwQ0FBMEM7QUFDMUMsK0JBQTJFO0FBQzNFLHVDQUEyQztBQUMzQywrQ0FBMkQ7QUFFM0QsaUZBQWlGO0FBQ2pGLGdGQUFnRjtBQUNoRixLQUFLLFVBQVUsVUFBVSxDQUFDLEtBQWU7O0lBQ3JDLEtBQUssTUFBTSxJQUFJLElBQUksS0FBSyxFQUFFLENBQUM7UUFDdkIsS0FBSyxNQUFNLE1BQU0sSUFBSSxDQUFDLE1BQUEsT0FBTyxDQUFDLEdBQUcsQ0FBQyxJQUFJLG1DQUFJLEVBQUUsQ0FBQyxDQUFDLEtBQUssQ0FBQyxnQkFBUyxDQUFDLEVBQUUsQ0FBQztZQUM3RCxJQUFJLENBQUMsSUFBQSxpQkFBVSxFQUFDLE1BQU0sQ0FBQztnQkFBRSxTQUFTO1lBQ2xDLE1BQU0sSUFBSSxHQUFHLElBQUEsV0FBSSxFQUFDLE1BQU0sRUFBRSxPQUFPLENBQUMsUUFBUSxLQUFLLE9BQU8sQ0FBQyxDQUFDLENBQUMsSUFBSSxHQUFHLE1BQU0sQ0FBQyxDQUFDLENBQUMsSUFBSSxDQUFDLENBQUM7WUFDL0UsTUFBTSxHQUFHLEdBQUcsSUFBQSxlQUFRLEVBQUMsSUFBQSxrQkFBSSxHQUFFLEVBQUUsSUFBSSxDQUFDLENBQUM7WUFDbkMsSUFBSSxDQUFDLElBQUEsaUJBQVUsRUFBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEdBQUcsQ0FBQyxVQUFVLENBQUMsSUFBSSxHQUFHLFVBQUcsQ0FBQztnQkFBRSxTQUFTO1lBQzlELElBQUksQ0FBQztnQkFBQyxJQUFJLENBQUMsTUFBTSxJQUFBLGVBQUksRUFBQyxJQUFJLENBQUMsQ0FBQyxDQUFDLE1BQU0sRUFBRTtvQkFBRSxPQUFPLElBQUksQ0FBQztZQUFDLENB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LEVBQUUsTUFBTSxDQUFDLENBQUMsS0FBSyxDQUFDLFVBQUcsQ0FBQyxDQUFDLElBQUksQ0FBQyxHQUFHLENBQUMsQ0FBQyxDQUFDO0lBQzNFLE9BQU8sS0FBSyxJQUFJLEVBQUU7UUFDZCxNQUFNLFlBQVksQ0FBQyxFQUFFLENBQUMsQ0FBQztRQUN2QixNQUFNLEdBQUcsR0FBRyxNQUFNLElBQUEsZ0JBQUssRUFBQyxFQUFFLENBQUMsQ0FBQztRQUM1QixJQUFJLE1BQU0sQ0FBQyxHQUFHLEtBQUssR0FBRyxDQUFDLEdBQUcsSUFBSSxNQUFNLENBQUMsT0FBTyxLQUFLLEdBQUcsQ0FBQyxPQUFPLElBQUksTUFBTSxDQUFDLElBQUksS0FBSyxHQUFHLENBQUMsSUFBSSxFQUFFLENBQUM7WUFDdkYsTUFBTSxJQUFJLEtBQUssQ0FBQywyQkFBMkIsQ0FBQyxDQUFDO1FBQ2pELENBQUM7SUFDTCxDQUFDLENBQUM7QUFDTixDQUFDIiwic291cmNlc0NvbnRlbnQiOlsiaW1wb3J0IHsgc3Bhd24gfSBmcm9tICdjaGlsZF9wcm9jZXNzJztcbmltcG9ydCB7IGxzdGF0LCBzdGF0IH0gZnJvbSAnZnMvcHJvbWlzZXMnO1xuaW1wb3J0IHsgZGlybmFtZSwgZGVsaW1pdGVyLCBpc0Fic29sdXRlLCBqb2luLCByZWxhdGl2ZSwgc2VwIH0gZnJvbSAncGF0aCc7XG5pbXBvcnQgeyBjcmVhdGVJbnRlcmZhY2UgfSBmcm9tICdyZWFkbGluZSc7XG5pbXBvcnQgeyBjaGVja2VkUGF0aCwgbWlzc2luZywgcm9vdCB9IGZyb20gJy4vYXNzZXRzLWNvcmUnO1xuXG4vLyBUaGlzIGlzIGEgbG9jYWwgY29tcGxldGVuZXNzIGNoZWNrLCBub3QgYW4gU1ZOIHVwZGF0ZSBvciBhIGNoZWNrIG9mIHRlYW1tYXRlcydcbi8vIHByaXZhdGUgZWRpdHMuIERvIG5vdCByZXNvbHZlIGV4ZWN1dGFibGVzIGZyb20gdGhlIGN1cnJlbnQgcHJvamVjdCBkaXJlY3RvcnkuXG5hc3luYyBmdW5jdGlvbiBleGVjdXRhYmxlKG5hbWVzOiBzdHJpbmdbXSk6IFByb21pc2U8c3RyaW5nIHwgdW5kZWZpbmVkPiB7XG4gICAgZm9yIChjb25zdCBuYW1lIG9mIG5hbWVzKSB7XG4gICAgICAgIGZvciAoY29uc3QgZm9sZGVyIG9mIChwcm9jZXNzLmVudi5QQVRIID8/ICcnKS5zcGxpdChkZWxpbWl0ZXIpKSB7XG4gICAgICAgICAgICBpZiAoIWlzQWJzb2x1dGUoZm9sZGVyKSkgY29udGludWU7XG4gICAgICAgICAgICBjb25zdCBwYXRoID0gam9pbihmb2xkZXIsIHByb2Nlc3MucGxhdGZvcm0gPT09ICd3aW4zMicgPyBuYW1lICsgJy5leGUnIDogbmFtZSk7XG4gICAgICAgICAgICBjb25zdCByZWwgPSByZWxhdGl2ZShyb290KCksIHBhdGgpO1xuICAgICAgICAgICAgaWYgKCFpc0Fic29sdXRlKHJlbCkgJiYgIXJlbC5zdGFydHNXaXRoKCcuLicgKyBzZXApKSBjb250aW51ZTtcbiAgICAgICAgICAgIHRyeSB7IGlmICgoYXdhaXQgc3RhdChwYXRoKSkuaXNGaWxlKCkpIHJldHVybiBwYXRoOyB9IGNhdGNoIHsgLyogbmV4dCBQQVRIIGVudHJ5ICovIH1cbiAgICAgICAgfVxuICAgIH1cbiAgICByZXR1cm4gdW5kZWZpbmVkO1xufVxuXG5mdW5jdGlvbiBydW4oZmlsZTogc3RyaW5nLCBhcmdzOiBzdHJpbmdbXSwgaW5zcGVjdDogKGxpbmU6IHN0cmluZykgPT4gdm9pZCk6IFByb21pc2U8dm9pZD4ge1xuICAgIHJldHVybiBuZXcgUHJvbWlzZSgocmVzb2x2ZSwgcmVqZWN0KSA9PiB7XG4gICAgICAgIGNvbnN0IHByb2MgPSBzcGF3bihmaWxlLCBhcmdzLCB7IHdpbmRvd3NIaWRlOiB0cnVlLCBjd2Q6IGRpcm5hbWUoZmlsZSksIHN0ZGlvOiBbJ2lnbm9yZScsICdwaXBlJywgJ3BpcGUnXSB9KTtcbiAgICAgICAgbGV0IG1lc3NhZ2UgPSAnJztcbiAgICAgICAgY29uc3QgdGltZXIgPSBzZXRUaW1lb3V0KCgpID0+IHsgbWVzc2FnZSA9ICdTVk4g5bel5L2c5Ymv5pys5qOA5p+l6LaF5pe244CCJzsgcHJvYy5raWxsKCk7IH0sIDEyMDAwMCk7XG4gICAgICAgIHByb2Muc3RkZXJyLm9uKCdkYXRhJywgKCkgPT4geyBtZXNzYWdlIHx8PSAnU1ZOIOW3peS9nOWJr+acrOajgOafpei/lOWbnuitpuWRiuOAgic7IH0pO1xuICAgICAgICBwcm9jLm9uY2UoJ2Vycm9yJywgKCkgPT4geyBjbGVhclRpbWVvdXQodGltZXIpOyByZWplY3QobmV3IEVycm9yKCfml6Dms5XlkK/liqjmnKzlnLAgU1ZOIOW3peS9nOWJr+acrOajgOafpeOAgicpKTsgfSk7XG4gICAgICAgIGNvbnN0IGxpbmVzID0gY3JlYXRlSW50ZXJmYWNlKHsgaW5wdXQ6IHByb2Muc3Rkb3V0LCBjcmxmRGVsYXk6IEluZmluaXR5IH0pO1xuICAgICAgICBsaW5lcy5vbignbGluZScsIGxpbmUgPT4ge1xuICAgICAgICAgICAgdHJ5IHsgaWYgKCFtZXNzYWdlKSBpbnNwZWN0KGxpbmUpOyB9XG4gICAgICAgICAgICBjYXRjaCAoZXJyKSB7IG1lc3NhZ2UgPSAoZXJyIGFzIEVycm9yKS5tZXNzYWdlOyBwcm9jLmtpbGwoKTsgfVxuICAgICAgICB9KTtcbiAgICAgICAgcHJvYy5vbmNlKCdjbG9zZScsIGNvZGUgPT4ge1xuICAgICAgICAgICAgY2xlYXJUaW1lb3V0KHRpbWVyKTtcbiAgICAgICAgICAgIGlmIChtZXNzYWdlIHx8IGNvZGUgIT09IDApIHJlamVjdChuZXcgRXJyb3IobWVzc2FnZSB8fCAn5peg5rOV5qC45a6eIFNWTiDlt6XkvZzlia/mnKzlrozmlbTmgKfjgIInKSk7XG4gICAgICAgICAgICBlbHNlIHJlc29sdmUoKTtcbiAgICAgICAgfSk7XG4gICAgfSk7XG59XG5cbmFzeW5jIGZ1bmN0aW9uIGNoZWNrQ2xpZW50KHN2bjogc3RyaW5nLCBhc3NldHM6IHN0cmluZyk6IFByb21pc2U8dm9pZD4ge1xuICAgIGxldCBkZXB0aCA9IGZhbHNlO1xuICAgIGF3YWl0IHJ1bihzdm4sIFsnaW5mbycsICctLW5vbi1pbnRlcmFjdGl2ZScsICctLW5vLWF1dGgtY2FjaGUnLCAnLS14bWwnLCAnLS1kZXB0aCcsICdpbmZpbml0eScsIGFzc2V0cyArICdAJ10sIGxpbmUgPT4ge1xuICAgICAgICBjb25zdCBtID0gLzxkZXB0aD4oW148XSspPFxcL2RlcHRoPi8uZXhlYyhsaW5lKTtcbiAgICAgICAgaWYgKCFtKSByZXR1cm47XG4gICAgICAgIGlmIChtWzFdICE9PSAnaW5maW5pdHknKSB0aHJvdyBuZXcgRXJyb3IoJ+WPkeeOsCBTVk4g56iA55aP5qOA5Ye677yM56aB5q2i5riF55CG44CCJyk7XG4gICAgICAgIGRlcHRoID0gdHJ1ZTtcbiAgICB9KTtcbiAgICBpZiAoIWRlcHRoKSB0aHJvdyBuZXcgRXJyb3IoJ+aXoOazleehruiupCBTVk4g5qOA5Ye65rex5bqm44CCJyk7XG4gICAgbGV0IGltYWdlID0gZmFsc2U7XG4gICAgYXdhaXQgcnVuKHN2biwgWydzdGF0dXMnLCAnLS1ub24taW50ZXJhY3RpdmUnLCAnLS1uby1hdXRoLWNhY2hlJywgJy0teG1sJywgJy0taWdub3JlLWV4dGVybmFscycsIGFzc2V0cyArICdAJ10sIGxpbmUgPT4ge1xuICAgICAgICBpZiAobGluZS5pbmNsdWRlcygncGF0aD1cIicpKSBpbWFnZSA9IC9cXC4ocG5nfGpwZT9nfHdlYnApKFxcLm1ldGEpP1wiL2kudGVzdChsaW5lKTtcbiAgICAgICAgaWYgKC8oPzppdGVtfHByb3BzKT1cIig/OmNvbmZsaWN0ZWR8aW5jb21wbGV0ZXxleHRlcm5hbHxvYnN0cnVjdGVkKVwifHRyZWUtY29uZmxpY3RlZD1cInRydWVcIi8udGVzdChsaW5lKVxuICAgICAgICAgICAgfHwgKCFpbWFnZSAmJiAvaXRlbT1cIig/Om1pc3Npbmd8ZGVsZXRlZClcIi8udGVzdChsaW5lKSkpIHtcbiAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcignU1ZOIOW3peS9nOWJr+acrOacieWGsueqgeOAgeWklumDqOebruW9leaIlue8uuWksemhue+8jOemgeatoua4heeQhuOAgicpO1xuICAgICAgICB9XG4gICAgfSk7XG59XG5cbi8vIFRvcnRvaXNlU1ZOIGluc3RhbGxhdGlvbnMgbWF5IG9taXQgc3ZuLmV4ZS4gT25seSByZWFkIHRoZSBsb2NhbCB3Yy1uZyBEQlxuLy8gdGhyb3VnaCB0aGUgc3RhbmRhcmQgbGlicmFyeSwgaW4gaXNvbGF0ZWQgbW9kZSwgd2l0aCBhbiBpbW11dGFibGUgY29ubmVjdGlvbi5cbi8vIFVzZXIgcGF0aHMgYXJlIGFyZ3YgYW5kIGJvdW5kIFNRTCBwYXJhbWV0ZXJzLiBOZXZlciBydW4gcHJvamVjdCBQeXRob24gbW9kdWxlcy5cbmNvbnN0IGluc3BlY3RXb3JraW5nQ29weSA9IFN0cmluZy5yYXdgXG5pbXBvcnQgcGF0aGxpYiwgc3FsaXRlMywgc3lzXG5kYiA9IHNxbGl0ZTMuY29ubmVjdChwYXRobGliLlBhdGgoc3lzLmFyZ3ZbMV0pLmFzX3VyaSgpICsgJz9tb2RlPXJvJmltbXV0YWJsZT0xJywgdXJpPVRydWUpXG5kYi5leGVjdXRlKFwiUFJBR01BIHF1ZXJ5X29ubHk9T05cIilcbmRiLmV4ZWN1dGUoXCJQUkFHTUEgdHJ1c3RlZF9zY2hlbWE9T0ZGXCIpXG5wID0gc3lzLmFyZ3ZbMl1cbnNjb3BlID0gXCIoPyA9ICcnIE9SIGxvY2FsX3JlbHBhdGggPSA/IE9SIHN1YnN0cihsb2NhbF9yZWxwYXRoLDEsbGVuZ3RoKD8pKzEpID0gPyB8fCAnLycpXCJcbmFyZ3MgPSAocCxwLHAscClcbmRlZiBleGlzdHModGFibGUsIGNvbmQpOlxuICAgIHJldHVybiBkYi5leGVjdXRlKFwiU0VMRUNUIDEgRlJPTSBcIiArIHRhYmxlICsgXCIgV0hFUkUgXCIgKyBzY29wZSArIFwiIEFORCAoXCIgKyBjb25kICsgXCIpIExJTUlUIDFcIiwgYXJncykuZmV0Y2hvbmUoKVxudmFsaWQgPSBkYi5leGVjdXRlKFwiU0VMRUNUIDEgRlJPTSBOT0RFUyBXSEVSRSBsb2NhbF9yZWxwYXRoPT8gQU5EIGtpbmQ9J2RpcicgQU5EIHByZXNlbmNlPSdub3JtYWwnIEFORCBkZXB0aD0naW5maW5pdHknXCIsIChwLCkpLmZldGNob25lKClcbmludmFsaWQgPSBleGlzdHMoXCJOT0RFU1wiLCBcInByZXNlbmNlIElOICgnZXhjbHVkZWQnLCdzZXJ2ZXItZXhjbHVkZWQnLCdpbmNvbXBsZXRlJykgT1IgKGtpbmQ9J2RpcicgQU5EIHByZXNlbmNlPSdub3JtYWwnIEFORCBkZXB0aCBJUyBOT1QgJ2luZmluaXR5JylcIilcbmludmFsaWQgPSBpbnZhbGlkIG9yIGV4aXN0cyhcIkFDVFVBTF9OT0RFXCIsIFwiY29uZmxpY3RfZGF0YSBJUyBOT1QgTlVMTFwiKVxuaW52YWxpZCA9IGludmFsaWQgb3IgZGIuZXhlY3V0ZShcIlNFTEVDVCAxIEZST00gV0NfTE9DSyBMSU1JVCAxXCIpLmZldGNob25lKClcbndjID0gcGF0aGxpYi5QYXRoKHN5cy5hcmd2WzFdKS5wYXJlbnQucGFyZW50XG5pZiB2YWxpZCBhbmQgbm90IGludmFsaWQ6XG4gICAgZm9yIChwYXRoLCkgaW4gZGIuZXhlY3V0ZShcIlNFTEVDVCBsb2NhbF9yZWxwYXRoIEZST00gTk9ERVMgV0hFUkUgXCIgKyBzY29wZSArIFwiIEFORCBraW5kPSdmaWxlJyBBTkQgcHJlc2VuY2U9J25vcm1hbCdcIiwgYXJncyk6XG4gICAgICAgIGlmIHBhdGgubG93ZXIoKS5yZW1vdmVzdWZmaXgoJy5tZXRhJykuZW5kc3dpdGgoKCcucG5nJywnLmpwZWcnLCcuanBnJywnLndlYnAnKSk6XG4gICAgICAgICAgICBjb250aW51ZVxuICAgICAgICBpZiBwYXRobGliLlBhdGgocGF0aCkuYW5jaG9yIG9yICcuLicgaW4gcGF0aGxpYi5QYXRoKHBhdGgpLnBhcnRzIG9yIG5vdCAod2MgLyBwYXRoKS5pc19maWxlKCk6XG4gICAgICAgICAgICBpbnZhbGlkID0gVHJ1ZVxuICAgICAgICAgICAgYnJlYWtcbmRiLmNsb3NlKClcbnByaW50KCdjb21wbGV0ZScgaWYgdmFsaWQgYW5kIG5vdCBpbnZhbGlkIGVsc2UgJ2Jsb2NrZWQnKVxuYDtcblxuYXN5bmMgZnVuY3Rpb24gaWRsZURhdGFiYXNlKGRiOiBzdHJpbmcpOiBQcm9taXNlPHZvaWQ+IHtcbiAgICBmb3IgKGNvbnN0IHN1ZmZpeCBvZiBbJy1qb3VybmFsJywgJy13YWwnXSkge1xuICAgICAgICB0cnkge1xuICAgICAgICAgICAgaWYgKChhd2FpdCBsc3RhdChkYiArIHN1ZmZpeCkpLnNpemUgPiAwKSB0aHJvdyBuZXcgRXJyb3IoJ1NWTiDmraPlnKjkv67mlLnlt6XkvZzlia/mnKzvvIzor7fnqI3lkI7ph43or5XjgIInKTtcbiAgICAgICAgfSBjYXRjaCAoZXJyb3IpIHsgaWYgKCFtaXNzaW5nKGVycm9yKSkgdGhyb3cgZXJyb3I7IH1cbiAgICB9XG59XG5cbmFzeW5jIGZ1bmN0aW9uIGNoZWNrTG9jYWxEYihkYjogc3RyaW5nLCBwcmVmaXg6IHN0cmluZyk6IFByb21pc2U8dm9pZD4ge1xuICAgIGNvbnN0IHB5dGhvbiA9IGF3YWl0IGV4ZWN1dGFibGUocHJvY2Vzcy5wbGF0Zm9ybSA9PT0gJ3dpbjMyJyA/IFsncHl0aG9uJywgJ3B5dGhvbjMnXSA6IFsncHl0aG9uMycsICdweXRob24nXSk7XG4gICAgaWYgKCFweXRob24pIHRocm93IG5ldyBFcnJvcign5peg5rOV56Gu6K6kIFNWTiDmo4Dlh7rojIPlm7TjgILnvLrlsJHmnKzlnLAgU1ZOIOWRveS7pOihjOaIliBQeXRob24gM+OAgicpO1xuICAgIGxldCB2YWxpZCA9IGZhbHNlO1xuICAgIGF3YWl0IHJ1bihweXRob24sIFsnLUknLCAnLUInLCAnLVMnLCAnLWMnLCBpbnNwZWN0V29ya2luZ0NvcHksIGRiLCBwcmVmaXhdLCBsaW5lID0+IHsgdmFsaWQgPSBsaW5lID09PSAnY29tcGxldGUnOyB9KTtcbiAgICBpZiAoIXZhbGlkKSB0aHJvdyBuZXcgRXJyb3IoJ1NWTiDmo4Dlh7rkuI3lrozmlbTjgIHlrZjlnKjlhrLnqoHmiJblt6XkvZzlia/mnKzlt7LplIHlrprjgIInKTtcbn1cblxuLyoqIFJlY2hlY2sgdGhlIERCIGZpbGUgYWZ0ZXIgc2Nhbm5pbmcgdG8gY2F0Y2ggYW4gaW50ZXJ2ZW5pbmcgdXBkYXRlL2NoZWNrb3V0LiAqL1xuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIGNoZWNrV29ya2luZ0NvcHkoKTogUHJvbWlzZTwoKSA9PiBQcm9taXNlPHZvaWQ+PiB7XG4gICAgY29uc3QgYXNzZXRzID0gYXdhaXQgY2hlY2tlZFBhdGgoam9pbihyb290KCksICdhc3NldHMnKSwgdHJ1ZSk7XG4gICAgbGV0IGN1cnNvciA9IGFzc2V0cztcbiAgICB3aGlsZSAodHJ1ZSkge1xuICAgICAgICBjb25zdCBhZG1pbiA9IGpvaW4oY3Vyc29yLCAnLnN2bicpO1xuICAgICAgICB0cnkge1xuICAgICAgICAgICAgY29uc3QgZW50cnkgPSBhd2FpdCBsc3RhdChhZG1pbik7XG4gICAgICAgICAgICBpZiAoIWVudHJ5LmlzRGlyZWN0b3J5KCkgfHwgZW50cnkuaXNTeW1ib2xpY0xpbmsoKSkgdGhyb3cgbmV3IEVycm9yKCdTVk4g55uu5b2V5byC5bi444CCJyk7XG4gICAgICAgICAgICBicmVhaztcbiAgICAgICAgfSBjYXRjaCAoZSkgeyBpZiAoIW1pc3NpbmcoZSkpIHRocm93IGU7IH1cbiAgICAgICAgaWYgKGRpcm5hbWUoY3Vyc29yKSA9PT0gY3Vyc29yKSByZXR1cm4gYXN5bmMgKCkgPT4ge307XG4gICAgICAgIGN1cnNvciA9IGRpcm5hbWUoY3Vyc29yKTtcbiAgICB9XG4gICAgY29uc3QgZGIgPSBqb2luKGN1cnNvciwgJy5zdm4nLCAnd2MuZGInKTtcbiAgICBjb25zdCBiZWZvcmUgPSBhd2FpdCBsc3RhdChkYik7XG4gICAgaWYgKCFiZWZvcmUuaXNGaWxlKCkgfHwgYmVmb3JlLmlzU3ltYm9saWNMaW5rKCkpIHRocm93IG5ldyBFcnJvcign5peg5rOV56Gu6K6kIFNWTiDmlbDmja7lupPjgIInKTtcbiAgICBhd2FpdCBpZGxlRGF0YWJhc2UoZGIpO1xuICAgIGNvbnN0IHN2biA9IGF3YWl0IGV4ZWN1dGFibGUoWydzdm4nXSk7XG4gICAgaWYgKHN2bikgYXdhaXQgY2hlY2tDbGllbnQoc3ZuLCBhc3NldHMpO1xuICAgIGVsc2UgYXdhaXQgY2hlY2tMb2NhbERiKGRiLCByZWxhdGl2ZShjdXJzb3IsIGFzc2V0cykuc3BsaXQoc2VwKS5qb2luKCcvJykpO1xuICAgIHJldHVybiBhc3luYyAoKSA9PiB7XG4gICAgICAgIGF3YWl0IGlkbGVEYXRhYmFzZShkYik7XG4gICAgICAgIGNvbnN0IG5vdyA9IGF3YWl0IGxzdGF0KGRiKTtcbiAgICAgICAgaWYgKGJlZm9yZS5pbm8gIT09IG5vdy5pbm8gfHwgYmVmb3JlLm10aW1lTXMgIT09IG5vdy5tdGltZU1zIHx8IGJlZm9yZS5zaXplICE9PSBub3cuc2l6ZSkge1xuICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKCfmo4Dmn6XmnJ/pl7QgU1ZOIOW3peS9nOWJr+acrOWPkeeUn+WPmOWMlu+8jOaaguaXtuemgeatoua4heeQhuOAgicpO1xuICAgICAgICB9XG4gICAgfTtcbn1cbiJdfQ==