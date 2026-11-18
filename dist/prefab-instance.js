"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.prefabAssetUuid = prefabAssetUuid;
exports.nativePrefabIdentity = nativePrefabIdentity;
exports.isInsideNestedPrefab = isInsideNestedPrefab;
exports.prefabScopedId = prefabScopedId;
exports.ownedPrefabAttachment = ownedPrefabAttachment;
exports.rememberPrefabAttachment = rememberPrefabAttachment;
exports.removeOwnedPrefabAttachment = removeOwnedPrefabAttachment;
exports.createLinkedPrefabInstance = createLinkedPrefabInstance;
exports.configurePrefabAttachment = configurePrefabAttachment;
const uuid_1 = require("./roundtrip/uuid");
const attachments = new WeakMap();
function prefabAssetUuid(node) {
    var _a, _b, _c, _d, _e;
    const value = (_c = (_b = (_a = node === null || node === void 0 ? void 0 : node._prefab) === null || _a === void 0 ? void 0 : _a.asset) === null || _b === void 0 ? void 0 : _b._uuid) !== null && _c !== void 0 ? _c : (_e = (_d = node === null || node === void 0 ? void 0 : node._prefab) === null || _d === void 0 ? void 0 : _d.asset) === null || _e === void 0 ? void 0 : _e.uuid;
    return typeof value === 'string' && value ? (0, uuid_1.normalizeCocosUuid)(value) : undefined;
}
function nativePrefabIdentity(node) {
    var _a, _b, _c;
    const assetUuid = prefabAssetUuid(node);
    const instanceFileId = (_b = (_a = node === null || node === void 0 ? void 0 : node._prefab) === null || _a === void 0 ? void 0 : _a.instance) === null || _b === void 0 ? void 0 : _b.fileId;
    return assetUuid && ((_c = node === null || node === void 0 ? void 0 : node._prefab) === null || _c === void 0 ? void 0 : _c.root) === node && typeof instanceFileId === 'string' && instanceFileId
        ? { assetUuid, instanceFileId } : undefined;
}
function isInsideNestedPrefab(node, root) {
    for (let current = node; current && current !== root; current = current.parent) {
        const info = current._prefab;
        if ((info === null || info === void 0 ? void 0 : info.root) && info.root !== root)
            return true;
        const asset = prefabAssetUuid(current);
        if (asset && prefabAssetUuid(root) && asset !== prefabAssetUuid(root))
            return true;
    }
    return false;
}
/** Source fileIds repeat across instances; instance paths supply the outer identity. */
function prefabScopedId(node, root, localId) {
    const scope = [];
    for (let current = node; current && current !== root; current = current.parent) {
        const identity = nativePrefabIdentity(current);
        if (identity)
            scope.unshift(`${encodeURIComponent(identity.assetUuid)}:${encodeURIComponent(identity.instanceFileId)}`);
    }
    return scope.length ? `prefab-instance/${scope.join('/')}/${encodeURIComponent(localId)}` : localId;
}
function ownedPrefabAttachment(carrier) {
    return attachments.get(carrier);
}
function rememberPrefabAttachment(carrier, attachment) {
    var _a;
    const expected = { assetUuid: (0, uuid_1.normalizeCocosUuid)(attachment.assetUuid), instanceFileId: attachment.instanceFileId };
    const matches = ((_a = carrier.children) !== null && _a !== void 0 ? _a : []).filter((child) => {
        const identity = nativePrefabIdentity(child);
        return child.parent === carrier && (identity === null || identity === void 0 ? void 0 : identity.assetUuid) === expected.assetUuid && identity.instanceFileId === expected.instanceFileId;
    });
    if (matches.length !== 1)
        throw new Error(`节点“${carrier.name}”的受管 Prefab 实例链接已丢失或不唯一。`);
    attachments.set(carrier, expected);
    return matches[0];
}
function removeOwnedPrefabAttachment(carrier) {
    const attachment = attachments.get(carrier);
    if (!attachment)
        return;
    const instance = rememberPrefabAttachment(carrier, attachment);
    instance.active = false;
    instance.removeFromParent();
    instance.destroy();
    attachments.delete(carrier);
}
/** Create and verify one direct native link without changing authored geometry. */
async function createLinkedPrefabInstance(parent, requested) {
    var _a, _b, _c, _d, _e;
    const assetUuid = (0, uuid_1.normalizeCocosUuid)(requested.uuid);
    for (let ancestor = parent; ancestor; ancestor = ancestor.parent) {
        if (prefabAssetUuid(ancestor) === assetUuid)
            throw new Error('Prefab 不允许引用自身或祖先 Prefab。');
    }
    const facade = (_a = globalThis.cce) === null || _a === void 0 ? void 0 : _a.SceneFacadeManager;
    if (typeof (facade === null || facade === void 0 ? void 0 : facade.createNode) !== 'function')
        throw new Error('Creator Prefab 实例创建 API 不可用。');
    const beforeChildren = new Set((_b = parent.children) !== null && _b !== void 0 ? _b : []);
    let uuid;
    try {
        uuid = await facade.createNode({ parent: parent.uuid, assetUuid: requested.uuid, type: 'cc.Prefab',
            unlinkPrefab: false, snapshot: false, nameIncrease: false, autoAdaptToCreate: false });
    }
    catch (error) {
        for (const child of [...((_c = parent.children) !== null && _c !== void 0 ? _c : [])]) {
            if (!beforeChildren.has(child) && ((_d = nativePrefabIdentity(child)) === null || _d === void 0 ? void 0 : _d.assetUuid) === assetUuid) {
                child.removeFromParent();
                child.destroy();
            }
        }
        throw error;
    }
    const instance = ((_e = parent.children) !== null && _e !== void 0 ? _e : []).find((child) => child.uuid === uuid);
    const identity = nativePrefabIdentity(instance);
    if (typeof uuid !== 'string' || !identity || instance.parent !== parent || identity.assetUuid !== assetUuid || beforeChildren.has(instance)) {
        // Only the returned, newly-created child is eligible for cleanup.
        if (instance && !beforeChildren.has(instance)) {
            instance.removeFromParent();
            instance.destroy();
        }
        throw new Error(`节点“${parent.name}”的 Prefab 实例未保留原生链接，已拒绝导入。`);
    }
    return instance;
}
/** Editor creation is required: cloning a node does not prove a persistent nested link. */
async function configurePrefabAttachment(carrier, requested, _scene) {
    var _a, _b, _c;
    const previous = attachments.get(carrier);
    const existing = previous ? rememberPrefabAttachment(carrier, previous) : undefined;
    if (!requested) {
        removeOwnedPrefabAttachment(carrier);
        return;
    }
    for (const child of (_a = carrier.children) !== null && _a !== void 0 ? _a : []) {
        if (child !== existing && (((_b = child === null || child === void 0 ? void 0 : child._prefab) === null || _b === void 0 ? void 0 : _b.root) === child || ((_c = child === null || child === void 0 ? void 0 : child._prefab) === null || _c === void 0 ? void 0 : _c.instance))) {
            throw new Error(`节点“${carrier.name}”含有来源未知的 Prefab 实例，已停止替换。`);
        }
    }
    const assetUuid = (0, uuid_1.normalizeCocosUuid)(requested.uuid);
    if ((previous === null || previous === void 0 ? void 0 : previous.assetUuid) === assetUuid)
        return;
    const instance = await createLinkedPrefabInstance(carrier, requested);
    const identity = nativePrefabIdentity(instance);
    // Keep the Prefab's authored size, scale, rotation and internal components.
    instance.setPosition(0, 0, 0);
    if (existing) {
        existing.active = false;
        existing.removeFromParent();
        existing.destroy();
    }
    attachments.set(carrier, identity);
}
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoicHJlZmFiLWluc3RhbmNlLmpzIiwic291cmNlUm9vdCI6IiIsInNvdXJjZXMiOlsiLi4vc291cmNlL3ByZWZhYi1pbnN0YW5jZS50cyJdLCJuYW1lcyI6W10sIm1hcHBpbmdzIjoiOztBQU1BLDBDQUdDO0FBRUQsb0RBS0M7QUFFRCxvREFRQztBQUdELHdDQU9DO0FBRUQsc0RBRUM7QUFFRCw0REFTQztBQUVELGtFQVFDO0FBR0QsZ0VBNEJDO0FBR0QsOERBcUJDO0FBcEhELDJDQUFzRDtBQUl0RCxNQUFNLFdBQVcsR0FBRyxJQUFJLE9BQU8sRUFBb0MsQ0FBQztBQUVwRSxTQUFnQixlQUFlLENBQUMsSUFBUzs7SUFDckMsTUFBTSxLQUFLLEdBQUcsTUFBQSxNQUFBLE1BQUEsSUFBSSxhQUFKLElBQUksdUJBQUosSUFBSSxDQUFFLE9BQU8sMENBQUUsS0FBSywwQ0FBRSxLQUFLLG1DQUFJLE1BQUEsTUFBQSxJQUFJLGFBQUosSUFBSSx1QkFBSixJQUFJLENBQUUsT0FBTywwQ0FBRSxLQUFLLDBDQUFFLElBQUksQ0FBQztJQUN4RSxPQUFPLE9BQU8sS0FBSyxLQUFLLFFBQVEsSUFBSSxLQUFLLENBQUMsQ0FBQyxDQUFDLElBQUEseUJBQWtCLEVBQUMsS0FBSyxDQUFDLENBQUMsQ0FBQyxDQUFDLFNBQVMsQ0FBQztBQUN0RixDQUFDO0FBRUQsU0FBZ0Isb0JBQW9CLENBQUMsSUFBUzs7SUFDMUMsTUFBTSxTQUFTLEdBQUcsZUFBZSxDQUFDLElBQUksQ0FBQyxDQUFDO0lBQ3hDLE1BQU0sY0FBYyxHQUFHLE1BQUEsTUFBQSxJQUFJLGFBQUosSUFBSSx1QkFBSixJQUFJLENBQUUsT0FBTywwQ0FBRSxRQUFRLDBDQUFFLE1BQU0sQ0FBQztJQUN2RCxPQUFPLFNBQVMsSUFBSSxDQUFBLE1BQUEsSUFBSSxhQUFKLElBQUksdUJBQUosSUFBSSxDQUFFLE9BQU8sMENBQUUsSUFBSSxNQUFLLElBQUksSUFBSSxPQUFPLGNBQWMsS0FBSyxRQUFRLElBQUksY0FBYztRQUNwRyxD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LENBQUM7SUFDTCxDQUFDO0lBQ0QsTUFBTSxTQUFTLEdBQUcsSUFBQSx5QkFBa0IsRUFBQyxTQUFTLENBQUMsSUFBSSxDQUFDLENBQUM7SUFDckQsSUFBSSxDQUFBLFFBQVEsYUFBUixRQUFRLHVCQUFSLFFBQVEsQ0FBRSxTQUFTLE1BQUssU0FBUztRQUFFLE9BQU87SUFDOUMsTUFBTSxRQUFRLEdBQUcsTUFBTSwwQkFBMEIsQ0FBQyxPQUFPLEVBQUUsU0FBUyxDQUFDLENBQUM7SUFDdEUsTUFBTSxRQUFRLEdBQUcsb0JBQW9CLENBQUMsUUFBUSxDQUFFLENBQUM7SUFDakQsNEVBQTRFO0lBQzVFLFFBQVEsQ0FBQyxXQUFXLENBQUMsQ0FBQyxFQUFFLENBQUMsRUFBRSxDQUFDLENBQUMsQ0FBQztJQUM5QixJQUFJLFFBQVEsRUFBRSxDQUFDO1FBQUMsUUFBUSxDQUFDLE1BQU0sR0FBRyxLQUFLLENBQUM7UUFBQyxRQUFRLENBQUMsZ0JBQWdCLEVBQUUsQ0FBQztRQUFDLFFBQVEsQ0FBQyxPQUFPLEVBQUUsQ0FBQztJQUFDLENBQUM7SUFDM0YsV0FBVyxDQUFDLEdBQUcsQ0FBQyxPQUFPLEVBQUUsUUFBUSxDQUFDLENBQUM7QUFDdkMsQ0FBQyIsInNvdXJjZXNDb250ZW50IjpbImltcG9ydCB7IG5vcm1hbGl6ZUNvY29zVXVpZCB9IGZyb20gJy4vcm91bmR0cmlwL3V1aWQnO1xyXG5cclxuZXhwb3J0IGludGVyZmFjZSBQcmVmYWJJbnN0YW5jZUF0dGFjaG1lbnQgeyBhc3NldFV1aWQ6IHN0cmluZzsgaW5zdGFuY2VGaWxlSWQ6IHN0cmluZzsgZGlyZWN0PzogdHJ1ZSB9XHJcblxyXG5jb25zdCBhdHRhY2htZW50cyA9IG5ldyBXZWFrTWFwPG9iamVjdCwgUHJlZmFiSW5zdGFuY2VBdHRhY2htZW50PigpO1xyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIHByZWZhYkFzc2V0VXVpZChub2RlOiBhbnkpOiBzdHJpbmcgfCB1bmRlZmluZWQge1xyXG4gICAgY29uc3QgdmFsdWUgPSBub2RlPy5fcHJlZmFiPy5hc3NldD8uX3V1aWQgPz8gbm9kZT8uX3ByZWZhYj8uYXNzZXQ/LnV1aWQ7XHJcbiAgICByZXR1cm4gdHlwZW9mIHZhbHVlID09PSAnc3RyaW5nJyAmJiB2YWx1ZSA/IG5vcm1hbGl6ZUNvY29zVXVpZCh2YWx1ZSkgOiB1bmRlZmluZWQ7XHJcbn1cclxuXHJcbmV4cG9ydCBmdW5jdGlvbiBuYXRpdmVQcmVmYWJJZGVudGl0eShub2RlOiBhbnkpOiBQcmVmYWJJbnN0YW5jZUF0dGFjaG1lbnQgfCB1bmRlZmluZWQge1xyXG4gICAgY29uc3QgYXNzZXRVdWlkID0gcHJlZmFiQXNzZXRVdWlkKG5vZGUpO1xyXG4gICAgY29uc3QgaW5zdGFuY2VGaWxlSWQgPSBub2RlPy5fcHJlZmFiPy5pbnN0YW5jZT8uZmlsZUlkO1xyXG4gICAgcmV0dXJuIGFzc2V0VXVpZCAmJiBub2RlPy5fcHJlZmFiPy5yb290ID09PSBub2RlICYmIHR5cGVvZiBpbnN0YW5jZUZpbGVJZCA9PT0gJ3N0cmluZycgJiYgaW5zdGFuY2VGaWxlSWRcclxuICAgICAgICA/IHsgYXNzZXRVdWlkLCBpbnN0YW5jZUZpbGVJZCB9IDogdW5kZWZpbmVkO1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gaXNJbnNpZGVOZXN0ZWRQcmVmYWIobm9kZTogYW55LCByb290OiBhbnkpOiBib29sZWFuIHtcclxuICAgIGZvciAobGV0IGN1cnJlbnQgPSBub2RlOyBjdXJyZW50ICYmIGN1cnJlbnQgIT09IHJvb3Q7IGN1cnJlbnQgPSBjdXJyZW50LnBhcmVudCkge1xyXG4gICAgICAgIGNvbnN0IGluZm8gPSBjdXJyZW50Ll9wcmVmYWI7XHJcbiAgICAgICAgaWYgKGluZm8/LnJvb3QgJiYgaW5mby5yb290ICE9PSByb290KSByZXR1cm4gdHJ1ZTtcclxuICAgICAgICBjb25zdCBhc3NldCA9IHByZWZhYkFzc2V0VXVpZChjdXJyZW50KTtcclxuICAgICAgICBpZiAoYXNzZXQgJiYgcHJlZmFiQXNzZXRVdWlkKHJvb3QpICYmIGFzc2V0ICE9PSBwcmVmYWJBc3NldFV1aWQocm9vdCkpIHJldHVybiB0cnVlO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIGZhbHNlO1xyXG59XHJcblxyXG4vKiogU291cmNlIGZpbGVJZHMgcmVwZWF0IGFjcm9zcyBpbnN0YW5jZXM7IGluc3RhbmNlIHBhdGhzIHN1cHBseSB0aGUgb3V0ZXIgaWRlbnRpdHkuICovXHJcbmV4cG9ydCBmdW5jdGlvbiBwcmVmYWJTY29wZWRJZChub2RlOiBhbnksIHJvb3Q6IGFueSwgbG9jYWxJZDogc3RyaW5nKTogc3RyaW5nIHtcclxuICAgIGNvbnN0IHNjb3BlOiBzdHJpbmdbXSA9IFtdO1xyXG4gICAgZm9yIChsZXQgY3VycmVudCA9IG5vZGU7IGN1cnJlbnQgJiYgY3VycmVudCAhPT0gcm9vdDsgY3VycmVudCA9IGN1cnJlbnQucGFyZW50KSB7XHJcbiAgICAgICAgY29uc3QgaWRlbnRpdHkgPSBuYXRpdmVQcmVmYWJJZGVudGl0eShjdXJyZW50KTtcclxuICAgICAgICBpZiAoaWRlbnRpdHkpIHNjb3BlLnVuc2hpZnQoYCR7ZW5jb2RlVVJJQ29tcG9uZW50KGlkZW50aXR5LmFzc2V0VXVpZCl9OiR7ZW5jb2RlVVJJQ29tcG9uZW50KGlkZW50aXR5Lmluc3RhbmNlRmlsZUlkKX1gKTtcclxuICAgIH1cclxuICAgIHJldHVybiBzY29wZS5sZW5ndGggPyBgcHJlZmFiLWluc3RhbmNlLyR7c2NvcGUuam9pbignLycpfS8ke2VuY29kZVVSSUNvbXBvbmVudChsb2NhbElkKX1gIDogbG9jYWxJZDtcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIG93bmVkUHJlZmFiQXR0YWNobWVudChjYXJyaWVyOiBhbnkpOiBQcmVmYWJJbnN0YW5jZUF0dGFjaG1lbnQgfCB1bmRlZmluZWQge1xyXG4gICAgcmV0dXJuIGF0dGFjaG1lbnRzLmdldChjYXJyaWVyKTtcclxufVxyXG5cclxuZXhwb3J0IGZ1bmN0aW9uIHJlbWVtYmVyUHJlZmFiQXR0YWNobWVudChjYXJyaWVyOiBhbnksIGF0dGFjaG1lbnQ6IFByZWZhYkluc3RhbmNlQXR0YWNobWVudCk6IGFueSB7XHJcbiAgICBjb25zdCBleHBlY3RlZCA9IHsgYXNzZXRVdWlkOiBub3JtYWxpemVDb2Nvc1V1aWQoYXR0YWNobWVudC5hc3NldFV1aWQpLCBpbnN0YW5jZUZpbGVJZDogYXR0YWNobWVudC5pbnN0YW5jZUZpbGVJZCB9O1xyXG4gICAgY29uc3QgbWF0Y2hlcyA9IChjYXJyaWVyLmNoaWxkcmVuID8/IFtdKS5maWx0ZXIoKGNoaWxkOiBhbnkpID0+IHtcclxuICAgICAgICBjb25zdCBpZGVudGl0eSA9IG5hdGl2ZVByZWZhYklkZW50aXR5KGNoaWxkKTtcclxuICAgICAgICByZXR1cm4gY2hpbGQucGFyZW50ID09PSBjYXJyaWVyICYmIGlkZW50aXR5Py5hc3NldFV1aWQgPT09IGV4cGVjdGVkLmFzc2V0VXVpZCAmJiBpZGVudGl0eS5pbnN0YW5jZUZpbGVJZCA9PT0gZXhwZWN0ZWQuaW5zdGFuY2VGaWxlSWQ7XHJcbiAgICB9KTtcclxuICAgIGlmIChtYXRjaGVzLmxlbmd0aCAhPT0gMSkgdGhyb3cgbmV3IEVycm9yKGDoioLngrnigJwke2NhcnJpZXIubmFtZX3igJ3nmoTlj5fnrqEgUHJlZmFiIOWunuS+i+mTvuaOpeW3suS4ouWkseaIluS4jeWUr+S4gOOAgmApO1xyXG4gICAgYXR0YWNobWVudHMuc2V0KGNhcnJpZXIsIGV4cGVjdGVkKTtcclxuICAgIHJldHVybiBtYXRjaGVzWzBdO1xyXG59XHJcblxyXG5leHBvcnQgZnVuY3Rpb24gcmVtb3ZlT3duZWRQcmVmYWJBdHRhY2htZW50KGNhcnJpZXI6IGFueSk6IHZvaWQge1xyXG4gICAgY29uc3QgYXR0YWNobWVudCA9IGF0dGFjaG1lbnRzLmdldChjYXJyaWVyKTtcclxuICAgIGlmICghYXR0YWNobWVudCkgcmV0dXJuO1xyXG4gICAgY29uc3QgaW5zdGFuY2UgPSByZW1lbWJlclByZWZhYkF0dGFjaG1lbnQoY2FycmllciwgYXR0YWNobWVudCk7XHJcbiAgICBpbnN0YW5jZS5hY3RpdmUgPSBmYWxzZTtcclxuICAgIGluc3RhbmNlLnJlbW92ZUZyb21QYXJlbnQoKTtcclxuICAgIGluc3RhbmNlLmRlc3Ryb3koKTtcclxuICAgIGF0dGFjaG1lbnRzLmRlbGV0ZShjYXJyaWVyKTtcclxufVxyXG5cclxuLyoqIENyZWF0ZSBhbmQgdmVyaWZ5IG9uZSBkaXJlY3QgbmF0aXZlIGxpbmsgd2l0aG91dCBjaGFuZ2luZyBhdXRob3JlZCBnZW9tZXRyeS4gKi9cclxuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIGNyZWF0ZUxpbmtlZFByZWZhYkluc3RhbmNlKHBhcmVudDogYW55LCByZXF1ZXN0ZWQ6IHsgdXVpZDogc3RyaW5nIH0pOiBQcm9taXNlPGFueT4ge1xyXG4gICAgY29uc3QgYXNzZXRVdWlkID0gbm9ybWFsaXplQ29jb3NVdWlkKHJlcXVlc3RlZC51dWlkKTtcclxuICAgIGZvciAobGV0IGFuY2VzdG9yID0gcGFyZW50OyBhbmNlc3RvcjsgYW5jZXN0b3IgPSBhbmNlc3Rvci5wYXJlbnQpIHtcclxuICAgICAgICBpZiAocHJlZmFiQXNzZXRVdWlkKGFuY2VzdG9yKSA9PT0gYXNzZXRVdWlkKSB0aHJvdyBuZXcgRXJyb3IoJ1ByZWZhYiDkuI3lhYHorrjlvJXnlKjoh6rouqvmiJbnpZblhYggUHJlZmFi44CCJyk7XHJcbiAgICB9XHJcbiAgICBjb25zdCBmYWNhZGUgPSAoZ2xvYmFsVGhpcyBhcyBhbnkpLmNjZT8uU2NlbmVGYWNhZGVNYW5hZ2VyO1xyXG4gICAgaWYgKHR5cGVvZiBmYWNhZGU/LmNyZWF0ZU5vZGUgIT09ICdmdW5jdGlvbicpIHRocm93IG5ldyBFcnJvcignQ3JlYXRvciBQcmVmYWIg5a6e5L6L5Yib5bu6IEFQSSDkuI3lj6/nlKjjgIInKTtcclxuICAgIGNvbnN0IGJlZm9yZUNoaWxkcmVuID0gbmV3IFNldChwYXJlbnQuY2hpbGRyZW4gPz8gW10pO1xyXG4gICAgbGV0IHV1aWQ6IHVua25vd247XHJcbiAgICB0cnkge1xyXG4gICAgICAgIHV1aWQgPSBhd2FpdCBmYWNhZGUuY3JlYXRlTm9kZSh7IHBhcmVudDogcGFyZW50LnV1aWQsIGFzc2V0VXVpZDogcmVxdWVzdGVkLnV1aWQsIHR5cGU6ICdjYy5QcmVmYWInLFxyXG4gICAgICAgICAgICB1bmxpbmtQcmVmYWI6IGZhbHNlLCBzbmFwc2hvdDogZmFsc2UsIG5hbWVJbmNyZWFzZTogZmFsc2UsIGF1dG9BZGFwdFRvQ3JlYXRlOiBmYWxzZSB9KTtcclxuICAgIH0gY2F0Y2ggKGVycm9yKSB7XHJcbiAgICAgICAgZm9yIChjb25zdCBjaGlsZCBvZiBbLi4uKHBhcmVudC5jaGlsZHJlbiA/PyBbXSldKSB7XHJcbiAgICAgICAgICAgIGlmICghYmVmb3JlQ2hpbGRyZW4uaGFzKGNoaWxkKSAmJiBuYXRpdmVQcmVmYWJJZGVudGl0eShjaGlsZCk/LmFzc2V0VXVpZCA9PT0gYXNzZXRVdWlkKSB7XHJcbiAgICAgICAgICAgICAgICBjaGlsZC5yZW1vdmVGcm9tUGFyZW50KCk7IGNoaWxkLmRlc3Ryb3koKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgIH1cclxuICAgICAgICB0aHJvdyBlcnJvcjtcclxuICAgIH1cclxuICAgIGNvbnN0IGluc3RhbmNlID0gKHBhcmVudC5jaGlsZHJlbiA/PyBbXSkuZmluZCgoY2hpbGQ6IGFueSkgPT4gY2hpbGQudXVpZCA9PT0gdXVpZCk7XHJcbiAgICBjb25zdCBpZGVudGl0eSA9IG5hdGl2ZVByZWZhYklkZW50aXR5KGluc3RhbmNlKTtcclxuICAgIGlmICh0eXBlb2YgdXVpZCAhPT0gJ3N0cmluZycgfHwgIWlkZW50aXR5IHx8IGluc3RhbmNlLnBhcmVudCAhPT0gcGFyZW50IHx8IGlkZW50aXR5LmFzc2V0VXVpZCAhPT0gYXNzZXRVdWlkIHx8IGJlZm9yZUNoaWxkcmVuLmhhcyhpbnN0YW5jZSkpIHtcclxuICAgICAgICAvLyBPbmx5IHRoZSByZXR1cm5lZCwgbmV3bHktY3JlYXRlZCBjaGlsZCBpcyBlbGlnaWJsZSBmb3IgY2xlYW51cC5cclxuICAgICAgICBpZiAoaW5zdGFuY2UgJiYgIWJlZm9yZUNoaWxkcmVuLmhhcyhpbnN0YW5jZSkpIHsgaW5zdGFuY2UucmVtb3ZlRnJvbVBhcmVudCgpOyBpbnN0YW5jZS5kZXN0cm95KCk7IH1cclxuICAgICAgICB0aHJvdyBuZXcgRXJyb3IoYOiKgueCueKAnCR7cGFyZW50Lm5hbWV94oCd55qEIFByZWZhYiDlrp7kvovmnKrkv53nlZnljp/nlJ/pk77mjqXvvIzlt7Lmi5Lnu53lr7zlhaXjgIJgKTtcclxuICAgIH1cclxuICAgIHJldHVybiBpbnN0YW5jZTtcclxufVxyXG5cclxuLyoqIEVkaXRvciBjcmVhdGlvbiBpcyByZXF1aXJlZDogY2xvbmluZyBhIG5vZGUgZG9lcyBub3QgcHJvdmUgYSBwZXJzaXN0ZW50IG5lc3RlZCBsaW5rLiAqL1xyXG5leHBvcnQgYXN5bmMgZnVuY3Rpb24gY29uZmlndXJlUHJlZmFiQXR0YWNobWVudChjYXJyaWVyOiBhbnksIHJlcXVlc3RlZDogeyB1dWlkOiBzdHJpbmcgfSB8IHVuZGVmaW5lZCxcclxuICAgIF9zY2VuZTogYW55KTogUHJvbWlzZTx2b2lkPiB7XHJcbiAgICBjb25zdCBwcmV2aW91cyA9IGF0dGFjaG1lbnRzLmdldChjYXJyaWVyKTtcclxuICAgIGNvbnN0IGV4aXN0aW5nID0gcHJldmlvdXMgPyByZW1lbWJlclByZWZhYkF0dGFjaG1lbnQoY2FycmllciwgcHJldmlvdXMpIDogdW5kZWZpbmVkO1xyXG4gICAgaWYgKCFyZXF1ZXN0ZWQpIHtcclxuICAgICAgICByZW1vdmVPd25lZFByZWZhYkF0dGFjaG1lbnQoY2Fycmllcik7XHJcbiAgICAgICAgcmV0dXJuO1xyXG4gICAgfVxyXG4gICAgZm9yIChjb25zdCBjaGlsZCBvZiBjYXJyaWVyLmNoaWxkcmVuID8/IFtdKSB7XHJcbiAgICAgICAgaWYgKGNoaWxkICE9PSBleGlzdGluZyAmJiAoY2hpbGQ/Ll9wcmVmYWI/LnJvb3QgPT09IGNoaWxkIHx8IGNoaWxkPy5fcHJlZmFiPy5pbnN0YW5jZSkpIHtcclxuICAgICAgICAgICAgdGhyb3cgbmV3IEVycm9yKGDoioLngrnigJwke2NhcnJpZXIubmFtZX3igJ3lkKvmnInmnaXmupDmnKrnn6XnmoQgUHJlZmFiIOWunuS+i++8jOW3suWBnOatouabv+aNouOAgmApO1xyXG4gICAgICAgIH1cclxuICAgIH1cclxuICAgIGNvbnN0IGFzc2V0VXVpZCA9IG5vcm1hbGl6ZUNvY29zVXVpZChyZXF1ZXN0ZWQudXVpZCk7XHJcbiAgICBpZiAocHJldmlvdXM/LmFzc2V0VXVpZCA9PT0gYXNzZXRVdWlkKSByZXR1cm47XHJcbiAgICBjb25zdCBpbnN0YW5jZSA9IGF3YWl0IGNyZWF0ZUxpbmtlZFByZWZhYkluc3RhbmNlKGNhcnJpZXIsIHJlcXVlc3RlZCk7XHJcbiAgICBjb25zdCBpZGVudGl0eSA9IG5hdGl2ZVByZWZhYklkZW50aXR5KGluc3RhbmNlKSE7XHJcbiAgICAvLyBLZWVwIHRoZSBQcmVmYWIncyBhdXRob3JlZCBzaXplLCBzY2FsZSwgcm90YXRpb24gYW5kIGludGVybmFsIGNvbXBvbmVudHMuXHJcbiAgICBpbnN0YW5jZS5zZXRQb3NpdGlvbigwLCAwLCAwKTtcclxuICAgIGlmIChleGlzdGluZykgeyBleGlzdGluZy5hY3RpdmUgPSBmYWxzZTsgZXhpc3RpbmcucmVtb3ZlRnJvbVBhcmVudCgpOyBleGlzdGluZy5kZXN0cm95KCk7IH1cclxuICAgIGF0dGFjaG1lbnRzLnNldChjYXJyaWVyLCBpZGVudGl0eSk7XHJcbn1cclxuIl19