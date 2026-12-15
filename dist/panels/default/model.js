"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.applyCommonListPreview = applyCommonListPreview;
exports.isVectorNodeType = isVectorNodeType;
exports.rerenderPreservingScroll = rerenderPreservingScroll;
exports.smartActionForNode = smartActionForNode;
exports.defaultNineSliceIds = defaultNineSliceIds;
exports.actionOptionsForNode = actionOptionsForNode;
exports.kindOptionsForAction = kindOptionsForAction;
exports.strategySummaryForNode = strategySummaryForNode;
exports.effectiveKindForNode = effectiveKindForNode;
exports.resolveEffectiveActions = resolveEffectiveActions;
const import_actions_1 = require("../../import-actions");
const import_planner_1 = require("../../figma/import-planner");
const import_visibility_1 = require("../../import-visibility");
const common_list_1 = require("../../common-list");
/** Project completed choices without changing the source DTO or saved strategies. */
function applyCommonListPreview(roots, preferredActions, selections, explicitIds = new Set(), importHiddenLayers = true) {
    const actions = new Map(preferredActions);
    const selectedIds = new Set();
    const hasEmpty = [...explicitIds].some((id) => actions.get(id) === 'empty');
    if (!selections.size && !hasEmpty)
        return { tree: roots, preferredActions: actions, selectedIds };
    const hidden = hasEmpty ? (0, import_visibility_1.hiddenLayerIds)(roots, importHiddenLayers) : new Set();
    const emptyAncestors = hasEmpty ? (0, import_planner_1.ancestorsOfEmptyNodes)(roots, (node) => {
        var _a;
        return ({
            action: hidden.has(node.id) ? 'ignore' : (_a = actions.get(node.id)) !== null && _a !== void 0 ? _a : smartActionForNode(node),
            explicit: explicitIds.has(node.id),
            nineSlice: node.patchCandidate,
        });
    }, (node) => node.reason === 'prefab-reference'
        || (actions.get(node.id) === 'generate' && Boolean((0, common_list_1.commonListPrefabForUrl)(selections.get(node.id))))) : new Set();
    const visit = (node, blocked) => {
        var _a;
        const action = (0, import_actions_1.normalizeImportAction)((_a = actions.get(node.id)) !== null && _a !== void 0 ? _a : smartActionForNode(node));
        const remembered = (0, common_list_1.commonListPrefabForUrl)(selections.get(node.id));
        const prefab = !blocked && action === 'generate' ? remembered : undefined;
        const terminal = blocked || action === 'ignore' || Boolean(prefab)
            || (node.reason === 'prefab-reference' && !remembered)
            || (explicitIds.has(node.id) && (0, import_actions_1.isTerminalAction)(action));
        const children = node.children.map((child) => visit(child, terminal));
        const selected = Boolean(prefab) || children.some((child) => child.selected);
        const clone = { ...node, commonListPrefab: remembered === null || remembered === void 0 ? void 0 : remembered.url, children: children.map((child) => child.node) };
        if (remembered)
            clone.action = action;
        if (remembered && node.reason === 'prefab-reference') {
            clone.reason = 'user-override';
            clone.warning = undefined;
        }
        if (prefab) {
            selectedIds.add(node.id);
            actions.set(node.id, 'generate');
            Object.assign(clone, { action: 'generate', kind: 'commonList', commonListPrefab: prefab.url,
                patchCandidate: false, sliceMode: undefined, renderSubtree: false, fold: undefined,
                absorbedNodeIds: undefined });
        }
        else if (!blocked && !explicitIds.has(node.id) && (selected || (emptyAncestors.has(node.id)
            && (action === 'render' || node.patchCandidate || node.fold)))) {
            actions.set(node.id, 'generate');
            Object.assign(clone, { action: 'generate', patchCandidate: false, sliceMode: undefined,
                renderSubtree: false, fold: undefined, absorbedNodeIds: undefined, reason: 'default-generate',
                warning: selected ? '内部已选择公共 List 预制体，保留节点结构' : undefined });
        }
        return { node: clone, selected };
    };
    return { tree: roots.map((node) => visit(node, false).node), preferredActions: actions, selectedIds };
}
const REASON_LABELS = {
    ignored: '节点已忽略',
    'empty-node': '只保留节点名和画框，不导入自身内容或子节点。',
    'prefab-reference': '引用项目已有 Prefab',
    'root-structure': '保留根节点结构',
    'manual-export': 'Figma Export 资源边界',
    'slice-resource': '三/九宫资源边界',
    'prefix-merge': 'icon_/img_ 整层资源边界',
    'prefix-merge-slice-conflict': '保留内部独立三/九宫资源',
    'prefix-merge-override-conflict': '保留子层手动策略或命名',
    'semantic-container': '保留语义容器',
    'editable-text': '保留可编辑文字',
    'single-image-fold': '单图片包装层可折叠',
    'single-text-fold': '单文字包装层可折叠',
    'background-promotion': '背景可提升到父节点',
    'visual-fallback': '纯视觉子树使用 PNG',
    'default-generate': '保留可编辑结构',
    'user-override': '用户显式覆盖',
};
const FOLD_LABELS = {
    'single-image': '折叠单图片子层',
    'single-text': '折叠单文字子层',
    background: '提升背景子层',
};
const VECTOR_NODE_TYPES = new Set([
    'VECTOR',
    'BOOLEAN_OPERATION',
    'STAR',
    'LINE',
    'REGULAR_POLYGON',
    'RECTANGLE',
    'ELLIPSE',
]);
function isVectorNodeType(type) {
    return VECTOR_NODE_TYPES.has(type);
}
function rerenderPreservingScroll(target, render, reset = false) {
    const scrollTop = reset ? 0 : target.scrollTop;
    const scrollLeft = reset ? 0 : target.scrollLeft;
    try {
        render();
    }
    finally {
        target.scrollTop = scrollTop;
        target.scrollLeft = scrollLeft;
    }
}
function smartActionForNode(node) {
    // Only a saved or newly selected per-node override may choose an empty frame.
    const inferred = node.action === 'empty' ? 'generate' : (0, import_actions_1.normalizeImportAction)(node.action);
    if (node.reason === 'prefab-reference' && inferred !== 'ignore')
        return 'generate';
    if (node.patchCandidate)
        return (0, import_planner_1.normalizeFigmaSliceDecision)({ action: inferred, kind: node.kind, nineSlice: false }, true).action;
    const renderSubtree = Boolean(node.renderSubtree) || node.action === 'merge';
    if (isVectorNodeType(node.type) && inferred !== 'ignore') {
        return 'render';
    }
    if (node.children.length && (0, import_actions_1.isTerminalAction)(inferred) && !renderSubtree) {
        return 'generate';
    }
    return inferred;
}
function defaultNineSliceIds(roots) {
    const result = new Set();
    const visit = (node) => {
        if (node.patchCandidate) {
            result.add(node.id);
        }
        node.children.forEach(visit);
    };
    roots.forEach(visit);
    return result;
}
function actionOptionsForNode(node) {
    const empty = ['empty', '空节点'];
    if (!(0, common_list_1.commonListPrefabForUrl)(node.commonListPrefab)) {
        if (node.reason === 'prefab-reference')
            return [['ignore', '忽略'], ['generate', '引用 Prefab'], empty];
        if (node.patchCandidate)
            return [['ignore', '忽略'], ['render', 'Figma 三/九宫'], empty];
    }
    return [
        ['ignore', '忽略'],
        ['generate', '生成'],
        ['render', isVectorNodeType(node.type) ? 'PNG Sprite' : 'PNG 整层'],
        ['transform', '更新'],
        empty,
    ];
}
function kindOptionsForAction(action) {
    if (action === 'empty')
        return [['node', 'Node']];
    if (action === 'render') {
        return [
            ['sprite', 'Sprite'],
            ['button', 'Button'],
        ];
    }
    return [
        ['auto', '自动'],
        ['node', 'Node'],
        ['sprite', 'Sprite'],
        ['label', 'Label'],
        ['richText', 'RichText'],
        ['button', 'Button'],
        ...(action === 'generate' ? [['commonList', '公共 List 预制体']] : []),
        ['layout', 'Layout'],
    ];
}
function strategySummaryForNode(node, explicit = false, action = node.action) {
    var _a, _b;
    if (action === 'empty')
        return { strategy: REASON_LABELS['empty-node'] };
    const commonList = (0, common_list_1.commonListPrefabForUrl)(node.commonListPrefab);
    if (commonList && node.action === 'generate' && node.kind === 'commonList')
        return { strategy: `公共 List 预制体 · ${commonList.name}`,
            warning: '引用项目已有预制体，原设计子节点不再单独导入' };
    const details = [];
    const reason = node.reason === 'prefab-reference' ? node.reason
        : node.patchCandidate ? 'slice-resource' : explicit ? 'user-override' : node.reason;
    if (reason) {
        details.push(REASON_LABELS[reason]);
    }
    if (node.patchCandidate)
        details.push('Figma 分片优先 · 按 Figma 原始边界导入');
    if (node.fold && !explicit) {
        const absorbed = (_b = (_a = node.absorbedNodeIds) === null || _a === void 0 ? void 0 : _a.length) !== null && _b !== void 0 ? _b : 0;
        details.push(`${FOLD_LABELS[node.fold]}，吸收 ${absorbed} 个子层`);
    }
    return {
        strategy: details.length ? details.join(' · ') : undefined,
        warning: node.warning,
    };
}
function effectiveKindForNode(node, selectedKind, action, nineSlice = false) {
    if (action === 'empty')
        return 'node';
    if (selectedKind === 'commonList' && action !== 'generate') {
        return action === 'render' || nineSlice || node.patchCandidate ? 'sprite' : 'node';
    }
    if (selectedKind === 'commonList' && !nineSlice && !node.patchCandidate)
        return 'commonList';
    if (node.reason === 'prefab-reference' && action !== 'ignore')
        return 'node';
    const resolvedKind = selectedKind === 'auto'
        ? node.kind === 'auto' ? 'node' : node.kind
        : selectedKind;
    const decision = (0, import_planner_1.normalizeFigmaSliceDecision)({ action, kind: resolvedKind, nineSlice }, node.patchCandidate);
    return (0, import_actions_1.kindForImportAction)(decision.kind, decision.action, decision.nineSlice);
}
function resolveEffectiveActions(roots, preferredActions, forcedRenderIds = new Set(), explicitIds = new Set(), renamedIds = new Set(), importHiddenLayers = true) {
    const actions = new Map();
    const suppressed = new Set();
    const hiddenIds = (0, import_visibility_1.hiddenLayerIds)(roots, importHiddenLayers);
    const visit = (node, blockedByAncestor) => {
        var _a;
        const requested = (0, import_actions_1.normalizeImportAction)((_a = preferredActions.get(node.id)) !== null && _a !== void 0 ? _a : smartActionForNode(node));
        const commonList = requested === 'generate' && node.kind === 'commonList'
            ? (0, common_list_1.commonListPrefabForUrl)(node.commonListPrefab) : undefined;
        let preferred = requested;
        if (requested !== 'ignore' && requested !== 'empty') {
            if (forcedRenderIds.has(node.id))
                preferred = 'render';
            if (commonList || node.reason === 'prefab-reference')
                preferred = 'generate';
            preferred = (0, import_planner_1.normalizeFigmaSliceDecision)({ action: preferred, kind: node.kind,
                nineSlice: forcedRenderIds.has(node.id) }, node.patchCandidate).action;
        }
        const descendantHasProtectedBoundary = (child) => {
            var _a;
            return explicitIds.has(child.id)
                || renamedIds.has(child.id)
                || forcedRenderIds.has(child.id)
                || child.patchCandidate
                || child.reason === 'prefab-reference'
                || (((_a = preferredActions.get(child.id)) !== null && _a !== void 0 ? _a : child.action) === 'generate' && child.kind === 'commonList'
                    && Boolean((0, common_list_1.commonListPrefabForUrl)(child.commonListPrefab)))
                || child.children.some(descendantHasProtectedBoundary);
        };
        if (preferred === 'render'
            && node.reason === 'prefix-merge'
            && (0, import_actions_1.isMergedResourceName)(node.name)
            && !explicitIds.has(node.id)
            && !forcedRenderIds.has(node.id)
            && !node.patchCandidate
            && node.children.some(descendantHasProtectedBoundary)) {
            preferred = 'generate';
        }
        const action = blockedByAncestor || hiddenIds.has(node.id) ? 'ignore' : (0, import_actions_1.normalizeImportAction)(preferred);
        if (blockedByAncestor || hiddenIds.has(node.id)) {
            suppressed.add(node.id);
        }
        actions.set(node.id, action);
        const blocksChildren = blockedByAncestor || (0, import_actions_1.blocksDescendants)(action)
            || (Boolean(commonList) && action !== 'ignore')
            || (node.reason === 'prefab-reference' && action !== 'ignore');
        node.children.forEach((child) => visit(child, blocksChildren));
    };
    roots.forEach((node) => visit(node, false));
    return { actions, suppressed };
}
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoibW9kZWwuanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyIuLi8uLi8uLi9zb3VyY2UvcGFuZWxzL2RlZmF1bHQvbW9kZWwudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6Ijs7QUFhQSx3REFpREM7QUEyQ0QsNENBRUM7QUFFRCw0REFhQztBQUVELGdEQWFDO0FBRUQsa0RBVUM7QUFFRCxvREFhQztBQUVELG9EQWtCQztBQUVELHdEQXdCQztBQUVELG9EQWlCQztBQUVELDBEQW9EQztBQTNSRCx5REFNOEI7QUFFOUIsK0RBQWdHO0FBQ2hHLCtEQUF5RDtBQUN6RCxtREFBMkQ7QUFFM0QscUZBQXFGO0FBQ3JGLFNBQWdCLHNCQUFzQixDQUNsQyxLQUFvQixFQUNwQixnQkFBbUQsRUFDbkQsVUFBdUMsRUFDdkMsY0FBbUMsSUFBSSxHQUFHLEVBQUUsRUFDNUMsa0JBQWtCLEdBQUcsSUFBSTtJQUV6QixNQUFNLE9BQU8sR0FBRyxJQUFJLEdBQUcsQ0FBQyxnQkFBZ0IsQ0FBQyxDQUFDO0lBQzFDLE1BQU0sV0FBVyxHQUFHLElBQUksR0FBRyxFQUFVLENBQUM7SUFDdEMsTUFBTSxRQUFRLEdBQUcsQ0FBQyxHQUFHLFdBQVcsQ0FBQyxDQUFDLElBQUksQ0FBQyxDQUFDLEVBQUUsRUFBRSxFQUFFLENBQUMsT0FBTyxDQUFDLEdBQUcsQ0FBQyxFQUFFLENBQUMsS0FBSyxPQUFPLENBQUMsQ0FBQztJQUM1RSxJQUFJLENBQUMsVUFBVSxDQUFDLElBQUksSUFBSSxDQUFDLFFBQVE7UUFBRSxPQUFPLEVBQUUsSUFBSSxFQUFFLEtBQUssRUFBRSxnQkFBZ0IsRUFBRSxPQUFPLEVBQUUsV0FBVyxFQUFFLENBQUM7SUFDbEcsTUFBTSxNQUFNLEdBQUcsUUFBUSxDQUFDLENBQUMsQ0FBQyxJQUFBLGtDQUFjLEVBQUMsS0FBSyxFQUFFLGtCQUFrQixDQUFDLENBQUMsQ0FBQyxDQUFDLElBQUksR0FBRyxFQUFVLENBQUM7SUFDeEYsTUFBTSxjQUFjLEdBQUcsUUFBUSxDQUFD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QyxLQUFLLENBQUMsS0FBSyxFQUFFLGNBQWMsQ0FBQyxDQUFDLENBQUM7SUFDbkUsQ0FBQyxDQUFDO0lBQ0YsS0FBSyxDQUFDLE9BQU8sQ0FBQyxDQUFDLElBQUksRUFBRSxFQUFFLENBQUMsS0FBSyxDQUFDLElBQUksRUFBRSxLQUFLLENBQUMsQ0FBQyxDQUFDO0lBQzVDLE9BQU8sRUFBRSxPQUFPLEVBQUUsVUFBVSxFQUFFLENBQUM7QUFDbkMsQ0FBQyIsInNvdXJjZXNDb250ZW50IjpbImltcG9ydCB7XHJcbiAgICBibG9ja3NEZXNjZW5kYW50cyxcclxuICAgIGlzVGVybWluYWxBY3Rpb24sXHJcbiAgICBpc01lcmdlZFJlc291cmNlTmFtZSxcclxuICAgIGtpbmRGb3JJbXBvcnRBY3Rpb24sXHJcbiAgICBub3JtYWxpemVJbXBvcnRBY3Rpb24sXHJcbn0gZnJvbSAnLi4vLi4vaW1wb3J0LWFjdGlvbnMnO1xyXG5pbXBvcnQgdHlwZSB7IEltcG9ydEFjdGlvbiwgTm9kZUtpbmQsIFRyZWVOb2RlRHRvIH0gZnJvbSAnLi4vLi4vdHlwZXMnO1xyXG5pbXBvcnQgeyBhbmNlc3RvcnNPZkVtcHR5Tm9kZXMsIG5vcm1hbGl6ZUZpZ21hU2xpY2VEZWNpc2lvbiB9IGZyb20gJy4uLy4uL2ZpZ21hL2ltcG9ydC1wbGFubmVyJztcclxuaW1wb3J0IHsgaGlkZGVuTGF5ZXJJZHMgfSBmcm9tICcuLi8uLi9pbXBvcnQtdmlzaWJpbGl0eSc7XHJcbmltcG9ydCB7IGNvbW1vbkxpc3RQcmVmYWJGb3JVcmwgfSBmcm9tICcuLi8uLi9jb21tb24tbGlzdCc7XHJcblxyXG4vKiogUHJvamVjdCBjb21wbGV0ZWQgY2hvaWNlcyB3aXRob3V0IGNoYW5naW5nIHRoZSBzb3VyY2UgRFRPIG9yIHNhdmVkIHN0cmF0ZWdpZXMuICovXHJcbmV4cG9ydCBmdW5jdGlvbiBhcHBseUNvbW1vbkxpc3RQcmV2aWV3KFxyXG4gICAgcm9vdHM6IFRyZWVOb2RlRHRvW10sXHJcbiAgICBwcmVmZXJyZWRBY3Rpb25zOiBSZWFkb25seU1hcDxzdHJpbmcsIEltcG9ydEFjdGlvbj4sXHJcbiAgICBzZWxlY3Rpb25zOiBSZWFkb25seU1hcDxzdHJpbmcsIHN0cmluZz4sXHJcbiAgICBleHBsaWNpdElkczogUmVhZG9ubHlTZXQ8c3RyaW5nPiA9IG5ldyBTZXQoKSxcclxuICAgIGltcG9ydEhpZGRlbkxheWVycyA9IHRydWUsXHJcbik6IHsgdHJlZTogVHJlZU5vZGVEdG9bXTsgcHJlZmVycmVkQWN0aW9uczogTWFwPHN0cmluZywgSW1wb3J0QWN0aW9uPjsgc2VsZWN0ZWRJZHM6IFNldDxzdHJpbmc+IH0ge1xyXG4gICAgY29uc3QgYWN0aW9ucyA9IG5ldyBNYXAocHJlZmVycmVkQWN0aW9ucyk7XHJcbiAgICBjb25zdCBzZWxlY3RlZElkcyA9IG5ldyBTZXQ8c3RyaW5nPigpO1xyXG4gICAgY29uc3QgaGFzRW1wdHkgPSBbLi4uZXhwbGljaXRJZHNdLnNvbWUoKGlkKSA9PiBhY3Rpb25zLmdldChpZCkgPT09ICdlbXB0eScpO1xyXG4gICAgaWYgKCFzZWxlY3Rpb25zLnNpemUgJiYgIWhhc0VtcHR5KSByZXR1cm4geyB0cmVlOiByb290cywgcHJlZmVycmVkQWN0aW9uczogYWN0aW9ucywgc2VsZWN0ZWRJZHMgfTtcclxuICAgIGNvbnN0IGhpZGRlbiA9IGhhc0VtcHR5ID8gaGlkZGVuTGF5ZXJJZHMocm9vdHMsIGltcG9ydEhpZGRlbkxheWVycykgOiBuZXcgU2V0PHN0cmluZz4oKTtcclxuICAgIGNvbnN0IGVtcHR5QW5jZXN0b3JzID0gaGFzRW1wdHkgPyBhbmNlc3RvcnNPZkVtcHR5Tm9kZXMocm9vdHMsIChub2RlKSA9PiAoe1xyXG4gICAgICAgIGFjdGlvbjogaGlkZGVuLmhhcyhub2RlLmlkKSA/ICdpZ25vcmUnIDogYWN0aW9ucy5nZXQobm9kZS5pZCkgPz8gc21hcnRBY3Rpb25Gb3JOb2RlKG5vZGUpLFxyXG4gICAgICAgIGV4cGxpY2l0OiBleHBsaWNpdElkcy5oYXMobm9kZS5pZCksXHJcbiAgICAgICAgbmluZVNsaWNlOiBub2RlLnBhdGNoQ2FuZGlkYXRlLFxyXG4gICAgfSksIChub2RlKSA9PiBub2RlLnJlYXNvbiA9PT0gJ3ByZWZhYi1yZWZlcmVuY2UnXHJcbiAgICAgICAgfHwgKGFjdGlvbnMuZ2V0KG5vZGUuaWQpID09PSAnZ2VuZXJhdGUnICYmIEJvb2xlYW4oY29tbW9uTGlzdFByZWZhYkZvclVybChzZWxlY3Rpb25zLmdldChub2RlLmlkKSkpKSkgOiBuZXcgU2V0PHN0cmluZz4oKTtcclxuICAgIGNvbnN0IHZpc2l0ID0gKG5vZGU6IFRyZWVOb2RlRHRvLCBibG9ja2VkOiBib29sZWFuKTogeyBub2RlOiBUcmVlTm9kZUR0bzsgc2VsZWN0ZWQ6IGJvb2xlYW4gfSA9PiB7XHJcbiAgICAgICAgY29uc3QgYWN0aW9uID0gbm9ybWFsaXplSW1wb3J0QWN0aW9uKGFjdGlvbnMuZ2V0KG5vZGUuaWQpID8/IHNtYXJ0QWN0aW9uRm9yTm9kZShub2RlKSk7XHJcbiAgICAgICAgY29uc3QgcmVtZW1iZXJlZCA9IGNvbW1vbkxpc3RQcmVmYWJGb3JVcmwoc2VsZWN0aW9ucy5nZXQobm9kZS5pZCkpO1xyXG4gICAgICAgIGNvbnN0IHByZWZhYiA9ICFibG9ja2VkICYmIGFjdGlvbiA9PT0gJ2dlbmVyYXRlJyA/IHJlbWVtYmVyZWQgOiB1bmRlZmluZWQ7XHJcbiAgICAgICAgY29uc3QgdGVybWluYWwgPSBibG9ja2VkIHx8IGFjdGlvbiA9PT0gJ2lnbm9yZScgfHwgQm9vbGVhbihwcmVmYWIpXHJcbiAgICAgICAgICAgIHx8IChub2RlLnJlYXNvbiA9PT0gJ3ByZWZhYi1yZWZlcmVuY2UnICYmICFyZW1lbWJlcmVkKVxyXG4gICAgICAgICAgICB8fCAoZXhwbGljaXRJZHMuaGFzKG5vZGUuaWQpICYmIGlzVGVybWluYWxBY3Rpb24oYWN0aW9uKSk7XHJcbiAgICAgICAgY29uc3QgY2hpbGRyZW4gPSBub2RlLmNoaWxkcmVuLm1hcCgoY2hpbGQpID0+IHZpc2l0KGNoaWxkLCB0ZXJtaW5hbCkpO1xyXG4gICAgICAgIGNvbnN0IHNlbGVjdGVkID0gQm9vbGVhbihwcmVmYWIpIHx8IGNoaWxkcmVuLnNvbWUoKGNoaWxkKSA9PiBjaGlsZC5zZWxlY3RlZCk7XHJcbiAgICAgICAgY29uc3QgY2xvbmUgPSB7IC4uLm5vZGUsIGNvbW1vbkxpc3RQcmVmYWI6IHJlbWVtYmVyZWQ/LnVybCwgY2hpbGRyZW46IGNoaWxkcmVuLm1hcCgoY2hpbGQpID0+IGNoaWxkLm5vZGUpIH07XHJcbiAgICAgICAgaWYgKHJlbWVtYmVyZWQpIGNsb25lLmFjdGlvbiA9IGFjdGlvbjtcclxuICAgICAgICBpZiAocmVtZW1iZXJlZCAmJiBub2RlLnJlYXNvbiA9PT0gJ3ByZWZhYi1yZWZlcmVuY2UnKSB7XHJcbiAgICAgICAgICAgIGNsb25lLnJlYXNvbiA9ICd1c2VyLW92ZXJyaWRlJztcclxuICAgICAgICAgICAgY2xvbmUud2FybmluZyA9IHVuZGVmaW5lZDtcclxuICAgICAgICB9XHJcbiAgICAgICAgaWYgKHByZWZhYikge1xyXG4gICAgICAgICAgICBzZWxlY3RlZElkcy5hZGQobm9kZS5pZCk7XHJcbiAgICAgICAgICAgIGFjdGlvbnMuc2V0KG5vZGUuaWQsICdnZW5lcmF0ZScpO1xyXG4gICAgICAgICAgICBPYmplY3QuYXNzaWduKGNsb25lLCB7IGFjdGlvbjogJ2dlbmVyYXRlJywga2luZDogJ2NvbW1vbkxpc3QnLCBjb21tb25MaXN0UHJlZmFiOiBwcmVmYWIudXJsLFxyXG4gICAgICAgICAgICAgICAgcGF0Y2hDYW5kaWRhdGU6IGZhbHNlLCBzbGljZU1vZGU6IHVuZGVmaW5lZCwgcmVuZGVyU3VidHJlZTogZmFsc2UsIGZvbGQ6IHVuZGVmaW5lZCxcclxuICAgICAgICAgICAgICAgIGFic29yYmVkTm9kZUlkczogdW5kZWZpbmVkIH0pO1xyXG4gICAgICAgIH0gZWxzZSBpZiAoIWJsb2NrZWQgJiYgIWV4cGxpY2l0SWRzLmhhcyhub2RlLmlkKSAmJiAoc2VsZWN0ZWQgfHwgKGVtcHR5QW5jZXN0b3JzLmhhcyhub2RlLmlkKVxyXG4gICAgICAgICAgICAmJiAoYWN0aW9uID09PSAncmVuZGVyJyB8fCBub2RlLnBhdGNoQ2FuZGlkYXRlIHx8IG5vZGUuZm9sZCkpKSkge1xyXG4gICAgICAgICAgICBhY3Rpb25zLnNldChub2RlLmlkLCAnZ2VuZXJhdGUnKTtcclxuICAgICAgICAgICAgT2JqZWN0LmFzc2lnbihjbG9uZSwgeyBhY3Rpb246ICdnZW5lcmF0ZScsIHBhdGNoQ2FuZGlkYXRlOiBmYWxzZSwgc2xpY2VNb2RlOiB1bmRlZmluZWQsXHJcbiAgICAgICAgICAgICAgICByZW5kZXJTdWJ0cmVlOiBmYWxzZSwgZm9sZDogdW5kZWZpbmVkLCBhYnNvcmJlZE5vZGVJZHM6IHVuZGVmaW5lZCwgcmVhc29uOiAnZGVmYXVsdC1nZW5lcmF0ZScsXHJcbiAgICAgICAgICAgICAgICB3YXJuaW5nOiBzZWxlY3RlZCA/ICflhoXpg6jlt7LpgInmi6nlhazlhbEgTGlzdCDpooTliLbkvZPvvIzkv53nlZnoioLngrnnu5PmnoQnIDogdW5kZWZpbmVkIH0pO1xyXG4gICAgICAgIH1cclxuICAgICAgICByZXR1cm4geyBub2RlOiBjbG9uZSwgc2VsZWN0ZWQgfTtcclxuICAgIH07XHJcbiAgICByZXR1cm4geyB0cmVlOiByb290cy5tYXAoKG5vZGUpID0+IHZpc2l0KG5vZGUsIGZhbHNlKS5ub2RlKSwgcHJlZmVycmVkQWN0aW9uczogYWN0aW9ucywgc2VsZWN0ZWRJZHMgfTtcclxufVxyXG5cclxuZXhwb3J0IGludGVyZmFjZSBOb2RlU3RyYXRlZ3lTdW1tYXJ5IHtcclxuICAgIHN0cmF0ZWd5Pzogc3RyaW5nO1xyXG4gICAgd2FybmluZz86IHN0cmluZztcclxufVxyXG5cclxuY29uc3QgUkVBU09OX0xBQkVMUzogUmVjb3JkPE5vbk51bGxhYmxlPFRyZWVOb2RlRHRvWydyZWFzb24nXT4sIHN0cmluZz4gPSB7XHJcbiAgICBpZ25vcmVkOiAn6IqC54K55bey5b+955WlJyxcclxuICAgICdlbXB0eS1ub2RlJzogJ+WPquS/neeVmeiKgueCueWQjeWSjOeUu+ahhu+8jOS4jeWvvOWFpeiHqui6q+WGheWuueaIluWtkOiKgueCueOAgicsXHJcbiAgICAncHJlZmFiLXJlZmVyZW5jZSc6ICflvJXnlKjpobnnm67lt7LmnIkgUHJlZmFiJyxcclxuICAgICdyb290LXN0cnVjdHVyZSc6ICfkv53nlZnmoLnoioLngrnnu5PmnoQnLFxyXG4gICAgJ21hbnVhbC1leHBvcnQnOiAnRmlnbWEgRXhwb3J0IOi1hOa6kOi+ueeVjCcsXHJcbiAgICAnc2xpY2UtcmVzb3VyY2UnOiAn5LiJL+S5neWuq+i1hOa6kOi+ueeVjCcsXHJcbiAgICAncHJlZml4LW1lcmdlJzogJ2ljb25fL2ltZ18g5pW05bGC6LWE5rqQ6L6555WMJyxcclxuICAgICdwcmVmaXgtbWVyZ2Utc2xpY2UtY29uZmxpY3QnOiAn5L+d55WZ5YaF6YOo54us56uL5LiJL+S5neWuq+i1hOa6kCcsXHJcbiAgICAncHJlZml4LW1lcmdlLW92ZXJyaWRlLWNvbmZsaWN0JzogJ+S/neeVmeWtkOWxguaJi+WKqOetlueVpeaIluWRveWQjScsXHJcbiAgICAnc2VtYW50aWMtY29udGFpbmVyJzogJ+S/neeVmeivreS5ieWuueWZqCcsXHJcbiAgICAnZWRpdGFibGUtdGV4dCc6ICfkv53nlZnlj6/nvJbovpHmloflrZcnLFxyXG4gICAgJ3NpbmdsZS1pbWFnZS1mb2xkJzogJ+WNleWbvueJh+WMheijheWxguWPr+aKmOWPoCcsXHJcbiAgICAnc2luZ2xlLXRleHQtZm9sZCc6ICfljZXmloflrZfljIXoo4XlsYLlj6/mipjlj6AnLFxyXG4gICAgJ2JhY2tncm91bmQtcHJvbW90aW9uJzogJ+iDjOaZr+WPr+aPkOWNh+WIsOeItuiKgueCuScsXHJcbiAgICAndmlzdWFsLWZhbGxiYWNrJzogJ+e6r+inhuinieWtkOagkeS9v+eUqCBQTkcnLFxyXG4gICAgJ2RlZmF1bHQtZ2VuZXJhdGUnOiAn5L+d55WZ5Y+v57yW6L6R57uT5p6EJyxcclxuICAgICd1c2VyLW92ZXJyaWRlJzogJ+eUqOaIt+aYvuW8j+imhueblicsXHJcbn07XHJcblxyXG5jb25zdCBGT0xEX0xBQkVMUzogUmVjb3JkPE5vbk51bGxhYmxlPFRyZWVOb2RlRHRvWydmb2xkJ10+LCBzdHJpbmc+ID0ge1xyXG4gICAgJ3NpbmdsZS1pbWFnZSc6ICfmipjlj6DljZXlm77niYflrZDlsYInLFxyXG4gICAgJ3NpbmdsZS10ZXh0JzogJ+aKmOWPoOWNleaWh+Wtl+WtkOWxgicsXHJcbiAgICBiYWNrZ3JvdW5kOiAn5o+Q5Y2H6IOM5pmv5a2Q5bGCJyxcclxufTtcclxuXHJcbmNvbnN0IFZFQ1RPUl9OT0RFX1RZUEVTID0gbmV3IFNldChbXHJcbiAgICAnVkVDVE9SJyxcclxuICAgICdCT09MRUFOX09QRVJBVElPTicsXHJcbiAgICAnU1RBUicsXHJcbiAgICAnTElORScsXHJcbiAgICAnUkVHVUxBUl9QT0xZR09OJyxcclxuICAgICdSRUNUQU5HTEUnLFxyXG4gICAgJ0VMTElQU0UnLFxyXG5dKTtcclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBpc1ZlY3Rvck5vZGVUeXBlKHR5cGU6IHN0cmluZyk6IGJvb2xlYW4ge1xyXG4gICAgcmV0dXJuIFZFQ1RPUl9OT0RFX1RZUEVTLmhhcyh0eXBlKTtcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIHJlcmVuZGVyUHJlc2VydmluZ1Njcm9sbChcclxuICAgIHRhcmdldDogeyBzY3JvbGxUb3A6IG51bWJlcjsgc2Nyb2xsTGVmdDogbnVtYmVyIH0sXHJcbiAgICByZW5kZXI6ICgpID0+IHZvaWQsXHJcbiAgICByZXNldCA9IGZhbHNlLFxyXG4pOiB2b2lkIHtcclxuICAgIGNvbnN0IHNjcm9sbFRvcCA9IHJlc2V0ID8gMCA6IHRhcmdldC5zY3JvbGxUb3A7XHJcbiAgICBjb25zdCBzY3JvbGxMZWZ0ID0gcmVzZXQgPyAwIDogdGFyZ2V0LnNjcm9sbExlZnQ7XHJcbiAgICB0cnkge1xyXG4gICAgICAgIHJlbmRlcigpO1xyXG4gICAgfSBmaW5hbGx5IHtcclxuICAgICAgICB0YXJnZXQuc2Nyb2xsVG9wID0gc2Nyb2xsVG9wO1xyXG4gICAgICAgIHRhcmdldC5zY3JvbGxMZWZ0ID0gc2Nyb2xsTGVmdDtcclxuICAgIH1cclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIHNtYXJ0QWN0aW9uRm9yTm9kZShub2RlOiBUcmVlTm9kZUR0byk6IEltcG9ydEFjdGlvbiB7XHJcbiAgICAvLyBPbmx5IGEgc2F2ZWQgb3IgbmV3bHkgc2VsZWN0ZWQgcGVyLW5vZGUgb3ZlcnJpZGUgbWF5IGNob29zZSBhbiBlbXB0eSBmcmFtZS5cclxuICAgIGNvbnN0IGluZmVycmVkID0gbm9kZS5hY3Rpb24gPT09ICdlbXB0eScgPyAnZ2VuZXJhdGUnIDogbm9ybWFsaXplSW1wb3J0QWN0aW9uKG5vZGUuYWN0aW9uKTtcclxuICAgIGlmIChub2RlLnJlYXNvbiA9PT0gJ3ByZWZhYi1yZWZlcmVuY2UnICYmIGluZmVycmVkICE9PSAnaWdub3JlJykgcmV0dXJuICdnZW5lcmF0ZSc7XHJcbiAgICBpZiAobm9kZS5wYXRjaENhbmRpZGF0ZSkgcmV0dXJuIG5vcm1hbGl6ZUZpZ21hU2xpY2VEZWNpc2lvbih7IGFjdGlvbjogaW5mZXJyZWQsIGtpbmQ6IG5vZGUua2luZCwgbmluZVNsaWNlOiBmYWxzZSB9LCB0cnVlKS5hY3Rpb247XHJcbiAgICBjb25zdCByZW5kZXJTdWJ0cmVlID0gQm9vbGVhbihub2RlLnJlbmRlclN1YnRyZWUpIHx8IChub2RlLmFjdGlvbiBhcyB1bmtub3duKSA9PT0gJ21lcmdlJztcclxuICAgIGlmIChpc1ZlY3Rvck5vZGVUeXBlKG5vZGUudHlwZSkgJiYgaW5mZXJyZWQgIT09ICdpZ25vcmUnKSB7XHJcbiAgICAgICAgcmV0dXJuICdyZW5kZXInO1xyXG4gICAgfVxyXG4gICAgaWYgKG5vZGUuY2hpbGRyZW4ubGVuZ3RoICYmIGlzVGVybWluYWxBY3Rpb24oaW5mZXJyZWQpICYmICFyZW5kZXJTdWJ0cmVlKSB7XHJcbiAgICAgICAgcmV0dXJuICdnZW5lcmF0ZSc7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gaW5mZXJyZWQ7XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBkZWZhdWx0TmluZVNsaWNlSWRzKHJvb3RzOiBUcmVlTm9kZUR0b1tdKTogU2V0PHN0cmluZz4ge1xyXG4gICAgY29uc3QgcmVzdWx0ID0gbmV3IFNldDxzdHJpbmc+KCk7XHJcbiAgICBjb25zdCB2aXNpdCA9IChub2RlOiBUcmVlTm9kZUR0byk6IHZvaWQgPT4ge1xyXG4gICAgICAgIGlmIChub2RlLnBhdGNoQ2FuZGlkYXRlKSB7XHJcbiAgICAgICAgICAgIHJlc3VsdC5hZGQobm9kZS5pZCk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIG5vZGUuY2hpbGRyZW4uZm9yRWFjaCh2aXNpdCk7XHJcbiAgICB9O1xyXG4gICAgcm9vdHMuZm9yRWFjaCh2aXNpdCk7XHJcbiAgICByZXR1cm4gcmVzdWx0O1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gYWN0aW9uT3B0aW9uc0Zvck5vZGUobm9kZTogVHJlZU5vZGVEdG8pOiBBcnJheTxbSW1wb3J0QWN0aW9uLCBzdHJpbmddPiB7XHJcbiAgICBjb25zdCBlbXB0eTogW0ltcG9ydEFjdGlvbiwgc3RyaW5nXSA9IFsnZW1wdHknLCAn56m66IqC54K5J107XHJcbiAgICBpZiAoIWNvbW1vbkxpc3RQcmVmYWJGb3JVcmwobm9kZS5jb21tb25MaXN0UHJlZmFiKSkge1xyXG4gICAgICAgIGlmIChub2RlLnJlYXNvbiA9PT0gJ3ByZWZhYi1yZWZlcmVuY2UnKSByZXR1cm4gW1snaWdub3JlJywgJ+W/veeVpSddLCBbJ2dlbmVyYXRlJywgJ+W8leeUqCBQcmVmYWInXSwgZW1wdHldO1xyXG4gICAgICAgIGlmIChub2RlLnBhdGNoQ2FuZGlkYXRlKSByZXR1cm4gW1snaWdub3JlJywgJ+W/veeVpSddLCBbJ3JlbmRlcicsICdGaWdtYSDkuIkv5Lmd5a6rJ10sIGVtcHR5XTtcclxuICAgIH1cclxuICAgIHJldHVybiBbXHJcbiAgICAgICAgWydpZ25vcmUnLCAn5b+955WlJ10sXHJcbiAgICAgICAgWydnZW5lcmF0ZScsICfnlJ/miJAnXSxcclxuICAgICAgICBbJ3JlbmRlcicsIGlzVmVjdG9yTm9kZVR5cGUobm9kZS50eXBlKSA/ICdQTkcgU3ByaXRlJyA6ICdQTkcg5pW05bGCJ10sXHJcbiAgICAgICAgWyd0cmFuc2Zvcm0nLCAn5pu05pawJ10sXHJcbiAgICAgICAgZW1wdHksXHJcbiAgICBdO1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24ga2luZE9wdGlvbnNGb3JBY3Rpb24oYWN0aW9uOiBJbXBvcnRBY3Rpb24pOiBBcnJheTxbTm9kZUtpbmQsIHN0cmluZ10+IHtcclxuICAgIGlmIChhY3Rpb24gPT09ICdlbXB0eScpIHJldHVybiBbWydub2RlJywgJ05vZGUnXV07XHJcbiAgICBpZiAoYWN0aW9uID09PSAncmVuZGVyJykge1xyXG4gICAgICAgIHJldHVybiBbXHJcbiAgICAgICAgICAgIFsnc3ByaXRlJywgJ1Nwcml0ZSddLFxyXG4gICAgICAgICAgICBbJ2J1dHRvbicsICdCdXR0b24nXSxcclxuICAgICAgICBdO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIFtcclxuICAgICAgICBbJ2F1dG8nLCAn6Ieq5YqoJ10sXHJcbiAgICAgICAgWydub2RlJywgJ05vZGUnXSxcclxuICAgICAgICBbJ3Nwcml0ZScsICdTcHJpdGUnXSxcclxuICAgICAgICBbJ2xhYmVsJywgJ0xhYmVsJ10sXHJcbiAgICAgICAgWydyaWNoVGV4dCcsICdSaWNoVGV4dCddLFxyXG4gICAgICAgIFsnYnV0dG9uJywgJ0J1dHRvbiddLFxyXG4gICAgICAgIC4uLihhY3Rpb24gPT09ICdnZW5lcmF0ZScgPyBbWydjb21tb25MaXN0JywgJ+WFrOWFsSBMaXN0IOmihOWItuS9kyddIGFzIFtOb2RlS2luZCwgc3RyaW5nXV0gOiBbXSksXHJcbiAgICAgICAgWydsYXlvdXQnLCAnTGF5b3V0J10sXHJcbiAgICBdO1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gc3RyYXRlZ3lTdW1tYXJ5Rm9yTm9kZShcclxuICAgIG5vZGU6IFRyZWVOb2RlRHRvLFxyXG4gICAgZXhwbGljaXQgPSBmYWxzZSxcclxuICAgIGFjdGlvbiA9IG5vZGUuYWN0aW9uLFxyXG4pOiBOb2RlU3RyYXRlZ3lTdW1tYXJ5IHtcclxuICAgIGlmIChhY3Rpb24gPT09ICdlbXB0eScpIHJldHVybiB7IHN0cmF0ZWd5OiBSRUFTT05fTEFCRUxTWydlbXB0eS1ub2RlJ10gfTtcclxuICAgIGNvbnN0IGNvbW1vbkxpc3QgPSBjb21tb25MaXN0UHJlZmFiRm9yVXJsKG5vZGUuY29tbW9uTGlzdFByZWZhYik7XHJcbiAgICBpZiAoY29tbW9uTGlzdCAmJiBub2RlLmFjdGlvbiA9PT0gJ2dlbmVyYXRlJyAmJiBub2RlLmtpbmQgPT09ICdjb21tb25MaXN0JykgcmV0dXJuIHsgc3RyYXRlZ3k6IGDlhazlhbEgTGlzdCDpooTliLbkvZMgwrcgJHtjb21tb25MaXN0Lm5hbWV9YCxcclxuICAgICAgICB3YXJuaW5nOiAn5byV55So6aG555uu5bey5pyJ6aKE5Yi25L2T77yM5Y6f6K6+6K6h5a2Q6IqC54K55LiN5YaN5Y2V54us5a+85YWlJyB9O1xyXG4gICAgY29uc3QgZGV0YWlsczogc3RyaW5nW10gPSBbXTtcclxuICAgIGNvbnN0IHJlYXNvbiA9IG5vZGUucmVhc29uID09PSAncHJlZmFiLXJlZmVyZW5jZScgPyBub2RlLnJlYXNvblxyXG4gICAgICAgIDogbm9kZS5wYXRjaENhbmRpZGF0ZSA/ICdzbGljZS1yZXNvdXJjZScgOiBleHBsaWNpdCA/ICd1c2VyLW92ZXJyaWRlJyA6IG5vZGUucmVhc29uO1xyXG4gICAgaWYgKHJlYXNvbikge1xyXG4gICAgICAgIGRldGFpbHMucHVzaChSRUFTT05fTEFCRUxTW3JlYXNvbl0pO1xyXG4gICAgfVxyXG4gICAgaWYgKG5vZGUucGF0Y2hDYW5kaWRhdGUpIGRldGFpbHMucHVzaCgnRmlnbWEg5YiG54mH5LyY5YWIIMK3IOaMiSBGaWdtYSDljp/lp4vovrnnlYzlr7zlhaUnKTtcclxuICAgIGlmIChub2RlLmZvbGQgJiYgIWV4cGxpY2l0KSB7XHJcbiAgICAgICAgY29uc3QgYWJzb3JiZWQgPSBub2RlLmFic29yYmVkTm9kZUlkcz8ubGVuZ3RoID8/IDA7XHJcbiAgICAgICAgZGV0YWlscy5wdXNoKGAke0ZPTERfTEFCRUxTW25vZGUuZm9sZF1977yM5ZC45pS2ICR7YWJzb3JiZWR9IOS4quWtkOWxgmApO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIHtcclxuICAgICAgICBzdHJhdGVneTogZGV0YWlscy5sZW5ndGggPyBkZXRhaWxzLmpvaW4oJyDCtyAnKSA6IHVuZGVmaW5lZCxcclxuICAgICAgICB3YXJuaW5nOiBub2RlLndhcm5pbmcsXHJcbiAgICB9O1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gZWZmZWN0aXZlS2luZEZvck5vZGUoXHJcbiAgICBub2RlOiBUcmVlTm9kZUR0byxcclxuICAgIHNlbGVjdGVkS2luZDogTm9kZUtpbmQsXHJcbiAgICBhY3Rpb246IEltcG9ydEFjdGlvbixcclxuICAgIG5pbmVTbGljZSA9IGZhbHNlLFxyXG4pOiBOb2RlS2luZCB7XHJcbiAgICBpZiAoYWN0aW9uID09PSAnZW1wdHknKSByZXR1cm4gJ25vZGUnO1xyXG4gICAgaWYgKHNlbGVjdGVkS2luZCA9PT0gJ2NvbW1vbkxpc3QnICYmIGFjdGlvbiAhPT0gJ2dlbmVyYXRlJykge1xyXG4gICAgICAgIHJldHVybiBhY3Rpb24gPT09ICdyZW5kZXInIHx8IG5pbmVTbGljZSB8fCBub2RlLnBhdGNoQ2FuZGlkYXRlID8gJ3Nwcml0ZScgOiAnbm9kZSc7XHJcbiAgICB9XHJcbiAgICBpZiAoc2VsZWN0ZWRLaW5kID09PSAnY29tbW9uTGlzdCcgJiYgIW5pbmVTbGljZSAmJiAhbm9kZS5wYXRjaENhbmRpZGF0ZSkgcmV0dXJuICdjb21tb25MaXN0JztcclxuICAgIGlmIChub2RlLnJlYXNvbiA9PT0gJ3ByZWZhYi1yZWZlcmVuY2UnICYmIGFjdGlvbiAhPT0gJ2lnbm9yZScpIHJldHVybiAnbm9kZSc7XHJcbiAgICBjb25zdCByZXNvbHZlZEtpbmQgPSBzZWxlY3RlZEtpbmQgPT09ICdhdXRvJ1xyXG4gICAgICAgID8gbm9kZS5raW5kID09PSAnYXV0bycgPyAnbm9kZScgOiBub2RlLmtpbmRcclxuICAgICAgICA6IHNlbGVjdGVkS2luZDtcclxuICAgIGNvbnN0IGRlY2lzaW9uID0gbm9ybWFsaXplRmlnbWFTbGljZURlY2lzaW9uKHsgYWN0aW9uLCBraW5kOiByZXNvbHZlZEtpbmQsIG5pbmVTbGljZSB9LCBub2RlLnBhdGNoQ2FuZGlkYXRlKTtcclxuICAgIHJldHVybiBraW5kRm9ySW1wb3J0QWN0aW9uKGRlY2lzaW9uLmtpbmQsIGRlY2lzaW9uLmFjdGlvbiwgZGVjaXNpb24ubmluZVNsaWNlKTtcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIHJlc29sdmVFZmZlY3RpdmVBY3Rpb25zKFxyXG4gICAgcm9vdHM6IFRyZWVOb2RlRHRvW10sXHJcbiAgICBwcmVmZXJyZWRBY3Rpb25zOiBSZWFkb25seU1hcDxzdHJpbmcsIEltcG9ydEFjdGlvbj4sXHJcbiAgICBmb3JjZWRSZW5kZXJJZHM6IFJlYWRvbmx5U2V0PHN0cmluZz4gPSBuZXcgU2V0KCksXHJcbiAgICBleHBsaWNpdElkczogUmVhZG9ubHlTZXQ8c3RyaW5nPiA9IG5ldyBTZXQoKSxcclxuICAgIHJlbmFtZWRJZHM6IFJlYWRvbmx5U2V0PHN0cmluZz4gPSBuZXcgU2V0KCksXHJcbiAgICBpbXBvcnRIaWRkZW5MYXllcnMgPSB0cnVlLFxyXG4pOiB7IGFjdGlvbnM6IE1hcDxzdHJpbmcsIEltcG9ydEFjdGlvbj47IHN1cHByZXNzZWQ6IFNldDxzdHJpbmc+IH0ge1xyXG4gICAgY29uc3QgYWN0aW9ucyA9IG5ldyBNYXA8c3RyaW5nLCBJbXBvcnRBY3Rpb24+KCk7XHJcbiAgICBjb25zdCBzdXBwcmVzc2VkID0gbmV3IFNldDxzdHJpbmc+KCk7XHJcbiAgICBjb25zdCBoaWRkZW5JZHMgPSBoaWRkZW5MYXllcklkcyhyb290cywgaW1wb3J0SGlkZGVuTGF5ZXJzKTtcclxuICAgIGNvbnN0IHZpc2l0ID0gKG5vZGU6IFRyZWVOb2RlRHRvLCBibG9ja2VkQnlBbmNlc3RvcjogYm9vbGVhbik6IHZvaWQgPT4ge1xyXG4gICAgICAgIGNvbnN0IHJlcXVlc3RlZCA9IG5vcm1hbGl6ZUltcG9ydEFjdGlvbihwcmVmZXJyZWRBY3Rpb25zLmdldChub2RlLmlkKSA/PyBzbWFydEFjdGlvbkZvck5vZGUobm9kZSkpO1xyXG4gICAgICAgIGNvbnN0IGNvbW1vbkxpc3QgPSByZXF1ZXN0ZWQgPT09ICdnZW5lcmF0ZScgJiYgbm9kZS5raW5kID09PSAnY29tbW9uTGlzdCdcclxuICAgICAgICAgICAgPyBjb21tb25MaXN0UHJlZmFiRm9yVXJsKG5vZGUuY29tbW9uTGlzdFByZWZhYikgOiB1bmRlZmluZWQ7XHJcbiAgICAgICAgbGV0IHByZWZlcnJlZCA9IHJlcXVlc3RlZDtcclxuICAgICAgICBpZiAocmVxdWVzdGVkICE9PSAnaWdub3JlJyAmJiByZXF1ZXN0ZWQgIT09ICdlbXB0eScpIHtcclxuICAgICAgICAgICAgaWYgKGZvcmNlZFJlbmRlcklkcy5oYXMobm9kZS5pZCkpIHByZWZlcnJlZCA9ICdyZW5kZXInO1xyXG4gICAgICAgICAgICBpZiAoY29tbW9uTGlzdCB8fCBub2RlLnJlYXNvbiA9PT0gJ3ByZWZhYi1yZWZlcmVuY2UnKSBwcmVmZXJyZWQgPSAnZ2VuZXJhdGUnO1xyXG4gICAgICAgICAgICBwcmVmZXJyZWQgPSBub3JtYWxpemVGaWdtYVNsaWNlRGVjaXNpb24oeyBhY3Rpb246IHByZWZlcnJlZCwga2luZDogbm9kZS5raW5kLFxyXG4gICAgICAgICAgICAgICAgbmluZVNsaWNlOiBmb3JjZWRSZW5kZXJJZHMuaGFzKG5vZGUuaWQpIH0sIG5vZGUucGF0Y2hDYW5kaWRhdGUpLmFjdGlvbjtcclxuICAgICAgICB9XHJcbiAgICAgICAgY29uc3QgZGVzY2VuZGFudEhhc1Byb3RlY3RlZEJvdW5kYXJ5ID0gKGNoaWxkOiBUcmVlTm9kZUR0byk6IGJvb2xlYW4gPT5cclxuICAgICAgICAgICAgZXhwbGljaXRJZHMuaGFzKGNoaWxkLmlkKVxyXG4gICAgICAgICAgICB8fCByZW5hbWVkSWRzLmhhcyhjaGlsZC5pZClcclxuICAgICAgICAgICAgfHwgZm9yY2VkUmVuZGVySWRzLmhhcyhjaGlsZC5pZClcclxuICAgICAgICAgICAgfHwgY2hpbGQucGF0Y2hDYW5kaWRhdGVcclxuICAgICAgICAgICAgfHwgY2hpbGQucmVhc29uID09PSAncHJlZmFiLXJlZmVyZW5jZSdcclxuICAgICAgICAgICAgfHwgKChwcmVmZXJyZWRBY3Rpb25zLmdldChjaGlsZC5pZCkgPz8gY2hpbGQuYWN0aW9uKSA9PT0gJ2dlbmVyYXRlJyAmJiBjaGlsZC5raW5kID09PSAnY29tbW9uTGlzdCdcclxuICAgICAgICAgICAgICAgICYmIEJvb2xlYW4oY29tbW9uTGlzdFByZWZhYkZvclVybChjaGlsZC5jb21tb25MaXN0UHJlZmFiKSkpXHJcbiAgICAgICAgICAgIHx8IGNoaWxkLmNoaWxkcmVuLnNvbWUoZGVzY2VuZGFudEhhc1Byb3RlY3RlZEJvdW5kYXJ5KTtcclxuICAgICAgICBpZiAocHJlZmVycmVkID09PSAncmVuZGVyJ1xyXG4gICAgICAgICAgICAmJiBub2RlLnJlYXNvbiA9PT0gJ3ByZWZpeC1tZXJnZSdcclxuICAgICAgICAgICAgJiYgaXNNZXJnZWRSZXNvdXJjZU5hbWUobm9kZS5uYW1lKVxyXG4gICAgICAgICAgICAmJiAhZXhwbGljaXRJZHMuaGFzKG5vZGUuaWQpXHJcbiAgICAgICAgICAgICYmICFmb3JjZWRSZW5kZXJJZHMuaGFzKG5vZGUuaWQpXHJcbiAgICAgICAgICAgICYmICFub2RlLnBhdGNoQ2FuZGlkYXRlXHJcbiAgICAgICAgICAgICYmIG5vZGUuY2hpbGRyZW4uc29tZShkZXNjZW5kYW50SGFzUHJvdGVjdGVkQm91bmRhcnkpKSB7XHJcbiAgICAgICAgICAgIHByZWZlcnJlZCA9ICdnZW5lcmF0ZSc7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IGFjdGlvbiA9IGJsb2NrZWRCeUFuY2VzdG9yIHx8IGhpZGRlbklkcy5oYXMobm9kZS5pZCkgPyAnaWdub3JlJyA6IG5vcm1hbGl6ZUltcG9ydEFjdGlvbihwcmVmZXJyZWQpO1xyXG4gICAgICAgIGlmIChibG9ja2VkQnlBbmNlc3RvciB8fCBoaWRkZW5JZHMuaGFzKG5vZGUuaWQpKSB7XHJcbiAgICAgICAgICAgIHN1cHByZXNzZWQuYWRkKG5vZGUuaWQpO1xyXG4gICAgICAgIH1cclxuICAgICAgICBhY3Rpb25zLnNldChub2RlLmlkLCBhY3Rpb24pO1xyXG4gICAgICAgIGNvbnN0IGJsb2Nrc0NoaWxkcmVuID0gYmxvY2tlZEJ5QW5jZXN0b3IgfHwgYmxvY2tzRGVzY2VuZGFudHMoYWN0aW9uKVxyXG4gICAgICAgICAgICB8fCAoQm9vbGVhbihjb21tb25MaXN0KSAmJiBhY3Rpb24gIT09ICdpZ25vcmUnKVxyXG4gICAgICAgICAgICB8fCAobm9kZS5yZWFzb24gPT09ICdwcmVmYWItcmVmZXJlbmNlJyAmJiBhY3Rpb24gIT09ICdpZ25vcmUnKTtcclxuICAgICAgICBub2RlLmNoaWxkcmVuLmZvckVhY2goKGNoaWxkKSA9PiB2aXNpdChjaGlsZCwgYmxvY2tzQ2hpbGRyZW4pKTtcclxuICAgIH07XHJcbiAgICByb290cy5mb3JFYWNoKChub2RlKSA9PiB2aXNpdChub2RlLCBmYWxzZSkpO1xyXG4gICAgcmV0dXJuIHsgYWN0aW9ucywgc3VwcHJlc3NlZCB9O1xyXG59XHJcbiJdfQ==