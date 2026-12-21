'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } = require('node:fs');
const { join, resolve, relative, isAbsolute } = require('node:path');
const { tmpdir } = require('node:os');
const { PNG } = require('pngjs');
const { buildAssets, decisionMap, makeSpec, withCommonListReplacements, preflightPrefabReferences } = require('../dist/main');
const { COMMON_LIST_PREFABS } = require('../dist/common-list');
const { compileImportPlan } = require('../dist/figma/import-planner');
const { parseDocument, parseNode } = require('../dist/figma/parser');
const { FigmaClient, CancelledError } = require('../dist/figma/client');
const { AssetWriter } = require('../dist/importer/assets');
const { TokenVault } = require('../dist/security/token-vault');
const { DEFAULT_SETTINGS } = require('../dist/types');
const { inferAction, inferKind, isPatchCandidate } = require('../dist/figma/analyzer');

function bitmap(red, green = 80, blue = 160) {
    const image = new PNG({ width: 20, height: 10 });
    for (let index = 0; index < image.data.length; index += 4) {
        image.data.set([red, green, blue, 255], index);
    }
    return PNG.sync.write(image);
}

function imageNode(id, visible = true, name = 'Shared') {
    return parseNode({ id, name, type: 'RECTANGLE', visible,
        absoluteBoundingBox: { x: 0, y: 0, width: 20, height: 10 },
        fills: [{ type: 'IMAGE', imageRef: `ref-${id}`, scaleMode: 'FILL' }] });
}

function session(roots) {
    const nodeById = new Map();
    const visit = (node) => { nodeById.set(node.id, node); node.children.forEach(visit); };
    roots.forEach(visit);
    return { fileKey: 'integration-file', roots, nodeById };
}

function renderDecisions(nodes) {
    return new Map(nodes.map((node) => [node.id,
        { action: 'render', kind: 'sprite', nineSlice: false, explicit: true }]));
}

function fixture(t) {
    const project = mkdtempSync(join(tmpdir(), 'figma-import-optimization-'));
    const localFolder = join(project, 'assets', 'shared');
    const outputFolder = join(project, 'assets', DEFAULT_SETTINGS.assetFolder);
    mkdirSync(localFolder, { recursive: true });
    mkdirSync(outputFolder, { recursive: true });
    mkdirSync(join(project, 'temp'), { recursive: true });
    const originalEditor = global.Editor;
    global.Editor = { Project: { path: project, tmpDir: join(project, 'temp') }, Message: { send() {} } };
    t.after(() => {
        global.Editor = originalEditor;
        const suffix = relative(resolve(tmpdir()), resolve(project));
        assert.ok(suffix && !suffix.startsWith('..') && !isAbsolute(suffix), 'cleanup stays inside the temporary directory');
        rmSync(project, { recursive: true, force: true });
    });
    for (const level of ['log', 'warn', 'error']) t.mock.method(console, level, () => {});

    const exports = [], downloads = [], writes = [], lookups = [], existing = [], bindings = [], notes = [];
    const exportBytes = new Map(), fillBytes = new Map(), localAssets = new Map();
    const assetsByName = new Map();
    let fillRequests = 0;
    t.mock.method(AssetWriter.prototype, 'initialize', async () => {});
    t.mock.method(AssetWriter.prototype, 'existingForSource', async (sourceKey, options) => {
        lookups.push({ sourceKey, options });
        return null;
    });
    t.mock.method(AssetWriter.prototype, 'existing', async (url) => {
        existing.push(url);
        assert.ok(localAssets.has(url), `only registered local or output snapshot resources may be reused: ${url}`);
        return localAssets.get(url);
    });
    const writeAsset = async (url, contents, borders) => {
        writes.push({ url, contents: Buffer.from(contents), borders });
        let asset = assetsByName.get(url);
        if (!asset) {
            asset = { uuid: `written-${assetsByName.size + 1}`, url, sliced: false };
            assetsByName.set(url, asset);
        }
        return asset;
    };
    t.mock.method(AssetWriter.prototype, 'write', writeAsset);
    t.mock.method(AssetWriter.prototype, 'resolve', async () => assert.fail('same-name resources must not compare source identity or contents'));
    t.mock.method(TokenVault.prototype, 'get', async () => 'test-token');
    t.mock.method(FigmaClient.prototype, 'getImageUrls', async (fileKey, ids, format, scale) => {
        exports.push({ fileKey, ids: [...ids], format, scale });
        return Object.fromEntries(ids.map((id) => [id, `test-render:${id}`]));
    });
    t.mock.method(FigmaClient.prototype, 'getImageFillUrls', async () => {
        fillRequests += 1;
        return Object.fromEntries([...fillBytes.keys()].map((ref) => [ref, `test-fill:${ref}`]));
    });
    t.mock.method(FigmaClient.prototype, 'download', async (url) => {
        downloads.push(url);
        const contents = url.startsWith('test-render:')
            ? exportBytes.get(url.slice('test-render:'.length))
            : fillBytes.get(url.slice('test-fill:'.length));
        assert.ok(contents, `fixture has bytes for ${url}`);
        return contents;
    });
    const runDocument = (doc, decisions = renderDecisions(doc.roots), settings = {}) => buildAssets(doc, decisions, {
        ...DEFAULT_SETTINGS, scale: 1, localResourceFolders: [localFolder], ...settings,
    }, {
        bind(node, asset, source) { bindings.push({ id: node.id, asset, source }); },
        async beforeWrite() { assert.fail('mock resolver does not mutate the asset database'); },
        note(action, name, reason, url) { notes.push({ action, name, reason, url }); },
    });
    const run = (nodes, decisions, settings) => runDocument(session(nodes), decisions, settings);
    return { run, runDocument, localFolder, outputFolder, exportBytes, fillBytes, localAssets, exports, downloads, writes,
        lookups, existing, bindings, notes, writeAsset, fillRequests: () => fillRequests };
}

test('an explicit empty frame skips all resources and references, preserves geometry and leaves siblings usable', async (t) => {
    const f = fixture(t);
    const outer = parseNode({ id: 'outer', name: 'img_group', type: 'FRAME',
        absoluteBoundingBox: { x: 10, y: 20, width: 400, height: 600 },
        exportSettings: [{ format: 'PNG' }], children: [
            { id: 'slot', name: 'btn_Bonus', type: 'FRAME', layoutMode: 'VERTICAL', clipsContent: true,
                opacity: 0.4, cornerRadius: 15, visible: false, strokeWeight: 3,
                absoluteBoundingBox: { x: 80, y: 120, width: 30, height: 70 }, size: { x: 70, y: 30 },
                relativeTransform: [[0, -1, 100], [1, 0, 100]], fills: [{ type: 'GRADIENT_LINEAR' }],
                strokes: [{ type: 'SOLID' }], children: [
                    { id: 'alpha', type: 'RECTANGLE', name: 'Mask', isMask: true, maskType: 'ALPHA' },
                    { id: 'tile', type: 'RECTANGLE', name: 'Tile',
                        fills: [{ type: 'IMAGE', imageRef: 'unused', scaleMode: 'TILE' }] },
                    { id: 'ref', type: 'INSTANCE', name: 'Missing',
                        componentProperties: { prefab: { type: 'TEXT', value: 'MissingPrefab' } } },
                ] },
            { id: 'text', name: 'Caption', type: 'TEXT', characters: 'Kept' },
        ] });
    writeFileSync(join(f.localFolder, 'img_group.png'), bitmap(110));
    writeFileSync(join(f.localFolder, 'btn_Bonus.png'), bitmap(100));
    const doc = session([outer]);
    const decisions = decisionMap([
        { id: 'slot', name: 'BonusSlot', action: 'empty', kind: 'button', nineSlice: true, explicit: true },
        { id: 'tile', action: 'generate', kind: 'commonList', commonListPrefab: COMMON_LIST_PREFABS[0].url, explicit: true },
    ], []);
    assert.equal((await preflightPrefabReferences(doc, decisions, DEFAULT_SETTINGS)).size, 0);
    const { assets } = await f.run([outer], decisions);
    assert.equal(assets.size, 0);
    for (const requests of [f.exports, f.downloads, f.writes, f.lookups, f.existing, f.bindings]) assert.deepEqual(requests, []);
    assert.equal(f.fillRequests(), 0);
    const plans = compileImportPlan(doc.roots, decisions);
    const root = makeSpec(outer, undefined, decisions, plans, doc.nodeById, assets, new Map(), true);
    assert.equal(root.action, 'generate');
    const [slot, text] = root.children;
    assert.equal(text.characters, 'Kept');
    assert.equal(slot.action, 'empty');
    assert.equal(slot.name, 'BonusSlot');
    assert.equal(slot.kind, 'node');
    assert.equal(slot.planReason, 'empty-node');
    assert.deepEqual(slot.frame, outer.children[0].absoluteBoundingBox);
    assert.deepEqual(slot.parentFrame, outer.absoluteBoundingBox);
    assert.deepEqual(slot.intrinsicSize, { width: 70, height: 30 });
    assert.deepEqual(slot.relativeTransform, outer.children[0].relativeTransform);
    assert.equal(Math.abs(slot.rotation), 90);
    assert.equal(slot.visible, false);
    assert.equal(slot.opacity, 1);
    assert.equal(slot.clipsContent, false);
    assert.equal(slot.flattenBoundary, true);
    for (const key of ['fills', 'strokes', 'children']) assert.deepEqual(slot[key], []);
    for (const key of ['layout', 'prefab', 'sprite', 'characters', 'fontUuid', 'textStyle', 'aliasFigmaIds']) {
        assert.equal(slot[key], undefined);
    }
    assert.equal(outer.children[0].children.length, 3, 'the original tree survives for switching back');
});

test('manual empty overrides forced text, vector, slice, cached visuals and existing Prefab references', async (t) => {
    const f = fixture(t);
    const nodes = [
        imageNode('visual'),
        parseNode({ id: 'text', name: 'Text', type: 'TEXT', characters: 'Skip', style: { fontFamily: 'Font' } }),
        parseNode({ id: 'ref', name: 'Popup', type: 'INSTANCE',
            componentProperties: { prefab: { type: 'TEXT', value: 'PopupUnknown' } } }),
    ];
    const doc = session(nodes);
    const decisions = decisionMap(nodes.map(({ id }) => ({
        id, kind: 'commonList', action: 'empty', commonListPrefab: COMMON_LIST_PREFABS[0].url, explicit: true, nineSlice: true,
    })), nodes.map(({ id }) => ({ id, kind: 'sprite', action: 'render', patchCandidate: true, children: [] })));
    assert.equal((await preflightPrefabReferences(doc, decisions, DEFAULT_SETTINGS)).size, 0);
    assert.equal((await f.run(nodes, decisions)).assets.size, 0);
    for (const node of nodes) {
        const spec = makeSpec(node, undefined, decisions, compileImportPlan(nodes, decisions), doc.nodeById,
            new Map([[node.id, { uuid: 'stale' }]]), new Map([['Font', 'font-uuid']]), true);
        assert.equal(spec.action, 'empty');
        assert.equal(spec.kind, 'node');
        assert.equal(spec.name, node.name);
        assert.equal(spec.isRoot, true);
        assert.deepEqual(spec.children, []);
        assert.equal(spec.prefab ?? spec.sprite ?? spec.characters ?? spec.fontUuid, undefined);
    }
    assert.equal(f.fillRequests(), 0);
});

test('an empty child stays reachable inside an automatically rasterized boolean group', async (t) => {
    const f = fixture(t);
    const group = parseNode({ id: 'bool', name: 'Union', type: 'BOOLEAN_OPERATION',
        children: [{ id: 'part', type: 'RECTANGLE', name: 'Geometry' }] });
    const decisions = decisionMap([{ id: 'part', kind: 'node', action: 'empty', nineSlice: false, explicit: true }], []);
    const { assets } = await f.run([group], decisions);
    assert.equal(assets.size, 0);
    const spec = makeSpec(group, undefined, decisions, compileImportPlan([group], decisions), session([group]).nodeById,
        assets, new Map(), true);
    assert.equal(spec.action, 'generate');
    assert.equal(spec.children[0].action, 'empty');
});

test('prefab references skip their own raster and every nested image, mask, slice and tiled resource', async (t) => {
    const f = fixture(t);
    const root = parseNode({ id: 'prefab', name: 'CommonItemIcon', type: 'INSTANCE',
        componentProperties: { 'prefab#2003:2': { type: 'TEXT', value: 'CommonItemIcon' } },
        fills: [{ type: 'IMAGE', imageRef: 'unused-root' }],
        effects: [{ type: 'DROP_SHADOW' }],
        children: [{ id: 'mask', type: 'GROUP', children: [
            { id: 'alpha', name: 'mask', type: 'RECTANGLE', isMask: true, maskType: 'ALPHA',
                fills: [{ type: 'IMAGE', imageRef: 'unused-mask' }] },
            { id: 'tile', name: 'tile', type: 'RECTANGLE', fills: [{ type: 'IMAGE', imageRef: 'unused-tile', scaleMode: 'TILE' }] },
            { id: 'nested-ref', name: 'missing', type: 'INSTANCE',
                componentProperties: { prefab: { type: 'TEXT', value: 'NestedMustNotResolve' } } },
        ] }] });
    const result = await f.run([root], renderDecisions([root]));
    assert.equal(result.assets.size, 0);
    assert.deepEqual(f.exports, []);
    assert.deepEqual(f.downloads, []);
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.existing, []);
    assert.equal(f.fillRequests(), 0);
});

test('selecting a public List replaces an existing image module and skips its resource subtree', async (t) => {
    const f = fixture(t);
    const list = parseNode({ id: 'list', name: 'img_list', type: 'FRAME',
        layoutMode: 'VERTICAL', itemSpacing: 0,
        absoluteBoundingBox: { x: 30, y: 90, width: 410, height: 300 },
        size: { x: 400, y: 280 },
        exportSettings: [{ format: 'PNG' }],
        fills: [{ type: 'IMAGE', imageRef: 'old-module' }],
        children: [{ id: 'original', type: 'RECTANGLE', name: 'Original image',
            fills: [{ type: 'IMAGE', imageRef: 'old-child' }] }],
    });
    const host = parseNode({ id: 'host', name: 'img_host', type: 'FRAME',
        exportSettings: [{ format: 'PNG' }] });
    host.children = [list];
    const [replacement] = COMMON_LIST_PREFABS;
    const overrides = [{ id: list.id, kind: 'commonList', action: 'generate', explicit: true,
        commonListPrefab: replacement.url, nineSlice: true }];
    const decisions = decisionMap(overrides, []);
    assert.throws(() => decisionMap([{ ...overrides[0], commonListPrefab: 'db://assets/unlisted.prefab' }], []),
        /请选择有效的公共 List/);
    const result = await f.run([host], decisions);
    assert.equal(result.assets.size, 0);
    assert.equal(f.exports.length + f.downloads.length + f.writes.length + f.fillRequests(), 0);
    assert.equal(decisions.get(host.id).action, 'generate');

    const document = session([host]);
    const projected = withCommonListReplacements(document, decisions);
    const prefab = { uuid: 'existing-prefab', ...replacement };
    const plans = compileImportPlan(projected.roots, decisions);
    const spec = makeSpec(projected.roots[0], undefined, decisions, plans, projected.nodeById,
        result.assets, new Map(), true, 0, new Map([[list.id, prefab]]));
    assert.equal(spec.children.length, 1);
    assert.equal(spec.children[0].prefab, prefab);
    assert.equal(spec.children[0].prefabFitToFrame, true);
    assert.deepEqual(spec.children[0].commonListSpacing, { primary: 0, x: undefined, y: 0 });
    assert.deepEqual(spec.children[0].intrinsicSize, { width: 400, height: 280 });
    assert.deepEqual(spec.children[0].children, []);
    assert.equal(list.children.length, 1);
    assert.equal(list.prefabName, undefined);
});

test('PNG 整层 exports the original node even when it has a remembered public List choice', async (t) => {
    const f = fixture(t);
    const node = parseNode({ id: 'list-as-png', name: 'List snapshot', type: 'COMPONENT',
        description: 'prefab=OriginalComponent',
        absoluteBoundingBox: { x: 0, y: 0, width: 20, height: 10 },
        children: [{ id: 'original', type: 'RECTANGLE', name: 'Original image' }],
    });
    const selectedUrl = COMMON_LIST_PREFABS[0].url;
    const decisions = decisionMap([{ id: node.id, action: 'render', kind: 'button', explicit: true,
        commonListPrefab: selectedUrl, nineSlice: false }], []);
    const source = session([node]);
    const projected = withCommonListReplacements(source, decisions);
    assert.equal(projected.roots[0].prefabName, undefined);
    assert.equal(node.prefabName, 'OriginalComponent');
    f.exportBytes.set(node.id, bitmap(100));
    const result = await f.run([node], decisions);
    assert.deepEqual(f.exports.map((entry) => entry.ids), [[node.id]]);
    assert.ok(result.assets.get(node.id));
    assert.equal(decisions.get(node.id).action, 'render');
    assert.equal(decisions.get(node.id).kind, 'button');
});

test('a local same-name ancestor image cannot absorb a prefab reference', async (t) => {
    const f = fixture(t);
    const child = parseNode({ id: 'prefab', type: 'INSTANCE', name: 'CommonItemIcon',
        componentProperties: { prefab: { type: 'TEXT', value: 'CommonItemIcon' } } });
    const parent = parseNode({ id: 'host', type: 'FRAME', name: 'Host', children: [] });
    parent.children = [child];
    writeFileSync(join(f.localFolder, 'Host.png'), bitmap(50));
    const decisions = new Map([['host', { action: 'generate', kind: 'node', nineSlice: false }]]);
    const result = await f.run([parent], decisions);
    assert.equal(decisions.get('host').action, 'generate');
    assert.equal(result.assets.size, 0);
    assert.deepEqual(f.existing, []);
    assert.deepEqual(f.writes, []);
});

test('prefab SceneSpecs carry only external geometry and a verified reference', () => {
    const node = parseNode({ id: 'instance', type: 'INSTANCE', name: 'DesignName',
        componentProperties: { prefab: { type: 'TEXT', value: 'CommonItemIcon' } },
        absoluteBoundingBox: { x: 12, y: 24, width: 91, height: 73 }, opacity: 0.6,
        clipsContent: true, layoutMode: 'HORIZONTAL',
        children: [{ id: 'text', type: 'TEXT', characters: 'must not import' }] });
    const decisions = renderDecisions([node]);
    const prefab = { name: 'CommonItemIcon', uuid: 'existing-prefab', url: 'db://assets/CommonItemIcon.prefab' };
    const spec = makeSpec(node, undefined, decisions, compileImportPlan([node], decisions), session([node]).nodeById,
        new Map(), new Map(), false, 0, new Map([[node.id, prefab]]));
    assert.equal(spec.prefab, prefab);
    assert.equal(spec.action, 'generate');
    assert.equal(spec.kind, 'node');
    assert.equal(spec.opacity, 0.6);
    assert.deepEqual(spec.frame, { x: 12, y: 24, width: 91, height: 73 });
    assert.deepEqual(spec.children, []);
    assert.deepEqual(spec.fills, []);
    assert.equal(spec.clipsContent, false);
    assert.equal(spec.layout, undefined);
    assert.equal(spec.sprite, undefined);
    assert.equal(spec.aliasFigmaIds, undefined);
    assert.equal(spec.flattenBoundary, true);
    assert.throws(() => makeSpec(node, undefined, decisions, new Map(), new Map(), new Map(), new Map()), /未通过资源预检/);
});

for (const identicalPixels of [false, true]) {
    test(`same-name rendered nodes export and write only the first node (unused second pixels identical: ${identicalPixels})`, async (t) => {
        const f = fixture(t);
        const a = imageNode('A'), b = imageNode('B');
        // Effects require Figma's complete render path; plain IMAGE uses the
        // visibility-independent fill path tested separately below.
        a.effects = [{ type: 'DROP_SHADOW', visible: true }];
        b.effects = [{ type: 'DROP_SHADOW', visible: true }];
        f.exportBytes.set(a.id, bitmap(20));
        f.exportBytes.set(b.id, identicalPixels ? f.exportBytes.get(a.id) : bitmap(230));
        const result = await f.run([a, b]);
        assert.deepEqual(f.exports.flatMap((item) => item.ids), ['A']);
        assert.equal(f.downloads.length, 1);
        assert.equal(f.writes.length, 1);
        assert.deepEqual(f.lookups, [], 'no project-wide source/content validation');
        assert.equal(result.assets.get(a.id), result.assets.get(b.id));
        assert.equal(result.assets.size, 2);
        assert.deepEqual(f.existing, [], 'no preexisting same-name resource exists in this import');
    });
}

for (const hiddenFirst of [true, false]) {
    test(`plain IMAGE uses identical center-cropped source pixels and identity when visibility changes (hidden first: ${hiddenFirst})`, async (t) => {
        const f = fixture(t);
        const source = new PNG({ width: 40, height: 10 });
        for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
            source.data.set(x < 10 ? [255, 0, 0, 255] : x >= 30 ? [0, 0, 255, 255] : [0, 200, 0, 255],
                (y * source.width + x) * 4);
        }
        f.fillBytes.set('ref-stable-node', PNG.sync.write(source));
        const first = await f.run([imageNode('stable-node', !hiddenFirst)]);
        const second = await f.run([imageNode('stable-node', hiddenFirst)]);
        assert.equal(f.exports.length, 0, 'visible and hidden plain IMAGE both use the original fill source');
        assert.equal(f.fillRequests(), 1);
        assert.equal(f.downloads.length, 1, 'the original fill pixels are cached across the visibility change');
        assert.equal(f.writes.length, 2);
        assert.equal(f.writes[0].url, f.writes[1].url);
        assert.deepEqual(f.writes[0].contents, f.writes[1].contents);
        const cropped = PNG.sync.read(f.writes[0].contents);
        assert.equal(cropped.width, 20);
        assert.equal(cropped.height, 10);
        for (let offset = 0; offset < cropped.data.length; offset += 4) {
            assert.deepEqual([...cropped.data.subarray(offset, offset + 4)], [0, 200, 0, 255],
                'FILL crops the red/blue outside stripes instead of stretching the source');
        }
        assert.equal(first.assets.get('stable-node').uuid, second.assets.get('stable-node').uuid);
        assert.equal(f.bindings.length, 2);
    });
}

test('hidden IMAGE restores explicit local resource priority before cache or remote source download', async (t) => {
    const f = fixture(t);
    const node = imageNode('hidden', false);
    const url = 'db://assets/shared/Shared.png';
    const asset = { uuid: 'local-original-frame', url, sliced: true };
    writeFileSync(join(f.localFolder, 'Shared.png'), bitmap(90));
    f.localAssets.set(url, asset);
    const result = await f.run([node]);
    assert.equal(result.assets.get(node.id), asset);
    assert.deepEqual(f.existing, [url]);
    assert.equal(f.writes.length, 0);
    assert.equal(f.exports.length, 0);
    assert.equal(f.fillRequests(), 0);
    assert.deepEqual(f.downloads, []);
    assert.equal(f.bindings[0].source, 'local');
});

test('same-name generated gradients share the first generated resource without comparing contents', async (t) => {
    const f = fixture(t);
    const gradient = (id, color) => parseNode({ id, name: 'Shared Gradient', type: 'FRAME',
        absoluteBoundingBox: { x: 0, y: 0, width: 20, height: 10 },
        fills: [{ type: 'GRADIENT_LINEAR', gradientHandlePositions: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }],
            gradientStops: [{ position: 0, color }, { position: 1, color: { r: 1, g: 1, b: 1 } }] }],
        children: [{ id: `${id}-text`, name: 'Text', type: 'TEXT', characters: 'Editable',
            absoluteBoundingBox: { x: 1, y: 1, width: 8, height: 4 } }],
    });
    const a = gradient('gradient-A', { r: 1, g: 0, b: 0 });
    const b = gradient('gradient-B', { r: 0, g: 0, b: 1 });
    const decisions = new Map([a, b].map((node) => [node.id,
        { action: 'generate', kind: 'node', nineSlice: false, explicit: true }]));
    const result = await f.run([a, b], decisions);
    assert.equal(f.writes.length, 1);
    assert.equal(result.assets.get(a.id), result.assets.get(b.id));
    assert.deepEqual(f.lookups, []);
    assert.deepEqual(f.downloads, []);
});

for (const interruption of [false, true]) {
    test(`a failed import propagates ${interruption ? 'cancellation' : 'a write error'} and retry writes the cached source without a partial binding`, async (t) => {
        const f = fixture(t);
        const node = imageNode('retry-node');
        f.fillBytes.set('ref-retry-node', bitmap(140));
        const failure = interruption ? new CancelledError() : new Error('simulated asset write failure');
        let attempts = 0;
        t.mock.method(AssetWriter.prototype, 'write', async (...args) => {
            attempts += 1;
            if (attempts === 1) throw failure;
            return f.writeAsset(...args);
        });
        await assert.rejects(f.run([node]), (error) => error === failure);
        assert.deepEqual(f.bindings, [], 'failure must not be reported as a bound asset');
        const result = await f.run([node]);
        assert.equal(attempts, 2);
        assert.equal(f.downloads.length, 1, 'retry reuses original downloaded bytes safely');
        assert.equal(f.exports.length, 0);
        assert.equal(f.fillRequests(), 1);
        assert.equal(f.bindings.length, 1);
        assert.equal(result.assets.get(node.id), f.bindings[0].asset);
        assert.equal(f.writes[0].url, `db://assets/${DEFAULT_SETTINGS.assetFolder}/Shared.png`);
    });
}

function automaticDecisions(roots) {
    const decisions = new Map();
    const visit = (node) => {
        decisions.set(node.id, { action: inferAction(node), kind: inferKind(node),
            nineSlice: isPatchCandidate(node), explicit: false });
        node.children.forEach(visit);
    };
    roots.forEach(visit);
    return decisions;
}

function maskedResource(id = 'protected-mask') {
    const frame = { x: 0, y: 0, width: 20, height: 10 };
    return parseNode({ id, name: 'icon_masked', type: 'GROUP', absoluteBoundingBox: frame,
        children: [{ id: `${id}:mask`, name: 'common_mask_base', type: 'RECTANGLE',
            isMask: true, maskType: 'ALPHA', absoluteBoundingBox: frame,
            fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }] },
        { id: `${id}:cover`, name: 'color', type: 'RECTANGLE', absoluteBoundingBox: frame,
            fills: [{ type: 'SOLID', color: { r: 208 / 255, g: 157 / 255, b: 105 / 255 } }] }],
    });
}

function registerLocal(f, name, asset, contents = bitmap(255, 255, 255)) {
    writeFileSync(join(f.localFolder, `${name}.png`), contents);
    const url = `db://assets/shared/${name}.png`;
    f.localAssets.set(url, { url, ...asset });
    return f.localAssets.get(url);
}

test('icon instances share an IMAGE named after their main component and retain separate scene names', async (t) => {
    const f = fixture(t);
    const box = { x: 0, y: 0, width: 20, height: 10 };
    const icon = (id, name) => ({ id, name, type: 'INSTANCE', componentId: '10:1', absoluteBoundingBox: box,
        children: [{ id: `${id}:leaf`, name: 'main3_btn_enter_shangdian', type: 'RECTANGLE', absoluteBoundingBox: box,
            fills: [{ type: 'IMAGE', imageRef: 'shop-pixels' }] }] });
    const doc = parseDocument({ nodes: { '1:1': {
        components: { '10:1': { name: 'SharedShop', remote: true } },
        document: { id: '1:1', type: 'FRAME', name: 'Shop', absoluteBoundingBox: box, children: [
            icon('1:2', 'icon_crossarena_shop'), icon('1:3', 'icon_toolbar_shop'),
        ] },
    } } }, 'url', 'file', '1:1');
    const decisions = automaticDecisions(doc.roots);
    decisions.get('1:3').name = 'ToolbarShop';
    f.fillBytes.set('shop-pixels', bitmap(60));
    registerLocal(f, 'icon_crossarena_shop', { uuid: 'old-instance-name' });
    registerLocal(f, 'main3_btn_enter_shangdian', { uuid: 'leaf-name' });

    const { assets } = await f.runDocument(doc, decisions);
    assert.deepEqual(f.downloads, ['test-fill:shop-pixels']);
    assert.deepEqual(f.writes.map(({ url }) => url), [`db://assets/${DEFAULT_SETTINGS.assetFolder}/SharedShop.png`]);
    assert.equal(assets.get('1:2'), assets.get('1:3'));
    const plan = compileImportPlan(doc.roots, decisions);
    const scene = makeSpec(doc.roots[0], undefined, decisions, plan, doc.nodeById, assets, new Map(), true);
    assert.deepEqual(scene.children.map((node) => node.name), ['icon_crossarena_shop', 'ToolbarShop']);
    for (const child of scene.children) {
        assert.equal(child.planReason, 'prefix-merge');
        assert.equal(child.sprite.url, f.writes[0].url);
        assert.deepEqual(child.children, []);
    }
    assert.equal(doc.nodeById.get('1:3').name, 'icon_toolbar_shop');
});

test('a variant IMAGE reuses the clean local name and keeps the instance name in Cocos', async (t) => {
    const f = fixture(t);
    const name = 'main3_btn_enter_shangdian';
    const box = { x: 0, y: 0, width: 20, height: 10 };
    const doc = parseDocument({
        components: { shop: { name: `Property 1=${name}`, componentSetId: 'icons', remote: true } },
        document: { children: [{ id: 'frame', type: 'FRAME', name: 'Shop', absoluteBoundingBox: box, children: [
            { id: 'icon', type: 'INSTANCE', componentId: 'shop', name: 'icon_crossarena_shop', absoluteBoundingBox: box,
                children: [{ id: 'leaf', name, type: 'RECTANGLE', absoluteBoundingBox: box,
                    fills: [{ type: 'IMAGE', imageRef: 'shop-pixels' }] }] },
        ] }] },
    }, 'url', 'file');
    registerLocal(f, `Property 1=${name}`, { uuid: 'old-prefixed-name' });
    const clean = registerLocal(f, name, { uuid: 'original-shop' });
    const decisions = automaticDecisions(doc.roots);
    const { assets } = await f.runDocument(doc, decisions);
    assert.deepEqual(f.existing, [clean.url]);
    assert.deepEqual(f.downloads, []);
    assert.deepEqual(f.writes, []);
    const scene = makeSpec(doc.roots[0], undefined, decisions, compileImportPlan(doc.roots, decisions),
        doc.nodeById, assets, new Map(), true);
    assert.equal(scene.children[0].name, 'icon_crossarena_shop');
    assert.equal(scene.children[0].sprite.uuid, clean.uuid);
});

test('whole-layer variant values share a clean output and preserve literal equals signs in ordinary names', async (t) => {
    const f = fixture(t);
    const instance = (id, componentId, name) => ({ id, type: 'INSTANCE', componentId, name,
        absoluteBoundingBox: { x: 0, y: 0, width: 20, height: 10 } });
    const doc = parseDocument({
        components: { chest: { name: 'Property 1=img_boss_baoxiang2' }, original: { name: 'img_boss_baoxiang2' },
            empty: { name: 'Property 1=   ' }, plain: { name: 'score=100' } },
        document: { children: [
            instance('a', 'chest', 'BossChest'), instance('b', 'chest', 'ChestPreview'),
            instance('c', 'original', 'AnotherChest'), instance('d', 'empty', 'Fallback'), instance('e', 'plain', 'Score'),
        ] },
    }, 'url', 'file');
    for (const node of doc.roots) f.exportBytes.set(node.id, bitmap(70));
    const { assets } = await f.runDocument(doc);
    assert.deepEqual(f.writes.map(({ url }) => url.split('/').pop()).sort(),
        ['Fallback.png', 'img_boss_baoxiang2.png', 'score=100.png']);
    assert.equal(assets.get('a'), assets.get('b'));
    assert.equal(assets.get('a'), assets.get('c'));
    assert.equal(f.downloads.length, 3);
});

test('whole-layer PNGs group by main component name and fall back to the exact instance name', async (t) => {
    const f = fixture(t);
    const instance = (id, componentId, name) => ({ id, type: 'INSTANCE', componentId, name,
        absoluteBoundingBox: { x: 0, y: 0, width: 20, height: 10 } });
    const doc = parseDocument({
        components: { gold: { name: 'Gold' }, gem: { name: 'Gem' }, empty: { name: '   ' } },
        document: { children: [
            instance('a', 'gold', 'Reward'), instance('b', 'gem', 'Reward'), instance('c', 'gold', 'Balance'),
            instance('d', 'missing', 'Fallback'), instance('e', 'empty', 'NoName'),
        ] },
    }, 'url', 'file');
    for (const node of doc.roots) f.exportBytes.set(node.id, bitmap(70));
    const { assets } = await f.runDocument(doc);
    assert.equal(f.writes.length, 4);
    assert.equal(assets.get('a'), assets.get('c'));
    assert.deepEqual(doc.roots.map((node) => assets.get(node.id).url.split('/').pop()),
        ['Gold.png', 'Gem.png', 'Gold.png', 'Fallback.png', 'NoName.png']);
    assert.deepEqual(f.exports.flatMap((entry) => entry.ids).sort(), ['a', 'b', 'd', 'e']);
});

test('local and previously exported SpriteFrames match main component names before downloading', async (t) => {
    const f = fixture(t);
    const doc = parseDocument({
        components: { '2:1': { name: 'Icon/LocalShop' }, '2:2': { name: 'SavedShop' } },
        document: { children: [
            { id: '1:1', type: 'INSTANCE', componentId: '2:1', name: 'ShopA' },
            { id: '1:2', type: 'INSTANCE', componentId: '2:2', name: 'ShopB' },
        ] },
    }, 'url', 'file');
    registerLocal(f, 'LocalShop', { uuid: 'unrelated-basename' });
    const local = registerLocal(f, 'Icon_LocalShop', { uuid: 'local-shop' });
    const saved = { uuid: 'saved-shop', url: `db://assets/${DEFAULT_SETTINGS.assetFolder}/SavedShop.png` };
    writeFileSync(join(f.outputFolder, 'SavedShop.png'), bitmap(50));
    f.localAssets.set(saved.url, saved);
    const { assets } = await f.runDocument(doc);
    assert.equal(assets.get('1:1'), local);
    assert.equal(assets.get('1:2'), saved);
    assert.deepEqual(f.downloads, []);
    assert.deepEqual(f.writes, []);
});

test('preexisting same-name resource takes priority over different IMAGE leaf FILL/FIT configurations', async (t) => {
    const f = fixture(t);
    const wrapper = (id, mode) => parseNode({ id, name: 'Shared', type: 'INSTANCE',
        absoluteBoundingBox: { x: 0, y: 0, width: 20, height: 10 }, children: [
            { id: `${id}:leaf`, name: 'Leaf', type: 'RECTANGLE',
                absoluteBoundingBox: { x: 0, y: 0, width: 20, height: 10 },
                fills: [{ type: 'IMAGE', imageRef: 'same-leaf-ref', scaleMode: mode }] },
        ] });
    const a = wrapper('fill-wrapper', 'FILL'), b = wrapper('fit-wrapper', 'FIT');
    const asset = registerLocal(f, 'Shared', { uuid: 'original-wrapper-local', sliced: false });
    const result = await f.run([a, b]);
    assert.deepEqual(f.existing, [asset.url]);
    assert.equal(result.assets.get(a.id), asset);
    assert.equal(result.assets.get(b.id), asset);
    assert.equal(f.writes.length, 0);
    assert.equal(f.fillRequests(), 0);
    assert.deepEqual(f.exports, []);
    assert.deepEqual(f.downloads, []);
});

test('local IMAGE wrapper applies child opacity only to its own Sprite instance', async (t) => {
    const f = fixture(t);
    const source = imageNode('opacity-leaf');
    source.opacity = 0.5;
    const wrapper = parseNode({ id: 'opacity-wrapper', name: 'Shared', type: 'INSTANCE',
        absoluteBoundingBox: source.absoluteBoundingBox, children: [source] });
    const base = registerLocal(f, 'Shared', { uuid: 'shared-opacity-base', sliced: true });
    const result = await f.run([wrapper]);
    assert.equal(result.assets.get(wrapper.id).uuid, base.uuid);
    assert.deepEqual(result.assets.get(wrapper.id).tint, { r: 1, g: 1, b: 1, a: 0.5 });
    assert.equal(base.tint, undefined);
    assert.equal(f.writes.length, 0);
});

test('a non-prefix same-name local ancestor cannot absorb an independent slice inside a prefix resource', async (t) => {
    const f = fixture(t);
    const slice = parseNode({ id: 'protected-slice', name: 'common_slice_base', type: 'FRAME',
        absoluteBoundingBox: { x: 2, y: 1, width: 15, height: 6 },
        children: [0, 1, 2].map((index) => ({ id: `protected-slice:${index}`, name: `Rectangle ${index}`,
            type: 'RECTANGLE', absoluteBoundingBox: { x: 2 + index * 5, y: 1, width: 5, height: 6 },
            fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }] })),
    });
    const root = parseNode({ id: 'protected-parent', name: 'panel_local_ancestor', type: 'FRAME',
        absoluteBoundingBox: { x: 0, y: 0, width: 20, height: 10 },
        children: [{ id: 'protected-prefix', name: 'img_card', type: 'FRAME',
            absoluteBoundingBox: { x: 0, y: 0, width: 20, height: 10 }, children: [slice,
                { id: 'protected-label', name: 'txt_count', type: 'TEXT', characters: '12',
                    absoluteBoundingBox: { x: 10, y: 0, width: 8, height: 4 } }] }],
    });
    registerLocal(f, root.name, { uuid: 'unused-parent-frame', sliced: false });
    const asset = registerLocal(f, slice.name, { uuid: 'independent-slice-frame', sliced: true });
    const libraryPath = join(f.localFolder, `${slice.name}.png`);
    const libraryBefore = readFileSync(libraryPath);
    const decisions = automaticDecisions([root]);
    const result = await f.run([root], decisions);

    assert.equal(decisions.get(root.id).action, 'generate');
    assert.equal(decisions.get('protected-prefix').action, 'generate');
    assert.equal(result.assets.get(slice.id), asset, 'an explicitly designated local slice retains its original UUID and borders');
    assert.equal(result.assets.get(slice.id).sliced, true);
    assert.equal(result.assets.has(root.id), false);
    assert.deepEqual(f.existing, [asset.url]);
    assert.deepEqual(f.exports, []);
    assert.deepEqual(f.writes, []);
    assert.deepEqual(readFileSync(libraryPath), libraryBefore, 'the designated library retains its exact original pixels');
    assert.ok(f.notes.some((note) => note.action === 'fallback' && note.name === 'img_card' && /九宫/.test(note.reason)));
    assert.ok(!f.notes.some((note) => note.name === root.name && note.action === 'reused'));
});

test('a non-prefix same-name local ancestor cannot hide a prepared mask or report its unused resource', async (t) => {
    const f = fixture(t);
    const mask = maskedResource();
    const root = parseNode({ id: 'mask-parent', name: 'panel_mask_ancestor', type: 'FRAME',
        absoluteBoundingBox: { x: 0, y: 0, width: 20, height: 10 }, children: [mask] });
    registerLocal(f, root.name, { uuid: 'unused-mask-parent', sliced: false });
    const base = registerLocal(f, 'common_mask_base', { uuid: 'original-white-frame', sliced: true });
    const decisions = automaticDecisions([root]);
    const result = await f.run([root], decisions);

    assert.equal(decisions.get(root.id).action, 'generate');
    assert.equal(result.assets.size, 1);
    assert.equal(result.assets.get(mask.id).uuid, base.uuid);
    assert.deepEqual(result.assets.get(mask.id).tint, { r: 208 / 255, g: 157 / 255, b: 105 / 255, a: 1 });
    assert.deepEqual(f.bindings.map((binding) => binding.id), [mask.id]);
    assert.deepEqual(f.exports, []);
    assert.deepEqual(f.writes, []);
    assert.ok(f.notes.some((note) => note.action === 'tinted' && note.name === mask.name));
    assert.ok(f.notes.every((note) => note.name === mask.name), 'only the actual outer mask boundary is reported');
});

test('an explicit transform ancestor prepares no descendant resources, tint or merge decisions', async (t) => {
    const f = fixture(t);
    const mask = maskedResource('transform-mask');
    const root = parseNode({ id: 'transform-root', name: 'panel_update', type: 'FRAME',
        absoluteBoundingBox: { x: 0, y: 0, width: 20, height: 10 }, children: [
            { id: 'transform-icon', name: 'icon_badge', type: 'FRAME',
                absoluteBoundingBox: { x: 0, y: 0, width: 20, height: 10 },
                children: [imageNode('transform-image')] }, mask,
        ] });
    registerLocal(f, 'common_mask_base', { uuid: 'unused-transform-base', sliced: true });
    const decisions = automaticDecisions([root]);
    decisions.set(root.id, { action: 'transform', kind: 'node', nineSlice: false, explicit: true });
    const result = await f.run([root], decisions);

    assert.equal(result.assets.size, 0);
    assert.deepEqual(f.exports, []);
    assert.deepEqual(f.downloads, []);
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.existing, []);
    assert.deepEqual(f.bindings, []);
    assert.deepEqual(f.notes, []);
});

test('an external same-name white PNG cannot validate a different colored source asset for tint', async (t) => {
    const f = fixture(t);
    const mask = maskedResource('external-mask');
    const externalFolder = resolve(f.localFolder, '..', '..', 'external-library');
    mkdirSync(externalFolder);
    writeFileSync(join(externalFolder, 'common_mask_base.png'), bitmap(255, 255, 255));
    writeFileSync(join(f.localFolder, 'cached-colored.png'), bitmap(100, 80, 40));
    const coloredAsset = { uuid: 'mapped-colored-source', url: 'db://assets/shared/cached-colored.png', sliced: true };
    t.mock.method(AssetWriter.prototype, 'existingForSource', async (sourceKey, options) => {
        f.lookups.push({ sourceKey, options });
        return JSON.parse(sourceKey)[1] === `${mask.id}:mask` ? coloredAsset : null;
    });
    f.exportBytes.set(mask.id, bitmap(208, 157, 105));
    const result = await f.run([mask], automaticDecisions([mask]), { localResourceFolders: [externalFolder] });

    assert.equal(result.assets.get(mask.id).tint, undefined);
    assert.notEqual(result.assets.get(mask.id).uuid, coloredAsset.uuid);
    assert.deepEqual(f.bindings.map((binding) => binding.id), [mask.id]);
    assert.ok(f.notes.some((note) => note.action === 'fallback' && /底图含非白 RGB/.test(note.reason)));
    assert.ok(!f.notes.some((note) => note.action === 'tinted'));
    assert.equal(f.writes.length, 1, 'the correct complete mask composition is resolved instead');
});

for (const alias of [false, true]) {
    test(`preexisting same-name resource wins for different IMAGE references through ${alias ? 'space/underscore filename aliases' : 'a repeated Figma name'}`, async (t) => {
        const f = fixture(t);
        const a = imageNode('local-collision-A', true, alias ? 'Shared Asset' : 'Shared');
        const b = imageNode('local-collision-B', false, alias ? 'Shared_Asset' : 'Shared');
        const localName = alias ? 'Shared_Asset' : 'Shared';
        const local = registerLocal(f, localName, { uuid: 'original-local-candidate', sliced: false }, bitmap(70));
        const result = await f.run([a, b]);

        assert.deepEqual(f.existing, alias ? [local.url, local.url] : [local.url]);
        assert.equal(result.assets.get(a.id), local);
        assert.equal(result.assets.get(b.id), local);
        assert.equal(f.exports.length, 0);
        assert.equal(f.fillRequests(), 0);
        assert.equal(f.downloads.length, 0);
        assert.equal(f.writes.length, 0);
        assert.ok(f.bindings.every((binding) => binding.source === 'local'));
        assert.ok(!f.notes.some((note) => /同一本地文件/.test(note.reason)));
    });
}

test('identical IMAGE reference and geometry retain declared local name reuse across visibility changes', async (t) => {
    const f = fixture(t);
    const a = imageNode('equivalent-A', true);
    const b = imageNode('equivalent-B', false);
    b.fills[0].imageRef = a.fills[0].imageRef;
    const local = registerLocal(f, 'Shared', { uuid: 'compatible-local-frame', sliced: true }, bitmap(90));
    const result = await f.run([a, b]);

    assert.equal(result.assets.get(a.id), local);
    assert.equal(result.assets.get(b.id), local);
    assert.deepEqual(f.existing, [local.url]);
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.exports, []);
    assert.equal(f.fillRequests(), 0);
    assert.deepEqual(f.downloads, []);
    assert.equal(f.notes.filter((note) => note.action === 'reused').length, 2);
    assert.ok(!f.notes.some((note) => /同一本地文件/.test(note.reason)));
});

test('preexisting same-name SpriteFrame retains its UUID for different IMAGE target geometry', async (t) => {
    const f = fixture(t);
    const a = imageNode('geometry-A');
    const b = imageNode('geometry-B');
    b.fills[0].imageRef = a.fills[0].imageRef;
    b.absoluteBoundingBox.width = 10;
    const local = registerLocal(f, 'Shared', { uuid: 'existing-geometry-frame', sliced: false });
    const result = await f.run([a, b]);

    assert.deepEqual(f.existing, [local.url]);
    assert.equal(f.fillRequests(), 0);
    assert.equal(f.downloads.length, 0);
    assert.equal(f.writes.length, 0);
    assert.equal(result.assets.get(a.id), local);
    assert.equal(result.assets.get(b.id), local);
    assert.ok(!f.notes.some((note) => /同一本地文件/.test(note.reason)));
});

test('whole-node PNG and raw IMAGE share the first same-name resource without downloading the second source', async (t) => {
    const f = fixture(t);
    const rendered = imageNode('mixed-render');
    rendered.effects = [{ type: 'DROP_SHADOW', visible: true }];
    const raw = imageNode('mixed-raw', false);
    f.exportBytes.set(rendered.id, bitmap(30));
    f.fillBytes.set(raw.fills[0].imageRef, bitmap(220));
    t.mock.method(AssetWriter.prototype, 'write', async (url, contents, borders) => {
        const asset = await f.writeAsset(url, contents, borders);
        const path = join(f.outputFolder, url.split('/').pop());
        writeFileSync(path, contents);
        f.localAssets.set(url, asset);
        return asset;
    });
    const result = await f.run([rendered, raw]);

    assert.deepEqual(f.exports.flatMap((entry) => entry.ids), [rendered.id]);
    assert.equal(f.fillRequests(), 0);
    assert.equal(f.downloads.length, 1);
    assert.deepEqual(f.existing, []);
    assert.equal(f.writes.length, 1);
    assert.equal(result.assets.get(rendered.id), result.assets.get(raw.id));
});

for (const plain of [false, true]) {
    test(`a preimport output resource keeps its original UUID for ${plain ? 'plain raw IMAGE' : 'whole-node PNG'} without network`, async (t) => {
        const f = fixture(t);
        const node = imageNode(`preexisting-${plain}`);
        if (!plain) node.effects = [{ type: 'DROP_SHADOW', visible: true }];
        const asset = { uuid: 'preexisting-output-frame', url: `db://assets/${DEFAULT_SETTINGS.assetFolder}/Shared.png`, sliced: true };
        writeFileSync(join(f.outputFolder, 'Shared.png'), bitmap(90));
        f.localAssets.set(asset.url, asset);
        const result = await f.run([node]);

        assert.equal(result.assets.get(node.id), asset);
        assert.deepEqual(f.existing, [asset.url]);
        assert.equal(f.writes.length, 0);
        assert.deepEqual(f.exports, []);
        assert.deepEqual(f.downloads, []);
        assert.equal(f.fillRequests(), 0);
        assert.equal(f.bindings[0].source, 'existing');
    });
}

for (const plain of [false, true]) {
    test(`same-name output wins without consulting legacy source variants (raw IMAGE: ${plain})`, async (t) => {
        const f = fixture(t);
        const a = imageNode('history-A'), b = imageNode('history-B');
        if (!plain) {
            a.effects = [{ type: 'DROP_SHADOW', visible: true }];
            b.effects = [{ type: 'DROP_SHADOW', visible: true }];
        }
        const asset = { uuid: 'original-output-frame', url: `db://assets/${DEFAULT_SETTINGS.assetFolder}/Shared.png`, sliced: true };
        writeFileSync(join(f.outputFolder, 'Shared.png'), bitmap(90));
        f.localAssets.set(asset.url, asset);
        t.mock.method(AssetWriter.prototype, 'existingForSource', async () => assert.fail('name reuse must not inspect legacy source variants'));
        const result = await f.run([a, b]);
        assert.equal(result.assets.get(a.id), asset);
        assert.equal(result.assets.get(b.id), asset);
        assert.equal(f.writes.length, 0);
        assert.deepEqual(f.exports, []);
        assert.deepEqual(f.downloads, []);
    });
}

for (const refresh of [false, true]) {
    test(`same-name IMAGE downloads and writes once while keeping each instance opacity (refresh: ${refresh})`, async (t) => {
        const f = fixture(t);
        const wrapper = (id, opacity, width, visible) => parseNode({ id, name: 'Shared', type: 'INSTANCE', visible,
            absoluteBoundingBox: { x: 0, y: 0, width, height: 10 }, children: [{
                id: `${id}:leaf`, name: 'Leaf', type: 'RECTANGLE', opacity,
                absoluteBoundingBox: { x: 0, y: 0, width, height: 10 },
                fills: [{ type: 'IMAGE', imageRef: 'shared-image-ref', scaleMode: 'FILL' }],
            }] });
        const a = wrapper('same-A', 0.25, 20, true), b = wrapper('same-B', 0.75, 10, false);
        f.fillBytes.set('shared-image-ref', bitmap(120));
        const result = await f.run([a, b], renderDecisions([a, b]), { refreshAssets: refresh });
        assert.equal(f.fillRequests(), 1);
        assert.equal(f.downloads.length, 1);
        assert.equal(f.writes.length, 1);
        assert.deepEqual(f.lookups, []);
        assert.equal(result.assets.get(a.id).uuid, result.assets.get(b.id).uuid);
        assert.equal(result.assets.get(a.id).tint.a, 0.25);
        assert.equal(result.assets.get(b.id).tint.a, 0.75);
    });
}
