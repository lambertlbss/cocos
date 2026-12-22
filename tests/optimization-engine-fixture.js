const { analyze, apply } = require('../dist/optimization/engine');

const uuid = 'e95f0c34-bc1f-4c97-a47b-a960edcc69b3';
const other = '51726dc2-6890-4af1-948e-8ccad17a426a';
const oldImage = 'a7873732-01ad-4aed-9517-902931a8c6ad@f9941';
const newImage = 'eaada424-c090-41dd-9910-0168547e663b@f9941';
const original = 'a'.repeat(64);
const next = 'b'.repeat(64);
const ref = __id__ => ({ __id__ });
const mark = (node, key, data) => {
    (node.sharedPluginData ??= {}).cocosPrefabSync ??= {};
    node.sharedPluginData.cocosPrefabSync[key] = JSON.stringify(data);
};
const size = (x, y) => ({ x, y });
const move = (x, y) => [[1, 0, x], [0, 1, y]];

function fixture() {
    const rows = [{ __type__: 'cc.Prefab', data: ref(1) }];
    const push = obj => ref(rows.push(obj) - 1);
    const root = { id: '5:2', type: 'FRAME', name: 'Demo', size: size(640, 1000), children: [] };
    const header = { schemaVersion: 2, prefabUuid: uuid, exportId: 'round-1', rootId: root.id,
        rootFileId: 'host', scale: 1, revoked: [], revision: 1 };
    mark(root, 'root', header);
    const shared = { schemaVersion: 2, prefabUuid: uuid, exportId: header.exportId };
    function create(id, parent, w, h, x, y) {
        const data = {
            __type__: 'cc.Node', _name: id, _parent: parent?.handle ?? null,
            _children: [], _components: [], _lpos: {x,y,z:8}, _lscale: {x:1,y:1,z:1},
            _active: false,
        };
        const handle = push(data);
        if (parent) parent.data._children.push(handle);
        data._prefab = push({ __type__: 'cc.PrefabInfo', root: ref(1), asset: ref(0), fileId: id, instance: null });
        function add(type, options) {
            const component = { __type__: 'cc.' + type, node: handle,
                __prefab: push({ __type__: 'cc.CompPrefabInfo', fileId: id + type }), ...options };
            data._components.push(push(component));
            return component;
        }
        const ui = add('UITransform', { _contentSize: {width:w,height:h}, _anchorPoint: size(.5,.5) });
        const left = parent ? (parent.meta.width - w)/2 + x : 0;
        const top = parent ? (parent.meta.height - h)/2 - y : 0;
        const layer = parent
            ? { id: '5:' + handle.__id__, name: id, type: 'FRAME', relativeTransform: move(left,top), size: size(w,h), children: [] }
            : root;
        if (parent) parent.layer.children.push(layer);
        const meta = { ...shared, nodeFileId:id, parentFileId:parent?.id ?? null, uiId:id+'UITransform',
            x:left, y:top, width:w, height:h, layerId:layer.id, scaleX:1, scaleY:1, anchorX:.5, anchorY:.5,
            cocosX:x, cocosY:y, cocosWidth:w, cocosHeight:h };
        const update = () => mark(layer, 'node', meta);
        update();
        return {data, handle, ui, layer, id, meta, add, update};
    }
    const host = create('host', null, 640, 1000, 0, 0);
    const button = create('btn_close', host, 120, 40, 120, -338);
    const sprite = button.add('Sprite', { _sizeMode:0, _type:0, _spriteFrame:{__uuid__:oldImage,__expectedType__:'cc.SpriteFrame'} });
    const image = { id:'6:1', name:'bg', type:'RECTANGLE', fills:[{type:'IMAGE',scaleMode:'FILL',imageRef:'paint'}] };
    button.layer.children.push(image);
    mark(image, 'visual', { schemaVersion:2, nodeFileId:button.id, exportId:header.exportId, role:'sprite' });
    Object.assign(button.meta, {spriteId:button.id+'Sprite', spriteFrameUuid:oldImage, visualId:image.id,
        imageHash:'private-hash', imageDigest:original, fillMode:'FILL'});
    button.update();
    button.add('Button', {clickEvents: [{handler:'close',target:ref(1)}]});
    button.add('GameScript', {value:'lossless', code:'a"b', nested:[false, null, [], {}], sibling:button.handle});
    const raw = () => JSON.stringify(rows,null,2).replace('"lossless"','9007199254740999').replaceAll('\n','\r\n');
    const plan = (options={}) => analyze(raw(), uuid, root, { imageHashes:{paint:original}, ...options });
    const save = (analysis, supply={}) => apply(raw(), analysis, analysis.changes.map(c=>c.id), supply);
    return {root,rows,header,host,button,sprite,image,create,raw,plan,save};
}

module.exports = { fixture, uuid, other, oldImage, newImage, original, next, ref, mark, move, size };
