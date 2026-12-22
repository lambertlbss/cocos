"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.deleteImage = exports.reviewImage = exports.reviewImages = exports.inspectImage = exports.assertImageCurrent = exports.createSystemDirectory = exports.scanDirectories = void 0;
exports.imageMatches = imageMatches;
exports.thumbnailImage = thumbnailImage;
exports.planImages = planImages;
exports.prepareImage = prepareImage;
exports.backupImage = backupImage;
exports.validateBackup = validateBackup;
exports.checkRestoreImage = checkRestoreImage;
exports.restoreImage = restoreImage;
const promises_1 = require("fs/promises");
const assets_1 = require("../importer/assets");
const image_fill_1 = require("../importer/image-fill");
const storage_primitives_1 = require("../roundtrip/storage-primitives");
const assets_core_1 = require("./assets-core");
var assets_core_2 = require("./assets-core");
Object.defineProperty(exports, "scanDirectories", { enumerable: true, get: function () { return assets_core_2.scanDirectories; } });
Object.defineProperty(exports, "createSystemDirectory", { enumerable: true, get: function () { return assets_core_2.createSystemDirectory; } });
Object.defineProperty(exports, "assertImageCurrent", { enumerable: true, get: function () { return assets_core_2.assertImageCurrent; } });
Object.defineProperty(exports, "inspectImage", { enumerable: true, get: function () { return assets_core_2.inspectImage; } });
var assets_usage_1 = require("./assets-usage");
Object.defineProperty(exports, "reviewImages", { enumerable: true, get: function () { return assets_usage_1.reviewImages; } });
Object.defineProperty(exports, "reviewImage", { enumerable: true, get: function () { return assets_usage_1.reviewImage; } });
Object.defineProperty(exports, "deleteImage", { enumerable: true, get: function () { return assets_usage_1.deleteImage; } });
const maxBytes = 64 * 1024 * 1024;
const noBorders = { left: 0, right: 0, top: 0, bottom: 0 };
const edge = (b = noBorders) => [b.left, b.right, b.top, b.bottom];
const same = (a, b) => edge(a).join() === edge(b).join();
function dimensions(bytes, borders) {
    if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > maxBytes)
        throw new Error('图片为空或超过 64 MB。');
    const extension = (0, assets_1.detectImageExtension)(bytes);
    let width, height;
    if (extension === 'png' && bytes.length >= 33) {
        width = bytes.readUInt32BE(16);
        height = bytes.readUInt32BE(20);
        // Decode and check CRC using the existing, distribution-bundled codec.
        (0, image_fill_1.rasterizeImageFill)(bytes, 'FILL', width, height, 1);
    }
    else if (extension === 'jpg') {
        const image = require('electron').nativeImage.createFromBuffer(bytes);
        if (image.isEmpty())
            throw new Error('JPEG 图片无法解码。');
        ({ width, height } = image.getSize());
    }
    else
        throw new Error('换图仅支持 PNG 和 JPEG，请先确认图片格式。');
    if (!width || !height || width > 8192 || height > 8192 || width * height > 16 * 1024 * 1024) {
        throw new Error('换图尺寸超出处理范围。');
    }
    if (borders && (edge(borders).some(v => !Number.isSafeInteger(v) || v < 0)
        || borders.left + borders.right >= width || borders.top + borders.bottom >= height)) {
        throw new Error('新图的切片边距无效，已跳过换图。');
    }
    return { width, height, extension };
}
function pixelKey(bytes) {
    // Creator supplies nativeImage. A missing decoder must never create a false match.
    try {
        const image = require('electron').nativeImage.createFromBuffer(bytes);
        if (!image.isEmpty()) {
            const { width, height } = image.getSize();
            const data = image.toBitmap();
            if (width > 0 && height > 0 && data.length === width * height * 4) {
                return width + 'x' + height + ':' + (0, assets_core_1.hash)(data);
            }
        }
    }
    catch { /* CLI fallback: identical bytes only */ }
    return (0, assets_core_1.hash)(bytes);
}
async function currentBytes(image) {
    const bytes = await (0, promises_1.readFile)(await (0, assets_core_1.checkedPath)((0, assets_core_1.assetPath)(image.url)));
    if ((0, assets_core_1.hash)(bytes) !== image.hash)
        throw new Error('图片已被修改，请重新预览。');
    return bytes;
}
async function imageMatches(image, bytes) {
    await (0, assets_core_1.assertImageCurrent)(image);
    return image.hash === (0, assets_core_1.hash)(bytes) || pixelKey(await currentBytes(image)) === pixelKey(bytes);
}
async function thumbnailImage(image) {
    try {
        const bytes = await currentBytes(image);
        const native = require('electron').nativeImage.createFromBuffer(bytes);
        if (!native.isEmpty())
            return native.resize({ width: Math.min(240, native.getSize().width) }).toDataURL();
    }
    catch { /* showing no preview is safer than displaying stale bytes */ }
    return undefined;
}
function compatible(image, plan) {
    return image.width === plan.width && image.height === plan.height && image.untrimmed
        && same(image.borders, plan.borders) && (!plan.tiled || image.tileCompatible)
        && (same(plan.borders) || image.trimType === 'none');
}
async function planImages(inputDir, inputs, onSkip) {
    var _a, _b, _c;
    const dir = (0, assets_core_1.systemDirectory)(inputDir);
    const directoryUuid = await (0, assets_core_1.directoryId)(dir);
    const files = await (0, promises_1.readdir)((0, assets_core_1.assetPath)(dir), { withFileTypes: true });
    const taken = new Set(files.map(file => (0, assets_core_1.fold)(file.name)));
    if (new Set(inputs.map(v => v.id)).size !== inputs.length)
        throw new Error('重复的换图请求。');
    const jobs = inputs.flatMap(input => {
        try {
            if (input.tiled && !same(input.borders))
                throw new Error('平铺图片不能沿用切片边距。');
            const { width, height, extension } = dimensions(input.bytes, input.borders);
            const name = (0, assets_1.sanitizeAssetName)(input.name.replace(/\.(?:png|jpe?g|webp|gif|bmp|svg)$/i, ''));
            const key = pixelKey(input.bytes);
            return [{ input, width, height, name, key, extension }];
        }
        catch (error) {
            if (!onSkip)
                throw error;
            onSkip(input, error instanceof Error ? error.message : String(error));
            return [];
        }
    });
    if (!jobs.length)
        return [];
    // Restrict automatic reuse to the same output folder. Cross-bundle guesses can
    // introduce dependencies on other systems or on temporary/shared resources.
    const keys = new Set(jobs.map(j => j.key));
    const matches = new Map();
    for (const file of files) {
        if (!file.isFile() || !assets_core_1.imageExt.test(file.name))
            continue;
        const url = dir + '/' + file.name;
        const path = (0, assets_core_1.assetPath)(url);
        try {
            if ((await (0, promises_1.lstat)(path)).size > maxBytes)
                continue;
            const bytes = await (0, promises_1.readFile)(await (0, assets_core_1.checkedPath)(path));
            const key = pixelKey(bytes);
            if (!keys.has(key))
                continue;
            const meta = JSON.parse(await (0, promises_1.readFile)(await (0, assets_core_1.checkedPath)(path + '.meta'), 'utf8'));
            const frame = Object.values(meta.subMetas).find(row => row.importer === 'sprite-frame');
            if (!frame)
                continue;
            const snapshot = await (0, assets_core_1.inspectImage)(frame.uuid);
            if (snapshot.url !== url || snapshot.hash !== (0, assets_core_1.hash)(bytes))
                continue;
            matches.set(key, [...((_a = matches.get(key)) !== null && _a !== void 0 ? _a : []), snapshot]);
        }
        catch { /* unrelated or unresolved existing files remain reserved and read-only */ }
    }
    const unique = new Map();
    const plans = [];
    for (const { input, width, height, name, key, extension } of jobs) {
        const identity = JSON.stringify([key, ...edge(input.borders), !!input.tiled]);
        const prior = unique.get(identity);
        if (prior) {
            plans.push({ ...prior, id: input.id });
            continue;
        }
        // Keep original PNG/JPEG encoding. Resolve names only after the final
        // extension is known; never enter the ordinary importer's refresh path.
        const plan = { ...input, name, directoryUuid, hash: (0, assets_core_1.hash)(input.bytes), url: '', width, height };
        const existing = (_c = (_b = matches.get(key)) === null || _b === void 0 ? void 0 : _b.filter(image => compatible(image, plan))) !== null && _c !== void 0 ? _c : [];
        const named = existing.filter(image => image.url.replace(/\.[^.]+$/, '') === dir + '/' + name);
        const exact = named.length === 1 ? named[0] : named.find(image => image.url === dir + '/' + name + '.' + extension);
        const reuse = exact !== null && exact !== void 0 ? exact : (existing.length === 1 ? existing[0] : undefined);
        if (reuse) {
            plan.url = reuse.url;
            plan.reuse = reuse;
        }
        else {
            if (existing.length > 1)
                plan.alternatives = existing.map(item => item.url);
            for (let i = 0; i < 10000; i++) {
                const file = name + (i ? '_' + String(i).padStart(2, '0') : '') + '.' + extension;
                const url = dir + '/' + file;
                if (taken.has((0, assets_core_1.fold)(file)) || taken.has((0, assets_core_1.fold)(file + '.meta')) || await (0, assets_core_1.info)(url))
                    continue;
                taken.add((0, assets_core_1.fold)(file));
                plan.url = url;
                break;
            }
            if (!plan.url)
                throw new Error('无法找到可用文件名：' + name);
        }
        unique.set(identity, plan);
        plans.push(plan);
    }
    return plans;
}
async function waitForImport(url, uuid, needFrame) {
    var _a;
    for (let i = 0; i < 100; i++) {
        const asset = await (0, assets_core_1.info)(url);
        if (asset && (asset.uuid !== uuid || asset.url !== url || asset.importer !== 'image')) {
            throw new Error('新图片身份变化，请检查：' + url);
        }
        if (asset === null || asset === void 0 ? void 0 : asset.imported) {
            const meta = await (0, assets_core_1.request)('query-asset-meta', uuid);
            if ((meta === null || meta === void 0 ? void 0 : meta.uuid) === uuid && (!needFrame || Object.values((_a = meta.subMetas) !== null && _a !== void 0 ? _a : {}).some(m => m.importer === 'sprite-frame'))) {
                return meta;
            }
        }
        await new Promise(resolve => setTimeout(resolve, 120));
    }
    throw new Error('等待图片导入超时：' + url);
}
async function prepareImage(plan) {
    var _a, _b;
    const dir = (0, assets_core_1.systemDirectory)(plan.url.slice(0, plan.url.lastIndexOf('/')));
    const path = (0, assets_core_1.assetPath)(plan.url);
    if (plan.hash !== (0, assets_core_1.hash)(plan.bytes) || (!plan.reuse && !plan.url.endsWith('.' + (0, assets_1.detectImageExtension)(plan.bytes)))
        || await (0, assets_core_1.directoryId)(dir) !== plan.directoryUuid)
        throw new Error('图片计划已失效，请重新预览。');
    if (plan.reuse) {
        await (0, assets_core_1.assertImageCurrent)(plan.reuse);
        if (plan.url !== plan.reuse.url || !compatible(plan.reuse, plan) || !await imageMatches(plan.reuse, plan.bytes)) {
            throw new Error('复用图片的内容或切片配置已变化。');
        }
        return plan.reuse;
    }
    await (0, assets_core_1.assertVacant)(plan.url);
    const made = await (0, assets_core_1.request)('create-asset', plan.url, plan.bytes, { overwrite: false, rename: false });
    if (!(made === null || made === void 0 ? void 0 : made.uuid) || made.url !== plan.url)
        throw new Error('未能按计划创建图片，禁止覆盖已有文件。');
    const uuid = made.uuid;
    const configure = async (meta, before) => {
        const [bytes, onDisk] = await (0, assets_core_1.readPair)(path);
        const fresh = await (0, assets_core_1.info)(plan.url);
        if (!fresh || fresh.uuid !== uuid || fresh.url !== plan.url || meta.uuid !== uuid
            || JSON.stringify(await (0, assets_core_1.request)('query-asset-meta', uuid)) !== before
            || JSON.parse(onDisk.toString('utf8')).uuid !== uuid || (0, assets_core_1.hash)(bytes) !== plan.hash) {
            throw new Error('新文件在导入时发生变化，未写入图片配置。');
        }
        await (0, assets_core_1.request)('save-asset-meta', uuid, JSON.stringify(meta, null, 2));
        await (0, assets_core_1.request)('reimport-asset', uuid);
    };
    try {
        let meta = await waitForImport(plan.url, uuid, false);
        if (!Object.values((_a = meta.subMetas) !== null && _a !== void 0 ? _a : {}).some(m => m.importer === 'sprite-frame')) {
            const before = JSON.stringify(meta);
            meta.userData = { ...meta.userData, type: 'sprite-frame' };
            await configure(meta, before);
            meta = await waitForImport(plan.url, uuid, true);
        }
        const frame = Object.values(meta.subMetas).find(m => m.importer === 'sprite-frame');
        const edges = (_b = plan.borders) !== null && _b !== void 0 ? _b : noBorders;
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
        const snapshot = await (0, assets_core_1.inspectImage)(frame.uuid);
        if (snapshot.uuid !== uuid || snapshot.url !== plan.url || snapshot.hash !== plan.hash
            || snapshot.directoryUuid !== plan.directoryUuid || !compatible(snapshot, plan)) {
            throw new Error('新图片内容、尺寸或切片边距与预览不符。');
        }
        return snapshot;
    }
    catch (error) {
        throw new Error('新图已创建但校验失败，请保留并检查 ' + plan.url + '。' + String(error));
    }
}
async function backupImage(image, backupDir) {
    await (0, assets_core_1.assertImageCurrent)(image);
    const [bytes, meta] = await (0, assets_core_1.readPair)((0, assets_core_1.assetPath)(image.url));
    if ((0, assets_core_1.hash)(bytes) !== image.hash || (0, assets_core_1.hash)(meta) !== image.metaHash)
        throw new Error('旧图片在备份时已变化。');
    const path = (0, assets_core_1.backupPath)(image, backupDir);
    await (0, storage_primitives_1.writeNewFileWithin)((0, assets_core_1.root)(), path, bytes);
    await (0, storage_primitives_1.writeNewFileWithin)((0, assets_core_1.root)(), path + '.meta', meta);
    await validateBackup(image, backupDir);
}
async function validateBackup(image, backupDir) {
    await (0, assets_core_1.validatedBackup)(image, backupDir);
}
async function checkRestoreImage(image, backupDir, deleted) {
    await validateBackup(image, backupDir);
    const path = (0, assets_core_1.assetPath)(image.url);
    try {
        await (0, promises_1.lstat)(path);
    }
    catch (error) {
        if (!(0, assets_core_1.missing)(error))
            throw error;
        if (deleted !== true || !assets_core_1.imageExt.test(image.url))
            throw new Error('无可核实的清理记录，拒绝写回图片。');
        const dir = (0, assets_core_1.systemDirectory)(image.url.slice(0, image.url.lastIndexOf('/')));
        if (await (0, assets_core_1.directoryId)(dir) !== image.directoryUuid)
            throw new Error('原图片目录已经变化。');
        if (await (0, assets_core_1.readSourceRecord)(image.uuid) !== image.sourceRecordHash)
            throw new Error('旧图片来源记录已变化。');
        await (0, assets_core_1.assertVacant)(image.url);
        for (const key of image.family) {
            if (await (0, assets_core_1.info)(key))
                throw new Error('原图片 UUID 已被占用。');
        }
        return 'missing';
    }
    await (0, assets_core_1.assertImageCurrent)(image);
    return 'present';
}
async function restoreImage(image, backupDir, deleted) {
    if (await checkRestoreImage(image, backupDir, deleted) === 'present')
        return;
    const [bytes, meta] = await (0, assets_core_1.validatedBackup)(image, backupDir);
    const path = (0, assets_core_1.assetPath)(image.url);
    // Write the original Meta first so AssetDB cannot assign a random UUID.
    // All writes are exclusive, even when the previous preflight just passed.
    await (0, assets_core_1.assertVacant)(image.url);
    await (0, storage_primitives_1.writeNewFileWithin)((0, assets_core_1.root)(), path + '.meta', meta);
    await (0, storage_primitives_1.writeNewFileWithin)((0, assets_core_1.root)(), path, bytes);
    await (0, assets_core_1.request)('refresh-asset', image.url.slice(0, image.url.lastIndexOf('/')));
    await waitForImport(image.url, image.uuid, true);
    await (0, assets_core_1.assertImageCurrent)(image);
}
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiYXNzZXRzLmpzIiwic291cmNlUm9vdCI6IiIsInNvdXJjZXMiOlsiLi4vLi4vc291cmNlL29wdGltaXphdGlvbi9hc3NldHMudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6Ijs7O0FBaUZBLG9DQUdDO0FBRUQsd0NBT0M7QUFRRCxnQ0E4RUM7QUFtQkQsb0NBd0RDO0FBRUQsa0NBUUM7QUFDRCx3Q0FFQztBQUVELDhDQW1CQztBQUVELG9DQVlDO0FBOVNELDBDQUF1RDtBQUN2RCwrQ0FBNkU7QUFDN0UsdURBQTREO0FBQzVELHdFQUFxRTtBQUNyRSwrQ0FJdUI7QUFFdkIsNkNBQXlHO0FBQWhHLDhHQUFBLGVBQWUsT0FBQTtBQUFFLG9IQUFBLHFCQUFxQixPQUFBO0FBQUUsaUhBQUEsa0JBQWtCLE9BQUE7QUFBRSwyR0FBQSxZQUFZLE9BQUE7QUFFakYsK0NBQXdFO0FBQS9ELDRHQUFBLFlBQVksT0FBQTtBQUFFLDJHQUFBLFdBQVcsT0FBQTtBQUFFLDJHQUFBLFdBQVcsT0FBQTtBQW1CL0MsTUFBTSxRQUFRLEdBQUcsRUFBRSxHQUFHLElBQUksR0FBRyxJQUFJLENBQUM7QUFDbEMsTUFBTSxTQUFTLEdBQVksRUFBRSxJQUFJLEVBQUUsQ0FBQyxFQUFFLEtBQUssRUFBRSxDQUFDLEVBQUUsR0FBRyxFQUFFLENBQUMsRUFBRSxNQUFNLEVBQUUsQ0FBQyxFQUFFLENBQUM7QUFDcEUsTUFBTSxJQUFJLEdBQUcsQ0FBQyxJQUFhLFNBQVMsRUFBRSxFQUFFLENBQUMsQ0FBQyxDQUFDLENBQUMsSUFBSSxFQUFFLENBQUMsQ0FBQyxLQUFLLEVBQUUsQ0FBQyxDQUFDLEdBQUcsRUFBRSxDQUFDLENBQUMsTUFBTSxDQUFDLENBQUM7QUFDNUUsTUFBTSxJQUFJLEdBQUcsQ0FBQyxDQUFXLEVBQUUsQ0FBVyxFQUFFLEVBQUUsQ0FBQyxJQUFJLENBQUMsQ0FBQyxDQUFDLENBQUMsSUFBSSxFQUFFLEtBQUssSUFBSSxDQUFDLENBQUMsQ0FBQyxDQUFDLElBQUksRUFBRSxDQUFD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U0FBUyxDQUFDLENBQUM7SUFDOUQsTUFBTSxJQUFJLEdBQUcsSUFBQSx1QkFBUyxFQUFDLEtBQUssQ0FBQyxHQUFHLENBQUMsQ0FBQztJQUNsQyx3RUFBd0U7SUFDeEUsMEVBQTBFO0lBQzFFLE1BQU0sSUFBQSwwQkFBWSxFQUFDLEtBQUssQ0FBQyxHQUFHLENBQUMsQ0FBQztJQUM5QixNQUFNLElBQUEsdUNBQWtCLEVBQUMsSUFBQSxrQkFBSSxHQUFFLEVBQUUsSUFBSSxHQUFHLE9BQU8sRUFBRSxJQUFJLENBQUMsQ0FBQztJQUN2RCxNQUFNLElBQUEsdUNBQWtCLEVBQUMsSUFBQSxrQkFBSSxHQUFFLEVBQUUsSUFBSSxFQUFFLEtBQUssQ0FBQyxDQUFDO0lBQzlDLE1BQU0sSUFBQSxxQkFBTyxFQUFDLGVBQWUsRUFBRSxLQUFLLENBQUMsR0FBRyxDQUFDLEtBQUssQ0FBQyxDQUFDLEVBQUUsS0FBSyxDQUFDLEdBQUcsQ0FBQyxXQUFXLENBQUMsR0FBRyxDQUFDLENBQUMsQ0FBQyxDQUFDO0lBQy9FLE1BQU0sYUFBYSxDQUFDLEtBQUssQ0FBQyxHQUFHLEVBQUUsS0FBSyxDQUFDLElBQUksRUFBRSxJQUFJLENBQUMsQ0FBQztJQUNqRCxNQUFNLElBQUEsZ0NBQWtCLEVBQUMsS0FBSyxDQUFDLENBQUM7QUFDcEMsQ0FBQyIsInNvdXJjZXNDb250ZW50IjpbImltcG9ydCB7IGxzdGF0LCByZWFkRmlsZSwgcmVhZGRpciB9IGZyb20gJ2ZzL3Byb21pc2VzJztcbmltcG9ydCB7IGRldGVjdEltYWdlRXh0ZW5zaW9uLCBzYW5pdGl6ZUFzc2V0TmFtZSB9IGZyb20gJy4uL2ltcG9ydGVyL2Fzc2V0cyc7XG5pbXBvcnQgeyByYXN0ZXJpemVJbWFnZUZpbGwgfSBmcm9tICcuLi9pbXBvcnRlci9pbWFnZS1maWxsJztcbmltcG9ydCB7IHdyaXRlTmV3RmlsZVdpdGhpbiB9IGZyb20gJy4uL3JvdW5kdHJpcC9zdG9yYWdlLXByaW1pdGl2ZXMnO1xuaW1wb3J0IHtcbiAgICBhc3NlcnRJbWFnZUN1cnJlbnQsIGFzc2V0UGF0aCwgYXNzZXJ0VmFjYW50LCBiYWNrdXBQYXRoLCBjaGVja2VkUGF0aCwgZGlyZWN0b3J5SWQsIGZvbGQsIGhhc2gsIGltYWdlRXh0LFxuICAgIGluZm8sIGluc3BlY3RJbWFnZSwgbWlzc2luZywgcmVhZFBhaXIsIHJlYWRTb3VyY2VSZWNvcmQsIHJlcXVlc3QsIHJvb3QsIHN5c3RlbURpcmVjdG9yeSwgdmFsaWRhdGVkQmFja3VwLFxuICAgIHR5cGUgSW1hZ2VNZXRhLCB0eXBlIEltYWdlU25hcHNob3QsIHR5cGUgQm9yZGVycyxcbn0gZnJvbSAnLi9hc3NldHMtY29yZSc7XG5cbmV4cG9ydCB7IHNjYW5EaXJlY3RvcmllcywgY3JlYXRlU3lzdGVtRGlyZWN0b3J5LCBhc3NlcnRJbWFnZUN1cnJlbnQsIGluc3BlY3RJbWFnZSB9IGZyb20gJy4vYXNzZXRzLWNvcmUnO1xuZXhwb3J0IHR5cGUgeyBJbWFnZVNuYXBzaG90LCBCb3JkZXJzIH0gZnJvbSAnLi9hc3NldHMtY29yZSc7XG5leHBvcnQgeyByZXZpZXdJbWFnZXMsIHJldmlld0ltYWdlLCBkZWxldGVJbWFnZSB9IGZyb20gJy4vYXNzZXRzLXVzYWdlJztcbmV4cG9ydCB0eXBlIHsgSW1hZ2VSZXZpZXcgfSBmcm9tICcuL2Fzc2V0cy11c2FnZSc7XG5cbmV4cG9ydCBpbnRlcmZhY2UgSW1hZ2VJbnB1dCB7XG4gICAgaWQ6IHN0cmluZztcbiAgICBuYW1lOiBzdHJpbmc7XG4gICAgYnl0ZXM6IEJ1ZmZlcjtcbiAgICBib3JkZXJzPzogQm9yZGVycztcbiAgICB0aWxlZD86IGJvb2xlYW47XG59XG5leHBvcnQgaW50ZXJmYWNlIEltYWdlUGxhbiBleHRlbmRzIEltYWdlSW5wdXQge1xuICAgIGhhc2g6IHN0cmluZztcbiAgICB1cmw6IHN0cmluZztcbiAgICBkaXJlY3RvcnlVdWlkOiBzdHJpbmc7XG4gICAgd2lkdGg6IG51bWJlcjtcbiAgICBoZWlnaHQ6IG51bWJlcjtcbiAgICByZXVzZT86IEltYWdlU25hcHNob3Q7XG4gICAgYWx0ZXJuYXRpdmVzPzogc3RyaW5nW107XG59XG5jb25zdCBtYXhCeXRlcyA9IDY0ICogMTAyNCAqIDEwMjQ7XG5jb25zdCBub0JvcmRlcnM6IEJvcmRlcnMgPSB7IGxlZnQ6IDAsIHJpZ2h0OiAwLCB0b3A6IDAsIGJvdHRvbTogMCB9O1xuY29uc3QgZWRnZSA9IChiOiBCb3JkZXJzID0gbm9Cb3JkZXJzKSA9PiBbYi5sZWZ0LCBiLnJpZ2h0LCBiLnRvcCwgYi5ib3R0b21dO1xuY29uc3Qgc2FtZSA9IChhPzogQm9yZGVycywgYj86IEJvcmRlcnMpID0+IGVkZ2UoYSkuam9pbigpID09PSBlZGdlKGIpLmpvaW4oKTtcblxuZnVuY3Rpb24gZGltZW5zaW9ucyhieXRlczogQnVmZmVyLCBib3JkZXJzPzogQm9yZGVycykge1xuICAgIGlmICghQnVmZmVyLmlzQnVmZmVyKGJ5dGVzKSB8fCAhYnl0ZXMubGVuZ3RoIHx8IGJ5dGVzLmxlbmd0aCA+IG1heEJ5dGVzKSB0aHJvdyBuZXcgRXJyb3IoJ+WbvueJh+S4uuepuuaIlui2hei/hyA2NCBNQuOAgicpO1xuICAgIGNvbnN0IGV4dGVuc2lvbiA9IGRldGVjdEltYWdlRXh0ZW5zaW9uKGJ5dGVzKTtcbiAgICBsZXQgd2lkdGg6IG51bWJlciwgaGVpZ2h0OiBudW1iZXI7XG4gICAgaWYgKGV4dGVuc2lvbiA9PT0gJ3BuZycgJiYgYnl0ZXMubGVuZ3RoID49IDMzKSB7XG4gICAgICAgIHdpZHRoID0gYnl0ZXMucmVhZFVJbnQzMkJFKDE2KTtcbiAgICAgICAgaGVpZ2h0ID0gYnl0ZXMucmVhZFVJbnQzMkJFKDIwKTtcbiAgICAgICAgLy8gRGVjb2RlIGFuZCBjaGVjayBDUkMgdXNpbmcgdGhlIGV4aXN0aW5nLCBkaXN0cmlidXRpb24tYnVuZGxlZCBjb2RlYy5cbiAgICAgICAgcmFzdGVyaXplSW1hZ2VGaWxsKGJ5dGVzLCAnRklMTCcsIHdpZHRoLCBoZWlnaHQsIDEpO1xuICAgIH0gZWxzZSBpZiAoZXh0ZW5zaW9uID09PSAnanBnJykge1xuICAgICAgICBjb25zdCBpbWFnZSA9IHJlcXVpcmUoJ2VsZWN0cm9uJykubmF0aXZlSW1hZ2UuY3JlYXRlRnJvbUJ1ZmZlcihieXRlcyk7XG4gICAgICAgIGlmIChpbWFnZS5pc0VtcHR5KCkpIHRocm93IG5ldyBFcnJvcignSlBFRyDlm77niYfml6Dms5Xop6PnoIHjgIInKTtcbiAgICAgICAgKHsgd2lkdGgsIGhlaWdodCB9ID0gaW1hZ2UuZ2V0U2l6ZSgpKTtcbiAgICB9IGVsc2UgdGhyb3cgbmV3IEVycm9yKCfmjaLlm77ku4XmlK/mjIEgUE5HIOWSjCBKUEVH77yM6K+35YWI56Gu6K6k5Zu+54mH5qC85byP44CCJyk7XG4gICAgaWYgKCF3aWR0aCB8fCAhaGVpZ2h0IHx8IHdpZHRoID4gODE5MiB8fCBoZWlnaHQgPiA4MTkyIHx8IHdpZHRoICogaGVpZ2h0ID4gMTYgKiAxMDI0ICogMTAyNCkge1xuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ+aNouWbvuWwuuWvuOi2heWHuuWkhOeQhuiMg+WbtOOAgicpO1xuICAgIH1cbiAgICBpZiAoYm9yZGVycyAmJiAoZWRnZShib3JkZXJzKS5zb21lKHYgPT4gIU51bWJlci5pc1NhZmVJbnRlZ2VyKHYpIHx8IHYgPCAwKVxuICAgICAgICB8fCBib3JkZXJzLmxlZnQgKyBib3JkZXJzLnJpZ2h0ID49IHdpZHRoIHx8IGJvcmRlcnMudG9wICsgYm9yZGVycy5ib3R0b20gPj0gaGVpZ2h0KSkge1xuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ+aWsOWbvueahOWIh+eJh+i+uei3neaXoOaViO+8jOW3sui3s+i/h+aNouWbvuOAgicpO1xuICAgIH1cbiAgICByZXR1cm4geyB3aWR0aCwgaGVpZ2h0LCBleHRlbnNpb24gfTtcbn1cblxuZnVuY3Rpb24gcGl4ZWxLZXkoYnl0ZXM6IEJ1ZmZlcik6IHN0cmluZyB7XG4gICAgLy8gQ3JlYXRvciBzdXBwbGllcyBuYXRpdmVJbWFnZS4gQSBtaXNzaW5nIGRlY29kZXIgbXVzdCBuZXZlciBjcmVhdGUgYSBmYWxzZSBtYXRjaC5cbiAgICB0cnkge1xuICAgICAgICBjb25zdCBpbWFnZSA9IHJlcXVpcmUoJ2VsZWN0cm9uJykubmF0aXZlSW1hZ2UuY3JlYXRlRnJvbUJ1ZmZlcihieXRlcyk7XG4gICAgICAgIGlmICghaW1hZ2UuaXNFbXB0eSgpKSB7XG4gICAgICAgICAgICBjb25zdCB7IHdpZHRoLCBoZWlnaHQgfSA9IGltYWdlLmdldFNpemUoKTtcbiAgICAgICAgICAgIGNvbnN0IGRhdGEgPSBpbWFnZS50b0JpdG1hcCgpO1xuICAgICAgICAgICAgaWYgKHdpZHRoID4gMCAmJiBoZWlnaHQgPiAwICYmIGRhdGEubGVuZ3RoID09PSB3aWR0aCAqIGhlaWdodCAqIDQpIHtcbiAgICAgICAgICAgICAgICByZXR1cm4gd2lkdGggKyAneCcgKyBoZWlnaHQgKyAnOicgKyBoYXNoKGRhdGEpO1xuICAgICAgICAgICAgfVxuICAgICAgICB9XG4gICAgfSBjYXRjaCB7IC8qIENMSSBmYWxsYmFjazogaWRlbnRpY2FsIGJ5dGVzIG9ubHkgKi8gfVxuICAgIHJldHVybiBoYXNoKGJ5dGVzKTtcbn1cblxuYXN5bmMgZnVuY3Rpb24gY3VycmVudEJ5dGVzKGltYWdlOiBJbWFnZVNuYXBzaG90KTogUHJvbWlzZTxCdWZmZXI+IHtcbiAgICBjb25zdCBieXRlcyA9IGF3YWl0IHJlYWRGaWxlKGF3YWl0IGNoZWNrZWRQYXRoKGFzc2V0UGF0aChpbWFnZS51cmwpKSk7XG4gICAgaWYgKGhhc2goYnl0ZXMpICE9PSBpbWFnZS5oYXNoKSB0aHJvdyBuZXcgRXJyb3IoJ+WbvueJh+W3suiiq+S/ruaUue+8jOivt+mHjeaWsOmihOiniOOAgicpO1xuICAgIHJldHVybiBieXRlcztcbn1cblxuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIGltYWdlTWF0Y2hlcyhpbWFnZTogSW1hZ2VTbmFwc2hvdCwgYnl0ZXM6IEJ1ZmZlcik6IFByb21pc2U8Ym9vbGVhbj4ge1xuICAgIGF3YWl0IGFzc2VydEltYWdlQ3VycmVudChpbWFnZSk7XG4gICAgcmV0dXJuIGltYWdlLmhhc2ggPT09IGhhc2goYnl0ZXMpIHx8IHBpeGVsS2V5KGF3YWl0IGN1cnJlbnRCeXRlcyhpbWFnZSkpID09PSBwaXhlbEtleShieXRlcyk7XG59XG5cbmV4cG9ydCBhc3luYyBmdW5jdGlvbiB0aHVtYm5haWxJbWFnZShpbWFnZTogSW1hZ2VTbmFwc2hvdCk6IFByb21pc2U8c3RyaW5nIHwgdW5kZWZpbmVkPiB7XG4gICAgdHJ5IHtcbiAgICAgICAgY29uc3QgYnl0ZXMgPSBhd2FpdCBjdXJyZW50Qnl0ZXMoaW1hZ2UpO1xuICAgICAgICBjb25zdCBuYXRpdmUgPSByZXF1aXJlKCdlbGVjdHJvbicpLm5hdGl2ZUltYWdlLmNyZWF0ZUZyb21CdWZmZXIoYnl0ZXMpO1xuICAgICAgICBpZiAoIW5hdGl2ZS5pc0VtcHR5KCkpIHJldHVybiBuYXRpdmUucmVzaXplKHsgd2lkdGg6IE1hdGgubWluKDI0MCwgbmF0aXZlLmdldFNpemUoKS53aWR0aCkgfSkudG9EYXRhVVJMKCk7XG4gICAgfSBjYXRjaCB7IC8qIHNob3dpbmcgbm8gcHJldmlldyBpcyBzYWZlciB0aGFuIGRpc3BsYXlpbmcgc3RhbGUgYnl0ZXMgKi8gfVxuICAgIHJldHVybiB1bmRlZmluZWQ7XG59XG5cbmZ1bmN0aW9uIGNvbXBhdGlibGUoaW1hZ2U6IEltYWdlU25hcHNob3QsIHBsYW46IEltYWdlUGxhbik6IGJvb2xlYW4ge1xuICAgIHJldHVybiBpbWFnZS53aWR0aCA9PT0gcGxhbi53aWR0aCAmJiBpbWFnZS5oZWlnaHQgPT09IHBsYW4uaGVpZ2h0ICYmIGltYWdlLnVudHJpbW1lZFxuICAgICAgICAmJiBzYW1lKGltYWdlLmJvcmRlcnMsIHBsYW4uYm9yZGVycykgJiYgKCFwbGFuLnRpbGVkIHx8IGltYWdlLnRpbGVDb21wYXRpYmxlKVxuICAgICAgICAmJiAoc2FtZShwbGFuLmJvcmRlcnMpIHx8IGltYWdlLnRyaW1UeXBlID09PSAnbm9uZScpO1xufVxuXG5leHBvcnQgYXN5bmMgZnVuY3Rpb24gcGxhbkltYWdlcyhcbiAgICBpbnB1dERpcjogc3RyaW5nLCBpbnB1dHM6IEltYWdlSW5wdXRbXSwgb25Ta2lwPzogKGlucHV0OiBJbWFnZUlucHV0LCByZWFzb246IHN0cmluZykgPT4gdm9pZCxcbik6IFByb21pc2U8SW1hZ2VQbGFuW10+IHtcbiAgICBjb25zdCBkaXIgPSBzeXN0ZW1EaXJlY3RvcnkoaW5wdXREaXIpO1xuICAgIGNvbnN0IGRpcmVjdG9yeVV1aWQgPSBhd2FpdCBkaXJlY3RvcnlJZChkaXIpO1xuICAgIGNvbnN0IGZpbGVzID0gYXdhaXQgcmVhZGRpcihhc3NldFBhdGgoZGlyKSwgeyB3aXRoRmlsZVR5cGVzOiB0cnVlIH0pO1xuICAgIGNvbnN0IHRha2VuID0gbmV3IFNldChmaWxlcy5tYXAoZmlsZSA9PiBmb2xkKGZpbGUubmFtZSkpKTtcbiAgICBpZiAobmV3IFNldChpbnB1dHMubWFwKHYgPT4gdi5pZCkpLnNpemUgIT09IGlucHV0cy5sZW5ndGgpIHRocm93IG5ldyBFcnJvcign6YeN5aSN55qE5o2i5Zu+6K+35rGC44CCJyk7XG4gICAgY29uc3Qgam9icyA9IGlucHV0cy5mbGF0TWFwKGlucHV0ID0+IHtcbiAgICAgICAgdHJ5IHtcbiAgICAgICAgICAgIGlmIChpbnB1dC50aWxlZCAmJiAhc2FtZShpbnB1dC5ib3JkZXJzKSkgdGhyb3cgbmV3IEVycm9yKCflubPpk7rlm77niYfkuI3og73msr/nlKjliIfniYfovrnot53jgIInKTtcbiAgICAgICAgICAgIGNvbnN0IHsgd2lkdGgsIGhlaWdodCwgZXh0ZW5zaW9uIH0gPSBkaW1lbnNpb25zKGlucHV0LmJ5dGVzLCBpbnB1dC5ib3JkZXJzKTtcbiAgICAgICAgICAgIGNvbnN0IG5hbWUgPSBzYW5pdGl6ZUFzc2V0TmFtZShpbnB1dC5uYW1lLnJlcGxhY2UoL1xcLig/OnBuZ3xqcGU/Z3x3ZWJwfGdpZnxibXB8c3ZnKSQvaSwgJycpKTtcbiAgICAgICAgICAgIGNvbnN0IGtleSA9IHBpeGVsS2V5KGlucHV0LmJ5dGVzKTtcbiAgICAgICAgICAgIHJldHVybiBbeyBpbnB1dCwgd2lkdGgsIGhlaWdodCwgbmFtZSwga2V5LCBleHRlbnNpb24gfV07XG4gICAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XG4gICAgICAgICAgICBpZiAoIW9uU2tpcCkgdGhyb3cgZXJyb3I7XG4gICAgICAgICAgICBvblNraXAoaW5wdXQsIGVycm9yIGluc3RhbmNlb2YgRXJyb3IgPyBlcnJvci5tZXNzYWdlIDogU3RyaW5nKGVycm9yKSk7XG4gICAgICAgICAgICByZXR1cm4gW107XG4gICAgICAgIH1cbiAgICB9KTtcbiAgICBpZiAoIWpvYnMubGVuZ3RoKSByZXR1cm4gW107XG4gICAgLy8gUmVzdHJpY3QgYXV0b21hdGljIHJldXNlIHRvIHRoZSBzYW1lIG91dHB1dCBmb2xkZXIuIENyb3NzLWJ1bmRsZSBndWVzc2VzIGNhblxuICAgIC8vIGludHJvZHVjZSBkZXBlbmRlbmNpZXMgb24gb3RoZXIgc3lzdGVtcyBvciBvbiB0ZW1wb3Jhcnkvc2hhcmVkIHJlc291cmNlcy5cbiAgICBjb25zdCBrZXlzID0gbmV3IFNldChqb2JzLm1hcChqID0+IGoua2V5KSk7XG4gICAgY29uc3QgbWF0Y2hlcyA9IG5ldyBNYXA8c3RyaW5nLCBJbWFnZVNuYXBzaG90W10+KCk7XG4gICAgZm9yIChjb25zdCBmaWxlIG9mIGZpbGVzKSB7XG4gICAgICAgIGlmICghZmlsZS5pc0ZpbGUoKSB8fCAhaW1hZ2VFeHQudGVzdChmaWxlLm5hbWUpKSBjb250aW51ZTtcbiAgICAgICAgY29uc3QgdXJsID0gZGlyICsgJy8nICsgZmlsZS5uYW1lO1xuICAgICAgICBjb25zdCBwYXRoID0gYXNzZXRQYXRoKHVybCk7XG4gICAgICAgIHRyeSB7XG4gICAgICAgICAgICBpZiAoKGF3YWl0IGxzdGF0KHBhdGgpKS5zaXplID4gbWF4Qnl0ZXMpIGNvbnRpbnVlO1xuICAgICAgICAgICAgY29uc3QgYnl0ZXMgPSBhd2FpdCByZWFkRmlsZShhd2FpdCBjaGVja2VkUGF0aChwYXRoKSk7XG4gICAgICAgICAgICBjb25zdCBrZXkgPSBwaXhlbEtleShieXRlcyk7XG4gICAgICAgICAgICBpZiAoIWtleXMuaGFzKGtleSkpIGNvbnRpbnVlO1xuICAgICAgICAgICAgY29uc3QgbWV0YTogSW1hZ2VNZXRhID0gSlNPTi5wYXJzZShhd2FpdCByZWFkRmlsZShhd2FpdCBjaGVja2VkUGF0aChwYXRoICsgJy5tZXRhJyksICd1dGY4JykpO1xuICAgICAgICAgICAgY29uc3QgZnJhbWUgPSBPYmplY3QudmFsdWVzKG1ldGEuc3ViTWV0YXMpLmZpbmQocm93ID0+IHJvdy5pbXBvcnRlciA9PT0gJ3Nwcml0ZS1mcmFtZScpO1xuICAgICAgICAgICAgaWYgKCFmcmFtZSkgY29udGludWU7XG4gICAgICAgICAgICBjb25zdCBzbmFwc2hvdCA9IGF3YWl0IGluc3BlY3RJbWFnZShmcmFtZS51dWlkKTtcbiAgICAgICAgICAgIGlmIChzbmFwc2hvdC51cmwgIT09IHVybCB8fCBzbmFwc2hvdC5oYXNoICE9PSBoYXNoKGJ5dGVzKSkgY29udGludWU7XG4gICAgICAgICAgICBtYXRjaGVzLnNldChrZXksIFsuLi4obWF0Y2hlcy5nZXQoa2V5KSA/PyBbXSksIHNuYXBzaG90XSk7XG4gICAgICAgIH0gY2F0Y2ggeyAvKiB1bnJlbGF0ZWQgb3IgdW5yZXNvbHZlZCBleGlzdGluZyBmaWxlcyByZW1haW4gcmVzZXJ2ZWQgYW5kIHJlYWQtb25seSAqLyB9XG4gICAgfVxuICAgIGNvbnN0IHVuaXF1ZSA9IG5ldyBNYXA8c3RyaW5nLCBJbWFnZVBsYW4+KCk7XG4gICAgY29uc3QgcGxhbnM6IEltYWdlUGxhbltdID0gW107XG4gICAgZm9yIChjb25zdCB7IGlucHV0LCB3aWR0aCwgaGVpZ2h0LCBuYW1lLCBrZXksIGV4dGVuc2lvbiB9IG9mIGpvYnMpIHtcbiAgICAgICAgY29uc3QgaWRlbnRpdHkgPSBKU09OLnN0cmluZ2lmeShba2V5LCAuLi5lZGdlKGlucHV0LmJvcmRlcnMpLCAhIWlucHV0LnRpbGVkXSk7XG4gICAgICAgIGNvbnN0IHByaW9yID0gdW5pcXVlLmdldChpZGVudGl0eSk7XG4gICAgICAgIGlmIChwcmlvcikge1xuICAgICAgICAgICAgcGxhbnMucHVzaCh7IC4uLnByaW9yLCBpZDogaW5wdXQuaWQgfSk7XG4gICAgICAgICAgICBjb250aW51ZTtcbiAgICAgICAgfVxuICAgICAgICAvLyBLZWVwIG9yaWdpbmFsIFBORy9KUEVHIGVuY29kaW5nLiBSZXNvbHZlIG5hbWVzIG9ubHkgYWZ0ZXIgdGhlIGZpbmFsXG4gICAgICAgIC8vIGV4dGVuc2lvbiBpcyBrbm93bjsgbmV2ZXIgZW50ZXIgdGhlIG9yZGluYXJ5IGltcG9ydGVyJ3MgcmVmcmVzaCBwYXRoLlxuICAgICAgICBjb25zdCBwbGFuOiBJbWFnZVBsYW4gPSB7IC4uLmlucHV0LCBuYW1lLCBkaXJlY3RvcnlVdWlkLCBoYXNoOiBoYXNoKGlucHV0LmJ5dGVzKSwgdXJsOiAnJywgd2lkdGgsIGhlaWdodCB9O1xuICAgICAgICBjb25zdCBleGlzdGluZyA9IG1hdGNoZXMuZ2V0KGtleSk/LmZpbHRlcihpbWFnZSA9PiBjb21wYXRpYmxlKGltYWdlLCBwbGFuKSkgPz8gW107XG4gICAgICAgIGNvbnN0IG5hbWVkID0gZXhpc3RpbmcuZmlsdGVyKGltYWdlID0+IGltYWdlLnVybC5yZXBsYWNlKC9cXC5bXi5dKyQvLCAnJykgPT09IGRpciArICcvJyArIG5hbWUpO1xuICAgICAgICBjb25zdCBleGFjdCA9IG5hbWVkLmxlbmd0aCA9PT0gMSA/IG5hbWVkWzBdIDogbmFtZWQuZmluZChpbWFnZSA9PiBpbWFnZS51cmwgPT09IGRpciArICcvJyArIG5hbWUgKyAnLicgKyBleHRlbnNpb24pO1xuICAgICAgICBjb25zdCByZXVzZSA9IGV4YWN0ID8/IChleGlzdGluZy5sZW5ndGggPT09IDEgPyBleGlzdGluZ1swXSA6IHVuZGVmaW5lZCk7XG4gICAgICAgIGlmIChyZXVzZSkge1xuICAgICAgICAgICAgcGxhbi51cmwgPSByZXVzZS51cmw7XG4gICAgICAgICAgICBwbGFuLnJldXNlID0gcmV1c2U7XG4gICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgICBpZiAoZXhpc3RpbmcubGVuZ3RoID4gMSkgcGxhbi5hbHRlcm5hdGl2ZXMgPSBleGlzdGluZy5tYXAoaXRlbSA9PiBpdGVtLnVybCk7XG4gICAgICAgICAgICBmb3IgKGxldCBpID0gMDsgaSA8IDEwMDAwOyBpKyspIHtcbiAgICAgICAgICAgICAgICBjb25zdCBmaWxlID0gbmFtZSArIChpID8gJ18nICsgU3RyaW5nKGkpLnBhZFN0YXJ0KDIsICcwJykgOiAnJykgKyAnLicgKyBleHRlbnNpb247XG4gICAgICAgICAgICAgICAgY29uc3QgdXJsID0gZGlyICsgJy8nICsgZmlsZTtcbiAgICAgICAgICAgICAgICBpZiAodGFrZW4uaGFzKGZvbGQoZmlsZSkpIHx8IHRha2VuLmhhcyhmb2xkKGZpbGUgKyAnLm1ldGEnKSkgfHwgYXdhaXQgaW5mbyh1cmwpKSBjb250aW51ZTtcbiAgICAgICAgICAgICAgICB0YWtlbi5hZGQoZm9sZChmaWxlKSk7XG4gICAgICAgICAgICAgICAgcGxhbi51cmwgPSB1cmw7XG4gICAgICAgICAgICAgICAgYnJlYWs7XG4gICAgICAgICAgICB9XG4gICAgICAgICAgICBpZiAoIXBsYW4udXJsKSB0aHJvdyBuZXcgRXJyb3IoJ+aXoOazleaJvuWIsOWPr+eUqOaWh+S7tuWQje+8micgKyBuYW1lKTtcbiAgICAgICAgfVxuICAgICAgICB1bmlxdWUuc2V0KGlkZW50aXR5LCBwbGFuKTtcbiAgICAgICAgcGxhbnMucHVzaChwbGFuKTtcbiAgICB9XG4gICAgcmV0dXJuIHBsYW5zO1xufVxuXG5hc3luYyBmdW5jdGlvbiB3YWl0Rm9ySW1wb3J0KHVybDogc3RyaW5nLCB1dWlkOiBzdHJpbmcsIG5lZWRGcmFtZTogYm9vbGVhbik6IFByb21pc2U8SW1hZ2VNZXRhPiB7XG4gICAgZm9yIChsZXQgaSA9IDA7IGkgPCAxMDA7IGkrKykge1xuICAgICAgICBjb25zdCBhc3NldCA9IGF3YWl0IGluZm8odXJsKTtcbiAgICAgICAgaWYgKGFzc2V0ICYmIChhc3NldC51dWlkICE9PSB1dWlkIHx8IGFzc2V0LnVybCAhPT0gdXJsIHx8IGFzc2V0LmltcG9ydGVyICE9PSAnaW1hZ2UnKSkge1xuICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKCfmlrDlm77niYfouqvku73lj5jljJbvvIzor7fmo4Dmn6XvvJonICsgdXJsKTtcbiAgICAgICAgfVxuICAgICAgICBpZiAoYXNzZXQ/LmltcG9ydGVkKSB7XG4gICAgICAgICAgICBjb25zdCBtZXRhOiBJbWFnZU1ldGEgPSBhd2FpdCByZXF1ZXN0KCdxdWVyeS1hc3NldC1tZXRhJywgdXVpZCk7XG4gICAgICAgICAgICBpZiAobWV0YT8udXVpZCA9PT0gdXVpZCAmJiAoIW5lZWRGcmFtZSB8fCBPYmplY3QudmFsdWVzKG1ldGEuc3ViTWV0YXMgPz8ge30pLnNvbWUobSA9PiBtLmltcG9ydGVyID09PSAnc3ByaXRlLWZyYW1lJykpKSB7XG4gICAgICAgICAgICAgICAgcmV0dXJuIG1ldGE7XG4gICAgICAgICAgICB9XG4gICAgICAgIH1cbiAgICAgICAgYXdhaXQgbmV3IFByb21pc2U8dm9pZD4ocmVzb2x2ZSA9PiBzZXRUaW1lb3V0KHJlc29sdmUsIDEyMCkpO1xuICAgIH1cbiAgICB0aHJvdyBuZXcgRXJyb3IoJ+etieW+heWbvueJh+WvvOWFpei2heaXtu+8micgKyB1cmwpO1xufVxuXG5leHBvcnQgYXN5bmMgZnVuY3Rpb24gcHJlcGFyZUltYWdlKHBsYW46IEltYWdlUGxhbik6IFByb21pc2U8SW1hZ2VTbmFwc2hvdD4ge1xuICAgIGNvbnN0IGRpciA9IHN5c3RlbURpcmVjdG9yeShwbGFuLnVybC5zbGljZSgwLCBwbGFuLnVybC5sYXN0SW5kZXhPZignLycpKSk7XG4gICAgY29uc3QgcGF0aCA9IGFzc2V0UGF0aChwbGFuLnVybCk7XG4gICAgaWYgKHBsYW4uaGFzaCAhPT0gaGFzaChwbGFuLmJ5dGVzKSB8fCAoIXBsYW4ucmV1c2UgJiYgIXBsYW4udXJsLmVuZHNXaXRoKCcuJyArIGRldGVjdEltYWdlRXh0ZW5zaW9uKHBsYW4uYnl0ZXMpKSlcbiAgICAgICAgfHwgYXdhaXQgZGlyZWN0b3J5SWQoZGlyKSAhPT0gcGxhbi5kaXJlY3RvcnlVdWlkKSB0aHJvdyBuZXcgRXJyb3IoJ+WbvueJh+iuoeWIkuW3suWkseaViO+8jOivt+mHjeaWsOmihOiniOOAgicpO1xuICAgIGlmIChwbGFuLnJldXNlKSB7XG4gICAgICAgIGF3YWl0IGFzc2VydEltYWdlQ3VycmVudChwbGFuLnJldXNlKTtcbiAgICAgICAgaWYgKHBsYW4udXJsICE9PSBwbGFuLnJldXNlLnVybCB8fCAhY29tcGF0aWJsZShwbGFuLnJldXNlLCBwbGFuKSB8fCAhYXdhaXQgaW1hZ2VNYXRjaGVzKHBsYW4ucmV1c2UsIHBsYW4uYnl0ZXMpKSB7XG4gICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ+WkjeeUqOWbvueJh+eahOWGheWuueaIluWIh+eJh+mFjee9ruW3suWPmOWMluOAgicpO1xuICAgICAgICB9XG4gICAgICAgIHJldHVybiBwbGFuLnJldXNlO1xuICAgIH1cbiAgICBhd2FpdCBhc3NlcnRWYWNhbnQocGxhbi51cmwpO1xuICAgIGNvbnN0IG1hZGUgPSBhd2FpdCByZXF1ZXN0KCdjcmVhdGUtYXNzZXQnLCBwbGFuLnVybCwgcGxhbi5ieXRlcywgeyBvdmVyd3JpdGU6IGZhbHNlLCByZW5hbWU6IGZhbHNlIH0pO1xuICAgIGlmICghbWFkZT8udXVpZCB8fCBtYWRlLnVybCAhPT0gcGxhbi51cmwpIHRocm93IG5ldyBFcnJvcign5pyq6IO95oyJ6K6h5YiS5Yib5bu65Zu+54mH77yM56aB5q2i6KaG55uW5bey5pyJ5paH5Lu244CCJyk7XG4gICAgY29uc3QgdXVpZCA9IG1hZGUudXVpZDtcbiAgICBjb25zdCBjb25maWd1cmUgPSBhc3luYyAobWV0YTogSW1hZ2VNZXRhLCBiZWZvcmU6IHN0cmluZykgPT4ge1xuICAgICAgICBjb25zdCBbYnl0ZXMsIG9uRGlza10gPSBhd2FpdCByZWFkUGFpcihwYXRoKTtcbiAgICAgICAgY29uc3QgZnJlc2ggPSBhd2FpdCBpbmZvKHBsYW4udXJsKTtcbiAgICAgICAgaWYgKCFmcmVzaCB8fCBmcmVzaC51dWlkICE9PSB1dWlkIHx8IGZyZXNoLnVybCAhPT0gcGxhbi51cmwgfHwgbWV0YS51dWlkICE9PSB1dWlkXG4gICAgICAgICAgICB8fCBKU09OLnN0cmluZ2lmeShhd2FpdCByZXF1ZXN0KCdxdWVyeS1hc3NldC1tZXRhJywgdXVpZCkpICE9PSBiZWZvcmVcbiAgICAgICAgICAgIHx8IEpTT04ucGFyc2Uob25EaXNrLnRvU3RyaW5nKCd1dGY4JykpLnV1aWQgIT09IHV1aWQgfHwgaGFzaChieXRlcykgIT09IHBsYW4uaGFzaCkge1xuICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKCfmlrDmlofku7blnKjlr7zlhaXml7blj5HnlJ/lj5jljJbvvIzmnKrlhpnlhaXlm77niYfphY3nva7jgIInKTtcbiAgICAgICAgfVxuICAgICAgICBhd2FpdCByZXF1ZXN0KCdzYXZlLWFzc2V0LW1ldGEnLCB1dWlkLCBKU09OLnN0cmluZ2lmeShtZXRhLCBudWxsLCAyKSk7XG4gICAgICAgIGF3YWl0IHJlcXVlc3QoJ3JlaW1wb3J0LWFzc2V0JywgdXVpZCk7XG4gICAgfTtcbiAgICB0cnkge1xuICAgICAgICBsZXQgbWV0YSA9IGF3YWl0IHdhaXRGb3JJbXBvcnQocGxhbi51cmwsIHV1aWQsIGZhbHNlKTtcbiAgICAgICAgaWYgKCFPYmplY3QudmFsdWVzKG1ldGEuc3ViTWV0YXMgPz8ge30pLnNvbWUobSA9PiBtLmltcG9ydGVyID09PSAnc3ByaXRlLWZyYW1lJykpIHtcbiAgICAgICAgICAgIGNvbnN0IGJlZm9yZSA9IEpTT04uc3RyaW5naWZ5KG1ldGEpO1xuICAgICAgICAgICAgbWV0YS51c2VyRGF0YSA9IHsgLi4ubWV0YS51c2VyRGF0YSwgdHlwZTogJ3Nwcml0ZS1mcmFtZScgfTtcbiAgICAgICAgICAgIGF3YWl0IGNvbmZpZ3VyZShtZXRhLCBiZWZvcmUpO1xuICAgICAgICAgICAgbWV0YSA9IGF3YWl0IHdhaXRGb3JJbXBvcnQocGxhbi51cmwsIHV1aWQsIHRydWUpO1xuICAgICAgICB9XG4gICAgICAgIGNvbnN0IGZyYW1lID0gT2JqZWN0LnZhbHVlcyhtZXRhLnN1Yk1ldGFzKS5maW5kKG0gPT4gbS5pbXBvcnRlciA9PT0gJ3Nwcml0ZS1mcmFtZScpITtcbiAgICAgICAgY29uc3QgZWRnZXMgPSBwbGFuLmJvcmRlcnMgPz8gbm9Cb3JkZXJzO1xuICAgICAgICBjb25zdCBkZXNpcmVkID0ge1xuICAgICAgICAgICAgdHJpbVR5cGU6ICdub25lJywgYm9yZGVyTGVmdDogZWRnZXMubGVmdCwgYm9yZGVyUmlnaHQ6IGVkZ2VzLnJpZ2h0LCBib3JkZXJUb3A6IGVkZ2VzLnRvcCxcbiAgICAgICAgICAgIGJvcmRlckJvdHRvbTogZWRnZXMuYm90dG9tLCAuLi4ocGxhbi50aWxlZCA/IHsgcGFja2FibGU6IGZhbHNlIH0gOiB7fSksXG4gICAgICAgIH07XG4gICAgICAgIGlmIChPYmplY3QuZW50cmllcyhkZXNpcmVkKS5zb21lKChba2V5LCB2YWx1ZV0pID0+IGZyYW1lLnVzZXJEYXRhW2tleV0gIT09IHZhbHVlKSkge1xuICAgICAgICAgICAgY29uc3QgYmVmb3JlID0gSlNPTi5zdHJpbmdpZnkobWV0YSk7XG4gICAgICAgICAgICBmcmFtZS51c2VyRGF0YSA9IHsgLi4uZnJhbWUudXNlckRhdGEsIC4uLmRlc2lyZWQgfTtcbiAgICAgICAgICAgIGF3YWl0IGNvbmZpZ3VyZShtZXRhLCBiZWZvcmUpO1xuICAgICAgICAgICAgYXdhaXQgd2FpdEZvckltcG9ydChwbGFuLnVybCwgdXVpZCwgdHJ1ZSk7XG4gICAgICAgIH1cbiAgICAgICAgY29uc3Qgc25hcHNob3QgPSBhd2FpdCBpbnNwZWN0SW1hZ2UoZnJhbWUudXVpZCk7XG4gICAgICAgIGlmIChzbmFwc2hvdC51dWlkICE9PSB1dWlkIHx8IHNuYXBzaG90LnVybCAhPT0gcGxhbi51cmwgfHwgc25hcHNob3QuaGFzaCAhPT0gcGxhbi5oYXNoXG4gICAgICAgICAgICB8fCBzbmFwc2hvdC5kaXJlY3RvcnlVdWlkICE9PSBwbGFuLmRpcmVjdG9yeVV1aWQgfHwgIWNvbXBhdGlibGUoc25hcHNob3QsIHBsYW4pKSB7XG4gICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ+aWsOWbvueJh+WGheWuueOAgeWwuuWvuOaIluWIh+eJh+i+uei3neS4jumihOiniOS4jeespuOAgicpO1xuICAgICAgICB9XG4gICAgICAgIHJldHVybiBzbmFwc2hvdDtcbiAgICB9IGNhdGNoIChlcnJvcikge1xuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ+aWsOWbvuW3suWIm+W7uuS9huagoemqjOWksei0pe+8jOivt+S/neeVmeW5tuajgOafpSAnICsgcGxhbi51cmwgKyAn44CCJyArIFN0cmluZyhlcnJvcikpO1xuICAgIH1cbn1cblxuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIGJhY2t1cEltYWdlKGltYWdlOiBJbWFnZVNuYXBzaG90LCBiYWNrdXBEaXI6IHN0cmluZyk6IFByb21pc2U8dm9pZD4ge1xuICAgIGF3YWl0IGFzc2VydEltYWdlQ3VycmVudChpbWFnZSk7XG4gICAgY29uc3QgW2J5dGVzLCBtZXRhXSA9IGF3YWl0IHJlYWRQYWlyKGFzc2V0UGF0aChpbWFnZS51cmwpKTtcbiAgICBpZiAoaGFzaChieXRlcykgIT09IGltYWdlLmhhc2ggfHwgaGFzaChtZXRhKSAhPT0gaW1hZ2UubWV0YUhhc2gpIHRocm93IG5ldyBFcnJvcign5pen5Zu+54mH5Zyo5aSH5Lu95pe25bey5Y+Y5YyW44CCJyk7XG4gICAgY29uc3QgcGF0aCA9IGJhY2t1cFBhdGgoaW1hZ2UsIGJhY2t1cERpcik7XG4gICAgYXdhaXQgd3JpdGVOZXdGaWxlV2l0aGluKHJvb3QoKSwgcGF0aCwgYnl0ZXMpO1xuICAgIGF3YWl0IHdyaXRlTmV3RmlsZVdpdGhpbihyb290KCksIHBhdGggKyAnLm1ldGEnLCBtZXRhKTtcbiAgICBhd2FpdCB2YWxpZGF0ZUJhY2t1cChpbWFnZSwgYmFja3VwRGlyKTtcbn1cbmV4cG9ydCBhc3luYyBmdW5jdGlvbiB2YWxpZGF0ZUJhY2t1cChpbWFnZTogSW1hZ2VTbmFwc2hvdCwgYmFja3VwRGlyOiBzdHJpbmcpOiBQcm9taXNlPHZvaWQ+IHtcbiAgICBhd2FpdCB2YWxpZGF0ZWRCYWNrdXAoaW1hZ2UsIGJhY2t1cERpcik7XG59XG5cbmV4cG9ydCBhc3luYyBmdW5jdGlvbiBjaGVja1Jlc3RvcmVJbWFnZShpbWFnZTogSW1hZ2VTbmFwc2hvdCwgYmFja3VwRGlyOiBzdHJpbmcsIGRlbGV0ZWQ6IGJvb2xlYW4pOiBQcm9taXNlPCdwcmVzZW50JyB8ICdtaXNzaW5nJz4ge1xuICAgIGF3YWl0IHZhbGlkYXRlQmFja3VwKGltYWdlLCBiYWNrdXBEaXIpO1xuICAgIGNvbnN0IHBhdGggPSBhc3NldFBhdGgoaW1hZ2UudXJsKTtcbiAgICB0cnkge1xuICAgICAgICBhd2FpdCBsc3RhdChwYXRoKTtcbiAgICB9IGNhdGNoIChlcnJvcikge1xuICAgICAgICBpZiAoIW1pc3NpbmcoZXJyb3IpKSB0aHJvdyBlcnJvcjtcbiAgICAgICAgaWYgKGRlbGV0ZWQgIT09IHRydWUgfHwgIWltYWdlRXh0LnRlc3QoaW1hZ2UudXJsKSkgdGhyb3cgbmV3IEVycm9yKCfml6Dlj6/moLjlrp7nmoTmuIXnkIborrDlvZXvvIzmi5Lnu53lhpnlm57lm77niYfjgIInKTtcbiAgICAgICAgY29uc3QgZGlyID0gc3lzdGVtRGlyZWN0b3J5KGltYWdlLnVybC5zbGljZSgwLCBpbWFnZS51cmwubGFzdEluZGV4T2YoJy8nKSkpO1xuICAgICAgICBpZiAoYXdhaXQgZGlyZWN0b3J5SWQoZGlyKSAhPT0gaW1hZ2UuZGlyZWN0b3J5VXVpZCkgdGhyb3cgbmV3IEVycm9yKCfljp/lm77niYfnm67lvZXlt7Lnu4/lj5jljJbjgIInKTtcbiAgICAgICAgaWYgKGF3YWl0IHJlYWRTb3VyY2VSZWNvcmQoaW1hZ2UudXVpZCkgIT09IGltYWdlLnNvdXJjZVJlY29yZEhhc2gpIHRocm93IG5ldyBFcnJvcign5pen5Zu+54mH5p2l5rqQ6K6w5b2V5bey5Y+Y5YyW44CCJyk7XG4gICAgICAgIGF3YWl0IGFzc2VydFZhY2FudChpbWFnZS51cmwpO1xuICAgICAgICBmb3IgKGNvbnN0IGtleSBvZiBpbWFnZS5mYW1pbHkpIHtcbiAgICAgICAgICAgIGlmIChhd2FpdCBpbmZvKGtleSkpIHRocm93IG5ldyBFcnJvcign5Y6f5Zu+54mHIFVVSUQg5bey6KKr5Y2g55So44CCJyk7XG4gICAgICAgIH1cbiAgICAgICAgcmV0dXJuICdtaXNzaW5nJztcbiAgICB9XG4gICAgYXdhaXQgYXNzZXJ0SW1hZ2VDdXJyZW50KGltYWdlKTtcbiAgICByZXR1cm4gJ3ByZXNlbnQnO1xufVxuXG5leHBvcnQgYXN5bmMgZnVuY3Rpb24gcmVzdG9yZUltYWdlKGltYWdlOiBJbWFnZVNuYXBzaG90LCBiYWNrdXBEaXI6IHN0cmluZywgZGVsZXRlZDogYm9vbGVhbik6IFByb21pc2U8dm9pZD4ge1xuICAgIGlmIChhd2FpdCBjaGVja1Jlc3RvcmVJbWFnZShpbWFnZSwgYmFja3VwRGlyLCBkZWxldGVkKSA9PT0gJ3ByZXNlbnQnKSByZXR1cm47XG4gICAgY29uc3QgW2J5dGVzLCBtZXRhXSA9IGF3YWl0IHZhbGlkYXRlZEJhY2t1cChpbWFnZSwgYmFja3VwRGlyKTtcbiAgICBjb25zdCBwYXRoID0gYXNzZXRQYXRoKGltYWdlLnVybCk7XG4gICAgLy8gV3JpdGUgdGhlIG9yaWdpbmFsIE1ldGEgZmlyc3Qgc28gQXNzZXREQiBjYW5ub3QgYXNzaWduIGEgcmFuZG9tIFVVSUQuXG4gICAgLy8gQWxsIHdyaXRlcyBhcmUgZXhjbHVzaXZlLCBldmVuIHdoZW4gdGhlIHByZXZpb3VzIHByZWZsaWdodCBqdXN0IHBhc3NlZC5cbiAgICBhd2FpdCBhc3NlcnRWYWNhbnQoaW1hZ2UudXJsKTtcbiAgICBhd2FpdCB3cml0ZU5ld0ZpbGVXaXRoaW4ocm9vdCgpLCBwYXRoICsgJy5tZXRhJywgbWV0YSk7XG4gICAgYXdhaXQgd3JpdGVOZXdGaWxlV2l0aGluKHJvb3QoKSwgcGF0aCwgYnl0ZXMpO1xuICAgIGF3YWl0IHJlcXVlc3QoJ3JlZnJlc2gtYXNzZXQnLCBpbWFnZS51cmwuc2xpY2UoMCwgaW1hZ2UudXJsLmxhc3RJbmRleE9mKCcvJykpKTtcbiAgICBhd2FpdCB3YWl0Rm9ySW1wb3J0KGltYWdlLnVybCwgaW1hZ2UudXVpZCwgdHJ1ZSk7XG4gICAgYXdhaXQgYXNzZXJ0SW1hZ2VDdXJyZW50KGltYWdlKTtcbn1cbiJdfQ==