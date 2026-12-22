"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.methods = void 0;
exports.load = load;
exports.unload = unload;
const path_1 = require("path");
const import_actions_1 = require("./import-actions");
const node_name_1 = require("./node-name");
const mask_policy_1 = require("./mask-policy");
const import_review_scene_1 = require("./import-review-scene");
const prefab_scale_1 = require("./importer/prefab-scale");
const common_list_spacing_1 = require("./importer/common-list-spacing");
const prefab_instance_1 = require("./prefab-instance");
const uuid_1 = require("./roundtrip/uuid");
const scene_1 = require("./optimization/scene");
module.paths.push((0, path_1.join)(Editor.App.path, 'node_modules'));
const BACKGROUND_NODE_NAME = '__FigmaBackground';
const TILED_MASK_NODE_NAME = '__FigmaTiledMask';
const TILED_SPRITE_NODE_NAME = '__FigmaTiledSprite';
const OVERFLOW_SPRITE_NODE_NAME = '__FigmaOverflowVisual';
// Scene-only updates have no persisted Prefab ownership snapshot. Keep exact
// component identities for this session; unknown/legacy masks fail closed.
const sessionMaskComponents = new WeakSet();
const RASTER_VECTOR_TYPES = new Set([
    'VECTOR',
    'BOOLEAN_OPERATION',
    'STAR',
    'LINE',
    'REGULAR_POLYGON',
]);
function cleanName(input) {
    var _a;
    return (_a = (0, node_name_1.sanitizeNodeName)(input)) !== null && _a !== void 0 ? _a : 'Figma Node';
}
function toColor(Color, value, opacity = 1) {
    var _a;
    const source = value !== null && value !== void 0 ? value : { r: 0, g: 0, b: 0, a: 1 };
    return new Color(Math.round(Math.max(0, Math.min(1, source.r)) * 255), Math.round(Math.max(0, Math.min(1, source.g)) * 255), Math.round(Math.max(0, Math.min(1, source.b)) * 255), Math.round(Math.max(0, Math.min(1, ((_a = source.a) !== null && _a !== void 0 ? _a : 1) * opacity)) * 255));
}
function findByUuid(root, uuid) {
    if (root.uuid === uuid) {
        return root;
    }
    for (const child of root.children) {
        const found = findByUuid(child, uuid);
        if (found) {
            return found;
        }
    }
    return null;
}
function nodePrefabFileId(node) {
    var _a;
    const value = (_a = node === null || node === void 0 ? void 0 : node._prefab) === null || _a === void 0 ? void 0 : _a.fileId;
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}
function componentPrefabFileId(component) {
    var _a;
    const value = (_a = component === null || component === void 0 ? void 0 : component.__prefab) === null || _a === void 0 ? void 0 : _a.fileId;
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}
function walkNodes(root, visit) {
    var _a;
    visit(root);
    for (const child of (_a = root.children) !== null && _a !== void 0 ? _a : []) {
        walkNodes(child, visit);
    }
}
function prefabAssetUuid(node) {
    var _a, _b;
    const asset = (_a = node === null || node === void 0 ? void 0 : node._prefab) === null || _a === void 0 ? void 0 : _a.asset;
    const value = (_b = asset === null || asset === void 0 ? void 0 : asset._uuid) !== null && _b !== void 0 ? _b : asset === null || asset === void 0 ? void 0 : asset.uuid;
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}
function prefabFileIdIndex(root, expectedPrefabUuid, directNodes) {
    const result = new Map();
    const componentFileIds = new Set();
    walkNodes(root, (node) => {
        var _a, _b, _c;
        if (directNodes === null || directNodes === void 0 ? void 0 : directNodes.has(node)) {
            const identity = (0, prefab_instance_1.nativePrefabIdentity)(node);
            if (!identity || result.has(identity.instanceFileId) || (0, prefab_instance_1.isInsideNestedPrefab)(node.parent, root)) {
                throw new Error('公共 List 预制体的实例身份已失效或重复，已停止同步。');
            }
            result.set(identity.instanceFileId, node);
            return;
        }
        const prefabRoot = (_a = node === null || node === void 0 ? void 0 : node._prefab) === null || _a === void 0 ? void 0 : _a.root;
        if (node !== root && prefabRoot && prefabRoot !== root) {
            return;
        }
        const assetUuid = prefabAssetUuid(node);
        if (expectedPrefabUuid && assetUuid && assetUuid !== expectedPrefabUuid) {
            return;
        }
        const fileId = nodePrefabFileId(node);
        if (!fileId) {
            return;
        }
        if (result.has(fileId)) {
            throw new Error(`Prefab 内存在重复节点 fileId：${fileId}`);
        }
        result.set(fileId, node);
        for (const component of (_c = (_b = node.components) !== null && _b !== void 0 ? _b : node._components) !== null && _c !== void 0 ? _c : []) {
            const componentFileId = componentPrefabFileId(component);
            if (!componentFileId) {
                continue;
            }
            if (componentFileIds.has(componentFileId)) {
                throw new Error(`Prefab 内存在重复组件 fileId：${componentFileId}`);
            }
            componentFileIds.add(componentFileId);
        }
    });
    return result;
}
function prefabEditingState(expectedUuid, expectedRootFileId) {
    var _a, _b, _c, _d, _e, _f, _g, _h;
    const cceApi = globalThis.cce;
    const mode = String((_c = (_b = (_a = cceApi === null || cceApi === void 0 ? void 0 : cceApi.SceneFacadeManager) === null || _a === void 0 ? void 0 : _a.queryMode) === null || _b === void 0 ? void 0 : _b.call(_a)) !== null && _c !== void 0 ? _c : '');
    const currentUuid = String((_f = (_e = (_d = cceApi === null || cceApi === void 0 ? void 0 : cceApi.SceneFacadeManager) === null || _d === void 0 ? void 0 : _d.queryCurrentSceneUuid) === null || _e === void 0 ? void 0 : _e.call(_d)) !== null && _f !== void 0 ? _f : '');
    const root = (_h = (_g = cceApi === null || cceApi === void 0 ? void 0 : cceApi.Scene) === null || _g === void 0 ? void 0 : _g.rootNode) !== null && _h !== void 0 ? _h : null;
    const rootFileId = nodePrefabFileId(root);
    let reason = '';
    if (mode !== 'prefab') {
        reason = `当前编辑模式为 ${mode || 'unknown'}，尚未进入 Prefab`;
    }
    else if (currentUuid !== expectedUuid) {
        reason = `当前资源 UUID 与目标 Prefab 不一致`;
    }
    else if (!root) {
        reason = 'Prefab 根节点尚未就绪';
    }
    else if (expectedRootFileId && rootFileId !== expectedRootFileId) {
        reason = 'Prefab 根节点 fileId 与来源记录不一致';
    }
    return {
        ready: !reason,
        mode,
        currentUuid,
        rootUuid: root === null || root === void 0 ? void 0 : root.uuid,
        rootFileId,
        reason: reason || undefined,
    };
}
function generatePrefabFileId() {
    var _a, _b, _c, _d;
    const generated = (_d = (_c = (_b = (_a = globalThis.Editor) === null || _a === void 0 ? void 0 : _a.Utils) === null || _b === void 0 ? void 0 : _b.UUID) === null || _c === void 0 ? void 0 : _c.generate) === null || _d === void 0 ? void 0 : _d.call(_c, true);
    if (typeof generated === 'string' && generated.length > 0) {
        return generated;
    }
    // Unit-test/headless fallback. The real Creator scene process always uses
    // Editor.Utils.UUID.generate(true), so production IDs follow Creator's own format.
    return `figma${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`;
}
function ensureNodePrefabInfo(node, prefabRoot, cc) {
    var _a, _b, _c, _d, _e, _f, _g;
    let fileId = nodePrefabFileId(node);
    if (fileId) {
        return fileId;
    }
    const cceApi = globalThis.cce;
    (_b = (_a = cceApi === null || cceApi === void 0 ? void 0 : cceApi.Prefab) === null || _a === void 0 ? void 0 : _a.onAddNode) === null || _b === void 0 ? void 0 : _b.call(_a, node);
    fileId = nodePrefabFileId(node);
    if (fileId) {
        return fileId;
    }
    const PrefabInfo = (_e = (_d = (_c = cc.Prefab) === null || _c === void 0 ? void 0 : _c._utils) === null || _d === void 0 ? void 0 : _d.PrefabInfo) !== null && _e !== void 0 ? _e : cc.PrefabInfo;
    if (!PrefabInfo) {
        throw new Error('Cocos 3.8.7 PrefabInfo API 不可用，无法为新节点生成稳定 fileId。');
    }
    const info = new PrefabInfo();
    info.root = prefabRoot;
    info.asset = (_g = (_f = prefabRoot === null || prefabRoot === void 0 ? void 0 : prefabRoot._prefab) === null || _f === void 0 ? void 0 : _f.asset) !== null && _g !== void 0 ? _g : null;
    info.fileId = generatePrefabFileId();
    info.instance = null;
    info.targetOverrides = null;
    node._prefab = info;
    return info.fileId;
}
function ensureComponentPrefabInfo(component, cc) {
    var _a, _b, _c, _d, _e;
    let fileId = componentPrefabFileId(component);
    if (fileId) {
        return fileId;
    }
    const cceApi = globalThis.cce;
    (_b = (_a = cceApi === null || cceApi === void 0 ? void 0 : cceApi.Prefab) === null || _a === void 0 ? void 0 : _a.onAddComponent) === null || _b === void 0 ? void 0 : _b.call(_a, component);
    fileId = componentPrefabFileId(component);
    if (fileId) {
        return fileId;
    }
    const CompPrefabInfo = (_e = (_d = (_c = cc.Prefab) === null || _c === void 0 ? void 0 : _c._utils) === null || _d === void 0 ? void 0 : _d.CompPrefabInfo) !== null && _e !== void 0 ? _e : cc.CompPrefabInfo;
    if (!CompPrefabInfo) {
        throw new Error('Cocos 3.8.7 CompPrefabInfo API 不可用，无法为新组件生成稳定 fileId。');
    }
    const info = new CompPrefabInfo();
    info.fileId = generatePrefabFileId();
    component.__prefab = info;
    return info.fileId;
}
function setParentKeepingWorld(node, parent) {
    if (typeof node.setParent === 'function') {
        node.setParent(parent, true);
    }
    else {
        node.parent = parent;
    }
}
function isGeneratedHelperNode(child, parent, cc) {
    var _a, _b, _c;
    if ((0, prefab_instance_1.nativePrefabIdentity)(child))
        return false;
    if (child.name === BACKGROUND_NODE_NAME
        || child.name === TILED_MASK_NODE_NAME
        || child.name === TILED_SPRITE_NODE_NAME
        || child.name === OVERFLOW_SPRITE_NODE_NAME
        || child.name === '__FigmaContent') {
        return true;
    }
    if (child.name === 'view' && ((_a = parent.getComponent) === null || _a === void 0 ? void 0 : _a.call(parent, cc.ScrollView))) {
        return true;
    }
    return child.name === 'content'
        && parent.name === 'view'
        && ((_c = (_b = parent.parent) === null || _b === void 0 ? void 0 : _b.getComponent) === null || _c === void 0 ? void 0 : _c.call(_b, cc.ScrollView));
}
function removeMappedNodeTree(node, survivorParent, staleUuids, cc) {
    let removed = 1;
    if (!(0, prefab_instance_1.nativePrefabIdentity)(node)) {
        (0, prefab_instance_1.removeOwnedPrefabAttachment)(node);
        for (const child of [...node.children]) {
            if (staleUuids.has(child.uuid) || isGeneratedHelperNode(child, node, cc)) {
                removed += removeMappedNodeTree(child, survivorParent, staleUuids, cc);
            }
            else if (survivorParent) {
                setParentKeepingWorld(child, survivorParent);
            }
        }
    }
    node.active = false;
    node.removeFromParent();
    node.destroy();
    return removed;
}
function normalizeSceneSpec(spec) {
    const action = (0, import_actions_1.normalizeImportAction)(spec.action);
    const kind = (0, import_actions_1.kindForImportAction)(spec.kind, action);
    if (action === 'empty') {
        // An empty node owns its frame only, even if an older panel supplied a
        // cached visual, nested Prefab, or aliases for folded source children.
        return { ...spec, action, kind, prefab: undefined, prefabFitToFrame: false,
            aliasFigmaIds: undefined, flattenBoundary: true, children: [] };
    }
    const children = Array.isArray(spec.children) ? spec.children : [];
    return {
        ...spec,
        action,
        kind,
        children: spec.prefab || (0, import_actions_1.isTerminalAction)(action) || spec.flattenBoundary === true
            ? []
            : children.map((child) => normalizeSceneSpec(child)),
    };
}
function figmaIdsForSpec(spec) {
    var _a;
    const ids = [spec.figmaId, ...((_a = spec.aliasFigmaIds) !== null && _a !== void 0 ? _a : [])]
        .filter((id) => typeof id === 'string' && id.length > 0 && id !== '__root__');
    return [...new Set(ids)];
}
function aliasFigmaIdsForSpec(spec) {
    return figmaIdsForSpec(spec).filter((figmaId) => figmaId !== spec.figmaId);
}
function existingUuidForSpec(existingMap, spec) {
    for (const figmaId of figmaIdsForSpec(spec)) {
        const uuid = existingMap[figmaId];
        if (uuid) {
            return uuid;
        }
    }
    return undefined;
}
function flattensDescendants(spec) {
    if (spec.prefab)
        return true;
    if (typeof spec.flattenBoundary === 'boolean') {
        return spec.flattenBoundary;
    }
    // Backward compatibility for SceneSpecs persisted by importer versions
    // before flattenBoundary was introduced. New plans always set the flag so
    // folded Labels and other promoted visuals use the same cleanup semantics.
    return spec.action === 'render'
        || (spec.action === 'generate' && Boolean(spec.sprite) && spec.children.length === 0);
}
function removeCollapsedMappedDescendants(importRoot, existingMap, currentMap, specs, cc) {
    const retainedUuids = new Set(Object.values(currentMap));
    const boundarySpecs = [];
    const collectBoundaries = (nodes) => {
        for (const spec of nodes) {
            if (flattensDescendants(spec)) {
                boundarySpecs.push({
                    figmaId: spec.figmaId,
                    removesAllMappedDescendants: true,
                    aliasFigmaIds: new Set(),
                    protectManualComponents: Boolean(spec.prefab) || spec.action === 'empty',
                });
                continue;
            }
            const aliasFigmaIds = aliasFigmaIdsForSpec(spec);
            if (aliasFigmaIds.length) {
                boundarySpecs.push({
                    figmaId: spec.figmaId,
                    removesAllMappedDescendants: false,
                    aliasFigmaIds: new Set(aliasFigmaIds),
                    protectManualComponents: false,
                });
            }
            collectBoundaries(spec.children);
        }
    };
    collectBoundaries(specs);
    const boundaries = boundarySpecs
        .map((boundary) => ({
        ...boundary,
        node: currentMap[boundary.figmaId]
            ? findByUuid(importRoot, currentMap[boundary.figmaId])
            : null,
    }))
        .filter((boundary) => Boolean(boundary.node));
    if (!boundaries.length) {
        return 0;
    }
    const staleNodes = new Map();
    const guardedStaleNodes = new Set();
    for (const [figmaId, uuid] of Object.entries(existingMap)) {
        if (figmaId === '__root__' || retainedUuids.has(uuid)) {
            continue;
        }
        for (const boundary of boundaries) {
            if (!boundary.removesAllMappedDescendants
                && !boundary.aliasFigmaIds.has(figmaId)) {
                continue;
            }
            const node = findByUuid(boundary.node, uuid);
            if (node && node !== boundary.node) {
                staleNodes.set(node.uuid, node);
                if (boundary.protectManualComponents)
                    guardedStaleNodes.add(node);
                break;
            }
        }
    }
    if (!staleNodes.size) {
        return 0;
    }
    const staleUuids = new Set(staleNodes.keys());
    const generatedTypes = [cc.UITransform, cc.LabelOutline, cc.Mask, cc.Graphics, cc.Sprite, cc.Label,
        cc.RichText, cc.Layout, cc.ScrollView, cc.Button, cc.UIOpacity];
    for (const node of guardedStaleNodes) {
        if ((0, prefab_instance_1.nativePrefabIdentity)(node))
            continue;
        if (nodeComponents(node).some((component) => !generatedTypes.includes(component.constructor))) {
            throw new Error(`待替换的 Figma 子节点“${node.name}”含有手工组件，已停止导入。`);
        }
    }
    let removed = 0;
    for (const node of staleNodes.values()) {
        if (!node.parent || staleUuids.has(node.parent.uuid)) {
            continue;
        }
        removed += removeMappedNodeTree(node, node.parent, staleUuids, cc);
    }
    return removed;
}
function mergePreservedMappings(importRoot, existingMap, currentMap, emptyNodeUuids) {
    for (const [figmaId, uuid] of Object.entries(existingMap)) {
        // Do not resurrect aliases of children formerly folded into an empty node.
        if (figmaId === '__root__' || currentMap[figmaId] || emptyNodeUuids.has(uuid)) {
            continue;
        }
        if (findByUuid(importRoot, uuid)) {
            currentMap[figmaId] = uuid;
        }
    }
}
function salvageExistingMappedNodes(container, survivorParent, existingUuids) {
    for (const child of [...container.children]) {
        if (existingUuids.has(child.uuid)) {
            setParentKeepingWorld(child, survivorParent);
        }
        else {
            salvageExistingMappedNodes(child, survivorParent, existingUuids);
        }
    }
}
function findCanvas(root, Canvas) {
    if (root.getComponent(Canvas)) {
        return root;
    }
    for (const child of root.children) {
        const found = findCanvas(child, Canvas);
        if (found) {
            return found;
        }
    }
    return null;
}
function removeGeneratedComponents(node, classes, preserved, deferredClasses, removableFileIds, waitForAll = false) {
    let needsWait = false;
    for (const type of classes) {
        if (preserved.has(type)) {
            continue;
        }
        const component = node.getComponent(type);
        if (component) {
            if (removableFileIds) {
                const fileId = componentPrefabFileId(component);
                if (!fileId || !removableFileIds.has(fileId)) {
                    if (deferredClasses.some((deferredType) => component instanceof deferredType)) {
                        throw new Error(`节点“${node.name}”上的 ${type.name} 不是 Figma Importer 创建的，已停止更新以保护手工内容。`);
                    }
                    continue;
                }
            }
            if (waitForAll || deferredClasses.some((deferredType) => component instanceof deferredType)) {
                needsWait = true;
            }
            node.removeComponent(component);
        }
    }
    return needsWait;
}
async function removeObsoleteLabelOutline(node, cc) {
    const outline = node.getComponent(cc.LabelOutline);
    if (!outline) {
        return;
    }
    // LabelOutline was used by older importer versions. Cocos destroys
    // components at the end of the frame and its onDisable() writes back to
    // Label.enableOutline, so let that lifecycle finish before either
    // reconfiguring or removing the Label component.
    node.removeComponent(outline);
    await waitForDeferredComponentRemoval();
}
function desiredGeneratedComponents(spec, cc, node, text) {
    var _a;
    const desired = new Set();
    if (spec.action === 'render' || spec.sprite) {
        if (!usesTiledSpriteHelper(spec) && !usesOverflowSpriteHelper(spec)) {
            desired.add(cc.Sprite);
        }
    }
    else if (text) {
        desired.add(text.rich ? cc.RichText : cc.Label);
    }
    const layoutMode = (_a = spec.layout) === null || _a === void 0 ? void 0 : _a.mode;
    if (spec.action === 'generate' && layoutMode && layoutMode !== 'NONE') {
        desired.add(cc.Layout);
    }
    if (spec.kind === 'button' && !hasButtonAncestor(node, cc)) {
        desired.add(cc.Button);
    }
    if (spec.opacity < 0.999) {
        desired.add(cc.UIOpacity);
    }
    return desired;
}
function waitForDeferredComponentRemoval() {
    return new Promise((resolve) => setTimeout(resolve, 0));
}
function isOwnedHelperNode(node, guard) {
    const fileId = nodePrefabFileId(node);
    return !guard.preexistingNodeUuids.has(node.uuid)
        || Boolean(fileId && guard.previousHelperFileIds.has(fileId));
}
function assertOwnedGeneratedComponent(component, guard, ownerName) {
    var _a, _b;
    if (!component || !guard.preexistingComponents.has(component)) {
        return;
    }
    const fileId = componentPrefabFileId(component);
    if (!fileId || !guard.previousComponentFileIds.has(fileId)) {
        throw new Error(`节点“${ownerName}”上的 ${(_b = (_a = component.constructor) === null || _a === void 0 ? void 0 : _a.name) !== null && _b !== void 0 ? _b : 'Component'} 不是 Figma Importer 创建的，已停止更新。`);
    }
}
function assertOwnedHelperNode(node, guard) {
    if (!isOwnedHelperNode(node, guard)) {
        throw new Error(`辅助节点“${node.name}”不是 Figma Importer 创建的，已停止更新。`);
    }
    for (const component of nodeComponents(node)) {
        assertOwnedGeneratedComponent(component, guard, node.name);
    }
}
function assertOwnedHelperSubtree(node, guard) {
    var _a;
    assertOwnedHelperNode(node, guard);
    for (const child of (_a = node.children) !== null && _a !== void 0 ? _a : []) {
        if (isOwnedHelperNode(child, guard)) {
            assertOwnedHelperSubtree(child, guard);
        }
    }
}
function destroyOwnedHelperSubtree(helper, survivor, guard) {
    if (guard) {
        assertOwnedHelperSubtree(helper, guard);
    }
    const remove = (node) => {
        for (const child of [...node.children]) {
            if (guard && isOwnedHelperNode(child, guard)) {
                remove(child);
            }
            else {
                setParentKeepingWorld(child, survivor);
            }
        }
        node.removeFromParent();
        node.destroy();
    };
    remove(helper);
}
function removeGeneratedBackground(node, guard) {
    const background = node.getChildByName(BACKGROUND_NODE_NAME);
    if (!background || (0, prefab_instance_1.nativePrefabIdentity)(background)) {
        return;
    }
    destroyOwnedHelperSubtree(background, node, guard);
}
function destroyGeneratedTiledSprite(tiledSprite, survivor, guard) {
    destroyOwnedHelperSubtree(tiledSprite, survivor, guard);
}
function removeGeneratedTiledNodes(node, guard) {
    const tiledMask = node.getChildByName(TILED_MASK_NODE_NAME);
    if (tiledMask && !(0, prefab_instance_1.nativePrefabIdentity)(tiledMask)) {
        destroyOwnedHelperSubtree(tiledMask, node, guard);
    }
    const tiledSprite = node.getChildByName(TILED_SPRITE_NODE_NAME);
    if (tiledSprite && !(0, prefab_instance_1.nativePrefabIdentity)(tiledSprite)) {
        destroyGeneratedTiledSprite(tiledSprite, node, guard);
    }
}
function removeGeneratedOverflowVisual(node, guard) {
    const helper = node.getChildByName(OVERFLOW_SPRITE_NODE_NAME);
    if (helper && !(0, prefab_instance_1.nativePrefabIdentity)(helper)) {
        destroyOwnedHelperSubtree(helper, node, guard);
    }
}
function legacyScrollViewport(node, cc) {
    var _a;
    const scroll = node.getComponent(cc.ScrollView);
    if (!scroll)
        return null;
    // A renamed viewport is still addressable through ScrollView.content.
    // The caller checks ownership of the viewport and content before mutation.
    const linked = (_a = scroll.content) === null || _a === void 0 ? void 0 : _a.parent;
    return (linked === null || linked === void 0 ? void 0 : linked.parent) === node ? linked : node.getChildByName('view');
}
function assertPrefabHelpersOwned(node, cc, guard) {
    const view = legacyScrollViewport(node, cc);
    for (const helper of node.children) {
        if (helper !== view && !isGeneratedHelperNode(helper, node, cc))
            continue;
        assertOwnedHelperSubtree(helper, guard);
        if (helper === view) {
            const content = helper.getChildByName('content');
            if (content)
                assertOwnedHelperNode(content, guard);
            const linked = node.getComponent(cc.ScrollView).content;
            if (linked && linked !== content)
                assertOwnedHelperNode(linked, guard);
        }
        if (helper.name === TILED_MASK_NODE_NAME) {
            const tiledSprite = helper.getChildByName(TILED_SPRITE_NODE_NAME);
            if (tiledSprite)
                assertOwnedHelperNode(tiledSprite, guard);
        }
    }
}
function removeLegacyScrollHelpers(node, cc, guard) {
    // Only a Prefab sync record can prove ownership of retired scroll helpers.
    // The helper cleanup moves mapped and manual children to the ordinary node.
    if (!guard)
        return;
    const legacy = node.getChildByName('__FigmaContent');
    if (legacy && !(0, prefab_instance_1.nativePrefabIdentity)(legacy)) {
        destroyOwnedHelperSubtree(legacy, node, guard);
    }
    const view = legacyScrollViewport(node, cc);
    if (view && !(0, prefab_instance_1.nativePrefabIdentity)(view)) {
        destroyOwnedHelperSubtree(view, node, guard);
    }
}
function framePosition(frame, parentFrame, scale, parentTransform) {
    var _a, _b;
    if (!parentFrame) {
        return { x: 0, y: 0 };
    }
    const parentAnchor = (_a = parentTransform === null || parentTransform === void 0 ? void 0 : parentTransform.anchorPoint) !== null && _a !== void 0 ? _a : { x: 0, y: 1 };
    const parentSize = (_b = parentTransform === null || parentTransform === void 0 ? void 0 : parentTransform.contentSize) !== null && _b !== void 0 ? _b : {};
    const parentWidth = Number(parentSize.width) > 0
        ? Number(parentSize.width)
        : parentFrame.width * scale;
    const parentHeight = Number(parentSize.height) > 0
        ? Number(parentSize.height)
        : parentFrame.height * scale;
    const width = frame.width * scale;
    const height = frame.height * scale;
    return {
        // Figma coordinates are measured from the parent's top-left. Convert
        // that rectangle to the local position of the node's center anchor.
        x: (frame.x - parentFrame.x) * scale
            - parentWidth * parentAnchor.x
            + width / 2,
        y: parentHeight * (1 - parentAnchor.y)
            - (frame.y - parentFrame.y) * scale
            - height / 2,
    };
}
function relativeTransformPosition(spec, scale, parentTransform) {
    var _a, _b, _c, _d, _e, _f, _g, _h;
    if (spec.isRoot || !spec.intrinsicSize)
        return undefined;
    const matrix = spec.relativeTransform;
    const values = [
        (_a = matrix === null || matrix === void 0 ? void 0 : matrix[0]) === null || _a === void 0 ? void 0 : _a[0],
        (_b = matrix === null || matrix === void 0 ? void 0 : matrix[0]) === null || _b === void 0 ? void 0 : _b[1],
        (_c = matrix === null || matrix === void 0 ? void 0 : matrix[0]) === null || _c === void 0 ? void 0 : _c[2],
        (_d = matrix === null || matrix === void 0 ? void 0 : matrix[1]) === null || _d === void 0 ? void 0 : _d[0],
        (_e = matrix === null || matrix === void 0 ? void 0 : matrix[1]) === null || _e === void 0 ? void 0 : _e[1],
        (_f = matrix === null || matrix === void 0 ? void 0 : matrix[1]) === null || _f === void 0 ? void 0 : _f[2],
    ];
    if (!values.every((value) => typeof value === 'number' && Number.isFinite(value))) {
        return undefined;
    }
    const [m00, m01, tx, m10, m11, ty] = values;
    const parentAnchor = (_g = parentTransform === null || parentTransform === void 0 ? void 0 : parentTransform.anchorPoint) !== null && _g !== void 0 ? _g : { x: 0.5, y: 0.5 };
    const parentSize = (_h = parentTransform === null || parentTransform === void 0 ? void 0 : parentTransform.contentSize) !== null && _h !== void 0 ? _h : {};
    const parentWidth = Number(parentSize.width);
    const parentHeight = Number(parentSize.height);
    if (!Number.isFinite(parentWidth) || !Number.isFinite(parentHeight)) {
        return undefined;
    }
    // Figma relativeTransform is top-left based. Transform the unrotated local
    // center, then convert the parent's downward Y axis to Cocos upward Y.
    const centerX = tx + m00 * spec.intrinsicSize.width / 2
        + m01 * spec.intrinsicSize.height / 2;
    const centerY = ty + m10 * spec.intrinsicSize.width / 2
        + m11 * spec.intrinsicSize.height / 2;
    return {
        x: centerX * scale - parentWidth * parentAnchor.x,
        y: parentHeight * (1 - parentAnchor.y) - centerY * scale,
    };
}
function importedDimension(value) {
    return Math.round((value + Number.EPSILON) * 100) / 100;
}
function setImportedContentSize(transform, width, height) {
    // Round only at the UITransform write boundary, after scale/layout math.
    // Do not lock sizes recalculated later by Label or other runtime components.
    transform === null || transform === void 0 ? void 0 : transform.setContentSize(importedDimension(width), importedDimension(height));
}
// Both coordinate paths resolve the original frame center. Move the pivot in
// parent space once, using the same local dimensions written to UITransform.
// A previous import or a font reflow must never become the new reference size.
function positionFromCenter(node, transform, center, spec, scale, Vec3) {
    var _a, _b, _c, _d, _e, _f, _g;
    const anchor = transform.anchorPoint;
    if (anchor && (anchor.x !== 0.5 || anchor.y !== 0.5)) {
        const size = (_a = spec.intrinsicSize) !== null && _a !== void 0 ? _a : spec.frame;
        const x = importedDimension(Math.max(0, size.width * scale)) * (anchor.x - 0.5) * ((_c = (_b = node.scale) === null || _b === void 0 ? void 0 : _b.x) !== null && _c !== void 0 ? _c : 1);
        const y = importedDimension(Math.max(0, size.height * scale)) * (anchor.y - 0.5) * ((_e = (_d = node.scale) === null || _d === void 0 ? void 0 : _d.y) !== null && _e !== void 0 ? _e : 1);
        const radians = spec.rotation * Math.PI / 180;
        center.x += x * Math.cos(radians) - y * Math.sin(radians);
        center.y += x * Math.sin(radians) + y * Math.cos(radians);
    }
    node.setPosition(new Vec3(center.x, center.y, (_g = (_f = node.position) === null || _f === void 0 ? void 0 : _f.z) !== null && _g !== void 0 ? _g : 0));
}
function configureGeometry(node, spec, scale, cc, text) {
    var _a, _b, _c, _d;
    const { UITransform, Vec3 } = cc;
    const transform = (_a = node.getComponent(UITransform)) !== null && _a !== void 0 ? _a : node.addComponent(UITransform);
    const keepAnchor = (spec.prefabFitToFrame && spec.prefab)
        || (spec.action === 'transform' && (node.getComponent(cc.Label) || node.getComponent(cc.RichText)));
    if (!keepAnchor) {
        if (text)
            transform.setAnchorPoint(TEXT_ANCHOR_X[text.horizontal], TEXT_ANCHOR_Y[text.vertical]);
        else
            transform.setAnchorPoint(0.5, 0.5);
    }
    const size = (_b = spec.intrinsicSize) !== null && _b !== void 0 ? _b : spec.frame;
    setImportedContentSize(transform, Math.max(0, size.width * scale), Math.max(0, size.height * scale));
    const parentTransform = (_c = node.parent) === null || _c === void 0 ? void 0 : _c.getComponent(UITransform);
    const position = spec.isRoot
        ? { x: 0, y: 0 }
        : (_d = relativeTransformPosition(spec, scale, parentTransform)) !== null && _d !== void 0 ? _d : framePosition(spec.frame, spec.parentFrame, scale, parentTransform);
    positionFromCenter(node, transform, position, spec, scale, Vec3);
    node.setRotationFromEuler(0, 0, spec.rotation);
    node.active = spec.visible;
    return transform;
}
function visiblePaint(paints) {
    return paints.find((paint) => { var _a; return paint.visible !== false && ((_a = paint.opacity) !== null && _a !== void 0 ? _a : 1) > 0; });
}
function visibleSolidPaint(paints) {
    return paints.find((paint) => {
        var _a, _b, _c;
        return paint.type === 'SOLID'
            && paint.visible !== false
            && ((_a = paint.opacity) !== null && _a !== void 0 ? _a : 1) > 0
            && Boolean(paint.color)
            && ((_c = (_b = paint.color) === null || _b === void 0 ? void 0 : _b.a) !== null && _c !== void 0 ? _c : 1) > 0;
    });
}
function firstTextFill(paints) {
    // Figma's paint array is back-to-front: the panel's top fill is last.
    // Native text keeps the first usable solid in panel order, without mixing
    // stacked fills or changing the source order used by other renderers.
    return visibleSolidPaint([...paints].reverse());
}
function labelOutlineWidth(weight, scale) {
    return Math.round((Math.max(1, weight * scale) + Number.EPSILON) * 100) / 100;
}
function normalizeLabelText(characters) {
    return (characters !== null && characters !== void 0 ? characters : '')
        .replace(/\r\n/g, '\n')
        .replace(/[\r\u2028\u2029]/g, '\n');
}
const TEXT_ANCHOR_X = { LEFT: 0, CENTER: 0.5, RIGHT: 1 };
const TEXT_ANCHOR_Y = { TOP: 1, CENTER: 0.5, BOTTOM: 0 };
/** Resolve alignment once for both the renderer and its UITransform. */
function textPlacement(spec) {
    var _a;
    if (spec.action !== 'generate' || spec.sprite || spec.prefab)
        return;
    const rich = spec.kind === 'richText';
    if (!rich && spec.kind !== 'label' && spec.figmaType !== 'TEXT')
        return;
    const { textAutoResize, textAlignHorizontal, textAlignVertical } = (_a = spec.textStyle) !== null && _a !== void 0 ? _a : {};
    // Figma NONE is a fixed-width box. Auto-width Labels always center vertically.
    const wrap = textAutoResize === 'HEIGHT' || textAutoResize === 'NONE';
    return {
        rich, wrap,
        horizontal: textAlignHorizontal === 'RIGHT' || textAlignHorizontal === 'CENTER'
            ? textAlignHorizontal : 'LEFT',
        vertical: !rich && !wrap ? 'CENTER'
            : textAlignVertical === 'BOTTOM' || textAlignVertical === 'CENTER' ? textAlignVertical : 'TOP',
    };
}
function applyTextSize(component, value) {
    const fontSize = typeof value === 'number' && Number.isFinite(value) ? value : 16;
    // Round once to Figma's displayed size. Keep the full 1.5× result for fractional sizes.
    const hundredths = Math.round((fontSize + Number.EPSILON) * 100);
    component.fontSize = hundredths / 100;
    component.lineHeight = (hundredths * 1.5) / 100;
}
function configureLabel(node, spec, scale, cc, text) {
    var _a, _b, _c, _d, _e;
    const { Label } = cc;
    const label = (_a = node.getComponent(Label)) !== null && _a !== void 0 ? _a : node.addComponent(Label);
    const style = (_b = spec.textStyle) !== null && _b !== void 0 ? _b : {};
    const characters = normalizeLabelText(spec.characters);
    applyTextSize(label, style.fontSize);
    label.spacingX = ((_c = style.letterSpacing) !== null && _c !== void 0 ? _c : 0) * scale;
    label.overflow = text.wrap ? Label.Overflow.RESIZE_HEIGHT : Label.Overflow.NONE;
    label.enableWrapText = text.wrap;
    label.horizontalAlign = Label.HorizontalAlign[text.horizontal];
    label.verticalAlign = Label.VerticalAlign[text.vertical];
    label.string = characters;
    label.enableOutline = false;
    label.color = toColor(cc.Color, { r: 1, g: 1, b: 1, a: 1 });
    const fill = firstTextFill(spec.fills);
    if (fill === null || fill === void 0 ? void 0 : fill.color) {
        label.color = toColor(cc.Color, fill.color, (_d = fill.opacity) !== null && _d !== void 0 ? _d : 1);
    }
    const stroke = visiblePaint(spec.strokes);
    if ((stroke === null || stroke === void 0 ? void 0 : stroke.color) && spec.strokeWeight > 0) {
        label.enableOutline = true;
        label.outlineColor = toColor(cc.Color, stroke.color, (_e = stroke.opacity) !== null && _e !== void 0 ? _e : 1);
        label.outlineWidth = labelOutlineWidth(spec.strokeWeight, scale);
    }
}
function configureRichText(node, spec, scale, cc, text) {
    var _a, _b, _c, _d;
    const { RichText } = cc;
    const richText = (_a = node.getComponent(RichText)) !== null && _a !== void 0 ? _a : node.addComponent(RichText);
    const style = (_b = spec.textStyle) !== null && _b !== void 0 ? _b : {};
    richText.string = normalizeLabelText(spec.characters);
    applyTextSize(richText, style.fontSize);
    richText.maxWidth = Math.max(0, spec.frame.width * scale);
    richText.handleTouchEvent = false;
    richText.horizontalAlign = RichText.HorizontalAlign[text.horizontal];
    richText.verticalAlign = RichText.VerticalAlign[text.vertical];
    richText.fontFamily = (_c = style.fontFamily) !== null && _c !== void 0 ? _c : '';
    richText.useSystemFont = !spec.fontUuid;
    richText.fontColor = toColor(cc.Color, { r: 1, g: 1, b: 1, a: 1 });
    const fill = firstTextFill(spec.fills);
    if (fill === null || fill === void 0 ? void 0 : fill.color) {
        richText.fontColor = toColor(cc.Color, fill.color, (_d = fill.opacity) !== null && _d !== void 0 ? _d : 1);
    }
}
function loadAsset(assetManager, uuid) {
    return new Promise((resolve, reject) => {
        assetManager.loadAny({ uuid }, (error, asset) => {
            if (error) {
                reject(error);
                return;
            }
            resolve(asset);
        });
    });
}
async function prefabSourceGeometry(cc, uuid) {
    const asset = await loadAsset(cc.assetManager, uuid);
    const root = asset === null || asset === void 0 ? void 0 : asset.data;
    if (!(root === null || root === void 0 ? void 0 : root.scale))
        throw new Error('源 Prefab 根节点缺少可读取的 Scale');
    // Node.scale exposes an internal Vec3. Copy its numbers; never mutate the shared asset.
    return { scale: { x: root.scale.x, y: root.scale.y, z: root.scale.z } };
}
async function configureSprite(node, spec, scale, cc, targetFrame = spec.frame) {
    var _a, _b, _c, _d, _e, _f, _g, _h;
    if (!spec.sprite) {
        return;
    }
    const { Sprite, UITransform, assetManager } = cc;
    const sprite = (_a = node.getComponent(Sprite)) !== null && _a !== void 0 ? _a : node.addComponent(Sprite);
    // Reset on every import: color belongs to this Sprite, never its shared
    // SpriteFrame/texture. Node opacity is applied independently by UIOpacity.
    sprite.color = toColor(cc.Color, (_b = spec.sprite.tint) !== null && _b !== void 0 ? _b : { r: 1, g: 1, b: 1, a: 1 });
    const transform = node.getComponent(UITransform);
    const targetWidth = Math.max(0, targetFrame.width * scale);
    const targetHeight = Math.max(0, targetFrame.height * scale);
    // Keep assignment deterministic: a new Sprite may default to TRIMMED and
    // immediately rewrite UITransform when its SpriteFrame is assigned.
    sprite.sizeMode = Sprite.SizeMode.CUSTOM;
    const spriteFrame = await loadAsset(assetManager, spec.sprite.uuid);
    sprite.spriteFrame = spriteFrame;
    const sliced = spec.sprite.sliced || (!spec.sprite.sliceFallback
        && [spriteFrame.insetLeft, spriteFrame.insetRight, spriteFrame.insetTop, spriteFrame.insetBottom]
            .some((value) => Number.isFinite(value) && value > 0));
    sprite.type = spec.sprite.tiled
        ? Sprite.Type.TILED
        : sliced
            ? Sprite.Type.SLICED
            : Sprite.Type.SIMPLE;
    if (!sliced && !spec.sprite.tiled) {
        sprite.sizeMode = Sprite.SizeMode.TRIMMED;
        const trimmedWidth = Number((_c = transform === null || transform === void 0 ? void 0 : transform.contentSize) === null || _c === void 0 ? void 0 : _c.width);
        const trimmedHeight = Number((_d = transform === null || transform === void 0 ? void 0 : transform.contentSize) === null || _d === void 0 ? void 0 : _d.height);
        const rawWidth = Number((_f = (_e = spriteFrame === null || spriteFrame === void 0 ? void 0 : spriteFrame.originalSize) === null || _e === void 0 ? void 0 : _e.width) !== null && _f !== void 0 ? _f : spriteFrame === null || spriteFrame === void 0 ? void 0 : spriteFrame.width);
        const rawHeight = Number((_h = (_g = spriteFrame === null || spriteFrame === void 0 ? void 0 : spriteFrame.originalSize) === null || _g === void 0 ? void 0 : _g.height) !== null && _h !== void 0 ? _h : spriteFrame === null || spriteFrame === void 0 ? void 0 : spriteFrame.height);
        const hasValidSpriteSize = Number.isFinite(trimmedWidth)
            && Number.isFinite(trimmedHeight)
            && Number.isFinite(rawWidth)
            && Number.isFinite(rawHeight)
            && rawWidth > 0
            && rawHeight > 0;
        if (hasValidSpriteSize
            && Math.abs(rawWidth - targetWidth) <= 0.51
            && Math.abs(rawHeight - targetHeight) <= 0.51) {
            return;
        }
        if (hasValidSpriteSize) {
            const scaleX = targetWidth / rawWidth;
            const scaleY = targetHeight / rawHeight;
            if (Math.abs(scaleX - scaleY) <= 0.0001) {
                sprite.sizeMode = Sprite.SizeMode.CUSTOM;
                setImportedContentSize(transform, trimmedWidth * scaleX, trimmedHeight * scaleY);
                return;
            }
        }
    }
    // Sliced/tiled sprites and sprites resized in Figma must retain the design
    // size. Cocos represents that state as CUSTOM.
    sprite.sizeMode = Sprite.SizeMode.CUSTOM;
    setImportedContentSize(transform, targetWidth, targetHeight);
}
function requiresTiledMask(spec) {
    return (0, mask_policy_1.shouldGenerateMask)(spec, 'tiled-helper').shouldMask;
}
function nativeTileScale(spec) {
    var _a;
    const scale = (_a = spec.sprite) === null || _a === void 0 ? void 0 : _a.tileScale;
    return typeof scale === 'number' && Number.isFinite(scale) && scale > 0
        ? scale
        : 1;
}
function usesTiledSpriteHelper(spec) {
    var _a;
    return Boolean((_a = spec.sprite) === null || _a === void 0 ? void 0 : _a.tiled)
        && (requiresTiledMask(spec) || Math.abs(nativeTileScale(spec) - 1) > 1e-6);
}
function usesOverflowSpriteHelper(spec) {
    var _a, _b, _c;
    return Boolean((_a = spec.sprite) === null || _a === void 0 ? void 0 : _a.renderFrame)
        && !((_b = spec.sprite) === null || _b === void 0 ? void 0 : _b.sliced)
        && !((_c = spec.sprite) === null || _c === void 0 ? void 0 : _c.tiled);
}
async function configureOverflowSpriteHelper(node, spec, scale, cc, guard) {
    var _a, _b;
    const renderFrame = (_a = spec.sprite) === null || _a === void 0 ? void 0 : _a.renderFrame;
    if (!renderFrame) {
        throw new Error(`超边界 PNG 节点“${spec.name}”缺少渲染边界。`);
    }
    let helper = node.getChildByName(OVERFLOW_SPRITE_NODE_NAME);
    if (guard && helper) {
        assertOwnedHelperSubtree(helper, guard);
    }
    if (!helper) {
        helper = new cc.Node(OVERFLOW_SPRITE_NODE_NAME);
        node.addChild(helper);
    }
    helper.name = OVERFLOW_SPRITE_NODE_NAME;
    helper.layer = node.layer;
    helper.active = true;
    const transform = (_b = helper.getComponent(cc.UITransform)) !== null && _b !== void 0 ? _b : helper.addComponent(cc.UITransform);
    transform.setAnchorPoint(0.5, 0.5);
    setImportedContentSize(transform, Math.max(0, renderFrame.width * scale), Math.max(0, renderFrame.height * scale));
    await configureSprite(helper, spec, scale, cc, renderFrame);
    const geometryCenterX = spec.frame.x + spec.frame.width / 2;
    const geometryCenterY = spec.frame.y + spec.frame.height / 2;
    const renderCenterX = renderFrame.x + renderFrame.width / 2;
    const renderCenterY = renderFrame.y + renderFrame.height / 2;
    // Figma page Y points downward while Cocos UI Y points upward.
    const worldDeltaX = (renderCenterX - geometryCenterX) * scale;
    const worldDeltaY = -(renderCenterY - geometryCenterY) * scale;
    const worldRotation = Number.isFinite(spec.worldRotation)
        ? Number(spec.worldRotation)
        : spec.rotation;
    const radians = worldRotation * Math.PI / 180;
    const cosine = Math.cos(radians);
    const sine = Math.sin(radians);
    // The exported PNG is already rasterized in Figma page axes. Counteract
    // the logical shell's accumulated rotation and express the visual-center
    // offset back in that shell's local coordinate system.
    const localX = cosine * worldDeltaX + sine * worldDeltaY;
    const localY = -sine * worldDeltaX + cosine * worldDeltaY;
    helper.setPosition(new cc.Vec3(localX, localY, 0));
    helper.setRotationFromEuler(0, 0, -worldRotation);
    helper.setScale(new cc.Vec3(1, 1, 1));
    helper.setSiblingIndex(0);
}
async function configureTiledSpriteHelper(node, spec, scale, cc, guard) {
    var _a, _b, _c;
    const needsMask = requiresTiledMask(spec);
    let tiledMask = node.getChildByName(TILED_MASK_NODE_NAME);
    let tiledSprite = (_a = tiledMask === null || tiledMask === void 0 ? void 0 : tiledMask.getChildByName(TILED_SPRITE_NODE_NAME)) !== null && _a !== void 0 ? _a : node.getChildByName(TILED_SPRITE_NODE_NAME);
    if (guard) {
        if (tiledMask) {
            assertOwnedHelperSubtree(tiledMask, guard);
        }
        if (tiledSprite) {
            assertOwnedHelperSubtree(tiledSprite, guard);
        }
    }
    if (needsMask) {
        if (!tiledMask) {
            tiledMask = new cc.Node(TILED_MASK_NODE_NAME);
            node.addChild(tiledMask);
        }
        tiledMask.name = TILED_MASK_NODE_NAME;
        tiledMask.layer = node.layer;
        tiledMask.active = true;
        const maskTransform = (_b = tiledMask.getComponent(cc.UITransform)) !== null && _b !== void 0 ? _b : tiledMask.addComponent(cc.UITransform);
        maskTransform.setAnchorPoint(0.5, 0.5);
        setImportedContentSize(maskTransform, Math.max(0, spec.frame.width * scale), Math.max(0, spec.frame.height * scale));
        tiledMask.setPosition(new cc.Vec3(0, 0, 0));
        tiledMask.setRotationFromEuler(0, 0, 0);
        tiledMask.setScale(new cc.Vec3(1, 1, 1));
        configureTiledEllipseMask(tiledMask, spec, cc, guard);
        tiledMask.setSiblingIndex(0);
    }
    else if (tiledMask) {
        for (const child of [...tiledMask.children]) {
            setParentKeepingWorld(child, node);
        }
        tiledMask.removeFromParent();
        tiledMask.destroy();
        tiledMask = null;
    }
    const spriteParent = tiledMask !== null && tiledMask !== void 0 ? tiledMask : node;
    if (!tiledSprite) {
        tiledSprite = new cc.Node(TILED_SPRITE_NODE_NAME);
        spriteParent.addChild(tiledSprite);
    }
    else if (tiledSprite.parent !== spriteParent) {
        tiledSprite.parent = spriteParent;
    }
    tiledSprite.name = TILED_SPRITE_NODE_NAME;
    tiledSprite.layer = node.layer;
    tiledSprite.active = true;
    await configureSprite(tiledSprite, spec, scale, cc);
    const tileScale = nativeTileScale(spec);
    const transform = (_c = tiledSprite.getComponent(cc.UITransform)) !== null && _c !== void 0 ? _c : tiledSprite.addComponent(cc.UITransform);
    transform.setAnchorPoint(0.5, 0.5);
    setImportedContentSize(transform, Math.max(0, spec.frame.width * scale / tileScale), Math.max(0, spec.frame.height * scale / tileScale));
    tiledSprite.setPosition(new cc.Vec3(0, 0, 0));
    tiledSprite.setRotationFromEuler(0, 0, 0);
    tiledSprite.setScale(new cc.Vec3(tileScale, tileScale, 1));
    tiledSprite.setSiblingIndex(0);
}
function configureOpacity(node, spec, cc) {
    var _a;
    if (spec.opacity >= 0.999) {
        return;
    }
    const opacity = (_a = node.getComponent(cc.UIOpacity)) !== null && _a !== void 0 ? _a : node.addComponent(cc.UIOpacity);
    opacity.opacity = Math.round(Math.max(0, Math.min(1, spec.opacity)) * 255);
}
function configureLayout(node, spec, scale, cc) {
    var _a, _b, _c;
    const mode = (_a = spec.layout) === null || _a === void 0 ? void 0 : _a.mode;
    if (!mode || mode === 'NONE') {
        return;
    }
    const { Layout, Size } = cc;
    const layout = (_b = node.getComponent(Layout)) !== null && _b !== void 0 ? _b : node.addComponent(Layout);
    layout.type = mode === 'HORIZONTAL'
        ? Layout.Type.HORIZONTAL
        : mode === 'VERTICAL'
            ? Layout.Type.VERTICAL
            : Layout.Type.GRID;
    if (mode === 'GRID') {
        layout.startAxis = ((_c = spec.layout) === null || _c === void 0 ? void 0 : _c.sourceMode) === 'VERTICAL'
            ? Layout.AxisDirection.VERTICAL
            : Layout.AxisDirection.HORIZONTAL;
    }
    layout.resizeMode = Layout.ResizeMode.NONE;
    layout.paddingLeft = spec.layout.paddingLeft * scale;
    layout.paddingRight = spec.layout.paddingRight * scale;
    layout.paddingTop = spec.layout.paddingTop * scale;
    layout.paddingBottom = spec.layout.paddingBottom * scale;
    layout.spacingX = spec.layout.itemSpacing * scale;
    layout.spacingY = (mode === 'GRID' ? spec.layout.counterSpacing : spec.layout.itemSpacing) * scale;
    const activeChildren = spec.children.filter((child) => child.visible);
    if (mode === 'HORIZONTAL' && activeChildren.length) {
        const childrenWidth = activeChildren.reduce((total, child) => total + child.frame.width * scale, 0);
        const innerWidth = spec.frame.width * scale - layout.paddingLeft - layout.paddingRight;
        if (spec.layout.primaryAlign === 'SPACE_BETWEEN' && activeChildren.length > 1) {
            layout.spacingX = Math.max(0, (innerWidth - childrenWidth) / (activeChildren.length - 1));
        }
        else {
            const used = childrenWidth + layout.spacingX * Math.max(0, activeChildren.length - 1);
            const remaining = Math.max(0, innerWidth - used);
            if (spec.layout.primaryAlign === 'CENTER') {
                layout.paddingLeft += remaining / 2;
            }
            else if (spec.layout.primaryAlign === 'MAX') {
                layout.paddingLeft += remaining;
            }
        }
    }
    else if (mode === 'VERTICAL' && activeChildren.length) {
        const childrenHeight = activeChildren.reduce((total, child) => total + child.frame.height * scale, 0);
        const innerHeight = spec.frame.height * scale - layout.paddingTop - layout.paddingBottom;
        if (spec.layout.primaryAlign === 'SPACE_BETWEEN' && activeChildren.length > 1) {
            layout.spacingY = Math.max(0, (innerHeight - childrenHeight) / (activeChildren.length - 1));
        }
        else {
            const used = childrenHeight + layout.spacingY * Math.max(0, activeChildren.length - 1);
            const remaining = Math.max(0, innerHeight - used);
            if (spec.layout.primaryAlign === 'CENTER') {
                layout.paddingTop += remaining / 2;
            }
            else if (spec.layout.primaryAlign === 'MAX') {
                layout.paddingTop += remaining;
            }
        }
    }
    if (mode === 'GRID' && spec.children.length) {
        layout.cellSize = new Size(Math.max(...spec.children.map((child) => child.frame.width)) * scale, Math.max(...spec.children.map((child) => child.frame.height)) * scale);
    }
}
function applyCounterAlignment(parent, spec, nodeMap, scale, cc) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j;
    const mode = (_a = spec.layout) === null || _a === void 0 ? void 0 : _a.mode;
    const alignment = (_b = spec.layout) === null || _b === void 0 ? void 0 : _b.counterAlign;
    if (!mode || !alignment || !['HORIZONTAL', 'VERTICAL'].includes(mode)) {
        return;
    }
    const parentTransform = parent.getComponent(cc.UITransform);
    const parentWidth = Number((_c = parentTransform === null || parentTransform === void 0 ? void 0 : parentTransform.contentSize) === null || _c === void 0 ? void 0 : _c.width) > 0
        ? Number(parentTransform.contentSize.width)
        : spec.frame.width * scale;
    const parentHeight = Number((_d = parentTransform === null || parentTransform === void 0 ? void 0 : parentTransform.contentSize) === null || _d === void 0 ? void 0 : _d.height) > 0
        ? Number(parentTransform.contentSize.height)
        : spec.frame.height * scale;
    const layoutWidth = spec.frame.width * scale;
    const layoutHeight = spec.frame.height * scale;
    const left = spec.layout.paddingLeft * scale;
    const right = spec.layout.paddingRight * scale;
    const top = spec.layout.paddingTop * scale;
    const bottom = spec.layout.paddingBottom * scale;
    const parentAnchor = (_e = parentTransform === null || parentTransform === void 0 ? void 0 : parentTransform.anchorPoint) !== null && _e !== void 0 ? _e : { x: 0.5, y: 0.5 };
    for (const childSpec of spec.children) {
        const uuid = nodeMap[childSpec.figmaId];
        const child = uuid ? findByUuid(parent, uuid) : null;
        const transform = child === null || child === void 0 ? void 0 : child.getComponent(cc.UITransform);
        if (!child || !transform) {
            continue;
        }
        const position = child.position.clone();
        if (mode === 'HORIZONTAL') {
            const available = Math.max(0, layoutHeight - top - bottom);
            let topOffset = top;
            if (alignment === 'CENTER') {
                topOffset = top + (available - transform.height) / 2;
            }
            else if (alignment === 'MAX') {
                topOffset = layoutHeight - bottom - transform.height;
            }
            else {
                if (alignment === 'STRETCH') {
                    setImportedContentSize(transform, transform.width, available);
                }
            }
            position.y = parentHeight * (1 - parentAnchor.y)
                - topOffset
                - transform.height * (1 - ((_g = (_f = transform.anchorPoint) === null || _f === void 0 ? void 0 : _f.y) !== null && _g !== void 0 ? _g : 0.5));
        }
        else {
            const available = Math.max(0, layoutWidth - left - right);
            let leftOffset = left;
            if (alignment === 'CENTER') {
                leftOffset = left + (available - transform.width) / 2;
            }
            else if (alignment === 'MAX') {
                leftOffset = layoutWidth - right - transform.width;
            }
            else {
                if (alignment === 'STRETCH') {
                    setImportedContentSize(transform, available, transform.height);
                }
            }
            position.x = leftOffset
                - parentWidth * parentAnchor.x
                + transform.width * ((_j = (_h = transform.anchorPoint) === null || _h === void 0 ? void 0 : _h.x) !== null && _j !== void 0 ? _j : 0.5);
        }
        child.setPosition(position);
    }
}
function logMaskDecision(spec, target = 'node') {
    console.log('[Figma Importer Mask 决策]', JSON.stringify({
        figmaId: spec.figmaId,
        nodeName: spec.name,
        target,
        ...(0, mask_policy_1.shouldGenerateMask)(spec, target),
    }));
}
function assertMaskComponentsOwned(node, cc, guard) {
    for (const type of [cc.Mask, cc.Graphics]) {
        const component = node.getComponent(type);
        if (!component)
            continue;
        if (guard) {
            assertOwnedGeneratedComponent(component, guard, node.name);
        }
        else if (!sessionMaskComponents.has(component)) {
            throw new Error(`节点“${node.name}”上的 ${type.name} 缺少导入器归属记录，已停止更新以保护手工组件；请使用带同步记录的 Prefab 或导入为新节点。`);
        }
    }
}
function configureTiledEllipseMask(node, spec, cc, guard) {
    var _a, _b, _c;
    logMaskDecision(spec, 'tiled-helper');
    assertMaskComponentsOwned(node, cc, guard);
    // Provision Graphics even for inactive nodes so ownership is captured now,
    // not lost when Mask.onLoad creates its renderer on a later activation.
    const graphics = (_a = node.getComponent(cc.Graphics)) !== null && _a !== void 0 ? _a : node.addComponent(cc.Graphics);
    sessionMaskComponents.add(graphics);
    graphics.enabled = true;
    // Mask owns the drawing: clearing here would erase a reused mask when the
    // type stays unchanged (its public setter does not redraw identical types).
    const mask = (_b = node.getComponent(cc.Mask)) !== null && _b !== void 0 ? _b : node.addComponent(cc.Mask);
    sessionMaskComponents.add(mask);
    (0, mask_policy_1.setMaskShapeSafely)(mask, (_c = cc.Mask.Type.GRAPHICS_ELLIPSE) !== null && _c !== void 0 ? _c : cc.Mask.Type.ELLIPSE);
}
function hasButtonAncestor(node, cc) {
    for (let parent = node.parent; parent; parent = parent.parent) {
        if (parent.getComponent(cc.Button))
            return true;
    }
    return false;
}
function configureButton(node, spec, cc) {
    var _a;
    if (spec.kind === 'button' && !hasButtonAncestor(node, cc)) {
        const button = (_a = node.getComponent(cc.Button)) !== null && _a !== void 0 ? _a : node.addComponent(cc.Button);
        button.target = node;
        button.transition = cc.Button.Transition.SCALE;
        button.zoomScale = 1.15;
        button.duration = 0.1;
    }
}
function countSpecs(specs) {
    return specs.reduce((total, spec) => total + 1 + countSpecs(spec.children), 0);
}
function centerInCanvas(node, canvas, spec, scale, cc) {
    var _a, _b, _c, _d, _e;
    const { UITransform, Vec3 } = cc;
    const nodeTransform = node.getComponent(UITransform);
    const canvasTransform = canvas === null || canvas === void 0 ? void 0 : canvas.getComponent(UITransform);
    if (!nodeTransform || !canvasTransform) {
        return;
    }
    const canvasSize = (_a = canvasTransform.contentSize) !== null && _a !== void 0 ? _a : {
        width: canvasTransform.width,
        height: canvasTransform.height,
    };
    const width = Number(canvasSize === null || canvasSize === void 0 ? void 0 : canvasSize.width) > 0 ? Number(canvasSize.width) : 640;
    const height = Number(canvasSize === null || canvasSize === void 0 ? void 0 : canvasSize.height) > 0 ? Number(canvasSize.height) : 1136;
    const canvasAnchor = (_b = canvasTransform.anchorPoint) !== null && _b !== void 0 ? _b : { x: 0.5, y: 0.5 };
    if (!spec.prefab && (node.getComponent(cc.Label) || node.getComponent(cc.RichText))) {
        positionFromCenter(node, nodeTransform, {
            x: width * (0.5 - canvasAnchor.x),
            y: height * (0.5 - canvasAnchor.y),
        }, spec, scale, Vec3);
        return;
    }
    const nodeAnchor = (_c = nodeTransform.anchorPoint) !== null && _c !== void 0 ? _c : { x: 0.5, y: 0.5 };
    const x = width * (0.5 - canvasAnchor.x)
        - nodeTransform.width * (0.5 - nodeAnchor.x);
    const y = height * (0.5 - canvasAnchor.y)
        - nodeTransform.height * (0.5 - nodeAnchor.y);
    node.setPosition(new Vec3(x, y, (_e = (_d = node.position) === null || _d === void 0 ? void 0 : _d.z) !== null && _e !== void 0 ? _e : 0));
}
function nodeComponents(node) {
    var _a;
    const value = (_a = node === null || node === void 0 ? void 0 : node.components) !== null && _a !== void 0 ? _a : node === null || node === void 0 ? void 0 : node._components;
    return Array.isArray(value) ? value : [];
}
function reorderFigmaChildren(parent, orderedNodes) {
    var _a;
    const desired = [...new Set(orderedNodes.filter(Boolean))];
    if (!desired.length || typeof ((_a = desired[0]) === null || _a === void 0 ? void 0 : _a.setSiblingIndex) !== 'function') {
        return;
    }
    // Figma-owned children are kept in Figma order. User-authored children are
    // never reordered against one another; they follow the managed block.
    desired.forEach((node, index) => node.setSiblingIndex(index));
}
function removeStalePrefabNodes(prefabRoot, previousNodeFileIds, previousHelperFileIds, previousComponentFileIds, retainedNodeFileIds, directNodes) {
    const index = prefabFileIdIndex(prefabRoot, undefined, directNodes);
    const stale = new Map();
    for (const fileId of previousNodeFileIds) {
        if (fileId === nodePrefabFileId(prefabRoot) || retainedNodeFileIds.has(fileId)) {
            continue;
        }
        const node = index.get(fileId);
        if (node) {
            stale.set(fileId, node);
        }
    }
    const staleIds = new Set(stale.keys());
    const assertRemovable = (node) => {
        for (const component of nodeComponents(node)) {
            const componentFileId = componentPrefabFileId(component);
            if (!componentFileId || !previousComponentFileIds.has(componentFileId)) {
                throw new Error(`待删除的 Figma 节点“${node.name}”含有手工组件，已停止同步以防止数据丢失。`);
            }
        }
        for (const child of node.children) {
            const id = nodePrefabFileId(child);
            if (id && previousHelperFileIds.has(id) && !(0, prefab_instance_1.nativePrefabIdentity)(child)) {
                assertRemovable(child);
            }
        }
    };
    for (const node of stale.values()) {
        if (!directNodes.has(node))
            assertRemovable(node);
    }
    const salvageManualDescendants = (container, survivorParent) => {
        var _a;
        if (directNodes.has(container))
            return;
        (0, prefab_instance_1.removeOwnedPrefabAttachment)(container);
        for (const child of [...container.children]) {
            const childFileId = directNodes.has(child) ? (_a = (0, prefab_instance_1.nativePrefabIdentity)(child)) === null || _a === void 0 ? void 0 : _a.instanceFileId : nodePrefabFileId(child);
            if (childFileId
                && (previousNodeFileIds.has(childFileId) || previousHelperFileIds.has(childFileId))) {
                salvageManualDescendants(child, survivorParent);
            }
            else {
                setParentKeepingWorld(child, survivorParent);
            }
        }
    };
    for (const [fileId, node] of stale) {
        let ancestor = node.parent;
        let nestedUnderStale = false;
        while (ancestor && ancestor !== prefabRoot.parent) {
            const ancestorFileId = nodePrefabFileId(ancestor);
            if (ancestorFileId && staleIds.has(ancestorFileId)) {
                nestedUnderStale = true;
                break;
            }
            ancestor = ancestor.parent;
        }
        if (nestedUnderStale || !node.parent) {
            continue;
        }
        const survivorParent = node.parent;
        salvageManualDescendants(node, survivorParent);
        node.active = false;
        node.removeFromParent();
        node.destroy();
        stale.delete(fileId);
    }
}
function capturePrefabSync(prefabRoot, nodeMap, previous, preexistingNodeUuids, preexistingComponents, generatedClasses, cc, directNodes) {
    const previousComponents = new Set(previous.managedComponentFileIds);
    const previousHelpers = new Set(previous.managedHelperFileIds);
    const nodeFileIds = {};
    const managedNodes = new Set();
    const managedComponents = new Set();
    const managedHelpers = new Set();
    const managedHelperRuntimeUuids = new Set();
    const mappedUuids = new Set(Object.values(nodeMap));
    const managedRuntimeNodes = new Map();
    const prefabInstances = {};
    for (const [figmaId, uuid] of Object.entries(nodeMap)) {
        if (figmaId === '__root__') {
            continue;
        }
        const node = findByUuid(prefabRoot, uuid);
        if (!node) {
            throw new Error(`Prefab 同步结果缺少 Figma 节点：${figmaId}`);
        }
        if (directNodes.has(node)) {
            const direct = (0, prefab_instance_1.nativePrefabIdentity)(node);
            if (!direct)
                throw new Error('公共 List 预制体的原生链接已丢失，已停止同步。');
            nodeFileIds[figmaId] = direct.instanceFileId;
            managedNodes.add(direct.instanceFileId);
            prefabInstances[direct.instanceFileId] = { ...direct, direct: true };
            continue;
        }
        const fileId = ensureNodePrefabInfo(node, prefabRoot, cc);
        nodeFileIds[figmaId] = fileId;
        managedNodes.add(fileId);
        managedRuntimeNodes.set(node.uuid, node);
        const attachment = (0, prefab_instance_1.ownedPrefabAttachment)(node);
        if (attachment) {
            (0, prefab_instance_1.rememberPrefabAttachment)(node, attachment);
            prefabInstances[fileId] = { ...attachment };
        }
    }
    const managedComponentTypes = new Set([cc.UITransform, ...generatedClasses]);
    for (const node of managedRuntimeNodes.values()) {
        for (const component of nodeComponents(node)) {
            if (!managedComponentTypes.has(component.constructor)) {
                continue;
            }
            const existingFileId = componentPrefabFileId(component);
            if (preexistingComponents.has(component)
                && (!existingFileId || !previousComponents.has(existingFileId))) {
                continue;
            }
            managedComponents.add(ensureComponentPrefabInfo(component, cc));
        }
    }
    walkNodes(prefabRoot, (node) => {
        if ((0, prefab_instance_1.isInsideNestedPrefab)(node, prefabRoot))
            return;
        if (mappedUuids.has(node.uuid) || node === prefabRoot) {
            return;
        }
        const parent = node.parent;
        const existingFileId = nodePrefabFileId(node);
        // A transform-only update must retain ownership even after a helper rename.
        const knownHelper = Boolean(existingFileId && previousHelpers.has(existingFileId));
        if (!parent
            || (!mappedUuids.has(parent.uuid) && !managedHelperRuntimeUuids.has(parent.uuid))
            || (!knownHelper && !isGeneratedHelperNode(node, parent, cc))) {
            return;
        }
        if (preexistingNodeUuids.has(node.uuid) && !knownHelper) {
            throw new Error(`节点“${parent.name}”下存在与导入辅助节点同名的手工节点“${node.name}”，已停止同步。`);
        }
        const fileId = ensureNodePrefabInfo(node, prefabRoot, cc);
        managedHelpers.add(fileId);
        managedHelperRuntimeUuids.add(node.uuid);
        for (const component of nodeComponents(node)) {
            const componentFileId = componentPrefabFileId(component);
            if (preexistingComponents.has(component)
                && (!componentFileId || !previousComponents.has(componentFileId))) {
                continue;
            }
            managedComponents.add(ensureComponentPrefabInfo(component, cc));
        }
    });
    return {
        nodeFileIds,
        managedNodeFileIds: [...managedNodes],
        managedComponentFileIds: [...managedComponents],
        managedHelperFileIds: [...managedHelpers],
        ...(Object.keys(prefabInstances).length ? { prefabInstances } : {}),
    };
}
function refreshPrefabLayouts(specs, prefabRoot, nodeMap, scale, cc) {
    const visit = (spec) => {
        var _a;
        if (spec.prefab)
            return;
        const uuid = nodeMap[spec.figmaId];
        const node = uuid ? findByUuid(prefabRoot, uuid) : null;
        if (!node) {
            return;
        }
        const layoutMode = (_a = spec.layout) === null || _a === void 0 ? void 0 : _a.mode;
        const layout = spec.action === 'generate' && layoutMode && layoutMode !== 'NONE'
            ? node.getComponent(cc.Layout)
            : null;
        layout === null || layout === void 0 ? void 0 : layout.updateLayout();
        if (layout) {
            applyCounterAlignment(node, spec, nodeMap, scale, cc);
        }
        spec.children.forEach(visit);
    };
    specs.forEach(visit);
}
function emitSceneProgress(payload, value, message) {
    try {
        Editor.Message.send(payload.packageName, 'progress', {
            phase: 'scene',
            value,
            message,
        });
    }
    catch {
        // 进度反馈不可用时不应中断场景导入。
    }
}
function load() { }
function unload() { }
let optimizationFrames = new Map();
exports.methods = {
    refreshReviewAfter: import_review_scene_1.refreshReviewAfter,
    prepareReviewRemoval: import_review_scene_1.prepareReviewRemoval,
    finishReviewRemoval: import_review_scene_1.finishReviewRemoval,
    async optimizePrefab(payload) {
        const cc = require('cc');
        if (payload.preload) {
            const frames = new Map();
            for (const patch of payload.patches) {
                if (patch.component !== 'cc.Sprite' || frames.has(String(patch.after)))
                    continue;
                const uuid = (0, uuid_1.normalizeCocosUuid)(String(patch.after));
                frames.set(String(patch.after), await loadAsset(cc.assetManager, uuid));
            }
            optimizationFrames = frames;
            return true;
        }
        const frames = optimizationFrames;
        optimizationFrames = new Map();
        const state = prefabEditingState(payload.prefabUuid, payload.rootFileId);
        if (!state.ready || !state.rootUuid || state.rootUuid !== payload.rootUuid)
            throw new Error('编辑会话已改变。');
        const root = globalThis.cce.Scene.rootNode;
        const nodes = prefabFileIdIndex(root, payload.prefabUuid);
        for (const patch of payload.patches) {
            const node = nodes.get(patch.nodeFileId);
            if (!node || node === root || (0, prefab_instance_1.isInsideNestedPrefab)(node, root) || (0, prefab_instance_1.nativePrefabIdentity)(node)) {
                throw new Error('禁止修改预制体根、嵌套实例或无法核实归属的节点。');
            }
        }
        (0, scene_1.editLivePrefab)(payload, nodes, cc, frames);
        return true;
    },
    inspectPrefabContext(payload) {
        return prefabEditingState(payload.prefabUuid, payload.rootFileId);
    },
    async importDocument(payload) {
        var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l;
        const cc = require('cc');
        const { director, Node, UITransform, Canvas, Graphics, Sprite, Label, RichText, LabelOutline, Layout, ScrollView, Mask, Button, UIOpacity, Camera, } = cc;
        const scene = director.getScene();
        if (!scene) {
            throw new Error('当前没有打开的场景。');
        }
        const roots = payload.roots.map((root) => normalizeSceneSpec(root));
        const prefabContext = payload.prefabContext;
        const directPrefabNodes = new Set();
        let prefabRoot = null;
        if (prefabContext) {
            if (roots.some((root) => root.prefabFitToFrame && root.prefab)) {
                throw new Error('公共 List 预制体可替换界面内的节点。请保留作为输出 Prefab 的 Frame 根节点。');
            }
            const state = prefabEditingState(prefabContext.prefabUuid, prefabContext.rootFileId);
            if (!state.ready) {
                throw new Error(`目标 Prefab 尚未安全打开：${(_a = state.reason) !== null && _a !== void 0 ? _a : '未知原因'}`);
            }
            prefabRoot = globalThis.cce.Scene.rootNode;
            const directRecords = new Map(Object.entries((_b = prefabContext.prefabInstances) !== null && _b !== void 0 ? _b : {})
                .filter(([, attachment]) => attachment.direct === true));
            if (directRecords.size) {
                walkNodes(prefabRoot, (node) => {
                    if (node === prefabRoot || (0, prefab_instance_1.isInsideNestedPrefab)(node.parent, prefabRoot))
                        return;
                    const identity = (0, prefab_instance_1.nativePrefabIdentity)(node);
                    const expected = identity && directRecords.get(identity.instanceFileId);
                    if (expected && identity && (0, uuid_1.normalizeCocosUuid)(expected.assetUuid) === identity.assetUuid) {
                        directPrefabNodes.add(node);
                    }
                });
            }
            const fileIdIndex = prefabFileIdIndex(prefabRoot, prefabContext.prefabUuid, directPrefabNodes);
            for (const [carrierId, attachment] of Object.entries((_c = prefabContext.prefabInstances) !== null && _c !== void 0 ? _c : {})) {
                const carrier = fileIdIndex.get(carrierId);
                if (!carrier)
                    throw new Error('Prefab 实例所属的 Figma 节点已丢失，已停止同步。');
                if (attachment.direct) {
                    if (!directPrefabNodes.has(carrier))
                        throw new Error('公共 List 预制体的原生链接已丢失，已停止同步。');
                }
                else {
                    (0, prefab_instance_1.rememberPrefabAttachment)(carrier, attachment);
                }
            }
            const existingMap = {
                __root__: prefabRoot.uuid,
            };
            for (const [figmaId, fileId] of Object.entries(prefabContext.existingNodeFileIds)) {
                const node = fileIdIndex.get(fileId);
                if (node) {
                    existingMap[figmaId] = node.uuid;
                }
            }
            payload.updateExisting = true;
            payload.existingMap = existingMap;
            payload.centerInCanvas = false;
        }
        const preexistingPrefabNodeUuids = new Set();
        const preexistingPrefabComponents = new Set();
        if (prefabRoot) {
            walkNodes(prefabRoot, (node) => {
                preexistingPrefabNodeUuids.add(node.uuid);
                nodeComponents(node).forEach((component) => {
                    preexistingPrefabComponents.add(component);
                });
            });
        }
        if (prefabContext && roots.length !== 1) {
            throw new Error('Prefab 增量同步只允许一个 Figma Frame 根节点。');
        }
        const fallbackParent = (_e = (_d = prefabRoot === null || prefabRoot === void 0 ? void 0 : prefabRoot.parent) !== null && _d !== void 0 ? _d : findCanvas(scene, Canvas)) !== null && _e !== void 0 ? _e : scene;
        const directRoot = roots.length === 1;
        const canvas = prefabRoot ? null : findCanvas(scene, Canvas);
        const generatedClasses = [
            LabelOutline,
            Mask,
            Graphics,
            Sprite,
            Label,
            RichText,
            Layout,
            ScrollView,
            Button,
            UIOpacity,
        ];
        // Wait for legacy components to disappear before capturing managed fileIds.
        const deferredClasses = [Mask, Graphics, Sprite, Label, RichText, ScrollView];
        const nodeMap = {};
        let created = 0;
        let updated = 0;
        const totalNodes = Math.max(1, countSpecs(roots));
        let completedNodes = 0;
        const prefabGeometry = new Map();
        const commonListSources = new Map();
        const prefabWarnings = new Set();
        const previousManagedComponents = new Set((_f = prefabContext === null || prefabContext === void 0 ? void 0 : prefabContext.managedComponentFileIds) !== null && _f !== void 0 ? _f : []);
        const previousManagedHelpers = new Set((_g = prefabContext === null || prefabContext === void 0 ? void 0 : prefabContext.managedHelperFileIds) !== null && _g !== void 0 ? _g : []);
        const prefabOwnershipGuard = prefabContext
            ? {
                previousHelperFileIds: previousManagedHelpers,
                previousComponentFileIds: previousManagedComponents,
                preexistingNodeUuids: preexistingPrefabNodeUuids,
                preexistingComponents: preexistingPrefabComponents,
            }
            : undefined;
        const existingRootUuid = payload.updateExisting
            ? payload.existingMap.__root__
            : undefined;
        let existingRootNode = existingRootUuid
            ? findByUuid(scene, existingRootUuid)
            : null;
        if (existingRootNode === null || existingRootNode === void 0 ? void 0 : existingRootNode.getComponent(Camera)) {
            existingRootNode = null;
        }
        // In a direct-root import, __root__ aliases the Figma root UUID. In a
        // multi-root import it identifies a synthetic wrapper and must never be
        // reused as one of its own children when the root count changes.
        const existingRootWasDirect = Boolean(existingRootUuid
            && Object.entries(payload.existingMap).some(([figmaId, uuid]) => figmaId !== '__root__' && uuid === existingRootUuid));
        const previousDirectRoot = existingRootWasDirect ? existingRootNode : null;
        const previousWrapper = !existingRootWasDirect ? existingRootNode : null;
        const mappedRootUuid = directRoot
            ? existingUuidForSpec(payload.existingMap, roots[0])
            : (!existingRootWasDirect ? existingRootUuid : undefined);
        let importRoot = prefabRoot !== null && prefabRoot !== void 0 ? prefabRoot : (payload.updateExisting && mappedRootUuid
            ? findByUuid(scene, mappedRootUuid)
            : null);
        if (!prefabContext && (importRoot === null || importRoot === void 0 ? void 0 : importRoot.getComponent(Camera))) {
            importRoot = null;
        }
        const legacyWrapper = directRoot
            ? previousWrapper !== null && previousWrapper !== void 0 ? previousWrapper : (((_h = importRoot === null || importRoot === void 0 ? void 0 : importRoot.parent) === null || _h === void 0 ? void 0 : _h.name.startsWith('Figma · '))
                ? importRoot.parent
                : null)
            : null;
        const reusedImportRoot = Boolean(importRoot);
        const reviewBefore = payload.reviewId
            ? (0, import_review_scene_1.captureReviewScene)(importRoot !== null && importRoot !== void 0 ? importRoot : existingRootNode, cc, payload.existingMap, (_j = prefabContext === null || prefabContext === void 0 ? void 0 : prefabContext.managedComponentFileIds) !== null && _j !== void 0 ? _j : (0, import_review_scene_1.reviewManagedComponentIds)(importRoot !== null && importRoot !== void 0 ? importRoot : existingRootNode, payload.existingMap, [UITransform, ...generatedClasses]))
            : undefined;
        const parent = fallbackParent;
        if (!directRoot) {
            if (!importRoot) {
                importRoot = new Node(`Figma · ${cleanName(payload.rootName)}`);
                parent.addChild(importRoot);
                created += 1;
            }
            else {
                importRoot.parent = parent;
                importRoot.name = `Figma · ${cleanName(payload.rootName)}`;
                updated += 1;
            }
            const rootTransform = (_k = importRoot.getComponent(UITransform)) !== null && _k !== void 0 ? _k : importRoot.addComponent(UITransform);
            rootTransform.setAnchorPoint(0.5, 0.5);
            setImportedContentSize(rootTransform, payload.rootFrame.width * payload.scale, payload.rootFrame.height * payload.scale);
            importRoot.setPosition(0, 0, 0);
            nodeMap.__root__ = importRoot.uuid;
        }
        else if (!importRoot && !(roots[0].prefabFitToFrame && roots[0].prefab)) {
            importRoot = new Node(cleanName(roots[0].name));
            parent.addChild(importRoot);
        }
        // A collapsed SceneSpec can intentionally map several Figma IDs to a
        // single Cocos node. If a later import expands that subtree again,
        // those IDs still point at the same old UUID. Claim each reusable node
        // once per build so a child can never reuse (and reparent) its parent.
        const claimedNodeUuids = new Set();
        const emptyNodeUuids = new Set();
        const replacedSceneNodes = new Set();
        const build = async (spec, nodeParent, providedNode) => {
            var _a, _b, _c;
            logMaskDecision(spec);
            let node = providedNode !== null && providedNode !== void 0 ? providedNode : null;
            if (!node && payload.updateExisting) {
                for (const figmaId of figmaIdsForSpec(spec)) {
                    const mappedUuid = payload.existingMap[figmaId];
                    const mappedNode = mappedUuid ? findByUuid(scene, mappedUuid) : null;
                    if (mappedNode && !claimedNodeUuids.has(mappedNode.uuid)) {
                        node = mappedNode;
                        break;
                    }
                }
            }
            if (node && claimedNodeUuids.has(node.uuid)) {
                node = null;
            }
            const previousDirect = node && (prefabContext ? directPrefabNodes.has(node) : Boolean((0, prefab_instance_1.nativePrefabIdentity)(node)));
            const previousSiblingIndex = (node === null || node === void 0 ? void 0 : node.parent) === nodeParent ? nodeParent.children.indexOf(node) : -1;
            if (node && !previousDirect && prefabOwnershipGuard && spec.action !== 'transform') {
                // A common List replaces the whole slot before the usual node update.
                assertPrefabHelpersOwned(node, cc, prefabOwnershipGuard);
            }
            else if (node && !previousDirect && !prefabOwnershipGuard && spec.action !== 'transform') {
                if (node.getComponent(ScrollView)) {
                    throw new Error(`节点“${node.name}”上的 ScrollView 缺少导入器归属记录，已停止更新以保护手工组件。`);
                }
                assertMaskComponentsOwned(node, cc);
                for (const helper of node.children.filter((child) => isGeneratedHelperNode(child, node, cc))) {
                    assertMaskComponentsOwned(helper, cc);
                }
            }
            if (spec.prefabFitToFrame && spec.prefab) {
                const identity = previousDirect ? (0, prefab_instance_1.nativePrefabIdentity)(node) : undefined;
                const reusable = (identity === null || identity === void 0 ? void 0 : identity.assetUuid) === (0, uuid_1.normalizeCocosUuid)(spec.prefab.uuid) && Boolean(node.getComponent(UITransform));
                if (node && !previousDirect && !prefabContext
                    && nodeComponents(node).some((component) => ![UITransform, ...generatedClasses].includes(component.constructor))) {
                    throw new Error(`待替换的节点“${node.name}”含有手工组件，已停止导入公共 List。`);
                }
                const instance = reusable ? node : await (0, prefab_instance_1.createLinkedPrefabInstance)(nodeParent, spec.prefab);
                try {
                    if (!instance.getComponent(UITransform)) {
                        throw new Error('公共 List 预制体根节点缺少 UITransform，无法设置宽高。');
                    }
                    instance.parent = nodeParent;
                    instance.name = cleanName(spec.name);
                    configureGeometry(instance, spec, payload.scale, cc);
                    if (!reusable && previousSiblingIndex >= 0)
                        instance.setSiblingIndex(previousSiblingIndex);
                    if (spec.opacity >= 0.999 && instance.getComponent(UIOpacity)) {
                        instance.getComponent(UIOpacity).opacity = 255;
                    }
                    else {
                        configureOpacity(instance, spec, cc);
                    }
                    if (!(0, prefab_instance_1.nativePrefabIdentity)(instance))
                        throw new Error('公共 List 预制体移位后丢失了原生链接。');
                }
                catch (error) {
                    if (!reusable)
                        removeMappedNodeTree(instance, nodeParent, new Set(), cc);
                    throw error;
                }
                const prefab = spec.prefab;
                const readSource = reusable ? () => {
                    let source = commonListSources.get(prefab.uuid);
                    if (!source) {
                        source = loadAsset(cc.assetManager, prefab.uuid).then((asset) => asset === null || asset === void 0 ? void 0 : asset.data);
                        commonListSources.set(prefab.uuid, source);
                    }
                    return source;
                } : undefined;
                try {
                    await (0, common_list_spacing_1.applyCommonListSpacing)(instance, prefab.url, spec.commonListSpacing, cc, readSource, { persist: true });
                }
                catch (error) {
                    const reason = error instanceof Error ? error.message : String(error);
                    prefabWarnings.add(`公共 List“${spec.name}”无法同步间距：${reason}`);
                }
                if (node && node !== instance && !prefabContext)
                    replacedSceneNodes.add(node);
                directPrefabNodes.add(instance);
                claimedNodeUuids.add(instance.uuid);
                for (const figmaId of figmaIdsForSpec(spec))
                    nodeMap[figmaId] = instance.uuid;
                if (reusable)
                    updated += 1;
                else
                    created += 1;
                completedNodes += 1;
                emitSceneProgress(payload, completedNodes / totalNodes, `构建节点 ${completedNodes}/${totalNodes} · ${spec.name}`);
                return instance;
            }
            if (previousDirect) {
                if (!prefabContext)
                    replacedSceneNodes.add(node);
                node = null;
            }
            const existed = Boolean(node);
            if (!node) {
                node = new Node(cleanName(spec.name));
                created += 1;
            }
            else {
                updated += 1;
            }
            if (prefabOwnershipGuard && existed) {
                const existingTransform = node.getComponent(UITransform);
                if (existingTransform) {
                    assertOwnedGeneratedComponent(existingTransform, prefabOwnershipGuard, node.name);
                }
                if (spec.action !== 'transform') {
                    for (const component of nodeComponents(node)) {
                        if (generatedClasses.includes(component.constructor)) {
                            assertOwnedGeneratedComponent(component, prefabOwnershipGuard, node.name);
                        }
                    }
                }
            }
            claimedNodeUuids.add(node.uuid);
            if (!(prefabContext && node === prefabRoot)) {
                node.parent = nodeParent;
            }
            if (previousDirect && previousSiblingIndex >= 0)
                node.setSiblingIndex(previousSiblingIndex);
            node.name = cleanName(spec.name);
            for (const figmaId of figmaIdsForSpec(spec)) {
                nodeMap[figmaId] = node.uuid;
            }
            const text = textPlacement(spec);
            configureGeometry(node, spec, payload.scale, cc, text);
            if (spec.prefab) {
                if (prefabContext)
                    ensureNodePrefabInfo(node, prefabRoot, cc);
                await (0, prefab_instance_1.configurePrefabAttachment)(node, spec.prefab, scene);
                const instance = (0, prefab_instance_1.rememberPrefabAttachment)(node, (0, prefab_instance_1.ownedPrefabAttachment)(node));
                const size = (_a = spec.intrinsicSize) !== null && _a !== void 0 ? _a : spec.frame;
                const targetSize = { width: Math.max(0, size.width * payload.scale),
                    height: Math.max(0, size.height * payload.scale) };
                if ((0, import_actions_1.prefabUsesFigmaSize)(spec.prefab.name)) {
                    const fittedTransform = instance.getComponent(UITransform);
                    if (!fittedTransform)
                        throw new Error('需要适配宽高的 Prefab 根节点缺少 UITransform，无法设置宽高。');
                    setImportedContentSize(fittedTransform, targetSize.width, targetSize.height);
                }
                else if (!spec.prefabScale) {
                    prefabWarnings.add(`Prefab“${spec.prefab.name}”（${spec.name}）：${(_b = spec.prefabScaleWarning) !== null && _b !== void 0 ? _b : '缺少 Figma 母组件缩放基准'}，保留当前 Scale。`);
                }
                else {
                    let geometry;
                    try {
                        let source = prefabGeometry.get(spec.prefab.uuid);
                        if (!source) {
                            source = prefabSourceGeometry(cc, spec.prefab.uuid);
                            prefabGeometry.set(spec.prefab.uuid, source);
                        }
                        geometry = await source;
                    }
                    catch (error) {
                        prefabWarnings.add(`Prefab“${spec.prefab.name}”（${spec.name}）无法读取源 Scale，保留当前宽高和 Scale：${error instanceof Error ? error.message : String(error)}`);
                    }
                    if (geometry) {
                        const plan = (0, prefab_scale_1.planPrefabScale)(geometry, spec.prefabScale, payload.scale);
                        if (plan.scale) {
                            instance.setScale(plan.scale.x, plan.scale.y, plan.scale.z);
                        }
                        else {
                            prefabWarnings.add(`Prefab“${spec.prefab.name}”（${spec.name}）：${plan.reason} 保留当前宽高和 Scale。`);
                        }
                    }
                }
            }
            else if ((0, prefab_instance_1.ownedPrefabAttachment)(node)) {
                await (0, prefab_instance_1.configurePrefabAttachment)(node, undefined, scene);
            }
            if (spec.prefab || spec.action === 'empty') {
                // Both carriers and empty nodes drop the previous Figma visual.
                // Empty nodes also need deferred Layout/Button/opacity removal to
                // finish before we capture the final geometry and ownership IDs.
                removeLegacyScrollHelpers(node, cc, prefabOwnershipGuard);
                await removeObsoleteLabelOutline(node, cc);
                if (removeGeneratedComponents(node, generatedClasses, new Set(), deferredClasses, prefabContext ? previousManagedComponents : undefined, spec.action === 'empty')) {
                    await waitForDeferredComponentRemoval();
                }
                removeGeneratedBackground(node, prefabOwnershipGuard);
                removeGeneratedTiledNodes(node, prefabOwnershipGuard);
                removeGeneratedOverflowVisual(node, prefabOwnershipGuard);
                if (spec.action === 'empty') {
                    emptyNodeUuids.add(node.uuid);
                    configureGeometry(node, spec, payload.scale, cc);
                }
                else {
                    configureOpacity(node, spec, cc);
                }
                completedNodes += 1;
                emitSceneProgress(payload, completedNodes / totalNodes, `构建节点 ${completedNodes}/${totalNodes} · ${spec.name}`);
                return node;
            }
            if (spec.action !== 'transform') {
                removeLegacyScrollHelpers(node, cc, prefabOwnershipGuard);
                await removeObsoleteLabelOutline(node, cc);
                const preserved = desiredGeneratedComponents(spec, cc, node, text);
                const needsWait = removeGeneratedComponents(node, generatedClasses, preserved, deferredClasses, prefabContext ? previousManagedComponents : undefined);
                if (needsWait) {
                    await waitForDeferredComponentRemoval();
                }
                removeGeneratedBackground(node, prefabOwnershipGuard);
                const tiledSpriteHelper = usesTiledSpriteHelper(spec);
                const overflowSpriteHelper = usesOverflowSpriteHelper(spec);
                if (!tiledSpriteHelper) {
                    removeGeneratedTiledNodes(node, prefabOwnershipGuard);
                }
                if (!overflowSpriteHelper) {
                    removeGeneratedOverflowVisual(node, prefabOwnershipGuard);
                }
                configureGeometry(node, spec, payload.scale, cc, text);
                if (spec.action === 'render' || spec.sprite) {
                    if (!spec.sprite) {
                        throw new Error(`PNG 整层节点“${spec.name}”没有绑定 SpriteFrame，资源可能未成功导入。`);
                    }
                    if (tiledSpriteHelper) {
                        await configureTiledSpriteHelper(node, spec, payload.scale, cc, prefabOwnershipGuard);
                    }
                    else if (overflowSpriteHelper) {
                        await configureOverflowSpriteHelper(node, spec, payload.scale, cc, prefabOwnershipGuard);
                    }
                    else {
                        await configureSprite(node, spec, payload.scale, cc);
                    }
                }
                else if (text === null || text === void 0 ? void 0 : text.rich) {
                    configureRichText(node, spec, payload.scale, cc, text);
                    const richText = node.getComponent(RichText);
                    if (spec.fontUuid) {
                        const font = await loadAsset(cc.assetManager, spec.fontUuid);
                        if (cc.TTFFont && !(font instanceof cc.TTFFont)) {
                            throw new Error(`RichText 节点“${spec.name}”只能使用 TTF/OTF 字体，当前映射可能是 BitmapFont（.fnt）。`);
                        }
                        richText.font = font;
                    }
                    else {
                        richText.font = null;
                    }
                }
                else if (text) {
                    configureLabel(node, spec, payload.scale, cc, text);
                    if (spec.fontUuid) {
                        const label = node.getComponent(Label);
                        label.font = await loadAsset(cc.assetManager, spec.fontUuid);
                    }
                    else {
                        node.getComponent(Label).font = null;
                    }
                }
                else if (RASTER_VECTOR_TYPES.has(spec.figmaType)) {
                    throw new Error(`矢量节点“${spec.name}”没有绑定 SpriteFrame，PNG 资源可能未成功导入。`);
                }
                configureOpacity(node, spec, cc);
                configureButton(node, spec, cc);
            }
            if (spec.action === 'generate') {
                configureLayout(node, spec, payload.scale, cc);
            }
            for (const child of spec.children) {
                await build(child, node);
            }
            if (prefabContext) {
                reorderFigmaChildren(node, spec.children.map((child) => {
                    const uuid = nodeMap[child.figmaId];
                    return uuid ? findByUuid(node, uuid) : null;
                }));
            }
            const layoutMode = (_c = spec.layout) === null || _c === void 0 ? void 0 : _c.mode;
            const layout = spec.action === 'generate' && layoutMode && layoutMode !== 'NONE'
                ? node.getComponent(Layout)
                : null;
            layout === null || layout === void 0 ? void 0 : layout.updateLayout();
            if (layout) {
                applyCounterAlignment(node, spec, nodeMap, payload.scale, cc);
            }
            if (!existed && spec.action === 'transform') {
                node.name += ' · Transform';
            }
            completedNodes += 1;
            emitSceneProgress(payload, completedNodes / totalNodes, `构建节点 ${completedNodes}/${totalNodes} · ${spec.name}`);
            return node;
        };
        try {
            for (const root of roots) {
                const built = await build(root, directRoot ? parent : importRoot, directRoot ? importRoot : undefined);
                if (directRoot)
                    importRoot = built;
            }
            if (payload.updateExisting && !prefabContext) {
                removeCollapsedMappedDescendants(importRoot, payload.existingMap, nodeMap, roots, cc);
            }
            if (directRoot) {
                nodeMap.__root__ = importRoot.uuid;
                if (payload.centerInCanvas && canvas) {
                    centerInCanvas(importRoot, canvas, roots[0], payload.scale, cc);
                }
            }
            const retainedUuids = new Set(Object.values(nodeMap));
            const staleTransitionUuids = new Set(Object.entries(payload.existingMap)
                .filter(([figmaId, uuid]) => figmaId !== '__root__' && !retainedUuids.has(uuid))
                .map(([, uuid]) => uuid));
            if (!prefabContext && legacyWrapper && legacyWrapper !== importRoot && legacyWrapper.parent) {
                removeMappedNodeTree(legacyWrapper, parent, staleTransitionUuids, cc);
            }
            if (!prefabContext && previousDirectRoot
                && previousDirectRoot !== importRoot
                && !retainedUuids.has(previousDirectRoot.uuid)
                && previousDirectRoot.parent) {
                removeMappedNodeTree(previousDirectRoot, directRoot ? parent : importRoot, staleTransitionUuids, cc);
            }
            if (!prefabContext) {
                for (const stale of replacedSceneNodes) {
                    if (stale.parent && !retainedUuids.has(stale.uuid)) {
                        removeMappedNodeTree(stale, stale.parent, staleTransitionUuids, cc);
                    }
                }
                for (const uuid of staleTransitionUuids) {
                    const stale = findByUuid(importRoot, uuid);
                    if (!stale || (!(0, prefab_instance_1.nativePrefabIdentity)(stale) && !(0, prefab_instance_1.ownedPrefabAttachment)(stale)) || !stale.parent)
                        continue;
                    if (!(0, prefab_instance_1.nativePrefabIdentity)(stale) && nodeComponents(stale).some((component) => ![UITransform, ...generatedClasses].includes(component.constructor))) {
                        throw new Error(`待删除的 Prefab 容器“${stale.name}”含有手工组件，已停止同步。`);
                    }
                    removeMappedNodeTree(stale, stale.parent, staleTransitionUuids, cc);
                }
                mergePreservedMappings(importRoot, payload.existingMap, nodeMap, emptyNodeUuids);
            }
        }
        catch (error) {
            if (!reusedImportRoot && importRoot) {
                salvageExistingMappedNodes(importRoot, parent, new Set(Object.values(payload.existingMap)));
                importRoot.removeFromParent();
                importRoot.destroy();
            }
            throw error;
        }
        let prefabSync;
        if (prefabContext) {
            const retainedNodeFileIds = new Set();
            for (const [figmaId, uuid] of Object.entries(nodeMap)) {
                if (figmaId === '__root__') {
                    continue;
                }
                const node = findByUuid(importRoot, uuid);
                if (!node) {
                    throw new Error(`无法定位导入后的节点：${figmaId}`);
                }
                if (directPrefabNodes.has(node)) {
                    const identity = (0, prefab_instance_1.nativePrefabIdentity)(node);
                    if (!identity)
                        throw new Error('公共 List 预制体的原生链接已丢失，已停止同步。');
                    retainedNodeFileIds.add(identity.instanceFileId);
                }
                else {
                    retainedNodeFileIds.add(ensureNodePrefabInfo(node, importRoot, cc));
                }
            }
            removeStalePrefabNodes(importRoot, new Set(prefabContext.managedNodeFileIds), previousManagedHelpers, previousManagedComponents, retainedNodeFileIds, directPrefabNodes);
            refreshPrefabLayouts(roots, importRoot, nodeMap, payload.scale, cc);
            prefabSync = capturePrefabSync(importRoot, nodeMap, prefabContext, preexistingPrefabNodeUuids, preexistingPrefabComponents, [UITransform, ...generatedClasses], cc, directPrefabNodes);
            if (nodePrefabFileId(importRoot) !== prefabContext.rootFileId) {
                throw new Error('Prefab 根节点 fileId 在同步过程中发生变化，已拒绝保存。');
            }
        }
        return {
            reviewBefore,
            reviewAfter: payload.reviewId ? (0, import_review_scene_1.registerSceneReview)(payload.reviewId, importRoot, cc, nodeMap, (_l = prefabSync === null || prefabSync === void 0 ? void 0 : prefabSync.managedComponentFileIds) !== null && _l !== void 0 ? _l : (0, import_review_scene_1.reviewManagedComponentIds)(importRoot, nodeMap, [UITransform, ...generatedClasses]), prefabContext
                ? { targetUuid: prefabContext.prefabUuid, mode: 'prefab' } : undefined) : undefined,
            rootUuid: importRoot.uuid,
            nodeMap,
            created,
            updated,
            temporaryRoot: !prefabContext && directRoot && !reusedImportRoot,
            prefabSync,
            ...(prefabWarnings.size ? { warnings: [...prefabWarnings] } : {}),
        };
    },
    removeImportedNode(payload) {
        const cc = require('cc');
        const scene = cc.director.getScene();
        const node = scene ? findByUuid(scene, payload.rootUuid) : null;
        if (!node) {
            return false;
        }
        // Stop rendering immediately. Cocos destroys nodes at the end of the
        // frame, so removing the parent alone can leave a one-frame ghost.
        node.active = false;
        node.removeFromParent();
        node.destroy();
        return true;
    },
};
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoic2NlbmUuanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyIuLi9zb3VyY2Uvc2NlbmUudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6Ijs7O0FBMG1EQSxvQkFBK0I7QUFFL0Isd0JBQWlDO0FBNW1EakMsK0JBQTRCO0FBQzVCLHFEQUswQjtBQVUxQiwyQ0FBK0M7QUFDL0MsK0NBQXVFO0FBRXZFLCtEQUNpRztBQUVqRywwREFBcUY7QUFDckYsd0VBQXdFO0FBQ3hFLHVEQUM0RztBQUM1RywyQ0FBc0Q7QUFDdEQsZ0RBQXFFO0FBRXJFLE1BQU0sQ0FBQyxLQUFLLENBQUMsSUFBSSxDQUFDLElBQUEsV0FBSSxFQUFDLE1BQU0sQ0FBQyxHQUFHLENBQUMsSUFBSSxFQUFFLGNBQWMsQ0FBQyxDQUFDLENBQUM7QUE2QnpELE1BQU0sb0JBQW9CLEdBQUcsbUJBQW1CLENBQUM7QUFDakQsTUFBTSxvQkFBb0IsR0FBRyxrQkFBa0IsQ0FBQztBQUNoRCxNQUFNLHNCQUFzQixHQUFHLG9CQUFvQixDQUFDO0FBQ3BELE1BQU0seUJBQXlCLEdBQUcsdUJBQXVCLENBQUM7QUFDMUQsNkVBQTZFO0FBQzdFLDJFQUEyRTtBQUMzRSxNQUFNLHFCQUFxQixHQUFHLElBQUksT0FBTyxFQUFVLENBQUM7QUFDcEQsTUFBTSxtQkFBbUIsR0FBRyxJQUFJLEdBQUcsQ0FBQztJQUNoQyxRQUFRO0lBQ1IsbUJBQW1CO0lBQ25CLE1BQU07SUFDTixNQUFNO0lBQ04saUJBQWlCO0NBQ3BCLENBQUMsQ0FBQztBQUVILFNBQVMsU0FBUyxDQUFDLEtBQWE7O0lBQzVCLE9BQU8sTUFBQSxJQUFBLDRCQUFnQixFQUFDLEtBQUssQ0FBQyxtQ0FBSSxZQUFZLENBQUM7QUFDbkQsQ0FBQztBQUVELFNBQVMsT0FBTyxDQUFDLEtBQVUsRUFBRSxLQUE2QixFQUFFLE9BQU8sR0FBRyxDQUFDOztJQUNuRSxNQUFNLE1BQU0sR0FBRyxLQUFLLGFBQUwsS0FBSyxjQUFMLEtBQUssR0FBSSxFQUFFLENBQUMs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QUFFLEdBQUcsT0FBTyxDQUFDLElBQUksQ0FBUSxDQUFDO1FBQ2hDLE1BQU0sS0FBSyxHQUFHLEVBQUUsQ0FBQyxRQUFRLENBQUMsUUFBUSxFQUFFLENBQUM7UUFDckMsTUFBTSxJQUFJLEdBQUcsS0FBSyxDQUFDLENBQUMsQ0FBQyxVQUFVLENBQUMsS0FBSyxFQUFFLE9BQU8sQ0FBQyxRQUFRLENBQUMsQ0FBQyxDQUFDLENBQUMsSUFBSSxDQUFDO1FBQ2hFLElBQUksQ0FBQyxJQUFJLEVBQUUsQ0FBQztZQUNSLE9BQU8sS0FBSyxDQUFDO1FBQ2pCLENBQUM7UUFDRCxxRUFBcUU7UUFDckUsbUVBQW1FO1FBQ25FLElBQUksQ0FBQyxNQUFNLEdBQUcsS0FBSyxDQUFDO1FBQ3BCLElBQUksQ0FBQyxnQkFBZ0IsRUFBRSxDQUFDO1FBQ3hCLElBQUksQ0FBQyxPQUFPLEVBQUUsQ0FBQztRQUNmLE9BQU8sSUFBSSxDQUFDO0lBQ2hCLENBQUM7Q0FDSixDQUFDIiwic291cmNlc0NvbnRlbnQiOlsiaW1wb3J0IHsgam9pbiB9IGZyb20gJ3BhdGgnO1xyXG5pbXBvcnQge1xyXG4gICAgaXNUZXJtaW5hbEFjdGlvbixcclxuICAgIGtpbmRGb3JJbXBvcnRBY3Rpb24sXHJcbiAgICBub3JtYWxpemVJbXBvcnRBY3Rpb24sXHJcbiAgICBwcmVmYWJVc2VzRmlnbWFTaXplLFxyXG59IGZyb20gJy4vaW1wb3J0LWFjdGlvbnMnO1xyXG5pbXBvcnQgdHlwZSB7XHJcbiAgICBGaWdtYUNvbG9yLFxyXG4gICAgRmlnbWFQYWludCxcclxuICAgIFByZWZhYkVkaXRpbmdTdGF0ZSxcclxuICAgIFByZWZhYlNjZW5lU3luY0NhcHR1cmUsXHJcbiAgICBQcmVmYWJTY2VuZVN5bmNDb250ZXh0LFxyXG4gICAgUmVjdCxcclxuICAgIFNjZW5lTm9kZVNwZWMsXHJcbn0gZnJvbSAnLi90eXBlcyc7XHJcbmltcG9ydCB7IHNhbml0aXplTm9kZU5hbWUgfSBmcm9tICcuL25vZGUtbmFtZSc7XHJcbmltcG9ydCB7IHNob3VsZEdlbmVyYXRlTWFzaywgc2V0TWFza1NoYXBlU2FmZWx5IH0gZnJvbSAnLi9tYXNrLXBvbGljeSc7XHJcbmltcG9ydCB0eXBlIHsgTWFza1RhcmdldCB9IGZyb20gJy4vbWFzay1wb2xpY3knO1xyXG5pbXBvcnQgeyBjYXB0dXJlUmV2aWV3U2NlbmUsIHJlZ2lzdGVyU2NlbmVSZXZpZXcsIHJldmlld01hbmFnZWRDb21wb25lbnRJZHMsXHJcbiAgICBwcmVwYXJlUmV2aWV3UmVtb3ZhbCwgZmluaXNoUmV2aWV3UmVtb3ZhbCwgcmVmcmVzaFJldmlld0FmdGVyIH0gZnJvbSAnLi9pbXBvcnQtcmV2aWV3LXNjZW5lJztcclxuaW1wb3J0IHR5cGUgeyBSZXZpZXdTY2VuZSB9IGZyb20gJy4vaW1wb3J0LXJldmlldy1tb2RlbCc7XHJcbmltcG9ydCB7IHBsYW5QcmVmYWJTY2FsZSwgdHlwZSBQcmVmYWJTb3VyY2VHZW9tZXRyeSB9IGZyb20gJy4vaW1wb3J0ZXIvcHJlZmFiLXNjYWxlJztcclxuaW1wb3J0IHsgYXBwbHlDb21tb25MaXN0U3BhY2luZyB9IGZyb20gJy4vaW1wb3J0ZXIvY29tbW9uLWxpc3Qtc3BhY2luZyc7XHJcbmltcG9ydCB7IGNvbmZpZ3VyZVByZWZhYkF0dGFjaG1lbnQsIGNyZWF0ZUxpbmtlZFByZWZhYkluc3RhbmNlLCBpc0luc2lkZU5lc3RlZFByZWZhYiwgbmF0aXZlUHJlZmFiSWRlbnRpdHksXHJcbiAgICBvd25lZFByZWZhYkF0dGFjaG1lbnQsIHJlbWVtYmVyUHJlZmFiQXR0YWNobWVudCwgcmVtb3ZlT3duZWRQcmVmYWJBdHRhY2htZW50IH0gZnJvbSAnLi9wcmVmYWItaW5zdGFuY2UnO1xyXG5pbXBvcnQgeyBub3JtYWxpemVDb2Nvc1V1aWQgfSBmcm9tICcuL3JvdW5kdHJpcC91dWlkJztcclxuaW1wb3J0IHsgZWRpdExpdmVQcmVmYWIsIHR5cGUgTGl2ZUVkaXQgfSBmcm9tICcuL29wdGltaXphdGlvbi9zY2VuZSc7XHJcblxyXG5tb2R1bGUucGF0aHMucHVzaChqb2luKEVkaXRvci5BcHAucGF0aCwgJ25vZGVfbW9kdWxlcycpKTtcclxuXHJcbmludGVyZmFjZSBTY2VuZUltcG9ydFBheWxvYWQge1xyXG4gICAgcmV2aWV3SWQ/OiBzdHJpbmc7XHJcbiAgICBwYWNrYWdlTmFtZTogc3RyaW5nO1xyXG4gICAgZmlsZUtleTogc3RyaW5nO1xyXG4gICAgcm9vdE5hbWU6IHN0cmluZztcclxuICAgIHJvb3RGcmFtZTogUmVjdDtcclxuICAgIHNjYWxlOiBudW1iZXI7XHJcbiAgICB1cGRhdGVFeGlzdGluZzogYm9vbGVhbjtcclxuICAgIGV4aXN0aW5nTWFwOiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmc+O1xyXG4gICAgcHJlZmFiVXJsPzogc3RyaW5nO1xyXG4gICAgY2VudGVySW5DYW52YXM/OiBib29sZWFuO1xyXG4gICAgcHJlZmFiQ29udGV4dD86IFByZWZhYlNjZW5lU3luY0NvbnRleHQ7XHJcbiAgICByb290czogU2NlbmVOb2RlU3BlY1tdO1xyXG59XHJcblxyXG5pbnRlcmZhY2UgU2NlbmVJbXBvcnRSZXN1bHQge1xyXG4gICAgd2FybmluZ3M/OiBzdHJpbmdbXTtcclxuICAgIHJldmlld0JlZm9yZT86IFJldmlld1NjZW5lO1xyXG4gICAgcmV2aWV3QWZ0ZXI/OiBSZXZpZXdTY2VuZTtcclxuICAgIHJvb3RVdWlkOiBzdHJpbmc7XHJcbiAgICBub2RlTWFwOiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmc+O1xyXG4gICAgY3JlYXRlZDogbnVtYmVyO1xyXG4gICAgdXBkYXRlZDogbnVtYmVyO1xyXG4gICAgdGVtcG9yYXJ5Um9vdD86IGJvb2xlYW47XHJcbiAgICBwcmVmYWJTeW5jPzogUHJlZmFiU2NlbmVTeW5jQ2FwdHVyZTtcclxufVxyXG5cclxuY29uc3QgQkFDS0dST1VORF9OT0RFX05BTUUgPSAnX19GaWdtYUJhY2tncm91bmQnO1xyXG5jb25zdCBUSUxFRF9NQVNLX05PREVfTkFNRSA9ICdfX0ZpZ21hVGlsZWRNYXNrJztcclxuY29uc3QgVElMRURfU1BSSVRFX05PREVfTkFNRSA9ICdfX0ZpZ21hVGlsZWRTcHJpdGUnO1xyXG5jb25zdCBPVkVSRkxPV19TUFJJVEVfTk9ERV9OQU1FID0gJ19fRmlnbWFPdmVyZmxvd1Zpc3VhbCc7XHJcbi8vIFNjZW5lLW9ubHkgdXBkYXRlcyBoYXZlIG5vIHBlcnNpc3RlZCBQcmVmYWIgb3duZXJzaGlwIHNuYXBzaG90LiBLZWVwIGV4YWN0XHJcbi8vIGNvbXBvbmVudCBpZGVudGl0aWVzIGZvciB0aGlzIHNlc3Npb247IHVua25vd24vbGVnYWN5IG1hc2tzIGZhaWwgY2xvc2VkLlxyXG5jb25zdCBzZXNzaW9uTWFza0NvbXBvbmVudHMgPSBuZXcgV2Vha1NldDxvYmplY3Q+KCk7XHJcbmNvbnN0IFJBU1RFUl9WRUNUT1JfVFlQRVMgPSBuZXcgU2V0KFtcclxuICAgICdWRUNUT1InLFxyXG4gICAgJ0JPT0xFQU5fT1BFUkFUSU9OJyxcclxuICAgICdTVEFSJyxcclxuICAgICdMSU5FJyxcclxuICAgICdSRUdVTEFSX1BPTFlHT04nLFxyXG5dKTtcclxuXHJcbmZ1bmN0aW9uIGNsZWFuTmFtZShpbnB1dDogc3RyaW5nKTogc3RyaW5nIHtcclxuICAgIHJldHVybiBzYW5pdGl6ZU5vZGVOYW1lKGlucHV0KSA/PyAnRmlnbWEgTm9kZSc7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHRvQ29sb3IoQ29sb3I6IGFueSwgdmFsdWU6IEZpZ21hQ29sb3IgfCB1bmRlZmluZWQsIG9wYWNpdHkgPSAxKTogYW55IHtcclxuICAgIGNvbnN0IHNvdXJjZSA9IHZhbHVlID8/IHsgcjogMCwgZzogMCwgYjogMCwgYTogMSB9O1xyXG4gICAgcmV0dXJuIG5ldyBDb2xvcihcclxuICAgICAgICBNYXRoLnJvdW5kKE1hdGgubWF4KDAsIE1hdGgubWluKDEsIHNvdXJjZS5yKSkgKiAyNTUpLFxyXG4gICAgICAgIE1hdGgucm91bmQoTWF0aC5tYXgoMCwgTWF0aC5taW4oMSwgc291cmNlLmcpKSAqIDI1NSksXHJcbiAgICAgICAgTWF0aC5yb3VuZChNYXRoLm1heCgwLCBNYXRoLm1pbigxLCBzb3VyY2UuYikpICogMjU1KSxcclxuICAgICAgICBNYXRoLnJvdW5kKE1hdGgubWF4KDAsIE1hdGgubWluKDEsIChzb3VyY2UuYSA/PyAxKSAqIG9wYWNpdHkpKSAqIDI1NSksXHJcbiAgICApO1xyXG59XHJcblxyXG5mdW5jdGlvbiBmaW5kQnlVdWlkKHJvb3Q6IGFueSwgdXVpZDogc3RyaW5nKTogYW55IHwgbnVsbCB7XHJcbiAgICBpZiAocm9vdC51dWlkID09PSB1dWlkKSB7XHJcbiAgICAgICAgcmV0dXJuIHJvb3Q7XHJcbiAgICB9XHJcbiAgICBmb3IgKGNvbnN0IGNoaWxkIG9mIHJvb3QuY2hpbGRyZW4pIHtcclxuICAgICAgICBjb25zdCBmb3VuZCA9IGZpbmRCeVV1aWQoY2hpbGQsIHV1aWQpO1xyXG4gICAgICAgIGlmIChmb3VuZCkge1xyXG4gICAgICAgICAgICByZXR1cm4gZm91bmQ7XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG4gICAgcmV0dXJuIG51bGw7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIG5vZGVQcmVmYWJGaWxlSWQobm9kZTogYW55KTogc3RyaW5nIHwgdW5kZWZpbmVkIHtcclxuICAgIGNvbnN0IHZhbHVlID0gbm9kZT8uX3ByZWZhYj8uZmlsZUlkO1xyXG4gICAgcmV0dXJuIHR5cGVvZiB2YWx1ZSA9PT0gJ3N0cmluZycgJiYgdmFsdWUubGVuZ3RoID4gMCA/IHZhbHVlIDogdW5kZWZpbmVkO1xyXG59XHJcblxyXG5mdW5jdGlvbiBjb21wb25lbnRQcmVmYWJGaWxlSWQoY29tcG9uZW50OiBhbnkpOiBzdHJpbmcgfCB1bmRlZmluZWQge1xyXG4gICAgY29uc3QgdmFsdWUgPSBjb21wb25lbnQ/Ll9fcHJlZmFiPy5maWxlSWQ7XHJcbiAgICByZXR1cm4gdHlwZW9mIHZhbHVlID09PSAnc3RyaW5nJyAmJiB2YWx1ZS5sZW5ndGggPiAwID8gdmFsdWUgOiB1bmRlZmluZWQ7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHdhbGtOb2Rlcyhyb290OiBhbnksIHZpc2l0OiAobm9kZTogYW55KSA9PiB2b2lkKTogdm9pZCB7XHJcbiAgICB2aXNpdChyb290KTtcclxuICAgIGZvciAoY29uc3QgY2hpbGQgb2Ygcm9vdC5jaGlsZHJlbiA/PyBbXSkge1xyXG4gICAgICAgIHdhbGtOb2RlcyhjaGlsZCwgdmlzaXQpO1xyXG4gICAgfVxyXG59XHJcblxyXG5mdW5jdGlvbiBwcmVmYWJBc3NldFV1aWQobm9kZTogYW55KTogc3RyaW5nIHwgdW5kZWZpbmVkIHtcclxuICAgIGNvbnN0IGFzc2V0ID0gbm9kZT8uX3ByZWZhYj8uYXNzZXQ7XHJcbiAgICBjb25zdCB2YWx1ZSA9IGFzc2V0Py5fdXVpZCA/PyBhc3NldD8udXVpZDtcclxuICAgIHJldHVybiB0eXBlb2YgdmFsdWUgPT09ICdzdHJpbmcnICYmIHZhbHVlLmxlbmd0aCA+IDAgPyB2YWx1ZSA6IHVuZGVmaW5lZDtcclxufVxyXG5cclxuZnVuY3Rpb24gcHJlZmFiRmlsZUlkSW5kZXgocm9vdDogYW55LCBleHBlY3RlZFByZWZhYlV1aWQ/OiBzdHJpbmcsIGRpcmVjdE5vZGVzPzogUmVhZG9ubHlTZXQ8YW55Pik6IE1hcDxzdHJpbmcsIGFueT4ge1xyXG4gICAgY29uc3QgcmVzdWx0ID0gbmV3IE1hcDxzdHJpbmcsIGFueT4oKTtcclxuICAgIGNvbnN0IGNvbXBvbmVudEZpbGVJZHMgPSBuZXcgU2V0PHN0cmluZz4oKTtcclxuICAgIHdhbGtOb2Rlcyhyb290LCAobm9kZSkgPT4ge1xyXG4gICAgICAgIGlmIChkaXJlY3ROb2Rlcz8uaGFzKG5vZGUpKSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGlkZW50aXR5ID0gbmF0aXZlUHJlZmFiSWRlbnRpdHkobm9kZSk7XHJcbiAgICAgICAgICAgIGlmICghaWRlbnRpdHkgfHwgcmVzdWx0LmhhcyhpZGVudGl0eS5pbnN0YW5jZUZpbGVJZCkgfHwgaXNJbnNpZGVOZXN0ZWRQcmVmYWIobm9kZS5wYXJlbnQsIHJvb3QpKSB7XHJcbiAgICAgICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ+WFrOWFsSBMaXN0IOmihOWItuS9k+eahOWunuS+i+i6q+S7veW3suWkseaViOaIlumHjeWkje+8jOW3suWBnOatouWQjOatpeOAgicpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIHJlc3VsdC5zZXQoaWRlbnRpdHkuaW5zdGFuY2VGaWxlSWQsIG5vZGUpO1xyXG4gICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IHByZWZhYlJvb3QgPSBub2RlPy5fcHJlZmFiPy5yb290O1xyXG4gICAgICAgIGlmIChub2RlICE9PSByb290ICYmIHByZWZhYlJvb3QgJiYgcHJlZmFiUm9vdCAhPT0gcm9vdCkge1xyXG4gICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IGFzc2V0VXVpZCA9IHByZWZhYkFzc2V0VXVpZChub2RlKTtcclxuICAgICAgICBpZiAoZXhwZWN0ZWRQcmVmYWJVdWlkICYmIGFzc2V0VXVpZCAmJiBhc3NldFV1aWQgIT09IGV4cGVjdGVkUHJlZmFiVXVpZCkge1xyXG4gICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IGZpbGVJZCA9IG5vZGVQcmVmYWJGaWxlSWQobm9kZSk7XHJcbiAgICAgICAgaWYgKCFmaWxlSWQpIHtcclxuICAgICAgICAgICAgcmV0dXJuO1xyXG4gICAgICAgIH1cclxuICAgICAgICBpZiAocmVzdWx0LmhhcyhmaWxlSWQpKSB7XHJcbiAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcihgUHJlZmFiIOWGheWtmOWcqOmHjeWkjeiKgueCuSBmaWxlSWTvvJoke2ZpbGVJZH1gKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgcmVzdWx0LnNldChmaWxlSWQsIG5vZGUpO1xyXG4gICAgICAgIGZvciAoY29uc3QgY29tcG9uZW50IG9mIG5vZGUuY29tcG9uZW50cyA/PyBub2RlLl9jb21wb25lbnRzID8/IFtdKSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGNvbXBvbmVudEZpbGVJZCA9IGNvbXBvbmVudFByZWZhYkZpbGVJZChjb21wb25lbnQpO1xyXG4gICAgICAgICAgICBpZiAoIWNvbXBvbmVudEZpbGVJZCkge1xyXG4gICAgICAgICAgICAgICAgY29udGludWU7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKGNvbXBvbmVudEZpbGVJZHMuaGFzKGNvbXBvbmVudEZpbGVJZCkpIHtcclxuICAgICAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcihgUHJlZmFiIOWGheWtmOWcqOmHjeWkjee7hOS7tiBmaWxlSWTvvJoke2NvbXBvbmVudEZpbGVJZH1gKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBjb21wb25lbnRGaWxlSWRzLmFkZChjb21wb25lbnRGaWxlSWQpO1xyXG4gICAgICAgIH1cclxuICAgIH0pO1xyXG4gICAgcmV0dXJuIHJlc3VsdDtcclxufVxyXG5cclxuZnVuY3Rpb24gcHJlZmFiRWRpdGluZ1N0YXRlKFxyXG4gICAgZXhwZWN0ZWRVdWlkOiBzdHJpbmcsXHJcbiAgICBleHBlY3RlZFJvb3RGaWxlSWQ/OiBzdHJpbmcsXHJcbik6IFByZWZhYkVkaXRpbmdTdGF0ZSB7XHJcbiAgICBjb25zdCBjY2VBcGkgPSAoZ2xvYmFsVGhpcyBhcyBhbnkpLmNjZTtcclxuICAgIGNvbnN0IG1vZGUgPSBTdHJpbmcoY2NlQXBpPy5TY2VuZUZhY2FkZU1hbmFnZXI/LnF1ZXJ5TW9kZT8uKCkgPz8gJycpO1xyXG4gICAgY29uc3QgY3VycmVudFV1aWQgPSBTdHJpbmcoY2NlQXBpPy5TY2VuZUZhY2FkZU1hbmFnZXI/LnF1ZXJ5Q3VycmVudFNjZW5lVXVpZD8uKCkgPz8gJycpO1xyXG4gICAgY29uc3Qgcm9vdCA9IGNjZUFwaT8uU2NlbmU/LnJvb3ROb2RlID8/IG51bGw7XHJcbiAgICBjb25zdCByb290RmlsZUlkID0gbm9kZVByZWZhYkZpbGVJZChyb290KTtcclxuICAgIGxldCByZWFzb24gPSAnJztcclxuICAgIGlmIChtb2RlICE9PSAncHJlZmFiJykge1xyXG4gICAgICAgIHJlYXNvbiA9IGDlvZPliY3nvJbovpHmqKHlvI/kuLogJHttb2RlIHx8ICd1bmtub3duJ33vvIzlsJrmnKrov5vlhaUgUHJlZmFiYDtcclxuICAgIH0gZWxzZSBpZiAoY3VycmVudFV1aWQgIT09IGV4cGVjdGVkVXVpZCkge1xyXG4gICAgICAgIHJlYXNvbiA9IGDlvZPliY3otYTmupAgVVVJRCDkuI7nm67moIcgUHJlZmFiIOS4jeS4gOiHtGA7XHJcbiAgICB9IGVsc2UgaWYgKCFyb290KSB7XHJcbiAgICAgICAgcmVhc29uID0gJ1ByZWZhYiDmoLnoioLngrnlsJrmnKrlsLHnu6onO1xyXG4gICAgfSBlbHNlIGlmIChleHBlY3RlZFJvb3RGaWxlSWQgJiYgcm9vdEZpbGVJZCAhPT0gZXhwZWN0ZWRSb290RmlsZUlkKSB7XHJcbiAgICAgICAgcmVhc29uID0gJ1ByZWZhYiDmoLnoioLngrkgZmlsZUlkIOS4juadpea6kOiusOW9leS4jeS4gOiHtCc7XHJcbiAgICB9XHJcbiAgICByZXR1cm4ge1xyXG4gICAgICAgIHJlYWR5OiAhcmVhc29uLFxyXG4gICAgICAgIG1vZGUsXHJcbiAgICAgICAgY3VycmVudFV1aWQsXHJcbiAgICAgICAgcm9vdFV1aWQ6IHJvb3Q/LnV1aWQsXHJcbiAgICAgICAgcm9vdEZpbGVJZCxcclxuICAgICAgICByZWFzb246IHJlYXNvbiB8fCB1bmRlZmluZWQsXHJcbiAgICB9O1xyXG59XHJcblxyXG5mdW5jdGlvbiBnZW5lcmF0ZVByZWZhYkZpbGVJZCgpOiBzdHJpbmcge1xyXG4gICAgY29uc3QgZ2VuZXJhdGVkID0gKGdsb2JhbFRoaXMgYXMgYW55KS5FZGl0b3I/LlV0aWxzPy5VVUlEPy5nZW5lcmF0ZT8uKHRydWUpO1xyXG4gICAgaWYgKHR5cGVvZiBnZW5lcmF0ZWQgPT09ICdzdHJpbmcnICYmIGdlbmVyYXRlZC5sZW5ndGggPiAwKSB7XHJcbiAgICAgICAgcmV0dXJuIGdlbmVyYXRlZDtcclxuICAgIH1cclxuICAgIC8vIFVuaXQtdGVzdC9oZWFkbGVzcyBmYWxsYmFjay4gVGhlIHJlYWwgQ3JlYXRvciBzY2VuZSBwcm9jZXNzIGFsd2F5cyB1c2VzXHJcbiAgICAvLyBFZGl0b3IuVXRpbHMuVVVJRC5nZW5lcmF0ZSh0cnVlKSwgc28gcHJvZHVjdGlvbiBJRHMgZm9sbG93IENyZWF0b3IncyBvd24gZm9ybWF0LlxyXG4gICAgcmV0dXJuIGBmaWdtYSR7RGF0ZS5ub3coKS50b1N0cmluZygzNil9JHtNYXRoLnJhbmRvbSgpLnRvU3RyaW5nKDM2KS5zbGljZSgyLCAxNCl9YDtcclxufVxyXG5cclxuZnVuY3Rpb24gZW5zdXJlTm9kZVByZWZhYkluZm8obm9kZTogYW55LCBwcmVmYWJSb290OiBhbnksIGNjOiBhbnkpOiBzdHJpbmcge1xyXG4gICAgbGV0IGZpbGVJZCA9IG5vZGVQcmVmYWJGaWxlSWQobm9kZSk7XHJcbiAgICBpZiAoZmlsZUlkKSB7XHJcbiAgICAgICAgcmV0dXJuIGZpbGVJZDtcclxuICAgIH1cclxuICAgIGNvbnN0IGNjZUFwaSA9IChnbG9iYWxUaGlzIGFzIGFueSkuY2NlO1xyXG4gICAgY2NlQXBpPy5QcmVmYWI/Lm9uQWRkTm9kZT8uKG5vZGUpO1xyXG4gICAgZmlsZUlkID0gbm9kZVByZWZhYkZpbGVJZChub2RlKTtcclxuICAgIGlmIChmaWxlSWQpIHtcclxuICAgICAgICByZXR1cm4gZmlsZUlkO1xyXG4gICAgfVxyXG4gICAgY29uc3QgUHJlZmFiSW5mbyA9IGNjLlByZWZhYj8uX3V0aWxzPy5QcmVmYWJJbmZvID8/IGNjLlByZWZhYkluZm87XHJcbiAgICBpZiAoIVByZWZhYkluZm8pIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ0NvY29zIDMuOC43IFByZWZhYkluZm8gQVBJIOS4jeWPr+eUqO+8jOaXoOazleS4uuaWsOiKgueCueeUn+aIkOeos+WumiBmaWxlSWTjgIInKTtcclxuICAgIH1cclxuICAgIGNvbnN0IGluZm8gPSBuZXcgUHJlZmFiSW5mbygpO1xyXG4gICAgaW5mby5yb290ID0gcHJlZmFiUm9vdDtcclxuICAgIGluZm8uYXNzZXQgPSBwcmVmYWJSb290Py5fcHJlZmFiPy5hc3NldCA/PyBudWxsO1xyXG4gICAgaW5mby5maWxlSWQgPSBnZW5lcmF0ZVByZWZhYkZpbGVJZCgpO1xyXG4gICAgaW5mby5pbnN0YW5jZSA9IG51bGw7XHJcbiAgICBpbmZvLnRhcmdldE92ZXJyaWRlcyA9IG51bGw7XHJcbiAgICBub2RlLl9wcmVmYWIgPSBpbmZvO1xyXG4gICAgcmV0dXJuIGluZm8uZmlsZUlkO1xyXG59XHJcblxyXG5mdW5jdGlvbiBlbnN1cmVDb21wb25lbnRQcmVmYWJJbmZvKGNvbXBvbmVudDogYW55LCBjYzogYW55KTogc3RyaW5nIHtcclxuICAgIGxldCBmaWxlSWQgPSBjb21wb25lbnRQcmVmYWJGaWxlSWQoY29tcG9uZW50KTtcclxuICAgIGlmIChmaWxlSWQpIHtcclxuICAgICAgICByZXR1cm4gZmlsZUlkO1xyXG4gICAgfVxyXG4gICAgY29uc3QgY2NlQXBpID0gKGdsb2JhbFRoaXMgYXMgYW55KS5jY2U7XHJcbiAgICBjY2VBcGk/LlByZWZhYj8ub25BZGRDb21wb25lbnQ/Lihjb21wb25lbnQpO1xyXG4gICAgZmlsZUlkID0gY29tcG9uZW50UHJlZmFiRmlsZUlkKGNvbXBvbmVudCk7XHJcbiAgICBpZiAoZmlsZUlkKSB7XHJcbiAgICAgICAgcmV0dXJuIGZpbGVJZDtcclxuICAgIH1cclxuICAgIGNvbnN0IENvbXBQcmVmYWJJbmZvID0gY2MuUHJlZmFiPy5fdXRpbHM/LkNvbXBQcmVmYWJJbmZvID8/IGNjLkNvbXBQcmVmYWJJbmZvO1xyXG4gICAgaWYgKCFDb21wUHJlZmFiSW5mbykge1xyXG4gICAgICAgIHRocm93IG5ldyBFcnJvcignQ29jb3MgMy44LjcgQ29tcFByZWZhYkluZm8gQVBJIOS4jeWPr+eUqO+8jOaXoOazleS4uuaWsOe7hOS7tueUn+aIkOeos+WumiBmaWxlSWTjgIInKTtcclxuICAgIH1cclxuICAgIGNvbnN0IGluZm8gPSBuZXcgQ29tcFByZWZhYkluZm8oKTtcclxuICAgIGluZm8uZmlsZUlkID0gZ2VuZXJhdGVQcmVmYWJGaWxlSWQoKTtcclxuICAgIGNvbXBvbmVudC5fX3ByZWZhYiA9IGluZm87XHJcbiAgICByZXR1cm4gaW5mby5maWxlSWQ7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHNldFBhcmVudEtlZXBpbmdXb3JsZChub2RlOiBhbnksIHBhcmVudDogYW55KTogdm9pZCB7XHJcbiAgICBpZiAodHlwZW9mIG5vZGUuc2V0UGFyZW50ID09PSAnZnVuY3Rpb24nKSB7XHJcbiAgICAgICAgbm9kZS5zZXRQYXJlbnQocGFyZW50LCB0cnVlKTtcclxuICAgIH0gZWxzZSB7XHJcbiAgICAgICAgbm9kZS5wYXJlbnQgPSBwYXJlbnQ7XHJcbiAgICB9XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGlzR2VuZXJhdGVkSGVscGVyTm9kZShjaGlsZDogYW55LCBwYXJlbnQ6IGFueSwgY2M6IGFueSk6IGJvb2xlYW4ge1xyXG4gICAgaWYgKG5hdGl2ZVByZWZhYklkZW50aXR5KGNoaWxkKSkgcmV0dXJuIGZhbHNlO1xyXG4gICAgaWYgKGNoaWxkLm5hbWUgPT09IEJBQ0tHUk9VTkRfTk9ERV9OQU1FXHJcbiAgICAgICAgfHwgY2hpbGQubmFtZSA9PT0gVElMRURfTUFTS19OT0RFX05BTUVcclxuICAgICAgICB8fCBjaGlsZC5uYW1lID09PSBUSUxFRF9TUFJJVEVfTk9ERV9OQU1FXHJcbiAgICAgICAgfHwgY2hpbGQubmFtZSA9PT0gT1ZFUkZMT1dfU1BSSVRFX05PREVfTkFNRVxyXG4gICAgICAgIHx8IGNoaWxkLm5hbWUgPT09ICdfX0ZpZ21hQ29udGVudCcpIHtcclxuICAgICAgICByZXR1cm4gdHJ1ZTtcclxuICAgIH1cclxuICAgIGlmIChjaGlsZC5uYW1lID09PSAndmlldycgJiYgcGFyZW50LmdldENvbXBvbmVudD8uKGNjLlNjcm9sbFZpZXcpKSB7XHJcbiAgICAgICAgcmV0dXJuIHRydWU7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gY2hpbGQubmFtZSA9PT0gJ2NvbnRlbnQnXHJcbiAgICAgICAgJiYgcGFyZW50Lm5hbWUgPT09ICd2aWV3J1xyXG4gICAgICAgICYmIHBhcmVudC5wYXJlbnQ/LmdldENvbXBvbmVudD8uKGNjLlNjcm9sbFZpZXcpO1xyXG59XHJcblxyXG5mdW5jdGlvbiByZW1vdmVNYXBwZWROb2RlVHJlZShcclxuICAgIG5vZGU6IGFueSxcclxuICAgIHN1cnZpdm9yUGFyZW50OiBhbnksXHJcbiAgICBzdGFsZVV1aWRzOiBTZXQ8c3RyaW5nPixcclxuICAgIGNjOiBhbnksXHJcbik6IG51bWJlciB7XHJcbiAgICBsZXQgcmVtb3ZlZCA9IDE7XHJcbiAgICBpZiAoIW5hdGl2ZVByZWZhYklkZW50aXR5KG5vZGUpKSB7XHJcbiAgICAgICAgcmVtb3ZlT3duZWRQcmVmYWJBdHRhY2htZW50KG5vZGUpO1xyXG4gICAgICAgIGZvciAoY29uc3QgY2hpbGQgb2YgWy4uLm5vZGUuY2hpbGRyZW5dKSB7XHJcbiAgICAgICAgICAgIGlmIChzdGFsZVV1aWRzLmhhcyhjaGlsZC51dWlkKSB8fCBpc0dlbmVyYXRlZEhlbHBlck5vZGUoY2hpbGQsIG5vZGUsIGNjKSkge1xyXG4gICAgICAgICAgICAgICAgcmVtb3ZlZCArPSByZW1vdmVNYXBwZWROb2RlVHJlZShjaGlsZCwgc3Vydml2b3JQYXJlbnQsIHN0YWxlVXVpZHMsIGNjKTtcclxuICAgICAgICAgICAgfSBlbHNlIGlmIChzdXJ2aXZvclBhcmVudCkge1xyXG4gICAgICAgICAgICAgICAgc2V0UGFyZW50S2VlcGluZ1dvcmxkKGNoaWxkLCBzdXJ2aXZvclBhcmVudCk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICB9XHJcbiAgICB9XHJcbiAgICBub2RlLmFjdGl2ZSA9IGZhbHNlO1xyXG4gICAgbm9kZS5yZW1vdmVGcm9tUGFyZW50KCk7XHJcbiAgICBub2RlLmRlc3Ryb3koKTtcclxuICAgIHJldHVybiByZW1vdmVkO1xyXG59XHJcblxyXG5mdW5jdGlvbiBub3JtYWxpemVTY2VuZVNwZWMoc3BlYzogU2NlbmVOb2RlU3BlYyk6IFNjZW5lTm9kZVNwZWMge1xyXG4gICAgY29uc3QgYWN0aW9uID0gbm9ybWFsaXplSW1wb3J0QWN0aW9uKHNwZWMuYWN0aW9uIGFzIHVua25vd24pO1xyXG4gICAgY29uc3Qga2luZCA9IGtpbmRGb3JJbXBvcnRBY3Rpb24oc3BlYy5raW5kLCBhY3Rpb24pO1xyXG4gICAgaWYgKGFjdGlvbiA9PT0gJ2VtcHR5Jykge1xyXG4gICAgICAgIC8vIEFuIGVtcHR5IG5vZGUgb3ducyBpdHMgZnJhbWUgb25seSwgZXZlbiBpZiBhbiBvbGRlciBwYW5lbCBzdXBwbGllZCBhXHJcbiAgICAgICAgLy8gY2FjaGVkIHZpc3VhbCwgbmVzdGVkIFByZWZhYiwgb3IgYWxpYXNlcyBmb3IgZm9sZGVkIHNvdXJjZSBjaGlsZHJlbi5cclxuICAgICAgICByZXR1cm4geyAuLi5zcGVjLCBhY3Rpb24sIGtpbmQsIHByZWZhYjogdW5kZWZpbmVkLCBwcmVmYWJGaXRUb0ZyYW1lOiBmYWxzZSxcclxuICAgICAgICAgICAgYWxpYXNGaWdtYUlkczogdW5kZWZpbmVkLCBmbGF0dGVuQm91bmRhcnk6IHRydWUsIGNoaWxkcmVuOiBbXSB9O1xyXG4gICAgfVxyXG4gICAgY29uc3QgY2hpbGRyZW4gPSBBcnJheS5pc0FycmF5KHNwZWMuY2hpbGRyZW4pID8gc3BlYy5jaGlsZHJlbiA6IFtdO1xyXG4gICAgcmV0dXJuIHtcclxuICAgICAgICAuLi5zcGVjLFxyXG4gICAgICAgIGFjdGlvbixcclxuICAgICAgICBraW5kLFxyXG4gICAgICAgIGNoaWxkcmVuOiBzcGVjLnByZWZhYiB8fCBpc1Rlcm1pbmFsQWN0aW9uKGFjdGlvbikgfHwgc3BlYy5mbGF0dGVuQm91bmRhcnkgPT09IHRydWVcclxuICAgICAgICAgICAgPyBbXVxyXG4gICAgICAgICAgICA6IGNoaWxkcmVuLm1hcCgoY2hpbGQpID0+IG5vcm1hbGl6ZVNjZW5lU3BlYyhjaGlsZCkpLFxyXG4gICAgfTtcclxufVxyXG5cclxuZnVuY3Rpb24gZmlnbWFJZHNGb3JTcGVjKHNwZWM6IFNjZW5lTm9kZVNwZWMpOiBzdHJpbmdbXSB7XHJcbiAgICBjb25zdCBpZHMgPSBbc3BlYy5maWdtYUlkLCAuLi4oc3BlYy5hbGlhc0ZpZ21hSWRzID8/IFtdKV1cclxuICAgICAgICAuZmlsdGVyKChpZCk6IGlkIGlzIHN0cmluZyA9PiB0eXBlb2YgaWQgPT09ICdzdHJpbmcnICYmIGlkLmxlbmd0aCA+IDAgJiYgaWQgIT09ICdfX3Jvb3RfXycpO1xyXG4gICAgcmV0dXJuIFsuLi5uZXcgU2V0KGlkcyldO1xyXG59XHJcblxyXG5mdW5jdGlvbiBhbGlhc0ZpZ21hSWRzRm9yU3BlYyhzcGVjOiBTY2VuZU5vZGVTcGVjKTogc3RyaW5nW10ge1xyXG4gICAgcmV0dXJuIGZpZ21hSWRzRm9yU3BlYyhzcGVjKS5maWx0ZXIoKGZpZ21hSWQpID0+IGZpZ21hSWQgIT09IHNwZWMuZmlnbWFJZCk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGV4aXN0aW5nVXVpZEZvclNwZWMoXHJcbiAgICBleGlzdGluZ01hcDogUmVjb3JkPHN0cmluZywgc3RyaW5nPixcclxuICAgIHNwZWM6IFNjZW5lTm9kZVNwZWMsXHJcbik6IHN0cmluZyB8IHVuZGVmaW5lZCB7XHJcbiAgICBmb3IgKGNvbnN0IGZpZ21hSWQgb2YgZmlnbWFJZHNGb3JTcGVjKHNwZWMpKSB7XHJcbiAgICAgICAgY29uc3QgdXVpZCA9IGV4aXN0aW5nTWFwW2ZpZ21hSWRdO1xyXG4gICAgICAgIGlmICh1dWlkKSB7XHJcbiAgICAgICAgICAgIHJldHVybiB1dWlkO1xyXG4gICAgICAgIH1cclxuICAgIH1cclxuICAgIHJldHVybiB1bmRlZmluZWQ7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGZsYXR0ZW5zRGVzY2VuZGFudHMoc3BlYzogU2NlbmVOb2RlU3BlYyk6IGJvb2xlYW4ge1xyXG4gICAgaWYgKHNwZWMucHJlZmFiKSByZXR1cm4gdHJ1ZTtcclxuICAgIGlmICh0eXBlb2Ygc3BlYy5mbGF0dGVuQm91bmRhcnkgPT09ICdib29sZWFuJykge1xyXG4gICAgICAgIHJldHVybiBzcGVjLmZsYXR0ZW5Cb3VuZGFyeTtcclxuICAgIH1cclxuICAgIC8vIEJhY2t3YXJkIGNvbXBhdGliaWxpdHkgZm9yIFNjZW5lU3BlY3MgcGVyc2lzdGVkIGJ5IGltcG9ydGVyIHZlcnNpb25zXHJcbiAgICAvLyBiZWZvcmUgZmxhdHRlbkJvdW5kYXJ5IHdhcyBpbnRyb2R1Y2VkLiBOZXcgcGxhbnMgYWx3YXlzIHNldCB0aGUgZmxhZyBzb1xyXG4gICAgLy8gZm9sZGVkIExhYmVscyBhbmQgb3RoZXIgcHJvbW90ZWQgdmlzdWFscyB1c2UgdGhlIHNhbWUgY2xlYW51cCBzZW1hbnRpY3MuXHJcbiAgICByZXR1cm4gc3BlYy5hY3Rpb24gPT09ICdyZW5kZXInXHJcbiAgICAgICAgfHwgKHNwZWMuYWN0aW9uID09PSAnZ2VuZXJhdGUnICYmIEJvb2xlYW4oc3BlYy5zcHJpdGUpICYmIHNwZWMuY2hpbGRyZW4ubGVuZ3RoID09PSAwKTtcclxufVxyXG5cclxuZnVuY3Rpb24gcmVtb3ZlQ29sbGFwc2VkTWFwcGVkRGVzY2VuZGFudHMoXHJcbiAgICBpbXBvcnRSb290OiBhbnksXHJcbiAgICBleGlzdGluZ01hcDogUmVjb3JkPHN0cmluZywgc3RyaW5nPixcclxuICAgIGN1cnJlbnRNYXA6IFJlY29yZDxzdHJpbmcsIHN0cmluZz4sXHJcbiAgICBzcGVjczogU2NlbmVOb2RlU3BlY1tdLFxyXG4gICAgY2M6IGFueSxcclxuKTogbnVtYmVyIHtcclxuICAgIGNvbnN0IHJldGFpbmVkVXVpZHMgPSBuZXcgU2V0KE9iamVjdC52YWx1ZXMoY3VycmVudE1hcCkpO1xyXG4gICAgY29uc3QgYm91bmRhcnlTcGVjczogQXJyYXk8e1xyXG4gICAgICAgIGZpZ21hSWQ6IHN0cmluZztcclxuICAgICAgICByZW1vdmVzQWxsTWFwcGVkRGVzY2VuZGFudHM6IGJvb2xlYW47XHJcbiAgICAgICAgYWxpYXNGaWdtYUlkczogU2V0PHN0cmluZz47XHJcbiAgICAgICAgcHJvdGVjdE1hbnVhbENvbXBvbmVudHM6IGJvb2xlYW47XHJcbiAgICB9PiA9IFtdO1xyXG4gICAgY29uc3QgY29sbGVjdEJvdW5kYXJpZXMgPSAobm9kZXM6IFNjZW5lTm9kZVNwZWNbXSkgPT4ge1xyXG4gICAgICAgIGZvciAoY29uc3Qgc3BlYyBvZiBub2Rlcykge1xyXG4gICAgICAgICAgICBpZiAoZmxhdHRlbnNEZXNjZW5kYW50cyhzcGVjKSkge1xyXG4gICAgICAgICAgICAgICAgYm91bmRhcnlTcGVjcy5wdXNoKHtcclxuICAgICAgICAgICAgICAgICAgICBmaWdtYUlkOiBzcGVjLmZpZ21hSWQsXHJcbiAgICAgICAgICAgICAgICAgICAgcmVtb3Zlc0FsbE1hcHBlZERlc2NlbmRhbnRzOiB0cnVlLFxyXG4gICAgICAgICAgICAgICAgICAgIGFsaWFzRmlnbWFJZHM6IG5ldyBTZXQoKSxcclxuICAgICAgICAgICAgICAgICAgICBwcm90ZWN0TWFudWFsQ29tcG9uZW50czogQm9vbGVhbihzcGVjLnByZWZhYikgfHwgc3BlYy5hY3Rpb24gPT09ICdlbXB0eScsXHJcbiAgICAgICAgICAgICAgICB9KTtcclxuICAgICAgICAgICAgICAgIGNvbnRpbnVlO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGNvbnN0IGFsaWFzRmlnbWFJZHMgPSBhbGlhc0ZpZ21hSWRzRm9yU3BlYyhzcGVjKTtcclxuICAgICAgICAgICAgaWYgKGFsaWFzRmlnbWFJZHMubGVuZ3RoKSB7XHJcbiAgICAgICAgICAgICAgICBib3VuZGFyeVNwZWNzLnB1c2goe1xyXG4gICAgICAgICAgICAgICAgICAgIGZpZ21hSWQ6IHNwZWMuZmlnbWFJZCxcclxuICAgICAgICAgICAgICAgICAgICByZW1vdmVzQWxsTWFwcGVkRGVzY2VuZGFudHM6IGZhbHNlLFxyXG4gICAgICAgICAgICAgICAgICAgIGFsaWFzRmlnbWFJZHM6IG5ldyBTZXQoYWxpYXNGaWdtYUlkcyksXHJcbiAgICAgICAgICAgICAgICAgICAgcHJvdGVjdE1hbnVhbENvbXBvbmVudHM6IGZhbHNlLFxyXG4gICAgICAgICAgICAgICAgfSk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgY29sbGVjdEJvdW5kYXJpZXMoc3BlYy5jaGlsZHJlbik7XHJcbiAgICAgICAgfVxyXG4gICAgfTtcclxuICAgIGNvbGxlY3RCb3VuZGFyaWVzKHNwZWNzKTtcclxuICAgIGNvbnN0IGJvdW5kYXJpZXMgPSBib3VuZGFyeVNwZWNzXHJcbiAgICAgICAgLm1hcCgoYm91bmRhcnkpID0+ICh7XHJcbiAgICAgICAgICAgIC4uLmJvdW5kYXJ5LFxyXG4gICAgICAgICAgICBub2RlOiBjdXJyZW50TWFwW2JvdW5kYXJ5LmZpZ21hSWRdXHJcbiAgICAgICAgICAgICAgICA/IGZpbmRCeVV1aWQoaW1wb3J0Um9vdCwgY3VycmVudE1hcFtib3VuZGFyeS5maWdtYUlkXSlcclxuICAgICAgICAgICAgICAgIDogbnVsbCxcclxuICAgICAgICB9KSlcclxuICAgICAgICAuZmlsdGVyKChib3VuZGFyeSk6IGJvdW5kYXJ5IGlzIHR5cGVvZiBib3VuZGFyeSAmIHsgbm9kZTogYW55IH0gPT4gQm9vbGVhbihib3VuZGFyeS5ub2RlKSk7XHJcbiAgICBpZiAoIWJvdW5kYXJpZXMubGVuZ3RoKSB7XHJcbiAgICAgICAgcmV0dXJuIDA7XHJcbiAgICB9XHJcbiAgICBjb25zdCBzdGFsZU5vZGVzID0gbmV3IE1hcDxzdHJpbmcsIGFueT4oKTtcclxuICAgIGNvbnN0IGd1YXJkZWRTdGFsZU5vZGVzID0gbmV3IFNldDxhbnk+KCk7XHJcbiAgICBmb3IgKGNvbnN0IFtmaWdtYUlkLCB1dWlkXSBvZiBPYmplY3QuZW50cmllcyhleGlzdGluZ01hcCkpIHtcclxuICAgICAgICBpZiAoZmlnbWFJZCA9PT0gJ19fcm9vdF9fJyB8fCByZXRhaW5lZFV1aWRzLmhhcyh1dWlkKSkge1xyXG4gICAgICAgICAgICBjb250aW51ZTtcclxuICAgICAgICB9XHJcbiAgICAgICAgZm9yIChjb25zdCBib3VuZGFyeSBvZiBib3VuZGFyaWVzKSB7XHJcbiAgICAgICAgICAgIGlmICghYm91bmRhcnkucmVtb3Zlc0FsbE1hcHBlZERlc2NlbmRhbnRzXHJcbiAgICAgICAgICAgICAgICAmJiAhYm91bmRhcnkuYWxpYXNGaWdtYUlkcy5oYXMoZmlnbWFJZCkpIHtcclxuICAgICAgICAgICAgICAgIGNvbnRpbnVlO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGNvbnN0IG5vZGUgPSBmaW5kQnlVdWlkKGJvdW5kYXJ5Lm5vZGUsIHV1aWQpO1xyXG4gICAgICAgICAgICBpZiAobm9kZSAmJiBub2RlICE9PSBib3VuZGFyeS5ub2RlKSB7XHJcbiAgICAgICAgICAgICAgICBzdGFsZU5vZGVzLnNldChub2RlLnV1aWQsIG5vZGUpO1xyXG4gICAgICAgICAgICAgICAgaWYgKGJvdW5kYXJ5LnByb3RlY3RNYW51YWxDb21wb25lbnRzKSBndWFyZGVkU3RhbGVOb2Rlcy5hZGQobm9kZSk7XHJcbiAgICAgICAgICAgICAgICBicmVhaztcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgIH1cclxuICAgIH1cclxuICAgIGlmICghc3RhbGVOb2Rlcy5zaXplKSB7XHJcbiAgICAgICAgcmV0dXJuIDA7XHJcbiAgICB9XHJcbiAgICBjb25zdCBzdGFsZVV1aWRzID0gbmV3IFNldChzdGFsZU5vZGVzLmtleXMoKSk7XHJcbiAgICBjb25zdCBnZW5lcmF0ZWRUeXBlcyA9IFtjYy5VSVRyYW5zZm9ybSwgY2MuTGFiZWxPdXRsaW5lLCBjYy5NYXNrLCBjYy5HcmFwaGljcywgY2MuU3ByaXRlLCBjYy5MYWJlbCxcclxuICAgICAgICBjYy5SaWNoVGV4dCwgY2MuTGF5b3V0LCBjYy5TY3JvbGxWaWV3LCBjYy5CdXR0b24sIGNjLlVJT3BhY2l0eV07XHJcbiAgICBmb3IgKGNvbnN0IG5vZGUgb2YgZ3VhcmRlZFN0YWxlTm9kZXMpIHtcclxuICAgICAgICBpZiAobmF0aXZlUHJlZmFiSWRlbnRpdHkobm9kZSkpIGNvbnRpbnVlO1xyXG4gICAgICAgIGlmIChub2RlQ29tcG9uZW50cyhub2RlKS5zb21lKChjb21wb25lbnQpID0+ICFnZW5lcmF0ZWRUeXBlcy5pbmNsdWRlcyhjb21wb25lbnQuY29uc3RydWN0b3IpKSkge1xyXG4gICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoYOW+heabv+aNoueahCBGaWdtYSDlrZDoioLngrnigJwke25vZGUubmFtZX3igJ3lkKvmnInmiYvlt6Xnu4Tku7bvvIzlt7LlgZzmraLlr7zlhaXjgIJgKTtcclxuICAgICAgICB9XHJcbiAgICB9XHJcbiAgICBsZXQgcmVtb3ZlZCA9IDA7XHJcbiAgICBmb3IgKGNvbnN0IG5vZGUgb2Ygc3RhbGVOb2Rlcy52YWx1ZXMoKSkge1xyXG4gICAgICAgIGlmICghbm9kZS5wYXJlbnQgfHwgc3RhbGVVdWlkcy5oYXMobm9kZS5wYXJlbnQudXVpZCkpIHtcclxuICAgICAgICAgICAgY29udGludWU7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHJlbW92ZWQgKz0gcmVtb3ZlTWFwcGVkTm9kZVRyZWUobm9kZSwgbm9kZS5wYXJlbnQsIHN0YWxlVXVpZHMsIGNjKTtcclxuICAgIH1cclxuICAgIHJldHVybiByZW1vdmVkO1xyXG59XHJcblxyXG5mdW5jdGlvbiBtZXJnZVByZXNlcnZlZE1hcHBpbmdzKFxyXG4gICAgaW1wb3J0Um9vdDogYW55LFxyXG4gICAgZXhpc3RpbmdNYXA6IFJlY29yZDxzdHJpbmcsIHN0cmluZz4sXHJcbiAgICBjdXJyZW50TWFwOiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmc+LFxyXG4gICAgZW1wdHlOb2RlVXVpZHM6IFJlYWRvbmx5U2V0PHN0cmluZz4sXHJcbik6IHZvaWQge1xyXG4gICAgZm9yIChjb25zdCBbZmlnbWFJZCwgdXVpZF0gb2YgT2JqZWN0LmVudHJpZXMoZXhpc3RpbmdNYXApKSB7XHJcbiAgICAgICAgLy8gRG8gbm90IHJlc3VycmVjdCBhbGlhc2VzIG9mIGNoaWxkcmVuIGZvcm1lcmx5IGZvbGRlZCBpbnRvIGFuIGVtcHR5IG5vZGUuXHJcbiAgICAgICAgaWYgKGZpZ21hSWQgPT09ICdfX3Jvb3RfXycgfHwgY3VycmVudE1hcFtmaWdtYUlkXSB8fCBlbXB0eU5vZGVVdWlkcy5oYXModXVpZCkpIHtcclxuICAgICAgICAgICAgY29udGludWU7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGlmIChmaW5kQnlVdWlkKGltcG9ydFJvb3QsIHV1aWQpKSB7XHJcbiAgICAgICAgICAgIGN1cnJlbnRNYXBbZmlnbWFJZF0gPSB1dWlkO1xyXG4gICAgICAgIH1cclxuICAgIH1cclxufVxyXG5cclxuZnVuY3Rpb24gc2FsdmFnZUV4aXN0aW5nTWFwcGVkTm9kZXMoXHJcbiAgICBjb250YWluZXI6IGFueSxcclxuICAgIHN1cnZpdm9yUGFyZW50OiBhbnksXHJcbiAgICBleGlzdGluZ1V1aWRzOiBTZXQ8c3RyaW5nPixcclxuKTogdm9pZCB7XHJcbiAgICBmb3IgKGNvbnN0IGNoaWxkIG9mIFsuLi5jb250YWluZXIuY2hpbGRyZW5dKSB7XHJcbiAgICAgICAgaWYgKGV4aXN0aW5nVXVpZHMuaGFzKGNoaWxkLnV1aWQpKSB7XHJcbiAgICAgICAgICAgIHNldFBhcmVudEtlZXBpbmdXb3JsZChjaGlsZCwgc3Vydml2b3JQYXJlbnQpO1xyXG4gICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgIHNhbHZhZ2VFeGlzdGluZ01hcHBlZE5vZGVzKGNoaWxkLCBzdXJ2aXZvclBhcmVudCwgZXhpc3RpbmdVdWlkcyk7XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG59XHJcblxyXG5mdW5jdGlvbiBmaW5kQ2FudmFzKHJvb3Q6IGFueSwgQ2FudmFzOiBhbnkpOiBhbnkgfCBudWxsIHtcclxuICAgIGlmIChyb290LmdldENvbXBvbmVudChDYW52YXMpKSB7XHJcbiAgICAgICAgcmV0dXJuIHJvb3Q7XHJcbiAgICB9XHJcbiAgICBmb3IgKGNvbnN0IGNoaWxkIG9mIHJvb3QuY2hpbGRyZW4pIHtcclxuICAgICAgICBjb25zdCBmb3VuZCA9IGZpbmRDYW52YXMoY2hpbGQsIENhbnZhcyk7XHJcbiAgICAgICAgaWYgKGZvdW5kKSB7XHJcbiAgICAgICAgICAgIHJldHVybiBmb3VuZDtcclxuICAgICAgICB9XHJcbiAgICB9XHJcbiAgICByZXR1cm4gbnVsbDtcclxufVxyXG5cclxuZnVuY3Rpb24gcmVtb3ZlR2VuZXJhdGVkQ29tcG9uZW50cyhcclxuICAgIG5vZGU6IGFueSxcclxuICAgIGNsYXNzZXM6IGFueVtdLFxyXG4gICAgcHJlc2VydmVkOiBTZXQ8YW55PixcclxuICAgIGRlZmVycmVkQ2xhc3NlczogYW55W10sXHJcbiAgICByZW1vdmFibGVGaWxlSWRzPzogU2V0PHN0cmluZz4sXHJcbiAgICB3YWl0Rm9yQWxsID0gZmFsc2UsXHJcbik6IGJvb2xlYW4ge1xyXG4gICAgbGV0IG5lZWRzV2FpdCA9IGZhbHNlO1xyXG4gICAgZm9yIChjb25zdCB0eXBlIG9mIGNsYXNzZXMpIHtcclxuICAgICAgICBpZiAocHJlc2VydmVkLmhhcyh0eXBlKSkge1xyXG4gICAgICAgICAgICBjb250aW51ZTtcclxuICAgICAgICB9XHJcbiAgICAgICAgY29uc3QgY29tcG9uZW50ID0gbm9kZS5nZXRDb21wb25lbnQodHlwZSk7XHJcbiAgICAgICAgaWYgKGNvbXBvbmVudCkge1xyXG4gICAgICAgICAgICBpZiAocmVtb3ZhYmxlRmlsZUlkcykge1xyXG4gICAgICAgICAgICAgICAgY29uc3QgZmlsZUlkID0gY29tcG9uZW50UHJlZmFiRmlsZUlkKGNvbXBvbmVudCk7XHJcbiAgICAgICAgICAgICAgICBpZiAoIWZpbGVJZCB8fCAhcmVtb3ZhYmxlRmlsZUlkcy5oYXMoZmlsZUlkKSkge1xyXG4gICAgICAgICAgICAgICAgICAgIGlmIChkZWZlcnJlZENsYXNzZXMuc29tZSgoZGVmZXJyZWRUeXBlKSA9PiBjb21wb25lbnQgaW5zdGFuY2VvZiBkZWZlcnJlZFR5cGUpKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcihcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgIGDoioLngrnigJwke25vZGUubmFtZX3igJ3kuIrnmoQgJHt0eXBlLm5hbWV9IOS4jeaYryBGaWdtYSBJbXBvcnRlciDliJvlu7rnmoTvvIzlt7LlgZzmraLmm7TmlrDku6Xkv53miqTmiYvlt6XlhoXlrrnjgIJgLFxyXG4gICAgICAgICAgICAgICAgICAgICAgICApO1xyXG4gICAgICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgICAgICBjb250aW51ZTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBpZiAod2FpdEZvckFsbCB8fCBkZWZlcnJlZENsYXNzZXMuc29tZSgoZGVmZXJyZWRUeXBlKSA9PiBjb21wb25lbnQgaW5zdGFuY2VvZiBkZWZlcnJlZFR5cGUpKSB7XHJcbiAgICAgICAgICAgICAgICBuZWVkc1dhaXQgPSB0cnVlO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIG5vZGUucmVtb3ZlQ29tcG9uZW50KGNvbXBvbmVudCk7XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG4gICAgcmV0dXJuIG5lZWRzV2FpdDtcclxufVxyXG5cclxuYXN5bmMgZnVuY3Rpb24gcmVtb3ZlT2Jzb2xldGVMYWJlbE91dGxpbmUobm9kZTogYW55LCBjYzogYW55KTogUHJvbWlzZTx2b2lkPiB7XHJcbiAgICBjb25zdCBvdXRsaW5lID0gbm9kZS5nZXRDb21wb25lbnQoY2MuTGFiZWxPdXRsaW5lKTtcclxuICAgIGlmICghb3V0bGluZSkge1xyXG4gICAgICAgIHJldHVybjtcclxuICAgIH1cclxuICAgIC8vIExhYmVsT3V0bGluZSB3YXMgdXNlZCBieSBvbGRlciBpbXBvcnRlciB2ZXJzaW9ucy4gQ29jb3MgZGVzdHJveXNcclxuICAgIC8vIGNvbXBvbmVudHMgYXQgdGhlIGVuZCBvZiB0aGUgZnJhbWUgYW5kIGl0cyBvbkRpc2FibGUoKSB3cml0ZXMgYmFjayB0b1xyXG4gICAgLy8gTGFiZWwuZW5hYmxlT3V0bGluZSwgc28gbGV0IHRoYXQgbGlmZWN5Y2xlIGZpbmlzaCBiZWZvcmUgZWl0aGVyXHJcbiAgICAvLyByZWNvbmZpZ3VyaW5nIG9yIHJlbW92aW5nIHRoZSBMYWJlbCBjb21wb25lbnQuXHJcbiAgICBub2RlLnJlbW92ZUNvbXBvbmVudChvdXRsaW5lKTtcclxuICAgIGF3YWl0IHdhaXRGb3JEZWZlcnJlZENvbXBvbmVudFJlbW92YWwoKTtcclxufVxyXG5cclxuZnVuY3Rpb24gZGVzaXJlZEdlbmVyYXRlZENvbXBvbmVudHMoc3BlYzogU2NlbmVOb2RlU3BlYywgY2M6IGFueSwgbm9kZTogYW55LCB0ZXh0PzogVGV4dFBsYWNlbWVudCk6IFNldDxhbnk+IHtcclxuICAgIGNvbnN0IGRlc2lyZWQgPSBuZXcgU2V0PGFueT4oKTtcclxuICAgIGlmIChzcGVjLmFjdGlvbiA9PT0gJ3JlbmRlcicgfHwgc3BlYy5zcHJpdGUpIHtcclxuICAgICAgICBpZiAoIXVzZXNUaWxlZFNwcml0ZUhlbHBlcihzcGVjKSAmJiAhdXNlc092ZXJmbG93U3ByaXRlSGVscGVyKHNwZWMpKSB7XHJcbiAgICAgICAgICAgIGRlc2lyZWQuYWRkKGNjLlNwcml0ZSk7XHJcbiAgICAgICAgfVxyXG4gICAgfSBlbHNlIGlmICh0ZXh0KSB7XHJcbiAgICAgICAgZGVzaXJlZC5hZGQodGV4dC5yaWNoID8gY2MuUmljaFRleHQgOiBjYy5MYWJlbCk7XHJcbiAgICB9XHJcbiAgICBjb25zdCBsYXlvdXRNb2RlID0gc3BlYy5sYXlvdXQ/Lm1vZGU7XHJcbiAgICBpZiAoc3BlYy5hY3Rpb24gPT09ICdnZW5lcmF0ZScgJiYgbGF5b3V0TW9kZSAmJiBsYXlvdXRNb2RlICE9PSAnTk9ORScpIHtcclxuICAgICAgICBkZXNpcmVkLmFkZChjYy5MYXlvdXQpO1xyXG4gICAgfVxyXG4gICAgaWYgKHNwZWMua2luZCA9PT0gJ2J1dHRvbicgJiYgIWhhc0J1dHRvbkFuY2VzdG9yKG5vZGUsIGNjKSkge1xyXG4gICAgICAgIGRlc2lyZWQuYWRkKGNjLkJ1dHRvbik7XHJcbiAgICB9XHJcbiAgICBpZiAoc3BlYy5vcGFjaXR5IDwgMC45OTkpIHtcclxuICAgICAgICBkZXNpcmVkLmFkZChjYy5VSU9wYWNpdHkpO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIGRlc2lyZWQ7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHdhaXRGb3JEZWZlcnJlZENvbXBvbmVudFJlbW92YWwoKTogUHJvbWlzZTx2b2lkPiB7XHJcbiAgICByZXR1cm4gbmV3IFByb21pc2UoKHJlc29sdmUpID0+IHNldFRpbWVvdXQocmVzb2x2ZSwgMCkpO1xyXG59XHJcblxyXG5pbnRlcmZhY2UgUHJlZmFiT3duZXJzaGlwR3VhcmQge1xyXG4gICAgcHJldmlvdXNIZWxwZXJGaWxlSWRzOiBTZXQ8c3RyaW5nPjtcclxuICAgIHByZXZpb3VzQ29tcG9uZW50RmlsZUlkczogU2V0PHN0cmluZz47XHJcbiAgICBwcmVleGlzdGluZ05vZGVVdWlkczogU2V0PHN0cmluZz47XHJcbiAgICBwcmVleGlzdGluZ0NvbXBvbmVudHM6IFNldDxhbnk+O1xyXG59XHJcblxyXG5mdW5jdGlvbiBpc093bmVkSGVscGVyTm9kZShub2RlOiBhbnksIGd1YXJkOiBQcmVmYWJPd25lcnNoaXBHdWFyZCk6IGJvb2xlYW4ge1xyXG4gICAgY29uc3QgZmlsZUlkID0gbm9kZVByZWZhYkZpbGVJZChub2RlKTtcclxuICAgIHJldHVybiAhZ3VhcmQucHJlZXhpc3RpbmdOb2RlVXVpZHMuaGFzKG5vZGUudXVpZClcclxuICAgICAgICB8fCBCb29sZWFuKGZpbGVJZCAmJiBndWFyZC5wcmV2aW91c0hlbHBlckZpbGVJZHMuaGFzKGZpbGVJZCkpO1xyXG59XHJcblxyXG5mdW5jdGlvbiBhc3NlcnRPd25lZEdlbmVyYXRlZENvbXBvbmVudChcclxuICAgIGNvbXBvbmVudDogYW55LFxyXG4gICAgZ3VhcmQ6IFByZWZhYk93bmVyc2hpcEd1YXJkLFxyXG4gICAgb3duZXJOYW1lOiBzdHJpbmcsXHJcbik6IHZvaWQge1xyXG4gICAgaWYgKCFjb21wb25lbnQgfHwgIWd1YXJkLnByZWV4aXN0aW5nQ29tcG9uZW50cy5oYXMoY29tcG9uZW50KSkge1xyXG4gICAgICAgIHJldHVybjtcclxuICAgIH1cclxuICAgIGNvbnN0IGZpbGVJZCA9IGNvbXBvbmVudFByZWZhYkZpbGVJZChjb21wb25lbnQpO1xyXG4gICAgaWYgKCFmaWxlSWQgfHwgIWd1YXJkLnByZXZpb3VzQ29tcG9uZW50RmlsZUlkcy5oYXMoZmlsZUlkKSkge1xyXG4gICAgICAgIHRocm93IG5ldyBFcnJvcihcclxuICAgICAgICAgICAgYOiKgueCueKAnCR7b3duZXJOYW1lfeKAneS4iueahCAke2NvbXBvbmVudC5jb25zdHJ1Y3Rvcj8ubmFtZSA/PyAnQ29tcG9uZW50J30g5LiN5pivIEZpZ21hIEltcG9ydGVyIOWIm+W7uueahO+8jOW3suWBnOatouabtOaWsOOAgmAsXHJcbiAgICAgICAgKTtcclxuICAgIH1cclxufVxyXG5cclxuZnVuY3Rpb24gYXNzZXJ0T3duZWRIZWxwZXJOb2RlKG5vZGU6IGFueSwgZ3VhcmQ6IFByZWZhYk93bmVyc2hpcEd1YXJkKTogdm9pZCB7XHJcbiAgICBpZiAoIWlzT3duZWRIZWxwZXJOb2RlKG5vZGUsIGd1YXJkKSkge1xyXG4gICAgICAgIHRocm93IG5ldyBFcnJvcihg6L6F5Yqp6IqC54K54oCcJHtub2RlLm5hbWV94oCd5LiN5pivIEZpZ21hIEltcG9ydGVyIOWIm+W7uueahO+8jOW3suWBnOatouabtOaWsOOAgmApO1xyXG4gICAgfVxyXG4gICAgZm9yIChjb25zdCBjb21wb25lbnQgb2Ygbm9kZUNvbXBvbmVudHMobm9kZSkpIHtcclxuICAgICAgICBhc3NlcnRPd25lZEdlbmVyYXRlZENvbXBvbmVudChjb21wb25lbnQsIGd1YXJkLCBub2RlLm5hbWUpO1xyXG4gICAgfVxyXG59XHJcblxyXG5mdW5jdGlvbiBhc3NlcnRPd25lZEhlbHBlclN1YnRyZWUobm9kZTogYW55LCBndWFyZDogUHJlZmFiT3duZXJzaGlwR3VhcmQpOiB2b2lkIHtcclxuICAgIGFzc2VydE93bmVkSGVscGVyTm9kZShub2RlLCBndWFyZCk7XHJcbiAgICBmb3IgKGNvbnN0IGNoaWxkIG9mIG5vZGUuY2hpbGRyZW4gPz8gW10pIHtcclxuICAgICAgICBpZiAoaXNPd25lZEhlbHBlck5vZGUoY2hpbGQsIGd1YXJkKSkge1xyXG4gICAgICAgICAgICBhc3NlcnRPd25lZEhlbHBlclN1YnRyZWUoY2hpbGQsIGd1YXJkKTtcclxuICAgICAgICB9XHJcbiAgICB9XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGRlc3Ryb3lPd25lZEhlbHBlclN1YnRyZWUoXHJcbiAgICBoZWxwZXI6IGFueSxcclxuICAgIHN1cnZpdm9yOiBhbnksXHJcbiAgICBndWFyZD86IFByZWZhYk93bmVyc2hpcEd1YXJkLFxyXG4pOiB2b2lkIHtcclxuICAgIGlmIChndWFyZCkge1xyXG4gICAgICAgIGFzc2VydE93bmVkSGVscGVyU3VidHJlZShoZWxwZXIsIGd1YXJkKTtcclxuICAgIH1cclxuICAgIGNvbnN0IHJlbW92ZSA9IChub2RlOiBhbnkpID0+IHtcclxuICAgICAgICBmb3IgKGNvbnN0IGNoaWxkIG9mIFsuLi5ub2RlLmNoaWxkcmVuXSkge1xyXG4gICAgICAgICAgICBpZiAoZ3VhcmQgJiYgaXNPd25lZEhlbHBlck5vZGUoY2hpbGQsIGd1YXJkKSkge1xyXG4gICAgICAgICAgICAgICAgcmVtb3ZlKGNoaWxkKTtcclxuICAgICAgICAgICAgfSBlbHNlIHtcclxuICAgICAgICAgICAgICAgIHNldFBhcmVudEtlZXBpbmdXb3JsZChjaGlsZCwgc3Vydml2b3IpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgfVxyXG4gICAgICAgIG5vZGUucmVtb3ZlRnJvbVBhcmVudCgpO1xyXG4gICAgICAgIG5vZGUuZGVzdHJveSgpO1xyXG4gICAgfTtcclxuICAgIHJlbW92ZShoZWxwZXIpO1xyXG59XHJcblxyXG5mdW5jdGlvbiByZW1vdmVHZW5lcmF0ZWRCYWNrZ3JvdW5kKG5vZGU6IGFueSwgZ3VhcmQ/OiBQcmVmYWJPd25lcnNoaXBHdWFyZCk6IHZvaWQge1xyXG4gICAgY29uc3QgYmFja2dyb3VuZCA9IG5vZGUuZ2V0Q2hpbGRCeU5hbWUoQkFDS0dST1VORF9OT0RFX05BTUUpO1xyXG4gICAgaWYgKCFiYWNrZ3JvdW5kIHx8IG5hdGl2ZVByZWZhYklkZW50aXR5KGJhY2tncm91bmQpKSB7XHJcbiAgICAgICAgcmV0dXJuO1xyXG4gICAgfVxyXG4gICAgZGVzdHJveU93bmVkSGVscGVyU3VidHJlZShiYWNrZ3JvdW5kLCBub2RlLCBndWFyZCk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGRlc3Ryb3lHZW5lcmF0ZWRUaWxlZFNwcml0ZShcclxuICAgIHRpbGVkU3ByaXRlOiBhbnksXHJcbiAgICBzdXJ2aXZvcjogYW55LFxyXG4gICAgZ3VhcmQ/OiBQcmVmYWJPd25lcnNoaXBHdWFyZCxcclxuKTogdm9pZCB7XHJcbiAgICBkZXN0cm95T3duZWRIZWxwZXJTdWJ0cmVlKHRpbGVkU3ByaXRlLCBzdXJ2aXZvciwgZ3VhcmQpO1xyXG59XHJcblxyXG5mdW5jdGlvbiByZW1vdmVHZW5lcmF0ZWRUaWxlZE5vZGVzKG5vZGU6IGFueSwgZ3VhcmQ/OiBQcmVmYWJPd25lcnNoaXBHdWFyZCk6IHZvaWQge1xyXG4gICAgY29uc3QgdGlsZWRNYXNrID0gbm9kZS5nZXRDaGlsZEJ5TmFtZShUSUxFRF9NQVNLX05PREVfTkFNRSk7XHJcbiAgICBpZiAodGlsZWRNYXNrICYmICFuYXRpdmVQcmVmYWJJZGVudGl0eSh0aWxlZE1hc2spKSB7XHJcbiAgICAgICAgZGVzdHJveU93bmVkSGVscGVyU3VidHJlZSh0aWxlZE1hc2ssIG5vZGUsIGd1YXJkKTtcclxuICAgIH1cclxuICAgIGNvbnN0IHRpbGVkU3ByaXRlID0gbm9kZS5nZXRDaGlsZEJ5TmFtZShUSUxFRF9TUFJJVEVfTk9ERV9OQU1FKTtcclxuICAgIGlmICh0aWxlZFNwcml0ZSAmJiAhbmF0aXZlUHJlZmFiSWRlbnRpdHkodGlsZWRTcHJpdGUpKSB7XHJcbiAgICAgICAgZGVzdHJveUdlbmVyYXRlZFRpbGVkU3ByaXRlKHRpbGVkU3ByaXRlLCBub2RlLCBndWFyZCk7XHJcbiAgICB9XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHJlbW92ZUdlbmVyYXRlZE92ZXJmbG93VmlzdWFsKG5vZGU6IGFueSwgZ3VhcmQ/OiBQcmVmYWJPd25lcnNoaXBHdWFyZCk6IHZvaWQge1xyXG4gICAgY29uc3QgaGVscGVyID0gbm9kZS5nZXRDaGlsZEJ5TmFtZShPVkVSRkxPV19TUFJJVEVfTk9ERV9OQU1FKTtcclxuICAgIGlmIChoZWxwZXIgJiYgIW5hdGl2ZVByZWZhYklkZW50aXR5KGhlbHBlcikpIHtcclxuICAgICAgICBkZXN0cm95T3duZWRIZWxwZXJTdWJ0cmVlKGhlbHBlciwgbm9kZSwgZ3VhcmQpO1xyXG4gICAgfVxyXG59XHJcblxyXG5mdW5jdGlvbiBsZWdhY3lTY3JvbGxWaWV3cG9ydChub2RlOiBhbnksIGNjOiBhbnkpOiBhbnkge1xyXG4gICAgY29uc3Qgc2Nyb2xsID0gbm9kZS5nZXRDb21wb25lbnQoY2MuU2Nyb2xsVmlldyk7XHJcbiAgICBpZiAoIXNjcm9sbCkgcmV0dXJuIG51bGw7XHJcbiAgICAvLyBBIHJlbmFtZWQgdmlld3BvcnQgaXMgc3RpbGwgYWRkcmVzc2FibGUgdGhyb3VnaCBTY3JvbGxWaWV3LmNvbnRlbnQuXHJcbiAgICAvLyBUaGUgY2FsbGVyIGNoZWNrcyBvd25lcnNoaXAgb2YgdGhlIHZpZXdwb3J0IGFuZCBjb250ZW50IGJlZm9yZSBtdXRhdGlvbi5cclxuICAgIGNvbnN0IGxpbmtlZCA9IHNjcm9sbC5jb250ZW50Py5wYXJlbnQ7XHJcbiAgICByZXR1cm4gbGlua2VkPy5wYXJlbnQgPT09IG5vZGUgPyBsaW5rZWQgOiBub2RlLmdldENoaWxkQnlOYW1lKCd2aWV3Jyk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGFzc2VydFByZWZhYkhlbHBlcnNPd25lZChub2RlOiBhbnksIGNjOiBhbnksIGd1YXJkOiBQcmVmYWJPd25lcnNoaXBHdWFyZCk6IHZvaWQge1xyXG4gICAgY29uc3QgdmlldyA9IGxlZ2FjeVNjcm9sbFZpZXdwb3J0KG5vZGUsIGNjKTtcclxuICAgIGZvciAoY29uc3QgaGVscGVyIG9mIG5vZGUuY2hpbGRyZW4pIHtcclxuICAgICAgICBpZiAoaGVscGVyICE9PSB2aWV3ICYmICFpc0dlbmVyYXRlZEhlbHBlck5vZGUoaGVscGVyLCBub2RlLCBjYykpIGNvbnRpbnVlO1xyXG4gICAgICAgIGFzc2VydE93bmVkSGVscGVyU3VidHJlZShoZWxwZXIsIGd1YXJkKTtcclxuICAgICAgICBpZiAoaGVscGVyID09PSB2aWV3KSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGNvbnRlbnQgPSBoZWxwZXIuZ2V0Q2hpbGRCeU5hbWUoJ2NvbnRlbnQnKTtcclxuICAgICAgICAgICAgaWYgKGNvbnRlbnQpIGFzc2VydE93bmVkSGVscGVyTm9kZShjb250ZW50LCBndWFyZCk7XHJcbiAgICAgICAgICAgIGNvbnN0IGxpbmtlZCA9IG5vZGUuZ2V0Q29tcG9uZW50KGNjLlNjcm9sbFZpZXcpLmNvbnRlbnQ7XHJcbiAgICAgICAgICAgIGlmIChsaW5rZWQgJiYgbGlua2VkICE9PSBjb250ZW50KSBhc3NlcnRPd25lZEhlbHBlck5vZGUobGlua2VkLCBndWFyZCk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGlmIChoZWxwZXIubmFtZSA9PT0gVElMRURfTUFTS19OT0RFX05BTUUpIHtcclxuICAgICAgICAgICAgY29uc3QgdGlsZWRTcHJpdGUgPSBoZWxwZXIuZ2V0Q2hpbGRCeU5hbWUoVElMRURfU1BSSVRFX05PREVfTkFNRSk7XHJcbiAgICAgICAgICAgIGlmICh0aWxlZFNwcml0ZSkgYXNzZXJ0T3duZWRIZWxwZXJOb2RlKHRpbGVkU3ByaXRlLCBndWFyZCk7XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG59XHJcblxyXG5mdW5jdGlvbiByZW1vdmVMZWdhY3lTY3JvbGxIZWxwZXJzKFxyXG4gICAgbm9kZTogYW55LFxyXG4gICAgY2M6IGFueSxcclxuICAgIGd1YXJkPzogUHJlZmFiT3duZXJzaGlwR3VhcmQsXHJcbik6IHZvaWQge1xyXG4gICAgLy8gT25seSBhIFByZWZhYiBzeW5jIHJlY29yZCBjYW4gcHJvdmUgb3duZXJzaGlwIG9mIHJldGlyZWQgc2Nyb2xsIGhlbHBlcnMuXHJcbiAgICAvLyBUaGUgaGVscGVyIGNsZWFudXAgbW92ZXMgbWFwcGVkIGFuZCBtYW51YWwgY2hpbGRyZW4gdG8gdGhlIG9yZGluYXJ5IG5vZGUuXHJcbiAgICBpZiAoIWd1YXJkKSByZXR1cm47XHJcbiAgICBjb25zdCBsZWdhY3kgPSBub2RlLmdldENoaWxkQnlOYW1lKCdfX0ZpZ21hQ29udGVudCcpO1xyXG4gICAgaWYgKGxlZ2FjeSAmJiAhbmF0aXZlUHJlZmFiSWRlbnRpdHkobGVnYWN5KSkge1xyXG4gICAgICAgIGRlc3Ryb3lPd25lZEhlbHBlclN1YnRyZWUobGVnYWN5LCBub2RlLCBndWFyZCk7XHJcbiAgICB9XHJcbiAgICBjb25zdCB2aWV3ID0gbGVnYWN5U2Nyb2xsVmlld3BvcnQobm9kZSwgY2MpO1xyXG4gICAgaWYgKHZpZXcgJiYgIW5hdGl2ZVByZWZhYklkZW50aXR5KHZpZXcpKSB7XHJcbiAgICAgICAgZGVzdHJveU93bmVkSGVscGVyU3VidHJlZSh2aWV3LCBub2RlLCBndWFyZCk7XHJcbiAgICB9XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGZyYW1lUG9zaXRpb24oXHJcbiAgICBmcmFtZTogUmVjdCxcclxuICAgIHBhcmVudEZyYW1lOiBSZWN0IHwgdW5kZWZpbmVkLFxyXG4gICAgc2NhbGU6IG51bWJlcixcclxuICAgIHBhcmVudFRyYW5zZm9ybT86IGFueSxcclxuKTogeyB4OiBudW1iZXI7IHk6IG51bWJlciB9IHtcclxuICAgIGlmICghcGFyZW50RnJhbWUpIHtcclxuICAgICAgICByZXR1cm4geyB4OiAwLCB5OiAwIH07XHJcbiAgICB9XHJcbiAgICBjb25zdCBwYXJlbnRBbmNob3IgPSBwYXJlbnRUcmFuc2Zvcm0/LmFuY2hvclBvaW50ID8/IHsgeDogMCwgeTogMSB9O1xyXG4gICAgY29uc3QgcGFyZW50U2l6ZSA9IHBhcmVudFRyYW5zZm9ybT8uY29udGVudFNpemUgPz8ge307XHJcbiAgICBjb25zdCBwYXJlbnRXaWR0aCA9IE51bWJlcihwYXJlbnRTaXplLndpZHRoKSA+IDBcclxuICAgICAgICA/IE51bWJlcihwYXJlbnRTaXplLndpZHRoKVxyXG4gICAgICAgIDogcGFyZW50RnJhbWUud2lkdGggKiBzY2FsZTtcclxuICAgIGNvbnN0IHBhcmVudEhlaWdodCA9IE51bWJlcihwYXJlbnRTaXplLmhlaWdodCkgPiAwXHJcbiAgICAgICAgPyBOdW1iZXIocGFyZW50U2l6ZS5oZWlnaHQpXHJcbiAgICAgICAgOiBwYXJlbnRGcmFtZS5oZWlnaHQgKiBzY2FsZTtcclxuICAgIGNvbnN0IHdpZHRoID0gZnJhbWUud2lkdGggKiBzY2FsZTtcclxuICAgIGNvbnN0IGhlaWdodCA9IGZyYW1lLmhlaWdodCAqIHNjYWxlO1xyXG4gICAgcmV0dXJuIHtcclxuICAgICAgICAvLyBGaWdtYSBjb29yZGluYXRlcyBhcmUgbWVhc3VyZWQgZnJvbSB0aGUgcGFyZW50J3MgdG9wLWxlZnQuIENvbnZlcnRcclxuICAgICAgICAvLyB0aGF0IHJlY3RhbmdsZSB0byB0aGUgbG9jYWwgcG9zaXRpb24gb2YgdGhlIG5vZGUncyBjZW50ZXIgYW5jaG9yLlxyXG4gICAgICAgIHg6IChmcmFtZS54IC0gcGFyZW50RnJhbWUueCkgKiBzY2FsZVxyXG4gICAgICAgICAgICAtIHBhcmVudFdpZHRoICogcGFyZW50QW5jaG9yLnhcclxuICAgICAgICAgICAgKyB3aWR0aCAvIDIsXHJcbiAgICAgICAgeTogcGFyZW50SGVpZ2h0ICogKDEgLSBwYXJlbnRBbmNob3IueSlcclxuICAgICAgICAgICAgLSAoZnJhbWUueSAtIHBhcmVudEZyYW1lLnkpICogc2NhbGVcclxuICAgICAgICAgICAgLSBoZWlnaHQgLyAyLFxyXG4gICAgfTtcclxufVxyXG5cclxuZnVuY3Rpb24gcmVsYXRpdmVUcmFuc2Zvcm1Qb3NpdGlvbihcclxuICAgIHNwZWM6IFNjZW5lTm9kZVNwZWMsXHJcbiAgICBzY2FsZTogbnVtYmVyLFxyXG4gICAgcGFyZW50VHJhbnNmb3JtPzogYW55LFxyXG4pOiB7IHg6IG51bWJlcjsgeTogbnVtYmVyIH0gfCB1bmRlZmluZWQge1xyXG4gICAgaWYgKHNwZWMuaXNSb290IHx8ICFzcGVjLmludHJpbnNpY1NpemUpIHJldHVybiB1bmRlZmluZWQ7XHJcbiAgICBjb25zdCBtYXRyaXggPSBzcGVjLnJlbGF0aXZlVHJhbnNmb3JtO1xyXG4gICAgY29uc3QgdmFsdWVzID0gW1xyXG4gICAgICAgIG1hdHJpeD8uWzBdPy5bMF0sIG1hdHJpeD8uWzBdPy5bMV0sIG1hdHJpeD8uWzBdPy5bMl0sXHJcbiAgICAgICAgbWF0cml4Py5bMV0/LlswXSwgbWF0cml4Py5bMV0/LlsxXSwgbWF0cml4Py5bMV0/LlsyXSxcclxuICAgIF07XHJcbiAgICBpZiAoIXZhbHVlcy5ldmVyeSgodmFsdWUpID0+IHR5cGVvZiB2YWx1ZSA9PT0gJ251bWJlcicgJiYgTnVtYmVyLmlzRmluaXRlKHZhbHVlKSkpIHtcclxuICAgICAgICByZXR1cm4gdW5kZWZpbmVkO1xyXG4gICAgfVxyXG4gICAgY29uc3QgW20wMCwgbTAxLCB0eCwgbTEwLCBtMTEsIHR5XSA9IHZhbHVlcyBhcyBudW1iZXJbXTtcclxuICAgIGNvbnN0IHBhcmVudEFuY2hvciA9IHBhcmVudFRyYW5zZm9ybT8uYW5jaG9yUG9pbnQgPz8geyB4OiAwLjUsIHk6IDAuNSB9O1xyXG4gICAgY29uc3QgcGFyZW50U2l6ZSA9IHBhcmVudFRyYW5zZm9ybT8uY29udGVudFNpemUgPz8ge307XHJcbiAgICBjb25zdCBwYXJlbnRXaWR0aCA9IE51bWJlcihwYXJlbnRTaXplLndpZHRoKTtcclxuICAgIGNvbnN0IHBhcmVudEhlaWdodCA9IE51bWJlcihwYXJlbnRTaXplLmhlaWdodCk7XHJcbiAgICBpZiAoIU51bWJlci5pc0Zpbml0ZShwYXJlbnRXaWR0aCkgfHwgIU51bWJlci5pc0Zpbml0ZShwYXJlbnRIZWlnaHQpKSB7XHJcbiAgICAgICAgcmV0dXJuIHVuZGVmaW5lZDtcclxuICAgIH1cclxuICAgIC8vIEZpZ21hIHJlbGF0aXZlVHJhbnNmb3JtIGlzIHRvcC1sZWZ0IGJhc2VkLiBUcmFuc2Zvcm0gdGhlIHVucm90YXRlZCBsb2NhbFxyXG4gICAgLy8gY2VudGVyLCB0aGVuIGNvbnZlcnQgdGhlIHBhcmVudCdzIGRvd253YXJkIFkgYXhpcyB0byBDb2NvcyB1cHdhcmQgWS5cclxuICAgIGNvbnN0IGNlbnRlclggPSB0eCArIG0wMCAqIHNwZWMuaW50cmluc2ljU2l6ZS53aWR0aCAvIDJcclxuICAgICAgICArIG0wMSAqIHNwZWMuaW50cmluc2ljU2l6ZS5oZWlnaHQgLyAyO1xyXG4gICAgY29uc3QgY2VudGVyWSA9IHR5ICsgbTEwICogc3BlYy5pbnRyaW5zaWNTaXplLndpZHRoIC8gMlxyXG4gICAgICAgICsgbTExICogc3BlYy5pbnRyaW5zaWNTaXplLmhlaWdodCAvIDI7XHJcbiAgICByZXR1cm4ge1xyXG4gICAgICAgIHg6IGNlbnRlclggKiBzY2FsZSAtIHBhcmVudFdpZHRoICogcGFyZW50QW5jaG9yLngsXHJcbiAgICAgICAgeTogcGFyZW50SGVpZ2h0ICogKDEgLSBwYXJlbnRBbmNob3IueSkgLSBjZW50ZXJZICogc2NhbGUsXHJcbiAgICB9O1xyXG59XHJcblxyXG5mdW5jdGlvbiBpbXBvcnRlZERpbWVuc2lvbih2YWx1ZTogbnVtYmVyKTogbnVtYmVyIHtcclxuICAgIHJldHVybiBNYXRoLnJvdW5kKCh2YWx1ZSArIE51bWJlci5FUFNJTE9OKSAqIDEwMCkgLyAxMDA7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHNldEltcG9ydGVkQ29udGVudFNpemUodHJhbnNmb3JtOiBhbnksIHdpZHRoOiBudW1iZXIsIGhlaWdodDogbnVtYmVyKTogdm9pZCB7XHJcbiAgICAvLyBSb3VuZCBvbmx5IGF0IHRoZSBVSVRyYW5zZm9ybSB3cml0ZSBib3VuZGFyeSwgYWZ0ZXIgc2NhbGUvbGF5b3V0IG1hdGguXHJcbiAgICAvLyBEbyBub3QgbG9jayBzaXplcyByZWNhbGN1bGF0ZWQgbGF0ZXIgYnkgTGFiZWwgb3Igb3RoZXIgcnVudGltZSBjb21wb25lbnRzLlxyXG4gICAgdHJhbnNmb3JtPy5zZXRDb250ZW50U2l6ZShpbXBvcnRlZERpbWVuc2lvbih3aWR0aCksIGltcG9ydGVkRGltZW5zaW9uKGhlaWdodCkpO1xyXG59XHJcblxyXG4vLyBCb3RoIGNvb3JkaW5hdGUgcGF0aHMgcmVzb2x2ZSB0aGUgb3JpZ2luYWwgZnJhbWUgY2VudGVyLiBNb3ZlIHRoZSBwaXZvdCBpblxyXG4vLyBwYXJlbnQgc3BhY2Ugb25jZSwgdXNpbmcgdGhlIHNhbWUgbG9jYWwgZGltZW5zaW9ucyB3cml0dGVuIHRvIFVJVHJhbnNmb3JtLlxyXG4vLyBBIHByZXZpb3VzIGltcG9ydCBvciBhIGZvbnQgcmVmbG93IG11c3QgbmV2ZXIgYmVjb21lIHRoZSBuZXcgcmVmZXJlbmNlIHNpemUuXHJcbmZ1bmN0aW9uIHBvc2l0aW9uRnJvbUNlbnRlcihcclxuICAgIG5vZGU6IGFueSwgdHJhbnNmb3JtOiBhbnksIGNlbnRlcjogeyB4OiBudW1iZXI7IHk6IG51bWJlciB9LFxyXG4gICAgc3BlYzogU2NlbmVOb2RlU3BlYywgc2NhbGU6IG51bWJlciwgVmVjMzogYW55LFxyXG4pOiB2b2lkIHtcclxuICAgIGNvbnN0IGFuY2hvciA9IHRyYW5zZm9ybS5hbmNob3JQb2ludDtcclxuICAgIGlmIChhbmNob3IgJiYgKGFuY2hvci54ICE9PSAwLjUgfHwgYW5jaG9yLnkgIT09IDAuNSkpIHtcclxuICAgICAgICBjb25zdCBzaXplID0gc3BlYy5pbnRyaW5zaWNTaXplID8/IHNwZWMuZnJhbWU7XHJcbiAgICAgICAgY29uc3QgeCA9IGltcG9ydGVkRGltZW5zaW9uKE1hdGgubWF4KDAsIHNpemUud2lkdGggKiBzY2FsZSkpICogKGFuY2hvci54IC0gMC41KSAqIChub2RlLnNjYWxlPy54ID8/IDEpO1xyXG4gICAgICAgIGNvbnN0IHkgPSBpbXBvcnRlZERpbWVuc2lvbihNYXRoLm1heCgwLCBzaXplLmhlaWdodCAqIHNjYWxlKSkgKiAoYW5jaG9yLnkgLSAwLjUpICogKG5vZGUuc2NhbGU/LnkgPz8gMSk7XHJcbiAgICAgICAgY29uc3QgcmFkaWFucyA9IHNwZWMucm90YXRpb24gKiBNYXRoLlBJIC8gMTgwO1xyXG4gICAgICAgIGNlbnRlci54ICs9IHggKiBNYXRoLmNvcyhyYWRpYW5zKSAtIHkgKiBNYXRoLnNpbihyYWRpYW5zKTtcclxuICAgICAgICBjZW50ZXIueSArPSB4ICogTWF0aC5zaW4ocmFkaWFucykgKyB5ICogTWF0aC5jb3MocmFkaWFucyk7XHJcbiAgICB9XHJcbiAgICBub2RlLnNldFBvc2l0aW9uKG5ldyBWZWMzKGNlbnRlci54LCBjZW50ZXIueSwgbm9kZS5wb3NpdGlvbj8ueiA/PyAwKSk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGNvbmZpZ3VyZUdlb21ldHJ5KG5vZGU6IGFueSwgc3BlYzogU2NlbmVOb2RlU3BlYywgc2NhbGU6IG51bWJlciwgY2M6IGFueSwgdGV4dD86IFRleHRQbGFjZW1lbnQpOiBhbnkge1xyXG4gICAgY29uc3QgeyBVSVRyYW5zZm9ybSwgVmVjMyB9ID0gY2M7XHJcbiAgICBjb25zdCB0cmFuc2Zvcm0gPSBub2RlLmdldENvbXBvbmVudChVSVRyYW5zZm9ybSkgPz8gbm9kZS5hZGRDb21wb25lbnQoVUlUcmFuc2Zvcm0pO1xyXG4gICAgY29uc3Qga2VlcEFuY2hvciA9IChzcGVjLnByZWZhYkZpdFRvRnJhbWUgJiYgc3BlYy5wcmVmYWIpXHJcbiAgICAgICAgfHwgKHNwZWMuYWN0aW9uID09PSAndHJhbnNmb3JtJyAmJiAobm9kZS5nZXRDb21wb25lbnQoY2MuTGFiZWwpIHx8IG5vZGUuZ2V0Q29tcG9uZW50KGNjLlJpY2hUZXh0KSkpO1xyXG4gICAgaWYgKCFrZWVwQW5jaG9yKSB7XHJcbiAgICAgICAgaWYgKHRleHQpIHRyYW5zZm9ybS5zZXRBbmNob3JQb2ludChURVhUX0FOQ0hPUl9YW3RleHQuaG9yaXpvbnRhbF0sIFRFWFRfQU5DSE9SX1lbdGV4dC52ZXJ0aWNhbF0pO1xyXG4gICAgICAgIGVsc2UgdHJhbnNmb3JtLnNldEFuY2hvclBvaW50KDAuNSwgMC41KTtcclxuICAgIH1cclxuICAgIGNvbnN0IHNpemUgPSBzcGVjLmludHJpbnNpY1NpemUgPz8gc3BlYy5mcmFtZTtcclxuICAgIHNldEltcG9ydGVkQ29udGVudFNpemUoXHJcbiAgICAgICAgdHJhbnNmb3JtLFxyXG4gICAgICAgIE1hdGgubWF4KDAsIHNpemUud2lkdGggKiBzY2FsZSksXHJcbiAgICAgICAgTWF0aC5tYXgoMCwgc2l6ZS5oZWlnaHQgKiBzY2FsZSksXHJcbiAgICApO1xyXG4gICAgY29uc3QgcGFyZW50VHJhbnNmb3JtID0gbm9kZS5wYXJlbnQ/LmdldENvbXBvbmVudChVSVRyYW5zZm9ybSk7XHJcbiAgICBjb25zdCBwb3NpdGlvbiA9IHNwZWMuaXNSb290XHJcbiAgICAgICAgPyB7IHg6IDAsIHk6IDAgfVxyXG4gICAgICAgIDogcmVsYXRpdmVUcmFuc2Zvcm1Qb3NpdGlvbihzcGVjLCBzY2FsZSwgcGFyZW50VHJhbnNmb3JtKVxyXG4gICAgICAgICAgICA/PyBmcmFtZVBvc2l0aW9uKHNwZWMuZnJhbWUsIHNwZWMucGFyZW50RnJhbWUsIHNjYWxlLCBwYXJlbnRUcmFuc2Zvcm0pO1xyXG4gICAgcG9zaXRpb25Gcm9tQ2VudGVyKG5vZGUsIHRyYW5zZm9ybSwgcG9zaXRpb24sIHNwZWMsIHNjYWxlLCBWZWMzKTtcclxuICAgIG5vZGUuc2V0Um90YXRpb25Gcm9tRXVsZXIoMCwgMCwgc3BlYy5yb3RhdGlvbik7XHJcbiAgICBub2RlLmFjdGl2ZSA9IHNwZWMudmlzaWJsZTtcclxuICAgIHJldHVybiB0cmFuc2Zvcm07XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHZpc2libGVQYWludChwYWludHM6IEZpZ21hUGFpbnRbXSk6IEZpZ21hUGFpbnQgfCB1bmRlZmluZWQge1xyXG4gICAgcmV0dXJuIHBhaW50cy5maW5kKChwYWludCkgPT4gcGFpbnQudmlzaWJsZSAhPT0gZmFsc2UgJiYgKHBhaW50Lm9wYWNpdHkgPz8gMSkgPiAwKTtcclxufVxyXG5cclxuZnVuY3Rpb24gdmlzaWJsZVNvbGlkUGFpbnQocGFpbnRzOiBGaWdtYVBhaW50W10pOiBGaWdtYVBhaW50IHwgdW5kZWZpbmVkIHtcclxuICAgIHJldHVybiBwYWludHMuZmluZCgocGFpbnQpID0+IHBhaW50LnR5cGUgPT09ICdTT0xJRCdcclxuICAgICAgICAmJiBwYWludC52aXNpYmxlICE9PSBmYWxzZVxyXG4gICAgICAgICYmIChwYWludC5vcGFjaXR5ID8/IDEpID4gMFxyXG4gICAgICAgICYmIEJvb2xlYW4ocGFpbnQuY29sb3IpXHJcbiAgICAgICAgJiYgKHBhaW50LmNvbG9yPy5hID8/IDEpID4gMCk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGZpcnN0VGV4dEZpbGwocGFpbnRzOiBGaWdtYVBhaW50W10pOiBGaWdtYVBhaW50IHwgdW5kZWZpbmVkIHtcclxuICAgIC8vIEZpZ21hJ3MgcGFpbnQgYXJyYXkgaXMgYmFjay10by1mcm9udDogdGhlIHBhbmVsJ3MgdG9wIGZpbGwgaXMgbGFzdC5cclxuICAgIC8vIE5hdGl2ZSB0ZXh0IGtlZXBzIHRoZSBmaXJzdCB1c2FibGUgc29saWQgaW4gcGFuZWwgb3JkZXIsIHdpdGhvdXQgbWl4aW5nXHJcbiAgICAvLyBzdGFja2VkIGZpbGxzIG9yIGNoYW5naW5nIHRoZSBzb3VyY2Ugb3JkZXIgdXNlZCBieSBvdGhlciByZW5kZXJlcnMuXHJcbiAgICByZXR1cm4gdmlzaWJsZVNvbGlkUGFpbnQoWy4uLnBhaW50c10ucmV2ZXJzZSgpKTtcclxufVxyXG5cclxuZnVuY3Rpb24gbGFiZWxPdXRsaW5lV2lkdGgod2VpZ2h0OiBudW1iZXIsIHNjYWxlOiBudW1iZXIpOiBudW1iZXIge1xyXG4gICAgcmV0dXJuIE1hdGgucm91bmQoKE1hdGgubWF4KDEsIHdlaWdodCAqIHNjYWxlKSArIE51bWJlci5FUFNJTE9OKSAqIDEwMCkgLyAxMDA7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIG5vcm1hbGl6ZUxhYmVsVGV4dChjaGFyYWN0ZXJzOiBzdHJpbmcgfCB1bmRlZmluZWQpOiBzdHJpbmcge1xyXG4gICAgcmV0dXJuIChjaGFyYWN0ZXJzID8/ICcnKVxyXG4gICAgICAgIC5yZXBsYWNlKC9cXHJcXG4vZywgJ1xcbicpXHJcbiAgICAgICAgLnJlcGxhY2UoL1tcXHJcXHUyMDI4XFx1MjAyOV0vZywgJ1xcbicpO1xyXG59XHJcblxyXG5jb25zdCBURVhUX0FOQ0hPUl9YID0geyBMRUZUOiAwLCBDRU5URVI6IDAuNSwgUklHSFQ6IDEgfTtcclxuY29uc3QgVEVYVF9BTkNIT1JfWSA9IHsgVE9QOiAxLCBDRU5URVI6IDAuNSwgQk9UVE9NOiAwIH07XHJcblxyXG5pbnRlcmZhY2UgVGV4dFBsYWNlbWVudCB7XHJcbiAgICByaWNoOiBib29sZWFuO1xyXG4gICAgd3JhcDogYm9vbGVhbjtcclxuICAgIGhvcml6b250YWw6IGtleW9mIHR5cGVvZiBURVhUX0FOQ0hPUl9YO1xyXG4gICAgdmVydGljYWw6IGtleW9mIHR5cGVvZiBURVhUX0FOQ0hPUl9ZO1xyXG59XHJcblxyXG4vKiogUmVzb2x2ZSBhbGlnbm1lbnQgb25jZSBmb3IgYm90aCB0aGUgcmVuZGVyZXIgYW5kIGl0cyBVSVRyYW5zZm9ybS4gKi9cclxuZnVuY3Rpb24gdGV4dFBsYWNlbWVudChzcGVjOiBTY2VuZU5vZGVTcGVjKTogVGV4dFBsYWNlbWVudCB8IHVuZGVmaW5lZCB7XHJcbiAgICBpZiAoc3BlYy5hY3Rpb24gIT09ICdnZW5lcmF0ZScgfHwgc3BlYy5zcHJpdGUgfHwgc3BlYy5wcmVmYWIpIHJldHVybjtcclxuICAgIGNvbnN0IHJpY2ggPSBzcGVjLmtpbmQgPT09ICdyaWNoVGV4dCc7XHJcbiAgICBpZiAoIXJpY2ggJiYgc3BlYy5raW5kICE9PSAnbGFiZWwnICYmIHNwZWMuZmlnbWFUeXBlICE9PSAnVEVYVCcpIHJldHVybjtcclxuICAgIGNvbnN0IHsgdGV4dEF1dG9SZXNpemUsIHRleHRBbGlnbkhvcml6b250YWwsIHRleHRBbGlnblZlcnRpY2FsIH0gPSBzcGVjLnRleHRTdHlsZSA/PyB7fTtcclxuICAgIC8vIEZpZ21hIE5PTkUgaXMgYSBmaXhlZC13aWR0aCBib3guIEF1dG8td2lkdGggTGFiZWxzIGFsd2F5cyBjZW50ZXIgdmVydGljYWxseS5cclxuICAgIGNvbnN0IHdyYXAgPSB0ZXh0QXV0b1Jlc2l6ZSA9PT0gJ0hFSUdIVCcgfHwgdGV4dEF1dG9SZXNpemUgPT09ICdOT05FJztcclxuICAgIHJldHVybiB7XHJcbiAgICAgICAgcmljaCwgd3JhcCxcclxuICAgICAgICBob3Jpem9udGFsOiB0ZXh0QWxpZ25Ib3Jpem9udGFsID09PSAnUklHSFQnIHx8IHRleHRBbGlnbkhvcml6b250YWwgPT09ICdDRU5URVInXHJcbiAgICAgICAgICAgID8gdGV4dEFsaWduSG9yaXpvbnRhbCA6ICdMRUZUJyxcclxuICAgICAgICB2ZXJ0aWNhbDogIXJpY2ggJiYgIXdyYXAgPyAnQ0VOVEVSJ1xyXG4gICAgICAgICAgICA6IHRleHRBbGlnblZlcnRpY2FsID09PSAnQk9UVE9NJyB8fCB0ZXh0QWxpZ25WZXJ0aWNhbCA9PT0gJ0NFTlRFUicgPyB0ZXh0QWxpZ25WZXJ0aWNhbCA6ICdUT1AnLFxyXG4gICAgfTtcclxufVxyXG5cclxuZnVuY3Rpb24gYXBwbHlUZXh0U2l6ZShjb21wb25lbnQ6IHsgZm9udFNpemU6IG51bWJlcjsgbGluZUhlaWdodDogbnVtYmVyIH0sIHZhbHVlOiBudW1iZXIgfCB1bmRlZmluZWQpOiB2b2lkIHtcclxuICAgIGNvbnN0IGZvbnRTaXplID0gdHlwZW9mIHZhbHVlID09PSAnbnVtYmVyJyAmJiBOdW1iZXIuaXNGaW5pdGUodmFsdWUpID8gdmFsdWUgOiAxNjtcclxuICAgIC8vIFJvdW5kIG9uY2UgdG8gRmlnbWEncyBkaXNwbGF5ZWQgc2l6ZS4gS2VlcCB0aGUgZnVsbCAxLjXDlyByZXN1bHQgZm9yIGZyYWN0aW9uYWwgc2l6ZXMuXHJcbiAgICBjb25zdCBodW5kcmVkdGhzID0gTWF0aC5yb3VuZCgoZm9udFNpemUgKyBOdW1iZXIuRVBTSUxPTikgKiAxMDApO1xyXG4gICAgY29tcG9uZW50LmZvbnRTaXplID0gaHVuZHJlZHRocyAvIDEwMDtcclxuICAgIGNvbXBvbmVudC5saW5lSGVpZ2h0ID0gKGh1bmRyZWR0aHMgKiAxLjUpIC8gMTAwO1xyXG59XHJcblxyXG5mdW5jdGlvbiBjb25maWd1cmVMYWJlbChub2RlOiBhbnksIHNwZWM6IFNjZW5lTm9kZVNwZWMsIHNjYWxlOiBudW1iZXIsIGNjOiBhbnksIHRleHQ6IFRleHRQbGFjZW1lbnQpOiB2b2lkIHtcclxuICAgIGNvbnN0IHsgTGFiZWwgfSA9IGNjO1xyXG4gICAgY29uc3QgbGFiZWwgPSBub2RlLmdldENvbXBvbmVudChMYWJlbCkgPz8gbm9kZS5hZGRDb21wb25lbnQoTGFiZWwpO1xyXG4gICAgY29uc3Qgc3R5bGUgPSBzcGVjLnRleHRTdHlsZSA/PyB7fTtcclxuICAgIGNvbnN0IGNoYXJhY3RlcnMgPSBub3JtYWxpemVMYWJlbFRleHQoc3BlYy5jaGFyYWN0ZXJzKTtcclxuICAgIGFwcGx5VGV4dFNpemUobGFiZWwsIHN0eWxlLmZvbnRTaXplKTtcclxuICAgIGxhYmVsLnNwYWNpbmdYID0gKHN0eWxlLmxldHRlclNwYWNpbmcgPz8gMCkgKiBzY2FsZTtcclxuICAgIGxhYmVsLm92ZXJmbG93ID0gdGV4dC53cmFwID8gTGFiZWwuT3ZlcmZsb3cuUkVTSVpFX0hFSUdIVCA6IExhYmVsLk92ZXJmbG93Lk5PTkU7XHJcbiAgICBsYWJlbC5lbmFibGVXcmFwVGV4dCA9IHRleHQud3JhcDtcclxuICAgIGxhYmVsLmhvcml6b250YWxBbGlnbiA9IExhYmVsLkhvcml6b250YWxBbGlnblt0ZXh0Lmhvcml6b250YWxdO1xyXG4gICAgbGFiZWwudmVydGljYWxBbGlnbiA9IExhYmVsLlZlcnRpY2FsQWxpZ25bdGV4dC52ZXJ0aWNhbF07XHJcbiAgICBsYWJlbC5zdHJpbmcgPSBjaGFyYWN0ZXJzO1xyXG4gICAgbGFiZWwuZW5hYmxlT3V0bGluZSA9IGZhbHNlO1xyXG4gICAgbGFiZWwuY29sb3IgPSB0b0NvbG9yKGNjLkNvbG9yLCB7IHI6IDEsIGc6IDEsIGI6IDEsIGE6IDEgfSk7XHJcbiAgICBjb25zdCBmaWxsID0gZmlyc3RUZXh0RmlsbChzcGVjLmZpbGxzKTtcclxuICAgIGlmIChmaWxsPy5jb2xvcikge1xyXG4gICAgICAgIGxhYmVsLmNvbG9yID0gdG9Db2xvcihjYy5Db2xvciwgZmlsbC5jb2xvciwgZmlsbC5vcGFjaXR5ID8/IDEpO1xyXG4gICAgfVxyXG4gICAgY29uc3Qgc3Ryb2tlID0gdmlzaWJsZVBhaW50KHNwZWMuc3Ryb2tlcyk7XHJcbiAgICBpZiAoc3Ryb2tlPy5jb2xvciAmJiBzcGVjLnN0cm9rZVdlaWdodCA+IDApIHtcclxuICAgICAgICBsYWJlbC5lbmFibGVPdXRsaW5lID0gdHJ1ZTtcclxuICAgICAgICBsYWJlbC5vdXRsaW5lQ29sb3IgPSB0b0NvbG9yKGNjLkNvbG9yLCBzdHJva2UuY29sb3IsIHN0cm9rZS5vcGFjaXR5ID8/IDEpO1xyXG4gICAgICAgIGxhYmVsLm91dGxpbmVXaWR0aCA9IGxhYmVsT3V0bGluZVdpZHRoKHNwZWMuc3Ryb2tlV2VpZ2h0LCBzY2FsZSk7XHJcbiAgICB9XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGNvbmZpZ3VyZVJpY2hUZXh0KG5vZGU6IGFueSwgc3BlYzogU2NlbmVOb2RlU3BlYywgc2NhbGU6IG51bWJlciwgY2M6IGFueSwgdGV4dDogVGV4dFBsYWNlbWVudCk6IHZvaWQge1xyXG4gICAgY29uc3QgeyBSaWNoVGV4dCB9ID0gY2M7XHJcbiAgICBjb25zdCByaWNoVGV4dCA9IG5vZGUuZ2V0Q29tcG9uZW50KFJpY2hUZXh0KSA/PyBub2RlLmFkZENvbXBvbmVudChSaWNoVGV4dCk7XHJcbiAgICBjb25zdCBzdHlsZSA9IHNwZWMudGV4dFN0eWxlID8/IHt9O1xyXG4gICAgcmljaFRleHQuc3RyaW5nID0gbm9ybWFsaXplTGFiZWxUZXh0KHNwZWMuY2hhcmFjdGVycyk7XHJcbiAgICBhcHBseVRleHRTaXplKHJpY2hUZXh0LCBzdHlsZS5mb250U2l6ZSk7XHJcbiAgICByaWNoVGV4dC5tYXhXaWR0aCA9IE1hdGgubWF4KDAsIHNwZWMuZnJhbWUud2lkdGggKiBzY2FsZSk7XHJcbiAgICByaWNoVGV4dC5oYW5kbGVUb3VjaEV2ZW50ID0gZmFsc2U7XHJcbiAgICByaWNoVGV4dC5ob3Jpem9udGFsQWxpZ24gPSBSaWNoVGV4dC5Ib3Jpem9udGFsQWxpZ25bdGV4dC5ob3Jpem9udGFsXTtcclxuICAgIHJpY2hUZXh0LnZlcnRpY2FsQWxpZ24gPSBSaWNoVGV4dC5WZXJ0aWNhbEFsaWduW3RleHQudmVydGljYWxdO1xyXG4gICAgcmljaFRleHQuZm9udEZhbWlseSA9IHN0eWxlLmZvbnRGYW1pbHkgPz8gJyc7XHJcbiAgICByaWNoVGV4dC51c2VTeXN0ZW1Gb250ID0gIXNwZWMuZm9udFV1aWQ7XHJcbiAgICByaWNoVGV4dC5mb250Q29sb3IgPSB0b0NvbG9yKGNjLkNvbG9yLCB7IHI6IDEsIGc6IDEsIGI6IDEsIGE6IDEgfSk7XHJcbiAgICBjb25zdCBmaWxsID0gZmlyc3RUZXh0RmlsbChzcGVjLmZpbGxzKTtcclxuICAgIGlmIChmaWxsPy5jb2xvcikge1xyXG4gICAgICAgIHJpY2hUZXh0LmZvbnRDb2xvciA9IHRvQ29sb3IoY2MuQ29sb3IsIGZpbGwuY29sb3IsIGZpbGwub3BhY2l0eSA/PyAxKTtcclxuICAgIH1cclxufVxyXG5cclxuZnVuY3Rpb24gbG9hZEFzc2V0KGFzc2V0TWFuYWdlcjogYW55LCB1dWlkOiBzdHJpbmcpOiBQcm9taXNlPGFueT4ge1xyXG4gICAgcmV0dXJuIG5ldyBQcm9taXNlKChyZXNvbHZlLCByZWplY3QpID0+IHtcclxuICAgICAgICBhc3NldE1hbmFnZXIubG9hZEFueSh7IHV1aWQgfSwgKGVycm9yOiBFcnJvciB8IG51bGwsIGFzc2V0OiBhbnkpID0+IHtcclxuICAgICAgICAgICAgaWYgKGVycm9yKSB7XHJcbiAgICAgICAgICAgICAgICByZWplY3QoZXJyb3IpO1xyXG4gICAgICAgICAgICAgICAgcmV0dXJuO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIHJlc29sdmUoYXNzZXQpO1xyXG4gICAgICAgIH0pO1xyXG4gICAgfSk7XHJcbn1cclxuXHJcbmFzeW5jIGZ1bmN0aW9uIHByZWZhYlNvdXJjZUdlb21ldHJ5KGNjOiBhbnksIHV1aWQ6IHN0cmluZyk6IFByb21pc2U8UHJlZmFiU291cmNlR2VvbWV0cnk+IHtcclxuICAgIGNvbnN0IGFzc2V0ID0gYXdhaXQgbG9hZEFzc2V0KGNjLmFzc2V0TWFuYWdlciwgdXVpZCk7XHJcbiAgICBjb25zdCByb290ID0gYXNzZXQ/LmRhdGE7XHJcbiAgICBpZiAoIXJvb3Q/LnNjYWxlKSB0aHJvdyBuZXcgRXJyb3IoJ+a6kCBQcmVmYWIg5qC56IqC54K557y65bCR5Y+v6K+75Y+W55qEIFNjYWxlJyk7XHJcbiAgICAvLyBOb2RlLnNjYWxlIGV4cG9zZXMgYW4gaW50ZXJuYWwgVmVjMy4gQ29weSBpdHMgbnVtYmVyczsgbmV2ZXIgbXV0YXRlIHRoZSBzaGFyZWQgYXNzZXQuXHJcbiAgICByZXR1cm4geyBzY2FsZTogeyB4OiByb290LnNjYWxlLngsIHk6IHJvb3Quc2NhbGUueSwgejogcm9vdC5zY2FsZS56IH0gfTtcclxufVxyXG5cclxuYXN5bmMgZnVuY3Rpb24gY29uZmlndXJlU3ByaXRlKFxyXG4gICAgbm9kZTogYW55LFxyXG4gICAgc3BlYzogU2NlbmVOb2RlU3BlYyxcclxuICAgIHNjYWxlOiBudW1iZXIsXHJcbiAgICBjYzogYW55LFxyXG4gICAgdGFyZ2V0RnJhbWU6IHsgd2lkdGg6IG51bWJlcjsgaGVpZ2h0OiBudW1iZXIgfSA9IHNwZWMuZnJhbWUsXHJcbik6IFByb21pc2U8dm9pZD4ge1xyXG4gICAgaWYgKCFzcGVjLnNwcml0ZSkge1xyXG4gICAgICAgIHJldHVybjtcclxuICAgIH1cclxuICAgIGNvbnN0IHsgU3ByaXRlLCBVSVRyYW5zZm9ybSwgYXNzZXRNYW5hZ2VyIH0gPSBjYztcclxuICAgIGNvbnN0IHNwcml0ZSA9IG5vZGUuZ2V0Q29tcG9uZW50KFNwcml0ZSkgPz8gbm9kZS5hZGRDb21wb25lbnQoU3ByaXRlKTtcclxuICAgIC8vIFJlc2V0IG9uIGV2ZXJ5IGltcG9ydDogY29sb3IgYmVsb25ncyB0byB0aGlzIFNwcml0ZSwgbmV2ZXIgaXRzIHNoYXJlZFxyXG4gICAgLy8gU3ByaXRlRnJhbWUvdGV4dHVyZS4gTm9kZSBvcGFjaXR5IGlzIGFwcGxpZWQgaW5kZXBlbmRlbnRseSBieSBVSU9wYWNpdHkuXHJcbiAgICBzcHJpdGUuY29sb3IgPSB0b0NvbG9yKGNjLkNvbG9yLCBzcGVjLnNwcml0ZS50aW50ID8/IHsgcjogMSwgZzogMSwgYjogMSwgYTogMSB9KTtcclxuICAgIGNvbnN0IHRyYW5zZm9ybSA9IG5vZGUuZ2V0Q29tcG9uZW50KFVJVHJhbnNmb3JtKTtcclxuICAgIGNvbnN0IHRhcmdldFdpZHRoID0gTWF0aC5tYXgoMCwgdGFyZ2V0RnJhbWUud2lkdGggKiBzY2FsZSk7XHJcbiAgICBjb25zdCB0YXJnZXRIZWlnaHQgPSBNYXRoLm1heCgwLCB0YXJnZXRGcmFtZS5oZWlnaHQgKiBzY2FsZSk7XHJcblxyXG4gICAgLy8gS2VlcCBhc3NpZ25tZW50IGRldGVybWluaXN0aWM6IGEgbmV3IFNwcml0ZSBtYXkgZGVmYXVsdCB0byBUUklNTUVEIGFuZFxyXG4gICAgLy8gaW1tZWRpYXRlbHkgcmV3cml0ZSBVSVRyYW5zZm9ybSB3aGVuIGl0cyBTcHJpdGVGcmFtZSBpcyBhc3NpZ25lZC5cclxuICAgIHNwcml0ZS5zaXplTW9kZSA9IFNwcml0ZS5TaXplTW9kZS5DVVNUT007XHJcbiAgICBjb25zdCBzcHJpdGVGcmFtZSA9IGF3YWl0IGxvYWRBc3NldChhc3NldE1hbmFnZXIsIHNwZWMuc3ByaXRlLnV1aWQpO1xyXG4gICAgc3ByaXRlLnNwcml0ZUZyYW1lID0gc3ByaXRlRnJhbWU7XHJcbiAgICBjb25zdCBzbGljZWQgPSBzcGVjLnNwcml0ZS5zbGljZWQgfHwgKCFzcGVjLnNwcml0ZS5zbGljZUZhbGxiYWNrXHJcbiAgICAgICAgJiYgW3Nwcml0ZUZyYW1lLmluc2V0TGVmdCwgc3ByaXRlRnJhbWUuaW5zZXRSaWdodCwgc3ByaXRlRnJhbWUuaW5zZXRUb3AsIHNwcml0ZUZyYW1lLmluc2V0Qm90dG9tXVxyXG4gICAgICAgICAgICAuc29tZSgodmFsdWUpID0+IE51bWJlci5pc0Zpbml0ZSh2YWx1ZSkgJiYgdmFsdWUgPiAwKSk7XHJcbiAgICBzcHJpdGUudHlwZSA9IHNwZWMuc3ByaXRlLnRpbGVkXHJcbiAgICAgICAgPyBTcHJpdGUuVHlwZS5USUxFRFxyXG4gICAgICAgIDogc2xpY2VkXHJcbiAgICAgICAgICAgID8gU3ByaXRlLlR5cGUuU0xJQ0VEXHJcbiAgICAgICAgICAgIDogU3ByaXRlLlR5cGUuU0lNUExFO1xyXG5cclxuICAgIGlmICghc2xpY2VkICYmICFzcGVjLnNwcml0ZS50aWxlZCkge1xyXG4gICAgICAgIHNwcml0ZS5zaXplTW9kZSA9IFNwcml0ZS5TaXplTW9kZS5UUklNTUVEO1xyXG4gICAgICAgIGNvbnN0IHRyaW1tZWRXaWR0aCA9IE51bWJlcih0cmFuc2Zvcm0/LmNvbnRlbnRTaXplPy53aWR0aCk7XHJcbiAgICAgICAgY29uc3QgdHJpbW1lZEhlaWdodCA9IE51bWJlcih0cmFuc2Zvcm0/LmNvbnRlbnRTaXplPy5oZWlnaHQpO1xyXG4gICAgICAgIGNvbnN0IHJhd1dpZHRoID0gTnVtYmVyKHNwcml0ZUZyYW1lPy5vcmlnaW5hbFNpemU/LndpZHRoID8/IHNwcml0ZUZyYW1lPy53aWR0aCk7XHJcbiAgICAgICAgY29uc3QgcmF3SGVpZ2h0ID0gTnVtYmVyKHNwcml0ZUZyYW1lPy5vcmlnaW5hbFNpemU/LmhlaWdodCA/PyBzcHJpdGVGcmFtZT8uaGVpZ2h0KTtcclxuICAgICAgICBjb25zdCBoYXNWYWxpZFNwcml0ZVNpemUgPSBOdW1iZXIuaXNGaW5pdGUodHJpbW1lZFdpZHRoKVxyXG4gICAgICAgICAgICAmJiBOdW1iZXIuaXNGaW5pdGUodHJpbW1lZEhlaWdodClcclxuICAgICAgICAgICAgJiYgTnVtYmVyLmlzRmluaXRlKHJhd1dpZHRoKVxyXG4gICAgICAgICAgICAmJiBOdW1iZXIuaXNGaW5pdGUocmF3SGVpZ2h0KVxyXG4gICAgICAgICAgICAmJiByYXdXaWR0aCA+IDBcclxuICAgICAgICAgICAgJiYgcmF3SGVpZ2h0ID4gMDtcclxuICAgICAgICBpZiAoaGFzVmFsaWRTcHJpdGVTaXplXHJcbiAgICAgICAgICAgICYmIE1hdGguYWJzKHJhd1dpZHRoIC0gdGFyZ2V0V2lkdGgpIDw9IDAuNTFcclxuICAgICAgICAgICAgJiYgTWF0aC5hYnMocmF3SGVpZ2h0IC0gdGFyZ2V0SGVpZ2h0KSA8PSAwLjUxKSB7XHJcbiAgICAgICAgICAgIHJldHVybjtcclxuICAgICAgICB9XHJcbiAgICAgICAgaWYgKGhhc1ZhbGlkU3ByaXRlU2l6ZSkge1xyXG4gICAgICAgICAgICBjb25zdCBzY2FsZVggPSB0YXJnZXRXaWR0aCAvIHJhd1dpZHRoO1xyXG4gICAgICAgICAgICBjb25zdCBzY2FsZVkgPSB0YXJnZXRIZWlnaHQgLyByYXdIZWlnaHQ7XHJcbiAgICAgICAgICAgIGlmIChNYXRoLmFicyhzY2FsZVggLSBzY2FsZVkpIDw9IDAuMDAwMSkge1xyXG4gICAgICAgICAgICAgICAgc3ByaXRlLnNpemVNb2RlID0gU3ByaXRlLlNpemVNb2RlLkNVU1RPTTtcclxuICAgICAgICAgICAgICAgIHNldEltcG9ydGVkQ29udGVudFNpemUodHJhbnNmb3JtLCB0cmltbWVkV2lkdGggKiBzY2FsZVgsIHRyaW1tZWRIZWlnaHQgKiBzY2FsZVkpO1xyXG4gICAgICAgICAgICAgICAgcmV0dXJuO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG5cclxuICAgIC8vIFNsaWNlZC90aWxlZCBzcHJpdGVzIGFuZCBzcHJpdGVzIHJlc2l6ZWQgaW4gRmlnbWEgbXVzdCByZXRhaW4gdGhlIGRlc2lnblxyXG4gICAgLy8gc2l6ZS4gQ29jb3MgcmVwcmVzZW50cyB0aGF0IHN0YXRlIGFzIENVU1RPTS5cclxuICAgIHNwcml0ZS5zaXplTW9kZSA9IFNwcml0ZS5TaXplTW9kZS5DVVNUT007XHJcbiAgICBzZXRJbXBvcnRlZENvbnRlbnRTaXplKHRyYW5zZm9ybSwgdGFyZ2V0V2lkdGgsIHRhcmdldEhlaWdodCk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHJlcXVpcmVzVGlsZWRNYXNrKHNwZWM6IFNjZW5lTm9kZVNwZWMpOiBib29sZWFuIHtcclxuICAgIHJldHVybiBzaG91bGRHZW5lcmF0ZU1hc2soc3BlYywgJ3RpbGVkLWhlbHBlcicpLnNob3VsZE1hc2s7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIG5hdGl2ZVRpbGVTY2FsZShzcGVjOiBTY2VuZU5vZGVTcGVjKTogbnVtYmVyIHtcclxuICAgIGNvbnN0IHNjYWxlID0gc3BlYy5zcHJpdGU/LnRpbGVTY2FsZTtcclxuICAgIHJldHVybiB0eXBlb2Ygc2NhbGUgPT09ICdudW1iZXInICYmIE51bWJlci5pc0Zpbml0ZShzY2FsZSkgJiYgc2NhbGUgPiAwXHJcbiAgICAgICAgPyBzY2FsZVxyXG4gICAgICAgIDogMTtcclxufVxyXG5cclxuZnVuY3Rpb24gdXNlc1RpbGVkU3ByaXRlSGVscGVyKHNwZWM6IFNjZW5lTm9kZVNwZWMpOiBib29sZWFuIHtcclxuICAgIHJldHVybiBCb29sZWFuKHNwZWMuc3ByaXRlPy50aWxlZClcclxuICAgICAgICAmJiAocmVxdWlyZXNUaWxlZE1hc2soc3BlYykgfHwgTWF0aC5hYnMobmF0aXZlVGlsZVNjYWxlKHNwZWMpIC0gMSkgPiAxZS02KTtcclxufVxyXG5cclxuZnVuY3Rpb24gdXNlc092ZXJmbG93U3ByaXRlSGVscGVyKHNwZWM6IFNjZW5lTm9kZVNwZWMpOiBib29sZWFuIHtcclxuICAgIHJldHVybiBCb29sZWFuKHNwZWMuc3ByaXRlPy5yZW5kZXJGcmFtZSlcclxuICAgICAgICAmJiAhc3BlYy5zcHJpdGU/LnNsaWNlZFxyXG4gICAgICAgICYmICFzcGVjLnNwcml0ZT8udGlsZWQ7XHJcbn1cclxuXHJcbmFzeW5jIGZ1bmN0aW9uIGNvbmZpZ3VyZU92ZXJmbG93U3ByaXRlSGVscGVyKFxyXG4gICAgbm9kZTogYW55LFxyXG4gICAgc3BlYzogU2NlbmVOb2RlU3BlYyxcclxuICAgIHNjYWxlOiBudW1iZXIsXHJcbiAgICBjYzogYW55LFxyXG4gICAgZ3VhcmQ/OiBQcmVmYWJPd25lcnNoaXBHdWFyZCxcclxuKTogUHJvbWlzZTx2b2lkPiB7XHJcbiAgICBjb25zdCByZW5kZXJGcmFtZSA9IHNwZWMuc3ByaXRlPy5yZW5kZXJGcmFtZTtcclxuICAgIGlmICghcmVuZGVyRnJhbWUpIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoYOi2hei+ueeVjCBQTkcg6IqC54K54oCcJHtzcGVjLm5hbWV94oCd57y65bCR5riy5p+T6L6555WM44CCYCk7XHJcbiAgICB9XHJcbiAgICBsZXQgaGVscGVyID0gbm9kZS5nZXRDaGlsZEJ5TmFtZShPVkVSRkxPV19TUFJJVEVfTk9ERV9OQU1FKTtcclxuICAgIGlmIChndWFyZCAmJiBoZWxwZXIpIHtcclxuICAgICAgICBhc3NlcnRPd25lZEhlbHBlclN1YnRyZWUoaGVscGVyLCBndWFyZCk7XHJcbiAgICB9XHJcbiAgICBpZiAoIWhlbHBlcikge1xyXG4gICAgICAgIGhlbHBlciA9IG5ldyBjYy5Ob2RlKE9WRVJGTE9XX1NQUklURV9OT0RFX05BTUUpO1xyXG4gICAgICAgIG5vZGUuYWRkQ2hpbGQoaGVscGVyKTtcclxuICAgIH1cclxuICAgIGhlbHBlci5uYW1lID0gT1ZFUkZMT1dfU1BSSVRFX05PREVfTkFNRTtcclxuICAgIGhlbHBlci5sYXllciA9IG5vZGUubGF5ZXI7XHJcbiAgICBoZWxwZXIuYWN0aXZlID0gdHJ1ZTtcclxuXHJcbiAgICBjb25zdCB0cmFuc2Zvcm0gPSBoZWxwZXIuZ2V0Q29tcG9uZW50KGNjLlVJVHJhbnNmb3JtKVxyXG4gICAgICAgID8/IGhlbHBlci5hZGRDb21wb25lbnQoY2MuVUlUcmFuc2Zvcm0pO1xyXG4gICAgdHJhbnNmb3JtLnNldEFuY2hvclBvaW50KDAuNSwgMC41KTtcclxuICAgIHNldEltcG9ydGVkQ29udGVudFNpemUoXHJcbiAgICAgICAgdHJhbnNmb3JtLFxyXG4gICAgICAgIE1hdGgubWF4KDAsIHJlbmRlckZyYW1lLndpZHRoICogc2NhbGUpLFxyXG4gICAgICAgIE1hdGgubWF4KDAsIHJlbmRlckZyYW1lLmhlaWdodCAqIHNjYWxlKSxcclxuICAgICk7XHJcbiAgICBhd2FpdCBjb25maWd1cmVTcHJpdGUoaGVscGVyLCBzcGVjLCBzY2FsZSwgY2MsIHJlbmRlckZyYW1lKTtcclxuXHJcbiAgICBjb25zdCBnZW9tZXRyeUNlbnRlclggPSBzcGVjLmZyYW1lLnggKyBzcGVjLmZyYW1lLndpZHRoIC8gMjtcclxuICAgIGNvbnN0IGdlb21ldHJ5Q2VudGVyWSA9IHNwZWMuZnJhbWUueSArIHNwZWMuZnJhbWUuaGVpZ2h0IC8gMjtcclxuICAgIGNvbnN0IHJlbmRlckNlbnRlclggPSByZW5kZXJGcmFtZS54ICsgcmVuZGVyRnJhbWUud2lkdGggLyAyO1xyXG4gICAgY29uc3QgcmVuZGVyQ2VudGVyWSA9IHJlbmRlckZyYW1lLnkgKyByZW5kZXJGcmFtZS5oZWlnaHQgLyAyO1xyXG4gICAgLy8gRmlnbWEgcGFnZSBZIHBvaW50cyBkb3dud2FyZCB3aGlsZSBDb2NvcyBVSSBZIHBvaW50cyB1cHdhcmQuXHJcbiAgICBjb25zdCB3b3JsZERlbHRhWCA9IChyZW5kZXJDZW50ZXJYIC0gZ2VvbWV0cnlDZW50ZXJYKSAqIHNjYWxlO1xyXG4gICAgY29uc3Qgd29ybGREZWx0YVkgPSAtKHJlbmRlckNlbnRlclkgLSBnZW9tZXRyeUNlbnRlclkpICogc2NhbGU7XHJcbiAgICBjb25zdCB3b3JsZFJvdGF0aW9uID0gTnVtYmVyLmlzRmluaXRlKHNwZWMud29ybGRSb3RhdGlvbilcclxuICAgICAgICA/IE51bWJlcihzcGVjLndvcmxkUm90YXRpb24pXHJcbiAgICAgICAgOiBzcGVjLnJvdGF0aW9uO1xyXG4gICAgY29uc3QgcmFkaWFucyA9IHdvcmxkUm90YXRpb24gKiBNYXRoLlBJIC8gMTgwO1xyXG4gICAgY29uc3QgY29zaW5lID0gTWF0aC5jb3MocmFkaWFucyk7XHJcbiAgICBjb25zdCBzaW5lID0gTWF0aC5zaW4ocmFkaWFucyk7XHJcbiAgICAvLyBUaGUgZXhwb3J0ZWQgUE5HIGlzIGFscmVhZHkgcmFzdGVyaXplZCBpbiBGaWdtYSBwYWdlIGF4ZXMuIENvdW50ZXJhY3RcclxuICAgIC8vIHRoZSBsb2dpY2FsIHNoZWxsJ3MgYWNjdW11bGF0ZWQgcm90YXRpb24gYW5kIGV4cHJlc3MgdGhlIHZpc3VhbC1jZW50ZXJcclxuICAgIC8vIG9mZnNldCBiYWNrIGluIHRoYXQgc2hlbGwncyBsb2NhbCBjb29yZGluYXRlIHN5c3RlbS5cclxuICAgIGNvbnN0IGxvY2FsWCA9IGNvc2luZSAqIHdvcmxkRGVsdGFYICsgc2luZSAqIHdvcmxkRGVsdGFZO1xyXG4gICAgY29uc3QgbG9jYWxZID0gLXNpbmUgKiB3b3JsZERlbHRhWCArIGNvc2luZSAqIHdvcmxkRGVsdGFZO1xyXG4gICAgaGVscGVyLnNldFBvc2l0aW9uKG5ldyBjYy5WZWMzKGxvY2FsWCwgbG9jYWxZLCAwKSk7XHJcbiAgICBoZWxwZXIuc2V0Um90YXRpb25Gcm9tRXVsZXIoMCwgMCwgLXdvcmxkUm90YXRpb24pO1xyXG4gICAgaGVscGVyLnNldFNjYWxlKG5ldyBjYy5WZWMzKDEsIDEsIDEpKTtcclxuICAgIGhlbHBlci5zZXRTaWJsaW5nSW5kZXgoMCk7XHJcbn1cclxuXHJcbmFzeW5jIGZ1bmN0aW9uIGNvbmZpZ3VyZVRpbGVkU3ByaXRlSGVscGVyKFxyXG4gICAgbm9kZTogYW55LFxyXG4gICAgc3BlYzogU2NlbmVOb2RlU3BlYyxcclxuICAgIHNjYWxlOiBudW1iZXIsXHJcbiAgICBjYzogYW55LFxyXG4gICAgZ3VhcmQ/OiBQcmVmYWJPd25lcnNoaXBHdWFyZCxcclxuKTogUHJvbWlzZTx2b2lkPiB7XHJcbiAgICBjb25zdCBuZWVkc01hc2sgPSByZXF1aXJlc1RpbGVkTWFzayhzcGVjKTtcclxuICAgIGxldCB0aWxlZE1hc2sgPSBub2RlLmdldENoaWxkQnlOYW1lKFRJTEVEX01BU0tfTk9ERV9OQU1FKTtcclxuICAgIGxldCB0aWxlZFNwcml0ZSA9IHRpbGVkTWFzaz8uZ2V0Q2hpbGRCeU5hbWUoVElMRURfU1BSSVRFX05PREVfTkFNRSlcclxuICAgICAgICA/PyBub2RlLmdldENoaWxkQnlOYW1lKFRJTEVEX1NQUklURV9OT0RFX05BTUUpO1xyXG4gICAgaWYgKGd1YXJkKSB7XHJcbiAgICAgICAgaWYgKHRpbGVkTWFzaykge1xyXG4gICAgICAgICAgICBhc3NlcnRPd25lZEhlbHBlclN1YnRyZWUodGlsZWRNYXNrLCBndWFyZCk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGlmICh0aWxlZFNwcml0ZSkge1xyXG4gICAgICAgICAgICBhc3NlcnRPd25lZEhlbHBlclN1YnRyZWUodGlsZWRTcHJpdGUsIGd1YXJkKTtcclxuICAgICAgICB9XHJcbiAgICB9XHJcbiAgICBpZiAobmVlZHNNYXNrKSB7XHJcbiAgICAgICAgaWYgKCF0aWxlZE1hc2spIHtcclxuICAgICAgICAgICAgdGlsZWRNYXNrID0gbmV3IGNjLk5vZGUoVElMRURfTUFTS19OT0RFX05BTUUpO1xyXG4gICAgICAgICAgICBub2RlLmFkZENoaWxkKHRpbGVkTWFzayk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHRpbGVkTWFzay5uYW1lID0gVElMRURfTUFTS19OT0RFX05BTUU7XHJcbiAgICAgICAgdGlsZWRNYXNrLmxheWVyID0gbm9kZS5sYXllcjtcclxuICAgICAgICB0aWxlZE1hc2suYWN0aXZlID0gdHJ1ZTtcclxuICAgICAgICBjb25zdCBtYXNrVHJhbnNmb3JtID0gdGlsZWRNYXNrLmdldENvbXBvbmVudChjYy5VSVRyYW5zZm9ybSlcclxuICAgICAgICAgICAgPz8gdGlsZWRNYXNrLmFkZENvbXBvbmVudChjYy5VSVRyYW5zZm9ybSk7XHJcbiAgICAgICAgbWFza1RyYW5zZm9ybS5zZXRBbmNob3JQb2ludCgwLjUsIDAuNSk7XHJcbiAgICAgICAgc2V0SW1wb3J0ZWRDb250ZW50U2l6ZShcclxuICAgICAgICAgICAgbWFza1RyYW5zZm9ybSxcclxuICAgICAgICAgICAgTWF0aC5tYXgoMCwgc3BlYy5mcmFtZS53aWR0aCAqIHNjYWxlKSxcclxuICAgICAgICAgICAgTWF0aC5tYXgoMCwgc3BlYy5mcmFtZS5oZWlnaHQgKiBzY2FsZSksXHJcbiAgICAgICAgKTtcclxuICAgICAgICB0aWxlZE1hc2suc2V0UG9zaXRpb24obmV3IGNjLlZlYzMoMCwgMCwgMCkpO1xyXG4gICAgICAgIHRpbGVkTWFzay5zZXRSb3RhdGlvbkZyb21FdWxlcigwLCAwLCAwKTtcclxuICAgICAgICB0aWxlZE1hc2suc2V0U2NhbGUobmV3IGNjLlZlYzMoMSwgMSwgMSkpO1xyXG4gICAgICAgIGNvbmZpZ3VyZVRpbGVkRWxsaXBzZU1hc2sodGlsZWRNYXNrLCBzcGVjLCBjYywgZ3VhcmQpO1xyXG4gICAgICAgIHRpbGVkTWFzay5zZXRTaWJsaW5nSW5kZXgoMCk7XHJcbiAgICB9IGVsc2UgaWYgKHRpbGVkTWFzaykge1xyXG4gICAgICAgIGZvciAoY29uc3QgY2hpbGQgb2YgWy4uLnRpbGVkTWFzay5jaGlsZHJlbl0pIHtcclxuICAgICAgICAgICAgc2V0UGFyZW50S2VlcGluZ1dvcmxkKGNoaWxkLCBub2RlKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgdGlsZWRNYXNrLnJlbW92ZUZyb21QYXJlbnQoKTtcclxuICAgICAgICB0aWxlZE1hc2suZGVzdHJveSgpO1xyXG4gICAgICAgIHRpbGVkTWFzayA9IG51bGw7XHJcbiAgICB9XHJcbiAgICBjb25zdCBzcHJpdGVQYXJlbnQgPSB0aWxlZE1hc2sgPz8gbm9kZTtcclxuICAgIGlmICghdGlsZWRTcHJpdGUpIHtcclxuICAgICAgICB0aWxlZFNwcml0ZSA9IG5ldyBjYy5Ob2RlKFRJTEVEX1NQUklURV9OT0RFX05BTUUpO1xyXG4gICAgICAgIHNwcml0ZVBhcmVudC5hZGRDaGlsZCh0aWxlZFNwcml0ZSk7XHJcbiAgICB9IGVsc2UgaWYgKHRpbGVkU3ByaXRlLnBhcmVudCAhPT0gc3ByaXRlUGFyZW50KSB7XHJcbiAgICAgICAgdGlsZWRTcHJpdGUucGFyZW50ID0gc3ByaXRlUGFyZW50O1xyXG4gICAgfVxyXG4gICAgdGlsZWRTcHJpdGUubmFtZSA9IFRJTEVEX1NQUklURV9OT0RFX05BTUU7XHJcbiAgICB0aWxlZFNwcml0ZS5sYXllciA9IG5vZGUubGF5ZXI7XHJcbiAgICB0aWxlZFNwcml0ZS5hY3RpdmUgPSB0cnVlO1xyXG4gICAgYXdhaXQgY29uZmlndXJlU3ByaXRlKHRpbGVkU3ByaXRlLCBzcGVjLCBzY2FsZSwgY2MpO1xyXG4gICAgY29uc3QgdGlsZVNjYWxlID0gbmF0aXZlVGlsZVNjYWxlKHNwZWMpO1xyXG4gICAgY29uc3QgdHJhbnNmb3JtID0gdGlsZWRTcHJpdGUuZ2V0Q29tcG9uZW50KGNjLlVJVHJhbnNmb3JtKVxyXG4gICAgICAgID8/IHRpbGVkU3ByaXRlLmFkZENvbXBvbmVudChjYy5VSVRyYW5zZm9ybSk7XHJcbiAgICB0cmFuc2Zvcm0uc2V0QW5jaG9yUG9pbnQoMC41LCAwLjUpO1xyXG4gICAgc2V0SW1wb3J0ZWRDb250ZW50U2l6ZShcclxuICAgICAgICB0cmFuc2Zvcm0sXHJcbiAgICAgICAgTWF0aC5tYXgoMCwgc3BlYy5mcmFtZS53aWR0aCAqIHNjYWxlIC8gdGlsZVNjYWxlKSxcclxuICAgICAgICBNYXRoLm1heCgwLCBzcGVjLmZyYW1lLmhlaWdodCAqIHNjYWxlIC8gdGlsZVNjYWxlKSxcclxuICAgICk7XHJcbiAgICB0aWxlZFNwcml0ZS5zZXRQb3NpdGlvbihuZXcgY2MuVmVjMygwLCAwLCAwKSk7XHJcbiAgICB0aWxlZFNwcml0ZS5zZXRSb3RhdGlvbkZyb21FdWxlcigwLCAwLCAwKTtcclxuICAgIHRpbGVkU3ByaXRlLnNldFNjYWxlKG5ldyBjYy5WZWMzKHRpbGVTY2FsZSwgdGlsZVNjYWxlLCAxKSk7XHJcbiAgICB0aWxlZFNwcml0ZS5zZXRTaWJsaW5nSW5kZXgoMCk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGNvbmZpZ3VyZU9wYWNpdHkobm9kZTogYW55LCBzcGVjOiBTY2VuZU5vZGVTcGVjLCBjYzogYW55KTogdm9pZCB7XHJcbiAgICBpZiAoc3BlYy5vcGFjaXR5ID49IDAuOTk5KSB7XHJcbiAgICAgICAgcmV0dXJuO1xyXG4gICAgfVxyXG4gICAgY29uc3Qgb3BhY2l0eSA9IG5vZGUuZ2V0Q29tcG9uZW50KGNjLlVJT3BhY2l0eSkgPz8gbm9kZS5hZGRDb21wb25lbnQoY2MuVUlPcGFjaXR5KTtcclxuICAgIG9wYWNpdHkub3BhY2l0eSA9IE1hdGgucm91bmQoTWF0aC5tYXgoMCwgTWF0aC5taW4oMSwgc3BlYy5vcGFjaXR5KSkgKiAyNTUpO1xyXG59XHJcblxyXG5mdW5jdGlvbiBjb25maWd1cmVMYXlvdXQobm9kZTogYW55LCBzcGVjOiBTY2VuZU5vZGVTcGVjLCBzY2FsZTogbnVtYmVyLCBjYzogYW55KTogdm9pZCB7XHJcbiAgICBjb25zdCBtb2RlID0gc3BlYy5sYXlvdXQ/Lm1vZGU7XHJcbiAgICBpZiAoIW1vZGUgfHwgbW9kZSA9PT0gJ05PTkUnKSB7XHJcbiAgICAgICAgcmV0dXJuO1xyXG4gICAgfVxyXG4gICAgY29uc3QgeyBMYXlvdXQsIFNpemUgfSA9IGNjO1xyXG4gICAgY29uc3QgbGF5b3V0ID0gbm9kZS5nZXRDb21wb25lbnQoTGF5b3V0KSA/PyBub2RlLmFkZENvbXBvbmVudChMYXlvdXQpO1xyXG4gICAgbGF5b3V0LnR5cGUgPSBtb2RlID09PSAnSE9SSVpPTlRBTCdcclxuICAgICAgICA/IExheW91dC5UeXBlLkhPUklaT05UQUxcclxuICAgICAgICA6IG1vZGUgPT09ICdWRVJUSUNBTCdcclxuICAgICAgICAgICAgPyBMYXlvdXQuVHlwZS5WRVJUSUNBTFxyXG4gICAgICAgICAgICA6IExheW91dC5UeXBlLkdSSUQ7XHJcbiAgICBpZiAobW9kZSA9PT0gJ0dSSUQnKSB7XHJcbiAgICAgICAgbGF5b3V0LnN0YXJ0QXhpcyA9IHNwZWMubGF5b3V0Py5zb3VyY2VNb2RlID09PSAnVkVSVElDQUwnXHJcbiAgICAgICAgICAgID8gTGF5b3V0LkF4aXNEaXJlY3Rpb24uVkVSVElDQUxcclxuICAgICAgICAgICAgOiBMYXlvdXQuQXhpc0RpcmVjdGlvbi5IT1JJWk9OVEFMO1xyXG4gICAgfVxyXG4gICAgbGF5b3V0LnJlc2l6ZU1vZGUgPSBMYXlvdXQuUmVzaXplTW9kZS5OT05FO1xyXG4gICAgbGF5b3V0LnBhZGRpbmdMZWZ0ID0gc3BlYy5sYXlvdXQhLnBhZGRpbmdMZWZ0ICogc2NhbGU7XHJcbiAgICBsYXlvdXQucGFkZGluZ1JpZ2h0ID0gc3BlYy5sYXlvdXQhLnBhZGRpbmdSaWdodCAqIHNjYWxlO1xyXG4gICAgbGF5b3V0LnBhZGRpbmdUb3AgPSBzcGVjLmxheW91dCEucGFkZGluZ1RvcCAqIHNjYWxlO1xyXG4gICAgbGF5b3V0LnBhZGRpbmdCb3R0b20gPSBzcGVjLmxheW91dCEucGFkZGluZ0JvdHRvbSAqIHNjYWxlO1xyXG4gICAgbGF5b3V0LnNwYWNpbmdYID0gc3BlYy5sYXlvdXQhLml0ZW1TcGFjaW5nICogc2NhbGU7XHJcbiAgICBsYXlvdXQuc3BhY2luZ1kgPSAobW9kZSA9PT0gJ0dSSUQnID8gc3BlYy5sYXlvdXQhLmNvdW50ZXJTcGFjaW5nIDogc3BlYy5sYXlvdXQhLml0ZW1TcGFjaW5nKSAqIHNjYWxlO1xyXG4gICAgY29uc3QgYWN0aXZlQ2hpbGRyZW4gPSBzcGVjLmNoaWxkcmVuLmZpbHRlcigoY2hpbGQpID0+IGNoaWxkLnZpc2libGUpO1xyXG4gICAgaWYgKG1vZGUgPT09ICdIT1JJWk9OVEFMJyAmJiBhY3RpdmVDaGlsZHJlbi5sZW5ndGgpIHtcclxuICAgICAgICBjb25zdCBjaGlsZHJlbldpZHRoID0gYWN0aXZlQ2hpbGRyZW4ucmVkdWNlKCh0b3RhbCwgY2hpbGQpID0+IHRvdGFsICsgY2hpbGQuZnJhbWUud2lkdGggKiBzY2FsZSwgMCk7XHJcbiAgICAgICAgY29uc3QgaW5uZXJXaWR0aCA9IHNwZWMuZnJhbWUud2lkdGggKiBzY2FsZSAtIGxheW91dC5wYWRkaW5nTGVmdCAtIGxheW91dC5wYWRkaW5nUmlnaHQ7XHJcbiAgICAgICAgaWYgKHNwZWMubGF5b3V0IS5wcmltYXJ5QWxpZ24gPT09ICdTUEFDRV9CRVRXRUVOJyAmJiBhY3RpdmVDaGlsZHJlbi5sZW5ndGggPiAxKSB7XHJcbiAgICAgICAgICAgIGxheW91dC5zcGFjaW5nWCA9IE1hdGgubWF4KDAsIChpbm5lcldpZHRoIC0gY2hpbGRyZW5XaWR0aCkgLyAoYWN0aXZlQ2hpbGRyZW4ubGVuZ3RoIC0gMSkpO1xyXG4gICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgIGNvbnN0IHVzZWQgPSBjaGlsZHJlbldpZHRoICsgbGF5b3V0LnNwYWNpbmdYICogTWF0aC5tYXgoMCwgYWN0aXZlQ2hpbGRyZW4ubGVuZ3RoIC0gMSk7XHJcbiAgICAgICAgICAgIGNvbnN0IHJlbWFpbmluZyA9IE1hdGgubWF4KDAsIGlubmVyV2lkdGggLSB1c2VkKTtcclxuICAgICAgICAgICAgaWYgKHNwZWMubGF5b3V0IS5wcmltYXJ5QWxpZ24gPT09ICdDRU5URVInKSB7XHJcbiAgICAgICAgICAgICAgICBsYXlvdXQucGFkZGluZ0xlZnQgKz0gcmVtYWluaW5nIC8gMjtcclxuICAgICAgICAgICAgfSBlbHNlIGlmIChzcGVjLmxheW91dCEucHJpbWFyeUFsaWduID09PSAnTUFYJykge1xyXG4gICAgICAgICAgICAgICAgbGF5b3V0LnBhZGRpbmdMZWZ0ICs9IHJlbWFpbmluZztcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgIH1cclxuICAgIH0gZWxzZSBpZiAobW9kZSA9PT0gJ1ZFUlRJQ0FMJyAmJiBhY3RpdmVDaGlsZHJlbi5sZW5ndGgpIHtcclxuICAgICAgICBjb25zdCBjaGlsZHJlbkhlaWdodCA9IGFjdGl2ZUNoaWxkcmVuLnJlZHVjZSgodG90YWwsIGNoaWxkKSA9PiB0b3RhbCArIGNoaWxkLmZyYW1lLmhlaWdodCAqIHNjYWxlLCAwKTtcclxuICAgICAgICBjb25zdCBpbm5lckhlaWdodCA9IHNwZWMuZnJhbWUuaGVpZ2h0ICogc2NhbGUgLSBsYXlvdXQucGFkZGluZ1RvcCAtIGxheW91dC5wYWRkaW5nQm90dG9tO1xyXG4gICAgICAgIGlmIChzcGVjLmxheW91dCEucHJpbWFyeUFsaWduID09PSAnU1BBQ0VfQkVUV0VFTicgJiYgYWN0aXZlQ2hpbGRyZW4ubGVuZ3RoID4gMSkge1xyXG4gICAgICAgICAgICBsYXlvdXQuc3BhY2luZ1kgPSBNYXRoLm1heCgwLCAoaW5uZXJIZWlnaHQgLSBjaGlsZHJlbkhlaWdodCkgLyAoYWN0aXZlQ2hpbGRyZW4ubGVuZ3RoIC0gMSkpO1xyXG4gICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgIGNvbnN0IHVzZWQgPSBjaGlsZHJlbkhlaWdodCArIGxheW91dC5zcGFjaW5nWSAqIE1hdGgubWF4KDAsIGFjdGl2ZUNoaWxkcmVuLmxlbmd0aCAtIDEpO1xyXG4gICAgICAgICAgICBjb25zdCByZW1haW5pbmcgPSBNYXRoLm1heCgwLCBpbm5lckhlaWdodCAtIHVzZWQpO1xyXG4gICAgICAgICAgICBpZiAoc3BlYy5sYXlvdXQhLnByaW1hcnlBbGlnbiA9PT0gJ0NFTlRFUicpIHtcclxuICAgICAgICAgICAgICAgIGxheW91dC5wYWRkaW5nVG9wICs9IHJlbWFpbmluZyAvIDI7XHJcbiAgICAgICAgICAgIH0gZWxzZSBpZiAoc3BlYy5sYXlvdXQhLnByaW1hcnlBbGlnbiA9PT0gJ01BWCcpIHtcclxuICAgICAgICAgICAgICAgIGxheW91dC5wYWRkaW5nVG9wICs9IHJlbWFpbmluZztcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgIH1cclxuICAgIH1cclxuICAgIGlmIChtb2RlID09PSAnR1JJRCcgJiYgc3BlYy5jaGlsZHJlbi5sZW5ndGgpIHtcclxuICAgICAgICBsYXlvdXQuY2VsbFNpemUgPSBuZXcgU2l6ZShcclxuICAgICAgICAgICAgTWF0aC5tYXgoLi4uc3BlYy5jaGlsZHJlbi5tYXAoKGNoaWxkKSA9PiBjaGlsZC5mcmFtZS53aWR0aCkpICogc2NhbGUsXHJcbiAgICAgICAgICAgIE1hdGgubWF4KC4uLnNwZWMuY2hpbGRyZW4ubWFwKChjaGlsZCkgPT4gY2hpbGQuZnJhbWUuaGVpZ2h0KSkgKiBzY2FsZSxcclxuICAgICAgICApO1xyXG4gICAgfVxyXG59XHJcblxyXG5mdW5jdGlvbiBhcHBseUNvdW50ZXJBbGlnbm1lbnQoXHJcbiAgICBwYXJlbnQ6IGFueSxcclxuICAgIHNwZWM6IFNjZW5lTm9kZVNwZWMsXHJcbiAgICBub2RlTWFwOiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmc+LFxyXG4gICAgc2NhbGU6IG51bWJlcixcclxuICAgIGNjOiBhbnksXHJcbik6IHZvaWQge1xyXG4gICAgY29uc3QgbW9kZSA9IHNwZWMubGF5b3V0Py5tb2RlO1xyXG4gICAgY29uc3QgYWxpZ25tZW50ID0gc3BlYy5sYXlvdXQ/LmNvdW50ZXJBbGlnbjtcclxuICAgIGlmICghbW9kZSB8fCAhYWxpZ25tZW50IHx8ICFbJ0hPUklaT05UQUwnLCAnVkVSVElDQUwnXS5pbmNsdWRlcyhtb2RlKSkge1xyXG4gICAgICAgIHJldHVybjtcclxuICAgIH1cclxuICAgIGNvbnN0IHBhcmVudFRyYW5zZm9ybSA9IHBhcmVudC5nZXRDb21wb25lbnQoY2MuVUlUcmFuc2Zvcm0pO1xyXG4gICAgY29uc3QgcGFyZW50V2lkdGggPSBOdW1iZXIocGFyZW50VHJhbnNmb3JtPy5jb250ZW50U2l6ZT8ud2lkdGgpID4gMFxyXG4gICAgICAgID8gTnVtYmVyKHBhcmVudFRyYW5zZm9ybS5jb250ZW50U2l6ZS53aWR0aClcclxuICAgICAgICA6IHNwZWMuZnJhbWUud2lkdGggKiBzY2FsZTtcclxuICAgIGNvbnN0IHBhcmVudEhlaWdodCA9IE51bWJlcihwYXJlbnRUcmFuc2Zvcm0/LmNvbnRlbnRTaXplPy5oZWlnaHQpID4gMFxyXG4gICAgICAgID8gTnVtYmVyKHBhcmVudFRyYW5zZm9ybS5jb250ZW50U2l6ZS5oZWlnaHQpXHJcbiAgICAgICAgOiBzcGVjLmZyYW1lLmhlaWdodCAqIHNjYWxlO1xyXG4gICAgY29uc3QgbGF5b3V0V2lkdGggPSBzcGVjLmZyYW1lLndpZHRoICogc2NhbGU7XHJcbiAgICBjb25zdCBsYXlvdXRIZWlnaHQgPSBzcGVjLmZyYW1lLmhlaWdodCAqIHNjYWxlO1xyXG4gICAgY29uc3QgbGVmdCA9IHNwZWMubGF5b3V0IS5wYWRkaW5nTGVmdCAqIHNjYWxlO1xyXG4gICAgY29uc3QgcmlnaHQgPSBzcGVjLmxheW91dCEucGFkZGluZ1JpZ2h0ICogc2NhbGU7XHJcbiAgICBjb25zdCB0b3AgPSBzcGVjLmxheW91dCEucGFkZGluZ1RvcCAqIHNjYWxlO1xyXG4gICAgY29uc3QgYm90dG9tID0gc3BlYy5sYXlvdXQhLnBhZGRpbmdCb3R0b20gKiBzY2FsZTtcclxuICAgIGNvbnN0IHBhcmVudEFuY2hvciA9IHBhcmVudFRyYW5zZm9ybT8uYW5jaG9yUG9pbnQgPz8geyB4OiAwLjUsIHk6IDAuNSB9O1xyXG4gICAgZm9yIChjb25zdCBjaGlsZFNwZWMgb2Ygc3BlYy5jaGlsZHJlbikge1xyXG4gICAgICAgIGNvbnN0IHV1aWQgPSBub2RlTWFwW2NoaWxkU3BlYy5maWdtYUlkXTtcclxuICAgICAgICBjb25zdCBjaGlsZCA9IHV1aWQgPyBmaW5kQnlVdWlkKHBhcmVudCwgdXVpZCkgOiBudWxsO1xyXG4gICAgICAgIGNvbnN0IHRyYW5zZm9ybSA9IGNoaWxkPy5nZXRDb21wb25lbnQoY2MuVUlUcmFuc2Zvcm0pO1xyXG4gICAgICAgIGlmICghY2hpbGQgfHwgIXRyYW5zZm9ybSkge1xyXG4gICAgICAgICAgICBjb250aW51ZTtcclxuICAgICAgICB9XHJcbiAgICAgICAgY29uc3QgcG9zaXRpb24gPSBjaGlsZC5wb3NpdGlvbi5jbG9uZSgpO1xyXG4gICAgICAgIGlmIChtb2RlID09PSAnSE9SSVpPTlRBTCcpIHtcclxuICAgICAgICAgICAgY29uc3QgYXZhaWxhYmxlID0gTWF0aC5tYXgoMCwgbGF5b3V0SGVpZ2h0IC0gdG9wIC0gYm90dG9tKTtcclxuICAgICAgICAgICAgbGV0IHRvcE9mZnNldCA9IHRvcDtcclxuICAgICAgICAgICAgaWYgKGFsaWdubWVudCA9PT0gJ0NFTlRFUicpIHtcclxuICAgICAgICAgICAgICAgIHRvcE9mZnNldCA9IHRvcCArIChhdmFpbGFibGUgLSB0cmFuc2Zvcm0uaGVpZ2h0KSAvIDI7XHJcbiAgICAgICAgICAgIH0gZWxzZSBpZiAoYWxpZ25tZW50ID09PSAnTUFYJykge1xyXG4gICAgICAgICAgICAgICAgdG9wT2Zmc2V0ID0gbGF5b3V0SGVpZ2h0IC0gYm90dG9tIC0gdHJhbnNmb3JtLmhlaWdodDtcclxuICAgICAgICAgICAgfSBlbHNlIHtcclxuICAgICAgICAgICAgICAgIGlmIChhbGlnbm1lbnQgPT09ICdTVFJFVENIJykge1xyXG4gICAgICAgICAgICAgICAgICAgIHNldEltcG9ydGVkQ29udGVudFNpemUodHJhbnNmb3JtLCB0cmFuc2Zvcm0ud2lkdGgsIGF2YWlsYWJsZSk7XHJcbiAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgcG9zaXRpb24ueSA9IHBhcmVudEhlaWdodCAqICgxIC0gcGFyZW50QW5jaG9yLnkpXHJcbiAgICAgICAgICAgICAgICAtIHRvcE9mZnNldFxyXG4gICAgICAgICAgICAgICAgLSB0cmFuc2Zvcm0uaGVpZ2h0ICogKDEgLSAodHJhbnNmb3JtLmFuY2hvclBvaW50Py55ID8/IDAuNSkpO1xyXG4gICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGF2YWlsYWJsZSA9IE1hdGgubWF4KDAsIGxheW91dFdpZHRoIC0gbGVmdCAtIHJpZ2h0KTtcclxuICAgICAgICAgICAgbGV0IGxlZnRPZmZzZXQgPSBsZWZ0O1xyXG4gICAgICAgICAgICBpZiAoYWxpZ25tZW50ID09PSAnQ0VOVEVSJykge1xyXG4gICAgICAgICAgICAgICAgbGVmdE9mZnNldCA9IGxlZnQgKyAoYXZhaWxhYmxlIC0gdHJhbnNmb3JtLndpZHRoKSAvIDI7XHJcbiAgICAgICAgICAgIH0gZWxzZSBpZiAoYWxpZ25tZW50ID09PSAnTUFYJykge1xyXG4gICAgICAgICAgICAgICAgbGVmdE9mZnNldCA9IGxheW91dFdpZHRoIC0gcmlnaHQgLSB0cmFuc2Zvcm0ud2lkdGg7XHJcbiAgICAgICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgICAgICBpZiAoYWxpZ25tZW50ID09PSAnU1RSRVRDSCcpIHtcclxuICAgICAgICAgICAgICAgICAgICBzZXRJbXBvcnRlZENvbnRlbnRTaXplKHRyYW5zZm9ybSwgYXZhaWxhYmxlLCB0cmFuc2Zvcm0uaGVpZ2h0KTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBwb3NpdGlvbi54ID0gbGVmdE9mZnNldFxyXG4gICAgICAgICAgICAgICAgLSBwYXJlbnRXaWR0aCAqIHBhcmVudEFuY2hvci54XHJcbiAgICAgICAgICAgICAgICArIHRyYW5zZm9ybS53aWR0aCAqICh0cmFuc2Zvcm0uYW5jaG9yUG9pbnQ/LnggPz8gMC41KTtcclxuICAgICAgICB9XHJcbiAgICAgICAgY2hpbGQuc2V0UG9zaXRpb24ocG9zaXRpb24pO1xyXG4gICAgfVxyXG59XHJcblxyXG5mdW5jdGlvbiBsb2dNYXNrRGVjaXNpb24oc3BlYzogU2NlbmVOb2RlU3BlYywgdGFyZ2V0OiBNYXNrVGFyZ2V0ID0gJ25vZGUnKTogdm9pZCB7XHJcbiAgICBjb25zb2xlLmxvZygnW0ZpZ21hIEltcG9ydGVyIE1hc2sg5Yaz562WXScsIEpTT04uc3RyaW5naWZ5KHtcclxuICAgICAgICBmaWdtYUlkOiBzcGVjLmZpZ21hSWQsXHJcbiAgICAgICAgbm9kZU5hbWU6IHNwZWMubmFtZSxcclxuICAgICAgICB0YXJnZXQsXHJcbiAgICAgICAgLi4uc2hvdWxkR2VuZXJhdGVNYXNrKHNwZWMsIHRhcmdldCksXHJcbiAgICB9KSk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGFzc2VydE1hc2tDb21wb25lbnRzT3duZWQobm9kZTogYW55LCBjYzogYW55LCBndWFyZD86IFByZWZhYk93bmVyc2hpcEd1YXJkKTogdm9pZCB7XHJcbiAgICBmb3IgKGNvbnN0IHR5cGUgb2YgW2NjLk1hc2ssIGNjLkdyYXBoaWNzXSkge1xyXG4gICAgICAgIGNvbnN0IGNvbXBvbmVudCA9IG5vZGUuZ2V0Q29tcG9uZW50KHR5cGUpO1xyXG4gICAgICAgIGlmICghY29tcG9uZW50KSBjb250aW51ZTtcclxuICAgICAgICBpZiAoZ3VhcmQpIHtcclxuICAgICAgICAgICAgYXNzZXJ0T3duZWRHZW5lcmF0ZWRDb21wb25lbnQoY29tcG9uZW50LCBndWFyZCwgbm9kZS5uYW1lKTtcclxuICAgICAgICB9IGVsc2UgaWYgKCFzZXNzaW9uTWFza0NvbXBvbmVudHMuaGFzKGNvbXBvbmVudCkpIHtcclxuICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKGDoioLngrnigJwke25vZGUubmFtZX3igJ3kuIrnmoQgJHt0eXBlLm5hbWV9IOe8uuWwkeWvvOWFpeWZqOW9kuWxnuiusOW9le+8jOW3suWBnOatouabtOaWsOS7peS/neaKpOaJi+W3pee7hOS7tu+8m+ivt+S9v+eUqOW4puWQjOatpeiusOW9leeahCBQcmVmYWIg5oiW5a+85YWl5Li65paw6IqC54K544CCYCk7XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG59XHJcblxyXG5mdW5jdGlvbiBjb25maWd1cmVUaWxlZEVsbGlwc2VNYXNrKFxyXG4gICAgbm9kZTogYW55LCBzcGVjOiBTY2VuZU5vZGVTcGVjLCBjYzogYW55LCBndWFyZD86IFByZWZhYk93bmVyc2hpcEd1YXJkLFxyXG4pOiB2b2lkIHtcclxuICAgIGxvZ01hc2tEZWNpc2lvbihzcGVjLCAndGlsZWQtaGVscGVyJyk7XHJcbiAgICBhc3NlcnRNYXNrQ29tcG9uZW50c093bmVkKG5vZGUsIGNjLCBndWFyZCk7XHJcbiAgICAvLyBQcm92aXNpb24gR3JhcGhpY3MgZXZlbiBmb3IgaW5hY3RpdmUgbm9kZXMgc28gb3duZXJzaGlwIGlzIGNhcHR1cmVkIG5vdyxcclxuICAgIC8vIG5vdCBsb3N0IHdoZW4gTWFzay5vbkxvYWQgY3JlYXRlcyBpdHMgcmVuZGVyZXIgb24gYSBsYXRlciBhY3RpdmF0aW9uLlxyXG4gICAgY29uc3QgZ3JhcGhpY3MgPSBub2RlLmdldENvbXBvbmVudChjYy5HcmFwaGljcykgPz8gbm9kZS5hZGRDb21wb25lbnQoY2MuR3JhcGhpY3MpO1xyXG4gICAgc2Vzc2lvbk1hc2tDb21wb25lbnRzLmFkZChncmFwaGljcyk7XHJcbiAgICBncmFwaGljcy5lbmFibGVkID0gdHJ1ZTtcclxuICAgIC8vIE1hc2sgb3ducyB0aGUgZHJhd2luZzogY2xlYXJpbmcgaGVyZSB3b3VsZCBlcmFzZSBhIHJldXNlZCBtYXNrIHdoZW4gdGhlXHJcbiAgICAvLyB0eXBlIHN0YXlzIHVuY2hhbmdlZCAoaXRzIHB1YmxpYyBzZXR0ZXIgZG9lcyBub3QgcmVkcmF3IGlkZW50aWNhbCB0eXBlcykuXHJcbiAgICBjb25zdCBtYXNrID0gbm9kZS5nZXRDb21wb25lbnQoY2MuTWFzaykgPz8gbm9kZS5hZGRDb21wb25lbnQoY2MuTWFzayk7XHJcbiAgICBzZXNzaW9uTWFza0NvbXBvbmVudHMuYWRkKG1hc2spO1xyXG4gICAgc2V0TWFza1NoYXBlU2FmZWx5KG1hc2ssIGNjLk1hc2suVHlwZS5HUkFQSElDU19FTExJUFNFID8/IGNjLk1hc2suVHlwZS5FTExJUFNFKTtcclxufVxyXG5cclxuZnVuY3Rpb24gaGFzQnV0dG9uQW5jZXN0b3Iobm9kZTogYW55LCBjYzogYW55KTogYm9vbGVhbiB7XHJcbiAgICBmb3IgKGxldCBwYXJlbnQgPSBub2RlLnBhcmVudDsgcGFyZW50OyBwYXJlbnQgPSBwYXJlbnQucGFyZW50KSB7XHJcbiAgICAgICAgaWYgKHBhcmVudC5nZXRDb21wb25lbnQoY2MuQnV0dG9uKSkgcmV0dXJuIHRydWU7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gZmFsc2U7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGNvbmZpZ3VyZUJ1dHRvbihub2RlOiBhbnksIHNwZWM6IFNjZW5lTm9kZVNwZWMsIGNjOiBhbnkpOiB2b2lkIHtcclxuICAgIGlmIChzcGVjLmtpbmQgPT09ICdidXR0b24nICYmICFoYXNCdXR0b25BbmNlc3Rvcihub2RlLCBjYykpIHtcclxuICAgICAgICBjb25zdCBidXR0b24gPSBub2RlLmdldENvbXBvbmVudChjYy5CdXR0b24pID8/IG5vZGUuYWRkQ29tcG9uZW50KGNjLkJ1dHRvbik7XHJcbiAgICAgICAgYnV0dG9uLnRhcmdldCA9IG5vZGU7XHJcbiAgICAgICAgYnV0dG9uLnRyYW5zaXRpb24gPSBjYy5CdXR0b24uVHJhbnNpdGlvbi5TQ0FMRTtcclxuICAgICAgICBidXR0b24uem9vbVNjYWxlID0gMS4xNTtcclxuICAgICAgICBidXR0b24uZHVyYXRpb24gPSAwLjE7XHJcbiAgICB9XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGNvdW50U3BlY3Moc3BlY3M6IFNjZW5lTm9kZVNwZWNbXSk6IG51bWJlciB7XHJcbiAgICByZXR1cm4gc3BlY3MucmVkdWNlKCh0b3RhbCwgc3BlYykgPT4gdG90YWwgKyAxICsgY291bnRTcGVjcyhzcGVjLmNoaWxkcmVuKSwgMCk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGNlbnRlckluQ2FudmFzKG5vZGU6IGFueSwgY2FudmFzOiBhbnksIHNwZWM6IFNjZW5lTm9kZVNwZWMsIHNjYWxlOiBudW1iZXIsIGNjOiBhbnkpOiB2b2lkIHtcclxuICAgIGNvbnN0IHsgVUlUcmFuc2Zvcm0sIFZlYzMgfSA9IGNjO1xyXG4gICAgY29uc3Qgbm9kZVRyYW5zZm9ybSA9IG5vZGUuZ2V0Q29tcG9uZW50KFVJVHJhbnNmb3JtKTtcclxuICAgIGNvbnN0IGNhbnZhc1RyYW5zZm9ybSA9IGNhbnZhcz8uZ2V0Q29tcG9uZW50KFVJVHJhbnNmb3JtKTtcclxuICAgIGlmICghbm9kZVRyYW5zZm9ybSB8fCAhY2FudmFzVHJhbnNmb3JtKSB7XHJcbiAgICAgICAgcmV0dXJuO1xyXG4gICAgfVxyXG4gICAgY29uc3QgY2FudmFzU2l6ZSA9IGNhbnZhc1RyYW5zZm9ybS5jb250ZW50U2l6ZSA/PyB7XHJcbiAgICAgICAgd2lkdGg6IGNhbnZhc1RyYW5zZm9ybS53aWR0aCxcclxuICAgICAgICBoZWlnaHQ6IGNhbnZhc1RyYW5zZm9ybS5oZWlnaHQsXHJcbiAgICB9O1xyXG4gICAgY29uc3Qgd2lkdGggPSBOdW1iZXIoY2FudmFzU2l6ZT8ud2lkdGgpID4gMCA/IE51bWJlcihjYW52YXNTaXplLndpZHRoKSA6IDY0MDtcclxuICAgIGNvbnN0IGhlaWdodCA9IE51bWJlcihjYW52YXNTaXplPy5oZWlnaHQpID4gMCA/IE51bWJlcihjYW52YXNTaXplLmhlaWdodCkgOiAxMTM2O1xyXG4gICAgY29uc3QgY2FudmFzQW5jaG9yID0gY2FudmFzVHJhbnNmb3JtLmFuY2hvclBvaW50ID8/IHsgeDogMC41LCB5OiAwLjUgfTtcclxuICAgIGlmICghc3BlYy5wcmVmYWIgJiYgKG5vZGUuZ2V0Q29tcG9uZW50KGNjLkxhYmVsKSB8fCBub2RlLmdldENvbXBvbmVudChjYy5SaWNoVGV4dCkpKSB7XHJcbiAgICAgICAgcG9zaXRpb25Gcm9tQ2VudGVyKG5vZGUsIG5vZGVUcmFuc2Zvcm0sIHtcclxuICAgICAgICAgICAgeDogd2lkdGggKiAoMC41IC0gY2FudmFzQW5jaG9yLngpLFxyXG4gICAgICAgICAgICB5OiBoZWlnaHQgKiAoMC41IC0gY2FudmFzQW5jaG9yLnkpLFxyXG4gICAgICAgIH0sIHNwZWMsIHNjYWxlLCBWZWMzKTtcclxuICAgICAgICByZXR1cm47XHJcbiAgICB9XHJcbiAgICBjb25zdCBub2RlQW5jaG9yID0gbm9kZVRyYW5zZm9ybS5hbmNob3JQb2ludCA/PyB7IHg6IDAuNSwgeTogMC41IH07XHJcbiAgICBjb25zdCB4ID0gd2lkdGggKiAoMC41IC0gY2FudmFzQW5jaG9yLngpXHJcbiAgICAgICAgLSBub2RlVHJhbnNmb3JtLndpZHRoICogKDAuNSAtIG5vZGVBbmNob3IueCk7XHJcbiAgICBjb25zdCB5ID0gaGVpZ2h0ICogKDAuNSAtIGNhbnZhc0FuY2hvci55KVxyXG4gICAgICAgIC0gbm9kZVRyYW5zZm9ybS5oZWlnaHQgKiAoMC41IC0gbm9kZUFuY2hvci55KTtcclxuICAgIG5vZGUuc2V0UG9zaXRpb24obmV3IFZlYzMoeCwgeSwgbm9kZS5wb3NpdGlvbj8ueiA/PyAwKSk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIG5vZGVDb21wb25lbnRzKG5vZGU6IGFueSk6IGFueVtdIHtcclxuICAgIGNvbnN0IHZhbHVlID0gbm9kZT8uY29tcG9uZW50cyA/PyBub2RlPy5fY29tcG9uZW50cztcclxuICAgIHJldHVybiBBcnJheS5pc0FycmF5KHZhbHVlKSA/IHZhbHVlIDogW107XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHJlb3JkZXJGaWdtYUNoaWxkcmVuKHBhcmVudDogYW55LCBvcmRlcmVkTm9kZXM6IGFueVtdKTogdm9pZCB7XHJcbiAgICBjb25zdCBkZXNpcmVkID0gWy4uLm5ldyBTZXQob3JkZXJlZE5vZGVzLmZpbHRlcihCb29sZWFuKSldO1xyXG4gICAgaWYgKCFkZXNpcmVkLmxlbmd0aCB8fCB0eXBlb2YgZGVzaXJlZFswXT8uc2V0U2libGluZ0luZGV4ICE9PSAnZnVuY3Rpb24nKSB7XHJcbiAgICAgICAgcmV0dXJuO1xyXG4gICAgfVxyXG4gICAgLy8gRmlnbWEtb3duZWQgY2hpbGRyZW4gYXJlIGtlcHQgaW4gRmlnbWEgb3JkZXIuIFVzZXItYXV0aG9yZWQgY2hpbGRyZW4gYXJlXHJcbiAgICAvLyBuZXZlciByZW9yZGVyZWQgYWdhaW5zdCBvbmUgYW5vdGhlcjsgdGhleSBmb2xsb3cgdGhlIG1hbmFnZWQgYmxvY2suXHJcbiAgICBkZXNpcmVkLmZvckVhY2goKG5vZGUsIGluZGV4KSA9PiBub2RlLnNldFNpYmxpbmdJbmRleChpbmRleCkpO1xyXG59XHJcblxyXG5mdW5jdGlvbiByZW1vdmVTdGFsZVByZWZhYk5vZGVzKFxyXG4gICAgcHJlZmFiUm9vdDogYW55LFxyXG4gICAgcHJldmlvdXNOb2RlRmlsZUlkczogU2V0PHN0cmluZz4sXHJcbiAgICBwcmV2aW91c0hlbHBlckZpbGVJZHM6IFNldDxzdHJpbmc+LFxyXG4gICAgcHJldmlvdXNDb21wb25lbnRGaWxlSWRzOiBTZXQ8c3RyaW5nPixcclxuICAgIHJldGFpbmVkTm9kZUZpbGVJZHM6IFNldDxzdHJpbmc+LFxyXG4gICAgZGlyZWN0Tm9kZXM6IFJlYWRvbmx5U2V0PGFueT4sXHJcbik6IHZvaWQge1xyXG4gICAgY29uc3QgaW5kZXggPSBwcmVmYWJGaWxlSWRJbmRleChwcmVmYWJSb290LCB1bmRlZmluZWQsIGRpcmVjdE5vZGVzKTtcclxuICAgIGNvbnN0IHN0YWxlID0gbmV3IE1hcDxzdHJpbmcsIGFueT4oKTtcclxuICAgIGZvciAoY29uc3QgZmlsZUlkIG9mIHByZXZpb3VzTm9kZUZpbGVJZHMpIHtcclxuICAgICAgICBpZiAoZmlsZUlkID09PSBub2RlUHJlZmFiRmlsZUlkKHByZWZhYlJvb3QpIHx8IHJldGFpbmVkTm9kZUZpbGVJZHMuaGFzKGZpbGVJZCkpIHtcclxuICAgICAgICAgICAgY29udGludWU7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IG5vZGUgPSBpbmRleC5nZXQoZmlsZUlkKTtcclxuICAgICAgICBpZiAobm9kZSkge1xyXG4gICAgICAgICAgICBzdGFsZS5zZXQoZmlsZUlkLCBub2RlKTtcclxuICAgICAgICB9XHJcbiAgICB9XHJcbiAgICBjb25zdCBzdGFsZUlkcyA9IG5ldyBTZXQoc3RhbGUua2V5cygpKTtcclxuICAgIGNvbnN0IGFzc2VydFJlbW92YWJsZSA9IChub2RlOiBhbnkpID0+IHtcclxuICAgICAgICBmb3IgKGNvbnN0IGNvbXBvbmVudCBvZiBub2RlQ29tcG9uZW50cyhub2RlKSkge1xyXG4gICAgICAgICAgICBjb25zdCBjb21wb25lbnRGaWxlSWQgPSBjb21wb25lbnRQcmVmYWJGaWxlSWQoY29tcG9uZW50KTtcclxuICAgICAgICAgICAgaWYgKCFjb21wb25lbnRGaWxlSWQgfHwgIXByZXZpb3VzQ29tcG9uZW50RmlsZUlkcy5oYXMoY29tcG9uZW50RmlsZUlkKSkge1xyXG4gICAgICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKFxyXG4gICAgICAgICAgICAgICAgICAgIGDlvoXliKDpmaTnmoQgRmlnbWEg6IqC54K54oCcJHtub2RlLm5hbWV94oCd5ZCr5pyJ5omL5bel57uE5Lu277yM5bey5YGc5q2i5ZCM5q2l5Lul6Ziy5q2i5pWw5o2u5Lii5aSx44CCYCxcclxuICAgICAgICAgICAgICAgICk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICB9XHJcbiAgICAgICAgZm9yIChjb25zdCBjaGlsZCBvZiBub2RlLmNoaWxkcmVuKSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGlkID0gbm9kZVByZWZhYkZpbGVJZChjaGlsZCk7XHJcbiAgICAgICAgICAgIGlmIChpZCAmJiBwcmV2aW91c0hlbHBlckZpbGVJZHMuaGFzKGlkKSAmJiAhbmF0aXZlUHJlZmFiSWRlbnRpdHkoY2hpbGQpKSB7XHJcbiAgICAgICAgICAgICAgICBhc3NlcnRSZW1vdmFibGUoY2hpbGQpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgfVxyXG4gICAgfTtcclxuICAgIGZvciAoY29uc3Qgbm9kZSBvZiBzdGFsZS52YWx1ZXMoKSkge1xyXG4gICAgICAgIGlmICghZGlyZWN0Tm9kZXMuaGFzKG5vZGUpKSBhc3NlcnRSZW1vdmFibGUobm9kZSk7XHJcbiAgICB9XHJcbiAgICBjb25zdCBzYWx2YWdlTWFudWFsRGVzY2VuZGFudHMgPSAoY29udGFpbmVyOiBhbnksIHN1cnZpdm9yUGFyZW50OiBhbnkpID0+IHtcclxuICAgICAgICBpZiAoZGlyZWN0Tm9kZXMuaGFzKGNvbnRhaW5lcikpIHJldHVybjtcclxuICAgICAgICByZW1vdmVPd25lZFByZWZhYkF0dGFjaG1lbnQoY29udGFpbmVyKTtcclxuICAgICAgICBmb3IgKGNvbnN0IGNoaWxkIG9mIFsuLi5jb250YWluZXIuY2hpbGRyZW5dKSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGNoaWxkRmlsZUlkID0gZGlyZWN0Tm9kZXMuaGFzKGNoaWxkKSA/IG5hdGl2ZVByZWZhYklkZW50aXR5KGNoaWxkKT8uaW5zdGFuY2VGaWxlSWQgOiBub2RlUHJlZmFiRmlsZUlkKGNoaWxkKTtcclxuICAgICAgICAgICAgaWYgKGNoaWxkRmlsZUlkXHJcbiAgICAgICAgICAgICAgICAmJiAocHJldmlvdXNOb2RlRmlsZUlkcy5oYXMoY2hpbGRGaWxlSWQpIHx8IHByZXZpb3VzSGVscGVyRmlsZUlkcy5oYXMoY2hpbGRGaWxlSWQpKSkge1xyXG4gICAgICAgICAgICAgICAgc2FsdmFnZU1hbnVhbERlc2NlbmRhbnRzKGNoaWxkLCBzdXJ2aXZvclBhcmVudCk7XHJcbiAgICAgICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgICAgICBzZXRQYXJlbnRLZWVwaW5nV29ybGQoY2hpbGQsIHN1cnZpdm9yUGFyZW50KTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgIH1cclxuICAgIH07XHJcbiAgICBmb3IgKGNvbnN0IFtmaWxlSWQsIG5vZGVdIG9mIHN0YWxlKSB7XHJcbiAgICAgICAgbGV0IGFuY2VzdG9yID0gbm9kZS5wYXJlbnQ7XHJcbiAgICAgICAgbGV0IG5lc3RlZFVuZGVyU3RhbGUgPSBmYWxzZTtcclxuICAgICAgICB3aGlsZSAoYW5jZXN0b3IgJiYgYW5jZXN0b3IgIT09IHByZWZhYlJvb3QucGFyZW50KSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGFuY2VzdG9yRmlsZUlkID0gbm9kZVByZWZhYkZpbGVJZChhbmNlc3Rvcik7XHJcbiAgICAgICAgICAgIGlmIChhbmNlc3RvckZpbGVJZCAmJiBzdGFsZUlkcy5oYXMoYW5jZXN0b3JGaWxlSWQpKSB7XHJcbiAgICAgICAgICAgICAgICBuZXN0ZWRVbmRlclN0YWxlID0gdHJ1ZTtcclxuICAgICAgICAgICAgICAgIGJyZWFrO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGFuY2VzdG9yID0gYW5jZXN0b3IucGFyZW50O1xyXG4gICAgICAgIH1cclxuICAgICAgICBpZiAobmVzdGVkVW5kZXJTdGFsZSB8fCAhbm9kZS5wYXJlbnQpIHtcclxuICAgICAgICAgICAgY29udGludWU7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IHN1cnZpdm9yUGFyZW50ID0gbm9kZS5wYXJlbnQ7XHJcbiAgICAgICAgc2FsdmFnZU1hbnVhbERlc2NlbmRhbnRzKG5vZGUsIHN1cnZpdm9yUGFyZW50KTtcclxuICAgICAgICBub2RlLmFjdGl2ZSA9IGZhbHNlO1xyXG4gICAgICAgIG5vZGUucmVtb3ZlRnJvbVBhcmVudCgpO1xyXG4gICAgICAgIG5vZGUuZGVzdHJveSgpO1xyXG4gICAgICAgIHN0YWxlLmRlbGV0ZShmaWxlSWQpO1xyXG4gICAgfVxyXG59XHJcblxyXG5mdW5jdGlvbiBjYXB0dXJlUHJlZmFiU3luYyhcclxuICAgIHByZWZhYlJvb3Q6IGFueSxcclxuICAgIG5vZGVNYXA6IFJlY29yZDxzdHJpbmcsIHN0cmluZz4sXHJcbiAgICBwcmV2aW91czogUHJlZmFiU2NlbmVTeW5jQ29udGV4dCxcclxuICAgIHByZWV4aXN0aW5nTm9kZVV1aWRzOiBTZXQ8c3RyaW5nPixcclxuICAgIHByZWV4aXN0aW5nQ29tcG9uZW50czogU2V0PGFueT4sXHJcbiAgICBnZW5lcmF0ZWRDbGFzc2VzOiBhbnlbXSxcclxuICAgIGNjOiBhbnksXHJcbiAgICBkaXJlY3ROb2RlczogUmVhZG9ubHlTZXQ8YW55PixcclxuKTogUHJlZmFiU2NlbmVTeW5jQ2FwdHVyZSB7XHJcbiAgICBjb25zdCBwcmV2aW91c0NvbXBvbmVudHMgPSBuZXcgU2V0KHByZXZpb3VzLm1hbmFnZWRDb21wb25lbnRGaWxlSWRzKTtcclxuICAgIGNvbnN0IHByZXZpb3VzSGVscGVycyA9IG5ldyBTZXQocHJldmlvdXMubWFuYWdlZEhlbHBlckZpbGVJZHMpO1xyXG4gICAgY29uc3Qgbm9kZUZpbGVJZHM6IFJlY29yZDxzdHJpbmcsIHN0cmluZz4gPSB7fTtcclxuICAgIGNvbnN0IG1hbmFnZWROb2RlcyA9IG5ldyBTZXQ8c3RyaW5nPigpO1xyXG4gICAgY29uc3QgbWFuYWdlZENvbXBvbmVudHMgPSBuZXcgU2V0PHN0cmluZz4oKTtcclxuICAgIGNvbnN0IG1hbmFnZWRIZWxwZXJzID0gbmV3IFNldDxzdHJpbmc+KCk7XHJcbiAgICBjb25zdCBtYW5hZ2VkSGVscGVyUnVudGltZVV1aWRzID0gbmV3IFNldDxzdHJpbmc+KCk7XHJcbiAgICBjb25zdCBtYXBwZWRVdWlkcyA9IG5ldyBTZXQoT2JqZWN0LnZhbHVlcyhub2RlTWFwKSk7XHJcbiAgICBjb25zdCBtYW5hZ2VkUnVudGltZU5vZGVzID0gbmV3IE1hcDxzdHJpbmcsIGFueT4oKTtcclxuICAgIGNvbnN0IHByZWZhYkluc3RhbmNlczogTm9uTnVsbGFibGU8UHJlZmFiU2NlbmVTeW5jQ2FwdHVyZVsncHJlZmFiSW5zdGFuY2VzJ10+ID0ge307XHJcblxyXG4gICAgZm9yIChjb25zdCBbZmlnbWFJZCwgdXVpZF0gb2YgT2JqZWN0LmVudHJpZXMobm9kZU1hcCkpIHtcclxuICAgICAgICBpZiAoZmlnbWFJZCA9PT0gJ19fcm9vdF9fJykge1xyXG4gICAgICAgICAgICBjb250aW51ZTtcclxuICAgICAgICB9XHJcbiAgICAgICAgY29uc3Qgbm9kZSA9IGZpbmRCeVV1aWQocHJlZmFiUm9vdCwgdXVpZCk7XHJcbiAgICAgICAgaWYgKCFub2RlKSB7XHJcbiAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcihgUHJlZmFiIOWQjOatpee7k+aenOe8uuWwkSBGaWdtYSDoioLngrnvvJoke2ZpZ21hSWR9YCk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGlmIChkaXJlY3ROb2Rlcy5oYXMobm9kZSkpIHtcclxuICAgICAgICAgICAgY29uc3QgZGlyZWN0ID0gbmF0aXZlUHJlZmFiSWRlbnRpdHkobm9kZSk7XHJcbiAgICAgICAgICAgIGlmICghZGlyZWN0KSB0aHJvdyBuZXcgRXJyb3IoJ+WFrOWFsSBMaXN0IOmihOWItuS9k+eahOWOn+eUn+mTvuaOpeW3suS4ouWkse+8jOW3suWBnOatouWQjOatpeOAgicpO1xyXG4gICAgICAgICAgICBub2RlRmlsZUlkc1tmaWdtYUlkXSA9IGRpcmVjdC5pbnN0YW5jZUZpbGVJZDtcclxuICAgICAgICAgICAgbWFuYWdlZE5vZGVzLmFkZChkaXJlY3QuaW5zdGFuY2VGaWxlSWQpO1xyXG4gICAgICAgICAgICBwcmVmYWJJbnN0YW5jZXNbZGlyZWN0Lmluc3RhbmNlRmlsZUlkXSA9IHsgLi4uZGlyZWN0LCBkaXJlY3Q6IHRydWUgfTtcclxuICAgICAgICAgICAgY29udGludWU7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IGZpbGVJZCA9IGVuc3VyZU5vZGVQcmVmYWJJbmZvKG5vZGUsIHByZWZhYlJvb3QsIGNjKTtcclxuICAgICAgICBub2RlRmlsZUlkc1tmaWdtYUlkXSA9IGZpbGVJZDtcclxuICAgICAgICBtYW5hZ2VkTm9kZXMuYWRkKGZpbGVJZCk7XHJcbiAgICAgICAgbWFuYWdlZFJ1bnRpbWVOb2Rlcy5zZXQobm9kZS51dWlkLCBub2RlKTtcclxuICAgICAgICBjb25zdCBhdHRhY2htZW50ID0gb3duZWRQcmVmYWJBdHRhY2htZW50KG5vZGUpO1xyXG4gICAgICAgIGlmIChhdHRhY2htZW50KSB7XHJcbiAgICAgICAgICAgIHJlbWVtYmVyUHJlZmFiQXR0YWNobWVudChub2RlLCBhdHRhY2htZW50KTtcclxuICAgICAgICAgICAgcHJlZmFiSW5zdGFuY2VzW2ZpbGVJZF0gPSB7IC4uLmF0dGFjaG1lbnQgfTtcclxuICAgICAgICB9XHJcbiAgICB9XHJcblxyXG4gICAgY29uc3QgbWFuYWdlZENvbXBvbmVudFR5cGVzID0gbmV3IFNldChbY2MuVUlUcmFuc2Zvcm0sIC4uLmdlbmVyYXRlZENsYXNzZXNdKTtcclxuICAgIGZvciAoY29uc3Qgbm9kZSBvZiBtYW5hZ2VkUnVudGltZU5vZGVzLnZhbHVlcygpKSB7XHJcbiAgICAgICAgZm9yIChjb25zdCBjb21wb25lbnQgb2Ygbm9kZUNvbXBvbmVudHMobm9kZSkpIHtcclxuICAgICAgICAgICAgaWYgKCFtYW5hZ2VkQ29tcG9uZW50VHlwZXMuaGFzKGNvbXBvbmVudC5jb25zdHJ1Y3RvcikpIHtcclxuICAgICAgICAgICAgICAgIGNvbnRpbnVlO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGNvbnN0IGV4aXN0aW5nRmlsZUlkID0gY29tcG9uZW50UHJlZmFiRmlsZUlkKGNvbXBvbmVudCk7XHJcbiAgICAgICAgICAgIGlmIChwcmVleGlzdGluZ0NvbXBvbmVudHMuaGFzKGNvbXBvbmVudClcclxuICAgICAgICAgICAgICAgICYmICghZXhpc3RpbmdGaWxlSWQgfHwgIXByZXZpb3VzQ29tcG9uZW50cy5oYXMoZXhpc3RpbmdGaWxlSWQpKSkge1xyXG4gICAgICAgICAgICAgICAgY29udGludWU7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgbWFuYWdlZENvbXBvbmVudHMuYWRkKGVuc3VyZUNvbXBvbmVudFByZWZhYkluZm8oY29tcG9uZW50LCBjYykpO1xyXG4gICAgICAgIH1cclxuICAgIH1cclxuXHJcbiAgICB3YWxrTm9kZXMocHJlZmFiUm9vdCwgKG5vZGUpID0+IHtcclxuICAgICAgICBpZiAoaXNJbnNpZGVOZXN0ZWRQcmVmYWIobm9kZSwgcHJlZmFiUm9vdCkpIHJldHVybjtcclxuICAgICAgICBpZiAobWFwcGVkVXVpZHMuaGFzKG5vZGUudXVpZCkgfHwgbm9kZSA9PT0gcHJlZmFiUm9vdCkge1xyXG4gICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IHBhcmVudCA9IG5vZGUucGFyZW50O1xyXG4gICAgICAgIGNvbnN0IGV4aXN0aW5nRmlsZUlkID0gbm9kZVByZWZhYkZpbGVJZChub2RlKTtcclxuICAgICAgICAvLyBBIHRyYW5zZm9ybS1vbmx5IHVwZGF0ZSBtdXN0IHJldGFpbiBvd25lcnNoaXAgZXZlbiBhZnRlciBhIGhlbHBlciByZW5hbWUuXHJcbiAgICAgICAgY29uc3Qga25vd25IZWxwZXIgPSBCb29sZWFuKGV4aXN0aW5nRmlsZUlkICYmIHByZXZpb3VzSGVscGVycy5oYXMoZXhpc3RpbmdGaWxlSWQpKTtcclxuICAgICAgICBpZiAoIXBhcmVudFxyXG4gICAgICAgICAgICB8fCAoIW1hcHBlZFV1aWRzLmhhcyhwYXJlbnQudXVpZCkgJiYgIW1hbmFnZWRIZWxwZXJSdW50aW1lVXVpZHMuaGFzKHBhcmVudC51dWlkKSlcclxuICAgICAgICAgICAgfHwgKCFrbm93bkhlbHBlciAmJiAhaXNHZW5lcmF0ZWRIZWxwZXJOb2RlKG5vZGUsIHBhcmVudCwgY2MpKSkge1xyXG4gICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGlmIChwcmVleGlzdGluZ05vZGVVdWlkcy5oYXMobm9kZS51dWlkKSAmJiAha25vd25IZWxwZXIpIHtcclxuICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKFxyXG4gICAgICAgICAgICAgICAgYOiKgueCueKAnCR7cGFyZW50Lm5hbWV94oCd5LiL5a2Y5Zyo5LiO5a+85YWl6L6F5Yqp6IqC54K55ZCM5ZCN55qE5omL5bel6IqC54K54oCcJHtub2RlLm5hbWV94oCd77yM5bey5YGc5q2i5ZCM5q2l44CCYCxcclxuICAgICAgICAgICAgKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgY29uc3QgZmlsZUlkID0gZW5zdXJlTm9kZVByZWZhYkluZm8obm9kZSwgcHJlZmFiUm9vdCwgY2MpO1xyXG4gICAgICAgIG1hbmFnZWRIZWxwZXJzLmFkZChmaWxlSWQpO1xyXG4gICAgICAgIG1hbmFnZWRIZWxwZXJSdW50aW1lVXVpZHMuYWRkKG5vZGUudXVpZCk7XHJcbiAgICAgICAgZm9yIChjb25zdCBjb21wb25lbnQgb2Ygbm9kZUNvbXBvbmVudHMobm9kZSkpIHtcclxuICAgICAgICAgICAgY29uc3QgY29tcG9uZW50RmlsZUlkID0gY29tcG9uZW50UHJlZmFiRmlsZUlkKGNvbXBvbmVudCk7XHJcbiAgICAgICAgICAgIGlmIChwcmVleGlzdGluZ0NvbXBvbmVudHMuaGFzKGNvbXBvbmVudClcclxuICAgICAgICAgICAgICAgICYmICghY29tcG9uZW50RmlsZUlkIHx8ICFwcmV2aW91c0NvbXBvbmVudHMuaGFzKGNvbXBvbmVudEZpbGVJZCkpKSB7XHJcbiAgICAgICAgICAgICAgICBjb250aW51ZTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBtYW5hZ2VkQ29tcG9uZW50cy5hZGQoZW5zdXJlQ29tcG9uZW50UHJlZmFiSW5mbyhjb21wb25lbnQsIGNjKSk7XHJcbiAgICAgICAgfVxyXG4gICAgfSk7XHJcblxyXG4gICAgcmV0dXJuIHtcclxuICAgICAgICBub2RlRmlsZUlkcyxcclxuICAgICAgICBtYW5hZ2VkTm9kZUZpbGVJZHM6IFsuLi5tYW5hZ2VkTm9kZXNdLFxyXG4gICAgICAgIG1hbmFnZWRDb21wb25lbnRGaWxlSWRzOiBbLi4ubWFuYWdlZENvbXBvbmVudHNdLFxyXG4gICAgICAgIG1hbmFnZWRIZWxwZXJGaWxlSWRzOiBbLi4ubWFuYWdlZEhlbHBlcnNdLFxyXG4gICAgICAgIC4uLihPYmplY3Qua2V5cyhwcmVmYWJJbnN0YW5jZXMpLmxlbmd0aCA/IHsgcHJlZmFiSW5zdGFuY2VzIH0gOiB7fSksXHJcbiAgICB9O1xyXG59XHJcblxyXG5mdW5jdGlvbiByZWZyZXNoUHJlZmFiTGF5b3V0cyhcclxuICAgIHNwZWNzOiBTY2VuZU5vZGVTcGVjW10sXHJcbiAgICBwcmVmYWJSb290OiBhbnksXHJcbiAgICBub2RlTWFwOiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmc+LFxyXG4gICAgc2NhbGU6IG51bWJlcixcclxuICAgIGNjOiBhbnksXHJcbik6IHZvaWQge1xyXG4gICAgY29uc3QgdmlzaXQgPSAoc3BlYzogU2NlbmVOb2RlU3BlYykgPT4ge1xyXG4gICAgICAgIGlmIChzcGVjLnByZWZhYikgcmV0dXJuO1xyXG4gICAgICAgIGNvbnN0IHV1aWQgPSBub2RlTWFwW3NwZWMuZmlnbWFJZF07XHJcbiAgICAgICAgY29uc3Qgbm9kZSA9IHV1aWQgPyBmaW5kQnlVdWlkKHByZWZhYlJvb3QsIHV1aWQpIDogbnVsbDtcclxuICAgICAgICBpZiAoIW5vZGUpIHtcclxuICAgICAgICAgICAgcmV0dXJuO1xyXG4gICAgICAgIH1cclxuICAgICAgICBjb25zdCBsYXlvdXRNb2RlID0gc3BlYy5sYXlvdXQ/Lm1vZGU7XHJcbiAgICAgICAgY29uc3QgbGF5b3V0ID0gc3BlYy5hY3Rpb24gPT09ICdnZW5lcmF0ZScgJiYgbGF5b3V0TW9kZSAmJiBsYXlvdXRNb2RlICE9PSAnTk9ORSdcclxuICAgICAgICAgICAgPyBub2RlLmdldENvbXBvbmVudChjYy5MYXlvdXQpXHJcbiAgICAgICAgICAgIDogbnVsbDtcclxuICAgICAgICBsYXlvdXQ/LnVwZGF0ZUxheW91dCgpO1xyXG4gICAgICAgIGlmIChsYXlvdXQpIHtcclxuICAgICAgICAgICAgYXBwbHlDb3VudGVyQWxpZ25tZW50KG5vZGUsIHNwZWMsIG5vZGVNYXAsIHNjYWxlLCBjYyk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHNwZWMuY2hpbGRyZW4uZm9yRWFjaCh2aXNpdCk7XHJcbiAgICB9O1xyXG4gICAgc3BlY3MuZm9yRWFjaCh2aXNpdCk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGVtaXRTY2VuZVByb2dyZXNzKFxyXG4gICAgcGF5bG9hZDogU2NlbmVJbXBvcnRQYXlsb2FkLFxyXG4gICAgdmFsdWU6IG51bWJlcixcclxuICAgIG1lc3NhZ2U6IHN0cmluZyxcclxuKTogdm9pZCB7XHJcbiAgICB0cnkge1xyXG4gICAgICAgIEVkaXRvci5NZXNzYWdlLnNlbmQocGF5bG9hZC5wYWNrYWdlTmFtZSwgJ3Byb2dyZXNzJywge1xyXG4gICAgICAgICAgICBwaGFzZTogJ3NjZW5lJyxcclxuICAgICAgICAgICAgdmFsdWUsXHJcbiAgICAgICAgICAgIG1lc3NhZ2UsXHJcbiAgICAgICAgfSk7XHJcbiAgICB9IGNhdGNoIHtcclxuICAgICAgICAvLyDov5vluqblj43ppojkuI3lj6/nlKjml7bkuI3lupTkuK3mlq3lnLrmma/lr7zlhaXjgIJcclxuICAgIH1cclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIGxvYWQoKTogdm9pZCB7fVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIHVubG9hZCgpOiB2b2lkIHt9XHJcblxyXG5sZXQgb3B0aW1pemF0aW9uRnJhbWVzID0gbmV3IE1hcDxzdHJpbmcsIGFueT4oKTtcclxuXHJcbmV4cG9ydCBjb25zdCBtZXRob2RzID0ge1xyXG4gICAgcmVmcmVzaFJldmlld0FmdGVyLFxyXG4gICAgcHJlcGFyZVJldmlld1JlbW92YWwsXHJcbiAgICBmaW5pc2hSZXZpZXdSZW1vdmFsLFxyXG4gICAgYXN5bmMgb3B0aW1pemVQcmVmYWIocGF5bG9hZDogTGl2ZUVkaXQpOiBQcm9taXNlPGJvb2xlYW4+IHtcclxuICAgICAgICBjb25zdCBjYyA9IHJlcXVpcmUoJ2NjJyk7XHJcbiAgICAgICAgaWYgKHBheWxvYWQucHJlbG9hZCkge1xyXG4gICAgICAgICAgICBjb25zdCBmcmFtZXMgPSBuZXcgTWFwPHN0cmluZywgYW55PigpO1xyXG4gICAgICAgICAgICBmb3IgKGNvbnN0IHBhdGNoIG9mIHBheWxvYWQucGF0Y2hlcykge1xyXG4gICAgICAgICAgICAgICAgaWYgKHBhdGNoLmNvbXBvbmVudCAhPT0gJ2NjLlNwcml0ZScgfHwgZnJhbWVzLmhhcyhTdHJpbmcocGF0Y2guYWZ0ZXIpKSkgY29udGludWU7XHJcbiAgICAgICAgICAgICAgICBjb25zdCB1dWlkID0gbm9ybWFsaXplQ29jb3NVdWlkKFN0cmluZyhwYXRjaC5hZnRlcikpO1xyXG4gICAgICAgICAgICAgICAgZnJhbWVzLnNldChTdHJpbmcocGF0Y2guYWZ0ZXIpLCBhd2FpdCBsb2FkQXNzZXQoY2MuYXNzZXRNYW5hZ2VyLCB1dWlkKSk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgb3B0aW1pemF0aW9uRnJhbWVzID0gZnJhbWVzO1xyXG4gICAgICAgICAgICByZXR1cm4gdHJ1ZTtcclxuICAgICAgICB9XHJcbiAgICAgICAgY29uc3QgZnJhbWVzID0gb3B0aW1pemF0aW9uRnJhbWVzO1xyXG4gICAgICAgIG9wdGltaXphdGlvbkZyYW1lcyA9IG5ldyBNYXAoKTtcclxuICAgICAgICBjb25zdCBzdGF0ZSA9IHByZWZhYkVkaXRpbmdTdGF0ZShwYXlsb2FkLnByZWZhYlV1aWQsIHBheWxvYWQucm9vdEZpbGVJZCk7XHJcbiAgICAgICAgaWYgKCFzdGF0ZS5yZWFkeSB8fCAhc3RhdGUucm9vdFV1aWQgfHwgc3RhdGUucm9vdFV1aWQgIT09IHBheWxvYWQucm9vdFV1aWQpIHRocm93IG5ldyBFcnJvcign57yW6L6R5Lya6K+d5bey5pS55Y+Y44CCJyk7XHJcbiAgICAgICAgY29uc3Qgcm9vdCA9IChnbG9iYWxUaGlzIGFzIGFueSkuY2NlLlNjZW5lLnJvb3ROb2RlO1xyXG4gICAgICAgIGNvbnN0IG5vZGVzID0gcHJlZmFiRmlsZUlkSW5kZXgocm9vdCwgcGF5bG9hZC5wcmVmYWJVdWlkKTtcclxuICAgICAgICBmb3IgKGNvbnN0IHBhdGNoIG9mIHBheWxvYWQucGF0Y2hlcykge1xyXG4gICAgICAgICAgICBjb25zdCBub2RlID0gbm9kZXMuZ2V0KHBhdGNoLm5vZGVGaWxlSWQpO1xyXG4gICAgICAgICAgICBpZiAoIW5vZGUgfHwgbm9kZSA9PT0gcm9vdCB8fCBpc0luc2lkZU5lc3RlZFByZWZhYihub2RlLHJvb3QpIHx8IG5hdGl2ZVByZWZhYklkZW50aXR5KG5vZGUpKSB7XHJcbiAgICAgICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ+emgeatouS/ruaUuemihOWItuS9k+agueOAgeW1jOWll+WunuS+i+aIluaXoOazleaguOWunuW9kuWxnueahOiKgueCueOAgicpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGVkaXRMaXZlUHJlZmFiKHBheWxvYWQsIG5vZGVzLCBjYywgZnJhbWVzKTtcclxuICAgICAgICByZXR1cm4gdHJ1ZTtcclxuICAgIH0sXHJcbiAgICBpbnNwZWN0UHJlZmFiQ29udGV4dChwYXlsb2FkOiB7XHJcbiAgICAgICAgcHJlZmFiVXVpZDogc3RyaW5nO1xyXG4gICAgICAgIHJvb3RGaWxlSWQ/OiBzdHJpbmc7XHJcbiAgICB9KTogUHJlZmFiRWRpdGluZ1N0YXRlIHtcclxuICAgICAgICByZXR1cm4gcHJlZmFiRWRpdGluZ1N0YXRlKHBheWxvYWQucHJlZmFiVXVpZCwgcGF5bG9hZC5yb290RmlsZUlkKTtcclxuICAgIH0sXHJcblxyXG4gICAgYXN5bmMgaW1wb3J0RG9jdW1lbnQocGF5bG9hZDogU2NlbmVJbXBvcnRQYXlsb2FkKTogUHJvbWlzZTxTY2VuZUltcG9ydFJlc3VsdD4ge1xyXG4gICAgICAgIGNvbnN0IGNjID0gcmVxdWlyZSgnY2MnKSBhcyBhbnk7XHJcbiAgICAgICAgY29uc3Qge1xyXG4gICAgICAgICAgICBkaXJlY3RvcixcclxuICAgICAgICAgICAgTm9kZSxcclxuICAgICAgICAgICAgVUlUcmFuc2Zvcm0sXHJcbiAgICAgICAgICAgIENhbnZhcyxcclxuICAgICAgICAgICAgR3JhcGhpY3MsXHJcbiAgICAgICAgICAgIFNwcml0ZSxcclxuICAgICAgICAgICAgTGFiZWwsXHJcbiAgICAgICAgICAgIFJpY2hUZXh0LFxyXG4gICAgICAgICAgICBMYWJlbE91dGxpbmUsXHJcbiAgICAgICAgICAgIExheW91dCxcclxuICAgICAgICAgICAgU2Nyb2xsVmlldyxcclxuICAgICAgICAgICAgTWFzayxcclxuICAgICAgICAgICAgQnV0dG9uLFxyXG4gICAgICAgICAgICBVSU9wYWNpdHksXHJcbiAgICAgICAgICAgIENhbWVyYSxcclxuICAgICAgICB9ID0gY2M7XHJcbiAgICAgICAgY29uc3Qgc2NlbmUgPSBkaXJlY3Rvci5nZXRTY2VuZSgpO1xyXG4gICAgICAgIGlmICghc2NlbmUpIHtcclxuICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKCflvZPliY3msqHmnInmiZPlvIDnmoTlnLrmma/jgIInKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgY29uc3Qgcm9vdHMgPSBwYXlsb2FkLnJvb3RzLm1hcCgocm9vdCkgPT4gbm9ybWFsaXplU2NlbmVTcGVjKHJvb3QpKTtcclxuICAgICAgICBjb25zdCBwcmVmYWJDb250ZXh0ID0gcGF5bG9hZC5wcmVmYWJDb250ZXh0O1xyXG4gICAgICAgIGNvbnN0IGRpcmVjdFByZWZhYk5vZGVzID0gbmV3IFNldDxhbnk+KCk7XHJcbiAgICAgICAgbGV0IHByZWZhYlJvb3Q6IGFueSB8IG51bGwgPSBudWxsO1xyXG4gICAgICAgIGlmIChwcmVmYWJDb250ZXh0KSB7XHJcbiAgICAgICAgICAgIGlmIChyb290cy5zb21lKChyb290KSA9PiByb290LnByZWZhYkZpdFRvRnJhbWUgJiYgcm9vdC5wcmVmYWIpKSB7XHJcbiAgICAgICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoJ+WFrOWFsSBMaXN0IOmihOWItuS9k+WPr+abv+aNoueVjOmdouWGheeahOiKgueCueOAguivt+S/neeVmeS9nOS4uui+k+WHuiBQcmVmYWIg55qEIEZyYW1lIOagueiKgueCueOAgicpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGNvbnN0IHN0YXRlID0gcHJlZmFiRWRpdGluZ1N0YXRlKHByZWZhYkNvbnRleHQucHJlZmFiVXVpZCwgcHJlZmFiQ29udGV4dC5yb290RmlsZUlkKTtcclxuICAgICAgICAgICAgaWYgKCFzdGF0ZS5yZWFkeSkge1xyXG4gICAgICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKGDnm67moIcgUHJlZmFiIOWwmuacquWuieWFqOaJk+W8gO+8miR7c3RhdGUucmVhc29uID8/ICfmnKrnn6Xljp/lm6AnfWApO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIHByZWZhYlJvb3QgPSAoZ2xvYmFsVGhpcyBhcyBhbnkpLmNjZS5TY2VuZS5yb290Tm9kZTtcclxuICAgICAgICAgICAgY29uc3QgZGlyZWN0UmVjb3JkcyA9IG5ldyBNYXAoT2JqZWN0LmVudHJpZXMocHJlZmFiQ29udGV4dC5wcmVmYWJJbnN0YW5jZXMgPz8ge30pXHJcbiAgICAgICAgICAgICAgICAuZmlsdGVyKChbLCBhdHRhY2htZW50XSkgPT4gYXR0YWNobWVudC5kaXJlY3QgPT09IHRydWUpKTtcclxuICAgICAgICAgICAgaWYgKGRpcmVjdFJlY29yZHMuc2l6ZSkge1xyXG4gICAgICAgICAgICAgICAgd2Fsa05vZGVzKHByZWZhYlJvb3QsIChub2RlKSA9PiB7XHJcbiAgICAgICAgICAgICAgICAgICAgaWYgKG5vZGUgPT09IHByZWZhYlJvb3QgfHwgaXNJbnNpZGVOZXN0ZWRQcmVmYWIobm9kZS5wYXJlbnQsIHByZWZhYlJvb3QpKSByZXR1cm47XHJcbiAgICAgICAgICAgICAgICAgICAgY29uc3QgaWRlbnRpdHkgPSBuYXRpdmVQcmVmYWJJZGVudGl0eShub2RlKTtcclxuICAgICAgICAgICAgICAgICAgICBjb25zdCBleHBlY3RlZCA9IGlkZW50aXR5ICYmIGRpcmVjdFJlY29yZHMuZ2V0KGlkZW50aXR5Lmluc3RhbmNlRmlsZUlkKTtcclxuICAgICAgICAgICAgICAgICAgICBpZiAoZXhwZWN0ZWQgJiYgaWRlbnRpdHkgJiYgbm9ybWFsaXplQ29jb3NVdWlkKGV4cGVjdGVkLmFzc2V0VXVpZCkgPT09IGlkZW50aXR5LmFzc2V0VXVpZCkge1xyXG4gICAgICAgICAgICAgICAgICAgICAgICBkaXJlY3RQcmVmYWJOb2Rlcy5hZGQobm9kZSk7XHJcbiAgICAgICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAgICAgfSk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgY29uc3QgZmlsZUlkSW5kZXggPSBwcmVmYWJGaWxlSWRJbmRleChwcmVmYWJSb290LCBwcmVmYWJDb250ZXh0LnByZWZhYlV1aWQsIGRpcmVjdFByZWZhYk5vZGVzKTtcclxuICAgICAgICAgICAgZm9yIChjb25zdCBbY2FycmllcklkLCBhdHRhY2htZW50XSBvZiBPYmplY3QuZW50cmllcyhwcmVmYWJDb250ZXh0LnByZWZhYkluc3RhbmNlcyA/PyB7fSkpIHtcclxuICAgICAgICAgICAgICAgIGNvbnN0IGNhcnJpZXIgPSBmaWxlSWRJbmRleC5nZXQoY2FycmllcklkKTtcclxuICAgICAgICAgICAgICAgIGlmICghY2FycmllcikgdGhyb3cgbmV3IEVycm9yKCdQcmVmYWIg5a6e5L6L5omA5bGe55qEIEZpZ21hIOiKgueCueW3suS4ouWkse+8jOW3suWBnOatouWQjOatpeOAgicpO1xyXG4gICAgICAgICAgICAgICAgaWYgKGF0dGFjaG1lbnQuZGlyZWN0KSB7XHJcbiAgICAgICAgICAgICAgICAgICAgaWYgKCFkaXJlY3RQcmVmYWJOb2Rlcy5oYXMoY2FycmllcikpIHRocm93IG5ldyBFcnJvcign5YWs5YWxIExpc3Qg6aKE5Yi25L2T55qE5Y6f55Sf6ZO+5o6l5bey5Lii5aSx77yM5bey5YGc5q2i5ZCM5q2l44CCJyk7XHJcbiAgICAgICAgICAgICAgICB9IGVsc2Uge1xyXG4gICAgICAgICAgICAgICAgICAgIHJlbWVtYmVyUHJlZmFiQXR0YWNobWVudChjYXJyaWVyLCBhdHRhY2htZW50KTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBjb25zdCBleGlzdGluZ01hcDogUmVjb3JkPHN0cmluZywgc3RyaW5nPiA9IHtcclxuICAgICAgICAgICAgICAgIF9fcm9vdF9fOiBwcmVmYWJSb290LnV1aWQsXHJcbiAgICAgICAgICAgIH07XHJcbiAgICAgICAgICAgIGZvciAoY29uc3QgW2ZpZ21hSWQsIGZpbGVJZF0gb2YgT2JqZWN0LmVudHJpZXMocHJlZmFiQ29udGV4dC5leGlzdGluZ05vZGVGaWxlSWRzKSkge1xyXG4gICAgICAgICAgICAgICAgY29uc3Qgbm9kZSA9IGZpbGVJZEluZGV4LmdldChmaWxlSWQpO1xyXG4gICAgICAgICAgICAgICAgaWYgKG5vZGUpIHtcclxuICAgICAgICAgICAgICAgICAgICBleGlzdGluZ01hcFtmaWdtYUlkXSA9IG5vZGUudXVpZDtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBwYXlsb2FkLnVwZGF0ZUV4aXN0aW5nID0gdHJ1ZTtcclxuICAgICAgICAgICAgcGF5bG9hZC5leGlzdGluZ01hcCA9IGV4aXN0aW5nTWFwO1xyXG4gICAgICAgICAgICBwYXlsb2FkLmNlbnRlckluQ2FudmFzID0gZmFsc2U7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IHByZWV4aXN0aW5nUHJlZmFiTm9kZVV1aWRzID0gbmV3IFNldDxzdHJpbmc+KCk7XHJcbiAgICAgICAgY29uc3QgcHJlZXhpc3RpbmdQcmVmYWJDb21wb25lbnRzID0gbmV3IFNldDxhbnk+KCk7XHJcbiAgICAgICAgaWYgKHByZWZhYlJvb3QpIHtcclxuICAgICAgICAgICAgd2Fsa05vZGVzKHByZWZhYlJvb3QsIChub2RlKSA9PiB7XHJcbiAgICAgICAgICAgICAgICBwcmVleGlzdGluZ1ByZWZhYk5vZGVVdWlkcy5hZGQobm9kZS51dWlkKTtcclxuICAgICAgICAgICAgICAgIG5vZGVDb21wb25lbnRzKG5vZGUpLmZvckVhY2goKGNvbXBvbmVudCkgPT4ge1xyXG4gICAgICAgICAgICAgICAgICAgIHByZWV4aXN0aW5nUHJlZmFiQ29tcG9uZW50cy5hZGQoY29tcG9uZW50KTtcclxuICAgICAgICAgICAgICAgIH0pO1xyXG4gICAgICAgICAgICB9KTtcclxuICAgICAgICB9XHJcbiAgICAgICAgaWYgKHByZWZhYkNvbnRleHQgJiYgcm9vdHMubGVuZ3RoICE9PSAxKSB7XHJcbiAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcignUHJlZmFiIOWinumHj+WQjOatpeWPquWFgeiuuOS4gOS4qiBGaWdtYSBGcmFtZSDmoLnoioLngrnjgIInKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgY29uc3QgZmFsbGJhY2tQYXJlbnQgPSBwcmVmYWJSb290Py5wYXJlbnQgPz8gZmluZENhbnZhcyhzY2VuZSwgQ2FudmFzKSA/PyBzY2VuZTtcclxuICAgICAgICBjb25zdCBkaXJlY3RSb290ID0gcm9vdHMubGVuZ3RoID09PSAxO1xyXG4gICAgICAgIGNvbnN0IGNhbnZhcyA9IHByZWZhYlJvb3QgPyBudWxsIDogZmluZENhbnZhcyhzY2VuZSwgQ2FudmFzKTtcclxuICAgICAgICBjb25zdCBnZW5lcmF0ZWRDbGFzc2VzID0gW1xyXG4gICAgICAgICAgICBMYWJlbE91dGxpbmUsXHJcbiAgICAgICAgICAgIE1hc2ssXHJcbiAgICAgICAgICAgIEdyYXBoaWNzLFxyXG4gICAgICAgICAgICBTcHJpdGUsXHJcbiAgICAgICAgICAgIExhYmVsLFxyXG4gICAgICAgICAgICBSaWNoVGV4dCxcclxuICAgICAgICAgICAgTGF5b3V0LFxyXG4gICAgICAgICAgICBTY3JvbGxWaWV3LFxyXG4gICAgICAgICAgICBCdXR0b24sXHJcbiAgICAgICAgICAgIFVJT3BhY2l0eSxcclxuICAgICAgICBdO1xyXG4gICAgICAgIC8vIFdhaXQgZm9yIGxlZ2FjeSBjb21wb25lbnRzIHRvIGRpc2FwcGVhciBiZWZvcmUgY2FwdHVyaW5nIG1hbmFnZWQgZmlsZUlkcy5cclxuICAgICAgICBjb25zdCBkZWZlcnJlZENsYXNzZXMgPSBbTWFzaywgR3JhcGhpY3MsIFNwcml0ZSwgTGFiZWwsIFJpY2hUZXh0LCBTY3JvbGxWaWV3XTtcclxuICAgICAgICBjb25zdCBub2RlTWFwOiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmc+ID0ge307XHJcbiAgICAgICAgbGV0IGNyZWF0ZWQgPSAwO1xyXG4gICAgICAgIGxldCB1cGRhdGVkID0gMDtcclxuICAgICAgICBjb25zdCB0b3RhbE5vZGVzID0gTWF0aC5tYXgoMSwgY291bnRTcGVjcyhyb290cykpO1xyXG4gICAgICAgIGxldCBjb21wbGV0ZWROb2RlcyA9IDA7XHJcbiAgICAgICAgY29uc3QgcHJlZmFiR2VvbWV0cnkgPSBuZXcgTWFwPHN0cmluZywgUHJvbWlzZTxQcmVmYWJTb3VyY2VHZW9tZXRyeT4+KCk7XHJcbiAgICAgICAgY29uc3QgY29tbW9uTGlzdFNvdXJjZXMgPSBuZXcgTWFwPHN0cmluZywgUHJvbWlzZTxhbnk+PigpO1xyXG4gICAgICAgIGNvbnN0IHByZWZhYldhcm5pbmdzID0gbmV3IFNldDxzdHJpbmc+KCk7XHJcbiAgICAgICAgY29uc3QgcHJldmlvdXNNYW5hZ2VkQ29tcG9uZW50cyA9IG5ldyBTZXQocHJlZmFiQ29udGV4dD8ubWFuYWdlZENvbXBvbmVudEZpbGVJZHMgPz8gW10pO1xyXG4gICAgICAgIGNvbnN0IHByZXZpb3VzTWFuYWdlZEhlbHBlcnMgPSBuZXcgU2V0KHByZWZhYkNvbnRleHQ/Lm1hbmFnZWRIZWxwZXJGaWxlSWRzID8/IFtdKTtcclxuICAgICAgICBjb25zdCBwcmVmYWJPd25lcnNoaXBHdWFyZDogUHJlZmFiT3duZXJzaGlwR3VhcmQgfCB1bmRlZmluZWQgPSBwcmVmYWJDb250ZXh0XHJcbiAgICAgICAgICAgID8ge1xyXG4gICAgICAgICAgICAgICAgcHJldmlvdXNIZWxwZXJGaWxlSWRzOiBwcmV2aW91c01hbmFnZWRIZWxwZXJzLFxyXG4gICAgICAgICAgICAgICAgcHJldmlvdXNDb21wb25lbnRGaWxlSWRzOiBwcmV2aW91c01hbmFnZWRDb21wb25lbnRzLFxyXG4gICAgICAgICAgICAgICAgcHJlZXhpc3RpbmdOb2RlVXVpZHM6IHByZWV4aXN0aW5nUHJlZmFiTm9kZVV1aWRzLFxyXG4gICAgICAgICAgICAgICAgcHJlZXhpc3RpbmdDb21wb25lbnRzOiBwcmVleGlzdGluZ1ByZWZhYkNvbXBvbmVudHMsXHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgOiB1bmRlZmluZWQ7XHJcblxyXG4gICAgICAgIGNvbnN0IGV4aXN0aW5nUm9vdFV1aWQgPSBwYXlsb2FkLnVwZGF0ZUV4aXN0aW5nXHJcbiAgICAgICAgICAgID8gcGF5bG9hZC5leGlzdGluZ01hcC5fX3Jvb3RfX1xyXG4gICAgICAgICAgICA6IHVuZGVmaW5lZDtcclxuICAgICAgICBsZXQgZXhpc3RpbmdSb290Tm9kZSA9IGV4aXN0aW5nUm9vdFV1aWRcclxuICAgICAgICAgICAgPyBmaW5kQnlVdWlkKHNjZW5lLCBleGlzdGluZ1Jvb3RVdWlkKVxyXG4gICAgICAgICAgICA6IG51bGw7XHJcbiAgICAgICAgaWYgKGV4aXN0aW5nUm9vdE5vZGU/LmdldENvbXBvbmVudChDYW1lcmEpKSB7XHJcbiAgICAgICAgICAgIGV4aXN0aW5nUm9vdE5vZGUgPSBudWxsO1xyXG4gICAgICAgIH1cclxuICAgICAgICAvLyBJbiBhIGRpcmVjdC1yb290IGltcG9ydCwgX19yb290X18gYWxpYXNlcyB0aGUgRmlnbWEgcm9vdCBVVUlELiBJbiBhXHJcbiAgICAgICAgLy8gbXVsdGktcm9vdCBpbXBvcnQgaXQgaWRlbnRpZmllcyBhIHN5bnRoZXRpYyB3cmFwcGVyIGFuZCBtdXN0IG5ldmVyIGJlXHJcbiAgICAgICAgLy8gcmV1c2VkIGFzIG9uZSBvZiBpdHMgb3duIGNoaWxkcmVuIHdoZW4gdGhlIHJvb3QgY291bnQgY2hhbmdlcy5cclxuICAgICAgICBjb25zdCBleGlzdGluZ1Jvb3RXYXNEaXJlY3QgPSBCb29sZWFuKGV4aXN0aW5nUm9vdFV1aWRcclxuICAgICAgICAgICAgJiYgT2JqZWN0LmVudHJpZXMocGF5bG9hZC5leGlzdGluZ01hcCkuc29tZSgoW2ZpZ21hSWQsIHV1aWRdKSA9PlxyXG4gICAgICAgICAgICAgICAgZmlnbWFJZCAhPT0gJ19fcm9vdF9fJyAmJiB1dWlkID09PSBleGlzdGluZ1Jvb3RVdWlkKSk7XHJcbiAgICAgICAgY29uc3QgcHJldmlvdXNEaXJlY3RSb290ID0gZXhpc3RpbmdSb290V2FzRGlyZWN0ID8gZXhpc3RpbmdSb290Tm9kZSA6IG51bGw7XHJcbiAgICAgICAgY29uc3QgcHJldmlvdXNXcmFwcGVyID0gIWV4aXN0aW5nUm9vdFdhc0RpcmVjdCA/IGV4aXN0aW5nUm9vdE5vZGUgOiBudWxsO1xyXG4gICAgICAgIGNvbnN0IG1hcHBlZFJvb3RVdWlkID0gZGlyZWN0Um9vdFxyXG4gICAgICAgICAgICA/IGV4aXN0aW5nVXVpZEZvclNwZWMocGF5bG9hZC5leGlzdGluZ01hcCwgcm9vdHNbMF0pXHJcbiAgICAgICAgICAgIDogKCFleGlzdGluZ1Jvb3RXYXNEaXJlY3QgPyBleGlzdGluZ1Jvb3RVdWlkIDogdW5kZWZpbmVkKTtcclxuICAgICAgICBsZXQgaW1wb3J0Um9vdCA9IHByZWZhYlJvb3QgPz8gKHBheWxvYWQudXBkYXRlRXhpc3RpbmcgJiYgbWFwcGVkUm9vdFV1aWRcclxuICAgICAgICAgICAgPyBmaW5kQnlVdWlkKHNjZW5lLCBtYXBwZWRSb290VXVpZClcclxuICAgICAgICAgICAgOiBudWxsKTtcclxuICAgICAgICBpZiAoIXByZWZhYkNvbnRleHQgJiYgaW1wb3J0Um9vdD8uZ2V0Q29tcG9uZW50KENhbWVyYSkpIHtcclxuICAgICAgICAgICAgaW1wb3J0Um9vdCA9IG51bGw7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IGxlZ2FjeVdyYXBwZXIgPSBkaXJlY3RSb290XHJcbiAgICAgICAgICAgID8gcHJldmlvdXNXcmFwcGVyID8/IChpbXBvcnRSb290Py5wYXJlbnQ/Lm5hbWUuc3RhcnRzV2l0aCgnRmlnbWEgwrcgJylcclxuICAgICAgICAgICAgICAgID8gaW1wb3J0Um9vdC5wYXJlbnRcclxuICAgICAgICAgICAgICAgIDogbnVsbClcclxuICAgICAgICAgICAgOiBudWxsO1xyXG4gICAgICAgIGNvbnN0IHJldXNlZEltcG9ydFJvb3QgPSBCb29sZWFuKGltcG9ydFJvb3QpO1xyXG4gICAgICAgIGNvbnN0IHJldmlld0JlZm9yZSA9IHBheWxvYWQucmV2aWV3SWRcclxuICAgICAgICAgICAgPyBjYXB0dXJlUmV2aWV3U2NlbmUoaW1wb3J0Um9vdCA/PyBleGlzdGluZ1Jvb3ROb2RlLCBjYywgcGF5bG9hZC5leGlzdGluZ01hcCxcclxuICAgICAgICAgICAgICAgIHByZWZhYkNvbnRleHQ/Lm1hbmFnZWRDb21wb25lbnRGaWxlSWRzID8/IHJldmlld01hbmFnZWRDb21wb25lbnRJZHMoaW1wb3J0Um9vdCA/PyBleGlzdGluZ1Jvb3ROb2RlLFxyXG4gICAgICAgICAgICAgICAgICAgIHBheWxvYWQuZXhpc3RpbmdNYXAsIFtVSVRyYW5zZm9ybSwgLi4uZ2VuZXJhdGVkQ2xhc3Nlc10pKVxyXG4gICAgICAgICAgICA6IHVuZGVmaW5lZDtcclxuICAgICAgICBjb25zdCBwYXJlbnQgPSBmYWxsYmFja1BhcmVudDtcclxuICAgICAgICBpZiAoIWRpcmVjdFJvb3QpIHtcclxuICAgICAgICAgICAgaWYgKCFpbXBvcnRSb290KSB7XHJcbiAgICAgICAgICAgICAgICBpbXBvcnRSb290ID0gbmV3IE5vZGUoYEZpZ21hIMK3ICR7Y2xlYW5OYW1lKHBheWxvYWQucm9vdE5hbWUpfWApO1xyXG4gICAgICAgICAgICAgICAgcGFyZW50LmFkZENoaWxkKGltcG9ydFJvb3QpO1xyXG4gICAgICAgICAgICAgICAgY3JlYXRlZCArPSAxO1xyXG4gICAgICAgICAgICB9IGVsc2Uge1xyXG4gICAgICAgICAgICAgICAgaW1wb3J0Um9vdC5wYXJlbnQgPSBwYXJlbnQ7XHJcbiAgICAgICAgICAgICAgICBpbXBvcnRSb290Lm5hbWUgPSBgRmlnbWEgwrcgJHtjbGVhbk5hbWUocGF5bG9hZC5yb290TmFtZSl9YDtcclxuICAgICAgICAgICAgICAgIHVwZGF0ZWQgKz0gMTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBjb25zdCByb290VHJhbnNmb3JtID0gaW1wb3J0Um9vdC5nZXRDb21wb25lbnQoVUlUcmFuc2Zvcm0pID8/IGltcG9ydFJvb3QuYWRkQ29tcG9uZW50KFVJVHJhbnNmb3JtKTtcclxuICAgICAgICAgICAgcm9vdFRyYW5zZm9ybS5zZXRBbmNob3JQb2ludCgwLjUsIDAuNSk7XHJcbiAgICAgICAgICAgIHNldEltcG9ydGVkQ29udGVudFNpemUoXHJcbiAgICAgICAgICAgICAgICByb290VHJhbnNmb3JtLFxyXG4gICAgICAgICAgICAgICAgcGF5bG9hZC5yb290RnJhbWUud2lkdGggKiBwYXlsb2FkLnNjYWxlLFxyXG4gICAgICAgICAgICAgICAgcGF5bG9hZC5yb290RnJhbWUuaGVpZ2h0ICogcGF5bG9hZC5zY2FsZSxcclxuICAgICAgICAgICAgKTtcclxuICAgICAgICAgICAgaW1wb3J0Um9vdC5zZXRQb3NpdGlvbigwLCAwLCAwKTtcclxuICAgICAgICAgICAgbm9kZU1hcC5fX3Jvb3RfXyA9IGltcG9ydFJvb3QudXVpZDtcclxuICAgICAgICB9IGVsc2UgaWYgKCFpbXBvcnRSb290ICYmICEocm9vdHNbMF0ucHJlZmFiRml0VG9GcmFtZSAmJiByb290c1swXS5wcmVmYWIpKSB7XHJcbiAgICAgICAgICAgIGltcG9ydFJvb3QgPSBuZXcgTm9kZShjbGVhbk5hbWUocm9vdHNbMF0ubmFtZSkpO1xyXG4gICAgICAgICAgICBwYXJlbnQuYWRkQ2hpbGQoaW1wb3J0Um9vdCk7XHJcbiAgICAgICAgfVxyXG5cclxuICAgICAgICAvLyBBIGNvbGxhcHNlZCBTY2VuZVNwZWMgY2FuIGludGVudGlvbmFsbHkgbWFwIHNldmVyYWwgRmlnbWEgSURzIHRvIGFcclxuICAgICAgICAvLyBzaW5nbGUgQ29jb3Mgbm9kZS4gSWYgYSBsYXRlciBpbXBvcnQgZXhwYW5kcyB0aGF0IHN1YnRyZWUgYWdhaW4sXHJcbiAgICAgICAgLy8gdGhvc2UgSURzIHN0aWxsIHBvaW50IGF0IHRoZSBzYW1lIG9sZCBVVUlELiBDbGFpbSBlYWNoIHJldXNhYmxlIG5vZGVcclxuICAgICAgICAvLyBvbmNlIHBlciBidWlsZCBzbyBhIGNoaWxkIGNhbiBuZXZlciByZXVzZSAoYW5kIHJlcGFyZW50KSBpdHMgcGFyZW50LlxyXG4gICAgICAgIGNvbnN0IGNsYWltZWROb2RlVXVpZHMgPSBuZXcgU2V0PHN0cmluZz4oKTtcclxuICAgICAgICBjb25zdCBlbXB0eU5vZGVVdWlkcyA9IG5ldyBTZXQ8c3RyaW5nPigpO1xyXG4gICAgICAgIGNvbnN0IHJlcGxhY2VkU2NlbmVOb2RlcyA9IG5ldyBTZXQ8YW55PigpO1xyXG4gICAgICAgIGNvbnN0IGJ1aWxkID0gYXN5bmMgKFxyXG4gICAgICAgICAgICBzcGVjOiBTY2VuZU5vZGVTcGVjLFxyXG4gICAgICAgICAgICBub2RlUGFyZW50OiBhbnksXHJcbiAgICAgICAgICAgIHByb3ZpZGVkTm9kZT86IGFueSxcclxuICAgICAgICApOiBQcm9taXNlPGFueT4gPT4ge1xyXG4gICAgICAgICAgICBsb2dNYXNrRGVjaXNpb24oc3BlYyk7XHJcbiAgICAgICAgICAgIGxldCBub2RlID0gcHJvdmlkZWROb2RlID8/IG51bGw7XHJcbiAgICAgICAgICAgIGlmICghbm9kZSAmJiBwYXlsb2FkLnVwZGF0ZUV4aXN0aW5nKSB7XHJcbiAgICAgICAgICAgICAgICBmb3IgKGNvbnN0IGZpZ21hSWQgb2YgZmlnbWFJZHNGb3JTcGVjKHNwZWMpKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgY29uc3QgbWFwcGVkVXVpZCA9IHBheWxvYWQuZXhpc3RpbmdNYXBbZmlnbWFJZF07XHJcbiAgICAgICAgICAgICAgICAgICAgY29uc3QgbWFwcGVkTm9kZSA9IG1hcHBlZFV1aWQgPyBmaW5kQnlVdWlkKHNjZW5lLCBtYXBwZWRVdWlkKSA6IG51bGw7XHJcbiAgICAgICAgICAgICAgICAgICAgaWYgKG1hcHBlZE5vZGUgJiYgIWNsYWltZWROb2RlVXVpZHMuaGFzKG1hcHBlZE5vZGUudXVpZCkpIHtcclxuICAgICAgICAgICAgICAgICAgICAgICAgbm9kZSA9IG1hcHBlZE5vZGU7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGJyZWFrO1xyXG4gICAgICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBpZiAobm9kZSAmJiBjbGFpbWVkTm9kZVV1aWRzLmhhcyhub2RlLnV1aWQpKSB7XHJcbiAgICAgICAgICAgICAgICBub2RlID0gbnVsbDtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBjb25zdCBwcmV2aW91c0RpcmVjdCA9IG5vZGUgJiYgKHByZWZhYkNvbnRleHQgPyBkaXJlY3RQcmVmYWJOb2Rlcy5oYXMobm9kZSkgOiBCb29sZWFuKG5hdGl2ZVByZWZhYklkZW50aXR5KG5vZGUpKSk7XHJcbiAgICAgICAgICAgIGNvbnN0IHByZXZpb3VzU2libGluZ0luZGV4ID0gbm9kZT8ucGFyZW50ID09PSBub2RlUGFyZW50ID8gbm9kZVBhcmVudC5jaGlsZHJlbi5pbmRleE9mKG5vZGUpIDogLTE7XHJcbiAgICAgICAgICAgIGlmIChub2RlICYmICFwcmV2aW91c0RpcmVjdCAmJiBwcmVmYWJPd25lcnNoaXBHdWFyZCAmJiBzcGVjLmFjdGlvbiAhPT0gJ3RyYW5zZm9ybScpIHtcclxuICAgICAgICAgICAgICAgIC8vIEEgY29tbW9uIExpc3QgcmVwbGFjZXMgdGhlIHdob2xlIHNsb3QgYmVmb3JlIHRoZSB1c3VhbCBub2RlIHVwZGF0ZS5cclxuICAgICAgICAgICAgICAgIGFzc2VydFByZWZhYkhlbHBlcnNPd25lZChub2RlLCBjYywgcHJlZmFiT3duZXJzaGlwR3VhcmQpO1xyXG4gICAgICAgICAgICB9IGVsc2UgaWYgKG5vZGUgJiYgIXByZXZpb3VzRGlyZWN0ICYmICFwcmVmYWJPd25lcnNoaXBHdWFyZCAmJiBzcGVjLmFjdGlvbiAhPT0gJ3RyYW5zZm9ybScpIHtcclxuICAgICAgICAgICAgICAgIGlmIChub2RlLmdldENvbXBvbmVudChTY3JvbGxWaWV3KSkge1xyXG4gICAgICAgICAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcihg6IqC54K54oCcJHtub2RlLm5hbWV94oCd5LiK55qEIFNjcm9sbFZpZXcg57y65bCR5a+85YWl5Zmo5b2S5bGe6K6w5b2V77yM5bey5YGc5q2i5pu05paw5Lul5L+d5oqk5omL5bel57uE5Lu244CCYCk7XHJcbiAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICBhc3NlcnRNYXNrQ29tcG9uZW50c093bmVkKG5vZGUsIGNjKTtcclxuICAgICAgICAgICAgICAgIGZvciAoY29uc3QgaGVscGVyIG9mIG5vZGUuY2hpbGRyZW4uZmlsdGVyKChjaGlsZDogYW55KSA9PlxyXG4gICAgICAgICAgICAgICAgICAgIGlzR2VuZXJhdGVkSGVscGVyTm9kZShjaGlsZCwgbm9kZSwgY2MpKSkge1xyXG4gICAgICAgICAgICAgICAgICAgIGFzc2VydE1hc2tDb21wb25lbnRzT3duZWQoaGVscGVyLCBjYyk7XHJcbiAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKHNwZWMucHJlZmFiRml0VG9GcmFtZSAmJiBzcGVjLnByZWZhYikge1xyXG4gICAgICAgICAgICAgICAgY29uc3QgaWRlbnRpdHkgPSBwcmV2aW91c0RpcmVjdCA/IG5hdGl2ZVByZWZhYklkZW50aXR5KG5vZGUpIDogdW5kZWZpbmVkO1xyXG4gICAgICAgICAgICAgICAgY29uc3QgcmV1c2FibGUgPSBpZGVudGl0eT8uYXNzZXRVdWlkID09PSBub3JtYWxpemVDb2Nvc1V1aWQoc3BlYy5wcmVmYWIudXVpZCkgJiYgQm9vbGVhbihub2RlLmdldENvbXBvbmVudChVSVRyYW5zZm9ybSkpO1xyXG4gICAgICAgICAgICAgICAgaWYgKG5vZGUgJiYgIXByZXZpb3VzRGlyZWN0ICYmICFwcmVmYWJDb250ZXh0XHJcbiAgICAgICAgICAgICAgICAgICAgJiYgbm9kZUNvbXBvbmVudHMobm9kZSkuc29tZSgoY29tcG9uZW50KSA9PiAhW1VJVHJhbnNmb3JtLCAuLi5nZW5lcmF0ZWRDbGFzc2VzXS5pbmNsdWRlcyhjb21wb25lbnQuY29uc3RydWN0b3IpKSkge1xyXG4gICAgICAgICAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcihg5b6F5pu/5o2i55qE6IqC54K54oCcJHtub2RlLm5hbWV94oCd5ZCr5pyJ5omL5bel57uE5Lu277yM5bey5YGc5q2i5a+85YWl5YWs5YWxIExpc3TjgIJgKTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIGNvbnN0IGluc3RhbmNlID0gcmV1c2FibGUgPyBub2RlIDogYXdhaXQgY3JlYXRlTGlua2VkUHJlZmFiSW5zdGFuY2Uobm9kZVBhcmVudCwgc3BlYy5wcmVmYWIpO1xyXG4gICAgICAgICAgICAgICAgdHJ5IHtcclxuICAgICAgICAgICAgICAgICAgICBpZiAoIWluc3RhbmNlLmdldENvbXBvbmVudChVSVRyYW5zZm9ybSkpIHtcclxuICAgICAgICAgICAgICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKCflhazlhbEgTGlzdCDpooTliLbkvZPmoLnoioLngrnnvLrlsJEgVUlUcmFuc2Zvcm3vvIzml6Dms5Xorr7nva7lrr3pq5jjgIInKTtcclxuICAgICAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICAgICAgaW5zdGFuY2UucGFyZW50ID0gbm9kZVBhcmVudDtcclxuICAgICAgICAgICAgICAgICAgICBpbnN0YW5jZS5uYW1lID0gY2xlYW5OYW1lKHNwZWMubmFtZSk7XHJcbiAgICAgICAgICAgICAgICAgICAgY29uZmlndXJlR2VvbWV0cnkoaW5zdGFuY2UsIHNwZWMsIHBheWxvYWQuc2NhbGUsIGNjKTtcclxuICAgICAgICAgICAgICAgICAgICBpZiAoIXJldXNhYmxlICYmIHByZXZpb3VzU2libGluZ0luZGV4ID49IDApIGluc3RhbmNlLnNldFNpYmxpbmdJbmRleChwcmV2aW91c1NpYmxpbmdJbmRleCk7XHJcbiAgICAgICAgICAgICAgICAgICAgaWYgKHNwZWMub3BhY2l0eSA+PSAwLjk5OSAmJiBpbnN0YW5jZS5nZXRDb21wb25lbnQoVUlPcGFjaXR5KSkge1xyXG4gICAgICAgICAgICAgICAgICAgICAgICBpbnN0YW5jZS5nZXRDb21wb25lbnQoVUlPcGFjaXR5KS5vcGFjaXR5ID0gMjU1O1xyXG4gICAgICAgICAgICAgICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGNvbmZpZ3VyZU9wYWNpdHkoaW5zdGFuY2UsIHNwZWMsIGNjKTtcclxuICAgICAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICAgICAgaWYgKCFuYXRpdmVQcmVmYWJJZGVudGl0eShpbnN0YW5jZSkpIHRocm93IG5ldyBFcnJvcign5YWs5YWxIExpc3Qg6aKE5Yi25L2T56e75L2N5ZCO5Lii5aSx5LqG5Y6f55Sf6ZO+5o6l44CCJyk7XHJcbiAgICAgICAgICAgICAgICB9IGNhdGNoIChlcnJvcikge1xyXG4gICAgICAgICAgICAgICAgICAgIGlmICghcmV1c2FibGUpIHJlbW92ZU1hcHBlZE5vZGVUcmVlKGluc3RhbmNlLCBub2RlUGFyZW50LCBuZXcgU2V0KCksIGNjKTtcclxuICAgICAgICAgICAgICAgICAgICB0aHJvdyBlcnJvcjtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIGNvbnN0IHByZWZhYiA9IHNwZWMucHJlZmFiO1xyXG4gICAgICAgICAgICAgICAgY29uc3QgcmVhZFNvdXJjZSA9IHJldXNhYmxlID8gKCkgPT4ge1xyXG4gICAgICAgICAgICAgICAgICAgIGxldCBzb3VyY2UgPSBjb21tb25MaXN0U291cmNlcy5nZXQocHJlZmFiLnV1aWQpO1xyXG4gICAgICAgICAgICAgICAgICAgIGlmICghc291cmNlKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIHNvdXJjZSA9IGxvYWRBc3NldChjYy5hc3NldE1hbmFnZXIsIHByZWZhYi51dWlkKS50aGVuKChhc3NldCkgPT4gYXNzZXQ/LmRhdGEpO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICBjb21tb25MaXN0U291cmNlcy5zZXQocHJlZmFiLnV1aWQsIHNvdXJjZSk7XHJcbiAgICAgICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAgICAgICAgIHJldHVybiBzb3VyY2U7XHJcbiAgICAgICAgICAgICAgICB9IDogdW5kZWZpbmVkO1xyXG4gICAgICAgICAgICAgICAgdHJ5IHtcclxuICAgICAgICAgICAgICAgICAgICBhd2FpdCBhcHBseUNvbW1vbkxpc3RTcGFjaW5nKGluc3RhbmNlLCBwcmVmYWIudXJsLCBzcGVjLmNvbW1vbkxpc3RTcGFjaW5nLCBjYywgcmVhZFNvdXJjZSwgeyBwZXJzaXN0OiB0cnVlIH0pO1xyXG4gICAgICAgICAgICAgICAgfSBjYXRjaCAoZXJyb3IpIHtcclxuICAgICAgICAgICAgICAgICAgICBjb25zdCByZWFzb24gPSBlcnJvciBpbnN0YW5jZW9mIEVycm9yID8gZXJyb3IubWVzc2FnZSA6IFN0cmluZyhlcnJvcik7XHJcbiAgICAgICAgICAgICAgICAgICAgcHJlZmFiV2FybmluZ3MuYWRkKGDlhazlhbEgTGlzdOKAnCR7c3BlYy5uYW1lfeKAneaXoOazleWQjOatpemXtOi3ne+8miR7cmVhc29ufWApO1xyXG4gICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAgICAgaWYgKG5vZGUgJiYgbm9kZSAhPT0gaW5zdGFuY2UgJiYgIXByZWZhYkNvbnRleHQpIHJlcGxhY2VkU2NlbmVOb2Rlcy5hZGQobm9kZSk7XHJcbiAgICAgICAgICAgICAgICBkaXJlY3RQcmVmYWJOb2Rlcy5hZGQoaW5zdGFuY2UpO1xyXG4gICAgICAgICAgICAgICAgY2xhaW1lZE5vZGVVdWlkcy5hZGQoaW5zdGFuY2UudXVpZCk7XHJcbiAgICAgICAgICAgICAgICBmb3IgKGNvbnN0IGZpZ21hSWQgb2YgZmlnbWFJZHNGb3JTcGVjKHNwZWMpKSBub2RlTWFwW2ZpZ21hSWRdID0gaW5zdGFuY2UudXVpZDtcclxuICAgICAgICAgICAgICAgIGlmIChyZXVzYWJsZSkgdXBkYXRlZCArPSAxO1xyXG4gICAgICAgICAgICAgICAgZWxzZSBjcmVhdGVkICs9IDE7XHJcbiAgICAgICAgICAgICAgICBjb21wbGV0ZWROb2RlcyArPSAxO1xyXG4gICAgICAgICAgICAgICAgZW1pdFNjZW5lUHJvZ3Jlc3MocGF5bG9hZCwgY29tcGxldGVkTm9kZXMgLyB0b3RhbE5vZGVzLFxyXG4gICAgICAgICAgICAgICAgICAgIGDmnoTlu7roioLngrkgJHtjb21wbGV0ZWROb2Rlc30vJHt0b3RhbE5vZGVzfSDCtyAke3NwZWMubmFtZX1gKTtcclxuICAgICAgICAgICAgICAgIHJldHVybiBpbnN0YW5jZTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBpZiAocHJldmlvdXNEaXJlY3QpIHtcclxuICAgICAgICAgICAgICAgIGlmICghcHJlZmFiQ29udGV4dCkgcmVwbGFjZWRTY2VuZU5vZGVzLmFkZChub2RlKTtcclxuICAgICAgICAgICAgICAgIG5vZGUgPSBudWxsO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGNvbnN0IGV4aXN0ZWQgPSBCb29sZWFuKG5vZGUpO1xyXG4gICAgICAgICAgICBpZiAoIW5vZGUpIHtcclxuICAgICAgICAgICAgICAgIG5vZGUgPSBuZXcgTm9kZShjbGVhbk5hbWUoc3BlYy5uYW1lKSk7XHJcbiAgICAgICAgICAgICAgICBjcmVhdGVkICs9IDE7XHJcbiAgICAgICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgICAgICB1cGRhdGVkICs9IDE7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKHByZWZhYk93bmVyc2hpcEd1YXJkICYmIGV4aXN0ZWQpIHtcclxuICAgICAgICAgICAgICAgIGNvbnN0IGV4aXN0aW5nVHJhbnNmb3JtID0gbm9kZS5nZXRDb21wb25lbnQoVUlUcmFuc2Zvcm0pO1xyXG4gICAgICAgICAgICAgICAgaWYgKGV4aXN0aW5nVHJhbnNmb3JtKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgYXNzZXJ0T3duZWRHZW5lcmF0ZWRDb21wb25lbnQoXHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGV4aXN0aW5nVHJhbnNmb3JtLFxyXG4gICAgICAgICAgICAgICAgICAgICAgICBwcmVmYWJPd25lcnNoaXBHdWFyZCxcclxuICAgICAgICAgICAgICAgICAgICAgICAgbm9kZS5uYW1lLFxyXG4gICAgICAgICAgICAgICAgICAgICk7XHJcbiAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICBpZiAoc3BlYy5hY3Rpb24gIT09ICd0cmFuc2Zvcm0nKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgZm9yIChjb25zdCBjb21wb25lbnQgb2Ygbm9kZUNvbXBvbmVudHMobm9kZSkpIHtcclxuICAgICAgICAgICAgICAgICAgICAgICAgaWYgKGdlbmVyYXRlZENsYXNzZXMuaW5jbHVkZXMoY29tcG9uZW50LmNvbnN0cnVjdG9yKSkge1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgYXNzZXJ0T3duZWRHZW5lcmF0ZWRDb21wb25lbnQoXHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgY29tcG9uZW50LFxyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIHByZWZhYk93bmVyc2hpcEd1YXJkLFxyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIG5vZGUubmFtZSxcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgICk7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgY2xhaW1lZE5vZGVVdWlkcy5hZGQobm9kZS51dWlkKTtcclxuICAgICAgICAgICAgaWYgKCEocHJlZmFiQ29udGV4dCAmJiBub2RlID09PSBwcmVmYWJSb290KSkge1xyXG4gICAgICAgICAgICAgICAgbm9kZS5wYXJlbnQgPSBub2RlUGFyZW50O1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGlmIChwcmV2aW91c0RpcmVjdCAmJiBwcmV2aW91c1NpYmxpbmdJbmRleCA+PSAwKSBub2RlLnNldFNpYmxpbmdJbmRleChwcmV2aW91c1NpYmxpbmdJbmRleCk7XHJcbiAgICAgICAgICAgIG5vZGUubmFtZSA9IGNsZWFuTmFtZShzcGVjLm5hbWUpO1xyXG4gICAgICAgICAgICBmb3IgKGNvbnN0IGZpZ21hSWQgb2YgZmlnbWFJZHNGb3JTcGVjKHNwZWMpKSB7XHJcbiAgICAgICAgICAgICAgICBub2RlTWFwW2ZpZ21hSWRdID0gbm9kZS51dWlkO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGNvbnN0IHRleHQgPSB0ZXh0UGxhY2VtZW50KHNwZWMpO1xyXG4gICAgICAgICAgICBjb25maWd1cmVHZW9tZXRyeShub2RlLCBzcGVjLCBwYXlsb2FkLnNjYWxlLCBjYywgdGV4dCk7XHJcblxyXG4gICAgICAgICAgICBpZiAoc3BlYy5wcmVmYWIpIHtcclxuICAgICAgICAgICAgICAgIGlmIChwcmVmYWJDb250ZXh0KSBlbnN1cmVOb2RlUHJlZmFiSW5mbyhub2RlLCBwcmVmYWJSb290LCBjYyk7XHJcbiAgICAgICAgICAgICAgICBhd2FpdCBjb25maWd1cmVQcmVmYWJBdHRhY2htZW50KG5vZGUsIHNwZWMucHJlZmFiLCBzY2VuZSk7XHJcbiAgICAgICAgICAgICAgICBjb25zdCBpbnN0YW5jZSA9IHJlbWVtYmVyUHJlZmFiQXR0YWNobWVudChub2RlLCBvd25lZFByZWZhYkF0dGFjaG1lbnQobm9kZSkhKTtcclxuICAgICAgICAgICAgICAgIGNvbnN0IHNpemUgPSBzcGVjLmludHJpbnNpY1NpemUgPz8gc3BlYy5mcmFtZTtcclxuICAgICAgICAgICAgICAgIGNvbnN0IHRhcmdldFNpemUgPSB7IHdpZHRoOiBNYXRoLm1heCgwLCBzaXplLndpZHRoICogcGF5bG9hZC5zY2FsZSksXHJcbiAgICAgICAgICAgICAgICAgICAgaGVpZ2h0OiBNYXRoLm1heCgwLCBzaXplLmhlaWdodCAqIHBheWxvYWQuc2NhbGUpIH07XHJcbiAgICAgICAgICAgICAgICBpZiAocHJlZmFiVXNlc0ZpZ21hU2l6ZShzcGVjLnByZWZhYi5uYW1lKSkge1xyXG4gICAgICAgICAgICAgICAgICAgIGNvbnN0IGZpdHRlZFRyYW5zZm9ybSA9IGluc3RhbmNlLmdldENvbXBvbmVudChVSVRyYW5zZm9ybSk7XHJcbiAgICAgICAgICAgICAgICAgICAgaWYgKCFmaXR0ZWRUcmFuc2Zvcm0pIHRocm93IG5ldyBFcnJvcign6ZyA6KaB6YCC6YWN5a696auY55qEIFByZWZhYiDmoLnoioLngrnnvLrlsJEgVUlUcmFuc2Zvcm3vvIzml6Dms5Xorr7nva7lrr3pq5jjgIInKTtcclxuICAgICAgICAgICAgICAgICAgICBzZXRJbXBvcnRlZENvbnRlbnRTaXplKGZpdHRlZFRyYW5zZm9ybSwgdGFyZ2V0U2l6ZS53aWR0aCwgdGFyZ2V0U2l6ZS5oZWlnaHQpO1xyXG4gICAgICAgICAgICAgICAgfSBlbHNlIGlmICghc3BlYy5wcmVmYWJTY2FsZSkge1xyXG4gICAgICAgICAgICAgICAgICAgIHByZWZhYldhcm5pbmdzLmFkZChgUHJlZmFi4oCcJHtzcGVjLnByZWZhYi5uYW1lfeKAne+8iCR7c3BlYy5uYW1lfe+8ie+8miR7c3BlYy5wcmVmYWJTY2FsZVdhcm5pbmcgPz8gJ+e8uuWwkSBGaWdtYSDmr43nu4Tku7bnvKnmlL7ln7rlh4Ynfe+8jOS/neeVmeW9k+WJjSBTY2FsZeOAgmApO1xyXG4gICAgICAgICAgICAgICAgfSBlbHNlIHtcclxuICAgICAgICAgICAgICAgICAgICBsZXQgZ2VvbWV0cnk6IFByZWZhYlNvdXJjZUdlb21ldHJ5IHwgdW5kZWZpbmVkO1xyXG4gICAgICAgICAgICAgICAgICAgIHRyeSB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGxldCBzb3VyY2UgPSBwcmVmYWJHZW9tZXRyeS5nZXQoc3BlYy5wcmVmYWIudXVpZCk7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGlmICghc291cmNlKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICBzb3VyY2UgPSBwcmVmYWJTb3VyY2VHZW9tZXRyeShjYywgc3BlYy5wcmVmYWIudXVpZCk7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICBwcmVmYWJHZW9tZXRyeS5zZXQoc3BlYy5wcmVmYWIudXVpZCwgc291cmNlKTtcclxuICAgICAgICAgICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAgICAgICAgICAgICBnZW9tZXRyeSA9IGF3YWl0IHNvdXJjZTtcclxuICAgICAgICAgICAgICAgICAgICB9IGNhdGNoIChlcnJvcikge1xyXG4gICAgICAgICAgICAgICAgICAgICAgICBwcmVmYWJXYXJuaW5ncy5hZGQoYFByZWZhYuKAnCR7c3BlYy5wcmVmYWIubmFtZX3igJ3vvIgke3NwZWMubmFtZX3vvInml6Dms5Xor7vlj5bmupAgU2NhbGXvvIzkv53nlZnlvZPliY3lrr3pq5jlkowgU2NhbGXvvJoke2Vycm9yIGluc3RhbmNlb2YgRXJyb3IgPyBlcnJvci5tZXNzYWdlIDogU3RyaW5nKGVycm9yKX1gKTtcclxuICAgICAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICAgICAgaWYgKGdlb21ldHJ5KSB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGNvbnN0IHBsYW4gPSBwbGFuUHJlZmFiU2NhbGUoZ2VvbWV0cnksIHNwZWMucHJlZmFiU2NhbGUsIHBheWxvYWQuc2NhbGUpO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICBpZiAocGxhbi5zY2FsZSkge1xyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgaW5zdGFuY2Uuc2V0U2NhbGUocGxhbi5zY2FsZS54LCBwbGFuLnNjYWxlLnksIHBsYW4uc2NhbGUueik7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICBwcmVmYWJXYXJuaW5ncy5hZGQoYFByZWZhYuKAnCR7c3BlYy5wcmVmYWIubmFtZX3igJ3vvIgke3NwZWMubmFtZX3vvInvvJoke3BsYW4ucmVhc29ufSDkv53nlZnlvZPliY3lrr3pq5jlkowgU2NhbGXjgIJgKTtcclxuICAgICAgICAgICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgfSBlbHNlIGlmIChvd25lZFByZWZhYkF0dGFjaG1lbnQobm9kZSkpIHtcclxuICAgICAgICAgICAgICAgIGF3YWl0IGNvbmZpZ3VyZVByZWZhYkF0dGFjaG1lbnQobm9kZSwgdW5kZWZpbmVkLCBzY2VuZSk7XHJcbiAgICAgICAgICAgIH1cclxuXHJcbiAgICAgICAgICAgIGlmIChzcGVjLnByZWZhYiB8fCBzcGVjLmFjdGlvbiA9PT0gJ2VtcHR5Jykge1xyXG4gICAgICAgICAgICAgICAgLy8gQm90aCBjYXJyaWVycyBhbmQgZW1wdHkgbm9kZXMgZHJvcCB0aGUgcHJldmlvdXMgRmlnbWEgdmlzdWFsLlxyXG4gICAgICAgICAgICAgICAgLy8gRW1wdHkgbm9kZXMgYWxzbyBuZWVkIGRlZmVycmVkIExheW91dC9CdXR0b24vb3BhY2l0eSByZW1vdmFsIHRvXHJcbiAgICAgICAgICAgICAgICAvLyBmaW5pc2ggYmVmb3JlIHdlIGNhcHR1cmUgdGhlIGZpbmFsIGdlb21ldHJ5IGFuZCBvd25lcnNoaXAgSURzLlxyXG4gICAgICAgICAgICAgICAgcmVtb3ZlTGVnYWN5U2Nyb2xsSGVscGVycyhub2RlLCBjYywgcHJlZmFiT3duZXJzaGlwR3VhcmQpO1xyXG4gICAgICAgICAgICAgICAgYXdhaXQgcmVtb3ZlT2Jzb2xldGVMYWJlbE91dGxpbmUobm9kZSwgY2MpO1xyXG4gICAgICAgICAgICAgICAgaWYgKHJlbW92ZUdlbmVyYXRlZENvbXBvbmVudHMobm9kZSwgZ2VuZXJhdGVkQ2xhc3NlcywgbmV3IFNldCgpLFxyXG4gICAgICAgICAgICAgICAgICAgIGRlZmVycmVkQ2xhc3NlcywgcHJlZmFiQ29udGV4dCA/IHByZXZpb3VzTWFuYWdlZENvbXBvbmVudHMgOiB1bmRlZmluZWQsXHJcbiAgICAgICAgICAgICAgICAgICAgc3BlYy5hY3Rpb24gPT09ICdlbXB0eScpKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgYXdhaXQgd2FpdEZvckRlZmVycmVkQ29tcG9uZW50UmVtb3ZhbCgpO1xyXG4gICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAgICAgcmVtb3ZlR2VuZXJhdGVkQmFja2dyb3VuZChub2RlLCBwcmVmYWJPd25lcnNoaXBHdWFyZCk7XHJcbiAgICAgICAgICAgICAgICByZW1vdmVHZW5lcmF0ZWRUaWxlZE5vZGVzKG5vZGUsIHByZWZhYk93bmVyc2hpcEd1YXJkKTtcclxuICAgICAgICAgICAgICAgIHJlbW92ZUdlbmVyYXRlZE92ZXJmbG93VmlzdWFsKG5vZGUsIHByZWZhYk93bmVyc2hpcEd1YXJkKTtcclxuICAgICAgICAgICAgICAgIGlmIChzcGVjLmFjdGlvbiA9PT0gJ2VtcHR5Jykge1xyXG4gICAgICAgICAgICAgICAgICAgIGVtcHR5Tm9kZVV1aWRzLmFkZChub2RlLnV1aWQpO1xyXG4gICAgICAgICAgICAgICAgICAgIGNvbmZpZ3VyZUdlb21ldHJ5KG5vZGUsIHNwZWMsIHBheWxvYWQuc2NhbGUsIGNjKTtcclxuICAgICAgICAgICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgICAgICAgICAgY29uZmlndXJlT3BhY2l0eShub2RlLCBzcGVjLCBjYyk7XHJcbiAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICBjb21wbGV0ZWROb2RlcyArPSAxO1xyXG4gICAgICAgICAgICAgICAgZW1pdFNjZW5lUHJvZ3Jlc3MocGF5bG9hZCwgY29tcGxldGVkTm9kZXMgLyB0b3RhbE5vZGVzLFxyXG4gICAgICAgICAgICAgICAgICAgIGDmnoTlu7roioLngrkgJHtjb21wbGV0ZWROb2Rlc30vJHt0b3RhbE5vZGVzfSDCtyAke3NwZWMubmFtZX1gKTtcclxuICAgICAgICAgICAgICAgIHJldHVybiBub2RlO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGlmIChzcGVjLmFjdGlvbiAhPT0gJ3RyYW5zZm9ybScpIHtcclxuICAgICAgICAgICAgICAgIHJlbW92ZUxlZ2FjeVNjcm9sbEhlbHBlcnMobm9kZSwgY2MsIHByZWZhYk93bmVyc2hpcEd1YXJkKTtcclxuICAgICAgICAgICAgICAgIGF3YWl0IHJlbW92ZU9ic29sZXRlTGFiZWxPdXRsaW5lKG5vZGUsIGNjKTtcclxuICAgICAgICAgICAgICAgIGNvbnN0IHByZXNlcnZlZCA9IGRlc2lyZWRHZW5lcmF0ZWRDb21wb25lbnRzKHNwZWMsIGNjLCBub2RlLCB0ZXh0KTtcclxuICAgICAgICAgICAgICAgIGNvbnN0IG5lZWRzV2FpdCA9IHJlbW92ZUdlbmVyYXRlZENvbXBvbmVudHMoXHJcbiAgICAgICAgICAgICAgICAgICAgbm9kZSxcclxuICAgICAgICAgICAgICAgICAgICBnZW5lcmF0ZWRDbGFzc2VzLFxyXG4gICAgICAgICAgICAgICAgICAgIHByZXNlcnZlZCxcclxuICAgICAgICAgICAgICAgICAgICBkZWZlcnJlZENsYXNzZXMsXHJcbiAgICAgICAgICAgICAgICAgICAgcHJlZmFiQ29udGV4dCA/IHByZXZpb3VzTWFuYWdlZENvbXBvbmVudHMgOiB1bmRlZmluZWQsXHJcbiAgICAgICAgICAgICAgICApO1xyXG4gICAgICAgICAgICAgICAgaWYgKG5lZWRzV2FpdCkge1xyXG4gICAgICAgICAgICAgICAgICAgIGF3YWl0IHdhaXRGb3JEZWZlcnJlZENvbXBvbmVudFJlbW92YWwoKTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIHJlbW92ZUdlbmVyYXRlZEJhY2tncm91bmQobm9kZSwgcHJlZmFiT3duZXJzaGlwR3VhcmQpO1xyXG4gICAgICAgICAgICAgICAgY29uc3QgdGlsZWRTcHJpdGVIZWxwZXIgPSB1c2VzVGlsZWRTcHJpdGVIZWxwZXIoc3BlYyk7XHJcbiAgICAgICAgICAgICAgICBjb25zdCBvdmVyZmxvd1Nwcml0ZUhlbHBlciA9IHVzZXNPdmVyZmxvd1Nwcml0ZUhlbHBlcihzcGVjKTtcclxuICAgICAgICAgICAgICAgIGlmICghdGlsZWRTcHJpdGVIZWxwZXIpIHtcclxuICAgICAgICAgICAgICAgICAgICByZW1vdmVHZW5lcmF0ZWRUaWxlZE5vZGVzKG5vZGUsIHByZWZhYk93bmVyc2hpcEd1YXJkKTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIGlmICghb3ZlcmZsb3dTcHJpdGVIZWxwZXIpIHtcclxuICAgICAgICAgICAgICAgICAgICByZW1vdmVHZW5lcmF0ZWRPdmVyZmxvd1Zpc3VhbChub2RlLCBwcmVmYWJPd25lcnNoaXBHdWFyZCk7XHJcbiAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICBjb25maWd1cmVHZW9tZXRyeShub2RlLCBzcGVjLCBwYXlsb2FkLnNjYWxlLCBjYywgdGV4dCk7XHJcbiAgICAgICAgICAgICAgICBpZiAoc3BlYy5hY3Rpb24gPT09ICdyZW5kZXInIHx8IHNwZWMuc3ByaXRlKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgaWYgKCFzcGVjLnNwcml0ZSkge1xyXG4gICAgICAgICAgICAgICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoYFBORyDmlbTlsYLoioLngrnigJwke3NwZWMubmFtZX3igJ3msqHmnInnu5HlrpogU3ByaXRlRnJhbWXvvIzotYTmupDlj6/og73mnKrmiJDlip/lr7zlhaXjgIJgKTtcclxuICAgICAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICAgICAgaWYgKHRpbGVkU3ByaXRlSGVscGVyKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGF3YWl0IGNvbmZpZ3VyZVRpbGVkU3ByaXRlSGVscGVyKFxyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgbm9kZSxcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgIHNwZWMsXHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICBwYXlsb2FkLnNjYWxlLFxyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgY2MsXHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICBwcmVmYWJPd25lcnNoaXBHdWFyZCxcclxuICAgICAgICAgICAgICAgICAgICAgICAgKTtcclxuICAgICAgICAgICAgICAgICAgICB9IGVsc2UgaWYgKG92ZXJmbG93U3ByaXRlSGVscGVyKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGF3YWl0IGNvbmZpZ3VyZU92ZXJmbG93U3ByaXRlSGVscGVyKFxyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgbm9kZSxcclxuICAgICAgICAgICAgICAgICAgICAgICAgICAgIHNwZWMsXHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICBwYXlsb2FkLnNjYWxlLFxyXG4gICAgICAgICAgICAgICAgICAgICAgICAgICAgY2MsXHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICBwcmVmYWJPd25lcnNoaXBHdWFyZCxcclxuICAgICAgICAgICAgICAgICAgICAgICAgKTtcclxuICAgICAgICAgICAgICAgICAgICB9IGVsc2Uge1xyXG4gICAgICAgICAgICAgICAgICAgICAgICBhd2FpdCBjb25maWd1cmVTcHJpdGUobm9kZSwgc3BlYywgcGF5bG9hZC5zY2FsZSwgY2MpO1xyXG4gICAgICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIH0gZWxzZSBpZiAodGV4dD8ucmljaCkge1xyXG4gICAgICAgICAgICAgICAgICAgIGNvbmZpZ3VyZVJpY2hUZXh0KG5vZGUsIHNwZWMsIHBheWxvYWQuc2NhbGUsIGNjLCB0ZXh0KTtcclxuICAgICAgICAgICAgICAgICAgICBjb25zdCByaWNoVGV4dCA9IG5vZGUuZ2V0Q29tcG9uZW50KFJpY2hUZXh0KTtcclxuICAgICAgICAgICAgICAgICAgICBpZiAoc3BlYy5mb250VXVpZCkge1xyXG4gICAgICAgICAgICAgICAgICAgICAgICBjb25zdCBmb250ID0gYXdhaXQgbG9hZEFzc2V0KGNjLmFzc2V0TWFuYWdlciwgc3BlYy5mb250VXVpZCk7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGlmIChjYy5UVEZGb250ICYmICEoZm9udCBpbnN0YW5jZW9mIGNjLlRURkZvbnQpKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICB0aHJvdyBuZXcgRXJyb3IoXHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgYFJpY2hUZXh0IOiKgueCueKAnCR7c3BlYy5uYW1lfeKAneWPquiDveS9v+eUqCBUVEYvT1RGIOWtl+S9k++8jOW9k+WJjeaYoOWwhOWPr+iDveaYryBCaXRtYXBGb25077yILmZudO+8ieOAgmAsXHJcbiAgICAgICAgICAgICAgICAgICAgICAgICAgICApO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIHJpY2hUZXh0LmZvbnQgPSBmb250O1xyXG4gICAgICAgICAgICAgICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIHJpY2hUZXh0LmZvbnQgPSBudWxsO1xyXG4gICAgICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIH0gZWxzZSBpZiAodGV4dCkge1xyXG4gICAgICAgICAgICAgICAgICAgIGNvbmZpZ3VyZUxhYmVsKG5vZGUsIHNwZWMsIHBheWxvYWQuc2NhbGUsIGNjLCB0ZXh0KTtcclxuICAgICAgICAgICAgICAgICAgICBpZiAoc3BlYy5mb250VXVpZCkge1xyXG4gICAgICAgICAgICAgICAgICAgICAgICBjb25zdCBsYWJlbCA9IG5vZGUuZ2V0Q29tcG9uZW50KExhYmVsKTtcclxuICAgICAgICAgICAgICAgICAgICAgICAgbGFiZWwuZm9udCA9IGF3YWl0IGxvYWRBc3NldChjYy5hc3NldE1hbmFnZXIsIHNwZWMuZm9udFV1aWQpO1xyXG4gICAgICAgICAgICAgICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIG5vZGUuZ2V0Q29tcG9uZW50KExhYmVsKS5mb250ID0gbnVsbDtcclxuICAgICAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICB9IGVsc2UgaWYgKFJBU1RFUl9WRUNUT1JfVFlQRVMuaGFzKHNwZWMuZmlnbWFUeXBlKSkge1xyXG4gICAgICAgICAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcihg55+i6YeP6IqC54K54oCcJHtzcGVjLm5hbWV94oCd5rKh5pyJ57uR5a6aIFNwcml0ZUZyYW1l77yMUE5HIOi1hOa6kOWPr+iDveacquaIkOWKn+WvvOWFpeOAgmApO1xyXG4gICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAgICAgY29uZmlndXJlT3BhY2l0eShub2RlLCBzcGVjLCBjYyk7XHJcbiAgICAgICAgICAgICAgICBjb25maWd1cmVCdXR0b24obm9kZSwgc3BlYywgY2MpO1xyXG4gICAgICAgICAgICB9XHJcblxyXG4gICAgICAgICAgICBpZiAoc3BlYy5hY3Rpb24gPT09ICdnZW5lcmF0ZScpIHtcclxuICAgICAgICAgICAgICAgIGNvbmZpZ3VyZUxheW91dChub2RlLCBzcGVjLCBwYXlsb2FkLnNjYWxlLCBjYyk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgZm9yIChjb25zdCBjaGlsZCBvZiBzcGVjLmNoaWxkcmVuKSB7XHJcbiAgICAgICAgICAgICAgICBhd2FpdCBidWlsZChjaGlsZCwgbm9kZSk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKHByZWZhYkNvbnRleHQpIHtcclxuICAgICAgICAgICAgICAgIHJlb3JkZXJGaWdtYUNoaWxkcmVuKFxyXG4gICAgICAgICAgICAgICAgICAgIG5vZGUsXHJcbiAgICAgICAgICAgICAgICAgICAgc3BlYy5jaGlsZHJlbi5tYXAoKGNoaWxkKSA9PiB7XHJcbiAgICAgICAgICAgICAgICAgICAgICAgIGNvbnN0IHV1aWQgPSBub2RlTWFwW2NoaWxkLmZpZ21hSWRdO1xyXG4gICAgICAgICAgICAgICAgICAgICAgICByZXR1cm4gdXVpZCA/IGZpbmRCeVV1aWQobm9kZSwgdXVpZCkgOiBudWxsO1xyXG4gICAgICAgICAgICAgICAgICAgIH0pLFxyXG4gICAgICAgICAgICAgICAgKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBjb25zdCBsYXlvdXRNb2RlID0gc3BlYy5sYXlvdXQ/Lm1vZGU7XHJcbiAgICAgICAgICAgIGNvbnN0IGxheW91dCA9IHNwZWMuYWN0aW9uID09PSAnZ2VuZXJhdGUnICYmIGxheW91dE1vZGUgJiYgbGF5b3V0TW9kZSAhPT0gJ05PTkUnXHJcbiAgICAgICAgICAgICAgICA/IG5vZGUuZ2V0Q29tcG9uZW50KExheW91dClcclxuICAgICAgICAgICAgICAgIDogbnVsbDtcclxuICAgICAgICAgICAgbGF5b3V0Py51cGRhdGVMYXlvdXQoKTtcclxuICAgICAgICAgICAgaWYgKGxheW91dCkge1xyXG4gICAgICAgICAgICAgICAgYXBwbHlDb3VudGVyQWxpZ25tZW50KG5vZGUsIHNwZWMsIG5vZGVNYXAsIHBheWxvYWQuc2NhbGUsIGNjKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBpZiAoIWV4aXN0ZWQgJiYgc3BlYy5hY3Rpb24gPT09ICd0cmFuc2Zvcm0nKSB7XHJcbiAgICAgICAgICAgICAgICBub2RlLm5hbWUgKz0gJyDCtyBUcmFuc2Zvcm0nO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGNvbXBsZXRlZE5vZGVzICs9IDE7XHJcbiAgICAgICAgICAgIGVtaXRTY2VuZVByb2dyZXNzKFxyXG4gICAgICAgICAgICAgICAgcGF5bG9hZCxcclxuICAgICAgICAgICAgICAgIGNvbXBsZXRlZE5vZGVzIC8gdG90YWxOb2RlcyxcclxuICAgICAgICAgICAgICAgIGDmnoTlu7roioLngrkgJHtjb21wbGV0ZWROb2Rlc30vJHt0b3RhbE5vZGVzfSDCtyAke3NwZWMubmFtZX1gLFxyXG4gICAgICAgICAgICApO1xyXG4gICAgICAgICAgICByZXR1cm4gbm9kZTtcclxuICAgICAgICB9O1xyXG5cclxuICAgICAgICB0cnkge1xyXG4gICAgICAgICAgICBmb3IgKGNvbnN0IHJvb3Qgb2Ygcm9vdHMpIHtcclxuICAgICAgICAgICAgICAgIGNvbnN0IGJ1aWx0ID0gYXdhaXQgYnVpbGQocm9vdCwgZGlyZWN0Um9vdCA/IHBhcmVudCA6IGltcG9ydFJvb3QsIGRpcmVjdFJvb3QgPyBpbXBvcnRSb290IDogdW5kZWZpbmVkKTtcclxuICAgICAgICAgICAgICAgIGlmIChkaXJlY3RSb290KSBpbXBvcnRSb290ID0gYnVpbHQ7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgaWYgKHBheWxvYWQudXBkYXRlRXhpc3RpbmcgJiYgIXByZWZhYkNvbnRleHQpIHtcclxuICAgICAgICAgICAgICAgIHJlbW92ZUNvbGxhcHNlZE1hcHBlZERlc2NlbmRhbnRzKFxyXG4gICAgICAgICAgICAgICAgICAgIGltcG9ydFJvb3QsXHJcbiAgICAgICAgICAgICAgICAgICAgcGF5bG9hZC5leGlzdGluZ01hcCxcclxuICAgICAgICAgICAgICAgICAgICBub2RlTWFwLFxyXG4gICAgICAgICAgICAgICAgICAgIHJvb3RzLFxyXG4gICAgICAgICAgICAgICAgICAgIGNjLFxyXG4gICAgICAgICAgICAgICAgKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBpZiAoZGlyZWN0Um9vdCkge1xyXG4gICAgICAgICAgICAgICAgbm9kZU1hcC5fX3Jvb3RfXyA9IGltcG9ydFJvb3QudXVpZDtcclxuICAgICAgICAgICAgICAgIGlmIChwYXlsb2FkLmNlbnRlckluQ2FudmFzICYmIGNhbnZhcykge1xyXG4gICAgICAgICAgICAgICAgICAgIGNlbnRlckluQ2FudmFzKGltcG9ydFJvb3QsIGNhbnZhcywgcm9vdHNbMF0sIHBheWxvYWQuc2NhbGUsIGNjKTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBjb25zdCByZXRhaW5lZFV1aWRzID0gbmV3IFNldChPYmplY3QudmFsdWVzKG5vZGVNYXApKTtcclxuICAgICAgICAgICAgY29uc3Qgc3RhbGVUcmFuc2l0aW9uVXVpZHMgPSBuZXcgU2V0KFxyXG4gICAgICAgICAgICAgICAgT2JqZWN0LmVudHJpZXMocGF5bG9hZC5leGlzdGluZ01hcClcclxuICAgICAgICAgICAgICAgICAgICAuZmlsdGVyKChbZmlnbWFJZCwgdXVpZF0pID0+IGZpZ21hSWQgIT09ICdfX3Jvb3RfXycgJiYgIXJldGFpbmVkVXVpZHMuaGFzKHV1aWQpKVxyXG4gICAgICAgICAgICAgICAgICAgIC5tYXAoKFssIHV1aWRdKSA9PiB1dWlkKSxcclxuICAgICAgICAgICAgKTtcclxuICAgICAgICAgICAgaWYgKCFwcmVmYWJDb250ZXh0ICYmIGxlZ2FjeVdyYXBwZXIgJiYgbGVnYWN5V3JhcHBlciAhPT0gaW1wb3J0Um9vdCAmJiBsZWdhY3lXcmFwcGVyLnBhcmVudCkge1xyXG4gICAgICAgICAgICAgICAgcmVtb3ZlTWFwcGVkTm9kZVRyZWUobGVnYWN5V3JhcHBlciwgcGFyZW50LCBzdGFsZVRyYW5zaXRpb25VdWlkcywgY2MpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGlmICghcHJlZmFiQ29udGV4dCAmJiBwcmV2aW91c0RpcmVjdFJvb3RcclxuICAgICAgICAgICAgICAgICYmIHByZXZpb3VzRGlyZWN0Um9vdCAhPT0gaW1wb3J0Um9vdFxyXG4gICAgICAgICAgICAgICAgJiYgIXJldGFpbmVkVXVpZHMuaGFzKHByZXZpb3VzRGlyZWN0Um9vdC51dWlkKVxyXG4gICAgICAgICAgICAgICAgJiYgcHJldmlvdXNEaXJlY3RSb290LnBhcmVudCkge1xyXG4gICAgICAgICAgICAgICAgcmVtb3ZlTWFwcGVkTm9kZVRyZWUoXHJcbiAgICAgICAgICAgICAgICAgICAgcHJldmlvdXNEaXJlY3RSb290LFxyXG4gICAgICAgICAgICAgICAgICAgIGRpcmVjdFJvb3QgPyBwYXJlbnQgOiBpbXBvcnRSb290LFxyXG4gICAgICAgICAgICAgICAgICAgIHN0YWxlVHJhbnNpdGlvblV1aWRzLFxyXG4gICAgICAgICAgICAgICAgICAgIGNjLFxyXG4gICAgICAgICAgICAgICAgKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBpZiAoIXByZWZhYkNvbnRleHQpIHtcclxuICAgICAgICAgICAgICAgIGZvciAoY29uc3Qgc3RhbGUgb2YgcmVwbGFjZWRTY2VuZU5vZGVzKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgaWYgKHN0YWxlLnBhcmVudCAmJiAhcmV0YWluZWRVdWlkcy5oYXMoc3RhbGUudXVpZCkpIHtcclxuICAgICAgICAgICAgICAgICAgICAgICAgcmVtb3ZlTWFwcGVkTm9kZVRyZWUoc3RhbGUsIHN0YWxlLnBhcmVudCwgc3RhbGVUcmFuc2l0aW9uVXVpZHMsIGNjKTtcclxuICAgICAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICBmb3IgKGNvbnN0IHV1aWQgb2Ygc3RhbGVUcmFuc2l0aW9uVXVpZHMpIHtcclxuICAgICAgICAgICAgICAgICAgICBjb25zdCBzdGFsZSA9IGZpbmRCeVV1aWQoaW1wb3J0Um9vdCwgdXVpZCk7XHJcbiAgICAgICAgICAgICAgICAgICAgaWYgKCFzdGFsZSB8fCAoIW5hdGl2ZVByZWZhYklkZW50aXR5KHN0YWxlKSAmJiAhb3duZWRQcmVmYWJBdHRhY2htZW50KHN0YWxlKSkgfHwgIXN0YWxlLnBhcmVudCkgY29udGludWU7XHJcbiAgICAgICAgICAgICAgICAgICAgaWYgKCFuYXRpdmVQcmVmYWJJZGVudGl0eShzdGFsZSkgJiYgbm9kZUNvbXBvbmVudHMoc3RhbGUpLnNvbWUoKGNvbXBvbmVudCkgPT5cclxuICAgICAgICAgICAgICAgICAgICAgICAgIVtVSVRyYW5zZm9ybSwgLi4uZ2VuZXJhdGVkQ2xhc3Nlc10uaW5jbHVkZXMoY29tcG9uZW50LmNvbnN0cnVjdG9yKSkpIHtcclxuICAgICAgICAgICAgICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKGDlvoXliKDpmaTnmoQgUHJlZmFiIOWuueWZqOKAnCR7c3RhbGUubmFtZX3igJ3lkKvmnInmiYvlt6Xnu4Tku7bvvIzlt7LlgZzmraLlkIzmraXjgIJgKTtcclxuICAgICAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICAgICAgcmVtb3ZlTWFwcGVkTm9kZVRyZWUoc3RhbGUsIHN0YWxlLnBhcmVudCwgc3RhbGVUcmFuc2l0aW9uVXVpZHMsIGNjKTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIG1lcmdlUHJlc2VydmVkTWFwcGluZ3MoaW1wb3J0Um9vdCwgcGF5bG9hZC5leGlzdGluZ01hcCwgbm9kZU1hcCwgZW1wdHlOb2RlVXVpZHMpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgfSBjYXRjaCAoZXJyb3IpIHtcclxuICAgICAgICAgICAgaWYgKCFyZXVzZWRJbXBvcnRSb290ICYmIGltcG9ydFJvb3QpIHtcclxuICAgICAgICAgICAgICAgIHNhbHZhZ2VFeGlzdGluZ01hcHBlZE5vZGVzKFxyXG4gICAgICAgICAgICAgICAgICAgIGltcG9ydFJvb3QsXHJcbiAgICAgICAgICAgICAgICAgICAgcGFyZW50LFxyXG4gICAgICAgICAgICAgICAgICAgIG5ldyBTZXQoT2JqZWN0LnZhbHVlcyhwYXlsb2FkLmV4aXN0aW5nTWFwKSksXHJcbiAgICAgICAgICAgICAgICApO1xyXG4gICAgICAgICAgICAgICAgaW1wb3J0Um9vdC5yZW1vdmVGcm9tUGFyZW50KCk7XHJcbiAgICAgICAgICAgICAgICBpbXBvcnRSb290LmRlc3Ryb3koKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICB0aHJvdyBlcnJvcjtcclxuICAgICAgICB9XHJcbiAgICAgICAgbGV0IHByZWZhYlN5bmM6IFByZWZhYlNjZW5lU3luY0NhcHR1cmUgfCB1bmRlZmluZWQ7XHJcbiAgICAgICAgaWYgKHByZWZhYkNvbnRleHQpIHtcclxuICAgICAgICAgICAgY29uc3QgcmV0YWluZWROb2RlRmlsZUlkcyA9IG5ldyBTZXQ8c3RyaW5nPigpO1xyXG4gICAgICAgICAgICBmb3IgKGNvbnN0IFtmaWdtYUlkLCB1dWlkXSBvZiBPYmplY3QuZW50cmllcyhub2RlTWFwKSkge1xyXG4gICAgICAgICAgICAgICAgaWYgKGZpZ21hSWQgPT09ICdfX3Jvb3RfXycpIHtcclxuICAgICAgICAgICAgICAgICAgICBjb250aW51ZTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIGNvbnN0IG5vZGUgPSBmaW5kQnlVdWlkKGltcG9ydFJvb3QsIHV1aWQpO1xyXG4gICAgICAgICAgICAgICAgaWYgKCFub2RlKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKGDml6Dms5XlrprkvY3lr7zlhaXlkI7nmoToioLngrnvvJoke2ZpZ21hSWR9YCk7XHJcbiAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICBpZiAoZGlyZWN0UHJlZmFiTm9kZXMuaGFzKG5vZGUpKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgY29uc3QgaWRlbnRpdHkgPSBuYXRpdmVQcmVmYWJJZGVudGl0eShub2RlKTtcclxuICAgICAgICAgICAgICAgICAgICBpZiAoIWlkZW50aXR5KSB0aHJvdyBuZXcgRXJyb3IoJ+WFrOWFsSBMaXN0IOmihOWItuS9k+eahOWOn+eUn+mTvuaOpeW3suS4ouWkse+8jOW3suWBnOatouWQjOatpeOAgicpO1xyXG4gICAgICAgICAgICAgICAgICAgIHJldGFpbmVkTm9kZUZpbGVJZHMuYWRkKGlkZW50aXR5Lmluc3RhbmNlRmlsZUlkKTtcclxuICAgICAgICAgICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgICAgICAgICAgcmV0YWluZWROb2RlRmlsZUlkcy5hZGQoZW5zdXJlTm9kZVByZWZhYkluZm8obm9kZSwgaW1wb3J0Um9vdCwgY2MpKTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICByZW1vdmVTdGFsZVByZWZhYk5vZGVzKFxyXG4gICAgICAgICAgICAgICAgaW1wb3J0Um9vdCxcclxuICAgICAgICAgICAgICAgIG5ldyBTZXQocHJlZmFiQ29udGV4dC5tYW5hZ2VkTm9kZUZpbGVJZHMpLFxyXG4gICAgICAgICAgICAgICAgcHJldmlvdXNNYW5hZ2VkSGVscGVycyxcclxuICAgICAgICAgICAgICAgIHByZXZpb3VzTWFuYWdlZENvbXBvbmVudHMsXHJcbiAgICAgICAgICAgICAgICByZXRhaW5lZE5vZGVGaWxlSWRzLFxyXG4gICAgICAgICAgICAgICAgZGlyZWN0UHJlZmFiTm9kZXMsXHJcbiAgICAgICAgICAgICk7XHJcbiAgICAgICAgICAgIHJlZnJlc2hQcmVmYWJMYXlvdXRzKHJvb3RzLCBpbXBvcnRSb290LCBub2RlTWFwLCBwYXlsb2FkLnNjYWxlLCBjYyk7XHJcbiAgICAgICAgICAgIHByZWZhYlN5bmMgPSBjYXB0dXJlUHJlZmFiU3luYyhcclxuICAgICAgICAgICAgICAgIGltcG9ydFJvb3QsXHJcbiAgICAgICAgICAgICAgICBub2RlTWFwLFxyXG4gICAgICAgICAgICAgICAgcHJlZmFiQ29udGV4dCxcclxuICAgICAgICAgICAgICAgIHByZWV4aXN0aW5nUHJlZmFiTm9kZVV1aWRzLFxyXG4gICAgICAgICAgICAgICAgcHJlZXhpc3RpbmdQcmVmYWJDb21wb25lbnRzLFxyXG4gICAgICAgICAgICAgICAgW1VJVHJhbnNmb3JtLCAuLi5nZW5lcmF0ZWRDbGFzc2VzXSxcclxuICAgICAgICAgICAgICAgIGNjLFxyXG4gICAgICAgICAgICAgICAgZGlyZWN0UHJlZmFiTm9kZXMsXHJcbiAgICAgICAgICAgICk7XHJcbiAgICAgICAgICAgIGlmIChub2RlUHJlZmFiRmlsZUlkKGltcG9ydFJvb3QpICE9PSBwcmVmYWJDb250ZXh0LnJvb3RGaWxlSWQpIHtcclxuICAgICAgICAgICAgICAgIHRocm93IG5ldyBFcnJvcignUHJlZmFiIOagueiKgueCuSBmaWxlSWQg5Zyo5ZCM5q2l6L+H56iL5Lit5Y+R55Sf5Y+Y5YyW77yM5bey5ouS57ud5L+d5a2Y44CCJyk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICB9XHJcbiAgICAgICAgcmV0dXJuIHtcclxuICAgICAgICAgICAgcmV2aWV3QmVmb3JlLFxyXG4gICAgICAgICAgICByZXZpZXdBZnRlcjogcGF5bG9hZC5yZXZpZXdJZCA/IHJlZ2lzdGVyU2NlbmVSZXZpZXcocGF5bG9hZC5yZXZpZXdJZCwgaW1wb3J0Um9vdCwgY2MsIG5vZGVNYXAsXHJcbiAgICAgICAgICAgICAgICBwcmVmYWJTeW5jPy5tYW5hZ2VkQ29tcG9uZW50RmlsZUlkcyA/PyByZXZpZXdNYW5hZ2VkQ29tcG9uZW50SWRzKGltcG9ydFJvb3QsIG5vZGVNYXAsXHJcbiAgICAgICAgICAgICAgICAgICAgW1VJVHJhbnNmb3JtLCAuLi5nZW5lcmF0ZWRDbGFzc2VzXSksIHByZWZhYkNvbnRleHRcclxuICAgICAgICAgICAgICAgICAgICA/IHsgdGFyZ2V0VXVpZDogcHJlZmFiQ29udGV4dC5wcmVmYWJVdWlkLCBtb2RlOiAncHJlZmFiJyB9IDogdW5kZWZpbmVkKSA6IHVuZGVmaW5lZCxcclxuICAgICAgICAgICAgcm9vdFV1aWQ6IGltcG9ydFJvb3QudXVpZCxcclxuICAgICAgICAgICAgbm9kZU1hcCxcclxuICAgICAgICAgICAgY3JlYXRlZCxcclxuICAgICAgICAgICAgdXBkYXRlZCxcclxuICAgICAgICAgICAgdGVtcG9yYXJ5Um9vdDogIXByZWZhYkNvbnRleHQgJiYgZGlyZWN0Um9vdCAmJiAhcmV1c2VkSW1wb3J0Um9vdCxcclxuICAgICAgICAgICAgcHJlZmFiU3luYyxcclxuICAgICAgICAgICAgLi4uKHByZWZhYldhcm5pbmdzLnNpemUgPyB7IHdhcm5pbmdzOiBbLi4ucHJlZmFiV2FybmluZ3NdIH0gOiB7fSksXHJcbiAgICAgICAgfTtcclxuICAgIH0sXHJcblxyXG4gICAgcmVtb3ZlSW1wb3J0ZWROb2RlKHBheWxvYWQ6IHsgcm9vdFV1aWQ6IHN0cmluZyB9KTogYm9vbGVhbiB7XHJcbiAgICAgICAgY29uc3QgY2MgPSByZXF1aXJlKCdjYycpIGFzIGFueTtcclxuICAgICAgICBjb25zdCBzY2VuZSA9IGNjLmRpcmVjdG9yLmdldFNjZW5lKCk7XHJcbiAgICAgICAgY29uc3Qgbm9kZSA9IHNjZW5lID8gZmluZEJ5VXVpZChzY2VuZSwgcGF5bG9hZC5yb290VXVpZCkgOiBudWxsO1xyXG4gICAgICAgIGlmICghbm9kZSkge1xyXG4gICAgICAgICAgICByZXR1cm4gZmFsc2U7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIC8vIFN0b3AgcmVuZGVyaW5nIGltbWVkaWF0ZWx5LiBDb2NvcyBkZXN0cm95cyBub2RlcyBhdCB0aGUgZW5kIG9mIHRoZVxyXG4gICAgICAgIC8vIGZyYW1lLCBzbyByZW1vdmluZyB0aGUgcGFyZW50IGFsb25lIGNhbiBsZWF2ZSBhIG9uZS1mcmFtZSBnaG9zdC5cclxuICAgICAgICBub2RlLmFjdGl2ZSA9IGZhbHNlO1xyXG4gICAgICAgIG5vZGUucmVtb3ZlRnJvbVBhcmVudCgpO1xyXG4gICAgICAgIG5vZGUuZGVzdHJveSgpO1xyXG4gICAgICAgIHJldHVybiB0cnVlO1xyXG4gICAgfSxcclxufTtcclxuIl19