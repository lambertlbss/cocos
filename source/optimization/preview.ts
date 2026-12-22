import { parseFigmaSource } from '../figma/url';
import { join } from 'path';
import type { FigmaClient } from '../figma/client';
import { analyze, source, type Change, type Analysis } from './engine';
import { assertCurrent, readTarget, sceneState, type Target, type Session } from './editor';
import { hash, id, journal, mappingPath, nonce, optional, owner, parseCopy, project, record, store, type CopyRecord, type Owner } from './store';
import { imageMatches, inspectImage, planImages, scanDirectories, thumbnailImage, type ImagePlan,
    type ImageSnapshot, type ImageInput } from './assets';
import { message } from './recovery';

export interface PreviewRequest {
    link:string; target?:string; strategy?:'incremental'|'follow'; manual?:Record<string,string>;
    dir?:string; output?:string; approved?:string[]; names?:Record<string,string>; scale?:number;
}
export interface Connection {
    api:()=>Promise<FigmaClient>;
    management:(uuid:string)=>Promise<string|null>;
    open:(url:string,uuid:string,root:string)=>Promise<void>;
}
export interface Plan {
    token:string; expires:number; target:Target; analysis:Analysis; session:Session; owner?:Owner; ordinary:string|null;
    link:string; snapshot:string; copy:string; previous:string|null; next:string;
    images:Map<string,{old:ImageSnapshot; plan:ImagePlan}>;
    approved:string[]; dir:string; output:string; folders:string; preference?:string;
}
export type PreviewRow = Omit<Change,'patches'> & {
    oldUrl?:string; newUrl?:string; reuse?:boolean; oldPreview?:string; newPreview?:string; imageName?:string;
    adjustment?:string;
}
export type Preview = {
    token:string; uuid:string; url:string; title:string; strategy:string; manualOnly:boolean;
    changes:PreviewRow[]; targets:Analysis['targets']; layers:Analysis['layers']; mappings:Analysis['mappings'];
    warnings:string[]; session:Session; ordinary:string|null; canPair:boolean;
    scan:Awaited<ReturnType<typeof scanDirectories>>; output:string; approved:string[];
    restore?:string; pending?:boolean; scale:number;
};

function keyMap(input:Record<string,string>):Record<string,string> {
    return Object.fromEntries(Object.entries(input).map(([key,v])=>[hash(key),v]));
}
function unpack(map:Record<string,string>, layers:Map<string,string>):Record<string,string> {
    return Object.fromEntries(Object.entries(map).map(([key,v])=>[layers.get(key) ?? 'absent-' + key,v]));
}
function entries(node:any, ids:Map<string,string>,sources:Map<string,string>):void {
    if (typeof node.id !== 'string' || ids.has(hash(node.id))) throw new Error('无效或重复的设计图层。');
    ids.set(hash(node.id),node.id);
    sources.set(hash(node.id),hash(node.sharedPluginData?.cocosPrefabSync?.node ?? 'manual'));
    for (const child of node.children ?? []) entries(child,ids,sources);
}
export async function fetchFrame(link:string,api:FigmaClient) {
    const {fileKey,nodeId} = parseFigmaSource(link);
    if (!nodeId) throw new Error('请复制单个 Frame 的链接，需包含 node-id。');
    const frame = await api.optimizationFrame(fileKey,nodeId);
    // A fresh restoration on the same Figma root is a new design round.
    const origin=source(frame);
    return {frame,fileKey,copy:hash(JSON.stringify([fileKey,nodeId,origin?.exportId ?? 'manual'])),snapshot:hash(JSON.stringify(frame))};
}
export function defaultDirectory(url:string):string {
    const parts = url.match(/^db:\/\/assets\/(?:bundles\/)?prefabs\/views\/(.+)\/[^/]+\.prefab$/i);
    return parts ? 'db://assets/textures/views/' + parts[1].split('/').pop() : '';
}

function preferencePath(dir:string) {
    return join(project(),'temp','figma-importer','directories',hash(dir)+'.json');
}
export async function rememberDirectories(plan:Plan):Promise<void> {
    if (!plan.preference) return;
    try { await store(preferencePath(plan.dir),plan.preference); }
    catch { console.warn('未能保存本机目录选择，下次将重新扫描。'); }
}

export async function createPreview(args:PreviewRequest,connection:Connection):Promise<{plan:Plan;view:Preview}> {
    const api = await connection.api();
    const {frame,fileKey,copy,snapshot} = await fetchFrame(args.link,api);
    const origin = source(frame);
    if (!origin && !args.target) throw new Error('此稿没有来源标记，请手动选择已有预制体，再读取并关联图层。');
    const target = await readTarget(args.target || origin!.prefabUuid);
    const {uuid,url,raw} = target;
    if (origin && id(origin.prefabUuid)!==uuid) throw new Error('手选预制体和设计来源不一致，已停止。');
    const previous = await optional(mappingPath(uuid,copy));
    const sourceKey = hash(origin?.exportId ?? 'manual');
    const saved = parseCopy(previous,uuid,copy,sourceKey);
    if ((saved?.revision ?? 0) > (origin?.revision ?? 0)) throw new Error('关联版本已回退，请核对设计副本，不能自动恢复已解除的关系。');
    const layers = new Map<string,string>(), sources = new Map<string,string>();
    entries(frame,layers,sources);
    const prior = unpack(saved?.mapped ?? {}, layers);
    const manual = unpack(saved?.manual ?? {}, layers);
    for (const k of Object.keys(manual)) {
        if (k.startsWith('absent-')) delete manual[k];
        else if (manual[k] && saved?.manualSources?.[hash(k)]!==sources.get(hash(k))) {
            delete manual[k];
            prior[k]='';
        }
    }
    for (const [k,v] of Object.entries(args.manual ?? {})) {
        if (!layers.has(hash(k)) || typeof v !== 'string') throw new Error('手动关联已过期。');
        manual[k] = v;
    }
    const strategy = origin && args.strategy !== 'follow' ? 'incremental' : 'follow';
    const scale = origin?.scale ?? Number(args.scale ?? 1);
    if (!Number.isFinite(scale) || scale <= 0 || scale > 100) throw new Error('无效的设计倍率。');
    const options = {strategy,manual,previous:prior,scale,verifyNativeSize:true} as const;
    const preliminary = analyze(raw,uuid,frame,options);
    const root = preliminary.rootFileId;
    const managed = await owner(uuid);
    if ((managed && managed.rootFileId !== root) || (saved && saved.rootFileId !== root)) throw new Error('原根节点已重建，禁止继续使用旧关联。');
    const ordinary = managed ? null : await connection.management(uuid);
    const system = defaultDirectory(url);
    const dir = (args.dir ?? system).replace(/\/+$/,'');
    const scan = dir ? await scanDirectories(dir) : {dir,exists:false,folders:[],warning:'无法推断目录，请指定对应系统的真实静态目录。'};
    const warnings:string[] = [];
    const last = dir ? await optional(preferencePath(dir)) : null;
    let requested = args.approved ?? [dir], output = args.output || dir;
    if (last && !args.approved && scan.exists) {
        try {
            const prior = JSON.parse(last);
            const stillValid = (v:{url:string;uuid:string})=>scan.folders.some(f=>f.url===v.url && f.uuid===v.uuid);
            requested = prior.approved.filter(stillValid).map((v:{url:string})=>v.url);
            for (const item of prior.approved) if (!stillValid(item)) warnings.push('旧清理目录已失效，已移除：'+item.url);
            if (!args.output) {
                if (stillValid(prior.output)) output=prior.output.url;
                else { output=''; warnings.push('上次的图片目录已失效，请重新选择。'); }
            }
        } catch { requested=[];warnings.push('本机目录记录无效，请重新确认范围。'); }
    }
    const approved = dir===system ? [...new Set(requested)].filter(x=>scan.folders.some(f=>f.url===x)) : [];
    if (system!==dir) warnings.push('手动目录与预制体所属系统不一致，仅允许新建和复用图片，禁止清理。');
    const outputFolder = scan.folders.find(f=>f.url===output);
    const preference = outputFolder && dir===system ? record({output:outputFolder,approved:scan.folders.filter(x=>approved.includes(x.url))}) : undefined;
    const downloads = new Map<string,Buffer>();
    const hashes:Record<string,string> = Object.create(null);
    const refs = new Set(preliminary.changes.map(c=>c.imageRef).filter((ref):ref is string=>!!ref));
    if (refs.size) {
        try {
            const urls = await api.getImageFillUrls(fileKey);
            let total = 0;
            for (const ref of refs) {
                const address = urls[ref];
                if (!address || !/^https:\/\//i.test(address) || total >= 192*1024*1024) continue;
                try {
                    const bytes = await api.download(address,'优化预览');
                    total += bytes.length;
                    downloads.set(ref,bytes);
                    hashes[ref]=hash(bytes);
                } catch { warnings.push('有图片下载失败，相关图片已跳过。'); }
            }
        } catch { warnings.push('无法获取填充原图，暂时只预览可独立更新的属性。'); }
    }
    const analysis = refs.size ? analyze(raw,uuid,frame,{...options,imageHashes:hashes}) : preliminary;
    const images = new Map<string,{old:ImageSnapshot; plan:ImagePlan}>();
    const jobs:ImageInput[]=[];
    const originals = new Map<string,ImageSnapshot>();
    const changes:PreviewRow[]=[];
    for (const change of analysis.changes) {
        const {patches,...info}=change;
        if (info.field !== 'image') {
            const constraints = patches.filter(x=>x.component==='cc.Widget');
            changes.push({...info,adjustment:constraints.map(p=>'Widget.'+p.property+' '+p.before+' → '+p.after).join(' / ')});
            continue;
        }
        try {
            const bytes=downloads.get(info.imageRef ?? '');
            if (!bytes || !info.oldUuid) throw new Error('无法核实新旧图片。');
            const old = await inspectImage(info.oldUuid);
            if (await imageMatches(old,bytes)) continue;
            if (info.originalDigest && info.originalDigest !== old.hash) info.conflict=true;
            if (!scan.folders.some(f=>f.url===output)) throw new Error('请先选取真实的系统图片目录。');
            const name=args.names?.[info.id] || info.path.split('/').pop() || 'image';
            if (info.spriteType===1 && !Object.values(old.borders).some(Boolean)) throw new Error('九宫边距未知，已跳过。');
            jobs.push({id:info.id,name,bytes,tiled:info.tiled,borders:info.spriteType===1 ? old.borders : undefined});
            originals.set(info.id,old);
        } catch (err) { warnings.push(info.path+' · '+message(err)); }
    }
    if (jobs.length) {
        try {
            const planned = await planImages(output,jobs,(input,reason)=>warnings.push(input.name+' · '+reason));
            for (const plan of planned) {
                if (plan.alternatives?.length) warnings.push('存在多个兼容资源，输入对应文件名重新预览可复用：'+plan.alternatives.join('、'));
                const old = originals.get(plan.id)!;
                const {patches,...change}=analysis.changes.find(c=>c.id===plan.id)!;
                if (change.nativeWidth!==undefined && (plan.width!==change.nativeWidth || plan.height!==change.nativeHeight)) {
                    warnings.push(change.path+' · 新图尺寸与原生尺寸模式不匹配，已保留旧图。');
                    continue;
                }
                const oldPreview = await thumbnailImage(old).catch(()=>undefined);
                const newPreview = plan.bytes.length < 2*1024*1024
                    ? 'data:image/'+(plan.bytes[0]===255?'jpeg':'png')+';base64,'+plan.bytes.toString('base64') : undefined;
                const adjustment = plan.borders ? '请核对九宫边距（左、右、上、下） ' +
                    [plan.borders.left,plan.borders.right,plan.borders.top,plan.borders.bottom].join(' / ') : undefined;
                images.set(plan.id,{old,plan});
                changes.push({...change,conflict:change.conflict || !!plan.borders || (!!change.originalDigest && change.originalDigest !== old.hash),
                    oldUrl:old.url,newUrl:plan.url,reuse:!!plan.reuse,oldPreview,newPreview,imageName:plan.name,adjustment});
            }
        } catch(err) { warnings.push('图片准备受阻，仍可调整独立属性。'+message(err)); }
    }
    analysis.changes=analysis.changes.filter(c=>c.field!=='image'||images.has(c.id));
    const mapped=keyMap(analysis.mappings);
    const activeTargets=new Set(Object.values(mapped));
    const decisions={...saved?.manual}, manualSources={...saved?.manualSources};
    for (const [layer,targetId] of Object.entries(manual)) {
        const key=hash(layer);
        if (targetId && mapped[key]!==targetId) continue;
        decisions[key]=targetId;
        manualSources[key]=sources.get(key)!;
    }
    // Keep unresolved ownership so an unrelated save cannot authorize a copied replacement.
    for (const [key,targetId] of Object.entries(saved?.mapped ?? {})) {
        if (mapped[key]!==undefined || decisions[key]==='') continue;
        if (activeTargets.has(targetId)) decisions[key]='';
        else mapped[key]=targetId;
    }
    const next:CopyRecord = {version:2,uuid,rootFileId:root,copy,origin:sourceKey,revision:origin?.revision ?? 0,
        manual:decisions,manualSources,mapped};
    const session=await sceneState(uuid,root);
    const pending=await journal(uuid,'pending');
    const point=pending ?? await journal(uuid,'current');
    const token=nonce();
    const plan:Plan={token,expires:Date.now()+15*60_000,target,analysis,session,owner:managed,ordinary,
        link:args.link,snapshot,copy,previous,next:record(next),images,approved,dir,output,preference,folders:hash(JSON.stringify(scan.folders))};
    await assertCurrent(target);
    return {plan,view:{token,uuid,url,title:String(frame.name ?? ''),strategy,manualOnly:!origin,
        changes,targets:analysis.targets,layers:analysis.layers,mappings:analysis.mappings,
        warnings:[...analysis.warnings,...warnings],session,ordinary,canPair:plan.next!==previous && (!!Object.keys(mapped).length || !!previous),
        scan,output,approved,restore:point?.batch,pending:!!pending || !!point?.removing,scale}};
}
