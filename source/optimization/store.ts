import { createHash, randomBytes } from 'crypto';
import { join, relative, resolve, isAbsolute } from 'path';
import { lstat, readFile, readdir, realpath, unlink, rm } from 'fs/promises';
import { normalizeCocosUuid } from '../roundtrip/uuid';
import { acquireExclusiveFileLockWithin, atomicReplaceWithin, removeOwnedFileLockWithin } from '../roundtrip/storage-primitives';
import type { ImageSnapshot } from './assets';
import type { Patch } from './engine';

export function hash(value: string | Buffer): string {
    return createHash('sha256').update(value).digest('hex');
}
export function nonce(): string { return randomBytes(16).toString('hex'); }
export function project(): string {
    const path = Editor.Project.path;
    if (!path || !isAbsolute(path)) throw new Error('无法确认当前工程目录。');
    return resolve(path);
}
export function id(uuid: string): string {
    const key = normalizeCocosUuid(uuid);
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(key)) throw new Error('无效的 Prefab 资产 UUID。');
    return key;
}
export function folder(uuid: string): string {
    return join(project(), 'figma-data', 'roundtrip', id(uuid));
}
export function backupRoot(): string { return join(project(), 'temp', 'figma-importer', 'backup'); }
export function backupDir(uuid: string, batch: string): string {
    if (!/^[a-f0-9]{32}$/.test(batch)) throw new Error('恢复批次无效。');
    return join(backupRoot(), id(uuid), batch);
}
export function mappingPath(uuid: string, copyKey: string): string {
    if (!/^[a-f0-9]{64}$/.test(copyKey)) throw new Error('副本键无效。');
    return join(folder(uuid), copyKey + '.json');
}
export function ownerPath(uuid: string): string { return join(folder(uuid), 'owner.json'); }
export async function checkedPath(path: string): Promise<void> {
    const base = project();
    const rel = relative(base, path);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('路径超出当前工程。');
    let cursor = base;
    for (const part of rel.split(/[\\/]/)) {
        cursor = join(cursor, part);
        const stat = await lstat(cursor);
        if (stat.isSymbolicLink() || (stat.isFile() && stat.nlink !== 1)) throw new Error('路径存在链接，已阻止访问。');
    }
    if (relative(await realpath(base), await realpath(path)) !== rel) throw new Error('路径实际位置与预期不符。');
}
export async function optional(path: string): Promise<string | null> {
    try {
        await checkedPath(path);
        return await readFile(path, 'utf8');
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw err;
    }
}
export async function store(path: string, content: string): Promise<void> {
    await atomicReplaceWithin(project(), path, Buffer.from(content, 'utf8'));
}
export async function replaceRecord(path: string, expected: string | null, next: string | null): Promise<void> {
    if (await optional(path) !== expected) throw new Error('记录已被修改，请重新分析。');
    if (expected === next) return;
    if (next === null) await unlink(path);
    else await store(path, next);
}
export function record(value: object): string { return JSON.stringify(value, null, 2) + '\n'; }

export interface CopyRecord {
    version: 2;
    uuid: string;
    rootFileId: string;
    copy: string;
    origin: string;
    manual: Record<string, string>;
    mapped: Record<string, string>;
    revision?: number;
    manualSources?: Record<string,string>;
}
export function parseCopy(data: string | null, uuid: string, copy: string, origin: string): CopyRecord | undefined {
    if (data === null) return;
    const item = JSON.parse(data) as CopyRecord;
    if (item?.version !== 2 || item.uuid !== uuid || item.copy !== copy || item.origin !== origin || !item.rootFileId
        || [item.manual, item.mapped].some(map => !map || Array.isArray(map) || typeof map !== 'object'
            || Object.entries(map).some(([key, value]) => !/^[a-f0-9]{64}$/.test(key) || typeof value !== 'string'))) {
        throw new Error('副本关联、导出批次或记录版本不一致，请先核对原稿和 SVN 记录。');
    }
    return item;
}
export interface Owner { version: 2; uuid: string; rootFileId: string; mode: 'optimization'; previous: string | null }
export async function owner(uuid: string): Promise<Owner | undefined> {
    const data = await optional(ownerPath(uuid));
    if (data === null) {
        try {
            await checkedPath(folder(uuid));
            if ((await readdir(folder(uuid))).some(name => name.endsWith('.json'))) throw new Error('管理记录缺失，请先核对 figma-data/roundtrip。');
        } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
        return;
    }
    const value = JSON.parse(data) as Owner;
    if (value?.version !== 2 || value.uuid !== uuid || !value.rootFileId || value.mode !== 'optimization') {
        throw new Error('预制体管理记录异常，已停止写入。');
    }
    return value;
}
export async function assertOrdinary(uuid: string): Promise<void> {
    if (!/^[a-f0-9-]{36}$/i.test(normalizeCocosUuid(uuid))) return; // Non-asset identifiers cannot be optimization targets.
    if (await owner(id(uuid)) || await journal(id(uuid),'pending')) {
        throw new Error('此预制体已转为老界面优化管理或正在恢复，禁止普通重导、移动或清理。请切换至「老界面优化」。');
    }
}

// Serialize asset creation, edits and cleanup across all copies, including separate Creator processes.
export async function exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const root = project(), path = join(root,'temp','figma-importer','optimization.lock');
    const old = await optional(path);
    if (old !== null) {
        const pid = JSON.parse(old)?.pid;
        if (Number.isSafeInteger(pid) && pid > 0) {
            try { process.kill(pid, 0); }
            catch (error) {
                if ((error as NodeJS.ErrnoException).code === 'ESRCH') await removeOwnedFileLockWithin(root, path, Buffer.from(old));
            }
        }
    }
    const lock = await acquireExclusiveFileLockWithin(root, path, Buffer.from(record({pid:process.pid, key:nonce()})));
    try { return await fn(); } finally { await lock.release(); }
}

export interface Backup {
    version: 2; uuid: string; rootFileId: string; url: string; batch: string; copy: string;
    before: string; meta: string; after: string;
    oldRecord: string | null; newRecord: string;
    old: ImageSnapshot[]; created: string[]; deleted: string[]; removing?: string;
    dirs: string[]; patches: Patch[]; editor: boolean;
}
type Slot = 'current' | 'pending';
function location(uuid: string, slot: Slot): string { return join(backupRoot(), id(uuid), slot + '.json'); }
export async function journal(uuid: string, slot: Slot): Promise<Backup | undefined> {
    const content = await optional(location(uuid,slot));
    if (content === null) return;
    const { data, checksum } = JSON.parse(content) as {data:Backup;checksum:string};
    if (!data || data.version !== 2 || data.uuid !== uuid || hash(JSON.stringify(data)) !== checksum) {
        throw new Error('恢复清单缺失或损坏，禁止继续操作。');
    }
    backupDir(uuid,data.batch);
    mappingPath(uuid,data.copy);
    return data;
}
export async function writeJournal(slot: Slot, data: Backup): Promise<void> {
    await store(location(data.uuid,slot), record({data,checksum:hash(JSON.stringify(data))}));
}
export async function forget(slot: Slot, data: Backup): Promise<void> {
    if ((await journal(data.uuid,slot))?.batch !== data.batch) throw new Error('恢复批次已变化。');
    await unlink(location(data.uuid,slot));
}
export async function retire(data: Backup): Promise<void> {
    const path = backupDir(data.uuid,data.batch);
    if ((await journal(data.uuid,'current'))?.batch === data.batch || (await journal(data.uuid,'pending'))?.batch === data.batch) return;
    try {
        await checkedPath(path);
        await rm(path, {recursive:true,force:false});
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('旧恢复点无法移除，已保留在本机临时目录。');
    }
}
export async function checkpoints(): Promise<Backup[]> {
    const base = backupRoot();
    const points: Backup[] = [];
    await checkedPath(base);
    for (const uuid of await readdir(base)) {
        if (!/^[a-f0-9-]{36}$/i.test(uuid)) continue;
        const pending = await journal(uuid,'pending');
        const current = await journal(uuid,'current');
        if (pending || current?.removing) throw new Error('存在未完成的写入或清理，暂时禁止删除。');
        if (current) points.push(current);
    }
    return points;
}
