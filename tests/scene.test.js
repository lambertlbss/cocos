'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

let nextUuid = 1;

class Component {
    constructor() {
        this.node = null;
        this.enabled = true;
    }
}

class UITransform extends Component {
    constructor() {
        super();
        this.width = 0;
        this.height = 0;
        this.contentSize = { width: 0, height: 0 };
        this.anchorPoint = { x: 0.5, y: 0.5 };
    }

    setAnchorPoint(x, y) {
        this.anchorPoint = { x, y };
    }

    setContentSize(width, height) {
        this.width = width;
        this.height = height;
        this.contentSize = { width, height };
    }
}

class Graphics extends Component {
    clear() { this.lastShape = null; }
    rect() { this.lastShape = 'rectangle'; }
    roundRect() {}
    ellipse() { this.lastShape = 'ellipse'; }
    fill() {}
    stroke() {}
}

class Sprite extends Component {
    set sizeMode(value) {
        this._sizeMode = value;
        if (value !== Sprite.SizeMode.CUSTOM && this._spriteFrame) {
            this.node.getComponent(UITransform)?.setContentSize(
                this._spriteFrame.width ?? 0,
                this._spriteFrame.height ?? 0,
            );
        }
    }

    get sizeMode() {
        return this._sizeMode;
    }

    set spriteFrame(value) {
        this._spriteFrame = value;
        if (this.sizeMode !== Sprite.SizeMode.CUSTOM) {
            this.node.getComponent(UITransform)?.setContentSize(
                value.width ?? 0,
                value.height ?? 0,
            );
        }
    }

    get spriteFrame() {
        return this._spriteFrame;
    }
}
Sprite.SizeMode = { CUSTOM: 0, TRIMMED: 1, RAW: 2 };
Sprite.Type = { SIMPLE: 0, SLICED: 1, TILED: 2 };

class Label extends Component {
    updateRenderData() {
        if (this.overflow !== Label.Overflow.NONE) {
            return;
        }
        const transform = this.node.getComponent(UITransform);
        if (!transform) {
            return;
        }
        const lineHeight = Math.max(1, this.lineHeight ?? 1);
        const lines = String(this.string ?? '').split('\n');
        const outline = this.enableOutline ? Math.max(0, this.outlineWidth ?? 0) : 0;
        const widthFactor = this.font?.widthFactor ?? 0.5;
        const measuredWidth = Math.max(
            0,
            ...lines.map((line) => Array.from(line).length * (this.fontSize ?? 1) * widthFactor),
        );
        transform.setContentSize(
            measuredWidth + outline * 2,
            (lines.length + 0.26) * lineHeight + outline * 2,
        );
    }
}
Label.HorizontalAlign = { LEFT: 0, CENTER: 1, RIGHT: 2 };
Label.VerticalAlign = { TOP: 0, CENTER: 1, BOTTOM: 2 };
Label.Overflow = { NONE: 0, CLAMP: 1, RESIZE_HEIGHT: 2 };

class RichText extends Component {}
RichText.HorizontalAlign = { LEFT: 0, CENTER: 1, RIGHT: 2 };
RichText.VerticalAlign = { TOP: 0, CENTER: 1, BOTTOM: 2 };
class TTFFont {
    constructor() {
        this.width = 24;
        this.height = 16;
        this.widthFactor = 0.75;
    }
}
class BitmapFont {}

class Mask extends Component {
    constructor() {
        super();
        this._type = 0;
        this._inverted = false;
        this.subComp = null;
    }
    get type() { return this._type; }
    set type(value) {
        if (this._type === value) return;
        this._type = value;
        this.onLoad();
    }
    get inverted() { return this._inverted; }
    set inverted(value) {
        this._inverted = value;
        // Reproduce Creator 3.8.7's unguarded setter, including identical writes.
        this.subComp.stencilStage = value ? 2 : 1;
    }
    onLoad() {
        this.subComp = this.node.getComponent(Graphics) ?? this.node.addComponent(Graphics);
        this.subComp.stencilStage = this._inverted ? 2 : 1;
        this.subComp.clear();
        if (this._type === 1) this.subComp.ellipse();
        else this.subComp.rect();
    }
}
Mask.Type = { GRAPHICS_RECT: 0, GRAPHICS_ELLIPSE: 1, ELLIPSE: 1, RECT: 0 };

class Canvas extends Component {}
class Camera extends Component {}
class LabelOutline extends Component {}
class Layout extends Component {
    updateLayout() {}
}
Layout.Type = { HORIZONTAL: 0, VERTICAL: 1, GRID: 2 };
Layout.AxisDirection = { HORIZONTAL: 0, VERTICAL: 1 };
Layout.ResizeMode = { NONE: 0 };
class ScrollView extends Component {
    get content() {
        return this._content ?? null;
    }

    set content(value) {
        if (value && typeof value.getComponent !== 'function') {
            return;
        }
        this._content = value;
    }

    get view() {
        return this._content?.parent?.getComponent(UITransform) ?? null;
    }
}
class Button extends Component {}
Button.Transition = { SCALE: 0 };
class Widget extends Component {}
Widget.AlignMode = { ALWAYS: 0 };
class UIOpacity extends Component {}

class FakeNode {
    constructor(name) {
        this.name = name;
        this.uuid = `node-${nextUuid++}`;
        this.children = [];
        this.components = [];
        this.layer = 0;
        this.active = true;
        this.scale = { x: 1, y: 1, z: 1 };
        this.euler = { x: 0, y: 0, z: 0 };
        this._parent = null;
        this.position = {
            x: 0,
            y: 0,
            z: 0,
            clone() {
                return { ...this };
            },
        };
    }

    get parent() {
        return this._parent;
    }

    set parent(value) {
        this.removeFromParent();
        this._parent = value;
        if (value && !value.children.includes(this)) {
            value.children.push(this);
        }
    }

    worldPosition() {
        let x = this.position.x;
        let y = this.position.y;
        let z = this.position.z;
        let ancestor = this._parent;
        while (ancestor) {
            x += ancestor.position.x;
            y += ancestor.position.y;
            z += ancestor.position.z;
            ancestor = ancestor.parent;
        }
        return { x, y, z };
    }

    setParent(value, keepWorldTransform = false) {
        const world = keepWorldTransform ? this.worldPosition() : null;
        this.parent = value;
        this.lastKeepWorldTransform = keepWorldTransform;
        if (world) {
            const parentWorld = value?.worldPosition?.() ?? { x: 0, y: 0, z: 0 };
            this.setPosition(
                world.x - parentWorld.x,
                world.y - parentWorld.y,
                world.z - parentWorld.z,
            );
        }
    }

    addChild(child) {
        child.parent = this;
        FakeNode.onAddChild?.(child);
    }

    removeFromParent() {
        if (this._parent) {
            this._parent.children = this._parent.children.filter((child) => child !== this);
        }
        this._parent = null;
    }

    destroy() {
        this.removeFromParent();
        if (FakeNode.deferNodeDestruction) {
            setTimeout(() => {
                for (const child of [...this.children]) {
                    child.destroy();
                }
                this.children = [];
                this.destroyed = true;
            }, 0);
        }
    }

    getChildByName(name) {
        return this.children.find((child) => child.name === name) ?? null;
    }

    setSiblingIndex(index) {
        if (!this._parent) {
            return;
        }
        this._parent.children = this._parent.children.filter((child) => child !== this);
        this._parent.children.splice(index, 0, this);
    }

    getComponent(Type) {
        return this.components.find((component) => component instanceof Type) ?? null;
    }

    addComponent(Type) {
        if ([Graphics, Sprite, Label, RichText].includes(Type)
            && this.components.some((component) =>
                component instanceof Graphics
                || component instanceof Sprite
                || component instanceof Label
                || component instanceof RichText)) {
            throw new Error(`render component conflict on ${this.name}`);
        }
        const component = new Type();
        component.node = this;
        this.components.push(component);
        FakeNode.onAddComponent?.(component);
        if (Type === Mask) {
            let active = true;
            for (let ancestor = this; ancestor; ancestor = ancestor.parent) {
                active &&= ancestor.active;
            }
            if (active) component.onLoad();
        }
        return component;
    }

    removeComponent(value) {
        const remove = () => {
            if (value instanceof LabelOutline) {
                const label = this.getComponent(Label);
                if (label) {
                    label.enableOutline = false;
                }
            }
            if (value instanceof Mask) {
                const graphics = this.getComponent(Graphics);
                if (graphics) {
                    graphics.enabled = false;
                }
            }
            this.components = this.components.filter((component) =>
                component !== value
                && !(typeof value === 'function' && component instanceof value));
        };
        if (value instanceof Label && this.getComponent(LabelOutline)) {
            return;
        }
        if (FakeNode.deferComponentRemoval) {
            setTimeout(remove, 0);
        } else {
            remove();
        }
    }

    setPosition(value, y = 0, z = 0) {
        this.position = typeof value === 'object'
            ? { x: value.x, y: value.y, z: value.z ?? 0, clone: this.position.clone }
            : { x: value, y, z, clone: this.position.clone };
    }

    setRotationFromEuler(x, y, z) {
        this.euler = { x, y, z };
    }

    setScale(value, y = 1, z = 1) {
        this.scale = typeof value === 'object'
            ? { x: value.x, y: value.y, z: value.z ?? 1 }
            : { x: value, y, z };
    }
}
FakeNode.deferComponentRemoval = false;
FakeNode.deferNodeDestruction = false;
FakeNode.onAddChild = null;
FakeNode.onAddComponent = null;

function nestedPrefabFixture() {
    const environment = fakeCocos();
    const root = environment.canvas;
    root._prefab = { fileId: 'attachmentRootFileId', root, asset: { uuid: 'outer-prefab' } };
    root.getComponent(UITransform).__prefab = { fileId: 'attachmentRootTransform' };
    let context = { prefabUuid: 'outer-prefab', rootFileId: root._prefab.fileId,
        existingNodeFileIds: {}, managedNodeFileIds: [root._prefab.fileId],
        managedComponentFileIds: ['attachmentRootTransform'], managedHelperFileIds: [] };
    const calls = [];
    const sources = new Map();
    const sourceLoads = [];
    const sourceFailures = new Set();
    const defaultLoad = environment.cc.assetManager.loadAny;
    environment.cc.assetManager.loadAny = (request, callback) => {
        if (!sources.has(request.uuid)) return defaultLoad(request, callback);
        sourceLoads.push(request.uuid);
        if (sourceFailures.has(request.uuid)) return callback(new Error('source lookup failed'));
        callback(null, { data: sources.get(request.uuid) });
    };
    const sourceFor = (uuid) => {
        if (!sources.has(uuid)) {
            const ui = { width: 72, height: 48 };
            sources.set(uuid, { ui, scale: { x: 1.5, y: 0.75, z: 1 },
                getComponent(Class) { return Class === UITransform ? ui : null; } });
        }
        return sources.get(uuid);
    };
    let counter = 0;
    const find = (node, uuid) => node.uuid === uuid ? node
        : node.children.map(child => find(child, uuid)).find(Boolean);
    class AuthoredScript extends Component {}
    environment.createPrefabNode = async options => {
        calls.push(options);
        const source = sourceFor(options.assetUuid);
        const node = new FakeNode('__FigmaContent');
        node._prefab = { root: node, asset: { uuid: options.assetUuid }, fileId: 'sourceRootFileId',
            instance: { fileId: `attachmentInstance${++counter}` } };
        const ui = node.addComponent(UITransform);
        ui.__prefab = { fileId: 'sourceTransformFileId' };
        ui.setContentSize(source.ui.width, source.ui.height); ui.setAnchorPoint(0.2, 0.8);
        node.setScale(source.scale.x, source.scale.y, source.scale.z); node.setRotationFromEuler(0, 0, 6);
        const script = node.addComponent(AuthoredScript);
        script.__prefab = { fileId: 'sourceScriptFileId' }; script.value = 'authored';
        const inner = new FakeNode('Authored child');
        inner._prefab = { root: node, asset: node._prefab.asset, fileId: 'sourceChildFileId' };
        node.addChild(inner);
        find(environment.scene, options.parent).addChild(node);
        return node.uuid;
    };
    return { environment, root, calls, sources, sourceFor, sourceLoads, sourceFailures, AuthoredScript,
        async import(children, scale = 1) {
            const spec = makeSpec({ figmaId: 'attachment-root', isRoot: true, children });
            const result = await importWithPrefabContext(environment, spec, context, scale);
            // The real importer replaces its capture. Merging in the old
            // capture would bring back links after removing the last instance.
            context = { prefabUuid: context.prefabUuid, rootFileId: context.rootFileId,
                ...result.prefabSync, existingNodeFileIds: result.prefabSync.nodeFileIds };
            return result;
        },
    };
}

const prefabSpec = (id = 'prefab-slot', uuid = 'source-prefab', overrides = {}) => makeSpec({
    figmaId: id, name: 'Prefab slot', frame: { x: 10, y: 15, width: 180, height: 120 },
    prefab: { name: 'Source', uuid, url: `db://assets/${uuid}.prefab` }, prefabScale: { x: 1, y: 1 }, ...overrides,
});

test('ordinary prefab references multiply source Scale by each Figma mother ratio without fitting engine dimensions or compounding', async () => {
    const f = nestedPrefabFixture();
    const source = f.sourceFor('source-prefab');
    Object.freeze(source.scale); Object.freeze(source.ui);
    const scaled = (id, ratio) => prefabSpec(id, 'source-prefab', {
        frame: { x: 10, y: 15, width: 900, height: 700 }, prefabScale: { x: ratio, y: ratio },
    });
    const first = await f.import([scaled('one', 2), scaled('two', 0.5)]);
    const [one, two] = f.root.children.map(carrier => carrier.children[0]);
    assert.deepEqual(one.scale, { x: 3, y: 1.5, z: 1 });
    assert.deepEqual(two.scale, { x: 0.75, y: 0.375, z: 1 });
    assert.equal(one.getComponent(UITransform).width, 72);
    assert.equal(one.getComponent(UITransform).height, 48);
    assert.equal(one.getComponent(f.AuthoredScript).value, 'authored');
    assert.equal(one.children[0].name, 'Authored child');
    assert.deepEqual(source.scale, { x: 1.5, y: 0.75, z: 1 });
    assert.deepEqual(source.ui, { width: 72, height: 48 });
    assert.equal(first.warnings, undefined);
    assert.deepEqual(f.sourceLoads, ['source-prefab'], 'one source snapshot per import');
    const repeated = await f.import([scaled('one', 2), scaled('two', 0.5)]);
    assert.equal(f.calls.length, 2);
    assert.deepEqual(one.scale, { x: 3, y: 1.5, z: 1 });
    assert.deepEqual(two.scale, { x: 0.75, y: 0.375, z: 1 });
    assert.deepEqual(repeated.prefabSync.prefabInstances, first.prefabSync.prefabInstances);
    await f.import([scaled('one', 3), scaled('two', 1)]);
    assert.deepEqual(one.scale, { x: 4.5, y: 2.25, z: 1 });
    assert.deepEqual(two.scale, { x: 1.5, y: 0.75, z: 1 });
});

test('prefab scaling uses Figma mother ratios and import scale while retaining source mirror, z and anchor', async () => {
    const f = nestedPrefabFixture();
    const source = f.sourceFor('mirror-source');
    source.ui.width = 80; source.ui.height = 40;
    source.scale.x = -2; source.scale.y = 2; source.scale.z = 3;
    await f.import([prefabSpec('mirror', 'mirror-source', {
        frame: { x: 10, y: 20, width: 900, height: 900 }, intrinsicSize: { width: 80, height: 40 }, rotation: 30,
        prefabScale: { x: 0.5, y: 0.5 },
    })], 1.5);
    const carrier = f.root.children[0]; const instance = carrier.children[0];
    assert.deepEqual(instance.scale, { x: -1.5, y: 1.5, z: 3 });
    assert.equal(carrier.euler.z, 30); assert.equal(instance.euler.z, 6);
    assert.deepEqual(instance.getComponent(UITransform).anchorPoint, { x: 0.2, y: 0.8 });
    assert.deepEqual(source.scale, { x: -2, y: 2, z: 3 });
});

test('a missing or invalid Figma mother ratio preserves current Scale and reports a warning until it can be resolved', async () => {
    const f = nestedPrefabFixture();
    const scaled = (ratio, warning) => prefabSpec('one', 'source-prefab', {
        prefabScale: ratio, prefabScaleWarning: warning,
    });
    await f.import([scaled({ x: 2, y: 2 })]);
    const instance = f.root.children[0].children[0];
    const missing = await f.import([scaled(undefined, '找不到 Figma 母组件')]);
    assert.deepEqual(instance.scale, { x: 3, y: 1.5, z: 1 });
    assert.equal(instance.getComponent(UITransform).width, 72);
    assert.match(missing.warnings.join('\n'), /Source.*找不到 Figma 母组件/);
    const invalid = await f.import([scaled({ x: 0, y: 1 })]);
    assert.match(invalid.warnings.join('\n'), /倍率.*无效|无效.*倍率/);
    assert.deepEqual(instance.scale, { x: 3, y: 1.5, z: 1 });
    const recovered = await f.import([scaled({ x: 0.5, y: 0.5 })]);
    assert.equal(recovered.warnings, undefined);
    assert.deepEqual(instance.scale, { x: 0.75, y: 0.375, z: 1 });
});

test('a source lookup failure preserves the current instance and can retry next import', async () => {
    const f = nestedPrefabFixture();
    const spec = prefabSpec('one', 'source-prefab', { prefabScale: { x: 2, y: 2 } });
    await f.import([spec]);
    const instance = f.root.children[0].children[0];
    f.sourceFailures.add('source-prefab');
    const failed = await f.import([spec]);
    assert.match(failed.warnings.join('\n'), /无法读取源 Scale.*source lookup failed/);
    assert.deepEqual(instance.scale, { x: 3, y: 1.5, z: 1 });
    f.sourceFailures.clear();
    assert.equal((await f.import([spec])).warnings, undefined);
    assert.equal(f.calls.length, 1);
});

test('Figma mother multipliers can differ per axis and do not require the engine source UI size', async () => {
    const f = nestedPrefabFixture();
    const source = f.sourceFor('source-prefab');
    source.getComponent = () => { throw new Error('engine UI dimensions are not the scale baseline'); };
    const result = await f.import([prefabSpec('one', 'source-prefab', { prefabScale: { x: 2, y: 0.5 } })]);
    const instance = f.root.children[0].children[0];
    assert.deepEqual(instance.scale, { x: 3, y: 0.375, z: 1 });
    assert.equal(instance.getComponent(UITransform).width, 72);
    assert.equal(instance.getComponent(UITransform).height, 48);
    assert.equal(result.warnings, undefined);
});

test('generated Buttons use Zoom Scale 1.15 on creation and reimport without changing buttons inside references', async () => {
    const f = nestedPrefabFixture();
    const buttonSpec = makeSpec({ figmaId: 'button', name: 'btn_close', kind: 'button' });
    const specs = [buttonSpec, prefabSpec('reference')];
    await f.import(specs);
    const generated = f.root.children[0]; const button = generated.getComponent(Button);
    assert.equal(button.zoomScale, 1.15);
    assert.equal(button.transition, Button.Transition.SCALE);
    assert.equal(button.duration, 0.1); assert.equal(button.target, generated);
    const inner = f.root.children[1].children[0].addComponent(Button);
    inner.zoomScale = 0.9;
    button.zoomScale = 0.9;
    await f.import(specs);
    assert.equal(generated.getComponent(Button), button);
    assert.equal(button.zoomScale, 1.15);
    assert.equal(inner.zoomScale, 0.9);
});

test('linked Prefabs use distinct stable carriers and preserve authored sizes and internals on reimport', async () => {
    const f = nestedPrefabFixture();
    const first = await f.import([prefabSpec('slot-one', 'source-prefab', {
        rotation: 23, visible: false, children: [makeSpec({ figmaId: 'must-not-build' })],
    }), prefabSpec('slot-two')]);
    const [one, two] = f.root.children;
    const instance = one.children[0];
    assert.equal(instance._prefab.asset.uuid, 'source-prefab');
    assert.notEqual(instance._prefab.instance.fileId, two.children[0]._prefab.instance.fileId);
    assert.equal(one.getComponent(UITransform).width, 180);
    assert.equal(instance.getComponent(UITransform).width, 72);
    assert.deepEqual(instance.getComponent(UITransform).anchorPoint, { x: 0.2, y: 0.8 });
    assert.deepEqual(instance.scale, { x: 1.5, y: 0.75, z: 1 });
    assert.equal(instance.euler.z, 6); assert.equal(one.euler.z, 23); assert.equal(one.active, false);
    assert.equal(instance.position.x, 0); assert.equal(instance.position.y, 0);
    assert.equal(instance.children.length, 1);
    assert.equal(first.nodeMap['must-not-build'], undefined);
    assert.equal(first.prefabSync.managedNodeFileIds.includes('sourceRootFileId'), false);
    assert.equal(first.prefabSync.managedComponentFileIds.includes('sourceScriptFileId'), false);
    assert.equal(first.prefabSync.managedHelperFileIds.includes('sourceRootFileId'), false);
    assert.equal(Object.keys(first.prefabSync.prefabInstances).length, 2);
    assert.deepEqual(f.calls[0], { parent: one.uuid, assetUuid: 'source-prefab', type: 'cc.Prefab', unlinkPrefab: false,
        snapshot: false, nameIncrease: false, autoAdaptToCreate: false });
    instance.getComponent(f.AuthoredScript).value = 'instance override';
    instance.getComponent(UITransform).setContentSize(91, 53);
    one.uuid += '-reloaded'; two.uuid += '-reloaded';
    const second = await f.import([prefabSpec('slot-one'), prefabSpec('slot-two')]);
    assert.equal(f.calls.length, 2);
    assert.equal(one.children[0], instance);
    assert.equal(instance.getComponent(f.AuthoredScript).value, 'instance override');
    assert.equal(instance.getComponent(UITransform).width, 91);
    assert.deepEqual(second.prefabSync.prefabInstances, first.prefabSync.prefabInstances);
});

test('Prefab switches and removal replace only the exact owned attachment and retain manual siblings', async () => {
    const f = nestedPrefabFixture();
    await f.import([prefabSpec()]);
    const carrier = f.root.children[0]; const old = carrier.children[0];
    const manual = new FakeNode('Manual child'); carrier.addChild(manual);
    await f.import([prefabSpec('prefab-slot', 'replacement-prefab')]);
    const replacement = carrier.children.find(child => child !== manual);
    assert.equal(old.parent, null); assert.equal(manual.parent, carrier);
    assert.equal(replacement._prefab.asset.uuid, 'replacement-prefab');
    const plain = makeSpec({ figmaId: 'prefab-slot', name: 'Plain slot', children: [makeSpec({ figmaId: 'new-child' })] });
    const result = await f.import([plain]);
    assert.equal(replacement.parent, null); assert.equal(manual.parent, carrier);
    assert.equal(result.prefabSync.prefabInstances, undefined);
    assert.ok(result.nodeMap['new-child']);
});

test('failed or unlinked Prefab creation retains the previous instance and unknown instances are never adopted', async () => {
    const f = nestedPrefabFixture(); await f.import([prefabSpec()]);
    const carrier = f.root.children[0]; const original = carrier.children[0];
    f.environment.createPrefabNode = async () => { throw new Error('resource unavailable'); };
    await assert.rejects(f.import([prefabSpec('prefab-slot', 'other-prefab')]), /resource unavailable/);
    assert.equal(original.parent, carrier);
    f.environment.createPrefabNode = async () => {
        const unlinked = new FakeNode('unlinked'); carrier.addChild(unlinked); return unlinked.uuid;
    };
    await assert.rejects(f.import([prefabSpec('prefab-slot', 'other-prefab')]), /原生链接/);
    assert.deepEqual(carrier.children, [original]);
    const unknown = new FakeNode('Manual Prefab');
    unknown._prefab = { root: unknown, asset: { uuid: 'manual-prefab' }, fileId: 'manual-root',
        instance: { fileId: 'manual-instance' } };
    carrier.addChild(unknown);
    await assert.rejects(f.import([prefabSpec()]), /来源未知/);
    assert.equal(unknown.parent, carrier); assert.equal(original.parent, carrier);
});

test('deleting a Prefab carrier removes its attachment without salvaging it into the parent', async () => {
    const f = nestedPrefabFixture(); await f.import([prefabSpec()]);
    const carrier = f.root.children[0]; const instance = carrier.children[0];
    const manual = new FakeNode('Manual sibling'); carrier.addChild(manual);
    const result = await f.import([]);
    assert.equal(carrier.parent, null); assert.equal(instance.parent, null);
    assert.equal(manual.parent, f.root);
    assert.equal(f.root.children.includes(instance), false);
    assert.equal(result.prefabSync.prefabInstances, undefined);
});

test('switching a generated subtree to a Prefab cleans only managed visuals and descendants', async () => {
    const f = nestedPrefabFixture();
    await f.import([makeSpec({ figmaId: 'prefab-slot', kind: 'label', figmaType: 'TEXT', characters: 'Old',
        children: [makeSpec({ figmaId: 'old-design-child' })] })]);
    const carrier = f.root.children[0]; const oldChild = carrier.children[0];
    const manual = new FakeNode('Manual sibling'); carrier.addChild(manual);
    await f.import([prefabSpec()]);
    assert.equal(carrier.getComponent(Label), null);
    assert.equal(oldChild.parent, null); assert.equal(manual.parent, carrier);
    assert.equal(carrier.children.filter(child => child._prefab?.instance).length, 1);
});

test('Prefab self-reference is blocked and a damaged persisted attachment fails before creation', async () => {
    const f = nestedPrefabFixture();
    await assert.rejects(f.import([prefabSpec('prefab-slot', 'outer-prefab')]), /自身|祖先/);
    const g = nestedPrefabFixture(); await g.import([prefabSpec()]);
    g.root.children[0].children[0]._prefab.asset.uuid = 'tampered-prefab';
    await assert.rejects(g.import([prefabSpec()]), /链接已丢失/);
    assert.equal(g.calls.length, 1);
});

test('explicit prefab names with the Popup prefix resize their roots on creation and reuse without scanning other instances', async () => {
    const f = nestedPrefabFixture();
    const named = (name, frame) => prefabSpec(`slot-${name}`, `asset-${name.normalize('NFKC')}`, {
        name: name === 'Ordinary' ? 'PopupDisplayNameOnly' : `Slot-${name}`,
        prefab: { name, uuid: `asset-${name.normalize('NFKC')}`, url: `db://assets/${name}.prefab` },
        frame: frame ?? { x: 10, y: 15, width: 180, height: 120 },
        intrinsicSize: frame ? undefined : { width: 80.1234, height: 90.4567 },
    });
    const names = ['Popup', 'PopupCell', 'PopupWhatever', 'PopupInstructionView', 'popupLower', 'ｐｏｐｕｐWide',
        'Ordinary', 'CommonPopup', 'BeforePopup'];
    await f.import(names.map(name => named(name)), 1.25);
    const instances = f.root.children.map(carrier => carrier.children[0]);
    for (const instance of instances.slice(0, 6)) {
        assert.equal(instance.getComponent(UITransform).width, 100.15);
        assert.equal(instance.getComponent(UITransform).height, 113.07);
    }
    for (const instance of instances.slice(6)) assert.equal(instance.getComponent(UITransform).width, 72);
    assert.deepEqual(instances[0].getComponent(UITransform).anchorPoint, { x: 0.2, y: 0.8 });
    assert.deepEqual(instances[0].scale, { x: 1.5, y: 0.75, z: 1 });
    assert.equal(instances[0].getComponent(f.AuthoredScript).value, 'authored');
    const manual = new FakeNode('Popup');
    manual._prefab = { root: manual, asset: { uuid: 'manual-popup' }, fileId: 'manual-popup-root',
        instance: { fileId: 'manual-popup-instance' } };
    manual.addComponent(UITransform).setContentSize(155, 133); f.root.addChild(manual);
    instances[6].getComponent(UITransform).setContentSize(77, 66);
    const changed = { x: 8, y: 9, width: 333.337, height: 222.222 };
    await f.import(names.map(name => named(name, changed)), 0.5);
    assert.equal(f.calls.length, names.length);
    assert.equal(f.root.children[0].children[0], instances[0]);
    for (const instance of instances.slice(0, 6)) {
        assert.equal(instance.getComponent(UITransform).width, 166.67);
        assert.equal(instance.getComponent(UITransform).height, 111.11);
    }
    assert.equal(instances[6].getComponent(UITransform).width, 77);
    for (const instance of instances.slice(7)) assert.equal(instance.getComponent(UITransform).width, 72);
    assert.equal(manual.getComponent(UITransform).width, 155);
});

test('catalog replacements directly occupy the Figma slot and retain their name, dimensions and native link when reopened', async () => {
    const f = nestedPrefabFixture();
    const source = f.sourceFor('catalog-source');
    Object.freeze(source.scale); Object.freeze(source.ui);
    const selected = (frame, intrinsicSize) => prefabSpec('catalog-slot', 'catalog-source', {
        prefab: { name: 'ReusableControl', uuid: 'catalog-source', url: 'db://assets/public/ReusableControl.prefab' },
        prefabFitToFrame: true, prefabScale: undefined, frame, intrinsicSize,
        children: [makeSpec({ figmaId: 'replaced-design-child' })],
    });
    const first = await f.import([selected({ x: 10, y: 15, width: 200, height: 100 },
        { width: 80.1234, height: 90.4567 })], 1.25);
    const instance = f.root.children[0];
    assert.equal(instance.name, 'Prefab slot');
    assert.equal(instance.parent, f.root);
    assert.deepEqual(instance.children.map(child => child.name), ['Authored child']);
    assert.equal(first.nodeMap['catalog-slot'], instance.uuid);
    const instanceId = instance._prefab.instance.fileId;
    assert.equal(first.prefabSync.nodeFileIds['catalog-slot'], instanceId);
    assert.deepEqual(first.prefabSync.prefabInstances[instanceId], {
        assetUuid: 'catalog-source', instanceFileId: instanceId, direct: true,
    });
    assert.equal(first.prefabSync.managedNodeFileIds.includes('sourceRootFileId'), false);
    assert.equal(first.prefabSync.managedComponentFileIds.includes('sourceTransformFileId'), false);
    assert.deepEqual(instance.getComponent(UITransform).contentSize, { width: 100.15, height: 113.07 });
    assert.deepEqual(instance.scale, { x: 1.5, y: 0.75, z: 1 });
    assert.deepEqual(instance.getComponent(UITransform).anchorPoint, { x: 0.2, y: 0.8 });
    assert.equal(instance.getComponent(f.AuthoredScript).value, 'authored');
    assert.equal(first.nodeMap['replaced-design-child'], undefined);
    assert.equal(first.warnings, undefined);
    instance.getComponent(f.AuthoredScript).value = 'instance override';
    instance.uuid = 'reopened-direct-catalog';
    const repeated = await f.import([selected({ x: 8, y: 9, width: 333.337, height: 222.222 })], 0.5);
    assert.equal(f.root.children[0], instance);
    assert.equal(repeated.nodeMap['catalog-slot'], instance.uuid);
    assert.equal(f.calls.length, 1);
    assert.deepEqual(instance.getComponent(UITransform).contentSize, { width: 166.67, height: 111.11 });
    assert.equal(instance.getComponent(f.AuthoredScript).value, 'instance override');
    assert.deepEqual(repeated.prefabSync.prefabInstances, first.prefabSync.prefabInstances);
    assert.equal(repeated.warnings, undefined);
    assert.deepEqual(f.sourceLoads, [], 'dimension fitting does not request or apply a Figma mother Scale');
    assert.deepEqual(source.ui, { width: 72, height: 48 });
    assert.deepEqual(source.scale, { x: 1.5, y: 0.75, z: 1 });
});

test('catalog imports replace the previous wrapper, switch the linked asset, and restore editable Figma children', async () => {
    const f = nestedPrefabFixture();
    const before = prefabSpec('catalog-slot', 'catalog-source');
    await f.import([before]);
    const wrapper = f.root.children[0];
    const oldInstance = wrapper.children[0];
    const selected = (uuid) => prefabSpec('catalog-slot', uuid, { prefabFitToFrame: true, name: 'My list' });
    await f.import([selected('catalog-source')]);
    assert.equal(f.root.children.length, 1);
    assert.equal(wrapper.parent, null);
    assert.equal(oldInstance.parent, null);
    const firstInstance = f.root.children[0];
    assert.equal(firstInstance.name, 'My list');
    await f.import([selected('alternate-catalog')]);
    assert.equal(f.root.children.length, 1);
    assert.equal(firstInstance.parent, null);
    const activeInstance = f.root.children[0];
    assert.equal(activeInstance._prefab.asset.uuid, 'alternate-catalog');
    assert.equal(activeInstance.name, 'My list');
    const result = await f.import([makeSpec({ figmaId: 'catalog-slot', name: 'My list',
        children: [makeSpec({ figmaId: 'editable-child', name: 'Text and images' })] })]);
    assert.equal(f.root.children.length, 1);
    assert.equal(activeInstance.parent, null);
    assert.equal(f.root.children[0].name, 'My list');
    assert.equal(f.root.children[0].children[0].name, 'Text and images');
    assert.equal(result.prefabSync.prefabInstances, undefined);
});

test('direct catalog instances with shared template fileIds have independent identities and are removed as a unit', async () => {
    const f = nestedPrefabFixture();
    const selected = (id) => prefabSpec(id, 'catalog-source', { prefabFitToFrame: true, name: id });
    const first = await f.import([selected('First list'), selected('Second list')]);
    const [one, two] = f.root.children;
    assert.equal(one._prefab.fileId, two._prefab.fileId);
    assert.notEqual(first.prefabSync.nodeFileIds['First list'], first.prefabSync.nodeFileIds['Second list']);
    const inner = one.children[0];
    await f.import([selected('Second list')]);
    assert.deepEqual(f.root.children, [two]);
    assert.ok(!inner.parent || inner.parent === one, 'the removed instance does not leave its template children in the host');
    assert.equal(f.calls.length, 2);
});

test('a scene-only catalog root is linked directly and its template components stay protected in the import review', async () => {
    const f = nestedPrefabFixture();
    const originalLoad = Module._load;
    const originalCce = global.cce;
    global.cce = { SceneFacadeManager: { createNode: f.environment.createPrefabNode } };
    Module._load = function load(request, parent, isMain) {
        return request === 'cc' ? f.environment.cc : originalLoad.call(this, request, parent, isMain);
    };
    try {
        const spec = prefabSpec('catalog-root', 'catalog-source', { prefabFitToFrame: true, isRoot: true });
        const result = await methods.importDocument({
            packageName: 'figma-importer-cocos', fileKey: 'file-key', rootName: 'Prefab',
            rootFrame: spec.frame, scale: 1, updateExisting: false, existingMap: {}, roots: [spec],
            reviewId: 'direct-catalog-review',
        });
        const [instance] = f.root.children;
        assert.equal(f.root.children.length, 1);
        assert.equal(instance.name, 'Prefab slot');
        assert.equal(result.rootUuid, instance.uuid);
        assert.equal(result.nodeMap[spec.figmaId], instance.uuid);
        assert.equal(result.reviewAfter.nodes[0].prefab.assetUuid, 'catalog-source');
        assert.ok(result.reviewAfter.nodes.flatMap(node => node.components).every(component => !component.managed));
    } finally {
        Module._load = originalLoad;
        global.cce = originalCce;
    }
});

test('public Adapter applies the literal Figma spacing and restores the template value on reuse', async () => {
    const f = nestedPrefabFixture();
    const { COMMON_LIST_PREFABS } = require('../dist/common-list');
    const selected = COMMON_LIST_PREFABS.find(({ name }) => name === 'CommonListAdapter');
    const defaults = { scrollManager: { orientation: 0 }, viewManager: { spacing: 6 }, layoutManager: { spacing: 6 } };
    const source = f.sourceFor('adapter-prefab');
    const getSourceComponent = source.getComponent;
    source.getComponent = (type) => type === selected.name ? defaults : getSourceComponent.call(source, type);
    const create = f.environment.createPrefabNode;
    const live = structuredClone(defaults);
    for (const manager of [live.viewManager, live.layoutManager]) {
        manager._spacing = manager.spacing;
        Object.defineProperty(manager, 'spacing', {
            get() { return this._spacing; },
            set(value) { this._spacing = value; },
        });
    }
    f.environment.cc.Prefab = { _utils: { PropertyOverrideInfo: class {}, TargetInfo: class {} } };
    f.environment.createPrefabNode = async (options) => {
        const uuid = await create(options);
        const instance = f.root.children.find((node) => node.uuid === uuid);
        instance._prefab.instance.propertyOverrides = [];
        live.node = instance;
        live.__prefab = { fileId: 'adapter-component' };
        const getComponent = instance.getComponent;
        instance.getComponent = (type) => type === selected.name ? live : getComponent.call(instance, type);
        return uuid;
    };
    const slot = (spacing) => prefabSpec('list-slot', 'adapter-prefab', {
        prefab: { ...selected, uuid: 'adapter-prefab' }, prefabFitToFrame: true, commonListSpacing: spacing,
    });
    await f.import([slot({ primary: 18, y: 18 })], 2);
    assert.equal(live.viewManager.spacing, 18);
    assert.equal(live.layoutManager.spacing, 6);
    assert.deepEqual(f.sourceLoads, []);
    const instance = f.root.children[0];
    const [override] = instance._prefab.instance.propertyOverrides;
    assert.deepEqual(override.targetInfo.localID, ['adapter-component']);
    assert.deepEqual(override.propertyPath, ['viewManager', '_spacing']);
    assert.equal(override.value, 18);
    await f.import([slot(undefined)], 2);
    assert.equal(f.root.children[0], instance);
    assert.equal(live.viewManager.spacing, 6);
    assert.equal(defaults.viewManager.spacing, 6);
    assert.deepEqual(instance._prefab.instance.propertyOverrides, []);
    assert.deepEqual(f.sourceLoads, ['adapter-prefab']);
});

function makeSpec(overrides = {}) {
    return {
        figmaId: overrides.figmaId ?? '15:193',
        name: overrides.name ?? 'Layer',
        figmaType: overrides.figmaType ?? 'FRAME',
        action: overrides.action ?? 'generate',
        kind: overrides.kind ?? 'node',
        frame: overrides.frame ?? { x: 0, y: 0, width: 100, height: 80 },
        intrinsicSize: overrides.intrinsicSize,
        isRoot: overrides.isRoot,
        relativeTransform: overrides.relativeTransform,
        rotation: overrides.rotation ?? 0,
        worldRotation: overrides.worldRotation,
        opacity: overrides.opacity ?? 1,
        visible: overrides.visible ?? true,
        clipsContent: overrides.clipsContent ?? false,
        cornerRadii: [0, 0, 0, 0],
        fills: overrides.fills ?? [],
        strokes: overrides.strokes ?? [],
        strokeWeight: overrides.strokeWeight ?? 0,
        layout: {
            itemSpacing: 0,
            counterSpacing: 0,
            paddingLeft: 0,
            paddingRight: 0,
            paddingTop: 0,
            paddingBottom: 0,
            ...(overrides.layout ?? {}),
        },
        children: overrides.children ?? [],
        sprite: overrides.sprite,
        prefab: overrides.prefab,
        prefabFitToFrame: overrides.prefabFitToFrame,
        commonListSpacing: overrides.commonListSpacing,
        prefabScale: overrides.prefabScale,
        prefabScaleWarning: overrides.prefabScaleWarning,
        aliasFigmaIds: overrides.aliasFigmaIds,
        flattenBoundary: overrides.flattenBoundary,
        overflowDirection: overrides.overflowDirection,
        characters: overrides.characters,
        textStyle: overrides.textStyle,
        fontUuid: overrides.fontUuid,
    };
}

function fakeCocos() {
    const scene = new FakeNode('Scene');
    const canvas = new FakeNode('Canvas');
    canvas.addComponent(Canvas);
    const canvasTransform = canvas.addComponent(UITransform);
    canvasTransform.setAnchorPoint(0.5, 0.5);
    canvasTransform.setContentSize(640, 1136);
    scene.addChild(canvas);
    return {
        scene,
        canvas,
        cc: {
            director: { getScene: () => scene },
            Node: FakeNode,
            UITransform,
            Canvas,
            Camera,
            Graphics,
            Sprite,
            Label,
            RichText,
            TTFFont,
            BitmapFont,
            LabelOutline,
            Layout,
            ScrollView,
            Mask,
            Button,
            Widget,
            UIOpacity,
            Vec3: class Vec3 {
                constructor(x, y, z) {
                    this.x = x;
                    this.y = y;
                    this.z = z;
                }
            },
            Color: class Color {
                constructor(r = 0, g = 0, b = 0, a = 255) {
                    this.r = r;
                    this.g = g;
                    this.b = b;
                    this.a = a;
                }
            },
            Size: class Size {},
            assetManager: {
                loadAny(request, callback) {
                    if (request.uuid === 'bitmap-font') {
                        callback(null, new BitmapFont());
                        return;
                    }
                    if (request.uuid === 'mapped-font') {
                        callback(null, new TTFFont());
                        return;
                    }
                    const trimmed = request.uuid === 'trimmed-sprite-frame';
                    if (['full-sliced-frame', 'compact-sliced-frame'].includes(request.uuid)) {
                        const compact = request.uuid === 'compact-sliced-frame';
                        const width = compact ? 26 : 488;
                        const height = compact ? 26 : 472;
                        callback(null, { width, height, rect: { width, height }, originalSize: { width, height },
                            insetLeft: 12, insetRight: 12, insetTop: 12, insetBottom: 12 });
                        return;
                    }
                    if (request.uuid === 'overflow-sprite-frame') {
                        callback(null, {
                            width: 149,
                            height: 132,
                            rect: { width: 149, height: 132 },
                            originalSize: { width: 149, height: 132 },
                        });
                        return;
                    }
                    callback(null, {
                        insetLeft: request.uuid === 'existing-sliced-frame' ? 4 : 0,
                        width: 24,
                        height: 16,
                        rect: { width: 24, height: 16 },
                        originalSize: trimmed
                            ? { width: 30, height: 20 }
                            : { width: 24, height: 16 },
                    });
                },
            },
        },
    };
}

global.Editor = {
    App: { path: process.cwd() },
    Message: { send() {} },
};

const { methods } = require('../dist/scene');

function maskPrefabFixture() {
    const environment = fakeCocos();
    const context = {
        prefabUuid: 'mask-prefab', rootFileId: 'mask-root',
        existingNodeFileIds: { 'mask-root': 'mask-root' },
        managedNodeFileIds: ['mask-root'], managedComponentFileIds: ['mask-root-transform'],
        managedHelperFileIds: [],
    };
    environment.canvas._prefab = {
        fileId: context.rootFileId, root: environment.canvas, asset: { uuid: context.prefabUuid },
    };
    environment.canvas.getComponent(UITransform).__prefab = { fileId: 'mask-root-transform' };
    const spec = makeSpec({
        figmaId: 'mask-root', name: 'MaskRoot', isRoot: true, clipsContent: true,
        children: [makeSpec({
            figmaId: 'clip', name: 'Clip', clipsContent: true,
            children: [makeSpec({ figmaId: 'leaf', name: 'Leaf' })],
        })],
    });
    let nextContext = context;
    return {
        environment, spec,
        async import() {
            const result = await importWithPrefabContext(environment, spec, nextContext);
            nextContext = { ...context, ...result.prefabSync, existingNodeFileIds: result.prefabSync.nodeFileIds };
            return result;
        },
    };
}

test('Prefab Mask ownership remains stable across repeat, cancel and re-enable clipping', async () => {
    const fixture = maskPrefabFixture();
    const first = await fixture.import();
    const root = fixture.environment.canvas;
    const clip = root.getChildByName('Clip');
    const oldMask = clip.getComponent(Mask);
    const oldGraphics = clip.getComponent(Graphics);
    assert.equal(root.getComponent(Mask), null);
    assert.equal(oldMask.type, Mask.Type.GRAPHICS_RECT);
    assert.ok(first.prefabSync.managedComponentFileIds.includes(oldMask.__prefab.fileId));
    class ManualScript extends Component {}
    const manual = clip.addComponent(ManualScript);
    manual.__prefab = { fileId: 'manual-script' };
    await fixture.import();
    assert.equal(clip.getComponent(Mask), oldMask);
    assert.equal(clip.components.filter((item) => item instanceof Mask).length, 1);
    assert.equal(clip.getComponent(Graphics), oldGraphics);
    assert.equal(oldGraphics.lastShape, 'rectangle');
    fixture.spec.children[0].clipsContent = false;
    const removed = await fixture.import();
    assert.equal(clip.getComponent(Mask), null);
    assert.equal(clip.getComponent(Graphics), null);
    assert.equal(removed.prefabSync.managedComponentFileIds.includes(oldMask.__prefab.fileId), false);
    assert.equal(removed.prefabSync.managedComponentFileIds.includes(oldGraphics.__prefab.fileId), false);
    await fixture.import();
    fixture.spec.children[0].clipsContent = true;
    await fixture.import();
    assert.equal(clip.components.filter((item) => item instanceof Mask).length, 1);
    assert.equal(clip.components.filter((item) => item instanceof Graphics).length, 1);
    assert.equal(clip.getComponent(ManualScript), manual);
});

for (const replacedType of [Mask, Graphics]) {
    test(`Prefab preserves manually replaced ${replacedType.name} and refuses ownership takeover`, async () => {
        const fixture = maskPrefabFixture();
        await fixture.import();
        const clip = fixture.environment.canvas.getChildByName('Clip');
        const previous = clip.getComponent(replacedType);
        clip.removeComponent(previous);
        const manual = clip.addComponent(replacedType);
        manual.__prefab = { fileId: 'manual-component' };
        fixture.spec.children[0].clipsContent = false;
        await assert.rejects(fixture.import(), /不是 Figma Importer 创建的/);
        assert.equal(clip.getComponent(replacedType), manual);
    });
}

for (const figmaType of ['FRAME', 'ELLIPSE']) {
    test(`hidden ${figmaType} Mask can activate later and reimport without orphan Graphics`, async () => {
        const fixture = maskPrefabFixture();
        fixture.spec.visible = false; // active child, inactive ancestor
        fixture.spec.children[0].figmaType = figmaType;
        const result = await fixture.import();
        const clip = fixture.environment.canvas.getChildByName('Clip');
        const mask = clip.getComponent(Mask);
        const graphics = clip.getComponent(Graphics);
        assert.equal(mask.subComp, null);
        assert.equal(mask.type, figmaType === 'ELLIPSE' ? 1 : 0);
        assert.equal(fixture.environment.canvas.active, false);
        assert.ok(result.prefabSync.managedComponentFileIds.includes(graphics.__prefab.fileId));
        fixture.environment.canvas.active = true;
        mask.onLoad(); // model the engine's normal later activation
        assert.equal(mask.subComp, graphics);
        assert.equal(graphics.stencilStage, 1);
        await fixture.import();
        assert.equal(clip.getComponent(Graphics), graphics);
    });
}

test('hidden root ScrollView keeps only its child viewport rectangular Mask', async () => {
    const fixture = maskPrefabFixture();
    fixture.spec.kind = 'scrollView';
    fixture.spec.visible = false;
    await fixture.import();
    const root = fixture.environment.canvas;
    const mask = root.getChildByName('view').getComponent(Mask);
    assert.equal(root.getComponent(Mask), null);
    assert.equal(mask.type, 0);
    assert.equal(mask.inverted, false);
    assert.equal(mask.subComp, null);
    await fixture.import();
    assert.equal(root.getChildByName('view').getComponent(Mask), mask);
});

test('hidden tiled ellipse uses only the helper Mask and retains owned Graphics', async () => {
    const fixture = maskPrefabFixture();
    fixture.spec.children[0] = makeSpec({
        figmaId: 'clip', name: 'Clip', visible: false, action: 'render',
        kind: 'sprite', figmaType: 'ELLIPSE',
        sprite: { uuid: 'sprite-frame', url: 'db://assets/tile.png', tiled: true, sliced: false },
    });
    await fixture.import();
    const clip = fixture.environment.canvas.getChildByName('Clip');
    const helper = clip.getChildByName('__FigmaTiledMask');
    const mask = helper.getComponent(Mask);
    assert.equal(clip.active, false);
    assert.equal(clip.getComponent(Mask), null);
    assert.equal(mask.type, 1);
    assert.equal(mask.subComp, null);
    await fixture.import();
    assert.equal(helper.getComponent(Mask), mask);
    assert.equal(helper.components.filter((item) => item instanceof Graphics).length, 1);
});

test('scene-only updates refuse an unowned manual Mask before changing the node', async () => {
    const spec = makeSpec({ figmaId: 'manual-mask-root', name: 'ManualMaskRoot', isRoot: true });
    const environment = await importWithFakeCocos(spec);
    const node = environment.canvas.getChildByName('ManualMaskRoot');
    const manualMask = node.addComponent(Mask);
    const manualGraphics = node.getComponent(Graphics);
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        return request === 'cc' ? environment.cc : originalLoad.call(this, request, parent, isMain);
    };
    try {
        await assert.rejects(methods.importDocument({
            packageName: 'figma-importer-cocos', fileKey: 'file-key', rootName: 'Test',
            rootFrame: spec.frame, scale: 1, updateExisting: true,
            existingMap: environment.result.nodeMap,
            roots: [{ ...spec, name: 'ShouldNotRename' }],
        }), /缺少导入器归属记录/);
        assert.equal(node.name, 'ManualMaskRoot');
        assert.equal(node.getComponent(Mask), manualMask);
        assert.equal(node.getComponent(Graphics), manualGraphics);
    } finally {
        Module._load = originalLoad;
    }
});

test('Mask decision logs distinguish root exclusion and helper viewport creation', async () => {
    const fixture = maskPrefabFixture();
    fixture.spec.kind = 'scrollView';
    const events = [];
    const originalLog = console.log;
    console.log = (label, data) => {
        if (label === '[Figma Importer Mask 决策]') events.push(JSON.parse(data));
    };
    try {
        await fixture.import();
    } finally {
        console.log = originalLog;
    }
    assert.ok(events.some((event) => event.figmaId === 'mask-root' && event.target === 'node'
        && !event.shouldMask && event.reason === 'import-root'));
    assert.ok(events.some((event) => event.figmaId === 'mask-root' && event.target === 'scroll-view'
        && event.shouldMask && event.maskType === 'rectangle'));
});

async function importWithFakeCocos(spec, scale = 1, reviewId) {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') {
            return environment.cc;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        const result = await methods.importDocument({
            reviewId,
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: { x: 0, y: 0, width: 100, height: 80 },
            scale,
            updateExisting: false,
            existingMap: {},
            centerInCanvas: true,
            roots: [spec],
        });
        return { ...environment, result };
    } finally {
        Module._load = originalLoad;
    }
}

async function importWithPrefabContext(environment, spec, prefabContext, scale = 1) {
    const originalLoad = Module._load;
    const originalCce = global.cce;
    const prefabRoot = environment.canvas;
    let nextFileId = environment.nextFileId ?? 1;
    global.cce = {
        SceneFacadeManager: {
            queryMode: () => 'prefab',
            queryCurrentSceneUuid: () => environment.reportedPrefabUuid ?? prefabContext.prefabUuid,
            createNode: environment.createPrefabNode,
        },
        Scene: { rootNode: prefabRoot },
        Prefab: {
            onAddNode(node) {
                node._prefab ??= {
                    fileId: `managedNodeFile${nextFileId++}`,
                    root: prefabRoot,
                    asset: { uuid: prefabContext.prefabUuid },
                };
            },
            onAddComponent(component) {
                component.__prefab ??= { fileId: `managedCompFile${nextFileId++}` };
            },
        },
    };
    const originalOnAddChild = FakeNode.onAddChild;
    const originalOnAddComponent = FakeNode.onAddComponent;
    if (environment.autoAssignPrefabInfo) {
        FakeNode.onAddChild = (node) => global.cce.Prefab.onAddNode(node);
        FakeNode.onAddComponent = (component) => global.cce.Prefab.onAddComponent(component);
    }
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') {
            return environment.cc;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        const result = await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Prefab',
            rootFrame: spec.frame,
            scale,
            updateExisting: true,
            existingMap: {},
            roots: [spec],
            prefabContext,
        });
        environment.nextFileId = nextFileId;
        return result;
    } finally {
        FakeNode.onAddChild = originalOnAddChild;
        FakeNode.onAddComponent = originalOnAddComponent;
        Module._load = originalLoad;
        global.cce = originalCce;
    }
}

test('rounds imported frame sizes after scaling without rounding node positions or text metrics', async () => {
    for (const kind of ['node', 'label', 'richText']) {
        const root = makeSpec({
            frame: { x: 0, y: 0, width: 200, height: 100 },
            children: [makeSpec({
                figmaId: `rounded-${kind}`,
                name: 'FractionalFrame',
                kind,
                figmaType: kind === 'node' ? 'FRAME' : 'TEXT',
                frame: { x: 10.1234, y: 5.6789, width: 20.1234, height: 10.5678 },
                characters: 'AB',
                textStyle: { fontSize: 17.89, lineHeightPx: 23.4, textAutoResize: 'WIDTH_AND_HEIGHT' },
            })],
        });
        root.children[0].parentFrame = root.frame;
        const environment = await importWithFakeCocos(root, 1.25);
        const child = environment.canvas.children[0].children[0];
        const transform = child.getComponent(UITransform);
        assert.deepEqual(transform.contentSize, { width: 25.15, height: 13.21 }, kind);
        assert.ok(Math.abs(child.position.x - (-99.768625)) < 1e-9, kind);
        assert.ok(Math.abs(child.position.y - 48.7965) < 1e-9, kind);
        const text = child.getComponent(Label) ?? child.getComponent(RichText);
        if (text) {
            assert.equal(text.fontSize, 17.89, kind);
            assert.equal(text.lineHeight, 23.4, kind);
        }
        if (kind === 'label') {
            text.updateRenderData();
            assert.equal(text.overflow, Label.Overflow.NONE);
            assert.ok(Math.abs(transform.height - 29.484) < 1e-9);
            assert.notEqual(transform.height, 29.48, 'runtime Label auto-size must not be locked or rounded');
        }
    }
});

test('import completion captures the real before/after tree and generated component ownership', async () => {
    const environment = await importWithFakeCocos(makeSpec({
        name: 'Review Root', action: 'generate', kind: 'node',
        children: [makeSpec({ figmaId: 'review-label', name: 'Label', figmaType: 'TEXT', kind: 'label',
            characters: 'Hello', textStyle: { fontSize: 16, lineHeightPx: 20 } })],
    }), 1, 'actual-import-review');
    const { reviewBefore, reviewAfter } = environment.result;
    assert.equal(reviewBefore.nodes.length, 0);
    assert.equal(reviewAfter.nodes.length, 2);
    assert.equal(reviewAfter.nodes[1].name, 'Label');
    assert.ok(reviewAfter.nodes[1].components.some((component) => component.type === 'Label' && component.managed));
    const refreshed = methods.refreshReviewAfter({ id: 'actual-import-review' });
    assert.equal(refreshed.rootUuid, environment.result.rootUuid);
});

test('does not add a clipping Mask to a terminal Sprite layer', async () => {
    const environment = await importWithFakeCocos(makeSpec({
        action: 'render',
        kind: 'sprite',
        clipsContent: true,
        sprite: { uuid: 'sprite-frame', url: 'db://assets/red.png', sliced: false },
    }));
    const imported = environment.canvas.children[0];

    assert.ok(imported.getComponent(Sprite));
    assert.equal(imported.getComponent(Mask), null);
    assert.equal(imported.getComponent(Graphics), null);
});

test('normalizes legacy merge and svg SceneSpecs to terminal Sprite or Button nodes', async () => {
    const cases = [
        {
            action: 'merge',
            kind: 'scrollView',
            figmaType: 'FRAME',
            expectedButton: false,
        },
        {
            action: 'svg',
            kind: 'button',
            figmaType: 'FRAME',
            expectedButton: true,
        },
        {
            action: 'merge',
            kind: 'label',
            figmaType: 'TEXT',
            expectedButton: false,
        },
    ];
    for (const [index, legacy] of cases.entries()) {
        const childId = `legacy-child-${index}`;
        const environment = await importWithFakeCocos(makeSpec({
            figmaId: `legacy-root-${index}`,
            name: `Legacy ${legacy.action}`,
            action: legacy.action,
            kind: legacy.kind,
            figmaType: legacy.figmaType,
            layout: { mode: 'VERTICAL' },
            sprite: { uuid: `legacy-sprite-${index}`, url: `db://assets/legacy-${index}.png`, sliced: false },
            children: [makeSpec({ figmaId: childId, name: 'MustNotImport' })],
        }));
        const imported = environment.canvas.children[0];

        assert.ok(imported.getComponent(Sprite), `${legacy.action} should use Sprite`);
        assert.equal(imported.getComponent(Label), null);
        assert.equal(imported.getComponent(Graphics), null);
        assert.equal(imported.getComponent(ScrollView), null);
        assert.equal(imported.getComponent(Layout), null);
        assert.equal(Boolean(imported.getComponent(Button)), legacy.expectedButton);
        assert.equal(imported.children.length, 0);
        assert.equal(environment.result.nodeMap[childId], undefined);
    }
});

test('does not build descendants carried by a terminal transform SceneSpec', async () => {
    const childId = 'transform-child';
    const environment = await importWithFakeCocos(makeSpec({
        figmaId: 'transform-root',
        name: 'TransformOnly',
        action: 'transform',
        kind: 'node',
        children: [makeSpec({ figmaId: childId, name: 'MustNotImport' })],
    }));
    const imported = environment.canvas.children[0];

    assert.equal(imported.children.length, 0);
    assert.equal(environment.result.nodeMap[childId], undefined);
});

test('empty imports only the named frame and its geometry for text, vector and visual containers', async () => {
    for (const figmaType of ['TEXT', 'VECTOR', 'FRAME']) {
        const child = makeSpec({
            figmaId: 'slot', name: 'My slot', figmaType, action: 'empty', kind: 'button',
            frame: { x: 10, y: 6, width: 30, height: 40 }, intrinsicSize: { width: 20, height: 10 },
            relativeTransform: [[0, -1, 30], [1, 0, 6]], rotation: -90, visible: false,
            opacity: 0.4, clipsContent: true, layout: { mode: 'HORIZONTAL' },
            fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 } }], characters: 'Skip me',
            sprite: { uuid: 'unused', tiled: true }, prefab: { uuid: 'ignored' }, prefabFitToFrame: true,
            aliasFigmaIds: ['old-fold'], children: [makeSpec({ figmaId: 'ignored-child' })],
        });
        const root = makeSpec({ figmaId: 'root', isRoot: true, children: [child, makeSpec({ figmaId: 'other' })] });
        const { canvas, result } = await importWithFakeCocos(root, 2);
        const slot = canvas.children[0].getChildByName('My slot');
        assert.deepEqual(slot.components.map(c => c.constructor), [UITransform]);
        assert.deepEqual(slot.getComponent(UITransform).contentSize, { width: 40, height: 20 });
        assert.deepEqual(slot.getComponent(UITransform).anchorPoint, { x: 0.5, y: 0.5 });
        assert.deepEqual([slot.position.x, slot.position.y, slot.euler.z], [-50, 48, -90]);
        assert.equal(slot.active, false);
        assert.equal(slot.children.length, 0);
        assert.equal(result.nodeMap.slot, slot.uuid);
        assert.ok(result.nodeMap.other);
        assert.equal(result.nodeMap['ignored-child'], undefined);
        assert.equal(result.nodeMap['old-fold'], undefined);
    }
});

test('scene empty drops generated descendants and folded aliases while retaining manual children and scripts', async (t) => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    t.mock.method(Module, '_load', function load(request, ...args) {
        return request === 'cc' ? environment.cc : originalLoad.call(this, request, ...args);
    });
    const run = (spec, existingMap = {}) => methods.importDocument({
        packageName: 'figma-importer-cocos', fileKey: 'file-key', rootName: 'Test', rootFrame: spec.frame,
        scale: 1, updateExisting: true, existingMap, roots: [spec],
    });
    const layered = makeSpec({ figmaId: 'slot', kind: 'button', aliasFigmaIds: ['background'],
        sprite: { uuid: 'bg-frame' }, children: [makeSpec({ figmaId: 'caption', figmaType: 'TEXT' })] });
    const first = await run(layered);
    const slot = environment.canvas.children[0];
    const caption = slot.children[0];
    const manual = new FakeNode('Manual');
    caption.addChild(manual);
    class ManualScript extends Component {}
    const script = slot.addComponent(ManualScript);
    assert.equal(first.nodeMap.background, slot.uuid);
    const second = await run(makeSpec({ figmaId: 'slot', name: 'Slot', action: 'empty' }), first.nodeMap);
    assert.deepEqual(second.nodeMap, { __root__: slot.uuid, slot: slot.uuid });
    assert.equal(caption.parent, null);
    assert.deepEqual(slot.children, [manual]);
    assert.deepEqual(slot.components, [slot.getComponent(UITransform), script]);
    assert.equal(slot.name, 'Slot');
    const restored = await run(layered, second.nodeMap);
    assert.equal(restored.nodeMap.background, slot.uuid);
    assert.ok(slot.getComponent(Sprite));
    assert.ok(slot.getComponent(Button));
    assert.equal(slot.children.filter(child => child.uuid === restored.nodeMap.caption).length, 1);
    assert.equal(manual.parent, slot);
    const restoredCaption = slot.children.find(child => child.uuid === restored.nodeMap.caption);
    const childScript = restoredCaption.addComponent(ManualScript);
    await assert.rejects(run(makeSpec({ figmaId: 'slot', action: 'empty' }), restored.nodeMap), /含有手工组件/);
    assert.equal(restoredCaption.getComponent(ManualScript), childScript);
    assert.equal(restoredCaption.parent, slot);
});

test('Prefab empty removes ScrollView helpers and deferred components, keeping only the frame fileIds', async () => {
    const f = nestedPrefabFixture();
    const source = makeSpec({ figmaId: 'slot', name: 'Scroll', kind: 'scrollView', opacity: 0.4,
        children: [makeSpec({ figmaId: 'old-child' })] });
    const initial = await f.import([source]);
    const slot = f.root.children[0];
    const oldView = slot.getChildByName('view');
    const frame = slot.getComponent(UITransform);
    assert.ok(slot.getComponent(UIOpacity));
    assert.ok(initial.prefabSync.managedHelperFileIds.length);
    const empty = makeSpec({ figmaId: 'slot', name: 'Empty', action: 'empty',
        frame: { x: 0, y: 0, width: 250, height: 160 } });
    FakeNode.deferComponentRemoval = true;
    try {
        const result = await f.import([empty]);
        assert.equal(slot.getComponent(UITransform), frame);
        assert.deepEqual(frame.contentSize, { width: 250, height: 160 });
        assert.deepEqual(slot.components, [frame]);
        assert.equal(slot.children.length, 0);
        assert.equal(oldView.parent, null);
        assert.equal(result.prefabSync.nodeFileIds.slot, initial.prefabSync.nodeFileIds.slot);
        assert.equal(result.prefabSync.nodeFileIds['old-child'], undefined);
        assert.deepEqual(result.prefabSync.managedHelperFileIds, []);
        assert.deepEqual(new Set(result.prefabSync.managedComponentFileIds),
            new Set(['attachmentRootTransform', frame.__prefab.fileId]));
    } finally {
        FakeNode.deferComponentRemoval = false;
    }
    const restored = await f.import([source]);
    assert.ok(restored.nodeMap['old-child']);
    assert.equal(f.root.children[0], slot);
    assert.ok(slot.getComponent(ScrollView));
});

test('repeatedly switching a referenced Prefab or public List to empty and back keeps exactly one slot', async () => {
    for (const direct of [false, true]) {
        const f = nestedPrefabFixture();
        const source = prefabSpec('slot', 'test-source', { prefabFitToFrame: direct });
        const empty = makeSpec({ figmaId: 'slot', name: 'Slot', action: 'empty' });
        await f.import([source]);
        for (let cycle = 1; cycle <= 2; cycle++) {
            const instance = direct ? f.root.children[0] : f.root.children[0].children[0];
            const result = await f.import([empty]);
            assert.equal(instance.parent, null);
            assert.equal(f.root.children.length, 1);
            const slot = f.root.children[0];
            assert.equal(slot.name, 'Slot');
            assert.equal(slot.children.length, 0);
            assert.deepEqual(slot.components.map(c => c.constructor), [UITransform]);
            assert.equal(result.prefabSync.prefabInstances, undefined);
            assert.equal(result.nodeMap.slot, slot.uuid);
            const repeated = await f.import([empty]);
            assert.equal(repeated.created, 0);
            assert.deepEqual(repeated.prefabSync, result.prefabSync);
            assert.equal(f.calls.length, cycle);
            const restored = await f.import([source]);
            assert.equal(f.root.children.length, 1);
            assert.equal(Object.keys(restored.prefabSync.prefabInstances).length, 1);
            const current = direct ? f.root.children[0] : f.root.children[0].children[0];
            assert.equal(current._prefab.asset.uuid, 'test-source');
            assert.equal(f.calls.length, cycle + 1);
        }
    }
});

test('reopened Prefab switches a folded Label to empty and back without losing manual descendants', async () => {
    const f = nestedPrefabFixture();
    const folded = makeSpec({ figmaId: 'host', kind: 'label', characters: 'Title',
        aliasFigmaIds: ['caption'], flattenBoundary: true });
    const layered = makeSpec({ figmaId: 'host', children: [
        makeSpec({ figmaId: 'caption', figmaType: 'TEXT', characters: 'Title' }),
    ] });
    const empty = makeSpec({ figmaId: 'host', action: 'empty' });
    const first = await f.import([layered]);
    const host = f.root.children[0];
    const manual = new FakeNode('Manual icon');
    host.children[0].addChild(manual);
    for (let cycle = 1; cycle <= 2; cycle++) {
        const cleared = await f.import([empty]);
        assert.equal(cleared.prefabSync.nodeFileIds.host, first.prefabSync.nodeFileIds.host);
        assert.equal(cleared.prefabSync.nodeFileIds.caption, undefined);
        assert.deepEqual(host.children, [manual]);
        assert.equal(manual.lastKeepWorldTransform, true);
        host.uuid = 'reopened-' + cycle;
        const promoted = await f.import([folded]);
        assert.equal(promoted.nodeMap.caption, host.uuid);
        assert.ok(host.getComponent(Label));
        const clearedFold = await f.import([empty]);
        assert.equal(clearedFold.nodeMap.caption, undefined);
        assert.equal(clearedFold.prefabSync.nodeFileIds.caption, undefined);
        assert.equal(host.getComponent(Label), null);
        const expanded = await f.import([layered]);
        assert.notEqual(expanded.prefabSync.nodeFileIds.caption, first.prefabSync.nodeFileIds.host);
        assert.equal(host.children.length, 2);
        assert.ok(host.children[0].getComponent(Label));
        assert.equal(host.children[1], manual);
    }
});

test('imports Figma vector nodes as Sprite instead of Graphics', async () => {
    const environment = await importWithFakeCocos(makeSpec({
        figmaType: 'VECTOR',
        action: 'render',
        kind: 'sprite',
        sprite: { uuid: 'vector-frame', url: 'db://assets/vector.png', sliced: false },
    }));
    const imported = environment.canvas.children[0];

    assert.ok(imported.getComponent(Sprite));
    assert.equal(imported.getComponent(Graphics), null);
});

test('keeps a structural container as UITransform only', async () => {
    const environment = await importWithFakeCocos(makeSpec());
    const imported = environment.canvas.children[0];

    assert.ok(imported.getComponent(UITransform));
    assert.equal(imported.getComponent(Graphics), null);
    assert.equal(imported.components.length, 1);
});

test('removes Graphics when an existing visual node becomes a structural container', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') {
            return environment.cc;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        const visual = makeSpec({
            fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 } }],
        });
        const first = await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: visual.frame,
            scale: 1,
            updateExisting: false,
            existingMap: {},
            centerInCanvas: true,
            roots: [visual],
        });
        const imported = environment.canvas.children[0];
        assert.ok(imported.getComponent(Graphics));

        const structural = makeSpec();
        await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: structural.frame,
            scale: 1,
            updateExisting: true,
            existingMap: first.nodeMap,
            centerInCanvas: true,
            roots: [structural],
        });

        assert.equal(imported.getComponent(Graphics), null);
        assert.ok(imported.getComponent(UITransform));
        assert.equal(imported.components.length, 1);
    } finally {
        Module._load = originalLoad;
    }
});

test('adds Graphics only for a visible solid fill or a valid solid stroke', async () => {
    const cases = [
        {
            name: 'visible solid fill',
            overrides: {
                fills: [{ type: 'SOLID', visible: true, color: { r: 1, g: 0, b: 0 } }],
            },
            expected: true,
        },
        {
            name: 'visible solid stroke',
            overrides: {
                strokes: [{ type: 'SOLID', visible: true, color: { r: 0, g: 0, b: 0 } }],
                strokeWeight: 2,
            },
            expected: true,
        },
        {
            name: 'hidden fill',
            overrides: {
                fills: [{ type: 'SOLID', visible: false, color: { r: 1, g: 0, b: 0 } }],
            },
            expected: false,
        },
        {
            name: 'transparent fill',
            overrides: {
                fills: [{ type: 'SOLID', opacity: 0, color: { r: 1, g: 0, b: 0 } }],
            },
            expected: false,
        },
        {
            name: 'transparent fill color',
            overrides: {
                fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 0 } }],
            },
            expected: false,
        },
        {
            name: 'non-solid fill',
            overrides: {
                fills: [{ type: 'GRADIENT_LINEAR', visible: true }],
            },
            expected: false,
        },
        {
            name: 'zero-width stroke',
            overrides: {
                strokes: [{ type: 'SOLID', visible: true, color: { r: 0, g: 0, b: 0 } }],
                strokeWeight: 0,
            },
            expected: false,
        },
        {
            name: 'stroke without color',
            overrides: {
                strokes: [{ type: 'SOLID', visible: true }],
                strokeWeight: 2,
            },
            expected: false,
        },
    ];

    for (const [index, entry] of cases.entries()) {
        const environment = await importWithFakeCocos(makeSpec({
            figmaId: `graphics-case-${index}`,
            name: entry.name,
            ...entry.overrides,
        }));
        const imported = environment.canvas.children[0];
        assert.equal(Boolean(imported.getComponent(Graphics)), entry.expected, entry.name);
    }
});

test('keeps Graphics when a structural container needs Mask clipping', async () => {
    const root = makeSpec({
        clipsContent: true,
        children: [makeSpec({ figmaId: 'mask-child' })],
    });
    root.children[0].parentFrame = root.frame;
    const environment = await importWithFakeCocos(root);
    const imported = environment.canvas.children[0];

    assert.ok(imported.getComponent(Mask));
    assert.ok(imported.getComponent(Graphics));
});

test('does not clip the imported root but preserves nested container clipping', async () => {
    const child = makeSpec({
        figmaId: 'root-mask:child',
        name: 'ClippedChild',
        clipsContent: true,
        children: [makeSpec({ figmaId: 'root-mask:grandchild' })],
    });
    const root = makeSpec({
        figmaId: 'root-mask:root',
        isRoot: true,
        clipsContent: true,
        children: [child],
    });
    child.parentFrame = root.frame;
    child.children[0].parentFrame = child.frame;
    const environment = await importWithFakeCocos(root);
    const imported = environment.canvas.children[0];
    assert.equal(imported.getComponent(Mask), null);
    assert.equal(imported.getComponent(Graphics), null);
    assert.ok(imported.children[0].getComponent(Mask));
    assert.ok(imported.children[0].getComponent(Graphics));
});

test('does not auto-create Widget for Figma constraints', async () => {
    const spec = makeSpec({
        frame: { x: 10, y: 12, width: 40, height: 24 },
    });
    spec.constraints = { horizontal: 'MIN', vertical: 'MIN' };
    const environment = await importWithFakeCocos(spec);
    const imported = environment.canvas.children[0];

    assert.equal(imported.getComponent(Widget), null);
});

test('imports hidden Figma layers with their full subtree and keeps only hidden nodes inactive', async () => {
    const text = makeSpec({
        figmaId: 'inactive:text',
        name: 'txt_inactive_child',
        figmaType: 'TEXT',
        kind: 'label',
        frame: { x: 20, y: 20, width: 100, height: 24 },
        characters: '稍后显示',
        textStyle: { fontSize: 18, lineHeightPx: 22 },
        visible: true,
    });
    const hiddenPanel = makeSpec({
        figmaId: 'inactive:panel',
        name: 'panel_inactive',
        frame: { x: 10, y: 10, width: 140, height: 60 },
        visible: false,
        children: [text],
    });
    const root = makeSpec({
        figmaId: 'inactive:root',
        name: 'InactiveRoot',
        frame: { x: 0, y: 0, width: 200, height: 100 },
        children: [hiddenPanel],
    });
    hiddenPanel.parentFrame = root.frame;
    text.parentFrame = hiddenPanel.frame;

    const environment = await importWithFakeCocos(root);
    const importedRoot = environment.canvas.children[0];
    const importedPanel = importedRoot.children[0];
    const importedText = importedPanel.children[0];

    assert.equal(importedPanel.name, 'panel_inactive');
    assert.equal(importedPanel.active, false);
    assert.equal(importedText.name, 'txt_inactive_child');
    assert.equal(importedText.active, true);
    assert.ok(importedText.getComponent(Label));
});

for (const kind of ['label', 'richText']) {
    const bottom = { type: 'SOLID', visible: true, opacity: 1, color: { r: 1, g: 253 / 255, b: 218 / 255 } };
    const top = { type: 'SOLID', visible: true, opacity: 1, color: { r: 138 / 255, g: 134 / 255, b: 114 / 255 } };
    for (const [name, fills, expected] of [
        ['txt_tab_selected3 stacked fills', [bottom, top], [138, 134, 114, 255]],
        ['hidden top', [bottom, { ...top, visible: false }], [255, 253, 218, 255]],
        ['transparent top', [bottom, { ...top, opacity: 0 }], [255, 253, 218, 255]],
        ['transparent color', [bottom, { ...top, color: { ...top.color, a: 0 } }], [255, 253, 218, 255]],
        ['non-solid top', [bottom, { type: 'GRADIENT_LINEAR' }], [255, 253, 218, 255]],
        ['opacity is preserved, not blended', [bottom, { ...top, opacity: 0.5, color: { ...top.color, a: 0.5 } }], [138, 134, 114, 64]],
        ['single fill unchanged', [bottom], [255, 253, 218, 255]],
        ['no usable color', [], [255, 255, 255, 255]],
    ]) {
        test(`${kind} uses the first valid text color in Figma panel order: ${name}`, async () => {
            const original = JSON.stringify(fills);
            const environment = await importWithFakeCocos(makeSpec({
                name: 'txt_tab_selected3', figmaType: 'TEXT', kind, characters: '选中', fills,
                strokes: [{ type: 'SOLID', color: { r: 245 / 255, g: 241 / 255, b: 219 / 255 } }],
                strokeWeight: 2,
            }));
            const component = environment.canvas.children[0].getComponent(kind === 'label' ? Label : RichText);
            const color = kind === 'label' ? component.color : component.fontColor;
            assert.deepEqual([color.r, color.g, color.b, color.a], expected);
            assert.equal(JSON.stringify(fills), original);
            if (kind === 'label') {
                const outline = component.outlineColor;
                assert.deepEqual([outline.r, outline.g, outline.b, outline.a], [245, 241, 219, 255]);
            }
        });
    }
}

for (const kind of ['label', 'node']) {
    test(`${kind} rounds stroke width after scaling to two decimals and preserves minimums`, async () => {
        for (const [weight, scale, expected] of [[2.344, 1, 2.34], [2.345, 1, 2.35],
            [1.234, 2, 2.47], [0.1, 1, kind === 'label' ? 1 : 0.5], [2, 1, 2]]) {
            const spec = makeSpec({ name: 'StrokePrecision', kind,
                figmaType: kind === 'label' ? 'TEXT' : 'RECTANGLE', characters: '描边',
                strokes: [{ type: 'SOLID', visible: true, color: { r: 1, g: 0, b: 0, a: 1 } }],
                strokeWeight: weight });
            const environment = await importWithFakeCocos(spec, scale);
            const imported = environment.canvas.children[0];
            const component = imported.getComponent(kind === 'label' ? Label : Graphics);
            assert.ok(component);
            assert.equal(kind === 'label' ? component.outlineWidth : component.lineWidth, expected);
            assert.equal(spec.strokeWeight, weight, 'do not round Figma source data');
        }
    });
}

test('keeps the initial Figma box without outline compensation', async () => {
    const root = makeSpec({
        name: 'TextRoot',
        frame: { x: 0, y: 0, width: 200, height: 80 },
        children: [makeSpec({
            figmaId: '15:196',
            name: 'Title',
            figmaType: 'TEXT',
            kind: 'label',
            frame: { x: 50, y: 5, width: 100, height: 20 },
        })],
    });
    root.children[0].parentFrame = root.frame;
    root.children[0].characters = '标题';
    root.children[0].textStyle = {
        fontSize: 16,
        lineHeightPx: 18,
        textAlignHorizontal: 'CENTER',
        textAlignVertical: 'CENTER',
        textAutoResize: 'NONE',
    };
    root.children[0].strokes = [{
        type: 'SOLID',
        visible: true,
        color: { r: 1, g: 0, b: 0, a: 1 },
    }];
    root.children[0].strokeWeight = 5;
    const environment = await importWithFakeCocos(root);
    const imported = environment.canvas.children[0];
    const title = imported.children[0];
    const label = title.getComponent(Label);
    const transform = title.getComponent(UITransform);

    assert.ok(label);
    assert.equal(title.getComponent(LabelOutline), null);
    assert.equal(label.enableOutline, true);
    assert.equal(label.outlineWidth, 5);
    assert.equal(label.overflow, Label.Overflow.RESIZE_HEIGHT);
    assert.equal(label.enableWrapText, true);
    assert.equal(label.horizontalAlign, Label.HorizontalAlign.CENTER);
    assert.equal(label.verticalAlign, Label.VerticalAlign.CENTER);
    assert.equal(label.lineHeight, 18);
    assert.deepEqual(transform.contentSize, { width: 100, height: 20 });
    assert.deepEqual(
        { x: title.position.x, y: title.position.y },
        { x: 0, y: 25 },
    );
    assert.equal(title.position.x - transform.width / 2, -50);
    assert.equal(title.position.x + transform.width / 2, 50);
    assert.equal(title.position.y - transform.height / 2, 15);
    assert.equal(title.position.y + transform.height / 2, 35);
});

test('maps text alignment by Label overflow while preserving Figma alignment for RichText', async () => {
    for (const kind of ['label', 'richText']) {
        for (const mode of ['WIDTH_AND_HEIGHT', 'HEIGHT', 'NONE', undefined]) {
            for (const horizontal of ['LEFT', 'CENTER', 'RIGHT']) {
                for (const vertical of ['TOP', 'CENTER', 'BOTTOM']) {
                    for (const characters of ['', '单行', '第一行\n第二行']) {
                        const environment = await importWithFakeCocos(makeSpec({
                            figmaType: 'TEXT', kind, characters,
                            textStyle: {
                                textAutoResize: mode,
                                textAlignHorizontal: horizontal,
                                textAlignVertical: vertical,
                            },
                        }));
                        const renderer = kind === 'label' ? Label : RichText;
                        const component = environment.canvas.children[0].getComponent(renderer);
                        const isAutoWidthLabel = kind === 'label'
                            && (mode === 'WIDTH_AND_HEIGHT' || mode === undefined);
                        const expectedVertical = isAutoWidthLabel ? 'CENTER' : vertical;
                        const context = `${kind}, mode=${mode}, horizontal=${horizontal}, vertical=${vertical}, text=${JSON.stringify(characters)}`;
                        assert.equal(component.horizontalAlign, renderer.HorizontalAlign[horizontal], context);
                        assert.equal(component.verticalAlign, renderer.VerticalAlign[expectedVertical], context);
                    }
                }
            }
        }
    }
});

test('defaults missing text alignment to left and chooses vertical default by renderer and overflow', async () => {
    for (const kind of ['label', 'richText']) {
        for (const mode of ['WIDTH_AND_HEIGHT', 'HEIGHT', 'NONE', undefined]) {
            const environment = await importWithFakeCocos(makeSpec({
                figmaType: 'TEXT', kind, characters: '',
                textStyle: { textAutoResize: mode },
            }));
            const renderer = kind === 'label' ? Label : RichText;
            const component = environment.canvas.children[0].getComponent(renderer);
            const isAutoWidthLabel = kind === 'label'
                && (mode === 'WIDTH_AND_HEIGHT' || mode === undefined);
            const context = `${kind}, mode=${mode}`;
            assert.equal(component.horizontalAlign, renderer.HorizontalAlign.LEFT, context);
            assert.equal(
                component.verticalAlign,
                renderer.VerticalAlign[isAutoWidthLabel ? 'CENTER' : 'TOP'],
                context,
            );
        }
    }
});

test('reapplies vertical alignment on the same Label when incremental imports switch overflow modes', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        return request === 'cc' ? environment.cc : originalLoad.call(this, request, parent, isMain);
    };
    try {
        let nodeMap = {};
        let firstNode;
        let firstLabel;
        for (const [mode, horizontal, vertical, expectedVertical] of [
            ['WIDTH_AND_HEIGHT', 'RIGHT', 'BOTTOM', 'CENTER'],
            ['HEIGHT', 'LEFT', 'TOP', 'TOP'],
            ['WIDTH_AND_HEIGHT', 'CENTER', 'TOP', 'CENTER'],
            ['NONE', 'RIGHT', 'BOTTOM', 'BOTTOM'],
            [undefined, 'LEFT', 'BOTTOM', 'CENTER'],
        ]) {
            const root = makeSpec({
                figmaId: 'changing-text-alignment', figmaType: 'TEXT', kind: 'label',
                characters: '第一行\n第二行',
                textStyle: {
                    textAutoResize: mode,
                    textAlignHorizontal: horizontal,
                    textAlignVertical: vertical,
                },
            });
            const result = await methods.importDocument({
                packageName: 'figma-importer-cocos', fileKey: 'file-key', rootName: 'Test',
                rootFrame: root.frame, scale: 1, updateExisting: Boolean(firstNode), existingMap: nodeMap,
                centerInCanvas: true, roots: [root],
            });
            nodeMap = result.nodeMap;
            const imported = environment.canvas.children[0];
            const label = imported.getComponent(Label);
            firstNode ??= imported;
            firstLabel ??= label;
            const context = `mode=${mode}`;
            const wraps = mode === 'HEIGHT' || mode === 'NONE';
            assert.equal(environment.canvas.children.length, 1, context);
            assert.equal(imported, firstNode, context);
            assert.equal(label, firstLabel, context);
            assert.equal(label.overflow, wraps ? Label.Overflow.RESIZE_HEIGHT : Label.Overflow.NONE, context);
            assert.equal(label.enableWrapText, wraps, context);
            assert.equal(label.horizontalAlign, Label.HorizontalAlign[horizontal], context);
            assert.equal(label.verticalAlign, Label.VerticalAlign[expectedVertical], context);
        }
    } finally {
        Module._load = originalLoad;
    }
});

test('rounds Figma Label and RichText line heights to one decimal without import scaling', async () => {
    for (const kind of ['label', 'richText']) {
        for (const scale of [0.5, 1, 1.5, 2]) {
            for (const [lineHeightPx, expected] of [
                [20.125, 20.1],
                [20.149, 20.1],
                [20.15, 20.2],
                [20.25, 20.3],
                [23.999, 24],
                [24, 24],
            ]) {
                const environment = await importWithFakeCocos(makeSpec({
                    figmaType: 'TEXT', kind, characters: '行高',
                    textStyle: { fontSize: 17.89, lineHeightPx },
                }), scale);
                const component = environment.canvas.children[0].getComponent(kind === 'label' ? Label : RichText);
                const context = `${kind}: lineHeightPx=${lineHeightPx}, scale=${scale}`;
                assert.equal(component.lineHeight, expected, context);
                assert.equal(component.fontSize, 17.89, context);
            }
        }
    }
});

test('suppresses descendant buttons through intermediate nodes but keeps sibling buttons', async () => {
    const environment = await importWithFakeCocos(makeSpec({
        children: [makeSpec({
            figmaId: 'button-parent', kind: 'button', name: 'btn_parent',
            children: [makeSpec({
                figmaId: 'middle', name: 'middle',
                children: [makeSpec({ figmaId: 'nested-button', kind: 'button', name: 'btn_child' })],
            })],
        }), makeSpec({ figmaId: 'sibling-button', kind: 'button', name: 'button_sibling' })],
    }));
    const root = environment.canvas.children[0];
    assert.ok(root.children[0].getComponent(Button));
    assert.equal(root.children[0].children[0].children[0].getComponent(Button), null);
    assert.ok(root.children[1].getComponent(Button));
});

test('removes an old nested Button on reimport and restores it when the ancestor stops being a button', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        return request === 'cc' ? environment.cc : originalLoad.call(this, request, parent, isMain);
    };
    try {
        let map = {};
        for (const parentKind of ['node', 'button', 'node']) {
            const root = makeSpec({
                figmaId: 'outer', kind: parentKind,
                children: [makeSpec({ figmaId: 'inner', kind: 'button', name: 'btn_inner' })],
            });
            const result = await methods.importDocument({
                packageName: 'figma-importer-cocos', fileKey: 'file-key', rootName: 'Test',
                rootFrame: root.frame, scale: 1, updateExisting: true, existingMap: map,
                centerInCanvas: true, roots: [root],
            });
            map = result.nodeMap;
            const imported = environment.canvas.children[0];
            assert.equal(Boolean(imported.getComponent(Button)), parentKind === 'button');
            assert.equal(Boolean(imported.children[0].getComponent(Button)), parentKind !== 'button');
        }
    } finally {
        Module._load = originalLoad;
    }
});

test('uses loaded SpriteFrame borders when the sliced flag is missing, except explicit fallback', async () => {
    for (const fallback of [undefined, 'border write failed']) {
        const environment = await importWithFakeCocos(makeSpec({
            kind: 'sprite',
            sprite: { uuid: 'existing-sliced-frame', url: 'db://assets/sliced.png', sliced: false, sliceFallback: fallback },
        }));
        const sprite = environment.canvas.children[0].getComponent(Sprite);
        assert.equal(sprite.type, fallback ? Sprite.Type.SIMPLE : Sprite.Type.SLICED);
    }
});

test('maps Figma sizing modes without clipping regardless of explicit line feeds', async () => {
    for (const [mode, overflow, wrap] of [
        ['WIDTH_AND_HEIGHT', Label.Overflow.NONE, false],
        ['HEIGHT', Label.Overflow.RESIZE_HEIGHT, true],
        ['NONE', Label.Overflow.RESIZE_HEIGHT, true],
        [undefined, Label.Overflow.NONE, false],
    ]) {
        for (const characters of ['自动换行文本', '第一行\n第二行', '']) {
            const spec = makeSpec({
                figmaType: 'TEXT', kind: 'label', characters,
                frame: { x: 0, y: 0, width: 80, height: 10 },
                textStyle: { fontSize: 20, lineHeightPx: 24, textAutoResize: mode },
            });
            const environment = await importWithFakeCocos(spec, 2);
            const imported = environment.canvas.children[0];
            const label = imported.getComponent(Label);
            assert.equal(label.overflow, overflow, `${mode}: ${characters}`);
            assert.equal(label.enableWrapText, wrap);
            assert.deepEqual(imported.getComponent(UITransform).contentSize, { width: 160, height: 20 });
        }
    }
});

test('matches Figma panel font-size precision independently of the import scale', async () => {
    const root = makeSpec({
        name: 'TextRoot',
        frame: { x: 0, y: 0, width: 200, height: 100 },
        children: [
            makeSpec({
                figmaId: '15:196:exact-label',
                name: 'ExactLabel',
                figmaType: 'TEXT',
                kind: 'label',
                frame: { x: 10, y: 10, width: 80, height: 30 },
            }),
            makeSpec({
                figmaId: '15:196:exact-rich-text',
                name: 'ExactRichText',
                figmaType: 'TEXT',
                kind: 'richText',
                frame: { x: 100, y: 10, width: 80, height: 30 },
            }),
        ],
    });
    root.children[0].parentFrame = root.frame;
    root.children[0].characters = '精确字号';
    root.children[0].textStyle = { fontSize: 17.8873233795166, lineHeightPx: 30 };
    root.children[1].parentFrame = root.frame;
    root.children[1].characters = '精确字号';
    root.children[1].textStyle = { fontSize: 24.5, lineHeightPx: 22 };

    const environment = await importWithFakeCocos(root, 2);
    const importedRoot = environment.canvas.children[0];

    assert.equal(importedRoot.children[0].getComponent(Label).fontSize, 17.89);
    assert.equal(importedRoot.children[1].getComponent(RichText).fontSize, 24.5);
});

test('does not pad an undersized Label to font size or outline bounds', async () => {
    const root = makeSpec({
        name: 'TextRoot',
        frame: { x: 0, y: 0, width: 200, height: 80 },
        children: [makeSpec({
            figmaId: '15:196:height',
            name: 'ShortTitle',
            figmaType: 'TEXT',
            kind: 'label',
            frame: { x: 50, y: 10, width: 100, height: 12 },
        })],
    });
    root.children[0].parentFrame = root.frame;
    root.children[0].characters = '标题';
    root.children[0].textStyle = {
        fontSize: 16,
        lineHeightPx: 18,
        textAlignHorizontal: 'CENTER',
        textAlignVertical: 'CENTER',
        textAutoResize: 'NONE',
    };
    root.children[0].strokes = [{
        type: 'SOLID',
        visible: true,
        color: { r: 1, g: 0, b: 0, a: 1 },
    }];
    root.children[0].strokeWeight = 5;
    const environment = await importWithFakeCocos(root);
    const title = environment.canvas.children[0].children[0];
    const label = title.getComponent(Label);
    const transform = title.getComponent(UITransform);

    assert.equal(label.fontSize, 16);
    assert.equal(label.outlineWidth, 5);
    assert.deepEqual(transform.contentSize, { width: 100, height: 12 });
    assert.deepEqual(
        { x: title.position.x, y: title.position.y },
        { x: 0, y: 24 },
    );
    assert.equal(title.position.y - transform.height / 2, 18);
    assert.equal(title.position.y + transform.height / 2, 30);
});

test('keeps a multiline Label at the Figma frame size', async () => {
    const root = makeSpec({
        name: 'TextRoot',
        frame: { x: 0, y: 0, width: 100, height: 80 },
        children: [makeSpec({
            figmaId: '15:197',
            name: 'Description',
            figmaType: 'TEXT',
            kind: 'label',
            frame: { x: 10, y: 5, width: 40, height: 40 },
        })],
    });
    root.children[0].parentFrame = root.frame;
    root.children[0].characters = '第一行\r\n第二行';
    root.children[0].textStyle = {
        fontSize: 16,
        lineHeightPx: 18,
        textAutoResize: 'HEIGHT',
    };
    const environment = await importWithFakeCocos(root);
    const imported = environment.canvas.children[0];
    const description = imported.children[0];
    const label = description.getComponent(Label);
    const transform = description.getComponent(UITransform);

    assert.equal(label.overflow, Label.Overflow.RESIZE_HEIGHT);
    assert.equal(label.enableWrapText, true);
    assert.equal(label.horizontalAlign, Label.HorizontalAlign.LEFT);
    assert.equal(label.verticalAlign, Label.VerticalAlign.TOP);
    assert.equal(label.string, '第一行\n第二行');
    assert.equal(transform.width, 40);
    assert.equal(transform.height, 40);
    assert.equal(description.position.x - transform.width / 2, -40);
    assert.ok(Math.abs(description.position.y + transform.height / 2 - 35) < 1e-9);
});

test('defaults missing wrapped Label alignment to left/top regardless of maxLines or a tall frame', async () => {
    const root = makeSpec({
        name: 'TextRoot',
        frame: { x: 0, y: 0, width: 100, height: 80 },
        children: [makeSpec({
            figmaId: '15:198',
            name: 'TallTitle',
            figmaType: 'TEXT',
            kind: 'label',
            frame: { x: 10, y: 5, width: 60, height: 40 },
        })],
    });
    root.children[0].parentFrame = root.frame;
    root.children[0].characters = '仍是单行';
    root.children[0].textStyle = {
        fontSize: 16,
        lineHeightPx: 18,
        textAutoResize: 'HEIGHT',
        maxLines: 3,
    };
    const environment = await importWithFakeCocos(root);
    const title = environment.canvas.children[0].children[0];
    const label = title.getComponent(Label);

    assert.equal(label.horizontalAlign, Label.HorizontalAlign.LEFT);
    assert.equal(label.verticalAlign, Label.VerticalAlign.TOP);
    assert.deepEqual(
        { x: title.position.x, y: title.position.y },
        { x: -10, y: 15 },
    );
});

test('keeps a rotated multiline Label at the Figma frame size and position', async () => {
    const root = makeSpec({
        name: 'TextRoot',
        frame: { x: 0, y: 0, width: 100, height: 80 },
        children: [makeSpec({
            figmaId: '15:199',
            name: 'RotatedDescription',
            figmaType: 'TEXT',
            kind: 'label',
            frame: { x: 10, y: 5, width: 40, height: 40 },
            rotation: 90,
        })],
    });
    const description = root.children[0];
    description.parentFrame = root.frame;
    description.characters = '第一行\n第二行';
    description.textStyle = { fontSize: 16, lineHeightPx: 18 };
    const environment = await importWithFakeCocos(root);
    const imported = environment.canvas.children[0].children[0];
    const transform = imported.getComponent(UITransform);

    assert.deepEqual(transform.contentSize, { width: 40, height: 40 });
    assert.deepEqual(
        { x: imported.position.x, y: imported.position.y },
        { x: -20, y: 15 },
    );
});

test('does not let a mapped font resize the Figma text frame', async () => {
    const root = makeSpec({
        name: 'TextRoot',
        frame: { x: 0, y: 0, width: 100, height: 80 },
        children: [makeSpec({
            figmaId: '15:200',
            name: 'MappedDescription',
            figmaType: 'TEXT',
            kind: 'label',
            frame: { x: 10, y: 5, width: 40, height: 40 },
        })],
    });
    const description = root.children[0];
    description.parentFrame = root.frame;
    description.characters = '第一行\n第二行';
    description.textStyle = { fontSize: 16, lineHeightPx: 18 };
    description.fontUuid = 'mapped-font';
    const environment = await importWithFakeCocos(root);
    const imported = environment.canvas.children[0].children[0];
    const transform = imported.getComponent(UITransform);

    assert.equal(imported.getComponent(Label).font.widthFactor, 0.75);
    assert.equal(transform.width, 40);
    assert.equal(transform.height, 40);
    assert.equal(imported.position.x - transform.width / 2, -40);
    assert.equal(imported.position.y + transform.height / 2, 35);
});

test('does not import a __FigmaBackground child for clipped containers', async () => {
    const environment = await importWithFakeCocos(makeSpec({
        clipsContent: true,
        fills: [{ type: 'SOLID', visible: true, color: { r: 1, g: 0, b: 0 } }],
        children: [makeSpec({
            figmaId: '15:194',
            name: 'Child',
            frame: { x: 0, y: 0, width: 40, height: 30 },
        })],
    }));
    const imported = environment.canvas.children[0];
    const background = imported.getChildByName('__FigmaBackground');

    assert.ok(imported.getComponent(Mask));
    assert.equal(imported.getComponent(Sprite), null);
    assert.equal(background, null);
});

test('keeps the Figma node size when an existing sliced SpriteFrame is assigned', async () => {
    const environment = await importWithFakeCocos(makeSpec({
        action: 'render',
        kind: 'sprite',
        frame: { x: 0, y: 0, width: 180, height: 72 },
        sprite: { uuid: 'sprite-frame', url: 'db://assets/panel.png', sliced: true },
    }));
    const imported = environment.canvas.children[0];
    const transform = imported.getComponent(UITransform);
    const sprite = imported.getComponent(Sprite);

    assert.equal(sprite.type, Sprite.Type.SLICED);
    assert.equal(sprite.sizeMode, Sprite.SizeMode.CUSTOM);
    assert.deepEqual(transform.contentSize, { width: 180, height: 72 });
});

test('replacing a full nine-slice image with a compact one leaves node geometry and hierarchy unchanged', async () => {
    const snapshots = [];
    for (const uuid of ['full-sliced-frame', 'compact-sliced-frame']) {
        const child = makeSpec({
            figmaId: 'compact-child', action: 'render', kind: 'sprite',
            frame: { x: 19.5, y: 31.25, width: 488, height: 472 },
            sprite: { uuid, url: 'db://assets/panel.png', sliced: true },
        });
        const root = makeSpec({ frame: { x: 0, y: 0, width: 640, height: 800 }, children: [child] });
        child.parentFrame = root.frame;
        const environment = await importWithFakeCocos(root, 1.5);
        const imported = environment.canvas.children[0].children[0];
        const transform = imported.getComponent(UITransform);
        const sprite = imported.getComponent(Sprite);
        snapshots.push({ position: [imported.position.x, imported.position.y, imported.position.z],
            scale: [imported.scale.x, imported.scale.y, imported.scale.z],
            size: transform.contentSize, anchor: transform.anchorPoint,
            type: sprite.type, sizeMode: sprite.sizeMode, childCount: imported.children.length });
        assert.equal(sprite.type, Sprite.Type.SLICED);
        assert.equal(sprite.sizeMode, Sprite.SizeMode.CUSTOM);
        assert.deepEqual(transform.contentSize, { width: 732, height: 708 });
    }
    assert.deepEqual(snapshots[0], snapshots[1]);
});

test('rounds fractional sliced and trimmed Sprite sizes after all scaling', async () => {
    const cases = [
        { uuid: 'sprite-frame', sliced: true, width: 180.1234, height: 72.5678, expected: { width: 225.15, height: 90.71 } },
        { uuid: 'trimmed-sprite-frame', sliced: false, width: 60.1234, height: 40.0822666667, expected: { width: 60.12, height: 40.08 } },
    ];
    for (const entry of cases) {
        const environment = await importWithFakeCocos(makeSpec({
            action: 'render',
            kind: 'sprite',
            frame: { x: 0, y: 0, width: entry.width, height: entry.height },
            sprite: { uuid: entry.uuid, url: 'db://assets/fractional.png', sliced: entry.sliced },
        }), 1.25);
        const imported = environment.canvas.children[0];
        const sprite = imported.getComponent(Sprite);
        assert.equal(sprite.type, entry.sliced ? Sprite.Type.SLICED : Sprite.Type.SIMPLE);
        assert.equal(sprite.sizeMode, Sprite.SizeMode.CUSTOM);
        assert.deepEqual(imported.getComponent(UITransform).contentSize, entry.expected, entry.uuid);
    }
});

test('keeps an unscaled simple Sprite in TRIMMED size mode', async () => {
    const environment = await importWithFakeCocos(makeSpec({
        action: 'render',
        kind: 'sprite',
        frame: { x: 0, y: 0, width: 24, height: 16 },
        sprite: { uuid: 'sprite-frame', url: 'db://assets/icon.png', sliced: false },
    }));
    const imported = environment.canvas.children[0];
    const transform = imported.getComponent(UITransform);
    const sprite = imported.getComponent(Sprite);

    assert.equal(sprite.type, Sprite.Type.SIMPLE);
    assert.equal(sprite.sizeMode, Sprite.SizeMode.TRIMMED);
    assert.deepEqual(transform.contentSize, { width: 24, height: 16 });
});

test('keeps TRIMMED when only transparent pixels make the SpriteFrame rect smaller', async () => {
    const environment = await importWithFakeCocos(makeSpec({
        action: 'render',
        kind: 'sprite',
        frame: { x: 0, y: 0, width: 30, height: 20 },
        sprite: { uuid: 'trimmed-sprite-frame', url: 'db://assets/icon.png', sliced: false },
    }));
    const imported = environment.canvas.children[0];
    const transform = imported.getComponent(UITransform);
    const sprite = imported.getComponent(Sprite);

    assert.equal(sprite.sizeMode, Sprite.SizeMode.TRIMMED);
    assert.deepEqual(transform.contentSize, { width: 24, height: 16 });
});

test('scales the trimmed rect proportionally when the raw SpriteFrame was resized', async () => {
    const environment = await importWithFakeCocos(makeSpec({
        action: 'render',
        kind: 'sprite',
        frame: { x: 0, y: 0, width: 60, height: 40 },
        sprite: { uuid: 'trimmed-sprite-frame', url: 'db://assets/icon.png', sliced: false },
    }));
    const imported = environment.canvas.children[0];
    const transform = imported.getComponent(UITransform);
    const sprite = imported.getComponent(Sprite);

    assert.equal(sprite.sizeMode, Sprite.SizeMode.CUSTOM);
    assert.deepEqual(transform.contentSize, { width: 48, height: 32 });
});

test('switches a resized simple Sprite to CUSTOM while preserving the Figma size', async () => {
    const environment = await importWithFakeCocos(makeSpec({
        action: 'render',
        kind: 'sprite',
        frame: { x: 0, y: 0, width: 48, height: 32 },
        sprite: { uuid: 'sprite-frame', url: 'db://assets/icon.png', sliced: false },
    }));
    const imported = environment.canvas.children[0];
    const transform = imported.getComponent(UITransform);
    const sprite = imported.getComponent(Sprite);

    assert.equal(sprite.type, Sprite.Type.SIMPLE);
    assert.equal(sprite.sizeMode, Sprite.SizeMode.CUSTOM);
    assert.deepEqual(transform.contentSize, { width: 48, height: 32 });
});

test('renders visual overflow in a counter-rotated helper without changing logical geometry', async () => {
    const environment = await importWithFakeCocos(makeSpec({
        action: 'render',
        kind: 'sprite',
        frame: { x: 100, y: 200, width: 145.7827, height: 129.503 },
        intrinsicSize: { width: 123, height: 78.523 },
        rotation: 30,
        worldRotation: 30,
        sprite: {
            uuid: 'overflow-sprite-frame',
            url: 'db://assets/outlined-rectangle.png',
            sliced: false,
            renderFrame: { x: 98.82885, y: 198.829, width: 148.125, height: 131.845 },
        },
    }));
    const imported = environment.canvas.children[0];
    const transform = imported.getComponent(UITransform);
    const helper = imported.getChildByName('__FigmaOverflowVisual');
    const helperTransform = helper?.getComponent(UITransform);

    assert.deepEqual(transform.contentSize, { width: 123, height: 78.52 });
    assert.equal(imported.euler.z, 30);
    assert.equal(imported.getComponent(Sprite), null);
    assert.ok(helper);
    assert.ok(helper.getComponent(Sprite));
    assert.deepEqual(helperTransform.contentSize, { width: 148.13, height: 131.85 });
    assert.equal(helper.euler.z, -30);
    assert.ok(Math.abs(helper.position.x) < 0.001);
    assert.ok(Math.abs(helper.position.y) < 0.001);
});

test('removes the visual-overflow helper when a later import no longer needs it', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') {
            return environment.cc;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        const firstSpec = makeSpec({
            figmaId: '433:7481',
            action: 'render',
            kind: 'sprite',
            sprite: {
                uuid: 'overflow-sprite-frame',
                url: 'db://assets/outlined-rectangle.png',
                sliced: false,
                renderFrame: { x: -2, y: -3, width: 104, height: 86 },
            },
        });
        const first = await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: firstSpec.frame,
            scale: 1,
            updateExisting: false,
            existingMap: {},
            centerInCanvas: true,
            roots: [firstSpec],
        });
        const imported = environment.canvas.children[0];
        assert.ok(imported.getChildByName('__FigmaOverflowVisual'));

        const secondSpec = makeSpec({
            figmaId: '433:7481',
            action: 'render',
            kind: 'sprite',
            sprite: {
                uuid: 'sprite-frame',
                url: 'db://assets/plain-rectangle.png',
                sliced: false,
            },
        });
        await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: secondSpec.frame,
            scale: 1,
            updateExisting: true,
            existingMap: first.nodeMap,
            centerInCanvas: true,
            roots: [secondSpec],
        });

        assert.equal(imported.getChildByName('__FigmaOverflowVisual'), null);
        assert.ok(imported.getComponent(Sprite));
    } finally {
        Module._load = originalLoad;
    }
});

test('preserves a non-uniform Figma resize as CUSTOM content size', async () => {
    const environment = await importWithFakeCocos(makeSpec({
        action: 'render',
        kind: 'sprite',
        frame: { x: 0, y: 0, width: 48, height: 40 },
        sprite: { uuid: 'sprite-frame', url: 'db://assets/icon.png', sliced: false },
    }));
    const imported = environment.canvas.children[0];
    const transform = imported.getComponent(UITransform);
    const sprite = imported.getComponent(Sprite);

    assert.equal(sprite.sizeMode, Sprite.SizeMode.CUSTOM);
    assert.deepEqual(transform.contentSize, { width: 48, height: 40 });
});

test('uses Cocos tiled rendering for a Figma TILE image fill', async () => {
    const environment = await importWithFakeCocos(makeSpec({
        action: 'render',
        kind: 'sprite',
        frame: { x: 0, y: 0, width: 180, height: 72 },
        sprite: { uuid: 'sprite-frame', url: 'db://assets/tile.png', sliced: true, tiled: true },
    }));
    const imported = environment.canvas.children[0];
    const transform = imported.getComponent(UITransform);
    const sprite = imported.getComponent(Sprite);

    assert.equal(sprite.type, Sprite.Type.TILED);
    assert.equal(sprite.sizeMode, Sprite.SizeMode.CUSTOM);
    assert.deepEqual(transform.contentSize, { width: 180, height: 72 });
});

test('pixel-sized rectangular tile keeps original 598x434 frame and Scale 1 without a scaling helper', async () => {
    const { pixelSizedTileAsset } = require('../dist/importer/tiled-png');
    const environment = await importWithFakeCocos(makeSpec({
        name: 'img_jade_panelbg2', action: 'render', kind: 'sprite', figmaType: 'RECTANGLE',
        frame: { x: 0, y: 0, width: 598, height: 434 },
        sprite: pixelSizedTileAsset({ uuid: 'sprite-frame', url: 'db://assets/tile-13x14.png', sliced: false }),
    }));
    const imported = environment.canvas.children[0];
    assert.equal(imported.getComponent(Sprite).type, Sprite.Type.TILED);
    assert.equal(imported.getComponent(Sprite).sizeMode, Sprite.SizeMode.CUSTOM);
    assert.deepEqual(imported.getComponent(UITransform).contentSize, { width: 598, height: 434 });
    assert.deepEqual(imported.scale, { x: 1, y: 1, z: 1 });
    assert.equal(imported.getChildByName('__FigmaTiledSprite'), null);
});

test('reimporting a legacy scaled tile migrates to unit scale without dropping manual children', async () => {
    const { pixelSizedTileAsset } = require('../dist/importer/tiled-png');
    const spec = makeSpec({ name: 'TileMigration', figmaType: 'RECTANGLE', action: 'render', kind: 'sprite',
        frame: { x: 0, y: 0, width: 598, height: 434 },
        sprite: { uuid: 'sprite-frame', url: 'db://assets/legacy-tile.png', sliced: false, tiled: true, tileScale: 0.5 } });
    const environment = await importWithFakeCocos(spec);
    const imported = environment.canvas.children[0];
    const helper = imported.getChildByName('__FigmaTiledSprite');
    assert.ok(helper);
    const manual = new FakeNode('ManualBadge'); helper.addChild(manual);
    const position = { ...imported.position };
    const originalLoad = Module._load;
    Module._load = function(request, parent, isMain) {
        return request === 'cc' ? environment.cc : originalLoad.call(this, request, parent, isMain);
    };
    try {
        await methods.importDocument({ packageName: 'figma-importer-cocos', fileKey: 'file-key', rootName: 'Test',
            rootFrame: { x: 0, y: 0, width: 100, height: 80 }, scale: 1, updateExisting: true,
            existingMap: environment.result.nodeMap, centerInCanvas: true,
            roots: [{ ...spec, sprite: pixelSizedTileAsset({ ...spec.sprite, url: 'db://assets/pixel-tile.png' }) }] });
        assert.equal(imported.getChildByName('__FigmaTiledSprite'), null);
        assert.equal(manual.parent, imported);
        assert.deepEqual(imported.position, position);
        assert.deepEqual(imported.scale, { x: 1, y: 1, z: 1 });
        assert.deepEqual(imported.getComponent(UITransform).contentSize, { width: 598, height: 434 });
        assert.equal(imported.getComponent(Sprite).type, Sprite.Type.TILED);
    } finally { Module._load = originalLoad; }
});

test('clips an elliptical native tile with a Mask and a TILED Sprite helper', async () => {
    const environment = await importWithFakeCocos(makeSpec({
        action: 'render',
        kind: 'sprite',
        figmaType: 'ELLIPSE',
        frame: { x: 0, y: 0, width: 163, height: 154 },
        sprite: {
            uuid: 'source-node-sprite-frame',
            url: 'db://assets/Ellipse 1__tile.png',
            sliced: false,
            tiled: true,
        },
    }));
    const imported = environment.canvas.children[0];
    const maskNode = imported.getChildByName('__FigmaTiledMask');
    const tiledNode = maskNode?.getChildByName('__FigmaTiledSprite');

    assert.equal(imported.getComponent(Sprite), null);
    assert.equal(imported.getComponent(Mask), null);
    assert.equal(imported.getComponent(Graphics), null);
    assert.ok(maskNode);
    assert.ok(maskNode.getComponent(Mask));
    assert.equal(maskNode.getComponent(Mask).type, Mask.Type.GRAPHICS_ELLIPSE);
    assert.ok(maskNode.getComponent(Graphics));
    assert.ok(tiledNode);
    assert.equal(tiledNode.getComponent(Sprite).type, Sprite.Type.TILED);
    assert.deepEqual(tiledNode.getComponent(UITransform).contentSize, { width: 163, height: 154 });
    assert.deepEqual(tiledNode.scale, { x: 1, y: 1, z: 1 });
});

test('scales an IMAGE tile with an isolated helper without masking manual children', async () => {
    const environment = await importWithFakeCocos(makeSpec({
        action: 'render',
        kind: 'sprite',
        figmaType: 'RECTANGLE',
        frame: { x: 0, y: 0, width: 180, height: 72 },
        sprite: {
            uuid: 'image-fill-sprite-frame',
            url: 'db://assets/tile.png',
            sliced: false,
            tiled: true,
            tileScale: 2,
        },
    }));
    const imported = environment.canvas.children[0];
    const tiledNode = imported.getChildByName('__FigmaTiledSprite');

    assert.equal(imported.getComponent(Sprite), null);
    assert.equal(imported.getComponent(Mask), null);
    assert.ok(tiledNode);
    assert.equal(tiledNode.getComponent(Sprite).type, Sprite.Type.TILED);
    assert.deepEqual(tiledNode.getComponent(UITransform).contentSize, { width: 90, height: 36 });
    assert.deepEqual(tiledNode.scale, { x: 2, y: 2, z: 1 });
});

test('rounds the logical frame, tile mask and rescaled tile helper independently', async () => {
    const environment = await importWithFakeCocos(makeSpec({
        action: 'render',
        kind: 'sprite',
        figmaType: 'ELLIPSE',
        frame: { x: 0, y: 0, width: 163.1234, height: 154.5678 },
        sprite: {
            uuid: 'source-node-sprite-frame',
            url: 'db://assets/fractional-tile.png',
            sliced: false,
            tiled: true,
            tileScale: 1.6,
        },
    }), 1.25);
    const imported = environment.canvas.children[0];
    const mask = imported.getChildByName('__FigmaTiledMask');
    const tile = mask.getChildByName('__FigmaTiledSprite');
    assert.deepEqual(imported.getComponent(UITransform).contentSize, { width: 203.9, height: 193.21 });
    assert.deepEqual(mask.getComponent(UITransform).contentSize, { width: 203.9, height: 193.21 });
    assert.deepEqual(tile.getComponent(UITransform).contentSize, { width: 127.44, height: 120.76 });
    assert.deepEqual(tile.scale, { x: 1.6, y: 1.6, z: 1 });
});

test('keeps manual children outside the tile Mask and synchronizes helper layers on reimport', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') {
            return environment.cc;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        const firstSpec = makeSpec({
            figmaId: '410:4754',
            name: 'Ellipse 1',
            figmaType: 'FRAME',
        });
        const first = await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: firstSpec.frame,
            scale: 1,
            updateExisting: false,
            existingMap: {},
            centerInCanvas: true,
            roots: [firstSpec],
        });
        const imported = environment.canvas.children[0];
        imported.layer = 17;
        const manualChild = new FakeNode('ManualBadge');
        imported.addChild(manualChild);

        const secondSpec = makeSpec({
            figmaId: '410:4754',
            name: 'Ellipse 1',
            figmaType: 'ELLIPSE',
            action: 'render',
            kind: 'sprite',
            frame: { x: 0, y: 0, width: 163, height: 154 },
            sprite: {
                uuid: 'source-node-sprite-frame',
                url: 'db://assets/Ellipse 1__tile.png',
                sliced: false,
                tiled: true,
            },
        });
        await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: secondSpec.frame,
            scale: 1,
            updateExisting: true,
            existingMap: first.nodeMap,
            centerInCanvas: true,
            roots: [secondSpec],
        });
        const maskNode = imported.getChildByName('__FigmaTiledMask');
        const tiledNode = maskNode.getChildByName('__FigmaTiledSprite');

        assert.equal(manualChild.parent, imported);
        assert.equal(imported.getComponent(Mask), null);
        assert.equal(maskNode.layer, 17);
        assert.equal(tiledNode.layer, 17);
    } finally {
        Module._load = originalLoad;
    }
});

test('uses the outermost Figma Frame as the root and centers it on a 640x1136 Canvas', async () => {
    const environment = await importWithFakeCocos(makeSpec({
        name: 'PopupMaster',
        frame: { x: 0, y: 0, width: 180, height: 72 },
    }));
    const imported = environment.canvas.children[0];
    const transform = imported.getComponent(UITransform);

    assert.equal(imported.name, 'PopupMaster');
    assert.equal(imported.children.length, 0);
    assert.deepEqual(transform.contentSize, { width: 180, height: 72 });
    assert.deepEqual(
        { x: imported.position.x, y: imported.position.y },
        { x: 0, y: 0 },
    );
    assert.deepEqual(transform.anchorPoint, { x: 0.5, y: 0.5 });
    assert.equal(environment.result.temporaryRoot, true);
});

test('imports the right common_xian_01 as an exact 180-degree local transform', async () => {
    const root = makeSpec({
        name: 'PopupHongbaoView',
        isRoot: true,
        intrinsicSize: { width: 400, height: 100 },
        frame: { x: 1000, y: 500, width: 400, height: 100 },
        children: [makeSpec({
            figmaId: '231:common-right',
            name: 'common_xian_01',
            kind: 'sprite',
            intrinsicSize: { width: 68, height: 17 },
            frame: { x: 1328, y: 541.5, width: 68, height: 17 },
            relativeTransform: [
                [-1, 0, 396],
                [0, -1, 58.5],
            ],
            rotation: 180,
        })],
    });
    root.children[0].parentFrame = root.frame;

    const environment = await importWithFakeCocos(root);
    const importedRoot = environment.canvas.children[0];
    const line = importedRoot.children[0];

    assert.deepEqual(line.getComponent(UITransform).contentSize, { width: 68, height: 17 });
    assert.deepEqual({ x: line.position.x, y: line.position.y }, { x: 162, y: 0 });
    assert.deepEqual(line.euler, { x: 0, y: 0, z: 180 });
});

test('keeps nested rotated nodes in their Figma parent-local coordinate systems', async () => {
    const child = makeSpec({
        figmaId: 'rotation:child',
        name: 'NestedChild',
        intrinsicSize: { width: 20, height: 10 },
        frame: { x: 0, y: 0, width: 20, height: 10 },
        relativeTransform: [[1, 0, 10], [0, 1, 20]],
        rotation: 0,
    });
    const parent = makeSpec({
        figmaId: 'rotation:parent',
        name: 'RotatedParent',
        intrinsicSize: { width: 100, height: 80 },
        frame: { x: 0, y: 0, width: 80, height: 100 },
        relativeTransform: [[0, 1, 110], [-1, 0, 200]],
        rotation: 90,
        children: [child],
    });
    const root = makeSpec({
        name: 'RotationRoot',
        isRoot: true,
        intrinsicSize: { width: 300, height: 300 },
        frame: { x: 0, y: 0, width: 300, height: 300 },
        children: [parent],
    });
    parent.parentFrame = root.frame;
    child.parentFrame = parent.frame;

    const environment = await importWithFakeCocos(root);
    const importedParent = environment.canvas.children[0].children[0];
    const importedChild = importedParent.children[0];

    assert.deepEqual(importedParent.getComponent(UITransform).contentSize, { width: 100, height: 80 });
    assert.deepEqual({ x: importedParent.position.x, y: importedParent.position.y }, { x: 0, y: 0 });
    assert.equal(importedParent.euler.z, 90);
    assert.deepEqual({ x: importedChild.position.x, y: importedChild.position.y }, { x: -30, y: 15 });
});

test('converts child nodes to center anchors without changing their Figma placement', async () => {
    const root = makeSpec({
        name: 'PopupMaster',
        frame: { x: 0, y: 0, width: 100, height: 80 },
        children: [makeSpec({
            figmaId: '15:194',
            name: 'Icon',
            frame: { x: 10, y: 5, width: 20, height: 10 },
        })],
    });
    root.children[0].parentFrame = root.frame;
    const environment = await importWithFakeCocos(root);
    const imported = environment.canvas.children[0];
    const child = imported.children[0];

    assert.deepEqual(imported.getComponent(UITransform).anchorPoint, { x: 0.5, y: 0.5 });
    assert.deepEqual(child.getComponent(UITransform).anchorPoint, { x: 0.5, y: 0.5 });
    assert.deepEqual(
        { x: child.position.x, y: child.position.y },
        { x: -30, y: 30 },
    );
});

test('uses center anchors for ScrollView helpers without changing child placement', async () => {
    const root = makeSpec({
        name: 'Scroll',
        kind: 'scrollView',
        frame: { x: 0, y: 0, width: 100, height: 80 },
        children: [makeSpec({
            figmaId: '15:195',
            name: 'Item',
            frame: { x: 10, y: 5, width: 20, height: 10 },
        })],
    });
    root.children[0].parentFrame = root.frame;
    const environment = await importWithFakeCocos(root);
    const imported = environment.canvas.children[0];
    const view = imported.getChildByName('view');
    const content = view.getChildByName('content');
    const child = content.children[0];
    const scroll = imported.getComponent(ScrollView);

    assert.deepEqual(imported.getComponent(UITransform).anchorPoint, { x: 0.5, y: 0.5 });
    assert.deepEqual(view.getComponent(UITransform).anchorPoint, { x: 0.5, y: 0.5 });
    assert.deepEqual(content.getComponent(UITransform).anchorPoint, { x: 0.5, y: 0.5 });
    assert.deepEqual(
        { x: view.position.x, y: view.position.y },
        { x: 0, y: 0 },
    );
    assert.deepEqual(
        { x: content.position.x, y: content.position.y },
        { x: 0, y: 0 },
    );
    assert.equal(scroll.content, content);
    assert.equal(scroll.view, view.getComponent(UITransform));
    assert.deepEqual(child.getComponent(UITransform).anchorPoint, { x: 0.5, y: 0.5 });
    assert.deepEqual(
        { x: child.position.x, y: child.position.y },
        { x: -30, y: 30 },
    );
});

test('keeps an oversized centered ScrollView content aligned to the viewport top-left', async () => {
    const root = makeSpec({
        name: 'Scroll',
        kind: 'scrollView',
        overflowDirection: 'HORIZONTAL_AND_VERTICAL_SCROLLING',
        frame: { x: 0, y: 0, width: 100, height: 80 },
        children: [makeSpec({
            figmaId: '15:196',
            name: 'Overflow item',
            frame: { x: 90, y: 70, width: 30, height: 30 },
        })],
    });
    root.children[0].parentFrame = root.frame;
    const environment = await importWithFakeCocos(root);
    const imported = environment.canvas.children[0];
    const view = imported.getChildByName('view');
    const content = view.getChildByName('content');
    const child = content.children[0];

    assert.deepEqual(content.getComponent(UITransform).contentSize, { width: 120, height: 100 });
    assert.deepEqual(
        { x: content.position.x, y: content.position.y },
        { x: 10, y: -10 },
    );
    assert.deepEqual(
        { x: child.position.x, y: child.position.y },
        { x: 45, y: -35 },
    );
    assert.deepEqual(
        {
            x: content.position.x + child.position.x,
            y: content.position.y + child.position.y,
        },
        { x: 55, y: -45 },
    );
});

test('rounds fractional ScrollView viewport and expanded content sizes without quantizing helper positions', async () => {
    const root = makeSpec({
        name: 'FractionalScroll',
        kind: 'scrollView',
        overflowDirection: 'HORIZONTAL_AND_VERTICAL_SCROLLING',
        frame: { x: 0, y: 0, width: 100.1234, height: 80.5678 },
        children: [makeSpec({
            figmaId: 'fractional-scroll-child',
            frame: { x: 90.1234, y: 70.5678, width: 30.9816, height: 30.4321 },
        })],
    });
    root.children[0].parentFrame = root.frame;
    const environment = await importWithFakeCocos(root, 1.25);
    const imported = environment.canvas.children[0];
    const view = imported.getChildByName('view');
    const content = view.getChildByName('content');
    const child = content.children[0];
    assert.deepEqual(imported.getComponent(UITransform).contentSize, { width: 125.15, height: 100.71 });
    assert.deepEqual(view.getComponent(UITransform).contentSize, { width: 125.15, height: 100.71 });
    assert.deepEqual(content.getComponent(UITransform).contentSize, { width: 151.38, height: 126.25 });
    assert.deepEqual(child.getComponent(UITransform).contentSize, { width: 38.73, height: 38.04 });
    assert.ok(Math.abs(content.position.x - 13.115) < 1e-9);
    assert.ok(Math.abs(content.position.y - (-12.77)) < 1e-9);
    assert.ok(Math.abs(content.position.x - content.getComponent(UITransform).width / 2
        + view.getComponent(UITransform).width / 2) < 1e-9, 'viewport and content left edges remain aligned');
    assert.ok(Math.abs(content.position.y + content.getComponent(UITransform).height / 2
        - view.getComponent(UITransform).height / 2) < 1e-9, 'viewport and content top edges remain aligned');
});

test('does not expand the cross axis of a single-axis ScrollView', async () => {
    const root = makeSpec({
        name: 'VerticalScroll',
        kind: 'scrollView',
        overflowDirection: 'VERTICAL_SCROLLING',
        frame: { x: 0, y: 0, width: 100, height: 80 },
        children: [makeSpec({
            figmaId: '15:197',
            name: 'Clipped item',
            frame: { x: 90, y: 70, width: 30, height: 30 },
        })],
    });
    root.children[0].parentFrame = root.frame;
    const environment = await importWithFakeCocos(root);
    const imported = environment.canvas.children[0];
    const view = imported.getChildByName('view');
    const content = view.getChildByName('content');
    const scroll = imported.getComponent(ScrollView);

    assert.deepEqual(content.getComponent(UITransform).contentSize, { width: 100, height: 100 });
    assert.deepEqual(
        { x: content.position.x, y: content.position.y },
        { x: 0, y: -10 },
    );
    assert.equal(scroll.horizontal, false);
    assert.equal(scroll.vertical, true);
});

test('supports a horizontal-only ScrollView without expanding its vertical axis', async () => {
    const root = makeSpec({
        name: 'HorizontalScroll',
        kind: 'scrollView',
        overflowDirection: 'HORIZONTAL_SCROLLING',
        frame: { x: 0, y: 0, width: 100, height: 80 },
        children: [makeSpec({
            figmaId: '15:199',
            name: 'Clipped item',
            frame: { x: 90, y: 70, width: 30, height: 30 },
        })],
    });
    root.children[0].parentFrame = root.frame;
    const environment = await importWithFakeCocos(root);
    const imported = environment.canvas.children[0];
    const content = imported.getChildByName('view').getChildByName('content');
    const scroll = imported.getComponent(ScrollView);

    assert.deepEqual(content.getComponent(UITransform).contentSize, { width: 120, height: 80 });
    assert.deepEqual(
        { x: content.position.x, y: content.position.y },
        { x: 10, y: 0 },
    );
    assert.equal(scroll.horizontal, true);
    assert.equal(scroll.vertical, false);
});

test('uses the centered content size for ScrollView counter-axis alignment', async () => {
    const root = makeSpec({
        name: 'BothAxesScroll',
        kind: 'scrollView',
        overflowDirection: 'HORIZONTAL_AND_VERTICAL_SCROLLING',
        layout: {
            mode: 'VERTICAL',
            paddingLeft: 90,
            counterAlign: 'MIN',
        },
        frame: { x: 0, y: 0, width: 100, height: 80 },
        children: [makeSpec({
            figmaId: '15:198',
            name: 'Wide offset item',
            frame: { x: 90, y: 70, width: 30, height: 30 },
        })],
    });
    root.children[0].parentFrame = root.frame;
    const environment = await importWithFakeCocos(root);
    const imported = environment.canvas.children[0];
    const content = imported.getChildByName('view').getChildByName('content');
    const child = content.children[0];

    assert.deepEqual(content.getComponent(UITransform).contentSize, { width: 120, height: 100 });
    assert.equal(child.position.x, 45);
    assert.equal(content.position.x + child.position.x, 55);
});

test('keeps CENTER counter-alignment relative to the Figma viewport after content expansion', async () => {
    const root = makeSpec({
        name: 'CenteredBothAxesScroll',
        kind: 'scrollView',
        overflowDirection: 'HORIZONTAL_AND_VERTICAL_SCROLLING',
        layout: {
            mode: 'VERTICAL',
            counterAlign: 'CENTER',
        },
        frame: { x: 0, y: 0, width: 100, height: 80 },
        children: [
            makeSpec({
                figmaId: '15:201',
                name: 'Wide item',
                frame: { x: -10, y: 0, width: 120, height: 20 },
            }),
            makeSpec({
                figmaId: '15:202',
                name: 'Centered item',
                frame: { x: 40, y: 30, width: 20, height: 20 },
            }),
        ],
    });
    for (const child of root.children) {
        child.parentFrame = root.frame;
    }
    const environment = await importWithFakeCocos(root);
    const imported = environment.canvas.children[0];
    const content = imported.getChildByName('view').getChildByName('content');
    const centered = content.children.find((child) => child.name === 'Centered item');

    assert.deepEqual(content.getComponent(UITransform).contentSize, { width: 110, height: 80 });
    assert.equal(content.position.x, 5);
    assert.equal(centered.position.x, -5);
    assert.equal(content.position.x + centered.position.x, 0);
});

test('reuses content Layout across reimports and clears it when auto-layout is removed', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') {
            return environment.cc;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    const firstRoot = makeSpec({
        figmaId: '15:220',
        name: 'Scroll',
        kind: 'scrollView',
        layout: { mode: 'VERTICAL' },
    });
    try {
        const first = await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: firstRoot.frame,
            scale: 1,
            updateExisting: false,
            existingMap: {},
            centerInCanvas: true,
            roots: [firstRoot],
        });
        const imported = environment.canvas.children[0];
        const content = imported.getChildByName('view').getChildByName('content');
        const firstScroll = imported.getComponent(ScrollView);
        const firstLayout = content.getComponent(Layout);
        assert.ok(firstLayout);

        const secondRoot = makeSpec({
            figmaId: '15:220',
            name: 'Scroll',
            kind: 'scrollView',
            layout: { mode: 'HORIZONTAL' },
        });
        const second = await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: secondRoot.frame,
            scale: 1,
            updateExisting: true,
            existingMap: first.nodeMap,
            centerInCanvas: true,
            roots: [secondRoot],
        });
        assert.equal(imported.getComponent(ScrollView), firstScroll);
        assert.equal(content.getComponent(Layout), firstLayout);
        assert.equal(firstLayout.type, Layout.Type.HORIZONTAL);

        const thirdRoot = makeSpec({
            figmaId: '15:220',
            name: 'Scroll',
            kind: 'scrollView',
        });
        await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: thirdRoot.frame,
            scale: 1,
            updateExisting: true,
            existingMap: second.nodeMap,
            centerInCanvas: true,
            roots: [thirdRoot],
        });

        assert.equal(content.getComponent(Layout), null);
    } finally {
        Module._load = originalLoad;
    }
});

test('reuses ordinary Layout and Mask components across incremental imports', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') {
            return environment.cc;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    const makeClippedLayout = () => {
        const root = makeSpec({
            figmaId: '15:230',
            name: 'panel_list',
            clipsContent: true,
            layout: { mode: 'HORIZONTAL' },
            children: [makeSpec({
                figmaId: '15:231',
                name: 'Header',
                frame: { x: 0, y: 0, width: 100, height: 20 },
            })],
        });
        root.children[0].parentFrame = root.frame;
        return root;
    };
    try {
        const firstRoot = makeClippedLayout();
        const first = await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: firstRoot.frame,
            scale: 1,
            updateExisting: false,
            existingMap: {},
            centerInCanvas: true,
            roots: [firstRoot],
        });
        const imported = environment.canvas.children[0];
        const firstMask = imported.getComponent(Mask);
        const firstGraphics = imported.getComponent(Graphics);
        const firstLayout = imported.getComponent(Layout);

        const secondRoot = makeClippedLayout();
        await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: secondRoot.frame,
            scale: 1,
            updateExisting: true,
            existingMap: first.nodeMap,
            centerInCanvas: true,
            roots: [secondRoot],
        });

        assert.equal(imported.getComponent(Mask), firstMask);
        assert.equal(imported.getComponent(Graphics), firstGraphics);
        assert.equal(imported.getComponent(Layout), firstLayout);
    } finally {
        Module._load = originalLoad;
    }
});

test('waits for Cocos deferred renderer removal before adding an incompatible renderer', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') {
            return environment.cc;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    FakeNode.deferComponentRemoval = true;
    try {
        const spriteRoot = makeSpec({
            figmaId: '15:240',
            name: 'ChangingRenderer',
            action: 'render',
            kind: 'sprite',
            sprite: { uuid: 'sprite-frame', url: 'db://assets/image.png', sliced: false },
        });
        const first = await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: spriteRoot.frame,
            scale: 1,
            updateExisting: false,
            existingMap: {},
            centerInCanvas: true,
            roots: [spriteRoot],
        });
        const imported = environment.canvas.children[0];
        assert.ok(imported.getComponent(Sprite));

        const graphicsRoot = makeSpec({
            figmaId: '15:240',
            name: 'ChangingRenderer',
            fills: [{ type: 'SOLID', visible: true, color: { r: 1, g: 0, b: 0 } }],
        });
        await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: graphicsRoot.frame,
            scale: 1,
            updateExisting: true,
            existingMap: first.nodeMap,
            centerInCanvas: true,
            roots: [graphicsRoot],
        });

        assert.equal(imported.getComponent(Sprite), null);
        assert.ok(imported.getComponent(Graphics));
    } finally {
        FakeNode.deferComponentRemoval = false;
        Module._load = originalLoad;
    }
});

test('removes obsolete ScrollView helpers when a reimported node becomes a normal container', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') {
            return environment.cc;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    const firstRoot = makeSpec({
        figmaId: '15:210',
        name: 'list_rewards',
        kind: 'scrollView',
        children: [makeSpec({
            figmaId: '15:211',
            name: 'Reward',
            frame: { x: 10, y: 5, width: 20, height: 10 },
        })],
    });
    firstRoot.children[0].parentFrame = firstRoot.frame;
    try {
        const first = await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: firstRoot.frame,
            scale: 1,
            updateExisting: false,
            existingMap: {},
            centerInCanvas: true,
            roots: [firstRoot],
        });
        const imported = environment.canvas.children[0];
        assert.ok(imported.getChildByName('view'));
        imported.getComponent(ScrollView)._content = null;
        const legacy = new FakeNode('__FigmaContent');
        imported.addChild(legacy);

        const secondRoot = makeSpec({
            figmaId: '15:210',
            name: 'list_rewards',
            kind: 'node',
            children: [makeSpec({
                figmaId: '15:211',
                name: 'Reward',
                frame: { x: 10, y: 5, width: 20, height: 10 },
            })],
        });
        secondRoot.children[0].parentFrame = secondRoot.frame;
        await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: secondRoot.frame,
            scale: 1,
            updateExisting: true,
            existingMap: first.nodeMap,
            centerInCanvas: true,
            roots: [secondRoot],
        });

        assert.equal(imported.getComponent(ScrollView), null);
        assert.equal(imported.getChildByName('view'), null);
        assert.equal(imported.getChildByName('__FigmaContent'), null);
        assert.equal(imported.children.length, 1);
        assert.equal(imported.children[0].name, 'Reward');
        assert.deepEqual(imported.children[0].getComponent(UITransform).anchorPoint, { x: 0.5, y: 0.5 });
        assert.deepEqual(
            { x: imported.children[0].position.x, y: imported.children[0].position.y },
            { x: -30, y: 30 },
        );
    } finally {
        Module._load = originalLoad;
    }
});

for (const rootWithoutMask of [false, true]) {
test(`recreates Graphics after removing a deferred Mask (${rootWithoutMask ? 'import root' : 'clipping disabled'})`, async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') {
            return environment.cc;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        const firstRoot = makeSpec({
            figmaId: '15:250',
            name: 'ClippedContainer',
            clipsContent: true,
            children: [makeSpec({ figmaId: '15:251', name: 'Child' })],
        });
        firstRoot.children[0].parentFrame = firstRoot.frame;
        const first = await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: firstRoot.frame,
            scale: 1,
            updateExisting: false,
            existingMap: {},
            centerInCanvas: true,
            roots: [firstRoot],
        });
        const imported = environment.canvas.children[0];
        const oldGraphics = imported.getComponent(Graphics);
        assert.ok(imported.getComponent(Mask));
        assert.ok(oldGraphics);

        FakeNode.deferComponentRemoval = true;
        const secondRoot = makeSpec({
            figmaId: '15:250',
            name: 'ClippedContainer',
            isRoot: rootWithoutMask,
            clipsContent: rootWithoutMask,
            fills: [{ type: 'SOLID', visible: true, color: { r: 1, g: 0, b: 0 } }],
            children: [makeSpec({ figmaId: '15:251', name: 'Child' })],
        });
        secondRoot.children[0].parentFrame = secondRoot.frame;
        await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: secondRoot.frame,
            scale: 1,
            updateExisting: true,
            existingMap: first.nodeMap,
            centerInCanvas: true,
            roots: [secondRoot],
        });

        const graphics = imported.getComponent(Graphics);
        assert.equal(imported.getComponent(Mask), null);
        assert.ok(graphics);
        assert.notEqual(graphics, oldGraphics);
        assert.equal(graphics.enabled, true);
    } finally {
        FakeNode.deferComponentRemoval = false;
        Module._load = originalLoad;
    }
});
}

test('waits for obsolete LabelOutline before configuring built-in Label outline', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') {
            return environment.cc;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        const firstRoot = makeSpec({
            figmaId: '15:260',
            name: 'Title',
            figmaType: 'TEXT',
            kind: 'label',
            characters: '标题',
            textStyle: { fontSize: 18, lineHeightPx: 20 },
        });
        const first = await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: firstRoot.frame,
            scale: 1,
            updateExisting: false,
            existingMap: {},
            centerInCanvas: true,
            roots: [firstRoot],
        });
        const imported = environment.canvas.children[0];
        const label = imported.getComponent(Label);
        imported.addComponent(LabelOutline);

        FakeNode.deferComponentRemoval = true;
        const secondRoot = makeSpec({
            figmaId: '15:260',
            name: 'Title',
            figmaType: 'TEXT',
            kind: 'label',
            characters: '标题',
            textStyle: { fontSize: 18, lineHeightPx: 20 },
            strokes: [{ type: 'SOLID', visible: true, color: { r: 0, g: 0, b: 0 } }],
            strokeWeight: 2,
        });
        await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: secondRoot.frame,
            scale: 1,
            updateExisting: true,
            existingMap: first.nodeMap,
            centerInCanvas: true,
            roots: [secondRoot],
        });

        assert.equal(imported.getComponent(Label), label);
        assert.equal(imported.getComponent(LabelOutline), null);
        assert.equal(label.enableOutline, true);
        assert.equal(label.outlineWidth, 2);
    } finally {
        FakeNode.deferComponentRemoval = false;
        Module._load = originalLoad;
    }
});

test('removes legacy LabelOutline before changing Label into Sprite', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') {
            return environment.cc;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        const firstRoot = makeSpec({
            figmaId: '15:270',
            name: 'ChangingText',
            figmaType: 'TEXT',
            kind: 'label',
            characters: '旧文字',
            textStyle: { fontSize: 18, lineHeightPx: 20 },
        });
        const first = await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: firstRoot.frame,
            scale: 1,
            updateExisting: false,
            existingMap: {},
            centerInCanvas: true,
            roots: [firstRoot],
        });
        const imported = environment.canvas.children[0];
        imported.addComponent(LabelOutline);

        FakeNode.deferComponentRemoval = true;
        const secondRoot = makeSpec({
            figmaId: '15:270',
            name: 'ChangingText',
            action: 'render',
            kind: 'sprite',
            sprite: { uuid: 'sprite-frame', url: 'db://assets/text.png', sliced: false },
        });
        await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: secondRoot.frame,
            scale: 1,
            updateExisting: true,
            existingMap: first.nodeMap,
            centerInCanvas: true,
            roots: [secondRoot],
        });

        assert.equal(imported.getComponent(LabelOutline), null);
        assert.equal(imported.getComponent(Label), null);
        assert.ok(imported.getComponent(Sprite));
    } finally {
        FakeNode.deferComponentRemoval = false;
        Module._load = originalLoad;
    }
});

test('resets reused Label state and keeps the updated Figma text frame', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') {
            return environment.cc;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        const firstRoot = makeSpec({
            figmaId: '15:280',
            name: 'StatefulText',
            figmaType: 'TEXT',
            kind: 'label',
            characters: '文字',
            textStyle: { fontSize: 18, lineHeightPx: 20 },
            fontUuid: 'mapped-font',
            fills: [{ type: 'SOLID', visible: true, color: { r: 1, g: 0, b: 0 } }],
        });
        const first = await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: firstRoot.frame,
            scale: 1,
            updateExisting: false,
            existingMap: {},
            centerInCanvas: true,
            roots: [firstRoot],
        });
        const imported = environment.canvas.children[0];
        const label = imported.getComponent(Label);
        assert.ok(label.font);
        assert.equal(label.color.r, 255);
        assert.equal(label.color.g, 0);

        const secondRoot = makeSpec({
            figmaId: '15:280',
            name: 'StatefulText',
            figmaType: 'TEXT',
            kind: 'label',
            frame: { x: 0, y: 0, width: 72, height: 36 },
            characters: '更长的文字\n第二行',
            textStyle: { fontSize: 18, lineHeightPx: 20 },
        });
        await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: secondRoot.frame,
            scale: 1,
            updateExisting: true,
            existingMap: first.nodeMap,
            centerInCanvas: true,
            roots: [secondRoot],
        });

        assert.equal(imported.getComponent(Label), label);
        assert.equal(label.font, null);
        assert.equal(label.overflow, Label.Overflow.NONE);
        assert.deepEqual(
            imported.getComponent(UITransform).contentSize,
            { width: 72, height: 36 },
        );
        assert.deepEqual(
            { r: label.color.r, g: label.color.g, b: label.color.b, a: label.color.a },
            { r: 255, g: 255, b: 255, a: 255 },
        );
    } finally {
        Module._load = originalLoad;
    }
});

test('creates an editable RichText placeholder without a Label renderer', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') {
            return environment.cc;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        const root = makeSpec({
            figmaId: '15:310',
            name: 'txt_msg',
            kind: 'richText',
            frame: { x: 0, y: 0, width: 400, height: 28 },
            characters: '',
            textStyle: { fontSize: 20, lineHeightPx: 22 },
            fontUuid: 'mapped-font',
            fills: [{ type: 'SOLID', visible: true, color: { r: 0.47, g: 0.3, b: 0.23 } }],
        });
        await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: root.frame,
            scale: 1,
            updateExisting: false,
            existingMap: {},
            centerInCanvas: true,
            roots: [root],
        });
        const imported = environment.canvas.children[0];
        const richText = imported.getComponent(RichText);

        assert.ok(richText);
        assert.equal(imported.getComponent(Label), null);
        assert.equal(richText.string, '');
        assert.equal(richText.fontSize, 20);
        assert.equal(richText.lineHeight, 22);
        assert.equal(richText.maxWidth, 400);
        assert.equal(richText.horizontalAlign, RichText.HorizontalAlign.LEFT);
        assert.equal(richText.verticalAlign, RichText.VerticalAlign.TOP);
        assert.equal(richText.useSystemFont, false);
        assert.ok(richText.font);
        assert.deepEqual(imported.getComponent(UITransform).contentSize, { width: 400, height: 28 });
    } finally {
        Module._load = originalLoad;
    }
});

test('rejects a BitmapFont mapping for RichText with an actionable error', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') return environment.cc;
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        const root = makeSpec({
            figmaId: '15:310:bitmap',
            name: 'txt_msg',
            kind: 'richText',
            frame: { x: 0, y: 0, width: 400, height: 28 },
            characters: '内容',
            textStyle: { fontSize: 20, lineHeightPx: 22 },
            fontUuid: 'bitmap-font',
        });
        await assert.rejects(methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: root.frame,
            scale: 1,
            updateExisting: false,
            existingMap: {},
            centerInCanvas: true,
            roots: [root],
        }), /RichText.*TTF\/OTF.*BitmapFont/);
        assert.equal(environment.canvas.children.length, 0);
    } finally {
        Module._load = originalLoad;
    }
});

test('switches safely between Label and RichText renderers on repeated imports', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') return environment.cc;
        return originalLoad.call(this, request, parent, isMain);
    };
    const importRoot = (kind, existingMap = {}, updateExisting = false) => {
        const root = makeSpec({
            figmaId: '15:311',
            name: 'txt_msg',
            figmaType: 'TEXT',
            kind,
            characters: '内容',
            textStyle: { fontSize: 20, lineHeightPx: 22 },
        });
        return methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: root.frame,
            scale: 1,
            updateExisting,
            existingMap,
            centerInCanvas: true,
            roots: [root],
        });
    };
    try {
        const first = await importRoot('label');
        const imported = environment.canvas.children[0];
        assert.ok(imported.getComponent(Label));

        FakeNode.deferComponentRemoval = true;
        const second = await importRoot('richText', first.nodeMap, true);
        assert.equal(imported.getComponent(Label), null);
        assert.ok(imported.getComponent(RichText));

        await importRoot('label', second.nodeMap, true);
        assert.equal(imported.getComponent(RichText), null);
        assert.ok(imported.getComponent(Label));
    } finally {
        FakeNode.deferComponentRemoval = false;
        Module._load = originalLoad;
    }
});

test('maps folded Figma aliases onto one node for a fresh linked-prefab build', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') {
            return environment.cc;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        const folded = makeSpec({
            figmaId: '15:320',
            aliasFigmaIds: ['15:321', '15:321', '', '__root__'],
            flattenBoundary: true,
            name: 'txt_title',
            kind: 'label',
            characters: '规则详情',
            children: [makeSpec({ figmaId: '15:321', name: 'MustNotBuild' })],
        });
        const result = await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: folded.frame,
            scale: 1,
            updateExisting: false,
            existingMap: {},
            prefabUrl: 'db://assets/generated/PopupInstructionView.prefab',
            centerInCanvas: true,
            roots: [folded],
        });
        const imported = environment.canvas.children[0];

        assert.equal(result.nodeMap.__root__, imported.uuid);
        assert.equal(result.nodeMap['15:320'], imported.uuid);
        assert.equal(result.nodeMap['15:321'], imported.uuid);
        assert.equal(result.nodeMap[''], undefined);
        assert.equal(imported.getComponent(Label).string, '规则详情');
        assert.equal(imported.children.length, 0);
    } finally {
        Module._load = originalLoad;
    }
});

test('promotes one aliased background while retaining semantic siblings and manual nodes', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') {
            return environment.cc;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    const importRoot = (root, existingMap = {}, updateExisting = false) => methods.importDocument({
        packageName: 'figma-importer-cocos',
        fileKey: 'file-key',
        rootName: 'Test',
        rootFrame: root.frame,
        scale: 1,
        updateExisting,
        existingMap,
        centerInCanvas: true,
        roots: [root],
    });
    const labelSpec = () => makeSpec({
        figmaId: '15:343',
        name: 'txt_btns_0',
        figmaType: 'TEXT',
        kind: 'label',
        characters: '确定',
        frame: { x: 20, y: 15, width: 60, height: 30 },
    });
    const layeredSpec = () => {
        const background = makeSpec({
            figmaId: '15:342',
            name: 'common_btn_tyanniu_01',
        });
        const label = labelSpec();
        const root = makeSpec({
            figmaId: '15:341',
            name: 'btn_sure',
            children: [background, label],
        });
        background.parentFrame = root.frame;
        label.parentFrame = root.frame;
        return root;
    };
    const promotedSpec = () => {
        const label = labelSpec();
        const root = makeSpec({
            figmaId: '15:341',
            aliasFigmaIds: ['15:342'],
            flattenBoundary: false,
            name: 'btn_sure',
            kind: 'button',
            sprite: { uuid: 'button-bg', url: 'db://assets/button-bg.png', sliced: true },
            children: [label],
        });
        label.parentFrame = root.frame;
        return root;
    };
    try {
        const first = await importRoot(layeredSpec());
        const imported = environment.canvas.children[0];
        const oldBackground = imported.getChildByName('common_btn_tyanniu_01');
        const existingLabel = imported.getChildByName('txt_btns_0');
        const manualChild = new FakeNode('ManualBadge');
        oldBackground.addChild(manualChild);

        const second = await importRoot(promotedSpec(), first.nodeMap, true);

        assert.ok(imported.getComponent(Sprite));
        assert.ok(imported.getComponent(Button));
        assert.equal(oldBackground.parent, null);
        assert.equal(manualChild.parent, imported);
        assert.equal(imported.getChildByName('txt_btns_0'), existingLabel);
        assert.equal(second.nodeMap['15:341'], imported.uuid);
        assert.equal(second.nodeMap['15:342'], imported.uuid);
        assert.equal(second.nodeMap['15:343'], existingLabel.uuid);
        assert.equal(
            imported.children.filter((child) => child.name === 'txt_btns_0').length,
            1,
        );

        const third = await importRoot(promotedSpec(), second.nodeMap, true);

        assert.equal(third.created, 0);
        assert.equal(imported.getChildByName('txt_btns_0'), existingLabel);
        assert.equal(manualChild.parent, imported);

        const fourth = await importRoot(layeredSpec(), third.nodeMap, true);
        const expandedBackground = imported.getChildByName('common_btn_tyanniu_01');

        assert.ok(expandedBackground);
        assert.notEqual(expandedBackground, imported);
        assert.equal(imported.getComponent(Sprite), null);
        assert.equal(imported.getComponent(Button), null);
        assert.equal(imported.getChildByName('txt_btns_0'), existingLabel);
        assert.equal(manualChild.parent, imported);
        assert.notEqual(fourth.nodeMap['15:341'], fourth.nodeMap['15:342']);
        assert.equal(
            imported.children.filter((child) => child.name === 'common_btn_tyanniu_01').length,
            1,
        );
    } finally {
        Module._load = originalLoad;
    }
});

test('switches repeatedly between layered and folded Label specs without stale or duplicate nodes', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') {
            return environment.cc;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    const importRoot = (root, existingMap = {}, updateExisting = false) => methods.importDocument({
        packageName: 'figma-importer-cocos',
        fileKey: 'file-key',
        rootName: 'Test',
        rootFrame: root.frame,
        scale: 1,
        updateExisting,
        existingMap,
        centerInCanvas: true,
        roots: [root],
    });
    const layeredSpec = () => {
        const text = makeSpec({
            figmaId: '15:331',
            name: 'RawText',
            figmaType: 'TEXT',
            kind: 'label',
            frame: { x: 10, y: 8, width: 80, height: 24 },
            characters: '规则详情',
        });
        const root = makeSpec({
            figmaId: '15:330',
            name: 'txt_title',
            flattenBoundary: false,
            children: [text],
        });
        text.parentFrame = root.frame;
        return root;
    };
    const foldedSpec = (characters) => makeSpec({
        figmaId: '15:330',
        aliasFigmaIds: ['15:331'],
        flattenBoundary: true,
        name: 'txt_title',
        kind: 'label',
        characters,
        children: [],
    });
    try {
        const first = await importRoot(layeredSpec());
        const imported = environment.canvas.children[0];
        const oldText = imported.getChildByName('RawText');
        const manualChild = new FakeNode('ManualBadge');
        oldText.addChild(manualChild);

        const second = await importRoot(foldedSpec('折叠一'), first.nodeMap, true);

        assert.equal(oldText.parent, null);
        assert.equal(manualChild.parent, imported);
        assert.deepEqual(imported.children.map((child) => child.name), ['ManualBadge']);
        assert.equal(second.nodeMap['15:330'], imported.uuid);
        assert.equal(second.nodeMap['15:331'], imported.uuid);
        assert.equal(imported.getComponent(Label).string, '折叠一');

        const third = await importRoot(foldedSpec('折叠二'), second.nodeMap, true);

        assert.equal(third.created, 0);
        assert.equal(third.nodeMap['15:330'], imported.uuid);
        assert.equal(third.nodeMap['15:331'], imported.uuid);
        assert.deepEqual(imported.children.map((child) => child.name), ['ManualBadge']);
        assert.equal(imported.getComponent(Label).string, '折叠二');

        const fourth = await importRoot(layeredSpec(), third.nodeMap, true);
        const expandedText = imported.getChildByName('RawText');

        assert.ok(expandedText);
        assert.notEqual(expandedText, imported);
        assert.equal(imported.getComponent(Label), null);
        assert.ok(expandedText.getComponent(Label));
        assert.equal(manualChild.parent, imported);
        assert.notEqual(fourth.nodeMap['15:330'], fourth.nodeMap['15:331']);
        assert.equal(
            imported.children.filter((child) => child.name === 'RawText').length,
            1,
        );

        const fifth = await importRoot(layeredSpec(), fourth.nodeMap, true);

        assert.equal(fifth.created, 0);
        assert.equal(imported.getChildByName('RawText'), expandedText);
        assert.equal(
            imported.children.filter((child) => child.name === 'RawText').length,
            1,
        );
        assert.equal(manualChild.parent, imported);
    } finally {
        Module._load = originalLoad;
    }
});

test('removes stale imported descendants when a layered node becomes one PNG while preserving manual children', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') {
            return environment.cc;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        const firstRoot = makeSpec({
            figmaId: '15:290',
            name: 'img_reward_bg',
            children: [makeSpec({
                figmaId: '15:291',
                name: 'Group 91',
                kind: 'scrollView',
                overflowDirection: 'VERTICAL_SCROLLING',
                frame: { x: 10, y: 10, width: 40, height: 30 },
                children: [makeSpec({
                    figmaId: '15:292',
                    name: 'OldGeneratedItem',
                    frame: { x: 10, y: 10, width: 20, height: 10 },
                })],
            })],
        });
        firstRoot.children[0].parentFrame = firstRoot.frame;
        firstRoot.children[0].children[0].parentFrame = firstRoot.children[0].frame;
        const first = await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: firstRoot.frame,
            scale: 1,
            updateExisting: false,
            existingMap: {},
            centerInCanvas: true,
            roots: [firstRoot],
        });
        const imported = environment.canvas.children[0];
        const oldChild = imported.children[0];
        const oldView = oldChild.getChildByName('view');
        const oldContent = oldView.getChildByName('content');
        const manualChild = new FakeNode('ManualBadge');
        oldContent.addChild(manualChild);

        const secondRoot = makeSpec({
            figmaId: '15:290',
            name: 'img_reward_bg',
            action: 'render',
            kind: 'sprite',
            sprite: { uuid: 'whole-layer', url: 'db://assets/img_reward_bg.png', sliced: false },
            children: [],
        });
        const second = await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: secondRoot.frame,
            scale: 1,
            updateExisting: true,
            existingMap: first.nodeMap,
            centerInCanvas: true,
            roots: [secondRoot],
        });

        assert.ok(imported.getComponent(Sprite));
        assert.equal(oldChild.parent, null);
        assert.equal(oldView.parent, null);
        assert.equal(oldContent.parent, null);
        assert.equal(manualChild.parent, imported);
        assert.deepEqual(imported.children.map((child) => child.name), ['ManualBadge']);
        assert.equal(second.nodeMap['15:291'], undefined);
        assert.equal(second.nodeMap['15:292'], undefined);
    } finally {
        Module._load = originalLoad;
    }
});

test('preserves manual children when the same nested ScrollView becomes one PNG', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') {
            return environment.cc;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        const oldGeneratedSpec = makeSpec({
            figmaId: '15:312',
            name: 'OldGeneratedItem',
            frame: { x: 14, y: 14, width: 20, height: 10 },
        });
        const firstTarget = makeSpec({
            figmaId: '15:311',
            name: 'img_reward_bg',
            kind: 'scrollView',
            overflowDirection: 'VERTICAL_SCROLLING',
            frame: { x: 10, y: 10, width: 60, height: 40 },
            children: [oldGeneratedSpec],
        });
        const firstRoot = makeSpec({
            figmaId: '15:310',
            name: 'ScreenRoot',
            children: [firstTarget],
        });
        firstTarget.parentFrame = firstRoot.frame;
        oldGeneratedSpec.parentFrame = firstTarget.frame;
        const first = await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: firstRoot.frame,
            scale: 1,
            updateExisting: false,
            existingMap: {},
            centerInCanvas: true,
            roots: [firstRoot],
        });
        const imported = environment.canvas.children[0];
        const target = imported.getChildByName('img_reward_bg');
        const oldView = target.getChildByName('view');
        const oldContent = oldView.getChildByName('content');
        const oldGenerated = oldContent.getChildByName('OldGeneratedItem');
        oldContent.setPosition(7, -9, 0);

        const manualChild = new FakeNode('ManualBadge');
        manualChild.setPosition(3, 4, 0);
        oldContent.addChild(manualChild);
        const manualWorldBefore = manualChild.worldPosition();

        const viewManual = new FakeNode('ViewOverlay');
        viewManual.setPosition(-5, 6, 0);
        oldView.addChild(viewManual);
        const viewManualWorldBefore = viewManual.worldPosition();

        const legacy = new FakeNode('__FigmaContent');
        legacy.setPosition(-6, 8, 0);
        target.addChild(legacy);
        const legacyManual = new FakeNode('LegacyManualBadge');
        legacyManual.setPosition(2, 5, 0);
        legacy.addChild(legacyManual);
        const legacyWorldBefore = legacyManual.worldPosition();

        const background = new FakeNode('__FigmaBackground');
        background.setPosition(4, -7, 0);
        target.addChild(background);
        const backgroundManual = new FakeNode('BackgroundManualBadge');
        backgroundManual.setPosition(8, 3, 0);
        background.addChild(backgroundManual);
        const backgroundManualWorldBefore = backgroundManual.worldPosition();

        const secondTarget = makeSpec({
            figmaId: '15:311',
            name: 'img_reward_bg',
            action: 'render',
            kind: 'sprite',
            frame: firstTarget.frame,
            sprite: { uuid: 'whole-layer', url: 'db://assets/img_reward_bg.png', sliced: false },
            children: [],
        });
        const secondRoot = makeSpec({
            figmaId: '15:310',
            name: 'ScreenRoot',
            children: [secondTarget],
        });
        secondTarget.parentFrame = secondRoot.frame;
        FakeNode.deferNodeDestruction = true;
        const second = await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: secondRoot.frame,
            scale: 1,
            updateExisting: true,
            existingMap: first.nodeMap,
            centerInCanvas: true,
            roots: [secondRoot],
        });
        await new Promise((resolve) => setTimeout(resolve, 10));

        assert.ok(target.getComponent(Sprite));
        assert.equal(target.getComponent(ScrollView), null);
        assert.equal(target.getChildByName('view'), null);
        assert.equal(target.getChildByName('__FigmaContent'), null);
        assert.equal(target.getChildByName('__FigmaBackground'), null);
        assert.equal(oldView.parent, null);
        assert.equal(oldContent.parent, null);
        assert.equal(legacy.parent, null);
        assert.equal(background.parent, null);
        assert.equal(oldGenerated.parent, null);
        assert.equal(oldGenerated.destroyed, true);
        assert.equal(background.destroyed, true);
        assert.equal(manualChild.parent, target);
        assert.equal(viewManual.parent, target);
        assert.equal(legacyManual.parent, target);
        assert.equal(backgroundManual.parent, target);
        assert.notEqual(manualChild.destroyed, true);
        assert.notEqual(viewManual.destroyed, true);
        assert.notEqual(legacyManual.destroyed, true);
        assert.notEqual(backgroundManual.destroyed, true);
        assert.equal(manualChild.lastKeepWorldTransform, true);
        assert.equal(viewManual.lastKeepWorldTransform, true);
        assert.equal(legacyManual.lastKeepWorldTransform, true);
        assert.equal(backgroundManual.lastKeepWorldTransform, true);
        assert.deepEqual(manualChild.worldPosition(), manualWorldBefore);
        assert.deepEqual(viewManual.worldPosition(), viewManualWorldBefore);
        assert.deepEqual(legacyManual.worldPosition(), legacyWorldBefore);
        assert.deepEqual(backgroundManual.worldPosition(), backgroundManualWorldBefore);
        assert.equal(second.nodeMap['15:312'], undefined);
    } finally {
        FakeNode.deferNodeDestruction = false;
        Module._load = originalLoad;
    }
});

test('does not delete an omitted mapped node outside a PNG whole-layer boundary', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') {
            return environment.cc;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        const makeRoot = (includeOmitted) => {
            const children = [makeSpec({
                figmaId: '15:301',
                name: 'KeptLayer',
                frame: { x: 0, y: 0, width: 30, height: 20 },
            })];
            if (includeOmitted) {
                children.push(makeSpec({
                    figmaId: '15:302',
                    name: 'OmittedLayer',
                    frame: { x: 40, y: 0, width: 30, height: 20 },
                }));
            }
            const root = makeSpec({
                figmaId: '15:300',
                name: 'panel_content',
                children,
            });
            for (const child of root.children) {
                child.parentFrame = root.frame;
            }
            return root;
        };
        const firstRoot = makeRoot(true);
        const first = await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: firstRoot.frame,
            scale: 1,
            updateExisting: false,
            existingMap: {},
            centerInCanvas: true,
            roots: [firstRoot],
        });
        const imported = environment.canvas.children[0];
        const omitted = imported.getChildByName('OmittedLayer');

        const secondRoot = makeRoot(false);
        const second = await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: secondRoot.frame,
            scale: 1,
            updateExisting: true,
            existingMap: first.nodeMap,
            centerInCanvas: true,
            roots: [secondRoot],
        });

        assert.equal(omitted.parent, imported);
        assert.equal(imported.getChildByName('OmittedLayer'), omitted);
        assert.equal(second.nodeMap['15:302'], omitted.uuid);

        const thirdRoot = makeRoot(true);
        const third = await methods.importDocument({
            packageName: 'figma-importer-cocos',
            fileKey: 'file-key',
            rootName: 'Test',
            rootFrame: thirdRoot.frame,
            scale: 1,
            updateExisting: true,
            existingMap: second.nodeMap,
            centerInCanvas: true,
            roots: [thirdRoot],
        });

        assert.equal(imported.getChildByName('OmittedLayer'), omitted);
        assert.equal(
            imported.children.filter((child) => child.name === 'OmittedLayer').length,
            1,
        );
        assert.equal(third.nodeMap['15:302'], omitted.uuid);
    } finally {
        Module._load = originalLoad;
    }
});

test('switches safely between direct and multi-root imports without orphaning old roots', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') {
            return environment.cc;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    const importRoots = (roots, existingMap, updateExisting) => methods.importDocument({
        packageName: 'figma-importer-cocos',
        fileKey: 'file-key',
        rootName: 'Root Mode Test',
        rootFrame: { x: 0, y: 0, width: 240, height: 120 },
        scale: 1,
        updateExisting,
        existingMap,
        centerInCanvas: false,
        roots,
    });
    try {
        const firstSpec = makeSpec({ figmaId: 'root:a', name: 'RootA' });
        const first = await importRoots([firstSpec], {}, false);
        const rootA = environment.canvas.getChildByName('RootA');
        assert.equal(first.nodeMap.__root__, rootA.uuid);
        assert.equal(first.nodeMap['root:a'], rootA.uuid);

        const second = await importRoots([
            makeSpec({ figmaId: 'root:a', name: 'RootA' }),
            makeSpec({ figmaId: 'root:b', name: 'RootB' }),
        ], first.nodeMap, true);
        const wrapper = environment.canvas.children.find((node) => node.uuid === second.rootUuid);
        const rootB = wrapper.getChildByName('RootB');

        assert.notEqual(wrapper, rootA);
        assert.equal(wrapper.parent, environment.canvas);
        assert.notEqual(wrapper.parent, wrapper);
        assert.equal(rootA.parent, wrapper);
        assert.equal(rootB.parent, wrapper);
        assert.equal(second.nodeMap.__root__, wrapper.uuid);
        assert.equal(second.nodeMap['root:a'], rootA.uuid);

        wrapper.setPosition(20, -30, 0);
        rootB.setPosition(40, 5, 0);
        const siblingManual = new FakeNode('SiblingManual');
        siblingManual.setPosition(3, 7, 0);
        rootB.addChild(siblingManual);
        const siblingManualWorld = siblingManual.worldPosition();
        const wrapperManual = new FakeNode('WrapperManual');
        wrapperManual.setPosition(-4, 9, 0);
        wrapper.addChild(wrapperManual);
        const wrapperManualWorld = wrapperManual.worldPosition();

        FakeNode.deferNodeDestruction = true;
        const third = await importRoots([
            makeSpec({ figmaId: 'root:a', name: 'RootA' }),
        ], second.nodeMap, true);
        await new Promise((resolve) => setTimeout(resolve, 10));

        assert.equal(third.rootUuid, rootA.uuid);
        assert.equal(rootA.parent, environment.canvas);
        assert.equal(wrapper.parent, null);
        assert.equal(rootB.parent, null);
        assert.equal(wrapper.destroyed, true);
        assert.equal(rootB.destroyed, true);
        assert.equal(environment.canvas.getChildByName('RootB'), null);
        assert.equal(environment.canvas.children.includes(wrapper), false);
        assert.equal(siblingManual.parent, environment.canvas);
        assert.equal(wrapperManual.parent, environment.canvas);
        assert.notEqual(siblingManual.destroyed, true);
        assert.notEqual(wrapperManual.destroyed, true);
        assert.deepEqual(siblingManual.worldPosition(), siblingManualWorld);
        assert.deepEqual(wrapperManual.worldPosition(), wrapperManualWorld);
        assert.equal(third.nodeMap.__root__, rootA.uuid);
        assert.equal(third.nodeMap['root:b'], undefined);
    } finally {
        FakeNode.deferNodeDestruction = false;
        Module._load = originalLoad;
    }
});

test('restores reused roots when a direct-to-multi import fails', async () => {
    const environment = fakeCocos();
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        if (request === 'cc') {
            return environment.cc;
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    const importRoots = (roots, existingMap, updateExisting) => methods.importDocument({
        packageName: 'figma-importer-cocos',
        fileKey: 'file-key',
        rootName: 'Failed Root Mode Test',
        rootFrame: { x: 0, y: 0, width: 240, height: 120 },
        scale: 1,
        updateExisting,
        existingMap,
        centerInCanvas: false,
        roots,
    });
    try {
        const first = await importRoots([
            makeSpec({ figmaId: 'root:stable', name: 'StableRoot' }),
        ], {}, false);
        const stableRoot = environment.canvas.getChildByName('StableRoot');
        const manual = new FakeNode('StableManual');
        stableRoot.addChild(manual);

        FakeNode.deferNodeDestruction = true;
        await assert.rejects(
            importRoots([
                makeSpec({ figmaId: 'root:stable', name: 'StableRoot' }),
                makeSpec({
                    figmaId: 'root:broken',
                    name: 'BrokenPng',
                    action: 'render',
                    kind: 'sprite',
                }),
            ], first.nodeMap, true),
            /没有绑定 SpriteFrame/,
        );
        await new Promise((resolve) => setTimeout(resolve, 10));

        assert.equal(stableRoot.parent, environment.canvas);
        assert.equal(manual.parent, stableRoot);
        assert.notEqual(stableRoot.destroyed, true);
        assert.notEqual(manual.destroyed, true);
        assert.equal(
            environment.canvas.children.some((child) => child.name.startsWith('Figma · ')),
            false,
        );
    } finally {
        FakeNode.deferNodeDestruction = false;
        Module._load = originalLoad;
    }
});

test('updates an opened Prefab by fileId after runtime UUIDs change', async () => {
    const environment = fakeCocos();
    const prefabUuid = 'prefab-asset-uuid';
    const rootFileId = 'prefabRootFileId';
    const rootTransformFileId = 'prefabRootTransformFileId';
    environment.canvas._prefab = {
        fileId: rootFileId,
        root: environment.canvas,
        asset: { uuid: prefabUuid },
    };
    environment.canvas.getComponent(UITransform).__prefab = { fileId: rootTransformFileId };

    const rootFrame = { x: 0, y: 0, width: 320, height: 240 };
    const leftFrame = { x: 0, y: 0, width: 150, height: 240 };
    const rightFrame = { x: 170, y: 0, width: 150, height: 240 };
    const itemFrame = { x: 10, y: 20, width: 40, height: 30 };
    const item = makeSpec({
        figmaId: 'item-id',
        name: 'Item Before',
        action: 'render',
        kind: 'sprite',
        frame: itemFrame,
        sprite: { uuid: 'sprite-frame', url: 'db://assets/item.png', sliced: false },
    });
    item.parentFrame = leftFrame;
    const left = makeSpec({
        figmaId: 'left-id',
        name: 'Left',
        frame: leftFrame,
        children: [item],
    });
    left.parentFrame = rootFrame;
    const right = makeSpec({
        figmaId: 'right-id',
        name: 'Right',
        frame: rightFrame,
    });
    right.parentFrame = rootFrame;
    const firstRoot = makeSpec({
        figmaId: 'root-id',
        name: 'Frame Prefab',
        frame: rootFrame,
        children: [left, right],
    });
    const first = await importWithPrefabContext(environment, firstRoot, {
        prefabUuid,
        rootFileId,
        existingNodeFileIds: { 'root-id': rootFileId },
        managedNodeFileIds: [rootFileId],
        managedComponentFileIds: [rootTransformFileId],
        managedHelperFileIds: [],
    });
    assert.ok(first.prefabSync);
    const importedItem = environment.canvas.children[0].children[0];
    const stableItemFileId = importedItem._prefab.fileId;
    class ManualScript extends Component {}
    const manualScript = importedItem.addComponent(ManualScript);
    manualScript.__prefab = { fileId: 'manualScriptFileId' };
    const manualChild = new FakeNode('Manual Child');
    manualChild._prefab = {
        fileId: 'manualChildFileId',
        root: environment.canvas,
        asset: { uuid: prefabUuid },
    };
    environment.canvas.children[1].addChild(manualChild);

    let runtimeUuid = 1000;
    const replaceRuntimeUuids = (node) => {
        node.uuid = `reopened-${runtimeUuid++}`;
        node.children.forEach(replaceRuntimeUuids);
    };
    replaceRuntimeUuids(environment.canvas);

    const movedItem = makeSpec({
        figmaId: 'item-id',
        name: 'Item After',
        action: 'render',
        kind: 'sprite',
        frame: { x: 180, y: 40, width: 40, height: 30 },
        sprite: { uuid: 'sprite-frame', url: 'db://assets/item.png', sliced: false },
    });
    movedItem.parentFrame = rightFrame;
    const secondLeft = makeSpec({
        figmaId: 'left-id',
        name: 'Left',
        frame: leftFrame,
    });
    secondLeft.parentFrame = rootFrame;
    const secondRight = makeSpec({
        figmaId: 'right-id',
        name: 'Right',
        frame: rightFrame,
        children: [movedItem],
    });
    secondRight.parentFrame = rootFrame;
    const secondRoot = makeSpec({
        figmaId: 'root-id',
        name: 'Frame Prefab',
        frame: rootFrame,
        children: [secondLeft, secondRight],
    });
    const second = await importWithPrefabContext(environment, secondRoot, {
        prefabUuid,
        rootFileId,
        existingNodeFileIds: first.prefabSync.nodeFileIds,
        managedNodeFileIds: first.prefabSync.managedNodeFileIds,
        managedComponentFileIds: first.prefabSync.managedComponentFileIds,
        managedHelperFileIds: first.prefabSync.managedHelperFileIds,
    });

    const updatedRight = environment.canvas.children.find((node) => node.name === 'Right');
    assert.equal(second.created, 0);
    assert.equal(importedItem.name, 'Item After');
    assert.equal(importedItem.parent, updatedRight);
    assert.equal(importedItem._prefab.fileId, stableItemFileId);
    assert.equal(importedItem.getComponent(ManualScript), manualScript);
    assert.deepEqual(updatedRight.children.map((node) => node.name), ['Item After', 'Manual Child']);
    assert.equal(second.prefabSync.nodeFileIds['item-id'], stableItemFileId);
    assert.equal(environment.scene.children.length, 1);
});

test('removes only stale managed Prefab nodes and salvages manual descendants', async () => {
    const environment = fakeCocos();
    const prefabUuid = 'prefab-stale-uuid';
    const rootFileId = 'staleRootFileId';
    const rootTransformFileId = 'staleRootTransformFileId';
    environment.canvas._prefab = {
        fileId: rootFileId,
        root: environment.canvas,
        asset: { uuid: prefabUuid },
    };
    environment.canvas.getComponent(UITransform).__prefab = { fileId: rootTransformFileId };
    const rootFrame = { x: 0, y: 0, width: 200, height: 200 };
    const branchFrame = { x: 20, y: 20, width: 100, height: 100 };
    const leaf = makeSpec({
        figmaId: 'obsolete-leaf',
        name: 'Obsolete Leaf',
        frame: { x: 30, y: 30, width: 20, height: 20 },
    });
    leaf.parentFrame = branchFrame;
    const branch = makeSpec({
        figmaId: 'obsolete-branch',
        name: 'Obsolete Branch',
        frame: branchFrame,
        children: [leaf],
    });
    branch.parentFrame = rootFrame;
    const firstRoot = makeSpec({
        figmaId: 'stale-root',
        name: 'Stale Root',
        frame: rootFrame,
        children: [branch],
    });
    const first = await importWithPrefabContext(environment, firstRoot, {
        prefabUuid,
        rootFileId,
        existingNodeFileIds: { 'stale-root': rootFileId },
        managedNodeFileIds: [rootFileId],
        managedComponentFileIds: [rootTransformFileId],
        managedHelperFileIds: [],
    });
    const importedBranch = environment.canvas.children[0];
    const importedLeaf = importedBranch.children[0];
    const manualGrandchild = new FakeNode('Manual Grandchild');
    manualGrandchild._prefab = {
        fileId: 'manualGrandchildFileId',
        root: environment.canvas,
        asset: { uuid: prefabUuid },
    };
    importedLeaf.addChild(manualGrandchild);
    const worldBefore = manualGrandchild.worldPosition();

    const secondRoot = makeSpec({
        figmaId: 'stale-root',
        name: 'Stale Root',
        frame: rootFrame,
        children: [],
    });
    await importWithPrefabContext(environment, secondRoot, {
        prefabUuid,
        rootFileId,
        existingNodeFileIds: first.prefabSync.nodeFileIds,
        managedNodeFileIds: first.prefabSync.managedNodeFileIds,
        managedComponentFileIds: first.prefabSync.managedComponentFileIds,
        managedHelperFileIds: first.prefabSync.managedHelperFileIds,
    });

    assert.equal(importedBranch.parent, null);
    assert.equal(importedLeaf.parent, importedBranch);
    assert.equal(manualGrandchild.parent, environment.canvas);
    assert.deepEqual(manualGrandchild.worldPosition(), worldBefore);
    assert.deepEqual(environment.canvas.children.map((node) => node.name), ['Manual Grandchild']);
});

test('rejects a mismatched Prefab editor context before mutating its root', async () => {
    const environment = fakeCocos();
    environment.reportedPrefabUuid = 'another-prefab-uuid';
    environment.canvas.name = 'Untouched Root';
    environment.canvas._prefab = {
        fileId: 'contextRootFileId',
        root: environment.canvas,
        asset: { uuid: 'expected-prefab-uuid' },
    };
    environment.canvas.getComponent(UITransform).__prefab = {
        fileId: 'contextRootTransformFileId',
    };
    await assert.rejects(
        importWithPrefabContext(environment, makeSpec({
            figmaId: 'context-root',
            name: 'Must Not Apply',
        }), {
            prefabUuid: 'expected-prefab-uuid',
            rootFileId: 'contextRootFileId',
            existingNodeFileIds: { 'context-root': 'contextRootFileId' },
            managedNodeFileIds: ['contextRootFileId'],
            managedComponentFileIds: ['contextRootTransformFileId'],
            managedHelperFileIds: [],
        }),
        /目标 Prefab 尚未安全打开/,
    );
    assert.equal(environment.canvas.name, 'Untouched Root');
    assert.equal(environment.canvas.children.length, 0);
});

test('captures helpers and components that Creator assigns fileIds during creation', async () => {
    const environment = fakeCocos();
    environment.autoAssignPrefabInfo = true;
    const prefabUuid = 'prefab-auto-fileid-uuid';
    const rootFileId = 'autoRootFileId';
    const rootTransformFileId = 'autoRootTransformFileId';
    environment.canvas._prefab = {
        fileId: rootFileId,
        root: environment.canvas,
        asset: { uuid: prefabUuid },
    };
    environment.canvas.getComponent(UITransform).__prefab = { fileId: rootTransformFileId };
    const result = await importWithPrefabContext(environment, makeSpec({
        figmaId: 'auto-root',
        name: 'Auto FileId Scroll',
        kind: 'scrollView',
        overflowDirection: 'VERTICAL_SCROLLING',
        layout: { mode: 'VERTICAL' },
    }), {
        prefabUuid,
        rootFileId,
        existingNodeFileIds: { 'auto-root': rootFileId },
        managedNodeFileIds: [rootFileId],
        managedComponentFileIds: [rootTransformFileId],
        managedHelperFileIds: [],
    });

    const view = environment.canvas.getChildByName('view');
    const content = view.getChildByName('content');
    assert.ok(view._prefab.fileId);
    assert.ok(content._prefab.fileId);
    assert.ok(result.prefabSync.managedHelperFileIds.includes(view._prefab.fileId));
    assert.ok(result.prefabSync.managedHelperFileIds.includes(content._prefab.fileId));
    for (const component of [...view.components, ...content.components]) {
        assert.ok(result.prefabSync.managedComponentFileIds.includes(component.__prefab.fileId));
    }
});

test('blocks helper deletion when a user component is attached and keeps the subtree intact', async () => {
    const environment = fakeCocos();
    const prefabUuid = 'prefab-helper-guard-uuid';
    const rootFileId = 'helperGuardRootFileId';
    const rootTransformFileId = 'helperGuardRootTransformFileId';
    environment.canvas._prefab = {
        fileId: rootFileId,
        root: environment.canvas,
        asset: { uuid: prefabUuid },
    };
    environment.canvas.getComponent(UITransform).__prefab = { fileId: rootTransformFileId };
    const first = await importWithPrefabContext(environment, makeSpec({
        figmaId: 'helper-root',
        name: 'Guarded Scroll',
        kind: 'scrollView',
        overflowDirection: 'VERTICAL_SCROLLING',
        layout: { mode: 'VERTICAL' },
    }), {
        prefabUuid,
        rootFileId,
        existingNodeFileIds: { 'helper-root': rootFileId },
        managedNodeFileIds: [rootFileId],
        managedComponentFileIds: [rootTransformFileId],
        managedHelperFileIds: [],
    });
    const view = environment.canvas.getChildByName('view');
    class ManualHelperScript extends Component {}
    const manual = view.addComponent(ManualHelperScript);
    manual.__prefab = { fileId: 'manualHelperScriptFileId' };

    await assert.rejects(
        importWithPrefabContext(environment, makeSpec({
            figmaId: 'helper-root',
            name: 'Must Not Mutate',
            kind: 'node',
        }), {
            prefabUuid,
            rootFileId,
            existingNodeFileIds: first.prefabSync.nodeFileIds,
            managedNodeFileIds: first.prefabSync.managedNodeFileIds,
            managedComponentFileIds: first.prefabSync.managedComponentFileIds,
            managedHelperFileIds: first.prefabSync.managedHelperFileIds,
        }),
        /不是 Figma Importer 创建的/,
    );
    assert.equal(environment.canvas.name, 'Guarded Scroll');
    assert.equal(environment.canvas.getChildByName('view'), view);
    assert.equal(view.getComponent(ManualHelperScript), manual);
    assert.notEqual(view.destroyed, true);
});

test('rejects an unowned UITransform before changing a managed Prefab node', async () => {
    const environment = fakeCocos();
    const prefabUuid = 'prefab-transform-guard-uuid';
    const rootFileId = 'transformGuardRootFileId';
    const rootTransformFileId = 'transformGuardRootTransformFileId';
    environment.canvas.name = 'Original Root';
    environment.canvas._prefab = {
        fileId: rootFileId,
        root: environment.canvas,
        asset: { uuid: prefabUuid },
    };
    environment.canvas.getComponent(UITransform).__prefab = { fileId: 'manualTransformFileId' };

    await assert.rejects(
        importWithPrefabContext(environment, makeSpec({
            figmaId: 'transform-root',
            name: 'Must Not Rename',
        }), {
            prefabUuid,
            rootFileId,
            existingNodeFileIds: { 'transform-root': rootFileId },
            managedNodeFileIds: [rootFileId],
            managedComponentFileIds: [rootTransformFileId],
            managedHelperFileIds: [],
        }),
        /UITransform 不是 Figma Importer 创建的/,
    );
    assert.equal(environment.canvas.name, 'Original Root');
});

test('rejects a user-replaced ScrollView content slot before any mutation', async () => {
    const environment = fakeCocos();
    const prefabUuid = 'prefab-content-slot-uuid';
    const rootFileId = 'contentSlotRootFileId';
    const rootTransformFileId = 'contentSlotRootTransformFileId';
    environment.canvas._prefab = {
        fileId: rootFileId,
        root: environment.canvas,
        asset: { uuid: prefabUuid },
    };
    environment.canvas.getComponent(UITransform).__prefab = { fileId: rootTransformFileId };
    const scrollSpec = makeSpec({
        figmaId: 'content-slot-root',
        name: 'Owned Scroll Root',
        kind: 'scrollView',
        overflowDirection: 'VERTICAL_SCROLLING',
        layout: { mode: 'VERTICAL' },
    });
    const first = await importWithPrefabContext(environment, scrollSpec, {
        prefabUuid,
        rootFileId,
        existingNodeFileIds: { 'content-slot-root': rootFileId },
        managedNodeFileIds: [rootFileId],
        managedComponentFileIds: [rootTransformFileId],
        managedHelperFileIds: [],
    });
    const view = environment.canvas.getChildByName('view');
    view.getChildByName('content').removeFromParent();
    const manualContent = new FakeNode('content');
    manualContent._prefab = {
        fileId: 'manualContentSlotFileId',
        root: environment.canvas,
        asset: { uuid: prefabUuid },
    };
    const manualTransform = manualContent.addComponent(UITransform);
    manualTransform.__prefab = { fileId: 'manualContentTransformFileId' };
    manualTransform.setAnchorPoint(0.25, 0.75);
    manualTransform.setContentSize(37, 19);
    manualContent.setPosition(8, -6, 0);
    view.addChild(manualContent);

    await assert.rejects(
        importWithPrefabContext(environment, makeSpec({
            ...scrollSpec,
            figmaId: 'content-slot-root',
            name: 'Must Not Rename',
            kind: 'scrollView',
            overflowDirection: 'VERTICAL_SCROLLING',
            layout: { mode: 'VERTICAL' },
        }), {
            prefabUuid,
            rootFileId,
            existingNodeFileIds: first.prefabSync.nodeFileIds,
            managedNodeFileIds: first.prefabSync.managedNodeFileIds,
            managedComponentFileIds: first.prefabSync.managedComponentFileIds,
            managedHelperFileIds: first.prefabSync.managedHelperFileIds,
        }),
        /content.*不是 Figma Importer 创建的/,
    );
    assert.equal(environment.canvas.name, 'Owned Scroll Root');
    assert.equal(manualContent.parent, view);
    assert.deepEqual(manualTransform.anchorPoint, { x: 0.25, y: 0.75 });
    assert.deepEqual(manualTransform.contentSize, { width: 37, height: 19 });
    assert.deepEqual(
        { x: manualContent.position.x, y: manualContent.position.y },
        { x: 8, y: -6 },
    );
});

test('rejects a user-replaced nested tiled Sprite slot before any mutation', async () => {
    const environment = fakeCocos();
    const prefabUuid = 'prefab-tiled-slot-uuid';
    const rootFileId = 'tiledSlotRootFileId';
    const rootTransformFileId = 'tiledSlotRootTransformFileId';
    environment.canvas._prefab = {
        fileId: rootFileId,
        root: environment.canvas,
        asset: { uuid: prefabUuid },
    };
    environment.canvas.getComponent(UITransform).__prefab = { fileId: rootTransformFileId };
    const tiledSpec = makeSpec({
        figmaId: 'tiled-slot-root',
        name: 'Owned Tiled Root',
        figmaType: 'ELLIPSE',
        action: 'render',
        kind: 'sprite',
        sprite: {
            uuid: 'tiled-frame',
            url: 'db://assets/tiled.png',
            sliced: false,
            tiled: true,
        },
    });
    const first = await importWithPrefabContext(environment, tiledSpec, {
        prefabUuid,
        rootFileId,
        existingNodeFileIds: { 'tiled-slot-root': rootFileId },
        managedNodeFileIds: [rootFileId],
        managedComponentFileIds: [rootTransformFileId],
        managedHelperFileIds: [],
    });
    const tiledMask = environment.canvas.getChildByName('__FigmaTiledMask');
    tiledMask.getChildByName('__FigmaTiledSprite').removeFromParent();
    const manualTiledSprite = new FakeNode('__FigmaTiledSprite');
    manualTiledSprite._prefab = {
        fileId: 'manualTiledSpriteFileId',
        root: environment.canvas,
        asset: { uuid: prefabUuid },
    };
    const manualTransform = manualTiledSprite.addComponent(UITransform);
    manualTransform.__prefab = { fileId: 'manualTiledTransformFileId' };
    manualTransform.setContentSize(13, 17);
    const manualSprite = manualTiledSprite.addComponent(Sprite);
    manualSprite.__prefab = { fileId: 'manualTiledSpriteCompFileId' };
    manualSprite._spriteFrame = 'manual-frame';
    tiledMask.addChild(manualTiledSprite);

    await assert.rejects(
        importWithPrefabContext(environment, makeSpec({
            ...tiledSpec,
            figmaId: 'tiled-slot-root',
            name: 'Must Not Rename',
            figmaType: 'ELLIPSE',
            action: 'render',
            kind: 'sprite',
            sprite: tiledSpec.sprite,
        }), {
            prefabUuid,
            rootFileId,
            existingNodeFileIds: first.prefabSync.nodeFileIds,
            managedNodeFileIds: first.prefabSync.managedNodeFileIds,
            managedComponentFileIds: first.prefabSync.managedComponentFileIds,
            managedHelperFileIds: first.prefabSync.managedHelperFileIds,
        }),
        /__FigmaTiledSprite.*不是 Figma Importer 创建的/,
    );
    assert.equal(environment.canvas.name, 'Owned Tiled Root');
    assert.equal(manualTiledSprite.parent, tiledMask);
    assert.deepEqual(manualTransform.contentSize, { width: 13, height: 17 });
    assert.equal(manualSprite._spriteFrame, 'manual-frame');
});

test('Sprite tint belongs to each instance, preserves SLICED/CUSTOM and resets when removed', async () => {
    const shared = { uuid: 'existing-sliced-frame', url: 'db://assets/shared.png', sliced: true };
    const root = makeSpec({ name: 'TintRoot', children: [
        makeSpec({ figmaId: 'tint-a', name: 'TintA', action: 'render', kind: 'sprite', opacity: 0.4,
            sprite: { ...shared, tint: { r: 208 / 255, g: 157 / 255, b: 105 / 255, a: 0.5 } } }),
        makeSpec({ figmaId: 'tint-b', name: 'TintB', action: 'render', kind: 'sprite',
            sprite: { ...shared, tint: { r: 1, g: 0, b: 0, a: 1 } } }),
    ] });
    const environment = await importWithFakeCocos(root);
    const imported = environment.canvas.getChildByName('TintRoot');
    const a = imported.getChildByName('TintA'), b = imported.getChildByName('TintB');
    const first = a.getComponent(Sprite), second = b.getComponent(Sprite);
    assert.deepEqual({ ...first.color }, { r: 208, g: 157, b: 105, a: 128 });
    assert.deepEqual({ ...second.color }, { r: 255, g: 0, b: 0, a: 255 });
    assert.equal(a.getComponent(UIOpacity).opacity, 102);
    assert.equal(first.type, Sprite.Type.SLICED);
    assert.equal(first.sizeMode, Sprite.SizeMode.CUSTOM);
    assert.equal(shared.tint, undefined);
    root.children[0].sprite = shared;
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
        return request === 'cc' ? environment.cc : originalLoad.call(this, request, parent, isMain);
    };
    try {
        await methods.importDocument({ packageName: 'figma-importer-cocos', fileKey: 'file-key', rootName: 'Test',
            rootFrame: root.frame, scale: 1, updateExisting: true, existingMap: environment.result.nodeMap, roots: [root] });
    } finally { Module._load = originalLoad; }
    assert.equal(a.getComponent(Sprite), first);
    assert.deepEqual({ ...first.color }, { r: 255, g: 255, b: 255, a: 255 });
    assert.deepEqual({ ...second.color }, { r: 255, g: 0, b: 0, a: 255 });
});
