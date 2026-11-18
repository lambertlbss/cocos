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
exports.mergePrefabSyncRecord = mergePrefabSyncRecord;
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
function readPrefabSyncRecord(meta) {
    if (!meta || typeof meta !== 'object') {
        return null;
    }
    const userData = meta.userData;
    if (!userData || typeof userData !== 'object') {
        return null;
    }
    const raw = userData.figmaImporter;
    if (raw === undefined) {
        return null;
    }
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
function mergePrefabSyncRecord(meta, record) {
    const source = meta && typeof meta === 'object'
        ? meta
        : {};
    const userData = source.userData && typeof source.userData === 'object'
        ? source.userData
        : {};
    return {
        ...source,
        userData: {
            ...userData,
            figmaImporter: record,
        },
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
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoicHJlZmFiLXN5bmMuanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyIuLi8uLi9zb3VyY2UvaW1wb3J0ZXIvcHJlZmFiLXN5bmMudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6Ijs7O0FBK0ZBLG9EQU9DO0FBRUQsb0RBU0M7QUFFRCw0REFjQztBQUVELGdFQWFDO0FBRUQsd0RBdUJDO0FBRUQsMERBNkJDO0FBRUQsb0RBcURDO0FBRUQsc0RBY0M7QUFFRCw0REF5QkM7QUFFRCxvRUFpSEM7QUFPRCwwREFpRUM7QUFyZUQsbUNBQW9DO0FBR3BDLDRDQUF1RDtBQUUxQyxRQUFBLGtCQUFrQixHQUFHLENBQVUsQ0FBQztBQUNoQyxRQUFBLGdCQUFnQixHQUFHLGNBQXVCLENBQUM7QUE4QnhELE1BQU0sY0FBYyxHQUFHLHVCQUF1QixDQUFDO0FBQy9DLE1BQU0sZUFBZSxHQUFHLDJCQUEyQixDQUFDO0FBRXBELFNBQVMsTUFBTSxDQUFDLEtBQWE7SUFDekIsT0FBTyxVQUFVLElBQUEsbUJBQVUsRUFBQyxRQUFRLENBQUMsQ0FBQyxNQUFNLENBQUMsS0FBSyxFQUFFLE1BQU0sQ0FBQyxDQUFDLE1BQU0sQ0FBQyxLQUFLLENBQUMsRUFBRSxDQUFDO0FBQ2hGLENBQUM7QUFFRCxTQUFTLFdBQVcsQ0FBQyxLQUFhO0lBQzlCLE9BQU8sS0FBSyxDQUFDLElBQUksRUFBRSxDQUFDLE9BQU8sQ0FBQyxJQUFJLEVBQUUsR0FBRyxDQUFDLENBQUM7QUFDM0MsQ0FBQztBQUVELFNBQVMsV0FBVyxDQUFDLEtBQWMsRUFBRSxLQUFhO0lBQzlDLElBQUksT0FBTyxLQUFLLEtBQUssUUFBUSxJQUFJLENBQUMsZUFBZSxDQUFDLElBQUksQ0FBQyxLQUFLLENBQUMsRUFBRSxDQUFDO1FBQzVELE1BQU0sSUFBSSxLQUFLLENBQUMsR0FBRyxLQUFLLHNCQUFzQixDQUFDLENBQUM7SUFDcEQsQ0FBQztJQUNELE9BQU8sS0FBSyxDQUFDO0FBQ2pCLENBQUM7QUFFRCxTQUFTLG1CQUFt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bEQsU0FBUyxFQUFFLENBQUM7WUFDWixNQUFNLEVBQUUsVUFBVTtZQUNsQixNQUFNLEVBQUUsRUFBRSxRQUFRLEVBQUUsU0FBUyxFQUFFLENBQUMsRUFBRSxDQUFDLEVBQUUsQ0FBQyxFQUFFLENBQUMsRUFBRSxDQUFDLEVBQUUsQ0FBQyxFQUFFO1lBQ2pELEdBQUcsRUFBRSxFQUFFO1NBQ1Y7UUFDRDtZQUNJLFFBQVEsRUFBRSxnQkFBZ0I7WUFDMUIsS0FBSyxFQUFFLEVBQUU7WUFDVCxTQUFTLEVBQUUsQ0FBQztZQUNaLGdCQUFnQixFQUFFLEVBQUU7WUFDcEIsSUFBSSxFQUFFLEVBQUUsTUFBTSxFQUFFLENBQUMsRUFBRTtZQUNuQixRQUFRLEVBQUUsSUFBSTtZQUNkLFFBQVEsRUFBRSxFQUFFLE1BQU0sRUFBRSxDQUFDLEVBQUU7WUFDdkIsWUFBWSxFQUFFLEVBQUUsUUFBUSxFQUFFLFNBQVMsRUFBRSxLQUFLLEVBQUUsTUFBTSxFQUFFO1lBQ3BELFlBQVksRUFBRSxFQUFFLFFBQVEsRUFBRSxTQUFTLEVBQUUsQ0FBQyxFQUFFLEdBQUcsRUFBRSxDQUFDLEVBQUUsR0FBRyxFQUFFO1lBQ3JELEdBQUcsRUFBRSxFQUFFO1NBQ1Y7UUFDRDtZQUNJLFFBQVEsRUFBRSxtQkFBbUI7WUFDN0IsTUFBTSxFQUFFLG1CQUFtQjtTQUM5QjtRQUNEO1lBQ0ksUUFBUSxFQUFFLGVBQWU7WUFDekIsSUFBSSxFQUFFLEVBQUUsTUFBTSxFQUFFLENBQUMsRUFBRTtZQUNuQixLQUFLLEVBQUUsRUFBRSxNQUFNLEVBQUUsQ0FBQyxFQUFFO1lBQ3BCLE1BQU0sRUFBRSxjQUFjO1lBQ3RCLFFBQVEsRUFBRSxJQUFJO1lBQ2QsZUFBZSxFQUFFLElBQUk7U0FDeEI7S0FDSixFQUFFLElBQUksRUFBRSxDQUFDLENBQUMsQ0FBQztBQUNoQixDQUFDIiwic291cmNlc0NvbnRlbnQiOlsiaW1wb3J0IHsgY3JlYXRlSGFzaCB9IGZyb20gJ2NyeXB0byc7XHJcbmltcG9ydCB0eXBlIHsgUmVjdCwgU2NlbmVOb2RlU3BlYyB9IGZyb20gJy4uL3R5cGVzJztcclxuaW1wb3J0IHR5cGUgeyBQcmVmYWJJbnN0YW5jZUF0dGFjaG1lbnQgfSBmcm9tICcuLi9wcmVmYWItaW5zdGFuY2UnO1xyXG5pbXBvcnQgeyBub3JtYWxpemVDb2Nvc1V1aWQgfSBmcm9tICcuLi9yb3VuZHRyaXAvdXVpZCc7XHJcblxyXG5leHBvcnQgY29uc3QgUFJFRkFCX1NZTkNfU0NIRU1BID0gMSBhcyBjb25zdDtcclxuZXhwb3J0IGNvbnN0IFBSRUZBQl9TWU5DX0tJTkQgPSAnZnJhbWUtcHJlZmFiJyBhcyBjb25zdDtcclxuXHJcbmV4cG9ydCBpbnRlcmZhY2UgUHJlZmFiU3luY1JlY29yZCB7XHJcbiAgICBzY2hlbWE6IHR5cGVvZiBQUkVGQUJfU1lOQ19TQ0hFTUE7XHJcbiAgICBraW5kOiB0eXBlb2YgUFJFRkFCX1NZTkNfS0lORDtcclxuICAgIHNvdXJjZUhhc2g6IHN0cmluZztcclxuICAgIHJvb3RGaWxlSWQ6IHN0cmluZztcclxuICAgIC8qKiBTSEEtMjU2KEZpZ21hIG5vZGUgaWRlbnRpdHkpIC0+IENvY29zIFByZWZhYkluZm8uZmlsZUlkLiAqL1xyXG4gICAgbm9kZUZpbGVJZHM6IFJlY29yZDxzdHJpbmcsIHN0cmluZz47XHJcbiAgICAvKiogRXhhY3Qgb3duZXJzaGlwIHNldHMgdXNlZCB0byBhdm9pZCB0b3VjaGluZyB1c2VyLWF1dGhvcmVkIG5vZGVzL2NvbXBvbmVudHMuICovXHJcbiAgICBtYW5hZ2VkTm9kZUZpbGVJZHM6IHN0cmluZ1tdO1xyXG4gICAgbWFuYWdlZENvbXBvbmVudEZpbGVJZHM6IHN0cmluZ1tdO1xyXG4gICAgbWFuYWdlZEhlbHBlckZpbGVJZHM6IHN0cmluZ1tdO1xyXG4gICAgcHJlZmFiSW5zdGFuY2VzPzogUmVjb3JkPHN0cmluZywgUHJlZmFiSW5zdGFuY2VBdHRhY2htZW50PjtcclxufVxyXG5cclxuZXhwb3J0IGludGVyZmFjZSBQcmVmYWJTeW5jQ2FwdHVyZSB7XHJcbiAgICBub2RlRmlsZUlkczogUmVjb3JkPHN0cmluZywgc3RyaW5nPjtcclxuICAgIG1hbmFnZWROb2RlRmlsZUlkczogc3RyaW5nW107XHJcbiAgICBtYW5hZ2VkQ29tcG9uZW50RmlsZUlkczogc3RyaW5nW107XHJcbiAgICBtYW5hZ2VkSGVscGVyRmlsZUlkczogc3RyaW5nW107XHJcbiAgICBwcmVmYWJJbnN0YW5jZXM/OiBSZWNvcmQ8c3RyaW5nLCBQcmVmYWJJbnN0YW5jZUF0dGFjaG1lbnQ+O1xyXG59XHJcblxyXG5leHBvcnQgaW50ZXJmYWNlIFByZWZhYlJlY292ZXJ5VGFyZ2V0UGxhbiB7XHJcbiAgICB0YXJnZXRVdWlkPzogc3RyaW5nO1xyXG4gICAgY2xlYXJQZW5kaW5nOiBib29sZWFuO1xyXG4gICAgY2xlYXJCaW5kaW5nOiBib29sZWFuO1xyXG59XHJcblxyXG5jb25zdCBTSEEyNTZfUEFUVEVSTiA9IC9ec2hhMjU2OlswLTlhLWZdezY0fSQvO1xyXG5jb25zdCBGSUxFX0lEX1BBVFRFUk4gPSAvXltBLVphLXowLTkrL189LV17OCwxMjh9JC87XHJcblxyXG5mdW5jdGlvbiBzaGEyNTYodmFsdWU6IHN0cmluZyk6IHN0cmluZyB7XHJcbiAgICByZXR1cm4gYHNoYTI1Njoke2NyZWF0ZUhhc2goJ3NoYTI1NicpLnVwZGF0ZSh2YWx1ZSwgJ3V0ZjgnKS5kaWdlc3QoJ2hleCcpfWA7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGNsZWFuTm9kZUlkKHZhbHVlOiBzdHJpbmcpOiBzdHJpbmcge1xyXG4gICAgcmV0dXJuIHZhbHVlLnRyaW0oKS5yZXBsYWNlKC8tL2csICc6Jyk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGNsZWFuRmlsZUlkKHZhbHVlOiB1bmtub3duLCBsYWJlbDogc3RyaW5nKTogc3RyaW5nIHtcclxuICAgIGlmICh0eXBlb2YgdmFsdWUgIT09ICdzdHJpbmcnIHx8ICFGSUxFX0lEX1BBVFRFUk4udGVzdCh2YWx1ZSkpIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoYCR7bGFiZWx9IOS4jeaYr+acieaViOeahCBDb2NvcyBmaWxlSWTjgIJgKTtcclxuICAgIH1cclxuICAgIHJldHVybiB2YWx1ZTtcclxufVxyXG5cclxuZnVuY3Rpb24gc29ydGVkVW5pcXVlRmlsZUlkcyh2YWx1ZTogdW5rbm93biwgbGFiZWw6IHN0cmluZyk6IHN0cmluZ1tdIHtcclxuICAgIGlmICghQXJyYXkuaXNBcnJheSh2YWx1ZSkpIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoYCR7bGFiZWx9IOW/hemhu+aYryBmaWxlSWQg5pWw57uE44CCYCk7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gWy4uLm5ldyBTZXQodmFsdWUubWFwKChpdGVtLCBpbmRleCkgPT4gY2xlYW5GaWxlSWQoaXRlbSwgYCR7bGFiZWx9WyR7aW5kZXh9XWApKSldLnNvcnQoKTtcclxufVxyXG5cclxuZnVuY3Rpb24gc29ydGVkTm9kZU1hcChlbnRyaWVzOiBJdGVyYWJsZTxbc3RyaW5nLCBzdHJpbmddPik6IFJlY29yZDxzdHJpbmcsIHN0cmluZz4ge1xyXG4gICAgcmV0dXJuIE9iamVjdC5mcm9tRW50cmllcyhbLi4uZW50cmllc10uc29ydCgoW2FdLCBbYl0pID0+IGEubG9jYWxlQ29tcGFyZShiKSkpO1xyXG59XHJcblxyXG5mdW5jdGlvbiBjbGVhblByZWZhYkluc3RhbmNlcyh2YWx1ZTogdW5rbm93biwgbWFuYWdlZE5vZGVzOiBzdHJpbmdbXSwgbWFwcGVkTm9kZXM6IEl0ZXJhYmxlPHN0cmluZz4pOiBSZWNvcmQ8c3RyaW5nLCBQcmVmYWJJbnN0YW5jZUF0dGFjaG1lbnQ+IHwgdW5kZWZpbmVkIHtcclxuICAgIGlmICh2YWx1ZSA9PT0gdW5kZWZpbmVkKSByZXR1cm4gdW5kZWZpbmVkO1xyXG4gICAgaWYgKCF2YWx1ZSB8fCB0eXBlb2YgdmFsdWUgIT09ICdvYmplY3QnIHx8IEFycmF5LmlzQXJyYXkodmFsdWUpKSB0aHJvdyBuZXcgRXJyb3IoJ1ByZWZhYiDlrp7kvovmiYDmnInmnYPorrDlvZXml6DmlYjjgIInKTtcclxuICAgIGNvbnN0IGVudHJpZXM6IEFycmF5PFtzdHJpbmcsIFByZWZhYkluc3RhbmNlQXR0YWNobWVudF0+ID0gW107XHJcbiAgICBjb25zdCBpbnN0YW5jZUlkcyA9IG5ldyBTZXQ8c3RyaW5nPigpO1xyXG4gICAgY29uc3QgbWFwcGVkID0gbmV3IFNldChtYXBwZWROb2Rlcyk7XHJcbiAgICBmb3IgKGNvbnN0IFtjYXJyaWVyLCByYXddIG9mIE9iamVjdC5lbnRyaWVzKHZhbHVlKSkge1xyXG4gICAgICAgIGNsZWFuRmlsZUlkKGNhcnJpZXIsICdQcmVmYWIgY2FycmllciBmaWxlSWQnKTtcclxuICAgICAgICBpZiAoIW1hbmFnZWROb2Rlcy5pbmNsdWRlcyhjYXJyaWVyKSB8fCAhcmF3IHx8IHR5cGVvZiByYXcgIT09ICdvYmplY3QnIHx8IEFycmF5LmlzQXJyYXkocmF3KSkge1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ1ByZWZhYiDlrp7kvovkuI3lsZ7kuo7lj5fnrqHoioLngrnjgIInKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgY29uc3QgaXRlbSA9IHJhdyBhcyBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPjtcclxuICAgICAgICBpZiAodHlwZW9mIGl0ZW0uYXNzZXRVdWlkICE9PSAnc3RyaW5nJyB8fCAhL15bQS1aYS16MC05Ky9fPUAuLV17MSwyNTZ9JC8udGVzdChpdGVtLmFzc2V0VXVpZCkpIHtcclxuICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKCdQcmVmYWIg5a6e5L6L6LWE5rqQIFVVSUQg5peg5pWI44CCJyk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IGluc3RhbmNlRmlsZUlkID0gY2xlYW5GaWxlSWQoaXRlbS5pbnN0YW5jZUZpbGVJZCwgJ1ByZWZhYiBpbnN0YW5jZSBmaWxlSWQnKTtcclxuICAgICAgICBpZiAoaXRlbS5kaXJlY3QgIT09IHVuZGVmaW5lZCAmJiBpdGVtLmRpcmVjdCAhPT0gdHJ1ZSkge1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ1ByZWZhYiDnm7TmjqXlrp7kvovmoIforrDml6DmlYjjgIInKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgaWYgKGl0ZW0uZGlyZWN0ID09PSB0cnVlICYmIChjYXJyaWVyICE9PSBpbnN0YW5jZUZpbGVJZCB8fCAhbWFwcGVkLmhhcyhjYXJyaWVyKSkpIHtcclxuICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKCdQcmVmYWIg55u05o6l5a6e5L6L5b+F6aG75L2/55SoIGluc3RhbmNlIGZpbGVJZCDkvZzkuLrlj5fnrqHoioLngrnouqvku73jgIInKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgaWYgKGluc3RhbmNlSWRzLmhhcyhpbnN0YW5jZUZpbGVJZCkpIHRocm93IG5ldyBFcnJvcignUHJlZmFiIOWunuS+iyBmaWxlSWQg6YeN5aSN44CCJyk7XHJcbiAgICAgICAgaW5zdGFuY2VJZHMuYWRkKGluc3RhbmNlRmlsZUlkKTtcclxuICAgICAgICBlbnRyaWVzLnB1c2goW2NhcnJpZXIsIHsgYXNzZXRVdWlkOiBub3JtYWxpemVDb2Nvc1V1aWQoaXRlbS5hc3NldFV1aWQpLCBpbnN0YW5jZUZpbGVJZCxcclxuICAgICAgICAgICAgLi4uKGl0ZW0uZGlyZWN0ID09PSB0cnVlID8geyBkaXJlY3Q6IHRydWUgYXMgY29uc3QgfSA6IHt9KSB9XSk7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gZW50cmllcy5sZW5ndGggPyBPYmplY3QuZnJvbUVudHJpZXMoZW50cmllcy5zb3J0KChbYV0sIFtiXSkgPT4gYS5sb2NhbGVDb21wYXJlKGIpKSkgOiB1bmRlZmluZWQ7XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBmaWdtYUZyYW1lU291cmNlSGFzaChmaWxlS2V5OiBzdHJpbmcsIHNvdXJjZU5vZGVJZDogc3RyaW5nKTogc3RyaW5nIHtcclxuICAgIGNvbnN0IG5vcm1hbGl6ZWRGaWxlS2V5ID0gZmlsZUtleS50cmltKCk7XHJcbiAgICBjb25zdCBub3JtYWxpemVkTm9kZUlkID0gY2xlYW5Ob2RlSWQoc291cmNlTm9kZUlkKTtcclxuICAgIGlmICghbm9ybWFsaXplZEZpbGVLZXkgfHwgIW5vcm1hbGl6ZWROb2RlSWQpIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ0ZpZ21hIEZyYW1lIOadpea6kOe8uuWwkSBmaWxlS2V5IOaIliBub2RlSWTjgIInKTtcclxuICAgIH1cclxuICAgIHJldHVybiBzaGEyNTYoYGZpZ21hLWltcG9ydGVyOmZyYW1lOnYxXFwwJHtub3JtYWxpemVkRmlsZUtleX1cXDAke25vcm1hbGl6ZWROb2RlSWR9YCk7XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBmaWdtYU5vZGVJZGVudGl0eUtleShzb3VyY2VIYXNoOiBzdHJpbmcsIG5vZGVJZDogc3RyaW5nKTogc3RyaW5nIHtcclxuICAgIGlmICghU0hBMjU2X1BBVFRFUk4udGVzdChzb3VyY2VIYXNoKSkge1xyXG4gICAgICAgIHRocm93IG5ldyBFcnJvcignUHJlZmFiIOadpea6kOaMh+e6ueagvOW8j+aXoOaViOOAgicpO1xyXG4gICAgfVxyXG4gICAgY29uc3Qgbm9ybWFsaXplZE5vZGVJZCA9IGNsZWFuTm9kZUlkKG5vZGVJZCk7XHJcbiAgICBpZiAoIW5vcm1hbGl6ZWROb2RlSWQgfHwgbm9ybWFsaXplZE5vZGVJZCA9PT0gJ19fcm9vdF9fJykge1xyXG4gICAgICAgIHRocm93IG5ldyBFcnJvcignRmlnbWEg6IqC54K5IElEIOaXoOaViOOAgicpO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIHNoYTI1NihgZmlnbWEtaW1wb3J0ZXI6bm9kZTp2MVxcMCR7c291cmNlSGFzaH1cXDAke25vcm1hbGl6ZWROb2RlSWR9YCk7XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBjb2xsZWN0U2NlbmVTcGVjRmlnbWFJZHMoc3BlY3M6IFNjZW5lTm9kZVNwZWNbXSk6IHN0cmluZ1tdIHtcclxuICAgIGNvbnN0IGlkczogc3RyaW5nW10gPSBbXTtcclxuICAgIGNvbnN0IHZpc2l0ID0gKG5vZGVzOiBTY2VuZU5vZGVTcGVjW10pID0+IHtcclxuICAgICAgICBmb3IgKGNvbnN0IG5vZGUgb2Ygbm9kZXMpIHtcclxuICAgICAgICAgICAgZm9yIChjb25zdCBpZCBvZiBbbm9kZS5maWdtYUlkLCAuLi4obm9kZS5hbGlhc0ZpZ21hSWRzID8/IFtdKV0pIHtcclxuICAgICAgICAgICAgICAgIGlmICh0eXBlb2YgaWQgPT09ICdzdHJpbmcnICYmIGlkLmxlbmd0aCA+IDAgJiYgaWQgIT09ICdfX3Jvb3RfXycpIHtcclxuICAgICAgICAgICAgICAgICAgICBpZHMucHVzaChjbGVhbk5vZGVJZChpZCkpO1xyXG4gICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGlmICghbm9kZS5wcmVmYWIpIHZpc2l0KG5vZGUuY2hpbGRyZW4pO1xyXG4gICAgICAgIH1cclxuICAgIH07XHJcbiAgICB2aXNpdChzcGVjcyk7XHJcbiAgICByZXR1cm4gWy4uLm5ldyBTZXQoaWRzKV07XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiByZXNvbHZlRXhpc3RpbmdOb2RlRmlsZUlkcyhcclxuICAgIHJlY29yZDogUHJlZmFiU3luY1JlY29yZCxcclxuICAgIGZpZ21hTm9kZUlkczogSXRlcmFibGU8c3RyaW5nPixcclxuKTogUmVjb3JkPHN0cmluZywgc3RyaW5nPiB7XHJcbiAgICBjb25zdCByZXNvbHZlZDogQXJyYXk8W3N0cmluZywgc3RyaW5nXT4gPSBbXTtcclxuICAgIGZvciAoY29uc3QgcmF3SWQgb2YgZmlnbWFOb2RlSWRzKSB7XHJcbiAgICAgICAgY29uc3Qgbm9kZUlkID0gY2xlYW5Ob2RlSWQocmF3SWQpO1xyXG4gICAgICAgIGNvbnN0IGZpbGVJZCA9IHJlY29yZC5ub2RlRmlsZUlkc1tmaWdtYU5vZGVJZGVudGl0eUtleShyZWNvcmQuc291cmNlSGFzaCwgbm9kZUlkKV07XHJcbiAgICAgICAgaWYgKGZpbGVJZCkge1xyXG4gICAgICAgICAgICByZXNvbHZlZC5wdXNoKFtub2RlSWQsIGZpbGVJZF0pO1xyXG4gICAgICAgIH1cclxuICAgIH1cclxuICAgIHJldHVybiBPYmplY3QuZnJvbUVudHJpZXMocmVzb2x2ZWQpO1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gY3JlYXRlUHJlZmFiU3luY1JlY29yZChcclxuICAgIHNvdXJjZUhhc2g6IHN0cmluZyxcclxuICAgIHJvb3RGaWdtYU5vZGVJZDogc3RyaW5nLFxyXG4gICAgcm9vdEZpbGVJZDogc3RyaW5nLFxyXG4gICAgcm9vdFRyYW5zZm9ybUZpbGVJZDogc3RyaW5nLFxyXG4pOiBQcmVmYWJTeW5jUmVjb3JkIHtcclxuICAgIGlmICghU0hBMjU2X1BBVFRFUk4udGVzdChzb3VyY2VIYXNoKSkge1xyXG4gICAgICAgIHRocm93IG5ldyBFcnJvcignUHJlZmFiIOadpea6kOaMh+e6ueagvOW8j+aXoOaViOOAgicpO1xyXG4gICAgfVxyXG4gICAgY29uc3Qgc2FmZVJvb3RGaWxlSWQgPSBjbGVhbkZpbGVJZChyb290RmlsZUlkLCAncm9vdEZpbGVJZCcpO1xyXG4gICAgY29uc3Qgc2FmZVRyYW5zZm9ybUZpbGVJZCA9IGNsZWFuRmlsZUlkKHJvb3RUcmFuc2Zvcm1GaWxlSWQsICdyb290VHJhbnNmb3JtRmlsZUlkJyk7XHJcbiAgICByZXR1cm4ge1xyXG4gICAgICAgIHNjaGVtYTogUFJFRkFCX1NZTkNfU0NIRU1BLFxyXG4gICAgICAgIGtpbmQ6IFBSRUZBQl9TWU5DX0tJTkQsXHJcbiAgICAgICAgc291cmNlSGFzaCxcclxuICAgICAgICByb290RmlsZUlkOiBzYWZlUm9vdEZpbGVJZCxcclxuICAgICAgICBub2RlRmlsZUlkczoge1xyXG4gICAgICAgICAgICBbZmlnbWFOb2RlSWRlbnRpdHlLZXkoc291cmNlSGFzaCwgcm9vdEZpZ21hTm9kZUlkKV06IHNhZmVSb290RmlsZUlkLFxyXG4gICAgICAgIH0sXHJcbiAgICAgICAgbWFuYWdlZE5vZGVGaWxlSWRzOiBbc2FmZVJvb3RGaWxlSWRdLFxyXG4gICAgICAgIG1hbmFnZWRDb21wb25lbnRGaWxlSWRzOiBbc2FmZVRyYW5zZm9ybUZpbGVJZF0sXHJcbiAgICAgICAgbWFuYWdlZEhlbHBlckZpbGVJZHM6IFtdLFxyXG4gICAgfTtcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIHJlY29yZFByZWZhYlN5bmNDYXB0dXJlKFxyXG4gICAgcHJldmlvdXM6IFByZWZhYlN5bmNSZWNvcmQsXHJcbiAgICBjYXB0dXJlOiBQcmVmYWJTeW5jQ2FwdHVyZSxcclxuKTogUHJlZmFiU3luY1JlY29yZCB7XHJcbiAgICBjb25zdCBlbnRyaWVzOiBBcnJheTxbc3RyaW5nLCBzdHJpbmddPiA9IFtdO1xyXG4gICAgZm9yIChjb25zdCBbbm9kZUlkLCByYXdGaWxlSWRdIG9mIE9iamVjdC5lbnRyaWVzKGNhcHR1cmUubm9kZUZpbGVJZHMpKSB7XHJcbiAgICAgICAgY29uc3QgZmlsZUlkID0gY2xlYW5GaWxlSWQocmF3RmlsZUlkLCBgbm9kZUZpbGVJZHMuJHtub2RlSWR9YCk7XHJcbiAgICAgICAgZW50cmllcy5wdXNoKFtmaWdtYU5vZGVJZGVudGl0eUtleShwcmV2aW91cy5zb3VyY2VIYXNoLCBub2RlSWQpLCBmaWxlSWRdKTtcclxuICAgIH1cclxuICAgIGNvbnN0IG5vZGVGaWxlSWRzID0gc29ydGVkTm9kZU1hcChlbnRyaWVzKTtcclxuICAgIGlmICghT2JqZWN0LnZhbHVlcyhub2RlRmlsZUlkcykuaW5jbHVkZXMocHJldmlvdXMucm9vdEZpbGVJZCkpIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ1ByZWZhYiDlkIzmraXnu5PmnpznvLrlsJHljp/moLnoioLngrkgZmlsZUlk77yM5bey5ouS57ud5o+Q5Lqk5p2l5rqQ6K6w5b2V44CCJyk7XHJcbiAgICB9XHJcbiAgICBjb25zdCBtYW5hZ2VkTm9kZUZpbGVJZHMgPSBzb3J0ZWRVbmlxdWVGaWxlSWRzKGNhcHR1cmUubWFuYWdlZE5vZGVGaWxlSWRzLCAnbWFuYWdlZE5vZGVGaWxlSWRzJyk7XHJcbiAgICBjb25zdCBwcmVmYWJJbnN0YW5jZXMgPSBjbGVhblByZWZhYkluc3RhbmNlcyhjYXB0dXJlLnByZWZhYkluc3RhbmNlcywgbWFuYWdlZE5vZGVGaWxlSWRzLCBPYmplY3QudmFsdWVzKG5vZGVGaWxlSWRzKSk7XHJcbiAgICByZXR1cm4ge1xyXG4gICAgICAgIHNjaGVtYTogUFJFRkFCX1NZTkNfU0NIRU1BLFxyXG4gICAgICAgIGtpbmQ6IFBSRUZBQl9TWU5DX0tJTkQsXHJcbiAgICAgICAgc291cmNlSGFzaDogcHJldmlvdXMuc291cmNlSGFzaCxcclxuICAgICAgICByb290RmlsZUlkOiBwcmV2aW91cy5yb290RmlsZUlkLFxyXG4gICAgICAgIG5vZGVGaWxlSWRzLFxyXG4gICAgICAgIG1hbmFnZWROb2RlRmlsZUlkcyxcclxuICAgICAgICBtYW5hZ2VkQ29tcG9uZW50RmlsZUlkczogc29ydGVkVW5pcXVlRmlsZUlkcyhcclxuICAgICAgICAgICAgY2FwdHVyZS5tYW5hZ2VkQ29tcG9uZW50RmlsZUlkcyxcclxuICAgICAgICAgICAgJ21hbmFnZWRDb21wb25lbnRGaWxlSWRzJyxcclxuICAgICAgICApLFxyXG4gICAgICAgIG1hbmFnZWRIZWxwZXJGaWxlSWRzOiBzb3J0ZWRVbmlxdWVGaWxlSWRzKGNhcHR1cmUubWFuYWdlZEhlbHBlckZpbGVJZHMsICdtYW5hZ2VkSGVscGVyRmlsZUlkcycpLFxyXG4gICAgICAgIC4uLihwcmVmYWJJbnN0YW5jZXMgPyB7IHByZWZhYkluc3RhbmNlcyB9IDoge30pLFxyXG4gICAgfTtcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIHJlYWRQcmVmYWJTeW5jUmVjb3JkKG1ldGE6IHVua25vd24pOiBQcmVmYWJTeW5jUmVjb3JkIHwgbnVsbCB7XHJcbiAgICBpZiAoIW1ldGEgfHwgdHlwZW9mIG1ldGEgIT09ICdvYmplY3QnKSB7XHJcbiAgICAgICAgcmV0dXJuIG51bGw7XHJcbiAgICB9XHJcbiAgICBjb25zdCB1c2VyRGF0YSA9IChtZXRhIGFzIHsgdXNlckRhdGE/OiB1bmtub3duIH0pLnVzZXJEYXRhO1xyXG4gICAgaWYgKCF1c2VyRGF0YSB8fCB0eXBlb2YgdXNlckRhdGEgIT09ICdvYmplY3QnKSB7XHJcbiAgICAgICAgcmV0dXJuIG51bGw7XHJcbiAgICB9XHJcbiAgICBjb25zdCByYXcgPSAodXNlckRhdGEgYXMgUmVjb3JkPHN0cmluZywgdW5rbm93bj4pLmZpZ21hSW1wb3J0ZXI7XHJcbiAgICBpZiAocmF3ID09PSB1bmRlZmluZWQpIHtcclxuICAgICAgICByZXR1cm4gbnVsbDtcclxuICAgIH1cclxuICAgIGlmICghcmF3IHx8IHR5cGVvZiByYXcgIT09ICdvYmplY3QnKSB7XHJcbiAgICAgICAgdGhyb3cgbmV3IEVycm9yKCdQcmVmYWIg55qEIGZpZ21hSW1wb3J0ZXIg5p2l5rqQ6K6w5b2V5bey5o2f5Z2P44CCJyk7XHJcbiAgICB9XHJcbiAgICBjb25zdCB2YWx1ZSA9IHJhdyBhcyBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPjtcclxuICAgIGlmICh2YWx1ZS5zY2hlbWEgIT09IFBSRUZBQl9TWU5DX1NDSEVNQSB8fCB2YWx1ZS5raW5kICE9PSBQUkVGQUJfU1lOQ19LSU5EKSB7XHJcbiAgICAgICAgdGhyb3cgbmV3IEVycm9yKCdQcmVmYWIg55qEIGZpZ21hSW1wb3J0ZXIg5p2l5rqQ6K6w5b2V54mI5pys5oiW57G75Z6L5LiN5Y+X5pSv5oyB44CCJyk7XHJcbiAgICB9XHJcbiAgICBpZiAodHlwZW9mIHZhbHVlLnNvdXJjZUhhc2ggIT09ICdzdHJpbmcnIHx8ICFTSEEyNTZfUEFUVEVSTi50ZXN0KHZhbHVlLnNvdXJjZUhhc2gpKSB7XHJcbiAgICAgICAgdGhyb3cgbmV3IEVycm9yKCdQcmVmYWIg55qEIEZpZ21hIOadpea6kOaMh+e6ueaXoOaViOOAgicpO1xyXG4gICAgfVxyXG4gICAgY29uc3QgcmF3Tm9kZUZpbGVJZHMgPSB2YWx1ZS5ub2RlRmlsZUlkcztcclxuICAgIGlmICghcmF3Tm9kZUZpbGVJZHMgfHwgdHlwZW9mIHJhd05vZGVGaWxlSWRzICE9PSAnb2JqZWN0JyB8fCBBcnJheS5pc0FycmF5KHJhd05vZGVGaWxlSWRzKSkge1xyXG4gICAgICAgIHRocm93IG5ldyBFcnJvcignUHJlZmFiIOeahOiKgueCuSBmaWxlSWQg5pig5bCE5peg5pWI44CCJyk7XHJcbiAgICB9XHJcbiAgICBjb25zdCBub2RlRW50cmllczogQXJyYXk8W3N0cmluZywgc3RyaW5nXT4gPSBbXTtcclxuICAgIGZvciAoY29uc3QgW2tleSwgZmlsZUlkXSBvZiBPYmplY3QuZW50cmllcyhyYXdOb2RlRmlsZUlkcyBhcyBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPikpIHtcclxuICAgICAgICBpZiAoIVNIQTI1Nl9QQVRURVJOLnRlc3Qoa2V5KSkge1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ1ByZWZhYiDnmoToioLngrnmnaXmupDplK7ml6DmlYjjgIInKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgbm9kZUVudHJpZXMucHVzaChba2V5LCBjbGVhbkZpbGVJZChmaWxlSWQsIGBub2RlRmlsZUlkcy4ke2tleX1gKV0pO1xyXG4gICAgfVxyXG4gICAgY29uc3Qgcm9vdEZpbGVJZCA9IGNsZWFuRmlsZUlkKHZhbHVlLnJvb3RGaWxlSWQsICdyb290RmlsZUlkJyk7XHJcbiAgICBjb25zdCBtYW5hZ2VkTm9kZUZpbGVJZHMgPSBzb3J0ZWRVbmlxdWVGaWxlSWRzKHZhbHVlLm1hbmFnZWROb2RlRmlsZUlkcywgJ21hbmFnZWROb2RlRmlsZUlkcycpO1xyXG4gICAgaWYgKCFtYW5hZ2VkTm9kZUZpbGVJZHMuaW5jbHVkZXMocm9vdEZpbGVJZCkpIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ1ByZWZhYiDmnaXmupDorrDlvZXmnKrlo7DmmI7moLnoioLngrnmiYDmnInmnYPjgIInKTtcclxuICAgIH1cclxuICAgIGNvbnN0IHByZWZhYkluc3RhbmNlcyA9IGNsZWFuUHJlZmFiSW5zdGFuY2VzKHZhbHVlLnByZWZhYkluc3RhbmNlcywgbWFuYWdlZE5vZGVGaWxlSWRzLCBub2RlRW50cmllcy5tYXAoKFssIGZpbGVJZF0pID0+IGZpbGVJZCkpO1xyXG4gICAgcmV0dXJuIHtcclxuICAgICAgICBzY2hlbWE6IFBSRUZBQl9TWU5DX1NDSEVNQSxcclxuICAgICAgICBraW5kOiBQUkVGQUJfU1lOQ19LSU5ELFxyXG4gICAgICAgIHNvdXJjZUhhc2g6IHZhbHVlLnNvdXJjZUhhc2gsXHJcbiAgICAgICAgcm9vdEZpbGVJZCxcclxuICAgICAgICBub2RlRmlsZUlkczogc29ydGVkTm9kZU1hcChub2RlRW50cmllcyksXHJcbiAgICAgICAgbWFuYWdlZE5vZGVGaWxlSWRzLFxyXG4gICAgICAgIG1hbmFnZWRDb21wb25lbnRGaWxlSWRzOiBzb3J0ZWRVbmlxdWVGaWxlSWRzKFxyXG4gICAgICAgICAgICB2YWx1ZS5tYW5hZ2VkQ29tcG9uZW50RmlsZUlkcyxcclxuICAgICAgICAgICAgJ21hbmFnZWRDb21wb25lbnRGaWxlSWRzJyxcclxuICAgICAgICApLFxyXG4gICAgICAgIG1hbmFnZWRIZWxwZXJGaWxlSWRzOiBzb3J0ZWRVbmlxdWVGaWxlSWRzKHZhbHVlLm1hbmFnZWRIZWxwZXJGaWxlSWRzLCAnbWFuYWdlZEhlbHBlckZpbGVJZHMnKSxcclxuICAgICAgICAuLi4ocHJlZmFiSW5zdGFuY2VzID8geyBwcmVmYWJJbnN0YW5jZXMgfSA6IHt9KSxcclxuICAgIH07XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBtZXJnZVByZWZhYlN5bmNSZWNvcmQobWV0YTogdW5rbm93biwgcmVjb3JkOiBQcmVmYWJTeW5jUmVjb3JkKTogUmVjb3JkPHN0cmluZywgdW5rbm93bj4ge1xyXG4gICAgY29uc3Qgc291cmNlID0gbWV0YSAmJiB0eXBlb2YgbWV0YSA9PT0gJ29iamVjdCdcclxuICAgICAgICA/IG1ldGEgYXMgUmVjb3JkPHN0cmluZywgdW5rbm93bj5cclxuICAgICAgICA6IHt9O1xyXG4gICAgY29uc3QgdXNlckRhdGEgPSBzb3VyY2UudXNlckRhdGEgJiYgdHlwZW9mIHNvdXJjZS51c2VyRGF0YSA9PT0gJ29iamVjdCdcclxuICAgICAgICA/IHNvdXJjZS51c2VyRGF0YSBhcyBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPlxyXG4gICAgICAgIDoge307XHJcbiAgICByZXR1cm4ge1xyXG4gICAgICAgIC4uLnNvdXJjZSxcclxuICAgICAgICB1c2VyRGF0YToge1xyXG4gICAgICAgICAgICAuLi51c2VyRGF0YSxcclxuICAgICAgICAgICAgZmlnbWFJbXBvcnRlcjogcmVjb3JkLFxyXG4gICAgICAgIH0sXHJcbiAgICB9O1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gcGxhblByZWZhYlJlY292ZXJ5VGFyZ2V0KFxyXG4gICAgcGVuZGluZ1ByZWZhYlV1aWQ6IHN0cmluZyB8IHVuZGVmaW5lZCxcclxuICAgIGJvdW5kUHJlZmFiVXVpZDogc3RyaW5nIHwgdW5kZWZpbmVkLFxyXG4gICAgcGVuZGluZ0Fzc2V0RXhpc3RzOiBib29sZWFuLFxyXG4pOiBQcmVmYWJSZWNvdmVyeVRhcmdldFBsYW4ge1xyXG4gICAgaWYgKCFwZW5kaW5nUHJlZmFiVXVpZCkge1xyXG4gICAgICAgIHJldHVybiB7XHJcbiAgICAgICAgICAgIHRhcmdldFV1aWQ6IGJvdW5kUHJlZmFiVXVpZCxcclxuICAgICAgICAgICAgY2xlYXJQZW5kaW5nOiBmYWxzZSxcclxuICAgICAgICAgICAgY2xlYXJCaW5kaW5nOiBmYWxzZSxcclxuICAgICAgICB9O1xyXG4gICAgfVxyXG4gICAgaWYgKHBlbmRpbmdBc3NldEV4aXN0cykge1xyXG4gICAgICAgIHJldHVybiB7XHJcbiAgICAgICAgICAgIHRhcmdldFV1aWQ6IHBlbmRpbmdQcmVmYWJVdWlkLFxyXG4gICAgICAgICAgICBjbGVhclBlbmRpbmc6IGZhbHNlLFxyXG4gICAgICAgICAgICBjbGVhckJpbmRpbmc6IGZhbHNlLFxyXG4gICAgICAgIH07XHJcbiAgICB9XHJcbiAgICBjb25zdCBiaW5kaW5nUG9pbnRzQXRNaXNzaW5nUGVuZGluZyA9IGJvdW5kUHJlZmFiVXVpZCA9PT0gcGVuZGluZ1ByZWZhYlV1aWQ7XHJcbiAgICByZXR1cm4ge1xyXG4gICAgICAgIHRhcmdldFV1aWQ6IGJpbmRpbmdQb2ludHNBdE1pc3NpbmdQZW5kaW5nID8gdW5kZWZpbmVkIDogYm91bmRQcmVmYWJVdWlkLFxyXG4gICAgICAgIGNsZWFyUGVuZGluZzogdHJ1ZSxcclxuICAgICAgICBjbGVhckJpbmRpbmc6IGJpbmRpbmdQb2ludHNBdE1pc3NpbmdQZW5kaW5nLFxyXG4gICAgfTtcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIHByZWZhYkpzb25Db250YWluc1N5bmNSZWNvcmQoXHJcbiAgICBjb250ZW50czogc3RyaW5nIHwgQnVmZmVyLFxyXG4gICAgcmVjb3JkOiBQcmVmYWJTeW5jUmVjb3JkLFxyXG4pOiBib29sZWFuIHtcclxuICAgIGxldCBwYXJzZWQ6IHVua25vd247XHJcbiAgICB0cnkge1xyXG4gICAgICAgIHBhcnNlZCA9IEpTT04ucGFyc2UodHlwZW9mIGNvbnRlbnRzID09PSAnc3RyaW5nJyA/IGNvbnRlbnRzIDogY29udGVudHMudG9TdHJpbmcoJ3V0ZjgnKSk7XHJcbiAgICB9IGNhdGNoIHtcclxuICAgICAgICByZXR1cm4gZmFsc2U7XHJcbiAgICB9XHJcbiAgICBpZiAoIUFycmF5LmlzQXJyYXkocGFyc2VkKSkge1xyXG4gICAgICAgIHJldHVybiBmYWxzZTtcclxuICAgIH1cclxuICAgIGNvbnN0IGVudHJpZXMgPSBwYXJzZWQgYXMgQXJyYXk8UmVjb3JkPHN0cmluZywgYW55Pj47XHJcbiAgICBjb25zdCByZXNvbHZlID0gKHJlZjogYW55KTogUmVjb3JkPHN0cmluZywgYW55PiB8IHVuZGVmaW5lZCA9PiBOdW1iZXIuaXNJbnRlZ2VyKHJlZj8uX19pZF9fKVxyXG4gICAgICAgID8gZW50cmllc1tyZWYuX19pZF9fXSA6IHVuZGVmaW5lZDtcclxuICAgIGNvbnN0IHJvb3RJbmRleCA9IGVudHJpZXNbMF0/LmRhdGE/Ll9faWRfXztcclxuICAgIGNvbnN0IGZvcmVpZ25JbmZvcyA9IG5ldyBTZXQ8UmVjb3JkPHN0cmluZywgYW55Pj4oKTtcclxuICAgIGZvciAoY29uc3QgaXRlbSBvZiBlbnRyaWVzKSB7XHJcbiAgICAgICAgaWYgKGl0ZW0/Ll9fdHlwZV9fID09PSAnY2MuUHJlZmFiSW5mbycgJiYgKHR5cGVvZiBpdGVtLmFzc2V0Py5fX3V1aWRfXyA9PT0gJ3N0cmluZydcclxuICAgICAgICAgICAgfHwgKE51bWJlci5pc0ludGVnZXIocm9vdEluZGV4KSAmJiBOdW1iZXIuaXNJbnRlZ2VyKGl0ZW0ucm9vdD8uX19pZF9fKSAmJiBpdGVtLnJvb3QuX19pZF9fICE9PSByb290SW5kZXgpKSkge1xyXG4gICAgICAgICAgICBmb3JlaWduSW5mb3MuYWRkKGl0ZW0pO1xyXG4gICAgICAgIH1cclxuICAgIH1cclxuICAgIGZvciAoY29uc3QgaXRlbSBvZiBlbnRyaWVzKSB7XHJcbiAgICAgICAgaWYgKGZvcmVpZ25JbmZvcy5oYXMocmVzb2x2ZShyZXNvbHZlKGl0ZW0/Lm5vZGUpPy5fcHJlZmFiKSEpKSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGNvbXBvbmVudEluZm8gPSByZXNvbHZlKGl0ZW0uX19wcmVmYWIpO1xyXG4gICAgICAgICAgICBpZiAoY29tcG9uZW50SW5mbykgZm9yZWlnbkluZm9zLmFkZChjb21wb25lbnRJbmZvKTtcclxuICAgICAgICB9XHJcbiAgICB9XHJcbiAgICBjb25zdCBub2RlRmlsZUlkcyA9IG5ldyBTZXQ8c3RyaW5nPigpO1xyXG4gICAgY29uc3QgY29tcG9uZW50RmlsZUlkcyA9IG5ldyBTZXQ8c3RyaW5nPigpO1xyXG4gICAgZm9yIChjb25zdCBpdGVtIG9mIHBhcnNlZCkge1xyXG4gICAgICAgIGlmICghaXRlbSB8fCB0eXBlb2YgaXRlbSAhPT0gJ29iamVjdCcpIHtcclxuICAgICAgICAgICAgY29udGludWU7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IHZhbHVlID0gaXRlbSBhcyBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPjtcclxuICAgICAgICBpZiAoZm9yZWlnbkluZm9zLmhhcyh2YWx1ZSkpIGNvbnRpbnVlO1xyXG4gICAgICAgIGNvbnN0IGZpbGVJZCA9IHR5cGVvZiB2YWx1ZS5maWxlSWQgPT09ICdzdHJpbmcnID8gdmFsdWUuZmlsZUlkIDogJyc7XHJcbiAgICAgICAgaWYgKCFmaWxlSWQpIHtcclxuICAgICAgICAgICAgY29udGludWU7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IHRhcmdldCA9IHZhbHVlLl9fdHlwZV9fID09PSAnY2MuUHJlZmFiSW5mbydcclxuICAgICAgICAgICAgPyBub2RlRmlsZUlkc1xyXG4gICAgICAgICAgICA6IHZhbHVlLl9fdHlwZV9fID09PSAnY2MuQ29tcFByZWZhYkluZm8nXHJcbiAgICAgICAgICAgICAgICA/IGNvbXBvbmVudEZpbGVJZHNcclxuICAgICAgICAgICAgICAgIDogbnVsbDtcclxuICAgICAgICBpZiAoIXRhcmdldCkge1xyXG4gICAgICAgICAgICBjb250aW51ZTtcclxuICAgICAgICB9XHJcbiAgICAgICAgaWYgKHRhcmdldC5oYXMoZmlsZUlkKSkge1xyXG4gICAgICAgICAgICByZXR1cm4gZmFsc2U7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHRhcmdldC5hZGQoZmlsZUlkKTtcclxuICAgIH1cclxuICAgIC8vIEEgbmF0aXZlIGluc3RhbmNlIGtlZXBzIGl0cyB0ZW1wbGF0ZSBQcmVmYWJJbmZvLmZpbGVJZC4gSXRzIGhvc3Qtb3duZWRcclxuICAgIC8vIGlkZW50aXR5IGlzIHRoZSBpbnN0YW5jZSBmaWxlSWQsIHNjb3BlZCB0byByb290cyByZWFjaGFibGUgaW4gdGhpcyBob3N0LlxyXG4gICAgLy8gTmV2ZXIgdHJhdmVyc2UgYW5vdGhlciBuYXRpdmUgaW5zdGFuY2UgdG8gY2xhaW0gaXRzIGludGVybmFsIHNvdXJjZSBJRHMuXHJcbiAgICBjb25zdCBuYXRpdmVSb290czogQXJyYXk8eyBub2RlOiBSZWNvcmQ8c3RyaW5nLCBhbnk+OyBwYXJlbnQ6IFJlY29yZDxzdHJpbmcsIGFueT4gfT4gPSBbXTtcclxuICAgIGNvbnN0IHZpc2l0ZWQgPSBuZXcgU2V0PFJlY29yZDxzdHJpbmcsIGFueT4+KCk7XHJcbiAgICBjb25zdCB2aXNpdEhvc3QgPSAobm9kZTogUmVjb3JkPHN0cmluZywgYW55PiB8IHVuZGVmaW5lZCk6IHZvaWQgPT4ge1xyXG4gICAgICAgIGlmICghbm9kZSB8fCBub2RlLl9fdHlwZV9fICE9PSAnY2MuTm9kZScgfHwgdmlzaXRlZC5oYXMobm9kZSkpIHJldHVybjtcclxuICAgICAgICB2aXNpdGVkLmFkZChub2RlKTtcclxuICAgICAgICBmb3IgKGNvbnN0IHJlZiBvZiBBcnJheS5pc0FycmF5KG5vZGUuX2NoaWxkcmVuKSA/IG5vZGUuX2NoaWxkcmVuIDogW10pIHtcclxuICAgICAgICAgICAgY29uc3QgY2hpbGQgPSByZXNvbHZlKHJlZik7XHJcbiAgICAgICAgICAgIGlmICghY2hpbGQgfHwgY2hpbGQuX190eXBlX18gIT09ICdjYy5Ob2RlJykgY29udGludWU7XHJcbiAgICAgICAgICAgIGlmIChmb3JlaWduSW5mb3MuaGFzKHJlc29sdmUoY2hpbGQuX3ByZWZhYikhKSkgbmF0aXZlUm9vdHMucHVzaCh7IG5vZGU6IGNoaWxkLCBwYXJlbnQ6IG5vZGUgfSk7XHJcbiAgICAgICAgICAgIGVsc2UgdmlzaXRIb3N0KGNoaWxkKTtcclxuICAgICAgICB9XHJcbiAgICB9O1xyXG4gICAgY29uc3QgaG9zdFJvb3QgPSBOdW1iZXIuaXNJbnRlZ2VyKHJvb3RJbmRleCkgPyBlbnRyaWVzW3Jvb3RJbmRleF0gOiB1bmRlZmluZWQ7XHJcbiAgICBpZiAoaG9zdFJvb3QgJiYgIWZvcmVpZ25JbmZvcy5oYXMocmVzb2x2ZShob3N0Um9vdC5fcHJlZmFiKSEpKSB2aXNpdEhvc3QoaG9zdFJvb3QpO1xyXG4gICAgZm9yIChjb25zdCBbbm9kZUlkLCBhdHRhY2htZW50XSBvZiBPYmplY3QuZW50cmllcyhyZWNvcmQucHJlZmFiSW5zdGFuY2VzID8/IHt9KSkge1xyXG4gICAgICAgIGlmIChhdHRhY2htZW50LmRpcmVjdCAhPT0gdHJ1ZSkgY29udGludWU7XHJcbiAgICAgICAgaWYgKG5vZGVJZCAhPT0gYXR0YWNobWVudC5pbnN0YW5jZUZpbGVJZCB8fCAhcmVjb3JkLm1hbmFnZWROb2RlRmlsZUlkcy5pbmNsdWRlcyhub2RlSWQpXHJcbiAgICAgICAgICAgIHx8ICFPYmplY3QudmFsdWVzKHJlY29yZC5ub2RlRmlsZUlkcykuaW5jbHVkZXMobm9kZUlkKSkgcmV0dXJuIGZhbHNlO1xyXG4gICAgICAgIGNvbnN0IG1hdGNoZXMgPSBuYXRpdmVSb290cy5maWx0ZXIoKHsgbm9kZSB9KSA9PlxyXG4gICAgICAgICAgICByZXNvbHZlKHJlc29sdmUobm9kZS5fcHJlZmFiKT8uaW5zdGFuY2UpPy5maWxlSWQgPT09IGF0dGFjaG1lbnQuaW5zdGFuY2VGaWxlSWQpO1xyXG4gICAgICAgIGlmIChtYXRjaGVzLmxlbmd0aCAhPT0gMSkgcmV0dXJuIGZhbHNlO1xyXG4gICAgICAgIGNvbnN0IHsgbm9kZSwgcGFyZW50IH0gPSBtYXRjaGVzWzBdO1xyXG4gICAgICAgIGNvbnN0IGluZm8gPSByZXNvbHZlKG5vZGUuX3ByZWZhYik7XHJcbiAgICAgICAgY29uc3QgaW5zdGFuY2UgPSByZXNvbHZlKGluZm8/Lmluc3RhbmNlKTtcclxuICAgICAgICBpZiAoaW5mbz8uX190eXBlX18gIT09ICdjYy5QcmVmYWJJbmZvJyB8fCByZXNvbHZlKGluZm8ucm9vdCkgIT09IG5vZGVcclxuICAgICAgICAgICAgfHwgcmVzb2x2ZShub2RlLl9wYXJlbnQpICE9PSBwYXJlbnRcclxuICAgICAgICAgICAgfHwgbm9ybWFsaXplQ29jb3NVdWlkKFN0cmluZyhpbmZvLmFzc2V0Py5fX3V1aWRfXyA/PyAnJykpICE9PSBub3JtYWxpemVDb2Nvc1V1aWQoYXR0YWNobWVudC5hc3NldFV1aWQpXHJcbiAgICAgICAgICAgIHx8IGluc3RhbmNlPy5fX3R5cGVfXyAhPT0gJ2NjLlByZWZhYkluc3RhbmNlJ1xyXG4gICAgICAgICAgICB8fCBub2RlRmlsZUlkcy5oYXMoYXR0YWNobWVudC5pbnN0YW5jZUZpbGVJZCkpIHJldHVybiBmYWxzZTtcclxuICAgICAgICBub2RlRmlsZUlkcy5hZGQoYXR0YWNobWVudC5pbnN0YW5jZUZpbGVJZCk7XHJcbiAgICB9XHJcbiAgICBjb25zdCBleHBlY3RlZE5vZGVzID0gbmV3IFNldChbXHJcbiAgICAgICAgcmVjb3JkLnJvb3RGaWxlSWQsXHJcbiAgICAgICAgLi4uT2JqZWN0LnZhbHVlcyhyZWNvcmQubm9kZUZpbGVJZHMpLFxyXG4gICAgICAgIC4uLnJlY29yZC5tYW5hZ2VkTm9kZUZpbGVJZHMsXHJcbiAgICAgICAgLi4ucmVjb3JkLm1hbmFnZWRIZWxwZXJGaWxlSWRzLFxyXG4gICAgXSk7XHJcbiAgICBpZiAoIVsuLi5leHBlY3RlZE5vZGVzXS5ldmVyeSgoZmlsZUlkKSA9PiBub2RlRmlsZUlkcy5oYXMoZmlsZUlkKSlcclxuICAgICAgICB8fCAhcmVjb3JkLm1hbmFnZWRDb21wb25lbnRGaWxlSWRzLmV2ZXJ5KChmaWxlSWQpID0+IGNvbXBvbmVudEZpbGVJZHMuaGFzKGZpbGVJZCkpKSByZXR1cm4gZmFsc2U7XHJcbiAgICBmb3IgKGNvbnN0IFtjYXJyaWVySWQsIGF0dGFjaG1lbnRdIG9mIE9iamVjdC5lbnRyaWVzKHJlY29yZC5wcmVmYWJJbnN0YW5jZXMgPz8ge30pKSB7XHJcbiAgICAgICAgaWYgKGF0dGFjaG1lbnQuZGlyZWN0ID09PSB0cnVlKSBjb250aW51ZTtcclxuICAgICAgICBjb25zdCBjYXJyaWVycyA9IGVudHJpZXMuZmlsdGVyKChub2RlKSA9PiBub2RlPy5fX3R5cGVfXyA9PT0gJ2NjLk5vZGUnXHJcbiAgICAgICAgICAgICYmICFmb3JlaWduSW5mb3MuaGFzKHJlc29sdmUobm9kZS5fcHJlZmFiKSEpICYmIHJlc29sdmUobm9kZS5fcHJlZmFiKT8uZmlsZUlkID09PSBjYXJyaWVySWQpO1xyXG4gICAgICAgIGlmIChjYXJyaWVycy5sZW5ndGggIT09IDEgfHwgIUFycmF5LmlzQXJyYXkoY2FycmllcnNbMF0uX2NoaWxkcmVuKSkgcmV0dXJuIGZhbHNlO1xyXG4gICAgICAgIGNvbnN0IG1hdGNoZXMgPSBjYXJyaWVyc1swXS5fY2hpbGRyZW4uZmlsdGVyKChyZWY6IHVua25vd24pID0+IHtcclxuICAgICAgICAgICAgY29uc3QgY2hpbGQgPSByZXNvbHZlKHJlZik7XHJcbiAgICAgICAgICAgIGNvbnN0IGluZm8gPSByZXNvbHZlKGNoaWxkPy5fcHJlZmFiKTtcclxuICAgICAgICAgICAgY29uc3QgaW5zdGFuY2UgPSByZXNvbHZlKGluZm8/Lmluc3RhbmNlKTtcclxuICAgICAgICAgICAgcmV0dXJuIGluZm8gJiYgY2hpbGQgJiYgcmVzb2x2ZShpbmZvLnJvb3QpID09PSBjaGlsZFxyXG4gICAgICAgICAgICAgICAgJiYgbm9ybWFsaXplQ29jb3NVdWlkKFN0cmluZyhpbmZvLmFzc2V0Py5fX3V1aWRfXyA/PyAnJykpID09PSBub3JtYWxpemVDb2Nvc1V1aWQoYXR0YWNobWVudC5hc3NldFV1aWQpXHJcbiAgICAgICAgICAgICAgICAmJiBpbnN0YW5jZT8uX190eXBlX18gPT09ICdjYy5QcmVmYWJJbnN0YW5jZScgJiYgaW5zdGFuY2UuZmlsZUlkID09PSBhdHRhY2htZW50Lmluc3RhbmNlRmlsZUlkO1xyXG4gICAgICAgIH0pO1xyXG4gICAgICAgIGlmIChtYXRjaGVzLmxlbmd0aCAhPT0gMSkgcmV0dXJuIGZhbHNlO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIHRydWU7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGNsZWFuUHJlZmFiTmFtZSh2YWx1ZTogc3RyaW5nKTogc3RyaW5nIHtcclxuICAgIHJldHVybiB2YWx1ZS5yZXBsYWNlKC9bXFx1MDAwMC1cXHUwMDFmL1xcXFxdL2csICcgJykucmVwbGFjZSgvXFxzKy9nLCAnICcpLnRyaW0oKS5zbGljZSgwLCA5NilcclxuICAgICAgICB8fCAnRmlnbWFQcmVmYWInO1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gY3JlYXRlTWluaW1hbFByZWZhYkpzb24oXHJcbiAgICBuYW1lOiBzdHJpbmcsXHJcbiAgICBmcmFtZTogUmVjdCxcclxuICAgIHJvb3RGaWxlSWQ6IHN0cmluZyxcclxuICAgIHJvb3RUcmFuc2Zvcm1GaWxlSWQ6IHN0cmluZyxcclxuKTogc3RyaW5nIHtcclxuICAgIGNvbnN0IHNhZmVSb290RmlsZUlkID0gY2xlYW5GaWxlSWQocm9vdEZpbGVJZCwgJ3Jvb3RGaWxlSWQnKTtcclxuICAgIGNvbnN0IHNhZmVUcmFuc2Zvcm1GaWxlSWQgPSBjbGVhbkZpbGVJZChyb290VHJhbnNmb3JtRmlsZUlkLCAncm9vdFRyYW5zZm9ybUZpbGVJZCcpO1xyXG4gICAgY29uc3Qgd2lkdGggPSBOdW1iZXIuaXNGaW5pdGUoZnJhbWUud2lkdGgpID8gTWF0aC5tYXgoMCwgZnJhbWUud2lkdGgpIDogMDtcclxuICAgIGNvbnN0IGhlaWdodCA9IE51bWJlci5pc0Zpbml0ZShmcmFtZS5oZWlnaHQpID8gTWF0aC5tYXgoMCwgZnJhbWUuaGVpZ2h0KSA6IDA7XHJcbiAgICBjb25zdCBzYWZlTmFtZSA9IGNsZWFuUHJlZmFiTmFtZShuYW1lKTtcclxuICAgIHJldHVybiBKU09OLnN0cmluZ2lmeShbXHJcbiAgICAgICAge1xyXG4gICAgICAgICAgICBfX3R5cGVfXzogJ2NjLlByZWZhYicsXHJcbiAgICAgICAgICAgIF9uYW1lOiBzYWZlTmFtZSxcclxuICAgICAgICAgICAgX29iakZsYWdzOiAwLFxyXG4gICAgICAgICAgICBfX2VkaXRvckV4dHJhc19fOiB7fSxcclxuICAgICAgICAgICAgX25hdGl2ZTogJycsXHJcbiAgICAgICAgICAgIGRhdGE6IHsgX19pZF9fOiAxIH0sXHJcbiAgICAgICAgICAgIG9wdGltaXphdGlvblBvbGljeTogMCxcclxuICAgICAgICAgICAgcGVyc2lzdGVudDogZmFsc2UsXHJcbiAgICAgICAgfSxcclxuICAgICAgICB7XHJcbiAgICAgICAgICAgIF9fdHlwZV9fOiAnY2MuTm9kZScsXHJcbiAgICAgICAgICAgIF9uYW1lOiBzYWZlTmFtZSxcclxuICAgICAgICAgICAgX29iakZsYWdzOiAwLFxyXG4gICAgICAgICAgICBfX2VkaXRvckV4dHJhc19fOiB7fSxcclxuICAgICAgICAgICAgX3BhcmVudDogbnVsbCxcclxuICAgICAgICAgICAgX2NoaWxkcmVuOiBbXSxcclxuICAgICAgICAgICAgX2FjdGl2ZTogdHJ1ZSxcclxuICAgICAgICAgICAgX2NvbXBvbmVudHM6IFt7IF9faWRfXzogMiB9XSxcclxuICAgICAgICAgICAgX3ByZWZhYjogeyBfX2lkX186IDQgfSxcclxuICAgICAgICAgICAgX2xwb3M6IHsgX190eXBlX186ICdjYy5WZWMzJywgeDogMCwgeTogMCwgejogMCB9LFxyXG4gICAgICAgICAgICBfbHJvdDogeyBfX3R5cGVfXzogJ2NjLlF1YXQnLCB4OiAwLCB5OiAwLCB6OiAwLCB3OiAxIH0sXHJcbiAgICAgICAgICAgIF9sc2NhbGU6IHsgX190eXBlX186ICdjYy5WZWMzJywgeDogMSwgeTogMSwgejogMSB9LFxyXG4gICAgICAgICAgICBfbW9iaWxpdHk6IDAsXHJcbiAgICAgICAgICAgIF9sYXllcjogMTA3Mzc0MTgyNCxcclxuICAgICAgICAgICAgX2V1bGVyOiB7IF9fdHlwZV9fOiAnY2MuVmVjMycsIHg6IDAsIHk6IDAsIHo6IDAgfSxcclxuICAgICAgICAgICAgX2lkOiAnJyxcclxuICAgICAgICB9LFxyXG4gICAgICAgIHtcclxuICAgICAgICAgICAgX190eXBlX186ICdjYy5VSVRyYW5zZm9ybScsXHJcbiAgICAgICAgICAgIF9uYW1lOiAnJyxcclxuICAgICAgICAgICAgX29iakZsYWdzOiAwLFxyXG4gICAgICAgICAgICBfX2VkaXRvckV4dHJhc19fOiB7fSxcclxuICAgICAgICAgICAgbm9kZTogeyBfX2lkX186IDEgfSxcclxuICAgICAgICAgICAgX2VuYWJsZWQ6IHRydWUsXHJcbiAgICAgICAgICAgIF9fcHJlZmFiOiB7IF9faWRfXzogMyB9LFxyXG4gICAgICAgICAgICBfY29udGVudFNpemU6IHsgX190eXBlX186ICdjYy5TaXplJywgd2lkdGgsIGhlaWdodCB9LFxyXG4gICAgICAgICAgICBfYW5jaG9yUG9pbnQ6IHsgX190eXBlX186ICdjYy5WZWMyJywgeDogMC41LCB5OiAwLjUgfSxcclxuICAgICAgICAgICAgX2lkOiAnJyxcclxuICAgICAgICB9LFxyXG4gICAgICAgIHtcclxuICAgICAgICAgICAgX190eXBlX186ICdjYy5Db21wUHJlZmFiSW5mbycsXHJcbiAgICAgICAgICAgIGZpbGVJZDogc2FmZVRyYW5zZm9ybUZpbGVJZCxcclxuICAgICAgICB9LFxyXG4gICAgICAgIHtcclxuICAgICAgICAgICAgX190eXBlX186ICdjYy5QcmVmYWJJbmZvJyxcclxuICAgICAgICAgICAgcm9vdDogeyBfX2lkX186IDEgfSxcclxuICAgICAgICAgICAgYXNzZXQ6IHsgX19pZF9fOiAwIH0sXHJcbiAgICAgICAgICAgIGZpbGVJZDogc2FmZVJvb3RGaWxlSWQsXHJcbiAgICAgICAgICAgIGluc3RhbmNlOiBudWxsLFxyXG4gICAgICAgICAgICB0YXJnZXRPdmVycmlkZXM6IG51bGwsXHJcbiAgICAgICAgfSxcclxuICAgIF0sIG51bGwsIDIpO1xyXG59XHJcbiJdfQ==