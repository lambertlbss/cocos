'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseNode } = require('../dist/figma/parser');

function spacing(data) {
    return parseNode({ id: 'list', type: 'FRAME', ...data }).commonListSpacing;
}

test('public List spacing distinguishes explicit zero from absent, invalid or distributed gap', () => {
    assert.equal(spacing({ layoutMode: 'HORIZONTAL' }), undefined);
    assert.equal(spacing({ layoutMode: 'NONE', itemSpacing: 24 }), undefined);
    assert.equal(spacing({ layoutMode: 'VERTICAL', itemSpacing: '24' }), undefined);
    assert.equal(spacing({ layoutMode: 'VERTICAL', itemSpacing: Infinity }), undefined);
    assert.equal(spacing({ layoutMode: 'VERTICAL', itemSpacing: 0, primaryAxisAlignItems: 'SPACE_BETWEEN' }), undefined);
    assert.deepEqual(spacing({ layoutMode: 'VERTICAL', itemSpacing: 0 }), { primary: 0, x: undefined, y: 0 });
    assert.deepEqual(spacing({ layoutMode: 'HORIZONTAL', itemSpacing: -4 }), { primary: -4, x: -4, y: undefined });
});

test('public List spacing separates grid and wrapped gaps by their physical axes', () => {
    assert.deepEqual(spacing({ layoutMode: 'GRID', gridColumnGap: 18, gridRowGap: 0, itemSpacing: 42 }), { x: 18, y: 0 });
    assert.deepEqual(spacing({ layoutMode: 'GRID', gridColumnGap: -1, gridRowGap: 24 }), { x: undefined, y: 24 });
    const wrapped = { layoutMode: 'HORIZONTAL', layoutWrap: 'WRAP', itemSpacing: 12, counterAxisSpacing: 20 };
    assert.deepEqual(spacing(wrapped), { primary: 12, x: 12, y: 20 });
    assert.deepEqual(spacing({ ...wrapped, counterAxisAlignContent: 'SPACE_BETWEEN' }), { primary: 12, x: 12, y: undefined });
});
