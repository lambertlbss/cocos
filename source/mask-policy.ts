import type { SceneNodeSpec } from './types';

export type MaskTarget = 'node' | 'tiled-helper';
export interface MaskDecision {
    shouldMask: boolean;
    reason: string;
    maskType: 'ellipse' | null;
}

/** Only the helper for an elliptical TILED image needs a runtime mask. */
export function shouldGenerateMask(spec: SceneNodeSpec, target: MaskTarget = 'node'): MaskDecision {
    const skip = (reason: string): MaskDecision => ({ shouldMask: false, reason, maskType: null });
    if (target === 'tiled-helper') {
        return (spec.action === 'generate' || spec.action === 'render')
            && Boolean(spec.sprite?.tiled) && spec.figmaType === 'ELLIPSE'
            ? { shouldMask: true, reason: 'tiled-ellipse-shape', maskType: 'ellipse' }
            : skip('no-tiled-ellipse');
    }
    if (spec.isRoot) return skip('import-root');
    if (spec.action !== 'generate') return skip('not-generated-container');
    if (spec.sprite) return skip('rasterized-node');
    if (spec.kind === 'label' || spec.kind === 'richText'
        || ['TEXT', 'VECTOR', 'BOOLEAN_OPERATION', 'STAR', 'LINE', 'REGULAR_POLYGON'].includes(spec.figmaType)) {
        return skip('not-container');
    }
    if (!spec.clipsContent) return skip('clip-content-disabled');
    if (!spec.children.length) return skip('no-children');
    // Figma clip content never creates a runtime mask on the imported container.
    return skip('container-clipping-disabled');
}

/** Cocos 3.8.x invokes Mask.onLoad only after activation in the scene hierarchy. */
export function setMaskShapeSafely(mask: any, type: number): void {
    if (mask.type === type && mask.inverted === false) return;
    if (mask.subComp === null) {
        // 3.8.7 serialized fields: public setters can dereference a null subComp.
        // Store configuration for the normal onLoad; never activate hidden nodes
        // or manually invoke lifecycle methods just to initialize a renderer.
        if (!Object.prototype.hasOwnProperty.call(mask, '_type')
            || !Object.prototype.hasOwnProperty.call(mask, '_inverted')) {
            throw new Error('Mask 尚未初始化且引擎字段不兼容，已停止配置；请检查 Cocos Creator 版本。');
        }
        mask._type = type;
        mask._inverted = false;
        return;
    }
    if (mask.type !== type) mask.type = type;
    if (mask.inverted !== false) mask.inverted = false;
}
