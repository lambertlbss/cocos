'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { join, dirname, relative, isAbsolute } = require('node:path');
const { tmpdir } = require('node:os');
const fs = require('node:fs/promises');
const { PNG } = require('pngjs');
const {
    scanDirectories, createSystemDirectory, inspectImage, assertImageCurrent, planImages, prepareImage,
    imageMatches, backupImage, validateBackup, checkRestoreImage, restoreImage,
    reviewImage, reviewImages, deleteImage,
} = require('../dist/optimization/assets');
const views = 'db://assets/textures/views';
const demo = views + '/demo';
function png(value = 255) {
    const image = new PNG({ width: 8, height: 8 });
    image.data.fill(value);
    return PNG.sync.write(image);
}

async function createFixture(t) {
    const root = await fs.mkdtemp(join(tmpdir(), 'figma-opt-images-'));
    const original = global.Editor;
    const byId = new Map();
    const byUrl = new Map();
    const users = new Map();
    const calls = [];
    const disk = url => join(root, url.slice(5));
    const backup = join(root, 'temp', 'figma-importer', 'backup', randomUUID(), 'test');
    const create = async (url, bytes, overrides = {}) => {
        const uuid = randomUUID();
        const frame = { uuid: uuid + '@f9941', importer: 'sprite-frame', imported: true, userData: {
            width: 8, height: 8, rawWidth: 8, rawHeight: 8, trimType: 'none',
            borderLeft: 0, borderRight: 0, borderTop: 0, borderBottom: 0,
            ...overrides,
        } };
        const texture = { uuid: uuid + '@6c48a', imported: true, importer: 'texture', userData: {} };
        const meta = bytes ? { importer: 'image', uuid, imported: true, subMetas: { texture, frame } }
            : { importer: 'directory', uuid, imported: true };
        const p = disk(url);
        await fs.mkdir(bytes ? dirname(p) : p, { recursive: true });
        if (bytes) await fs.writeFile(p, bytes, { flag: 'wx' });
        await fs.writeFile(p + '.meta', JSON.stringify(meta), { flag: 'wx' });
        register(url, meta);
        return frame.uuid;
    };
    const register = (url, meta) => {
        const entry = {
            ...meta, url, file: disk(url), isDirectory: meta.importer === 'directory', subAssets: meta.subMetas,
        };
        byUrl.set(url, entry); byId.set(entry.uuid, entry);
        for (const sub of Object.values(meta.subMetas ?? {})) byId.set(sub.uuid, { ...sub, url: url + '/' + sub.importer });
    };
    global.Editor = { Project: { path: root }, Message: { async request(channel, method, arg, value, opts) {
        assert.equal(channel, 'asset-db');
        calls.push({ method, arg });
        if (method === 'query-ready') return true;
        if (method === 'query-asset-info') return byId.get(arg) || byUrl.get(arg) || null;
        if (method === 'query-asset-users') { assert.equal(value, 'all'); return users.get(arg) ?? []; }
        if (method === 'query-asset-meta') return JSON.parse(await fs.readFile(byId.get(arg).file + '.meta'));
        if (method === 'create-asset') {
            assert.deepEqual(opts, { overwrite: false, rename: false });
            await create(arg, value);
            return byUrl.get(arg);
        }
        if (method === 'save-asset-meta') {
            const item = byId.get(arg);
            await fs.writeFile(item.file + '.meta', value);
            register(item.url, JSON.parse(value));
            return;
        }
        if (method === 'reimport-asset') return;
        if (method === 'delete-asset') {
            const item = byUrl.get(arg);
            byUrl.delete(arg);
            byId.delete(item.uuid);
            Object.values(item.subAssets).forEach(v => byId.delete(v.uuid));
            await fs.unlink(item.file);
            await fs.unlink(item.file + '.meta');
            return item;
        }
        if (method === 'refresh-asset') {
            for (const file of await fs.readdir(disk(arg))) {
                if (file.endsWith('.png')) {
                    const url = arg + '/' + file;
                    register(url, JSON.parse(await fs.readFile(disk(url) + '.meta')));
                }
            }
            return;
        }
        assert.fail('must never use ordinary writer or detach a reference: ' + method);
    } } };
    t.after(async () => {
        global.Editor = original;
        const rel = relative(tmpdir(), root);
        assert.ok(rel.startsWith('figma-opt-images-') && !isAbsolute(rel));
        await fs.rm(root, { recursive: true, force: true });
    });
    await create(views);
    await create(demo);
    const url = demo + '/flag.png';
    const old = await inspectImage(await create(url, png(152)));
    return { root, byId, users, calls, create, disk, backup, url, old };
}

test('R18 scan actual static folders; only explicit root creation, no public/temp/dynamic/sibling or symlink access', async t => {
    const { create, old, disk } = await createFixture(t);
    const scan = await scanDirectories(demo + '/');
    assert.deepEqual(scan.folders.map(x => [x.url, x.count]), [[demo, 1]]);
    await create(demo + '/dice');
    assert.deepEqual((await scanDirectories(demo)).folders.map(x => x.url), [demo, demo + '/dice']);
    const absent = await scanDirectories(views + '/new');
    assert.equal(absent.exists, false);
    assert.match(absent.warning, /不存在/);
    await assert.rejects(fs.stat(disk(views + '/new')), { code: 'ENOENT' });
    await createSystemDirectory(views + '/new');
    assert.equal((await scanDirectories(views + '/new')).folders[0].count, 0);
    for (const invalid of [views, views + '/common', views + '/public', views + '/temp', views + '/bad/../demo',
        'db://assets/bundles/textures/views/demo', demo + '/extra', demo + '/%2e%2e']) {
        await assert.rejects(createSystemDirectory(invalid));
    }
    for (const approved of [[demo + 'Active'], [demo, demo + 'Active'], [demo + '/dice'], [views], []]) {
        assert.equal((await reviewImage(old, approved)).status, 'outside');
    }
    await fs.symlink(disk(demo), disk(views + '/linked'), 'junction');
    assert.ok((await scanDirectories(views + '/linked')).warning);
    await assert.rejects(planImages(views + '/linked', [{ id: 'a', name: 'other', bytes: png() }]));
});

test('R22 image plan deduplicates by content+config, keeps original format, never writes to old Meta', async t => {
    const { calls, old, disk, url } = await createFixture(t);
    const before = await fs.readFile(disk(url) + '.meta');
    await fs.writeFile(disk(demo + '/other.jpg'), 'unrelated');
    const [reuse, unique, dupe, variant, slice, tiled, keepPng] = await planImages(demo, [
        { id: 'a', name: 'new', bytes: png(152) },
        { id: 'b', name: 'FLAG', bytes: png(153) },
        { id: 'c', name: 'differentName', bytes: png(153) },
        { id: 'd', name: 'flag', bytes: png(154) },
        { id: 'e', name: 'flag', bytes: png(152), borders: { left: 1, right: 2, top: 3, bottom: 1 } },
        { id: 'f', name: 'flag', bytes: png(152), tiled: true },
        { id: 'g', name: 'other', bytes: png() },
    ]);
    assert.equal(reuse.reuse.uuid, old.uuid);
    assert.equal(unique.url, demo + '/FLAG_01.png');
    assert.equal(unique.url, dupe.url);
    assert.equal(variant.url, demo + '/flag_02.png');
    assert.equal(keepPng.url, demo + '/other.png');
    assert.equal((await prepareImage(reuse)).uuid, old.uuid);
    assert.ok(calls.every(v => v.method.startsWith('query-')));
    assert.deepEqual((await prepareImage(slice)).borders, slice.borders);
    assert.equal((await prepareImage(tiled)).tileCompatible, true);
    await prepareImage(keepPng);
    assert.equal(await fs.readFile(disk(demo + '/other.jpg'), 'utf8'), 'unrelated');
    assert.deepEqual(before, await fs.readFile(disk(url) + '.meta'));
    assert.ok(calls.every(v => v.method !== 'save-asset-meta' || v.arg !== old.uuid));
    await fs.writeFile(disk(unique.url) + '.meta', 'someone');
    await assert.rejects(prepareImage(unique), /占用/);
    await assert.rejects(planImages(demo, [{ id: 'bad', bytes: png(), name: 'bad',
        borders: { left: 6, right: 2, top: 0, bottom: 0 } }]), /边距/);
});

test('R30 UUID alone is insufficient after editing source image, config, AssetDB, directory or source binding', async t => {
    const { root, old, disk, url, byId } = await createFixture(t);
    assert.equal(await imageMatches(old, png(152)), true);
    assert.equal(await imageMatches(old, png(155)), false);
    await fs.writeFile(disk(url), png(153));
    await assert.rejects(assertImageCurrent(old));
    await fs.writeFile(disk(url), png(152));
    const meta = await fs.readFile(disk(url) + '.meta');
    await fs.writeFile(disk(url) + '.meta', Buffer.concat([meta, Buffer.from('\n')]));
    await assert.rejects(assertImageCurrent(old));
    await fs.writeFile(disk(url) + '.meta', meta);
    const info = byId.get(old.uuid);
    info.url = demo + '/foreign.png';
    await assert.rejects(assertImageCurrent(old));
    info.url = url;
    const parent = byId.get(old.directoryUuid);
    parent.uuid = randomUUID();
    await assert.rejects(assertImageCurrent(old), /目录/);
    parent.uuid = old.directoryUuid;
    const data = join(root, 'figma-data', 'images');
    await fs.mkdir(data, { recursive: true });
    await fs.writeFile(join(data, old.uuid + '.json'), JSON.stringify({ kind: 'images', version: 1, uuid: old.uuid, record: {} }));
    await assert.rejects(assertImageCurrent(old));
});

test('R10 ambiguous content candidates are explicit and an invalid image need not block independent jobs', async t => {
    const { create, old } = await createFixture(t);
    const other = await create(demo + '/flag2.png', png(152));
    const warnings = [];
    const jobs = await planImages(demo, [
        { id: 'broken', name: 'bad', bytes: Buffer.from('unknown format') },
        { id: 'good', name: 'different', bytes: png(152) },
    ], (job, reason) => warnings.push([job.id, reason]));
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].reuse, undefined);
    assert.deepEqual(jobs[0].alternatives.sort(), [old.url, demo + '/flag2.png'].sort());
    assert.equal(warnings[0][0], 'broken');
    const [selected] = await planImages(demo, [{ id: 'good', name: 'flag2', bytes: png(152) }]);
    assert.equal((await prepareImage(selected)).spriteFrameUuid, other);
});

test('R12/R23 saved current prefab, scenes, compressed subasset references, script paths and AssetDB all protect the main file', async t => {
    const { old, users, disk, url } = await createFixture(t);
    const assets = disk('db://assets');
    const compressed = old.uuid.slice(0, 2) + Buffer.from(old.uuid.replace(/-/g, '').slice(2), 'hex').toString('base64');
    const cases = {
        'current.prefab': [{ _active: false, _spriteFrame: { __uuid__: old.spriteFrameUuid } }],
        'scene.scene': [{ _disabledSprite: { __uuid__: compressed + '@f9941' } }],
        'clip.anim': { propertyOverrides: [{ value: old.uuid + '@6c48a' }] },
        'theme.mtl': { value: old.uuid },
        'use.ts': 'load("textures/views/demo/flag")',
    };
    for (const [name, value] of Object.entries(cases)) await fs.writeFile(join(assets, name), JSON.stringify(value));
    users.set(old.spriteFrameUuid, [old.uuid, old.uuid + '@6c48a', 'from-index']);
    const [result, outside] = await reviewImages([old, { ...old, url: url.replace('demo', 'demoActive') }], [demo]);
    assert.equal(outside.status, 'outside');
    assert.equal(result.status, 'used');
    assert.deepEqual(result.references.sort(), ['from-index', ...Object.keys(cases).map(f => 'db://assets/' + f)].sort());
    users.set(old.uuid, false);
    assert.equal((await reviewImage(old, [demo])).status, 'unknown');
    users.clear();
    await fs.writeFile(join(assets, 'bad.prefab'), 'broken');
    const bad = await reviewImage(old, [demo]);
    assert.equal(bad.status, 'unknown');
    assert.match(bad.reason, /bad\.prefab/);
});

test('R14 deletion rechecks the project after confirmation and refuses broken backups', async t => {
    const { backup, old, disk, url, calls, users } = await createFixture(t);
    await backupImage(old, backup);
    await fs.writeFile(disk('db://assets/current.prefab'), JSON.stringify([{ __type__: 'cc.Node', _name: 'flag' }]));
    assert.equal((await reviewImage(old, [demo])).status, 'free');
    await assert.rejects(deleteImage(old, [demo], backup, async () => {}, async () => {
        throw new Error('编辑期间目标已变化');
    }), /目标已变化/);
    await assert.rejects(deleteImage(old, [demo], backup, async () => {}, async () => {
        users.set(old.uuid, ['new-user']);
    }), /新增资源引用/);
    users.clear();
    await assert.rejects(deleteImage(old, [demo], backup, async () => {
        await fs.writeFile(disk('db://assets/new.prefab'), JSON.stringify([{ __uuid__: old.uuid }]));
    }), /发生变化/);
    await fs.writeFile(join(backup, 'images', old.uuid + '.image.meta'), '{}');
    await assert.rejects(deleteImage(old, [demo], backup, async () => {}));
    assert.equal(calls.some(v => v.method === 'delete-asset'), false);
    await fs.stat(disk(url));
});

test('R21 A can restore its own image after B replaced their backup, with exact bytes and original SpriteFrame UUID', async t => {
    const { backup, old, disk, url, root, calls } = await createFixture(t);
    const backupB = join(root, 'temp', 'figma-importer', 'backup', randomUUID(), 'other');
    const oldMeta = await fs.readFile(disk(url) + '.meta');
    await assert.rejects(backupImage(old, join(root, 'assets')));
    await backupImage(old, backup);
    await backupImage(old, backupB);
    await validateBackup(old, backup);
    let confirmed = 0;
    await deleteImage(old, [demo], backupB, async () => { confirmed++; });
    assert.equal(confirmed, 1);
    assert.equal(calls.filter(v => v.method === 'delete-asset').length, 1);
    await assert.rejects(fs.stat(disk(url)), { code: 'ENOENT' });
    await fs.unlink(join(backupB, 'images', old.uuid + '.image'));
    await assert.rejects(restoreImage(old, backup, false));
    assert.equal(await checkRestoreImage(old, backup, true), 'missing');
    await fs.writeFile(disk(url), 'foreign');
    await assert.rejects(restoreImage(old, backup, true));
    assert.equal(await fs.readFile(disk(url), 'utf8'), 'foreign');
    await fs.unlink(disk(url));
    await restoreImage(old, backup, true);
    assert.equal((await inspectImage(old.spriteFrameUuid)).uuid, old.uuid);
    assert.deepEqual(await fs.readFile(disk(url) + '.meta'), oldMeta);
    assert.equal(await checkRestoreImage(old, backup, true), 'present');
});

async function exerciseService(t, shared) {
    const { OptimizationService } = require('../dist/optimization/service');
    const { fixture, uuid, other } = require('./optimization-engine-fixture');
    const { old, disk, byId, calls, create } = await createFixture(t);
    const f = fixture();
    f.sprite._spriteFrame.__uuid__ = old.spriteFrameUuid;
    f.button.meta.spriteFrameUuid = old.spriteFrameUuid;
    f.button.meta.imageDigest = old.hash;
    f.button.update();
    const original = f.raw();
    const url = 'db://assets/bundles/prefabs/views/demo/DemoView.prefab';
    const file = disk(url);
    const prefabMeta = JSON.stringify({ uuid, importer: 'prefab' });
    const imageMeta = await fs.readFile(disk(old.url) + '.meta');
    await fs.mkdir(dirname(file), { recursive: true });
    await fs.writeFile(file, original);
    await fs.writeFile(file + '.meta', prefabMeta);
    byId.set(uuid, { uuid, url, file, importer: 'prefab', type: 'cc.Prefab', imported: true });
    const otherUrl = url.replace('DemoView.prefab', 'DemoListView.prefab');
    const scene = randomUUID();
    let target = uuid, frame = f.root;
    if (shared) {
        await fs.writeFile(disk(otherUrl), original);
        await fs.writeFile(disk(otherUrl) + '.meta', JSON.stringify({uuid: other, importer: 'prefab'}));
        byId.set(other, { ...byId.get(uuid), uuid: other, url: otherUrl, file: disk(otherUrl) });
    }
    // The default resource name already belongs to another image.
    const occupied = demo + '/btn_close.png';
    await create(occupied, png(17));
    const occupiedMeta = await fs.readFile(disk(occupied) + '.meta');
    const request = global.Editor.Message.request;
    let live = false, opens = 0;
    global.Editor.App = { version: '3.8.7' };
    global.Editor.Message.request = async (channel, method, arg, ...rest) => {
        if (channel === 'asset-db') return request(channel, method, arg, ...rest);
        assert.equal(channel, 'scene');
        if (method === 'query-dirty') return false;
        if (method === 'query-is-ready') return true;
        if (method === 'query-nodes-by-asset-uuid') return [];
        if (method === 'execute-scene-script' && arg.method === 'inspectPrefabContext') {
            return live ? { mode: 'prefab', ready: true, currentUuid: target, rootUuid: 'opened-root', rootFileId: 'host' }
                : { mode: 'scene', ready: false, currentUuid: scene };
        }
        if (method === 'execute-scene-script' && arg.method === 'optimizePrefab') {
            assert.ok(live);
            assert.equal(arg.args[0].verifyOnly, true);
            if (!opens || opens <= 2) assert.equal(arg.args[0].patches[0].component, 'cc.Sprite');
            return true;
        }
        assert.fail('unexpected scene write: ' + method);
    };
    const service = new OptimizationService({
        management: async () => null,
        api: async () => ({
            optimizationFrame: async () => frame,
            getImageFillUrls: async () => ({ paint: 'https://example.invalid/paint' }),
            download: async () => png(173),
        }),
        open: async (opened, asset, root) => {
            assert.deepEqual([opened, asset, root], [byId.get(target).url, target, 'host']);
            assert.notEqual(await fs.readFile(disk(opened), 'utf8'), original);
            live = true;
            opens++;
        },
    });
    const input = { link: 'https://www.figma.com/design/TestDemo123/Demo?node-id=5-2' };
    const view = await service.request('preview', input);
    assert.equal(view.changes.length, 1, view.warnings.join('、'));
    const change = view.changes[0];
    assert.equal(change.oldUrl, old.url);
    assert.equal(change.newUrl, demo + '/btn_close_01.png');
    assert.ok(calls.every(x => x.method.startsWith('query-')));
    const result = await service.request('apply', { token: view.token, ids: [change.id] });
    assert.equal(result.allowReview, true, result.displayError);
    assert.equal(opens, 1);
    const newMeta = JSON.parse(await fs.readFile(disk(change.newUrl) + '.meta'));
    const newUuid = newMeta.subMetas.frame.uuid;
    assert.notEqual(newUuid, old.spriteFrameUuid);
    assert.equal(await fs.readFile(file, 'utf8'), original.replace(old.spriteFrameUuid, newUuid));
    assert.deepEqual(await fs.readFile(disk(change.newUrl)), png(173));
    assert.deepEqual(await fs.readFile(disk(old.url)), png(152));
    assert.deepEqual(await fs.readFile(disk(old.url) + '.meta'), imageMeta);
    assert.deepEqual(await fs.readFile(disk(occupied)), png(17));
    assert.deepEqual(await fs.readFile(disk(occupied) + '.meta'), occupiedMeta);
    assert.deepEqual((await service.request('preview', input)).changes, []);
    const batch = { uuid, batch: result.batch };
    let report = await service.request('review', batch);
    let pointB;
    if (shared) {
        assert.equal(report.items[0].status, 'used');
        assert.deepEqual(report.items[0].references, [otherUrl]);
        await assert.rejects(service.request('delete', { token: report.token, ids: [report.items[0].key] }));
        live = false;
        target = other;
        frame = JSON.parse(JSON.stringify(f.root).replaceAll(uuid, other));
        const viewB = await service.request('preview', input);
        assert.equal(viewB.changes.length, 1, viewB.warnings.join('、'));
        assert.equal(viewB.changes[0].reuse, true);
        pointB = await service.request('apply', { token: viewB.token, ids: [viewB.changes[0].id] });
        assert.equal(pointB.allowReview, true, pointB.displayError);
        report = await service.request('review', { uuid: other, batch: pointB.batch });
    }
    assert.equal(report.items[0].status, 'free', report.items[0].reason);
    assert.equal(calls.some(x => x.method === 'delete-asset'), false);
    const deletion = { token: report.token, ids: [report.items[0].key] };
    const notes = await service.request('delete', deletion);
    assert.match(notes[0], /^已删除/);
    await assert.rejects(service.request('delete', deletion));
    await assert.rejects(fs.stat(disk(old.url)), {code:'ENOENT'});
    live = false;
    if (shared) {
        frame.children[0].relativeTransform[0][2] += 10;
        const move = await service.request('preview', input);
        assert.deepEqual(move.changes.map(v => v.field), ['x']);
        const moved = await service.request('apply', { token: move.token, ids: [move.changes[0].id] });
        assert.equal(moved.displayError, undefined);
        assert.notEqual(moved.batch, pointB.batch);
        await assert.rejects(fs.stat(pointB.backup), {code:'ENOENT'});
        assert.match(await fs.readFile(disk(otherUrl), 'utf8'), /"x": 130,/);
        target = uuid;
        live = false;
    }
    assert.match(await service.request('restore', batch), /已恢复/);
    assert.equal(await fs.readFile(file, 'utf8'), original);
    assert.equal(await fs.readFile(file + '.meta', 'utf8'), prefabMeta);
    assert.deepEqual(await fs.readFile(disk(old.url) + '.meta'), imageMeta);
    assert.deepEqual(await fs.readFile(disk(old.url)), png(152));
    assert.deepEqual(await fs.readFile(disk(change.newUrl)), png(173));
    assert.equal(calls.filter(x => x.method === 'delete-asset').length, 1);
    await assert.rejects(service.request('restore', batch));
}

test('R15 service switches only a SpriteFrame, auto-opens, separately deletes and restores', t => exerciseService(t, false));
test('R21 service protects A after B deletes their shared image and rotates its backup', t => exerciseService(t, true));
