import type {
    CommonListSpacing,
    DocumentSession,
    FigmaColor,
    FigmaEffect,
    FigmaNode,
    FigmaPaint,
    FigmaTextStyle,
    Rect,
} from '../types';
import { analyzeTree } from './analyzer';

type UnknownRecord = Record<string, unknown>;
type ComponentMetadata = NonNullable<DocumentSession['components']>;
const DEFAULT_NODE_NAME = 'Figma Node';

function record(value: unknown): UnknownRecord {
    return value && typeof value === 'object' ? value as UnknownRecord : {};
}

function numberValue(value: unknown, fallback = 0): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function stringValue(value: unknown, fallback = ''): string {
    return typeof value === 'string' ? value : fallback;
}

function booleanValue(value: unknown, fallback: boolean): boolean {
    return typeof value === 'boolean' ? value : fallback;
}

function arrayValue(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

function parseRect(value: unknown): Rect | undefined {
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

function parseSize(value: unknown): { width: number; height: number } | undefined {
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
export function nodeRotationDegrees(
    rawRotation: unknown,
    relativeTransform: number[][] | undefined,
): number {
    const m00 = relativeTransform?.[0]?.[0];
    const m10 = relativeTransform?.[1]?.[0];
    const radians = Number.isFinite(m00) && Number.isFinite(m10)
        ? Math.atan2(-Number(m10), Number(m00))
        : numberValue(rawRotation);
    let degrees = radians * 180 / Math.PI;
    if (Math.abs(degrees) < 1e-10) return 0;
    if (Math.abs(Math.abs(degrees) - 180) < 1e-10) return 180;
    if (degrees > 180) degrees -= 360;
    if (degrees <= -180) degrees += 360;
    return degrees;
}

function parseColor(value: unknown): FigmaColor | undefined {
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

function parsePaint(value: unknown): FigmaPaint {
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
            imageTransform: arrayValue(input.imageTransform).map((row) =>
                arrayValue(row).map((value) => numberValue(value, Number.NaN))),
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
            const stop = record(item);
            return {
                position: Math.max(0, Math.min(1, numberValue(stop.position))),
                color: parseColor(stop.color) ?? { r: 0, g: 0, b: 0, a: 1 },
            };
        }).sort((left, right) => left.position - right.position),
    };
}

function parseEffect(value: unknown): FigmaEffect {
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

function parseTextStyle(value: unknown): FigmaTextStyle {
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
function parsePrefabName(input: UnknownRecord, components: ComponentMetadata): string | undefined {
    const values = (properties: unknown, field: 'value' | 'defaultValue'): string[] => {
        const names: string[] = [];
        for (const [key, value] of Object.entries(record(properties))) {
            if (!/^prefab(?:#\d+:\d+)?$/.test(key)) continue;
            const property = record(value);
            if (property.type === 'TEXT' && typeof property[field] === 'string') {
                names.push((property[field] as string).trim());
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
    if (unique.length) return unique[0] || undefined;

    // Description belongs to the component, not an arbitrary visual layer or
    // ancestor. Remote instances use the exact metadata in this file response;
    // reading unpublished source-library descriptions would mix versions.
    const isDefinition = input.type === 'COMPONENT' || input.type === 'COMPONENT_SET';
    if (!isDefinition && input.type !== 'INSTANCE') return undefined;
    const metadataId = stringValue(isDefinition ? input.id : input.componentId);
    const metadata = metadataId && Object.prototype.hasOwnProperty.call(components, metadataId)
        ? components[metadataId] : undefined;
    const description = isDefinition && typeof input.description === 'string'
        ? input.description : metadata?.description;
    if (typeof description !== 'string') return undefined;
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

function parseCommonListSpacing(input: Record<string, unknown>): CommonListSpacing | undefined {
    const fixedGap = (value: unknown): number | undefined =>
        typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    const nonnegativeGap = (value: unknown): number | undefined => {
        const gap = fixedGap(value);
        return gap !== undefined && gap >= 0 ? gap : undefined;
    };
    const mode = input.layoutMode;
    if (mode === 'GRID') {
        const x = nonnegativeGap(input.gridColumnGap);
        const y = nonnegativeGap(input.gridRowGap);
        return x === undefined && y === undefined ? undefined : { x, y };
    }
    if (mode !== 'HORIZONTAL' && mode !== 'VERTICAL') return undefined;
    const primary = input.primaryAxisAlignItems === 'SPACE_BETWEEN' ? undefined : fixedGap(input.itemSpacing);
    const cross = input.layoutWrap === 'WRAP' && input.counterAxisAlignContent !== 'SPACE_BETWEEN'
        ? nonnegativeGap(input.counterAxisSpacing) : undefined;
    if (primary === undefined && cross === undefined) return undefined;
    return mode === 'HORIZONTAL' ? { primary, x: primary, y: cross } : { primary, x: cross, y: primary };
}

export function parseNode(value: unknown, components: ComponentMetadata = {}): FigmaNode | null {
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
            .filter((child): child is FigmaNode => child !== null),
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

function collect(roots: FigmaNode[]): { nodeById: Map<string, FigmaNode>; fonts: string[] } {
    const nodeById = new Map<string, FigmaNode>();
    const fonts = new Set<string>();
    const visit = (node: FigmaNode) => {
        nodeById.set(node.id, node);
        if (node.style?.fontFamily) {
            fonts.add(node.style.fontFamily);
        }
        node.children.forEach(visit);
    };
    roots.forEach(visit);
    return { nodeById, fonts: [...fonts].sort((a, b) => a.localeCompare(b)) };
}

export function parseDocument(
    payload: Record<string, unknown>,
    sourceUrl: string,
    fileKey: string,
    requestedNodeId?: string,
): DocumentSession {
    let roots: FigmaNode[] = [];
    let fileName = stringValue(payload.name, 'Figma Document');
    const components: NonNullable<DocumentSession['components']> = {};
    const componentSets: ComponentMetadata = {};
    const addComponents = (value: unknown, target: ComponentMetadata = components): void => {
        for (const [id, raw] of Object.entries(record(value))) {
            if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
            const metadata = record(raw);
            const entry: NonNullable<DocumentSession['components']>[string] = {};
            if (typeof metadata.key === 'string' && metadata.key.trim()) entry.key = metadata.key.trim();
            if (typeof metadata.name === 'string') entry.name = metadata.name.trim();
            if (typeof metadata.componentSetId === 'string' && metadata.componentSetId.trim()) {
                entry.componentSetId = metadata.componentSetId.trim();
            }
            if (typeof metadata.remote === 'boolean') entry.remote = metadata.remote;
            if (typeof metadata.description === 'string') entry.description = metadata.description;
            Object.defineProperty(target, id, { enumerable: true, configurable: true,
                writable: true, value: { ...target[id], ...entry } });
        }
    };
    addComponents(payload.components);
    addComponents(payload.componentSets, componentSets);

    const nodes = record(payload.nodes);
    if (requestedNodeId && Object.keys(nodes).length) {
        const entry = record(nodes[requestedNodeId] ?? Object.values(nodes)[0]);
        addComponents(entry.components);
        addComponents(entry.componentSets, componentSets);
        const documentNode = parseNode(entry.document, { ...componentSets, ...components });
        if (documentNode) {
            roots = [documentNode];
        }
        fileName = stringValue(entry.name, fileName);
    } else {
        const document = record(payload.document);
        const metadata = { ...componentSets, ...components };
        roots = arrayValue(document.children)
            .map((root) => parseNode(root, metadata))
            .filter((node): node is FigmaNode => node !== null);
    }

    if (!roots.length) {
        throw new Error('Figma 文件中没有可导入的节点。');
    }
    const collected = collect(roots);
    // Full-file and Section responses can contain a local definition even if
    // its metadata lacks a name. Retain it before splitting into frame sessions.
    for (const node of collected.nodeById.values()) {
        if (node.type !== 'COMPONENT' || node.name === DEFAULT_NODE_NAME || !node.name.trim()) continue;
        const entry = components[node.id];
        if (!entry?.remote && !entry?.name) addComponents({ [node.id]: { name: node.name } });
    }
    return {
        fileKey,
        fileName,
        sourceUrl,
        sourceNodeId: requestedNodeId,
        roots,
        nodeById: collected.nodeById,
        tree: analyzeTree(roots),
        fonts: collected.fonts,
        ...(Object.keys(components).length ? { components } : {}),
    };
}
