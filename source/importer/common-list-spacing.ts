import { commonListPrefabForUrl } from '../common-list';
import type { CommonListSpacing } from '../types';

type Axis = 'x' | 'y';
type SpacingValues = Partial<Record<Axis | 'primary', number>>;

interface SpacingBinding {
    id: string;
    component: any;
    target: any;
    property: string;
    serializedPath: string[];
    label: string;
    current: number;
    incoming?: number;
}

function finiteSpacing(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}

function spacingValues(spacing: CommonListSpacing | undefined): SpacingValues {
    if (spacing === undefined) return {};
    if (!spacing || typeof spacing !== 'object' || Array.isArray(spacing)) {
        throw new Error('公共 List 间距必须是有效数值。');
    }
    const result: SpacingValues = {};
    for (const axis of ['primary', 'x', 'y'] as const) {
        const value = spacing[axis];
        if (value === undefined) continue;
        if (!finiteSpacing(value)) throw new Error(`公共 List 的 ${axis} 间距不是有限数值。`);
        result[axis] = value;
    }
    return result;
}

function componentOn(node: any, type: any, label: string): any {
    const component = type && typeof node?.getComponent === 'function' ? node.getComponent(type) : undefined;
    if (!component) throw new Error(`公共 List 缺少预期绑定：${label}。`);
    return component;
}

function binding(
    id: string,
    target: any,
    property: string,
    label: string,
    incoming: number | undefined,
    serializedPath: string[] = [`_${property}`],
    component: any = target,
): SpacingBinding {
    const current = target?.[property];
    if (!target || (typeof target !== 'object' && typeof target !== 'function')
        || !(property in target) || !finiteSpacing(current)) {
        throw new Error(`公共 List 缺少有效间距绑定：${label}。`);
    }
    return { id, component, target, property, serializedPath, label, current, incoming };
}

function crossSpacing(values: SpacingValues, axis: Axis): number | undefined {
    // A one-dimensional Figma gap is represented by primary plus one physical
    // axis. Do not copy that same gap onto an adapter/layout's other axis.
    return values.primary === undefined || (values.x !== undefined && values.y !== undefined)
        ? values[axis]
        : undefined;
}

function axisBindings(
    target: any,
    xProperty: string,
    yProperty: string,
    mainAxis: Axis | undefined,
    values: SpacingValues,
    label: string,
): SpacingBinding[] {
    const x = mainAxis === 'x' ? values.x ?? values.primary
        : mainAxis === 'y' ? crossSpacing(values, 'x') : values.x;
    const y = mainAxis === 'y' ? values.y ?? values.primary
        : mainAxis === 'x' ? crossSpacing(values, 'y') : values.y;
    return [
        binding('x', target, xProperty, `${label}.${xProperty}`, x),
        binding('y', target, yProperty, `${label}.${yProperty}`, y),
    ];
}

function resolveBindings(node: any, name: string, values: SpacingValues, cc: any): SpacingBinding[] {
    switch (name) {
        case 'CommonCustomList': {
            const component = componentOn(node, 'CommonCustomListView', '根节点 CommonCustomListView');
            const axis = component.vertical || component.stopVertical ? 'y' : 'x';
            return [binding('scalar', component, 'space', 'CommonCustomListView.space', values[axis] ?? values.primary, ['space'])];
        }
        case 'CommonCustomListEx': {
            const component = componentOn(node, 'CommonCustomListViewEx', '根节点 CommonCustomListViewEx');
            const axis = component.vertical ? 'y' : 'x';
            return [binding('scalar', component, 'spacing', 'CommonCustomListViewEx.spacing', values[axis] ?? values.primary)];
        }
        case 'CommonListViewGrid': {
            const component = componentOn(node, 'CommonListViewGrid', '根节点 CommonListViewGrid');
            return axisBindings(component, 'spacingX', 'spacingY', undefined, values, 'CommonListViewGrid');
        }
        case 'CommonListAdapter':
        case 'CommonListAdapter2': {
            const component = componentOn(node, name, `根节点 ${name}`);
            const orientation = component.scrollManager?.orientation;
            if (orientation !== 0 && orientation !== 1) {
                throw new Error(`公共 List 缺少有效方向绑定：${name}.scrollManager.orientation。`);
            }
            const main: Axis = orientation === 0 ? 'y' : 'x';
            const cross: Axis = main === 'x' ? 'y' : 'x';
            return [
                binding('main', component.viewManager, 'spacing', `${name}.viewManager.spacing`, values[main] ?? values.primary,
                    ['viewManager', '_spacing'], component),
                binding('cross', component.layoutManager, 'spacing', `${name}.layoutManager.spacing`, crossSpacing(values, cross),
                    ['layoutManager', '_spacing'], component),
            ];
        }
        case 'PopupSelectRewardList':
        case 'PopupItemInfoList': {
            const child = typeof node?.getChildByName === 'function' ? node.getChildByName('node_icon') : undefined;
            if (!child) throw new Error('公共 List 缺少预期绑定：直接子节点 node_icon。');
            const layout = componentOn(child, cc?.Layout, 'node_icon 的 cc.Layout');
            if (layout.type !== 1 && layout.type !== 2 && layout.type !== 3) {
                throw new Error('公共 List 的 node_icon Layout 类型不支持间距同步。');
            }
            const main = layout.type === 1 ? 'x' : layout.type === 2 ? 'y' : undefined;
            return axisBindings(layout, 'spacingX', 'spacingY', main, values, 'node_icon.Layout');
        }
        default:
            return [];
    }
}

function stageSpacingOverrides(
    instance: any,
    cc: any,
    writes: Array<SpacingBinding & { value: number }>,
    restoreDefaults: boolean,
): { prefabInstance: any; overrides: any[] } | undefined {
    const prefabInstance = instance._prefab?.instance;
    const { PropertyOverrideInfo, TargetInfo } = cc?.Prefab?._utils ?? {};
    if (!Array.isArray(prefabInstance?.propertyOverrides)
        || typeof PropertyOverrideInfo !== 'function' || typeof TargetInfo !== 'function') {
        throw new Error('公共 List 缺少 Creator Prefab 实例覆盖信息。');
    }
    let overrides = prefabInstance.propertyOverrides;
    for (const slot of writes) {
        if (slot.incoming === undefined && !restoreDefaults) continue;
        const { component, serializedPath } = slot;
        const owner = component.node;
        const fileId = component.__prefab?.fileId;
        const backingOwner = serializedPath.slice(0, -1).reduce((object, key) => object?.[key], component);
        const backingProperty = serializedPath[serializedPath.length - 1];
        if (!owner || (owner !== instance && owner._prefab?.root !== instance)
            || typeof fileId !== 'string' || !fileId || backingOwner !== slot.target
            || !finiteSpacing(backingOwner[backingProperty])) {
            throw new Error(`公共 List 缺少可保存的 Prefab 间距绑定：${slot.label}。`);
        }
        const matchesSlot = (override: any): boolean => {
            const localID = override?.targetInfo?.localID;
            const path = override?.propertyPath;
            if (localID?.length !== 1 || localID[0] !== fileId || !Array.isArray(path)) return false;
            const shorter = path.length < serializedPath.length ? path : serializedPath;
            const longer = shorter === path ? serializedPath : path;
            if (!shorter.every((key, index) => key === longer[index])) return false;
            if (path.length !== serializedPath.length) {
                throw new Error(`公共 List 已有重叠的 Prefab 属性覆盖：${slot.label}。`);
            }
            return true;
        };
        const retained = overrides.filter((override: any) => !matchesSlot(override));
        if (slot.incoming !== undefined) {
            const targetInfo = new TargetInfo();
            targetInfo.localID = [fileId];
            const override = new PropertyOverrideInfo();
            override.targetInfo = targetInfo;
            override.propertyPath = serializedPath;
            override.value = Object.is(slot.value, -0) ? 0 : slot.value;
            retained.push(override);
        }
        if (slot.incoming !== undefined || retained.length !== overrides.length) overrides = retained;
    }
    return overrides !== prefabInstance.propertyOverrides ? { prefabInstance, overrides } : undefined;
}

/** Apply only the known public List bindings, in Creator's editor scene. */
export async function applyCommonListSpacing(
    instance: any,
    url: string,
    spacing: CommonListSpacing | undefined,
    cc: any,
    readSource?: () => Promise<any>,
    options?: { persist?: boolean },
): Promise<void> {
    const prefab = commonListPrefabForUrl(url);
    if (!prefab || (spacing === undefined && !readSource)) return;
    const values = spacingValues(spacing);
    const bindings = resolveBindings(instance, prefab.name, values, cc);
    let sourceBindings: Map<string, SpacingBinding> | undefined;
    if (readSource && bindings.some((slot) => slot.incoming === undefined)) {
        const source = await readSource();
        if (!source || source === instance) throw new Error('公共 List 源预制体数据未隔离，无法恢复默认间距。');
        sourceBindings = new Map(resolveBindings(source, prefab.name, {}, cc).map((slot) => [slot.id, slot]));
        if ([...sourceBindings.values()].some((sourceSlot) => bindings.some((slot) => slot.target === sourceSlot.target))) {
            throw new Error('公共 List 源间距组件未隔离，无法修改实例间距。');
        }
    }
    // Resolve and validate every value before writing any instance property.
    // Source nodes are read-only; reset omitted axes from copied numeric values.
    const writes = bindings.map((slot) => {
        const value = slot.incoming ?? sourceBindings?.get(slot.id)?.current ?? slot.current;
        if (!finiteSpacing(value)) throw new Error(`公共 List 的 ${slot.label} 间距无效。`);
        return { ...slot, value };
    });
    // Creator serializes a linked Prefab from its source and native instance overrides.
    // Updating a live component by itself does not persist through re-expansion.
    const staged = options?.persist ? stageSpacingOverrides(instance, cc, writes, Boolean(sourceBindings)) : undefined;
    const changed: typeof writes = [];
    try {
        for (const slot of writes) {
            if (Object.is(slot.current, slot.value)) continue;
            changed.push(slot);
            // Public setters keep Ex/Grid caches consistent. The adapter's
            // ViewManager setter explicitly skips its runtime reset in EDITOR.
            slot.target[slot.property] = slot.value;
        }
        if (staged) staged.prefabInstance.propertyOverrides = staged.overrides;
    } catch (error) {
        let restored = true;
        for (const slot of changed.reverse()) {
            try { slot.target[slot.property] = slot.current; } catch { restored = false; }
        }
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`公共 List 间距写入失败${restored ? '，已恢复原值' : '，部分原值未能恢复'}：${detail}`);
    }
}
