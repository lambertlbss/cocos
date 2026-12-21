import type { ImportAction, LegacyImportAction, NodeKind } from './types';

export const IMPORT_ACTIONS = [
    'ignore',
    'generate',
    'render',
    'transform',
    'empty',
] as const satisfies readonly ImportAction[];

export function isImportAction(value: unknown): value is ImportAction {
    return IMPORT_ACTIONS.some((action) => action === value);
}

export const NODE_OVERRIDE_KINDS = [
    'auto', 'node', 'sprite', 'label', 'richText', 'button', 'layout', 'commonList',
] as const satisfies readonly NodeKind[];

export function isNodeOverrideKind(value: unknown): value is typeof NODE_OVERRIDE_KINDS[number] {
    return NODE_OVERRIDE_KINDS.some((kind) => kind === value);
}

/** Explicit visual-resource naming convention; other image-role aliases stay editable. */
export function isMergedResourceName(name: string): boolean {
    return /^(?:icon|img)_.+/i.test(name.trim().normalize('NFKC'));
}

/** Apply only to an explicit prefab reference, using its resource name. */
export function prefabUsesFigmaSize(name: string): boolean {
    return name.trim().normalize('NFKC').toLocaleLowerCase('en-US').startsWith('popup');
}

export function normalizeImportAction(value: unknown): ImportAction {
    if (value === 'merge' || value === 'svg') {
        return 'render';
    }
    return isImportAction(value) ? value : 'generate';
}

export function isTerminalAction(value: ImportAction | LegacyImportAction): boolean {
    const action = normalizeImportAction(value);
    return action === 'render' || action === 'transform' || action === 'empty';
}

export function blocksDescendants(value: ImportAction | LegacyImportAction): boolean {
    return normalizeImportAction(value) === 'ignore' || isTerminalAction(value);
}

export function kindForImportAction(
    kind: NodeKind,
    value: ImportAction | LegacyImportAction,
    nineSlice = false,
): NodeKind {
    if (value === 'empty') return 'node';
    if (nineSlice || normalizeImportAction(value) === 'render') {
        return kind === 'button' ? 'button' : 'sprite';
    }
    // A stale scene payload may still contain the retired scrollView kind.
    return isNodeOverrideKind(kind) ? kind : 'node';
}
