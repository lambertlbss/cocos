import { join } from 'path';
import {
    isTerminalAction,
    kindForImportAction,
    normalizeImportAction,
    prefabUsesFigmaSize,
} from './import-actions';
import type {
    FigmaColor,
    FigmaPaint,
    PrefabEditingState,
    PrefabSceneSyncCapture,
    PrefabSceneSyncContext,
    Rect,
    SceneNodeSpec,
} from './types';
import { sanitizeNodeName } from './node-name';
import { shouldGenerateMask, setMaskShapeSafely } from './mask-policy';
import type { MaskTarget } from './mask-policy';
import { captureReviewScene, registerSceneReview, reviewManagedComponentIds,
    prepareReviewRemoval, finishReviewRemoval, refreshReviewAfter } from './import-review-scene';
import type { ReviewScene } from './import-review-model';
import { planPrefabScale, type PrefabSourceGeometry } from './importer/prefab-scale';
import { applyCommonListSpacing } from './importer/common-list-spacing';
import { configurePrefabAttachment, createLinkedPrefabInstance, isInsideNestedPrefab, nativePrefabIdentity,
    ownedPrefabAttachment, rememberPrefabAttachment, removeOwnedPrefabAttachment } from './prefab-instance';
import { normalizeCocosUuid } from './roundtrip/uuid';
import { editLivePrefab, type LiveEdit } from './optimization/scene';

module.paths.push(join(Editor.App.path, 'node_modules'));

interface SceneImportPayload {
    reviewId?: string;
    packageName: string;
    fileKey: string;
    rootName: string;
    rootFrame: Rect;
    scale: number;
    updateExisting: boolean;
    existingMap: Record<string, string>;
    prefabUrl?: string;
    centerInCanvas?: boolean;
    prefabContext?: PrefabSceneSyncContext;
    roots: SceneNodeSpec[];
}

interface SceneImportResult {
    warnings?: string[];
    reviewBefore?: ReviewScene;
    reviewAfter?: ReviewScene;
    rootUuid: string;
    nodeMap: Record<string, string>;
    created: number;
    updated: number;
    temporaryRoot?: boolean;
    prefabSync?: PrefabSceneSyncCapture;
}

const BACKGROUND_NODE_NAME = '__FigmaBackground';
const TILED_MASK_NODE_NAME = '__FigmaTiledMask';
const TILED_SPRITE_NODE_NAME = '__FigmaTiledSprite';
const OVERFLOW_SPRITE_NODE_NAME = '__FigmaOverflowVisual';
// Scene-only updates have no persisted Prefab ownership snapshot. Keep exact
// component identities for this session; unknown/legacy masks fail closed.
const sessionMaskComponents = new WeakSet<object>();
const RASTER_VECTOR_TYPES = new Set([
    'VECTOR',
    'BOOLEAN_OPERATION',
    'STAR',
    'LINE',
    'REGULAR_POLYGON',
]);

function cleanName(input: string): string {
    return sanitizeNodeName(input) ?? 'Figma Node';
}

function toColor(Color: any, value: FigmaColor | undefined, opacity = 1): any {
    const source = value ?? { r: 0, g: 0, b: 0, a: 1 };
    return new Color(
        Math.round(Math.max(0, Math.min(1, source.r)) * 255),
        Math.round(Math.max(0, Math.min(1, source.g)) * 255),
        Math.round(Math.max(0, Math.min(1, source.b)) * 255),
        Math.round(Math.max(0, Math.min(1, (source.a ?? 1) * opacity)) * 255),
    );
}

function findByUuid(root: any, uuid: string): any | null {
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

function nodePrefabFileId(node: any): string | undefined {
    const value = node?._prefab?.fileId;
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function componentPrefabFileId(component: any): string | undefined {
    const value = component?.__prefab?.fileId;
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function walkNodes(root: any, visit: (node: any) => void): void {
    visit(root);
    for (const child of root.children ?? []) {
        walkNodes(child, visit);
    }
}

function prefabAssetUuid(node: any): string | undefined {
    const asset = node?._prefab?.asset;
    const value = asset?._uuid ?? asset?.uuid;
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function prefabFileIdIndex(root: any, expectedPrefabUuid?: string, directNodes?: ReadonlySet<any>): Map<string, any> {
    const result = new Map<string, any>();
    const componentFileIds = new Set<string>();
    walkNodes(root, (node) => {
        if (directNodes?.has(node)) {
            const identity = nativePrefabIdentity(node);
            if (!identity || result.has(identity.instanceFileId) || isInsideNestedPrefab(node.parent, root)) {
                throw new Error('公共 List 预制体的实例身份已失效或重复，已停止同步。');
            }
            result.set(identity.instanceFileId, node);
            return;
        }
        const prefabRoot = node?._prefab?.root;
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
        for (const component of node.components ?? node._components ?? []) {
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

function prefabEditingState(
    expectedUuid: string,
    expectedRootFileId?: string,
): PrefabEditingState {
    const cceApi = (globalThis as any).cce;
    const mode = String(cceApi?.SceneFacadeManager?.queryMode?.() ?? '');
    const currentUuid = String(cceApi?.SceneFacadeManager?.queryCurrentSceneUuid?.() ?? '');
    const root = cceApi?.Scene?.rootNode ?? null;
    const rootFileId = nodePrefabFileId(root);
    let reason = '';
    if (mode !== 'prefab') {
        reason = `当前编辑模式为 ${mode || 'unknown'}，尚未进入 Prefab`;
    } else if (currentUuid !== expectedUuid) {
        reason = `当前资源 UUID 与目标 Prefab 不一致`;
    } else if (!root) {
        reason = 'Prefab 根节点尚未就绪';
    } else if (expectedRootFileId && rootFileId !== expectedRootFileId) {
        reason = 'Prefab 根节点 fileId 与来源记录不一致';
    }
    return {
        ready: !reason,
        mode,
        currentUuid,
        rootUuid: root?.uuid,
        rootFileId,
        reason: reason || undefined,
    };
}

function generatePrefabFileId(): string {
    const generated = (globalThis as any).Editor?.Utils?.UUID?.generate?.(true);
    if (typeof generated === 'string' && generated.length > 0) {
        return generated;
    }
    // Unit-test/headless fallback. The real Creator scene process always uses
    // Editor.Utils.UUID.generate(true), so production IDs follow Creator's own format.
    return `figma${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`;
}

function ensureNodePrefabInfo(node: any, prefabRoot: any, cc: any): string {
    let fileId = nodePrefabFileId(node);
    if (fileId) {
        return fileId;
    }
    const cceApi = (globalThis as any).cce;
    cceApi?.Prefab?.onAddNode?.(node);
    fileId = nodePrefabFileId(node);
    if (fileId) {
        return fileId;
    }
    const PrefabInfo = cc.Prefab?._utils?.PrefabInfo ?? cc.PrefabInfo;
    if (!PrefabInfo) {
        throw new Error('Cocos 3.8.7 PrefabInfo API 不可用，无法为新节点生成稳定 fileId。');
    }
    const info = new PrefabInfo();
    info.root = prefabRoot;
    info.asset = prefabRoot?._prefab?.asset ?? null;
    info.fileId = generatePrefabFileId();
    info.instance = null;
    info.targetOverrides = null;
    node._prefab = info;
    return info.fileId;
}

function ensureComponentPrefabInfo(component: any, cc: any): string {
    let fileId = componentPrefabFileId(component);
    if (fileId) {
        return fileId;
    }
    const cceApi = (globalThis as any).cce;
    cceApi?.Prefab?.onAddComponent?.(component);
    fileId = componentPrefabFileId(component);
    if (fileId) {
        return fileId;
    }
    const CompPrefabInfo = cc.Prefab?._utils?.CompPrefabInfo ?? cc.CompPrefabInfo;
    if (!CompPrefabInfo) {
        throw new Error('Cocos 3.8.7 CompPrefabInfo API 不可用，无法为新组件生成稳定 fileId。');
    }
    const info = new CompPrefabInfo();
    info.fileId = generatePrefabFileId();
    component.__prefab = info;
    return info.fileId;
}

function setParentKeepingWorld(node: any, parent: any): void {
    if (typeof node.setParent === 'function') {
        node.setParent(parent, true);
    } else {
        node.parent = parent;
    }
}

function isGeneratedHelperNode(child: any, parent: any, cc: any): boolean {
    if (nativePrefabIdentity(child)) return false;
    if (child.name === BACKGROUND_NODE_NAME
        || child.name === TILED_MASK_NODE_NAME
        || child.name === TILED_SPRITE_NODE_NAME
        || child.name === OVERFLOW_SPRITE_NODE_NAME
        || child.name === '__FigmaContent') {
        return true;
    }
    if (child.name === 'view' && parent.getComponent?.(cc.ScrollView)) {
        return true;
    }
    return child.name === 'content'
        && parent.name === 'view'
        && parent.parent?.getComponent?.(cc.ScrollView);
}

function removeMappedNodeTree(
    node: any,
    survivorParent: any,
    staleUuids: Set<string>,
    cc: any,
): number {
    let removed = 1;
    if (!nativePrefabIdentity(node)) {
        removeOwnedPrefabAttachment(node);
        for (const child of [...node.children]) {
            if (staleUuids.has(child.uuid) || isGeneratedHelperNode(child, node, cc)) {
                removed += removeMappedNodeTree(child, survivorParent, staleUuids, cc);
            } else if (survivorParent) {
                setParentKeepingWorld(child, survivorParent);
            }
        }
    }
    node.active = false;
    node.removeFromParent();
    node.destroy();
    return removed;
}

function normalizeSceneSpec(spec: SceneNodeSpec): SceneNodeSpec {
    const action = normalizeImportAction(spec.action as unknown);
    const kind = kindForImportAction(spec.kind, action);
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
        children: spec.prefab || isTerminalAction(action) || spec.flattenBoundary === true
            ? []
            : children.map((child) => normalizeSceneSpec(child)),
    };
}

function figmaIdsForSpec(spec: SceneNodeSpec): string[] {
    const ids = [spec.figmaId, ...(spec.aliasFigmaIds ?? [])]
        .filter((id): id is string => typeof id === 'string' && id.length > 0 && id !== '__root__');
    return [...new Set(ids)];
}

function aliasFigmaIdsForSpec(spec: SceneNodeSpec): string[] {
    return figmaIdsForSpec(spec).filter((figmaId) => figmaId !== spec.figmaId);
}

function existingUuidForSpec(
    existingMap: Record<string, string>,
    spec: SceneNodeSpec,
): string | undefined {
    for (const figmaId of figmaIdsForSpec(spec)) {
        const uuid = existingMap[figmaId];
        if (uuid) {
            return uuid;
        }
    }
    return undefined;
}

function flattensDescendants(spec: SceneNodeSpec): boolean {
    if (spec.prefab) return true;
    if (typeof spec.flattenBoundary === 'boolean') {
        return spec.flattenBoundary;
    }
    // Backward compatibility for SceneSpecs persisted by importer versions
    // before flattenBoundary was introduced. New plans always set the flag so
    // folded Labels and other promoted visuals use the same cleanup semantics.
    return spec.action === 'render'
        || (spec.action === 'generate' && Boolean(spec.sprite) && spec.children.length === 0);
}

function removeCollapsedMappedDescendants(
    importRoot: any,
    existingMap: Record<string, string>,
    currentMap: Record<string, string>,
    specs: SceneNodeSpec[],
    cc: any,
): number {
    const retainedUuids = new Set(Object.values(currentMap));
    const boundarySpecs: Array<{
        figmaId: string;
        removesAllMappedDescendants: boolean;
        aliasFigmaIds: Set<string>;
        protectManualComponents: boolean;
    }> = [];
    const collectBoundaries = (nodes: SceneNodeSpec[]) => {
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
        .filter((boundary): boundary is typeof boundary & { node: any } => Boolean(boundary.node));
    if (!boundaries.length) {
        return 0;
    }
    const staleNodes = new Map<string, any>();
    const guardedStaleNodes = new Set<any>();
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
                if (boundary.protectManualComponents) guardedStaleNodes.add(node);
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
        if (nativePrefabIdentity(node)) continue;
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

function mergePreservedMappings(
    importRoot: any,
    existingMap: Record<string, string>,
    currentMap: Record<string, string>,
    emptyNodeUuids: ReadonlySet<string>,
): void {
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

function salvageExistingMappedNodes(
    container: any,
    survivorParent: any,
    existingUuids: Set<string>,
): void {
    for (const child of [...container.children]) {
        if (existingUuids.has(child.uuid)) {
            setParentKeepingWorld(child, survivorParent);
        } else {
            salvageExistingMappedNodes(child, survivorParent, existingUuids);
        }
    }
}

function findCanvas(root: any, Canvas: any): any | null {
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

function removeGeneratedComponents(
    node: any,
    classes: any[],
    preserved: Set<any>,
    deferredClasses: any[],
    removableFileIds?: Set<string>,
    waitForAll = false,
): boolean {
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
                        throw new Error(
                            `节点“${node.name}”上的 ${type.name} 不是 Figma Importer 创建的，已停止更新以保护手工内容。`,
                        );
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

async function removeObsoleteLabelOutline(node: any, cc: any): Promise<void> {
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

function desiredGeneratedComponents(spec: SceneNodeSpec, cc: any, node: any, text?: TextPlacement): Set<any> {
    const desired = new Set<any>();
    if (spec.action === 'render' || spec.sprite) {
        if (!usesTiledSpriteHelper(spec) && !usesOverflowSpriteHelper(spec)) {
            desired.add(cc.Sprite);
        }
    } else if (text) {
        desired.add(text.rich ? cc.RichText : cc.Label);
    }
    const layoutMode = spec.layout?.mode;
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

function waitForDeferredComponentRemoval(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

interface PrefabOwnershipGuard {
    previousHelperFileIds: Set<string>;
    previousComponentFileIds: Set<string>;
    preexistingNodeUuids: Set<string>;
    preexistingComponents: Set<any>;
}

function isOwnedHelperNode(node: any, guard: PrefabOwnershipGuard): boolean {
    const fileId = nodePrefabFileId(node);
    return !guard.preexistingNodeUuids.has(node.uuid)
        || Boolean(fileId && guard.previousHelperFileIds.has(fileId));
}

function assertOwnedGeneratedComponent(
    component: any,
    guard: PrefabOwnershipGuard,
    ownerName: string,
): void {
    if (!component || !guard.preexistingComponents.has(component)) {
        return;
    }
    const fileId = componentPrefabFileId(component);
    if (!fileId || !guard.previousComponentFileIds.has(fileId)) {
        throw new Error(
            `节点“${ownerName}”上的 ${component.constructor?.name ?? 'Component'} 不是 Figma Importer 创建的，已停止更新。`,
        );
    }
}

function assertOwnedHelperNode(node: any, guard: PrefabOwnershipGuard): void {
    if (!isOwnedHelperNode(node, guard)) {
        throw new Error(`辅助节点“${node.name}”不是 Figma Importer 创建的，已停止更新。`);
    }
    for (const component of nodeComponents(node)) {
        assertOwnedGeneratedComponent(component, guard, node.name);
    }
}

function assertOwnedHelperSubtree(node: any, guard: PrefabOwnershipGuard): void {
    assertOwnedHelperNode(node, guard);
    for (const child of node.children ?? []) {
        if (isOwnedHelperNode(child, guard)) {
            assertOwnedHelperSubtree(child, guard);
        }
    }
}

function destroyOwnedHelperSubtree(
    helper: any,
    survivor: any,
    guard?: PrefabOwnershipGuard,
): void {
    if (guard) {
        assertOwnedHelperSubtree(helper, guard);
    }
    const remove = (node: any) => {
        for (const child of [...node.children]) {
            if (guard && isOwnedHelperNode(child, guard)) {
                remove(child);
            } else {
                setParentKeepingWorld(child, survivor);
            }
        }
        node.removeFromParent();
        node.destroy();
    };
    remove(helper);
}

function removeGeneratedBackground(node: any, guard?: PrefabOwnershipGuard): void {
    const background = node.getChildByName(BACKGROUND_NODE_NAME);
    if (!background || nativePrefabIdentity(background)) {
        return;
    }
    destroyOwnedHelperSubtree(background, node, guard);
}

function destroyGeneratedTiledSprite(
    tiledSprite: any,
    survivor: any,
    guard?: PrefabOwnershipGuard,
): void {
    destroyOwnedHelperSubtree(tiledSprite, survivor, guard);
}

function removeGeneratedTiledNodes(node: any, guard?: PrefabOwnershipGuard): void {
    const tiledMask = node.getChildByName(TILED_MASK_NODE_NAME);
    if (tiledMask && !nativePrefabIdentity(tiledMask)) {
        destroyOwnedHelperSubtree(tiledMask, node, guard);
    }
    const tiledSprite = node.getChildByName(TILED_SPRITE_NODE_NAME);
    if (tiledSprite && !nativePrefabIdentity(tiledSprite)) {
        destroyGeneratedTiledSprite(tiledSprite, node, guard);
    }
}

function removeGeneratedOverflowVisual(node: any, guard?: PrefabOwnershipGuard): void {
    const helper = node.getChildByName(OVERFLOW_SPRITE_NODE_NAME);
    if (helper && !nativePrefabIdentity(helper)) {
        destroyOwnedHelperSubtree(helper, node, guard);
    }
}

function legacyScrollViewport(node: any, cc: any): any {
    const scroll = node.getComponent(cc.ScrollView);
    if (!scroll) return null;
    // A renamed viewport is still addressable through ScrollView.content.
    // The caller checks ownership of the viewport and content before mutation.
    const linked = scroll.content?.parent;
    return linked?.parent === node ? linked : node.getChildByName('view');
}

function assertPrefabHelpersOwned(node: any, cc: any, guard: PrefabOwnershipGuard): void {
    const view = legacyScrollViewport(node, cc);
    for (const helper of node.children) {
        if (helper !== view && !isGeneratedHelperNode(helper, node, cc)) continue;
        assertOwnedHelperSubtree(helper, guard);
        if (helper === view) {
            const content = helper.getChildByName('content');
            if (content) assertOwnedHelperNode(content, guard);
            const linked = node.getComponent(cc.ScrollView).content;
            if (linked && linked !== content) assertOwnedHelperNode(linked, guard);
        }
        if (helper.name === TILED_MASK_NODE_NAME) {
            const tiledSprite = helper.getChildByName(TILED_SPRITE_NODE_NAME);
            if (tiledSprite) assertOwnedHelperNode(tiledSprite, guard);
        }
    }
}

function removeLegacyScrollHelpers(
    node: any,
    cc: any,
    guard?: PrefabOwnershipGuard,
): void {
    // Only a Prefab sync record can prove ownership of retired scroll helpers.
    // The helper cleanup moves mapped and manual children to the ordinary node.
    if (!guard) return;
    const legacy = node.getChildByName('__FigmaContent');
    if (legacy && !nativePrefabIdentity(legacy)) {
        destroyOwnedHelperSubtree(legacy, node, guard);
    }
    const view = legacyScrollViewport(node, cc);
    if (view && !nativePrefabIdentity(view)) {
        destroyOwnedHelperSubtree(view, node, guard);
    }
}

function framePosition(
    frame: Rect,
    parentFrame: Rect | undefined,
    scale: number,
    parentTransform?: any,
): { x: number; y: number } {
    if (!parentFrame) {
        return { x: 0, y: 0 };
    }
    const parentAnchor = parentTransform?.anchorPoint ?? { x: 0, y: 1 };
    const parentSize = parentTransform?.contentSize ?? {};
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

function relativeTransformPosition(
    spec: SceneNodeSpec,
    scale: number,
    parentTransform?: any,
): { x: number; y: number } | undefined {
    if (spec.isRoot || !spec.intrinsicSize) return undefined;
    const matrix = spec.relativeTransform;
    const values = [
        matrix?.[0]?.[0], matrix?.[0]?.[1], matrix?.[0]?.[2],
        matrix?.[1]?.[0], matrix?.[1]?.[1], matrix?.[1]?.[2],
    ];
    if (!values.every((value) => typeof value === 'number' && Number.isFinite(value))) {
        return undefined;
    }
    const [m00, m01, tx, m10, m11, ty] = values as number[];
    const parentAnchor = parentTransform?.anchorPoint ?? { x: 0.5, y: 0.5 };
    const parentSize = parentTransform?.contentSize ?? {};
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

function importedDimension(value: number): number {
    return Math.round((value + Number.EPSILON) * 100) / 100;
}

function setImportedContentSize(transform: any, width: number, height: number): void {
    // Round only at the UITransform write boundary, after scale/layout math.
    // Do not lock sizes recalculated later by Label or other runtime components.
    transform?.setContentSize(importedDimension(width), importedDimension(height));
}

// Both coordinate paths resolve the original frame center. Move the pivot in
// parent space once, using the same local dimensions written to UITransform.
// A previous import or a font reflow must never become the new reference size.
function positionFromCenter(
    node: any, transform: any, center: { x: number; y: number },
    spec: SceneNodeSpec, scale: number, Vec3: any,
): void {
    const anchor = transform.anchorPoint;
    if (anchor && (anchor.x !== 0.5 || anchor.y !== 0.5)) {
        const size = spec.intrinsicSize ?? spec.frame;
        const x = importedDimension(Math.max(0, size.width * scale)) * (anchor.x - 0.5) * (node.scale?.x ?? 1);
        const y = importedDimension(Math.max(0, size.height * scale)) * (anchor.y - 0.5) * (node.scale?.y ?? 1);
        const radians = spec.rotation * Math.PI / 180;
        center.x += x * Math.cos(radians) - y * Math.sin(radians);
        center.y += x * Math.sin(radians) + y * Math.cos(radians);
    }
    node.setPosition(new Vec3(center.x, center.y, node.position?.z ?? 0));
}

function configureGeometry(node: any, spec: SceneNodeSpec, scale: number, cc: any, text?: TextPlacement): any {
    const { UITransform, Vec3 } = cc;
    const transform = node.getComponent(UITransform) ?? node.addComponent(UITransform);
    const keepAnchor = (spec.prefabFitToFrame && spec.prefab)
        || (spec.action === 'transform' && (node.getComponent(cc.Label) || node.getComponent(cc.RichText)));
    if (!keepAnchor) {
        if (text) transform.setAnchorPoint(TEXT_ANCHOR_X[text.horizontal], TEXT_ANCHOR_Y[text.vertical]);
        else transform.setAnchorPoint(0.5, 0.5);
    }
    const size = spec.intrinsicSize ?? spec.frame;
    setImportedContentSize(
        transform,
        Math.max(0, size.width * scale),
        Math.max(0, size.height * scale),
    );
    const parentTransform = node.parent?.getComponent(UITransform);
    const position = spec.isRoot
        ? { x: 0, y: 0 }
        : relativeTransformPosition(spec, scale, parentTransform)
            ?? framePosition(spec.frame, spec.parentFrame, scale, parentTransform);
    positionFromCenter(node, transform, position, spec, scale, Vec3);
    node.setRotationFromEuler(0, 0, spec.rotation);
    node.active = spec.visible;
    return transform;
}

function visiblePaint(paints: FigmaPaint[]): FigmaPaint | undefined {
    return paints.find((paint) => paint.visible !== false && (paint.opacity ?? 1) > 0);
}

function visibleSolidPaint(paints: FigmaPaint[]): FigmaPaint | undefined {
    return paints.find((paint) => paint.type === 'SOLID'
        && paint.visible !== false
        && (paint.opacity ?? 1) > 0
        && Boolean(paint.color)
        && (paint.color?.a ?? 1) > 0);
}

function firstTextFill(paints: FigmaPaint[]): FigmaPaint | undefined {
    // Figma's paint array is back-to-front: the panel's top fill is last.
    // Native text keeps the first usable solid in panel order, without mixing
    // stacked fills or changing the source order used by other renderers.
    return visibleSolidPaint([...paints].reverse());
}

function labelOutlineWidth(weight: number, scale: number): number {
    return Math.round((Math.max(1, weight * scale) + Number.EPSILON) * 100) / 100;
}

function normalizeLabelText(characters: string | undefined): string {
    return (characters ?? '')
        .replace(/\r\n/g, '\n')
        .replace(/[\r\u2028\u2029]/g, '\n');
}

const TEXT_ANCHOR_X = { LEFT: 0, CENTER: 0.5, RIGHT: 1 };
const TEXT_ANCHOR_Y = { TOP: 1, CENTER: 0.5, BOTTOM: 0 };

interface TextPlacement {
    rich: boolean;
    wrap: boolean;
    horizontal: keyof typeof TEXT_ANCHOR_X;
    vertical: keyof typeof TEXT_ANCHOR_Y;
}

/** Resolve alignment once for both the renderer and its UITransform. */
function textPlacement(spec: SceneNodeSpec): TextPlacement | undefined {
    if (spec.action !== 'generate' || spec.sprite || spec.prefab) return;
    const rich = spec.kind === 'richText';
    if (!rich && spec.kind !== 'label' && spec.figmaType !== 'TEXT') return;
    const { textAutoResize, textAlignHorizontal, textAlignVertical } = spec.textStyle ?? {};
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

function applyTextSize(component: { fontSize: number; lineHeight: number }, value: number | undefined): void {
    const fontSize = typeof value === 'number' && Number.isFinite(value) ? value : 16;
    // Round once to Figma's displayed size. Keep the full 1.5× result for fractional sizes.
    const hundredths = Math.round((fontSize + Number.EPSILON) * 100);
    component.fontSize = hundredths / 100;
    component.lineHeight = (hundredths * 1.5) / 100;
}

function configureLabel(node: any, spec: SceneNodeSpec, scale: number, cc: any, text: TextPlacement): void {
    const { Label } = cc;
    const label = node.getComponent(Label) ?? node.addComponent(Label);
    const style = spec.textStyle ?? {};
    const characters = normalizeLabelText(spec.characters);
    applyTextSize(label, style.fontSize);
    label.spacingX = (style.letterSpacing ?? 0) * scale;
    label.overflow = text.wrap ? Label.Overflow.RESIZE_HEIGHT : Label.Overflow.NONE;
    label.enableWrapText = text.wrap;
    label.horizontalAlign = Label.HorizontalAlign[text.horizontal];
    label.verticalAlign = Label.VerticalAlign[text.vertical];
    label.string = characters;
    label.enableOutline = false;
    label.color = toColor(cc.Color, { r: 1, g: 1, b: 1, a: 1 });
    const fill = firstTextFill(spec.fills);
    if (fill?.color) {
        label.color = toColor(cc.Color, fill.color, fill.opacity ?? 1);
    }
    const stroke = visiblePaint(spec.strokes);
    if (stroke?.color && spec.strokeWeight > 0) {
        label.enableOutline = true;
        label.outlineColor = toColor(cc.Color, stroke.color, stroke.opacity ?? 1);
        label.outlineWidth = labelOutlineWidth(spec.strokeWeight, scale);
    }
}

function configureRichText(node: any, spec: SceneNodeSpec, scale: number, cc: any, text: TextPlacement): void {
    const { RichText } = cc;
    const richText = node.getComponent(RichText) ?? node.addComponent(RichText);
    const style = spec.textStyle ?? {};
    richText.string = normalizeLabelText(spec.characters);
    applyTextSize(richText, style.fontSize);
    richText.maxWidth = Math.max(0, spec.frame.width * scale);
    richText.handleTouchEvent = false;
    richText.horizontalAlign = RichText.HorizontalAlign[text.horizontal];
    richText.verticalAlign = RichText.VerticalAlign[text.vertical];
    richText.fontFamily = style.fontFamily ?? '';
    richText.useSystemFont = !spec.fontUuid;
    richText.fontColor = toColor(cc.Color, { r: 1, g: 1, b: 1, a: 1 });
    const fill = firstTextFill(spec.fills);
    if (fill?.color) {
        richText.fontColor = toColor(cc.Color, fill.color, fill.opacity ?? 1);
    }
}

function loadAsset(assetManager: any, uuid: string): Promise<any> {
    return new Promise((resolve, reject) => {
        assetManager.loadAny({ uuid }, (error: Error | null, asset: any) => {
            if (error) {
                reject(error);
                return;
            }
            resolve(asset);
        });
    });
}

async function prefabSourceGeometry(cc: any, uuid: string): Promise<PrefabSourceGeometry> {
    const asset = await loadAsset(cc.assetManager, uuid);
    const root = asset?.data;
    if (!root?.scale) throw new Error('源 Prefab 根节点缺少可读取的 Scale');
    // Node.scale exposes an internal Vec3. Copy its numbers; never mutate the shared asset.
    return { scale: { x: root.scale.x, y: root.scale.y, z: root.scale.z } };
}

async function configureSprite(
    node: any,
    spec: SceneNodeSpec,
    scale: number,
    cc: any,
    targetFrame: { width: number; height: number } = spec.frame,
): Promise<void> {
    if (!spec.sprite) {
        return;
    }
    const { Sprite, UITransform, assetManager } = cc;
    const sprite = node.getComponent(Sprite) ?? node.addComponent(Sprite);
    // Reset on every import: color belongs to this Sprite, never its shared
    // SpriteFrame/texture. Node opacity is applied independently by UIOpacity.
    sprite.color = toColor(cc.Color, spec.sprite.tint ?? { r: 1, g: 1, b: 1, a: 1 });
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
        const trimmedWidth = Number(transform?.contentSize?.width);
        const trimmedHeight = Number(transform?.contentSize?.height);
        const rawWidth = Number(spriteFrame?.originalSize?.width ?? spriteFrame?.width);
        const rawHeight = Number(spriteFrame?.originalSize?.height ?? spriteFrame?.height);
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

function requiresTiledMask(spec: SceneNodeSpec): boolean {
    return shouldGenerateMask(spec, 'tiled-helper').shouldMask;
}

function nativeTileScale(spec: SceneNodeSpec): number {
    const scale = spec.sprite?.tileScale;
    return typeof scale === 'number' && Number.isFinite(scale) && scale > 0
        ? scale
        : 1;
}

function usesTiledSpriteHelper(spec: SceneNodeSpec): boolean {
    return Boolean(spec.sprite?.tiled)
        && (requiresTiledMask(spec) || Math.abs(nativeTileScale(spec) - 1) > 1e-6);
}

function usesOverflowSpriteHelper(spec: SceneNodeSpec): boolean {
    return Boolean(spec.sprite?.renderFrame)
        && !spec.sprite?.sliced
        && !spec.sprite?.tiled;
}

async function configureOverflowSpriteHelper(
    node: any,
    spec: SceneNodeSpec,
    scale: number,
    cc: any,
    guard?: PrefabOwnershipGuard,
): Promise<void> {
    const renderFrame = spec.sprite?.renderFrame;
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

    const transform = helper.getComponent(cc.UITransform)
        ?? helper.addComponent(cc.UITransform);
    transform.setAnchorPoint(0.5, 0.5);
    setImportedContentSize(
        transform,
        Math.max(0, renderFrame.width * scale),
        Math.max(0, renderFrame.height * scale),
    );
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

async function configureTiledSpriteHelper(
    node: any,
    spec: SceneNodeSpec,
    scale: number,
    cc: any,
    guard?: PrefabOwnershipGuard,
): Promise<void> {
    const needsMask = requiresTiledMask(spec);
    let tiledMask = node.getChildByName(TILED_MASK_NODE_NAME);
    let tiledSprite = tiledMask?.getChildByName(TILED_SPRITE_NODE_NAME)
        ?? node.getChildByName(TILED_SPRITE_NODE_NAME);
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
        const maskTransform = tiledMask.getComponent(cc.UITransform)
            ?? tiledMask.addComponent(cc.UITransform);
        maskTransform.setAnchorPoint(0.5, 0.5);
        setImportedContentSize(
            maskTransform,
            Math.max(0, spec.frame.width * scale),
            Math.max(0, spec.frame.height * scale),
        );
        tiledMask.setPosition(new cc.Vec3(0, 0, 0));
        tiledMask.setRotationFromEuler(0, 0, 0);
        tiledMask.setScale(new cc.Vec3(1, 1, 1));
        configureTiledEllipseMask(tiledMask, spec, cc, guard);
        tiledMask.setSiblingIndex(0);
    } else if (tiledMask) {
        for (const child of [...tiledMask.children]) {
            setParentKeepingWorld(child, node);
        }
        tiledMask.removeFromParent();
        tiledMask.destroy();
        tiledMask = null;
    }
    const spriteParent = tiledMask ?? node;
    if (!tiledSprite) {
        tiledSprite = new cc.Node(TILED_SPRITE_NODE_NAME);
        spriteParent.addChild(tiledSprite);
    } else if (tiledSprite.parent !== spriteParent) {
        tiledSprite.parent = spriteParent;
    }
    tiledSprite.name = TILED_SPRITE_NODE_NAME;
    tiledSprite.layer = node.layer;
    tiledSprite.active = true;
    await configureSprite(tiledSprite, spec, scale, cc);
    const tileScale = nativeTileScale(spec);
    const transform = tiledSprite.getComponent(cc.UITransform)
        ?? tiledSprite.addComponent(cc.UITransform);
    transform.setAnchorPoint(0.5, 0.5);
    setImportedContentSize(
        transform,
        Math.max(0, spec.frame.width * scale / tileScale),
        Math.max(0, spec.frame.height * scale / tileScale),
    );
    tiledSprite.setPosition(new cc.Vec3(0, 0, 0));
    tiledSprite.setRotationFromEuler(0, 0, 0);
    tiledSprite.setScale(new cc.Vec3(tileScale, tileScale, 1));
    tiledSprite.setSiblingIndex(0);
}

function configureOpacity(node: any, spec: SceneNodeSpec, cc: any): void {
    if (spec.opacity >= 0.999) {
        return;
    }
    const opacity = node.getComponent(cc.UIOpacity) ?? node.addComponent(cc.UIOpacity);
    opacity.opacity = Math.round(Math.max(0, Math.min(1, spec.opacity)) * 255);
}

function configureLayout(node: any, spec: SceneNodeSpec, scale: number, cc: any): void {
    const mode = spec.layout?.mode;
    if (!mode || mode === 'NONE') {
        return;
    }
    const { Layout, Size } = cc;
    const layout = node.getComponent(Layout) ?? node.addComponent(Layout);
    layout.type = mode === 'HORIZONTAL'
        ? Layout.Type.HORIZONTAL
        : mode === 'VERTICAL'
            ? Layout.Type.VERTICAL
            : Layout.Type.GRID;
    if (mode === 'GRID') {
        layout.startAxis = spec.layout?.sourceMode === 'VERTICAL'
            ? Layout.AxisDirection.VERTICAL
            : Layout.AxisDirection.HORIZONTAL;
    }
    layout.resizeMode = Layout.ResizeMode.NONE;
    layout.paddingLeft = spec.layout!.paddingLeft * scale;
    layout.paddingRight = spec.layout!.paddingRight * scale;
    layout.paddingTop = spec.layout!.paddingTop * scale;
    layout.paddingBottom = spec.layout!.paddingBottom * scale;
    layout.spacingX = spec.layout!.itemSpacing * scale;
    layout.spacingY = (mode === 'GRID' ? spec.layout!.counterSpacing : spec.layout!.itemSpacing) * scale;
    const activeChildren = spec.children.filter((child) => child.visible);
    if (mode === 'HORIZONTAL' && activeChildren.length) {
        const childrenWidth = activeChildren.reduce((total, child) => total + child.frame.width * scale, 0);
        const innerWidth = spec.frame.width * scale - layout.paddingLeft - layout.paddingRight;
        if (spec.layout!.primaryAlign === 'SPACE_BETWEEN' && activeChildren.length > 1) {
            layout.spacingX = Math.max(0, (innerWidth - childrenWidth) / (activeChildren.length - 1));
        } else {
            const used = childrenWidth + layout.spacingX * Math.max(0, activeChildren.length - 1);
            const remaining = Math.max(0, innerWidth - used);
            if (spec.layout!.primaryAlign === 'CENTER') {
                layout.paddingLeft += remaining / 2;
            } else if (spec.layout!.primaryAlign === 'MAX') {
                layout.paddingLeft += remaining;
            }
        }
    } else if (mode === 'VERTICAL' && activeChildren.length) {
        const childrenHeight = activeChildren.reduce((total, child) => total + child.frame.height * scale, 0);
        const innerHeight = spec.frame.height * scale - layout.paddingTop - layout.paddingBottom;
        if (spec.layout!.primaryAlign === 'SPACE_BETWEEN' && activeChildren.length > 1) {
            layout.spacingY = Math.max(0, (innerHeight - childrenHeight) / (activeChildren.length - 1));
        } else {
            const used = childrenHeight + layout.spacingY * Math.max(0, activeChildren.length - 1);
            const remaining = Math.max(0, innerHeight - used);
            if (spec.layout!.primaryAlign === 'CENTER') {
                layout.paddingTop += remaining / 2;
            } else if (spec.layout!.primaryAlign === 'MAX') {
                layout.paddingTop += remaining;
            }
        }
    }
    if (mode === 'GRID' && spec.children.length) {
        layout.cellSize = new Size(
            Math.max(...spec.children.map((child) => child.frame.width)) * scale,
            Math.max(...spec.children.map((child) => child.frame.height)) * scale,
        );
    }
}

function applyCounterAlignment(
    parent: any,
    spec: SceneNodeSpec,
    nodeMap: Record<string, string>,
    scale: number,
    cc: any,
): void {
    const mode = spec.layout?.mode;
    const alignment = spec.layout?.counterAlign;
    if (!mode || !alignment || !['HORIZONTAL', 'VERTICAL'].includes(mode)) {
        return;
    }
    const parentTransform = parent.getComponent(cc.UITransform);
    const parentWidth = Number(parentTransform?.contentSize?.width) > 0
        ? Number(parentTransform.contentSize.width)
        : spec.frame.width * scale;
    const parentHeight = Number(parentTransform?.contentSize?.height) > 0
        ? Number(parentTransform.contentSize.height)
        : spec.frame.height * scale;
    const layoutWidth = spec.frame.width * scale;
    const layoutHeight = spec.frame.height * scale;
    const left = spec.layout!.paddingLeft * scale;
    const right = spec.layout!.paddingRight * scale;
    const top = spec.layout!.paddingTop * scale;
    const bottom = spec.layout!.paddingBottom * scale;
    const parentAnchor = parentTransform?.anchorPoint ?? { x: 0.5, y: 0.5 };
    for (const childSpec of spec.children) {
        const uuid = nodeMap[childSpec.figmaId];
        const child = uuid ? findByUuid(parent, uuid) : null;
        const transform = child?.getComponent(cc.UITransform);
        if (!child || !transform) {
            continue;
        }
        const position = child.position.clone();
        if (mode === 'HORIZONTAL') {
            const available = Math.max(0, layoutHeight - top - bottom);
            let topOffset = top;
            if (alignment === 'CENTER') {
                topOffset = top + (available - transform.height) / 2;
            } else if (alignment === 'MAX') {
                topOffset = layoutHeight - bottom - transform.height;
            } else {
                if (alignment === 'STRETCH') {
                    setImportedContentSize(transform, transform.width, available);
                }
            }
            position.y = parentHeight * (1 - parentAnchor.y)
                - topOffset
                - transform.height * (1 - (transform.anchorPoint?.y ?? 0.5));
        } else {
            const available = Math.max(0, layoutWidth - left - right);
            let leftOffset = left;
            if (alignment === 'CENTER') {
                leftOffset = left + (available - transform.width) / 2;
            } else if (alignment === 'MAX') {
                leftOffset = layoutWidth - right - transform.width;
            } else {
                if (alignment === 'STRETCH') {
                    setImportedContentSize(transform, available, transform.height);
                }
            }
            position.x = leftOffset
                - parentWidth * parentAnchor.x
                + transform.width * (transform.anchorPoint?.x ?? 0.5);
        }
        child.setPosition(position);
    }
}

function logMaskDecision(spec: SceneNodeSpec, target: MaskTarget = 'node'): void {
    console.log('[Figma Importer Mask 决策]', JSON.stringify({
        figmaId: spec.figmaId,
        nodeName: spec.name,
        target,
        ...shouldGenerateMask(spec, target),
    }));
}

function assertMaskComponentsOwned(node: any, cc: any, guard?: PrefabOwnershipGuard): void {
    for (const type of [cc.Mask, cc.Graphics]) {
        const component = node.getComponent(type);
        if (!component) continue;
        if (guard) {
            assertOwnedGeneratedComponent(component, guard, node.name);
        } else if (!sessionMaskComponents.has(component)) {
            throw new Error(`节点“${node.name}”上的 ${type.name} 缺少导入器归属记录，已停止更新以保护手工组件；请使用带同步记录的 Prefab 或导入为新节点。`);
        }
    }
}

function configureTiledEllipseMask(
    node: any, spec: SceneNodeSpec, cc: any, guard?: PrefabOwnershipGuard,
): void {
    logMaskDecision(spec, 'tiled-helper');
    assertMaskComponentsOwned(node, cc, guard);
    // Provision Graphics even for inactive nodes so ownership is captured now,
    // not lost when Mask.onLoad creates its renderer on a later activation.
    const graphics = node.getComponent(cc.Graphics) ?? node.addComponent(cc.Graphics);
    sessionMaskComponents.add(graphics);
    graphics.enabled = true;
    // Mask owns the drawing: clearing here would erase a reused mask when the
    // type stays unchanged (its public setter does not redraw identical types).
    const mask = node.getComponent(cc.Mask) ?? node.addComponent(cc.Mask);
    sessionMaskComponents.add(mask);
    setMaskShapeSafely(mask, cc.Mask.Type.GRAPHICS_ELLIPSE ?? cc.Mask.Type.ELLIPSE);
}

function hasButtonAncestor(node: any, cc: any): boolean {
    for (let parent = node.parent; parent; parent = parent.parent) {
        if (parent.getComponent(cc.Button)) return true;
    }
    return false;
}

function configureButton(node: any, spec: SceneNodeSpec, cc: any): void {
    if (spec.kind === 'button' && !hasButtonAncestor(node, cc)) {
        const button = node.getComponent(cc.Button) ?? node.addComponent(cc.Button);
        button.target = node;
        button.transition = cc.Button.Transition.SCALE;
        button.zoomScale = 1.15;
        button.duration = 0.1;
    }
}

function countSpecs(specs: SceneNodeSpec[]): number {
    return specs.reduce((total, spec) => total + 1 + countSpecs(spec.children), 0);
}

function centerInCanvas(node: any, canvas: any, spec: SceneNodeSpec, scale: number, cc: any): void {
    const { UITransform, Vec3 } = cc;
    const nodeTransform = node.getComponent(UITransform);
    const canvasTransform = canvas?.getComponent(UITransform);
    if (!nodeTransform || !canvasTransform) {
        return;
    }
    const canvasSize = canvasTransform.contentSize ?? {
        width: canvasTransform.width,
        height: canvasTransform.height,
    };
    const width = Number(canvasSize?.width) > 0 ? Number(canvasSize.width) : 640;
    const height = Number(canvasSize?.height) > 0 ? Number(canvasSize.height) : 1136;
    const canvasAnchor = canvasTransform.anchorPoint ?? { x: 0.5, y: 0.5 };
    if (!spec.prefab && (node.getComponent(cc.Label) || node.getComponent(cc.RichText))) {
        positionFromCenter(node, nodeTransform, {
            x: width * (0.5 - canvasAnchor.x),
            y: height * (0.5 - canvasAnchor.y),
        }, spec, scale, Vec3);
        return;
    }
    const nodeAnchor = nodeTransform.anchorPoint ?? { x: 0.5, y: 0.5 };
    const x = width * (0.5 - canvasAnchor.x)
        - nodeTransform.width * (0.5 - nodeAnchor.x);
    const y = height * (0.5 - canvasAnchor.y)
        - nodeTransform.height * (0.5 - nodeAnchor.y);
    node.setPosition(new Vec3(x, y, node.position?.z ?? 0));
}

function nodeComponents(node: any): any[] {
    const value = node?.components ?? node?._components;
    return Array.isArray(value) ? value : [];
}

function reorderFigmaChildren(parent: any, orderedNodes: any[]): void {
    const desired = [...new Set(orderedNodes.filter(Boolean))];
    if (!desired.length || typeof desired[0]?.setSiblingIndex !== 'function') {
        return;
    }
    // Figma-owned children are kept in Figma order. User-authored children are
    // never reordered against one another; they follow the managed block.
    desired.forEach((node, index) => node.setSiblingIndex(index));
}

function removeStalePrefabNodes(
    prefabRoot: any,
    previousNodeFileIds: Set<string>,
    previousHelperFileIds: Set<string>,
    previousComponentFileIds: Set<string>,
    retainedNodeFileIds: Set<string>,
    directNodes: ReadonlySet<any>,
): void {
    const index = prefabFileIdIndex(prefabRoot, undefined, directNodes);
    const stale = new Map<string, any>();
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
    const assertRemovable = (node: any) => {
        for (const component of nodeComponents(node)) {
            const componentFileId = componentPrefabFileId(component);
            if (!componentFileId || !previousComponentFileIds.has(componentFileId)) {
                throw new Error(
                    `待删除的 Figma 节点“${node.name}”含有手工组件，已停止同步以防止数据丢失。`,
                );
            }
        }
        for (const child of node.children) {
            const id = nodePrefabFileId(child);
            if (id && previousHelperFileIds.has(id) && !nativePrefabIdentity(child)) {
                assertRemovable(child);
            }
        }
    };
    for (const node of stale.values()) {
        if (!directNodes.has(node)) assertRemovable(node);
    }
    const salvageManualDescendants = (container: any, survivorParent: any) => {
        if (directNodes.has(container)) return;
        removeOwnedPrefabAttachment(container);
        for (const child of [...container.children]) {
            const childFileId = directNodes.has(child) ? nativePrefabIdentity(child)?.instanceFileId : nodePrefabFileId(child);
            if (childFileId
                && (previousNodeFileIds.has(childFileId) || previousHelperFileIds.has(childFileId))) {
                salvageManualDescendants(child, survivorParent);
            } else {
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

function capturePrefabSync(
    prefabRoot: any,
    nodeMap: Record<string, string>,
    previous: PrefabSceneSyncContext,
    preexistingNodeUuids: Set<string>,
    preexistingComponents: Set<any>,
    generatedClasses: any[],
    cc: any,
    directNodes: ReadonlySet<any>,
): PrefabSceneSyncCapture {
    const previousComponents = new Set(previous.managedComponentFileIds);
    const previousHelpers = new Set(previous.managedHelperFileIds);
    const nodeFileIds: Record<string, string> = {};
    const managedNodes = new Set<string>();
    const managedComponents = new Set<string>();
    const managedHelpers = new Set<string>();
    const managedHelperRuntimeUuids = new Set<string>();
    const mappedUuids = new Set(Object.values(nodeMap));
    const managedRuntimeNodes = new Map<string, any>();
    const prefabInstances: NonNullable<PrefabSceneSyncCapture['prefabInstances']> = {};

    for (const [figmaId, uuid] of Object.entries(nodeMap)) {
        if (figmaId === '__root__') {
            continue;
        }
        const node = findByUuid(prefabRoot, uuid);
        if (!node) {
            throw new Error(`Prefab 同步结果缺少 Figma 节点：${figmaId}`);
        }
        if (directNodes.has(node)) {
            const direct = nativePrefabIdentity(node);
            if (!direct) throw new Error('公共 List 预制体的原生链接已丢失，已停止同步。');
            nodeFileIds[figmaId] = direct.instanceFileId;
            managedNodes.add(direct.instanceFileId);
            prefabInstances[direct.instanceFileId] = { ...direct, direct: true };
            continue;
        }
        const fileId = ensureNodePrefabInfo(node, prefabRoot, cc);
        nodeFileIds[figmaId] = fileId;
        managedNodes.add(fileId);
        managedRuntimeNodes.set(node.uuid, node);
        const attachment = ownedPrefabAttachment(node);
        if (attachment) {
            rememberPrefabAttachment(node, attachment);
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
        if (isInsideNestedPrefab(node, prefabRoot)) return;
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
            throw new Error(
                `节点“${parent.name}”下存在与导入辅助节点同名的手工节点“${node.name}”，已停止同步。`,
            );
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

function refreshPrefabLayouts(
    specs: SceneNodeSpec[],
    prefabRoot: any,
    nodeMap: Record<string, string>,
    scale: number,
    cc: any,
): void {
    const visit = (spec: SceneNodeSpec) => {
        if (spec.prefab) return;
        const uuid = nodeMap[spec.figmaId];
        const node = uuid ? findByUuid(prefabRoot, uuid) : null;
        if (!node) {
            return;
        }
        const layoutMode = spec.layout?.mode;
        const layout = spec.action === 'generate' && layoutMode && layoutMode !== 'NONE'
            ? node.getComponent(cc.Layout)
            : null;
        layout?.updateLayout();
        if (layout) {
            applyCounterAlignment(node, spec, nodeMap, scale, cc);
        }
        spec.children.forEach(visit);
    };
    specs.forEach(visit);
}

function emitSceneProgress(
    payload: SceneImportPayload,
    value: number,
    message: string,
): void {
    try {
        Editor.Message.send(payload.packageName, 'progress', {
            phase: 'scene',
            value,
            message,
        });
    } catch {
        // 进度反馈不可用时不应中断场景导入。
    }
}

export function load(): void {}

export function unload(): void {}

let optimizationFrames = new Map<string, any>();

export const methods = {
    refreshReviewAfter,
    prepareReviewRemoval,
    finishReviewRemoval,
    async optimizePrefab(payload: LiveEdit): Promise<boolean> {
        const cc = require('cc');
        if (payload.preload) {
            const frames = new Map<string, any>();
            for (const patch of payload.patches) {
                if (patch.component !== 'cc.Sprite' || frames.has(String(patch.after))) continue;
                const uuid = normalizeCocosUuid(String(patch.after));
                frames.set(String(patch.after), await loadAsset(cc.assetManager, uuid));
            }
            optimizationFrames = frames;
            return true;
        }
        const frames = optimizationFrames;
        optimizationFrames = new Map();
        const state = prefabEditingState(payload.prefabUuid, payload.rootFileId);
        if (!state.ready || !state.rootUuid || state.rootUuid !== payload.rootUuid) throw new Error('编辑会话已改变。');
        const root = (globalThis as any).cce.Scene.rootNode;
        const nodes = prefabFileIdIndex(root, payload.prefabUuid);
        for (const patch of payload.patches) {
            const node = nodes.get(patch.nodeFileId);
            if (!node || node === root || isInsideNestedPrefab(node,root) || nativePrefabIdentity(node)) {
                throw new Error('禁止修改预制体根、嵌套实例或无法核实归属的节点。');
            }
        }
        editLivePrefab(payload, nodes, cc, frames);
        return true;
    },
    inspectPrefabContext(payload: {
        prefabUuid: string;
        rootFileId?: string;
    }): PrefabEditingState {
        return prefabEditingState(payload.prefabUuid, payload.rootFileId);
    },

    async importDocument(payload: SceneImportPayload): Promise<SceneImportResult> {
        const cc = require('cc') as any;
        const {
            director,
            Node,
            UITransform,
            Canvas,
            Graphics,
            Sprite,
            Label,
            RichText,
            LabelOutline,
            Layout,
            ScrollView,
            Mask,
            Button,
            UIOpacity,
            Camera,
        } = cc;
        const scene = director.getScene();
        if (!scene) {
            throw new Error('当前没有打开的场景。');
        }
        const roots = payload.roots.map((root) => normalizeSceneSpec(root));
        const prefabContext = payload.prefabContext;
        const directPrefabNodes = new Set<any>();
        let prefabRoot: any | null = null;
        if (prefabContext) {
            if (roots.some((root) => root.prefabFitToFrame && root.prefab)) {
                throw new Error('公共 List 预制体可替换界面内的节点。请保留作为输出 Prefab 的 Frame 根节点。');
            }
            const state = prefabEditingState(prefabContext.prefabUuid, prefabContext.rootFileId);
            if (!state.ready) {
                throw new Error(`目标 Prefab 尚未安全打开：${state.reason ?? '未知原因'}`);
            }
            prefabRoot = (globalThis as any).cce.Scene.rootNode;
            const directRecords = new Map(Object.entries(prefabContext.prefabInstances ?? {})
                .filter(([, attachment]) => attachment.direct === true));
            if (directRecords.size) {
                walkNodes(prefabRoot, (node) => {
                    if (node === prefabRoot || isInsideNestedPrefab(node.parent, prefabRoot)) return;
                    const identity = nativePrefabIdentity(node);
                    const expected = identity && directRecords.get(identity.instanceFileId);
                    if (expected && identity && normalizeCocosUuid(expected.assetUuid) === identity.assetUuid) {
                        directPrefabNodes.add(node);
                    }
                });
            }
            const fileIdIndex = prefabFileIdIndex(prefabRoot, prefabContext.prefabUuid, directPrefabNodes);
            for (const [carrierId, attachment] of Object.entries(prefabContext.prefabInstances ?? {})) {
                const carrier = fileIdIndex.get(carrierId);
                if (!carrier) throw new Error('Prefab 实例所属的 Figma 节点已丢失，已停止同步。');
                if (attachment.direct) {
                    if (!directPrefabNodes.has(carrier)) throw new Error('公共 List 预制体的原生链接已丢失，已停止同步。');
                } else {
                    rememberPrefabAttachment(carrier, attachment);
                }
            }
            const existingMap: Record<string, string> = {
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
        const preexistingPrefabNodeUuids = new Set<string>();
        const preexistingPrefabComponents = new Set<any>();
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
        const fallbackParent = prefabRoot?.parent ?? findCanvas(scene, Canvas) ?? scene;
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
        const nodeMap: Record<string, string> = {};
        let created = 0;
        let updated = 0;
        const totalNodes = Math.max(1, countSpecs(roots));
        let completedNodes = 0;
        const prefabGeometry = new Map<string, Promise<PrefabSourceGeometry>>();
        const commonListSources = new Map<string, Promise<any>>();
        const prefabWarnings = new Set<string>();
        const previousManagedComponents = new Set(prefabContext?.managedComponentFileIds ?? []);
        const previousManagedHelpers = new Set(prefabContext?.managedHelperFileIds ?? []);
        const prefabOwnershipGuard: PrefabOwnershipGuard | undefined = prefabContext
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
        if (existingRootNode?.getComponent(Camera)) {
            existingRootNode = null;
        }
        // In a direct-root import, __root__ aliases the Figma root UUID. In a
        // multi-root import it identifies a synthetic wrapper and must never be
        // reused as one of its own children when the root count changes.
        const existingRootWasDirect = Boolean(existingRootUuid
            && Object.entries(payload.existingMap).some(([figmaId, uuid]) =>
                figmaId !== '__root__' && uuid === existingRootUuid));
        const previousDirectRoot = existingRootWasDirect ? existingRootNode : null;
        const previousWrapper = !existingRootWasDirect ? existingRootNode : null;
        const mappedRootUuid = directRoot
            ? existingUuidForSpec(payload.existingMap, roots[0])
            : (!existingRootWasDirect ? existingRootUuid : undefined);
        let importRoot = prefabRoot ?? (payload.updateExisting && mappedRootUuid
            ? findByUuid(scene, mappedRootUuid)
            : null);
        if (!prefabContext && importRoot?.getComponent(Camera)) {
            importRoot = null;
        }
        const legacyWrapper = directRoot
            ? previousWrapper ?? (importRoot?.parent?.name.startsWith('Figma · ')
                ? importRoot.parent
                : null)
            : null;
        const reusedImportRoot = Boolean(importRoot);
        const reviewBefore = payload.reviewId
            ? captureReviewScene(importRoot ?? existingRootNode, cc, payload.existingMap,
                prefabContext?.managedComponentFileIds ?? reviewManagedComponentIds(importRoot ?? existingRootNode,
                    payload.existingMap, [UITransform, ...generatedClasses]))
            : undefined;
        const parent = fallbackParent;
        if (!directRoot) {
            if (!importRoot) {
                importRoot = new Node(`Figma · ${cleanName(payload.rootName)}`);
                parent.addChild(importRoot);
                created += 1;
            } else {
                importRoot.parent = parent;
                importRoot.name = `Figma · ${cleanName(payload.rootName)}`;
                updated += 1;
            }
            const rootTransform = importRoot.getComponent(UITransform) ?? importRoot.addComponent(UITransform);
            rootTransform.setAnchorPoint(0.5, 0.5);
            setImportedContentSize(
                rootTransform,
                payload.rootFrame.width * payload.scale,
                payload.rootFrame.height * payload.scale,
            );
            importRoot.setPosition(0, 0, 0);
            nodeMap.__root__ = importRoot.uuid;
        } else if (!importRoot && !(roots[0].prefabFitToFrame && roots[0].prefab)) {
            importRoot = new Node(cleanName(roots[0].name));
            parent.addChild(importRoot);
        }

        // A collapsed SceneSpec can intentionally map several Figma IDs to a
        // single Cocos node. If a later import expands that subtree again,
        // those IDs still point at the same old UUID. Claim each reusable node
        // once per build so a child can never reuse (and reparent) its parent.
        const claimedNodeUuids = new Set<string>();
        const emptyNodeUuids = new Set<string>();
        const replacedSceneNodes = new Set<any>();
        const build = async (
            spec: SceneNodeSpec,
            nodeParent: any,
            providedNode?: any,
        ): Promise<any> => {
            logMaskDecision(spec);
            let node = providedNode ?? null;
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
            const previousDirect = node && (prefabContext ? directPrefabNodes.has(node) : Boolean(nativePrefabIdentity(node)));
            const previousSiblingIndex = node?.parent === nodeParent ? nodeParent.children.indexOf(node) : -1;
            if (node && !previousDirect && prefabOwnershipGuard && spec.action !== 'transform') {
                // A common List replaces the whole slot before the usual node update.
                assertPrefabHelpersOwned(node, cc, prefabOwnershipGuard);
            } else if (node && !previousDirect && !prefabOwnershipGuard && spec.action !== 'transform') {
                if (node.getComponent(ScrollView)) {
                    throw new Error(`节点“${node.name}”上的 ScrollView 缺少导入器归属记录，已停止更新以保护手工组件。`);
                }
                assertMaskComponentsOwned(node, cc);
                for (const helper of node.children.filter((child: any) =>
                    isGeneratedHelperNode(child, node, cc))) {
                    assertMaskComponentsOwned(helper, cc);
                }
            }
            if (spec.prefabFitToFrame && spec.prefab) {
                const identity = previousDirect ? nativePrefabIdentity(node) : undefined;
                const reusable = identity?.assetUuid === normalizeCocosUuid(spec.prefab.uuid) && Boolean(node.getComponent(UITransform));
                if (node && !previousDirect && !prefabContext
                    && nodeComponents(node).some((component) => ![UITransform, ...generatedClasses].includes(component.constructor))) {
                    throw new Error(`待替换的节点“${node.name}”含有手工组件，已停止导入公共 List。`);
                }
                const instance = reusable ? node : await createLinkedPrefabInstance(nodeParent, spec.prefab);
                try {
                    if (!instance.getComponent(UITransform)) {
                        throw new Error('公共 List 预制体根节点缺少 UITransform，无法设置宽高。');
                    }
                    instance.parent = nodeParent;
                    instance.name = cleanName(spec.name);
                    configureGeometry(instance, spec, payload.scale, cc);
                    if (!reusable && previousSiblingIndex >= 0) instance.setSiblingIndex(previousSiblingIndex);
                    if (spec.opacity >= 0.999 && instance.getComponent(UIOpacity)) {
                        instance.getComponent(UIOpacity).opacity = 255;
                    } else {
                        configureOpacity(instance, spec, cc);
                    }
                    if (!nativePrefabIdentity(instance)) throw new Error('公共 List 预制体移位后丢失了原生链接。');
                } catch (error) {
                    if (!reusable) removeMappedNodeTree(instance, nodeParent, new Set(), cc);
                    throw error;
                }
                const prefab = spec.prefab;
                const readSource = reusable ? () => {
                    let source = commonListSources.get(prefab.uuid);
                    if (!source) {
                        source = loadAsset(cc.assetManager, prefab.uuid).then((asset) => asset?.data);
                        commonListSources.set(prefab.uuid, source);
                    }
                    return source;
                } : undefined;
                try {
                    await applyCommonListSpacing(instance, prefab.url, spec.commonListSpacing, cc, readSource, { persist: true });
                } catch (error) {
                    const reason = error instanceof Error ? error.message : String(error);
                    prefabWarnings.add(`公共 List“${spec.name}”无法同步间距：${reason}`);
                }
                if (node && node !== instance && !prefabContext) replacedSceneNodes.add(node);
                directPrefabNodes.add(instance);
                claimedNodeUuids.add(instance.uuid);
                for (const figmaId of figmaIdsForSpec(spec)) nodeMap[figmaId] = instance.uuid;
                if (reusable) updated += 1;
                else created += 1;
                completedNodes += 1;
                emitSceneProgress(payload, completedNodes / totalNodes,
                    `构建节点 ${completedNodes}/${totalNodes} · ${spec.name}`);
                return instance;
            }
            if (previousDirect) {
                if (!prefabContext) replacedSceneNodes.add(node);
                node = null;
            }
            const existed = Boolean(node);
            if (!node) {
                node = new Node(cleanName(spec.name));
                created += 1;
            } else {
                updated += 1;
            }
            if (prefabOwnershipGuard && existed) {
                const existingTransform = node.getComponent(UITransform);
                if (existingTransform) {
                    assertOwnedGeneratedComponent(
                        existingTransform,
                        prefabOwnershipGuard,
                        node.name,
                    );
                }
                if (spec.action !== 'transform') {
                    for (const component of nodeComponents(node)) {
                        if (generatedClasses.includes(component.constructor)) {
                            assertOwnedGeneratedComponent(
                                component,
                                prefabOwnershipGuard,
                                node.name,
                            );
                        }
                    }
                }
            }
            claimedNodeUuids.add(node.uuid);
            if (!(prefabContext && node === prefabRoot)) {
                node.parent = nodeParent;
            }
            if (previousDirect && previousSiblingIndex >= 0) node.setSiblingIndex(previousSiblingIndex);
            node.name = cleanName(spec.name);
            for (const figmaId of figmaIdsForSpec(spec)) {
                nodeMap[figmaId] = node.uuid;
            }
            const text = textPlacement(spec);
            configureGeometry(node, spec, payload.scale, cc, text);

            if (spec.prefab) {
                if (prefabContext) ensureNodePrefabInfo(node, prefabRoot, cc);
                await configurePrefabAttachment(node, spec.prefab, scene);
                const instance = rememberPrefabAttachment(node, ownedPrefabAttachment(node)!);
                const size = spec.intrinsicSize ?? spec.frame;
                const targetSize = { width: Math.max(0, size.width * payload.scale),
                    height: Math.max(0, size.height * payload.scale) };
                if (prefabUsesFigmaSize(spec.prefab.name)) {
                    const fittedTransform = instance.getComponent(UITransform);
                    if (!fittedTransform) throw new Error('需要适配宽高的 Prefab 根节点缺少 UITransform，无法设置宽高。');
                    setImportedContentSize(fittedTransform, targetSize.width, targetSize.height);
                } else if (!spec.prefabScale) {
                    prefabWarnings.add(`Prefab“${spec.prefab.name}”（${spec.name}）：${spec.prefabScaleWarning ?? '缺少 Figma 母组件缩放基准'}，保留当前 Scale。`);
                } else {
                    let geometry: PrefabSourceGeometry | undefined;
                    try {
                        let source = prefabGeometry.get(spec.prefab.uuid);
                        if (!source) {
                            source = prefabSourceGeometry(cc, spec.prefab.uuid);
                            prefabGeometry.set(spec.prefab.uuid, source);
                        }
                        geometry = await source;
                    } catch (error) {
                        prefabWarnings.add(`Prefab“${spec.prefab.name}”（${spec.name}）无法读取源 Scale，保留当前宽高和 Scale：${error instanceof Error ? error.message : String(error)}`);
                    }
                    if (geometry) {
                        const plan = planPrefabScale(geometry, spec.prefabScale, payload.scale);
                        if (plan.scale) {
                            instance.setScale(plan.scale.x, plan.scale.y, plan.scale.z);
                        } else {
                            prefabWarnings.add(`Prefab“${spec.prefab.name}”（${spec.name}）：${plan.reason} 保留当前宽高和 Scale。`);
                        }
                    }
                }
            } else if (ownedPrefabAttachment(node)) {
                await configurePrefabAttachment(node, undefined, scene);
            }

            if (spec.prefab || spec.action === 'empty') {
                // Both carriers and empty nodes drop the previous Figma visual.
                // Empty nodes also need deferred Layout/Button/opacity removal to
                // finish before we capture the final geometry and ownership IDs.
                removeLegacyScrollHelpers(node, cc, prefabOwnershipGuard);
                await removeObsoleteLabelOutline(node, cc);
                if (removeGeneratedComponents(node, generatedClasses, new Set(),
                    deferredClasses, prefabContext ? previousManagedComponents : undefined,
                    spec.action === 'empty')) {
                    await waitForDeferredComponentRemoval();
                }
                removeGeneratedBackground(node, prefabOwnershipGuard);
                removeGeneratedTiledNodes(node, prefabOwnershipGuard);
                removeGeneratedOverflowVisual(node, prefabOwnershipGuard);
                if (spec.action === 'empty') {
                    emptyNodeUuids.add(node.uuid);
                    configureGeometry(node, spec, payload.scale, cc);
                } else {
                    configureOpacity(node, spec, cc);
                }
                completedNodes += 1;
                emitSceneProgress(payload, completedNodes / totalNodes,
                    `构建节点 ${completedNodes}/${totalNodes} · ${spec.name}`);
                return node;
            }
            if (spec.action !== 'transform') {
                removeLegacyScrollHelpers(node, cc, prefabOwnershipGuard);
                await removeObsoleteLabelOutline(node, cc);
                const preserved = desiredGeneratedComponents(spec, cc, node, text);
                const needsWait = removeGeneratedComponents(
                    node,
                    generatedClasses,
                    preserved,
                    deferredClasses,
                    prefabContext ? previousManagedComponents : undefined,
                );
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
                        await configureTiledSpriteHelper(
                            node,
                            spec,
                            payload.scale,
                            cc,
                            prefabOwnershipGuard,
                        );
                    } else if (overflowSpriteHelper) {
                        await configureOverflowSpriteHelper(
                            node,
                            spec,
                            payload.scale,
                            cc,
                            prefabOwnershipGuard,
                        );
                    } else {
                        await configureSprite(node, spec, payload.scale, cc);
                    }
                } else if (text?.rich) {
                    configureRichText(node, spec, payload.scale, cc, text);
                    const richText = node.getComponent(RichText);
                    if (spec.fontUuid) {
                        const font = await loadAsset(cc.assetManager, spec.fontUuid);
                        if (cc.TTFFont && !(font instanceof cc.TTFFont)) {
                            throw new Error(
                                `RichText 节点“${spec.name}”只能使用 TTF/OTF 字体，当前映射可能是 BitmapFont（.fnt）。`,
                            );
                        }
                        richText.font = font;
                    } else {
                        richText.font = null;
                    }
                } else if (text) {
                    configureLabel(node, spec, payload.scale, cc, text);
                    if (spec.fontUuid) {
                        const label = node.getComponent(Label);
                        label.font = await loadAsset(cc.assetManager, spec.fontUuid);
                    } else {
                        node.getComponent(Label).font = null;
                    }
                } else if (RASTER_VECTOR_TYPES.has(spec.figmaType)) {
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
                reorderFigmaChildren(
                    node,
                    spec.children.map((child) => {
                        const uuid = nodeMap[child.figmaId];
                        return uuid ? findByUuid(node, uuid) : null;
                    }),
                );
            }
            const layoutMode = spec.layout?.mode;
            const layout = spec.action === 'generate' && layoutMode && layoutMode !== 'NONE'
                ? node.getComponent(Layout)
                : null;
            layout?.updateLayout();
            if (layout) {
                applyCounterAlignment(node, spec, nodeMap, payload.scale, cc);
            }
            if (!existed && spec.action === 'transform') {
                node.name += ' · Transform';
            }
            completedNodes += 1;
            emitSceneProgress(
                payload,
                completedNodes / totalNodes,
                `构建节点 ${completedNodes}/${totalNodes} · ${spec.name}`,
            );
            return node;
        };

        try {
            for (const root of roots) {
                const built = await build(root, directRoot ? parent : importRoot, directRoot ? importRoot : undefined);
                if (directRoot) importRoot = built;
            }
            if (payload.updateExisting && !prefabContext) {
                removeCollapsedMappedDescendants(
                    importRoot,
                    payload.existingMap,
                    nodeMap,
                    roots,
                    cc,
                );
            }
            if (directRoot) {
                nodeMap.__root__ = importRoot.uuid;
                if (payload.centerInCanvas && canvas) {
                    centerInCanvas(importRoot, canvas, roots[0], payload.scale, cc);
                }
            }
            const retainedUuids = new Set(Object.values(nodeMap));
            const staleTransitionUuids = new Set(
                Object.entries(payload.existingMap)
                    .filter(([figmaId, uuid]) => figmaId !== '__root__' && !retainedUuids.has(uuid))
                    .map(([, uuid]) => uuid),
            );
            if (!prefabContext && legacyWrapper && legacyWrapper !== importRoot && legacyWrapper.parent) {
                removeMappedNodeTree(legacyWrapper, parent, staleTransitionUuids, cc);
            }
            if (!prefabContext && previousDirectRoot
                && previousDirectRoot !== importRoot
                && !retainedUuids.has(previousDirectRoot.uuid)
                && previousDirectRoot.parent) {
                removeMappedNodeTree(
                    previousDirectRoot,
                    directRoot ? parent : importRoot,
                    staleTransitionUuids,
                    cc,
                );
            }
            if (!prefabContext) {
                for (const stale of replacedSceneNodes) {
                    if (stale.parent && !retainedUuids.has(stale.uuid)) {
                        removeMappedNodeTree(stale, stale.parent, staleTransitionUuids, cc);
                    }
                }
                for (const uuid of staleTransitionUuids) {
                    const stale = findByUuid(importRoot, uuid);
                    if (!stale || (!nativePrefabIdentity(stale) && !ownedPrefabAttachment(stale)) || !stale.parent) continue;
                    if (!nativePrefabIdentity(stale) && nodeComponents(stale).some((component) =>
                        ![UITransform, ...generatedClasses].includes(component.constructor))) {
                        throw new Error(`待删除的 Prefab 容器“${stale.name}”含有手工组件，已停止同步。`);
                    }
                    removeMappedNodeTree(stale, stale.parent, staleTransitionUuids, cc);
                }
                mergePreservedMappings(importRoot, payload.existingMap, nodeMap, emptyNodeUuids);
            }
        } catch (error) {
            if (!reusedImportRoot && importRoot) {
                salvageExistingMappedNodes(
                    importRoot,
                    parent,
                    new Set(Object.values(payload.existingMap)),
                );
                importRoot.removeFromParent();
                importRoot.destroy();
            }
            throw error;
        }
        let prefabSync: PrefabSceneSyncCapture | undefined;
        if (prefabContext) {
            const retainedNodeFileIds = new Set<string>();
            for (const [figmaId, uuid] of Object.entries(nodeMap)) {
                if (figmaId === '__root__') {
                    continue;
                }
                const node = findByUuid(importRoot, uuid);
                if (!node) {
                    throw new Error(`无法定位导入后的节点：${figmaId}`);
                }
                if (directPrefabNodes.has(node)) {
                    const identity = nativePrefabIdentity(node);
                    if (!identity) throw new Error('公共 List 预制体的原生链接已丢失，已停止同步。');
                    retainedNodeFileIds.add(identity.instanceFileId);
                } else {
                    retainedNodeFileIds.add(ensureNodePrefabInfo(node, importRoot, cc));
                }
            }
            removeStalePrefabNodes(
                importRoot,
                new Set(prefabContext.managedNodeFileIds),
                previousManagedHelpers,
                previousManagedComponents,
                retainedNodeFileIds,
                directPrefabNodes,
            );
            refreshPrefabLayouts(roots, importRoot, nodeMap, payload.scale, cc);
            prefabSync = capturePrefabSync(
                importRoot,
                nodeMap,
                prefabContext,
                preexistingPrefabNodeUuids,
                preexistingPrefabComponents,
                [UITransform, ...generatedClasses],
                cc,
                directPrefabNodes,
            );
            if (nodePrefabFileId(importRoot) !== prefabContext.rootFileId) {
                throw new Error('Prefab 根节点 fileId 在同步过程中发生变化，已拒绝保存。');
            }
        }
        return {
            reviewBefore,
            reviewAfter: payload.reviewId ? registerSceneReview(payload.reviewId, importRoot, cc, nodeMap,
                prefabSync?.managedComponentFileIds ?? reviewManagedComponentIds(importRoot, nodeMap,
                    [UITransform, ...generatedClasses]), prefabContext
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

    removeImportedNode(payload: { rootUuid: string }): boolean {
        const cc = require('cc') as any;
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
