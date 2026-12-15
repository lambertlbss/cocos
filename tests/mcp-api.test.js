'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { FigmaImporterMcpApi } = require('../dist/mcp-api');
const { COMMON_LIST_PREFABS } = require('../dist/common-list');

function treeNode(value) {
    return {
        id: value.id,
        name: value.name,
        type: value.type ?? 'FRAME',
        visible: value.visible !== false,
        width: value.width ?? 100,
        height: value.height ?? 40,
        action: value.action ?? 'generate',
        kind: value.kind ?? 'node',
        patchCandidate: value.patchCandidate === true,
        children: value.children ?? [],
        ...(value.reason ? { reason: value.reason } : {}),
        ...(value.warning ? { warning: value.warning } : {}),
    };
}

function fixtureDocument(sourceUrl = 'https://www.figma.com/design/file-a?node-id=root') {
    const button = treeNode({
        id: 'btn',
        name: 'Close Button',
        kind: 'button',
        patchCandidate: true,
        warning: '按钮背景需要确认。',
    });
    const title = treeNode({
        id: 'title',
        name: 'Title Text',
        type: 'TEXT',
        kind: 'label',
    });
    const panel = treeNode({
        id: 'panel',
        name: 'Panel Controls',
        children: [button, title],
    });
    const decoration = treeNode({
        id: 'decoration',
        name: 'Decor Rectangle',
        type: 'RECTANGLE',
        action: 'render',
        kind: 'sprite',
    });
    const root = treeNode({
        id: 'root',
        name: 'Popup Original',
        width: 640,
        height: 1136,
        reason: 'root-structure',
        children: [panel, decoration],
    });
    return {
        fileKey: 'file-a',
        fileName: 'Popup',
        sourceUrl,
        tree: [root],
        fonts: ['Game Font'],
        nodeOverrides: [{
            id: 'btn',
            action: 'ignore',
            kind: 'sprite',
            nineSlice: true,
            explicit: true,
            name: 'btn_old',
        }, {
            id: 'decoration',
            action: 'generate',
            kind: 'node',
            nineSlice: false,
            explicit: false,
            name: 'img_decor',
        }],
    };
}

function defaultSettings(sourceUrl) {
    return {
        sourceUrl,
        assetFolder: 'figma-importer',
        prefabFolder: 'figma-prefabs',
        localResourceFolders: [],
        localResourceFolder: '',
        scale: 1,
        updateExisting: true,
        refreshAssets: false,
        autoSave: false,
        fontMap: {},
    };
}

function createHostFixture() {
    let revision = 0;
    let document = fixtureDocument();
    let settings = defaultSettings(document.sourceUrl);
    let busy = false;
    let tokenConfigured = true;
    const saveCalls = [];
    const importCalls = [];
    const cancelCalls = [];
    let importHandler = async () => ({
        created: 1,
        updated: 0,
        nodeMap: Object.fromEntries(Array.from({ length: 20_000 }, (_, index) => [`node-${index}`, `uuid-${index}`])),
    });
    let cancelHandler = () => {};

    const host = {
        projectPath: 'C:\\projects\\game',
        creatorVersion: '3.8.7',
        getDocumentRevision() {
            return revision;
        },
        isImportBusy() {
            return busy;
        },
        async getState() {
            return {
                version: '1.0.45',
                vault: {
                    hasToken: tokenConfigured,
                    persistent: true,
                    backend: 'test',
                },
                settings,
                document,
            };
        },
        async fetchDocument(sourceUrl) {
            revision += 1;
            document = fixtureDocument(sourceUrl);
            settings = { ...settings, sourceUrl };
            return document;
        },
        async getPreview(nodeId) {
            return { url: `https://example.test/${nodeId}.png` };
        },
        async saveSettings(value) {
            settings = value;
            return settings;
        },
        async saveNodeOverrides(fileKey, overrides, scopeIds) {
            const savedValues = overrides.map((item) => ({ ...item }));
            const savedScope = [...scopeIds];
            saveCalls.push({ fileKey, overrides: savedValues, scopeIds: savedScope });

            const next = new Map(document.nodeOverrides.map((item) => [item.id, { ...item }]));
            for (const id of savedScope) next.delete(id);
            for (const item of savedValues) next.set(item.id, { ...item });
            document = { ...document, nodeOverrides: [...next.values()] };
            return savedValues;
        },
        async importSelection(request, operationId) {
            importCalls.push({ request, operationId });
            busy = true;
            try {
                return await importHandler(request, operationId);
            } finally {
                busy = false;
            }
        },
        cancelImport(operationId) {
            cancelCalls.push(operationId);
            if (!busy) return false;
            cancelHandler(operationId);
            return true;
        },
    };

    return {
        api: new FigmaImporterMcpApi(host),
        host,
        saveCalls,
        importCalls,
        cancelCalls,
        setBusy(value) {
            busy = value;
        },
        setTokenConfigured(value) {
            tokenConfigured = value;
        },
        mutateOverrides(value) {
            document = { ...document, nodeOverrides: value.map((item) => ({ ...item })) };
        },
        mutateTree(value) {
            document = { ...document, tree: value };
        },
        setImportHandler(value) {
            importHandler = value;
        },
        setCancelHandler(value) {
            cancelHandler = value;
        },
    };
}

async function fetchSession(api, suffix = 'one') {
    const result = await api.invoke('fetchDocument', {
        sourceUrl: `https://www.figma.com/design/file-a?node-id=root&view=${suffix}`,
    });
    assert.equal(typeof result.documentSessionId, 'string');
    assert.ok(result.documentSessionId.length > 10);
    return result.documentSessionId;
}

async function rejectsWithCode(operation, code) {
    await assert.rejects(operation, (error) => {
        assert.equal(error?.code, code);
        return true;
    });
}

test('empty is opt-in, skips descendants and preserves their preferences when switched back', async () => {
    const { api, importCalls } = createHostFixture();
    const documentSessionId = await fetchSession(api);
    const list = async () => (await api.invoke('listNodes', { documentSessionId })).nodes;
    assert.equal((await list()).some(node => node.action === 'empty'), false);
    await api.invoke('updateNodes', { documentSessionId, updates: [
        { nodeId: 'panel', action: 'empty', name: 'Slot' },
        { nodeId: 'btn', action: 'empty' },
    ] });
    const nodes = await list();
    const slot = nodes.find(node => node.nodeId === 'panel');
    assert.equal(slot.cocosName, 'Slot');
    assert.equal(slot.action, 'empty');
    assert.equal(slot.reason, 'empty-node');
    for (const child of nodes.filter(node => node.parentNodeId === 'panel')) {
        assert.equal(child.suppressed, true);
        assert.equal(child.action, 'ignore');
    }
    await api.invoke('importDocument', { documentSessionId, operationId: 'empty-import', confirm: true });
    const sent = importCalls[0].request.overrides;
    assert.equal(sent.find(node => node.id === 'panel').action, 'empty');
    assert.equal(sent.find(node => node.id === 'title').action, 'ignore');
    await api.invoke('updateNodes', { documentSessionId, updates: [{ nodeId: 'panel', action: 'generate' }] });
    const restored = await list();
    const button = restored.find(node => node.nodeId === 'btn');
    assert.equal(button.preferredAction, 'empty');
    assert.equal(button.action, 'empty');
    assert.equal(button.kind, 'node');
    assert.equal(button.nineSlice, false);
    assert.equal(button.warning, undefined);
    assert.equal(restored.find(node => node.nodeId === 'title').action, 'generate');
});

test('CommonList selections are atomic catalog-backed references with suppressed descendants', async () => {
    const { api, saveCalls, importCalls } = createHostFixture();
    const documentSessionId = await fetchSession(api);
    const commonListPrefab = COMMON_LIST_PREFABS[0].url;
    const selected = await api.invoke('updateNodes', {
        documentSessionId, updates: [{ nodeId: 'panel', commonListPrefab }],
    });
    assert.deepEqual(selected.updated, [{ id: 'panel', action: 'generate', kind: 'commonList',
        nineSlice: false, explicit: true, commonListPrefab }]);
    assert.equal(saveCalls.length, 1);
    const listed = await api.invoke('listNodes', { documentSessionId, limit: 200 });
    const panel = listed.nodes.find(node => node.nodeId === 'panel');
    assert.equal(panel.kind, 'commonList');
    assert.equal(panel.commonListPrefab, commonListPrefab);
    assert.equal(panel.action, 'generate');
    for (const nodeId of ['btn', 'title']) {
        const child = listed.nodes.find(node => node.nodeId === nodeId);
        assert.equal(child.action, 'ignore');
        assert.equal(child.suppressed, true);
    }
    const filtered = await api.invoke('listNodes', { documentSessionId, kinds: ['commonList'] });
    assert.deepEqual(filtered.nodes.map(node => node.nodeId), ['panel']);
    await api.invoke('importDocument', { documentSessionId, operationId: 'common-list-import', confirm: true });
    const overrides = importCalls[0].request.overrides;
    assert.equal(overrides.find(node => node.id === 'panel').commonListPrefab, commonListPrefab);
    assert.equal(overrides.find(node => node.id === 'title').action, 'ignore');
});

test('CommonList replaces slicing, supports ignore and renaming, and clears on a kind change', async () => {
    const { api } = createHostFixture();
    const documentSessionId = await fetchSession(api);
    const commonListPrefab = COMMON_LIST_PREFABS[1].url;
    await api.invoke('updateNodes', { documentSessionId, updates: [{ nodeId: 'btn', commonListPrefab }] });
    let listed = await api.invoke('listNodes', { documentSessionId });
    let selected = listed.nodes.find(node => node.nodeId === 'btn');
    assert.equal(selected.action, 'generate');
    assert.equal(selected.kind, 'commonList');
    assert.equal(selected.nineSlice, false);
    assert.equal(selected.patchCandidate, false);
    await api.invoke('updateNodes', { documentSessionId, updates: [{ nodeId: 'btn', action: 'ignore' }] });
    listed = await api.invoke('listNodes', { documentSessionId });
    selected = listed.nodes.find(node => node.nodeId === 'btn');
    assert.equal(selected.action, 'ignore');
    assert.equal(selected.commonListPrefab, commonListPrefab);
    await api.invoke('renameNodes', { documentSessionId, renames: [{ nodeId: 'btn', name: 'List Button' }] });
    const restored = await api.invoke('updateNodes', {
        documentSessionId, updates: [{ nodeId: 'btn', action: 'generate', kind: 'commonList' }],
    });
    assert.equal(restored.updated[0].commonListPrefab, commonListPrefab);
    assert.equal(restored.updated[0].name, 'List Button');
    const changed = await api.invoke('updateNodes', { documentSessionId, updates: [{ nodeId: 'btn', kind: 'node' }] });
    assert.equal(changed.updated[0].kind, 'node');
    assert.equal(changed.updated[0].commonListPrefab, undefined);
});

test('CommonList rejects incomplete, conflicting and non-catalog selections before saving a batch', async () => {
    const { api, saveCalls } = createHostFixture();
    const documentSessionId = await fetchSession(api);
    const commonListPrefab = COMMON_LIST_PREFABS[0].url;
    for (const update of [
        { kind: 'commonList' },
        { commonListPrefab: commonListPrefab.replace('.prefab', '.prefab/../Other.prefab') },
        { commonListPrefab: commonListPrefab.toUpperCase() },
        { commonListPrefab: null },
        { kind: 'commonList', action: 'render' },
        { commonListPrefab, nineSlice: true },
    ]) {
        await rejectsWithCode(api.invoke('updateNodes', { documentSessionId,
            updates: [{ nodeId: 'title', kind: 'label' }, { nodeId: 'panel', ...update }],
        }), 'INVALID_REQUEST');
        assert.equal(saveCalls.length, 0);
    }
});

test('explicit actions bypass a remembered CommonList and generate restores it without erasing PNG type changes', async () => {
    const { api, importCalls } = createHostFixture();
    const documentSessionId = await fetchSession(api);
    const commonListPrefab = COMMON_LIST_PREFABS[0].url;
    for (const action of ['render', 'transform', 'ignore']) {
        const result = await api.invoke('updateNodes', {
            documentSessionId, updates: [{ nodeId: 'panel', commonListPrefab, action }],
        });
        assert.equal(result.updated[0].action, action, 'an explicit action outranks selecting a Prefab');
        assert.equal(result.updated[0].commonListPrefab, commonListPrefab);
        const listed = await api.invoke('listNodes', { documentSessionId });
        const panel = listed.nodes.find(node => node.nodeId === 'panel');
        assert.equal(panel.action, action);
        assert.equal(panel.kind, action === 'render' ? 'sprite' : 'node');
        assert.equal(panel.commonListPrefab, commonListPrefab);
        await api.invoke('importDocument', {
            documentSessionId, operationId: `common-list-bypass-${action}`, confirm: true,
        });
        const sent = importCalls.at(-1).request.overrides.find(node => node.id === 'panel');
        assert.equal(sent.action, action);
        assert.equal(sent.commonListPrefab, commonListPrefab);
    }
    const button = await api.invoke('updateNodes', {
        documentSessionId, updates: [{ nodeId: 'panel', action: 'render', kind: 'button' }],
    });
    assert.equal(button.updated[0].commonListPrefab, commonListPrefab);
    const png = await api.invoke('listNodes', { documentSessionId });
    assert.equal(png.nodes.find(node => node.nodeId === 'panel').kind, 'button');
    const restored = await api.invoke('updateNodes', {
        documentSessionId, updates: [{ nodeId: 'panel', action: 'generate' }],
    });
    assert.equal(restored.updated[0].kind, 'commonList');
    assert.equal(restored.updated[0].commonListPrefab, commonListPrefab);
    const generatedButton = await api.invoke('updateNodes', {
        documentSessionId, updates: [{ nodeId: 'panel', action: 'generate', kind: 'button' }],
    });
    assert.equal(generatedButton.updated[0].kind, 'button');
    assert.equal(generatedButton.updated[0].commonListPrefab, undefined);
    const dormant = await api.invoke('updateNodes', {
        documentSessionId, updates: [{ nodeId: 'panel', action: 'render', kind: 'button',
            commonListPrefab: COMMON_LIST_PREFABS[1].url }],
    });
    assert.equal(dormant.updated[0].action, 'render');
    assert.equal(dormant.updated[0].kind, 'button');
    assert.equal(dormant.updated[0].commonListPrefab, COMMON_LIST_PREFABS[1].url);
});

test('a dormant CommonList retains its explicit PNG strategy instead of projecting a List boundary', async () => {
    const { api, mutateTree, mutateOverrides, importCalls } = createHostFixture();
    const documentSessionId = await fetchSession(api);
    const list = treeNode({ id: 'list', name: 'List', children: [treeNode({ id: 'leaf', name: 'Leaf' })] });
    const outer = { ...treeNode({ id: 'outer', name: 'img_wrapper', action: 'render',
        reason: 'prefix-merge', children: [list] }), renderSubtree: true };
    mutateTree([treeNode({ id: 'root', name: 'Root', children: [outer] })]);
    mutateOverrides([{ id: 'list', action: 'render', kind: 'commonList', nineSlice: false, explicit: true,
        commonListPrefab: COMMON_LIST_PREFABS[0].url }]);
    const listed = await api.invoke('listNodes', { documentSessionId });
    const nodes = new Map(listed.nodes.map(node => [node.nodeId, node]));
    // A deliberate child strategy still protects the prefix boundary; it never
    // becomes an active List or forces a reference-generated ancestor.
    assert.equal(nodes.get('list').preferredAction, 'render');
    assert.notEqual(nodes.get('list').kind, 'commonList');
    assert.equal(Boolean(nodes.get('outer').warning?.includes('公共 List')), false);
    await api.invoke('importDocument', { documentSessionId, operationId: 'common-list-dormant-ancestor', confirm: true });
    const sent = importCalls[0].request.overrides.find(node => node.id === 'list');
    assert.equal(sent.action, 'render');
});

test('CommonList changes invalidate pagination and import fingerprints even after an external profile edit', async () => {
    const { api, mutateOverrides } = createHostFixture();
    const documentSessionId = await fetchSession(api);
    const override = { id: 'panel', action: 'generate', kind: 'commonList', nineSlice: false,
        explicit: true, commonListPrefab: COMMON_LIST_PREFABS[0].url };
    mutateOverrides([override]);
    const firstPage = await api.invoke('listNodes', { documentSessionId, limit: 1 });
    await api.invoke('importDocument', { documentSessionId, operationId: 'common-list-fingerprint', confirm: true });
    mutateOverrides([{ ...override, commonListPrefab: COMMON_LIST_PREFABS[1].url }]);
    await rejectsWithCode(api.invoke('listNodes', { documentSessionId, limit: 1, cursor: firstPage.nextCursor }), 'INVALID_CURSOR');
    await rejectsWithCode(api.invoke('importDocument', {
        documentSessionId, operationId: 'common-list-fingerprint', confirm: true,
    }), 'OPERATION_ID_CONFLICT');
});

test('CommonList preview cancels automatic ancestor raster and fold boundaries while explicit raster remains terminal', async () => {
    for (const explicit of [false, true]) {
        const { api, mutateTree, mutateOverrides, importCalls } = createHostFixture();
        const documentSessionId = await fetchSession(api);
        const leaf = treeNode({ id: 'leaf', name: 'title', type: 'TEXT', kind: 'label' });
        const list = treeNode({ id: 'list', name: 'List', children: [leaf] });
        const outer = { ...treeNode({ id: 'outer', name: 'img_wrapper', action: 'render',
            reason: 'prefix-merge', children: [list] }), renderSubtree: true,
            fold: 'single-image', absorbedNodeIds: ['list', 'leaf'] };
        mutateTree([treeNode({ id: 'root', name: 'Root', children: [outer] })]);
        mutateOverrides([
            { id: 'list', action: 'generate', kind: 'commonList', nineSlice: false, explicit: true,
                commonListPrefab: COMMON_LIST_PREFABS[0].url },
            ...(explicit ? [{ id: 'outer', action: 'render', kind: 'sprite', nineSlice: false, explicit: true }] : []),
        ]);
        const listed = await api.invoke('listNodes', { documentSessionId });
        const nodes = new Map(listed.nodes.map(node => [node.nodeId, node]));
        assert.equal(nodes.get('outer').action, explicit ? 'render' : 'generate');
        assert.equal(nodes.get('list').suppressed, explicit);
        assert.equal(nodes.get('list').action, explicit ? 'ignore' : 'generate');
        assert.equal(nodes.get('leaf').suppressed, true);
        if (!explicit) assert.equal(nodes.get('outer').fold, undefined);
        await api.invoke('importDocument', { documentSessionId,
            operationId: `common-list-ancestor-${explicit}`, confirm: true });
        assert.equal(importCalls[0].request.overrides.find(node => node.id === 'list').action,
            explicit ? 'ignore' : 'generate');
    }
});

test('document sessions bind stable pagination cursors and invalidate old sessions', async () => {
    const { api } = createHostFixture();
    const firstSession = await fetchSession(api, 'first');

    const firstPage = await api.invoke('listNodes', {
        documentSessionId: firstSession,
        limit: 2,
    });
    assert.deepEqual(firstPage.nodes.map((item) => item.nodeId), ['root', 'panel']);
    assert.equal(firstPage.totalCount, 5);
    assert.equal(firstPage.hasMore, true);
    assert.equal(typeof firstPage.nextCursor, 'string');

    const secondPage = await api.invoke('listNodes', {
        documentSessionId: firstSession,
        limit: 2,
        cursor: firstPage.nextCursor,
    });
    assert.deepEqual(secondPage.nodes.map((item) => item.nodeId), ['btn', 'title']);
    assert.equal(secondPage.hasMore, true);

    await rejectsWithCode(api.invoke('listNodes', {
        documentSessionId: firstSession,
        search: 'panel',
        limit: 2,
        cursor: firstPage.nextCursor,
    }), 'INVALID_CURSOR');

    const scoped = await api.invoke('listNodes', {
        documentSessionId: firstSession,
        rootNodeId: 'panel',
        depth: 1,
        limit: 10,
    });
    assert.deepEqual(scoped.nodes.map((item) => [item.nodeId, item.depth]), [
        ['panel', 0],
        ['btn', 1],
        ['title', 1],
    ]);
    const ignoredNineSlice = scoped.nodes.find((item) => item.nodeId === 'btn');
    assert.equal(ignoredNineSlice.preferredAction, 'ignore');
    assert.equal(ignoredNineSlice.action, 'ignore', 'Figma slicing does not cancel an explicit ignore');
    assert.equal(ignoredNineSlice.nineSlice, true);

    const renamedSearch = await api.invoke('listNodes', {
        documentSessionId: firstSession,
        search: 'btn_old',
        limit: 10,
    });
    assert.deepEqual(renamedSearch.nodes.map((item) => item.nodeId), ['btn']);

    const secondSession = await fetchSession(api, 'second');
    assert.notEqual(secondSession, firstSession);
    await rejectsWithCode(api.invoke('listNodes', {
        documentSessionId: firstSession,
        limit: 2,
        cursor: firstPage.nextCursor,
    }), 'STALE_DOCUMENT_SESSION');
});

test('renaming invalidates old cursors and preserves every existing strategy field', async () => {
    const { api, saveCalls } = createHostFixture();
    const sessionId = await fetchSession(api);
    const page = await api.invoke('listNodes', {
        documentSessionId: sessionId,
        limit: 2,
    });

    const result = await api.invoke('renameNodes', {
        documentSessionId: sessionId,
        renames: [
            { nodeId: 'btn', name: '  btn/close\nprimary  ' },
            { nodeId: 'title', name: 'txt_title' },
        ],
    });

    assert.deepEqual(result.updated.map((item) => [item.nodeId, item.cocosName]), [
        ['btn', 'btn close primary'],
        ['title', 'txt_title'],
    ]);
    assert.equal(saveCalls.length, 1);
    assert.equal(saveCalls[0].fileKey, 'file-a');
    assert.deepEqual(saveCalls[0].scopeIds, ['btn', 'title']);
    assert.deepEqual(saveCalls[0].overrides, [
        {
            id: 'btn',
            action: 'ignore',
            kind: 'sprite',
            nineSlice: true,
            explicit: true,
            name: 'btn close primary',
        },
        {
            id: 'title',
            action: 'generate',
            kind: 'label',
            nineSlice: false,
            explicit: false,
            name: 'txt_title',
        },
    ]);

    await rejectsWithCode(api.invoke('listNodes', {
        documentSessionId: sessionId,
        cursor: page.nextCursor,
        limit: 2,
    }), 'INVALID_CURSOR');

    const current = await api.invoke('listNodes', {
        documentSessionId: sessionId,
        search: 'txt_title',
        limit: 10,
    });
    assert.equal(current.nodes[0].figmaName, 'Title Text');
    assert.equal(current.nodes[0].cocosName, 'txt_title');
    assert.equal(current.nodes[0].explicit, false);
});

test('out-of-band panel override writes invalidate MCP pagination cursors', async () => {
    const fixture = createHostFixture();
    const sessionId = await fetchSession(fixture.api);
    const firstPage = await fixture.api.invoke('listNodes', {
        documentSessionId: sessionId,
        limit: 2,
    });
    fixture.mutateOverrides([{
        id: 'title',
        action: 'render',
        kind: 'sprite',
        nineSlice: false,
        explicit: true,
    }]);
    await rejectsWithCode(fixture.api.invoke('listNodes', {
        documentSessionId: sessionId,
        limit: 2,
        cursor: firstPage.nextCursor,
    }), 'INVALID_CURSOR');
});

test('fetch rejects missing tokens and non-Figma URLs before invoking the host', async () => {
    const fixture = createHostFixture();
    fixture.setTokenConfigured(false);
    await rejectsWithCode(fixture.api.invoke('fetchDocument', {
        sourceUrl: 'https://www.figma.com/design/file-a',
    }), 'TOKEN_NOT_CONFIGURED');

    fixture.setTokenConfigured(true);
    await rejectsWithCode(fixture.api.invoke('fetchDocument', {
        sourceUrl: 'https://example.test/design/file-a',
    }), 'INVALID_FIGMA_SOURCE');
});

test('root renames require explicit confirmation before any profile write', async () => {
    const { api, saveCalls } = createHostFixture();
    const sessionId = await fetchSession(api);

    await rejectsWithCode(api.invoke('renameNodes', {
        documentSessionId: sessionId,
        renames: [{ nodeId: 'root', name: 'PopupRenamed' }],
    }), 'ROOT_RENAME_REQUIRES_CONFIRMATION');
    assert.equal(saveCalls.length, 0);

    const confirmed = await api.invoke('renameNodes', {
        documentSessionId: sessionId,
        allowRootRename: true,
        renames: [{ nodeId: 'root', name: 'PopupRenamed' }],
    });
    assert.equal(saveCalls.length, 1);
    assert.deepEqual(saveCalls[0].overrides, [{
        id: 'root',
        action: 'generate',
        kind: 'node',
        nineSlice: false,
        explicit: false,
        name: 'PopupRenamed',
    }]);
    assert.match(confirmed.updated[0].warning, /Prefab/);
});

test('imports recompute name-only defaults, return a bounded summary, and deduplicate operation ids', async () => {
    const { api, importCalls } = createHostFixture();
    const sessionId = await fetchSession(api);
    const input = {
        documentSessionId: sessionId,
        operationId: 'import-op-0001',
        confirm: true,
    };

    const first = await api.invoke('importDocument', input);
    assert.equal(importCalls.length, 1);
    assert.equal(importCalls[0].operationId, 'import-op-0001');
    const decoration = importCalls[0].request.overrides.find((item) => item.id === 'decoration');
    assert.deepEqual(decoration, {
        id: 'decoration',
        action: 'render',
        kind: 'sprite',
        nineSlice: false,
        explicit: false,
        name: 'img_decor',
    });
    assert.deepEqual(first, {
        operationId: 'import-op-0001',
        result: { completed: true, created: 1, updated: 0 },
    });
    assert.equal(JSON.stringify(first).includes('nodeMap'), false);

    const repeated = await api.invoke('importDocument', input);
    assert.deepEqual(repeated, first);
    assert.equal(importCalls.length, 1);

    await api.invoke('renameNodes', {
        documentSessionId: sessionId,
        renames: [{ nodeId: 'title', name: 'txt_changed_after_import' }],
    });
    await rejectsWithCode(api.invoke('importDocument', input), 'OPERATION_ID_CONFLICT');
    assert.equal(importCalls.length, 1);
});

test('hidden-layer settings default to enabled for legacy profiles and accept only boolean patches', async () => {
    const { api } = createHostFixture();
    const sessionId = await fetchSession(api);
    assert.equal((await api.invoke('getStatus', {})).settings.importHiddenLayers, true);
    for (const value of ['false', 0, null]) {
        await rejectsWithCode(api.invoke('updateSettings', {
            documentSessionId: sessionId, settings: { importHiddenLayers: value },
        }), 'INVALID_SETTINGS');
    }
    const saved = await api.invoke('updateSettings', {
        documentSessionId: sessionId, settings: { importHiddenLayers: false },
    });
    assert.equal(saved.importHiddenLayers, false);
    assert.equal((await api.invoke('getStatus', {})).settings.importHiddenLayers, false);
});

test('hidden filtering controls listed effective actions and import parameters without hiding source-tree rows', async () => {
    const { api, host, importCalls } = createHostFixture();
    const sessionId = await fetchSession(api);
    const state = await host.getState();
    state.document.tree[0].children[0].visible = false;
    const original = await api.invoke('listNodes', { documentSessionId: sessionId });
    assert.equal(original.nodes.find((item) => item.nodeId === 'title').action, 'generate');
    await api.invoke('updateNodes', {
        documentSessionId: sessionId, updates: [{ nodeId: 'title', action: 'generate' }],
    });
    // Import's inline settings must affect both its projected fingerprint and
    // the final overrides sent to the host, including explicitly enabled children.
    await api.invoke('importDocument', {
        documentSessionId: sessionId, operationId: 'hidden-inline-settings', confirm: true,
        settings: { importHiddenLayers: false },
    });
    assert.equal(importCalls.length, 1);
    assert.equal(importCalls[0].request.settings.importHiddenLayers, false);
    for (const id of ['panel', 'btn', 'title']) {
        assert.equal(importCalls[0].request.overrides.find((item) => item.id === id).action, 'ignore');
    }
    const listed = await api.invoke('listNodes', { documentSessionId: sessionId });
    assert.equal(listed.totalCount, 5, 'MCP counts retain their source-tree meaning');
    assert.equal((await api.invoke('getStatus', {})).document.nodeCount, 5);
    assert.equal(listed.nodes.find((item) => item.nodeId === 'title').action, 'ignore');
    assert.equal(listed.nodes.find((item) => item.nodeId === 'title').suppressed, true);
    const ignored = await api.invoke('listNodes', { documentSessionId: sessionId, actions: ['ignore'] });
    assert.deepEqual(ignored.nodes.map((item) => item.nodeId), ['panel', 'btn', 'title']);
    await api.invoke('updateSettings', { documentSessionId: sessionId, settings: { importHiddenLayers: true } });
    const enabled = await api.invoke('listNodes', { documentSessionId: sessionId });
    assert.equal(enabled.nodes.find((item) => item.nodeId === 'title').action, 'generate');
    assert.equal(enabled.nodes.find((item) => item.nodeId === 'title').suppressed, false);
});

test('changing hidden-layer settings changes operation identity even when the source contains only visible nodes', async () => {
    const { api, importCalls } = createHostFixture();
    const sessionId = await fetchSession(api);
    const input = { documentSessionId: sessionId, operationId: 'hidden-setting-idempotency', confirm: true };
    const first = await api.invoke('importDocument', input);
    await api.invoke('updateSettings', { documentSessionId: sessionId, settings: { importHiddenLayers: true } });
    assert.deepEqual(await api.invoke('importDocument', input), first, 'legacy missing and explicit true are equivalent');
    assert.equal(importCalls.length, 1);
    await api.invoke('updateSettings', { documentSessionId: sessionId, settings: { importHiddenLayers: false } });
    await rejectsWithCode(api.invoke('importDocument', input), 'OPERATION_ID_CONFLICT');
    assert.equal(importCalls.length, 1);
});

test('external hidden-layer setting changes invalidate old action-filter pagination cursors', async () => {
    const { api, host } = createHostFixture();
    const sessionId = await fetchSession(api);
    const first = await api.invoke('listNodes', { documentSessionId: sessionId, limit: 2 });
    assert.ok(first.nextCursor);
    // Simulate the panel changing settings without advancing the MCP session revision.
    (await host.getState()).settings.importHiddenLayers = false;
    await rejectsWithCode(api.invoke('listNodes', {
        documentSessionId: sessionId, limit: 2, cursor: first.nextCursor,
    }), 'INVALID_CURSOR');
});

test('cancel requires the matching MCP document and operation id', async () => {
    const fixture = createHostFixture();
    const sessionId = await fetchSession(fixture.api);
    let rejectImport;
    fixture.setImportHandler(() => new Promise((_resolve, reject) => {
        rejectImport = reject;
    }));
    fixture.setCancelHandler(() => rejectImport(new Error('host aborted')));

    const pending = fixture.api.invoke('importDocument', {
        documentSessionId: sessionId,
        operationId: 'import-op-0002',
        confirm: true,
    });
    const rejected = rejectsWithCode(pending, 'CANCELLED');
    while (!fixture.importCalls.length) {
        await new Promise((resolveImmediate) => setImmediate(resolveImmediate));
    }

    const wrong = await fixture.api.invoke('cancelImport', {
        documentSessionId: sessionId,
        operationId: 'import-op-wrong',
    });
    assert.equal(wrong.cancellationRequested, false);
    assert.equal(fixture.cancelCalls.length, 0);

    const matching = await fixture.api.invoke('cancelImport', {
        documentSessionId: sessionId,
        operationId: 'import-op-0002',
    });
    assert.deepEqual(matching, {
        cancellationRequested: true,
        operationId: 'import-op-0002',
        interruptSignalSent: true,
        guaranteed: false,
    });
    assert.deepEqual(fixture.cancelCalls, ['import-op-0002']);
    await rejected;
});
