'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {mkdtemp,rm,mkdir,writeFile,readFile,access} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const {dirname,join} = require('node:path');
const {fixture,uuid,other} = require('./optimization-engine-fixture');
const {OptimizationService} = require('../dist/optimization/service');
const {editLivePrefab} = require('../dist/optimization/scene');
const {journal,owner,assertOrdinary,mappingPath,exclusive} = require('../dist/optimization/store');
const {FigmaClient} = require('../dist/figma/client');

async function setup(t,{live=false,ordinary=null}={}) {
    const project=await mkdtemp(join(tmpdir(),'prefab-optimization-'));
    const previous=global.Editor;
    t.after(async()=>{ global.Editor=previous; await rm(project,{recursive:true,force:true}); });
    const f=fixture();
    f.image.fills=[];
    f.button.layer.relativeTransform[0][2]+=10;
    const link='https://www.figma.com/design/testAbc1234/name?node-id=5-2';
    const url='db://assets/bundles/prefabs/views/demo/Test.prefab';
    const file=join(project,url.slice(5)), meta=JSON.stringify({uuid,importer:'prefab'});
    await mkdir(dirname(file),{recursive:true});
    await writeFile(file,f.raw());await writeFile(file+'.meta',meta);
    const node={position:{...f.button.data._lpos},setPosition(x,y,z){this.position={x,y,z};}};
    const env={f,project,link,url,file,meta,live,node,dirty:false,events:[],reads:0,opens:0};
    const api={optimizationFrame:async()=>{env.reads++;return f.root;}};
    global.Editor={Project:{path:project},App:{version:'3.8.7'},Message:{request:async(channel,method,payload)=>{
        env.events.push(method);
        if (method==='query-asset-info') return [uuid,url].includes(payload) ?
            {uuid,url,importer:'prefab',type:'cc.Prefab',file,imported:true}:null;
        if(method==='reimport-asset'||method==='snapshot')return;
        if(method==='save-scene'){
            if (!env.dirty) {
                const raw=await readFile(file,'utf8');
                const x=JSON.parse(raw)[f.button.handle.__id__]._lpos.x;
                await writeFile(file,raw.replace('"x": '+x+',','"x": '+node.position.x+','));
            }
            env.dirty=false;
            return;
        }
        if(method==='query-dirty')return env.dirty;
        if(method==='query-is-ready')return true;
        if(method==='query-nodes-by-asset-uuid')return env.loaded?[{}]:[];
        if(method==='execute-scene-script'){
            if(payload.method==='inspectPrefabContext')return env.live ?
                {mode:'prefab',ready:true,currentUuid:uuid,rootUuid:'runtime',rootFileId:'host'} :
                {mode:'scene',ready:false,currentUuid:other};
            assert.equal(payload.method,'optimizePrefab');
            assert.ok(env.live);
            editLivePrefab(payload.args[0],new Map([['btn_close',node]]),{},new Map());
            return true;
        }
        assert.fail('unexpected call: '+channel+'/'+method);
    }}};
    const service=new OptimizationService({api:async()=>api,management:async()=>ordinary,
        open:async()=>{
            env.opens++;
            if (env.failOpen) throw new Error('mock open failure');
            env.live=true;
            node.position.x=JSON.parse(await readFile(file,'utf8'))[f.button.handle.__id__]._lpos.x;
        }});
    env.service=service;
    env.preview=(args={})=>service.request('preview',{link,...args});
    env.submit=(p,ids=p.changes.map(c=>c.id))=>service.request('apply',{token:p.token,ids});
    return env;
}

test('refreshes actual Cocos values, rejects stale preimages, replays and changes to the Figma copy',async t=>{
    const env=await setup(t);
    const {f,file}=env;
    const a=await env.preview();
    assert.equal(a.changes.length,1);
    assert.equal(a.changes[0].after,130);
    await assert.rejects(access(join(env.project,'figma-data')));
    const external=f.raw().replace('"x": 120,','"x": 125,');
    await writeFile(file,external);
    await assert.rejects(env.submit(a),/变化/);
    await assert.rejects(env.submit(a),/失效/);
    const b=await env.preview();
    assert.equal(b.changes[0].before,125);
    assert.equal(b.changes[0].conflict,true);
    f.button.layer.relativeTransform[0][2]+=3;
    await assert.rejects(env.submit(b),/Figma/);
    assert.equal(await readFile(file,'utf8'),external);
    assert.equal(await owner(uuid),undefined);
});

test('handover is separate, preserves old file, prevents ordinary reuse, stores no raw Figma ids or links',async t=>{
    const env=await setup(t,{ordinary:'sha256:'+'f'.repeat(64)});
    await assert.rejects(env.submit(await env.preview()),/转交/);
    const p=await env.preview();
    await env.service.request('handover',{token:p.token});
    await assert.rejects(assertOrdinary(uuid),/老界面/);
    assert.equal(await readFile(env.file,'utf8'),env.f.raw());
    await assert.rejects(env.submit(p),/失效/);
    const result=await env.submit(await env.preview());
    assert.equal(result.displayError,undefined);
    assert.equal(env.opens,1);
    const point=await journal(uuid,'current');
    const saved=await readFile(mappingPath(uuid,point.copy),'utf8');
    assert.doesNotMatch(saved,/testAbc1234|node-id|5:2|figma\.com/);
    assert.equal((await env.preview()).changes.length,0);
    assert.equal(await readFile(env.file+'.meta','utf8'),env.meta);
    await assert.rejects(env.submit(await env.preview(),['made-up']),/失效/);
    assert.equal((await journal(uuid,'current')).batch,point.batch);
});

test('open prefab uses in-memory fields and save, then verifies before user-initiated restore',async t=>{
    const env=await setup(t,{live:true});
    const result=await env.submit(await env.preview());
    assert.equal(result.displayError,undefined);
    assert.equal(env.node.position.x,130);
    assert.equal(env.opens,0);
    assert.ok(env.events.includes('snapshot') && env.events.includes('save-scene'));
    assert.ok(!env.events.includes('reimport-asset'));
    await env.service.request('restore',result);
    assert.equal(env.node.position.x,120);
    assert.equal(await readFile(env.file,'utf8'),env.f.raw());
    assert.equal(await journal(uuid,'current'),undefined);
});

test('editor state transition, dirty and dependency-loaded targets block before any write',async t=>{
    const env=await setup(t);
    let p=await env.preview();
    env.live=true;
    await assert.rejects(env.submit(p),/切换/);
    env.live=false;env.dirty=true;
    p=await env.preview();
    await assert.rejects(env.submit(p),/未保存/);
    assert.ok(!env.events.includes('save-scene'));
    p=await env.preview();
    await env.service.request('save',{token:p.token});
    assert.equal(env.dirty,false);
    env.loaded=true;
    await assert.rejects(env.submit(await env.preview()),/引用/);
    assert.equal(await readFile(env.file,'utf8'),env.f.raw());
});

test('failed auto-open retries display only; external edits block undo',async t=>{
    const env=await setup(t);
    env.failOpen=true;
    const result=await env.submit(await env.preview());
    assert.match(result.displayError,/mock open/);
    env.failOpen=false;
    const retry=await env.service.request('show',result);
    assert.equal(retry.displayError,undefined);
    assert.equal(env.events.filter(x=>x==='reimport-asset').length,1);
    const text=(await readFile(env.file,'utf8')).replace('close','openMenu');
    await writeFile(env.file,text);
    await assert.rejects(env.service.request('restore',result),/修改/);
    assert.equal(await readFile(env.file,'utf8'),text);
    assert.ok(await journal(uuid,'current'));
});

test('project-level write exclusion and recovery after saved data but no commit',async t=>{
    const env=await setup(t);
    await exclusive(()=>assert.rejects(exclusive(async()=>assert.fail()),/锁/));
    const request=global.Editor.Message.request;
    global.Editor.Message.request=async(...args)=>{
        if (args[1]==='reimport-asset') throw new Error('mock crash');
        return request(...args);
    };
    await assert.rejects(env.submit(await env.preview()),/mock crash/);
    const p=await env.preview();
    assert.ok(p.pending);
    await assert.rejects(env.submit(p),/未完成/);
    global.Editor.Message.request=request;
    await env.service.request('restore',{uuid,batch:p.restore});
    assert.equal(await readFile(env.file,'utf8'),env.f.raw());
    assert.equal(await journal(uuid,'pending'),undefined);
});

test('optimization requests shared data scoped to a single frame', async()=>{
    const client=new FigmaClient('unused');
    client.json=async path=>{
        const url=new URL(path,'https://example.com');
        assert.equal(url.pathname,'/v1/files/testAbc1234/nodes');
        assert.equal(url.searchParams.get('plugin_data'),'shared');
        assert.equal(url.searchParams.get('ids'),'5:2');
        return {nodes:{'5:2':{document:{id:'5:2',type:'FRAME'}}}};
    };
    assert.equal((await client.optimizationFrame('testAbc1234','5:2')).type,'FRAME');
});

test('manual history pairs only selected nodes, reuses identity, respects unlink and keeps no attribute baseline',async t=>{
    const env=await setup(t);
    const {f,url,service}=env;
    for(const layer of [f.root,f.button.layer,f.image]) delete layer.sharedPluginData;
    await assert.rejects(env.preview(),/手动选择/);
    const first=await env.preview({target:url});
    assert.equal(first.manualOnly,true);
    assert.equal(first.changes.length,0);
    const manual={[f.root.id]:'host',[f.button.layer.id]:'btn_close'};
    const paired=await env.preview({target:url,manual});
    assert.equal(paired.changes[0].after,130);
    await service.request('bind',{token:paired.token});
    assert.equal(await journal(uuid,'current'),undefined);
    f.button.data._lpos.x=124;
    await writeFile(env.file,f.raw());
    const newer=await env.preview({target:url});
    assert.deepEqual(newer.changes.map(c=>[c.before,c.after]),[[124,130]]);
    const remove=await env.preview({target:url,manual:{[f.button.layer.id]:''}});
    await service.request('bind',{token:remove.token});
    assert.deepEqual((await env.preview({target:url})).changes,[]);
    assert.equal(await readFile(env.file,'utf8'),f.raw());
});

test('copy registration cannot revive an earlier layer after an unrelated change or an older revision',async t=>{
    const env=await setup(t);
    const {f,service}=env;
    f.root.id='7:1';
    f.button.layer.id='7:2';
    const p=await env.preview();
    await service.request('bind',{token:p.token});
    f.button.layer.id='7:3';
    const replaced=await env.preview();
    assert.equal(replaced.changes.length,0);
    assert.match(replaced.warnings.join(' '),/继承/);
    f.root.sharedPluginData.cocosPrefabSync.root=JSON.stringify({...f.header,revision:0});
    await assert.rejects(env.preview(),/版本已回退/);
});

test('a verified full-source crop can replace a sprite, but cropping a subregion stays read-only',()=>{
    const f=fixture();
    const paint=f.image.fills[0];
    paint.scaleMode='CROP';
    paint.imageTransform=[[1,0,0],[0,1,0]];
    const options={imageHashes:{paint:'f'.repeat(64)}};
    assert.equal(f.plan(options).changes[0].field,'image');
    paint.imageTransform[0][2]=0.2;
    assert.deepEqual(f.plan(options).changes,[]);
});
