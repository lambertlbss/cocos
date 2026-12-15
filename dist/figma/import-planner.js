"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.semanticRoleForNode = semanticRoleForNode;
exports.normalizeFigmaSliceDecision = normalizeFigmaSliceDecision;
exports.normalizePrefabDecision = normalizePrefabDecision;
exports.ancestorsOfEmptyNodes = ancestorsOfEmptyNodes;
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
function emptyDecision(decision) {
    return { ...decision, kind: 'node', nineSlice: false, explicit: true };
}
/** Valid Figma slice geometry owns its strategy unless the user omits the visuals.
 * The renderer supplies its analyzed patchCandidate instead of re-reading geometry.
 */
function normalizeFigmaSliceDecision(decision, hasFigmaSlice) {
    if (decision.action === 'empty')
        return emptyDecision(decision);
    if (!hasFigmaSlice || decision.action === 'ignore')
        return decision;
    return { ...decision, action: 'render', kind: (0, import_actions_1.kindForImportAction)(decision.kind, 'render', true), nineSlice: true };
}
/** An explicit Prefab parameter owns the boundary unless omitted or kept empty. */
function normalizePrefabDecision(decision, prefabName) {
    if (decision.action === 'empty')
        return emptyDecision(decision);
    if (!(prefabName === null || prefabName === void 0 ? void 0 : prefabName.trim()) || decision.action === 'ignore')
        return decision;
    return { ...decision, action: 'generate', kind: 'node', nineSlice: false };
}
function resolvedDecision(node, decisions) {
    var _a, _b;
    const decision = (_a = decisions.get(node.id)) !== null && _a !== void 0 ? _a : defaultDecision(node);
    if (decision.preserveForEmpty && decision.action === 'generate')
        return decision;
    return ((_b = node.prefabName) === null || _b === void 0 ? void 0 : _b.trim())
        ? normalizePrefabDecision(decision, node.prefabName)
        : normalizeFigmaSliceDecision(decision, (0, analyzer_1.isPatchCandidate)(node));
}
function subtreeHasPrefabBoundary(node, decisions) {
    var _a, _b;
    const decision = (_a = decisions.get(node.id)) !== null && _a !== void 0 ? _a : defaultDecision(node);
    if (decision.action === 'ignore' || decision.action === 'empty')
        return false;
    if ((_b = node.prefabName) === null || _b === void 0 ? void 0 : _b.trim())
        return true;
    // A deliberate ancestor terminal strategy owns its entire subtree.
    if (decision.explicit && (decision.action === 'render' || decision.action === 'transform'))
        return false;
    return node.children.some((child) => subtreeHasPrefabBoundary(child, decisions));
}
/** Keep the same path to a manually selected empty node in the panel and the importer.
 * An outer replacement, explicit raster, update or ignore still owns its whole subtree.
 */
function ancestorsOfEmptyNodes(roots, getDecision, isPrefab) {
    const ancestors = new Set();
    const visit = (node) => {
        const decision = getDecision(node);
        if (decision.action === 'empty')
            return true;
        if (decision.action === 'ignore' || decision.action === 'transform' || isPrefab(node)
            || (decision.explicit && (decision.action === 'render' || decision.nineSlice)))
            return false;
        let found = false;
        // Visit every branch, including siblings after the first match.
        for (const child of node.children) {
            if (visit(child))
                found = true;
        }
        if (found)
            ancestors.add(node.id);
        return found;
    };
    roots.forEach(visit);
    return ancestors;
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
    const emptyAncestors = ancestorsOfEmptyNodes(roots, (node) => { var _a; return (_a = decisions.get(node.id)) !== null && _a !== void 0 ? _a : { action: 'generate' }; }, (node) => { var _a; return Boolean(((_a = node.prefabName) === null || _a === void 0 ? void 0 : _a.trim()) || node.prefabPath); });
    const visit = (node, isRoot) => {
        var _a;
        const decision = resolvedDecision(node, result);
        if (decision.action === 'empty') {
            result.set(node.id, decision);
            return;
        }
        if (emptyAncestors.has(node.id)) {
            // An automatic slice may already have forced Sprite in the incoming map.
            const kind = decision.explicit ? decision.kind : (0, analyzer_1.inferKind)(node);
            result.set(node.id, { ...decision, action: 'generate', kind, nineSlice: false, preserveForEmpty: true });
        }
        else if ((_a = node.prefabName) === null || _a === void 0 ? void 0 : _a.trim()) {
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
    if (decision.preserveForEmpty && ((0, analyzer_1.isPatchCandidate)(node) || (0, analyzer_1.hasManualExport)(node) || (0, analyzer_1.isNamedSliceGroup)(node))) {
        return 'default-generate';
    }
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
        if (decision.action === 'empty') {
            plans.set(node.id, { nodeId: node.id, role, reason: 'empty-node', kind: 'node' });
            return;
        }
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
        case 'empty-node': return '只保留节点名和画框，不导入自身内容或子节点。';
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
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiaW1wb3J0LXBsYW5uZXIuanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyIuLi8uLi9zb3VyY2UvZmlnbWEvaW1wb3J0LXBsYW5uZXIudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6Ijs7QUFnREEsa0RBNEJDO0FBa0JELGtFQUlDO0FBR0QsMERBSUM7QUF5QkQsc0RBcUJDO0FBZ0lELHdFQThDQztBQXNIRCw4Q0F1REM7QUFFRCxnRUFpQkM7QUFFRCxvREFxQkM7QUFoaEJELHlDQU9vQjtBQUNwQixzREFBbUc7QUFFbkcsTUFBTSxlQUFlLEdBQUcsSUFBSSxHQUFHLENBQUM7SUFDNUIsVUFBVTtJQUNWLFFBQVE7SUFDUixPQUFPO0lBQ1AsT0FBTztJQUNQLFNBQVM7SUFDVCxXQUFXO0lBQ1gsZUFBZTtJQUNmLFVBQVU7Q0FDYixDQUFDLENBQUM7QUFFSCxNQUFNLGlCQUFpQixHQUFHLElBQUksR0FBRyxDQUFDO0lBQzlCLHNCQUFzQjtJQUN0QixvQkFBb0I7SUFDcEIsbUNBQW1DO0lBQ25DLFlBQVk7SUFDWixVQUFVO0lBQ1YsTUFBTTtDQUNULENBQUMsQ0FBQztBQUVILE1BQU0sV0FBVyxHQUFHLGlGQUFpRixDQUFDO0FBRXRHLFNBQVMsY0FBYyxDQUFDLElBQTZCO0lBQ2pELE9BQU8sSUFBSSxDQUFDLElBQUksQ0FBQyxJQUFJLEVBQUUsQ0FBQyxTQUFTLENBQUMsTUFBTSxDQUFDLENBQUM7QUFDOUMsQ0FBQztBQUVELFNBQWdCLG1CQUFtQixDQUMvQixJQUE2QixFQUM3QixNQUFNLEdBQUcsS0FBSztJQUVkLElBQUksTUFBTSxFQUFFLENBQUM7UUFDVCxPQUFPLE1BQU0sQ0FBQztJQUNsQixDQUFDO0lBQ0QsTUFBTSxJQUFJLEdBQUcsY0FBYyxDQUFDLElBQUksQ0FBQyxDQUFDO0lBQ2xDLE1BQU0sS0FBSyxHQUFHLElBQUksQ0FBQyxpQkFBaUIsQ0FBQyxPQUFPLENBQUMsQ0FBQztJQUM5QyxJQUFJLEtBQUssS0FBSyxNQUFNO1FBQUUsT0FBTyxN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QUFDO1FBQ3JELEtBQUssNkJBQTZCLENBQUMsQ0FBQyxPQUFPLGlDQUFpQyxDQUFDO1FBQzdFLEtBQUssZ0NBQWdDLENBQUMsQ0FBQyxPQUFPLDZCQUE2QixDQUFDO1FBQzVFLEtBQUssb0JBQW9CLENBQUMsQ0FBQyxPQUFPLGtCQUFrQixDQUFDO1FBQ3JELEtBQUssZUFBZSxDQUFDLENBQUMsT0FBTyxVQUFVLENBQUM7UUFDeEMsS0FBSyxtQkFBbUIsQ0FBQyxDQUFDLE9BQU8sY0FBYyxDQUFDO1FBQ2hELEtBQUssa0JBQWtCLENBQUMsQ0FBQyxPQUFPLGNBQWMsQ0FBQztRQUMvQyxLQUFLLHNCQUFzQixDQUFDLENBQUMsT0FBTyxtQkFBbUIsQ0FBQztRQUN4RCxLQUFLLGlCQUFpQixDQUFDLENBQUMsT0FBTyxlQUFlLENBQUM7UUFDL0MsS0FBSyxlQUFlLENBQUMsQ0FBQyxPQUFPLFVBQVUsQ0FBQztRQUN4QyxLQUFLLGtCQUFrQixDQUFDLENBQUMsT0FBTyxZQUFZLENBQUM7UUFDN0MsT0FBTyxDQUFDLENBQUMsT0FBTyxFQUFFLENBQUM7SUFDdkIsQ0FBQztBQUNMLENBQUMiLCJzb3VyY2VzQ29udGVudCI6WyJpbXBvcnQgdHlwZSB7XHJcbiAgICBGaWdtYU5vZGUsXHJcbiAgICBJbXBvcnRBY3Rpb24sXHJcbiAgICBJbXBvcnREZWNpc2lvbixcclxuICAgIEltcG9ydFBsYW5SZWFzb24sXHJcbiAgICBOb2RlSW1wb3J0UGxhbixcclxuICAgIE5vZGVLaW5kLFxyXG4gICAgTm9kZVNlbWFudGljUm9sZSxcclxuICAgIFJlY3QsXHJcbiAgICBUcmVlTm9kZUR0byxcclxuICAgIFZpc3VhbEZvbGRQbGFuLFxyXG59IGZyb20gJy4uL3R5cGVzJztcclxuaW1wb3J0IHtcclxuICAgIGhhc0hpZGRlbkRlc2NlbmRhbnQsXHJcbiAgICBoYXNNYW51YWxFeHBvcnQsXHJcbiAgICBpbmZlckFjdGlvbixcclxuICAgIGluZmVyS2luZCxcclxuICAgIGlzTmFtZWRTbGljZUdyb3VwLFxyXG4gICAgaXNQYXRjaENhbmRpZGF0ZSxcclxufSBmcm9tICcuL2FuYWx5emVyJztcclxuaW1wb3J0IHsgaXNNZXJnZWRSZXNvdXJjZU5hbWUsIGtpbmRGb3JJbXBvcnRBY3Rpb24sIHByZWZhYlVzZXNGaWdtYVNpemUgfSBmcm9tICcuLi9pbXBvcnQtYWN0aW9ucyc7XHJcblxyXG5jb25zdCBDT05UQUlORVJfVFlQRVMgPSBuZXcgU2V0KFtcclxuICAgICdET0NVTUVOVCcsXHJcbiAgICAnQ0FOVkFTJyxcclxuICAgICdGUkFNRScsXHJcbiAgICAnR1JPVVAnLFxyXG4gICAgJ1NFQ1RJT04nLFxyXG4gICAgJ0NPTVBPTkVOVCcsXHJcbiAgICAnQ09NUE9ORU5UX1NFVCcsXHJcbiAgICAnSU5TVEFOQ0UnLFxyXG5dKTtcclxuXHJcbmNvbnN0IFNDUk9MTF9ESVJFQ1RJT05TID0gbmV3IFNldChbXHJcbiAgICAnSE9SSVpPTlRBTF9TQ1JPTExJTkcnLFxyXG4gICAgJ1ZFUlRJQ0FMX1NDUk9MTElORycsXHJcbiAgICAnSE9SSVpPTlRBTF9BTkRfVkVSVElDQUxfU0NST0xMSU5HJyxcclxuICAgICdIT1JJWk9OVEFMJyxcclxuICAgICdWRVJUSUNBTCcsXHJcbiAgICAnQk9USCcsXHJcbl0pO1xyXG5cclxuY29uc3QgUk9MRV9QUkVGSVggPSAvXihwYW5lbHxsaXN0fGxheW91dHxidG58YnV0dG9ufGltZ3xpbWFnZXxpY29ufGJnfHNwcml0ZXx0eHR8dGV4dHxsYWJlbCkoPzpffCQpL2k7XHJcblxyXG5mdW5jdGlvbiBub3JtYWxpemVkTmFtZShub2RlOiBQaWNrPEZpZ21hTm9kZSwgJ25hbWUnPik6IHN0cmluZyB7XHJcbiAgICByZXR1cm4gbm9kZS5uYW1lLnRyaW0oKS5ub3JtYWxpemUoJ05GS0MnKTtcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIHNlbWFudGljUm9sZUZvck5vZGUoXHJcbiAgICBub2RlOiBQaWNrPEZpZ21hTm9kZSwgJ25hbWUnPixcclxuICAgIGlzUm9vdCA9IGZhbHNlLFxyXG4pOiBOb2RlU2VtYW50aWNSb2xlIHtcclxuICAgIGlmIChpc1Jvb3QpIHtcclxuICAgICAgICByZXR1cm4gJ3Jvb3QnO1xyXG4gICAgfVxyXG4gICAgY29uc3QgbmFtZSA9IG5vcm1hbGl6ZWROYW1lKG5vZGUpO1xyXG4gICAgY29uc3QgbG93ZXIgPSBuYW1lLnRvTG9jYWxlTG93ZXJDYXNlKCdlbi1VUycpO1xyXG4gICAgaWYgKGxvd2VyID09PSAndmlldycpIHJldHVybiAndmlldyc7XHJcbiAgICBpZiAobG93ZXIgPT09ICdjb250ZW50JykgcmV0dXJuICdjb250ZW50JztcclxuICAgIGNvbnN0IG1hdGNoID0gUk9MRV9QUkVGSVguZXhlYyhsb3dlcik7XHJcbiAgICBzd2l0Y2ggKG1hdGNoPy5bMV0pIHtcclxuICAgICAgICBjYXNlICdwYW5lbCc6IHJldHVybiAncGFuZWwnO1xyXG4gICAgICAgIGNhc2UgJ2xpc3QnOiByZXR1cm4gJ2xpc3QnO1xyXG4gICAgICAgIGNhc2UgJ2xheW91dCc6IHJldHVybiAnbGF5b3V0JztcclxuICAgICAgICBjYXNlICdidG4nOlxyXG4gICAgICAgIGNhc2UgJ2J1dHRvbic6IHJldHVybiAnYnV0dG9uJztcclxuICAgICAgICBjYXNlICdpbWcnOlxyXG4gICAgICAgIGNhc2UgJ2ltYWdlJzpcclxuICAgICAgICBjYXNlICdpY29uJzpcclxuICAgICAgICBjYXNlICdiZyc6XHJcbiAgICAgICAgY2FzZSAnc3ByaXRlJzogcmV0dXJuICdpbWFnZSc7XHJcbiAgICAgICAgY2FzZSAndHh0JzpcclxuICAgICAgICBjYXNlICd0ZXh0JzpcclxuICAgICAgICBjYXNlICdsYWJlbCc6IHJldHVybiAndGV4dCc7XHJcbiAgICAgICAgZGVmYXVsdDogcmV0dXJuICd1bmtub3duJztcclxuICAgIH1cclxufVxyXG5cclxuZnVuY3Rpb24gZGVmYXVsdERlY2lzaW9uKG5vZGU6IEZpZ21hTm9kZSk6IEltcG9ydERlY2lzaW9uIHtcclxuICAgIHJldHVybiB7XHJcbiAgICAgICAgYWN0aW9uOiBpbmZlckFjdGlvbihub2RlKSxcclxuICAgICAgICBraW5kOiBpbmZlcktpbmQobm9kZSksXHJcbiAgICAgICAgbmluZVNsaWNlOiBpc1BhdGNoQ2FuZGlkYXRlKG5vZGUpLFxyXG4gICAgICAgIGV4cGxpY2l0OiBmYWxzZSxcclxuICAgIH07XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGVtcHR5RGVjaXNpb248VCBleHRlbmRzIEltcG9ydERlY2lzaW9uPihkZWNpc2lvbjogVCk6IFQge1xyXG4gICAgcmV0dXJuIHsgLi4uZGVjaXNpb24sIGtpbmQ6ICdub2RlJywgbmluZVNsaWNlOiBmYWxzZSwgZXhwbGljaXQ6IHRydWUgfTtcclxufVxyXG5cclxuLyoqIFZhbGlkIEZpZ21hIHNsaWNlIGdlb21ldHJ5IG93bnMgaXRzIHN0cmF0ZWd5IHVubGVzcyB0aGUgdXNlciBvbWl0cyB0aGUgdmlzdWFscy5cclxuICogVGhlIHJlbmRlcmVyIHN1cHBsaWVzIGl0cyBhbmFseXplZCBwYXRjaENhbmRpZGF0ZSBpbnN0ZWFkIG9mIHJlLXJlYWRpbmcgZ2VvbWV0cnkuXHJcbiAqL1xyXG5leHBvcnQgZnVuY3Rpb24gbm9ybWFsaXplRmlnbWFTbGljZURlY2lzaW9uPFQgZXh0ZW5kcyBJbXBvcnREZWNpc2lvbj4oZGVjaXNpb246IFQsIGhhc0ZpZ21hU2xpY2U6IGJvb2xlYW4pOiBUIHtcclxuICAgIGlmIChkZWNpc2lvbi5hY3Rpb24gPT09ICdlbXB0eScpIHJldHVybiBlbXB0eURlY2lzaW9uKGRlY2lzaW9uKTtcclxuICAgIGlmICghaGFzRmlnbWFTbGljZSB8fCBkZWNpc2lvbi5hY3Rpb24gPT09ICdpZ25vcmUnKSByZXR1cm4gZGVjaXNpb247XHJcbiAgICByZXR1cm4geyAuLi5kZWNpc2lvbiwgYWN0aW9uOiAncmVuZGVyJywga2luZDoga2luZEZvckltcG9ydEFjdGlvbihkZWNpc2lvbi5raW5kLCAncmVuZGVyJywgdHJ1ZSksIG5pbmVTbGljZTogdHJ1ZSB9O1xyXG59XHJcblxyXG4vKiogQW4gZXhwbGljaXQgUHJlZmFiIHBhcmFtZXRlciBvd25zIHRoZSBib3VuZGFyeSB1bmxlc3Mgb21pdHRlZCBvciBrZXB0IGVtcHR5LiAqL1xyXG5leHBvcnQgZnVuY3Rpb24gbm9ybWFsaXplUHJlZmFiRGVjaXNpb248VCBleHRlbmRzIEltcG9ydERlY2lzaW9uPihkZWNpc2lvbjogVCwgcHJlZmFiTmFtZT86IHN0cmluZyk6IFQge1xyXG4gICAgaWYgKGRlY2lzaW9uLmFjdGlvbiA9PT0gJ2VtcHR5JykgcmV0dXJuIGVtcHR5RGVjaXNpb24oZGVjaXNpb24pO1xyXG4gICAgaWYgKCFwcmVmYWJOYW1lPy50cmltKCkgfHwgZGVjaXNpb24uYWN0aW9uID09PSAnaWdub3JlJykgcmV0dXJuIGRlY2lzaW9uO1xyXG4gICAgcmV0dXJuIHsgLi4uZGVjaXNpb24sIGFjdGlvbjogJ2dlbmVyYXRlJywga2luZDogJ25vZGUnLCBuaW5lU2xpY2U6IGZhbHNlIH07XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHJlc29sdmVkRGVjaXNpb24oXHJcbiAgICBub2RlOiBGaWdtYU5vZGUsXHJcbiAgICBkZWNpc2lvbnM6IFJlYWRvbmx5TWFwPHN0cmluZywgSW1wb3J0RGVjaXNpb24+LFxyXG4pOiBJbXBvcnREZWNpc2lvbiB7XHJcbiAgICBjb25zdCBkZWNpc2lvbiA9IGRlY2lzaW9ucy5nZXQobm9kZS5pZCkgPz8gZGVmYXVsdERlY2lzaW9uKG5vZGUpO1xyXG4gICAgaWYgKGRlY2lzaW9uLnByZXNlcnZlRm9yRW1wdHkgJiYgZGVjaXNpb24uYWN0aW9uID09PSAnZ2VuZXJhdGUnKSByZXR1cm4gZGVjaXNpb247XHJcbiAgICByZXR1cm4gbm9kZS5wcmVmYWJOYW1lPy50cmltKClcclxuICAgICAgICA/IG5vcm1hbGl6ZVByZWZhYkRlY2lzaW9uKGRlY2lzaW9uLCBub2RlLnByZWZhYk5hbWUpXHJcbiAgICAgICAgOiBub3JtYWxpemVGaWdtYVNsaWNlRGVjaXNpb24oZGVjaXNpb24sIGlzUGF0Y2hDYW5kaWRhdGUobm9kZSkpO1xyXG59XHJcblxyXG5mdW5jdGlvbiBzdWJ0cmVlSGFzUHJlZmFiQm91bmRhcnkobm9kZTogRmlnbWFOb2RlLCBkZWNpc2lvbnM6IFJlYWRvbmx5TWFwPHN0cmluZywgSW1wb3J0RGVjaXNpb24+KTogYm9vbGVhbiB7XHJcbiAgICBjb25zdCBkZWNpc2lvbiA9IGRlY2lzaW9ucy5nZXQobm9kZS5pZCkgPz8gZGVmYXVsdERlY2lzaW9uKG5vZGUpO1xyXG4gICAgaWYgKGRlY2lzaW9uLmFjdGlvbiA9PT0gJ2lnbm9yZScgfHwgZGVjaXNpb24uYWN0aW9uID09PSAnZW1wdHknKSByZXR1cm4gZmFsc2U7XHJcbiAgICBpZiAobm9kZS5wcmVmYWJOYW1lPy50cmltKCkpIHJldHVybiB0cnVlO1xyXG4gICAgLy8gQSBkZWxpYmVyYXRlIGFuY2VzdG9yIHRlcm1pbmFsIHN0cmF0ZWd5IG93bnMgaXRzIGVudGlyZSBzdWJ0cmVlLlxyXG4gICAgaWYgKGRlY2lzaW9uLmV4cGxpY2l0ICYmIChkZWNpc2lvbi5hY3Rpb24gPT09ICdyZW5kZXInIHx8IGRlY2lzaW9uLmFjdGlvbiA9PT0gJ3RyYW5zZm9ybScpKSByZXR1cm4gZmFsc2U7XHJcbiAgICByZXR1cm4gbm9kZS5jaGlsZHJlbi5zb21lKChjaGlsZCkgPT4gc3VidHJlZUhhc1ByZWZhYkJvdW5kYXJ5KGNoaWxkLCBkZWNpc2lvbnMpKTtcclxufVxyXG5cclxuLyoqIEtlZXAgdGhlIHNhbWUgcGF0aCB0byBhIG1hbnVhbGx5IHNlbGVjdGVkIGVtcHR5IG5vZGUgaW4gdGhlIHBhbmVsIGFuZCB0aGUgaW1wb3J0ZXIuXHJcbiAqIEFuIG91dGVyIHJlcGxhY2VtZW50LCBleHBsaWNpdCByYXN0ZXIsIHVwZGF0ZSBvciBpZ25vcmUgc3RpbGwgb3ducyBpdHMgd2hvbGUgc3VidHJlZS5cclxuICovXHJcbmV4cG9ydCBmdW5jdGlvbiBhbmNlc3RvcnNPZkVtcHR5Tm9kZXM8VCBleHRlbmRzIHsgaWQ6IHN0cmluZzsgY2hpbGRyZW46IFRbXSB9PihcclxuICAgIHJvb3RzOiBUW10sXHJcbiAgICBnZXREZWNpc2lvbjogKG5vZGU6IFQpID0+IHsgYWN0aW9uOiBJbXBvcnRBY3Rpb247IGV4cGxpY2l0PzogYm9vbGVhbjsgbmluZVNsaWNlPzogYm9vbGVhbiB9LFxyXG4gICAgaXNQcmVmYWI6IChub2RlOiBUKSA9PiBib29sZWFuLFxyXG4pOiBTZXQ8c3RyaW5nPiB7XHJcbiAgICBjb25zdCBhbmNlc3RvcnMgPSBuZXcgU2V0PHN0cmluZz4oKTtcclxuICAgIGNvbnN0IHZpc2l0ID0gKG5vZGU6IFQpOiBib29sZWFuID0+IHtcclxuICAgICAgICBjb25zdCBkZWNpc2lvbiA9IGdldERlY2lzaW9uKG5vZGUpO1xyXG4gICAgICAgIGlmIChkZWNpc2lvbi5hY3Rpb24gPT09ICdlbXB0eScpIHJldHVybiB0cnVlO1xyXG4gICAgICAgIGlmIChkZWNpc2lvbi5hY3Rpb24gPT09ICdpZ25vcmUnIHx8IGRlY2lzaW9uLmFjdGlvbiA9PT0gJ3RyYW5zZm9ybScgfHwgaXNQcmVmYWIobm9kZSlcclxuICAgICAgICAgICAgfHwgKGRlY2lzaW9uLmV4cGxpY2l0ICYmIChkZWNpc2lvbi5hY3Rpb24gPT09ICdyZW5kZXInIHx8IGRlY2lzaW9uLm5pbmVTbGljZSkpKSByZXR1cm4gZmFsc2U7XHJcbiAgICAgICAgbGV0IGZvdW5kID0gZmFsc2U7XHJcbiAgICAgICAgLy8gVmlzaXQgZXZlcnkgYnJhbmNoLCBpbmNsdWRpbmcgc2libGluZ3MgYWZ0ZXIgdGhlIGZpcnN0IG1hdGNoLlxyXG4gICAgICAgIGZvciAoY29uc3QgY2hpbGQgb2Ygbm9kZS5jaGlsZHJlbikge1xyXG4gICAgICAgICAgICBpZiAodmlzaXQoY2hpbGQpKSBmb3VuZCA9IHRydWU7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGlmIChmb3VuZCkgYW5jZXN0b3JzLmFkZChub2RlLmlkKTtcclxuICAgICAgICByZXR1cm4gZm91bmQ7XHJcbiAgICB9O1xyXG4gICAgcm9vdHMuZm9yRWFjaCh2aXNpdCk7XHJcbiAgICByZXR1cm4gYW5jZXN0b3JzO1xyXG59XHJcblxyXG5mdW5jdGlvbiB2aXNpYmxlUGFpbnRzKG5vZGU6IEZpZ21hTm9kZSk6IGJvb2xlYW4ge1xyXG4gICAgY29uc3QgaGFzRmlsbCA9IG5vZGUuZmlsbHMuc29tZSgocGFpbnQpID0+IHBhaW50LnZpc2libGUgIT09IGZhbHNlICYmIChwYWludC5vcGFjaXR5ID8/IDEpID4gMCk7XHJcbiAgICBjb25zdCBoYXNTdHJva2UgPSBub2RlLnN0cm9rZVdlaWdodCA+IDBcclxuICAgICAgICAmJiBub2RlLnN0cm9rZXMuc29tZSgocGFpbnQpID0+IHBhaW50LnZpc2libGUgIT09IGZhbHNlICYmIChwYWludC5vcGFjaXR5ID8/IDEpID4gMCk7XHJcbiAgICBjb25zdCBoYXNFZmZlY3QgPSBub2RlLmVmZmVjdHMuc29tZSgoZWZmZWN0KSA9PiBlZmZlY3QudmlzaWJsZSAhPT0gZmFsc2UpO1xyXG4gICAgcmV0dXJuIGhhc0ZpbGwgfHwgaGFzU3Ryb2tlIHx8IGhhc0VmZmVjdDtcclxufVxyXG5cclxuZnVuY3Rpb24gaGFzUnVudGltZUNvbnRhaW5lckJlaGF2aW9yKG5vZGU6IEZpZ21hTm9kZSk6IGJvb2xlYW4ge1xyXG4gICAgY29uc3Qgb3ZlcmZsb3cgPSBub2RlLm92ZXJmbG93RGlyZWN0aW9uPy50cmltKCkudG9VcHBlckNhc2UoKSA/PyAnJztcclxuICAgIHJldHVybiBub2RlLmNsaXBzQ29udGVudFxyXG4gICAgICAgIHx8IFNDUk9MTF9ESVJFQ1RJT05TLmhhcyhvdmVyZmxvdylcclxuICAgICAgICB8fCBCb29sZWFuKG5vZGUubGF5b3V0TW9kZSAmJiBub2RlLmxheW91dE1vZGUgIT09ICdOT05FJyk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGlzU2FmZVZpc3VhbEhvc3Qobm9kZTogRmlnbWFOb2RlKTogYm9vbGVhbiB7XHJcbiAgICByZXR1cm4gQ09OVEFJTkVSX1RZUEVTLmhhcyhub2RlLnR5cGUpXHJcbiAgICAgICAgJiYgIXZpc2libGVQYWludHMobm9kZSlcclxuICAgICAgICAmJiAhaGFzUnVudGltZUNvbnRhaW5lckJlaGF2aW9yKG5vZGUpXHJcbiAgICAgICAgJiYgKCFub2RlLmJsZW5kTW9kZSB8fCBub2RlLmJsZW5kTW9kZSA9PT0gJ05PUk1BTCcgfHwgbm9kZS5ibGVuZE1vZGUgPT09ICdQQVNTX1RIUk9VR0gnKTtcclxufVxyXG5cclxuY29uc3QgR0VPTUVUUllfRVBTSUxPTiA9IDAuMDAwMTtcclxuXHJcbmZ1bmN0aW9uIGZyYW1lc0VxdWl2YWxlbnQocGFyZW50OiBSZWN0IHwgdW5kZWZpbmVkLCBjaGlsZDogUmVjdCB8IHVuZGVmaW5lZCk6IGJvb2xlYW4ge1xyXG4gICAgaWYgKCFwYXJlbnQgfHwgIWNoaWxkKSByZXR1cm4gZmFsc2U7XHJcbiAgICByZXR1cm4gTWF0aC5hYnMocGFyZW50LnggLSBjaGlsZC54KSA8PSBHRU9NRVRSWV9FUFNJTE9OXHJcbiAgICAgICAgJiYgTWF0aC5hYnMocGFyZW50LnkgLSBjaGlsZC55KSA8PSBHRU9NRVRSWV9FUFNJTE9OXHJcbiAgICAgICAgJiYgTWF0aC5hYnMocGFyZW50LndpZHRoIC0gY2hpbGQud2lkdGgpIDw9IEdFT01FVFJZX0VQU0lMT05cclxuICAgICAgICAmJiBNYXRoLmFicyhwYXJlbnQuaGVpZ2h0IC0gY2hpbGQuaGVpZ2h0KSA8PSBHRU9NRVRSWV9FUFNJTE9OO1xyXG59XHJcblxyXG5mdW5jdGlvbiBoYXNUcmFuc2xhdGlvbk9ubHlUcmFuc2Zvcm0obm9kZTogRmlnbWFOb2RlKTogYm9vbGVhbiB7XHJcbiAgICBjb25zdCB0cmFuc2Zvcm0gPSBub2RlLnJlbGF0aXZlVHJhbnNmb3JtO1xyXG4gICAgaWYgKCF0cmFuc2Zvcm0pIHJldHVybiB0cnVlO1xyXG4gICAgaWYgKHRyYW5zZm9ybS5sZW5ndGggPCAyIHx8IHRyYW5zZm9ybVswXT8ubGVuZ3RoIDwgMiB8fCB0cmFuc2Zvcm1bMV0/Lmxlbmd0aCA8IDIpIHtcclxuICAgICAgICByZXR1cm4gZmFsc2U7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gTWF0aC5hYnModHJhbnNmb3JtWzBdWzBdIC0gMSkgPD0gR0VPTUVUUllfRVBTSUxPTlxyXG4gICAgICAgICYmIE1hdGguYWJzKHRyYW5zZm9ybVswXVsxXSkgPD0gR0VPTUVUUllfRVBTSUxPTlxyXG4gICAgICAgICYmIE1hdGguYWJzKHRyYW5zZm9ybVsxXVswXSkgPD0gR0VPTUVUUllfRVBTSUxPTlxyXG4gICAgICAgICYmIE1hdGguYWJzKHRyYW5zZm9ybVsxXVsxXSAtIDEpIDw9IEdFT01FVFJZX0VQU0lMT047XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHRyYW5zZm9ybXNGb2xkYWJsZShwYXJlbnQ6IEZpZ21hTm9kZSwgY2hpbGQ6IEZpZ21hTm9kZSk6IGJvb2xlYW4ge1xyXG4gICAgcmV0dXJuIE1hdGguYWJzKHBhcmVudC5yb3RhdGlvbiA/PyAwKSA8PSBHRU9NRVRSWV9FUFNJTE9OXHJcbiAgICAgICAgJiYgTWF0aC5hYnMoY2hpbGQucm90YXRpb24gPz8gMCkgPD0gR0VPTUVUUllfRVBTSUxPTlxyXG4gICAgICAgICYmIGhhc1RyYW5zbGF0aW9uT25seVRyYW5zZm9ybShwYXJlbnQpXHJcbiAgICAgICAgJiYgaGFzVHJhbnNsYXRpb25Pbmx5VHJhbnNmb3JtKGNoaWxkKTtcclxufVxyXG5cclxuZnVuY3Rpb24gb3BhY2l0eUlzTmV1dHJhbChub2RlOiBGaWdtYU5vZGUpOiBib29sZWFuIHtcclxuICAgIHJldHVybiBNYXRoLmFicyhub2RlLm9wYWNpdHkgLSAxKSA8PSBHRU9NRVRSWV9FUFNJTE9OO1xyXG59XHJcblxyXG5mdW5jdGlvbiBlZmZlY3RpdmVDaGlsZHJlbihcclxuICAgIG5vZGU6IEZpZ21hTm9kZSxcclxuICAgIGRlY2lzaW9uczogUmVhZG9ubHlNYXA8c3RyaW5nLCBJbXBvcnREZWNpc2lvbj4sXHJcbik6IEZpZ21hTm9kZVtdIHtcclxuICAgIHJldHVybiBub2RlLmNoaWxkcmVuLmZpbHRlcigoY2hpbGQpID0+IHJlc29sdmVkRGVjaXNpb24oY2hpbGQsIGRlY2lzaW9ucykuYWN0aW9uICE9PSAnaWdub3JlJyk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGNhbkZvbGRTb3VyY2VWaXNpYmlsaXR5KGhvc3Q6IEZpZ21hTm9kZSwgc291cmNlOiBGaWdtYU5vZGUpOiBib29sZWFuIHtcclxuICAgIC8vIEEgaGlkZGVuIHNvdXJjZSB1bmRlciBhIHZpc2libGUgaG9zdCBuZWVkcyBpdHMgb3duIEluYWN0aXZlIG5vZGUuIEZvbGRpbmdcclxuICAgIC8vIGl0IG9udG8gdGhlIGhvc3Qgd291bGQgbWFrZSB0aGUgdmlzdWFsIGFwcGVhciBpbW1lZGlhdGVseSBpbiBDb2Nvcy5cclxuICAgIHJldHVybiAoaG9zdC52aXNpYmxlID09PSBmYWxzZSB8fCBzb3VyY2UudmlzaWJsZSAhPT0gZmFsc2UpXHJcbiAgICAgICAgJiYgIWhhc0hpZGRlbkRlc2NlbmRhbnQoc291cmNlKTtcclxufVxyXG5cclxuZnVuY3Rpb24gY29sbGVjdFN1YnRyZWVJZHMobm9kZTogRmlnbWFOb2RlKTogc3RyaW5nW10ge1xyXG4gICAgcmV0dXJuIFtub2RlLmlkLCAuLi5ub2RlLmNoaWxkcmVuLmZsYXRNYXAoY29sbGVjdFN1YnRyZWVJZHMpXTtcclxufVxyXG5cclxuZnVuY3Rpb24gZm9sZFBsYW4oa2luZDogVmlzdWFsRm9sZFBsYW5bJ2tpbmQnXSwgc291cmNlOiBGaWdtYU5vZGUpOiBWaXN1YWxGb2xkUGxhbiB7XHJcbiAgICByZXR1cm4ge1xyXG4gICAgICAgIGtpbmQsXHJcbiAgICAgICAgc291cmNlTm9kZUlkOiBzb3VyY2UuaWQsXHJcbiAgICAgICAgYWJzb3JiZWROb2RlSWRzOiBjb2xsZWN0U3VidHJlZUlkcyhzb3VyY2UpLFxyXG4gICAgfTtcclxufVxyXG5cclxuZnVuY3Rpb24gY2FuVXNlQ2hpbGRBc1Nwcml0ZShcclxuICAgIGNoaWxkOiBGaWdtYU5vZGUsXHJcbiAgICBkZWNpc2lvbnM6IFJlYWRvbmx5TWFwPHN0cmluZywgSW1wb3J0RGVjaXNpb24+LFxyXG4pOiBib29sZWFuIHtcclxuICAgIGNvbnN0IGRlY2lzaW9uID0gcmVzb2x2ZWREZWNpc2lvbihjaGlsZCwgZGVjaXNpb25zKTtcclxuICAgIHJldHVybiBkZWNpc2lvbi5hY3Rpb24gPT09ICdyZW5kZXInIHx8IGRlY2lzaW9uLm5pbmVTbGljZTtcclxufVxyXG5cclxuZnVuY3Rpb24gc3VidHJlZUhhc0V4cGxpY2l0Q29uZmxpY3QoXHJcbiAgICBub2RlOiBGaWdtYU5vZGUsXHJcbiAgICBkZWNpc2lvbnM6IFJlYWRvbmx5TWFwPHN0cmluZywgSW1wb3J0RGVjaXNpb24+LFxyXG4pOiBib29sZWFuIHtcclxuICAgIGNvbnN0IGRlY2lzaW9uID0gcmVzb2x2ZWREZWNpc2lvbihub2RlLCBkZWNpc2lvbnMpO1xyXG4gICAgcmV0dXJuIGRlY2lzaW9uLmV4cGxpY2l0ID09PSB0cnVlXHJcbiAgICAgICAgfHwgQm9vbGVhbihkZWNpc2lvbi5uYW1lKVxyXG4gICAgICAgIHx8IG5vZGUuY2hpbGRyZW4uc29tZSgoY2hpbGQpID0+IHN1YnRyZWVIYXNFeHBsaWNpdENvbmZsaWN0KGNoaWxkLCBkZWNpc2lvbnMpKTtcclxufVxyXG5cclxuZnVuY3Rpb24gc3VidHJlZUhhc1NsaWNlQm91bmRhcnkoXHJcbiAgICBub2RlOiBGaWdtYU5vZGUsXHJcbiAgICBkZWNpc2lvbnM6IFJlYWRvbmx5TWFwPHN0cmluZywgSW1wb3J0RGVjaXNpb24+LFxyXG4pOiBib29sZWFuIHtcclxuICAgIHJldHVybiBCb29sZWFuKHJlc29sdmVkRGVjaXNpb24obm9kZSwgZGVjaXNpb25zKS5uaW5lU2xpY2UpXHJcbiAgICAgICAgfHwgaXNOYW1lZFNsaWNlR3JvdXAobm9kZSlcclxuICAgICAgICB8fCBpc1BhdGNoQ2FuZGlkYXRlKG5vZGUpXHJcbiAgICAgICAgfHwgbm9kZS5jaGlsZHJlbi5zb21lKChjaGlsZCkgPT4gc3VidHJlZUhhc1NsaWNlQm91bmRhcnkoY2hpbGQsIGRlY2lzaW9ucykpO1xyXG59XHJcblxyXG5mdW5jdGlvbiBwcmVmaXhNZXJnZUNvbmZsaWN0KFxyXG4gICAgbm9kZTogRmlnbWFOb2RlLFxyXG4gICAgZGVjaXNpb25zOiBSZWFkb25seU1hcDxzdHJpbmcsIEltcG9ydERlY2lzaW9uPixcclxuKTogJ3ByZWZpeC1tZXJnZS1zbGljZS1jb25mbGljdCcgfCAncHJlZml4LW1lcmdlLW92ZXJyaWRlLWNvbmZsaWN0JyB8IHVuZGVmaW5lZCB7XHJcbiAgICBpZiAobm9kZS5jaGlsZHJlbi5zb21lKChjaGlsZCkgPT4gc3VidHJlZUhhc0V4cGxpY2l0Q29uZmxpY3QoY2hpbGQsIGRlY2lzaW9ucykpKSB7XHJcbiAgICAgICAgcmV0dXJuICdwcmVmaXgtbWVyZ2Utb3ZlcnJpZGUtY29uZmxpY3QnO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIG5vZGUuY2hpbGRyZW4uc29tZSgoY2hpbGQpID0+IHN1YnRyZWVIYXNTbGljZUJvdW5kYXJ5KGNoaWxkLCBkZWNpc2lvbnMpKVxyXG4gICAgICAgID8gJ3ByZWZpeC1tZXJnZS1zbGljZS1jb25mbGljdCdcclxuICAgICAgICA6IHVuZGVmaW5lZDtcclxufVxyXG5cclxuLyoqXHJcbiAqIFJlc29sdmUgYXV0b21hdGljIHJlc291cmNlIGJvdW5kYXJpZXMgYmVmb3JlIGNvbGxlY3RpbmcgYXNzZXRzIGFuZCBidWlsZGluZ1xyXG4gKiBzY2VuZSBzcGVjcy4gRGVzY2VuZGFudCBvdmVycmlkZXMgYW5kIGluZGVwZW5kZW50IHNsaWNlcyBtdXN0IG5ldmVyIGJlIGxvc3RcclxuICogdG8gdGhlIG5hbWluZyBkZWZhdWx0LiBUaGUgaW5wdXQgbWFwIGFuZCBGaWdtYSBub2RlcyByZW1haW4gdW50b3VjaGVkLlxyXG4gKi9cclxuZXhwb3J0IGZ1bmN0aW9uIHJlc29sdmVBdXRvbWF0aWNNZXJnZURlY2lzaW9ucyhcclxuICAgIHJvb3RzOiBGaWdtYU5vZGVbXSxcclxuICAgIGRlY2lzaW9uczogUmVhZG9ubHlNYXA8c3RyaW5nLCBJbXBvcnREZWNpc2lvbj4sXHJcbik6IE1hcDxzdHJpbmcsIEltcG9ydERlY2lzaW9uPiB7XHJcbiAgICBjb25zdCByZXN1bHQgPSBuZXcgTWFwKGRlY2lzaW9ucyk7XHJcbiAgICBjb25zdCBlbXB0eUFuY2VzdG9ycyA9IGFuY2VzdG9yc09mRW1wdHlOb2Rlcyhyb290cyxcclxuICAgICAgICAobm9kZSkgPT4gZGVjaXNpb25zLmdldChub2RlLmlkKSA/PyB7IGFjdGlvbjogJ2dlbmVyYXRlJyB9LFxyXG4gICAgICAgIChub2RlKSA9PiBCb29sZWFuKG5vZGUucHJlZmFiTmFtZT8udHJpbSgpIHx8IG5vZGUucHJlZmFiUGF0aCkpO1xyXG4gICAgY29uc3QgdmlzaXQgPSAobm9kZTogRmlnbWFOb2RlLCBpc1Jvb3Q6IGJvb2xlYW4pOiB2b2lkID0+IHtcclxuICAgICAgICBjb25zdCBkZWNpc2lvbiA9IHJlc29sdmVkRGVjaXNpb24obm9kZSwgcmVzdWx0KTtcclxuICAgICAgICBpZiAoZGVjaXNpb24uYWN0aW9uID09PSAnZW1wdHknKSB7XHJcbiAgICAgICAgICAgIHJlc3VsdC5zZXQobm9kZS5pZCwgZGVjaXNpb24pO1xyXG4gICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGlmIChlbXB0eUFuY2VzdG9ycy5oYXMobm9kZS5pZCkpIHtcclxuICAgICAgICAgICAgLy8gQW4gYXV0b21hdGljIHNsaWNlIG1heSBhbHJlYWR5IGhhdmUgZm9yY2VkIFNwcml0ZSBpbiB0aGUgaW5jb21pbmcgbWFwLlxyXG4gICAgICAgICAgICBjb25zdCBraW5kID0gZGVjaXNpb24uZXhwbGljaXQgPyBkZWNpc2lvbi5raW5kIDogaW5mZXJLaW5kKG5vZGUpO1xyXG4gICAgICAgICAgICByZXN1bHQuc2V0KG5vZGUuaWQsIHsgLi4uZGVjaXNpb24sIGFjdGlvbjogJ2dlbmVyYXRlJywga2luZCwgbmluZVNsaWNlOiBmYWxzZSwgcHJlc2VydmVGb3JFbXB0eTogdHJ1ZSB9KTtcclxuICAgICAgICB9IGVsc2UgaWYgKG5vZGUucHJlZmFiTmFtZT8udHJpbSgpKSB7XHJcbiAgICAgICAgICAgIHJlc3VsdC5zZXQobm9kZS5pZCwgbm9ybWFsaXplUHJlZmFiRGVjaXNpb24oZGVjaXNpb24sIG5vZGUucHJlZmFiTmFtZSkpO1xyXG4gICAgICAgIH0gZWxzZSBpZiAoIWRlY2lzaW9uLmV4cGxpY2l0ICYmIGRlY2lzaW9uLmFjdGlvbiAhPT0gJ2lnbm9yZScgJiYgZGVjaXNpb24uYWN0aW9uICE9PSAndHJhbnNmb3JtJ1xyXG4gICAgICAgICAgICAmJiBub2RlLmNoaWxkcmVuLnNvbWUoKGNoaWxkKSA9PiBzdWJ0cmVlSGFzUHJlZmFiQm91bmRhcnkoY2hpbGQsIHJlc3VsdCkpKSB7XHJcbiAgICAgICAgICAgIHJlc3VsdC5zZXQobm9kZS5pZCwgeyAuLi5kZWNpc2lvbiwgYWN0aW9uOiAnZ2VuZXJhdGUnLCBuaW5lU2xpY2U6IGZhbHNlIH0pO1xyXG4gICAgICAgIH0gZWxzZSBpZiAobm9kZS50eXBlICE9PSAnVEVYVCdcclxuICAgICAgICAgICAgJiYgaXNNZXJnZWRSZXNvdXJjZU5hbWUobm9kZS5uYW1lKVxyXG4gICAgICAgICAgICAmJiAhZGVjaXNpb24uZXhwbGljaXRcclxuICAgICAgICAgICAgJiYgZGVjaXNpb24uYWN0aW9uICE9PSAnaWdub3JlJ1xyXG4gICAgICAgICAgICAmJiBkZWNpc2lvbi5hY3Rpb24gIT09ICd0cmFuc2Zvcm0nXHJcbiAgICAgICAgICAgIC8vIFJlYWwgbWFzayBncm91cHMgaGF2ZSBhbHJlYWR5IGJlZW4gcmVzb2x2ZWQgYnkgdGhlIG1hc2sgcGxhbm5lclxyXG4gICAgICAgICAgICAvLyB0byBlaXRoZXIgYSBzYWZlIGJhc2UrdGludCBvciBhIHdob2xlIGNvbXBvc2l0ZSBmYWxsYmFjay5cclxuICAgICAgICAgICAgJiYgIW5vZGUuY2hpbGRyZW4uc29tZSgoY2hpbGQpID0+IGNoaWxkLmlzTWFzaylcclxuICAgICAgICAgICAgJiYgIWRlY2lzaW9uLm5pbmVTbGljZVxyXG4gICAgICAgICAgICAmJiAhaGFzTWFudWFsRXhwb3J0KG5vZGUpXHJcbiAgICAgICAgICAgICYmICFpc05hbWVkU2xpY2VHcm91cChub2RlKVxyXG4gICAgICAgICAgICAmJiAhaXNQYXRjaENhbmRpZGF0ZShub2RlKSkge1xyXG4gICAgICAgICAgICByZXN1bHQuc2V0KG5vZGUuaWQsIHtcclxuICAgICAgICAgICAgICAgIC4uLmRlY2lzaW9uLFxyXG4gICAgICAgICAgICAgICAgYWN0aW9uOiBpc1Jvb3QgfHwgcHJlZml4TWVyZ2VDb25mbGljdChub2RlLCByZXN1bHQpID8gJ2dlbmVyYXRlJyA6ICdyZW5kZXInLFxyXG4gICAgICAgICAgICB9KTtcclxuICAgICAgICB9IGVsc2Uge1xyXG4gICAgICAgICAgICByZXN1bHQuc2V0KG5vZGUuaWQsIGRlY2lzaW9uKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgbm9kZS5jaGlsZHJlbi5mb3JFYWNoKChjaGlsZCkgPT4gdmlzaXQoY2hpbGQsIGZhbHNlKSk7XHJcbiAgICB9O1xyXG4gICAgcm9vdHMuZm9yRWFjaCgocm9vdCkgPT4gdmlzaXQocm9vdCwgdHJ1ZSkpO1xyXG4gICAgcmV0dXJuIHJlc3VsdDtcclxufVxyXG5cclxuZnVuY3Rpb24gYmFzZVJlYXNvbihcclxuICAgIG5vZGU6IEZpZ21hTm9kZSxcclxuICAgIHJvbGU6IE5vZGVTZW1hbnRpY1JvbGUsXHJcbiAgICBkZWNpc2lvbjogSW1wb3J0RGVjaXNpb24sXHJcbiAgICBpc1Jvb3Q6IGJvb2xlYW4sXHJcbik6IEltcG9ydFBsYW5SZWFzb24ge1xyXG4gICAgaWYgKGRlY2lzaW9uLnByZXNlcnZlRm9yRW1wdHkgJiYgKGlzUGF0Y2hDYW5kaWRhdGUobm9kZSkgfHwgaGFzTWFudWFsRXhwb3J0KG5vZGUpIHx8IGlzTmFtZWRTbGljZUdyb3VwKG5vZGUpKSkge1xyXG4gICAgICAgIHJldHVybiAnZGVmYXVsdC1nZW5lcmF0ZSc7XHJcbiAgICB9XHJcbiAgICBpZiAoZGVjaXNpb24uYWN0aW9uICE9PSAnaWdub3JlJyAmJiBub2RlLnByZWZhYk5hbWU/LnRyaW0oKSkgcmV0dXJuICdwcmVmYWItcmVmZXJlbmNlJztcclxuICAgIGlmIChkZWNpc2lvbi5hY3Rpb24gIT09ICdpZ25vcmUnICYmIGlzUGF0Y2hDYW5kaWRhdGUobm9kZSkpIHJldHVybiAnc2xpY2UtcmVzb3VyY2UnO1xyXG4gICAgaWYgKGRlY2lzaW9uLmV4cGxpY2l0KSByZXR1cm4gJ3VzZXItb3ZlcnJpZGUnO1xyXG4gICAgaWYgKGRlY2lzaW9uLmFjdGlvbiA9PT0gJ2lnbm9yZScpIHJldHVybiAnaWdub3JlZCc7XHJcbiAgICBpZiAoaXNSb290KSByZXR1cm4gJ3Jvb3Qtc3RydWN0dXJlJztcclxuICAgIGlmIChub2RlLnR5cGUgPT09ICdURVhUJykgcmV0dXJuICdlZGl0YWJsZS10ZXh0JztcclxuICAgIGlmIChkZWNpc2lvbi5uaW5lU2xpY2UgfHwgaXNOYW1lZFNsaWNlR3JvdXAobm9kZSkgfHwgaXNQYXRjaENhbmRpZGF0ZShub2RlKSkgcmV0dXJuICdzbGljZS1yZXNvdXJjZSc7XHJcbiAgICBpZiAoaGFzTWFudWFsRXhwb3J0KG5vZGUpKSByZXR1cm4gJ21hbnVhbC1leHBvcnQnO1xyXG4gICAgaWYgKGlzTWVyZ2VkUmVzb3VyY2VOYW1lKG5vZGUubmFtZSkpIHtcclxuICAgICAgICByZXR1cm4gZGVjaXNpb24uYWN0aW9uID09PSAncmVuZGVyJyA/ICdwcmVmaXgtbWVyZ2UnIDogJ2RlZmF1bHQtZ2VuZXJhdGUnO1xyXG4gICAgfVxyXG4gICAgaWYgKFsncGFuZWwnLCAnbGlzdCcsICdsYXlvdXQnLCAnYnV0dG9uJywgJ3ZpZXcnLCAnY29udGVudCddLmluY2x1ZGVzKHJvbGUpKSB7XHJcbiAgICAgICAgcmV0dXJuICdzZW1hbnRpYy1jb250YWluZXInO1xyXG4gICAgfVxyXG4gICAgaWYgKGRlY2lzaW9uLmFjdGlvbiA9PT0gJ3JlbmRlcicpIHJldHVybiAndmlzdWFsLWZhbGxiYWNrJztcclxuICAgIHJldHVybiAnZGVmYXVsdC1nZW5lcmF0ZSc7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHBsYW5uZWRLaW5kRm9yRW1wdHlUZXh0SG9zdChcclxuICAgIG5vZGU6IEZpZ21hTm9kZSxcclxuICAgIHJvbGU6IE5vZGVTZW1hbnRpY1JvbGUsXHJcbiAgICBkZWNpc2lvbjogSW1wb3J0RGVjaXNpb24sXHJcbiAgICBjaGlsZHJlbjogRmlnbWFOb2RlW10sXHJcbik6IE5vZGVLaW5kIHwgdW5kZWZpbmVkIHtcclxuICAgIGlmIChyb2xlICE9PSAndGV4dCdcclxuICAgICAgICB8fCBjaGlsZHJlbi5sZW5ndGhcclxuICAgICAgICB8fCBkZWNpc2lvbi5hY3Rpb24gIT09ICdnZW5lcmF0ZSdcclxuICAgICAgICB8fCBkZWNpc2lvbi5leHBsaWNpdFxyXG4gICAgICAgIHx8ICFpc1NhZmVWaXN1YWxIb3N0KG5vZGUpKSB7XHJcbiAgICAgICAgcmV0dXJuIHVuZGVmaW5lZDtcclxuICAgIH1cclxuICAgIHJldHVybiAnbGFiZWwnO1xyXG59XHJcblxyXG5mdW5jdGlvbiB2aXN1YWxGb2xkRm9yTm9kZShcclxuICAgIG5vZGU6IEZpZ21hTm9kZSxcclxuICAgIHJvbGU6IE5vZGVTZW1hbnRpY1JvbGUsXHJcbiAgICBkZWNpc2lvbjogSW1wb3J0RGVjaXNpb24sXHJcbiAgICBkZWNpc2lvbnM6IFJlYWRvbmx5TWFwPHN0cmluZywgSW1wb3J0RGVjaXNpb24+LFxyXG4pOiB7IGZvbGQ6IFZpc3VhbEZvbGRQbGFuOyBraW5kOiBOb2RlS2luZDsgcmVhc29uOiBJbXBvcnRQbGFuUmVhc29uIH0gfCB1bmRlZmluZWQge1xyXG4gICAgaWYgKG5vZGUucHJlZmFiTmFtZT8udHJpbSgpXHJcbiAgICAgICAgfHwgbm9kZS5jaGlsZHJlbi5zb21lKChjaGlsZCkgPT4gc3VidHJlZUhhc1ByZWZhYkJvdW5kYXJ5KGNoaWxkLCBkZWNpc2lvbnMpKSkgcmV0dXJuIHVuZGVmaW5lZDtcclxuICAgIGNvbnN0IGV4cGxpY2l0S2luZFJlcXVlc3RzRm9sZCA9IGRlY2lzaW9uLmV4cGxpY2l0ID09PSB0cnVlICYmIChcclxuICAgICAgICAocm9sZSA9PT0gJ3RleHQnICYmIChkZWNpc2lvbi5raW5kID09PSAnbGFiZWwnIHx8IGRlY2lzaW9uLmtpbmQgPT09ICdyaWNoVGV4dCcpKVxyXG4gICAgICAgIHx8IChyb2xlID09PSAnaW1hZ2UnICYmIChkZWNpc2lvbi5raW5kID09PSAnc3ByaXRlJyB8fCBkZWNpc2lvbi5raW5kID09PSAnYnV0dG9uJykpXHJcbiAgICAgICAgfHwgKHJvbGUgPT09ICdidXR0b24nICYmIGRlY2lzaW9uLmtpbmQgPT09ICdidXR0b24nKVxyXG4gICAgKTtcclxuICAgIGlmIChkZWNpc2lvbi5hY3Rpb24gIT09ICdnZW5lcmF0ZSdcclxuICAgICAgICB8fCBkZWNpc2lvbi5uaW5lU2xpY2VcclxuICAgICAgICB8fCBpc05hbWVkU2xpY2VHcm91cChub2RlKVxyXG4gICAgICAgIHx8IGlzUGF0Y2hDYW5kaWRhdGUobm9kZSlcclxuICAgICAgICB8fCAoZGVjaXNpb24uZXhwbGljaXQgJiYgIWV4cGxpY2l0S2luZFJlcXVlc3RzRm9sZClcclxuICAgICAgICB8fCAhaXNTYWZlVmlzdWFsSG9zdChub2RlKSkge1xyXG4gICAgICAgIHJldHVybiB1bmRlZmluZWQ7XHJcbiAgICB9XHJcbiAgICBjb25zdCBjaGlsZHJlbiA9IGVmZmVjdGl2ZUNoaWxkcmVuKG5vZGUsIGRlY2lzaW9ucyk7XHJcbiAgICBpZiAocm9sZSA9PT0gJ3RleHQnICYmIGNoaWxkcmVuLmxlbmd0aCA9PT0gMSkge1xyXG4gICAgICAgIGNvbnN0IGNoaWxkID0gY2hpbGRyZW5bMF07XHJcbiAgICAgICAgaWYgKGNoaWxkLnR5cGUgPT09ICdURVhUJ1xyXG4gICAgICAgICAgICAmJiBjYW5Gb2xkU291cmNlVmlzaWJpbGl0eShub2RlLCBjaGlsZClcclxuICAgICAgICAgICAgJiYgIXN1YnRyZWVIYXNFeHBsaWNpdENvbmZsaWN0KGNoaWxkLCBkZWNpc2lvbnMpXHJcbiAgICAgICAgICAgICYmIGZyYW1lc0VxdWl2YWxlbnQobm9kZS5hYnNvbHV0ZUJvdW5kaW5nQm94LCBjaGlsZC5hYnNvbHV0ZUJvdW5kaW5nQm94KVxyXG4gICAgICAgICAgICAmJiB0cmFuc2Zvcm1zRm9sZGFibGUobm9kZSwgY2hpbGQpKSB7XHJcbiAgICAgICAgICAgIHJldHVybiB7XHJcbiAgICAgICAgICAgICAgICBmb2xkOiBmb2xkUGxhbignc2luZ2xlLXRleHQnLCBjaGlsZCksXHJcbiAgICAgICAgICAgICAgICBraW5kOiBkZWNpc2lvbi5raW5kID09PSAncmljaFRleHQnID8gJ3JpY2hUZXh0JyA6ICdsYWJlbCcsXHJcbiAgICAgICAgICAgICAgICByZWFzb246ICdzaW5nbGUtdGV4dC1mb2xkJyxcclxuICAgICAgICAgICAgfTtcclxuICAgICAgICB9XHJcbiAgICB9XHJcbiAgICBpZiAocm9sZSA9PT0gJ2ltYWdlJyAmJiBjaGlsZHJlbi5sZW5ndGggPT09IDEpIHtcclxuICAgICAgICBjb25zdCBjaGlsZCA9IGNoaWxkcmVuWzBdO1xyXG4gICAgICAgIGlmIChjYW5Vc2VDaGlsZEFzU3ByaXRlKGNoaWxkLCBkZWNpc2lvbnMpXHJcbiAgICAgICAgICAgICYmIGNhbkZvbGRTb3VyY2VWaXNpYmlsaXR5KG5vZGUsIGNoaWxkKVxyXG4gICAgICAgICAgICAmJiAhc3VidHJlZUhhc0V4cGxpY2l0Q29uZmxpY3QoY2hpbGQsIGRlY2lzaW9ucylcclxuICAgICAgICAgICAgJiYgZnJhbWVzRXF1aXZhbGVudChub2RlLmFic29sdXRlQm91bmRpbmdCb3gsIGNoaWxkLmFic29sdXRlQm91bmRpbmdCb3gpXHJcbiAgICAgICAgICAgICYmIHRyYW5zZm9ybXNGb2xkYWJsZShub2RlLCBjaGlsZCkpIHtcclxuICAgICAgICAgICAgcmV0dXJuIHtcclxuICAgICAgICAgICAgICAgIGZvbGQ6IGZvbGRQbGFuKCdzaW5nbGUtaW1hZ2UnLCBjaGlsZCksXHJcbiAgICAgICAgICAgICAgICBraW5kOiBkZWNpc2lvbi5raW5kID09PSAnYnV0dG9uJyA/ICdidXR0b24nIDogJ3Nwcml0ZScsXHJcbiAgICAgICAgICAgICAgICByZWFzb246ICdzaW5nbGUtaW1hZ2UtZm9sZCcsXHJcbiAgICAgICAgICAgIH07XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG4gICAgaWYgKHJvbGUgPT09ICdidXR0b24nICYmIChkZWNpc2lvbi5raW5kID09PSAnYnV0dG9uJyB8fCBkZWNpc2lvbi5raW5kID09PSAnYXV0bycpKSB7XHJcbiAgICAgICAgY29uc3QgY2FuZGlkYXRlcyA9IGNoaWxkcmVuLmZpbHRlcigoY2hpbGQpID0+IGNhblVzZUNoaWxkQXNTcHJpdGUoY2hpbGQsIGRlY2lzaW9ucylcclxuICAgICAgICAgICAgJiYgY2FuRm9sZFNvdXJjZVZpc2liaWxpdHkobm9kZSwgY2hpbGQpXHJcbiAgICAgICAgICAgICYmIGZyYW1lc0VxdWl2YWxlbnQobm9kZS5hYnNvbHV0ZUJvdW5kaW5nQm94LCBjaGlsZC5hYnNvbHV0ZUJvdW5kaW5nQm94KVxyXG4gICAgICAgICAgICAmJiB0cmFuc2Zvcm1zRm9sZGFibGUobm9kZSwgY2hpbGQpXHJcbiAgICAgICAgICAgICYmIG9wYWNpdHlJc05ldXRyYWwoY2hpbGQpKTtcclxuICAgICAgICBpZiAoY2FuZGlkYXRlcy5sZW5ndGggPT09IDFcclxuICAgICAgICAgICAgJiYgY2hpbGRyZW5bMF0gPT09IGNhbmRpZGF0ZXNbMF1cclxuICAgICAgICAgICAgJiYgIXN1YnRyZWVIYXNFeHBsaWNpdENvbmZsaWN0KGNhbmRpZGF0ZXNbMF0sIGRlY2lzaW9ucykpIHtcclxuICAgICAgICAgICAgcmV0dXJuIHtcclxuICAgICAgICAgICAgICAgIGZvbGQ6IGZvbGRQbGFuKCdiYWNrZ3JvdW5kJywgY2FuZGlkYXRlc1swXSksXHJcbiAgICAgICAgICAgICAgICBraW5kOiAnYnV0dG9uJyxcclxuICAgICAgICAgICAgICAgIHJlYXNvbjogJ2JhY2tncm91bmQtcHJvbW90aW9uJyxcclxuICAgICAgICAgICAgfTtcclxuICAgICAgICB9XHJcbiAgICB9XHJcbiAgICByZXR1cm4gdW5kZWZpbmVkO1xyXG59XHJcblxyXG4vKipcclxuICog57yW6K+R5LiA5qyh5a+85YWl5L2/55So55qE5ZSv5LiA6KeE5YiS6KGo44CC6LWE5rqQ5pS26ZuG5a6M5oiQ5ZCO5Y+v5YaN5qyh57yW6K+R77yM5Lul5o6l5pS25pys5Zyw5ZCM5ZCNXHJcbiAqIOi1hOa6kOWvuSBkZWNpc2lvbiDnmoTmj5DljYfvvJtTY2VuZU5vZGVTcGVjIOS4jumdouadv+ivtOaYjumDvea2iOi0ueWQjOS4gOWll+e6r+inhOWImeOAglxyXG4gKi9cclxuZXhwb3J0IGZ1bmN0aW9uIGNvbXBpbGVJbXBvcnRQbGFuKFxyXG4gICAgcm9vdHM6IEZpZ21hTm9kZVtdLFxyXG4gICAgZGVjaXNpb25zOiBSZWFkb25seU1hcDxzdHJpbmcsIEltcG9ydERlY2lzaW9uPixcclxuKTogTWFwPHN0cmluZywgTm9kZUltcG9ydFBsYW4+IHtcclxuICAgIGRlY2lzaW9ucyA9IHJlc29sdmVBdXRvbWF0aWNNZXJnZURlY2lzaW9ucyhyb290cywgZGVjaXNpb25zKTtcclxuICAgIGNvbnN0IHBsYW5zID0gbmV3IE1hcDxzdHJpbmcsIE5vZGVJbXBvcnRQbGFuPigpO1xyXG4gICAgY29uc3QgdmlzaXQgPSAobm9kZTogRmlnbWFOb2RlLCBpc1Jvb3Q6IGJvb2xlYW4pID0+IHtcclxuICAgICAgICBjb25zdCBkZWNpc2lvbiA9IHJlc29sdmVkRGVjaXNpb24obm9kZSwgZGVjaXNpb25zKTtcclxuICAgICAgICBjb25zdCByb2xlID0gc2VtYW50aWNSb2xlRm9yTm9kZShub2RlLCBpc1Jvb3QpO1xyXG4gICAgICAgIGlmIChkZWNpc2lvbi5hY3Rpb24gPT09ICdlbXB0eScpIHtcclxuICAgICAgICAgICAgcGxhbnMuc2V0KG5vZGUuaWQsIHsgbm9kZUlkOiBub2RlLmlkLCByb2xlLCByZWFzb246ICdlbXB0eS1ub2RlJywga2luZDogJ25vZGUnIH0pO1xyXG4gICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IHByZWZhYlJlZmVyZW5jZSA9IGRlY2lzaW9uLmFjdGlvbiAhPT0gJ2lnbm9yZScgJiYgQm9vbGVhbihub2RlLnByZWZhYk5hbWU/LnRyaW0oKSk7XHJcbiAgICAgICAgY29uc3QgcHJlZmFiRGVzY2VuZGFudCA9IG5vZGUuY2hpbGRyZW4uc29tZSgoY2hpbGQpID0+IHN1YnRyZWVIYXNQcmVmYWJCb3VuZGFyeShjaGlsZCwgZGVjaXNpb25zKSk7XHJcbiAgICAgICAgY29uc3QgY2hpbGRyZW4gPSBlZmZlY3RpdmVDaGlsZHJlbihub2RlLCBkZWNpc2lvbnMpO1xyXG4gICAgICAgIGNvbnN0IGZvbGQgPSB2aXN1YWxGb2xkRm9yTm9kZShub2RlLCByb2xlLCBkZWNpc2lvbiwgZGVjaXNpb25zKTtcclxuICAgICAgICBjb25zdCBlbXB0eVRleHRLaW5kID0gcGxhbm5lZEtpbmRGb3JFbXB0eVRleHRIb3N0KG5vZGUsIHJvbGUsIGRlY2lzaW9uLCBjaGlsZHJlbik7XHJcbiAgICAgICAgY29uc3QgcHJlZml4Q29uZmxpY3QgPSAhaXNSb290XHJcbiAgICAgICAgICAgICYmICFwcmVmYWJSZWZlcmVuY2VcclxuICAgICAgICAgICAgJiYgIXByZWZhYkRlc2NlbmRhbnRcclxuICAgICAgICAgICAgJiYgbm9kZS50eXBlICE9PSAnVEVYVCdcclxuICAgICAgICAgICAgJiYgaXNNZXJnZWRSZXNvdXJjZU5hbWUobm9kZS5uYW1lKVxyXG4gICAgICAgICAgICAmJiAhZGVjaXNpb24uZXhwbGljaXRcclxuICAgICAgICAgICAgJiYgZGVjaXNpb24uYWN0aW9uID09PSAnZ2VuZXJhdGUnXHJcbiAgICAgICAgICAgICYmICFkZWNpc2lvbi5uaW5lU2xpY2VcclxuICAgICAgICAgICAgJiYgIWhhc01hbnVhbEV4cG9ydChub2RlKVxyXG4gICAgICAgICAgICAmJiAhaXNOYW1lZFNsaWNlR3JvdXAobm9kZSlcclxuICAgICAgICAgICAgJiYgIWlzUGF0Y2hDYW5kaWRhdGUobm9kZSlcclxuICAgICAgICAgICAgPyBwcmVmaXhNZXJnZUNvbmZsaWN0KG5vZGUsIGRlY2lzaW9ucylcclxuICAgICAgICAgICAgOiB1bmRlZmluZWQ7XHJcbiAgICAgICAgY29uc3QgcmVhc29uID0gcHJlZmFiRGVzY2VuZGFudCAmJiAhZGVjaXNpb24uZXhwbGljaXQgJiYgZGVjaXNpb24uYWN0aW9uID09PSAnZ2VuZXJhdGUnICYmICFwcmVmYWJSZWZlcmVuY2VcclxuICAgICAgICAgICAgPyAnZGVmYXVsdC1nZW5lcmF0ZSdcclxuICAgICAgICAgICAgOiBmb2xkPy5yZWFzb24gPz8gcHJlZml4Q29uZmxpY3RcclxuICAgICAgICAgICAgICAgID8/IChlbXB0eVRleHRLaW5kID8gJ2VkaXRhYmxlLXRleHQnIDogYmFzZVJlYXNvbihub2RlLCByb2xlLCBkZWNpc2lvbiwgaXNSb290KSk7XHJcbiAgICAgICAgcGxhbnMuc2V0KG5vZGUuaWQsIHtcclxuICAgICAgICAgICAgbm9kZUlkOiBub2RlLmlkLFxyXG4gICAgICAgICAgICByb2xlLFxyXG4gICAgICAgICAgICByZWFzb24sXHJcbiAgICAgICAgICAgIGtpbmQ6IHByZWZhYlJlZmVyZW5jZSA/ICdub2RlJyA6IGZvbGQ/LmtpbmQgPz8gZW1wdHlUZXh0S2luZCxcclxuICAgICAgICAgICAgZm9sZDogZm9sZD8uZm9sZCxcclxuICAgICAgICAgICAgd2FybmluZzogcHJlZmFiUmVmZXJlbmNlXHJcbiAgICAgICAgICAgICAgICA/IGDlvJXnlKjpobnnm64gUHJlZmFi4oCcJHtub2RlLnByZWZhYk5hbWV94oCd77yMJHtub2RlLnByZWZhYlBhdGggfHwgcHJlZmFiVXNlc0ZpZ21hU2l6ZShub2RlLnByZWZhYk5hbWUhKSA/ICfmjIkgRmlnbWEg6LCD5pW05a696auYJyA6ICfmjIkgRmlnbWEg5a6e5L6L55u45a+55q+N57uE5Lu255qE5YCN546H57yp5pS+J33vvJvkuI3lr7zlhaXmraToioLngrnnmoTljp/lp4vlhoXlrrnlj4rlrZDmoJFgXHJcbiAgICAgICAgICAgICAgICA6IHByZWZhYkRlc2NlbmRhbnQgJiYgIWRlY2lzaW9uLmV4cGxpY2l0ICYmIGRlY2lzaW9uLmFjdGlvbiA9PT0gJ2dlbmVyYXRlJ1xyXG4gICAgICAgICAgICAgICAgICAgID8gJ+WGhemDqOWtmOWcqCBQcmVmYWIg5byV55So77yM5pm66IO95qih5byP5L+d55WZ6IqC54K557uT5p6E77yM5LiN6Ieq5Yqo5ZCI5bm25Li65Zu+54mHJ1xyXG4gICAgICAgICAgICAgICAgOiAhZm9sZCAmJiBwcmVmaXhDb25mbGljdFxyXG4gICAgICAgICAgICAgICAgPyBpbXBvcnRQbGFuUmVhc29uVGV4dChwcmVmaXhDb25mbGljdClcclxuICAgICAgICAgICAgICAgIDogcmVhc29uID09PSAncHJlZml4LW1lcmdlJ1xyXG4gICAgICAgICAgICAgICAgICAgID8gJ2ljb25fL2ltZ18g5YmN57yA5oyJIFBORyDmlbTlsYLlkIjlubbvvIzph4fnlKjlvZPliY3mmL7pmpDlkIjmiJDvvJvpmpDol4/lrZDlsYLkuI3nlJ/miJDni6znq4voioLngrknXHJcbiAgICAgICAgICAgICAgICAgICAgOiB1bmRlZmluZWQsXHJcbiAgICAgICAgfSk7XHJcbiAgICAgICAgbm9kZS5jaGlsZHJlbi5mb3JFYWNoKChjaGlsZCkgPT4gdmlzaXQoY2hpbGQsIGZhbHNlKSk7XHJcbiAgICB9O1xyXG4gICAgcm9vdHMuZm9yRWFjaCgocm9vdCkgPT4gdmlzaXQocm9vdCwgdHJ1ZSkpO1xyXG4gICAgcmV0dXJuIHBsYW5zO1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gYW5ub3RhdGVUcmVlV2l0aEltcG9ydFBsYW4oXHJcbiAgICB0cmVlOiBUcmVlTm9kZUR0b1tdLFxyXG4gICAgcGxhbnM6IFJlYWRvbmx5TWFwPHN0cmluZywgTm9kZUltcG9ydFBsYW4+LFxyXG4pOiBUcmVlTm9kZUR0b1tdIHtcclxuICAgIHJldHVybiB0cmVlLm1hcCgobm9kZSkgPT4ge1xyXG4gICAgICAgIGNvbnN0IHBsYW4gPSBwbGFucy5nZXQobm9kZS5pZCk7XHJcbiAgICAgICAgcmV0dXJuIHtcclxuICAgICAgICAgICAgLi4ubm9kZSxcclxuICAgICAgICAgICAgcmVhc29uOiBwbGFuPy5yZWFzb24sXHJcbiAgICAgICAgICAgIHdhcm5pbmc6IG5vZGUud2FybmluZyAmJiBwbGFuPy53YXJuaW5nICYmIG5vZGUud2FybmluZy5pbmNsdWRlcyhwbGFuLndhcm5pbmcpXHJcbiAgICAgICAgICAgICAgICA/IG5vZGUud2FybmluZ1xyXG4gICAgICAgICAgICAgICAgOiBbLi4ubmV3IFNldChbbm9kZS53YXJuaW5nLCBwbGFuPy53YXJuaW5nXS5maWx0ZXIoQm9vbGVhbikpXS5qb2luKCfvvJsnKSB8fCB1bmRlZmluZWQsXHJcbiAgICAgICAgICAgIGZvbGQ6IHBsYW4/LmZvbGQ/LmtpbmQsXHJcbiAgICAgICAgICAgIGFic29yYmVkTm9kZUlkczogcGxhbj8uZm9sZD8uYWJzb3JiZWROb2RlSWRzLFxyXG4gICAgICAgICAgICBjaGlsZHJlbjogYW5ub3RhdGVUcmVlV2l0aEltcG9ydFBsYW4obm9kZS5jaGlsZHJlbiwgcGxhbnMpLFxyXG4gICAgICAgIH07XHJcbiAgICB9KTtcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIGltcG9ydFBsYW5SZWFzb25UZXh0KHJlYXNvbjogSW1wb3J0UGxhblJlYXNvbiB8IHVuZGVmaW5lZCk6IHN0cmluZyB7XHJcbiAgICBzd2l0Y2ggKHJlYXNvbikge1xyXG4gICAgICAgIGNhc2UgJ2VtcHR5LW5vZGUnOiByZXR1cm4gJ+WPquS/neeVmeiKgueCueWQjeWSjOeUu+ahhu+8jOS4jeWvvOWFpeiHqui6q+WGheWuueaIluWtkOiKgueCueOAgic7XHJcbiAgICAgICAgY2FzZSAnaWdub3JlZCc6IHJldHVybiAn6IqC54K5562W55Wl6K6+5Li65b+955Wl77yM5LiN5a+85YWlJztcclxuICAgICAgICBjYXNlICdwcmVmYWItcmVmZXJlbmNlJzogcmV0dXJuICflvJXnlKjpobnnm67lt7LmnIkgUHJlZmFiJztcclxuICAgICAgICBjYXNlICdyb290LXN0cnVjdHVyZSc6IHJldHVybiAn5L+d55WZ5Li6IFByZWZhYiDmoLnnu5PmnoQnO1xyXG4gICAgICAgIGNhc2UgJ21hbnVhbC1leHBvcnQnOiByZXR1cm4gJ+ajgOa1i+WIsCBGaWdtYSBFeHBvcnTvvIzmjInmlbTlsYLotYTmupDlr7zlhaUnO1xyXG4gICAgICAgIGNhc2UgJ3NsaWNlLXJlc291cmNlJzogcmV0dXJuICfor4bliKvkuLrkuIkv5Lmd5a6r6LWE5rqQJztcclxuICAgICAgICBjYXNlICdwcmVmaXgtbWVyZ2UnOiByZXR1cm4gJ2ljb25fL2ltZ18g5YmN57yA6buY6K6k5ZCI5bm25Li65Y2V5Liq6LWE5rqQJztcclxuICAgICAgICBjYXNlICdwcmVmaXgtbWVyZ2Utc2xpY2UtY29uZmxpY3QnOiByZXR1cm4gJ+WJjee8gOWQiOW5tuW3suWbnumAgO+8muWGhemDqOWtmOWcqOeLrOeri+S4iS/kuZ3lrqvotYTmupDvvIzkv53nlZnlhbbnu5PmnoTkuI7liIfniYfog73lipsnO1xyXG4gICAgICAgIGNhc2UgJ3ByZWZpeC1tZXJnZS1vdmVycmlkZS1jb25mbGljdCc6IHJldHVybiAn5YmN57yA5ZCI5bm25bey5Zue6YCA77ya5a2Q5bGC5a2Y5Zyo5omL5Yqo562W55Wl5oiW5ZG95ZCN77yM5L+d55WZ54us56uL5a2Q6IqC54K5JztcclxuICAgICAgICBjYXNlICdzZW1hbnRpYy1jb250YWluZXInOiByZXR1cm4gJ+S/neeVmSBDb2NvcyDov5DooYzml7bor63kuYnlrrnlmagnO1xyXG4gICAgICAgIGNhc2UgJ2VkaXRhYmxlLXRleHQnOiByZXR1cm4gJ+S/neeVmeS4uuWPr+e8lui+keaWh+Wtlyc7XHJcbiAgICAgICAgY2FzZSAnc2luZ2xlLWltYWdlLWZvbGQnOiByZXR1cm4gJ+WNleS4gOWbvueJh+WtkOWxguaPkOWNh+WIsOeItuiKgueCuSc7XHJcbiAgICAgICAgY2FzZSAnc2luZ2xlLXRleHQtZm9sZCc6IHJldHVybiAn5Y2V5LiA5paH5a2X5a2Q5bGC5o+Q5Y2H5Yiw54i26IqC54K5JztcclxuICAgICAgICBjYXNlICdiYWNrZ3JvdW5kLXByb21vdGlvbic6IHJldHVybiAn6IOM5pmv6LWE5rqQ5o+Q5Y2H5Yiw54i26IqC54K577yM5L+d55WZ5YaF5a655a2Q5bGCJztcclxuICAgICAgICBjYXNlICd2aXN1YWwtZmFsbGJhY2snOiByZXR1cm4gJ+e6r+inhuinieWGheWuueaMiSBQTkcg5a+85YWlJztcclxuICAgICAgICBjYXNlICd1c2VyLW92ZXJyaWRlJzogcmV0dXJuICfph4fnlKjmiYvliqjoioLngrnnrZbnlaUnO1xyXG4gICAgICAgIGNhc2UgJ2RlZmF1bHQtZ2VuZXJhdGUnOiByZXR1cm4gJ+aMieWPr+e8lui+keiKgueCuee7k+aehOeUn+aIkCc7XHJcbiAgICAgICAgZGVmYXVsdDogcmV0dXJuICcnO1xyXG4gICAgfVxyXG59XHJcbiJdfQ==