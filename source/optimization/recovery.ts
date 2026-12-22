import { join } from 'path';
import { normalizeCocosUuid } from '../roundtrip/uuid';
import { backupDir, checkpoints, forget, hash, journal, mappingPath, nonce, optional, owner,
    replaceRecord, retire, writeJournal, type Backup } from './store';
import { assertCurrent, commitPrefab, equivalent, readTarget, sceneState, verifySession } from './editor';
import { assertImageCurrent, checkRestoreImage, deleteImage, restoreImage, reviewImages, validateBackup,
    type ImageSnapshot } from './assets';
import type { Patch } from './engine';

export interface CleanupItem { key:string; url:string; status:string; reason:string; references:string[] }
type Report = {token:string; uuid:string; batch:string; allowed:Map<string,ImageSnapshot>};
const dir = (b:Backup) => backupDir(b.uuid,b.batch);
const fingerprint = (image:ImageSnapshot) => [image.uuid,image.hash,image.metaHash,image.url].join('|');

async function original(data: Backup): Promise<{raw:string; meta:string}> {
    const [raw,meta]=await Promise.all(['original.prefab','original.prefab.meta'].map(f=>optional(join(dir(data),f))));
    if (!raw || !meta || hash(raw)!==data.before || hash(meta)!==data.meta) throw new Error('预制体或 Meta 备份校验失败。');
    const managed = await owner(data.uuid);
    if (!managed || managed.rootFileId!==data.rootFileId) throw new Error('目标管理记录已变化。');
    return {raw,meta};
}

export async function promote(data:Backup):Promise<void> {
    const prior = await journal(data.uuid,'current');
    if (prior?.removing) throw new Error('上次清理尚未完成，不能替换恢复点。');
    await writeJournal('current',data);
    await forget('pending',data);
    if (prior && prior.batch !== data.batch) await retire(prior);
}
async function current(data:Backup):Promise<void> {
    const latest = await readTarget(data.uuid);
    if (latest.url !== data.url || hash(latest.raw) !== data.after || hash(latest.meta) !== data.meta
        || await optional(mappingPath(data.uuid,data.copy)) !== data.newRecord) {
        throw new Error('预制体、Meta 或映射已发生变化，请核实后再处理。');
    }
    const session = await sceneState(data.uuid,data.rootFileId);
    if (!session.live) throw new Error('请先打开已更新的目标预制体。');
    await verifySession(data.uuid,data.rootFileId,session);
}
async function dependencies(image:ImageSnapshot):Promise<Backup[]> {
    const used:Backup[] = [];
    for (const point of await checkpoints()) {
        for (const old of point.old) {
            if (old.uuid !== image.uuid) continue;
            if (point.editor) throw new Error('其他预制体仍可能通过编辑器撤销恢复该图片。');
            await original(point);
            if (!point.patches.some(p=>p.component==='cc.Sprite' && p.property==='spriteFrame'
                && normalizeCocosUuid(String(p.before))===old.spriteFrameUuid
                && normalizeCocosUuid(String(p.after)).split('@')[0]!==old.uuid)) throw new Error('缺少该图片的实际换绑记录。');
            if (fingerprint(old) !== fingerprint(image)) throw new Error('其他预制体的恢复点需要不同版本的图片。');
            await validateBackup(old,dir(point));
            used.push(point);
        }
    }
    return used;
}

export class Cleanup {
    private report?: Report;

    async review(uuid:string, batch:string): Promise<{token:string; items:CleanupItem[]}> {
        this.report = undefined;
        const data = await journal(uuid,'current');
        if (!data || data.batch !== batch) throw new Error('该报告已过期。');
        await current(data);
        const images = data.old.filter(x => !data.deleted.includes(x.uuid));
        const allowed = new Map<string,ImageSnapshot>();
        const reviews = await reviewImages(images,data.dirs);
        const items:CleanupItem[] = [];
        for (const [index,image] of images.entries()) {
            const key = nonce();
            let {status,reason,references} = reviews[index];
            if (status === 'free') {
                try {
                    if (data.editor) throw new Error('本轮在编辑器内更新，撤销仍可能恢复旧引用。仅报告，保留图片。');
                    if (!(await dependencies(image)).some(b=>b.batch===batch)) throw new Error('本次备份未通过检查。');
                    allowed.set(key,image);
                } catch (e) { status='unknown'; reason=message(e); }
            }
            items.push({key,url:image.url,status,reason,references});
        }
        const token = nonce();
        this.report = {token,uuid,batch,allowed};
        return {token,items};
    }

    async remove(token:string, keys:string[]):Promise<string[]> {
        const report = this.report;
        this.report = undefined;
        if (!report || report.token !== token || !Array.isArray(keys) || keys.length===0 ||
            new Set(keys).size !== keys.length || keys.some(k => !report.allowed.has(k))) throw new Error('请重新检查并勾选当前可清理项。');
        const {uuid,batch,allowed} = report;
        const data = await journal(uuid,'current');
        if (!data || data.batch !== batch || data.editor) throw new Error('已失效的清理请求。');
        const notes:string[] = [];
        for (const key of keys) {
            const image = allowed.get(key)!;
            try {
                await current(data);
                const points = await dependencies(image);
                if (!points.some(b=>b.batch===batch)) throw new Error('缺少本批可恢复的备份。');
                await assertImageCurrent(image);
                await deleteImage(image,data.dirs,dir(data),async()=>{
                    await current(data);
                    const checked = await dependencies(image);
                    if (checked.map(p=>p.batch).sort().join() !== points.map(p=>p.batch).sort().join()) throw new Error('恢复点已变化。');
                    data.removing=image.uuid;
                    await writeJournal('current',data);
                },()=>current(data));
                for (const point of points) {
                    if (point.batch===batch) continue;
                    if (!point.deleted.includes(image.uuid)) point.deleted.push(image.uuid);
                    await writeJournal('current',point);
                }
                data.deleted.push(image.uuid);
                delete data.removing;
                await writeJournal('current',data);
                notes.push('已删除 ' + image.url);
            } catch (err) {
                notes.push('未确认删除 ' + image.url + ' · ' + message(err));
                if (data.removing) {
                    try {
                        await assertImageCurrent(image);
                        delete data.removing;
                        await writeJournal('current',data);
                    } catch { notes.push('删除结果不明，请先核对原图、Meta 与本机恢复清单。'); break; }
                }
            }
        }
        return notes;
    }
}
export function message(e:unknown):string { return e instanceof Error ? e.message : String(e); }

export async function recover(uuid:string,batch:string):Promise<string> {
    const pending = await journal(uuid,'pending');
    const data = pending ?? await journal(uuid,'current');
    if (!data || data.batch !== batch) throw new Error('恢复点已变化，请核实清单。');
    const {raw,meta} = await original(data);
    const target = await readTarget(uuid);
    const session = await sceneState(uuid,data.rootFileId);
    await verifySession(uuid,data.rootFileId,session);
    const map = mappingPath(uuid,data.copy);
    const mapping = await optional(map);
    if (data.url !== target.url || target.meta !== meta || (hash(target.raw) !== data.after && hash(target.raw) !== data.before)
        || (mapping !== data.newRecord && mapping !== data.oldRecord)) {
        throw new Error('检测到其他人修改过文件或映射，已停止整个恢复操作。');
    }
    if (pending && (await journal(uuid,'current'))?.batch === batch && hash(target.raw) === data.after && mapping === data.newRecord) {
        await forget('pending',pending);
        return '已核实上次提交完整，完成收尾，未重复写入。';
    }
    for (const image of data.old) await checkRestoreImage(image,dir(data),data.deleted.includes(image.uuid) || data.removing===image.uuid);
    for (const image of data.old) {
        if (data.deleted.includes(image.uuid) || data.removing===image.uuid) await restoreImage(image,dir(data),true);
    }
    await assertCurrent(target);
    if (await optional(map) !== mapping) throw new Error('恢复期间映射已改变。');
    if (!equivalent(raw,target.raw)) {
        const reverse:Patch[] = data.patches.map(p=>({...p,before:p.after,after:p.before}));
        await commitPrefab(target,data.rootFileId,session,reverse,raw);
    }
    await replaceRecord(map,mapping,data.oldRecord);
    await forget(pending ? 'pending':'current',data);
    await retire(data);
    return '已恢复预制体、对应映射和所需旧图。新建图片仍保留。';
}
