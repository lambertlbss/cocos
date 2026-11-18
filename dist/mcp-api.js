"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.FigmaImporterMcpApi = void 0;
exports.indexTree = indexTree;
const crypto_1 = require("crypto");
const path_1 = require("path");
const import_actions_1 = require("./import-actions");
const url_1 = require("./figma/url");
const node_name_1 = require("./node-name");
const common_list_1 = require("./common-list");
const model_1 = require("./panels/default/model");
const protocol_1 = require("./mcp-bridge/protocol");
function publicSettings(settings) {
    return {
        sourceUrl: settings.sourceUrl,
        assetFolder: settings.assetFolder,
        prefabFolder: settings.prefabFolder,
        scale: settings.scale,
        updateExisting: settings.updateExisting,
        refreshAssets: settings.refreshAssets,
        autoSave: settings.autoSave,
        importHiddenLayers: settings.importHiddenLayers !== false,
        fontMap: { ...settings.fontMap },
    };
}
const IMPORT_ACTIONS = new Set(['ignore', 'generate', 'render', 'transform']);
const NODE_KINDS = new Set([
    'auto',
    'node',
    'sprite',
    'label',
    'richText',
    'button',
    'scrollView',
    'layout',
    'commonList',
]);
function record(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new protocol_1.McpBridgeError('INVALID_REQUEST', '工具参数必须是对象。');
    }
    return value;
}
function requiredString(value, label, maxLength = 2048) {
    if (typeof value !== 'string' || !value.trim()) {
        throw new protocol_1.McpBridgeError('INVALID_REQUEST', `${label} 不能为空。`);
    }
    const result = value.trim();
    if (result.length > maxLength) {
        throw new protocol_1.McpBridgeError('INVALID_REQUEST', `${label} 超过 ${maxLength} 字符限制。`);
    }
    return result;
}
function optionalStringArray(value, label) {
    if (value === undefined)
        return undefined;
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
        throw new protocol_1.McpBridgeError('INVALID_REQUEST', `${label} 必须是字符串数组。`);
    }
    return value;
}
function boundedInteger(value, fallback, min, max, label) {
    if (value === undefined)
        return fallback;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
        throw new protocol_1.McpBridgeError('INVALID_REQUEST', `${label} 必须是 ${min}–${max} 之间的整数。`);
    }
    return value;
}
function encodeCursor(sessionId, revision, offset, queryHash) {
    return Buffer.from(JSON.stringify({ sessionId, revision, offset, queryHash }), 'utf8').toString('base64url');
}
function decodeCursor(value, sessionId, revision, queryHash) {
    if (value === undefined || value === null || value === '')
        return 0;
    if (typeof value !== 'string' || value.length > 512) {
        throw new protocol_1.McpBridgeError('INVALID_CURSOR', '分页 cursor 无效。');
    }
    try {
        const decoded = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
        if (decoded.sessionId !== sessionId || decoded.revision !== revision || decoded.queryHash !== queryHash
            || typeof decoded.offset !== 'number' || !Number.isInteger(decoded.offset) || decoded.offset < 0) {
            throw new Error('cursor mismatch');
        }
        return decoded.offset;
    }
    catch {
        throw new protocol_1.McpBridgeError('INVALID_CURSOR', '分页 cursor 已失效，请从第一页重新查询。');
    }
}
function stableHash(value) {
    return (0, crypto_1.createHash)('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
}
function settingsFingerprint(settings) {
    return {
        sourceUrl: settings.sourceUrl,
        assetFolder: settings.assetFolder,
        prefabFolder: settings.prefabFolder,
        localResourceFolders: [...settings.localResourceFolders],
        scale: settings.scale,
        updateExisting: settings.updateExisting,
        refreshAssets: settings.refreshAssets,
        autoSave: settings.autoSave,
        importHiddenLayers: settings.importHiddenLayers !== false,
        fontMap: Object.entries(settings.fontMap).sort(([left], [right]) => left.localeCompare(right)),
    };
}
function importRequestFingerprint(document, settings, overrides) {
    return stableHash({
        fileKey: document.fileKey,
        sourceUrl: document.sourceUrl,
        settings: settingsFingerprint(settings),
        overrides: overrides.map((item) => {
            var _a, _b;
            return ({
                id: item.id,
                action: item.action,
                kind: item.kind,
                nineSlice: item.nineSlice,
                explicit: item.explicit === true,
                name: (_a = item.name) !== null && _a !== void 0 ? _a : null,
                commonListPrefab: (_b = item.commonListPrefab) !== null && _b !== void 0 ? _b : null,
            });
        }),
    });
}
function safeRelativeAssetFolder(value, label) {
    const folder = requiredString(value, label, 256).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
    if ((0, path_1.isAbsolute)(folder) || folder.startsWith('/') || folder.split('/').some((part) => !part || part === '.' || part === '..')) {
        throw new protocol_1.McpBridgeError('INVALID_SETTINGS', `${label} 必须是 assets 下的相对子目录。`);
    }
    return folder;
}
function indexTree(roots) {
    const result = [];
    const visit = (node, parentNodeId, depth, path) => {
        const nextPath = [...path, node.name];
        result.push({ node, parentNodeId, depth, path: nextPath });
        node.children.forEach((child) => visit(child, node.id, depth + 1, nextPath));
    };
    roots.forEach((root) => visit(root, undefined, 0, []));
    return result;
}
function defaultOverride(node) {
    return {
        id: node.id,
        action: (0, model_1.smartActionForNode)(node),
        kind: node.kind,
        nineSlice: node.patchCandidate,
        explicit: false,
        ...(node.commonListPrefab ? { commonListPrefab: node.commonListPrefab } : {}),
    };
}
function overrideMap(document) {
    return new Map(document.nodeOverrides.map((item) => [item.id, { ...item }]));
}
/** Match the panel's selected-Prefab boundaries before resolving suppression. */
function resolvedNodePreview(document, settings) {
    var _a;
    const original = indexTree(document.tree);
    const saved = overrideMap(document);
    const preferredActions = new Map();
    const explicitIds = new Set();
    const renamedIds = new Set();
    const listSelections = new Map();
    for (const { node } of original) {
        const current = saved.get(node.id);
        const action = (current === null || current === void 0 ? void 0 : current.explicit) === true ? (0, import_actions_1.normalizeImportAction)(current.action) : (0, model_1.smartActionForNode)(node);
        preferredActions.set(node.id, action);
        if ((current === null || current === void 0 ? void 0 : current.explicit) === true)
            explicitIds.add(node.id);
        if (current === null || current === void 0 ? void 0 : current.name)
            renamedIds.add(node.id);
        const kind = (current === null || current === void 0 ? void 0 : current.explicit) === true ? current.kind : node.kind;
        const selection = (0, common_list_1.commonListPrefabForUrl)((_a = current === null || current === void 0 ? void 0 : current.commonListPrefab) !== null && _a !== void 0 ? _a : node.commonListPrefab);
        if (selection && (kind === 'commonList' || ((current === null || current === void 0 ? void 0 : current.explicit) && action !== 'generate'))) {
            listSelections.set(node.id, selection.url);
        }
    }
    const preview = (0, model_1.applyCommonListPreview)(document.tree, preferredActions, listSelections, explicitIds);
    const all = indexTree(preview.tree);
    const forcedRenderIds = new Set();
    for (const { node } of all) {
        const current = saved.get(node.id);
        const nineSlice = (current === null || current === void 0 ? void 0 : current.explicit) === true ? current.nineSlice : node.patchCandidate;
        if (nineSlice && node.patchCandidate)
            forcedRenderIds.add(node.id);
    }
    const effective = (0, model_1.resolveEffectiveActions)(preview.tree, preview.preferredActions, forcedRenderIds, explicitIds, renamedIds, settings.importHiddenLayers !== false);
    return { all, saved, preferredActions: preview.preferredActions, effective };
}
function selectedCommonList(node, current) {
    var _a, _b;
    return (_b = (0, common_list_1.commonListPrefabForUrl)((_a = current === null || current === void 0 ? void 0 : current.commonListPrefab) !== null && _a !== void 0 ? _a : node.commonListPrefab)) === null || _b === void 0 ? void 0 : _b.url;
}
function resolvedImportOverrides(document, settings) {
    const { all, saved, effective } = resolvedNodePreview(document, settings);
    return all.map(({ node }) => {
        var _a;
        const current = saved.get(node.id);
        const commonListPrefab = selectedCommonList(node, current);
        const action = (_a = effective.actions.get(node.id)) !== null && _a !== void 0 ? _a : (0, model_1.smartActionForNode)(node);
        const kind = (current === null || current === void 0 ? void 0 : current.explicit) === true ? current.kind : node.kind;
        return {
            id: node.id,
            action,
            kind,
            nineSlice: commonListPrefab && action === 'generate' && kind === 'commonList'
                ? false : (current === null || current === void 0 ? void 0 : current.explicit) === true ? current.nineSlice : node.patchCandidate,
            explicit: (current === null || current === void 0 ? void 0 : current.explicit) === true,
            ...((current === null || current === void 0 ? void 0 : current.name) ? { name: current.name } : {}),
            ...(commonListPrefab ? { commonListPrefab } : {}),
        };
    });
}
function summarizeImportResult(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return { completed: true };
    }
    const result = value;
    const summary = { completed: true };
    if (result.review && typeof result.review === 'object')
        summary.reviewAvailable = true;
    if (typeof result.created === 'number' && Number.isFinite(result.created))
        summary.created = result.created;
    if (typeof result.updated === 'number' && Number.isFinite(result.updated))
        summary.updated = result.updated;
    if (typeof result.prefabUrl === 'string')
        summary.prefabUrl = result.prefabUrl;
    if (typeof result.temporaryRoot === 'boolean')
        summary.temporaryRoot = result.temporaryRoot;
    if (Array.isArray(result.warnings)) {
        summary.warnings = result.warnings
            .filter((item) => typeof item === 'string')
            .slice(0, 100)
            .map((item) => item.slice(0, 512));
    }
    return summary;
}
class FigmaImporterMcpApi {
    constructor(host) {
        this.host = host;
        this.session = null;
        this.activeImport = null;
        this.importCancellationRequested = false;
        this.completedImports = new Map();
        this.settingsWriteQueue = Promise.resolve();
    }
    async invoke(method, params, signal) {
        switch (method) {
            case 'getStatus': return this.getStatus();
            case 'fetchDocument': return this.fetchDocument(params);
            case 'listNodes': return this.listNodes(params);
            case 'getPreview': return this.getPreview(params);
            case 'updateSettings': return this.updateSettings(params);
            case 'updateNodes': return this.updateNodes(params);
            case 'renameNodes': return this.renameNodes(params);
            case 'importDocument': return this.importDocument(params, signal);
            case 'cancelImport': return this.cancelImport(params);
            default: throw new protocol_1.McpBridgeError('METHOD_NOT_ALLOWED', '该 Bridge 方法未开放。');
        }
    }
    async getStatus() {
        var _a, _b;
        const state = await this.host.getState();
        const sessionValid = Boolean(this.session
            && this.session.hostRevision === this.host.getDocumentRevision()
            && ((_a = state.document) === null || _a === void 0 ? void 0 : _a.fileKey) === this.session.fileKey);
        return {
            connected: true,
            pluginVersion: state.version,
            creatorVersion: this.host.creatorVersion,
            projectPath: this.host.projectPath,
            token: {
                configured: state.vault.hasToken,
                persistent: state.vault.persistent,
                backend: state.vault.backend,
                ...(state.vault.warning ? { warning: state.vault.warning } : {}),
            },
            settings: publicSettings(state.settings),
            busy: this.activeImport !== null || this.host.isImportBusy(),
            document: state.document ? {
                fileName: state.document.fileName,
                sourceUrl: state.document.sourceUrl,
                nodeCount: indexTree(state.document.tree).length,
                documentSessionId: sessionValid ? (_b = this.session) === null || _b === void 0 ? void 0 : _b.id : undefined,
            } : null,
        };
    }
    async fetchDocument(params) {
        if (this.activeImport || this.host.isImportBusy()) {
            throw new protocol_1.McpBridgeError('BUSY', '当前已有操作正在执行，请等待或先取消。', true);
        }
        const input = record(params);
        const sourceUrl = requiredString(input.sourceUrl, 'sourceUrl');
        const state = await this.host.getState();
        if (!state.vault.hasToken) {
            throw new protocol_1.McpBridgeError('TOKEN_NOT_CONFIGURED', '尚未配置 Figma Personal Access Token。');
        }
        try {
            (0, url_1.parseFigmaSource)(sourceUrl);
        }
        catch {
            throw new protocol_1.McpBridgeError('INVALID_FIGMA_SOURCE', '仅支持有效的 figma.com 文件、设计、原型或 FigJam 链接。');
        }
        const document = await this.host.fetchDocument(sourceUrl);
        const id = (0, crypto_1.randomBytes)(18).toString('base64url');
        this.session = {
            id,
            hostRevision: this.host.getDocumentRevision(),
            revision: 0,
            fileKey: document.fileKey,
            sourceUrl: document.sourceUrl,
            rootIds: new Set(document.tree.map((node) => node.id)),
        };
        return {
            documentSessionId: id,
            fileName: document.fileName,
            sourceUrl: document.sourceUrl,
            nodeCount: indexTree(document.tree).length,
            fonts: document.fonts,
            roots: document.tree.map((node) => ({
                nodeId: node.id,
                name: node.name,
                type: node.type,
                width: node.width,
                height: node.height,
                childCount: node.children.length,
            })),
        };
    }
    async currentDocument(params) {
        const sessionId = requiredString(params.documentSessionId, 'documentSessionId', 256);
        const session = this.session;
        if (!session || session.id !== sessionId || session.hostRevision !== this.host.getDocumentRevision()) {
            throw new protocol_1.McpBridgeError('STALE_DOCUMENT_SESSION', '文档会话已失效，请重新读取 Figma 链接。');
        }
        const state = await this.host.getState();
        const document = state.document;
        if (!document || document.fileKey !== session.fileKey || document.sourceUrl !== session.sourceUrl) {
            throw new protocol_1.McpBridgeError('STALE_DOCUMENT_SESSION', '当前插件文档已变化，请重新读取 Figma 链接。');
        }
        return { session, document, state };
    }
    async listNodes(params) {
        var _a;
        const input = record(params);
        const { session, document, state } = await this.currentDocument(input);
        const { all, saved: overrides, preferredActions, effective } = resolvedNodePreview(document, state.settings);
        const byId = new Map(all.map((item) => [item.node.id, item]));
        const rootNodeId = typeof input.rootNodeId === 'string' && input.rootNodeId.trim()
            ? input.rootNodeId.trim()
            : undefined;
        const rootItem = rootNodeId ? byId.get(rootNodeId) : undefined;
        if (rootNodeId && !rootItem)
            throw new protocol_1.McpBridgeError('NODE_NOT_FOUND', `节点 ${rootNodeId} 不存在。`);
        const maxDepth = boundedInteger(input.depth, 8, 0, 32, 'depth');
        const limit = boundedInteger(input.limit, 50, 1, 200, 'limit');
        const search = typeof input.search === 'string' ? input.search.trim().toLocaleLowerCase() : '';
        const types = optionalStringArray(input.types, 'types');
        const actions = optionalStringArray(input.actions, 'actions');
        const kinds = optionalStringArray(input.kinds, 'kinds');
        const warningOnly = input.warningOnly === true;
        const rootDepth = (_a = rootItem === null || rootItem === void 0 ? void 0 : rootItem.depth) !== null && _a !== void 0 ? _a : 0;
        const descendants = rootItem
            ? new Set(indexTree([rootItem.node]).map((item) => item.node.id))
            : null;
        const candidates = all.filter((item) => {
            var _a, _b;
            if (descendants && !descendants.has(item.node.id))
                return false;
            if (item.depth - rootDepth > maxDepth)
                return false;
            const saved = overrides.get(item.node.id);
            const cocosName = (_a = saved === null || saved === void 0 ? void 0 : saved.name) !== null && _a !== void 0 ? _a : item.node.name;
            const action = (_b = effective.actions.get(item.node.id)) !== null && _b !== void 0 ? _b : (0, model_1.smartActionForNode)(item.node);
            const kind = (0, model_1.effectiveKindForNode)(item.node, (saved === null || saved === void 0 ? void 0 : saved.explicit) === true ? saved.kind : item.node.kind, action, selectedCommonList(item.node, saved) && action === 'generate'
                && ((saved === null || saved === void 0 ? void 0 : saved.explicit) === true ? saved.kind : item.node.kind) === 'commonList'
                ? false : (saved === null || saved === void 0 ? void 0 : saved.explicit) === true ? saved.nineSlice : item.node.patchCandidate);
            if (search && !`${item.node.name}\n${cocosName}\n${item.path.join('/')}`.toLocaleLowerCase().includes(search))
                return false;
            if (types && !types.includes(item.node.type))
                return false;
            if (actions && !actions.includes(action))
                return false;
            if (kinds && !kinds.includes(kind))
                return false;
            if (warningOnly && !item.node.warning)
                return false;
            return true;
        });
        const queryHash = stableHash({
            rootNodeId: rootNodeId !== null && rootNodeId !== void 0 ? rootNodeId : null,
            search,
            types: types ? [...types].sort() : null,
            actions: actions ? [...actions].sort() : null,
            kinds: kinds ? [...kinds].sort() : null,
            warningOnly,
            importHiddenLayers: state.settings.importHiddenLayers !== false,
            depth: maxDepth,
            limit,
            overrides: [...document.nodeOverrides]
                .sort((left, right) => left.id.localeCompare(right.id))
                .map((item) => {
                var _a, _b;
                return ({
                    id: item.id,
                    action: item.action,
                    kind: item.kind,
                    nineSlice: item.nineSlice,
                    explicit: item.explicit === true,
                    name: (_a = item.name) !== null && _a !== void 0 ? _a : null,
                    commonListPrefab: (_b = item.commonListPrefab) !== null && _b !== void 0 ? _b : null,
                });
            }),
        });
        const offset = decodeCursor(input.cursor, session.id, session.revision, queryHash);
        const page = candidates.slice(offset, offset + limit);
        const nodes = page.map((item) => {
            var _a, _b, _c;
            const saved = overrides.get(item.node.id);
            const preferredAction = (_a = preferredActions.get(item.node.id)) !== null && _a !== void 0 ? _a : (0, model_1.smartActionForNode)(item.node);
            const action = (_b = effective.actions.get(item.node.id)) !== null && _b !== void 0 ? _b : preferredAction;
            const commonListPrefab = selectedCommonList(item.node, saved);
            const configuredKind = (saved === null || saved === void 0 ? void 0 : saved.explicit) === true ? saved.kind : item.node.kind;
            const nineSlice = commonListPrefab && action === 'generate' && configuredKind === 'commonList'
                ? false : (saved === null || saved === void 0 ? void 0 : saved.explicit) === true ? saved.nineSlice : item.node.patchCandidate;
            return {
                nodeId: item.node.id,
                parentNodeId: item.parentNodeId,
                depth: item.depth - rootDepth,
                path: item.path.join('/'),
                figmaName: item.node.name,
                cocosName: (_c = saved === null || saved === void 0 ? void 0 : saved.name) !== null && _c !== void 0 ? _c : item.node.name,
                renamed: Boolean((saved === null || saved === void 0 ? void 0 : saved.name) && saved.name !== item.node.name),
                type: item.node.type,
                visible: item.node.visible,
                width: item.node.width,
                height: item.node.height,
                childCount: item.node.children.length,
                preferredAction,
                action,
                kind: (0, model_1.effectiveKindForNode)(item.node, (saved === null || saved === void 0 ? void 0 : saved.explicit) === true ? saved.kind : item.node.kind, action, nineSlice),
                nineSlice,
                explicit: (saved === null || saved === void 0 ? void 0 : saved.explicit) === true,
                suppressed: effective.suppressed.has(item.node.id),
                patchCandidate: item.node.patchCandidate,
                sliceMode: item.node.sliceMode,
                reason: (saved === null || saved === void 0 ? void 0 : saved.explicit) === true ? 'user-override' : item.node.reason,
                fold: (saved === null || saved === void 0 ? void 0 : saved.explicit) === true || Boolean(saved === null || saved === void 0 ? void 0 : saved.name) ? undefined : item.node.fold,
                warning: item.node.warning,
                ...(commonListPrefab ? { commonListPrefab } : {}),
            };
        });
        const nextOffset = offset + page.length;
        return {
            totalCount: candidates.length,
            count: nodes.length,
            nodes,
            hasMore: nextOffset < candidates.length,
            nextCursor: nextOffset < candidates.length
                ? encodeCursor(session.id, session.revision, nextOffset, queryHash)
                : undefined,
        };
    }
    async getPreview(params) {
        if (this.activeImport || this.host.isImportBusy()) {
            throw new protocol_1.McpBridgeError('BUSY', '当前已有操作正在执行，请等待或先取消。', true);
        }
        const input = record(params);
        const { document } = await this.currentDocument(input);
        const nodeId = requiredString(input.nodeId, 'nodeId', 256);
        if (!indexTree(document.tree).some((item) => item.node.id === nodeId)) {
            throw new protocol_1.McpBridgeError('NODE_NOT_FOUND', `节点 ${nodeId} 不存在。`);
        }
        return this.host.getPreview(nodeId);
    }
    buildSettings(document, state, value) {
        const patch = record(value);
        const allowedKeys = new Set([
            'assetFolder',
            'prefabFolder',
            'scale',
            'updateExisting',
            'refreshAssets',
            'autoSave',
            'importHiddenLayers',
            'fontMap',
        ]);
        const keys = Object.keys(patch);
        if (!keys.length || keys.some((key) => !allowedKeys.has(key))) {
            throw new protocol_1.McpBridgeError('INVALID_SETTINGS', 'settings 必须包含至少一个受支持的设置字段。');
        }
        const normalized = { sourceUrl: document.sourceUrl };
        const settings = {
            ...state.settings,
            sourceUrl: document.sourceUrl,
        };
        if (patch.assetFolder !== undefined) {
            settings.assetFolder = safeRelativeAssetFolder(patch.assetFolder, 'assetFolder');
            normalized.assetFolder = settings.assetFolder;
        }
        if (patch.prefabFolder !== undefined) {
            settings.prefabFolder = safeRelativeAssetFolder(patch.prefabFolder, 'prefabFolder');
            normalized.prefabFolder = settings.prefabFolder;
        }
        if (patch.scale !== undefined) {
            if (typeof patch.scale !== 'number' || !Number.isFinite(patch.scale) || patch.scale < 0.25 || patch.scale > 4) {
                throw new protocol_1.McpBridgeError('INVALID_SETTINGS', 'scale 必须是 0.25–4 之间的数字。');
            }
            settings.scale = patch.scale;
            normalized.scale = patch.scale;
        }
        for (const key of ['updateExisting', 'refreshAssets', 'autoSave', 'importHiddenLayers']) {
            if (patch[key] !== undefined) {
                if (typeof patch[key] !== 'boolean')
                    throw new protocol_1.McpBridgeError('INVALID_SETTINGS', `${key} 必须是布尔值。`);
                settings[key] = patch[key];
                normalized[key] = patch[key];
            }
        }
        if (patch.fontMap !== undefined) {
            if (!patch.fontMap || typeof patch.fontMap !== 'object' || Array.isArray(patch.fontMap)) {
                throw new protocol_1.McpBridgeError('INVALID_SETTINGS', 'fontMap 必须是对象。');
            }
            const fontMap = {};
            for (const [font, url] of Object.entries(patch.fontMap)) {
                if (!font.trim() || typeof url !== 'string' || (url && !url.startsWith('db://assets/'))) {
                    throw new protocol_1.McpBridgeError('INVALID_SETTINGS', 'fontMap 只能引用 db://assets 下的字体资源。');
                }
                fontMap[font.trim()] = url.trim();
            }
            settings.fontMap = fontMap;
            normalized.fontMap = fontMap;
        }
        return { patch: normalized, settings };
    }
    applySettings(params, incrementRevision = true) {
        const input = record(params);
        const operation = async () => {
            const { session, document, state } = await this.currentDocument(input);
            const built = this.buildSettings(document, state, input.settings);
            const saved = this.host.patchSettings
                ? await this.host.patchSettings(built.patch)
                : await this.host.saveSettings(built.settings);
            if (incrementRevision)
                session.revision += 1;
            return saved;
        };
        const result = this.settingsWriteQueue.then(operation);
        this.settingsWriteQueue = result.then(() => undefined, () => undefined);
        return result;
    }
    async updateSettings(params) {
        if (this.activeImport || this.host.isImportBusy()) {
            throw new protocol_1.McpBridgeError('BUSY', '导入执行期间不能修改设置。', true);
        }
        return publicSettings(await this.applySettings(params));
    }
    async renameNodes(params) {
        var _a;
        if (this.activeImport || this.host.isImportBusy()) {
            throw new protocol_1.McpBridgeError('BUSY', '导入执行期间不能修改节点名称。', true);
        }
        const input = record(params);
        const { session, document } = await this.currentDocument(input);
        if (!Array.isArray(input.renames) || !input.renames.length || input.renames.length > 500) {
            throw new protocol_1.McpBridgeError('INVALID_REQUEST', 'renames 必须包含 1–500 个改名项。');
        }
        const allowRootRename = input.allowRootRename === true;
        const all = indexTree(document.tree);
        const byId = new Map(all.map((item) => [item.node.id, item.node]));
        const saved = overrideMap(document);
        const seen = new Set();
        const values = [];
        const patches = [];
        const updated = [];
        for (const raw of input.renames) {
            const item = record(raw);
            const nodeId = requiredString(item.nodeId, 'nodeId', 256);
            if (seen.has(nodeId))
                throw new protocol_1.McpBridgeError('INVALID_REQUEST', `节点 ${nodeId} 重复出现。`);
            seen.add(nodeId);
            const node = byId.get(nodeId);
            if (!node)
                throw new protocol_1.McpBridgeError('NODE_NOT_FOUND', `节点 ${nodeId} 不存在。`);
            if (session.rootIds.has(nodeId) && !allowRootRename) {
                throw new protocol_1.McpBridgeError('ROOT_RENAME_REQUIRES_CONFIRMATION', `节点 ${nodeId} 是导入根；改名会改变链接 Frame 的 Prefab 文件名，请设置 allowRootRename=true 明确确认。`);
            }
            const current = { ...((_a = saved.get(nodeId)) !== null && _a !== void 0 ? _a : defaultOverride(node)) };
            let cocosName = node.name;
            if (item.name === null) {
                delete current.name;
                patches.push({ id: nodeId, name: null, fallback: current });
            }
            else {
                const name = (0, node_name_1.sanitizeNodeName)(item.name);
                if (!name)
                    throw new protocol_1.McpBridgeError('INVALID_NODE_NAME', `节点 ${nodeId} 的名称清洗后为空。`);
                current.name = name;
                cocosName = name;
                patches.push({ id: nodeId, name, fallback: current });
            }
            values.push(current);
            updated.push({
                nodeId,
                figmaName: node.name,
                cocosName,
                reset: item.name === null,
                warning: session.rootIds.has(nodeId)
                    ? '根节点改名会改变链接 Frame 的 Prefab 文件名。'
                    : '改名节点会保留为独立 Cocos 节点，可能阻止视觉包装层折叠。',
            });
        }
        if (this.host.patchNodeNames) {
            await this.host.patchNodeNames(document.fileKey, patches);
        }
        else {
            await this.host.saveNodeOverrides(document.fileKey, values, [...seen]);
        }
        session.revision += 1;
        return { updated };
    }
    async updateNodes(params) {
        var _a;
        if (this.activeImport || this.host.isImportBusy()) {
            throw new protocol_1.McpBridgeError('BUSY', '导入执行期间不能修改节点策略。', true);
        }
        const input = record(params);
        const { session, document } = await this.currentDocument(input);
        if (!Array.isArray(input.updates) || !input.updates.length || input.updates.length > 500) {
            throw new protocol_1.McpBridgeError('INVALID_REQUEST', 'updates 必须包含 1–500 个节点设置。');
        }
        const allowRootRename = input.allowRootRename === true;
        const all = indexTree(document.tree);
        const byId = new Map(all.map((item) => [item.node.id, item.node]));
        const saved = overrideMap(document);
        const seen = new Set();
        const values = [];
        for (const raw of input.updates) {
            const item = record(raw);
            const nodeId = requiredString(item.nodeId, 'nodeId', 256);
            if (seen.has(nodeId))
                throw new protocol_1.McpBridgeError('INVALID_REQUEST', `节点 ${nodeId} 重复出现。`);
            seen.add(nodeId);
            const node = byId.get(nodeId);
            if (!node)
                throw new protocol_1.McpBridgeError('NODE_NOT_FOUND', `节点 ${nodeId} 不存在。`);
            const current = { ...((_a = saved.get(nodeId)) !== null && _a !== void 0 ? _a : defaultOverride(node)) };
            let strategyChanged = false;
            if (item.action !== undefined) {
                if (!IMPORT_ACTIONS.has(item.action))
                    throw new protocol_1.McpBridgeError('INVALID_REQUEST', `节点 ${nodeId} 的 action 无效。`);
                current.action = item.action;
                strategyChanged = true;
            }
            if (item.kind !== undefined) {
                if (!NODE_KINDS.has(item.kind))
                    throw new protocol_1.McpBridgeError('INVALID_REQUEST', `节点 ${nodeId} 的 kind 无效。`);
                current.kind = item.kind;
                strategyChanged = true;
            }
            if (item.nineSlice !== undefined) {
                if (typeof item.nineSlice !== 'boolean')
                    throw new protocol_1.McpBridgeError('INVALID_REQUEST', `节点 ${nodeId} 的 nineSlice 必须是布尔值。`);
                current.nineSlice = item.nineSlice;
                strategyChanged = true;
            }
            if (item.commonListPrefab !== undefined) {
                const selection = (0, common_list_1.commonListPrefabForUrl)(item.commonListPrefab);
                if (!selection) {
                    throw new protocol_1.McpBridgeError('INVALID_REQUEST', `节点 ${nodeId} 的 commonListPrefab 必须是目录中的精确 Prefab URL。`);
                }
                current.commonListPrefab = selection.url;
                if (item.action === undefined)
                    current.action = 'generate';
                if (item.kind === undefined)
                    current.kind = 'commonList';
                strategyChanged = true;
            }
            else if (item.action === 'generate' && item.kind === undefined
                && (0, common_list_1.commonListPrefabForUrl)(current.commonListPrefab)) {
                current.kind = 'commonList';
            }
            if (current.action === 'generate' && item.kind !== undefined && item.kind !== 'commonList') {
                delete current.commonListPrefab;
            }
            if (current.kind === 'commonList') {
                const selection = (0, common_list_1.commonListPrefabForUrl)(current.commonListPrefab);
                if (!selection) {
                    throw new protocol_1.McpBridgeError('INVALID_REQUEST', `节点 ${nodeId} 的 commonList 类型需要同时选择有效 commonListPrefab。`);
                }
                if (current.action === 'generate' && item.nineSlice === true) {
                    throw new protocol_1.McpBridgeError('INVALID_REQUEST', `节点 ${nodeId} 的 CommonList 引用不能启用 nineSlice。`);
                }
                if (current.action === 'generate')
                    current.nineSlice = false;
            }
            if (item.name !== undefined) {
                if (session.rootIds.has(nodeId) && !allowRootRename) {
                    throw new protocol_1.McpBridgeError('ROOT_RENAME_REQUIRES_CONFIRMATION', `节点 ${nodeId} 是导入根，请明确允许根节点改名。`);
                }
                if (item.name === null)
                    delete current.name;
                else {
                    const name = (0, node_name_1.sanitizeNodeName)(item.name);
                    if (!name)
                        throw new protocol_1.McpBridgeError('INVALID_NODE_NAME', `节点 ${nodeId} 的名称清洗后为空。`);
                    current.name = name;
                }
            }
            if (!strategyChanged && item.name === undefined) {
                throw new protocol_1.McpBridgeError('INVALID_REQUEST', `节点 ${nodeId} 没有提供任何修改。`);
            }
            if (strategyChanged)
                current.explicit = true;
            values.push(current);
        }
        const persisted = await this.host.saveNodeOverrides(document.fileKey, values, [...seen]);
        session.revision += 1;
        return { updated: persisted };
    }
    async importDocument(params, signal) {
        var _a, _b;
        const input = record(params);
        const { session, document, state } = await this.currentDocument(input);
        const operationId = requiredString(input.operationId, 'operationId', 128);
        if (operationId.length < 8 || !/^[A-Za-z0-9._:-]+$/.test(operationId)) {
            throw new protocol_1.McpBridgeError('INVALID_REQUEST', 'operationId 至少 8 个字符，且只能包含字母、数字、点、下划线、冒号和连字符。');
        }
        if (input.confirm !== true) {
            throw new protocol_1.McpBridgeError('CONFIRMATION_REQUIRED', '导入会修改 Cocos 项目；请设置 confirm=true 明确确认。');
        }
        const projectedSettings = input.settings === undefined
            ? state.settings
            : this.buildSettings(document, state, input.settings).settings;
        const projectedOverrides = resolvedImportOverrides(document, projectedSettings);
        const requestFingerprint = importRequestFingerprint(document, projectedSettings, projectedOverrides);
        const completed = this.completedImports.get(operationId);
        if (completed) {
            if (completed.documentSessionId !== session.id
                || completed.requestFingerprint !== requestFingerprint) {
                throw new protocol_1.McpBridgeError('OPERATION_ID_CONFLICT', '该 operationId 已用于不同的文档、设置或节点策略。请为新导入生成新的 operationId。');
            }
            return completed.response;
        }
        if (this.activeImport) {
            if (this.activeImport.operationId === operationId
                && this.activeImport.documentSessionId === session.id
                && this.activeImport.requestFingerprint === requestFingerprint) {
                throw new protocol_1.McpBridgeError('OPERATION_IN_PROGRESS', '该 operationId 的导入仍在执行，请等待原调用返回。', true);
            }
            if (this.activeImport.operationId === operationId) {
                throw new protocol_1.McpBridgeError('OPERATION_ID_CONFLICT', '该 operationId 当前绑定的是另一组导入参数。');
            }
            throw new protocol_1.McpBridgeError('BUSY', '当前已有导入正在执行。', true);
        }
        if (this.host.isImportBusy()) {
            throw new protocol_1.McpBridgeError('BUSY', 'Cocos 插件当前有其他操作正在执行。', true);
        }
        if (signal === null || signal === void 0 ? void 0 : signal.aborted)
            throw new protocol_1.McpBridgeError('CANCELLED', 'MCP 调用已取消，导入尚未开始。');
        this.activeImport = {
            operationId,
            documentSessionId: session.id,
            requestFingerprint,
        };
        this.importCancellationRequested = false;
        const cancelForSignal = () => {
            const active = this.activeImport;
            if (!active || active.operationId !== operationId || active.documentSessionId !== session.id)
                return;
            this.importCancellationRequested = true;
            this.host.cancelImport(operationId);
        };
        signal === null || signal === void 0 ? void 0 : signal.addEventListener('abort', cancelForSignal, { once: true });
        try {
            if (input.settings !== undefined) {
                await this.applySettings({
                    documentSessionId: input.documentSessionId,
                    settings: input.settings,
                }, false);
            }
            const latest = await this.host.getState();
            if (this.importCancellationRequested) {
                throw new protocol_1.McpBridgeError('CANCELLED', '导入已取消。');
            }
            if (session.hostRevision !== this.host.getDocumentRevision()
                || ((_a = latest.document) === null || _a === void 0 ? void 0 : _a.fileKey) !== document.fileKey
                || latest.document.sourceUrl !== document.sourceUrl) {
                throw new protocol_1.McpBridgeError('STALE_DOCUMENT_SESSION', '导入前文档已变化，请重新读取 Figma 链接。');
            }
            if (this.host.isImportBusy()) {
                throw new protocol_1.McpBridgeError('BUSY', 'Cocos 插件在导入准备期间启动了其他操作，请等待后重试同一 operationId。', true);
            }
            const overrides = resolvedImportOverrides(latest.document, latest.settings);
            const latestFingerprint = importRequestFingerprint(latest.document, latest.settings, overrides);
            if (latestFingerprint !== requestFingerprint) {
                throw new protocol_1.McpBridgeError('STALE_OPERATION_REQUEST', '导入准备期间设置或节点策略发生变化；本次没有执行导入。请复查后重试同一 operationId。', true);
            }
            try {
                const result = summarizeImportResult(await this.host.importSelection({ overrides, settings: latest.settings }, operationId));
                const response = {
                    operationId,
                    result,
                    ...(this.importCancellationRequested ? {
                        cancellationWarning: '已收到取消请求，但 Cocos 的不可中断步骤已经完成；本次导入结果有效，请勿重试。',
                    } : {}),
                };
                this.completedImports.set(operationId, {
                    operationId,
                    documentSessionId: session.id,
                    requestFingerprint,
                    response,
                });
                while (this.completedImports.size > 32) {
                    const oldest = this.completedImports.keys().next().value;
                    if (!oldest)
                        break;
                    this.completedImports.delete(oldest);
                }
                return response;
            }
            catch (error) {
                if (this.importCancellationRequested) {
                    throw new protocol_1.McpBridgeError('CANCELLED', '取消请求已发送；资源或 Scene 的不可中断步骤可能已完成。请先检查 Cocos 当前结果，再决定是否使用新的 operationId 重试。');
                }
                throw error;
            }
        }
        finally {
            signal === null || signal === void 0 ? void 0 : signal.removeEventListener('abort', cancelForSignal);
            if (((_b = this.activeImport) === null || _b === void 0 ? void 0 : _b.operationId) === operationId)
                this.activeImport = null;
            this.importCancellationRequested = false;
        }
    }
    cancelImport(params) {
        const input = record(params);
        const documentSessionId = requiredString(input.documentSessionId, 'documentSessionId', 256);
        const operationId = requiredString(input.operationId, 'operationId', 128);
        if (operationId.length < 8 || !/^[A-Za-z0-9._:-]+$/.test(operationId)) {
            throw new protocol_1.McpBridgeError('INVALID_REQUEST', 'operationId 格式无效。');
        }
        const active = this.activeImport;
        if (!active || active.operationId !== operationId || active.documentSessionId !== documentSessionId) {
            const completed = this.completedImports.get(operationId);
            return {
                cancellationRequested: false,
                operationId,
                reason: (completed === null || completed === void 0 ? void 0 : completed.documentSessionId) === documentSessionId
                    ? 'ALREADY_COMPLETED'
                    : 'OPERATION_NOT_FOUND',
            };
        }
        this.importCancellationRequested = true;
        const interruptSignalSent = this.host.cancelImport(operationId);
        return {
            cancellationRequested: true,
            operationId,
            interruptSignalSent,
            guaranteed: false,
        };
    }
}
exports.FigmaImporterMcpApi = FigmaImporterMcpApi;
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoibWNwLWFwaS5qcyIsInNvdXJjZVJvb3QiOiIiLCJzb3VyY2VzIjpbIi4uL3NvdXJjZS9tY3AtYXBpLnRzIl0sIm5hbWVzIjpbXSwibWFwcGluZ3MiOiI7OztBQTZOQSw4QkFTQztBQXRPRCxtQ0FBaUQ7QUFDakQsK0JBQWtDO0FBQ2xDLHFEQUF5RDtBQUN6RCxxQ0FBK0M7QUFDL0MsMkNBQStDO0FBQy9DLCtDQUF1RDtBQUN2RCxrREFLZ0M7QUFDaEMsb0RBQTZFO0FBd0U3RSxTQUFTLGNBQWMsQ0FBQyxRQUF3QjtJQUM1QyxPQUFPO1FBQ0gsU0FBUyxFQUFFLFFBQVEsQ0FBQyxTQUFTO1FBQzdCLFdBQVcsRUFBRSxRQUFRLENBQUMsV0FBVztRQUNqQyxZQUFZLEVBQUUsUUFBUSxDQUFDLFlBQVk7UUFDbkMsS0FBSyxFQUFFLFFBQVEsQ0FBQyxLQUFLO1FBQ3JCLGNBQWMsRUFBRSxRQUFRLENBQUMsY0FBYztRQUN2QyxhQUFhLEVBQUUsUUFBUSxDQUFDLGFBQWE7UUFDckMsUUFBUSxFQUFFLFFBQVEsQ0FBQyxRQUFRO1FBQzNCLGtCQUFrQixFQUFFLFFBQVEsQ0FBQyxrQkFBa0IsS0FBSyxLQUFLO1FBQ3pELE9BQU8sRUFBRSxFQUFFLEdBQUcsUUFBUSxDQUFDLE9BQU8sRUFBRTtLQUNuQyxDQUFDO0FBQ04sQ0FBQztBQVNELE1BQU0sY0FBYyxHQUFHLElBQUksR0FBRyxDQUFlLENBQUMsUUFBUSxFQUFFLFVBQVUsRUFBRSxRQUFRLEVBQUUsV0FBVyxDQUFDLENBQUMsQ0FBQztBQUM1RixNQUFNLFVBQVUsR0FBRyxJQUFJLEdBQUcsQ0FBVztJQUNqQyxNQUFNO0lBQ04sTUFBTTtJQUNOLFFBQVE7SUFDUixPQUFPO0lBQ1AsVUFBVTtJQUNWLFFBQVE7SUFDUixZQUFZO0lBQ1osUUFBUTtJQUNSLFlBQVk7Q0FDZixDQUFDLENBQUM7QUFFSCxTQUFTLE1BQU0sQ0FBQyxLQUFjO0lBQzFCLElBQUksQ0FBQyxLQUFLLElBQUksT0FBTyxLQUFLLEtBQUssUUFBUSxJQUFJLEtBQUssQ0FBQyxPQUFPLENBQUMsS0FBSyxDQUFDLEVBQUUsQ0FBQztRQUM5RCxNQUFNLElBQUkseUJBQWMsQ0FBQyxpQkFBaUIsRUFBRSxZQUFZLENBQUMsQ0FBQztJQUM5RCxDQUFDO0lBQ0QsT0FBTyxLQUFnQyxDQUFDO0FBQzVDLENBQUM7QUFFRCxTQUFTLGNBQWMsQ0FBQyxLQUFjLEVBQUUsS0FBYSxFQUFFLFNBQVMsR0FBRyxJQUFJO0lBQ25FLElBQUksT0FBTyxLQUFLLEtBQUssUUFBUSxJQUFJLENBQUMsS0FBSyxDQUFDLElBQUksRUFBRSxFQUFFLENBQUM7UUFDN0MsTUFBTSxJQUFJLHlCQUFjLENBQUMsaUJBQWlCLEVBQUUsR0FBRyxLQUFLLFFBQVEsQ0FBQyxDQUFDO0lBQ2xFLENBQUM7SUFDRCxNQUFNLE1BQU0sR0FBRyxLQUFLLENBQUMsSUFBSSxFQUFFLENBQUM7SUFDNUIsSUFBSSxNQUFNLENBQUMsTUFBTSxHQUFHLFNBQVMsRUFBRSxDQUFDO1FBQzVCLE1BQU0sSUFBSSx5QkFBYyxDQUFDLGlCQUFpQixFQUFFLEdBQUcsS0FBSyxPQUFPLFNBQVMsUUFBUSxDQUFDLENBQUM7SUFDbEYsQ0FBQztJQUNELE9BQU8sTUFBTSxDQUFDO0FBQ2xCLENBQUM7QUFFRCxTQUFTLG1CQUFtQixDQUFDLEtBQWMsRUFBRSxLQUFhO0lBQ3RELElBQUksS0FBSyxLQUFLLFNBQVM7UUFBRSxPQUFPLFNBQVMsQ0FBQztJQUMxQyxJQUFJLENBQUMsS0FBSyxDQUFDLE9BQU8sQ0FBQyxLQUFLLENBQUMsSUFBSSxLQUFLLENBQUMsSUFBSSxDQUFDLENBQUMsSUFBSSxFQUFFLEVBQUUsQ0FBQyxPQUFPLElBQUksS0FBSyxRQUFRLENBQUMsRUFBRSxDQUFDO1FBQzFFLE1BQU0sSUFBSSx5QkFBYyxDQUFDLGlCQUFpQixFQUFFLEdBQUcsS0FBSyxZQUFZLENBQUMsQ0FBQztJQUN0RSxDQUFDO0lBQ0QsT0FBTyxLQUFpQixDQUFDO0FBQzdCLENBQUM7QUFFRCxTQUFTLGNBQWMsQ0FBQyxLQUFjLEVBQUUsUUFBZ0IsRUFBRSxHQUFXLEVBQUUsR0FBVyxFQUFFLEtBQWE7SUFDN0YsSUFBSSxLQUFLLEtBQUssU0FBUztRQUFFLE9BQU8sUUFBUSxDQUFDO0lBQ3pDLElBQUksT0FBTyxLQUFLLEtBQUssUUFBUSxJQUFJLENBQUMsTUFBTSxDQUFDLFNBQVMsQ0FBQyxLQUFLLENBQUMsSUFBSSxLQUFLLEdBQUcsR0FBRyxJQUFJLEtBQUssR0FBRyxHQUFHLEVBQUUsQ0FBQztRQUN0RixNQUFNLElBQUkseUJBQWMsQ0FBQyxpQkFBaUIsRUFBRSxHQUFHLEtBQUssUUFBUSxHQUFHLElBQUksR0FBRyxTQUFTLENBQUMsQ0FBQztJQUNyRixDQUFDO0lBQ0QsT0FBTyxLQUFLLENBQUM7QUFDakIsQ0FBQztBQUVELFNBQVMsWUFBWSxDQUFDLFNBQWlCLEVBQUUsUUFBZ0IsRUFBRSxNQUFjLEVBQUUsU0FBaUI7SUFDeEYsT0FBTyxNQUFNLENBQUMsSUFBSSxDQUFDLElBQUksQ0FBQyxTQUFTLENBQUMsRUFBRSxTQUFTLEVBQUUsUUFBUSxFQUFFLE1BQU0sRUFBRSxTQUFTLEVBQUUsQ0FBQyxFQUFFLE1BQU0sQ0FBQyxDQUFDLFFBQVEsQ0FBQyxXQUFXLENBQUMsQ0FBQztBQUNqSCxDQUFDO0FBRUQsU0FBUyxZQUFZLENBQUMsS0FBYyxFQUFFLFNBQWlCLEVBQUUsUUFBZ0IsRUFBRSxTQUFpQjtJQUN4RixJQUFJLEtBQUssS0FBSyxTQUFTLElBQUksS0FBSyxLQUFLLElBQUksSUFBSSxLQUFLLEtBQUssRUFBRTtRQUFFLE9BQU8sQ0FBQyxDQUFDO0lBQ3BFLElBQUksT0FBTyxLQUFLLEtBQUssUUFBUSxJQUFJLEtBQUssQ0FBQyxNQUFNLEdBQUcsR0FBRyxFQUFFLENBQUM7UUFDbEQsTUFBTSxJQUFJLHlCQUFjLENBQUMsZ0JBQWdCLEVBQUUsZUFBZSxDQUFDLENBQUM7SUFDaEUsQ0FBQztJQUNELElBQUksQ0FBQztRQUNELE1BQU0sT0FBTyxHQUFHLElBQUksQ0FBQyxLQUFLLENBQUMsTUFBTSxDQUFDLElBQUksQ0FBQyxLQUFLLEVBQUUsV0FBVyxDQUFDLENBQUMsUUFBUSxDQUFDLE1BQU0sQ0FBQyxDQUE0QixDQUFDO1FBQ3hHLElBQUksT0FBTyxDQUFDLFNBQVMsS0FBSyxTQUFTLElBQUksT0FBTyxDQUFDLFFBQVEsS0FBSyxRQUFRLElBQUksT0FBTyxDQUFDLFNBQVMsS0FBSyxTQUFTO2VBQ2hHLE9BQU8sT0FBTyxDQUFDLE1BQU0sS0FBSyxRQUFRLElBQUksQ0FBQyxNQUFNLENBQUMsU0FBUyxDQUFDLE9BQU8sQ0FBQyxNQUFNLENBQUMsSUFBSSxPQUFPLENBQUMsTUFBTSxHQUFHLENBQUMsRUFBRSxDQUFDO1lBQ25HLE1BQU0sSUFBSSxLQUFLLENBQUMsaUJBQWlCLENBQUMsQ0FBQztRQUN2QyxDQUFDO1FBQ0QsT0FBTyxPQUFPLENBQUMsTUFBTSxDQUFDO0lBQzFCLENBQUM7SUFBQyxNQUFNLENBQUM7UUFDTCxNQUFNLElBQUkseUJBQWMsQ0FBQyxnQkFBZ0IsRUFBRSwwQkFBMEIsQ0FBQyxDQUFDO0lBQzNFLENBQUM7QUFDTCxDQUFDO0FBRUQsU0FBUyxVQUFVLENBQUMsS0FBYztJQUM5QixPQUFPLElBQUEsbUJBQVUsRUFBQyxRQUFRLENBQUMsQ0FBQyxNQUFNLENBQUMsSUFBSSxDQUFDLFNBQVMsQ0FBQyxLQUFLLENBQUMsRUFBRSxNQUFNLENBQUMsQ0FBQyxNQUFNLENBQUMsS0FBSyxDQUFDLENBQUM7QUFDcEYsQ0FBQztBQUVELFNBQVMsbUJBQW1CLENBQUMsUUFBd0I7SUFDakQsT0FBTztRQUNILFNBQVMsRUFBRSxRQUFRLENBQUMsU0FBUztRQUM3QixXQUFXLEVBQUUsUUFBUSxDQUFDLFdBQVc7UUFDakMsWUFBWSxFQUFFLFFBQVEsQ0FBQyxZQUFZO1FBQ25DLG9CQUFvQixFQUFFLENBQUMsR0FBRyxRQUFRLENBQUMsb0JBQW9CLENBQUM7UUFDeEQsS0FBSyxFQUFFLFFBQVEsQ0FBQyxLQUFLO1FBQ3JCLGNBQWMsRUFBRSxRQUFRLENBQUMsY0FBYztRQUN2QyxhQUFhLEVBQUUsUUFBUSxDQUFDLGFBQWE7UUFDckMsUUFBUSxFQUFFLFFBQVEsQ0FBQyxRQUFRO1FBQzNCLGtCQUFrQixFQUFFLFFBQVEsQ0FBQyxrQkFBa0IsS0FBSyxLQUFLO1FBQ3pELE9BQU8sRUFBRSxNQUFNLENBQUMsT0FBTyxDQUFDLFFBQVEsQ0FBQyxPQUFPLENBQUMsQ0FBQyxJQUFJLENBQUMsQ0FBQyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsS0FBSyxDQUFDLEVBQUUsRUFBRSxDQUFDLElBQUksQ0FBQyxhQUFhLENBQUMsS0FBSyxDQUFDLENBQUM7S0FDakcsQ0FBQztBQUNOLENBQUM7QUFFRCxTQUFTLHdCQUF3QixDQUM3QixRQUEyQixFQUMzQixRQUF3QixFQUN4QixTQUEyQjtJQUUzQixPQUFPLFVBQVUsQ0FBQztRQUNkLE9BQU8sRUFBRSxRQUFRLENBQUMsT0FBTztRQUN6QixTQUFTLEVBQUUsUUFBUSxDQUFDLFNBQVM7UUFDN0IsUUFBUSxFQUFFLG1CQUFtQixDQUFDLFFBQVEsQ0FBQztRQUN2QyxTQUFTLEVBQUUsU0FBUyxDQUFDLEdBQUcsQ0FBQyxDQUFDLElBQUksRUFBRSxFQUFFOztZQUFDLE9BQUEsQ0FBQztnQkFDaEMsRUFBRSxFQUFFLElBQUksQ0FBQyxFQUFFO2dCQUNYLE1BQU0sRUFBRSxJQUFJLENBQUMsTUFBTTtnQkFDbkIsSUFBSSxFQUFFLElBQUksQ0FBQyxJQUFJO2dCQUNmLFNBQVMsRUFBRSxJQUFJLENBQUMsU0FBUztnQkFDekIsUUFBUSxFQUFFLElBQUksQ0FBQyxRQUFRLEtBQUssSUFBSTtnQkFDaEMsSUFBSSxFQUFFLE1BQUEsSUFBSSxDQUFDLElBQUksbUNBQUksSUFBSTtnQkFDdkIsZ0JBQWdCLEVBQUUsTUFBQSxJQUFJLENBQUMsZ0JBQWdCLG1DQUFJLElBQUk7YUFDbEQsQ0FBQyxDQUFBO1NBQUEsQ0FBQztLQUNOLENBQUMsQ0FBQztBQUNQLENBQUM7QUFFRCxTQUFTLHVCQUF1QixDQUFDLEtBQWMsRUFBRSxLQUFhO0lBQzFELE1BQU0sTUFBTSxHQUFHLGNBQWMsQ0FBQyxLQUFLLEVBQUUsS0FBSyxFQUFFLEdBQUcsQ0FBQyxDQUFDLE9BQU8sQ0FBQyxLQUFLLEVBQUUsR0FBRyxDQUFDLENBQUMsT0FBTyxDQUFDLE9BQU8sRUFBRSxFQUFFLENBQUMsQ0FBQyxPQUFPLENBQUMsTUFBTSxFQUFFLEVBQUUsQ0FBQyxDQUFDO0lBQzlHLElBQUksSUFBQSxpQkFBVSxFQUFDLE1BQU0sQ0FBQyxJQUFJLE1BQU0sQ0FBQyxVQUFVLENBQUMsR0FBRyxDQUFDLElBQUksTUFBTSxDQUFDLEtBQUssQ0FBQyxHQUFHLENBQUMsQ0FBQyxJQUFJLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxDQUFDLENBQUMsSUFBSSxJQUFJLElBQUksS0FBSyxHQUFHLElBQUksSUFBSSxLQUFLLElBQUksQ0FBQyxFQUFFLENBQUM7UUFDM0gsTUFBTSxJQUFJLHlCQUFjLENBQUMsa0JBQWtCLEVBQUUsR0FBRyxLQUFLLHNCQUFzQixDQUFDLENBQUM7SUFDakYsQ0FBQztJQUNELE9BQU8sTUFBTSxDQUFDO0FBQ2xCLENBQUM7QUFFRCxTQUFnQixTQUFTLENBQUMsS0FBb0I7SUFDMUMsTUFBTSxNQUFNLEdBQXNCLEVBQUUsQ0FBQztJQUNyQyxNQUFNLEtBQUssR0FBRyxDQUFDLElBQWlCLEVBQUUsWUFBZ0MsRUFBRSxLQUFhLEVBQUUsSUFBYyxFQUFFLEVBQUU7UUFDakcsTUFBTSxRQUFRLEdBQUcsQ0FBQyxHQUFHLElBQUksRUFBRSxJQUFJLENBQUMsSUFBSSxDQUFDLENBQUM7UUFDdEMsTUFBTSxDQUFDLElBQUksQ0FBQyxFQUFFLElBQUksRUFBRSxZQUFZLEVBQUUsS0FBSyxFQUFFLElBQUksRUFBRSxRQUFRLEVBQUUsQ0FBQyxDQUFDO1FBQzNELElBQUksQ0FBQyxRQUFRLENBQUMsT0FBTyxDQUFDLENBQUMsS0FBSyxFQUFFLEVBQUUsQ0FBQyxLQUFLLENBQUMsS0FBSyxFQUFFLElBQUksQ0FBQyxFQUFFLEVBQUUsS0FBSyxHQUFHLENBQUMsRUFBRSxRQUFRLENBQUMsQ0FBQyxDQUFDO0lBQ2pGLENBQUMsQ0FBQztJQUNGLEtBQUssQ0FBQyxPQUFPLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxDQUFDLEtBQUssQ0FBQyxJQUFJLEVBQUUsU0FBUyxFQUFFLENBQUMsRUFBRSxFQUFFLENBQUMsQ0FBQyxDQUFDO0lBQ3ZELE9BQU8sTUFBTSxDQUFDO0FBQ2xCLENBQUM7QUFFRCxTQUFTLGVBQWUsQ0FBQyxJQUFpQjtJQUN0QyxPQUFPO1FBQ0gsRUFBRSxFQUFFLElBQUksQ0FBQyxFQUFFO1FBQ1gsTUFBTSxFQUFFLElBQUEsMEJBQWtCLEVBQUMsSUFBSSxDQUFDO1FBQ2hDLElBQUksRUFBRSxJQUFJLENBQUMsSUFBSTtRQUNmLFNBQVMsRUFBRSxJQUFJLENBQUMsY0FBYztRQUM5QixRQUFRLEVBQUUsS0FBSztRQUNmLEdBQUcsQ0FBQyxJQUFJLENBQUMsZ0JBQWdCLENBQUMsQ0FBQyxDQUFDLEVBQUUsZ0JBQWdCLEVBQUUsSUFBSSxDQUFDLGdCQUFnQixFQUFFLENBQUMsQ0FBQyxDQUFDLEVBQUUsQ0FBQztLQUNoRixDQUFDO0FBQ04sQ0FBQztBQUVELFNBQVMsV0FBVyxDQUFDLFFBQTJCO0lBQzVDLE9BQU8sSUFBSSxHQUFHLENBQUMsUUFBUSxDQUFDLGFBQWEsQ0FBQyxHQUFHLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxDQUFDLENBQUMsSUFBSSxDQUFDLEVBQUUsRUFBRSxFQUFFLEdBQUcsSUFBSSxFQUFFLENBQUMsQ0FBQyxDQUFDLENBQUM7QUFDakYsQ0FBQztBQUVELGlGQUFpRjtBQUNqRixTQUFTLG1CQUFtQixDQUFDLFFBQTJCLEVBQUUsUUFBd0I7O0lBQzlFLE1BQU0sUUFBUSxHQUFHLFNBQVMsQ0FBQyxRQUFRLENBQUMsSUFBSSxDQUFDLENBQUM7SUFDMUMsTUFBTSxLQUFLLEdBQUcsV0FBVyxDQUFDLFFBQVEsQ0FBQyxDQUFDO0lBQ3BDLE1BQU0sZ0JBQWdCLEdBQUcsSUFBSSxHQUFHLEVBQXdCLENBQUM7SUFDekQsTUFBTSxXQUFXLEdBQUcsSUFBSSxHQUFHLEVBQVUsQ0FBQztJQUN0QyxNQUFNLFVBQVUsR0FBRyxJQUFJLEdBQUcsRUFBVSxDQUFDO0lBQ3JDLE1BQU0sY0FBYyxHQUFHLElBQUksR0FBRyxFQUFrQixDQUFDO0lBQ2pELEtBQUssTUFBTSxFQUFFLElBQUksRUFBRSxJQUFJLFFBQVEsRUFBRSxDQUFDO1FBQzlCLE1BQU0sT0FBTyxHQUFHLEtBQUssQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDO1FBQ25DLE1BQU0sTUFBTSxHQUFHLENBQUEsT0FBTyxhQUFQLE9BQU8sdUJBQVAsT0FBTyxDQUFFLFFBQVEsTUFBSyxJQUFJLENBQUMsQ0FBQyxDQUFDLElBQUEsc0NBQXFCLEVBQUMsT0FBTyxDQUFDLE1BQU0sQ0FBQyxDQUFDLENBQUMsQ0FBQyxJQUFBLDBCQUFrQixFQUFDLElBQUksQ0FBQyxDQUFDO1FBQzdHLGdCQUFnQixDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxFQUFFLE1BQU0sQ0FBQyxDQUFDO1FBQ3RDLElBQUksQ0FBQSxPQUFPLGFBQVAsT0FBTyx1QkFBUCxPQUFPLENBQUUsUUFBUSxNQUFLLElBQUk7WUFBRSxXQUFXLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsQ0FBQztRQUN6RCxJQUFJLE9BQU8sYUFBUCxPQUFPLHVCQUFQLE9BQU8sQ0FBRSxJQUFJO1lBQUUsVUFBVSxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLENBQUM7UUFDM0MsTUFBTSxJQUFJLEdBQUcsQ0FBQSxPQUFPLGFBQVAsT0FBTyx1QkFBUCxPQUFPLENBQUUsUUFBUSxNQUFLLElBQUksQ0FBQyxDQUFDLENBQUMsT0FBTyxDQUFDLElBQUksQ0FBQyxDQUFDLENBQUMsSUFBSSxDQUFDLElBQUksQ0FBQztRQUNuRSxNQUFNLFNBQVMsR0FBRyxJQUFBLG9DQUFzQixFQUFDLE1BQUEsT0FBTyxhQUFQLE9BQU8sdUJBQVAsT0FBTyxDQUFFLGdCQUFnQixtQ0FBSSxJQUFJLENBQUMsZ0JBQWdCLENBQUMsQ0FBQztRQUM3RixJQUFJLFNBQVMsSUFBSSxDQUFDLElBQUksS0FBSyxZQUFZLElBQUksQ0FBQyxDQUFBLE9BQU8sYUFBUCxPQUFPLHVCQUFQLE9BQU8sQ0FBRSxRQUFRLEtBQUksTUFBTSxLQUFLLFVBQVUsQ0FBQyxDQUFDLEVBQUUsQ0FBQztZQUN2RixjQUFjLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLEVBQUUsU0FBUyxDQUFDLEdBQUcsQ0FBQyxDQUFDO1FBQy9DLENBQUM7SUFDTCxDQUFDO0lBQ0QsTUFBTSxPQUFPLEdBQUcsSUFBQSw4QkFBc0IsRUFBQyxRQUFRLENBQUMsSUFBSSxFQUFFLGdCQUFnQixFQUFFLGNBQWMsRUFBRSxXQUFXLENBQUMsQ0FBQztJQUNyRyxNQUFNLEdBQUcsR0FBRyxTQUFTLENBQUMsT0FBTyxDQUFDLElBQUksQ0FBQyxDQUFDO0lBQ3BDLE1BQU0sZUFBZSxHQUFHLElBQUksR0FBRyxFQUFVLENBQUM7SUFDMUMsS0FBSyxNQUFNLEVBQUUsSUFBSSxFQUFFLElBQUksR0FBRyxFQUFFLENBQUM7UUFDekIsTUFBTSxPQUFPLEdBQUcsS0FBSyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLENBQUM7UUFDbkMsTUFBTSxTQUFTLEdBQUcsQ0FBQSxPQUFPLGFBQVAsT0FBTyx1QkFBUCxPQUFPLENBQUUsUUFBUSxNQUFLLElBQUksQ0FBQyxDQUFDLENBQUMsT0FBTyxDQUFDLFNBQVMsQ0FBQyxDQUFDLENBQUMsSUFBSSxDQUFDLGNBQWMsQ0FBQztRQUN2RixJQUFJLFNBQVMsSUFBSSxJQUFJLENBQUMsY0FBYztZQUFFLGVBQWUsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDO0lBQ3ZFLENBQUM7SUFDRCxNQUFNLFNBQVMsR0FBRyxJQUFBLCtCQUF1QixFQUFDLE9BQU8sQ0FBQyxJQUFJLEVBQUUsT0FBTyxDQUFDLGdCQUFnQixFQUFFLGVBQWUsRUFDN0YsV0FBVyxFQUFFLFVBQVUsRUFBRSxRQUFRLENBQUMsa0JBQWtCLEtBQUssS0FBSyxDQUFDLENBQUM7SUFDcEUsT0FBTyxFQUFFLEdBQUcsRUFBRSxLQUFLLEVBQUUsZ0JBQWdCLEVBQUUsT0FBTyxDQUFDLGdCQUFnQixFQUFFLFNBQVMsRUFBRSxDQUFDO0FBQ2pGLENBQUM7QUFFRCxTQUFTLGtCQUFrQixDQUFDLElBQWlCLEVBQUUsT0FBd0I7O0lBQ25FLE9BQU8sTUFBQSxJQUFBLG9DQUFzQixFQUFDLE1BQUEsT0FBTyxhQUFQLE9BQU8sdUJBQVAsT0FBTyxDQUFFLGdCQUFnQixtQ0FBSSxJQUFJLENBQUMsZ0JBQWdCLENBQUMsMENBQUUsR0FBRyxDQUFDO0FBQzNGLENBQUM7QUFFRCxTQUFTLHVCQUF1QixDQUFDLFFBQTJCLEVBQUUsUUFBd0I7SUFDbEYsTUFBTSxFQUFFLEdBQUcsRUFBRSxLQUFLLEVBQUUsU0FBUyxFQUFFLEdBQUcsbUJBQW1CLENBQUMsUUFBUSxFQUFFLFFBQVEsQ0FBQyxDQUFDO0lBQzFFLE9BQU8sR0FBRyxDQUFDLEdBQUcsQ0FBQyxDQUFDLEVBQUUsSUFBSSxFQUFFLEVBQUUsRUFBRTs7UUFDeEIsTUFBTSxPQUFPLEdBQUcsS0FBSyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLENBQUM7UUFDbkMsTUFBTSxnQkFBZ0IsR0FBRyxrQkFBa0IsQ0FBQyxJQUFJLEVBQUUsT0FBTyxDQUFDLENBQUM7UUFDM0QsTUFBTSxNQUFNLEdBQUcsTUFBQSxTQUFTLENBQUMsT0FBTyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLG1DQUFJLElBQUEsMEJBQWtCLEVBQUMsSUFBSSxDQUFDLENBQUM7UUFDMUUsTUFBTSxJQUFJLEdBQUcsQ0FBQSxPQUFPLGFBQVAsT0FBTyx1QkFBUCxPQUFPLENBQUUsUUFBUSxNQUFLLElBQUksQ0FBQyxDQUFDLENBQUMsT0FBTyxDQUFDLElBQUksQ0FBQyxDQUFDLENBQUMsSUFBSSxDQUFDLElBQUksQ0FBQztRQUNuRSxPQUFPO1lBQ0gsRUFBRSxFQUFFLElBQUksQ0FBQyxFQUFFO1lBQ1gsTUFBTTtZQUNOLElBQUk7WUFDSixTQUFTLEVBQUUsZ0JBQWdCLElBQUksTUFBTSxLQUFLLFVBQVUsSUFBSSxJQUFJLEtBQUssWUFBWTtnQkFDekUsQ0FBQyxDQUFDLEtBQUssQ0FBQyxDQUFDLENBQUMsQ0FBQSxPQUFPLGFBQVAsT0FBTyx1QkFBUCxPQUFPLENBQUUsUUFBUSxNQUFLLElBQUksQ0FBQyxDQUFDLENBQUMsT0FBTyxDQUFDLFNBQVMsQ0FBQyxDQUFDLENBQUMsSUFBSSxDQUFDLGNBQWM7WUFDbEYsUUFBUSxFQUFFLENBQUEsT0FBTyxhQUFQLE9BQU8sdUJBQVAsT0FBTyxDQUFFLFFBQVEsTUFBSyxJQUFJO1lBQ3BDLEdBQUcsQ0FBQyxDQUFBLE9BQU8sYUFBUCxPQUFPLHVCQUFQLE9BQU8sQ0FBRSxJQUFJLEVBQUMsQ0FBQyxDQUFDLEVBQUUsSUFBSSxFQUFFLE9BQU8sQ0FBQyxJQUFJLEVBQUUsQ0FBQyxDQUFDLENBQUMsRUFBRSxDQUFDO1lBQ2hELEdBQUcsQ0FBQyxnQkFBZ0IsQ0FBQyxDQUFDLENBQUMsRUFBRSxnQkFBZ0IsRUFBRSxDQUFDLENBQUMsQ0FBQyxFQUFFLENBQUM7U0FDcEQsQ0FBQztJQUNOLENBQUMsQ0FBQyxDQUFDO0FBQ1AsQ0FBQztBQUVELFNBQVMscUJBQXFCLENBQUMsS0FBYztJQUN6QyxJQUFJLENBQUMsS0FBSyxJQUFJLE9BQU8sS0FBSyxLQUFLLFFBQVEsSUFBSSxLQUFLLENBQUMsT0FBTyxDQUFDLEtBQUssQ0FBQyxFQUFFLENBQUM7UUFDOUQsT0FBTyxFQUFFLFNBQVMsRUFBRSxJQUFJLEVBQUUsQ0FBQztJQUMvQixDQUFDO0lBQ0QsTUFBTSxNQUFNLEdBQUcsS0FBZ0MsQ0FBQztJQUNoRCxNQUFNLE9BQU8sR0FBNEIsRUFBRSxTQUFTLEVBQUUsSUFBSSxFQUFFLENBQUM7SUFDN0QsSUFBSSxNQUFNLENBQUMsTUFBTSxJQUFJLE9BQU8sTUFBTSxDQUFDLE1BQU0sS0FBSyxRQUFRO1FBQUUsT0FBTyxDQUFDLGVBQWUsR0FBRyxJQUFJLENBQUM7SUFDdkYsSUFBSSxPQUFPLE1BQU0sQ0FBQyxPQUFPLEtBQUssUUFBUSxJQUFJLE1BQU0sQ0FBQyxRQUFRLENBQUMsTUFBTSxDQUFDLE9BQU8sQ0FBQztRQUFFLE9BQU8sQ0FBQyxPQUFPLEdBQUcsTUFBTSxDQUFDLE9BQU8sQ0FBQztJQUM1RyxJQUFJLE9BQU8sTUFBTSxDQUFDLE9BQU8sS0FBSyxRQUFRLElBQUksTUFBTSxDQUFDLFFBQVEsQ0FBQyxNQUFNLENBQUMsT0FBTyxDQUFDO1FBQUUsT0FBTyxDQUFDLE9BQU8sR0FBRyxNQUFNLENBQUMsT0FBTyxDQUFDO0lBQzVHLElBQUksT0FBTyxNQUFNLENBQUMsU0FBUyxLQUFLLFFBQVE7UUFBRSxPQUFPLENBQUMsU0FBUyxHQUFHLE1BQU0sQ0FBQyxTQUFTLENBQUM7SUFDL0UsSUFBSSxPQUFPLE1BQU0sQ0FBQyxhQUFhLEtBQUssU0FBUztRQUFFLE9BQU8sQ0FBQyxhQUFhLEdBQUcsTUFBTSxDQUFDLGFBQWEsQ0FBQztJQUM1RixJQUFJLEtBQUssQ0FBQyxPQUFPLENBQUMsTUFBTSxDQUFDLFFBQVEsQ0FBQyxFQUFFLENBQUM7UUFDakMsT0FBTyxDQUFDLFFBQVEsR0FBRyxNQUFNLENBQUMsUUFBUTthQUM3QixNQUFNLENBQUMsQ0FBQyxJQUFJLEVBQWtCLEVBQUUsQ0FBQyxPQUFPLElBQUksS0FBSyxRQUFRLENBQUM7YUFDMUQsS0FBSyxDQUFDLENBQUMsRUFBRSxHQUFHLENBQUM7YUFDYixHQUFHLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxDQUFDLElBQUksQ0FBQyxLQUFLLENBQUMsQ0FBQyxFQUFFLEdBQUcsQ0FBQyxDQUFDLENBQUM7SUFDM0MsQ0FBQztJQUNELE9BQU8sT0FBTyxDQUFDO0FBQ25CLENBQUM7QUFFRCxNQUFhLG1CQUFtQjtJQU81QixZQUE2QixJQUFnQjtRQUFoQixTQUFJLEdBQUosSUFBSSxDQUFZO1FBTnJDLFlBQU8sR0FBNkIsSUFBSSxDQUFDO1FBQ3pDLGlCQUFZLEdBQTJCLElBQUksQ0FBQztRQUM1QyxnQ0FBMkIsR0FBRyxLQUFLLENBQUM7UUFDM0IscUJBQWdCLEdBQUcsSUFBSSxHQUFHLEVBQThCLENBQUM7UUFDbEUsdUJBQWtCLEdBQWtCLE9BQU8sQ0FBQyxPQUFPLEVBQUUsQ0FBQztJQUVkLENBQUM7SUFFakQsS0FBSyxDQUFDLE1BQU0sQ0FBQyxNQUF1QixFQUFFLE1BQWUsRUFBRSxNQUFvQjtRQUN2RSxRQUFRLE1BQU0sRUFBRSxDQUFDO1lBQ2IsS0FBSyxXQUFXLENBQUMsQ0FBQyxPQUFPLElBQUksQ0FBQyxTQUFTLEVBQUUsQ0FBQztZQUMxQyxLQUFLLGVBQWUsQ0FBQyxDQUFDLE9BQU8sSUFBSSxDQUFDLGFBQWEsQ0FBQyxNQUFNLENBQUMsQ0FBQztZQUN4RCxLQUFLLFdBQVcsQ0FBQyxDQUFDLE9BQU8sSUFBSSxDQUFDLFNBQVMsQ0FBQyxNQUFNLENBQUMsQ0FBQztZQUNoRCxLQUFLLFlBQVksQ0FBQyxDQUFDLE9BQU8sSUFBSSxDQUFDLFVBQVUsQ0FBQyxNQUFNLENBQUMsQ0FBQztZQUNsRCxLQUFLLGdCQUFnQixDQUFDLENBQUMsT0FBTyxJQUFJLENBQUMsY0FBYyxDQUFDLE1BQU0sQ0FBQyxDQUFDO1lBQzFELEtBQUssYUFBYSxDQUFDLENBQUMsT0FBTyxJQUFJLENBQUMsV0FBVyxDQUFDLE1BQU0sQ0FBQyxDQUFDO1lBQ3BELEtBQUssYUFBYSxDQUFDLENBQUMsT0FBTyxJQUFJLENBQUMsV0FBVyxDQUFDLE1BQU0sQ0FBQyxDQUFDO1lBQ3BELEtBQUssZ0JBQWdCLENBQUMsQ0FBQyxPQUFPLElBQUksQ0FBQyxjQUFjLENBQUMsTUFBTSxFQUFFLE1BQU0sQ0FBQyxDQUFDO1lBQ2xFLEtBQUssY0FBYyxDQUFDLENBQUMsT0FBTyxJQUFJLENBQUMsWUFBWSxDQUFDLE1BQU0sQ0FBQyxDQUFDO1lBQ3RELE9BQU8sQ0FBQyxDQUFDLE1BQU0sSUFBSSx5QkFBYyxDQUFDLG9CQUFvQixFQUFFLGlCQUFpQixDQUFDLENBQUM7UUFDL0UsQ0FBQztJQUNMLENBQUM7SUFFTyxLQUFLLENBQUMsU0FBUzs7UUFDbkIsTUFBTSxLQUFLLEdBQUcsTUFBTSxJQUFJLENBQUMsSUFBSSxDQUFDLFFBQVEsRUFBRSxDQUFDO1FBQ3pDLE1BQU0sWUFBWSxHQUFHLE9BQU8sQ0FBQyxJQUFJLENBQUMsT0FBTztlQUNsQyxJQUFJLENBQUMsT0FBTyxDQUFDLFlBQVksS0FBSyxJQUFJLENBQUMsSUFBSSxDQUFDLG1CQUFtQixFQUFFO2VBQzdELENBQUEsTUFBQSxLQUFLLENBQUMsUUFBUSwwQ0FBRSxPQUFPLE1BQUssSUFBSSxDQUFDLE9BQU8sQ0FBQyxPQUFPLENBQUMsQ0FBQztRQUN6RCxPQUFPO1lBQ0gsU0FBUyxFQUFFLElBQUk7WUFDZixhQUFhLEVBQUUsS0FBSyxDQUFDLE9BQU87WUFDNUIsY0FBYyxFQUFFLElBQUksQ0FBQyxJQUFJLENBQUMsY0FBYztZQUN4QyxXQUFXLEVBQUUsSUFBSSxDQUFDLElBQUksQ0FBQyxXQUFXO1lBQ2xDLEtBQUssRUFBRTtnQkFDSCxVQUFVLEVBQUUsS0FBSyxDQUFDLEtBQUssQ0FBQyxRQUFRO2dCQUNoQyxVQUFVLEVBQUUsS0FBSyxDQUFDLEtBQUssQ0FBQyxVQUFVO2dCQUNsQyxPQUFPLEVBQUUsS0FBSyxDQUFDLEtBQUssQ0FBQyxPQUFPO2dCQUM1QixHQUFHLENBQUMsS0FBSyxDQUFDLEtBQUssQ0FBQyxPQUFPLENBQUMsQ0FBQyxDQUFDLEVBQUUsT0FBTyxFQUFFLEtBQUssQ0FBQyxLQUFLLENBQUMsT0FBTyxFQUFFLENBQUMsQ0FBQyxDQUFDLEVBQUUsQ0FBQzthQUNuRTtZQUNELFFBQVEsRUFBRSxjQUFjLENBQUMsS0FBSyxDQUFDLFFBQVEsQ0FBQztZQUN4QyxJQUFJLEVBQUUsSUFBSSxDQUFDLFlBQVksS0FBSyxJQUFJLElBQUksSUFBSSxDQUFDLElBQUksQ0FBQyxZQUFZLEVBQUU7WUFDNUQsUUFBUSxFQUFFLEtBQUssQ0FBQyxRQUFRLENBQUMsQ0FBQyxDQUFDO2dCQUN2QixRQUFRLEVBQUUsS0FBSyxDQUFDLFFBQVEsQ0FBQyxRQUFRO2dCQUNqQyxTQUFTLEVBQUUsS0FBSyxDQUFDLFFBQVEsQ0FBQyxTQUFTO2dCQUNuQyxTQUFTLEVBQUUsU0FBUyxDQUFDLEtBQUssQ0FBQyxRQUFRLENBQUMsSUFBSSxDQUFDLENBQUMsTUFBTTtnQkFDaEQsaUJBQWlCLEVBQUUsWUFBWSxDQUFDLENBQUMsQ0FBQyxNQUFBLElBQUksQ0FBQyxPQUFPLDBDQUFFLEVBQUUsQ0FBQyxDQUFDLENBQUMsU0FBUzthQUNqRSxDQUFDLENBQUMsQ0FBQyxJQUFJO1NBQ1gsQ0FBQztJQUNOLENBQUM7SUFFTyxLQUFLLENBQUMsYUFBYSxDQUFDLE1BQWU7UUFDdkMsSUFBSSxJQUFJLENBQUMsWUFBWSxJQUFJLElBQUksQ0FBQyxJQUFJLENBQUMsWUFBWSxFQUFFLEVBQUUsQ0FBQztZQUNoRCxNQUFNLElBQUkseUJBQWMsQ0FBQyxNQUFNLEVBQUUscUJBQXFCLEVBQUUsSUFBSSxDQUFDLENBQUM7UUFDbEUsQ0FBQztRQUNELE1BQU0sS0FBSyxHQUFHLE1BQU0sQ0FBQyxNQUFNLENBQUMsQ0FBQztRQUM3QixNQUFNLFNBQVMsR0FBRyxjQUFjLENBQUMsS0FBSyxDQUFDLFNBQVMsRUFBRSxXQUFXLENBQUMsQ0FBQztRQUMvRCxNQUFNLEtBQUssR0FBRyxNQUFNLElBQUksQ0FBQyxJQUFJLENBQUMsUUFBUSxFQUFFLENBQUM7UUFDekMsSUFBSSxDQUFDLEtBQUssQ0FBQyxLQUFLLENBQUMsUUFBUSxFQUFFLENBQUM7WUFDeEIsTUFBTSxJQUFJLHlCQUFjLENBQUMsc0JBQXNCLEVBQUUsbUNBQW1DLENBQUMsQ0FBQztRQUMxRixDQUFDO1FBQ0QsSUFBSSxDQUFDO1lBQ0QsSUFBQSxzQkFBZ0IsRUFBQyxTQUFTLENBQUMsQ0FBQztRQUNoQyxDQUFDO1FBQUMsTUFBTSxDQUFDO1lBQ0wsTUFBTSxJQUFJLHlCQUFjLENBQUMsc0JBQXNCLEVBQUUsdUNBQXVDLENBQUMsQ0FBQztRQUM5RixDQUFDO1FBQ0QsTUFBTSxRQUFRLEdBQUcsTUFBTSxJQUFJLENBQUMsSUFBSSxDQUFDLGFBQWEsQ0FBQyxTQUFTLENBQUMsQ0FBQztRQUMxRCxNQUFNLEVBQUUsR0FBRyxJQUFBLG9CQUFXLEVBQUMsRUFBRSxDQUFDLENBQUMsUUFBUSxDQUFDLFdBQVcsQ0FBQyxDQUFDO1FBQ2pELElBQUksQ0FBQyxPQUFPLEdBQUc7WUFDWCxFQUFFO1lBQ0YsWUFBWSxFQUFFLElBQUksQ0FBQyxJQUFJLENBQUMsbUJBQW1CLEVBQUU7WUFDN0MsUUFBUSxFQUFFLENBQUM7WUFDWCxPQUFPLEVBQUUsUUFBUSxDQUFDLE9BQU87WUFDekIsU0FBUyxFQUFFLFFBQVEsQ0FBQyxTQUFTO1lBQzdCLE9BQU8sRUFBRSxJQUFJLEdBQUcsQ0FBQyxRQUFRLENBQUMsSUFBSSxDQUFDLEdBQUcsQ0FBQyxDQUFDLElBQUksRUFBRSxFQUFFLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDO1NBQ3pELENBQUM7UUFDRixPQUFPO1lBQ0gsaUJBQWlCLEVBQUUsRUFBRTtZQUNyQixRQUFRLEVBQUUsUUFBUSxDQUFDLFFBQVE7WUFDM0IsU0FBUyxFQUFFLFFBQVEsQ0FBQyxTQUFTO1lBQzdCLFNBQVMsRUFBRSxTQUFTLENBQUMsUUFBUSxDQUFDLElBQUksQ0FBQyxDQUFDLE1BQU07WUFDMUMsS0FBSyxFQUFFLFFBQVEsQ0FBQyxLQUFLO1lBQ3JCLEtBQUssRUFBRSxRQUFRLENBQUMsSUFBSSxDQUFDLEdBQUcsQ0FBQyxDQUFDLElBQUksRUFBRSxFQUFFLENBQUMsQ0FBQztnQkFDaEMsTUFBTSxFQUFFLElBQUksQ0FBQyxFQUFFO2dCQUNmLElBQUksRUFBRSxJQUFJLENBQUMsSUFBSTtnQkFDZixJQUFJLEVBQUUsSUFBSSxDQUFDLElBQUk7Z0JBQ2YsS0FBSyxFQUFFLElBQUksQ0FBQyxLQUFLO2dCQUNqQixNQUFNLEVBQUUsSUFBSSxDQUFDLE1BQU07Z0JBQ25CLFVBQVUsRUFBRSxJQUFJLENBQUMsUUFBUSxDQUFDLE1BQU07YUFDbkMsQ0FBQyxDQUFDO1NBQ04sQ0FBQztJQUNOLENBQUM7SUFFTyxLQUFLLENBQUMsZUFBZSxDQUFDLE1BQStCO1FBQ3pELE1BQU0sU0FBUyxHQUFHLGNBQWMsQ0FBQyxNQUFNLENBQUMsaUJBQWlCLEVBQUUsbUJBQW1CLEVBQUUsR0FBRyxDQUFDLENBQUM7UUFDckYsTUFBTSxPQUFPLEdBQUcsSUFBSSxDQUFDLE9BQU8sQ0FBQztRQUM3QixJQUFJLENBQUMsT0FBTyxJQUFJLE9BQU8sQ0FBQyxFQUFFLEtBQUssU0FBUyxJQUFJLE9BQU8sQ0FBQyxZQUFZLEtBQUssSUFBSSxDQUFDLElBQUksQ0FBQyxtQkFBbUIsRUFBRSxFQUFFLENBQUM7WUFDbkcsTUFBTSxJQUFJLHlCQUFjLENBQUMsd0JBQXdCLEVBQUUseUJBQXlCLENBQUMsQ0FBQztRQUNsRixDQUFDO1FBQ0QsTUFBTSxLQUFLLEdBQUcsTUFBTSxJQUFJLENBQUMsSUFBSSxDQUFDLFFBQVEsRUFBRSxDQUFDO1FBQ3pDLE1BQU0sUUFBUSxHQUFHLEtBQUssQ0FBQyxRQUFRLENBQUM7UUFDaEMsSUFBSSxDQUFDLFFBQVEsSUFBSSxRQUFRLENBQUMsT0FBTyxLQUFLLE9BQU8sQ0FBQyxPQUFPLElBQUksUUFBUSxDQUFDLFNBQVMsS0FBSyxPQUFPLENBQUMsU0FBUyxFQUFFLENBQUM7WUFDaEcsTUFBTSxJQUFJLHlCQUFjLENBQUMsd0JBQXdCLEVBQUUsMkJBQTJCLENBQUMsQ0FBQztRQUNwRixDQUFDO1FBQ0QsT0FBTyxFQUFFLE9BQU8sRUFBRSxRQUFRLEVBQUUsS0FBSyxFQUFFLENBQUM7SUFDeEMsQ0FBQztJQUVPLEtBQUssQ0FBQyxTQUFTLENBQUMsTUFBZTs7UUFDbkMsTUFBTSxLQUFLLEdBQUcsTUFBTSxDQUFDLE1BQU0sQ0FBQyxDQUFDO1FBQzdCLE1BQU0sRUFBRSxPQUFPLEVBQUUsUUFBUSxFQUFFLEtBQUssRUFBRSxHQUFHLE1BQU0sSUFBSSxDQUFDLGVBQWUsQ0FBQyxLQUFLLENBQUMsQ0FBQztRQUN2RSxNQUFNLEVBQUUsR0FBRyxFQUFFLEtBQUssRUFBRSxTQUFTLEVBQUUsZ0JBQWdCLEVBQUUsU0FBUyxFQUFFLEdBQUcsbUJBQW1CLENBQUMsUUFBUSxFQUFFLEtBQUssQ0FBQyxRQUFRLENBQUMsQ0FBQztRQUM3RyxNQUFNLElBQUksR0FBRyxJQUFJLEdBQUcsQ0FBQyxHQUFHLENBQUMsR0FBRyxDQUFDLENBQUMsSUFBSSxFQUFFLEVBQUUsQ0FBQyxDQUFDLElBQUksQ0FBQyxJQUFJLENBQUMsRUFBRSxFQUFFLElBQUksQ0FBQyxDQUFDLENBQUMsQ0FBQztRQUM5RCxNQUFNLFVBQVUsR0FBRyxPQUFPLEtBQUssQ0FBQyxVQUFVLEtBQUssUUFBUSxJQUFJLEtBQUssQ0FBQyxVQUFVLENBQUMsSUFBSSxFQUFFO1lBQzlFLENBQUMsQ0FBQyxLQUFLLENBQUMsVUFBVSxDQUFDLElBQUksRUFBRTtZQUN6QixDQUFDLENBQUMsU0FBUyxDQUFDO1FBQ2hCLE1BQU0sUUFBUSxHQUFHLFVBQVUsQ0FBQyxDQUFDLENBQUMsSUFBSSxDQUFDLEdBQUcsQ0FBQyxVQUFVLENBQUMsQ0FBQyxDQUFDLENBQUMsU0FBUyxDQUFDO1FBQy9ELElBQUksVUFBVSxJQUFJLENBQUMsUUFBUTtZQUFFLE1BQU0sSUFBSSx5QkFBYyxDQUFDLGdCQUFnQixFQUFFLE1BQU0sVUFBVSxPQUFPLENBQUMsQ0FBQztRQUNqRyxNQUFNLFFBQVEsR0FBRyxjQUFjLENBQUMsS0FBSyxDQUFDLEtBQUssRUFBRSxDQUFDLEVBQUUsQ0FBQyxFQUFFLEVBQUUsRUFBRSxPQUFPLENBQUMsQ0FBQztRQUNoRSxNQUFNLEtBQUssR0FBRyxjQUFjLENBQUMsS0FBSyxDQUFDLEtBQUssRUFBRSxFQUFFLEVBQUUsQ0FBQyxFQUFFLEdBQUcsRUFBRSxPQUFPLENBQUMsQ0FBQztRQUMvRCxNQUFNLE1BQU0sR0FBRyxPQUFPLEtBQUssQ0FBQyxNQUFNLEtBQUssUUFBUSxDQUFDLENBQUMsQ0FBQyxLQUFLLENBQUMsTUFBTSxDQUFDLElBQUksRUFBRSxDQUFDLGlCQUFpQixFQUFFLENBQUMsQ0FBQyxDQUFDLEVBQUUsQ0FBQztRQUMvRixNQUFNLEtBQUssR0FBRyxtQkFBbUIsQ0FBQyxLQUFLLENBQUMsS0FBSyxFQUFFLE9BQU8sQ0FBQyxDQUFDO1FBQ3hELE1BQU0sT0FBTyxHQUFHLG1CQUFtQixDQUFDLEtBQUssQ0FBQyxPQUFPLEVBQUUsU0FBUyxDQUFDLENBQUM7UUFDOUQsTUFBTSxLQUFLLEdBQUcsbUJBQW1CLENBQUMsS0FBSyxDQUFDLEtBQUssRUFBRSxPQUFPLENBQUMsQ0FBQztRQUN4RCxNQUFNLFdBQVcsR0FBRyxLQUFLLENBQUMsV0FBVyxLQUFLLElBQUksQ0FBQztRQUMvQyxNQUFNLFNBQVMsR0FBRyxNQUFBLFFBQVEsYUFBUixRQUFRLHVCQUFSLFFBQVEsQ0FBRSxLQUFLLG1DQUFJLENBQUMsQ0FBQztRQUN2QyxNQUFNLFdBQVcsR0FBRyxRQUFRO1lBQ3hCLENBQUMsQ0FBQyxJQUFJLEdBQUcsQ0FBQyxTQUFTLENBQUMsQ0FBQyxRQUFRLENBQUMsSUFBSSxDQUFDLENBQUMsQ0FBQyxHQUFHLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxDQUFDLElBQUksQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLENBQUM7WUFDakUsQ0FBQyxDQUFDLElBQUksQ0FBQztRQUNYLE1BQU0sVUFBVSxHQUFHLEdBQUcsQ0FBQyxNQUFNLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRTs7WUFDbkMsSUFBSSxXQUFXLElBQUksQ0FBQyxXQUFXLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDO2dCQUFFLE9BQU8sS0FBSyxDQUFDO1lBQ2hFLElBQUksSUFBSSxDQUFDLEtBQUssR0FBRyxTQUFTLEdBQUcsUUFBUTtnQkFBRSxPQUFPLEtBQUssQ0FBQztZQUNwRCxNQUFNLEtBQUssR0FBRyxTQUFTLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLENBQUM7WUFDMUMsTUFBTSxTQUFTLEdBQUcsTUFBQSxLQUFLLGFBQUwsS0FBSyx1QkFBTCxLQUFLLENBQUUsSUFBSSxtQ0FBSSxJQUFJLENBQUMsSUFBSSxDQUFDLElBQUksQ0FBQztZQUNoRCxNQUFNLE1BQU0sR0FBRyxNQUFBLFNBQVMsQ0FBQyxPQUFPLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLG1DQUFJLElBQUEsMEJBQWtCLEVBQUMsSUFBSSxDQUFDLElBQUksQ0FBQyxDQUFDO1lBQ3BGLE1BQU0sSUFBSSxHQUFHLElBQUEsNEJBQW9CLEVBQzdCLElBQUksQ0FBQyxJQUFJLEVBQ1QsQ0FBQSxLQUFLLGFBQUwsS0FBSyx1QkFBTCxLQUFLLENBQUUsUUFBUSxNQUFLLElBQUksQ0FBQyxDQUFDLENBQUMsS0FBSyxDQUFDLElBQUksQ0FBQyxDQUFDLENBQUMsSUFBSSxDQUFDLElBQUksQ0FBQyxJQUFJLEVBQ3RELE1BQU0sRUFDTixrQkFBa0IsQ0FBQyxJQUFJLENBQUMsSUFBSSxFQUFFLEtBQUssQ0FBQyxJQUFJLE1BQU0sS0FBSyxVQUFVO21CQUN0RCxDQUFDLENBQUEsS0FBSyxhQUFMLEtBQUssdUJBQUwsS0FBSyxDQUFFLFFBQVEsTUFBSyxJQUFJLENBQUMsQ0FBQyxDQUFDLEtBQUssQ0FBQyxJQUFJLENBQUMsQ0FBQyxDQUFDLElBQUksQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDLEtBQUssWUFBWTtnQkFDNUUsQ0FBQyxDQUFDLEtBQUssQ0FBQyxDQUFDLENBQUMsQ0FBQSxLQUFLLGFBQUwsS0FBSyx1QkFBTCxLQUFLLENBQUUsUUFBUSxNQUFLLElBQUksQ0FBQyxDQUFDLENBQUMsS0FBSyxDQUFDLFNBQVMsQ0FBQyxDQUFDLENBQUMsSUFBSSxDQUFDLElBQUksQ0FBQyxjQUFjLENBQ3RGLENBQUM7WUFDRixJQUFJLE1BQU0sSUFBSSxDQUFDLEdBQUcsSUFBSSxDQUFDLElBQUksQ0FBQyxJQUFJLEtBQUssU0FBUyxLQUFLLElBQUksQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDLEdBQUcsQ0FBQyxFQUFFLENBQUMsaUJBQWlCLEVBQUUsQ0FBQyxRQUFRLENBQUMsTUFBTSxDQUFDO2dCQUFFLE9BQU8sS0FBSyxDQUFDO1lBQzVILElBQUksS0FBSyxJQUFJLENBQUMsS0FBSyxDQUFDLFFBQVEsQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDLElBQUksQ0FBQztnQkFBRSxPQUFPLEtBQUssQ0FBQztZQUMzRCxJQUFJLE9BQU8sSUFBSSxDQUFDLE9BQU8sQ0FBQyxRQUFRLENBQUMsTUFBTSxDQUFDO2dCQUFFLE9BQU8sS0FBSyxDQUFDO1lBQ3ZELElBQUksS0FBSyxJQUFJLENBQUMsS0FBSyxDQUFDLFFBQVEsQ0FBQyxJQUFJLENBQUM7Z0JBQUUsT0FBTyxLQUFLLENBQUM7WUFDakQsSUFBSSxXQUFXLElBQUksQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDLE9BQU87Z0JBQUUsT0FBTyxLQUFLLENBQUM7WUFDcEQsT0FBTyxJQUFJLENBQUM7UUFDaEIsQ0FBQyxDQUFDLENBQUM7UUFDSCxNQUFNLFNBQVMsR0FBRyxVQUFVLENBQUM7WUFDekIsVUFBVSxFQUFFLFVBQVUsYUFBVixVQUFVLGNBQVYsVUFBVSxHQUFJLElBQUk7WUFDOUIsTUFBTTtZQUNOLEtBQUssRUFBRSxLQUFLLENBQUMsQ0FBQyxDQUFDLENBQUMsR0FBRyxLQUFLLENBQUMsQ0FBQyxJQUFJLEVBQUUsQ0FBQyxDQUFDLENBQUMsSUFBSTtZQUN2QyxPQUFPLEVBQUUsT0FBTyxDQUFDLENBQUMsQ0FBQyxDQUFDLEdBQUcsT0FBTyxDQUFDLENBQUMsSUFBSSxFQUFFLENBQUMsQ0FBQyxDQUFDLElBQUk7WUFDN0MsS0FBSyxFQUFFLEtBQUssQ0FBQyxDQUFDLENBQUMsQ0FBQyxHQUFHLEtBQUssQ0FBQyxDQUFDLElBQUksRUFBRSxDQUFDLENBQUMsQ0FBQyxJQUFJO1lBQ3ZDLFdBQVc7WUFDWCxrQkFBa0IsRUFBRSxLQUFLLENBQUMsUUFBUSxDQUFDLGtCQUFrQixLQUFLLEtBQUs7WUFDL0QsS0FBSyxFQUFFLFFBQVE7WUFDZixLQUFLO1lBQ0wsU0FBUyxFQUFFLENBQUMsR0FBRyxRQUFRLENBQUMsYUFBYSxDQUFDO2lCQUNqQyxJQUFJLENBQUMsQ0FBQyxJQUFJLEVBQUUsS0FBSyxFQUFFLEVBQUUsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLGFBQWEsQ0FBQyxLQUFLLENBQUMsRUFBRSxDQUFDLENBQUM7aUJBQ3RELEdBQUcsQ0FBQyxDQUFDLElBQUksRUFBRSxFQUFFOztnQkFBQyxPQUFBLENBQUM7b0JBQ1osRUFBRSxFQUFFLElBQUksQ0FBQyxFQUFFO29CQUNYLE1BQU0sRUFBRSxJQUFJLENBQUMsTUFBTTtvQkFDbkIsSUFBSSxFQUFFLElBQUksQ0FBQyxJQUFJO29CQUNmLFNBQVMsRUFBRSxJQUFJLENBQUMsU0FBUztvQkFDekIsUUFBUSxFQUFFLElBQUksQ0FBQyxRQUFRLEtBQUssSUFBSTtvQkFDaEMsSUFBSSxFQUFFLE1BQUEsSUFBSSxDQUFDLElBQUksbUNBQUksSUFBSTtvQkFDdkIsZ0JBQWdCLEVBQUUsTUFBQSxJQUFJLENBQUMsZ0JBQWdCLG1DQUFJLElBQUk7aUJBQ2xELENBQUMsQ0FBQTthQUFBLENBQUM7U0FDVixDQUFDLENBQUM7UUFDSCxNQUFNLE1BQU0sR0FBRyxZQUFZLENBQUMsS0FBSyxDQUFDLE1BQU0sRUFBRSxPQUFPLENBQUMsRUFBRSxFQUFFLE9BQU8sQ0FBQyxRQUFRLEVBQUUsU0FBUyxDQUFDLENBQUM7UUFDbkYsTUFBTSxJQUFJLEdBQUcsVUFBVSxDQUFDLEtBQUssQ0FBQyxNQUFNLEVBQUUsTUFBTSxHQUFHLEtBQUssQ0FBQyxDQUFDO1FBQ3RELE1BQU0sS0FBSyxHQUFHLElBQUksQ0FBQyxHQUFHLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRTs7WUFDNUIsTUFBTSxLQUFLLEdBQUcsU0FBUyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDO1lBQzFDLE1BQU0sZUFBZSxHQUFHLE1BQUEsZ0JBQWdCLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLG1DQUFJLElBQUEsMEJBQWtCLEVBQUMsSUFBSSxDQUFDLElBQUksQ0FBQyxDQUFDO1lBQzVGLE1BQU0sTUFBTSxHQUFHLE1BQUEsU0FBUyxDQUFDLE9BQU8sQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsbUNBQUksZUFBZSxDQUFDO1lBQ3RFLE1BQU0sZ0JBQWdCLEdBQUcsa0JBQWtCLENBQUMsSUFBSSxDQUFDLElBQUksRUFBRSxLQUFLLENBQUMsQ0FBQztZQUM5RCxNQUFNLGNBQWMsR0FBRyxDQUFBLEtBQUssYUFBTCxLQUFLLHVCQUFMLEtBQUssQ0FBRSxRQUFRLE1BQUssSUFBSSxDQUFDLENBQUMsQ0FBQyxLQUFLLENBQUMsSUFBSSxDQUFDLENBQUMsQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDLElBQUksQ0FBQztZQUM5RSxNQUFNLFNBQVMsR0FBRyxnQkFBZ0IsSUFBSSxNQUFNLEtBQUssVUFBVSxJQUFJLGNBQWMsS0FBSyxZQUFZO2dCQUMxRixDQUFDLENBQUMsS0FBSyxDQUFDLENBQUMsQ0FBQyxDQUFBLEtBQUssYUFBTCxLQUFLLHVCQUFMLEtBQUssQ0FBRSxRQUFRLE1BQUssSUFBSSxDQUFDLENBQUMsQ0FBQyxLQUFLLENBQUMsU0FBUyxDQUFDLENBQUMsQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDLGNBQWMsQ0FBQztZQUNwRixPQUFPO2dCQUNILE1BQU0sRUFBRSxJQUFJLENBQUMsSUFBSSxDQUFDLEVBQUU7Z0JBQ3BCLFlBQVksRUFBRSxJQUFJLENBQUMsWUFBWTtnQkFDL0IsS0FBSyxFQUFFLElBQUksQ0FBQyxLQUFLLEdBQUcsU0FBUztnQkFDN0IsSUFBSSxFQUFFLElBQUksQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDLEdBQUcsQ0FBQztnQkFDekIsU0FBUyxFQUFFLElBQUksQ0FBQyxJQUFJLENBQUMsSUFBSTtnQkFDekIsU0FBUyxFQUFFLE1BQUEsS0FBSyxhQUFMLEtBQUssdUJBQUwsS0FBSyxDQUFFLElBQUksbUNBQUksSUFBSSxDQUFDLElBQUksQ0FBQyxJQUFJO2dCQUN4QyxPQUFPLEVBQUUsT0FBTyxDQUFDLENBQUEsS0FBSyxhQUFMLEtBQUssdUJBQUwsS0FBSyxDQUFFLElBQUksS0FBSSxLQUFLLENBQUMsSUFBSSxLQUFLLElBQUksQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDO2dCQUM5RCxJQUFJLEVBQUUsSUFBSSxDQUFDLElBQUksQ0FBQyxJQUFJO2dCQUNwQixPQUFPLEVBQUUsSUFBSSxDQUFDLElBQUksQ0FBQyxPQUFPO2dCQUMxQixLQUFLLEVBQUUsSUFBSSxDQUFDLElBQUksQ0FBQyxLQUFLO2dCQUN0QixNQUFNLEVBQUUsSUFBSSxDQUFDLElBQUksQ0FBQyxNQUFNO2dCQUN4QixVQUFVLEVBQUUsSUFBSSxDQUFDLElBQUksQ0FBQyxRQUFRLENBQUMsTUFBTTtnQkFDckMsZUFBZTtnQkFDZixNQUFNO2dCQUNOLElBQUksRUFBRSxJQUFBLDRCQUFvQixFQUN0QixJQUFJLENBQUMsSUFBSSxFQUNULENBQUEsS0FBSyxhQUFMLEtBQUssdUJBQUwsS0FBSyxDQUFFLFFBQVEsTUFBSyxJQUFJLENBQUMsQ0FBQyxDQUFDLEtBQUssQ0FBQyxJQUFJLENBQUMsQ0FBQyxDQUFDLElBQUksQ0FBQyxJQUFJLENBQUMsSUFBSSxFQUN0RCxNQUFNLEVBQ04sU0FBUyxDQUNaO2dCQUNELFNBQVM7Z0JBQ1QsUUFBUSxFQUFFLENBQUEsS0FBSyxhQUFMLEtBQUssdUJBQUwsS0FBSyxDQUFFLFFBQVEsTUFBSyxJQUFJO2dCQUNsQyxVQUFVLEVBQUUsU0FBUyxDQUFDLFVBQVUsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUM7Z0JBQ2xELGNBQWMsRUFBRSxJQUFJLENBQUMsSUFBSSxDQUFDLGNBQWM7Z0JBQ3hDLFNBQVMsRUFBRSxJQUFJLENBQUMsSUFBSSxDQUFDLFNBQVM7Z0JBQzlCLE1BQU0sRUFBRSxDQUFBLEtBQUssYUFBTCxLQUFLLHVCQUFMLEtBQUssQ0FBRSxRQUFRLE1BQUssSUFBSSxDQUFDLENBQUMsQ0FBQyxlQUFlLENBQUMsQ0FBQyxDQUFDLElBQUksQ0FBQyxJQUFJLENBQUMsTUFBTTtnQkFDckUsSUFBSSxFQUFFLENBQUEsS0FBSyxhQUFMLEtBQUssdUJBQUwsS0FBSyxDQUFFLFFBQVEsTUFBSyxJQUFJLElBQUksT0FBTyxDQUFDLEtBQUssYUFBTCxLQUFLLHVCQUFMLEtBQUssQ0FBRSxJQUFJLENBQUMsQ0FBQyxDQUFDLENBQUMsU0FBUyxDQUFDLENBQUMsQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDLElBQUk7Z0JBQ25GLE9BQU8sRUFBRSxJQUFJLENBQUMsSUFBSSxDQUFDLE9BQU87Z0JBQzFCLEdBQUcsQ0FBQyxnQkFBZ0IsQ0FBQyxDQUFDLENBQUMsRUFBRSxnQkFBZ0IsRUFBRSxDQUFDLENBQUMsQ0FBQyxFQUFFLENBQUM7YUFDcEQsQ0FBQztRQUNOLENBQUMsQ0FBQyxDQUFDO1FBQ0gsTUFBTSxVQUFVLEdBQUcsTUFBTSxHQUFHLElBQUksQ0FBQyxNQUFNLENBQUM7UUFDeEMsT0FBTztZQUNILFVBQVUsRUFBRSxVQUFVLENBQUMsTUFBTTtZQUM3QixLQUFLLEVBQUUsS0FBSyxDQUFDLE1BQU07WUFDbkIsS0FBSztZQUNMLE9BQU8sRUFBRSxVQUFVLEdBQUcsVUFBVSxDQUFDLE1BQU07WUFDdkMsVUFBVSxFQUFFLFVBQVUsR0FBRyxVQUFVLENBQUMsTUFBTTtnQkFDdEMsQ0FBQyxDQUFDLFlBQVksQ0FBQyxPQUFPLENBQUMsRUFBRSxFQUFFLE9BQU8sQ0FBQyxRQUFRLEVBQUUsVUFBVSxFQUFFLFNBQVMsQ0FBQztnQkFDbkUsQ0FBQyxDQUFDLFNBQVM7U0FDbEIsQ0FBQztJQUNOLENBQUM7SUFFTyxLQUFLLENBQUMsVUFBVSxDQUFDLE1BQWU7UUFDcEMsSUFBSSxJQUFJLENBQUMsWUFBWSxJQUFJLElBQUksQ0FBQyxJQUFJLENBQUMsWUFBWSxFQUFFLEVBQUUsQ0FBQztZQUNoRCxNQUFNLElBQUkseUJBQWMsQ0FBQyxNQUFNLEVBQUUscUJBQXFCLEVBQUUsSUFBSSxDQUFDLENBQUM7UUFDbEUsQ0FBQztRQUNELE1BQU0sS0FBSyxHQUFHLE1BQU0sQ0FBQyxNQUFNLENBQUMsQ0FBQztRQUM3QixNQUFNLEVBQUUsUUFBUSxFQUFFLEdBQUcsTUFBTSxJQUFJLENBQUMsZUFBZSxDQUFDLEtBQUssQ0FBQyxDQUFDO1FBQ3ZELE1BQU0sTUFBTSxHQUFHLGNBQWMsQ0FBQyxLQUFLLENBQUMsTUFBTSxFQUFFLFFBQVEsRUFBRSxHQUFHLENBQUMsQ0FBQztRQUMzRCxJQUFJLENBQUMsU0FBUyxDQUFDLFFBQVEsQ0FBQyxJQUFJLENBQUMsQ0FBQyxJQUFJLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxDQUFDLElBQUksQ0FBQyxJQUFJLENBQUMsRUFBRSxLQUFLLE1BQU0sQ0FBQyxFQUFFLENBQUM7WUFDcEUsTUFBTSxJQUFJLHlCQUFjLENBQUMsZ0JBQWdCLEVBQUUsTUFBTSxNQUFNLE9BQU8sQ0FBQyxDQUFDO1FBQ3BFLENBQUM7UUFDRCxPQUFPLElBQUksQ0FBQyxJQUFJLENBQUMsVUFBVSxDQUFDLE1BQU0sQ0FBQyxDQUFDO0lBQ3hDLENBQUM7SUFFTyxhQUFhLENBQ2pCLFFBQTJCLEVBQzNCLEtBQXFCLEVBQ3JCLEtBQWM7UUFFZCxNQUFNLEtBQUssR0FBRyxNQUFNLENBQUMsS0FBSyxDQUFDLENBQUM7UUFDNUIsTUFBTSxXQUFXLEdBQUcsSUFBSSxHQUFHLENBQUM7WUFDeEIsYUFBYTtZQUNiLGNBQWM7WUFDZCxPQUFPO1lBQ1AsZ0JBQWdCO1lBQ2hCLGVBQWU7WUFDZixVQUFVO1lBQ1Ysb0JBQW9CO1lBQ3BCLFNBQVM7U0FDWixDQUFDLENBQUM7UUFDSCxNQUFNLElBQUksR0FBRyxNQUFNLENBQUMsSUFBSSxDQUFDLEtBQUssQ0FBQyxDQUFDO1FBQ2hDLElBQUksQ0FBQyxJQUFJLENBQUMsTUFBTSxJQUFJLElBQUksQ0FBQyxJQUFJLENBQUMsQ0FBQyxHQUFHLEVBQUUsRUFBRSxDQUFDLENBQUMsV0FBVyxDQUFDLEdBQUcsQ0FBQyxHQUFHLENBQUMsQ0FBQyxFQUFFLENBQUM7WUFDNUQsTUFBTSxJQUFJLHlCQUFjLENBQUMsa0JBQWtCLEVBQUUsNEJBQTRCLENBQUMsQ0FBQztRQUMvRSxDQUFDO1FBQ0QsTUFBTSxVQUFVLEdBQTRCLEVBQUUsU0FBUyxFQUFFLFFBQVEsQ0FBQyxTQUFTLEVBQUUsQ0FBQztRQUM5RSxNQUFNLFFBQVEsR0FBbUI7WUFDN0IsR0FBRyxLQUFLLENBQUMsUUFBUTtZQUNqQixTQUFTLEVBQUUsUUFBUSxDQUFDLFNBQVM7U0FDaEMsQ0FBQztRQUNGLElBQUksS0FBSyxDQUFDLFdBQVcsS0FBSyxTQUFTLEVBQUUsQ0FBQztZQUNsQyxRQUFRLENBQUMsV0FBVyxHQUFHLHVCQUF1QixDQUFDLEtBQUssQ0FBQyxXQUFXLEVBQUUsYUFBYSxDQUFDLENBQUM7WUFDakYsVUFBVSxDQUFDLFdBQVcsR0FBRyxRQUFRLENBQUMsV0FBVyxDQUFDO1FBQ2xELENBQUM7UUFDRCxJQUFJLEtBQUssQ0FBQyxZQUFZLEtBQUssU0FBUyxFQUFFLENBQUM7WUFDbkMsUUFBUSxDQUFDLFlBQVksR0FBRyx1QkFBdUIsQ0FBQyxLQUFLLENBQUMsWUFBWSxFQUFFLGNBQWMsQ0FBQyxDQUFDO1lBQ3BGLFVBQVUsQ0FBQyxZQUFZLEdBQUcsUUFBUSxDQUFDLFlBQVksQ0FBQztRQUNwRCxDQUFDO1FBQ0QsSUFBSSxLQUFLLENBQUMsS0FBSyxLQUFLLFNBQVMsRUFBRSxDQUFDO1lBQzVCLElBQUksT0FBTyxLQUFLLENBQUMsS0FBSyxLQUFLLFFBQVEsSUFBSSxDQUFDLE1BQU0sQ0FBQyxRQUFRLENBQUMsS0FBSyxDQUFDLEtBQUssQ0FBQyxJQUFJLEtBQUssQ0FBQyxLQUFLLEdBQUcsSUFBSSxJQUFJLEtBQUssQ0FBQyxLQUFLLEdBQUcsQ0FBQyxFQUFFLENBQUM7Z0JBQzVHLE1BQU0sSUFBSSx5QkFBYyxDQUFDLGtCQUFrQixFQUFFLHlCQUF5QixDQUFDLENBQUM7WUFDNUUsQ0FBQztZQUNELFFBQVEsQ0FBQyxLQUFLLEdBQUcsS0FBSyxDQUFDLEtBQUssQ0FBQztZQUM3QixVQUFVLENBQUMsS0FBSyxHQUFHLEtBQUssQ0FBQyxLQUFLLENBQUM7UUFDbkMsQ0FBQztRQUNELEtBQUssTUFBTSxHQUFHLElBQUksQ0FBQyxnQkFBZ0IsRUFBRSxlQUFlLEVBQUUsVUFBVSxFQUFFLG9CQUFvQixDQUFVLEVBQUUsQ0FBQztZQUMvRixJQUFJLEtBQUssQ0FBQyxHQUFHLENBQUMsS0FBSyxTQUFTLEVBQUUsQ0FBQztnQkFDM0IsSUFBSSxPQUFPLEtBQUssQ0FBQyxHQUFHLENBQUMsS0FBSyxTQUFTO29CQUFFLE1BQU0sSUFBSSx5QkFBYyxDQUFDLGtCQUFrQixFQUFFLEdBQUcsR0FBRyxVQUFVLENBQUMsQ0FBQztnQkFDcEcsUUFBUSxDQUFDLEdBQUcsQ0FBQyxHQUFHLEtBQUssQ0FBQyxHQUFHLENBQUMsQ0FBQztnQkFDM0IsVUFBVSxDQUFDLEdBQUcsQ0FBQyxHQUFHLEtBQUssQ0FBQyxHQUFHLENBQUMsQ0FBQztZQUNqQyxDQUFDO1FBQ0wsQ0FBQztRQUNELElBQUksS0FBSyxDQUFDLE9BQU8sS0FBSyxTQUFTLEVBQUUsQ0FBQztZQUM5QixJQUFJLENBQUMsS0FBSyxDQUFDLE9BQU8sSUFBSSxPQUFPLEtBQUssQ0FBQyxPQUFPLEtBQUssUUFBUSxJQUFJLEtBQUssQ0FBQyxPQUFPLENBQUMsS0FBSyxDQUFDLE9BQU8sQ0FBQyxFQUFFLENBQUM7Z0JBQ3RGLE1BQU0sSUFBSSx5QkFBYyxDQUFDLGtCQUFrQixFQUFFLGdCQUFnQixDQUFDLENBQUM7WUFDbkUsQ0FBQztZQUNELE1BQU0sT0FBTyxHQUEyQixFQUFFLENBQUM7WUFDM0MsS0FBSyxNQUFNLENBQUMsSUFBSSxFQUFFLEdBQUcsQ0FBQyxJQUFJLE1BQU0sQ0FBQyxPQUFPLENBQUMsS0FBSyxDQUFDLE9BQWtDLENBQUMsRUFBRSxDQUFDO2dCQUNqRixJQUFJLENBQUMsSUFBSSxDQUFDLElBQUksRUFBRSxJQUFJLE9BQU8sR0FBRyxLQUFLLFFBQVEsSUFBSSxDQUFDLEdBQUcsSUFBSSxDQUFDLEdBQUcsQ0FBQyxVQUFVLENBQUMsY0FBYyxDQUFDLENBQUMsRUFBRSxDQUFDO29CQUN0RixNQUFNLElBQUkseUJBQWMsQ0FBQyxrQkFBa0IsRUFBRSxrQ0FBa0MsQ0FBQyxDQUFDO2dCQUNyRixDQUFDO2dCQUNELE9BQU8sQ0FBQyxJQUFJLENBQUMsSUFBSSxFQUFFLENBQUMsR0FBRyxHQUFHLENBQUMsSUFBSSxFQUFFLENBQUM7WUFDdEMsQ0FBQztZQUNELFFBQVEsQ0FBQyxPQUFPLEdBQUcsT0FBTyxDQUFDO1lBQzNCLFVBQVUsQ0FBQyxPQUFPLEdBQUcsT0FBTyxDQUFDO1FBQ2pDLENBQUM7UUFDRCxPQUFPLEVBQUUsS0FBSyxFQUFFLFVBQVUsRUFBRSxRQUFRLEVBQUUsQ0FBQztJQUMzQyxDQUFDO0lBRU8sYUFBYSxDQUFDLE1BQWUsRUFBRSxpQkFBaUIsR0FBRyxJQUFJO1FBQzNELE1BQU0sS0FBSyxHQUFHLE1BQU0sQ0FBQyxNQUFNLENBQUMsQ0FBQztRQUM3QixNQUFNLFNBQVMsR0FBRyxLQUFLLElBQUksRUFBRTtZQUN6QixNQUFNLEVBQUUsT0FBTyxFQUFFLFFBQVEsRUFBRSxLQUFLLEVBQUUsR0FBRyxNQUFNLElBQUksQ0FBQyxlQUFlLENBQUMsS0FBSyxDQUFDLENBQUM7WUFDdkUsTUFBTSxLQUFLLEdBQUcsSUFBSSxDQUFDLGFBQWEsQ0FBQyxRQUFRLEVBQUUsS0FBSyxFQUFFLEtBQUssQ0FBQyxRQUFRLENBQUMsQ0FBQztZQUNsRSxNQUFNLEtBQUssR0FBRyxJQUFJLENBQUMsSUFBSSxDQUFDLGFBQWE7Z0JBQ2pDLENBQUMsQ0FBQyxNQUFNLElBQUksQ0FBQyxJQUFJLENBQUMsYUFBYSxDQUFDLEtBQUssQ0FBQyxLQUFLLENBQUM7Z0JBQzVDLENBQUMsQ0FBQyxNQUFNLElBQUksQ0FBQyxJQUFJLENBQUMsWUFBWSxDQUFDLEtBQUssQ0FBQyxRQUFRLENBQUMsQ0FBQztZQUNuRCxJQUFJLGlCQUFpQjtnQkFBRSxPQUFPLENBQUMsUUFBUSxJQUFJLENBQUMsQ0FBQztZQUM3QyxPQUFPLEtBQUssQ0FBQztRQUNqQixDQUFDLENBQUM7UUFDRixNQUFNLE1BQU0sR0FBRyxJQUFJLENBQUMsa0JBQWtCLENBQUMsSUFBSSxDQUFDLFNBQVMsQ0FBQyxDQUFDO1FBQ3ZELElBQUksQ0FBQyxrQkFBa0IsR0FBRyxNQUFNLENBQUMsSUFBSSxDQUFDLEdBQUcsRUFBRSxDQUFDLFNBQVMsRUFBRSxHQUFHLEVBQUUsQ0FBQyxTQUFTLENBQUMsQ0FBQztRQUN4RSxPQUFPLE1BQU0sQ0FBQztJQUNsQixDQUFDO0lBRU8sS0FBSyxDQUFDLGNBQWMsQ0FBQyxNQUFlO1FBQ3hDLElBQUksSUFBSSxDQUFDLFlBQVksSUFBSSxJQUFJLENBQUMsSUFBSSxDQUFDLFlBQVksRUFBRSxFQUFFLENBQUM7WUFDaEQsTUFBTSxJQUFJLHlCQUFjLENBQUMsTUFBTSxFQUFFLGVBQWUsRUFBRSxJQUFJLENBQUMsQ0FBQztRQUM1RCxDQUFDO1FBQ0QsT0FBTyxjQUFjLENBQUMsTUFBTSxJQUFJLENBQUMsYUFBYSxDQUFDLE1BQU0sQ0FBQyxDQUFDLENBQUM7SUFDNUQsQ0FBQztJQUVPLEtBQUssQ0FBQyxXQUFXLENBQUMsTUFBZTs7UUFDckMsSUFBSSxJQUFJLENBQUMsWUFBWSxJQUFJLElBQUksQ0FBQyxJQUFJLENBQUMsWUFBWSxFQUFFLEVBQUUsQ0FBQztZQUNoRCxNQUFNLElBQUkseUJBQWMsQ0FBQyxNQUFNLEVBQUUsaUJBQWlCLEVBQUUsSUFBSSxDQUFDLENBQUM7UUFDOUQsQ0FBQztRQUNELE1BQU0sS0FBSyxHQUFHLE1BQU0sQ0FBQyxNQUFNLENBQUMsQ0FBQztRQUM3QixNQUFNLEVBQUUsT0FBTyxFQUFFLFFBQVEsRUFBRSxHQUFHLE1BQU0sSUFBSSxDQUFDLGVBQWUsQ0FBQyxLQUFLLENBQUMsQ0FBQztRQUNoRSxJQUFJLENBQUMsS0FBSyxDQUFDLE9BQU8sQ0FBQyxLQUFLLENBQUMsT0FBTyxDQUFDLElBQUksQ0FBQyxLQUFLLENBQUMsT0FBTyxDQUFDLE1BQU0sSUFBSSxLQUFLLENBQUMsT0FBTyxDQUFDLE1BQU0sR0FBRyxHQUFHLEVBQUUsQ0FBQztZQUN2RixNQUFNLElBQUkseUJBQWMsQ0FBQyxpQkFBaUIsRUFBRSwwQkFBMEIsQ0FBQyxDQUFDO1FBQzVFLENBQUM7UUFDRCxNQUFNLGVBQWUsR0FBRyxLQUFLLENBQUMsZUFBZSxLQUFLLElBQUksQ0FBQztRQUN2RCxNQUFNLEdBQUcsR0FBRyxTQUFTLENBQUMsUUFBUSxDQUFDLElBQUksQ0FBQyxDQUFDO1FBQ3JDLE1BQU0sSUFBSSxHQUFHLElBQUksR0FBRyxDQUFDLEdBQUcsQ0FBQyxHQUFHLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxDQUFDLENBQUMsSUFBSSxDQUFDLElBQUksQ0FBQyxFQUFFLEVBQUUsSUFBSSxDQUFDLElBQUksQ0FBQyxDQUFDLENBQUMsQ0FBQztRQUNuRSxNQUFNLEtBQUssR0FBRyxXQUFXLENBQUMsUUFBUSxDQUFDLENBQUM7UUFDcEMsTUFBTSxJQUFJLEdBQUcsSUFBSSxHQUFHLEVBQVUsQ0FBQztRQUMvQixNQUFNLE1BQU0sR0FBcUIsRUFBRSxDQUFDO1FBQ3BDLE1BQU0sT0FBTyxHQUF1QixFQUFFLENBQUM7UUFDdkMsTUFBTSxPQUFPLEdBQW1DLEVBQUUsQ0FBQztRQUNuRCxLQUFLLE1BQU0sR0FBRyxJQUFJLEtBQUssQ0FBQyxPQUFPLEVBQUUsQ0FBQztZQUM5QixNQUFNLElBQUksR0FBRyxNQUFNLENBQUMsR0FBRyxDQUFDLENBQUM7WUFDekIsTUFBTSxNQUFNLEdBQUcsY0FBYyxDQUFDLElBQUksQ0FBQyxNQUFNLEVBQUUsUUFBUSxFQUFFLEdBQUcsQ0FBQyxDQUFDO1lBQzFELElBQUksSUFBSSxDQUFDLEdBQUcsQ0FBQyxNQUFNLENBQUM7Z0JBQUUsTUFBTSxJQUFJLHlCQUFjLENBQUMsaUJBQWlCLEVBQUUsTUFBTSxNQUFNLFFBQVEsQ0FBQyxDQUFDO1lBQ3hGLElBQUksQ0FBQyxHQUFHLENBQUMsTUFBTSxDQUFDLENBQUM7WUFDakIsTUFBTSxJQUFJLEdBQUcsSUFBSSxDQUFDLEdBQUcsQ0FBQyxNQUFNLENBQUMsQ0FBQztZQUM5QixJQUFJLENBQUMsSUFBSTtnQkFBRSxNQUFNLElBQUkseUJBQWMsQ0FBQyxnQkFBZ0IsRUFBRSxNQUFNLE1BQU0sT0FBTyxDQUFDLENBQUM7WUFDM0UsSUFBSSxPQUFPLENBQUMsT0FBTyxDQUFDLEdBQUcsQ0FBQyxNQUFNLENBQUMsSUFBSSxDQUFDLGVBQWUsRUFBRSxDQUFDO2dCQUNsRCxNQUFNLElBQUkseUJBQWMsQ0FDcEIsbUNBQW1DLEVBQ25DLE1BQU0sTUFBTSxpRUFBaUUsQ0FDaEYsQ0FBQztZQUNOLENBQUM7WUFDRCxNQUFNLE9BQU8sR0FBRyxFQUFFLEdBQUcsQ0FBQyxNQUFBLEtBQUssQ0FBQyxHQUFHLENBQUMsTUFBTSxDQUFDLG1DQUFJLGVBQWUsQ0FBQyxJQUFJLENBQUMsQ0FBQyxFQUFFLENBQUM7WUFDcEUsSUFBSSxTQUFTLEdBQUcsSUFBSSxDQUFDLElBQUksQ0FBQztZQUMxQixJQUFJLElBQUksQ0FBQyxJQUFJLEtBQUssSUFBSSxFQUFFLENBQUM7Z0JBQ3JCLE9BQU8sT0FBTyxDQUFDLElBQUksQ0FBQztnQkFDcEIsT0FBTyxDQUFDLElBQUksQ0FBQyxFQUFFLEVBQUUsRUFBRSxNQUFNLEVBQUUsSUFBSSxFQUFFLElBQUksRUFBRSxRQUFRLEVBQUUsT0FBTyxFQUFFLENBQUMsQ0FBQztZQUNoRSxDQUFDO2lCQUFNLENBQUM7Z0JBQ0osTUFBTSxJQUFJLEdBQUcsSUFBQSw0QkFBZ0IsRUFBQyxJQUFJLENBQUMsSUFBSSxDQUFDLENBQUM7Z0JBQ3pDLElBQUksQ0FBQyxJQUFJO29CQUFFLE1BQU0sSUFBSSx5QkFBYyxDQUFDLG1CQUFtQixFQUFFLE1BQU0sTUFBTSxZQUFZLENBQUMsQ0FBQztnQkFDbkYsT0FBTyxDQUFDLElBQUksR0FBRyxJQUFJLENBQUM7Z0JBQ3BCLFNBQVMsR0FBRyxJQUFJLENBQUM7Z0JBQ2pCLE9BQU8sQ0FBQyxJQUFJLENBQUMsRUFBRSxFQUFFLEVBQUUsTUFBTSxFQUFFLElBQUksRUFBRSxRQUFRLEVBQUUsT0FBTyxFQUFFLENBQUMsQ0FBQztZQUMxRCxDQUFDO1lBQ0QsTUFBTSxDQUFDLElBQUksQ0FBQyxPQUFPLENBQUMsQ0FBQztZQUNyQixPQUFPLENBQUMsSUFBSSxDQUFDO2dCQUNULE1BQU07Z0JBQ04sU0FBUyxFQUFFLElBQUksQ0FBQyxJQUFJO2dCQUNwQixTQUFTO2dCQUNULEtBQUssRUFBRSxJQUFJLENBQUMsSUFBSSxLQUFLLElBQUk7Z0JBQ3pCLE9BQU8sRUFBRSxPQUFPLENBQUMsT0FBTyxDQUFDLEdBQUcsQ0FBQyxNQUFNLENBQUM7b0JBQ2hDLENBQUMsQ0FBQyxnQ0FBZ0M7b0JBQ2xDLENBQUMsQ0FBQyxrQ0FBa0M7YUFDM0MsQ0FBQyxDQUFDO1FBQ1AsQ0FBQztRQUNELElBQUksSUFBSSxDQUFDLElBQUksQ0FBQyxjQUFjLEVBQUUsQ0FBQztZQUMzQixNQUFNLElBQUksQ0FBQyxJQUFJLENBQUMsY0FBYyxDQUFDLFFBQVEsQ0FBQyxPQUFPLEVBQUUsT0FBTyxDQUFDLENBQUM7UUFDOUQsQ0FBQzthQUFNLENBQUM7WUFDSixNQUFNLElBQUksQ0FBQyxJQUFJLENBQUMsaUJBQWlCLENBQUMsUUFBUSxDQUFDLE9BQU8sRUFBRSxNQUFNLEVBQUUsQ0FBQyxHQUFHLElBQUksQ0FBQyxDQUFDLENBQUM7UUFDM0UsQ0FBQztRQUNELE9BQU8sQ0FBQyxRQUFRLElBQUksQ0FBQyxDQUFDO1FBQ3RCLE9BQU8sRUFBRSxPQUFPLEVBQUUsQ0FBQztJQUN2QixDQUFDO0lBRU8sS0FBSyxDQUFDLFdBQVcsQ0FBQyxNQUFlOztRQUNyQyxJQUFJLElBQUksQ0FBQyxZQUFZLElBQUksSUFBSSxDQUFDLElBQUksQ0FBQyxZQUFZLEVBQUUsRUFBRSxDQUFDO1lBQ2hELE1BQU0sSUFBSSx5QkFBYyxDQUFDLE1BQU0sRUFBRSxpQkFBaUIsRUFBRSxJQUFJLENBQUMsQ0FBQztRQUM5RCxDQUFDO1FBQ0QsTUFBTSxLQUFLLEdBQUcsTUFBTSxDQUFDLE1BQU0sQ0FBQyxDQUFDO1FBQzdCLE1BQU0sRUFBRSxPQUFPLEVBQUUsUUFBUSxFQUFFLEdBQUcsTUFBTSxJQUFJLENBQUMsZUFBZSxDQUFDLEtBQUssQ0FBQyxDQUFDO1FBQ2hFLElBQUksQ0FBQyxLQUFLLENBQUMsT0FBTyxDQUFDLEtBQUssQ0FBQyxPQUFPLENBQUMsSUFBSSxDQUFDLEtBQUssQ0FBQyxPQUFPLENBQUMsTUFBTSxJQUFJLEtBQUssQ0FBQyxPQUFPLENBQUMsTUFBTSxHQUFHLEdBQUcsRUFBRSxDQUFDO1lBQ3ZGLE1BQU0sSUFBSSx5QkFBYyxDQUFDLGlCQUFpQixFQUFFLDJCQUEyQixDQUFDLENBQUM7UUFDN0UsQ0FBQztRQUNELE1BQU0sZUFBZSxHQUFHLEtBQUssQ0FBQyxlQUFlLEtBQUssSUFBSSxDQUFDO1FBQ3ZELE1BQU0sR0FBRyxHQUFHLFNBQVMsQ0FBQyxRQUFRLENBQUMsSUFBSSxDQUFDLENBQUM7UUFDckMsTUFBTSxJQUFJLEdBQUcsSUFBSSxHQUFHLENBQUMsR0FBRyxDQUFDLEdBQUcsQ0FBQyxDQUFDLElBQUksRUFBRSxFQUFFLENBQUMsQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDLEVBQUUsRUFBRSxJQUFJLENBQUMsSUFBSSxDQUFDLENBQUMsQ0FBQyxDQUFDO1FBQ25FLE1BQU0sS0FBSyxHQUFHLFdBQVcsQ0FBQyxRQUFRLENBQUMsQ0FBQztRQUNwQyxNQUFNLElBQUksR0FBRyxJQUFJLEdBQUcsRUFBVSxDQUFDO1FBQy9CLE1BQU0sTUFBTSxHQUFxQixFQUFFLENBQUM7UUFDcEMsS0FBSyxNQUFNLEdBQUcsSUFBSSxLQUFLLENBQUMsT0FBTyxFQUFFLENBQUM7WUFDOUIsTUFBTSxJQUFJLEdBQUcsTUFBTSxDQUFDLEdBQUcsQ0FBQyxDQUFDO1lBQ3pCLE1BQU0sTUFBTSxHQUFHLGNBQWMsQ0FBQyxJQUFJLENBQUMsTUFBTSxFQUFFLFFBQVEsRUFBRSxHQUFHLENBQUMsQ0FBQztZQUMxRCxJQUFJLElBQUksQ0FBQyxHQUFHLENBQUMsTUFBTSxDQUFDO2dCQUFFLE1BQU0sSUFBSSx5QkFBYyxDQUFDLGlCQUFpQixFQUFFLE1BQU0sTUFBTSxRQUFRLENBQUMsQ0FBQztZQUN4RixJQUFJLENBQUMsR0FBRyxDQUFDLE1BQU0sQ0FBQyxDQUFDO1lBQ2pCLE1BQU0sSUFBSSxHQUFHLElBQUksQ0FBQyxHQUFHLENBQUMsTUFBTSxDQUFDLENBQUM7WUFDOUIsSUFBSSxDQUFDLElBQUk7Z0JBQUUsTUFBTSxJQUFJLHlCQUFjLENBQUMsZ0JBQWdCLEVBQUUsTUFBTSxNQUFNLE9BQU8sQ0FBQyxDQUFDO1lBQzNFLE1BQU0sT0FBTyxHQUFHLEVBQUUsR0FBRyxDQUFDLE1BQUEsS0FBSyxDQUFDLEdBQUcsQ0FBQyxNQUFNLENBQUMsbUNBQUksZUFBZSxDQUFDLElBQUksQ0FBQyxDQUFDLEVBQUUsQ0FBQztZQUNwRSxJQUFJLGVBQWUsR0FBRyxLQUFLLENBQUM7WUFDNUIsSUFBSSxJQUFJLENBQUMsTUFBTSxLQUFLLFNBQVMsRUFBRSxDQUFDO2dCQUM1QixJQUFJLENBQUMsY0FBYyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsTUFBc0IsQ0FBQztvQkFBRSxNQUFNLElBQUkseUJBQWMsQ0FBQyxpQkFBaUIsRUFBRSxNQUFNLE1BQU0sZUFBZSxDQUFDLENBQUM7Z0JBQy9ILE9BQU8sQ0FBQyxNQUFNLEdBQUcsSUFBSSxDQUFDLE1BQXNCLENBQUM7Z0JBQzdDLGVBQWUsR0FBRyxJQUFJLENBQUM7WUFDM0IsQ0FBQztZQUNELElBQUksSUFBSSxDQUFDLElBQUksS0FBSyxTQUFTLEVBQUUsQ0FBQztnQkFDMUIsSUFBSSxDQUFDLFVBQVUsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLElBQWdCLENBQUM7b0JBQUUsTUFBTSxJQUFJLHlCQUFjLENBQUMsaUJBQWlCLEVBQUUsTUFBTSxNQUFNLGFBQWEsQ0FBQyxDQUFDO2dCQUNuSCxPQUFPLENBQUMsSUFBSSxHQUFHLElBQUksQ0FBQyxJQUFnQixDQUFDO2dCQUNyQyxlQUFlLEdBQUcsSUFBSSxDQUFDO1lBQzNCLENBQUM7WUFDRCxJQUFJLElBQUksQ0FBQyxTQUFTLEtBQUssU0FBUyxFQUFFLENBQUM7Z0JBQy9CLElBQUksT0FBTyxJQUFJLENBQUMsU0FBUyxLQUFLLFNBQVM7b0JBQUUsTUFBTSxJQUFJLHlCQUFjLENBQUMsaUJBQWlCLEVBQUUsTUFBTSxNQUFNLHNCQUFzQixDQUFDLENBQUM7Z0JBQ3pILE9BQU8sQ0FBQyxTQUFTLEdBQUcsSUFBSSxDQUFDLFNBQVMsQ0FBQztnQkFDbkMsZUFBZSxHQUFHLElBQUksQ0FBQztZQUMzQixDQUFDO1lBQ0QsSUFBSSxJQUFJLENBQUMsZ0JBQWdCLEtBQUssU0FBUyxFQUFFLENBQUM7Z0JBQ3RDLE1BQU0sU0FBUyxHQUFHLElBQUEsb0NBQXNCLEVBQUMsSUFBSSxDQUFDLGdCQUFnQixDQUFDLENBQUM7Z0JBQ2hFLElBQUksQ0FBQyxTQUFTLEVBQUUsQ0FBQztvQkFDYixNQUFNLElBQUkseUJBQWMsQ0FBQyxpQkFBaUIsRUFBRSxNQUFNLE1BQU0sMkNBQTJDLENBQUMsQ0FBQztnQkFDekcsQ0FBQztnQkFDRCxPQUFPLENBQUMsZ0JBQWdCLEdBQUcsU0FBUyxDQUFDLEdBQUcsQ0FBQztnQkFDekMsSUFBSSxJQUFJLENBQUMsTUFBTSxLQUFLLFNBQVM7b0JBQUUsT0FBTyxDQUFDLE1BQU0sR0FBRyxVQUFVLENBQUM7Z0JBQzNELElBQUksSUFBSSxDQUFDLElBQUksS0FBSyxTQUFTO29CQUFFLE9BQU8sQ0FBQyxJQUFJLEdBQUcsWUFBWSxDQUFDO2dCQUN6RCxlQUFlLEdBQUcsSUFBSSxDQUFDO1lBQzNCLENBQUM7aUJBQU0sSUFBSSxJQUFJLENBQUMsTUFBTSxLQUFLLFVBQVUsSUFBSSxJQUFJLENBQUMsSUFBSSxLQUFLLFNBQVM7bUJBQ3pELElBQUEsb0NBQXNCLEVBQUMsT0FBTyxDQUFDLGdCQUFnQixDQUFDLEVBQUUsQ0FBQztnQkFDdEQsT0FBTyxDQUFDLElBQUksR0FBRyxZQUFZLENBQUM7WUFDaEMsQ0FBQztZQUNELElBQUksT0FBTyxDQUFDLE1BQU0sS0FBSyxVQUFVLElBQUksSUFBSSxDQUFDLElBQUksS0FBSyxTQUFTLElBQUksSUFBSSxDQUFDLElBQUksS0FBSyxZQUFZLEVBQUUsQ0FBQztnQkFDekYsT0FBTyxPQUFPLENBQUMsZ0JBQWdCLENBQUM7WUFDcEMsQ0FBQztZQUNELElBQUksT0FBTyxDQUFDLElBQUksS0FBSyxZQUFZLEVBQUUsQ0FBQztnQkFDaEMsTUFBTSxTQUFTLEdBQUcsSUFBQSxvQ0FBc0IsRUFBQyxPQUFPLENBQUMsZ0JBQWdCLENBQUMsQ0FBQztnQkFDbkUsSUFBSSxDQUFDLFNBQVMsRUFBRSxDQUFDO29CQUNiLE1BQU0sSUFBSSx5QkFBYyxDQUFDLGlCQUFpQixFQUFFLE1BQU0sTUFBTSw0Q0FBNEMsQ0FBQyxDQUFDO2dCQUMxRyxDQUFDO2dCQUNELElBQUksT0FBTyxDQUFDLE1BQU0sS0FBSyxVQUFVLElBQUksSUFBSSxDQUFDLFNBQVMsS0FBSyxJQUFJLEVBQUUsQ0FBQztvQkFDM0QsTUFBTSxJQUFJLHlCQUFjLENBQUMsaUJBQWlCLEVBQUUsTUFBTSxNQUFNLGlDQUFpQyxDQUFDLENBQUM7Z0JBQy9GLENBQUM7Z0JBQ0QsSUFBSSxPQUFPLENBQUMsTUFBTSxLQUFLLFVBQVU7b0JBQUUsT0FBTyxDQUFDLFNBQVMsR0FBRyxLQUFLLENBQUM7WUFDakUsQ0FBQztZQUNELElBQUksSUFBSSxDQUFDLElBQUksS0FBSyxTQUFTLEVBQUUsQ0FBQztnQkFDMUIsSUFBSSxPQUFPLENBQUMsT0FBTyxDQUFDLEdBQUcsQ0FBQyxNQUFNLENBQUMsSUFBSSxDQUFDLGVBQWUsRUFBRSxDQUFDO29CQUNsRCxNQUFNLElBQUkseUJBQWMsQ0FBQyxtQ0FBbUMsRUFBRSxNQUFNLE1BQU0sbUJBQW1CLENBQUMsQ0FBQztnQkFDbkcsQ0FBQztnQkFDRCxJQUFJLElBQUksQ0FBQyxJQUFJLEtBQUssSUFBSTtvQkFBRSxPQUFPLE9BQU8sQ0FBQyxJQUFJLENBQUM7cUJBQ3ZDLENBQUM7b0JBQ0YsTUFBTSxJQUFJLEdBQUcsSUFBQSw0QkFBZ0IsRUFBQyxJQUFJLENBQUMsSUFBSSxDQUFDLENBQUM7b0JBQ3pDLElBQUksQ0FBQyxJQUFJO3dCQUFFLE1BQU0sSUFBSSx5QkFBYyxDQUFDLG1CQUFtQixFQUFFLE1BQU0sTUFBTSxZQUFZLENBQUMsQ0FBQztvQkFDbkYsT0FBTyxDQUFDLElBQUksR0FBRyxJQUFJLENBQUM7Z0JBQ3hCLENBQUM7WUFDTCxDQUFDO1lBQ0QsSUFBSSxDQUFDLGVBQWUsSUFBSSxJQUFJLENBQUMsSUFBSSxLQUFLLFNBQVMsRUFBRSxDQUFDO2dCQUM5QyxNQUFNLElBQUkseUJBQWMsQ0FBQyxpQkFBaUIsRUFBRSxNQUFNLE1BQU0sWUFBWSxDQUFDLENBQUM7WUFDMUUsQ0FBQztZQUNELElBQUksZUFBZTtnQkFBRSxPQUFPLENBQUMsUUFBUSxHQUFHLElBQUksQ0FBQztZQUM3QyxNQUFNLENBQUMsSUFBSSxDQUFDLE9BQU8sQ0FBQyxDQUFDO1FBQ3pCLENBQUM7UUFDRCxNQUFNLFNBQVMsR0FBRyxNQUFNLElBQUksQ0FBQyxJQUFJLENBQUMsaUJBQWlCLENBQUMsUUFBUSxDQUFDLE9BQU8sRUFBRSxNQUFNLEVBQUUsQ0FBQyxHQUFHLElBQUksQ0FBQyxDQUFDLENBQUM7UUFDekYsT0FBTyxDQUFDLFFBQVEsSUFBSSxDQUFDLENBQUM7UUFDdEIsT0FBTyxFQUFFLE9BQU8sRUFBRSxTQUFTLEVBQUUsQ0FBQztJQUNsQyxDQUFDO0lBRU8sS0FBSyxDQUFDLGNBQWMsQ0FBQyxNQUFlLEVBQUUsTUFBb0I7O1FBQzlELE1BQU0sS0FBSyxHQUFHLE1BQU0sQ0FBQyxNQUFNLENBQUMsQ0FBQztRQUM3QixNQUFNLEVBQUUsT0FBTyxFQUFFLFFBQVEsRUFBRSxLQUFLLEVBQUUsR0FBRyxNQUFNLElBQUksQ0FBQyxlQUFlLENBQUMsS0FBSyxDQUFDLENBQUM7UUFDdkUsTUFBTSxXQUFXLEdBQUcsY0FBYyxDQUFDLEtBQUssQ0FBQyxXQUFXLEVBQUUsYUFBYSxFQUFFLEdBQUcsQ0FBQyxDQUFDO1FBQzFFLElBQUksV0FBVyxDQUFDLE1BQU0sR0FBRyxDQUFDLElBQUksQ0FBQyxvQkFBb0IsQ0FBQyxJQUFJLENBQUMsV0FBVyxDQUFDLEVBQUUsQ0FBQztZQUNwRSxNQUFNLElBQUkseUJBQWMsQ0FBQyxpQkFBaUIsRUFBRSwrQ0FBK0MsQ0FBQyxDQUFDO1FBQ2pHLENBQUM7UUFDRCxJQUFJLEtBQUssQ0FBQyxPQUFPLEtBQUssSUFBSSxFQUFFLENBQUM7WUFDekIsTUFBTSxJQUFJLHlCQUFjLENBQUMsdUJBQXVCLEVBQUUsdUNBQXVDLENBQUMsQ0FBQztRQUMvRixDQUFDO1FBQ0QsTUFBTSxpQkFBaUIsR0FBRyxLQUFLLENBQUMsUUFBUSxLQUFLLFNBQVM7WUFDbEQsQ0FBQyxDQUFDLEtBQUssQ0FBQyxRQUFRO1lBQ2hCLENBQUMsQ0FBQyxJQUFJLENBQUMsYUFBYSxDQUFDLFFBQVEsRUFBRSxLQUFLLEVBQUUsS0FBSyxDQUFDLFFBQVEsQ0FBQyxDQUFDLFFBQVEsQ0FBQztRQUNuRSxNQUFNLGtCQUFrQixHQUFHLHVCQUF1QixDQUFDLFFBQVEsRUFBRSxpQkFBaUIsQ0FBQyxDQUFDO1FBQ2hGLE1BQU0sa0JBQWtCLEdBQUcsd0JBQXdCLENBQUMsUUFBUSxFQUFFLGlCQUFpQixFQUFFLGtCQUFrQixDQUFDLENBQUM7UUFDckcsTUFBTSxTQUFTLEdBQUcsSUFBSSxDQUFDLGdCQUFnQixDQUFDLEdBQUcsQ0FBQyxXQUFXLENBQUMsQ0FBQztRQUN6RCxJQUFJLFNBQVMsRUFBRSxDQUFDO1lBQ1osSUFBSSxTQUFTLENBQUMsaUJBQWlCLEtBQUssT0FBTyxDQUFDLEVBQUU7bUJBQ3ZDLFNBQVMsQ0FBQyxrQkFBa0IsS0FBSyxrQkFBa0IsRUFBRSxDQUFDO2dCQUN6RCxNQUFNLElBQUkseUJBQWMsQ0FBQyx1QkFBdUIsRUFBRSx1REFBdUQsQ0FBQyxDQUFDO1lBQy9HLENBQUM7WUFDRCxPQUFPLFNBQVMsQ0FBQyxRQUFRLENBQUM7UUFDOUIsQ0FBQztRQUNELElBQUksSUFBSSxDQUFDLFlBQVksRUFBRSxDQUFDO1lBQ3BCLElBQUksSUFBSSxDQUFDLFlBQVksQ0FBQyxXQUFXLEtBQUssV0FBVzttQkFDMUMsSUFBSSxDQUFDLFlBQVksQ0FBQyxpQkFBaUIsS0FBSyxPQUFPLENBQUMsRUFBRTttQkFDbEQsSUFBSSxDQUFDLFlBQVksQ0FBQyxrQkFBa0IsS0FBSyxrQkFBa0IsRUFBRSxDQUFDO2dCQUNqRSxNQUFNLElBQUkseUJBQWMsQ0FBQyx1QkFBdUIsRUFBRSxpQ0FBaUMsRUFBRSxJQUFJLENBQUMsQ0FBQztZQUMvRixDQUFDO1lBQ0QsSUFBSSxJQUFJLENBQUMsWUFBWSxDQUFDLFdBQVcsS0FBSyxXQUFXLEVBQUUsQ0FBQztnQkFDaEQsTUFBTSxJQUFJLHlCQUFjLENBQUMsdUJBQXVCLEVBQUUsOEJBQThCLENBQUMsQ0FBQztZQUN0RixDQUFDO1lBQ0QsTUFBTSxJQUFJLHlCQUFjLENBQUMsTUFBTSxFQUFFLGFBQWEsRUFBRSxJQUFJLENBQUMsQ0FBQztRQUMxRCxDQUFDO1FBQ0QsSUFBSSxJQUFJLENBQUMsSUFBSSxDQUFDLFlBQVksRUFBRSxFQUFFLENBQUM7WUFDM0IsTUFBTSxJQUFJLHlCQUFjLENBQUMsTUFBTSxFQUFFLHNCQUFzQixFQUFFLElBQUksQ0FBQyxDQUFDO1FBQ25FLENBQUM7UUFDRCxJQUFJLE1BQU0sYUFBTixNQUFNLHVCQUFOLE1BQU0sQ0FBRSxPQUFPO1lBQUUsTUFBTSxJQUFJLHlCQUFjLENBQUMsV0FBVyxFQUFFLG1CQUFtQixDQUFDLENBQUM7UUFDaEYsSUFBSSxDQUFDLFlBQVksR0FBRztZQUNoQixXQUFXO1lBQ1gsaUJBQWlCLEVBQUUsT0FBTyxDQUFDLEVBQUU7WUFDN0Isa0JBQWtCO1NBQ3JCLENBQUM7UUFDRixJQUFJLENBQUMsMkJBQTJCLEdBQUcsS0FBSyxDQUFDO1FBQ3pDLE1BQU0sZUFBZSxHQUFHLEdBQUcsRUFBRTtZQUN6QixNQUFNLE1BQU0sR0FBRyxJQUFJLENBQUMsWUFBWSxDQUFDO1lBQ2pDLElBQUksQ0FBQyxNQUFNLElBQUksTUFBTSxDQUFDLFdBQVcsS0FBSyxXQUFXLElBQUksTUFBTSxDQUFDLGlCQUFpQixLQUFLLE9BQU8sQ0FBQyxFQUFFO2dCQUFFLE9BQU87WUFDckcsSUFBSSxDQUFDLDJCQUEyQixHQUFHLElBQUksQ0FBQztZQUN4QyxJQUFJLENBQUMsSUFBSSxDQUFDLFlBQVksQ0FBQyxXQUFXLENBQUMsQ0FBQztRQUN4QyxDQUFDLENBQUM7UUFDRixNQUFNLGFBQU4sTUFBTSx1QkFBTixNQUFNLENBQUUsZ0JBQWdCLENBQUMsT0FBTyxFQUFFLGVBQWUsRUFBRSxFQUFFLElBQUksRUFBRSxJQUFJLEVBQUUsQ0FBQyxDQUFDO1FBQ25FLElBQUksQ0FBQztZQUNELElBQUksS0FBSyxDQUFDLFFBQVEsS0FBSyxTQUFTLEVBQUUsQ0FBQztnQkFDL0IsTUFBTSxJQUFJLENBQUMsYUFBYSxDQUFDO29CQUNyQixpQkFBaUIsRUFBRSxLQUFLLENBQUMsaUJBQWlCO29CQUMxQyxRQUFRLEVBQUUsS0FBSyxDQUFDLFFBQVE7aUJBQzNCLEVBQUUsS0FBSyxDQUFDLENBQUM7WUFDZCxDQUFDO1lBQ0QsTUFBTSxNQUFNLEdBQUcsTUFBTSxJQUFJLENBQUMsSUFBSSxDQUFDLFFBQVEsRUFBRSxDQUFDO1lBQzFDLElBQUksSUFBSSxDQUFDLDJCQUEyQixFQUFFLENBQUM7Z0JBQ25DLE1BQU0sSUFBSSx5QkFBYyxDQUFDLFdBQVcsRUFBRSxRQUFRLENBQUMsQ0FBQztZQUNwRCxDQUFDO1lBQ0QsSUFBSSxPQUFPLENBQUMsWUFBWSxLQUFLLElBQUksQ0FBQyxJQUFJLENBQUMsbUJBQW1CLEVBQUU7bUJBQ3JELENBQUEsTUFBQSxNQUFNLENBQUMsUUFBUSwwQ0FBRSxPQUFPLE1BQUssUUFBUSxDQUFDLE9BQU87bUJBQzdDLE1BQU0sQ0FBQyxRQUFRLENBQUMsU0FBUyxLQUFLLFFBQVEsQ0FBQyxTQUFTLEVBQUUsQ0FBQztnQkFDdEQsTUFBTSxJQUFJLHlCQUFjLENBQUMsd0JBQXdCLEVBQUUsMEJBQTBCLENBQUMsQ0FBQztZQUNuRixDQUFDO1lBQ0QsSUFBSSxJQUFJLENBQUMsSUFBSSxDQUFDLFlBQVksRUFBRSxFQUFFLENBQUM7Z0JBQzNCLE1BQU0sSUFBSSx5QkFBYyxDQUFDLE1BQU0sRUFBRSw4Q0FBOEMsRUFBRSxJQUFJLENBQUMsQ0FBQztZQUMzRixDQUFDO1lBQ0QsTUFBTSxTQUFTLEdBQUcsdUJBQXVCLENBQUMsTUFBTSxDQUFDLFFBQVEsRUFBRSxNQUFNLENBQUMsUUFBUSxDQUFDLENBQUM7WUFDNUUsTUFBTSxpQkFBaUIsR0FBRyx3QkFBd0IsQ0FBQyxNQUFNLENBQUMsUUFBUSxFQUFFLE1BQU0sQ0FBQyxRQUFRLEVBQUUsU0FBUyxDQUFDLENBQUM7WUFDaEcsSUFBSSxpQkFBaUIsS0FBSyxrQkFBa0IsRUFBRSxDQUFDO2dCQUMzQyxNQUFNLElBQUkseUJBQWMsQ0FDcEIseUJBQXlCLEVBQ3pCLGtEQUFrRCxFQUNsRCxJQUFJLENBQ1AsQ0FBQztZQUNOLENBQUM7WUFDRCxJQUFJLENBQUM7Z0JBQ0QsTUFBTSxNQUFNLEdBQUcscUJBQXFCLENBQUMsTUFBTSxJQUFJLENBQUMsSUFBSSxDQUFDLGVBQWUsQ0FDaEUsRUFBRSxTQUFTLEVBQUUsUUFBUSxFQUFFLE1BQU0sQ0FBQyxRQUFRLEVBQUUsRUFDeEMsV0FBVyxDQUNkLENBQUMsQ0FBQztnQkFDSCxNQUFNLFFBQVEsR0FBRztvQkFDYixXQUFXO29CQUNYLE1BQU07b0JBQ04sR0FBRyxDQUFDLElBQUksQ0FBQywyQkFBMkIsQ0FBQyxDQUFDLENBQUM7d0JBQ25DLG1CQUFtQixFQUFFLDRDQUE0QztxQkFDcEUsQ0FBQyxDQUFDLENBQUMsRUFBRSxDQUFDO2lCQUNWLENBQUM7Z0JBQ0YsSUFBSSxDQUFDLGdCQUFnQixDQUFDLEdBQUcsQ0FBQyxXQUFXLEVBQUU7b0JBQ25DLFdBQVc7b0JBQ1gsaUJBQWlCLEVBQUUsT0FBTyxDQUFDLEVBQUU7b0JBQzdCLGtCQUFrQjtvQkFDbEIsUUFBUTtpQkFDWCxDQUFDLENBQUM7Z0JBQ0gsT0FBTyxJQUFJLENBQUMsZ0JBQWdCLENBQUMsSUFBSSxHQUFHLEVBQUUsRUFBRSxDQUFDO29CQUNyQyxNQUFNLE1BQU0sR0FBRyxJQUFJLENBQUMsZ0JBQWdCLENBQUMsSUFBSSxFQUFFLENBQUMsSUFBSSxFQUFFLENBQUMsS0FBMkIsQ0FBQztvQkFDL0UsSUFBSSxDQUFDLE1BQU07d0JBQUUsTUFBTTtvQkFDbkIsSUFBSSxDQUFDLGdCQUFnQixDQUFDLE1BQU0sQ0FBQyxNQUFNLENBQUMsQ0FBQztnQkFDekMsQ0FBQztnQkFDRCxPQUFPLFFBQVEsQ0FBQztZQUNwQixDQUFDO1lBQUMsT0FBTyxLQUFLLEVBQUUsQ0FBQztnQkFDYixJQUFJLElBQUksQ0FBQywyQkFBMkIsRUFBRSxDQUFDO29CQUNuQyxNQUFNLElBQUkseUJBQWMsQ0FDcEIsV0FBVyxFQUNYLDBFQUEwRSxDQUM3RSxDQUFDO2dCQUNOLENBQUM7Z0JBQ0QsTUFBTSxLQUFLLENBQUM7WUFDaEIsQ0FBQztRQUNMLENBQUM7Z0JBQVMsQ0FBQztZQUNQLE1BQU0sYUFBTixNQUFNLHVCQUFOLE1BQU0sQ0FBRSxtQkFBbUIsQ0FBQyxPQUFPLEVBQUUsZUFBZSxDQUFDLENBQUM7WUFDdEQsSUFBSSxDQUFBLE1BQUEsSUFBSSxDQUFDLFlBQVksMENBQUUsV0FBVyxNQUFLLFdBQVc7Z0JBQUUsSUFBSSxDQUFDLFlBQVksR0FBRyxJQUFJLENBQUM7WUFDN0UsSUFBSSxDQUFDLDJCQUEyQixHQUFHLEtBQUssQ0FBQztRQUM3QyxDQUFDO0lBQ0wsQ0FBQztJQUVPLFlBQVksQ0FBQyxNQUFlO1FBQ2hDLE1BQU0sS0FBSyxHQUFHLE1BQU0sQ0FBQyxNQUFNLENBQUMsQ0FBQztRQUM3QixNQUFNLGlCQUFpQixHQUFHLGNBQWMsQ0FBQyxLQUFLLENBQUMsaUJBQWlCLEVBQUUsbUJBQW1CLEVBQUUsR0FBRyxDQUFDLENBQUM7UUFDNUYsTUFBTSxXQUFXLEdBQUcsY0FBYyxDQUFDLEtBQUssQ0FBQyxXQUFXLEVBQUUsYUFBYSxFQUFFLEdBQUcsQ0FBQyxDQUFDO1FBQzFFLElBQUksV0FBVyxDQUFDLE1BQU0sR0FBRyxDQUFDLElBQUksQ0FBQyxvQkFBb0IsQ0FBQyxJQUFJLENBQUMsV0FBVyxDQUFDLEVBQUUsQ0FBQztZQUNwRSxNQUFNLElBQUkseUJBQWMsQ0FBQyxpQkFBaUIsRUFBRSxtQkFBbUIsQ0FBQyxDQUFDO1FBQ3JFLENBQUM7UUFDRCxNQUFNLE1BQU0sR0FBRyxJQUFJLENBQUMsWUFBWSxDQUFDO1FBQ2pDLElBQUksQ0FBQyxNQUFNLElBQUksTUFBTSxDQUFDLFdBQVcsS0FBSyxXQUFXLElBQUksTUFBTSxDQUFDLGlCQUFpQixLQUFLLGlCQUFpQixFQUFFLENBQUM7WUFDbEcsTUFBTSxTQUFTLEdBQUcsSUFBSSxDQUFDLGdCQUFnQixDQUFDLEdBQUcsQ0FBQyxXQUFXLENBQUMsQ0FBQztZQUN6RCxPQUFPO2dCQUNILHFCQUFxQixFQUFFLEtBQUs7Z0JBQzVCLFdBQVc7Z0JBQ1gsTUFBTSxFQUFFLENBQUEsU0FBUyxhQUFULFNBQVMsdUJBQVQsU0FBUyxDQUFFLGlCQUFpQixNQUFLLGlCQUFpQjtvQkFDdEQsQ0FBQyxDQUFDLG1CQUFtQjtvQkFDckIsQ0FBQyxDQUFDLHFCQUFxQjthQUM5QixDQUFDO1FBQ04sQ0FBQztRQUNELElBQUksQ0FBQywyQkFBMkIsR0FBRyxJQUFJLENBQUM7UUFDeEMsTUFBTSxtQkFBbUIsR0FBRyxJQUFJLENBQUMsSUFBSSxDQUFDLFlBQVksQ0FBQyxXQUFXLENBQUMsQ0FBQztRQUNoRSxPQUFPO1lBQ0gscUJBQXFCLEVBQUUsSUFBSTtZQUMzQixXQUFXO1lBQ1gsbUJBQW1CO1lBQ25CLFVBQVUsRUFBRSxLQUFLO1NBQ3BCLENBQUM7SUFDTixDQUFDO0NBQ0o7QUE1bUJELGtEQTRtQkMiLCJzb3VyY2VzQ29udGVudCI6WyJpbXBvcnQgeyBjcmVhdGVIYXNoLCByYW5kb21CeXRlcyB9IGZyb20gJ2NyeXB0byc7XHJcbmltcG9ydCB7IGlzQWJzb2x1dGUgfSBmcm9tICdwYXRoJztcclxuaW1wb3J0IHsgbm9ybWFsaXplSW1wb3J0QWN0aW9uIH0gZnJvbSAnLi9pbXBvcnQtYWN0aW9ucyc7XHJcbmltcG9ydCB7IHBhcnNlRmlnbWFTb3VyY2UgfSBmcm9tICcuL2ZpZ21hL3VybCc7XHJcbmltcG9ydCB7IHNhbml0aXplTm9kZU5hbWUgfSBmcm9tICcuL25vZGUtbmFtZSc7XHJcbmltcG9ydCB7IGNvbW1vbkxpc3RQcmVmYWJGb3JVcmwgfSBmcm9tICcuL2NvbW1vbi1saXN0JztcclxuaW1wb3J0IHtcclxuICAgIGFwcGx5Q29tbW9uTGlzdFByZXZpZXcsXHJcbiAgICBlZmZlY3RpdmVLaW5kRm9yTm9kZSxcclxuICAgIHJlc29sdmVFZmZlY3RpdmVBY3Rpb25zLFxyXG4gICAgc21hcnRBY3Rpb25Gb3JOb2RlLFxyXG59IGZyb20gJy4vcGFuZWxzL2RlZmF1bHQvbW9kZWwnO1xyXG5pbXBvcnQgeyBNY3BCcmlkZ2VFcnJvciwgdHlwZSBNY3BCcmlkZ2VNZXRob2QgfSBmcm9tICcuL21jcC1icmlkZ2UvcHJvdG9jb2wnO1xyXG5pbXBvcnQgdHlwZSB7XHJcbiAgICBJbXBvcnRBY3Rpb24sXHJcbiAgICBJbXBvcnRPdmVycmlkZSxcclxuICAgIEltcG9ydFJlcXVlc3QsXHJcbiAgICBJbXBvcnRTZXR0aW5ncyxcclxuICAgIE5vZGVLaW5kLFxyXG4gICAgVHJlZU5vZGVEdG8sXHJcbn0gZnJvbSAnLi90eXBlcyc7XHJcblxyXG5pbnRlcmZhY2UgUGx1Z2luRG9jdW1lbnREdG8ge1xyXG4gICAgZmlsZUtleTogc3RyaW5nO1xyXG4gICAgZmlsZU5hbWU6IHN0cmluZztcclxuICAgIHNvdXJjZVVybDogc3RyaW5nO1xyXG4gICAgdHJlZTogVHJlZU5vZGVEdG9bXTtcclxuICAgIGZvbnRzOiBzdHJpbmdbXTtcclxuICAgIG5vZGVPdmVycmlkZXM6IEltcG9ydE92ZXJyaWRlW107XHJcbn1cclxuXHJcbmludGVyZmFjZSBQbHVnaW5TdGF0ZUR0byB7XHJcbiAgICB2ZXJzaW9uOiBzdHJpbmc7XHJcbiAgICB2YXVsdDoge1xyXG4gICAgICAgIGhhc1Rva2VuOiBib29sZWFuO1xyXG4gICAgICAgIHBlcnNpc3RlbnQ6IGJvb2xlYW47XHJcbiAgICAgICAgYmFja2VuZDogc3RyaW5nO1xyXG4gICAgICAgIHdhcm5pbmc/OiBzdHJpbmc7XHJcbiAgICB9O1xyXG4gICAgc2V0dGluZ3M6IEltcG9ydFNldHRpbmdzO1xyXG4gICAgZG9jdW1lbnQ6IFBsdWdpbkRvY3VtZW50RHRvIHwgbnVsbDtcclxufVxyXG5cclxuZXhwb3J0IGludGVyZmFjZSBNY3BBcGlIb3N0IHtcclxuICAgIHByb2plY3RQYXRoOiBzdHJpbmc7XHJcbiAgICBjcmVhdG9yVmVyc2lvbjogc3RyaW5nO1xyXG4gICAgZ2V0RG9jdW1lbnRSZXZpc2lvbigpOiBudW1iZXI7XHJcbiAgICBpc0ltcG9ydEJ1c3koKTogYm9vbGVhbjtcclxuICAgIGdldFN0YXRlKCk6IFByb21pc2U8UGx1Z2luU3RhdGVEdG8+O1xyXG4gICAgZmV0Y2hEb2N1bWVudChzb3VyY2VVcmw6IHN0cmluZyk6IFByb21pc2U8UGx1Z2luRG9jdW1lbnREdG8+O1xyXG4gICAgZ2V0UHJldmlldyhub2RlSWQ6IHN0cmluZyk6IFByb21pc2U8eyB1cmw6IHN0cmluZyB9PjtcclxuICAgIHNhdmVTZXR0aW5ncyh2YWx1ZTogdW5rbm93bik6IFByb21pc2U8SW1wb3J0U2V0dGluZ3M+O1xyXG4gICAgcGF0Y2hTZXR0aW5ncz8odmFsdWU6IFBhcnRpYWw8SW1wb3J0U2V0dGluZ3M+KTogUHJvbWlzZTxJbXBvcnRTZXR0aW5ncz47XHJcbiAgICBzYXZlTm9kZU92ZXJyaWRlcyhmaWxlS2V5OiB1bmtub3duLCBvdmVycmlkZXM6IHVua25vd24sIHNjb3BlSWRzOiB1bmtub3duKTogUHJvbWlzZTxJbXBvcnRPdmVycmlkZVtdPjtcclxuICAgIHBhdGNoTm9kZU5hbWVzPyhmaWxlS2V5OiBzdHJpbmcsIHBhdGNoZXM6IE1jcE5vZGVOYW1lUGF0Y2hbXSk6IFByb21pc2U8SW1wb3J0T3ZlcnJpZGVbXT47XHJcbiAgICBpbXBvcnRTZWxlY3Rpb24ocmVxdWVzdDogSW1wb3J0UmVxdWVzdCwgb3BlcmF0aW9uSWQ6IHN0cmluZyk6IFByb21pc2U8dW5rbm93bj47XHJcbiAgICBjYW5jZWxJbXBvcnQob3BlcmF0aW9uSWQ6IHN0cmluZyk6IGJvb2xlYW47XHJcbn1cclxuXHJcbmV4cG9ydCBpbnRlcmZhY2UgTWNwTm9kZU5hbWVQYXRjaCB7XHJcbiAgICBpZDogc3RyaW5nO1xyXG4gICAgbmFtZTogc3RyaW5nIHwgbnVsbDtcclxuICAgIGZhbGxiYWNrOiBJbXBvcnRPdmVycmlkZTtcclxufVxyXG5cclxuaW50ZXJmYWNlIEFjdGl2ZU1jcERvY3VtZW50IHtcclxuICAgIGlkOiBzdHJpbmc7XHJcbiAgICBob3N0UmV2aXNpb246IG51bWJlcjtcclxuICAgIHJldmlzaW9uOiBudW1iZXI7XHJcbiAgICBmaWxlS2V5OiBzdHJpbmc7XHJcbiAgICBzb3VyY2VVcmw6IHN0cmluZztcclxuICAgIHJvb3RJZHM6IFNldDxzdHJpbmc+O1xyXG59XHJcblxyXG5pbnRlcmZhY2UgQWN0aXZlTWNwSW1wb3J0IHtcclxuICAgIG9wZXJhdGlvbklkOiBzdHJpbmc7XHJcbiAgICBkb2N1bWVudFNlc3Npb25JZDogc3RyaW5nO1xyXG4gICAgcmVxdWVzdEZpbmdlcnByaW50OiBzdHJpbmc7XHJcbn1cclxuXHJcbmludGVyZmFjZSBDb21wbGV0ZWRNY3BJbXBvcnQgZXh0ZW5kcyBBY3RpdmVNY3BJbXBvcnQge1xyXG4gICAgcmVzcG9uc2U6IHVua25vd247XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHB1YmxpY1NldHRpbmdzKHNldHRpbmdzOiBJbXBvcnRTZXR0aW5ncyk6IFJlY29yZDxzdHJpbmcsIHVua25vd24+IHtcclxuICAgIHJldHVybiB7XHJcbiAgICAgICAgc291cmNlVXJsOiBzZXR0aW5ncy5zb3VyY2VVcmwsXHJcbiAgICAgICAgYXNzZXRGb2xkZXI6IHNldHRpbmdzLmFzc2V0Rm9sZGVyLFxyXG4gICAgICAgIHByZWZhYkZvbGRlcjogc2V0dGluZ3MucHJlZmFiRm9sZGVyLFxyXG4gICAgICAgIHNjYWxlOiBzZXR0aW5ncy5zY2FsZSxcclxuICAgICAgICB1cGRhdGVFeGlzdGluZzogc2V0dGluZ3MudXBkYXRlRXhpc3RpbmcsXHJcbiAgICAgICAgcmVmcmVzaEFzc2V0czogc2V0dGluZ3MucmVmcmVzaEFzc2V0cyxcclxuICAgICAgICBhdXRvU2F2ZTogc2V0dGluZ3MuYXV0b1NhdmUsXHJcbiAgICAgICAgaW1wb3J0SGlkZGVuTGF5ZXJzOiBzZXR0aW5ncy5pbXBvcnRIaWRkZW5MYXllcnMgIT09IGZhbHNlLFxyXG4gICAgICAgIGZvbnRNYXA6IHsgLi4uc2V0dGluZ3MuZm9udE1hcCB9LFxyXG4gICAgfTtcclxufVxyXG5cclxuZXhwb3J0IGludGVyZmFjZSBJbmRleGVkVHJlZU5vZGUge1xyXG4gICAgbm9kZTogVHJlZU5vZGVEdG87XHJcbiAgICBwYXJlbnROb2RlSWQ/OiBzdHJpbmc7XHJcbiAgICBkZXB0aDogbnVtYmVyO1xyXG4gICAgcGF0aDogc3RyaW5nW107XHJcbn1cclxuXHJcbmNvbnN0IElNUE9SVF9BQ1RJT05TID0gbmV3IFNldDxJbXBvcnRBY3Rpb24+KFsnaWdub3JlJywgJ2dlbmVyYXRlJywgJ3JlbmRlcicsICd0cmFuc2Zvcm0nXSk7XHJcbmNvbnN0IE5PREVfS0lORFMgPSBuZXcgU2V0PE5vZGVLaW5kPihbXHJcbiAgICAnYXV0bycsXHJcbiAgICAnbm9kZScsXHJcbiAgICAnc3ByaXRlJyxcclxuICAgICdsYWJlbCcsXHJcbiAgICAncmljaFRleHQnLFxyXG4gICAgJ2J1dHRvbicsXHJcbiAgICAnc2Nyb2xsVmlldycsXHJcbiAgICAnbGF5b3V0JyxcclxuICAgICdjb21tb25MaXN0JyxcclxuXSk7XHJcblxyXG5mdW5jdGlvbiByZWNvcmQodmFsdWU6IHVua25vd24pOiBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPiB7XHJcbiAgICBpZiAoIXZhbHVlIHx8IHR5cGVvZiB2YWx1ZSAhPT0gJ29iamVjdCcgfHwgQXJyYXkuaXNBcnJheSh2YWx1ZSkpIHtcclxuICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ0lOVkFMSURfUkVRVUVTVCcsICflt6Xlhbflj4LmlbDlv4XpobvmmK/lr7nosaHjgIInKTtcclxuICAgIH1cclxuICAgIHJldHVybiB2YWx1ZSBhcyBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPjtcclxufVxyXG5cclxuZnVuY3Rpb24gcmVxdWlyZWRTdHJpbmcodmFsdWU6IHVua25vd24sIGxhYmVsOiBzdHJpbmcsIG1heExlbmd0aCA9IDIwNDgpOiBzdHJpbmcge1xyXG4gICAgaWYgKHR5cGVvZiB2YWx1ZSAhPT0gJ3N0cmluZycgfHwgIXZhbHVlLnRyaW0oKSkge1xyXG4gICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9SRVFVRVNUJywgYCR7bGFiZWx9IOS4jeiDveS4uuepuuOAgmApO1xyXG4gICAgfVxyXG4gICAgY29uc3QgcmVzdWx0ID0gdmFsdWUudHJpbSgpO1xyXG4gICAgaWYgKHJlc3VsdC5sZW5ndGggPiBtYXhMZW5ndGgpIHtcclxuICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ0lOVkFMSURfUkVRVUVTVCcsIGAke2xhYmVsfSDotoXov4cgJHttYXhMZW5ndGh9IOWtl+espumZkOWItuOAgmApO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIHJlc3VsdDtcclxufVxyXG5cclxuZnVuY3Rpb24gb3B0aW9uYWxTdHJpbmdBcnJheSh2YWx1ZTogdW5rbm93biwgbGFiZWw6IHN0cmluZyk6IHN0cmluZ1tdIHwgdW5kZWZpbmVkIHtcclxuICAgIGlmICh2YWx1ZSA9PT0gdW5kZWZpbmVkKSByZXR1cm4gdW5kZWZpbmVkO1xyXG4gICAgaWYgKCFBcnJheS5pc0FycmF5KHZhbHVlKSB8fCB2YWx1ZS5zb21lKChpdGVtKSA9PiB0eXBlb2YgaXRlbSAhPT0gJ3N0cmluZycpKSB7XHJcbiAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdJTlZBTElEX1JFUVVFU1QnLCBgJHtsYWJlbH0g5b+F6aG75piv5a2X56ym5Liy5pWw57uE44CCYCk7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gdmFsdWUgYXMgc3RyaW5nW107XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGJvdW5kZWRJbnRlZ2VyKHZhbHVlOiB1bmtub3duLCBmYWxsYmFjazogbnVtYmVyLCBtaW46IG51bWJlciwgbWF4OiBudW1iZXIsIGxhYmVsOiBzdHJpbmcpOiBudW1iZXIge1xyXG4gICAgaWYgKHZhbHVlID09PSB1bmRlZmluZWQpIHJldHVybiBmYWxsYmFjaztcclxuICAgIGlmICh0eXBlb2YgdmFsdWUgIT09ICdudW1iZXInIHx8ICFOdW1iZXIuaXNJbnRlZ2VyKHZhbHVlKSB8fCB2YWx1ZSA8IG1pbiB8fCB2YWx1ZSA+IG1heCkge1xyXG4gICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9SRVFVRVNUJywgYCR7bGFiZWx9IOW/hemhu+aYryAke21pbn3igJMke21heH0g5LmL6Ze055qE5pW05pWw44CCYCk7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gdmFsdWU7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGVuY29kZUN1cnNvcihzZXNzaW9uSWQ6IHN0cmluZywgcmV2aXNpb246IG51bWJlciwgb2Zmc2V0OiBudW1iZXIsIHF1ZXJ5SGFzaDogc3RyaW5nKTogc3RyaW5nIHtcclxuICAgIHJldHVybiBCdWZmZXIuZnJvbShKU09OLnN0cmluZ2lmeSh7IHNlc3Npb25JZCwgcmV2aXNpb24sIG9mZnNldCwgcXVlcnlIYXNoIH0pLCAndXRmOCcpLnRvU3RyaW5nKCdiYXNlNjR1cmwnKTtcclxufVxyXG5cclxuZnVuY3Rpb24gZGVjb2RlQ3Vyc29yKHZhbHVlOiB1bmtub3duLCBzZXNzaW9uSWQ6IHN0cmluZywgcmV2aXNpb246IG51bWJlciwgcXVlcnlIYXNoOiBzdHJpbmcpOiBudW1iZXIge1xyXG4gICAgaWYgKHZhbHVlID09PSB1bmRlZmluZWQgfHwgdmFsdWUgPT09IG51bGwgfHwgdmFsdWUgPT09ICcnKSByZXR1cm4gMDtcclxuICAgIGlmICh0eXBlb2YgdmFsdWUgIT09ICdzdHJpbmcnIHx8IHZhbHVlLmxlbmd0aCA+IDUxMikge1xyXG4gICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9DVVJTT1InLCAn5YiG6aG1IGN1cnNvciDml6DmlYjjgIInKTtcclxuICAgIH1cclxuICAgIHRyeSB7XHJcbiAgICAgICAgY29uc3QgZGVjb2RlZCA9IEpTT04ucGFyc2UoQnVmZmVyLmZyb20odmFsdWUsICdiYXNlNjR1cmwnKS50b1N0cmluZygndXRmOCcpKSBhcyBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPjtcclxuICAgICAgICBpZiAoZGVjb2RlZC5zZXNzaW9uSWQgIT09IHNlc3Npb25JZCB8fCBkZWNvZGVkLnJldmlzaW9uICE9PSByZXZpc2lvbiB8fCBkZWNvZGVkLnF1ZXJ5SGFzaCAhPT0gcXVlcnlIYXNoXHJcbiAgICAgICAgICAgIHx8IHR5cGVvZiBkZWNvZGVkLm9mZnNldCAhPT0gJ251bWJlcicgfHwgIU51bWJlci5pc0ludGVnZXIoZGVjb2RlZC5vZmZzZXQpIHx8IGRlY29kZWQub2Zmc2V0IDwgMCkge1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ2N1cnNvciBtaXNtYXRjaCcpO1xyXG4gICAgICAgIH1cclxuICAgICAgICByZXR1cm4gZGVjb2RlZC5vZmZzZXQ7XHJcbiAgICB9IGNhdGNoIHtcclxuICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ0lOVkFMSURfQ1VSU09SJywgJ+WIhumhtSBjdXJzb3Ig5bey5aSx5pWI77yM6K+35LuO56ys5LiA6aG16YeN5paw5p+l6K+i44CCJyk7XHJcbiAgICB9XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHN0YWJsZUhhc2godmFsdWU6IHVua25vd24pOiBzdHJpbmcge1xyXG4gICAgcmV0dXJuIGNyZWF0ZUhhc2goJ3NoYTI1NicpLnVwZGF0ZShKU09OLnN0cmluZ2lmeSh2YWx1ZSksICd1dGY4JykuZGlnZXN0KCdoZXgnKTtcclxufVxyXG5cclxuZnVuY3Rpb24gc2V0dGluZ3NGaW5nZXJwcmludChzZXR0aW5nczogSW1wb3J0U2V0dGluZ3MpOiBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPiB7XHJcbiAgICByZXR1cm4ge1xyXG4gICAgICAgIHNvdXJjZVVybDogc2V0dGluZ3Muc291cmNlVXJsLFxyXG4gICAgICAgIGFzc2V0Rm9sZGVyOiBzZXR0aW5ncy5hc3NldEZvbGRlcixcclxuICAgICAgICBwcmVmYWJGb2xkZXI6IHNldHRpbmdzLnByZWZhYkZvbGRlcixcclxuICAgICAgICBsb2NhbFJlc291cmNlRm9sZGVyczogWy4uLnNldHRpbmdzLmxvY2FsUmVzb3VyY2VGb2xkZXJzXSxcclxuICAgICAgICBzY2FsZTogc2V0dGluZ3Muc2NhbGUsXHJcbiAgICAgICAgdXBkYXRlRXhpc3Rpbmc6IHNldHRpbmdzLnVwZGF0ZUV4aXN0aW5nLFxyXG4gICAgICAgIHJlZnJlc2hBc3NldHM6IHNldHRpbmdzLnJlZnJlc2hBc3NldHMsXHJcbiAgICAgICAgYXV0b1NhdmU6IHNldHRpbmdzLmF1dG9TYXZlLFxyXG4gICAgICAgIGltcG9ydEhpZGRlbkxheWVyczogc2V0dGluZ3MuaW1wb3J0SGlkZGVuTGF5ZXJzICE9PSBmYWxzZSxcclxuICAgICAgICBmb250TWFwOiBPYmplY3QuZW50cmllcyhzZXR0aW5ncy5mb250TWFwKS5zb3J0KChbbGVmdF0sIFtyaWdodF0pID0+IGxlZnQubG9jYWxlQ29tcGFyZShyaWdodCkpLFxyXG4gICAgfTtcclxufVxyXG5cclxuZnVuY3Rpb24gaW1wb3J0UmVxdWVzdEZpbmdlcnByaW50KFxyXG4gICAgZG9jdW1lbnQ6IFBsdWdpbkRvY3VtZW50RHRvLFxyXG4gICAgc2V0dGluZ3M6IEltcG9ydFNldHRpbmdzLFxyXG4gICAgb3ZlcnJpZGVzOiBJbXBvcnRPdmVycmlkZVtdLFxyXG4pOiBzdHJpbmcge1xyXG4gICAgcmV0dXJuIHN0YWJsZUhhc2goe1xyXG4gICAgICAgIGZpbGVLZXk6IGRvY3VtZW50LmZpbGVLZXksXHJcbiAgICAgICAgc291cmNlVXJsOiBkb2N1bWVudC5zb3VyY2VVcmwsXHJcbiAgICAgICAgc2V0dGluZ3M6IHNldHRpbmdzRmluZ2VycHJpbnQoc2V0dGluZ3MpLFxyXG4gICAgICAgIG92ZXJyaWRlczogb3ZlcnJpZGVzLm1hcCgoaXRlbSkgPT4gKHtcclxuICAgICAgICAgICAgaWQ6IGl0ZW0uaWQsXHJcbiAgICAgICAgICAgIGFjdGlvbjogaXRlbS5hY3Rpb24sXHJcbiAgICAgICAgICAgIGtpbmQ6IGl0ZW0ua2luZCxcclxuICAgICAgICAgICAgbmluZVNsaWNlOiBpdGVtLm5pbmVTbGljZSxcclxuICAgICAgICAgICAgZXhwbGljaXQ6IGl0ZW0uZXhwbGljaXQgPT09IHRydWUsXHJcbiAgICAgICAgICAgIG5hbWU6IGl0ZW0ubmFtZSA/PyBudWxsLFxyXG4gICAgICAgICAgICBjb21tb25MaXN0UHJlZmFiOiBpdGVtLmNvbW1vbkxpc3RQcmVmYWIgPz8gbnVsbCxcclxuICAgICAgICB9KSksXHJcbiAgICB9KTtcclxufVxyXG5cclxuZnVuY3Rpb24gc2FmZVJlbGF0aXZlQXNzZXRGb2xkZXIodmFsdWU6IHVua25vd24sIGxhYmVsOiBzdHJpbmcpOiBzdHJpbmcge1xyXG4gICAgY29uc3QgZm9sZGVyID0gcmVxdWlyZWRTdHJpbmcodmFsdWUsIGxhYmVsLCAyNTYpLnJlcGxhY2UoL1xcXFwvZywgJy8nKS5yZXBsYWNlKC9eXFwuXFwvLywgJycpLnJlcGxhY2UoL1xcLyskLywgJycpO1xyXG4gICAgaWYgKGlzQWJzb2x1dGUoZm9sZGVyKSB8fCBmb2xkZXIuc3RhcnRzV2l0aCgnLycpIHx8IGZvbGRlci5zcGxpdCgnLycpLnNvbWUoKHBhcnQpID0+ICFwYXJ0IHx8IHBhcnQgPT09ICcuJyB8fCBwYXJ0ID09PSAnLi4nKSkge1xyXG4gICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9TRVRUSU5HUycsIGAke2xhYmVsfSDlv4XpobvmmK8gYXNzZXRzIOS4i+eahOebuOWvueWtkOebruW9leOAgmApO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIGZvbGRlcjtcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIGluZGV4VHJlZShyb290czogVHJlZU5vZGVEdG9bXSk6IEluZGV4ZWRUcmVlTm9kZVtdIHtcclxuICAgIGNvbnN0IHJlc3VsdDogSW5kZXhlZFRyZWVOb2RlW10gPSBbXTtcclxuICAgIGNvbnN0IHZpc2l0ID0gKG5vZGU6IFRyZWVOb2RlRHRvLCBwYXJlbnROb2RlSWQ6IHN0cmluZyB8IHVuZGVmaW5lZCwgZGVwdGg6IG51bWJlciwgcGF0aDogc3RyaW5nW10pID0+IHtcclxuICAgICAgICBjb25zdCBuZXh0UGF0aCA9IFsuLi5wYXRoLCBub2RlLm5hbWVdO1xyXG4gICAgICAgIHJlc3VsdC5wdXNoKHsgbm9kZSwgcGFyZW50Tm9kZUlkLCBkZXB0aCwgcGF0aDogbmV4dFBhdGggfSk7XHJcbiAgICAgICAgbm9kZS5jaGlsZHJlbi5mb3JFYWNoKChjaGlsZCkgPT4gdmlzaXQoY2hpbGQsIG5vZGUuaWQsIGRlcHRoICsgMSwgbmV4dFBhdGgpKTtcclxuICAgIH07XHJcbiAgICByb290cy5mb3JFYWNoKChyb290KSA9PiB2aXNpdChyb290LCB1bmRlZmluZWQsIDAsIFtdKSk7XHJcbiAgICByZXR1cm4gcmVzdWx0O1xyXG59XHJcblxyXG5mdW5jdGlvbiBkZWZhdWx0T3ZlcnJpZGUobm9kZTogVHJlZU5vZGVEdG8pOiBJbXBvcnRPdmVycmlkZSB7XHJcbiAgICByZXR1cm4ge1xyXG4gICAgICAgIGlkOiBub2RlLmlkLFxyXG4gICAgICAgIGFjdGlvbjogc21hcnRBY3Rpb25Gb3JOb2RlKG5vZGUpLFxyXG4gICAgICAgIGtpbmQ6IG5vZGUua2luZCxcclxuICAgICAgICBuaW5lU2xpY2U6IG5vZGUucGF0Y2hDYW5kaWRhdGUsXHJcbiAgICAgICAgZXhwbGljaXQ6IGZhbHNlLFxyXG4gICAgICAgIC4uLihub2RlLmNvbW1vbkxpc3RQcmVmYWIgPyB7IGNvbW1vbkxpc3RQcmVmYWI6IG5vZGUuY29tbW9uTGlzdFByZWZhYiB9IDoge30pLFxyXG4gICAgfTtcclxufVxyXG5cclxuZnVuY3Rpb24gb3ZlcnJpZGVNYXAoZG9jdW1lbnQ6IFBsdWdpbkRvY3VtZW50RHRvKTogTWFwPHN0cmluZywgSW1wb3J0T3ZlcnJpZGU+IHtcclxuICAgIHJldHVybiBuZXcgTWFwKGRvY3VtZW50Lm5vZGVPdmVycmlkZXMubWFwKChpdGVtKSA9PiBbaXRlbS5pZCwgeyAuLi5pdGVtIH1dKSk7XHJcbn1cclxuXHJcbi8qKiBNYXRjaCB0aGUgcGFuZWwncyBzZWxlY3RlZC1QcmVmYWIgYm91bmRhcmllcyBiZWZvcmUgcmVzb2x2aW5nIHN1cHByZXNzaW9uLiAqL1xyXG5mdW5jdGlvbiByZXNvbHZlZE5vZGVQcmV2aWV3KGRvY3VtZW50OiBQbHVnaW5Eb2N1bWVudER0bywgc2V0dGluZ3M6IEltcG9ydFNldHRpbmdzKSB7XHJcbiAgICBjb25zdCBvcmlnaW5hbCA9IGluZGV4VHJlZShkb2N1bWVudC50cmVlKTtcclxuICAgIGNvbnN0IHNhdmVkID0gb3ZlcnJpZGVNYXAoZG9jdW1lbnQpO1xyXG4gICAgY29uc3QgcHJlZmVycmVkQWN0aW9ucyA9IG5ldyBNYXA8c3RyaW5nLCBJbXBvcnRBY3Rpb24+KCk7XHJcbiAgICBjb25zdCBleHBsaWNpdElkcyA9IG5ldyBTZXQ8c3RyaW5nPigpO1xyXG4gICAgY29uc3QgcmVuYW1lZElkcyA9IG5ldyBTZXQ8c3RyaW5nPigpO1xyXG4gICAgY29uc3QgbGlzdFNlbGVjdGlvbnMgPSBuZXcgTWFwPHN0cmluZywgc3RyaW5nPigpO1xyXG4gICAgZm9yIChjb25zdCB7IG5vZGUgfSBvZiBvcmlnaW5hbCkge1xyXG4gICAgICAgIGNvbnN0IGN1cnJlbnQgPSBzYXZlZC5nZXQobm9kZS5pZCk7XHJcbiAgICAgICAgY29uc3QgYWN0aW9uID0gY3VycmVudD8uZXhwbGljaXQgPT09IHRydWUgPyBub3JtYWxpemVJbXBvcnRBY3Rpb24oY3VycmVudC5hY3Rpb24pIDogc21hcnRBY3Rpb25Gb3JOb2RlKG5vZGUpO1xyXG4gICAgICAgIHByZWZlcnJlZEFjdGlvbnMuc2V0KG5vZGUuaWQsIGFjdGlvbik7XHJcbiAgICAgICAgaWYgKGN1cnJlbnQ/LmV4cGxpY2l0ID09PSB0cnVlKSBleHBsaWNpdElkcy5hZGQobm9kZS5pZCk7XHJcbiAgICAgICAgaWYgKGN1cnJlbnQ/Lm5hbWUpIHJlbmFtZWRJZHMuYWRkKG5vZGUuaWQpO1xyXG4gICAgICAgIGNvbnN0IGtpbmQgPSBjdXJyZW50Py5leHBsaWNpdCA9PT0gdHJ1ZSA/IGN1cnJlbnQua2luZCA6IG5vZGUua2luZDtcclxuICAgICAgICBjb25zdCBzZWxlY3Rpb24gPSBjb21tb25MaXN0UHJlZmFiRm9yVXJsKGN1cnJlbnQ/LmNvbW1vbkxpc3RQcmVmYWIgPz8gbm9kZS5jb21tb25MaXN0UHJlZmFiKTtcclxuICAgICAgICBpZiAoc2VsZWN0aW9uICYmIChraW5kID09PSAnY29tbW9uTGlzdCcgfHwgKGN1cnJlbnQ/LmV4cGxpY2l0ICYmIGFjdGlvbiAhPT0gJ2dlbmVyYXRlJykpKSB7XHJcbiAgICAgICAgICAgIGxpc3RTZWxlY3Rpb25zLnNldChub2RlLmlkLCBzZWxlY3Rpb24udXJsKTtcclxuICAgICAgICB9XHJcbiAgICB9XHJcbiAgICBjb25zdCBwcmV2aWV3ID0gYXBwbHlDb21tb25MaXN0UHJldmlldyhkb2N1bWVudC50cmVlLCBwcmVmZXJyZWRBY3Rpb25zLCBsaXN0U2VsZWN0aW9ucywgZXhwbGljaXRJZHMpO1xyXG4gICAgY29uc3QgYWxsID0gaW5kZXhUcmVlKHByZXZpZXcudHJlZSk7XHJcbiAgICBjb25zdCBmb3JjZWRSZW5kZXJJZHMgPSBuZXcgU2V0PHN0cmluZz4oKTtcclxuICAgIGZvciAoY29uc3QgeyBub2RlIH0gb2YgYWxsKSB7XHJcbiAgICAgICAgY29uc3QgY3VycmVudCA9IHNhdmVkLmdldChub2RlLmlkKTtcclxuICAgICAgICBjb25zdCBuaW5lU2xpY2UgPSBjdXJyZW50Py5leHBsaWNpdCA9PT0gdHJ1ZSA/IGN1cnJlbnQubmluZVNsaWNlIDogbm9kZS5wYXRjaENhbmRpZGF0ZTtcclxuICAgICAgICBpZiAobmluZVNsaWNlICYmIG5vZGUucGF0Y2hDYW5kaWRhdGUpIGZvcmNlZFJlbmRlcklkcy5hZGQobm9kZS5pZCk7XHJcbiAgICB9XHJcbiAgICBjb25zdCBlZmZlY3RpdmUgPSByZXNvbHZlRWZmZWN0aXZlQWN0aW9ucyhwcmV2aWV3LnRyZWUsIHByZXZpZXcucHJlZmVycmVkQWN0aW9ucywgZm9yY2VkUmVuZGVySWRzLFxyXG4gICAgICAgIGV4cGxpY2l0SWRzLCByZW5hbWVkSWRzLCBzZXR0aW5ncy5pbXBvcnRIaWRkZW5MYXllcnMgIT09IGZhbHNlKTtcclxuICAgIHJldHVybiB7IGFsbCwgc2F2ZWQsIHByZWZlcnJlZEFjdGlvbnM6IHByZXZpZXcucHJlZmVycmVkQWN0aW9ucywgZWZmZWN0aXZlIH07XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHNlbGVjdGVkQ29tbW9uTGlzdChub2RlOiBUcmVlTm9kZUR0bywgY3VycmVudD86IEltcG9ydE92ZXJyaWRlKTogc3RyaW5nIHwgdW5kZWZpbmVkIHtcclxuICAgIHJldHVybiBjb21tb25MaXN0UHJlZmFiRm9yVXJsKGN1cnJlbnQ/LmNvbW1vbkxpc3RQcmVmYWIgPz8gbm9kZS5jb21tb25MaXN0UHJlZmFiKT8udXJsO1xyXG59XHJcblxyXG5mdW5jdGlvbiByZXNvbHZlZEltcG9ydE92ZXJyaWRlcyhkb2N1bWVudDogUGx1Z2luRG9jdW1lbnREdG8sIHNldHRpbmdzOiBJbXBvcnRTZXR0aW5ncyk6IEltcG9ydE92ZXJyaWRlW10ge1xyXG4gICAgY29uc3QgeyBhbGwsIHNhdmVkLCBlZmZlY3RpdmUgfSA9IHJlc29sdmVkTm9kZVByZXZpZXcoZG9jdW1lbnQsIHNldHRpbmdzKTtcclxuICAgIHJldHVybiBhbGwubWFwKCh7IG5vZGUgfSkgPT4ge1xyXG4gICAgICAgIGNvbnN0IGN1cnJlbnQgPSBzYXZlZC5nZXQobm9kZS5pZCk7XHJcbiAgICAgICAgY29uc3QgY29tbW9uTGlzdFByZWZhYiA9IHNlbGVjdGVkQ29tbW9uTGlzdChub2RlLCBjdXJyZW50KTtcclxuICAgICAgICBjb25zdCBhY3Rpb24gPSBlZmZlY3RpdmUuYWN0aW9ucy5nZXQobm9kZS5pZCkgPz8gc21hcnRBY3Rpb25Gb3JOb2RlKG5vZGUpO1xyXG4gICAgICAgIGNvbnN0IGtpbmQgPSBjdXJyZW50Py5leHBsaWNpdCA9PT0gdHJ1ZSA/IGN1cnJlbnQua2luZCA6IG5vZGUua2luZDtcclxuICAgICAgICByZXR1cm4ge1xyXG4gICAgICAgICAgICBpZDogbm9kZS5pZCxcclxuICAgICAgICAgICAgYWN0aW9uLFxyXG4gICAgICAgICAgICBraW5kLFxyXG4gICAgICAgICAgICBuaW5lU2xpY2U6IGNvbW1vbkxpc3RQcmVmYWIgJiYgYWN0aW9uID09PSAnZ2VuZXJhdGUnICYmIGtpbmQgPT09ICdjb21tb25MaXN0J1xyXG4gICAgICAgICAgICAgICAgPyBmYWxzZSA6IGN1cnJlbnQ/LmV4cGxpY2l0ID09PSB0cnVlID8gY3VycmVudC5uaW5lU2xpY2UgOiBub2RlLnBhdGNoQ2FuZGlkYXRlLFxyXG4gICAgICAgICAgICBleHBsaWNpdDogY3VycmVudD8uZXhwbGljaXQgPT09IHRydWUsXHJcbiAgICAgICAgICAgIC4uLihjdXJyZW50Py5uYW1lID8geyBuYW1lOiBjdXJyZW50Lm5hbWUgfSA6IHt9KSxcclxuICAgICAgICAgICAgLi4uKGNvbW1vbkxpc3RQcmVmYWIgPyB7IGNvbW1vbkxpc3RQcmVmYWIgfSA6IHt9KSxcclxuICAgICAgICB9O1xyXG4gICAgfSk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHN1bW1hcml6ZUltcG9ydFJlc3VsdCh2YWx1ZTogdW5rbm93bik6IFJlY29yZDxzdHJpbmcsIHVua25vd24+IHtcclxuICAgIGlmICghdmFsdWUgfHwgdHlwZW9mIHZhbHVlICE9PSAnb2JqZWN0JyB8fCBBcnJheS5pc0FycmF5KHZhbHVlKSkge1xyXG4gICAgICAgIHJldHVybiB7IGNvbXBsZXRlZDogdHJ1ZSB9O1xyXG4gICAgfVxyXG4gICAgY29uc3QgcmVzdWx0ID0gdmFsdWUgYXMgUmVjb3JkPHN0cmluZywgdW5rbm93bj47XHJcbiAgICBjb25zdCBzdW1tYXJ5OiBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPiA9IHsgY29tcGxldGVkOiB0cnVlIH07XHJcbiAgICBpZiAocmVzdWx0LnJldmlldyAmJiB0eXBlb2YgcmVzdWx0LnJldmlldyA9PT0gJ29iamVjdCcpIHN1bW1hcnkucmV2aWV3QXZhaWxhYmxlID0gdHJ1ZTtcclxuICAgIGlmICh0eXBlb2YgcmVzdWx0LmNyZWF0ZWQgPT09ICdudW1iZXInICYmIE51bWJlci5pc0Zpbml0ZShyZXN1bHQuY3JlYXRlZCkpIHN1bW1hcnkuY3JlYXRlZCA9IHJlc3VsdC5jcmVhdGVkO1xyXG4gICAgaWYgKHR5cGVvZiByZXN1bHQudXBkYXRlZCA9PT0gJ251bWJlcicgJiYgTnVtYmVyLmlzRmluaXRlKHJlc3VsdC51cGRhdGVkKSkgc3VtbWFyeS51cGRhdGVkID0gcmVzdWx0LnVwZGF0ZWQ7XHJcbiAgICBpZiAodHlwZW9mIHJlc3VsdC5wcmVmYWJVcmwgPT09ICdzdHJpbmcnKSBzdW1tYXJ5LnByZWZhYlVybCA9IHJlc3VsdC5wcmVmYWJVcmw7XHJcbiAgICBpZiAodHlwZW9mIHJlc3VsdC50ZW1wb3JhcnlSb290ID09PSAnYm9vbGVhbicpIHN1bW1hcnkudGVtcG9yYXJ5Um9vdCA9IHJlc3VsdC50ZW1wb3JhcnlSb290O1xyXG4gICAgaWYgKEFycmF5LmlzQXJyYXkocmVzdWx0Lndhcm5pbmdzKSkge1xyXG4gICAgICAgIHN1bW1hcnkud2FybmluZ3MgPSByZXN1bHQud2FybmluZ3NcclxuICAgICAgICAgICAgLmZpbHRlcigoaXRlbSk6IGl0ZW0gaXMgc3RyaW5nID0+IHR5cGVvZiBpdGVtID09PSAnc3RyaW5nJylcclxuICAgICAgICAgICAgLnNsaWNlKDAsIDEwMClcclxuICAgICAgICAgICAgLm1hcCgoaXRlbSkgPT4gaXRlbS5zbGljZSgwLCA1MTIpKTtcclxuICAgIH1cclxuICAgIHJldHVybiBzdW1tYXJ5O1xyXG59XHJcblxyXG5leHBvcnQgY2xhc3MgRmlnbWFJbXBvcnRlck1jcEFwaSB7XHJcbiAgICBwcml2YXRlIHNlc3Npb246IEFjdGl2ZU1jcERvY3VtZW50IHwgbnVsbCA9IG51bGw7XHJcbiAgICBwcml2YXRlIGFjdGl2ZUltcG9ydDogQWN0aXZlTWNwSW1wb3J0IHwgbnVsbCA9IG51bGw7XHJcbiAgICBwcml2YXRlIGltcG9ydENhbmNlbGxhdGlvblJlcXVlc3RlZCA9IGZhbHNlO1xyXG4gICAgcHJpdmF0ZSByZWFkb25seSBjb21wbGV0ZWRJbXBvcnRzID0gbmV3IE1hcDxzdHJpbmcsIENvbXBsZXRlZE1jcEltcG9ydD4oKTtcclxuICAgIHByaXZhdGUgc2V0dGluZ3NXcml0ZVF1ZXVlOiBQcm9taXNlPHZvaWQ+ID0gUHJvbWlzZS5yZXNvbHZlKCk7XHJcblxyXG4gICAgY29uc3RydWN0b3IocHJpdmF0ZSByZWFkb25seSBob3N0OiBNY3BBcGlIb3N0KSB7fVxyXG5cclxuICAgIGFzeW5jIGludm9rZShtZXRob2Q6IE1jcEJyaWRnZU1ldGhvZCwgcGFyYW1zOiB1bmtub3duLCBzaWduYWw/OiBBYm9ydFNpZ25hbCk6IFByb21pc2U8dW5rbm93bj4ge1xyXG4gICAgICAgIHN3aXRjaCAobWV0aG9kKSB7XHJcbiAgICAgICAgICAgIGNhc2UgJ2dldFN0YXR1cyc6IHJldHVybiB0aGlzLmdldFN0YXR1cygpO1xyXG4gICAgICAgICAgICBjYXNlICdmZXRjaERvY3VtZW50JzogcmV0dXJuIHRoaXMuZmV0Y2hEb2N1bWVudChwYXJhbXMpO1xyXG4gICAgICAgICAgICBjYXNlICdsaXN0Tm9kZXMnOiByZXR1cm4gdGhpcy5saXN0Tm9kZXMocGFyYW1zKTtcclxuICAgICAgICAgICAgY2FzZSAnZ2V0UHJldmlldyc6IHJldHVybiB0aGlzLmdldFByZXZpZXcocGFyYW1zKTtcclxuICAgICAgICAgICAgY2FzZSAndXBkYXRlU2V0dGluZ3MnOiByZXR1cm4gdGhpcy51cGRhdGVTZXR0aW5ncyhwYXJhbXMpO1xyXG4gICAgICAgICAgICBjYXNlICd1cGRhdGVOb2Rlcyc6IHJldHVybiB0aGlzLnVwZGF0ZU5vZGVzKHBhcmFtcyk7XHJcbiAgICAgICAgICAgIGNhc2UgJ3JlbmFtZU5vZGVzJzogcmV0dXJuIHRoaXMucmVuYW1lTm9kZXMocGFyYW1zKTtcclxuICAgICAgICAgICAgY2FzZSAnaW1wb3J0RG9jdW1lbnQnOiByZXR1cm4gdGhpcy5pbXBvcnREb2N1bWVudChwYXJhbXMsIHNpZ25hbCk7XHJcbiAgICAgICAgICAgIGNhc2UgJ2NhbmNlbEltcG9ydCc6IHJldHVybiB0aGlzLmNhbmNlbEltcG9ydChwYXJhbXMpO1xyXG4gICAgICAgICAgICBkZWZhdWx0OiB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ01FVEhPRF9OT1RfQUxMT1dFRCcsICfor6UgQnJpZGdlIOaWueazleacquW8gOaUvuOAgicpO1xyXG4gICAgICAgIH1cclxuICAgIH1cclxuXHJcbiAgICBwcml2YXRlIGFzeW5jIGdldFN0YXR1cygpOiBQcm9taXNlPHVua25vd24+IHtcclxuICAgICAgICBjb25zdCBzdGF0ZSA9IGF3YWl0IHRoaXMuaG9zdC5nZXRTdGF0ZSgpO1xyXG4gICAgICAgIGNvbnN0IHNlc3Npb25WYWxpZCA9IEJvb2xlYW4odGhpcy5zZXNzaW9uXHJcbiAgICAgICAgICAgICYmIHRoaXMuc2Vzc2lvbi5ob3N0UmV2aXNpb24gPT09IHRoaXMuaG9zdC5nZXREb2N1bWVudFJldmlzaW9uKClcclxuICAgICAgICAgICAgJiYgc3RhdGUuZG9jdW1lbnQ/LmZpbGVLZXkgPT09IHRoaXMuc2Vzc2lvbi5maWxlS2V5KTtcclxuICAgICAgICByZXR1cm4ge1xyXG4gICAgICAgICAgICBjb25uZWN0ZWQ6IHRydWUsXHJcbiAgICAgICAgICAgIHBsdWdpblZlcnNpb246IHN0YXRlLnZlcnNpb24sXHJcbiAgICAgICAgICAgIGNyZWF0b3JWZXJzaW9uOiB0aGlzLmhvc3QuY3JlYXRvclZlcnNpb24sXHJcbiAgICAgICAgICAgIHByb2plY3RQYXRoOiB0aGlzLmhvc3QucHJvamVjdFBhdGgsXHJcbiAgICAgICAgICAgIHRva2VuOiB7XHJcbiAgICAgICAgICAgICAgICBjb25maWd1cmVkOiBzdGF0ZS52YXVsdC5oYXNUb2tlbixcclxuICAgICAgICAgICAgICAgIHBlcnNpc3RlbnQ6IHN0YXRlLnZhdWx0LnBlcnNpc3RlbnQsXHJcbiAgICAgICAgICAgICAgICBiYWNrZW5kOiBzdGF0ZS52YXVsdC5iYWNrZW5kLFxyXG4gICAgICAgICAgICAgICAgLi4uKHN0YXRlLnZhdWx0Lndhcm5pbmcgPyB7IHdhcm5pbmc6IHN0YXRlLnZhdWx0Lndhcm5pbmcgfSA6IHt9KSxcclxuICAgICAgICAgICAgfSxcclxuICAgICAgICAgICAgc2V0dGluZ3M6IHB1YmxpY1NldHRpbmdzKHN0YXRlLnNldHRpbmdzKSxcclxuICAgICAgICAgICAgYnVzeTogdGhpcy5hY3RpdmVJbXBvcnQgIT09IG51bGwgfHwgdGhpcy5ob3N0LmlzSW1wb3J0QnVzeSgpLFxyXG4gICAgICAgICAgICBkb2N1bWVudDogc3RhdGUuZG9jdW1lbnQgPyB7XHJcbiAgICAgICAgICAgICAgICBmaWxlTmFtZTogc3RhdGUuZG9jdW1lbnQuZmlsZU5hbWUsXHJcbiAgICAgICAgICAgICAgICBzb3VyY2VVcmw6IHN0YXRlLmRvY3VtZW50LnNvdXJjZVVybCxcclxuICAgICAgICAgICAgICAgIG5vZGVDb3VudDogaW5kZXhUcmVlKHN0YXRlLmRvY3VtZW50LnRyZWUpLmxlbmd0aCxcclxuICAgICAgICAgICAgICAgIGRvY3VtZW50U2Vzc2lvbklkOiBzZXNzaW9uVmFsaWQgPyB0aGlzLnNlc3Npb24/LmlkIDogdW5kZWZpbmVkLFxyXG4gICAgICAgICAgICB9IDogbnVsbCxcclxuICAgICAgICB9O1xyXG4gICAgfVxyXG5cclxuICAgIHByaXZhdGUgYXN5bmMgZmV0Y2hEb2N1bWVudChwYXJhbXM6IHVua25vd24pOiBQcm9taXNlPHVua25vd24+IHtcclxuICAgICAgICBpZiAodGhpcy5hY3RpdmVJbXBvcnQgfHwgdGhpcy5ob3N0LmlzSW1wb3J0QnVzeSgpKSB7XHJcbiAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignQlVTWScsICflvZPliY3lt7LmnInmk43kvZzmraPlnKjmiafooYzvvIzor7fnrYnlvoXmiJblhYjlj5bmtojjgIInLCB0cnVlKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgY29uc3QgaW5wdXQgPSByZWNvcmQocGFyYW1zKTtcclxuICAgICAgICBjb25zdCBzb3VyY2VVcmwgPSByZXF1aXJlZFN0cmluZyhpbnB1dC5zb3VyY2VVcmwsICdzb3VyY2VVcmwnKTtcclxuICAgICAgICBjb25zdCBzdGF0ZSA9IGF3YWl0IHRoaXMuaG9zdC5nZXRTdGF0ZSgpO1xyXG4gICAgICAgIGlmICghc3RhdGUudmF1bHQuaGFzVG9rZW4pIHtcclxuICAgICAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdUT0tFTl9OT1RfQ09ORklHVVJFRCcsICflsJrmnKrphY3nva4gRmlnbWEgUGVyc29uYWwgQWNjZXNzIFRva2Vu44CCJyk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHRyeSB7XHJcbiAgICAgICAgICAgIHBhcnNlRmlnbWFTb3VyY2Uoc291cmNlVXJsKTtcclxuICAgICAgICB9IGNhdGNoIHtcclxuICAgICAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdJTlZBTElEX0ZJR01BX1NPVVJDRScsICfku4XmlK/mjIHmnInmlYjnmoQgZmlnbWEuY29tIOaWh+S7tuOAgeiuvuiuoeOAgeWOn+Wei+aIliBGaWdKYW0g6ZO+5o6l44CCJyk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IGRvY3VtZW50ID0gYXdhaXQgdGhpcy5ob3N0LmZldGNoRG9jdW1lbnQoc291cmNlVXJsKTtcclxuICAgICAgICBjb25zdCBpZCA9IHJhbmRvbUJ5dGVzKDE4KS50b1N0cmluZygnYmFzZTY0dXJsJyk7XHJcbiAgICAgICAgdGhpcy5zZXNzaW9uID0ge1xyXG4gICAgICAgICAgICBpZCxcclxuICAgICAgICAgICAgaG9zdFJldmlzaW9uOiB0aGlzLmhvc3QuZ2V0RG9jdW1lbnRSZXZpc2lvbigpLFxyXG4gICAgICAgICAgICByZXZpc2lvbjogMCxcclxuICAgICAgICAgICAgZmlsZUtleTogZG9jdW1lbnQuZmlsZUtleSxcclxuICAgICAgICAgICAgc291cmNlVXJsOiBkb2N1bWVudC5zb3VyY2VVcmwsXHJcbiAgICAgICAgICAgIHJvb3RJZHM6IG5ldyBTZXQoZG9jdW1lbnQudHJlZS5tYXAoKG5vZGUpID0+IG5vZGUuaWQpKSxcclxuICAgICAgICB9O1xyXG4gICAgICAgIHJldHVybiB7XHJcbiAgICAgICAgICAgIGRvY3VtZW50U2Vzc2lvbklkOiBpZCxcclxuICAgICAgICAgICAgZmlsZU5hbWU6IGRvY3VtZW50LmZpbGVOYW1lLFxyXG4gICAgICAgICAgICBzb3VyY2VVcmw6IGRvY3VtZW50LnNvdXJjZVVybCxcclxuICAgICAgICAgICAgbm9kZUNvdW50OiBpbmRleFRyZWUoZG9jdW1lbnQudHJlZSkubGVuZ3RoLFxyXG4gICAgICAgICAgICBmb250czogZG9jdW1lbnQuZm9udHMsXHJcbiAgICAgICAgICAgIHJvb3RzOiBkb2N1bWVudC50cmVlLm1hcCgobm9kZSkgPT4gKHtcclxuICAgICAgICAgICAgICAgIG5vZGVJZDogbm9kZS5pZCxcclxuICAgICAgICAgICAgICAgIG5hbWU6IG5vZGUubmFtZSxcclxuICAgICAgICAgICAgICAgIHR5cGU6IG5vZGUudHlwZSxcclxuICAgICAgICAgICAgICAgIHdpZHRoOiBub2RlLndpZHRoLFxyXG4gICAgICAgICAgICAgICAgaGVpZ2h0OiBub2RlLmhlaWdodCxcclxuICAgICAgICAgICAgICAgIGNoaWxkQ291bnQ6IG5vZGUuY2hpbGRyZW4ubGVuZ3RoLFxyXG4gICAgICAgICAgICB9KSksXHJcbiAgICAgICAgfTtcclxuICAgIH1cclxuXHJcbiAgICBwcml2YXRlIGFzeW5jIGN1cnJlbnREb2N1bWVudChwYXJhbXM6IFJlY29yZDxzdHJpbmcsIHVua25vd24+KTogUHJvbWlzZTx7IHNlc3Npb246IEFjdGl2ZU1jcERvY3VtZW50OyBkb2N1bWVudDogUGx1Z2luRG9jdW1lbnREdG87IHN0YXRlOiBQbHVnaW5TdGF0ZUR0byB9PiB7XHJcbiAgICAgICAgY29uc3Qgc2Vzc2lvbklkID0gcmVxdWlyZWRTdHJpbmcocGFyYW1zLmRvY3VtZW50U2Vzc2lvbklkLCAnZG9jdW1lbnRTZXNzaW9uSWQnLCAyNTYpO1xyXG4gICAgICAgIGNvbnN0IHNlc3Npb24gPSB0aGlzLnNlc3Npb247XHJcbiAgICAgICAgaWYgKCFzZXNzaW9uIHx8IHNlc3Npb24uaWQgIT09IHNlc3Npb25JZCB8fCBzZXNzaW9uLmhvc3RSZXZpc2lvbiAhPT0gdGhpcy5ob3N0LmdldERvY3VtZW50UmV2aXNpb24oKSkge1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ1NUQUxFX0RPQ1VNRU5UX1NFU1NJT04nLCAn5paH5qGj5Lya6K+d5bey5aSx5pWI77yM6K+36YeN5paw6K+75Y+WIEZpZ21hIOmTvuaOpeOAgicpO1xyXG4gICAgICAgIH1cclxuICAgICAgICBjb25zdCBzdGF0ZSA9IGF3YWl0IHRoaXMuaG9zdC5nZXRTdGF0ZSgpO1xyXG4gICAgICAgIGNvbnN0IGRvY3VtZW50ID0gc3RhdGUuZG9jdW1lbnQ7XHJcbiAgICAgICAgaWYgKCFkb2N1bWVudCB8fCBkb2N1bWVudC5maWxlS2V5ICE9PSBzZXNzaW9uLmZpbGVLZXkgfHwgZG9jdW1lbnQuc291cmNlVXJsICE9PSBzZXNzaW9uLnNvdXJjZVVybCkge1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ1NUQUxFX0RPQ1VNRU5UX1NFU1NJT04nLCAn5b2T5YmN5o+S5Lu25paH5qGj5bey5Y+Y5YyW77yM6K+36YeN5paw6K+75Y+WIEZpZ21hIOmTvuaOpeOAgicpO1xyXG4gICAgICAgIH1cclxuICAgICAgICByZXR1cm4geyBzZXNzaW9uLCBkb2N1bWVudCwgc3RhdGUgfTtcclxuICAgIH1cclxuXHJcbiAgICBwcml2YXRlIGFzeW5jIGxpc3ROb2RlcyhwYXJhbXM6IHVua25vd24pOiBQcm9taXNlPHVua25vd24+IHtcclxuICAgICAgICBjb25zdCBpbnB1dCA9IHJlY29yZChwYXJhbXMpO1xyXG4gICAgICAgIGNvbnN0IHsgc2Vzc2lvbiwgZG9jdW1lbnQsIHN0YXRlIH0gPSBhd2FpdCB0aGlzLmN1cnJlbnREb2N1bWVudChpbnB1dCk7XHJcbiAgICAgICAgY29uc3QgeyBhbGwsIHNhdmVkOiBvdmVycmlkZXMsIHByZWZlcnJlZEFjdGlvbnMsIGVmZmVjdGl2ZSB9ID0gcmVzb2x2ZWROb2RlUHJldmlldyhkb2N1bWVudCwgc3RhdGUuc2V0dGluZ3MpO1xyXG4gICAgICAgIGNvbnN0IGJ5SWQgPSBuZXcgTWFwKGFsbC5tYXAoKGl0ZW0pID0+IFtpdGVtLm5vZGUuaWQsIGl0ZW1dKSk7XHJcbiAgICAgICAgY29uc3Qgcm9vdE5vZGVJZCA9IHR5cGVvZiBpbnB1dC5yb290Tm9kZUlkID09PSAnc3RyaW5nJyAmJiBpbnB1dC5yb290Tm9kZUlkLnRyaW0oKVxyXG4gICAgICAgICAgICA/IGlucHV0LnJvb3ROb2RlSWQudHJpbSgpXHJcbiAgICAgICAgICAgIDogdW5kZWZpbmVkO1xyXG4gICAgICAgIGNvbnN0IHJvb3RJdGVtID0gcm9vdE5vZGVJZCA/IGJ5SWQuZ2V0KHJvb3ROb2RlSWQpIDogdW5kZWZpbmVkO1xyXG4gICAgICAgIGlmIChyb290Tm9kZUlkICYmICFyb290SXRlbSkgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdOT0RFX05PVF9GT1VORCcsIGDoioLngrkgJHtyb290Tm9kZUlkfSDkuI3lrZjlnKjjgIJgKTtcclxuICAgICAgICBjb25zdCBtYXhEZXB0aCA9IGJvdW5kZWRJbnRlZ2VyKGlucHV0LmRlcHRoLCA4LCAwLCAzMiwgJ2RlcHRoJyk7XHJcbiAgICAgICAgY29uc3QgbGltaXQgPSBib3VuZGVkSW50ZWdlcihpbnB1dC5saW1pdCwgNTAsIDEsIDIwMCwgJ2xpbWl0Jyk7XHJcbiAgICAgICAgY29uc3Qgc2VhcmNoID0gdHlwZW9mIGlucHV0LnNlYXJjaCA9PT0gJ3N0cmluZycgPyBpbnB1dC5zZWFyY2gudHJpbSgpLnRvTG9jYWxlTG93ZXJDYXNlKCkgOiAnJztcclxuICAgICAgICBjb25zdCB0eXBlcyA9IG9wdGlvbmFsU3RyaW5nQXJyYXkoaW5wdXQudHlwZXMsICd0eXBlcycpO1xyXG4gICAgICAgIGNvbnN0IGFjdGlvbnMgPSBvcHRpb25hbFN0cmluZ0FycmF5KGlucHV0LmFjdGlvbnMsICdhY3Rpb25zJyk7XHJcbiAgICAgICAgY29uc3Qga2luZHMgPSBvcHRpb25hbFN0cmluZ0FycmF5KGlucHV0LmtpbmRzLCAna2luZHMnKTtcclxuICAgICAgICBjb25zdCB3YXJuaW5nT25seSA9IGlucHV0Lndhcm5pbmdPbmx5ID09PSB0cnVlO1xyXG4gICAgICAgIGNvbnN0IHJvb3REZXB0aCA9IHJvb3RJdGVtPy5kZXB0aCA/PyAwO1xyXG4gICAgICAgIGNvbnN0IGRlc2NlbmRhbnRzID0gcm9vdEl0ZW1cclxuICAgICAgICAgICAgPyBuZXcgU2V0KGluZGV4VHJlZShbcm9vdEl0ZW0ubm9kZV0pLm1hcCgoaXRlbSkgPT4gaXRlbS5ub2RlLmlkKSlcclxuICAgICAgICAgICAgOiBudWxsO1xyXG4gICAgICAgIGNvbnN0IGNhbmRpZGF0ZXMgPSBhbGwuZmlsdGVyKChpdGVtKSA9PiB7XHJcbiAgICAgICAgICAgIGlmIChkZXNjZW5kYW50cyAmJiAhZGVzY2VuZGFudHMuaGFzKGl0ZW0ubm9kZS5pZCkpIHJldHVybiBmYWxzZTtcclxuICAgICAgICAgICAgaWYgKGl0ZW0uZGVwdGggLSByb290RGVwdGggPiBtYXhEZXB0aCkgcmV0dXJuIGZhbHNlO1xyXG4gICAgICAgICAgICBjb25zdCBzYXZlZCA9IG92ZXJyaWRlcy5nZXQoaXRlbS5ub2RlLmlkKTtcclxuICAgICAgICAgICAgY29uc3QgY29jb3NOYW1lID0gc2F2ZWQ/Lm5hbWUgPz8gaXRlbS5ub2RlLm5hbWU7XHJcbiAgICAgICAgICAgIGNvbnN0IGFjdGlvbiA9IGVmZmVjdGl2ZS5hY3Rpb25zLmdldChpdGVtLm5vZGUuaWQpID8/IHNtYXJ0QWN0aW9uRm9yTm9kZShpdGVtLm5vZGUpO1xyXG4gICAgICAgICAgICBjb25zdCBraW5kID0gZWZmZWN0aXZlS2luZEZvck5vZGUoXHJcbiAgICAgICAgICAgICAgICBpdGVtLm5vZGUsXHJcbiAgICAgICAgICAgICAgICBzYXZlZD8uZXhwbGljaXQgPT09IHRydWUgPyBzYXZlZC5raW5kIDogaXRlbS5ub2RlLmtpbmQsXHJcbiAgICAgICAgICAgICAgICBhY3Rpb24sXHJcbiAgICAgICAgICAgICAgICBzZWxlY3RlZENvbW1vbkxpc3QoaXRlbS5ub2RlLCBzYXZlZCkgJiYgYWN0aW9uID09PSAnZ2VuZXJhdGUnXHJcbiAgICAgICAgICAgICAgICAgICAgJiYgKHNhdmVkPy5leHBsaWNpdCA9PT0gdHJ1ZSA/IHNhdmVkLmtpbmQgOiBpdGVtLm5vZGUua2luZCkgPT09ICdjb21tb25MaXN0J1xyXG4gICAgICAgICAgICAgICAgICAgID8gZmFsc2UgOiBzYXZlZD8uZXhwbGljaXQgPT09IHRydWUgPyBzYXZlZC5uaW5lU2xpY2UgOiBpdGVtLm5vZGUucGF0Y2hDYW5kaWRhdGUsXHJcbiAgICAgICAgICAgICk7XHJcbiAgICAgICAgICAgIGlmIChzZWFyY2ggJiYgIWAke2l0ZW0ubm9kZS5uYW1lfVxcbiR7Y29jb3NOYW1lfVxcbiR7aXRlbS5wYXRoLmpvaW4oJy8nKX1gLnRvTG9jYWxlTG93ZXJDYXNlKCkuaW5jbHVkZXMoc2VhcmNoKSkgcmV0dXJuIGZhbHNlO1xyXG4gICAgICAgICAgICBpZiAodHlwZXMgJiYgIXR5cGVzLmluY2x1ZGVzKGl0ZW0ubm9kZS50eXBlKSkgcmV0dXJuIGZhbHNlO1xyXG4gICAgICAgICAgICBpZiAoYWN0aW9ucyAmJiAhYWN0aW9ucy5pbmNsdWRlcyhhY3Rpb24pKSByZXR1cm4gZmFsc2U7XHJcbiAgICAgICAgICAgIGlmIChraW5kcyAmJiAha2luZHMuaW5jbHVkZXMoa2luZCkpIHJldHVybiBmYWxzZTtcclxuICAgICAgICAgICAgaWYgKHdhcm5pbmdPbmx5ICYmICFpdGVtLm5vZGUud2FybmluZykgcmV0dXJuIGZhbHNlO1xyXG4gICAgICAgICAgICByZXR1cm4gdHJ1ZTtcclxuICAgICAgICB9KTtcclxuICAgICAgICBjb25zdCBxdWVyeUhhc2ggPSBzdGFibGVIYXNoKHtcclxuICAgICAgICAgICAgcm9vdE5vZGVJZDogcm9vdE5vZGVJZCA/PyBudWxsLFxyXG4gICAgICAgICAgICBzZWFyY2gsXHJcbiAgICAgICAgICAgIHR5cGVzOiB0eXBlcyA/IFsuLi50eXBlc10uc29ydCgpIDogbnVsbCxcclxuICAgICAgICAgICAgYWN0aW9uczogYWN0aW9ucyA/IFsuLi5hY3Rpb25zXS5zb3J0KCkgOiBudWxsLFxyXG4gICAgICAgICAgICBraW5kczoga2luZHMgPyBbLi4ua2luZHNdLnNvcnQoKSA6IG51bGwsXHJcbiAgICAgICAgICAgIHdhcm5pbmdPbmx5LFxyXG4gICAgICAgICAgICBpbXBvcnRIaWRkZW5MYXllcnM6IHN0YXRlLnNldHRpbmdzLmltcG9ydEhpZGRlbkxheWVycyAhPT0gZmFsc2UsXHJcbiAgICAgICAgICAgIGRlcHRoOiBtYXhEZXB0aCxcclxuICAgICAgICAgICAgbGltaXQsXHJcbiAgICAgICAgICAgIG92ZXJyaWRlczogWy4uLmRvY3VtZW50Lm5vZGVPdmVycmlkZXNdXHJcbiAgICAgICAgICAgICAgICAuc29ydCgobGVmdCwgcmlnaHQpID0+IGxlZnQuaWQubG9jYWxlQ29tcGFyZShyaWdodC5pZCkpXHJcbiAgICAgICAgICAgICAgICAubWFwKChpdGVtKSA9PiAoe1xyXG4gICAgICAgICAgICAgICAgICAgIGlkOiBpdGVtLmlkLFxyXG4gICAgICAgICAgICAgICAgICAgIGFjdGlvbjogaXRlbS5hY3Rpb24sXHJcbiAgICAgICAgICAgICAgICAgICAga2luZDogaXRlbS5raW5kLFxyXG4gICAgICAgICAgICAgICAgICAgIG5pbmVTbGljZTogaXRlbS5uaW5lU2xpY2UsXHJcbiAgICAgICAgICAgICAgICAgICAgZXhwbGljaXQ6IGl0ZW0uZXhwbGljaXQgPT09IHRydWUsXHJcbiAgICAgICAgICAgICAgICAgICAgbmFtZTogaXRlbS5uYW1lID8/IG51bGwsXHJcbiAgICAgICAgICAgICAgICAgICAgY29tbW9uTGlzdFByZWZhYjogaXRlbS5jb21tb25MaXN0UHJlZmFiID8/IG51bGwsXHJcbiAgICAgICAgICAgICAgICB9KSksXHJcbiAgICAgICAgfSk7XHJcbiAgICAgICAgY29uc3Qgb2Zmc2V0ID0gZGVjb2RlQ3Vyc29yKGlucHV0LmN1cnNvciwgc2Vzc2lvbi5pZCwgc2Vzc2lvbi5yZXZpc2lvbiwgcXVlcnlIYXNoKTtcclxuICAgICAgICBjb25zdCBwYWdlID0gY2FuZGlkYXRlcy5zbGljZShvZmZzZXQsIG9mZnNldCArIGxpbWl0KTtcclxuICAgICAgICBjb25zdCBub2RlcyA9IHBhZ2UubWFwKChpdGVtKSA9PiB7XHJcbiAgICAgICAgICAgIGNvbnN0IHNhdmVkID0gb3ZlcnJpZGVzLmdldChpdGVtLm5vZGUuaWQpO1xyXG4gICAgICAgICAgICBjb25zdCBwcmVmZXJyZWRBY3Rpb24gPSBwcmVmZXJyZWRBY3Rpb25zLmdldChpdGVtLm5vZGUuaWQpID8/IHNtYXJ0QWN0aW9uRm9yTm9kZShpdGVtLm5vZGUpO1xyXG4gICAgICAgICAgICBjb25zdCBhY3Rpb24gPSBlZmZlY3RpdmUuYWN0aW9ucy5nZXQoaXRlbS5ub2RlLmlkKSA/PyBwcmVmZXJyZWRBY3Rpb247XHJcbiAgICAgICAgICAgIGNvbnN0IGNvbW1vbkxpc3RQcmVmYWIgPSBzZWxlY3RlZENvbW1vbkxpc3QoaXRlbS5ub2RlLCBzYXZlZCk7XHJcbiAgICAgICAgICAgIGNvbnN0IGNvbmZpZ3VyZWRLaW5kID0gc2F2ZWQ/LmV4cGxpY2l0ID09PSB0cnVlID8gc2F2ZWQua2luZCA6IGl0ZW0ubm9kZS5raW5kO1xyXG4gICAgICAgICAgICBjb25zdCBuaW5lU2xpY2UgPSBjb21tb25MaXN0UHJlZmFiICYmIGFjdGlvbiA9PT0gJ2dlbmVyYXRlJyAmJiBjb25maWd1cmVkS2luZCA9PT0gJ2NvbW1vbkxpc3QnXHJcbiAgICAgICAgICAgICAgICA/IGZhbHNlIDogc2F2ZWQ/LmV4cGxpY2l0ID09PSB0cnVlID8gc2F2ZWQubmluZVNsaWNlIDogaXRlbS5ub2RlLnBhdGNoQ2FuZGlkYXRlO1xyXG4gICAgICAgICAgICByZXR1cm4ge1xyXG4gICAgICAgICAgICAgICAgbm9kZUlkOiBpdGVtLm5vZGUuaWQsXHJcbiAgICAgICAgICAgICAgICBwYXJlbnROb2RlSWQ6IGl0ZW0ucGFyZW50Tm9kZUlkLFxyXG4gICAgICAgICAgICAgICAgZGVwdGg6IGl0ZW0uZGVwdGggLSByb290RGVwdGgsXHJcbiAgICAgICAgICAgICAgICBwYXRoOiBpdGVtLnBhdGguam9pbignLycpLFxyXG4gICAgICAgICAgICAgICAgZmlnbWFOYW1lOiBpdGVtLm5vZGUubmFtZSxcclxuICAgICAgICAgICAgICAgIGNvY29zTmFtZTogc2F2ZWQ/Lm5hbWUgPz8gaXRlbS5ub2RlLm5hbWUsXHJcbiAgICAgICAgICAgICAgICByZW5hbWVkOiBCb29sZWFuKHNhdmVkPy5uYW1lICYmIHNhdmVkLm5hbWUgIT09IGl0ZW0ubm9kZS5uYW1lKSxcclxuICAgICAgICAgICAgICAgIHR5cGU6IGl0ZW0ubm9kZS50eXBlLFxyXG4gICAgICAgICAgICAgICAgdmlzaWJsZTogaXRlbS5ub2RlLnZpc2libGUsXHJcbiAgICAgICAgICAgICAgICB3aWR0aDogaXRlbS5ub2RlLndpZHRoLFxyXG4gICAgICAgICAgICAgICAgaGVpZ2h0OiBpdGVtLm5vZGUuaGVpZ2h0LFxyXG4gICAgICAgICAgICAgICAgY2hpbGRDb3VudDogaXRlbS5ub2RlLmNoaWxkcmVuLmxlbmd0aCxcclxuICAgICAgICAgICAgICAgIHByZWZlcnJlZEFjdGlvbixcclxuICAgICAgICAgICAgICAgIGFjdGlvbixcclxuICAgICAgICAgICAgICAgIGtpbmQ6IGVmZmVjdGl2ZUtpbmRGb3JOb2RlKFxyXG4gICAgICAgICAgICAgICAgICAgIGl0ZW0ubm9kZSxcclxuICAgICAgICAgICAgICAgICAgICBzYXZlZD8uZXhwbGljaXQgPT09IHRydWUgPyBzYXZlZC5raW5kIDogaXRlbS5ub2RlLmtpbmQsXHJcbiAgICAgICAgICAgICAgICAgICAgYWN0aW9uLFxyXG4gICAgICAgICAgICAgICAgICAgIG5pbmVTbGljZSxcclxuICAgICAgICAgICAgICAgICksXHJcbiAgICAgICAgICAgICAgICBuaW5lU2xpY2UsXHJcbiAgICAgICAgICAgICAgICBleHBsaWNpdDogc2F2ZWQ/LmV4cGxpY2l0ID09PSB0cnVlLFxyXG4gICAgICAgICAgICAgICAgc3VwcHJlc3NlZDogZWZmZWN0aXZlLnN1cHByZXNzZWQuaGFzKGl0ZW0ubm9kZS5pZCksXHJcbiAgICAgICAgICAgICAgICBwYXRjaENhbmRpZGF0ZTogaXRlbS5ub2RlLnBhdGNoQ2FuZGlkYXRlLFxyXG4gICAgICAgICAgICAgICAgc2xpY2VNb2RlOiBpdGVtLm5vZGUuc2xpY2VNb2RlLFxyXG4gICAgICAgICAgICAgICAgcmVhc29uOiBzYXZlZD8uZXhwbGljaXQgPT09IHRydWUgPyAndXNlci1vdmVycmlkZScgOiBpdGVtLm5vZGUucmVhc29uLFxyXG4gICAgICAgICAgICAgICAgZm9sZDogc2F2ZWQ/LmV4cGxpY2l0ID09PSB0cnVlIHx8IEJvb2xlYW4oc2F2ZWQ/Lm5hbWUpID8gdW5kZWZpbmVkIDogaXRlbS5ub2RlLmZvbGQsXHJcbiAgICAgICAgICAgICAgICB3YXJuaW5nOiBpdGVtLm5vZGUud2FybmluZyxcclxuICAgICAgICAgICAgICAgIC4uLihjb21tb25MaXN0UHJlZmFiID8geyBjb21tb25MaXN0UHJlZmFiIH0gOiB7fSksXHJcbiAgICAgICAgICAgIH07XHJcbiAgICAgICAgfSk7XHJcbiAgICAgICAgY29uc3QgbmV4dE9mZnNldCA9IG9mZnNldCArIHBhZ2UubGVuZ3RoO1xyXG4gICAgICAgIHJldHVybiB7XHJcbiAgICAgICAgICAgIHRvdGFsQ291bnQ6IGNhbmRpZGF0ZXMubGVuZ3RoLFxyXG4gICAgICAgICAgICBjb3VudDogbm9kZXMubGVuZ3RoLFxyXG4gICAgICAgICAgICBub2RlcyxcclxuICAgICAgICAgICAgaGFzTW9yZTogbmV4dE9mZnNldCA8IGNhbmRpZGF0ZXMubGVuZ3RoLFxyXG4gICAgICAgICAgICBuZXh0Q3Vyc29yOiBuZXh0T2Zmc2V0IDwgY2FuZGlkYXRlcy5sZW5ndGhcclxuICAgICAgICAgICAgICAgID8gZW5jb2RlQ3Vyc29yKHNlc3Npb24uaWQsIHNlc3Npb24ucmV2aXNpb24sIG5leHRPZmZzZXQsIHF1ZXJ5SGFzaClcclxuICAgICAgICAgICAgICAgIDogdW5kZWZpbmVkLFxyXG4gICAgICAgIH07XHJcbiAgICB9XHJcblxyXG4gICAgcHJpdmF0ZSBhc3luYyBnZXRQcmV2aWV3KHBhcmFtczogdW5rbm93bik6IFByb21pc2U8dW5rbm93bj4ge1xyXG4gICAgICAgIGlmICh0aGlzLmFjdGl2ZUltcG9ydCB8fCB0aGlzLmhvc3QuaXNJbXBvcnRCdXN5KCkpIHtcclxuICAgICAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdCVVNZJywgJ+W9k+WJjeW3suacieaTjeS9nOato+WcqOaJp+ihjO+8jOivt+etieW+heaIluWFiOWPlua2iOOAgicsIHRydWUpO1xyXG4gICAgICAgIH1cclxuICAgICAgICBjb25zdCBpbnB1dCA9IHJlY29yZChwYXJhbXMpO1xyXG4gICAgICAgIGNvbnN0IHsgZG9jdW1lbnQgfSA9IGF3YWl0IHRoaXMuY3VycmVudERvY3VtZW50KGlucHV0KTtcclxuICAgICAgICBjb25zdCBub2RlSWQgPSByZXF1aXJlZFN0cmluZyhpbnB1dC5ub2RlSWQsICdub2RlSWQnLCAyNTYpO1xyXG4gICAgICAgIGlmICghaW5kZXhUcmVlKGRvY3VtZW50LnRyZWUpLnNvbWUoKGl0ZW0pID0+IGl0ZW0ubm9kZS5pZCA9PT0gbm9kZUlkKSkge1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ05PREVfTk9UX0ZPVU5EJywgYOiKgueCuSAke25vZGVJZH0g5LiN5a2Y5Zyo44CCYCk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHJldHVybiB0aGlzLmhvc3QuZ2V0UHJldmlldyhub2RlSWQpO1xyXG4gICAgfVxyXG5cclxuICAgIHByaXZhdGUgYnVpbGRTZXR0aW5ncyhcclxuICAgICAgICBkb2N1bWVudDogUGx1Z2luRG9jdW1lbnREdG8sXHJcbiAgICAgICAgc3RhdGU6IFBsdWdpblN0YXRlRHRvLFxyXG4gICAgICAgIHZhbHVlOiB1bmtub3duLFxyXG4gICAgKTogeyBwYXRjaDogUGFydGlhbDxJbXBvcnRTZXR0aW5ncz47IHNldHRpbmdzOiBJbXBvcnRTZXR0aW5ncyB9IHtcclxuICAgICAgICBjb25zdCBwYXRjaCA9IHJlY29yZCh2YWx1ZSk7XHJcbiAgICAgICAgY29uc3QgYWxsb3dlZEtleXMgPSBuZXcgU2V0KFtcclxuICAgICAgICAgICAgJ2Fzc2V0Rm9sZGVyJyxcclxuICAgICAgICAgICAgJ3ByZWZhYkZvbGRlcicsXHJcbiAgICAgICAgICAgICdzY2FsZScsXHJcbiAgICAgICAgICAgICd1cGRhdGVFeGlzdGluZycsXHJcbiAgICAgICAgICAgICdyZWZyZXNoQXNzZXRzJyxcclxuICAgICAgICAgICAgJ2F1dG9TYXZlJyxcclxuICAgICAgICAgICAgJ2ltcG9ydEhpZGRlbkxheWVycycsXHJcbiAgICAgICAgICAgICdmb250TWFwJyxcclxuICAgICAgICBdKTtcclxuICAgICAgICBjb25zdCBrZXlzID0gT2JqZWN0LmtleXMocGF0Y2gpO1xyXG4gICAgICAgIGlmICgha2V5cy5sZW5ndGggfHwga2V5cy5zb21lKChrZXkpID0+ICFhbGxvd2VkS2V5cy5oYXMoa2V5KSkpIHtcclxuICAgICAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdJTlZBTElEX1NFVFRJTkdTJywgJ3NldHRpbmdzIOW/hemhu+WMheWQq+iHs+WwkeS4gOS4quWPl+aUr+aMgeeahOiuvue9ruWtl+auteOAgicpO1xyXG4gICAgICAgIH1cclxuICAgICAgICBjb25zdCBub3JtYWxpemVkOiBQYXJ0aWFsPEltcG9ydFNldHRpbmdzPiA9IHsgc291cmNlVXJsOiBkb2N1bWVudC5zb3VyY2VVcmwgfTtcclxuICAgICAgICBjb25zdCBzZXR0aW5nczogSW1wb3J0U2V0dGluZ3MgPSB7XHJcbiAgICAgICAgICAgIC4uLnN0YXRlLnNldHRpbmdzLFxyXG4gICAgICAgICAgICBzb3VyY2VVcmw6IGRvY3VtZW50LnNvdXJjZVVybCxcclxuICAgICAgICB9O1xyXG4gICAgICAgIGlmIChwYXRjaC5hc3NldEZvbGRlciAhPT0gdW5kZWZpbmVkKSB7XHJcbiAgICAgICAgICAgIHNldHRpbmdzLmFzc2V0Rm9sZGVyID0gc2FmZVJlbGF0aXZlQXNzZXRGb2xkZXIocGF0Y2guYXNzZXRGb2xkZXIsICdhc3NldEZvbGRlcicpO1xyXG4gICAgICAgICAgICBub3JtYWxpemVkLmFzc2V0Rm9sZGVyID0gc2V0dGluZ3MuYXNzZXRGb2xkZXI7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGlmIChwYXRjaC5wcmVmYWJGb2xkZXIgIT09IHVuZGVmaW5lZCkge1xyXG4gICAgICAgICAgICBzZXR0aW5ncy5wcmVmYWJGb2xkZXIgPSBzYWZlUmVsYXRpdmVBc3NldEZvbGRlcihwYXRjaC5wcmVmYWJGb2xkZXIsICdwcmVmYWJGb2xkZXInKTtcclxuICAgICAgICAgICAgbm9ybWFsaXplZC5wcmVmYWJGb2xkZXIgPSBzZXR0aW5ncy5wcmVmYWJGb2xkZXI7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGlmIChwYXRjaC5zY2FsZSAhPT0gdW5kZWZpbmVkKSB7XHJcbiAgICAgICAgICAgIGlmICh0eXBlb2YgcGF0Y2guc2NhbGUgIT09ICdudW1iZXInIHx8ICFOdW1iZXIuaXNGaW5pdGUocGF0Y2guc2NhbGUpIHx8IHBhdGNoLnNjYWxlIDwgMC4yNSB8fCBwYXRjaC5zY2FsZSA+IDQpIHtcclxuICAgICAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9TRVRUSU5HUycsICdzY2FsZSDlv4XpobvmmK8gMC4yNeKAkzQg5LmL6Ze055qE5pWw5a2X44CCJyk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgc2V0dGluZ3Muc2NhbGUgPSBwYXRjaC5zY2FsZTtcclxuICAgICAgICAgICAgbm9ybWFsaXplZC5zY2FsZSA9IHBhdGNoLnNjYWxlO1xyXG4gICAgICAgIH1cclxuICAgICAgICBmb3IgKGNvbnN0IGtleSBvZiBbJ3VwZGF0ZUV4aXN0aW5nJywgJ3JlZnJlc2hBc3NldHMnLCAnYXV0b1NhdmUnLCAnaW1wb3J0SGlkZGVuTGF5ZXJzJ10gYXMgY29uc3QpIHtcclxuICAgICAgICAgICAgaWYgKHBhdGNoW2tleV0gIT09IHVuZGVmaW5lZCkge1xyXG4gICAgICAgICAgICAgICAgaWYgKHR5cGVvZiBwYXRjaFtrZXldICE9PSAnYm9vbGVhbicpIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9TRVRUSU5HUycsIGAke2tleX0g5b+F6aG75piv5biD5bCU5YC844CCYCk7XHJcbiAgICAgICAgICAgICAgICBzZXR0aW5nc1trZXldID0gcGF0Y2hba2V5XTtcclxuICAgICAgICAgICAgICAgIG5vcm1hbGl6ZWRba2V5XSA9IHBhdGNoW2tleV07XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICB9XHJcbiAgICAgICAgaWYgKHBhdGNoLmZvbnRNYXAgIT09IHVuZGVmaW5lZCkge1xyXG4gICAgICAgICAgICBpZiAoIXBhdGNoLmZvbnRNYXAgfHwgdHlwZW9mIHBhdGNoLmZvbnRNYXAgIT09ICdvYmplY3QnIHx8IEFycmF5LmlzQXJyYXkocGF0Y2guZm9udE1hcCkpIHtcclxuICAgICAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9TRVRUSU5HUycsICdmb250TWFwIOW/hemhu+aYr+WvueixoeOAgicpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGNvbnN0IGZvbnRNYXA6IFJlY29yZDxzdHJpbmcsIHN0cmluZz4gPSB7fTtcclxuICAgICAgICAgICAgZm9yIChjb25zdCBbZm9udCwgdXJsXSBvZiBPYmplY3QuZW50cmllcyhwYXRjaC5mb250TWFwIGFzIFJlY29yZDxzdHJpbmcsIHVua25vd24+KSkge1xyXG4gICAgICAgICAgICAgICAgaWYgKCFmb250LnRyaW0oKSB8fCB0eXBlb2YgdXJsICE9PSAnc3RyaW5nJyB8fCAodXJsICYmICF1cmwuc3RhcnRzV2l0aCgnZGI6Ly9hc3NldHMvJykpKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdJTlZBTElEX1NFVFRJTkdTJywgJ2ZvbnRNYXAg5Y+q6IO95byV55SoIGRiOi8vYXNzZXRzIOS4i+eahOWtl+S9k+i1hOa6kOOAgicpO1xyXG4gICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAgICAgZm9udE1hcFtmb250LnRyaW0oKV0gPSB1cmwudHJpbSgpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIHNldHRpbmdzLmZvbnRNYXAgPSBmb250TWFwO1xyXG4gICAgICAgICAgICBub3JtYWxpemVkLmZvbnRNYXAgPSBmb250TWFwO1xyXG4gICAgICAgIH1cclxuICAgICAgICByZXR1cm4geyBwYXRjaDogbm9ybWFsaXplZCwgc2V0dGluZ3MgfTtcclxuICAgIH1cclxuXHJcbiAgICBwcml2YXRlIGFwcGx5U2V0dGluZ3MocGFyYW1zOiB1bmtub3duLCBpbmNyZW1lbnRSZXZpc2lvbiA9IHRydWUpOiBQcm9taXNlPEltcG9ydFNldHRpbmdzPiB7XHJcbiAgICAgICAgY29uc3QgaW5wdXQgPSByZWNvcmQocGFyYW1zKTtcclxuICAgICAgICBjb25zdCBvcGVyYXRpb24gPSBhc3luYyAoKSA9PiB7XHJcbiAgICAgICAgICAgIGNvbnN0IHsgc2Vzc2lvbiwgZG9jdW1lbnQsIHN0YXRlIH0gPSBhd2FpdCB0aGlzLmN1cnJlbnREb2N1bWVudChpbnB1dCk7XHJcbiAgICAgICAgICAgIGNvbnN0IGJ1aWx0ID0gdGhpcy5idWlsZFNldHRpbmdzKGRvY3VtZW50LCBzdGF0ZSwgaW5wdXQuc2V0dGluZ3MpO1xyXG4gICAgICAgICAgICBjb25zdCBzYXZlZCA9IHRoaXMuaG9zdC5wYXRjaFNldHRpbmdzXHJcbiAgICAgICAgICAgICAgICA/IGF3YWl0IHRoaXMuaG9zdC5wYXRjaFNldHRpbmdzKGJ1aWx0LnBhdGNoKVxyXG4gICAgICAgICAgICAgICAgOiBhd2FpdCB0aGlzLmhvc3Quc2F2ZVNldHRpbmdzKGJ1aWx0LnNldHRpbmdzKTtcclxuICAgICAgICAgICAgaWYgKGluY3JlbWVudFJldmlzaW9uKSBzZXNzaW9uLnJldmlzaW9uICs9IDE7XHJcbiAgICAgICAgICAgIHJldHVybiBzYXZlZDtcclxuICAgICAgICB9O1xyXG4gICAgICAgIGNvbnN0IHJlc3VsdCA9IHRoaXMuc2V0dGluZ3NXcml0ZVF1ZXVlLnRoZW4ob3BlcmF0aW9uKTtcclxuICAgICAgICB0aGlzLnNldHRpbmdzV3JpdGVRdWV1ZSA9IHJlc3VsdC50aGVuKCgpID0+IHVuZGVmaW5lZCwgKCkgPT4gdW5kZWZpbmVkKTtcclxuICAgICAgICByZXR1cm4gcmVzdWx0O1xyXG4gICAgfVxyXG5cclxuICAgIHByaXZhdGUgYXN5bmMgdXBkYXRlU2V0dGluZ3MocGFyYW1zOiB1bmtub3duKTogUHJvbWlzZTx1bmtub3duPiB7XHJcbiAgICAgICAgaWYgKHRoaXMuYWN0aXZlSW1wb3J0IHx8IHRoaXMuaG9zdC5pc0ltcG9ydEJ1c3koKSkge1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ0JVU1knLCAn5a+85YWl5omn6KGM5pyf6Ze05LiN6IO95L+u5pS56K6+572u44CCJywgdHJ1ZSk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHJldHVybiBwdWJsaWNTZXR0aW5ncyhhd2FpdCB0aGlzLmFwcGx5U2V0dGluZ3MocGFyYW1zKSk7XHJcbiAgICB9XHJcblxyXG4gICAgcHJpdmF0ZSBhc3luYyByZW5hbWVOb2RlcyhwYXJhbXM6IHVua25vd24pOiBQcm9taXNlPHVua25vd24+IHtcclxuICAgICAgICBpZiAodGhpcy5hY3RpdmVJbXBvcnQgfHwgdGhpcy5ob3N0LmlzSW1wb3J0QnVzeSgpKSB7XHJcbiAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignQlVTWScsICflr7zlhaXmiafooYzmnJ/pl7TkuI3og73kv67mlLnoioLngrnlkI3np7DjgIInLCB0cnVlKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgY29uc3QgaW5wdXQgPSByZWNvcmQocGFyYW1zKTtcclxuICAgICAgICBjb25zdCB7IHNlc3Npb24sIGRvY3VtZW50IH0gPSBhd2FpdCB0aGlzLmN1cnJlbnREb2N1bWVudChpbnB1dCk7XHJcbiAgICAgICAgaWYgKCFBcnJheS5pc0FycmF5KGlucHV0LnJlbmFtZXMpIHx8ICFpbnB1dC5yZW5hbWVzLmxlbmd0aCB8fCBpbnB1dC5yZW5hbWVzLmxlbmd0aCA+IDUwMCkge1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ0lOVkFMSURfUkVRVUVTVCcsICdyZW5hbWVzIOW/hemhu+WMheWQqyAx4oCTNTAwIOS4quaUueWQjemhueOAgicpO1xyXG4gICAgICAgIH1cclxuICAgICAgICBjb25zdCBhbGxvd1Jvb3RSZW5hbWUgPSBpbnB1dC5hbGxvd1Jvb3RSZW5hbWUgPT09IHRydWU7XHJcbiAgICAgICAgY29uc3QgYWxsID0gaW5kZXhUcmVlKGRvY3VtZW50LnRyZWUpO1xyXG4gICAgICAgIGNvbnN0IGJ5SWQgPSBuZXcgTWFwKGFsbC5tYXAoKGl0ZW0pID0+IFtpdGVtLm5vZGUuaWQsIGl0ZW0ubm9kZV0pKTtcclxuICAgICAgICBjb25zdCBzYXZlZCA9IG92ZXJyaWRlTWFwKGRvY3VtZW50KTtcclxuICAgICAgICBjb25zdCBzZWVuID0gbmV3IFNldDxzdHJpbmc+KCk7XHJcbiAgICAgICAgY29uc3QgdmFsdWVzOiBJbXBvcnRPdmVycmlkZVtdID0gW107XHJcbiAgICAgICAgY29uc3QgcGF0Y2hlczogTWNwTm9kZU5hbWVQYXRjaFtdID0gW107XHJcbiAgICAgICAgY29uc3QgdXBkYXRlZDogQXJyYXk8UmVjb3JkPHN0cmluZywgdW5rbm93bj4+ID0gW107XHJcbiAgICAgICAgZm9yIChjb25zdCByYXcgb2YgaW5wdXQucmVuYW1lcykge1xyXG4gICAgICAgICAgICBjb25zdCBpdGVtID0gcmVjb3JkKHJhdyk7XHJcbiAgICAgICAgICAgIGNvbnN0IG5vZGVJZCA9IHJlcXVpcmVkU3RyaW5nKGl0ZW0ubm9kZUlkLCAnbm9kZUlkJywgMjU2KTtcclxuICAgICAgICAgICAgaWYgKHNlZW4uaGFzKG5vZGVJZCkpIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9SRVFVRVNUJywgYOiKgueCuSAke25vZGVJZH0g6YeN5aSN5Ye6546w44CCYCk7XHJcbiAgICAgICAgICAgIHNlZW4uYWRkKG5vZGVJZCk7XHJcbiAgICAgICAgICAgIGNvbnN0IG5vZGUgPSBieUlkLmdldChub2RlSWQpO1xyXG4gICAgICAgICAgICBpZiAoIW5vZGUpIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignTk9ERV9OT1RfRk9VTkQnLCBg6IqC54K5ICR7bm9kZUlkfSDkuI3lrZjlnKjjgIJgKTtcclxuICAgICAgICAgICAgaWYgKHNlc3Npb24ucm9vdElkcy5oYXMobm9kZUlkKSAmJiAhYWxsb3dSb290UmVuYW1lKSB7XHJcbiAgICAgICAgICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoXHJcbiAgICAgICAgICAgICAgICAgICAgJ1JPT1RfUkVOQU1FX1JFUVVJUkVTX0NPTkZJUk1BVElPTicsXHJcbiAgICAgICAgICAgICAgICAgICAgYOiKgueCuSAke25vZGVJZH0g5piv5a+85YWl5qC577yb5pS55ZCN5Lya5pS55Y+Y6ZO+5o6lIEZyYW1lIOeahCBQcmVmYWIg5paH5Lu25ZCN77yM6K+36K6+572uIGFsbG93Um9vdFJlbmFtZT10cnVlIOaYjuehruehruiupOOAgmAsXHJcbiAgICAgICAgICAgICAgICApO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGNvbnN0IGN1cnJlbnQgPSB7IC4uLihzYXZlZC5nZXQobm9kZUlkKSA/PyBkZWZhdWx0T3ZlcnJpZGUobm9kZSkpIH07XHJcbiAgICAgICAgICAgIGxldCBjb2Nvc05hbWUgPSBub2RlLm5hbWU7XHJcbiAgICAgICAgICAgIGlmIChpdGVtLm5hbWUgPT09IG51bGwpIHtcclxuICAgICAgICAgICAgICAgIGRlbGV0ZSBjdXJyZW50Lm5hbWU7XHJcbiAgICAgICAgICAgICAgICBwYXRjaGVzLnB1c2goeyBpZDogbm9kZUlkLCBuYW1lOiBudWxsLCBmYWxsYmFjazogY3VycmVudCB9KTtcclxuICAgICAgICAgICAgfSBlbHNlIHtcclxuICAgICAgICAgICAgICAgIGNvbnN0IG5hbWUgPSBzYW5pdGl6ZU5vZGVOYW1lKGl0ZW0ubmFtZSk7XHJcbiAgICAgICAgICAgICAgICBpZiAoIW5hbWUpIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9OT0RFX05BTUUnLCBg6IqC54K5ICR7bm9kZUlkfSDnmoTlkI3np7DmuIXmtJflkI7kuLrnqbrjgIJgKTtcclxuICAgICAgICAgICAgICAgIGN1cnJlbnQubmFtZSA9IG5hbWU7XHJcbiAgICAgICAgICAgICAgICBjb2Nvc05hbWUgPSBuYW1lO1xyXG4gICAgICAgICAgICAgICAgcGF0Y2hlcy5wdXNoKHsgaWQ6IG5vZGVJZCwgbmFtZSwgZmFsbGJhY2s6IGN1cnJlbnQgfSk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgdmFsdWVzLnB1c2goY3VycmVudCk7XHJcbiAgICAgICAgICAgIHVwZGF0ZWQucHVzaCh7XHJcbiAgICAgICAgICAgICAgICBub2RlSWQsXHJcbiAgICAgICAgICAgICAgICBmaWdtYU5hbWU6IG5vZGUubmFtZSxcclxuICAgICAgICAgICAgICAgIGNvY29zTmFtZSxcclxuICAgICAgICAgICAgICAgIHJlc2V0OiBpdGVtLm5hbWUgPT09IG51bGwsXHJcbiAgICAgICAgICAgICAgICB3YXJuaW5nOiBzZXNzaW9uLnJvb3RJZHMuaGFzKG5vZGVJZClcclxuICAgICAgICAgICAgICAgICAgICA/ICfmoLnoioLngrnmlLnlkI3kvJrmlLnlj5jpk77mjqUgRnJhbWUg55qEIFByZWZhYiDmlofku7blkI3jgIInXHJcbiAgICAgICAgICAgICAgICAgICAgOiAn5pS55ZCN6IqC54K55Lya5L+d55WZ5Li654us56uLIENvY29zIOiKgueCue+8jOWPr+iDvemYu+atouinhuinieWMheijheWxguaKmOWPoOOAgicsXHJcbiAgICAgICAgICAgIH0pO1xyXG4gICAgICAgIH1cclxuICAgICAgICBpZiAodGhpcy5ob3N0LnBhdGNoTm9kZU5hbWVzKSB7XHJcbiAgICAgICAgICAgIGF3YWl0IHRoaXMuaG9zdC5wYXRjaE5vZGVOYW1lcyhkb2N1bWVudC5maWxlS2V5LCBwYXRjaGVzKTtcclxuICAgICAgICB9IGVsc2Uge1xyXG4gICAgICAgICAgICBhd2FpdCB0aGlzLmhvc3Quc2F2ZU5vZGVPdmVycmlkZXMoZG9jdW1lbnQuZmlsZUtleSwgdmFsdWVzLCBbLi4uc2Vlbl0pO1xyXG4gICAgICAgIH1cclxuICAgICAgICBzZXNzaW9uLnJldmlzaW9uICs9IDE7XHJcbiAgICAgICAgcmV0dXJuIHsgdXBkYXRlZCB9O1xyXG4gICAgfVxyXG5cclxuICAgIHByaXZhdGUgYXN5bmMgdXBkYXRlTm9kZXMocGFyYW1zOiB1bmtub3duKTogUHJvbWlzZTx1bmtub3duPiB7XHJcbiAgICAgICAgaWYgKHRoaXMuYWN0aXZlSW1wb3J0IHx8IHRoaXMuaG9zdC5pc0ltcG9ydEJ1c3koKSkge1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ0JVU1knLCAn5a+85YWl5omn6KGM5pyf6Ze05LiN6IO95L+u5pS56IqC54K5562W55Wl44CCJywgdHJ1ZSk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IGlucHV0ID0gcmVjb3JkKHBhcmFtcyk7XHJcbiAgICAgICAgY29uc3QgeyBzZXNzaW9uLCBkb2N1bWVudCB9ID0gYXdhaXQgdGhpcy5jdXJyZW50RG9jdW1lbnQoaW5wdXQpO1xyXG4gICAgICAgIGlmICghQXJyYXkuaXNBcnJheShpbnB1dC51cGRhdGVzKSB8fCAhaW5wdXQudXBkYXRlcy5sZW5ndGggfHwgaW5wdXQudXBkYXRlcy5sZW5ndGggPiA1MDApIHtcclxuICAgICAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdJTlZBTElEX1JFUVVFU1QnLCAndXBkYXRlcyDlv4XpobvljIXlkKsgMeKAkzUwMCDkuKroioLngrnorr7nva7jgIInKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgY29uc3QgYWxsb3dSb290UmVuYW1lID0gaW5wdXQuYWxsb3dSb290UmVuYW1lID09PSB0cnVlO1xyXG4gICAgICAgIGNvbnN0IGFsbCA9IGluZGV4VHJlZShkb2N1bWVudC50cmVlKTtcclxuICAgICAgICBjb25zdCBieUlkID0gbmV3IE1hcChhbGwubWFwKChpdGVtKSA9PiBbaXRlbS5ub2RlLmlkLCBpdGVtLm5vZGVdKSk7XHJcbiAgICAgICAgY29uc3Qgc2F2ZWQgPSBvdmVycmlkZU1hcChkb2N1bWVudCk7XHJcbiAgICAgICAgY29uc3Qgc2VlbiA9IG5ldyBTZXQ8c3RyaW5nPigpO1xyXG4gICAgICAgIGNvbnN0IHZhbHVlczogSW1wb3J0T3ZlcnJpZGVbXSA9IFtdO1xyXG4gICAgICAgIGZvciAoY29uc3QgcmF3IG9mIGlucHV0LnVwZGF0ZXMpIHtcclxuICAgICAgICAgICAgY29uc3QgaXRlbSA9IHJlY29yZChyYXcpO1xyXG4gICAgICAgICAgICBjb25zdCBub2RlSWQgPSByZXF1aXJlZFN0cmluZyhpdGVtLm5vZGVJZCwgJ25vZGVJZCcsIDI1Nik7XHJcbiAgICAgICAgICAgIGlmIChzZWVuLmhhcyhub2RlSWQpKSB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ0lOVkFMSURfUkVRVUVTVCcsIGDoioLngrkgJHtub2RlSWR9IOmHjeWkjeWHuueOsOOAgmApO1xyXG4gICAgICAgICAgICBzZWVuLmFkZChub2RlSWQpO1xyXG4gICAgICAgICAgICBjb25zdCBub2RlID0gYnlJZC5nZXQobm9kZUlkKTtcclxuICAgICAgICAgICAgaWYgKCFub2RlKSB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ05PREVfTk9UX0ZPVU5EJywgYOiKgueCuSAke25vZGVJZH0g5LiN5a2Y5Zyo44CCYCk7XHJcbiAgICAgICAgICAgIGNvbnN0IGN1cnJlbnQgPSB7IC4uLihzYXZlZC5nZXQobm9kZUlkKSA/PyBkZWZhdWx0T3ZlcnJpZGUobm9kZSkpIH07XHJcbiAgICAgICAgICAgIGxldCBzdHJhdGVneUNoYW5nZWQgPSBmYWxzZTtcclxuICAgICAgICAgICAgaWYgKGl0ZW0uYWN0aW9uICE9PSB1bmRlZmluZWQpIHtcclxuICAgICAgICAgICAgICAgIGlmICghSU1QT1JUX0FDVElPTlMuaGFzKGl0ZW0uYWN0aW9uIGFzIEltcG9ydEFjdGlvbikpIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9SRVFVRVNUJywgYOiKgueCuSAke25vZGVJZH0g55qEIGFjdGlvbiDml6DmlYjjgIJgKTtcclxuICAgICAgICAgICAgICAgIGN1cnJlbnQuYWN0aW9uID0gaXRlbS5hY3Rpb24gYXMgSW1wb3J0QWN0aW9uO1xyXG4gICAgICAgICAgICAgICAgc3RyYXRlZ3lDaGFuZ2VkID0gdHJ1ZTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBpZiAoaXRlbS5raW5kICE9PSB1bmRlZmluZWQpIHtcclxuICAgICAgICAgICAgICAgIGlmICghTk9ERV9LSU5EUy5oYXMoaXRlbS5raW5kIGFzIE5vZGVLaW5kKSkgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdJTlZBTElEX1JFUVVFU1QnLCBg6IqC54K5ICR7bm9kZUlkfSDnmoQga2luZCDml6DmlYjjgIJgKTtcclxuICAgICAgICAgICAgICAgIGN1cnJlbnQua2luZCA9IGl0ZW0ua2luZCBhcyBOb2RlS2luZDtcclxuICAgICAgICAgICAgICAgIHN0cmF0ZWd5Q2hhbmdlZCA9IHRydWU7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKGl0ZW0ubmluZVNsaWNlICE9PSB1bmRlZmluZWQpIHtcclxuICAgICAgICAgICAgICAgIGlmICh0eXBlb2YgaXRlbS5uaW5lU2xpY2UgIT09ICdib29sZWFuJykgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdJTlZBTElEX1JFUVVFU1QnLCBg6IqC54K5ICR7bm9kZUlkfSDnmoQgbmluZVNsaWNlIOW/hemhu+aYr+W4g+WwlOWAvOOAgmApO1xyXG4gICAgICAgICAgICAgICAgY3VycmVudC5uaW5lU2xpY2UgPSBpdGVtLm5pbmVTbGljZTtcclxuICAgICAgICAgICAgICAgIHN0cmF0ZWd5Q2hhbmdlZCA9IHRydWU7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKGl0ZW0uY29tbW9uTGlzdFByZWZhYiAhPT0gdW5kZWZpbmVkKSB7XHJcbiAgICAgICAgICAgICAgICBjb25zdCBzZWxlY3Rpb24gPSBjb21tb25MaXN0UHJlZmFiRm9yVXJsKGl0ZW0uY29tbW9uTGlzdFByZWZhYik7XHJcbiAgICAgICAgICAgICAgICBpZiAoIXNlbGVjdGlvbikge1xyXG4gICAgICAgICAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9SRVFVRVNUJywgYOiKgueCuSAke25vZGVJZH0g55qEIGNvbW1vbkxpc3RQcmVmYWIg5b+F6aG75piv55uu5b2V5Lit55qE57K+56GuIFByZWZhYiBVUkzjgIJgKTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIGN1cnJlbnQuY29tbW9uTGlzdFByZWZhYiA9IHNlbGVjdGlvbi51cmw7XHJcbiAgICAgICAgICAgICAgICBpZiAoaXRlbS5hY3Rpb24gPT09IHVuZGVmaW5lZCkgY3VycmVudC5hY3Rpb24gPSAnZ2VuZXJhdGUnO1xyXG4gICAgICAgICAgICAgICAgaWYgKGl0ZW0ua2luZCA9PT0gdW5kZWZpbmVkKSBjdXJyZW50LmtpbmQgPSAnY29tbW9uTGlzdCc7XHJcbiAgICAgICAgICAgICAgICBzdHJhdGVneUNoYW5nZWQgPSB0cnVlO1xyXG4gICAgICAgICAgICB9IGVsc2UgaWYgKGl0ZW0uYWN0aW9uID09PSAnZ2VuZXJhdGUnICYmIGl0ZW0ua2luZCA9PT0gdW5kZWZpbmVkXHJcbiAgICAgICAgICAgICAgICAmJiBjb21tb25MaXN0UHJlZmFiRm9yVXJsKGN1cnJlbnQuY29tbW9uTGlzdFByZWZhYikpIHtcclxuICAgICAgICAgICAgICAgIGN1cnJlbnQua2luZCA9ICdjb21tb25MaXN0JztcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBpZiAoY3VycmVudC5hY3Rpb24gPT09ICdnZW5lcmF0ZScgJiYgaXRlbS5raW5kICE9PSB1bmRlZmluZWQgJiYgaXRlbS5raW5kICE9PSAnY29tbW9uTGlzdCcpIHtcclxuICAgICAgICAgICAgICAgIGRlbGV0ZSBjdXJyZW50LmNvbW1vbkxpc3RQcmVmYWI7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKGN1cnJlbnQua2luZCA9PT0gJ2NvbW1vbkxpc3QnKSB7XHJcbiAgICAgICAgICAgICAgICBjb25zdCBzZWxlY3Rpb24gPSBjb21tb25MaXN0UHJlZmFiRm9yVXJsKGN1cnJlbnQuY29tbW9uTGlzdFByZWZhYik7XHJcbiAgICAgICAgICAgICAgICBpZiAoIXNlbGVjdGlvbikge1xyXG4gICAgICAgICAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9SRVFVRVNUJywgYOiKgueCuSAke25vZGVJZH0g55qEIGNvbW1vbkxpc3Qg57G75Z6L6ZyA6KaB5ZCM5pe26YCJ5oup5pyJ5pWIIGNvbW1vbkxpc3RQcmVmYWLjgIJgKTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIGlmIChjdXJyZW50LmFjdGlvbiA9PT0gJ2dlbmVyYXRlJyAmJiBpdGVtLm5pbmVTbGljZSA9PT0gdHJ1ZSkge1xyXG4gICAgICAgICAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9SRVFVRVNUJywgYOiKgueCuSAke25vZGVJZH0g55qEIENvbW1vbkxpc3Qg5byV55So5LiN6IO95ZCv55SoIG5pbmVTbGljZeOAgmApO1xyXG4gICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAgICAgaWYgKGN1cnJlbnQuYWN0aW9uID09PSAnZ2VuZXJhdGUnKSBjdXJyZW50Lm5pbmVTbGljZSA9IGZhbHNlO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGlmIChpdGVtLm5hbWUgIT09IHVuZGVmaW5lZCkge1xyXG4gICAgICAgICAgICAgICAgaWYgKHNlc3Npb24ucm9vdElkcy5oYXMobm9kZUlkKSAmJiAhYWxsb3dSb290UmVuYW1lKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdST09UX1JFTkFNRV9SRVFVSVJFU19DT05GSVJNQVRJT04nLCBg6IqC54K5ICR7bm9kZUlkfSDmmK/lr7zlhaXmoLnvvIzor7fmmI7noa7lhYHorrjmoLnoioLngrnmlLnlkI3jgIJgKTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIGlmIChpdGVtLm5hbWUgPT09IG51bGwpIGRlbGV0ZSBjdXJyZW50Lm5hbWU7XHJcbiAgICAgICAgICAgICAgICBlbHNlIHtcclxuICAgICAgICAgICAgICAgICAgICBjb25zdCBuYW1lID0gc2FuaXRpemVOb2RlTmFtZShpdGVtLm5hbWUpO1xyXG4gICAgICAgICAgICAgICAgICAgIGlmICghbmFtZSkgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdJTlZBTElEX05PREVfTkFNRScsIGDoioLngrkgJHtub2RlSWR9IOeahOWQjeensOa4hea0l+WQjuS4uuepuuOAgmApO1xyXG4gICAgICAgICAgICAgICAgICAgIGN1cnJlbnQubmFtZSA9IG5hbWU7XHJcbiAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKCFzdHJhdGVneUNoYW5nZWQgJiYgaXRlbS5uYW1lID09PSB1bmRlZmluZWQpIHtcclxuICAgICAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9SRVFVRVNUJywgYOiKgueCuSAke25vZGVJZH0g5rKh5pyJ5o+Q5L6b5Lu75L2V5L+u5pS544CCYCk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKHN0cmF0ZWd5Q2hhbmdlZCkgY3VycmVudC5leHBsaWNpdCA9IHRydWU7XHJcbiAgICAgICAgICAgIHZhbHVlcy5wdXNoKGN1cnJlbnQpO1xyXG4gICAgICAgIH1cclxuICAgICAgICBjb25zdCBwZXJzaXN0ZWQgPSBhd2FpdCB0aGlzLmhvc3Quc2F2ZU5vZGVPdmVycmlkZXMoZG9jdW1lbnQuZmlsZUtleSwgdmFsdWVzLCBbLi4uc2Vlbl0pO1xyXG4gICAgICAgIHNlc3Npb24ucmV2aXNpb24gKz0gMTtcclxuICAgICAgICByZXR1cm4geyB1cGRhdGVkOiBwZXJzaXN0ZWQgfTtcclxuICAgIH1cclxuXHJcbiAgICBwcml2YXRlIGFzeW5jIGltcG9ydERvY3VtZW50KHBhcmFtczogdW5rbm93biwgc2lnbmFsPzogQWJvcnRTaWduYWwpOiBQcm9taXNlPHVua25vd24+IHtcclxuICAgICAgICBjb25zdCBpbnB1dCA9IHJlY29yZChwYXJhbXMpO1xyXG4gICAgICAgIGNvbnN0IHsgc2Vzc2lvbiwgZG9jdW1lbnQsIHN0YXRlIH0gPSBhd2FpdCB0aGlzLmN1cnJlbnREb2N1bWVudChpbnB1dCk7XHJcbiAgICAgICAgY29uc3Qgb3BlcmF0aW9uSWQgPSByZXF1aXJlZFN0cmluZyhpbnB1dC5vcGVyYXRpb25JZCwgJ29wZXJhdGlvbklkJywgMTI4KTtcclxuICAgICAgICBpZiAob3BlcmF0aW9uSWQubGVuZ3RoIDwgOCB8fCAhL15bQS1aYS16MC05Ll86LV0rJC8udGVzdChvcGVyYXRpb25JZCkpIHtcclxuICAgICAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdJTlZBTElEX1JFUVVFU1QnLCAnb3BlcmF0aW9uSWQg6Iez5bCRIDgg5Liq5a2X56ym77yM5LiU5Y+q6IO95YyF5ZCr5a2X5q+N44CB5pWw5a2X44CB54K544CB5LiL5YiS57q/44CB5YaS5Y+35ZKM6L+e5a2X56ym44CCJyk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGlmIChpbnB1dC5jb25maXJtICE9PSB0cnVlKSB7XHJcbiAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignQ09ORklSTUFUSU9OX1JFUVVJUkVEJywgJ+WvvOWFpeS8muS/ruaUuSBDb2NvcyDpobnnm67vvJvor7forr7nva4gY29uZmlybT10cnVlIOaYjuehruehruiupOOAgicpO1xyXG4gICAgICAgIH1cclxuICAgICAgICBjb25zdCBwcm9qZWN0ZWRTZXR0aW5ncyA9IGlucHV0LnNldHRpbmdzID09PSB1bmRlZmluZWRcclxuICAgICAgICAgICAgPyBzdGF0ZS5zZXR0aW5nc1xyXG4gICAgICAgICAgICA6IHRoaXMuYnVpbGRTZXR0aW5ncyhkb2N1bWVudCwgc3RhdGUsIGlucHV0LnNldHRpbmdzKS5zZXR0aW5ncztcclxuICAgICAgICBjb25zdCBwcm9qZWN0ZWRPdmVycmlkZXMgPSByZXNvbHZlZEltcG9ydE92ZXJyaWRlcyhkb2N1bWVudCwgcHJvamVjdGVkU2V0dGluZ3MpO1xyXG4gICAgICAgIGNvbnN0IHJlcXVlc3RGaW5nZXJwcmludCA9IGltcG9ydFJlcXVlc3RGaW5nZXJwcmludChkb2N1bWVudCwgcHJvamVjdGVkU2V0dGluZ3MsIHByb2plY3RlZE92ZXJyaWRlcyk7XHJcbiAgICAgICAgY29uc3QgY29tcGxldGVkID0gdGhpcy5jb21wbGV0ZWRJbXBvcnRzLmdldChvcGVyYXRpb25JZCk7XHJcbiAgICAgICAgaWYgKGNvbXBsZXRlZCkge1xyXG4gICAgICAgICAgICBpZiAoY29tcGxldGVkLmRvY3VtZW50U2Vzc2lvbklkICE9PSBzZXNzaW9uLmlkXHJcbiAgICAgICAgICAgICAgICB8fCBjb21wbGV0ZWQucmVxdWVzdEZpbmdlcnByaW50ICE9PSByZXF1ZXN0RmluZ2VycHJpbnQpIHtcclxuICAgICAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignT1BFUkFUSU9OX0lEX0NPTkZMSUNUJywgJ+ivpSBvcGVyYXRpb25JZCDlt7LnlKjkuo7kuI3lkIznmoTmlofmoaPjgIHorr7nva7miJboioLngrnnrZbnlaXjgILor7fkuLrmlrDlr7zlhaXnlJ/miJDmlrDnmoQgb3BlcmF0aW9uSWTjgIInKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICByZXR1cm4gY29tcGxldGVkLnJlc3BvbnNlO1xyXG4gICAgICAgIH1cclxuICAgICAgICBpZiAodGhpcy5hY3RpdmVJbXBvcnQpIHtcclxuICAgICAgICAgICAgaWYgKHRoaXMuYWN0aXZlSW1wb3J0Lm9wZXJhdGlvbklkID09PSBvcGVyYXRpb25JZFxyXG4gICAgICAgICAgICAgICAgJiYgdGhpcy5hY3RpdmVJbXBvcnQuZG9jdW1lbnRTZXNzaW9uSWQgPT09IHNlc3Npb24uaWRcclxuICAgICAgICAgICAgICAgICYmIHRoaXMuYWN0aXZlSW1wb3J0LnJlcXVlc3RGaW5nZXJwcmludCA9PT0gcmVxdWVzdEZpbmdlcnByaW50KSB7XHJcbiAgICAgICAgICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ09QRVJBVElPTl9JTl9QUk9HUkVTUycsICfor6Ugb3BlcmF0aW9uSWQg55qE5a+85YWl5LuN5Zyo5omn6KGM77yM6K+3562J5b6F5Y6f6LCD55So6L+U5Zue44CCJywgdHJ1ZSk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKHRoaXMuYWN0aXZlSW1wb3J0Lm9wZXJhdGlvbklkID09PSBvcGVyYXRpb25JZCkge1xyXG4gICAgICAgICAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdPUEVSQVRJT05fSURfQ09ORkxJQ1QnLCAn6K+lIG9wZXJhdGlvbklkIOW9k+WJjee7keWumueahOaYr+WPpuS4gOe7hOWvvOWFpeWPguaVsOOAgicpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignQlVTWScsICflvZPliY3lt7LmnInlr7zlhaXmraPlnKjmiafooYzjgIInLCB0cnVlKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgaWYgKHRoaXMuaG9zdC5pc0ltcG9ydEJ1c3koKSkge1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ0JVU1knLCAnQ29jb3Mg5o+S5Lu25b2T5YmN5pyJ5YW25LuW5pON5L2c5q2j5Zyo5omn6KGM44CCJywgdHJ1ZSk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGlmIChzaWduYWw/LmFib3J0ZWQpIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignQ0FOQ0VMTEVEJywgJ01DUCDosIPnlKjlt7Llj5bmtojvvIzlr7zlhaXlsJrmnKrlvIDlp4vjgIInKTtcclxuICAgICAgICB0aGlzLmFjdGl2ZUltcG9ydCA9IHtcclxuICAgICAgICAgICAgb3BlcmF0aW9uSWQsXHJcbiAgICAgICAgICAgIGRvY3VtZW50U2Vzc2lvbklkOiBzZXNzaW9uLmlkLFxyXG4gICAgICAgICAgICByZXF1ZXN0RmluZ2VycHJpbnQsXHJcbiAgICAgICAgfTtcclxuICAgICAgICB0aGlzLmltcG9ydENhbmNlbGxhdGlvblJlcXVlc3RlZCA9IGZhbHNlO1xyXG4gICAgICAgIGNvbnN0IGNhbmNlbEZvclNpZ25hbCA9ICgpID0+IHtcclxuICAgICAgICAgICAgY29uc3QgYWN0aXZlID0gdGhpcy5hY3RpdmVJbXBvcnQ7XHJcbiAgICAgICAgICAgIGlmICghYWN0aXZlIHx8IGFjdGl2ZS5vcGVyYXRpb25JZCAhPT0gb3BlcmF0aW9uSWQgfHwgYWN0aXZlLmRvY3VtZW50U2Vzc2lvbklkICE9PSBzZXNzaW9uLmlkKSByZXR1cm47XHJcbiAgICAgICAgICAgIHRoaXMuaW1wb3J0Q2FuY2VsbGF0aW9uUmVxdWVzdGVkID0gdHJ1ZTtcclxuICAgICAgICAgICAgdGhpcy5ob3N0LmNhbmNlbEltcG9ydChvcGVyYXRpb25JZCk7XHJcbiAgICAgICAgfTtcclxuICAgICAgICBzaWduYWw/LmFkZEV2ZW50TGlzdGVuZXIoJ2Fib3J0JywgY2FuY2VsRm9yU2lnbmFsLCB7IG9uY2U6IHRydWUgfSk7XHJcbiAgICAgICAgdHJ5IHtcclxuICAgICAgICAgICAgaWYgKGlucHV0LnNldHRpbmdzICE9PSB1bmRlZmluZWQpIHtcclxuICAgICAgICAgICAgICAgIGF3YWl0IHRoaXMuYXBwbHlTZXR0aW5ncyh7XHJcbiAgICAgICAgICAgICAgICAgICAgZG9jdW1lbnRTZXNzaW9uSWQ6IGlucHV0LmRvY3VtZW50U2Vzc2lvbklkLFxyXG4gICAgICAgICAgICAgICAgICAgIHNldHRpbmdzOiBpbnB1dC5zZXR0aW5ncyxcclxuICAgICAgICAgICAgICAgIH0sIGZhbHNlKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBjb25zdCBsYXRlc3QgPSBhd2FpdCB0aGlzLmhvc3QuZ2V0U3RhdGUoKTtcclxuICAgICAgICAgICAgaWYgKHRoaXMuaW1wb3J0Q2FuY2VsbGF0aW9uUmVxdWVzdGVkKSB7XHJcbiAgICAgICAgICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ0NBTkNFTExFRCcsICflr7zlhaXlt7Llj5bmtojjgIInKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBpZiAoc2Vzc2lvbi5ob3N0UmV2aXNpb24gIT09IHRoaXMuaG9zdC5nZXREb2N1bWVudFJldmlzaW9uKClcclxuICAgICAgICAgICAgICAgIHx8IGxhdGVzdC5kb2N1bWVudD8uZmlsZUtleSAhPT0gZG9jdW1lbnQuZmlsZUtleVxyXG4gICAgICAgICAgICAgICAgfHwgbGF0ZXN0LmRvY3VtZW50LnNvdXJjZVVybCAhPT0gZG9jdW1lbnQuc291cmNlVXJsKSB7XHJcbiAgICAgICAgICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ1NUQUxFX0RPQ1VNRU5UX1NFU1NJT04nLCAn5a+85YWl5YmN5paH5qGj5bey5Y+Y5YyW77yM6K+36YeN5paw6K+75Y+WIEZpZ21hIOmTvuaOpeOAgicpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGlmICh0aGlzLmhvc3QuaXNJbXBvcnRCdXN5KCkpIHtcclxuICAgICAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignQlVTWScsICdDb2NvcyDmj5Lku7blnKjlr7zlhaXlh4blpIfmnJ/pl7TlkK/liqjkuoblhbbku5bmk43kvZzvvIzor7fnrYnlvoXlkI7ph43or5XlkIzkuIAgb3BlcmF0aW9uSWTjgIInLCB0cnVlKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBjb25zdCBvdmVycmlkZXMgPSByZXNvbHZlZEltcG9ydE92ZXJyaWRlcyhsYXRlc3QuZG9jdW1lbnQsIGxhdGVzdC5zZXR0aW5ncyk7XHJcbiAgICAgICAgICAgIGNvbnN0IGxhdGVzdEZpbmdlcnByaW50ID0gaW1wb3J0UmVxdWVzdEZpbmdlcnByaW50KGxhdGVzdC5kb2N1bWVudCwgbGF0ZXN0LnNldHRpbmdzLCBvdmVycmlkZXMpO1xyXG4gICAgICAgICAgICBpZiAobGF0ZXN0RmluZ2VycHJpbnQgIT09IHJlcXVlc3RGaW5nZXJwcmludCkge1xyXG4gICAgICAgICAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKFxyXG4gICAgICAgICAgICAgICAgICAgICdTVEFMRV9PUEVSQVRJT05fUkVRVUVTVCcsXHJcbiAgICAgICAgICAgICAgICAgICAgJ+WvvOWFpeWHhuWkh+acn+mXtOiuvue9ruaIluiKgueCueetlueVpeWPkeeUn+WPmOWMlu+8m+acrOasoeayoeacieaJp+ihjOWvvOWFpeOAguivt+WkjeafpeWQjumHjeivleWQjOS4gCBvcGVyYXRpb25JZOOAgicsXHJcbiAgICAgICAgICAgICAgICAgICAgdHJ1ZSxcclxuICAgICAgICAgICAgICAgICk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgdHJ5IHtcclxuICAgICAgICAgICAgICAgIGNvbnN0IHJlc3VsdCA9IHN1bW1hcml6ZUltcG9ydFJlc3VsdChhd2FpdCB0aGlzLmhvc3QuaW1wb3J0U2VsZWN0aW9uKFxyXG4gICAgICAgICAgICAgICAgICAgIHsgb3ZlcnJpZGVzLCBzZXR0aW5nczogbGF0ZXN0LnNldHRpbmdzIH0sXHJcbiAgICAgICAgICAgICAgICAgICAgb3BlcmF0aW9uSWQsXHJcbiAgICAgICAgICAgICAgICApKTtcclxuICAgICAgICAgICAgICAgIGNvbnN0IHJlc3BvbnNlID0ge1xyXG4gICAgICAgICAgICAgICAgICAgIG9wZXJhdGlvbklkLFxyXG4gICAgICAgICAgICAgICAgICAgIHJlc3VsdCxcclxuICAgICAgICAgICAgICAgICAgICAuLi4odGhpcy5pbXBvcnRDYW5jZWxsYXRpb25SZXF1ZXN0ZWQgPyB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGNhbmNlbGxhdGlvbldhcm5pbmc6ICflt7LmlLbliLDlj5bmtojor7fmsYLvvIzkvYYgQ29jb3Mg55qE5LiN5Y+v5Lit5pat5q2l6aqk5bey57uP5a6M5oiQ77yb5pys5qyh5a+85YWl57uT5p6c5pyJ5pWI77yM6K+35Yu/6YeN6K+V44CCJyxcclxuICAgICAgICAgICAgICAgICAgICB9IDoge30pLFxyXG4gICAgICAgICAgICAgICAgfTtcclxuICAgICAgICAgICAgICAgIHRoaXMuY29tcGxldGVkSW1wb3J0cy5zZXQob3BlcmF0aW9uSWQsIHtcclxuICAgICAgICAgICAgICAgICAgICBvcGVyYXRpb25JZCxcclxuICAgICAgICAgICAgICAgICAgICBkb2N1bWVudFNlc3Npb25JZDogc2Vzc2lvbi5pZCxcclxuICAgICAgICAgICAgICAgICAgICByZXF1ZXN0RmluZ2VycHJpbnQsXHJcbiAgICAgICAgICAgICAgICAgICAgcmVzcG9uc2UsXHJcbiAgICAgICAgICAgICAgICB9KTtcclxuICAgICAgICAgICAgICAgIHdoaWxlICh0aGlzLmNvbXBsZXRlZEltcG9ydHMuc2l6ZSA+IDMyKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgY29uc3Qgb2xkZXN0ID0gdGhpcy5jb21wbGV0ZWRJbXBvcnRzLmtleXMoKS5uZXh0KCkudmFsdWUgYXMgc3RyaW5nIHwgdW5kZWZpbmVkO1xyXG4gICAgICAgICAgICAgICAgICAgIGlmICghb2xkZXN0KSBicmVhaztcclxuICAgICAgICAgICAgICAgICAgICB0aGlzLmNvbXBsZXRlZEltcG9ydHMuZGVsZXRlKG9sZGVzdCk7XHJcbiAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICByZXR1cm4gcmVzcG9uc2U7XHJcbiAgICAgICAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XHJcbiAgICAgICAgICAgICAgICBpZiAodGhpcy5pbXBvcnRDYW5jZWxsYXRpb25SZXF1ZXN0ZWQpIHtcclxuICAgICAgICAgICAgICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoXHJcbiAgICAgICAgICAgICAgICAgICAgICAgICdDQU5DRUxMRUQnLFxyXG4gICAgICAgICAgICAgICAgICAgICAgICAn5Y+W5raI6K+35rGC5bey5Y+R6YCB77yb6LWE5rqQ5oiWIFNjZW5lIOeahOS4jeWPr+S4reaWreatpemqpOWPr+iDveW3suWujOaIkOOAguivt+WFiOajgOafpSBDb2NvcyDlvZPliY3nu5PmnpzvvIzlho3lhrPlrprmmK/lkKbkvb/nlKjmlrDnmoQgb3BlcmF0aW9uSWQg6YeN6K+V44CCJyxcclxuICAgICAgICAgICAgICAgICAgICApO1xyXG4gICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAgICAgdGhyb3cgZXJyb3I7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICB9IGZpbmFsbHkge1xyXG4gICAgICAgICAgICBzaWduYWw/LnJlbW92ZUV2ZW50TGlzdGVuZXIoJ2Fib3J0JywgY2FuY2VsRm9yU2lnbmFsKTtcclxuICAgICAgICAgICAgaWYgKHRoaXMuYWN0aXZlSW1wb3J0Py5vcGVyYXRpb25JZCA9PT0gb3BlcmF0aW9uSWQpIHRoaXMuYWN0aXZlSW1wb3J0ID0gbnVsbDtcclxuICAgICAgICAgICAgdGhpcy5pbXBvcnRDYW5jZWxsYXRpb25SZXF1ZXN0ZWQgPSBmYWxzZTtcclxuICAgICAgICB9XHJcbiAgICB9XHJcblxyXG4gICAgcHJpdmF0ZSBjYW5jZWxJbXBvcnQocGFyYW1zOiB1bmtub3duKTogdW5rbm93biB7XHJcbiAgICAgICAgY29uc3QgaW5wdXQgPSByZWNvcmQocGFyYW1zKTtcclxuICAgICAgICBjb25zdCBkb2N1bWVudFNlc3Npb25JZCA9IHJlcXVpcmVkU3RyaW5nKGlucHV0LmRvY3VtZW50U2Vzc2lvbklkLCAnZG9jdW1lbnRTZXNzaW9uSWQnLCAyNTYpO1xyXG4gICAgICAgIGNvbnN0IG9wZXJhdGlvbklkID0gcmVxdWlyZWRTdHJpbmcoaW5wdXQub3BlcmF0aW9uSWQsICdvcGVyYXRpb25JZCcsIDEyOCk7XHJcbiAgICAgICAgaWYgKG9wZXJhdGlvbklkLmxlbmd0aCA8IDggfHwgIS9eW0EtWmEtejAtOS5fOi1dKyQvLnRlc3Qob3BlcmF0aW9uSWQpKSB7XHJcbiAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9SRVFVRVNUJywgJ29wZXJhdGlvbklkIOagvOW8j+aXoOaViOOAgicpO1xyXG4gICAgICAgIH1cclxuICAgICAgICBjb25zdCBhY3RpdmUgPSB0aGlzLmFjdGl2ZUltcG9ydDtcclxuICAgICAgICBpZiAoIWFjdGl2ZSB8fCBhY3RpdmUub3BlcmF0aW9uSWQgIT09IG9wZXJhdGlvbklkIHx8IGFjdGl2ZS5kb2N1bWVudFNlc3Npb25JZCAhPT0gZG9jdW1lbnRTZXNzaW9uSWQpIHtcclxuICAgICAgICAgICAgY29uc3QgY29tcGxldGVkID0gdGhpcy5jb21wbGV0ZWRJbXBvcnRzLmdldChvcGVyYXRpb25JZCk7XHJcbiAgICAgICAgICAgIHJldHVybiB7XHJcbiAgICAgICAgICAgICAgICBjYW5jZWxsYXRpb25SZXF1ZXN0ZWQ6IGZhbHNlLFxyXG4gICAgICAgICAgICAgICAgb3BlcmF0aW9uSWQsXHJcbiAgICAgICAgICAgICAgICByZWFzb246IGNvbXBsZXRlZD8uZG9jdW1lbnRTZXNzaW9uSWQgPT09IGRvY3VtZW50U2Vzc2lvbklkXHJcbiAgICAgICAgICAgICAgICAgICAgPyAnQUxSRUFEWV9DT01QTEVURUQnXHJcbiAgICAgICAgICAgICAgICAgICAgOiAnT1BFUkFUSU9OX05PVF9GT1VORCcsXHJcbiAgICAgICAgICAgIH07XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHRoaXMuaW1wb3J0Q2FuY2VsbGF0aW9uUmVxdWVzdGVkID0gdHJ1ZTtcclxuICAgICAgICBjb25zdCBpbnRlcnJ1cHRTaWduYWxTZW50ID0gdGhpcy5ob3N0LmNhbmNlbEltcG9ydChvcGVyYXRpb25JZCk7XHJcbiAgICAgICAgcmV0dXJuIHtcclxuICAgICAgICAgICAgY2FuY2VsbGF0aW9uUmVxdWVzdGVkOiB0cnVlLFxyXG4gICAgICAgICAgICBvcGVyYXRpb25JZCxcclxuICAgICAgICAgICAgaW50ZXJydXB0U2lnbmFsU2VudCxcclxuICAgICAgICAgICAgZ3VhcmFudGVlZDogZmFsc2UsXHJcbiAgICAgICAgfTtcclxuICAgIH1cclxufVxyXG4iXX0=