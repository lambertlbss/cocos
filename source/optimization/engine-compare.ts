import type { Change, EngineOptions } from './engine';
import type { Layer, Pair } from './engine-figma';
import { finite, identifier, record, uuid, type Patch, type Prefab, type RecordValue, type Target } from './engine-prefab';

interface Box { x: number; y: number; width: number; height: number }
type Axis = 'x' | 'y';
const near = (a: number, b: number) => Math.abs(a - b) <= 0.001;
const precise = (value: number) => Math.round(value * 10000) / 10000;
const changeId = (target: Target, field: string) => field + ':' + target.id;

function validBox(box: unknown): box is Box & RecordValue {
    return record(box) && [box.x, box.y, box.width, box.height].every(finite) && box.width > 0 && box.height > 0;
}

function localBox(layer: Layer): Box | undefined {
    const node = layer.data;
    const matrix = node.relativeTransform;
    if ((node.rotation !== undefined && (!finite(node.rotation) || !near(node.rotation, 0))) ||
        (matrix && (!Array.isArray(matrix) || matrix.length !== 2 ||
            !matrix.every(row => Array.isArray(row) && row.length === 3 && row.every(finite)) ||
            !near(matrix[0][0], 1) || !near(matrix[0][1], 0) || !near(matrix[1][0], 0) || !near(matrix[1][1], 1)))) {
        return;
    }
    const rect = node.absoluteBoundingBox;
    const parent = layer.parent?.data.absoluteBoundingBox;
    const box = {
        x: matrix?.[0][2] ?? (parent && rect ? rect.x - parent.x : node.x ?? (layer.parent ? undefined : 0)),
        y: matrix?.[1][2] ?? (parent && rect ? rect.y - parent.y : node.y ?? (layer.parent ? undefined : 0)),
        width: node.size?.x ?? rect?.width ?? node.width,
        height: node.size?.y ?? rect?.height ?? node.height,
    };
    if (validBox(box)) return box;
}

function transform(target: Target) {
    const component = target.components.get('cc.UITransform');
    const size = component?.data._contentSize;
    const anchor = component?.data._anchorPoint;
    const pos = target.data._lpos;
    const scale = target.data._lscale;
    const rot = target.data._lrot;
    if (!component || ![size?.width, size?.height, anchor?.x, anchor?.y, pos?.x, pos?.y,
        scale?.x, scale?.y].every(finite) || size.width < 0 || size.height < 0 ||
        scale.x < 0.01 || scale.y < 0.01 ||
        (rot && (!near(rot.x, 0) || !near(rot.y, 0) || !near(rot.z, 0) || !near(rot.w, 1)))) return;
    return { component, size, anchor, pos, scale };
}

// Cocos AlignFlags, and the sign of each absolute margin in local X/Y.
const margins = {
    x: [[8, 'left', 1], [16, 'horizontalCenter', 1], [32, 'right', -1]],
    y: [[1, 'top', -1], [2, 'verticalCenter', 1], [4, 'bottom', 1]],
} as const;

function widgetAxis(value: Pair, axis: Axis) {
    const {target, start} = value;
    const widget = target.components.get('cc.Widget');
    if (start && start.widgetId !== widget?.id) return;
    if (!target.types.has('cc.Widget')) return { locked: false } as const;
    const data = widget?.data;
    if (!widget || !data || !Number.isInteger(data._alignFlags) || data._target != null || data._lockFlags) return;
    const active = margins[axis].filter(([mask]) => (data._alignFlags & mask) !== 0);
    if (!active.length) return { locked: false } as const;
    if (active.length !== 1) return;
    const [, key, sign] = active[0];
    const absolute = data['_isAbs' + key[0].toUpperCase() + key.slice(1)];
    const before = data['_' + key];
    if (absolute !== true || !finite(before)) return;
    return { locked: true, widget, key, sign, before } as const;
}

interface Geometry {
    start?: RecordValue;
    baseParent?: RecordValue;
    node: NonNullable<ReturnType<typeof transform>>;
    parent: NonNullable<ReturnType<typeof transform>>;
    box: Box;
    parentBox: Box;
}

function geometry(value: Pair, pairs: Map<string, Pair>): Geometry | undefined {
    const {layer, target, start} = value;
    const reference = layer.parent && pairs.get(layer.parent.id);
    if (!reference || !target.parent || reference.target !== target.parent ||
        target.parent.types.has('cc.Layout') || target.types.has('cc.Animation') ||
        (reference.layer.data.layoutMode && reference.layer.data.layoutMode !== 'NONE')) return;
    const node = transform(target);
    const parent = transform(target.parent);
    const box = localBox(layer);
    const parentBox = localBox(reference.layer);
    const baseParent = reference.start;
    if (!node || !parent || !box || !parentBox) return;
    if (start) {
        if (!baseParent || !validBox(start) || !validBox(baseParent) ||
            start.uiId !== node.component.id || baseParent.uiId !== parent.component.id) return;
        for (const [snapshot, live] of [[value.start!, node], [reference.start!, parent]] as const) {
            if (![snapshot.cocosX, snapshot.cocosY, snapshot.cocosWidth, snapshot.cocosHeight,
                snapshot.scaleX, snapshot.scaleY, snapshot.anchorX, snapshot.anchorY].every(finite) ||
                !near(snapshot.scaleX, live.scale.x) || !near(snapshot.scaleY, live.scale.y) ||
                !near(snapshot.anchorX, live.anchor.x) || !near(snapshot.anchorY, live.anchor.y) ||
                (snapshot.rotation !== undefined && !near(snapshot.rotation, 0))) return;
        }
    }
    return { start, baseParent, node, parent, box, parentBox };
}

function compareAxis(value: Pair, g: Geometry, axis: Axis, options: EngineOptions, warnings: string[]): Change[] {
    const {layer, target} = value;
    const {start, baseParent, node, parent, box, parentBox} = g;
    const dimension = axis === 'x' ? 'width' : 'height';
    const originalSize = axis === 'x' ? 'cocosWidth' : 'cocosHeight';
    const originalPosition = axis === 'x' ? 'cocosX' : 'cocosY';
    const direction = axis === 'x' ? 1 : -1;
    const anchor = axis === 'x' ? node.anchor.x : 1 - node.anchor.y;
    const parentAnchor = axis === 'x' ? parent.anchor.x : 1 - parent.anchor.y;
    const widget = widgetAxis(value, axis);
    const follow = options.strategy === 'follow' || !start;
    const before = node.pos[axis];
    const sizeBefore = node.size[dimension];
    const path = target.path;
    const changes: Change[] = [];
    // An exporter bakes the magnitudes of all ancestor scales into each
    // descendant's Figma rectangle. Undo the full parent scale once.
    const factor = start && baseParent ? baseParent[dimension] / baseParent[originalSize] : options.scale ?? 1;
    if (!finite(factor) || factor <= 0 || !finite(before) || !finite(sizeBefore)) {
        warnings.push(path + '：参考父级尺寸无效，跳过 ' + axis + ' 轴。');
        return changes;
    }
    let newSize: number, newPos: number;
    if (start && baseParent) {
        // Use the immutable origin of this export only. Never apply an old
        // preview's delta to today's target position.
        const sizeDelta = box[dimension] - start[dimension];
        const parentDelta = parentBox[dimension] - baseParent[dimension];
        newSize = start[originalSize] + sizeDelta / (factor * node.scale[axis]);
        newPos = start[originalPosition] + direction *
            (box[axis] - start[axis] + anchor * sizeDelta - parentAnchor * parentDelta) / factor;
    } else {
        newSize = box[dimension] / (factor * node.scale[axis]);
        newPos = direction * ((box[axis] + anchor * box[dimension]) / factor - parentAnchor * parent.size[dimension]);
    }
    newSize = precise(newSize);
    newPos = precise(newPos);
    const sizeChanged = !near(newSize, sizeBefore) && (follow || !near(newSize, start![originalSize]));
    const moved = !near(newPos, before) && (follow || !near(newPos, start![originalPosition]));
    if (!sizeChanged && !moved) return changes;
    if (!widget || !finite(newSize) || newSize < 0 || !finite(newPos)) {
        warnings.push(path + '：' + axis + ' 轴约束或数值无法安全更新。');
        return changes;
    }
    const base = { layerId: layer.id, nodeFileId: target.id, path };
    const sprite = target.components.get('cc.Sprite')?.data;
    const sizeAllowed = !widget.locked && !target.types.has('cc.Layout') && !target.types.has('cc.Label') &&
        !target.types.has('cc.RichText') && (!sprite || sprite._sizeMode === 0);
    if (sizeChanged && sizeAllowed) {
        changes.push({ ...base, id: changeId(target, dimension), field: dimension,
            before: sizeBefore, after: newSize,
            conflict: value.verifyCopy || (!!start && !near(sizeBefore, start[originalSize])),
            patches: [{ nodeFileId: target.id, componentFileId: node.component.id, component: 'cc.UITransform',
                property: dimension, before: sizeBefore, after: newSize }] });
    } else if (sizeChanged) {
        warnings.push(path + '：' + dimension + ' 由约束、原图或自动布局控制，保持当前尺寸。');
    }
    if (!moved) return changes;
    const requires: string[] = [];
    if (sizeChanged && !near(anchor, 0)) {
        if (!sizeAllowed) return changes;
        requires.push(changeId(target, dimension));
    }
    const parentResized = start && baseParent && !near(parentBox[dimension], baseParent[dimension]);
    if (parentResized && !near(parentAnchor, 0) && !near(parent.size[dimension], parentBox[dimension] / factor)) {
        requires.push(changeId(target.parent!, dimension));
    }
    if (start && baseParent && !parentResized && !near(parent.size[dimension], baseParent[originalSize])) {
        warnings.push(path + '：Cocos 父级尺寸已变化，跳过依赖此尺寸的位置。');
        return changes;
    }
    const patches: Patch[] = [];
    if (widget.locked) {
        const margin = precise(widget.before + widget.sign * (newPos - before));
        if (!finite(margin)) return changes;
        patches.push({ nodeFileId: target.id, component: 'cc.Widget', componentFileId: widget.widget.id,
            property: widget.key, before: widget.before, after: margin });
    }
    patches.push({ nodeFileId: target.id, component: 'cc.Node', property: axis, before, after: newPos });
    changes.push({ ...base, id: changeId(target, axis), field: axis, before, after: newPos,
        conflict: value.verifyCopy || (!!start && !near(before, start[originalPosition])), requires, patches });
    return changes;
}

function compareImage(value: Pair, pairs: Map<string, Pair>, options: EngineOptions, warnings: string[]): Change | undefined {
    const { target, layer, start, copied } = value;
    const sprite = target.components.get('cc.Sprite');
    if (!sprite) return;
    const data = sprite.data;
    const oldUuid = uuid(data._spriteFrame?.__uuid__);
    if (start && start.spriteId !== sprite.id) {
        warnings.push(target.path + '：Sprite 组件标识已变化。');
        return;
    }
    if (!oldUuid) return;
    const visuals: {layer: Layer; paint: RecordValue}[] = [];
    let ambiguous = false;
    function visit(node: Layer): void {
        if (node !== layer && (node.meta || pairs.has(node.id))) return;
        if (node.visual && (node.visual.nodeFileId !== target.id ||
            node.visual.exportId !== start?.exportId || node.visual.role === 'slice')) ambiguous = true;
        if (node.visual?.role === 'label') return;
        const fills = Array.isArray(node.data.fills)
            ? node.data.fills.filter((fill: unknown) => record(fill) && fill.visible !== false) : [];
        for (const paint of fills) {
            if (paint.type !== 'IMAGE') continue;
            if (fills.length !== 1 || node.data.isMask || node.data.visible === false) ambiguous = true;
            visuals.push({ layer: node, paint });
        }
        node.children.forEach(visit);
    }
    visit(layer);
    if (!visuals.length) return;
    const { layer: visual, paint } = visuals[0];
    const imageRef = paint.imageRef;
    if (!identifier(imageRef) || ambiguous || visuals.length !== 1 ||
        (start?.visualId && start.visualId !== visual.id && !copied && !start.inherited)) {
        warnings.push(target.path + '：图片层归属不明、多重填充或拆分切片，不能自动换图。');
        return;
    }
    const actual = options.imageHashes?.[imageRef];
    const current = options.currentImageHashes?.[oldUuid];
    const originalDigest = typeof start?.imageDigest === 'string' ? start.imageDigest : undefined;
    const originalUuid = uuid(start?.spriteFrameUuid);
    const unchanged = !!(actual && originalDigest && actual === originalDigest);
    if (actual && current && actual === current) return;
    if (unchanged && options.strategy !== 'follow') return;
    if (!unchanged && start && !actual && start.imageHash && paint.imageHash === start.imageHash && options.strategy !== 'follow') return;
    const native = data._sizeMode !== 0;
    const ui = target.components.get('cc.UITransform');
    const size = ui?.data._contentSize;
    // A full-source CROP created by the companion importer still contains the
    // whole image. Nontrivial crop windows and split slice layers are read-only.
    const m = paint.imageTransform;
    const fullSource = paint.scaleMode === 'CROP' && Array.isArray(m) && m.length===2 &&
        m.every((row,index)=>Array.isArray(row) && row.length===3 &&
            row.every((n,column)=>finite(n) && near(n,index===column ? 1 : 0)));
    if ((!fullSource && (!['FILL','FIT','TILE'].includes(paint.scaleMode) || !!m)) ||
        paint.opacity === 0 ||
        (native && (!options.verifyNativeSize || ![1,2].includes(data._sizeMode) ||
            (start && start.uiId !== ui?.id) || !Number.isSafeInteger(size?.width) || size.width <= 0 ||
            !Number.isSafeInteger(size?.height) || size.height <= 0)) ||
        ![0, 1, 2].includes(data._type) || data._customMaterial || data._atlas ||
        (paint.scaleMode === 'TILE') !== (data._type === 2)) {
        warnings.push(target.path + '：裁切、平铺、原生尺寸或特殊材质无法可靠复现，保留原图。');
        return;
    }
    if (target.types.has('cc.Button')) warnings.push(target.path + '：仅替换基础图，按钮状态图可能覆盖它。');
    return { id: changeId(target, 'image'), layerId: layer.id, nodeFileId: target.id,
        field: 'image', path: target.path, before: oldUuid, after: imageRef, oldUuid, imageRef, originalDigest,
        spriteType: data._type, tiled: data._type === 2,
        ...(native ? {nativeWidth: size.width, nativeHeight: size.height} : {}),
        conflict: value.verifyCopy || (!!start && (!originalDigest || !actual || originalUuid !== oldUuid ||
            (!!current && current !== originalDigest))),
        patches: [{ nodeFileId: target.id, componentFileId: sprite.id, component: 'cc.Sprite',
            property: 'spriteFrame', before: oldUuid, after: imageRef }] };
}

export function compare(prefab: Prefab, pairs: Map<string, Pair>, options: EngineOptions): Change[] {
    const {warnings} = prefab;
    const changes: Change[] = [];
    for (const value of pairs.values()) {
        if (value.target === prefab.root || !value.layer.parent) continue;
        const image = compareImage(value, pairs, options, warnings);
        if (image) changes.push(image);
        const g = geometry(value, pairs);
        if (!g) {
            warnings.push(value.target.path + '：无法核实参考父级、变换或布局，跳过位置和尺寸。');
            continue;
        }
        for (const axis of ['x', 'y'] as const) changes.push(...compareAxis(value, g, axis, options, warnings));
    }
    const available = new Set(changes.map(change => change.id));
    return changes.filter(change => {
        if (!change.requires?.some(id => !available.has(id))) return true;
        warnings.push(change.path + '：依赖的尺寸无法更新，保留原位置。');
        return false;
    });
}
