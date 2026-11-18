"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.semanticRoleForNode = semanticRoleForNode;
exports.normalizeFigmaSliceDecision = normalizeFigmaSliceDecision;
exports.normalizePrefabDecision = normalizePrefabDecision;
exports.resolveAutomaticMergeDecisions = resolveAutomaticMergeDecisions;
exports.compileImportPlan = compileImportPlan;
exports.annotateTreeWithImportPlan = annotateTreeWithImportPlan;
exports.importPlanReasonText = importPlanReasonText;
const analyzer_1 = require("./analyzer");
const import_actions_1 = require("../import-actions");
const CONTAINER_TYPES = new Set([
    'DOCUMENT',
    'CANVAS',
    'FRAME',
    'GROUP',
    'SECTION',
    'COMPONENT',
    'COMPONENT_SET',
    'INSTANCE',
]);
const SCROLL_DIRECTIONS = new Set([
    'HORIZONTAL_SCROLLING',
    'VERTICAL_SCROLLING',
    'HORIZONTAL_AND_VERTICAL_SCROLLING',
    'HORIZONTAL',
    'VERTICAL',
    'BOTH',
]);
const ROLE_PREFIX = /^(panel|list|layout|btn|button|img|image|icon|bg|sprite|txt|text|label)(?:_|$)/i;
function normalizedName(node) {
    return node.name.trim().normalize('NFKC');
}
function semanticRoleForNode(node, isRoot = false) {
    if (isRoot) {
        return 'root';
    }
    const name = normalizedName(node);
    const lower = name.toLocaleLowerCase('en-US');
    if (lower === 'view')
        return 'view';
    if (lower === 'content')
        return 'content';
    const match = ROLE_PREFIX.exec(lower);
    switch (match === null || match === void 0 ? void 0 : match[1]) {
        case 'panel': return 'panel';
        case 'list': return 'list';
        case 'layout': return 'layout';
        case 'btn':
        case 'button': return 'button';
        case 'img':
        case 'image':
        case 'icon':
        case 'bg':
        case 'sprite': return 'image';
        case 'txt':
        case 'text':
        case 'label': return 'text';
        default: return 'unknown';
    }
}
function defaultDecision(node) {
    return {
        action: (0, analyzer_1.inferAction)(node),
        kind: (0, analyzer_1.inferKind)(node),
        nineSlice: (0, analyzer_1.isPatchCandidate)(node),
        explicit: false,
    };
}
/** Valid Figma slice geometry owns its strategy; ignoring the node still wins.
 * The renderer supplies its analyzed patchCandidate instead of re-reading geometry.
 */
function normalizeFigmaSliceDecision(decision, hasFigmaSlice) {
    if (!hasFigmaSlice || decision.action === 'ignore')
        return decision;
    return { ...decision, action: 'render', kind: (0, import_actions_1.kindForImportAction)(decision.kind, 'render', true), nineSlice: true };
}
/** An explicit Prefab parameter owns the boundary; ignoring still wins. */
function normalizePrefabDecision(decision, prefabName) {
    if (!(prefabName === null || prefabName === void 0 ? void 0 : prefabName.trim()) || decision.action === 'ignore')
        return decision;
    return { ...decision, action: 'generate', kind: 'node', nineSlice: false };
}
function resolvedDecision(node, decisions) {
    var _a, _b;
    const decision = (_a = decisions.get(node.id)) !== null && _a !== void 0 ? _a : defaultDecision(node);
    return ((_b = node.prefabName) === null || _b === void 0 ? void 0 : _b.trim())
        ? normalizePrefabDecision(decision, node.prefabName)
        : normalizeFigmaSliceDecision(decision, (0, analyzer_1.isPatchCandidate)(node));
}
function subtreeHasPrefabBoundary(node, decisions) {
    var _a, _b;
    const decision = (_a = decisions.get(node.id)) !== null && _a !== void 0 ? _a : defaultDecision(node);
    if (decision.action === 'ignore')
        return false;
    if ((_b = node.prefabName) === null || _b === void 0 ? void 0 : _b.trim())
        return true;
    // A deliberate ancestor terminal strategy owns its entire subtree.
    if (decision.explicit && (decision.action === 'render' || decision.action === 'transform'))
        return false;
    return node.children.some((child) => subtreeHasPrefabBoundary(child, decisions));
}
function visiblePaints(node) {
    const hasFill = node.fills.some((paint) => { var _a; return paint.visible !== false && ((_a = paint.opacity) !== null && _a !== void 0 ? _a : 1) > 0; });
    const hasStroke = node.strokeWeight > 0
        && node.strokes.some((paint) => { var _a; return paint.visible !== false && ((_a = paint.opacity) !== null && _a !== void 0 ? _a : 1) > 0; });
    const hasEffect = node.effects.some((effect) => effect.visible !== false);
    return hasFill || hasStroke || hasEffect;
}
function hasRuntimeContainerBehavior(node) {
    var _a, _b;
    const overflow = (_b = (_a = node.overflowDirection) === null || _a === void 0 ? void 0 : _a.trim().toUpperCase()) !== null && _b !== void 0 ? _b : '';
    return node.clipsContent
        || SCROLL_DIRECTIONS.has(overflow)
        || Boolean(node.layoutMode && node.layoutMode !== 'NONE');
}
function isSafeVisualHost(node) {
    return CONTAINER_TYPES.has(node.type)
        && !visiblePaints(node)
        && !hasRuntimeContainerBehavior(node)
        && (!node.blendMode || node.blendMode === 'NORMAL' || node.blendMode === 'PASS_THROUGH');
}
const GEOMETRY_EPSILON = 0.0001;
function framesEquivalent(parent, child) {
    if (!parent || !child)
        return false;
    return Math.abs(parent.x - child.x) <= GEOMETRY_EPSILON
        && Math.abs(parent.y - child.y) <= GEOMETRY_EPSILON
        && Math.abs(parent.width - child.width) <= GEOMETRY_EPSILON
        && Math.abs(parent.height - child.height) <= GEOMETRY_EPSILON;
}
function hasTranslationOnlyTransform(node) {
    var _a, _b;
    const transform = node.relativeTransform;
    if (!transform)
        return true;
    if (transform.length < 2 || ((_a = transform[0]) === null || _a === void 0 ? void 0 : _a.length) < 2 || ((_b = transform[1]) === null || _b === void 0 ? void 0 : _b.length) < 2) {
        return false;
    }
    return Math.abs(transform[0][0] - 1) <= GEOMETRY_EPSILON
        && Math.abs(transform[0][1]) <= GEOMETRY_EPSILON
        && Math.abs(transform[1][0]) <= GEOMETRY_EPSILON
        && Math.abs(transform[1][1] - 1) <= GEOMETRY_EPSILON;
}
function transformsFoldable(parent, child) {
    var _a, _b;
    return Math.abs((_a = parent.rotation) !== null && _a !== void 0 ? _a : 0) <= GEOMETRY_EPSILON
        && Math.abs((_b = child.rotation) !== null && _b !== void 0 ? _b : 0) <= GEOMETRY_EPSILON
        && hasTranslationOnlyTransform(parent)
        && hasTranslationOnlyTransform(child);
}
function opacityIsNeutral(node) {
    return Math.abs(node.opacity - 1) <= GEOMETRY_EPSILON;
}
function effectiveChildren(node, decisions) {
    return node.children.filter((child) => resolvedDecision(child, decisions).action !== 'ignore');
}
function canFoldSourceVisibility(host, source) {
    // A hidden source under a visible host needs its own Inactive node. Folding
    // it onto the host would make the visual appear immediately in Cocos.
    return (host.visible === false || source.visible !== false)
        && !(0, analyzer_1.hasHiddenDescendant)(source);
}
function collectSubtreeIds(node) {
    return [node.id, ...node.children.flatMap(collectSubtreeIds)];
}
function foldPlan(kind, source) {
    return {
        kind,
        sourceNodeId: source.id,
        absorbedNodeIds: collectSubtreeIds(source),
    };
}
function canUseChildAsSprite(child, decisions) {
    const decision = resolvedDecision(child, decisions);
    return decision.action === 'render' || decision.nineSlice;
}
function subtreeHasExplicitConflict(node, decisions) {
    const decision = resolvedDecision(node, decisions);
    return decision.explicit === true
        || Boolean(decision.name)
        || node.children.some((child) => subtreeHasExplicitConflict(child, decisions));
}
function subtreeHasSliceBoundary(node, decisions) {
    return Boolean(resolvedDecision(node, decisions).nineSlice)
        || (0, analyzer_1.isNamedSliceGroup)(node)
        || (0, analyzer_1.isPatchCandidate)(node)
        || node.children.some((child) => subtreeHasSliceBoundary(child, decisions));
}
function prefixMergeConflict(node, decisions) {
    if (node.children.some((child) => subtreeHasExplicitConflict(child, decisions))) {
        return 'prefix-merge-override-conflict';
    }
    return node.children.some((child) => subtreeHasSliceBoundary(child, decisions))
        ? 'prefix-merge-slice-conflict'
        : undefined;
}
/**
 * Resolve automatic resource boundaries before collecting assets and building
 * scene specs. Descendant overrides and independent slices must never be lost
 * to the naming default. The input map and Figma nodes remain untouched.
 */
function resolveAutomaticMergeDecisions(roots, decisions) {
    const result = new Map(decisions);
    const visit = (node, isRoot) => {
        var _a;
        const decision = resolvedDecision(node, result);
        if ((_a = node.prefabName) === null || _a === void 0 ? void 0 : _a.trim()) {
            result.set(node.id, normalizePrefabDecision(decision, node.prefabName));
        }
        else if (!decision.explicit && decision.action !== 'ignore' && decision.action !== 'transform'
            && node.children.some((child) => subtreeHasPrefabBoundary(child, result))) {
            result.set(node.id, { ...decision, action: 'generate', nineSlice: false });
        }
        else if (node.type !== 'TEXT'
            && (0, import_actions_1.isMergedResourceName)(node.name)
            && !decision.explicit
            && decision.action !== 'ignore'
            && decision.action !== 'transform'
            // Real mask groups have already been resolved by the mask planner
            // to either a safe base+tint or a whole composite fallback.
            && !node.children.some((child) => child.isMask)
            && !decision.nineSlice
            && !(0, analyzer_1.hasManualExport)(node)
            && !(0, analyzer_1.isNamedSliceGroup)(node)
            && !(0, analyzer_1.isPatchCandidate)(node)) {
            result.set(node.id, {
                ...decision,
                action: isRoot || prefixMergeConflict(node, result) ? 'generate' : 'render',
            });
        }
        else {
            result.set(node.id, decision);
        }
        node.children.forEach((child) => visit(child, false));
    };
    roots.forEach((root) => visit(root, true));
    return result;
}
function baseReason(node, role, decision, isRoot) {
    var _a;
    if (decision.action !== 'ignore' && ((_a = node.prefabName) === null || _a === void 0 ? void 0 : _a.trim()))
        return 'prefab-reference';
    if (decision.action !== 'ignore' && (0, analyzer_1.isPatchCandidate)(node))
        return 'slice-resource';
    if (decision.explicit)
        return 'user-override';
    if (decision.action === 'ignore')
        return 'ignored';
    if (isRoot)
        return 'root-structure';
    if (node.type === 'TEXT')
        return 'editable-text';
    if (decision.nineSlice || (0, analyzer_1.isNamedSliceGroup)(node) || (0, analyzer_1.isPatchCandidate)(node))
        return 'slice-resource';
    if ((0, analyzer_1.hasManualExport)(node))
        return 'manual-export';
    if ((0, import_actions_1.isMergedResourceName)(node.name)) {
        return decision.action === 'render' ? 'prefix-merge' : 'default-generate';
    }
    if (['panel', 'list', 'layout', 'button', 'view', 'content'].includes(role)) {
        return 'semantic-container';
    }
    if (decision.action === 'render')
        return 'visual-fallback';
    return 'default-generate';
}
function plannedKindForEmptyTextHost(node, role, decision, children) {
    if (role !== 'text'
        || children.length
        || decision.action !== 'generate'
        || decision.explicit
        || !isSafeVisualHost(node)) {
        return undefined;
    }
    return 'label';
}
function visualFoldForNode(node, role, decision, decisions) {
    var _a;
    if (((_a = node.prefabName) === null || _a === void 0 ? void 0 : _a.trim())
        || node.children.some((child) => subtreeHasPrefabBoundary(child, decisions)))
        return undefined;
    const explicitKindRequestsFold = decision.explicit === true && ((role === 'text' && (decision.kind === 'label' || decision.kind === 'richText'))
        || (role === 'image' && (decision.kind === 'sprite' || decision.kind === 'button'))
        || (role === 'button' && decision.kind === 'button'));
    if (decision.action !== 'generate'
        || decision.nineSlice
        || (0, analyzer_1.isNamedSliceGroup)(node)
        || (0, analyzer_1.isPatchCandidate)(node)
        || (decision.explicit && !explicitKindRequestsFold)
        || !isSafeVisualHost(node)) {
        return undefined;
    }
    const children = effectiveChildren(node, decisions);
    if (role === 'text' && children.length === 1) {
        const child = children[0];
        if (child.type === 'TEXT'
            && canFoldSourceVisibility(node, child)
            && !subtreeHasExplicitConflict(child, decisions)
            && framesEquivalent(node.absoluteBoundingBox, child.absoluteBoundingBox)
            && transformsFoldable(node, child)) {
            return {
                fold: foldPlan('single-text', child),
                kind: decision.kind === 'richText' ? 'richText' : 'label',
                reason: 'single-text-fold',
            };
        }
    }
    if (role === 'image' && children.length === 1) {
        const child = children[0];
        if (canUseChildAsSprite(child, decisions)
            && canFoldSourceVisibility(node, child)
            && !subtreeHasExplicitConflict(child, decisions)
            && framesEquivalent(node.absoluteBoundingBox, child.absoluteBoundingBox)
            && transformsFoldable(node, child)) {
            return {
                fold: foldPlan('single-image', child),
                kind: decision.kind === 'button' ? 'button' : 'sprite',
                reason: 'single-image-fold',
            };
        }
    }
    if (role === 'button' && (decision.kind === 'button' || decision.kind === 'auto')) {
        const candidates = children.filter((child) => canUseChildAsSprite(child, decisions)
            && canFoldSourceVisibility(node, child)
            && framesEquivalent(node.absoluteBoundingBox, child.absoluteBoundingBox)
            && transformsFoldable(node, child)
            && opacityIsNeutral(child));
        if (candidates.length === 1
            && children[0] === candidates[0]
            && !subtreeHasExplicitConflict(candidates[0], decisions)) {
            return {
                fold: foldPlan('background', candidates[0]),
                kind: 'button',
                reason: 'background-promotion',
            };
        }
    }
    return undefined;
}
/**
 * 编译一次导入使用的唯一规划表。资源收集完成后可再次编译，以接收本地同名
 * 资源对 decision 的提升；SceneNodeSpec 与面板说明都消费同一套纯规则。
 */
function compileImportPlan(roots, decisions) {
    decisions = resolveAutomaticMergeDecisions(roots, decisions);
    const plans = new Map();
    const visit = (node, isRoot) => {
        var _a, _b, _c, _d;
        const decision = resolvedDecision(node, decisions);
        const role = semanticRoleForNode(node, isRoot);
        const prefabReference = decision.action !== 'ignore' && Boolean((_a = node.prefabName) === null || _a === void 0 ? void 0 : _a.trim());
        const prefabDescendant = node.children.some((child) => subtreeHasPrefabBoundary(child, decisions));
        const children = effectiveChildren(node, decisions);
        const fold = visualFoldForNode(node, role, decision, decisions);
        const emptyTextKind = plannedKindForEmptyTextHost(node, role, decision, children);
        const prefixConflict = !isRoot
            && !prefabReference
            && !prefabDescendant
            && node.type !== 'TEXT'
            && (0, import_actions_1.isMergedResourceName)(node.name)
            && !decision.explicit
            && decision.action === 'generate'
            && !decision.nineSlice
            && !(0, analyzer_1.hasManualExport)(node)
            && !(0, analyzer_1.isNamedSliceGroup)(node)
            && !(0, analyzer_1.isPatchCandidate)(node)
            ? prefixMergeConflict(node, decisions)
            : undefined;
        const reason = prefabDescendant && !decision.explicit && decision.action === 'generate' && !prefabReference
            ? 'default-generate'
            : (_c = (_b = fold === null || fold === void 0 ? void 0 : fold.reason) !== null && _b !== void 0 ? _b : prefixConflict) !== null && _c !== void 0 ? _c : (emptyTextKind ? 'editable-text' : baseReason(node, role, decision, isRoot));
        plans.set(node.id, {
            nodeId: node.id,
            role,
            reason,
            kind: prefabReference ? 'node' : (_d = fold === null || fold === void 0 ? void 0 : fold.kind) !== null && _d !== void 0 ? _d : emptyTextKind,
            fold: fold === null || fold === void 0 ? void 0 : fold.fold,
            warning: prefabReference
                ? `引用项目 Prefab“${node.prefabName}”，${node.prefabPath || (0, import_actions_1.prefabUsesFigmaSize)(node.prefabName) ? '按 Figma 调整宽高' : '按 Figma 实例相对母组件的倍率缩放'}；不导入此节点的原始内容及子树`
                : prefabDescendant && !decision.explicit && decision.action === 'generate'
                    ? '内部存在 Prefab 引用，智能模式保留节点结构，不自动合并为图片'
                    : !fold && prefixConflict
                        ? importPlanReasonText(prefixConflict)
                        : reason === 'prefix-merge'
                            ? 'icon_/img_ 前缀按 PNG 整层合并，采用当前显隐合成；隐藏子层不生成独立节点'
                            : undefined,
        });
        node.children.forEach((child) => visit(child, false));
    };
    roots.forEach((root) => visit(root, true));
    return plans;
}
function annotateTreeWithImportPlan(tree, plans) {
    return tree.map((node) => {
        var _a, _b;
        const plan = plans.get(node.id);
        return {
            ...node,
            reason: plan === null || plan === void 0 ? void 0 : plan.reason,
            warning: node.warning && (plan === null || plan === void 0 ? void 0 : plan.warning) && node.warning.includes(plan.warning)
                ? node.warning
                : [...new Set([node.warning, plan === null || plan === void 0 ? void 0 : plan.warning].filter(Boolean))].join('；') || undefined,
            fold: (_a = plan === null || plan === void 0 ? void 0 : plan.fold) === null || _a === void 0 ? void 0 : _a.kind,
            absorbedNodeIds: (_b = plan === null || plan === void 0 ? void 0 : plan.fold) === null || _b === void 0 ? void 0 : _b.absorbedNodeIds,
            children: annotateTreeWithImportPlan(node.children, plans),
        };
    });
}
function importPlanReasonText(reason) {
    switch (reason) {
        case 'ignored': return '节点策略设为忽略，不导入';
        case 'prefab-reference': return '引用项目已有 Prefab';
        case 'root-structure': return '保留为 Prefab 根结构';
        case 'manual-export': return '检测到 Figma Export，按整层资源导入';
        case 'slice-resource': return '识别为三/九宫资源';
        case 'prefix-merge': return 'icon_/img_ 前缀默认合并为单个资源';
        case 'prefix-merge-slice-conflict': return '前缀合并已回退：内部存在独立三/九宫资源，保留其结构与切片能力';
        case 'prefix-merge-override-conflict': return '前缀合并已回退：子层存在手动策略或命名，保留独立子节点';
        case 'semantic-container': return '保留 Cocos 运行时语义容器';
        case 'editable-text': return '保留为可编辑文字';
        case 'single-image-fold': return '单一图片子层提升到父节点';
        case 'single-text-fold': return '单一文字子层提升到父节点';
        case 'background-promotion': return '背景资源提升到父节点，保留内容子层';
        case 'visual-fallback': return '纯视觉内容按 PNG 导入';
        case 'user-override': return '采用手动节点策略';
        case 'default-generate': return '按可编辑节点结构生成';
        default: return '';
    }
}
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiaW1wb3J0LXBsYW5uZXIuanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyIuLi8uLi9zb3VyY2UvZmlnbWEvaW1wb3J0LXBsYW5uZXIudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6Ijs7QUErQ0Esa0RBNEJDO0FBY0Qsa0VBR0M7QUFHRCwwREFHQztBQW1KRCx3RUFtQ0M7QUFtSEQsOENBbURDO0FBRUQsZ0VBaUJDO0FBRUQsb0RBb0JDO0FBNWRELHlDQU9vQjtBQUNwQixzREFBbUc7QUFFbkcsTUFBTSxlQUFlLEdBQUcsSUFBSSxHQUFHLENBQUM7SUFDNUIsVUFBVTtJQUNWLFFBQVE7SUFDUixPQUFPO0lBQ1AsT0FBTztJQUNQLFNBQVM7SUFDVCxXQUFXO0lBQ1gsZUFBZTtJQUNmLFVBQVU7Q0FDYixDQUFDLENBQUM7QUFFSCxNQUFNLGlCQUFpQixHQUFHLElBQUksR0FBRyxDQUFDO0lBQzlCLHNCQUFzQjtJQUN0QixvQkFBb0I7SUFDcEIsbUNBQW1DO0lBQ25DLFlBQVk7SUFDWixVQUFVO0lBQ1YsTUFBTTtDQUNULENBQUMsQ0FBQztBQUVILE1BQU0sV0FBVyxHQUFHLGlGQUFpRixDQUFDO0FBRXRHLFNBQVMsY0FBYyxDQUFDLElBQTZCO0lBQ2pELE9BQU8sSUFBSSxDQUFDLElBQUksQ0FBQyxJQUFJLEVBQUUsQ0FBQyxTQUFTLENBQUMsTUFBTSxDQUFDLENBQUM7QUFDOUMsQ0FBQztBQUVELFNBQWdCLG1CQUFtQixDQUMvQixJQUE2QixFQUM3QixNQUFNLEdBQUcsS0FBSztJQUVkLElBQUksTUFBTSxFQUFFLENBQUM7UUFDVCxPQUFPLE1BQU0sQ0FBQztJQUNsQixDQUFDO0lBQ0QsTUFBTSxJQUFJLEdBQUcsY0FBYyxDQUFDLElBQUksQ0FBQyxDQUFDO0lBQ2xDLE1BQU0sS0FBSyxHQUFHLElBQUksQ0FBQyxpQkFBaUIsQ0FBQyxPQUFPLENBQUMsQ0FBQztJQUM5QyxJQUFJLEtBQUssS0FBSyxNQUFNO1FBQUUsT0FBTyxNQUFNLENBQUM7SUFDcEMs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QUFDLENBQUM7QUFDUCxDQUFDO0FBRUQsU0FBZ0Isb0JBQW9CLENBQUMsTUFBb0M7SUFDckUsUUFBUSxNQUFNLEVBQUUsQ0FBQztRQUNiLEtBQUssU0FBUyxDQUFDLENBQUMsT0FBTyxjQUFjLENBQUM7UUFDdEMsS0FBSyxrQkFBa0IsQ0FBQyxDQUFDLE9BQU8sZUFBZSxDQUFDO1FBQ2hELEtBQUssZ0JBQWdCLENBQUMsQ0FBQyxPQUFPLGdCQUFnQixDQUFDO1FBQy9DLEtBQUssZUFBZSxDQUFDLENBQUMsT0FBTywwQkFBMEIsQ0FBQztRQUN4RCxLQUFLLGdCQUFnQixDQUFDLENBQUMsT0FBTyxXQUFXLENBQUM7UUFDMUMsS0FBSyxjQUFjLENBQUMsQ0FBQyxPQUFPLHdCQUF3QixDQUFDO1FBQ3JELEtBQUssNkJBQTZCLENBQUMsQ0FBQyxPQUFPLGlDQUFpQyxDQUFDO1FBQzdFLEtBQUssZ0NBQWdDLENBQUMsQ0FBQyxPQUFPLDZCQUE2QixDQUFDO1FBQzVFLEtBQUssb0JBQW9CLENBQUMsQ0FBQyxPQUFPLGtCQUFrQixDQUFDO1FBQ3JELEtBQUssZUFBZSxDQUFDLENBQUMsT0FBTyxVQUFVLENBQUM7UUFDeEMsS0FBSyxtQkFBbUIsQ0FBQyxDQUFDLE9BQU8sY0FBYyxDQUFDO1FBQ2hELEtBQUssa0JBQWtCLENBQUMsQ0FBQyxPQUFPLGNBQWMsQ0FBQztRQUMvQyxLQUFLLHNCQUFzQixDQUFDLENBQUMsT0FBTyxtQkFBbUIsQ0FBQztRQUN4RCxLQUFLLGlCQUFpQixDQUFDLENBQUMsT0FBTyxlQUFlLENBQUM7UUFDL0MsS0FBSyxlQUFlLENBQUMsQ0FBQyxPQUFPLFVBQVUsQ0FBQztRQUN4QyxLQUFLLGtCQUFrQixDQUFDLENBQUMsT0FBTyxZQUFZLENBQUM7UUFDN0MsT0FBTyxDQUFDLENBQUMsT0FBTyxFQUFFLENBQUM7SUFDdkIsQ0FBQztBQUNMLENBQUMiLCJzb3VyY2VzQ29udGVudCI6WyJpbXBvcnQgdHlwZSB7XHJcbiAgICBGaWdtYU5vZGUsXHJcbiAgICBJbXBvcnREZWNpc2lvbixcclxuICAgIEltcG9ydFBsYW5SZWFzb24sXHJcbiAgICBOb2RlSW1wb3J0UGxhbixcclxuICAgIE5vZGVLaW5kLFxyXG4gICAgTm9kZVNlbWFudGljUm9sZSxcclxuICAgIFJlY3QsXHJcbiAgICBUcmVlTm9kZUR0byxcclxuICAgIFZpc3VhbEZvbGRQbGFuLFxyXG59IGZyb20gJy4uL3R5cGVzJztcclxuaW1wb3J0IHtcclxuICAgIGhhc0hpZGRlbkRlc2NlbmRhbnQsXHJcbiAgICBoYXNNYW51YWxFeHBvcnQsXHJcbiAgICBpbmZlckFjdGlvbixcclxuICAgIGluZmVyS2luZCxcclxuICAgIGlzTmFtZWRTbGljZUdyb3VwLFxyXG4gICAgaXNQYXRjaENhbmRpZGF0ZSxcclxufSBmcm9tICcuL2FuYWx5emVyJztcclxuaW1wb3J0IHsgaXNNZXJnZWRSZXNvdXJjZU5hbWUsIGtpbmRGb3JJbXBvcnRBY3Rpb24sIHByZWZhYlVzZXNGaWdtYVNpemUgfSBmcm9tICcuLi9pbXBvcnQtYWN0aW9ucyc7XHJcblxyXG5jb25zdCBDT05UQUlORVJfVFlQRVMgPSBuZXcgU2V0KFtcclxuICAgICdET0NVTUVOVCcsXHJcbiAgICAnQ0FOVkFTJyxcclxuICAgICdGUkFNRScsXHJcbiAgICAnR1JPVVAnLFxyXG4gICAgJ1NFQ1RJT04nLFxyXG4gICAgJ0NPTVBPTkVOVCcsXHJcbiAgICAnQ09NUE9ORU5UX1NFVCcsXHJcbiAgICAnSU5TVEFOQ0UnLFxyXG5dKTtcclxuXHJcbmNvbnN0IFNDUk9MTF9ESVJFQ1RJT05TID0gbmV3IFNldChbXHJcbiAgICAnSE9SSVpPTlRBTF9TQ1JPTExJTkcnLFxyXG4gICAgJ1ZFUlRJQ0FMX1NDUk9MTElORycsXHJcbiAgICAnSE9SSVpPTlRBTF9BTkRfVkVSVElDQUxfU0NST0xMSU5HJyxcclxuICAgICdIT1JJWk9OVEFMJyxcclxuICAgICdWRVJUSUNBTCcsXHJcbiAgICAnQk9USCcsXHJcbl0pO1xyXG5cclxuY29uc3QgUk9MRV9QUkVGSVggPSAvXihwYW5lbHxsaXN0fGxheW91dHxidG58YnV0dG9ufGltZ3xpbWFnZXxpY29ufGJnfHNwcml0ZXx0eHR8dGV4dHxsYWJlbCkoPzpffCQpL2k7XHJcblxyXG5mdW5jdGlvbiBub3JtYWxpemVkTmFtZShub2RlOiBQaWNrPEZpZ21hTm9kZSwgJ25hbWUnPik6IHN0cmluZyB7XHJcbiAgICByZXR1cm4gbm9kZS5uYW1lLnRyaW0oKS5ub3JtYWxpemUoJ05GS0MnKTtcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIHNlbWFudGljUm9sZUZvck5vZGUoXHJcbiAgICBub2RlOiBQaWNrPEZpZ21hTm9kZSwgJ25hbWUnPixcclxuICAgIGlzUm9vdCA9IGZhbHNlLFxyXG4pOiBOb2RlU2VtYW50aWNSb2xlIHtcclxuICAgIGlmIChpc1Jvb3QpIHtcclxuICAgICAgICByZXR1cm4gJ3Jvb3QnO1xyXG4gICAgfVxyXG4gICAgY29uc3QgbmFtZSA9IG5vcm1hbGl6ZWROYW1lKG5vZGUpO1xyXG4gICAgY29uc3QgbG93ZXIgPSBuYW1lLnRvTG9jYWxlTG93ZXJDYXNlKCdlbi1VUycpO1xyXG4gICAgaWYgKGxvd2VyID09PSAndmlldycpIHJldHVybiAndmlldyc7XHJcbiAgICBpZiAobG93ZXIgPT09ICdjb250ZW50JykgcmV0dXJuICdjb250ZW50JztcclxuICAgIGNvbnN0IG1hdGNoID0gUk9MRV9QUkVGSVguZXhlYyhsb3dlcik7XHJcbiAgICBzd2l0Y2ggKG1hdGNoPy5bMV0pIHtcclxuICAgICAgICBjYXNlICdwYW5lbCc6IHJldHVybiAncGFuZWwnO1xyXG4gICAgICAgIGNhc2UgJ2xpc3QnOiByZXR1cm4gJ2xpc3QnO1xyXG4gICAgICAgIGNhc2UgJ2xheW91dCc6IHJldHVybiAnbGF5b3V0JztcclxuICAgICAgICBjYXNlICdidG4nOlxyXG4gICAgICAgIGNhc2UgJ2J1dHRvbic6IHJldHVybiAnYnV0dG9uJztcclxuICAgICAgICBjYXNlICdpbWcnOlxyXG4gICAgICAgIGNhc2UgJ2ltYWdlJzpcclxuICAgICAgICBjYXNlICdpY29uJzpcclxuICAgICAgICBjYXNlICdiZyc6XHJcbiAgICAgICAgY2FzZSAnc3ByaXRlJzogcmV0dXJuICdpbWFnZSc7XHJcbiAgICAgICAgY2FzZSAndHh0JzpcclxuICAgICAgICBjYXNlICd0ZXh0JzpcclxuICAgICAgICBjYXNlICdsYWJlbCc6IHJldHVybiAndGV4dCc7XHJcbiAgICAgICAgZGVmYXVsdDogcmV0dXJuICd1bmtub3duJztcclxuICAgIH1cclxufVxyXG5cclxuZnVuY3Rpb24gZGVmYXVsdERlY2lzaW9uKG5vZGU6IEZpZ21hTm9kZSk6IEltcG9ydERlY2lzaW9uIHtcclxuICAgIHJldHVybiB7XHJcbiAgICAgICAgYWN0aW9uOiBpbmZlckFjdGlvbihub2RlKSxcclxuICAgICAgICBraW5kOiBpbmZlcktpbmQobm9kZSksXHJcbiAgICAgICAgbmluZVNsaWNlOiBpc1BhdGNoQ2FuZGlkYXRlKG5vZGUpLFxyXG4gICAgICAgIGV4cGxpY2l0OiBmYWxzZSxcclxuICAgIH07XHJcbn1cclxuXHJcbi8qKiBWYWxpZCBGaWdtYSBzbGljZSBnZW9tZXRyeSBvd25zIGl0cyBzdHJhdGVneTsgaWdub3JpbmcgdGhlIG5vZGUgc3RpbGwgd2lucy5cclxuICogVGhlIHJlbmRlcmVyIHN1cHBsaWVzIGl0cyBhbmFseXplZCBwYXRjaENhbmRpZGF0ZSBpbnN0ZWFkIG9mIHJlLXJlYWRpbmcgZ2VvbWV0cnkuXHJcbiAqL1xyXG5leHBvcnQgZnVuY3Rpb24gbm9ybWFsaXplRmlnbWFTbGljZURlY2lzaW9uPFQgZXh0ZW5kcyBJbXBvcnREZWNpc2lvbj4oZGVjaXNpb246IFQsIGhhc0ZpZ21hU2xpY2U6IGJvb2xlYW4pOiBUIHtcclxuICAgIGlmICghaGFzRmlnbWFTbGljZSB8fCBkZWNpc2lvbi5hY3Rpb24gPT09ICdpZ25vcmUnKSByZXR1cm4gZGVjaXNpb247XHJcbiAgICByZXR1cm4geyAuLi5kZWNpc2lvbiwgYWN0aW9uOiAncmVuZGVyJywga2luZDoga2luZEZvckltcG9ydEFjdGlvbihkZWNpc2lvbi5raW5kLCAncmVuZGVyJywgdHJ1ZSksIG5pbmVTbGljZTogdHJ1ZSB9O1xyXG59XHJcblxyXG4vKiogQW4gZXhwbGljaXQgUHJlZmFiIHBhcmFtZXRlciBvd25zIHRoZSBib3VuZGFyeTsgaWdub3Jpbmcgc3RpbGwgd2lucy4gKi9cclxuZXhwb3J0IGZ1bmN0aW9uIG5vcm1hbGl6ZVByZWZhYkRlY2lzaW9uPFQgZXh0ZW5kcyBJbXBvcnREZWNpc2lvbj4oZGVjaXNpb246IFQsIHByZWZhYk5hbWU/OiBzdHJpbmcpOiBUIHtcclxuICAgIGlmICghcHJlZmFiTmFtZT8udHJpbSgpIHx8IGRlY2lzaW9uLmFjdGlvbiA9PT0gJ2lnbm9yZScpIHJldHVybiBkZWNpc2lvbjtcclxuICAgIHJldHVybiB7IC4uLmRlY2lzaW9uLCBhY3Rpb246ICdnZW5lcmF0ZScsIGtpbmQ6ICdub2RlJywgbmluZVNsaWNlOiBmYWxzZSB9O1xyXG59XHJcblxyXG5mdW5jdGlvbiByZXNvbHZlZERlY2lzaW9uKFxyXG4gICAgbm9kZTogRmlnbWFOb2RlLFxyXG4gICAgZGVjaXNpb25zOiBSZWFkb25seU1hcDxzdHJpbmcsIEltcG9ydERlY2lzaW9uPixcclxuKTogSW1wb3J0RGVjaXNpb24ge1xyXG4gICAgY29uc3QgZGVjaXNpb24gPSBkZWNpc2lvbnMuZ2V0KG5vZGUuaWQpID8/IGRlZmF1bHREZWNpc2lvbihub2RlKTtcclxuICAgIHJldHVybiBub2RlLnByZWZhYk5hbWU/LnRyaW0oKVxyXG4gICAgICAgID8gbm9ybWFsaXplUHJlZmFiRGVjaXNpb24oZGVjaXNpb24sIG5vZGUucHJlZmFiTmFtZSlcclxuICAgICAgICA6IG5vcm1hbGl6ZUZpZ21hU2xpY2VEZWNpc2lvbihkZWNpc2lvbiwgaXNQYXRjaENhbmRpZGF0ZShub2RlKSk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHN1YnRyZWVIYXNQcmVmYWJCb3VuZGFyeShub2RlOiBGaWdtYU5vZGUsIGRlY2lzaW9uczogUmVhZG9ubHlNYXA8c3RyaW5nLCBJbXBvcnREZWNpc2lvbj4pOiBib29sZWFuIHtcclxuICAgIGNvbnN0IGRlY2lzaW9uID0gZGVjaXNpb25zLmdldChub2RlLmlkKSA/PyBkZWZhdWx0RGVjaXNpb24obm9kZSk7XHJcbiAgICBpZiAoZGVjaXNpb24uYWN0aW9uID09PSAnaWdub3JlJykgcmV0dXJuIGZhbHNlO1xyXG4gICAgaWYgKG5vZGUucHJlZmFiTmFtZT8udHJpbSgpKSByZXR1cm4gdHJ1ZTtcclxuICAgIC8vIEEgZGVsaWJlcmF0ZSBhbmNlc3RvciB0ZXJtaW5hbCBzdHJhdGVneSBvd25zIGl0cyBlbnRpcmUgc3VidHJlZS5cclxuICAgIGlmIChkZWNpc2lvbi5leHBsaWNpdCAmJiAoZGVjaXNpb24uYWN0aW9uID09PSAncmVuZGVyJyB8fCBkZWNpc2lvbi5hY3Rpb24gPT09ICd0cmFuc2Zvcm0nKSkgcmV0dXJuIGZhbHNlO1xyXG4gICAgcmV0dXJuIG5vZGUuY2hpbGRyZW4uc29tZSgoY2hpbGQpID0+IHN1YnRyZWVIYXNQcmVmYWJCb3VuZGFyeShjaGlsZCwgZGVjaXNpb25zKSk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHZpc2libGVQYWludHMobm9kZTogRmlnbWFOb2RlKTogYm9vbGVhbiB7XHJcbiAgICBjb25zdCBoYXNGaWxsID0gbm9kZS5maWxscy5zb21lKChwYWludCkgPT4gcGFpbnQudmlzaWJsZSAhPT0gZmFsc2UgJiYgKHBhaW50Lm9wYWNpdHkgPz8gMSkgPiAwKTtcclxuICAgIGNvbnN0IGhhc1N0cm9rZSA9IG5vZGUuc3Ryb2tlV2VpZ2h0ID4gMFxyXG4gICAgICAgICYmIG5vZGUuc3Ryb2tlcy5zb21lKChwYWludCkgPT4gcGFpbnQudmlzaWJsZSAhPT0gZmFsc2UgJiYgKHBhaW50Lm9wYWNpdHkgPz8gMSkgPiAwKTtcclxuICAgIGNvbnN0IGhhc0VmZmVjdCA9IG5vZGUuZWZmZWN0cy5zb21lKChlZmZlY3QpID0+IGVmZmVjdC52aXNpYmxlICE9PSBmYWxzZSk7XHJcbiAgICByZXR1cm4gaGFzRmlsbCB8fCBoYXNTdHJva2UgfHwgaGFzRWZmZWN0O1xyXG59XHJcblxyXG5mdW5jdGlvbiBoYXNSdW50aW1lQ29udGFpbmVyQmVoYXZpb3Iobm9kZTogRmlnbWFOb2RlKTogYm9vbGVhbiB7XHJcbiAgICBjb25zdCBvdmVyZmxvdyA9IG5vZGUub3ZlcmZsb3dEaXJlY3Rpb24/LnRyaW0oKS50b1VwcGVyQ2FzZSgpID8/ICcnO1xyXG4gICAgcmV0dXJuIG5vZGUuY2xpcHNDb250ZW50XHJcbiAgICAgICAgfHwgU0NST0xMX0RJUkVDVElPTlMuaGFzKG92ZXJmbG93KVxyXG4gICAgICAgIHx8IEJvb2xlYW4obm9kZS5sYXlvdXRNb2RlICYmIG5vZGUubGF5b3V0TW9kZSAhPT0gJ05PTkUnKTtcclxufVxyXG5cclxuZnVuY3Rpb24gaXNTYWZlVmlzdWFsSG9zdChub2RlOiBGaWdtYU5vZGUpOiBib29sZWFuIHtcclxuICAgIHJldHVybiBDT05UQUlORVJfVFlQRVMuaGFzKG5vZGUudHlwZSlcclxuICAgICAgICAmJiAhdmlzaWJsZVBhaW50cyhub2RlKVxyXG4gICAgICAgICYmICFoYXNSdW50aW1lQ29udGFpbmVyQmVoYXZpb3Iobm9kZSlcclxuICAgICAgICAmJiAoIW5vZGUuYmxlbmRNb2RlIHx8IG5vZGUuYmxlbmRNb2RlID09PSAnTk9STUFMJyB8fCBub2RlLmJsZW5kTW9kZSA9PT0gJ1BBU1NfVEhST1VHSCcpO1xyXG59XHJcblxyXG5jb25zdCBHRU9NRVRSWV9FUFNJTE9OID0gMC4wMDAxO1xyXG5cclxuZnVuY3Rpb24gZnJhbWVzRXF1aXZhbGVudChwYXJlbnQ6IFJlY3QgfCB1bmRlZmluZWQsIGNoaWxkOiBSZWN0IHwgdW5kZWZpbmVkKTogYm9vbGVhbiB7XHJcbiAgICBpZiAoIXBhcmVudCB8fCAhY2hpbGQpIHJldHVybiBmYWxzZTtcclxuICAgIHJldHVybiBNYXRoLmFicyhwYXJlbnQueCAtIGNoaWxkLngpIDw9IEdFT01FVFJZX0VQU0lMT05cclxuICAgICAgICAmJiBNYXRoLmFicyhwYXJlbnQueSAtIGNoaWxkLnkpIDw9IEdFT01FVFJZX0VQU0lMT05cclxuICAgICAgICAmJiBNYXRoLmFicyhwYXJlbnQud2lkdGggLSBjaGlsZC53aWR0aCkgPD0gR0VPTUVUUllfRVBTSUxPTlxyXG4gICAgICAgICYmIE1hdGguYWJzKHBhcmVudC5oZWlnaHQgLSBjaGlsZC5oZWlnaHQpIDw9IEdFT01FVFJZX0VQU0lMT047XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGhhc1RyYW5zbGF0aW9uT25seVRyYW5zZm9ybShub2RlOiBGaWdtYU5vZGUpOiBib29sZWFuIHtcclxuICAgIGNvbnN0IHRyYW5zZm9ybSA9IG5vZGUucmVsYXRpdmVUcmFuc2Zvcm07XHJcbiAgICBpZiAoIXRyYW5zZm9ybSkgcmV0dXJuIHRydWU7XHJcbiAgICBpZiAodHJhbnNmb3JtLmxlbmd0aCA8IDIgfHwgdHJhbnNmb3JtWzBdPy5sZW5ndGggPCAyIHx8IHRyYW5zZm9ybVsxXT8ubGVuZ3RoIDwgMikge1xyXG4gICAgICAgIHJldHVybiBmYWxzZTtcclxuICAgIH1cclxuICAgIHJldHVybiBNYXRoLmFicyh0cmFuc2Zvcm1bMF1bMF0gLSAxKSA8PSBHRU9NRVRSWV9FUFNJTE9OXHJcbiAgICAgICAgJiYgTWF0aC5hYnModHJhbnNmb3JtWzBdWzFdKSA8PSBHRU9NRVRSWV9FUFNJTE9OXHJcbiAgICAgICAgJiYgTWF0aC5hYnModHJhbnNmb3JtWzFdWzBdKSA8PSBHRU9NRVRSWV9FUFNJTE9OXHJcbiAgICAgICAgJiYgTWF0aC5hYnModHJhbnNmb3JtWzFdWzFdIC0gMSkgPD0gR0VPTUVUUllfRVBTSUxPTjtcclxufVxyXG5cclxuZnVuY3Rpb24gdHJhbnNmb3Jtc0ZvbGRhYmxlKHBhcmVudDogRmlnbWFOb2RlLCBjaGlsZDogRmlnbWFOb2RlKTogYm9vbGVhbiB7XHJcbiAgICByZXR1cm4gTWF0aC5hYnMocGFyZW50LnJvdGF0aW9uID8/IDApIDw9IEdFT01FVFJZX0VQU0lMT05cclxuICAgICAgICAmJiBNYXRoLmFicyhjaGlsZC5yb3RhdGlvbiA/PyAwKSA8PSBHRU9NRVRSWV9FUFNJTE9OXHJcbiAgICAgICAgJiYgaGFzVHJhbnNsYXRpb25Pbmx5VHJhbnNmb3JtKHBhcmVudClcclxuICAgICAgICAmJiBoYXNUcmFuc2xhdGlvbk9ubHlUcmFuc2Zvcm0oY2hpbGQpO1xyXG59XHJcblxyXG5mdW5jdGlvbiBvcGFjaXR5SXNOZXV0cmFsKG5vZGU6IEZpZ21hTm9kZSk6IGJvb2xlYW4ge1xyXG4gICAgcmV0dXJuIE1hdGguYWJzKG5vZGUub3BhY2l0eSAtIDEpIDw9IEdFT01FVFJZX0VQU0lMT047XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGVmZmVjdGl2ZUNoaWxkcmVuKFxyXG4gICAgbm9kZTogRmlnbWFOb2RlLFxyXG4gICAgZGVjaXNpb25zOiBSZWFkb25seU1hcDxzdHJpbmcsIEltcG9ydERlY2lzaW9uPixcclxuKTogRmlnbWFOb2RlW10ge1xyXG4gICAgcmV0dXJuIG5vZGUuY2hpbGRyZW4uZmlsdGVyKChjaGlsZCkgPT4gcmVzb2x2ZWREZWNpc2lvbihjaGlsZCwgZGVjaXNpb25zKS5hY3Rpb24gIT09ICdpZ25vcmUnKTtcclxufVxyXG5cclxuZnVuY3Rpb24gY2FuRm9sZFNvdXJjZVZpc2liaWxpdHkoaG9zdDogRmlnbWFOb2RlLCBzb3VyY2U6IEZpZ21hTm9kZSk6IGJvb2xlYW4ge1xyXG4gICAgLy8gQSBoaWRkZW4gc291cmNlIHVuZGVyIGEgdmlzaWJsZSBob3N0IG5lZWRzIGl0cyBvd24gSW5hY3RpdmUgbm9kZS4gRm9sZGluZ1xyXG4gICAgLy8gaXQgb250byB0aGUgaG9zdCB3b3VsZCBtYWtlIHRoZSB2aXN1YWwgYXBwZWFyIGltbWVkaWF0ZWx5IGluIENvY29zLlxyXG4gICAgcmV0dXJuIChob3N0LnZpc2libGUgPT09IGZhbHNlIHx8IHNvdXJjZS52aXNpYmxlICE9PSBmYWxzZSlcclxuICAgICAgICAmJiAhaGFzSGlkZGVuRGVzY2VuZGFudChzb3VyY2UpO1xyXG59XHJcblxyXG5mdW5jdGlvbiBjb2xsZWN0U3VidHJlZUlkcyhub2RlOiBGaWdtYU5vZGUpOiBzdHJpbmdbXSB7XHJcbiAgICByZXR1cm4gW25vZGUuaWQsIC4uLm5vZGUuY2hpbGRyZW4uZmxhdE1hcChjb2xsZWN0U3VidHJlZUlkcyldO1xyXG59XHJcblxyXG5mdW5jdGlvbiBmb2xkUGxhbihraW5kOiBWaXN1YWxGb2xkUGxhblsna2luZCddLCBzb3VyY2U6IEZpZ21hTm9kZSk6IFZpc3VhbEZvbGRQbGFuIHtcclxuICAgIHJldHVybiB7XHJcbiAgICAgICAga2luZCxcclxuICAgICAgICBzb3VyY2VOb2RlSWQ6IHNvdXJjZS5pZCxcclxuICAgICAgICBhYnNvcmJlZE5vZGVJZHM6IGNvbGxlY3RTdWJ0cmVlSWRzKHNvdXJjZSksXHJcbiAgICB9O1xyXG59XHJcblxyXG5mdW5jdGlvbiBjYW5Vc2VDaGlsZEFzU3ByaXRlKFxyXG4gICAgY2hpbGQ6IEZpZ21hTm9kZSxcclxuICAgIGRlY2lzaW9uczogUmVhZG9ubHlNYXA8c3RyaW5nLCBJbXBvcnREZWNpc2lvbj4sXHJcbik6IGJvb2xlYW4ge1xyXG4gICAgY29uc3QgZGVjaXNpb24gPSByZXNvbHZlZERlY2lzaW9uKGNoaWxkLCBkZWNpc2lvbnMpO1xyXG4gICAgcmV0dXJuIGRlY2lzaW9uLmFjdGlvbiA9PT0gJ3JlbmRlcicgfHwgZGVjaXNpb24ubmluZVNsaWNlO1xyXG59XHJcblxyXG5mdW5jdGlvbiBzdWJ0cmVlSGFzRXhwbGljaXRDb25mbGljdChcclxuICAgIG5vZGU6IEZpZ21hTm9kZSxcclxuICAgIGRlY2lzaW9uczogUmVhZG9ubHlNYXA8c3RyaW5nLCBJbXBvcnREZWNpc2lvbj4sXHJcbik6IGJvb2xlYW4ge1xyXG4gICAgY29uc3QgZGVjaXNpb24gPSByZXNvbHZlZERlY2lzaW9uKG5vZGUsIGRlY2lzaW9ucyk7XHJcbiAgICByZXR1cm4gZGVjaXNpb24uZXhwbGljaXQgPT09IHRydWVcclxuICAgICAgICB8fCBCb29sZWFuKGRlY2lzaW9uLm5hbWUpXHJcbiAgICAgICAgfHwgbm9kZS5jaGlsZHJlbi5zb21lKChjaGlsZCkgPT4gc3VidHJlZUhhc0V4cGxpY2l0Q29uZmxpY3QoY2hpbGQsIGRlY2lzaW9ucykpO1xyXG59XHJcblxyXG5mdW5jdGlvbiBzdWJ0cmVlSGFzU2xpY2VCb3VuZGFyeShcclxuICAgIG5vZGU6IEZpZ21hTm9kZSxcclxuICAgIGRlY2lzaW9uczogUmVhZG9ubHlNYXA8c3RyaW5nLCBJbXBvcnREZWNpc2lvbj4sXHJcbik6IGJvb2xlYW4ge1xyXG4gICAgcmV0dXJuIEJvb2xlYW4ocmVzb2x2ZWREZWNpc2lvbihub2RlLCBkZWNpc2lvbnMpLm5pbmVTbGljZSlcclxuICAgICAgICB8fCBpc05hbWVkU2xpY2VHcm91cChub2RlKVxyXG4gICAgICAgIHx8IGlzUGF0Y2hDYW5kaWRhdGUobm9kZSlcclxuICAgICAgICB8fCBub2RlLmNoaWxkcmVuLnNvbWUoKGNoaWxkKSA9PiBzdWJ0cmVlSGFzU2xpY2VCb3VuZGFyeShjaGlsZCwgZGVjaXNpb25zKSk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHByZWZpeE1lcmdlQ29uZmxpY3QoXHJcbiAgICBub2RlOiBGaWdtYU5vZGUsXHJcbiAgICBkZWNpc2lvbnM6IFJlYWRvbmx5TWFwPHN0cmluZywgSW1wb3J0RGVjaXNpb24+LFxyXG4pOiAncHJlZml4LW1lcmdlLXNsaWNlLWNvbmZsaWN0JyB8ICdwcmVmaXgtbWVyZ2Utb3ZlcnJpZGUtY29uZmxpY3QnIHwgdW5kZWZpbmVkIHtcclxuICAgIGlmIChub2RlLmNoaWxkcmVuLnNvbWUoKGNoaWxkKSA9PiBzdWJ0cmVlSGFzRXhwbGljaXRDb25mbGljdChjaGlsZCwgZGVjaXNpb25zKSkpIHtcclxuICAgICAgICByZXR1cm4gJ3ByZWZpeC1tZXJnZS1vdmVycmlkZS1jb25mbGljdCc7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gbm9kZS5jaGlsZHJlbi5zb21lKChjaGlsZCkgPT4gc3VidHJlZUhhc1NsaWNlQm91bmRhcnkoY2hpbGQsIGRlY2lzaW9ucykpXHJcbiAgICAgICAgPyAncHJlZml4LW1lcmdlLXNsaWNlLWNvbmZsaWN0J1xyXG4gICAgICAgIDogdW5kZWZpbmVkO1xyXG59XHJcblxyXG4vKipcclxuICogUmVzb2x2ZSBhdXRvbWF0aWMgcmVzb3VyY2UgYm91bmRhcmllcyBiZWZvcmUgY29sbGVjdGluZyBhc3NldHMgYW5kIGJ1aWxkaW5nXHJcbiAqIHNjZW5lIHNwZWNzLiBEZXNjZW5kYW50IG92ZXJyaWRlcyBhbmQgaW5kZXBlbmRlbnQgc2xpY2VzIG11c3QgbmV2ZXIgYmUgbG9zdFxyXG4gKiB0byB0aGUgbmFtaW5nIGRlZmF1bHQuIFRoZSBpbnB1dCBtYXAgYW5kIEZpZ21hIG5vZGVzIHJlbWFpbiB1bnRvdWNoZWQuXHJcbiAqL1xyXG5leHBvcnQgZnVuY3Rpb24gcmVzb2x2ZUF1dG9tYXRpY01lcmdlRGVjaXNpb25zKFxyXG4gICAgcm9vdHM6IEZpZ21hTm9kZVtdLFxyXG4gICAgZGVjaXNpb25zOiBSZWFkb25seU1hcDxzdHJpbmcsIEltcG9ydERlY2lzaW9uPixcclxuKTogTWFwPHN0cmluZywgSW1wb3J0RGVjaXNpb24+IHtcclxuICAgIGNvbnN0IHJlc3VsdCA9IG5ldyBNYXAoZGVjaXNpb25zKTtcclxuICAgIGNvbnN0IHZpc2l0ID0gKG5vZGU6IEZpZ21hTm9kZSwgaXNSb290OiBib29sZWFuKTogdm9pZCA9PiB7XHJcbiAgICAgICAgY29uc3QgZGVjaXNpb24gPSByZXNvbHZlZERlY2lzaW9uKG5vZGUsIHJlc3VsdCk7XHJcbiAgICAgICAgaWYgKG5vZGUucHJlZmFiTmFtZT8udHJpbSgpKSB7XHJcbiAgICAgICAgICAgIHJlc3VsdC5zZXQobm9kZS5pZCwgbm9ybWFsaXplUHJlZmFiRGVjaXNpb24oZGVjaXNpb24sIG5vZGUucHJlZmFiTmFtZSkpO1xyXG4gICAgICAgIH0gZWxzZSBpZiAoIWRlY2lzaW9uLmV4cGxpY2l0ICYmIGRlY2lzaW9uLmFjdGlvbiAhPT0gJ2lnbm9yZScgJiYgZGVjaXNpb24uYWN0aW9uICE9PSAndHJhbnNmb3JtJ1xyXG4gICAgICAgICAgICAmJiBub2RlLmNoaWxkcmVuLnNvbWUoKGNoaWxkKSA9PiBzdWJ0cmVlSGFzUHJlZmFiQm91bmRhcnkoY2hpbGQsIHJlc3VsdCkpKSB7XHJcbiAgICAgICAgICAgIHJlc3VsdC5zZXQobm9kZS5pZCwgeyAuLi5kZWNpc2lvbiwgYWN0aW9uOiAnZ2VuZXJhdGUnLCBuaW5lU2xpY2U6IGZhbHNlIH0pO1xyXG4gICAgICAgIH0gZWxzZSBpZiAobm9kZS50eXBlICE9PSAnVEVYVCdcclxuICAgICAgICAgICAgJiYgaXNNZXJnZWRSZXNvdXJjZU5hbWUobm9kZS5uYW1lKVxyXG4gICAgICAgICAgICAmJiAhZGVjaXNpb24uZXhwbGljaXRcclxuICAgICAgICAgICAgJiYgZGVjaXNpb24uYWN0aW9uICE9PSAnaWdub3JlJ1xyXG4gICAgICAgICAgICAmJiBkZWNpc2lvbi5hY3Rpb24gIT09ICd0cmFuc2Zvcm0nXHJcbiAgICAgICAgICAgIC8vIFJlYWwgbWFzayBncm91cHMgaGF2ZSBhbHJlYWR5IGJlZW4gcmVzb2x2ZWQgYnkgdGhlIG1hc2sgcGxhbm5lclxyXG4gICAgICAgICAgICAvLyB0byBlaXRoZXIgYSBzYWZlIGJhc2UrdGludCBvciBhIHdob2xlIGNvbXBvc2l0ZSBmYWxsYmFjay5cclxuICAgICAgICAgICAgJiYgIW5vZGUuY2hpbGRyZW4uc29tZSgoY2hpbGQpID0+IGNoaWxkLmlzTWFzaylcclxuICAgICAgICAgICAgJiYgIWRlY2lzaW9uLm5pbmVTbGljZVxyXG4gICAgICAgICAgICAmJiAhaGFzTWFudWFsRXhwb3J0KG5vZGUpXHJcbiAgICAgICAgICAgICYmICFpc05hbWVkU2xpY2VHcm91cChub2RlKVxyXG4gICAgICAgICAgICAmJiAhaXNQYXRjaENhbmRpZGF0ZShub2RlKSkge1xyXG4gICAgICAgICAgICByZXN1bHQuc2V0KG5vZGUuaWQsIHtcclxuICAgICAgICAgICAgICAgIC4uLmRlY2lzaW9uLFxyXG4gICAgICAgICAgICAgICAgYWN0aW9uOiBpc1Jvb3QgfHwgcHJlZml4TWVyZ2VDb25mbGljdChub2RlLCByZXN1bHQpID8gJ2dlbmVyYXRlJyA6ICdyZW5kZXInLFxyXG4gICAgICAgICAgICB9KTtcclxuICAgICAgICB9IGVsc2Uge1xyXG4gICAgICAgICAgICByZXN1bHQuc2V0KG5vZGUuaWQsIGRlY2lzaW9uKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgbm9kZS5jaGlsZHJlbi5mb3JFYWNoKChjaGlsZCkgPT4gdmlzaXQoY2hpbGQsIGZhbHNlKSk7XHJcbiAgICB9O1xyXG4gICAgcm9vdHMuZm9yRWFjaCgocm9vdCkgPT4gdmlzaXQocm9vdCwgdHJ1ZSkpO1xyXG4gICAgcmV0dXJuIHJlc3VsdDtcclxufVxyXG5cclxuZnVuY3Rpb24gYmFzZVJlYXNvbihcclxuICAgIG5vZGU6IEZpZ21hTm9kZSxcclxuICAgIHJvbGU6IE5vZGVTZW1hbnRpY1JvbGUsXHJcbiAgICBkZWNpc2lvbjogSW1wb3J0RGVjaXNpb24sXHJcbiAgICBpc1Jvb3Q6IGJvb2xlYW4sXHJcbik6IEltcG9ydFBsYW5SZWFzb24ge1xyXG4gICAgaWYgKGRlY2lzaW9uLmFjdGlvbiAhPT0gJ2lnbm9yZScgJiYgbm9kZS5wcmVmYWJOYW1lPy50cmltKCkpIHJldHVybiAncHJlZmFiLXJlZmVyZW5jZSc7XHJcbiAgICBpZiAoZGVjaXNpb24uYWN0aW9uICE9PSAnaWdub3JlJyAmJiBpc1BhdGNoQ2FuZGlkYXRlKG5vZGUpKSByZXR1cm4gJ3NsaWNlLXJlc291cmNlJztcclxuICAgIGlmIChkZWNpc2lvbi5leHBsaWNpdCkgcmV0dXJuICd1c2VyLW92ZXJyaWRlJztcclxuICAgIGlmIChkZWNpc2lvbi5hY3Rpb24gPT09ICdpZ25vcmUnKSByZXR1cm4gJ2lnbm9yZWQnO1xyXG4gICAgaWYgKGlzUm9vdCkgcmV0dXJuICdyb290LXN0cnVjdHVyZSc7XHJcbiAgICBpZiAobm9kZS50eXBlID09PSAnVEVYVCcpIHJldHVybiAnZWRpdGFibGUtdGV4dCc7XHJcbiAgICBpZiAoZGVjaXNpb24ubmluZVNsaWNlIHx8IGlzTmFtZWRTbGljZUdyb3VwKG5vZGUpIHx8IGlzUGF0Y2hDYW5kaWRhdGUobm9kZSkpIHJldHVybiAnc2xpY2UtcmVzb3VyY2UnO1xyXG4gICAgaWYgKGhhc01hbnVhbEV4cG9ydChub2RlKSkgcmV0dXJuICdtYW51YWwtZXhwb3J0JztcclxuICAgIGlmIChpc01lcmdlZFJlc291cmNlTmFtZShub2RlLm5hbWUpKSB7XHJcbiAgICAgICAgcmV0dXJuIGRlY2lzaW9uLmFjdGlvbiA9PT0gJ3JlbmRlcicgPyAncHJlZml4LW1lcmdlJyA6ICdkZWZhdWx0LWdlbmVyYXRlJztcclxuICAgIH1cclxuICAgIGlmIChbJ3BhbmVsJywgJ2xpc3QnLCAnbGF5b3V0JywgJ2J1dHRvbicsICd2aWV3JywgJ2NvbnRlbnQnXS5pbmNsdWRlcyhyb2xlKSkge1xyXG4gICAgICAgIHJldHVybiAnc2VtYW50aWMtY29udGFpbmVyJztcclxuICAgIH1cclxuICAgIGlmIChkZWNpc2lvbi5hY3Rpb24gPT09ICdyZW5kZXInKSByZXR1cm4gJ3Zpc3VhbC1mYWxsYmFjayc7XHJcbiAgICByZXR1cm4gJ2RlZmF1bHQtZ2VuZXJhdGUnO1xyXG59XHJcblxyXG5mdW5jdGlvbiBwbGFubmVkS2luZEZvckVtcHR5VGV4dEhvc3QoXHJcbiAgICBub2RlOiBGaWdtYU5vZGUsXHJcbiAgICByb2xlOiBOb2RlU2VtYW50aWNSb2xlLFxyXG4gICAgZGVjaXNpb246IEltcG9ydERlY2lzaW9uLFxyXG4gICAgY2hpbGRyZW46IEZpZ21hTm9kZVtdLFxyXG4pOiBOb2RlS2luZCB8IHVuZGVmaW5lZCB7XHJcbiAgICBpZiAocm9sZSAhPT0gJ3RleHQnXHJcbiAgICAgICAgfHwgY2hpbGRyZW4ubGVuZ3RoXHJcbiAgICAgICAgfHwgZGVjaXNpb24uYWN0aW9uICE9PSAnZ2VuZXJhdGUnXHJcbiAgICAgICAgfHwgZGVjaXNpb24uZXhwbGljaXRcclxuICAgICAgICB8fCAhaXNTYWZlVmlzdWFsSG9zdChub2RlKSkge1xyXG4gICAgICAgIHJldHVybiB1bmRlZmluZWQ7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gJ2xhYmVsJztcclxufVxyXG5cclxuZnVuY3Rpb24gdmlzdWFsRm9sZEZvck5vZGUoXHJcbiAgICBub2RlOiBGaWdtYU5vZGUsXHJcbiAgICByb2xlOiBOb2RlU2VtYW50aWNSb2xlLFxyXG4gICAgZGVjaXNpb246IEltcG9ydERlY2lzaW9uLFxyXG4gICAgZGVjaXNpb25zOiBSZWFkb25seU1hcDxzdHJpbmcsIEltcG9ydERlY2lzaW9uPixcclxuKTogeyBmb2xkOiBWaXN1YWxGb2xkUGxhbjsga2luZDogTm9kZUtpbmQ7IHJlYXNvbjogSW1wb3J0UGxhblJlYXNvbiB9IHwgdW5kZWZpbmVkIHtcclxuICAgIGlmIChub2RlLnByZWZhYk5hbWU/LnRyaW0oKVxyXG4gICAgICAgIHx8IG5vZGUuY2hpbGRyZW4uc29tZSgoY2hpbGQpID0+IHN1YnRyZWVIYXNQcmVmYWJCb3VuZGFyeShjaGlsZCwgZGVjaXNpb25zKSkpIHJldHVybiB1bmRlZmluZWQ7XHJcbiAgICBjb25zdCBleHBsaWNpdEtpbmRSZXF1ZXN0c0ZvbGQgPSBkZWNpc2lvbi5leHBsaWNpdCA9PT0gdHJ1ZSAmJiAoXHJcbiAgICAgICAgKHJvbGUgPT09ICd0ZXh0JyAmJiAoZGVjaXNpb24ua2luZCA9PT0gJ2xhYmVsJyB8fCBkZWNpc2lvbi5raW5kID09PSAncmljaFRleHQnKSlcclxuICAgICAgICB8fCAocm9sZSA9PT0gJ2ltYWdlJyAmJiAoZGVjaXNpb24ua2luZCA9PT0gJ3Nwcml0ZScgfHwgZGVjaXNpb24ua2luZCA9PT0gJ2J1dHRvbicpKVxyXG4gICAgICAgIHx8IChyb2xlID09PSAnYnV0dG9uJyAmJiBkZWNpc2lvbi5raW5kID09PSAnYnV0dG9uJylcclxuICAgICk7XHJcbiAgICBpZiAoZGVjaXNpb24uYWN0aW9uICE9PSAnZ2VuZXJhdGUnXHJcbiAgICAgICAgfHwgZGVjaXNpb24ubmluZVNsaWNlXHJcbiAgICAgICAgfHwgaXNOYW1lZFNsaWNlR3JvdXAobm9kZSlcclxuICAgICAgICB8fCBpc1BhdGNoQ2FuZGlkYXRlKG5vZGUpXHJcbiAgICAgICAgfHwgKGRlY2lzaW9uLmV4cGxpY2l0ICYmICFleHBsaWNpdEtpbmRSZXF1ZXN0c0ZvbGQpXHJcbiAgICAgICAgfHwgIWlzU2FmZVZpc3VhbEhvc3Qobm9kZSkpIHtcclxuICAgICAgICByZXR1cm4gdW5kZWZpbmVkO1xyXG4gICAgfVxyXG4gICAgY29uc3QgY2hpbGRyZW4gPSBlZmZlY3RpdmVDaGlsZHJlbihub2RlLCBkZWNpc2lvbnMpO1xyXG4gICAgaWYgKHJvbGUgPT09ICd0ZXh0JyAmJiBjaGlsZHJlbi5sZW5ndGggPT09IDEpIHtcclxuICAgICAgICBjb25zdCBjaGlsZCA9IGNoaWxkcmVuWzBdO1xyXG4gICAgICAgIGlmIChjaGlsZC50eXBlID09PSAnVEVYVCdcclxuICAgICAgICAgICAgJiYgY2FuRm9sZFNvdXJjZVZpc2liaWxpdHkobm9kZSwgY2hpbGQpXHJcbiAgICAgICAgICAgICYmICFzdWJ0cmVlSGFzRXhwbGljaXRDb25mbGljdChjaGlsZCwgZGVjaXNpb25zKVxyXG4gICAgICAgICAgICAmJiBmcmFtZXNFcXVpdmFsZW50KG5vZGUuYWJzb2x1dGVCb3VuZGluZ0JveCwgY2hpbGQuYWJzb2x1dGVCb3VuZGluZ0JveClcclxuICAgICAgICAgICAgJiYgdHJhbnNmb3Jtc0ZvbGRhYmxlKG5vZGUsIGNoaWxkKSkge1xyXG4gICAgICAgICAgICByZXR1cm4ge1xyXG4gICAgICAgICAgICAgICAgZm9sZDogZm9sZFBsYW4oJ3NpbmdsZS10ZXh0JywgY2hpbGQpLFxyXG4gICAgICAgICAgICAgICAga2luZDogZGVjaXNpb24ua2luZCA9PT0gJ3JpY2hUZXh0JyA/ICdyaWNoVGV4dCcgOiAnbGFiZWwnLFxyXG4gICAgICAgICAgICAgICAgcmVhc29uOiAnc2luZ2xlLXRleHQtZm9sZCcsXHJcbiAgICAgICAgICAgIH07XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG4gICAgaWYgKHJvbGUgPT09ICdpbWFnZScgJiYgY2hpbGRyZW4ubGVuZ3RoID09PSAxKSB7XHJcbiAgICAgICAgY29uc3QgY2hpbGQgPSBjaGlsZHJlblswXTtcclxuICAgICAgICBpZiAoY2FuVXNlQ2hpbGRBc1Nwcml0ZShjaGlsZCwgZGVjaXNpb25zKVxyXG4gICAgICAgICAgICAmJiBjYW5Gb2xkU291cmNlVmlzaWJpbGl0eShub2RlLCBjaGlsZClcclxuICAgICAgICAgICAgJiYgIXN1YnRyZWVIYXNFeHBsaWNpdENvbmZsaWN0KGNoaWxkLCBkZWNpc2lvbnMpXHJcbiAgICAgICAgICAgICYmIGZyYW1lc0VxdWl2YWxlbnQobm9kZS5hYnNvbHV0ZUJvdW5kaW5nQm94LCBjaGlsZC5hYnNvbHV0ZUJvdW5kaW5nQm94KVxyXG4gICAgICAgICAgICAmJiB0cmFuc2Zvcm1zRm9sZGFibGUobm9kZSwgY2hpbGQpKSB7XHJcbiAgICAgICAgICAgIHJldHVybiB7XHJcbiAgICAgICAgICAgICAgICBmb2xkOiBmb2xkUGxhbignc2luZ2xlLWltYWdlJywgY2hpbGQpLFxyXG4gICAgICAgICAgICAgICAga2luZDogZGVjaXNpb24ua2luZCA9PT0gJ2J1dHRvbicgPyAnYnV0dG9uJyA6ICdzcHJpdGUnLFxyXG4gICAgICAgICAgICAgICAgcmVhc29uOiAnc2luZ2xlLWltYWdlLWZvbGQnLFxyXG4gICAgICAgICAgICB9O1xyXG4gICAgICAgIH1cclxuICAgIH1cclxuICAgIGlmIChyb2xlID09PSAnYnV0dG9uJyAmJiAoZGVjaXNpb24ua2luZCA9PT0gJ2J1dHRvbicgfHwgZGVjaXNpb24ua2luZCA9PT0gJ2F1dG8nKSkge1xyXG4gICAgICAgIGNvbnN0IGNhbmRpZGF0ZXMgPSBjaGlsZHJlbi5maWx0ZXIoKGNoaWxkKSA9PiBjYW5Vc2VDaGlsZEFzU3ByaXRlKGNoaWxkLCBkZWNpc2lvbnMpXHJcbiAgICAgICAgICAgICYmIGNhbkZvbGRTb3VyY2VWaXNpYmlsaXR5KG5vZGUsIGNoaWxkKVxyXG4gICAgICAgICAgICAmJiBmcmFtZXNFcXVpdmFsZW50KG5vZGUuYWJzb2x1dGVCb3VuZGluZ0JveCwgY2hpbGQuYWJzb2x1dGVCb3VuZGluZ0JveClcclxuICAgICAgICAgICAgJiYgdHJhbnNmb3Jtc0ZvbGRhYmxlKG5vZGUsIGNoaWxkKVxyXG4gICAgICAgICAgICAmJiBvcGFjaXR5SXNOZXV0cmFsKGNoaWxkKSk7XHJcbiAgICAgICAgaWYgKGNhbmRpZGF0ZXMubGVuZ3RoID09PSAxXHJcbiAgICAgICAgICAgICYmIGNoaWxkcmVuWzBdID09PSBjYW5kaWRhdGVzWzBdXHJcbiAgICAgICAgICAgICYmICFzdWJ0cmVlSGFzRXhwbGljaXRDb25mbGljdChjYW5kaWRhdGVzWzBdLCBkZWNpc2lvbnMpKSB7XHJcbiAgICAgICAgICAgIHJldHVybiB7XHJcbiAgICAgICAgICAgICAgICBmb2xkOiBmb2xkUGxhbignYmFja2dyb3VuZCcsIGNhbmRpZGF0ZXNbMF0pLFxyXG4gICAgICAgICAgICAgICAga2luZDogJ2J1dHRvbicsXHJcbiAgICAgICAgICAgICAgICByZWFzb246ICdiYWNrZ3JvdW5kLXByb21vdGlvbicsXHJcbiAgICAgICAgICAgIH07XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG4gICAgcmV0dXJuIHVuZGVmaW5lZDtcclxufVxyXG5cclxuLyoqXHJcbiAqIOe8luivkeS4gOasoeWvvOWFpeS9v+eUqOeahOWUr+S4gOinhOWIkuihqOOAgui1hOa6kOaUtumbhuWujOaIkOWQjuWPr+WGjeasoee8luivke+8jOS7peaOpeaUtuacrOWcsOWQjOWQjVxyXG4gKiDotYTmupDlr7kgZGVjaXNpb24g55qE5o+Q5Y2H77ybU2NlbmVOb2RlU3BlYyDkuI7pnaLmnb/or7TmmI7pg73mtojotLnlkIzkuIDlpZfnuq/op4TliJnjgIJcclxuICovXHJcbmV4cG9ydCBmdW5jdGlvbiBjb21waWxlSW1wb3J0UGxhbihcclxuICAgIHJvb3RzOiBGaWdtYU5vZGVbXSxcclxuICAgIGRlY2lzaW9uczogUmVhZG9ubHlNYXA8c3RyaW5nLCBJbXBvcnREZWNpc2lvbj4sXHJcbik6IE1hcDxzdHJpbmcsIE5vZGVJbXBvcnRQbGFuPiB7XHJcbiAgICBkZWNpc2lvbnMgPSByZXNvbHZlQXV0b21hdGljTWVyZ2VEZWNpc2lvbnMocm9vdHMsIGRlY2lzaW9ucyk7XHJcbiAgICBjb25zdCBwbGFucyA9IG5ldyBNYXA8c3RyaW5nLCBOb2RlSW1wb3J0UGxhbj4oKTtcclxuICAgIGNvbnN0IHZpc2l0ID0gKG5vZGU6IEZpZ21hTm9kZSwgaXNSb290OiBib29sZWFuKSA9PiB7XHJcbiAgICAgICAgY29uc3QgZGVjaXNpb24gPSByZXNvbHZlZERlY2lzaW9uKG5vZGUsIGRlY2lzaW9ucyk7XHJcbiAgICAgICAgY29uc3Qgcm9sZSA9IHNlbWFudGljUm9sZUZvck5vZGUobm9kZSwgaXNSb290KTtcclxuICAgICAgICBjb25zdCBwcmVmYWJSZWZlcmVuY2UgPSBkZWNpc2lvbi5hY3Rpb24gIT09ICdpZ25vcmUnICYmIEJvb2xlYW4obm9kZS5wcmVmYWJOYW1lPy50cmltKCkpO1xyXG4gICAgICAgIGNvbnN0IHByZWZhYkRlc2NlbmRhbnQgPSBub2RlLmNoaWxkcmVuLnNvbWUoKGNoaWxkKSA9PiBzdWJ0cmVlSGFzUHJlZmFiQm91bmRhcnkoY2hpbGQsIGRlY2lzaW9ucykpO1xyXG4gICAgICAgIGNvbnN0IGNoaWxkcmVuID0gZWZmZWN0aXZlQ2hpbGRyZW4obm9kZSwgZGVjaXNpb25zKTtcclxuICAgICAgICBjb25zdCBmb2xkID0gdmlzdWFsRm9sZEZvck5vZGUobm9kZSwgcm9sZSwgZGVjaXNpb24sIGRlY2lzaW9ucyk7XHJcbiAgICAgICAgY29uc3QgZW1wdHlUZXh0S2luZCA9IHBsYW5uZWRLaW5kRm9yRW1wdHlUZXh0SG9zdChub2RlLCByb2xlLCBkZWNpc2lvbiwgY2hpbGRyZW4pO1xyXG4gICAgICAgIGNvbnN0IHByZWZpeENvbmZsaWN0ID0gIWlzUm9vdFxyXG4gICAgICAgICAgICAmJiAhcHJlZmFiUmVmZXJlbmNlXHJcbiAgICAgICAgICAgICYmICFwcmVmYWJEZXNjZW5kYW50XHJcbiAgICAgICAgICAgICYmIG5vZGUudHlwZSAhPT0gJ1RFWFQnXHJcbiAgICAgICAgICAgICYmIGlzTWVyZ2VkUmVzb3VyY2VOYW1lKG5vZGUubmFtZSlcclxuICAgICAgICAgICAgJiYgIWRlY2lzaW9uLmV4cGxpY2l0XHJcbiAgICAgICAgICAgICYmIGRlY2lzaW9uLmFjdGlvbiA9PT0gJ2dlbmVyYXRlJ1xyXG4gICAgICAgICAgICAmJiAhZGVjaXNpb24ubmluZVNsaWNlXHJcbiAgICAgICAgICAgICYmICFoYXNNYW51YWxFeHBvcnQobm9kZSlcclxuICAgICAgICAgICAgJiYgIWlzTmFtZWRTbGljZUdyb3VwKG5vZGUpXHJcbiAgICAgICAgICAgICYmICFpc1BhdGNoQ2FuZGlkYXRlKG5vZGUpXHJcbiAgICAgICAgICAgID8gcHJlZml4TWVyZ2VDb25mbGljdChub2RlLCBkZWNpc2lvbnMpXHJcbiAgICAgICAgICAgIDogdW5kZWZpbmVkO1xyXG4gICAgICAgIGNvbnN0IHJlYXNvbiA9IHByZWZhYkRlc2NlbmRhbnQgJiYgIWRlY2lzaW9uLmV4cGxpY2l0ICYmIGRlY2lzaW9uLmFjdGlvbiA9PT0gJ2dlbmVyYXRlJyAmJiAhcHJlZmFiUmVmZXJlbmNlXHJcbiAgICAgICAgICAgID8gJ2RlZmF1bHQtZ2VuZXJhdGUnXHJcbiAgICAgICAgICAgIDogZm9sZD8ucmVhc29uID8/IHByZWZpeENvbmZsaWN0XHJcbiAgICAgICAgICAgICAgICA/PyAoZW1wdHlUZXh0S2luZCA/ICdlZGl0YWJsZS10ZXh0JyA6IGJhc2VSZWFzb24obm9kZSwgcm9sZSwgZGVjaXNpb24sIGlzUm9vdCkpO1xyXG4gICAgICAgIHBsYW5zLnNldChub2RlLmlkLCB7XHJcbiAgICAgICAgICAgIG5vZGVJZDogbm9kZS5pZCxcclxuICAgICAgICAgICAgcm9sZSxcclxuICAgICAgICAgICAgcmVhc29uLFxyXG4gICAgICAgICAgICBraW5kOiBwcmVmYWJSZWZlcmVuY2UgPyAnbm9kZScgOiBmb2xkPy5raW5kID8/IGVtcHR5VGV4dEtpbmQsXHJcbiAgICAgICAgICAgIGZvbGQ6IGZvbGQ/LmZvbGQsXHJcbiAgICAgICAgICAgIHdhcm5pbmc6IHByZWZhYlJlZmVyZW5jZVxyXG4gICAgICAgICAgICAgICAgPyBg5byV55So6aG555uuIFByZWZhYuKAnCR7bm9kZS5wcmVmYWJOYW1lfeKAne+8jCR7bm9kZS5wcmVmYWJQYXRoIHx8IHByZWZhYlVzZXNGaWdtYVNpemUobm9kZS5wcmVmYWJOYW1lISkgPyAn5oyJIEZpZ21hIOiwg+aVtOWuvemrmCcgOiAn5oyJIEZpZ21hIOWunuS+i+ebuOWvueavjee7hOS7tueahOWAjeeOh+e8qeaUvid977yb5LiN5a+85YWl5q2k6IqC54K555qE5Y6f5aeL5YaF5a655Y+K5a2Q5qCRYFxyXG4gICAgICAgICAgICAgICAgOiBwcmVmYWJEZXNjZW5kYW50ICYmICFkZWNpc2lvbi5leHBsaWNpdCAmJiBkZWNpc2lvbi5hY3Rpb24gPT09ICdnZW5lcmF0ZSdcclxuICAgICAgICAgICAgICAgICAgICA/ICflhoXpg6jlrZjlnKggUHJlZmFiIOW8leeUqO+8jOaZuuiDveaooeW8j+S/neeVmeiKgueCuee7k+aehO+8jOS4jeiHquWKqOWQiOW5tuS4uuWbvueJhydcclxuICAgICAgICAgICAgICAgIDogIWZvbGQgJiYgcHJlZml4Q29uZmxpY3RcclxuICAgICAgICAgICAgICAgID8gaW1wb3J0UGxhblJlYXNvblRleHQocHJlZml4Q29uZmxpY3QpXHJcbiAgICAgICAgICAgICAgICA6IHJlYXNvbiA9PT0gJ3ByZWZpeC1tZXJnZSdcclxuICAgICAgICAgICAgICAgICAgICA/ICdpY29uXy9pbWdfIOWJjee8gOaMiSBQTkcg5pW05bGC5ZCI5bm277yM6YeH55So5b2T5YmN5pi+6ZqQ5ZCI5oiQ77yb6ZqQ6JeP5a2Q5bGC5LiN55Sf5oiQ54us56uL6IqC54K5J1xyXG4gICAgICAgICAgICAgICAgICAgIDogdW5kZWZpbmVkLFxyXG4gICAgICAgIH0pO1xyXG4gICAgICAgIG5vZGUuY2hpbGRyZW4uZm9yRWFjaCgoY2hpbGQpID0+IHZpc2l0KGNoaWxkLCBmYWxzZSkpO1xyXG4gICAgfTtcclxuICAgIHJvb3RzLmZvckVhY2goKHJvb3QpID0+IHZpc2l0KHJvb3QsIHRydWUpKTtcclxuICAgIHJldHVybiBwbGFucztcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIGFubm90YXRlVHJlZVdpdGhJbXBvcnRQbGFuKFxyXG4gICAgdHJlZTogVHJlZU5vZGVEdG9bXSxcclxuICAgIHBsYW5zOiBSZWFkb25seU1hcDxzdHJpbmcsIE5vZGVJbXBvcnRQbGFuPixcclxuKTogVHJlZU5vZGVEdG9bXSB7XHJcbiAgICByZXR1cm4gdHJlZS5tYXAoKG5vZGUpID0+IHtcclxuICAgICAgICBjb25zdCBwbGFuID0gcGxhbnMuZ2V0KG5vZGUuaWQpO1xyXG4gICAgICAgIHJldHVybiB7XHJcbiAgICAgICAgICAgIC4uLm5vZGUsXHJcbiAgICAgICAgICAgIHJlYXNvbjogcGxhbj8ucmVhc29uLFxyXG4gICAgICAgICAgICB3YXJuaW5nOiBub2RlLndhcm5pbmcgJiYgcGxhbj8ud2FybmluZyAmJiBub2RlLndhcm5pbmcuaW5jbHVkZXMocGxhbi53YXJuaW5nKVxyXG4gICAgICAgICAgICAgICAgPyBub2RlLndhcm5pbmdcclxuICAgICAgICAgICAgICAgIDogWy4uLm5ldyBTZXQoW25vZGUud2FybmluZywgcGxhbj8ud2FybmluZ10uZmlsdGVyKEJvb2xlYW4pKV0uam9pbign77ybJykgfHwgdW5kZWZpbmVkLFxyXG4gICAgICAgICAgICBmb2xkOiBwbGFuPy5mb2xkPy5raW5kLFxyXG4gICAgICAgICAgICBhYnNvcmJlZE5vZGVJZHM6IHBsYW4/LmZvbGQ/LmFic29yYmVkTm9kZUlkcyxcclxuICAgICAgICAgICAgY2hpbGRyZW46IGFubm90YXRlVHJlZVdpdGhJbXBvcnRQbGFuKG5vZGUuY2hpbGRyZW4sIHBsYW5zKSxcclxuICAgICAgICB9O1xyXG4gICAgfSk7XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBpbXBvcnRQbGFuUmVhc29uVGV4dChyZWFzb246IEltcG9ydFBsYW5SZWFzb24gfCB1bmRlZmluZWQpOiBzdHJpbmcge1xyXG4gICAgc3dpdGNoIChyZWFzb24pIHtcclxuICAgICAgICBjYXNlICdpZ25vcmVkJzogcmV0dXJuICfoioLngrnnrZbnlaXorr7kuLrlv73nlaXvvIzkuI3lr7zlhaUnO1xyXG4gICAgICAgIGNhc2UgJ3ByZWZhYi1yZWZlcmVuY2UnOiByZXR1cm4gJ+W8leeUqOmhueebruW3suaciSBQcmVmYWInO1xyXG4gICAgICAgIGNhc2UgJ3Jvb3Qtc3RydWN0dXJlJzogcmV0dXJuICfkv53nlZnkuLogUHJlZmFiIOaguee7k+aehCc7XHJcbiAgICAgICAgY2FzZSAnbWFudWFsLWV4cG9ydCc6IHJldHVybiAn5qOA5rWL5YiwIEZpZ21hIEV4cG9ydO+8jOaMieaVtOWxgui1hOa6kOWvvOWFpSc7XHJcbiAgICAgICAgY2FzZSAnc2xpY2UtcmVzb3VyY2UnOiByZXR1cm4gJ+ivhuWIq+S4uuS4iS/kuZ3lrqvotYTmupAnO1xyXG4gICAgICAgIGNhc2UgJ3ByZWZpeC1tZXJnZSc6IHJldHVybiAnaWNvbl8vaW1nXyDliY3nvIDpu5jorqTlkIjlubbkuLrljZXkuKrotYTmupAnO1xyXG4gICAgICAgIGNhc2UgJ3ByZWZpeC1tZXJnZS1zbGljZS1jb25mbGljdCc6IHJldHVybiAn5YmN57yA5ZCI5bm25bey5Zue6YCA77ya5YaF6YOo5a2Y5Zyo54us56uL5LiJL+S5neWuq+i1hOa6kO+8jOS/neeVmeWFtue7k+aehOS4juWIh+eJh+iDveWKmyc7XHJcbiAgICAgICAgY2FzZSAncHJlZml4LW1lcmdlLW92ZXJyaWRlLWNvbmZsaWN0JzogcmV0dXJuICfliY3nvIDlkIjlubblt7Llm57pgIDvvJrlrZDlsYLlrZjlnKjmiYvliqjnrZbnlaXmiJblkb3lkI3vvIzkv53nlZnni6znq4vlrZDoioLngrknO1xyXG4gICAgICAgIGNhc2UgJ3NlbWFudGljLWNvbnRhaW5lcic6IHJldHVybiAn5L+d55WZIENvY29zIOi/kOihjOaXtuivreS5ieWuueWZqCc7XHJcbiAgICAgICAgY2FzZSAnZWRpdGFibGUtdGV4dCc6IHJldHVybiAn5L+d55WZ5Li65Y+v57yW6L6R5paH5a2XJztcclxuICAgICAgICBjYXNlICdzaW5nbGUtaW1hZ2UtZm9sZCc6IHJldHVybiAn5Y2V5LiA5Zu+54mH5a2Q5bGC5o+Q5Y2H5Yiw54i26IqC54K5JztcclxuICAgICAgICBjYXNlICdzaW5nbGUtdGV4dC1mb2xkJzogcmV0dXJuICfljZXkuIDmloflrZflrZDlsYLmj5DljYfliLDniLboioLngrknO1xyXG4gICAgICAgIGNhc2UgJ2JhY2tncm91bmQtcHJvbW90aW9uJzogcmV0dXJuICfog4zmma/otYTmupDmj5DljYfliLDniLboioLngrnvvIzkv53nlZnlhoXlrrnlrZDlsYInO1xyXG4gICAgICAgIGNhc2UgJ3Zpc3VhbC1mYWxsYmFjayc6IHJldHVybiAn57qv6KeG6KeJ5YaF5a655oyJIFBORyDlr7zlhaUnO1xyXG4gICAgICAgIGNhc2UgJ3VzZXItb3ZlcnJpZGUnOiByZXR1cm4gJ+mHh+eUqOaJi+WKqOiKgueCueetlueVpSc7XHJcbiAgICAgICAgY2FzZSAnZGVmYXVsdC1nZW5lcmF0ZSc6IHJldHVybiAn5oyJ5Y+v57yW6L6R6IqC54K557uT5p6E55Sf5oiQJztcclxuICAgICAgICBkZWZhdWx0OiByZXR1cm4gJyc7XHJcbiAgICB9XHJcbn1cclxuIl19