'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { dirname, join, resolve } = require('node:path');
const {
    figmaDataPath, listFigmaDataIds, readFigmaData, writeFigmaData,
} = require('../dist/importer/figma-data');

const uuid = 'ab000000-0000-0000-0000-000000000000';

async function project(t) {
    const root = await mkdtemp(join(tmpdir(), 'figma-data-'));
    t.after(async () => {
        assert.equal(dirname(resolve(root)), resolve(tmpdir()));
        await rm(root, { recursive: true, force: true });
    });
    await mkdir(join(root, 'assets'));
    return root;
}

test('reads are passive and writes stay in project-level figma-data, separated by kind and project', async (t) => {
    const root = await project(t);
    const other = await project(t);
    assert.equal(await readFigmaData(root, 'prefabs', uuid), undefined);
    assert.equal((await listFigmaDataIds(root, 'images')).size, 0);
    assert.deepEqual(await readdir(root), ['assets']);
    await writeFigmaData(root, 'prefabs', uuid.toUpperCase(), { generation: 1 });
    await writeFigmaData(root, 'images', uuid, { generation: 2 });
    await writeFigmaData(root, 'prefabs', uuid, { generation: 3 });
    const compressed = 'ab' + 'A'.repeat(20);
    assert.equal(figmaDataPath(root, 'prefabs', compressed), join(root, 'figma-data', 'prefabs', uuid + '.json'));
    assert.deepEqual(await readFigmaData(root, 'prefabs', compressed), { generation: 3 });
    assert.deepEqual(await readFigmaData(root, 'images', uuid), { generation: 2 });
    assert.equal(await readFigmaData(other, 'prefabs', uuid), undefined);
    assert.deepEqual([...await listFigmaDataIds(root, 'images')], [uuid]);
    assert.deepEqual(await readdir(join(root, 'figma-data', 'prefabs')), [uuid + '.json']);
    assert.deepEqual(await readdir(join(root, 'assets')), []);
});

test('a partial, misplaced or unsupported file cannot be mistaken for an absent legacy record', async (t) => {
    const root = await project(t);
    const path = figmaDataPath(root, 'prefabs', uuid);
    await writeFigmaData(root, 'prefabs', uuid, { generation: 1 });
    const original = JSON.parse(await readFile(path, 'utf8'));
    for (const value of ['', '{', 'null', ...[{ version: 2 }, { kind: 'images' }, { uuid: 'other' },
        { record: null }, { record: [] }].map((patch) => JSON.stringify({ ...original, ...patch }))]) {
        await writeFile(path, value);
        await assert.rejects(readFigmaData(root, 'prefabs', uuid), /figma-data/);
        assert.equal(await readFile(path, 'utf8'), value);
    }
});

test('untrusted paths cannot target assets or arbitrary files', async (t) => {
    const root = await project(t);
    for (const value of ['', '../assets', '..\\assets', 'ab:cd', 'con', 'nul', 'fake@frame']) {
        await assert.rejects(writeFigmaData(root, 'prefabs', value, {}), /UUID/);
    }
    assert.throws(() => figmaDataPath('', 'prefabs', uuid));
    assert.throws(() => figmaDataPath(root, '../assets', uuid));
    assert.deepEqual(await readdir(root), ['assets']);
});

test('a linked data directory cannot redirect reads or writes into project assets', async (t) => {
    const root = await project(t);
    await symlink(join(root, 'assets'), join(root, 'figma-data'), process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(readFigmaData(root, 'prefabs', uuid), /链接/);
    await assert.rejects(listFigmaDataIds(root, 'images'), /链接/);
    await assert.rejects(writeFigmaData(root, 'images', uuid, {}), /链接/);
    assert.deepEqual(await readdir(join(root, 'assets')), []);
});
