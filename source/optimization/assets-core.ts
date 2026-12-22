import { createHash } from 'crypto';
import { lstat, readFile, readdir, realpath } from 'fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'path';
import { normalizeCocosUuid } from '../roundtrip/uuid';
import { readFigmaDataBytes } from '../importer/figma-data';

export type Borders = { left: number; right: number; top: number; bottom: number };
export interface ImageSnapshot {
    uuid: string; // main image, never the component's subasset UUID
    url: string;
    spriteFrameUuid: string;
    family: string[];
    hash: string;
    metaHash: string;
    sourceRecordHash?: string;
    borders: Borders;
    directoryUuid: string;
    width: number;
    height: number;
    untrimmed: boolean;
    tileCompatible: boolean;
    trimType: string;
}
export interface ImageMeta {
    importer: string;
    uuid: string;
    imported?: boolean;
    subMetas: Record<string, ImageMeta>;
    userData: Record<string, unknown>;
}
interface Asset {
    uuid: string;
    url: string;
    file: string;
    imported: boolean;
    invalid: boolean;
    importer: string;
    isDirectory: boolean;
    redirect?: unknown;
    subAssets?: Record<string, Asset>;
}

export const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex');
export const fold = (s: string) => s.normalize('NFKC').toLowerCase();
export const assetRoot = 'db://assets';
export const views = assetRoot + '/textures/views';
export const imageExt = /\.(png|jpe?g|webp)$/i;
const mainUuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const missing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === 'ENOENT';
export const reason = (e: unknown) => e instanceof Error ? e.message : String(e);
export function request(method: string, ...args: any[]): Promise<any> {
    return Editor.Message.request('asset-db', method, ...args);
}
export async function info(key: string): Promise<Asset | null> {
    const value = await request('query-asset-info', key, ['subAssets']);
    if (value === null) return null;
    if (!value?.uuid || !value.url || value.invalid || value.redirect) throw new Error('AssetDB 资源状态不明：' + key);
    return value;
}
export function root(): string {
    const project = Editor.Project?.path;
    if (!project || !isAbsolute(project)) throw new Error('项目根目录无效。');
    return resolve(project);
}
export function assetPath(url: string): string {
    if (!(url === assetRoot || url.startsWith(assetRoot + '/'))
        || url.slice(5).split('/').some((segment) =>
            !segment || /[\\<>:"|?*#%\x00-\x1f]|[. ]$/.test(segment)
            || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(segment))) {
        throw new Error('资源地址无效：' + url);
    }
    return join(root(), url.slice(5));
}

// Reject reparse points anywhere in the chain, even when their target is another
// valid folder in this project. Hard-linked image/meta files are not independent.
export async function checkedPath(path: string, directory = false): Promise<string> {
    const project = root();
    const suffix = relative(project, path);
    if (!suffix || isAbsolute(suffix) || suffix.split(sep).includes('..')) throw new Error('路径不在项目内。');
    let current = project;
    for (const name of suffix.split(sep)) {
        current = join(current, name);
        const stat = await lstat(current);
        const folder = current !== path || directory;
        if (stat.isSymbolicLink() || (folder ? !stat.isDirectory() : (!stat.isFile() || stat.nlink !== 1))) {
            throw new Error('图片路径非独立文件或含有链接：' + current);
        }
    }
    if (relative(await realpath(project), await realpath(path)) !== suffix) throw new Error('资源实际路径不一致。');
    return path;
}

export function systemDirectory(input: string): string {
    const url = input.replace(/\/$/, '');
    assetPath(url);
    const segments = url.slice(views.length + 1).split('/');
    if (!url.startsWith(views + '/') || segments.some((part) =>
        /^(?:common|public|shared|global|temp|tmp|temporary|dynamic|通用|公共|临时|动态)(?:[_\-.\s]|$)/i.test(fold(part)) || part.startsWith('.'))) {
        throw new Error('仅允许对应系统的静态图片目录：' + url);
    }
    return url;
}

function matchAsset(asset: Asset | null, url: string, directory: boolean): Asset {
    if (!asset || asset.url !== url || !mainUuid.test(asset.uuid)
        || Boolean(asset.isDirectory) !== directory || (asset.file && relative(assetPath(url), asset.file) !== '')) {
        throw new Error('AssetDB 与实际路径不一致：' + url);
    }
    return asset;
}

export async function directoryId(url: string): Promise<string> {
    await checkedPath(assetPath(url), true);
    const dir = matchAsset(await info(url), url, true);
    const bytes = await readFile(await checkedPath(assetPath(url) + '.meta'));
    if (JSON.parse(bytes.toString('utf8')).uuid !== dir.uuid) throw new Error('目录 Meta 与 AssetDB 不一致：' + url);
    return dir.uuid;
}

export async function assertVacant(url: string): Promise<void> {
    const parent = assetPath(url.slice(0, url.lastIndexOf('/')));
    const name = fold(url.slice(url.lastIndexOf('/') + 1));
    const files = await readdir(await checkedPath(parent, true));
    if (files.some((file) => fold(file) === name || fold(file) === name + '.meta') || await info(url)) {
        throw new Error('路径或 Meta 已占用，请重新预览：' + url);
    }
}

export async function scanDirectories(input: string): Promise<{
    dir: string;
    exists: boolean;
    warning?: string;
    folders: { url: string; count: number; uuid: string }[];
}> {
    const dir = input.replace(/\/$/, '');
    const folders: { url: string; count: number; uuid: string }[] = [];
    let exists = false;
    try {
        if (systemDirectory(dir).slice(views.length + 1).includes('/')) throw new Error('请选择系统根目录。');
        await checkedPath(assetPath(dir), true);
        exists = true;
        async function visit(url: string): Promise<void> {
            const uuid = await directoryId(url);
            const entries = await readdir(assetPath(url), { withFileTypes: true });
            if (entries.some((entry) => entry.isSymbolicLink())) throw new Error('目录包含链接：' + url);
            folders.push({ url, uuid, count: entries.filter((e) => e.isFile() && imageExt.test(e.name)).length });
            for (const entry of entries) {
                if (!entry.isDirectory()) continue;
                let child: string;
                try { child = systemDirectory(url + '/' + entry.name); } catch { continue; }
                await visit(child);
            }
        }
        await visit(dir);
        return { dir, exists, folders };
    } catch (error) {
        return { dir, exists, folders: [], warning: !exists && missing(error)
            ? '静态资源目录不存在：' + dir : '静态目录扫描失败：' + reason(error) };
    }
}

export async function createSystemDirectory(input: string): Promise<void> {
    const dir = systemDirectory(input);
    if (dir.slice(views.length + 1).includes('/')) throw new Error('仅可创建系统根目录。');
    await directoryId(views);
    await assertVacant(dir);
    const made = await request('create-asset', dir, null, { overwrite: false, rename: false });
    if (!made?.uuid || made.url !== dir || (await directoryId(dir)) !== made.uuid) {
        throw new Error('无法确认新建目录，请重新扫描：' + dir);
    }
}

export function snapshotFromMeta(meta: ImageMeta, spriteFrameUuid: string) {
    const children = Object.values(meta.subMetas ?? {});
    const frames = children.filter((v) => v.importer === 'sprite-frame');
    const textures = children.filter((v) => v.importer === 'texture');
    const ids = [meta.uuid, ...children.map((v) => v.uuid)].sort();
    if (!mainUuid.test(meta.uuid) || meta.importer !== 'image' || meta.imported === false
        || frames.length !== 1 || textures.length !== 1 || children.length !== 2
        || frames[0].uuid !== spriteFrameUuid || new Set(ids).size !== ids.length
        || children.some((v) => !v.uuid?.startsWith(meta.uuid + '@') || v.imported === false
            || Object.keys(v.subMetas ?? {}).length !== 0)) {
        throw new Error('无法确定独立图片、Texture 和 SpriteFrame 的对应关系。');
    }
    const data = frames[0].userData;
    const integer = (value: unknown) => {
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
            throw new Error('图片尺寸或切片参数无效。');
        }
        return value;
    };
    const borders = {
        left: integer(data.borderLeft ?? 0), right: integer(data.borderRight ?? 0),
        top: integer(data.borderTop ?? 0), bottom: integer(data.borderBottom ?? 0),
    };
    const width = integer(data.rawWidth ?? data.width);
    const height = integer(data.rawHeight ?? data.height);
    if (!width || !height) throw new Error('无法确认图片尺寸。');
    const untrimmed = !data.rotated && !data.offsetX && !data.offsetY
        && width === data.width && height === data.height && !data.trimX && !data.trimY;
    return { family: ids, borders, width, height, untrimmed, trimType: String(data.trimType ?? ''),
        tileCompatible: data.trimType === 'none' && data.packable === false };
}

export async function readPair(path: string): Promise<[Buffer, Buffer]> {
    return Promise.all([readFile(await checkedPath(path)), readFile(await checkedPath(path + '.meta'))]);
}

export async function inspectImage(frame: string): Promise<ImageSnapshot> {
    const spriteFrameUuid = normalizeCocosUuid(frame);
    const uuid = spriteFrameUuid.split('@')[0];
    if (!mainUuid.test(uuid) || !/^@[a-z0-9_-]+$/i.test(spriteFrameUuid.slice(uuid.length))) {
        throw new Error('无效 SpriteFrame UUID。');
    }
    const entry = await info(uuid);
    if (!entry || !entry.imported || entry.importer !== 'image' || entry.uuid !== uuid || !imageExt.test(entry.url)) {
        throw new Error('只支持已导入的独立静态图片。');
    }
    const url = entry.url;
    const file = assetPath(url);
    matchAsset(entry, url, false);
    if (matchAsset(await info(url), url, false).uuid !== uuid) {
        throw new Error('图片登记路径与 UUID 不一致：' + url);
    }
    const directoryUuid = await directoryId(url.slice(0, url.lastIndexOf('/')));
    const [bytes, metaBytes] = await readPair(file);
    const meta = JSON.parse(metaBytes.toString('utf8')) as ImageMeta;
    const dbMeta = await request('query-asset-meta', uuid) as ImageMeta | null;
    const data = snapshotFromMeta(meta, spriteFrameUuid);
    if (!dbMeta || meta.uuid !== uuid || dbMeta.uuid !== uuid
        || JSON.stringify(snapshotFromMeta(dbMeta, spriteFrameUuid)) !== JSON.stringify(data)) {
        throw new Error('图片 Meta 与 AssetDB 不一致：' + url);
    }
    const subs = Object.values(entry.subAssets ?? {});
    if (subs.some((item) => !data.family.includes(item.uuid) || item.invalid)) {
        throw new Error('图片子资源不一致：' + url);
    }
    for (const child of Object.values(meta.subMetas)) {
        const registered = await info(child.uuid);
        if (registered?.uuid !== child.uuid || registered.importer !== child.importer || !registered.imported) {
            throw new Error('图片子资源尚未就绪：' + url);
        }
    }
    const sourceRecordHash = await readSourceRecord(uuid);
    return {
        uuid, url, spriteFrameUuid, family: data.family, hash: hash(bytes), metaHash: hash(metaBytes), directoryUuid,
        ...(sourceRecordHash ? { sourceRecordHash } : {}),
        borders: data.borders, width: data.width, height: data.height, untrimmed: data.untrimmed,
        trimType: data.trimType, tileCompatible: data.tileCompatible,
    };
}

export async function readSourceRecord(uuid: string): Promise<string | undefined> {
    const record = await readFigmaDataBytes(root(), 'images', uuid);
    if (record) {
        const saved = JSON.parse(record.toString('utf8'));
        if (saved?.uuid !== uuid || saved.kind !== 'images' || saved.version !== 1 || !saved.record || saved.record.pending) {
            throw new Error('旧图片有未完成的普通导入或无效来源记录。');
        }
        return hash(record);
    }
}

export async function assertImageCurrent(image: ImageSnapshot): Promise<void> {
    const now = await inspectImage(image.spriteFrameUuid);
    if (now.uuid !== image.uuid || now.url !== image.url || now.hash !== image.hash || now.metaHash !== image.metaHash
        || now.directoryUuid !== image.directoryUuid || now.family.join() !== image.family.join()
        || now.sourceRecordHash !== image.sourceRecordHash
        || now.width !== image.width || now.height !== image.height || now.untrimmed !== image.untrimmed
        || now.trimType !== image.trimType || now.tileCompatible !== image.tileCompatible
        || JSON.stringify(now.borders) !== JSON.stringify(image.borders)) {
        throw new Error('图片、目录或 Meta 已变化，请重新预览：' + image.url);
    }
}

// Backups are addressed by the source UUID, never by file names supplied in Figma.
export function backupPath(image: ImageSnapshot, backupDir: string): string {
    const allowed = join(root(), 'temp', 'figma-importer', 'backup');
    const path = resolve(backupDir);
    const suffix = relative(allowed, path);
    if (!isAbsolute(backupDir) || !suffix || isAbsolute(suffix) || suffix.split(sep).includes('..')
        || !mainUuid.test(image.uuid)) throw new Error('无效的旧图片备份路径。');
    return join(path, 'images', image.uuid + '.image');
}

export async function validatedBackup(image: ImageSnapshot, backupDir: string): Promise<[Buffer, Buffer]> {
    const [bytes, meta] = await readPair(backupPath(image, backupDir));
    const parsed = JSON.parse(meta.toString('utf8'));
    const data = snapshotFromMeta(parsed, image.spriteFrameUuid);
    if (hash(bytes) !== image.hash || hash(meta) !== image.metaHash || parsed.uuid !== image.uuid
        || data.family.join() !== image.family.join()) throw new Error('旧图片或 Meta 备份校验失败。');
    return [bytes, meta];
}
