import { lstat, readFile, readdir } from 'fs/promises';
import { dirname, isAbsolute, join, resolve } from 'path';
import { atomicReplaceWithin } from '../roundtrip/storage-primitives';
import { normalizeCocosUuid } from '../roundtrip/uuid';

type DataKind = 'prefabs' | 'images';

function directory(projectRoot: string, kind: DataKind): string {
    if (!projectRoot || !isAbsolute(projectRoot) || (kind !== 'prefabs' && kind !== 'images')) {
        throw new Error('figma-data 项目目录或记录类型无效。');
    }
    return resolve(projectRoot, 'figma-data', kind);
}

function assetId(uuid: string): string {
    const id = normalizeCocosUuid(uuid);
    // Only top-level AssetDB UUIDs are used here, never subasset IDs or resource paths.
    if (!/^[a-z0-9_-]{1,128}$/.test(id) || /^(con|prn|aux|nul|com\d|lpt\d)$/.test(id)) {
        throw new Error('figma-data 资源 UUID 无效。');
    }
    return id;
}

export function figmaDataPath(projectRoot: string, kind: DataKind, uuid: string): string {
    return join(directory(projectRoot, kind), assetId(uuid) + '.json');
}

// A read never creates a directory. Only a genuinely absent file permits legacy Meta fallback.
async function checkDirectory(path: string): Promise<void> {
    for (const folder of [dirname(path), path]) {
        const info = await lstat(folder);
        if (info.isSymbolicLink() || !info.isDirectory()) {
            throw new Error(`figma-data 目录无效或为链接：${folder}`);
        }
    }
}

export async function listFigmaDataIds(projectRoot: string, kind: DataKind): Promise<Set<string>> {
    const folder = directory(projectRoot, kind);
    try {
        await checkDirectory(folder);
        const names = await readdir(folder);
        return new Set(names.filter((name) => /\.json$/i.test(name)).map((name) => name.slice(0, -5).toLowerCase()));
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Set();
        throw error;
    }
}

export async function readFigmaDataBytes(projectRoot: string, kind: DataKind, uuid: string): Promise<Buffer | undefined> {
    const path = figmaDataPath(projectRoot, kind, uuid);
    try {
        await checkDirectory(dirname(path));
        const info = await lstat(path);
        if (info.isSymbolicLink() || !info.isFile()) throw new Error('目标必须是普通文件。');
        return await readFile(path);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw new Error(`无法读取 figma-data 记录：${path}。原因：${String(error)}`);
    }
}

export async function readFigmaData(projectRoot: string, kind: DataKind, uuid: string): Promise<unknown | undefined> {
    const bytes = await readFigmaDataBytes(projectRoot, kind, uuid);
    if (!bytes) return undefined;
    const path = figmaDataPath(projectRoot, kind, uuid);
    let data;
    try {
        data = JSON.parse(bytes.toString('utf8'));
    } catch {
        throw new Error(`figma-data 记录已损坏，请恢复对应的 JSON 文件：${path}`);
    }
    if (data?.version !== 1 || data.kind !== kind || data.uuid !== assetId(uuid)
        || !data.record || typeof data.record !== 'object' || Array.isArray(data.record)) {
        throw new Error(`figma-data 记录格式或资源 UUID 不匹配：${path}`);
    }
    return data.record;
}

export async function writeFigmaData(projectRoot: string, kind: DataKind, uuid: string, record: object): Promise<void> {
    const path = figmaDataPath(projectRoot, kind, uuid);
    const bytes = Buffer.from(JSON.stringify({ version: 1, kind, uuid: assetId(uuid), record }, null, 2) + '\n');
    try {
        await atomicReplaceWithin(projectRoot, path, bytes);
        if (!(await readFigmaDataBytes(projectRoot, kind, uuid))?.equals(bytes)) {
            throw new Error('写入后回读校验不一致。');
        }
    } catch (error) {
        throw new Error(`无法保存 figma-data 记录：${path}。原因：${String(error)}`);
    }
}
