'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const projectProfile = new Map();
let blockNextSettingsWrite = null;
global.Editor = {
    Profile: {
        async getProject(packageName, key) {
            return projectProfile.get(`${packageName}:${key}`);
        },
        async setProject(packageName, key, value) {
            if (key === 'settings' && blockNextSettingsWrite) {
                const blocker = blockNextSettingsWrite;
                blockNextSettingsWrite = null;
                await blocker();
            }
            projectProfile.set(`${packageName}:${key}`, value);
        },
    },
};

const { decisionMap, methods, patchNodeNames } = require('../dist/main');
const { COMMON_LIST_PREFABS } = require('../dist/common-list');

function settings(scale) {
    return {
        sourceUrl: 'https://www.figma.com/design/settings-test',
        assetFolder: 'figma-importer',
        prefabFolder: 'figma-prefabs',
        localResourceFolders: [],
        localResourceFolder: '',
        scale,
        updateExisting: true,
        refreshAssets: false,
        autoSave: false,
        fontMap: {},
    };
}

test('empty is a manual per-node choice, survives a rename and clears without altering smart defaults', async (t) => {
    const fileKey = 'manual-empty';
    const tree = [{ id: '4:1', action: 'render', kind: 'sprite', patchCandidate: true, children: [] }];
    const original = { id: '4:1', action: 'empty', kind: 'node', nineSlice: true, explicit: true };
    t.after(() => methods.saveNodeOverrides(fileKey, [], [original.id]));
    assert.equal(decisionMap([], tree).get(original.id).action, 'render');
    const saved = await methods.saveNodeOverrides(fileKey, [original], [original.id]);
    assert.deepEqual(saved, [{ ...original, nineSlice: false }]);
    const renamed = await patchNodeNames(fileKey, [{ id: original.id, name: 'Slot', fallback: original }]);
    assert.deepEqual(decisionMap(renamed, tree).get(original.id), {
        name: 'Slot', action: 'empty', kind: 'node', nineSlice: false, explicit: true,
    });
    const cleared = await methods.saveNodeOverrides(fileKey, [], [original.id]);
    assert.equal(decisionMap(cleared, tree).get(original.id).action, 'render');
});

test('saved public List selections retain the chosen path when a node is renamed', async (t) => {
    const fileKey = 'list-override-test';
    const selection = COMMON_LIST_PREFABS[1];
    const original = { id: '4:1', action: 'generate', kind: 'commonList', nineSlice: false,
        explicit: true, commonListPrefab: selection.url };
    t.after(() => methods.saveNodeOverrides(fileKey, [], [original.id]));
    assert.deepEqual(await methods.saveNodeOverrides(fileKey, [original], [original.id]), [original]);
    const [renamed] = await patchNodeNames(fileKey, [{ id: original.id, name: 'MyList', fallback: original }]);
    assert.deepEqual(renamed, { ...original, name: 'MyList' });
    const raster = { ...renamed, action: 'render', kind: 'button' };
    assert.deepEqual(await methods.saveNodeOverrides(fileKey, [raster], [original.id]), [raster]);
    const [switched] = await methods.saveNodeOverrides(fileKey,
        [{ ...renamed, kind: 'node' }], [original.id]);
    assert.equal(switched.commonListPrefab, undefined);
});

test('recognized Figma slice decisions outrank an explicit opt-out while ignore still prevents import', () => {
    const tree = [{
        id: 'slice:1',
        name: 'img_yushi_line',
        type: 'FRAME',
        visible: true,
        width: 437,
        height: 294,
        action: 'render',
        kind: 'sprite',
        renderSubtree: true,
        patchCandidate: true,
        children: [],
    }];

    assert.equal(decisionMap([], tree).get('slice:1').nineSlice, true);
    assert.equal(decisionMap([{
        id: 'slice:1',
        action: 'render',
        kind: 'sprite',
        nineSlice: false,
        explicit: true,
    }], tree).get('slice:1').nineSlice, true);
    const ignored = decisionMap([{
        id: 'slice:1', action: 'ignore', kind: 'node', nineSlice: false, explicit: true,
    }], tree).get('slice:1');
    assert.equal(ignored.action, 'ignore');
    assert.equal(ignored.nineSlice, false);
});

test('legacy manual ScrollView overrides revert to automatic kind while preserving other settings', async (t) => {
    const fileKey = 'legacy-scroll-kind';
    const override = { id: 'legacy:1', name: 'Renamed List', action: 'generate', kind: 'scrollView',
        nineSlice: false, explicit: true };
    t.after(() => methods.saveNodeOverrides(fileKey, [], [override.id]));
    assert.deepEqual(await methods.saveNodeOverrides(fileKey, [override], [override.id]), [{ ...override, kind: 'auto' }]);
    const tree = [{ id: override.id, action: 'generate', kind: 'scrollView', children: [] }];
    assert.equal(decisionMap([], tree).get(override.id).kind, 'scrollView');
    assert.deepEqual(decisionMap([override], tree).get(override.id), {
        action: 'generate', kind: 'auto', nineSlice: false, name: 'Renamed List', explicit: true,
    });
});

test('serializes settings writes so a slower older write cannot overwrite a newer value', async () => {
    let releaseFirstWrite;
    let markFirstWriteStarted;
    const firstWriteStarted = new Promise((resolve) => {
        markFirstWriteStarted = resolve;
    });
    blockNextSettingsWrite = () => {
        markFirstWriteStarted();
        return new Promise((resolve) => {
            releaseFirstWrite = resolve;
        });
    };

    const first = methods.saveSettings(settings(1));
    await firstWriteStarted;
    const second = methods.saveSettings(settings(2));
    releaseFirstWrite();
    await Promise.all([first, second]);

    assert.equal(projectProfile.get('figma-importer-cocos:settings').scale, 2);
});

test('defaults image output to the texture subdirectory and keeps an explicit project path', async () => {
    const defaults = await methods.saveSettings({ ...settings(1), assetFolder: '   ' });
    assert.equal(defaults.assetFolder, 'figma-importer/texture');
    assert.equal(defaults.prefabFolder, 'figma-prefabs');
    const custom = await methods.saveSettings({ ...defaults, assetFolder: 'figma-importer' });
    assert.equal(custom.assetFolder, 'figma-importer');
});

test('persists only explicit, sanitized node strategy overrides by Figma file key', async () => {
    const saved = await methods.saveNodeOverrides('file-key', [
        {
            id: '410:5000',
            action: 'ignore',
            kind: 'node',
            nineSlice: false,
            explicit: true,
        },
        {
            id: '410:5001',
            action: 'unknown-action',
            kind: 'unknown-kind',
            nineSlice: 1,
        },
        { action: 'render', kind: 'sprite' },
    ], ['410:5000', '410:5001']);

    assert.deepEqual(saved, [
        {
            id: '410:5000',
            action: 'ignore',
            kind: 'node',
            nineSlice: false,
            explicit: true,
        },
        {
            id: '410:5001',
            action: 'generate',
            kind: 'auto',
            nineSlice: false,
            explicit: true,
        },
    ]);
    const stored = projectProfile.get('figma-importer-cocos:nodeOverrides');
    assert.deepEqual(Object.keys(stored), ['file-key']);
    assert.equal(stored['file-key']['410:5000'].action, 'ignore');

    assert.deepEqual(await methods.saveNodeOverrides(
        'file-key',
        [],
        ['410:5000', '410:5001'],
    ), []);
    assert.deepEqual(projectProfile.get('figma-importer-cocos:nodeOverrides'), {});
});

test('replaces only the current linked-frame scope within the same Figma file', async () => {
    await methods.saveNodeOverrides('shared-file', [{
        id: 'frame-a:text',
        action: 'generate',
        kind: 'richText',
        nineSlice: false,
    }], ['frame-a', 'frame-a:text']);
    await methods.saveNodeOverrides('shared-file', [{
        id: 'frame-b:image',
        action: 'ignore',
        kind: 'sprite',
        nineSlice: false,
    }], ['frame-b', 'frame-b:image']);

    let stored = projectProfile.get('figma-importer-cocos:nodeOverrides')['shared-file'];
    assert.equal(stored['frame-a:text'].kind, 'richText');
    assert.equal(stored['frame-b:image'].action, 'ignore');

    await methods.saveNodeOverrides('shared-file', [], ['frame-b', 'frame-b:image']);
    stored = projectProfile.get('figma-importer-cocos:nodeOverrides')['shared-file'];
    assert.equal(stored['frame-a:text'].kind, 'richText');
    assert.equal(stored['frame-b:image'], undefined);
});

test('persists a sanitized rename without turning it into a strategy override', async () => {
    const saved = await methods.saveNodeOverrides('rename-file', [{
        id: '410:rename',
        name: '  btn/close\nprimary  ',
        action: 'generate',
        kind: 'auto',
        nineSlice: false,
        explicit: false,
    }], ['410:rename']);

    assert.deepEqual(saved, [{
        id: '410:rename',
        action: 'generate',
        kind: 'auto',
        nineSlice: false,
        explicit: false,
        name: 'btn close primary',
    }]);
    const stored = projectProfile.get('figma-importer-cocos:nodeOverrides');
    assert.equal(stored['rename-file']['410:rename'].name, 'btn close primary');

    assert.deepEqual(await methods.saveNodeOverrides('rename-file', [{
        id: '410:rename',
        name: ' /\\\n ',
        action: 'generate',
        kind: 'auto',
        nineSlice: false,
        explicit: false,
    }], ['410:rename']), []);
    assert.equal(projectProfile.get('figma-importer-cocos:nodeOverrides')['rename-file'], undefined);
});

test('MCP name patches preserve the latest stored strategy instead of a stale fallback', async () => {
    await methods.saveNodeOverrides('atomic-rename-file', [{
        id: '410:atomic',
        action: 'ignore',
        kind: 'sprite',
        nineSlice: true,
        explicit: true,
    }], ['410:atomic']);

    const renamed = await patchNodeNames('atomic-rename-file', [{
        id: '410:atomic',
        name: '  btn/atomic  ',
        fallback: {
            id: '410:atomic',
            action: 'generate',
            kind: 'node',
            nineSlice: false,
            explicit: false,
            name: 'btn atomic',
        },
    }]);
    assert.deepEqual(renamed, [{
        id: '410:atomic',
        action: 'ignore',
        kind: 'sprite',
        nineSlice: true,
        explicit: true,
        name: 'btn atomic',
    }]);

    const reset = await patchNodeNames('atomic-rename-file', [{
        id: '410:atomic',
        name: null,
        fallback: renamed[0],
    }]);
    assert.deepEqual(reset, [{
        id: '410:atomic',
        action: 'ignore',
        kind: 'sprite',
        nineSlice: true,
        explicit: true,
    }]);
});

test('rejects override persistence without a Figma file key', async () => {
    await assert.rejects(
        methods.saveNodeOverrides('', [], ['410:5000']),
        /fileKey/,
    );
    await assert.rejects(
        methods.saveNodeOverrides('file-key', [], []),
        /导入范围/,
    );
});
