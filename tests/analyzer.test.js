'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    analyzeTree,
    inferAction,
    inferCocosLayoutMode,
    inferKind,
    hasManualExport,
    plainImageSourceRef,
    hasTiledImageFill,
    isNamedSliceGroup,
    isPatchCandidate,
    isStructuredNodeName,
    isVectorNode,
    nativeTiledPaintSource,
    shouldRenderMessySubtree,
    tiledPaintSource,
} = require('../dist/figma/analyzer');

test('prefab size guidance follows the referenced Popup prefix rather than the design node name', () => {
    const { parseNode } = require('../dist/figma/parser');
    for (const name of ['Popup', 'PopupCell', 'PopupInstructionView', 'popupStore', 'ｐｏｐｕｐReward.prefab']) {
        const reference = parseNode({ id: `prefix:${name}`, type: 'INSTANCE', name: 'OrdinaryDesignNode',
            componentProperties: { prefab: { type: 'TEXT', value: name } } });
        const [tree] = analyzeTree([reference]);
        assert.equal(tree.reason, 'prefab-reference');
        assert.match(tree.warning, /按 Figma 调整宽高/, name);
    }
    for (const name of ['CommonItemIcon', 'CommonPopup', 'MyPopupView']) {
        const reference = parseNode({ id: `ordinary:${name}`, type: 'INSTANCE', name: 'PopupDisplayNameOnly',
            componentProperties: { prefab: { type: 'TEXT', value: name } } });
        assert.match(analyzeTree([reference])[0].warning, /相对母组件.*倍率缩放/, name);
    }
});

test('uses original IMAGE paint for plain hidden image nodes and equal-size wrappers', () => {
    const image = node({
        id: 'hidden-image:leaf',
        name: 'img_hidden',
        type: 'RECTANGLE',
        visible: true,
        fills: [{ type: 'IMAGE', imageRef: 'raw-image-ref', scaleMode: 'FILL' }],
        absoluteBoundingBox: { x: 10, y: 20, width: 54, height: 48 },
    });
    const wrapper = node({
        id: 'hidden-image:wrapper',
        name: 'img_hidden',
        type: 'INSTANCE',
        visible: false,
        fills: [{ type: 'SOLID', visible: false }],
        absoluteBoundingBox: { x: 10, y: 20, width: 54, height: 48 },
        children: [image],
    });

    assert.equal(plainImageSourceRef(image), 'raw-image-ref');
    assert.equal(plainImageSourceRef(wrapper), 'raw-image-ref');
    assert.equal(plainImageSourceRef(node({
        ...image,
        id: 'hidden-image:effect',
        effects: [{ type: 'DROP_SHADOW', visible: true }],
    })), undefined);
});
const { parseNode } = require('../dist/figma/parser');
const { analyzeSliceGrid } = require('../dist/figma/slicing');

test('plain IMAGE simplification rejects crop transforms, filters and wrapper rendering semantics', () => {
    const frame = { x: 0, y: 0, width: 20, height: 10 };
    const raw = { id: 'image-safe', type: 'RECTANGLE', absoluteBoundingBox: frame,
        fills: [{ type: 'IMAGE', imageRef: 'source', scaleMode: 'FILL' }] };
    for (const patch of [
        { rotation: Math.PI / 2 },
        { relativeTransform: [[-1, 0, 0], [0, 1, 0]] },
        { blendMode: 'MULTIPLY' },
        { fills: [{ ...raw.fills[0], imageTransform: [[1, 0, 0], [0, 1, 0]] }] },
        { fills: [{ ...raw.fills[0], filters: { exposure: 0.5 } }] },
    ]) assert.equal(plainImageSourceRef(parseNode({ ...raw, ...patch })), undefined);
    for (const patch of [{ clipsContent: true }, { cornerRadius: 5 },
        { children: [{ ...raw, relativeTransform: [[-1, 0, 0], [0, 1, 0]] }] }]) {
        assert.equal(plainImageSourceRef(parseNode({ id: 'wrapper', type: 'FRAME', absoluteBoundingBox: frame,
            children: [raw], ...patch })), undefined);
    }
    const zero = parseNode({ ...raw, fills: [{ ...raw.fills[0], filters: { exposure: 0, contrast: 0 } }] });
    assert.deepEqual(zero.fills[0].filters, { exposure: 0, contrast: 0 });
    assert.equal(plainImageSourceRef(zero), 'source');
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

test('prefab parameters preserve structural boundaries instead of becoming PNG or runtime components', () => {
    const source = node({ id: 'prefab:analyzer', name: 'img_button', type: 'INSTANCE',
        componentProperties: { 'prefab#10:20': { type: 'TEXT', value: 'ReusableButton' } },
        exportSettings: [{ format: 'PNG' }], overflowDirection: 'VERTICAL_SCROLLING',
        children: [{ id: 'prefab:analyzer:image', type: 'RECTANGLE', name: 'Rectangle 1',
            absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
            fills: [{ type: 'IMAGE', imageRef: 'must-not-download' }] }] });
    assert.equal(inferAction(source), 'generate');
    assert.equal(inferKind(source), 'node');
    assert.equal(shouldRenderMessySubtree(source, false), false);
    const tree = analyzeTree([source])[0];
    assert.equal(tree.action, 'generate');
    assert.equal(tree.renderSubtree, false);
    assert.equal(tree.patchCandidate, false);
    assert.equal(tree.reason, 'prefab-reference');
    assert.match(tree.warning, /ReusableButton.*母组件.*子树/);
    assert.equal(tree.children.length, 1, 'the panel keeps original descendants available');
});

test('automatic raster wrappers preserve prefab descendants including hidden references', () => {
    for (const visible of [true, false]) {
        const wrapper = node({ id: `prefab:wrapper:${visible}`, name: 'img_wrapper', type: 'FRAME',
            exportSettings: [{ format: 'PNG' }],
            children: [{ id: `prefab:child:${visible}`, type: 'INSTANCE', name: 'Rectangle 1', visible,
                componentProperties: { prefab: { type: 'TEXT', value: 'ReusablePanel' } },
                absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 } }] });
        assert.equal(inferAction(wrapper), 'generate');
        assert.equal(shouldRenderMessySubtree(wrapper, false), false);
        const tree = analyzeTree([wrapper])[0];
        assert.equal(tree.action, 'generate');
        assert.equal(tree.renderSubtree, false);
        assert.match(tree.warning, /Prefab.*保留节点结构/);
    }
});

test('chooses editable Cocos components where fidelity is safe', () => {
    assert.equal(inferAction(node({ type: 'TEXT', characters: 'Text' })), 'generate');
    assert.equal(inferAction(node({
        type: 'TEXT',
        characters: 'Decorated text',
        fills: [{ type: 'SOLID', visible: true, color: { r: 1, g: 0, b: 0, a: 1 } }],
        effects: [{ type: 'DROP_SHADOW', visible: true, radius: 8 }],
    })), 'generate');
    assert.equal(inferAction(node({ type: 'VECTOR' })), 'render');
    assert.equal(isVectorNode(node({ type: 'BOOLEAN_OPERATION' })), true);
    assert.equal(isVectorNode(node({ type: 'RECTANGLE' })), true);
    assert.equal(inferAction(node({ type: 'RECTANGLE' })), 'render');
    assert.equal(inferAction(node({ type: 'ELLIPSE' })), 'render');
    assert.equal(inferKind(node({ name: 'Primary Button' })), 'button');
    assert.equal(inferKind(node({ layoutMode: 'HORIZONTAL' })), 'layout');
    assert.equal(inferKind(node({})), 'node');
    assert.equal(inferKind(node({ name: 'common_btn_close' })), 'button');
    assert.equal(inferKind(node({ name: 'scroll_rewards' })), 'node');
    assert.equal(inferKind(node({ name: 'list_rewards' })), 'node');
    assert.equal(inferKind(node({ overflowDirection: 'none' })), 'node');
    assert.equal(inferKind(node({ overflowDirection: 'UNKNOWN' })), 'node');
});

test('treats manual Figma Export as an explicit PNG whole-layer boundary', () => {
    const exportSettings = [{
        format: 'PDF',
        suffix: '-print',
        constraint: { type: 'WIDTH', value: 512 },
    }];
    const structuredRoot = node({
        name: 'panel_export',
        exportSettings,
        children: [{
            id: 'export:1',
            name: 'panel_content',
            type: 'FRAME',
            absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
        }],
    });
    const [rootTree] = analyzeTree([structuredRoot]);

    assert.equal(hasManualExport(structuredRoot), true);
    assert.equal(inferAction(structuredRoot), 'render');
    assert.equal(rootTree.action, 'render');
    assert.equal(rootTree.renderSubtree, true);
    assert.match(rootTree.warning, /Figma Export.*PNG 整层/);

    const scrollHost = node({
        name: 'panel_host',
        children: [{
            id: 'export:2',
            name: 'scroll_rewards',
            type: 'FRAME',
            overflowDirection: 'VERTICAL_SCROLLING',
            exportSettings,
            absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
            children: [{
                id: 'export:3',
                name: 'panel_content',
                type: 'FRAME',
                absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 200 },
            }],
        }],
    });
    const scrollTree = analyzeTree([scrollHost])[0].children[0];
    assert.equal(scrollTree.kind, 'node');
    assert.equal(scrollTree.action, 'render');
    assert.equal(scrollTree.renderSubtree, true);
    assert.match(scrollTree.warning, /PNG 整层/);

    const hidden = node({
        visible: false,
        exportSettings,
        children: [{
            id: 'export:4',
            name: 'panel_content',
            type: 'FRAME',
            absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
        }],
    });
    const [hiddenTree] = analyzeTree([hidden]);
    assert.equal(inferAction(hidden), 'render');
    assert.equal(hiddenTree.action, 'render');
    assert.equal(hiddenTree.renderSubtree, true);
    assert.match(hiddenTree.warning, /Inactive/);
    assert.match(hiddenTree.warning, /PNG 整层/);

    const hiddenText = node({
        type: 'TEXT',
        visible: false,
        characters: 'Inactive label',
        exportSettings,
        absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 20 },
    });
    const [hiddenTextTree] = analyzeTree([hiddenText]);
    assert.equal(inferAction(hiddenText), 'generate');
    assert.equal(hiddenTextTree.action, 'generate');
    assert.equal(hiddenTextTree.renderSubtree, false);
    assert.match(hiddenTextTree.warning, /Inactive/);

    const exportedText = node({
        type: 'TEXT',
        characters: 'Editable text',
        exportSettings,
        absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 20 },
    });
    const [textTree] = analyzeTree([exportedText]);
    assert.equal(hasManualExport(exportedText), true);
    assert.equal(inferAction(exportedText), 'generate');
    assert.equal(textTree.action, 'generate');
    assert.equal(textTree.renderSubtree, false);

    const emptyExport = node({
        name: 'panel_plain',
        exportSettings: [],
        children: [{
            id: 'export:5',
            name: 'panel_content',
            type: 'FRAME',
            absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
        }],
    });
    const [emptyTree] = analyzeTree([emptyExport]);
    assert.equal(hasManualExport(emptyExport), false);
    assert.equal(inferAction(emptyExport), 'generate');
    assert.equal(emptyTree.action, 'generate');
    assert.equal(emptyTree.renderSubtree, false);
});

test('Figma scrolling preserves ordinary container structure and safe layouts for manual list selection', () => {
    for (const overflowDirection of ['HORIZONTAL_SCROLLING', 'vertical_scrolling', 'HORIZONTAL_AND_VERTICAL_SCROLLING',
        'HORIZONTAL', 'VERTICAL', 'BOTH']) {
        const host = {
            id: 'scroll:1', name: 'reward_strip', type: 'FRAME', overflowDirection, clipsContent: true,
            absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
            children: [{ id: 'scroll:2', name: 'Vector 2', type: 'VECTOR',
                absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 160 } }],
        };
        const item = analyzeTree([node({ children: [host] })])[0].children[0];
        assert.equal(item.kind, 'node', overflowDirection);
        assert.equal(item.action, 'generate', overflowDirection);
        assert.equal(item.renderSubtree, false, overflowDirection);
        assert.equal(item.children[0].action, 'render', overflowDirection);
        assert.equal(inferKind(node({ ...host, layoutMode: 'VERTICAL' })), 'layout', overflowDirection);
    }
});

test('does not mistake ordinary list-named layout containers for ScrollViews', () => {
    assert.equal(inferKind(node({
        name: 'panel_listcontainer',
        clipsContent: false,
        overflowDirection: 'NONE',
    })), 'node');
    assert.equal(inferKind(node({
        name: 'list_tabs',
        type: 'INSTANCE',
        clipsContent: false,
        overflowDirection: 'NONE',
        layoutMode: 'HORIZONTAL',
    })), 'layout');
    assert.equal(inferKind(node({
        name: 'panel_list',
        clipsContent: true,
        overflowDirection: 'NONE',
        layoutMode: 'HORIZONTAL',
        children: [{
            id: '1:2',
            name: 'panel_header',
            type: 'FRAME',
            absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 20 },
        }],
    })), 'layout');
});

test('does not infer ScrollView from clipping, overflow geometry, or a scroll-like name', () => {
    assert.equal(inferKind(node({
        name: 'scroll_rewards',
        clipsContent: true,
        overflowDirection: 'NONE',
        children: [{
            id: '1:2',
            name: 'Reward items',
            type: 'FRAME',
            absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 160 },
        }],
    })), 'node');
});

test('recognizes structured names and stable Cocos semantic roles', () => {
    for (const name of [
        'img_hongbao_bg_mini',
        'panel_list',
        'icon_01',
        'UI_panel_bg',
        'view',
        'content',
        'panel_公会红包',
        'txt_规则详情',
    ]) {
        assert.equal(isStructuredNodeName(name), true, name);
    }
    for (const name of [
        'Group 91',
        'Frame 92',
        'Ellipse 5',
        '减去顶层',
        'img',
        'img__bg',
        '_img_bg',
        'img_bg_',
        'img-bg',
        ' img_bg',
    ]) {
        assert.equal(isStructuredNodeName(name), false, name);
    }
});

test('renders the nearest non-root structured boundary when its visible direct children are messy', () => {
    const root = node({
        name: 'panel_root',
        children: [{
            id: '11:1',
            name: 'bg_hongbao_bg_mini',
            type: 'FRAME',
            absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 80 },
            children: [{
                id: '11:2',
                name: 'Group 91',
                type: 'GROUP',
                absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 80 },
                children: [{
                    id: '11:3',
                    name: 'Ellipse 5',
                    type: 'ELLIPSE',
                    absoluteBoundingBox: { x: 10, y: 10, width: 20, height: 20 },
                }],
            }],
        }],
    });
    const [tree] = analyzeTree([root]);
    const assetBoundary = tree.children[0];

    assert.equal(tree.action, 'generate');
    assert.equal(tree.renderSubtree, false);
    assert.equal(shouldRenderMessySubtree(root, true), false);
    assert.equal(assetBoundary.action, 'render');
    assert.equal(assetBoundary.renderSubtree, true);
    assert.match(assetBoundary.warning, /PNG 整层/);
    assert.match(assetBoundary.warning, /所有有效可见直接子层.*非结构化纯视觉/);
});

test('keeps panel_view editable when structured and unstructured direct children are mixed', () => {
    const root = node({
        name: 'PopupInstructionView',
        children: [{
            id: 'panel:1',
            name: 'panel_view',
            type: 'FRAME',
            absoluteBoundingBox: { x: 0, y: 0, width: 530, height: 388 },
            children: [
                {
                    id: 'panel:2',
                    name: 'img_bg',
                    type: 'FRAME',
                    absoluteBoundingBox: { x: 0, y: 0, width: 530, height: 388 },
                },
                {
                    id: 'panel:3',
                    name: 'txt_title',
                    type: 'FRAME',
                    absoluteBoundingBox: { x: 211, y: 8, width: 108, height: 42 },
                },
                {
                    id: 'panel:4',
                    name: 'Ellipse 1',
                    type: 'ELLIPSE',
                    absoluteBoundingBox: { x: 20, y: 80, width: 163, height: 154 },
                },
            ],
        }],
    });

    const panel = root.children[0];
    const panelTree = analyzeTree([root])[0].children[0];
    assert.equal(shouldRenderMessySubtree(panel, false), false);
    assert.equal(panelTree.action, 'generate');
    assert.equal(panelTree.renderSubtree, false);
    assert.equal(panelTree.warning, undefined);
});

test('keeps Cocos semantic containers editable even when every child name is unstructured', () => {
    const root = node({
        id: 'semantic-root',
        name: 'PopupInstructionView',
        children: [{
            id: 'semantic-panel',
            name: 'panel_view',
            type: 'FRAME',
            children: [{
                id: 'semantic-placeholder',
                name: 'Ellipse 1',
                type: 'ELLIPSE',
                fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }],
                absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
            }],
        }],
    });

    const panel = analyzeTree([root])[0].children[0];
    assert.equal(panel.action, 'generate');
    assert.equal(panel.renderSubtree, false);
});

test('does not flatten all-messy wrappers that contain editable or runtime structure', () => {
    const cases = [
        {
            label: 'text descendant',
            child: {
                id: 'guard:1',
                name: 'Group 1',
                type: 'GROUP',
                absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 40 },
                children: [{
                    id: 'guard:2',
                    name: '标题',
                    type: 'TEXT',
                    characters: '规则详情',
                    absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 40 },
                }],
            },
        },
        {
            label: 'scroll descendant',
            child: {
                id: 'guard:3',
                name: 'Group 2',
                type: 'GROUP',
                absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
                children: [{
                    id: 'guard:4',
                    name: 'Frame 4',
                    type: 'FRAME',
                    overflowDirection: 'VERTICAL_SCROLLING',
                    absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
                }],
            },
        },
        {
            label: 'semantic descendant',
            child: {
                id: 'guard:5',
                name: 'Group 3',
                type: 'GROUP',
                absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
                children: [{
                    id: 'guard:6',
                    name: 'content',
                    type: 'FRAME',
                    absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
                }],
            },
        },
        {
            label: 'manual export descendant',
            child: {
                id: 'guard:7',
                name: 'Group 4',
                type: 'GROUP',
                absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
                children: [{
                    id: 'guard:8',
                    name: 'Vector 1',
                    type: 'VECTOR',
                    exportSettings: [{ format: 'PNG' }],
                    absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
                }],
            },
        },
        {
            label: 'named slice descendant',
            child: {
                id: 'guard:9',
                name: 'Group 5',
                type: 'GROUP',
                absoluteBoundingBox: { x: 0, y: 0, width: 90, height: 30 },
                children: [0, 1, 2].map((index) => ({
                    id: `guard:slice:${index}`,
                    name: index === 0 ? 'Rectangle' : `Rectangle ${index}`,
                    type: 'RECTANGLE',
                    absoluteBoundingBox: { x: index * 30, y: 0, width: 30, height: 30 },
                })),
            },
        },
    ];

    for (const { label, child } of cases) {
        const root = node({
            name: 'panel_root',
            children: [{
                id: `wrapper:${label}`,
                name: 'bg_complex_asset',
                type: 'FRAME',
                absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
                children: [child],
            }],
        });
        const wrapper = root.children[0];
        const [tree] = analyzeTree([root]);
        assert.equal(shouldRenderMessySubtree(wrapper, false), false, label);
        assert.equal(tree.children[0].action, 'generate', label);
        assert.equal(tree.children[0].renderSubtree, false, label);
    }
});

test('keeps a parent editable when an inactive child needs an independent runtime node', () => {
    const wrapper = node({
        name: 'img_effective_visual',
        children: [
            {
                id: 'effective:1',
                name: 'Group 1',
                type: 'GROUP',
                absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
                children: [{
                    id: 'effective:2',
                    name: 'Ellipse 1',
                    type: 'ELLIPSE',
                    absoluteBoundingBox: { x: 10, y: 10, width: 20, height: 20 },
                }],
            },
            {
                id: 'effective:3',
                name: 'txt_hidden',
                type: 'TEXT',
                visible: false,
                characters: 'hidden',
                absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 20 },
            },
            {
                id: 'effective:4',
                name: 'content',
                type: 'FRAME',
                opacity: 0,
                absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
            },
        ],
    });

    assert.equal(shouldRenderMessySubtree(wrapper, false), false);
});

test('does not flatten structured, hidden-noise, root, or explicitly scrolling containers', () => {
    const hiddenNoise = node({
        name: 'panel_content',
        children: [
            {
                id: '12:1',
                name: 'Group 91',
                visible: false,
                type: 'GROUP',
                absoluteBoundingBox: { x: 0, y: 0, width: 10, height: 10 },
            },
            {
                id: '12:2',
                name: 'icon_reward',
                type: 'FRAME',
                absoluteBoundingBox: { x: 0, y: 0, width: 10, height: 10 },
            },
        ],
    });
    const rootMess = node({
        name: 'img_root_bg',
        children: [{
            id: '12:3',
            name: 'Group 91',
            type: 'GROUP',
            absoluteBoundingBox: { x: 0, y: 0, width: 10, height: 10 },
        }],
    });
    const scroll = node({
        name: 'list_rewards',
        overflowDirection: 'VERTICAL_SCROLLING',
        children: [{
            id: '12:4',
            name: 'Group 91',
            type: 'GROUP',
            absoluteBoundingBox: { x: 0, y: 0, width: 10, height: 10 },
        }],
    });

    assert.equal(shouldRenderMessySubtree(hiddenNoise, false), false);
    assert.equal(shouldRenderMessySubtree(rootMess, true), false);
    assert.equal(shouldRenderMessySubtree(scroll, false), false);
    assert.equal(analyzeTree([rootMess])[0].action, 'generate');
});

test('merges icon_ and img_ visual resources regardless of structured children and text', () => {
    for (const name of ['icon_reward', 'IMG_reward', ' img_公会_红包 ']) {
        const resource = node({
            id: `prefix:${name}`,
            name,
            visible: false,
            children: [{
                id: `prefix:${name}:text`,
                name: 'txt_count',
                type: 'TEXT',
                characters: '12',
                absoluteBoundingBox: { x: 12, y: 8, width: 20, height: 20 },
            }, {
                id: `prefix:${name}:image`,
                name: 'icon_inner',
                type: 'FRAME',
                visible: false,
                absoluteBoundingBox: { x: 4, y: 5, width: 24, height: 24 },
            }],
        });
        const root = node({ id: `root:${name}`, children: [resource] });
        const item = analyzeTree([root])[0].children[0];
        assert.equal(inferAction(resource), 'render', name);
        assert.equal(item.action, 'render', name);
        assert.equal(item.renderSubtree, true, name);
        assert.equal(item.visible, false);
        assert.match(item.warning, /当前显隐合成.*隐藏子层不生成独立节点/);
        assert.match(item.warning, /Inactive/);
    }
});

test('keeps an independent nested slice when a prefix wrapper cannot preserve its resize behavior', () => {
    const slice = {
        id: 'prefix:slice',
        name: 'common_bg',
        type: 'FRAME',
        visible: false,
        absoluteBoundingBox: { x: 10, y: 20, width: 90, height: 30 },
        children: [0, 1, 2].map((index) => ({
            id: `prefix:slice:${index}`,
            name: `Rectangle ${index}`,
            type: 'RECTANGLE',
            absoluteBoundingBox: { x: 10 + index * 30, y: 20, width: 30, height: 30 },
        })),
    };
    const wrapper = node({ id: 'prefix:wrapper', name: 'img_card', children: [slice] });
    const root = node({ id: 'prefix:root', children: [wrapper] });
    const item = analyzeTree([root])[0].children[0];

    assert.equal(item.action, 'generate');
    assert.equal(item.renderSubtree, false);
    assert.match(item.warning, /内部存在独立三\/九宫资源/);
    assert.equal(item.children[0].patchCandidate, true);
    assert.equal(item.children[0].visible, false);
});

test('keeps a selected prefix Frame root structural and gives its own slice priority', () => {
    const root = node({
        id: 'prefix:root-frame',
        name: 'icon_selected_frame',
        children: [{ id: 'prefix:root-child', name: 'icon_child', type: 'FRAME' }],
    });
    assert.equal(analyzeTree([root])[0].action, 'generate');
    const sliced = node({
        id: 'prefix:own-slice',
        name: 'img_sliced',
        absoluteBoundingBox: { x: 0, y: 0, width: 90, height: 30 },
        children: [0, 1, 2].map((index) => ({
            id: `prefix:own-slice:${index}`,
            name: `Rectangle ${index}`,
            type: 'RECTANGLE',
            absoluteBoundingBox: { x: index * 30, y: 0, width: 30, height: 30 },
        })),
    });
    const item = analyzeTree([sliced])[0];
    assert.equal(item.action, 'render');
    assert.equal(item.patchCandidate, true);
    assert.match(item.warning, /3\/9 个 Rectangle 连续切片/);
});

test('does not warn about supported Figma automatic wrapping', () => {
    const [automatic] = analyzeTree([node({
        type: 'TEXT',
        characters: '这段文字没有手动换行',
        absoluteBoundingBox: { x: 0, y: 0, width: 80, height: 44 },
        style: { fontSize: 16, lineHeightPx: 18, textAutoResize: 'HEIGHT' },
    })]);
    const [explicit] = analyzeTree([node({
        type: 'TEXT',
        characters: '第一行\n第二行',
        absoluteBoundingBox: { x: 0, y: 0, width: 80, height: 44 },
        style: { fontSize: 16, lineHeightPx: 18, textAutoResize: 'HEIGHT' },
    })]);

    assert.equal(automatic.warning, undefined);
    assert.equal(explicit.warning, undefined);
});

test('uses Cocos Layout only when Figma auto-layout can be represented safely', () => {
    const uniformGrid = node({
        layoutMode: 'HORIZONTAL',
        layoutWrap: 'WRAP',
        children: [0, 1, 2].map((index) => ({
            id: `4:${index}`,
            name: `Card ${index}`,
            type: 'FRAME',
            absoluteBoundingBox: { x: index * 110, y: 0, width: 100, height: 80 },
        })),
    });
    assert.equal(inferCocosLayoutMode(uniformGrid), 'GRID');
    assert.equal(inferKind(uniformGrid), 'layout');

    const mixedWrap = node({
        layoutMode: 'HORIZONTAL',
        layoutWrap: 'WRAP',
        children: [
            {
                id: '5:1',
                name: 'Header',
                type: 'FRAME',
                absoluteBoundingBox: { x: 0, y: 0, width: 488, height: 50 },
            },
            {
                id: '5:2',
                name: 'Card',
                type: 'FRAME',
                absoluteBoundingBox: { x: 0, y: 66, width: 152, height: 197 },
            },
        ],
    });
    assert.equal(inferCocosLayoutMode(mixedWrap), undefined);
    assert.equal(inferKind(mixedWrap), 'node');

    const absoluteChild = node({
        layoutMode: 'VERTICAL',
        children: [{
            id: '6:1',
            name: 'Background',
            type: 'RECTANGLE',
            layoutPositioning: 'ABSOLUTE',
            absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 100 },
        }],
    });
    assert.equal(inferCocosLayoutMode(absoluteChild), undefined);
    assert.equal(inferKind(absoluteChild), 'node');
});

test('renders image fills and effects for visual fidelity', () => {
    assert.equal(inferAction(node({
        fills: [{ type: 'IMAGE', imageRef: 'ref' }],
    })), 'render');
    assert.equal(inferAction(node({
        effects: [{ type: 'DROP_SHADOW', visible: true }],
    })), 'render');
    assert.equal(inferAction(node({
        fills: [{ type: 'IMAGE', imageRef: 'background' }],
        children: [{
            id: '7:1',
            name: 'Editable content',
            type: 'FRAME',
            absoluteBoundingBox: { x: 0, y: 0, width: 20, height: 20 },
        }],
    })), 'generate');
});

test('recognizes only visible TILE image fills as Cocos tiled sprites', () => {
    const imageTile = node({
        fills: [{ type: 'IMAGE', imageRef: 'tile', scaleMode: 'TILE' }],
    });
    assert.equal(hasTiledImageFill(imageTile), true);
    assert.deepEqual(tiledPaintSource(imageTile), {
        kind: 'image-ref',
        id: 'tile',
        scale: 1,
    });
    assert.equal(hasTiledImageFill(node({
        fills: [{ type: 'IMAGE', imageRef: 'fill', scaleMode: 'FILL' }],
    })), false);
    assert.equal(hasTiledImageFill(node({
        fills: [{ type: 'IMAGE', imageRef: 'hidden-tile', scaleMode: 'TILE', visible: false }],
    })), false);
    assert.equal(hasTiledImageFill(node({
        fills: [{ type: 'IMAGE', scaleMode: 'TILE' }],
    })), false);
});

test('recognizes Figma PATTERN paints and their source nodes as native tiles', () => {
    const pattern = node({
        type: 'ELLIPSE',
        fills: [{
            type: 'PATTERN',
            sourceNodeId: '410:4755',
            scalingFactor: 0.75,
        }],
    });

    assert.equal(hasTiledImageFill(pattern), true);
    assert.deepEqual(tiledPaintSource(pattern), {
        kind: 'source-node',
        id: '410:4755',
        scale: 0.75,
    });
    assert.deepEqual(nativeTiledPaintSource(pattern), tiledPaintSource(pattern));
    assert.equal(nativeTiledPaintSource(node({
        type: 'ELLIPSE',
        fills: pattern.fills,
        effects: [{ type: 'DROP_SHADOW', visible: true }],
    })), undefined);
    assert.equal(nativeTiledPaintSource(node({
        type: 'ELLIPSE',
        fills: pattern.fills,
        children: [{ id: '410:4756', name: 'Child', type: 'FRAME' }],
    })), undefined);
    assert.equal(nativeTiledPaintSource(node({
        type: 'ELLIPSE',
        fills: [{ ...pattern.fills[0], opacity: 0.5 }],
    })), undefined);
    assert.equal(nativeTiledPaintSource(node({
        type: 'ELLIPSE',
        fills: [{ ...pattern.fills[0], spacing: { x: 4, y: 0 } }],
    })), undefined);
    assert.equal(nativeTiledPaintSource(node({
        type: 'ELLIPSE',
        fills: [{ ...pattern.fills[0], horizontalAlignment: 'CENTER' }],
    })), undefined);
    assert.equal(nativeTiledPaintSource(node({
        type: 'ELLIPSE',
        fills: [{ ...pattern.fills[0], rotation: 15 }],
    })), undefined);
    assert.equal(nativeTiledPaintSource(node({
        type: 'STAR',
        fills: pattern.fills,
    })), undefined);
    assert.equal(nativeTiledPaintSource(node({
        type: 'RECTANGLE',
        cornerRadius: 12,
        fills: pattern.fills,
    })), undefined);
    assert.equal(nativeTiledPaintSource(node({
        type: 'ELLIPSE',
        arcData: { startingAngle: 0, endingAngle: Math.PI, innerRadius: 0 },
        fills: pattern.fills,
    })), undefined);
    assert.equal(nativeTiledPaintSource(node({
        type: 'ELLIPSE',
        arcData: { startingAngle: 0, endingAngle: Math.PI * 2, innerRadius: 0.5 },
        fills: pattern.fills,
    })), undefined);
    assert.deepEqual(nativeTiledPaintSource(node({
        type: 'ELLIPSE',
        arcData: { startingAngle: 0, endingAngle: Math.PI * 2, innerRadius: 0 },
        fills: pattern.fills,
    })), tiledPaintSource(pattern));
    assert.deepEqual(nativeTiledPaintSource(node({
        type: 'RECTANGLE',
        fills: pattern.fills,
    })), tiledPaintSource(pattern));
});

test('detects executable three- and nine-slice candidates with their slice mode', () => {
    const candidate = node({
        absoluteBoundingBox: { x: 0, y: 0, width: 30, height: 10 },
        children: [0, 1, 2].map((index) => ({
            id: `2:${index}`,
            name: 'slice',
            type: 'RECTANGLE',
            absoluteBoundingBox: { x: index * 10, y: 0, width: 10, height: 10 },
        })),
    });
    assert.equal(isPatchCandidate(candidate), true);
    assert.equal(analyzeTree([candidate])[0].sliceMode, 'horizontal');

    const arbitraryChildren = node({
        children: [0, 1, 2].map((index) => ({
            id: `3:${index}`,
            name: 'slice',
            type: 'RECTANGLE',
            absoluteBoundingBox: { x: index * 10, y: index * 10, width: 10, height: 10 },
        })),
    });
    assert.equal(isPatchCandidate(arbitraryChildren), false);
    assert.equal(analyzeTree([arbitraryChildren])[0].sliceMode, undefined);
});

test('valid Figma slice geometry is an explicit resource boundary before Export and arbitrary names', () => {
    for (const name of ['Plain Resource', 'img_sliced', 'icon_sliced', 'btn_sliced']) {
        const sliced = node({ id: 'figma:priority', name, hasExportSettings: true,
            absoluteBoundingBox: { x: 0, y: 0, width: 30, height: 10 },
            children: [0, 1, 2].map((index) => ({
                id: `figma:part:${index}`, name: `custom part ${index}`, type: 'RECTANGLE',
                absoluteBoundingBox: { x: index * 10, y: 0, width: 10, height: 10 },
            })),
        });
        assert.equal(isNamedSliceGroup(sliced), false);
        assert.equal(inferAction(sliced, true), 'render');
        const tree = analyzeTree([sliced])[0];
        assert.equal(tree.patchCandidate, true);
        assert.equal(tree.sliceMode, 'horizontal');
        assert.equal(tree.renderSubtree, true);
        assert.match(tree.warning, /Figma 分片优先.*Figma 原始边界/);
        assert.doesNotMatch(tree.warning, /检测到 Figma Export 设置/);
    }
});

test('automatically renders parents containing three or nine Rectangle-named children as one PNG', () => {
    for (const count of [3, 9]) {
        const candidate = node({
            children: Array.from({ length: count }, (_, index) => ({
                id: `${count}:${index}`,
                name: index === 0 ? 'Rectangle' : `Rectangle ${index}`,
                type: index === count - 1 ? 'INSTANCE' : 'RECTANGLE',
                absoluteBoundingBox: { x: index * 10, y: 0, width: 10, height: 10 },
            })),
        });
        assert.equal(isNamedSliceGroup(candidate), true);
        assert.equal(inferAction(candidate), 'render');
        assert.equal(isPatchCandidate(candidate), false);
        const [tree] = analyzeTree([candidate]);
        assert.equal(tree.action, 'render');
        assert.equal(tree.renderSubtree, true);
        assert.match(tree.warning, /PNG 整层/);
        assert.equal(tree.patchCandidate, false);
        assert.match(tree.warning, /不自动启用切片/);
    }

    const unrelated = node({
        children: [0, 1, 2].map((index) => ({
            id: `10:${index}`,
            name: index === 2 ? 'Icon' : `Rectangle${index}`,
            type: 'RECTANGLE',
            absoluteBoundingBox: { x: index * 10, y: 0, width: 10, height: 10 },
        })),
    });
    assert.equal(isNamedSliceGroup(unrelated), false);
    assert.equal(inferAction(unrelated), 'generate');
});

test('imports hidden named three- and nine-slice groups as inactive PNG resources', () => {
    for (const count of [3, 9]) {
        const candidate = node({
            visible: false,
            children: Array.from({ length: count }, (_, index) => ({
                id: `hidden-${count}:${index}`,
                name: index === 0 ? 'Rectangle' : `Rectangle ${index}`,
                type: 'RECTANGLE',
                absoluteBoundingBox: { x: index * 10, y: 0, width: 10, height: 10 },
            })),
        });
        const [tree] = analyzeTree([candidate]);

        assert.equal(isNamedSliceGroup(candidate), true);
        assert.equal(inferAction(candidate), 'render');
        assert.equal(tree.action, 'render');
        assert.equal(tree.renderSubtree, true);
        assert.match(tree.warning, /Inactive/);
        assert.match(tree.warning, /Rectangle/);
    }
});

test('derives asymmetric Cocos borders from a real nine-slice layout', () => {
    const widths = [132.5, 220.1, 183.4];
    const heights = [102.8, 791.6, 65.6];
    let id = 0;
    const children = [];
    let y = 0;
    for (const height of heights) {
        let x = 0;
        for (const width of widths) {
            children.push({
                id: `9:${id++}`,
                name: 'Rectangle',
                type: 'RECTANGLE',
                absoluteBoundingBox: { x, y, width, height },
            });
            x += width;
        }
        y += height;
    }
    const candidate = node({
        absoluteBoundingBox: { x: 0, y: 0, width: 536, height: 960 },
        children,
    });
    const analysis = analyzeSliceGrid(candidate);
    assert.ok(analysis);
    assert.equal(analysis.mode, 'nine');
    assert.ok(Math.abs(analysis.borders.left - 132.5) < 0.001);
    assert.ok(Math.abs(analysis.borders.right - 183.4) < 0.001);
    assert.ok(Math.abs(analysis.borders.top - 102.8) < 0.001);
    assert.ok(Math.abs(analysis.borders.bottom - 65.6) < 0.001);
});

test('detects a vertical three-slice with a one-pixel center band', () => {
    const candidate = node({
        name: 'img_yushi_line',
        absoluteBoundingBox: { x: 0, y: 0, width: 437, height: 294 },
        children: [
            { id: '430:5317', name: 'Rectangle', type: 'RECTANGLE', absoluteBoundingBox: { x: 0, y: 0, width: 437, height: 115 } },
            { id: '430:5318', name: 'Rectangle 1', type: 'RECTANGLE', absoluteBoundingBox: { x: 0, y: 115, width: 437, height: 1 } },
            { id: '430:5319', name: 'Rectangle 2', type: 'RECTANGLE', absoluteBoundingBox: { x: 0, y: 116, width: 437, height: 178 } },
        ],
    });

    assert.deepEqual(analyzeSliceGrid(candidate), {
        mode: 'vertical',
        borders: { left: 0, right: 0, top: 115, bottom: 178 },
    });
    assert.equal(isPatchCandidate(candidate), true);
    const [tree] = analyzeTree([candidate]);
    assert.equal(tree.patchCandidate, true);
    assert.equal(tree.sliceMode, 'vertical');
});

test('detects one-pixel center rows and columns in a nine-slice grid', () => {
    const widths = [10, 1, 20];
    const heights = [8, 1, 12];
    const children = [];
    let id = 0;
    let y = 0;
    for (const height of heights) {
        let x = 0;
        for (const width of widths) {
            children.push({
                id: `thin-9:${id++}`,
                name: id === 1 ? 'Rectangle' : `Rectangle ${id - 1}`,
                type: 'RECTANGLE',
                absoluteBoundingBox: { x, y, width, height },
            });
            x += width;
        }
        y += height;
    }
    const candidate = node({
        absoluteBoundingBox: { x: 0, y: 0, width: 31, height: 21 },
        children,
    });

    assert.deepEqual(analyzeSliceGrid(candidate), {
        mode: 'nine',
        borders: { left: 10, right: 20, top: 8, bottom: 12 },
    });
});
