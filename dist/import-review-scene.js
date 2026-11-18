"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.reviewManagedComponentIds = reviewManagedComponentIds;
exports.captureReviewScene = captureReviewScene;
exports.registerSceneReview = registerSceneReview;
exports.prepareReviewRemoval = prepareReviewRemoval;
exports.finishReviewRemoval = finishReviewRemoval;
exports.refreshReviewAfter = refreshReviewAfter;
const import_review_model_1 = require("./import-review-model");
const uuid_1 = require("./roundtrip/uuid");
const prefab_instance_1 = require("./prefab-instance");
function walk(root, visit, depth = 0) {
    var _a;
    if (!root)
        return;
    visit(root, depth);
    for (const child of (_a = root.children) !== null && _a !== void 0 ? _a : [])
        walk(child, visit, depth + 1);
}
function components(node) { var _a, _b; return (_b = (_a = node.components) !== null && _a !== void 0 ? _a : node._components) !== null && _b !== void 0 ? _b : []; }
function nodeId(node, root) {
    var _a;
    return (0, prefab_instance_1.prefabScopedId)(node, root, ((_a = node === null || node === void 0 ? void 0 : node._prefab) === null || _a === void 0 ? void 0 : _a.fileId) || (node === null || node === void 0 ? void 0 : node.uuid) || '');
}
function componentId(component, index, root) {
    var _a, _b;
    return (0, prefab_instance_1.prefabScopedId)(component.node, root, ((_a = component.__prefab) === null || _a === void 0 ? void 0 : _a.fileId) || component.uuid || `${index}:${(_b = component.constructor) === null || _b === void 0 ? void 0 : _b.name}`);
}
function assetId(asset) { return (asset === null || asset === void 0 ? void 0 : asset._uuid) || (asset === null || asset === void 0 ? void 0 : asset.uuid) || null; }
function instanceOf(component, Class) {
    return typeof Class === 'function' && component instanceof Class;
}
function recordColor(properties, component, key) {
    // Getters may have side effects. Read each supported color exactly once.
    const color = component[key];
    if (color)
        properties[key] = ['r', 'g', 'b', 'a'].map((channel) => color[channel]).join(',');
}
function reviewManagedComponentIds(root, nodeMap, classes) {
    if ((0, prefab_instance_1.nativePrefabIdentity)(root))
        return [];
    const mapped = new Set(Object.values(nodeMap));
    const ids = [];
    walk(root, (node) => {
        if ((0, prefab_instance_1.isInsideNestedPrefab)(node, root))
            return;
        if (!mapped.has(node.uuid) && !/^__Figma(?:OverflowVisual|TiledMask|TiledSprite)$/.test(node.name))
            return;
        components(node).forEach((component, index) => {
            if (classes.some((Class) => Class && component instanceof Class))
                ids.push(componentId(component, index, root));
        });
    });
    return ids;
}
const number = (value, fallback = 0) => Number.isFinite(value) ? Math.round(value * 10000) / 10000 : fallback;
function captureReviewScene(root, cc, nodeMap = {}, managedIds = []) {
    var _a, _b, _c, _d, _e, _f, _g;
    const facade = (_a = globalThis.cce) === null || _a === void 0 ? void 0 : _a.SceneFacadeManager;
    const mapped = new Map();
    for (const [id, uuid] of Object.entries(nodeMap)) {
        if (id === '__root__')
            continue;
        mapped.set(uuid, [...((_b = mapped.get(uuid)) !== null && _b !== void 0 ? _b : []), id]);
    }
    const managed = new Set(managedIds);
    const nodes = [];
    const linkedRoot = Boolean((0, prefab_instance_1.nativePrefabIdentity)(root));
    walk(root, (node, depth) => {
        var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o;
        const nested = linkedRoot || (0, prefab_instance_1.isInsideNestedPrefab)(node, root);
        const ui = node.getComponent(cc.UITransform);
        const rotation = (_a = node.eulerAngles) !== null && _a !== void 0 ? _a : node.euler;
        const recorded = components(node).map((component, index) => {
            var _a, _b, _c, _d;
            const type = ((_b = (_a = cc.js) === null || _a === void 0 ? void 0 : _a.getClassName) === null || _b === void 0 ? void 0 : _b.call(_a, component)) || ((_c = component.constructor) === null || _c === void 0 ? void 0 : _c.name) || 'Component';
            const id = componentId(component, index, root);
            const properties = { enabled: component.enabled !== false };
            if (instanceOf(component, cc.Mask)) {
                // Creator >=3.6 separates Mask rules from its Sprite/Graphics.
                // Legacy Mask.color warns even on reads; do not probe legacy
                // renderer properties (including Mask.spriteFrame) at all.
                properties.type = number(component.type);
                properties.inverted = Boolean(component.inverted);
                properties.alphaThreshold = number(component.alphaThreshold);
                properties.segments = number(component.segments);
                const renderer = component.subComp;
                if (instanceOf(renderer, cc.Sprite))
                    properties.spriteFrame = assetId(renderer.spriteFrame);
                return { id, type, managed: !nested && managed.has(id), properties };
            }
            for (const key of ['string', 'fontSize', 'lineHeight', 'overflow', 'type', 'sizeMode', 'opacity',
                'horizontal', 'vertical', 'inverted', 'spacingX', 'spacingY', 'paddingLeft', 'paddingRight',
                'paddingTop', 'paddingBottom', 'resizeMode', 'transition', 'enableOutline', 'outlineWidth']) {
                const value = component[key];
                if (typeof value === 'number')
                    properties[key] = number(value);
                else if (typeof value === 'string' || typeof value === 'boolean')
                    properties[key] = value;
            }
            if (type === 'CommonCustomListView' && Number.isFinite(component.space)) {
                properties.space = number(component.space);
            }
            if (type === 'CommonCustomListViewEx' && Number.isFinite(component.spacing)) {
                properties.spacing = number(component.spacing);
            }
            if (type === 'CommonListAdapter' || type === 'CommonListAdapter2') {
                for (const key of ['viewManager', 'layoutManager']) {
                    const spacing = (_d = component[key]) === null || _d === void 0 ? void 0 : _d.spacing;
                    if (Number.isFinite(spacing))
                        properties[`${key}.spacing`] = number(spacing);
                }
            }
            for (const key of ['spriteFrame', 'font', 'normalSprite', 'pressedSprite', 'hoverSprite', 'disabledSprite']) {
                if (key in component)
                    properties[key] = assetId(component[key]);
            }
            if ([cc.Sprite, cc.Label, cc.RichText, cc.Graphics].some((Class) => instanceOf(component, Class))) {
                recordColor(properties, component, 'color');
            }
            if (instanceOf(component, cc.Graphics)) {
                recordColor(properties, component, 'fillColor');
                recordColor(properties, component, 'strokeColor');
            }
            return { id, type, managed: !nested && managed.has(id), properties };
        });
        const prefabLink = (0, prefab_instance_1.nativePrefabIdentity)(node);
        nodes.push({
            id: nodeId(node, root), uuid: node.uuid, parentId: node === root ? null : nodeId(node.parent, root),
            name: node.name, depth, order: node === root ? 0 : node.parent.children.indexOf(node),
            active: node.active !== false,
            geometry: [(_b = node.position) === null || _b === void 0 ? void 0 : _b.x, (_c = node.position) === null || _c === void 0 ? void 0 : _c.y, (_d = node.position) === null || _d === void 0 ? void 0 : _d.z, ui === null || ui === void 0 ? void 0 : ui.width, ui === null || ui === void 0 ? void 0 : ui.height, rotation === null || rotation === void 0 ? void 0 : rotation.x, rotation === null || rotation === void 0 ? void 0 : rotation.y, rotation === null || rotation === void 0 ? void 0 : rotation.z, (_f = (_e = node.scale) === null || _e === void 0 ? void 0 : _e.x) !== null && _f !== void 0 ? _f : 1, (_h = (_g = node.scale) === null || _g === void 0 ? void 0 : _g.y) !== null && _h !== void 0 ? _h : 1, (_k = (_j = ui === null || ui === void 0 ? void 0 : ui.anchorPoint) === null || _j === void 0 ? void 0 : _j.x) !== null && _k !== void 0 ? _k : 0.5, (_m = (_l = ui === null || ui === void 0 ? void 0 : ui.anchorPoint) === null || _l === void 0 ? void 0 : _l.y) !== null && _m !== void 0 ? _m : 0.5].map((value) => number(value)),
            components: recorded, figmaIds: (_o = mapped.get(node.uuid)) !== null && _o !== void 0 ? _o : [],
            ...(prefabLink ? { prefab: prefabLink } : {}),
        });
    });
    return { rootUuid: (_c = root === null || root === void 0 ? void 0 : root.uuid) !== null && _c !== void 0 ? _c : '', targetUuid: String((_e = (_d = facade === null || facade === void 0 ? void 0 : facade.queryCurrentSceneUuid) === null || _d === void 0 ? void 0 : _d.call(facade)) !== null && _e !== void 0 ? _e : ''),
        mode: String((_g = (_f = facade === null || facade === void 0 ? void 0 : facade.queryMode) === null || _f === void 0 ? void 0 : _f.call(facade)) !== null && _g !== void 0 ? _g : 'scene'), nodes };
}
const sessions = new Map();
function registerSceneReview(id, root, cc, nodeMap, managedIds, expectedTarget) {
    const after = captureReviewScene(root, cc, nodeMap, managedIds);
    // Prefab import already verified this identity before writing. Facade queries
    // can still expose the previous target while Creator finishes opening it.
    if (expectedTarget)
        Object.assign(after, expectedTarget);
    sessions.clear();
    sessions.set(id, { root, scene: cc.director.getScene(), cc, nodeMap, managedIds, after });
    return after;
}
function sessionFor(id) {
    const session = sessions.get(id);
    if (!session || session.cc.director.getScene() !== session.scene)
        throw new Error('检查结果已过期，请重新导入。');
    if (session.cc.isValid && !session.cc.isValid(session.root, true))
        throw new Error('原导入节点已失效，请重新导入。');
    const current = captureReviewScene(session.root, session.cc, session.nodeMap, session.managedIds);
    if ((0, import_review_model_1.reviewFingerprint)(current) !== (0, import_review_model_1.reviewFingerprint)(session.after)) {
        throw new Error('节点或编辑目标在导入后发生变化，请重新导入生成新的对比结果。');
    }
    return session;
}
/** Discover custom component/array references as well as ordinary Sprite slots. */
function containsAsset(value, ids, cc, seen = new Set()) {
    if (!value || typeof value !== 'object' || seen.has(value))
        return false;
    const uuid = assetId(value);
    if (uuid && ids.has((0, uuid_1.normalizeCocosUuid)(uuid)))
        return true;
    if (value instanceof cc.Node || (cc.Component && value instanceof cc.Component)
        || (cc.Asset && value instanceof cc.Asset))
        return false;
    seen.add(value);
    return Object.values(value).some((child) => containsAsset(child, ids, cc, seen));
}
function clearFrame(component, value, cc) {
    const ui = component.node.getComponent(cc.UITransform);
    const width = ui === null || ui === void 0 ? void 0 : ui.width;
    const height = ui === null || ui === void 0 ? void 0 : ui.height;
    component.spriteFrame = value;
    if (ui)
        ui.setContentSize(width, height);
}
function prepareReviewRemoval(payload) {
    const session = sessionFor(payload.id);
    if (session.detached)
        throw new Error('资源清理正在执行。');
    const ids = new Set(payload.uuids.map(uuid_1.normalizeCocosUuid));
    const snapshotNodes = new Map(session.after.nodes.map((node) => [node.uuid, node]));
    const allowed = new Set();
    const slots = [];
    walk(session.root, (node) => {
        components(node).forEach((component, index) => {
            var _a;
            const snapshot = snapshotNodes.get(node.uuid);
            const recorded = snapshot === null || snapshot === void 0 ? void 0 : snapshot.components.find((item) => item.id === componentId(component, index, session.root));
            if (component instanceof session.cc.Sprite && (recorded === null || recorded === void 0 ? void 0 : recorded.managed)
                && ids.has((0, uuid_1.normalizeCocosUuid)((_a = assetId(component.spriteFrame)) !== null && _a !== void 0 ? _a : ''))) {
                allowed.add(component);
                slots.push({ component, asset: component.spriteFrame });
            }
        });
    });
    // Include inactive nodes and nodes outside the imported root.
    const inspected = new Set();
    const inspectNode = (node) => {
        var _a, _b, _c, _d;
        if (inspected.has(node))
            return;
        inspected.add(node);
        for (const component of components(node)) {
            const declared = (_a = component.constructor) === null || _a === void 0 ? void 0 : _a.__props__;
            const attributes = (_d = (_c = (_b = session.cc.js) === null || _b === void 0 ? void 0 : _b.getClassAttrs) === null || _c === void 0 ? void 0 : _c.call(_b, component.constructor)) !== null && _d !== void 0 ? _d : {};
            const keys = Array.isArray(declared) ? declared : Object.keys(component);
            for (const key of keys) {
                if (attributes[`${key}$_$serializable`] === false)
                    continue;
                if (['node', '_node', '__prefab'].includes(key))
                    continue;
                if (allowed.has(component) && ['_spriteFrame', 'spriteFrame'].includes(key))
                    continue;
                if (containsAsset(component[key], ids, session.cc)) {
                    throw new Error(`资源还被节点“${node.name}”的其他组件或属性引用，已停止删除。`);
                }
            }
        }
    };
    walk(session.scene, inspectNode);
    walk(session.root, inspectNode);
    if (payload.detach) {
        session.detached = [];
        try {
            for (const slot of slots) {
                session.detached.push(slot);
                clearFrame(slot.component, null, session.cc);
            }
        }
        catch (error) {
            for (const slot of session.detached)
                clearFrame(slot.component, slot.asset, session.cc);
            session.detached = undefined;
            throw error;
        }
    }
    return captureReviewScene(session.root, session.cc, session.nodeMap, session.managedIds);
}
function finishReviewRemoval(payload) {
    var _a;
    const session = sessions.get(payload.id);
    if (!session || session.cc.director.getScene() !== session.scene)
        throw new Error('编辑目标已切换，无法完成资源清理。');
    if (payload.restore)
        for (const slot of (_a = session.detached) !== null && _a !== void 0 ? _a : [])
            clearFrame(slot.component, slot.asset, session.cc);
    session.detached = undefined;
    session.after = captureReviewScene(session.root, session.cc, session.nodeMap, session.managedIds);
    return session.after;
}
/** Called only by the main import flow after Creator's save/serialization has completed. */
function refreshReviewAfter(payload) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j;
    const session = sessions.get(payload.id);
    if (!session)
        throw new Error('导入检查会话已失效。');
    const facade = (_a = globalThis.cce) === null || _a === void 0 ? void 0 : _a.SceneFacadeManager;
    const targetUuid = String((_c = (_b = facade === null || facade === void 0 ? void 0 : facade.queryCurrentSceneUuid) === null || _b === void 0 ? void 0 : _b.call(facade)) !== null && _c !== void 0 ? _c : '');
    const mode = String((_e = (_d = facade === null || facade === void 0 ? void 0 : facade.queryMode) === null || _d === void 0 ? void 0 : _d.call(facade)) !== null && _e !== void 0 ? _e : 'scene');
    if ((0, uuid_1.normalizeCocosUuid)(targetUuid) !== (0, uuid_1.normalizeCocosUuid)(session.after.targetUuid) || mode !== session.after.mode) {
        throw new Error(`导入编辑目标尚未稳定或已切换（预期 ${session.after.mode}:${session.after.targetUuid || '未保存'}，当前 ${mode}:${targetUuid || '未保存'}）。`);
    }
    const scene = session.cc.director.getScene();
    let root = session.root;
    let nodeMap = session.nodeMap;
    if (scene !== session.scene || (session.cc.isValid && !session.cc.isValid(root, true))) {
        const candidate = (_g = (_f = globalThis.cce) === null || _f === void 0 ? void 0 : _f.Scene) === null || _g === void 0 ? void 0 : _g.rootNode;
        const fileId = (_h = root === null || root === void 0 ? void 0 : root._prefab) === null || _h === void 0 ? void 0 : _h.fileId;
        if (mode !== 'prefab' || !targetUuid || !fileId || ((_j = candidate === null || candidate === void 0 ? void 0 : candidate._prefab) === null || _j === void 0 ? void 0 : _j.fileId) !== fileId) {
            throw new Error('保存后无法核实原导入根节点。');
        }
        const nodes = new Map();
        walk(candidate, (node) => {
            const id = nodeId(node, candidate);
            if (nodes.has(id))
                throw new Error('保存后节点标识重复，无法安全恢复检查。');
            nodes.set(id, node);
        });
        nodeMap = {};
        for (const previous of session.after.nodes) {
            const current = nodes.get(previous.id);
            if (!current)
                throw new Error('保存后节点结构已改变。');
            for (const id of previous.figmaIds)
                nodeMap[id] = current.uuid;
        }
        root = candidate;
    }
    const after = captureReviewScene(root, session.cc, nodeMap, session.managedIds);
    const comparison = (0, import_review_model_1.compareSavedReviewScene)(session.after, after);
    if (comparison.issues.length) {
        throw new Error(`保存后节点或组件内容已变化，当前结果不能用于资源清理。具体差异：${comparison.issues.join('；')}`);
    }
    // Geometry changes do not change ownership or resource consumers. Adopt actual saved values;
    // do not write them back to the scene. Subsequent cleanup still uses the strict fingerprint.
    if (comparison.adjustments.count)
        after.saveAdjustments = comparison.adjustments;
    session.scene = scene;
    session.root = root;
    session.nodeMap = nodeMap;
    session.after = after;
    return after;
}
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiaW1wb3J0LXJldmlldy1zY2VuZS5qcyIsInNvdXJjZVJvb3QiOiIiLCJzb3VyY2VzIjpbIi4uL3NvdXJjZS9pbXBvcnQtcmV2aWV3LXNjZW5lLnRzIl0sIm5hbWVzIjpbXSwibWFwcGluZ3MiOiI7O0FBMkJBLDhEQVlDO0FBR0QsZ0RBZ0ZDO0FBYUQsa0RBU0M7QUFnQ0Qsb0RBcURDO0FBRUQsa0RBT0M7QUFHRCxnREE2Q0M7QUE5UkQsK0RBQTRJO0FBQzVJLDJDQUFzRDtBQUN0RCx1REFBK0Y7QUFFL0YsU0FBUyxJQUFJLENBQUMsSUFBUyxFQUFFLEtBQXlDLEVBQUUsS0FBSyxHQUFHLENBQUM7O0lBQ3pFLElBQUksQ0FBQyxJQUFJO1FBQUUsT0FBTztJQUNsQixLQUFLLENBQUMsSUFBSSxFQUFFLEtBQUssQ0FBQyxDQUFDO0lBQ25CLEtBQUssTUFBTSxLQUFLLElBQUksTUFBQSxJQUFJLENBQUMsUUFBUSxtQ0FBSSxFQUFFO1FBQUUsSUFBSSxDQUFDLEtBQUssRUFBRSxLQUFLLEVBQUUsS0FBSyxHQUFHLENBQUMsQ0FBQyxDQUFDO0FBQzNFLENBQUM7QUFFRCxTQUFTLFVBQVUsQ0FBQyxJQUFTLGdCQUFXLE9BQU8sTUFBQSxNQUFBLElBQUksQ0FBQyxVQUFVLG1DQUFJLElBQUksQ0FBQyxXQUFXLG1DQUFJLEVBQUUsQ0FBQyxDQUFDLENBQUM7QUFDM0YsU0FBUyxNQUFNLENBQUMsSUFBUyxFQUFFLElBQVM7O0lBQ2hDLE9BQU8sSUFBQSxnQ0FBYyxFQUFDLElBQUksRUFBRSxJQUFJLEVBQUUsQ0FBQSxNQUFBLElBQUksYUFBSixJQUFJLHVCQUFKLElBQUksQ0FBRSxPQUFPLDBDQUFFLE1BQU0sTUFBSSxJQUFJLGFBQUosSUFBSSx1QkFBSixJQUFJLENBQUUsSUFBSSxDQUFBLElBQUksRUFBRSxDQUFDLENBQUM7QUFDakYsQ0FBQztBQUNELFNBQVMsV0FBVyxDQUFDLFNBQWMsRUFBRSxLQUFhLEVBQUUsSUFBUzs7SUFDekQsT0FBTyxJQUFBLGdDQUFjLEVBQUMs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QUFDO0lBQ3RCLE9BQU8sS0FBSyxDQUFDO0FBQ2pCLENBQUMiLCJzb3VyY2VzQ29udGVudCI6WyJpbXBvcnQgeyBjb21wYXJlU2F2ZWRSZXZpZXdTY2VuZSwgcmV2aWV3RmluZ2VycHJpbnQsIHR5cGUgUmV2aWV3Q29tcG9uZW50LCB0eXBlIFJldmlld05vZGUsIHR5cGUgUmV2aWV3U2NlbmUgfSBmcm9tICcuL2ltcG9ydC1yZXZpZXctbW9kZWwnO1xyXG5pbXBvcnQgeyBub3JtYWxpemVDb2Nvc1V1aWQgfSBmcm9tICcuL3JvdW5kdHJpcC91dWlkJztcclxuaW1wb3J0IHsgaXNJbnNpZGVOZXN0ZWRQcmVmYWIsIG5hdGl2ZVByZWZhYklkZW50aXR5LCBwcmVmYWJTY29wZWRJZCB9IGZyb20gJy4vcHJlZmFiLWluc3RhbmNlJztcclxuXHJcbmZ1bmN0aW9uIHdhbGsocm9vdDogYW55LCB2aXNpdDogKG5vZGU6IGFueSwgZGVwdGg6IG51bWJlcikgPT4gdm9pZCwgZGVwdGggPSAwKTogdm9pZCB7XHJcbiAgICBpZiAoIXJvb3QpIHJldHVybjtcclxuICAgIHZpc2l0KHJvb3QsIGRlcHRoKTtcclxuICAgIGZvciAoY29uc3QgY2hpbGQgb2Ygcm9vdC5jaGlsZHJlbiA/PyBbXSkgd2FsayhjaGlsZCwgdmlzaXQsIGRlcHRoICsgMSk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGNvbXBvbmVudHMobm9kZTogYW55KTogYW55W10geyByZXR1cm4gbm9kZS5jb21wb25lbnRzID8/IG5vZGUuX2NvbXBvbmVudHMgPz8gW107IH1cclxuZnVuY3Rpb24gbm9kZUlkKG5vZGU6IGFueSwgcm9vdDogYW55KTogc3RyaW5nIHtcclxuICAgIHJldHVybiBwcmVmYWJTY29wZWRJZChub2RlLCByb290LCBub2RlPy5fcHJlZmFiPy5maWxlSWQgfHwgbm9kZT8udXVpZCB8fCAnJyk7XHJcbn1cclxuZnVuY3Rpb24gY29tcG9uZW50SWQoY29tcG9uZW50OiBhbnksIGluZGV4OiBudW1iZXIsIHJvb3Q6IGFueSk6IHN0cmluZyB7XHJcbiAgICByZXR1cm4gcHJlZmFiU2NvcGVkSWQoY29tcG9uZW50Lm5vZGUsIHJvb3QsXHJcbiAgICAgICAgY29tcG9uZW50Ll9fcHJlZmFiPy5maWxlSWQgfHwgY29tcG9uZW50LnV1aWQgfHwgYCR7aW5kZXh9OiR7Y29tcG9uZW50LmNvbnN0cnVjdG9yPy5uYW1lfWApO1xyXG59XHJcbmZ1bmN0aW9uIGFzc2V0SWQoYXNzZXQ6IGFueSk6IHN0cmluZyB8IG51bGwgeyByZXR1cm4gYXNzZXQ/Ll91dWlkIHx8IGFzc2V0Py51dWlkIHx8IG51bGw7IH1cclxuZnVuY3Rpb24gaW5zdGFuY2VPZihjb21wb25lbnQ6IGFueSwgQ2xhc3M6IGFueSk6IGJvb2xlYW4ge1xyXG4gICAgcmV0dXJuIHR5cGVvZiBDbGFzcyA9PT0gJ2Z1bmN0aW9uJyAmJiBjb21wb25lbnQgaW5zdGFuY2VvZiBDbGFzcztcclxufVxyXG5mdW5jdGlvbiByZWNvcmRDb2xvcihwcm9wZXJ0aWVzOiBSZXZpZXdDb21wb25lbnRbJ3Byb3BlcnRpZXMnXSwgY29tcG9uZW50OiBhbnksIGtleTogc3RyaW5nKTogdm9pZCB7XHJcbiAgICAvLyBHZXR0ZXJzIG1heSBoYXZlIHNpZGUgZWZmZWN0cy4gUmVhZCBlYWNoIHN1cHBvcnRlZCBjb2xvciBleGFjdGx5IG9uY2UuXHJcbiAgICBjb25zdCBjb2xvciA9IGNvbXBvbmVudFtrZXldO1xyXG4gICAgaWYgKGNvbG9yKSBwcm9wZXJ0aWVzW2tleV0gPSBbJ3InLCAnZycsICdiJywgJ2EnXS5tYXAoKGNoYW5uZWwpID0+IGNvbG9yW2NoYW5uZWxdKS5qb2luKCcsJyk7XHJcbn1cclxuZXhwb3J0IGZ1bmN0aW9uIHJldmlld01hbmFnZWRDb21wb25lbnRJZHMocm9vdDogYW55LCBub2RlTWFwOiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmc+LCBjbGFzc2VzOiBhbnlbXSk6IHN0cmluZ1tdIHtcclxuICAgIGlmIChuYXRpdmVQcmVmYWJJZGVudGl0eShyb290KSkgcmV0dXJuIFtdO1xyXG4gICAgY29uc3QgbWFwcGVkID0gbmV3IFNldChPYmplY3QudmFsdWVzKG5vZGVNYXApKTtcclxuICAgIGNvbnN0IGlkczogc3RyaW5nW10gPSBbXTtcclxuICAgIHdhbGsocm9vdCwgKG5vZGUpID0+IHtcclxuICAgICAgICBpZiAoaXNJbnNpZGVOZXN0ZWRQcmVmYWIobm9kZSwgcm9vdCkpIHJldHVybjtcclxuICAgICAgICBpZiAoIW1hcHBlZC5oYXMobm9kZS51dWlkKSAmJiAhL15fX0ZpZ21hKD86T3ZlcmZsb3dWaXN1YWx8VGlsZWRNYXNrfFRpbGVkU3ByaXRlKSQvLnRlc3Qobm9kZS5uYW1lKSkgcmV0dXJuO1xyXG4gICAgICAgIGNvbXBvbmVudHMobm9kZSkuZm9yRWFjaCgoY29tcG9uZW50LCBpbmRleCkgPT4ge1xyXG4gICAgICAgICAgICBpZiAoY2xhc3Nlcy5zb21lKChDbGFzcykgPT4gQ2xhc3MgJiYgY29tcG9uZW50IGluc3RhbmNlb2YgQ2xhc3MpKSBpZHMucHVzaChjb21wb25lbnRJZChjb21wb25lbnQsIGluZGV4LCByb290KSk7XHJcbiAgICAgICAgfSk7XHJcbiAgICB9KTtcclxuICAgIHJldHVybiBpZHM7XHJcbn1cclxuY29uc3QgbnVtYmVyID0gKHZhbHVlOiBhbnksIGZhbGxiYWNrID0gMCkgPT4gTnVtYmVyLmlzRmluaXRlKHZhbHVlKSA/IE1hdGgucm91bmQodmFsdWUgKiAxMDAwMCkgLyAxMDAwMCA6IGZhbGxiYWNrO1xyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIGNhcHR1cmVSZXZpZXdTY2VuZShcclxuICAgIHJvb3Q6IGFueSxcclxuICAgIGNjOiBhbnksXHJcbiAgICBub2RlTWFwOiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmc+ID0ge30sXHJcbiAgICBtYW5hZ2VkSWRzOiBzdHJpbmdbXSA9IFtdLFxyXG4pOiBSZXZpZXdTY2VuZSB7XHJcbiAgICBjb25zdCBmYWNhZGUgPSAoZ2xvYmFsVGhpcyBhcyBhbnkpLmNjZT8uU2NlbmVGYWNhZGVNYW5hZ2VyO1xyXG4gICAgY29uc3QgbWFwcGVkID0gbmV3IE1hcDxzdHJpbmcsIHN0cmluZ1tdPigpO1xyXG4gICAgZm9yIChjb25zdCBbaWQsIHV1aWRdIG9mIE9iamVjdC5lbnRyaWVzKG5vZGVNYXApKSB7XHJcbiAgICAgICAgaWYgKGlkID09PSAnX19yb290X18nKSBjb250aW51ZTtcclxuICAgICAgICBtYXBwZWQuc2V0KHV1aWQsIFsuLi4obWFwcGVkLmdldCh1dWlkKSA/PyBbXSksIGlkXSk7XHJcbiAgICB9XHJcbiAgICBjb25zdCBtYW5hZ2VkID0gbmV3IFNldChtYW5hZ2VkSWRzKTtcclxuICAgIGNvbnN0IG5vZGVzOiBSZXZpZXdOb2RlW10gPSBbXTtcclxuICAgIGNvbnN0IGxpbmtlZFJvb3QgPSBCb29sZWFuKG5hdGl2ZVByZWZhYklkZW50aXR5KHJvb3QpKTtcclxuICAgIHdhbGsocm9vdCwgKG5vZGUsIGRlcHRoKSA9PiB7XHJcbiAgICAgICAgY29uc3QgbmVzdGVkID0gbGlua2VkUm9vdCB8fCBpc0luc2lkZU5lc3RlZFByZWZhYihub2RlLCByb290KTtcclxuICAgICAgICBjb25zdCB1aSA9IG5vZGUuZ2V0Q29tcG9uZW50KGNjLlVJVHJhbnNmb3JtKTtcclxuICAgICAgICBjb25zdCByb3RhdGlvbiA9IG5vZGUuZXVsZXJBbmdsZXMgPz8gbm9kZS5ldWxlcjtcclxuICAgICAgICBjb25zdCByZWNvcmRlZDogUmV2aWV3Q29tcG9uZW50W10gPSBjb21wb25lbnRzKG5vZGUpLm1hcCgoY29tcG9uZW50LCBpbmRleCkgPT4ge1xyXG4gICAgICAgICAgICBjb25zdCB0eXBlID0gY2MuanM/LmdldENsYXNzTmFtZT8uKGNvbXBvbmVudCkgfHwgY29tcG9uZW50LmNvbnN0cnVjdG9yPy5uYW1lIHx8ICdDb21wb25lbnQnO1xyXG4gICAgICAgICAgICBjb25zdCBpZCA9IGNvbXBvbmVudElkKGNvbXBvbmVudCwgaW5kZXgsIHJvb3QpO1xyXG4gICAgICAgICAgICBjb25zdCBwcm9wZXJ0aWVzOiBSZXZpZXdDb21wb25lbnRbJ3Byb3BlcnRpZXMnXSA9IHsgZW5hYmxlZDogY29tcG9uZW50LmVuYWJsZWQgIT09IGZhbHNlIH07XHJcbiAgICAgICAgICAgIGlmIChpbnN0YW5jZU9mKGNvbXBvbmVudCwgY2MuTWFzaykpIHtcclxuICAgICAgICAgICAgICAgIC8vIENyZWF0b3IgPj0zLjYgc2VwYXJhdGVzIE1hc2sgcnVsZXMgZnJvbSBpdHMgU3ByaXRlL0dyYXBoaWNzLlxyXG4gICAgICAgICAgICAgICAgLy8gTGVnYWN5IE1hc2suY29sb3Igd2FybnMgZXZlbiBvbiByZWFkczsgZG8gbm90IHByb2JlIGxlZ2FjeVxyXG4gICAgICAgICAgICAgICAgLy8gcmVuZGVyZXIgcHJvcGVydGllcyAoaW5jbHVkaW5nIE1hc2suc3ByaXRlRnJhbWUpIGF0IGFsbC5cclxuICAgICAgICAgICAgICAgIHByb3BlcnRpZXMudHlwZSA9IG51bWJlcihjb21wb25lbnQudHlwZSk7XHJcbiAgICAgICAgICAgICAgICBwcm9wZXJ0aWVzLmludmVydGVkID0gQm9vbGVhbihjb21wb25lbnQuaW52ZXJ0ZWQpO1xyXG4gICAgICAgICAgICAgICAgcHJvcGVydGllcy5hbHBoYVRocmVzaG9sZCA9IG51bWJlcihjb21wb25lbnQuYWxwaGFUaHJlc2hvbGQpO1xyXG4gICAgICAgICAgICAgICAgcHJvcGVydGllcy5zZWdtZW50cyA9IG51bWJlcihjb21wb25lbnQuc2VnbWVudHMpO1xyXG4gICAgICAgICAgICAgICAgY29uc3QgcmVuZGVyZXIgPSBjb21wb25lbnQuc3ViQ29tcDtcclxuICAgICAgICAgICAgICAgIGlmIChpbnN0YW5jZU9mKHJlbmRlcmVyLCBjYy5TcHJpdGUpKSBwcm9wZXJ0aWVzLnNwcml0ZUZyYW1lID0gYXNzZXRJZChyZW5kZXJlci5zcHJpdGVGcmFtZSk7XHJcbiAgICAgICAgICAgICAgICByZXR1cm4geyBpZCwgdHlwZSwgbWFuYWdlZDogIW5lc3RlZCAmJiBtYW5hZ2VkLmhhcyhpZCksIHByb3BlcnRpZXMgfTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBmb3IgKGNvbnN0IGtleSBvZiBbJ3N0cmluZycsICdmb250U2l6ZScsICdsaW5lSGVpZ2h0JywgJ292ZXJmbG93JywgJ3R5cGUnLCAnc2l6ZU1vZGUnLCAnb3BhY2l0eScsXHJcbiAgICAgICAgICAgICAgICAnaG9yaXpvbnRhbCcsICd2ZXJ0aWNhbCcsICdpbnZlcnRlZCcsICdzcGFjaW5nWCcsICdzcGFjaW5nWScsICdwYWRkaW5nTGVmdCcsICdwYWRkaW5nUmlnaHQnLFxyXG4gICAgICAgICAgICAgICAgJ3BhZGRpbmdUb3AnLCAncGFkZGluZ0JvdHRvbScsICdyZXNpemVNb2RlJywgJ3RyYW5zaXRpb24nLCAnZW5hYmxlT3V0bGluZScsICdvdXRsaW5lV2lkdGgnXSkge1xyXG4gICAgICAgICAgICAgICAgY29uc3QgdmFsdWUgPSBjb21wb25lbnRba2V5XTtcclxuICAgICAgICAgICAgICAgIGlmICh0eXBlb2YgdmFsdWUgPT09ICdudW1iZXInKSBwcm9wZXJ0aWVzW2tleV0gPSBudW1iZXIodmFsdWUpO1xyXG4gICAgICAgICAgICAgICAgZWxzZSBpZiAodHlwZW9mIHZhbHVlID09PSAnc3RyaW5nJyB8fCB0eXBlb2YgdmFsdWUgPT09ICdib29sZWFuJykgcHJvcGVydGllc1trZXldID0gdmFsdWU7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKHR5cGUgPT09ICdDb21tb25DdXN0b21MaXN0VmlldycgJiYgTnVtYmVyLmlzRmluaXRlKGNvbXBvbmVudC5zcGFjZSkpIHtcclxuICAgICAgICAgICAgICAgIHByb3BlcnRpZXMuc3BhY2UgPSBudW1iZXIoY29tcG9uZW50LnNwYWNlKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBpZiAodHlwZSA9PT0gJ0NvbW1vbkN1c3RvbUxpc3RWaWV3RXgnICYmIE51bWJlci5pc0Zpbml0ZShjb21wb25lbnQuc3BhY2luZykpIHtcclxuICAgICAgICAgICAgICAgIHByb3BlcnRpZXMuc3BhY2luZyA9IG51bWJlcihjb21wb25lbnQuc3BhY2luZyk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKHR5cGUgPT09ICdDb21tb25MaXN0QWRhcHRlcicgfHwgdHlwZSA9PT0gJ0NvbW1vbkxpc3RBZGFwdGVyMicpIHtcclxuICAgICAgICAgICAgICAgIGZvciAoY29uc3Qga2V5IG9mIFsndmlld01hbmFnZXInLCAnbGF5b3V0TWFuYWdlciddKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgY29uc3Qgc3BhY2luZyA9IGNvbXBvbmVudFtrZXldPy5zcGFjaW5nO1xyXG4gICAgICAgICAgICAgICAgICAgIGlmIChOdW1iZXIuaXNGaW5pdGUoc3BhY2luZykpIHByb3BlcnRpZXNbYCR7a2V5fS5zcGFjaW5nYF0gPSBudW1iZXIoc3BhY2luZyk7XHJcbiAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgZm9yIChjb25zdCBrZXkgb2YgWydzcHJpdGVGcmFtZScsICdmb250JywgJ25vcm1hbFNwcml0ZScsICdwcmVzc2VkU3ByaXRlJywgJ2hvdmVyU3ByaXRlJywgJ2Rpc2FibGVkU3ByaXRlJ10pIHtcclxuICAgICAgICAgICAgICAgIGlmIChrZXkgaW4gY29tcG9uZW50KSBwcm9wZXJ0aWVzW2tleV0gPSBhc3NldElkKGNvbXBvbmVudFtrZXldKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBpZiAoW2NjLlNwcml0ZSwgY2MuTGFiZWwsIGNjLlJpY2hUZXh0LCBjYy5HcmFwaGljc10uc29tZSgoQ2xhc3MpID0+IGluc3RhbmNlT2YoY29tcG9uZW50LCBDbGFzcykpKSB7XHJcbiAgICAgICAgICAgICAgICByZWNvcmRDb2xvcihwcm9wZXJ0aWVzLCBjb21wb25lbnQsICdjb2xvcicpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGlmIChpbnN0YW5jZU9mKGNvbXBvbmVudCwgY2MuR3JhcGhpY3MpKSB7XHJcbiAgICAgICAgICAgICAgICByZWNvcmRDb2xvcihwcm9wZXJ0aWVzLCBjb21wb25lbnQsICdmaWxsQ29sb3InKTtcclxuICAgICAgICAgICAgICAgIHJlY29yZENvbG9yKHByb3BlcnRpZXMsIGNvbXBvbmVudCwgJ3N0cm9rZUNvbG9yJyk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgcmV0dXJuIHsgaWQsIHR5cGUsIG1hbmFnZWQ6ICFuZXN0ZWQgJiYgbWFuYWdlZC5oYXMoaWQpLCBwcm9wZXJ0aWVzIH07XHJcbiAgICAgICAgfSk7XHJcbiAgICAgICAgY29uc3QgcHJlZmFiTGluayA9IG5hdGl2ZVByZWZhYklkZW50aXR5KG5vZGUpO1xyXG4gICAgICAgIG5vZGVzLnB1c2goe1xyXG4gICAgICAgICAgICBpZDogbm9kZUlkKG5vZGUsIHJvb3QpLCB1dWlkOiBub2RlLnV1aWQsIHBhcmVudElkOiBub2RlID09PSByb290ID8gbnVsbCA6IG5vZGVJZChub2RlLnBhcmVudCwgcm9vdCksXHJcbiAgICAgICAgICAgIG5hbWU6IG5vZGUubmFtZSwgZGVwdGgsIG9yZGVyOiBub2RlID09PSByb290ID8gMCA6IG5vZGUucGFyZW50LmNoaWxkcmVuLmluZGV4T2Yobm9kZSksXHJcbiAgICAgICAgICAgIGFjdGl2ZTogbm9kZS5hY3RpdmUgIT09IGZhbHNlLFxyXG4gICAgICAgICAgICBnZW9tZXRyeTogW25vZGUucG9zaXRpb24/LngsIG5vZGUucG9zaXRpb24/LnksIG5vZGUucG9zaXRpb24/LnosIHVpPy53aWR0aCwgdWk/LmhlaWdodCxcclxuICAgICAgICAgICAgICAgIHJvdGF0aW9uPy54LCByb3RhdGlvbj8ueSwgcm90YXRpb24/LnosIG5vZGUuc2NhbGU/LnggPz8gMSwgbm9kZS5zY2FsZT8ueSA/PyAxLFxyXG4gICAgICAgICAgICAgICAgdWk/LmFuY2hvclBvaW50Py54ID8/IDAuNSwgdWk/LmFuY2hvclBvaW50Py55ID8/IDAuNV0ubWFwKCh2YWx1ZSkgPT4gbnVtYmVyKHZhbHVlKSksXHJcbiAgICAgICAgICAgIGNvbXBvbmVudHM6IHJlY29yZGVkLCBmaWdtYUlkczogbWFwcGVkLmdldChub2RlLnV1aWQpID8/IFtdLFxyXG4gICAgICAgICAgICAuLi4ocHJlZmFiTGluayA/IHsgcHJlZmFiOiBwcmVmYWJMaW5rIH0gOiB7fSksXHJcbiAgICAgICAgfSk7XHJcbiAgICB9KTtcclxuICAgIHJldHVybiB7IHJvb3RVdWlkOiByb290Py51dWlkID8/ICcnLCB0YXJnZXRVdWlkOiBTdHJpbmcoZmFjYWRlPy5xdWVyeUN1cnJlbnRTY2VuZVV1aWQ/LigpID8/ICcnKSxcclxuICAgICAgICBtb2RlOiBTdHJpbmcoZmFjYWRlPy5xdWVyeU1vZGU/LigpID8/ICdzY2VuZScpLCBub2RlcyB9O1xyXG59XHJcblxyXG5pbnRlcmZhY2UgU2NlbmVSZXZpZXdTZXNzaW9uIHtcclxuICAgIHJvb3Q6IGFueTtcclxuICAgIHNjZW5lOiBhbnk7XHJcbiAgICBjYzogYW55O1xyXG4gICAgbm9kZU1hcDogUmVjb3JkPHN0cmluZywgc3RyaW5nPjtcclxuICAgIG1hbmFnZWRJZHM6IHN0cmluZ1tdO1xyXG4gICAgYWZ0ZXI6IFJldmlld1NjZW5lO1xyXG4gICAgZGV0YWNoZWQ/OiBBcnJheTx7IGNvbXBvbmVudDogYW55OyBhc3NldDogYW55IH0+O1xyXG59XHJcbmNvbnN0IHNlc3Npb25zID0gbmV3IE1hcDxzdHJpbmcsIFNjZW5lUmV2aWV3U2Vzc2lvbj4oKTtcclxuXHJcbmV4cG9ydCBmdW5jdGlvbiByZWdpc3RlclNjZW5lUmV2aWV3KGlkOiBzdHJpbmcsIHJvb3Q6IGFueSwgY2M6IGFueSwgbm9kZU1hcDogUmVjb3JkPHN0cmluZywgc3RyaW5nPiwgbWFuYWdlZElkczogc3RyaW5nW10sXHJcbiAgICBleHBlY3RlZFRhcmdldD86IHsgdGFyZ2V0VXVpZDogc3RyaW5nOyBtb2RlOiBzdHJpbmcgfSk6IFJldmlld1NjZW5lIHtcclxuICAgIGNvbnN0IGFmdGVyID0gY2FwdHVyZVJldmlld1NjZW5lKHJvb3QsIGNjLCBub2RlTWFwLCBtYW5hZ2VkSWRzKTtcclxuICAgIC8vIFByZWZhYiBpbXBvcnQgYWxyZWFkeSB2ZXJpZmllZCB0aGlzIGlkZW50aXR5IGJlZm9yZSB3cml0aW5nLiBGYWNhZGUgcXVlcmllc1xyXG4gICAgLy8gY2FuIHN0aWxsIGV4cG9zZSB0aGUgcHJldmlvdXMgdGFyZ2V0IHdoaWxlIENyZWF0b3IgZmluaXNoZXMgb3BlbmluZyBpdC5cclxuICAgIGlmIChleHBlY3RlZFRhcmdldCkgT2JqZWN0LmFzc2lnbihhZnRlciwgZXhwZWN0ZWRUYXJnZXQpO1xyXG4gICAgc2Vzc2lvbnMuY2xlYXIoKTtcclxuICAgIHNlc3Npb25zLnNldChpZCwgeyByb290LCBzY2VuZTogY2MuZGlyZWN0b3IuZ2V0U2NlbmUoKSwgY2MsIG5vZGVNYXAsIG1hbmFnZWRJZHMsIGFmdGVyIH0pO1xyXG4gICAgcmV0dXJuIGFmdGVyO1xyXG59XHJcblxyXG5mdW5jdGlvbiBzZXNzaW9uRm9yKGlkOiBzdHJpbmcpOiBTY2VuZVJldmlld1Nlc3Npb24ge1xyXG4gICAgY29uc3Qgc2Vzc2lvbiA9IHNlc3Npb25zLmdldChpZCk7XHJcbiAgICBpZiAoIXNlc3Npb24gfHwgc2Vzc2lvbi5jYy5kaXJlY3Rvci5nZXRTY2VuZSgpICE9PSBzZXNzaW9uLnNjZW5lKSB0aHJvdyBuZXcgRXJyb3IoJ+ajgOafpee7k+aenOW3sui/h+acn++8jOivt+mHjeaWsOWvvOWFpeOAgicpO1xyXG4gICAgaWYgKHNlc3Npb24uY2MuaXNWYWxpZCAmJiAhc2Vzc2lvbi5jYy5pc1ZhbGlkKHNlc3Npb24ucm9vdCwgdHJ1ZSkpIHRocm93IG5ldyBFcnJvcign5Y6f5a+85YWl6IqC54K55bey5aSx5pWI77yM6K+36YeN5paw5a+85YWl44CCJyk7XHJcbiAgICBjb25zdCBjdXJyZW50ID0gY2FwdHVyZVJldmlld1NjZW5lKHNlc3Npb24ucm9vdCwgc2Vzc2lvbi5jYywgc2Vzc2lvbi5ub2RlTWFwLCBzZXNzaW9uLm1hbmFnZWRJZHMpO1xyXG4gICAgaWYgKHJldmlld0ZpbmdlcnByaW50KGN1cnJlbnQpICE9PSByZXZpZXdGaW5nZXJwcmludChzZXNzaW9uLmFmdGVyKSkge1xyXG4gICAgICAgIHRocm93IG5ldyBFcnJvcign6IqC54K55oiW57yW6L6R55uu5qCH5Zyo5a+85YWl5ZCO5Y+R55Sf5Y+Y5YyW77yM6K+36YeN5paw5a+85YWl55Sf5oiQ5paw55qE5a+55q+U57uT5p6c44CCJyk7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gc2Vzc2lvbjtcclxufVxyXG5cclxuLyoqIERpc2NvdmVyIGN1c3RvbSBjb21wb25lbnQvYXJyYXkgcmVmZXJlbmNlcyBhcyB3ZWxsIGFzIG9yZGluYXJ5IFNwcml0ZSBzbG90cy4gKi9cclxuZnVuY3Rpb24gY29udGFpbnNBc3NldCh2YWx1ZTogYW55LCBpZHM6IFNldDxzdHJpbmc+LCBjYzogYW55LCBzZWVuID0gbmV3IFNldDxhbnk+KCkpOiBib29sZWFuIHtcclxuICAgIGlmICghdmFsdWUgfHwgdHlwZW9mIHZhbHVlICE9PSAnb2JqZWN0JyB8fCBzZWVuLmhhcyh2YWx1ZSkpIHJldHVybiBmYWxzZTtcclxuICAgIGNvbnN0IHV1aWQgPSBhc3NldElkKHZhbHVlKTtcclxuICAgIGlmICh1dWlkICYmIGlkcy5oYXMobm9ybWFsaXplQ29jb3NVdWlkKHV1aWQpKSkgcmV0dXJuIHRydWU7XHJcbiAgICBpZiAodmFsdWUgaW5zdGFuY2VvZiBjYy5Ob2RlIHx8IChjYy5Db21wb25lbnQgJiYgdmFsdWUgaW5zdGFuY2VvZiBjYy5Db21wb25lbnQpXHJcbiAgICAgICAgfHwgKGNjLkFzc2V0ICYmIHZhbHVlIGluc3RhbmNlb2YgY2MuQXNzZXQpKSByZXR1cm4gZmFsc2U7XHJcbiAgICBzZWVuLmFkZCh2YWx1ZSk7XHJcbiAgICByZXR1cm4gT2JqZWN0LnZhbHVlcyh2YWx1ZSkuc29tZSgoY2hpbGQpID0+IGNvbnRhaW5zQXNzZXQoY2hpbGQsIGlkcywgY2MsIHNlZW4pKTtcclxufVxyXG5cclxuZnVuY3Rpb24gY2xlYXJGcmFtZShjb21wb25lbnQ6IGFueSwgdmFsdWU6IGFueSwgY2M6IGFueSk6IHZvaWQge1xyXG4gICAgY29uc3QgdWkgPSBjb21wb25lbnQubm9kZS5nZXRDb21wb25lbnQoY2MuVUlUcmFuc2Zvcm0pO1xyXG4gICAgY29uc3Qgd2lkdGggPSB1aT8ud2lkdGg7XHJcbiAgICBjb25zdCBoZWlnaHQgPSB1aT8uaGVpZ2h0O1xyXG4gICAgY29tcG9uZW50LnNwcml0ZUZyYW1lID0gdmFsdWU7XHJcbiAgICBpZiAodWkpIHVpLnNldENvbnRlbnRTaXplKHdpZHRoLCBoZWlnaHQpO1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gcHJlcGFyZVJldmlld1JlbW92YWwocGF5bG9hZDogeyBpZDogc3RyaW5nOyB1dWlkczogc3RyaW5nW107IGRldGFjaD86IGJvb2xlYW4gfSk6IFJldmlld1NjZW5lIHtcclxuICAgIGNvbnN0IHNlc3Npb24gPSBzZXNzaW9uRm9yKHBheWxvYWQuaWQpO1xyXG4gICAgaWYgKHNlc3Npb24uZGV0YWNoZWQpIHRocm93IG5ldyBFcnJvcign6LWE5rqQ5riF55CG5q2j5Zyo5omn6KGM44CCJyk7XHJcbiAgICBjb25zdCBpZHMgPSBuZXcgU2V0KHBheWxvYWQudXVpZHMubWFwKG5vcm1hbGl6ZUNvY29zVXVpZCkpO1xyXG4gICAgY29uc3Qgc25hcHNob3ROb2RlcyA9IG5ldyBNYXAoc2Vzc2lvbi5hZnRlci5ub2Rlcy5tYXAoKG5vZGUpID0+IFtub2RlLnV1aWQsIG5vZGVdKSk7XHJcbiAgICBjb25zdCBhbGxvd2VkID0gbmV3IFNldDxhbnk+KCk7XHJcbiAgICBjb25zdCBzbG90czogQXJyYXk8eyBjb21wb25lbnQ6IGFueTsgYXNzZXQ6IGFueSB9PiA9IFtdO1xyXG4gICAgd2FsayhzZXNzaW9uLnJvb3QsIChub2RlKSA9PiB7XHJcbiAgICAgICAgY29tcG9uZW50cyhub2RlKS5mb3JFYWNoKChjb21wb25lbnQsIGluZGV4KSA9PiB7XHJcbiAgICAgICAgICAgIGNvbnN0IHNuYXBzaG90ID0gc25hcHNob3ROb2Rlcy5nZXQobm9kZS51dWlkKTtcclxuICAgICAgICAgICAgY29uc3QgcmVjb3JkZWQgPSBzbmFwc2hvdD8uY29tcG9uZW50cy5maW5kKChpdGVtKSA9PiBpdGVtLmlkID09PSBjb21wb25lbnRJZChjb21wb25lbnQsIGluZGV4LCBzZXNzaW9uLnJvb3QpKTtcclxuICAgICAgICAgICAgaWYgKGNvbXBvbmVudCBpbnN0YW5jZW9mIHNlc3Npb24uY2MuU3ByaXRlICYmIHJlY29yZGVkPy5tYW5hZ2VkXHJcbiAgICAgICAgICAgICAgICAmJiBpZHMuaGFzKG5vcm1hbGl6ZUNvY29zVXVpZChhc3NldElkKGNvbXBvbmVudC5zcHJpdGVGcmFtZSkgPz8gJycpKSkge1xyXG4gICAgICAgICAgICAgICAgYWxsb3dlZC5hZGQoY29tcG9uZW50KTtcclxuICAgICAgICAgICAgICAgIHNsb3RzLnB1c2goeyBjb21wb25lbnQsIGFzc2V0OiBjb21wb25lbnQuc3ByaXRlRnJhbWUgfSk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICB9KTtcclxuICAgIH0pO1xyXG4gICAgLy8gSW5jbHVkZSBpbmFjdGl2ZSBub2RlcyBhbmQgbm9kZXMgb3V0c2lkZSB0aGUgaW1wb3J0ZWQgcm9vdC5cclxuICAgIGNvbnN0IGluc3BlY3RlZCA9IG5ldyBTZXQ8YW55PigpO1xyXG4gICAgY29uc3QgaW5zcGVjdE5vZGUgPSAobm9kZTogYW55KSA9PiB7XHJcbiAgICAgICAgaWYgKGluc3BlY3RlZC5oYXMobm9kZSkpIHJldHVybjtcclxuICAgICAgICBpbnNwZWN0ZWQuYWRkKG5vZGUpO1xyXG4gICAgICAgIGZvciAoY29uc3QgY29tcG9uZW50IG9mIGNvbXBvbmVudHMobm9kZSkpIHtcclxuICAgICAgICAgICAgY29uc3QgZGVjbGFyZWQgPSBjb21wb25lbnQuY29uc3RydWN0b3I/Ll9fcHJvcHNfXztcclxuICAgICAgICAgICAgY29uc3QgYXR0cmlidXRlcyA9IHNlc3Npb24uY2MuanM/LmdldENsYXNzQXR0cnM/Lihjb21wb25lbnQuY29uc3RydWN0b3IpID8/IHt9O1xyXG4gICAgICAgICAgICBjb25zdCBrZXlzOiBzdHJpbmdbXSA9IEFycmF5LmlzQXJyYXkoZGVjbGFyZWQpID8gZGVjbGFyZWQgOiBPYmplY3Qua2V5cyhjb21wb25lbnQpO1xyXG4gICAgICAgICAgICBmb3IgKGNvbnN0IGtleSBvZiBrZXlzKSB7XHJcbiAgICAgICAgICAgICAgICBpZiAoYXR0cmlidXRlc1tgJHtrZXl9JF8kc2VyaWFsaXphYmxlYF0gPT09IGZhbHNlKSBjb250aW51ZTtcclxuICAgICAgICAgICAgICAgIGlmIChbJ25vZGUnLCAnX25vZGUnLCAnX19wcmVmYWInXS5pbmNsdWRlcyhrZXkpKSBjb250aW51ZTtcclxuICAgICAgICAgICAgICAgIGlmIChhbGxvd2VkLmhhcyhjb21wb25lbnQpICYmIFsnX3Nwcml0ZUZyYW1lJywgJ3Nwcml0ZUZyYW1lJ10uaW5jbHVkZXMoa2V5KSkgY29udGludWU7XHJcbiAgICAgICAgICAgICAgICBpZiAoY29udGFpbnNBc3NldChjb21wb25lbnRba2V5XSwgaWRzLCBzZXNzaW9uLmNjKSkge1xyXG4gICAgICAgICAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcihg6LWE5rqQ6L+Y6KKr6IqC54K54oCcJHtub2RlLm5hbWV94oCd55qE5YW25LuW57uE5Lu25oiW5bGe5oCn5byV55So77yM5bey5YGc5q2i5Yig6Zmk44CCYCk7XHJcbiAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICB9XHJcbiAgICB9O1xyXG4gICAgd2FsayhzZXNzaW9uLnNjZW5lLCBpbnNwZWN0Tm9kZSk7XHJcbiAgICB3YWxrKHNlc3Npb24ucm9vdCwgaW5zcGVjdE5vZGUpO1xyXG4gICAgaWYgKHBheWxvYWQuZGV0YWNoKSB7XHJcbiAgICAgICAgc2Vzc2lvbi5kZXRhY2hlZCA9IFtdO1xyXG4gICAgICAgIHRyeSB7XHJcbiAgICAgICAgICAgIGZvciAoY29uc3Qgc2xvdCBvZiBzbG90cykge1xyXG4gICAgICAgICAgICAgICAgc2Vzc2lvbi5kZXRhY2hlZC5wdXNoKHNsb3QpO1xyXG4gICAgICAgICAgICAgICAgY2xlYXJGcmFtZShzbG90LmNvbXBvbmVudCwgbnVsbCwgc2Vzc2lvbi5jYyk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICB9IGNhdGNoIChlcnJvcikge1xyXG4gICAgICAgICAgICBmb3IgKGNvbnN0IHNsb3Qgb2Ygc2Vzc2lvbi5kZXRhY2hlZCkgY2xlYXJGcmFtZShzbG90LmNvbXBvbmVudCwgc2xvdC5hc3NldCwgc2Vzc2lvbi5jYyk7XHJcbiAgICAgICAgICAgIHNlc3Npb24uZGV0YWNoZWQgPSB1bmRlZmluZWQ7XHJcbiAgICAgICAgICAgIHRocm93IGVycm9yO1xyXG4gICAgICAgIH1cclxuICAgIH1cclxuICAgIHJldHVybiBjYXB0dXJlUmV2aWV3U2NlbmUoc2Vzc2lvbi5yb290LCBzZXNzaW9uLmNjLCBzZXNzaW9uLm5vZGVNYXAsIHNlc3Npb24ubWFuYWdlZElkcyk7XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBmaW5pc2hSZXZpZXdSZW1vdmFsKHBheWxvYWQ6IHsgaWQ6IHN0cmluZzsgcmVzdG9yZT86IGJvb2xlYW4gfSk6IFJldmlld1NjZW5lIHtcclxuICAgIGNvbnN0IHNlc3Npb24gPSBzZXNzaW9ucy5nZXQocGF5bG9hZC5pZCk7XHJcbiAgICBpZiAoIXNlc3Npb24gfHwgc2Vzc2lvbi5jYy5kaXJlY3Rvci5nZXRTY2VuZSgpICE9PSBzZXNzaW9uLnNjZW5lKSB0aHJvdyBuZXcgRXJyb3IoJ+e8lui+keebruagh+W3suWIh+aNou+8jOaXoOazleWujOaIkOi1hOa6kOa4heeQhuOAgicpO1xyXG4gICAgaWYgKHBheWxvYWQucmVzdG9yZSkgZm9yIChjb25zdCBzbG90IG9mIHNlc3Npb24uZGV0YWNoZWQgPz8gW10pIGNsZWFyRnJhbWUoc2xvdC5jb21wb25lbnQsIHNsb3QuYXNzZXQsIHNlc3Npb24uY2MpO1xyXG4gICAgc2Vzc2lvbi5kZXRhY2hlZCA9IHVuZGVmaW5lZDtcclxuICAgIHNlc3Npb24uYWZ0ZXIgPSBjYXB0dXJlUmV2aWV3U2NlbmUoc2Vzc2lvbi5yb290LCBzZXNzaW9uLmNjLCBzZXNzaW9uLm5vZGVNYXAsIHNlc3Npb24ubWFuYWdlZElkcyk7XHJcbiAgICByZXR1cm4gc2Vzc2lvbi5hZnRlcjtcclxufVxyXG5cclxuLyoqIENhbGxlZCBvbmx5IGJ5IHRoZSBtYWluIGltcG9ydCBmbG93IGFmdGVyIENyZWF0b3IncyBzYXZlL3NlcmlhbGl6YXRpb24gaGFzIGNvbXBsZXRlZC4gKi9cclxuZXhwb3J0IGZ1bmN0aW9uIHJlZnJlc2hSZXZpZXdBZnRlcihwYXlsb2FkOiB7IGlkOiBzdHJpbmcgfSk6IFJldmlld1NjZW5lIHtcclxuICAgIGNvbnN0IHNlc3Npb24gPSBzZXNzaW9ucy5nZXQocGF5bG9hZC5pZCk7XHJcbiAgICBpZiAoIXNlc3Npb24pIHRocm93IG5ldyBFcnJvcign5a+85YWl5qOA5p+l5Lya6K+d5bey5aSx5pWI44CCJyk7XHJcbiAgICBjb25zdCBmYWNhZGUgPSAoZ2xvYmFsVGhpcyBhcyBhbnkpLmNjZT8uU2NlbmVGYWNhZGVNYW5hZ2VyO1xyXG4gICAgY29uc3QgdGFyZ2V0VXVpZCA9IFN0cmluZyhmYWNhZGU/LnF1ZXJ5Q3VycmVudFNjZW5lVXVpZD8uKCkgPz8gJycpO1xyXG4gICAgY29uc3QgbW9kZSA9IFN0cmluZyhmYWNhZGU/LnF1ZXJ5TW9kZT8uKCkgPz8gJ3NjZW5lJyk7XHJcbiAgICBpZiAobm9ybWFsaXplQ29jb3NVdWlkKHRhcmdldFV1aWQpICE9PSBub3JtYWxpemVDb2Nvc1V1aWQoc2Vzc2lvbi5hZnRlci50YXJnZXRVdWlkKSB8fCBtb2RlICE9PSBzZXNzaW9uLmFmdGVyLm1vZGUpIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoYOWvvOWFpee8lui+keebruagh+Wwmuacqueos+WumuaIluW3suWIh+aNou+8iOmihOacnyAke3Nlc3Npb24uYWZ0ZXIubW9kZX06JHtzZXNzaW9uLmFmdGVyLnRhcmdldFV1aWQgfHwgJ+acquS/neWtmCd977yM5b2T5YmNICR7bW9kZX06JHt0YXJnZXRVdWlkIHx8ICfmnKrkv53lrZgnfe+8ieOAgmApO1xyXG4gICAgfVxyXG4gICAgY29uc3Qgc2NlbmUgPSBzZXNzaW9uLmNjLmRpcmVjdG9yLmdldFNjZW5lKCk7XHJcbiAgICBsZXQgcm9vdCA9IHNlc3Npb24ucm9vdDtcclxuICAgIGxldCBub2RlTWFwID0gc2Vzc2lvbi5ub2RlTWFwO1xyXG4gICAgaWYgKHNjZW5lICE9PSBzZXNzaW9uLnNjZW5lIHx8IChzZXNzaW9uLmNjLmlzVmFsaWQgJiYgIXNlc3Npb24uY2MuaXNWYWxpZChyb290LCB0cnVlKSkpIHtcclxuICAgICAgICBjb25zdCBjYW5kaWRhdGUgPSAoZ2xvYmFsVGhpcyBhcyBhbnkpLmNjZT8uU2NlbmU/LnJvb3ROb2RlO1xyXG4gICAgICAgIGNvbnN0IGZpbGVJZCA9IHJvb3Q/Ll9wcmVmYWI/LmZpbGVJZDtcclxuICAgICAgICBpZiAobW9kZSAhPT0gJ3ByZWZhYicgfHwgIXRhcmdldFV1aWQgfHwgIWZpbGVJZCB8fCBjYW5kaWRhdGU/Ll9wcmVmYWI/LmZpbGVJZCAhPT0gZmlsZUlkKSB7XHJcbiAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcign5L+d5a2Y5ZCO5peg5rOV5qC45a6e5Y6f5a+85YWl5qC56IqC54K544CCJyk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IG5vZGVzID0gbmV3IE1hcDxzdHJpbmcsIGFueT4oKTtcclxuICAgICAgICB3YWxrKGNhbmRpZGF0ZSwgKG5vZGUpID0+IHtcclxuICAgICAgICAgICAgY29uc3QgaWQgPSBub2RlSWQobm9kZSwgY2FuZGlkYXRlKTtcclxuICAgICAgICAgICAgaWYgKG5vZGVzLmhhcyhpZCkpIHRocm93IG5ldyBFcnJvcign5L+d5a2Y5ZCO6IqC54K55qCH6K+G6YeN5aSN77yM5peg5rOV5a6J5YWo5oGi5aSN5qOA5p+l44CCJyk7XHJcbiAgICAgICAgICAgIG5vZGVzLnNldChpZCwgbm9kZSk7XHJcbiAgICAgICAgfSk7XHJcbiAgICAgICAgbm9kZU1hcCA9IHt9O1xyXG4gICAgICAgIGZvciAoY29uc3QgcHJldmlvdXMgb2Ygc2Vzc2lvbi5hZnRlci5ub2Rlcykge1xyXG4gICAgICAgICAgICBjb25zdCBjdXJyZW50ID0gbm9kZXMuZ2V0KHByZXZpb3VzLmlkKTtcclxuICAgICAgICAgICAgaWYgKCFjdXJyZW50KSB0aHJvdyBuZXcgRXJyb3IoJ+S/neWtmOWQjuiKgueCuee7k+aehOW3suaUueWPmOOAgicpO1xyXG4gICAgICAgICAgICBmb3IgKGNvbnN0IGlkIG9mIHByZXZpb3VzLmZpZ21hSWRzKSBub2RlTWFwW2lkXSA9IGN1cnJlbnQudXVpZDtcclxuICAgICAgICB9XHJcbiAgICAgICAgcm9vdCA9IGNhbmRpZGF0ZTtcclxuICAgIH1cclxuICAgIGNvbnN0IGFmdGVyID0gY2FwdHVyZVJldmlld1NjZW5lKHJvb3QsIHNlc3Npb24uY2MsIG5vZGVNYXAsIHNlc3Npb24ubWFuYWdlZElkcyk7XHJcbiAgICBjb25zdCBjb21wYXJpc29uID0gY29tcGFyZVNhdmVkUmV2aWV3U2NlbmUoc2Vzc2lvbi5hZnRlciwgYWZ0ZXIpO1xyXG4gICAgaWYgKGNvbXBhcmlzb24uaXNzdWVzLmxlbmd0aCkge1xyXG4gICAgICAgIHRocm93IG5ldyBFcnJvcihg5L+d5a2Y5ZCO6IqC54K55oiW57uE5Lu25YaF5a655bey5Y+Y5YyW77yM5b2T5YmN57uT5p6c5LiN6IO955So5LqO6LWE5rqQ5riF55CG44CC5YW35L2T5beu5byC77yaJHtjb21wYXJpc29uLmlzc3Vlcy5qb2luKCfvvJsnKX1gKTtcclxuICAgIH1cclxuICAgIC8vIEdlb21ldHJ5IGNoYW5nZXMgZG8gbm90IGNoYW5nZSBvd25lcnNoaXAgb3IgcmVzb3VyY2UgY29uc3VtZXJzLiBBZG9wdCBhY3R1YWwgc2F2ZWQgdmFsdWVzO1xyXG4gICAgLy8gZG8gbm90IHdyaXRlIHRoZW0gYmFjayB0byB0aGUgc2NlbmUuIFN1YnNlcXVlbnQgY2xlYW51cCBzdGlsbCB1c2VzIHRoZSBzdHJpY3QgZmluZ2VycHJpbnQuXHJcbiAgICBpZiAoY29tcGFyaXNvbi5hZGp1c3RtZW50cy5jb3VudCkgYWZ0ZXIuc2F2ZUFkanVzdG1lbnRzID0gY29tcGFyaXNvbi5hZGp1c3RtZW50cztcclxuICAgIHNlc3Npb24uc2NlbmUgPSBzY2VuZTtcclxuICAgIHNlc3Npb24ucm9vdCA9IHJvb3Q7XHJcbiAgICBzZXNzaW9uLm5vZGVNYXAgPSBub2RlTWFwO1xyXG4gICAgc2Vzc2lvbi5hZnRlciA9IGFmdGVyO1xyXG4gICAgcmV0dXJuIGFmdGVyO1xyXG59XHJcbiJdfQ==