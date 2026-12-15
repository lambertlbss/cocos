'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { inferAction, inferKind } = require('../dist/figma/analyzer');
const {
    annotateTreeWithImportPlan,
    compileImportPlan,
    importPlanReasonText,
    resolveAutomaticMergeDecisions,
    normalizeFigmaSliceDecision,
    normalizePrefabDecision,
    semanticRoleForNode,
} = require('../dist/figma/import-planner');
const { parseNode } = require('../dist/figma/parser');
const { makeSpec, overflowingRenderFrame, subtreeHasExplicitOverride } = require('../dist/main');

test('resolved prefab plans explain Figma sizing for Popup-prefixed references only', () => {
    for (const [prefabName, resized] of [['Popup', true], ['PopupCell', true], ['PopupStore', true],
        ['popupReward.prefab', true], ['CommonItemIcon', false], ['CommonPopup', false]]) {
        const source = node({ id: `size:${prefabName}`, type: 'INSTANCE', name: 'PopupDisplayNameOnly',
            componentProperties: { 'prefab#2003:2': { type: 'TEXT', value: prefabName } } });
        const plan = compileImportPlan([source], decisionsFor([source])).get(source.id);
        assert.equal(plan.reason, 'prefab-reference');
        assert.match(plan.warning, resized ? /按 Figma 调整宽高/ : /相对母组件.*倍率缩放/, prefabName);
    }
});

test('prefab parameters normalize generate, render and transform to a structural instance carrier', () => {
    for (const action of ['generate', 'render', 'transform']) {
        const input = { action, kind: 'button', nineSlice: true, explicit: true, name: 'RenamedCarrier' };
        assert.deepEqual(normalizePrefabDecision(input, 'ReusableButton'), {
            ...input, action: 'generate', kind: 'node', nineSlice: false,
        });
        assert.equal(input.action, action);
        assert.equal(input.nineSlice, true);
    }
    const ignored = { action: 'ignore', kind: 'sprite', nineSlice: true };
    assert.equal(normalizePrefabDecision(ignored, 'ReusableButton'), ignored);
    assert.equal(normalizePrefabDecision(ignored, '  '), ignored);
});

test('plans own prefab parameters before manual render, transform, slicing and visual folds', () => {
    const source = node({ id: 'prefab:source', type: 'INSTANCE', name: 'img_reference',
        componentProperties: { 'prefab#1:2': { type: 'TEXT', value: 'ReusableButton' } },
        exportSettings: [{ format: 'PNG' }],
        children: [{ id: 'prefab:source:text', type: 'TEXT', characters: 'Do not fold',
            absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 } }] });
    for (const action of ['generate', 'render', 'transform']) {
        const decisions = decisionsFor([source], { [source.id]: { action, nineSlice: true, explicit: true } });
        const resolved = resolveAutomaticMergeDecisions([source], decisions).get(source.id);
        assert.equal(resolved.action, 'generate');
        assert.equal(resolved.kind, 'node');
        assert.equal(resolved.nineSlice, false);
        const plan = compileImportPlan([source], decisions).get(source.id);
        assert.equal(plan.reason, 'prefab-reference');
        assert.equal(plan.kind, 'node');
        assert.equal(plan.fold, undefined);
        assert.match(plan.warning, /ReusableButton.*母组件.*子树/);
    }
    const ignored = decisionsFor([source], { [source.id]: { action: 'ignore', explicit: false } });
    assert.equal(compileImportPlan([source], ignored).get(source.id).reason, 'ignored');
});

test('a prefab parameter takes priority over an actual valid Figma slice grid', () => {
    const sliced = node({ ...slicedChild('prefab:real-slice', 'img_sliced_reference'),
        type: 'INSTANCE',
        componentProperties: { prefab: { type: 'TEXT', value: 'OriginalSizedAsset' } },
    });
    const { analyzeSliceGrid } = require('../dist/figma/slicing');
    assert.ok(analyzeSliceGrid(sliced), 'fixture has real continuous slice geometry');
    const decisions = decisionsFor([sliced], { [sliced.id]: {
        action: 'render', kind: 'sprite', nineSlice: true, explicit: true,
    } });
    const resolved = resolveAutomaticMergeDecisions([sliced], decisions).get(sliced.id);
    assert.equal(resolved.action, 'generate');
    assert.equal(resolved.nineSlice, false);
    assert.equal(compileImportPlan([sliced], decisions).get(sliced.id).reason, 'prefab-reference');
});

test('automatic ancestor rendering and folding preserve prefab descendants while explicit render still wins', () => {
    const reference = { id: 'prefab:nested', type: 'INSTANCE', name: 'Rectangle 1',
        absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
        componentProperties: { prefab: { type: 'TEXT', value: 'NestedAsset' } } };
    for (const name of ['img_wrapper', 'txt_wrapper', 'btn_wrapper']) {
        const parent = node({ id: `prefab:${name}`, name, type: 'FRAME', children: [reference],
            exportSettings: [{ format: 'PNG' }] });
        const automatic = decisionsFor([parent], { [parent.id]: { action: 'render', explicit: false } });
        assert.equal(resolveAutomaticMergeDecisions([parent], automatic).get(parent.id).action, 'generate');
        const plan = compileImportPlan([parent], automatic).get(parent.id);
        assert.equal(plan.fold, undefined);
        assert.equal(plan.reason, 'default-generate');
        assert.match(plan.warning, /Prefab.*保留节点结构/);
        const explicit = decisionsFor([parent], { [parent.id]: { action: 'render', explicit: true } });
        assert.equal(resolveAutomaticMergeDecisions([parent], explicit).get(parent.id).action, 'render');
    }
});

test('prefab plan annotations keep the original subtree available for panel configuration', () => {
    const root = node({ id: 'prefab:panel-root', type: 'INSTANCE',
        componentProperties: { prefab: { type: 'TEXT', value: 'PanelAsset' } },
        children: [{ id: 'prefab:panel-child', type: 'TEXT', characters: 'Original' }] });
    const { analyzeTree } = require('../dist/figma/analyzer');
    const annotated = annotateTreeWithImportPlan(analyzeTree([root]), compileImportPlan([root], decisionsFor([root])));
    assert.equal(annotated[0].reason, 'prefab-reference');
    assert.match(annotated[0].warning, /PanelAsset/);
    assert.equal(annotated[0].children[0].id, 'prefab:panel-child');
    assert.equal(root.children.length, 1);
    const { actionOptionsForNode, effectiveKindForNode, resolveEffectiveActions,
        strategySummaryForNode } = require('../dist/panels/default/model');
    assert.deepEqual(actionOptionsForNode(annotated[0]).map(([action]) => action), ['ignore', 'generate', 'empty']);
    assert.equal(effectiveKindForNode(annotated[0], 'button', 'render', true), 'node');
    assert.match(strategySummaryForNode(annotated[0], true).strategy, /Prefab/);
    const effective = resolveEffectiveActions(annotated, new Map([[root.id, 'transform']]), new Set([root.id]));
    assert.equal(effective.actions.get(root.id), 'generate');
    assert.equal(effective.actions.get('prefab:panel-child'), 'ignore');
    assert.ok(effective.suppressed.has('prefab:panel-child'));
});
function node(value) {
    const parsed = parseNode({
        id: '1:1',
        name: 'Node',
        type: 'FRAME',
        visible: true,
        absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
        ...value,
    });
    assert.ok(parsed);
    return parsed;
}

test('uses render bounds only when visible pixels escape the geometric frame', () => {
    const overflow = node({
        absoluteBoundingBox: { x: 100, y: 200, width: 120, height: 80 },
        absoluteRenderBounds: { x: 97, y: 196, width: 126, height: 88 },
    });
    const contained = node({
        id: '1:2',
        absoluteBoundingBox: { x: 100, y: 200, width: 120, height: 80 },
        absoluteRenderBounds: { x: 102, y: 202, width: 116, height: 76 },
    });

    assert.deepEqual(overflowingRenderFrame(overflow), overflow.absoluteRenderBounds);
    assert.equal(overflowingRenderFrame(contained), undefined);
});

function decisionsFor(roots, explicit = {}) {
    const result = new Map();
    const visit = (item) => {
        result.set(item.id, {
            action: inferAction(item),
            kind: inferKind(item),
            nineSlice: false,
            explicit: false,
            ...(explicit[item.id] ?? {}),
        });
        item.children.forEach(visit);
    };
    roots.forEach(visit);
    return result;
}

function planForChild(child, explicit = {}) {
    const root = node({
        id: `root:${child.id}`,
        name: 'PopupRoot',
        absoluteBoundingBox: { x: 0, y: 0, width: 640, height: 1136 },
        children: [child],
    });
    return compileImportPlan([root], decisionsFor([root], explicit)).get(child.id);
}

function indexNodes(roots) {
    const result = new Map();
    const visit = (item) => {
        result.set(item.id, item);
        item.children.forEach(visit);
    };
    roots.forEach(visit);
    return result;
}

function slicedChild(id, name, frame = { x: 0, y: 0, width: 100, height: 100 }) {
    return {
        id,
        name,
        type: 'FRAME',
        absoluteBoundingBox: frame,
        children: Array.from({ length: 9 }, (_, index) => ({
            id: `${id}:${index}`,
            name: index === 0 ? 'Rectangle' : `Rectangle ${index}`,
            type: 'RECTANGLE',
            absoluteBoundingBox: {
                x: frame.x + (index % 3) * frame.width / 3,
                y: frame.y + Math.floor(index / 3) * frame.height / 3,
                width: frame.width / 3,
                height: frame.height / 3,
            },
        })),
    };
}

test('empty is never automatic and takes precedence over text, vectors, slices, exports and Prefab markers', () => {
    const fixtures = [
        node({ id: 'empty:text', type: 'TEXT', characters: 'Leave out', style: { fontFamily: 'F' } }),
        node({ id: 'empty:vector', type: 'VECTOR', fills: [{ type: 'SOLID' }] }),
        node(slicedChild('empty:slice', 'img_sliced')),
        node({ id: 'empty:ref', type: 'INSTANCE', name: 'btn_ref', exportSettings: [{ format: 'PNG' }],
            componentProperties: { prefab: { type: 'TEXT', value: 'MissingAsset' } },
            children: [{ id: 'empty:inner', type: 'TEXT', characters: 'Leave out' }] }),
    ];
    for (const source of fixtures) {
        const automatic = decisionsFor([source]);
        assert.notEqual(resolveAutomaticMergeDecisions([source], automatic).get(source.id).action, 'empty');
        const override = { action: 'empty', kind: 'button', nineSlice: true, explicit: true, name: 'slot',
            commonListPrefab: 'db://assets/List.prefab' };
        const input = decisionsFor([source], { [source.id]: override });
        const decisions = resolveAutomaticMergeDecisions([source], input);
        assert.deepEqual(decisions.get(source.id), { ...override, kind: 'node', nineSlice: false });
        assert.deepEqual(input.get(source.id), override, 'the saved choice remains untouched');
        const plans = compileImportPlan([source], decisions);
        assert.deepEqual([...plans.keys()], [source.id]);
        const plan = plans.get(source.id);
        assert.equal(plan.reason, 'empty-node');
        assert.match(importPlanReasonText(plan.reason), /节点名.*画框/);
        assert.equal(plan.kind, 'node');
        assert.equal(plan.fold, undefined);
        assert.equal(plan.warning, undefined);
        const spec = makeSpec(source, undefined, decisions, plans, indexNodes([source]),
            new Map([[source.id, { uuid: 'previously-imported' }]]), new Map([['F', 'previous-font']]), true);
        assert.equal(spec.action, 'empty');
        assert.equal(spec.name, 'slot');
        assert.deepEqual(spec.frame, source.absoluteBoundingBox);
        assert.deepEqual(spec.children, []);
        assert.equal(spec.flattenBoundary, true);
        for (const key of ['sprite', 'characters', 'fontUuid', 'prefab', 'aliasFigmaIds']) {
            assert.equal(spec[key], undefined, key);
        }
    }
});

test('multiple empty selections survive automatic ancestor exports, slices, vectors and semantic folds', () => {
    const root = node({ id: 'host', name: 'img_host', exportSettings: [{ format: 'PNG' }], children: [
        slicedChild('slice', 'img_grid'),
        { id: 'txt', name: 'txt_title', type: 'FRAME', absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
            children: [{ id: 'label', type: 'TEXT', characters: 'Do not absorb',
                absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 } }] },
        { id: 'vector', name: 'icon_vector', type: 'BOOLEAN_OPERATION', children: [
            { id: 'shape', type: 'RECTANGLE' },
        ] },
    ] });
    const empty = { action: 'empty', explicit: true };
    const input = decisionsFor([root], { 'slice:0': empty, label: empty, shape: empty });
    const decisions = resolveAutomaticMergeDecisions([root], input);
    assert.deepEqual(resolveAutomaticMergeDecisions([root], decisions), decisions);
    const plans = compileImportPlan([root], decisions);
    for (const id of ['host', 'slice', 'txt', 'vector']) {
        assert.equal(decisions.get(id).action, 'generate', id);
        assert.equal(decisions.get(id).nineSlice, false, id);
        assert.equal(plans.get(id).fold, undefined, id);
    }
    assert.notEqual(plans.get('slice').reason, 'slice-resource');
    const spec = makeSpec(root, undefined, decisions, plans, indexNodes([root]), new Map(), new Map(), true);
    assert.deepEqual(spec.children.map((item) => item.children[0].action), ['empty', 'empty', 'empty']);
    assert.equal(spec.children[0].children[1].action, 'render', 'unselected siblings keep their own content');
    assert.equal(resolveAutomaticMergeDecisions([root], decisionsFor([root])).get(root.id).action, 'render');
});

test('an explicit ancestor strategy still owns its subtree over a saved child empty choice', () => {
    const root = prefixResourceFixture();
    for (const action of ['ignore', 'render', 'transform', 'empty']) {
        const decisions = resolveAutomaticMergeDecisions([root], decisionsFor([root], {
            'merge:outer': { action, explicit: true },
            'merge:leaf': { action: 'empty', explicit: true },
        }));
        assert.equal(decisions.get('merge:outer').action, action);
        assert.equal(decisions.get(root.id).preserveForEmpty, action === 'empty' ? true : undefined);
    }
});

test('classifies stable project naming roles', () => {
    assert.equal(semanticRoleForNode({ name: 'panel_view' }), 'panel');
    assert.equal(semanticRoleForNode({ name: 'btn_sure' }), 'button');
    assert.equal(semanticRoleForNode({ name: 'img_bg' }), 'image');
    assert.equal(semanticRoleForNode({ name: 'txt_title' }), 'text');
    assert.equal(semanticRoleForNode({ name: 'view' }), 'view');
    assert.equal(semanticRoleForNode({ name: 'content' }), 'content');
    assert.equal(semanticRoleForNode({ name: 'anything' }, true), 'root');
});

test('folds one sliced image child into its img parent and aliases the full source subtree', () => {
    const image = node({
        id: '2:0',
        name: 'img_bg',
        children: [slicedChild('2:1', 'img_bj_xiaotc_a')],
    });
    const plan = planForChild(image);

    assert.equal(plan.fold.kind, 'single-image');
    assert.equal(plan.fold.sourceNodeId, '2:1');
    assert.equal(plan.kind, 'sprite');
    assert.equal(plan.reason, 'single-image-fold');
    assert.equal(plan.fold.absorbedNodeIds.length, 10);
});

test('keeps a renamed child as an independent Cocos node instead of folding it away', () => {
    const image = node({
        id: '2:rename-parent',
        name: 'img_bg',
        children: [slicedChild('2:rename-child', 'img_bj_xiaotc_a')],
    });
    const root = node({
        id: '2:rename-root',
        name: 'PopupRoot',
        children: [image],
    });
    const decisions = decisionsFor([root], {
        '2:rename-child': { name: 'img_custom_bg', explicit: false },
    });
    const plan = compileImportPlan([root], decisions).get(image.id);

    assert.equal(plan.fold, undefined);
    assert.equal(subtreeHasExplicitOverride(image, decisions), true);
});

test('writes a custom name into SceneNodeSpec without changing the original Figma node', () => {
    const root = node({ id: 'name:root', name: 'OriginalFrame' });
    const decisions = decisionsFor([root], {
        'name:root': { name: 'PopupGuildPacket', explicit: false },
    });
    const plans = compileImportPlan([root], decisions);
    const spec = makeSpec(
        root,
        root.absoluteBoundingBox,
        decisions,
        plans,
        indexNodes([root]),
        new Map(),
        new Map(),
    );

    assert.equal(spec.name, 'PopupGuildPacket');
    assert.equal(root.name, 'OriginalFrame');
});

test('keeps hidden containers and their descendants in Scene specs with inactive state', () => {
    const hiddenPanel = node({
        id: 'hidden:panel',
        name: 'panel_hidden',
        visible: false,
        children: [{
            id: 'hidden:text',
            name: 'txt_title',
            type: 'TEXT',
            visible: true,
            characters: '稍后显示',
            absoluteBoundingBox: { x: 20, y: 20, width: 100, height: 24 },
        }],
    });
    const root = node({
        id: 'hidden:root',
        name: 'PopupRoot',
        children: [hiddenPanel],
    });
    const decisions = decisionsFor([root]);
    const plans = compileImportPlan([root], decisions);
    const spec = makeSpec(
        root,
        root.absoluteBoundingBox,
        decisions,
        plans,
        indexNodes([root]),
        new Map(),
        new Map(),
        true,
    );

    assert.equal(plans.get(hiddenPanel.id).reason, 'semantic-container');
    assert.equal(spec.children.length, 1);
    assert.equal(spec.children[0].visible, false);
    assert.equal(spec.children[0].children.length, 1);
    assert.equal(spec.children[0].children[0].visible, true);
    assert.equal(spec.children[0].children[0].kind, 'label');
});

test('does not fold a hidden visual source into a visible host', () => {
    const image = node({
        id: 'hidden-fold:host',
        name: 'img_reward',
        children: [{
            ...slicedChild('hidden-fold:source', 'common_reward'),
            visible: false,
        }],
    });
    const plan = planForChild(image);

    assert.equal(plan.fold, undefined);
});

test('folds one geometrically equivalent TEXT child into its txt parent', () => {
    const text = node({
        id: '3:0',
        name: 'txt_title',
        absoluteBoundingBox: { x: 10, y: 10, width: 108, height: 42 },
        children: [{
            id: '3:1',
            name: '规则详情',
            type: 'TEXT',
            characters: '规则详情',
            absoluteBoundingBox: { x: 10, y: 10, width: 108, height: 42 },
        }],
    });
    const plan = planForChild(text);

    assert.equal(plan.fold.kind, 'single-text');
    assert.equal(plan.kind, 'label');
    assert.deepEqual(plan.fold.absorbedNodeIds, ['3:1']);
});

test('promotes a full-size first background onto a button and retains other children', () => {
    const buttonNode = node({
        id: '4:0',
        name: 'btn_sure',
        absoluteBoundingBox: { x: 0, y: 0, width: 170, height: 60 },
        children: [
            slicedChild('4:1', 'common_btn_tyanniu_01', { x: 0, y: 0, width: 170, height: 60 }),
            {
                id: '4:2',
                name: 'txt_btns_0',
                type: 'FRAME',
                absoluteBoundingBox: { x: 30, y: 14, width: 110, height: 32 },
                children: [{
                    id: '4:3',
                    name: '确定',
                    type: 'TEXT',
                    characters: '确定',
                    absoluteBoundingBox: { x: 30, y: 14, width: 110, height: 32 },
                }],
            },
        ],
    });
    const outer = node({
        id: '4:root',
        name: 'PopupRoot',
        absoluteBoundingBox: { x: 0, y: 0, width: 640, height: 1136 },
        children: [buttonNode],
    });
    const plans = compileImportPlan([outer], decisionsFor([outer]));
    const button = plans.get(buttonNode.id);
    const label = plans.get('4:2');

    assert.equal(button.fold.kind, 'background');
    assert.equal(button.kind, 'button');
    assert.equal(button.fold.sourceNodeId, '4:1');
    assert.equal(label.fold.kind, 'single-text');
});

test('builds folded SceneNodeSpecs from the same plan and child resource references', () => {
    const buttonNode = node({
        id: 'spec:button',
        name: 'btn_sure',
        absoluteBoundingBox: { x: 20, y: 30, width: 170, height: 60 },
        children: [
            slicedChild(
                'spec:bg',
                'common_btn_tyanniu_01',
                { x: 20, y: 30, width: 170, height: 60 },
            ),
            {
                id: 'spec:txt-wrapper',
                name: 'txt_btns_0',
                type: 'FRAME',
                absoluteBoundingBox: { x: 50, y: 44, width: 110, height: 32 },
                children: [{
                    id: 'spec:text',
                    name: '确定',
                    type: 'TEXT',
                    characters: '确定',
                    style: { fontFamily: 'Game Font', fontSize: 22, lineHeightPx: 28 },
                    fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }],
                    absoluteBoundingBox: { x: 50, y: 44, width: 110, height: 32 },
                }],
            },
        ],
    });
    const root = node({
        id: 'spec:root',
        name: 'PopupRoot',
        absoluteBoundingBox: { x: 0, y: 0, width: 640, height: 1136 },
        children: [buttonNode],
    });
    const decisions = decisionsFor([root]);
    const plans = compileImportPlan([root], decisions);
    const asset = { uuid: 'button-frame', url: 'db://assets/button.png', sliced: true };
    const spec = makeSpec(
        buttonNode,
        root.absoluteBoundingBox,
        decisions,
        plans,
        indexNodes([root]),
        new Map([['spec:bg', asset]]),
        new Map([['Game Font', 'font-uuid']]),
    );

    assert.equal(spec.name, 'btn_sure');
    assert.equal(spec.kind, 'button');
    assert.equal(spec.sprite, asset);
    assert.equal(spec.flattenBoundary, false);
    assert.ok(spec.aliasFigmaIds.includes('spec:bg'));
    assert.equal(spec.children.length, 1);
    assert.equal(spec.children[0].name, 'txt_btns_0');
    assert.equal(spec.children[0].kind, 'label');
    assert.equal(spec.children[0].characters, '确定');
    assert.equal(spec.children[0].fontUuid, 'font-uuid');
    assert.equal(spec.children[0].children.length, 0);
    assert.equal(spec.children[0].flattenBoundary, true);
    assert.deepEqual(spec.children[0].aliasFigmaIds, ['spec:text']);
});

test('preserves the folded image source type and composed opacity', () => {
    const image = node({
        id: 'spec:image',
        name: 'image_avatar',
        opacity: 0.8,
        children: [{
            id: 'spec:ellipse',
            name: 'avatar_pattern',
            type: 'ELLIPSE',
            opacity: 0.5,
            absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
            fills: [{
                type: 'IMAGE',
                scaleMode: 'TILE',
                imageRef: 'avatar-image',
            }],
        }],
    });
    const root = node({
        id: 'spec:image-root',
        name: 'PopupRoot',
        children: [image],
    });
    const decisions = decisionsFor([root]);
    const plans = compileImportPlan([root], decisions);
    const asset = {
        uuid: 'avatar-frame',
        url: 'db://assets/avatar.png',
        tiled: true,
    };
    const spec = makeSpec(
        image,
        root.absoluteBoundingBox,
        decisions,
        plans,
        indexNodes([root]),
        new Map([['spec:ellipse', asset]]),
        new Map(),
    );

    assert.equal(spec.figmaType, 'ELLIPSE');
    assert.equal(spec.opacity, 0.4);
    assert.equal(spec.sprite, asset);
});

test('does not fold when transforms, parent visuals, runtime behavior, or manual overrides conflict', () => {
    const cases = [
        node({
            id: 'guard:visual',
            name: 'img_visual',
            fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }],
            children: [slicedChild('guard:visual:child', 'asset')],
        }),
        node({
            id: 'guard:clip',
            name: 'img_clip',
            clipsContent: true,
            children: [slicedChild('guard:clip:child', 'asset')],
        }),
        node({
            id: 'guard:bounds',
            name: 'img_bounds',
            children: [slicedChild(
                'guard:bounds:child',
                'asset',
                { x: 0.5, y: 0, width: 99.5, height: 100 },
            )],
        }),
        node({
            id: 'guard:transform',
            name: 'img_transform',
            relativeTransform: [[1, 0, 0], [0, 1, 0]],
            children: [{
                ...slicedChild('guard:transform:child', 'asset'),
                relativeTransform: [[-1, 0, 100], [0, 1, 0]],
            }],
        }),
    ];
    for (const child of cases) {
        assert.equal(planForChild(child).fold, undefined);
    }

    const explicitRoot = node({
        id: 'guard:explicit',
        name: 'txt_title',
        absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 30 },
        children: [{
            id: 'guard:explicit:text',
            name: 'title',
            type: 'TEXT',
            characters: 'title',
            absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 30 },
        }],
    });
    assert.equal(planForChild(explicitRoot, {
        'guard:explicit': { explicit: true },
    }).fold, undefined);

    const paddedText = node({
        id: 'guard:padded-text',
        name: 'txt_padded',
        children: [{
            id: 'guard:padded-text:child',
            name: 'title',
            type: 'TEXT',
            characters: 'title',
            absoluteBoundingBox: { x: 10, y: 5, width: 80, height: 30 },
        }],
    });
    assert.equal(planForChild(paddedText).fold, undefined);

    const unknownTextBounds = node({
        id: 'guard:unknown-text',
        name: 'txt_unknown',
        children: [{
            id: 'guard:unknown-text:child',
            name: 'title',
            type: 'TEXT',
            characters: 'title',
        }],
    });
    assert.equal(planForChild(unknownTextBounds).fold, undefined);

    const slicedWithExplicitDescendant = node({
        id: 'guard:descendant',
        name: 'img_descendant',
        children: [slicedChild('guard:descendant:child', 'asset')],
    });
    assert.equal(planForChild(slicedWithExplicitDescendant, {
        'guard:descendant:child:4': { explicit: true, action: 'ignore' },
    }).fold, undefined);

    const buttonWithProtectedBackground = node({
        id: 'guard:button',
        name: 'btn_guard',
        children: [
            slicedChild('guard:button:bg', 'asset'),
            {
                id: 'guard:button:label',
                name: 'txt_label',
                type: 'TEXT',
                characters: '确定',
                absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
            },
        ],
    });
    assert.equal(planForChild(buttonWithProtectedBackground, {
        'guard:button:bg:2': { explicit: true, action: 'ignore' },
    }).fold, undefined);

    const translucentButtonBackground = node({
        id: 'guard:button-opacity',
        name: 'btn_opacity',
        children: [
            {
                ...slicedChild('guard:button-opacity:bg', 'asset'),
                opacity: 0.5,
            },
            {
                id: 'guard:button-opacity:label',
                name: 'txt_label',
                type: 'TEXT',
                characters: '确定',
                absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
            },
        ],
    });
    assert.equal(planForChild(translucentButtonBackground).fold, undefined);

    const explicitRichText = planForChild(explicitRoot, {
        'guard:explicit': { explicit: true, kind: 'richText' },
    });
    assert.equal(explicitRichText.fold.kind, 'single-text');
    assert.equal(explicitRichText.kind, 'richText');
});

test('keeps panel_view as a semantic container and exposes a visible strategy reason', () => {
    const root = node({
        name: 'PopupInstructionView',
        children: [{
            id: '5:1',
            name: 'panel_view',
            type: 'FRAME',
            absoluteBoundingBox: { x: 0, y: 0, width: 530, height: 388 },
            children: [{
                id: '5:2',
                name: 'Ellipse 1',
                type: 'ELLIPSE',
                absoluteBoundingBox: { x: 20, y: 80, width: 163, height: 154 },
            }],
        }],
    });
    const decisions = decisionsFor([root]);
    const plans = compileImportPlan([root], decisions);
    const panel = plans.get('5:1');

    assert.equal(panel.fold, undefined);
    assert.equal(panel.reason, 'semantic-container');
    assert.equal(importPlanReasonText(panel.reason), '保留 Cocos 运行时语义容器');

    const tree = [{
        id: root.id,
        name: root.name,
        type: root.type,
        visible: true,
        width: 100,
        height: 100,
        action: 'generate',
        kind: 'node',
        patchCandidate: false,
        children: [{
            id: '5:1',
            name: 'panel_view',
            type: 'FRAME',
            visible: true,
            width: 530,
            height: 388,
            action: 'generate',
            kind: 'node',
            patchCandidate: false,
            children: [],
        }],
    }];
    assert.equal(annotateTreeWithImportPlan(tree, plans)[0].children[0].reason, 'semantic-container');
});

test('protects descendant overrides from local same-name parent promotion', () => {
    const parent = node({
        id: 'local:parent',
        name: 'img_local_parent',
        children: [slicedChild('local:child', 'asset')],
    });
    const decisions = decisionsFor([parent], {
        'local:child:3': { explicit: true, action: 'ignore' },
    });

    assert.equal(subtreeHasExplicitOverride(parent, decisions), true);
    decisions.get('local:child:3').explicit = false;
    assert.equal(subtreeHasExplicitOverride(parent, decisions), false);
    decisions.get('local:child:3').name = 'renamed_piece';
    assert.equal(subtreeHasExplicitOverride(parent, decisions), true);
    delete decisions.get('local:child:3').name;
    decisions.get(parent.id).name = 'renamed_parent';
    assert.equal(subtreeHasExplicitOverride(parent, decisions), true);
    assert.equal(subtreeHasExplicitOverride(parent, decisions, false), false);
});

function prefixResourceFixture() {
    return node({
        id: 'merge:root',
        name: 'PopupRoot',
        absoluteBoundingBox: { x: 50, y: 60, width: 640, height: 480 },
        children: [{
            id: 'merge:outer',
            name: 'img_reward',
            type: 'FRAME',
            opacity: 0.8,
            visible: false,
            absoluteBoundingBox: { x: 75, y: 95, width: 160, height: 90 },
            children: [{
                id: 'merge:inner',
                name: 'icon_badge',
                type: 'FRAME',
                absoluteBoundingBox: { x: 91, y: 101, width: 30, height: 30 },
                children: [{
                    id: 'merge:leaf',
                    name: 'star',
                    type: 'VECTOR',
                    absoluteBoundingBox: { x: 91, y: 101, width: 30, height: 30 },
                }],
            }, {
                id: 'merge:text',
                name: 'txt_count',
                type: 'TEXT',
                characters: '12',
                absoluteBoundingBox: { x: 130, y: 115, width: 40, height: 24 },
            }],
        }],
    });
}

test('uses the outermost prefix resource as one Sprite without duplicate nested nodes or geometry changes', () => {
    const root = prefixResourceFixture();
    const original = decisionsFor([root]);
    const before = JSON.stringify([...original]);
    const decisions = resolveAutomaticMergeDecisions([root], original);
    const again = resolveAutomaticMergeDecisions([root], decisions);
    const plans = compileImportPlan([root], decisions);
    const asset = { uuid: 'merged-frame', url: 'db://assets/reward.png', sliced: false };
    const spec = makeSpec(root, root.absoluteBoundingBox, decisions, plans,
        indexNodes([root]), new Map([['merge:outer', asset]]), new Map(), true);
    const resource = spec.children[0];

    assert.deepEqual([...again], [...decisions]);
    assert.equal(JSON.stringify([...original]), before, 'input decisions stay immutable');
    assert.equal(resource.action, 'render');
    assert.equal(resource.kind, 'sprite');
    assert.equal(resource.sprite, asset);
    assert.equal(resource.visible, false);
    assert.equal(resource.opacity, 0.8);
    assert.deepEqual(resource.frame, root.children[0].absoluteBoundingBox);
    assert.deepEqual(resource.parentFrame, root.absoluteBoundingBox);
    assert.equal(resource.flattenBoundary, true);
    assert.deepEqual(resource.children, []);
    assert.equal(plans.get('merge:outer').reason, 'prefix-merge');
    assert.match(plans.get('merge:outer').warning, /当前显隐合成.*隐藏子层不生成独立节点/);
});

test('descendant manual strategies and renames cancel only automatic prefix boundaries', () => {
    for (const override of [
        { action: 'generate', explicit: true },
        { action: 'ignore', explicit: true },
        { name: 'custom_badge', explicit: false },
    ]) {
        const root = prefixResourceFixture();
        const decisions = resolveAutomaticMergeDecisions([root], decisionsFor([root], {
            'merge:inner': override,
        }));
        const plans = compileImportPlan([root], decisions);
        assert.equal(decisions.get('merge:outer').action, 'generate');
        assert.equal(plans.get('merge:outer').reason, 'prefix-merge-override-conflict');
        assert.match(plans.get('merge:outer').warning, /手动策略或命名/);
        assert.deepEqual(decisions.get('merge:inner'), {
            ...decisionsFor([root]).get('merge:inner'), ...override,
        });
    }

    const root = prefixResourceFixture();
    const explicitParent = resolveAutomaticMergeDecisions([root], decisionsFor([root], {
        'merge:outer': { action: 'render', explicit: true },
        'merge:inner': { action: 'generate', explicit: true },
    }));
    assert.equal(explicitParent.get('merge:outer').action, 'render');
    assert.equal(compileImportPlan([root], explicitParent).get('merge:outer').reason, 'user-override');
});

test('keeps independent inner slices and preserves own slicing before the prefix convention', () => {
    const root = prefixResourceFixture();
    root.children[0].children[0] = node(slicedChild('merge:inner-slice', 'common_bg',
        { x: 91, y: 101, width: 30, height: 30 }));
    const decisions = resolveAutomaticMergeDecisions([root], decisionsFor([root], {
        'merge:inner-slice': { nineSlice: true },
    }));
    const plans = compileImportPlan([root], decisions);
    assert.equal(decisions.get('merge:outer').action, 'generate');
    assert.equal(decisions.get('merge:inner-slice').nineSlice, true);
    assert.equal(plans.get('merge:outer').reason, 'prefix-merge-slice-conflict');
    assert.match(plans.get('merge:outer').warning, /切片能力/);

    const ownSlice = resolveAutomaticMergeDecisions([root], decisionsFor([root], {
        'merge:outer': { nineSlice: true },
        'merge:inner-slice': { nineSlice: true },
    }));
    assert.equal(ownSlice.get('merge:outer').nineSlice, true);
    assert.equal(compileImportPlan([root], ownSlice).get('merge:outer').reason, 'slice-resource');
});

test('valid Figma slice geometry wins over saved off strategies, Export, and naming conventions', () => {
    for (const name of ['Plain Resource', 'img_resource', 'icon_resource', 'btn_resource']) {
        const sliced = node({ ...slicedChild('figma:slice', name), hasExportSettings: true });
        for (const action of ['generate', 'render', 'transform']) {
            const input = decisionsFor([sliced], { [sliced.id]: {
                action, kind: 'layout', nineSlice: false, explicit: true, name: 'Custom node',
            } });
            const resolved = resolveAutomaticMergeDecisions([sliced], input);
            const decision = resolved.get(sliced.id);
            assert.equal(decision.action, 'render');
            assert.equal(decision.kind, 'sprite');
            assert.equal(decision.nineSlice, true);
            assert.equal(decision.name, 'Custom node');
            assert.equal(input.get(sliced.id).nineSlice, false, 'normalization does not mutate saved input');
            const plan = compileImportPlan([sliced], resolved).get(sliced.id);
            assert.equal(plan.reason, 'slice-resource', 'Figma definition is visible even for explicit/root strategies');
            assert.equal(plan.fold, undefined);
        }
    }
    const button = normalizeFigmaSliceDecision({ action: 'generate', kind: 'button', nineSlice: false }, true);
    assert.equal(button.kind, 'button');
    assert.equal(button.action, 'render');
});

test('invalid named grids keep manual strategies, and ignored Figma slices stay ignored', () => {
    const invalid = node({ ...slicedChild('figma:invalid', 'img_invalid'), children: [
        { id: 'gap:a', name: 'Rectangle', type: 'RECTANGLE', absoluteBoundingBox: { x: 0, y: 0, width: 10, height: 10 } },
        { id: 'gap:b', name: 'Rectangle 1', type: 'RECTANGLE', absoluteBoundingBox: { x: 20, y: 0, width: 10, height: 10 } },
        { id: 'gap:c', name: 'Rectangle 2', type: 'RECTANGLE', absoluteBoundingBox: { x: 40, y: 0, width: 10, height: 10 } },
    ] });
    const invalidInput = decisionsFor([invalid], { [invalid.id]: { action: 'transform', nineSlice: false, explicit: true } });
    const invalidDecision = resolveAutomaticMergeDecisions([invalid], invalidInput).get(invalid.id);
    assert.equal(invalidDecision.action, 'transform');
    assert.equal(invalidDecision.nineSlice, false);
    const sliced = node(slicedChild('figma:ignored', 'img_ignored'));
    const ignored = resolveAutomaticMergeDecisions([sliced], decisionsFor([sliced], {
        [sliced.id]: { action: 'ignore', nineSlice: false, explicit: true },
    }));
    assert.equal(ignored.get(sliced.id).action, 'ignore');
    assert.equal(makeSpec(sliced, undefined, ignored, compileImportPlan([sliced], ignored), indexNodes([sliced]), new Map(), new Map(), true), null);

    const parent = node({ id: 'figma:parent', children: [sliced] });
    for (const action of ['ignore', 'render']) {
        const decisions = resolveAutomaticMergeDecisions([parent], decisionsFor([parent], {
            [parent.id]: { action, explicit: true },
        }));
        assert.equal(decisions.get(parent.id).action, action, 'an explicit ancestor retains its subtree boundary');
        const spec = makeSpec(parent, undefined, decisions, compileImportPlan([parent], decisions), indexNodes([parent]), new Map(), new Map(), true);
        assert.equal(spec?.children.length ?? 0, 0);
    }
});

test('keeps a selected prefix root structural unless its strategy is explicitly changed', () => {
    const root = prefixResourceFixture();
    root.name = 'img_selected_frame';
    const implicit = resolveAutomaticMergeDecisions([root], decisionsFor([root]));
    assert.equal(implicit.get(root.id).action, 'generate');
    assert.equal(compileImportPlan([root], implicit).get(root.id).reason, 'root-structure');

    const explicit = resolveAutomaticMergeDecisions([root], decisionsFor([root], {
        [root.id]: { action: 'render', explicit: true },
    }));
    assert.equal(explicit.get(root.id).action, 'render');
});

test('preserves resolved mask composites and explicitly sliced wrappers across prefix planning', () => {
    const mask = node({
        id: 'prefix:mask-root', name: 'img_masked',
        children: [{
            ...slicedChild('prefix:mask', 'common_bg'),
            isMask: true, maskType: 'ALPHA',
        }],
    });
    const prepared = decisionsFor([mask], {
        [mask.id]: { action: 'render' },
        'prefix:mask': { nineSlice: true },
    });
    assert.equal(resolveAutomaticMergeDecisions([mask], prepared).get(mask.id).action, 'render');

    const wrapper = node({
        id: 'prefix:own-wrapper', name: 'image_sliced',
        children: [slicedChild('prefix:own-child', 'common_bg')],
    });
    const plan = planForChild(wrapper, {
        [wrapper.id]: { action: 'generate', nineSlice: true },
    });
    assert.equal(plan.reason, 'slice-resource');
    assert.equal(plan.fold, undefined, 'a slice requested on the wrapper uses its own asset');
});
