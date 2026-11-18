'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { COMMON_LIST_PREFABS } = require('../dist/common-list');
const { applyCommonListSpacing } = require('../dist/importer/common-list-spacing');

const url = name => COMMON_LIST_PREFABS.find(entry => entry.name === name).url;

class FakeNode {
    constructor(name = 'List') { this.name = name; this.children = []; this.components = new Map(); }
    getComponent(type) { return this.components.get(type) ?? null; }
    getChildByName(name) { return this.children.find(child => child.name === name) ?? null; }
    addComponent(type, component) { this.components.set(type, component); return component; }
    addChild(child) { this.children.push(child); return child; }
}

class Layout {
    static Type = { NONE: 0, HORIZONTAL: 1, VERTICAL: 2, GRID: 3 };
    constructor(type = Layout.Type.HORIZONTAL, x = 10, y = 4) {
        this.type = type; this.spacingX = x; this.spacingY = y;
    }
}
const cc = { Layout };

function scalar(name, value = 6, vertical = true) {
    const root = new FakeNode();
    const component = name === 'CommonCustomList'
        ? { space: value, vertical, stopVertical: false }
        : { _spacing: value, vertical,
            get spacing() { return this._spacing; },
            set spacing(value) { this._spacing = value; this.bufferZone = 20 + value; } };
    root.addComponent(name === 'CommonCustomList' ? 'CommonCustomListView' : 'CommonCustomListViewEx', component);
    return { root, component };
}

function grid(x = 40, y = 0) {
    const root = new FakeNode();
    const component = root.addComponent('CommonListViewGrid', { spacingX: x, spacingY: y });
    return { root, component };
}

function adapter(name = 'CommonListAdapter', orientation = 0, primary = 6, cross = 6) {
    const root = new FakeNode();
    const manager = value => ({ _spacing: value, get spacing() { return this._spacing; },
        set spacing(next) { this._spacing = next; } });
    const component = root.addComponent(name, { scrollManager: { orientation },
        viewManager: manager(primary), layoutManager: manager(cross) });
    return { root, component };
}

function popup(type = Layout.Type.HORIZONTAL, x = 10, y = 4) {
    const root = new FakeNode();
    const icon = root.addChild(new FakeNode('node_icon'));
    const layout = icon.addComponent(Layout, new Layout(type, x, y));
    const decoy = root.addChild(new FakeNode('Other'));
    const otherLayout = decoy.addComponent(Layout, new Layout(Layout.Type.HORIZONTAL, 99, 88));
    return { root, layout, otherLayout };
}

test('scalar Lists distinguish explicit zero, absent axes and primary fallback', async () => {
    const vertical = scalar('CommonCustomList', 6);
    await applyCommonListSpacing(vertical.root, url('CommonCustomList'), { primary: 17, x: 3, y: 0 }, cc);
    assert.equal(vertical.component.space, 0);
    await applyCommonListSpacing(vertical.root, url('CommonCustomList'), { x: 15 }, cc);
    assert.equal(vertical.component.space, 0, 'a missing vertical gap does not become zero or a horizontal gap');
    await applyCommonListSpacing(vertical.root, url('CommonCustomList'), { primary: 9 }, cc);
    assert.equal(vertical.component.space, 9);
    const horizontal = scalar('CommonCustomList', 6, false);
    await applyCommonListSpacing(horizontal.root, url('CommonCustomList'), { primary: 12, x: -2.5, y: 8 }, cc);
    assert.equal(horizontal.component.space, -2.5);
    horizontal.component.stopVertical = true;
    await applyCommonListSpacing(horizontal.root, url('CommonCustomList'), { x: 1, y: 4 }, cc);
    assert.equal(horizontal.component.space, 4);
});

test('extended scalar List uses the public setter and restores a removed gap from the untouched source', async () => {
    const target = scalar('CommonCustomListEx', 5);
    const source = scalar('CommonCustomListEx', 5);
    let reads = 0;
    const readSource = async () => { reads++; return source.root; };
    await applyCommonListSpacing(target.root, url('CommonCustomListEx'), { primary: 0 }, cc, readSource);
    assert.equal(target.component.spacing, 0);
    assert.equal(target.component.bufferZone, 20, 'business setter side effects are retained');
    assert.equal(reads, 0, 'an explicit value does not load source defaults');
    await applyCommonListSpacing(target.root, url('CommonCustomListEx'), undefined, cc, readSource);
    assert.equal(target.component.spacing, 5);
    assert.equal(reads, 1);
    assert.equal(source.component._spacing, 5);
    assert.equal(source.component.bufferZone, undefined);
});

test('Grid axes remain independent and partial reuse restores only missing values from source', async () => {
    const target = grid(40, 6);
    const source = grid(40, 6);
    let reads = 0;
    const readSource = async () => { reads++; return source.root; };
    await applyCommonListSpacing(target.root, url('CommonListViewGrid'), { x: 0, y: 12 }, cc, readSource);
    assert.deepEqual([target.component.spacingX, target.component.spacingY], [0, 12]);
    assert.equal(reads, 0);
    await applyCommonListSpacing(target.root, url('CommonListViewGrid'), { y: 4 }, cc, readSource);
    assert.deepEqual([target.component.spacingX, target.component.spacingY], [40, 4]);
    assert.equal(reads, 1, 'one lazy read serves all missing defaults in this call');
    await applyCommonListSpacing(target.root, url('CommonListViewGrid'), { primary: 99 }, cc);
    assert.deepEqual([target.component.spacingX, target.component.spacingY], [40, 4], 'Grid never copies a scalar primary into both axes');
    await applyCommonListSpacing(target.root, url('CommonListViewGrid'), undefined, cc, readSource);
    assert.deepEqual([target.component.spacingX, target.component.spacingY], [40, 6]);
    assert.deepEqual([source.component.spacingX, source.component.spacingY], [40, 6]);
});

test('Adapter maps main and cross gaps by its own orientation and never duplicates primary onto cross', async () => {
    for (const name of ['CommonListAdapter', 'CommonListAdapter2']) {
        const vertical = adapter(name, 0);
        await applyCommonListSpacing(vertical.root, url(name), { primary: 8, x: 4, y: 10 }, cc);
        assert.deepEqual([vertical.component.viewManager._spacing, vertical.component.layoutManager._spacing], [10, 4]);
        await applyCommonListSpacing(vertical.root, url(name), { primary: 7, x: 99 }, cc);
        assert.deepEqual([vertical.component.viewManager._spacing, vertical.component.layoutManager._spacing], [7, 4]);
        const horizontal = adapter(name, 1);
        await applyCommonListSpacing(horizontal.root, url(name), { primary: 8, x: 0, y: 12 }, cc);
        assert.deepEqual([horizontal.component.viewManager._spacing, horizontal.component.layoutManager._spacing], [0, 12]);
        await applyCommonListSpacing(horizontal.root, url(name), { y: 3 }, cc);
        assert.deepEqual([horizontal.component.viewManager._spacing, horizontal.component.layoutManager._spacing], [0, 3]);
    }
});

test('Adapter reuse restores nested serializable managers without replacing or mutating source objects', async () => {
    const target = adapter('CommonListAdapter2', 0, 10, 10);
    const source = adapter('CommonListAdapter2', 0, 10, 10);
    const viewManager = target.component.viewManager;
    const layoutManager = target.component.layoutManager;
    let reads = 0;
    const readSource = async () => { reads++; return source.root; };
    await applyCommonListSpacing(target.root, url('CommonListAdapter2'), { x: 0, y: 18 }, cc, readSource);
    assert.equal(reads, 0);
    await applyCommonListSpacing(target.root, url('CommonListAdapter2'), undefined, cc, readSource);
    assert.deepEqual([viewManager._spacing, layoutManager._spacing], [10, 10]);
    assert.equal(target.component.viewManager, viewManager);
    assert.equal(target.component.layoutManager, layoutManager);
    assert.notEqual(viewManager, source.component.viewManager);
    assert.notEqual(layoutManager, source.component.layoutManager);
    assert.deepEqual([source.component.viewManager._spacing, source.component.layoutManager._spacing], [10, 10]);
    assert.equal(reads, 1);
});

test('Popup spacing targets only node_icon Layout and obeys horizontal, vertical and Grid axes', async () => {
    for (const name of ['PopupSelectRewardList', 'PopupItemInfoList']) {
        const horizontal = popup(Layout.Type.HORIZONTAL);
        await applyCommonListSpacing(horizontal.root, url(name), { primary: 7, x: 0, y: 3 }, cc);
        assert.deepEqual([horizontal.layout.spacingX, horizontal.layout.spacingY], [0, 3]);
        await applyCommonListSpacing(horizontal.root, url(name), { primary: 8, y: 99 }, cc);
        assert.deepEqual([horizontal.layout.spacingX, horizontal.layout.spacingY], [8, 3]);
        assert.deepEqual([horizontal.otherLayout.spacingX, horizontal.otherLayout.spacingY], [99, 88]);
        const vertical = popup(Layout.Type.VERTICAL);
        await applyCommonListSpacing(vertical.root, url(name), { primary: 7, x: 2, y: 0 }, cc);
        assert.deepEqual([vertical.layout.spacingX, vertical.layout.spacingY], [2, 0]);
        const gridLayout = popup(Layout.Type.GRID);
        await applyCommonListSpacing(gridLayout.root, url(name), { primary: 77, x: 0 }, cc);
        assert.deepEqual([gridLayout.layout.spacingX, gridLayout.layout.spacingY], [0, 4]);
        const source = popup(Layout.Type.HORIZONTAL, 15, 6);
        let reads = 0;
        await applyCommonListSpacing(horizontal.root, url(name), undefined, cc, async () => { reads++; return source.root; });
        assert.deepEqual([horizontal.layout.spacingX, horizontal.layout.spacingY], [15, 6]);
        assert.deepEqual([source.layout.spacingX, source.layout.spacingY], [15, 6]);
        assert.equal(reads, 1);
    }
});

test('spacing validation fails before partial writes and rejects invalid targets or shared source instances', async () => {
    const target = grid(40, 6);
    await assert.rejects(applyCommonListSpacing(target.root, url('CommonListViewGrid'), { x: 10, y: Infinity }, cc));
    assert.deepEqual([target.component.spacingX, target.component.spacingY], [40, 6]);
    const malformed = new FakeNode();
    await assert.rejects(applyCommonListSpacing(malformed, url('CommonCustomList'), { primary: 8 }, cc));
    const wrongPopup = new FakeNode();
    wrongPopup.addComponent(Layout, new Layout());
    await assert.rejects(applyCommonListSpacing(wrongPopup, url('PopupItemInfoList'), { primary: 8 }, cc));
    await assert.rejects(applyCommonListSpacing(target.root, url('CommonListViewGrid'), { x: 10 }, cc,
        async () => target.root));
    assert.deepEqual([target.component.spacingX, target.component.spacingY], [40, 6]);
});

test('a setter failure rolls back earlier spacing changes and never invokes unrelated layout work', async () => {
    const target = grid(40, 6);
    let y = 6;
    Object.defineProperty(target.component, 'spacingY', {
        get() { return y; },
        set(value) { if (value === 12) throw new Error('test setter failure'); y = value; },
    });
    await assert.rejects(applyCommonListSpacing(target.root, url('CommonListViewGrid'), { x: 0, y: 12 }, cc), /test setter failure/);
    assert.deepEqual([target.component.spacingX, target.component.spacingY], [40, 6]);
});

class TargetInfo {
    constructor() { this.localID = []; }
}
class PropertyOverrideInfo {
    constructor() { this.targetInfo = null; this.propertyPath = []; this.value = undefined; }
    isTarget(localID, propertyPath) {
        return JSON.stringify(this.targetInfo?.localID) === JSON.stringify(localID)
            && JSON.stringify(this.propertyPath) === JSON.stringify(propertyPath);
    }
}
const nativeCc = { ...cc, Prefab: { _utils: { TargetInfo, PropertyOverrideInfo } } };

function native(fixture, component = fixture.component, owner = fixture.root, fileId = 'list-component') {
    const root = fixture.root;
    const asset = { uuid: '11111111-1111-4111-8111-111111111111' };
    root._prefab = { root, asset, fileId: 'source-root', instance: {
        fileId: 'native-instance', propertyOverrides: [],
    } };
    component.node = owner;
    component.__prefab = { fileId };
    if (owner !== root) owner._prefab = { root, asset, fileId: 'source-child' };
    return { ...fixture, asset, records: root._prefab.instance.propertyOverrides };
}

function nativeGrid(x = 40, y = 0) {
    const fixture = grid(x, y);
    for (const axis of ['X', 'Y']) {
        const key = `spacing${axis}`;
        const backing = `_${key}`;
        fixture.component[backing] = fixture.component[key];
        Object.defineProperty(fixture.component, key, { configurable: true,
            get() { return this[backing]; }, set(value) { this[backing] = value; } });
    }
    return native(fixture);
}

function nativePopup(type = Layout.Type.HORIZONTAL, x = 15, y = 0) {
    const fixture = popup(type, x, y);
    for (const axis of ['X', 'Y']) {
        const key = `spacing${axis}`;
        const backing = `_${key}`;
        fixture.layout[backing] = fixture.layout[key];
        Object.defineProperty(fixture.layout, key, { configurable: true,
            get() { return this[backing]; }, set(value) { this[backing] = value; } });
    }
    return native(fixture, fixture.layout, fixture.root.getChildByName('node_icon'), 'icon-layout');
}

function override(localID, propertyPath, value) {
    const info = new PropertyOverrideInfo();
    info.targetInfo = new TargetInfo();
    info.targetInfo.localID = localID;
    info.propertyPath = propertyPath;
    info.value = value;
    return info;
}

function nativePayload(root) {
    return root._prefab.instance.propertyOverrides.map(info => {
        assert.ok(info instanceof PropertyOverrideInfo);
        assert.ok(info.targetInfo instanceof TargetInfo);
        return JSON.parse(JSON.stringify({ localID: info.targetInfo.localID,
            propertyPath: info.propertyPath, value: info.value }));
    });
}

function expandPayload(component, payload) {
    // Match the engine consumer: resolve the owning component's asset fileId,
    // traverse each serialized path segment, and assign the final backing field.
    for (const entry of payload) {
        if (JSON.stringify(entry.localID) !== JSON.stringify([component.__prefab.fileId])) continue;
        let owner = component;
        for (const key of entry.propertyPath.slice(0, -1)) owner = owner[key];
        owner[entry.propertyPath.at(-1)] = entry.value;
    }
}

test('native Grid records serialized backing fields on its component and survives payload expansion', async () => {
    const target = nativeGrid();
    const unrelated = override(['another-component'], ['_spacingX'], 99);
    target.records.push(unrelated);
    await applyCommonListSpacing(target.root, url('CommonListViewGrid'), { x: 38, y: 0 }, nativeCc, undefined, { persist: true });
    const payload = nativePayload(target.root);
    assert.deepEqual(payload.filter(entry => entry.localID[0] === 'list-component'), [
        { localID: ['list-component'], propertyPath: ['_spacingX'], value: 38 },
        { localID: ['list-component'], propertyPath: ['_spacingY'], value: 0 },
    ]);
    assert.equal(target.root._prefab.instance.propertyOverrides[0], unrelated);
    assert.equal(target.root._prefab.asset, target.asset);
    assert.equal(target.root._prefab.instance.fileId, 'native-instance');
    const reopened = nativeGrid();
    expandPayload(reopened.component, payload);
    assert.deepEqual([reopened.component.spacingX, reopened.component.spacingY], [38, 0]);
    await applyCommonListSpacing(target.root, url('CommonListViewGrid'), { x: 27, y: 12 }, nativeCc, undefined, { persist: true });
    assert.equal(nativePayload(target.root).filter(entry => entry.localID[0] === 'list-component').length, 2,
        'reimport updates exact records instead of accumulating duplicate overrides');
});

test('native Adapter payload targets the owning component and preserves independent nested manager gaps', async () => {
    for (const name of ['CommonListAdapter', 'CommonListAdapter2']) {
        const target = native(adapter(name));
        await applyCommonListSpacing(target.root, url(name), { x: 12, y: 18 }, nativeCc, undefined, { persist: true });
        const payload = nativePayload(target.root);
        assert.deepEqual(payload, [
            { localID: ['list-component'], propertyPath: ['viewManager', '_spacing'], value: 18 },
            { localID: ['list-component'], propertyPath: ['layoutManager', '_spacing'], value: 12 },
        ]);
        const reopened = native(adapter(name));
        expandPayload(reopened.component, payload);
        assert.deepEqual([reopened.component.viewManager.spacing, reopened.component.layoutManager.spacing], [18, 12]);
        assert.equal(target.root._prefab.asset, target.asset);
        const source = native(adapter(name));
        await applyCommonListSpacing(target.root, url(name), { primary: 7, x: 99 }, nativeCc,
            async () => source.root, { persist: true });
        assert.deepEqual([target.component.viewManager.spacing, target.component.layoutManager.spacing], [7, 6]);
        assert.deepEqual(nativePayload(target.root), [
            { localID: ['list-component'], propertyPath: ['viewManager', '_spacing'], value: 7 },
        ], 'a one-dimensional gap removes an old cross-axis record instead of duplicating it');
        assert.deepEqual([source.component.viewManager.spacing, source.component.layoutManager.spacing], [6, 6]);
    }
});

test('native scalar and Popup records use their actual serialized fields and exact component owners', async () => {
    for (const [name, path] of [['CommonCustomList', 'space'], ['CommonCustomListEx', '_spacing']]) {
        const target = native(scalar(name));
        await applyCommonListSpacing(target.root, url(name), { primary: 23 }, nativeCc, undefined, { persist: true });
        assert.deepEqual(nativePayload(target.root), [
            { localID: ['list-component'], propertyPath: [path], value: 23 },
        ]);
    }
    for (const name of ['PopupSelectRewardList', 'PopupItemInfoList']) {
        const target = nativePopup();
        await applyCommonListSpacing(target.root, url(name), { x: 8, y: 2 }, nativeCc, undefined, { persist: true });
        assert.deepEqual(nativePayload(target.root), [
            { localID: ['icon-layout'], propertyPath: ['_spacingX'], value: 8 },
            { localID: ['icon-layout'], propertyPath: ['_spacingY'], value: 2 },
        ]);
        assert.deepEqual([target.otherLayout.spacingX, target.otherLayout.spacingY], [99, 88]);
    }
});

test('native omitted gaps restore source defaults and remove only their precise previous records', async () => {
    const target = nativeGrid();
    const source = nativeGrid();
    const unrelated = override(['list-component'], ['_numPerRow'], 4);
    const otherComponent = override(['different-component'], ['_spacingX'], 99);
    target.records.push(unrelated, otherComponent);
    let reads = 0;
    const readSource = async () => { reads++; return source.root; };
    await applyCommonListSpacing(target.root, url('CommonListViewGrid'), { x: 38, y: 12 }, nativeCc, readSource, { persist: true });
    assert.equal(reads, 0);
    await applyCommonListSpacing(target.root, url('CommonListViewGrid'), { y: 9 }, nativeCc, readSource, { persist: true });
    assert.deepEqual([target.component.spacingX, target.component.spacingY], [40, 9]);
    assert.deepEqual(nativePayload(target.root), [
        { localID: ['list-component'], propertyPath: ['_numPerRow'], value: 4 },
        { localID: ['different-component'], propertyPath: ['_spacingX'], value: 99 },
        { localID: ['list-component'], propertyPath: ['_spacingY'], value: 9 },
    ]);
    await applyCommonListSpacing(target.root, url('CommonListViewGrid'), undefined, nativeCc, readSource, { persist: true });
    assert.deepEqual([target.component.spacingX, target.component.spacingY], [40, 0]);
    assert.deepEqual(target.root._prefab.instance.propertyOverrides, [unrelated, otherComponent]);
    assert.deepEqual([source.component.spacingX, source.component.spacingY], [40, 0]);
    assert.deepEqual(source.root._prefab.instance.propertyOverrides, []);
    assert.equal(reads, 2);
});

test('native broad parent overrides and invalid component ownership fail before values or records change', async () => {
    const target = native(adapter());
    const parentOverride = override(['list-component'], ['viewManager'], { _spacing: 77 });
    target.records.push(parentOverride);
    await assert.rejects(applyCommonListSpacing(target.root, url('CommonListAdapter'), { x: 12, y: 18 }, nativeCc,
        undefined, { persist: true }));
    assert.deepEqual([target.component.viewManager.spacing, target.component.layoutManager.spacing], [6, 6]);
    assert.deepEqual(target.root._prefab.instance.propertyOverrides, [parentOverride]);
    for (const corrupt of [
        fixture => { fixture.component.__prefab.fileId = ''; },
        fixture => { fixture.component.node = new FakeNode('foreign'); },
        fixture => { fixture.component._spacingY = Infinity;
            Object.defineProperty(fixture.component, 'spacingY', { get() { return 0; }, set() {} }); },
    ]) {
        const fixture = nativeGrid();
        corrupt(fixture);
        await assert.rejects(applyCommonListSpacing(fixture.root, url('CommonListViewGrid'), { x: 38, y: 12 }, nativeCc,
            undefined, { persist: true }));
        assert.equal(fixture.component.spacingX, 40);
        assert.deepEqual(fixture.root._prefab.instance.propertyOverrides, []);
    }
});
