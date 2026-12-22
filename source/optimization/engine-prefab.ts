import { normalizeCocosUuid } from '../roundtrip/uuid';

// Serialized Creator data remains opaque except for the members checked here.
export type RecordValue = Record<string, any>;
export function record(value: unknown): value is RecordValue {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function finite(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 1e8;
}

export function identifier(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0 && value.length <= 512 &&
        !/[\s\x00-\x1f]/.test(value) && !/^(?:__proto__|constructor|prototype|raw-node-|raw-prefab:)/.test(value);
}

export function uuid(value: unknown): string {
    if (!identifier(value)) return '';
    const normalized = normalizeCocosUuid(value);
    return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?:@[a-z0-9_-]+)?$/i.test(normalized)
        ? normalized : '';
}

interface Component {
    id: string;
    index: number;
    data: RecordValue;
}

export interface Target extends Component {
    path: string;
    parent?: Target;
    components: Map<string, Component>;
    types: Set<string>;
}

export interface Prefab {
    uuid: string;
    root: Target;
    targets: Map<string, Target>;
    warnings: string[];
}

function ref(value: unknown): number {
    return record(value) && Number.isSafeInteger(value.__id__) && value.__id__ >= 0 ? value.__id__ : -1;
}

export function readPrefab(raw: string, assetUuid: string): Prefab {
    const expected = uuid(assetUuid);
    if (!expected || expected.includes('@')) throw new Error('请选择有真实资产 UUID 的 Prefab。');
    const rows: RecordValue[] = JSON.parse(raw.replace(/^\uFEFF/, ''));
    if (!Array.isArray(rows) || !rows.every(row => row == null || record(row)) || rows[0]?.__type__ !== 'cc.Prefab' ||
        rows.filter(row => row?.__type__ === 'cc.Prefab').length !== 1 ||
        (rows[0]._uuid && uuid(rows[0]._uuid) !== expected)) {
        throw new Error('目标文件不是对应的 Prefab。');
    }
    const rootIndex = ref(rows[0].data);
    const warnings: string[] = [];
    const targets = new Map<string, Target>();
    const visited = new Set<number>();
    const idCounts = new Map<string, number>();
    const componentOwners = new Map<number, number>();
    const childOwners = new Map<number, number>();
    const hostInfo = (info?: RecordValue) => info?.__type__ === 'cc.PrefabInfo' && info.instance == null &&
        ref(info.root) === rootIndex && ref(info.asset) === 0 && info.asset.__uuid__ == null;
    for (const row of rows) {
        if (row?.__type__ !== 'cc.Node') continue;
        // A host component / child referenced by two serialized nodes is
        // unsafe even if one reference came from a foreign branch.
        if (Array.isArray(row._components)) for (const value of row._components) {
            const index = ref(value);
            componentOwners.set(index, (componentOwners.get(index) ?? 0) + 1);
        }
        if (Array.isArray(row._children)) for (const value of row._children) {
            const index = ref(value);
            childOwners.set(index, (childOwners.get(index) ?? 0) + 1);
        }
        const info = rows[ref(row._prefab)];
        // IDs from other instance chains are local to those instances. They
        // cannot establish or invalidate the identity of a host record.
        if (!hostInfo(info)) continue;
        const id = info.fileId;
        if (identifier(id)) idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
    }

    function visit(index: number, parent?: Target): void {
        const node = rows[index];
        if (node?.__type__ !== 'cc.Node' || visited.has(index)) throw new Error('目标节点层级损坏或重复挂载。');
        visited.add(index);
        const path = [parent?.path, String(node._name || '未命名')].filter(Boolean).join('/');
        const info = rows[ref(node._prefab)];
        const id = info?.fileId;
        // Never enter a foreign instance, including host children under an instance.
        // In sparse serialized instances the ancestor chain can be missing entirely.
        if (!hostInfo(info)) {
            warnings.push(path + '：嵌套实例或归属不明，整棵子树只读。');
            return;
        }
        if (!identifier(id) || idCounts.get(id) !== 1 ||
            (parent ? ref(node._parent) !== parent.index || childOwners.get(index) !== 1 :
                node._parent != null || childOwners.has(index)) ||
            !Array.isArray(node._children) || !Array.isArray(node._components)) {
            warnings.push(path + '：节点标识不唯一或结构不完整，跳过子树。');
            return;
        }
        const target: Target = {
            id, index, data: node, parent, path, components: new Map(), types: new Set(),
        };
        const byType = new Map<string, Component[]>();
        const ids = new Set<string>();
        for (const value of node._components) {
            const ci = ref(value);
            const data = rows[ci];
            if (!data || typeof data.__type__ !== 'string') throw new Error(path + '：组件引用损坏。');
            if (data._enabled !== false) target.types.add(data.__type__);
            if (!['cc.UITransform', 'cc.Sprite', 'cc.Widget'].includes(data.__type__)) continue;
            const meta = rows[ref(data.__prefab)];
            if (componentOwners.get(ci) !== 1 || ref(data.node) !== index ||
                meta?.__type__ !== 'cc.CompPrefabInfo' || !identifier(meta.fileId) || ids.has(meta.fileId)) {
                warnings.push(path + '：组件归属或标识不可靠，跳过子树。');
                return;
            }
            ids.add(meta.fileId);
            const same = byType.get(data.__type__) ?? [];
            same.push({ data, index: ci, id: meta.fileId });
            byType.set(data.__type__, same);
        }
        for (const [type, list] of byType) {
            if (list.length === 1) target.components.set(type, list[0]);
            else warnings.push(path + '：存在多个 ' + type + '，不修改该组件。');
        }
        targets.set(id, target);
        for (const child of node._children) visit(ref(child), target);
    }
    visit(rootIndex);
    const root = targets.values().next().value as Target | undefined;
    if (!root || root.index !== rootIndex) throw new Error('目标 Prefab 根节点身份不可靠，无法更新。');
    return { uuid: expected, root, targets, warnings };
}

export interface Patch {
    nodeFileId: string;
    componentFileId?: string;
    component: 'cc.Node' | 'cc.UITransform' | 'cc.Widget' | 'cc.Sprite';
    property: string;
    before: number | string;
    after: number | string;
}

interface Edit { before: number | string; after: number | string }

function patchPath(patch: Patch): string[] {
    switch (patch.component) {
        case 'cc.Node':
            if (['x', 'y'].includes(patch.property)) return ['_lpos', patch.property];
            break;
        case 'cc.UITransform':
            if (['width', 'height'].includes(patch.property)) return ['_contentSize', patch.property];
            break;
        case 'cc.Sprite':
            if (patch.property === 'spriteFrame') return ['_spriteFrame', '__uuid__'];
            break;
        case 'cc.Widget':
            if (['left', 'right', 'top', 'bottom', 'horizontalCenter', 'verticalCenter'].includes(patch.property)) {
                return ['_' + patch.property];
            }
    }
    throw new Error('不支持的写入属性。');
}

// Replace only selected scalar tokens. Serializing the whole parsed file can
// round unrelated script integers or change escaped strings / line endings.
function spliceJson(raw: string, edits: Map<string, Edit>): string {
    if (!edits.size) return raw;
    const tokens = /"(?:[^"\\]|\\.)*"|[{}\[\],:]|[^\s\[\]{},:"]+/g;
    let output = '', end = 0;
    const next = () => {
        const token = tokens.exec(raw);
        if (!token) throw new Error('Prefab 文件不完整。');
        return token[0];
    };
    function walk(path: string, token: string): void {
        if (token === '{' || token === '[') {
            const object = token === '{';
            const keys = new Set<string>();
            let current = next(), index = 0;
            while (current !== (object ? '}' : ']')) {
                const member = object ? JSON.parse(current) as string : String(index++);
                if (object) {
                    if (keys.has(member)) throw new Error('Prefab JSON 存在重复字段。');
                    keys.add(member);
                    if (next() !== ':') throw new Error('Prefab JSON 无效。');
                }
                // JSON Pointer escaping prevents a literal slash in a business field
                // from aliasing a nested token path.
                walk(path + '/' + member.replace(/~/g, '~0').replace(/\//g, '~1'), object ? next() : current);
                current = next();
                if (current === ',') current = next();
            }
            return;
        }
        const edit = edits.get(path);
        if (!edit) return;
        if (JSON.parse(token) !== edit.before) throw new Error('原属性已发生变化，请重新分析。');
        output += raw.slice(end, tokens.lastIndex - token.length) + JSON.stringify(edit.after);
        end = tokens.lastIndex;
        edits.delete(path);
    }
    walk('', next());
    if (edits.size) throw new Error('未能验证全部待写入属性。');
    return output + raw.slice(end);
}

export function writePatches(raw: string, prefab: Prefab, patches: Patch[]): string {
    const edits = new Map<string, Edit>();
    for (const patch of patches) {
        const owner = prefab.targets.get(patch.nodeFileId);
        if (!owner || owner === prefab.root) throw new Error('禁止修改根节点或未核验的节点。');
        const isNode = patch.component === 'cc.Node';
        const component = isNode ? owner : owner.components.get(patch.component);
        if (!component || (!isNode && component.id !== patch.componentFileId)) {
            throw new Error('组件标识已变，请重新分析。');
        }
        const keys = patchPath(patch);
        const path = '/' + [component.index, ...keys].join('/');
        if (edits.has(path)) throw new Error('同一属性被重复修改。');
        const old = keys.reduce((item, key) => item?.[key], component.data as any);
        if (patch.component === 'cc.Sprite') {
            if (!uuid(patch.after) || !uuid(old) || uuid(old) !== uuid(patch.before)) {
                throw new Error('SpriteFrame 的原引用或新 UUID 无效。');
            }
        } else if (!finite(patch.after) || !finite(old) || old !== patch.before) {
            throw new Error('坐标、尺寸或约束数值无效。');
        }
        edits.set(path, { before: old, after: patch.after });
    }
    return spliceJson(raw, edits);
}
