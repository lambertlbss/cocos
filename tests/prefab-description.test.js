'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseNode, parseDocument } = require('../dist/figma/parser');
const { frameDocument } = require('../dist/batch-import');
const { compileImportPlan, resolveAutomaticMergeDecisions } = require('../dist/figma/import-planner');
const { resolvePrefabComponentScales } = require('../dist/figma/component-scale');

function rawNode(id, type, extra = {}) {
    return { id, type, name: id, size: { x: 100, y: 120 },
        absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 120 }, ...extra };
}

function document(roots, components = {}, extra = {}) {
    return parseDocument({ document: { children: roots }, components, ...extra },
        'https://figma.com/design/DescriptionFile/UI', 'DescriptionFile');
}

test('component descriptions identify Prefabs without component properties or extra layers', () => {
    const raw = rawNode('1:1', 'COMPONENT', { name: 'Visual name',
        description: 'A reusable item.\nprefab=CommonItemIcon', children: [] });
    const node = parseNode(raw);
    assert.equal(node.prefabName, 'CommonItemIcon');
    assert.deepEqual(node.children, []);
    assert.equal(raw.componentPropertyDefinitions, undefined);
    assert.equal(parseNode({ ...raw, description: 'prefab: 道具图标' }).prefabName, '道具图标');
});

test('instances use exact current-response component metadata for local and remote descriptions', () => {
    for (const remote of [false, true]) {
        const doc = document([rawNode('1:1', 'INSTANCE', { name: 'Unrelated display name', componentId: '10:1',
            description: 'prefab=IgnoreInstanceDescription' })], {
            '10:1': { key: 'published-key', remote, description: 'Usage notes\nprefab=CommonItemIcon' },
            '10:2': { description: 'prefab=DoNotGuessByName' },
        });
        assert.equal(doc.roots[0].prefabName, 'CommonItemIcon');
        assert.deepEqual(doc.components['10:1'], {
            key: 'published-key', remote, description: 'Usage notes\nprefab=CommonItemIcon',
        });
        const unknown = document([rawNode('2:1', 'INSTANCE', { name: 'CommonItemIcon', componentId: 'missing' })], doc.components);
        assert.equal(unknown.roots[0].prefabName, undefined);
    }
});

test('selected-node metadata is applied before nested nodes are planned and does not mutate the payload', () => {
    const payload = { components: { '10:1': { key: 'root-key', description: 'prefab=Old' } },
        nodes: { '1:1': { components: { '10:1': { remote: true, description: 'prefab=Selected' } },
            document: rawNode('1:1', 'FRAME', { children: [rawNode('1:2', 'INSTANCE', { componentId: '10:1' })] }) } } };
    const original = JSON.stringify(payload);
    const a = parseDocument(payload, 'url', 'File', '1:1');
    const b = parseDocument(payload, 'url', 'File', '1:1');
    assert.equal(a.nodeById.get('1:2').prefabName, 'Selected');
    assert.equal(compileImportPlan(a.roots, new Map()).get('1:2').reason, 'prefab-reference');
    a.components['10:1'].description = 'changed';
    assert.equal(b.components['10:1'].description, 'prefab=Selected');
    assert.equal(JSON.stringify(payload), original);
    payload.nodes['1:1'].components['10:1'].description = '';
    assert.equal(parseDocument(payload, 'url', 'File', '1:1').nodeById.get('1:2').prefabName, undefined);
});

test('definitions use their own exact metadata including component sets without inheriting a set into variants', () => {
    const component = rawNode('10:1', 'COMPONENT');
    assert.equal(document([component], { '10:1': { description: 'prefab=Definition' } }).roots[0].prefabName, 'Definition');
    assert.equal(document([{ ...component, description: '' }], {
        '10:1': { description: 'prefab=MustNotRestoreClearedDescription' },
    }).roots[0].prefabName, undefined);
    const set = rawNode('20:1', 'COMPONENT_SET', { children: [rawNode('20:2', 'COMPONENT')] });
    const doc = document([set], {}, { componentSets: { '20:1': { description: 'prefab=SetOnly' } } });
    assert.equal(doc.roots[0].prefabName, 'SetOnly');
    assert.equal(doc.nodeById.get('20:2').prefabName, undefined);
    const selected = parseDocument({ nodes: { '20:1': { document: set,
        componentSets: { '20:1': { description: 'prefab=SelectedSet' } } } } }, 'url', 'File', '20:1');
    assert.equal(selected.roots[0].prefabName, 'SelectedSet');
});

test('legacy TEXT values and explicit empty values keep priority over description directives', () => {
    const metadata = { '10:1': { description: 'prefab=FromDescription\nprefab=ConflictingDescription' } };
    for (const value of ['Legacy', '', '   ']) {
        const node = parseNode(rawNode('1:1', 'INSTANCE', { componentId: '10:1',
            componentProperties: { 'prefab#1:2': { type: 'TEXT', value } } }), metadata);
        assert.equal(node.prefabName, value.trim() || undefined);
    }
    for (const type of ['COMPONENT', 'COMPONENT_SET']) {
        for (const defaultValue of ['LegacyDefinition', '']) {
            assert.equal(parseNode(rawNode('1:1', type, { description: 'prefab=Description',
                componentPropertyDefinitions: { prefab: { type: 'TEXT', defaultValue } } })).prefabName,
            defaultValue || undefined);
        }
    }
    assert.throws(() => parseNode(rawNode('1:1', 'INSTANCE', { componentId: '10:1', componentProperties: {
        'prefab#1:1': { type: 'TEXT', value: 'A' }, 'prefab#1:2': { type: 'TEXT', value: 'B' },
    } }), metadata), /冲突.*prefab TEXT/);
});

test('description directives require a complete line and reject ambiguous values', () => {
    const parse = description => parseNode(rawNode('1:1', 'COMPONENT', { description })).prefabName;
    assert.equal(parse('说明\r\n  prefab = 道具图标  \r\nOther notes'), '道具图标');
    assert.equal(parse('prefab=Same\nprefab: Same'), 'Same');
    assert.equal(parse('prefab='), undefined);
    for (const description of ['Example prefab=Wrong', 'notprefab=Wrong', 'Prefab=Wrong',
        'prefabs=Wrong', '{"prefab":"Wrong"}', 'No directive', 42, null]) {
        assert.equal(parse(description), undefined);
    }
    assert.throws(() => parse('prefab=A\nprefab=B'), /冲突.*prefab 描述/);
    assert.throws(() => parse('prefab=A\nprefab='), /冲突/);
    for (const type of ['FRAME', 'TEXT', 'GROUP', 'RECTANGLE']) {
        assert.equal(parseNode(rawNode('1:1', type, { description: 'prefab=NotAComponent' })).prefabName, undefined);
    }
});

test('removing a description directive takes effect on a fresh read', () => {
    const components = { '10:1': { remote: true, description: 'prefab=Referenced' } };
    const roots = [rawNode('1:1', 'INSTANCE', { componentId: '10:1' })];
    assert.equal(document(roots, components).roots[0].prefabName, 'Referenced');
    components['10:1'].description = 'Ordinary documentation';
    assert.equal(document(roots, components).roots[0].prefabName, undefined);
    assert.equal(document(roots, { '10:1': { description: 42 } }).roots[0].prefabName, undefined);
});

test('Section frame extraction preserves description boundaries and isolated metadata', () => {
    const mother = rawNode('10:1', 'COMPONENT');
    const doc = document([rawNode('section', 'SECTION', { children: [rawNode('screen', 'FRAME', {
        children: [rawNode('instance', 'INSTANCE', { componentId: '10:1' })],
    })] }), mother], { '10:1': { remote: false, description: 'prefab=Icon' } });
    const frame = frameDocument(doc, doc.nodeById.get('screen'));
    assert.deepEqual([...frame.nodeById.keys()], ['screen', 'instance']);
    assert.equal(frame.nodeById.get('instance').prefabName, 'Icon');
    assert.equal(frame.components['10:1'].description, 'prefab=Icon');
    frame.components['10:1'].description = '';
    assert.equal(doc.components['10:1'].description, 'prefab=Icon');
    assert.equal(frame.componentNodes.get('10:1').prefabName, undefined);
});

test('description references retain Popup sizing, ordinary scaling, and explicit ignore precedence', () => {
    for (const name of ['PopupCell', 'CommonItemIcon']) {
        const node = parseNode(rawNode('1:1', 'COMPONENT', { description: `prefab=${name}`,
            name: 'img_reference', exportSettings: [{ format: 'PNG' }], children: [rawNode('1:2', 'TEXT')] }));
        const decisions = resolveAutomaticMergeDecisions([node], new Map());
        const plan = compileImportPlan([node], decisions).get(node.id);
        assert.equal(plan.reason, 'prefab-reference');
        assert.match(plan.warning, name === 'PopupCell' ? /按 Figma 调整宽高/ : /相对母组件.*倍率缩放/);
        const ignored = new Map([[node.id, { action: 'ignore', kind: 'auto', nineSlice: false, explicit: true }]]);
        assert.equal(resolveAutomaticMergeDecisions([node], ignored).get(node.id).action, 'ignore');
        assert.notEqual(compileImportPlan([node], ignored).get(node.id).reason, 'prefab-reference');
    }
});

test('description references compute the same remote mother scale without reading unpublished directives', async () => {
    const doc = document([rawNode('1:1', 'INSTANCE', { componentId: '10:1', size: { x: 150, y: 240 } })], {
        '10:1': { remote: true, key: 'published-key', description: 'prefab=PublishedIcon' },
    });
    const calls = [];
    await resolvePrefabComponentScales(doc, doc.roots, {
        getComponent: async key => { calls.push(key); return { meta: { key, file_key: 'Library', node_id: '20:1',
            description: 'prefab=UnpublishedOther' } }; },
        getNode: async (fileKey, nodeId) => { calls.push([fileKey, nodeId]); return {
            nodes: { '20:1': { document: rawNode('20:1', 'COMPONENT', {
                description: 'prefab=Conflicting\nprefab=Unpublished',
            }) } },
        }; },
    });
    assert.equal(doc.roots[0].prefabName, 'PublishedIcon');
    assert.deepEqual(doc.roots[0].prefabScale, { x: 1.5, y: 2 });
    assert.deepEqual(calls, ['published-key', ['Library', '20:1']]);
});
