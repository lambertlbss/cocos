const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { analyze, apply, source } = require('../dist/optimization/engine');

const { fixture, uuid, other, oldImage, newImage, original, next, ref, mark, move, size } = require('./optimization-engine-fixture');

test('optimization uses latest Cocos positions once, preserving unrelated raw bytes and local Z', () => {
    const f=fixture();
    f.root.relativeTransform=move(1000,-280);
    assert.equal(source(f.root).prefabUuid,uuid);
    assert.deepEqual(f.plan().changes,[]);
    f.button.layer.relativeTransform[0][2]+=10;
    f.button.data._lpos.y+=30;
    const analysis=f.plan();
    assert.deepEqual(analysis.changes.map(c=>[c.field,c.before,c.after,c.conflict]),[['x',120,130,false]]);
    const result=f.save(analysis);
    assert.equal(result.text, f.raw().replace('"x": 120,','"x": 130,'));
    assert.deepEqual(analyze(result.text,uuid,f.root,{imageHashes:{paint:original}}).changes,[]);
    assert.throws(()=>apply(result.text,analysis,['x:btn_close']),/重新分析/);
});

test('stale position shows the actual design value instead of adding a historical delta', () => {
    const f=fixture();
    f.button.layer.relativeTransform[0][2]+=10;
    f.button.data._lpos.x=125;
    const plan=f.plan();
    assert.deepEqual(plan.changes.map(c=>[c.before,c.after,c.conflict]),[[125,130,true]]);
    assert.equal(apply(f.raw(),plan,[]).text,f.raw());
    assert.throws(()=>apply(f.raw(),plan,['x:btn_close','x:btn_close']),/选择无效/);
    assert.throws(()=>apply(f.raw(),plan,['delete']),/选择无效/);
});

test('absolute bottom Widget is updated with its matching position and no unrelated writes', () => {
    const f=fixture();
    f.button.add('Widget',{_alignFlags:4,_bottom:142,_isAbsBottom:true,_target:null});
    f.button.meta.widgetId='btn_closeWidget'; f.button.update();
    f.button.layer.relativeTransform[1][2]-=12;
    assert.deepEqual(f.save(f.plan()).patches.map(p=>[p.property,p.before,p.after]),
        [['bottom',142,154],['y',-338,-326]]);
    const widget=f.rows.find(r=>r.__type__==='cc.Widget');
    widget._alignFlags=5;
    assert.deepEqual(f.plan().changes,[]);
    widget._alignFlags=4; widget._isAbsBottom=false;
    assert.deepEqual(f.plan().changes,[]);
    widget._isAbsBottom=true; widget._target=ref(1);
    assert.deepEqual(f.plan().changes,[]);
});

test('parent/child movement and baked scale are inverted in local space, independent of page position', () => {
    const f=fixture();
    const sub=f.create('icon',f.button,20,20,10,0);
    f.button.meta.scaleX=f.button.data._lscale.x=2;
    f.button.meta.width=f.button.layer.size.x=240;
    f.button.meta.x=f.button.layer.relativeTransform[0][2]=320;
    f.button.update();
    sub.meta.width=sub.layer.size.x=40;
    sub.meta.x=sub.layer.relativeTransform[0][2]=120;
    sub.update();
    f.button.layer.relativeTransform[0][2]+=20;
    sub.layer.relativeTransform[0][2]+=8;
    assert.deepEqual(f.plan().changes.map(c=>[c.nodeFileId,c.after]),[['btn_close',140],['icon',14]]);
    sub.layer.relativeTransform[0][0]=-1;
    assert.deepEqual(f.plan().changes.map(c=>c.nodeFileId),['btn_close']);
});

test('resizing a non-centered node accounts for its anchor and guards companion fields', () => {
    const f=fixture();
    f.button.meta.anchorX=f.button.ui._anchorPoint.x=.25;
    f.button.meta.x=f.button.layer.relativeTransform[0][2]=410;
    f.button.update();
    f.button.layer.size.x+=20;
    const plan=f.plan();
    assert.deepEqual(plan.changes.map(c=>[c.field,c.after]),[['width',140],['x',125]]);
    assert.throws(()=>apply(f.raw(),plan,['x:btn_close']),/关联/);
    assert.equal(f.save(plan).patches.length,2);
    f.host.add('Layout',{});
    assert.deepEqual(f.plan().changes,[]);
});

test('copy of a whole frame works, but replacement of a single original carrier needs explicit inheritance', () => {
    const f=fixture();
    f.button.layer.relativeTransform[0][2]+=3;
    const previous=f.plan().mappings;
    f.button.layer.id='42:9';
    assert.deepEqual(f.plan({previous}).changes,[]);
    assert.deepEqual(f.plan().changes,[]);
    f.root.id='42:6';
    const plan=f.plan();
    assert.equal(plan.changes[0].after,123);
    assert.equal(plan.changes[0].conflict,true);
    assert.equal(f.plan({previous:plan.mappings}).changes[0].conflict,false);
    const duplicate=structuredClone(f.button.layer);
    duplicate.id='42:10'; duplicate.children[0].id='42:11';
    f.root.children.push(duplicate);
    assert.equal(f.plan().changes.length,0);
    assert.equal(f.plan({manual:{'42:10':''}}).changes.length,1);
});

test('losing the original on an already registered copy never hands off its identity across previews', () => {
    const f=fixture();
    f.root.id='11:1';
    f.button.layer.id='11:2';
    f.image.id='11:3';
    const stored=f.plan().mappings;
    const priorKey='absent-'+createHash('sha256').update('11:2').digest('hex');
    const missing={'11:1':stored['11:1'],[priorKey]:stored['11:2']};
    f.button.layer.id='11:22';
    f.button.layer.relativeTransform[0][2]+=10;
    const blocked=f.plan({previous:missing});
    assert.deepEqual(blocked.mappings,{'11:1':'host'});
    assert.deepEqual(blocked.changes,[]);
    // Even an intermediate save of only the surviving root cannot be
    // interpreted as two brand-new Frame copies.
    assert.deepEqual(f.plan({previous:blocked.mappings}).changes,[]);
    assert.equal(f.plan({previous:missing,manual:{'11:22':f.button.id}}).changes[0].after,130);
    f.button.layer.id='11:2';
    const restored=f.plan({previous:missing});
    assert.deepEqual(restored.mappings,stored);
    assert.equal(restored.changes[0].conflict,false);
});

test('one explicit manual inheritance overrides an original holder and keeps its selected image carrier', () => {
    const f=fixture();
    const previous=f.plan().mappings;
    const replacement=structuredClone(f.button.layer);
    replacement.id='11:2';
    replacement.children[0].id='11:3';
    replacement.children[0].fills[0].imageRef='newRef';
    replacement.relativeTransform[0][2]+=20;
    f.root.children.push(replacement);
    const manual={'11:2':f.button.id};
    const plan=f.plan({previous,manual,imageHashes:{paint:original,newRef:next}});
    assert.deepEqual(plan.mappings,{[f.root.id]:'host','11:2':f.button.id});
    assert.deepEqual(plan.changes.map(c=>[c.layerId,c.after]),[['11:2','newRef'],['11:2',140]]);
    const conflict=f.plan({previous,manual:{...manual,[f.button.layer.id]:f.button.id}});
    assert.deepEqual(conflict.changes,[]);
    const again=f.plan({previous:plan.mappings,manual});
    assert.deepEqual(again.mappings,plan.mappings);
});

test('a parent identity conflict suspends automatic child sprite updates without blocking an explicit assignment', () => {
    const f=fixture();
    const parent=f.create('panel',f.host,640,1000,0,0);
    f.host.data._children.shift();
    parent.data._children.push(f.button.handle);
    f.button.data._parent=parent.handle;
    f.button.meta.parentFileId=parent.id;
    f.button.update();
    f.root.children.shift();
    parent.layer.children.push(f.button.layer);
    const previous=f.plan().mappings;
    parent.layer.id='replacement';
    const imageHashes={paint:next};
    assert.deepEqual(f.plan({previous,imageHashes}).changes,[]);
    assert.equal(f.plan({previous,imageHashes,manual:{replacement:parent.id}}).changes[0].field,'image');
});

test('missing, changed, revoked and conflicting identities never silently bind to old targets', () => {
    const f=fixture();
    f.button.layer.relativeTransform[0][2]+=10;
    const previous=f.plan().mappings;
    mark(f.root,'root',{...f.header,revoked:['btn_close']});
    assert.deepEqual(f.plan({previous}).changes,[]);
    mark(f.root,'root',{...f.header,detached:true});
    assert.throws(()=>f.plan(),/解除/);
    mark(f.root,'root',{...f.header,prefabUuid:other});
    assert.throws(()=>f.plan(),/UUID/);
    mark(f.root,'root',{...f.header,rootFileId:'wrong'});
    assert.throws(()=>f.plan(),/根/);
    mark(f.root,'root',{...f.header,schemaVersion:3});
    assert.throws(()=>f.plan(),/版本/);
    mark(f.root,'root',f.header);
    f.button.meta.uiId='different';
    f.button.update();
    assert.deepEqual(f.plan().changes,[]);
    delete f.button.layer.sharedPluginData;
    assert.deepEqual(f.plan({previous}).changes,[]);
    delete f.root.sharedPluginData;
    assert.throws(()=>f.plan(),/缺少对应/);
});

test('nested source IDs cannot impersonate host nodes, even with a matching root ID', () => {
    const f=fixture();
    const foreign=f.create('foreign',f.host,120,40,0,0);
    Object.assign(f.rows[foreign.data._prefab.__id__],{fileId:'host',instance:ref(117),root:foreign.handle,asset:{__uuid__:other}});
    f.button.layer.relativeTransform[0][2]+=8;
    const plan=f.plan();
    assert.deepEqual(plan.targets.map(n=>n.id),['host','btn_close']);
    assert.equal(plan.changes.length,1);
    Object.assign(f.rows[foreign.data._prefab.__id__],{fileId:'btn_close',instance:null,root:ref(1),asset:ref(0)});
    assert.deepEqual(f.plan().changes,[]);
    f.rows[foreign.data._prefab.__id__].fileId='host';
    assert.throws(()=>f.plan(),/根节点/);
});

test('never mutate an aliased node or component through a second foreign owner', () => {
    const f=fixture();
    const foreign=f.create('foreign',f.host,120,40,0,0);
    Object.assign(f.rows[foreign.data._prefab.__id__],{instance:ref(117),root:foreign.handle,asset:{__uuid__:other}});
    f.button.layer.relativeTransform[0][2]+=8;
    assert.equal(f.plan().changes.length,1);
    foreign.data._components.push(f.button.data._components[0]);
    assert.deepEqual(f.plan().changes,[]);
    foreign.data._components.pop();
    foreign.data._children.push(f.button.handle);
    assert.deepEqual(f.plan().changes,[]);
});

test('unmarked historical art requires explicit mapping including a reference parent for positions', () => {
    const f=fixture();
    for(const layer of [f.root,f.button.layer,f.image]) delete layer.sharedPluginData;
    f.button.layer.relativeTransform[0][2]-=10;
    const manual={[f.button.layer.id]:'btn_close'};
    assert.deepEqual(f.plan().changes,[]);
    assert.equal(f.plan({manual}).changes.some(c=>c.field==='x'),false);
    manual[f.root.id]='host';
    const plan=f.plan({manual});
    assert.equal(plan.changes.find(c=>c.field==='x').after,110);
    assert.equal(f.plan({previous:plan.mappings}).changes.find(c=>c.field==='x').after,110);
    assert.throws(()=>f.plan({manual:{'x':'btn_close'}}),/已不存在/);
});

test('unchanged name with a new REST imageRef replaces only the matching sprite UUID', () => {
    const f=fixture();
    f.image.fills[0].imageRef='newRef';
    const plan=f.plan({imageHashes:{newRef:next}});
    assert.deepEqual(plan.changes.map(c=>[c.field,c.imageRef,c.oldUuid]),[['image','newRef',oldImage]]);
    assert.throws(()=>f.save(plan),/尚未准备/);
    assert.equal(f.save(plan,{'image:btn_close':newImage}).text,f.raw().replace(oldImage,newImage));
    assert.deepEqual(f.plan({imageHashes:{newRef:original}}).changes,[]);
    assert.deepEqual(f.plan({imageHashes:{newRef:next},currentImageHashes:{[oldImage]:next}}).changes,[]);
    f.sprite._spriteFrame.__uuid__=newImage;
    assert.equal(f.plan({imageHashes:{newRef:next}}).changes[0].conflict,true);
    assert.deepEqual(f.plan({imageHashes:{newRef:original}}).changes,[]);
    assert.equal(f.plan({strategy:'follow',imageHashes:{newRef:original}}).changes[0].conflict,true);
});

test('crop, multi-paint, missing sprite and ambiguous components cannot trigger a replacement', () => {
    const f=fixture();
    const imageHashes={paint:next};
    f.image.fills[0].scaleMode='CROP';
    assert.deepEqual(f.plan({imageHashes}).changes,[]);
    f.image.fills[0].scaleMode='FILL';
    f.image.fills.push({type:'SOLID'});
    assert.deepEqual(f.plan({imageHashes}).changes,[]);
    f.image.fills.pop();
    f.sprite._sizeMode=1;
    assert.deepEqual(f.plan({imageHashes}).changes,[]);
    f.sprite._sizeMode=0;
    f.sprite._spriteFrame=null;
    assert.deepEqual(f.plan({imageHashes}).changes,[]);
    f.sprite._spriteFrame={__uuid__:oldImage};
    f.button.add('Sprite',{_spriteFrame:{__uuid__:newImage},_type:0,_sizeMode:0});
    assert.deepEqual(f.plan({imageHashes}).changes,[]);
});

test('native-sized sprites require an explicit final-size verifier and unchanged numeric dimensions', () => {
    const f=fixture();
    const options={imageHashes:{paint:next},verifyNativeSize:true};
    f.sprite._sizeMode=1;
    const [row]=f.plan(options).changes;
    assert.deepEqual([row.nativeWidth,row.nativeHeight],[120,40]);
    f.sprite._sizeMode=2;
    assert.equal(f.plan(options).changes.length,1);
    f.button.ui._contentSize.width=0;
    assert.deepEqual(f.plan(options).changes,[]);
});

test('v2 contract consumes a synthetic shared payload matching the reverse-sync v2 schema', () => {
    const f=fixture();
    const asset='10000000-0000-4000-8000-000000000001';
    const end='10000000-0000-4000-8000-000000000002@f9941';
    const rootId='sampleRoot000000000001', buttonId='sampleButton0000000001';
    const exportId='sample-export-01';
    const uiId='sampleUi00000000000001', spriteId='sampleSprite0000000001';
    const digest='039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81';
    const common={schemaVersion:2,prefabUuid:asset,exportId};
    const coords={rotation:0,anchorX:.5,anchorY:.5,scaleX:1,scaleY:1};
    f.root.id='1:1'; f.button.layer.id='1:2'; f.image.id='1:3';
    f.root.size=size(640,480); f.host.ui._contentSize.height=480;
    f.button.layer.size=size(80,40); f.button.ui._contentSize.width=80;
    f.button.data._lpos.y=0;
    f.rows[f.host.data._prefab.__id__].fileId=rootId;
    f.rows[f.button.data._prefab.__id__].fileId=buttonId;
    f.rows[f.host.ui.__prefab.__id__].fileId='rootUi';
    f.rows[f.button.ui.__prefab.__id__].fileId=uiId;
    f.rows[f.sprite.__prefab.__id__].fileId=spriteId;
    f.sprite._spriteFrame.__uuid__=end;
    mark(f.root,'root',{...common,rootFileId:rootId,rootId:'1:1',scale:1,revision:1,revoked:[]});
    mark(f.root,'node',{...common,...coords,nodeFileId:rootId,parentFileId:null,uiId:'rootUi',path:'Test',
        layerId:'1:1',x:0,y:0,width:640,height:480,cocosX:0,cocosY:0,cocosWidth:640,cocosHeight:480});
    mark(f.button.layer,'node',{...common,...coords,nodeFileId:buttonId,parentFileId:rootId,uiId,spriteId,
        path:'Test/Button',layerId:'1:2',x:400,y:220,width:80,height:40,cocosX:120,cocosY:0,
        cocosWidth:80,cocosHeight:40,spriteFrameUuid:end,visualId:'1:3',fillMode:'FILL',
        fillOpacity:1,imageHash:'abc',imageDigest:digest});
    mark(f.image,'visual',{schemaVersion:2,exportId,nodeFileId:buttonId,role:'sprite',imageHash:'abc',index:0});
    f.button.layer.relativeTransform=move(400,220);
    assert.deepEqual(analyze(f.raw(),asset,f.root,{imageHashes:{paint:digest}}).changes,[]);
    f.button.layer.relativeTransform=move(410,220);
    const plan=analyze(f.raw(),asset,f.root,{imageHashes:{paint:next}});
    assert.deepEqual(plan.changes.map(c=>[c.field,c.before,c.after]),[['image',end,'paint'],['x',120,130]]);
    const selected=plan.changes.map(c=>c.id);
    const {text}=apply(f.raw(),plan,selected,{[selected[0]]:newImage});
    assert.equal(text,f.raw().replace(end,newImage).replace('"x": 120,','"x": 130,'));
});
