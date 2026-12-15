"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PREFAB_SYNC_KIND = exports.PREFAB_SYNC_SCHEMA = void 0;
exports.figmaFrameSourceHash = figmaFrameSourceHash;
exports.figmaNodeIdentityKey = figmaNodeIdentityKey;
exports.collectSceneSpecFigmaIds = collectSceneSpecFigmaIds;
exports.resolveExistingNodeFileIds = resolveExistingNodeFileIds;
exports.createPrefabSyncRecord = createPrefabSyncRecord;
exports.recordPrefabSyncCapture = recordPrefabSyncCapture;
exports.readPrefabSyncRecord = readPrefabSyncRecord;
exports.parsePrefabSyncRecord = parsePrefabSyncRecord;
exports.planPrefabRecoveryTarget = planPrefabRecoveryTarget;
exports.prefabJsonContainsSyncRecord = prefabJsonContainsSyncRecord;
exports.createMinimalPrefabJson = createMinimalPrefabJson;
const crypto_1 = require("crypto");
const uuid_1 = require("../roundtrip/uuid");
exports.PREFAB_SYNC_SCHEMA = 1;
exports.PREFAB_SYNC_KIND = 'frame-prefab';
const SHA256_PATTERN = /^sha256:[0-9a-f]{64}$/;
const FILE_ID_PATTERN = /^[A-Za-z0-9+/_=-]{8,128}$/;
function sha256(value) {
    return `sha256:${(0, crypto_1.createHash)('sha256').update(value, 'utf8').digest('hex')}`;
}
function cleanNodeId(value) {
    return value.trim().replace(/-/g, ':');
}
function cleanFileId(value, label) {
    if (typeof value !== 'string' || !FILE_ID_PATTERN.test(value)) {
        throw new Error(`${label} 不是有效的 Cocos fileId。`);
    }
    return value;
}
function sortedUniqueFileIds(value, label) {
    if (!Array.isArray(value)) {
        throw new Error(`${label} 必须是 fileId 数组。`);
    }
    return [...new Set(value.map((item, index) => cleanFileId(item, `${label}[${index}]`)))].sort();
}
function sortedNodeMap(entries) {
    return Object.fromEntries([...entries].sort(([a], [b]) => a.localeCompare(b)));
}
function cleanPrefabInstances(value, managedNodes, mappedNodes) {
    if (value === undefined)
        return undefined;
    if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('Prefab 实例所有权记录无效。');
    const entries = [];
    const instanceIds = new Set();
    const mapped = new Set(mappedNodes);
    for (const [carrier, raw] of Object.entries(value)) {
        cleanFileId(carrier, 'Prefab carrier fileId');
        if (!managedNodes.includes(carrier) || !raw || typeof raw !== 'object' || Array.isArray(raw)) {
            throw new Error('Prefab 实例不属于受管节点。');
        }
        const item = raw;
        if (typeof item.assetUuid !== 'string' || !/^[A-Za-z0-9+/_=@.-]{1,256}$/.test(item.assetUuid)) {
            throw new Error('Prefab 实例资源 UUID 无效。');
        }
        const instanceFileId = cleanFileId(item.instanceFileId, 'Prefab instance fileId');
        if (item.direct !== undefined && item.direct !== true) {
            throw new Error('Prefab 直接实例标记无效。');
        }
        if (item.direct === true && (carrier !== instanceFileId || !mapped.has(carrier))) {
            throw new Error('Prefab 直接实例必须使用 instance fileId 作为受管节点身份。');
        }
        if (instanceIds.has(instanceFileId))
            throw new Error('Prefab 实例 fileId 重复。');
        instanceIds.add(instanceFileId);
        entries.push([carrier, { assetUuid: (0, uuid_1.normalizeCocosUuid)(item.assetUuid), instanceFileId,
                ...(item.direct === true ? { direct: true } : {}) }]);
    }
    return entries.length ? Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b))) : undefined;
}
function figmaFrameSourceHash(fileKey, sourceNodeId) {
    const normalizedFileKey = fileKey.trim();
    const normalizedNodeId = cleanNodeId(sourceNodeId);
    if (!normalizedFileKey || !normalizedNodeId) {
        throw new Error('Figma Frame 来源缺少 fileKey 或 nodeId。');
    }
    return sha256(`figma-importer:frame:v1\0${normalizedFileKey}\0${normalizedNodeId}`);
}
function figmaNodeIdentityKey(sourceHash, nodeId) {
    if (!SHA256_PATTERN.test(sourceHash)) {
        throw new Error('Prefab 来源指纹格式无效。');
    }
    const normalizedNodeId = cleanNodeId(nodeId);
    if (!normalizedNodeId || normalizedNodeId === '__root__') {
        throw new Error('Figma 节点 ID 无效。');
    }
    return sha256(`figma-importer:node:v1\0${sourceHash}\0${normalizedNodeId}`);
}
function collectSceneSpecFigmaIds(specs) {
    const ids = [];
    const visit = (nodes) => {
        var _a;
        for (const node of nodes) {
            for (const id of [node.figmaId, ...((_a = node.aliasFigmaIds) !== null && _a !== void 0 ? _a : [])]) {
                if (typeof id === 'string' && id.length > 0 && id !== '__root__') {
                    ids.push(cleanNodeId(id));
                }
            }
            if (!node.prefab)
                visit(node.children);
        }
    };
    visit(specs);
    return [...new Set(ids)];
}
function resolveExistingNodeFileIds(record, figmaNodeIds) {
    const resolved = [];
    for (const rawId of figmaNodeIds) {
        const nodeId = cleanNodeId(rawId);
        const fileId = record.nodeFileIds[figmaNodeIdentityKey(record.sourceHash, nodeId)];
        if (fileId) {
            resolved.push([nodeId, fileId]);
        }
    }
    return Object.fromEntries(resolved);
}
function createPrefabSyncRecord(sourceHash, rootFigmaNodeId, rootFileId, rootTransformFileId) {
    if (!SHA256_PATTERN.test(sourceHash)) {
        throw new Error('Prefab 来源指纹格式无效。');
    }
    const safeRootFileId = cleanFileId(rootFileId, 'rootFileId');
    const safeTransformFileId = cleanFileId(rootTransformFileId, 'rootTransformFileId');
    return {
        schema: exports.PREFAB_SYNC_SCHEMA,
        kind: exports.PREFAB_SYNC_KIND,
        sourceHash,
        rootFileId: safeRootFileId,
        nodeFileIds: {
            [figmaNodeIdentityKey(sourceHash, rootFigmaNodeId)]: safeRootFileId,
        },
        managedNodeFileIds: [safeRootFileId],
        managedComponentFileIds: [safeTransformFileId],
        managedHelperFileIds: [],
    };
}
function recordPrefabSyncCapture(previous, capture) {
    const entries = [];
    for (const [nodeId, rawFileId] of Object.entries(capture.nodeFileIds)) {
        const fileId = cleanFileId(rawFileId, `nodeFileIds.${nodeId}`);
        entries.push([figmaNodeIdentityKey(previous.sourceHash, nodeId), fileId]);
    }
    const nodeFileIds = sortedNodeMap(entries);
    if (!Object.values(nodeFileIds).includes(previous.rootFileId)) {
        throw new Error('Prefab 同步结果缺少原根节点 fileId，已拒绝提交来源记录。');
    }
    const managedNodeFileIds = sortedUniqueFileIds(capture.managedNodeFileIds, 'managedNodeFileIds');
    const prefabInstances = cleanPrefabInstances(capture.prefabInstances, managedNodeFileIds, Object.values(nodeFileIds));
    return {
        schema: exports.PREFAB_SYNC_SCHEMA,
        kind: exports.PREFAB_SYNC_KIND,
        sourceHash: previous.sourceHash,
        rootFileId: previous.rootFileId,
        nodeFileIds,
        managedNodeFileIds,
        managedComponentFileIds: sortedUniqueFileIds(capture.managedComponentFileIds, 'managedComponentFileIds'),
        managedHelperFileIds: sortedUniqueFileIds(capture.managedHelperFileIds, 'managedHelperFileIds'),
        ...(prefabInstances ? { prefabInstances } : {}),
    };
}
/** Read-only compatibility with Prefabs imported before 1.0.78. */
function readPrefabSyncRecord(meta) {
    if (!meta || typeof meta !== 'object') {
        return null;
    }
    const userData = meta.userData;
    if (!userData || typeof userData !== 'object') {
        return null;
    }
    const raw = userData.figmaImporter;
    return raw === undefined ? null : parsePrefabSyncRecord(raw);
}
function parsePrefabSyncRecord(raw) {
    if (!raw || typeof raw !== 'object') {
        throw new Error('Prefab 的 figmaImporter 来源记录已损坏。');
    }
    const value = raw;
    if (value.schema !== exports.PREFAB_SYNC_SCHEMA || value.kind !== exports.PREFAB_SYNC_KIND) {
        throw new Error('Prefab 的 figmaImporter 来源记录版本或类型不受支持。');
    }
    if (typeof value.sourceHash !== 'string' || !SHA256_PATTERN.test(value.sourceHash)) {
        throw new Error('Prefab 的 Figma 来源指纹无效。');
    }
    const rawNodeFileIds = value.nodeFileIds;
    if (!rawNodeFileIds || typeof rawNodeFileIds !== 'object' || Array.isArray(rawNodeFileIds)) {
        throw new Error('Prefab 的节点 fileId 映射无效。');
    }
    const nodeEntries = [];
    for (const [key, fileId] of Object.entries(rawNodeFileIds)) {
        if (!SHA256_PATTERN.test(key)) {
            throw new Error('Prefab 的节点来源键无效。');
        }
        nodeEntries.push([key, cleanFileId(fileId, `nodeFileIds.${key}`)]);
    }
    const rootFileId = cleanFileId(value.rootFileId, 'rootFileId');
    const managedNodeFileIds = sortedUniqueFileIds(value.managedNodeFileIds, 'managedNodeFileIds');
    if (!managedNodeFileIds.includes(rootFileId)) {
        throw new Error('Prefab 来源记录未声明根节点所有权。');
    }
    const prefabInstances = cleanPrefabInstances(value.prefabInstances, managedNodeFileIds, nodeEntries.map(([, fileId]) => fileId));
    return {
        schema: exports.PREFAB_SYNC_SCHEMA,
        kind: exports.PREFAB_SYNC_KIND,
        sourceHash: value.sourceHash,
        rootFileId,
        nodeFileIds: sortedNodeMap(nodeEntries),
        managedNodeFileIds,
        managedComponentFileIds: sortedUniqueFileIds(value.managedComponentFileIds, 'managedComponentFileIds'),
        managedHelperFileIds: sortedUniqueFileIds(value.managedHelperFileIds, 'managedHelperFileIds'),
        ...(prefabInstances ? { prefabInstances } : {}),
    };
}
function planPrefabRecoveryTarget(pendingPrefabUuid, boundPrefabUuid, pendingAssetExists) {
    if (!pendingPrefabUuid) {
        return {
            targetUuid: boundPrefabUuid,
            clearPending: false,
            clearBinding: false,
        };
    }
    if (pendingAssetExists) {
        return {
            targetUuid: pendingPrefabUuid,
            clearPending: false,
            clearBinding: false,
        };
    }
    const bindingPointsAtMissingPending = boundPrefabUuid === pendingPrefabUuid;
    return {
        targetUuid: bindingPointsAtMissingPending ? undefined : boundPrefabUuid,
        clearPending: true,
        clearBinding: bindingPointsAtMissingPending,
    };
}
function prefabJsonContainsSyncRecord(contents, record) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j;
    let parsed;
    try {
        parsed = JSON.parse(typeof contents === 'string' ? contents : contents.toString('utf8'));
    }
    catch {
        return false;
    }
    if (!Array.isArray(parsed)) {
        return false;
    }
    const entries = parsed;
    const resolve = (ref) => Number.isInteger(ref === null || ref === void 0 ? void 0 : ref.__id__)
        ? entries[ref.__id__] : undefined;
    const rootIndex = (_b = (_a = entries[0]) === null || _a === void 0 ? void 0 : _a.data) === null || _b === void 0 ? void 0 : _b.__id__;
    const foreignInfos = new Set();
    for (const item of entries) {
        if ((item === null || item === void 0 ? void 0 : item.__type__) === 'cc.PrefabInfo' && (typeof ((_c = item.asset) === null || _c === void 0 ? void 0 : _c.__uuid__) === 'string'
            || (Number.isInteger(rootIndex) && Number.isInteger((_d = item.root) === null || _d === void 0 ? void 0 : _d.__id__) && item.root.__id__ !== rootIndex))) {
            foreignInfos.add(item);
        }
    }
    for (const item of entries) {
        if (foreignInfos.has(resolve((_e = resolve(item === null || item === void 0 ? void 0 : item.node)) === null || _e === void 0 ? void 0 : _e._prefab))) {
            const componentInfo = resolve(item.__prefab);
            if (componentInfo)
                foreignInfos.add(componentInfo);
        }
    }
    const nodeFileIds = new Set();
    const componentFileIds = new Set();
    for (const item of parsed) {
        if (!item || typeof item !== 'object') {
            continue;
        }
        const value = item;
        if (foreignInfos.has(value))
            continue;
        const fileId = typeof value.fileId === 'string' ? value.fileId : '';
        if (!fileId) {
            continue;
        }
        const target = value.__type__ === 'cc.PrefabInfo'
            ? nodeFileIds
            : value.__type__ === 'cc.CompPrefabInfo'
                ? componentFileIds
                : null;
        if (!target) {
            continue;
        }
        if (target.has(fileId)) {
            return false;
        }
        target.add(fileId);
    }
    // A native instance keeps its template PrefabInfo.fileId. Its host-owned
    // identity is the instance fileId, scoped to roots reachable in this host.
    // Never traverse another native instance to claim its internal source IDs.
    const nativeRoots = [];
    const visited = new Set();
    const visitHost = (node) => {
        if (!node || node.__type__ !== 'cc.Node' || visited.has(node))
            return;
        visited.add(node);
        for (const ref of Array.isArray(node._children) ? node._children : []) {
            const child = resolve(ref);
            if (!child || child.__type__ !== 'cc.Node')
                continue;
            if (foreignInfos.has(resolve(child._prefab)))
                nativeRoots.push({ node: child, parent: node });
            else
                visitHost(child);
        }
    };
    const hostRoot = Number.isInteger(rootIndex) ? entries[rootIndex] : undefined;
    if (hostRoot && !foreignInfos.has(resolve(hostRoot._prefab)))
        visitHost(hostRoot);
    for (const [nodeId, attachment] of Object.entries((_f = record.prefabInstances) !== null && _f !== void 0 ? _f : {})) {
        if (attachment.direct !== true)
            continue;
        if (nodeId !== attachment.instanceFileId || !record.managedNodeFileIds.includes(nodeId)
            || !Object.values(record.nodeFileIds).includes(nodeId))
            return false;
        const matches = nativeRoots.filter(({ node }) => { var _a, _b; return ((_b = resolve((_a = resolve(node._prefab)) === null || _a === void 0 ? void 0 : _a.instance)) === null || _b === void 0 ? void 0 : _b.fileId) === attachment.instanceFileId; });
        if (matches.length !== 1)
            return false;
        const { node, parent } = matches[0];
        const info = resolve(node._prefab);
        const instance = resolve(info === null || info === void 0 ? void 0 : info.instance);
        if ((info === null || info === void 0 ? void 0 : info.__type__) !== 'cc.PrefabInfo' || resolve(info.root) !== node
            || resolve(node._parent) !== parent
            || (0, uuid_1.normalizeCocosUuid)(String((_h = (_g = info.asset) === null || _g === void 0 ? void 0 : _g.__uuid__) !== null && _h !== void 0 ? _h : '')) !== (0, uuid_1.normalizeCocosUuid)(attachment.assetUuid)
            || (instance === null || instance === void 0 ? void 0 : instance.__type__) !== 'cc.PrefabInstance'
            || nodeFileIds.has(attachment.instanceFileId))
            return false;
        nodeFileIds.add(attachment.instanceFileId);
    }
    const expectedNodes = new Set([
        record.rootFileId,
        ...Object.values(record.nodeFileIds),
        ...record.managedNodeFileIds,
        ...record.managedHelperFileIds,
    ]);
    if (![...expectedNodes].every((fileId) => nodeFileIds.has(fileId))
        || !record.managedComponentFileIds.every((fileId) => componentFileIds.has(fileId)))
        return false;
    for (const [carrierId, attachment] of Object.entries((_j = record.prefabInstances) !== null && _j !== void 0 ? _j : {})) {
        if (attachment.direct === true)
            continue;
        const carriers = entries.filter((node) => {
            var _a;
            return (node === null || node === void 0 ? void 0 : node.__type__) === 'cc.Node'
                && !foreignInfos.has(resolve(node._prefab)) && ((_a = resolve(node._prefab)) === null || _a === void 0 ? void 0 : _a.fileId) === carrierId;
        });
        if (carriers.length !== 1 || !Array.isArray(carriers[0]._children))
            return false;
        const matches = carriers[0]._children.filter((ref) => {
            var _a, _b;
            const child = resolve(ref);
            const info = resolve(child === null || child === void 0 ? void 0 : child._prefab);
            const instance = resolve(info === null || info === void 0 ? void 0 : info.instance);
            return info && child && resolve(info.root) === child
                && (0, uuid_1.normalizeCocosUuid)(String((_b = (_a = info.asset) === null || _a === void 0 ? void 0 : _a.__uuid__) !== null && _b !== void 0 ? _b : '')) === (0, uuid_1.normalizeCocosUuid)(attachment.assetUuid)
                && (instance === null || instance === void 0 ? void 0 : instance.__type__) === 'cc.PrefabInstance' && instance.fileId === attachment.instanceFileId;
        });
        if (matches.length !== 1)
            return false;
    }
    return true;
}
function cleanPrefabName(value) {
    return value.replace(/[\u0000-\u001f/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 96)
        || 'FigmaPrefab';
}
function createMinimalPrefabJson(name, frame, rootFileId, rootTransformFileId) {
    const safeRootFileId = cleanFileId(rootFileId, 'rootFileId');
    const safeTransformFileId = cleanFileId(rootTransformFileId, 'rootTransformFileId');
    const width = Number.isFinite(frame.width) ? Math.max(0, frame.width) : 0;
    const height = Number.isFinite(frame.height) ? Math.max(0, frame.height) : 0;
    const safeName = cleanPrefabName(name);
    return JSON.stringify([
        {
            __type__: 'cc.Prefab',
            _name: safeName,
            _objFlags: 0,
            __editorExtras__: {},
            _native: '',
            data: { __id__: 1 },
            optimizationPolicy: 0,
            persistent: false,
        },
        {
            __type__: 'cc.Node',
            _name: safeName,
            _objFlags: 0,
            __editorExtras__: {},
            _parent: null,
            _children: [],
            _active: true,
            _components: [{ __id__: 2 }],
            _prefab: { __id__: 4 },
            _lpos: { __type__: 'cc.Vec3', x: 0, y: 0, z: 0 },
            _lrot: { __type__: 'cc.Quat', x: 0, y: 0, z: 0, w: 1 },
            _lscale: { __type__: 'cc.Vec3', x: 1, y: 1, z: 1 },
            _mobility: 0,
            _layer: 1073741824,
            _euler: { __type__: 'cc.Vec3', x: 0, y: 0, z: 0 },
            _id: '',
        },
        {
            __type__: 'cc.UITransform',
            _name: '',
            _objFlags: 0,
            __editorExtras__: {},
            node: { __id__: 1 },
            _enabled: true,
            __prefab: { __id__: 3 },
            _contentSize: { __type__: 'cc.Size', width, height },
            _anchorPoint: { __type__: 'cc.Vec2', x: 0.5, y: 0.5 },
            _id: '',
        },
        {
            __type__: 'cc.CompPrefabInfo',
            fileId: safeTransformFileId,
        },
        {
            __type__: 'cc.PrefabInfo',
            root: { __id__: 1 },
            asset: { __id__: 0 },
            fileId: safeRootFileId,
            instance: null,
            targetOverrides: null,
        },
    ], null, 2);
}
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoicHJlZmFiLXN5bmMuanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyIuLi8uLi9zb3VyY2UvaW1wb3J0ZXIvcHJlZmFiLXN5bmMudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6Ijs7O0FBK0ZBLG9EQU9DO0FBRUQsb0RBU0M7QUFFRCw0REFjQztBQUVELGdFQWFDO0FBRUQsd0RBdUJDO0FBRUQsMERBNkJDO0FBR0Qsb0RBVUM7QUFFRCxzREEwQ0M7QUFFRCw0REF5QkM7QUFFRCxvRUFpSEM7QUFPRCwwREFpRUM7QUF2ZEQsbUNBQW9DO0FBR3BDLDRDQUF1RDtBQUUxQyxRQUFBLGtCQUFrQixHQUFHLENBQVUsQ0FBQztBQUNoQyxRQUFBLGdCQUFnQixHQUFHLGNBQXVCLENBQUM7QUE4QnhELE1BQU0sY0FBYyxHQUFHLHVCQUF1QixDQUFDO0FBQy9DLE1BQU0sZUFBZSxHQUFHLDJCQUEyQixDQUFDO0FBRXBELFNBQVMsTUFBTSxDQUFDLEtBQWE7SUFDekIsT0FBTyxVQUFVLElBQUEsbUJBQVUsRUFBQyxRQUFRLENBQUMsQ0FBQyxNQUFNLENBQUMsS0FBSyxFQUFFLE1BQU0sQ0FBQyxDQUFDLE1BQU0sQ0FBQyxLQUFLLENBQUMsRUFBRSxDQUFDO0FBQ2hGLENBQUM7QUFFRCxTQUFTLFdBQVcsQ0FBQyxLQUFhO0lBQzlCLE9BQU8sS0FBSyxDQUFDLElBQUksRUFBRSxDQUFDLE9BQU8sQ0FBQyxJQUFJLEVBQUUsR0FBRyxDQUFDLENBQUM7QUFDM0MsQ0FBQztBQUVELFNBQVMsV0FBVyxDQUFDLEtBQWMsRUFBRSxLQUFhO0lBQzlDLElBQUksT0FBTyxLQUFLLEtBQUssUUFBUSxJQUFJLENBQUMsZUFBZSxDQUFDLElBQUksQ0FBQyxLQUFLLENBQUMsRUFBRSxDQUFDO1FBQzVELE1BQU0sSUFBSSxLQUFLLENBQUMsR0FBRyxLQUFLLHNCQUFzQixDQUFDLENBQUM7SUFDcEQsQ0FBQztJQUNELE9BQU8sS0FBSyxDQUFDO0FBQ2pCLENBQUM7QUFFRCxTQUFTLG1CQUFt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RTtZQUNuQixRQUFRLEVBQUUsSUFBSTtZQUNkLFFBQVEsRUFBRSxFQUFFLE1BQU0sRUFBRSxDQUFDLEVBQUU7WUFDdkIsWUFBWSxFQUFFLEVBQUUsUUFBUSxFQUFFLFNBQVMsRUFBRSxLQUFLLEVBQUUsTUFBTSxFQUFFO1lBQ3BELFlBQVksRUFBRSxFQUFFLFFBQVEsRUFBRSxTQUFTLEVBQUUsQ0FBQyxFQUFFLEdBQUcsRUFBRSxDQUFDLEVBQUUsR0FBRyxFQUFFO1lBQ3JELEdBQUcsRUFBRSxFQUFFO1NBQ1Y7UUFDRDtZQUNJLFFBQVEsRUFBRSxtQkFBbUI7WUFDN0IsTUFBTSxFQUFFLG1CQUFtQjtTQUM5QjtRQUNEO1lBQ0ksUUFBUSxFQUFFLGVBQWU7WUFDekIsSUFBSSxFQUFFLEVBQUUsTUFBTSxFQUFFLENBQUMsRUFBRTtZQUNuQixLQUFLLEVBQUUsRUFBRSxNQUFNLEVBQUUsQ0FBQyxFQUFFO1lBQ3BCLE1BQU0sRUFBRSxjQUFjO1lBQ3RCLFFBQVEsRUFBRSxJQUFJO1lBQ2QsZUFBZSxFQUFFLElBQUk7U0FDeEI7S0FDSixFQUFFLElBQUksRUFBRSxDQUFDLENBQUMsQ0FBQztBQUNoQixDQUFDIiwic291cmNlc0NvbnRlbnQiOlsiaW1wb3J0IHsgY3JlYXRlSGFzaCB9IGZyb20gJ2NyeXB0byc7XHJcbmltcG9ydCB0eXBlIHsgUmVjdCwgU2NlbmVOb2RlU3BlYyB9IGZyb20gJy4uL3R5cGVzJztcclxuaW1wb3J0IHR5cGUgeyBQcmVmYWJJbnN0YW5jZUF0dGFjaG1lbnQgfSBmcm9tICcuLi9wcmVmYWItaW5zdGFuY2UnO1xyXG5pbXBvcnQgeyBub3JtYWxpemVDb2Nvc1V1aWQgfSBmcm9tICcuLi9yb3VuZHRyaXAvdXVpZCc7XHJcblxyXG5leHBvcnQgY29uc3QgUFJFRkFCX1NZTkNfU0NIRU1BID0gMSBhcyBjb25zdDtcclxuZXhwb3J0IGNvbnN0IFBSRUZBQl9TWU5DX0tJTkQgPSAnZnJhbWUtcHJlZmFiJyBhcyBjb25zdDtcclxuXHJcbmV4cG9ydCBpbnRlcmZhY2UgUHJlZmFiU3luY1JlY29yZCB7XHJcbiAgICBzY2hlbWE6IHR5cGVvZiBQUkVGQUJfU1lOQ19TQ0hFTUE7XHJcbiAgICBraW5kOiB0eXBlb2YgUFJFRkFCX1NZTkNfS0lORDtcclxuICAgIHNvdXJjZUhhc2g6IHN0cmluZztcclxuICAgIHJvb3RGaWxlSWQ6IHN0cmluZztcclxuICAgIC8qKiBTSEEtMjU2KEZpZ21hIG5vZGUgaWRlbnRpdHkpIC0+IENvY29zIFByZWZhYkluZm8uZmlsZUlkLiAqL1xyXG4gICAgbm9kZUZpbGVJZHM6IFJlY29yZDxzdHJpbmcsIHN0cmluZz47XHJcbiAgICAvKiogRXhhY3Qgb3duZXJzaGlwIHNldHMgdXNlZCB0byBhdm9pZCB0b3VjaGluZyB1c2VyLWF1dGhvcmVkIG5vZGVzL2NvbXBvbmVudHMuICovXHJcbiAgICBtYW5hZ2VkTm9kZUZpbGVJZHM6IHN0cmluZ1tdO1xyXG4gICAgbWFuYWdlZENvbXBvbmVudEZpbGVJZHM6IHN0cmluZ1tdO1xyXG4gICAgbWFuYWdlZEhlbHBlckZpbGVJZHM6IHN0cmluZ1tdO1xyXG4gICAgcHJlZmFiSW5zdGFuY2VzPzogUmVjb3JkPHN0cmluZywgUHJlZmFiSW5zdGFuY2VBdHRhY2htZW50PjtcclxufVxyXG5cclxuZXhwb3J0IGludGVyZmFjZSBQcmVmYWJTeW5jQ2FwdHVyZSB7XHJcbiAgICBub2RlRmlsZUlkczogUmVjb3JkPHN0cmluZywgc3RyaW5nPjtcclxuICAgIG1hbmFnZWROb2RlRmlsZUlkczogc3RyaW5nW107XHJcbiAgICBtYW5hZ2VkQ29tcG9uZW50RmlsZUlkczogc3RyaW5nW107XHJcbiAgICBtYW5hZ2VkSGVscGVyRmlsZUlkczogc3RyaW5nW107XHJcbiAgICBwcmVmYWJJbnN0YW5jZXM/OiBSZWNvcmQ8c3RyaW5nLCBQcmVmYWJJbnN0YW5jZUF0dGFjaG1lbnQ+O1xyXG59XHJcblxyXG5leHBvcnQgaW50ZXJmYWNlIFByZWZhYlJlY292ZXJ5VGFyZ2V0UGxhbiB7XHJcbiAgICB0YXJnZXRVdWlkPzogc3RyaW5nO1xyXG4gICAgY2xlYXJQZW5kaW5nOiBib29sZWFuO1xyXG4gICAgY2xlYXJCaW5kaW5nOiBib29sZWFuO1xyXG59XHJcblxyXG5jb25zdCBTSEEyNTZfUEFUVEVSTiA9IC9ec2hhMjU2OlswLTlhLWZdezY0fSQvO1xyXG5jb25zdCBGSUxFX0lEX1BBVFRFUk4gPSAvXltBLVphLXowLTkrL189LV17OCwxMjh9JC87XHJcblxyXG5mdW5jdGlvbiBzaGEyNTYodmFsdWU6IHN0cmluZyk6IHN0cmluZyB7XHJcbiAgICByZXR1cm4gYHNoYTI1Njoke2NyZWF0ZUhhc2goJ3NoYTI1NicpLnVwZGF0ZSh2YWx1ZSwgJ3V0ZjgnKS5kaWdlc3QoJ2hleCcpfWA7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGNsZWFuTm9kZUlkKHZhbHVlOiBzdHJpbmcpOiBzdHJpbmcge1xyXG4gICAgcmV0dXJuIHZhbHVlLnRyaW0oKS5yZXBsYWNlKC8tL2csICc6Jyk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGNsZWFuRmlsZUlkKHZhbHVlOiB1bmtub3duLCBsYWJlbDogc3RyaW5nKTogc3RyaW5nIHtcclxuICAgIGlmICh0eXBlb2YgdmFsdWUgIT09ICdzdHJpbmcnIHx8ICFGSUxFX0lEX1BBVFRFUk4udGVzdCh2YWx1ZSkpIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoYCR7bGFiZWx9IOS4jeaYr+acieaViOeahCBDb2NvcyBmaWxlSWTjgIJgKTtcclxuICAgIH1cclxuICAgIHJldHVybiB2YWx1ZTtcclxufVxyXG5cclxuZnVuY3Rpb24gc29ydGVkVW5pcXVlRmlsZUlkcyh2YWx1ZTogdW5rbm93biwgbGFiZWw6IHN0cmluZyk6IHN0cmluZ1tdIHtcclxuICAgIGlmICghQXJyYXkuaXNBcnJheSh2YWx1ZSkpIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoYCR7bGFiZWx9IOW/hemhu+aYryBmaWxlSWQg5pWw57uE44CCYCk7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gWy4uLm5ldyBTZXQodmFsdWUubWFwKChpdGVtLCBpbmRleCkgPT4gY2xlYW5GaWxlSWQoaXRlbSwgYCR7bGFiZWx9WyR7aW5kZXh9XWApKSldLnNvcnQoKTtcclxufVxyXG5cclxuZnVuY3Rpb24gc29ydGVkTm9kZU1hcChlbnRyaWVzOiBJdGVyYWJsZTxbc3RyaW5nLCBzdHJpbmddPik6IFJlY29yZDxzdHJpbmcsIHN0cmluZz4ge1xyXG4gICAgcmV0dXJuIE9iamVjdC5mcm9tRW50cmllcyhbLi4uZW50cmllc10uc29ydCgoW2FdLCBbYl0pID0+IGEubG9jYWxlQ29tcGFyZShiKSkpO1xyXG59XHJcblxyXG5mdW5jdGlvbiBjbGVhblByZWZhYkluc3RhbmNlcyh2YWx1ZTogdW5rbm93biwgbWFuYWdlZE5vZGVzOiBzdHJpbmdbXSwgbWFwcGVkTm9kZXM6IEl0ZXJhYmxlPHN0cmluZz4pOiBSZWNvcmQ8c3RyaW5nLCBQcmVmYWJJbnN0YW5jZUF0dGFjaG1lbnQ+IHwgdW5kZWZpbmVkIHtcclxuICAgIGlmICh2YWx1ZSA9PT0gdW5kZWZpbmVkKSByZXR1cm4gdW5kZWZpbmVkO1xyXG4gICAgaWYgKCF2YWx1ZSB8fCB0eXBlb2YgdmFsdWUgIT09ICdvYmplY3QnIHx8IEFycmF5LmlzQXJyYXkodmFsdWUpKSB0aHJvdyBuZXcgRXJyb3IoJ1ByZWZhYiDlrp7kvovmiYDmnInmnYPorrDlvZXml6DmlYjjgIInKTtcclxuICAgIGNvbnN0IGVudHJpZXM6IEFycmF5PFtzdHJpbmcsIFByZWZhYkluc3RhbmNlQXR0YWNobWVudF0+ID0gW107XHJcbiAgICBjb25zdCBpbnN0YW5jZUlkcyA9IG5ldyBTZXQ8c3RyaW5nPigpO1xyXG4gICAgY29uc3QgbWFwcGVkID0gbmV3IFNldChtYXBwZWROb2Rlcyk7XHJcbiAgICBmb3IgKGNvbnN0IFtjYXJyaWVyLCByYXddIG9mIE9iamVjdC5lbnRyaWVzKHZhbHVlKSkge1xyXG4gICAgICAgIGNsZWFuRmlsZUlkKGNhcnJpZXIsICdQcmVmYWIgY2FycmllciBmaWxlSWQnKTtcclxuICAgICAgICBpZiAoIW1hbmFnZWROb2Rlcy5pbmNsdWRlcyhjYXJyaWVyKSB8fCAhcmF3IHx8IHR5cGVvZiByYXcgIT09ICdvYmplY3QnIHx8IEFycmF5LmlzQXJyYXkocmF3KSkge1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ1ByZWZhYiDlrp7kvovkuI3lsZ7kuo7lj5fnrqHoioLngrnjgIInKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgY29uc3QgaXRlbSA9IHJhdyBhcyBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPjtcclxuICAgICAgICBpZiAodHlwZW9mIGl0ZW0uYXNzZXRVdWlkICE9PSAnc3RyaW5nJyB8fCAhL15bQS1aYS16MC05Ky9fPUAuLV17MSwyNTZ9JC8udGVzdChpdGVtLmFzc2V0VXVpZCkpIHtcclxuICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKCdQcmVmYWIg5a6e5L6L6LWE5rqQIFVVSUQg5peg5pWI44CCJyk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IGluc3RhbmNlRmlsZUlkID0gY2xlYW5GaWxlSWQoaXRlbS5pbnN0YW5jZUZpbGVJZCwgJ1ByZWZhYiBpbnN0YW5jZSBmaWxlSWQnKTtcclxuICAgICAgICBpZiAoaXRlbS5kaXJlY3QgIT09IHVuZGVmaW5lZCAmJiBpdGVtLmRpcmVjdCAhPT0gdHJ1ZSkge1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ1ByZWZhYiDnm7TmjqXlrp7kvovmoIforrDml6DmlYjjgIInKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgaWYgKGl0ZW0uZGlyZWN0ID09PSB0cnVlICYmIChjYXJyaWVyICE9PSBpbnN0YW5jZUZpbGVJZCB8fCAhbWFwcGVkLmhhcyhjYXJyaWVyKSkpIHtcclxuICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKCdQcmVmYWIg55u05o6l5a6e5L6L5b+F6aG75L2/55SoIGluc3RhbmNlIGZpbGVJZCDkvZzkuLrlj5fnrqHoioLngrnouqvku73jgIInKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgaWYgKGluc3RhbmNlSWRzLmhhcyhpbnN0YW5jZUZpbGVJZCkpIHRocm93IG5ldyBFcnJvcignUHJlZmFiIOWunuS+iyBmaWxlSWQg6YeN5aSN44CCJyk7XHJcbiAgICAgICAgaW5zdGFuY2VJZHMuYWRkKGluc3RhbmNlRmlsZUlkKTtcclxuICAgICAgICBlbnRyaWVzLnB1c2goW2NhcnJpZXIsIHsgYXNzZXRVdWlkOiBub3JtYWxpemVDb2Nvc1V1aWQoaXRlbS5hc3NldFV1aWQpLCBpbnN0YW5jZUZpbGVJZCxcclxuICAgICAgICAgICAgLi4uKGl0ZW0uZGlyZWN0ID09PSB0cnVlID8geyBkaXJlY3Q6IHRydWUgYXMgY29uc3QgfSA6IHt9KSB9XSk7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gZW50cmllcy5sZW5ndGggPyBPYmplY3QuZnJvbUVudHJpZXMoZW50cmllcy5zb3J0KChbYV0sIFtiXSkgPT4gYS5sb2NhbGVDb21wYXJlKGIpKSkgOiB1bmRlZmluZWQ7XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBmaWdtYUZyYW1lU291cmNlSGFzaChmaWxlS2V5OiBzdHJpbmcsIHNvdXJjZU5vZGVJZDogc3RyaW5nKTogc3RyaW5nIHtcclxuICAgIGNvbnN0IG5vcm1hbGl6ZWRGaWxlS2V5ID0gZmlsZUtleS50cmltKCk7XHJcbiAgICBjb25zdCBub3JtYWxpemVkTm9kZUlkID0gY2xlYW5Ob2RlSWQoc291cmNlTm9kZUlkKTtcclxuICAgIGlmICghbm9ybWFsaXplZEZpbGVLZXkgfHwgIW5vcm1hbGl6ZWROb2RlSWQpIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ0ZpZ21hIEZyYW1lIOadpea6kOe8uuWwkSBmaWxlS2V5IOaIliBub2RlSWTjgIInKTtcclxuICAgIH1cclxuICAgIHJldHVybiBzaGEyNTYoYGZpZ21hLWltcG9ydGVyOmZyYW1lOnYxXFwwJHtub3JtYWxpemVkRmlsZUtleX1cXDAke25vcm1hbGl6ZWROb2RlSWR9YCk7XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBmaWdtYU5vZGVJZGVudGl0eUtleShzb3VyY2VIYXNoOiBzdHJpbmcsIG5vZGVJZDogc3RyaW5nKTogc3RyaW5nIHtcclxuICAgIGlmICghU0hBMjU2X1BBVFRFUk4udGVzdChzb3VyY2VIYXNoKSkge1xyXG4gICAgICAgIHRocm93IG5ldyBFcnJvcignUHJlZmFiIOadpea6kOaMh+e6ueagvOW8j+aXoOaViOOAgicpO1xyXG4gICAgfVxyXG4gICAgY29uc3Qgbm9ybWFsaXplZE5vZGVJZCA9IGNsZWFuTm9kZUlkKG5vZGVJZCk7XHJcbiAgICBpZiAoIW5vcm1hbGl6ZWROb2RlSWQgfHwgbm9ybWFsaXplZE5vZGVJZCA9PT0gJ19fcm9vdF9fJykge1xyXG4gICAgICAgIHRocm93IG5ldyBFcnJvcignRmlnbWEg6IqC54K5IElEIOaXoOaViOOAgicpO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIHNoYTI1NihgZmlnbWEtaW1wb3J0ZXI6bm9kZTp2MVxcMCR7c291cmNlSGFzaH1cXDAke25vcm1hbGl6ZWROb2RlSWR9YCk7XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBjb2xsZWN0U2NlbmVTcGVjRmlnbWFJZHMoc3BlY3M6IFNjZW5lTm9kZVNwZWNbXSk6IHN0cmluZ1tdIHtcclxuICAgIGNvbnN0IGlkczogc3RyaW5nW10gPSBbXTtcclxuICAgIGNvbnN0IHZpc2l0ID0gKG5vZGVzOiBTY2VuZU5vZGVTcGVjW10pID0+IHtcclxuICAgICAgICBmb3IgKGNvbnN0IG5vZGUgb2Ygbm9kZXMpIHtcclxuICAgICAgICAgICAgZm9yIChjb25zdCBpZCBvZiBbbm9kZS5maWdtYUlkLCAuLi4obm9kZS5hbGlhc0ZpZ21hSWRzID8/IFtdKV0pIHtcclxuICAgICAgICAgICAgICAgIGlmICh0eXBlb2YgaWQgPT09ICdzdHJpbmcnICYmIGlkLmxlbmd0aCA+IDAgJiYgaWQgIT09ICdfX3Jvb3RfXycpIHtcclxuICAgICAgICAgICAgICAgICAgICBpZHMucHVzaChjbGVhbk5vZGVJZChpZCkpO1xyXG4gICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGlmICghbm9kZS5wcmVmYWIpIHZpc2l0KG5vZGUuY2hpbGRyZW4pO1xyXG4gICAgICAgIH1cclxuICAgIH07XHJcbiAgICB2aXNpdChzcGVjcyk7XHJcbiAgICByZXR1cm4gWy4uLm5ldyBTZXQoaWRzKV07XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiByZXNvbHZlRXhpc3RpbmdOb2RlRmlsZUlkcyhcclxuICAgIHJlY29yZDogUHJlZmFiU3luY1JlY29yZCxcclxuICAgIGZpZ21hTm9kZUlkczogSXRlcmFibGU8c3RyaW5nPixcclxuKTogUmVjb3JkPHN0cmluZywgc3RyaW5nPiB7XHJcbiAgICBjb25zdCByZXNvbHZlZDogQXJyYXk8W3N0cmluZywgc3RyaW5nXT4gPSBbXTtcclxuICAgIGZvciAoY29uc3QgcmF3SWQgb2YgZmlnbWFOb2RlSWRzKSB7XHJcbiAgICAgICAgY29uc3Qgbm9kZUlkID0gY2xlYW5Ob2RlSWQocmF3SWQpO1xyXG4gICAgICAgIGNvbnN0IGZpbGVJZCA9IHJlY29yZC5ub2RlRmlsZUlkc1tmaWdtYU5vZGVJZGVudGl0eUtleShyZWNvcmQuc291cmNlSGFzaCwgbm9kZUlkKV07XHJcbiAgICAgICAgaWYgKGZpbGVJZCkge1xyXG4gICAgICAgICAgICByZXNvbHZlZC5wdXNoKFtub2RlSWQsIGZpbGVJZF0pO1xyXG4gICAgICAgIH1cclxuICAgIH1cclxuICAgIHJldHVybiBPYmplY3QuZnJvbUVudHJpZXMocmVzb2x2ZWQpO1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gY3JlYXRlUHJlZmFiU3luY1JlY29yZChcclxuICAgIHNvdXJjZUhhc2g6IHN0cmluZyxcclxuICAgIHJvb3RGaWdtYU5vZGVJZDogc3RyaW5nLFxyXG4gICAgcm9vdEZpbGVJZDogc3RyaW5nLFxyXG4gICAgcm9vdFRyYW5zZm9ybUZpbGVJZDogc3RyaW5nLFxyXG4pOiBQcmVmYWJTeW5jUmVjb3JkIHtcclxuICAgIGlmICghU0hBMjU2X1BBVFRFUk4udGVzdChzb3VyY2VIYXNoKSkge1xyXG4gICAgICAgIHRocm93IG5ldyBFcnJvcignUHJlZmFiIOadpea6kOaMh+e6ueagvOW8j+aXoOaViOOAgicpO1xyXG4gICAgfVxyXG4gICAgY29uc3Qgc2FmZVJvb3RGaWxlSWQgPSBjbGVhbkZpbGVJZChyb290RmlsZUlkLCAncm9vdEZpbGVJZCcpO1xyXG4gICAgY29uc3Qgc2FmZVRyYW5zZm9ybUZpbGVJZCA9IGNsZWFuRmlsZUlkKHJvb3RUcmFuc2Zvcm1GaWxlSWQsICdyb290VHJhbnNmb3JtRmlsZUlkJyk7XHJcbiAgICByZXR1cm4ge1xyXG4gICAgICAgIHNjaGVtYTogUFJFRkFCX1NZTkNfU0NIRU1BLFxyXG4gICAgICAgIGtpbmQ6IFBSRUZBQl9TWU5DX0tJTkQsXHJcbiAgICAgICAgc291cmNlSGFzaCxcclxuICAgICAgICByb290RmlsZUlkOiBzYWZlUm9vdEZpbGVJZCxcclxuICAgICAgICBub2RlRmlsZUlkczoge1xyXG4gICAgICAgICAgICBbZmlnbWFOb2RlSWRlbnRpdHlLZXkoc291cmNlSGFzaCwgcm9vdEZpZ21hTm9kZUlkKV06IHNhZmVSb290RmlsZUlkLFxyXG4gICAgICAgIH0sXHJcbiAgICAgICAgbWFuYWdlZE5vZGVGaWxlSWRzOiBbc2FmZVJvb3RGaWxlSWRdLFxyXG4gICAgICAgIG1hbmFnZWRDb21wb25lbnRGaWxlSWRzOiBbc2FmZVRyYW5zZm9ybUZpbGVJZF0sXHJcbiAgICAgICAgbWFuYWdlZEhlbHBlckZpbGVJZHM6IFtdLFxyXG4gICAgfTtcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIHJlY29yZFByZWZhYlN5bmNDYXB0dXJlKFxyXG4gICAgcHJldmlvdXM6IFByZWZhYlN5bmNSZWNvcmQsXHJcbiAgICBjYXB0dXJlOiBQcmVmYWJTeW5jQ2FwdHVyZSxcclxuKTogUHJlZmFiU3luY1JlY29yZCB7XHJcbiAgICBjb25zdCBlbnRyaWVzOiBBcnJheTxbc3RyaW5nLCBzdHJpbmddPiA9IFtdO1xyXG4gICAgZm9yIChjb25zdCBbbm9kZUlkLCByYXdGaWxlSWRdIG9mIE9iamVjdC5lbnRyaWVzKGNhcHR1cmUubm9kZUZpbGVJZHMpKSB7XHJcbiAgICAgICAgY29uc3QgZmlsZUlkID0gY2xlYW5GaWxlSWQocmF3RmlsZUlkLCBgbm9kZUZpbGVJZHMuJHtub2RlSWR9YCk7XHJcbiAgICAgICAgZW50cmllcy5wdXNoKFtmaWdtYU5vZGVJZGVudGl0eUtleShwcmV2aW91cy5zb3VyY2VIYXNoLCBub2RlSWQpLCBmaWxlSWRdKTtcclxuICAgIH1cclxuICAgIGNvbnN0IG5vZGVGaWxlSWRzID0gc29ydGVkTm9kZU1hcChlbnRyaWVzKTtcclxuICAgIGlmICghT2JqZWN0LnZhbHVlcyhub2RlRmlsZUlkcykuaW5jbHVkZXMocHJldmlvdXMucm9vdEZpbGVJZCkpIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ1ByZWZhYiDlkIzmraXnu5PmnpznvLrlsJHljp/moLnoioLngrkgZmlsZUlk77yM5bey5ouS57ud5o+Q5Lqk5p2l5rqQ6K6w5b2V44CCJyk7XHJcbiAgICB9XHJcbiAgICBjb25zdCBtYW5hZ2VkTm9kZUZpbGVJZHMgPSBzb3J0ZWRVbmlxdWVGaWxlSWRzKGNhcHR1cmUubWFuYWdlZE5vZGVGaWxlSWRzLCAnbWFuYWdlZE5vZGVGaWxlSWRzJyk7XHJcbiAgICBjb25zdCBwcmVmYWJJbnN0YW5jZXMgPSBjbGVhblByZWZhYkluc3RhbmNlcyhjYXB0dXJlLnByZWZhYkluc3RhbmNlcywgbWFuYWdlZE5vZGVGaWxlSWRzLCBPYmplY3QudmFsdWVzKG5vZGVGaWxlSWRzKSk7XHJcbiAgICByZXR1cm4ge1xyXG4gICAgICAgIHNjaGVtYTogUFJFRkFCX1NZTkNfU0NIRU1BLFxyXG4gICAgICAgIGtpbmQ6IFBSRUZBQl9TWU5DX0tJTkQsXHJcbiAgICAgICAgc291cmNlSGFzaDogcHJldmlvdXMuc291cmNlSGFzaCxcclxuICAgICAgICByb290RmlsZUlkOiBwcmV2aW91cy5yb290RmlsZUlkLFxyXG4gICAgICAgIG5vZGVGaWxlSWRzLFxyXG4gICAgICAgIG1hbmFnZWROb2RlRmlsZUlkcyxcclxuICAgICAgICBtYW5hZ2VkQ29tcG9uZW50RmlsZUlkczogc29ydGVkVW5pcXVlRmlsZUlkcyhcclxuICAgICAgICAgICAgY2FwdHVyZS5tYW5hZ2VkQ29tcG9uZW50RmlsZUlkcyxcclxuICAgICAgICAgICAgJ21hbmFnZWRDb21wb25lbnRGaWxlSWRzJyxcclxuICAgICAgICApLFxyXG4gICAgICAgIG1hbmFnZWRIZWxwZXJGaWxlSWRzOiBzb3J0ZWRVbmlxdWVGaWxlSWRzKGNhcHR1cmUubWFuYWdlZEhlbHBlckZpbGVJZHMsICdtYW5hZ2VkSGVscGVyRmlsZUlkcycpLFxyXG4gICAgICAgIC4uLihwcmVmYWJJbnN0YW5jZXMgPyB7IHByZWZhYkluc3RhbmNlcyB9IDoge30pLFxyXG4gICAgfTtcclxufVxyXG5cclxuLyoqIFJlYWQtb25seSBjb21wYXRpYmlsaXR5IHdpdGggUHJlZmFicyBpbXBvcnRlZCBiZWZvcmUgMS4wLjc4LiAqL1xyXG5leHBvcnQgZnVuY3Rpb24gcmVhZFByZWZhYlN5bmNSZWNvcmQobWV0YTogdW5rbm93bik6IFByZWZhYlN5bmNSZWNvcmQgfCBudWxsIHtcclxuICAgIGlmICghbWV0YSB8fCB0eXBlb2YgbWV0YSAhPT0gJ29iamVjdCcpIHtcclxuICAgICAgICByZXR1cm4gbnVsbDtcclxuICAgIH1cclxuICAgIGNvbnN0IHVzZXJEYXRhID0gKG1ldGEgYXMgeyB1c2VyRGF0YT86IHVua25vd24gfSkudXNlckRhdGE7XHJcbiAgICBpZiAoIXVzZXJEYXRhIHx8IHR5cGVvZiB1c2VyRGF0YSAhPT0gJ29iamVjdCcpIHtcclxuICAgICAgICByZXR1cm4gbnVsbDtcclxuICAgIH1cclxuICAgIGNvbnN0IHJhdyA9ICh1c2VyRGF0YSBhcyBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPikuZmlnbWFJbXBvcnRlcjtcclxuICAgIHJldHVybiByYXcgPT09IHVuZGVmaW5lZCA/IG51bGwgOiBwYXJzZVByZWZhYlN5bmNSZWNvcmQocmF3KTtcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIHBhcnNlUHJlZmFiU3luY1JlY29yZChyYXc6IHVua25vd24pOiBQcmVmYWJTeW5jUmVjb3JkIHtcclxuICAgIGlmICghcmF3IHx8IHR5cGVvZiByYXcgIT09ICdvYmplY3QnKSB7XHJcbiAgICAgICAgdGhyb3cgbmV3IEVycm9yKCdQcmVmYWIg55qEIGZpZ21hSW1wb3J0ZXIg5p2l5rqQ6K6w5b2V5bey5o2f5Z2P44CCJyk7XHJcbiAgICB9XHJcbiAgICBjb25zdCB2YWx1ZSA9IHJhdyBhcyBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPjtcclxuICAgIGlmICh2YWx1ZS5zY2hlbWEgIT09IFBSRUZBQl9TWU5DX1NDSEVNQSB8fCB2YWx1ZS5raW5kICE9PSBQUkVGQUJfU1lOQ19LSU5EKSB7XHJcbiAgICAgICAgdGhyb3cgbmV3IEVycm9yKCdQcmVmYWIg55qEIGZpZ21hSW1wb3J0ZXIg5p2l5rqQ6K6w5b2V54mI5pys5oiW57G75Z6L5LiN5Y+X5pSv5oyB44CCJyk7XHJcbiAgICB9XHJcbiAgICBpZiAodHlwZW9mIHZhbHVlLnNvdXJjZUhhc2ggIT09ICdzdHJpbmcnIHx8ICFTSEEyNTZfUEFUVEVSTi50ZXN0KHZhbHVlLnNvdXJjZUhhc2gpKSB7XHJcbiAgICAgICAgdGhyb3cgbmV3IEVycm9yKCdQcmVmYWIg55qEIEZpZ21hIOadpea6kOaMh+e6ueaXoOaViOOAgicpO1xyXG4gICAgfVxyXG4gICAgY29uc3QgcmF3Tm9kZUZpbGVJZHMgPSB2YWx1ZS5ub2RlRmlsZUlkcztcclxuICAgIGlmICghcmF3Tm9kZUZpbGVJZHMgfHwgdHlwZW9mIHJhd05vZGVGaWxlSWRzICE9PSAnb2JqZWN0JyB8fCBBcnJheS5pc0FycmF5KHJhd05vZGVGaWxlSWRzKSkge1xyXG4gICAgICAgIHRocm93IG5ldyBFcnJvcignUHJlZmFiIOeahOiKgueCuSBmaWxlSWQg5pig5bCE5peg5pWI44CCJyk7XHJcbiAgICB9XHJcbiAgICBjb25zdCBub2RlRW50cmllczogQXJyYXk8W3N0cmluZywgc3RyaW5nXT4gPSBbXTtcclxuICAgIGZvciAoY29uc3QgW2tleSwgZmlsZUlkXSBvZiBPYmplY3QuZW50cmllcyhyYXdOb2RlRmlsZUlkcyBhcyBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPikpIHtcclxuICAgICAgICBpZiAoIVNIQTI1Nl9QQVRURVJOLnRlc3Qoa2V5KSkge1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ1ByZWZhYiDnmoToioLngrnmnaXmupDplK7ml6DmlYjjgIInKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgbm9kZUVudHJpZXMucHVzaChba2V5LCBjbGVhbkZpbGVJZChmaWxlSWQsIGBub2RlRmlsZUlkcy4ke2tleX1gKV0pO1xyXG4gICAgfVxyXG4gICAgY29uc3Qgcm9vdEZpbGVJZCA9IGNsZWFuRmlsZUlkKHZhbHVlLnJvb3RGaWxlSWQsICdyb290RmlsZUlkJyk7XHJcbiAgICBjb25zdCBtYW5hZ2VkTm9kZUZpbGVJZHMgPSBzb3J0ZWRVbmlxdWVGaWxlSWRzKHZhbHVlLm1hbmFnZWROb2RlRmlsZUlkcywgJ21hbmFnZWROb2RlRmlsZUlkcycpO1xyXG4gICAgaWYgKCFtYW5hZ2VkTm9kZUZpbGVJZHMuaW5jbHVkZXMocm9vdEZpbGVJZCkpIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ1ByZWZhYiDmnaXmupDorrDlvZXmnKrlo7DmmI7moLnoioLngrnmiYDmnInmnYPjgIInKTtcclxuICAgIH1cclxuICAgIGNvbnN0IHByZWZhYkluc3RhbmNlcyA9IGNsZWFuUHJlZmFiSW5zdGFuY2VzKHZhbHVlLnByZWZhYkluc3RhbmNlcywgbWFuYWdlZE5vZGVGaWxlSWRzLCBub2RlRW50cmllcy5tYXAoKFssIGZpbGVJZF0pID0+IGZpbGVJZCkpO1xyXG4gICAgcmV0dXJuIHtcclxuICAgICAgICBzY2hlbWE6IFBSRUZBQl9TWU5DX1NDSEVNQSxcclxuICAgICAgICBraW5kOiBQUkVGQUJfU1lOQ19LSU5ELFxyXG4gICAgICAgIHNvdXJjZUhhc2g6IHZhbHVlLnNvdXJjZUhhc2gsXHJcbiAgICAgICAgcm9vdEZpbGVJZCxcclxuICAgICAgICBub2RlRmlsZUlkczogc29ydGVkTm9kZU1hcChub2RlRW50cmllcyksXHJcbiAgICAgICAgbWFuYWdlZE5vZGVGaWxlSWRzLFxyXG4gICAgICAgIG1hbmFnZWRDb21wb25lbnRGaWxlSWRzOiBzb3J0ZWRVbmlxdWVGaWxlSWRzKFxyXG4gICAgICAgICAgICB2YWx1ZS5tYW5hZ2VkQ29tcG9uZW50RmlsZUlkcyxcclxuICAgICAgICAgICAgJ21hbmFnZWRDb21wb25lbnRGaWxlSWRzJyxcclxuICAgICAgICApLFxyXG4gICAgICAgIG1hbmFnZWRIZWxwZXJGaWxlSWRzOiBzb3J0ZWRVbmlxdWVGaWxlSWRzKHZhbHVlLm1hbmFnZWRIZWxwZXJGaWxlSWRzLCAnbWFuYWdlZEhlbHBlckZpbGVJZHMnKSxcclxuICAgICAgICAuLi4ocHJlZmFiSW5zdGFuY2VzID8geyBwcmVmYWJJbnN0YW5jZXMgfSA6IHt9KSxcclxuICAgIH07XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBwbGFuUHJlZmFiUmVjb3ZlcnlUYXJnZXQoXHJcbiAgICBwZW5kaW5nUHJlZmFiVXVpZDogc3RyaW5nIHwgdW5kZWZpbmVkLFxyXG4gICAgYm91bmRQcmVmYWJVdWlkOiBzdHJpbmcgfCB1bmRlZmluZWQsXHJcbiAgICBwZW5kaW5nQXNzZXRFeGlzdHM6IGJvb2xlYW4sXHJcbik6IFByZWZhYlJlY292ZXJ5VGFyZ2V0UGxhbiB7XHJcbiAgICBpZiAoIXBlbmRpbmdQcmVmYWJVdWlkKSB7XHJcbiAgICAgICAgcmV0dXJuIHtcclxuICAgICAgICAgICAgdGFyZ2V0VXVpZDogYm91bmRQcmVmYWJVdWlkLFxyXG4gICAgICAgICAgICBjbGVhclBlbmRpbmc6IGZhbHNlLFxyXG4gICAgICAgICAgICBjbGVhckJpbmRpbmc6IGZhbHNlLFxyXG4gICAgICAgIH07XHJcbiAgICB9XHJcbiAgICBpZiAocGVuZGluZ0Fzc2V0RXhpc3RzKSB7XHJcbiAgICAgICAgcmV0dXJuIHtcclxuICAgICAgICAgICAgdGFyZ2V0VXVpZDogcGVuZGluZ1ByZWZhYlV1aWQsXHJcbiAgICAgICAgICAgIGNsZWFyUGVuZGluZzogZmFsc2UsXHJcbiAgICAgICAgICAgIGNsZWFyQmluZGluZzogZmFsc2UsXHJcbiAgICAgICAgfTtcclxuICAgIH1cclxuICAgIGNvbnN0IGJpbmRpbmdQb2ludHNBdE1pc3NpbmdQZW5kaW5nID0gYm91bmRQcmVmYWJVdWlkID09PSBwZW5kaW5nUHJlZmFiVXVpZDtcclxuICAgIHJldHVybiB7XHJcbiAgICAgICAgdGFyZ2V0VXVpZDogYmluZGluZ1BvaW50c0F0TWlzc2luZ1BlbmRpbmcgPyB1bmRlZmluZWQgOiBib3VuZFByZWZhYlV1aWQsXHJcbiAgICAgICAgY2xlYXJQZW5kaW5nOiB0cnVlLFxyXG4gICAgICAgIGNsZWFyQmluZGluZzogYmluZGluZ1BvaW50c0F0TWlzc2luZ1BlbmRpbmcsXHJcbiAgICB9O1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gcHJlZmFiSnNvbkNvbnRhaW5zU3luY1JlY29yZChcclxuICAgIGNvbnRlbnRzOiBzdHJpbmcgfCBCdWZmZXIsXHJcbiAgICByZWNvcmQ6IFByZWZhYlN5bmNSZWNvcmQsXHJcbik6IGJvb2xlYW4ge1xyXG4gICAgbGV0IHBhcnNlZDogdW5rbm93bjtcclxuICAgIHRyeSB7XHJcbiAgICAgICAgcGFyc2VkID0gSlNPTi5wYXJzZSh0eXBlb2YgY29udGVudHMgPT09ICdzdHJpbmcnID8gY29udGVudHMgOiBjb250ZW50cy50b1N0cmluZygndXRmOCcpKTtcclxuICAgIH0gY2F0Y2gge1xyXG4gICAgICAgIHJldHVybiBmYWxzZTtcclxuICAgIH1cclxuICAgIGlmICghQXJyYXkuaXNBcnJheShwYXJzZWQpKSB7XHJcbiAgICAgICAgcmV0dXJuIGZhbHNlO1xyXG4gICAgfVxyXG4gICAgY29uc3QgZW50cmllcyA9IHBhcnNlZCBhcyBBcnJheTxSZWNvcmQ8c3RyaW5nLCBhbnk+PjtcclxuICAgIGNvbnN0IHJlc29sdmUgPSAocmVmOiBhbnkpOiBSZWNvcmQ8c3RyaW5nLCBhbnk+IHwgdW5kZWZpbmVkID0+IE51bWJlci5pc0ludGVnZXIocmVmPy5fX2lkX18pXHJcbiAgICAgICAgPyBlbnRyaWVzW3JlZi5fX2lkX19dIDogdW5kZWZpbmVkO1xyXG4gICAgY29uc3Qgcm9vdEluZGV4ID0gZW50cmllc1swXT8uZGF0YT8uX19pZF9fO1xyXG4gICAgY29uc3QgZm9yZWlnbkluZm9zID0gbmV3IFNldDxSZWNvcmQ8c3RyaW5nLCBhbnk+PigpO1xyXG4gICAgZm9yIChjb25zdCBpdGVtIG9mIGVudHJpZXMpIHtcclxuICAgICAgICBpZiAoaXRlbT8uX190eXBlX18gPT09ICdjYy5QcmVmYWJJbmZvJyAmJiAodHlwZW9mIGl0ZW0uYXNzZXQ/Ll9fdXVpZF9fID09PSAnc3RyaW5nJ1xyXG4gICAgICAgICAgICB8fCAoTnVtYmVyLmlzSW50ZWdlcihyb290SW5kZXgpICYmIE51bWJlci5pc0ludGVnZXIoaXRlbS5yb290Py5fX2lkX18pICYmIGl0ZW0ucm9vdC5fX2lkX18gIT09IHJvb3RJbmRleCkpKSB7XHJcbiAgICAgICAgICAgIGZvcmVpZ25JbmZvcy5hZGQoaXRlbSk7XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG4gICAgZm9yIChjb25zdCBpdGVtIG9mIGVudHJpZXMpIHtcclxuICAgICAgICBpZiAoZm9yZWlnbkluZm9zLmhhcyhyZXNvbHZlKHJlc29sdmUoaXRlbT8ubm9kZSk/Ll9wcmVmYWIpISkpIHtcclxuICAgICAgICAgICAgY29uc3QgY29tcG9uZW50SW5mbyA9IHJlc29sdmUoaXRlbS5fX3ByZWZhYik7XHJcbiAgICAgICAgICAgIGlmIChjb21wb25lbnRJbmZvKSBmb3JlaWduSW5mb3MuYWRkKGNvbXBvbmVudEluZm8pO1xyXG4gICAgICAgIH1cclxuICAgIH1cclxuICAgIGNvbnN0IG5vZGVGaWxlSWRzID0gbmV3IFNldDxzdHJpbmc+KCk7XHJcbiAgICBjb25zdCBjb21wb25lbnRGaWxlSWRzID0gbmV3IFNldDxzdHJpbmc+KCk7XHJcbiAgICBmb3IgKGNvbnN0IGl0ZW0gb2YgcGFyc2VkKSB7XHJcbiAgICAgICAgaWYgKCFpdGVtIHx8IHR5cGVvZiBpdGVtICE9PSAnb2JqZWN0Jykge1xyXG4gICAgICAgICAgICBjb250aW51ZTtcclxuICAgICAgICB9XHJcbiAgICAgICAgY29uc3QgdmFsdWUgPSBpdGVtIGFzIFJlY29yZDxzdHJpbmcsIHVua25vd24+O1xyXG4gICAgICAgIGlmIChmb3JlaWduSW5mb3MuaGFzKHZhbHVlKSkgY29udGludWU7XHJcbiAgICAgICAgY29uc3QgZmlsZUlkID0gdHlwZW9mIHZhbHVlLmZpbGVJZCA9PT0gJ3N0cmluZycgPyB2YWx1ZS5maWxlSWQgOiAnJztcclxuICAgICAgICBpZiAoIWZpbGVJZCkge1xyXG4gICAgICAgICAgICBjb250aW51ZTtcclxuICAgICAgICB9XHJcbiAgICAgICAgY29uc3QgdGFyZ2V0ID0gdmFsdWUuX190eXBlX18gPT09ICdjYy5QcmVmYWJJbmZvJ1xyXG4gICAgICAgICAgICA/IG5vZGVGaWxlSWRzXHJcbiAgICAgICAgICAgIDogdmFsdWUuX190eXBlX18gPT09ICdjYy5Db21wUHJlZmFiSW5mbydcclxuICAgICAgICAgICAgICAgID8gY29tcG9uZW50RmlsZUlkc1xyXG4gICAgICAgICAgICAgICAgOiBudWxsO1xyXG4gICAgICAgIGlmICghdGFyZ2V0KSB7XHJcbiAgICAgICAgICAgIGNvbnRpbnVlO1xyXG4gICAgICAgIH1cclxuICAgICAgICBpZiAodGFyZ2V0LmhhcyhmaWxlSWQpKSB7XHJcbiAgICAgICAgICAgIHJldHVybiBmYWxzZTtcclxuICAgICAgICB9XHJcbiAgICAgICAgdGFyZ2V0LmFkZChmaWxlSWQpO1xyXG4gICAgfVxyXG4gICAgLy8gQSBuYXRpdmUgaW5zdGFuY2Uga2VlcHMgaXRzIHRlbXBsYXRlIFByZWZhYkluZm8uZmlsZUlkLiBJdHMgaG9zdC1vd25lZFxyXG4gICAgLy8gaWRlbnRpdHkgaXMgdGhlIGluc3RhbmNlIGZpbGVJZCwgc2NvcGVkIHRvIHJvb3RzIHJlYWNoYWJsZSBpbiB0aGlzIGhvc3QuXHJcbiAgICAvLyBOZXZlciB0cmF2ZXJzZSBhbm90aGVyIG5hdGl2ZSBpbnN0YW5jZSB0byBjbGFpbSBpdHMgaW50ZXJuYWwgc291cmNlIElEcy5cclxuICAgIGNvbnN0IG5hdGl2ZVJvb3RzOiBBcnJheTx7IG5vZGU6IFJlY29yZDxzdHJpbmcsIGFueT47IHBhcmVudDogUmVjb3JkPHN0cmluZywgYW55PiB9PiA9IFtdO1xyXG4gICAgY29uc3QgdmlzaXRlZCA9IG5ldyBTZXQ8UmVjb3JkPHN0cmluZywgYW55Pj4oKTtcclxuICAgIGNvbnN0IHZpc2l0SG9zdCA9IChub2RlOiBSZWNvcmQ8c3RyaW5nLCBhbnk+IHwgdW5kZWZpbmVkKTogdm9pZCA9PiB7XHJcbiAgICAgICAgaWYgKCFub2RlIHx8IG5vZGUuX190eXBlX18gIT09ICdjYy5Ob2RlJyB8fCB2aXNpdGVkLmhhcyhub2RlKSkgcmV0dXJuO1xyXG4gICAgICAgIHZpc2l0ZWQuYWRkKG5vZGUpO1xyXG4gICAgICAgIGZvciAoY29uc3QgcmVmIG9mIEFycmF5LmlzQXJyYXkobm9kZS5fY2hpbGRyZW4pID8gbm9kZS5fY2hpbGRyZW4gOiBbXSkge1xyXG4gICAgICAgICAgICBjb25zdCBjaGlsZCA9IHJlc29sdmUocmVmKTtcclxuICAgICAgICAgICAgaWYgKCFjaGlsZCB8fCBjaGlsZC5fX3R5cGVfXyAhPT0gJ2NjLk5vZGUnKSBjb250aW51ZTtcclxuICAgICAgICAgICAgaWYgKGZvcmVpZ25JbmZvcy5oYXMocmVzb2x2ZShjaGlsZC5fcHJlZmFiKSEpKSBuYXRpdmVSb290cy5wdXNoKHsgbm9kZTogY2hpbGQsIHBhcmVudDogbm9kZSB9KTtcclxuICAgICAgICAgICAgZWxzZSB2aXNpdEhvc3QoY2hpbGQpO1xyXG4gICAgICAgIH1cclxuICAgIH07XHJcbiAgICBjb25zdCBob3N0Um9vdCA9IE51bWJlci5pc0ludGVnZXIocm9vdEluZGV4KSA/IGVudHJpZXNbcm9vdEluZGV4XSA6IHVuZGVmaW5lZDtcclxuICAgIGlmIChob3N0Um9vdCAmJiAhZm9yZWlnbkluZm9zLmhhcyhyZXNvbHZlKGhvc3RSb290Ll9wcmVmYWIpISkpIHZpc2l0SG9zdChob3N0Um9vdCk7XHJcbiAgICBmb3IgKGNvbnN0IFtub2RlSWQsIGF0dGFjaG1lbnRdIG9mIE9iamVjdC5lbnRyaWVzKHJlY29yZC5wcmVmYWJJbnN0YW5jZXMgPz8ge30pKSB7XHJcbiAgICAgICAgaWYgKGF0dGFjaG1lbnQuZGlyZWN0ICE9PSB0cnVlKSBjb250aW51ZTtcclxuICAgICAgICBpZiAobm9kZUlkICE9PSBhdHRhY2htZW50Lmluc3RhbmNlRmlsZUlkIHx8ICFyZWNvcmQubWFuYWdlZE5vZGVGaWxlSWRzLmluY2x1ZGVzKG5vZGVJZClcclxuICAgICAgICAgICAgfHwgIU9iamVjdC52YWx1ZXMocmVjb3JkLm5vZGVGaWxlSWRzKS5pbmNsdWRlcyhub2RlSWQpKSByZXR1cm4gZmFsc2U7XHJcbiAgICAgICAgY29uc3QgbWF0Y2hlcyA9IG5hdGl2ZVJvb3RzLmZpbHRlcigoeyBub2RlIH0pID0+XHJcbiAgICAgICAgICAgIHJlc29sdmUocmVzb2x2ZShub2RlLl9wcmVmYWIpPy5pbnN0YW5jZSk/LmZpbGVJZCA9PT0gYXR0YWNobWVudC5pbnN0YW5jZUZpbGVJZCk7XHJcbiAgICAgICAgaWYgKG1hdGNoZXMubGVuZ3RoICE9PSAxKSByZXR1cm4gZmFsc2U7XHJcbiAgICAgICAgY29uc3QgeyBub2RlLCBwYXJlbnQgfSA9IG1hdGNoZXNbMF07XHJcbiAgICAgICAgY29uc3QgaW5mbyA9IHJlc29sdmUobm9kZS5fcHJlZmFiKTtcclxuICAgICAgICBjb25zdCBpbnN0YW5jZSA9IHJlc29sdmUoaW5mbz8uaW5zdGFuY2UpO1xyXG4gICAgICAgIGlmIChpbmZvPy5fX3R5cGVfXyAhPT0gJ2NjLlByZWZhYkluZm8nIHx8IHJlc29sdmUoaW5mby5yb290KSAhPT0gbm9kZVxyXG4gICAgICAgICAgICB8fCByZXNvbHZlKG5vZGUuX3BhcmVudCkgIT09IHBhcmVudFxyXG4gICAgICAgICAgICB8fCBub3JtYWxpemVDb2Nvc1V1aWQoU3RyaW5nKGluZm8uYXNzZXQ/Ll9fdXVpZF9fID8/ICcnKSkgIT09IG5vcm1hbGl6ZUNvY29zVXVpZChhdHRhY2htZW50LmFzc2V0VXVpZClcclxuICAgICAgICAgICAgfHwgaW5zdGFuY2U/Ll9fdHlwZV9fICE9PSAnY2MuUHJlZmFiSW5zdGFuY2UnXHJcbiAgICAgICAgICAgIHx8IG5vZGVGaWxlSWRzLmhhcyhhdHRhY2htZW50Lmluc3RhbmNlRmlsZUlkKSkgcmV0dXJuIGZhbHNlO1xyXG4gICAgICAgIG5vZGVGaWxlSWRzLmFkZChhdHRhY2htZW50Lmluc3RhbmNlRmlsZUlkKTtcclxuICAgIH1cclxuICAgIGNvbnN0IGV4cGVjdGVkTm9kZXMgPSBuZXcgU2V0KFtcclxuICAgICAgICByZWNvcmQucm9vdEZpbGVJZCxcclxuICAgICAgICAuLi5PYmplY3QudmFsdWVzKHJlY29yZC5ub2RlRmlsZUlkcyksXHJcbiAgICAgICAgLi4ucmVjb3JkLm1hbmFnZWROb2RlRmlsZUlkcyxcclxuICAgICAgICAuLi5yZWNvcmQubWFuYWdlZEhlbHBlckZpbGVJZHMsXHJcbiAgICBdKTtcclxuICAgIGlmICghWy4uLmV4cGVjdGVkTm9kZXNdLmV2ZXJ5KChmaWxlSWQpID0+IG5vZGVGaWxlSWRzLmhhcyhmaWxlSWQpKVxyXG4gICAgICAgIHx8ICFyZWNvcmQubWFuYWdlZENvbXBvbmVudEZpbGVJZHMuZXZlcnkoKGZpbGVJZCkgPT4gY29tcG9uZW50RmlsZUlkcy5oYXMoZmlsZUlkKSkpIHJldHVybiBmYWxzZTtcclxuICAgIGZvciAoY29uc3QgW2NhcnJpZXJJZCwgYXR0YWNobWVudF0gb2YgT2JqZWN0LmVudHJpZXMocmVjb3JkLnByZWZhYkluc3RhbmNlcyA/PyB7fSkpIHtcclxuICAgICAgICBpZiAoYXR0YWNobWVudC5kaXJlY3QgPT09IHRydWUpIGNvbnRpbnVlO1xyXG4gICAgICAgIGNvbnN0IGNhcnJpZXJzID0gZW50cmllcy5maWx0ZXIoKG5vZGUpID0+IG5vZGU/Ll9fdHlwZV9fID09PSAnY2MuTm9kZSdcclxuICAgICAgICAgICAgJiYgIWZvcmVpZ25JbmZvcy5oYXMocmVzb2x2ZShub2RlLl9wcmVmYWIpISkgJiYgcmVzb2x2ZShub2RlLl9wcmVmYWIpPy5maWxlSWQgPT09IGNhcnJpZXJJZCk7XHJcbiAgICAgICAgaWYgKGNhcnJpZXJzLmxlbmd0aCAhPT0gMSB8fCAhQXJyYXkuaXNBcnJheShjYXJyaWVyc1swXS5fY2hpbGRyZW4pKSByZXR1cm4gZmFsc2U7XHJcbiAgICAgICAgY29uc3QgbWF0Y2hlcyA9IGNhcnJpZXJzWzBdLl9jaGlsZHJlbi5maWx0ZXIoKHJlZjogdW5rbm93bikgPT4ge1xyXG4gICAgICAgICAgICBjb25zdCBjaGlsZCA9IHJlc29sdmUocmVmKTtcclxuICAgICAgICAgICAgY29uc3QgaW5mbyA9IHJlc29sdmUoY2hpbGQ/Ll9wcmVmYWIpO1xyXG4gICAgICAgICAgICBjb25zdCBpbnN0YW5jZSA9IHJlc29sdmUoaW5mbz8uaW5zdGFuY2UpO1xyXG4gICAgICAgICAgICByZXR1cm4gaW5mbyAmJiBjaGlsZCAmJiByZXNvbHZlKGluZm8ucm9vdCkgPT09IGNoaWxkXHJcbiAgICAgICAgICAgICAgICAmJiBub3JtYWxpemVDb2Nvc1V1aWQoU3RyaW5nKGluZm8uYXNzZXQ/Ll9fdXVpZF9fID8/ICcnKSkgPT09IG5vcm1hbGl6ZUNvY29zVXVpZChhdHRhY2htZW50LmFzc2V0VXVpZClcclxuICAgICAgICAgICAgICAgICYmIGluc3RhbmNlPy5fX3R5cGVfXyA9PT0gJ2NjLlByZWZhYkluc3RhbmNlJyAmJiBpbnN0YW5jZS5maWxlSWQgPT09IGF0dGFjaG1lbnQuaW5zdGFuY2VGaWxlSWQ7XHJcbiAgICAgICAgfSk7XHJcbiAgICAgICAgaWYgKG1hdGNoZXMubGVuZ3RoICE9PSAxKSByZXR1cm4gZmFsc2U7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gdHJ1ZTtcclxufVxyXG5cclxuZnVuY3Rpb24gY2xlYW5QcmVmYWJOYW1lKHZhbHVlOiBzdHJpbmcpOiBzdHJpbmcge1xyXG4gICAgcmV0dXJuIHZhbHVlLnJlcGxhY2UoL1tcXHUwMDAwLVxcdTAwMWYvXFxcXF0vZywgJyAnKS5yZXBsYWNlKC9cXHMrL2csICcgJykudHJpbSgpLnNsaWNlKDAsIDk2KVxyXG4gICAgICAgIHx8ICdGaWdtYVByZWZhYic7XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBjcmVhdGVNaW5pbWFsUHJlZmFiSnNvbihcclxuICAgIG5hbWU6IHN0cmluZyxcclxuICAgIGZyYW1lOiBSZWN0LFxyXG4gICAgcm9vdEZpbGVJZDogc3RyaW5nLFxyXG4gICAgcm9vdFRyYW5zZm9ybUZpbGVJZDogc3RyaW5nLFxyXG4pOiBzdHJpbmcge1xyXG4gICAgY29uc3Qgc2FmZVJvb3RGaWxlSWQgPSBjbGVhbkZpbGVJZChyb290RmlsZUlkLCAncm9vdEZpbGVJZCcpO1xyXG4gICAgY29uc3Qgc2FmZVRyYW5zZm9ybUZpbGVJZCA9IGNsZWFuRmlsZUlkKHJvb3RUcmFuc2Zvcm1GaWxlSWQsICdyb290VHJhbnNmb3JtRmlsZUlkJyk7XHJcbiAgICBjb25zdCB3aWR0aCA9IE51bWJlci5pc0Zpbml0ZShmcmFtZS53aWR0aCkgPyBNYXRoLm1heCgwLCBmcmFtZS53aWR0aCkgOiAwO1xyXG4gICAgY29uc3QgaGVpZ2h0ID0gTnVtYmVyLmlzRmluaXRlKGZyYW1lLmhlaWdodCkgPyBNYXRoLm1heCgwLCBmcmFtZS5oZWlnaHQpIDogMDtcclxuICAgIGNvbnN0IHNhZmVOYW1lID0gY2xlYW5QcmVmYWJOYW1lKG5hbWUpO1xyXG4gICAgcmV0dXJuIEpTT04uc3RyaW5naWZ5KFtcclxuICAgICAgICB7XHJcbiAgICAgICAgICAgIF9fdHlwZV9fOiAnY2MuUHJlZmFiJyxcclxuICAgICAgICAgICAgX25hbWU6IHNhZmVOYW1lLFxyXG4gICAgICAgICAgICBfb2JqRmxhZ3M6IDAsXHJcbiAgICAgICAgICAgIF9fZWRpdG9yRXh0cmFzX186IHt9LFxyXG4gICAgICAgICAgICBfbmF0aXZlOiAnJyxcclxuICAgICAgICAgICAgZGF0YTogeyBfX2lkX186IDEgfSxcclxuICAgICAgICAgICAgb3B0aW1pemF0aW9uUG9saWN5OiAwLFxyXG4gICAgICAgICAgICBwZXJzaXN0ZW50OiBmYWxzZSxcclxuICAgICAgICB9LFxyXG4gICAgICAgIHtcclxuICAgICAgICAgICAgX190eXBlX186ICdjYy5Ob2RlJyxcclxuICAgICAgICAgICAgX25hbWU6IHNhZmVOYW1lLFxyXG4gICAgICAgICAgICBfb2JqRmxhZ3M6IDAsXHJcbiAgICAgICAgICAgIF9fZWRpdG9yRXh0cmFzX186IHt9LFxyXG4gICAgICAgICAgICBfcGFyZW50OiBudWxsLFxyXG4gICAgICAgICAgICBfY2hpbGRyZW46IFtdLFxyXG4gICAgICAgICAgICBfYWN0aXZlOiB0cnVlLFxyXG4gICAgICAgICAgICBfY29tcG9uZW50czogW3sgX19pZF9fOiAyIH1dLFxyXG4gICAgICAgICAgICBfcHJlZmFiOiB7IF9faWRfXzogNCB9LFxyXG4gICAgICAgICAgICBfbHBvczogeyBfX3R5cGVfXzogJ2NjLlZlYzMnLCB4OiAwLCB5OiAwLCB6OiAwIH0sXHJcbiAgICAgICAgICAgIF9scm90OiB7IF9fdHlwZV9fOiAnY2MuUXVhdCcsIHg6IDAsIHk6IDAsIHo6IDAsIHc6IDEgfSxcclxuICAgICAgICAgICAgX2xzY2FsZTogeyBfX3R5cGVfXzogJ2NjLlZlYzMnLCB4OiAxLCB5OiAxLCB6OiAxIH0sXHJcbiAgICAgICAgICAgIF9tb2JpbGl0eTogMCxcclxuICAgICAgICAgICAgX2xheWVyOiAxMDczNzQxODI0LFxyXG4gICAgICAgICAgICBfZXVsZXI6IHsgX190eXBlX186ICdjYy5WZWMzJywgeDogMCwgeTogMCwgejogMCB9LFxyXG4gICAgICAgICAgICBfaWQ6ICcnLFxyXG4gICAgICAgIH0sXHJcbiAgICAgICAge1xyXG4gICAgICAgICAgICBfX3R5cGVfXzogJ2NjLlVJVHJhbnNmb3JtJyxcclxuICAgICAgICAgICAgX25hbWU6ICcnLFxyXG4gICAgICAgICAgICBfb2JqRmxhZ3M6IDAsXHJcbiAgICAgICAgICAgIF9fZWRpdG9yRXh0cmFzX186IHt9LFxyXG4gICAgICAgICAgICBub2RlOiB7IF9faWRfXzogMSB9LFxyXG4gICAgICAgICAgICBfZW5hYmxlZDogdHJ1ZSxcclxuICAgICAgICAgICAgX19wcmVmYWI6IHsgX19pZF9fOiAzIH0sXHJcbiAgICAgICAgICAgIF9jb250ZW50U2l6ZTogeyBfX3R5cGVfXzogJ2NjLlNpemUnLCB3aWR0aCwgaGVpZ2h0IH0sXHJcbiAgICAgICAgICAgIF9hbmNob3JQb2ludDogeyBfX3R5cGVfXzogJ2NjLlZlYzInLCB4OiAwLjUsIHk6IDAuNSB9LFxyXG4gICAgICAgICAgICBfaWQ6ICcnLFxyXG4gICAgICAgIH0sXHJcbiAgICAgICAge1xyXG4gICAgICAgICAgICBfX3R5cGVfXzogJ2NjLkNvbXBQcmVmYWJJbmZvJyxcclxuICAgICAgICAgICAgZmlsZUlkOiBzYWZlVHJhbnNmb3JtRmlsZUlkLFxyXG4gICAgICAgIH0sXHJcbiAgICAgICAge1xyXG4gICAgICAgICAgICBfX3R5cGVfXzogJ2NjLlByZWZhYkluZm8nLFxyXG4gICAgICAgICAgICByb290OiB7IF9faWRfXzogMSB9LFxyXG4gICAgICAgICAgICBhc3NldDogeyBfX2lkX186IDAgfSxcclxuICAgICAgICAgICAgZmlsZUlkOiBzYWZlUm9vdEZpbGVJZCxcclxuICAgICAgICAgICAgaW5zdGFuY2U6IG51bGwsXHJcbiAgICAgICAgICAgIHRhcmdldE92ZXJyaWRlczogbnVsbCxcclxuICAgICAgICB9LFxyXG4gICAgXSwgbnVsbCwgMik7XHJcbn1cclxuIl19