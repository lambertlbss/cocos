import { createHash } from 'crypto';
import type { EngineOptions } from './engine';
import { finite, identifier, record, uuid, type Prefab, type RecordValue, type Target } from './engine-prefab';

interface Header {
    schemaVersion: 2;
    prefabUuid: string;
    rootFileId: string;
    exportId: string;
    rootId: string;
    scale: number;
    revoked?: string[];
    revision?: number;
    detached?: boolean;
    copyOf?: string;
}

export interface Layer {
    id: string;
    path: string;
    data: RecordValue;
    parent?: Layer;
    children: Layer[];
    meta?: RecordValue;
    visual?: RecordValue;
}

export interface Pair {
    layer: Layer;
    target: Target;
    /** Only this design's verified start snapshot can identify changed fields. */
    start?: RecordValue;
    copied: boolean;
    verifyCopy: boolean;
}

function metadata(layer: RecordValue, key: string): RecordValue | undefined {
    const shared = layer.sharedPluginData;
    if (shared !== undefined && !record(shared)) throw new Error('Figma 共享数据格式无效。');
    const namespace = shared?.cocosPrefabSync;
    if (namespace !== undefined && !record(namespace)) throw new Error('Figma 同步记录损坏。');
    const encoded = namespace?.[key];
    if (encoded === undefined || encoded === '') return undefined;
    if (typeof encoded !== 'string' || encoded.length > 105000) throw new Error('Figma 同步记录格式或长度异常。');
    let meta: unknown;
    try { meta = JSON.parse(encoded); } catch { throw new Error('Figma 同步记录无法解析。'); }
    if (!record(meta) || meta.schemaVersion !== 2 || !identifier(meta.exportId)) {
        throw new Error('Figma 同步记录版本或导出批次无效，禁止自动更新。');
    }
    return meta;
}

export function source(frame: unknown): Header | undefined {
    if (!record(frame) || frame.type !== 'FRAME' || !identifier(frame.id)) {
        throw new Error('请选择单个根 Frame，不能使用 Section 或多个选择。');
    }
    const header = metadata(frame, 'root');
    if (!header) return undefined;
    const asset = uuid(header.prefabUuid);
    if (!asset || asset.includes('@') || !identifier(header.rootId) || !identifier(header.rootFileId) ||
        !finite(header.scale) || header.scale <= 0 ||
        (header.revoked !== undefined && (!Array.isArray(header.revoked) || !header.revoked.every(identifier))) ||
        (header.revision !== undefined && !(Number.isInteger(header.revision) && header.revision >= 0))) {
        throw new Error('根 Frame 缺少可靠的 Prefab 来源。');
    }
    return { ...header, prefabUuid: asset } as Header;
}

function indexLayers(frame: RecordValue): Map<string, Layer> {
    const indexed = new Map<string, Layer>();
    function visit(data: unknown, parent?: Layer): Layer {
        if (!record(data) || !identifier(data.id) || indexed.has(data.id) ||
            (data.children !== undefined && !Array.isArray(data.children))) {
            throw new Error('设计稿包含无效或重复的图层。');
        }
        if (parent && metadata(data, 'root')) throw new Error('所选范围内还包含其他同步根，请选择一份设计副本。');
        const path = [parent?.path, String(data.name || '未命名')].filter(Boolean).join('/');
        const layer: Layer = { id: data.id, path, data, parent, children: [],
            meta: metadata(data, 'node'), visual: metadata(data, 'visual') };
        indexed.set(data.id, layer);
        for (const item of data.children ?? []) {
            // Nested Figma instances inherit the foreign component's own root
            // marker. Neither the template nor its children belong to the host.
            if (record(item) && item.type === 'INSTANCE' && metadata(item, 'root')) continue;
            layer.children.push(visit(item, layer));
        }
        return layer;
    }
    visit(frame);
    return indexed;
}

function validIdentity(meta: RecordValue, owner: Header): boolean {
    return uuid(meta.prefabUuid) === owner.prefabUuid && meta.exportId === owner.exportId
        && identifier(meta.nodeFileId) && identifier(meta.layerId)
        && (meta.parentFileId === null || identifier(meta.parentFileId));
}

function entries(mapping?: Record<string, string>): Map<string, string> {
    const list = new Map<string, string>();
    if (mapping !== undefined) {
        if (!record(mapping)) throw new Error('节点关联无效。');
        for (const [layer, target] of Object.entries(mapping)) {
            if (!identifier(layer) || (target !== '' && !identifier(target))) throw new Error('节点关联格式无效。');
            list.set(layer, target);
        }
    }
    return list;
}

// A missing layer still owns its last confirmed target. Match it by its
// persisted identity only if that exact layer returns, e.g. after Figma Undo.
function previousEntries(options: EngineOptions, all: Map<string, Layer>): Map<string, string> {
    const previous = entries(options.previous);
    const absent = [...previous.keys()].filter(key => /^absent-[a-f0-9]{64}$/.test(key));
    if (!absent.length) return previous;
    const byDigest = new Map<string, string>();
    for (const id of all.keys()) byDigest.set('absent-' + createHash('sha256').update(id).digest('hex'), id);
    for (const key of absent) {
        const restored = byDigest.get(key);
        if (!restored) continue;
        if (previous.has(restored) || all.has(key)) throw new Error('副本图层身份记录冲突。');
        previous.set(restored, previous.get(key)!);
        previous.delete(key);
    }
    return previous;
}

export function pair(prefab: Prefab, frame: unknown, options: EngineOptions): {
    pairs: Map<string, Pair>;
    layers: {id: string; path: string}[];
    mappings: Record<string, string>;
} {
    const header = source(frame);
    if (header?.detached) throw new Error('该 Frame 已解除关联，请先确认新的关联。');
    if (header && (header.prefabUuid !== prefab.uuid || header.rootFileId !== prefab.root.id)) {
        throw new Error('Frame 的 Prefab UUID 或根标识与所选资产不一致。');
    }
    const all = indexLayers(frame as RecordValue);
    const root = all.values().next().value as Layer;
    if (header && (!root.meta || !validIdentity(root.meta, header) || root.meta.nodeFileId !== prefab.root.id ||
        root.meta.parentFileId !== null || root.meta.layerId !== header.rootId)) {
        throw new Error('设计根快照与来源不一致，请核对更新标记。');
    }
    if (!header && [...all.values()].some(layer => layer.meta || layer.visual)) {
        throw new Error('缺少对应的导出根记录，请选择完整 Frame。');
    }
    const copied = !!header && header.rootId !== root.id;
    const revoked = new Set(header?.revoked ?? []);
    if (revoked.has(prefab.root.id)) throw new Error('目标根已解除关联。');
    const previous = previousEntries(options, all);
    const manual = entries(options.manual);
    const priorOwner = new Map<string, string>();
    for (const [id, target] of previous) {
        if (target && priorOwner.has(target)) throw new Error('此副本的旧映射存在重复目标，请先修复关联。');
        if (target) priorOwner.set(target, id);
    }
    for (const [id, target] of manual) {
        if ((!all.has(id) && target) || (target && !prefab.targets.has(target))) {
            throw new Error('手动关联的图层或目标已不存在，请重新分析。');
        }
    }
    const grouped = new Map<string, Pair[]>();
    const layers: {id: string; path: string}[] = [];
    const { warnings } = prefab;
    if (copied && !previous.size) warnings.push('首次读取此副本，请核对现有图层与原业务节点的对应关系。');
    for (const layer of all.values()) {
        const { id, path, meta, visual } = layer;
        if (visual && !meta) continue;
        layers.push({ id, path });
        if (meta && (!header || !validIdentity(meta, header))) {
            warnings.push(path + '：标记来自其他预制体或批次，不自动继承。');
            continue;
        }
        if (meta?.readOnly) {
            warnings.push(path + '：原始节点只读。');
            continue;
        }
        const old = previous.get(id);
        const explicit = manual.get(id);
        const targetId = explicit ?? old ?? meta?.nodeFileId;
        if (revoked.has(meta?.nodeFileId) || revoked.has(targetId)) {
            warnings.push(path + '：Figma 已解除关联，不恢复旧映射。');
            continue;
        }
        if (targetId === '') continue;
        if (!targetId) {
            if (header && layer.parent) warnings.push(path + '：未关联，保留原 Prefab。');
            continue;
        }
        if (explicit === undefined) {
            if (meta && old && old !== meta.nodeFileId) {
                warnings.push(path + '：两端关联冲突，请重新确认。');
                continue;
            }
            if (header && !meta && old) {
                warnings.push(path + '：缺少原绑定标记，请明确确认继承。');
                continue;
            }
            const former = priorOwner.get(targetId);
            // An ordinary copy can change all IDs on its first registration
            // only. Once registered, a replacement is never a new whole copy,
            // even if the previous owner is absent from the current tree.
            const transferred = meta?.inherited === true && meta.layerId === id;
            const changed = (former && id !== former) || (copied && previous.size > 0 && !old) ||
                (!copied && meta && meta.layerId !== id);
            if (changed && !transferred) {
                warnings.push(path + '：图层 ID 已变，须确认继承。');
                continue;
            }
        }
        const target = prefab.targets.get(targetId);
        if (!target || (header && ((layer === root) !== (target === prefab.root)))) {
            warnings.push(path + '：目标已删除、只读或归属不匹配。');
            continue;
        }
        const matching = meta?.nodeFileId === targetId ? meta : undefined;
        if (matching && matching.parentFileId !== (target.parent?.id ?? null)) {
            warnings.push(path + '：原节点父级已改变，跳过更新。');
            continue;
        }
        const list = grouped.get(targetId) ?? [];
        // An explicit transfer also changes the visual carrier. Its current
        // paint is still independently checked for ownership and ambiguity.
        const start = matching && explicit && matching.layerId !== id
            ? { ...matching, inherited: true } : matching;
        list.push({ layer, target, start, copied,
            verifyCopy: copied && old !== target.id && explicit !== target.id });
        grouped.set(targetId, list);
    }
    const accepted = new Map<string, Pair>();
    for (const list of grouped.values()) {
        const chosen = list.filter(item => manual.get(item.layer.id) === item.target.id);
        if (list.length > 1 && chosen.length !== 1) {
            warnings.push(list[0].target.path + '：多个图层争用同一节点，请只保留一个关联。');
            continue;
        }
        const value = chosen[0] ?? list[0];
        accepted.set(value.layer.id, value);
    }
    const pairs = new Map<string, Pair>();
    // Check parents first. A copied group whose parent lost its identity must
    // not pass through a descendant image update via the old child's marker.
    for (const layer of all.values()) {
        const value = accepted.get(layer.id);
        if (!value) continue;
        if (value.start && layer.parent && !manual.has(layer.id) &&
            pairs.get(layer.parent.id)?.target !== value.target.parent) {
            warnings.push(layer.path + '：父图层未核实，跳过自动关联。');
            continue;
        }
        pairs.set(layer.id, value);
    }
    for (const [id, targetId] of previous) {
        if (targetId && !all.has(id) && !grouped.has(targetId)) {
            warnings.push((prefab.targets.get(targetId)?.path ?? '旧关联') + '：设计中缺失，保留原节点。');
        }
    }
    return { pairs, layers, mappings: Object.fromEntries([...pairs].map(([id, item]) => [id, item.target.id])) };
}
