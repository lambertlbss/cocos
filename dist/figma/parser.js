"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.nodeRotationDegrees = nodeRotationDegrees;
exports.parseNode = parseNode;
exports.parseDocument = parseDocument;
const analyzer_1 = require("./analyzer");
const DEFAULT_NODE_NAME = 'Figma Node';
function record(value) {
    return value && typeof value === 'object' ? value : {};
}
function numberValue(value, fallback = 0) {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}
function stringValue(value, fallback = '') {
    return typeof value === 'string' ? value : fallback;
}
function booleanValue(value, fallback) {
    return typeof value === 'boolean' ? value : fallback;
}
function arrayValue(value) {
    return Array.isArray(value) ? value : [];
}
function parseRect(value) {
    const input = record(value);
    const width = numberValue(input.width, Number.NaN);
    const height = numberValue(input.height, Number.NaN);
    const x = numberValue(input.x, Number.NaN);
    const y = numberValue(input.y, Number.NaN);
    if (![x, y, width, height].every(Number.isFinite) || width < 0 || height < 0) {
        return undefined;
    }
    return { x, y, width, height };
}
function parseSize(value) {
    const input = record(value);
    const width = numberValue(input.x, Number.NaN);
    const height = numberValue(input.y, Number.NaN);
    if (![width, height].every(Number.isFinite) || width < 0 || height < 0) {
        return undefined;
    }
    return { width, height };
}
/**
 * Figma REST 的 rotation 数值是弧度；geometry=paths 同时提供的矩阵是更
 * 稳定的事实来源。矩阵公式与 Figma rotation 属性一致：atan2(-m10,m00)。
 */
function nodeRotationDegrees(rawRotation, relativeTransform) {
    var _a, _b;
    const m00 = (_a = relativeTransform === null || relativeTransform === void 0 ? void 0 : relativeTransform[0]) === null || _a === void 0 ? void 0 : _a[0];
    const m10 = (_b = relativeTransform === null || relativeTransform === void 0 ? void 0 : relativeTransform[1]) === null || _b === void 0 ? void 0 : _b[0];
    const radians = Number.isFinite(m00) && Number.isFinite(m10)
        ? Math.atan2(-Number(m10), Number(m00))
        : numberValue(rawRotation);
    let degrees = radians * 180 / Math.PI;
    if (Math.abs(degrees) < 1e-10)
        return 0;
    if (Math.abs(Math.abs(degrees) - 180) < 1e-10)
        return 180;
    if (degrees > 180)
        degrees -= 360;
    if (degrees <= -180)
        degrees += 360;
    return degrees;
}
function parseColor(value) {
    const input = record(value);
    if (!['r', 'g', 'b'].every((key) => typeof input[key] === 'number')) {
        return undefined;
    }
    return {
        r: Math.max(0, Math.min(1, numberValue(input.r))),
        g: Math.max(0, Math.min(1, numberValue(input.g))),
        b: Math.max(0, Math.min(1, numberValue(input.b))),
        a: Math.max(0, Math.min(1, numberValue(input.a, 1))),
    };
}
function parsePaint(value) {
    const input = record(value);
    const spacing = record(input.spacing);
    return {
        type: stringValue(input.type, 'SOLID'),
        visible: booleanValue(input.visible, true),
        opacity: Math.max(0, Math.min(1, numberValue(input.opacity, 1))),
        blendMode: stringValue(input.blendMode) || undefined,
        color: parseColor(input.color),
        imageRef: stringValue(input.imageRef) || undefined,
        ...(input.imageTransform === undefined ? {} : {
            imageTransform: arrayValue(input.imageTransform).map((row) => arrayValue(row).map((value) => numberValue(value, Number.NaN))),
        }),
        ...(input.filters === undefined ? {} : {
            filters: Object.fromEntries(Object.entries(record(input.filters))
                .map(([key, value]) => [key, numberValue(value, Number.NaN)])),
        }),
        scaleMode: stringValue(input.scaleMode) || undefined,
        rotation: typeof input.rotation === 'number' ? numberValue(input.rotation) : undefined,
        sourceNodeId: stringValue(input.sourceNodeId) || undefined,
        tileType: stringValue(input.tileType) || undefined,
        scalingFactor: typeof input.scalingFactor === 'number'
            ? Math.max(0, numberValue(input.scalingFactor, 1))
            : undefined,
        spacing: Object.keys(spacing).length ? {
            x: numberValue(spacing.x),
            y: numberValue(spacing.y),
        } : undefined,
        horizontalAlignment: stringValue(input.horizontalAlignment) || undefined,
        verticalAlignment: stringValue(input.verticalAlignment) || undefined,
        gradientHandlePositions: arrayValue(input.gradientHandlePositions).map((item) => {
            const point = record(item);
            return { x: numberValue(point.x), y: numberValue(point.y) };
        }),
        gradientStops: arrayValue(input.gradientStops).map((item) => {
            var _a;
            const stop = record(item);
            return {
                position: Math.max(0, Math.min(1, numberValue(stop.position))),
                color: (_a = parseColor(stop.color)) !== null && _a !== void 0 ? _a : { r: 0, g: 0, b: 0, a: 1 },
            };
        }).sort((left, right) => left.position - right.position),
    };
}
function parseEffect(value) {
    const input = record(value);
    const offset = record(input.offset);
    return {
        type: stringValue(input.type),
        visible: booleanValue(input.visible, true),
        radius: numberValue(input.radius),
        spread: numberValue(input.spread),
        offset: { x: numberValue(offset.x), y: numberValue(offset.y) },
        color: parseColor(input.color),
    };
}
function parseTextStyle(value) {
    const input = record(value);
    return {
        fontFamily: stringValue(input.fontFamily) || undefined,
        fontPostScriptName: stringValue(input.fontPostScriptName) || undefined,
        fontWeight: numberValue(input.fontWeight, 400),
        fontSize: numberValue(input.fontSize, 16),
        textAlignHorizontal: stringValue(input.textAlignHorizontal, 'LEFT'),
        textAlignVertical: stringValue(input.textAlignVertical, 'TOP'),
        letterSpacing: numberValue(input.letterSpacing),
        textAutoResize: stringValue(input.textAutoResize, 'NONE'),
        textTruncation: stringValue(input.textTruncation, 'DISABLED'),
        maxLines: numberValue(input.maxLines),
    };
}
/** Explicit TEXT values, including empty values, override description metadata. */
function parsePrefabName(input, components) {
    const values = (properties, field) => {
        const names = [];
        for (const [key, value] of Object.entries(record(properties))) {
            if (!/^prefab(?:#\d+:\d+)?$/.test(key))
                continue;
            const property = record(value);
            if (property.type === 'TEXT' && typeof property[field] === 'string') {
                names.push(property[field].trim());
            }
        }
        return names;
    };
    const actual = values(input.componentProperties, 'value');
    // An explicitly empty instance value disables replacement. Definitions on
    // an INSTANCE are never a source of defaults, including malformed input.
    const candidates = actual.length ? actual
        : input.type === 'COMPONENT' || input.type === 'COMPONENT_SET'
            ? values(input.componentPropertyDefinitions, 'defaultValue') : [];
    const unique = [...new Set(candidates)];
    if (unique.length > 1) {
        throw new Error(`节点“${stringValue(input.name, stringValue(input.id))}”包含冲突的 prefab TEXT 组件参数，请保留一个明确值。`);
    }
    if (unique.length)
        return unique[0] || undefined;
    // Description belongs to the component, not an arbitrary visual layer or
    // ancestor. Remote instances use the exact metadata in this file response;
    // reading unpublished source-library descriptions would mix versions.
    const isDefinition = input.type === 'COMPONENT' || input.type === 'COMPONENT_SET';
    if (!isDefinition && input.type !== 'INSTANCE')
        return undefined;
    const metadataId = stringValue(isDefinition ? input.id : input.componentId);
    const metadata = metadataId && Object.prototype.hasOwnProperty.call(components, metadataId)
        ? components[metadataId] : undefined;
    const description = isDefinition && typeof input.description === 'string'
        ? input.description : metadata === null || metadata === void 0 ? void 0 : metadata.description;
    if (typeof description !== 'string')
        return undefined;
    const names = description.split(/\r\n?|\n/).flatMap((line) => {
        const match = /^prefab\s*[:=]\s*(.*)$/.exec(line.trim());
        return match ? [match[1].trim()] : [];
    });
    const described = [...new Set(names)];
    if (described.length > 1) {
        throw new Error(`节点“${stringValue(input.name, stringValue(input.id))}”包含冲突的 prefab 描述标记，请仅保留一个明确值。`);
    }
    return described[0] || undefined;
}
function parseCommonListSpacing(input) {
    const fixedGap = (value) => typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    const nonnegativeGap = (value) => {
        const gap = fixedGap(value);
        return gap !== undefined && gap >= 0 ? gap : undefined;
    };
    const mode = input.layoutMode;
    if (mode === 'GRID') {
        const x = nonnegativeGap(input.gridColumnGap);
        const y = nonnegativeGap(input.gridRowGap);
        return x === undefined && y === undefined ? undefined : { x, y };
    }
    if (mode !== 'HORIZONTAL' && mode !== 'VERTICAL')
        return undefined;
    const primary = input.primaryAxisAlignItems === 'SPACE_BETWEEN' ? undefined : fixedGap(input.itemSpacing);
    const cross = input.layoutWrap === 'WRAP' && input.counterAxisAlignContent !== 'SPACE_BETWEEN'
        ? nonnegativeGap(input.counterAxisSpacing) : undefined;
    if (primary === undefined && cross === undefined)
        return undefined;
    return mode === 'HORIZONTAL' ? { primary, x: primary, y: cross } : { primary, x: cross, y: primary };
}
function parseNode(value, components = {}) {
    const input = record(value);
    const id = stringValue(input.id);
    if (!id) {
        return null;
    }
    const constraints = record(input.constraints);
    const relativeTransform = arrayValue(input.relativeTransform)
        .map((row) => arrayValue(row).map((part) => numberValue(part)));
    const parsedTransform = relativeTransform.length === 2 ? relativeTransform : undefined;
    const cornerRadii = arrayValue(input.rectangleCornerRadii).map((part) => numberValue(part));
    const arcData = record(input.arcData);
    return {
        id,
        name: stringValue(input.name, DEFAULT_NODE_NAME),
        ...(record(record(input.sharedPluginData).cocosPrefabSync).root ? { optimizationFrame: true } : {}),
        type: stringValue(input.type, 'FRAME'),
        visible: booleanValue(input.visible, true),
        children: arrayValue(input.children)
            .map((child) => parseNode(child, components))
            .filter((child) => child !== null),
        absoluteBoundingBox: parseRect(input.absoluteBoundingBox),
        absoluteRenderBounds: parseRect(input.absoluteRenderBounds),
        size: parseSize(input.size),
        relativeTransform: parsedTransform,
        rotation: nodeRotationDegrees(input.rotation, parsedTransform),
        opacity: Math.max(0, Math.min(1, numberValue(input.opacity, 1))),
        blendMode: stringValue(input.blendMode) || undefined,
        clipsContent: booleanValue(input.clipsContent, false),
        isMask: booleanValue(input.isMask, false),
        maskType: stringValue(input.maskType) || undefined,
        componentId: stringValue(input.componentId) || undefined,
        prefabName: parsePrefabName(input, components),
        cornerRadius: typeof input.cornerRadius === 'number' ? numberValue(input.cornerRadius) : undefined,
        rectangleCornerRadii: cornerRadii.length === 4 ? cornerRadii : undefined,
        arcData: Object.keys(arcData).length ? {
            startingAngle: numberValue(arcData.startingAngle),
            endingAngle: numberValue(arcData.endingAngle),
            innerRadius: Math.max(0, numberValue(arcData.innerRadius)),
        } : undefined,
        fills: arrayValue(input.fills).map(parsePaint),
        strokes: arrayValue(input.strokes).map(parsePaint),
        strokeWeight: Math.max(0, numberValue(input.strokeWeight)),
        strokeAlign: stringValue(input.strokeAlign) || undefined,
        effects: arrayValue(input.effects).map(parseEffect),
        hasExportSettings: arrayValue(input.exportSettings).length > 0,
        characters: typeof input.characters === 'string' ? input.characters : undefined,
        style: input.style ? parseTextStyle(input.style) : undefined,
        layoutMode: stringValue(input.layoutMode) || undefined,
        commonListSpacing: parseCommonListSpacing(input),
        layoutWrap: stringValue(input.layoutWrap) || undefined,
        layoutPositioning: stringValue(input.layoutPositioning) || undefined,
        primaryAxisAlignItems: stringValue(input.primaryAxisAlignItems) || undefined,
        counterAxisAlignItems: stringValue(input.counterAxisAlignItems) || undefined,
        primaryAxisSizingMode: stringValue(input.primaryAxisSizingMode) || undefined,
        counterAxisSizingMode: stringValue(input.counterAxisSizingMode) || undefined,
        itemSpacing: numberValue(input.itemSpacing),
        counterAxisSpacing: numberValue(input.counterAxisSpacing),
        paddingLeft: numberValue(input.paddingLeft),
        paddingRight: numberValue(input.paddingRight),
        paddingTop: numberValue(input.paddingTop),
        paddingBottom: numberValue(input.paddingBottom),
        overflowDirection: stringValue(input.overflowDirection) || undefined,
        constraints: Object.keys(constraints).length ? {
            horizontal: stringValue(constraints.horizontal) || undefined,
            vertical: stringValue(constraints.vertical) || undefined,
        } : undefined,
    };
}
function collect(roots) {
    const nodeById = new Map();
    const fonts = new Set();
    const visit = (node) => {
        var _a;
        nodeById.set(node.id, node);
        if ((_a = node.style) === null || _a === void 0 ? void 0 : _a.fontFamily) {
            fonts.add(node.style.fontFamily);
        }
        node.children.forEach(visit);
    };
    roots.forEach(visit);
    return { nodeById, fonts: [...fonts].sort((a, b) => a.localeCompare(b)) };
}
function parseDocument(payload, sourceUrl, fileKey, requestedNodeId) {
    var _a;
    let roots = [];
    let fileName = stringValue(payload.name, 'Figma Document');
    const components = {};
    const componentSets = {};
    const addComponents = (value, target = components) => {
        for (const [id, raw] of Object.entries(record(value))) {
            if (!raw || typeof raw !== 'object' || Array.isArray(raw))
                continue;
            const metadata = record(raw);
            const entry = {};
            if (typeof metadata.key === 'string' && metadata.key.trim())
                entry.key = metadata.key.trim();
            if (typeof metadata.name === 'string')
                entry.name = metadata.name.trim();
            if (typeof metadata.componentSetId === 'string' && metadata.componentSetId.trim()) {
                entry.componentSetId = metadata.componentSetId.trim();
            }
            if (typeof metadata.remote === 'boolean')
                entry.remote = metadata.remote;
            if (typeof metadata.description === 'string')
                entry.description = metadata.description;
            Object.defineProperty(target, id, { enumerable: true, configurable: true,
                writable: true, value: { ...target[id], ...entry } });
        }
    };
    addComponents(payload.components);
    addComponents(payload.componentSets, componentSets);
    const nodes = record(payload.nodes);
    if (requestedNodeId && Object.keys(nodes).length) {
        const entry = record((_a = nodes[requestedNodeId]) !== null && _a !== void 0 ? _a : Object.values(nodes)[0]);
        addComponents(entry.components);
        addComponents(entry.componentSets, componentSets);
        const documentNode = parseNode(entry.document, { ...componentSets, ...components });
        if (documentNode) {
            roots = [documentNode];
        }
        fileName = stringValue(entry.name, fileName);
    }
    else {
        const document = record(payload.document);
        const metadata = { ...componentSets, ...components };
        roots = arrayValue(document.children)
            .map((root) => parseNode(root, metadata))
            .filter((node) => node !== null);
    }
    if (!roots.length) {
        throw new Error('Figma 文件中没有可导入的节点。');
    }
    const collected = collect(roots);
    // Full-file and Section responses can contain a local definition even if
    // its metadata lacks a name. Retain it before splitting into frame sessions.
    for (const node of collected.nodeById.values()) {
        if (node.type !== 'COMPONENT' || node.name === DEFAULT_NODE_NAME || !node.name.trim())
            continue;
        const entry = components[node.id];
        if (!(entry === null || entry === void 0 ? void 0 : entry.remote) && !(entry === null || entry === void 0 ? void 0 : entry.name))
            addComponents({ [node.id]: { name: node.name } });
    }
    return {
        fileKey,
        fileName,
        sourceUrl,
        sourceNodeId: requestedNodeId,
        roots,
        nodeById: collected.nodeById,
        tree: (0, analyzer_1.analyzeTree)(roots),
        fonts: collected.fonts,
        ...(Object.keys(components).length ? { components } : {}),
    };
}
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoicGFyc2VyLmpzIiwic291cmNlUm9vdCI6IiIsInNvdXJjZXMiOlsiLi4vLi4vc291cmNlL2ZpZ21hL3BhcnNlci50cyJdLCJuYW1lcyI6W10sIm1hcHBpbmdzIjoiOztBQThEQSxrREFlQztBQTZKRCw4QkFzRUM7QUFnQkQsc0NBcUVDO0FBM1hELHlDQUF5QztBQUl6QyxNQUFNLGlCQUFpQixHQUFHLFlBQVksQ0FBQztBQUV2QyxTQUFTLE1BQU0sQ0FBQyxLQUFjO0lBQzFCLE9BQU8sS0FBSyxJQUFJLE9BQU8sS0FBSyxLQUFLLFFBQVEsQ0FBQyxDQUFDLENBQUMsS0FBc0IsQ0FBQyxDQUFDLENBQUMsRUFBRSxDQUFDO0FBQzVFLENBQUM7QUFFRCxTQUFTLFdBQVcsQ0FBQyxLQUFjLEVBQUUsUUFBUSxHQUFHLENBQUM7SUFDN0MsT0FBTyxPQUFPLEtBQUssS0FBSyxRQUFRLElBQUksTUFBTSxDQUFDLFFBQVEsQ0FBQyxLQUFLLENBQUMsQ0FBQyxDQUFDLENBQUMsS0FBSyxDQUFDLENBQUMsQ0FBQyxRQUFRLENBQUM7QUFDbEYsQ0FBQztBQUVELFNBQVMsV0FBVyxDQUFDLEtBQWMsRUFBRSxRQUFRLEdBQUcsRUFBRTtJQUM5QyxPQUFPLE9BQU8sS0FBSyxLQUFLLFFBQVEsQ0FBQyxDQUFDLENBQUMsS0FBSyxDQUFDLENBQUMsQ0FBQyxRQUFRLENBQUM7QUFDeEQsQ0FBQztBQUVELFNBQVMsWUFBWSxDQUFDLEtBQWMsRUFBRSxRQUFpQjtJQUNuRCxPQUFPLE9BQU8sS0FBSyxLQUFLLFNBQVMsQ0FBQyxDQUFDLENBQUMsS0FBSyxDQUFDLENBQUMsQ0FBQyxRQUFRLENBQUM7QUFDekQsQ0FBQztBQUVELFNBQVMsVUFBVSxDQUFDLEtBQWM7SUFDOUIsT0FBTyxLQUFLLENBQUMsT0FBTyxDQUFDLEtBQUssQ0FBQyxDQUFDLENBQUMsQ0FBQyxLQUFLLENBQUMsQ0FBQyxDQUFDLEVBQUUsQ0FBQztBQUM3QyxDQUFDO0FBRUQsU0FBUyxTQUFTLENBQUMsS0FBYztJQUM3QixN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bnQiOlsiaW1wb3J0IHR5cGUge1xyXG4gICAgQ29tbW9uTGlzdFNwYWNpbmcsXHJcbiAgICBEb2N1bWVudFNlc3Npb24sXHJcbiAgICBGaWdtYUNvbG9yLFxyXG4gICAgRmlnbWFFZmZlY3QsXHJcbiAgICBGaWdtYU5vZGUsXHJcbiAgICBGaWdtYVBhaW50LFxyXG4gICAgRmlnbWFUZXh0U3R5bGUsXHJcbiAgICBSZWN0LFxyXG59IGZyb20gJy4uL3R5cGVzJztcclxuaW1wb3J0IHsgYW5hbHl6ZVRyZWUgfSBmcm9tICcuL2FuYWx5emVyJztcclxuXHJcbnR5cGUgVW5rbm93blJlY29yZCA9IFJlY29yZDxzdHJpbmcsIHVua25vd24+O1xyXG50eXBlIENvbXBvbmVudE1ldGFkYXRhID0gTm9uTnVsbGFibGU8RG9jdW1lbnRTZXNzaW9uWydjb21wb25lbnRzJ10+O1xyXG5jb25zdCBERUZBVUxUX05PREVfTkFNRSA9ICdGaWdtYSBOb2RlJztcclxuXHJcbmZ1bmN0aW9uIHJlY29yZCh2YWx1ZTogdW5rbm93bik6IFVua25vd25SZWNvcmQge1xyXG4gICAgcmV0dXJuIHZhbHVlICYmIHR5cGVvZiB2YWx1ZSA9PT0gJ29iamVjdCcgPyB2YWx1ZSBhcyBVbmtub3duUmVjb3JkIDoge307XHJcbn1cclxuXHJcbmZ1bmN0aW9uIG51bWJlclZhbHVlKHZhbHVlOiB1bmtub3duLCBmYWxsYmFjayA9IDApOiBudW1iZXIge1xyXG4gICAgcmV0dXJuIHR5cGVvZiB2YWx1ZSA9PT0gJ251bWJlcicgJiYgTnVtYmVyLmlzRmluaXRlKHZhbHVlKSA/IHZhbHVlIDogZmFsbGJhY2s7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHN0cmluZ1ZhbHVlKHZhbHVlOiB1bmtub3duLCBmYWxsYmFjayA9ICcnKTogc3RyaW5nIHtcclxuICAgIHJldHVybiB0eXBlb2YgdmFsdWUgPT09ICdzdHJpbmcnID8gdmFsdWUgOiBmYWxsYmFjaztcclxufVxyXG5cclxuZnVuY3Rpb24gYm9vbGVhblZhbHVlKHZhbHVlOiB1bmtub3duLCBmYWxsYmFjazogYm9vbGVhbik6IGJvb2xlYW4ge1xyXG4gICAgcmV0dXJuIHR5cGVvZiB2YWx1ZSA9PT0gJ2Jvb2xlYW4nID8gdmFsdWUgOiBmYWxsYmFjaztcclxufVxyXG5cclxuZnVuY3Rpb24gYXJyYXlWYWx1ZSh2YWx1ZTogdW5rbm93bik6IHVua25vd25bXSB7XHJcbiAgICByZXR1cm4gQXJyYXkuaXNBcnJheSh2YWx1ZSkgPyB2YWx1ZSA6IFtdO1xyXG59XHJcblxyXG5mdW5jdGlvbiBwYXJzZVJlY3QodmFsdWU6IHVua25vd24pOiBSZWN0IHwgdW5kZWZpbmVkIHtcclxuICAgIGNvbnN0IGlucHV0ID0gcmVjb3JkKHZhbHVlKTtcclxuICAgIGNvbnN0IHdpZHRoID0gbnVtYmVyVmFsdWUoaW5wdXQud2lkdGgsIE51bWJlci5OYU4pO1xyXG4gICAgY29uc3QgaGVpZ2h0ID0gbnVtYmVyVmFsdWUoaW5wdXQuaGVpZ2h0LCBOdW1iZXIuTmFOKTtcclxuICAgIGNvbnN0IHggPSBudW1iZXJWYWx1ZShpbnB1dC54LCBOdW1iZXIuTmFOKTtcclxuICAgIGNvbnN0IHkgPSBudW1iZXJWYWx1ZShpbnB1dC55LCBOdW1iZXIuTmFOKTtcclxuICAgIGlmICghW3gsIHksIHdpZHRoLCBoZWlnaHRdLmV2ZXJ5KE51bWJlci5pc0Zpbml0ZSkgfHwgd2lkdGggPCAwIHx8IGhlaWdodCA8IDApIHtcclxuICAgICAgICByZXR1cm4gdW5kZWZpbmVkO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIHsgeCwgeSwgd2lkdGgsIGhlaWdodCB9O1xyXG59XHJcblxyXG5mdW5jdGlvbiBwYXJzZVNpemUodmFsdWU6IHVua25vd24pOiB7IHdpZHRoOiBudW1iZXI7IGhlaWdodDogbnVtYmVyIH0gfCB1bmRlZmluZWQge1xyXG4gICAgY29uc3QgaW5wdXQgPSByZWNvcmQodmFsdWUpO1xyXG4gICAgY29uc3Qgd2lkdGggPSBudW1iZXJWYWx1ZShpbnB1dC54LCBOdW1iZXIuTmFOKTtcclxuICAgIGNvbnN0IGhlaWdodCA9IG51bWJlclZhbHVlKGlucHV0LnksIE51bWJlci5OYU4pO1xyXG4gICAgaWYgKCFbd2lkdGgsIGhlaWdodF0uZXZlcnkoTnVtYmVyLmlzRmluaXRlKSB8fCB3aWR0aCA8IDAgfHwgaGVpZ2h0IDwgMCkge1xyXG4gICAgICAgIHJldHVybiB1bmRlZmluZWQ7XHJcbiAgICB9XHJcbiAgICByZXR1cm4geyB3aWR0aCwgaGVpZ2h0IH07XHJcbn1cclxuXHJcbi8qKlxyXG4gKiBGaWdtYSBSRVNUIOeahCByb3RhdGlvbiDmlbDlgLzmmK/lvKfluqbvvJtnZW9tZXRyeT1wYXRocyDlkIzml7bmj5DkvpvnmoTnn6npmLXmmK/mm7RcclxuICog56iz5a6a55qE5LqL5a6e5p2l5rqQ44CC55+p6Zi15YWs5byP5LiOIEZpZ21hIHJvdGF0aW9uIOWxnuaAp+S4gOiHtO+8mmF0YW4yKC1tMTAsbTAwKeOAglxyXG4gKi9cclxuZXhwb3J0IGZ1bmN0aW9uIG5vZGVSb3RhdGlvbkRlZ3JlZXMoXHJcbiAgICByYXdSb3RhdGlvbjogdW5rbm93bixcclxuICAgIHJlbGF0aXZlVHJhbnNmb3JtOiBudW1iZXJbXVtdIHwgdW5kZWZpbmVkLFxyXG4pOiBudW1iZXIge1xyXG4gICAgY29uc3QgbTAwID0gcmVsYXRpdmVUcmFuc2Zvcm0/LlswXT8uWzBdO1xyXG4gICAgY29uc3QgbTEwID0gcmVsYXRpdmVUcmFuc2Zvcm0/LlsxXT8uWzBdO1xyXG4gICAgY29uc3QgcmFkaWFucyA9IE51bWJlci5pc0Zpbml0ZShtMDApICYmIE51bWJlci5pc0Zpbml0ZShtMTApXHJcbiAgICAgICAgPyBNYXRoLmF0YW4yKC1OdW1iZXIobTEwKSwgTnVtYmVyKG0wMCkpXHJcbiAgICAgICAgOiBudW1iZXJWYWx1ZShyYXdSb3RhdGlvbik7XHJcbiAgICBsZXQgZGVncmVlcyA9IHJhZGlhbnMgKiAxODAgLyBNYXRoLlBJO1xyXG4gICAgaWYgKE1hdGguYWJzKGRlZ3JlZXMpIDwgMWUtMTApIHJldHVybiAwO1xyXG4gICAgaWYgKE1hdGguYWJzKE1hdGguYWJzKGRlZ3JlZXMpIC0gMTgwKSA8IDFlLTEwKSByZXR1cm4gMTgwO1xyXG4gICAgaWYgKGRlZ3JlZXMgPiAxODApIGRlZ3JlZXMgLT0gMzYwO1xyXG4gICAgaWYgKGRlZ3JlZXMgPD0gLTE4MCkgZGVncmVlcyArPSAzNjA7XHJcbiAgICByZXR1cm4gZGVncmVlcztcclxufVxyXG5cclxuZnVuY3Rpb24gcGFyc2VDb2xvcih2YWx1ZTogdW5rbm93bik6IEZpZ21hQ29sb3IgfCB1bmRlZmluZWQge1xyXG4gICAgY29uc3QgaW5wdXQgPSByZWNvcmQodmFsdWUpO1xyXG4gICAgaWYgKCFbJ3InLCAnZycsICdiJ10uZXZlcnkoKGtleSkgPT4gdHlwZW9mIGlucHV0W2tleV0gPT09ICdudW1iZXInKSkge1xyXG4gICAgICAgIHJldHVybiB1bmRlZmluZWQ7XHJcbiAgICB9XHJcbiAgICByZXR1cm4ge1xyXG4gICAgICAgIHI6IE1hdGgubWF4KDAsIE1hdGgubWluKDEsIG51bWJlclZhbHVlKGlucHV0LnIpKSksXHJcbiAgICAgICAgZzogTWF0aC5tYXgoMCwgTWF0aC5taW4oMSwgbnVtYmVyVmFsdWUoaW5wdXQuZykpKSxcclxuICAgICAgICBiOiBNYXRoLm1heCgwLCBNYXRoLm1pbigxLCBudW1iZXJWYWx1ZShpbnB1dC5iKSkpLFxyXG4gICAgICAgIGE6IE1hdGgubWF4KDAsIE1hdGgubWluKDEsIG51bWJlclZhbHVlKGlucHV0LmEsIDEpKSksXHJcbiAgICB9O1xyXG59XHJcblxyXG5mdW5jdGlvbiBwYXJzZVBhaW50KHZhbHVlOiB1bmtub3duKTogRmlnbWFQYWludCB7XHJcbiAgICBjb25zdCBpbnB1dCA9IHJlY29yZCh2YWx1ZSk7XHJcbiAgICBjb25zdCBzcGFjaW5nID0gcmVjb3JkKGlucHV0LnNwYWNpbmcpO1xyXG4gICAgcmV0dXJuIHtcclxuICAgICAgICB0eXBlOiBzdHJpbmdWYWx1ZShpbnB1dC50eXBlLCAnU09MSUQnKSxcclxuICAgICAgICB2aXNpYmxlOiBib29sZWFuVmFsdWUoaW5wdXQudmlzaWJsZSwgdHJ1ZSksXHJcbiAgICAgICAgb3BhY2l0eTogTWF0aC5tYXgoMCwgTWF0aC5taW4oMSwgbnVtYmVyVmFsdWUoaW5wdXQub3BhY2l0eSwgMSkpKSxcclxuICAgICAgICBibGVuZE1vZGU6IHN0cmluZ1ZhbHVlKGlucHV0LmJsZW5kTW9kZSkgfHwgdW5kZWZpbmVkLFxyXG4gICAgICAgIGNvbG9yOiBwYXJzZUNvbG9yKGlucHV0LmNvbG9yKSxcclxuICAgICAgICBpbWFnZVJlZjogc3RyaW5nVmFsdWUoaW5wdXQuaW1hZ2VSZWYpIHx8IHVuZGVmaW5lZCxcclxuICAgICAgICAuLi4oaW5wdXQuaW1hZ2VUcmFuc2Zvcm0gPT09IHVuZGVmaW5lZCA/IHt9IDoge1xyXG4gICAgICAgICAgICBpbWFnZVRyYW5zZm9ybTogYXJyYXlWYWx1ZShpbnB1dC5pbWFnZVRyYW5zZm9ybSkubWFwKChyb3cpID0+XHJcbiAgICAgICAgICAgICAgICBhcnJheVZhbHVlKHJvdykubWFwKCh2YWx1ZSkgPT4gbnVtYmVyVmFsdWUodmFsdWUsIE51bWJlci5OYU4pKSksXHJcbiAgICAgICAgfSksXHJcbiAgICAgICAgLi4uKGlucHV0LmZpbHRlcnMgPT09IHVuZGVmaW5lZCA/IHt9IDoge1xyXG4gICAgICAgICAgICBmaWx0ZXJzOiBPYmplY3QuZnJvbUVudHJpZXMoT2JqZWN0LmVudHJpZXMocmVjb3JkKGlucHV0LmZpbHRlcnMpKVxyXG4gICAgICAgICAgICAgICAgLm1hcCgoW2tleSwgdmFsdWVdKSA9PiBba2V5LCBudW1iZXJWYWx1ZSh2YWx1ZSwgTnVtYmVyLk5hTildKSksXHJcbiAgICAgICAgfSksXHJcbiAgICAgICAgc2NhbGVNb2RlOiBzdHJpbmdWYWx1ZShpbnB1dC5zY2FsZU1vZGUpIHx8IHVuZGVmaW5lZCxcclxuICAgICAgICByb3RhdGlvbjogdHlwZW9mIGlucHV0LnJvdGF0aW9uID09PSAnbnVtYmVyJyA/IG51bWJlclZhbHVlKGlucHV0LnJvdGF0aW9uKSA6IHVuZGVmaW5lZCxcclxuICAgICAgICBzb3VyY2VOb2RlSWQ6IHN0cmluZ1ZhbHVlKGlucHV0LnNvdXJjZU5vZGVJZCkgfHwgdW5kZWZpbmVkLFxyXG4gICAgICAgIHRpbGVUeXBlOiBzdHJpbmdWYWx1ZShpbnB1dC50aWxlVHlwZSkgfHwgdW5kZWZpbmVkLFxyXG4gICAgICAgIHNjYWxpbmdGYWN0b3I6IHR5cGVvZiBpbnB1dC5zY2FsaW5nRmFjdG9yID09PSAnbnVtYmVyJ1xyXG4gICAgICAgICAgICA/IE1hdGgubWF4KDAsIG51bWJlclZhbHVlKGlucHV0LnNjYWxpbmdGYWN0b3IsIDEpKVxyXG4gICAgICAgICAgICA6IHVuZGVmaW5lZCxcclxuICAgICAgICBzcGFjaW5nOiBPYmplY3Qua2V5cyhzcGFjaW5nKS5sZW5ndGggPyB7XHJcbiAgICAgICAgICAgIHg6IG51bWJlclZhbHVlKHNwYWNpbmcueCksXHJcbiAgICAgICAgICAgIHk6IG51bWJlclZhbHVlKHNwYWNpbmcueSksXHJcbiAgICAgICAgfSA6IHVuZGVmaW5lZCxcclxuICAgICAgICBob3Jpem9udGFsQWxpZ25tZW50OiBzdHJpbmdWYWx1ZShpbnB1dC5ob3Jpem9udGFsQWxpZ25tZW50KSB8fCB1bmRlZmluZWQsXHJcbiAgICAgICAgdmVydGljYWxBbGlnbm1lbnQ6IHN0cmluZ1ZhbHVlKGlucHV0LnZlcnRpY2FsQWxpZ25tZW50KSB8fCB1bmRlZmluZWQsXHJcbiAgICAgICAgZ3JhZGllbnRIYW5kbGVQb3NpdGlvbnM6IGFycmF5VmFsdWUoaW5wdXQuZ3JhZGllbnRIYW5kbGVQb3NpdGlvbnMpLm1hcCgoaXRlbSkgPT4ge1xyXG4gICAgICAgICAgICBjb25zdCBwb2ludCA9IHJlY29yZChpdGVtKTtcclxuICAgICAgICAgICAgcmV0dXJuIHsgeDogbnVtYmVyVmFsdWUocG9pbnQueCksIHk6IG51bWJlclZhbHVlKHBvaW50LnkpIH07XHJcbiAgICAgICAgfSksXHJcbiAgICAgICAgZ3JhZGllbnRTdG9wczogYXJyYXlWYWx1ZShpbnB1dC5ncmFkaWVudFN0b3BzKS5tYXAoKGl0ZW0pID0+IHtcclxuICAgICAgICAgICAgY29uc3Qgc3RvcCA9IHJlY29yZChpdGVtKTtcclxuICAgICAgICAgICAgcmV0dXJuIHtcclxuICAgICAgICAgICAgICAgIHBvc2l0aW9uOiBNYXRoLm1heCgwLCBNYXRoLm1pbigxLCBudW1iZXJWYWx1ZShzdG9wLnBvc2l0aW9uKSkpLFxyXG4gICAgICAgICAgICAgICAgY29sb3I6IHBhcnNlQ29sb3Ioc3RvcC5jb2xvcikgPz8geyByOiAwLCBnOiAwLCBiOiAwLCBhOiAxIH0sXHJcbiAgICAgICAgICAgIH07XHJcbiAgICAgICAgfSkuc29ydCgobGVmdCwgcmlnaHQpID0+IGxlZnQucG9zaXRpb24gLSByaWdodC5wb3NpdGlvbiksXHJcbiAgICB9O1xyXG59XHJcblxyXG5mdW5jdGlvbiBwYXJzZUVmZmVjdCh2YWx1ZTogdW5rbm93bik6IEZpZ21hRWZmZWN0IHtcclxuICAgIGNvbnN0IGlucHV0ID0gcmVjb3JkKHZhbHVlKTtcclxuICAgIGNvbnN0IG9mZnNldCA9IHJlY29yZChpbnB1dC5vZmZzZXQpO1xyXG4gICAgcmV0dXJuIHtcclxuICAgICAgICB0eXBlOiBzdHJpbmdWYWx1ZShpbnB1dC50eXBlKSxcclxuICAgICAgICB2aXNpYmxlOiBib29sZWFuVmFsdWUoaW5wdXQudmlzaWJsZSwgdHJ1ZSksXHJcbiAgICAgICAgcmFkaXVzOiBudW1iZXJWYWx1ZShpbnB1dC5yYWRpdXMpLFxyXG4gICAgICAgIHNwcmVhZDogbnVtYmVyVmFsdWUoaW5wdXQuc3ByZWFkKSxcclxuICAgICAgICBvZmZzZXQ6IHsgeDogbnVtYmVyVmFsdWUob2Zmc2V0LngpLCB5OiBudW1iZXJWYWx1ZShvZmZzZXQueSkgfSxcclxuICAgICAgICBjb2xvcjogcGFyc2VDb2xvcihpbnB1dC5jb2xvciksXHJcbiAgICB9O1xyXG59XHJcblxyXG5mdW5jdGlvbiBwYXJzZVRleHRTdHlsZSh2YWx1ZTogdW5rbm93bik6IEZpZ21hVGV4dFN0eWxlIHtcclxuICAgIGNvbnN0IGlucHV0ID0gcmVjb3JkKHZhbHVlKTtcclxuICAgIHJldHVybiB7XHJcbiAgICAgICAgZm9udEZhbWlseTogc3RyaW5nVmFsdWUoaW5wdXQuZm9udEZhbWlseSkgfHwgdW5kZWZpbmVkLFxyXG4gICAgICAgIGZvbnRQb3N0U2NyaXB0TmFtZTogc3RyaW5nVmFsdWUoaW5wdXQuZm9udFBvc3RTY3JpcHROYW1lKSB8fCB1bmRlZmluZWQsXHJcbiAgICAgICAgZm9udFdlaWdodDogbnVtYmVyVmFsdWUoaW5wdXQuZm9udFdlaWdodCwgNDAwKSxcclxuICAgICAgICBmb250U2l6ZTogbnVtYmVyVmFsdWUoaW5wdXQuZm9udFNpemUsIDE2KSxcclxuICAgICAgICB0ZXh0QWxpZ25Ib3Jpem9udGFsOiBzdHJpbmdWYWx1ZShpbnB1dC50ZXh0QWxpZ25Ib3Jpem9udGFsLCAnTEVGVCcpLFxyXG4gICAgICAgIHRleHRBbGlnblZlcnRpY2FsOiBzdHJpbmdWYWx1ZShpbnB1dC50ZXh0QWxpZ25WZXJ0aWNhbCwgJ1RPUCcpLFxyXG4gICAgICAgIGxldHRlclNwYWNpbmc6IG51bWJlclZhbHVlKGlucHV0LmxldHRlclNwYWNpbmcpLFxyXG4gICAgICAgIHRleHRBdXRvUmVzaXplOiBzdHJpbmdWYWx1ZShpbnB1dC50ZXh0QXV0b1Jlc2l6ZSwgJ05PTkUnKSxcclxuICAgICAgICB0ZXh0VHJ1bmNhdGlvbjogc3RyaW5nVmFsdWUoaW5wdXQudGV4dFRydW5jYXRpb24sICdESVNBQkxFRCcpLFxyXG4gICAgICAgIG1heExpbmVzOiBudW1iZXJWYWx1ZShpbnB1dC5tYXhMaW5lcyksXHJcbiAgICB9O1xyXG59XHJcblxyXG4vKiogRXhwbGljaXQgVEVYVCB2YWx1ZXMsIGluY2x1ZGluZyBlbXB0eSB2YWx1ZXMsIG92ZXJyaWRlIGRlc2NyaXB0aW9uIG1ldGFkYXRhLiAqL1xyXG5mdW5jdGlvbiBwYXJzZVByZWZhYk5hbWUoaW5wdXQ6IFVua25vd25SZWNvcmQsIGNvbXBvbmVudHM6IENvbXBvbmVudE1ldGFkYXRhKTogc3RyaW5nIHwgdW5kZWZpbmVkIHtcclxuICAgIGNvbnN0IHZhbHVlcyA9IChwcm9wZXJ0aWVzOiB1bmtub3duLCBmaWVsZDogJ3ZhbHVlJyB8ICdkZWZhdWx0VmFsdWUnKTogc3RyaW5nW10gPT4ge1xyXG4gICAgICAgIGNvbnN0IG5hbWVzOiBzdHJpbmdbXSA9IFtdO1xyXG4gICAgICAgIGZvciAoY29uc3QgW2tleSwgdmFsdWVdIG9mIE9iamVjdC5lbnRyaWVzKHJlY29yZChwcm9wZXJ0aWVzKSkpIHtcclxuICAgICAgICAgICAgaWYgKCEvXnByZWZhYig/OiNcXGQrOlxcZCspPyQvLnRlc3Qoa2V5KSkgY29udGludWU7XHJcbiAgICAgICAgICAgIGNvbnN0IHByb3BlcnR5ID0gcmVjb3JkKHZhbHVlKTtcclxuICAgICAgICAgICAgaWYgKHByb3BlcnR5LnR5cGUgPT09ICdURVhUJyAmJiB0eXBlb2YgcHJvcGVydHlbZmllbGRdID09PSAnc3RyaW5nJykge1xyXG4gICAgICAgICAgICAgICAgbmFtZXMucHVzaCgocHJvcGVydHlbZmllbGRdIGFzIHN0cmluZykudHJpbSgpKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgIH1cclxuICAgICAgICByZXR1cm4gbmFtZXM7XHJcbiAgICB9O1xyXG4gICAgY29uc3QgYWN0dWFsID0gdmFsdWVzKGlucHV0LmNvbXBvbmVudFByb3BlcnRpZXMsICd2YWx1ZScpO1xyXG4gICAgLy8gQW4gZXhwbGljaXRseSBlbXB0eSBpbnN0YW5jZSB2YWx1ZSBkaXNhYmxlcyByZXBsYWNlbWVudC4gRGVmaW5pdGlvbnMgb25cclxuICAgIC8vIGFuIElOU1RBTkNFIGFyZSBuZXZlciBhIHNvdXJjZSBvZiBkZWZhdWx0cywgaW5jbHVkaW5nIG1hbGZvcm1lZCBpbnB1dC5cclxuICAgIGNvbnN0IGNhbmRpZGF0ZXMgPSBhY3R1YWwubGVuZ3RoID8gYWN0dWFsXHJcbiAgICAgICAgOiBpbnB1dC50eXBlID09PSAnQ09NUE9ORU5UJyB8fCBpbnB1dC50eXBlID09PSAnQ09NUE9ORU5UX1NFVCdcclxuICAgICAgICAgICAgPyB2YWx1ZXMoaW5wdXQuY29tcG9uZW50UHJvcGVydHlEZWZpbml0aW9ucywgJ2RlZmF1bHRWYWx1ZScpIDogW107XHJcbiAgICBjb25zdCB1bmlxdWUgPSBbLi4ubmV3IFNldChjYW5kaWRhdGVzKV07XHJcbiAgICBpZiAodW5pcXVlLmxlbmd0aCA+IDEpIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoYOiKgueCueKAnCR7c3RyaW5nVmFsdWUoaW5wdXQubmFtZSwgc3RyaW5nVmFsdWUoaW5wdXQuaWQpKX3igJ3ljIXlkKvlhrLnqoHnmoQgcHJlZmFiIFRFWFQg57uE5Lu25Y+C5pWw77yM6K+35L+d55WZ5LiA5Liq5piO56Gu5YC844CCYCk7XHJcbiAgICB9XHJcbiAgICBpZiAodW5pcXVlLmxlbmd0aCkgcmV0dXJuIHVuaXF1ZVswXSB8fCB1bmRlZmluZWQ7XHJcblxyXG4gICAgLy8gRGVzY3JpcHRpb24gYmVsb25ncyB0byB0aGUgY29tcG9uZW50LCBub3QgYW4gYXJiaXRyYXJ5IHZpc3VhbCBsYXllciBvclxyXG4gICAgLy8gYW5jZXN0b3IuIFJlbW90ZSBpbnN0YW5jZXMgdXNlIHRoZSBleGFjdCBtZXRhZGF0YSBpbiB0aGlzIGZpbGUgcmVzcG9uc2U7XHJcbiAgICAvLyByZWFkaW5nIHVucHVibGlzaGVkIHNvdXJjZS1saWJyYXJ5IGRlc2NyaXB0aW9ucyB3b3VsZCBtaXggdmVyc2lvbnMuXHJcbiAgICBjb25zdCBpc0RlZmluaXRpb24gPSBpbnB1dC50eXBlID09PSAnQ09NUE9ORU5UJyB8fCBpbnB1dC50eXBlID09PSAnQ09NUE9ORU5UX1NFVCc7XHJcbiAgICBpZiAoIWlzRGVmaW5pdGlvbiAmJiBpbnB1dC50eXBlICE9PSAnSU5TVEFOQ0UnKSByZXR1cm4gdW5kZWZpbmVkO1xyXG4gICAgY29uc3QgbWV0YWRhdGFJZCA9IHN0cmluZ1ZhbHVlKGlzRGVmaW5pdGlvbiA/IGlucHV0LmlkIDogaW5wdXQuY29tcG9uZW50SWQpO1xyXG4gICAgY29uc3QgbWV0YWRhdGEgPSBtZXRhZGF0YUlkICYmIE9iamVjdC5wcm90b3R5cGUuaGFzT3duUHJvcGVydHkuY2FsbChjb21wb25lbnRzLCBtZXRhZGF0YUlkKVxyXG4gICAgICAgID8gY29tcG9uZW50c1ttZXRhZGF0YUlkXSA6IHVuZGVmaW5lZDtcclxuICAgIGNvbnN0IGRlc2NyaXB0aW9uID0gaXNEZWZpbml0aW9uICYmIHR5cGVvZiBpbnB1dC5kZXNjcmlwdGlvbiA9PT0gJ3N0cmluZydcclxuICAgICAgICA/IGlucHV0LmRlc2NyaXB0aW9uIDogbWV0YWRhdGE/LmRlc2NyaXB0aW9uO1xyXG4gICAgaWYgKHR5cGVvZiBkZXNjcmlwdGlvbiAhPT0gJ3N0cmluZycpIHJldHVybiB1bmRlZmluZWQ7XHJcbiAgICBjb25zdCBuYW1lcyA9IGRlc2NyaXB0aW9uLnNwbGl0KC9cXHJcXG4/fFxcbi8pLmZsYXRNYXAoKGxpbmUpID0+IHtcclxuICAgICAgICBjb25zdCBtYXRjaCA9IC9ecHJlZmFiXFxzKls6PV1cXHMqKC4qKSQvLmV4ZWMobGluZS50cmltKCkpO1xyXG4gICAgICAgIHJldHVybiBtYXRjaCA/IFttYXRjaFsxXS50cmltKCldIDogW107XHJcbiAgICB9KTtcclxuICAgIGNvbnN0IGRlc2NyaWJlZCA9IFsuLi5uZXcgU2V0KG5hbWVzKV07XHJcbiAgICBpZiAoZGVzY3JpYmVkLmxlbmd0aCA+IDEpIHtcclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoYOiKgueCueKAnCR7c3RyaW5nVmFsdWUoaW5wdXQubmFtZSwgc3RyaW5nVmFsdWUoaW5wdXQuaWQpKX3igJ3ljIXlkKvlhrLnqoHnmoQgcHJlZmFiIOaPj+i/sOagh+iusO+8jOivt+S7heS/neeVmeS4gOS4quaYjuehruWAvOOAgmApO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIGRlc2NyaWJlZFswXSB8fCB1bmRlZmluZWQ7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHBhcnNlQ29tbW9uTGlzdFNwYWNpbmcoaW5wdXQ6IFJlY29yZDxzdHJpbmcsIHVua25vd24+KTogQ29tbW9uTGlzdFNwYWNpbmcgfCB1bmRlZmluZWQge1xyXG4gICAgY29uc3QgZml4ZWRHYXAgPSAodmFsdWU6IHVua25vd24pOiBudW1iZXIgfCB1bmRlZmluZWQgPT5cclxuICAgICAgICB0eXBlb2YgdmFsdWUgPT09ICdudW1iZXInICYmIE51bWJlci5pc0Zpbml0ZSh2YWx1ZSkgPyB2YWx1ZSA6IHVuZGVmaW5lZDtcclxuICAgIGNvbnN0IG5vbm5lZ2F0aXZlR2FwID0gKHZhbHVlOiB1bmtub3duKTogbnVtYmVyIHwgdW5kZWZpbmVkID0+IHtcclxuICAgICAgICBjb25zdCBnYXAgPSBmaXhlZEdhcCh2YWx1ZSk7XHJcbiAgICAgICAgcmV0dXJuIGdhcCAhPT0gdW5kZWZpbmVkICYmIGdhcCA+PSAwID8gZ2FwIDogdW5kZWZpbmVkO1xyXG4gICAgfTtcclxuICAgIGNvbnN0IG1vZGUgPSBpbnB1dC5sYXlvdXRNb2RlO1xyXG4gICAgaWYgKG1vZGUgPT09ICdHUklEJykge1xyXG4gICAgICAgIGNvbnN0IHggPSBub25uZWdhdGl2ZUdhcChpbnB1dC5ncmlkQ29sdW1uR2FwKTtcclxuICAgICAgICBjb25zdCB5ID0gbm9ubmVnYXRpdmVHYXAoaW5wdXQuZ3JpZFJvd0dhcCk7XHJcbiAgICAgICAgcmV0dXJuIHggPT09IHVuZGVmaW5lZCAmJiB5ID09PSB1bmRlZmluZWQgPyB1bmRlZmluZWQgOiB7IHgsIHkgfTtcclxuICAgIH1cclxuICAgIGlmIChtb2RlICE9PSAnSE9SSVpPTlRBTCcgJiYgbW9kZSAhPT0gJ1ZFUlRJQ0FMJykgcmV0dXJuIHVuZGVmaW5lZDtcclxuICAgIGNvbnN0IHByaW1hcnkgPSBpbnB1dC5wcmltYXJ5QXhpc0FsaWduSXRlbXMgPT09ICdTUEFDRV9CRVRXRUVOJyA/IHVuZGVmaW5lZCA6IGZpeGVkR2FwKGlucHV0Lml0ZW1TcGFjaW5nKTtcclxuICAgIGNvbnN0IGNyb3NzID0gaW5wdXQubGF5b3V0V3JhcCA9PT0gJ1dSQVAnICYmIGlucHV0LmNvdW50ZXJBeGlzQWxpZ25Db250ZW50ICE9PSAnU1BBQ0VfQkVUV0VFTidcclxuICAgICAgICA/IG5vbm5lZ2F0aXZlR2FwKGlucHV0LmNvdW50ZXJBeGlzU3BhY2luZykgOiB1bmRlZmluZWQ7XHJcbiAgICBpZiAocHJpbWFyeSA9PT0gdW5kZWZpbmVkICYmIGNyb3NzID09PSB1bmRlZmluZWQpIHJldHVybiB1bmRlZmluZWQ7XHJcbiAgICByZXR1cm4gbW9kZSA9PT0gJ0hPUklaT05UQUwnID8geyBwcmltYXJ5LCB4OiBwcmltYXJ5LCB5OiBjcm9zcyB9IDogeyBwcmltYXJ5LCB4OiBjcm9zcywgeTogcHJpbWFyeSB9O1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gcGFyc2VOb2RlKHZhbHVlOiB1bmtub3duLCBjb21wb25lbnRzOiBDb21wb25lbnRNZXRhZGF0YSA9IHt9KTogRmlnbWFOb2RlIHwgbnVsbCB7XHJcbiAgICBjb25zdCBpbnB1dCA9IHJlY29yZCh2YWx1ZSk7XHJcbiAgICBjb25zdCBpZCA9IHN0cmluZ1ZhbHVlKGlucHV0LmlkKTtcclxuICAgIGlmICghaWQpIHtcclxuICAgICAgICByZXR1cm4gbnVsbDtcclxuICAgIH1cclxuXHJcbiAgICBjb25zdCBjb25zdHJhaW50cyA9IHJlY29yZChpbnB1dC5jb25zdHJhaW50cyk7XHJcbiAgICBjb25zdCByZWxhdGl2ZVRyYW5zZm9ybSA9IGFycmF5VmFsdWUoaW5wdXQucmVsYXRpdmVUcmFuc2Zvcm0pXHJcbiAgICAgICAgLm1hcCgocm93KSA9PiBhcnJheVZhbHVlKHJvdykubWFwKChwYXJ0KSA9PiBudW1iZXJWYWx1ZShwYXJ0KSkpO1xyXG4gICAgY29uc3QgcGFyc2VkVHJhbnNmb3JtID0gcmVsYXRpdmVUcmFuc2Zvcm0ubGVuZ3RoID09PSAyID8gcmVsYXRpdmVUcmFuc2Zvcm0gOiB1bmRlZmluZWQ7XHJcbiAgICBjb25zdCBjb3JuZXJSYWRpaSA9IGFycmF5VmFsdWUoaW5wdXQucmVjdGFuZ2xlQ29ybmVyUmFkaWkpLm1hcCgocGFydCkgPT4gbnVtYmVyVmFsdWUocGFydCkpO1xyXG4gICAgY29uc3QgYXJjRGF0YSA9IHJlY29yZChpbnB1dC5hcmNEYXRhKTtcclxuXHJcbiAgICByZXR1cm4ge1xyXG4gICAgICAgIGlkLFxyXG4gICAgICAgIG5hbWU6IHN0cmluZ1ZhbHVlKGlucHV0Lm5hbWUsIERFRkFVTFRfTk9ERV9OQU1FKSxcclxuICAgICAgICAuLi4ocmVjb3JkKHJlY29yZChpbnB1dC5zaGFyZWRQbHVnaW5EYXRhKS5jb2Nvc1ByZWZhYlN5bmMpLnJvb3QgPyB7IG9wdGltaXphdGlvbkZyYW1lOiB0cnVlIH0gOiB7fSksXHJcbiAgICAgICAgdHlwZTogc3RyaW5nVmFsdWUoaW5wdXQudHlwZSwgJ0ZSQU1FJyksXHJcbiAgICAgICAgdmlzaWJsZTogYm9vbGVhblZhbHVlKGlucHV0LnZpc2libGUsIHRydWUpLFxyXG4gICAgICAgIGNoaWxkcmVuOiBhcnJheVZhbHVlKGlucHV0LmNoaWxkcmVuKVxyXG4gICAgICAgICAgICAubWFwKChjaGlsZCkgPT4gcGFyc2VOb2RlKGNoaWxkLCBjb21wb25lbnRzKSlcclxuICAgICAgICAgICAgLmZpbHRlcigoY2hpbGQpOiBjaGlsZCBpcyBGaWdtYU5vZGUgPT4gY2hpbGQgIT09IG51bGwpLFxyXG4gICAgICAgIGFic29sdXRlQm91bmRpbmdCb3g6IHBhcnNlUmVjdChpbnB1dC5hYnNvbHV0ZUJvdW5kaW5nQm94KSxcclxuICAgICAgICBhYnNvbHV0ZVJlbmRlckJvdW5kczogcGFyc2VSZWN0KGlucHV0LmFic29sdXRlUmVuZGVyQm91bmRzKSxcclxuICAgICAgICBzaXplOiBwYXJzZVNpemUoaW5wdXQuc2l6ZSksXHJcbiAgICAgICAgcmVsYXRpdmVUcmFuc2Zvcm06IHBhcnNlZFRyYW5zZm9ybSxcclxuICAgICAgICByb3RhdGlvbjogbm9kZVJvdGF0aW9uRGVncmVlcyhpbnB1dC5yb3RhdGlvbiwgcGFyc2VkVHJhbnNmb3JtKSxcclxuICAgICAgICBvcGFjaXR5OiBNYXRoLm1heCgwLCBNYXRoLm1pbigxLCBudW1iZXJWYWx1ZShpbnB1dC5vcGFjaXR5LCAxKSkpLFxyXG4gICAgICAgIGJsZW5kTW9kZTogc3RyaW5nVmFsdWUoaW5wdXQuYmxlbmRNb2RlKSB8fCB1bmRlZmluZWQsXHJcbiAgICAgICAgY2xpcHNDb250ZW50OiBib29sZWFuVmFsdWUoaW5wdXQuY2xpcHNDb250ZW50LCBmYWxzZSksXHJcbiAgICAgICAgaXNNYXNrOiBib29sZWFuVmFsdWUoaW5wdXQuaXNNYXNrLCBmYWxzZSksXHJcbiAgICAgICAgbWFza1R5cGU6IHN0cmluZ1ZhbHVlKGlucHV0Lm1hc2tUeXBlKSB8fCB1bmRlZmluZWQsXHJcbiAgICAgICAgY29tcG9uZW50SWQ6IHN0cmluZ1ZhbHVlKGlucHV0LmNvbXBvbmVudElkKSB8fCB1bmRlZmluZWQsXHJcbiAgICAgICAgcHJlZmFiTmFtZTogcGFyc2VQcmVmYWJOYW1lKGlucHV0LCBjb21wb25lbnRzKSxcclxuICAgICAgICBjb3JuZXJSYWRpdXM6IHR5cGVvZiBpbnB1dC5jb3JuZXJSYWRpdXMgPT09ICdudW1iZXInID8gbnVtYmVyVmFsdWUoaW5wdXQuY29ybmVyUmFkaXVzKSA6IHVuZGVmaW5lZCxcclxuICAgICAgICByZWN0YW5nbGVDb3JuZXJSYWRpaTogY29ybmVyUmFkaWkubGVuZ3RoID09PSA0ID8gY29ybmVyUmFkaWkgOiB1bmRlZmluZWQsXHJcbiAgICAgICAgYXJjRGF0YTogT2JqZWN0LmtleXMoYXJjRGF0YSkubGVuZ3RoID8ge1xyXG4gICAgICAgICAgICBzdGFydGluZ0FuZ2xlOiBudW1iZXJWYWx1ZShhcmNEYXRhLnN0YXJ0aW5nQW5nbGUpLFxyXG4gICAgICAgICAgICBlbmRpbmdBbmdsZTogbnVtYmVyVmFsdWUoYXJjRGF0YS5lbmRpbmdBbmdsZSksXHJcbiAgICAgICAgICAgIGlubmVyUmFkaXVzOiBNYXRoLm1heCgwLCBudW1iZXJWYWx1ZShhcmNEYXRhLmlubmVyUmFkaXVzKSksXHJcbiAgICAgICAgfSA6IHVuZGVmaW5lZCxcclxuICAgICAgICBmaWxsczogYXJyYXlWYWx1ZShpbnB1dC5maWxscykubWFwKHBhcnNlUGFpbnQpLFxyXG4gICAgICAgIHN0cm9rZXM6IGFycmF5VmFsdWUoaW5wdXQuc3Ryb2tlcykubWFwKHBhcnNlUGFpbnQpLFxyXG4gICAgICAgIHN0cm9rZVdlaWdodDogTWF0aC5tYXgoMCwgbnVtYmVyVmFsdWUoaW5wdXQuc3Ryb2tlV2VpZ2h0KSksXHJcbiAgICAgICAgc3Ryb2tlQWxpZ246IHN0cmluZ1ZhbHVlKGlucHV0LnN0cm9rZUFsaWduKSB8fCB1bmRlZmluZWQsXHJcbiAgICAgICAgZWZmZWN0czogYXJyYXlWYWx1ZShpbnB1dC5lZmZlY3RzKS5tYXAocGFyc2VFZmZlY3QpLFxyXG4gICAgICAgIGhhc0V4cG9ydFNldHRpbmdzOiBhcnJheVZhbHVlKGlucHV0LmV4cG9ydFNldHRpbmdzKS5sZW5ndGggPiAwLFxyXG4gICAgICAgIGNoYXJhY3RlcnM6IHR5cGVvZiBpbnB1dC5jaGFyYWN0ZXJzID09PSAnc3RyaW5nJyA/IGlucHV0LmNoYXJhY3RlcnMgOiB1bmRlZmluZWQsXHJcbiAgICAgICAgc3R5bGU6IGlucHV0LnN0eWxlID8gcGFyc2VUZXh0U3R5bGUoaW5wdXQuc3R5bGUpIDogdW5kZWZpbmVkLFxyXG4gICAgICAgIGxheW91dE1vZGU6IHN0cmluZ1ZhbHVlKGlucHV0LmxheW91dE1vZGUpIHx8IHVuZGVmaW5lZCxcclxuICAgICAgICBjb21tb25MaXN0U3BhY2luZzogcGFyc2VDb21tb25MaXN0U3BhY2luZyhpbnB1dCksXHJcbiAgICAgICAgbGF5b3V0V3JhcDogc3RyaW5nVmFsdWUoaW5wdXQubGF5b3V0V3JhcCkgfHwgdW5kZWZpbmVkLFxyXG4gICAgICAgIGxheW91dFBvc2l0aW9uaW5nOiBzdHJpbmdWYWx1ZShpbnB1dC5sYXlvdXRQb3NpdGlvbmluZykgfHwgdW5kZWZpbmVkLFxyXG4gICAgICAgIHByaW1hcnlBeGlzQWxpZ25JdGVtczogc3RyaW5nVmFsdWUoaW5wdXQucHJpbWFyeUF4aXNBbGlnbkl0ZW1zKSB8fCB1bmRlZmluZWQsXHJcbiAgICAgICAgY291bnRlckF4aXNBbGlnbkl0ZW1zOiBzdHJpbmdWYWx1ZShpbnB1dC5jb3VudGVyQXhpc0FsaWduSXRlbXMpIHx8IHVuZGVmaW5lZCxcclxuICAgICAgICBwcmltYXJ5QXhpc1NpemluZ01vZGU6IHN0cmluZ1ZhbHVlKGlucHV0LnByaW1hcnlBeGlzU2l6aW5nTW9kZSkgfHwgdW5kZWZpbmVkLFxyXG4gICAgICAgIGNvdW50ZXJBeGlzU2l6aW5nTW9kZTogc3RyaW5nVmFsdWUoaW5wdXQuY291bnRlckF4aXNTaXppbmdNb2RlKSB8fCB1bmRlZmluZWQsXHJcbiAgICAgICAgaXRlbVNwYWNpbmc6IG51bWJlclZhbHVlKGlucHV0Lml0ZW1TcGFjaW5nKSxcclxuICAgICAgICBjb3VudGVyQXhpc1NwYWNpbmc6IG51bWJlclZhbHVlKGlucHV0LmNvdW50ZXJBeGlzU3BhY2luZyksXHJcbiAgICAgICAgcGFkZGluZ0xlZnQ6IG51bWJlclZhbHVlKGlucHV0LnBhZGRpbmdMZWZ0KSxcclxuICAgICAgICBwYWRkaW5nUmlnaHQ6IG51bWJlclZhbHVlKGlucHV0LnBhZGRpbmdSaWdodCksXHJcbiAgICAgICAgcGFkZGluZ1RvcDogbnVtYmVyVmFsdWUoaW5wdXQucGFkZGluZ1RvcCksXHJcbiAgICAgICAgcGFkZGluZ0JvdHRvbTogbnVtYmVyVmFsdWUoaW5wdXQucGFkZGluZ0JvdHRvbSksXHJcbiAgICAgICAgb3ZlcmZsb3dEaXJlY3Rpb246IHN0cmluZ1ZhbHVlKGlucHV0Lm92ZXJmbG93RGlyZWN0aW9uKSB8fCB1bmRlZmluZWQsXHJcbiAgICAgICAgY29uc3RyYWludHM6IE9iamVjdC5rZXlzKGNvbnN0cmFpbnRzKS5sZW5ndGggPyB7XHJcbiAgICAgICAgICAgIGhvcml6b250YWw6IHN0cmluZ1ZhbHVlKGNvbnN0cmFpbnRzLmhvcml6b250YWwpIHx8IHVuZGVmaW5lZCxcclxuICAgICAgICAgICAgdmVydGljYWw6IHN0cmluZ1ZhbHVlKGNvbnN0cmFpbnRzLnZlcnRpY2FsKSB8fCB1bmRlZmluZWQsXHJcbiAgICAgICAgfSA6IHVuZGVmaW5lZCxcclxuICAgIH07XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGNvbGxlY3Qocm9vdHM6IEZpZ21hTm9kZVtdKTogeyBub2RlQnlJZDogTWFwPHN0cmluZywgRmlnbWFOb2RlPjsgZm9udHM6IHN0cmluZ1tdIH0ge1xyXG4gICAgY29uc3Qgbm9kZUJ5SWQgPSBuZXcgTWFwPHN0cmluZywgRmlnbWFOb2RlPigpO1xyXG4gICAgY29uc3QgZm9udHMgPSBuZXcgU2V0PHN0cmluZz4oKTtcclxuICAgIGNvbnN0IHZpc2l0ID0gKG5vZGU6IEZpZ21hTm9kZSkgPT4ge1xyXG4gICAgICAgIG5vZGVCeUlkLnNldChub2RlLmlkLCBub2RlKTtcclxuICAgICAgICBpZiAobm9kZS5zdHlsZT8uZm9udEZhbWlseSkge1xyXG4gICAgICAgICAgICBmb250cy5hZGQobm9kZS5zdHlsZS5mb250RmFtaWx5KTtcclxuICAgICAgICB9XHJcbiAgICAgICAgbm9kZS5jaGlsZHJlbi5mb3JFYWNoKHZpc2l0KTtcclxuICAgIH07XHJcbiAgICByb290cy5mb3JFYWNoKHZpc2l0KTtcclxuICAgIHJldHVybiB7IG5vZGVCeUlkLCBmb250czogWy4uLmZvbnRzXS5zb3J0KChhLCBiKSA9PiBhLmxvY2FsZUNvbXBhcmUoYikpIH07XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBwYXJzZURvY3VtZW50KFxyXG4gICAgcGF5bG9hZDogUmVjb3JkPHN0cmluZywgdW5rbm93bj4sXHJcbiAgICBzb3VyY2VVcmw6IHN0cmluZyxcclxuICAgIGZpbGVLZXk6IHN0cmluZyxcclxuICAgIHJlcXVlc3RlZE5vZGVJZD86IHN0cmluZyxcclxuKTogRG9jdW1lbnRTZXNzaW9uIHtcclxuICAgIGxldCByb290czogRmlnbWFOb2RlW10gPSBbXTtcclxuICAgIGxldCBmaWxlTmFtZSA9IHN0cmluZ1ZhbHVlKHBheWxvYWQubmFtZSwgJ0ZpZ21hIERvY3VtZW50Jyk7XHJcbiAgICBjb25zdCBjb21wb25lbnRzOiBOb25OdWxsYWJsZTxEb2N1bWVudFNlc3Npb25bJ2NvbXBvbmVudHMnXT4gPSB7fTtcclxuICAgIGNvbnN0IGNvbXBvbmVudFNldHM6IENvbXBvbmVudE1ldGFkYXRhID0ge307XHJcbiAgICBjb25zdCBhZGRDb21wb25lbnRzID0gKHZhbHVlOiB1bmtub3duLCB0YXJnZXQ6IENvbXBvbmVudE1ldGFkYXRhID0gY29tcG9uZW50cyk6IHZvaWQgPT4ge1xyXG4gICAgICAgIGZvciAoY29uc3QgW2lkLCByYXddIG9mIE9iamVjdC5lbnRyaWVzKHJlY29yZCh2YWx1ZSkpKSB7XHJcbiAgICAgICAgICAgIGlmICghcmF3IHx8IHR5cGVvZiByYXcgIT09ICdvYmplY3QnIHx8IEFycmF5LmlzQXJyYXkocmF3KSkgY29udGludWU7XHJcbiAgICAgICAgICAgIGNvbnN0IG1ldGFkYXRhID0gcmVjb3JkKHJhdyk7XHJcbiAgICAgICAgICAgIGNvbnN0IGVudHJ5OiBOb25OdWxsYWJsZTxEb2N1bWVudFNlc3Npb25bJ2NvbXBvbmVudHMnXT5bc3RyaW5nXSA9IHt9O1xyXG4gICAgICAgICAgICBpZiAodHlwZW9mIG1ldGFkYXRhLmtleSA9PT0gJ3N0cmluZycgJiYgbWV0YWRhdGEua2V5LnRyaW0oKSkgZW50cnkua2V5ID0gbWV0YWRhdGEua2V5LnRyaW0oKTtcclxuICAgICAgICAgICAgaWYgKHR5cGVvZiBtZXRhZGF0YS5uYW1lID09PSAnc3RyaW5nJykgZW50cnkubmFtZSA9IG1ldGFkYXRhLm5hbWUudHJpbSgpO1xyXG4gICAgICAgICAgICBpZiAodHlwZW9mIG1ldGFkYXRhLmNvbXBvbmVudFNldElkID09PSAnc3RyaW5nJyAmJiBtZXRhZGF0YS5jb21wb25lbnRTZXRJZC50cmltKCkpIHtcclxuICAgICAgICAgICAgICAgIGVudHJ5LmNvbXBvbmVudFNldElkID0gbWV0YWRhdGEuY29tcG9uZW50U2V0SWQudHJpbSgpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGlmICh0eXBlb2YgbWV0YWRhdGEucmVtb3RlID09PSAnYm9vbGVhbicpIGVudHJ5LnJlbW90ZSA9IG1ldGFkYXRhLnJlbW90ZTtcclxuICAgICAgICAgICAgaWYgKHR5cGVvZiBtZXRhZGF0YS5kZXNjcmlwdGlvbiA9PT0gJ3N0cmluZycpIGVudHJ5LmRlc2NyaXB0aW9uID0gbWV0YWRhdGEuZGVzY3JpcHRpb247XHJcbiAgICAgICAgICAgIE9iamVjdC5kZWZpbmVQcm9wZXJ0eSh0YXJnZXQsIGlkLCB7IGVudW1lcmFibGU6IHRydWUsIGNvbmZpZ3VyYWJsZTogdHJ1ZSxcclxuICAgICAgICAgICAgICAgIHdyaXRhYmxlOiB0cnVlLCB2YWx1ZTogeyAuLi50YXJnZXRbaWRdLCAuLi5lbnRyeSB9IH0pO1xyXG4gICAgICAgIH1cclxuICAgIH07XHJcbiAgICBhZGRDb21wb25lbnRzKHBheWxvYWQuY29tcG9uZW50cyk7XHJcbiAgICBhZGRDb21wb25lbnRzKHBheWxvYWQuY29tcG9uZW50U2V0cywgY29tcG9uZW50U2V0cyk7XHJcblxyXG4gICAgY29uc3Qgbm9kZXMgPSByZWNvcmQocGF5bG9hZC5ub2Rlcyk7XHJcbiAgICBpZiAocmVxdWVzdGVkTm9kZUlkICYmIE9iamVjdC5rZXlzKG5vZGVzKS5sZW5ndGgpIHtcclxuICAgICAgICBjb25zdCBlbnRyeSA9IHJlY29yZChub2Rlc1tyZXF1ZXN0ZWROb2RlSWRdID8/IE9iamVjdC52YWx1ZXMobm9kZXMpWzBdKTtcclxuICAgICAgICBhZGRDb21wb25lbnRzKGVudHJ5LmNvbXBvbmVudHMpO1xyXG4gICAgICAgIGFkZENvbXBvbmVudHMoZW50cnkuY29tcG9uZW50U2V0cywgY29tcG9uZW50U2V0cyk7XHJcbiAgICAgICAgY29uc3QgZG9jdW1lbnROb2RlID0gcGFyc2VOb2RlKGVudHJ5LmRvY3VtZW50LCB7IC4uLmNvbXBvbmVudFNldHMsIC4uLmNvbXBvbmVudHMgfSk7XHJcbiAgICAgICAgaWYgKGRvY3VtZW50Tm9kZSkge1xyXG4gICAgICAgICAgICByb290cyA9IFtkb2N1bWVudE5vZGVdO1xyXG4gICAgICAgIH1cclxuICAgICAgICBmaWxlTmFtZSA9IHN0cmluZ1ZhbHVlKGVudHJ5Lm5hbWUsIGZpbGVOYW1lKTtcclxuICAgIH0gZWxzZSB7XHJcbiAgICAgICAgY29uc3QgZG9jdW1lbnQgPSByZWNvcmQocGF5bG9hZC5kb2N1bWVudCk7XHJcbiAgICAgICAgY29uc3QgbWV0YWRhdGEgPSB7IC4uLmNvbXBvbmVudFNldHMsIC4uLmNvbXBvbmVudHMgfTtcclxuICAgICAgICByb290cyA9IGFycmF5VmFsdWUoZG9jdW1lbnQuY2hpbGRyZW4pXHJcbiAgICAgICAgICAgIC5tYXAoKHJvb3QpID0+IHBhcnNlTm9kZShyb290LCBtZXRhZGF0YSkpXHJcbiAgICAgICAgICAgIC5maWx0ZXIoKG5vZGUpOiBub2RlIGlzIEZpZ21hTm9kZSA9PiBub2RlICE9PSBudWxsKTtcclxuICAgIH1cclxuXHJcbiAgICBpZiAoIXJvb3RzLmxlbmd0aCkge1xyXG4gICAgICAgIHRocm93IG5ldyBFcnJvcignRmlnbWEg5paH5Lu25Lit5rKh5pyJ5Y+v5a+85YWl55qE6IqC54K544CCJyk7XHJcbiAgICB9XHJcbiAgICBjb25zdCBjb2xsZWN0ZWQgPSBjb2xsZWN0KHJvb3RzKTtcclxuICAgIC8vIEZ1bGwtZmlsZSBhbmQgU2VjdGlvbiByZXNwb25zZXMgY2FuIGNvbnRhaW4gYSBsb2NhbCBkZWZpbml0aW9uIGV2ZW4gaWZcclxuICAgIC8vIGl0cyBtZXRhZGF0YSBsYWNrcyBhIG5hbWUuIFJldGFpbiBpdCBiZWZvcmUgc3BsaXR0aW5nIGludG8gZnJhbWUgc2Vzc2lvbnMuXHJcbiAgICBmb3IgKGNvbnN0IG5vZGUgb2YgY29sbGVjdGVkLm5vZGVCeUlkLnZhbHVlcygpKSB7XHJcbiAgICAgICAgaWYgKG5vZGUudHlwZSAhPT0gJ0NPTVBPTkVOVCcgfHwgbm9kZS5uYW1lID09PSBERUZBVUxUX05PREVfTkFNRSB8fCAhbm9kZS5uYW1lLnRyaW0oKSkgY29udGludWU7XHJcbiAgICAgICAgY29uc3QgZW50cnkgPSBjb21wb25lbnRzW25vZGUuaWRdO1xyXG4gICAgICAgIGlmICghZW50cnk/LnJlbW90ZSAmJiAhZW50cnk/Lm5hbWUpIGFkZENvbXBvbmVudHMoeyBbbm9kZS5pZF06IHsgbmFtZTogbm9kZS5uYW1lIH0gfSk7XHJcbiAgICB9XHJcbiAgICByZXR1cm4ge1xyXG4gICAgICAgIGZpbGVLZXksXHJcbiAgICAgICAgZmlsZU5hbWUsXHJcbiAgICAgICAgc291cmNlVXJsLFxyXG4gICAgICAgIHNvdXJjZU5vZGVJZDogcmVxdWVzdGVkTm9kZUlkLFxyXG4gICAgICAgIHJvb3RzLFxyXG4gICAgICAgIG5vZGVCeUlkOiBjb2xsZWN0ZWQubm9kZUJ5SWQsXHJcbiAgICAgICAgdHJlZTogYW5hbHl6ZVRyZWUocm9vdHMpLFxyXG4gICAgICAgIGZvbnRzOiBjb2xsZWN0ZWQuZm9udHMsXHJcbiAgICAgICAgLi4uKE9iamVjdC5rZXlzKGNvbXBvbmVudHMpLmxlbmd0aCA/IHsgY29tcG9uZW50cyB9IDoge30pLFxyXG4gICAgfTtcclxufVxyXG4iXX0=