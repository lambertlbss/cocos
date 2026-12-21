import {
    blocksDescendants,
    isTerminalAction,
    isMergedResourceName,
    isNodeOverrideKind,
    kindForImportAction,
    normalizeImportAction,
} from '../../import-actions';
import type { ImportAction, NodeKind, TreeNodeDto } from '../../types';
import { ancestorsOfEmptyNodes, normalizeFigmaSliceDecision } from '../../figma/import-planner';
import { hiddenLayerIds } from '../../import-visibility';
import { commonListPrefabForUrl } from '../../common-list';

/** Project completed choices without changing the source DTO or saved strategies. */
export function applyCommonListPreview(
    roots: TreeNodeDto[],
    preferredActions: ReadonlyMap<string, ImportAction>,
    selections: ReadonlyMap<string, string>,
    explicitIds: ReadonlySet<string> = new Set(),
    importHiddenLayers = true,
): { tree: TreeNodeDto[]; preferredActions: Map<string, ImportAction>; selectedIds: Set<string> } {
    const actions = new Map(preferredActions);
    const selectedIds = new Set<string>();
    const hasEmpty = [...explicitIds].some((id) => actions.get(id) === 'empty');
    if (!selections.size && !hasEmpty) return { tree: roots, preferredActions: actions, selectedIds };
    const hidden = hasEmpty ? hiddenLayerIds(roots, importHiddenLayers) : new Set<string>();
    const emptyAncestors = hasEmpty ? ancestorsOfEmptyNodes(roots, (node) => ({
        action: hidden.has(node.id) ? 'ignore' : actions.get(node.id) ?? smartActionForNode(node),
        explicit: explicitIds.has(node.id),
        nineSlice: node.patchCandidate,
    }), (node) => node.reason === 'prefab-reference'
        || (actions.get(node.id) === 'generate' && Boolean(commonListPrefabForUrl(selections.get(node.id))))) : new Set<string>();
    const visit = (node: TreeNodeDto, blocked: boolean): { node: TreeNodeDto; selected: boolean } => {
        const action = normalizeImportAction(actions.get(node.id) ?? smartActionForNode(node));
        const remembered = commonListPrefabForUrl(selections.get(node.id));
        const prefab = !blocked && action === 'generate' ? remembered : undefined;
        const terminal = blocked || action === 'ignore' || Boolean(prefab)
            || (node.reason === 'prefab-reference' && !remembered)
            || (explicitIds.has(node.id) && isTerminalAction(action));
        const children = node.children.map((child) => visit(child, terminal));
        const selected = Boolean(prefab) || children.some((child) => child.selected);
        const clone = { ...node, commonListPrefab: remembered?.url, children: children.map((child) => child.node) };
        if (remembered) clone.action = action;
        if (remembered && node.reason === 'prefab-reference') {
            clone.reason = 'user-override';
            clone.warning = undefined;
        }
        if (prefab) {
            selectedIds.add(node.id);
            actions.set(node.id, 'generate');
            Object.assign(clone, { action: 'generate', kind: 'commonList', commonListPrefab: prefab.url,
                patchCandidate: false, sliceMode: undefined, renderSubtree: false, fold: undefined,
                absorbedNodeIds: undefined });
        } else if (!blocked && !explicitIds.has(node.id) && (selected || (emptyAncestors.has(node.id)
            && (action === 'render' || node.patchCandidate || node.fold)))) {
            actions.set(node.id, 'generate');
            Object.assign(clone, { action: 'generate', patchCandidate: false, sliceMode: undefined,
                renderSubtree: false, fold: undefined, absorbedNodeIds: undefined, reason: 'default-generate',
                warning: selected ? '内部已选择公共 List 预制体，保留节点结构' : undefined });
        }
        return { node: clone, selected };
    };
    return { tree: roots.map((node) => visit(node, false).node), preferredActions: actions, selectedIds };
}

export interface NodeStrategySummary {
    strategy?: string;
    warning?: string;
}

const REASON_LABELS: Record<NonNullable<TreeNodeDto['reason']>, string> = {
    ignored: '节点已忽略',
    'empty-node': '只保留节点名和画框，不导入自身内容或子节点。',
    'prefab-reference': '引用项目已有 Prefab',
    'root-structure': '保留根节点结构',
    'manual-export': 'Figma Export 资源边界',
    'slice-resource': '三/九宫资源边界',
    'prefix-merge': 'icon_/img_ 整层资源边界',
    'prefix-merge-slice-conflict': '保留内部独立三/九宫资源',
    'prefix-merge-override-conflict': '保留子层手动策略或命名',
    'semantic-container': '保留语义容器',
    'editable-text': '保留可编辑文字',
    'single-image-fold': '单图片包装层可折叠',
    'single-text-fold': '单文字包装层可折叠',
    'background-promotion': '背景可提升到父节点',
    'visual-fallback': '纯视觉子树使用 PNG',
    'default-generate': '保留可编辑结构',
    'user-override': '用户显式覆盖',
};

const FOLD_LABELS: Record<NonNullable<TreeNodeDto['fold']>, string> = {
    'single-image': '折叠单图片子层',
    'single-text': '折叠单文字子层',
    background: '提升背景子层',
};

const VECTOR_NODE_TYPES = new Set([
    'VECTOR',
    'BOOLEAN_OPERATION',
    'STAR',
    'LINE',
    'REGULAR_POLYGON',
    'RECTANGLE',
    'ELLIPSE',
]);

export function isVectorNodeType(type: string): boolean {
    return VECTOR_NODE_TYPES.has(type);
}

export function rerenderPreservingScroll(
    target: { scrollTop: number; scrollLeft: number },
    render: () => void,
    reset = false,
): void {
    const scrollTop = reset ? 0 : target.scrollTop;
    const scrollLeft = reset ? 0 : target.scrollLeft;
    try {
        render();
    } finally {
        target.scrollTop = scrollTop;
        target.scrollLeft = scrollLeft;
    }
}

export function smartActionForNode(node: TreeNodeDto): ImportAction {
    // Only a saved or newly selected per-node override may choose an empty frame.
    const inferred = node.action === 'empty' ? 'generate' : normalizeImportAction(node.action);
    if (node.reason === 'prefab-reference' && inferred !== 'ignore') return 'generate';
    if (node.patchCandidate) return normalizeFigmaSliceDecision({ action: inferred, kind: node.kind, nineSlice: false }, true).action;
    const renderSubtree = Boolean(node.renderSubtree) || (node.action as unknown) === 'merge';
    if (isVectorNodeType(node.type) && inferred !== 'ignore') {
        return 'render';
    }
    if (node.children.length && isTerminalAction(inferred) && !renderSubtree) {
        return 'generate';
    }
    return inferred;
}

export function defaultNineSliceIds(roots: TreeNodeDto[]): Set<string> {
    const result = new Set<string>();
    const visit = (node: TreeNodeDto): void => {
        if (node.patchCandidate) {
            result.add(node.id);
        }
        node.children.forEach(visit);
    };
    roots.forEach(visit);
    return result;
}

export function actionOptionsForNode(node: TreeNodeDto): Array<[ImportAction, string]> {
    const empty: [ImportAction, string] = ['empty', '空节点'];
    if (!commonListPrefabForUrl(node.commonListPrefab)) {
        if (node.reason === 'prefab-reference') return [['ignore', '忽略'], ['generate', '引用 Prefab'], empty];
        if (node.patchCandidate) return [['ignore', '忽略'], ['render', 'Figma 三/九宫'], empty];
    }
    return [
        ['ignore', '忽略'],
        ['generate', '生成'],
        ['render', isVectorNodeType(node.type) ? 'PNG Sprite' : 'PNG 整层'],
        ['transform', '更新'],
        empty,
    ];
}

export function kindOptionsForAction(action: ImportAction): Array<[NodeKind, string]> {
    if (action === 'empty') return [['node', 'Node']];
    if (action === 'render') {
        return [
            ['sprite', 'Sprite'],
            ['button', 'Button'],
        ];
    }
    return [
        ['auto', '自动'],
        ['node', 'Node'],
        ['sprite', 'Sprite'],
        ['label', 'Label'],
        ['richText', 'RichText'],
        ['button', 'Button'],
        ...(action === 'generate' ? [['commonList', '公共 List 预制体'] as [NodeKind, string]] : []),
        ['layout', 'Layout'],
    ];
}

export function strategySummaryForNode(
    node: TreeNodeDto,
    explicit = false,
    action = node.action,
): NodeStrategySummary {
    if (action === 'empty') return { strategy: REASON_LABELS['empty-node'] };
    const commonList = commonListPrefabForUrl(node.commonListPrefab);
    if (commonList && node.action === 'generate' && node.kind === 'commonList') return { strategy: `公共 List 预制体 · ${commonList.name}`,
        warning: '引用项目已有预制体，原设计子节点不再单独导入' };
    const details: string[] = [];
    const reason = node.reason === 'prefab-reference' ? node.reason
        : node.patchCandidate ? 'slice-resource' : explicit ? 'user-override' : node.reason;
    if (reason) {
        details.push(REASON_LABELS[reason]);
    }
    if (node.patchCandidate) details.push('Figma 分片优先 · 按 Figma 原始边界导入');
    if (node.fold && !explicit) {
        const absorbed = node.absorbedNodeIds?.length ?? 0;
        details.push(`${FOLD_LABELS[node.fold]}，吸收 ${absorbed} 个子层`);
    }
    return {
        strategy: details.length ? details.join(' · ') : undefined,
        warning: node.warning,
    };
}

export function effectiveKindForNode(
    node: TreeNodeDto,
    selectedKind: NodeKind,
    action: ImportAction,
    nineSlice = false,
): NodeKind {
    if (action === 'empty') return 'node';
    if (selectedKind === 'commonList' && action !== 'generate') {
        return action === 'render' || nineSlice || node.patchCandidate ? 'sprite' : 'node';
    }
    if (selectedKind === 'commonList' && !nineSlice && !node.patchCandidate) return 'commonList';
    if (node.reason === 'prefab-reference' && action !== 'ignore') return 'node';
    const resolvedKind = selectedKind === 'auto'
        ? node.kind === 'auto' ? 'node' : node.kind
        : selectedKind;
    const decision = normalizeFigmaSliceDecision({ action, kind: resolvedKind, nineSlice }, node.patchCandidate);
    // Keep retired kinds in old panel sessions on the automatic selection.
    const kind = isNodeOverrideKind(decision.kind) ? decision.kind : 'auto';
    return kindForImportAction(kind, decision.action, decision.nineSlice);
}

export function resolveEffectiveActions(
    roots: TreeNodeDto[],
    preferredActions: ReadonlyMap<string, ImportAction>,
    forcedRenderIds: ReadonlySet<string> = new Set(),
    explicitIds: ReadonlySet<string> = new Set(),
    renamedIds: ReadonlySet<string> = new Set(),
    importHiddenLayers = true,
): { actions: Map<string, ImportAction>; suppressed: Set<string> } {
    const actions = new Map<string, ImportAction>();
    const suppressed = new Set<string>();
    const hiddenIds = hiddenLayerIds(roots, importHiddenLayers);
    const visit = (node: TreeNodeDto, blockedByAncestor: boolean): void => {
        const requested = normalizeImportAction(preferredActions.get(node.id) ?? smartActionForNode(node));
        const commonList = requested === 'generate' && node.kind === 'commonList'
            ? commonListPrefabForUrl(node.commonListPrefab) : undefined;
        let preferred = requested;
        if (requested !== 'ignore' && requested !== 'empty') {
            if (forcedRenderIds.has(node.id)) preferred = 'render';
            if (commonList || node.reason === 'prefab-reference') preferred = 'generate';
            preferred = normalizeFigmaSliceDecision({ action: preferred, kind: node.kind,
                nineSlice: forcedRenderIds.has(node.id) }, node.patchCandidate).action;
        }
        const descendantHasProtectedBoundary = (child: TreeNodeDto): boolean =>
            explicitIds.has(child.id)
            || renamedIds.has(child.id)
            || forcedRenderIds.has(child.id)
            || child.patchCandidate
            || child.reason === 'prefab-reference'
            || ((preferredActions.get(child.id) ?? child.action) === 'generate' && child.kind === 'commonList'
                && Boolean(commonListPrefabForUrl(child.commonListPrefab)))
            || child.children.some(descendantHasProtectedBoundary);
        if (preferred === 'render'
            && node.reason === 'prefix-merge'
            && isMergedResourceName(node.name)
            && !explicitIds.has(node.id)
            && !forcedRenderIds.has(node.id)
            && !node.patchCandidate
            && node.children.some(descendantHasProtectedBoundary)) {
            preferred = 'generate';
        }
        const action = blockedByAncestor || hiddenIds.has(node.id) ? 'ignore' : normalizeImportAction(preferred);
        if (blockedByAncestor || hiddenIds.has(node.id)) {
            suppressed.add(node.id);
        }
        actions.set(node.id, action);
        const blocksChildren = blockedByAncestor || blocksDescendants(action)
            || (Boolean(commonList) && action !== 'ignore')
            || (node.reason === 'prefab-reference' && action !== 'ignore');
        node.children.forEach((child) => visit(child, blocksChildren));
    };
    roots.forEach((node) => visit(node, false));
    return { actions, suppressed };
}
