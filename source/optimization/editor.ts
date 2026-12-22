import { readFile } from 'fs/promises';
import { relative, resolve } from 'path';
import { isDeepStrictEqual } from 'util';
import packageJSON from '../../package.json';
import type { PrefabEditingState } from '../types';
import type { Patch } from './engine';
import { normalizeCocosUuid } from '../roundtrip/uuid';
import { checkedPath, hash, id, project, store } from './store';

export interface Target {
    uuid: string; url: string; path: string; raw: string; meta: string;
}
export interface Session {
    signature: string; dirty: boolean; live: boolean; rootUuid?: string; reason?: string;
}

export async function readTarget(ref: string): Promise<Target> {
    if (!ref || !(ref.startsWith('db://assets/') || /^[\da-f-]{36}$/i.test(ref))) throw new Error('请选取当前项目中的 Prefab。');
    const info = await Editor.Message.request('asset-db','query-asset-info',ref);
    if (!info || info.invalid || info.imported !== true || info.readonly || (info as any).readOnly || info.redirect
        || info.type !== 'cc.Prefab' || info.importer !== 'prefab' || info.isDirectory
        || !/^db:\/\/assets\/[^\\:]+\.prefab$/i.test(info.url) || info.url.split('/').some(x => x === '.' || x === '..')) {
        throw new Error('预制体不存在、正在导入、已重定向或不可编辑。请核对项目和完整路径。');
    }
    const uuid = id(info.uuid);
    if (ref.startsWith('db:') ? ref !== info.url : id(ref) !== uuid) throw new Error('Prefab 身份与选择不符。');
    const path = resolve(project(),info.url.slice(5));
    if (info.file && relative(info.file,path)!=='') throw new Error('AssetDB 路径与实际路径不一致。');
    await Promise.all([checkedPath(path),checkedPath(path + '.meta')]);
    const [raw, meta] = await Promise.all([readFile(path,'utf8'),readFile(path + '.meta','utf8')]);
    const native = JSON.parse(meta);
    if (native.importer !== 'prefab' || native.uuid !== uuid) throw new Error('Prefab 与配套 Meta 身份不一致。');
    return {uuid,url:info.url,path,raw,meta};
}
export async function assertCurrent(target:Target): Promise<void> {
    if (!isDeepStrictEqual(await readTarget(target.uuid),target)) throw new Error('预制体或 Meta 已发生变化，请重新分析。');
}

export async function sceneState(uuid:string,rootFileId:string): Promise<Session> {
    const state = await Editor.Message.request('scene','execute-scene-script',{
        name:packageJSON.name,method:'inspectPrefabContext',args:[{prefabUuid:uuid,rootFileId}],
    }) as PrefabEditingState;
    const dirty = await Editor.Message.request('scene','query-dirty');
    if (!['scene','prefab'].includes(state?.mode) || !state.currentUuid || typeof dirty !== 'boolean'
        || typeof state.ready !== 'boolean' || await Editor.Message.request('scene','query-is-ready') !== true) {
        throw new Error('编辑器状态未知，请等待场景加载完成。');
    }
    const live = state.ready;
    const signature = hash(JSON.stringify([state.mode,state.currentUuid,state.rootUuid,state.rootFileId,live]));
    let reason: string | undefined;
    if ((state.currentUuid === uuid && !live) || (live && (!state.rootUuid || state.mode!=='prefab'
        || state.currentUuid!==uuid || state.rootFileId!==rootFileId))) reason = '当前预制体根节点与磁盘不符。';
    if (!live) {
        const uses = await Editor.Message.request('scene','query-nodes-by-asset-uuid',uuid);
        if (!Array.isArray(uses) || uses.length) reason = '目标被当前编辑器引用或无法确认加载状态，请先打开目标再重新分析。';
    }
    return {signature,dirty,live,rootUuid:state.rootUuid,reason};
}
export async function verifySession(uuid:string,root:string,expected:Session): Promise<Session> {
    if ((Editor.App as any).version !== '3.8.7') throw new Error('仅在 Creator 3.8.7 开放更新。');
    const latest = await sceneState(uuid,root);
    if (latest.reason) throw new Error(latest.reason);
    if (latest.dirty || expected.dirty || latest.signature !== expected.signature) throw new Error('场景已切换或有未保存内容，请保存并重新分析。');
    return latest;
}

export async function liveEdit(target:Target, root:string, session:Session, patches: Patch[], verifyOnly:boolean, preload=false): Promise<void> {
    if (!session.live || !session.rootUuid) throw new Error('当前未打开目标预制体。');
    const ok = await Editor.Message.request('scene','execute-scene-script',{
        name:packageJSON.name,method:'optimizePrefab',
        args:[{prefabUuid:target.uuid,rootFileId:root,rootUuid:session.rootUuid,patches,verifyOnly,preload}],
    });
    if (ok !== true) throw new Error('编辑器校验失败。');
}

export async function save(): Promise<void> {
    await Editor.Message.request('scene','save-scene');
    for (let i=0;i<100;i++) {
        if (await Editor.Message.request('scene','query-dirty') === false) return;
        await new Promise(done=>setTimeout(done,120));
    }
    throw new Error('保存结果尚未确认。');
}

// Treat compressed resource UUIDs and JSON whitespace as representation details only.
function comparable(text:string): unknown {
    return JSON.parse(text,(key,value) => key === '__uuid__' && typeof value === 'string' ? normalizeCocosUuid(value) : value);
}
export function equivalent(a:string,b:string):boolean { return a === b || isDeepStrictEqual(comparable(a),comparable(b)); }

/** The scene and background paths share the same expected postimage and full-object audit. */
export async function commitPrefab(target: Target, root: string, session: Session, patches: Patch[], expected: string): Promise<Target> {
    await assertCurrent(target);
    await verifySession(target.uuid,root,session);
    if (session.live) {
        if (patches.some(p=>p.component==='cc.Sprite')) {
            await liveEdit(target,root,session,patches,false,true);
            await assertCurrent(target);
            await verifySession(target.uuid,root,session);
        }
        await Editor.Message.request('scene','snapshot');
        let saving = false;
        try {
            await liveEdit(target,root,session,patches,false);
            const check = await sceneState(target.uuid,root);
            if (check.signature !== session.signature || !check.live) throw new Error('编辑会话已改变。');
            await liveEdit(target,root,session,patches,true);
            await assertCurrent(target);
            if ((await sceneState(target.uuid,root)).signature!==session.signature) throw new Error('保存前场景已改变。');
            saving = true;
            await save();
        } catch (err) {
            if (!saving && (await sceneState(target.uuid,root)).signature === session.signature) {
                await Editor.Message.request('scene','snapshot-abort');
            }
            throw err;
        }
    } else {
        await assertCurrent(target);
        await store(target.path,expected);
        await Editor.Message.request('asset-db','reimport-asset',target.url);
    }
    const result = await readTarget(target.uuid);
    if (result.url !== target.url || result.meta !== target.meta || !equivalent(result.raw,expected)) {
        throw new Error('保存后完整校验未通过，检测到计划外修改。已保留恢复资料，暂停后续操作。');
    }
    if (session.live) {
        await verifySession(target.uuid,root,session);
        await liveEdit(target,root,session,patches,true);
    }
    return result;
}
