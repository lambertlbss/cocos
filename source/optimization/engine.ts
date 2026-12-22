import { createHash } from 'crypto';
import { readPrefab, writePatches, type Patch, type Target } from './engine-prefab';
import { pair } from './engine-figma';
import { compare } from './engine-compare';

export { source } from './engine-figma';
export type { Patch } from './engine-prefab';

export interface EngineOptions {
    strategy?: 'incremental' | 'follow';
    /** Operator decisions for this preview. Empty target explicitly detaches. */
    manual?: Record<string, string>;
    /** Last verified layer -> target identity for this exact copy only. */
    previous?: Record<string, string>;
    /** Figma pixels per Cocos unit for manually paired artwork. */
    scale?: number;
    /** Lowercase SHA-256 of original Figma image bytes, indexed by imageRef. */
    imageHashes?: Record<string, string>;
    currentImageHashes?: Record<string, string>;
    /** Caller checks final SpriteFrame dimensions before binding native-sized sprites. */
    verifyNativeSize?: boolean;
}

export interface Change {
    id: string;
    layerId: string;
    nodeFileId: string;
    path: string;
    field: 'x' | 'y' | 'width' | 'height' | 'image';
    before: number | string;
    after: number | string;
    conflict: boolean;
    requires?: string[];
    imageRef?: string;
    originalDigest?: string;
    oldUuid?: string;
    spriteType?: number;
    tiled?: boolean;
    nativeWidth?: number;
    nativeHeight?: number;
    patches: Patch[];
}

export interface Analysis {
    prefabUuid: string;
    rootFileId: string;
    sourceHash: string;
    warnings: string[];
    targets: {id: string; path: string}[];
    layers: {id: string; path: string}[];
    mappings: Record<string, string>;
    changes: Change[];
}

function hash(raw: string): string {
    return createHash('sha256').update(raw).digest('hex');
}

export function analyze(raw: string, prefabUuid: string, frame: unknown, options: EngineOptions = {}): Analysis {
    const prefab = readPrefab(raw, prefabUuid);
    const { pairs, layers, mappings } = pair(prefab, frame, options);
    const changes = compare(prefab, pairs, options);
    return {
        rootFileId: prefab.root.id, prefabUuid: prefab.uuid, sourceHash: hash(raw),
        warnings: prefab.warnings,
        targets: Array.from(prefab.targets.values(), ({id, path}: Target) => ({id, path})),
        layers, mappings, changes,
    };
}

/** Only use plans built in the main process. The panel supplies selected IDs, never patches. */
export function apply(raw: string, plan: Analysis, ids: string[], newSpriteUuids: Record<string, string> = {}):
    { text: string; patches: Patch[] } {
    if (hash(raw) !== plan.sourceHash) throw new Error('Prefab 已变化，请重新分析。');
    const prefab = readPrefab(raw, plan.prefabUuid);
    const selected = new Set(ids);
    const changes = plan.changes.filter(change => selected.has(change.id));
    if (prefab.root.id !== plan.rootFileId || selected.size !== ids.length || changes.length !== ids.length) {
        throw new Error('选择无效、重复或与预览不符。');
    }
    const patches: Patch[] = [];
    for (const change of changes) {
        if (change.requires?.some(id => !selected.has(id))) {
            throw new Error(change.path + '：请同时选中关联的尺寸和位置，或跳过这组修改。');
        }
        for (const patch of change.patches) {
            if (patch.component !== 'cc.Sprite') {
                patches.push({ ...patch });
                continue;
            }
            const after = newSpriteUuids[change.id];
            if (!after) throw new Error(change.path + '：新 SpriteFrame 尚未准备完成。');
            patches.push({ ...patch, after });
        }
    }
    return { text: writePatches(raw, prefab, patches), patches };
}
