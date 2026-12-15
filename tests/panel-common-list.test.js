'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { COMMON_LIST_PREFABS } = require('../dist/common-list');
const { applyCommonListPreview, resolveEffectiveActions, effectiveKindForNode, actionOptionsForNode,
    kindOptionsForAction, strategySummaryForNode } = require('../dist/panels/default/model');

function fixture() {
    return [{ id: 'root', name: 'Screen', type: 'FRAME', visible: true, action: 'generate', kind: 'node',
        width: 100, height: 100, children: [{ id: 'wrapper', name: 'img_list', type: 'FRAME', visible: true,
            action: 'render', kind: 'sprite', reason: 'prefix-merge', renderSubtree: true, width: 100, height: 100,
            patchCandidate: false, children: [{ id: 'list', name: 'List', type: 'FRAME', visible: true,
                action: 'render', kind: 'sprite', patchCandidate: true, width: 100, height: 100,
                children: [{ id: 'inside', name: 'Item', type: 'TEXT', visible: true, action: 'generate',
                    kind: 'label', width: 10, height: 10, children: [] }] }] }] }];
}

test('common List preview preserves the source and opens automatic ancestors while retaining suppressed children', () => {
    const tree = fixture(), before = JSON.stringify(tree);
    const preferred = new Map([['wrapper', 'render'], ['list', 'generate']]);
    const preview = applyCommonListPreview(tree, preferred, new Map([['list', COMMON_LIST_PREFABS[0].url]]), new Set(['list']));
    assert.equal(JSON.stringify(tree), before);
    assert.equal(preferred.get('wrapper'), 'render');
    assert.equal(preview.preferredActions.get('wrapper'), 'generate');
    assert.equal(preview.tree[0].children[0].children[0].children.length, 1);
    const list = preview.tree[0].children[0].children[0];
    assert.equal(list.patchCandidate, false);
    assert.equal(effectiveKindForNode(list, 'commonList', 'generate'), 'commonList');
    const effective = resolveEffectiveActions(preview.tree, preview.preferredActions);
    assert.equal(effective.actions.get('wrapper'), 'generate');
    assert.equal(effective.actions.get('list'), 'generate');
    assert.equal(effective.actions.get('inside'), 'ignore');
    assert.ok(effective.suppressed.has('inside'));
});

test('explicit terminal strategies prevent nested common List activation', () => {
    for (const action of ['render', 'transform', 'ignore', 'empty']) {
        const tree = fixture();
        const preferred = new Map([['wrapper', action], ['list', 'generate']]);
        const preview = applyCommonListPreview(tree, preferred,
            new Map([['list', COMMON_LIST_PREFABS[0].url]]), new Set(['wrapper', 'list']));
        assert.equal(preview.selectedIds.size, 0);
        assert.equal(preview.preferredActions.get('wrapper'), action);
    }
});

test('remembered common List choices follow explicit non-generate actions without becoming active', () => {
    for (const action of ['render', 'transform', 'ignore', 'empty']) {
        const tree = fixture();
        tree[0].children[0].children[0].patchCandidate = false;
        const preferred = new Map([['wrapper', 'generate'], ['list', action]]);
        const preview = applyCommonListPreview(tree, preferred,
            new Map([['list', COMMON_LIST_PREFABS[0].url]]), new Set(['list']));
        const list = preview.tree[0].children[0].children[0];
        assert.equal(preview.selectedIds.size, 0);
        assert.equal(list.commonListPrefab, COMMON_LIST_PREFABS[0].url);
        assert.deepEqual(actionOptionsForNode(list).map(([value]) => value), ['ignore', 'generate', 'render', 'transform', 'empty']);
        assert.equal(resolveEffectiveActions(preview.tree, preview.preferredActions).actions.get('list'), action);
        assert.equal(effectiveKindForNode(list, 'commonList', action), action === 'render' ? 'sprite' : 'node');
        assert.doesNotMatch(strategySummaryForNode(list).strategy ?? '', /公共 List/);
    }
    assert.deepEqual(kindOptionsForAction('render').map(([value]) => value), ['sprite', 'button']);
});

test('an empty descendant opens automatic image and slice wrappers, unless hidden or explicitly suppressed', () => {
    const tree = fixture();
    const wrapper = tree[0].children[0];
    wrapper.reason = 'manual-export';
    const preferred = new Map([['wrapper', 'render'], ['list', 'render'], ['inside', 'empty']]);
    const resolve = (explicit, includeHidden = true) => {
        const ids = new Set(['inside', ...explicit]);
        const preview = applyCommonListPreview(tree, preferred, new Map(), ids, includeHidden);
        return resolveEffectiveActions(preview.tree, preview.preferredActions, new Set(), ids, new Set(), includeHidden).actions;
    };
    assert.deepEqual([...resolve([]).values()], ['generate', 'generate', 'generate', 'empty']);
    assert.equal(wrapper.children[0].patchCandidate, true);
    assert.deepEqual([...resolve(['wrapper']).values()], ['generate', 'render', 'ignore', 'ignore']);
    wrapper.children[0].children[0].visible = false;
    assert.deepEqual([...resolve([], false).values()], ['generate', 'render', 'ignore', 'ignore']);
});
