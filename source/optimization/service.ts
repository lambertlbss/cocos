import { join } from 'path';
import { isDeepStrictEqual } from 'util';
import { apply } from './engine';
import { createPreview, fetchFrame, rememberDirectories, type Connection, type Plan, type PreviewRequest } from './preview';
import { assertCurrent, commitPrefab, liveEdit, readTarget, save, sceneState, verifySession } from './editor';
import { backupDir, exclusive, hash, id, journal, mappingPath, nonce, optional, owner, ownerPath,
    record, replaceRecord, store, writeJournal, type Backup, type Owner } from './store';
import { assertImageCurrent, backupImage, createSystemDirectory, prepareImage, scanDirectories, type ImageSnapshot } from './assets';
import { Cleanup, message, promote, recover } from './recovery';

export interface Result {
    uuid:string; batch:string; url:string; count:number; created:string[]; displayError?:string; allowReview:boolean; backup:string;
}
type Command = PreviewRequest & { token:string; ids:string[]; uuid:string; batch:string };

function requirePlan(plan:Plan|undefined,token:string):Plan {
    if (!plan || token!==plan.token || Date.now()>plan.expires) throw new Error('预览已失效，请重新分析。');
    return plan;
}

export class OptimizationService {
    private plan?:Plan;
    private cleanup=new Cleanup();
    constructor(private readonly connection:Connection) {}

    invalidate():void {
        this.plan=undefined;
        this.cleanup=new Cleanup();
    }

    async request(action:string,input:Command):Promise<unknown> {
        switch (action) {
            case 'invalidate': this.invalidate(); return;
            case 'targets': {
                const list=await Editor.Message.request('asset-db','query-assets',{ccType:'cc.Prefab',pattern:'db://assets/**'});
                if (!Array.isArray(list)) throw new Error('无法读取当前项目预制体列表。');
                return list.filter(x=>x.url?.startsWith('db://assets/') && x.url.endsWith('.prefab') && !x.invalid)
                    .map(x=>x.url).sort();
            }
            case 'preview': {
                this.invalidate();
                const {plan,view}=await createPreview(input,this.connection);
                this.plan=plan;
                return view;
            }
            case 'restoreInfo': {
                const target=await readTarget(input.target || '');
                const point=await journal(target.uuid,'pending') ?? await journal(target.uuid,'current');
                if (!point) throw new Error('该预制体在本机没有可用恢复点。');
                return {uuid:target.uuid,batch:point.batch,url:target.url,backup:backupDir(target.uuid,point.batch)};
            }
            case 'restore':
                this.invalidate();
                return exclusive(()=>recover(id(input.uuid),input.batch));
            case 'show': return this.show(id(input.uuid),input.batch);
            case 'review': return this.cleanup.review(id(input.uuid),input.batch);
            case 'delete': return exclusive(()=>this.cleanup.remove(input.token,input.ids));
        }
        const plan=requirePlan(this.plan,input.token);
        this.plan=undefined;
        return exclusive(async()=>{
            const {target,analysis,session,ordinary}=plan;
            const root=analysis.rootFileId;
            if (action==='save') {
                const current=await sceneState(target.uuid,root);
                if (!session.dirty || !current.dirty || current.signature!==session.signature) throw new Error('当前编辑会话已变化。');
                await assertCurrent(target);
                return save();
            }
            if (action==='createDir') {
                if (!plan.dir) throw new Error('请先指定系统目录。');
                await assertCurrent(target);
                return createSystemDirectory(plan.dir);
            }
            if (await journal(target.uuid,'pending') || (await journal(target.uuid,'current'))?.removing) {
                throw new Error('请先恢复未完成的操作。');
            }
            await this.fresh(plan);
            if (action==='handover') {
                if (!ordinary || plan.owner) throw new Error('无有效的普通导入管理记录。');
                await this.claim(plan);
                return;
            }
            if (ordinary) throw new Error('原来源仍可普通重导，请先单独确认转交。');
            if (action==='bind') {
                if (plan.next===plan.previous || (!plan.previous && !Object.keys(analysis.mappings).length)) throw new Error('当前没有可保存的新关联。');
                await this.claim(plan);
                await replaceRecord(mappingPath(target.uuid,plan.copy),plan.previous,plan.next);
                return;
            }
            if (action!=='apply') throw new Error('未知操作。');
            return this.update(plan,input.ids);
        });
    }

    private async fresh(plan:Plan):Promise<void> {
        const {uuid}=plan.target;
        const latest=await fetchFrame(plan.link,await this.connection.api());
        if (latest.snapshot!==plan.snapshot || latest.copy!==plan.copy) throw new Error('Figma 选中副本已变化，请重新分析。');
        if (!isDeepStrictEqual(plan.owner,await owner(uuid)) || (!plan.owner && await this.connection.management(uuid)!==plan.ordinary)
            || await optional(mappingPath(uuid,plan.copy))!==plan.previous) throw new Error('管理方式或图层关联已变化，请重新分析。');
        await assertCurrent(plan.target);
        await verifySession(uuid,plan.analysis.rootFileId,plan.session);
    }

    private async claim(plan:Plan):Promise<void> {
        if (plan.owner) return;
        const {uuid}=plan.target;
        const data:Owner={version:2,uuid,rootFileId:plan.analysis.rootFileId,mode:'optimization',previous:plan.ordinary};
        await replaceRecord(ownerPath(uuid),null,record(data));
        plan.owner=data;
    }

    private async update(plan:Plan,ids:string[]):Promise<Result> {
        const {target,analysis,session,copy,previous,next}=plan;
        const {uuid,url,raw,meta}=target;
        const rootFileId=analysis.rootFileId;
        if (!Array.isArray(ids) || !ids.length || new Set(ids).size!==ids.length) throw new Error('请选择有效的更新项。');
        // Exercise dependency, identity and field guards before preparing any image.
        const changes=analysis.changes.filter(c=>ids.includes(c.id));
        if (changes.length!==ids.length || changes.some(c=>c.requires?.some(key=>!ids.includes(key)))) {
            throw new Error('选择已失效或缺少依赖的尺寸与位置，请核对预览。');
        }
        const jobs=ids.flatMap(key=>plan.images.has(key) ? [plan.images.get(key)!] : []);
        if (jobs.length) {
            const scan=await scanDirectories(plan.dir);
            if (scan.warning || hash(JSON.stringify(scan.folders))!==plan.folders) throw new Error('目录已改变，请重新分析。');
        }
        const batch=nonce();
        const backup=backupDir(uuid,batch);
        const old=[...new Map(jobs.map(j=>[j.old.uuid,j.old])).values()];
        if (jobs.some(j=>j.plan.reuse?.uuid===j.old.uuid)) throw new Error('图片引用没有变化，请重新预览。');
        await store(join(backup,'original.prefab'),raw);
        await store(join(backup,'original.prefab.meta'),meta);
        for (const image of old) {
            await assertImageCurrent(image);
            await backupImage(image,backup);
        }
        await assertCurrent(target);
        await verifySession(uuid,rootFileId,session);
        await this.claim(plan);
        const data: Backup={version:2,uuid,rootFileId,url,batch,copy,before:hash(raw),meta:hash(meta),after:hash(raw),
            oldRecord:previous,newRecord:next,old,created:[],deleted:[],dirs:plan.approved,patches:[],editor:session.live};
        await writeJournal('pending',data);
        const outputs=new Map<string,ImageSnapshot>();
        const frames:Record<string,string>=Object.create(null);
        try {
            for (const job of jobs) {
                const asset=job.plan;
                if (!outputs.has(asset.url)) {
                    if (hash(asset.bytes)!==asset.hash) throw new Error('图片内容与预览不符。');
                    if (!asset.reuse) {
                        data.created.push(asset.url);
                        await writeJournal('pending',data);
                    }
                    outputs.set(asset.url,await prepareImage(asset));
                }
                const image=outputs.get(asset.url)!;
                const change=changes.find(c=>c.id===asset.id)!;
                if (change.nativeWidth!==undefined && (!image.untrimmed || image.width!==change.nativeWidth || image.height!==change.nativeHeight)) {
                    throw new Error('原生图片尺寸或裁边与预览不同，已暂停换绑。');
                }
                if (job.old.uuid===image.uuid) throw new Error('新旧图片属于同一源文件，请重新分析。');
                frames[asset.id]=image.spriteFrameUuid;
            }
            const applied=apply(raw,analysis,ids,frames);
            if (!applied.patches.length || applied.text===raw) throw new Error('没有可写入的变化。');
            data.after=hash(applied.text);
            data.patches=applied.patches;
            await writeJournal('pending',data);
            await this.fresh(plan);
            for (const snapshot of [...old,...outputs.values()]) await assertImageCurrent(snapshot);
            const saved=await commitPrefab(target,rootFileId,session,applied.patches,applied.text);
            data.after=hash(saved.raw);
            await writeJournal('pending',data);
            for (const image of outputs.values()) await assertImageCurrent(image);
            await assertCurrent(saved);
            await replaceRecord(mappingPath(uuid,copy),previous,next);
            await promote(data);
            await rememberDirectories(plan);
        } catch (err) {
            throw new Error(message(err)+' 已保留本次恢复资料，请核对后使用「恢复上次更新」。'+
                (data.created.length ? ' 请检查本次可能已创建的图片：'+data.created.join('、') : ''));
        }
        return this.show(uuid,batch,ids.length);
    }

    private async show(uuid:string,batch:string,count=0):Promise<Result> {
        const point=await journal(uuid,'current');
        if (!point || point.batch!==batch) throw new Error('恢复点已更新，无法重试。');
        const result:Result={uuid,batch,url:point.url,count,created:point.created,allowReview:false,backup:backupDir(uuid,batch)};
        try {
            const target=await readTarget(uuid);
            if (target.url!==point.url || hash(target.raw)!==point.after || hash(target.meta)!==point.meta) throw new Error('更新后目标已变化。');
            const state=await sceneState(uuid,point.rootFileId);
            if (state.reason) throw new Error(state.reason);
            if (state.dirty) throw new Error('当前有未保存修改，请处理后重试打开。');
            if (!state.live) await this.connection.open(point.url,uuid,point.rootFileId);
            const check=await sceneState(uuid,point.rootFileId);
            await verifySession(uuid,point.rootFileId,check);
            await liveEdit(target,point.rootFileId,check,point.patches,true);
            result.allowReview=point.old.length>0;
        } catch (err) { result.displayError=message(err); }
        return result;
    }
}
