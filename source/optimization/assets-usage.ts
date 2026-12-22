import { lstat, readFile, readdir } from 'fs/promises';
import { basename, extname, join } from 'path';
import { TextDecoder } from 'util';
import { normalizeCocosUuid } from '../roundtrip/uuid';
import {
    assertImageCurrent, assertVacant, assetPath, assetRoot, checkedPath,
    info, reason, request, systemDirectory, validatedBackup, views, type ImageSnapshot,
} from './assets-core';
import { checkWorkingCopy } from './assets-worktree';

export interface ImageReview {
    status: 'free' | 'used' | 'outside' | 'unknown';
    references: string[];
    reason: string;
}

function inScope(image: ImageSnapshot, approved: string[]): boolean {
    try {
        const dir = systemDirectory(image.url.slice(0, image.url.lastIndexOf('/')));
        const folders = approved.map(systemDirectory);
        if (new Set(folders.map(f => f.slice(views.length + 1).split('/')[0])).size !== 1) return false;
        return folders.includes(dir);
    } catch { return false; }
}

// Creator serializes UUIDs either in full, without hyphens or with the first
// 2/5 hex digits followed by a base64-encoded tail. Searching by main ID also
// catches references to subassets outside the currently indexed list.
function uuidForms(uuid: string): string[] {
    const hex = uuid.replace(/-/g, '');
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const compact = (prefix: number) => {
        let result = hex.slice(0, prefix);
        for (let i = prefix; i < hex.length; i += 3) {
            const bits = parseInt(hex.slice(i, i + 3), 16);
            result += alphabet[bits >> 6] + alphabet[bits & 63];
        }
        return result.toLowerCase();
    };
    return [uuid, hex, compact(2), compact(5)];
}

async function findUsers(image: ImageSnapshot): Promise<Set<string>> {
    const references = new Set<string>();
    if (await request('query-ready') !== true) throw new Error('AssetDB 尚未就绪。');
    for (const id of image.family) {
        const users = await request('query-asset-users', id, 'all');
        if (!Array.isArray(users)) throw new Error('无法确认资源反向依赖。');
        for (const user of users) {
            if (typeof user !== 'string' || !user) throw new Error('资源依赖格式异常。');
            if (image.family.includes(normalizeCocosUuid(user))) continue;
            const asset = await info(user);
            if (!asset || !image.family.includes(normalizeCocosUuid(asset.uuid))) references.add(asset?.url ?? user);
        }
    }
    return references;
}

interface Probe {
    image: ImageSnapshot;
    references: Set<string>;
    keys: string[];
}
const serialized = /\.(?:meta|prefab|scene|anim|mtl|material|animgraph|controller|spriteatlas|effectasset)$/i;
const media = /\.(?:png|jpe?g|webp|gif|bmp|tiff?|psd|mp3|wav|ogg|m4a|aac|mp4|webm|mov|ttf|otf|woff2?|pvr|astc|ktx2?)$/i;
const decoder = new TextDecoder('utf-8', { fatal: true });

function referenceKeys(image: ImageSnapshot): string[] {
    const file = basename(image.url);
    const name = file.slice(0, -extname(file).length);
    return [...uuidForms(image.uuid), file.toLowerCase(), image.url.slice(assetRoot.length + 1, -extname(file).length).toLowerCase(),
        ...["'", '"', '`'].map(q => q + name.toLowerCase() + q)];
}

function examine(bytes: Buffer, url: string, probes: Probe[]): void {
    let text: string;
    if (serialized.test(url)) {
        try {
            text = decoder.decode(bytes);
            const data = JSON.parse(text);
            if (!data || typeof data !== 'object') throw new Error();
            // Unescape UUID/path literals exactly as Creator will, even if
            // slashes or characters were escaped in the stored JSON.
            // A Node often keeps the original image's name after a rebind.
            // Its display name is not an asset reference. Preserve actual
            // serialized script strings, including image paths and UUIDs.
            if (text.includes('\\') || text.includes('"_name"')) {
                text = JSON.stringify(data, function (key, value) {
                    return key === '_name' && this?.__type__ === 'cc.Node' ? undefined : value;
                });
            }
        } catch { throw new Error('无法解析序列化文件：' + url); }
    } else {
        if (/\.cconb$/i.test(url)) throw new Error('无法检查二进制序列化文件：' + url);
        text = bytes.toString(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8');
    }
    text = text.toLowerCase().replace(/\\+/g, '/');
    for (const probe of probes) {
        if (url === probe.image.url + '.meta') continue;
        if (probe.keys.some(key => text.includes(key))) probe.references.add(url);
    }
}

// A single traversal covers all candidates, including the just-saved target,
// sub-prefab overrides, hidden nodes, scripts, config tables, materials and clips.
// Nothing in this path edits a node or detaches an existing reference.
async function scanSaved(probes: Probe[]): Promise<() => Promise<void>> {
    const base = await checkedPath(assetPath(assetRoot), true);
    const observed = new Map<string, string>();
    async function visit(path: string, url: string, verify: boolean): Promise<void> {
        const entries = await readdir(path, { withFileTypes: true });
        const changed = () => new Error('扫描期间资源发生变化：' + url);
        const names = JSON.stringify(entries.map(e => e.name).sort());
        if (verify && observed.get(url) !== names) throw changed();
        observed.set(url, names);
        const folders: string[] = [];
        const files: string[] = [];
        for (const entry of entries) {
            if (entry.isSymbolicLink() || entry.name === '.svn' && path !== base) {
                throw new Error('扫描范围包含链接或其他工作副本：' + url + '/' + entry.name);
            }
            if (entry.name === '.svn') continue;
            if (entry.isDirectory()) folders.push(entry.name);
            else if (!entry.isFile()) throw changed();
            else if (!media.test(entry.name)) files.push(entry.name);
        }
        const worker = async () => {
            while (files.length) {
                const name = files.pop()!;
                const file = join(path, name);
                const item = url + '/' + name;
                const detail = await lstat(file);
                const stamp = [detail.ino, detail.size, detail.mtimeMs, detail.ctimeMs].join();
                if (!detail.isFile() || (verify && observed.get(item) !== stamp)) throw changed();
                if (!verify) {
                    if (detail.size > 64 * 1024 * 1024) throw new Error('文件过大，未完成扫描：' + item);
                    observed.set(item, stamp);
                    examine(await readFile(file), item, probes);
                }
            }
        };
        await Promise.all(Array.from({ length: Math.min(files.length, 8) }, worker));
        for (const name of folders) await visit(join(path, name), url + '/' + name, verify);
    }
    await visit(base, assetRoot, false);
    return () => visit(base, assetRoot, true);
}

function unknown(error: unknown): ImageReview {
    return { status: 'unknown', references: [], reason: reason(error) };
}

async function review(images: ImageSnapshot[], approvedDirs: string[], guard?: () => Promise<void>): Promise<ImageReview[]> {
    const probes: Probe[] = [];
    const results = new Map<ImageSnapshot, ImageReview>();
    for (const image of images) {
        if (!inScope(image, approvedDirs)) {
            results.set(image, { status: 'outside', references: [], reason: '不在本次授权的系统静态目录内。' });
            continue;
        }
        try {
            await assertImageCurrent(image);
            probes.push({ image, references: await findUsers(image), keys: referenceKeys(image) });
        } catch (error) { results.set(image, unknown(error)); }
    }
    if (probes.length) {
        try {
            const checkDatabase = await checkWorkingCopy();
            const stable = await scanSaved(probes);
            // The caller verifies editor state, confirms every other recovery
            // point and records the pending operation before the final checks.
            if (guard && probes.every(p => !p.references.size)) await guard();
            if (guard) await stable();
            await checkDatabase();
            for (const { image, references } of probes) {
                for (const user of await findUsers(image)) references.add(user);
                await assertImageCurrent(image);
                results.set(image, references.size
                    ? { status: 'used', references: [...references], reason: '仍有资源引用或路径使用。' }
                    : { status: 'free', references: [], reason: '未发现静态引用。运行时拼接路径仍需人工确认。' });
            }
        } catch (error) {
            for (const probe of probes) results.set(probe.image, unknown(error));
        }
    }
    return images.map(image => results.get(image)!);
}

export function reviewImages(images: ImageSnapshot[], approvedDirs: string[]): Promise<ImageReview[]> {
    return review(images, approvedDirs);
}
export async function reviewImage(image: ImageSnapshot, approvedDirs: string[]): Promise<ImageReview> {
    return (await reviewImages([image], approvedDirs))[0];
}

export async function deleteImage(
    image: ImageSnapshot, approvedDirs: string[], backupDir: string, guard: () => Promise<void>,
    finalGuard?: () => Promise<void>,
): Promise<void> {
    if (typeof guard !== 'function') throw new Error('缺少本次清理确认。');
    await validatedBackup(image, backupDir);
    const [result] = await review([image], approvedDirs, guard);
    if (result.status !== 'free') throw new Error(result.reason + result.references.join('、'));
    await validatedBackup(image, backupDir);
    await finalGuard?.();
    if ((await findUsers(image)).size) throw new Error('发现新增资源引用，已保留图片。');
    await assertImageCurrent(image);
    await request('delete-asset', image.url);
    await assertVacant(image.url);
    for (const id of image.family) {
        if (await info(id)) throw new Error('删除结果未确认，仍存在资源登记：' + image.url);
    }
}
