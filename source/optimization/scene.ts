import type { Patch } from './engine';
import { normalizeCocosUuid } from '../roundtrip/uuid';

export interface LiveEdit {
    prefabUuid: string;
    rootFileId: string;
    rootUuid: string;
    patches: Patch[];
    verifyOnly?: boolean;
    preload?: boolean;
}

const allowed = new Map<string, string[]>([
    ['cc.Node', ['x','y']], ['cc.UITransform', ['width','height']],
    ['cc.Widget', ['left','right','top','bottom','horizontalCenter','verticalCenter']],
    ['cc.Sprite', ['spriteFrame']],
]);

/** Resolve the whole edit before touching the first object. Do not rebuild a business subtree. */
export function editLivePrefab(payload: LiveEdit, nodes: Map<string, any>, cc: any, frames: Map<string, any>): void {
    const seen = new Set<string>();
    const edits = payload.patches.map(p => {
        const node = nodes.get(p.nodeFileId);
        const key = JSON.stringify([p.nodeFileId, p.componentFileId, p.property]);
        if (!node || seen.has(key) || !allowed.get(p.component)?.includes(p.property)) {
            throw new Error('编辑目标、类型或字段不唯一，已停止。');
        }
        seen.add(key);
        let target = node;
        if (p.component !== 'cc.Node') {
            const type = cc[p.component.slice(3)];
            const matches = (node.components ?? node._components ?? []).filter((c: any) =>
                c.__prefab?.fileId === p.componentFileId && c instanceof type);
            if (!p.componentFileId || matches.length !== 1) throw new Error('目标组件身份已变化。');
            target = matches[0];
        } else if (p.componentFileId) throw new Error('位置修改不能指定组件。');
        const read = () => {
            if (p.component === 'cc.Sprite') return normalizeCocosUuid(target.spriteFrame?._uuid ?? target.spriteFrame?.uuid ?? '');
            return (p.component === 'cc.Node' ? node.position : target)[p.property];
        };
        const same = (value: string | number) => typeof value === 'string'
            ? p.component === 'cc.Sprite' && read() === normalizeCocosUuid(value)
            : Number.isFinite(value) && Number.isFinite(read()) && Math.abs(read() - value) < 0.0001;
        if (!same(payload.verifyOnly ? p.after : p.before)) throw new Error('编辑器中目标属性已变化，请重新分析。');
        const frame = frames.get(String(p.after));
        if (p.component === 'cc.Sprite') {
            if (!payload.verifyOnly && (!(frame instanceof cc.SpriteFrame)
                || normalizeCocosUuid(frame._uuid ?? frame.uuid) !== normalizeCocosUuid(String(p.after)))) {
                throw new Error('新图片尚未加载或身份不符。');
            }
        } else if (!Number.isFinite(p.after)) throw new Error('非法数值。');
        return {
            apply() {
                if (p.component === 'cc.Node') {
                    const {x,y,z} = node.position;
                    node.setPosition(p.property === 'x' ? p.after : x, p.property === 'y' ? p.after : y, z);
                } else if (p.component === 'cc.Sprite') target.spriteFrame = frame;
                else target[p.property] = p.after;
            },
            verify() { if (!same(p.after)) throw new Error('写入后属性与预览不同，已停止保存。'); },
        };
    });
    if (!payload.verifyOnly) for (const edit of edits) edit.apply();
    for (const edit of edits) edit.verify();
}
