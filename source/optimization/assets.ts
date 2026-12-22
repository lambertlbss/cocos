import { lstat, readFile, readdir } from 'fs/promises';
import { detectImageExtension, sanitizeAssetName } from '../importer/assets';
import { rasterizeImageFill } from '../importer/image-fill';
import { writeNewFileWithin } from '../roundtrip/storage-primitives';
import {
    assertImageCurrent, assetPath, assertVacant, backupPath, checkedPath, directoryId, fold, hash, imageExt,
    info, inspectImage, missing, readPair, readSourceRecord, request, root, systemDirectory, validatedBackup,
    type ImageMeta, type ImageSnapshot, type Borders,
} from './assets-core';

export { scanDirectories, createSystemDirectory, assertImageCurrent, inspectImage } from './assets-core';
export type { ImageSnapshot, Borders } from './assets-core';
export { reviewImages, reviewImage, deleteImage } from './assets-usage';
export type { ImageReview } from './assets-usage';

export interface ImageInput {
    id: string;
    name: string;
    bytes: Buffer;
    borders?: Borders;
    tiled?: boolean;
}
export interface ImagePlan extends ImageInput {
    hash: string;
    url: string;
    directoryUuid: string;
    width: number;
    height: number;
    reuse?: ImageSnapshot;
    alternatives?: string[];
}
const maxBytes = 64 * 1024 * 1024;
const noBorders: Borders = { left: 0, right: 0, top: 0, bottom: 0 };
const edge = (b: Borders = noBorders) => [b.left, b.right, b.top, b.bottom];
const same = (a?: Borders, b?: Borders) => edge(a).join() === edge(b).join();

function dimensions(bytes: Buffer, borders?: Borders) {
    if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > maxBytes) throw new Error('图片为空或超过 64 MB。');
    const extension = detectImageExtension(bytes);
    let width: number, height: number;
    if (extension === 'png' && bytes.length >= 33) {
        width = bytes.readUInt32BE(16);
        height = bytes.readUInt32BE(20);
        // Decode and check CRC using the existing, distribution-bundled codec.
        rasterizeImageFill(bytes, 'FILL', width, height, 1);
    } else if (extension === 'jpg') {
        const image = require('electron').nativeImage.createFromBuffer(bytes);
        if (image.isEmpty()) throw new Error('JPEG 图片无法解码。');
        ({ width, height } = image.getSize());
    } else throw new Error('换图仅支持 PNG 和 JPEG，请先确认图片格式。');
    if (!width || !height || width > 8192 || height > 8192 || width * height > 16 * 1024 * 1024) {
        throw new Error('换图尺寸超出处理范围。');
    }
    if (borders && (edge(borders).some(v => !Number.isSafeInteger(v) || v < 0)
        || borders.left + borders.right >= width || borders.top + borders.bottom >= height)) {
        throw new Error('新图的切片边距无效，已跳过换图。');
    }
    return { width, height, extension };
}

function pixelKey(bytes: Buffer): string {
    // Creator supplies nativeImage. A missing decoder must never create a false match.
    try {
        const image = require('electron').nativeImage.createFromBuffer(bytes);
        if (!image.isEmpty()) {
            const { width, height } = image.getSize();
            const data = image.toBitmap();
            if (width > 0 && height > 0 && data.length === width * height * 4) {
                return width + 'x' + height + ':' + hash(data);
            }
        }
    } catch { /* CLI fallback: identical bytes only */ }
    return hash(bytes);
}

async function currentBytes(image: ImageSnapshot): Promise<Buffer> {
    const bytes = await readFile(await checkedPath(assetPath(image.url)));
    if (hash(bytes) !== image.hash) throw new Error('图片已被修改，请重新预览。');
    return bytes;
}

export async function imageMatches(image: ImageSnapshot, bytes: Buffer): Promise<boolean> {
    await assertImageCurrent(image);
    return image.hash === hash(bytes) || pixelKey(await currentBytes(image)) === pixelKey(bytes);
}

export async function thumbnailImage(image: ImageSnapshot): Promise<string | undefined> {
    try {
        const bytes = await currentBytes(image);
        const native = require('electron').nativeImage.createFromBuffer(bytes);
        if (!native.isEmpty()) return native.resize({ width: Math.min(240, native.getSize().width) }).toDataURL();
    } catch { /* showing no preview is safer than displaying stale bytes */ }
    return undefined;
}

function compatible(image: ImageSnapshot, plan: ImagePlan): boolean {
    return image.width === plan.width && image.height === plan.height && image.untrimmed
        && same(image.borders, plan.borders) && (!plan.tiled || image.tileCompatible)
        && (same(plan.borders) || image.trimType === 'none');
}

export async function planImages(
    inputDir: string, inputs: ImageInput[], onSkip?: (input: ImageInput, reason: string) => void,
): Promise<ImagePlan[]> {
    const dir = systemDirectory(inputDir);
    const directoryUuid = await directoryId(dir);
    const files = await readdir(assetPath(dir), { withFileTypes: true });
    const taken = new Set(files.map(file => fold(file.name)));
    if (new Set(inputs.map(v => v.id)).size !== inputs.length) throw new Error('重复的换图请求。');
    const jobs = inputs.flatMap(input => {
        try {
            if (input.tiled && !same(input.borders)) throw new Error('平铺图片不能沿用切片边距。');
            const { width, height, extension } = dimensions(input.bytes, input.borders);
            const name = sanitizeAssetName(input.name.replace(/\.(?:png|jpe?g|webp|gif|bmp|svg)$/i, ''));
            const key = pixelKey(input.bytes);
            return [{ input, width, height, name, key, extension }];
        } catch (error) {
            if (!onSkip) throw error;
            onSkip(input, error instanceof Error ? error.message : String(error));
            return [];
        }
    });
    if (!jobs.length) return [];
    // Restrict automatic reuse to the same output folder. Cross-bundle guesses can
    // introduce dependencies on other systems or on temporary/shared resources.
    const keys = new Set(jobs.map(j => j.key));
    const matches = new Map<string, ImageSnapshot[]>();
    for (const file of files) {
        if (!file.isFile() || !imageExt.test(file.name)) continue;
        const url = dir + '/' + file.name;
        const path = assetPath(url);
        try {
            if ((await lstat(path)).size > maxBytes) continue;
            const bytes = await readFile(await checkedPath(path));
            const key = pixelKey(bytes);
            if (!keys.has(key)) continue;
            const meta: ImageMeta = JSON.parse(await readFile(await checkedPath(path + '.meta'), 'utf8'));
            const frame = Object.values(meta.subMetas).find(row => row.importer === 'sprite-frame');
            if (!frame) continue;
            const snapshot = await inspectImage(frame.uuid);
            if (snapshot.url !== url || snapshot.hash !== hash(bytes)) continue;
            matches.set(key, [...(matches.get(key) ?? []), snapshot]);
        } catch { /* unrelated or unresolved existing files remain reserved and read-only */ }
    }
    const unique = new Map<string, ImagePlan>();
    const plans: ImagePlan[] = [];
    for (const { input, width, height, name, key, extension } of jobs) {
        const identity = JSON.stringify([key, ...edge(input.borders), !!input.tiled]);
        const prior = unique.get(identity);
        if (prior) {
            plans.push({ ...prior, id: input.id });
            continue;
        }
        // Keep original PNG/JPEG encoding. Resolve names only after the final
        // extension is known; never enter the ordinary importer's refresh path.
        const plan: ImagePlan = { ...input, name, directoryUuid, hash: hash(input.bytes), url: '', width, height };
        const existing = matches.get(key)?.filter(image => compatible(image, plan)) ?? [];
        const named = existing.filter(image => image.url.replace(/\.[^.]+$/, '') === dir + '/' + name);
        const exact = named.length === 1 ? named[0] : named.find(image => image.url === dir + '/' + name + '.' + extension);
        const reuse = exact ?? (existing.length === 1 ? existing[0] : undefined);
        if (reuse) {
            plan.url = reuse.url;
            plan.reuse = reuse;
        } else {
            if (existing.length > 1) plan.alternatives = existing.map(item => item.url);
            for (let i = 0; i < 10000; i++) {
                const file = name + (i ? '_' + String(i).padStart(2, '0') : '') + '.' + extension;
                const url = dir + '/' + file;
                if (taken.has(fold(file)) || taken.has(fold(file + '.meta')) || await info(url)) continue;
                taken.add(fold(file));
                plan.url = url;
                break;
            }
            if (!plan.url) throw new Error('无法找到可用文件名：' + name);
        }
        unique.set(identity, plan);
        plans.push(plan);
    }
    return plans;
}

async function waitForImport(url: string, uuid: string, needFrame: boolean): Promise<ImageMeta> {
    for (let i = 0; i < 100; i++) {
        const asset = await info(url);
        if (asset && (asset.uuid !== uuid || asset.url !== url || asset.importer !== 'image')) {
            throw new Error('新图片身份变化，请检查：' + url);
        }
        if (asset?.imported) {
            const meta: ImageMeta = await request('query-asset-meta', uuid);
            if (meta?.uuid === uuid && (!needFrame || Object.values(meta.subMetas ?? {}).some(m => m.importer === 'sprite-frame'))) {
                return meta;
            }
        }
        await new Promise<void>(resolve => setTimeout(resolve, 120));
    }
    throw new Error('等待图片导入超时：' + url);
}

export async function prepareImage(plan: ImagePlan): Promise<ImageSnapshot> {
    const dir = systemDirectory(plan.url.slice(0, plan.url.lastIndexOf('/')));
    const path = assetPath(plan.url);
    if (plan.hash !== hash(plan.bytes) || (!plan.reuse && !plan.url.endsWith('.' + detectImageExtension(plan.bytes)))
        || await directoryId(dir) !== plan.directoryUuid) throw new Error('图片计划已失效，请重新预览。');
    if (plan.reuse) {
        await assertImageCurrent(plan.reuse);
        if (plan.url !== plan.reuse.url || !compatible(plan.reuse, plan) || !await imageMatches(plan.reuse, plan.bytes)) {
            throw new Error('复用图片的内容或切片配置已变化。');
        }
        return plan.reuse;
    }
    await assertVacant(plan.url);
    const made = await request('create-asset', plan.url, plan.bytes, { overwrite: false, rename: false });
    if (!made?.uuid || made.url !== plan.url) throw new Error('未能按计划创建图片，禁止覆盖已有文件。');
    const uuid = made.uuid;
    const configure = async (meta: ImageMeta, before: string) => {
        const [bytes, onDisk] = await readPair(path);
        const fresh = await info(plan.url);
        if (!fresh || fresh.uuid !== uuid || fresh.url !== plan.url || meta.uuid !== uuid
            || JSON.stringify(await request('query-asset-meta', uuid)) !== before
            || JSON.parse(onDisk.toString('utf8')).uuid !== uuid || hash(bytes) !== plan.hash) {
            throw new Error('新文件在导入时发生变化，未写入图片配置。');
        }
        await request('save-asset-meta', uuid, JSON.stringify(meta, null, 2));
        await request('reimport-asset', uuid);
    };
    try {
        let meta = await waitForImport(plan.url, uuid, false);
        if (!Object.values(meta.subMetas ?? {}).some(m => m.importer === 'sprite-frame')) {
            const before = JSON.stringify(meta);
            meta.userData = { ...meta.userData, type: 'sprite-frame' };
            await configure(meta, before);
            meta = await waitForImport(plan.url, uuid, true);
        }
        const frame = Object.values(meta.subMetas).find(m => m.importer === 'sprite-frame')!;
        const edges = plan.borders ?? noBorders;
        const desired = {
            trimType: 'none', borderLeft: edges.left, borderRight: edges.right, borderTop: edges.top,
            borderBottom: edges.bottom, ...(plan.tiled ? { packable: false } : {}),
        };
        if (Object.entries(desired).some(([key, value]) => frame.userData[key] !== value)) {
            const before = JSON.stringify(meta);
            frame.userData = { ...frame.userData, ...desired };
            await configure(meta, before);
            await waitForImport(plan.url, uuid, true);
        }
        const snapshot = await inspectImage(frame.uuid);
        if (snapshot.uuid !== uuid || snapshot.url !== plan.url || snapshot.hash !== plan.hash
            || snapshot.directoryUuid !== plan.directoryUuid || !compatible(snapshot, plan)) {
            throw new Error('新图片内容、尺寸或切片边距与预览不符。');
        }
        return snapshot;
    } catch (error) {
        throw new Error('新图已创建但校验失败，请保留并检查 ' + plan.url + '。' + String(error));
    }
}

export async function backupImage(image: ImageSnapshot, backupDir: string): Promise<void> {
    await assertImageCurrent(image);
    const [bytes, meta] = await readPair(assetPath(image.url));
    if (hash(bytes) !== image.hash || hash(meta) !== image.metaHash) throw new Error('旧图片在备份时已变化。');
    const path = backupPath(image, backupDir);
    await writeNewFileWithin(root(), path, bytes);
    await writeNewFileWithin(root(), path + '.meta', meta);
    await validateBackup(image, backupDir);
}
export async function validateBackup(image: ImageSnapshot, backupDir: string): Promise<void> {
    await validatedBackup(image, backupDir);
}

export async function checkRestoreImage(image: ImageSnapshot, backupDir: string, deleted: boolean): Promise<'present' | 'missing'> {
    await validateBackup(image, backupDir);
    const path = assetPath(image.url);
    try {
        await lstat(path);
    } catch (error) {
        if (!missing(error)) throw error;
        if (deleted !== true || !imageExt.test(image.url)) throw new Error('无可核实的清理记录，拒绝写回图片。');
        const dir = systemDirectory(image.url.slice(0, image.url.lastIndexOf('/')));
        if (await directoryId(dir) !== image.directoryUuid) throw new Error('原图片目录已经变化。');
        if (await readSourceRecord(image.uuid) !== image.sourceRecordHash) throw new Error('旧图片来源记录已变化。');
        await assertVacant(image.url);
        for (const key of image.family) {
            if (await info(key)) throw new Error('原图片 UUID 已被占用。');
        }
        return 'missing';
    }
    await assertImageCurrent(image);
    return 'present';
}

export async function restoreImage(image: ImageSnapshot, backupDir: string, deleted: boolean): Promise<void> {
    if (await checkRestoreImage(image, backupDir, deleted) === 'present') return;
    const [bytes, meta] = await validatedBackup(image, backupDir);
    const path = assetPath(image.url);
    // Write the original Meta first so AssetDB cannot assign a random UUID.
    // All writes are exclusive, even when the previous preflight just passed.
    await assertVacant(image.url);
    await writeNewFileWithin(root(), path + '.meta', meta);
    await writeNewFileWithin(root(), path, bytes);
    await request('refresh-asset', image.url.slice(0, image.url.lastIndexOf('/')));
    await waitForImport(image.url, image.uuid, true);
    await assertImageCurrent(image);
}
