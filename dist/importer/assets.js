"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AssetWriter = exports.RASTER_IMAGE_EXTENSIONS = void 0;
exports.hasSlicedBorders = hasSlicedBorders;
exports.sanitizeAssetName = sanitizeAssetName;
exports.imageResourceName = imageResourceName;
exports.detectImageExtension = detectImageExtension;
exports.resolveAssetUuid = resolveAssetUuid;
const crypto_1 = require("crypto");
const promises_1 = require("fs/promises");
const path_1 = require("path");
const diagnostics_1 = require("../diagnostics");
const uuid_1 = require("../roundtrip/uuid");
const figma_data_1 = require("./figma-data");
const raster_format_1 = require("./raster-format");
exports.RASTER_IMAGE_EXTENSIONS = [
    'png',
    'jpg',
    'webp',
    'gif',
    'bmp',
];
const assetLocks = new Map();
const assetIndexVersions = new Map();
const hash = (input) => (0, crypto_1.createHash)('sha256').update(input).digest('hex');
const normalized = (input) => input.normalize('NFKC').toLocaleLowerCase('en-US');
async function locked(key, task) {
    var _a;
    const previous = (_a = assetLocks.get(key)) !== null && _a !== void 0 ? _a : Promise.resolve();
    const pending = previous.catch(() => undefined).then(task);
    assetLocks.set(key, pending);
    try {
        return await pending;
    }
    finally {
        if (assetLocks.get(key) === pending)
            assetLocks.delete(key);
    }
}
function configKey(borders, tiled = false) {
    return JSON.stringify(tiled ? ['tiled'] : ['sprite', ...['left', 'right', 'top', 'bottom']
            .map((side) => { var _a; return Math.max(0, Math.round((_a = borders === null || borders === void 0 ? void 0 : borders[side]) !== null && _a !== void 0 ? _a : 0)); })]);
}
function storedConfig(meta, tiled = false) {
    var _a, _b;
    const data = (_b = Object.values((_a = meta === null || meta === void 0 ? void 0 : meta.subMetas) !== null && _a !== void 0 ? _a : {}).find((item) => item.importer === 'sprite-frame')) === null || _b === void 0 ? void 0 : _b.userData;
    return configKey(data ? { left: Number(data.borderLeft) || 0, right: Number(data.borderRight) || 0,
        top: Number(data.borderTop) || 0, bottom: Number(data.borderBottom) || 0 } : undefined, tiled);
}
function validConfiguration(meta, tiled) {
    var _a, _b;
    const data = (_b = Object.values((_a = meta === null || meta === void 0 ? void 0 : meta.subMetas) !== null && _a !== void 0 ? _a : {}).find((item) => item.importer === 'sprite-frame')) === null || _b === void 0 ? void 0 : _b.userData;
    if (!data)
        return false;
    if (tiled)
        return data.trimType === 'none' && data.packable === false && !hasSlicedBorders(meta);
    return !hasSlicedBorders(meta) || data.trimType === 'none';
}
function parseIdentity(raw) {
    const validHash = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
    const validConfig = (value) => typeof value === 'string'
        && (value === '["tiled"]' || /^\["sprite"(?:,\d+){4}\]$/.test(value));
    const data = raw;
    if ((data === null || data === void 0 ? void 0 : data.version) !== 1 || !validHash(data.contentHash) || !validConfig(data.config)
        || (data.inputHash !== undefined && !validHash(data.inputHash))
        || !data.sources || typeof data.sources !== 'object' || Array.isArray(data.sources)
        || !Object.keys(data.sources).length || !Object.entries(data.sources).every(([key, value]) => validHash(key) && Number.isSafeInteger(value) && value > 0))
        return undefined;
    const { version, contentHash, inputHash, config, sources, pending } = data;
    // Carry only fields from our schema when migrating a legacy record.
    const result = { version, contentHash, inputHash, config, sources };
    if (pending !== undefined) {
        if (!pending || !validHash(pending.sourceKey) || !sources[pending.sourceKey] || Object.keys(sources).length !== 1
            || !validHash(pending.inputHash) || !validHash(pending.contentHash) || !validConfig(pending.config))
            return undefined;
        result.pending = { sourceKey: pending.sourceKey, inputHash: pending.inputHash,
            contentHash: pending.contentHash, config: pending.config };
    }
    return result;
}
function hasSlicedBorders(meta) {
    var _a;
    const spriteMeta = Object.values((_a = meta === null || meta === void 0 ? void 0 : meta.subMetas) !== null && _a !== void 0 ? _a : {})
        .find((item) => item.importer === 'sprite-frame');
    return ['borderLeft', 'borderRight', 'borderTop', 'borderBottom']
        .some((key) => {
        var _a;
        const value = (_a = spriteMeta === null || spriteMeta === void 0 ? void 0 : spriteMeta.userData) === null || _a === void 0 ? void 0 : _a[key];
        return typeof value === 'number' && Number.isFinite(value) && value > 0;
    });
}
function normalizeFolder(input) {
    const value = input.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!value || value === '.' || value.split('/').some((part) => !part || part === '..')) {
        throw new Error('资源目录无效。');
    }
    if (value.startsWith('assets/')) {
        return value.slice('assets/'.length);
    }
    if (value.startsWith('db://')) {
        throw new Error('资源目录请填写 assets 下的相对路径。');
    }
    return value;
}
function sanitizeAssetName(input) {
    let value = input
        .normalize('NFKC')
        .replace(/[<>:"/\\|?*#%\u0000-\u001f]/g, '_')
        .replace(/\s+/g, ' ')
        .replace(/^[. ]+|[. ]+$/g, '')
        .slice(0, 72);
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value)) {
        value = `_${value}`;
    }
    return value || 'figma_node';
}
/** Figma names variants "Property 1=Icon, State=On". Preserve literal '=' in ordinary names. */
function variantImageName(name, inComponentSet) {
    const normalized = name.normalize('NFKC').trim();
    if (!inComponentSet && !/^(?:property|属性)\s*\d+\s*=/i.test(normalized))
        return name;
    if (!normalized.includes('='))
        return name;
    const fields = normalized.split(/,(?=[^,=]+=)/);
    const values = fields.map((field) => field.slice(field.indexOf('=') + 1).trim());
    return values.every(Boolean) ? values.join('_') : '';
}
/** Resolve the filename only. Import decisions and Cocos nodes keep their own names. */
function imageResourceName(node, components) {
    var _a;
    if (node.type !== 'INSTANCE' && node.type !== 'COMPONENT')
        return node.name;
    const id = node.type === 'INSTANCE' ? node.componentId : node.id;
    const metadata = id && components && Object.prototype.hasOwnProperty.call(components, id)
        ? components[id] : undefined;
    if (node.type === 'INSTANCE' && ((_a = metadata === null || metadata === void 0 ? void 0 : metadata.name) === null || _a === void 0 ? void 0 : _a.trim())) {
        const name = variantImageName(metadata.name.trim(), Boolean(metadata.componentSetId));
        // Sanitize component paths before local lookup so "Icons/Shop" matches Icons_Shop.
        if (name)
            return sanitizeAssetName(name);
    }
    const ownName = variantImageName(node.name, node.type === 'COMPONENT' && Boolean(metadata === null || metadata === void 0 ? void 0 : metadata.componentSetId));
    return ownName && ownName !== node.name ? sanitizeAssetName(ownName) : node.name;
}
function detectImageExtension(contents) {
    if (contents.length >= 8
        && contents.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
        return 'png';
    }
    if (contents.length >= 3
        && contents[0] === 0xff
        && contents[1] === 0xd8
        && contents[2] === 0xff) {
        return 'jpg';
    }
    if (contents.length >= 12
        && contents.subarray(0, 4).toString('ascii') === 'RIFF'
        && contents.subarray(8, 12).toString('ascii') === 'WEBP') {
        return 'webp';
    }
    const header = contents.subarray(0, 6).toString('ascii');
    if (header === 'GIF87a' || header === 'GIF89a') {
        return 'gif';
    }
    if (contents.length >= 2 && contents[0] === 0x42 && contents[1] === 0x4d) {
        return 'bmp';
    }
    throw new Error('Figma 原始平铺图片格式无法识别；当前支持 PNG、JPEG、WebP、GIF 和 BMP。');
}
function assetBaseName(name) {
    return sanitizeAssetName(name).replace(/\.(png|jpe?g|webp|gif|bmp|svg)$/i, '');
}
function findSpriteFrame(info) {
    var _a;
    const queue = [info];
    while (queue.length) {
        const item = queue.shift();
        if (item.importer === 'sprite-frame' || item.type === 'cc.SpriteFrame') {
            return item;
        }
        queue.push(...Object.values((_a = item.subAssets) !== null && _a !== void 0 ? _a : {}));
    }
    return null;
}
function assetRequest(channel, method, ...args) {
    // Log only the target, never image contents or serialized metadata.
    return (0, diagnostics_1.diagnosticTask)(`Cocos 资源 ${method}`, { target: args[0] }, () => Editor.Message.request(channel, method, ...args));
}
async function queryAsset(value) {
    return await assetRequest('asset-db', 'query-asset-info', value, ['subAssets']);
}
async function waitForAsset(url, requireSpriteFrame = true, knownUuid) {
    var _a;
    const started = Date.now();
    let lastInfo = null;
    while (Date.now() - started < 30000) {
        let info = await queryAsset(url);
        if (!info && knownUuid)
            info = await queryAsset(knownUuid);
        lastInfo = info;
        if (info === null || info === void 0 ? void 0 : info.invalid) {
            throw new Error(`Cocos 资源导入失败：${url}`);
        }
        if (info === null || info === void 0 ? void 0 : info.imported) {
            if (!requireSpriteFrame || findSpriteFrame(info))
                return info;
            const meta = await assetRequest('asset-db', 'query-asset-meta', info.uuid);
            const frame = Object.values((_a = meta === null || meta === void 0 ? void 0 : meta.subMetas) !== null && _a !== void 0 ? _a : {}).find((item) => item.importer === 'sprite-frame');
            if (frame === null || frame === void 0 ? void 0 : frame.uuid)
                return { ...info, subAssets: { ...info.subAssets,
                        persistedFrame: { ...info, uuid: frame.uuid, importer: 'sprite-frame', type: 'cc.SpriteFrame' } } };
        }
        await new Promise((resolve) => setTimeout(resolve, 120));
    }
    if ((lastInfo === null || lastInfo === void 0 ? void 0 : lastInfo.imported) && requireSpriteFrame) {
        throw new Error(`Cocos 已导入图片但未能生成 SpriteFrame：${url}`);
    }
    throw new Error(`等待 Cocos 图片资源导入超时：${url}`);
}
async function ensureSpriteFrame(url, info) {
    var _a, _b;
    if (findSpriteFrame(info)) {
        return info;
    }
    const meta = await assetRequest('asset-db', 'query-asset-meta', info.uuid);
    if (!meta) {
        throw new Error(`无法读取 Cocos 图片资源 Meta：${url}`);
    }
    const persistedFrame = Object.values((_a = meta.subMetas) !== null && _a !== void 0 ? _a : {}).find((item) => item.importer === 'sprite-frame');
    if (persistedFrame === null || persistedFrame === void 0 ? void 0 : persistedFrame.uuid)
        return { ...info, subAssets: { ...info.subAssets,
                persistedFrame: { ...info, uuid: persistedFrame.uuid, importer: 'sprite-frame', type: 'cc.SpriteFrame' } } };
    meta.userData = (_b = meta.userData) !== null && _b !== void 0 ? _b : {};
    if (meta.userData.type !== 'sprite-frame') {
        meta.userData.type = 'sprite-frame';
        await assetRequest('asset-db', 'save-asset-meta', info.uuid, JSON.stringify(meta, null, 2));
    }
    await assetRequest('asset-db', 'reimport-asset', info.uuid);
    return waitForAsset(url, true, info.uuid);
}
async function ensureFolder(url) {
    const existing = await queryAsset(url);
    if (existing) {
        return;
    }
    await assetRequest('asset-db', 'create-asset', url, null);
}
class AssetWriter {
    constructor(folder, beforeWrite) {
        this.beforeWrite = beforeWrite;
        this.events = [];
        this.writeTargets = new Map();
        this.indexVersion = -1;
        this.indexed = new Map();
        this.folder = normalizeFolder(folder);
    }
    get projectRoot() {
        var _a;
        return typeof Editor !== 'undefined' && ((_a = Editor.Project) === null || _a === void 0 ? void 0 : _a.path) ? (0, path_1.resolve)(Editor.Project.path) : undefined;
    }
    get identityRoot() {
        const root = this.projectRoot;
        if (!root)
            throw new Error('无法确定图片来源记录的项目目录。');
        return root;
    }
    pathFor(url) {
        const root = this.projectRoot;
        if (!root)
            return undefined;
        if (!url.startsWith('db://assets/') || /[\u0000?#]/.test(url))
            throw new Error(`资源地址无效：${url}`);
        const path = (0, path_1.resolve)(root, url.slice('db://'.length));
        const suffix = (0, path_1.relative)((0, path_1.join)(root, 'assets'), path);
        if (!suffix || suffix.startsWith('..') || (0, path_1.isAbsolute)(suffix))
            throw new Error(`资源地址超出项目 assets：${url}`);
        return path;
    }
    async diskMeta(url) {
        const path = this.pathFor(url);
        if (!path)
            return null;
        try {
            return JSON.parse(await (0, promises_1.readFile)(`${path}.meta`, 'utf8'));
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return null;
            throw new Error(`无法读取已有资源 Meta，不会覆盖：${url}；${String(error)}`);
        }
    }
    async contentsAt(url) {
        const path = this.pathFor(url);
        if (!path)
            return null;
        try {
            return await (0, promises_1.readFile)(path);
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return null;
            throw error;
        }
    }
    async readIdentity(meta, knownIds) {
        var _a;
        if (!(meta === null || meta === void 0 ? void 0 : meta.uuid))
            return {};
        if (!knownIds || knownIds.has((0, uuid_1.normalizeCocosUuid)(meta.uuid))) {
            const raw = await (0, figma_data_1.readFigmaData)(this.identityRoot, 'images', meta.uuid);
            if (raw !== undefined) {
                const identity = parseIdentity(raw);
                if (!identity)
                    throw new Error(`图片来源记录已损坏，已停止更新：${meta.uuid}`);
                return { identity };
            }
        }
        return { identity: parseIdentity((_a = meta.userData) === null || _a === void 0 ? void 0 : _a.figmaImporter), legacy: true };
    }
    mappedUrls(key) {
        return [...this.indexed.entries()]
            .filter(([, identity]) => identity === null || identity === void 0 ? void 0 : identity.sources[key])
            .sort(([a, left], [b, right]) => right.sources[key] - left.sources[key] || a.localeCompare(b))
            .map(([url]) => url);
    }
    async indexAssets() {
        var _a;
        const root = this.identityRoot;
        const currentVersion = (_a = assetIndexVersions.get(root)) !== null && _a !== void 0 ? _a : 0;
        if (this.indexPromise && this.indexVersion === currentVersion)
            return this.indexPromise;
        this.indexVersion = currentVersion;
        this.indexed.clear();
        const scan = async (folder, knownIds) => {
            const entries = await (0, promises_1.readdir)(folder, { withFileTypes: true });
            entries.sort((a, b) => a.name.localeCompare(b.name));
            for (const entry of entries) {
                const path = (0, path_1.join)(folder, entry.name);
                // Hidden directories/assets participate exactly like visible ones.
                // Do not follow directory symlinks outside the project.
                if (entry.isDirectory())
                    await scan(path, knownIds);
                else if (entry.isFile() && /\.(png|jpe?g|webp|gif|bmp|svg)\.meta$/i.test(entry.name)) {
                    const url = `db://${(0, path_1.relative)(root, path.slice(0, -5)).replace(/\\/g, '/')}`;
                    const meta = await this.diskMeta(url);
                    if (meta)
                        this.indexed.set(url, (await this.readIdentity(meta, knownIds)).identity);
                }
            }
        };
        // List once to avoid an extra disk lookup per unrelated project image.
        this.indexPromise = (0, figma_data_1.listFigmaDataIds)(root, 'images')
            .then((knownIds) => scan((0, path_1.join)(root, 'assets'), knownIds))
            .catch((error) => {
            this.indexPromise = undefined;
            this.indexed.clear();
            throw error;
        });
        return this.indexPromise;
    }
    async availableInfo(url) {
        let info = await queryAsset(url);
        if (!info) {
            const meta = await this.diskMeta(url);
            if (meta === null || meta === void 0 ? void 0 : meta.uuid)
                info = await queryAsset(meta.uuid);
            if (!info && (meta || await this.contentsAt(url))) {
                throw new Error(`已有资源尚未被 Cocos 资源数据库识别，请等待导入完成后重试，不会另建副本：${url}`);
            }
        }
        if (info === null || info === void 0 ? void 0 : info.invalid)
            throw new Error(`Cocos 资源无效，不会覆盖其 Meta：${url}`);
        if (info && !info.imported)
            info = await waitForAsset(info.url || url, false, info.uuid);
        return info;
    }
    async existingForSource(sourceKey, options) {
        var _a;
        return locked((_a = this.projectRoot) !== null && _a !== void 0 ? _a : this.folder, async () => {
            await this.indexAssets();
            const key = hash(sourceKey);
            for (const url of this.mappedUrls(key)) {
                const meta = await this.diskMeta(url);
                if (!meta)
                    continue;
                const { identity, legacy } = await this.readIdentity(meta);
                const contents = await this.contentsAt(url);
                if (!(identity === null || identity === void 0 ? void 0 : identity.sources[key]) || identity.pending || !contents || hash(contents) !== identity.contentHash)
                    continue;
                const tiled = identity.config === configKey(undefined, true);
                if ((options === null || options === void 0 ? void 0 : options.tiled) !== undefined && options.tiled !== tiled)
                    continue;
                if ((options === null || options === void 0 ? void 0 : options.sliced) !== undefined && options.sliced !== hasSlicedBorders(meta))
                    continue;
                if ((options === null || options === void 0 ? void 0 : options.borders) && identity.config !== configKey(options.borders, options.tiled))
                    continue;
                if (identity.config !== storedConfig(meta, tiled) || !validConfiguration(meta, tiled))
                    continue;
                const asset = await this.existing(url, tiled);
                if (asset) {
                    if (legacy)
                        await this.saveIdentity(url, meta.uuid, identity);
                    this.events.push({ sourceKey: key, url: asset.url, action: 'reused', reason: '源标识、内容、SpriteFrame UUID 与切片配置均已验证' });
                    return asset;
                }
            }
            return null;
        });
    }
    async resolve(url, contents, options) {
        var _a;
        return locked((_a = this.projectRoot) !== null && _a !== void 0 ? _a : this.folder, async () => {
            var _a, _b;
            if (!options.sourceKey.trim())
                throw new Error('资源源标识不能为空。');
            await this.indexAssets();
            const sourceKey = hash(options.sourceKey);
            const bytes = typeof contents === 'string' ? Buffer.from(contents, 'utf8') : contents;
            const inputHash = hash(bytes);
            let jpegHash;
            const config = configKey(options.borders, options.tiled);
            const named = [...this.indexed.keys()].filter((candidate) => normalized((0, path_1.basename)(candidate, (0, path_1.extname)(candidate)))
                === normalized((0, path_1.basename)(url, (0, path_1.extname)(url))));
            const candidates = [...new Set([...this.mappedUrls(sourceKey), url,
                    ...(/\.png$/i.test(url) ? [url.replace(/\.png$/i, '.jpg'), url.replace(/\.png$/i, '.jpeg')] : []), ...named])];
            let ownUpdate;
            for (const candidate of candidates) {
                const info = await this.availableInfo(candidate);
                if (!info)
                    continue;
                const meta = await assetRequest('asset-db', 'query-asset-meta', info.uuid);
                const { identity } = await this.readIdentity(meta);
                const stored = await this.contentsAt(candidate);
                const pendingOwned = ((_a = identity === null || identity === void 0 ? void 0 : identity.pending) === null || _a === void 0 ? void 0 : _a.sourceKey) === sourceKey
                    && Object.keys(identity.sources).length === 1;
                const verified = stored && (!identity || hash(stored) === identity.contentHash
                    || (pendingOwned && hash(stored) === identity.pending.contentHash));
                if (verified && /\.jpe?g$/i.test(candidate) && (0, raster_format_1.isPng)(bytes) && !(identity === null || identity === void 0 ? void 0 : identity.inputHash) && !jpegHash) {
                    const prepared = (0, raster_format_1.prepareNewRaster)(bytes);
                    if (prepared.extension === 'jpg')
                        jpegHash = hash(prepared.contents);
                }
                const sameContents = verified && (hash(stored) === inputHash || (identity === null || identity === void 0 ? void 0 : identity.inputHash) === inputHash
                    || (jpegHash && hash(stored) === jpegHash));
                const sameConfig = config === storedConfig(meta, options.tiled)
                    && (!identity || identity.config === config)
                    && validConfiguration(meta, Boolean(options.tiled))
                    && (!options.tiled || (identity === null || identity === void 0 ? void 0 : identity.config) === config);
                if (sameContents && sameConfig) {
                    const asset = await this.existing(candidate, options.tiled);
                    if (asset) {
                        await this.bindIdentity(candidate, info, meta, sourceKey, inputHash, config, hash(stored));
                        this.events.push({ sourceKey, url: candidate, action: 'reused', reason: (identity === null || identity === void 0 ? void 0 : identity.sources[sourceKey])
                                ? '源映射命中，内容与切片配置一致' : '同名资源内容与切片配置一致，已绑定源标识' });
                        return asset;
                    }
                }
                if ((identity === null || identity === void 0 ? void 0 : identity.sources[sourceKey]) && Object.keys(identity.sources).length === 1 && verified
                    && (!/\.jpe?g$/i.test(candidate) || !(0, raster_format_1.isPng)(bytes) || (0, raster_format_1.prepareNewRaster)(bytes).extension === 'jpg')) {
                    ownUpdate !== null && ownUpdate !== void 0 ? ownUpdate : (ownUpdate = candidate);
                }
            }
            // Only an exclusively owned source may update pixels/metadata in place.
            // A shared or legacy asset always keeps its valid references and bytes.
            let target = ownUpdate !== null && ownUpdate !== void 0 ? ownUpdate : url;
            let existed = Boolean(await this.availableInfo(target));
            let isolated = false;
            if (!ownUpdate && !existed && /\.png$/i.test(target) && (0, raster_format_1.prepareNewRaster)(bytes).extension === 'jpg') {
                target = target.replace(/\.png$/i, '.jpg');
                existed = Boolean(await this.availableInfo(target));
            }
            if (!ownUpdate && existed) {
                isolated = true;
                const extension = (0, path_1.extname)(target);
                target = `${target.slice(0, -extension.length)}__${hash(`${inputHash}:${config}`).slice(0, 12)}${extension}`;
                existed = Boolean(await this.availableInfo(target));
                if (existed) {
                    const stored = await this.contentsAt(target);
                    const info = await this.availableInfo(target);
                    const meta = info ? await assetRequest('asset-db', 'query-asset-meta', info.uuid) : null;
                    const { identity } = await this.readIdentity(meta);
                    if (!stored || (hash(stored) !== inputHash && (identity === null || identity === void 0 ? void 0 : identity.inputHash) !== inputHash)
                        || storedConfig(meta, options.tiled) !== config || !validConfiguration(meta, Boolean(options.tiled))) {
                        throw new Error(`资源变体地址被不同内容或切片配置占用，不会覆盖：${target}`);
                    }
                    const asset = await this.existing(target, options.tiled);
                    if (asset && info) {
                        await this.bindIdentity(target, info, meta, sourceKey, inputHash, config, hash(stored));
                        this.events.push({ sourceKey, url: target, action: 'reused', reason: '重试命中已创建的稳定变体，保留原 UUID' });
                        return asset;
                    }
                }
            }
            if (ownUpdate)
                await this.beginUpdate(ownUpdate, bytes, sourceKey, inputHash, config);
            const writeBorders = ownUpdate && !options.tiled && !options.borders
                ? { left: 0, right: 0, top: 0, bottom: 0 } : options.borders;
            // resolve already selected a verified destination. A legacy write's
            // PNG→JPG alias must not redirect a different source/alpha variant.
            this.writeTargets.delete(target);
            const asset = await this.write(target, bytes, writeBorders, options.tiled);
            const info = await this.availableInfo(asset.url);
            if (!info)
                throw new Error(`无法确认资源 UUID：${asset.url}`);
            const meta = await assetRequest('asset-db', 'query-asset-meta', info.uuid);
            const stored = await this.contentsAt(asset.url);
            // A failed inset save still produced this source's image. Bind the
            // actual stored configuration so the sliced writer can restore its
            // full PNG in place, rather than leaving an unowned compact copy.
            // A later sliced lookup must still reject the unverified borders.
            const boundConfig = asset.sliceFallback ? storedConfig(meta, Boolean(options.tiled)) : config;
            await this.bindIdentity(asset.url, info, meta, sourceKey, inputHash, boundConfig, hash(stored !== null && stored !== void 0 ? stored : bytes));
            this.events.push({ sourceKey, url: asset.url, action: asset.sliceFallback ? 'fallback' : existed ? 'updated' : 'created',
                reason: (_b = asset.sliceFallback) !== null && _b !== void 0 ? _b : (ownUpdate ? '同源资源独占，原位更新并保留 UUID 与 Meta'
                    : isolated ? '同名内容或切片配置冲突，创建稳定变体并保留已有资源' : '未找到内容及切片配置相符的已有资源') });
            return asset;
        });
    }
    async beginUpdate(url, bytes, sourceKey, inputHash, config) {
        var _a;
        const info = await this.availableInfo(url);
        const meta = info ? await assetRequest('asset-db', 'query-asset-meta', info.uuid) : null;
        const { identity } = await this.readIdentity(meta);
        if (!info || !meta || meta.uuid !== info.uuid || !(identity === null || identity === void 0 ? void 0 : identity.sources[sourceKey]) || Object.keys(identity.sources).length !== 1) {
            throw new Error(`资源源映射已发生变化，无法安全原位更新：${url}`);
        }
        const stored = await this.contentsAt(url);
        if (!stored || (hash(stored) !== identity.contentHash && hash(stored) !== ((_a = identity.pending) === null || _a === void 0 ? void 0 : _a.contentHash))) {
            throw new Error(`资源内容已在导入期间变化，无法安全原位更新：${url}`);
        }
        const prepared = /\.jpe?g$/i.test(url) && (0, raster_format_1.isPng)(bytes) ? (0, raster_format_1.prepareNewRaster)(bytes).contents : bytes;
        const pending = { sourceKey, inputHash, contentHash: hash(prepared), config };
        await this.saveIdentity(url, info.uuid, { ...identity, pending });
    }
    async bindIdentity(url, info, meta, sourceKey, inputHash, config, contentHash) {
        var _a;
        if (!meta)
            throw new Error(`无法持久化资源源标识：${url}`);
        if (meta.uuid !== info.uuid)
            throw new Error(`资源 UUID 与 Meta 不一致，不会写入源映射：${url}`);
        const { identity: previous, legacy } = await this.readIdentity(meta);
        if ((previous === null || previous === void 0 ? void 0 : previous.sources[sourceKey]) && !previous.pending && previous.inputHash === inputHash && previous.config === config
            && previous.contentHash === contentHash) {
            if (legacy)
                await this.saveIdentity(url, info.uuid, previous);
            else
                this.indexed.set(url, previous);
            return;
        }
        const latestRevision = Math.max(0, ...[...this.indexed.values()]
            .map((item) => { var _a; return (_a = item === null || item === void 0 ? void 0 : item.sources[sourceKey]) !== null && _a !== void 0 ? _a : 0; }));
        await this.saveIdentity(url, info.uuid, { version: 1, contentHash, inputHash, config,
            sources: { ...((_a = previous === null || previous === void 0 ? void 0 : previous.sources) !== null && _a !== void 0 ? _a : {}), [sourceKey]: Math.max(Date.now(), latestRevision + 1) } });
    }
    async saveIdentity(url, uuid, identity) {
        var _a;
        const root = this.identityRoot;
        await (0, figma_data_1.writeFigmaData)(root, 'images', uuid, identity);
        // Publish completed writes only. Pending records block reuse until recovery.
        this.indexed.set(url, identity);
        const version = ((_a = assetIndexVersions.get(root)) !== null && _a !== void 0 ? _a : 0) + 1;
        assetIndexVersions.set(root, version);
        this.indexVersion = version;
    }
    async initialize() {
        let current = 'db://assets';
        for (const part of this.folder.split('/')) {
            current += `/${part}`;
            await ensureFolder(current);
        }
    }
    buildUrl(name, _id, extension, _scale) {
        const fileName = assetBaseName(name);
        return `db://assets/${this.folder}/${fileName}.${extension}`;
    }
    buildTiledUrl(name, sourceKey, extension) {
        const sourceHash = (0, crypto_1.createHash)('sha256').update(sourceKey).digest('hex').slice(0, 10);
        return `db://assets/${this.folder}/${assetBaseName(name)}__tile_${sourceHash}.${extension}`;
    }
    async existing(url, tiled = false) {
        var _a;
        let info = await this.availableInfo(url);
        if (!(info === null || info === void 0 ? void 0 : info.imported) || info.invalid) {
            return null;
        }
        let meta = await assetRequest('asset-db', 'query-asset-meta', info.uuid);
        // AssetDB can omit subAssets while indexing. A persisted SpriteFrame
        // remains an existing asset; do not infer absence from UI visibility.
        let spriteFrame = findSpriteFrame(info);
        const frameMeta = Object.values((_a = meta === null || meta === void 0 ? void 0 : meta.subMetas) !== null && _a !== void 0 ? _a : {}).find((item) => item.importer === 'sprite-frame');
        if (spriteFrame && (frameMeta === null || frameMeta === void 0 ? void 0 : frameMeta.uuid) && frameMeta.uuid !== spriteFrame.uuid) {
            throw new Error(`SpriteFrame UUID 与 Meta 不一致，请等待 Cocos 重导入完成：${url}`);
        }
        if (!spriteFrame) {
            if (frameMeta === null || frameMeta === void 0 ? void 0 : frameMeta.uuid)
                spriteFrame = { ...info, uuid: frameMeta.uuid, importer: 'sprite-frame', type: 'cc.SpriteFrame' };
        }
        if (!spriteFrame)
            return null;
        if (tiled && meta && await this.applySpriteMeta(info, meta, undefined, true)) {
            info = await waitForAsset(url, true, info.uuid);
            spriteFrame = findSpriteFrame(info);
            meta = await assetRequest('asset-db', 'query-asset-meta', info.uuid);
        }
        if (!spriteFrame) {
            return null;
        }
        return {
            uuid: spriteFrame.uuid,
            url,
            sliced: hasSlicedBorders(meta),
            tiled: tiled || undefined,
        };
    }
    async existingRaster(url, tiled = false, nodeName = url) {
        var _a;
        if (!/\.(png|jpe?g)$/i.test(url))
            return this.existing(url, tiled);
        const named = (_a = nodeName.match(/\.(png|jpe?g)$/i)) === null || _a === void 0 ? void 0 : _a[1].toLowerCase();
        const extensions = Array.from(new Set([...(named ? [named] : []), 'png', 'jpg', 'jpeg']));
        for (const extension of extensions) {
            const candidate = url.replace(/\.(png|jpe?g)$/i, `.${extension}`);
            const asset = tiled ? await this.existing(candidate, true) : await this.existing(candidate);
            if (asset)
                return asset;
        }
        return null;
    }
    async write(url, contents, borders, tiled = false) {
        var _a, _b, _c;
        const requestedUrl = url;
        url = (_a = this.writeTargets.get(url)) !== null && _a !== void 0 ? _a : url;
        let existing = await this.availableInfo(url);
        let data = typeof contents === 'string' ? Buffer.from(contents, 'utf8') : contents;
        if (!existing && /\.png$/i.test(url)) {
            const prepared = (0, raster_format_1.prepareNewRaster)(data);
            if (prepared.extension === 'jpg') {
                const jpegUrl = url.replace(/\.png$/i, '.jpg');
                // Repeated imports normally reuse this file before reaching write.
                // A forced refresh must update it in place, preserving its UUID.
                existing = await this.availableInfo(jpegUrl);
                url = jpegUrl;
                data = prepared.contents;
            }
        }
        else if (/\.jpe?g$/i.test(url) && (0, raster_format_1.isPng)(data)) {
            const prepared = (0, raster_format_1.prepareNewRaster)(data);
            if (prepared.extension !== 'jpg')
                throw new Error(`不能将透明 PNG 或转换失败的图片写入 JPG：${url}`);
            data = prepared.contents;
        }
        this.writeTargets.set(requestedUrl, url);
        await ((_b = this.beforeWrite) === null || _b === void 0 ? void 0 : _b.call(this, url, Boolean(existing)));
        if (existing) {
            await assetRequest('asset-db', 'save-asset', url, data);
        }
        else {
            await assetRequest('asset-db', 'create-asset', url, data, { overwrite: false });
        }
        let info = await waitForAsset(url, false, existing === null || existing === void 0 ? void 0 : existing.uuid);
        info = await ensureSpriteFrame(url, info);
        const requestedSliced = !tiled
            && Boolean(borders && Object.values(borders).some((value) => value > 0));
        let meta = null;
        let sliceFallback;
        try {
            meta = await assetRequest('asset-db', 'query-asset-meta', info.uuid);
            if (meta && await this.applySpriteMeta(info, meta, borders, tiled)) {
                info = await waitForAsset(url, true, info.uuid);
                meta = await assetRequest('asset-db', 'query-asset-meta', info.uuid);
            }
        }
        catch (error) {
            if (!requestedSliced) {
                throw error;
            }
            // The PNG and its SpriteFrame already exist. A border metadata
            // failure must not discard the entire Prefab import; fail closed
            // to a normal SIMPLE Sprite and expose the reason to the panel.
            meta = null;
            sliceFallback = error instanceof Error ? error.message : String(error);
        }
        // Existing SpriteFrames can already carry valid borders even when this
        // write does not request new ones. Preserve that sliced classification.
        const stored = (meta === null || meta === void 0 ? void 0 : meta.subMetas) && ((_c = Object.values(meta.subMetas)
            .find((item) => item.importer === 'sprite-frame')) === null || _c === void 0 ? void 0 : _c.userData);
        const exactBorders = !requestedSliced || ((stored === null || stored === void 0 ? void 0 : stored.trimType) === 'none'
            && ['left', 'right', 'top', 'bottom'].every((side) => {
                const key = side;
                return stored[`border${side[0].toUpperCase()}${side.substring(1)}`]
                    === Math.max(0, Math.round(borders[key]));
            }));
        const sliced = !tiled && hasSlicedBorders(meta) && exactBorders;
        if (requestedSliced && !sliced && !sliceFallback) {
            sliceFallback = `Cocos 未能写入或回读三/九宫 SpriteFrame 边界：${url}`;
        }
        const spriteFrame = findSpriteFrame(info);
        if (!spriteFrame) {
            throw new Error(`资源没有生成 SpriteFrame：${url}`);
        }
        return {
            uuid: spriteFrame.uuid,
            url,
            sliced,
            sliceFallback,
            tiled: tiled || undefined,
        };
    }
    async applySpriteMeta(info, meta, borders, tiled) {
        if (!meta.subMetas) {
            return false;
        }
        const spriteMeta = Object.values(meta.subMetas).find((item) => item.importer === 'sprite-frame');
        if (!spriteMeta) {
            return false;
        }
        const changes = {};
        if (borders) {
            Object.assign(changes, {
                trimType: 'none',
                borderLeft: Math.max(0, Math.round(borders.left)),
                borderRight: Math.max(0, Math.round(borders.right)),
                borderTop: Math.max(0, Math.round(borders.top)),
                borderBottom: Math.max(0, Math.round(borders.bottom)),
            });
        }
        if (tiled) {
            Object.assign(changes, {
                trimType: 'none',
                packable: false,
                borderLeft: 0,
                borderRight: 0,
                borderTop: 0,
                borderBottom: 0,
            });
        }
        const changed = Object.entries(changes)
            .some(([key, value]) => spriteMeta.userData[key] !== value);
        if (!changed) {
            return false;
        }
        Object.assign(spriteMeta.userData, changes);
        await assetRequest('asset-db', 'save-asset-meta', info.uuid, JSON.stringify(meta, null, 2));
        await assetRequest('asset-db', 'reimport-asset', info.uuid);
        return true;
    }
}
exports.AssetWriter = AssetWriter;
async function resolveAssetUuid(value) {
    const input = value.trim();
    if (!input) {
        return undefined;
    }
    const info = await queryAsset(input);
    return info === null || info === void 0 ? void 0 : info.uuid;
}
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiYXNzZXRzLmpzIiwic291cmNlUm9vdCI6IiIsInNvdXJjZXMiOlsiLi4vLi4vc291cmNlL2ltcG9ydGVyL2Fzc2V0cy50cyJdLCJuYW1lcyI6W10sIm1hcHBpbmdzIjoiOzs7QUEySEEsNENBUUM7QUFnQkQsOENBV0M7QUFhRCw4Q0FlQztBQUVELG9EQXdCQztBQWlsQkQsNENBT0M7QUE1eUJELG1DQUFvQztBQUNwQywwQ0FBZ0Q7QUFDaEQsK0JBQThFO0FBQzlFLGdEQUFnRDtBQUNoRCw0Q0FBdUQ7QUFFdkQsNkNBQStFO0FBQy9FLG1EQUEwRDtBQUk3QyxRQUFBLHVCQUF1QixHQUFvQztJQUNwRSxLQUFLO0lBQ0wsS0FBSztJQUNMLE1BQU07SUFDTixLQUFLO0lBQ0wsS0FBSztDQUNSLENBQUM7QUFxREYsTUFBTSxVQUFVLEdBQUcsSUFBSSxHQUFHLEVBQTRCLENBQUM7QUFDdkQsTUFBTSxrQkFBa0IsR0FBRyxJQUFJLEdBQUcsRUFBa0IsQ0FBQztBQUNyRCxNQUFNLElBQUksR0FBRyxDQUFDLEtBQXNCLEVBQUUsRUFBRSxDQUFDLElBQUEsbUJBQVUsRUFBQyxRQUFRLENBQUMsQ0FBQyxNQUFNLENBQUMsS0FBSyxDQUFDLENBQUMsTUFBTSxDQUFDLEtBQUssQ0FBQyxDQUFDO0FBQzFGLE1BQU0sVUFBVSxHQUFHLENBQUMsS0FBYSxFQUFFLEVBQUUsQ0FBQyxLQUFLLENBQUMsU0FBUyxDQUFDLE1BQU0sQ0FBQyxDQUFDLGlCQUFpQixDQUFDLE9BQU8sQ0FBQyxDQUFDO0FBRXpGLEtBQUssVUFBVSxNQUFNLENBQUksR0FBVyxFQUFFLElBQXNCOztJQUN4RCxNQUFNLFFBQVEsR0FBRyxNQUFBLFVBQVUsQ0FBQyxHQUFHLENBQUMsR0FBRyxDQUFDLG1DQUFJLE9BQU8sQ0FBQyxPQUFPLEVBQUUsQ0FBQztJQUMxRCxNQUFNLE9BQU8sR0FBRyxRQUFRLENBQUMsS0FBSyxDQUFDLEdBQUcsRUFBRSxDQUFDLFNBQVMsQ0FBQyxDQUFDLElBQUksQ0FBQyxJQUFJLENBQUMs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Q0FBQyxTQUFTLENBQUMsSUFBSSxFQUFFLElBQUksRUFBRSxDQUFDLENBQUMsQ0FBQyxDQUFDO1FBQzVGLE1BQU0sWUFBWSxDQUFDLFVBQVUsRUFBRSxnQkFBZ0IsRUFBRSxJQUFJLENBQUMsSUFBSSxDQUFDLENBQUM7UUFDNUQsT0FBTyxJQUFJLENBQUM7SUFDaEIsQ0FBQztDQUNKO0FBaGZELGtDQWdmQztBQUVNLEtBQUssVUFBVSxnQkFBZ0IsQ0FBQyxLQUFhO0lBQ2hELE1BQU0sS0FBSyxHQUFHLEtBQUssQ0FBQyxJQUFJLEVBQUUsQ0FBQztJQUMzQixJQUFJLENBQUMsS0FBSyxFQUFFLENBQUM7UUFDVCxPQUFPLFNBQVMsQ0FBQztJQUNyQixDQUFDO0lBQ0QsTUFBTSxJQUFJLEdBQUcsTUFBTSxVQUFVLENBQUMsS0FBSyxDQUFDLENBQUM7SUFDckMsT0FBTyxJQUFJLGFBQUosSUFBSSx1QkFBSixJQUFJLENBQUUsSUFBSSxDQUFDO0FBQ3RCLENBQUMiLCJzb3VyY2VzQ29udGVudCI6WyJpbXBvcnQgeyBjcmVhdGVIYXNoIH0gZnJvbSAnY3J5cHRvJztcclxuaW1wb3J0IHsgcmVhZGRpciwgcmVhZEZpbGUgfSBmcm9tICdmcy9wcm9taXNlcyc7XHJcbmltcG9ydCB7IGJhc2VuYW1lLCBleHRuYW1lLCBpc0Fic29sdXRlLCBqb2luLCByZWxhdGl2ZSwgcmVzb2x2ZSB9IGZyb20gJ3BhdGgnO1xyXG5pbXBvcnQgeyBkaWFnbm9zdGljVGFzayB9IGZyb20gJy4uL2RpYWdub3N0aWNzJztcclxuaW1wb3J0IHsgbm9ybWFsaXplQ29jb3NVdWlkIH0gZnJvbSAnLi4vcm91bmR0cmlwL3V1aWQnO1xyXG5pbXBvcnQgdHlwZSB7IERvY3VtZW50U2Vzc2lvbiwgRmlnbWFOb2RlLCBTcHJpdGVBc3NldFNwZWMgfSBmcm9tICcuLi90eXBlcyc7XHJcbmltcG9ydCB7IGxpc3RGaWdtYURhdGFJZHMsIHJlYWRGaWdtYURhdGEsIHdyaXRlRmlnbWFEYXRhIH0gZnJvbSAnLi9maWdtYS1kYXRhJztcclxuaW1wb3J0IHsgaXNQbmcsIHByZXBhcmVOZXdSYXN0ZXIgfSBmcm9tICcuL3Jhc3Rlci1mb3JtYXQnO1xuXHJcbmV4cG9ydCB0eXBlIFJhc3RlckltYWdlRXh0ZW5zaW9uID0gJ3BuZycgfCAnanBnJyB8ICd3ZWJwJyB8ICdnaWYnIHwgJ2JtcCc7XHJcblxyXG5leHBvcnQgY29uc3QgUkFTVEVSX0lNQUdFX0VYVEVOU0lPTlM6IHJlYWRvbmx5IFJhc3RlckltYWdlRXh0ZW5zaW9uW10gPSBbXHJcbiAgICAncG5nJyxcclxuICAgICdqcGcnLFxyXG4gICAgJ3dlYnAnLFxyXG4gICAgJ2dpZicsXHJcbiAgICAnYm1wJyxcclxuXTtcclxuXHJcbmludGVyZmFjZSBBc3NldEluZm8ge1xyXG4gICAgdXVpZDogc3RyaW5nO1xyXG4gICAgdXJsOiBzdHJpbmc7XHJcbiAgICBpbXBvcnRlcjogc3RyaW5nO1xyXG4gICAgdHlwZTogc3RyaW5nO1xyXG4gICAgaW1wb3J0ZWQ6IGJvb2xlYW47XHJcbiAgICBpbnZhbGlkOiBib29sZWFuO1xyXG4gICAgc3ViQXNzZXRzPzogUmVjb3JkPHN0cmluZywgQXNzZXRJbmZvPjtcclxufVxyXG5cclxuaW50ZXJmYWNlIEFzc2V0TWV0YSB7XHJcbiAgICB1dWlkOiBzdHJpbmc7XHJcbiAgICB1c2VyRGF0YTogUmVjb3JkPHN0cmluZywgdW5rbm93bj47XHJcbiAgICBzdWJNZXRhczogUmVjb3JkPHN0cmluZywge1xyXG4gICAgICAgIGltcG9ydGVyOiBzdHJpbmc7XHJcbiAgICAgICAgdXVpZDogc3RyaW5nO1xyXG4gICAgICAgIHVzZXJEYXRhOiBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPjtcclxuICAgIH0+O1xyXG59XHJcblxyXG5leHBvcnQgaW50ZXJmYWNlIEFzc2V0UmVzb2x2ZU9wdGlvbnMge1xyXG4gICAgLyoqIEluY2x1ZGUgdGhlIEZpZ21hIGZpbGUgSUQsIG5vZGUvc291cmNlIElEIGFuZCByZW5kZXJpbmcgdmFyaWFudC4gTmV2ZXIganVzdCBhIG5vZGUgbmFtZS4gKi9cclxuICAgIHNvdXJjZUtleTogc3RyaW5nO1xyXG4gICAgYm9yZGVycz86IHsgbGVmdDogbnVtYmVyOyByaWdodDogbnVtYmVyOyB0b3A6IG51bWJlcjsgYm90dG9tOiBudW1iZXIgfTtcclxuICAgIHRpbGVkPzogYm9vbGVhbjtcclxuICAgIHJlZnJlc2g/OiBib29sZWFuO1xyXG59XHJcblxyXG5leHBvcnQgaW50ZXJmYWNlIEFzc2V0TG9va3VwT3B0aW9ucyB7XHJcbiAgICB0aWxlZD86IGJvb2xlYW47XHJcbiAgICBzbGljZWQ/OiBib29sZWFuO1xyXG4gICAgYm9yZGVycz86IEFzc2V0UmVzb2x2ZU9wdGlvbnNbJ2JvcmRlcnMnXTtcclxufVxyXG5cclxuZXhwb3J0IGludGVyZmFjZSBBc3NldFJlc29sdXRpb25FdmVudCB7XHJcbiAgICBzb3VyY2VLZXk/OiBzdHJpbmc7XHJcbiAgICB1cmw6IHN0cmluZztcclxuICAgIGFjdGlvbjogJ3JldXNlZCcgfCAnY3JlYXRlZCcgfCAndXBkYXRlZCcgfCAnZmFsbGJhY2snO1xyXG4gICAgcmVhc29uOiBzdHJpbmc7XHJcbn1cclxuXHJcbmludGVyZmFjZSBTb3VyY2VJZGVudGl0eSB7XHJcbiAgICB2ZXJzaW9uOiAxO1xyXG4gICAgY29udGVudEhhc2g6IHN0cmluZztcclxuICAgIGlucHV0SGFzaD86IHN0cmluZztcclxuICAgIGNvbmZpZzogc3RyaW5nO1xyXG4gICAgc291cmNlczogUmVjb3JkPHN0cmluZywgbnVtYmVyPjtcclxuICAgIC8qKiBFeGNsdXNpdmUgc291cmNlIHVwZGF0ZSBqb3VybmFsOyBuZXZlciBhIHN1Y2Nlc3NmdWwgcmV1c2FibGUgbWFwcGluZy4gKi9cclxuICAgIHBlbmRpbmc/OiB7IHNvdXJjZUtleTogc3RyaW5nOyBpbnB1dEhhc2g6IHN0cmluZzsgY29udGVudEhhc2g6IHN0cmluZzsgY29uZmlnOiBzdHJpbmcgfTtcclxufVxyXG5cclxuY29uc3QgYXNzZXRMb2NrcyA9IG5ldyBNYXA8c3RyaW5nLCBQcm9taXNlPHVua25vd24+PigpO1xyXG5jb25zdCBhc3NldEluZGV4VmVyc2lvbnMgPSBuZXcgTWFwPHN0cmluZywgbnVtYmVyPigpO1xyXG5jb25zdCBoYXNoID0gKGlucHV0OiBCdWZmZXIgfCBzdHJpbmcpID0+IGNyZWF0ZUhhc2goJ3NoYTI1NicpLnVwZGF0ZShpbnB1dCkuZGlnZXN0KCdoZXgnKTtcclxuY29uc3Qgbm9ybWFsaXplZCA9IChpbnB1dDogc3RyaW5nKSA9PiBpbnB1dC5ub3JtYWxpemUoJ05GS0MnKS50b0xvY2FsZUxvd2VyQ2FzZSgnZW4tVVMnKTtcclxuXHJcbmFzeW5jIGZ1bmN0aW9uIGxvY2tlZDxUPihrZXk6IHN0cmluZywgdGFzazogKCkgPT4gUHJvbWlzZTxUPik6IFByb21pc2U8VD4ge1xyXG4gICAgY29uc3QgcHJldmlvdXMgPSBhc3NldExvY2tzLmdldChrZXkpID8/IFByb21pc2UucmVzb2x2ZSgpO1xyXG4gICAgY29uc3QgcGVuZGluZyA9IHByZXZpb3VzLmNhdGNoKCgpID0+IHVuZGVmaW5lZCkudGhlbih0YXNrKTtcclxuICAgIGFzc2V0TG9ja3Muc2V0KGtleSwgcGVuZGluZyk7XHJcbiAgICB0cnkgeyByZXR1cm4gYXdhaXQgcGVuZGluZzsgfVxyXG4gICAgZmluYWxseSB7IGlmIChhc3NldExvY2tzLmdldChrZXkpID09PSBwZW5kaW5nKSBhc3NldExvY2tzLmRlbGV0ZShrZXkpOyB9XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGNvbmZpZ0tleShib3JkZXJzPzogQXNzZXRSZXNvbHZlT3B0aW9uc1snYm9yZGVycyddLCB0aWxlZCA9IGZhbHNlKTogc3RyaW5nIHtcclxuICAgIHJldHVybiBKU09OLnN0cmluZ2lmeSh0aWxlZCA/IFsndGlsZWQnXSA6IFsnc3ByaXRlJywgLi4uKFsnbGVmdCcsICdyaWdodCcsICd0b3AnLCAnYm90dG9tJ10gYXMgY29uc3QpXHJcbiAgICAgICAgLm1hcCgoc2lkZSkgPT4gTWF0aC5tYXgoMCwgTWF0aC5yb3VuZChib3JkZXJzPy5bc2lkZV0gPz8gMCkpKV0pO1xyXG59XHJcblxyXG5mdW5jdGlvbiBzdG9yZWRDb25maWcobWV0YTogQXNzZXRNZXRhIHwgbnVsbCwgdGlsZWQgPSBmYWxzZSk6IHN0cmluZyB7XHJcbiAgICBjb25zdCBkYXRhID0gT2JqZWN0LnZhbHVlcyhtZXRhPy5zdWJNZXRhcyA/PyB7fSkuZmluZCgoaXRlbSkgPT4gaXRlbS5pbXBvcnRlciA9PT0gJ3Nwcml0ZS1mcmFtZScpPy51c2VyRGF0YTtcclxuICAgIHJldHVybiBjb25maWdLZXkoZGF0YSA/IHsgbGVmdDogTnVtYmVyKGRhdGEuYm9yZGVyTGVmdCkgfHwgMCwgcmlnaHQ6IE51bWJlcihkYXRhLmJvcmRlclJpZ2h0KSB8fCAwLFxyXG4gICAgICAgIHRvcDogTnVtYmVyKGRhdGEuYm9yZGVyVG9wKSB8fCAwLCBib3R0b206IE51bWJlcihkYXRhLmJvcmRlckJvdHRvbSkgfHwgMCB9IDogdW5kZWZpbmVkLCB0aWxlZCk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHZhbGlkQ29uZmlndXJhdGlvbihtZXRhOiBBc3NldE1ldGEgfCBudWxsLCB0aWxlZDogYm9vbGVhbik6IGJvb2xlYW4ge1xyXG4gICAgY29uc3QgZGF0YSA9IE9iamVjdC52YWx1ZXMobWV0YT8uc3ViTWV0YXMgPz8ge30pLmZpbmQoKGl0ZW0pID0+IGl0ZW0uaW1wb3J0ZXIgPT09ICdzcHJpdGUtZnJhbWUnKT8udXNlckRhdGE7XHJcbiAgICBpZiAoIWRhdGEpIHJldHVybiBmYWxzZTtcclxuICAgIGlmICh0aWxlZCkgcmV0dXJuIGRhdGEudHJpbVR5cGUgPT09ICdub25lJyAmJiBkYXRhLnBhY2thYmxlID09PSBmYWxzZSAmJiAhaGFzU2xpY2VkQm9yZGVycyhtZXRhKTtcclxuICAgIHJldHVybiAhaGFzU2xpY2VkQm9yZGVycyhtZXRhKSB8fCBkYXRhLnRyaW1UeXBlID09PSAnbm9uZSc7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHBhcnNlSWRlbnRpdHkocmF3OiB1bmtub3duKTogU291cmNlSWRlbnRpdHkgfCB1bmRlZmluZWQge1xyXG4gICAgY29uc3QgdmFsaWRIYXNoID0gKHZhbHVlOiB1bmtub3duKSA9PiB0eXBlb2YgdmFsdWUgPT09ICdzdHJpbmcnICYmIC9eWzAtOWEtZl17NjR9JC8udGVzdCh2YWx1ZSk7XHJcbiAgICBjb25zdCB2YWxpZENvbmZpZyA9ICh2YWx1ZTogdW5rbm93bikgPT4gdHlwZW9mIHZhbHVlID09PSAnc3RyaW5nJ1xyXG4gICAgICAgICYmICh2YWx1ZSA9PT0gJ1tcInRpbGVkXCJdJyB8fCAvXlxcW1wic3ByaXRlXCIoPzosXFxkKyl7NH1cXF0kLy50ZXN0KHZhbHVlKSk7XHJcbiAgICBjb25zdCBkYXRhID0gcmF3IGFzIFNvdXJjZUlkZW50aXR5IHwgdW5kZWZpbmVkO1xyXG4gICAgaWYgKGRhdGE/LnZlcnNpb24gIT09IDEgfHwgIXZhbGlkSGFzaChkYXRhLmNvbnRlbnRIYXNoKSB8fCAhdmFsaWRDb25maWcoZGF0YS5jb25maWcpXHJcbiAgICAgICAgfHwgKGRhdGEuaW5wdXRIYXNoICE9PSB1bmRlZmluZWQgJiYgIXZhbGlkSGFzaChkYXRhLmlucHV0SGFzaCkpXHJcbiAgICAgICAgfHwgIWRhdGEuc291cmNlcyB8fCB0eXBlb2YgZGF0YS5zb3VyY2VzICE9PSAnb2JqZWN0JyB8fCBBcnJheS5pc0FycmF5KGRhdGEuc291cmNlcylcclxuICAgICAgICB8fCAhT2JqZWN0LmtleXMoZGF0YS5zb3VyY2VzKS5sZW5ndGggfHwgIU9iamVjdC5lbnRyaWVzKGRhdGEuc291cmNlcykuZXZlcnkoKFtrZXksIHZhbHVlXSkgPT5cclxuICAgICAgICAgICAgdmFsaWRIYXNoKGtleSkgJiYgTnVtYmVyLmlzU2FmZUludGVnZXIodmFsdWUpICYmIHZhbHVlID4gMCkpIHJldHVybiB1bmRlZmluZWQ7XHJcbiAgICBjb25zdCB7IHZlcnNpb24sIGNvbnRlbnRIYXNoLCBpbnB1dEhhc2gsIGNvbmZpZywgc291cmNlcywgcGVuZGluZyB9ID0gZGF0YTtcclxuICAgIC8vIENhcnJ5IG9ubHkgZmllbGRzIGZyb20gb3VyIHNjaGVtYSB3aGVuIG1pZ3JhdGluZyBhIGxlZ2FjeSByZWNvcmQuXHJcbiAgICBjb25zdCByZXN1bHQ6IFNvdXJjZUlkZW50aXR5ID0geyB2ZXJzaW9uLCBjb250ZW50SGFzaCwgaW5wdXRIYXNoLCBjb25maWcsIHNvdXJjZXMgfTtcclxuICAgIGlmIChwZW5kaW5nICE9PSB1bmRlZmluZWQpIHtcclxuICAgICAgICBpZiAoIXBlbmRpbmcgfHwgIXZhbGlkSGFzaChwZW5kaW5nLnNvdXJjZUtleSkgfHwgIXNvdXJjZXNbcGVuZGluZy5zb3VyY2VLZXldIHx8IE9iamVjdC5rZXlzKHNvdXJjZXMpLmxlbmd0aCAhPT0gMVxyXG4gICAgICAgICAgICB8fCAhdmFsaWRIYXNoKHBlbmRpbmcuaW5wdXRIYXNoKSB8fCAhdmFsaWRIYXNoKHBlbmRpbmcuY29udGVudEhhc2gpIHx8ICF2YWxpZENvbmZpZyhwZW5kaW5nLmNvbmZpZykpIHJldHVybiB1bmRlZmluZWQ7XHJcbiAgICAgICAgcmVzdWx0LnBlbmRpbmcgPSB7IHNvdXJjZUtleTogcGVuZGluZy5zb3VyY2VLZXksIGlucHV0SGFzaDogcGVuZGluZy5pbnB1dEhhc2gsXHJcbiAgICAgICAgICAgIGNvbnRlbnRIYXNoOiBwZW5kaW5nLmNvbnRlbnRIYXNoLCBjb25maWc6IHBlbmRpbmcuY29uZmlnIH07XHJcbiAgICB9XHJcbiAgICByZXR1cm4gcmVzdWx0O1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gaGFzU2xpY2VkQm9yZGVycyhtZXRhOiBBc3NldE1ldGEgfCBudWxsIHwgdW5kZWZpbmVkKTogYm9vbGVhbiB7XHJcbiAgICBjb25zdCBzcHJpdGVNZXRhID0gT2JqZWN0LnZhbHVlcyhtZXRhPy5zdWJNZXRhcyA/PyB7fSlcclxuICAgICAgICAuZmluZCgoaXRlbSkgPT4gaXRlbS5pbXBvcnRlciA9PT0gJ3Nwcml0ZS1mcmFtZScpO1xyXG4gICAgcmV0dXJuIFsnYm9yZGVyTGVmdCcsICdib3JkZXJSaWdodCcsICdib3JkZXJUb3AnLCAnYm9yZGVyQm90dG9tJ11cclxuICAgICAgICAuc29tZSgoa2V5KSA9PiB7XHJcbiAgICAgICAgICAgIGNvbnN0IHZhbHVlID0gc3ByaXRlTWV0YT8udXNlckRhdGE/LltrZXldO1xyXG4gICAgICAgICAgICByZXR1cm4gdHlwZW9mIHZhbHVlID09PSAnbnVtYmVyJyAmJiBOdW1iZXIuaXNGaW5pdGUodmFsdWUpICYmIHZhbHVlID4gMDtcclxuICAgICAgICB9KTtcclxufVxyXG5cclxuZnVuY3Rpb24gbm9ybWFsaXplRm9sZGVyKGlucHV0OiBzdHJpbmcpOiBzdHJpbmcge1xyXG4gICAgY29uc3QgdmFsdWUgPSBpbnB1dC50cmltKCkucmVwbGFjZSgvXFxcXC9nLCAnLycpLnJlcGxhY2UoL15cXC8rfFxcLyskL2csICcnKTtcclxuICAgIGlmICghdmFsdWUgfHwgdmFsdWUgPT09ICcuJyB8fCB2YWx1ZS5zcGxpdCgnLycpLnNvbWUoKHBhcnQpID0+ICFwYXJ0IHx8IHBhcnQgPT09ICcuLicpKSB7XHJcbiAgICAgICAgdGhyb3cgbmV3IEVycm9yKCfotYTmupDnm67lvZXml6DmlYjjgIInKTtcclxuICAgIH1cclxuICAgIGlmICh2YWx1ZS5zdGFydHNXaXRoKCdhc3NldHMvJykpIHtcclxuICAgICAgICByZXR1cm4gdmFsdWUuc2xpY2UoJ2Fzc2V0cy8nLmxlbmd0aCk7XHJcbiAgICB9XHJcbiAgICBpZiAodmFsdWUuc3RhcnRzV2l0aCgnZGI6Ly8nKSkge1xyXG4gICAgICAgIHRocm93IG5ldyBFcnJvcign6LWE5rqQ55uu5b2V6K+35aGr5YaZIGFzc2V0cyDkuIvnmoTnm7jlr7not6/lvoTjgIInKTtcclxuICAgIH1cclxuICAgIHJldHVybiB2YWx1ZTtcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIHNhbml0aXplQXNzZXROYW1lKGlucHV0OiBzdHJpbmcpOiBzdHJpbmcge1xyXG4gICAgbGV0IHZhbHVlID0gaW5wdXRcclxuICAgICAgICAubm9ybWFsaXplKCdORktDJylcclxuICAgICAgICAucmVwbGFjZSgvWzw+OlwiL1xcXFx8PyojJVxcdTAwMDAtXFx1MDAxZl0vZywgJ18nKVxyXG4gICAgICAgIC5yZXBsYWNlKC9cXHMrL2csICcgJylcclxuICAgICAgICAucmVwbGFjZSgvXlsuIF0rfFsuIF0rJC9nLCAnJylcclxuICAgICAgICAuc2xpY2UoMCwgNzIpO1xyXG4gICAgaWYgKC9eKGNvbnxwcm58YXV4fG51bHxjb21bMS05XXxscHRbMS05XSkoPzpcXC58JCkvaS50ZXN0KHZhbHVlKSkge1xyXG4gICAgICAgIHZhbHVlID0gYF8ke3ZhbHVlfWA7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gdmFsdWUgfHwgJ2ZpZ21hX25vZGUnO1xyXG59XHJcblxyXG4vKiogRmlnbWEgbmFtZXMgdmFyaWFudHMgXCJQcm9wZXJ0eSAxPUljb24sIFN0YXRlPU9uXCIuIFByZXNlcnZlIGxpdGVyYWwgJz0nIGluIG9yZGluYXJ5IG5hbWVzLiAqL1xyXG5mdW5jdGlvbiB2YXJpYW50SW1hZ2VOYW1lKG5hbWU6IHN0cmluZywgaW5Db21wb25lbnRTZXQ6IGJvb2xlYW4pOiBzdHJpbmcge1xyXG4gICAgY29uc3Qgbm9ybWFsaXplZCA9IG5hbWUubm9ybWFsaXplKCdORktDJykudHJpbSgpO1xyXG4gICAgaWYgKCFpbkNvbXBvbmVudFNldCAmJiAhL14oPzpwcm9wZXJ0eXzlsZ7mgKcpXFxzKlxcZCtcXHMqPS9pLnRlc3Qobm9ybWFsaXplZCkpIHJldHVybiBuYW1lO1xyXG4gICAgaWYgKCFub3JtYWxpemVkLmluY2x1ZGVzKCc9JykpIHJldHVybiBuYW1lO1xyXG4gICAgY29uc3QgZmllbGRzID0gbm9ybWFsaXplZC5zcGxpdCgvLCg/PVteLD1dKz0pLyk7XHJcbiAgICBjb25zdCB2YWx1ZXMgPSBmaWVsZHMubWFwKChmaWVsZCkgPT4gZmllbGQuc2xpY2UoZmllbGQuaW5kZXhPZignPScpICsgMSkudHJpbSgpKTtcclxuICAgIHJldHVybiB2YWx1ZXMuZXZlcnkoQm9vbGVhbikgPyB2YWx1ZXMuam9pbignXycpIDogJyc7XHJcbn1cclxuXHJcbi8qKiBSZXNvbHZlIHRoZSBmaWxlbmFtZSBvbmx5LiBJbXBvcnQgZGVjaXNpb25zIGFuZCBDb2NvcyBub2RlcyBrZWVwIHRoZWlyIG93biBuYW1lcy4gKi9cclxuZXhwb3J0IGZ1bmN0aW9uIGltYWdlUmVzb3VyY2VOYW1lKFxyXG4gICAgbm9kZTogUGljazxGaWdtYU5vZGUsICd0eXBlJyB8ICdpZCcgfCAnbmFtZScgfCAnY29tcG9uZW50SWQnPixcclxuICAgIGNvbXBvbmVudHM6IERvY3VtZW50U2Vzc2lvblsnY29tcG9uZW50cyddLFxyXG4pOiBzdHJpbmcge1xyXG4gICAgaWYgKG5vZGUudHlwZSAhPT0gJ0lOU1RBTkNFJyAmJiBub2RlLnR5cGUgIT09ICdDT01QT05FTlQnKSByZXR1cm4gbm9kZS5uYW1lO1xyXG4gICAgY29uc3QgaWQgPSBub2RlLnR5cGUgPT09ICdJTlNUQU5DRScgPyBub2RlLmNvbXBvbmVudElkIDogbm9kZS5pZDtcclxuICAgIGNvbnN0IG1ldGFkYXRhID0gaWQgJiYgY29tcG9uZW50cyAmJiBPYmplY3QucHJvdG90eXBlLmhhc093blByb3BlcnR5LmNhbGwoY29tcG9uZW50cywgaWQpXHJcbiAgICAgICAgPyBjb21wb25lbnRzW2lkXSA6IHVuZGVmaW5lZDtcclxuICAgIGlmIChub2RlLnR5cGUgPT09ICdJTlNUQU5DRScgJiYgbWV0YWRhdGE/Lm5hbWU/LnRyaW0oKSkge1xyXG4gICAgICAgIGNvbnN0IG5hbWUgPSB2YXJpYW50SW1hZ2VOYW1lKG1ldGFkYXRhLm5hbWUudHJpbSgpLCBCb29sZWFuKG1ldGFkYXRhLmNvbXBvbmVudFNldElkKSk7XHJcbiAgICAgICAgLy8gU2FuaXRpemUgY29tcG9uZW50IHBhdGhzIGJlZm9yZSBsb2NhbCBsb29rdXAgc28gXCJJY29ucy9TaG9wXCIgbWF0Y2hlcyBJY29uc19TaG9wLlxyXG4gICAgICAgIGlmIChuYW1lKSByZXR1cm4gc2FuaXRpemVBc3NldE5hbWUobmFtZSk7XHJcbiAgICB9XHJcbiAgICBjb25zdCBvd25OYW1lID0gdmFyaWFudEltYWdlTmFtZShub2RlLm5hbWUsIG5vZGUudHlwZSA9PT0gJ0NPTVBPTkVOVCcgJiYgQm9vbGVhbihtZXRhZGF0YT8uY29tcG9uZW50U2V0SWQpKTtcclxuICAgIHJldHVybiBvd25OYW1lICYmIG93bk5hbWUgIT09IG5vZGUubmFtZSA/IHNhbml0aXplQXNzZXROYW1lKG93bk5hbWUpIDogbm9kZS5uYW1lO1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gZGV0ZWN0SW1hZ2VFeHRlbnNpb24oY29udGVudHM6IEJ1ZmZlcik6IFJhc3RlckltYWdlRXh0ZW5zaW9uIHtcclxuICAgIGlmIChjb250ZW50cy5sZW5ndGggPj0gOFxyXG4gICAgICAgICYmIGNvbnRlbnRzLnN1YmFycmF5KDAsIDgpLmVxdWFscyhCdWZmZXIuZnJvbShbMHg4OSwgMHg1MCwgMHg0ZSwgMHg0NywgMHgwZCwgMHgwYSwgMHgxYSwgMHgwYV0pKSkge1xyXG4gICAgICAgIHJldHVybiAncG5nJztcclxuICAgIH1cclxuICAgIGlmIChjb250ZW50cy5sZW5ndGggPj0gM1xyXG4gICAgICAgICYmIGNvbnRlbnRzWzBdID09PSAweGZmXHJcbiAgICAgICAgJiYgY29udGVudHNbMV0gPT09IDB4ZDhcclxuICAgICAgICAmJiBjb250ZW50c1syXSA9PT0gMHhmZikge1xyXG4gICAgICAgIHJldHVybiAnanBnJztcclxuICAgIH1cclxuICAgIGlmIChjb250ZW50cy5sZW5ndGggPj0gMTJcclxuICAgICAgICAmJiBjb250ZW50cy5zdWJhcnJheSgwLCA0KS50b1N0cmluZygnYXNjaWknKSA9PT0gJ1JJRkYnXHJcbiAgICAgICAgJiYgY29udGVudHMuc3ViYXJyYXkoOCwgMTIpLnRvU3RyaW5nKCdhc2NpaScpID09PSAnV0VCUCcpIHtcclxuICAgICAgICByZXR1cm4gJ3dlYnAnO1xyXG4gICAgfVxyXG4gICAgY29uc3QgaGVhZGVyID0gY29udGVudHMuc3ViYXJyYXkoMCwgNikudG9TdHJpbmcoJ2FzY2lpJyk7XHJcbiAgICBpZiAoaGVhZGVyID09PSAnR0lGODdhJyB8fCBoZWFkZXIgPT09ICdHSUY4OWEnKSB7XHJcbiAgICAgICAgcmV0dXJuICdnaWYnO1xyXG4gICAgfVxyXG4gICAgaWYgKGNvbnRlbnRzLmxlbmd0aCA+PSAyICYmIGNvbnRlbnRzWzBdID09PSAweDQyICYmIGNvbnRlbnRzWzFdID09PSAweDRkKSB7XHJcbiAgICAgICAgcmV0dXJuICdibXAnO1xyXG4gICAgfVxyXG4gICAgdGhyb3cgbmV3IEVycm9yKCdGaWdtYSDljp/lp4vlubPpk7rlm77niYfmoLzlvI/ml6Dms5Xor4bliKvvvJvlvZPliY3mlK/mjIEgUE5H44CBSlBFR+OAgVdlYlDjgIFHSUYg5ZKMIEJNUOOAgicpO1xyXG59XHJcblxyXG5mdW5jdGlvbiBhc3NldEJhc2VOYW1lKG5hbWU6IHN0cmluZyk6IHN0cmluZyB7XHJcbiAgICByZXR1cm4gc2FuaXRpemVBc3NldE5hbWUobmFtZSkucmVwbGFjZSgvXFwuKHBuZ3xqcGU/Z3x3ZWJwfGdpZnxibXB8c3ZnKSQvaSwgJycpO1xyXG59XHJcblxyXG5mdW5jdGlvbiBmaW5kU3ByaXRlRnJhbWUoaW5mbzogQXNzZXRJbmZvKTogQXNzZXRJbmZvIHwgbnVsbCB7XHJcbiAgICBjb25zdCBxdWV1ZTogQXNzZXRJbmZvW10gPSBbaW5mb107XHJcbiAgICB3aGlsZSAocXVldWUubGVuZ3RoKSB7XHJcbiAgICAgICAgY29uc3QgaXRlbSA9IHF1ZXVlLnNoaWZ0KCkhO1xyXG4gICAgICAgIGlmIChpdGVtLmltcG9ydGVyID09PSAnc3ByaXRlLWZyYW1lJyB8fCBpdGVtLnR5cGUgPT09ICdjYy5TcHJpdGVGcmFtZScpIHtcclxuICAgICAgICAgICAgcmV0dXJuIGl0ZW07XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHF1ZXVlLnB1c2goLi4uT2JqZWN0LnZhbHVlcyhpdGVtLnN1YkFzc2V0cyA/PyB7fSkpO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIG51bGw7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGFzc2V0UmVxdWVzdChjaGFubmVsOiBzdHJpbmcsIG1ldGhvZDogc3RyaW5nLCAuLi5hcmdzOiBhbnlbXSk6IFByb21pc2U8YW55PiB7XHJcbiAgICAvLyBMb2cgb25seSB0aGUgdGFyZ2V0LCBuZXZlciBpbWFnZSBjb250ZW50cyBvciBzZXJpYWxpemVkIG1ldGFkYXRhLlxyXG4gICAgcmV0dXJuIGRpYWdub3N0aWNUYXNrKGBDb2NvcyDotYTmupAgJHttZXRob2R9YCwgeyB0YXJnZXQ6IGFyZ3NbMF0gfSxcclxuICAgICAgICAoKSA9PiBFZGl0b3IuTWVzc2FnZS5yZXF1ZXN0KGNoYW5uZWwsIG1ldGhvZCwgLi4uYXJncykpO1xyXG59XHJcblxyXG5hc3luYyBmdW5jdGlvbiBxdWVyeUFzc2V0KHZhbHVlOiBzdHJpbmcpOiBQcm9taXNlPEFzc2V0SW5mbyB8IG51bGw+IHtcclxuICAgIHJldHVybiBhd2FpdCBhc3NldFJlcXVlc3QoXHJcbiAgICAgICAgJ2Fzc2V0LWRiJyxcclxuICAgICAgICAncXVlcnktYXNzZXQtaW5mbycsXHJcbiAgICAgICAgdmFsdWUsXHJcbiAgICAgICAgWydzdWJBc3NldHMnXSxcclxuICAgICkgYXMgQXNzZXRJbmZvIHwgbnVsbDtcclxufVxyXG5cclxuYXN5bmMgZnVuY3Rpb24gd2FpdEZvckFzc2V0KHVybDogc3RyaW5nLCByZXF1aXJlU3ByaXRlRnJhbWUgPSB0cnVlLCBrbm93blV1aWQ/OiBzdHJpbmcpOiBQcm9taXNlPEFzc2V0SW5mbz4ge1xyXG4gICAgY29uc3Qgc3RhcnRlZCA9IERhdGUubm93KCk7XHJcbiAgICBsZXQgbGFzdEluZm86IEFzc2V0SW5mbyB8IG51bGwgPSBudWxsO1xyXG4gICAgd2hpbGUgKERhdGUubm93KCkgLSBzdGFydGVkIDwgMzBfMDAwKSB7XHJcbiAgICAgICAgbGV0IGluZm8gPSBhd2FpdCBxdWVyeUFzc2V0KHVybCk7XHJcbiAgICAgICAgaWYgKCFpbmZvICYmIGtub3duVXVpZCkgaW5mbyA9IGF3YWl0IHF1ZXJ5QXNzZXQoa25vd25VdWlkKTtcclxuICAgICAgICBsYXN0SW5mbyA9IGluZm87XHJcbiAgICAgICAgaWYgKGluZm8/LmludmFsaWQpIHtcclxuICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKGBDb2NvcyDotYTmupDlr7zlhaXlpLHotKXvvJoke3VybH1gKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgaWYgKGluZm8/LmltcG9ydGVkKSB7XHJcbiAgICAgICAgICAgIGlmICghcmVxdWlyZVNwcml0ZUZyYW1lIHx8IGZpbmRTcHJpdGVGcmFtZShpbmZvKSkgcmV0dXJuIGluZm87XHJcbiAgICAgICAgICAgIGNvbnN0IG1ldGEgPSBhd2FpdCBhc3NldFJlcXVlc3QoJ2Fzc2V0LWRiJywgJ3F1ZXJ5LWFzc2V0LW1ldGEnLCBpbmZvLnV1aWQpIGFzIEFzc2V0TWV0YSB8IG51bGw7XHJcbiAgICAgICAgICAgIGNvbnN0IGZyYW1lID0gT2JqZWN0LnZhbHVlcyhtZXRhPy5zdWJNZXRhcyA/PyB7fSkuZmluZCgoaXRlbSkgPT4gaXRlbS5pbXBvcnRlciA9PT0gJ3Nwcml0ZS1mcmFtZScpO1xyXG4gICAgICAgICAgICBpZiAoZnJhbWU/LnV1aWQpIHJldHVybiB7IC4uLmluZm8sIHN1YkFzc2V0czogeyAuLi5pbmZvLnN1YkFzc2V0cyxcclxuICAgICAgICAgICAgICAgIHBlcnNpc3RlZEZyYW1lOiB7IC4uLmluZm8sIHV1aWQ6IGZyYW1lLnV1aWQsIGltcG9ydGVyOiAnc3ByaXRlLWZyYW1lJywgdHlwZTogJ2NjLlNwcml0ZUZyYW1lJyB9IH0gfTtcclxuICAgICAgICB9XHJcbiAgICAgICAgYXdhaXQgbmV3IFByb21pc2UoKHJlc29sdmUpID0+IHNldFRpbWVvdXQocmVzb2x2ZSwgMTIwKSk7XHJcbiAgICB9XHJcbiAgICBpZiAobGFzdEluZm8/LmltcG9ydGVkICYmIHJlcXVpcmVTcHJpdGVGcmFtZSkge1xyXG4gICAgICAgIHRocm93IG5ldyBFcnJvcihgQ29jb3Mg5bey5a+85YWl5Zu+54mH5L2G5pyq6IO955Sf5oiQIFNwcml0ZUZyYW1l77yaJHt1cmx9YCk7XHJcbiAgICB9XHJcbiAgICB0aHJvdyBuZXcgRXJyb3IoYOetieW+hSBDb2NvcyDlm77niYfotYTmupDlr7zlhaXotoXml7bvvJoke3VybH1gKTtcclxufVxyXG5cclxuYXN5bmMgZnVuY3Rpb24gZW5zdXJlU3ByaXRlRnJhbWUodXJsOiBzdHJpbmcsIGluZm86IEFzc2V0SW5mbyk6IFByb21pc2U8QXNzZXRJbmZvPiB7XHJcbiAgICBpZiAoZmluZFNwcml0ZUZyYW1lKGluZm8pKSB7XHJcbiAgICAgICAgcmV0dXJuIGluZm87XHJcbiAgICB9XHJcbiAgICBjb25zdCBtZXRhID0gYXdhaXQgYXNzZXRSZXF1ZXN0KFxyXG4gICAgICAgICdhc3NldC1kYicsXHJcbiAgICAgICAgJ3F1ZXJ5LWFzc2V0LW1ldGEnLFxyXG4gICAgICAgIGluZm8udXVpZCxcclxuICAgICkgYXMgQXNzZXRNZXRhIHwgbnVsbDtcclxuICAgIGlmICghbWV0YSkge1xyXG4gICAgICAgIHRocm93IG5ldyBFcnJvcihg5peg5rOV6K+75Y+WIENvY29zIOWbvueJh+i1hOa6kCBNZXRh77yaJHt1cmx9YCk7XHJcbiAgICB9XHJcbiAgICBjb25zdCBwZXJzaXN0ZWRGcmFtZSA9IE9iamVjdC52YWx1ZXMobWV0YS5zdWJNZXRhcyA/PyB7fSkuZmluZCgoaXRlbSkgPT4gaXRlbS5pbXBvcnRlciA9PT0gJ3Nwcml0ZS1mcmFtZScpO1xyXG4gICAgaWYgKHBlcnNpc3RlZEZyYW1lPy51dWlkKSByZXR1cm4geyAuLi5pbmZvLCBzdWJBc3NldHM6IHsgLi4uaW5mby5zdWJBc3NldHMsXHJcbiAgICAgICAgcGVyc2lzdGVkRnJhbWU6IHsgLi4uaW5mbywgdXVpZDogcGVyc2lzdGVkRnJhbWUudXVpZCwgaW1wb3J0ZXI6ICdzcHJpdGUtZnJhbWUnLCB0eXBlOiAnY2MuU3ByaXRlRnJhbWUnIH0gfSB9O1xyXG4gICAgbWV0YS51c2VyRGF0YSA9IG1ldGEudXNlckRhdGEgPz8ge307XHJcbiAgICBpZiAobWV0YS51c2VyRGF0YS50eXBlICE9PSAnc3ByaXRlLWZyYW1lJykge1xyXG4gICAgICAgIG1ldGEudXNlckRhdGEudHlwZSA9ICdzcHJpdGUtZnJhbWUnO1xyXG4gICAgICAgIGF3YWl0IGFzc2V0UmVxdWVzdChcclxuICAgICAgICAgICAgJ2Fzc2V0LWRiJyxcclxuICAgICAgICAgICAgJ3NhdmUtYXNzZXQtbWV0YScsXHJcbiAgICAgICAgICAgIGluZm8udXVpZCxcclxuICAgICAgICAgICAgSlNPTi5zdHJpbmdpZnkobWV0YSwgbnVsbCwgMiksXHJcbiAgICAgICAgKTtcclxuICAgIH1cclxuICAgIGF3YWl0IGFzc2V0UmVxdWVzdCgnYXNzZXQtZGInLCAncmVpbXBvcnQtYXNzZXQnLCBpbmZvLnV1aWQpO1xyXG4gICAgcmV0dXJuIHdhaXRGb3JBc3NldCh1cmwsIHRydWUsIGluZm8udXVpZCk7XHJcbn1cclxuXHJcbmFzeW5jIGZ1bmN0aW9uIGVuc3VyZUZvbGRlcih1cmw6IHN0cmluZyk6IFByb21pc2U8dm9pZD4ge1xyXG4gICAgY29uc3QgZXhpc3RpbmcgPSBhd2FpdCBxdWVyeUFzc2V0KHVybCk7XHJcbiAgICBpZiAoZXhpc3RpbmcpIHtcclxuICAgICAgICByZXR1cm47XHJcbiAgICB9XHJcbiAgICBhd2FpdCBhc3NldFJlcXVlc3QoJ2Fzc2V0LWRiJywgJ2NyZWF0ZS1hc3NldCcsIHVybCwgbnVsbCk7XHJcbn1cclxuXHJcbmV4cG9ydCBjbGFzcyBBc3NldFdyaXRlciB7XG4gICAgcmVhZG9ubHkgZm9sZGVyOiBzdHJpbmc7XG4gICAgcmVhZG9ubHkgZXZlbnRzOiBBc3NldFJlc29sdXRpb25FdmVudFtdID0gW107XHJcbiAgICBwcml2YXRlIHJlYWRvbmx5IHdyaXRlVGFyZ2V0cyA9IG5ldyBNYXA8c3RyaW5nLCBzdHJpbmc+KCk7XG4gICAgcHJpdmF0ZSBpbmRleFByb21pc2U/OiBQcm9taXNlPHZvaWQ+O1xyXG4gICAgcHJpdmF0ZSBpbmRleFZlcnNpb24gPSAtMTtcclxuICAgIHByaXZhdGUgcmVhZG9ubHkgaW5kZXhlZCA9IG5ldyBNYXA8c3RyaW5nLCBTb3VyY2VJZGVudGl0eSB8IHVuZGVmaW5lZD4oKTtcclxuXHJcbiAgICBjb25zdHJ1Y3Rvcihmb2xkZXI6IHN0cmluZywgcHJpdmF0ZSByZWFkb25seSBiZWZvcmVXcml0ZT86ICh1cmw6IHN0cmluZywgZXhpc3RlZDogYm9vbGVhbikgPT4gUHJvbWlzZTx2b2lkPikge1xyXG4gICAgICAgIHRoaXMuZm9sZGVyID0gbm9ybWFsaXplRm9sZGVyKGZvbGRlcik7XHJcbiAgICB9XHJcblxyXG4gICAgcHJpdmF0ZSBnZXQgcHJvamVjdFJvb3QoKTogc3RyaW5nIHwgdW5kZWZpbmVkIHtcclxuICAgICAgICByZXR1cm4gdHlwZW9mIEVkaXRvciAhPT0gJ3VuZGVmaW5lZCcgJiYgRWRpdG9yLlByb2plY3Q/LnBhdGggPyByZXNvbHZlKEVkaXRvci5Qcm9qZWN0LnBhdGgpIDogdW5kZWZpbmVkO1xyXG4gICAgfVxyXG5cclxuICAgIHByaXZhdGUgZ2V0IGlkZW50aXR5Um9vdCgpOiBzdHJpbmcge1xyXG4gICAgICAgIGNvbnN0IHJvb3QgPSB0aGlzLnByb2plY3RSb290O1xyXG4gICAgICAgIGlmICghcm9vdCkgdGhyb3cgbmV3IEVycm9yKCfml6Dms5Xnoa7lrprlm77niYfmnaXmupDorrDlvZXnmoTpobnnm67nm67lvZXjgIInKTtcclxuICAgICAgICByZXR1cm4gcm9vdDtcclxuICAgIH1cclxuXHJcbiAgICBwcml2YXRlIHBhdGhGb3IodXJsOiBzdHJpbmcpOiBzdHJpbmcgfCB1bmRlZmluZWQge1xyXG4gICAgICAgIGNvbnN0IHJvb3QgPSB0aGlzLnByb2plY3RSb290O1xyXG4gICAgICAgIGlmICghcm9vdCkgcmV0dXJuIHVuZGVmaW5lZDtcclxuICAgICAgICBpZiAoIXVybC5zdGFydHNXaXRoKCdkYjovL2Fzc2V0cy8nKSB8fCAvW1xcdTAwMDA/I10vLnRlc3QodXJsKSkgdGhyb3cgbmV3IEVycm9yKGDotYTmupDlnLDlnYDml6DmlYjvvJoke3VybH1gKTtcclxuICAgICAgICBjb25zdCBwYXRoID0gcmVzb2x2ZShyb290LCB1cmwuc2xpY2UoJ2RiOi8vJy5sZW5ndGgpKTtcclxuICAgICAgICBjb25zdCBzdWZmaXggPSByZWxhdGl2ZShqb2luKHJvb3QsICdhc3NldHMnKSwgcGF0aCk7XHJcbiAgICAgICAgaWYgKCFzdWZmaXggfHwgc3VmZml4LnN0YXJ0c1dpdGgoJy4uJykgfHwgaXNBYnNvbHV0ZShzdWZmaXgpKSB0aHJvdyBuZXcgRXJyb3IoYOi1hOa6kOWcsOWdgOi2heWHuumhueebriBhc3NldHPvvJoke3VybH1gKTtcclxuICAgICAgICByZXR1cm4gcGF0aDtcclxuICAgIH1cclxuXHJcbiAgICBwcml2YXRlIGFzeW5jIGRpc2tNZXRhKHVybDogc3RyaW5nKTogUHJvbWlzZTxBc3NldE1ldGEgfCBudWxsPiB7XHJcbiAgICAgICAgY29uc3QgcGF0aCA9IHRoaXMucGF0aEZvcih1cmwpO1xyXG4gICAgICAgIGlmICghcGF0aCkgcmV0dXJuIG51bGw7XHJcbiAgICAgICAgdHJ5IHsgcmV0dXJuIEpTT04ucGFyc2UoYXdhaXQgcmVhZEZpbGUoYCR7cGF0aH0ubWV0YWAsICd1dGY4JykpIGFzIEFzc2V0TWV0YTsgfVxyXG4gICAgICAgIGNhdGNoIChlcnJvcikge1xyXG4gICAgICAgICAgICBpZiAoKGVycm9yIGFzIE5vZGVKUy5FcnJub0V4Y2VwdGlvbikuY29kZSA9PT0gJ0VOT0VOVCcpIHJldHVybiBudWxsO1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoYOaXoOazleivu+WPluW3suaciei1hOa6kCBNZXRh77yM5LiN5Lya6KaG55uW77yaJHt1cmx977ybJHtTdHJpbmcoZXJyb3IpfWApO1xyXG4gICAgICAgIH1cclxuICAgIH1cclxuXHJcbiAgICBwcml2YXRlIGFzeW5jIGNvbnRlbnRzQXQodXJsOiBzdHJpbmcpOiBQcm9taXNlPEJ1ZmZlciB8IG51bGw+IHtcclxuICAgICAgICBjb25zdCBwYXRoID0gdGhpcy5wYXRoRm9yKHVybCk7XHJcbiAgICAgICAgaWYgKCFwYXRoKSByZXR1cm4gbnVsbDtcclxuICAgICAgICB0cnkgeyByZXR1cm4gYXdhaXQgcmVhZEZpbGUocGF0aCk7IH1cclxuICAgICAgICBjYXRjaCAoZXJyb3IpIHsgaWYgKChlcnJvciBhcyBOb2RlSlMuRXJybm9FeGNlcHRpb24pLmNvZGUgPT09ICdFTk9FTlQnKSByZXR1cm4gbnVsbDsgdGhyb3cgZXJyb3I7IH1cclxuICAgIH1cclxuXHJcbiAgICBwcml2YXRlIGFzeW5jIHJlYWRJZGVudGl0eShtZXRhOiBBc3NldE1ldGEgfCBudWxsLCBrbm93bklkcz86IFJlYWRvbmx5U2V0PHN0cmluZz4pOlxyXG4gICAgICAgIFByb21pc2U8eyBpZGVudGl0eT86IFNvdXJjZUlkZW50aXR5OyBsZWdhY3k/OiBib29sZWFuIH0+IHtcclxuICAgICAgICBpZiAoIW1ldGE/LnV1aWQpIHJldHVybiB7fTtcclxuICAgICAgICBpZiAoIWtub3duSWRzIHx8IGtub3duSWRzLmhhcyhub3JtYWxpemVDb2Nvc1V1aWQobWV0YS51dWlkKSkpIHtcclxuICAgICAgICAgICAgY29uc3QgcmF3ID0gYXdhaXQgcmVhZEZpZ21hRGF0YSh0aGlzLmlkZW50aXR5Um9vdCwgJ2ltYWdlcycsIG1ldGEudXVpZCk7XHJcbiAgICAgICAgICAgIGlmIChyYXcgIT09IHVuZGVmaW5lZCkge1xyXG4gICAgICAgICAgICAgICAgY29uc3QgaWRlbnRpdHkgPSBwYXJzZUlkZW50aXR5KHJhdyk7XHJcbiAgICAgICAgICAgICAgICBpZiAoIWlkZW50aXR5KSB0aHJvdyBuZXcgRXJyb3IoYOWbvueJh+adpea6kOiusOW9leW3suaNn+Wdj++8jOW3suWBnOatouabtOaWsO+8miR7bWV0YS51dWlkfWApO1xyXG4gICAgICAgICAgICAgICAgcmV0dXJuIHsgaWRlbnRpdHkgfTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgIH1cclxuICAgICAgICByZXR1cm4geyBpZGVudGl0eTogcGFyc2VJZGVudGl0eShtZXRhLnVzZXJEYXRhPy5maWdtYUltcG9ydGVyKSwgbGVnYWN5OiB0cnVlIH07XHJcbiAgICB9XHJcblxyXG4gICAgcHJpdmF0ZSBtYXBwZWRVcmxzKGtleTogc3RyaW5nKTogc3RyaW5nW10ge1xyXG4gICAgICAgIHJldHVybiBbLi4udGhpcy5pbmRleGVkLmVudHJpZXMoKV1cclxuICAgICAgICAgICAgLmZpbHRlcigoWywgaWRlbnRpdHldKSA9PiBpZGVudGl0eT8uc291cmNlc1trZXldKVxyXG4gICAgICAgICAgICAuc29ydCgoW2EsIGxlZnRdLCBbYiwgcmlnaHRdKSA9PiByaWdodCEuc291cmNlc1trZXldIC0gbGVmdCEuc291cmNlc1trZXldIHx8IGEubG9jYWxlQ29tcGFyZShiKSlcclxuICAgICAgICAgICAgLm1hcCgoW3VybF0pID0+IHVybCk7XHJcbiAgICB9XHJcblxyXG4gICAgcHJpdmF0ZSBhc3luYyBpbmRleEFzc2V0cygpOiBQcm9taXNlPHZvaWQ+IHtcclxuICAgICAgICBjb25zdCByb290ID0gdGhpcy5pZGVudGl0eVJvb3Q7XHJcbiAgICAgICAgY29uc3QgY3VycmVudFZlcnNpb24gPSBhc3NldEluZGV4VmVyc2lvbnMuZ2V0KHJvb3QpID8/IDA7XHJcbiAgICAgICAgaWYgKHRoaXMuaW5kZXhQcm9taXNlICYmIHRoaXMuaW5kZXhWZXJzaW9uID09PSBjdXJyZW50VmVyc2lvbikgcmV0dXJuIHRoaXMuaW5kZXhQcm9taXNlO1xyXG4gICAgICAgIHRoaXMuaW5kZXhWZXJzaW9uID0gY3VycmVudFZlcnNpb247XHJcbiAgICAgICAgdGhpcy5pbmRleGVkLmNsZWFyKCk7XHJcbiAgICAgICAgY29uc3Qgc2NhbiA9IGFzeW5jIChmb2xkZXI6IHN0cmluZywga25vd25JZHM6IFJlYWRvbmx5U2V0PHN0cmluZz4pOiBQcm9taXNlPHZvaWQ+ID0+IHtcclxuICAgICAgICAgICAgY29uc3QgZW50cmllcyA9IGF3YWl0IHJlYWRkaXIoZm9sZGVyLCB7IHdpdGhGaWxlVHlwZXM6IHRydWUgfSk7XHJcbiAgICAgICAgICAgIGVudHJpZXMuc29ydCgoYSwgYikgPT4gYS5uYW1lLmxvY2FsZUNvbXBhcmUoYi5uYW1lKSk7XHJcbiAgICAgICAgICAgIGZvciAoY29uc3QgZW50cnkgb2YgZW50cmllcykge1xyXG4gICAgICAgICAgICAgICAgY29uc3QgcGF0aCA9IGpvaW4oZm9sZGVyLCBlbnRyeS5uYW1lKTtcclxuICAgICAgICAgICAgICAgIC8vIEhpZGRlbiBkaXJlY3Rvcmllcy9hc3NldHMgcGFydGljaXBhdGUgZXhhY3RseSBsaWtlIHZpc2libGUgb25lcy5cclxuICAgICAgICAgICAgICAgIC8vIERvIG5vdCBmb2xsb3cgZGlyZWN0b3J5IHN5bWxpbmtzIG91dHNpZGUgdGhlIHByb2plY3QuXHJcbiAgICAgICAgICAgICAgICBpZiAoZW50cnkuaXNEaXJlY3RvcnkoKSkgYXdhaXQgc2NhbihwYXRoLCBrbm93bklkcyk7XHJcbiAgICAgICAgICAgICAgICBlbHNlIGlmIChlbnRyeS5pc0ZpbGUoKSAmJiAvXFwuKHBuZ3xqcGU/Z3x3ZWJwfGdpZnxibXB8c3ZnKVxcLm1ldGEkL2kudGVzdChlbnRyeS5uYW1lKSkge1xyXG4gICAgICAgICAgICAgICAgICAgIGNvbnN0IHVybCA9IGBkYjovLyR7cmVsYXRpdmUocm9vdCwgcGF0aC5zbGljZSgwLCAtNSkpLnJlcGxhY2UoL1xcXFwvZywgJy8nKX1gO1xyXG4gICAgICAgICAgICAgICAgICAgIGNvbnN0IG1ldGEgPSBhd2FpdCB0aGlzLmRpc2tNZXRhKHVybCk7XHJcbiAgICAgICAgICAgICAgICAgICAgaWYgKG1ldGEpIHRoaXMuaW5kZXhlZC5zZXQodXJsLCAoYXdhaXQgdGhpcy5yZWFkSWRlbnRpdHkobWV0YSwga25vd25JZHMpKS5pZGVudGl0eSk7XHJcbiAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICB9O1xyXG4gICAgICAgIC8vIExpc3Qgb25jZSB0byBhdm9pZCBhbiBleHRyYSBkaXNrIGxvb2t1cCBwZXIgdW5yZWxhdGVkIHByb2plY3QgaW1hZ2UuXHJcbiAgICAgICAgdGhpcy5pbmRleFByb21pc2UgPSBsaXN0RmlnbWFEYXRhSWRzKHJvb3QsICdpbWFnZXMnKVxyXG4gICAgICAgICAgICAudGhlbigoa25vd25JZHMpID0+IHNjYW4oam9pbihyb290LCAnYXNzZXRzJyksIGtub3duSWRzKSlcclxuICAgICAgICAgICAgLmNhdGNoKChlcnJvcikgPT4ge1xyXG4gICAgICAgICAgICAgICAgdGhpcy5pbmRleFByb21pc2UgPSB1bmRlZmluZWQ7XHJcbiAgICAgICAgICAgICAgICB0aGlzLmluZGV4ZWQuY2xlYXIoKTtcclxuICAgICAgICAgICAgICAgIHRocm93IGVycm9yO1xyXG4gICAgICAgICAgICB9KTtcclxuICAgICAgICByZXR1cm4gdGhpcy5pbmRleFByb21pc2U7XHJcbiAgICB9XHJcblxyXG4gICAgcHJpdmF0ZSBhc3luYyBhdmFpbGFibGVJbmZvKHVybDogc3RyaW5nKTogUHJvbWlzZTxBc3NldEluZm8gfCBudWxsPiB7XHJcbiAgICAgICAgbGV0IGluZm8gPSBhd2FpdCBxdWVyeUFzc2V0KHVybCk7XHJcbiAgICAgICAgaWYgKCFpbmZvKSB7XHJcbiAgICAgICAgICAgIGNvbnN0IG1ldGEgPSBhd2FpdCB0aGlzLmRpc2tNZXRhKHVybCk7XHJcbiAgICAgICAgICAgIGlmIChtZXRhPy51dWlkKSBpbmZvID0gYXdhaXQgcXVlcnlBc3NldChtZXRhLnV1aWQpO1xyXG4gICAgICAgICAgICBpZiAoIWluZm8gJiYgKG1ldGEgfHwgYXdhaXQgdGhpcy5jb250ZW50c0F0KHVybCkpKSB7XHJcbiAgICAgICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoYOW3suaciei1hOa6kOWwmuacquiiqyBDb2NvcyDotYTmupDmlbDmja7lupPor4bliKvvvIzor7fnrYnlvoXlr7zlhaXlrozmiJDlkI7ph43or5XvvIzkuI3kvJrlj6blu7rlia/mnKzvvJoke3VybH1gKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgIH1cclxuICAgICAgICBpZiAoaW5mbz8uaW52YWxpZCkgdGhyb3cgbmV3IEVycm9yKGBDb2NvcyDotYTmupDml6DmlYjvvIzkuI3kvJropobnm5blhbYgTWV0Ye+8miR7dXJsfWApO1xyXG4gICAgICAgIGlmIChpbmZvICYmICFpbmZvLmltcG9ydGVkKSBpbmZvID0gYXdhaXQgd2FpdEZvckFzc2V0KGluZm8udXJsIHx8IHVybCwgZmFsc2UsIGluZm8udXVpZCk7XHJcbiAgICAgICAgcmV0dXJuIGluZm87XHJcbiAgICB9XHJcblxyXG4gICAgYXN5bmMgZXhpc3RpbmdGb3JTb3VyY2Uoc291cmNlS2V5OiBzdHJpbmcsIG9wdGlvbnM/OiBBc3NldExvb2t1cE9wdGlvbnMpOiBQcm9taXNlPFNwcml0ZUFzc2V0U3BlYyB8IG51bGw+IHtcclxuICAgICAgICByZXR1cm4gbG9ja2VkKHRoaXMucHJvamVjdFJvb3QgPz8gdGhpcy5mb2xkZXIsIGFzeW5jICgpID0+IHtcclxuICAgICAgICAgICAgYXdhaXQgdGhpcy5pbmRleEFzc2V0cygpO1xyXG4gICAgICAgICAgICBjb25zdCBrZXkgPSBoYXNoKHNvdXJjZUtleSk7XHJcbiAgICAgICAgICAgIGZvciAoY29uc3QgdXJsIG9mIHRoaXMubWFwcGVkVXJscyhrZXkpKSB7XHJcbiAgICAgICAgICAgICAgICBjb25zdCBtZXRhID0gYXdhaXQgdGhpcy5kaXNrTWV0YSh1cmwpO1xyXG4gICAgICAgICAgICAgICAgaWYgKCFtZXRhKSBjb250aW51ZTtcclxuICAgICAgICAgICAgICAgIGNvbnN0IHsgaWRlbnRpdHksIGxlZ2FjeSB9ID0gYXdhaXQgdGhpcy5yZWFkSWRlbnRpdHkobWV0YSk7XHJcbiAgICAgICAgICAgICAgICBjb25zdCBjb250ZW50cyA9IGF3YWl0IHRoaXMuY29udGVudHNBdCh1cmwpO1xyXG4gICAgICAgICAgICAgICAgaWYgKCFpZGVudGl0eT8uc291cmNlc1trZXldIHx8IGlkZW50aXR5LnBlbmRpbmcgfHwgIWNvbnRlbnRzIHx8IGhhc2goY29udGVudHMpICE9PSBpZGVudGl0eS5jb250ZW50SGFzaCkgY29udGludWU7XHJcbiAgICAgICAgICAgICAgICBjb25zdCB0aWxlZCA9IGlkZW50aXR5LmNvbmZpZyA9PT0gY29uZmlnS2V5KHVuZGVmaW5lZCwgdHJ1ZSk7XHJcbiAgICAgICAgICAgICAgICBpZiAob3B0aW9ucz8udGlsZWQgIT09IHVuZGVmaW5lZCAmJiBvcHRpb25zLnRpbGVkICE9PSB0aWxlZCkgY29udGludWU7XHJcbiAgICAgICAgICAgICAgICBpZiAob3B0aW9ucz8uc2xpY2VkICE9PSB1bmRlZmluZWQgJiYgb3B0aW9ucy5zbGljZWQgIT09IGhhc1NsaWNlZEJvcmRlcnMobWV0YSkpIGNvbnRpbnVlO1xyXG4gICAgICAgICAgICAgICAgaWYgKG9wdGlvbnM/LmJvcmRlcnMgJiYgaWRlbnRpdHkuY29uZmlnICE9PSBjb25maWdLZXkob3B0aW9ucy5ib3JkZXJzLCBvcHRpb25zLnRpbGVkKSkgY29udGludWU7XHJcbiAgICAgICAgICAgICAgICBpZiAoaWRlbnRpdHkuY29uZmlnICE9PSBzdG9yZWRDb25maWcobWV0YSwgdGlsZWQpIHx8ICF2YWxpZENvbmZpZ3VyYXRpb24obWV0YSwgdGlsZWQpKSBjb250aW51ZTtcclxuICAgICAgICAgICAgICAgIGNvbnN0IGFzc2V0ID0gYXdhaXQgdGhpcy5leGlzdGluZyh1cmwsIHRpbGVkKTtcclxuICAgICAgICAgICAgICAgIGlmIChhc3NldCkge1xyXG4gICAgICAgICAgICAgICAgICAgIGlmIChsZWdhY3kpIGF3YWl0IHRoaXMuc2F2ZUlkZW50aXR5KHVybCwgbWV0YS51dWlkLCBpZGVudGl0eSk7XHJcbiAgICAgICAgICAgICAgICAgICAgdGhpcy5ldmVudHMucHVzaCh7IHNvdXJjZUtleToga2V5LCB1cmw6IGFzc2V0LnVybCwgYWN0aW9uOiAncmV1c2VkJywgcmVhc29uOiAn5rqQ5qCH6K+G44CB5YaF5a6544CBU3ByaXRlRnJhbWUgVVVJRCDkuI7liIfniYfphY3nva7lnYflt7Lpqozor4EnIH0pO1xyXG4gICAgICAgICAgICAgICAgICAgIHJldHVybiBhc3NldDtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICByZXR1cm4gbnVsbDtcclxuICAgICAgICB9KTtcclxuICAgIH1cclxuXHJcbiAgICBhc3luYyByZXNvbHZlKHVybDogc3RyaW5nLCBjb250ZW50czogQnVmZmVyIHwgc3RyaW5nLCBvcHRpb25zOiBBc3NldFJlc29sdmVPcHRpb25zKTogUHJvbWlzZTxTcHJpdGVBc3NldFNwZWM+IHtcclxuICAgICAgICByZXR1cm4gbG9ja2VkKHRoaXMucHJvamVjdFJvb3QgPz8gdGhpcy5mb2xkZXIsIGFzeW5jICgpID0+IHtcclxuICAgICAgICAgICAgaWYgKCFvcHRpb25zLnNvdXJjZUtleS50cmltKCkpIHRocm93IG5ldyBFcnJvcign6LWE5rqQ5rqQ5qCH6K+G5LiN6IO95Li656m644CCJyk7XHJcbiAgICAgICAgICAgIGF3YWl0IHRoaXMuaW5kZXhBc3NldHMoKTtcclxuICAgICAgICAgICAgY29uc3Qgc291cmNlS2V5ID0gaGFzaChvcHRpb25zLnNvdXJjZUtleSk7XHJcbiAgICAgICAgICAgIGNvbnN0IGJ5dGVzID0gdHlwZW9mIGNvbnRlbnRzID09PSAnc3RyaW5nJyA/IEJ1ZmZlci5mcm9tKGNvbnRlbnRzLCAndXRmOCcpIDogY29udGVudHM7XHJcbiAgICAgICAgICAgIGNvbnN0IGlucHV0SGFzaCA9IGhhc2goYnl0ZXMpO1xyXG4gICAgICAgICAgICBsZXQganBlZ0hhc2g6IHN0cmluZyB8IHVuZGVmaW5lZDtcclxuICAgICAgICAgICAgY29uc3QgY29uZmlnID0gY29uZmlnS2V5KG9wdGlvbnMuYm9yZGVycywgb3B0aW9ucy50aWxlZCk7XHJcbiAgICAgICAgICAgIGNvbnN0IG5hbWVkID0gWy4uLnRoaXMuaW5kZXhlZC5rZXlzKCldLmZpbHRlcigoY2FuZGlkYXRlKSA9PiBub3JtYWxpemVkKGJhc2VuYW1lKGNhbmRpZGF0ZSwgZXh0bmFtZShjYW5kaWRhdGUpKSlcclxuICAgICAgICAgICAgICAgID09PSBub3JtYWxpemVkKGJhc2VuYW1lKHVybCwgZXh0bmFtZSh1cmwpKSkpO1xyXG4gICAgICAgICAgICBjb25zdCBjYW5kaWRhdGVzID0gWy4uLm5ldyBTZXQoWy4uLnRoaXMubWFwcGVkVXJscyhzb3VyY2VLZXkpLCB1cmwsXHJcbiAgICAgICAgICAgICAgICAuLi4oL1xcLnBuZyQvaS50ZXN0KHVybCkgPyBbdXJsLnJlcGxhY2UoL1xcLnBuZyQvaSwgJy5qcGcnKSwgdXJsLnJlcGxhY2UoL1xcLnBuZyQvaSwgJy5qcGVnJyldIDogW10pLCAuLi5uYW1lZF0pXTtcclxuICAgICAgICAgICAgbGV0IG93blVwZGF0ZTogc3RyaW5nIHwgdW5kZWZpbmVkO1xyXG4gICAgICAgICAgICBmb3IgKGNvbnN0IGNhbmRpZGF0ZSBvZiBjYW5kaWRhdGVzKSB7XHJcbiAgICAgICAgICAgICAgICBjb25zdCBpbmZvID0gYXdhaXQgdGhpcy5hdmFpbGFibGVJbmZvKGNhbmRpZGF0ZSk7XHJcbiAgICAgICAgICAgICAgICBpZiAoIWluZm8pIGNvbnRpbnVlO1xyXG4gICAgICAgICAgICAgICAgY29uc3QgbWV0YSA9IGF3YWl0IGFzc2V0UmVxdWVzdCgnYXNzZXQtZGInLCAncXVlcnktYXNzZXQtbWV0YScsIGluZm8udXVpZCkgYXMgQXNzZXRNZXRhIHwgbnVsbDtcclxuICAgICAgICAgICAgICAgIGNvbnN0IHsgaWRlbnRpdHkgfSA9IGF3YWl0IHRoaXMucmVhZElkZW50aXR5KG1ldGEpO1xyXG4gICAgICAgICAgICAgICAgY29uc3Qgc3RvcmVkID0gYXdhaXQgdGhpcy5jb250ZW50c0F0KGNhbmRpZGF0ZSk7XHJcbiAgICAgICAgICAgICAgICBjb25zdCBwZW5kaW5nT3duZWQgPSBpZGVudGl0eT8ucGVuZGluZz8uc291cmNlS2V5ID09PSBzb3VyY2VLZXlcclxuICAgICAgICAgICAgICAgICAgICAmJiBPYmplY3Qua2V5cyhpZGVudGl0eS5zb3VyY2VzKS5sZW5ndGggPT09IDE7XHJcbiAgICAgICAgICAgICAgICBjb25zdCB2ZXJpZmllZCA9IHN0b3JlZCAmJiAoIWlkZW50aXR5IHx8IGhhc2goc3RvcmVkKSA9PT0gaWRlbnRpdHkuY29udGVudEhhc2hcclxuICAgICAgICAgICAgICAgICAgICB8fCAocGVuZGluZ093bmVkICYmIGhhc2goc3RvcmVkKSA9PT0gaWRlbnRpdHkucGVuZGluZyEuY29udGVudEhhc2gpKTtcclxuICAgICAgICAgICAgICAgIGlmICh2ZXJpZmllZCAmJiAvXFwuanBlP2ckL2kudGVzdChjYW5kaWRhdGUpICYmIGlzUG5nKGJ5dGVzKSAmJiAhaWRlbnRpdHk/LmlucHV0SGFzaCAmJiAhanBlZ0hhc2gpIHtcclxuICAgICAgICAgICAgICAgICAgICBjb25zdCBwcmVwYXJlZCA9IHByZXBhcmVOZXdSYXN0ZXIoYnl0ZXMpO1xyXG4gICAgICAgICAgICAgICAgICAgIGlmIChwcmVwYXJlZC5leHRlbnNpb24gPT09ICdqcGcnKSBqcGVnSGFzaCA9IGhhc2gocHJlcGFyZWQuY29udGVudHMpO1xyXG4gICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAgICAgY29uc3Qgc2FtZUNvbnRlbnRzID0gdmVyaWZpZWQgJiYgKGhhc2goc3RvcmVkISkgPT09IGlucHV0SGFzaCB8fCBpZGVudGl0eT8uaW5wdXRIYXNoID09PSBpbnB1dEhhc2hcclxuICAgICAgICAgICAgICAgICAgICB8fCAoanBlZ0hhc2ggJiYgaGFzaChzdG9yZWQhKSA9PT0ganBlZ0hhc2gpKTtcclxuICAgICAgICAgICAgICAgIGNvbnN0IHNhbWVDb25maWcgPSBjb25maWcgPT09IHN0b3JlZENvbmZpZyhtZXRhLCBvcHRpb25zLnRpbGVkKVxyXG4gICAgICAgICAgICAgICAgICAgICYmICghaWRlbnRpdHkgfHwgaWRlbnRpdHkuY29uZmlnID09PSBjb25maWcpXHJcbiAgICAgICAgICAgICAgICAgICAgJiYgdmFsaWRDb25maWd1cmF0aW9uKG1ldGEsIEJvb2xlYW4ob3B0aW9ucy50aWxlZCkpXHJcbiAgICAgICAgICAgICAgICAgICAgJiYgKCFvcHRpb25zLnRpbGVkIHx8IGlkZW50aXR5Py5jb25maWcgPT09IGNvbmZpZyk7XHJcbiAgICAgICAgICAgICAgICBpZiAoc2FtZUNvbnRlbnRzICYmIHNhbWVDb25maWcpIHtcclxuICAgICAgICAgICAgICAgICAgICBjb25zdCBhc3NldCA9IGF3YWl0IHRoaXMuZXhpc3RpbmcoY2FuZGlkYXRlLCBvcHRpb25zLnRpbGVkKTtcclxuICAgICAgICAgICAgICAgICAgICBpZiAoYXNzZXQpIHtcclxuICAgICAgICAgICAgICAgICAgICAgICAgYXdhaXQgdGhpcy5iaW5kSWRlbnRpdHkoY2FuZGlkYXRlLCBpbmZvLCBtZXRhLCBzb3VyY2VLZXksIGlucHV0SGFzaCwgY29uZmlnLCBoYXNoKHN0b3JlZCEpKTtcclxuICAgICAgICAgICAgICAgICAgICAgICAgdGhpcy5ldmVudHMucHVzaCh7IHNvdXJjZUtleSwgdXJsOiBjYW5kaWRhdGUsIGFjdGlvbjogJ3JldXNlZCcsIHJlYXNvbjogaWRlbnRpdHk/LnNvdXJjZXNbc291cmNlS2V5XVxyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgPyAn5rqQ5pig5bCE5ZG95Lit77yM5YaF5a655LiO5YiH54mH6YWN572u5LiA6Ie0JyA6ICflkIzlkI3otYTmupDlhoXlrrnkuI7liIfniYfphY3nva7kuIDoh7TvvIzlt7Lnu5HlrprmupDmoIfor4YnIH0pO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICByZXR1cm4gYXNzZXQ7XHJcbiAgICAgICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAgICAgaWYgKGlkZW50aXR5Py5zb3VyY2VzW3NvdXJjZUtleV0gJiYgT2JqZWN0LmtleXMoaWRlbnRpdHkuc291cmNlcykubGVuZ3RoID09PSAxICYmIHZlcmlmaWVkXHJcbiAgICAgICAgICAgICAgICAgICAgJiYgKCEvXFwuanBlP2ckL2kudGVzdChjYW5kaWRhdGUpIHx8ICFpc1BuZyhieXRlcykgfHwgcHJlcGFyZU5ld1Jhc3RlcihieXRlcykuZXh0ZW5zaW9uID09PSAnanBnJykpIHtcclxuICAgICAgICAgICAgICAgICAgICBvd25VcGRhdGUgPz89IGNhbmRpZGF0ZTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAvLyBPbmx5IGFuIGV4Y2x1c2l2ZWx5IG93bmVkIHNvdXJjZSBtYXkgdXBkYXRlIHBpeGVscy9tZXRhZGF0YSBpbiBwbGFjZS5cclxuICAgICAgICAgICAgLy8gQSBzaGFyZWQgb3IgbGVnYWN5IGFzc2V0IGFsd2F5cyBrZWVwcyBpdHMgdmFsaWQgcmVmZXJlbmNlcyBhbmQgYnl0ZXMuXHJcbiAgICAgICAgICAgIGxldCB0YXJnZXQgPSBvd25VcGRhdGUgPz8gdXJsO1xyXG4gICAgICAgICAgICBsZXQgZXhpc3RlZCA9IEJvb2xlYW4oYXdhaXQgdGhpcy5hdmFpbGFibGVJbmZvKHRhcmdldCkpO1xyXG4gICAgICAgICAgICBsZXQgaXNvbGF0ZWQgPSBmYWxzZTtcclxuICAgICAgICAgICAgaWYgKCFvd25VcGRhdGUgJiYgIWV4aXN0ZWQgJiYgL1xcLnBuZyQvaS50ZXN0KHRhcmdldCkgJiYgcHJlcGFyZU5ld1Jhc3RlcihieXRlcykuZXh0ZW5zaW9uID09PSAnanBnJykge1xyXG4gICAgICAgICAgICAgICAgdGFyZ2V0ID0gdGFyZ2V0LnJlcGxhY2UoL1xcLnBuZyQvaSwgJy5qcGcnKTtcclxuICAgICAgICAgICAgICAgIGV4aXN0ZWQgPSBCb29sZWFuKGF3YWl0IHRoaXMuYXZhaWxhYmxlSW5mbyh0YXJnZXQpKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBpZiAoIW93blVwZGF0ZSAmJiBleGlzdGVkKSB7XHJcbiAgICAgICAgICAgICAgICBpc29sYXRlZCA9IHRydWU7XHJcbiAgICAgICAgICAgICAgICBjb25zdCBleHRlbnNpb24gPSBleHRuYW1lKHRhcmdldCk7XHJcbiAgICAgICAgICAgICAgICB0YXJnZXQgPSBgJHt0YXJnZXQuc2xpY2UoMCwgLWV4dGVuc2lvbi5sZW5ndGgpfV9fJHtoYXNoKGAke2lucHV0SGFzaH06JHtjb25maWd9YCkuc2xpY2UoMCwgMTIpfSR7ZXh0ZW5zaW9ufWA7XHJcbiAgICAgICAgICAgICAgICBleGlzdGVkID0gQm9vbGVhbihhd2FpdCB0aGlzLmF2YWlsYWJsZUluZm8odGFyZ2V0KSk7XHJcbiAgICAgICAgICAgICAgICBpZiAoZXhpc3RlZCkge1xyXG4gICAgICAgICAgICAgICAgICAgIGNvbnN0IHN0b3JlZCA9IGF3YWl0IHRoaXMuY29udGVudHNBdCh0YXJnZXQpO1xyXG4gICAgICAgICAgICAgICAgICAgIGNvbnN0IGluZm8gPSBhd2FpdCB0aGlzLmF2YWlsYWJsZUluZm8odGFyZ2V0KTtcclxuICAgICAgICAgICAgICAgICAgICBjb25zdCBtZXRhID0gaW5mbyA/IGF3YWl0IGFzc2V0UmVxdWVzdCgnYXNzZXQtZGInLCAncXVlcnktYXNzZXQtbWV0YScsIGluZm8udXVpZCkgYXMgQXNzZXRNZXRhIHwgbnVsbCA6IG51bGw7XHJcbiAgICAgICAgICAgICAgICAgICAgY29uc3QgeyBpZGVudGl0eSB9ID0gYXdhaXQgdGhpcy5yZWFkSWRlbnRpdHkobWV0YSk7XHJcbiAgICAgICAgICAgICAgICAgICAgaWYgKCFzdG9yZWQgfHwgKGhhc2goc3RvcmVkKSAhPT0gaW5wdXRIYXNoICYmIGlkZW50aXR5Py5pbnB1dEhhc2ggIT09IGlucHV0SGFzaClcclxuICAgICAgICAgICAgICAgICAgICAgICAgfHwgc3RvcmVkQ29uZmlnKG1ldGEsIG9wdGlvbnMudGlsZWQpICE9PSBjb25maWcgfHwgIXZhbGlkQ29uZmlndXJhdGlvbihtZXRhLCBCb29sZWFuKG9wdGlvbnMudGlsZWQpKSkge1xyXG4gICAgICAgICAgICAgICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoYOi1hOa6kOWPmOS9k+WcsOWdgOiiq+S4jeWQjOWGheWuueaIluWIh+eJh+mFjee9ruWNoOeUqO+8jOS4jeS8muimhueblu+8miR7dGFyZ2V0fWApO1xyXG4gICAgICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgICAgICBjb25zdCBhc3NldCA9IGF3YWl0IHRoaXMuZXhpc3RpbmcodGFyZ2V0LCBvcHRpb25zLnRpbGVkKTtcclxuICAgICAgICAgICAgICAgICAgICBpZiAoYXNzZXQgJiYgaW5mbykge1xyXG4gICAgICAgICAgICAgICAgICAgICAgICBhd2FpdCB0aGlzLmJpbmRJZGVudGl0eSh0YXJnZXQsIGluZm8sIG1ldGEsIHNvdXJjZUtleSwgaW5wdXRIYXNoLCBjb25maWcsIGhhc2goc3RvcmVkKSk7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIHRoaXMuZXZlbnRzLnB1c2goeyBzb3VyY2VLZXksIHVybDogdGFyZ2V0LCBhY3Rpb246ICdyZXVzZWQnLCByZWFzb246ICfph43or5Xlkb3kuK3lt7LliJvlu7rnmoTnqLPlrprlj5jkvZPvvIzkv53nlZnljp8gVVVJRCcgfSk7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIHJldHVybiBhc3NldDtcclxuICAgICAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKG93blVwZGF0ZSkgYXdhaXQgdGhpcy5iZWdpblVwZGF0ZShvd25VcGRhdGUsIGJ5dGVzLCBzb3VyY2VLZXksIGlucHV0SGFzaCwgY29uZmlnKTtcclxuICAgICAgICAgICAgY29uc3Qgd3JpdGVCb3JkZXJzID0gb3duVXBkYXRlICYmICFvcHRpb25zLnRpbGVkICYmICFvcHRpb25zLmJvcmRlcnNcclxuICAgICAgICAgICAgICAgID8geyBsZWZ0OiAwLCByaWdodDogMCwgdG9wOiAwLCBib3R0b206IDAgfSA6IG9wdGlvbnMuYm9yZGVycztcclxuICAgICAgICAgICAgLy8gcmVzb2x2ZSBhbHJlYWR5IHNlbGVjdGVkIGEgdmVyaWZpZWQgZGVzdGluYXRpb24uIEEgbGVnYWN5IHdyaXRlJ3NcclxuICAgICAgICAgICAgLy8gUE5H4oaSSlBHIGFsaWFzIG11c3Qgbm90IHJlZGlyZWN0IGEgZGlmZmVyZW50IHNvdXJjZS9hbHBoYSB2YXJpYW50LlxyXG4gICAgICAgICAgICB0aGlzLndyaXRlVGFyZ2V0cy5kZWxldGUodGFyZ2V0KTtcclxuICAgICAgICAgICAgY29uc3QgYXNzZXQgPSBhd2FpdCB0aGlzLndyaXRlKHRhcmdldCwgYnl0ZXMsIHdyaXRlQm9yZGVycywgb3B0aW9ucy50aWxlZCk7XHJcbiAgICAgICAgICAgIGNvbnN0IGluZm8gPSBhd2FpdCB0aGlzLmF2YWlsYWJsZUluZm8oYXNzZXQudXJsKTtcclxuICAgICAgICAgICAgaWYgKCFpbmZvKSB0aHJvdyBuZXcgRXJyb3IoYOaXoOazleehruiupOi1hOa6kCBVVUlE77yaJHthc3NldC51cmx9YCk7XHJcbiAgICAgICAgICAgIGNvbnN0IG1ldGEgPSBhd2FpdCBhc3NldFJlcXVlc3QoJ2Fzc2V0LWRiJywgJ3F1ZXJ5LWFzc2V0LW1ldGEnLCBpbmZvLnV1aWQpIGFzIEFzc2V0TWV0YSB8IG51bGw7XHJcbiAgICAgICAgICAgIGNvbnN0IHN0b3JlZCA9IGF3YWl0IHRoaXMuY29udGVudHNBdChhc3NldC51cmwpO1xyXG4gICAgICAgICAgICAvLyBBIGZhaWxlZCBpbnNldCBzYXZlIHN0aWxsIHByb2R1Y2VkIHRoaXMgc291cmNlJ3MgaW1hZ2UuIEJpbmQgdGhlXHJcbiAgICAgICAgICAgIC8vIGFjdHVhbCBzdG9yZWQgY29uZmlndXJhdGlvbiBzbyB0aGUgc2xpY2VkIHdyaXRlciBjYW4gcmVzdG9yZSBpdHNcclxuICAgICAgICAgICAgLy8gZnVsbCBQTkcgaW4gcGxhY2UsIHJhdGhlciB0aGFuIGxlYXZpbmcgYW4gdW5vd25lZCBjb21wYWN0IGNvcHkuXHJcbiAgICAgICAgICAgIC8vIEEgbGF0ZXIgc2xpY2VkIGxvb2t1cCBtdXN0IHN0aWxsIHJlamVjdCB0aGUgdW52ZXJpZmllZCBib3JkZXJzLlxyXG4gICAgICAgICAgICBjb25zdCBib3VuZENvbmZpZyA9IGFzc2V0LnNsaWNlRmFsbGJhY2sgPyBzdG9yZWRDb25maWcobWV0YSwgQm9vbGVhbihvcHRpb25zLnRpbGVkKSkgOiBjb25maWc7XHJcbiAgICAgICAgICAgIGF3YWl0IHRoaXMuYmluZElkZW50aXR5KGFzc2V0LnVybCwgaW5mbywgbWV0YSwgc291cmNlS2V5LCBpbnB1dEhhc2gsIGJvdW5kQ29uZmlnLCBoYXNoKHN0b3JlZCA/PyBieXRlcykpO1xyXG4gICAgICAgICAgICB0aGlzLmV2ZW50cy5wdXNoKHsgc291cmNlS2V5LCB1cmw6IGFzc2V0LnVybCwgYWN0aW9uOiBhc3NldC5zbGljZUZhbGxiYWNrID8gJ2ZhbGxiYWNrJyA6IGV4aXN0ZWQgPyAndXBkYXRlZCcgOiAnY3JlYXRlZCcsXHJcbiAgICAgICAgICAgICAgICByZWFzb246IGFzc2V0LnNsaWNlRmFsbGJhY2sgPz8gKG93blVwZGF0ZSA/ICflkIzmupDotYTmupDni6zljaDvvIzljp/kvY3mm7TmlrDlubbkv53nlZkgVVVJRCDkuI4gTWV0YSdcclxuICAgICAgICAgICAgICAgICAgICA6IGlzb2xhdGVkID8gJ+WQjOWQjeWGheWuueaIluWIh+eJh+mFjee9ruWGsueqge+8jOWIm+W7uueos+WumuWPmOS9k+W5tuS/neeVmeW3suaciei1hOa6kCcgOiAn5pyq5om+5Yiw5YaF5a655Y+K5YiH54mH6YWN572u55u456ym55qE5bey5pyJ6LWE5rqQJykgfSk7XHJcbiAgICAgICAgICAgIHJldHVybiBhc3NldDtcclxuICAgICAgICB9KTtcclxuICAgIH1cclxuXHJcbiAgICBwcml2YXRlIGFzeW5jIGJlZ2luVXBkYXRlKHVybDogc3RyaW5nLCBieXRlczogQnVmZmVyLCBzb3VyY2VLZXk6IHN0cmluZywgaW5wdXRIYXNoOiBzdHJpbmcsIGNvbmZpZzogc3RyaW5nKTogUHJvbWlzZTx2b2lkPiB7XHJcbiAgICAgICAgY29uc3QgaW5mbyA9IGF3YWl0IHRoaXMuYXZhaWxhYmxlSW5mbyh1cmwpO1xyXG4gICAgICAgIGNvbnN0IG1ldGEgPSBpbmZvID8gYXdhaXQgYXNzZXRSZXF1ZXN0KCdhc3NldC1kYicsICdxdWVyeS1hc3NldC1tZXRhJywgaW5mby51dWlkKSBhcyBBc3NldE1ldGEgfCBudWxsIDogbnVsbDtcclxuICAgICAgICBjb25zdCB7IGlkZW50aXR5IH0gPSBhd2FpdCB0aGlzLnJlYWRJZGVudGl0eShtZXRhKTtcclxuICAgICAgICBpZiAoIWluZm8gfHwgIW1ldGEgfHwgbWV0YS51dWlkICE9PSBpbmZvLnV1aWQgfHwgIWlkZW50aXR5Py5zb3VyY2VzW3NvdXJjZUtleV0gfHwgT2JqZWN0LmtleXMoaWRlbnRpdHkuc291cmNlcykubGVuZ3RoICE9PSAxKSB7XHJcbiAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcihg6LWE5rqQ5rqQ5pig5bCE5bey5Y+R55Sf5Y+Y5YyW77yM5peg5rOV5a6J5YWo5Y6f5L2N5pu05paw77yaJHt1cmx9YCk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IHN0b3JlZCA9IGF3YWl0IHRoaXMuY29udGVudHNBdCh1cmwpO1xyXG4gICAgICAgIGlmICghc3RvcmVkIHx8IChoYXNoKHN0b3JlZCkgIT09IGlkZW50aXR5LmNvbnRlbnRIYXNoICYmIGhhc2goc3RvcmVkKSAhPT0gaWRlbnRpdHkucGVuZGluZz8uY29udGVudEhhc2gpKSB7XHJcbiAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcihg6LWE5rqQ5YaF5a655bey5Zyo5a+85YWl5pyf6Ze05Y+Y5YyW77yM5peg5rOV5a6J5YWo5Y6f5L2N5pu05paw77yaJHt1cmx9YCk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IHByZXBhcmVkID0gL1xcLmpwZT9nJC9pLnRlc3QodXJsKSAmJiBpc1BuZyhieXRlcykgPyBwcmVwYXJlTmV3UmFzdGVyKGJ5dGVzKS5jb250ZW50cyA6IGJ5dGVzO1xyXG4gICAgICAgIGNvbnN0IHBlbmRpbmcgPSB7IHNvdXJjZUtleSwgaW5wdXRIYXNoLCBjb250ZW50SGFzaDogaGFzaChwcmVwYXJlZCksIGNvbmZpZyB9O1xyXG4gICAgICAgIGF3YWl0IHRoaXMuc2F2ZUlkZW50aXR5KHVybCwgaW5mby51dWlkLCB7IC4uLmlkZW50aXR5LCBwZW5kaW5nIH0pO1xyXG4gICAgfVxyXG5cclxuICAgIHByaXZhdGUgYXN5bmMgYmluZElkZW50aXR5KHVybDogc3RyaW5nLCBpbmZvOiBBc3NldEluZm8sIG1ldGE6IEFzc2V0TWV0YSB8IG51bGwsIHNvdXJjZUtleTogc3RyaW5nLFxyXG4gICAgICAgIGlucHV0SGFzaDogc3RyaW5nLCBjb25maWc6IHN0cmluZywgY29udGVudEhhc2g6IHN0cmluZyk6IFByb21pc2U8dm9pZD4ge1xyXG4gICAgICAgIGlmICghbWV0YSkgdGhyb3cgbmV3IEVycm9yKGDml6Dms5XmjIHkuYXljJbotYTmupDmupDmoIfor4bvvJoke3VybH1gKTtcclxuICAgICAgICBpZiAobWV0YS51dWlkICE9PSBpbmZvLnV1aWQpIHRocm93IG5ldyBFcnJvcihg6LWE5rqQIFVVSUQg5LiOIE1ldGEg5LiN5LiA6Ie077yM5LiN5Lya5YaZ5YWl5rqQ5pig5bCE77yaJHt1cmx9YCk7XHJcbiAgICAgICAgY29uc3QgeyBpZGVudGl0eTogcHJldmlvdXMsIGxlZ2FjeSB9ID0gYXdhaXQgdGhpcy5yZWFkSWRlbnRpdHkobWV0YSk7XHJcbiAgICAgICAgaWYgKHByZXZpb3VzPy5zb3VyY2VzW3NvdXJjZUtleV0gJiYgIXByZXZpb3VzLnBlbmRpbmcgJiYgcHJldmlvdXMuaW5wdXRIYXNoID09PSBpbnB1dEhhc2ggJiYgcHJldmlvdXMuY29uZmlnID09PSBjb25maWdcclxuICAgICAgICAgICAgJiYgcHJldmlvdXMuY29udGVudEhhc2ggPT09IGNvbnRlbnRIYXNoKSB7XHJcbiAgICAgICAgICAgIGlmIChsZWdhY3kpIGF3YWl0IHRoaXMuc2F2ZUlkZW50aXR5KHVybCwgaW5mby51dWlkLCBwcmV2aW91cyk7XHJcbiAgICAgICAgICAgIGVsc2UgdGhpcy5pbmRleGVkLnNldCh1cmwsIHByZXZpb3VzKTtcclxuICAgICAgICAgICAgcmV0dXJuO1xyXG4gICAgICAgIH1cclxuICAgICAgICBjb25zdCBsYXRlc3RSZXZpc2lvbiA9IE1hdGgubWF4KDAsIC4uLlsuLi50aGlzLmluZGV4ZWQudmFsdWVzKCldXHJcbiAgICAgICAgICAgIC5tYXAoKGl0ZW0pID0+IGl0ZW0/LnNvdXJjZXNbc291cmNlS2V5XSA/PyAwKSk7XHJcbiAgICAgICAgYXdhaXQgdGhpcy5zYXZlSWRlbnRpdHkodXJsLCBpbmZvLnV1aWQsIHsgdmVyc2lvbjogMSwgY29udGVudEhhc2gsIGlucHV0SGFzaCwgY29uZmlnLFxyXG4gICAgICAgICAgICBzb3VyY2VzOiB7IC4uLihwcmV2aW91cz8uc291cmNlcyA/PyB7fSksIFtzb3VyY2VLZXldOiBNYXRoLm1heChEYXRlLm5vdygpLCBsYXRlc3RSZXZpc2lvbiArIDEpIH0gfSk7XHJcbiAgICB9XHJcblxyXG4gICAgcHJpdmF0ZSBhc3luYyBzYXZlSWRlbnRpdHkodXJsOiBzdHJpbmcsIHV1aWQ6IHN0cmluZywgaWRlbnRpdHk6IFNvdXJjZUlkZW50aXR5KTogUHJvbWlzZTx2b2lkPiB7XHJcbiAgICAgICAgY29uc3Qgcm9vdCA9IHRoaXMuaWRlbnRpdHlSb290O1xyXG4gICAgICAgIGF3YWl0IHdyaXRlRmlnbWFEYXRhKHJvb3QsICdpbWFnZXMnLCB1dWlkLCBpZGVudGl0eSk7XHJcbiAgICAgICAgLy8gUHVibGlzaCBjb21wbGV0ZWQgd3JpdGVzIG9ubHkuIFBlbmRpbmcgcmVjb3JkcyBibG9jayByZXVzZSB1bnRpbCByZWNvdmVyeS5cclxuICAgICAgICB0aGlzLmluZGV4ZWQuc2V0KHVybCwgaWRlbnRpdHkpO1xyXG4gICAgICAgIGNvbnN0IHZlcnNpb24gPSAoYXNzZXRJbmRleFZlcnNpb25zLmdldChyb290KSA/PyAwKSArIDE7XHJcbiAgICAgICAgYXNzZXRJbmRleFZlcnNpb25zLnNldChyb290LCB2ZXJzaW9uKTtcclxuICAgICAgICB0aGlzLmluZGV4VmVyc2lvbiA9IHZlcnNpb247XHJcbiAgICB9XHJcblxyXG4gICAgYXN5bmMgaW5pdGlhbGl6ZSgpOiBQcm9taXNlPHZvaWQ+IHtcclxuICAgICAgICBsZXQgY3VycmVudCA9ICdkYjovL2Fzc2V0cyc7XHJcbiAgICAgICAgZm9yIChjb25zdCBwYXJ0IG9mIHRoaXMuZm9sZGVyLnNwbGl0KCcvJykpIHtcclxuICAgICAgICAgICAgY3VycmVudCArPSBgLyR7cGFydH1gO1xyXG4gICAgICAgICAgICBhd2FpdCBlbnN1cmVGb2xkZXIoY3VycmVudCk7XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG5cclxuICAgIGJ1aWxkVXJsKG5hbWU6IHN0cmluZywgX2lkOiBzdHJpbmcsIGV4dGVuc2lvbjogUmFzdGVySW1hZ2VFeHRlbnNpb24sIF9zY2FsZTogbnVtYmVyKTogc3RyaW5nIHtcclxuICAgICAgICBjb25zdCBmaWxlTmFtZSA9IGFzc2V0QmFzZU5hbWUobmFtZSk7XHJcbiAgICAgICAgcmV0dXJuIGBkYjovL2Fzc2V0cy8ke3RoaXMuZm9sZGVyfS8ke2ZpbGVOYW1lfS4ke2V4dGVuc2lvbn1gO1xyXG4gICAgfVxyXG5cclxuICAgIGJ1aWxkVGlsZWRVcmwobmFtZTogc3RyaW5nLCBzb3VyY2VLZXk6IHN0cmluZywgZXh0ZW5zaW9uOiBSYXN0ZXJJbWFnZUV4dGVuc2lvbik6IHN0cmluZyB7XHJcbiAgICAgICAgY29uc3Qgc291cmNlSGFzaCA9IGNyZWF0ZUhhc2goJ3NoYTI1NicpLnVwZGF0ZShzb3VyY2VLZXkpLmRpZ2VzdCgnaGV4Jykuc2xpY2UoMCwgMTApO1xyXG4gICAgICAgIHJldHVybiBgZGI6Ly9hc3NldHMvJHt0aGlzLmZvbGRlcn0vJHthc3NldEJhc2VOYW1lKG5hbWUpfV9fdGlsZV8ke3NvdXJjZUhhc2h9LiR7ZXh0ZW5zaW9ufWA7XHJcbiAgICB9XHJcblxyXG4gICAgYXN5bmMgZXhpc3RpbmcodXJsOiBzdHJpbmcsIHRpbGVkID0gZmFsc2UpOiBQcm9taXNlPFNwcml0ZUFzc2V0U3BlYyB8IG51bGw+IHtcbiAgICAgICAgbGV0IGluZm8gPSBhd2FpdCB0aGlzLmF2YWlsYWJsZUluZm8odXJsKTtcclxuICAgICAgICBpZiAoIWluZm8/LmltcG9ydGVkIHx8IGluZm8uaW52YWxpZCkge1xyXG4gICAgICAgICAgICByZXR1cm4gbnVsbDtcclxuICAgICAgICB9XHJcbiAgICAgICAgbGV0IG1ldGEgPSBhd2FpdCBhc3NldFJlcXVlc3QoXHJcbiAgICAgICAgICAgICdhc3NldC1kYicsXHJcbiAgICAgICAgICAgICdxdWVyeS1hc3NldC1tZXRhJyxcclxuICAgICAgICAgICAgaW5mby51dWlkLFxyXG4gICAgICAgICkgYXMgQXNzZXRNZXRhIHwgbnVsbDtcclxuICAgICAgICAvLyBBc3NldERCIGNhbiBvbWl0IHN1YkFzc2V0cyB3aGlsZSBpbmRleGluZy4gQSBwZXJzaXN0ZWQgU3ByaXRlRnJhbWVcclxuICAgICAgICAvLyByZW1haW5zIGFuIGV4aXN0aW5nIGFzc2V0OyBkbyBub3QgaW5mZXIgYWJzZW5jZSBmcm9tIFVJIHZpc2liaWxpdHkuXHJcbiAgICAgICAgbGV0IHNwcml0ZUZyYW1lID0gZmluZFNwcml0ZUZyYW1lKGluZm8pO1xyXG4gICAgICAgIGNvbnN0IGZyYW1lTWV0YSA9IE9iamVjdC52YWx1ZXMobWV0YT8uc3ViTWV0YXMgPz8ge30pLmZpbmQoKGl0ZW0pID0+IGl0ZW0uaW1wb3J0ZXIgPT09ICdzcHJpdGUtZnJhbWUnKTtcclxuICAgICAgICBpZiAoc3ByaXRlRnJhbWUgJiYgZnJhbWVNZXRhPy51dWlkICYmIGZyYW1lTWV0YS51dWlkICE9PSBzcHJpdGVGcmFtZS51dWlkKSB7XHJcbiAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcihgU3ByaXRlRnJhbWUgVVVJRCDkuI4gTWV0YSDkuI3kuIDoh7TvvIzor7fnrYnlvoUgQ29jb3Mg6YeN5a+85YWl5a6M5oiQ77yaJHt1cmx9YCk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGlmICghc3ByaXRlRnJhbWUpIHtcclxuICAgICAgICAgICAgaWYgKGZyYW1lTWV0YT8udXVpZCkgc3ByaXRlRnJhbWUgPSB7IC4uLmluZm8sIHV1aWQ6IGZyYW1lTWV0YS51dWlkLCBpbXBvcnRlcjogJ3Nwcml0ZS1mcmFtZScsIHR5cGU6ICdjYy5TcHJpdGVGcmFtZScgfTtcclxuICAgICAgICB9XHJcbiAgICAgICAgaWYgKCFzcHJpdGVGcmFtZSkgcmV0dXJuIG51bGw7XHJcbiAgICAgICAgaWYgKHRpbGVkICYmIG1ldGEgJiYgYXdhaXQgdGhpcy5hcHBseVNwcml0ZU1ldGEoaW5mbywgbWV0YSwgdW5kZWZpbmVkLCB0cnVlKSkge1xyXG4gICAgICAgICAgICBpbmZvID0gYXdhaXQgd2FpdEZvckFzc2V0KHVybCwgdHJ1ZSwgaW5mby51dWlkKTtcclxuICAgICAgICAgICAgc3ByaXRlRnJhbWUgPSBmaW5kU3ByaXRlRnJhbWUoaW5mbyk7XHJcbiAgICAgICAgICAgIG1ldGEgPSBhd2FpdCBhc3NldFJlcXVlc3QoXHJcbiAgICAgICAgICAgICAgICAnYXNzZXQtZGInLFxyXG4gICAgICAgICAgICAgICAgJ3F1ZXJ5LWFzc2V0LW1ldGEnLFxyXG4gICAgICAgICAgICAgICAgaW5mby51dWlkLFxyXG4gICAgICAgICAgICApIGFzIEFzc2V0TWV0YSB8IG51bGw7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGlmICghc3ByaXRlRnJhbWUpIHtcclxuICAgICAgICAgICAgcmV0dXJuIG51bGw7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHJldHVybiB7XHJcbiAgICAgICAgICAgIHV1aWQ6IHNwcml0ZUZyYW1lLnV1aWQsXHJcbiAgICAgICAgICAgIHVybCxcclxuICAgICAgICAgICAgc2xpY2VkOiBoYXNTbGljZWRCb3JkZXJzKG1ldGEpLFxyXG4gICAgICAgICAgICB0aWxlZDogdGlsZWQgfHwgdW5kZWZpbmVkLFxyXG4gICAgICAgIH07XHJcbiAgICB9XG5cbiAgICBhc3luYyBleGlzdGluZ1Jhc3Rlcih1cmw6IHN0cmluZywgdGlsZWQgPSBmYWxzZSwgbm9kZU5hbWUgPSB1cmwpOiBQcm9taXNlPFNwcml0ZUFzc2V0U3BlYyB8IG51bGw+IHtcbiAgICAgICAgaWYgKCEvXFwuKHBuZ3xqcGU/ZykkL2kudGVzdCh1cmwpKSByZXR1cm4gdGhpcy5leGlzdGluZyh1cmwsIHRpbGVkKTtcbiAgICAgICAgY29uc3QgbmFtZWQgPSBub2RlTmFtZS5tYXRjaCgvXFwuKHBuZ3xqcGU/ZykkL2kpPy5bMV0udG9Mb3dlckNhc2UoKTtcbiAgICAgICAgY29uc3QgZXh0ZW5zaW9ucyA9IEFycmF5LmZyb20obmV3IFNldChbLi4uKG5hbWVkID8gW25hbWVkXSA6IFtdKSwgJ3BuZycsICdqcGcnLCAnanBlZyddKSk7XG4gICAgICAgIGZvciAoY29uc3QgZXh0ZW5zaW9uIG9mIGV4dGVuc2lvbnMpIHtcbiAgICAgICAgICAgIGNvbnN0IGNhbmRpZGF0ZSA9IHVybC5yZXBsYWNlKC9cXC4ocG5nfGpwZT9nKSQvaSwgYC4ke2V4dGVuc2lvbn1gKTtcbiAgICAgICAgICAgIGNvbnN0IGFzc2V0ID0gdGlsZWQgPyBhd2FpdCB0aGlzLmV4aXN0aW5nKGNhbmRpZGF0ZSwgdHJ1ZSkgOiBhd2FpdCB0aGlzLmV4aXN0aW5nKGNhbmRpZGF0ZSk7XG4gICAgICAgICAgICBpZiAoYXNzZXQpIHJldHVybiBhc3NldDtcbiAgICAgICAgfVxuICAgICAgICByZXR1cm4gbnVsbDtcbiAgICB9XG5cclxuICAgIGFzeW5jIHdyaXRlKFxyXG4gICAgICAgIHVybDogc3RyaW5nLFxyXG4gICAgICAgIGNvbnRlbnRzOiBCdWZmZXIgfCBzdHJpbmcsXHJcbiAgICAgICAgYm9yZGVycz86IHsgbGVmdDogbnVtYmVyOyByaWdodDogbnVtYmVyOyB0b3A6IG51bWJlcjsgYm90dG9tOiBudW1iZXIgfSxcclxuICAgICAgICB0aWxlZCA9IGZhbHNlLFxyXG4gICAgKTogUHJvbWlzZTxTcHJpdGVBc3NldFNwZWM+IHtcclxuICAgICAgICBjb25zdCByZXF1ZXN0ZWRVcmwgPSB1cmw7XG4gICAgICAgIHVybCA9IHRoaXMud3JpdGVUYXJnZXRzLmdldCh1cmwpID8/IHVybDtcbiAgICAgICAgbGV0IGV4aXN0aW5nID0gYXdhaXQgdGhpcy5hdmFpbGFibGVJbmZvKHVybCk7XHJcbiAgICAgICAgbGV0IGRhdGEgPSB0eXBlb2YgY29udGVudHMgPT09ICdzdHJpbmcnID8gQnVmZmVyLmZyb20oY29udGVudHMsICd1dGY4JykgOiBjb250ZW50cztcbiAgICAgICAgaWYgKCFleGlzdGluZyAmJiAvXFwucG5nJC9pLnRlc3QodXJsKSkge1xuICAgICAgICAgICAgY29uc3QgcHJlcGFyZWQgPSBwcmVwYXJlTmV3UmFzdGVyKGRhdGEpO1xuICAgICAgICAgICAgaWYgKHByZXBhcmVkLmV4dGVuc2lvbiA9PT0gJ2pwZycpIHtcbiAgICAgICAgICAgICAgICBjb25zdCBqcGVnVXJsID0gdXJsLnJlcGxhY2UoL1xcLnBuZyQvaSwgJy5qcGcnKTtcbiAgICAgICAgICAgICAgICAvLyBSZXBlYXRlZCBpbXBvcnRzIG5vcm1hbGx5IHJldXNlIHRoaXMgZmlsZSBiZWZvcmUgcmVhY2hpbmcgd3JpdGUuXG4gICAgICAgICAgICAgICAgLy8gQSBmb3JjZWQgcmVmcmVzaCBtdXN0IHVwZGF0ZSBpdCBpbiBwbGFjZSwgcHJlc2VydmluZyBpdHMgVVVJRC5cbiAgICAgICAgICAgICAgICBleGlzdGluZyA9IGF3YWl0IHRoaXMuYXZhaWxhYmxlSW5mbyhqcGVnVXJsKTtcclxuICAgICAgICAgICAgICAgIHVybCA9IGpwZWdVcmw7XG4gICAgICAgICAgICAgICAgZGF0YSA9IHByZXBhcmVkLmNvbnRlbnRzO1xuICAgICAgICAgICAgfVxuICAgICAgICB9IGVsc2UgaWYgKC9cXC5qcGU/ZyQvaS50ZXN0KHVybCkgJiYgaXNQbmcoZGF0YSkpIHtcbiAgICAgICAgICAgIGNvbnN0IHByZXBhcmVkID0gcHJlcGFyZU5ld1Jhc3RlcihkYXRhKTtcbiAgICAgICAgICAgIGlmIChwcmVwYXJlZC5leHRlbnNpb24gIT09ICdqcGcnKSB0aHJvdyBuZXcgRXJyb3IoYOS4jeiDveWwhumAj+aYjiBQTkcg5oiW6L2s5o2i5aSx6LSl55qE5Zu+54mH5YaZ5YWlIEpQR++8miR7dXJsfWApO1xuICAgICAgICAgICAgZGF0YSA9IHByZXBhcmVkLmNvbnRlbnRzO1xuICAgICAgICB9XG4gICAgICAgIHRoaXMud3JpdGVUYXJnZXRzLnNldChyZXF1ZXN0ZWRVcmwsIHVybCk7XG4gICAgICAgIGF3YWl0IHRoaXMuYmVmb3JlV3JpdGU/Lih1cmwsIEJvb2xlYW4oZXhpc3RpbmcpKTtcclxuICAgICAgICBpZiAoZXhpc3RpbmcpIHtcclxuICAgICAgICAgICAgYXdhaXQgYXNzZXRSZXF1ZXN0KCdhc3NldC1kYicsICdzYXZlLWFzc2V0JywgdXJsLCBkYXRhKTtcclxuICAgICAgICB9IGVsc2Uge1xyXG4gICAgICAgICAgICBhd2FpdCBhc3NldFJlcXVlc3QoJ2Fzc2V0LWRiJywgJ2NyZWF0ZS1hc3NldCcsIHVybCwgZGF0YSwgeyBvdmVyd3JpdGU6IGZhbHNlIH0pO1xyXG4gICAgICAgIH1cclxuICAgICAgICBsZXQgaW5mbyA9IGF3YWl0IHdhaXRGb3JBc3NldCh1cmwsIGZhbHNlLCBleGlzdGluZz8udXVpZCk7XHJcbiAgICAgICAgaW5mbyA9IGF3YWl0IGVuc3VyZVNwcml0ZUZyYW1lKHVybCwgaW5mbyk7XHJcbiAgICAgICAgY29uc3QgcmVxdWVzdGVkU2xpY2VkID0gIXRpbGVkXHJcbiAgICAgICAgICAgICYmIEJvb2xlYW4oYm9yZGVycyAmJiBPYmplY3QudmFsdWVzKGJvcmRlcnMpLnNvbWUoKHZhbHVlKSA9PiB2YWx1ZSA+IDApKTtcclxuICAgICAgICBsZXQgbWV0YTogQXNzZXRNZXRhIHwgbnVsbCA9IG51bGw7XHJcbiAgICAgICAgbGV0IHNsaWNlRmFsbGJhY2s6IHN0cmluZyB8IHVuZGVmaW5lZDtcclxuICAgICAgICB0cnkge1xyXG4gICAgICAgICAgICBtZXRhID0gYXdhaXQgYXNzZXRSZXF1ZXN0KFxyXG4gICAgICAgICAgICAgICAgJ2Fzc2V0LWRiJyxcclxuICAgICAgICAgICAgICAgICdxdWVyeS1hc3NldC1tZXRhJyxcclxuICAgICAgICAgICAgICAgIGluZm8udXVpZCxcclxuICAgICAgICAgICAgKSBhcyBBc3NldE1ldGEgfCBudWxsO1xyXG4gICAgICAgICAgICBpZiAobWV0YSAmJiBhd2FpdCB0aGlzLmFwcGx5U3ByaXRlTWV0YShcclxuICAgICAgICAgICAgICAgIGluZm8sXHJcbiAgICAgICAgICAgICAgICBtZXRhLFxyXG4gICAgICAgICAgICAgICAgYm9yZGVycyxcclxuICAgICAgICAgICAgICAgIHRpbGVkLFxyXG4gICAgICAgICAgICApKSB7XHJcbiAgICAgICAgICAgICAgICBpbmZvID0gYXdhaXQgd2FpdEZvckFzc2V0KHVybCwgdHJ1ZSwgaW5mby51dWlkKTtcclxuICAgICAgICAgICAgICAgIG1ldGEgPSBhd2FpdCBhc3NldFJlcXVlc3QoXHJcbiAgICAgICAgICAgICAgICAgICAgJ2Fzc2V0LWRiJyxcclxuICAgICAgICAgICAgICAgICAgICAncXVlcnktYXNzZXQtbWV0YScsXHJcbiAgICAgICAgICAgICAgICAgICAgaW5mby51dWlkLFxyXG4gICAgICAgICAgICAgICAgKSBhcyBBc3NldE1ldGEgfCBudWxsO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgfSBjYXRjaCAoZXJyb3IpIHtcclxuICAgICAgICAgICAgaWYgKCFyZXF1ZXN0ZWRTbGljZWQpIHtcclxuICAgICAgICAgICAgICAgIHRocm93IGVycm9yO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIC8vIFRoZSBQTkcgYW5kIGl0cyBTcHJpdGVGcmFtZSBhbHJlYWR5IGV4aXN0LiBBIGJvcmRlciBtZXRhZGF0YVxyXG4gICAgICAgICAgICAvLyBmYWlsdXJlIG11c3Qgbm90IGRpc2NhcmQgdGhlIGVudGlyZSBQcmVmYWIgaW1wb3J0OyBmYWlsIGNsb3NlZFxyXG4gICAgICAgICAgICAvLyB0byBhIG5vcm1hbCBTSU1QTEUgU3ByaXRlIGFuZCBleHBvc2UgdGhlIHJlYXNvbiB0byB0aGUgcGFuZWwuXHJcbiAgICAgICAgICAgIG1ldGEgPSBudWxsO1xyXG4gICAgICAgICAgICBzbGljZUZhbGxiYWNrID0gZXJyb3IgaW5zdGFuY2VvZiBFcnJvciA/IGVycm9yLm1lc3NhZ2UgOiBTdHJpbmcoZXJyb3IpO1xyXG4gICAgICAgIH1cclxuICAgICAgICAvLyBFeGlzdGluZyBTcHJpdGVGcmFtZXMgY2FuIGFscmVhZHkgY2FycnkgdmFsaWQgYm9yZGVycyBldmVuIHdoZW4gdGhpc1xyXG4gICAgICAgIC8vIHdyaXRlIGRvZXMgbm90IHJlcXVlc3QgbmV3IG9uZXMuIFByZXNlcnZlIHRoYXQgc2xpY2VkIGNsYXNzaWZpY2F0aW9uLlxyXG4gICAgICAgIGNvbnN0IHN0b3JlZCA9IG1ldGE/LnN1Yk1ldGFzICYmIE9iamVjdC52YWx1ZXMobWV0YS5zdWJNZXRhcylcclxuICAgICAgICAgICAgLmZpbmQoKGl0ZW0pID0+IGl0ZW0uaW1wb3J0ZXIgPT09ICdzcHJpdGUtZnJhbWUnKT8udXNlckRhdGE7XHJcbiAgICAgICAgY29uc3QgZXhhY3RCb3JkZXJzID0gIXJlcXVlc3RlZFNsaWNlZCB8fCAoc3RvcmVkPy50cmltVHlwZSA9PT0gJ25vbmUnXHJcbiAgICAgICAgICAgICYmIFsnbGVmdCcsICdyaWdodCcsICd0b3AnLCAnYm90dG9tJ10uZXZlcnkoKHNpZGUpID0+IHtcclxuICAgICAgICAgICAgICAgIGNvbnN0IGtleSA9IHNpZGUgYXMga2V5b2YgTm9uTnVsbGFibGU8dHlwZW9mIGJvcmRlcnM+O1xyXG4gICAgICAgICAgICAgICAgcmV0dXJuIHN0b3JlZFtgYm9yZGVyJHtzaWRlWzBdLnRvVXBwZXJDYXNlKCl9JHtzaWRlLnN1YnN0cmluZygxKX1gXVxyXG4gICAgICAgICAgICAgICAgICAgID09PSBNYXRoLm1heCgwLCBNYXRoLnJvdW5kKGJvcmRlcnMhW2tleV0pKTtcclxuICAgICAgICAgICAgfSkpO1xyXG4gICAgICAgIGNvbnN0IHNsaWNlZCA9ICF0aWxlZCAmJiBoYXNTbGljZWRCb3JkZXJzKG1ldGEpICYmIGV4YWN0Qm9yZGVycztcclxuICAgICAgICBpZiAocmVxdWVzdGVkU2xpY2VkICYmICFzbGljZWQgJiYgIXNsaWNlRmFsbGJhY2spIHtcclxuICAgICAgICAgICAgc2xpY2VGYWxsYmFjayA9IGBDb2NvcyDmnKrog73lhpnlhaXmiJblm57or7vkuIkv5Lmd5a6rIFNwcml0ZUZyYW1lIOi+ueeVjO+8miR7dXJsfWA7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IHNwcml0ZUZyYW1lID0gZmluZFNwcml0ZUZyYW1lKGluZm8pO1xyXG4gICAgICAgIGlmICghc3ByaXRlRnJhbWUpIHtcclxuICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKGDotYTmupDmsqHmnInnlJ/miJAgU3ByaXRlRnJhbWXvvJoke3VybH1gKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgcmV0dXJuIHtcclxuICAgICAgICAgICAgdXVpZDogc3ByaXRlRnJhbWUudXVpZCxcclxuICAgICAgICAgICAgdXJsLFxyXG4gICAgICAgICAgICBzbGljZWQsXHJcbiAgICAgICAgICAgIHNsaWNlRmFsbGJhY2ssXHJcbiAgICAgICAgICAgIHRpbGVkOiB0aWxlZCB8fCB1bmRlZmluZWQsXHJcbiAgICAgICAgfTtcclxuICAgIH1cclxuXHJcbiAgICBwcml2YXRlIGFzeW5jIGFwcGx5U3ByaXRlTWV0YShcclxuICAgICAgICBpbmZvOiBBc3NldEluZm8sXHJcbiAgICAgICAgbWV0YTogQXNzZXRNZXRhLFxyXG4gICAgICAgIGJvcmRlcnM6IHsgbGVmdDogbnVtYmVyOyByaWdodDogbnVtYmVyOyB0b3A6IG51bWJlcjsgYm90dG9tOiBudW1iZXIgfSB8IHVuZGVmaW5lZCxcclxuICAgICAgICB0aWxlZDogYm9vbGVhbixcclxuICAgICk6IFByb21pc2U8Ym9vbGVhbj4ge1xyXG4gICAgICAgIGlmICghbWV0YS5zdWJNZXRhcykge1xyXG4gICAgICAgICAgICByZXR1cm4gZmFsc2U7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IHNwcml0ZU1ldGEgPSBPYmplY3QudmFsdWVzKG1ldGEuc3ViTWV0YXMpLmZpbmQoKGl0ZW0pID0+IGl0ZW0uaW1wb3J0ZXIgPT09ICdzcHJpdGUtZnJhbWUnKTtcclxuICAgICAgICBpZiAoIXNwcml0ZU1ldGEpIHtcclxuICAgICAgICAgICAgcmV0dXJuIGZhbHNlO1xyXG4gICAgICAgIH1cclxuICAgICAgICBjb25zdCBjaGFuZ2VzOiBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPiA9IHt9O1xyXG4gICAgICAgIGlmIChib3JkZXJzKSB7XHJcbiAgICAgICAgICAgIE9iamVjdC5hc3NpZ24oY2hhbmdlcywge1xyXG4gICAgICAgICAgICAgICAgdHJpbVR5cGU6ICdub25lJyxcclxuICAgICAgICAgICAgICAgIGJvcmRlckxlZnQ6IE1hdGgubWF4KDAsIE1hdGgucm91bmQoYm9yZGVycy5sZWZ0KSksXHJcbiAgICAgICAgICAgICAgICBib3JkZXJSaWdodDogTWF0aC5tYXgoMCwgTWF0aC5yb3VuZChib3JkZXJzLnJpZ2h0KSksXHJcbiAgICAgICAgICAgICAgICBib3JkZXJUb3A6IE1hdGgubWF4KDAsIE1hdGgucm91bmQoYm9yZGVycy50b3ApKSxcclxuICAgICAgICAgICAgICAgIGJvcmRlckJvdHRvbTogTWF0aC5tYXgoMCwgTWF0aC5yb3VuZChib3JkZXJzLmJvdHRvbSkpLFxyXG4gICAgICAgICAgICB9KTtcclxuICAgICAgICB9XHJcbiAgICAgICAgaWYgKHRpbGVkKSB7XHJcbiAgICAgICAgICAgIE9iamVjdC5hc3NpZ24oY2hhbmdlcywge1xyXG4gICAgICAgICAgICAgICAgdHJpbVR5cGU6ICdub25lJyxcclxuICAgICAgICAgICAgICAgIHBhY2thYmxlOiBmYWxzZSxcclxuICAgICAgICAgICAgICAgIGJvcmRlckxlZnQ6IDAsXHJcbiAgICAgICAgICAgICAgICBib3JkZXJSaWdodDogMCxcclxuICAgICAgICAgICAgICAgIGJvcmRlclRvcDogMCxcclxuICAgICAgICAgICAgICAgIGJvcmRlckJvdHRvbTogMCxcclxuICAgICAgICAgICAgfSk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IGNoYW5nZWQgPSBPYmplY3QuZW50cmllcyhjaGFuZ2VzKVxyXG4gICAgICAgICAgICAuc29tZSgoW2tleSwgdmFsdWVdKSA9PiBzcHJpdGVNZXRhLnVzZXJEYXRhW2tleV0gIT09IHZhbHVlKTtcclxuICAgICAgICBpZiAoIWNoYW5nZWQpIHtcclxuICAgICAgICAgICAgcmV0dXJuIGZhbHNlO1xyXG4gICAgICAgIH1cclxuICAgICAgICBPYmplY3QuYXNzaWduKHNwcml0ZU1ldGEudXNlckRhdGEsIGNoYW5nZXMpO1xyXG4gICAgICAgIGF3YWl0IGFzc2V0UmVxdWVzdCgnYXNzZXQtZGInLCAnc2F2ZS1hc3NldC1tZXRhJywgaW5mby51dWlkLCBKU09OLnN0cmluZ2lmeShtZXRhLCBudWxsLCAyKSk7XHJcbiAgICAgICAgYXdhaXQgYXNzZXRSZXF1ZXN0KCdhc3NldC1kYicsICdyZWltcG9ydC1hc3NldCcsIGluZm8udXVpZCk7XHJcbiAgICAgICAgcmV0dXJuIHRydWU7XHJcbiAgICB9XHJcbn1cclxuXHJcbmV4cG9ydCBhc3luYyBmdW5jdGlvbiByZXNvbHZlQXNzZXRVdWlkKHZhbHVlOiBzdHJpbmcpOiBQcm9taXNlPHN0cmluZyB8IHVuZGVmaW5lZD4ge1xyXG4gICAgY29uc3QgaW5wdXQgPSB2YWx1ZS50cmltKCk7XHJcbiAgICBpZiAoIWlucHV0KSB7XHJcbiAgICAgICAgcmV0dXJuIHVuZGVmaW5lZDtcclxuICAgIH1cclxuICAgIGNvbnN0IGluZm8gPSBhd2FpdCBxdWVyeUFzc2V0KGlucHV0KTtcclxuICAgIHJldHVybiBpbmZvPy51dWlkO1xyXG59XHJcbiJdfQ==