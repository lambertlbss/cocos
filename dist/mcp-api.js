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
        kind: (0, import_actions_1.isNodeOverrideKind)(node.kind) ? node.kind : 'auto',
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
    const preview = (0, model_1.applyCommonListPreview)(document.tree, preferredActions, listSelections, explicitIds, settings.importHiddenLayers !== false);
    const all = indexTree(preview.tree);
    const forcedRenderIds = new Set();
    for (const { node } of all) {
        const current = saved.get(node.id);
        const nineSlice = (current === null || current === void 0 ? void 0 : current.explicit) === true ? current.nineSlice : node.patchCandidate;
        if (nineSlice && node.patchCandidate && preferredActions.get(node.id) !== 'empty')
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
            kind: action === 'empty' ? 'node' : kind,
            nineSlice: action === 'empty' || (commonListPrefab && action === 'generate' && kind === 'commonList')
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
            if (warningOnly && (action === 'empty' || !item.node.warning))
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
            const nineSlice = action === 'empty' || (commonListPrefab && action === 'generate' && configuredKind === 'commonList')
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
                reason: action === 'empty' ? 'empty-node' : (saved === null || saved === void 0 ? void 0 : saved.explicit) === true ? 'user-override' : item.node.reason,
                fold: (saved === null || saved === void 0 ? void 0 : saved.explicit) === true || Boolean(saved === null || saved === void 0 ? void 0 : saved.name) ? undefined : item.node.fold,
                warning: action === 'empty' ? undefined : item.node.warning,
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
                if (!(0, import_actions_1.isImportAction)(item.action))
                    throw new protocol_1.McpBridgeError('INVALID_REQUEST', `节点 ${nodeId} 的 action 无效。`);
                current.action = item.action;
                strategyChanged = true;
            }
            if (item.kind !== undefined) {
                if (!(0, import_actions_1.isNodeOverrideKind)(item.kind))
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
            if (current.action === 'empty')
                current.nineSlice = false;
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
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoibWNwLWFwaS5qcyIsInNvdXJjZVJvb3QiOiIiLCJzb3VyY2VzIjpbIi4uL3NvdXJjZS9tY3AtYXBpLnRzIl0sIm5hbWVzIjpbXSwibWFwcGluZ3MiOiI7OztBQWdOQSw4QkFTQztBQXpORCxtQ0FBaUQ7QUFDakQsK0JBQWtDO0FBQ2xDLHFEQUE2RjtBQUM3RixxQ0FBK0M7QUFDL0MsMkNBQStDO0FBQy9DLCtDQUF1RDtBQUN2RCxrREFLZ0M7QUFDaEMsb0RBQTZFO0FBdUU3RSxTQUFTLGNBQWMsQ0FBQyxRQUF3QjtJQUM1QyxPQUFPO1FBQ0gsU0FBUyxFQUFFLFFBQVEsQ0FBQyxTQUFTO1FBQzdCLFdBQVcsRUFBRSxRQUFRLENBQUMsV0FBVztRQUNqQyxZQUFZLEVBQUUsUUFBUSxDQUFDLFlBQVk7UUFDbkMsS0FBSyxFQUFFLFFBQVEsQ0FBQyxLQUFLO1FBQ3JCLGNBQWMsRUFBRSxRQUFRLENBQUMsY0FBYztRQUN2QyxhQUFhLEVBQUUsUUFBUSxDQUFDLGFBQWE7UUFDckMsUUFBUSxFQUFFLFFBQVEsQ0FBQyxRQUFRO1FBQzNCLGtCQUFrQixFQUFFLFFBQVEsQ0FBQyxrQkFBa0IsS0FBSyxLQUFLO1FBQ3pELE9BQU8sRUFBRSxFQUFFLEdBQUcsUUFBUSxDQUFDLE9BQU8sRUFBRTtLQUNuQyxDQUFDO0FBQ04sQ0FBQztBQVVELFNBQVMsTUFBTSxDQUFDLEtBQWM7SUFDMUIsSUFBSSxDQUFDLEtBQUssSUFBSSxPQUFPLEtBQUssS0FBSyxRQUFRLElBQUksS0FBSyxDQUFDLE9BQU8sQ0FBQyxLQUFLLENBQUMsRUFBRSxDQUFDO1FBQzlELE1BQU0sSUFBSSx5QkFBYyxDQUFDLGlCQUFpQixFQUFFLFlBQVksQ0FBQyxDQUFDO0lBQzlELENBQUM7SUFDRCxPQUFPLEtBQWdDLENBQUM7QUFDNUMsQ0FBQztBQUVELFNBQVMsY0FBYyxDQUFDLEtBQWMsRUFBRSxLQUFhLEVBQUUsU0FBUyxHQUFHLElBQUk7SUFDbkUsSUFBSSxPQUFPLEtBQUssS0FBSyxRQUFRLElBQUksQ0FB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QztZQUNwRSxNQUFNLElBQUkseUJBQWMsQ0FBQyxpQkFBaUIsRUFBRSxtQkFBbUIsQ0FBQyxDQUFDO1FBQ3JFLENBQUM7UUFDRCxNQUFNLE1BQU0sR0FBRyxJQUFJLENBQUMsWUFBWSxDQUFDO1FBQ2pDLElBQUksQ0FBQyxNQUFNLElBQUksTUFBTSxDQUFDLFdBQVcsS0FBSyxXQUFXLElBQUksTUFBTSxDQUFDLGlCQUFpQixLQUFLLGlCQUFpQixFQUFFLENBQUM7WUFDbEcsTUFBTSxTQUFTLEdBQUcsSUFBSSxDQUFDLGdCQUFnQixDQUFDLEdBQUcsQ0FBQyxXQUFXLENBQUMsQ0FBQztZQUN6RCxPQUFPO2dCQUNILHFCQUFxQixFQUFFLEtBQUs7Z0JBQzVCLFdBQVc7Z0JBQ1gsTUFBTSxFQUFFLENBQUEsU0FBUyxhQUFULFNBQVMsdUJBQVQsU0FBUyxDQUFFLGlCQUFpQixNQUFLLGlCQUFpQjtvQkFDdEQsQ0FBQyxDQUFDLG1CQUFtQjtvQkFDckIsQ0FBQyxDQUFDLHFCQUFxQjthQUM5QixDQUFDO1FBQ04sQ0FBQztRQUNELElBQUksQ0FBQywyQkFBMkIsR0FBRyxJQUFJLENBQUM7UUFDeEMsTUFBTSxtQkFBbUIsR0FBRyxJQUFJLENBQUMsSUFBSSxDQUFDLFlBQVksQ0FBQyxXQUFXLENBQUMsQ0FBQztRQUNoRSxPQUFPO1lBQ0gscUJBQXFCLEVBQUUsSUFBSTtZQUMzQixXQUFXO1lBQ1gsbUJBQW1CO1lBQ25CLFVBQVUsRUFBRSxLQUFLO1NBQ3BCLENBQUM7SUFDTixDQUFDO0NBQ0o7QUE3bUJELGtEQTZtQkMiLCJzb3VyY2VzQ29udGVudCI6WyJpbXBvcnQgeyBjcmVhdGVIYXNoLCByYW5kb21CeXRlcyB9IGZyb20gJ2NyeXB0byc7XHJcbmltcG9ydCB7IGlzQWJzb2x1dGUgfSBmcm9tICdwYXRoJztcclxuaW1wb3J0IHsgaXNJbXBvcnRBY3Rpb24sIGlzTm9kZU92ZXJyaWRlS2luZCwgbm9ybWFsaXplSW1wb3J0QWN0aW9uIH0gZnJvbSAnLi9pbXBvcnQtYWN0aW9ucyc7XHJcbmltcG9ydCB7IHBhcnNlRmlnbWFTb3VyY2UgfSBmcm9tICcuL2ZpZ21hL3VybCc7XHJcbmltcG9ydCB7IHNhbml0aXplTm9kZU5hbWUgfSBmcm9tICcuL25vZGUtbmFtZSc7XHJcbmltcG9ydCB7IGNvbW1vbkxpc3RQcmVmYWJGb3JVcmwgfSBmcm9tICcuL2NvbW1vbi1saXN0JztcclxuaW1wb3J0IHtcclxuICAgIGFwcGx5Q29tbW9uTGlzdFByZXZpZXcsXHJcbiAgICBlZmZlY3RpdmVLaW5kRm9yTm9kZSxcclxuICAgIHJlc29sdmVFZmZlY3RpdmVBY3Rpb25zLFxyXG4gICAgc21hcnRBY3Rpb25Gb3JOb2RlLFxyXG59IGZyb20gJy4vcGFuZWxzL2RlZmF1bHQvbW9kZWwnO1xyXG5pbXBvcnQgeyBNY3BCcmlkZ2VFcnJvciwgdHlwZSBNY3BCcmlkZ2VNZXRob2QgfSBmcm9tICcuL21jcC1icmlkZ2UvcHJvdG9jb2wnO1xyXG5pbXBvcnQgdHlwZSB7XHJcbiAgICBJbXBvcnRBY3Rpb24sXHJcbiAgICBJbXBvcnRPdmVycmlkZSxcclxuICAgIEltcG9ydFJlcXVlc3QsXHJcbiAgICBJbXBvcnRTZXR0aW5ncyxcclxuICAgIFRyZWVOb2RlRHRvLFxyXG59IGZyb20gJy4vdHlwZXMnO1xyXG5cclxuaW50ZXJmYWNlIFBsdWdpbkRvY3VtZW50RHRvIHtcclxuICAgIGZpbGVLZXk6IHN0cmluZztcclxuICAgIGZpbGVOYW1lOiBzdHJpbmc7XHJcbiAgICBzb3VyY2VVcmw6IHN0cmluZztcclxuICAgIHRyZWU6IFRyZWVOb2RlRHRvW107XHJcbiAgICBmb250czogc3RyaW5nW107XHJcbiAgICBub2RlT3ZlcnJpZGVzOiBJbXBvcnRPdmVycmlkZVtdO1xyXG59XHJcblxyXG5pbnRlcmZhY2UgUGx1Z2luU3RhdGVEdG8ge1xyXG4gICAgdmVyc2lvbjogc3RyaW5nO1xyXG4gICAgdmF1bHQ6IHtcclxuICAgICAgICBoYXNUb2tlbjogYm9vbGVhbjtcclxuICAgICAgICBwZXJzaXN0ZW50OiBib29sZWFuO1xyXG4gICAgICAgIGJhY2tlbmQ6IHN0cmluZztcclxuICAgICAgICB3YXJuaW5nPzogc3RyaW5nO1xyXG4gICAgfTtcclxuICAgIHNldHRpbmdzOiBJbXBvcnRTZXR0aW5ncztcclxuICAgIGRvY3VtZW50OiBQbHVnaW5Eb2N1bWVudER0byB8IG51bGw7XHJcbn1cclxuXHJcbmV4cG9ydCBpbnRlcmZhY2UgTWNwQXBpSG9zdCB7XHJcbiAgICBwcm9qZWN0UGF0aDogc3RyaW5nO1xyXG4gICAgY3JlYXRvclZlcnNpb246IHN0cmluZztcclxuICAgIGdldERvY3VtZW50UmV2aXNpb24oKTogbnVtYmVyO1xyXG4gICAgaXNJbXBvcnRCdXN5KCk6IGJvb2xlYW47XHJcbiAgICBnZXRTdGF0ZSgpOiBQcm9taXNlPFBsdWdpblN0YXRlRHRvPjtcclxuICAgIGZldGNoRG9jdW1lbnQoc291cmNlVXJsOiBzdHJpbmcpOiBQcm9taXNlPFBsdWdpbkRvY3VtZW50RHRvPjtcclxuICAgIGdldFByZXZpZXcobm9kZUlkOiBzdHJpbmcpOiBQcm9taXNlPHsgdXJsOiBzdHJpbmcgfT47XHJcbiAgICBzYXZlU2V0dGluZ3ModmFsdWU6IHVua25vd24pOiBQcm9taXNlPEltcG9ydFNldHRpbmdzPjtcclxuICAgIHBhdGNoU2V0dGluZ3M/KHZhbHVlOiBQYXJ0aWFsPEltcG9ydFNldHRpbmdzPik6IFByb21pc2U8SW1wb3J0U2V0dGluZ3M+O1xyXG4gICAgc2F2ZU5vZGVPdmVycmlkZXMoZmlsZUtleTogdW5rbm93biwgb3ZlcnJpZGVzOiB1bmtub3duLCBzY29wZUlkczogdW5rbm93bik6IFByb21pc2U8SW1wb3J0T3ZlcnJpZGVbXT47XHJcbiAgICBwYXRjaE5vZGVOYW1lcz8oZmlsZUtleTogc3RyaW5nLCBwYXRjaGVzOiBNY3BOb2RlTmFtZVBhdGNoW10pOiBQcm9taXNlPEltcG9ydE92ZXJyaWRlW10+O1xyXG4gICAgaW1wb3J0U2VsZWN0aW9uKHJlcXVlc3Q6IEltcG9ydFJlcXVlc3QsIG9wZXJhdGlvbklkOiBzdHJpbmcpOiBQcm9taXNlPHVua25vd24+O1xyXG4gICAgY2FuY2VsSW1wb3J0KG9wZXJhdGlvbklkOiBzdHJpbmcpOiBib29sZWFuO1xyXG59XHJcblxyXG5leHBvcnQgaW50ZXJmYWNlIE1jcE5vZGVOYW1lUGF0Y2gge1xyXG4gICAgaWQ6IHN0cmluZztcclxuICAgIG5hbWU6IHN0cmluZyB8IG51bGw7XHJcbiAgICBmYWxsYmFjazogSW1wb3J0T3ZlcnJpZGU7XHJcbn1cclxuXHJcbmludGVyZmFjZSBBY3RpdmVNY3BEb2N1bWVudCB7XHJcbiAgICBpZDogc3RyaW5nO1xyXG4gICAgaG9zdFJldmlzaW9uOiBudW1iZXI7XHJcbiAgICByZXZpc2lvbjogbnVtYmVyO1xyXG4gICAgZmlsZUtleTogc3RyaW5nO1xyXG4gICAgc291cmNlVXJsOiBzdHJpbmc7XHJcbiAgICByb290SWRzOiBTZXQ8c3RyaW5nPjtcclxufVxyXG5cclxuaW50ZXJmYWNlIEFjdGl2ZU1jcEltcG9ydCB7XHJcbiAgICBvcGVyYXRpb25JZDogc3RyaW5nO1xyXG4gICAgZG9jdW1lbnRTZXNzaW9uSWQ6IHN0cmluZztcclxuICAgIHJlcXVlc3RGaW5nZXJwcmludDogc3RyaW5nO1xyXG59XHJcblxyXG5pbnRlcmZhY2UgQ29tcGxldGVkTWNwSW1wb3J0IGV4dGVuZHMgQWN0aXZlTWNwSW1wb3J0IHtcclxuICAgIHJlc3BvbnNlOiB1bmtub3duO1xyXG59XHJcblxyXG5mdW5jdGlvbiBwdWJsaWNTZXR0aW5ncyhzZXR0aW5nczogSW1wb3J0U2V0dGluZ3MpOiBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPiB7XHJcbiAgICByZXR1cm4ge1xyXG4gICAgICAgIHNvdXJjZVVybDogc2V0dGluZ3Muc291cmNlVXJsLFxyXG4gICAgICAgIGFzc2V0Rm9sZGVyOiBzZXR0aW5ncy5hc3NldEZvbGRlcixcclxuICAgICAgICBwcmVmYWJGb2xkZXI6IHNldHRpbmdzLnByZWZhYkZvbGRlcixcclxuICAgICAgICBzY2FsZTogc2V0dGluZ3Muc2NhbGUsXHJcbiAgICAgICAgdXBkYXRlRXhpc3Rpbmc6IHNldHRpbmdzLnVwZGF0ZUV4aXN0aW5nLFxyXG4gICAgICAgIHJlZnJlc2hBc3NldHM6IHNldHRpbmdzLnJlZnJlc2hBc3NldHMsXHJcbiAgICAgICAgYXV0b1NhdmU6IHNldHRpbmdzLmF1dG9TYXZlLFxyXG4gICAgICAgIGltcG9ydEhpZGRlbkxheWVyczogc2V0dGluZ3MuaW1wb3J0SGlkZGVuTGF5ZXJzICE9PSBmYWxzZSxcclxuICAgICAgICBmb250TWFwOiB7IC4uLnNldHRpbmdzLmZvbnRNYXAgfSxcclxuICAgIH07XHJcbn1cclxuXHJcbmV4cG9ydCBpbnRlcmZhY2UgSW5kZXhlZFRyZWVOb2RlIHtcclxuICAgIG5vZGU6IFRyZWVOb2RlRHRvO1xyXG4gICAgcGFyZW50Tm9kZUlkPzogc3RyaW5nO1xyXG4gICAgZGVwdGg6IG51bWJlcjtcclxuICAgIHBhdGg6IHN0cmluZ1tdO1xyXG59XHJcblxyXG5cclxuZnVuY3Rpb24gcmVjb3JkKHZhbHVlOiB1bmtub3duKTogUmVjb3JkPHN0cmluZywgdW5rbm93bj4ge1xyXG4gICAgaWYgKCF2YWx1ZSB8fCB0eXBlb2YgdmFsdWUgIT09ICdvYmplY3QnIHx8IEFycmF5LmlzQXJyYXkodmFsdWUpKSB7XHJcbiAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdJTlZBTElEX1JFUVVFU1QnLCAn5bel5YW35Y+C5pWw5b+F6aG75piv5a+56LGh44CCJyk7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gdmFsdWUgYXMgUmVjb3JkPHN0cmluZywgdW5rbm93bj47XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHJlcXVpcmVkU3RyaW5nKHZhbHVlOiB1bmtub3duLCBsYWJlbDogc3RyaW5nLCBtYXhMZW5ndGggPSAyMDQ4KTogc3RyaW5nIHtcclxuICAgIGlmICh0eXBlb2YgdmFsdWUgIT09ICdzdHJpbmcnIHx8ICF2YWx1ZS50cmltKCkpIHtcclxuICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ0lOVkFMSURfUkVRVUVTVCcsIGAke2xhYmVsfSDkuI3og73kuLrnqbrjgIJgKTtcclxuICAgIH1cclxuICAgIGNvbnN0IHJlc3VsdCA9IHZhbHVlLnRyaW0oKTtcclxuICAgIGlmIChyZXN1bHQubGVuZ3RoID4gbWF4TGVuZ3RoKSB7XHJcbiAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdJTlZBTElEX1JFUVVFU1QnLCBgJHtsYWJlbH0g6LaF6L+HICR7bWF4TGVuZ3RofSDlrZfnrKbpmZDliLbjgIJgKTtcclxuICAgIH1cclxuICAgIHJldHVybiByZXN1bHQ7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIG9wdGlvbmFsU3RyaW5nQXJyYXkodmFsdWU6IHVua25vd24sIGxhYmVsOiBzdHJpbmcpOiBzdHJpbmdbXSB8IHVuZGVmaW5lZCB7XHJcbiAgICBpZiAodmFsdWUgPT09IHVuZGVmaW5lZCkgcmV0dXJuIHVuZGVmaW5lZDtcclxuICAgIGlmICghQXJyYXkuaXNBcnJheSh2YWx1ZSkgfHwgdmFsdWUuc29tZSgoaXRlbSkgPT4gdHlwZW9mIGl0ZW0gIT09ICdzdHJpbmcnKSkge1xyXG4gICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9SRVFVRVNUJywgYCR7bGFiZWx9IOW/hemhu+aYr+Wtl+espuS4suaVsOe7hOOAgmApO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIHZhbHVlIGFzIHN0cmluZ1tdO1xyXG59XHJcblxyXG5mdW5jdGlvbiBib3VuZGVkSW50ZWdlcih2YWx1ZTogdW5rbm93biwgZmFsbGJhY2s6IG51bWJlciwgbWluOiBudW1iZXIsIG1heDogbnVtYmVyLCBsYWJlbDogc3RyaW5nKTogbnVtYmVyIHtcclxuICAgIGlmICh2YWx1ZSA9PT0gdW5kZWZpbmVkKSByZXR1cm4gZmFsbGJhY2s7XHJcbiAgICBpZiAodHlwZW9mIHZhbHVlICE9PSAnbnVtYmVyJyB8fCAhTnVtYmVyLmlzSW50ZWdlcih2YWx1ZSkgfHwgdmFsdWUgPCBtaW4gfHwgdmFsdWUgPiBtYXgpIHtcclxuICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ0lOVkFMSURfUkVRVUVTVCcsIGAke2xhYmVsfSDlv4XpobvmmK8gJHttaW594oCTJHttYXh9IOS5i+mXtOeahOaVtOaVsOOAgmApO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIHZhbHVlO1xyXG59XHJcblxyXG5mdW5jdGlvbiBlbmNvZGVDdXJzb3Ioc2Vzc2lvbklkOiBzdHJpbmcsIHJldmlzaW9uOiBudW1iZXIsIG9mZnNldDogbnVtYmVyLCBxdWVyeUhhc2g6IHN0cmluZyk6IHN0cmluZyB7XHJcbiAgICByZXR1cm4gQnVmZmVyLmZyb20oSlNPTi5zdHJpbmdpZnkoeyBzZXNzaW9uSWQsIHJldmlzaW9uLCBvZmZzZXQsIHF1ZXJ5SGFzaCB9KSwgJ3V0ZjgnKS50b1N0cmluZygnYmFzZTY0dXJsJyk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGRlY29kZUN1cnNvcih2YWx1ZTogdW5rbm93biwgc2Vzc2lvbklkOiBzdHJpbmcsIHJldmlzaW9uOiBudW1iZXIsIHF1ZXJ5SGFzaDogc3RyaW5nKTogbnVtYmVyIHtcclxuICAgIGlmICh2YWx1ZSA9PT0gdW5kZWZpbmVkIHx8IHZhbHVlID09PSBudWxsIHx8IHZhbHVlID09PSAnJykgcmV0dXJuIDA7XHJcbiAgICBpZiAodHlwZW9mIHZhbHVlICE9PSAnc3RyaW5nJyB8fCB2YWx1ZS5sZW5ndGggPiA1MTIpIHtcclxuICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ0lOVkFMSURfQ1VSU09SJywgJ+WIhumhtSBjdXJzb3Ig5peg5pWI44CCJyk7XHJcbiAgICB9XHJcbiAgICB0cnkge1xyXG4gICAgICAgIGNvbnN0IGRlY29kZWQgPSBKU09OLnBhcnNlKEJ1ZmZlci5mcm9tKHZhbHVlLCAnYmFzZTY0dXJsJykudG9TdHJpbmcoJ3V0ZjgnKSkgYXMgUmVjb3JkPHN0cmluZywgdW5rbm93bj47XHJcbiAgICAgICAgaWYgKGRlY29kZWQuc2Vzc2lvbklkICE9PSBzZXNzaW9uSWQgfHwgZGVjb2RlZC5yZXZpc2lvbiAhPT0gcmV2aXNpb24gfHwgZGVjb2RlZC5xdWVyeUhhc2ggIT09IHF1ZXJ5SGFzaFxyXG4gICAgICAgICAgICB8fCB0eXBlb2YgZGVjb2RlZC5vZmZzZXQgIT09ICdudW1iZXInIHx8ICFOdW1iZXIuaXNJbnRlZ2VyKGRlY29kZWQub2Zmc2V0KSB8fCBkZWNvZGVkLm9mZnNldCA8IDApIHtcclxuICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKCdjdXJzb3IgbWlzbWF0Y2gnKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgcmV0dXJuIGRlY29kZWQub2Zmc2V0O1xyXG4gICAgfSBjYXRjaCB7XHJcbiAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdJTlZBTElEX0NVUlNPUicsICfliIbpobUgY3Vyc29yIOW3suWkseaViO+8jOivt+S7juesrOS4gOmhtemHjeaWsOafpeivouOAgicpO1xyXG4gICAgfVxyXG59XHJcblxyXG5mdW5jdGlvbiBzdGFibGVIYXNoKHZhbHVlOiB1bmtub3duKTogc3RyaW5nIHtcclxuICAgIHJldHVybiBjcmVhdGVIYXNoKCdzaGEyNTYnKS51cGRhdGUoSlNPTi5zdHJpbmdpZnkodmFsdWUpLCAndXRmOCcpLmRpZ2VzdCgnaGV4Jyk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHNldHRpbmdzRmluZ2VycHJpbnQoc2V0dGluZ3M6IEltcG9ydFNldHRpbmdzKTogUmVjb3JkPHN0cmluZywgdW5rbm93bj4ge1xyXG4gICAgcmV0dXJuIHtcclxuICAgICAgICBzb3VyY2VVcmw6IHNldHRpbmdzLnNvdXJjZVVybCxcclxuICAgICAgICBhc3NldEZvbGRlcjogc2V0dGluZ3MuYXNzZXRGb2xkZXIsXHJcbiAgICAgICAgcHJlZmFiRm9sZGVyOiBzZXR0aW5ncy5wcmVmYWJGb2xkZXIsXHJcbiAgICAgICAgbG9jYWxSZXNvdXJjZUZvbGRlcnM6IFsuLi5zZXR0aW5ncy5sb2NhbFJlc291cmNlRm9sZGVyc10sXHJcbiAgICAgICAgc2NhbGU6IHNldHRpbmdzLnNjYWxlLFxyXG4gICAgICAgIHVwZGF0ZUV4aXN0aW5nOiBzZXR0aW5ncy51cGRhdGVFeGlzdGluZyxcclxuICAgICAgICByZWZyZXNoQXNzZXRzOiBzZXR0aW5ncy5yZWZyZXNoQXNzZXRzLFxyXG4gICAgICAgIGF1dG9TYXZlOiBzZXR0aW5ncy5hdXRvU2F2ZSxcclxuICAgICAgICBpbXBvcnRIaWRkZW5MYXllcnM6IHNldHRpbmdzLmltcG9ydEhpZGRlbkxheWVycyAhPT0gZmFsc2UsXHJcbiAgICAgICAgZm9udE1hcDogT2JqZWN0LmVudHJpZXMoc2V0dGluZ3MuZm9udE1hcCkuc29ydCgoW2xlZnRdLCBbcmlnaHRdKSA9PiBsZWZ0LmxvY2FsZUNvbXBhcmUocmlnaHQpKSxcclxuICAgIH07XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGltcG9ydFJlcXVlc3RGaW5nZXJwcmludChcclxuICAgIGRvY3VtZW50OiBQbHVnaW5Eb2N1bWVudER0byxcclxuICAgIHNldHRpbmdzOiBJbXBvcnRTZXR0aW5ncyxcclxuICAgIG92ZXJyaWRlczogSW1wb3J0T3ZlcnJpZGVbXSxcclxuKTogc3RyaW5nIHtcclxuICAgIHJldHVybiBzdGFibGVIYXNoKHtcclxuICAgICAgICBmaWxlS2V5OiBkb2N1bWVudC5maWxlS2V5LFxyXG4gICAgICAgIHNvdXJjZVVybDogZG9jdW1lbnQuc291cmNlVXJsLFxyXG4gICAgICAgIHNldHRpbmdzOiBzZXR0aW5nc0ZpbmdlcnByaW50KHNldHRpbmdzKSxcclxuICAgICAgICBvdmVycmlkZXM6IG92ZXJyaWRlcy5tYXAoKGl0ZW0pID0+ICh7XHJcbiAgICAgICAgICAgIGlkOiBpdGVtLmlkLFxyXG4gICAgICAgICAgICBhY3Rpb246IGl0ZW0uYWN0aW9uLFxyXG4gICAgICAgICAgICBraW5kOiBpdGVtLmtpbmQsXHJcbiAgICAgICAgICAgIG5pbmVTbGljZTogaXRlbS5uaW5lU2xpY2UsXHJcbiAgICAgICAgICAgIGV4cGxpY2l0OiBpdGVtLmV4cGxpY2l0ID09PSB0cnVlLFxyXG4gICAgICAgICAgICBuYW1lOiBpdGVtLm5hbWUgPz8gbnVsbCxcclxuICAgICAgICAgICAgY29tbW9uTGlzdFByZWZhYjogaXRlbS5jb21tb25MaXN0UHJlZmFiID8/IG51bGwsXHJcbiAgICAgICAgfSkpLFxyXG4gICAgfSk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHNhZmVSZWxhdGl2ZUFzc2V0Rm9sZGVyKHZhbHVlOiB1bmtub3duLCBsYWJlbDogc3RyaW5nKTogc3RyaW5nIHtcclxuICAgIGNvbnN0IGZvbGRlciA9IHJlcXVpcmVkU3RyaW5nKHZhbHVlLCBsYWJlbCwgMjU2KS5yZXBsYWNlKC9cXFxcL2csICcvJykucmVwbGFjZSgvXlxcLlxcLy8sICcnKS5yZXBsYWNlKC9cXC8rJC8sICcnKTtcclxuICAgIGlmIChpc0Fic29sdXRlKGZvbGRlcikgfHwgZm9sZGVyLnN0YXJ0c1dpdGgoJy8nKSB8fCBmb2xkZXIuc3BsaXQoJy8nKS5zb21lKChwYXJ0KSA9PiAhcGFydCB8fCBwYXJ0ID09PSAnLicgfHwgcGFydCA9PT0gJy4uJykpIHtcclxuICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ0lOVkFMSURfU0VUVElOR1MnLCBgJHtsYWJlbH0g5b+F6aG75pivIGFzc2V0cyDkuIvnmoTnm7jlr7nlrZDnm67lvZXjgIJgKTtcclxuICAgIH1cclxuICAgIHJldHVybiBmb2xkZXI7XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBpbmRleFRyZWUocm9vdHM6IFRyZWVOb2RlRHRvW10pOiBJbmRleGVkVHJlZU5vZGVbXSB7XHJcbiAgICBjb25zdCByZXN1bHQ6IEluZGV4ZWRUcmVlTm9kZVtdID0gW107XHJcbiAgICBjb25zdCB2aXNpdCA9IChub2RlOiBUcmVlTm9kZUR0bywgcGFyZW50Tm9kZUlkOiBzdHJpbmcgfCB1bmRlZmluZWQsIGRlcHRoOiBudW1iZXIsIHBhdGg6IHN0cmluZ1tdKSA9PiB7XHJcbiAgICAgICAgY29uc3QgbmV4dFBhdGggPSBbLi4ucGF0aCwgbm9kZS5uYW1lXTtcclxuICAgICAgICByZXN1bHQucHVzaCh7IG5vZGUsIHBhcmVudE5vZGVJZCwgZGVwdGgsIHBhdGg6IG5leHRQYXRoIH0pO1xyXG4gICAgICAgIG5vZGUuY2hpbGRyZW4uZm9yRWFjaCgoY2hpbGQpID0+IHZpc2l0KGNoaWxkLCBub2RlLmlkLCBkZXB0aCArIDEsIG5leHRQYXRoKSk7XHJcbiAgICB9O1xyXG4gICAgcm9vdHMuZm9yRWFjaCgocm9vdCkgPT4gdmlzaXQocm9vdCwgdW5kZWZpbmVkLCAwLCBbXSkpO1xyXG4gICAgcmV0dXJuIHJlc3VsdDtcclxufVxyXG5cclxuZnVuY3Rpb24gZGVmYXVsdE92ZXJyaWRlKG5vZGU6IFRyZWVOb2RlRHRvKTogSW1wb3J0T3ZlcnJpZGUge1xyXG4gICAgcmV0dXJuIHtcclxuICAgICAgICBpZDogbm9kZS5pZCxcclxuICAgICAgICBhY3Rpb246IHNtYXJ0QWN0aW9uRm9yTm9kZShub2RlKSxcclxuICAgICAgICBraW5kOiBpc05vZGVPdmVycmlkZUtpbmQobm9kZS5raW5kKSA/IG5vZGUua2luZCA6ICdhdXRvJyxcclxuICAgICAgICBuaW5lU2xpY2U6IG5vZGUucGF0Y2hDYW5kaWRhdGUsXHJcbiAgICAgICAgZXhwbGljaXQ6IGZhbHNlLFxyXG4gICAgICAgIC4uLihub2RlLmNvbW1vbkxpc3RQcmVmYWIgPyB7IGNvbW1vbkxpc3RQcmVmYWI6IG5vZGUuY29tbW9uTGlzdFByZWZhYiB9IDoge30pLFxyXG4gICAgfTtcclxufVxyXG5cclxuZnVuY3Rpb24gb3ZlcnJpZGVNYXAoZG9jdW1lbnQ6IFBsdWdpbkRvY3VtZW50RHRvKTogTWFwPHN0cmluZywgSW1wb3J0T3ZlcnJpZGU+IHtcclxuICAgIHJldHVybiBuZXcgTWFwKGRvY3VtZW50Lm5vZGVPdmVycmlkZXMubWFwKChpdGVtKSA9PiBbaXRlbS5pZCwgeyAuLi5pdGVtIH1dKSk7XHJcbn1cclxuXHJcbi8qKiBNYXRjaCB0aGUgcGFuZWwncyBzZWxlY3RlZC1QcmVmYWIgYm91bmRhcmllcyBiZWZvcmUgcmVzb2x2aW5nIHN1cHByZXNzaW9uLiAqL1xyXG5mdW5jdGlvbiByZXNvbHZlZE5vZGVQcmV2aWV3KGRvY3VtZW50OiBQbHVnaW5Eb2N1bWVudER0bywgc2V0dGluZ3M6IEltcG9ydFNldHRpbmdzKSB7XHJcbiAgICBjb25zdCBvcmlnaW5hbCA9IGluZGV4VHJlZShkb2N1bWVudC50cmVlKTtcclxuICAgIGNvbnN0IHNhdmVkID0gb3ZlcnJpZGVNYXAoZG9jdW1lbnQpO1xyXG4gICAgY29uc3QgcHJlZmVycmVkQWN0aW9ucyA9IG5ldyBNYXA8c3RyaW5nLCBJbXBvcnRBY3Rpb24+KCk7XHJcbiAgICBjb25zdCBleHBsaWNpdElkcyA9IG5ldyBTZXQ8c3RyaW5nPigpO1xyXG4gICAgY29uc3QgcmVuYW1lZElkcyA9IG5ldyBTZXQ8c3RyaW5nPigpO1xyXG4gICAgY29uc3QgbGlzdFNlbGVjdGlvbnMgPSBuZXcgTWFwPHN0cmluZywgc3RyaW5nPigpO1xyXG4gICAgZm9yIChjb25zdCB7IG5vZGUgfSBvZiBvcmlnaW5hbCkge1xyXG4gICAgICAgIGNvbnN0IGN1cnJlbnQgPSBzYXZlZC5nZXQobm9kZS5pZCk7XHJcbiAgICAgICAgY29uc3QgYWN0aW9uID0gY3VycmVudD8uZXhwbGljaXQgPT09IHRydWUgPyBub3JtYWxpemVJbXBvcnRBY3Rpb24oY3VycmVudC5hY3Rpb24pIDogc21hcnRBY3Rpb25Gb3JOb2RlKG5vZGUpO1xyXG4gICAgICAgIHByZWZlcnJlZEFjdGlvbnMuc2V0KG5vZGUuaWQsIGFjdGlvbik7XHJcbiAgICAgICAgaWYgKGN1cnJlbnQ/LmV4cGxpY2l0ID09PSB0cnVlKSBleHBsaWNpdElkcy5hZGQobm9kZS5pZCk7XHJcbiAgICAgICAgaWYgKGN1cnJlbnQ/Lm5hbWUpIHJlbmFtZWRJZHMuYWRkKG5vZGUuaWQpO1xyXG4gICAgICAgIGNvbnN0IGtpbmQgPSBjdXJyZW50Py5leHBsaWNpdCA9PT0gdHJ1ZSA/IGN1cnJlbnQua2luZCA6IG5vZGUua2luZDtcclxuICAgICAgICBjb25zdCBzZWxlY3Rpb24gPSBjb21tb25MaXN0UHJlZmFiRm9yVXJsKGN1cnJlbnQ/LmNvbW1vbkxpc3RQcmVmYWIgPz8gbm9kZS5jb21tb25MaXN0UHJlZmFiKTtcclxuICAgICAgICBpZiAoc2VsZWN0aW9uICYmIChraW5kID09PSAnY29tbW9uTGlzdCcgfHwgKGN1cnJlbnQ/LmV4cGxpY2l0ICYmIGFjdGlvbiAhPT0gJ2dlbmVyYXRlJykpKSB7XHJcbiAgICAgICAgICAgIGxpc3RTZWxlY3Rpb25zLnNldChub2RlLmlkLCBzZWxlY3Rpb24udXJsKTtcclxuICAgICAgICB9XHJcbiAgICB9XHJcbiAgICBjb25zdCBwcmV2aWV3ID0gYXBwbHlDb21tb25MaXN0UHJldmlldyhkb2N1bWVudC50cmVlLCBwcmVmZXJyZWRBY3Rpb25zLCBsaXN0U2VsZWN0aW9ucywgZXhwbGljaXRJZHMsXHJcbiAgICAgICAgc2V0dGluZ3MuaW1wb3J0SGlkZGVuTGF5ZXJzICE9PSBmYWxzZSk7XHJcbiAgICBjb25zdCBhbGwgPSBpbmRleFRyZWUocHJldmlldy50cmVlKTtcclxuICAgIGNvbnN0IGZvcmNlZFJlbmRlcklkcyA9IG5ldyBTZXQ8c3RyaW5nPigpO1xyXG4gICAgZm9yIChjb25zdCB7IG5vZGUgfSBvZiBhbGwpIHtcclxuICAgICAgICBjb25zdCBjdXJyZW50ID0gc2F2ZWQuZ2V0KG5vZGUuaWQpO1xyXG4gICAgICAgIGNvbnN0IG5pbmVTbGljZSA9IGN1cnJlbnQ/LmV4cGxpY2l0ID09PSB0cnVlID8gY3VycmVudC5uaW5lU2xpY2UgOiBub2RlLnBhdGNoQ2FuZGlkYXRlO1xyXG4gICAgICAgIGlmIChuaW5lU2xpY2UgJiYgbm9kZS5wYXRjaENhbmRpZGF0ZSAmJiBwcmVmZXJyZWRBY3Rpb25zLmdldChub2RlLmlkKSAhPT0gJ2VtcHR5JykgZm9yY2VkUmVuZGVySWRzLmFkZChub2RlLmlkKTtcclxuICAgIH1cclxuICAgIGNvbnN0IGVmZmVjdGl2ZSA9IHJlc29sdmVFZmZlY3RpdmVBY3Rpb25zKHByZXZpZXcudHJlZSwgcHJldmlldy5wcmVmZXJyZWRBY3Rpb25zLCBmb3JjZWRSZW5kZXJJZHMsXHJcbiAgICAgICAgZXhwbGljaXRJZHMsIHJlbmFtZWRJZHMsIHNldHRpbmdzLmltcG9ydEhpZGRlbkxheWVycyAhPT0gZmFsc2UpO1xyXG4gICAgcmV0dXJuIHsgYWxsLCBzYXZlZCwgcHJlZmVycmVkQWN0aW9uczogcHJldmlldy5wcmVmZXJyZWRBY3Rpb25zLCBlZmZlY3RpdmUgfTtcclxufVxyXG5cclxuZnVuY3Rpb24gc2VsZWN0ZWRDb21tb25MaXN0KG5vZGU6IFRyZWVOb2RlRHRvLCBjdXJyZW50PzogSW1wb3J0T3ZlcnJpZGUpOiBzdHJpbmcgfCB1bmRlZmluZWQge1xyXG4gICAgcmV0dXJuIGNvbW1vbkxpc3RQcmVmYWJGb3JVcmwoY3VycmVudD8uY29tbW9uTGlzdFByZWZhYiA/PyBub2RlLmNvbW1vbkxpc3RQcmVmYWIpPy51cmw7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHJlc29sdmVkSW1wb3J0T3ZlcnJpZGVzKGRvY3VtZW50OiBQbHVnaW5Eb2N1bWVudER0bywgc2V0dGluZ3M6IEltcG9ydFNldHRpbmdzKTogSW1wb3J0T3ZlcnJpZGVbXSB7XHJcbiAgICBjb25zdCB7IGFsbCwgc2F2ZWQsIGVmZmVjdGl2ZSB9ID0gcmVzb2x2ZWROb2RlUHJldmlldyhkb2N1bWVudCwgc2V0dGluZ3MpO1xyXG4gICAgcmV0dXJuIGFsbC5tYXAoKHsgbm9kZSB9KSA9PiB7XHJcbiAgICAgICAgY29uc3QgY3VycmVudCA9IHNhdmVkLmdldChub2RlLmlkKTtcclxuICAgICAgICBjb25zdCBjb21tb25MaXN0UHJlZmFiID0gc2VsZWN0ZWRDb21tb25MaXN0KG5vZGUsIGN1cnJlbnQpO1xyXG4gICAgICAgIGNvbnN0IGFjdGlvbiA9IGVmZmVjdGl2ZS5hY3Rpb25zLmdldChub2RlLmlkKSA/PyBzbWFydEFjdGlvbkZvck5vZGUobm9kZSk7XHJcbiAgICAgICAgY29uc3Qga2luZCA9IGN1cnJlbnQ/LmV4cGxpY2l0ID09PSB0cnVlID8gY3VycmVudC5raW5kIDogbm9kZS5raW5kO1xyXG4gICAgICAgIHJldHVybiB7XHJcbiAgICAgICAgICAgIGlkOiBub2RlLmlkLFxyXG4gICAgICAgICAgICBhY3Rpb24sXHJcbiAgICAgICAgICAgIGtpbmQ6IGFjdGlvbiA9PT0gJ2VtcHR5JyA/ICdub2RlJyA6IGtpbmQsXHJcbiAgICAgICAgICAgIG5pbmVTbGljZTogYWN0aW9uID09PSAnZW1wdHknIHx8IChjb21tb25MaXN0UHJlZmFiICYmIGFjdGlvbiA9PT0gJ2dlbmVyYXRlJyAmJiBraW5kID09PSAnY29tbW9uTGlzdCcpXHJcbiAgICAgICAgICAgICAgICA/IGZhbHNlIDogY3VycmVudD8uZXhwbGljaXQgPT09IHRydWUgPyBjdXJyZW50Lm5pbmVTbGljZSA6IG5vZGUucGF0Y2hDYW5kaWRhdGUsXHJcbiAgICAgICAgICAgIGV4cGxpY2l0OiBjdXJyZW50Py5leHBsaWNpdCA9PT0gdHJ1ZSxcclxuICAgICAgICAgICAgLi4uKGN1cnJlbnQ/Lm5hbWUgPyB7IG5hbWU6IGN1cnJlbnQubmFtZSB9IDoge30pLFxyXG4gICAgICAgICAgICAuLi4oY29tbW9uTGlzdFByZWZhYiA/IHsgY29tbW9uTGlzdFByZWZhYiB9IDoge30pLFxyXG4gICAgICAgIH07XHJcbiAgICB9KTtcclxufVxyXG5cclxuZnVuY3Rpb24gc3VtbWFyaXplSW1wb3J0UmVzdWx0KHZhbHVlOiB1bmtub3duKTogUmVjb3JkPHN0cmluZywgdW5rbm93bj4ge1xyXG4gICAgaWYgKCF2YWx1ZSB8fCB0eXBlb2YgdmFsdWUgIT09ICdvYmplY3QnIHx8IEFycmF5LmlzQXJyYXkodmFsdWUpKSB7XHJcbiAgICAgICAgcmV0dXJuIHsgY29tcGxldGVkOiB0cnVlIH07XHJcbiAgICB9XHJcbiAgICBjb25zdCByZXN1bHQgPSB2YWx1ZSBhcyBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPjtcclxuICAgIGNvbnN0IHN1bW1hcnk6IFJlY29yZDxzdHJpbmcsIHVua25vd24+ID0geyBjb21wbGV0ZWQ6IHRydWUgfTtcclxuICAgIGlmIChyZXN1bHQucmV2aWV3ICYmIHR5cGVvZiByZXN1bHQucmV2aWV3ID09PSAnb2JqZWN0Jykgc3VtbWFyeS5yZXZpZXdBdmFpbGFibGUgPSB0cnVlO1xyXG4gICAgaWYgKHR5cGVvZiByZXN1bHQuY3JlYXRlZCA9PT0gJ251bWJlcicgJiYgTnVtYmVyLmlzRmluaXRlKHJlc3VsdC5jcmVhdGVkKSkgc3VtbWFyeS5jcmVhdGVkID0gcmVzdWx0LmNyZWF0ZWQ7XHJcbiAgICBpZiAodHlwZW9mIHJlc3VsdC51cGRhdGVkID09PSAnbnVtYmVyJyAmJiBOdW1iZXIuaXNGaW5pdGUocmVzdWx0LnVwZGF0ZWQpKSBzdW1tYXJ5LnVwZGF0ZWQgPSByZXN1bHQudXBkYXRlZDtcclxuICAgIGlmICh0eXBlb2YgcmVzdWx0LnByZWZhYlVybCA9PT0gJ3N0cmluZycpIHN1bW1hcnkucHJlZmFiVXJsID0gcmVzdWx0LnByZWZhYlVybDtcclxuICAgIGlmICh0eXBlb2YgcmVzdWx0LnRlbXBvcmFyeVJvb3QgPT09ICdib29sZWFuJykgc3VtbWFyeS50ZW1wb3JhcnlSb290ID0gcmVzdWx0LnRlbXBvcmFyeVJvb3Q7XHJcbiAgICBpZiAoQXJyYXkuaXNBcnJheShyZXN1bHQud2FybmluZ3MpKSB7XHJcbiAgICAgICAgc3VtbWFyeS53YXJuaW5ncyA9IHJlc3VsdC53YXJuaW5nc1xyXG4gICAgICAgICAgICAuZmlsdGVyKChpdGVtKTogaXRlbSBpcyBzdHJpbmcgPT4gdHlwZW9mIGl0ZW0gPT09ICdzdHJpbmcnKVxyXG4gICAgICAgICAgICAuc2xpY2UoMCwgMTAwKVxyXG4gICAgICAgICAgICAubWFwKChpdGVtKSA9PiBpdGVtLnNsaWNlKDAsIDUxMikpO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIHN1bW1hcnk7XHJcbn1cclxuXHJcbmV4cG9ydCBjbGFzcyBGaWdtYUltcG9ydGVyTWNwQXBpIHtcclxuICAgIHByaXZhdGUgc2Vzc2lvbjogQWN0aXZlTWNwRG9jdW1lbnQgfCBudWxsID0gbnVsbDtcclxuICAgIHByaXZhdGUgYWN0aXZlSW1wb3J0OiBBY3RpdmVNY3BJbXBvcnQgfCBudWxsID0gbnVsbDtcclxuICAgIHByaXZhdGUgaW1wb3J0Q2FuY2VsbGF0aW9uUmVxdWVzdGVkID0gZmFsc2U7XHJcbiAgICBwcml2YXRlIHJlYWRvbmx5IGNvbXBsZXRlZEltcG9ydHMgPSBuZXcgTWFwPHN0cmluZywgQ29tcGxldGVkTWNwSW1wb3J0PigpO1xyXG4gICAgcHJpdmF0ZSBzZXR0aW5nc1dyaXRlUXVldWU6IFByb21pc2U8dm9pZD4gPSBQcm9taXNlLnJlc29sdmUoKTtcclxuXHJcbiAgICBjb25zdHJ1Y3Rvcihwcml2YXRlIHJlYWRvbmx5IGhvc3Q6IE1jcEFwaUhvc3QpIHt9XHJcblxyXG4gICAgYXN5bmMgaW52b2tlKG1ldGhvZDogTWNwQnJpZGdlTWV0aG9kLCBwYXJhbXM6IHVua25vd24sIHNpZ25hbD86IEFib3J0U2lnbmFsKTogUHJvbWlzZTx1bmtub3duPiB7XHJcbiAgICAgICAgc3dpdGNoIChtZXRob2QpIHtcclxuICAgICAgICAgICAgY2FzZSAnZ2V0U3RhdHVzJzogcmV0dXJuIHRoaXMuZ2V0U3RhdHVzKCk7XHJcbiAgICAgICAgICAgIGNhc2UgJ2ZldGNoRG9jdW1lbnQnOiByZXR1cm4gdGhpcy5mZXRjaERvY3VtZW50KHBhcmFtcyk7XHJcbiAgICAgICAgICAgIGNhc2UgJ2xpc3ROb2Rlcyc6IHJldHVybiB0aGlzLmxpc3ROb2RlcyhwYXJhbXMpO1xyXG4gICAgICAgICAgICBjYXNlICdnZXRQcmV2aWV3JzogcmV0dXJuIHRoaXMuZ2V0UHJldmlldyhwYXJhbXMpO1xyXG4gICAgICAgICAgICBjYXNlICd1cGRhdGVTZXR0aW5ncyc6IHJldHVybiB0aGlzLnVwZGF0ZVNldHRpbmdzKHBhcmFtcyk7XHJcbiAgICAgICAgICAgIGNhc2UgJ3VwZGF0ZU5vZGVzJzogcmV0dXJuIHRoaXMudXBkYXRlTm9kZXMocGFyYW1zKTtcclxuICAgICAgICAgICAgY2FzZSAncmVuYW1lTm9kZXMnOiByZXR1cm4gdGhpcy5yZW5hbWVOb2RlcyhwYXJhbXMpO1xyXG4gICAgICAgICAgICBjYXNlICdpbXBvcnREb2N1bWVudCc6IHJldHVybiB0aGlzLmltcG9ydERvY3VtZW50KHBhcmFtcywgc2lnbmFsKTtcclxuICAgICAgICAgICAgY2FzZSAnY2FuY2VsSW1wb3J0JzogcmV0dXJuIHRoaXMuY2FuY2VsSW1wb3J0KHBhcmFtcyk7XHJcbiAgICAgICAgICAgIGRlZmF1bHQ6IHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignTUVUSE9EX05PVF9BTExPV0VEJywgJ+ivpSBCcmlkZ2Ug5pa55rOV5pyq5byA5pS+44CCJyk7XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG5cclxuICAgIHByaXZhdGUgYXN5bmMgZ2V0U3RhdHVzKCk6IFByb21pc2U8dW5rbm93bj4ge1xyXG4gICAgICAgIGNvbnN0IHN0YXRlID0gYXdhaXQgdGhpcy5ob3N0LmdldFN0YXRlKCk7XHJcbiAgICAgICAgY29uc3Qgc2Vzc2lvblZhbGlkID0gQm9vbGVhbih0aGlzLnNlc3Npb25cclxuICAgICAgICAgICAgJiYgdGhpcy5zZXNzaW9uLmhvc3RSZXZpc2lvbiA9PT0gdGhpcy5ob3N0LmdldERvY3VtZW50UmV2aXNpb24oKVxyXG4gICAgICAgICAgICAmJiBzdGF0ZS5kb2N1bWVudD8uZmlsZUtleSA9PT0gdGhpcy5zZXNzaW9uLmZpbGVLZXkpO1xyXG4gICAgICAgIHJldHVybiB7XHJcbiAgICAgICAgICAgIGNvbm5lY3RlZDogdHJ1ZSxcclxuICAgICAgICAgICAgcGx1Z2luVmVyc2lvbjogc3RhdGUudmVyc2lvbixcclxuICAgICAgICAgICAgY3JlYXRvclZlcnNpb246IHRoaXMuaG9zdC5jcmVhdG9yVmVyc2lvbixcclxuICAgICAgICAgICAgcHJvamVjdFBhdGg6IHRoaXMuaG9zdC5wcm9qZWN0UGF0aCxcclxuICAgICAgICAgICAgdG9rZW46IHtcclxuICAgICAgICAgICAgICAgIGNvbmZpZ3VyZWQ6IHN0YXRlLnZhdWx0Lmhhc1Rva2VuLFxyXG4gICAgICAgICAgICAgICAgcGVyc2lzdGVudDogc3RhdGUudmF1bHQucGVyc2lzdGVudCxcclxuICAgICAgICAgICAgICAgIGJhY2tlbmQ6IHN0YXRlLnZhdWx0LmJhY2tlbmQsXHJcbiAgICAgICAgICAgICAgICAuLi4oc3RhdGUudmF1bHQud2FybmluZyA/IHsgd2FybmluZzogc3RhdGUudmF1bHQud2FybmluZyB9IDoge30pLFxyXG4gICAgICAgICAgICB9LFxyXG4gICAgICAgICAgICBzZXR0aW5nczogcHVibGljU2V0dGluZ3Moc3RhdGUuc2V0dGluZ3MpLFxyXG4gICAgICAgICAgICBidXN5OiB0aGlzLmFjdGl2ZUltcG9ydCAhPT0gbnVsbCB8fCB0aGlzLmhvc3QuaXNJbXBvcnRCdXN5KCksXHJcbiAgICAgICAgICAgIGRvY3VtZW50OiBzdGF0ZS5kb2N1bWVudCA/IHtcclxuICAgICAgICAgICAgICAgIGZpbGVOYW1lOiBzdGF0ZS5kb2N1bWVudC5maWxlTmFtZSxcclxuICAgICAgICAgICAgICAgIHNvdXJjZVVybDogc3RhdGUuZG9jdW1lbnQuc291cmNlVXJsLFxyXG4gICAgICAgICAgICAgICAgbm9kZUNvdW50OiBpbmRleFRyZWUoc3RhdGUuZG9jdW1lbnQudHJlZSkubGVuZ3RoLFxyXG4gICAgICAgICAgICAgICAgZG9jdW1lbnRTZXNzaW9uSWQ6IHNlc3Npb25WYWxpZCA/IHRoaXMuc2Vzc2lvbj8uaWQgOiB1bmRlZmluZWQsXHJcbiAgICAgICAgICAgIH0gOiBudWxsLFxyXG4gICAgICAgIH07XHJcbiAgICB9XHJcblxyXG4gICAgcHJpdmF0ZSBhc3luYyBmZXRjaERvY3VtZW50KHBhcmFtczogdW5rbm93bik6IFByb21pc2U8dW5rbm93bj4ge1xyXG4gICAgICAgIGlmICh0aGlzLmFjdGl2ZUltcG9ydCB8fCB0aGlzLmhvc3QuaXNJbXBvcnRCdXN5KCkpIHtcclxuICAgICAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdCVVNZJywgJ+W9k+WJjeW3suacieaTjeS9nOato+WcqOaJp+ihjO+8jOivt+etieW+heaIluWFiOWPlua2iOOAgicsIHRydWUpO1xyXG4gICAgICAgIH1cclxuICAgICAgICBjb25zdCBpbnB1dCA9IHJlY29yZChwYXJhbXMpO1xyXG4gICAgICAgIGNvbnN0IHNvdXJjZVVybCA9IHJlcXVpcmVkU3RyaW5nKGlucHV0LnNvdXJjZVVybCwgJ3NvdXJjZVVybCcpO1xyXG4gICAgICAgIGNvbnN0IHN0YXRlID0gYXdhaXQgdGhpcy5ob3N0LmdldFN0YXRlKCk7XHJcbiAgICAgICAgaWYgKCFzdGF0ZS52YXVsdC5oYXNUb2tlbikge1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ1RPS0VOX05PVF9DT05GSUdVUkVEJywgJ+WwmuacqumFjee9riBGaWdtYSBQZXJzb25hbCBBY2Nlc3MgVG9rZW7jgIInKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgdHJ5IHtcclxuICAgICAgICAgICAgcGFyc2VGaWdtYVNvdXJjZShzb3VyY2VVcmwpO1xyXG4gICAgICAgIH0gY2F0Y2gge1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ0lOVkFMSURfRklHTUFfU09VUkNFJywgJ+S7heaUr+aMgeacieaViOeahCBmaWdtYS5jb20g5paH5Lu244CB6K6+6K6h44CB5Y6f5Z6L5oiWIEZpZ0phbSDpk77mjqXjgIInKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgY29uc3QgZG9jdW1lbnQgPSBhd2FpdCB0aGlzLmhvc3QuZmV0Y2hEb2N1bWVudChzb3VyY2VVcmwpO1xyXG4gICAgICAgIGNvbnN0IGlkID0gcmFuZG9tQnl0ZXMoMTgpLnRvU3RyaW5nKCdiYXNlNjR1cmwnKTtcclxuICAgICAgICB0aGlzLnNlc3Npb24gPSB7XHJcbiAgICAgICAgICAgIGlkLFxyXG4gICAgICAgICAgICBob3N0UmV2aXNpb246IHRoaXMuaG9zdC5nZXREb2N1bWVudFJldmlzaW9uKCksXHJcbiAgICAgICAgICAgIHJldmlzaW9uOiAwLFxyXG4gICAgICAgICAgICBmaWxlS2V5OiBkb2N1bWVudC5maWxlS2V5LFxyXG4gICAgICAgICAgICBzb3VyY2VVcmw6IGRvY3VtZW50LnNvdXJjZVVybCxcclxuICAgICAgICAgICAgcm9vdElkczogbmV3IFNldChkb2N1bWVudC50cmVlLm1hcCgobm9kZSkgPT4gbm9kZS5pZCkpLFxyXG4gICAgICAgIH07XHJcbiAgICAgICAgcmV0dXJuIHtcclxuICAgICAgICAgICAgZG9jdW1lbnRTZXNzaW9uSWQ6IGlkLFxyXG4gICAgICAgICAgICBmaWxlTmFtZTogZG9jdW1lbnQuZmlsZU5hbWUsXHJcbiAgICAgICAgICAgIHNvdXJjZVVybDogZG9jdW1lbnQuc291cmNlVXJsLFxyXG4gICAgICAgICAgICBub2RlQ291bnQ6IGluZGV4VHJlZShkb2N1bWVudC50cmVlKS5sZW5ndGgsXHJcbiAgICAgICAgICAgIGZvbnRzOiBkb2N1bWVudC5mb250cyxcclxuICAgICAgICAgICAgcm9vdHM6IGRvY3VtZW50LnRyZWUubWFwKChub2RlKSA9PiAoe1xyXG4gICAgICAgICAgICAgICAgbm9kZUlkOiBub2RlLmlkLFxyXG4gICAgICAgICAgICAgICAgbmFtZTogbm9kZS5uYW1lLFxyXG4gICAgICAgICAgICAgICAgdHlwZTogbm9kZS50eXBlLFxyXG4gICAgICAgICAgICAgICAgd2lkdGg6IG5vZGUud2lkdGgsXHJcbiAgICAgICAgICAgICAgICBoZWlnaHQ6IG5vZGUuaGVpZ2h0LFxyXG4gICAgICAgICAgICAgICAgY2hpbGRDb3VudDogbm9kZS5jaGlsZHJlbi5sZW5ndGgsXHJcbiAgICAgICAgICAgIH0pKSxcclxuICAgICAgICB9O1xyXG4gICAgfVxyXG5cclxuICAgIHByaXZhdGUgYXN5bmMgY3VycmVudERvY3VtZW50KHBhcmFtczogUmVjb3JkPHN0cmluZywgdW5rbm93bj4pOiBQcm9taXNlPHsgc2Vzc2lvbjogQWN0aXZlTWNwRG9jdW1lbnQ7IGRvY3VtZW50OiBQbHVnaW5Eb2N1bWVudER0bzsgc3RhdGU6IFBsdWdpblN0YXRlRHRvIH0+IHtcclxuICAgICAgICBjb25zdCBzZXNzaW9uSWQgPSByZXF1aXJlZFN0cmluZyhwYXJhbXMuZG9jdW1lbnRTZXNzaW9uSWQsICdkb2N1bWVudFNlc3Npb25JZCcsIDI1Nik7XHJcbiAgICAgICAgY29uc3Qgc2Vzc2lvbiA9IHRoaXMuc2Vzc2lvbjtcclxuICAgICAgICBpZiAoIXNlc3Npb24gfHwgc2Vzc2lvbi5pZCAhPT0gc2Vzc2lvbklkIHx8IHNlc3Npb24uaG9zdFJldmlzaW9uICE9PSB0aGlzLmhvc3QuZ2V0RG9jdW1lbnRSZXZpc2lvbigpKSB7XHJcbiAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignU1RBTEVfRE9DVU1FTlRfU0VTU0lPTicsICfmlofmoaPkvJror53lt7LlpLHmlYjvvIzor7fph43mlrDor7vlj5YgRmlnbWEg6ZO+5o6l44CCJyk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IHN0YXRlID0gYXdhaXQgdGhpcy5ob3N0LmdldFN0YXRlKCk7XHJcbiAgICAgICAgY29uc3QgZG9jdW1lbnQgPSBzdGF0ZS5kb2N1bWVudDtcclxuICAgICAgICBpZiAoIWRvY3VtZW50IHx8IGRvY3VtZW50LmZpbGVLZXkgIT09IHNlc3Npb24uZmlsZUtleSB8fCBkb2N1bWVudC5zb3VyY2VVcmwgIT09IHNlc3Npb24uc291cmNlVXJsKSB7XHJcbiAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignU1RBTEVfRE9DVU1FTlRfU0VTU0lPTicsICflvZPliY3mj5Lku7bmlofmoaPlt7Llj5jljJbvvIzor7fph43mlrDor7vlj5YgRmlnbWEg6ZO+5o6l44CCJyk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHJldHVybiB7IHNlc3Npb24sIGRvY3VtZW50LCBzdGF0ZSB9O1xyXG4gICAgfVxyXG5cclxuICAgIHByaXZhdGUgYXN5bmMgbGlzdE5vZGVzKHBhcmFtczogdW5rbm93bik6IFByb21pc2U8dW5rbm93bj4ge1xyXG4gICAgICAgIGNvbnN0IGlucHV0ID0gcmVjb3JkKHBhcmFtcyk7XHJcbiAgICAgICAgY29uc3QgeyBzZXNzaW9uLCBkb2N1bWVudCwgc3RhdGUgfSA9IGF3YWl0IHRoaXMuY3VycmVudERvY3VtZW50KGlucHV0KTtcclxuICAgICAgICBjb25zdCB7IGFsbCwgc2F2ZWQ6IG92ZXJyaWRlcywgcHJlZmVycmVkQWN0aW9ucywgZWZmZWN0aXZlIH0gPSByZXNvbHZlZE5vZGVQcmV2aWV3KGRvY3VtZW50LCBzdGF0ZS5zZXR0aW5ncyk7XHJcbiAgICAgICAgY29uc3QgYnlJZCA9IG5ldyBNYXAoYWxsLm1hcCgoaXRlbSkgPT4gW2l0ZW0ubm9kZS5pZCwgaXRlbV0pKTtcclxuICAgICAgICBjb25zdCByb290Tm9kZUlkID0gdHlwZW9mIGlucHV0LnJvb3ROb2RlSWQgPT09ICdzdHJpbmcnICYmIGlucHV0LnJvb3ROb2RlSWQudHJpbSgpXHJcbiAgICAgICAgICAgID8gaW5wdXQucm9vdE5vZGVJZC50cmltKClcclxuICAgICAgICAgICAgOiB1bmRlZmluZWQ7XHJcbiAgICAgICAgY29uc3Qgcm9vdEl0ZW0gPSByb290Tm9kZUlkID8gYnlJZC5nZXQocm9vdE5vZGVJZCkgOiB1bmRlZmluZWQ7XHJcbiAgICAgICAgaWYgKHJvb3ROb2RlSWQgJiYgIXJvb3RJdGVtKSB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ05PREVfTk9UX0ZPVU5EJywgYOiKgueCuSAke3Jvb3ROb2RlSWR9IOS4jeWtmOWcqOOAgmApO1xyXG4gICAgICAgIGNvbnN0IG1heERlcHRoID0gYm91bmRlZEludGVnZXIoaW5wdXQuZGVwdGgsIDgsIDAsIDMyLCAnZGVwdGgnKTtcclxuICAgICAgICBjb25zdCBsaW1pdCA9IGJvdW5kZWRJbnRlZ2VyKGlucHV0LmxpbWl0LCA1MCwgMSwgMjAwLCAnbGltaXQnKTtcclxuICAgICAgICBjb25zdCBzZWFyY2ggPSB0eXBlb2YgaW5wdXQuc2VhcmNoID09PSAnc3RyaW5nJyA/IGlucHV0LnNlYXJjaC50cmltKCkudG9Mb2NhbGVMb3dlckNhc2UoKSA6ICcnO1xyXG4gICAgICAgIGNvbnN0IHR5cGVzID0gb3B0aW9uYWxTdHJpbmdBcnJheShpbnB1dC50eXBlcywgJ3R5cGVzJyk7XHJcbiAgICAgICAgY29uc3QgYWN0aW9ucyA9IG9wdGlvbmFsU3RyaW5nQXJyYXkoaW5wdXQuYWN0aW9ucywgJ2FjdGlvbnMnKTtcclxuICAgICAgICBjb25zdCBraW5kcyA9IG9wdGlvbmFsU3RyaW5nQXJyYXkoaW5wdXQua2luZHMsICdraW5kcycpO1xyXG4gICAgICAgIGNvbnN0IHdhcm5pbmdPbmx5ID0gaW5wdXQud2FybmluZ09ubHkgPT09IHRydWU7XHJcbiAgICAgICAgY29uc3Qgcm9vdERlcHRoID0gcm9vdEl0ZW0/LmRlcHRoID8/IDA7XHJcbiAgICAgICAgY29uc3QgZGVzY2VuZGFudHMgPSByb290SXRlbVxyXG4gICAgICAgICAgICA/IG5ldyBTZXQoaW5kZXhUcmVlKFtyb290SXRlbS5ub2RlXSkubWFwKChpdGVtKSA9PiBpdGVtLm5vZGUuaWQpKVxyXG4gICAgICAgICAgICA6IG51bGw7XHJcbiAgICAgICAgY29uc3QgY2FuZGlkYXRlcyA9IGFsbC5maWx0ZXIoKGl0ZW0pID0+IHtcclxuICAgICAgICAgICAgaWYgKGRlc2NlbmRhbnRzICYmICFkZXNjZW5kYW50cy5oYXMoaXRlbS5ub2RlLmlkKSkgcmV0dXJuIGZhbHNlO1xyXG4gICAgICAgICAgICBpZiAoaXRlbS5kZXB0aCAtIHJvb3REZXB0aCA+IG1heERlcHRoKSByZXR1cm4gZmFsc2U7XHJcbiAgICAgICAgICAgIGNvbnN0IHNhdmVkID0gb3ZlcnJpZGVzLmdldChpdGVtLm5vZGUuaWQpO1xyXG4gICAgICAgICAgICBjb25zdCBjb2Nvc05hbWUgPSBzYXZlZD8ubmFtZSA/PyBpdGVtLm5vZGUubmFtZTtcclxuICAgICAgICAgICAgY29uc3QgYWN0aW9uID0gZWZmZWN0aXZlLmFjdGlvbnMuZ2V0KGl0ZW0ubm9kZS5pZCkgPz8gc21hcnRBY3Rpb25Gb3JOb2RlKGl0ZW0ubm9kZSk7XHJcbiAgICAgICAgICAgIGNvbnN0IGtpbmQgPSBlZmZlY3RpdmVLaW5kRm9yTm9kZShcclxuICAgICAgICAgICAgICAgIGl0ZW0ubm9kZSxcclxuICAgICAgICAgICAgICAgIHNhdmVkPy5leHBsaWNpdCA9PT0gdHJ1ZSA/IHNhdmVkLmtpbmQgOiBpdGVtLm5vZGUua2luZCxcclxuICAgICAgICAgICAgICAgIGFjdGlvbixcclxuICAgICAgICAgICAgICAgIHNlbGVjdGVkQ29tbW9uTGlzdChpdGVtLm5vZGUsIHNhdmVkKSAmJiBhY3Rpb24gPT09ICdnZW5lcmF0ZSdcclxuICAgICAgICAgICAgICAgICAgICAmJiAoc2F2ZWQ/LmV4cGxpY2l0ID09PSB0cnVlID8gc2F2ZWQua2luZCA6IGl0ZW0ubm9kZS5raW5kKSA9PT0gJ2NvbW1vbkxpc3QnXHJcbiAgICAgICAgICAgICAgICAgICAgPyBmYWxzZSA6IHNhdmVkPy5leHBsaWNpdCA9PT0gdHJ1ZSA/IHNhdmVkLm5pbmVTbGljZSA6IGl0ZW0ubm9kZS5wYXRjaENhbmRpZGF0ZSxcclxuICAgICAgICAgICAgKTtcclxuICAgICAgICAgICAgaWYgKHNlYXJjaCAmJiAhYCR7aXRlbS5ub2RlLm5hbWV9XFxuJHtjb2Nvc05hbWV9XFxuJHtpdGVtLnBhdGguam9pbignLycpfWAudG9Mb2NhbGVMb3dlckNhc2UoKS5pbmNsdWRlcyhzZWFyY2gpKSByZXR1cm4gZmFsc2U7XHJcbiAgICAgICAgICAgIGlmICh0eXBlcyAmJiAhdHlwZXMuaW5jbHVkZXMoaXRlbS5ub2RlLnR5cGUpKSByZXR1cm4gZmFsc2U7XHJcbiAgICAgICAgICAgIGlmIChhY3Rpb25zICYmICFhY3Rpb25zLmluY2x1ZGVzKGFjdGlvbikpIHJldHVybiBmYWxzZTtcclxuICAgICAgICAgICAgaWYgKGtpbmRzICYmICFraW5kcy5pbmNsdWRlcyhraW5kKSkgcmV0dXJuIGZhbHNlO1xyXG4gICAgICAgICAgICBpZiAod2FybmluZ09ubHkgJiYgKGFjdGlvbiA9PT0gJ2VtcHR5JyB8fCAhaXRlbS5ub2RlLndhcm5pbmcpKSByZXR1cm4gZmFsc2U7XHJcbiAgICAgICAgICAgIHJldHVybiB0cnVlO1xyXG4gICAgICAgIH0pO1xyXG4gICAgICAgIGNvbnN0IHF1ZXJ5SGFzaCA9IHN0YWJsZUhhc2goe1xyXG4gICAgICAgICAgICByb290Tm9kZUlkOiByb290Tm9kZUlkID8/IG51bGwsXHJcbiAgICAgICAgICAgIHNlYXJjaCxcclxuICAgICAgICAgICAgdHlwZXM6IHR5cGVzID8gWy4uLnR5cGVzXS5zb3J0KCkgOiBudWxsLFxyXG4gICAgICAgICAgICBhY3Rpb25zOiBhY3Rpb25zID8gWy4uLmFjdGlvbnNdLnNvcnQoKSA6IG51bGwsXHJcbiAgICAgICAgICAgIGtpbmRzOiBraW5kcyA/IFsuLi5raW5kc10uc29ydCgpIDogbnVsbCxcclxuICAgICAgICAgICAgd2FybmluZ09ubHksXHJcbiAgICAgICAgICAgIGltcG9ydEhpZGRlbkxheWVyczogc3RhdGUuc2V0dGluZ3MuaW1wb3J0SGlkZGVuTGF5ZXJzICE9PSBmYWxzZSxcclxuICAgICAgICAgICAgZGVwdGg6IG1heERlcHRoLFxyXG4gICAgICAgICAgICBsaW1pdCxcclxuICAgICAgICAgICAgb3ZlcnJpZGVzOiBbLi4uZG9jdW1lbnQubm9kZU92ZXJyaWRlc11cclxuICAgICAgICAgICAgICAgIC5zb3J0KChsZWZ0LCByaWdodCkgPT4gbGVmdC5pZC5sb2NhbGVDb21wYXJlKHJpZ2h0LmlkKSlcclxuICAgICAgICAgICAgICAgIC5tYXAoKGl0ZW0pID0+ICh7XHJcbiAgICAgICAgICAgICAgICAgICAgaWQ6IGl0ZW0uaWQsXHJcbiAgICAgICAgICAgICAgICAgICAgYWN0aW9uOiBpdGVtLmFjdGlvbixcclxuICAgICAgICAgICAgICAgICAgICBraW5kOiBpdGVtLmtpbmQsXHJcbiAgICAgICAgICAgICAgICAgICAgbmluZVNsaWNlOiBpdGVtLm5pbmVTbGljZSxcclxuICAgICAgICAgICAgICAgICAgICBleHBsaWNpdDogaXRlbS5leHBsaWNpdCA9PT0gdHJ1ZSxcclxuICAgICAgICAgICAgICAgICAgICBuYW1lOiBpdGVtLm5hbWUgPz8gbnVsbCxcclxuICAgICAgICAgICAgICAgICAgICBjb21tb25MaXN0UHJlZmFiOiBpdGVtLmNvbW1vbkxpc3RQcmVmYWIgPz8gbnVsbCxcclxuICAgICAgICAgICAgICAgIH0pKSxcclxuICAgICAgICB9KTtcclxuICAgICAgICBjb25zdCBvZmZzZXQgPSBkZWNvZGVDdXJzb3IoaW5wdXQuY3Vyc29yLCBzZXNzaW9uLmlkLCBzZXNzaW9uLnJldmlzaW9uLCBxdWVyeUhhc2gpO1xyXG4gICAgICAgIGNvbnN0IHBhZ2UgPSBjYW5kaWRhdGVzLnNsaWNlKG9mZnNldCwgb2Zmc2V0ICsgbGltaXQpO1xyXG4gICAgICAgIGNvbnN0IG5vZGVzID0gcGFnZS5tYXAoKGl0ZW0pID0+IHtcclxuICAgICAgICAgICAgY29uc3Qgc2F2ZWQgPSBvdmVycmlkZXMuZ2V0KGl0ZW0ubm9kZS5pZCk7XHJcbiAgICAgICAgICAgIGNvbnN0IHByZWZlcnJlZEFjdGlvbiA9IHByZWZlcnJlZEFjdGlvbnMuZ2V0KGl0ZW0ubm9kZS5pZCkgPz8gc21hcnRBY3Rpb25Gb3JOb2RlKGl0ZW0ubm9kZSk7XHJcbiAgICAgICAgICAgIGNvbnN0IGFjdGlvbiA9IGVmZmVjdGl2ZS5hY3Rpb25zLmdldChpdGVtLm5vZGUuaWQpID8/IHByZWZlcnJlZEFjdGlvbjtcclxuICAgICAgICAgICAgY29uc3QgY29tbW9uTGlzdFByZWZhYiA9IHNlbGVjdGVkQ29tbW9uTGlzdChpdGVtLm5vZGUsIHNhdmVkKTtcclxuICAgICAgICAgICAgY29uc3QgY29uZmlndXJlZEtpbmQgPSBzYXZlZD8uZXhwbGljaXQgPT09IHRydWUgPyBzYXZlZC5raW5kIDogaXRlbS5ub2RlLmtpbmQ7XHJcbiAgICAgICAgICAgIGNvbnN0IG5pbmVTbGljZSA9IGFjdGlvbiA9PT0gJ2VtcHR5JyB8fCAoY29tbW9uTGlzdFByZWZhYiAmJiBhY3Rpb24gPT09ICdnZW5lcmF0ZScgJiYgY29uZmlndXJlZEtpbmQgPT09ICdjb21tb25MaXN0JylcclxuICAgICAgICAgICAgICAgID8gZmFsc2UgOiBzYXZlZD8uZXhwbGljaXQgPT09IHRydWUgPyBzYXZlZC5uaW5lU2xpY2UgOiBpdGVtLm5vZGUucGF0Y2hDYW5kaWRhdGU7XHJcbiAgICAgICAgICAgIHJldHVybiB7XHJcbiAgICAgICAgICAgICAgICBub2RlSWQ6IGl0ZW0ubm9kZS5pZCxcclxuICAgICAgICAgICAgICAgIHBhcmVudE5vZGVJZDogaXRlbS5wYXJlbnROb2RlSWQsXHJcbiAgICAgICAgICAgICAgICBkZXB0aDogaXRlbS5kZXB0aCAtIHJvb3REZXB0aCxcclxuICAgICAgICAgICAgICAgIHBhdGg6IGl0ZW0ucGF0aC5qb2luKCcvJyksXHJcbiAgICAgICAgICAgICAgICBmaWdtYU5hbWU6IGl0ZW0ubm9kZS5uYW1lLFxyXG4gICAgICAgICAgICAgICAgY29jb3NOYW1lOiBzYXZlZD8ubmFtZSA/PyBpdGVtLm5vZGUubmFtZSxcclxuICAgICAgICAgICAgICAgIHJlbmFtZWQ6IEJvb2xlYW4oc2F2ZWQ/Lm5hbWUgJiYgc2F2ZWQubmFtZSAhPT0gaXRlbS5ub2RlLm5hbWUpLFxyXG4gICAgICAgICAgICAgICAgdHlwZTogaXRlbS5ub2RlLnR5cGUsXHJcbiAgICAgICAgICAgICAgICB2aXNpYmxlOiBpdGVtLm5vZGUudmlzaWJsZSxcclxuICAgICAgICAgICAgICAgIHdpZHRoOiBpdGVtLm5vZGUud2lkdGgsXHJcbiAgICAgICAgICAgICAgICBoZWlnaHQ6IGl0ZW0ubm9kZS5oZWlnaHQsXHJcbiAgICAgICAgICAgICAgICBjaGlsZENvdW50OiBpdGVtLm5vZGUuY2hpbGRyZW4ubGVuZ3RoLFxyXG4gICAgICAgICAgICAgICAgcHJlZmVycmVkQWN0aW9uLFxyXG4gICAgICAgICAgICAgICAgYWN0aW9uLFxyXG4gICAgICAgICAgICAgICAga2luZDogZWZmZWN0aXZlS2luZEZvck5vZGUoXHJcbiAgICAgICAgICAgICAgICAgICAgaXRlbS5ub2RlLFxyXG4gICAgICAgICAgICAgICAgICAgIHNhdmVkPy5leHBsaWNpdCA9PT0gdHJ1ZSA/IHNhdmVkLmtpbmQgOiBpdGVtLm5vZGUua2luZCxcclxuICAgICAgICAgICAgICAgICAgICBhY3Rpb24sXHJcbiAgICAgICAgICAgICAgICAgICAgbmluZVNsaWNlLFxyXG4gICAgICAgICAgICAgICAgKSxcclxuICAgICAgICAgICAgICAgIG5pbmVTbGljZSxcclxuICAgICAgICAgICAgICAgIGV4cGxpY2l0OiBzYXZlZD8uZXhwbGljaXQgPT09IHRydWUsXHJcbiAgICAgICAgICAgICAgICBzdXBwcmVzc2VkOiBlZmZlY3RpdmUuc3VwcHJlc3NlZC5oYXMoaXRlbS5ub2RlLmlkKSxcclxuICAgICAgICAgICAgICAgIHBhdGNoQ2FuZGlkYXRlOiBpdGVtLm5vZGUucGF0Y2hDYW5kaWRhdGUsXHJcbiAgICAgICAgICAgICAgICBzbGljZU1vZGU6IGl0ZW0ubm9kZS5zbGljZU1vZGUsXHJcbiAgICAgICAgICAgICAgICByZWFzb246IGFjdGlvbiA9PT0gJ2VtcHR5JyA/ICdlbXB0eS1ub2RlJyA6IHNhdmVkPy5leHBsaWNpdCA9PT0gdHJ1ZSA/ICd1c2VyLW92ZXJyaWRlJyA6IGl0ZW0ubm9kZS5yZWFzb24sXHJcbiAgICAgICAgICAgICAgICBmb2xkOiBzYXZlZD8uZXhwbGljaXQgPT09IHRydWUgfHwgQm9vbGVhbihzYXZlZD8ubmFtZSkgPyB1bmRlZmluZWQgOiBpdGVtLm5vZGUuZm9sZCxcclxuICAgICAgICAgICAgICAgIHdhcm5pbmc6IGFjdGlvbiA9PT0gJ2VtcHR5JyA/IHVuZGVmaW5lZCA6IGl0ZW0ubm9kZS53YXJuaW5nLFxyXG4gICAgICAgICAgICAgICAgLi4uKGNvbW1vbkxpc3RQcmVmYWIgPyB7IGNvbW1vbkxpc3RQcmVmYWIgfSA6IHt9KSxcclxuICAgICAgICAgICAgfTtcclxuICAgICAgICB9KTtcclxuICAgICAgICBjb25zdCBuZXh0T2Zmc2V0ID0gb2Zmc2V0ICsgcGFnZS5sZW5ndGg7XHJcbiAgICAgICAgcmV0dXJuIHtcclxuICAgICAgICAgICAgdG90YWxDb3VudDogY2FuZGlkYXRlcy5sZW5ndGgsXHJcbiAgICAgICAgICAgIGNvdW50OiBub2Rlcy5sZW5ndGgsXHJcbiAgICAgICAgICAgIG5vZGVzLFxyXG4gICAgICAgICAgICBoYXNNb3JlOiBuZXh0T2Zmc2V0IDwgY2FuZGlkYXRlcy5sZW5ndGgsXHJcbiAgICAgICAgICAgIG5leHRDdXJzb3I6IG5leHRPZmZzZXQgPCBjYW5kaWRhdGVzLmxlbmd0aFxyXG4gICAgICAgICAgICAgICAgPyBlbmNvZGVDdXJzb3Ioc2Vzc2lvbi5pZCwgc2Vzc2lvbi5yZXZpc2lvbiwgbmV4dE9mZnNldCwgcXVlcnlIYXNoKVxyXG4gICAgICAgICAgICAgICAgOiB1bmRlZmluZWQsXHJcbiAgICAgICAgfTtcclxuICAgIH1cclxuXHJcbiAgICBwcml2YXRlIGFzeW5jIGdldFByZXZpZXcocGFyYW1zOiB1bmtub3duKTogUHJvbWlzZTx1bmtub3duPiB7XHJcbiAgICAgICAgaWYgKHRoaXMuYWN0aXZlSW1wb3J0IHx8IHRoaXMuaG9zdC5pc0ltcG9ydEJ1c3koKSkge1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ0JVU1knLCAn5b2T5YmN5bey5pyJ5pON5L2c5q2j5Zyo5omn6KGM77yM6K+3562J5b6F5oiW5YWI5Y+W5raI44CCJywgdHJ1ZSk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IGlucHV0ID0gcmVjb3JkKHBhcmFtcyk7XHJcbiAgICAgICAgY29uc3QgeyBkb2N1bWVudCB9ID0gYXdhaXQgdGhpcy5jdXJyZW50RG9jdW1lbnQoaW5wdXQpO1xyXG4gICAgICAgIGNvbnN0IG5vZGVJZCA9IHJlcXVpcmVkU3RyaW5nKGlucHV0Lm5vZGVJZCwgJ25vZGVJZCcsIDI1Nik7XHJcbiAgICAgICAgaWYgKCFpbmRleFRyZWUoZG9jdW1lbnQudHJlZSkuc29tZSgoaXRlbSkgPT4gaXRlbS5ub2RlLmlkID09PSBub2RlSWQpKSB7XHJcbiAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignTk9ERV9OT1RfRk9VTkQnLCBg6IqC54K5ICR7bm9kZUlkfSDkuI3lrZjlnKjjgIJgKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgcmV0dXJuIHRoaXMuaG9zdC5nZXRQcmV2aWV3KG5vZGVJZCk7XHJcbiAgICB9XHJcblxyXG4gICAgcHJpdmF0ZSBidWlsZFNldHRpbmdzKFxyXG4gICAgICAgIGRvY3VtZW50OiBQbHVnaW5Eb2N1bWVudER0byxcclxuICAgICAgICBzdGF0ZTogUGx1Z2luU3RhdGVEdG8sXHJcbiAgICAgICAgdmFsdWU6IHVua25vd24sXHJcbiAgICApOiB7IHBhdGNoOiBQYXJ0aWFsPEltcG9ydFNldHRpbmdzPjsgc2V0dGluZ3M6IEltcG9ydFNldHRpbmdzIH0ge1xyXG4gICAgICAgIGNvbnN0IHBhdGNoID0gcmVjb3JkKHZhbHVlKTtcclxuICAgICAgICBjb25zdCBhbGxvd2VkS2V5cyA9IG5ldyBTZXQoW1xyXG4gICAgICAgICAgICAnYXNzZXRGb2xkZXInLFxyXG4gICAgICAgICAgICAncHJlZmFiRm9sZGVyJyxcclxuICAgICAgICAgICAgJ3NjYWxlJyxcclxuICAgICAgICAgICAgJ3VwZGF0ZUV4aXN0aW5nJyxcclxuICAgICAgICAgICAgJ3JlZnJlc2hBc3NldHMnLFxyXG4gICAgICAgICAgICAnYXV0b1NhdmUnLFxyXG4gICAgICAgICAgICAnaW1wb3J0SGlkZGVuTGF5ZXJzJyxcclxuICAgICAgICAgICAgJ2ZvbnRNYXAnLFxyXG4gICAgICAgIF0pO1xyXG4gICAgICAgIGNvbnN0IGtleXMgPSBPYmplY3Qua2V5cyhwYXRjaCk7XHJcbiAgICAgICAgaWYgKCFrZXlzLmxlbmd0aCB8fCBrZXlzLnNvbWUoKGtleSkgPT4gIWFsbG93ZWRLZXlzLmhhcyhrZXkpKSkge1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ0lOVkFMSURfU0VUVElOR1MnLCAnc2V0dGluZ3Mg5b+F6aG75YyF5ZCr6Iez5bCR5LiA5Liq5Y+X5pSv5oyB55qE6K6+572u5a2X5q6144CCJyk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IG5vcm1hbGl6ZWQ6IFBhcnRpYWw8SW1wb3J0U2V0dGluZ3M+ID0geyBzb3VyY2VVcmw6IGRvY3VtZW50LnNvdXJjZVVybCB9O1xyXG4gICAgICAgIGNvbnN0IHNldHRpbmdzOiBJbXBvcnRTZXR0aW5ncyA9IHtcclxuICAgICAgICAgICAgLi4uc3RhdGUuc2V0dGluZ3MsXHJcbiAgICAgICAgICAgIHNvdXJjZVVybDogZG9jdW1lbnQuc291cmNlVXJsLFxyXG4gICAgICAgIH07XHJcbiAgICAgICAgaWYgKHBhdGNoLmFzc2V0Rm9sZGVyICE9PSB1bmRlZmluZWQpIHtcclxuICAgICAgICAgICAgc2V0dGluZ3MuYXNzZXRGb2xkZXIgPSBzYWZlUmVsYXRpdmVBc3NldEZvbGRlcihwYXRjaC5hc3NldEZvbGRlciwgJ2Fzc2V0Rm9sZGVyJyk7XHJcbiAgICAgICAgICAgIG5vcm1hbGl6ZWQuYXNzZXRGb2xkZXIgPSBzZXR0aW5ncy5hc3NldEZvbGRlcjtcclxuICAgICAgICB9XHJcbiAgICAgICAgaWYgKHBhdGNoLnByZWZhYkZvbGRlciAhPT0gdW5kZWZpbmVkKSB7XHJcbiAgICAgICAgICAgIHNldHRpbmdzLnByZWZhYkZvbGRlciA9IHNhZmVSZWxhdGl2ZUFzc2V0Rm9sZGVyKHBhdGNoLnByZWZhYkZvbGRlciwgJ3ByZWZhYkZvbGRlcicpO1xyXG4gICAgICAgICAgICBub3JtYWxpemVkLnByZWZhYkZvbGRlciA9IHNldHRpbmdzLnByZWZhYkZvbGRlcjtcclxuICAgICAgICB9XHJcbiAgICAgICAgaWYgKHBhdGNoLnNjYWxlICE9PSB1bmRlZmluZWQpIHtcclxuICAgICAgICAgICAgaWYgKHR5cGVvZiBwYXRjaC5zY2FsZSAhPT0gJ251bWJlcicgfHwgIU51bWJlci5pc0Zpbml0ZShwYXRjaC5zY2FsZSkgfHwgcGF0Y2guc2NhbGUgPCAwLjI1IHx8IHBhdGNoLnNjYWxlID4gNCkge1xyXG4gICAgICAgICAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdJTlZBTElEX1NFVFRJTkdTJywgJ3NjYWxlIOW/hemhu+aYryAwLjI14oCTNCDkuYvpl7TnmoTmlbDlrZfjgIInKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBzZXR0aW5ncy5zY2FsZSA9IHBhdGNoLnNjYWxlO1xyXG4gICAgICAgICAgICBub3JtYWxpemVkLnNjYWxlID0gcGF0Y2guc2NhbGU7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGZvciAoY29uc3Qga2V5IG9mIFsndXBkYXRlRXhpc3RpbmcnLCAncmVmcmVzaEFzc2V0cycsICdhdXRvU2F2ZScsICdpbXBvcnRIaWRkZW5MYXllcnMnXSBhcyBjb25zdCkge1xyXG4gICAgICAgICAgICBpZiAocGF0Y2hba2V5XSAhPT0gdW5kZWZpbmVkKSB7XHJcbiAgICAgICAgICAgICAgICBpZiAodHlwZW9mIHBhdGNoW2tleV0gIT09ICdib29sZWFuJykgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdJTlZBTElEX1NFVFRJTkdTJywgYCR7a2V5fSDlv4XpobvmmK/luIPlsJTlgLzjgIJgKTtcclxuICAgICAgICAgICAgICAgIHNldHRpbmdzW2tleV0gPSBwYXRjaFtrZXldO1xyXG4gICAgICAgICAgICAgICAgbm9ybWFsaXplZFtrZXldID0gcGF0Y2hba2V5XTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgIH1cclxuICAgICAgICBpZiAocGF0Y2guZm9udE1hcCAhPT0gdW5kZWZpbmVkKSB7XHJcbiAgICAgICAgICAgIGlmICghcGF0Y2guZm9udE1hcCB8fCB0eXBlb2YgcGF0Y2guZm9udE1hcCAhPT0gJ29iamVjdCcgfHwgQXJyYXkuaXNBcnJheShwYXRjaC5mb250TWFwKSkge1xyXG4gICAgICAgICAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdJTlZBTElEX1NFVFRJTkdTJywgJ2ZvbnRNYXAg5b+F6aG75piv5a+56LGh44CCJyk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgY29uc3QgZm9udE1hcDogUmVjb3JkPHN0cmluZywgc3RyaW5nPiA9IHt9O1xyXG4gICAgICAgICAgICBmb3IgKGNvbnN0IFtmb250LCB1cmxdIG9mIE9iamVjdC5lbnRyaWVzKHBhdGNoLmZvbnRNYXAgYXMgUmVjb3JkPHN0cmluZywgdW5rbm93bj4pKSB7XHJcbiAgICAgICAgICAgICAgICBpZiAoIWZvbnQudHJpbSgpIHx8IHR5cGVvZiB1cmwgIT09ICdzdHJpbmcnIHx8ICh1cmwgJiYgIXVybC5zdGFydHNXaXRoKCdkYjovL2Fzc2V0cy8nKSkpIHtcclxuICAgICAgICAgICAgICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ0lOVkFMSURfU0VUVElOR1MnLCAnZm9udE1hcCDlj6rog73lvJXnlKggZGI6Ly9hc3NldHMg5LiL55qE5a2X5L2T6LWE5rqQ44CCJyk7XHJcbiAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICBmb250TWFwW2ZvbnQudHJpbSgpXSA9IHVybC50cmltKCk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgc2V0dGluZ3MuZm9udE1hcCA9IGZvbnRNYXA7XHJcbiAgICAgICAgICAgIG5vcm1hbGl6ZWQuZm9udE1hcCA9IGZvbnRNYXA7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHJldHVybiB7IHBhdGNoOiBub3JtYWxpemVkLCBzZXR0aW5ncyB9O1xyXG4gICAgfVxyXG5cclxuICAgIHByaXZhdGUgYXBwbHlTZXR0aW5ncyhwYXJhbXM6IHVua25vd24sIGluY3JlbWVudFJldmlzaW9uID0gdHJ1ZSk6IFByb21pc2U8SW1wb3J0U2V0dGluZ3M+IHtcclxuICAgICAgICBjb25zdCBpbnB1dCA9IHJlY29yZChwYXJhbXMpO1xyXG4gICAgICAgIGNvbnN0IG9wZXJhdGlvbiA9IGFzeW5jICgpID0+IHtcclxuICAgICAgICAgICAgY29uc3QgeyBzZXNzaW9uLCBkb2N1bWVudCwgc3RhdGUgfSA9IGF3YWl0IHRoaXMuY3VycmVudERvY3VtZW50KGlucHV0KTtcclxuICAgICAgICAgICAgY29uc3QgYnVpbHQgPSB0aGlzLmJ1aWxkU2V0dGluZ3MoZG9jdW1lbnQsIHN0YXRlLCBpbnB1dC5zZXR0aW5ncyk7XHJcbiAgICAgICAgICAgIGNvbnN0IHNhdmVkID0gdGhpcy5ob3N0LnBhdGNoU2V0dGluZ3NcclxuICAgICAgICAgICAgICAgID8gYXdhaXQgdGhpcy5ob3N0LnBhdGNoU2V0dGluZ3MoYnVpbHQucGF0Y2gpXHJcbiAgICAgICAgICAgICAgICA6IGF3YWl0IHRoaXMuaG9zdC5zYXZlU2V0dGluZ3MoYnVpbHQuc2V0dGluZ3MpO1xyXG4gICAgICAgICAgICBpZiAoaW5jcmVtZW50UmV2aXNpb24pIHNlc3Npb24ucmV2aXNpb24gKz0gMTtcclxuICAgICAgICAgICAgcmV0dXJuIHNhdmVkO1xyXG4gICAgICAgIH07XHJcbiAgICAgICAgY29uc3QgcmVzdWx0ID0gdGhpcy5zZXR0aW5nc1dyaXRlUXVldWUudGhlbihvcGVyYXRpb24pO1xyXG4gICAgICAgIHRoaXMuc2V0dGluZ3NXcml0ZVF1ZXVlID0gcmVzdWx0LnRoZW4oKCkgPT4gdW5kZWZpbmVkLCAoKSA9PiB1bmRlZmluZWQpO1xyXG4gICAgICAgIHJldHVybiByZXN1bHQ7XHJcbiAgICB9XHJcblxyXG4gICAgcHJpdmF0ZSBhc3luYyB1cGRhdGVTZXR0aW5ncyhwYXJhbXM6IHVua25vd24pOiBQcm9taXNlPHVua25vd24+IHtcclxuICAgICAgICBpZiAodGhpcy5hY3RpdmVJbXBvcnQgfHwgdGhpcy5ob3N0LmlzSW1wb3J0QnVzeSgpKSB7XHJcbiAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignQlVTWScsICflr7zlhaXmiafooYzmnJ/pl7TkuI3og73kv67mlLnorr7nva7jgIInLCB0cnVlKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgcmV0dXJuIHB1YmxpY1NldHRpbmdzKGF3YWl0IHRoaXMuYXBwbHlTZXR0aW5ncyhwYXJhbXMpKTtcclxuICAgIH1cclxuXHJcbiAgICBwcml2YXRlIGFzeW5jIHJlbmFtZU5vZGVzKHBhcmFtczogdW5rbm93bik6IFByb21pc2U8dW5rbm93bj4ge1xyXG4gICAgICAgIGlmICh0aGlzLmFjdGl2ZUltcG9ydCB8fCB0aGlzLmhvc3QuaXNJbXBvcnRCdXN5KCkpIHtcclxuICAgICAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdCVVNZJywgJ+WvvOWFpeaJp+ihjOacn+mXtOS4jeiDveS/ruaUueiKgueCueWQjeensOOAgicsIHRydWUpO1xyXG4gICAgICAgIH1cclxuICAgICAgICBjb25zdCBpbnB1dCA9IHJlY29yZChwYXJhbXMpO1xyXG4gICAgICAgIGNvbnN0IHsgc2Vzc2lvbiwgZG9jdW1lbnQgfSA9IGF3YWl0IHRoaXMuY3VycmVudERvY3VtZW50KGlucHV0KTtcclxuICAgICAgICBpZiAoIUFycmF5LmlzQXJyYXkoaW5wdXQucmVuYW1lcykgfHwgIWlucHV0LnJlbmFtZXMubGVuZ3RoIHx8IGlucHV0LnJlbmFtZXMubGVuZ3RoID4gNTAwKSB7XHJcbiAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9SRVFVRVNUJywgJ3JlbmFtZXMg5b+F6aG75YyF5ZCrIDHigJM1MDAg5Liq5pS55ZCN6aG544CCJyk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IGFsbG93Um9vdFJlbmFtZSA9IGlucHV0LmFsbG93Um9vdFJlbmFtZSA9PT0gdHJ1ZTtcclxuICAgICAgICBjb25zdCBhbGwgPSBpbmRleFRyZWUoZG9jdW1lbnQudHJlZSk7XHJcbiAgICAgICAgY29uc3QgYnlJZCA9IG5ldyBNYXAoYWxsLm1hcCgoaXRlbSkgPT4gW2l0ZW0ubm9kZS5pZCwgaXRlbS5ub2RlXSkpO1xyXG4gICAgICAgIGNvbnN0IHNhdmVkID0gb3ZlcnJpZGVNYXAoZG9jdW1lbnQpO1xyXG4gICAgICAgIGNvbnN0IHNlZW4gPSBuZXcgU2V0PHN0cmluZz4oKTtcclxuICAgICAgICBjb25zdCB2YWx1ZXM6IEltcG9ydE92ZXJyaWRlW10gPSBbXTtcclxuICAgICAgICBjb25zdCBwYXRjaGVzOiBNY3BOb2RlTmFtZVBhdGNoW10gPSBbXTtcclxuICAgICAgICBjb25zdCB1cGRhdGVkOiBBcnJheTxSZWNvcmQ8c3RyaW5nLCB1bmtub3duPj4gPSBbXTtcclxuICAgICAgICBmb3IgKGNvbnN0IHJhdyBvZiBpbnB1dC5yZW5hbWVzKSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGl0ZW0gPSByZWNvcmQocmF3KTtcclxuICAgICAgICAgICAgY29uc3Qgbm9kZUlkID0gcmVxdWlyZWRTdHJpbmcoaXRlbS5ub2RlSWQsICdub2RlSWQnLCAyNTYpO1xyXG4gICAgICAgICAgICBpZiAoc2Vlbi5oYXMobm9kZUlkKSkgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdJTlZBTElEX1JFUVVFU1QnLCBg6IqC54K5ICR7bm9kZUlkfSDph43lpI3lh7rnjrDjgIJgKTtcclxuICAgICAgICAgICAgc2Vlbi5hZGQobm9kZUlkKTtcclxuICAgICAgICAgICAgY29uc3Qgbm9kZSA9IGJ5SWQuZ2V0KG5vZGVJZCk7XHJcbiAgICAgICAgICAgIGlmICghbm9kZSkgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdOT0RFX05PVF9GT1VORCcsIGDoioLngrkgJHtub2RlSWR9IOS4jeWtmOWcqOOAgmApO1xyXG4gICAgICAgICAgICBpZiAoc2Vzc2lvbi5yb290SWRzLmhhcyhub2RlSWQpICYmICFhbGxvd1Jvb3RSZW5hbWUpIHtcclxuICAgICAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcihcclxuICAgICAgICAgICAgICAgICAgICAnUk9PVF9SRU5BTUVfUkVRVUlSRVNfQ09ORklSTUFUSU9OJyxcclxuICAgICAgICAgICAgICAgICAgICBg6IqC54K5ICR7bm9kZUlkfSDmmK/lr7zlhaXmoLnvvJvmlLnlkI3kvJrmlLnlj5jpk77mjqUgRnJhbWUg55qEIFByZWZhYiDmlofku7blkI3vvIzor7forr7nva4gYWxsb3dSb290UmVuYW1lPXRydWUg5piO56Gu56Gu6K6k44CCYCxcclxuICAgICAgICAgICAgICAgICk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgY29uc3QgY3VycmVudCA9IHsgLi4uKHNhdmVkLmdldChub2RlSWQpID8/IGRlZmF1bHRPdmVycmlkZShub2RlKSkgfTtcclxuICAgICAgICAgICAgbGV0IGNvY29zTmFtZSA9IG5vZGUubmFtZTtcclxuICAgICAgICAgICAgaWYgKGl0ZW0ubmFtZSA9PT0gbnVsbCkge1xyXG4gICAgICAgICAgICAgICAgZGVsZXRlIGN1cnJlbnQubmFtZTtcclxuICAgICAgICAgICAgICAgIHBhdGNoZXMucHVzaCh7IGlkOiBub2RlSWQsIG5hbWU6IG51bGwsIGZhbGxiYWNrOiBjdXJyZW50IH0pO1xyXG4gICAgICAgICAgICB9IGVsc2Uge1xyXG4gICAgICAgICAgICAgICAgY29uc3QgbmFtZSA9IHNhbml0aXplTm9kZU5hbWUoaXRlbS5uYW1lKTtcclxuICAgICAgICAgICAgICAgIGlmICghbmFtZSkgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdJTlZBTElEX05PREVfTkFNRScsIGDoioLngrkgJHtub2RlSWR9IOeahOWQjeensOa4hea0l+WQjuS4uuepuuOAgmApO1xyXG4gICAgICAgICAgICAgICAgY3VycmVudC5uYW1lID0gbmFtZTtcclxuICAgICAgICAgICAgICAgIGNvY29zTmFtZSA9IG5hbWU7XHJcbiAgICAgICAgICAgICAgICBwYXRjaGVzLnB1c2goeyBpZDogbm9kZUlkLCBuYW1lLCBmYWxsYmFjazogY3VycmVudCB9KTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICB2YWx1ZXMucHVzaChjdXJyZW50KTtcclxuICAgICAgICAgICAgdXBkYXRlZC5wdXNoKHtcclxuICAgICAgICAgICAgICAgIG5vZGVJZCxcclxuICAgICAgICAgICAgICAgIGZpZ21hTmFtZTogbm9kZS5uYW1lLFxyXG4gICAgICAgICAgICAgICAgY29jb3NOYW1lLFxyXG4gICAgICAgICAgICAgICAgcmVzZXQ6IGl0ZW0ubmFtZSA9PT0gbnVsbCxcclxuICAgICAgICAgICAgICAgIHdhcm5pbmc6IHNlc3Npb24ucm9vdElkcy5oYXMobm9kZUlkKVxyXG4gICAgICAgICAgICAgICAgICAgID8gJ+agueiKgueCueaUueWQjeS8muaUueWPmOmTvuaOpSBGcmFtZSDnmoQgUHJlZmFiIOaWh+S7tuWQjeOAgidcclxuICAgICAgICAgICAgICAgICAgICA6ICfmlLnlkI3oioLngrnkvJrkv53nlZnkuLrni6znq4sgQ29jb3Mg6IqC54K577yM5Y+v6IO96Zi75q2i6KeG6KeJ5YyF6KOF5bGC5oqY5Y+g44CCJyxcclxuICAgICAgICAgICAgfSk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGlmICh0aGlzLmhvc3QucGF0Y2hOb2RlTmFtZXMpIHtcclxuICAgICAgICAgICAgYXdhaXQgdGhpcy5ob3N0LnBhdGNoTm9kZU5hbWVzKGRvY3VtZW50LmZpbGVLZXksIHBhdGNoZXMpO1xyXG4gICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgIGF3YWl0IHRoaXMuaG9zdC5zYXZlTm9kZU92ZXJyaWRlcyhkb2N1bWVudC5maWxlS2V5LCB2YWx1ZXMsIFsuLi5zZWVuXSk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHNlc3Npb24ucmV2aXNpb24gKz0gMTtcclxuICAgICAgICByZXR1cm4geyB1cGRhdGVkIH07XHJcbiAgICB9XHJcblxyXG4gICAgcHJpdmF0ZSBhc3luYyB1cGRhdGVOb2RlcyhwYXJhbXM6IHVua25vd24pOiBQcm9taXNlPHVua25vd24+IHtcclxuICAgICAgICBpZiAodGhpcy5hY3RpdmVJbXBvcnQgfHwgdGhpcy5ob3N0LmlzSW1wb3J0QnVzeSgpKSB7XHJcbiAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignQlVTWScsICflr7zlhaXmiafooYzmnJ/pl7TkuI3og73kv67mlLnoioLngrnnrZbnlaXjgIInLCB0cnVlKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgY29uc3QgaW5wdXQgPSByZWNvcmQocGFyYW1zKTtcclxuICAgICAgICBjb25zdCB7IHNlc3Npb24sIGRvY3VtZW50IH0gPSBhd2FpdCB0aGlzLmN1cnJlbnREb2N1bWVudChpbnB1dCk7XHJcbiAgICAgICAgaWYgKCFBcnJheS5pc0FycmF5KGlucHV0LnVwZGF0ZXMpIHx8ICFpbnB1dC51cGRhdGVzLmxlbmd0aCB8fCBpbnB1dC51cGRhdGVzLmxlbmd0aCA+IDUwMCkge1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ0lOVkFMSURfUkVRVUVTVCcsICd1cGRhdGVzIOW/hemhu+WMheWQqyAx4oCTNTAwIOS4quiKgueCueiuvue9ruOAgicpO1xyXG4gICAgICAgIH1cclxuICAgICAgICBjb25zdCBhbGxvd1Jvb3RSZW5hbWUgPSBpbnB1dC5hbGxvd1Jvb3RSZW5hbWUgPT09IHRydWU7XHJcbiAgICAgICAgY29uc3QgYWxsID0gaW5kZXhUcmVlKGRvY3VtZW50LnRyZWUpO1xyXG4gICAgICAgIGNvbnN0IGJ5SWQgPSBuZXcgTWFwKGFsbC5tYXAoKGl0ZW0pID0+IFtpdGVtLm5vZGUuaWQsIGl0ZW0ubm9kZV0pKTtcclxuICAgICAgICBjb25zdCBzYXZlZCA9IG92ZXJyaWRlTWFwKGRvY3VtZW50KTtcclxuICAgICAgICBjb25zdCBzZWVuID0gbmV3IFNldDxzdHJpbmc+KCk7XHJcbiAgICAgICAgY29uc3QgdmFsdWVzOiBJbXBvcnRPdmVycmlkZVtdID0gW107XHJcbiAgICAgICAgZm9yIChjb25zdCByYXcgb2YgaW5wdXQudXBkYXRlcykge1xyXG4gICAgICAgICAgICBjb25zdCBpdGVtID0gcmVjb3JkKHJhdyk7XHJcbiAgICAgICAgICAgIGNvbnN0IG5vZGVJZCA9IHJlcXVpcmVkU3RyaW5nKGl0ZW0ubm9kZUlkLCAnbm9kZUlkJywgMjU2KTtcclxuICAgICAgICAgICAgaWYgKHNlZW4uaGFzKG5vZGVJZCkpIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9SRVFVRVNUJywgYOiKgueCuSAke25vZGVJZH0g6YeN5aSN5Ye6546w44CCYCk7XHJcbiAgICAgICAgICAgIHNlZW4uYWRkKG5vZGVJZCk7XHJcbiAgICAgICAgICAgIGNvbnN0IG5vZGUgPSBieUlkLmdldChub2RlSWQpO1xyXG4gICAgICAgICAgICBpZiAoIW5vZGUpIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignTk9ERV9OT1RfRk9VTkQnLCBg6IqC54K5ICR7bm9kZUlkfSDkuI3lrZjlnKjjgIJgKTtcclxuICAgICAgICAgICAgY29uc3QgY3VycmVudCA9IHsgLi4uKHNhdmVkLmdldChub2RlSWQpID8/IGRlZmF1bHRPdmVycmlkZShub2RlKSkgfTtcclxuICAgICAgICAgICAgbGV0IHN0cmF0ZWd5Q2hhbmdlZCA9IGZhbHNlO1xyXG4gICAgICAgICAgICBpZiAoaXRlbS5hY3Rpb24gIT09IHVuZGVmaW5lZCkge1xyXG4gICAgICAgICAgICAgICAgaWYgKCFpc0ltcG9ydEFjdGlvbihpdGVtLmFjdGlvbikpIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9SRVFVRVNUJywgYOiKgueCuSAke25vZGVJZH0g55qEIGFjdGlvbiDml6DmlYjjgIJgKTtcclxuICAgICAgICAgICAgICAgIGN1cnJlbnQuYWN0aW9uID0gaXRlbS5hY3Rpb247XHJcbiAgICAgICAgICAgICAgICBzdHJhdGVneUNoYW5nZWQgPSB0cnVlO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGlmIChpdGVtLmtpbmQgIT09IHVuZGVmaW5lZCkge1xyXG4gICAgICAgICAgICAgICAgaWYgKCFpc05vZGVPdmVycmlkZUtpbmQoaXRlbS5raW5kKSkgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdJTlZBTElEX1JFUVVFU1QnLCBg6IqC54K5ICR7bm9kZUlkfSDnmoQga2luZCDml6DmlYjjgIJgKTtcclxuICAgICAgICAgICAgICAgIGN1cnJlbnQua2luZCA9IGl0ZW0ua2luZDtcclxuICAgICAgICAgICAgICAgIHN0cmF0ZWd5Q2hhbmdlZCA9IHRydWU7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKGl0ZW0ubmluZVNsaWNlICE9PSB1bmRlZmluZWQpIHtcclxuICAgICAgICAgICAgICAgIGlmICh0eXBlb2YgaXRlbS5uaW5lU2xpY2UgIT09ICdib29sZWFuJykgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdJTlZBTElEX1JFUVVFU1QnLCBg6IqC54K5ICR7bm9kZUlkfSDnmoQgbmluZVNsaWNlIOW/hemhu+aYr+W4g+WwlOWAvOOAgmApO1xyXG4gICAgICAgICAgICAgICAgY3VycmVudC5uaW5lU2xpY2UgPSBpdGVtLm5pbmVTbGljZTtcclxuICAgICAgICAgICAgICAgIHN0cmF0ZWd5Q2hhbmdlZCA9IHRydWU7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKGl0ZW0uY29tbW9uTGlzdFByZWZhYiAhPT0gdW5kZWZpbmVkKSB7XHJcbiAgICAgICAgICAgICAgICBjb25zdCBzZWxlY3Rpb24gPSBjb21tb25MaXN0UHJlZmFiRm9yVXJsKGl0ZW0uY29tbW9uTGlzdFByZWZhYik7XHJcbiAgICAgICAgICAgICAgICBpZiAoIXNlbGVjdGlvbikge1xyXG4gICAgICAgICAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9SRVFVRVNUJywgYOiKgueCuSAke25vZGVJZH0g55qEIGNvbW1vbkxpc3RQcmVmYWIg5b+F6aG75piv55uu5b2V5Lit55qE57K+56GuIFByZWZhYiBVUkzjgIJgKTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIGN1cnJlbnQuY29tbW9uTGlzdFByZWZhYiA9IHNlbGVjdGlvbi51cmw7XHJcbiAgICAgICAgICAgICAgICBpZiAoaXRlbS5hY3Rpb24gPT09IHVuZGVmaW5lZCkgY3VycmVudC5hY3Rpb24gPSAnZ2VuZXJhdGUnO1xyXG4gICAgICAgICAgICAgICAgaWYgKGl0ZW0ua2luZCA9PT0gdW5kZWZpbmVkKSBjdXJyZW50LmtpbmQgPSAnY29tbW9uTGlzdCc7XHJcbiAgICAgICAgICAgICAgICBzdHJhdGVneUNoYW5nZWQgPSB0cnVlO1xyXG4gICAgICAgICAgICB9IGVsc2UgaWYgKGl0ZW0uYWN0aW9uID09PSAnZ2VuZXJhdGUnICYmIGl0ZW0ua2luZCA9PT0gdW5kZWZpbmVkXHJcbiAgICAgICAgICAgICAgICAmJiBjb21tb25MaXN0UHJlZmFiRm9yVXJsKGN1cnJlbnQuY29tbW9uTGlzdFByZWZhYikpIHtcclxuICAgICAgICAgICAgICAgIGN1cnJlbnQua2luZCA9ICdjb21tb25MaXN0JztcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBpZiAoY3VycmVudC5hY3Rpb24gPT09ICdnZW5lcmF0ZScgJiYgaXRlbS5raW5kICE9PSB1bmRlZmluZWQgJiYgaXRlbS5raW5kICE9PSAnY29tbW9uTGlzdCcpIHtcclxuICAgICAgICAgICAgICAgIGRlbGV0ZSBjdXJyZW50LmNvbW1vbkxpc3RQcmVmYWI7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKGN1cnJlbnQua2luZCA9PT0gJ2NvbW1vbkxpc3QnKSB7XHJcbiAgICAgICAgICAgICAgICBjb25zdCBzZWxlY3Rpb24gPSBjb21tb25MaXN0UHJlZmFiRm9yVXJsKGN1cnJlbnQuY29tbW9uTGlzdFByZWZhYik7XHJcbiAgICAgICAgICAgICAgICBpZiAoIXNlbGVjdGlvbikge1xyXG4gICAgICAgICAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9SRVFVRVNUJywgYOiKgueCuSAke25vZGVJZH0g55qEIGNvbW1vbkxpc3Qg57G75Z6L6ZyA6KaB5ZCM5pe26YCJ5oup5pyJ5pWIIGNvbW1vbkxpc3RQcmVmYWLjgIJgKTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIGlmIChjdXJyZW50LmFjdGlvbiA9PT0gJ2dlbmVyYXRlJyAmJiBpdGVtLm5pbmVTbGljZSA9PT0gdHJ1ZSkge1xyXG4gICAgICAgICAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9SRVFVRVNUJywgYOiKgueCuSAke25vZGVJZH0g55qEIENvbW1vbkxpc3Qg5byV55So5LiN6IO95ZCv55SoIG5pbmVTbGljZeOAgmApO1xyXG4gICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAgICAgaWYgKGN1cnJlbnQuYWN0aW9uID09PSAnZ2VuZXJhdGUnKSBjdXJyZW50Lm5pbmVTbGljZSA9IGZhbHNlO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGlmIChpdGVtLm5hbWUgIT09IHVuZGVmaW5lZCkge1xyXG4gICAgICAgICAgICAgICAgaWYgKHNlc3Npb24ucm9vdElkcy5oYXMobm9kZUlkKSAmJiAhYWxsb3dSb290UmVuYW1lKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdST09UX1JFTkFNRV9SRVFVSVJFU19DT05GSVJNQVRJT04nLCBg6IqC54K5ICR7bm9kZUlkfSDmmK/lr7zlhaXmoLnvvIzor7fmmI7noa7lhYHorrjmoLnoioLngrnmlLnlkI3jgIJgKTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIGlmIChpdGVtLm5hbWUgPT09IG51bGwpIGRlbGV0ZSBjdXJyZW50Lm5hbWU7XHJcbiAgICAgICAgICAgICAgICBlbHNlIHtcclxuICAgICAgICAgICAgICAgICAgICBjb25zdCBuYW1lID0gc2FuaXRpemVOb2RlTmFtZShpdGVtLm5hbWUpO1xyXG4gICAgICAgICAgICAgICAgICAgIGlmICghbmFtZSkgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdJTlZBTElEX05PREVfTkFNRScsIGDoioLngrkgJHtub2RlSWR9IOeahOWQjeensOa4hea0l+WQjuS4uuepuuOAgmApO1xyXG4gICAgICAgICAgICAgICAgICAgIGN1cnJlbnQubmFtZSA9IG5hbWU7XHJcbiAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKCFzdHJhdGVneUNoYW5nZWQgJiYgaXRlbS5uYW1lID09PSB1bmRlZmluZWQpIHtcclxuICAgICAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignSU5WQUxJRF9SRVFVRVNUJywgYOiKgueCuSAke25vZGVJZH0g5rKh5pyJ5o+Q5L6b5Lu75L2V5L+u5pS544CCYCk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKGN1cnJlbnQuYWN0aW9uID09PSAnZW1wdHknKSBjdXJyZW50Lm5pbmVTbGljZSA9IGZhbHNlO1xyXG4gICAgICAgICAgICBpZiAoc3RyYXRlZ3lDaGFuZ2VkKSBjdXJyZW50LmV4cGxpY2l0ID0gdHJ1ZTtcclxuICAgICAgICAgICAgdmFsdWVzLnB1c2goY3VycmVudCk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IHBlcnNpc3RlZCA9IGF3YWl0IHRoaXMuaG9zdC5zYXZlTm9kZU92ZXJyaWRlcyhkb2N1bWVudC5maWxlS2V5LCB2YWx1ZXMsIFsuLi5zZWVuXSk7XHJcbiAgICAgICAgc2Vzc2lvbi5yZXZpc2lvbiArPSAxO1xyXG4gICAgICAgIHJldHVybiB7IHVwZGF0ZWQ6IHBlcnNpc3RlZCB9O1xyXG4gICAgfVxyXG5cclxuICAgIHByaXZhdGUgYXN5bmMgaW1wb3J0RG9jdW1lbnQocGFyYW1zOiB1bmtub3duLCBzaWduYWw/OiBBYm9ydFNpZ25hbCk6IFByb21pc2U8dW5rbm93bj4ge1xyXG4gICAgICAgIGNvbnN0IGlucHV0ID0gcmVjb3JkKHBhcmFtcyk7XHJcbiAgICAgICAgY29uc3QgeyBzZXNzaW9uLCBkb2N1bWVudCwgc3RhdGUgfSA9IGF3YWl0IHRoaXMuY3VycmVudERvY3VtZW50KGlucHV0KTtcclxuICAgICAgICBjb25zdCBvcGVyYXRpb25JZCA9IHJlcXVpcmVkU3RyaW5nKGlucHV0Lm9wZXJhdGlvbklkLCAnb3BlcmF0aW9uSWQnLCAxMjgpO1xyXG4gICAgICAgIGlmIChvcGVyYXRpb25JZC5sZW5ndGggPCA4IHx8ICEvXltBLVphLXowLTkuXzotXSskLy50ZXN0KG9wZXJhdGlvbklkKSkge1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ0lOVkFMSURfUkVRVUVTVCcsICdvcGVyYXRpb25JZCDoh7PlsJEgOCDkuKrlrZfnrKbvvIzkuJTlj6rog73ljIXlkKvlrZfmr43jgIHmlbDlrZfjgIHngrnjgIHkuIvliJLnur/jgIHlhpLlj7flkozov57lrZfnrKbjgIInKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgaWYgKGlucHV0LmNvbmZpcm0gIT09IHRydWUpIHtcclxuICAgICAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdDT05GSVJNQVRJT05fUkVRVUlSRUQnLCAn5a+85YWl5Lya5L+u5pS5IENvY29zIOmhueebru+8m+ivt+iuvue9riBjb25maXJtPXRydWUg5piO56Gu56Gu6K6k44CCJyk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IHByb2plY3RlZFNldHRpbmdzID0gaW5wdXQuc2V0dGluZ3MgPT09IHVuZGVmaW5lZFxyXG4gICAgICAgICAgICA/IHN0YXRlLnNldHRpbmdzXHJcbiAgICAgICAgICAgIDogdGhpcy5idWlsZFNldHRpbmdzKGRvY3VtZW50LCBzdGF0ZSwgaW5wdXQuc2V0dGluZ3MpLnNldHRpbmdzO1xyXG4gICAgICAgIGNvbnN0IHByb2plY3RlZE92ZXJyaWRlcyA9IHJlc29sdmVkSW1wb3J0T3ZlcnJpZGVzKGRvY3VtZW50LCBwcm9qZWN0ZWRTZXR0aW5ncyk7XHJcbiAgICAgICAgY29uc3QgcmVxdWVzdEZpbmdlcnByaW50ID0gaW1wb3J0UmVxdWVzdEZpbmdlcnByaW50KGRvY3VtZW50LCBwcm9qZWN0ZWRTZXR0aW5ncywgcHJvamVjdGVkT3ZlcnJpZGVzKTtcclxuICAgICAgICBjb25zdCBjb21wbGV0ZWQgPSB0aGlzLmNvbXBsZXRlZEltcG9ydHMuZ2V0KG9wZXJhdGlvbklkKTtcclxuICAgICAgICBpZiAoY29tcGxldGVkKSB7XHJcbiAgICAgICAgICAgIGlmIChjb21wbGV0ZWQuZG9jdW1lbnRTZXNzaW9uSWQgIT09IHNlc3Npb24uaWRcclxuICAgICAgICAgICAgICAgIHx8IGNvbXBsZXRlZC5yZXF1ZXN0RmluZ2VycHJpbnQgIT09IHJlcXVlc3RGaW5nZXJwcmludCkge1xyXG4gICAgICAgICAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdPUEVSQVRJT05fSURfQ09ORkxJQ1QnLCAn6K+lIG9wZXJhdGlvbklkIOW3sueUqOS6juS4jeWQjOeahOaWh+aho+OAgeiuvue9ruaIluiKgueCueetlueVpeOAguivt+S4uuaWsOWvvOWFpeeUn+aIkOaWsOeahCBvcGVyYXRpb25JZOOAgicpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIHJldHVybiBjb21wbGV0ZWQucmVzcG9uc2U7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGlmICh0aGlzLmFjdGl2ZUltcG9ydCkge1xyXG4gICAgICAgICAgICBpZiAodGhpcy5hY3RpdmVJbXBvcnQub3BlcmF0aW9uSWQgPT09IG9wZXJhdGlvbklkXHJcbiAgICAgICAgICAgICAgICAmJiB0aGlzLmFjdGl2ZUltcG9ydC5kb2N1bWVudFNlc3Npb25JZCA9PT0gc2Vzc2lvbi5pZFxyXG4gICAgICAgICAgICAgICAgJiYgdGhpcy5hY3RpdmVJbXBvcnQucmVxdWVzdEZpbmdlcnByaW50ID09PSByZXF1ZXN0RmluZ2VycHJpbnQpIHtcclxuICAgICAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignT1BFUkFUSU9OX0lOX1BST0dSRVNTJywgJ+ivpSBvcGVyYXRpb25JZCDnmoTlr7zlhaXku43lnKjmiafooYzvvIzor7fnrYnlvoXljp/osIPnlKjov5Tlm57jgIInLCB0cnVlKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBpZiAodGhpcy5hY3RpdmVJbXBvcnQub3BlcmF0aW9uSWQgPT09IG9wZXJhdGlvbklkKSB7XHJcbiAgICAgICAgICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoJ09QRVJBVElPTl9JRF9DT05GTElDVCcsICfor6Ugb3BlcmF0aW9uSWQg5b2T5YmN57uR5a6a55qE5piv5Y+m5LiA57uE5a+85YWl5Y+C5pWw44CCJyk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdCVVNZJywgJ+W9k+WJjeW3suacieWvvOWFpeato+WcqOaJp+ihjOOAgicsIHRydWUpO1xyXG4gICAgICAgIH1cclxuICAgICAgICBpZiAodGhpcy5ob3N0LmlzSW1wb3J0QnVzeSgpKSB7XHJcbiAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignQlVTWScsICdDb2NvcyDmj5Lku7blvZPliY3mnInlhbbku5bmk43kvZzmraPlnKjmiafooYzjgIInLCB0cnVlKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgaWYgKHNpZ25hbD8uYWJvcnRlZCkgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdDQU5DRUxMRUQnLCAnTUNQIOiwg+eUqOW3suWPlua2iO+8jOWvvOWFpeWwmuacquW8gOWni+OAgicpO1xyXG4gICAgICAgIHRoaXMuYWN0aXZlSW1wb3J0ID0ge1xyXG4gICAgICAgICAgICBvcGVyYXRpb25JZCxcclxuICAgICAgICAgICAgZG9jdW1lbnRTZXNzaW9uSWQ6IHNlc3Npb24uaWQsXHJcbiAgICAgICAgICAgIHJlcXVlc3RGaW5nZXJwcmludCxcclxuICAgICAgICB9O1xyXG4gICAgICAgIHRoaXMuaW1wb3J0Q2FuY2VsbGF0aW9uUmVxdWVzdGVkID0gZmFsc2U7XHJcbiAgICAgICAgY29uc3QgY2FuY2VsRm9yU2lnbmFsID0gKCkgPT4ge1xyXG4gICAgICAgICAgICBjb25zdCBhY3RpdmUgPSB0aGlzLmFjdGl2ZUltcG9ydDtcclxuICAgICAgICAgICAgaWYgKCFhY3RpdmUgfHwgYWN0aXZlLm9wZXJhdGlvbklkICE9PSBvcGVyYXRpb25JZCB8fCBhY3RpdmUuZG9jdW1lbnRTZXNzaW9uSWQgIT09IHNlc3Npb24uaWQpIHJldHVybjtcclxuICAgICAgICAgICAgdGhpcy5pbXBvcnRDYW5jZWxsYXRpb25SZXF1ZXN0ZWQgPSB0cnVlO1xyXG4gICAgICAgICAgICB0aGlzLmhvc3QuY2FuY2VsSW1wb3J0KG9wZXJhdGlvbklkKTtcclxuICAgICAgICB9O1xyXG4gICAgICAgIHNpZ25hbD8uYWRkRXZlbnRMaXN0ZW5lcignYWJvcnQnLCBjYW5jZWxGb3JTaWduYWwsIHsgb25jZTogdHJ1ZSB9KTtcclxuICAgICAgICB0cnkge1xyXG4gICAgICAgICAgICBpZiAoaW5wdXQuc2V0dGluZ3MgIT09IHVuZGVmaW5lZCkge1xyXG4gICAgICAgICAgICAgICAgYXdhaXQgdGhpcy5hcHBseVNldHRpbmdzKHtcclxuICAgICAgICAgICAgICAgICAgICBkb2N1bWVudFNlc3Npb25JZDogaW5wdXQuZG9jdW1lbnRTZXNzaW9uSWQsXHJcbiAgICAgICAgICAgICAgICAgICAgc2V0dGluZ3M6IGlucHV0LnNldHRpbmdzLFxyXG4gICAgICAgICAgICAgICAgfSwgZmFsc2UpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGNvbnN0IGxhdGVzdCA9IGF3YWl0IHRoaXMuaG9zdC5nZXRTdGF0ZSgpO1xyXG4gICAgICAgICAgICBpZiAodGhpcy5pbXBvcnRDYW5jZWxsYXRpb25SZXF1ZXN0ZWQpIHtcclxuICAgICAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignQ0FOQ0VMTEVEJywgJ+WvvOWFpeW3suWPlua2iOOAgicpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGlmIChzZXNzaW9uLmhvc3RSZXZpc2lvbiAhPT0gdGhpcy5ob3N0LmdldERvY3VtZW50UmV2aXNpb24oKVxyXG4gICAgICAgICAgICAgICAgfHwgbGF0ZXN0LmRvY3VtZW50Py5maWxlS2V5ICE9PSBkb2N1bWVudC5maWxlS2V5XHJcbiAgICAgICAgICAgICAgICB8fCBsYXRlc3QuZG9jdW1lbnQuc291cmNlVXJsICE9PSBkb2N1bWVudC5zb3VyY2VVcmwpIHtcclxuICAgICAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcignU1RBTEVfRE9DVU1FTlRfU0VTU0lPTicsICflr7zlhaXliY3mlofmoaPlt7Llj5jljJbvvIzor7fph43mlrDor7vlj5YgRmlnbWEg6ZO+5o6l44CCJyk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKHRoaXMuaG9zdC5pc0ltcG9ydEJ1c3koKSkge1xyXG4gICAgICAgICAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdCVVNZJywgJ0NvY29zIOaPkuS7tuWcqOWvvOWFpeWHhuWkh+acn+mXtOWQr+WKqOS6huWFtuS7luaTjeS9nO+8jOivt+etieW+heWQjumHjeivleWQjOS4gCBvcGVyYXRpb25JZOOAgicsIHRydWUpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGNvbnN0IG92ZXJyaWRlcyA9IHJlc29sdmVkSW1wb3J0T3ZlcnJpZGVzKGxhdGVzdC5kb2N1bWVudCwgbGF0ZXN0LnNldHRpbmdzKTtcclxuICAgICAgICAgICAgY29uc3QgbGF0ZXN0RmluZ2VycHJpbnQgPSBpbXBvcnRSZXF1ZXN0RmluZ2VycHJpbnQobGF0ZXN0LmRvY3VtZW50LCBsYXRlc3Quc2V0dGluZ3MsIG92ZXJyaWRlcyk7XHJcbiAgICAgICAgICAgIGlmIChsYXRlc3RGaW5nZXJwcmludCAhPT0gcmVxdWVzdEZpbmdlcnByaW50KSB7XHJcbiAgICAgICAgICAgICAgICB0aHJvdyBuZXcgTWNwQnJpZGdlRXJyb3IoXHJcbiAgICAgICAgICAgICAgICAgICAgJ1NUQUxFX09QRVJBVElPTl9SRVFVRVNUJyxcclxuICAgICAgICAgICAgICAgICAgICAn5a+85YWl5YeG5aSH5pyf6Ze06K6+572u5oiW6IqC54K5562W55Wl5Y+R55Sf5Y+Y5YyW77yb5pys5qyh5rKh5pyJ5omn6KGM5a+85YWl44CC6K+35aSN5p+l5ZCO6YeN6K+V5ZCM5LiAIG9wZXJhdGlvbklk44CCJyxcclxuICAgICAgICAgICAgICAgICAgICB0cnVlLFxyXG4gICAgICAgICAgICAgICAgKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICB0cnkge1xyXG4gICAgICAgICAgICAgICAgY29uc3QgcmVzdWx0ID0gc3VtbWFyaXplSW1wb3J0UmVzdWx0KGF3YWl0IHRoaXMuaG9zdC5pbXBvcnRTZWxlY3Rpb24oXHJcbiAgICAgICAgICAgICAgICAgICAgeyBvdmVycmlkZXMsIHNldHRpbmdzOiBsYXRlc3Quc2V0dGluZ3MgfSxcclxuICAgICAgICAgICAgICAgICAgICBvcGVyYXRpb25JZCxcclxuICAgICAgICAgICAgICAgICkpO1xyXG4gICAgICAgICAgICAgICAgY29uc3QgcmVzcG9uc2UgPSB7XHJcbiAgICAgICAgICAgICAgICAgICAgb3BlcmF0aW9uSWQsXHJcbiAgICAgICAgICAgICAgICAgICAgcmVzdWx0LFxyXG4gICAgICAgICAgICAgICAgICAgIC4uLih0aGlzLmltcG9ydENhbmNlbGxhdGlvblJlcXVlc3RlZCA/IHtcclxuICAgICAgICAgICAgICAgICAgICAgICAgY2FuY2VsbGF0aW9uV2FybmluZzogJ+W3suaUtuWIsOWPlua2iOivt+axgu+8jOS9hiBDb2NvcyDnmoTkuI3lj6/kuK3mlq3mraXpqqTlt7Lnu4/lrozmiJDvvJvmnKzmrKHlr7zlhaXnu5PmnpzmnInmlYjvvIzor7fli7/ph43or5XjgIInLFxyXG4gICAgICAgICAgICAgICAgICAgIH0gOiB7fSksXHJcbiAgICAgICAgICAgICAgICB9O1xyXG4gICAgICAgICAgICAgICAgdGhpcy5jb21wbGV0ZWRJbXBvcnRzLnNldChvcGVyYXRpb25JZCwge1xyXG4gICAgICAgICAgICAgICAgICAgIG9wZXJhdGlvbklkLFxyXG4gICAgICAgICAgICAgICAgICAgIGRvY3VtZW50U2Vzc2lvbklkOiBzZXNzaW9uLmlkLFxyXG4gICAgICAgICAgICAgICAgICAgIHJlcXVlc3RGaW5nZXJwcmludCxcclxuICAgICAgICAgICAgICAgICAgICByZXNwb25zZSxcclxuICAgICAgICAgICAgICAgIH0pO1xyXG4gICAgICAgICAgICAgICAgd2hpbGUgKHRoaXMuY29tcGxldGVkSW1wb3J0cy5zaXplID4gMzIpIHtcclxuICAgICAgICAgICAgICAgICAgICBjb25zdCBvbGRlc3QgPSB0aGlzLmNvbXBsZXRlZEltcG9ydHMua2V5cygpLm5leHQoKS52YWx1ZSBhcyBzdHJpbmcgfCB1bmRlZmluZWQ7XHJcbiAgICAgICAgICAgICAgICAgICAgaWYgKCFvbGRlc3QpIGJyZWFrO1xyXG4gICAgICAgICAgICAgICAgICAgIHRoaXMuY29tcGxldGVkSW1wb3J0cy5kZWxldGUob2xkZXN0KTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIHJldHVybiByZXNwb25zZTtcclxuICAgICAgICAgICAgfSBjYXRjaCAoZXJyb3IpIHtcclxuICAgICAgICAgICAgICAgIGlmICh0aGlzLmltcG9ydENhbmNlbGxhdGlvblJlcXVlc3RlZCkge1xyXG4gICAgICAgICAgICAgICAgICAgIHRocm93IG5ldyBNY3BCcmlkZ2VFcnJvcihcclxuICAgICAgICAgICAgICAgICAgICAgICAgJ0NBTkNFTExFRCcsXHJcbiAgICAgICAgICAgICAgICAgICAgICAgICflj5bmtojor7fmsYLlt7Llj5HpgIHvvJvotYTmupDmiJYgU2NlbmUg55qE5LiN5Y+v5Lit5pat5q2l6aqk5Y+v6IO95bey5a6M5oiQ44CC6K+35YWI5qOA5p+lIENvY29zIOW9k+WJjee7k+aenO+8jOWGjeWGs+WumuaYr+WQpuS9v+eUqOaWsOeahCBvcGVyYXRpb25JZCDph43or5XjgIInLFxyXG4gICAgICAgICAgICAgICAgICAgICk7XHJcbiAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICB0aHJvdyBlcnJvcjtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgIH0gZmluYWxseSB7XHJcbiAgICAgICAgICAgIHNpZ25hbD8ucmVtb3ZlRXZlbnRMaXN0ZW5lcignYWJvcnQnLCBjYW5jZWxGb3JTaWduYWwpO1xyXG4gICAgICAgICAgICBpZiAodGhpcy5hY3RpdmVJbXBvcnQ/Lm9wZXJhdGlvbklkID09PSBvcGVyYXRpb25JZCkgdGhpcy5hY3RpdmVJbXBvcnQgPSBudWxsO1xyXG4gICAgICAgICAgICB0aGlzLmltcG9ydENhbmNlbGxhdGlvblJlcXVlc3RlZCA9IGZhbHNlO1xyXG4gICAgICAgIH1cclxuICAgIH1cclxuXHJcbiAgICBwcml2YXRlIGNhbmNlbEltcG9ydChwYXJhbXM6IHVua25vd24pOiB1bmtub3duIHtcclxuICAgICAgICBjb25zdCBpbnB1dCA9IHJlY29yZChwYXJhbXMpO1xyXG4gICAgICAgIGNvbnN0IGRvY3VtZW50U2Vzc2lvbklkID0gcmVxdWlyZWRTdHJpbmcoaW5wdXQuZG9jdW1lbnRTZXNzaW9uSWQsICdkb2N1bWVudFNlc3Npb25JZCcsIDI1Nik7XHJcbiAgICAgICAgY29uc3Qgb3BlcmF0aW9uSWQgPSByZXF1aXJlZFN0cmluZyhpbnB1dC5vcGVyYXRpb25JZCwgJ29wZXJhdGlvbklkJywgMTI4KTtcclxuICAgICAgICBpZiAob3BlcmF0aW9uSWQubGVuZ3RoIDwgOCB8fCAhL15bQS1aYS16MC05Ll86LV0rJC8udGVzdChvcGVyYXRpb25JZCkpIHtcclxuICAgICAgICAgICAgdGhyb3cgbmV3IE1jcEJyaWRnZUVycm9yKCdJTlZBTElEX1JFUVVFU1QnLCAnb3BlcmF0aW9uSWQg5qC85byP5peg5pWI44CCJyk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IGFjdGl2ZSA9IHRoaXMuYWN0aXZlSW1wb3J0O1xyXG4gICAgICAgIGlmICghYWN0aXZlIHx8IGFjdGl2ZS5vcGVyYXRpb25JZCAhPT0gb3BlcmF0aW9uSWQgfHwgYWN0aXZlLmRvY3VtZW50U2Vzc2lvbklkICE9PSBkb2N1bWVudFNlc3Npb25JZCkge1xyXG4gICAgICAgICAgICBjb25zdCBjb21wbGV0ZWQgPSB0aGlzLmNvbXBsZXRlZEltcG9ydHMuZ2V0KG9wZXJhdGlvbklkKTtcclxuICAgICAgICAgICAgcmV0dXJuIHtcclxuICAgICAgICAgICAgICAgIGNhbmNlbGxhdGlvblJlcXVlc3RlZDogZmFsc2UsXHJcbiAgICAgICAgICAgICAgICBvcGVyYXRpb25JZCxcclxuICAgICAgICAgICAgICAgIHJlYXNvbjogY29tcGxldGVkPy5kb2N1bWVudFNlc3Npb25JZCA9PT0gZG9jdW1lbnRTZXNzaW9uSWRcclxuICAgICAgICAgICAgICAgICAgICA/ICdBTFJFQURZX0NPTVBMRVRFRCdcclxuICAgICAgICAgICAgICAgICAgICA6ICdPUEVSQVRJT05fTk9UX0ZPVU5EJyxcclxuICAgICAgICAgICAgfTtcclxuICAgICAgICB9XHJcbiAgICAgICAgdGhpcy5pbXBvcnRDYW5jZWxsYXRpb25SZXF1ZXN0ZWQgPSB0cnVlO1xyXG4gICAgICAgIGNvbnN0IGludGVycnVwdFNpZ25hbFNlbnQgPSB0aGlzLmhvc3QuY2FuY2VsSW1wb3J0KG9wZXJhdGlvbklkKTtcclxuICAgICAgICByZXR1cm4ge1xyXG4gICAgICAgICAgICBjYW5jZWxsYXRpb25SZXF1ZXN0ZWQ6IHRydWUsXHJcbiAgICAgICAgICAgIG9wZXJhdGlvbklkLFxyXG4gICAgICAgICAgICBpbnRlcnJ1cHRTaWduYWxTZW50LFxyXG4gICAgICAgICAgICBndWFyYW50ZWVkOiBmYWxzZSxcclxuICAgICAgICB9O1xyXG4gICAgfVxyXG59XHJcbiJdfQ==