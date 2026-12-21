"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isVectorNode = isVectorNode;
exports.isStructuredNodeName = isStructuredNodeName;
exports.isNamedSliceGroup = isNamedSliceGroup;
exports.hasManualExport = hasManualExport;
exports.tiledPaintSource = tiledPaintSource;
exports.hasTiledImageFill = hasTiledImageFill;
exports.plainImageSourceRef = plainImageSourceRef;
exports.nativeTiledPaintSource = nativeTiledPaintSource;
exports.inferCocosLayoutMode = inferCocosLayoutMode;
exports.inferKind = inferKind;
exports.hasIndependentSliceDescendant = hasIndependentSliceDescendant;
exports.hasPrefabDescendant = hasPrefabDescendant;
exports.shouldMergeResourceNode = shouldMergeResourceNode;
exports.inferAction = inferAction;
exports.hasHiddenDescendant = hasHiddenDescendant;
exports.shouldRenderMessySubtree = shouldRenderMessySubtree;
exports.isPatchCandidate = isPatchCandidate;
exports.analyzeTree = analyzeTree;
const slicing_1 = require("./slicing");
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
const VECTOR_TYPES = new Set([
    'VECTOR',
    'BOOLEAN_OPERATION',
    'STAR',
    'LINE',
    'REGULAR_POLYGON',
    // Figma represents basic shape layers as vector geometry too. Keeping
    // them in the raster path prevents cc.Graphics from approximating them.
    'RECTANGLE',
    'ELLIPSE',
]);
const SLICE_RECTANGLE_NAME = /^Rectangle(?:[\s_-]*\d+)?$/i;
const STRUCTURED_NODE_NAME = /^[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+$/;
const SEMANTIC_NODE_NAME = /^(?:panel|list|layout|btn|button|img|image|icon|bg|sprite|txt|text|label)_[\p{L}\p{N}]+(?:_[\p{L}\p{N}]+)*$/iu;
const RUNTIME_ROLE_NAME = /^(?:panel|list|layout|btn|button|txt|text|label)_[\p{L}\p{N}]+(?:_[\p{L}\p{N}]+)*$/iu;
const EXACT_SEMANTIC_NAMES = new Set(['view', 'content']);
const FIGMA_SCROLL_DIRECTIONS = new Set([
    'HORIZONTAL_SCROLLING',
    'VERTICAL_SCROLLING',
    'HORIZONTAL_AND_VERTICAL_SCROLLING',
    'HORIZONTAL',
    'VERTICAL',
    'BOTH',
]);
function isVectorNode(node) {
    return VECTOR_TYPES.has(node.type);
}
function isStructuredNodeName(name) {
    if (name !== name.trim()) {
        return false;
    }
    return EXACT_SEMANTIC_NAMES.has(name.toLowerCase())
        || STRUCTURED_NODE_NAME.test(name)
        || SEMANTIC_NODE_NAME.test(name);
}
function isNamedSliceGroup(node) {
    return (node.children.length === 3 || node.children.length === 9)
        && node.children.every((child) => SLICE_RECTANGLE_NAME.test(child.name.trim()));
}
function hasManualExport(node) {
    return node.hasExportSettings;
}
function hasVisibleImage(node) {
    return node.fills.some((fill) => fill.visible !== false
        && (fill.type === 'IMAGE' || fill.type === 'PATTERN'));
}
function tiledPaintSource(node) {
    var _a, _b;
    for (const fill of node.fills) {
        if (fill.visible === false || ((_a = fill.opacity) !== null && _a !== void 0 ? _a : 1) <= 0) {
            continue;
        }
        const scale = typeof fill.scalingFactor === 'number'
            && Number.isFinite(fill.scalingFactor)
            && fill.scalingFactor > 0
            ? fill.scalingFactor
            : 1;
        if (fill.type === 'PATTERN' && fill.sourceNodeId) {
            return { kind: 'source-node', id: fill.sourceNodeId, scale };
        }
        if (fill.type === 'IMAGE'
            && ((_b = fill.scaleMode) === null || _b === void 0 ? void 0 : _b.toUpperCase()) === 'TILE'
            && fill.imageRef) {
            return { kind: 'image-ref', id: fill.imageRef, scale };
        }
    }
    return undefined;
}
function hasTiledImageFill(node) {
    return Boolean(tiledPaintSource(node));
}
const RAW_IMAGE_CONTAINER_TYPES = new Set([
    'FRAME',
    'GROUP',
    'COMPONENT',
    'INSTANCE',
]);
function hasVisibleStrokeOrEffect(node) {
    return (node.strokeWeight > 0 && node.strokes.some((stroke) => { var _a; return stroke.visible !== false && ((_a = stroke.opacity) !== null && _a !== void 0 ? _a : 1) > 0; }))
        || node.effects.some((effect) => effect.visible !== false);
}
function framesMatch(left, right) {
    const a = left.absoluteBoundingBox;
    const b = right.absoluteBoundingBox;
    if (!a || !b)
        return false;
    const epsilon = 0.5;
    return Math.abs(a.x - b.x) <= epsilon
        && Math.abs(a.y - b.y) <= epsilon
        && Math.abs(a.width - b.width) <= epsilon
        && Math.abs(a.height - b.height) <= epsilon;
}
/**
 * Returns the original IMAGE paint for a visually plain image node/subtree.
 * This is used for effectively-hidden layers because Figma's rendered-image
 * endpoint produces a transparent PNG when any ancestor is hidden. Downloading
 * the source IMAGE paint is visibility-independent and preserves its pixels.
 */
function plainImageSourceRef(node) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r, _s, _t, _u;
    const transform = node.relativeTransform;
    if (Math.abs(node.rotation) > 0.0001 || node.clipsContent
        || (node.blendMode && !['NORMAL', 'PASS_THROUGH'].includes(node.blendMode))
        || (transform && (transform.length !== 2
            || ![(_a = transform[0]) === null || _a === void 0 ? void 0 : _a[0], (_b = transform[0]) === null || _b === void 0 ? void 0 : _b[1], (_c = transform[1]) === null || _c === void 0 ? void 0 : _c[0], (_d = transform[1]) === null || _d === void 0 ? void 0 : _d[1]].every(Number.isFinite)
            || Math.abs(((_e = transform[0]) === null || _e === void 0 ? void 0 : _e[0]) - 1) > 0.0001 || Math.abs((_f = transform[0]) === null || _f === void 0 ? void 0 : _f[1]) > 0.0001
            || Math.abs((_g = transform[1]) === null || _g === void 0 ? void 0 : _g[0]) > 0.0001 || Math.abs(((_h = transform[1]) === null || _h === void 0 ? void 0 : _h[1]) - 1) > 0.0001))
        || [(_j = node.cornerRadius) !== null && _j !== void 0 ? _j : 0, ...((_k = node.rectangleCornerRadii) !== null && _k !== void 0 ? _k : [])].some((radius) => radius > 0)) {
        return undefined;
    }
    const visibleFills = node.fills.filter((fill) => { var _a; return fill.visible !== false && ((_a = fill.opacity) !== null && _a !== void 0 ? _a : 1) > 0; });
    const noOwnVisual = visibleFills.length === 0 && !hasVisibleStrokeOrEffect(node);
    if (node.type === 'RECTANGLE' && node.children.length === 0) {
        if (visibleFills.length !== 1 || hasVisibleStrokeOrEffect(node))
            return undefined;
        const fill = visibleFills[0];
        const mode = (_m = (_l = fill.scaleMode) === null || _l === void 0 ? void 0 : _l.toUpperCase()) !== null && _m !== void 0 ? _m : 'FILL';
        const radii = (_o = node.rectangleCornerRadii) !== null && _o !== void 0 ? _o : [(_p = node.cornerRadius) !== null && _p !== void 0 ? _p : 0, (_q = node.cornerRadius) !== null && _q !== void 0 ? _q : 0, (_r = node.cornerRadius) !== null && _r !== void 0 ? _r : 0, (_s = node.cornerRadius) !== null && _s !== void 0 ? _s : 0];
        return fill.type === 'IMAGE'
            && Boolean(fill.imageRef)
            && ['FILL', 'FIT'].includes(mode)
            && fill.imageTransform === undefined
            && (!fill.filters || Object.values(fill.filters).every((value) => value === 0))
            && ((_t = fill.opacity) !== null && _t !== void 0 ? _t : 1) === 1
            && Math.abs((_u = fill.rotation) !== null && _u !== void 0 ? _u : 0) <= 1e-6
            && (!fill.blendMode || ['NORMAL', 'PASS_THROUGH'].includes(fill.blendMode))
            && radii.every((radius) => radius <= 1e-6)
            ? fill.imageRef
            : undefined;
    }
    if (!RAW_IMAGE_CONTAINER_TYPES.has(node.type)
        || node.children.length !== 1
        || !noOwnVisual
        || node.opacity < 0.999) {
        return undefined;
    }
    const child = node.children[0];
    return child.visible !== false && !child.isMask && framesMatch(node, child)
        ? plainImageSourceRef(child) : undefined;
}
/**
 * A native tiled Sprite represents exactly one paint. Layers with additional
 * visuals or descendants must stay on the whole-node raster path.
 */
function nativeTiledPaintSource(node) {
    var _a, _b, _c, _d, _e, _f, _g, _h;
    const source = tiledPaintSource(node);
    if (!source || node.hasExportSettings || node.children.length > 0) {
        return undefined;
    }
    if (node.type !== 'ELLIPSE' && node.type !== 'RECTANGLE') {
        return undefined;
    }
    if (node.type === 'ELLIPSE' && node.arcData) {
        const sweep = Math.abs(node.arcData.endingAngle - node.arcData.startingAngle);
        if (node.arcData.innerRadius > 1e-6 || sweep < Math.PI * 2 - 1e-6) {
            return undefined;
        }
    }
    if (node.type === 'RECTANGLE') {
        const radii = (_a = node.rectangleCornerRadii) !== null && _a !== void 0 ? _a : [
            (_b = node.cornerRadius) !== null && _b !== void 0 ? _b : 0,
            (_c = node.cornerRadius) !== null && _c !== void 0 ? _c : 0,
            (_d = node.cornerRadius) !== null && _d !== void 0 ? _d : 0,
            (_e = node.cornerRadius) !== null && _e !== void 0 ? _e : 0,
        ];
        if (radii.some((radius) => radius > 1e-6)) {
            return undefined;
        }
    }
    const visibleFills = node.fills.filter((fill) => { var _a; return fill.visible !== false && ((_a = fill.opacity) !== null && _a !== void 0 ? _a : 1) > 0; });
    const hasVisibleStroke = node.strokeWeight > 0 && node.strokes.some((stroke) => { var _a; return stroke.visible !== false && ((_a = stroke.opacity) !== null && _a !== void 0 ? _a : 1) > 0; });
    const hasVisibleEffect = node.effects.some((effect) => effect.visible !== false);
    if (visibleFills.length !== 1 || hasVisibleStroke || hasVisibleEffect) {
        return undefined;
    }
    const fill = visibleFills[0];
    if (((_f = fill.opacity) !== null && _f !== void 0 ? _f : 1) < 0.999
        || Math.abs((_g = fill.rotation) !== null && _g !== void 0 ? _g : 0) > 1e-6
        || (fill.blendMode && !['NORMAL', 'PASS_THROUGH'].includes(fill.blendMode))) {
        return undefined;
    }
    if (fill.type === 'PATTERN') {
        const spacing = (_h = fill.spacing) !== null && _h !== void 0 ? _h : { x: 0, y: 0 };
        const unsupportedPattern = (fill.tileType && fill.tileType !== 'RECTANGULAR')
            || Math.abs(spacing.x) > 1e-6
            || Math.abs(spacing.y) > 1e-6
            || (fill.horizontalAlignment && fill.horizontalAlignment !== 'START')
            || (fill.verticalAlignment && fill.verticalAlignment !== 'START');
        if (unsupportedPattern) {
            return undefined;
        }
    }
    return source;
}
function hasComplexEffects(node) {
    return node.effects.some((effect) => effect.visible !== false);
}
function hasComplexPaint(node) {
    const fills = node.fills.filter((fill) => { var _a; return fill.visible !== false && ((_a = fill.opacity) !== null && _a !== void 0 ? _a : 1) > 0; });
    const strokes = node.strokes.filter((stroke) => { var _a; return stroke.visible !== false && ((_a = stroke.opacity) !== null && _a !== void 0 ? _a : 1) > 0; });
    const unsupportedGradient = fills.some((fill) => fill.type === 'GRADIENT_ANGULAR' || fill.type === 'GRADIENT_DIAMOND');
    const unevenCorners = node.rectangleCornerRadii
        ? new Set(node.rectangleCornerRadii.map((radius) => Math.round(radius * 1000))).size > 1
        : false;
    return fills.length > 1
        || strokes.length > 1
        || unsupportedGradient
        || unevenCorners
        || Boolean(strokes.length && node.strokeAlign && node.strokeAlign !== 'CENTER');
}
function inferCocosLayoutMode(node) {
    const mode = node.layoutMode;
    if (!mode || mode === 'NONE') {
        return undefined;
    }
    const visibleChildren = node.children.filter((child) => child.visible !== false);
    if (visibleChildren.some((child) => child.layoutPositioning === 'ABSOLUTE')) {
        return undefined;
    }
    const needsGridValidation = mode === 'GRID' || node.layoutWrap === 'WRAP';
    if (!needsGridValidation) {
        return mode;
    }
    const frames = visibleChildren
        .map((child) => child.absoluteBoundingBox)
        .filter((frame) => Boolean(frame));
    if (frames.length !== visibleChildren.length || frames.length < 2) {
        return undefined;
    }
    const widths = frames.map((frame) => frame.width);
    const heights = frames.map((frame) => frame.height);
    const uniformWidth = Math.max(...widths) - Math.min(...widths) <= 2;
    const uniformHeight = Math.max(...heights) - Math.min(...heights) <= 2;
    return uniformWidth && uniformHeight ? 'GRID' : undefined;
}
function inferKind(node) {
    var _a;
    if ((_a = node.prefabName) === null || _a === void 0 ? void 0 : _a.trim())
        return 'node';
    if (node.type === 'TEXT') {
        return 'label';
    }
    if (/(^|_)btn_|button|按钮/i.test(node.name)) {
        return 'button';
    }
    if (inferCocosLayoutMode(node)) {
        return 'layout';
    }
    if (CONTAINER_TYPES.has(node.type)) {
        return 'node';
    }
    return 'sprite';
}
function hasIndependentSliceDescendant(node) {
    return node.children.some((child) => isNamedSliceGroup(child)
        || isPatchCandidate(child)
        || hasIndependentSliceDescendant(child));
}
/** Prefab references must survive automatic raster boundaries, even hidden. */
function hasPrefabDescendant(node) {
    return node.children.some((child) => { var _a; return Boolean((_a = child.prefabName) === null || _a === void 0 ? void 0 : _a.trim()) || hasPrefabDescendant(child); });
}
function shouldMergeResourceNode(node, isRoot = false) {
    var _a;
    return !isRoot
        && !((_a = node.prefabName) === null || _a === void 0 ? void 0 : _a.trim())
        && !hasPrefabDescendant(node)
        && node.type !== 'TEXT'
        && (0, import_actions_1.isMergedResourceName)(node.name)
        && !hasIndependentSliceDescendant(node);
}
function inferAction(node, isRoot = false) {
    var _a;
    if (((_a = node.prefabName) === null || _a === void 0 ? void 0 : _a.trim()) || hasPrefabDescendant(node))
        return 'generate';
    if (node.type === 'TEXT') {
        // Text remains an editable Cocos Label. Even when Figma reports fills,
        // shadows, export settings, or other paint data, exporting a bitmap
        // would lose the text semantics and make the imported UI impossible
        // to edit.
        return 'generate';
    }
    if (isPatchCandidate(node))
        return 'render';
    if (hasManualExport(node) || isNamedSliceGroup(node)) {
        return 'render';
    }
    if (shouldMergeResourceNode(node, isRoot)) {
        return 'render';
    }
    if (CONTAINER_TYPES.has(node.type)) {
        if (node.children.length) {
            return 'generate';
        }
        return hasVisibleImage(node) || hasComplexEffects(node) || hasComplexPaint(node)
            ? 'render'
            : 'generate';
    }
    if (isVectorNode(node)) {
        return 'render';
    }
    if (node.type === 'ELLIPSE' || node.type === 'RECTANGLE') {
        return hasVisibleImage(node) || hasComplexEffects(node) || hasComplexPaint(node)
            ? 'render'
            : 'generate';
    }
    return 'render';
}
function hasHiddenDescendant(node) {
    return node.children.some((child) => child.visible === false || hasHiddenDescendant(child));
}
// Preserve editable children during visual merging. A list Prefab requires an explicit selection.
function hasExplicitScroll(node) {
    var _a, _b;
    const overflowDirection = (_b = (_a = node.overflowDirection) === null || _a === void 0 ? void 0 : _a.trim().toUpperCase()) !== null && _b !== void 0 ? _b : '';
    return FIGMA_SCROLL_DIRECTIONS.has(overflowDirection);
}
function isEffectivelyVisible(node) {
    if (node.visible === false || node.opacity <= 0) {
        return false;
    }
    const frame = node.absoluteBoundingBox;
    return !frame || (frame.width > 0 && frame.height > 0);
}
function isRuntimeRoleBoundary(node) {
    const name = node.name.trim();
    return EXACT_SEMANTIC_NAMES.has(name.toLowerCase())
        || RUNTIME_ROLE_NAME.test(name)
        || hasExplicitScroll(node)
        || Boolean(inferCocosLayoutMode(node));
}
/**
 * A messy visual wrapper must not absorb an editable or independently planned
 * descendant. Structured names, text, scrolling/layout semantics, manual
 * exports and slice groups all need to keep their own import boundary.
 */
function subtreeRequiresStructure(node) {
    var _a;
    if ((_a = node.prefabName) === null || _a === void 0 ? void 0 : _a.trim())
        return true;
    if (!isEffectivelyVisible(node)) {
        return false;
    }
    if (node.type === 'TEXT'
        || isStructuredNodeName(node.name)
        || isRuntimeRoleBoundary(node)
        || hasManualExport(node)
        || isNamedSliceGroup(node)) {
        return true;
    }
    return node.children.some(subtreeRequiresStructure);
}
function subtreeHasVisualContent(node) {
    if (!isEffectivelyVisible(node) || node.type === 'TEXT') {
        return false;
    }
    const hasVisibleFill = node.fills.some((fill) => { var _a; return fill.visible !== false && ((_a = fill.opacity) !== null && _a !== void 0 ? _a : 1) > 0; });
    const hasVisibleStroke = node.strokeWeight > 0 && node.strokes.some((stroke) => { var _a; return stroke.visible !== false && ((_a = stroke.opacity) !== null && _a !== void 0 ? _a : 1) > 0; });
    const hasVisibleEffect = node.effects.some((effect) => effect.visible !== false);
    if (hasVisibleFill || hasVisibleStroke || hasVisibleEffect || isVectorNode(node)) {
        return true;
    }
    if (!CONTAINER_TYPES.has(node.type)) {
        return true;
    }
    return node.children.some(subtreeHasVisualContent);
}
function shouldRenderMessySubtree(node, isRoot) {
    var _a;
    if (isRoot
        || ((_a = node.prefabName) === null || _a === void 0 ? void 0 : _a.trim())
        || hasPrefabDescendant(node)
        || !CONTAINER_TYPES.has(node.type)
        || !isStructuredNodeName(node.name)
        || hasManualExport(node)
        || isNamedSliceGroup(node)
        || ((0, import_actions_1.isMergedResourceName)(node.name) && hasIndependentSliceDescendant(node))
        || isRuntimeRoleBoundary(node)) {
        return false;
    }
    // Hidden children must remain independent Cocos nodes so their Inactive
    // state can be restored later. An automatic parent PNG would erase that
    // runtime boundary. An already-hidden host may still use the same visual
    // heuristic as a visible host when its direct children are visible.
    if (node.children.some((child) => child.visible === false)) {
        return false;
    }
    const visibleChildren = node.children.filter(isEffectivelyVisible);
    return visibleChildren.length > 0
        && visibleChildren.every((child) => !isStructuredNodeName(child.name))
        && !visibleChildren.some(subtreeRequiresStructure)
        && visibleChildren.some(subtreeHasVisualContent);
}
function isPatchCandidate(node) {
    var _a;
    return !((_a = node.prefabName) === null || _a === void 0 ? void 0 : _a.trim()) && !hasPrefabDescendant(node) && Boolean((0, slicing_1.analyzeSliceGrid)(node));
}
function warningFor(node, renderManualExportSubtree, renderMessySubtree, mergeResourceSubtree, isRoot) {
    var _a;
    const inactive = node.visible
        ? undefined
        : 'Figma 图层已隐藏，导入后节点将在 Cocos 中保持 Inactive';
    const withInactive = (warning) => [inactive, warning].filter((item) => Boolean(item)).join('；') || undefined;
    if ((_a = node.prefabName) === null || _a === void 0 ? void 0 : _a.trim()) {
        return withInactive(`引用项目 Prefab“${node.prefabName}”，${(0, import_actions_1.prefabUsesFigmaSize)(node.prefabName) ? '按 Figma 调整宽高' : '按 Figma 实例相对母组件的倍率缩放'}；不导入此节点的原始内容及子树`);
    }
    if (hasPrefabDescendant(node)) {
        return withInactive('内部存在 Prefab 引用，智能模式保留节点结构，不自动合并为图片');
    }
    if (!node.absoluteBoundingBox) {
        return withInactive('缺少边界信息，将按 0×0 导入');
    }
    if (isPatchCandidate(node)) {
        return withInactive((isNamedSliceGroup(node)
            ? '检测到有效的 3/9 个 Rectangle 连续切片；'
            : '检测到有效三/九宫分片；')
            + 'Figma 分片优先，按 Figma 原始边界导入，旧策略、Export 和前缀规则不能关闭切片');
    }
    if (renderManualExportSubtree) {
        return withInactive('检测到 Figma Export 设置，智能模式将按 PNG 整层导入；Figma 的格式、后缀和倍率不沿用');
    }
    if (isNamedSliceGroup(node)) {
        return withInactive((0, slicing_1.analyzeSliceGrid)(node)
            ? '检测到有效的 3/9 个 Rectangle 连续切片，将按 PNG 整层导入、自动启用切片并优先复用同名资源'
            : '检测到 3/9 个 Rectangle 命名节点，但几何未形成连续切片；将按 PNG 整层导入，不自动启用切片');
    }
    if (!isRoot && node.type !== 'TEXT' && (0, import_actions_1.isMergedResourceName)(node.name)) {
        if (isPatchCandidate(node)) {
            return withInactive('检测到有效三/九宫切片，切片策略优先于前缀合并');
        }
        if (hasIndependentSliceDescendant(node)) {
            return withInactive('前缀整层合并已停用：内部存在独立三/九宫资源，优先保留切片能力');
        }
        if (mergeResourceSubtree) {
            return withInactive('icon_/img_ 前缀按 PNG 整层合并，采用当前显隐合成；隐藏子层不生成独立节点');
        }
    }
    if (node.blendMode && !['NORMAL', 'PASS_THROUGH'].includes(node.blendMode)) {
        return withInactive(`混合模式 ${node.blendMode} 将近似处理`);
    }
    if (renderMessySubtree) {
        return withInactive('所有有效可见直接子层均为非结构化纯视觉内容，且未检测到文字或运行时结构，智能模式将按 PNG 整层导入');
    }
    if (CONTAINER_TYPES.has(node.type) && node.children.length
        && (hasVisibleImage(node) || hasComplexEffects(node) || hasComplexPaint(node))) {
        return withInactive('复杂容器将优先保留可编辑子节点，背景会近似处理');
    }
    return withInactive();
}
function toTree(node, isRoot) {
    var _a, _b, _c, _d;
    const frame = node.absoluteBoundingBox;
    const prefabBoundary = Boolean((_a = node.prefabName) === null || _a === void 0 ? void 0 : _a.trim()) || hasPrefabDescendant(node);
    const sliceAnalysis = prefabBoundary ? undefined : (0, slicing_1.analyzeSliceGrid)(node);
    const inferredAction = inferAction(node, isRoot);
    const renderManualExportSubtree = inferredAction !== 'ignore'
        && !prefabBoundary
        && node.type !== 'TEXT'
        && !sliceAnalysis
        && hasManualExport(node);
    const renderMessySubtree = shouldRenderMessySubtree(node, isRoot);
    const mergeResourceSubtree = shouldMergeResourceNode(node, isRoot);
    const renderSubtree = inferredAction !== 'ignore'
        && !prefabBoundary
        && (Boolean(sliceAnalysis) || renderManualExportSubtree || isNamedSliceGroup(node) || renderMessySubtree || mergeResourceSubtree);
    return {
        id: node.id,
        name: node.name,
        type: node.type,
        visible: node.visible,
        width: (_b = frame === null || frame === void 0 ? void 0 : frame.width) !== null && _b !== void 0 ? _b : 0,
        height: (_c = frame === null || frame === void 0 ? void 0 : frame.height) !== null && _c !== void 0 ? _c : 0,
        action: renderSubtree ? 'render' : inferredAction,
        kind: inferKind(node),
        renderSubtree,
        patchCandidate: Boolean(sliceAnalysis),
        sliceMode: sliceAnalysis === null || sliceAnalysis === void 0 ? void 0 : sliceAnalysis.mode,
        reason: ((_d = node.prefabName) === null || _d === void 0 ? void 0 : _d.trim()) ? 'prefab-reference' : undefined,
        warning: warningFor(node, renderManualExportSubtree, renderMessySubtree, mergeResourceSubtree, isRoot),
        children: node.children.map((child) => toTree(child, false)),
    };
}
function analyzeTree(roots) {
    return roots.map((root) => toTree(root, true));
}
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiYW5hbHl6ZXIuanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyIuLi8uLi9zb3VyY2UvZmlnbWEvYW5hbHl6ZXIudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6Ijs7QUF5Q0Esb0NBRUM7QUFFRCxvREFPQztBQUVELDhDQUdDO0FBRUQsMENBRUM7QUFhRCw0Q0FvQkM7QUFFRCw4Q0FFQztBQWdDRCxrREEyQ0M7QUFNRCx3REFvREM7QUFxQkQsb0RBd0JDO0FBRUQsOEJBZUM7QUFFRCxzRUFJQztBQUdELGtEQUVDO0FBRUQsMERBT0M7QUFFRCxrQ0FpQ0M7QUFFRCxrREFFQztBQThERCw0REF3QkM7QUFFRCw0Q0FFQztBQThGRCxrQ0FFQztBQXpoQkQsdUNBQTZDO0FBQzdDLHNEQUE4RTtBQUU5RSxNQUFNLGVBQWUsR0FBRyxJQUFJLEdBQUcsQ0FBQztJQUM1QixVQUFVO0lBQ1YsUUFBUTtJQUNSLE9BQU87SUFDUCxPQUFPO0lBQ1AsU0FBUztJQUNULFdBQVc7SUFDWCxlQUFlO0lBQ2YsVUFBVTtDQUNiLENBQUMsQ0FBQztBQUVILE1BQU0sWUFBWSxHQUFHLElBQUksR0FBRyxDQUFDO0lBQ3pCLFFBQVE7SUFDUixtQkFBbUI7SUFDbkIsTUFBTTtJQUNOLE1BQU07SUFDTixpQkFBaUI7SUFDakIsc0VBQXNFO0lBQ3RFLHdFQUF3RTtJQUN4RSxXQUFXO0lBQ1gsU0FBUztDQUNaLENBQUMsQ0FBQztBQUVILE1BQU0sb0JBQW9CLEdBQUcsNkJBQTZCLENBQUM7QUFDM0QsTUFBTSxvQkFBb0IsR0FBRywwQ0FBMEMsQ0FBQztBQUN4RSxNQUFNLGtCQUFrQixHQUFHLCtHQUErRyxDQUFDO0FBQzNJLE1BQU0saUJBQWlCLEdBQUcsc0ZBQXNGLENBQUM7QUFDakgsTUFBTSxvQkFBb0IsR0FBRyxJQUFJLEdBQUcsQ0FBQyxDQUFDLE1BQU0sRUFBRSxTQUFTLENBQUMsQ0FBQyxDQUFDO0FBQzFELE1BQU0sdUJBQXVCLEdBQUcsSUFBSSxHQUFHLENBQUM7SUFDcEMsc0JBQXNCO0lBQ3RCLG9CQUFvQjtJQUNwQixtQ0FBbUM7SUFDbkMsWUFBWTtJQUNaLFVBQVU7SUFDVixNQUFNO0NBQ1QsQ0FBQyxDQUFDO0FBRUgsU0FBZ0IsWUFBWSxDQUFDLElBQTZCO0lBQ3RELE9BQU8sWUFBWSxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDLENBQUM7QUFDdkMsQ0FBQztBQUVELFNBQWdCLG9CQUFvQixDQUFDLElBQVk7SUFDN0MsSUFBSSxJQUFJLEtBQUssSUFBSSxDQUFDLElBQUksRUFBRSxFQUFFLENBQUM7UUFDdkIsT0FBTyxLQUFLLENBQUM7SUFDakIsQ0FBQztJQUNELE9BQU8sb0JBQW9CLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxXQUFXLEVBQUUsQ0FBQztXQUM1QyxvQkFBb0IsQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDO1dBQy9CLGtCQUFrQixDQUFDLElBQUksQ0FBQyxJQUFJLENBQUMsQ0FBQztBQUN6QyxDQUFDO0FBRUQsU0FBZ0IsaUJBQWlCLENBQUMsSUFBZTtJQUM3QyxPQUFPLENBQUMsSUFBSSxDQUFDLFFBQVEsQ0FBQyxNQUFNLEtBQUssQ0FBQyxJQUFJLElBQUksQ0FBQyxRQUFRLENBQUMsTUFBTSxLQUFLLENBQUMsQ0FBQztXQUMxRCxJQUFJLENBQUMsUUFBUSxDQUFDLEtBQUssQ0FBQyxDQUFDLEtBQUssRUFBRSxFQUFFLENBQUMsb0JBQW9CLENBQUMsSUFBSSxDQUFDLEtBQUssQ0FBQyxJQUFJLENBQUMsSUFBSSxFQUFFLENBQUMsQ0FBQyxDQUFDO0FBQ3hGLENBQUM7QUFFRCxTQUFnQixlQUFlLENBQUMsSUFBMEM7SUFDdEUsT0FBTyxJQUFJLENBQUMsaUJBQWlCLENBQUM7QUFDbEMsQ0FBQztBQUVELFNBQVMsZUFBZSxDQUFDLElBQWU7SUFDcEMsT0FBTyxJQUFJLENBQUMsS0FBSyxDQUFDLElBQUksQ0FBQyxDQUFDLElBQUksRUFBRSxFQUFFLENBQUMsSUFBSSxDQUFDLE9BQU8sS0FBSyxLQUFLO1dBQ2hELENBQUMsSUFBSSxDQUFDLElBQUksS0FBSyxPQUFPLElBQUksSUFBSSxDQUFDLElBQUksS0FBSyxTQUFTLENBQUMsQ0FBQyxDQUFDO0FBQy9ELENBQUM7QUFRRCxTQUFnQixnQkFBZ0IsQ0FBQyxJQUE4Qjs7SUFDM0QsS0FBSyxNQUFNLElBQUksSUFBSSxJQUFJLENBQUMsS0FBSyxFQUFFLENBQUM7UUFDNUIsSUFBSSxJQUFJLENBQUMsT0FBTyxLQUFLLEtBQUssSUFBSSxDQUFDLE1BQUEsSUFBSSxDQUFDLE9BQU8sbUNBQUksQ0FBQyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUM7WUFDckQsU0FBUztRQUNiLENBQUM7UUFDRCxNQUFNLEtBQUssR0FBRyxPQUFPLElBQUksQ0FBQyxhQUFhLEtBQUssUUFBUTtlQUM3QyxNQUFNLENBQUMsUUFBUSxDQUFDLElBQUksQ0FBQyxhQUFhLENBQUM7ZUFDbkMsSUFBSSxDQUFDLGFBQWEsR0FBRyxDQUFDO1lBQ3pCLENBQUMsQ0FBQyxJQUFJLENBQUMsYUFBYTtZQUNwQixDQUFDLENBQUMsQ0FBQyxDQUFDO1FBQ1IsSUFBSSxJQUFJLENBQUMsSUFBSSxLQUFLLFNBQVMsSUFBSSxJQUFJLENBQUMsWUFBWSxFQUFFLENBQUM7WUFDL0MsT0FBTyxFQUFFLElBQUksRUFBRSxhQUFhLEVBQUUsRUFBRSxFQUFFLElBQUksQ0FBQyxZQUFZLEVBQUUsS0FBSyxFQUFFLENBQUM7UUFDakUsQ0FBQztRQUNELElBQUksSUFBSSxDQUFDLElBQUksS0FBSyxPQUFPO2VBQ2xCLENBQUEsTUFBQSxJQUFJLENBQUMsU0FBUywwQ0FBRSxXQUFXLEVBQUUsTUFBSyxNQUFNO2VBQ3hDLElBQUksQ0FBQyxRQUFRLEVBQUUsQ0FBQztZQUNuQixPQUFPLEVBQUUsSUFBSSxFQUFFLFdBQVcsRUFBRSxFQUFFLEVBQUUsSUFBSSxDQUFDLFFBQVEsRUFBRSxLQUFLLEVBQUUsQ0FBQztRQUMzRCxDQUFDO0lBQ0wsQ0FBQztJQUNELE9BQU8sU0FBUyxDQUFDO0FBQ3JCLENBQUM7QUFFRCxTQUFnQixpQkFBaUIsQ0FBQyxJQUE4QjtJQUM1RCxPQUFPLE9BQU8sQ0FBQyxnQkFBZ0IsQ0FBQyxJQUFJLENBQUMsQ0FBQyxDQUFDO0FBQzNDLENBQUM7QUFFRCxNQUFNLHlCQUF5QixHQUFHLElBQUksR0FBRyxDQUFDO0lBQ3RDLE9BQU87SUFDUCxPQUFPO0lBQ1AsV0FBVztJQUNYLFVBQVU7Q0FDYixDQUFDLENBQUM7QUFFSCxTQUFTLHdCQUF3QixDQUFDLElBQWU7SUFDN0MsT0FBTyxDQUFDLElBQUksQ0FBQyxZQUFZLEdBQUcsQ0FBQyxJQUFJLElBQUksQ0FBQyxPQUFPLENBQUMsSUFBSSxDQUFDLENBQUMsTUFBTSxFQUFFLEVBQUUsV0FDMUQsT0FBQSxNQUFNLENBQUMsT0FBTyxLQUFLLEtBQUssSUFBSSxDQUFDLE1BQUEsTUFBTSxDQUFDLE9BQU8sbUNBQUksQ0FBQyxDQUFDLEdBQUcsQ0FBQyxDQUFBLEVBQUEsQ0FBQyxDQUFDO1dBQ3BELElBQUksQ0FBQyxPQUFPLENBQUMsSUFBSSxDQUFDLENBQUMsTUFBTSxFQUFFLEVBQUUsQ0FBQyxNQUFNLENBQUMsT0FBTyxLQUFLLEtBQUssQ0FBQyxDQUFDO0FBQ25FLENBQUM7QUFFRCxTQUFTLFdBQVcsQ0FBQyxJQUFlLEVBQUUsS0FBZ0I7SUFDbEQsTUFBTSxDQUFDLEdBQUcsSUFBSSxDQUFDLG1CQUFtQixDQUFDO0lBQ25DLE1BQU0sQ0FBQyxHQUFHLEtBQUssQ0FBQyxtQkFBbUIsQ0FBQztJQUNwQyxJQUFJLENBQUMsQ0FBQyxJQUFJLENBQUMsQ0FBQztRQUFFLE9BQU8sS0FBSyxDQUFDO0lBQzNCLE1BQU0sT0FBTyxHQUFHLEdBQUcsQ0FBQztJQUNwQixPQUFPLElBQUksQ0FBQyxHQUFHLENBQUMsQ0FBQyxDQUFDLENBQUMsR0FBRyxDQUFDLENBQUMsQ0FBQyxDQUFDLElBQUksT0FBTztXQUM5QixJQUFJLENBQUMsR0FBRyxDQUFDLENBQUMsQ0FBQyxDQUFDLEdBQUcsQ0FBQyxDQUFDLENBQUMsQ0FBQyxJQUFJLE9BQU87V0FDOUIsSUFBSSxDQUFDLEdBQUcsQ0FBQyxDQUFDLENBQUMsS0FBSyxHQUFHLENBQUMsQ0FBQyxLQUFLLENBQUMsSUFBSSxPQUFPO1dBQ3RDLElBQUksQ0FBQyxHQUFHLENBQUMsQ0FBQyxDQUFDLE1BQU0sR0FBRyxDQUFDLENBQUMsTUFBTSxDQUFDLElBQUksT0FBTyxDQUFDO0FBQ3BELENBQUM7QUFFRDs7Ozs7R0FLRztBQUNILFNBQWdCLG1CQUFtQixDQUFDLElBQWU7O0lBQy9DLE1BQU0sU0FBUyxHQUFHLElBQUksQ0FBQyxpQkFBaUIsQ0FBQztJQUN6QyxJQUFJLElBQUksQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLFFBQVEsQ0FBQyxHQUFHLE1BQU0sSUFBSSxJQUFJLENBQUMsWUFBWTtXQUNsRCxDQUFDLElBQUksQ0FBQyxTQUFTLElBQUksQ0FBQyxDQUFDLFFBQVEsRUFBRSxjQUFjLENBQUMsQ0FBQyxRQUFRLENBQUMsSUFBSSxDQUFDLFNBQVMsQ0FBQyxDQUFDO1dBQ3hFLENBQUMsU0FBUyxJQUFJLENBQUMsU0FBUyxDQUFDLE1BQU0sS0FBSyxDQUFDO2VBQ2pDLENBQUMsQ0FBQyxNQUFBLFNBQVMsQ0FBQyxDQUFDLENBQUMsMENBQUcsQ0FBQyxDQUFDLEVBQUUsTUFBQSxTQUFTLENBQUMsQ0FBQyxDQUFDLDBDQUFHLENBQUMsQ0FBQyxFQUFFLE1BQUEsU0FBUyxDQUFDLENBQUMsQ0FBQywwQ0FBRyxDQUFDLENBQUMsRUFBRSxNQUFBLFNBQVMsQ0FBQyxDQUFDLENBQUMsMENBQUcsQ0FBQyxDQUFDLENBQUMsQ0FBQyxLQUFLLENBQUMsTUFBTSxDQUFDLFFBQVEsQ0FBQztlQUNwRyxJQUFJLENBQUMsR0FBRyxDQUFDLENBQUEsTUFBQSxTQUFTLENBQUMsQ0FBQyxDQUFDLDBDQUFHLENBQUMsQ0FBQyxJQUFHLENBQUMsQ0FBQyxHQUFHLE1BQU0sSUFBSSxJQUFJLENBQUMsR0FBRyxDQUFDLE1BQUEsU0FBUyxDQUFDLENBQUMsQ0FBQywwQ0FBRyxDQUFDLENBQUMsQ0FBQyxHQUFHLE1BQU07ZUFDaEYsSUFBSSxDQUFDLEdBQUcsQ0FBQyxNQUFBLFNBQVMsQ0FBQyxDQUFDLENBQUMsMENBQUcsQ0FBQyxDQUFDLENBQUMsR0FBRyxNQUFNLElBQUksSUFBSSxDQUFDLEdBQUcsQ0FBQyxDQUFBLE1BQUEsU0FBUyxDQUFDLENBQUMsQ0FBQywwQ0FBRyxDQUFDLENBQUMsSUFBRyxDQUFDLENBQUMsR0FBRyxNQUFNLENBQUMsQ0FBQztXQUN0RixDQUFDLE1BQUEsSUFBSSxDQUFDLFlBQVksbUNBQUksQ0FBQyxFQUFFLEdBQUcsQ0FBQyxNQUFBLElBQUksQ0FBQyxvQkFBb0IsbUNBQUksRUFBRSxDQUFDLENBQUMsQ0FBQyxJQUFJLENBQUMsQ0FBQyxNQUFNLEVBQUUsRUFBRSxDQUFDLE1BQU0sR0FBRyxDQUFDLENBQUMsRUFBRSxDQUFDO1FBQ2pHLE9BQU8sU0FBUyxDQUFDO0lBQ3JCLENBQUM7SUFDRCxNQUFNLFlBQVksR0FBRyxJQUFJLENBQUMsS0FBSyxDQUFDLE1BQU0sQ0FBQyxDQUFDLElBQUksRUFBRSxFQUFFLFdBQzVDLE9BQUEsSUFBSSxDQUFDLE9BQU8sS0FBSyxLQUFLLElBQUksQ0FBQyxNQUFBLElBQUksQ0FBQyxPQUFPLG1DQUFJLENBQUMsQ0FBQyxHQUFHLENBQUMsQ0FBQSxFQUFBLENBQUMsQ0FBQztJQUN2RCxNQUFNLFdBQVcsR0FBRyxZQUFZLENBQUMsTUFBTSxLQUFLLENBQUMsSUFBSSxDQUFDLHdCQUF3QixDQUFDLElBQUksQ0FBQyxDQUFDO0lBRWpGLElBQUksSUFBSSxDQUFDLElBQUksS0FBSyxXQUFXLElBQUksSUFBSSxDQUFDLFFBQVEsQ0FBQyxNQUFNLEtBQUssQ0FBQyxFQUFFLENBQUM7UUFDMUQsSUFBSSxZQUFZLENBQUMsTUFBTSxLQUFLLENBQUMsSUFBSSx3QkFBd0IsQ0FBQyxJQUFJLENBQUM7WUFBRSxPQUFPLFNBQVMsQ0FBQztRQUNsRixNQUFNLElBQUksR0FBRyxZQUFZLENBQUMsQ0FBQyxDQUFDLENBQUM7UUFDN0IsTUFBTSxJQUFJLEdBQUcsTUFBQSxNQUFBLElBQUksQ0FBQyxTQUFTLDBDQUFFLFdBQVcsRUFBRSxtQ0FBSSxNQUFNLENBQUM7UUFDckQsTUFBTSxLQUFLLEdBQUcsTUFBQSxJQUFJLENBQUMsb0JBQW9CLG1DQUNoQyxDQUFDLE1BQUEsSUFBSSxDQUFDLFlBQVksbUNBQUksQ0FBQyxFQUFFLE1BQUEsSUFBSSxDQUFDLFlBQVksbUNBQUksQ0FBQyxFQUFFLE1BQUEsSUFBSSxDQUFDLFlBQVksbUNBQUksQ0FBQyxFQUFFLE1BQUEsSUFBSSxDQUFDLFlBQVksbUNBQUksQ0FBQyxDQUFDLENBQUM7UUFDeEcsT0FBTyxJQUFJLENBQUMsSUFBSSxLQUFLLE9BQU87ZUFDckIsT0FBTyxDQUFDLElBQUksQ0FBQyxRQUFRLENBQUM7ZUFDdEIsQ0FBQyxNQUFNLEVBQUUsS0FBSyxDQUFDLENBQUMsUUFBUSxDQUFDLElBQUksQ0FBQztlQUM5QixJQUFJLENBQUMsY0FBYyxLQUFLLFNBQVM7ZUFDakMsQ0FBQyxDQUFDLElBQUksQ0FBQyxPQUFPLElBQUksTUFBTSxDQUFDLE1BQU0sQ0FBQyxJQUFJLENBQUMsT0FBTyxDQUFDLENBQUMsS0FBSyxDQUFDLENBQUMsS0FBSyxFQUFFLEVBQUUsQ0FBQyxLQUFLLEtBQUssQ0FBQyxDQUFDLENBQUM7ZUFDNUUsQ0FBQyxNQUFBLElBQUksQ0FBQyxPQUFPLG1DQUFJLENBQUMsQ0FBQyxLQUFLLENBQUM7ZUFDekIsSUFBSSxDQUFDLEdBQUcsQ0FBQyxNQUFBLElBQUksQ0FBQyxRQUFRLG1DQUFJLENBQUMsQ0FBQyxJQUFJLElBQUk7ZUFDcEMsQ0FBQyxDQUFDLElBQUksQ0FBQyxTQUFTLElBQUksQ0FBQyxRQUFRLEVBQUUsY0FBYyxDQUFDLENBQUMsUUFBUSxDQUFDLElBQUksQ0FBQyxTQUFTLENBQUMsQ0FBQztlQUN4RSxLQUFLLENBQUMsS0FBSyxDQUFDLENBQUMsTUFBTSxFQUFFLEVBQUUsQ0FBQyxNQUFNLElBQUksSUFBSSxDQUFDO1lBQzFDLENBQUMsQ0FBQyxJQUFJLENBQUMsUUFBUTtZQUNmLENBQUMsQ0FBQyxTQUFTLENBQUM7SUFDcEIsQ0FBQztJQUVELElBQUksQ0FBQyx5QkFBeUIsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLElBQUksQ0FBQztXQUN0QyxJQUFJLENBQUMsUUFBUSxDQUFDLE1BQU0sS0FBSyxDQUFDO1dBQzFCLENBQUMsV0FBVztXQUNaLElBQUksQ0FBQyxPQUFPLEdBQUcsS0FBSyxFQUFFLENBQUM7UUFDMUIsT0FBTyxTQUFTLENBQUM7SUFDckIsQ0FBQztJQUNELE1BQU0sS0FBSyxHQUFHLElBQUksQ0FBQyxRQUFRLENBQUMsQ0FBQyxDQUFDLENBQUM7SUFDL0IsT0FBTyxLQUFLLENBQUMsT0FBTyxLQUFLLEtBQUssSUFBSSxDQUFDLEtBQUssQ0FBQyxNQUFNLElBQUksV0FBVyxDQUFDLElBQUksRUFBRSxLQUFLLENBQUM7UUFDdkUsQ0FBQyxDQUFDLG1CQUFtQixDQUFDLEtBQUssQ0FBQyxDQUFDLENBQUMsQ0FBQyxTQUFTLENBQUM7QUFDakQsQ0FBQztBQUVEOzs7R0FHRztBQUNILFNBQWdCLHNCQUFzQixDQUFDLElBQWU7O0lBQ2xELE1BQU0sTUFBTSxHQUFHLGdCQUFnQixDQUFDLElBQUksQ0FBQyxDQUFDO0lBQ3RDLElBQUksQ0FBQyxNQUFNLElBQUksSUFBSSxDQUFDLGlCQUFpQixJQUFJLElBQUksQ0FBQyxRQUFRLENBQUMsTUFBTSxHQUFHLENBQUMsRUFBRSxDQUFDO1FBQ2hFLE9BQU8sU0FBUyxDQUFDO0lBQ3JCLENBQUM7SUFDRCxJQUFJLElBQUksQ0FBQyxJQUFJLEtBQUssU0FBUyxJQUFJLElBQUksQ0FBQyxJQUFJLEtBQUssV0FBVyxFQUFFLENBQUM7UUFDdkQsT0FBTyxTQUFTLENBQUM7SUFDckIsQ0FBQztJQUNELElBQUksSUFBSSxDQUFDLElBQUksS0FBSyxTQUFTLElBQUksSUFBSSxDQUFDLE9BQU8sRUFBRSxDQUFDO1FBQzFDLE1BQU0sS0FBSyxHQUFHLElBQUksQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLE9BQU8sQ0FBQyxXQUFXLEdBQUcsSUFBSSxDQUFDLE9BQU8sQ0FBQyxhQUFhLENBQUMsQ0FBQztRQUM5RSxJQUFJLElBQUksQ0FBQyxPQUFPLENBQUMsV0FBVyxHQUFHLElBQUksSUFBSSxLQUFLLEdBQUcsSUFBSSxDQUFDLEVBQUUsR0FBRyxDQUFDLEdBQUcsSUFBSSxFQUFFLENBQUM7WUFDaEUsT0FBTyxTQUFTLENBQUM7UUFDckIsQ0FBQztJQUNMLENBQUM7SUFDRCxJQUFJLElBQUksQ0FBQyxJQUFJLEtBQUssV0FBVyxFQUFFLENBQUM7UUFDNUIsTUFBTSxLQUFLLEdBQUcsTUFBQSxJQUFJLENBQUMsb0JBQW9CLG1DQUNoQztZQUNDLE1BQUEsSUFBSSxDQUFDLFlBQVksbUNBQUksQ0FBQztZQUN0QixNQUFBLElBQUksQ0FBQyxZQUFZLG1DQUFJLENBQUM7WUFDdEIsTUFBQSxJQUFJLENBQUMsWUFBWSxtQ0FBSSxDQUFDO1lBQ3RCLE1BQUEsSUFBSSxDQUFDLFlBQVksbUNBQUksQ0FBQztTQUN6QixDQUFDO1FBQ04sSUFBSSxLQUFLLENBQUMsSUFBSSxDQUFDLENBQUMsTUFBTSxFQUFFLEVBQUUsQ0FBQyxNQUFNLEdBQUcsSUFBSSxDQUFDLEVBQUUsQ0FBQztZQUN4QyxPQUFPLFNBQVMsQ0FBQztRQUNyQixDQUFDO0lBQ0wsQ0FBQztJQUNELE1BQU0sWUFBWSxHQUFHLElBQUksQ0FBQyxLQUFLLENBQUMsTUFBTSxDQUFDLENBQUMsSUFBSSxFQUFFLEVBQUUsV0FDNUMsT0FBQSxJQUFJLENBQUMsT0FBTyxLQUFLLEtBQUssSUFBSSxDQUFDLE1BQUEsSUFBSSxDQUFDLE9BQU8sbUNBQUksQ0FBQyxDQUFDLEdBQUcsQ0FBQyxDQUFBLEVBQUEsQ0FBQyxDQUFDO0lBQ3ZELE1BQU0sZ0JBQWdCLEdBQUcsSUFBSSxDQUFDLFlBQVksR0FBRyxDQUFDLElBQUksSUFBSSxDQUFDLE9BQU8sQ0FBQyxJQUFJLENBQUMsQ0FBQyxNQUFNLEVBQUUsRUFBRSxXQUMzRSxPQUFBLE1BQU0sQ0FBQyxPQUFPLEtBQUssS0FBSyxJQUFJLENBQUMsTUFBQSxNQUFNLENBQUMsT0FBTyxtQ0FBSSxDQUFDLENBQUMsR0FBRyxDQUFDLENBQUEsRUFBQSxDQUFDLENBQUM7SUFDM0QsTUFBTSxnQkFBZ0IsR0FBRyxJQUFJLENBQUMsT0FBTyxDQUFDLElBQUksQ0FBQyxDQUFDLE1BQU0sRUFBRSxFQUFFLENBQUMsTUFBTSxDQUFDLE9BQU8sS0FBSyxLQUFLLENBQUMsQ0FBQztJQUNqRixJQUFJLFlBQVksQ0FBQyxNQUFNLEtBQUssQ0FBQyxJQUFJLGdCQUFnQixJQUFJLGdCQUFnQixFQUFFLENBQUM7UUFDcEUsT0FBTyxTQUFTLENBQUM7SUFDckIsQ0FBQztJQUNELE1BQU0sSUFBSSxHQUFHLFlBQVksQ0FBQyxDQUFDLENBQUMsQ0FBQztJQUM3QixJQUFJLENBQUMsTUFBQSxJQUFJLENBQUMsT0FBTyxtQ0FBSSxDQUFDLENBQUMsR0FBRyxLQUFLO1dBQ3hCLElBQUksQ0FBQyxHQUFHLENBQUMsTUFBQSxJQUFJLENBQUMsUUFBUSxtQ0FBSSxDQUFDLENBQUMsR0FBRyxJQUFJO1dBQ25DLENBQUMsSUFBSSxDQUFDLFNBQVMsSUFBSSxDQUFDLENBQUMsUUFBUSxFQUFFLGNBQWMsQ0FBQyxDQUFDLFFBQVEsQ0FBQyxJQUFJLENBQUMsU0FBUyxDQUFDLENBQUMsRUFBRSxDQUFDO1FBQzlFLE9BQU8sU0FBUyxDQUFDO0lBQ3JCLENBQUM7SUFDRCxJQUFJLElBQUksQ0FBQyxJQUFJLEtBQUssU0FBUyxFQUFFLENBQUM7UUFDMUIsTUFBTSxPQUFPLEdBQUcsTUFBQSxJQUFJLENBQUMsT0FBTyxtQ0FBSSxFQUFFLENBQUMsRUFBRSxDQUFDLEVBQUUsQ0FBQyxFQUFFLENBQUMsRUFBRSxDQUFDO1FBQy9DLE1BQU0sa0JBQWtCLEdBQUcsQ0FBQyxJQUFJLENBQUMsUUFBUSxJQUFJLElBQUksQ0FBQyxRQUFRLEtBQUssYUFBYSxDQUFDO2VBQ3RFLElBQUksQ0FBQyxHQUFHLENBQUMsT0FBTyxDQUFDLENBQUMsQ0FBQyxHQUFHLElBQUk7ZUFDMUIsSUFBSSxDQUFDLEdBQUcsQ0FBQyxPQUFPLENBQUMsQ0FBQyxDQUFDLEdBQUcsSUFBSTtlQUMxQixDQUFDLElBQUksQ0FBQyxtQkFBbUIsSUFBSSxJQUFJLENBQUMsbUJBQW1CLEtBQUssT0FBTyxDQUFDO2VBQ2xFLENBQUMsSUFBSSxDQUFDLGlCQUFpQixJQUFJLElBQUksQ0FBQyxpQkFBaUIsS0FBSyxPQUFPLENBQUMsQ0FBQztRQUN0RSxJQUFJLGtCQUFrQixFQUFFLENBQUM7WUFDckIsT0FBTyxTQUFTLENBQUM7UUFDckIsQ0FBQztJQUNMLENBQUM7SUFDRCxPQUFPLE1BQU0sQ0FBQztBQUNsQixDQUFDO0FBRUQsU0FBUyxpQkFBaUIsQ0FBQyxJQUFlO0lBQ3RDLE9BQU8sSUFBSSxDQUFDLE9BQU8sQ0FBQyxJQUFJLENBQUMsQ0FBQyxNQUFNLEVBQUUsRUFBRSxDQUFDLE1BQU0sQ0FBQyxPQUFPLEtBQUssS0FBSyxDQUFDLENBQUM7QUFDbkUsQ0FBQztBQUVELFNBQVMsZUFBZSxDQUFDLElBQWU7SUFDcEMsTUFBTSxLQUFLLEdBQUcsSUFBSSxDQUFDLEtBQUssQ0FBQyxNQUFNLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxXQUFDLE9BQUEsSUFBSSxDQUFDLE9BQU8sS0FBSyxLQUFLLElBQUksQ0FBQyxNQUFBLElBQUksQ0FBQyxPQUFPLG1DQUFJLENBQUMsQ0FBQyxHQUFHLENBQUMsQ0FBQSxFQUFBLENBQUMsQ0FBQztJQUM3RixNQUFNLE9BQU8sR0FBRyxJQUFJLENBQUMsT0FBTyxDQUFDLE1BQU0sQ0FBQyxDQUFDLE1BQU0sRUFBRSxFQUFFLFdBQUMsT0FBQSxNQUFNLENBQUMsT0FBTyxLQUFLLEtBQUssSUFBSSxDQUFDLE1BQUEsTUFBTSxDQUFDLE9BQU8sbUNBQUksQ0FBQyxDQUFDLEdBQUcsQ0FBQyxDQUFBLEVBQUEsQ0FBQyxDQUFDO0lBQ3ZHLE1BQU0sbUJBQW1CLEdBQUcsS0FBSyxDQUFDLElBQUksQ0FBQyxDQUFDLElBQUksRUFBRSxFQUFFLENBQzVDLElBQUksQ0FBQyxJQUFJLEtBQUssa0JBQWtCLElBQUksSUFBSSxDQUFDLElBQUksS0FBSyxrQkFBa0IsQ0FBQyxDQUFDO0lBQzFFLE1BQU0sYUFBYSxHQUFHLElBQUksQ0FBQyxvQkFBb0I7UUFDM0MsQ0FBQyxDQUFDLElBQUksR0FBRyxDQUFDLElBQUksQ0FBQyxvQkFBb0IsQ0FBQyxHQUFHLENBQUMsQ0FBQyxNQUFNLEVBQUUsRUFBRSxDQUFDLElBQUksQ0FBQyxLQUFLLENBQUMsTUFBTSxHQUFHLElBQUksQ0FBQyxDQUFDLENBQUMsQ0FBQyxJQUFJLEdBQUcsQ0FBQztRQUN4RixDQUFDLENBQUMsS0FBSyxDQUFDO0lBQ1osT0FBTyxLQUFLLENBQUMsTUFBTSxHQUFHLENBQUM7V0FDaEIsT0FBTyxDQUFDLE1BQU0sR0FBRyxDQUFDO1dBQ2xCLG1CQUFtQjtXQUNuQixhQUFhO1dBQ2IsT0FBTyxDQUFDLE9BQU8sQ0FBQyxNQUFNLElBQUksSUFBSSxDQUFDLFdBQVcsSUFBSSxJQUFJLENBQUMsV0FBVyxLQUFLLFFBQVEsQ0FBQyxDQUFDO0FBQ3hGLENBQUM7QUFFRCxTQUFnQixvQkFBb0IsQ0FBQyxJQUFlO0lBQ2hELE1BQU0sSUFBSSxHQUFHLElBQUksQ0FBQyxVQUFVLENBQUM7SUFDN0IsSUFBSSxDQUFDLElBQUksSUFBSSxJQUFJLEtBQUssTUFBTSxFQUFFLENBQUM7UUFDM0IsT0FBTyxTQUFTLENBQUM7SUFDckIsQ0FBQztJQUNELE1BQU0sZUFBZSxHQUFHLElBQUksQ0FBQyxRQUFRLENBQUMsTUFBTSxDQUFDLENBQUMsS0FBSyxFQUFFLEVBQUUsQ0FBQyxLQUFLLENBQUMsT0FBTyxLQUFLLEtBQUssQ0FBQyxDQUFDO0lBQ2pGLElBQUksZUFBZSxDQUFDLElBQUksQ0FBQyxDQUFDLEtBQUssRUFBRSxFQUFFLENBQUMsS0FBSyxDQUFDLGlCQUFpQixLQUFLLFVBQVUsQ0FBQyxFQUFFLENBQUM7UUFDMUUsT0FBTyxTQUFTLENBQUM7SUFDckIsQ0FBQztJQUNELE1BQU0sbUJBQW1CLEdBQUcsSUFBSSxLQUFLLE1BQU0sSUFBSSxJQUFJLENBQUMsVUFBVSxLQUFLLE1BQU0sQ0FBQztJQUMxRSxJQUFJLENBQUMsbUJBQW1CLEVBQUUsQ0FBQztRQUN2QixPQUFPLElBQUksQ0FBQztJQUNoQixDQUFDO0lBQ0QsTUFBTSxNQUFNLEdBQUcsZUFBZTtTQUN6QixHQUFHLENBQUMsQ0FBQyxLQUFLLEVBQUUsRUFBRSxDQUFDLEtBQUssQ0FBQyxtQkFBbUIsQ0FBQztTQUN6QyxNQUFNLENBQUMsQ0FBQyxLQUFLLEVBQTBELEVBQUUsQ0FBQyxPQUFPLENBQUMsS0FBSyxDQUFDLENBQUMsQ0FBQztJQUMvRixJQUFJLE1BQU0sQ0FBQyxNQUFNLEtBQUssZUFBZSxDQUFDLE1BQU0sSUFBSSxNQUFNLENBQUMsTUFBTSxHQUFHLENBQUMsRUFBRSxDQUFDO1FBQ2hFLE9BQU8sU0FBUyxDQUFDO0lBQ3JCLENBQUM7SUFDRCxNQUFNLE1BQU0sR0FBRyxNQUFNLENBQUMsR0FBRyxDQUFDLENBQUMsS0FBSyxFQUFFLEVBQUUsQ0FBQyxLQUFLLENBQUMsS0FBSyxDQUFDLENBQUM7SUFDbEQsTUFBTSxPQUFPLEdBQUcsTUFBTSxDQUFDLEdBQUcsQ0FBQyxDQUFDLEtBQUssRUFBRSxFQUFFLENBQUMsS0FBSyxDQUFDLE1BQU0sQ0FBQyxDQUFDO0lBQ3BELE1BQU0sWUFBWSxHQUFHLElBQUksQ0FBQyxHQUFHLENBQUMsR0FBRyxNQUFNLENBQUMsR0FBRyxJQUFJLENBQUMsR0FBRyxDQUFDLEdBQUcsTUFBTSxDQUFDLElBQUksQ0FBQyxDQUFDO0lBQ3BFLE1BQU0sYUFBYSxHQUFHLElBQUksQ0FBQyxHQUFHLENBQUMsR0FBRyxPQUFPLENBQUMsR0FBRyxJQUFJLENBQUMsR0FBRyxDQUFDLEdBQUcsT0FBTyxDQUFDLElBQUksQ0FBQyxDQUFDO0lBQ3ZFLE9BQU8sWUFBWSxJQUFJLGFBQWEsQ0FBQyxDQUFDLENBQUMsTUFBTSxDQUFDLENBQUMsQ0FBQyxTQUFTLENBQUM7QUFDOUQsQ0FBQztBQUVELFNBQWdCLFNBQVMsQ0FBQyxJQUFlOztJQUNyQyxJQUFJLE1BQUEsSUFBSSxDQUFDLFVBQVUsMENBQUUsSUFBSSxFQUFFO1FBQUUsT0FBTyxNQUFNLENBQUM7SUFDM0MsSUFBSSxJQUFJLENBQUMsSUFBSSxLQUFLLE1BQU0sRUFBRSxDQUFDO1FBQ3ZCLE9BQU8sT0FBTyxDQUFDO0lBQ25CLENBQUM7SUFDRCxJQUFJLHNCQUFzQixDQUFDLElBQUksQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQztRQUN6QyxPQUFPLFFBQVEsQ0FBQztJQUNwQixDQUFDO0lBQ0QsSUFBSSxvQkFBb0IsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDO1FBQzdCLE9BQU8sUUFBUSxDQUFDO0lBQ3BCLENBQUM7SUFDRCxJQUFJLGVBQWUsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUM7UUFDakMsT0FBTyxNQUFNLENBQUM7SUFDbEIsQ0FBQztJQUNELE9BQU8sUUFBUSxDQUFDO0FBQ3BCLENBQUM7QUFFRCxTQUFnQiw2QkFBNkIsQ0FBQyxJQUFlO0lBQ3pELE9BQU8sSUFBSSxDQUFDLFFBQVEsQ0FBQyxJQUFJLENBQUMsQ0FBQyxLQUFLLEVBQUUsRUFBRSxDQUFDLGlCQUFpQixDQUFDLEtBQUssQ0FBQztXQUN0RCxnQkFBZ0IsQ0FBQyxLQUFLLENBQUM7V0FDdkIsNkJBQTZCLENBQUMsS0FBSyxDQUFDLENBQUMsQ0FBQztBQUNqRCxDQUFDO0FBRUQsK0VBQStFO0FBQy9FLFNBQWdCLG1CQUFtQixDQUFDLElBQWlDO0lBQ2pFLE9BQU8sSUFBSSxDQUFDLFFBQVEsQ0FBQyxJQUFJLENBQUMsQ0FBQyxLQUFLLEVBQUUsRUFBRSxXQUFDLE9BQUEsT0FBTyxDQUFDLE1BQUEsS0FBSyxDQUFDLFVBQVUsMENBQUUsSUFBSSxFQUFFLENBQUMsSUFBSSxtQkFBbUIsQ0FBQyxLQUFLLENBQUMsQ0FBQSxFQUFBLENBQUMsQ0FBQztBQUMxRyxDQUFDO0FBRUQsU0FBZ0IsdUJBQXVCLENBQUMsSUFBZSxFQUFFLE1BQU0sR0FBRyxLQUFLOztJQUNuRSxPQUFPLENBQUMsTUFBTTtXQUNQLENBQUMsQ0FBQSxNQUFBLElBQUksQ0FBQyxVQUFVLDBDQUFFLElBQUksRUFBRSxDQUFBO1dBQ3hCLENBQUMsbUJBQW1CLENBQUMsSUFBSSxDQUFDO1dBQzFCLElBQUksQ0FBQyxJQUFJLEtBQUssTUFBTTtXQUNwQixJQUFBLHFDQUFvQixFQUFDLElBQUksQ0FBQyxJQUFJLENBQUM7V0FDL0IsQ0FBQyw2QkFBNkIsQ0FBQyxJQUFJLENBQUMsQ0FBQztBQUNoRCxDQUFDO0FBRUQsU0FBZ0IsV0FBVyxDQUFDLElBQWUsRUFBRSxNQUFNLEdBQUcsS0FBSzs7SUFDdkQsSUFBSSxDQUFBLE1BQUEsSUFBSSxDQUFDLFVBQVUsMENBQUUsSUFBSSxFQUFFLEtBQUksbUJBQW1CLENBQUMsSUFBSSxDQUFDO1FBQUUsT0FBTyxVQUFVLENBQUM7SUFDNUUsSUFBSSxJQUFJLENBQUMsSUFBSSxLQUFLLE1BQU0sRUFBRSxDQUFDO1FBQ3ZCLHVFQUF1RTtRQUN2RSxvRUFBb0U7UUFDcEUsb0VBQW9FO1FBQ3BFLFdBQVc7UUFDWCxPQUFPLFVBQVUsQ0FBQztJQUN0QixDQUFDO0lBQ0QsSUFBSSxnQkFBZ0IsQ0FBQyxJQUFJLENBQUM7UUFBRSxPQUFPLFFBQVEsQ0FBQztJQUM1QyxJQUFJLGVBQWUsQ0FBQyxJQUFJLENBQUMsSUFBSSxpQkFBaUIsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDO1FBQ25ELE9BQU8sUUFBUSxDQUFDO0lBQ3BCLENBQUM7SUFDRCxJQUFJLHVCQUF1QixDQUFDLElBQUksRUFBRSxNQUFNLENBQUMsRUFBRSxDQUFDO1FBQ3hDLE9BQU8sUUFBUSxDQUFDO0lBQ3BCLENBQUM7SUFDRCxJQUFJLGVBQWUsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUM7UUFDakMsSUFBSSxJQUFJLENBQUMsUUFBUSxDQUFDLE1BQU0sRUFBRSxDQUFDO1lBQ3ZCLE9BQU8sVUFBVSxDQUFDO1FBQ3RCLENBQUM7UUFDRCxPQUFPLGVBQWUsQ0FBQyxJQUFJLENBQUMsSUFBSSxpQkFBaUIsQ0FBQyxJQUFJLENBQUMsSUFBSSxlQUFlLENBQUMsSUFBSSxDQUFDO1lBQzVFLENBQUMsQ0FBQyxRQUFRO1lBQ1YsQ0FBQyxDQUFDLFVBQVUsQ0FBQztJQUNyQixDQUFDO0lBQ0QsSUFBSSxZQUFZLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQztRQUNyQixPQUFPLFFBQVEsQ0FBQztJQUNwQixDQUFDO0lBQ0QsSUFBSSxJQUFJLENBQUMsSUFBSSxLQUFLLFNBQVMsSUFBSSxJQUFJLENBQUMsSUFBSSxLQUFLLFdBQVcsRUFBRSxDQUFDO1FBQ3ZELE9BQU8sZUFBZSxDQUFDLElBQUksQ0FBQyxJQUFJLGlCQUFpQixDQUFDLElBQUksQ0FBQyxJQUFJLGVBQWUsQ0FBQyxJQUFJLENBQUM7WUFDNUUsQ0FBQyxDQUFDLFFBQVE7WUFDVixDQUFDLENBQUMsVUFBVSxDQUFDO0lBQ3JCLENBQUM7SUFDRCxPQUFPLFFBQVEsQ0FBQztBQUNwQixDQUFDO0FBRUQsU0FBZ0IsbUJBQW1CLENBQUMsSUFBaUM7SUFDakUsT0FBTyxJQUFJLENBQUMsUUFBUSxDQUFDLElBQUksQ0FBQyxDQUFDLEtBQUssRUFBRSxFQUFFLENBQUMsS0FBSyxDQUFDLE9BQU8sS0FBSyxLQUFLLElBQUksbUJBQW1CLENBQUMsS0FBSyxDQUFDLENBQUMsQ0FBQztBQUNoRyxDQUFDO0FBRUQsa0dBQWtHO0FBQ2xHLFNBQVMsaUJBQWlCLENBQUMsSUFBZTs7SUFDdEMsTUFBTSxpQkFBaUIsR0FBRyxNQUFBLE1BQUEsSUFBSSxDQUFDLGlCQUFpQiwwQ0FBRSxJQUFJLEdBQUcsV0FBVyxFQUFFLG1DQUFJLEVBQUUsQ0FBQztJQUM3RSxPQUFPLHVCQUF1QixDQUFDLEdBQUcsQ0FBQyxpQkFBaUIsQ0FBQyxDQUFDO0FBQzFELENBQUM7QUFFRCxTQUFTLG9CQUFvQixDQUFDLElBQWU7SUFDekMsSUFBSSxJQUFJLENBQUMsT0FBTyxLQUFLLEtBQUssSUFBSSxJQUFJLENBQUMsT0FBTyxJQUFJLENBQUMsRUFBRSxDQUFDO1FBQzlDLE9BQU8sS0FBSyxDQUFDO0lBQ2pCLENBQUM7SUFDRCxNQUFNLEtBQUssR0FBRyxJQUFJLENBQUMsbUJBQW1CLENBQUM7SUFDdkMsT0FBTyxDQUFDLEtBQUssSUFBSSxDQUFDLEtBQUssQ0FBQyxLQUFLLEdBQUcsQ0FBQyxJQUFJLEtBQUssQ0FBQyxNQUFNLEdBQUcsQ0FBQyxDQUFDLENBQUM7QUFDM0QsQ0FBQztBQUVELFNBQVMscUJBQXFCLENBQUMsSUFBZTtJQUMxQyxNQUFNLElBQUksR0FBRyxJQUFJLENBQUMsSUFBSSxDQUFDLElBQUksRUFBRSxDQUFDO0lBQzlCLE9BQU8sb0JBQW9CLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxXQUFXLEVBQUUsQ0FBQztXQUM1QyxpQkFBaUIsQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDO1dBQzVCLGlCQUFpQixDQUFDLElBQUksQ0FBQztXQUN2QixPQUFPLENBQUMsb0JBQW9CLENBQUMsSUFBSSxDQUFDLENBQUMsQ0FBQztBQUMvQyxDQUFDO0FBRUQ7Ozs7R0FJRztBQUNILFNBQVMsd0JBQXdCLENBQUMsSUFBZTs7SUFDN0MsSUFBSSxNQUFBLElBQUksQ0FBQyxVQUFVLDBDQUFFLElBQUksRUFBRTtRQUFFLE9BQU8sSUFBSSxDQUFDO0lBQ3pDLElBQUksQ0FBQyxvQkFBb0IsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDO1FBQzlCLE9BQU8sS0FBSyxDQUFDO0lBQ2pCLENBQUM7SUFDRCxJQUFJLElBQUksQ0FBQyxJQUFJLEtBQUssTUFBTTtXQUNqQixvQkFBb0IsQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDO1dBQy9CLHFCQUFxQixDQUFDLElBQUksQ0FBQztXQUMzQixlQUFlLENBQUMsSUFBSSxDQUFDO1dBQ3JCLGlCQUFpQixDQUFDLElBQUksQ0FBQyxFQUFFLENBQUM7UUFDN0IsT0FBTyxJQUFJLENBQUM7SUFDaEIsQ0FBQztJQUNELE9BQU8sSUFBSSxDQUFDLFFBQVEsQ0FBQyxJQUFJLENBQUMsd0JBQXdCLENBQUMsQ0FBQztBQUN4RCxDQUFDO0FBRUQsU0FBUyx1QkFBdUIsQ0FBQyxJQUFlO0lBQzVDLElBQUksQ0FBQyxvQkFBb0IsQ0FBQyxJQUFJLENBQUMsSUFBSSxJQUFJLENBQUMsSUFBSSxLQUFLLE1BQU0sRUFBRSxDQUFDO1FBQ3RELE9BQU8sS0FBSyxDQUFDO0lBQ2pCLENBQUM7SUFDRCxNQUFNLGNBQWMsR0FBRyxJQUFJLENBQUMsS0FBSyxDQUFDLElBQUksQ0FBQyxDQUFDLElBQUksRUFBRSxFQUFFLFdBQzVDLE9BQUEsSUFBSSxDQUFDLE9BQU8sS0FBSyxLQUFLLElBQUksQ0FBQyxNQUFBLElBQUksQ0FBQyxPQUFPLG1DQUFJLENBQUMsQ0FBQyxHQUFHLENBQUMsQ0FBQSxFQUFBLENBQUMsQ0FBQztJQUN2RCxNQUFNLGdCQUFnQixHQUFHLElBQUksQ0FBQyxZQUFZLEdBQUcsQ0FBQyxJQUFJLElBQUksQ0FBQyxPQUFPLENBQUMsSUFBSSxDQUFDLENBQUMsTUFBTSxFQUFFLEVBQUUsV0FDM0UsT0FBQSxNQUFNLENBQUMsT0FBTyxLQUFLLEtBQUssSUFBSSxDQUFDLE1BQUEsTUFBTSxDQUFDLE9BQU8sbUNBQUksQ0FBQyxDQUFDLEdBQUcsQ0FBQyxDQUFBLEVBQUEsQ0FBQyxDQUFDO0lBQzNELE1BQU0sZ0JBQWdCLEdBQUcsSUFBSSxDQUFDLE9BQU8sQ0FBQyxJQUFJLENBQUMsQ0FBQyxNQUFNLEVBQUUsRUFBRSxDQUFDLE1BQU0sQ0FBQyxPQUFPLEtBQUssS0FBSyxDQUFDLENBQUM7SUFDakYsSUFBSSxjQUFjLElBQUksZ0JBQWdCLElBQUksZ0JBQWdCLElBQUksWUFBWSxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUM7UUFDL0UsT0FBTyxJQUFJLENBQUM7SUFDaEIsQ0FBQztJQUNELElBQUksQ0FBQyxlQUFlLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDO1FBQ2xDLE9BQU8sSUFBSSxDQUFDO0lBQ2hCLENBQUM7SUFDRCxPQUFPLElBQUksQ0FBQyxRQUFRLENBQUMsSUFBSSxDQUFDLHVCQUF1QixDQUFDLENBQUM7QUFDdkQsQ0FBQztBQUVELFNBQWdCLHdCQUF3QixDQUFDLElBQWUsRUFBRSxNQUFlOztJQUNyRSxJQUFJLE1BQU07WUFDSCxNQUFBLElBQUksQ0FBQyxVQUFVLDBDQUFFLElBQUksRUFBRSxDQUFBO1dBQ3ZCLG1CQUFtQixDQUFDLElBQUksQ0FBQztXQUN6QixDQUFDLGVBQWUsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLElBQUksQ0FBQztXQUMvQixDQUFDLG9CQUFvQixDQUFDLElBQUksQ0FBQyxJQUFJLENBQUM7V0FDaEMsZUFBZSxDQUFDLElBQUksQ0FBQztXQUNyQixpQkFBaUIsQ0FBQyxJQUFJLENBQUM7V0FDdkIsQ0FBQyxJQUFBLHFDQUFvQixFQUFDLElBQUksQ0FBQyxJQUFJLENBQUMsSUFBSSw2QkFBNkIsQ0FBQyxJQUFJLENBQUMsQ0FBQztXQUN4RSxxQkFBcUIsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDO1FBQ2pDLE9BQU8sS0FBSyxDQUFDO0lBQ2pCLENBQUM7SUFDRCx3RUFBd0U7SUFDeEUsd0VBQXdFO0lBQ3hFLHlFQUF5RTtJQUN6RSxvRUFBb0U7SUFDcEUsSUFBSSxJQUFJLENBQUMsUUFBUSxDQUFDLElBQUksQ0FBQyxDQUFDLEtBQUssRUFBRSxFQUFFLENBQUMsS0FBSyxDQUFDLE9BQU8sS0FBSyxLQUFLLENBQUMsRUFBRSxDQUFDO1FBQ3pELE9BQU8sS0FBSyxDQUFDO0lBQ2pCLENBQUM7SUFDRCxNQUFNLGVBQWUsR0FBRyxJQUFJLENBQUMsUUFBUSxDQUFDLE1BQU0sQ0FBQyxvQkFBb0IsQ0FBQyxDQUFDO0lBQ25FLE9BQU8sZUFBZSxDQUFDLE1BQU0sR0FBRyxDQUFDO1dBQzFCLGVBQWUsQ0FBQyxLQUFLLENBQUMsQ0FBQyxLQUFLLEVBQUUsRUFBRSxDQUFDLENBQUMsb0JBQW9CLENBQUMsS0FBSyxDQUFDLElBQUksQ0FBQyxDQUFDO1dBQ25FLENBQUMsZUFBZSxDQUFDLElBQUksQ0FBQyx3QkFBd0IsQ0FBQztXQUMvQyxlQUFlLENBQUMsSUFBSSxDQUFDLHVCQUF1QixDQUFDLENBQUM7QUFDekQsQ0FBQztBQUVELFNBQWdCLGdCQUFnQixDQUFDLElBQWU7O0lBQzVDLE9BQU8sQ0FBQyxDQUFBLE1BQUEsSUFBSSxDQUFDLFVBQVUsMENBQUUsSUFBSSxFQUFFLENBQUEsSUFBSSxDQUFDLG1CQUFtQixDQUFDLElBQUksQ0FBQyxJQUFJLE9BQU8sQ0FBQyxJQUFBLDBCQUFnQixFQUFDLElBQUksQ0FBQyxDQUFDLENBQUM7QUFDckcsQ0FBQztBQUVELFNBQVMsVUFBVSxDQUNmLElBQWUsRUFDZix5QkFBa0MsRUFDbEMsa0JBQTJCLEVBQzNCLG9CQUE2QixFQUM3QixNQUFlOztJQUVmLE1BQU0sUUFBUSxHQUFHLElBQUksQ0FBQyxPQUFPO1FBQ3pCLENBQUMsQ0FBQyxTQUFTO1FBQ1gsQ0FBQyxDQUFDLHdDQUF3QyxDQUFDO0lBQy9DLE1BQU0sWUFBWSxHQUFHLENBQUMsT0FBZ0IsRUFBc0IsRUFBRSxDQUMxRCxDQUFDLFFBQVEsRUFBRSxPQUFPLENBQUMsQ0FBQyxNQUFNLENBQUMsQ0FBQyxJQUFJLEVBQWtCLEVBQUUsQ0FBQyxPQUFPLENBQUMsSUFBSSxDQUFDLENBQUMsQ0FBQyxJQUFJLENBQUMsR0FBRyxDQUFDLElBQUksU0FBUyxDQUFDO0lBQy9GLElBQUksTUFBQSxJQUFJLENBQUMsVUFBVSwwQ0FBRSxJQUFJLEVBQUUsRUFBRSxDQUFDO1FBQzFCLE9BQU8sWUFBWSxDQUFDLGVBQWUsSUFBSSxDQUFDLFVBQVUsS0FBSyxJQUFBLG9DQUFtQixFQUFDLElBQUksQ0FBQyxVQUFVLENBQUMsQ0FBQyxDQUFDLENBQUMsY0FBYyxDQUFDLENBQUMsQ0FBQyxzQkFBc0IsaUJBQWlCLENBQUMsQ0FBQztJQUM1SixDQUFDO0lBQ0QsSUFBSSxtQkFBbUIsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDO1FBQzVCLE9BQU8sWUFBWSxDQUFDLG9DQUFvQyxDQUFDLENBQUM7SUFDOUQsQ0FBQztJQUNELElBQUksQ0FBQyxJQUFJLENBQUMsbUJBQW1CLEVBQUUsQ0FBQztRQUM1QixPQUFPLFlBQVksQ0FBQyxrQkFBa0IsQ0FBQyxDQUFDO0lBQzVDLENBQUM7SUFDRCxJQUFJLGdCQUFnQixDQUFDLElBQUksQ0FBQyxFQUFFLENBQUM7UUFDekIsT0FBTyxZQUFZLENBQUMsQ0FBQyxpQkFBaUIsQ0FBQyxJQUFJLENBQUM7WUFDeEMsQ0FBQyxDQUFDLDhCQUE4QjtZQUNoQyxDQUFDLENBQUMsY0FBYyxDQUFDO2NBQ2Ysa0RBQWtELENBQUMsQ0FBQztJQUM5RCxDQUFDO0lBQ0QsSUFBSSx5QkFBeUIsRUFBRSxDQUFDO1FBQzVCLE9BQU8sWUFBWSxDQUFDLHdEQUF3RCxDQUFDLENBQUM7SUFDbEYsQ0FBQztJQUNELElBQUksaUJBQWlCLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQztRQUMxQixPQUFPLFlBQVksQ0FBQyxJQUFBLDBCQUFnQixFQUFDLElBQUksQ0FBQztZQUN0QyxDQUFDLENBQUMseURBQXlEO1lBQzNELENBQUMsQ0FBQyx5REFBeUQsQ0FBQyxDQUFDO0lBQ3JFLENBQUM7SUFDRCxJQUFJLENBQUMsTUFBTSxJQUFJLElBQUksQ0FBQyxJQUFJLEtBQUssTUFBTSxJQUFJLElBQUEscUNBQW9CLEVBQUMsSUFBSSxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUM7UUFDckUsSUFBSSxnQkFBZ0IsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDO1lBQ3pCLE9BQU8sWUFBWSxDQUFDLHlCQUF5QixDQUFDLENBQUM7UUFDbkQsQ0FBQztRQUNELElBQUksNkJBQTZCLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQztZQUN0QyxPQUFPLFlBQVksQ0FBQyxpQ0FBaUMsQ0FBQyxDQUFDO1FBQzNELENBQUM7UUFDRCxJQUFJLG9CQUFvQixFQUFFLENBQUM7WUFDdkIsT0FBTyxZQUFZLENBQUMsOENBQThDLENBQUMsQ0FBQztRQUN4RSxDQUFDO0lBQ0wsQ0FBQztJQUNELElBQUksSUFBSSxDQUFDLFNBQVMsSUFBSSxDQUFDLENBQUMsUUFBUSxFQUFFLGNBQWMsQ0FBQyxDQUFDLFFBQVEsQ0FBQyxJQUFJLENBQUMsU0FBUyxDQUFDLEVBQUUsQ0FBQztRQUN6RSxPQUFPLFlBQVksQ0FBQyxRQUFRLElBQUksQ0FBQyxTQUFTLFFBQVEsQ0FBQyxDQUFDO0lBQ3hELENBQUM7SUFDRCxJQUFJLGtCQUFrQixFQUFFLENBQUM7UUFDckIsT0FBTyxZQUFZLENBQUMscURBQXFELENBQUMsQ0FBQztJQUMvRSxDQUFDO0lBQ0QsSUFBSSxlQUFlLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxJQUFJLENBQUMsSUFBSSxJQUFJLENBQUMsUUFBUSxDQUFDLE1BQU07V0FDbkQsQ0FBQyxlQUFlLENBQUMsSUFBSSxDQUFDLElBQUksaUJBQWlCLENBQUMsSUFBSSxDQUFDLElBQUksZUFBZSxDQUFDLElBQUksQ0FBQyxDQUFDLEVBQUUsQ0FBQztRQUNqRixPQUFPLFlBQVksQ0FBQyx5QkFBeUIsQ0FBQyxDQUFDO0lBQ25ELENBQUM7SUFDRCxPQUFPLFlBQVksRUFBRSxDQUFDO0FBQzFCLENBQUM7QUFFRCxTQUFTLE1BQU0sQ0FBQyxJQUFlLEVBQUUsTUFBZTs7SUFDNUMsTUFBTSxLQUFLLEdBQUcsSUFBSSxDQUFDLG1CQUFtQixDQUFDO0lBQ3ZDLE1BQU0sY0FBYyxHQUFHLE9BQU8sQ0FBQyxNQUFBLElBQUksQ0FBQyxVQUFVLDBDQUFFLElBQUksRUFBRSxDQUFDLElBQUksbUJBQW1CLENBQUMsSUFBSSxDQUFDLENBQUM7SUFDckYsTUFBTSxhQUFhLEdBQUcsY0FBYyxDQUFDLENBQUMsQ0FBQyxTQUFTLENBQUMsQ0FBQyxDQUFDLElBQUEsMEJBQWdCLEVBQUMsSUFBSSxDQUFDLENBQUM7SUFDMUUsTUFBTSxjQUFjLEdBQUcsV0FBVyxDQUFDLElBQUksRUFBRSxNQUFNLENBQUMsQ0FBQztJQUNqRCxNQUFNLHlCQUF5QixHQUFHLGNBQWMsS0FBSyxRQUFRO1dBQ3RELENBQUMsY0FBYztXQUNmLElBQUksQ0FBQyxJQUFJLEtBQUssTUFBTTtXQUNwQixDQUFDLGFBQWE7V0FDZCxlQUFlLENBQUMsSUFBSSxDQUFDLENBQUM7SUFDN0IsTUFBTSxrQkFBa0IsR0FBRyx3QkFBd0IsQ0FBQyxJQUFJLEVBQUUsTUFBTSxDQUFDLENBQUM7SUFDbEUsTUFBTSxvQkFBb0IsR0FBRyx1QkFBdUIsQ0FBQyxJQUFJLEVBQUUsTUFBTSxDQUFDLENBQUM7SUFDbkUsTUFBTSxhQUFhLEdBQUcsY0FBYyxLQUFLLFFBQVE7V0FDMUMsQ0FBQyxjQUFjO1dBQ2YsQ0FBQyxPQUFPLENBQUMsYUFBYSxDQUFDLElBQUkseUJBQXlCLElBQUksaUJBQWlCLENBQUMsSUFBSSxDQUFDLElBQUksa0JBQWtCLElBQUksb0JBQW9CLENBQUMsQ0FBQztJQUN0SSxPQUFPO1FBQ0gsRUFBRSxFQUFFLElBQUksQ0FBQyxFQUFFO1FBQ1gsSUFBSSxFQUFFLElBQUksQ0FBQyxJQUFJO1FBQ2YsSUFBSSxFQUFFLElBQUksQ0FBQyxJQUFJO1FBQ2YsT0FBTyxFQUFFLElBQUksQ0FBQyxPQUFPO1FBQ3JCLEtBQUssRUFBRSxNQUFBLEtBQUssYUFBTCxLQUFLLHVCQUFMLEtBQUssQ0FBRSxLQUFLLG1DQUFJLENBQUM7UUFDeEIsTUFBTSxFQUFFLE1BQUEsS0FBSyxhQUFMLEtBQUssdUJBQUwsS0FBSyxDQUFFLE1BQU0sbUNBQUksQ0FBQztRQUMxQixNQUFNLEVBQUUsYUFBYSxDQUFDLENBQUMsQ0FBQyxRQUFRLENBQUMsQ0FBQyxDQUFDLGNBQWM7UUFDakQsSUFBSSxFQUFFLFNBQVMsQ0FBQyxJQUFJLENBQUM7UUFDckIsYUFBYTtRQUNiLGNBQWMsRUFBRSxPQUFPLENBQUMsYUFBYSxDQUFDO1FBQ3RDLFNBQVMsRUFBRSxhQUFhLGFBQWIsYUFBYSx1QkFBYixhQUFhLENBQUUsSUFBSTtRQUM5QixNQUFNLEVBQUUsQ0FBQSxNQUFBLElBQUksQ0FBQyxVQUFVLDBDQUFFLElBQUksRUFBRSxFQUFDLENBQUMsQ0FBQyxrQkFBa0IsQ0FBQyxDQUFDLENBQUMsU0FBUztRQUNoRSxPQUFPLEVBQUUsVUFBVSxDQUFDLElBQUksRUFBRSx5QkFBeUIsRUFBRSxrQkFBa0IsRUFBRSxvQkFBb0IsRUFBRSxNQUFNLENBQUM7UUFDdEcsUUFBUSxFQUFFLElBQUksQ0FBQyxRQUFRLENBQUMsR0FBRyxDQUFDLENBQUMsS0FBSyxFQUFFLEVBQUUsQ0FBQyxNQUFNLENBQUMsS0FBSyxFQUFFLEtBQUssQ0FBQyxDQUFDO0tBQy9ELENBQUM7QUFDTixDQUFDO0FBRUQsU0FBZ0IsV0FBVyxDQUFDLEtBQWtCO0lBQzFDLE9BQU8sS0FBSyxDQUFDLEdBQUcsQ0FBQyxDQUFDLElBQUksRUFBRSxFQUFFLENBQUMsTUFBTSxDQUFDLElBQUksRUFBRSxJQUFJLENBQUMsQ0FBQyxDQUFDO0FBQ25ELENBQUMiLCJzb3VyY2VzQ29udGVudCI6WyJpbXBvcnQgdHlwZSB7IEZpZ21hTm9kZSwgSW1wb3J0QWN0aW9uLCBOb2RlS2luZCwgVHJlZU5vZGVEdG8gfSBmcm9tICcuLi90eXBlcyc7XHJcbmltcG9ydCB7IGFuYWx5emVTbGljZUdyaWQgfSBmcm9tICcuL3NsaWNpbmcnO1xyXG5pbXBvcnQgeyBpc01lcmdlZFJlc291cmNlTmFtZSwgcHJlZmFiVXNlc0ZpZ21hU2l6ZSB9IGZyb20gJy4uL2ltcG9ydC1hY3Rpb25zJztcclxuXHJcbmNvbnN0IENPTlRBSU5FUl9UWVBFUyA9IG5ldyBTZXQoW1xyXG4gICAgJ0RPQ1VNRU5UJyxcclxuICAgICdDQU5WQVMnLFxyXG4gICAgJ0ZSQU1FJyxcclxuICAgICdHUk9VUCcsXHJcbiAgICAnU0VDVElPTicsXHJcbiAgICAnQ09NUE9ORU5UJyxcclxuICAgICdDT01QT05FTlRfU0VUJyxcclxuICAgICdJTlNUQU5DRScsXHJcbl0pO1xyXG5cclxuY29uc3QgVkVDVE9SX1RZUEVTID0gbmV3IFNldChbXHJcbiAgICAnVkVDVE9SJyxcclxuICAgICdCT09MRUFOX09QRVJBVElPTicsXHJcbiAgICAnU1RBUicsXHJcbiAgICAnTElORScsXHJcbiAgICAnUkVHVUxBUl9QT0xZR09OJyxcclxuICAgIC8vIEZpZ21hIHJlcHJlc2VudHMgYmFzaWMgc2hhcGUgbGF5ZXJzIGFzIHZlY3RvciBnZW9tZXRyeSB0b28uIEtlZXBpbmdcclxuICAgIC8vIHRoZW0gaW4gdGhlIHJhc3RlciBwYXRoIHByZXZlbnRzIGNjLkdyYXBoaWNzIGZyb20gYXBwcm94aW1hdGluZyB0aGVtLlxyXG4gICAgJ1JFQ1RBTkdMRScsXHJcbiAgICAnRUxMSVBTRScsXHJcbl0pO1xyXG5cclxuY29uc3QgU0xJQ0VfUkVDVEFOR0xFX05BTUUgPSAvXlJlY3RhbmdsZSg/OltcXHNfLV0qXFxkKyk/JC9pO1xyXG5jb25zdCBTVFJVQ1RVUkVEX05PREVfTkFNRSA9IC9eW0EtWmEtel1bQS1aYS16MC05XSooPzpfW0EtWmEtejAtOV0rKSskLztcclxuY29uc3QgU0VNQU5USUNfTk9ERV9OQU1FID0gL14oPzpwYW5lbHxsaXN0fGxheW91dHxidG58YnV0dG9ufGltZ3xpbWFnZXxpY29ufGJnfHNwcml0ZXx0eHR8dGV4dHxsYWJlbClfW1xccHtMfVxccHtOfV0rKD86X1tcXHB7TH1cXHB7Tn1dKykqJC9pdTtcclxuY29uc3QgUlVOVElNRV9ST0xFX05BTUUgPSAvXig/OnBhbmVsfGxpc3R8bGF5b3V0fGJ0bnxidXR0b258dHh0fHRleHR8bGFiZWwpX1tcXHB7TH1cXHB7Tn1dKyg/Ol9bXFxwe0x9XFxwe059XSspKiQvaXU7XHJcbmNvbnN0IEVYQUNUX1NFTUFOVElDX05BTUVTID0gbmV3IFNldChbJ3ZpZXcnLCAnY29udGVudCddKTtcclxuY29uc3QgRklHTUFfU0NST0xMX0RJUkVDVElPTlMgPSBuZXcgU2V0KFtcclxuICAgICdIT1JJWk9OVEFMX1NDUk9MTElORycsXHJcbiAgICAnVkVSVElDQUxfU0NST0xMSU5HJyxcclxuICAgICdIT1JJWk9OVEFMX0FORF9WRVJUSUNBTF9TQ1JPTExJTkcnLFxyXG4gICAgJ0hPUklaT05UQUwnLFxyXG4gICAgJ1ZFUlRJQ0FMJyxcclxuICAgICdCT1RIJyxcclxuXSk7XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gaXNWZWN0b3JOb2RlKG5vZGU6IFBpY2s8RmlnbWFOb2RlLCAndHlwZSc+KTogYm9vbGVhbiB7XHJcbiAgICByZXR1cm4gVkVDVE9SX1RZUEVTLmhhcyhub2RlLnR5cGUpO1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gaXNTdHJ1Y3R1cmVkTm9kZU5hbWUobmFtZTogc3RyaW5nKTogYm9vbGVhbiB7XHJcbiAgICBpZiAobmFtZSAhPT0gbmFtZS50cmltKCkpIHtcclxuICAgICAgICByZXR1cm4gZmFsc2U7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gRVhBQ1RfU0VNQU5USUNfTkFNRVMuaGFzKG5hbWUudG9Mb3dlckNhc2UoKSlcclxuICAgICAgICB8fCBTVFJVQ1RVUkVEX05PREVfTkFNRS50ZXN0KG5hbWUpXHJcbiAgICAgICAgfHwgU0VNQU5USUNfTk9ERV9OQU1FLnRlc3QobmFtZSk7XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBpc05hbWVkU2xpY2VHcm91cChub2RlOiBGaWdtYU5vZGUpOiBib29sZWFuIHtcclxuICAgIHJldHVybiAobm9kZS5jaGlsZHJlbi5sZW5ndGggPT09IDMgfHwgbm9kZS5jaGlsZHJlbi5sZW5ndGggPT09IDkpXHJcbiAgICAgICAgJiYgbm9kZS5jaGlsZHJlbi5ldmVyeSgoY2hpbGQpID0+IFNMSUNFX1JFQ1RBTkdMRV9OQU1FLnRlc3QoY2hpbGQubmFtZS50cmltKCkpKTtcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIGhhc01hbnVhbEV4cG9ydChub2RlOiBQaWNrPEZpZ21hTm9kZSwgJ2hhc0V4cG9ydFNldHRpbmdzJz4pOiBib29sZWFuIHtcclxuICAgIHJldHVybiBub2RlLmhhc0V4cG9ydFNldHRpbmdzO1xyXG59XHJcblxyXG5mdW5jdGlvbiBoYXNWaXNpYmxlSW1hZ2Uobm9kZTogRmlnbWFOb2RlKTogYm9vbGVhbiB7XHJcbiAgICByZXR1cm4gbm9kZS5maWxscy5zb21lKChmaWxsKSA9PiBmaWxsLnZpc2libGUgIT09IGZhbHNlXHJcbiAgICAgICAgJiYgKGZpbGwudHlwZSA9PT0gJ0lNQUdFJyB8fCBmaWxsLnR5cGUgPT09ICdQQVRURVJOJykpO1xyXG59XHJcblxyXG5leHBvcnQgaW50ZXJmYWNlIFRpbGVkUGFpbnRTb3VyY2Uge1xyXG4gICAga2luZDogJ2ltYWdlLXJlZicgfCAnc291cmNlLW5vZGUnO1xyXG4gICAgaWQ6IHN0cmluZztcclxuICAgIHNjYWxlOiBudW1iZXI7XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiB0aWxlZFBhaW50U291cmNlKG5vZGU6IFBpY2s8RmlnbWFOb2RlLCAnZmlsbHMnPik6IFRpbGVkUGFpbnRTb3VyY2UgfCB1bmRlZmluZWQge1xyXG4gICAgZm9yIChjb25zdCBmaWxsIG9mIG5vZGUuZmlsbHMpIHtcclxuICAgICAgICBpZiAoZmlsbC52aXNpYmxlID09PSBmYWxzZSB8fCAoZmlsbC5vcGFjaXR5ID8/IDEpIDw9IDApIHtcclxuICAgICAgICAgICAgY29udGludWU7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IHNjYWxlID0gdHlwZW9mIGZpbGwuc2NhbGluZ0ZhY3RvciA9PT0gJ251bWJlcidcclxuICAgICAgICAgICAgJiYgTnVtYmVyLmlzRmluaXRlKGZpbGwuc2NhbGluZ0ZhY3RvcilcclxuICAgICAgICAgICAgJiYgZmlsbC5zY2FsaW5nRmFjdG9yID4gMFxyXG4gICAgICAgICAgICA/IGZpbGwuc2NhbGluZ0ZhY3RvclxyXG4gICAgICAgICAgICA6IDE7XHJcbiAgICAgICAgaWYgKGZpbGwudHlwZSA9PT0gJ1BBVFRFUk4nICYmIGZpbGwuc291cmNlTm9kZUlkKSB7XHJcbiAgICAgICAgICAgIHJldHVybiB7IGtpbmQ6ICdzb3VyY2Utbm9kZScsIGlkOiBmaWxsLnNvdXJjZU5vZGVJZCwgc2NhbGUgfTtcclxuICAgICAgICB9XHJcbiAgICAgICAgaWYgKGZpbGwudHlwZSA9PT0gJ0lNQUdFJ1xyXG4gICAgICAgICAgICAmJiBmaWxsLnNjYWxlTW9kZT8udG9VcHBlckNhc2UoKSA9PT0gJ1RJTEUnXHJcbiAgICAgICAgICAgICYmIGZpbGwuaW1hZ2VSZWYpIHtcclxuICAgICAgICAgICAgcmV0dXJuIHsga2luZDogJ2ltYWdlLXJlZicsIGlkOiBmaWxsLmltYWdlUmVmLCBzY2FsZSB9O1xyXG4gICAgICAgIH1cclxuICAgIH1cclxuICAgIHJldHVybiB1bmRlZmluZWQ7XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBoYXNUaWxlZEltYWdlRmlsbChub2RlOiBQaWNrPEZpZ21hTm9kZSwgJ2ZpbGxzJz4pOiBib29sZWFuIHtcclxuICAgIHJldHVybiBCb29sZWFuKHRpbGVkUGFpbnRTb3VyY2Uobm9kZSkpO1xyXG59XHJcblxyXG5jb25zdCBSQVdfSU1BR0VfQ09OVEFJTkVSX1RZUEVTID0gbmV3IFNldChbXHJcbiAgICAnRlJBTUUnLFxyXG4gICAgJ0dST1VQJyxcclxuICAgICdDT01QT05FTlQnLFxyXG4gICAgJ0lOU1RBTkNFJyxcclxuXSk7XHJcblxyXG5mdW5jdGlvbiBoYXNWaXNpYmxlU3Ryb2tlT3JFZmZlY3Qobm9kZTogRmlnbWFOb2RlKTogYm9vbGVhbiB7XHJcbiAgICByZXR1cm4gKG5vZGUuc3Ryb2tlV2VpZ2h0ID4gMCAmJiBub2RlLnN0cm9rZXMuc29tZSgoc3Ryb2tlKSA9PlxyXG4gICAgICAgIHN0cm9rZS52aXNpYmxlICE9PSBmYWxzZSAmJiAoc3Ryb2tlLm9wYWNpdHkgPz8gMSkgPiAwKSlcclxuICAgICAgICB8fCBub2RlLmVmZmVjdHMuc29tZSgoZWZmZWN0KSA9PiBlZmZlY3QudmlzaWJsZSAhPT0gZmFsc2UpO1xyXG59XHJcblxyXG5mdW5jdGlvbiBmcmFtZXNNYXRjaChsZWZ0OiBGaWdtYU5vZGUsIHJpZ2h0OiBGaWdtYU5vZGUpOiBib29sZWFuIHtcclxuICAgIGNvbnN0IGEgPSBsZWZ0LmFic29sdXRlQm91bmRpbmdCb3g7XHJcbiAgICBjb25zdCBiID0gcmlnaHQuYWJzb2x1dGVCb3VuZGluZ0JveDtcclxuICAgIGlmICghYSB8fCAhYikgcmV0dXJuIGZhbHNlO1xyXG4gICAgY29uc3QgZXBzaWxvbiA9IDAuNTtcclxuICAgIHJldHVybiBNYXRoLmFicyhhLnggLSBiLngpIDw9IGVwc2lsb25cclxuICAgICAgICAmJiBNYXRoLmFicyhhLnkgLSBiLnkpIDw9IGVwc2lsb25cclxuICAgICAgICAmJiBNYXRoLmFicyhhLndpZHRoIC0gYi53aWR0aCkgPD0gZXBzaWxvblxyXG4gICAgICAgICYmIE1hdGguYWJzKGEuaGVpZ2h0IC0gYi5oZWlnaHQpIDw9IGVwc2lsb247XHJcbn1cclxuXHJcbi8qKlxyXG4gKiBSZXR1cm5zIHRoZSBvcmlnaW5hbCBJTUFHRSBwYWludCBmb3IgYSB2aXN1YWxseSBwbGFpbiBpbWFnZSBub2RlL3N1YnRyZWUuXHJcbiAqIFRoaXMgaXMgdXNlZCBmb3IgZWZmZWN0aXZlbHktaGlkZGVuIGxheWVycyBiZWNhdXNlIEZpZ21hJ3MgcmVuZGVyZWQtaW1hZ2VcclxuICogZW5kcG9pbnQgcHJvZHVjZXMgYSB0cmFuc3BhcmVudCBQTkcgd2hlbiBhbnkgYW5jZXN0b3IgaXMgaGlkZGVuLiBEb3dubG9hZGluZ1xyXG4gKiB0aGUgc291cmNlIElNQUdFIHBhaW50IGlzIHZpc2liaWxpdHktaW5kZXBlbmRlbnQgYW5kIHByZXNlcnZlcyBpdHMgcGl4ZWxzLlxyXG4gKi9cclxuZXhwb3J0IGZ1bmN0aW9uIHBsYWluSW1hZ2VTb3VyY2VSZWYobm9kZTogRmlnbWFOb2RlKTogc3RyaW5nIHwgdW5kZWZpbmVkIHtcclxuICAgIGNvbnN0IHRyYW5zZm9ybSA9IG5vZGUucmVsYXRpdmVUcmFuc2Zvcm07XHJcbiAgICBpZiAoTWF0aC5hYnMobm9kZS5yb3RhdGlvbikgPiAwLjAwMDEgfHwgbm9kZS5jbGlwc0NvbnRlbnRcclxuICAgICAgICB8fCAobm9kZS5ibGVuZE1vZGUgJiYgIVsnTk9STUFMJywgJ1BBU1NfVEhST1VHSCddLmluY2x1ZGVzKG5vZGUuYmxlbmRNb2RlKSlcclxuICAgICAgICB8fCAodHJhbnNmb3JtICYmICh0cmFuc2Zvcm0ubGVuZ3RoICE9PSAyXHJcbiAgICAgICAgICAgIHx8ICFbdHJhbnNmb3JtWzBdPy5bMF0sIHRyYW5zZm9ybVswXT8uWzFdLCB0cmFuc2Zvcm1bMV0/LlswXSwgdHJhbnNmb3JtWzFdPy5bMV1dLmV2ZXJ5KE51bWJlci5pc0Zpbml0ZSlcclxuICAgICAgICAgICAgfHwgTWF0aC5hYnModHJhbnNmb3JtWzBdPy5bMF0gLSAxKSA+IDAuMDAwMSB8fCBNYXRoLmFicyh0cmFuc2Zvcm1bMF0/LlsxXSkgPiAwLjAwMDFcclxuICAgICAgICAgICAgfHwgTWF0aC5hYnModHJhbnNmb3JtWzFdPy5bMF0pID4gMC4wMDAxIHx8IE1hdGguYWJzKHRyYW5zZm9ybVsxXT8uWzFdIC0gMSkgPiAwLjAwMDEpKVxyXG4gICAgICAgIHx8IFtub2RlLmNvcm5lclJhZGl1cyA/PyAwLCAuLi4obm9kZS5yZWN0YW5nbGVDb3JuZXJSYWRpaSA/PyBbXSldLnNvbWUoKHJhZGl1cykgPT4gcmFkaXVzID4gMCkpIHtcclxuICAgICAgICByZXR1cm4gdW5kZWZpbmVkO1xyXG4gICAgfVxyXG4gICAgY29uc3QgdmlzaWJsZUZpbGxzID0gbm9kZS5maWxscy5maWx0ZXIoKGZpbGwpID0+XHJcbiAgICAgICAgZmlsbC52aXNpYmxlICE9PSBmYWxzZSAmJiAoZmlsbC5vcGFjaXR5ID8/IDEpID4gMCk7XHJcbiAgICBjb25zdCBub093blZpc3VhbCA9IHZpc2libGVGaWxscy5sZW5ndGggPT09IDAgJiYgIWhhc1Zpc2libGVTdHJva2VPckVmZmVjdChub2RlKTtcclxuXHJcbiAgICBpZiAobm9kZS50eXBlID09PSAnUkVDVEFOR0xFJyAmJiBub2RlLmNoaWxkcmVuLmxlbmd0aCA9PT0gMCkge1xyXG4gICAgICAgIGlmICh2aXNpYmxlRmlsbHMubGVuZ3RoICE9PSAxIHx8IGhhc1Zpc2libGVTdHJva2VPckVmZmVjdChub2RlKSkgcmV0dXJuIHVuZGVmaW5lZDtcclxuICAgICAgICBjb25zdCBmaWxsID0gdmlzaWJsZUZpbGxzWzBdO1xyXG4gICAgICAgIGNvbnN0IG1vZGUgPSBmaWxsLnNjYWxlTW9kZT8udG9VcHBlckNhc2UoKSA/PyAnRklMTCc7XHJcbiAgICAgICAgY29uc3QgcmFkaWkgPSBub2RlLnJlY3RhbmdsZUNvcm5lclJhZGlpXHJcbiAgICAgICAgICAgID8/IFtub2RlLmNvcm5lclJhZGl1cyA/PyAwLCBub2RlLmNvcm5lclJhZGl1cyA/PyAwLCBub2RlLmNvcm5lclJhZGl1cyA/PyAwLCBub2RlLmNvcm5lclJhZGl1cyA/PyAwXTtcclxuICAgICAgICByZXR1cm4gZmlsbC50eXBlID09PSAnSU1BR0UnXHJcbiAgICAgICAgICAgICYmIEJvb2xlYW4oZmlsbC5pbWFnZVJlZilcclxuICAgICAgICAgICAgJiYgWydGSUxMJywgJ0ZJVCddLmluY2x1ZGVzKG1vZGUpXHJcbiAgICAgICAgICAgICYmIGZpbGwuaW1hZ2VUcmFuc2Zvcm0gPT09IHVuZGVmaW5lZFxyXG4gICAgICAgICAgICAmJiAoIWZpbGwuZmlsdGVycyB8fCBPYmplY3QudmFsdWVzKGZpbGwuZmlsdGVycykuZXZlcnkoKHZhbHVlKSA9PiB2YWx1ZSA9PT0gMCkpXHJcbiAgICAgICAgICAgICYmIChmaWxsLm9wYWNpdHkgPz8gMSkgPT09IDFcclxuICAgICAgICAgICAgJiYgTWF0aC5hYnMoZmlsbC5yb3RhdGlvbiA/PyAwKSA8PSAxZS02XHJcbiAgICAgICAgICAgICYmICghZmlsbC5ibGVuZE1vZGUgfHwgWydOT1JNQUwnLCAnUEFTU19USFJPVUdIJ10uaW5jbHVkZXMoZmlsbC5ibGVuZE1vZGUpKVxyXG4gICAgICAgICAgICAmJiByYWRpaS5ldmVyeSgocmFkaXVzKSA9PiByYWRpdXMgPD0gMWUtNilcclxuICAgICAgICAgICAgPyBmaWxsLmltYWdlUmVmXHJcbiAgICAgICAgICAgIDogdW5kZWZpbmVkO1xyXG4gICAgfVxyXG5cclxuICAgIGlmICghUkFXX0lNQUdFX0NPTlRBSU5FUl9UWVBFUy5oYXMobm9kZS50eXBlKVxyXG4gICAgICAgIHx8IG5vZGUuY2hpbGRyZW4ubGVuZ3RoICE9PSAxXHJcbiAgICAgICAgfHwgIW5vT3duVmlzdWFsXHJcbiAgICAgICAgfHwgbm9kZS5vcGFjaXR5IDwgMC45OTkpIHtcclxuICAgICAgICByZXR1cm4gdW5kZWZpbmVkO1xyXG4gICAgfVxyXG4gICAgY29uc3QgY2hpbGQgPSBub2RlLmNoaWxkcmVuWzBdO1xyXG4gICAgcmV0dXJuIGNoaWxkLnZpc2libGUgIT09IGZhbHNlICYmICFjaGlsZC5pc01hc2sgJiYgZnJhbWVzTWF0Y2gobm9kZSwgY2hpbGQpXHJcbiAgICAgICAgPyBwbGFpbkltYWdlU291cmNlUmVmKGNoaWxkKSA6IHVuZGVmaW5lZDtcclxufVxyXG5cclxuLyoqXHJcbiAqIEEgbmF0aXZlIHRpbGVkIFNwcml0ZSByZXByZXNlbnRzIGV4YWN0bHkgb25lIHBhaW50LiBMYXllcnMgd2l0aCBhZGRpdGlvbmFsXHJcbiAqIHZpc3VhbHMgb3IgZGVzY2VuZGFudHMgbXVzdCBzdGF5IG9uIHRoZSB3aG9sZS1ub2RlIHJhc3RlciBwYXRoLlxyXG4gKi9cclxuZXhwb3J0IGZ1bmN0aW9uIG5hdGl2ZVRpbGVkUGFpbnRTb3VyY2Uobm9kZTogRmlnbWFOb2RlKTogVGlsZWRQYWludFNvdXJjZSB8IHVuZGVmaW5lZCB7XHJcbiAgICBjb25zdCBzb3VyY2UgPSB0aWxlZFBhaW50U291cmNlKG5vZGUpO1xyXG4gICAgaWYgKCFzb3VyY2UgfHwgbm9kZS5oYXNFeHBvcnRTZXR0aW5ncyB8fCBub2RlLmNoaWxkcmVuLmxlbmd0aCA+IDApIHtcclxuICAgICAgICByZXR1cm4gdW5kZWZpbmVkO1xyXG4gICAgfVxyXG4gICAgaWYgKG5vZGUudHlwZSAhPT0gJ0VMTElQU0UnICYmIG5vZGUudHlwZSAhPT0gJ1JFQ1RBTkdMRScpIHtcclxuICAgICAgICByZXR1cm4gdW5kZWZpbmVkO1xyXG4gICAgfVxyXG4gICAgaWYgKG5vZGUudHlwZSA9PT0gJ0VMTElQU0UnICYmIG5vZGUuYXJjRGF0YSkge1xyXG4gICAgICAgIGNvbnN0IHN3ZWVwID0gTWF0aC5hYnMobm9kZS5hcmNEYXRhLmVuZGluZ0FuZ2xlIC0gbm9kZS5hcmNEYXRhLnN0YXJ0aW5nQW5nbGUpO1xyXG4gICAgICAgIGlmIChub2RlLmFyY0RhdGEuaW5uZXJSYWRpdXMgPiAxZS02IHx8IHN3ZWVwIDwgTWF0aC5QSSAqIDIgLSAxZS02KSB7XHJcbiAgICAgICAgICAgIHJldHVybiB1bmRlZmluZWQ7XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG4gICAgaWYgKG5vZGUudHlwZSA9PT0gJ1JFQ1RBTkdMRScpIHtcclxuICAgICAgICBjb25zdCByYWRpaSA9IG5vZGUucmVjdGFuZ2xlQ29ybmVyUmFkaWlcclxuICAgICAgICAgICAgPz8gW1xyXG4gICAgICAgICAgICAgICAgbm9kZS5jb3JuZXJSYWRpdXMgPz8gMCxcclxuICAgICAgICAgICAgICAgIG5vZGUuY29ybmVyUmFkaXVzID8/IDAsXHJcbiAgICAgICAgICAgICAgICBub2RlLmNvcm5lclJhZGl1cyA/PyAwLFxyXG4gICAgICAgICAgICAgICAgbm9kZS5jb3JuZXJSYWRpdXMgPz8gMCxcclxuICAgICAgICAgICAgXTtcclxuICAgICAgICBpZiAocmFkaWkuc29tZSgocmFkaXVzKSA9PiByYWRpdXMgPiAxZS02KSkge1xyXG4gICAgICAgICAgICByZXR1cm4gdW5kZWZpbmVkO1xyXG4gICAgICAgIH1cclxuICAgIH1cclxuICAgIGNvbnN0IHZpc2libGVGaWxscyA9IG5vZGUuZmlsbHMuZmlsdGVyKChmaWxsKSA9PlxyXG4gICAgICAgIGZpbGwudmlzaWJsZSAhPT0gZmFsc2UgJiYgKGZpbGwub3BhY2l0eSA/PyAxKSA+IDApO1xyXG4gICAgY29uc3QgaGFzVmlzaWJsZVN0cm9rZSA9IG5vZGUuc3Ryb2tlV2VpZ2h0ID4gMCAmJiBub2RlLnN0cm9rZXMuc29tZSgoc3Ryb2tlKSA9PlxyXG4gICAgICAgIHN0cm9rZS52aXNpYmxlICE9PSBmYWxzZSAmJiAoc3Ryb2tlLm9wYWNpdHkgPz8gMSkgPiAwKTtcclxuICAgIGNvbnN0IGhhc1Zpc2libGVFZmZlY3QgPSBub2RlLmVmZmVjdHMuc29tZSgoZWZmZWN0KSA9PiBlZmZlY3QudmlzaWJsZSAhPT0gZmFsc2UpO1xyXG4gICAgaWYgKHZpc2libGVGaWxscy5sZW5ndGggIT09IDEgfHwgaGFzVmlzaWJsZVN0cm9rZSB8fCBoYXNWaXNpYmxlRWZmZWN0KSB7XHJcbiAgICAgICAgcmV0dXJuIHVuZGVmaW5lZDtcclxuICAgIH1cclxuICAgIGNvbnN0IGZpbGwgPSB2aXNpYmxlRmlsbHNbMF07XHJcbiAgICBpZiAoKGZpbGwub3BhY2l0eSA/PyAxKSA8IDAuOTk5XHJcbiAgICAgICAgfHwgTWF0aC5hYnMoZmlsbC5yb3RhdGlvbiA/PyAwKSA+IDFlLTZcclxuICAgICAgICB8fCAoZmlsbC5ibGVuZE1vZGUgJiYgIVsnTk9STUFMJywgJ1BBU1NfVEhST1VHSCddLmluY2x1ZGVzKGZpbGwuYmxlbmRNb2RlKSkpIHtcclxuICAgICAgICByZXR1cm4gdW5kZWZpbmVkO1xyXG4gICAgfVxyXG4gICAgaWYgKGZpbGwudHlwZSA9PT0gJ1BBVFRFUk4nKSB7XHJcbiAgICAgICAgY29uc3Qgc3BhY2luZyA9IGZpbGwuc3BhY2luZyA/PyB7IHg6IDAsIHk6IDAgfTtcclxuICAgICAgICBjb25zdCB1bnN1cHBvcnRlZFBhdHRlcm4gPSAoZmlsbC50aWxlVHlwZSAmJiBmaWxsLnRpbGVUeXBlICE9PSAnUkVDVEFOR1VMQVInKVxyXG4gICAgICAgICAgICB8fCBNYXRoLmFicyhzcGFjaW5nLngpID4gMWUtNlxyXG4gICAgICAgICAgICB8fCBNYXRoLmFicyhzcGFjaW5nLnkpID4gMWUtNlxyXG4gICAgICAgICAgICB8fCAoZmlsbC5ob3Jpem9udGFsQWxpZ25tZW50ICYmIGZpbGwuaG9yaXpvbnRhbEFsaWdubWVudCAhPT0gJ1NUQVJUJylcclxuICAgICAgICAgICAgfHwgKGZpbGwudmVydGljYWxBbGlnbm1lbnQgJiYgZmlsbC52ZXJ0aWNhbEFsaWdubWVudCAhPT0gJ1NUQVJUJyk7XHJcbiAgICAgICAgaWYgKHVuc3VwcG9ydGVkUGF0dGVybikge1xyXG4gICAgICAgICAgICByZXR1cm4gdW5kZWZpbmVkO1xyXG4gICAgICAgIH1cclxuICAgIH1cclxuICAgIHJldHVybiBzb3VyY2U7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGhhc0NvbXBsZXhFZmZlY3RzKG5vZGU6IEZpZ21hTm9kZSk6IGJvb2xlYW4ge1xyXG4gICAgcmV0dXJuIG5vZGUuZWZmZWN0cy5zb21lKChlZmZlY3QpID0+IGVmZmVjdC52aXNpYmxlICE9PSBmYWxzZSk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGhhc0NvbXBsZXhQYWludChub2RlOiBGaWdtYU5vZGUpOiBib29sZWFuIHtcclxuICAgIGNvbnN0IGZpbGxzID0gbm9kZS5maWxscy5maWx0ZXIoKGZpbGwpID0+IGZpbGwudmlzaWJsZSAhPT0gZmFsc2UgJiYgKGZpbGwub3BhY2l0eSA/PyAxKSA+IDApO1xyXG4gICAgY29uc3Qgc3Ryb2tlcyA9IG5vZGUuc3Ryb2tlcy5maWx0ZXIoKHN0cm9rZSkgPT4gc3Ryb2tlLnZpc2libGUgIT09IGZhbHNlICYmIChzdHJva2Uub3BhY2l0eSA/PyAxKSA+IDApO1xyXG4gICAgY29uc3QgdW5zdXBwb3J0ZWRHcmFkaWVudCA9IGZpbGxzLnNvbWUoKGZpbGwpID0+XHJcbiAgICAgICAgZmlsbC50eXBlID09PSAnR1JBRElFTlRfQU5HVUxBUicgfHwgZmlsbC50eXBlID09PSAnR1JBRElFTlRfRElBTU9ORCcpO1xyXG4gICAgY29uc3QgdW5ldmVuQ29ybmVycyA9IG5vZGUucmVjdGFuZ2xlQ29ybmVyUmFkaWlcclxuICAgICAgICA/IG5ldyBTZXQobm9kZS5yZWN0YW5nbGVDb3JuZXJSYWRpaS5tYXAoKHJhZGl1cykgPT4gTWF0aC5yb3VuZChyYWRpdXMgKiAxMDAwKSkpLnNpemUgPiAxXHJcbiAgICAgICAgOiBmYWxzZTtcclxuICAgIHJldHVybiBmaWxscy5sZW5ndGggPiAxXHJcbiAgICAgICAgfHwgc3Ryb2tlcy5sZW5ndGggPiAxXHJcbiAgICAgICAgfHwgdW5zdXBwb3J0ZWRHcmFkaWVudFxyXG4gICAgICAgIHx8IHVuZXZlbkNvcm5lcnNcclxuICAgICAgICB8fCBCb29sZWFuKHN0cm9rZXMubGVuZ3RoICYmIG5vZGUuc3Ryb2tlQWxpZ24gJiYgbm9kZS5zdHJva2VBbGlnbiAhPT0gJ0NFTlRFUicpO1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gaW5mZXJDb2Nvc0xheW91dE1vZGUobm9kZTogRmlnbWFOb2RlKTogc3RyaW5nIHwgdW5kZWZpbmVkIHtcclxuICAgIGNvbnN0IG1vZGUgPSBub2RlLmxheW91dE1vZGU7XHJcbiAgICBpZiAoIW1vZGUgfHwgbW9kZSA9PT0gJ05PTkUnKSB7XHJcbiAgICAgICAgcmV0dXJuIHVuZGVmaW5lZDtcclxuICAgIH1cclxuICAgIGNvbnN0IHZpc2libGVDaGlsZHJlbiA9IG5vZGUuY2hpbGRyZW4uZmlsdGVyKChjaGlsZCkgPT4gY2hpbGQudmlzaWJsZSAhPT0gZmFsc2UpO1xyXG4gICAgaWYgKHZpc2libGVDaGlsZHJlbi5zb21lKChjaGlsZCkgPT4gY2hpbGQubGF5b3V0UG9zaXRpb25pbmcgPT09ICdBQlNPTFVURScpKSB7XHJcbiAgICAgICAgcmV0dXJuIHVuZGVmaW5lZDtcclxuICAgIH1cclxuICAgIGNvbnN0IG5lZWRzR3JpZFZhbGlkYXRpb24gPSBtb2RlID09PSAnR1JJRCcgfHwgbm9kZS5sYXlvdXRXcmFwID09PSAnV1JBUCc7XHJcbiAgICBpZiAoIW5lZWRzR3JpZFZhbGlkYXRpb24pIHtcclxuICAgICAgICByZXR1cm4gbW9kZTtcclxuICAgIH1cclxuICAgIGNvbnN0IGZyYW1lcyA9IHZpc2libGVDaGlsZHJlblxyXG4gICAgICAgIC5tYXAoKGNoaWxkKSA9PiBjaGlsZC5hYnNvbHV0ZUJvdW5kaW5nQm94KVxyXG4gICAgICAgIC5maWx0ZXIoKGZyYW1lKTogZnJhbWUgaXMgTm9uTnVsbGFibGU8RmlnbWFOb2RlWydhYnNvbHV0ZUJvdW5kaW5nQm94J10+ID0+IEJvb2xlYW4oZnJhbWUpKTtcclxuICAgIGlmIChmcmFtZXMubGVuZ3RoICE9PSB2aXNpYmxlQ2hpbGRyZW4ubGVuZ3RoIHx8IGZyYW1lcy5sZW5ndGggPCAyKSB7XHJcbiAgICAgICAgcmV0dXJuIHVuZGVmaW5lZDtcclxuICAgIH1cclxuICAgIGNvbnN0IHdpZHRocyA9IGZyYW1lcy5tYXAoKGZyYW1lKSA9PiBmcmFtZS53aWR0aCk7XHJcbiAgICBjb25zdCBoZWlnaHRzID0gZnJhbWVzLm1hcCgoZnJhbWUpID0+IGZyYW1lLmhlaWdodCk7XHJcbiAgICBjb25zdCB1bmlmb3JtV2lkdGggPSBNYXRoLm1heCguLi53aWR0aHMpIC0gTWF0aC5taW4oLi4ud2lkdGhzKSA8PSAyO1xyXG4gICAgY29uc3QgdW5pZm9ybUhlaWdodCA9IE1hdGgubWF4KC4uLmhlaWdodHMpIC0gTWF0aC5taW4oLi4uaGVpZ2h0cykgPD0gMjtcclxuICAgIHJldHVybiB1bmlmb3JtV2lkdGggJiYgdW5pZm9ybUhlaWdodCA/ICdHUklEJyA6IHVuZGVmaW5lZDtcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIGluZmVyS2luZChub2RlOiBGaWdtYU5vZGUpOiBOb2RlS2luZCB7XHJcbiAgICBpZiAobm9kZS5wcmVmYWJOYW1lPy50cmltKCkpIHJldHVybiAnbm9kZSc7XHJcbiAgICBpZiAobm9kZS50eXBlID09PSAnVEVYVCcpIHtcclxuICAgICAgICByZXR1cm4gJ2xhYmVsJztcclxuICAgIH1cclxuICAgIGlmICgvKF58XylidG5ffGJ1dHRvbnzmjInpkq4vaS50ZXN0KG5vZGUubmFtZSkpIHtcclxuICAgICAgICByZXR1cm4gJ2J1dHRvbic7XHJcbiAgICB9XHJcbiAgICBpZiAoaW5mZXJDb2Nvc0xheW91dE1vZGUobm9kZSkpIHtcclxuICAgICAgICByZXR1cm4gJ2xheW91dCc7XHJcbiAgICB9XHJcbiAgICBpZiAoQ09OVEFJTkVSX1RZUEVTLmhhcyhub2RlLnR5cGUpKSB7XHJcbiAgICAgICAgcmV0dXJuICdub2RlJztcclxuICAgIH1cclxuICAgIHJldHVybiAnc3ByaXRlJztcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIGhhc0luZGVwZW5kZW50U2xpY2VEZXNjZW5kYW50KG5vZGU6IEZpZ21hTm9kZSk6IGJvb2xlYW4ge1xyXG4gICAgcmV0dXJuIG5vZGUuY2hpbGRyZW4uc29tZSgoY2hpbGQpID0+IGlzTmFtZWRTbGljZUdyb3VwKGNoaWxkKVxyXG4gICAgICAgIHx8IGlzUGF0Y2hDYW5kaWRhdGUoY2hpbGQpXHJcbiAgICAgICAgfHwgaGFzSW5kZXBlbmRlbnRTbGljZURlc2NlbmRhbnQoY2hpbGQpKTtcclxufVxyXG5cclxuLyoqIFByZWZhYiByZWZlcmVuY2VzIG11c3Qgc3Vydml2ZSBhdXRvbWF0aWMgcmFzdGVyIGJvdW5kYXJpZXMsIGV2ZW4gaGlkZGVuLiAqL1xyXG5leHBvcnQgZnVuY3Rpb24gaGFzUHJlZmFiRGVzY2VuZGFudChub2RlOiBQaWNrPEZpZ21hTm9kZSwgJ2NoaWxkcmVuJz4pOiBib29sZWFuIHtcclxuICAgIHJldHVybiBub2RlLmNoaWxkcmVuLnNvbWUoKGNoaWxkKSA9PiBCb29sZWFuKGNoaWxkLnByZWZhYk5hbWU/LnRyaW0oKSkgfHwgaGFzUHJlZmFiRGVzY2VuZGFudChjaGlsZCkpO1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gc2hvdWxkTWVyZ2VSZXNvdXJjZU5vZGUobm9kZTogRmlnbWFOb2RlLCBpc1Jvb3QgPSBmYWxzZSk6IGJvb2xlYW4ge1xyXG4gICAgcmV0dXJuICFpc1Jvb3RcclxuICAgICAgICAmJiAhbm9kZS5wcmVmYWJOYW1lPy50cmltKClcclxuICAgICAgICAmJiAhaGFzUHJlZmFiRGVzY2VuZGFudChub2RlKVxyXG4gICAgICAgICYmIG5vZGUudHlwZSAhPT0gJ1RFWFQnXHJcbiAgICAgICAgJiYgaXNNZXJnZWRSZXNvdXJjZU5hbWUobm9kZS5uYW1lKVxyXG4gICAgICAgICYmICFoYXNJbmRlcGVuZGVudFNsaWNlRGVzY2VuZGFudChub2RlKTtcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIGluZmVyQWN0aW9uKG5vZGU6IEZpZ21hTm9kZSwgaXNSb290ID0gZmFsc2UpOiBJbXBvcnRBY3Rpb24ge1xyXG4gICAgaWYgKG5vZGUucHJlZmFiTmFtZT8udHJpbSgpIHx8IGhhc1ByZWZhYkRlc2NlbmRhbnQobm9kZSkpIHJldHVybiAnZ2VuZXJhdGUnO1xyXG4gICAgaWYgKG5vZGUudHlwZSA9PT0gJ1RFWFQnKSB7XHJcbiAgICAgICAgLy8gVGV4dCByZW1haW5zIGFuIGVkaXRhYmxlIENvY29zIExhYmVsLiBFdmVuIHdoZW4gRmlnbWEgcmVwb3J0cyBmaWxscyxcclxuICAgICAgICAvLyBzaGFkb3dzLCBleHBvcnQgc2V0dGluZ3MsIG9yIG90aGVyIHBhaW50IGRhdGEsIGV4cG9ydGluZyBhIGJpdG1hcFxyXG4gICAgICAgIC8vIHdvdWxkIGxvc2UgdGhlIHRleHQgc2VtYW50aWNzIGFuZCBtYWtlIHRoZSBpbXBvcnRlZCBVSSBpbXBvc3NpYmxlXHJcbiAgICAgICAgLy8gdG8gZWRpdC5cclxuICAgICAgICByZXR1cm4gJ2dlbmVyYXRlJztcclxuICAgIH1cclxuICAgIGlmIChpc1BhdGNoQ2FuZGlkYXRlKG5vZGUpKSByZXR1cm4gJ3JlbmRlcic7XHJcbiAgICBpZiAoaGFzTWFudWFsRXhwb3J0KG5vZGUpIHx8IGlzTmFtZWRTbGljZUdyb3VwKG5vZGUpKSB7XHJcbiAgICAgICAgcmV0dXJuICdyZW5kZXInO1xyXG4gICAgfVxyXG4gICAgaWYgKHNob3VsZE1lcmdlUmVzb3VyY2VOb2RlKG5vZGUsIGlzUm9vdCkpIHtcclxuICAgICAgICByZXR1cm4gJ3JlbmRlcic7XHJcbiAgICB9XHJcbiAgICBpZiAoQ09OVEFJTkVSX1RZUEVTLmhhcyhub2RlLnR5cGUpKSB7XHJcbiAgICAgICAgaWYgKG5vZGUuY2hpbGRyZW4ubGVuZ3RoKSB7XHJcbiAgICAgICAgICAgIHJldHVybiAnZ2VuZXJhdGUnO1xyXG4gICAgICAgIH1cclxuICAgICAgICByZXR1cm4gaGFzVmlzaWJsZUltYWdlKG5vZGUpIHx8IGhhc0NvbXBsZXhFZmZlY3RzKG5vZGUpIHx8IGhhc0NvbXBsZXhQYWludChub2RlKVxyXG4gICAgICAgICAgICA/ICdyZW5kZXInXHJcbiAgICAgICAgICAgIDogJ2dlbmVyYXRlJztcclxuICAgIH1cclxuICAgIGlmIChpc1ZlY3Rvck5vZGUobm9kZSkpIHtcclxuICAgICAgICByZXR1cm4gJ3JlbmRlcic7XHJcbiAgICB9XHJcbiAgICBpZiAobm9kZS50eXBlID09PSAnRUxMSVBTRScgfHwgbm9kZS50eXBlID09PSAnUkVDVEFOR0xFJykge1xyXG4gICAgICAgIHJldHVybiBoYXNWaXNpYmxlSW1hZ2Uobm9kZSkgfHwgaGFzQ29tcGxleEVmZmVjdHMobm9kZSkgfHwgaGFzQ29tcGxleFBhaW50KG5vZGUpXHJcbiAgICAgICAgICAgID8gJ3JlbmRlcidcclxuICAgICAgICAgICAgOiAnZ2VuZXJhdGUnO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuICdyZW5kZXInO1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gaGFzSGlkZGVuRGVzY2VuZGFudChub2RlOiBQaWNrPEZpZ21hTm9kZSwgJ2NoaWxkcmVuJz4pOiBib29sZWFuIHtcclxuICAgIHJldHVybiBub2RlLmNoaWxkcmVuLnNvbWUoKGNoaWxkKSA9PiBjaGlsZC52aXNpYmxlID09PSBmYWxzZSB8fCBoYXNIaWRkZW5EZXNjZW5kYW50KGNoaWxkKSk7XHJcbn1cclxuXHJcbi8vIFByZXNlcnZlIGVkaXRhYmxlIGNoaWxkcmVuIGR1cmluZyB2aXN1YWwgbWVyZ2luZy4gQSBsaXN0IFByZWZhYiByZXF1aXJlcyBhbiBleHBsaWNpdCBzZWxlY3Rpb24uXHJcbmZ1bmN0aW9uIGhhc0V4cGxpY2l0U2Nyb2xsKG5vZGU6IEZpZ21hTm9kZSk6IGJvb2xlYW4ge1xyXG4gICAgY29uc3Qgb3ZlcmZsb3dEaXJlY3Rpb24gPSBub2RlLm92ZXJmbG93RGlyZWN0aW9uPy50cmltKCkudG9VcHBlckNhc2UoKSA/PyAnJztcclxuICAgIHJldHVybiBGSUdNQV9TQ1JPTExfRElSRUNUSU9OUy5oYXMob3ZlcmZsb3dEaXJlY3Rpb24pO1xyXG59XHJcblxyXG5mdW5jdGlvbiBpc0VmZmVjdGl2ZWx5VmlzaWJsZShub2RlOiBGaWdtYU5vZGUpOiBib29sZWFuIHtcclxuICAgIGlmIChub2RlLnZpc2libGUgPT09IGZhbHNlIHx8IG5vZGUub3BhY2l0eSA8PSAwKSB7XHJcbiAgICAgICAgcmV0dXJuIGZhbHNlO1xyXG4gICAgfVxyXG4gICAgY29uc3QgZnJhbWUgPSBub2RlLmFic29sdXRlQm91bmRpbmdCb3g7XHJcbiAgICByZXR1cm4gIWZyYW1lIHx8IChmcmFtZS53aWR0aCA+IDAgJiYgZnJhbWUuaGVpZ2h0ID4gMCk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGlzUnVudGltZVJvbGVCb3VuZGFyeShub2RlOiBGaWdtYU5vZGUpOiBib29sZWFuIHtcclxuICAgIGNvbnN0IG5hbWUgPSBub2RlLm5hbWUudHJpbSgpO1xyXG4gICAgcmV0dXJuIEVYQUNUX1NFTUFOVElDX05BTUVTLmhhcyhuYW1lLnRvTG93ZXJDYXNlKCkpXHJcbiAgICAgICAgfHwgUlVOVElNRV9ST0xFX05BTUUudGVzdChuYW1lKVxyXG4gICAgICAgIHx8IGhhc0V4cGxpY2l0U2Nyb2xsKG5vZGUpXHJcbiAgICAgICAgfHwgQm9vbGVhbihpbmZlckNvY29zTGF5b3V0TW9kZShub2RlKSk7XHJcbn1cclxuXHJcbi8qKlxyXG4gKiBBIG1lc3N5IHZpc3VhbCB3cmFwcGVyIG11c3Qgbm90IGFic29yYiBhbiBlZGl0YWJsZSBvciBpbmRlcGVuZGVudGx5IHBsYW5uZWRcclxuICogZGVzY2VuZGFudC4gU3RydWN0dXJlZCBuYW1lcywgdGV4dCwgc2Nyb2xsaW5nL2xheW91dCBzZW1hbnRpY3MsIG1hbnVhbFxyXG4gKiBleHBvcnRzIGFuZCBzbGljZSBncm91cHMgYWxsIG5lZWQgdG8ga2VlcCB0aGVpciBvd24gaW1wb3J0IGJvdW5kYXJ5LlxyXG4gKi9cclxuZnVuY3Rpb24gc3VidHJlZVJlcXVpcmVzU3RydWN0dXJlKG5vZGU6IEZpZ21hTm9kZSk6IGJvb2xlYW4ge1xyXG4gICAgaWYgKG5vZGUucHJlZmFiTmFtZT8udHJpbSgpKSByZXR1cm4gdHJ1ZTtcclxuICAgIGlmICghaXNFZmZlY3RpdmVseVZpc2libGUobm9kZSkpIHtcclxuICAgICAgICByZXR1cm4gZmFsc2U7XHJcbiAgICB9XHJcbiAgICBpZiAobm9kZS50eXBlID09PSAnVEVYVCdcclxuICAgICAgICB8fCBpc1N0cnVjdHVyZWROb2RlTmFtZShub2RlLm5hbWUpXHJcbiAgICAgICAgfHwgaXNSdW50aW1lUm9sZUJvdW5kYXJ5KG5vZGUpXHJcbiAgICAgICAgfHwgaGFzTWFudWFsRXhwb3J0KG5vZGUpXHJcbiAgICAgICAgfHwgaXNOYW1lZFNsaWNlR3JvdXAobm9kZSkpIHtcclxuICAgICAgICByZXR1cm4gdHJ1ZTtcclxuICAgIH1cclxuICAgIHJldHVybiBub2RlLmNoaWxkcmVuLnNvbWUoc3VidHJlZVJlcXVpcmVzU3RydWN0dXJlKTtcclxufVxyXG5cclxuZnVuY3Rpb24gc3VidHJlZUhhc1Zpc3VhbENvbnRlbnQobm9kZTogRmlnbWFOb2RlKTogYm9vbGVhbiB7XHJcbiAgICBpZiAoIWlzRWZmZWN0aXZlbHlWaXNpYmxlKG5vZGUpIHx8IG5vZGUudHlwZSA9PT0gJ1RFWFQnKSB7XHJcbiAgICAgICAgcmV0dXJuIGZhbHNlO1xyXG4gICAgfVxyXG4gICAgY29uc3QgaGFzVmlzaWJsZUZpbGwgPSBub2RlLmZpbGxzLnNvbWUoKGZpbGwpID0+XHJcbiAgICAgICAgZmlsbC52aXNpYmxlICE9PSBmYWxzZSAmJiAoZmlsbC5vcGFjaXR5ID8/IDEpID4gMCk7XHJcbiAgICBjb25zdCBoYXNWaXNpYmxlU3Ryb2tlID0gbm9kZS5zdHJva2VXZWlnaHQgPiAwICYmIG5vZGUuc3Ryb2tlcy5zb21lKChzdHJva2UpID0+XHJcbiAgICAgICAgc3Ryb2tlLnZpc2libGUgIT09IGZhbHNlICYmIChzdHJva2Uub3BhY2l0eSA/PyAxKSA+IDApO1xyXG4gICAgY29uc3QgaGFzVmlzaWJsZUVmZmVjdCA9IG5vZGUuZWZmZWN0cy5zb21lKChlZmZlY3QpID0+IGVmZmVjdC52aXNpYmxlICE9PSBmYWxzZSk7XHJcbiAgICBpZiAoaGFzVmlzaWJsZUZpbGwgfHwgaGFzVmlzaWJsZVN0cm9rZSB8fCBoYXNWaXNpYmxlRWZmZWN0IHx8IGlzVmVjdG9yTm9kZShub2RlKSkge1xyXG4gICAgICAgIHJldHVybiB0cnVlO1xyXG4gICAgfVxyXG4gICAgaWYgKCFDT05UQUlORVJfVFlQRVMuaGFzKG5vZGUudHlwZSkpIHtcclxuICAgICAgICByZXR1cm4gdHJ1ZTtcclxuICAgIH1cclxuICAgIHJldHVybiBub2RlLmNoaWxkcmVuLnNvbWUoc3VidHJlZUhhc1Zpc3VhbENvbnRlbnQpO1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gc2hvdWxkUmVuZGVyTWVzc3lTdWJ0cmVlKG5vZGU6IEZpZ21hTm9kZSwgaXNSb290OiBib29sZWFuKTogYm9vbGVhbiB7XHJcbiAgICBpZiAoaXNSb290XHJcbiAgICAgICAgfHwgbm9kZS5wcmVmYWJOYW1lPy50cmltKClcclxuICAgICAgICB8fCBoYXNQcmVmYWJEZXNjZW5kYW50KG5vZGUpXHJcbiAgICAgICAgfHwgIUNPTlRBSU5FUl9UWVBFUy5oYXMobm9kZS50eXBlKVxyXG4gICAgICAgIHx8ICFpc1N0cnVjdHVyZWROb2RlTmFtZShub2RlLm5hbWUpXHJcbiAgICAgICAgfHwgaGFzTWFudWFsRXhwb3J0KG5vZGUpXHJcbiAgICAgICAgfHwgaXNOYW1lZFNsaWNlR3JvdXAobm9kZSlcclxuICAgICAgICB8fCAoaXNNZXJnZWRSZXNvdXJjZU5hbWUobm9kZS5uYW1lKSAmJiBoYXNJbmRlcGVuZGVudFNsaWNlRGVzY2VuZGFudChub2RlKSlcclxuICAgICAgICB8fCBpc1J1bnRpbWVSb2xlQm91bmRhcnkobm9kZSkpIHtcclxuICAgICAgICByZXR1cm4gZmFsc2U7XHJcbiAgICB9XHJcbiAgICAvLyBIaWRkZW4gY2hpbGRyZW4gbXVzdCByZW1haW4gaW5kZXBlbmRlbnQgQ29jb3Mgbm9kZXMgc28gdGhlaXIgSW5hY3RpdmVcclxuICAgIC8vIHN0YXRlIGNhbiBiZSByZXN0b3JlZCBsYXRlci4gQW4gYXV0b21hdGljIHBhcmVudCBQTkcgd291bGQgZXJhc2UgdGhhdFxyXG4gICAgLy8gcnVudGltZSBib3VuZGFyeS4gQW4gYWxyZWFkeS1oaWRkZW4gaG9zdCBtYXkgc3RpbGwgdXNlIHRoZSBzYW1lIHZpc3VhbFxyXG4gICAgLy8gaGV1cmlzdGljIGFzIGEgdmlzaWJsZSBob3N0IHdoZW4gaXRzIGRpcmVjdCBjaGlsZHJlbiBhcmUgdmlzaWJsZS5cclxuICAgIGlmIChub2RlLmNoaWxkcmVuLnNvbWUoKGNoaWxkKSA9PiBjaGlsZC52aXNpYmxlID09PSBmYWxzZSkpIHtcclxuICAgICAgICByZXR1cm4gZmFsc2U7XHJcbiAgICB9XHJcbiAgICBjb25zdCB2aXNpYmxlQ2hpbGRyZW4gPSBub2RlLmNoaWxkcmVuLmZpbHRlcihpc0VmZmVjdGl2ZWx5VmlzaWJsZSk7XHJcbiAgICByZXR1cm4gdmlzaWJsZUNoaWxkcmVuLmxlbmd0aCA+IDBcclxuICAgICAgICAmJiB2aXNpYmxlQ2hpbGRyZW4uZXZlcnkoKGNoaWxkKSA9PiAhaXNTdHJ1Y3R1cmVkTm9kZU5hbWUoY2hpbGQubmFtZSkpXHJcbiAgICAgICAgJiYgIXZpc2libGVDaGlsZHJlbi5zb21lKHN1YnRyZWVSZXF1aXJlc1N0cnVjdHVyZSlcclxuICAgICAgICAmJiB2aXNpYmxlQ2hpbGRyZW4uc29tZShzdWJ0cmVlSGFzVmlzdWFsQ29udGVudCk7XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBpc1BhdGNoQ2FuZGlkYXRlKG5vZGU6IEZpZ21hTm9kZSk6IGJvb2xlYW4ge1xyXG4gICAgcmV0dXJuICFub2RlLnByZWZhYk5hbWU/LnRyaW0oKSAmJiAhaGFzUHJlZmFiRGVzY2VuZGFudChub2RlKSAmJiBCb29sZWFuKGFuYWx5emVTbGljZUdyaWQobm9kZSkpO1xyXG59XHJcblxyXG5mdW5jdGlvbiB3YXJuaW5nRm9yKFxyXG4gICAgbm9kZTogRmlnbWFOb2RlLFxyXG4gICAgcmVuZGVyTWFudWFsRXhwb3J0U3VidHJlZTogYm9vbGVhbixcclxuICAgIHJlbmRlck1lc3N5U3VidHJlZTogYm9vbGVhbixcclxuICAgIG1lcmdlUmVzb3VyY2VTdWJ0cmVlOiBib29sZWFuLFxyXG4gICAgaXNSb290OiBib29sZWFuLFxyXG4pOiBzdHJpbmcgfCB1bmRlZmluZWQge1xyXG4gICAgY29uc3QgaW5hY3RpdmUgPSBub2RlLnZpc2libGVcclxuICAgICAgICA/IHVuZGVmaW5lZFxyXG4gICAgICAgIDogJ0ZpZ21hIOWbvuWxguW3sumakOiXj++8jOWvvOWFpeWQjuiKgueCueWwhuWcqCBDb2NvcyDkuK3kv53mjIEgSW5hY3RpdmUnO1xyXG4gICAgY29uc3Qgd2l0aEluYWN0aXZlID0gKHdhcm5pbmc/OiBzdHJpbmcpOiBzdHJpbmcgfCB1bmRlZmluZWQgPT5cclxuICAgICAgICBbaW5hY3RpdmUsIHdhcm5pbmddLmZpbHRlcigoaXRlbSk6IGl0ZW0gaXMgc3RyaW5nID0+IEJvb2xlYW4oaXRlbSkpLmpvaW4oJ++8mycpIHx8IHVuZGVmaW5lZDtcclxuICAgIGlmIChub2RlLnByZWZhYk5hbWU/LnRyaW0oKSkge1xyXG4gICAgICAgIHJldHVybiB3aXRoSW5hY3RpdmUoYOW8leeUqOmhueebriBQcmVmYWLigJwke25vZGUucHJlZmFiTmFtZX3igJ3vvIwke3ByZWZhYlVzZXNGaWdtYVNpemUobm9kZS5wcmVmYWJOYW1lKSA/ICfmjIkgRmlnbWEg6LCD5pW05a696auYJyA6ICfmjIkgRmlnbWEg5a6e5L6L55u45a+55q+N57uE5Lu255qE5YCN546H57yp5pS+J33vvJvkuI3lr7zlhaXmraToioLngrnnmoTljp/lp4vlhoXlrrnlj4rlrZDmoJFgKTtcclxuICAgIH1cclxuICAgIGlmIChoYXNQcmVmYWJEZXNjZW5kYW50KG5vZGUpKSB7XHJcbiAgICAgICAgcmV0dXJuIHdpdGhJbmFjdGl2ZSgn5YaF6YOo5a2Y5ZyoIFByZWZhYiDlvJXnlKjvvIzmmbrog73mqKHlvI/kv53nlZnoioLngrnnu5PmnoTvvIzkuI3oh6rliqjlkIjlubbkuLrlm77niYcnKTtcclxuICAgIH1cclxuICAgIGlmICghbm9kZS5hYnNvbHV0ZUJvdW5kaW5nQm94KSB7XHJcbiAgICAgICAgcmV0dXJuIHdpdGhJbmFjdGl2ZSgn57y65bCR6L6555WM5L+h5oGv77yM5bCG5oyJIDDDlzAg5a+85YWlJyk7XHJcbiAgICB9XHJcbiAgICBpZiAoaXNQYXRjaENhbmRpZGF0ZShub2RlKSkge1xyXG4gICAgICAgIHJldHVybiB3aXRoSW5hY3RpdmUoKGlzTmFtZWRTbGljZUdyb3VwKG5vZGUpXHJcbiAgICAgICAgICAgID8gJ+ajgOa1i+WIsOacieaViOeahCAzLzkg5LiqIFJlY3RhbmdsZSDov57nu63liIfniYfvvJsnXHJcbiAgICAgICAgICAgIDogJ+ajgOa1i+WIsOacieaViOS4iS/kuZ3lrqvliIbniYfvvJsnKVxyXG4gICAgICAgICAgICArICdGaWdtYSDliIbniYfkvJjlhYjvvIzmjIkgRmlnbWEg5Y6f5aeL6L6555WM5a+85YWl77yM5pen562W55Wl44CBRXhwb3J0IOWSjOWJjee8gOinhOWImeS4jeiDveWFs+mXreWIh+eJhycpO1xyXG4gICAgfVxyXG4gICAgaWYgKHJlbmRlck1hbnVhbEV4cG9ydFN1YnRyZWUpIHtcclxuICAgICAgICByZXR1cm4gd2l0aEluYWN0aXZlKCfmo4DmtYvliLAgRmlnbWEgRXhwb3J0IOiuvue9ru+8jOaZuuiDveaooeW8j+WwhuaMiSBQTkcg5pW05bGC5a+85YWl77ybRmlnbWEg55qE5qC85byP44CB5ZCO57yA5ZKM5YCN546H5LiN5rK/55SoJyk7XHJcbiAgICB9XHJcbiAgICBpZiAoaXNOYW1lZFNsaWNlR3JvdXAobm9kZSkpIHtcclxuICAgICAgICByZXR1cm4gd2l0aEluYWN0aXZlKGFuYWx5emVTbGljZUdyaWQobm9kZSlcclxuICAgICAgICAgICAgPyAn5qOA5rWL5Yiw5pyJ5pWI55qEIDMvOSDkuKogUmVjdGFuZ2xlIOi/nue7reWIh+eJh++8jOWwhuaMiSBQTkcg5pW05bGC5a+85YWl44CB6Ieq5Yqo5ZCv55So5YiH54mH5bm25LyY5YWI5aSN55So5ZCM5ZCN6LWE5rqQJ1xyXG4gICAgICAgICAgICA6ICfmo4DmtYvliLAgMy85IOS4qiBSZWN0YW5nbGUg5ZG95ZCN6IqC54K577yM5L2G5Yeg5L2V5pyq5b2i5oiQ6L+e57ut5YiH54mH77yb5bCG5oyJIFBORyDmlbTlsYLlr7zlhaXvvIzkuI3oh6rliqjlkK/nlKjliIfniYcnKTtcclxuICAgIH1cclxuICAgIGlmICghaXNSb290ICYmIG5vZGUudHlwZSAhPT0gJ1RFWFQnICYmIGlzTWVyZ2VkUmVzb3VyY2VOYW1lKG5vZGUubmFtZSkpIHtcclxuICAgICAgICBpZiAoaXNQYXRjaENhbmRpZGF0ZShub2RlKSkge1xyXG4gICAgICAgICAgICByZXR1cm4gd2l0aEluYWN0aXZlKCfmo4DmtYvliLDmnInmlYjkuIkv5Lmd5a6r5YiH54mH77yM5YiH54mH562W55Wl5LyY5YWI5LqO5YmN57yA5ZCI5bm2Jyk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGlmIChoYXNJbmRlcGVuZGVudFNsaWNlRGVzY2VuZGFudChub2RlKSkge1xyXG4gICAgICAgICAgICByZXR1cm4gd2l0aEluYWN0aXZlKCfliY3nvIDmlbTlsYLlkIjlubblt7LlgZznlKjvvJrlhoXpg6jlrZjlnKjni6znq4vkuIkv5Lmd5a6r6LWE5rqQ77yM5LyY5YWI5L+d55WZ5YiH54mH6IO95YqbJyk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGlmIChtZXJnZVJlc291cmNlU3VidHJlZSkge1xyXG4gICAgICAgICAgICByZXR1cm4gd2l0aEluYWN0aXZlKCdpY29uXy9pbWdfIOWJjee8gOaMiSBQTkcg5pW05bGC5ZCI5bm277yM6YeH55So5b2T5YmN5pi+6ZqQ5ZCI5oiQ77yb6ZqQ6JeP5a2Q5bGC5LiN55Sf5oiQ54us56uL6IqC54K5Jyk7XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG4gICAgaWYgKG5vZGUuYmxlbmRNb2RlICYmICFbJ05PUk1BTCcsICdQQVNTX1RIUk9VR0gnXS5pbmNsdWRlcyhub2RlLmJsZW5kTW9kZSkpIHtcclxuICAgICAgICByZXR1cm4gd2l0aEluYWN0aXZlKGDmt7flkIjmqKHlvI8gJHtub2RlLmJsZW5kTW9kZX0g5bCG6L+R5Ly85aSE55CGYCk7XHJcbiAgICB9XHJcbiAgICBpZiAocmVuZGVyTWVzc3lTdWJ0cmVlKSB7XHJcbiAgICAgICAgcmV0dXJuIHdpdGhJbmFjdGl2ZSgn5omA5pyJ5pyJ5pWI5Y+v6KeB55u05o6l5a2Q5bGC5Z2H5Li66Z2e57uT5p6E5YyW57qv6KeG6KeJ5YaF5a6577yM5LiU5pyq5qOA5rWL5Yiw5paH5a2X5oiW6L+Q6KGM5pe257uT5p6E77yM5pm66IO95qih5byP5bCG5oyJIFBORyDmlbTlsYLlr7zlhaUnKTtcclxuICAgIH1cclxuICAgIGlmIChDT05UQUlORVJfVFlQRVMuaGFzKG5vZGUudHlwZSkgJiYgbm9kZS5jaGlsZHJlbi5sZW5ndGhcclxuICAgICAgICAmJiAoaGFzVmlzaWJsZUltYWdlKG5vZGUpIHx8IGhhc0NvbXBsZXhFZmZlY3RzKG5vZGUpIHx8IGhhc0NvbXBsZXhQYWludChub2RlKSkpIHtcclxuICAgICAgICByZXR1cm4gd2l0aEluYWN0aXZlKCflpI3mnYLlrrnlmajlsIbkvJjlhYjkv53nlZnlj6/nvJbovpHlrZDoioLngrnvvIzog4zmma/kvJrov5HkvLzlpITnkIYnKTtcclxuICAgIH1cclxuICAgIHJldHVybiB3aXRoSW5hY3RpdmUoKTtcclxufVxyXG5cclxuZnVuY3Rpb24gdG9UcmVlKG5vZGU6IEZpZ21hTm9kZSwgaXNSb290OiBib29sZWFuKTogVHJlZU5vZGVEdG8ge1xyXG4gICAgY29uc3QgZnJhbWUgPSBub2RlLmFic29sdXRlQm91bmRpbmdCb3g7XHJcbiAgICBjb25zdCBwcmVmYWJCb3VuZGFyeSA9IEJvb2xlYW4obm9kZS5wcmVmYWJOYW1lPy50cmltKCkpIHx8IGhhc1ByZWZhYkRlc2NlbmRhbnQobm9kZSk7XHJcbiAgICBjb25zdCBzbGljZUFuYWx5c2lzID0gcHJlZmFiQm91bmRhcnkgPyB1bmRlZmluZWQgOiBhbmFseXplU2xpY2VHcmlkKG5vZGUpO1xyXG4gICAgY29uc3QgaW5mZXJyZWRBY3Rpb24gPSBpbmZlckFjdGlvbihub2RlLCBpc1Jvb3QpO1xyXG4gICAgY29uc3QgcmVuZGVyTWFudWFsRXhwb3J0U3VidHJlZSA9IGluZmVycmVkQWN0aW9uICE9PSAnaWdub3JlJ1xyXG4gICAgICAgICYmICFwcmVmYWJCb3VuZGFyeVxyXG4gICAgICAgICYmIG5vZGUudHlwZSAhPT0gJ1RFWFQnXHJcbiAgICAgICAgJiYgIXNsaWNlQW5hbHlzaXNcclxuICAgICAgICAmJiBoYXNNYW51YWxFeHBvcnQobm9kZSk7XHJcbiAgICBjb25zdCByZW5kZXJNZXNzeVN1YnRyZWUgPSBzaG91bGRSZW5kZXJNZXNzeVN1YnRyZWUobm9kZSwgaXNSb290KTtcclxuICAgIGNvbnN0IG1lcmdlUmVzb3VyY2VTdWJ0cmVlID0gc2hvdWxkTWVyZ2VSZXNvdXJjZU5vZGUobm9kZSwgaXNSb290KTtcclxuICAgIGNvbnN0IHJlbmRlclN1YnRyZWUgPSBpbmZlcnJlZEFjdGlvbiAhPT0gJ2lnbm9yZSdcclxuICAgICAgICAmJiAhcHJlZmFiQm91bmRhcnlcclxuICAgICAgICAmJiAoQm9vbGVhbihzbGljZUFuYWx5c2lzKSB8fCByZW5kZXJNYW51YWxFeHBvcnRTdWJ0cmVlIHx8IGlzTmFtZWRTbGljZUdyb3VwKG5vZGUpIHx8IHJlbmRlck1lc3N5U3VidHJlZSB8fCBtZXJnZVJlc291cmNlU3VidHJlZSk7XHJcbiAgICByZXR1cm4ge1xyXG4gICAgICAgIGlkOiBub2RlLmlkLFxyXG4gICAgICAgIG5hbWU6IG5vZGUubmFtZSxcclxuICAgICAgICB0eXBlOiBub2RlLnR5cGUsXHJcbiAgICAgICAgdmlzaWJsZTogbm9kZS52aXNpYmxlLFxyXG4gICAgICAgIHdpZHRoOiBmcmFtZT8ud2lkdGggPz8gMCxcclxuICAgICAgICBoZWlnaHQ6IGZyYW1lPy5oZWlnaHQgPz8gMCxcclxuICAgICAgICBhY3Rpb246IHJlbmRlclN1YnRyZWUgPyAncmVuZGVyJyA6IGluZmVycmVkQWN0aW9uLFxyXG4gICAgICAgIGtpbmQ6IGluZmVyS2luZChub2RlKSxcclxuICAgICAgICByZW5kZXJTdWJ0cmVlLFxyXG4gICAgICAgIHBhdGNoQ2FuZGlkYXRlOiBCb29sZWFuKHNsaWNlQW5hbHlzaXMpLFxyXG4gICAgICAgIHNsaWNlTW9kZTogc2xpY2VBbmFseXNpcz8ubW9kZSxcclxuICAgICAgICByZWFzb246IG5vZGUucHJlZmFiTmFtZT8udHJpbSgpID8gJ3ByZWZhYi1yZWZlcmVuY2UnIDogdW5kZWZpbmVkLFxyXG4gICAgICAgIHdhcm5pbmc6IHdhcm5pbmdGb3Iobm9kZSwgcmVuZGVyTWFudWFsRXhwb3J0U3VidHJlZSwgcmVuZGVyTWVzc3lTdWJ0cmVlLCBtZXJnZVJlc291cmNlU3VidHJlZSwgaXNSb290KSxcclxuICAgICAgICBjaGlsZHJlbjogbm9kZS5jaGlsZHJlbi5tYXAoKGNoaWxkKSA9PiB0b1RyZWUoY2hpbGQsIGZhbHNlKSksXHJcbiAgICB9O1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gYW5hbHl6ZVRyZWUocm9vdHM6IEZpZ21hTm9kZVtdKTogVHJlZU5vZGVEdG9bXSB7XHJcbiAgICByZXR1cm4gcm9vdHMubWFwKChyb290KSA9PiB0b1RyZWUocm9vdCwgdHJ1ZSkpO1xyXG59XHJcbiJdfQ==