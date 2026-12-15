"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const fs_1 = require("fs");
const path_1 = require("path");
const package_json_1 = __importDefault(require("../../../package.json"));
const import_review_1 = require("./import-review");
const workflow_1 = require("./workflow");
const assets_1 = require("../../importer/assets");
const fonts_1 = require("../../importer/fonts");
const import_actions_1 = require("../../import-actions");
const node_name_1 = require("../../node-name");
const import_planner_1 = require("../../figma/import-planner");
const import_visibility_1 = require("../../import-visibility");
const common_list_1 = require("../../common-list");
const model_1 = require("./model");
const types_1 = require("../../types");
let panelHost = null;
let importReviewPanel = null;
let workflow = null;
let pendingImportReview = null;
let forceDocumentRead = false;
let toastTimer = null;
let importButtonResetTimer = null;
let nodeOverrideSaveTask = Promise.resolve();
let roundtripPreviewToken;
let roundtripPairToken;
let batchItems = [];
let activeBatchId;
let batchResult;
let batchProgress;
let batchSyncTask = Promise.resolve();
let batchSyncError;
let batchImportPending = false;
let batchStopRequested = false;
let previewRevision = 0;
let previewReadTask = Promise.resolve();
let batchRecoveryTimer = null;
const state = {
    document: null,
    settings: { ...types_1.DEFAULT_SETTINGS, localResourceFolders: [], fontMap: {} },
    preferredActions: new Map(),
    actions: new Map(),
    kinds: new Map(),
    commonListPrefabs: new Map(),
    renderKinds: new Map(),
    patches: new Set(),
    explicitIds: new Set(),
    names: new Map(),
    renamedIds: new Set(),
    defaults: new Map(),
    collapsed: new Set(),
    suppressed: new Set(),
    search: '',
    busy: false,
    runtimeCompatible: true,
    fontAssets: [],
};
function ignoredHiddenFrame(entry) {
    var _a;
    return state.settings.importHiddenLayers === false && ((_a = entry.item.document.tree[0]) === null || _a === void 0 ? void 0 : _a.visible) === false;
}
function availableFrames() { return batchItems.filter((entry) => !ignoredHiddenFrame(entry)); }
function selectedFrames() { return availableFrames().filter(({ item }) => item.enabled); }
function editorSnapshot() {
    var _a;
    return {
        document: state.document,
        preferredActions: new Map(state.preferredActions), actions: new Map(state.actions),
        kinds: new Map(state.kinds), patches: new Set(state.patches), explicitIds: new Set(state.explicitIds),
        commonListPrefabs: new Map(state.commonListPrefabs), renderKinds: new Map(state.renderKinds),
        names: new Map(state.names), renamedIds: new Set(state.renamedIds), defaults: new Map(state.defaults),
        collapsed: new Set(state.collapsed), suppressed: new Set(state.suppressed),
        selectedId: state.selectedId, search: state.search, treeScroll: element('#tree').scrollTop,
        preset: (_a = Array.from(root().querySelectorAll('[data-preset]')).find((button) => button.classList.contains('active'))) === null || _a === void 0 ? void 0 : _a.dataset.preset,
    };
}
function initialFrameEditor(document) {
    var _a, _b;
    const editor = {
        document, preferredActions: new Map(), actions: new Map(), kinds: new Map(),
        commonListPrefabs: new Map(), renderKinds: new Map(),
        patches: (0, model_1.defaultNineSliceIds)(document.tree), explicitIds: new Set(), names: new Map(), renamedIds: new Set(),
        defaults: new Map(), collapsed: new Set(), suppressed: new Set(), selectedId: (_a = document.tree[0]) === null || _a === void 0 ? void 0 : _a.id,
        search: '', treeScroll: 0, preset: 'smart',
    };
    for (const node of flatten(document.tree)) {
        const action = (0, model_1.smartActionForNode)(node);
        editor.preferredActions.set(node.id, action);
        editor.kinds.set(node.id, node.kind);
        editor.defaults.set(node.id, { action, kind: node.kind });
        editor.names.set(node.id, node.name);
        if ((0, common_list_1.commonListPrefabForUrl)(node.commonListPrefab))
            editor.commonListPrefabs.set(node.id, node.commonListPrefab);
    }
    for (const override of (_b = document.nodeOverrides) !== null && _b !== void 0 ? _b : []) {
        const node = findNode(override.id, document.tree);
        if (!node)
            continue;
        const name = (0, node_name_1.sanitizeNodeName)(override.name);
        if (name && name !== node.name) {
            editor.names.set(node.id, name);
            editor.renamedIds.add(node.id);
        }
        if (override.explicit) {
            const commonList = (0, common_list_1.commonListPrefabForUrl)(override.commonListPrefab);
            if (commonList)
                editor.commonListPrefabs.set(node.id, commonList.url);
            editor.preferredActions.set(node.id, safeAction(node, override.action, override.kind === 'commonList' && Boolean(commonList)));
            editor.kinds.set(node.id, commonList && override.action !== 'generate' ? 'commonList'
                : override.action === 'empty' ? node.kind : override.kind);
            if (override.action === 'render')
                editor.renderKinds.set(node.id, override.kind === 'button' ? 'button' : 'sprite');
            if (node.patchCandidate)
                editor.patches.add(node.id);
            else
                editor.patches.delete(node.id);
            editor.explicitIds.add(node.id);
            editor.preset = undefined;
        }
    }
    const preview = commonListPreview(editor);
    editor.patches = (0, model_1.defaultNineSliceIds)(preview.tree);
    const effective = (0, model_1.resolveEffectiveActions)(preview.tree, preview.preferredActions, editor.patches, editor.explicitIds, editor.renamedIds, state.settings.importHiddenLayers !== false);
    editor.actions = effective.actions;
    editor.suppressed = effective.suppressed;
    return editor;
}
function rememberActiveFrame() {
    const active = batchItems.find(({ item }) => item.id === activeBatchId);
    if (active)
        active.editor = editorSnapshot();
}
function frameName(entry) {
    var _a, _b, _c, _d;
    const editor = entry.item.id === activeBatchId ? state : entry.editor;
    return (_d = (_a = editor === null || editor === void 0 ? void 0 : editor.names.get(entry.item.rootId)) !== null && _a !== void 0 ? _a : (_c = (_b = entry.item.document.nodeOverrides) === null || _b === void 0 ? void 0 : _b.find((override) => override.id === entry.item.rootId)) === null || _c === void 0 ? void 0 : _c.name) !== null && _d !== void 0 ? _d : entry.item.name;
}
function batchConflicts() {
    var _a;
    const names = new Map();
    for (const entry of selectedFrames()) {
        const key = (0, assets_1.sanitizeAssetName)(frameName(entry)).toLocaleLowerCase();
        names.set(key, [...((_a = names.get(key)) !== null && _a !== void 0 ? _a : []), entry.item.id]);
    }
    return new Set(Array.from(names.values()).filter((ids) => ids.length > 1).flat());
}
function batchContext() {
    if (!batchItems.length)
        return undefined;
    let nodes = 0;
    let selectedNodes = 0;
    for (const entry of selectedFrames()) {
        const editor = entry.item.id === activeBatchId ? state : entry.editor;
        const all = flatten(entry.item.document.tree);
        nodes += all.length;
        selectedNodes += all.filter((node) => { var _a; return ((_a = editor === null || editor === void 0 ? void 0 : editor.actions.get(node.id)) !== null && _a !== void 0 ? _a : node.action) !== 'ignore'; }).length;
    }
    return {
        count: selectedFrames().length, total: availableFrames().length, nodes, selectedNodes,
        conflicts: batchConflicts().size > 0,
        ...(batchResult ? { result: {
                success: batchResult.items.filter((item) => item.status === 'success').length,
                failed: batchResult.items.filter((item) => item.status === 'failed').length,
                pending: batchResult.items.filter((item) => item.status === 'pending').length,
                stopped: batchResult.stopped,
            } } : {}),
    };
}
function batchFonts() {
    var _a, _b, _c;
    if (batchItems.length)
        return Array.from(new Set(selectedFrames().flatMap(({ item }) => item.document.fonts)));
    if (state.settings.importHiddenLayers === false && ((_a = state.document) === null || _a === void 0 ? void 0 : _a.tree.every((node) => node.visible === false)))
        return [];
    return (_c = (_b = state.document) === null || _b === void 0 ? void 0 : _b.fonts) !== null && _c !== void 0 ? _c : [];
}
function syncBatchItems(precedingPreview = previewReadTask) {
    const items = batchItems.map(({ item }) => ({ id: item.id, enabled: item.enabled }));
    batchSyncTask = batchSyncTask.catch(() => undefined).then(async () => {
        await precedingPreview.catch(() => undefined);
        await request('sync-batch-items', items);
        batchSyncError = undefined;
    }).catch((error) => {
        batchSyncError = error;
        showToast(errorMessage(error, '界面列表保存失败，请重试。'), true);
    });
    return batchSyncTask;
}
async function waitForBatchListReady() {
    // Snapshot both dependencies before waiting. Later previews may themselves
    // wait for a newly queued sync, so never make that sync depend on them.
    const precedingSync = batchSyncTask;
    const precedingPreview = previewReadTask;
    await precedingSync;
    await precedingPreview.catch(() => undefined);
    if (batchSyncError) {
        const previousMessage = errorMessage(batchSyncError, '界面列表保存失败，请重试。');
        // A failed save leaves the optimistic list unconfirmed. Retry its latest
        // contents once; only a successful backend acknowledgement clears it.
        await syncBatchItems(precedingPreview);
        if (batchSyncError)
            throw batchSyncError;
        if (element('#workflow-error-message').textContent === previousMessage)
            workflow === null || workflow === void 0 ? void 0 : workflow.clearError();
        if (element('#toast').textContent === previousMessage)
            showToast('界面列表已同步，可以继续。');
    }
}
function batchElement(tag, text = '', className = '') {
    const value = document.createElement(tag);
    value.textContent = text;
    value.className = className;
    return value;
}
function batchButton(text, action, className = 'text-button') {
    const button = batchElement('button', text, className);
    button.type = 'button';
    button.disabled = state.busy;
    button.onclick = action;
    return button;
}
function renderBatch() {
    const enabled = batchItems.length > 0;
    element('#batch-source-region').hidden = !enabled;
    element('#batch-frame-region').hidden = !enabled;
    element('#batch-target-region').hidden = !enabled;
    element('#batch-result-region').hidden = !enabled || (!batchResult && !batchProgress);
    const genericReview = root().querySelector('.result-review');
    if (genericReview)
        genericReview.hidden = enabled;
    element('#preset-scope').textContent = enabled ? '仅作用于当前界面' : '作用于全部节点';
    const available = availableFrames();
    const hiddenCount = batchItems.length - available.length;
    element('#batch-selected-count').textContent = `已选 ${selectedFrames().length} / ${available.length}`
        + (hiddenCount ? ` · ${hiddenCount} 个隐藏界面本次忽略` : '');
    element('#batch-toggle-all').textContent = available.length && selectedFrames().length === available.length ? '取消全选' : '全选';
    element('#batch-toggle-all').disabled = state.busy || available.length === 0;
    const list = element('#batch-source-list');
    const tabs = element('#batch-frame-tabs');
    const targets = element('#batch-target-list');
    list.replaceChildren();
    tabs.replaceChildren();
    targets.replaceChildren();
    const conflicts = batchConflicts();
    for (const entry of batchItems) {
        const { item } = entry;
        const hiddenIgnored = ignoredHiddenFrame(entry);
        const row = batchElement('div', '', `batch-item${item.enabled && !hiddenIgnored ? '' : ' is-disabled'}`);
        const checked = batchElement('input');
        checked.type = 'checkbox';
        checked.checked = item.enabled && !hiddenIgnored;
        checked.disabled = state.busy || hiddenIgnored;
        checked.dataset.batchChecked = item.id;
        checked.setAttribute('aria-label', `导入 ${frameName(entry)}`);
        checked.onchange = () => {
            if (state.busy || hiddenIgnored)
                return;
            item.enabled = checked.checked;
            syncBatchItems();
            renderBatch();
            renderFontMap();
            workflow === null || workflow === void 0 ? void 0 : workflow.render();
            if (activeBatchId === item.id && !item.enabled && selectedFrames().length)
                void activateFrame(selectedFrames()[0].item.id);
        };
        const copy = batchElement('div', '', 'batch-item-copy');
        const title = batchElement('div', '', 'batch-item-title');
        title.append(batchElement('span', frameName(entry)), batchElement('span', entry.configured ? '已配置' : '智能默认', `badge${entry.configured ? '' : ' subtle'}`));
        if (hiddenIgnored)
            title.append(batchElement('span', '隐藏 · 本次忽略', 'badge subtle'));
        if (conflicts.has(item.id))
            title.append(batchElement('span', '名称冲突', 'batch-status-failed'));
        copy.append(title, batchElement('div', `${item.sectionName ? `${item.sectionName} / ` : ''}${item.document.fileName} · ${flatten(item.document.tree).length} 节点`, 'batch-item-meta'));
        const actions = batchElement('div', '', 'batch-item-actions');
        const configure = batchButton(hiddenIgnored ? '允许导入隐藏图层' : '调整节点', () => {
            if (hiddenIgnored) {
                void setImportHiddenLayers(true);
                return;
            }
            if (!item.enabled) {
                item.enabled = true;
                syncBatchItems();
            }
            void activateFrame(item.id, true);
        });
        if (hiddenIgnored)
            configure.title = '仅修改导入选项，不改变 Figma 图层的显隐；已有 Prefab 不会删除';
        configure.dataset.batchConfigure = item.id;
        const remove = batchButton('×', () => {
            if (state.busy)
                return;
            rememberActiveFrame();
            batchItems = batchItems.filter((candidate) => candidate.item.id !== item.id);
            let nextId;
            if (activeBatchId === item.id) {
                activeBatchId = undefined;
                if (selectedFrames().length)
                    nextId = selectedFrames()[0].item.id;
                else if (batchItems.length)
                    nextId = batchItems[0].item.id;
                else {
                    state.document = null;
                    renderTree();
                    workflow === null || workflow === void 0 ? void 0 : workflow.batchReady();
                }
            }
            syncBatchItems();
            if (nextId)
                void activateFrame(nextId);
            renderBatch();
            renderFontMap();
            workflow === null || workflow === void 0 ? void 0 : workflow.render();
        }, 'icon-button');
        remove.dataset.batchRemove = item.id;
        remove.setAttribute('aria-label', `移除 ${frameName(entry)}`);
        actions.append(configure, remove);
        row.append(checked, copy, actions);
        list.append(row);
        if (!item.enabled || hiddenIgnored)
            continue;
        const tab = batchButton('', () => { void activateFrame(item.id); }, 'batch-frame-tab');
        tab.dataset.batchFrame = item.id;
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-selected', String(activeBatchId === item.id));
        tab.append(batchElement('strong', frameName(entry)), batchElement('small', entry.configured ? '已配置 · 自动保留' : '智能默认'));
        tabs.append(tab);
        const target = batchElement('label', '', `batch-target-row${conflicts.has(item.id) ? ' is-conflict' : ''}`);
        target.append(batchElement('span', item.name));
        const name = batchElement('input');
        name.type = 'text';
        name.value = frameName(entry);
        name.disabled = state.busy;
        name.dataset.batchName = item.id;
        name.setAttribute('aria-label', `${item.name} 的 Prefab 名称`);
        name.title = `assets/${element('#prefab-folder').value}/${(0, assets_1.sanitizeAssetName)(frameName(entry))}.prefab`;
        name.onchange = () => { void renameFrame(entry, name.value); };
        target.append(name);
        targets.append(target);
    }
    const active = batchItems.find(({ item }) => item.id === activeBatchId);
    element('#batch-active-name').textContent = active ? `正在调整：${frameName(active)}` : '选择一个界面开始调整';
    element('#batch-active-status').textContent = active && ignoredHiddenFrame(active) ? '隐藏 · 本次忽略'
        : (active === null || active === void 0 ? void 0 : active.configured) ? '修改已保留' : '沿用智能默认';
    element('#batch-conflicts').hidden = conflicts.size === 0;
    element('#batch-conflicts').textContent = `有 ${conflicts.size} 个界面的 Prefab 文件名重复（忽略大小写）。请改名后开始导入。`;
    renderBatchResults();
}
function renderBatchResults() {
    var _a, _b, _c, _d, _e, _f;
    const rows = (_b = (_a = batchProgress === null || batchProgress === void 0 ? void 0 : batchProgress.items) !== null && _a !== void 0 ? _a : batchResult === null || batchResult === void 0 ? void 0 : batchResult.items) !== null && _b !== void 0 ? _b : [];
    const list = element('#batch-result-list');
    list.replaceChildren();
    for (const item of rows) {
        const row = batchElement('div', '', 'batch-item');
        const copy = batchElement('div', '', 'batch-item-copy');
        copy.append(batchElement('div', item.name, 'batch-item-title'), batchElement('div', (_f = (_d = (_c = item.error) !== null && _c !== void 0 ? _c : item.prefabUrl) !== null && _d !== void 0 ? _d : (_e = item.warnings) === null || _e === void 0 ? void 0 : _e.join('；')) !== null && _f !== void 0 ? _f : (item.status === 'pending' ? '等待继续导入' : ''), 'batch-item-meta'));
        const status = { pending: '未完成', running: '正在导入', success: '已完成', failed: '失败' }[item.status];
        const actions = batchElement('div', '', 'batch-item-actions');
        actions.append(batchElement('span', status, `batch-status-${item.status}`));
        if (item.reviewId || item.review) {
            const review = batchButton('检查结果', () => { void openBatchReview(item); });
            review.dataset.batchReview = item.id;
            actions.append(review);
        }
        row.append(copy, actions);
        list.append(row);
    }
    const success = rows.filter((item) => item.status === 'success').length;
    const failed = rows.filter((item) => item.status === 'failed').length;
    const pending = rows.filter((item) => item.status === 'pending').length;
    element('#batch-result-count').textContent = `${success} / ${rows.length} 已完成`;
    element('#batch-retry-failed').hidden = !failed || state.busy;
    element('#batch-resume-pending').hidden = !pending || state.busy;
    element('#batch-result-note').textContent = rows.some((item) => item.requiresAttention)
        ? '部分项的保存状态需要检查。请先在 Cocos 确认当前目标与保存状态，再重试或继续。'
        : '点击每一项的“检查结果”查看对应报告；重试和继续会跳过已完成项。';
}
async function openBatchReview(item) {
    var _a, _b;
    if (state.busy)
        return;
    try {
        const reviewId = (_a = item.reviewId) !== null && _a !== void 0 ? _a : (_b = item.review) === null || _b === void 0 ? void 0 : _b.id;
        const review = reviewId ? await request('get-import-review', reviewId) : null;
        if (!review)
            throw new Error('该项检查报告已过期，请重新导入后查看。');
        importReviewPanel === null || importReviewPanel === void 0 ? void 0 : importReviewPanel.open(review);
    }
    catch (error) {
        showToast(errorMessage(error, '读取检查结果失败。'), true);
    }
}
async function activateFrame(id, navigate = false) {
    var _a, _b, _c, _d;
    if (state.busy)
        return;
    const entry = batchItems.find(({ item }) => item.id === id);
    if (!entry)
        return;
    const alreadyActive = activeBatchId === id && state.document;
    rememberActiveFrame();
    const oldId = activeBatchId;
    const oldEditor = editorSnapshot();
    const settings = readSettings(false);
    if (settings)
        state.settings = settings;
    previewRevision++;
    setBusy(true);
    try {
        await waitForBatchListReady();
        const loaded = alreadyActive ? state.document : await request('activate-batch-item', id);
        if (!alreadyActive && (loaded === null || loaded === void 0 ? void 0 : loaded.fontAssets)) {
            state.fontAssets = loaded.fontAssets;
            entry.item.document.fontAssets = loaded.fontAssets;
        }
        activeBatchId = id;
        if (entry.editor) {
            Object.assign(state, entry.editor);
            reconcileActions();
        }
        else
            initializeDocument(loaded !== null && loaded !== void 0 ? loaded : entry.item.document, false);
        element('#tree-search').value = state.search;
        element('#file-name').textContent = (_b = (_a = state.document) === null || _a === void 0 ? void 0 : _a.fileName) !== null && _b !== void 0 ? _b : '';
        element('#preview-stage').classList.remove('has-image', 'is-loading');
        element('#preview-image').removeAttribute('src');
        element('#preview-meta').textContent = '选择节点查看预览';
        renderTree();
        element('#tree').scrollTop = (_d = (_c = entry.editor) === null || _c === void 0 ? void 0 : _c.treeScroll) !== null && _d !== void 0 ? _d : 0;
        const preset = entry.editor ? entry.editor.preset : state.explicitIds.size ? undefined : 'smart';
        root().querySelectorAll('[data-preset]').forEach((button) => button.classList.toggle('active', button.dataset.preset === preset));
        renderFontMap();
    }
    catch (error) {
        activeBatchId = oldId;
        Object.assign(state, oldEditor);
        showToast(errorMessage(error, '切换界面失败，请重试。'), true);
    }
    finally {
        setBusy(false);
        renderBatch();
        updateSummary();
        if (navigate && activeBatchId === id)
            workflow === null || workflow === void 0 ? void 0 : workflow.navigate(2);
        if (activeBatchId === id && (workflow === null || workflow === void 0 ? void 0 : workflow.step) === 2 && state.selectedId) {
            const selected = findNode(state.selectedId);
            if (selected)
                void preview(selected);
        }
    }
}
async function renameFrame(entry, value) {
    if (state.busy)
        return;
    const name = (0, node_name_1.sanitizeNodeName)(value);
    if (!name) {
        showToast('Prefab 名称不能为空。', true);
        renderBatch();
        return;
    }
    await activateFrame(entry.item.id);
    if (activeBatchId !== entry.item.id)
        return;
    state.names.set(entry.item.rootId, name);
    if (name === entry.item.name)
        state.renamedIds.delete(entry.item.rootId);
    else
        state.renamedIds.add(entry.item.rootId);
    entry.configured = true;
    persistNodeOverrides();
    rememberActiveFrame();
    renderTree();
    renderBatch();
    updateSummary();
}
function root() {
    return panelHost.$.app;
}
function element(selector) {
    const value = root().querySelector(selector);
    if (!value) {
        throw new Error(`Panel element not found: ${selector}`);
    }
    return value;
}
async function request(message, ...args) {
    return await Editor.Message.request(package_json_1.default.name, message, ...args);
}
function showToast(message, error = false) {
    const toast = element('#toast');
    toast.textContent = message;
    toast.classList.toggle('error', error);
    toast.classList.add('show');
    const credentialDialog = root().querySelector('#credential-dialog');
    const credentialStatus = root().querySelector('#credential-status');
    if ((credentialDialog === null || credentialDialog === void 0 ? void 0 : credentialDialog.open) && credentialStatus) {
        credentialStatus.hidden = false;
        credentialStatus.textContent = message;
        credentialStatus.classList.toggle('error', error);
    }
    if (toastTimer) {
        clearTimeout(toastTimer);
    }
    toastTimer = setTimeout(() => toast.classList.remove('show'), 3400);
}
function errorMessage(error, fallback) {
    if (error instanceof Error && error.message) {
        return error.message;
    }
    if (typeof error === 'string' && error.trim()) {
        return error;
    }
    if (error && typeof error === 'object' && 'message' in error
        && typeof error.message === 'string') {
        return error.message;
    }
    return fallback;
}
function setConnection(vault) {
    var _a;
    const pill = element('#connection-pill');
    pill.classList.toggle('is-online', vault.hasToken);
    pill.classList.toggle('is-offline', !vault.hasToken);
    element('#connection-label').textContent = vault.hasToken ? '凭据就绪' : '未连接';
    element('#vault-badge').textContent = vault.persistent ? '系统加密' : '会话存储';
    element('#vault-note').textContent = (_a = vault.warning) !== null && _a !== void 0 ? _a : (vault.persistent ? `由 ${vault.backend} 加密，项目中仅保存非敏感设置` : 'Token 不写入项目文件');
    (element('#verify-token')).disabled = !vault.hasToken;
    (element('#clear-token')).disabled = !vault.hasToken;
    workflow === null || workflow === void 0 ? void 0 : workflow.setConnection(vault.hasToken);
}
function flatten(nodes) {
    return nodes.flatMap((node) => [node, ...flatten(node.children)]);
}
function findNode(id, nodes) {
    var _a, _b;
    if (nodes === void 0) { nodes = (_b = (_a = state.document) === null || _a === void 0 ? void 0 : _a.tree) !== null && _b !== void 0 ? _b : []; }
    for (const node of nodes) {
        if (node.id === id) {
            return node;
        }
        const child = findNode(id, node.children);
        if (child) {
            return child;
        }
    }
    return undefined;
}
function renderFontMap() {
    var _a;
    const list = element('#font-map-list');
    list.replaceChildren();
    const families = batchFonts();
    if (!families.length) {
        const empty = document.createElement('div');
        empty.className = 'font-map-empty';
        empty.textContent = '读取 Figma 后，这里会列出检测到的字体。';
        list.appendChild(empty);
        return;
    }
    if (!state.fontAssets.length) {
        const empty = document.createElement('div');
        empty.className = 'font-map-empty is-warning';
        empty.textContent = '项目 assets 内没有检测到 .ttf / .otf / .fnt / .woff 字体资源。';
        list.appendChild(empty);
    }
    for (const family of families) {
        const row = document.createElement('div');
        row.className = 'font-map-row';
        const source = document.createElement('span');
        source.className = 'font-map-source';
        source.textContent = family;
        source.title = family;
        const arrow = document.createElement('span');
        arrow.className = 'font-map-arrow';
        arrow.textContent = '→';
        const select = document.createElement('select');
        select.className = 'font-map-select';
        select.dataset.fontFamily = family;
        select.setAttribute('aria-label', `${family} 映射字体`);
        select.appendChild(option('', '不映射（使用默认字体）'));
        const automatic = (0, fonts_1.findFontAsset)(family, state.fontAssets);
        const hasMapping = Object.prototype.hasOwnProperty.call(state.settings.fontMap, family);
        const selected = hasMapping ? state.settings.fontMap[family] : (_a = automatic === null || automatic === void 0 ? void 0 : automatic.url) !== null && _a !== void 0 ? _a : '';
        if (selected && !state.fontAssets.some((asset) => asset.url === selected)) {
            // Assigning an unmatched select.value becomes empty in the real
            // renderer. Keep the persisted reference while AssetDB is indexing.
            select.appendChild(option(selected, `已保存（资源暂未就绪） · ${selected}`));
        }
        for (const asset of state.fontAssets) {
            const item = option(asset.url, `${asset.name} · ${asset.relativePath}`);
            item.selected = asset.url === selected;
            select.appendChild(item);
        }
        select.value = selected;
        row.append(source, arrow, select);
        list.appendChild(row);
    }
}
function safeAction(node, action, commonList = false) {
    if (commonList && (0, import_actions_1.normalizeImportAction)(action) === 'generate')
        return 'generate';
    return (0, import_planner_1.normalizeFigmaSliceDecision)({ action: (0, import_actions_1.normalizeImportAction)(action), kind: node.kind, nineSlice: false }, node.patchCandidate).action;
}
function initializeDocument(document, navigate = true) {
    var _a, _b;
    state.document = document;
    state.preferredActions.clear();
    state.actions.clear();
    state.kinds.clear();
    state.commonListPrefabs.clear();
    state.renderKinds.clear();
    state.patches.clear();
    state.explicitIds.clear();
    state.names.clear();
    state.renamedIds.clear();
    state.defaults.clear();
    state.collapsed.clear();
    state.suppressed.clear();
    state.selectedId = (_a = document.tree[0]) === null || _a === void 0 ? void 0 : _a.id;
    pendingImportReview = null;
    for (const node of flatten(document.tree)) {
        const action = (0, model_1.smartActionForNode)(node);
        state.preferredActions.set(node.id, action);
        state.kinds.set(node.id, node.kind);
        state.defaults.set(node.id, { action, kind: node.kind });
        state.names.set(node.id, node.name);
        if ((0, common_list_1.commonListPrefabForUrl)(node.commonListPrefab))
            state.commonListPrefabs.set(node.id, node.commonListPrefab);
    }
    state.patches = (0, model_1.defaultNineSliceIds)(document.tree);
    for (const override of (_b = document.nodeOverrides) !== null && _b !== void 0 ? _b : []) {
        const node = findNode(override.id, document.tree);
        if (!node) {
            continue;
        }
        const customName = (0, node_name_1.sanitizeNodeName)(override.name);
        if (customName && customName !== node.name) {
            state.names.set(node.id, customName);
            state.renamedIds.add(node.id);
        }
        if (override.explicit === true) {
            const commonList = (0, common_list_1.commonListPrefabForUrl)(override.commonListPrefab);
            if (commonList)
                state.commonListPrefabs.set(node.id, commonList.url);
            state.kinds.set(node.id, commonList && override.action !== 'generate' ? 'commonList'
                : override.action === 'empty' ? node.kind : override.kind);
            state.preferredActions.set(node.id, safeAction(node, override.action, override.kind === 'commonList' && Boolean(commonList)));
            if (override.action === 'render')
                state.renderKinds.set(node.id, override.kind === 'button' ? 'button' : 'sprite');
            if (node.patchCandidate) {
                state.patches.add(node.id);
            }
            else {
                state.patches.delete(node.id);
            }
            state.explicitIds.add(node.id);
        }
    }
    reconcileActions();
    root().querySelectorAll('[data-preset]').forEach((button) => {
        button.classList.toggle('active', state.explicitIds.size === 0 && button.dataset.preset === 'smart');
    });
    element('#file-name').textContent = document.fileName;
    element('#source-url').value = document.sourceUrl;
    element('#font-hint').textContent = document.fonts.length
        ? `检测到：${document.fonts.join('、')}`
        : '当前文件尚未发现字体。';
    renderFontMap();
    renderTree(true);
    updateSummary();
    if (navigate)
        workflow === null || workflow === void 0 ? void 0 : workflow.documentReady();
}
function applySettings(settings) {
    var _a, _b, _c;
    state.settings = { ...settings, fontMap: { ...settings.fontMap }, importHiddenLayers: settings.importHiddenLayers !== false };
    element('#source-url').value = settings.sourceUrl;
    element('#asset-folder').value = settings.assetFolder;
    element('#prefab-folder').value = settings.prefabFolder;
    const localResourceFolders = ((_a = settings.localResourceFolders) === null || _a === void 0 ? void 0 : _a.length)
        ? settings.localResourceFolders
        : settings.localResourceFolder
            ? [settings.localResourceFolder]
            : [];
    for (let index = 0; index < 3; index += 1) {
        const input = element(`#local-resource-folder-${index}`);
        input.value = (_b = localResourceFolders[index]) !== null && _b !== void 0 ? _b : '';
        input.title = (_c = localResourceFolders[index]) !== null && _c !== void 0 ? _c : '';
    }
    element('#scale').value = String(settings.scale);
    element('#update-existing').checked = settings.updateExisting;
    element('#refresh-assets').checked = settings.refreshAssets;
    element('#auto-save').checked = settings.autoSave;
    element('#import-hidden-layers').checked = state.settings.importHiddenLayers;
    updateTargetHint();
    renderFontMap();
    workflow === null || workflow === void 0 ? void 0 : workflow.render();
}
function readSettings(showError = true) {
    const fontMap = { ...state.settings.fontMap };
    root().querySelectorAll('[data-font-family]').forEach((select) => {
        var _a;
        const family = (_a = select.dataset.fontFamily) === null || _a === void 0 ? void 0 : _a.trim();
        if (family && select.value) {
            fontMap[family] = select.value;
        }
    });
    const scale = Number(element('#scale').value);
    if (!Number.isFinite(scale) || scale < 0.25 || scale > 4) {
        if (showError) {
            showToast('导入倍率必须在 0.25 到 4 之间。', true);
        }
        return null;
    }
    const assetFolder = element('#asset-folder').value.trim();
    if (!assetFolder) {
        if (showError) {
            showToast('请选择项目 assets 下的资源输出目录。', true);
        }
        return null;
    }
    const prefabFolder = element('#prefab-folder').value.trim();
    if (!prefabFolder) {
        if (showError) {
            showToast('请选择预制体输出目录。', true);
        }
        return null;
    }
    return {
        sourceUrl: element('#source-url').value.trim(),
        assetFolder,
        prefabFolder,
        localResourceFolders: Array.from({ length: 3 }, (_, index) => element(`#local-resource-folder-${index}`).value.trim()),
        localResourceFolder: element('#local-resource-folder-0').value.trim(),
        scale,
        updateExisting: element('#update-existing').checked,
        refreshAssets: element('#refresh-assets').checked,
        autoSave: element('#auto-save').checked,
        importHiddenLayers: element('#import-hidden-layers').checked,
        fontMap,
    };
}
async function persistPanelSettings(settings) {
    state.settings = { ...settings, fontMap: { ...settings.fontMap } };
    await request('save-settings', state.settings);
}
function setBusy(value) {
    value = value || Boolean(workflow === null || workflow === void 0 ? void 0 : workflow.pending);
    state.busy = value;
    // Capture editable control states before the existing button lock changes them.
    workflow === null || workflow === void 0 ? void 0 : workflow.render();
    element('#fetch-document').disabled = value;
    element('#save-token').disabled = value;
    element('#pick-asset-folder').disabled = value;
    element('#pick-prefab-folder').disabled = value;
    element('#roundtrip-detect').disabled = value;
    element('#roundtrip-preview').disabled = value
        || element('#roundtrip-root').value === '';
    element('#roundtrip-pair').disabled = value || !roundtripPairToken;
    element('#roundtrip-apply').disabled = value || !roundtripPreviewToken;
    for (let index = 0; index < 3; index += 1) {
        element(`#pick-local-resource-folder-${index}`).disabled = value;
        element(`#clear-local-resource-folder-${index}`).disabled = value;
    }
    element('#import-button').disabled = value
        || !state.document
        || !state.runtimeCompatible;
    element('#cancel-import').classList.toggle('is-hidden', !value);
    workflow === null || workflow === void 0 ? void 0 : workflow.render();
    root().querySelectorAll('[data-name-for], [data-action-for], [data-kind-for], [data-common-list-for]').forEach((control) => { control.disabled = value; });
}
function resetRoundtripTokens() {
    roundtripPreviewToken = undefined;
    roundtripPairToken = undefined;
    element('#roundtrip-pair').disabled = true;
    element('#roundtrip-apply').disabled = true;
}
function roundtripSource() {
    const source = element('#source-url').value.trim();
    if (!source) {
        showToast('请输入 Figma 文件或节点链接。', true);
        return null;
    }
    return source;
}
function renderRoundtripPreview(preview) {
    roundtripPreviewToken = preview.previewToken;
    roundtripPairToken = preview.pairToken;
    const lines = [
        `目标：${preview.assetUrl}`,
        `Prefab：${preview.prefabUuid}`,
        `Surface：${preview.surfaceId} · Figma ${preview.figmaVersion} · Ledger ${preview.ledgerGeneration}`,
        `将修改 ${preview.plan.apply.length} 项 · 保留 Cocos ${preview.plan.preserveCocos.length} 项 · 已收敛 ${preview.plan.converged.length} 项`,
        `冲突 ${preview.plan.conflicts.length} 项 · 不支持 ${preview.plan.unsupported.length} 项 · 只读未改 ${preview.plan.readonlyUnchanged.length} 项`,
        preview.pairRequired
            ? preview.pairEligible ? '首次使用：证据一致，请先确认配对 Surface（只写 ledger，不改 Prefab）。' : '首次使用：Pair 证据不一致，需从当前 Prefab 重新导出。'
            : preview.blockers.length ? `阻断：${preview.blockers.join(', ')}` : '预览通过，可原子应用整个不可变计划。',
    ];
    element('#roundtrip-summary').textContent = lines.join('\n');
    element('#roundtrip-pair').disabled = !roundtripPairToken;
    element('#roundtrip-apply').disabled = !roundtripPreviewToken;
}
function updateTargetHint() {
    if (!state.runtimeCompatible) {
        element('#action-note').textContent = '主进程与面板版本不一致，需要完整重启 Cocos Creator';
        return;
    }
    element('#action-note').textContent = '导入到当前场景 Canvas 根节点下；Frame 链接将自动创建并打开预制体';
}
function resetImportButton() {
    const button = element('#import-button');
    button.classList.remove('is-running', 'is-success', 'is-error');
    button.removeAttribute('aria-busy');
    button.title = '导入到当前打开场景或预制体';
    element('#import-button-label').textContent = '开始导入';
    element('#import-button-percent').textContent = '→';
    element('#import-button-progress').style.width = '0%';
}
function importProgress(event) {
    const value = Math.max(0, Math.min(1, event.value));
    if (event.phase === 'assets') {
        return 0.05 + value * 0.55;
    }
    if (event.phase === 'scene') {
        return 0.6 + value * 0.38;
    }
    return event.phase === 'done' ? 1 : 0;
}
function updateProgress(event) {
    var _a;
    if (event.batch && batchItems.length) {
        batchProgress = event.batch;
        const currentRow = event.batch.items.find((item) => item.id === event.batch.itemId);
        const current = (currentRow === null || currentRow === void 0 ? void 0 : currentRow.status) === 'running' ? importProgress(event) : 0;
        event = {
            ...event,
            value: Math.min(1, (event.batch.completed + current) / Math.max(1, event.batch.total)),
            message: `${event.batch.index} / ${event.batch.total} · ${event.batch.name} · ${event.message}`,
        };
        renderBatchResults();
    }
    if (['fetch', 'assets', 'scene'].includes(event.phase))
        setBusy(true);
    workflow === null || workflow === void 0 ? void 0 : workflow.progress(event);
    const region = element('#progress-region');
    const busy = ['fetch', 'assets', 'scene'].includes(event.phase);
    region.classList.toggle('is-busy', busy);
    region.classList.toggle('is-error', event.phase === 'error');
    element('#progress-label').textContent = event.message;
    const value = Math.max(0, Math.min(1, event.value));
    element('#progress-percent').textContent = `${Math.round(value * 100)}%`;
    element('#progress-bar').style.width = `${value * 100}%`;
    const button = element('#import-button');
    const importing = event.phase === 'assets' || event.phase === 'scene';
    if (importButtonResetTimer) {
        clearTimeout(importButtonResetTimer);
        importButtonResetTimer = null;
    }
    if (importing) {
        const progress = event.batch ? value : importProgress(event);
        button.classList.add('is-running');
        button.classList.remove('is-success', 'is-error');
        button.setAttribute('aria-busy', 'true');
        button.title = event.message;
        element('#import-button-label').textContent = event.phase === 'assets' ? '准备资源' : '构建节点';
        element('#import-button-percent').textContent = `${Math.round(progress * 100)}%`;
        element('#import-button-progress').style.width = `${progress * 100}%`;
    }
    else if (event.phase === 'done') {
        button.classList.remove('is-running', 'is-error');
        button.classList.add('is-success');
        button.removeAttribute('aria-busy');
        element('#import-button-label').textContent = '导入完成';
        element('#import-button-percent').textContent = '100%';
        element('#import-button-progress').style.width = '100%';
        importButtonResetTimer = setTimeout(resetImportButton, 1400);
    }
    else if (event.phase === 'error' || event.phase === 'cancelled') {
        button.classList.remove('is-running', 'is-success');
        button.classList.add('is-error');
        button.removeAttribute('aria-busy');
        element('#import-button-label').textContent = event.phase === 'cancelled' ? '已取消' : '导入失败';
        element('#import-button-percent').textContent = '重试';
        importButtonResetTimer = setTimeout(resetImportButton, 1800);
    }
    if (['done', 'error', 'cancelled', 'idle'].includes(event.phase)) {
        setBusy(false);
    }
    if (event.phase === 'done' && !(workflow === null || workflow === void 0 ? void 0 : workflow.pending) && pendingImportReview) {
        const review = pendingImportReview;
        pendingImportReview = null;
        workflow === null || workflow === void 0 ? void 0 : workflow.complete({ review });
        importReviewPanel === null || importReviewPanel === void 0 ? void 0 : importReviewPanel.open(review);
    }
    if (((_a = event.batch) === null || _a === void 0 ? void 0 : _a.result) && !batchImportPending && batchItems.length) {
        if (batchRecoveryTimer)
            clearTimeout(batchRecoveryTimer);
        workflow === null || workflow === void 0 ? void 0 : workflow.end();
        setBusy(false);
        completeBatchPresentation(event.batch.result);
    }
}
function descendants(node) {
    return node.children.flatMap((child) => [child, ...descendants(child)]);
}
function commonListPreview(editor = state) {
    var _a, _b;
    const selections = new Map([...editor.commonListPrefabs].filter(([id, url]) => editor.kinds.get(id) === 'commonList' && Boolean((0, common_list_1.commonListPrefabForUrl)(url))));
    return (0, model_1.applyCommonListPreview)((_b = (_a = editor.document) === null || _a === void 0 ? void 0 : _a.tree) !== null && _b !== void 0 ? _b : [], editor.preferredActions, selections, editor.explicitIds, state.settings.importHiddenLayers !== false);
}
function missingCommonList(editor) {
    var _a, _b;
    return flatten((_b = (_a = editor.document) === null || _a === void 0 ? void 0 : _a.tree) !== null && _b !== void 0 ? _b : []).find((node) => editor.kinds.get(node.id) === 'commonList'
        && editor.actions.get(node.id) === 'generate' && !(0, common_list_1.commonListPrefabForUrl)(editor.commonListPrefabs.get(node.id)));
}
function commonListValidationError() {
    var _a, _b;
    if (batchItems.length) {
        for (const entry of selectedFrames()) {
            const editor = entry.item.id === activeBatchId ? state : (_a = entry.editor) !== null && _a !== void 0 ? _a : initialFrameEditor(entry.item.document);
            const missing = missingCommonList(editor);
            if (missing)
                return `请为“${frameName(entry)} / ${(_b = editor.names.get(missing.id)) !== null && _b !== void 0 ? _b : missing.name}”选择公共 List 预制体。`;
        }
    }
    else {
        const missing = missingCommonList(state);
        if (missing)
            return `请为“${effectiveNodeName(missing)}”选择公共 List 预制体。`;
    }
    return undefined;
}
function nodeOverride(node, editor, effective) {
    var _a, _b, _c, _d, _e, _f;
    const action = (_a = (effective ? editor.actions : editor.preferredActions).get(node.id)) !== null && _a !== void 0 ? _a : (0, model_1.smartActionForNode)(node);
    const generatedKind = (_b = editor.kinds.get(node.id)) !== null && _b !== void 0 ? _b : node.kind;
    const commonList = generatedKind === 'commonList' ? (0, common_list_1.commonListPrefabForUrl)(editor.commonListPrefabs.get(node.id)) : undefined;
    const activeList = action === 'generate' && Boolean(commonList);
    const kind = action === 'empty' ? 'node'
        : action === 'render' ? (_c = editor.renderKinds.get(node.id)) !== null && _c !== void 0 ? _c : (generatedKind === 'button' ? 'button' : 'sprite')
            : generatedKind;
    const chosenKind = kind === 'commonList' && !commonList ? (_e = (_d = editor.defaults.get(node.id)) === null || _d === void 0 ? void 0 : _d.kind) !== null && _e !== void 0 ? _e : node.kind : kind;
    const value = {
        id: node.id, action,
        kind: (0, import_actions_1.isNodeOverrideKind)(chosenKind) ? chosenKind : 'auto',
        nineSlice: action !== 'empty' && !activeList && editor.patches.has(node.id), explicit: editor.explicitIds.has(node.id),
        ...(commonList ? { commonListPrefab: commonList.url } : {}),
        ...(editor.renamedIds.has(node.id) ? { name: (_f = editor.names.get(node.id)) !== null && _f !== void 0 ? _f : node.name } : {}),
    };
    return (0, import_planner_1.normalizeFigmaSliceDecision)(value, activeList ? false : node.patchCandidate);
}
function reconcileActions() {
    const preview = commonListPreview();
    state.patches = (0, model_1.defaultNineSliceIds)(preview.tree);
    const effective = (0, model_1.resolveEffectiveActions)(preview.tree, preview.preferredActions, state.patches, state.explicitIds, state.renamedIds, state.settings.importHiddenLayers !== false);
    state.actions = effective.actions;
    state.suppressed = effective.suppressed;
}
function reconcileBatchVisibility() {
    var _a;
    rememberActiveFrame();
    for (const entry of batchItems) {
        if (!((_a = entry.editor) === null || _a === void 0 ? void 0 : _a.document))
            continue;
        const editor = entry.editor;
        const preview = commonListPreview(editor);
        editor.patches = (0, model_1.defaultNineSliceIds)(preview.tree);
        const effective = (0, model_1.resolveEffectiveActions)(preview.tree, preview.preferredActions, editor.patches, editor.explicitIds, editor.renamedIds, state.settings.importHiddenLayers !== false);
        editor.actions = effective.actions;
        editor.suppressed = effective.suppressed;
    }
    reconcileActions();
    rememberActiveFrame();
}
async function setImportHiddenLayers(enabled) {
    var _a;
    if (state.busy)
        return;
    element('#import-hidden-layers').checked = enabled;
    const settings = (_a = readSettings(false)) !== null && _a !== void 0 ? _a : { ...state.settings, importHiddenLayers: enabled };
    state.settings = settings;
    reconcileBatchVisibility();
    renderTree();
    renderFontMap();
    updateSummary();
    await persistPanelSettings(settings);
    const active = batchItems.find(({ item }) => item.id === activeBatchId);
    if (active && ignoredHiddenFrame(active) && selectedFrames().length)
        await activateFrame(selectedFrames()[0].item.id);
}
function setAction(node, action) {
    state.preferredActions.set(node.id, safeAction(node, action, state.kinds.get(node.id) === 'commonList'
        && Boolean((0, common_list_1.commonListPrefabForUrl)(state.commonListPrefabs.get(node.id)))));
    reconcileActions();
}
function effectiveNodeName(node) {
    var _a;
    return (_a = state.names.get(node.id)) !== null && _a !== void 0 ? _a : node.name;
}
function updatePreviewMeta(node) {
    element('#preview-meta').textContent = `${effectiveNodeName(node)} · ${Math.round(node.width)}×${Math.round(node.height)}`;
}
function explicitOverrides() {
    if (!state.document) {
        return [];
    }
    return flatten(state.document.tree)
        .filter((node) => state.explicitIds.has(node.id) || state.renamedIds.has(node.id))
        .map((node) => nodeOverride(node, state, false));
}
function persistNodeOverrides() {
    if (!state.document || missingCommonList(state)) {
        return;
    }
    const fileKey = state.document.fileKey;
    const active = batchItems.find(({ item }) => item.id === activeBatchId);
    if (active) {
        active.configured = true;
        rememberActiveFrame();
        renderBatch();
    }
    const overrides = explicitOverrides();
    const scopeIds = flatten(state.document.tree).map((node) => node.id);
    // Serialize writes so a slower earlier request can never overwrite a newer
    // strategy snapshot after rapid select changes.
    nodeOverrideSaveTask = nodeOverrideSaveTask
        .catch(() => undefined)
        .then(async () => {
        await request('save-node-overrides', fileKey, overrides, scopeIds);
    })
        .catch((error) => {
        showToast(errorMessage(error, '节点策略保存失败。'), true);
    });
}
function matches(node) {
    if (!state.search) {
        return true;
    }
    const haystack = `${effectiveNodeName(node)} ${node.name} ${node.type} ${node.id}`.toLowerCase();
    if (haystack.includes(state.search)) {
        return true;
    }
    return node.children.some(matches);
}
function option(value, label) {
    const item = document.createElement('option');
    item.value = value;
    item.textContent = label;
    return item;
}
function makeSelect(className, value, items, label) {
    const select = document.createElement('select');
    select.className = className;
    select.setAttribute('aria-label', label);
    for (const [key, text] of items) {
        select.appendChild(option(key, text));
    }
    select.value = value;
    return select;
}
function appendTreeNode(container, node, depth) {
    var _a, _b, _c;
    if (!matches(node)) {
        return;
    }
    const row = document.createElement('div');
    row.className = `tree-row${state.selectedId === node.id ? ' is-selected' : ''}`;
    row.dataset.nodeId = node.id;
    row.setAttribute('role', 'treeitem');
    row.setAttribute('aria-level', String(depth + 1));
    const main = document.createElement('div');
    main.className = 'node-main';
    main.style.setProperty('--depth', String(depth));
    const collapse = document.createElement('button');
    collapse.className = `collapse${node.children.length ? '' : ' is-leaf'}`;
    collapse.type = 'button';
    collapse.dataset.collapse = node.id;
    collapse.textContent = state.collapsed.has(node.id) ? '›' : '⌄';
    collapse.setAttribute('aria-label', state.collapsed.has(node.id) ? '展开' : '折叠');
    const dot = document.createElement('span');
    dot.className = `type-dot ${node.type === 'TEXT' ? 'text'
        : (0, model_1.isVectorNodeType)(node.type) ? 'vector'
            : node.type.includes('COMPONENT') || node.type === 'INSTANCE' ? 'component'
                : ''}`;
    const copy = document.createElement('div');
    copy.className = 'node-copy';
    const displayName = effectiveNodeName(node);
    const name = document.createElement('div');
    name.className = `node-name${state.renamedIds.has(node.id) ? ' is-renamed' : ''}`;
    name.textContent = displayName;
    const selectedAction = safeAction(node, (_a = state.actions.get(node.id)) !== null && _a !== void 0 ? _a : node.action);
    const strategySummary = (0, model_1.strategySummaryForNode)(node, state.explicitIds.has(node.id), selectedAction);
    name.title = [
        state.renamedIds.has(node.id) ? `Figma 原名：${node.name}` : '选择节点，在右侧修改导入节点名',
        strategySummary.strategy,
        strategySummary.warning,
    ]
        .filter(Boolean)
        .join(' · ');
    const meta = document.createElement('div');
    meta.className = 'node-meta';
    meta.textContent = `${node.type} · ${Math.round(node.width)}×${Math.round(node.height)}`;
    copy.append(name, meta);
    if (strategySummary.strategy) {
        const strategy = document.createElement('div');
        strategy.className = 'node-strategy';
        strategy.textContent = strategySummary.strategy;
        strategy.title = strategySummary.strategy;
        copy.appendChild(strategy);
    }
    if (strategySummary.warning) {
        const warning = document.createElement('div');
        warning.className = 'node-warning';
        warning.textContent = `⚠ ${strategySummary.warning}`;
        warning.title = strategySummary.warning;
        copy.appendChild(warning);
    }
    row.classList.toggle('has-detail', Boolean(strategySummary.strategy || strategySummary.warning));
    main.append(collapse, dot, copy);
    const actionBadge = document.createElement('span');
    actionBadge.className = 'node-action-badge';
    actionBadge.textContent = (_c = (_b = (0, model_1.actionOptionsForNode)(node).find(([value]) => value === selectedAction)) === null || _b === void 0 ? void 0 : _b[1]) !== null && _c !== void 0 ? _c : selectedAction;
    actionBadge.title = strategySummary.strategy || actionBadge.textContent;
    row.append(main, actionBadge);
    container.appendChild(row);
    if (!state.collapsed.has(node.id) || state.search) {
        node.children.forEach((child) => appendTreeNode(container, child, depth + 1));
    }
}
function renderNodeProperties() {
    var _a, _b, _c, _d, _e, _f, _g;
    const container = element('#node-properties');
    container.replaceChildren();
    const node = state.selectedId ? findNode(state.selectedId, commonListPreview().tree) : undefined;
    const stage = element('#preview-stage');
    stage.classList.toggle('is-empty-node', Boolean(node && state.actions.get(node.id) === 'empty'));
    if (!node) {
        const empty = document.createElement('p');
        empty.className = 'inspector-empty';
        empty.textContent = '选择节点，查看预览并调整导入设置。';
        container.appendChild(empty);
        return;
    }
    const displayName = effectiveNodeName(node);
    const field = (label, control) => {
        const row = document.createElement('label');
        row.className = 'field';
        const heading = document.createElement('span');
        heading.textContent = label;
        row.append(heading, control);
        container.appendChild(row);
    };
    const name = document.createElement('input');
    name.type = 'text';
    name.className = 'node-name-input';
    name.value = displayName;
    name.maxLength = 96;
    name.spellcheck = false;
    name.dataset.nameFor = node.id;
    name.setAttribute('aria-label', `${node.name} 导入节点名`);
    name.title = `Figma 原名：${node.name}；Enter 保存，Esc 取消`;
    name.disabled = state.busy;
    field('导入节点名', name);
    const selectedAction = safeAction(node, (_a = state.actions.get(node.id)) !== null && _a !== void 0 ? _a : node.action);
    const actionOptions = (0, model_1.actionOptionsForNode)(node);
    const action = makeSelect('action-select', selectedAction, actionOptions, `${displayName} 导入方式`);
    action.dataset.actionFor = node.id;
    action.disabled = state.busy;
    field('导入方式', action);
    const summary = (0, model_1.strategySummaryForNode)(node, state.explicitIds.has(node.id), selectedAction);
    const note = document.createElement('div');
    note.className = 'node-inspector-note';
    if (selectedAction === 'empty') {
        const width = Math.max(1, node.width), height = Math.max(1, node.height);
        const scale = Math.min(120 / width, 90 / height);
        stage.style.setProperty('--frame-width', `${width * scale}px`);
        stage.style.setProperty('--frame-height', `${height * scale}px`);
        updatePreviewMeta(node);
        note.textContent = (_b = summary.strategy) !== null && _b !== void 0 ? _b : '';
        container.appendChild(note);
        return;
    }
    const generatedKind = (_c = state.kinds.get(node.id)) !== null && _c !== void 0 ? _c : node.kind;
    const selectedKind = selectedAction === 'render'
        ? (_d = state.renderKinds.get(node.id)) !== null && _d !== void 0 ? _d : (generatedKind === 'button' ? 'button' : 'sprite') : generatedKind;
    const effectiveKind = (0, model_1.effectiveKindForNode)(node, selectedKind, selectedAction, state.patches.has(node.id));
    const kindOptions = (0, model_1.kindOptionsForAction)(selectedAction);
    const kind = makeSelect('kind-select', (0, import_actions_1.isNodeOverrideKind)(effectiveKind) ? effectiveKind : 'auto', kindOptions, `${displayName} 节点类型`);
    kind.dataset.kindFor = node.id;
    kind.disabled = state.busy;
    field('节点类型', kind);
    if (selectedAction === 'generate' && selectedKind === 'commonList') {
        const selected = (0, common_list_1.commonListPrefabForUrl)(state.commonListPrefabs.get(node.id));
        const commonList = makeSelect('common-list-select', (_e = selected === null || selected === void 0 ? void 0 : selected.url) !== null && _e !== void 0 ? _e : '', [['', '请选择公共 List 预制体'], ...common_list_1.COMMON_LIST_PREFABS.map((prefab) => [prefab.url, prefab.name])], `${displayName} 公共 List 预制体`);
        commonList.dataset.commonListFor = node.id;
        commonList.disabled = state.busy;
        field('公共 List 预制体', commonList);
    }
    const patch = document.createElement('label');
    patch.className = 'toggle-row patch-toggle';
    patch.title = node.patchCandidate
        ? '按 Figma 原始边界导入。可改为「空节点」或「忽略」。'
        : '该节点不是有效的 Figma 分片';
    const patchInput = document.createElement('input');
    patchInput.type = 'checkbox';
    patchInput.dataset.patchFor = node.id;
    patchInput.checked = state.patches.has(node.id);
    patchInput.disabled = true;
    const patchIcon = document.createElement('span');
    patchIcon.textContent = node.patchCandidate
        ? node.sliceMode === 'nine' ? 'Figma 九宫 · 优先启用' : node.sliceMode ? 'Figma 三宫 · 优先启用' : 'Figma 三 / 九宫 · 优先启用'
        : '切片 · 非候选节点';
    patch.append(patchInput, patchIcon);
    container.appendChild(patch);
    const hiddenIgnored = (0, import_visibility_1.hiddenLayerIds)((_g = (_f = state.document) === null || _f === void 0 ? void 0 : _f.tree) !== null && _g !== void 0 ? _g : [], state.settings.importHiddenLayers !== false).has(node.id);
    for (const text of [selectedAction === 'generate' && selectedKind === 'commonList' && !(0, common_list_1.commonListPrefabForUrl)(state.commonListPrefabs.get(node.id))
            ? '请选择具体的公共 List 预制体后再导入；选择前沿用原节点策略。' : undefined,
        hiddenIgnored ? '隐藏图层 · 本次忽略（含其子树）；开启“导入隐藏图层”可恢复原策略' : undefined,
        summary.strategy, `Figma 原名：${node.name}`, summary.warning]) {
        if (!text)
            continue;
        const paragraph = document.createElement('p');
        paragraph.textContent = text;
        if (text === summary.warning)
            paragraph.className = 'node-warning';
        note.appendChild(paragraph);
    }
    container.appendChild(note);
}
function renderTree(resetScroll = false, updateInspector = true) {
    const tree = element('#tree');
    (0, model_1.rerenderPreservingScroll)(tree, () => {
        tree.replaceChildren();
        if (!state.document) {
            const empty = document.createElement('div');
            empty.className = 'empty-state';
            const glyph = document.createElement('span');
            glyph.className = 'empty-glyph';
            glyph.textContent = '↳';
            const title = document.createElement('strong');
            title.textContent = '还没有节点';
            const body = document.createElement('p');
            body.textContent = '读取 Figma 链接后，可为每个节点选择导入方式。';
            empty.append(glyph, title, body);
            tree.appendChild(empty);
            return;
        }
        commonListPreview().tree.forEach((node) => appendTreeNode(tree, node, 0));
    }, resetScroll);
    if (updateInspector)
        renderNodeProperties();
}
function updateSummary() {
    if (batchItems.length) {
        rememberActiveFrame();
        renderBatch();
    }
    const nodes = state.document ? flatten(state.document.tree) : [];
    const selected = nodes.filter((node) => state.actions.get(node.id) !== 'ignore');
    element('#node-count').textContent = `${nodes.length} 节点`;
    element('#selection-summary').textContent = state.document
        ? `${selected.length} / ${nodes.length} 个节点将参与导入`
        : '等待设计数据';
    element('#import-button').disabled = state.busy
        || !state.document
        || !selected.length
        || !state.runtimeCompatible
        || Boolean(commonListValidationError());
    workflow === null || workflow === void 0 ? void 0 : workflow.render();
}
async function preview(node) {
    if (state.busy) {
        return;
    }
    state.selectedId = node.id;
    const revision = ++previewRevision;
    const frameId = activeBatchId;
    renderTree();
    updatePreviewMeta(node);
    const stage = element('#preview-stage');
    const image = element('#preview-image');
    stage.classList.remove('has-image', 'is-loading');
    image.removeAttribute('src');
    if (state.actions.get(node.id) === 'empty')
        return;
    stage.classList.add('is-loading');
    try {
        const precedingSync = batchSyncTask;
        const read = previewReadTask.catch(() => undefined).then(async () => {
            await precedingSync;
            if (previewRevision !== revision || frameId !== activeBatchId)
                return null;
            return request('get-preview', node.id);
        });
        previewReadTask = read.catch(() => undefined);
        const result = await read;
        if (!result)
            return;
        if (state.selectedId !== node.id || previewRevision !== revision || frameId !== activeBatchId) {
            return;
        }
        await new Promise((resolve, reject) => {
            image.onload = () => resolve();
            image.onerror = () => reject(new Error('预览图片加载失败。'));
            image.src = result.url;
        });
        if (previewRevision === revision)
            stage.classList.add('has-image');
    }
    catch (error) {
        if (previewRevision === revision)
            showToast(error instanceof Error ? error.message : '预览失败。', true);
    }
    finally {
        if (previewRevision === revision)
            stage.classList.remove('is-loading');
    }
}
function renderAfterActionChange() {
    const node = state.selectedId && findNode(state.selectedId);
    if (node && element('#preview-stage').classList.contains('is-empty-node') !== (state.actions.get(node.id) === 'empty')) {
        void preview(node);
    }
    else {
        renderTree();
    }
}
function applyPreset(name) {
    if (!state.document) {
        return;
    }
    const all = flatten(state.document.tree);
    if (name === 'smart') {
        state.explicitIds.clear();
        state.patches = (0, model_1.defaultNineSliceIds)(state.document.tree);
        for (const node of all) {
            const original = state.defaults.get(node.id);
            state.preferredActions.set(node.id, original.action);
            state.kinds.set(node.id, original.kind);
        }
    }
    else if (name === 'editable') {
        for (const node of all) {
            state.preferredActions.set(node.id, (0, model_1.isVectorNodeType)(node.type) ? 'render' : 'generate');
            state.explicitIds.add(node.id);
        }
    }
    else {
        for (const node of all) {
            state.preferredActions.set(node.id, node.children.length
                ? 'generate'
                : 'render');
            state.explicitIds.add(node.id);
        }
    }
    reconcileActions();
    root().querySelectorAll('[data-preset]').forEach((button) => {
        button.classList.toggle('active', button.dataset.preset === name);
    });
    renderAfterActionChange();
    updateSummary();
    persistNodeOverrides();
}
async function importToScene() {
    var _a, _b;
    if (workflow && workflow.step !== 3)
        return;
    if (!state.runtimeCompatible) {
        showToast('扩展主进程仍是旧版，请保存项目并完整重启 Cocos Creator。', true);
        return;
    }
    if (!state.document || state.busy) {
        return;
    }
    const settings = readSettings();
    if (!settings) {
        workflow === null || workflow === void 0 ? void 0 : workflow.fail('请检查导入倍率与输出目录，修正后再次导入。');
        return;
    }
    state.settings = settings;
    reconcileBatchVisibility();
    const validationError = commonListValidationError();
    if (validationError) {
        workflow === null || workflow === void 0 ? void 0 : workflow.fail(validationError);
        showToast(validationError, true);
        return;
    }
    if (batchItems.length) {
        await importBatchFrames(settings);
        return;
    }
    const overrides = flatten(commonListPreview().tree).map((node) => nodeOverride(node, state, true));
    workflow === null || workflow === void 0 ? void 0 : workflow.begin('import');
    setBusy(true);
    updateProgress({ phase: 'assets', value: 0, message: '正在准备导入…' });
    try {
        const result = await request('import-selection', { overrides, settings });
        const fallbackNote = ((_a = result === null || result === void 0 ? void 0 : result.warnings) === null || _a === void 0 ? void 0 : _a.length)
            ? `；${result.warnings.length} 条导入/收尾提示（详见结果检查）`
            : '';
        showToast((result === null || result === void 0 ? void 0 : result.prefabUrl)
            ? `导入完成，已创建预制体：${result.prefabUrl}${fallbackNote}`
            : `导入完成，已在场景中选中根节点${fallbackNote}。`);
        workflow === null || workflow === void 0 ? void 0 : workflow.complete(result);
        const review = (_b = result.review) !== null && _b !== void 0 ? _b : pendingImportReview;
        pendingImportReview = null;
        if (review)
            importReviewPanel === null || importReviewPanel === void 0 ? void 0 : importReviewPanel.open(review);
    }
    catch (error) {
        const message = errorMessage(error, '导入失败。');
        updateProgress({ phase: (workflow === null || workflow === void 0 ? void 0 : workflow.cancelled) ? 'cancelled' : 'error', value: 0, message });
        showToast(message, !(workflow === null || workflow === void 0 ? void 0 : workflow.cancelled));
    }
    finally {
        workflow === null || workflow === void 0 ? void 0 : workflow.end();
        setBusy(false);
        updateSummary();
    }
}
function mergeBatchItems(items) {
    var _a;
    for (const item of items) {
        const previous = batchItems.find((entry) => entry.item.id === item.id);
        if (previous)
            previous.item = { ...item, enabled: previous.item.enabled };
        else
            batchItems.push({ item, editor: initialFrameEditor(item.document), configured: Boolean((_a = item.document.nodeOverrides) === null || _a === void 0 ? void 0 : _a.length) });
    }
}
async function readBatchSource() {
    var _a, _b, _c, _d, _e, _f;
    if (state.busy)
        return;
    if (workflow && !workflow.credentialsReady) {
        workflow.openCredentials();
        return;
    }
    const source = element('#source-url').value.trim();
    if (!source) {
        showToast('请粘贴 Figma Section 或 Frame 链接。', true);
        return;
    }
    rememberActiveFrame();
    const settings = readSettings(false);
    if (settings)
        state.settings = settings;
    workflow === null || workflow === void 0 ? void 0 : workflow.begin('fetch');
    setBusy(true);
    updateProgress({ phase: 'fetch', value: 0.05, message: '正在读取并识别 Figma 界面…' });
    let activate;
    try {
        await waitForBatchListReady();
        const result = await request('resolve-batch-source', source);
        if (result.document && !result.items.length) {
            batchItems = [];
            activeBatchId = undefined;
            batchResult = undefined;
            batchProgress = undefined;
            syncBatchItems();
            state.fontAssets = (_a = result.document.fontAssets) !== null && _a !== void 0 ? _a : state.fontAssets;
            initializeDocument(result.document);
        }
        else {
            mergeBatchItems(result.items);
            batchResult = undefined;
            batchProgress = undefined;
            state.fontAssets = Array.from(new Map(batchItems.flatMap(({ item }) => { var _a; return (_a = item.document.fontAssets) !== null && _a !== void 0 ? _a : []; }).map((font) => [font.url, font])).values());
            activate = (_e = (_c = (_b = selectedFrames().find(({ item }) => item.id === activeBatchId)) === null || _b === void 0 ? void 0 : _b.item.id) !== null && _c !== void 0 ? _c : (_d = selectedFrames()[0]) === null || _d === void 0 ? void 0 : _d.item.id) !== null && _e !== void 0 ? _e : (_f = batchItems[0]) === null || _f === void 0 ? void 0 : _f.item.id;
            activeBatchId = undefined;
            syncBatchItems();
            element('#source-url').value = '';
            workflow === null || workflow === void 0 ? void 0 : workflow.batchReady();
            showToast(`已添加 ${result.added} 个界面${result.duplicates ? `，跳过 ${result.duplicates} 个重复项` : ''}。`);
        }
    }
    catch (error) {
        const message = errorMessage(error, '读取失败。');
        if (!(workflow === null || workflow === void 0 ? void 0 : workflow.cancelled))
            workflow === null || workflow === void 0 ? void 0 : workflow.fail(message);
        showToast((workflow === null || workflow === void 0 ? void 0 : workflow.cancelled) ? '读取已取消，配置已保留。' : message, !(workflow === null || workflow === void 0 ? void 0 : workflow.cancelled));
    }
    finally {
        workflow === null || workflow === void 0 ? void 0 : workflow.end();
        setBusy(false);
        if (activate)
            await activateFrame(activate);
        renderBatch();
        updateSummary();
    }
}
function overridesForFrame(entry) {
    var _a;
    const editor = (_a = entry.editor) !== null && _a !== void 0 ? _a : initialFrameEditor(entry.item.document);
    return flatten(commonListPreview(editor).tree).map((node) => nodeOverride(node, editor, true));
}
async function importBatchFrames(settings, ids) {
    if (state.busy || batchImportPending)
        return;
    state.settings = settings;
    reconcileBatchVisibility();
    rememberActiveFrame();
    const entries = selectedFrames().filter(({ item }) => !ids || ids.has(item.id));
    if (!entries.length) {
        showToast('请先勾选要导入的界面。', true);
        return;
    }
    const incomplete = entries.find((entry) => { var _a; return missingCommonList((_a = entry.editor) !== null && _a !== void 0 ? _a : initialFrameEditor(entry.item.document)); });
    if (incomplete) {
        workflow === null || workflow === void 0 ? void 0 : workflow.fail('请先为已选择的公共 List 类型指定具体预制体。');
        return;
    }
    if (batchConflicts().size) {
        workflow === null || workflow === void 0 ? void 0 : workflow.fail('存在重复的 Prefab 文件名，请先在清单中改名。');
        return;
    }
    batchImportPending = true;
    batchProgress = undefined;
    batchStopRequested = false;
    const previous = batchResult;
    workflow === null || workflow === void 0 ? void 0 : workflow.begin('import');
    setBusy(true);
    renderBatch();
    updateProgress({ phase: 'assets', value: 0, message: `准备导入 ${entries.length} 个界面…` });
    try {
        await waitForBatchListReady();
        await nodeOverrideSaveTask;
        if (batchStopRequested) {
            completeBatchPresentation({ id: 'stopped-before-start', stopped: true, completed: 0, total: entries.length,
                items: entries.map(({ item }) => ({ id: item.id, name: item.name, sourceUrl: item.sourceUrl, status: 'pending' })) });
            return;
        }
        const result = await request('import-batch', {
            items: entries.map((entry) => ({ id: entry.item.id, overrides: overridesForFrame(entry) })), settings,
            failurePolicy: 'continue', preserveResults: Boolean(ids),
        });
        const merged = ids && previous ? previous.items.map((item) => { var _a; return (_a = result.items.find((next) => next.id === item.id)) !== null && _a !== void 0 ? _a : item; }) : result.items;
        batchResult = { ...result, items: merged, total: merged.length, completed: merged.filter((item) => item.status === 'success' || item.status === 'failed').length };
        batchProgress = undefined;
        pendingImportReview = null;
        const created = merged.reduce((sum, item) => { var _a; return sum + ((_a = item.created) !== null && _a !== void 0 ? _a : 0); }, 0);
        const updated = merged.reduce((sum, item) => { var _a; return sum + ((_a = item.updated) !== null && _a !== void 0 ? _a : 0); }, 0);
        workflow === null || workflow === void 0 ? void 0 : workflow.complete({ created, updated, warnings: merged.flatMap((item) => { var _a; return (_a = item.warnings) !== null && _a !== void 0 ? _a : []; }) });
        showToast(`本批完成：成功 ${merged.filter((item) => item.status === 'success').length} 项，失败 ${merged.filter((item) => item.status === 'failed').length} 项。`);
    }
    catch (error) {
        const message = errorMessage(error, '批量导入失败。');
        workflow === null || workflow === void 0 ? void 0 : workflow.fail(message);
        showToast(message, true);
    }
    finally {
        batchImportPending = false;
        workflow === null || workflow === void 0 ? void 0 : workflow.end();
        setBusy(false);
        renderBatch();
        updateSummary();
    }
}
async function retryBatch(status) {
    if (state.busy || !batchResult)
        return;
    const settings = readSettings();
    if (!settings)
        return;
    const ids = new Set(batchResult.items.filter((item) => item.status === status).map((item) => item.id));
    await importBatchFrames(settings, ids);
}
function completeBatchPresentation(result) {
    batchResult = result;
    batchProgress = undefined;
    workflow === null || workflow === void 0 ? void 0 : workflow.complete({
        created: result.items.reduce((sum, item) => { var _a; return sum + ((_a = item.created) !== null && _a !== void 0 ? _a : 0); }, 0),
        updated: result.items.reduce((sum, item) => { var _a; return sum + ((_a = item.updated) !== null && _a !== void 0 ? _a : 0); }, 0),
        warnings: result.items.flatMap((item) => { var _a; return (_a = item.warnings) !== null && _a !== void 0 ? _a : []; }),
    });
    renderBatch();
}
function watchRestoredBatch() {
    batchRecoveryTimer = setTimeout(async () => {
        if (!panelHost)
            return;
        try {
            const recovered = await request('get-batch-state');
            if (recovered.running) {
                batchProgress = recovered.running;
                renderBatchResults();
                watchRestoredBatch();
                return;
            }
            workflow === null || workflow === void 0 ? void 0 : workflow.end();
            setBusy(false);
            if (recovered.lastResult)
                completeBatchPresentation(recovered.lastResult);
            else
                workflow === null || workflow === void 0 ? void 0 : workflow.fail('后台批量任务已经结束，请检查 Cocos 中的导入结果。');
        }
        catch (error) {
            workflow === null || workflow === void 0 ? void 0 : workflow.end();
            setBusy(false);
            workflow === null || workflow === void 0 ? void 0 : workflow.fail(errorMessage(error, '读取后台批量任务失败。'));
        }
    }, 800);
}
async function openImportReview(tab = 'assets') {
    var _a;
    if (state.busy)
        return;
    try {
        const review = await request('get-import-review');
        if (review) {
            importReviewPanel === null || importReviewPanel === void 0 ? void 0 : importReviewPanel.open(review);
            const index = ['assets', 'nodes', 'source'].indexOf(tab);
            if (index > 0)
                (_a = element('#import-review-dialog').querySelectorAll('.review-tabs button')[index]) === null || _a === void 0 ? void 0 : _a.click();
        }
        else
            showToast('本次插件会话尚无导入检查结果，请先完成一次导入。');
    }
    catch (error) {
        showToast(errorMessage(error, '读取检查结果失败。'), true);
    }
}
function bindEvents() {
    element('#open-import-review').addEventListener('click', () => { void openImportReview(); });
    element('#save-token').addEventListener('click', async () => {
        const input = element('#token-input');
        if (!input.value.trim()) {
            showToast('请输入 Figma Token。', true);
            return;
        }
        let saved = false;
        setBusy(true);
        try {
            const vault = await request('set-token', input.value);
            input.value = '';
            setConnection(vault);
            saved = true;
            showToast(vault.persistent ? 'Token 已由系统加密保存。' : 'Token 已保存到本次会话。');
        }
        catch (error) {
            showToast(error instanceof Error ? error.message : '保存失败。', true);
        }
        finally {
            setBusy(false);
            if (saved)
                workflow === null || workflow === void 0 ? void 0 : workflow.closeCredentials();
        }
    });
    element('#verify-token').addEventListener('click', async () => {
        setBusy(true);
        try {
            const result = await request('verify-token');
            showToast(`连接成功 · ${result.handle}`);
        }
        catch (error) {
            showToast(error instanceof Error ? error.message : '连接失败。', true);
        }
        finally {
            setBusy(false);
        }
    });
    element('#clear-token').addEventListener('click', async () => {
        const vault = await request('clear-token');
        setConnection(vault);
        showToast('已清除保存的 Figma 凭据。');
    });
    element('#roundtrip-detect').addEventListener('click', async () => {
        var _a, _b, _c, _d;
        const source = roundtripSource();
        if (!source)
            return;
        resetRoundtripTokens();
        setBusy(true);
        try {
            const detected = await request('roundtrip-detect', source);
            const select = element('#roundtrip-root');
            select.replaceChildren();
            for (const root of detected.managedRoots) {
                const option = document.createElement('option');
                option.value = root.nodeId;
                option.textContent = root.error
                    ? `${root.name} · 协议损坏`
                    : `${root.name} · ${(_a = root.prefabUuid) !== null && _a !== void 0 ? _a : '未知 Prefab'}`;
                option.disabled = Boolean(root.error);
                select.append(option);
            }
            select.value = (_d = (_b = detected.selectedRootId) !== null && _b !== void 0 ? _b : (_c = detected.managedRoots.find((root) => !root.error)) === null || _c === void 0 ? void 0 : _c.nodeId) !== null && _d !== void 0 ? _d : '';
            select.disabled = detected.managedRoots.length === 0;
            element('#roundtrip-summary').textContent = detected.managedRoots.length
                ? `检测到 ${detected.managedRoots.length} 个 managed root · Figma ${detected.figmaVersion}。选择目标后生成只读预览。`
                : '未检测到 managed root。';
        }
        catch (error) {
            showToast(errorMessage(error, 'Round-trip 检测失败。'), true);
        }
        finally {
            setBusy(false);
        }
    });
    element('#roundtrip-root').addEventListener('change', () => {
        resetRoundtripTokens();
        element('#roundtrip-preview').disabled =
            element('#roundtrip-root').value === '';
    });
    element('#roundtrip-preview').addEventListener('click', async () => {
        const source = roundtripSource();
        const rootId = element('#roundtrip-root').value;
        if (!source || !rootId)
            return;
        resetRoundtripTokens();
        setBusy(true);
        try {
            renderRoundtripPreview(await request('roundtrip-preview', source, rootId));
        }
        catch (error) {
            showToast(errorMessage(error, 'Round-trip 预览失败。'), true);
        }
        finally {
            setBusy(false);
        }
    });
    element('#roundtrip-pair').addEventListener('click', async () => {
        if (!roundtripPairToken)
            return;
        const token = roundtripPairToken;
        resetRoundtripTokens();
        setBusy(true);
        try {
            const paired = await request('roundtrip-pair', token);
            element('#roundtrip-summary').textContent = `配对完成 · Ledger generation ${paired.generation}\nBaseline ${paired.baselineHash}\n请重新生成变更预览。`;
            showToast('Surface 已配对；未修改 Prefab。');
        }
        catch (error) {
            showToast(errorMessage(error, 'Round-trip Pair 失败。'), true);
        }
        finally {
            setBusy(false);
        }
    });
    element('#roundtrip-apply').addEventListener('click', async () => {
        if (!roundtripPreviewToken)
            return;
        const token = roundtripPreviewToken;
        resetRoundtripTokens();
        setBusy(true);
        try {
            const receipt = await request('roundtrip-apply', token);
            element('#roundtrip-summary').textContent = `事务已提交 · ${receipt.txnId}\nPostimage ${receipt.prefabPostimageHash}\n请重新预览以确认 0 patch。`;
            showToast('Round-trip 已原子应用到原 Prefab。');
        }
        catch (error) {
            showToast(errorMessage(error, 'Round-trip 应用失败，事务已回滚。'), true);
        }
        finally {
            setBusy(false);
        }
    });
    element('#roundtrip-cancel').addEventListener('click', () => request('roundtrip-cancel'));
    element('#fetch-document').addEventListener('click', async () => {
        if (state.busy)
            return;
        const forceRead = forceDocumentRead;
        forceDocumentRead = false;
        if (workflow && !workflow.credentialsReady) {
            workflow.openCredentials();
            return;
        }
        if (batchItems.length && !forceRead) {
            const selected = selectedFrames();
            if (!selected.length)
                return;
            await activateFrame(selected.some(({ item }) => item.id === activeBatchId) ? activeBatchId : selected[0].item.id, true);
            return;
        }
        if (forceRead && batchItems.length) {
            const active = batchItems.find(({ item }) => item.id === activeBatchId);
            if (active)
                element('#source-url').value = active.item.sourceUrl;
        }
        if (!forceRead && (workflow === null || workflow === void 0 ? void 0 : workflow.sourceUnchanged())) {
            workflow.navigate(2);
            return;
        }
        await readBatchSource();
    });
    element('#add-batch-source').addEventListener('click', readBatchSource);
    element('#batch-edit-list').addEventListener('click', () => workflow === null || workflow === void 0 ? void 0 : workflow.navigate(1));
    element('#batch-toggle-all').addEventListener('click', () => {
        if (state.busy)
            return;
        const available = availableFrames();
        const enabled = selectedFrames().length !== available.length;
        available.forEach(({ item }) => { item.enabled = enabled; });
        syncBatchItems();
        renderBatch();
        renderFontMap();
        workflow === null || workflow === void 0 ? void 0 : workflow.render();
    });
    element('#batch-retry-failed').addEventListener('click', () => retryBatch('failed'));
    element('#batch-resume-pending').addEventListener('click', () => retryBatch('pending'));
    element('#refresh-document').addEventListener('click', () => {
        if (state.busy)
            return;
        forceDocumentRead = true;
        element('#fetch-document').click();
    });
    element('#source-url').addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
            element('#add-batch-source').click();
        }
    });
    element('#source-url').addEventListener('input', resetRoundtripTokens);
    element('#pick-asset-folder').addEventListener('click', async () => {
        try {
            const current = element('#asset-folder').value;
            const result = await request('pick-asset-folder', current);
            if (!result) {
                return;
            }
            const input = element('#asset-folder');
            input.value = result.folder;
            input.title = result.absolutePath;
            const settings = readSettings(false);
            if (settings) {
                await persistPanelSettings(settings);
            }
            showToast(`资源将写入 assets/${result.folder}`);
        }
        catch (error) {
            showToast(error instanceof Error ? error.message : '选择资源目录失败。', true);
        }
    });
    element('#pick-prefab-folder').addEventListener('click', async () => {
        try {
            const current = element('#prefab-folder').value;
            const result = await request('pick-prefab-folder', current);
            if (!result) {
                return;
            }
            const input = element('#prefab-folder');
            input.value = result.folder;
            input.title = result.absolutePath;
            const settings = readSettings(false);
            if (settings) {
                await persistPanelSettings(settings);
            }
            showToast(`预制体将写入 assets/${result.folder}`);
        }
        catch (error) {
            showToast(error instanceof Error ? error.message : '选择预制体目录失败。', true);
        }
    });
    for (let index = 0; index < 3; index += 1) {
        element(`#pick-local-resource-folder-${index}`).addEventListener('click', async () => {
            if (!state.runtimeCompatible) {
                showToast('请先保存项目并完整重启 Cocos Creator，再选择本地资源目录。', true);
                return;
            }
            try {
                const current = element(`#local-resource-folder-${index}`).value;
                const result = await request('pick-local-resource-folder', current, index);
                if (!result) {
                    return;
                }
                const input = element(`#local-resource-folder-${index}`);
                input.value = result.folder;
                input.title = result.folder;
                const settings = readSettings(false);
                if (settings) {
                    await persistPanelSettings(settings);
                }
                showToast(`已启用本地同名资源目录 ${index + 1}。`);
            }
            catch (error) {
                showToast(error instanceof Error ? error.message : '选择本地资源目录失败。', true);
            }
        });
        element(`#clear-local-resource-folder-${index}`).addEventListener('click', async () => {
            if (!state.runtimeCompatible) {
                showToast('请先保存项目并完整重启 Cocos Creator。', true);
                return;
            }
            const input = element(`#local-resource-folder-${index}`);
            input.value = '';
            input.title = '';
            const settings = readSettings(false);
            if (settings) {
                await persistPanelSettings(settings);
            }
            showToast(`已清除本地同名资源目录 ${index + 1}。`);
        });
    }
    element('#import-button').addEventListener('click', importToScene);
    element('#cancel-import').addEventListener('click', async () => {
        if (!state.busy)
            return;
        if (batchImportPending)
            batchStopRequested = true;
        workflow === null || workflow === void 0 ? void 0 : workflow.cancelRequested();
        try {
            await request(batchImportPending ? 'stop-import-batch' : 'cancel-import');
        }
        catch (error) {
            const message = errorMessage(error, '取消请求失败，请稍后重试。');
            workflow === null || workflow === void 0 ? void 0 : workflow.cancelRequestFailed(message);
            showToast(message, true);
        }
    });
    element('#tree-search').addEventListener('input', (event) => {
        state.search = event.target.value.trim().toLowerCase();
        renderTree();
    });
    element('#tree').addEventListener('click', (event) => {
        var _a, _b;
        if (state.busy)
            return;
        const target = event.target;
        const collapseId = (_a = target.closest('[data-collapse]')) === null || _a === void 0 ? void 0 : _a.dataset.collapse;
        if (collapseId) {
            if (state.collapsed.has(collapseId)) {
                state.collapsed.delete(collapseId);
            }
            else {
                state.collapsed.add(collapseId);
            }
            renderTree();
            return;
        }
        if (target.closest('select, label, input, textarea')) {
            return;
        }
        const id = (_b = target.closest('[data-node-id]')) === null || _b === void 0 ? void 0 : _b.dataset.nodeId;
        const node = id ? findNode(id) : undefined;
        if (node) {
            void preview(node);
        }
    });
    root().addEventListener('change', (event) => {
        var _a;
        if (state.busy)
            return;
        const target = event.target;
        if (!target.dataset.nameFor && !target.dataset.actionFor && !target.dataset.kindFor && !target.dataset.patchFor
            && !target.dataset.commonListFor)
            return;
        if (target.dataset.nameFor) {
            const node = findNode(target.dataset.nameFor);
            if (!node)
                return;
            const customName = (0, node_name_1.sanitizeNodeName)(target.value);
            if (!customName) {
                target.value = effectiveNodeName(node);
                showToast('节点名不能为空。', true);
                return;
            }
            state.names.set(node.id, customName);
            if (customName === node.name) {
                state.renamedIds.delete(node.id);
            }
            else {
                state.renamedIds.add(node.id);
            }
            // A name blur can be the first click on a native select. Preserve
            // that select instead of destroying its newly-opened menu.
            target.value = customName;
            updatePreviewMeta(node);
            root().querySelectorAll('[data-action-for], [data-kind-for], [data-common-list-for]')
                .forEach((control) => {
                if (control.dataset.actionFor === node.id)
                    control.setAttribute('aria-label', `${customName} 导入方式`);
                if (control.dataset.kindFor === node.id)
                    control.setAttribute('aria-label', `${customName} 节点类型`);
                if (control.dataset.commonListFor === node.id)
                    control.setAttribute('aria-label', `${customName} 公共 List 预制体`);
            });
            renderTree(false, false);
            persistNodeOverrides();
            showToast(state.renamedIds.has(node.id)
                ? `节点将以“${customName}”导入。`
                : '已恢复 Figma 原节点名。');
        }
        else if (target.dataset.actionFor) {
            const node = findNode(target.dataset.actionFor);
            if (node) {
                const action = safeAction(node, target.value, state.kinds.get(node.id) === 'commonList'
                    && Boolean((0, common_list_1.commonListPrefabForUrl)(state.commonListPrefabs.get(node.id))));
                state.explicitIds.add(node.id);
                if (action !== 'render' && !node.patchCandidate) {
                    state.patches.delete(node.id);
                }
                setAction(node, action);
                root().querySelectorAll('[data-preset]')
                    .forEach((button) => button.classList.remove('active'));
                if (action === 'render' && node.children.length) {
                    showToast(`“${effectiveNodeName(node)}”将作为整层导入，${descendants(node).length} 个子节点不会单独生成。`);
                }
                renderAfterActionChange();
                persistNodeOverrides();
            }
        }
        else if (target.dataset.kindFor) {
            const node = findNode(target.dataset.kindFor);
            if (!node)
                return;
            const kind = target.value;
            if (!(0, import_actions_1.isNodeOverrideKind)(kind))
                return;
            if (state.actions.get(node.id) === 'render')
                state.renderKinds.set(node.id, kind === 'button' ? 'button' : 'sprite');
            else
                state.kinds.set(node.id, kind);
            state.explicitIds.add(node.id);
            reconcileActions();
            root().querySelectorAll('[data-preset]')
                .forEach((button) => button.classList.remove('active'));
            renderTree();
            persistNodeOverrides();
        }
        else if (target.dataset.commonListFor) {
            const node = findNode(target.dataset.commonListFor);
            if (!node || state.kinds.get(node.id) !== 'commonList' || state.actions.get(node.id) !== 'generate')
                return;
            const prefab = (0, common_list_1.commonListPrefabForUrl)(target.value);
            if (prefab) {
                state.commonListPrefabs.set(node.id, prefab.url);
            }
            else {
                state.commonListPrefabs.delete(node.id);
            }
            state.explicitIds.add(node.id);
            reconcileActions();
            renderTree();
            persistNodeOverrides();
        }
        else if (target.dataset.patchFor) {
            // Also reject a stale panel/programmatic attempt to disable a valid
            // Figma definition; the source decision is shared with the importer.
            reconcileActions();
            renderTree();
            if ((_a = findNode(target.dataset.patchFor)) === null || _a === void 0 ? void 0 : _a.patchCandidate)
                showToast('Figma 分片默认启用。可在导入方式中选择「空节点」或「忽略」。');
        }
        updateSummary();
    });
    root().addEventListener('keydown', (event) => {
        const target = event.target;
        const id = target.dataset.nameFor;
        if (!id)
            return;
        if (event.key === 'Enter') {
            event.preventDefault();
            target.blur();
        }
        else if (event.key === 'Escape') {
            const node = findNode(id);
            if (node)
                target.value = effectiveNodeName(node);
            target.blur();
        }
    });
    root().querySelectorAll('[data-preset]').forEach((button) => {
        button.addEventListener('click', () => { var _a; return applyPreset((_a = button.dataset.preset) !== null && _a !== void 0 ? _a : 'smart'); });
    });
    element('#import-hidden-layers').addEventListener('change', async () => {
        await setImportHiddenLayers(element('#import-hidden-layers').checked);
    });
    root().querySelectorAll('#scale, #asset-folder, #prefab-folder, #local-resource-folder, #update-existing, #refresh-assets, #auto-save').forEach((control) => {
        control.addEventListener('change', async () => {
            const settings = readSettings(false);
            if (settings) {
                await persistPanelSettings(settings);
            }
        });
    });
    element('#font-map-list').addEventListener('change', async (event) => {
        var _a, _b;
        const select = event.target;
        const family = (_a = select.dataset.fontFamily) === null || _a === void 0 ? void 0 : _a.trim();
        if (!family)
            return;
        // An empty string records an explicit opt-out from automatic matching.
        // Unrendered families and temporarily unavailable assets stay intact.
        state.settings = { ...state.settings, fontMap: { ...state.settings.fontMap, [family]: select.value } };
        const settings = (_b = readSettings(false)) !== null && _b !== void 0 ? _b : state.settings;
        await persistPanelSettings(settings);
    });
}
module.exports = Editor.Panel.define({
    listeners: {
        show() { },
        hide() { },
    },
    template: (0, fs_1.readFileSync)((0, path_1.join)(__dirname, '../../../static/template/default/index.html'), 'utf8'),
    style: (0, fs_1.readFileSync)((0, path_1.join)(__dirname, '../../../static/style/default/index.css'), 'utf8'),
    $: {
        app: '#app',
    },
    methods: {
        onImportReviewReady(review) {
            if (batchItems.length) {
                workflow === null || workflow === void 0 ? void 0 : workflow.rememberReview();
                return;
            }
            if (state.busy || (workflow === null || workflow === void 0 ? void 0 : workflow.pending)) {
                pendingImportReview = review;
                return;
            }
            workflow === null || workflow === void 0 ? void 0 : workflow.complete({ review });
            importReviewPanel === null || importReviewPanel === void 0 ? void 0 : importReviewPanel.open(review);
        },
        onProgress(event) {
            updateProgress(event);
        },
    },
    async ready() {
        var _a, _b;
        panelHost = this;
        importReviewPanel = new import_review_1.ImportReviewPanel(root(), request, setBusy);
        workflow = new workflow_1.PanelWorkflow(root(), () => ({ ...state, batch: batchContext(), validationError: commonListValidationError() }), (tab) => { void openImportReview(tab); });
        bindEvents();
        try {
            const initial = await request('get-state');
            state.runtimeCompatible = initial.version === package_json_1.default.version;
            state.fontAssets = (_a = initial.fontAssets) !== null && _a !== void 0 ? _a : [];
            setConnection(initial.vault);
            applySettings(initial.settings);
            if (initial.document) {
                initializeDocument(initial.document);
            }
            const batch = await request('get-batch-state');
            if (batch === null || batch === void 0 ? void 0 : batch.items.length) {
                mergeBatchItems(batch.items);
                state.fontAssets = Array.from(new Map(batch.items.flatMap((item) => { var _a; return (_a = item.document.fontAssets) !== null && _a !== void 0 ? _a : []; }).map((font) => [font.url, font])).values());
                workflow.batchReady();
                const active = (_b = selectedFrames()[0]) !== null && _b !== void 0 ? _b : batchItems[0];
                if (batch.running) {
                    activeBatchId = active.item.id;
                    Object.assign(state, active.editor);
                    renderTree();
                    renderFontMap();
                }
                else
                    await activateFrame(active.item.id);
                renderBatch();
                if (batch.lastResult)
                    completeBatchPresentation(batch.lastResult);
                if (batch.running) {
                    batchProgress = batch.running;
                    workflow.begin('import');
                    setBusy(true);
                    watchRestoredBatch();
                }
            }
            if (!state.runtimeCompatible) {
                updateSummary();
                const button = element('#import-button');
                button.classList.add('is-error');
                element('#import-button-label').textContent = '请重启 Cocos';
                element('#import-button-percent').textContent = '↻';
                showToast('检测到旧版主进程仍在运行：请保存项目并完整重启 Cocos Creator。', true);
            }
            else {
                // Replay persisted in-memory report if completion preceded panel readiness.
                const review = await request('get-import-review');
                if (review)
                    workflow.rememberReview();
                if (review && !review.confirmed && !batchItems.length) {
                    workflow.complete({ review });
                    importReviewPanel === null || importReviewPanel === void 0 ? void 0 : importReviewPanel.open(review);
                }
            }
        }
        catch (error) {
            showToast(error instanceof Error ? error.message : '初始化失败。', true);
        }
    },
    beforeClose() { },
    close() {
        importReviewPanel === null || importReviewPanel === void 0 ? void 0 : importReviewPanel.dispose();
        importReviewPanel = null;
        workflow = null;
        pendingImportReview = null;
        if (toastTimer)
            clearTimeout(toastTimer);
        if (importButtonResetTimer)
            clearTimeout(importButtonResetTimer);
        if (batchRecoveryTimer)
            clearTimeout(batchRecoveryTimer);
        batchItems = [];
        activeBatchId = undefined;
        batchResult = undefined;
        batchProgress = undefined;
        batchImportPending = false;
        batchSyncError = undefined;
        batchSyncTask = Promise.resolve();
        previewRevision++;
        previewReadTask = Promise.resolve();
        panelHost = null;
    },
});
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiaW5kZXguanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyIuLi8uLi8uLi9zb3VyY2UvcGFuZWxzL2RlZmF1bHQvaW5kZXgudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6Ijs7Ozs7QUFBQSwyQkFBa0M7QUFDbEMsK0JBQTRCO0FBQzVCLHlFQUFnRDtBQUNoRCxtREFBb0Q7QUFDcEQseUNBQTJGO0FBRTNGLGtEQUEwRDtBQUUxRCxnREFBMkU7QUFDM0UseURBQWlGO0FBQ2pGLCtDQUFtRDtBQUNuRCwrREFBeUU7QUFDekUsK0RBQXlEO0FBQ3pELG1EQUFnRjtBQUNoRixtQ0FXaUI7QUFDakIsdUNBUXFCO0FBNkRyQixJQUFJLFNBQVMsR0FBUSxJQUFJLENBQUM7QUFDMUIsSUFBSSxpQkFBaUIsR0FBNkIsSUFBSSxDQUFDO0FBQ3ZELElBQUksUUFBUSxHQUF5QixJQUFJLENBQUM7QUFDMUMsSUFBSSxtQkFBbUIsR0FBd0IsSUFBSSxDQUFDO0FBQ3BELElBQUksaUJBQWlCLEdBQUcsS0FBSyxDQUFDO0FBQzlCLElBQUksVUFBVSxHQUF5QyxJQUFJLENBQUM7QUFDNUQsSUFBSSxzQkFBc0IsR0FBeUMsSUFBSSxDQUFDO0FBQ3hFLElBQUksb0JBQW9CLEdBQWtCLE9BQU8sQ0FBQyxPQUFPLEVBQUUsQ0FBQztBQUM1RCxJQUFJLHFCQUF5QyxDQUFDO0FBQzlDLElBQUksa0JBQXNDLENBQUM7QUFHM0MsSUFBSSxVQUFVLEdBQXNCLEVBQUUsQ0FBQztBQUN2QyxJQUFJLGFBQWlDLENBQUM7QUFDdEMsSUFBSSxXQUEwQyxDQUFDO0FBQy9DLElBQUksYUFBd0MsQ0FBQztBQUM3QyxJQUFJLGFBQWEsR0FBa0IsT0FBTyxDQUFDLE9BQU8sRUFBRSxDQUFDO0FBQ3JELElBQUksY0FBdUIsQ0FBQztBQUM1QixJQUFJLGtCQUFrQixHQUFHLEtBQUssQ0FBQztBQUMvQixJQUFJLGtCQUFrQixHQUFHLEtBQUssQ0FBQztBQUMvQixJQUFJLGVBQWUsR0FBRyxDQUFDLENBQUM7QUFDeEIsSUFBSSxlQUFlLEdBQXFCLE9BQU8sQ0FBQyxPQUFPLEVBQUUsQ0FBQztBQUMxRCxJQUFJLGtCQUFrQixHQUF5QyxJQUFJLENBQUM7QUFFcEUsTUFBTSxLQUFLLEdBQWU7SUFDdEIsUUFBUSxFQUFFLElBQUk7SUFDZCxRQUFRLEVBQUUsRUFBRSxHQUFHLHdCQUFnQixFQUFFLG9CQUFvQixFQUFFLEVBQUUsRUFBRSxPQUFPLEVBQUUsRUFBRSxFQUFFO0lBQ3hFLGdCQUFnQixFQUFFLElBQUksR0FBRyxFQUFFO0lBQzNCLE9BQU8sRUFBRSxJQUFJLEdBQUcsRUFBRTtJQUNsQixLQUFLLEVBQUUsSUFBSSxHQUFHLEVBQUU7SUFDaEIsaUJBQWlCLEVBQUUsSUFBSSxHQUFHLEVBQUU7SUFDNUIsV0FBVyxFQUFFLElBQUksR0FBRyxFQUFFO0lBQ3RCLE9BQU8sRUFBRSxJQUFJLEdBQUcsRUFBRTtJQUNsQixXQUFXLEVBQUUsSUFBSSxHQUFHLEVBQUU7SUFDdEIsS0FBSyxFQUFFLElBQUksR0FBRyxFQUFFO0lBQ2hCLFVBQVUsRUFBRSxJQUFJLEdBQUcsRUFBRTtJQUNyQixRQUFRLEVBQUUsSUFBSSxHQUFHLEVBQUU7SUFDbkIsU0FBUyxFQUFFLElBQUksR0FBRyxFQUFFO0lBQ3BCLFVBQVUsRUFBRSxJQUFJLEdBQUcsRUFBRTtJQUNyQixNQUFNLEVBQUUsRUFBRTtJQUNWLElBQUksRUFBRSxLQUFLO0lBQ1gsaUJBQWlCLEVBQUUsSUFBSTtJQUN2QixVQUFVLEVBQUUsRUFBRTtDQUNqQixDQUFDO0FBRUYsU0FBUyxrQkFBa0IsQ0FBQyxLQUFzQjs7SUFDOUMsT0FBTyxLQUFLLENBQUMsUUFBUSxDQUFDLGtCQUFrQixLQUFLLEtBQUssSUFBSSxDQUFBLE1BQUEsS0FBSyxDQUFDLElBQUksQ0FBQyxRQUFRLENBQUMsSUFBSSxDQUFDLENBQUMsQ0FBQywwQ0FBRSxPQUFPLE1BQUssS0FBSyxDQUFDO0FBQ3pHLENBQUM7QUFFRCxTQUFTLGVBQWUsS0FBd0IsT0FBTyxVQUFVLENBQUMsTUFBTSxDQUFDLENBQUMsS0FBSyxFQUFFLEVBQUUsQ0FBQyxDQUFDLGtCQUFrQixDQUFDLEtBQUssQ0FBQyxDQUFDLENBQUMsQ0FBQyxDQUFDO0FBRWxILFNBQVMsY0FBYyxLQUF3QixPQUFPLGVBQWUsRUFBRSxDQUFDLE1BQU0sQ0FBQyxDQUFDLEVBQUUsSUFBSSxFQUFFLEVBQUUsRUFBRSxDQUFDLElBQUksQ0FBQyxPQUFPLENBQUMsQ0FBQyxDQUFDLENBQUM7QUFFN0csU0FBUyxjQUFjOztJQUNuQixPQUFPO1FBQ0gsUUFBUSxFQUFFLEtBQUssQ0FBQyxRQUFRO1FBQ3hCLGdCQUFnQixFQUFFLElBQUksR0FBRyxDQUFDLEtBQUssQ0FBQyxnQkFBZ0IsQ0FBQyxFQUFFLE9BQU8sRUFBRSxJQUFJLEdBQUcsQ0FBQyxLQUFLLENBQUMsT0FBTyxDQUFDO1FBQ2xGLEtBQUssRUFBRSxJQUFJLEdBQUcsQ0FBQyxLQUFLLENBQUMsS0FBSyxDQUFDLEVBQUUsT0FBTyxFQUFFLElBQUksR0FBRyxDQUFDLEtBQUssQ0FBQyxPQUFPLENBQUMsRUFBRSxXQUFXLEVBQUUsSUFBSSxHQUFHLENBQUMsS0FBSyxDQUFDLFdBQVcsQ0FBQztRQUNyRyxpQkFBaUIsRUFBRSxJQUFJLEdBQUcsQ0FBQyxLQUFLLENBQUMsaUJBQWlCLENBQUMsRUFBRSxXQUFXLEVBQUUsSUFBSSxHQUFHLENBQUMsS0FBSyxDQUFDLFdBQVcsQ0FBQztRQUM1RixLQUFLLEVBQUUsSUFBSSxHQUFHLENBQUMsS0FBSyxDQUFDLEtBQUssQ0FBQyxFQUFFLFVBQVUsRUFBRSxJQUFJLEdBQUcsQ0FBQyxLQUFLLENBQUMsVUFBVSxDQUFDLEVBQUUsUUFBUSxFQUFFLElBQUksR0FBRyxDQUFDLEtBQUssQ0FBQyxRQUFRLENBQUM7UUFDckcsU0FBUyxFQUFFLElBQUksR0FBRyxDQUFDLEtBQUssQ0FBQyxTQUFTLENBQUMsRUFBRSxVQUFVLEVBQUUsSUFBSSxHQUFHLENBQUMsS0FBSyxDQUFDLFVBQVUsQ0FBQztRQUMxRSxVQUFVLEVBQUUsS0FBSyxDQUFDLFVBQVUsRUFBRSxNQUFNLEVBQUUsS0FBSyxDQUFDLE1BQU0sRUFBRSxVQUFVLEVBQUUsT0FBTyxDQUFDLE9BQU8sQ0FBQyxDQUFDLFNBQVM7UUFDMUYsTUFBTSxFQUFFLE1BQUEsS0FBSyxDQUFDLElBQUksQ0FBQyxJQUFJLEVBQUUsQ0FBQyxnQkFBZ0IsQ0FBYyxlQUFlLENBQUMsQ0FBQyxDQUFDLElBQUksQ0FBQyxDQUFDLE1BQU0sRUFBRSxFQUFFLENBQUMsTUFBTSxDQUFDLFNBQVMsQ0FBQyxRQUFRLENBQUMsUUFBUSxDQUFDLENBQUMsMENBQUUsT0FBTyxDQUFDLE1BQU07S0FDbEosQ0FBQztBQUNOLENBQUM7QUFFRCxTQUFTLGtCQUFrQixDQUFDLFFBQXFCOztJQUM3QyxNQUFNLE1BQU0sR0FBcUI7UUFDN0IsUUFBUSxFQUFFLGdCQUFnQixFQUFFLElBQUksR0FBRyxFQUFFLEVBQUUsT0FBTyxFQUFFLElBQUksR0FBRyxFQUFFLEVBQUUsS0FBSyxFQUFFLElBQUksR0FBRyxFQUFFO1FBQzNFLGlCQUFpQixFQUFFLElBQUksR0FBRyxFQUFFLEVBQUUsV0FBVyxFQUFFLElBQUksR0FBRyxFQUFFO1FBQ3BELE9BQU8sRUFBRSxJQUFBLDJCQUFtQixFQUFDLFFBQVEsQ0FBQyxJQUFJLENBQUMsRUFBRSxXQUFXLEVBQUUsSUFBSSxHQUFHLEVBQUUsRUFBRSxLQUFLLEVBQUUsSUFBSSxHQUFHLEVBQUUsRUFBRSxVQUFVLEVBQUUsSUFBSSxHQUFHLEVBQUU7UUFDNUcsUUFBUSxFQUFFLElBQUksR0FBRyxFQUFFLEVBQUUsU0FBUyxFQUFFLElBQUksR0FBRyxFQUFFLEVBQUUsVUFBVSxFQUFFLElBQUksR0FBRyxFQUFFLEVBQUUsVUFBVSxFQUFFLE1BQUEsUUFBUSxDQUFDLElBQUksQ0FBQyxDQUFDLENBQUMsMENBQUUsRUFBRTtRQUNsRyxNQUFNLEVBQUUsRUFBRSxFQUFFLFVBQVUsRUFBRSxDQUFDLEVBQUUsTUFBTSxFQUFFLE9BQU87S0FDN0MsQ0FBQztJQUNGLEtBQUssTUFBTSxJQUFJLElBQUksT0FBTyxDQUFDLFFBQVEsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDO1FBQ3hDLE1BQU0sTUFBTSxHQUFHLElBQUEsMEJBQWtCLEVBQUMsSUFBSSxDQUFDLENBQUM7UUFDeEMsTUFBTSxDQUFDLGdCQUFnQixDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxFQUFFLE1BQU0sQ0FBQyxDQUFDO1FBQUMsTUFBTSxDQUFDLEtBQUssQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsRUFBRSxJQUFJLENBQUMsSUFBSSxDQUFDLENBQUM7UUFDbkYsTUFBTSxDQUFDLFFBQVEsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsRUFBRSxFQUFFLE1BQU0sRUFBRSxJQUFJLEVBQUUsSUFBSSxDQUFDLElBQUksRUFBRSxDQUFDLENBQUM7UUFBQyxNQUFNLENBQUMsS0FBSyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxFQUFFLElBQUksQ0FBQyxJQUFJLENBQUMsQ0FBQztRQUNoRyxJQUFJLElBQUEsb0NBQXNCLEVBQUMsSUFBSSxDQUFDLGdCQUFnQixDQUFDO1lBQUUsTUFBTSxDQUFDLGlCQUFpQixDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxFQUFFLElBQUksQ0FBQyxnQkFBaUIsQ0FBQyxDQUFDO0lBQ3JILENBQUM7SUFDRCxLQUFLLE1BQU0sUUFBUSxJQUFJLE1BQUEsUUFBUSxDQUFDLGFBQWEsbUNBQUksRUFBRSxFQUFFLENBQUM7UUFDbEQsTUFBTSxJQUFJLEdBQUcsUUFBUSxDQUFDLFFBQVEsQ0FBQyxFQUFFLEVBQUUsUUFBUSxDQUFDLElBQUksQ0FBQyxDQUFDO1FBQUMsSUFBSSxDQUFDLElBQUk7WUFBRSxTQUFTO1FBQ3ZFLE1BQU0sSUFBSSxHQUFHLElBQUEsNEJBQWdCLEVBQUMsUUFBUSxDQUFDLElBQUksQ0FBQyxDQUFDO1FBQzdDLElBQUksSUFBSSxJQUFJLElBQUksS0FBSyxJQUFJLENBQUMsSUFBSSxFQUFFLENBQUM7WUFBQyxNQUFNLENBQUMsS0FBSyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxFQUFFLElBQUksQ0FBQyxDQUFDO1lBQUMsTUFBTSxDQUFDLFVBQVUsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDO1FBQUMsQ0FBQztRQUNwRyxJQUFJLFFBQVEsQ0FBQyxRQUFRLEVBQUUsQ0FBQztZQUNwQixNQUFNLFVBQVUsR0FBRyxJQUFBLG9DQUFzQixFQUFDLFFBQVEsQ0FBQyxnQkFBZ0IsQ0FBQyxDQUFDO1lBQ3JFLElBQUksVUFBVTtnQkFBRSxNQUFNLENBQUMsaUJBQWlCLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLEVBQUUsVUFBVSxDQUFDLEdBQUcsQ0FBQyxDQUFDO1lBQ3RFLE1BQU0sQ0FBQyxnQkFBZ0IsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsRUFBRSxVQUFVLENBQUMsSUFBSSxFQUFFLFFBQVEsQ0FBQyxNQUFNLEVBQUUsUUFBUSxDQUFDLElBQUksS0FBSyxZQUFZLElBQUksT0FBTyxDQUFDLFVBQVUsQ0FBQyxDQUFDLENBQUMsQ0FBQztZQUMvSCxNQUFNLENBQUMsS0FBSyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxFQUFFLFVBQVUsSUFBSSxRQUFRLENBQUMsTUFBTSxLQUFLLFVBQVUsQ0FBQyxDQUFDLENBQUMsWUFBWTtnQkFDakYsQ0FBQyxDQUFDLFFBQVEsQ0FBQyxNQUFNLEtBQUssT0FBTyxDQUFDLENBQUMsQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDLENBQUMsQ0FBQyxRQUFRLENBQUMsSUFBSSxDQUFDLENBQUM7WUFDL0QsSUFBSSxRQUFRLENBQUMsTUFBTSxLQUFLLFFBQVE7Z0JBQUUsTUFBTSxDQUFDLFdBQVcsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsRUFBRSxRQUFRLENBQUMsSUFBSSxLQUFLLFFBQVEsQ0FBQyxDQUFDLENBQUMsUUFBUSxDQUFDLENBQUMsQ0FBQyxRQUFRLENBQUMsQ0FBQztZQUNwSCxJQUFJLElBQUksQ0FBQyxjQUFjO2dCQUFFLE1BQU0sQ0FBQyxPQUFPLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsQ0FBQzs7Z0JBQU0sTUFBTSxDQUFDLE9BQU8sQ0FBQyxNQUFNLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDO1lBQzFGLE1BQU0sQ0FBQyxXQUFXLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsQ0FBQztZQUFDLE1BQU0sQ0FBQyxNQUFNLEdBQUcsU0FBUyxDQUFDO1FBQy9ELENBQUM7SUFDTCxDQUFDO0lBQ0QsTUFBTSxPQUFPLEdBQUcsaUJBQWlCLENBQUMsTUFBTSxDQUFDLENBQUM7SUFDMUMsTUFBTSxDQUFDLE9BQU8sR0FBRyxJQUFBLDJCQUFtQixFQUFDLE9BQU8sQ0FBQyxJQUFJLENBQUMsQ0FBQztJQUNuRCxNQUFNLFNBQVMsR0FBRyxJQUFBLCtCQUF1QixFQUFDLE9BQU8sQ0FBQyxJQUFJLEVBQUUsT0FBTyxDQUFDLGdCQUFnQixFQUFFLE1BQU0sQ0FBQyxPQUFPLEVBQUUsTUFBTSxDQUFDLFdBQVcsRUFBRSxNQUFNLENBQUMsVUFBVSxFQUNuSSxLQUFLLENBQUMsUUFBUSxDQUFDLGtCQUFrQixLQUFLLEtBQUssQ0FBQyxDQUFDO0lBQ2pELE1BQU0sQ0FBQyxPQUFPLEdBQUcsU0FBUyxDQUFDLE9BQU8sQ0FBQztJQUFDLE1BQU0sQ0FBQyxVQUFVLEdBQUcsU0FBUyxDQUFDLFVBQVUsQ0FBQztJQUM3RSxPQUFPLE1BQU0sQ0FBQztBQUNsQixDQUFDO0FBRUQsU0FBUyxtQkFBbUI7SUFDeEIsTUFBTSxNQUFNLEdBQUcsVUFBVSxDQUFDLElBQUksQ0FBQyxDQUFDLEVBQUUsSUFBSSxFQUFFLEVBQUUsRUFBRSxDQUFDLElBQUksQ0FBQyxFQUFFLEtBQUssYUFBYSxDQUFDLENBQUM7SUFDeEUsSUFBSSxNQUFNO1FBQUUsTUFBTSxDQUFDLE1BQU0sR0FBRyxjQUFjLEVBQUUsQ0FBQztBQUNqRCxDQUFDO0FBRUQsU0FBUyxTQUFTLENBQUMsS0FBc0I7O0lBQ3JDLE1BQU0sTUFBTSxHQUFHLEtBQUssQ0FBQyxJQUFJLENBQUMsRUFBRSxLQUFLLGFBQWEsQ0FBQyxDQUFDLENBQUMsS0FBSyxDQUFDLENBQUMsQ0FBQyxLQUFLLENBQUMsTUFBTSxDQUFDO0lBQ3RFLE9BQU8sTUFBQSxNQUFBLE1BQU0sYUFBTixNQUFNLHVCQUFOLE1BQU0sQ0FBRSxLQUFLLENBQUMsR0FBRyxDQUFDLEtBQUssQ0FBQyxJQUFJLENBQUMsTUFBTSxDQUFDLG1DQUFJLE1BQUEsTUFBQSxLQUFLLENBQUMsSUFBSSxDQUFDLFFBQVEsQ0FBQyxhQUFhLDBDQUFFLElBQUksQ0FBQyxDQUFDLFFBQVEsRUFBRSxFQUFFLENBQUMsUUFBUSxDQUFDLEVBQUUsS0FBSyxLQUFLLENBQUMsSUFBSSxDQUFDLE1BQU0sQ0FBQywwQ0FBRSxJQUFJLG1DQUFJLEtBQUssQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDO0FBQ3JLLENBQUM7QUFFRCxTQUFTLGNBQWM7O0lBQ25CLE1BQU0sS0FBSyxHQUFHLElBQUksR0FBRyxFQUFvQixDQUFDO0lBQzFDLEtBQUssTUFBTSxLQUFLLElBQUksY0FBYyxFQUFFLEVBQUUsQ0FBQztRQUNuQyxNQUFNLEdBQUcsR0FBRyxJQUFBLDBCQUFpQixFQUFDLFNBQVMsQ0FBQyxLQUFLLENBQUMsQ0FBQyxDQUFDLGlCQUFpQixFQUFFLENBQUM7UUFDcEUsS0FBSyxDQUFDLEdBQUcsQ0FBQyxHQUFHLEVBQUUsQ0FBQyxHQUFHLENBQUMsTUFBQSxLQUFLLENBQUMsR0FBRyxDQUFDLEdBQUcsQ0FBQyxtQ0FBSSxFQUFFLENBQUMsRUFBRSxLQUFLLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDLENBQUM7SUFDL0QsQ0FBQztJQUNELE9BQU8sSUFBSSxHQUFHLENBQUMsS0FBSyxDQUFDLElBQUksQ0FBQyxLQUFLLENBQUMsTUFBTSxFQUFFLENBQUMsQ0FBQyxNQUFNLENBQUMsQ0FBQyxHQUFHLEVBQUUsRUFBRSxDQUFDLEdBQUcsQ0FBQyxNQUFNLEdBQUcsQ0FBQyxDQUFDLENBQUMsSUFBSSxFQUFFLENBQUMsQ0FBQztBQUN0RixDQUFDO0FBRUQsU0FBUyxZQUFZO0lBQ2pCLElBQUksQ0FBQyxVQUFVLENBQUMsTUFBTTtRQUFFLE9BQU8sU0FBUyxDQUFDO0lBQ3pDLElBQUksS0FBSyxHQUFHLENBQUMsQ0FBQztJQUNkLElBQUksYUFBYSxHQUFHLENBQUMsQ0FBQztJQUN0QixLQUFLLE1BQU0sS0FBSyxJQUFJLGNBQWMsRUFBRSxFQUFFLENBQUM7UUFDbkMsTUFBTSxNQUFNLEdBQUcsS0FBSyxDQUFDLElBQUksQ0FBQyxFQUFFLEtBQUssYUFBYSxDQUFDLENBQUMsQ0FBQyxLQUFLLENBQUMsQ0FBQyxDQUFDLEtBQUssQ0FBQyxNQUFNLENBQUM7UUFDdEUsTUFBTSxHQUFHLEdBQUcsT0FBTyxDQUFDLEtBQUssQ0FBQyxJQUFJLENBQUMsUUFBUSxDQUFDLElBQUksQ0FBQyxDQUFDO1FBQzlDLEtBQUssSUFBSSxHQUFHLENBQUMsTUFBTSxDQUFDO1FBQ3BCLGFBQWEsSUFBSSxHQUFHLENBQUMsTUFBTSxDQUFDLENBQUMsSUFBSSxFQUFFLEVBQUUsV0FBQyxPQUFBLENBQUMsTUFBQSxNQUFNLGFBQU4sTUFBTSx1QkFBTixNQUFNLENBQUUsT0FBTyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLG1DQUFJLElBQUksQ0FBQyxNQUFNLENBQUMsS0FBSyxRQUFRLENBQUEsRUFBQSxDQUFDLENBQUMsTUFBTSxDQUFDO0lBQzdHLENBQUM7SUFDRCxPQUFPO1FBQ0gsS0FBSyxFQUFFLGNBQWMsRUFBRSxDQUFDLE1BQU0sRUFBRSxLQUFLLEVBQUUsZUFBZSxFQUFFLENBQUMsTUFBTSxFQUFFLEtBQUssRUFBRSxhQUFhO1FBQ3JGLFNBQVMsRUFBRSxjQUFjLEVBQUUsQ0FBQyxJQUFJLEdBQUcsQ0FBQztRQUNwQyxHQUFHLENBQUMsV0FBVyxDQUFDLENBQUMsQ0FBQyxFQUFFLE1BQU0sRUFBRTtnQkFDeEIsT0FBTyxFQUFFLFdBQVcsQ0FBQyxLQUFLLENBQUMsTUFBTSxDQUFDLENBQUMsSUFBSSxFQUFFLEVBQUUsQ0FBQyxJQUFJLENBQUMsTUFBTSxLQUFLLFNBQVMsQ0FBQyxDQUFDLE1BQU07Z0JBQzdFLE1BQU0sRUFBRSxXQUFXLENBQUMsS0FBSyxDQUFDLE1BQU0sQ0FBQyxDQUFDLElBQUksRUFBRSxFQUFFLENBQUMsSUFBSSxDQUFDLE1BQU0sS0FBSyxRQUFRLENBQUMsQ0FBQyxNQUFNO2dCQUMzRSxPQUFPLEVBQUUsV0FBVyxDQUFDLEtBQUssQ0FBQyxNQUFNLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxDQUFDLElBQUksQ0FBQyxNQUFNLEtBQUssU0FBUyxDQUFDLENBQUMsTUFBTTtnQkFDN0UsT0FBTyxFQUFFLFdBQVcsQ0FBQyxPQUFPO2FBQy9CLEVBQUUsQ0FBQyxDQUFDLENBQUMsRUFBRSxDQUFDO0tBQ1osQ0FBQztBQUNOLENBQUM7QUFFRCxTQUFTLFVBQVU7O0lBQ2YsSUFBSSxVQUFVLENBQUMsTUFBTTtRQUFFLE9BQU8sS0FBSyxDQUFDLElBQUksQ0FBQyxJQUFJLEdBQUcsQ0FBQyxjQUFjLEVBQUUsQ0FBQyxPQUFPLENBQUMsQ0FBQyxFQUFFLElBQUksRUFBRSxFQUFFLEVBQUUsQ0FBQyxJQUFJLENBQUMsUUFBUSxDQUFDLEtBQUssQ0FBQyxDQUFDLENBQUMsQ0FBQztJQUMvRyxJQUFJLEtBQUssQ0FBQyxRQUFRLENBQUMsa0JBQWtCLEtBQUssS0FBSyxLQUFJLE1BQUEsS0FBSyxDQUFDLFFBQVEsMENBQUUsSUFBSSxDQUFDLEtBQUssQ0FBQyxDQUFDLElBQUksRUFBRSxFQUFFLENBQUMsSUFBSSxDQUFDLE9BQU8sS0FBSyxLQUFLLENBQUMsQ0FBQTtRQUFFLE9BQU8sRUFBRSxDQUFDO0lBQzNILE9BQU8sTUFBQSxNQUFBLEtBQUssQ0FBQyxRQUFRLDBDQUFFLEtBQUssbUNBQUksRUFBRSxDQUFDO0FBQ3ZDLENBQUM7QUFFRCxTQUFTLGNBQWMsQ0FBQyxtQkFBcUMsZUFBZTtJQUN4RSxNQUFNLEtBQUssR0FBRyxVQUFVLENBQUMsR0FBRyxDQUFDLENBQUMsRUFBRSxJQUFJLEVBQUUsRUFBRSxFQUFFLENBQUMsQ0FBQyxFQUFFLEVBQUUsRUFBRSxJQUFJLENBQUMsRUFBRSxFQUFFLE9BQU8sRUFBRSxJQUFJLENBQUMsT0FBTyxFQUFFLENBQUMsQ0FBQyxDQUFDO0lBQ3JGLGFBQWEsR0FBRyxhQUFhLENBQUMsS0FBSyxDQUFDLEdBQUcsRUFBRSxDQUFDLFNBQVMsQ0FBQyxDQUFDLElBQUksQ0FBQyxLQUFLLElBQUksRUFBRTtRQUNqRSxNQUFNLGdCQUFnQixDQUFDLEtBQUssQ0FBQyxHQUFHLEVBQUUsQ0FBQyxTQUFTLENBQUMsQ0FBQztRQUM5QyxNQUFNLE9BQU8sQ0FBQyxrQkFBa0IsRUFBRSxLQUFLLENBQUMsQ0FBQztRQUN6QyxjQUFjLEdBQUcsU0FBUyxDQUFDO0lBQy9CLENBQUMsQ0FBQyxDQUFDLEtBQUssQ0FBQyxDQUFDLEtBQUssRUFBRSxFQUFFO1FBQ2YsY0FBYyxHQUFHLEtBQUssQ0FBQztRQUN2QixTQUFTLENBQUMsWUFBWSxDQUFDLEtBQUssRUFBRSxlQUFlLENBQUMsRUFBRSxJQUFJLENBQUMsQ0FBQztJQUMxRCxDQUFDLENBQUMsQ0FBQztJQUNILE9BQU8sYUFBYSxDQUFDO0FBQ3pCLENBQUM7QUFFRCxLQUFLLFVBQVUscUJBQXFCO0lBQ2hDLDJFQUEyRTtJQUMzRSx3RUFBd0U7SUFDeEUsTUFBTSxhQUFhLEdBQUcsYUFBYSxDQUFDO0lBQ3BDLE1BQU0sZ0JBQWdCLEdBQUcsZUFBZSxDQUFDO0lBQ3pDLE1BQU0sYUFBYSxDQUFDO0lBQ3BCLE1BQU0sZ0JBQWdCLENBQUMsS0FBSyxDQUFDLEdBQUcsRUFBRSxDQUFDLFNBQVMsQ0FBQyxDQUFDO0lBQzlDLElBQUksY0FBYyxFQUFFLENBQUM7UUFDakIsTUFBTSxlQUFlLEdBQUcsWUFBWSxDQUFDLGNBQWMsRUFBRSxlQUFlLENBQUMsQ0FBQztRQUN0RSx5RUFBeUU7UUFDekUsc0VBQXNFO1FBQ3RFLE1BQU0sY0FBYyxDQUFDLGdCQUFnQixDQUFDLENBQUM7UUFDdkMsSUFBSSxjQUFjO1lBQUUsTUFBTSxjQUFjLENBQUM7UUFDekMsSUFBSSxPQUFPLENBQUMseUJBQXlCLENBQUMsQ0FBQyxXQUFXLEtBQUssZUFBZTtZQUFFLFFBQVEsYUFBUixRQUFRLHVCQUFSLFFBQVEsQ0FBRSxVQUFVLEVBQUUsQ0FBQztRQUMvRixJQUFJLE9BQU8sQ0FBQyxRQUFRLENBQUMsQ0FBQyxXQUFXLEtBQUssZUFBZTtZQUFFLFNBQVMsQ0FBQyxlQUFlLENBQUMsQ0FBQztJQUN0RixDQUFDO0FBQ0wsQ0FBQztBQUVELFNBQVMsWUFBWSxDQUF3QyxHQUFNLEVBQUUsSUFBSSxHQUFHLEVBQUUsRUFBRSxTQUFTLEdBQUcsRUFBRTtJQUMxRixNQUFNLEtBQUssR0FBRyxRQUFRLENBQUMsYUFBYSxDQUFDLEdBQUcsQ0FBQyxDQUFDO0lBQzFDLEtBQUssQ0FBQyxXQUFXLEdBQUcsSUFBSSxDQUFDO0lBQ3pCLEtBQUssQ0FBQyxTQUFTLEdBQUcsU0FBUyxDQUFDO0lBQzVCLE9BQU8sS0FBSyxDQUFDO0FBQ2pCLENBQUM7QUFFRCxTQUFTLFdBQVcsQ0FBQyxJQUFZLEVBQUUsTUFBa0IsRUFBRSxTQUFTLEdBQUcsYUFBYTtJQUM1RSxNQUFNLE1BQU0sR0FBRyxZQUFZLENBQUMsUUFBUSxFQUFFLElBQUksRUFBRSxTQUFTLENBQUMsQ0FBQztJQUN2RCxNQUFNLENBQUMsSUFBSSxHQUFHLFFBQVEsQ0FBQztJQUN2QixNQUFNLENBQUMsUUFBUSxHQUFHLEtBQUssQ0FBQyxJQUFJLENBQUM7SUFDN0IsTUFBTSxDQUFDLE9BQU8sR0FBRyxNQUFNLENBQUM7SUFDeEIsT0FBTyxNQUFNLENBQUM7QUFDbEIsQ0FBQztBQUVELFNBQVMsV0FBVztJQUNoQixNQUFNLE9BQU8sR0FBRyxVQUFVLENBQUMsTUFBTSxHQUFHLENBQUMsQ0FBQztJQUN0QyxPQUFPLENBQUMsc0JBQXNCLENBQUMsQ0FBQyxNQUFNLEdBQUcsQ0FBQyxPQUFPLENBQUM7SUFDbEQsT0FBTyxDQUFDLHFCQUFxQixDQUFDLENBQUMsTUFBTSxHQUFHLENBQUMsT0FBTyxDQUFDO0lBQ2pELE9BQU8sQ0FBQyxzQkFBc0IsQ0FBQyxDQUFDLE1BQU0sR0FBRyxDQUFDLE9BQU8sQ0FBQztJQUNsRCxPQUFPLENBQUMsc0JBQXNCLENBQUMsQ0FBQyxNQUFNLEdBQUcsQ0FBQyxPQUFPLElBQUksQ0FBQyxDQUFDLFdBQVcsSUFBSSxDQUFDLGFBQWEsQ0FBQyxDQUFDO0lBQ3RGLE1BQU0sYUFBYSxHQUFHLElBQUksRUFBRSxDQUFDLGFBQWEsQ0FBYyxnQkFBZ0IsQ0FBQyxDQUFDO0lBQzFFLElBQUksYUFBYTtRQUFFLGFBQWEsQ0FBQyxNQUFNLEdBQUcsT0FBTyxDQUFDO0lBQ2xELE9BQU8sQ0FBQyxlQUFlLENBQUMsQ0FBQyxXQUFXLEdBQUcsT0FBTyxDQUFDLENBQUMsQ0FBQyxVQUFVLENBQUMsQ0FBQyxDQUFDLFNBQVMsQ0FBQztJQUN4RSxNQUFNLFNBQVMsR0FBRyxlQUFlLEVBQUUsQ0FBQztJQUNwQyxNQUFNLFdBQVcsR0FBRyxVQUFVLENBQUMsTUFBTSxHQUFHLFNBQVMsQ0FBQyxNQUFNLENBQUM7SUFDekQsT0FBTyxDQUFDLHVCQUF1QixDQUFDLENBQUMsV0FBVyxHQUFHLE1BQU0sY0FBYyxFQUFFLENBQUMsTUFBTSxNQUFNLFNBQVMsQ0FBQyxNQUFNLEVBQUU7VUFDOUYsQ0FBQyxXQUFXLENBQUMsQ0FBQyxDQUFDLE1BQU0sV0FBVyxZQUFZLENBQUMsQ0FBQyxDQUFDLEVBQUUsQ0FBQyxDQUFDO0lBQ3pELE9BQU8sQ0FBb0IsbUJBQW1CLENBQUMsQ0FBQyxXQUFXLEdBQUcsU0FBUyxDQUFDLE1BQU0sSUFBSSxjQUFjLEVBQUUsQ0FBQyxNQUFNLEtBQUssU0FBUyxDQUFDLE1BQU0sQ0FBQyxDQUFDLENBQUMsTUFBTSxDQUFDLENBQUMsQ0FBQyxJQUFJLENBQUM7SUFDL0ksT0FBTyxDQUFvQixtQkFBbUIsQ0FBQyxDQUFDLFFBQVEsR0FBRyxLQUFLLENBQUMsSUFBSSxJQUFJLFNBQVMsQ0FBQyxNQUFNLEtBQUssQ0FBQyxDQUFDO0lBQ2hHLE1BQU0sSUFBSSxHQUFHLE9BQU8sQ0FBQyxvQkFBb0IsQ0FBQyxDQUFDO0lBQzNDLE1BQU0sSUFBSSxHQUFHLE9BQU8sQ0FBQyxtQkFBbUIsQ0FBQyxDQUFDO0lBQzFDLE1BQU0sT0FBTyxHQUFHLE9BQU8sQ0FBQyxvQkFBb0IsQ0FBQyxDQUFDO0lBQzlDLElBQUksQ0FBQyxlQUFlLEVBQUUsQ0FBQztJQUFDLElBQUksQ0FBQyxlQUFlLEVBQUUsQ0FBQztJQUFDLE9BQU8sQ0FBQyxlQUFlLEVBQUUsQ0FBQztJQUMxRSxNQUFNLFNBQVMsR0FBRyxjQUFjLEVBQUUsQ0FBQztJQUNuQyxLQUFLLE1BQU0sS0FBSyxJQUFJLFVBQVUsRUFBRSxDQUFDO1FBQzdCLE1BQU0sRUFBRSxJQUFJLEVBQUUsR0FBRyxLQUFLLENBQUM7UUFDdkIsTUFBTSxhQUFhLEdBQUcsa0JBQWtCLENBQUMsS0FBSyxDQUFDLENBQUM7UUFDaEQsTUFBTSxHQUFHLEdBQUcsWUFBWSxDQUFDLEtBQUssRUFBRSxFQUFFLEVBQUUsYUFBYSxJQUFJLENBQUMsT0FBTyxJQUFJLENBQUMsYUFBYSxDQUFDLENBQUMsQ0FBQyxFQUFFLENBQUMsQ0FBQyxDQUFDLGNBQWMsRUFBRSxDQUFDLENBQUM7UUFDekcsTUFBTSxPQUFPLEdBQUcsWUFBWSxDQUFDLE9BQU8sQ0FBQyxDQUFDO1FBQ3RDLE9BQU8sQ0FBQyxJQUFJLEdBQUcsVUFBVSxDQUFDO1FBQUMsT0FBTyxDQUFDLE9BQU8sR0FBRyxJQUFJLENBQUMsT0FBTyxJQUFJLENBQUMsYUFBYSxDQUFDO1FBQUMsT0FBTyxDQUFDLFFBQVEsR0FBRyxLQUFLLENBQUMsSUFBSSxJQUFJLGFBQWEsQ0FBQztRQUM1SCxPQUFPLENBQUMsT0FBTyxDQUFDLFlBQVksR0FBRyxJQUFJLENBQUMsRUFBRSxDQUFDO1FBQ3ZDLE9BQU8sQ0FBQyxZQUFZLENBQUMsWUFBWSxFQUFFLE1BQU0sU0FBUyxDQUFDLEtBQUssQ0FBQyxFQUFFLENBQUMsQ0FBQztRQUM3RCxPQUFPLENBQUMsUUFBUSxHQUFHLEdBQUcsRUFBRTtZQUNwQixJQUFJLEtBQUssQ0FBQyxJQUFJLElBQUksYUFBYTtnQkFBRSxPQUFPO1lBQ3hDLElBQUksQ0FBQyxPQUFPLEdBQUcsT0FBTyxDQUFDLE9BQU8sQ0FBQztZQUMvQixjQUFjLEVBQUUsQ0FBQztZQUNqQixXQUFXLEVBQUUsQ0FBQztZQUFDLGFBQWEsRUFBRSxDQUFDO1lBQUMsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLE1BQU0sRUFBRSxDQUFDO1lBQ25ELElBQUksYUFBYSxLQUFLLElBQUksQ0FBQyxFQUFFLElBQUksQ0FBQyxJQUFJLENBQUMsT0FBTyxJQUFJLGNBQWMsRUFBRSxDQUFDLE1BQU07Z0JBQUUsS0FBSyxhQUFhLENBQUMsY0FBYyxFQUFFLENBQUMsQ0FBQyxDQUFDLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDO1FBQy9ILENBQUMsQ0FBQztRQUNGLE1BQU0sSUFBSSxHQUFHLFlBQVksQ0FBQyxLQUFLLEVBQUUsRUFBRSxFQUFFLGlCQUFpQixDQUFDLENBQUM7UUFDeEQsTUFBTSxLQUFLLEdBQUcsWUFBWSxDQUFDLEtBQUssRUFBRSxFQUFFLEVBQUUsa0JBQWtCLENBQUMsQ0FBQztRQUMxRCxLQUFLLENBQUMsTUFBTSxDQUFDLFlBQVksQ0FBQyxNQUFNLEVBQUUsU0FBUyxDQUFDLEtBQUssQ0FBQyxDQUFDLEVBQUUsWUFBWSxDQUFDLE1BQU0sRUFBRSxLQUFLLENBQUMsVUFBVSxDQUFDLENBQUMsQ0FBQyxLQUFLLENBQUMsQ0FBQyxDQUFDLE1BQU0sRUFBRSxRQUFRLEtBQUssQ0FBQyxVQUFVLENBQUMsQ0FBQyxDQUFDLEVBQUUsQ0FBQyxDQUFDLENBQUMsU0FBUyxFQUFFLENBQUMsQ0FBQyxDQUFDO1FBQzNKLElBQUksYUFBYTtZQUFFLEtBQUssQ0FBQyxNQUFNLENBQUMsWUFBWSxDQUFDLE1BQU0sRUFBRSxXQUFXLEVBQUUsY0FBYyxDQUFDLENBQUMsQ0FBQztRQUNuRixJQUFJLFNBQVMsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQztZQUFFLEtBQUssQ0FBQyxNQUFNLENBQUMsWUFBWSxDQUFDLE1BQU0sRUFBRSxNQUFNLEVBQUUscUJBQXFCLENBQUMsQ0FBQyxDQUFDO1FBQzlGLElBQUksQ0FBQyxNQUFNLENBQUMsS0FBSyxFQUFFLFlBQVksQ0FBQyxLQUFLLEVBQUUsR0FBRyxJQUFJLENBQUMsV0FBVyxDQUFDLENBQUMsQ0FBQyxHQUFHLElBQUksQ0FBQyxXQUFXLEtBQUssQ0FBQyxDQUFDLENBQUMsRUFBRSxHQUFHLElBQUksQ0FBQyxRQUFRLENBQUMsUUFBUSxNQUFNLE9BQU8sQ0FBQyxJQUFJLENBQUMsUUFBUSxDQUFDLElBQUksQ0FBQyxDQUFDLE1BQU0sS0FBSyxFQUFFLGlCQUFpQixDQUFDLENBQUMsQ0FBQztRQUN0TCxNQUFNLE9BQU8sR0FBRyxZQUFZLENBQUMsS0FBSyxFQUFFLEVBQUUsRUFBRSxvQkFBb0IsQ0FBQyxDQUFDO1FBQzlELE1BQU0sU0FBUyxHQUFHLFdBQVcsQ0FBQyxhQUFhLENBQUMsQ0FBQyxDQUFDLFVBQVUsQ0FBQyxDQUFDLENBQUMsTUFBTSxFQUFFLEdBQUcsRUFBRTtZQUNwRSxJQUFJLGFBQWEsRUFBRSxDQUFDO2dCQUFDLEtBQUsscUJBQXFCLENBQUMsSUFBSSxDQUFDLENBQUM7Z0JBQUMsT0FBTztZQUFDLENBQUM7WUFDaEUsSUFBSSxDQUFDLElBQUksQ0FBQyxPQUFPLEVBQUUsQ0FBQztnQkFBQyxJQUFJLENBQUMsT0FBTyxHQUFHLElBQUksQ0FBQztnQkFBQyxjQUFjLEVBQUUsQ0FBQztZQUFDLENBQUM7WUFDN0QsS0FBSyxhQUFhLENBQUMsSUFBSSxDQUFDLEVBQUUsRUFBRSxJQUFJLENBQUMsQ0FBQztRQUN0QyxDQUFDLENBQUMsQ0FBQztRQUNILElBQUksYUFBYTtZQUFFLFNBQVMsQ0FBQyxLQUFLLEdBQUcsd0NBQXdDLENBQUM7UUFDOUUsU0FBUyxDQUFDLE9BQU8sQ0FBQyxjQUFjLEdBQUcsSUFBSSxDQUFDLEVBQUUsQ0FBQztRQUMzQyxNQUFNLE1BQU0sR0FBRyxXQUFXLENBQUMsR0FBRyxFQUFFLEdBQUcsRUFBRTtZQUNqQyxJQUFJLEtBQUssQ0FBQyxJQUFJO2dCQUFFLE9BQU87WUFDdkIsbUJBQW1CLEVBQUUsQ0FBQztZQUN0QixVQUFVLEdBQUcsVUFBVSxDQUFDLE1BQU0sQ0FBQyxDQUFDLFNBQVMsRUFBRSxFQUFFLENBQUMsU0FBUyxDQUFDLElBQUksQ0FBQyxFQUFFLEtBQUssSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDO1lBQzdFLElBQUksTUFBMEIsQ0FBQztZQUMvQixJQUFJLGFBQWEsS0FBSyxJQUFJLENBQUMsRUFBRSxFQUFFLENBQUM7Z0JBQzVCLGFBQWEsR0FBRyxTQUFTLENBQUM7Z0JBQzFCLElBQUksY0FBYyxFQUFFLENBQUMsTUFBTTtvQkFBRSxNQUFNLEdBQUcsY0FBYyxFQUFFLENBQUMsQ0FBQyxDQUFDLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQztxQkFDN0QsSUFBSSxVQUFVLENBQUMsTUFBTTtvQkFBRSxNQUFNLEdBQUcsVUFBVSxDQUFDLENBQUMsQ0FBQyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUM7cUJBQ3RELENBQUM7b0JBQUMsS0FBSyxDQUFDLFFBQVEsR0FBRyxJQUFJLENBQUM7b0JBQUMsVUFBVSxFQUFFLENBQUM7b0JBQUMsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLFVBQVUsRUFBRSxDQUFDO2dCQUFDLENBQUM7WUFDekUsQ0FBQztZQUNELGNBQWMsRUFBRSxDQUFDO1lBQ2pCLElBQUksTUFBTTtnQkFBRSxLQUFLLGFBQWEsQ0FBQyxNQUFNLENBQUMsQ0FBQztZQUN2QyxXQUFXLEVBQUUsQ0FBQztZQUFDLGFBQWEsRUFBRSxDQUFDO1lBQUMsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLE1BQU0sRUFBRSxDQUFDO1FBQ3ZELENBQUMsRUFBRSxhQUFhLENBQUMsQ0FBQztRQUNsQixNQUFNLENBQUMsT0FBTyxDQUFDLFdBQVcsR0FBRyxJQUFJLENBQUMsRUFBRSxDQUFDO1FBQUMsTUFBTSxDQUFDLFlBQVksQ0FBQyxZQUFZLEVBQUUsTUFBTSxTQUFTLENBQUMsS0FBSyxDQUFDLEVBQUUsQ0FBQyxDQUFDO1FBQ2xHLE9BQU8sQ0FBQyxNQUFNLENBQUMsU0FBUyxFQUFFLE1BQU0sQ0FBQyxDQUFDO1FBQUMsR0FBRyxDQUFDLE1BQU0sQ0FBQyxPQUFPLEVBQUUsSUFBSSxFQUFFLE9BQU8sQ0FBQyxDQUFDO1FBQUMsSUFBSSxDQUFDLE1BQU0sQ0FBQyxHQUFHLENBQUMsQ0FBQztRQUN4RixJQUFJLENBQUMsSUFBSSxDQUFDLE9BQU8sSUFBSSxhQUFhO1lBQUUsU0FBUztRQUM3QyxNQUFNLEdBQUcsR0FBRyxXQUFXLENBQUMsRUFBRSxFQUFFLEdBQUcsRUFBRSxHQUFHLEtBQUssYUFBYSxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsQ0FBQyxDQUFDLENBQUMsRUFBRSxpQkFBaUIsQ0FBQyxDQUFDO1FBQ3ZGLEdBQUcsQ0FBQyxPQUFPLENBQUMsVUFBVSxHQUFHLElBQUksQ0FBQyxFQUFFLENBQUM7UUFBQyxHQUFHLENBQUMsWUFBWSxDQUFDLE1BQU0sRUFBRSxLQUFLLENBQUMsQ0FBQztRQUFDLEdBQUcsQ0FBQyxZQUFZLENBQUMsZUFBZSxFQUFFLE1BQU0sQ0FBQyxhQUFhLEtBQUssSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDLENBQUM7UUFDeEksR0FBRyxDQUFDLE1BQU0sQ0FBQyxZQUFZLENBQUMsUUFBUSxFQUFFLFNBQVMsQ0FBQyxLQUFLLENBQUMsQ0FBQyxFQUFFLFlBQVksQ0FBQyxPQUFPLEVBQUUsS0FBSyxDQUFDLFVBQVUsQ0FBQyxDQUFDLENBQUMsWUFBWSxDQUFDLENBQUMsQ0FBQyxNQUFNLENBQUMsQ0FBQyxDQUFDO1FBQ3RILElBQUksQ0FBQyxNQUFNLENBQUMsR0FBRyxDQUFDLENBQUM7UUFDakIsTUFBTSxNQUFNLEdBQUcsWUFBWSxDQUFDLE9BQU8sRUFBRSxFQUFFLEVBQUUsbUJBQW1CLFNBQVMsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDLENBQUMsQ0FBQyxjQUFjLENBQUMsQ0FBQyxDQUFDLEVBQUUsRUFBRSxDQUFDLENBQUM7UUFDNUcsTUFBTSxDQUFDLE1BQU0sQ0FBQyxZQUFZLENBQUMsTUFBTSxFQUFFLElBQUksQ0FBQyxJQUFJLENBQUMsQ0FBQyxDQUFDO1FBQy9DLE1BQU0sSUFBSSxHQUFHLFlBQVksQ0FBQyxPQUFPLENBQUMsQ0FBQztRQUNuQyxJQUFJLENBQUMsSUFBSSxHQUFHLE1BQU0sQ0FBQztRQUFDLElBQUksQ0FBQyxLQUFLLEdBQUcsU0FBUyxDQUFDLEtBQUssQ0FBQyxDQUFDO1FBQUMsSUFBSSxDQUFDLFFBQVEsR0FBRyxLQUFLLENBQUMsSUFBSSxDQUFDO1FBQUMsSUFBSSxDQUFDLE9BQU8sQ0FBQyxTQUFTLEdBQUcsSUFBSSxDQUFDLEVBQUUsQ0FBQztRQUNoSCxJQUFJLENBQUMsWUFBWSxDQUFDLFlBQVksRUFBRSxHQUFHLElBQUksQ0FBQyxJQUFJLGNBQWMsQ0FBQyxDQUFDO1FBQzVELElBQUksQ0FBQyxLQUFLLEdBQUcsVUFBVSxPQUFPLENBQW1CLGdCQUFnQixDQUFDLENBQUMsS0FBSyxJQUFJLElBQUEsMEJBQWlCLEVBQUMsU0FBUyxDQUFDLEtBQUssQ0FBQyxDQUFDLFNBQVMsQ0FBQztRQUN6SCxJQUFJLENBQUMsUUFBUSxHQUFHLEdBQUcsRUFBRSxHQUFHLEtBQUssV0FBVyxDQUFDLEtBQUssRUFBRSxJQUFJLENBQUMsS0FBSyxDQUFDLENBQUMsQ0FBQyxDQUFDLENBQUM7UUFDL0QsTUFBTSxDQUFDLE1BQU0sQ0FBQyxJQUFJLENBQUMsQ0FBQztRQUFDLE9BQU8sQ0FBQyxNQUFNLENBQUMsTUFBTSxDQUFDLENBQUM7SUFDaEQsQ0FBQztJQUNELE1BQU0sTUFBTSxHQUFHLFVBQVUsQ0FBQyxJQUFJLENBQUMsQ0FBQyxFQUFFLElBQUksRUFBRSxFQUFFLEVBQUUsQ0FBQyxJQUFJLENBQUMsRUFBRSxLQUFLLGFBQWEsQ0FBQyxDQUFDO0lBQ3hFLE9BQU8sQ0FBQyxvQkFBb0IsQ0FBQyxDQUFDLFdBQVcsR0FBRyxNQUFNLENBQUMsQ0FBQyxDQUFDLFFBQVEsU0FBUyxDQUFDLE1BQU0sQ0FBQyxFQUFFLENBQUMsQ0FBQyxDQUFDLFlBQVksQ0FBQztJQUNoRyxPQUFPLENBQUMsc0JBQXNCLENBQUMsQ0FBQyxXQUFXLEdBQUcsTUFBTSxJQUFJLGtCQUFrQixDQUFDLE1BQU0sQ0FBQyxDQUFDLENBQUMsQ0FBQyxXQUFXO1FBQzVGLENBQUMsQ0FBQyxDQUFBLE1BQU0sYUFBTixNQUFNLHVCQUFOLE1BQU0sQ0FBRSxVQUFVLEVBQUMsQ0FBQyxDQUFDLE9BQU8sQ0FBQyxDQUFDLENBQUMsUUFBUSxDQUFDO0lBQzlDLE9BQU8sQ0FBQyxrQkFBa0IsQ0FBQyxDQUFDLE1BQU0sR0FBRyxTQUFTLENBQUMsSUFBSSxLQUFLLENBQUMsQ0FBQztJQUMxRCxPQUFPLENBQUMsa0JBQWtCLENBQUMsQ0FBQyxXQUFXLEdBQUcsS0FBSyxTQUFTLENBQUMsSUFBSSxxQ0FBcUMsQ0FBQztJQUNuRyxrQkFBa0IsRUFBRSxDQUFDO0FBQ3pCLENBQUM7QUFFRCxTQUFTLGtCQUFrQjs7SUFDdkIsTUFBTSxJQUFJLEdBQUcsTUFBQSxNQUFBLGFBQWEsYUFBYixhQUFhLHVCQUFiLGFBQWEsQ0FBRSxLQUFLLG1DQUFJLFdBQVcsYUFBWCxXQUFXLHVCQUFYLFdBQVcsQ0FBRSxLQUFLLG1DQUFJLEVBQUUsQ0FBQztJQUM5RCxNQUFNLElBQUksR0FBRyxPQUFPLENBQUMsb0JBQW9CLENBQUMsQ0FBQztJQUFDLElBQUksQ0FBQyxlQUFlLEVBQUUsQ0FBQztJQUNuRSxLQUFLLE1BQU0sSUFBSSxJQUFJLElBQUksRUFBRSxDQUFDO1FBQ3RCLE1BQU0sR0FBRyxHQUFHLFlBQVksQ0FBQyxLQUFLLEVBQUUsRUFBRSxFQUFFLFlBQVksQ0FBQyxDQUFDO1FBQ2xELE1BQU0sSUFBSSxHQUFHLFlBQVksQ0FBQyxLQUFLLEVBQUUsRUFBRSxFQUFFLGlCQUFpQixDQUFDLENBQUM7UUFDeEQsSUFBSSxDQUFDLE1BQU0sQ0FBQyxZQUFZLENBQUMsS0FBSyxFQUFFLElBQUksQ0FBQyxJQUFJLEVBQUUsa0JBQWtCLENBQUMsRUFBRSxZQUFZLENBQUMsS0FBSyxFQUFFLE1BQUEsTUFBQSxNQUFBLElBQUksQ0FBQyxLQUFLLG1DQUFJLElBQUksQ0FBQyxTQUFTLG1DQUFJLE1BQUEsSUFBSSxDQUFDLFFBQVEsMENBQUUsSUFBSSxDQUFDLEdBQUcsQ0FBQyxtQ0FBSSxDQUFDLElBQUksQ0FBQyxNQUFNLEtBQUssU0FBUyxDQUFDLENBQUMsQ0FBQyxRQUFRLENBQUMsQ0FBQyxDQUFDLEVBQUUsQ0FBQyxFQUFFLGlCQUFpQixDQUFDLENBQUMsQ0FBQztRQUNqTixNQUFNLE1BQU0sR0FBRyxFQUFFLE9BQU8sRUFBRSxLQUFLLEVBQUUsT0FBTyxFQUFFLE1BQU0sRUFBRSxPQUFPLEVBQUUsS0FBSyxFQUFFLE1BQU0sRUFBRSxJQUFJLEVBQUUsQ0FBQyxJQUFJLENBQUMsTUFBTSxDQUFDLENBQUM7UUFDOUYsTUFBTSxPQUFPLEdBQUcsWUFBWSxDQUFDLEtBQUssRUFBRSxFQUFFLEVBQUUsb0JBQW9CLENBQUMsQ0FBQztRQUM5RCxPQUFPLENBQUMsTUFBTSxDQUFDLFlBQVksQ0FBQyxNQUFNLEVBQUUsTUFBTSxFQUFFLGdCQUFnQixJQUFJLENBQUMsTUFBTSxFQUFFLENBQUMsQ0FBQyxDQUFDO1FBQzVFLElBQUksSUFBSSxDQUFDLFFBQVEsSUFBSSxJQUFJLENBQUMsTUFBTSxFQUFFLENBQUM7WUFDL0IsTUFBTSxNQUFNLEdBQUcsV0FBVyxDQUFDLE1BQU0sRUFBRSxHQUFHLEVBQUUsR0FBRyxLQUFLLGVBQWUsQ0FBQyxJQUFJLENBQUMsQ0FBQyxDQUFDLENBQUMsQ0FBQyxDQUFDO1lBQzFFLE1BQU0sQ0FBQyxPQUFPLENBQUMsV0FBVyxHQUFHLElBQUksQ0FBQyxFQUFFLENBQUM7WUFBQyxPQUFPLENBQUMsTUFBTSxDQUFDLE1BQU0sQ0FBQyxDQUFDO1FBQ2pFLENBQUM7UUFDRCxHQUFHLENBQUMsTUFBTSxDQUFDLElBQUksRUFBRSxPQUFPLENBQUMsQ0FBQztRQUFDLElBQUksQ0FBQyxNQUFNLENBQUMsR0FBRyxDQUFDLENBQUM7SUFDaEQsQ0FBQztJQUNELE1BQU0sT0FBTyxHQUFHLElBQUksQ0FBQyxNQUFNLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxDQUFDLElBQUksQ0FBQyxNQUFNLEtBQUssU0FBUyxDQUFDLENBQUMsTUFBTSxDQUFDO0lBQ3hFLE1BQU0sTUFBTSxHQUFHLElBQUksQ0FBQyxNQUFNLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxDQUFDLElBQUksQ0FBQyxNQUFNLEtBQUssUUFBUSxDQUFDLENBQUMsTUFBTSxDQUFDO0lBQ3RFLE1BQU0sT0FBTyxHQUFHLElBQUksQ0FBQyxNQUFNLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxDQUFDLElBQUksQ0FBQyxNQUFNLEtBQUssU0FBUyxDQUFDLENBQUMsTUFBTSxDQUFDO0lBQ3hFLE9BQU8sQ0FBQyxxQkFBcUIsQ0FBQyxDQUFDLFdBQVcsR0FBRyxHQUFHLE9BQU8sTUFBTSxJQUFJLENBQUMsTUFBTSxNQUFNLENBQUM7SUFDL0UsT0FBTyxDQUFvQixxQkFBcUIsQ0FBQyxDQUFDLE1BQU0sR0FBRyxDQUFDLE1BQU0sSUFBSSxLQUFLLENBQUMsSUFBSSxDQUFDO0lBQ2pGLE9BQU8sQ0FBb0IsdUJBQXVCLENBQUMsQ0FBQyxNQUFNLEdBQUcsQ0FBQyxPQUFPLElBQUksS0FBSyxDQUFDLElBQUksQ0FBQztJQUNwRixPQUFPLENBQUMsb0JBQW9CLENBQUMsQ0FBQyxXQUFXLEdBQUcsSUFBSSxDQUFDLElBQUksQ0FBQyxDQUFDLElBQUksRUFBRSxFQUFFLENBQUMsSUFBSSxDQUFDLGlCQUFpQixDQUFDO1FBQ25GLENBQUMsQ0FBQyw0Q0FBNEM7UUFDOUMsQ0FBQyxDQUFDLGtDQUFrQyxDQUFDO0FBQzdDLENBQUM7QUFFRCxLQUFLLFVBQVUsZUFBZSxDQUFDLElBQTJCOztJQUN0RCxJQUFJLEtBQUssQ0FBQyxJQUFJO1FBQUUsT0FBTztJQUN2QixJQUFJLENBQUM7UUFDRCxNQUFNLFFBQVEsR0FBRyxNQUFBLElBQUksQ0FBQyxRQUFRLG1DQUFJLE1BQUEsSUFBSSxDQUFDLE1BQU0sMENBQUUsRUFBRSxDQUFDO1FBQ2xELE1BQU0sTUFBTSxHQUFHLFFBQVEsQ0FBQyxDQUFDLENBQUMsTUFBTSxPQUFPLENBQXNCLG1CQUFtQixFQUFFLFFBQVEsQ0FBQyxDQUFDLENBQUMsQ0FBQyxJQUFJLENBQUM7UUFDbkcsSUFBSSxDQUFDLE1BQU07WUFBRSxNQUFNLElBQUksS0FBSyxDQUFDLHFCQUFxQixDQUFDLENBQUM7UUFDcEQsaUJBQWlCLGFBQWpCLGlCQUFpQix1QkFBakIsaUJBQWlCLENBQUUsSUFBSSxDQUFDLE1BQU0sQ0FBQyxDQUFDO0lBQ3BDLENBQUM7SUFBQyxPQUFPLEtBQUssRUFBRSxDQUFDO1FBQUMsU0FBUyxDQUFDLFlBQVksQ0FBQyxLQUFLLEVBQUUsV0FBVyxDQUFDLEVBQUUsSUFBSSxDQUFDLENBQUM7SUFBQyxDQUFDO0FBQzFFLENBQUM7QUFFRCxLQUFLLFVBQVUsYUFBYSxDQUFDLEVBQVUsRUFBRSxRQUFRLEdBQUcsS0FBSzs7SUFDckQsSUFBSSxLQUFLLENBQUMsSUFBSTtRQUFFLE9BQU87SUFDdkIsTUFBTSxLQUFLLEdBQUcsVUFBVSxDQUFDLElBQUksQ0FBQyxDQUFDLEVBQUUsSUFBSSxFQUFFLEVBQUUsRUFBRSxDQUFDLElBQUksQ0FBQyxFQUFFLEtBQUssRUFBRSxDQUFDLENBQUM7SUFDNUQsSUFBSSxDQUFDLEtBQUs7UUFBRSxPQUFPO0lBQ25CLE1BQU0sYUFBYSxHQUFHLGFBQWEsS0FBSyxFQUFFLElBQUksS0FBSyxDQUFDLFFBQVEsQ0FBQztJQUM3RCxtQkFBbUIsRUFBRSxDQUFDO0lBQ3RCLE1BQU0sS0FBSyxHQUFHLGFBQWEsQ0FBQztJQUM1QixNQUFNLFNBQVMsR0FBRyxjQUFjLEVBQUUsQ0FBQztJQUNuQyxNQUFNLFFBQVEsR0FBRyxZQUFZLENBQUMsS0FBSyxDQUFDLENBQUM7SUFBQyxJQUFJLFFBQVE7UUFBRSxLQUFLLENBQUMsUUFBUSxHQUFHLFFBQVEsQ0FBQztJQUM5RSxlQUFlLEVBQUUsQ0FBQztJQUNsQixPQUFPLENBQUMsSUFBSSxDQUFDLENBQUM7SUFDZCxJQUFJLENBQUM7UUFDRCxNQUFNLHFCQUFxQixFQUFFLENBQUM7UUFDOUIsTUFBTSxNQUFNLEdBQUcsYUFBYSxDQUFDLENBQUMsQ0FBQyxLQUFLLENBQUMsUUFBUSxDQUFDLENBQUMsQ0FBQyxNQUFNLE9BQU8sQ0FBYyxxQkFBcUIsRUFBRSxFQUFFLENBQUMsQ0FBQztRQUN0RyxJQUFJLENBQUMsYUFBYSxLQUFJLE1BQU0sYUFBTixNQUFNLHVCQUFOLE1BQU0sQ0FBRSxVQUFVLENBQUEsRUFBRSxDQUFDO1lBQ3ZDLEtBQUssQ0FBQyxVQUFVLEdBQUcsTUFBTSxDQUFDLFVBQVUsQ0FBQztZQUNyQyxLQUFLLENBQUMsSUFBSSxDQUFDLFFBQVEsQ0FBQyxVQUFVLEdBQUcsTUFBTSxDQUFDLFVBQVUsQ0FBQztRQUN2RCxDQUFDO1FBQ0QsYUFBYSxHQUFHLEVBQUUsQ0FBQztRQUNuQixJQUFJLEtBQUssQ0FBQyxNQUFNLEVBQUUsQ0FBQztZQUFDLE1BQU0sQ0FBQyxNQUFNLENBQUMsS0FBSyxFQUFFLEtBQUssQ0FBQyxNQUFNLENBQUMsQ0FBQztZQUFDLGdCQUFnQixFQUFFLENBQUM7UUFBQyxDQUFDOztZQUN4RSxrQkFBa0IsQ0FBQyxNQUFNLGFBQU4sTUFBTSxjQUFOLE1BQU0sR0FBSSxLQUFLLENBQUMsSUFBSSxDQUFDLFFBQVEsRUFBRSxLQUFLLENBQUMsQ0FBQztRQUM5RCxPQUFPLENBQW1CLGNBQWMsQ0FBQyxDQUFDLEtBQUssR0FBRyxLQUFLLENBQUMsTUFBTSxDQUFDO1FBQy9ELE9BQU8sQ0FBQyxZQUFZLENBQUMsQ0FBQyxXQUFXLEdBQUcsTUFBQSxNQUFBLEtBQUssQ0FBQyxRQUFRLDBDQUFFLFFBQVEsbUNBQUksRUFBRSxDQUFDO1FBQ25FLE9BQU8sQ0FBQyxnQkFBZ0IsQ0FBQyxDQUFDLFNBQVMsQ0FBQyxNQUFNLENBQUMsV0FBVyxFQUFFLFlBQVksQ0FBQyxDQUFDO1FBQ3RFLE9BQU8sQ0FBQyxnQkFBZ0IsQ0FBQyxDQUFDLGVBQWUsQ0FBQyxLQUFLLENBQUMsQ0FBQztRQUNqRCxPQUFPLENBQUMsZUFBZSxDQUFDLENBQUMsV0FBVyxHQUFHLFVBQVUsQ0FBQztRQUNsRCxVQUFVLEVBQUUsQ0FBQztRQUNiLE9BQU8sQ0FBQyxPQUFPLENBQUMsQ0FBQyxTQUFTLEdBQUcsTUFBQSxNQUFBLEtBQUssQ0FBQyxNQUFNLDBDQUFFLFVBQVUsbUNBQUksQ0FBQyxDQUFDO1FBQzNELE1BQU0sTUFBTSxHQUFHLEtBQUssQ0FBQyxNQUFNLENBQUMsQ0FBQyxDQUFDLEtBQUssQ0FBQyxNQUFNLENBQUMsTUFBTSxDQUFDLENBQUMsQ0FBQyxLQUFLLENBQUMsV0FBVyxDQUFDLElBQUksQ0FBQyxDQUFDLENBQUMsU0FBUyxDQUFDLENBQUMsQ0FBQyxPQUFPLENBQUM7UUFDakcsSUFBSSxFQUFFLENBQUMsZ0JBQWdCLENBQWMsZUFBZSxDQUFDLENBQUMsT0FBTyxDQUFDLENBQUMsTUFBTSxFQUFFLEVBQUUsQ0FBQyxNQUFNLENBQUMsU0FBUyxDQUFDLE1BQU0sQ0FBQyxRQUFRLEVBQUUsTUFBTSxDQUFDLE9BQU8sQ0FBQyxNQUFNLEtBQUssTUFBTSxDQUFDLENBQUMsQ0FBQztRQUMvSSxhQUFhLEVBQUUsQ0FBQztJQUNwQixDQUFDO0lBQUMsT0FBTyxLQUFLLEVBQUUsQ0FBQztRQUNiLGFBQWEsR0FBRyxLQUFLLENBQUM7UUFBQyxNQUFNLENBQUMsTUFBTSxDQUFDLEtBQUssRUFBRSxTQUFTLENBQUMsQ0FBQztRQUN2RCxTQUFTLENBQUMsWUFBWSxDQUFDLEtBQUssRUFBRSxhQUFhLENBQUMsRUFBRSxJQUFJLENBQUMsQ0FBQztJQUN4RCxDQUFDO1lBQVMsQ0FBQztRQUNQLE9BQU8sQ0FBQyxLQUFLLENBQUMsQ0FBQztRQUFDLFdBQVcsRUFBRSxDQUFDO1FBQUMsYUFBYSxFQUFFLENBQUM7UUFDL0MsSUFBSSxRQUFRLElBQUksYUFBYSxLQUFLLEVBQUU7WUFBRSxRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsUUFBUSxDQUFDLENBQUMsQ0FBQyxDQUFDO1FBQzVELElBQUksYUFBYSxLQUFLLEVBQUUsSUFBSSxDQUFBLFFBQVEsYUFBUixRQUFRLHVCQUFSLFFBQVEsQ0FBRSxJQUFJLE1BQUssQ0FBQyxJQUFJLEtBQUssQ0FBQyxVQUFVLEVBQUUsQ0FBQztZQUNuRSxNQUFNLFFBQVEsR0FBRyxRQUFRLENBQUMsS0FBSyxDQUFDLFVBQVUsQ0FBQyxDQUFDO1lBQUMsSUFBSSxRQUFRO2dCQUFFLEtBQUssT0FBTyxDQUFDLFFBQVEsQ0FBQyxDQUFDO1FBQ3RGLENBQUM7SUFDTCxDQUFDO0FBQ0wsQ0FBQztBQUVELEtBQUssVUFBVSxXQUFXLENBQUMsS0FBc0IsRUFBRSxLQUFhO0lBQzVELElBQUksS0FBSyxDQUFDLElBQUk7UUFBRSxPQUFPO0lBQ3ZCLE1BQU0sSUFBSSxHQUFHLElBQUEsNEJBQWdCLEVBQUMsS0FBSyxDQUFDLENBQUM7SUFDckMsSUFBSSxDQUFDLElBQUksRUFBRSxDQUFDO1FBQUMsU0FBUyxDQUFDLGdCQUFnQixFQUFFLElBQUksQ0FBQyxDQUFDO1FBQUMsV0FBVyxFQUFFLENBQUM7UUFBQyxPQUFPO0lBQUMsQ0FBQztJQUN4RSxNQUFNLGFBQWEsQ0FBQyxLQUFLLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDO0lBQ25DLElBQUksYUFBYSxLQUFLLEtBQUssQ0FBQyxJQUFJLENBQUMsRUFBRTtRQUFFLE9BQU87SUFDNUMsS0FBSyxDQUFDLEtBQUssQ0FBQyxHQUFHLENBQUMsS0FBSyxDQUFDLElBQUksQ0FBQyxNQUFNLEVBQUUsSUFBSSxDQUFDLENBQUM7SUFDekMsSUFBSSxJQUFJLEtBQUssS0FBSyxDQUFDLElBQUksQ0FBQyxJQUFJO1FBQUUsS0FBSyxDQUFDLFVBQVUsQ0FBQyxNQUFNLENBQUMsS0FBSyxDQUFDLElBQUksQ0FBQyxNQUFNLENBQUMsQ0FBQzs7UUFBTSxLQUFLLENBQUMsVUFBVSxDQUFDLEdBQUcsQ0FBQyxLQUFLLENBQUMsSUFBSSxDQUFDLE1BQU0sQ0FBQyxDQUFDO0lBQ3ZILEtBQUssQ0FBQyxVQUFVLEdBQUcsSUFBSSxDQUFDO0lBQ3hCLG9CQUFvQixFQUFFLENBQUM7SUFBQyxtQkFBbUIsRUFBRSxDQUFDO0lBQUMsVUFBVSxFQUFFLENBQUM7SUFBQyxXQUFXLEVBQUUsQ0FBQztJQUFDLGFBQWEsRUFBRSxDQUFDO0FBQ2hHLENBQUM7QUFFRCxTQUFTLElBQUk7SUFDVCxPQUFPLFNBQVMsQ0FBQyxDQUFDLENBQUMsR0FBa0IsQ0FBQztBQUMxQyxDQUFDO0FBRUQsU0FBUyxPQUFPLENBQXdCLFFBQWdCO0lBQ3BELE1BQU0sS0FBSyxHQUFHLElBQUksRUFBRSxDQUFDLGFBQWEsQ0FBSSxRQUFRLENBQUMsQ0FBQztJQUNoRCxJQUFJLENBQUMsS0FBSyxFQUFFLENBQUM7UUFDVCxNQUFNLElBQUksS0FBSyxDQUFDLDRCQUE0QixRQUFRLEVBQUUsQ0FBQyxDQUFDO0lBQzVELENBQUM7SUFDRCxPQUFPLEtBQUssQ0FBQztBQUNqQixDQUFDO0FBRUQsS0FBSyxVQUFVLE9BQU8sQ0FBSSxPQUFlLEVBQUUsR0FBRyxJQUFlO0lBQ3pELE9BQU8sTUFBTSxNQUFNLENBQUMsT0FBTyxDQUFDLE9BQU8sQ0FBQyxzQkFBVyxDQUFDLElBQUksRUFBRSxPQUFPLEVBQUUsR0FBRyxJQUFJLENBQU0sQ0FBQztBQUNqRixDQUFDO0FBRUQsU0FBUyxTQUFTLENBQUMsT0FBZSxFQUFFLEtBQUssR0FBRyxLQUFLO0lBQzdDLE1BQU0sS0FBSyxHQUFHLE9BQU8sQ0FBaUIsUUFBUSxDQUFDLENBQUM7SUFDaEQsS0FBSyxDQUFDLFdBQVcsR0FBRyxPQUFPLENBQUM7SUFDNUIsS0FBSyxDQUFDLFNBQVMsQ0FBQyxNQUFNLENBQUMsT0FBTyxFQUFFLEtBQUssQ0FBQyxDQUFDO0lBQ3ZDLEtBQUssQ0FBQyxTQUFTLENBQUMsR0FBRyxDQUFDLE1BQU0sQ0FBQyxDQUFDO0lBQzVCLE1BQU0sZ0JBQWdCLEdBQUcsSUFBSSxFQUFFLENBQUMsYUFBYSxDQUFvQixvQkFBb0IsQ0FBQyxDQUFDO0lBQ3ZGLE1BQU0sZ0JBQWdCLEdBQUcsSUFBSSxFQUFFLENBQUMsYUFBYSxDQUFjLG9CQUFvQixDQUFDLENBQUM7SUFDakYsSUFBSSxDQUFBLGdCQUFnQixhQUFoQixnQkFBZ0IsdUJBQWhCLGdCQUFnQixDQUFFLElBQUksS0FBSSxnQkFBZ0IsRUFBRSxDQUFDO1FBQzdDLGdCQUFnQixDQUFDLE1BQU0sR0FBRyxLQUFLLENBQUM7UUFDaEMsZ0JBQWdCLENBQUMsV0FBVyxHQUFHLE9BQU8sQ0FBQztRQUN2QyxnQkFBZ0IsQ0FBQyxTQUFTLENBQUMsTUFBTSxDQUFDLE9BQU8sRUFBRSxLQUFLLENBQUMsQ0FBQztJQUN0RCxDQUFDO0lBQ0QsSUFBSSxVQUFVLEVBQUUsQ0FBQztRQUNiLFlBQVksQ0FBQyxVQUFVLENBQUMsQ0FBQztJQUM3QixDQUFDO0lBQ0QsVUFBVSxHQUFHLFVBQVUsQ0FBQyxHQUFHLEVBQUUsQ0FBQyxLQUFLLENBQUMsU0FBUyxDQUFDLE1BQU0sQ0FBQyxNQUFNLENBQUMsRUFBRSxJQUFJLENBQUMsQ0FBQztBQUN4RSxDQUFDO0FBRUQsU0FBUyxZQUFZLENBQUMsS0FBYyxFQUFFLFFBQWdCO0lBQ2xELElBQUksS0FBSyxZQUFZLEtBQUssSUFBSSxLQUFLLENBQUMsT0FBTyxFQUFFLENBQUM7UUFDMUMsT0FBTyxLQUFLLENBQUMsT0FBTyxDQUFDO0lBQ3pCLENBQUM7SUFDRCxJQUFJLE9BQU8sS0FBSyxLQUFLLFFBQVEsSUFBSSxLQUFLLENBQUMsSUFBSSxFQUFFLEVBQUUsQ0FBQztRQUM1QyxPQUFPLEtBQUssQ0FBQztJQUNqQixDQUFDO0lBQ0QsSUFBSSxLQUFLLElBQUksT0FBTyxLQUFLLEtBQUssUUFBUSxJQUFJLFNBQVMsSUFBSSxLQUFLO1dBQ3JELE9BQVEsS0FBK0IsQ0FBQyxPQUFPLEtBQUssUUFBUSxFQUFFLENBQUM7UUFDbEUsT0FBUSxLQUE2QixDQUFDLE9BQU8sQ0FBQztJQUNsRCxDQUFDO0lBQ0QsT0FBTyxRQUFRLENBQUM7QUFDcEIsQ0FBQztBQUVELFNBQVMsYUFBYSxDQUFDLEtBS3RCOztJQUNHLE1BQU0sSUFBSSxHQUFHLE9BQU8sQ0FBQyxrQkFBa0IsQ0FBQyxDQUFDO0lBQ3pDLElBQUksQ0FBQyxTQUFTLENBQUMsTUFBTSxDQUFDLFdBQVcsRUFBRSxLQUFLLENBQUMsUUFBUSxDQUFDLENBQUM7SUFDbkQsSUFBSSxDQUFDLFNBQVMsQ0FBQyxNQUFNLENBQUMsWUFBWSxFQUFFLENBQUMsS0FBSyxDQUFDLFFBQVEsQ0FBQyxDQUFDO0lBQ3JELE9BQU8sQ0FBQyxtQkFBbUIsQ0FBQyxDQUFDLFdBQVcsR0FBRyxLQUFLLENBQUMsUUFBUSxDQUFDLENBQUMsQ0FBQyxNQUFNLENBQUMsQ0FBQyxDQUFDLEtBQUssQ0FBQztJQUMzRSxPQUFPLENBQUMsY0FBYyxDQUFDLENBQUMsV0FBVyxHQUFHLEtBQUssQ0FBQyxVQUFVLENBQUMsQ0FBQyxDQUFDLE1BQU0sQ0FBQyxDQUFDLENBQUMsTUFBTSxDQUFDO0lBQ3pFLE9BQU8sQ0FBQyxhQUFhLENBQUMsQ0FBQyxXQUFXLEdBQUcsTUFBQSxLQUFLLENBQUMsT0FBTyxtQ0FDM0MsQ0FBQyxLQUFLLENBQUMsVUFBVSxDQUFDLENBQUMsQ0FBQyxLQUFLLEtBQUssQ0FBQyxPQUFPLGlCQUFpQixDQUFDLENBQUMsQ0FBQyxlQUFlLENBQUMsQ0FBQztJQUNsRixDQUFDLE9BQU8sQ0FBb0IsZUFBZSxDQUFDLENBQUMsQ0FBQyxRQUFRLEdBQUcsQ0FBQyxLQUFLLENBQUMsUUFBUSxDQUFDO0lBQ3pFLENBQUMsT0FBTyxDQUFvQixjQUFjLENBQUMsQ0FBQyxDQUFDLFFBQVEsR0FBRyxDQUFDLEtBQUssQ0FBQyxRQUFRLENBQUM7SUFDeEUsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLGFBQWEsQ0FBQyxLQUFLLENBQUMsUUFBUSxDQUFDLENBQUM7QUFDNUMsQ0FBQztBQUVELFNBQVMsT0FBTyxDQUFDLEtBQW9CO0lBQ2pDLE9BQU8sS0FBSyxDQUFDLE9BQU8sQ0FBQyxDQUFDLElBQUksRUFBRSxFQUFFLENBQUMsQ0FBQyxJQUFJLEVBQUUsR0FBRyxPQUFPLENBQUMsSUFBSSxDQUFDLFFBQVEsQ0FBQyxDQUFDLENBQUMsQ0FBQztBQUN0RSxDQUFDO0FBRUQsU0FBUyxRQUFRLENBQUMsRUFBVSxFQUFFLEtBQWtDOzswQkFBbEMsRUFBQSxjQUFRLE1BQUEsS0FBSyxDQUFDLFFBQVEsMENBQUUsSUFBSSxtQ0FBSSxFQUFFO0lBQzVELEtBQUssTUFBTSxJQUFJLElBQUksS0FBSyxFQUFFLENBQUM7UUFDdkIsSUFBSSxJQUFJLENBQUMsRUFBRSxLQUFLLEVBQUUsRUFBRSxDQUFDO1lBQ2pCLE9BQU8sSUFBSSxDQUFDO1FBQ2hCLENBQUM7UUFDRCxNQUFNLEtBQUssR0FBRyxRQUFRLENBQUMsRUFBRSxFQUFFLElBQUksQ0FBQyxRQUFRLENBQUMsQ0FBQztRQUMxQyxJQUFJLEtBQUssRUFBRSxDQUFDO1lBQ1IsT0FBTyxLQUFLLENBQUM7UUFDakIsQ0FBQztJQUNMLENBQUM7SUFDRCxPQUFPLFNBQVMsQ0FBQztBQUNyQixDQUFDO0FBRUQsU0FBUyxhQUFhOztJQUNsQixNQUFNLElBQUksR0FBRyxPQUFPLENBQUMsZ0JBQWdCLENBQUMsQ0FBQztJQUN2QyxJQUFJLENBQUMsZUFBZSxFQUFFLENBQUM7SUFDdkIsTUFBTSxRQUFRLEdBQUcsVUFBVSxFQUFFLENBQUM7SUFDOUIsSUFBSSxDQUFDLFFBQVEsQ0FBQyxNQUFNLEVBQUUsQ0FBQztRQUNuQixNQUFNLEtBQUssR0FBRyxRQUFRLENBQUMsYUFBYSxDQUFDLEtBQUssQ0FBQyxDQUFDO1FBQzVDLEtBQUssQ0FBQyxTQUFTLEdBQUcsZ0JBQWdCLENBQUM7UUFDbkMsS0FBSyxDQUFDLFdBQVcsR0FBRyx5QkFBeUIsQ0FBQztRQUM5QyxJQUFJLENBQUMsV0FBVyxDQUFDLEtBQUssQ0FBQyxDQUFDO1FBQ3hCLE9BQU87SUFDWCxDQUFDO0lBQ0QsSUFBSSxDQUFDLEtBQUssQ0FBQyxVQUFVLENBQUMsTUFBTSxFQUFFLENBQUM7UUFDM0IsTUFBTSxLQUFLLEdBQUcsUUFBUSxDQUFDLGFBQWEsQ0FBQyxLQUFLLENBQUMsQ0FBQztRQUM1QyxLQUFLLENBQUMsU0FBUyxHQUFHLDJCQUEyQixDQUFDO1FBQzlDLEtBQUssQ0FBQyxXQUFXLEdBQUcsbURBQW1ELENBQUM7UUFDeEUsSUFBSSxDQUFDLFdBQVcsQ0FBQyxLQUFLLENBQUMsQ0FBQztJQUM1QixDQUFDO0lBQ0QsS0FBSyxNQUFNLE1BQU0sSUFBSSxRQUFRLEVBQUUsQ0FBQztRQUM1QixNQUFNLEdBQUcsR0FBRyxRQUFRLENBQUMsYUFBYSxDQUFDLEtBQUssQ0FBQyxDQUFDO1FBQzFDLEdBQUcsQ0FBQyxTQUFTLEdBQUcsY0FBYyxDQUFDO1FBQy9CLE1BQU0sTUFBTSxHQUFHLFFBQVEsQ0FBQyxhQUFhLENBQUMsTUFBTSxDQUFDLENBQUM7UUFDOUMsTUFBTSxDQUFDLFNBQVMsR0FBRyxpQkFBaUIsQ0FBQztRQUNyQyxNQUFNLENBQUMsV0FBVyxHQUFHLE1BQU0sQ0FBQztRQUM1QixNQUFNLENBQUMsS0FBSyxHQUFHLE1BQU0sQ0FBQztRQUN0QixNQUFNLEtBQUssR0FBRyxRQUFRLENBQUMsYUFBYSxDQUFDLE1BQU0sQ0FBQyxDQUFDO1FBQzdDLEtBQUssQ0FBQyxTQUFTLEdBQUcsZ0JBQWdCLENBQUM7UUFDbkMsS0FBSyxDQUFDLFdBQVcsR0FBRyxHQUFHLENBQUM7UUFDeEIsTUFBTSxNQUFNLEdBQUcsUUFBUSxDQUFDLGFBQWEsQ0FBQyxRQUFRLENBQUMsQ0FBQztRQUNoRCxNQUFNLENBQUMsU0FBUyxHQUFHLGlCQUFpQixDQUFDO1FBQ3JDLE1BQU0sQ0FBQyxPQUFPLENBQUMsVUFBVSxHQUFHLE1BQU0sQ0FBQztRQUNuQyxNQUFNLENBQUMsWUFBWSxDQUFDLFlBQVksRUFBRSxHQUFHLE1BQU0sT0FBTyxDQUFDLENBQUM7UUFDcEQsTUFBTSxDQUFDLFdBQVcsQ0FBQyxNQUFNLENBQUMsRUFBRSxFQUFFLGFBQWEsQ0FBQyxDQUFDLENBQUM7UUFDOUMsTUFBTSxTQUFTLEdBQUcsSUFBQSxxQkFBYSxFQUFDLE1BQU0sRUFBRSxLQUFLLENBQUMsVUFBVSxDQUFDLENBQUM7UUFDMUQsTUFBTSxVQUFVLEdBQUcsTUFBTSxDQUFDLFNBQVMsQ0FBQyxjQUFjLENBQUMsSUFBSSxDQUFDLEtBQUssQ0FBQyxRQUFRLENBQUMsT0FBTyxFQUFFLE1BQU0sQ0FBQyxDQUFDO1FBQ3hGLE1BQU0sUUFBUSxHQUFHLFVBQVUsQ0FBQyxDQUFDLENBQUMsS0FBSyxDQUFDLFFBQVEsQ0FBQyxPQUFPLENBQUMsTUFBTSxDQUFDLENBQUMsQ0FBQyxDQUFDLE1BQUEsU0FBUyxhQUFULFNBQVMsdUJBQVQsU0FBUyxDQUFFLEdBQUcsbUNBQUksRUFBRSxDQUFDO1FBQ3BGLElBQUksUUFBUSxJQUFJLENBQUMsS0FBSyxDQUFDLFVBQVUsQ0FBQyxJQUFJLENBQUMsQ0FBQyxLQUFLLEVBQUUsRUFBRSxDQUFDLEtBQUssQ0FBQyxHQUFHLEtBQUssUUFBUSxDQUFDLEVBQUUsQ0FBQztZQUN4RSxnRUFBZ0U7WUFDaEUsb0VBQW9FO1lBQ3BFLE1BQU0sQ0FBQyxXQUFXLENBQUMsTUFBTSxDQUFDLFFBQVEsRUFBRSxpQkFBaUIsUUFBUSxFQUFFLENBQUMsQ0FBQyxDQUFDO1FBQ3RFLENBQUM7UUFDRCxLQUFLLE1BQU0sS0FBSyxJQUFJLEtBQUssQ0FBQyxVQUFVLEVBQUUsQ0FBQztZQUNuQyxNQUFNLElBQUksR0FBRyxNQUFNLENBQUMsS0FBSyxDQUFDLEdBQUcsRUFBRSxHQUFHLEtBQUssQ0FBQyxJQUFJLE1BQU0sS0FBSyxDQUFDLFlBQVksRUFBRSxDQUFDLENBQUM7WUFDeEUsSUFBSSxDQUFDLFFBQVEsR0FBRyxLQUFLLENBQUMsR0FBRyxLQUFLLFFBQVEsQ0FBQztZQUN2QyxNQUFNLENBQUMsV0FBVyxDQUFDLElBQUksQ0FBQyxDQUFDO1FBQzdCLENBQUM7UUFDRCxNQUFNLENBQUMsS0FBSyxHQUFHLFFBQVEsQ0FBQztRQUN4QixHQUFHLENBQUMsTUFBTSxDQUFDLE1BQU0sRUFBRSxLQUFLLEVBQUUsTUFBTSxDQUFDLENBQUM7UUFDbEMsSUFBSSxDQUFDLFdBQVcsQ0FBQyxHQUFHLENBQUMsQ0FBQztJQUMxQixDQUFDO0FBQ0wsQ0FBQztBQUVELFNBQVMsVUFBVSxDQUFDLElBQWlCLEVBQUUsTUFBZSxFQUFFLFVBQVUsR0FBRyxLQUFLO0lBQ3RFLElBQUksVUFBVSxJQUFJLElBQUEsc0NBQXFCLEVBQUMsTUFBTSxDQUFDLEtBQUssVUFBVTtRQUFFLE9BQU8sVUFBVSxDQUFDO0lBQ2xGLE9BQU8sSUFBQSw0Q0FBMkIsRUFBQyxFQUFFLE1BQU0sRUFBRSxJQUFBLHNDQUFxQixFQUFDLE1BQU0sQ0FBQyxFQUFFLElBQUksRUFBRSxJQUFJLENBQUMsSUFBSSxFQUFFLFNBQVMsRUFBRSxLQUFLLEVBQUUsRUFBRSxJQUFJLENBQUMsY0FBYyxDQUFDLENBQUMsTUFBTSxDQUFDO0FBQ2pKLENBQUM7QUFFRCxTQUFTLGtCQUFrQixDQUFDLFFBQXFCLEVBQUUsUUFBUSxHQUFHLElBQUk7O0lBQzlELEtBQUssQ0FBQyxRQUFRLEdBQUcsUUFBUSxDQUFDO0lBQzFCLEtBQUssQ0FBQyxnQkFBZ0IsQ0FBQyxLQUFLLEVBQUUsQ0FBQztJQUMvQixLQUFLLENBQUMsT0FBTyxDQUFDLEtBQUssRUFBRSxDQUFDO0lBQ3RCLEtBQUssQ0FBQyxLQUFLLENBQUMsS0FBSyxFQUFFLENBQUM7SUFDcEIsS0FBSyxDQUFDLGlCQUFpQixDQUFDLEtBQUssRUFBRSxDQUFDO0lBQ2hDLEtBQUssQ0FBQyxXQUFXLENBQUMsS0FBSyxFQUFFLENBQUM7SUFDMUIsS0FBSyxDQUFDLE9BQU8sQ0FBQyxLQUFLLEVBQUUsQ0FBQztJQUN0QixLQUFLLENBQUMsV0FBVyxDQUFDLEtBQUssRUFBRSxDQUFDO0lBQzFCLEtBQUssQ0FBQyxLQUFLLENBQUMsS0FBSyxFQUFFLENBQUM7SUFDcEIsS0FBSyxDQUFDLFVBQVUsQ0FBQyxLQUFLLEVBQUUsQ0FBQztJQUN6QixLQUFLLENBQUMsUUFBUSxDQUFDLEtBQUssRUFBRSxDQUFDO0lBQ3ZCLEtBQUssQ0FBQyxTQUFTLENBQUMsS0FBSyxFQUFFLENBQUM7SUFDeEIsS0FBSyxDQUFDLFVBQVUsQ0FBQyxLQUFLLEVBQUUsQ0FBQztJQUN6QixLQUFLLENBQUMsVUFBVSxHQUFHLE1BQUEsUUFBUSxDQUFDLElBQUksQ0FBQyxDQUFDLENBQUMsMENBQUUsRUFBRSxDQUFDO0lBQ3hDLG1CQUFtQixHQUFHLElBQUksQ0FBQztJQUMzQixLQUFLLE1BQU0sSUFBSSxJQUFJLE9BQU8sQ0FBQyxRQUFRLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQztRQUN4QyxNQUFNLE1BQU0sR0FBRyxJQUFBLDBCQUFrQixFQUFDLElBQUksQ0FBQyxDQUFDO1FBQ3hDLEtBQUssQ0FBQyxnQkFBZ0IsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsRUFBRSxNQUFNLENBQUMsQ0FBQztRQUM1QyxLQUFLLENBQUMsS0FBSyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxFQUFFLElBQUksQ0FBQyxJQUFJLENBQUMsQ0FBQztRQUNwQyxLQUFLLENBQUMsUUFBUSxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxFQUFFLEVBQUUsTUFBTSxFQUFFLElBQUksRUFBRSxJQUFJLENBQUMsSUFBSSxFQUFFLENBQUMsQ0FBQztRQUN6RCxLQUFLLENBQUMsS0FBSyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxFQUFFLElBQUksQ0FBQyxJQUFJLENBQUMsQ0FBQztRQUNwQyxJQUFJLElBQUEsb0NBQXNCLEVBQUMsSUFBSSxDQUFDLGdCQUFnQixDQUFDO1lBQUUsS0FBSyxDQUFDLGlCQUFpQixDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxFQUFFLElBQUksQ0FBQyxnQkFBaUIsQ0FBQyxDQUFDO0lBQ3BILENBQUM7SUFDRCxLQUFLLENBQUMsT0FBTyxHQUFHLElBQUEsMkJBQW1CLEVBQUMsUUFBUSxDQUFDLElBQUksQ0FBQyxDQUFDO0lBQ25ELEtBQUssTUFBTSxRQUFRLElBQUksTUFBQSxRQUFRLENBQUMsYUFBYSxtQ0FBSSxFQUFFLEVBQUUsQ0FBQztRQUNsRCxNQUFNLElBQUksR0FBRyxRQUFRLENBQUMsUUFBUSxDQUFDLEVBQUUsRUFBRSxRQUFRLENBQUMsSUFBSSxDQUFDLENBQUM7UUFDbEQsSUFBSSxDQUFDLElBQUksRUFBRSxDQUFDO1lBQ1IsU0FBUztRQUNiLENBQUM7UUFDRCxNQUFNLFVBQVUsR0FBRyxJQUFBLDRCQUFnQixFQUFDLFFBQVEsQ0FBQyxJQUFJLENBQUMsQ0FBQztRQUNuRCxJQUFJLFVBQVUsSUFBSSxVQUFVLEtBQUssSUFBSSxDQUFDLElBQUksRUFBRSxDQUFDO1lBQ3pDLEtBQUssQ0FBQyxLQUFLLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLEVBQUUsVUFBVSxDQUFDLENBQUM7WUFDckMsS0FBSyxDQUFDLFVBQVUsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDO1FBQ2xDLENBQUM7UUFDRCxJQUFJLFFBQVEsQ0FBQyxRQUFRLEtBQUssSUFBSSxFQUFFLENBQUM7WUFDN0IsTUFBTSxVQUFVLEdBQUcsSUFBQSxvQ0FBc0IsRUFBQyxRQUFRLENBQUMsZ0JBQWdCLENBQUMsQ0FBQztZQUNyRSxJQUFJLFVBQVU7Z0JBQUUsS0FBSyxDQUFDLGlCQUFpQixDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxFQUFFLFVBQVUsQ0FBQyxHQUFHLENBQUMsQ0FBQztZQUNyRSxLQUFLLENBQUMsS0FBSyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxFQUFFLFVBQVUsSUFBSSxRQUFRLENBQUMsTUFBTSxLQUFLLFVBQVUsQ0FBQyxDQUFDLENBQUMsWUFBWTtnQkFDaEYsQ0FBQyxDQUFDLFFBQVEsQ0FBQyxNQUFNLEtBQUssT0FBTyxDQUFDLENBQUMsQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDLENBQUMsQ0FBQyxRQUFRLENBQUMsSUFBSSxDQUFDLENBQUM7WUFDL0QsS0FBSyxDQUFDLGdCQUFnQixDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxFQUFFLFVBQVUsQ0FBQyxJQUFJLEVBQUUsUUFBUSxDQUFDLE1BQU0sRUFBRSxRQUFRLENBQUMsSUFBSSxLQUFLLFlBQVksSUFBSSxPQUFPLENBQUMsVUFBVSxDQUFDLENBQUMsQ0FBQyxDQUFDO1lBQzlILElBQUksUUFBUSxDQUFDLE1BQU0sS0FBSyxRQUFRO2dCQUFFLEtBQUssQ0FBQyxXQUFXLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLEVBQUUsUUFBUSxDQUFDLElBQUksS0FBSyxRQUFRLENBQUMsQ0FBQyxDQUFDLFFBQVEsQ0FBQyxDQUFDLENBQUMsUUFBUSxDQUFDLENBQUM7WUFDbkgsSUFBSSxJQUFJLENBQUMsY0FBYyxFQUFFLENBQUM7Z0JBQ3RCLEtBQUssQ0FBQyxPQUFPLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsQ0FBQztZQUMvQixDQUFDO2lCQUFNLENBQUM7Z0JBQ0osS0FBSyxDQUFDLE9BQU8sQ0FBQyxNQUFNLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDO1lBQ2xDLENBQUM7WUFDRCxLQUFLLENBQUMsV0FBVyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLENBQUM7UUFDbkMsQ0FBQztJQUNMLENBQUM7SUFDRCxnQkFBZ0IsRUFBRSxDQUFDO0lBQ25CLElBQUksRUFBRSxDQUFDLGdCQUFnQixDQUFjLGVBQWUsQ0FBQyxDQUFDLE9BQU8sQ0FBQyxDQUFDLE1BQU0sRUFBRSxFQUFFO1FBQ3JFLE1BQU0sQ0FBQyxTQUFTLENBQUMsTUFBTSxDQUNuQixRQUFRLEVBQ1IsS0FBSyxDQUFDLFdBQVcsQ0FBQyxJQUFJLEtBQUssQ0FBQyxJQUFJLE1BQU0sQ0FBQyxPQUFPLENBQUMsTUFBTSxLQUFLLE9BQU8sQ0FDcEUsQ0FBQztJQUNOLENBQUMsQ0FBQyxDQUFDO0lBQ0gsT0FBTyxDQUFDLFlBQVksQ0FBQyxDQUFDLFdBQVcsR0FBRyxRQUFRLENBQUMsUUFBUSxDQUFDO0lBQ3RELE9BQU8sQ0FBbUIsYUFBYSxDQUFDLENBQUMsS0FBSyxHQUFHLFFBQVEsQ0FBQyxTQUFTLENBQUM7SUFDcEUsT0FBTyxDQUFDLFlBQVksQ0FBQyxDQUFDLFdBQVcsR0FBRyxRQUFRLENBQUMsS0FBSyxDQUFDLE1BQU07UUFDckQsQ0FBQyxDQUFDLE9BQU8sUUFBUSxDQUFDLEtBQUssQ0FBQyxJQUFJLENBQUMsR0FBRyxDQUFDLEVBQUU7UUFDbkMsQ0FBQyxDQUFDLGFBQWEsQ0FBQztJQUNwQixhQUFhLEVBQUUsQ0FBQztJQUNoQixVQUFVLENBQUMsSUFBSSxDQUFDLENBQUM7SUFDakIsYUFBYSxFQUFFLENBQUM7SUFDaEIsSUFBSSxRQUFRO1FBQUUsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLGFBQWEsRUFBRSxDQUFDO0FBQzVDLENBQUM7QUFFRCxTQUFTLGFBQWEsQ0FBQyxRQUF3Qjs7SUFDM0MsS0FBSyxDQUFDLFFBQVEsR0FBRyxFQUFFLEdBQUcsUUFBUSxFQUFFLE9BQU8sRUFBRSxFQUFFLEdBQUcsUUFBUSxDQUFDLE9BQU8sRUFBRSxFQUFFLGtCQUFrQixFQUFFLFFBQVEsQ0FBQyxrQkFBa0IsS0FBSyxLQUFLLEVBQUUsQ0FBQztJQUM5SCxPQUFPLENBQW1CLGFBQWEsQ0FBQyxDQUFDLEtBQUssR0FBRyxRQUFRLENBQUMsU0FBUyxDQUFDO0lBQ3BFLE9BQU8sQ0FBbUIsZUFBZSxDQUFDLENBQUMsS0FBSyxHQUFHLFFBQVEsQ0FBQyxXQUFXLENBQUM7SUFDeEUsT0FBTyxDQUFtQixnQkFBZ0IsQ0FBQyxDQUFDLEtBQUssR0FBRyxRQUFRLENBQUMsWUFBWSxDQUFDO0lBQzFFLE1BQU0sb0JBQW9CLEdBQUcsQ0FBQSxNQUFBLFFBQVEsQ0FBQyxvQkFBb0IsMENBQUUsTUFBTTtRQUM5RCxDQUFDLENBQUMsUUFBUSxDQUFDLG9CQUFvQjtRQUMvQixDQUFDLENBQUMsUUFBUSxDQUFDLG1CQUFtQjtZQUMxQixDQUFDLENBQUMsQ0FBQyxRQUFRLENBQUMsbUJBQW1CLENBQUM7WUFDaEMsQ0FBQyxDQUFDLEVBQUUsQ0FBQztJQUNiLEtBQUssSUFBSSxLQUFLLEdBQUcsQ0FBQyxFQUFFLEtBQUssR0FBRyxDQUFDLEVBQUUsS0FBSyxJQUFJLENBQUMsRUFBRSxDQUFDO1FBQ3hDLE1BQU0sS0FBSyxHQUFHLE9BQU8sQ0FBbUIsMEJBQTBCLEtBQUssRUFBRSxDQUFDLENBQUM7UUFDM0UsS0FBSyxDQUFDLEtBQUssR0FBRyxNQUFBLG9CQUFvQixDQUFDLEtBQUssQ0FBQyxtQ0FBSSxFQUFFLENBQUM7UUFDaEQsS0FBSyxDQUFDLEtBQUssR0FBRyxNQUFBLG9CQUFvQixDQUFDLEtBQUssQ0FBQyxtQ0FBSSxFQUFFLENBQUM7SUFDcEQsQ0FBQztJQUNELE9BQU8sQ0FBbUIsUUFBUSxDQUFDLENBQUMsS0FBSyxHQUFHLE1BQU0sQ0FBQyxRQUFRLENBQUMsS0FBSyxDQUFDLENBQUM7SUFDbkUsT0FBTyxDQUFtQixrQkFBa0IsQ0FBQyxDQUFDLE9BQU8sR0FBRyxRQUFRLENBQUMsY0FBYyxDQUFDO0lBQ2hGLE9BQU8sQ0FBbUIsaUJBQWlCLENBQUMsQ0FBQyxPQUFPLEdBQUcsUUFBUSxDQUFDLGFBQWEsQ0FBQztJQUM5RSxPQUFPLENBQW1CLFlBQVksQ0FBQyxDQUFDLE9BQU8sR0FBRyxRQUFRLENBQUMsUUFBUSxDQUFDO0lBQ3BFLE9BQU8sQ0FBbUIsdUJBQXVCLENBQUMsQ0FBQyxPQUFPLEdBQUcsS0FBSyxDQUFDLFFBQVEsQ0FBQyxrQkFBa0IsQ0FBQztJQUMvRixnQkFBZ0IsRUFBRSxDQUFDO0lBQ25CLGFBQWEsRUFBRSxDQUFDO0lBQ2hCLFFBQVEsYUFBUixRQUFRLHVCQUFSLFFBQVEsQ0FBRSxNQUFNLEVBQUUsQ0FBQztBQUN2QixDQUFDO0FBRUQsU0FBUyxZQUFZLENBQUMsU0FBUyxHQUFHLElBQUk7SUFDbEMsTUFBTSxPQUFPLEdBQTJCLEVBQUUsR0FBRyxLQUFLLENBQUMsUUFBUSxDQUFDLE9BQU8sRUFBRSxDQUFDO0lBQ3RFLElBQUksRUFBRSxDQUFDLGdCQUFnQixDQUFvQixvQkFBb0IsQ0FBQyxDQUFDLE9BQU8sQ0FBQyxDQUFDLE1BQU0sRUFBRSxFQUFFOztRQUNoRixNQUFNLE1BQU0sR0FBRyxNQUFBLE1BQU0sQ0FBQyxPQUFPLENBQUMsVUFBVSwwQ0FBRSxJQUFJLEVBQUUsQ0FBQztRQUNqRCxJQUFJLE1BQU0sSUFBSSxNQUFNLENBQUMsS0FBSyxFQUFFLENBQUM7WUFDekIsT0FBTyxDQUFDLE1BQU0sQ0FBQyxHQUFHLE1BQU0sQ0FBQyxLQUFLLENBQUM7UUFDbkMsQ0FBQztJQUNMLENBQUMsQ0FBQyxDQUFDO0lBQ0gsTUFBTSxLQUFLLEdBQUcsTUFBTSxDQUFDLE9BQU8sQ0FBbUIsUUFBUSxDQUFDLENBQUMsS0FBSyxDQUFDLENBQUM7SUFDaEUsSUFBSSxDQUFDLE1BQU0sQ0FBQyxRQUFRLENBQUMsS0FBSyxDQUFDLElBQUksS0FBSyxHQUFHLElBQUksSUFBSSxLQUFLLEdBQUcsQ0FBQyxFQUFFLENBQUM7UUFDdkQsSUFBSSxTQUFTLEVBQUUsQ0FBQztZQUNaLFNBQVMsQ0FBQyxzQkFBc0IsRUFBRSxJQUFJLENBQUMsQ0FBQztRQUM1QyxDQUFDO1FBQ0QsT0FBTyxJQUFJLENBQUM7SUFDaEIsQ0FBQztJQUNELE1BQU0sV0FBVyxHQUFHLE9BQU8sQ0FBbUIsZUFBZSxDQUFDLENBQUMsS0FBSyxDQUFDLElBQUksRUFBRSxDQUFDO0lBQzVFLElBQUksQ0FBQyxXQUFXLEVBQUUsQ0FBQztRQUNmLElBQUksU0FBUyxFQUFFLENBQUM7WUFDWixTQUFTLENBQUMsd0JBQXdCLEVBQUUsSUFBSSxDQUFDLENBQUM7UUFDOUMsQ0FBQztRQUNELE9BQU8sSUFBSSxDQUFDO0lBQ2hCLENBQUM7SUFDRCxNQUFNLFlBQVksR0FBRyxPQUFPLENBQW1CLGdCQUFnQixDQUFDLENBQUMsS0FBSyxDQUFDLElBQUksRUFBRSxDQUFDO0lBQzlFLElBQUksQ0FBQyxZQUFZLEVBQUUsQ0FBQztRQUNoQixJQUFJLFNBQVMsRUFBRSxDQUFDO1lBQ1osU0FBUyxDQUFDLGFBQWEsRUFBRSxJQUFJLENBQUMsQ0FBQztRQUNuQyxDQUFDO1FBQ0QsT0FBTyxJQUFJLENBQUM7SUFDaEIsQ0FBQztJQUNELE9BQU87UUFDSCxTQUFTLEVBQUUsT0FBTyxDQUFtQixhQUFhLENBQUMsQ0FBQyxLQUFLLENBQUMsSUFBSSxFQUFFO1FBQ2hFLFdBQVc7UUFDWCxZQUFZO1FBQ1osb0JBQW9CLEVBQUUsS0FBSyxDQUFDLElBQUksQ0FBQyxFQUFFLE1BQU0sRUFBRSxDQUFDLEVBQUUsRUFBRSxDQUFDLENBQUMsRUFBRSxLQUFLLEVBQUUsRUFBRSxDQUN6RCxPQUFPLENBQW1CLDBCQUEwQixLQUFLLEVBQUUsQ0FBQyxDQUFDLEtBQUssQ0FBQyxJQUFJLEVBQUUsQ0FDNUU7UUFDRCxtQkFBbUIsRUFBRSxPQUFPLENBQW1CLDBCQUEwQixDQUFDLENBQUMsS0FBSyxDQUFDLElBQUksRUFBRTtRQUN2RixLQUFLO1FBQ0wsY0FBYyxFQUFFLE9BQU8sQ0FBbUIsa0JBQWtCLENBQUMsQ0FBQyxPQUFPO1FBQ3JFLGFBQWEsRUFBRSxPQUFPLENBQW1CLGlCQUFpQixDQUFDLENBQUMsT0FBTztRQUNuRSxRQUFRLEVBQUUsT0FBTyxDQUFtQixZQUFZLENBQUMsQ0FBQyxPQUFPO1FBQ3pELGtCQUFrQixFQUFFLE9BQU8sQ0FBbUIsdUJBQXVCLENBQUMsQ0FBQyxPQUFPO1FBQzlFLE9BQU87S0FDVixDQUFDO0FBQ04sQ0FBQztBQUVELEtBQUssVUFBVSxvQkFBb0IsQ0FBQyxRQUF3QjtJQUN4RCxLQUFLLENBQUMsUUFBUSxHQUFHLEVBQUUsR0FBRyxRQUFRLEVBQUUsT0FBTyxFQUFFLEVBQUUsR0FBRyxRQUFRLENBQUMsT0FBTyxFQUFFLEVBQUUsQ0FBQztJQUNuRSxNQUFNLE9BQU8sQ0FBQyxlQUFlLEVBQUUsS0FBSyxDQUFDLFFBQVEsQ0FBQyxDQUFDO0FBQ25ELENBQUM7QUFFRCxTQUFTLE9BQU8sQ0FBQyxLQUFjO0lBQzNCLEtBQUssR0FBRyxLQUFLLElBQUksT0FBTyxDQUFDLFFBQVEsYUFBUixRQUFRLHVCQUFSLFFBQVEsQ0FBRSxPQUFPLENBQUMsQ0FBQztJQUM1QyxLQUFLLENBQUMsSUFBSSxHQUFHLEtBQUssQ0FBQztJQUNuQixnRkFBZ0Y7SUFDaEYsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLE1BQU0sRUFBRSxDQUFDO0lBQ25CLE9BQU8sQ0FBb0IsaUJBQWlCLENBQUMsQ0FBQyxRQUFRLEdBQUcsS0FBSyxDQUFDO0lBQy9ELE9BQU8sQ0FBb0IsYUFBYSxDQUFDLENBQUMsUUFBUSxHQUFHLEtBQUssQ0FBQztJQUMzRCxPQUFPLENBQW9CLG9CQUFvQixDQUFDLENBQUMsUUFBUSxHQUFHLEtBQUssQ0FBQztJQUNsRSxPQUFPLENBQW9CLHFCQUFxQixDQUFDLENBQUMsUUFBUSxHQUFHLEtBQUssQ0FBQztJQUNuRSxPQUFPLENBQW9CLG1CQUFtQixDQUFDLENBQUMsUUFBUSxHQUFHLEtBQUssQ0FBQztJQUNqRSxPQUFPLENBQW9CLG9CQUFvQixDQUFDLENBQUMsUUFBUSxHQUFHLEtBQUs7V0FDMUQsT0FBTyxDQUFvQixpQkFBaUIsQ0FBQyxDQUFDLEtBQUssS0FBSyxFQUFFLENBQUM7SUFDbEUsT0FBTyxDQUFvQixpQkFBaUIsQ0FBQyxDQUFDLFFBQVEsR0FBRyxLQUFLLElBQUksQ0FBQyxrQkFBa0IsQ0FBQztJQUN0RixPQUFPLENBQW9CLGtCQUFrQixDQUFDLENBQUMsUUFBUSxHQUFHLEtBQUssSUFBSSxDQUFDLHFCQUFxQixDQUFDO0lBQzFGLEtBQUssSUFBSSxLQUFLLEdBQUcsQ0FBQyxFQUFFLEtBQUssR0FBRyxDQUFDLEVBQUUsS0FBSyxJQUFJLENBQUMsRUFBRSxDQUFDO1FBQ3hDLE9BQU8sQ0FBb0IsK0JBQStCLEtBQUssRUFBRSxDQUFDLENBQUMsUUFBUSxHQUFHLEtBQUssQ0FBQztRQUNwRixPQUFPLENBQW9CLGdDQUFnQyxLQUFLLEVBQUUsQ0FBQyxDQUFDLFFBQVEsR0FBRyxLQUFLLENBQUM7SUFDekYsQ0FBQztJQUNELE9BQU8sQ0FBb0IsZ0JBQWdCLENBQUMsQ0FBQyxRQUFRLEdBQUcsS0FBSztXQUN0RCxDQUFDLEtBQUssQ0FBQyxRQUFRO1dBQ2YsQ0FBQyxLQUFLLENBQUMsaUJBQWlCLENBQUM7SUFDaEMsT0FBTyxDQUFDLGdCQUFnQixDQUFDLENBQUMsU0FBUyxDQUFDLE1BQU0sQ0FBQyxXQUFXLEVBQUUsQ0FBQyxLQUFLLENBQUMsQ0FBQztJQUNoRSxRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsTUFBTSxFQUFFLENBQUM7SUFDbkIsSUFBSSxFQUFFLENBQUMsZ0JBQWdCLENBQ25CLDZFQUE2RSxDQUNoRixDQUFDLE9BQU8sQ0FBQyxDQUFDLE9BQU8sRUFBRSxFQUFFLEdBQUcsT0FBTyxDQUFDLFFBQVEsR0FBRyxLQUFLLENBQUMsQ0FBQyxDQUFDLENBQUMsQ0FBQztBQUMxRCxDQUFDO0FBRUQsU0FBUyxvQkFBb0I7SUFDekIscUJBQXFCLEdBQUcsU0FBUyxDQUFDO0lBQ2xDLGtCQUFrQixHQUFHLFNBQVMsQ0FBQztJQUMvQixPQUFPLENBQW9CLGlCQUFpQixDQUFDLENBQUMsUUFBUSxHQUFHLElBQUksQ0FBQztJQUM5RCxPQUFPLENBQW9CLGtCQUFrQixDQUFDLENBQUMsUUFBUSxHQUFHLElBQUksQ0FBQztBQUNuRSxDQUFDO0FBRUQsU0FBUyxlQUFlO0lBQ3BCLE1BQU0sTUFBTSxHQUFHLE9BQU8sQ0FBbUIsYUFBYSxDQUFDLENBQUMsS0FBSyxDQUFDLElBQUksRUFBRSxDQUFDO0lBQ3JFLElBQUksQ0FBQyxNQUFNLEVBQUUsQ0FBQztRQUNWLFNBQVMsQ0FBQyxvQkFBb0IsRUFBRSxJQUFJLENBQUMsQ0FBQztRQUN0QyxPQUFPLElBQUksQ0FBQztJQUNoQixDQUFDO0lBQ0QsT0FBTyxNQUFNLENBQUM7QUFDbEIsQ0FBQztBQUVELFNBQVMsc0JBQXNCLENBQUMsT0FBNEI7SUFDeEQscUJBQXFCLEdBQUcsT0FBTyxDQUFDLFlBQVksQ0FBQztJQUM3QyxrQkFBa0IsR0FBRyxPQUFPLENBQUMsU0FBUyxDQUFDO0lBQ3ZDLE1BQU0sS0FBSyxHQUFHO1FBQ1YsTUFBTSxPQUFPLENBQUMsUUFBUSxFQUFFO1FBQ3hCLFVBQVUsT0FBTyxDQUFDLFVBQVUsRUFBRTtRQUM5QixXQUFXLE9BQU8sQ0FBQyxTQUFTLFlBQVksT0FBTyxDQUFDLFlBQVksYUFBYSxPQUFPLENBQUMsZ0JBQWdCLEVBQUU7UUFDbkcsT0FBTyxPQUFPLENBQUMsSUFBSSxDQUFDLEtBQUssQ0FBQyxNQUFNLGlCQUFpQixPQUFPLENBQUMsSUFBSSxDQUFDLGFBQWEsQ0FBQyxNQUFNLFlBQVksT0FBTyxDQUFDLElBQUksQ0FBQyxTQUFTLENBQUMsTUFBTSxJQUFJO1FBQy9ILE1BQU0sT0FBTyxDQUFDLElBQUksQ0FBQyxTQUFTLENBQUMsTUFBTSxZQUFZLE9BQU8sQ0FBQyxJQUFJLENBQUMsV0FBVyxDQUFDLE1BQU0sYUFBYSxPQUFPLENBQUMsSUFBSSxDQUFDLGlCQUFpQixDQUFDLE1BQU0sSUFBSTtRQUNwSSxPQUFPLENBQUMsWUFBWTtZQUNoQixDQUFDLENBQUMsT0FBTyxDQUFDLFlBQVksQ0FBQyxDQUFDLENBQUMsZ0RBQWdELENBQUMsQ0FBQyxDQUFDLG1DQUFtQztZQUMvRyxDQUFDLENBQUMsT0FBTyxDQUFDLFFBQVEsQ0FBQyxNQUFNLENBQUMsQ0FBQyxDQUFDLE1BQU0sT0FBTyxDQUFDLFFBQVEsQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDLENBQUMsb0JBQW9CO0tBQzdGLENBQUM7SUFDRixPQUFPLENBQUMsb0JBQW9CLENBQUMsQ0FBQyxXQUFXLEdBQUcsS0FBSyxDQUFDLElBQUksQ0FBQyxJQUFJLENBQUMsQ0FBQztJQUM3RCxPQUFPLENBQW9CLGlCQUFpQixDQUFDLENBQUMsUUFBUSxHQUFHLENBQUMsa0JBQWtCLENBQUM7SUFDN0UsT0FBTyxDQUFvQixrQkFBa0IsQ0FBQyxDQUFDLFFBQVEsR0FBRyxDQUFDLHFCQUFxQixDQUFDO0FBQ3JGLENBQUM7QUFFRCxTQUFTLGdCQUFnQjtJQUNyQixJQUFJLENBQUMsS0FBSyxDQUFDLGlCQUFpQixFQUFFLENBQUM7UUFDM0IsT0FBTyxDQUFDLGNBQWMsQ0FBQyxDQUFDLFdBQVcsR0FBRyxrQ0FBa0MsQ0FBQztRQUN6RSxPQUFPO0lBQ1gsQ0FBQztJQUNELE9BQU8sQ0FBQyxjQUFjLENBQUMsQ0FBQyxXQUFXLEdBQUcseUNBQXlDLENBQUM7QUFDcEYsQ0FBQztBQUVELFNBQVMsaUJBQWlCO0lBQ3RCLE1BQU0sTUFBTSxHQUFHLE9BQU8sQ0FBb0IsZ0JBQWdCLENBQUMsQ0FBQztJQUM1RCxNQUFNLENBQUMsU0FBUyxDQUFDLE1BQU0sQ0FBQyxZQUFZLEVBQUUsWUFBWSxFQUFFLFVBQVUsQ0FBQyxDQUFDO0lBQ2hFLE1BQU0sQ0FBQyxlQUFlLENBQUMsV0FBVyxDQUFDLENBQUM7SUFDcEMsTUFBTSxDQUFDLEtBQUssR0FBRyxlQUFlLENBQUM7SUFDL0IsT0FBTyxDQUFDLHNCQUFzQixDQUFDLENBQUMsV0FBVyxHQUFHLE1BQU0sQ0FBQztJQUNyRCxPQUFPLENBQUMsd0JBQXdCLENBQUMsQ0FBQyxXQUFXLEdBQUcsR0FBRyxDQUFDO0lBQ25ELE9BQU8sQ0FBQyx5QkFBeUIsQ0FBaUIsQ0FBQyxLQUFLLENBQUMsS0FBSyxHQUFHLElBQUksQ0FBQztBQUMzRSxDQUFDO0FBRUQsU0FBUyxjQUFjLENBQUMsS0FBb0I7SUFDeEMsTUFBTSxLQUFLLEdBQUcsSUFBSSxDQUFDLEdBQUcsQ0FBQyxDQUFDLEVBQUUsSUFBSSxDQUFDLEdBQUcsQ0FBQyxDQUFDLEVBQUUsS0FBSyxDQUFDLEtBQUssQ0FBQyxDQUFDLENBQUM7SUFDcEQsSUFBSSxLQUFLLENBQUMsS0FBSyxLQUFLLFFBQVEsRUFBRSxDQUFDO1FBQzNCLE9BQU8sSUFBSSxHQUFHLEtBQUssR0FBRyxJQUFJLENBQUM7SUFDL0IsQ0FBQztJQUNELElBQUksS0FBSyxDQUFDLEtBQUssS0FBSyxPQUFPLEVBQUUsQ0FBQztRQUMxQixPQUFPLEdBQUcsR0FBRyxLQUFLLEdBQUcsSUFBSSxDQUFDO0lBQzlCLENBQUM7SUFDRCxPQUFPLEtBQUssQ0FBQyxLQUFLLEtBQUssTUFBTSxDQUFDLENBQUMsQ0FBQyxDQUFDLENBQUMsQ0FBQyxDQUFDLENBQUMsQ0FBQztBQUMxQyxDQUFDO0FBRUQsU0FBUyxjQUFjLENBQUMsS0FBb0I7O0lBQ3hDLElBQUksS0FBSyxDQUFDLEtBQUssSUFBSSxVQUFVLENBQUMsTUFBTSxFQUFFLENBQUM7UUFDbkMsYUFBYSxHQUFHLEtBQUssQ0FBQyxLQUFLLENBQUM7UUFDNUIsTUFBTSxVQUFVLEdBQUcsS0FBSyxDQUFDLEtBQUssQ0FBQyxLQUFLLENBQUMsSUFBSSxDQUFDLENBQUMsSUFBSSxFQUFFLEVBQUUsQ0FBQyxJQUFJLENBQUMsRUFBRSxLQUFLLEtBQUssQ0FBQyxLQUFNLENBQUMsTUFBTSxDQUFDLENBQUM7UUFDckYsTUFBTSxPQUFPLEdBQUcsQ0FBQSxVQUFVLGFBQVYsVUFBVSx1QkFBVixVQUFVLENBQUUsTUFBTSxNQUFLLFNBQVMsQ0FBQyxDQUFDLENBQUMsY0FBYyxDQUFDLEtBQUssQ0FBQyxDQUFDLENBQUMsQ0FBQyxDQUFDLENBQUM7UUFDN0UsS0FBSyxHQUFHO1lBQ0osR0FBRyxLQUFLO1lBQ1IsS0FBSyxFQUFFLElBQUksQ0FBQyxHQUFHLENBQUMsQ0FBQyxFQUFFLENBQUMsS0FBSyxDQUFDLEtBQUssQ0FBQyxTQUFTLEdBQUcsT0FBTyxDQUFDLEdBQUcsSUFBSSxDQUFDLEdBQUcsQ0FBQyxDQUFDLEVBQUUsS0FBSyxDQUFDLEtBQUssQ0FBQyxLQUFLLENBQUMsQ0FBQztZQUN0RixPQUFPLEVBQUUsR0FBRyxLQUFLLENBQUMsS0FBSyxDQUFDLEtBQUssTUFBTSxLQUFLLENBQUMsS0FBSyxDQUFDLEtBQUssTUFBTSxLQUFLLENBQUMsS0FBSyxDQUFDLElBQUksTUFBTSxLQUFLLENBQUMsT0FBTyxFQUFFO1NBQ2xHLENBQUM7UUFDRixrQkFBa0IsRUFBRSxDQUFDO0lBQ3pCLENBQUM7SUFDRCxJQUFJLENBQUMsT0FBTyxFQUFFLFFBQVEsRUFBRSxPQUFPLENBQUMsQ0FBQyxRQUFRLENBQUMsS0FBSyxDQUFDLEtBQUssQ0FBQztRQUFFLE9BQU8sQ0FBQyxJQUFJLENBQUMsQ0FBQztJQUN0RSxRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsUUFBUSxDQUFDLEtBQUssQ0FBQyxDQUFDO0lBQzFCLE1BQU0sTUFBTSxHQUFHLE9BQU8sQ0FBQyxrQkFBa0IsQ0FBQyxDQUFDO0lBQzNDLE1BQU0sSUFBSSxHQUFHLENBQUMsT0FBTyxFQUFFLFFBQVEsRUFBRSxPQUFPLENBQUMsQ0FBQyxRQUFRLENBQUMsS0FBSyxDQUFDLEtBQUssQ0FBQyxDQUFDO0lBQ2hFLE1BQU0sQ0FBQyxTQUFTLENBQUMsTUFBTSxDQUFDLFNBQVMsRUFBRSxJQUFJLENBQUMsQ0FBQztJQUN6QyxNQUFNLENBQUMsU0FBUyxDQUFDLE1BQU0sQ0FBQyxVQUFVLEVBQUUsS0FBSyxDQUFDLEtBQUssS0FBSyxPQUFPLENBQUMsQ0FBQztJQUM3RCxPQUFPLENBQUMsaUJBQWlCLENBQUMsQ0FBQyxXQUFXLEdBQUcsS0FBSyxDQUFDLE9BQU8sQ0FBQztJQUN2RCxNQUFNLEtBQUssR0FBRyxJQUFJLENBQUMsR0FBRyxDQUFDLENBQUMsRUFBRSxJQUFJLENBQUMsR0FBRyxDQUFDLENBQUMsRUFBRSxLQUFLLENBQUMsS0FBSyxDQUFDLENBQUMsQ0FBQztJQUNwRCxPQUFPLENBQUMsbUJBQW1CLENBQUMsQ0FBQyxXQUFXLEdBQUcsR0FBRyxJQUFJLENBQUMsS0FBSyxDQUFDLEtBQUssR0FBRyxHQUFHLENBQUMsR0FBRyxDQUFDO0lBQ3hFLE9BQU8sQ0FBQyxlQUFlLENBQWlCLENBQUMsS0FBSyxDQUFDLEtBQUssR0FBRyxHQUFHLEtBQUssR0FBRyxHQUFHLEdBQUcsQ0FBQztJQUMxRSxNQUFNLE1BQU0sR0FBRyxPQUFPLENBQW9CLGdCQUFnQixDQUFDLENBQUM7SUFDNUQsTUFBTSxTQUFTLEdBQUcsS0FBSyxDQUFDLEtBQUssS0FBSyxRQUFRLElBQUksS0FBSyxDQUFDLEtBQUssS0FBSyxPQUFPLENBQUM7SUFDdEUsSUFBSSxzQkFBc0IsRUFBRSxDQUFDO1FBQ3pCLFlBQVksQ0FBQyxzQkFBc0IsQ0FBQyxDQUFDO1FBQ3JDLHNCQUFzQixHQUFHLElBQUksQ0FBQztJQUNsQyxDQUFDO0lBQ0QsSUFBSSxTQUFTLEVBQUUsQ0FBQztRQUNaLE1BQU0sUUFBUSxHQUFHLEtBQUssQ0FBQyxLQUFLLENBQUMsQ0FBQyxDQUFDLEtBQUssQ0FBQyxDQUFDLENBQUMsY0FBYyxDQUFDLEtBQUssQ0FBQyxDQUFDO1FBQzdELE1BQU0sQ0FBQyxTQUFTLENBQUMsR0FBRyxDQUFDLFlBQVksQ0FBQyxDQUFDO1FBQ25DLE1BQU0sQ0FBQyxTQUFTLENBQUMsTUFBTSxDQUFDLFlBQVksRUFBRSxVQUFVLENBQUMsQ0FBQztRQUNsRCxNQUFNLENBQUMsWUFBWSxDQUFDLFdBQVcsRUFBRSxNQUFNLENBQUMsQ0FBQztRQUN6QyxNQUFNLENBQUMsS0FBSyxHQUFHLEtBQUssQ0FBQyxPQUFPLENBQUM7UUFDN0IsT0FBTyxDQUFDLHNCQUFzQixDQUFDLENBQUMsV0FBVyxHQUFHLEtBQUssQ0FBQyxLQUFLLEtBQUssUUFBUSxDQUFDLENBQUMsQ0FBQyxNQUFNLENBQUMsQ0FBQyxDQUFDLE1BQU0sQ0FBQztRQUN6RixPQUFPLENBQUMsd0JBQXdCLENBQUMsQ0FBQyxXQUFXLEdBQUcsR0FBRyxJQUFJLENBQUMsS0FBSyxDQUFDLFFBQVEsR0FBRyxHQUFHLENBQUMsR0FBRyxDQUFDO1FBQ2hGLE9BQU8sQ0FBQyx5QkFBeUIsQ0FBaUIsQ0FBQyxLQUFLLENBQUMsS0FBSyxHQUFHLEdBQUcsUUFBUSxHQUFHLEdBQUcsR0FBRyxDQUFDO0lBQzNGLENBQUM7U0FBTSxJQUFJLEtBQUssQ0FBQyxLQUFLLEtBQUssTUFBTSxFQUFFLENBQUM7UUFDaEMsTUFBTSxDQUFDLFNBQVMsQ0FBQyxNQUFNLENBQUMsWUFBWSxFQUFFLFVBQVUsQ0FBQyxDQUFDO1FBQ2xELE1BQU0sQ0FBQyxTQUFTLENBQUMsR0FBRyxDQUFDLFlBQVksQ0FBQyxDQUFDO1FBQ25DLE1BQU0sQ0FBQyxlQUFlLENBQUMsV0FBVyxDQUFDLENBQUM7UUFDcEMsT0FBTyxDQUFDLHNCQUFzQixDQUFDLENBQUMsV0FBVyxHQUFHLE1BQU0sQ0FBQztRQUNyRCxPQUFPLENBQUMsd0JBQXdCLENBQUMsQ0FBQyxXQUFXLEdBQUcsTUFBTSxDQUFDO1FBQ3RELE9BQU8sQ0FBQyx5QkFBeUIsQ0FBaUIsQ0FBQyxLQUFLLENBQUMsS0FBSyxHQUFHLE1BQU0sQ0FBQztRQUN6RSxzQkFBc0IsR0FBRyxVQUFVLENBQUMsaUJBQWlCLEVBQUUsSUFBSSxDQUFDLENBQUM7SUFDakUsQ0FBQztTQUFNLElBQUksS0FBSyxDQUFDLEtBQUssS0FBSyxPQUFPLElBQUksS0FBSyxDQUFDLEtBQUssS0FBSyxXQUFXLEVBQUUsQ0FBQztRQUNoRSxNQUFNLENBQUMsU0FBUyxDQUFDLE1BQU0sQ0FBQyxZQUFZLEVBQUUsWUFBWSxDQUFDLENBQUM7UUFDcEQsTUFBTSxDQUFDLFNBQVMsQ0FBQyxHQUFHLENBQUMsVUFBVSxDQUFDLENBQUM7UUFDakMsTUFBTSxDQUFDLGVBQWUsQ0FBQyxXQUFXLENBQUMsQ0FBQztRQUNwQyxPQUFPLENBQUMsc0JBQXNCLENBQUMsQ0FBQyxXQUFXLEdBQUcsS0FBSyxDQUFDLEtBQUssS0FBSyxXQUFXLENBQUMsQ0FBQyxDQUFDLEtBQUssQ0FBQyxDQUFDLENBQUMsTUFBTSxDQUFDO1FBQzNGLE9BQU8sQ0FBQyx3QkFBd0IsQ0FBQyxDQUFDLFdBQVcsR0FBRyxJQUFJLENBQUM7UUFDckQsc0JBQXNCLEdBQUcsVUFBVSxDQUFDLGlCQUFpQixFQUFFLElBQUksQ0FBQyxDQUFDO0lBQ2pFLENBQUM7SUFDRCxJQUFJLENBQUMsTUFBTSxFQUFFLE9BQU8sRUFBRSxXQUFXLEVBQUUsTUFBTSxDQUFDLENBQUMsUUFBUSxDQUFDLEtBQUssQ0FBQyxLQUFLLENBQUMsRUFBRSxDQUFDO1FBQy9ELE9BQU8sQ0FBQyxLQUFLLENBQUMsQ0FBQztJQUNuQixDQUFDO0lBQ0QsSUFBSSxLQUFLLENBQUMsS0FBSyxLQUFLLE1BQU0sSUFBSSxDQUFDLENBQUEsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLE9BQU8sQ0FBQSxJQUFJLG1CQUFtQixFQUFFLENBQUM7UUFDdEUsTUFBTSxNQUFNLEdBQUcsbUJBQW1CLENBQUM7UUFDbkMsbUJBQW1CLEdBQUcsSUFBSSxDQUFDO1FBQzNCLFFBQVEsYUFBUixRQUFRLHVCQUFSLFFBQVEsQ0FBRSxRQUFRLENBQUMsRUFBRSxNQUFNLEVBQUUsQ0FBQyxDQUFDO1FBQy9CLGlCQUFpQixhQUFqQixpQkFBaUIsdUJBQWpCLGlCQUFpQixDQUFFLElBQUksQ0FBQyxNQUFNLENBQUMsQ0FBQztJQUNwQyxDQUFDO0lBQ0QsSUFBSSxDQUFBLE1BQUEsS0FBSyxDQUFDLEtBQUssMENBQUUsTUFBTSxLQUFJLENBQUMsa0JBQWtCLElBQUksVUFBVSxDQUFDLE1BQU0sRUFBRSxDQUFDO1FBQ2xFLElBQUksa0JBQWtCO1lBQUUsWUFBWSxDQUFDLGtCQUFrQixDQUFDLENBQUM7UUFDekQsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLEdBQUcsRUFBRSxDQUFDO1FBQUMsT0FBTyxDQUFDLEtBQUssQ0FBQyxDQUFDO1FBQUMseUJBQXlCLENBQUMsS0FBSyxDQUFDLEtBQUssQ0FBQyxNQUFNLENBQUMsQ0FBQztJQUNuRixDQUFDO0FBQ0wsQ0FBQztBQUVELFNBQVMsV0FBVyxDQUFDLElBQWlCO0lBQ2xDLE9BQU8sSUFBSSxDQUFDLFFBQVEsQ0FBQyxPQUFPLENBQUMsQ0FBQyxLQUFLLEVBQUUsRUFBRSxDQUFDLENBQUMsS0FBSyxFQUFFLEdBQUcsV0FBVyxDQUFDLEtBQUssQ0FBQyxDQUFDLENBQUMsQ0FBQztBQUM1RSxDQUFDO0FBS0QsU0FBUyxpQkFBaUIsQ0FBQyxTQUEwQixLQUFLOztJQUN0RCxNQUFNLFVBQVUsR0FBRyxJQUFJLEdBQUcsQ0FBQyxDQUFDLEdBQUcsTUFBTSxDQUFDLGlCQUFpQixDQUFDLENBQUMsTUFBTSxDQUFDLENBQUMsQ0FBQyxFQUFFLEVBQUUsR0FBRyxDQUFDLEVBQUUsRUFBRSxDQUMxRSxNQUFNLENBQUMsS0FBSyxDQUFDLEdBQUcsQ0FBQyxFQUFFLENBQUMsS0FBSyxZQUFZLElBQUksT0FBTyxDQUFDLElBQUEsb0NBQXNCLEVBQUMsR0FBRyxDQUFDLENBQUMsQ0FBQyxDQUFDLENBQUM7SUFDcEYsT0FBTyxJQUFBLDhCQUFzQixFQUFDLE1BQUEsTUFBQSxNQUFNLENBQUMsUUFBUSwwQ0FBRSxJQUFJLG1DQUFJLEVBQUUsRUFBRSxNQUFNLENBQUMsZ0JBQWdCLEVBQUUsVUFBVSxFQUFFLE1BQU0sQ0FBQyxXQUFXLEVBQzlHLEtBQUssQ0FBQyxRQUFRLENBQUMsa0JBQWtCLEtBQUssS0FBSyxDQUFDLENBQUM7QUFDckQsQ0FBQztBQUVELFNBQVMsaUJBQWlCLENBQUMsTUFBdUI7O0lBQzlDLE9BQU8sT0FBTyxDQUFDLE1BQUEsTUFBQSxNQUFNLENBQUMsUUFBUSwwQ0FBRSxJQUFJLG1DQUFJLEVBQUUsQ0FBQyxDQUFDLElBQUksQ0FBQyxDQUFDLElBQUksRUFBRSxFQUFFLENBQUMsTUFBTSxDQUFDLEtBQUssQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxLQUFLLFlBQVk7V0FDOUYsTUFBTSxDQUFDLE9BQU8sQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxLQUFLLFVBQVUsSUFBSSxDQUFDLElBQUEsb0NBQXNCLEVBQUMsTUFBTSxDQUFDLGlCQUFpQixDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLENBQUMsQ0FBQyxDQUFDO0FBQ3pILENBQUM7QUFFRCxTQUFTLHlCQUF5Qjs7SUFDOUIsSUFBSSxVQUFVLENBQUMsTUFBTSxFQUFFLENBQUM7UUFDcEIsS0FBSyxNQUFNLEtBQUssSUFBSSxjQUFjLEVBQUUsRUFBRSxDQUFDO1lBQ25DLE1BQU0sTUFBTSxHQUFHLEtBQUssQ0FBQyxJQUFJLENBQUMsRUFBRSxLQUFLLGFBQWEsQ0FBQyxDQUFDLENBQUMsS0FBSyxDQUFDLENBQUMsQ0FBQyxNQUFBLEtBQUssQ0FBQyxNQUFNLG1DQUFJLGtCQUFrQixDQUFDLEtBQUssQ0FBQyxJQUFJLENBQUMsUUFBUSxDQUFDLENBQUM7WUFDakgsTUFBTSxPQUFPLEdBQUcsaUJBQWlCLENBQUMsTUFBTSxDQUFDLENBQUM7WUFDMUMsSUFBSSxPQUFPO2dCQUFFLE9BQU8sTUFBTSxTQUFTLENBQUMsS0FBSyxDQUFDLE1BQU0sTUFBQSxNQUFNLENBQUMsS0FBSyxDQUFDLEdBQUcsQ0FBQyxPQUFPLENBQUMsRUFBRSxDQUFDLG1DQUFJLE9BQU8sQ0FBQyxJQUFJLGlCQUFpQixDQUFDO1FBQ2xILENBQUM7SUFDTCxDQUFDO1NBQU0sQ0FBQztRQUNKLE1BQU0sT0FBTyxHQUFHLGlCQUFpQixDQUFDLEtBQUssQ0FBQyxDQUFDO1FBQ3pDLElBQUksT0FBTztZQUFFLE9BQU8sTUFBTSxpQkFBaUIsQ0FBQyxPQUFPLENBQUMsaUJBQWlCLENBQUM7SUFDMUUsQ0FBQztJQUNELE9BQU8sU0FBUyxDQUFDO0FBQ3JCLENBQUM7QUFFRCxTQUFTLFlBQVksQ0FBQyxJQUFpQixFQUFFLE1BQXVCLEVBQUUsU0FBa0I7O0lBQ2hGLE1BQU0sTUFBTSxHQUFHLE1BQUEsQ0FBQyxTQUFTLENBQUMsQ0FBQyxDQUFDLE1BQU0sQ0FBQyxPQUFPLENBQUMsQ0FBQyxDQUFDLE1BQU0sQ0FBQyxnQkFBZ0IsQ0FBQyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLG1DQUFJLElBQUEsMEJBQWtCLEVBQUMsSUFBSSxDQUFDLENBQUM7SUFDL0csTUFBTSxhQUFhLEdBQUcsTUFBQSxNQUFNLENBQUMsS0FBSyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLG1DQUFJLElBQUksQ0FBQyxJQUFJLENBQUM7SUFDN0QsTUFBTSxVQUFVLEdBQUcsYUFBYSxLQUFLLFlBQVksQ0FBQyxDQUFDLENBQUMsSUFBQSxvQ0FBc0IsRUFBQyxNQUFNLENBQUMsaUJBQWlCLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsQ0FBQyxDQUFDLENBQUMsQ0FBQyxTQUFTLENBQUM7SUFDOUgsTUFBTSxVQUFVLEdBQUcsTUFBTSxLQUFLLFVBQVUsSUFBSSxPQUFPLENBQUMsVUFBVSxDQUFDLENBQUM7SUFDaEUsTUFBTSxJQUFJLEdBQUcsTUFBTSxLQUFLLE9BQU8sQ0FBQyxDQUFDLENBQUMsTUFBTTtRQUNwQyxDQUFDLENBQUMsTUFBTSxLQUFLLFFBQVEsQ0FBQyxDQUFDLENBQUMsTUFBQSxNQUFNLENBQUMsV0FBVyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLG1DQUFJLENBQUMsYUFBYSxLQUFLLFFBQVEsQ0FBQyxDQUFDLENBQUMsUUFBUSxDQUFDLENBQUMsQ0FBQyxRQUFRLENBQUM7WUFDN0csQ0FBQyxDQUFDLGFBQWEsQ0FBQztJQUNwQixNQUFNLFVBQVUsR0FBRyxJQUFJLEtBQUssWUFBWSxJQUFJLENBQUMsVUFBVSxDQUFDLENBQUMsQ0FBQyxNQUFBLE1BQUEsTUFBTSxDQUFDLFFBQVEsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQywwQ0FBRSxJQUFJLG1DQUFJLElBQUksQ0FBQyxJQUFJLENBQUMsQ0FBQyxDQUFDLElBQUksQ0FBQztJQUNqSCxNQUFNLEtBQUssR0FBbUI7UUFDMUIsRUFBRSxFQUFFLElBQUksQ0FBQyxFQUFFLEVBQUUsTUFBTTtRQUNuQixJQUFJLEVBQUUsSUFBQSxtQ0FBa0IsRUFBQyxVQUFVLENBQUMsQ0FBQyxDQUFDLENBQUMsVUFBVSxDQUFDLENBQUMsQ0FBQyxNQUFNO1FBQzFELFNBQVMsRUFBRSxNQUFNLEtBQUssT0FBTyxJQUFJLENBQUMsVUFBVSxJQUFJLE1BQU0sQ0FBQyxPQUFPLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsRUFBRSxRQUFRLEVBQUUsTUFBTSxDQUFDLFdBQVcsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQztRQUN0SCxHQUFHLENBQUMsVUFBVSxDQUFDLENBQUMsQ0FBQyxFQUFFLGdCQUFnQixFQUFFLFVBQVUsQ0FBQyxHQUFHLEVBQUUsQ0FBQyxDQUFDLENBQUMsRUFBRSxDQUFDO1FBQzNELEdBQUcsQ0FBQyxNQUFNLENBQUMsVUFBVSxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLENBQUMsQ0FBQyxDQUFDLEVBQUUsSUFBSSxFQUFFLE1BQUEsTUFBTSxDQUFDLEtBQUssQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxtQ0FBSSxJQUFJLENBQUMsSUFBSSxFQUFFLENBQUMsQ0FBQyxDQUFDLEVBQUUsQ0FBQztLQUM5RixDQUFDO0lBQ0YsT0FBTyxJQUFBLDRDQUEyQixFQUFDLEtBQUssRUFBRSxVQUFVLENBQUMsQ0FBQyxDQUFDLEtBQUssQ0FBQyxDQUFDLENBQUMsSUFBSSxDQUFDLGNBQWMsQ0FBQyxDQUFDO0FBQ3hGLENBQUM7QUFFRCxTQUFTLGdCQUFnQjtJQUNyQixNQUFNLE9BQU8sR0FBRyxpQkFBaUIsRUFBRSxDQUFDO0lBQ3BDLEtBQUssQ0FBQyxPQUFPLEdBQUcsSUFBQSwyQkFBbUIsRUFBQyxPQUFPLENBQUMsSUFBSSxDQUFDLENBQUM7SUFDbEQsTUFBTSxTQUFTLEdBQUcsSUFBQSwrQkFBdUIsRUFDckMsT0FBTyxDQUFDLElBQUksRUFDWixPQUFPLENBQUMsZ0JBQWdCLEVBQ3hCLEtBQUssQ0FBQyxPQUFPLEVBQ2IsS0FBSyxDQUFDLFdBQVcsRUFDakIsS0FBSyxDQUFDLFVBQVUsRUFDaEIsS0FBSyxDQUFDLFFBQVEsQ0FBQyxrQkFBa0IsS0FBSyxLQUFLLENBQzlDLENBQUM7SUFDRixLQUFLLENBQUMsT0FBTyxHQUFHLFNBQVMsQ0FBQyxPQUFPLENBQUM7SUFDbEMsS0FBSyxDQUFDLFVBQVUsR0FBRyxTQUFTLENBQUMsVUFBVSxDQUFDO0FBQzVDLENBQUM7QUFFRCxTQUFTLHdCQUF3Qjs7SUFDN0IsbUJBQW1CLEVBQUUsQ0FBQztJQUN0QixLQUFLLE1BQU0sS0FBSyxJQUFJLFVBQVUsRUFBRSxDQUFDO1FBQzdCLElBQUksQ0FBQyxDQUFBLE1BQUEsS0FBSyxDQUFDLE1BQU0sMENBQUUsUUFBUSxDQUFBO1lBQUUsU0FBUztRQUN0QyxNQUFNLE1BQU0sR0FBRyxLQUFLLENBQUMsTUFBTSxDQUFDO1FBQzVCLE1BQU0sT0FBTyxHQUFHLGlCQUFpQixDQUFDLE1BQU0sQ0FBQyxDQUFDO1FBQzFDLE1BQU0sQ0FBQyxPQUFPLEdBQUcsSUFBQSwyQkFBbUIsRUFBQyxPQUFPLENBQUMsSUFBSSxDQUFDLENBQUM7UUFDbkQsTUFBTSxTQUFTLEdBQUcsSUFBQSwrQkFBdUIsRUFBQyxPQUFPLENBQUMsSUFBSSxFQUFFLE9BQU8sQ0FBQyxnQkFBZ0IsRUFDNUUsTUFBTSxDQUFDLE9BQU8sRUFBRSxNQUFNLENBQUMsV0FBVyxFQUFFLE1BQU0sQ0FBQyxVQUFVLEVBQUUsS0FBSyxDQUFDLFFBQVEsQ0FBQyxrQkFBa0IsS0FBSyxLQUFLLENBQUMsQ0FBQztRQUN4RyxNQUFNLENBQUMsT0FBTyxHQUFHLFNBQVMsQ0FBQyxPQUFPLENBQUM7UUFDbkMsTUFBTSxDQUFDLFVBQVUsR0FBRyxTQUFTLENBQUMsVUFBVSxDQUFDO0lBQzdDLENBQUM7SUFDRCxnQkFBZ0IsRUFBRSxDQUFDO0lBQ25CLG1CQUFtQixFQUFFLENBQUM7QUFDMUIsQ0FBQztBQUVELEtBQUssVUFBVSxxQkFBcUIsQ0FBQyxPQUFnQjs7SUFDakQsSUFBSSxLQUFLLENBQUMsSUFBSTtRQUFFLE9BQU87SUFDdkIsT0FBTyxDQUFtQix1QkFBdUIsQ0FBQyxDQUFDLE9BQU8sR0FBRyxPQUFPLENBQUM7SUFDckUsTUFBTSxRQUFRLEdBQUcsTUFBQSxZQUFZLENBQUMsS0FBSyxDQUFDLG1DQUFJLEVBQUUsR0FBRyxLQUFLLENBQUMsUUFBUSxFQUFFLGtCQUFrQixFQUFFLE9BQU8sRUFBRSxDQUFDO0lBQzNGLEtBQUssQ0FBQyxRQUFRLEdBQUcsUUFBUSxDQUFDO0lBQzFCLHdCQUF3QixFQUFFLENBQUM7SUFDM0IsVUFBVSxFQUFFLENBQUM7SUFBQyxhQUFhLEVBQUUsQ0FBQztJQUFDLGFBQWEsRUFBRSxDQUFDO0lBQy9DLE1BQU0sb0JBQW9CLENBQUMsUUFBUSxDQUFDLENBQUM7SUFDckMsTUFBTSxNQUFNLEdBQUcsVUFBVSxDQUFDLElBQUksQ0FBQyxDQUFDLEVBQUUsSUFBSSxFQUFFLEVBQUUsRUFBRSxDQUFDLElBQUksQ0FBQyxFQUFFLEtBQUssYUFBYSxDQUFDLENBQUM7SUFDeEUsSUFBSSxNQUFNLElBQUksa0JBQWtCLENBQUMsTUFBTSxDQUFDLElBQUksY0FBYyxFQUFFLENBQUMsTUFBTTtRQUFFLE1BQU0sYUFBYSxDQUFDLGNBQWMsRUFBRSxDQUFDLENBQUMsQ0FBQyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsQ0FBQztBQUMxSCxDQUFDO0FBRUQsU0FBUyxTQUFTLENBQUMsSUFBaUIsRUFBRSxNQUFvQjtJQUN0RCxLQUFLLENBQUMsZ0JBQWdCLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLEVBQUUsVUFBVSxDQUFDLElBQUksRUFBRSxNQUFNLEVBQUUsS0FBSyxDQUFDLEtBQUssQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxLQUFLLFlBQVk7V0FDL0YsT0FBTyxDQUFDLElBQUEsb0NBQXNCLEVBQUMsS0FBSyxDQUFDLGlCQUFpQixDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLENBQUMsQ0FBQyxDQUFDLENBQUMsQ0FBQztJQUMvRSxnQkFBZ0IsRUFBRSxDQUFDO0FBQ3ZCLENBQUM7QUFFRCxTQUFTLGlCQUFpQixDQUFDLElBQWlCOztJQUN4QyxPQUFPLE1BQUEsS0FBSyxDQUFDLEtBQUssQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxtQ0FBSSxJQUFJLENBQUMsSUFBSSxDQUFDO0FBQ2pELENBQUM7QUFFRCxTQUFTLGlCQUFpQixDQUFDLElBQWlCO0lBQ3hDLE9BQU8sQ0FBQyxlQUFlLENBQUMsQ0FBQyxXQUFXLEdBQUcsR0FBRyxpQkFBaUIsQ0FBQyxJQUFJLENBQUMsTUFBTSxJQUFJLENBQUMsS0FBSyxDQUFDLElBQUksQ0FBQyxLQUFLLENBQUMsSUFBSSxJQUFJLENBQUMsS0FBSyxDQUFDLElBQUksQ0FBQyxNQUFNLENBQUMsRUFBRSxDQUFDO0FBQy9ILENBQUM7QUFFRCxTQUFTLGlCQUFpQjtJQUN0QixJQUFJLENBQUMsS0FBSyxDQUFDLFFBQVEsRUFBRSxDQUFDO1FBQ2xCLE9BQU8sRUFBRSxDQUFDO0lBQ2QsQ0FBQztJQUNELE9BQU8sT0FBTyxDQUFDLEtBQUssQ0FBQyxRQUFRLENBQUMsSUFBSSxDQUFDO1NBQzlCLE1BQU0sQ0FBQyxDQUFDLElBQUksRUFBRSxFQUFFLENBQUMsS0FBSyxDQUFDLFdBQVcsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxJQUFJLEtBQUssQ0FBQyxVQUFVLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsQ0FBQztTQUNqRixHQUFHLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxDQUFDLFlBQVksQ0FBQyxJQUFJLEVBQUUsS0FBSyxFQUFFLEtBQUssQ0FBQyxDQUFDLENBQUM7QUFDekQsQ0FBQztBQUVELFNBQVMsb0JBQW9CO0lBQ3pCLElBQUksQ0FBQyxLQUFLLENBQUMsUUFBUSxJQUFJLGlCQUFpQixDQUFDLEtBQUssQ0FBQyxFQUFFLENBQUM7UUFDOUMsT0FBTztJQUNYLENBQUM7SUFDRCxNQUFNLE9BQU8sR0FBRyxLQUFLLENBQUMsUUFBUSxDQUFDLE9BQU8sQ0FBQztJQUN2QyxNQUFNLE1BQU0sR0FBRyxVQUFVLENBQUMsSUFBSSxDQUFDLENBQUMsRUFBRSxJQUFJLEVBQUUsRUFBRSxFQUFFLENBQUMsSUFBSSxDQUFDLEVBQUUsS0FBSyxhQUFhLENBQUMsQ0FBQztJQUN4RSxJQUFJLE1BQU0sRUFBRSxDQUFDO1FBQUMsTUFBTSxDQUFDLFVBQVUsR0FBRyxJQUFJLENBQUM7UUFBQyxtQkFBbUIsRUFBRSxDQUFDO1FBQUMsV0FBVyxFQUFFLENBQUM7SUFBQyxDQUFDO0lBQy9FLE1BQU0sU0FBUyxHQUFHLGlCQUFpQixFQUFFLENBQUM7SUFDdEMsTUFBTSxRQUFRLEdBQUcsT0FBTyxDQUFDLEtBQUssQ0FBQyxRQUFRLENBQUMsSUFBSSxDQUFDLENBQUMsR0FBRyxDQUFDLENBQUMsSUFBSSxFQUFFLEVBQUUsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLENBQUM7SUFDckUsMkVBQTJFO0lBQzNFLGdEQUFnRDtJQUNoRCxvQkFBb0IsR0FBRyxvQkFBb0I7U0FDdEMsS0FBSyxDQUFDLEdBQUcsRUFBRSxDQUFDLFNBQVMsQ0FBQztTQUN0QixJQUFJLENBQUMsS0FBSyxJQUFJLEVBQUU7UUFDYixNQUFNLE9BQU8sQ0FBbUIscUJBQXFCLEVBQUUsT0FBTyxFQUFFLFNBQVMsRUFBRSxRQUFRLENBQUMsQ0FBQztJQUN6RixDQUFDLENBQUM7U0FDRCxLQUFLLENBQUMsQ0FBQyxLQUFLLEVBQUUsRUFBRTtRQUNiLFNBQVMsQ0FBQyxZQUFZLENBQUMsS0FBSyxFQUFFLFdBQVcsQ0FBQyxFQUFFLElBQUksQ0FBQyxDQUFDO0lBQ3RELENBQUMsQ0FBQyxDQUFDO0FBQ1gsQ0FBQztBQUVELFNBQVMsT0FBTyxDQUFDLElBQWlCO0lBQzlCLElBQUksQ0FBQyxLQUFLLENBQUMsTUFBTSxFQUFFLENBQUM7UUFDaEIsT0FBTyxJQUFJLENBQUM7SUFDaEIsQ0FBQztJQUNELE1BQU0sUUFBUSxHQUFHLEdBQUcsaUJBQWlCLENBQUMsSUFBSSxDQUFDLElBQUksSUFBSSxDQUFDLElBQUksSUFBSSxJQUFJLENBQUMsSUFBSSxJQUFJLElBQUksQ0FBQyxFQUFFLEVBQUUsQ0FBQyxXQUFXLEVBQUUsQ0FBQztJQUNqRyxJQUFJLFFBQVEsQ0FBQyxRQUFRLENBQUMsS0FBSyxDQUFDLE1BQU0sQ0FBQyxFQUFFLENBQUM7UUFDbEMsT0FBTyxJQUFJLENBQUM7SUFDaEIsQ0FBQztJQUNELE9BQU8sSUFBSSxDQUFDLFFBQVEsQ0FBQyxJQUFJLENBQUMsT0FBTyxDQUFDLENBQUM7QUFDdkMsQ0FBQztBQUVELFNBQVMsTUFBTSxDQUFDLEtBQWEsRUFBRSxLQUFhO0lBQ3hDLE1BQU0sSUFBSSxHQUFHLFFBQVEsQ0FBQyxhQUFhLENBQUMsUUFBUSxDQUFDLENBQUM7SUFDOUMsSUFBSSxDQUFDLEtBQUssR0FBRyxLQUFLLENBQUM7SUFDbkIsSUFBSSxDQUFDLFdBQVcsR0FBRyxLQUFLLENBQUM7SUFDekIsT0FBTyxJQUFJLENBQUM7QUFDaEIsQ0FBQztBQUVELFNBQVMsVUFBVSxDQUNmLFNBQWlCLEVBQ2pCLEtBQWEsRUFDYixLQUE4QixFQUM5QixLQUFhO0lBRWIsTUFBTSxNQUFNLEdBQUcsUUFBUSxDQUFDLGFBQWEsQ0FBQyxRQUFRLENBQUMsQ0FBQztJQUNoRCxNQUFNLENBQUMsU0FBUyxHQUFHLFNBQVMsQ0FBQztJQUM3QixNQUFNLENBQUMsWUFBWSxDQUFDLFlBQVksRUFBRSxLQUFLLENBQUMsQ0FBQztJQUN6QyxLQUFLLE1BQU0sQ0FBQyxHQUFHLEVBQUUsSUFBSSxDQUFDLElBQUksS0FBSyxFQUFFLENBQUM7UUFDOUIsTUFBTSxDQUFDLFdBQVcsQ0FBQyxNQUFNLENBQUMsR0FBRyxFQUFFLElBQUksQ0FBQyxDQUFDLENBQUM7SUFDMUMsQ0FBQztJQUNELE1BQU0sQ0FBQyxLQUFLLEdBQUcsS0FBSyxDQUFDO0lBQ3JCLE9BQU8sTUFBTSxDQUFDO0FBQ2xCLENBQUM7QUFFRCxTQUFTLGNBQWMsQ0FBQyxTQUFzQixFQUFFLElBQWlCLEVBQUUsS0FBYTs7SUFDNUUsSUFBSSxDQUFDLE9BQU8sQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDO1FBQ2pCLE9BQU87SUFDWCxDQUFDO0lBQ0QsTUFBTSxHQUFHLEdBQUcsUUFBUSxDQUFDLGFBQWEsQ0FBQyxLQUFLLENBQUMsQ0FBQztJQUMxQyxHQUFHLENBQUMsU0FBUyxHQUFHLFdBQVcsS0FBSyxDQUFDLFVBQVUsS0FBSyxJQUFJLENBQUMsRUFBRSxDQUFDLENBQUMsQ0FBQyxjQUFjLENBQUMsQ0FBQyxDQUFDLEVBQUUsRUFBRSxDQUFDO0lBQ2hGLEdBQUcsQ0FBQyxPQUFPLENBQUMsTUFBTSxHQUFHLElBQUksQ0FBQyxFQUFFLENBQUM7SUFDN0IsR0FBRyxDQUFDLFlBQVksQ0FBQyxNQUFNLEVBQUUsVUFBVSxDQUFDLENBQUM7SUFDckMsR0FBRyxDQUFDLFlBQVksQ0FBQyxZQUFZLEVBQUUsTUFBTSxDQUFDLEtBQUssR0FBRyxDQUFDLENBQUMsQ0FBQyxDQUFDO0lBRWxELE1BQU0sSUFBSSxHQUFHLFFBQVEsQ0FBQyxhQUFhLENBQUMsS0FBSyxDQUFDLENBQUM7SUFDM0MsSUFBSSxDQUFDLFNBQVMsR0FBRyxXQUFXLENBQUM7SUFDN0IsSUFBSSxDQUFDLEtBQUssQ0FBQyxXQUFXLENBQUMsU0FBUyxFQUFFLE1BQU0sQ0FBQyxLQUFLLENBQUMsQ0FBQyxDQUFDO0lBQ2pELE1BQU0sUUFBUSxHQUFHLFFBQVEsQ0FBQyxhQUFhLENBQUMsUUFBUSxDQUFDLENBQUM7SUFDbEQsUUFBUSxDQUFDLFNBQVMsR0FBRyxXQUFXLElBQUksQ0FBQyxRQUFRLENBQUMsTUFBTSxDQUFDLENBQUMsQ0FBQyxFQUFFLENBQUMsQ0FBQyxDQUFDLFVBQVUsRUFBRSxDQUFDO0lBQ3pFLFFBQVEsQ0FBQyxJQUFJLEdBQUcsUUFBUSxDQUFDO0lBQ3pCLFFBQVEsQ0FBQyxPQUFPLENBQUMsUUFBUSxHQUFHLElBQUksQ0FBQyxFQUFFLENBQUM7SUFDcEMsUUFBUSxDQUFDLFdBQVcsR0FBRyxLQUFLLENBQUMsU0FBUyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLENBQUMsQ0FBQyxDQUFDLEdBQUcsQ0FBQyxDQUFDLENBQUMsR0FBRyxDQUFDO0lBQ2hFLFFBQVEsQ0FBQyxZQUFZLENBQUMsWUFBWSxFQUFFLEtBQUssQ0FBQyxTQUFTLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsQ0FBQyxDQUFDLENBQUMsSUFBSSxDQUFDLENBQUMsQ0FBQyxJQUFJLENBQUMsQ0FBQztJQUNoRixNQUFNLEdBQUcsR0FBRyxRQUFRLENBQUMsYUFBYSxDQUFDLE1BQU0sQ0FBQyxDQUFDO0lBQzNDLEdBQUcsQ0FBQyxTQUFTLEdBQUcsWUFDWixJQUFJLENBQUMsSUFBSSxLQUFLLE1BQU0sQ0FBQyxDQUFDLENBQUMsTUFBTTtRQUN6QixDQUFDLENBQUMsSUFBQSx3QkFBZ0IsRUFBQyxJQUFJLENBQUMsSUFBSSxDQUFDLENBQUMsQ0FBQyxDQUFDLFFBQVE7WUFDcEMsQ0FBQyxDQUFDLElBQUksQ0FBQyxJQUFJLENBQUMsUUFBUSxDQUFDLFdBQVcsQ0FBQyxJQUFJLElBQUksQ0FBQyxJQUFJLEtBQUssVUFBVSxDQUFDLENBQUMsQ0FBQyxXQUFXO2dCQUN2RSxDQUFDLENBQUMsRUFDbEIsRUFBRSxDQUFDO0lBQ0gsTUFBTSxJQUFJLEdBQUcsUUFBUSxDQUFDLGFBQWEsQ0FBQyxLQUFLLENBQUMsQ0FBQztJQUMzQyxJQUFJLENBQUMsU0FBUyxHQUFHLFdBQVcsQ0FBQztJQUM3QixNQUFNLFdBQVcsR0FBRyxpQkFBaUIsQ0FBQyxJQUFJLENBQUMsQ0FBQztJQUM1QyxNQUFNLElBQUksR0FBRyxRQUFRLENBQUMsYUFBYSxDQUFDLEtBQUssQ0FBQyxDQUFDO0lBQzNDLElBQUksQ0FBQyxTQUFTLEdBQUcsWUFBWSxLQUFLLENBQUMsVUFBVSxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLENBQUMsQ0FBQyxDQUFDLGFBQWEsQ0FBQyxDQUFDLENBQUMsRUFBRSxFQUFFLENBQUM7SUFDbEYsSUFBSSxDQUFDLFdBQVcsR0FBRyxXQUFXLENBQUM7SUFDL0IsTUFBTSxjQUFjLEdBQUcsVUFBVSxDQUFDLElBQUksRUFBRSxNQUFBLEtBQUssQ0FBQyxPQUFPLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsbUNBQUksSUFBSSxDQUFDLE1BQU0sQ0FBQyxDQUFDO0lBQ25GLE1BQU0sZUFBZSxHQUFHLElBQUEsOEJBQXNCLEVBQUMsSUFBSSxFQUFFLEtBQUssQ0FBQyxXQUFXLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsRUFBRSxjQUFjLENBQUMsQ0FBQztJQUNyRyxJQUFJLENBQUMsS0FBSyxHQUFHO1FBQ1QsS0FBSyxDQUFDLFVBQVUsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDLENBQUMsQ0FBQyxZQUFZLElBQUksQ0FBQyxJQUFJLEVBQUUsQ0FBQyxDQUFDLENBQUMsaUJBQWlCO1FBQzNFLGVBQWUsQ0FBQyxRQUFRO1FBQ3hCLGVBQWUsQ0FBQyxPQUFPO0tBQzFCO1NBQ0ksTUFBTSxDQUFDLE9BQU8sQ0FBQztTQUNmLElBQUksQ0FBQyxLQUFLLENBQUMsQ0FBQztJQUNqQixNQUFNLElBQUksR0FBRyxRQUFRLENBQUMsYUFBYSxDQUFDLEtBQUssQ0FBQyxDQUFDO0lBQzNDLElBQUksQ0FBQyxTQUFTLEdBQUcsV0FBVyxDQUFDO0lBQzdCLElBQUksQ0FBQyxXQUFXLEdBQUcsR0FBRyxJQUFJLENBQUMsSUFBSSxNQUFNLElBQUksQ0FBQyxLQUFLLENBQUMsSUFBSSxDQUFDLEtBQUssQ0FBQyxJQUFJLElBQUksQ0FBQyxLQUFLLENBQUMsSUFBSSxDQUFDLE1BQU0sQ0FBQyxFQUFFLENBQUM7SUFDekYsSUFBSSxDQUFDLE1BQU0sQ0FBQyxJQUFJLEVBQUUsSUFBSSxDQUFDLENBQUM7SUFDeEIsSUFBSSxlQUFlLENBQUMsUUFBUSxFQUFFLENBQUM7UUFDM0IsTUFBTSxRQUFRLEdBQUcsUUFBUSxDQUFDLGFBQWEsQ0FBQyxLQUFLLENBQUMsQ0FBQztRQUMvQyxRQUFRLENBQUMsU0FBUyxHQUFHLGVBQWUsQ0FBQztRQUNyQyxRQUFRLENBQUMsV0FBVyxHQUFHLGVBQWUsQ0FBQyxRQUFRLENBQUM7UUFDaEQsUUFBUSxDQUFDLEtBQUssR0FBRyxlQUFlLENBQUMsUUFBUSxDQUFDO1FBQzFDLElBQUksQ0FBQyxXQUFXLENBQUMsUUFBUSxDQUFDLENBQUM7SUFDL0IsQ0FBQztJQUNELElBQUksZUFBZSxDQUFDLE9BQU8sRUFBRSxDQUFDO1FBQzFCLE1BQU0sT0FBTyxHQUFHLFFBQVEsQ0FBQyxhQUFhLENBQUMsS0FBSyxDQUFDLENBQUM7UUFDOUMsT0FBTyxDQUFDLFNBQVMsR0FBRyxjQUFjLENBQUM7UUFDbkMsT0FBTyxDQUFDLFdBQVcsR0FBRyxLQUFLLGVBQWUsQ0FBQyxPQUFPLEVBQUUsQ0FBQztRQUNyRCxPQUFPLENBQUMsS0FBSyxHQUFHLGVBQWUsQ0FBQyxPQUFPLENBQUM7UUFDeEMsSUFBSSxDQUFDLFdBQVcsQ0FBQyxPQUFPLENBQUMsQ0FBQztJQUM5QixDQUFDO0lBQ0QsR0FBRyxDQUFDLFNBQVMsQ0FBQyxNQUFNLENBQUMsWUFBWSxFQUFFLE9BQU8sQ0FBQyxlQUFlLENBQUMsUUFBUSxJQUFJLGVBQWUsQ0FBQyxPQUFPLENBQUMsQ0FBQyxDQUFDO0lBQ2pHLElBQUksQ0FBQyxNQUFNLENBQUMsUUFBUSxFQUFFLEdBQUcsRUFBRSxJQUFJLENBQUMsQ0FBQztJQUVqQyxNQUFNLFdBQVcsR0FBRyxRQUFRLENBQUMsYUFBYSxDQUFDLE1BQU0sQ0FBQyxDQUFDO0lBQ25ELFdBQVcsQ0FBQyxTQUFTLEdBQUcsbUJBQW1CLENBQUM7SUFDNUMsV0FBVyxDQUFDLFdBQVcsR0FBRyxNQUFBLE1BQUEsSUFBQSw0QkFBb0IsRUFBQyxJQUFJLENBQUMsQ0FBQyxJQUFJLENBQUMsQ0FBQyxDQUFDLEtBQUssQ0FBQyxFQUFFLEVBQUUsQ0FBQyxLQUFLLEtBQUssY0FBYyxDQUFDLDBDQUFHLENBQUMsQ0FBQyxtQ0FBSSxjQUFjLENBQUM7SUFDeEgsV0FBVyxDQUFDLEtBQUssR0FBRyxlQUFlLENBQUMsUUFBUSxJQUFJLFdBQVcsQ0FBQyxXQUFXLENBQUM7SUFDeEUsR0FBRyxDQUFDLE1BQU0sQ0FBQyxJQUFJLEVBQUUsV0FBVyxDQUFDLENBQUM7SUFDOUIsU0FBUyxDQUFDLFdBQVcsQ0FBQyxHQUFHLENBQUMsQ0FBQztJQUUzQixJQUFJLENBQUMsS0FBSyxDQUFDLFNBQVMsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxJQUFJLEtBQUssQ0FBQyxNQUFNLEVBQUUsQ0FBQztRQUNoRCxJQUFJLENBQUMsUUFBUSxDQUFDLE9BQU8sQ0FBQyxDQUFDLEtBQUssRUFBRSxFQUFFLENBQUMsY0FBYyxDQUFDLFNBQVMsRUFBRSxLQUFLLEVBQUUsS0FBSyxHQUFHLENBQUMsQ0FBQyxDQUFDLENBQUM7SUFDbEYsQ0FBQztBQUNMLENBQUM7QUFFRCxTQUFTLG9CQUFvQjs7SUFDekIsTUFBTSxTQUFTLEdBQUcsT0FBTyxDQUFDLGtCQUFrQixDQUFDLENBQUM7SUFDOUMsU0FBUyxDQUFDLGVBQWUsRUFBRSxDQUFDO0lBQzVCLE1BQU0sSUFBSSxHQUFHLEtBQUssQ0FBQyxVQUFVLENBQUMsQ0FBQyxDQUFDLFFBQVEsQ0FBQyxLQUFLLENBQUMsVUFBVSxFQUFFLGlCQUFpQixFQUFFLENBQUMsSUFBSSxDQUFDLENBQUMsQ0FBQyxDQUFDLFNBQVMsQ0FBQztJQUNqRyxNQUFNLEtBQUssR0FBRyxPQUFPLENBQUMsZ0JBQWdCLENBQUMsQ0FBQztJQUN4QyxLQUFLLENBQUMsU0FBUyxDQUFDLE1BQU0sQ0FBQyxlQUFlLEVBQUUsT0FBTyxDQUFDLElBQUksSUFBSSxLQUFLLENBQUMsT0FBTyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLEtBQUssT0FBTyxDQUFDLENBQUMsQ0FBQztJQUNqRyxJQUFJLENBQUMsSUFBSSxFQUFFLENBQUM7UUFDUixNQUFNLEtBQUssR0FBRyxRQUFRLENBQUMsYUFBYSxDQUFDLEdBQUcsQ0FBQyxDQUFDO1FBQzFDLEtBQUssQ0FBQyxTQUFTLEdBQUcsaUJBQWlCLENBQUM7UUFDcEMsS0FBSyxDQUFDLFdBQVcsR0FBRyxtQkFBbUIsQ0FBQztRQUN4QyxTQUFTLENBQUMsV0FBVyxDQUFDLEtBQUssQ0FBQyxDQUFDO1FBQzdCLE9BQU87SUFDWCxDQUFDO0lBQ0QsTUFBTSxXQUFXLEdBQUcsaUJBQWlCLENBQUMsSUFBSSxDQUFDLENBQUM7SUFDNUMsTUFBTSxLQUFLLEdBQUcsQ0FBQyxLQUFhLEVBQUUsT0FBb0IsRUFBUSxFQUFFO1FBQ3hELE1BQU0sR0FBRyxHQUFHLFFBQVEsQ0FBQyxhQUFhLENBQUMsT0FBTyxDQUFDLENBQUM7UUFDNUMsR0FBRyxDQUFDLFNBQVMsR0FBRyxPQUFPLENBQUM7UUFDeEIsTUFBTSxPQUFPLEdBQUcsUUFBUSxDQUFDLGFBQWEsQ0FBQyxNQUFNLENBQUMsQ0FBQztRQUMvQyxPQUFPLENBQUMsV0FBVyxHQUFHLEtBQUssQ0FBQztRQUM1QixHQUFHLENBQUMsTUFBTSxDQUFDLE9BQU8sRUFBRSxPQUFPLENBQUMsQ0FBQztRQUM3QixTQUFTLENBQUMsV0FBVyxDQUFDLEdBQUcsQ0FBQyxDQUFDO0lBQy9CLENBQUMsQ0FBQztJQUNGLE1BQU0sSUFBSSxHQUFHLFFBQVEsQ0FBQyxhQUFhLENBQUMsT0FBTyxDQUFDLENBQUM7SUFDN0MsSUFBSSxDQUFDLElBQUksR0FBRyxNQUFNLENBQUM7SUFDbkIsSUFBSSxDQUFDLFNBQVMsR0FBRyxpQkFBaUIsQ0FBQztJQUNuQyxJQUFJLENBQUMsS0FBSyxHQUFHLFdBQVcsQ0FBQztJQUN6QixJQUFJLENBQUMsU0FBUyxHQUFHLEVBQUUsQ0FBQztJQUNwQixJQUFJLENBQUMsVUFBVSxHQUFHLEtBQUssQ0FBQztJQUN4QixJQUFJLENBQUMsT0FBTyxDQUFDLE9BQU8sR0FBRyxJQUFJLENBQUMsRUFBRSxDQUFDO0lBQy9CLElBQUksQ0FBQyxZQUFZLENBQUMsWUFBWSxFQUFFLEdBQUcsSUFBSSxDQUFDLElBQUksUUFBUSxDQUFDLENBQUM7SUFDdEQsSUFBSSxDQUFDLEtBQUssR0FBRyxZQUFZLElBQUksQ0FBQyxJQUFJLGtCQUFrQixDQUFDO0lBQ3JELElBQUksQ0FBQyxRQUFRLEdBQUcsS0FBSyxDQUFDLElBQUksQ0FBQztJQUMzQixLQUFLLENBQUMsT0FBTyxFQUFFLElBQUksQ0FBQyxDQUFDO0lBRXJCLE1BQU0sY0FBYyxHQUFHLFVBQVUsQ0FBQyxJQUFJLEVBQUUsTUFBQSxLQUFLLENBQUMsT0FBTyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLG1DQUFJLElBQUksQ0FBQyxNQUFNLENBQUMsQ0FBQztJQUNuRixNQUFNLGFBQWEsR0FBRyxJQUFBLDRCQUFvQixFQUFDLElBQUksQ0FBQyxDQUFDO0lBQ2pELE1BQU0sTUFBTSxHQUFHLFVBQVUsQ0FDckIsZUFBZSxFQUNmLGNBQWMsRUFDZCxhQUFhLEVBQ2IsR0FBRyxXQUFXLE9BQU8sQ0FDeEIsQ0FBQztJQUNGLE1BQU0sQ0FBQyxPQUFPLENBQUMsU0FBUyxHQUFHLElBQUksQ0FBQyxFQUFFLENBQUM7SUFDbkMsTUFBTSxDQUFDLFFBQVEsR0FBRyxLQUFLLENBQUMsSUFBSSxDQUFDO0lBQzdCLEtBQUssQ0FBQyxNQUFNLEVBQUUsTUFBTSxDQUFDLENBQUM7SUFFdEIsTUFBTSxPQUFPLEdBQUcsSUFBQSw4QkFBc0IsRUFBQyxJQUFJLEVBQUUsS0FBSyxDQUFDLFdBQVcsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxFQUFFLGNBQWMsQ0FBQyxDQUFDO0lBQzdGLE1BQU0sSUFBSSxHQUFHLFFBQVEsQ0FBQyxhQUFhLENBQUMsS0FBSyxDQUFDLENBQUM7SUFDM0MsSUFBSSxDQUFDLFNBQVMsR0FBRyxxQkFBcUIsQ0FBQztJQUN2QyxJQUFJLGNBQWMsS0FBSyxPQUFPLEVBQUUsQ0FBQztRQUM3QixNQUFNLEtBQUssR0FBRyxJQUFJLENBQUMsR0FBRyxDQUFDLENBQUMsRUFBRSxJQUFJLENBQUMsS0FBSyxDQUFDLEVBQUUsTUFBTSxHQUFHLElBQUksQ0FBQyxHQUFHLENBQUMsQ0FBQyxFQUFFLElBQUksQ0FBQyxNQUFNLENBQUMsQ0FBQztRQUN6RSxNQUFNLEtBQUssR0FBRyxJQUFJLENBQUMsR0FBRyxDQUFDLEdBQUcsR0FBRyxLQUFLLEVBQUUsRUFBRSxHQUFHLE1BQU0sQ0FBQyxDQUFDO1FBQ2pELEtBQUssQ0FBQyxLQUFLLENBQUMsV0FBVyxDQUFDLGVBQWUsRUFBRSxHQUFHLEtBQUssR0FBRyxLQUFLLElBQUksQ0FBQyxDQUFDO1FBQy9ELEtBQUssQ0FBQyxLQUFLLENBQUMsV0FBVyxDQUFDLGdCQUFnQixFQUFFLEdBQUcsTUFBTSxHQUFHLEtBQUssSUFBSSxDQUFDLENBQUM7UUFDakUsaUJBQWlCLENBQUMsSUFBSSxDQUFDLENBQUM7UUFDeEIsSUFBSSxDQUFDLFdBQVcsR0FBRyxNQUFBLE9BQU8sQ0FBQyxRQUFRLG1DQUFJLEVBQUUsQ0FBQztRQUMxQyxTQUFTLENBQUMsV0FBVyxDQUFDLElBQUksQ0FBQyxDQUFDO1FBQzVCLE9BQU87SUFDWCxDQUFDO0lBRUQsTUFBTSxhQUFhLEdBQUcsTUFBQSxLQUFLLENBQUMsS0FBSyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLG1DQUFJLElBQUksQ0FBQyxJQUFJLENBQUM7SUFDNUQsTUFBTSxZQUFZLEdBQUcsY0FBYyxLQUFLLFFBQVE7UUFDNUMsQ0FBQyxDQUFDLE1BQUEsS0FBSyxDQUFDLFdBQVcsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxtQ0FBSSxDQUFDLGFBQWEsS0FBSyxRQUFRLENBQUMsQ0FBQyxDQUFDLFFBQVEsQ0FBQyxDQUFDLENBQUMsUUFBUSxDQUFDLENBQUMsQ0FBQyxDQUFDLGFBQWEsQ0FBQztJQUMzRyxNQUFNLGFBQWEsR0FBRyxJQUFBLDRCQUFvQixFQUN0QyxJQUFJLEVBQ0osWUFBWSxFQUNaLGNBQWMsRUFDZCxLQUFLLENBQUMsT0FBTyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLENBQzdCLENBQUM7SUFDRixNQUFNLFdBQVcsR0FBRyxJQUFBLDRCQUFvQixFQUFDLGNBQWMsQ0FBQyxDQUFDO0lBQ3pELE1BQU0sSUFBSSxHQUFHLFVBQVUsQ0FDbkIsYUFBYSxFQUNiLElBQUEsbUNBQWtCLEVBQUMsYUFBYSxDQUFDLENBQUMsQ0FBQyxDQUFDLGFBQWEsQ0FBQyxDQUFDLENBQUMsTUFBTSxFQUMxRCxXQUFXLEVBQ1gsR0FBRyxXQUFXLE9BQU8sQ0FDeEIsQ0FBQztJQUNGLElBQUksQ0FBQyxPQUFPLENBQUMsT0FBTyxHQUFHLElBQUksQ0FBQyxFQUFFLENBQUM7SUFDL0IsSUFBSSxDQUFDLFFBQVEsR0FBRyxLQUFLLENBQUMsSUFBSSxDQUFDO0lBQzNCLEtBQUssQ0FBQyxNQUFNLEVBQUUsSUFBSSxDQUFDLENBQUM7SUFFcEIsSUFBSSxjQUFjLEtBQUssVUFBVSxJQUFJLFlBQVksS0FBSyxZQUFZLEVBQUUsQ0FBQztRQUNqRSxNQUFNLFFBQVEsR0FBRyxJQUFBLG9DQUFzQixFQUFDLEtBQUssQ0FBQyxpQkFBaUIsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDLENBQUM7UUFDOUUsTUFBTSxVQUFVLEdBQUcsVUFBVSxDQUFDLG9CQUFvQixFQUFFLE1BQUEsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLEdBQUcsbUNBQUksRUFBRSxFQUNuRSxDQUFDLENBQUMsRUFBRSxFQUFFLGdCQUFnQixDQUFDLEVBQUUsR0FBRyxpQ0FBbUIsQ0FBQyxHQUFHLENBQUMsQ0FBQyxNQUFNLEVBQW9CLEVBQUUsQ0FBQyxDQUFDLE1BQU0sQ0FBQyxHQUFHLEVBQUUsTUFBTSxDQUFDLElBQUksQ0FBQyxDQUFDLENBQUMsRUFDN0csR0FBRyxXQUFXLGNBQWMsQ0FBQyxDQUFDO1FBQ2xDLFVBQVUsQ0FBQyxPQUFPLENBQUMsYUFBYSxHQUFHLElBQUksQ0FBQyxFQUFFLENBQUM7UUFDM0MsVUFBVSxDQUFDLFFBQVEsR0FBRyxLQUFLLENBQUMsSUFBSSxDQUFDO1FBQ2pDLEtBQUssQ0FBQyxhQUFhLEVBQUUsVUFBVSxDQUFDLENBQUM7SUFDckMsQ0FBQztJQUVELE1BQU0sS0FBSyxHQUFHLFFBQVEsQ0FBQyxhQUFhLENBQUMsT0FBTyxDQUFDLENBQUM7SUFDOUMsS0FBSyxDQUFDLFNBQVMsR0FBRyx5QkFBeUIsQ0FBQztJQUM1QyxLQUFLLENBQUMsS0FBSyxHQUFHLElBQUksQ0FBQyxjQUFjO1FBQzdCLENBQUMsQ0FBQywrQkFBK0I7UUFDakMsQ0FBQyxDQUFDLG1CQUFtQixDQUFDO0lBQzFCLE1BQU0sVUFBVSxHQUFHLFFBQVEsQ0FBQyxhQUFhLENBQUMsT0FBTyxDQUFDLENBQUM7SUFDbkQsVUFBVSxDQUFDLElBQUksR0FBRyxVQUFVLENBQUM7SUFDN0IsVUFBVSxDQUFDLE9BQU8sQ0FBQyxRQUFRLEdBQUcsSUFBSSxDQUFDLEVBQUUsQ0FBQztJQUN0QyxVQUFVLENBQUMsT0FBTyxHQUFHLEtBQUssQ0FBQyxPQUFPLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsQ0FBQztJQUNoRCxVQUFVLENBQUMsUUFBUSxHQUFHLElBQUksQ0FBQztJQUMzQixNQUFNLFNBQVMsR0FBRyxRQUFRLENBQUMsYUFBYSxDQUFDLE1BQU0sQ0FBQyxDQUFDO0lBQ2pELFNBQVMsQ0FBQyxXQUFXLEdBQUcsSUFBSSxDQUFDLGNBQWM7UUFDdkMsQ0FBQyxDQUFDLElBQUksQ0FBQyxTQUFTLEtBQUssTUFBTSxDQUFDLENBQUMsQ0FBQyxpQkFBaUIsQ0FBQyxDQUFDLENBQUMsSUFBSSxDQUFDLFNBQVMsQ0FBQyxDQUFDLENBQUMsaUJBQWlCLENBQUMsQ0FBQyxDQUFDLHFCQUFxQjtRQUM1RyxDQUFDLENBQUMsWUFBWSxDQUFDO0lBQ25CLEtBQUssQ0FBQyxNQUFNLENBQUMsVUFBVSxFQUFFLFNBQVMsQ0FBQyxDQUFDO0lBQ3BDLFNBQVMsQ0FBQyxXQUFXLENBQUMsS0FBSyxDQUFDLENBQUM7SUFDN0IsTUFBTSxhQUFhLEdBQUcsSUFBQSxrQ0FBYyxFQUFDLE1BQUEsTUFBQSxLQUFLLENBQUMsUUFBUSwwQ0FBRSxJQUFJLG1DQUFJLEVBQUUsRUFBRSxLQUFLLENBQUMsUUFBUSxDQUFDLGtCQUFrQixLQUFLLEtBQUssQ0FBQyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLENBQUM7SUFDM0gsS0FBSyxNQUFNLElBQUksSUFBSSxDQUFDLGNBQWMsS0FBSyxVQUFVLElBQUksWUFBWSxLQUFLLFlBQVksSUFBSSxDQUFDLElBQUEsb0NBQXNCLEVBQUMsS0FBSyxDQUFDLGlCQUFpQixDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLENBQUM7WUFDL0ksQ0FBQyxDQUFDLG1DQUFtQyxDQUFDLENBQUMsQ0FBQyxTQUFTO1FBQ2pELGFBQWEsQ0FBQyxDQUFDLENBQUMsb0NBQW9DLENBQUMsQ0FBQyxDQUFDLFNBQVM7UUFDaEUsT0FBTyxDQUFDLFFBQVEsRUFBRSxZQUFZLElBQUksQ0FBQyxJQUFJLEVBQUUsRUFBRSxPQUFPLENBQUMsT0FBTyxDQUFDLEVBQUUsQ0FBQztRQUM5RCxJQUFJLENBQUMsSUFBSTtZQUFFLFNBQVM7UUFDcEIsTUFBTSxTQUFTLEdBQUcsUUFBUSxDQUFDLGFBQWEsQ0FBQyxHQUFHLENBQUMsQ0FBQztRQUM5QyxTQUFTLENBQUMsV0FBVyxHQUFHLElBQUksQ0FBQztRQUM3QixJQUFJLElBQUksS0FBSyxPQUFPLENBQUMsT0FBTztZQUFFLFNBQVMsQ0FBQyxTQUFTLEdBQUcsY0FBYyxDQUFDO1FBQ25FLElBQUksQ0FBQyxXQUFXLENBQUMsU0FBUyxDQUFDLENBQUM7SUFDaEMsQ0FBQztJQUNELFNBQVMsQ0FBQyxXQUFXLENBQUMsSUFBSSxDQUFDLENBQUM7QUFDaEMsQ0FBQztBQUVELFNBQVMsVUFBVSxDQUFDLFdBQVcsR0FBRyxLQUFLLEVBQUUsZUFBZSxHQUFHLElBQUk7SUFDM0QsTUFBTSxJQUFJLEdBQUcsT0FBTyxDQUFDLE9BQU8sQ0FBQyxDQUFDO0lBQzlCLElBQUEsZ0NBQXdCLEVBQUMsSUFBSSxFQUFFLEdBQUcsRUFBRTtRQUNoQyxJQUFJLENBQUMsZUFBZSxFQUFFLENBQUM7UUFDdkIsSUFBSSxDQUFDLEtBQUssQ0FBQyxRQUFRLEVBQUUsQ0FBQztZQUNsQixNQUFNLEtBQUssR0FBRyxRQUFRLENBQUMsYUFBYSxDQUFDLEtBQUssQ0FBQyxDQUFDO1lBQzVDLEtBQUssQ0FBQyxTQUFTLEdBQUcsYUFBYSxDQUFDO1lBQ2hDLE1BQU0sS0FBSyxHQUFHLFFBQVEsQ0FBQyxhQUFhLENBQUMsTUFBTSxDQUFDLENBQUM7WUFDN0MsS0FBSyxDQUFDLFNBQVMsR0FBRyxhQUFhLENBQUM7WUFDaEMsS0FBSyxDQUFDLFdBQVcsR0FBRyxHQUFHLENBQUM7WUFDeEIsTUFBTSxLQUFLLEdBQUcsUUFBUSxDQUFDLGFBQWEsQ0FBQyxRQUFRLENBQUMsQ0FBQztZQUMvQyxLQUFLLENBQUMsV0FBVyxHQUFHLE9BQU8sQ0FBQztZQUM1QixNQUFNLElBQUksR0FBRyxRQUFRLENBQUMsYUFBYSxDQUFDLEdBQUcsQ0FBQyxDQUFDO1lBQ3pDLElBQUksQ0FBQyxXQUFXLEdBQUcsNEJBQTRCLENBQUM7WUFDaEQsS0FBSyxDQUFDLE1BQU0sQ0FBQyxLQUFLLEVBQUUsS0FBSyxFQUFFLElBQUksQ0FBQyxDQUFDO1lBQ2pDLElBQUksQ0FBQyxXQUFXLENBQUMsS0FBSyxDQUFDLENBQUM7WUFDeEIsT0FBTztRQUNYLENBQUM7UUFDRCxpQkFBaUIsRUFBRSxDQUFDLElBQUksQ0FBQyxPQUFPLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxDQUFDLGNBQWMsQ0FBQyxJQUFJLEVBQUUsSUFBSSxFQUFFLENBQUMsQ0FBQyxDQUFDLENBQUM7SUFDOUUsQ0FBQyxFQUFFLFdBQVcsQ0FBQyxDQUFDO0lBQ2hCLElBQUksZUFBZTtRQUFFLG9CQUFvQixFQUFFLENBQUM7QUFDaEQsQ0FBQztBQUVELFNBQVMsYUFBYTtJQUNsQixJQUFJLFVBQVUsQ0FBQyxNQUFNLEVBQUUsQ0FBQztRQUFDLG1CQUFtQixFQUFFLENBQUM7UUFBQyxXQUFXLEVBQUUsQ0FBQztJQUFDLENBQUM7SUFDaEUsTUFBTSxLQUFLLEdBQUcsS0FBSyxDQUFDLFFBQVEsQ0FBQyxDQUFDLENBQUMsT0FBTyxDQUFDLEtBQUssQ0FBQyxRQUFRLENBQUMsSUFBSSxDQUFDLENBQUMsQ0FBQyxDQUFDLEVBQUUsQ0FBQztJQUNqRSxNQUFNLFFBQVEsR0FBRyxLQUFLLENBQUMsTUFBTSxDQUFDLENBQUMsSUFBSSxFQUFFLEVBQUUsQ0FBQyxLQUFLLENBQUMsT0FBTyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLEtBQUssUUFBUSxDQUFDLENBQUM7SUFDakYsT0FBTyxDQUFDLGFBQWEsQ0FBQyxDQUFDLFdBQVcsR0FBRyxHQUFHLEtBQUssQ0FBQyxNQUFNLEtBQUssQ0FBQztJQUMxRCxPQUFPLENBQUMsb0JBQW9CLENBQUMsQ0FBQyxXQUFXLEdBQUcsS0FBSyxDQUFDLFFBQVE7UUFDdEQsQ0FBQyxDQUFDLEdBQUcsUUFBUSxDQUFDLE1BQU0sTUFBTSxLQUFLLENBQUMsTUFBTSxXQUFXO1FBQ2pELENBQUMsQ0FBQyxRQUFRLENBQUM7SUFDZixPQUFPLENBQW9CLGdCQUFnQixDQUFDLENBQUMsUUFBUSxHQUFHLEtBQUssQ0FBQyxJQUFJO1dBQzNELENBQUMsS0FBSyxDQUFDLFFBQVE7V0FDZixDQUFDLFFBQVEsQ0FBQyxNQUFNO1dBQ2hCLENBQUMsS0FBSyxDQUFDLGlCQUFpQjtXQUN4QixPQUFPLENBQUMseUJBQXlCLEVBQUUsQ0FBQyxDQUFDO0lBQzVDLFFBQVEsYUFBUixRQUFRLHVCQUFSLFFBQVEsQ0FBRSxNQUFNLEVBQUUsQ0FBQztBQUN2QixDQUFDO0FBRUQsS0FBSyxVQUFVLE9BQU8sQ0FBQyxJQUFpQjtJQUNwQyxJQUFJLEtBQUssQ0FBQyxJQUFJLEVBQUUsQ0FBQztRQUNiLE9BQU87SUFDWCxDQUFDO0lBQ0QsS0FBSyxDQUFDLFVBQVUsR0FBRyxJQUFJLENBQUMsRUFBRSxDQUFDO0lBQzNCLE1BQU0sUUFBUSxHQUFHLEVBQUUsZUFBZSxDQUFDO0lBQ25DLE1BQU0sT0FBTyxHQUFHLGFBQWEsQ0FBQztJQUM5QixVQUFVLEVBQUUsQ0FBQztJQUNiLGlCQUFpQixDQUFDLElBQUksQ0FBQyxDQUFDO0lBQ3hCLE1BQU0sS0FBSyxHQUFHLE9BQU8sQ0FBQyxnQkFBZ0IsQ0FBQyxDQUFDO0lBQ3hDLE1BQU0sS0FBSyxHQUFHLE9BQU8sQ0FBbUIsZ0JBQWdCLENBQUMsQ0FBQztJQUMxRCxLQUFLLENBQUMsU0FBUyxDQUFDLE1BQU0sQ0FBQyxXQUFXLEVBQUUsWUFBWSxDQUFDLENBQUM7SUFDbEQsS0FBSyxDQUFDLGVBQWUsQ0FBQyxLQUFLLENBQUMsQ0FBQztJQUM3QixJQUFJLEtBQUssQ0FBQyxPQUFPLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsS0FBSyxPQUFPO1FBQUUsT0FBTztJQUNuRCxLQUFLLENBQUMsU0FBUyxDQUFDLEdBQUcsQ0FBQyxZQUFZLENBQUMsQ0FBQztJQUNsQyxJQUFJLENBQUM7UUFDRCxNQUFNLGFBQWEsR0FBRyxhQUFhLENBQUM7UUFDcEMsTUFBTSxJQUFJLEdBQUcsZUFBZSxDQUFDLEtBQUssQ0FBQyxHQUFHLEVBQUUsQ0FBQyxTQUFTLENBQUMsQ0FBQyxJQUFJLENBQUMsS0FBSyxJQUFJLEVBQUU7WUFDaEUsTUFBTSxhQUFhLENBQUM7WUFDcEIsSUFBSSxlQUFlLEtBQUssUUFBUSxJQUFJLE9BQU8sS0FBSyxhQUFhO2dCQUFFLE9BQU8sSUFBSSxDQUFDO1lBQzNFLE9BQU8sT0FBTyxDQUFrQixhQUFhLEVBQUUsSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDO1FBQzVELENBQUMsQ0FBQyxDQUFDO1FBQ0gsZUFBZSxHQUFHLElBQUksQ0FBQyxLQUFLLENBQUMsR0FBRyxFQUFFLENBQUMsU0FBUyxDQUFDLENBQUM7UUFDOUMsTUFBTSxNQUFNLEdBQUcsTUFBTSxJQUFJLENBQUM7UUFDMUIsSUFBSSxDQUFDLE1BQU07WUFBRSxPQUFPO1FBQ3BCLElBQUksS0FBSyxDQUFDLFVBQVUsS0FBSyxJQUFJLENBQUMsRUFBRSxJQUFJLGVBQWUsS0FBSyxRQUFRLElBQUksT0FBTyxLQUFLLGFBQWEsRUFBRSxDQUFDO1lBQzVGLE9BQU87UUFDWCxDQUFDO1FBQ0QsTUFBTSxJQUFJLE9BQU8sQ0FBTyxDQUFDLE9BQU8sRUFBRSxNQUFNLEVBQUUsRUFBRTtZQUN4QyxLQUFLLENBQUMsTUFBTSxHQUFHLEdBQUcsRUFBRSxDQUFDLE9BQU8sRUFBRSxDQUFDO1lBQy9CLEtBQUssQ0FBQyxPQUFPLEdBQUcsR0FBRyxFQUFFLENBQUMsTUFBTSxDQUFDLElBQUksS0FBSyxDQUFDLFdBQVcsQ0FBQyxDQUFDLENBQUM7WUFDckQsS0FBSyxDQUFDLEdBQUcsR0FBRyxNQUFNLENBQUMsR0FBRyxDQUFDO1FBQzNCLENBQUMsQ0FBQyxDQUFDO1FBQ0gsSUFBSSxlQUFlLEtBQUssUUFBUTtZQUFFLEtBQUssQ0FBQyxTQUFTLENBQUMsR0FBRyxDQUFDLFdBQVcsQ0FBQyxDQUFDO0lBQ3ZFLENBQUM7SUFBQyxPQUFPLEtBQUssRUFBRSxDQUFDO1FBQ2IsSUFBSSxlQUFlLEtBQUssUUFBUTtZQUFFLFNBQVMsQ0FBQyxLQUFLLFlBQVksS0FBSyxDQUFDLENBQUMsQ0FBQyxLQUFLLENBQUMsT0FBTyxDQUFDLENBQUMsQ0FBQyxPQUFPLEVBQUUsSUFBSSxDQUFDLENBQUM7SUFDeEcsQ0FBQztZQUFTLENBQUM7UUFDUCxJQUFJLGVBQWUsS0FBSyxRQUFRO1lBQUUsS0FBSyxDQUFDLFNBQVMsQ0FBQyxNQUFNLENBQUMsWUFBWSxDQUFDLENBQUM7SUFDM0UsQ0FBQztBQUNMLENBQUM7QUFFRCxTQUFTLHVCQUF1QjtJQUM1QixNQUFNLElBQUksR0FBRyxLQUFLLENBQUMsVUFBVSxJQUFJLFFBQVEsQ0FBQyxLQUFLLENBQUMsVUFBVSxDQUFDLENBQUM7SUFDNUQsSUFBSSxJQUFJLElBQUksT0FBTyxDQUFDLGdCQUFnQixDQUFDLENBQUMsU0FBUyxDQUFDLFFBQVEsQ0FBQyxlQUFlLENBQUMsS0FBSyxDQUFDLEtBQUssQ0FBQyxPQUFPLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsS0FBSyxPQUFPLENBQUMsRUFBRSxDQUFDO1FBQ3JILEtBQUssT0FBTyxDQUFDLElBQUksQ0FBQyxDQUFDO0lBQ3ZCLENBQUM7U0FBTSxDQUFDO1FBQ0osVUFBVSxFQUFFLENBQUM7SUFDakIsQ0FBQztBQUNMLENBQUM7QUFFRCxTQUFTLFdBQVcsQ0FBQyxJQUFZO0lBQzdCLElBQUksQ0FBQyxLQUFLLENBQUMsUUFBUSxFQUFFLENBQUM7UUFDbEIsT0FBTztJQUNYLENBQUM7SUFDRCxNQUFNLEdBQUcsR0FBRyxPQUFPLENBQUMsS0FBSyxDQUFDLFFBQVEsQ0FBQyxJQUFJLENBQUMsQ0FBQztJQUN6QyxJQUFJLElBQUksS0FBSyxPQUFPLEVBQUUsQ0FBQztRQUNuQixLQUFLLENBQUMsV0FBVyxDQUFDLEtBQUssRUFBRSxDQUFDO1FBQzFCLEtBQUssQ0FBQyxPQUFPLEdBQUcsSUFBQSwyQkFBbUIsRUFBQyxLQUFLLENBQUMsUUFBUSxDQUFDLElBQUksQ0FBQyxDQUFDO1FBQ3pELEtBQUssTUFBTSxJQUFJLElBQUksR0FBRyxFQUFFLENBQUM7WUFDckIsTUFBTSxRQUFRLEdBQUcsS0FBSyxDQUFDLFFBQVEsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBRSxDQUFDO1lBQzlDLEtBQUssQ0FBQyxnQkFBZ0IsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsRUFBRSxRQUFRLENBQUMsTUFBTSxDQUFDLENBQUM7WUFDckQsS0FBSyxDQUFDLEtBQUssQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsRUFBRSxRQUFRLENBQUMsSUFBSSxDQUFDLENBQUM7UUFDNUMsQ0FBQztJQUNMLENBQUM7U0FBTSxJQUFJLElBQUksS0FBSyxVQUFVLEVBQUUsQ0FBQztRQUM3QixLQUFLLE1BQU0sSUFBSSxJQUFJLEdBQUcsRUFBRSxDQUFDO1lBQ3JCLEtBQUssQ0FBQyxnQkFBZ0IsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsRUFBRSxJQUFBLHdCQUFnQixFQUFDLElBQUksQ0FBQyxJQUFJLENBQUMsQ0FBQyxDQUFDLENBQUMsUUFBUSxDQUFDLENBQUMsQ0FBQyxVQUFVLENBQUMsQ0FBQztZQUN6RixLQUFLLENBQUMsV0FBVyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLENBQUM7UUFDbkMsQ0FBQztJQUNMLENBQUM7U0FBTSxDQUFDO1FBQ0osS0FBSyxNQUFNLElBQUksSUFBSSxHQUFHLEVBQUUsQ0FBQztZQUNyQixLQUFLLENBQUMsZ0JBQWdCLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLEVBQUUsSUFBSSxDQUFDLFFBQVEsQ0FBQyxNQUFNO2dCQUNwRCxDQUFDLENBQUMsVUFBVTtnQkFDWixDQUFDLENBQUMsUUFBUSxDQUFDLENBQUM7WUFDaEIsS0FBSyxDQUFDLFdBQVcsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDO1FBQ25DLENBQUM7SUFDTCxDQUFDO0lBQ0QsZ0JBQWdCLEVBQUUsQ0FBQztJQUNuQixJQUFJLEVBQUUsQ0FBQyxnQkFBZ0IsQ0FBYyxlQUFlLENBQUMsQ0FBQyxPQUFPLENBQUMsQ0FBQyxNQUFNLEVBQUUsRUFBRTtRQUNyRSxNQUFNLENBQUMsU0FBUyxDQUFDLE1BQU0sQ0FBQyxRQUFRLEVBQUUsTUFBTSxDQUFDLE9BQU8sQ0FBQyxNQUFNLEtBQUssSUFBSSxDQUFDLENBQUM7SUFDdEUsQ0FBQyxDQUFDLENBQUM7SUFDSCx1QkFBdUIsRUFBRSxDQUFDO0lBQzFCLGFBQWEsRUFBRSxDQUFDO0lBQ2hCLG9CQUFvQixFQUFFLENBQUM7QUFDM0IsQ0FBQztBQUVELEtBQUssVUFBVSxhQUFhOztJQUN4QixJQUFJLFFBQVEsSUFBSSxRQUFRLENBQUMsSUFBSSxLQUFLLENBQUM7UUFBRSxPQUFPO0lBQzVDLElBQUksQ0FBQyxLQUFLLENBQUMsaUJBQWlCLEVBQUUsQ0FBQztRQUMzQixTQUFTLENBQUMscUNBQXFDLEVBQUUsSUFBSSxDQUFDLENBQUM7UUFDdkQsT0FBTztJQUNYLENBQUM7SUFDRCxJQUFJLENBQUMsS0FBSyxDQUFDLFFBQVEsSUFBSSxLQUFLLENBQUMsSUFBSSxFQUFFLENBQUM7UUFDaEMsT0FBTztJQUNYLENBQUM7SUFDRCxNQUFNLFFBQVEsR0FBRyxZQUFZLEVBQUUsQ0FBQztJQUNoQyxJQUFJLENBQUMsUUFBUSxFQUFFLENBQUM7UUFDWixRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsSUFBSSxDQUFDLHVCQUF1QixDQUFDLENBQUM7UUFDeEMsT0FBTztJQUNYLENBQUM7SUFDRCxLQUFLLENBQUMsUUFBUSxHQUFHLFFBQVEsQ0FBQztJQUMxQix3QkFBd0IsRUFBRSxDQUFDO0lBQzNCLE1BQU0sZUFBZSxHQUFHLHlCQUF5QixFQUFFLENBQUM7SUFDcEQsSUFBSSxlQUFlLEVBQUUsQ0FBQztRQUFDLFFBQVEsYUFBUixRQUFRLHVCQUFSLFFBQVEsQ0FBRSxJQUFJLENBQUMsZUFBZSxDQUFDLENBQUM7UUFBQyxTQUFTLENBQUMsZUFBZSxFQUFFLElBQUksQ0FBQyxDQUFDO1FBQUMsT0FBTztJQUFDLENBQUM7SUFDbkcsSUFBSSxVQUFVLENBQUMsTUFBTSxFQUFFLENBQUM7UUFDcEIsTUFBTSxpQkFBaUIsQ0FBQyxRQUFRLENBQUMsQ0FBQztRQUNsQyxPQUFPO0lBQ1gsQ0FBQztJQUNELE1BQU0sU0FBUyxHQUFHLE9BQU8sQ0FBQyxpQkFBaUIsRUFBRSxDQUFDLElBQUksQ0FBQyxDQUFDLEdBQUcsQ0FBQyxDQUFDLElBQUksRUFBRSxFQUFFLENBQUMsWUFBWSxDQUFDLElBQUksRUFBRSxLQUFLLEVBQUUsSUFBSSxDQUFDLENBQUMsQ0FBQztJQUNuRyxRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsS0FBSyxDQUFDLFFBQVEsQ0FBQyxDQUFDO0lBQzFCLE9BQU8sQ0FBQyxJQUFJLENBQUMsQ0FBQztJQUNkLGNBQWMsQ0FBQyxFQUFFLEtBQUssRUFBRSxRQUFRLEVBQUUsS0FBSyxFQUFFLENBQUMsRUFBRSxPQUFPLEVBQUUsU0FBUyxFQUFFLENBQUMsQ0FBQztJQUNsRSxJQUFJLENBQUM7UUFDRCxNQUFNLE1BQU0sR0FBRyxNQUFNLE9BQU8sQ0FDeEIsa0JBQWtCLEVBQ2xCLEVBQUUsU0FBUyxFQUFFLFFBQVEsRUFBRSxDQUMxQixDQUFDO1FBQ0YsTUFBTSxZQUFZLEdBQUcsQ0FBQSxNQUFBLE1BQU0sYUFBTixNQUFNLHVCQUFOLE1BQU0sQ0FBRSxRQUFRLDBDQUFFLE1BQU07WUFDekMsQ0FBQyxDQUFDLElBQUksTUFBTSxDQUFDLFFBQVEsQ0FBQyxNQUFNLG1CQUFtQjtZQUMvQyxDQUFDLENBQUMsRUFBRSxDQUFDO1FBQ1QsU0FBUyxDQUFDLENBQUEsTUFBTSxhQUFOLE1BQU0sdUJBQU4sTUFBTSxDQUFFLFNBQVM7WUFDdkIsQ0FBQyxDQUFDLGVBQWUsTUFBTSxDQUFDLFNBQVMsR0FBRyxZQUFZLEVBQUU7WUFDbEQsQ0FBQyxDQUFDLGtCQUFrQixZQUFZLEdBQUcsQ0FBQyxDQUFDO1FBQ3pDLFFBQVEsYUFBUixRQUFRLHVCQUFSLFFBQVEsQ0FBRSxRQUFRLENBQUMsTUFBTSxDQUFDLENBQUM7UUFDM0IsTUFBTSxNQUFNLEdBQUcsTUFBQSxNQUFNLENBQUMsTUFBTSxtQ0FBSSxtQkFBbUIsQ0FBQztRQUNwRCxtQkFBbUIsR0FBRyxJQUFJLENBQUM7UUFDM0IsSUFBSSxNQUFNO1lBQUUsaUJBQWlCLGFBQWpCLGlCQUFpQix1QkFBakIsaUJBQWlCLENBQUUsSUFBSSxDQUFDLE1BQU0sQ0FBQyxDQUFDO0lBQ2hELENBQUM7SUFBQyxPQUFPLEtBQUssRUFBRSxDQUFDO1FBQ2IsTUFBTSxPQUFPLEdBQUcsWUFBWSxDQUFDLEtBQUssRUFBRSxPQUFPLENBQUMsQ0FBQztRQUM3QyxjQUFjLENBQUMsRUFBRSxLQUFLLEVBQUUsQ0FBQSxRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsU0FBUyxFQUFDLENBQUMsQ0FBQyxXQUFXLENBQUMsQ0FBQyxDQUFDLE9BQU8sRUFBRSxLQUFLLEVBQUUsQ0FBQyxFQUFFLE9BQU8sRUFBRSxDQUFDLENBQUM7UUFDMUYsU0FBUyxDQUFDLE9BQU8sRUFBRSxDQUFDLENBQUEsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLFNBQVMsQ0FBQSxDQUFDLENBQUM7SUFDN0MsQ0FBQztZQUFTLENBQUM7UUFDUCxRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsR0FBRyxFQUFFLENBQUM7UUFDaEIsT0FBTyxDQUFDLEtBQUssQ0FBQyxDQUFDO1FBQ2YsYUFBYSxFQUFFLENBQUM7SUFDcEIsQ0FBQztBQUNMLENBQUM7QUFFRCxTQUFTLGVBQWUsQ0FBQyxLQUF1Qjs7SUFDNUMsS0FBSyxNQUFNLElBQUksSUFBSSxLQUFLLEVBQUUsQ0FBQztRQUN2QixNQUFNLFFBQVEsR0FBRyxVQUFVLENBQUMsSUFBSSxDQUFDLENBQUMsS0FBSyxFQUFFLEVBQUUsQ0FBQyxLQUFLLENBQUMsSUFBSSxDQUFDLEVBQUUsS0FBSyxJQUFJLENBQUMsRUFBRSxDQUFDLENBQUM7UUFDdkUsSUFBSSxRQUFRO1lBQUUsUUFBUSxDQUFDLElBQUksR0FBRyxFQUFFLEdBQUcsSUFBSSxFQUFFLE9BQU8sRUFBRSxRQUFRLENBQUMsSUFBSSxDQUFDLE9BQU8sRUFBRSxDQUFDOztZQUNyRSxVQUFVLENBQUMsSUFBSSxDQUFDLEVBQUUsSUFBSSxFQUFFLE1BQU0sRUFBRSxrQkFBa0IsQ0FBQyxJQUFJLENBQUMsUUFBUSxDQUFDLEVBQUUsVUFBVSxFQUFFLE9BQU8sQ0FBQyxNQUFBLElBQUksQ0FBQyxRQUFRLENBQUMsYUFBYSwwQ0FBRSxNQUFNLENBQUMsRUFBRSxDQUFDLENBQUM7SUFDeEksQ0FBQztBQUNMLENBQUM7QUFFRCxLQUFLLFVBQVUsZUFBZTs7SUFDMUIsSUFBSSxLQUFLLENBQUMsSUFBSTtRQUFFLE9BQU87SUFDdkIsSUFBSSxRQUFRLElBQUksQ0FBQyxRQUFRLENBQUMsZ0JBQWdCLEVBQUUsQ0FBQztRQUFDLFFBQVEsQ0FBQyxlQUFlLEVBQUUsQ0FBQztRQUFDLE9BQU87SUFBQyxDQUFDO0lBQ25GLE1BQU0sTUFBTSxHQUFHLE9BQU8sQ0FBbUIsYUFBYSxDQUFDLENBQUMsS0FBSyxDQUFDLElBQUksRUFBRSxDQUFDO0lBQ3JFLElBQUksQ0FBQyxNQUFNLEVBQUUsQ0FBQztRQUFDLFNBQVMsQ0FBQywrQkFBK0IsRUFBRSxJQUFJLENBQUMsQ0FBQztRQUFDLE9BQU87SUFBQyxDQUFDO0lBQzFFLG1CQUFtQixFQUFFLENBQUM7SUFDdEIsTUFBTSxRQUFRLEdBQUcsWUFBWSxDQUFDLEtBQUssQ0FBQyxDQUFDO0lBQUMsSUFBSSxRQUFRO1FBQUUsS0FBSyxDQUFDLFFBQVEsR0FBRyxRQUFRLENBQUM7SUFDOUUsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLEtBQUssQ0FBQyxPQUFPLENBQUMsQ0FBQztJQUFDLE9BQU8sQ0FBQyxJQUFJLENBQUMsQ0FBQztJQUN4QyxjQUFjLENBQUMsRUFBRSxLQUFLLEVBQUUsT0FBTyxFQUFFLEtBQUssRUFBRSxJQUFJLEVBQUUsT0FBTyxFQUFFLG1CQUFtQixFQUFFLENBQUMsQ0FBQztJQUM5RSxJQUFJLFFBQTRCLENBQUM7SUFDakMsSUFBSSxDQUFDO1FBQ0QsTUFBTSxxQkFBcUIsRUFBRSxDQUFDO1FBQzlCLE1BQU0sTUFBTSxHQUFHLE1BQU0sT0FBTyxDQUFvQixzQkFBc0IsRUFBRSxNQUFNLENBQUMsQ0FBQztRQUNoRixJQUFJLE1BQU0sQ0FBQyxRQUFRLElBQUksQ0FBQyxNQUFNLENBQUMsS0FBSyxDQUFDLE1BQU0sRUFBRSxDQUFDO1lBQzFDLFVBQVUsR0FBRyxFQUFFLENBQUM7WUFBQyxhQUFhLEdBQUcsU0FBUyxDQUFDO1lBQUMsV0FBVyxHQUFHLFNBQVMsQ0FBQztZQUFDLGFBQWEsR0FBRyxTQUFTLENBQUM7WUFDL0YsY0FBYyxFQUFFLENBQUM7WUFDakIsS0FBSyxDQUFDLFVBQVUsR0FBRyxNQUFBLE1BQU0sQ0FBQyxRQUFRLENBQUMsVUFBVSxtQ0FBSSxLQUFLLENBQUMsVUFBVSxDQUFDO1lBQ2xFLGtCQUFrQixDQUFDLE1BQU0sQ0FBQyxRQUFRLENBQUMsQ0FBQztRQUN4QyxDQUFDO2FBQU0sQ0FBQztZQUNKLGVBQWUsQ0FBQyxNQUFNLENBQUMsS0FBSyxDQUFDLENBQUM7WUFDOUIsV0FBVyxHQUFHLFNBQVMsQ0FBQztZQUFDLGFBQWEsR0FBRyxTQUFTLENBQUM7WUFDbkQsS0FBSyxDQUFDLFVBQVUsR0FBRyxLQUFLLENBQUMsSUFBSSxDQUFDLElBQUksR0FBRyxDQUFDLFVBQVUsQ0FBQyxPQUFPLENBQUMsQ0FBQyxFQUFFLElBQUksRUFBRSxFQUFFLEVBQUUsV0FBQyxPQUFBLE1BQUEsSUFBSSxDQUFDLFFBQVEsQ0FBQyxVQUFVLG1DQUFJLEVBQUUsQ0FBQSxFQUFBLENBQUMsQ0FBQyxHQUFHLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxDQUFDLENBQUMsSUFBSSxDQUFDLEdBQUcsRUFBRSxJQUFJLENBQUMsQ0FBQyxDQUFDLENBQUMsTUFBTSxFQUFFLENBQUMsQ0FBQztZQUNsSixRQUFRLEdBQUcsTUFBQSxNQUFBLE1BQUEsY0FBYyxFQUFFLENBQUMsSUFBSSxDQUFDLENBQUMsRUFBRSxJQUFJLEVBQUUsRUFBRSxFQUFFLENBQUMsSUFBSSxDQUFDLEVBQUUsS0FBSyxhQUFhLENBQUMsMENBQUUsSUFBSSxDQUFDLEVBQUUsbUNBQUksTUFBQSxjQUFjLEVBQUUsQ0FBQyxDQUFDLENBQUMsMENBQUUsSUFBSSxDQUFDLEVBQUUsbUNBQUksTUFBQSxVQUFVLENBQUMsQ0FBQyxDQUFDLDBDQUFFLElBQUksQ0FBQyxFQUFFLENBQUM7WUFDN0ksYUFBYSxHQUFHLFNBQVMsQ0FBQztZQUMxQixjQUFjLEVBQUUsQ0FBQztZQUNqQixPQUFPLENBQW1CLGFBQWEsQ0FBQyxDQUFDLEtBQUssR0FBRyxFQUFFLENBQUM7WUFDcEQsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLFVBQVUsRUFBRSxDQUFDO1lBQ3ZCLFNBQVMsQ0FBQyxPQUFPLE1BQU0sQ0FBQyxLQUFLLE9BQU8sTUFBTSxDQUFDLFVBQVUsQ0FBQyxDQUFDLENBQUMsT0FBTyxNQUFNLENBQUMsVUFBVSxPQUFPLENBQUMsQ0FBQyxDQUFDLEVBQUUsR0FBRyxDQUFDLENBQUM7UUFDckcsQ0FBQztJQUNMLENBQUM7SUFBQyxPQUFPLEtBQUssRUFBRSxDQUFDO1FBQ2IsTUFBTSxPQUFPLEdBQUcsWUFBWSxDQUFDLEtBQUssRUFBRSxPQUFPLENBQUMsQ0FBQztRQUM3QyxJQUFJLENBQUMsQ0FBQSxRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsU0FBUyxDQUFBO1lBQUUsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLElBQUksQ0FBQyxPQUFPLENBQUMsQ0FBQztRQUNsRCxTQUFTLENBQUMsQ0FBQSxRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsU0FBUyxFQUFDLENBQUMsQ0FBQyxjQUFjLENBQUMsQ0FBQyxDQUFDLE9BQU8sRUFBRSxDQUFDLENBQUEsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLFNBQVMsQ0FBQSxDQUFDLENBQUM7SUFDcEYsQ0FBQztZQUFTLENBQUM7UUFDUCxRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsR0FBRyxFQUFFLENBQUM7UUFBQyxPQUFPLENBQUMsS0FBSyxDQUFDLENBQUM7UUFDaEMsSUFBSSxRQUFRO1lBQUUsTUFBTSxhQUFhLENBQUMsUUFBUSxDQUFDLENBQUM7UUFDNUMsV0FBVyxFQUFFLENBQUM7UUFBQyxhQUFhLEVBQUUsQ0FBQztJQUNuQyxDQUFDO0FBQ0wsQ0FBQztBQUVELFNBQVMsaUJBQWlCLENBQUMsS0FBc0I7O0lBQzdDLE1BQU0sTUFBTSxHQUFHLE1BQUEsS0FBSyxDQUFDLE1BQU0sbUNBQUksa0JBQWtCLENBQUMsS0FBSyxDQUFDLElBQUksQ0FBQyxRQUFRLENBQUMsQ0FBQztJQUN2RSxPQUFPLE9BQU8sQ0FBQyxpQkFBaUIsQ0FBQyxNQUFNLENBQUMsQ0FBQyxJQUFJLENBQUMsQ0FBQyxHQUFHLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxDQUFDLFlBQVksQ0FBQyxJQUFJLEVBQUUsTUFBTSxFQUFFLElBQUksQ0FBQyxDQUFDLENBQUM7QUFDbkcsQ0FBQztBQUVELEtBQUssVUFBVSxpQkFBaUIsQ0FBQyxRQUF3QixFQUFFLEdBQWlCO0lBQ3hFLElBQUksS0FBSyxDQUFDLElBQUksSUFBSSxrQkFBa0I7UUFBRSxPQUFPO0lBQzdDLEtBQUssQ0FBQyxRQUFRLEdBQUcsUUFBUSxDQUFDO0lBQzFCLHdCQUF3QixFQUFFLENBQUM7SUFDM0IsbUJBQW1CLEVBQUUsQ0FBQztJQUN0QixNQUFNLE9BQU8sR0FBRyxjQUFjLEVBQUUsQ0FBQyxNQUFNLENBQUMsQ0FBQyxFQUFFLElBQUksRUFBRSxFQUFFLEVBQUUsQ0FBQyxDQUFDLEdBQUcsSUFBSSxHQUFHLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsQ0FBQyxDQUFDO0lBQ2hGLElBQUksQ0FBQyxPQUFPLENBQUMsTUFBTSxFQUFFLENBQUM7UUFBQyxTQUFTLENBQUMsYUFBYSxFQUFFLElBQUksQ0FBQyxDQUFDO1FBQUMsT0FBTztJQUFDLENBQUM7SUFDaEUsTUFBTSxVQUFVLEdBQUcsT0FBTyxDQUFDLElBQUksQ0FBQyxDQUFDLEtBQUssRUFBRSxFQUFFLFdBQUMsT0FBQSxpQkFBaUIsQ0FBQyxNQUFBLEtBQUssQ0FBQyxNQUFNLG1DQUFJLGtCQUFrQixDQUFDLEtBQUssQ0FBQyxJQUFJLENBQUMsUUFBUSxDQUFDLENBQUMsQ0FBQSxFQUFBLENBQUMsQ0FBQztJQUN2SCxJQUFJLFVBQVUsRUFBRSxDQUFDO1FBQUMsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLElBQUksQ0FBQywyQkFBMkIsQ0FBQyxDQUFDO1FBQUMsT0FBTztJQUFDLENBQUM7SUFDeEUsSUFBSSxjQUFjLEVBQUUsQ0FBQyxJQUFJLEVBQUUsQ0FBQztRQUFDLFFBQVEsYUFBUixRQUFRLHVCQUFSLFFBQVEsQ0FBRSxJQUFJLENBQUMsNEJBQTRCLENBQUMsQ0FBQztRQUFDLE9BQU87SUFBQyxDQUFDO0lBQ3BGLGtCQUFrQixHQUFHLElBQUksQ0FBQztJQUFDLGFBQWEsR0FBRyxTQUFTLENBQUM7SUFBQyxrQkFBa0IsR0FBRyxLQUFLLENBQUM7SUFDakYsTUFBTSxRQUFRLEdBQUcsV0FBVyxDQUFDO0lBQzdCLFFBQVEsYUFBUixRQUFRLHVCQUFSLFFBQVEsQ0FBRSxLQUFLLENBQUMsUUFBUSxDQUFDLENBQUM7SUFBQyxPQUFPLENBQUMsSUFBSSxDQUFDLENBQUM7SUFBQyxXQUFXLEVBQUUsQ0FBQztJQUN4RCxjQUFjLENBQUMsRUFBRSxLQUFLLEVBQUUsUUFBUSxFQUFFLEtBQUssRUFBRSxDQUFDLEVBQUUsT0FBTyxFQUFFLFFBQVEsT0FBTyxDQUFDLE1BQU0sT0FBTyxFQUFFLENBQUMsQ0FBQztJQUN0RixJQUFJLENBQUM7UUFDRCxNQUFNLHFCQUFxQixFQUFFLENBQUM7UUFDOUIsTUFBTSxvQkFBb0IsQ0FBQztRQUMzQixJQUFJLGtCQUFrQixFQUFFLENBQUM7WUFDckIseUJBQXlCLENBQUMsRUFBRSxFQUFFLEVBQUUsc0JBQXNCLEVBQUUsT0FBTyxFQUFFLElBQUksRUFBRSxTQUFTLEVBQUUsQ0FBQyxFQUFFLEtBQUssRUFBRSxPQUFPLENBQUMsTUFBTTtnQkFDdEcsS0FBSyxFQUFFLE9BQU8sQ0FBQyxHQUFHLENBQUMsQ0FBQyxFQUFFLElBQUksRUFBRSxFQUFFLEVBQUUsQ0FBQyxDQUFDLEVBQUUsRUFBRSxFQUFFLElBQUksQ0FBQyxFQUFFLEVBQUUsSUFBSSxFQUFFLElBQUksQ0FBQyxJQUFJLEVBQUUsU0FBUyxFQUFFLElBQUksQ0FBQyxTQUFTLEVBQUUsTUFBTSxFQUFFLFNBQVMsRUFBRSxDQUFDLENBQUMsRUFBRSxDQUFDLENBQUM7WUFDMUgsT0FBTztRQUNYLENBQUM7UUFDRCxNQUFNLE1BQU0sR0FBRyxNQUFNLE9BQU8sQ0FBb0IsY0FBYyxFQUFFO1lBQzVELEtBQUssRUFBRSxPQUFPLENBQUMsR0FBRyxDQUFDLENBQUMsS0FBSyxFQUFFLEVBQUUsQ0FBQyxDQUFDLEVBQUUsRUFBRSxFQUFFLEtBQUssQ0FBQyxJQUFJLENBQUMsRUFBRSxFQUFFLFNBQVMsRUFBRSxpQkFBaUIsQ0FBQyxLQUFLLENBQUMsRUFBRSxDQUFDLENBQUMsRUFBRSxRQUFRO1lBQ3JHLGFBQWEsRUFBRSxVQUFVLEVBQUUsZUFBZSxFQUFFLE9BQU8sQ0FBQyxHQUFHLENBQUM7U0FDM0QsQ0FBQyxDQUFDO1FBQ0gsTUFBTSxNQUFNLEdBQUcsR0FBRyxJQUFJLFFBQVEsQ0FBQyxDQUFDLENBQUMsUUFBUSxDQUFDLEtBQUssQ0FBQyxHQUFHLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxXQUFDLE9BQUEsTUFBQSxNQUFNLENBQUMsS0FBSyxDQUFDLElBQUksQ0FBQyxDQUFDLElBQUksRUFBRSxFQUFFLENBQUMsSUFBSSxDQUFDLEVBQUUsS0FBSyxJQUFJLENBQUMsRUFBRSxDQUFDLG1DQUFJLElBQUksQ0FBQSxFQUFBLENBQUMsQ0FBQyxDQUFDLENBQUMsTUFBTSxDQUFDLEtBQUssQ0FBQztRQUN2SSxXQUFXLEdBQUcsRUFBRSxHQUFHLE1BQU0sRUFBRSxLQUFLLEVBQUUsTUFBTSxFQUFFLEtBQUssRUFBRSxNQUFNLENBQUMsTUFBTSxFQUFFLFNBQVMsRUFBRSxNQUFNLENBQUMsTUFBTSxDQUFDLENBQUMsSUFBSSxFQUFFLEVBQUUsQ0FBQyxJQUFJLENBQUMsTUFBTSxLQUFLLFNBQVMsSUFBSSxJQUFJLENBQUMsTUFBTSxLQUFLLFFBQVEsQ0FBQyxDQUFDLE1BQU0sRUFBRSxDQUFDO1FBQ25LLGFBQWEsR0FBRyxTQUFTLENBQUM7UUFBQyxtQkFBbUIsR0FBRyxJQUFJLENBQUM7UUFDdEQsTUFBTSxPQUFPLEdBQUcsTUFBTSxDQUFDLE1BQU0sQ0FBQyxDQUFDLEdBQUcsRUFBRSxJQUFJLEVBQUUsRUFBRSxXQUFDLE9BQUEsR0FBRyxHQUFHLENBQUMsTUFBQSxJQUFJLENBQUMsT0FBTyxtQ0FBSSxDQUFDLENBQUMsQ0FBQSxFQUFBLEVBQUUsQ0FBQyxDQUFDLENBQUM7UUFDM0UsTUFBTSxPQUFPLEdBQUcsTUFBTSxDQUFDLE1BQU0sQ0FBQyxDQUFDLEdBQUcsRUFBRSxJQUFJLEVBQUUsRUFBRSxXQUFDLE9BQUEsR0FBRyxHQUFHLENBQUMsTUFBQSxJQUFJLENBQUMsT0FBTyxtQ0FBSSxDQUFDLENBQUMsQ0FBQSxFQUFBLEVBQUUsQ0FBQyxDQUFDLENBQUM7UUFDM0UsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLFFBQVEsQ0FBQyxFQUFFLE9BQU8sRUFBRSxPQUFPLEVBQUUsUUFBUSxFQUFFLE1BQU0sQ0FBQyxPQUFPLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxXQUFDLE9BQUEsTUFBQSxJQUFJLENBQUMsUUFBUSxtQ0FBSSxFQUFFLENBQUEsRUFBQSxDQUFDLEVBQUUsQ0FBQyxDQUFDO1FBQ2xHLFNBQVMsQ0FBQyxXQUFXLE1BQU0sQ0FBQyxNQUFNLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxDQUFDLElBQUksQ0FBQyxNQUFNLEtBQUssU0FBUyxDQUFDLENBQUMsTUFBTSxTQUFTLE1BQU0sQ0FBQyxNQUFNLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxDQUFDLElBQUksQ0FBQyxNQUFNLEtBQUssUUFBUSxDQUFDLENBQUMsTUFBTSxLQUFLLENBQUMsQ0FBQztJQUMxSixDQUFDO0lBQUMsT0FBTyxLQUFLLEVBQUUsQ0FBQztRQUNiLE1BQU0sT0FBTyxHQUFHLFlBQVksQ0FBQyxLQUFLLEVBQUUsU0FBUyxDQUFDLENBQUM7UUFDL0MsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLElBQUksQ0FBQyxPQUFPLENBQUMsQ0FBQztRQUFDLFNBQVMsQ0FBQyxPQUFPLEVBQUUsSUFBSSxDQUFDLENBQUM7SUFDdEQsQ0FBQztZQUFTLENBQUM7UUFDUCxrQkFBa0IsR0FBRyxLQUFLLENBQUM7UUFBQyxRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsR0FBRyxFQUFFLENBQUM7UUFBQyxPQUFPLENBQUMsS0FBSyxDQUFDLENBQUM7UUFBQyxXQUFXLEVBQUUsQ0FBQztRQUFDLGFBQWEsRUFBRSxDQUFDO0lBQ2hHLENBQUM7QUFDTCxDQUFDO0FBRUQsS0FBSyxVQUFVLFVBQVUsQ0FBQyxNQUE0QjtJQUNsRCxJQUFJLEtBQUssQ0FBQyxJQUFJLElBQUksQ0FBQyxXQUFXO1FBQUUsT0FBTztJQUN2QyxNQUFNLFFBQVEsR0FBRyxZQUFZLEVBQUUsQ0FBQztJQUFDLElBQUksQ0FBQyxRQUFRO1FBQUUsT0FBTztJQUN2RCxNQUFNLEdBQUcsR0FBRyxJQUFJLEdBQUcsQ0FBQyxXQUFXLENBQUMsS0FBSyxDQUFDLE1BQU0sQ0FBQyxDQUFDLElBQUksRUFBRSxFQUFFLENBQUMsSUFBSSxDQUFDLE1BQU0sS0FBSyxNQUFNLENBQUMsQ0FBQyxHQUFHLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsQ0FBQyxDQUFDO0lBQ3ZHLE1BQU0saUJBQWlCLENBQUMsUUFBUSxFQUFFLEdBQUcsQ0FBQyxDQUFDO0FBQzNDLENBQUM7QUFFRCxTQUFTLHlCQUF5QixDQUFDLE1BQXlCO0lBQ3hELFdBQVcsR0FBRyxNQUFNLENBQUM7SUFBQyxhQUFhLEdBQUcsU0FBUyxDQUFDO0lBQ2hELFFBQVEsYUFBUixRQUFRLHVCQUFSLFFBQVEsQ0FBRSxRQUFRLENBQUM7UUFDZixPQUFPLEVBQUUsTUFBTSxDQUFDLEtBQUssQ0FBQyxNQUFNLENBQUMsQ0FBQyxHQUFHLEVBQUUsSUFBSSxFQUFFLEVBQUUsV0FBQyxPQUFBLEdBQUcsR0FBRyxDQUFDLE1BQUEsSUFBSSxDQUFDLE9BQU8sbUNBQUksQ0FBQyxDQUFDLENBQUEsRUFBQSxFQUFFLENBQUMsQ0FBQztRQUN6RSxPQUFPLEVBQUUsTUFBTSxDQUFDLEtBQUssQ0FBQyxNQUFNLENBQUMsQ0FBQyxHQUFHLEVBQUUsSUFBSSxFQUFFLEVBQUUsV0FBQyxPQUFBLEdBQUcsR0FBRyxDQUFDLE1BQUEsSUFBSSxDQUFDLE9BQU8sbUNBQUksQ0FBQyxDQUFDLENBQUEsRUFBQSxFQUFFLENBQUMsQ0FBQztRQUN6RSxRQUFRLEVBQUUsTUFBTSxDQUFDLEtBQUssQ0FBQyxPQUFPLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxXQUFDLE9BQUEsTUFBQSxJQUFJLENBQUMsUUFBUSxtQ0FBSSxFQUFFLENBQUEsRUFBQSxDQUFDO0tBQ2hFLENBQUMsQ0FBQztJQUNILFdBQVcsRUFBRSxDQUFDO0FBQ2xCLENBQUM7QUFFRCxTQUFTLGtCQUFrQjtJQUN2QixrQkFBa0IsR0FBRyxVQUFVLENBQUMsS0FBSyxJQUFJLEVBQUU7UUFDdkMsSUFBSSxDQUFDLFNBQVM7WUFBRSxPQUFPO1FBQ3ZCLElBQUksQ0FBQztZQUNELE1BQU0sU0FBUyxHQUFHLE1BQU0sT0FBTyxDQUFhLGlCQUFpQixDQUFDLENBQUM7WUFDL0QsSUFBSSxTQUFTLENBQUMsT0FBTyxFQUFFLENBQUM7Z0JBQ3BCLGFBQWEsR0FBRyxTQUFTLENBQUMsT0FBTyxDQUFDO2dCQUFDLGtCQUFrQixFQUFFLENBQUM7Z0JBQUMsa0JBQWtCLEVBQUUsQ0FBQztnQkFBQyxPQUFPO1lBQzFGLENBQUM7WUFDRCxRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsR0FBRyxFQUFFLENBQUM7WUFBQyxPQUFPLENBQUMsS0FBSyxDQUFDLENBQUM7WUFDaEMsSUFBSSxTQUFTLENBQUMsVUFBVTtnQkFBRSx5QkFBeUIsQ0FBQyxTQUFTLENBQUMsVUFBVSxDQUFDLENBQUM7O2dCQUNyRSxRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsSUFBSSxDQUFDLDhCQUE4QixDQUFDLENBQUM7UUFDeEQsQ0FBQztRQUFDLE9BQU8sS0FBSyxFQUFFLENBQUM7WUFDYixRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsR0FBRyxFQUFFLENBQUM7WUFBQyxPQUFPLENBQUMsS0FBSyxDQUFDLENBQUM7WUFBQyxRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsSUFBSSxDQUFDLFlBQVksQ0FBQyxLQUFLLEVBQUUsYUFBYSxDQUFDLENBQUMsQ0FBQztRQUN4RixDQUFDO0lBQ0wsQ0FBQyxFQUFFLEdBQUcsQ0FBQyxDQUFDO0FBQ1osQ0FBQztBQUVELEtBQUssVUFBVSxnQkFBZ0IsQ0FBQyxNQUFxQyxRQUFROztJQUN6RSxJQUFJLEtBQUssQ0FBQyxJQUFJO1FBQUUsT0FBTztJQUN2QixJQUFJLENBQUM7UUFDRCxNQUFNLE1BQU0sR0FBRyxNQUFNLE9BQU8sQ0FBc0IsbUJBQW1CLENBQUMsQ0FBQztRQUN2RSxJQUFJLE1BQU0sRUFBRSxDQUFDO1lBQ1QsaUJBQWlCLGFBQWpCLGlCQUFpQix1QkFBakIsaUJBQWlCLENBQUUsSUFBSSxDQUFDLE1BQU0sQ0FBQyxDQUFDO1lBQ2hDLE1BQU0sS0FBSyxHQUFHLENBQUMsUUFBUSxFQUFFLE9BQU8sRUFBRSxRQUFRLENBQUMsQ0FBQyxPQUFPLENBQUMsR0FBRyxDQUFDLENBQUM7WUFDekQsSUFBSSxLQUFLLEdBQUcsQ0FBQztnQkFBRSxNQUFBLE9BQU8sQ0FBQyx1QkFBdUIsQ0FBQyxDQUFDLGdCQUFnQixDQUFvQixxQkFBcUIsQ0FBQyxDQUFDLEtBQUssQ0FBQywwQ0FBRSxLQUFLLEVBQUUsQ0FBQztRQUMvSCxDQUFDOztZQUFNLFNBQVMsQ0FBQywwQkFBMEIsQ0FBQyxDQUFDO0lBQ2pELENBQUM7SUFBQyxPQUFPLEtBQUssRUFBRSxDQUFDO1FBQUMsU0FBUyxDQUFDLFlBQVksQ0FBQyxLQUFLLEVBQUUsV0FBVyxDQUFDLEVBQUUsSUFBSSxDQUFDLENBQUM7SUFBQyxDQUFDO0FBQzFFLENBQUM7QUFFRCxTQUFTLFVBQVU7SUFDZixPQUFPLENBQUMscUJBQXFCLENBQUMsQ0FBQyxnQkFBZ0IsQ0FBQyxPQUFPLEVBQUUsR0FBRyxFQUFFLEdBQUcsS0FBSyxnQkFBZ0IsRUFBRSxDQUFDLENBQUMsQ0FBQyxDQUFDLENBQUM7SUFDN0YsT0FBTyxDQUFDLGFBQWEsQ0FBQyxDQUFDLGdCQUFnQixDQUFDLE9BQU8sRUFBRSxLQUFLLElBQUksRUFBRTtRQUN4RCxNQUFNLEtBQUssR0FBRyxPQUFPLENBQW1CLGNBQWMsQ0FBQyxDQUFDO1FBQ3hELElBQUksQ0FBQyxLQUFLLENBQUMsS0FBSyxDQUFDLElBQUksRUFBRSxFQUFFLENBQUM7WUFDdEIsU0FBUyxDQUFDLGtCQUFrQixFQUFFLElBQUksQ0FBQyxDQUFDO1lBQ3BDLE9BQU87UUFDWCxDQUFDO1FBQ0QsSUFBSSxLQUFLLEdBQUcsS0FBSyxDQUFDO1FBQ2xCLE9BQU8sQ0FBQyxJQUFJLENBQUMsQ0FBQztRQUNkLElBQUksQ0FBQztZQUNELE1BQU0sS0FBSyxHQUFHLE1BQU0sT0FBTyxDQUFNLFdBQVcsRUFBRSxLQUFLLENBQUMsS0FBSyxDQUFDLENBQUM7WUFDM0QsS0FBSyxDQUFDLEtBQUssR0FBRyxFQUFFLENBQUM7WUFDakIsYUFBYSxDQUFDLEtBQUssQ0FBQyxDQUFDO1lBQ3JCLEtBQUssR0FBRyxJQUFJLENBQUM7WUFDYixTQUFTLENBQUMsS0FBSyxDQUFDLFVBQVUsQ0FBQyxDQUFDLENBQUMsaUJBQWlCLENBQUMsQ0FBQyxDQUFDLGlCQUFpQixDQUFDLENBQUM7UUFDeEUsQ0FBQztRQUFDLE9BQU8sS0FBSyxFQUFFLENBQUM7WUFDYixTQUFTLENBQUMsS0FBSyxZQUFZLEtBQUssQ0FBQyxDQUFDLENBQUMsS0FBSyxDQUFDLE9BQU8sQ0FBQyxDQUFDLENBQUMsT0FBTyxFQUFFLElBQUksQ0FBQyxDQUFDO1FBQ3RFLENBQUM7Z0JBQVMsQ0FBQztZQUNQLE9BQU8sQ0FBQyxLQUFLLENBQUMsQ0FBQztZQUNmLElBQUksS0FBSztnQkFBRSxRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsZ0JBQWdCLEVBQUUsQ0FBQztRQUM1QyxDQUFDO0lBQ0wsQ0FBQyxDQUFDLENBQUM7SUFFSCxPQUFPLENBQUMsZUFBZSxDQUFDLENBQUMsZ0JBQWdCLENBQUMsT0FBTyxFQUFFLEtBQUssSUFBSSxFQUFFO1FBQzFELE9BQU8sQ0FBQyxJQUFJLENBQUMsQ0FBQztRQUNkLElBQUksQ0FBQztZQUNELE1BQU0sTUFBTSxHQUFHLE1BQU0sT0FBTyxDQUFxQixjQUFjLENBQUMsQ0FBQztZQUNqRSxTQUFTLENBQUMsVUFBVSxNQUFNLENBQUMsTUFBTSxFQUFFLENBQUMsQ0FBQztRQUN6QyxDQUFDO1FBQUMsT0FBTyxLQUFLLEVBQUUsQ0FBQztZQUNiLFNBQVMsQ0FBQyxLQUFLLFlBQVksS0FBSyxDQUFDLENBQUMsQ0FBQyxLQUFLLENBQUMsT0FBTyxDQUFDLENBQUMsQ0FBQyxPQUFPLEVBQUUsSUFBSSxDQUFDLENBQUM7UUFDdEUsQ0FBQztnQkFBUyxDQUFDO1lBQ1AsT0FBTyxDQUFDLEtBQUssQ0FBQyxDQUFDO1FBQ25CLENBQUM7SUFDTCxDQUFDLENBQUMsQ0FBQztJQUVILE9BQU8sQ0FBQyxjQUFjLENBQUMsQ0FBQyxnQkFBZ0IsQ0FBQyxPQUFPLEVBQUUsS0FBSyxJQUFJLEVBQUU7UUFDekQsTUFBTSxLQUFLLEdBQUcsTUFBTSxPQUFPLENBQU0sYUFBYSxDQUFDLENBQUM7UUFDaEQsYUFBYSxDQUFDLEtBQUssQ0FBQyxDQUFDO1FBQ3JCLFNBQVMsQ0FBQyxrQkFBa0IsQ0FBQyxDQUFDO0lBQ2xDLENBQUMsQ0FBQyxDQUFDO0lBRUgsT0FBTyxDQUFDLG1CQUFtQixDQUFDLENBQUMsZ0JBQWdCLENBQUMsT0FBTyxFQUFFLEtBQUssSUFBSSxFQUFFOztRQUM5RCxNQUFNLE1BQU0sR0FBRyxlQUFlLEVBQUUsQ0FBQztRQUNqQyxJQUFJLENBQUMsTUFBTTtZQUFFLE9BQU87UUFDcEIsb0JBQW9CLEVBQUUsQ0FBQztRQUN2QixPQUFPLENBQUMsSUFBSSxDQUFDLENBQUM7UUFDZCxJQUFJLENBQUM7WUFDRCxNQUFNLFFBQVEsR0FBRyxNQUFNLE9BQU8sQ0FBcUIsa0JBQWtCLEVBQUUsTUFBTSxDQUFDLENBQUM7WUFDL0UsTUFBTSxNQUFNLEdBQUcsT0FBTyxDQUFvQixpQkFBaUIsQ0FBQyxDQUFDO1lBQzdELE1BQU0sQ0FBQyxlQUFlLEVBQUUsQ0FBQztZQUN6QixLQUFLLE1BQU0sSUFBSSxJQUFJLFFBQVEsQ0FBQyxZQUFZLEVBQUUsQ0FBQztnQkFDdkMsTUFBTSxNQUFNLEdBQUcsUUFBUSxDQUFDLGFBQWEsQ0FBQyxRQUFRLENBQUMsQ0FBQztnQkFDaEQsTUFBTSxDQUFDLEtBQUssR0FBRyxJQUFJLENBQUMsTUFBTSxDQUFDO2dCQUMzQixNQUFNLENBQUMsV0FBVyxHQUFHLElBQUksQ0FBQyxLQUFLO29CQUMzQixDQUFDLENBQUMsR0FBRyxJQUFJLENBQUMsSUFBSSxTQUFTO29CQUN2QixDQUFDLENBQUMsR0FBRyxJQUFJLENBQUMsSUFBSSxNQUFNLE1BQUEsSUFBSSxDQUFDLFVBQVUsbUNBQUksV0FBVyxFQUFFLENBQUM7Z0JBQ3pELE1BQU0sQ0FBQyxRQUFRLEdBQUcsT0FBTyxDQUFDLElBQUksQ0FBQyxLQUFLLENBQUMsQ0FBQztnQkFDdEMsTUFBTSxDQUFDLE1BQU0sQ0FBQyxNQUFNLENBQUMsQ0FBQztZQUMxQixDQUFDO1lBQ0QsTUFBTSxDQUFDLEtBQUssR0FBRyxNQUFBLE1BQUEsUUFBUSxDQUFDLGNBQWMsbUNBQy9CLE1BQUEsUUFBUSxDQUFDLFlBQVksQ0FBQyxJQUFJLENBQUMsQ0FBQyxJQUFJLEVBQUUsRUFBRSxDQUFDLENBQUMsSUFBSSxDQUFDLEtBQUssQ0FBQywwQ0FBRSxNQUFNLG1DQUN6RCxFQUFFLENBQUM7WUFDVixNQUFNLENBQUMsUUFBUSxHQUFHLFFBQVEsQ0FBQyxZQUFZLENBQUMsTUFBTSxLQUFLLENBQUMsQ0FBQztZQUNyRCxPQUFPLENBQUMsb0JBQW9CLENBQUMsQ0FBQyxXQUFXLEdBQUcsUUFBUSxDQUFDLFlBQVksQ0FBQyxNQUFNO2dCQUNwRSxDQUFDLENBQUMsT0FBTyxRQUFRLENBQUMsWUFBWSxDQUFDLE1BQU0sMkJBQTJCLFFBQVEsQ0FBQyxZQUFZLGVBQWU7Z0JBQ3BHLENBQUMsQ0FBQyxvQkFBb0IsQ0FBQztRQUMvQixDQUFDO1FBQUMsT0FBTyxLQUFLLEVBQUUsQ0FBQztZQUNiLFNBQVMsQ0FBQyxZQUFZLENBQUMsS0FBSyxFQUFFLGtCQUFrQixDQUFDLEVBQUUsSUFBSSxDQUFDLENBQUM7UUFDN0QsQ0FBQztnQkFBUyxDQUFDO1lBQ1AsT0FBTyxDQUFDLEtBQUssQ0FBQyxDQUFDO1FBQ25CLENBQUM7SUFDTCxDQUFDLENBQUMsQ0FBQztJQUVILE9BQU8sQ0FBQyxpQkFBaUIsQ0FBQyxDQUFDLGdCQUFnQixDQUFDLFFBQVEsRUFBRSxHQUFHLEVBQUU7UUFDdkQsb0JBQW9CLEVBQUUsQ0FBQztRQUN2QixPQUFPLENBQW9CLG9CQUFvQixDQUFDLENBQUMsUUFBUTtZQUNyRCxPQUFPLENBQW9CLGlCQUFpQixDQUFDLENBQUMsS0FBSyxLQUFLLEVBQUUsQ0FBQztJQUNuRSxDQUFDLENBQUMsQ0FBQztJQUVILE9BQU8sQ0FBQyxvQkFBb0IsQ0FBQyxDQUFDLGdCQUFnQixDQUFDLE9BQU8sRUFBRSxLQUFLLElBQUksRUFBRTtRQUMvRCxNQUFNLE1BQU0sR0FBRyxlQUFlLEVBQUUsQ0FBQztRQUNqQyxNQUFNLE1BQU0sR0FBRyxPQUFPLENBQW9CLGlCQUFpQixDQUFDLENBQUMsS0FBSyxDQUFDO1FBQ25FLElBQUksQ0FBQyxNQUFNLElBQUksQ0FBQyxNQUFNO1lBQUUsT0FBTztRQUMvQixvQkFBb0IsRUFBRSxDQUFDO1FBQ3ZCLE9BQU8sQ0FBQyxJQUFJLENBQUMsQ0FBQztRQUNkLElBQUksQ0FBQztZQUNELHNCQUFzQixDQUFDLE1BQU0sT0FBTyxDQUFzQixtQkFBbUIsRUFBRSxNQUFNLEVBQUUsTUFBTSxDQUFDLENBQUMsQ0FBQztRQUNwRyxDQUFDO1FBQUMsT0FBTyxLQUFLLEVBQUUsQ0FBQztZQUNiLFNBQVMsQ0FBQyxZQUFZLENBQUMsS0FBSyxFQUFFLGtCQUFrQixDQUFDLEVBQUUsSUFBSSxDQUFDLENBQUM7UUFDN0QsQ0FBQztnQkFBUyxDQUFDO1lBQ1AsT0FBTyxDQUFDLEtBQUssQ0FBQyxDQUFDO1FBQ25CLENBQUM7SUFDTCxDQUFDLENBQUMsQ0FBQztJQUVILE9BQU8sQ0FBQyxpQkFBaUIsQ0FBQyxDQUFDLGdCQUFnQixDQUFDLE9BQU8sRUFBRSxLQUFLLElBQUksRUFBRTtRQUM1RCxJQUFJLENBQUMsa0JBQWtCO1lBQUUsT0FBTztRQUNoQyxNQUFNLEtBQUssR0FBRyxrQkFBa0IsQ0FBQztRQUNqQyxvQkFBb0IsRUFBRSxDQUFDO1FBQ3ZCLE9BQU8sQ0FBQyxJQUFJLENBQUMsQ0FBQztRQUNkLElBQUksQ0FBQztZQUNELE1BQU0sTUFBTSxHQUFHLE1BQU0sT0FBTyxDQUErQyxnQkFBZ0IsRUFBRSxLQUFLLENBQUMsQ0FBQztZQUNwRyxPQUFPLENBQUMsb0JBQW9CLENBQUMsQ0FBQyxXQUFXLEdBQUcsNEJBQTRCLE1BQU0sQ0FBQyxVQUFVLGNBQWMsTUFBTSxDQUFDLFlBQVksY0FBYyxDQUFDO1lBQ3pJLFNBQVMsQ0FBQyx5QkFBeUIsQ0FBQyxDQUFDO1FBQ3pDLENBQUM7UUFBQyxPQUFPLEtBQUssRUFBRSxDQUFDO1lBQ2IsU0FBUyxDQUFDLFlBQVksQ0FBQyxLQUFLLEVBQUUscUJBQXFCLENBQUMsRUFBRSxJQUFJLENBQUMsQ0FBQztRQUNoRSxDQUFDO2dCQUFTLENBQUM7WUFDUCxPQUFPLENBQUMsS0FBSyxDQUFDLENBQUM7UUFDbkIsQ0FBQztJQUNMLENBQUMsQ0FBQyxDQUFDO0lBRUgsT0FBTyxDQUFDLGtCQUFrQixDQUFDLENBQUMsZ0JBQWdCLENBQUMsT0FBTyxFQUFFLEtBQUssSUFBSSxFQUFFO1FBQzdELElBQUksQ0FBQyxxQkFBcUI7WUFBRSxPQUFPO1FBQ25DLE1BQU0sS0FBSyxHQUFHLHFCQUFxQixDQUFDO1FBQ3BDLG9CQUFvQixFQUFFLENBQUM7UUFDdkIsT0FBTyxDQUFDLElBQUksQ0FBQyxDQUFDO1FBQ2QsSUFBSSxDQUFDO1lBQ0QsTUFBTSxPQUFPLEdBQUcsTUFBTSxPQUFPLENBQWlELGlCQUFpQixFQUFFLEtBQUssQ0FBQyxDQUFDO1lBQ3hHLE9BQU8sQ0FBQyxvQkFBb0IsQ0FBQyxDQUFDLFdBQVcsR0FBRyxXQUFXLE9BQU8sQ0FBQyxLQUFLLGVBQWUsT0FBTyxDQUFDLG1CQUFtQixxQkFBcUIsQ0FBQztZQUNwSSxTQUFTLENBQUMsNEJBQTRCLENBQUMsQ0FBQztRQUM1QyxDQUFDO1FBQUMsT0FBTyxLQUFLLEVBQUUsQ0FBQztZQUNiLFNBQVMsQ0FBQyxZQUFZLENBQUMsS0FBSyxFQUFFLHdCQUF3QixDQUFDLEVBQUUsSUFBSSxDQUFDLENBQUM7UUFDbkUsQ0FBQztnQkFBUyxDQUFDO1lBQ1AsT0FBTyxDQUFDLEtBQUssQ0FBQyxDQUFDO1FBQ25CLENBQUM7SUFDTCxDQUFDLENBQUMsQ0FBQztJQUVILE9BQU8sQ0FBQyxtQkFBbUIsQ0FBQyxDQUFDLGdCQUFnQixDQUFDLE9BQU8sRUFBRSxHQUFHLEVBQUUsQ0FBQyxPQUFPLENBQUMsa0JBQWtCLENBQUMsQ0FBQyxDQUFDO0lBRTFGLE9BQU8sQ0FBQyxpQkFBaUIsQ0FBQyxDQUFDLGdCQUFnQixDQUFDLE9BQU8sRUFBRSxLQUFLLElBQUksRUFBRTtRQUM1RCxJQUFJLEtBQUssQ0FBQyxJQUFJO1lBQUUsT0FBTztRQUN2QixNQUFNLFNBQVMsR0FBRyxpQkFBaUIsQ0FBQztRQUNwQyxpQkFBaUIsR0FBRyxLQUFLLENBQUM7UUFDMUIsSUFBSSxRQUFRLElBQUksQ0FBQyxRQUFRLENBQUMsZ0JBQWdCLEVBQUUsQ0FBQztZQUN6QyxRQUFRLENBQUMsZUFBZSxFQUFFLENBQUM7WUFDM0IsT0FBTztRQUNYLENBQUM7UUFDRCxJQUFJLFVBQVUsQ0FBQyxNQUFNLElBQUksQ0FBQyxTQUFTLEVBQUUsQ0FBQztZQUNsQyxNQUFNLFFBQVEsR0FBRyxjQUFjLEVBQUUsQ0FBQztZQUNsQyxJQUFJLENBQUMsUUFBUSxDQUFDLE1BQU07Z0JBQUUsT0FBTztZQUM3QixNQUFNLGFBQWEsQ0FBQyxRQUFRLENBQUMsSUFBSSxDQUFDLENBQUMsRUFBRSxJQUFJLEVBQUUsRUFBRSxFQUFFLENBQUMsSUFBSSxDQUFDLEVBQUUsS0FBSyxhQUFhLENBQUMsQ0FBQyxDQUFDLENBQUMsYUFBYyxDQUFDLENBQUMsQ0FBQyxRQUFRLENBQUMsQ0FBQyxDQUFDLENBQUMsSUFBSSxDQUFDLEVBQUUsRUFBRSxJQUFJLENBQUMsQ0FBQztZQUN6SCxPQUFPO1FBQ1gsQ0FBQztRQUNELElBQUksU0FBUyxJQUFJLFVBQVUsQ0FBQyxNQUFNLEVBQUUsQ0FBQztZQUNqQyxNQUFNLE1BQU0sR0FBRyxVQUFVLENBQUMsSUFBSSxDQUFDLENBQUMsRUFBRSxJQUFJLEVBQUUsRUFBRSxFQUFFLENBQUMsSUFBSSxDQUFDLEVBQUUsS0FBSyxhQUFhLENBQUMsQ0FBQztZQUN4RSxJQUFJLE1BQU07Z0JBQUUsT0FBTyxDQUFtQixhQUFhLENBQUMsQ0FBQyxLQUFLLEdBQUcsTUFBTSxDQUFDLElBQUksQ0FBQyxTQUFTLENBQUM7UUFDdkYsQ0FBQztRQUNELElBQUksQ0FBQyxTQUFTLEtBQUksUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLGVBQWUsRUFBRSxDQUFBLEVBQUUsQ0FBQztZQUM1QyxRQUFRLENBQUMsUUFBUSxDQUFDLENBQUMsQ0FBQyxDQUFDO1lBQ3JCLE9BQU87UUFDWCxDQUFDO1FBQ0QsTUFBTSxlQUFlLEVBQUUsQ0FBQztJQUM1QixDQUFDLENBQUMsQ0FBQztJQUNILE9BQU8sQ0FBQyxtQkFBbUIsQ0FBQyxDQUFDLGdCQUFnQixDQUFDLE9BQU8sRUFBRSxlQUFlLENBQUMsQ0FBQztJQUN4RSxPQUFPLENBQUMsa0JBQWtCLENBQUMsQ0FBQyxnQkFBZ0IsQ0FBQyxPQUFPLEVBQUUsR0FBRyxFQUFFLENBQUMsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLFFBQVEsQ0FBQyxDQUFDLENBQUMsQ0FBQyxDQUFDO0lBQ25GLE9BQU8sQ0FBQyxtQkFBbUIsQ0FBQyxDQUFDLGdCQUFnQixDQUFDLE9BQU8sRUFBRSxHQUFHLEVBQUU7UUFDeEQsSUFBSSxLQUFLLENBQUMsSUFBSTtZQUFFLE9BQU87UUFDdkIsTUFBTSxTQUFTLEdBQUcsZUFBZSxFQUFFLENBQUM7UUFDcEMsTUFBTSxPQUFPLEdBQUcsY0FBYyxFQUFFLENBQUMsTUFBTSxLQUFLLFNBQVMsQ0FBQyxNQUFNLENBQUM7UUFDN0QsU0FBUyxDQUFDLE9BQU8sQ0FBQyxDQUFDLEVBQUUsSUFBSSxFQUFFLEVBQUUsRUFBRSxHQUFHLElBQUksQ0FBQyxPQUFPLEdBQUcsT0FBTyxDQUFDLENBQUMsQ0FBQyxDQUFDLENBQUM7UUFDN0QsY0FBYyxFQUFFLENBQUM7UUFBQyxXQUFXLEVBQUUsQ0FBQztRQUFDLGFBQWEsRUFBRSxDQUFDO1FBQUMsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLE1BQU0sRUFBRSxDQUFDO0lBQ3pFLENBQUMsQ0FBQyxDQUFDO0lBQ0gsT0FBTyxDQUFDLHFCQUFxQixDQUFDLENBQUMsZ0JBQWdCLENBQUMsT0FBTyxFQUFFLEdBQUcsRUFBRSxDQUFDLFVBQVUsQ0FBQyxRQUFRLENBQUMsQ0FBQyxDQUFDO0lBQ3JGLE9BQU8sQ0FBQyx1QkFBdUIsQ0FBQyxDQUFDLGdCQUFnQixDQUFDLE9BQU8sRUFBRSxHQUFHLEVBQUUsQ0FBQyxVQUFVLENBQUMsU0FBUyxDQUFDLENBQUMsQ0FBQztJQUN4RixPQUFPLENBQUMsbUJBQW1CLENBQUMsQ0FBQyxnQkFBZ0IsQ0FBQyxPQUFPLEVBQUUsR0FBRyxFQUFFO1FBQ3hELElBQUksS0FBSyxDQUFDLElBQUk7WUFBRSxPQUFPO1FBQ3ZCLGlCQUFpQixHQUFHLElBQUksQ0FBQztRQUN6QixPQUFPLENBQW9CLGlCQUFpQixDQUFDLENBQUMsS0FBSyxFQUFFLENBQUM7SUFDMUQsQ0FBQyxDQUFDLENBQUM7SUFFSCxPQUFPLENBQW1CLGFBQWEsQ0FBQyxDQUFDLGdCQUFnQixDQUFDLFNBQVMsRUFBRSxDQUFDLEtBQUssRUFBRSxFQUFFO1FBQzNFLElBQUksS0FBSyxDQUFDLEdBQUcsS0FBSyxPQUFPLEVBQUUsQ0FBQztZQUN4QixPQUFPLENBQW9CLG1CQUFtQixDQUFDLENBQUMsS0FBSyxFQUFFLENBQUM7UUFDNUQsQ0FBQztJQUNMLENBQUMsQ0FBQyxDQUFDO0lBQ0gsT0FBTyxDQUFtQixhQUFhLENBQUMsQ0FBQyxnQkFBZ0IsQ0FBQyxPQUFPLEVBQUUsb0JBQW9CLENBQUMsQ0FBQztJQUN6RixPQUFPLENBQUMsb0JBQW9CLENBQUMsQ0FBQyxnQkFBZ0IsQ0FBQyxPQUFPLEVBQUUsS0FBSyxJQUFJLEVBQUU7UUFDL0QsSUFBSSxDQUFDO1lBQ0QsTUFBTSxPQUFPLEdBQUcsT0FBTyxDQUFtQixlQUFlLENBQUMsQ0FBQyxLQUFLLENBQUM7WUFDakUsTUFBTSxNQUFNLEdBQUcsTUFBTSxPQUFPLENBQ3hCLG1CQUFtQixFQUNuQixPQUFPLENBQ1YsQ0FBQztZQUNGLElBQUksQ0FBQyxNQUFNLEVBQUUsQ0FBQztnQkFDVixPQUFPO1lBQ1gsQ0FBQztZQUNELE1BQU0sS0FBSyxHQUFHLE9BQU8sQ0FBbUIsZUFBZSxDQUFDLENBQUM7WUFDekQsS0FBSyxDQUFDLEtBQUssR0FBRyxNQUFNLENBQUMsTUFBTSxDQUFDO1lBQzVCLEtBQUssQ0FBQyxLQUFLLEdBQUcsTUFBTSxDQUFDLFlBQVksQ0FBQztZQUNsQyxNQUFNLFFBQVEsR0FBRyxZQUFZLENBQUMsS0FBSyxDQUFDLENBQUM7WUFDckMsSUFBSSxRQUFRLEVBQUUsQ0FBQztnQkFDWCxNQUFNLG9CQUFvQixDQUFDLFFBQVEsQ0FBQyxDQUFDO1lBQ3pDLENBQUM7WUFDRCxTQUFTLENBQUMsZ0JBQWdCLE1BQU0sQ0FBQyxNQUFNLEVBQUUsQ0FBQyxDQUFDO1FBQy9DLENBQUM7UUFBQyxPQUFPLEtBQUssRUFBRSxDQUFDO1lBQ2IsU0FBUyxDQUFDLEtBQUssWUFBWSxLQUFLLENBQUMsQ0FBQyxDQUFDLEtBQUssQ0FBQyxPQUFPLENBQUMsQ0FBQyxDQUFDLFdBQVcsRUFBRSxJQUFJLENBQUMsQ0FBQztRQUMxRSxDQUFDO0lBQ0wsQ0FBQyxDQUFDLENBQUM7SUFDSCxPQUFPLENBQUMscUJBQXFCLENBQUMsQ0FBQyxnQkFBZ0IsQ0FBQyxPQUFPLEVBQUUsS0FBSyxJQUFJLEVBQUU7UUFDaEUsSUFBSSxDQUFDO1lBQ0QsTUFBTSxPQUFPLEdBQUcsT0FBTyxDQUFtQixnQkFBZ0IsQ0FBQyxDQUFDLEtBQUssQ0FBQztZQUNsRSxNQUFNLE1BQU0sR0FBRyxNQUFNLE9BQU8sQ0FDeEIsb0JBQW9CLEVBQ3BCLE9BQU8sQ0FDVixDQUFDO1lBQ0YsSUFBSSxDQUFDLE1BQU0sRUFBRSxDQUFDO2dCQUNWLE9BQU87WUFDWCxDQUFDO1lBQ0QsTUFBTSxLQUFLLEdBQUcsT0FBTyxDQUFtQixnQkFBZ0IsQ0FBQyxDQUFDO1lBQzFELEtBQUssQ0FBQyxLQUFLLEdBQUcsTUFBTSxDQUFDLE1BQU0sQ0FBQztZQUM1QixLQUFLLENBQUMsS0FBSyxHQUFHLE1BQU0sQ0FBQyxZQUFZLENBQUM7WUFDbEMsTUFBTSxRQUFRLEdBQUcsWUFBWSxDQUFDLEtBQUssQ0FBQyxDQUFDO1lBQ3JDLElBQUksUUFBUSxFQUFFLENBQUM7Z0JBQ1gsTUFBTSxvQkFBb0IsQ0FBQyxRQUFRLENBQUMsQ0FBQztZQUN6QyxDQUFDO1lBQ0QsU0FBUyxDQUFDLGlCQUFpQixNQUFNLENBQUMsTUFBTSxFQUFFLENBQUMsQ0FBQztRQUNoRCxDQUFDO1FBQUMsT0FBTyxLQUFLLEVBQUUsQ0FBQztZQUNiLFNBQVMsQ0FBQyxLQUFLLFlBQVksS0FBSyxDQUFDLENBQUMsQ0FBQyxLQUFLLENBQUMsT0FBTyxDQUFDLENBQUMsQ0FBQyxZQUFZLEVBQUUsSUFBSSxDQUFDLENBQUM7UUFDM0UsQ0FBQztJQUNMLENBQUMsQ0FBQyxDQUFDO0lBQ0gsS0FBSyxJQUFJLEtBQUssR0FBRyxDQUFDLEVBQUUsS0FBSyxHQUFHLENBQUMsRUFBRSxLQUFLLElBQUksQ0FBQyxFQUFFLENBQUM7UUFDeEMsT0FBTyxDQUFDLCtCQUErQixLQUFLLEVBQUUsQ0FBQyxDQUFDLGdCQUFnQixDQUFDLE9BQU8sRUFBRSxLQUFLLElBQUksRUFBRTtZQUNyRixJQUFJLENBQUMsS0FBSyxDQUFDLGlCQUFpQixFQUFFLENBQUM7Z0JBQzNCLFNBQVMsQ0FBQyxzQ0FBc0MsRUFBRSxJQUFJLENBQUMsQ0FBQztnQkFDeEQsT0FBTztZQUNYLENBQUM7WUFDRCxJQUFJLENBQUM7Z0JBQ0QsTUFBTSxPQUFPLEdBQUcsT0FBTyxDQUFtQiwwQkFBMEIsS0FBSyxFQUFFLENBQUMsQ0FBQyxLQUFLLENBQUM7Z0JBQ25GLE1BQU0sTUFBTSxHQUFHLE1BQU0sT0FBTyxDQUN4Qiw0QkFBNEIsRUFDNUIsT0FBTyxFQUNQLEtBQUssQ0FDUixDQUFDO2dCQUNGLElBQUksQ0FBQyxNQUFNLEVBQUUsQ0FBQztvQkFDVixPQUFPO2dCQUNYLENBQUM7Z0JBQ0QsTUFBTSxLQUFLLEdBQUcsT0FBTyxDQUFtQiwwQkFBMEIsS0FBSyxFQUFFLENBQUMsQ0FBQztnQkFDM0UsS0FBSyxDQUFDLEtBQUssR0FBRyxNQUFNLENBQUMsTUFBTSxDQUFDO2dCQUM1QixLQUFLLENBQUMsS0FBSyxHQUFHLE1BQU0sQ0FBQyxNQUFNLENBQUM7Z0JBQzVCLE1BQU0sUUFBUSxHQUFHLFlBQVksQ0FBQyxLQUFLLENBQUMsQ0FBQztnQkFDckMsSUFBSSxRQUFRLEVBQUUsQ0FBQztvQkFDWCxNQUFNLG9CQUFvQixDQUFDLFFBQVEsQ0FBQyxDQUFDO2dCQUN6QyxDQUFDO2dCQUNELFNBQVMsQ0FBQyxlQUFlLEtBQUssR0FBRyxDQUFDLEdBQUcsQ0FBQyxDQUFDO1lBQzNDLENBQUM7WUFBQyxPQUFPLEtBQUssRUFBRSxDQUFDO2dCQUNiLFNBQVMsQ0FBQyxLQUFLLFlBQVksS0FBSyxDQUFDLENBQUMsQ0FBQyxLQUFLLENBQUMsT0FBTyxDQUFDLENBQUMsQ0FBQyxhQUFhLEVBQUUsSUFBSSxDQUFDLENBQUM7WUFDNUUsQ0FBQztRQUNELENBQUMsQ0FBQyxDQUFDO1FBQ0gsT0FBTyxDQUFDLGdDQUFnQyxLQUFLLEVBQUUsQ0FBQyxDQUFDLGdCQUFnQixDQUFDLE9BQU8sRUFBRSxLQUFLLElBQUksRUFBRTtZQUN0RixJQUFJLENBQUMsS0FBSyxDQUFDLGlCQUFpQixFQUFFLENBQUM7Z0JBQzNCLFNBQVMsQ0FBQyw0QkFBNEIsRUFBRSxJQUFJLENBQUMsQ0FBQztnQkFDOUMsT0FBTztZQUNYLENBQUM7WUFDRCxNQUFNLEtBQUssR0FBRyxPQUFPLENBQW1CLDBCQUEwQixLQUFLLEVBQUUsQ0FBQyxDQUFDO1lBQzNFLEtBQUssQ0FBQyxLQUFLLEdBQUcsRUFBRSxDQUFDO1lBQ2pCLEtBQUssQ0FBQyxLQUFLLEdBQUcsRUFBRSxDQUFDO1lBQ2pCLE1BQU0sUUFBUSxHQUFHLFlBQVksQ0FBQyxLQUFLLENBQUMsQ0FBQztZQUNyQyxJQUFJLFFBQVEsRUFBRSxDQUFDO2dCQUNYLE1BQU0sb0JBQW9CLENBQUMsUUFBUSxDQUFDLENBQUM7WUFDekMsQ0FBQztZQUNELFNBQVMsQ0FBQyxlQUFlLEtBQUssR0FBRyxDQUFDLEdBQUcsQ0FBQyxDQUFDO1FBQ3ZDLENBQUMsQ0FBQyxDQUFDO0lBQ1AsQ0FBQztJQUNELE9BQU8sQ0FBQyxnQkFBZ0IsQ0FBQyxDQUFDLGdCQUFnQixDQUFDLE9BQU8sRUFBRSxhQUFhLENBQUMsQ0FBQztJQUNuRSxPQUFPLENBQUMsZ0JBQWdCLENBQUMsQ0FBQyxnQkFBZ0IsQ0FBQyxPQUFPLEVBQUUsS0FBSyxJQUFJLEVBQUU7UUFDM0QsSUFBSSxDQUFDLEtBQUssQ0FBQyxJQUFJO1lBQUUsT0FBTztRQUN4QixJQUFJLGtCQUFrQjtZQUFFLGtCQUFrQixHQUFHLElBQUksQ0FBQztRQUNsRCxRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsZUFBZSxFQUFFLENBQUM7UUFDNUIsSUFBSSxDQUFDO1lBQUMsTUFBTSxPQUFPLENBQUMsa0JBQWtCLENBQUMsQ0FBQyxDQUFDLG1CQUFtQixDQUFDLENBQUMsQ0FBQyxlQUFlLENBQUMsQ0FBQztRQUFDLENBQUM7UUFDbEYsT0FBTyxLQUFLLEVBQUUsQ0FBQztZQUNYLE1BQU0sT0FBTyxHQUFHLFlBQVksQ0FBQyxLQUFLLEVBQUUsZUFBZSxDQUFDLENBQUM7WUFDckQsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLG1CQUFtQixDQUFDLE9BQU8sQ0FBQyxDQUFDO1lBQ3ZDLFNBQVMsQ0FBQyxPQUFPLEVBQUUsSUFBSSxDQUFDLENBQUM7UUFDN0IsQ0FBQztJQUNMLENBQUMsQ0FBQyxDQUFDO0lBRUgsT0FBTyxDQUFtQixjQUFjLENBQUMsQ0FBQyxnQkFBZ0IsQ0FBQyxPQUFPLEVBQUUsQ0FBQyxLQUFLLEVBQUUsRUFBRTtRQUMxRSxLQUFLLENBQUMsTUFBTSxHQUFJLEtBQUssQ0FBQyxNQUEyQixDQUFDLEtBQUssQ0FBQyxJQUFJLEVBQUUsQ0FBQyxXQUFXLEVBQUUsQ0FBQztRQUM3RSxVQUFVLEVBQUUsQ0FBQztJQUNqQixDQUFDLENBQUMsQ0FBQztJQUVILE9BQU8sQ0FBQyxPQUFPLENBQUMsQ0FBQyxnQkFBZ0IsQ0FBQyxPQUFPLEVBQUUsQ0FBQyxLQUFLLEVBQUUsRUFBRTs7UUFDakQsSUFBSSxLQUFLLENBQUMsSUFBSTtZQUFFLE9BQU87UUFDdkIsTUFBTSxNQUFNLEdBQUcsS0FBSyxDQUFDLE1BQXFCLENBQUM7UUFDM0MsTUFBTSxVQUFVLEdBQUcsTUFBQSxNQUFNLENBQUMsT0FBTyxDQUFjLGlCQUFpQixDQUFDLDBDQUFFLE9BQU8sQ0FBQyxRQUFRLENBQUM7UUFDcEYsSUFBSSxVQUFVLEVBQUUsQ0FBQztZQUNiLElBQUksS0FBSyxDQUFDLFNBQVMsQ0FBQyxHQUFHLENBQUMsVUFBVSxDQUFDLEVBQUUsQ0FBQztnQkFDbEMsS0FBSyxDQUFDLFNBQVMsQ0FBQyxNQUFNLENBQUMsVUFBVSxDQUFDLENBQUM7WUFDdkMsQ0FBQztpQkFBTSxDQUFDO2dCQUNKLEtBQUssQ0FBQyxTQUFTLENBQUMsR0FBRyxDQUFDLFVBQVUsQ0FBQyxDQUFDO1lBQ3BDLENBQUM7WUFDRCxVQUFVLEVBQUUsQ0FBQztZQUNiLE9BQU87UUFDWCxDQUFDO1FBQ0QsSUFBSSxNQUFNLENBQUMsT0FBTyxDQUFDLGdDQUFnQyxDQUFDLEVBQUUsQ0FBQztZQUNuRCxPQUFPO1FBQ1gsQ0FBQztRQUNELE1BQU0sRUFBRSxHQUFHLE1BQUEsTUFBTSxDQUFDLE9BQU8sQ0FBYyxnQkFBZ0IsQ0FBQywwQ0FBRSxPQUFPLENBQUMsTUFBTSxDQUFDO1FBQ3pFLE1BQU0sSUFBSSxHQUFHLEVBQUUsQ0FBQyxDQUFDLENBQUMsUUFBUSxDQUFDLEVBQUUsQ0FBQyxDQUFDLENBQUMsQ0FBQyxTQUFTLENBQUM7UUFDM0MsSUFBSSxJQUFJLEVBQUUsQ0FBQztZQUNQLEtBQUssT0FBTyxDQUFDLElBQUksQ0FBQyxDQUFDO1FBQ3ZCLENBQUM7SUFDTCxDQUFDLENBQUMsQ0FBQztJQUVILElBQUksRUFBRSxDQUFDLGdCQUFnQixDQUFDLFFBQVEsRUFBRSxDQUFDLEtBQUssRUFBRSxFQUFFOztRQUN4QyxJQUFJLEtBQUssQ0FBQyxJQUFJO1lBQUUsT0FBTztRQUN2QixNQUFNLE1BQU0sR0FBRyxLQUFLLENBQUMsTUFBOEMsQ0FBQztRQUNwRSxJQUFJLENBQUMsTUFBTSxDQUFDLE9BQU8sQ0FBQyxPQUFPLElBQUksQ0FBQyxNQUFNLENBQUMsT0FBTyxDQUFDLFNBQVMsSUFBSSxDQUFDLE1BQU0sQ0FBQyxPQUFPLENBQUMsT0FBTyxJQUFJLENBQUMsTUFBTSxDQUFDLE9BQU8sQ0FBQyxRQUFRO2VBQ3hHLENBQUMsTUFBTSxDQUFDLE9BQU8sQ0FBQyxhQUFhO1lBQUUsT0FBTztRQUM3QyxJQUFJLE1BQU0sQ0FBQyxPQUFPLENBQUMsT0FBTyxFQUFFLENBQUM7WUFDekIsTUFBTSxJQUFJLEdBQUcsUUFBUSxDQUFDLE1BQU0sQ0FBQyxPQUFPLENBQUMsT0FBTyxDQUFDLENBQUM7WUFDOUMsSUFBSSxDQUFDLElBQUk7Z0JBQUUsT0FBTztZQUNsQixNQUFNLFVBQVUsR0FBRyxJQUFBLDRCQUFnQixFQUFDLE1BQU0sQ0FBQyxLQUFLLENBQUMsQ0FBQztZQUNsRCxJQUFJLENBQUMsVUFBVSxFQUFFLENBQUM7Z0JBQ2QsTUFBTSxDQUFDLEtBQUssR0FBRyxpQkFBaUIsQ0FBQyxJQUFJLENBQUMsQ0FBQztnQkFDdkMsU0FBUyxDQUFDLFVBQVUsRUFBRSxJQUFJLENBQUMsQ0FBQztnQkFDNUIsT0FBTztZQUNYLENBQUM7WUFDRCxLQUFLLENBQUMsS0FBSyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxFQUFFLFVBQVUsQ0FBQyxDQUFDO1lBQ3JDLElBQUksVUFBVSxLQUFLLElBQUksQ0FBQyxJQUFJLEVBQUUsQ0FBQztnQkFDM0IsS0FBSyxDQUFDLFVBQVUsQ0FBQyxNQUFNLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDO1lBQ3JDLENBQUM7aUJBQU0sQ0FBQztnQkFDSixLQUFLLENBQUMsVUFBVSxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLENBQUM7WUFDbEMsQ0FBQztZQUNELGtFQUFrRTtZQUNsRSwyREFBMkQ7WUFDM0QsTUFBTSxDQUFDLEtBQUssR0FBRyxVQUFVLENBQUM7WUFDMUIsaUJBQWlCLENBQUMsSUFBSSxDQUFDLENBQUM7WUFDeEIsSUFBSSxFQUFFLENBQUMsZ0JBQWdCLENBQW9CLDREQUE0RCxDQUFDO2lCQUNuRyxPQUFPLENBQUMsQ0FBQyxPQUFPLEVBQUUsRUFBRTtnQkFDakIsSUFBSSxPQUFPLENBQUMsT0FBTyxDQUFDLFNBQVMsS0FBSyxJQUFJLENBQUMsRUFBRTtvQkFBRSxPQUFPLENBQUMsWUFBWSxDQUFDLFlBQVksRUFBRSxHQUFHLFVBQVUsT0FBTyxDQUFDLENBQUM7Z0JBQ3BHLElBQUksT0FBTyxDQUFDLE9BQU8sQ0FBQyxPQUFPLEtBQUssSUFBSSxDQUFDLEVBQUU7b0JBQUUsT0FBTyxDQUFDLFlBQVksQ0FBQyxZQUFZLEVBQUUsR0FBRyxVQUFVLE9BQU8sQ0FBQyxDQUFDO2dCQUNsRyxJQUFJLE9BQU8sQ0FBQyxPQUFPLENBQUMsYUFBYSxLQUFLLElBQUksQ0FBQyxFQUFFO29CQUFFLE9BQU8sQ0FBQyxZQUFZLENBQUMsWUFBWSxFQUFFLEdBQUcsVUFBVSxjQUFjLENBQUMsQ0FBQztZQUNuSCxDQUFDLENBQUMsQ0FBQztZQUNQLFVBQVUsQ0FBQyxLQUFLLEVBQUUsS0FBSyxDQUFDLENBQUM7WUFDekIsb0JBQW9CLEVBQUUsQ0FBQztZQUN2QixTQUFTLENBQUMsS0FBSyxDQUFDLFVBQVUsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQztnQkFDbkMsQ0FBQyxDQUFDLFFBQVEsVUFBVSxNQUFNO2dCQUMxQixDQUFDLENBQUMsaUJBQWlCLENBQUMsQ0FBQztRQUM3QixDQUFDO2FBQU0sSUFBSSxNQUFNLENBQUMsT0FBTyxDQUFDLFNBQVMsRUFBRSxDQUFDO1lBQ2xDLE1BQU0sSUFBSSxHQUFHLFFBQVEsQ0FBQyxNQUFNLENBQUMsT0FBTyxDQUFDLFNBQVMsQ0FBQyxDQUFDO1lBQ2hELElBQUksSUFBSSxFQUFFLENBQUM7Z0JBQ1AsTUFBTSxNQUFNLEdBQUcsVUFBVSxDQUFDLElBQUksRUFBRSxNQUFNLENBQUMsS0FBSyxFQUFFLEtBQUssQ0FBQyxLQUFLLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsS0FBSyxZQUFZO3VCQUNoRixPQUFPLENBQUMsSUFBQSxvQ0FBc0IsRUFBQyxLQUFLLENBQUMsaUJBQWlCLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsQ0FBQyxDQUFDLENBQUMsQ0FBQztnQkFDOUUsS0FBSyxDQUFDLFdBQVcsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDO2dCQUMvQixJQUFJLE1BQU0sS0FBSyxRQUFRLElBQUksQ0FBQyxJQUFJLENBQUMsY0FBYyxFQUFFLENBQUM7b0JBQzlDLEtBQUssQ0FBQyxPQUFPLENBQUMsTUFBTSxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsQ0FBQztnQkFDbEMsQ0FBQztnQkFDRCxTQUFTLENBQUMsSUFBSSxFQUFFLE1BQU0sQ0FBQyxDQUFDO2dCQUN4QixJQUFJLEVBQUUsQ0FBQyxnQkFBZ0IsQ0FBYyxlQUFlLENBQUM7cUJBQ2hELE9BQU8sQ0FBQyxDQUFDLE1BQU0sRUFBRSxFQUFFLENBQUMsTUFBTSxDQUFDLFNBQVMsQ0FBQyxNQUFNLENBQUMsUUFBUSxDQUFDLENBQUMsQ0FBQztnQkFDNUQsSUFBSSxNQUFNLEtBQUssUUFBUSxJQUFJLElBQUksQ0FBQyxRQUFRLENBQUMsTUFBTSxFQUFFLENBQUM7b0JBQzlDLFNBQVMsQ0FBQyxJQUFJLGlCQUFpQixDQUFDLElBQUksQ0FBQyxZQUFZLFdBQVcsQ0FBQyxJQUFJLENBQUMsQ0FBQyxNQUFNLGNBQWMsQ0FBQyxDQUFDO2dCQUM3RixDQUFDO2dCQUNELHVCQUF1QixFQUFFLENBQUM7Z0JBQzFCLG9CQUFvQixFQUFFLENBQUM7WUFDM0IsQ0FBQztRQUNMLENBQUM7YUFBTSxJQUFJLE1BQU0sQ0FBQyxPQUFPLENBQUMsT0FBTyxFQUFFLENBQUM7WUFDaEMsTUFBTSxJQUFJLEdBQUcsUUFBUSxDQUFDLE1BQU0sQ0FBQyxPQUFPLENBQUMsT0FBTyxDQUFDLENBQUM7WUFDOUMsSUFBSSxDQUFDLElBQUk7Z0JBQUUsT0FBTztZQUNsQixNQUFNLElBQUksR0FBRyxNQUFNLENBQUMsS0FBSyxDQUFDO1lBQzFCLElBQUksQ0FBQyxJQUFBLG1DQUFrQixFQUFDLElBQUksQ0FBQztnQkFBRSxPQUFPO1lBQ3RDLElBQUksS0FBSyxDQUFDLE9BQU8sQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxLQUFLLFFBQVE7Z0JBQUUsS0FBSyxDQUFDLFdBQVcsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsRUFBRSxJQUFJLEtBQUssUUFBUSxDQUFDLENBQUMsQ0FBQyxRQUFRLENBQUMsQ0FBQyxDQUFDLFFBQVEsQ0FBQyxDQUFDOztnQkFDaEgsS0FBSyxDQUFDLEtBQUssQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsRUFBRSxJQUFJLENBQUMsQ0FBQztZQUNwQyxLQUFLLENBQUMsV0FBVyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLENBQUM7WUFDL0IsZ0JBQWdCLEVBQUUsQ0FBQztZQUNuQixJQUFJLEVBQUUsQ0FBQyxnQkFBZ0IsQ0FBYyxlQUFlLENBQUM7aUJBQ2hELE9BQU8sQ0FBQyxDQUFDLE1BQU0sRUFBRSxFQUFFLENBQUMsTUFBTSxDQUFDLFNBQVMsQ0FBQyxNQUFNLENBQUMsUUFBUSxDQUFDLENBQUMsQ0FBQztZQUM1RCxVQUFVLEVBQUUsQ0FBQztZQUNiLG9CQUFvQixFQUFFLENBQUM7UUFDM0IsQ0FBQzthQUFNLElBQUksTUFBTSxDQUFDLE9BQU8sQ0FBQyxhQUFhLEVBQUUsQ0FBQztZQUN0QyxNQUFNLElBQUksR0FBRyxRQUFRLENBQUMsTUFBTSxDQUFDLE9BQU8sQ0FBQyxhQUFhLENBQUMsQ0FBQztZQUNwRCxJQUFJLENBQUMsSUFBSSxJQUFJLEtBQUssQ0FBQyxLQUFLLENBQUMsR0FBRyxDQUFDLElBQUksQ0FBQyxFQUFFLENBQUMsS0FBSyxZQUFZLElBQUksS0FBSyxDQUFDLE9BQU8sQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxLQUFLLFVBQVU7Z0JBQUUsT0FBTztZQUM1RyxNQUFNLE1BQU0sR0FBRyxJQUFBLG9DQUFzQixFQUFDLE1BQU0sQ0FBQyxLQUFLLENBQUMsQ0FBQztZQUNwRCxJQUFJLE1BQU0sRUFBRSxDQUFDO2dCQUNULEtBQUssQ0FBQyxpQkFBaUIsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLEVBQUUsRUFBRSxNQUFNLENBQUMsR0FBRyxDQUFDLENBQUM7WUFDckQsQ0FBQztpQkFBTSxDQUFDO2dCQUNKLEtBQUssQ0FBQyxpQkFBaUIsQ0FBQyxNQUFNLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDO1lBQzVDLENBQUM7WUFDRCxLQUFLLENBQUMsV0FBVyxDQUFDLEdBQUcsQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDLENBQUM7WUFDL0IsZ0JBQWdCLEVBQUUsQ0FBQztZQUFDLFVBQVUsRUFBRSxDQUFDO1lBQUMsb0JBQW9CLEVBQUUsQ0FBQztRQUM3RCxDQUFDO2FBQU0sSUFBSSxNQUFNLENBQUMsT0FBTyxDQUFDLFFBQVEsRUFBRSxDQUFDO1lBQ2pDLG9FQUFvRTtZQUNwRSxxRUFBcUU7WUFDckUsZ0JBQWdCLEVBQUUsQ0FBQztZQUNuQixVQUFVLEVBQUUsQ0FBQztZQUNiLElBQUksTUFBQSxRQUFRLENBQUMsTUFBTSxDQUFDLE9BQU8sQ0FBQyxRQUFRLENBQUMsMENBQUUsY0FBYztnQkFBRSxTQUFTLENBQUMsbUNBQW1DLENBQUMsQ0FBQztRQUMxRyxDQUFDO1FBQ0QsYUFBYSxFQUFFLENBQUM7SUFDcEIsQ0FBQyxDQUFDLENBQUM7SUFFSCxJQUFJLEVBQUUsQ0FBQyxnQkFBZ0IsQ0FBQyxTQUFTLEVBQUUsQ0FBQyxLQUFLLEVBQUUsRUFBRTtRQUN6QyxNQUFNLE1BQU0sR0FBRyxLQUFLLENBQUMsTUFBMEIsQ0FBQztRQUNoRCxNQUFNLEVBQUUsR0FBRyxNQUFNLENBQUMsT0FBTyxDQUFDLE9BQU8sQ0FBQztRQUNsQyxJQUFJLENBQUMsRUFBRTtZQUFFLE9BQU87UUFDaEIsSUFBSSxLQUFLLENBQUMsR0FBRyxLQUFLLE9BQU8sRUFBRSxDQUFDO1lBQ3hCLEtBQUssQ0FBQyxjQUFjLEVBQUUsQ0FBQztZQUN2QixNQUFNLENBQUMsSUFBSSxFQUFFLENBQUM7UUFDbEIsQ0FBQzthQUFNLElBQUksS0FBSyxDQUFDLEdBQUcsS0FBSyxRQUFRLEVBQUUsQ0FBQztZQUNoQyxNQUFNLElBQUksR0FBRyxRQUFRLENBQUMsRUFBRSxDQUFDLENBQUM7WUFDMUIsSUFBSSxJQUFJO2dCQUFFLE1BQU0sQ0FBQyxLQUFLLEdBQUcsaUJBQWlCLENBQUMsSUFBSSxDQUFDLENBQUM7WUFDakQsTUFBTSxDQUFDLElBQUksRUFBRSxDQUFDO1FBQ2xCLENBQUM7SUFDTCxDQUFDLENBQUMsQ0FBQztJQUVILElBQUksRUFBRSxDQUFDLGdCQUFnQixDQUFjLGVBQWUsQ0FBQyxDQUFDLE9BQU8sQ0FBQyxDQUFDLE1BQU0sRUFBRSxFQUFFO1FBQ3JFLE1BQU0sQ0FBQyxnQkFBZ0IsQ0FBQyxPQUFPLEVBQUUsR0FBRyxFQUFFLFdBQUMsT0FBQSxXQUFXLENBQUMsTUFBQSxNQUFNLENBQUMsT0FBTyxDQUFDLE1BQU0sbUNBQUksT0FBTyxDQUFDLENBQUEsRUFBQSxDQUFDLENBQUM7SUFDMUYsQ0FBQyxDQUFDLENBQUM7SUFFSCxPQUFPLENBQUMsdUJBQXVCLENBQUMsQ0FBQyxnQkFBZ0IsQ0FBQyxRQUFRLEVBQUUsS0FBSyxJQUFJLEVBQUU7UUFDbkUsTUFBTSxxQkFBcUIsQ0FBQyxPQUFPLENBQW1CLHVCQUF1QixDQUFDLENBQUMsT0FBTyxDQUFDLENBQUM7SUFDNUYsQ0FBQyxDQUFDLENBQUM7SUFFSCxJQUFJLEVBQUUsQ0FBQyxnQkFBZ0IsQ0FDbkIsOEdBQThHLENBQ2pILENBQUMsT0FBTyxDQUFDLENBQUMsT0FBTyxFQUFFLEVBQUU7UUFDbEIsT0FBTyxDQUFDLGdCQUFnQixDQUFDLFFBQVEsRUFBRSxLQUFLLElBQUksRUFBRTtZQUMxQyxNQUFNLFFBQVEsR0FBRyxZQUFZLENBQUMsS0FBSyxDQUFDLENBQUM7WUFDckMsSUFBSSxRQUFRLEVBQUUsQ0FBQztnQkFDWCxNQUFNLG9CQUFvQixDQUFDLFFBQVEsQ0FBQyxDQUFDO1lBQ3pDLENBQUM7UUFDTCxDQUFDLENBQUMsQ0FBQztJQUNQLENBQUMsQ0FBQyxDQUFDO0lBQ0gsT0FBTyxDQUFDLGdCQUFnQixDQUFDLENBQUMsZ0JBQWdCLENBQUMsUUFBUSxFQUFFLEtBQUssRUFBRSxLQUFLLEVBQUUsRUFBRTs7UUFDakUsTUFBTSxNQUFNLEdBQUcsS0FBSyxDQUFDLE1BQTJCLENBQUM7UUFDakQsTUFBTSxNQUFNLEdBQUcsTUFBQSxNQUFNLENBQUMsT0FBTyxDQUFDLFVBQVUsMENBQUUsSUFBSSxFQUFFLENBQUM7UUFDakQsSUFBSSxDQUFDLE1BQU07WUFBRSxPQUFPO1FBQ3BCLHVFQUF1RTtRQUN2RSxzRUFBc0U7UUFDdEUsS0FBSyxDQUFDLFFBQVEsR0FBRyxFQUFFLEdBQUcsS0FBSyxDQUFDLFFBQVEsRUFBRSxPQUFPLEVBQUUsRUFBRSxHQUFHLEtBQUssQ0FBQyxRQUFRLENBQUMsT0FBTyxFQUFFLENBQUMsTUFBTSxDQUFDLEVBQUUsTUFBTSxDQUFDLEtBQUssRUFBRSxFQUFFLENBQUM7UUFDdkcsTUFBTSxRQUFRLEdBQUcsTUFBQSxZQUFZLENBQUMsS0FBSyxDQUFDLG1DQUFJLEtBQUssQ0FBQyxRQUFRLENBQUM7UUFDdkQsTUFBTSxvQkFBb0IsQ0FBQyxRQUFRLENBQUMsQ0FBQztJQUN6QyxDQUFDLENBQUMsQ0FBQztBQUNQLENBQUM7QUFFRCxNQUFNLENBQUMsT0FBTyxHQUFHLE1BQU0sQ0FBQyxLQUFLLENBQUMsTUFBTSxDQUFDO0lBQ2pDLFNBQVMsRUFBRTtRQUNQLElBQUksS0FBSSxDQUFDO1FBQ1QsSUFBSSxLQUFJLENBQUM7S0FDWjtJQUNELFFBQVEsRUFBRSxJQUFBLGlCQUFZLEVBQUMsSUFBQSxXQUFJLEVBQUMsU0FBUyxFQUFFLDZDQUE2QyxDQUFDLEVBQUUsTUFBTSxDQUFDO0lBQzlGLEtBQUssRUFBRSxJQUFBLGlCQUFZLEVBQUMsSUFBQSxXQUFJLEVBQUMsU0FBUyxFQUFFLHlDQUF5QyxDQUFDLEVBQUUsTUFBTSxDQUFDO0lBQ3ZGLENBQUMsRUFBRTtRQUNDLEdBQUcsRUFBRSxNQUFNO0tBQ2Q7SUFDRCxPQUFPLEVBQUU7UUFDTCxtQkFBbUIsQ0FBQyxNQUFvQjtZQUNwQyxJQUFJLFVBQVUsQ0FBQyxNQUFNLEVBQUUsQ0FBQztnQkFBQyxRQUFRLGFBQVIsUUFBUSx1QkFBUixRQUFRLENBQUUsY0FBYyxFQUFFLENBQUM7Z0JBQUMsT0FBTztZQUFDLENBQUM7WUFDOUQsSUFBSSxLQUFLLENBQUMsSUFBSSxLQUFJLFFBQVEsYUFBUixRQUFRLHVCQUFSLFFBQVEsQ0FBRSxPQUFPLENBQUEsRUFBRSxDQUFDO2dCQUNsQyxtQkFBbUIsR0FBRyxNQUFNLENBQUM7Z0JBQzdCLE9BQU87WUFDWCxDQUFDO1lBQ0QsUUFBUSxhQUFSLFFBQVEsdUJBQVIsUUFBUSxDQUFFLFFBQVEsQ0FBQyxFQUFFLE1BQU0sRUFBRSxDQUFDLENBQUM7WUFDL0IsaUJBQWlCLGFBQWpCLGlCQUFpQix1QkFBakIsaUJBQWlCLENBQUUsSUFBSSxDQUFDLE1BQU0sQ0FBQyxDQUFDO1FBQ3BDLENBQUM7UUFDRCxVQUFVLENBQUMsS0FBb0I7WUFDM0IsY0FBYyxDQUFDLEtBQUssQ0FBQyxDQUFDO1FBQzFCLENBQUM7S0FDSjtJQUNELEtBQUssQ0FBQyxLQUFLOztRQUNQLFNBQVMsR0FBRyxJQUFJLENBQUM7UUFDakIsaUJBQWlCLEdBQUcsSUFBSSxpQ0FBaUIsQ0FBQyxJQUFJLEVBQUUsRUFBRSxPQUFPLEVBQUUsT0FBTyxDQUFDLENBQUM7UUFDcEUsUUFBUSxHQUFHLElBQUksd0JBQWEsQ0FBQyxJQUFJLEVBQUUsRUFBRSxHQUFHLEVBQUUsQ0FBQyxDQUFDLEVBQUUsR0FBRyxLQUFLLEVBQUUsS0FBSyxFQUFFLFlBQVksRUFBRSxFQUFFLGVBQWUsRUFBRSx5QkFBeUIsRUFBRSxFQUFFLENBQUMsRUFDMUgsQ0FBQyxHQUFHLEVBQUUsRUFBRSxHQUFHLEtBQUssZ0JBQWdCLENBQUMsR0FBRyxDQUFDLENBQUMsQ0FBQyxDQUFDLENBQUMsQ0FBQztRQUM5QyxVQUFVLEVBQUUsQ0FBQztRQUNiLElBQUksQ0FBQztZQUNELE1BQU0sT0FBTyxHQUFHLE1BQU0sT0FBTyxDQU0xQixXQUFXLENBQUMsQ0FBQztZQUNoQixLQUFLLENBQUMsaUJBQWlCLEdBQUcsT0FBTyxDQUFDLE9BQU8sS0FBSyxzQkFBVyxDQUFDLE9BQU8sQ0FBQztZQUNsRSxLQUFLLENBQUMsVUFBVSxHQUFHLE1BQUEsT0FBTyxDQUFDLFVBQVUsbUNBQUksRUFBRSxDQUFDO1lBQzVDLGFBQWEsQ0FBQyxPQUFPLENBQUMsS0FBSyxDQUFDLENBQUM7WUFDN0IsYUFBYSxDQUFDLE9BQU8sQ0FBQyxRQUFRLENBQUMsQ0FBQztZQUNoQyxJQUFJLE9BQU8sQ0FBQyxRQUFRLEVBQUUsQ0FBQztnQkFDbkIsa0JBQWtCLENBQUMsT0FBTyxDQUFDLFFBQVEsQ0FBQyxDQUFDO1lBQ3pDLENBQUM7WUFDRCxNQUFNLEtBQUssR0FBRyxNQUFNLE9BQU8sQ0FBeUIsaUJBQWlCLENBQUMsQ0FBQztZQUN2RSxJQUFJLEtBQUssYUFBTCxLQUFLLHVCQUFMLEtBQUssQ0FBRSxLQUFLLENBQUMsTUFBTSxFQUFFLENBQUM7Z0JBQ3RCLGVBQWUsQ0FBQyxLQUFLLENBQUMsS0FBSyxDQUFDLENBQUM7Z0JBQzdCLEtBQUssQ0FBQyxVQUFVLEdBQUcsS0FBSyxDQUFDLElBQUksQ0FBQyxJQUFJLEdBQUcsQ0FBQyxLQUFLLENBQUMsS0FBSyxDQUFDLE9BQU8sQ0FBQyxDQUFDLElBQUksRUFBRSxFQUFFLFdBQUMsT0FBQSxNQUFBLElBQUksQ0FBQyxRQUFRLENBQUMsVUFBVSxtQ0FBSSxFQUFFLENBQUEsRUFBQSxDQUFDLENBQUMsR0FBRyxDQUFDLENBQUMsSUFBSSxFQUFFLEVBQUUsQ0FBQyxDQUFDLElBQUksQ0FBQyxHQUFHLEVBQUUsSUFBSSxDQUFDLENBQUMsQ0FBQyxDQUFDLE1BQU0sRUFBRSxDQUFDLENBQUM7Z0JBQy9JLFFBQVEsQ0FBQyxVQUFVLEVBQUUsQ0FBQztnQkFDdEIsTUFBTSxNQUFNLEdBQUcsTUFBQSxjQUFjLEVBQUUsQ0FBQyxDQUFDLENBQUMsbUNBQUksVUFBVSxDQUFDLENBQUMsQ0FBQyxDQUFDO2dCQUNwRCxJQUFJLEtBQUssQ0FBQyxPQUFPLEVBQUUsQ0FBQztvQkFDaEIsYUFBYSxHQUFHLE1BQU0sQ0FBQyxJQUFJLENBQUMsRUFBRSxDQUFDO29CQUMvQixNQUFNLENBQUMsTUFBTSxDQUFDLEtBQUssRUFBRSxNQUFNLENBQUMsTUFBTSxDQUFDLENBQUM7b0JBQ3BDLFVBQVUsRUFBRSxDQUFDO29CQUFDLGFBQWEsRUFBRSxDQUFDO2dCQUNsQyxDQUFDOztvQkFBTSxNQUFNLGFBQWEsQ0FBQyxNQUFNLENBQUMsSUFBSSxDQUFDLEVBQUUsQ0FBQyxDQUFDO2dCQUMzQyxXQUFXLEVBQUUsQ0FBQztnQkFDZCxJQUFJLEtBQUssQ0FBQyxVQUFVO29CQUFFLHlCQUF5QixDQUFDLEtBQUssQ0FBQyxVQUFVLENBQUMsQ0FBQztnQkFDbEUsSUFBSSxLQUFLLENBQUMsT0FBTyxFQUFFLENBQUM7b0JBQ2hCLGFBQWEsR0FBRyxLQUFLLENBQUMsT0FBTyxDQUFDO29CQUFDLFFBQVEsQ0FBQyxLQUFLLENBQUMsUUFBUSxDQUFDLENBQUM7b0JBQUMsT0FBTyxDQUFDLElBQUksQ0FBQyxDQUFDO29CQUFDLGtCQUFrQixFQUFFLENBQUM7Z0JBQ2pHLENBQUM7WUFDTCxDQUFDO1lBQ0QsSUFBSSxDQUFDLEtBQUssQ0FBQyxpQkFBaUIsRUFBRSxDQUFDO2dCQUMzQixhQUFhLEVBQUUsQ0FBQztnQkFDaEIsTUFBTSxNQUFNLEdBQUcsT0FBTyxDQUFvQixnQkFBZ0IsQ0FBQyxDQUFDO2dCQUM1RCxNQUFNLENBQUMsU0FBUyxDQUFDLEdBQUcsQ0FBQyxVQUFVLENBQUMsQ0FBQztnQkFDakMsT0FBTyxDQUFDLHNCQUFzQixDQUFDLENBQUMsV0FBVyxHQUFHLFdBQVcsQ0FBQztnQkFDMUQsT0FBTyxDQUFDLHdCQUF3QixDQUFDLENBQUMsV0FBVyxHQUFHLEdBQUcsQ0FBQztnQkFDcEQsU0FBUyxDQUFDLHdDQUF3QyxFQUFFLElBQUksQ0FBQyxDQUFDO1lBQzlELENBQUM7aUJBQU0sQ0FBQztnQkFDSiw0RUFBNEU7Z0JBQzVFLE1BQU0sTUFBTSxHQUFHLE1BQU0sT0FBTyxDQUFzQixtQkFBbUIsQ0FBQyxDQUFDO2dCQUN2RSxJQUFJLE1BQU07b0JBQUUsUUFBUSxDQUFDLGNBQWMsRUFBRSxDQUFDO2dCQUN0QyxJQUFJLE1BQU0sSUFBSSxDQUFDLE1BQU0sQ0FBQyxTQUFTLElBQUksQ0FBQyxVQUFVLENBQUMsTUFBTSxFQUFFLENBQUM7b0JBQ3BELFFBQVEsQ0FBQyxRQUFRLENBQUMsRUFBRSxNQUFNLEVBQUUsQ0FBQyxDQUFDO29CQUM5QixpQkFBaUIsYUFBakIsaUJBQWlCLHVCQUFqQixpQkFBaUIsQ0FBRSxJQUFJLENBQUMsTUFBTSxDQUFDLENBQUM7Z0JBQ3BDLENBQUM7WUFDTCxDQUFDO1FBQ0wsQ0FBQztRQUFDLE9BQU8sS0FBSyxFQUFFLENBQUM7WUFDYixTQUFTLENBQUMsS0FBSyxZQUFZLEtBQUssQ0FBQyxDQUFDLENBQUMsS0FBSyxDQUFDLE9BQU8sQ0FBQyxDQUFDLENBQUMsUUFBUSxFQUFFLElBQUksQ0FBQyxDQUFDO1FBQ3ZFLENBQUM7SUFDTCxDQUFDO0lBQ0QsV0FBVyxLQUFJLENBQUM7SUFDaEIsS0FBSztRQUNELGlCQUFpQixhQUFqQixpQkFBaUIsdUJBQWpCLGlCQUFpQixDQUFFLE9BQU8sRUFBRSxDQUFDO1FBQzdCLGlCQUFpQixHQUFHLElBQUksQ0FBQztRQUN6QixRQUFRLEdBQUcsSUFBSSxDQUFDO1FBQ2hCLG1CQUFtQixHQUFHLElBQUksQ0FBQztRQUMzQixJQUFJLFVBQVU7WUFBRSxZQUFZLENBQUMsVUFBVSxDQUFDLENBQUM7UUFDekMsSUFBSSxzQkFBc0I7WUFBRSxZQUFZLENBQUMsc0JBQXNCLENBQUMsQ0FBQztRQUNqRSxJQUFJLGtCQUFrQjtZQUFFLFlBQVksQ0FBQyxrQkFBa0IsQ0FBQyxDQUFDO1FBQ3pELFVBQVUsR0FBRyxFQUFFLENBQUM7UUFBQyxhQUFhLEdBQUcsU0FBUyxDQUFDO1FBQUMsV0FBVyxHQUFHLFNBQVMsQ0FBQztRQUFDLGFBQWEsR0FBRyxTQUFTLENBQUM7UUFDL0Ysa0JBQWtCLEdBQUcsS0FBSyxDQUFDO1FBQUMsY0FBYyxHQUFHLFNBQVMsQ0FBQztRQUFDLGFBQWEsR0FBRyxPQUFPLENBQUMsT0FBTyxFQUFFLENBQUM7UUFBQyxlQUFlLEVBQUUsQ0FBQztRQUM3RyxlQUFlLEdBQUcsT0FBTyxDQUFDLE9BQU8sRUFBRSxDQUFDO1FBQ3BDLFNBQVMsR0FBRyxJQUFJLENBQUM7SUFDckIsQ0FBQztDQUNKLENBQUMsQ0FBQyIsInNvdXJjZXNDb250ZW50IjpbImltcG9ydCB7IHJlYWRGaWxlU3luYyB9IGZyb20gJ2ZzJztcclxuaW1wb3J0IHsgam9pbiB9IGZyb20gJ3BhdGgnO1xyXG5pbXBvcnQgcGFja2FnZUpTT04gZnJvbSAnLi4vLi4vLi4vcGFja2FnZS5qc29uJztcclxuaW1wb3J0IHsgSW1wb3J0UmV2aWV3UGFuZWwgfSBmcm9tICcuL2ltcG9ydC1yZXZpZXcnO1xyXG5pbXBvcnQgeyBQYW5lbFdvcmtmbG93LCB0eXBlIEJhdGNoV29ya2Zsb3dDb250ZXh0LCB0eXBlIFdvcmtmbG93UmVzdWx0IH0gZnJvbSAnLi93b3JrZmxvdyc7XHJcbmltcG9ydCB0eXBlIHsgQmF0Y2hGcmFtZUl0ZW0sIEJhdGNoSW1wb3J0SXRlbVJlc3VsdCwgQmF0Y2hJbXBvcnRSZXN1bHQsIEJhdGNoUHJvZ3Jlc3MsIEJhdGNoU291cmNlUmVzdWx0LCBCYXRjaFN0YXRlIH0gZnJvbSAnLi4vLi4vYmF0Y2gtdHlwZXMnO1xyXG5pbXBvcnQgeyBzYW5pdGl6ZUFzc2V0TmFtZSB9IGZyb20gJy4uLy4uL2ltcG9ydGVyL2Fzc2V0cyc7XHJcbmltcG9ydCB0eXBlIHsgSW1wb3J0UmV2aWV3IH0gZnJvbSAnLi4vLi4vaW1wb3J0LXJldmlldy1tb2RlbCc7XHJcbmltcG9ydCB7IGZpbmRGb250QXNzZXQsIHR5cGUgRm9udEFzc2V0T3B0aW9uIH0gZnJvbSAnLi4vLi4vaW1wb3J0ZXIvZm9udHMnO1xyXG5pbXBvcnQgeyBpc05vZGVPdmVycmlkZUtpbmQsIG5vcm1hbGl6ZUltcG9ydEFjdGlvbiB9IGZyb20gJy4uLy4uL2ltcG9ydC1hY3Rpb25zJztcclxuaW1wb3J0IHsgc2FuaXRpemVOb2RlTmFtZSB9IGZyb20gJy4uLy4uL25vZGUtbmFtZSc7XHJcbmltcG9ydCB7IG5vcm1hbGl6ZUZpZ21hU2xpY2VEZWNpc2lvbiB9IGZyb20gJy4uLy4uL2ZpZ21hL2ltcG9ydC1wbGFubmVyJztcclxuaW1wb3J0IHsgaGlkZGVuTGF5ZXJJZHMgfSBmcm9tICcuLi8uLi9pbXBvcnQtdmlzaWJpbGl0eSc7XHJcbmltcG9ydCB7IENPTU1PTl9MSVNUX1BSRUZBQlMsIGNvbW1vbkxpc3RQcmVmYWJGb3JVcmwgfSBmcm9tICcuLi8uLi9jb21tb24tbGlzdCc7XHJcbmltcG9ydCB7XHJcbiAgICBhcHBseUNvbW1vbkxpc3RQcmV2aWV3LFxyXG4gICAgYWN0aW9uT3B0aW9uc0Zvck5vZGUsXHJcbiAgICBkZWZhdWx0TmluZVNsaWNlSWRzLFxyXG4gICAgZWZmZWN0aXZlS2luZEZvck5vZGUsXHJcbiAgICBpc1ZlY3Rvck5vZGVUeXBlLFxyXG4gICAga2luZE9wdGlvbnNGb3JBY3Rpb24sXHJcbiAgICByZXJlbmRlclByZXNlcnZpbmdTY3JvbGwsXHJcbiAgICByZXNvbHZlRWZmZWN0aXZlQWN0aW9ucyxcclxuICAgIHNtYXJ0QWN0aW9uRm9yTm9kZSxcclxuICAgIHN0cmF0ZWd5U3VtbWFyeUZvck5vZGUsXHJcbn0gZnJvbSAnLi9tb2RlbCc7XHJcbmltcG9ydCB7XHJcbiAgICBERUZBVUxUX1NFVFRJTkdTLFxyXG4gICAgdHlwZSBJbXBvcnRBY3Rpb24sXHJcbiAgICB0eXBlIEltcG9ydE92ZXJyaWRlLFxyXG4gICAgdHlwZSBJbXBvcnRTZXR0aW5ncyxcclxuICAgIHR5cGUgTm9kZUtpbmQsXHJcbiAgICB0eXBlIFByb2dyZXNzRXZlbnQsXHJcbiAgICB0eXBlIFRyZWVOb2RlRHRvLFxyXG59IGZyb20gJy4uLy4uL3R5cGVzJztcclxuXHJcbmludGVyZmFjZSBEb2N1bWVudER0byB7XHJcbiAgICBmaWxlS2V5OiBzdHJpbmc7XHJcbiAgICBmaWxlTmFtZTogc3RyaW5nO1xyXG4gICAgc291cmNlVXJsOiBzdHJpbmc7XHJcbiAgICB0cmVlOiBUcmVlTm9kZUR0b1tdO1xyXG4gICAgZm9udHM6IHN0cmluZ1tdO1xyXG4gICAgZm9udEFzc2V0cz86IEZvbnRBc3NldE9wdGlvbltdO1xyXG4gICAgbm9kZU92ZXJyaWRlcz86IEltcG9ydE92ZXJyaWRlW107XHJcbn1cclxuXHJcbmludGVyZmFjZSBSb3VuZHRyaXBEZXRlY3REdG8ge1xyXG4gICAgZmlnbWFWZXJzaW9uOiBzdHJpbmc7XHJcbiAgICBtYW5hZ2VkUm9vdHM6IEFycmF5PHsgbm9kZUlkOiBzdHJpbmc7IG5hbWU6IHN0cmluZzsgcHJlZmFiVXVpZD86IHN0cmluZzsgZXJyb3I/OiBzdHJpbmcgfT47XHJcbiAgICBzZWxlY3RlZFJvb3RJZD86IHN0cmluZztcclxufVxyXG5cclxuaW50ZXJmYWNlIFJvdW5kdHJpcFByZXZpZXdEdG8ge1xyXG4gICAgcHJldmlld1Rva2VuPzogc3RyaW5nO1xyXG4gICAgcGFpclRva2VuPzogc3RyaW5nO1xyXG4gICAgcGFpclJlcXVpcmVkOiBib29sZWFuO1xyXG4gICAgcGFpckVsaWdpYmxlOiBib29sZWFuO1xyXG4gICAgZmlnbWFWZXJzaW9uOiBzdHJpbmc7XHJcbiAgICBzdXJmYWNlSWQ6IHN0cmluZztcclxuICAgIHByZWZhYlV1aWQ6IHN0cmluZztcclxuICAgIGFzc2V0VXJsOiBzdHJpbmc7XHJcbiAgICBsZWRnZXJHZW5lcmF0aW9uOiBudW1iZXI7XHJcbiAgICBibG9ja2Vyczogc3RyaW5nW107XHJcbiAgICBwbGFuOiB7XHJcbiAgICAgICAgYXBwbHk6IHVua25vd25bXTtcclxuICAgICAgICBwcmVzZXJ2ZUNvY29zOiB1bmtub3duW107XHJcbiAgICAgICAgY29udmVyZ2VkOiB1bmtub3duW107XHJcbiAgICAgICAgY29uZmxpY3RzOiB1bmtub3duW107XHJcbiAgICAgICAgdW5zdXBwb3J0ZWQ6IHVua25vd25bXTtcclxuICAgICAgICByZWFkb25seVVuY2hhbmdlZDogdW5rbm93bltdO1xyXG4gICAgfTtcclxufVxyXG5cclxuaW50ZXJmYWNlIFBhbmVsU3RhdGUge1xyXG4gICAgZG9jdW1lbnQ6IERvY3VtZW50RHRvIHwgbnVsbDtcclxuICAgIHNldHRpbmdzOiBJbXBvcnRTZXR0aW5ncztcclxuICAgIHByZWZlcnJlZEFjdGlvbnM6IE1hcDxzdHJpbmcsIEltcG9ydEFjdGlvbj47XHJcbiAgICBhY3Rpb25zOiBNYXA8c3RyaW5nLCBJbXBvcnRBY3Rpb24+O1xyXG4gICAga2luZHM6IE1hcDxzdHJpbmcsIE5vZGVLaW5kPjtcclxuICAgIGNvbW1vbkxpc3RQcmVmYWJzOiBNYXA8c3RyaW5nLCBzdHJpbmc+O1xyXG4gICAgcmVuZGVyS2luZHM6IE1hcDxzdHJpbmcsIE5vZGVLaW5kPjtcclxuICAgIHBhdGNoZXM6IFNldDxzdHJpbmc+O1xyXG4gICAgZXhwbGljaXRJZHM6IFNldDxzdHJpbmc+O1xyXG4gICAgbmFtZXM6IE1hcDxzdHJpbmcsIHN0cmluZz47XHJcbiAgICByZW5hbWVkSWRzOiBTZXQ8c3RyaW5nPjtcclxuICAgIGRlZmF1bHRzOiBNYXA8c3RyaW5nLCB7IGFjdGlvbjogSW1wb3J0QWN0aW9uOyBraW5kOiBOb2RlS2luZCB9PjtcclxuICAgIGNvbGxhcHNlZDogU2V0PHN0cmluZz47XHJcbiAgICBzdXBwcmVzc2VkOiBTZXQ8c3RyaW5nPjtcclxuICAgIHNlbGVjdGVkSWQ/OiBzdHJpbmc7XHJcbiAgICBzZWFyY2g6IHN0cmluZztcclxuICAgIGJ1c3k6IGJvb2xlYW47XHJcbiAgICBydW50aW1lQ29tcGF0aWJsZTogYm9vbGVhbjtcclxuICAgIGZvbnRBc3NldHM6IEZvbnRBc3NldE9wdGlvbltdO1xyXG59XHJcblxyXG5sZXQgcGFuZWxIb3N0OiBhbnkgPSBudWxsO1xyXG5sZXQgaW1wb3J0UmV2aWV3UGFuZWw6IEltcG9ydFJldmlld1BhbmVsIHwgbnVsbCA9IG51bGw7XHJcbmxldCB3b3JrZmxvdzogUGFuZWxXb3JrZmxvdyB8IG51bGwgPSBudWxsO1xyXG5sZXQgcGVuZGluZ0ltcG9ydFJldmlldzogSW1wb3J0UmV2aWV3IHwgbnVsbCA9IG51bGw7XHJcbmxldCBmb3JjZURvY3VtZW50UmVhZCA9IGZhbHNlO1xyXG5sZXQgdG9hc3RUaW1lcjogUmV0dXJuVHlwZTx0eXBlb2Ygc2V0VGltZW91dD4gfCBudWxsID0gbnVsbDtcclxubGV0IGltcG9ydEJ1dHRvblJlc2V0VGltZXI6IFJldHVyblR5cGU8dHlwZW9mIHNldFRpbWVvdXQ+IHwgbnVsbCA9IG51bGw7XHJcbmxldCBub2RlT3ZlcnJpZGVTYXZlVGFzazogUHJvbWlzZTx2b2lkPiA9IFByb21pc2UucmVzb2x2ZSgpO1xyXG5sZXQgcm91bmR0cmlwUHJldmlld1Rva2VuOiBzdHJpbmcgfCB1bmRlZmluZWQ7XHJcbmxldCByb3VuZHRyaXBQYWlyVG9rZW46IHN0cmluZyB8IHVuZGVmaW5lZDtcclxudHlwZSBGcmFtZUVkaXRvclN0YXRlID0gUGljazxQYW5lbFN0YXRlLCAnZG9jdW1lbnQnIHwgJ3ByZWZlcnJlZEFjdGlvbnMnIHwgJ2FjdGlvbnMnIHwgJ2tpbmRzJyB8ICdjb21tb25MaXN0UHJlZmFicycgfCAncmVuZGVyS2luZHMnIHwgJ3BhdGNoZXMnIHwgJ2V4cGxpY2l0SWRzJyB8ICduYW1lcycgfCAncmVuYW1lZElkcycgfCAnZGVmYXVsdHMnIHwgJ2NvbGxhcHNlZCcgfCAnc3VwcHJlc3NlZCcgfCAnc2VsZWN0ZWRJZCcgfCAnc2VhcmNoJz4gJiB7IHRyZWVTY3JvbGw6IG51bWJlcjsgcHJlc2V0Pzogc3RyaW5nIH07XHJcbmludGVyZmFjZSBGcmFtZUVkaXRvckl0ZW0geyBpdGVtOiBCYXRjaEZyYW1lSXRlbTsgZWRpdG9yPzogRnJhbWVFZGl0b3JTdGF0ZTsgY29uZmlndXJlZDogYm9vbGVhbiB9XHJcbmxldCBiYXRjaEl0ZW1zOiBGcmFtZUVkaXRvckl0ZW1bXSA9IFtdO1xyXG5sZXQgYWN0aXZlQmF0Y2hJZDogc3RyaW5nIHwgdW5kZWZpbmVkO1xyXG5sZXQgYmF0Y2hSZXN1bHQ6IEJhdGNoSW1wb3J0UmVzdWx0IHwgdW5kZWZpbmVkO1xyXG5sZXQgYmF0Y2hQcm9ncmVzczogQmF0Y2hQcm9ncmVzcyB8IHVuZGVmaW5lZDtcclxubGV0IGJhdGNoU3luY1Rhc2s6IFByb21pc2U8dm9pZD4gPSBQcm9taXNlLnJlc29sdmUoKTtcclxubGV0IGJhdGNoU3luY0Vycm9yOiB1bmtub3duO1xyXG5sZXQgYmF0Y2hJbXBvcnRQZW5kaW5nID0gZmFsc2U7XHJcbmxldCBiYXRjaFN0b3BSZXF1ZXN0ZWQgPSBmYWxzZTtcclxubGV0IHByZXZpZXdSZXZpc2lvbiA9IDA7XHJcbmxldCBwcmV2aWV3UmVhZFRhc2s6IFByb21pc2U8dW5rbm93bj4gPSBQcm9taXNlLnJlc29sdmUoKTtcclxubGV0IGJhdGNoUmVjb3ZlcnlUaW1lcjogUmV0dXJuVHlwZTx0eXBlb2Ygc2V0VGltZW91dD4gfCBudWxsID0gbnVsbDtcclxuXHJcbmNvbnN0IHN0YXRlOiBQYW5lbFN0YXRlID0ge1xyXG4gICAgZG9jdW1lbnQ6IG51bGwsXHJcbiAgICBzZXR0aW5nczogeyAuLi5ERUZBVUxUX1NFVFRJTkdTLCBsb2NhbFJlc291cmNlRm9sZGVyczogW10sIGZvbnRNYXA6IHt9IH0sXHJcbiAgICBwcmVmZXJyZWRBY3Rpb25zOiBuZXcgTWFwKCksXHJcbiAgICBhY3Rpb25zOiBuZXcgTWFwKCksXHJcbiAgICBraW5kczogbmV3IE1hcCgpLFxyXG4gICAgY29tbW9uTGlzdFByZWZhYnM6IG5ldyBNYXAoKSxcclxuICAgIHJlbmRlcktpbmRzOiBuZXcgTWFwKCksXHJcbiAgICBwYXRjaGVzOiBuZXcgU2V0KCksXHJcbiAgICBleHBsaWNpdElkczogbmV3IFNldCgpLFxyXG4gICAgbmFtZXM6IG5ldyBNYXAoKSxcclxuICAgIHJlbmFtZWRJZHM6IG5ldyBTZXQoKSxcclxuICAgIGRlZmF1bHRzOiBuZXcgTWFwKCksXHJcbiAgICBjb2xsYXBzZWQ6IG5ldyBTZXQoKSxcclxuICAgIHN1cHByZXNzZWQ6IG5ldyBTZXQoKSxcclxuICAgIHNlYXJjaDogJycsXHJcbiAgICBidXN5OiBmYWxzZSxcclxuICAgIHJ1bnRpbWVDb21wYXRpYmxlOiB0cnVlLFxyXG4gICAgZm9udEFzc2V0czogW10sXHJcbn07XHJcblxyXG5mdW5jdGlvbiBpZ25vcmVkSGlkZGVuRnJhbWUoZW50cnk6IEZyYW1lRWRpdG9ySXRlbSk6IGJvb2xlYW4ge1xyXG4gICAgcmV0dXJuIHN0YXRlLnNldHRpbmdzLmltcG9ydEhpZGRlbkxheWVycyA9PT0gZmFsc2UgJiYgZW50cnkuaXRlbS5kb2N1bWVudC50cmVlWzBdPy52aXNpYmxlID09PSBmYWxzZTtcclxufVxyXG5cclxuZnVuY3Rpb24gYXZhaWxhYmxlRnJhbWVzKCk6IEZyYW1lRWRpdG9ySXRlbVtdIHsgcmV0dXJuIGJhdGNoSXRlbXMuZmlsdGVyKChlbnRyeSkgPT4gIWlnbm9yZWRIaWRkZW5GcmFtZShlbnRyeSkpOyB9XHJcblxyXG5mdW5jdGlvbiBzZWxlY3RlZEZyYW1lcygpOiBGcmFtZUVkaXRvckl0ZW1bXSB7IHJldHVybiBhdmFpbGFibGVGcmFtZXMoKS5maWx0ZXIoKHsgaXRlbSB9KSA9PiBpdGVtLmVuYWJsZWQpOyB9XHJcblxyXG5mdW5jdGlvbiBlZGl0b3JTbmFwc2hvdCgpOiBGcmFtZUVkaXRvclN0YXRlIHtcclxuICAgIHJldHVybiB7XHJcbiAgICAgICAgZG9jdW1lbnQ6IHN0YXRlLmRvY3VtZW50LFxyXG4gICAgICAgIHByZWZlcnJlZEFjdGlvbnM6IG5ldyBNYXAoc3RhdGUucHJlZmVycmVkQWN0aW9ucyksIGFjdGlvbnM6IG5ldyBNYXAoc3RhdGUuYWN0aW9ucyksXHJcbiAgICAgICAga2luZHM6IG5ldyBNYXAoc3RhdGUua2luZHMpLCBwYXRjaGVzOiBuZXcgU2V0KHN0YXRlLnBhdGNoZXMpLCBleHBsaWNpdElkczogbmV3IFNldChzdGF0ZS5leHBsaWNpdElkcyksXHJcbiAgICAgICAgY29tbW9uTGlzdFByZWZhYnM6IG5ldyBNYXAoc3RhdGUuY29tbW9uTGlzdFByZWZhYnMpLCByZW5kZXJLaW5kczogbmV3IE1hcChzdGF0ZS5yZW5kZXJLaW5kcyksXHJcbiAgICAgICAgbmFtZXM6IG5ldyBNYXAoc3RhdGUubmFtZXMpLCByZW5hbWVkSWRzOiBuZXcgU2V0KHN0YXRlLnJlbmFtZWRJZHMpLCBkZWZhdWx0czogbmV3IE1hcChzdGF0ZS5kZWZhdWx0cyksXHJcbiAgICAgICAgY29sbGFwc2VkOiBuZXcgU2V0KHN0YXRlLmNvbGxhcHNlZCksIHN1cHByZXNzZWQ6IG5ldyBTZXQoc3RhdGUuc3VwcHJlc3NlZCksXHJcbiAgICAgICAgc2VsZWN0ZWRJZDogc3RhdGUuc2VsZWN0ZWRJZCwgc2VhcmNoOiBzdGF0ZS5zZWFyY2gsIHRyZWVTY3JvbGw6IGVsZW1lbnQoJyN0cmVlJykuc2Nyb2xsVG9wLFxyXG4gICAgICAgIHByZXNldDogQXJyYXkuZnJvbShyb290KCkucXVlcnlTZWxlY3RvckFsbDxIVE1MRWxlbWVudD4oJ1tkYXRhLXByZXNldF0nKSkuZmluZCgoYnV0dG9uKSA9PiBidXR0b24uY2xhc3NMaXN0LmNvbnRhaW5zKCdhY3RpdmUnKSk/LmRhdGFzZXQucHJlc2V0LFxyXG4gICAgfTtcclxufVxyXG5cclxuZnVuY3Rpb24gaW5pdGlhbEZyYW1lRWRpdG9yKGRvY3VtZW50OiBEb2N1bWVudER0byk6IEZyYW1lRWRpdG9yU3RhdGUge1xyXG4gICAgY29uc3QgZWRpdG9yOiBGcmFtZUVkaXRvclN0YXRlID0ge1xyXG4gICAgICAgIGRvY3VtZW50LCBwcmVmZXJyZWRBY3Rpb25zOiBuZXcgTWFwKCksIGFjdGlvbnM6IG5ldyBNYXAoKSwga2luZHM6IG5ldyBNYXAoKSxcclxuICAgICAgICBjb21tb25MaXN0UHJlZmFiczogbmV3IE1hcCgpLCByZW5kZXJLaW5kczogbmV3IE1hcCgpLFxyXG4gICAgICAgIHBhdGNoZXM6IGRlZmF1bHROaW5lU2xpY2VJZHMoZG9jdW1lbnQudHJlZSksIGV4cGxpY2l0SWRzOiBuZXcgU2V0KCksIG5hbWVzOiBuZXcgTWFwKCksIHJlbmFtZWRJZHM6IG5ldyBTZXQoKSxcclxuICAgICAgICBkZWZhdWx0czogbmV3IE1hcCgpLCBjb2xsYXBzZWQ6IG5ldyBTZXQoKSwgc3VwcHJlc3NlZDogbmV3IFNldCgpLCBzZWxlY3RlZElkOiBkb2N1bWVudC50cmVlWzBdPy5pZCxcclxuICAgICAgICBzZWFyY2g6ICcnLCB0cmVlU2Nyb2xsOiAwLCBwcmVzZXQ6ICdzbWFydCcsXHJcbiAgICB9O1xyXG4gICAgZm9yIChjb25zdCBub2RlIG9mIGZsYXR0ZW4oZG9jdW1lbnQudHJlZSkpIHtcclxuICAgICAgICBjb25zdCBhY3Rpb24gPSBzbWFydEFjdGlvbkZvck5vZGUobm9kZSk7XHJcbiAgICAgICAgZWRpdG9yLnByZWZlcnJlZEFjdGlvbnMuc2V0KG5vZGUuaWQsIGFjdGlvbik7IGVkaXRvci5raW5kcy5zZXQobm9kZS5pZCwgbm9kZS5raW5kKTtcclxuICAgICAgICBlZGl0b3IuZGVmYXVsdHMuc2V0KG5vZGUuaWQsIHsgYWN0aW9uLCBraW5kOiBub2RlLmtpbmQgfSk7IGVkaXRvci5uYW1lcy5zZXQobm9kZS5pZCwgbm9kZS5uYW1lKTtcclxuICAgICAgICBpZiAoY29tbW9uTGlzdFByZWZhYkZvclVybChub2RlLmNvbW1vbkxpc3RQcmVmYWIpKSBlZGl0b3IuY29tbW9uTGlzdFByZWZhYnMuc2V0KG5vZGUuaWQsIG5vZGUuY29tbW9uTGlzdFByZWZhYiEpO1xyXG4gICAgfVxyXG4gICAgZm9yIChjb25zdCBvdmVycmlkZSBvZiBkb2N1bWVudC5ub2RlT3ZlcnJpZGVzID8/IFtdKSB7XHJcbiAgICAgICAgY29uc3Qgbm9kZSA9IGZpbmROb2RlKG92ZXJyaWRlLmlkLCBkb2N1bWVudC50cmVlKTsgaWYgKCFub2RlKSBjb250aW51ZTtcclxuICAgICAgICBjb25zdCBuYW1lID0gc2FuaXRpemVOb2RlTmFtZShvdmVycmlkZS5uYW1lKTtcclxuICAgICAgICBpZiAobmFtZSAmJiBuYW1lICE9PSBub2RlLm5hbWUpIHsgZWRpdG9yLm5hbWVzLnNldChub2RlLmlkLCBuYW1lKTsgZWRpdG9yLnJlbmFtZWRJZHMuYWRkKG5vZGUuaWQpOyB9XHJcbiAgICAgICAgaWYgKG92ZXJyaWRlLmV4cGxpY2l0KSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGNvbW1vbkxpc3QgPSBjb21tb25MaXN0UHJlZmFiRm9yVXJsKG92ZXJyaWRlLmNvbW1vbkxpc3RQcmVmYWIpO1xyXG4gICAgICAgICAgICBpZiAoY29tbW9uTGlzdCkgZWRpdG9yLmNvbW1vbkxpc3RQcmVmYWJzLnNldChub2RlLmlkLCBjb21tb25MaXN0LnVybCk7XHJcbiAgICAgICAgICAgIGVkaXRvci5wcmVmZXJyZWRBY3Rpb25zLnNldChub2RlLmlkLCBzYWZlQWN0aW9uKG5vZGUsIG92ZXJyaWRlLmFjdGlvbiwgb3ZlcnJpZGUua2luZCA9PT0gJ2NvbW1vbkxpc3QnICYmIEJvb2xlYW4oY29tbW9uTGlzdCkpKTtcclxuICAgICAgICAgICAgZWRpdG9yLmtpbmRzLnNldChub2RlLmlkLCBjb21tb25MaXN0ICYmIG92ZXJyaWRlLmFjdGlvbiAhPT0gJ2dlbmVyYXRlJyA/ICdjb21tb25MaXN0J1xyXG4gICAgICAgICAgICAgICAgOiBvdmVycmlkZS5hY3Rpb24gPT09ICdlbXB0eScgPyBub2RlLmtpbmQgOiBvdmVycmlkZS5raW5kKTtcclxuICAgICAgICAgICAgaWYgKG92ZXJyaWRlLmFjdGlvbiA9PT0gJ3JlbmRlcicpIGVkaXRvci5yZW5kZXJLaW5kcy5zZXQobm9kZS5pZCwgb3ZlcnJpZGUua2luZCA9PT0gJ2J1dHRvbicgPyAnYnV0dG9uJyA6ICdzcHJpdGUnKTtcclxuICAgICAgICAgICAgaWYgKG5vZGUucGF0Y2hDYW5kaWRhdGUpIGVkaXRvci5wYXRjaGVzLmFkZChub2RlLmlkKTsgZWxzZSBlZGl0b3IucGF0Y2hlcy5kZWxldGUobm9kZS5pZCk7XHJcbiAgICAgICAgICAgIGVkaXRvci5leHBsaWNpdElkcy5hZGQobm9kZS5pZCk7IGVkaXRvci5wcmVzZXQgPSB1bmRlZmluZWQ7XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG4gICAgY29uc3QgcHJldmlldyA9IGNvbW1vbkxpc3RQcmV2aWV3KGVkaXRvcik7XHJcbiAgICBlZGl0b3IucGF0Y2hlcyA9IGRlZmF1bHROaW5lU2xpY2VJZHMocHJldmlldy50cmVlKTtcclxuICAgIGNvbnN0IGVmZmVjdGl2ZSA9IHJlc29sdmVFZmZlY3RpdmVBY3Rpb25zKHByZXZpZXcudHJlZSwgcHJldmlldy5wcmVmZXJyZWRBY3Rpb25zLCBlZGl0b3IucGF0Y2hlcywgZWRpdG9yLmV4cGxpY2l0SWRzLCBlZGl0b3IucmVuYW1lZElkcyxcclxuICAgICAgICBzdGF0ZS5zZXR0aW5ncy5pbXBvcnRIaWRkZW5MYXllcnMgIT09IGZhbHNlKTtcclxuICAgIGVkaXRvci5hY3Rpb25zID0gZWZmZWN0aXZlLmFjdGlvbnM7IGVkaXRvci5zdXBwcmVzc2VkID0gZWZmZWN0aXZlLnN1cHByZXNzZWQ7XHJcbiAgICByZXR1cm4gZWRpdG9yO1xyXG59XHJcblxyXG5mdW5jdGlvbiByZW1lbWJlckFjdGl2ZUZyYW1lKCk6IHZvaWQge1xyXG4gICAgY29uc3QgYWN0aXZlID0gYmF0Y2hJdGVtcy5maW5kKCh7IGl0ZW0gfSkgPT4gaXRlbS5pZCA9PT0gYWN0aXZlQmF0Y2hJZCk7XHJcbiAgICBpZiAoYWN0aXZlKSBhY3RpdmUuZWRpdG9yID0gZWRpdG9yU25hcHNob3QoKTtcclxufVxyXG5cclxuZnVuY3Rpb24gZnJhbWVOYW1lKGVudHJ5OiBGcmFtZUVkaXRvckl0ZW0pOiBzdHJpbmcge1xyXG4gICAgY29uc3QgZWRpdG9yID0gZW50cnkuaXRlbS5pZCA9PT0gYWN0aXZlQmF0Y2hJZCA/IHN0YXRlIDogZW50cnkuZWRpdG9yO1xyXG4gICAgcmV0dXJuIGVkaXRvcj8ubmFtZXMuZ2V0KGVudHJ5Lml0ZW0ucm9vdElkKSA/PyBlbnRyeS5pdGVtLmRvY3VtZW50Lm5vZGVPdmVycmlkZXM/LmZpbmQoKG92ZXJyaWRlKSA9PiBvdmVycmlkZS5pZCA9PT0gZW50cnkuaXRlbS5yb290SWQpPy5uYW1lID8/IGVudHJ5Lml0ZW0ubmFtZTtcclxufVxyXG5cclxuZnVuY3Rpb24gYmF0Y2hDb25mbGljdHMoKTogU2V0PHN0cmluZz4ge1xyXG4gICAgY29uc3QgbmFtZXMgPSBuZXcgTWFwPHN0cmluZywgc3RyaW5nW10+KCk7XHJcbiAgICBmb3IgKGNvbnN0IGVudHJ5IG9mIHNlbGVjdGVkRnJhbWVzKCkpIHtcclxuICAgICAgICBjb25zdCBrZXkgPSBzYW5pdGl6ZUFzc2V0TmFtZShmcmFtZU5hbWUoZW50cnkpKS50b0xvY2FsZUxvd2VyQ2FzZSgpO1xyXG4gICAgICAgIG5hbWVzLnNldChrZXksIFsuLi4obmFtZXMuZ2V0KGtleSkgPz8gW10pLCBlbnRyeS5pdGVtLmlkXSk7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gbmV3IFNldChBcnJheS5mcm9tKG5hbWVzLnZhbHVlcygpKS5maWx0ZXIoKGlkcykgPT4gaWRzLmxlbmd0aCA+IDEpLmZsYXQoKSk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGJhdGNoQ29udGV4dCgpOiBCYXRjaFdvcmtmbG93Q29udGV4dCB8IHVuZGVmaW5lZCB7XHJcbiAgICBpZiAoIWJhdGNoSXRlbXMubGVuZ3RoKSByZXR1cm4gdW5kZWZpbmVkO1xyXG4gICAgbGV0IG5vZGVzID0gMDtcclxuICAgIGxldCBzZWxlY3RlZE5vZGVzID0gMDtcclxuICAgIGZvciAoY29uc3QgZW50cnkgb2Ygc2VsZWN0ZWRGcmFtZXMoKSkge1xyXG4gICAgICAgIGNvbnN0IGVkaXRvciA9IGVudHJ5Lml0ZW0uaWQgPT09IGFjdGl2ZUJhdGNoSWQgPyBzdGF0ZSA6IGVudHJ5LmVkaXRvcjtcclxuICAgICAgICBjb25zdCBhbGwgPSBmbGF0dGVuKGVudHJ5Lml0ZW0uZG9jdW1lbnQudHJlZSk7XHJcbiAgICAgICAgbm9kZXMgKz0gYWxsLmxlbmd0aDtcclxuICAgICAgICBzZWxlY3RlZE5vZGVzICs9IGFsbC5maWx0ZXIoKG5vZGUpID0+IChlZGl0b3I/LmFjdGlvbnMuZ2V0KG5vZGUuaWQpID8/IG5vZGUuYWN0aW9uKSAhPT0gJ2lnbm9yZScpLmxlbmd0aDtcclxuICAgIH1cclxuICAgIHJldHVybiB7XHJcbiAgICAgICAgY291bnQ6IHNlbGVjdGVkRnJhbWVzKCkubGVuZ3RoLCB0b3RhbDogYXZhaWxhYmxlRnJhbWVzKCkubGVuZ3RoLCBub2Rlcywgc2VsZWN0ZWROb2RlcyxcclxuICAgICAgICBjb25mbGljdHM6IGJhdGNoQ29uZmxpY3RzKCkuc2l6ZSA+IDAsXHJcbiAgICAgICAgLi4uKGJhdGNoUmVzdWx0ID8geyByZXN1bHQ6IHtcclxuICAgICAgICAgICAgc3VjY2VzczogYmF0Y2hSZXN1bHQuaXRlbXMuZmlsdGVyKChpdGVtKSA9PiBpdGVtLnN0YXR1cyA9PT0gJ3N1Y2Nlc3MnKS5sZW5ndGgsXHJcbiAgICAgICAgICAgIGZhaWxlZDogYmF0Y2hSZXN1bHQuaXRlbXMuZmlsdGVyKChpdGVtKSA9PiBpdGVtLnN0YXR1cyA9PT0gJ2ZhaWxlZCcpLmxlbmd0aCxcclxuICAgICAgICAgICAgcGVuZGluZzogYmF0Y2hSZXN1bHQuaXRlbXMuZmlsdGVyKChpdGVtKSA9PiBpdGVtLnN0YXR1cyA9PT0gJ3BlbmRpbmcnKS5sZW5ndGgsXHJcbiAgICAgICAgICAgIHN0b3BwZWQ6IGJhdGNoUmVzdWx0LnN0b3BwZWQsXHJcbiAgICAgICAgfSB9IDoge30pLFxyXG4gICAgfTtcclxufVxyXG5cclxuZnVuY3Rpb24gYmF0Y2hGb250cygpOiBzdHJpbmdbXSB7XHJcbiAgICBpZiAoYmF0Y2hJdGVtcy5sZW5ndGgpIHJldHVybiBBcnJheS5mcm9tKG5ldyBTZXQoc2VsZWN0ZWRGcmFtZXMoKS5mbGF0TWFwKCh7IGl0ZW0gfSkgPT4gaXRlbS5kb2N1bWVudC5mb250cykpKTtcclxuICAgIGlmIChzdGF0ZS5zZXR0aW5ncy5pbXBvcnRIaWRkZW5MYXllcnMgPT09IGZhbHNlICYmIHN0YXRlLmRvY3VtZW50Py50cmVlLmV2ZXJ5KChub2RlKSA9PiBub2RlLnZpc2libGUgPT09IGZhbHNlKSkgcmV0dXJuIFtdO1xyXG4gICAgcmV0dXJuIHN0YXRlLmRvY3VtZW50Py5mb250cyA/PyBbXTtcclxufVxyXG5cclxuZnVuY3Rpb24gc3luY0JhdGNoSXRlbXMocHJlY2VkaW5nUHJldmlldzogUHJvbWlzZTx1bmtub3duPiA9IHByZXZpZXdSZWFkVGFzayk6IFByb21pc2U8dm9pZD4ge1xyXG4gICAgY29uc3QgaXRlbXMgPSBiYXRjaEl0ZW1zLm1hcCgoeyBpdGVtIH0pID0+ICh7IGlkOiBpdGVtLmlkLCBlbmFibGVkOiBpdGVtLmVuYWJsZWQgfSkpO1xyXG4gICAgYmF0Y2hTeW5jVGFzayA9IGJhdGNoU3luY1Rhc2suY2F0Y2goKCkgPT4gdW5kZWZpbmVkKS50aGVuKGFzeW5jICgpID0+IHtcclxuICAgICAgICBhd2FpdCBwcmVjZWRpbmdQcmV2aWV3LmNhdGNoKCgpID0+IHVuZGVmaW5lZCk7XHJcbiAgICAgICAgYXdhaXQgcmVxdWVzdCgnc3luYy1iYXRjaC1pdGVtcycsIGl0ZW1zKTtcclxuICAgICAgICBiYXRjaFN5bmNFcnJvciA9IHVuZGVmaW5lZDtcclxuICAgIH0pLmNhdGNoKChlcnJvcikgPT4ge1xyXG4gICAgICAgIGJhdGNoU3luY0Vycm9yID0gZXJyb3I7XHJcbiAgICAgICAgc2hvd1RvYXN0KGVycm9yTWVzc2FnZShlcnJvciwgJ+eVjOmdouWIl+ihqOS/neWtmOWksei0pe+8jOivt+mHjeivleOAgicpLCB0cnVlKTtcclxuICAgIH0pO1xyXG4gICAgcmV0dXJuIGJhdGNoU3luY1Rhc2s7XHJcbn1cclxuXHJcbmFzeW5jIGZ1bmN0aW9uIHdhaXRGb3JCYXRjaExpc3RSZWFkeSgpOiBQcm9taXNlPHZvaWQ+IHtcclxuICAgIC8vIFNuYXBzaG90IGJvdGggZGVwZW5kZW5jaWVzIGJlZm9yZSB3YWl0aW5nLiBMYXRlciBwcmV2aWV3cyBtYXkgdGhlbXNlbHZlc1xyXG4gICAgLy8gd2FpdCBmb3IgYSBuZXdseSBxdWV1ZWQgc3luYywgc28gbmV2ZXIgbWFrZSB0aGF0IHN5bmMgZGVwZW5kIG9uIHRoZW0uXHJcbiAgICBjb25zdCBwcmVjZWRpbmdTeW5jID0gYmF0Y2hTeW5jVGFzaztcclxuICAgIGNvbnN0IHByZWNlZGluZ1ByZXZpZXcgPSBwcmV2aWV3UmVhZFRhc2s7XHJcbiAgICBhd2FpdCBwcmVjZWRpbmdTeW5jO1xyXG4gICAgYXdhaXQgcHJlY2VkaW5nUHJldmlldy5jYXRjaCgoKSA9PiB1bmRlZmluZWQpO1xyXG4gICAgaWYgKGJhdGNoU3luY0Vycm9yKSB7XHJcbiAgICAgICAgY29uc3QgcHJldmlvdXNNZXNzYWdlID0gZXJyb3JNZXNzYWdlKGJhdGNoU3luY0Vycm9yLCAn55WM6Z2i5YiX6KGo5L+d5a2Y5aSx6LSl77yM6K+36YeN6K+V44CCJyk7XHJcbiAgICAgICAgLy8gQSBmYWlsZWQgc2F2ZSBsZWF2ZXMgdGhlIG9wdGltaXN0aWMgbGlzdCB1bmNvbmZpcm1lZC4gUmV0cnkgaXRzIGxhdGVzdFxyXG4gICAgICAgIC8vIGNvbnRlbnRzIG9uY2U7IG9ubHkgYSBzdWNjZXNzZnVsIGJhY2tlbmQgYWNrbm93bGVkZ2VtZW50IGNsZWFycyBpdC5cclxuICAgICAgICBhd2FpdCBzeW5jQmF0Y2hJdGVtcyhwcmVjZWRpbmdQcmV2aWV3KTtcclxuICAgICAgICBpZiAoYmF0Y2hTeW5jRXJyb3IpIHRocm93IGJhdGNoU3luY0Vycm9yO1xyXG4gICAgICAgIGlmIChlbGVtZW50KCcjd29ya2Zsb3ctZXJyb3ItbWVzc2FnZScpLnRleHRDb250ZW50ID09PSBwcmV2aW91c01lc3NhZ2UpIHdvcmtmbG93Py5jbGVhckVycm9yKCk7XHJcbiAgICAgICAgaWYgKGVsZW1lbnQoJyN0b2FzdCcpLnRleHRDb250ZW50ID09PSBwcmV2aW91c01lc3NhZ2UpIHNob3dUb2FzdCgn55WM6Z2i5YiX6KGo5bey5ZCM5q2l77yM5Y+v5Lul57un57ut44CCJyk7XHJcbiAgICB9XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGJhdGNoRWxlbWVudDxLIGV4dGVuZHMga2V5b2YgSFRNTEVsZW1lbnRUYWdOYW1lTWFwPih0YWc6IEssIHRleHQgPSAnJywgY2xhc3NOYW1lID0gJycpOiBIVE1MRWxlbWVudFRhZ05hbWVNYXBbS10ge1xyXG4gICAgY29uc3QgdmFsdWUgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KHRhZyk7XHJcbiAgICB2YWx1ZS50ZXh0Q29udGVudCA9IHRleHQ7XHJcbiAgICB2YWx1ZS5jbGFzc05hbWUgPSBjbGFzc05hbWU7XHJcbiAgICByZXR1cm4gdmFsdWU7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGJhdGNoQnV0dG9uKHRleHQ6IHN0cmluZywgYWN0aW9uOiAoKSA9PiB2b2lkLCBjbGFzc05hbWUgPSAndGV4dC1idXR0b24nKTogSFRNTEJ1dHRvbkVsZW1lbnQge1xyXG4gICAgY29uc3QgYnV0dG9uID0gYmF0Y2hFbGVtZW50KCdidXR0b24nLCB0ZXh0LCBjbGFzc05hbWUpO1xyXG4gICAgYnV0dG9uLnR5cGUgPSAnYnV0dG9uJztcclxuICAgIGJ1dHRvbi5kaXNhYmxlZCA9IHN0YXRlLmJ1c3k7XHJcbiAgICBidXR0b24ub25jbGljayA9IGFjdGlvbjtcclxuICAgIHJldHVybiBidXR0b247XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHJlbmRlckJhdGNoKCk6IHZvaWQge1xyXG4gICAgY29uc3QgZW5hYmxlZCA9IGJhdGNoSXRlbXMubGVuZ3RoID4gMDtcclxuICAgIGVsZW1lbnQoJyNiYXRjaC1zb3VyY2UtcmVnaW9uJykuaGlkZGVuID0gIWVuYWJsZWQ7XHJcbiAgICBlbGVtZW50KCcjYmF0Y2gtZnJhbWUtcmVnaW9uJykuaGlkZGVuID0gIWVuYWJsZWQ7XHJcbiAgICBlbGVtZW50KCcjYmF0Y2gtdGFyZ2V0LXJlZ2lvbicpLmhpZGRlbiA9ICFlbmFibGVkO1xyXG4gICAgZWxlbWVudCgnI2JhdGNoLXJlc3VsdC1yZWdpb24nKS5oaWRkZW4gPSAhZW5hYmxlZCB8fCAoIWJhdGNoUmVzdWx0ICYmICFiYXRjaFByb2dyZXNzKTtcclxuICAgIGNvbnN0IGdlbmVyaWNSZXZpZXcgPSByb290KCkucXVlcnlTZWxlY3RvcjxIVE1MRWxlbWVudD4oJy5yZXN1bHQtcmV2aWV3Jyk7XHJcbiAgICBpZiAoZ2VuZXJpY1JldmlldykgZ2VuZXJpY1Jldmlldy5oaWRkZW4gPSBlbmFibGVkO1xyXG4gICAgZWxlbWVudCgnI3ByZXNldC1zY29wZScpLnRleHRDb250ZW50ID0gZW5hYmxlZCA/ICfku4XkvZznlKjkuo7lvZPliY3nlYzpnaInIDogJ+S9nOeUqOS6juWFqOmDqOiKgueCuSc7XHJcbiAgICBjb25zdCBhdmFpbGFibGUgPSBhdmFpbGFibGVGcmFtZXMoKTtcclxuICAgIGNvbnN0IGhpZGRlbkNvdW50ID0gYmF0Y2hJdGVtcy5sZW5ndGggLSBhdmFpbGFibGUubGVuZ3RoO1xyXG4gICAgZWxlbWVudCgnI2JhdGNoLXNlbGVjdGVkLWNvdW50JykudGV4dENvbnRlbnQgPSBg5bey6YCJICR7c2VsZWN0ZWRGcmFtZXMoKS5sZW5ndGh9IC8gJHthdmFpbGFibGUubGVuZ3RofWBcclxuICAgICAgICArIChoaWRkZW5Db3VudCA/IGAgwrcgJHtoaWRkZW5Db3VudH0g5Liq6ZqQ6JeP55WM6Z2i5pys5qyh5b+955WlYCA6ICcnKTtcclxuICAgIGVsZW1lbnQ8SFRNTEJ1dHRvbkVsZW1lbnQ+KCcjYmF0Y2gtdG9nZ2xlLWFsbCcpLnRleHRDb250ZW50ID0gYXZhaWxhYmxlLmxlbmd0aCAmJiBzZWxlY3RlZEZyYW1lcygpLmxlbmd0aCA9PT0gYXZhaWxhYmxlLmxlbmd0aCA/ICflj5bmtojlhajpgIknIDogJ+WFqOmAiSc7XHJcbiAgICBlbGVtZW50PEhUTUxCdXR0b25FbGVtZW50PignI2JhdGNoLXRvZ2dsZS1hbGwnKS5kaXNhYmxlZCA9IHN0YXRlLmJ1c3kgfHwgYXZhaWxhYmxlLmxlbmd0aCA9PT0gMDtcclxuICAgIGNvbnN0IGxpc3QgPSBlbGVtZW50KCcjYmF0Y2gtc291cmNlLWxpc3QnKTtcclxuICAgIGNvbnN0IHRhYnMgPSBlbGVtZW50KCcjYmF0Y2gtZnJhbWUtdGFicycpO1xyXG4gICAgY29uc3QgdGFyZ2V0cyA9IGVsZW1lbnQoJyNiYXRjaC10YXJnZXQtbGlzdCcpO1xyXG4gICAgbGlzdC5yZXBsYWNlQ2hpbGRyZW4oKTsgdGFicy5yZXBsYWNlQ2hpbGRyZW4oKTsgdGFyZ2V0cy5yZXBsYWNlQ2hpbGRyZW4oKTtcclxuICAgIGNvbnN0IGNvbmZsaWN0cyA9IGJhdGNoQ29uZmxpY3RzKCk7XHJcbiAgICBmb3IgKGNvbnN0IGVudHJ5IG9mIGJhdGNoSXRlbXMpIHtcclxuICAgICAgICBjb25zdCB7IGl0ZW0gfSA9IGVudHJ5O1xyXG4gICAgICAgIGNvbnN0IGhpZGRlbklnbm9yZWQgPSBpZ25vcmVkSGlkZGVuRnJhbWUoZW50cnkpO1xyXG4gICAgICAgIGNvbnN0IHJvdyA9IGJhdGNoRWxlbWVudCgnZGl2JywgJycsIGBiYXRjaC1pdGVtJHtpdGVtLmVuYWJsZWQgJiYgIWhpZGRlbklnbm9yZWQgPyAnJyA6ICcgaXMtZGlzYWJsZWQnfWApO1xyXG4gICAgICAgIGNvbnN0IGNoZWNrZWQgPSBiYXRjaEVsZW1lbnQoJ2lucHV0Jyk7XHJcbiAgICAgICAgY2hlY2tlZC50eXBlID0gJ2NoZWNrYm94JzsgY2hlY2tlZC5jaGVja2VkID0gaXRlbS5lbmFibGVkICYmICFoaWRkZW5JZ25vcmVkOyBjaGVja2VkLmRpc2FibGVkID0gc3RhdGUuYnVzeSB8fCBoaWRkZW5JZ25vcmVkO1xyXG4gICAgICAgIGNoZWNrZWQuZGF0YXNldC5iYXRjaENoZWNrZWQgPSBpdGVtLmlkO1xyXG4gICAgICAgIGNoZWNrZWQuc2V0QXR0cmlidXRlKCdhcmlhLWxhYmVsJywgYOWvvOWFpSAke2ZyYW1lTmFtZShlbnRyeSl9YCk7XHJcbiAgICAgICAgY2hlY2tlZC5vbmNoYW5nZSA9ICgpID0+IHtcclxuICAgICAgICAgICAgaWYgKHN0YXRlLmJ1c3kgfHwgaGlkZGVuSWdub3JlZCkgcmV0dXJuO1xyXG4gICAgICAgICAgICBpdGVtLmVuYWJsZWQgPSBjaGVja2VkLmNoZWNrZWQ7XHJcbiAgICAgICAgICAgIHN5bmNCYXRjaEl0ZW1zKCk7XHJcbiAgICAgICAgICAgIHJlbmRlckJhdGNoKCk7IHJlbmRlckZvbnRNYXAoKTsgd29ya2Zsb3c/LnJlbmRlcigpO1xyXG4gICAgICAgICAgICBpZiAoYWN0aXZlQmF0Y2hJZCA9PT0gaXRlbS5pZCAmJiAhaXRlbS5lbmFibGVkICYmIHNlbGVjdGVkRnJhbWVzKCkubGVuZ3RoKSB2b2lkIGFjdGl2YXRlRnJhbWUoc2VsZWN0ZWRGcmFtZXMoKVswXS5pdGVtLmlkKTtcclxuICAgICAgICB9O1xyXG4gICAgICAgIGNvbnN0IGNvcHkgPSBiYXRjaEVsZW1lbnQoJ2RpdicsICcnLCAnYmF0Y2gtaXRlbS1jb3B5Jyk7XHJcbiAgICAgICAgY29uc3QgdGl0bGUgPSBiYXRjaEVsZW1lbnQoJ2RpdicsICcnLCAnYmF0Y2gtaXRlbS10aXRsZScpO1xyXG4gICAgICAgIHRpdGxlLmFwcGVuZChiYXRjaEVsZW1lbnQoJ3NwYW4nLCBmcmFtZU5hbWUoZW50cnkpKSwgYmF0Y2hFbGVtZW50KCdzcGFuJywgZW50cnkuY29uZmlndXJlZCA/ICflt7LphY3nva4nIDogJ+aZuuiDvem7mOiupCcsIGBiYWRnZSR7ZW50cnkuY29uZmlndXJlZCA/ICcnIDogJyBzdWJ0bGUnfWApKTtcclxuICAgICAgICBpZiAoaGlkZGVuSWdub3JlZCkgdGl0bGUuYXBwZW5kKGJhdGNoRWxlbWVudCgnc3BhbicsICfpmpDol48gwrcg5pys5qyh5b+955WlJywgJ2JhZGdlIHN1YnRsZScpKTtcclxuICAgICAgICBpZiAoY29uZmxpY3RzLmhhcyhpdGVtLmlkKSkgdGl0bGUuYXBwZW5kKGJhdGNoRWxlbWVudCgnc3BhbicsICflkI3np7DlhrLnqoEnLCAnYmF0Y2gtc3RhdHVzLWZhaWxlZCcpKTtcclxuICAgICAgICBjb3B5LmFwcGVuZCh0aXRsZSwgYmF0Y2hFbGVtZW50KCdkaXYnLCBgJHtpdGVtLnNlY3Rpb25OYW1lID8gYCR7aXRlbS5zZWN0aW9uTmFtZX0gLyBgIDogJyd9JHtpdGVtLmRvY3VtZW50LmZpbGVOYW1lfSDCtyAke2ZsYXR0ZW4oaXRlbS5kb2N1bWVudC50cmVlKS5sZW5ndGh9IOiKgueCuWAsICdiYXRjaC1pdGVtLW1ldGEnKSk7XHJcbiAgICAgICAgY29uc3QgYWN0aW9ucyA9IGJhdGNoRWxlbWVudCgnZGl2JywgJycsICdiYXRjaC1pdGVtLWFjdGlvbnMnKTtcclxuICAgICAgICBjb25zdCBjb25maWd1cmUgPSBiYXRjaEJ1dHRvbihoaWRkZW5JZ25vcmVkID8gJ+WFgeiuuOWvvOWFpemakOiXj+WbvuWxgicgOiAn6LCD5pW06IqC54K5JywgKCkgPT4ge1xyXG4gICAgICAgICAgICBpZiAoaGlkZGVuSWdub3JlZCkgeyB2b2lkIHNldEltcG9ydEhpZGRlbkxheWVycyh0cnVlKTsgcmV0dXJuOyB9XHJcbiAgICAgICAgICAgIGlmICghaXRlbS5lbmFibGVkKSB7IGl0ZW0uZW5hYmxlZCA9IHRydWU7IHN5bmNCYXRjaEl0ZW1zKCk7IH1cclxuICAgICAgICAgICAgdm9pZCBhY3RpdmF0ZUZyYW1lKGl0ZW0uaWQsIHRydWUpO1xyXG4gICAgICAgIH0pO1xyXG4gICAgICAgIGlmIChoaWRkZW5JZ25vcmVkKSBjb25maWd1cmUudGl0bGUgPSAn5LuF5L+u5pS55a+85YWl6YCJ6aG577yM5LiN5pS55Y+YIEZpZ21hIOWbvuWxgueahOaYvumakO+8m+W3suaciSBQcmVmYWIg5LiN5Lya5Yig6ZmkJztcclxuICAgICAgICBjb25maWd1cmUuZGF0YXNldC5iYXRjaENvbmZpZ3VyZSA9IGl0ZW0uaWQ7XHJcbiAgICAgICAgY29uc3QgcmVtb3ZlID0gYmF0Y2hCdXR0b24oJ8OXJywgKCkgPT4ge1xyXG4gICAgICAgICAgICBpZiAoc3RhdGUuYnVzeSkgcmV0dXJuO1xyXG4gICAgICAgICAgICByZW1lbWJlckFjdGl2ZUZyYW1lKCk7XHJcbiAgICAgICAgICAgIGJhdGNoSXRlbXMgPSBiYXRjaEl0ZW1zLmZpbHRlcigoY2FuZGlkYXRlKSA9PiBjYW5kaWRhdGUuaXRlbS5pZCAhPT0gaXRlbS5pZCk7XHJcbiAgICAgICAgICAgIGxldCBuZXh0SWQ6IHN0cmluZyB8IHVuZGVmaW5lZDtcclxuICAgICAgICAgICAgaWYgKGFjdGl2ZUJhdGNoSWQgPT09IGl0ZW0uaWQpIHtcclxuICAgICAgICAgICAgICAgIGFjdGl2ZUJhdGNoSWQgPSB1bmRlZmluZWQ7XHJcbiAgICAgICAgICAgICAgICBpZiAoc2VsZWN0ZWRGcmFtZXMoKS5sZW5ndGgpIG5leHRJZCA9IHNlbGVjdGVkRnJhbWVzKClbMF0uaXRlbS5pZDtcclxuICAgICAgICAgICAgICAgIGVsc2UgaWYgKGJhdGNoSXRlbXMubGVuZ3RoKSBuZXh0SWQgPSBiYXRjaEl0ZW1zWzBdLml0ZW0uaWQ7XHJcbiAgICAgICAgICAgICAgICBlbHNlIHsgc3RhdGUuZG9jdW1lbnQgPSBudWxsOyByZW5kZXJUcmVlKCk7IHdvcmtmbG93Py5iYXRjaFJlYWR5KCk7IH1cclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBzeW5jQmF0Y2hJdGVtcygpO1xyXG4gICAgICAgICAgICBpZiAobmV4dElkKSB2b2lkIGFjdGl2YXRlRnJhbWUobmV4dElkKTtcclxuICAgICAgICAgICAgcmVuZGVyQmF0Y2goKTsgcmVuZGVyRm9udE1hcCgpOyB3b3JrZmxvdz8ucmVuZGVyKCk7XHJcbiAgICAgICAgfSwgJ2ljb24tYnV0dG9uJyk7XHJcbiAgICAgICAgcmVtb3ZlLmRhdGFzZXQuYmF0Y2hSZW1vdmUgPSBpdGVtLmlkOyByZW1vdmUuc2V0QXR0cmlidXRlKCdhcmlhLWxhYmVsJywgYOenu+mZpCAke2ZyYW1lTmFtZShlbnRyeSl9YCk7XHJcbiAgICAgICAgYWN0aW9ucy5hcHBlbmQoY29uZmlndXJlLCByZW1vdmUpOyByb3cuYXBwZW5kKGNoZWNrZWQsIGNvcHksIGFjdGlvbnMpOyBsaXN0LmFwcGVuZChyb3cpO1xyXG4gICAgICAgIGlmICghaXRlbS5lbmFibGVkIHx8IGhpZGRlbklnbm9yZWQpIGNvbnRpbnVlO1xyXG4gICAgICAgIGNvbnN0IHRhYiA9IGJhdGNoQnV0dG9uKCcnLCAoKSA9PiB7IHZvaWQgYWN0aXZhdGVGcmFtZShpdGVtLmlkKTsgfSwgJ2JhdGNoLWZyYW1lLXRhYicpO1xyXG4gICAgICAgIHRhYi5kYXRhc2V0LmJhdGNoRnJhbWUgPSBpdGVtLmlkOyB0YWIuc2V0QXR0cmlidXRlKCdyb2xlJywgJ3RhYicpOyB0YWIuc2V0QXR0cmlidXRlKCdhcmlhLXNlbGVjdGVkJywgU3RyaW5nKGFjdGl2ZUJhdGNoSWQgPT09IGl0ZW0uaWQpKTtcclxuICAgICAgICB0YWIuYXBwZW5kKGJhdGNoRWxlbWVudCgnc3Ryb25nJywgZnJhbWVOYW1lKGVudHJ5KSksIGJhdGNoRWxlbWVudCgnc21hbGwnLCBlbnRyeS5jb25maWd1cmVkID8gJ+W3sumFjee9riDCtyDoh6rliqjkv53nlZknIDogJ+aZuuiDvem7mOiupCcpKTtcclxuICAgICAgICB0YWJzLmFwcGVuZCh0YWIpO1xyXG4gICAgICAgIGNvbnN0IHRhcmdldCA9IGJhdGNoRWxlbWVudCgnbGFiZWwnLCAnJywgYGJhdGNoLXRhcmdldC1yb3cke2NvbmZsaWN0cy5oYXMoaXRlbS5pZCkgPyAnIGlzLWNvbmZsaWN0JyA6ICcnfWApO1xyXG4gICAgICAgIHRhcmdldC5hcHBlbmQoYmF0Y2hFbGVtZW50KCdzcGFuJywgaXRlbS5uYW1lKSk7XHJcbiAgICAgICAgY29uc3QgbmFtZSA9IGJhdGNoRWxlbWVudCgnaW5wdXQnKTtcclxuICAgICAgICBuYW1lLnR5cGUgPSAndGV4dCc7IG5hbWUudmFsdWUgPSBmcmFtZU5hbWUoZW50cnkpOyBuYW1lLmRpc2FibGVkID0gc3RhdGUuYnVzeTsgbmFtZS5kYXRhc2V0LmJhdGNoTmFtZSA9IGl0ZW0uaWQ7XHJcbiAgICAgICAgbmFtZS5zZXRBdHRyaWJ1dGUoJ2FyaWEtbGFiZWwnLCBgJHtpdGVtLm5hbWV9IOeahCBQcmVmYWIg5ZCN56ewYCk7XHJcbiAgICAgICAgbmFtZS50aXRsZSA9IGBhc3NldHMvJHtlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjcHJlZmFiLWZvbGRlcicpLnZhbHVlfS8ke3Nhbml0aXplQXNzZXROYW1lKGZyYW1lTmFtZShlbnRyeSkpfS5wcmVmYWJgO1xyXG4gICAgICAgIG5hbWUub25jaGFuZ2UgPSAoKSA9PiB7IHZvaWQgcmVuYW1lRnJhbWUoZW50cnksIG5hbWUudmFsdWUpOyB9O1xyXG4gICAgICAgIHRhcmdldC5hcHBlbmQobmFtZSk7IHRhcmdldHMuYXBwZW5kKHRhcmdldCk7XHJcbiAgICB9XHJcbiAgICBjb25zdCBhY3RpdmUgPSBiYXRjaEl0ZW1zLmZpbmQoKHsgaXRlbSB9KSA9PiBpdGVtLmlkID09PSBhY3RpdmVCYXRjaElkKTtcclxuICAgIGVsZW1lbnQoJyNiYXRjaC1hY3RpdmUtbmFtZScpLnRleHRDb250ZW50ID0gYWN0aXZlID8gYOato+WcqOiwg+aVtO+8miR7ZnJhbWVOYW1lKGFjdGl2ZSl9YCA6ICfpgInmi6nkuIDkuKrnlYzpnaLlvIDlp4vosIPmlbQnO1xyXG4gICAgZWxlbWVudCgnI2JhdGNoLWFjdGl2ZS1zdGF0dXMnKS50ZXh0Q29udGVudCA9IGFjdGl2ZSAmJiBpZ25vcmVkSGlkZGVuRnJhbWUoYWN0aXZlKSA/ICfpmpDol48gwrcg5pys5qyh5b+955WlJ1xyXG4gICAgICAgIDogYWN0aXZlPy5jb25maWd1cmVkID8gJ+S/ruaUueW3suS/neeVmScgOiAn5rK/55So5pm66IO96buY6K6kJztcclxuICAgIGVsZW1lbnQoJyNiYXRjaC1jb25mbGljdHMnKS5oaWRkZW4gPSBjb25mbGljdHMuc2l6ZSA9PT0gMDtcclxuICAgIGVsZW1lbnQoJyNiYXRjaC1jb25mbGljdHMnKS50ZXh0Q29udGVudCA9IGDmnIkgJHtjb25mbGljdHMuc2l6ZX0g5Liq55WM6Z2i55qEIFByZWZhYiDmlofku7blkI3ph43lpI3vvIjlv73nlaXlpKflsI/lhpnvvInjgILor7fmlLnlkI3lkI7lvIDlp4vlr7zlhaXjgIJgO1xyXG4gICAgcmVuZGVyQmF0Y2hSZXN1bHRzKCk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHJlbmRlckJhdGNoUmVzdWx0cygpOiB2b2lkIHtcclxuICAgIGNvbnN0IHJvd3MgPSBiYXRjaFByb2dyZXNzPy5pdGVtcyA/PyBiYXRjaFJlc3VsdD8uaXRlbXMgPz8gW107XHJcbiAgICBjb25zdCBsaXN0ID0gZWxlbWVudCgnI2JhdGNoLXJlc3VsdC1saXN0Jyk7IGxpc3QucmVwbGFjZUNoaWxkcmVuKCk7XHJcbiAgICBmb3IgKGNvbnN0IGl0ZW0gb2Ygcm93cykge1xyXG4gICAgICAgIGNvbnN0IHJvdyA9IGJhdGNoRWxlbWVudCgnZGl2JywgJycsICdiYXRjaC1pdGVtJyk7XHJcbiAgICAgICAgY29uc3QgY29weSA9IGJhdGNoRWxlbWVudCgnZGl2JywgJycsICdiYXRjaC1pdGVtLWNvcHknKTtcclxuICAgICAgICBjb3B5LmFwcGVuZChiYXRjaEVsZW1lbnQoJ2RpdicsIGl0ZW0ubmFtZSwgJ2JhdGNoLWl0ZW0tdGl0bGUnKSwgYmF0Y2hFbGVtZW50KCdkaXYnLCBpdGVtLmVycm9yID8/IGl0ZW0ucHJlZmFiVXJsID8/IGl0ZW0ud2FybmluZ3M/LmpvaW4oJ++8mycpID8/IChpdGVtLnN0YXR1cyA9PT0gJ3BlbmRpbmcnID8gJ+etieW+hee7p+e7reWvvOWFpScgOiAnJyksICdiYXRjaC1pdGVtLW1ldGEnKSk7XHJcbiAgICAgICAgY29uc3Qgc3RhdHVzID0geyBwZW5kaW5nOiAn5pyq5a6M5oiQJywgcnVubmluZzogJ+ato+WcqOWvvOWFpScsIHN1Y2Nlc3M6ICflt7LlrozmiJAnLCBmYWlsZWQ6ICflpLHotKUnIH1baXRlbS5zdGF0dXNdO1xyXG4gICAgICAgIGNvbnN0IGFjdGlvbnMgPSBiYXRjaEVsZW1lbnQoJ2RpdicsICcnLCAnYmF0Y2gtaXRlbS1hY3Rpb25zJyk7XHJcbiAgICAgICAgYWN0aW9ucy5hcHBlbmQoYmF0Y2hFbGVtZW50KCdzcGFuJywgc3RhdHVzLCBgYmF0Y2gtc3RhdHVzLSR7aXRlbS5zdGF0dXN9YCkpO1xyXG4gICAgICAgIGlmIChpdGVtLnJldmlld0lkIHx8IGl0ZW0ucmV2aWV3KSB7XHJcbiAgICAgICAgICAgIGNvbnN0IHJldmlldyA9IGJhdGNoQnV0dG9uKCfmo4Dmn6Xnu5PmnpwnLCAoKSA9PiB7IHZvaWQgb3BlbkJhdGNoUmV2aWV3KGl0ZW0pOyB9KTtcclxuICAgICAgICAgICAgcmV2aWV3LmRhdGFzZXQuYmF0Y2hSZXZpZXcgPSBpdGVtLmlkOyBhY3Rpb25zLmFwcGVuZChyZXZpZXcpO1xyXG4gICAgICAgIH1cclxuICAgICAgICByb3cuYXBwZW5kKGNvcHksIGFjdGlvbnMpOyBsaXN0LmFwcGVuZChyb3cpO1xyXG4gICAgfVxyXG4gICAgY29uc3Qgc3VjY2VzcyA9IHJvd3MuZmlsdGVyKChpdGVtKSA9PiBpdGVtLnN0YXR1cyA9PT0gJ3N1Y2Nlc3MnKS5sZW5ndGg7XHJcbiAgICBjb25zdCBmYWlsZWQgPSByb3dzLmZpbHRlcigoaXRlbSkgPT4gaXRlbS5zdGF0dXMgPT09ICdmYWlsZWQnKS5sZW5ndGg7XHJcbiAgICBjb25zdCBwZW5kaW5nID0gcm93cy5maWx0ZXIoKGl0ZW0pID0+IGl0ZW0uc3RhdHVzID09PSAncGVuZGluZycpLmxlbmd0aDtcclxuICAgIGVsZW1lbnQoJyNiYXRjaC1yZXN1bHQtY291bnQnKS50ZXh0Q29udGVudCA9IGAke3N1Y2Nlc3N9IC8gJHtyb3dzLmxlbmd0aH0g5bey5a6M5oiQYDtcclxuICAgIGVsZW1lbnQ8SFRNTEJ1dHRvbkVsZW1lbnQ+KCcjYmF0Y2gtcmV0cnktZmFpbGVkJykuaGlkZGVuID0gIWZhaWxlZCB8fCBzdGF0ZS5idXN5O1xyXG4gICAgZWxlbWVudDxIVE1MQnV0dG9uRWxlbWVudD4oJyNiYXRjaC1yZXN1bWUtcGVuZGluZycpLmhpZGRlbiA9ICFwZW5kaW5nIHx8IHN0YXRlLmJ1c3k7XHJcbiAgICBlbGVtZW50KCcjYmF0Y2gtcmVzdWx0LW5vdGUnKS50ZXh0Q29udGVudCA9IHJvd3Muc29tZSgoaXRlbSkgPT4gaXRlbS5yZXF1aXJlc0F0dGVudGlvbilcclxuICAgICAgICA/ICfpg6jliIbpobnnmoTkv53lrZjnirbmgIHpnIDopoHmo4Dmn6XjgILor7flhYjlnKggQ29jb3Mg56Gu6K6k5b2T5YmN55uu5qCH5LiO5L+d5a2Y54q25oCB77yM5YaN6YeN6K+V5oiW57un57ut44CCJ1xyXG4gICAgICAgIDogJ+eCueWHu+avj+S4gOmhueeahOKAnOajgOafpee7k+aenOKAneafpeeci+WvueW6lOaKpeWRiu+8m+mHjeivleWSjOe7p+e7reS8mui3s+i/h+W3suWujOaIkOmhueOAgic7XHJcbn1cclxuXHJcbmFzeW5jIGZ1bmN0aW9uIG9wZW5CYXRjaFJldmlldyhpdGVtOiBCYXRjaEltcG9ydEl0ZW1SZXN1bHQpOiBQcm9taXNlPHZvaWQ+IHtcclxuICAgIGlmIChzdGF0ZS5idXN5KSByZXR1cm47XHJcbiAgICB0cnkge1xyXG4gICAgICAgIGNvbnN0IHJldmlld0lkID0gaXRlbS5yZXZpZXdJZCA/PyBpdGVtLnJldmlldz8uaWQ7XHJcbiAgICAgICAgY29uc3QgcmV2aWV3ID0gcmV2aWV3SWQgPyBhd2FpdCByZXF1ZXN0PEltcG9ydFJldmlldyB8IG51bGw+KCdnZXQtaW1wb3J0LXJldmlldycsIHJldmlld0lkKSA6IG51bGw7XHJcbiAgICAgICAgaWYgKCFyZXZpZXcpIHRocm93IG5ldyBFcnJvcign6K+l6aG55qOA5p+l5oql5ZGK5bey6L+H5pyf77yM6K+36YeN5paw5a+85YWl5ZCO5p+l55yL44CCJyk7XHJcbiAgICAgICAgaW1wb3J0UmV2aWV3UGFuZWw/Lm9wZW4ocmV2aWV3KTtcclxuICAgIH0gY2F0Y2ggKGVycm9yKSB7IHNob3dUb2FzdChlcnJvck1lc3NhZ2UoZXJyb3IsICfor7vlj5bmo4Dmn6Xnu5PmnpzlpLHotKXjgIInKSwgdHJ1ZSk7IH1cclxufVxyXG5cclxuYXN5bmMgZnVuY3Rpb24gYWN0aXZhdGVGcmFtZShpZDogc3RyaW5nLCBuYXZpZ2F0ZSA9IGZhbHNlKTogUHJvbWlzZTx2b2lkPiB7XHJcbiAgICBpZiAoc3RhdGUuYnVzeSkgcmV0dXJuO1xyXG4gICAgY29uc3QgZW50cnkgPSBiYXRjaEl0ZW1zLmZpbmQoKHsgaXRlbSB9KSA9PiBpdGVtLmlkID09PSBpZCk7XHJcbiAgICBpZiAoIWVudHJ5KSByZXR1cm47XHJcbiAgICBjb25zdCBhbHJlYWR5QWN0aXZlID0gYWN0aXZlQmF0Y2hJZCA9PT0gaWQgJiYgc3RhdGUuZG9jdW1lbnQ7XHJcbiAgICByZW1lbWJlckFjdGl2ZUZyYW1lKCk7XHJcbiAgICBjb25zdCBvbGRJZCA9IGFjdGl2ZUJhdGNoSWQ7XHJcbiAgICBjb25zdCBvbGRFZGl0b3IgPSBlZGl0b3JTbmFwc2hvdCgpO1xyXG4gICAgY29uc3Qgc2V0dGluZ3MgPSByZWFkU2V0dGluZ3MoZmFsc2UpOyBpZiAoc2V0dGluZ3MpIHN0YXRlLnNldHRpbmdzID0gc2V0dGluZ3M7XHJcbiAgICBwcmV2aWV3UmV2aXNpb24rKztcclxuICAgIHNldEJ1c3kodHJ1ZSk7XHJcbiAgICB0cnkge1xyXG4gICAgICAgIGF3YWl0IHdhaXRGb3JCYXRjaExpc3RSZWFkeSgpO1xyXG4gICAgICAgIGNvbnN0IGxvYWRlZCA9IGFscmVhZHlBY3RpdmUgPyBzdGF0ZS5kb2N1bWVudCA6IGF3YWl0IHJlcXVlc3Q8RG9jdW1lbnREdG8+KCdhY3RpdmF0ZS1iYXRjaC1pdGVtJywgaWQpO1xyXG4gICAgICAgIGlmICghYWxyZWFkeUFjdGl2ZSAmJiBsb2FkZWQ/LmZvbnRBc3NldHMpIHtcclxuICAgICAgICAgICAgc3RhdGUuZm9udEFzc2V0cyA9IGxvYWRlZC5mb250QXNzZXRzO1xyXG4gICAgICAgICAgICBlbnRyeS5pdGVtLmRvY3VtZW50LmZvbnRBc3NldHMgPSBsb2FkZWQuZm9udEFzc2V0cztcclxuICAgICAgICB9XHJcbiAgICAgICAgYWN0aXZlQmF0Y2hJZCA9IGlkO1xyXG4gICAgICAgIGlmIChlbnRyeS5lZGl0b3IpIHsgT2JqZWN0LmFzc2lnbihzdGF0ZSwgZW50cnkuZWRpdG9yKTsgcmVjb25jaWxlQWN0aW9ucygpOyB9XHJcbiAgICAgICAgZWxzZSBpbml0aWFsaXplRG9jdW1lbnQobG9hZGVkID8/IGVudHJ5Lml0ZW0uZG9jdW1lbnQsIGZhbHNlKTtcclxuICAgICAgICBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjdHJlZS1zZWFyY2gnKS52YWx1ZSA9IHN0YXRlLnNlYXJjaDtcclxuICAgICAgICBlbGVtZW50KCcjZmlsZS1uYW1lJykudGV4dENvbnRlbnQgPSBzdGF0ZS5kb2N1bWVudD8uZmlsZU5hbWUgPz8gJyc7XHJcbiAgICAgICAgZWxlbWVudCgnI3ByZXZpZXctc3RhZ2UnKS5jbGFzc0xpc3QucmVtb3ZlKCdoYXMtaW1hZ2UnLCAnaXMtbG9hZGluZycpO1xyXG4gICAgICAgIGVsZW1lbnQoJyNwcmV2aWV3LWltYWdlJykucmVtb3ZlQXR0cmlidXRlKCdzcmMnKTtcclxuICAgICAgICBlbGVtZW50KCcjcHJldmlldy1tZXRhJykudGV4dENvbnRlbnQgPSAn6YCJ5oup6IqC54K55p+l55yL6aKE6KeIJztcclxuICAgICAgICByZW5kZXJUcmVlKCk7XHJcbiAgICAgICAgZWxlbWVudCgnI3RyZWUnKS5zY3JvbGxUb3AgPSBlbnRyeS5lZGl0b3I/LnRyZWVTY3JvbGwgPz8gMDtcclxuICAgICAgICBjb25zdCBwcmVzZXQgPSBlbnRyeS5lZGl0b3IgPyBlbnRyeS5lZGl0b3IucHJlc2V0IDogc3RhdGUuZXhwbGljaXRJZHMuc2l6ZSA/IHVuZGVmaW5lZCA6ICdzbWFydCc7XHJcbiAgICAgICAgcm9vdCgpLnF1ZXJ5U2VsZWN0b3JBbGw8SFRNTEVsZW1lbnQ+KCdbZGF0YS1wcmVzZXRdJykuZm9yRWFjaCgoYnV0dG9uKSA9PiBidXR0b24uY2xhc3NMaXN0LnRvZ2dsZSgnYWN0aXZlJywgYnV0dG9uLmRhdGFzZXQucHJlc2V0ID09PSBwcmVzZXQpKTtcclxuICAgICAgICByZW5kZXJGb250TWFwKCk7XHJcbiAgICB9IGNhdGNoIChlcnJvcikge1xyXG4gICAgICAgIGFjdGl2ZUJhdGNoSWQgPSBvbGRJZDsgT2JqZWN0LmFzc2lnbihzdGF0ZSwgb2xkRWRpdG9yKTtcclxuICAgICAgICBzaG93VG9hc3QoZXJyb3JNZXNzYWdlKGVycm9yLCAn5YiH5o2i55WM6Z2i5aSx6LSl77yM6K+36YeN6K+V44CCJyksIHRydWUpO1xyXG4gICAgfSBmaW5hbGx5IHtcclxuICAgICAgICBzZXRCdXN5KGZhbHNlKTsgcmVuZGVyQmF0Y2goKTsgdXBkYXRlU3VtbWFyeSgpO1xyXG4gICAgICAgIGlmIChuYXZpZ2F0ZSAmJiBhY3RpdmVCYXRjaElkID09PSBpZCkgd29ya2Zsb3c/Lm5hdmlnYXRlKDIpO1xyXG4gICAgICAgIGlmIChhY3RpdmVCYXRjaElkID09PSBpZCAmJiB3b3JrZmxvdz8uc3RlcCA9PT0gMiAmJiBzdGF0ZS5zZWxlY3RlZElkKSB7XHJcbiAgICAgICAgICAgIGNvbnN0IHNlbGVjdGVkID0gZmluZE5vZGUoc3RhdGUuc2VsZWN0ZWRJZCk7IGlmIChzZWxlY3RlZCkgdm9pZCBwcmV2aWV3KHNlbGVjdGVkKTtcclxuICAgICAgICB9XHJcbiAgICB9XHJcbn1cclxuXHJcbmFzeW5jIGZ1bmN0aW9uIHJlbmFtZUZyYW1lKGVudHJ5OiBGcmFtZUVkaXRvckl0ZW0sIHZhbHVlOiBzdHJpbmcpOiBQcm9taXNlPHZvaWQ+IHtcclxuICAgIGlmIChzdGF0ZS5idXN5KSByZXR1cm47XHJcbiAgICBjb25zdCBuYW1lID0gc2FuaXRpemVOb2RlTmFtZSh2YWx1ZSk7XHJcbiAgICBpZiAoIW5hbWUpIHsgc2hvd1RvYXN0KCdQcmVmYWIg5ZCN56ew5LiN6IO95Li656m644CCJywgdHJ1ZSk7IHJlbmRlckJhdGNoKCk7IHJldHVybjsgfVxyXG4gICAgYXdhaXQgYWN0aXZhdGVGcmFtZShlbnRyeS5pdGVtLmlkKTtcclxuICAgIGlmIChhY3RpdmVCYXRjaElkICE9PSBlbnRyeS5pdGVtLmlkKSByZXR1cm47XHJcbiAgICBzdGF0ZS5uYW1lcy5zZXQoZW50cnkuaXRlbS5yb290SWQsIG5hbWUpO1xyXG4gICAgaWYgKG5hbWUgPT09IGVudHJ5Lml0ZW0ubmFtZSkgc3RhdGUucmVuYW1lZElkcy5kZWxldGUoZW50cnkuaXRlbS5yb290SWQpOyBlbHNlIHN0YXRlLnJlbmFtZWRJZHMuYWRkKGVudHJ5Lml0ZW0ucm9vdElkKTtcclxuICAgIGVudHJ5LmNvbmZpZ3VyZWQgPSB0cnVlO1xyXG4gICAgcGVyc2lzdE5vZGVPdmVycmlkZXMoKTsgcmVtZW1iZXJBY3RpdmVGcmFtZSgpOyByZW5kZXJUcmVlKCk7IHJlbmRlckJhdGNoKCk7IHVwZGF0ZVN1bW1hcnkoKTtcclxufVxyXG5cclxuZnVuY3Rpb24gcm9vdCgpOiBIVE1MRWxlbWVudCB7XHJcbiAgICByZXR1cm4gcGFuZWxIb3N0LiQuYXBwIGFzIEhUTUxFbGVtZW50O1xyXG59XHJcblxyXG5mdW5jdGlvbiBlbGVtZW50PFQgZXh0ZW5kcyBIVE1MRWxlbWVudD4oc2VsZWN0b3I6IHN0cmluZyk6IFQge1xyXG4gICAgY29uc3QgdmFsdWUgPSByb290KCkucXVlcnlTZWxlY3RvcjxUPihzZWxlY3Rvcik7XHJcbiAgICBpZiAoIXZhbHVlKSB7XHJcbiAgICAgICAgdGhyb3cgbmV3IEVycm9yKGBQYW5lbCBlbGVtZW50IG5vdCBmb3VuZDogJHtzZWxlY3Rvcn1gKTtcclxuICAgIH1cclxuICAgIHJldHVybiB2YWx1ZTtcclxufVxyXG5cclxuYXN5bmMgZnVuY3Rpb24gcmVxdWVzdDxUPihtZXNzYWdlOiBzdHJpbmcsIC4uLmFyZ3M6IHVua25vd25bXSk6IFByb21pc2U8VD4ge1xyXG4gICAgcmV0dXJuIGF3YWl0IEVkaXRvci5NZXNzYWdlLnJlcXVlc3QocGFja2FnZUpTT04ubmFtZSwgbWVzc2FnZSwgLi4uYXJncykgYXMgVDtcclxufVxyXG5cclxuZnVuY3Rpb24gc2hvd1RvYXN0KG1lc3NhZ2U6IHN0cmluZywgZXJyb3IgPSBmYWxzZSk6IHZvaWQge1xyXG4gICAgY29uc3QgdG9hc3QgPSBlbGVtZW50PEhUTUxEaXZFbGVtZW50PignI3RvYXN0Jyk7XHJcbiAgICB0b2FzdC50ZXh0Q29udGVudCA9IG1lc3NhZ2U7XHJcbiAgICB0b2FzdC5jbGFzc0xpc3QudG9nZ2xlKCdlcnJvcicsIGVycm9yKTtcclxuICAgIHRvYXN0LmNsYXNzTGlzdC5hZGQoJ3Nob3cnKTtcclxuICAgIGNvbnN0IGNyZWRlbnRpYWxEaWFsb2cgPSByb290KCkucXVlcnlTZWxlY3RvcjxIVE1MRGlhbG9nRWxlbWVudD4oJyNjcmVkZW50aWFsLWRpYWxvZycpO1xyXG4gICAgY29uc3QgY3JlZGVudGlhbFN0YXR1cyA9IHJvb3QoKS5xdWVyeVNlbGVjdG9yPEhUTUxFbGVtZW50PignI2NyZWRlbnRpYWwtc3RhdHVzJyk7XHJcbiAgICBpZiAoY3JlZGVudGlhbERpYWxvZz8ub3BlbiAmJiBjcmVkZW50aWFsU3RhdHVzKSB7XHJcbiAgICAgICAgY3JlZGVudGlhbFN0YXR1cy5oaWRkZW4gPSBmYWxzZTtcclxuICAgICAgICBjcmVkZW50aWFsU3RhdHVzLnRleHRDb250ZW50ID0gbWVzc2FnZTtcclxuICAgICAgICBjcmVkZW50aWFsU3RhdHVzLmNsYXNzTGlzdC50b2dnbGUoJ2Vycm9yJywgZXJyb3IpO1xyXG4gICAgfVxyXG4gICAgaWYgKHRvYXN0VGltZXIpIHtcclxuICAgICAgICBjbGVhclRpbWVvdXQodG9hc3RUaW1lcik7XHJcbiAgICB9XHJcbiAgICB0b2FzdFRpbWVyID0gc2V0VGltZW91dCgoKSA9PiB0b2FzdC5jbGFzc0xpc3QucmVtb3ZlKCdzaG93JyksIDM0MDApO1xyXG59XHJcblxyXG5mdW5jdGlvbiBlcnJvck1lc3NhZ2UoZXJyb3I6IHVua25vd24sIGZhbGxiYWNrOiBzdHJpbmcpOiBzdHJpbmcge1xyXG4gICAgaWYgKGVycm9yIGluc3RhbmNlb2YgRXJyb3IgJiYgZXJyb3IubWVzc2FnZSkge1xyXG4gICAgICAgIHJldHVybiBlcnJvci5tZXNzYWdlO1xyXG4gICAgfVxyXG4gICAgaWYgKHR5cGVvZiBlcnJvciA9PT0gJ3N0cmluZycgJiYgZXJyb3IudHJpbSgpKSB7XHJcbiAgICAgICAgcmV0dXJuIGVycm9yO1xyXG4gICAgfVxyXG4gICAgaWYgKGVycm9yICYmIHR5cGVvZiBlcnJvciA9PT0gJ29iamVjdCcgJiYgJ21lc3NhZ2UnIGluIGVycm9yXHJcbiAgICAgICAgJiYgdHlwZW9mIChlcnJvciBhcyB7IG1lc3NhZ2U/OiB1bmtub3duIH0pLm1lc3NhZ2UgPT09ICdzdHJpbmcnKSB7XHJcbiAgICAgICAgcmV0dXJuIChlcnJvciBhcyB7IG1lc3NhZ2U6IHN0cmluZyB9KS5tZXNzYWdlO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIGZhbGxiYWNrO1xyXG59XHJcblxyXG5mdW5jdGlvbiBzZXRDb25uZWN0aW9uKHZhdWx0OiB7XHJcbiAgICBoYXNUb2tlbjogYm9vbGVhbjtcclxuICAgIHBlcnNpc3RlbnQ6IGJvb2xlYW47XHJcbiAgICBiYWNrZW5kOiBzdHJpbmc7XHJcbiAgICB3YXJuaW5nPzogc3RyaW5nO1xyXG59KTogdm9pZCB7XHJcbiAgICBjb25zdCBwaWxsID0gZWxlbWVudCgnI2Nvbm5lY3Rpb24tcGlsbCcpO1xyXG4gICAgcGlsbC5jbGFzc0xpc3QudG9nZ2xlKCdpcy1vbmxpbmUnLCB2YXVsdC5oYXNUb2tlbik7XHJcbiAgICBwaWxsLmNsYXNzTGlzdC50b2dnbGUoJ2lzLW9mZmxpbmUnLCAhdmF1bHQuaGFzVG9rZW4pO1xyXG4gICAgZWxlbWVudCgnI2Nvbm5lY3Rpb24tbGFiZWwnKS50ZXh0Q29udGVudCA9IHZhdWx0Lmhhc1Rva2VuID8gJ+WHreaNruWwsee7qicgOiAn5pyq6L+e5o6lJztcclxuICAgIGVsZW1lbnQoJyN2YXVsdC1iYWRnZScpLnRleHRDb250ZW50ID0gdmF1bHQucGVyc2lzdGVudCA/ICfns7vnu5/liqDlr4YnIDogJ+S8muivneWtmOWCqCc7XHJcbiAgICBlbGVtZW50KCcjdmF1bHQtbm90ZScpLnRleHRDb250ZW50ID0gdmF1bHQud2FybmluZ1xyXG4gICAgICAgID8/ICh2YXVsdC5wZXJzaXN0ZW50ID8gYOeUsSAke3ZhdWx0LmJhY2tlbmR9IOWKoOWvhu+8jOmhueebruS4reS7heS/neWtmOmdnuaVj+aEn+iuvue9rmAgOiAnVG9rZW4g5LiN5YaZ5YWl6aG555uu5paH5Lu2Jyk7XHJcbiAgICAoZWxlbWVudDxIVE1MQnV0dG9uRWxlbWVudD4oJyN2ZXJpZnktdG9rZW4nKSkuZGlzYWJsZWQgPSAhdmF1bHQuaGFzVG9rZW47XHJcbiAgICAoZWxlbWVudDxIVE1MQnV0dG9uRWxlbWVudD4oJyNjbGVhci10b2tlbicpKS5kaXNhYmxlZCA9ICF2YXVsdC5oYXNUb2tlbjtcclxuICAgIHdvcmtmbG93Py5zZXRDb25uZWN0aW9uKHZhdWx0Lmhhc1Rva2VuKTtcclxufVxyXG5cclxuZnVuY3Rpb24gZmxhdHRlbihub2RlczogVHJlZU5vZGVEdG9bXSk6IFRyZWVOb2RlRHRvW10ge1xyXG4gICAgcmV0dXJuIG5vZGVzLmZsYXRNYXAoKG5vZGUpID0+IFtub2RlLCAuLi5mbGF0dGVuKG5vZGUuY2hpbGRyZW4pXSk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGZpbmROb2RlKGlkOiBzdHJpbmcsIG5vZGVzID0gc3RhdGUuZG9jdW1lbnQ/LnRyZWUgPz8gW10pOiBUcmVlTm9kZUR0byB8IHVuZGVmaW5lZCB7XHJcbiAgICBmb3IgKGNvbnN0IG5vZGUgb2Ygbm9kZXMpIHtcclxuICAgICAgICBpZiAobm9kZS5pZCA9PT0gaWQpIHtcclxuICAgICAgICAgICAgcmV0dXJuIG5vZGU7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IGNoaWxkID0gZmluZE5vZGUoaWQsIG5vZGUuY2hpbGRyZW4pO1xyXG4gICAgICAgIGlmIChjaGlsZCkge1xyXG4gICAgICAgICAgICByZXR1cm4gY2hpbGQ7XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG4gICAgcmV0dXJuIHVuZGVmaW5lZDtcclxufVxyXG5cclxuZnVuY3Rpb24gcmVuZGVyRm9udE1hcCgpOiB2b2lkIHtcclxuICAgIGNvbnN0IGxpc3QgPSBlbGVtZW50KCcjZm9udC1tYXAtbGlzdCcpO1xyXG4gICAgbGlzdC5yZXBsYWNlQ2hpbGRyZW4oKTtcclxuICAgIGNvbnN0IGZhbWlsaWVzID0gYmF0Y2hGb250cygpO1xyXG4gICAgaWYgKCFmYW1pbGllcy5sZW5ndGgpIHtcclxuICAgICAgICBjb25zdCBlbXB0eSA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ2RpdicpO1xyXG4gICAgICAgIGVtcHR5LmNsYXNzTmFtZSA9ICdmb250LW1hcC1lbXB0eSc7XHJcbiAgICAgICAgZW1wdHkudGV4dENvbnRlbnQgPSAn6K+75Y+WIEZpZ21hIOWQju+8jOi/memHjOS8muWIl+WHuuajgOa1i+WIsOeahOWtl+S9k+OAgic7XHJcbiAgICAgICAgbGlzdC5hcHBlbmRDaGlsZChlbXB0eSk7XHJcbiAgICAgICAgcmV0dXJuO1xyXG4gICAgfVxyXG4gICAgaWYgKCFzdGF0ZS5mb250QXNzZXRzLmxlbmd0aCkge1xyXG4gICAgICAgIGNvbnN0IGVtcHR5ID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnZGl2Jyk7XHJcbiAgICAgICAgZW1wdHkuY2xhc3NOYW1lID0gJ2ZvbnQtbWFwLWVtcHR5IGlzLXdhcm5pbmcnO1xyXG4gICAgICAgIGVtcHR5LnRleHRDb250ZW50ID0gJ+mhueebriBhc3NldHMg5YaF5rKh5pyJ5qOA5rWL5YiwIC50dGYgLyAub3RmIC8gLmZudCAvIC53b2ZmIOWtl+S9k+i1hOa6kOOAgic7XHJcbiAgICAgICAgbGlzdC5hcHBlbmRDaGlsZChlbXB0eSk7XHJcbiAgICB9XHJcbiAgICBmb3IgKGNvbnN0IGZhbWlseSBvZiBmYW1pbGllcykge1xyXG4gICAgICAgIGNvbnN0IHJvdyA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ2RpdicpO1xyXG4gICAgICAgIHJvdy5jbGFzc05hbWUgPSAnZm9udC1tYXAtcm93JztcclxuICAgICAgICBjb25zdCBzb3VyY2UgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdzcGFuJyk7XHJcbiAgICAgICAgc291cmNlLmNsYXNzTmFtZSA9ICdmb250LW1hcC1zb3VyY2UnO1xyXG4gICAgICAgIHNvdXJjZS50ZXh0Q29udGVudCA9IGZhbWlseTtcclxuICAgICAgICBzb3VyY2UudGl0bGUgPSBmYW1pbHk7XHJcbiAgICAgICAgY29uc3QgYXJyb3cgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdzcGFuJyk7XHJcbiAgICAgICAgYXJyb3cuY2xhc3NOYW1lID0gJ2ZvbnQtbWFwLWFycm93JztcclxuICAgICAgICBhcnJvdy50ZXh0Q29udGVudCA9ICfihpInO1xyXG4gICAgICAgIGNvbnN0IHNlbGVjdCA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ3NlbGVjdCcpO1xyXG4gICAgICAgIHNlbGVjdC5jbGFzc05hbWUgPSAnZm9udC1tYXAtc2VsZWN0JztcclxuICAgICAgICBzZWxlY3QuZGF0YXNldC5mb250RmFtaWx5ID0gZmFtaWx5O1xyXG4gICAgICAgIHNlbGVjdC5zZXRBdHRyaWJ1dGUoJ2FyaWEtbGFiZWwnLCBgJHtmYW1pbHl9IOaYoOWwhOWtl+S9k2ApO1xyXG4gICAgICAgIHNlbGVjdC5hcHBlbmRDaGlsZChvcHRpb24oJycsICfkuI3mmKDlsITvvIjkvb/nlKjpu5jorqTlrZfkvZPvvIknKSk7XHJcbiAgICAgICAgY29uc3QgYXV0b21hdGljID0gZmluZEZvbnRBc3NldChmYW1pbHksIHN0YXRlLmZvbnRBc3NldHMpO1xyXG4gICAgICAgIGNvbnN0IGhhc01hcHBpbmcgPSBPYmplY3QucHJvdG90eXBlLmhhc093blByb3BlcnR5LmNhbGwoc3RhdGUuc2V0dGluZ3MuZm9udE1hcCwgZmFtaWx5KTtcclxuICAgICAgICBjb25zdCBzZWxlY3RlZCA9IGhhc01hcHBpbmcgPyBzdGF0ZS5zZXR0aW5ncy5mb250TWFwW2ZhbWlseV0gOiBhdXRvbWF0aWM/LnVybCA/PyAnJztcclxuICAgICAgICBpZiAoc2VsZWN0ZWQgJiYgIXN0YXRlLmZvbnRBc3NldHMuc29tZSgoYXNzZXQpID0+IGFzc2V0LnVybCA9PT0gc2VsZWN0ZWQpKSB7XHJcbiAgICAgICAgICAgIC8vIEFzc2lnbmluZyBhbiB1bm1hdGNoZWQgc2VsZWN0LnZhbHVlIGJlY29tZXMgZW1wdHkgaW4gdGhlIHJlYWxcclxuICAgICAgICAgICAgLy8gcmVuZGVyZXIuIEtlZXAgdGhlIHBlcnNpc3RlZCByZWZlcmVuY2Ugd2hpbGUgQXNzZXREQiBpcyBpbmRleGluZy5cclxuICAgICAgICAgICAgc2VsZWN0LmFwcGVuZENoaWxkKG9wdGlvbihzZWxlY3RlZCwgYOW3suS/neWtmO+8iOi1hOa6kOaaguacquWwsee7qu+8iSDCtyAke3NlbGVjdGVkfWApKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgZm9yIChjb25zdCBhc3NldCBvZiBzdGF0ZS5mb250QXNzZXRzKSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGl0ZW0gPSBvcHRpb24oYXNzZXQudXJsLCBgJHthc3NldC5uYW1lfSDCtyAke2Fzc2V0LnJlbGF0aXZlUGF0aH1gKTtcclxuICAgICAgICAgICAgaXRlbS5zZWxlY3RlZCA9IGFzc2V0LnVybCA9PT0gc2VsZWN0ZWQ7XHJcbiAgICAgICAgICAgIHNlbGVjdC5hcHBlbmRDaGlsZChpdGVtKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgc2VsZWN0LnZhbHVlID0gc2VsZWN0ZWQ7XHJcbiAgICAgICAgcm93LmFwcGVuZChzb3VyY2UsIGFycm93LCBzZWxlY3QpO1xyXG4gICAgICAgIGxpc3QuYXBwZW5kQ2hpbGQocm93KTtcclxuICAgIH1cclxufVxyXG5cclxuZnVuY3Rpb24gc2FmZUFjdGlvbihub2RlOiBUcmVlTm9kZUR0bywgYWN0aW9uOiB1bmtub3duLCBjb21tb25MaXN0ID0gZmFsc2UpOiBJbXBvcnRBY3Rpb24ge1xyXG4gICAgaWYgKGNvbW1vbkxpc3QgJiYgbm9ybWFsaXplSW1wb3J0QWN0aW9uKGFjdGlvbikgPT09ICdnZW5lcmF0ZScpIHJldHVybiAnZ2VuZXJhdGUnO1xyXG4gICAgcmV0dXJuIG5vcm1hbGl6ZUZpZ21hU2xpY2VEZWNpc2lvbih7IGFjdGlvbjogbm9ybWFsaXplSW1wb3J0QWN0aW9uKGFjdGlvbiksIGtpbmQ6IG5vZGUua2luZCwgbmluZVNsaWNlOiBmYWxzZSB9LCBub2RlLnBhdGNoQ2FuZGlkYXRlKS5hY3Rpb247XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGluaXRpYWxpemVEb2N1bWVudChkb2N1bWVudDogRG9jdW1lbnREdG8sIG5hdmlnYXRlID0gdHJ1ZSk6IHZvaWQge1xyXG4gICAgc3RhdGUuZG9jdW1lbnQgPSBkb2N1bWVudDtcclxuICAgIHN0YXRlLnByZWZlcnJlZEFjdGlvbnMuY2xlYXIoKTtcclxuICAgIHN0YXRlLmFjdGlvbnMuY2xlYXIoKTtcclxuICAgIHN0YXRlLmtpbmRzLmNsZWFyKCk7XHJcbiAgICBzdGF0ZS5jb21tb25MaXN0UHJlZmFicy5jbGVhcigpO1xyXG4gICAgc3RhdGUucmVuZGVyS2luZHMuY2xlYXIoKTtcclxuICAgIHN0YXRlLnBhdGNoZXMuY2xlYXIoKTtcclxuICAgIHN0YXRlLmV4cGxpY2l0SWRzLmNsZWFyKCk7XHJcbiAgICBzdGF0ZS5uYW1lcy5jbGVhcigpO1xyXG4gICAgc3RhdGUucmVuYW1lZElkcy5jbGVhcigpO1xyXG4gICAgc3RhdGUuZGVmYXVsdHMuY2xlYXIoKTtcclxuICAgIHN0YXRlLmNvbGxhcHNlZC5jbGVhcigpO1xyXG4gICAgc3RhdGUuc3VwcHJlc3NlZC5jbGVhcigpO1xyXG4gICAgc3RhdGUuc2VsZWN0ZWRJZCA9IGRvY3VtZW50LnRyZWVbMF0/LmlkO1xyXG4gICAgcGVuZGluZ0ltcG9ydFJldmlldyA9IG51bGw7XHJcbiAgICBmb3IgKGNvbnN0IG5vZGUgb2YgZmxhdHRlbihkb2N1bWVudC50cmVlKSkge1xyXG4gICAgICAgIGNvbnN0IGFjdGlvbiA9IHNtYXJ0QWN0aW9uRm9yTm9kZShub2RlKTtcclxuICAgICAgICBzdGF0ZS5wcmVmZXJyZWRBY3Rpb25zLnNldChub2RlLmlkLCBhY3Rpb24pO1xyXG4gICAgICAgIHN0YXRlLmtpbmRzLnNldChub2RlLmlkLCBub2RlLmtpbmQpO1xyXG4gICAgICAgIHN0YXRlLmRlZmF1bHRzLnNldChub2RlLmlkLCB7IGFjdGlvbiwga2luZDogbm9kZS5raW5kIH0pO1xyXG4gICAgICAgIHN0YXRlLm5hbWVzLnNldChub2RlLmlkLCBub2RlLm5hbWUpO1xyXG4gICAgICAgIGlmIChjb21tb25MaXN0UHJlZmFiRm9yVXJsKG5vZGUuY29tbW9uTGlzdFByZWZhYikpIHN0YXRlLmNvbW1vbkxpc3RQcmVmYWJzLnNldChub2RlLmlkLCBub2RlLmNvbW1vbkxpc3RQcmVmYWIhKTtcclxuICAgIH1cclxuICAgIHN0YXRlLnBhdGNoZXMgPSBkZWZhdWx0TmluZVNsaWNlSWRzKGRvY3VtZW50LnRyZWUpO1xyXG4gICAgZm9yIChjb25zdCBvdmVycmlkZSBvZiBkb2N1bWVudC5ub2RlT3ZlcnJpZGVzID8/IFtdKSB7XHJcbiAgICAgICAgY29uc3Qgbm9kZSA9IGZpbmROb2RlKG92ZXJyaWRlLmlkLCBkb2N1bWVudC50cmVlKTtcclxuICAgICAgICBpZiAoIW5vZGUpIHtcclxuICAgICAgICAgICAgY29udGludWU7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IGN1c3RvbU5hbWUgPSBzYW5pdGl6ZU5vZGVOYW1lKG92ZXJyaWRlLm5hbWUpO1xyXG4gICAgICAgIGlmIChjdXN0b21OYW1lICYmIGN1c3RvbU5hbWUgIT09IG5vZGUubmFtZSkge1xyXG4gICAgICAgICAgICBzdGF0ZS5uYW1lcy5zZXQobm9kZS5pZCwgY3VzdG9tTmFtZSk7XHJcbiAgICAgICAgICAgIHN0YXRlLnJlbmFtZWRJZHMuYWRkKG5vZGUuaWQpO1xyXG4gICAgICAgIH1cclxuICAgICAgICBpZiAob3ZlcnJpZGUuZXhwbGljaXQgPT09IHRydWUpIHtcclxuICAgICAgICAgICAgY29uc3QgY29tbW9uTGlzdCA9IGNvbW1vbkxpc3RQcmVmYWJGb3JVcmwob3ZlcnJpZGUuY29tbW9uTGlzdFByZWZhYik7XHJcbiAgICAgICAgICAgIGlmIChjb21tb25MaXN0KSBzdGF0ZS5jb21tb25MaXN0UHJlZmFicy5zZXQobm9kZS5pZCwgY29tbW9uTGlzdC51cmwpO1xyXG4gICAgICAgICAgICBzdGF0ZS5raW5kcy5zZXQobm9kZS5pZCwgY29tbW9uTGlzdCAmJiBvdmVycmlkZS5hY3Rpb24gIT09ICdnZW5lcmF0ZScgPyAnY29tbW9uTGlzdCdcclxuICAgICAgICAgICAgICAgIDogb3ZlcnJpZGUuYWN0aW9uID09PSAnZW1wdHknID8gbm9kZS5raW5kIDogb3ZlcnJpZGUua2luZCk7XHJcbiAgICAgICAgICAgIHN0YXRlLnByZWZlcnJlZEFjdGlvbnMuc2V0KG5vZGUuaWQsIHNhZmVBY3Rpb24obm9kZSwgb3ZlcnJpZGUuYWN0aW9uLCBvdmVycmlkZS5raW5kID09PSAnY29tbW9uTGlzdCcgJiYgQm9vbGVhbihjb21tb25MaXN0KSkpO1xyXG4gICAgICAgICAgICBpZiAob3ZlcnJpZGUuYWN0aW9uID09PSAncmVuZGVyJykgc3RhdGUucmVuZGVyS2luZHMuc2V0KG5vZGUuaWQsIG92ZXJyaWRlLmtpbmQgPT09ICdidXR0b24nID8gJ2J1dHRvbicgOiAnc3ByaXRlJyk7XHJcbiAgICAgICAgICAgIGlmIChub2RlLnBhdGNoQ2FuZGlkYXRlKSB7XHJcbiAgICAgICAgICAgICAgICBzdGF0ZS5wYXRjaGVzLmFkZChub2RlLmlkKTtcclxuICAgICAgICAgICAgfSBlbHNlIHtcclxuICAgICAgICAgICAgICAgIHN0YXRlLnBhdGNoZXMuZGVsZXRlKG5vZGUuaWQpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIHN0YXRlLmV4cGxpY2l0SWRzLmFkZChub2RlLmlkKTtcclxuICAgICAgICB9XHJcbiAgICB9XHJcbiAgICByZWNvbmNpbGVBY3Rpb25zKCk7XHJcbiAgICByb290KCkucXVlcnlTZWxlY3RvckFsbDxIVE1MRWxlbWVudD4oJ1tkYXRhLXByZXNldF0nKS5mb3JFYWNoKChidXR0b24pID0+IHtcclxuICAgICAgICBidXR0b24uY2xhc3NMaXN0LnRvZ2dsZShcclxuICAgICAgICAgICAgJ2FjdGl2ZScsXHJcbiAgICAgICAgICAgIHN0YXRlLmV4cGxpY2l0SWRzLnNpemUgPT09IDAgJiYgYnV0dG9uLmRhdGFzZXQucHJlc2V0ID09PSAnc21hcnQnLFxyXG4gICAgICAgICk7XHJcbiAgICB9KTtcclxuICAgIGVsZW1lbnQoJyNmaWxlLW5hbWUnKS50ZXh0Q29udGVudCA9IGRvY3VtZW50LmZpbGVOYW1lO1xyXG4gICAgZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PignI3NvdXJjZS11cmwnKS52YWx1ZSA9IGRvY3VtZW50LnNvdXJjZVVybDtcclxuICAgIGVsZW1lbnQoJyNmb250LWhpbnQnKS50ZXh0Q29udGVudCA9IGRvY3VtZW50LmZvbnRzLmxlbmd0aFxyXG4gICAgICAgID8gYOajgOa1i+WIsO+8miR7ZG9jdW1lbnQuZm9udHMuam9pbign44CBJyl9YFxyXG4gICAgICAgIDogJ+W9k+WJjeaWh+S7tuWwmuacquWPkeeOsOWtl+S9k+OAgic7XHJcbiAgICByZW5kZXJGb250TWFwKCk7XHJcbiAgICByZW5kZXJUcmVlKHRydWUpO1xyXG4gICAgdXBkYXRlU3VtbWFyeSgpO1xyXG4gICAgaWYgKG5hdmlnYXRlKSB3b3JrZmxvdz8uZG9jdW1lbnRSZWFkeSgpO1xyXG59XHJcblxyXG5mdW5jdGlvbiBhcHBseVNldHRpbmdzKHNldHRpbmdzOiBJbXBvcnRTZXR0aW5ncyk6IHZvaWQge1xyXG4gICAgc3RhdGUuc2V0dGluZ3MgPSB7IC4uLnNldHRpbmdzLCBmb250TWFwOiB7IC4uLnNldHRpbmdzLmZvbnRNYXAgfSwgaW1wb3J0SGlkZGVuTGF5ZXJzOiBzZXR0aW5ncy5pbXBvcnRIaWRkZW5MYXllcnMgIT09IGZhbHNlIH07XHJcbiAgICBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjc291cmNlLXVybCcpLnZhbHVlID0gc2V0dGluZ3Muc291cmNlVXJsO1xyXG4gICAgZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PignI2Fzc2V0LWZvbGRlcicpLnZhbHVlID0gc2V0dGluZ3MuYXNzZXRGb2xkZXI7XHJcbiAgICBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjcHJlZmFiLWZvbGRlcicpLnZhbHVlID0gc2V0dGluZ3MucHJlZmFiRm9sZGVyO1xyXG4gICAgY29uc3QgbG9jYWxSZXNvdXJjZUZvbGRlcnMgPSBzZXR0aW5ncy5sb2NhbFJlc291cmNlRm9sZGVycz8ubGVuZ3RoXHJcbiAgICAgICAgPyBzZXR0aW5ncy5sb2NhbFJlc291cmNlRm9sZGVyc1xyXG4gICAgICAgIDogc2V0dGluZ3MubG9jYWxSZXNvdXJjZUZvbGRlclxyXG4gICAgICAgICAgICA/IFtzZXR0aW5ncy5sb2NhbFJlc291cmNlRm9sZGVyXVxyXG4gICAgICAgICAgICA6IFtdO1xyXG4gICAgZm9yIChsZXQgaW5kZXggPSAwOyBpbmRleCA8IDM7IGluZGV4ICs9IDEpIHtcclxuICAgICAgICBjb25zdCBpbnB1dCA9IGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oYCNsb2NhbC1yZXNvdXJjZS1mb2xkZXItJHtpbmRleH1gKTtcclxuICAgICAgICBpbnB1dC52YWx1ZSA9IGxvY2FsUmVzb3VyY2VGb2xkZXJzW2luZGV4XSA/PyAnJztcclxuICAgICAgICBpbnB1dC50aXRsZSA9IGxvY2FsUmVzb3VyY2VGb2xkZXJzW2luZGV4XSA/PyAnJztcclxuICAgIH1cclxuICAgIGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyNzY2FsZScpLnZhbHVlID0gU3RyaW5nKHNldHRpbmdzLnNjYWxlKTtcclxuICAgIGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyN1cGRhdGUtZXhpc3RpbmcnKS5jaGVja2VkID0gc2V0dGluZ3MudXBkYXRlRXhpc3Rpbmc7XHJcbiAgICBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjcmVmcmVzaC1hc3NldHMnKS5jaGVja2VkID0gc2V0dGluZ3MucmVmcmVzaEFzc2V0cztcclxuICAgIGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyNhdXRvLXNhdmUnKS5jaGVja2VkID0gc2V0dGluZ3MuYXV0b1NhdmU7XHJcbiAgICBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjaW1wb3J0LWhpZGRlbi1sYXllcnMnKS5jaGVja2VkID0gc3RhdGUuc2V0dGluZ3MuaW1wb3J0SGlkZGVuTGF5ZXJzO1xyXG4gICAgdXBkYXRlVGFyZ2V0SGludCgpO1xyXG4gICAgcmVuZGVyRm9udE1hcCgpO1xyXG4gICAgd29ya2Zsb3c/LnJlbmRlcigpO1xyXG59XHJcblxyXG5mdW5jdGlvbiByZWFkU2V0dGluZ3Moc2hvd0Vycm9yID0gdHJ1ZSk6IEltcG9ydFNldHRpbmdzIHwgbnVsbCB7XHJcbiAgICBjb25zdCBmb250TWFwOiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmc+ID0geyAuLi5zdGF0ZS5zZXR0aW5ncy5mb250TWFwIH07XHJcbiAgICByb290KCkucXVlcnlTZWxlY3RvckFsbDxIVE1MU2VsZWN0RWxlbWVudD4oJ1tkYXRhLWZvbnQtZmFtaWx5XScpLmZvckVhY2goKHNlbGVjdCkgPT4ge1xyXG4gICAgICAgIGNvbnN0IGZhbWlseSA9IHNlbGVjdC5kYXRhc2V0LmZvbnRGYW1pbHk/LnRyaW0oKTtcclxuICAgICAgICBpZiAoZmFtaWx5ICYmIHNlbGVjdC52YWx1ZSkge1xyXG4gICAgICAgICAgICBmb250TWFwW2ZhbWlseV0gPSBzZWxlY3QudmFsdWU7XHJcbiAgICAgICAgfVxyXG4gICAgfSk7XHJcbiAgICBjb25zdCBzY2FsZSA9IE51bWJlcihlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjc2NhbGUnKS52YWx1ZSk7XHJcbiAgICBpZiAoIU51bWJlci5pc0Zpbml0ZShzY2FsZSkgfHwgc2NhbGUgPCAwLjI1IHx8IHNjYWxlID4gNCkge1xyXG4gICAgICAgIGlmIChzaG93RXJyb3IpIHtcclxuICAgICAgICAgICAgc2hvd1RvYXN0KCflr7zlhaXlgI3njoflv4XpobvlnKggMC4yNSDliLAgNCDkuYvpl7TjgIInLCB0cnVlKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgcmV0dXJuIG51bGw7XHJcbiAgICB9XHJcbiAgICBjb25zdCBhc3NldEZvbGRlciA9IGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyNhc3NldC1mb2xkZXInKS52YWx1ZS50cmltKCk7XHJcbiAgICBpZiAoIWFzc2V0Rm9sZGVyKSB7XHJcbiAgICAgICAgaWYgKHNob3dFcnJvcikge1xyXG4gICAgICAgICAgICBzaG93VG9hc3QoJ+ivt+mAieaLqemhueebriBhc3NldHMg5LiL55qE6LWE5rqQ6L6T5Ye655uu5b2V44CCJywgdHJ1ZSk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHJldHVybiBudWxsO1xyXG4gICAgfVxyXG4gICAgY29uc3QgcHJlZmFiRm9sZGVyID0gZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PignI3ByZWZhYi1mb2xkZXInKS52YWx1ZS50cmltKCk7XHJcbiAgICBpZiAoIXByZWZhYkZvbGRlcikge1xyXG4gICAgICAgIGlmIChzaG93RXJyb3IpIHtcclxuICAgICAgICAgICAgc2hvd1RvYXN0KCfor7fpgInmi6npooTliLbkvZPovpPlh7rnm67lvZXjgIInLCB0cnVlKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgcmV0dXJuIG51bGw7XHJcbiAgICB9XHJcbiAgICByZXR1cm4ge1xyXG4gICAgICAgIHNvdXJjZVVybDogZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PignI3NvdXJjZS11cmwnKS52YWx1ZS50cmltKCksXHJcbiAgICAgICAgYXNzZXRGb2xkZXIsXHJcbiAgICAgICAgcHJlZmFiRm9sZGVyLFxyXG4gICAgICAgIGxvY2FsUmVzb3VyY2VGb2xkZXJzOiBBcnJheS5mcm9tKHsgbGVuZ3RoOiAzIH0sIChfLCBpbmRleCkgPT5cclxuICAgICAgICAgICAgZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PihgI2xvY2FsLXJlc291cmNlLWZvbGRlci0ke2luZGV4fWApLnZhbHVlLnRyaW0oKSxcclxuICAgICAgICApLFxyXG4gICAgICAgIGxvY2FsUmVzb3VyY2VGb2xkZXI6IGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyNsb2NhbC1yZXNvdXJjZS1mb2xkZXItMCcpLnZhbHVlLnRyaW0oKSxcclxuICAgICAgICBzY2FsZSxcclxuICAgICAgICB1cGRhdGVFeGlzdGluZzogZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PignI3VwZGF0ZS1leGlzdGluZycpLmNoZWNrZWQsXHJcbiAgICAgICAgcmVmcmVzaEFzc2V0czogZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PignI3JlZnJlc2gtYXNzZXRzJykuY2hlY2tlZCxcclxuICAgICAgICBhdXRvU2F2ZTogZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PignI2F1dG8tc2F2ZScpLmNoZWNrZWQsXHJcbiAgICAgICAgaW1wb3J0SGlkZGVuTGF5ZXJzOiBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjaW1wb3J0LWhpZGRlbi1sYXllcnMnKS5jaGVja2VkLFxyXG4gICAgICAgIGZvbnRNYXAsXHJcbiAgICB9O1xyXG59XHJcblxyXG5hc3luYyBmdW5jdGlvbiBwZXJzaXN0UGFuZWxTZXR0aW5ncyhzZXR0aW5nczogSW1wb3J0U2V0dGluZ3MpOiBQcm9taXNlPHZvaWQ+IHtcclxuICAgIHN0YXRlLnNldHRpbmdzID0geyAuLi5zZXR0aW5ncywgZm9udE1hcDogeyAuLi5zZXR0aW5ncy5mb250TWFwIH0gfTtcclxuICAgIGF3YWl0IHJlcXVlc3QoJ3NhdmUtc2V0dGluZ3MnLCBzdGF0ZS5zZXR0aW5ncyk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHNldEJ1c3kodmFsdWU6IGJvb2xlYW4pOiB2b2lkIHtcclxuICAgIHZhbHVlID0gdmFsdWUgfHwgQm9vbGVhbih3b3JrZmxvdz8ucGVuZGluZyk7XHJcbiAgICBzdGF0ZS5idXN5ID0gdmFsdWU7XHJcbiAgICAvLyBDYXB0dXJlIGVkaXRhYmxlIGNvbnRyb2wgc3RhdGVzIGJlZm9yZSB0aGUgZXhpc3RpbmcgYnV0dG9uIGxvY2sgY2hhbmdlcyB0aGVtLlxyXG4gICAgd29ya2Zsb3c/LnJlbmRlcigpO1xyXG4gICAgZWxlbWVudDxIVE1MQnV0dG9uRWxlbWVudD4oJyNmZXRjaC1kb2N1bWVudCcpLmRpc2FibGVkID0gdmFsdWU7XHJcbiAgICBlbGVtZW50PEhUTUxCdXR0b25FbGVtZW50PignI3NhdmUtdG9rZW4nKS5kaXNhYmxlZCA9IHZhbHVlO1xyXG4gICAgZWxlbWVudDxIVE1MQnV0dG9uRWxlbWVudD4oJyNwaWNrLWFzc2V0LWZvbGRlcicpLmRpc2FibGVkID0gdmFsdWU7XHJcbiAgICBlbGVtZW50PEhUTUxCdXR0b25FbGVtZW50PignI3BpY2stcHJlZmFiLWZvbGRlcicpLmRpc2FibGVkID0gdmFsdWU7XHJcbiAgICBlbGVtZW50PEhUTUxCdXR0b25FbGVtZW50PignI3JvdW5kdHJpcC1kZXRlY3QnKS5kaXNhYmxlZCA9IHZhbHVlO1xyXG4gICAgZWxlbWVudDxIVE1MQnV0dG9uRWxlbWVudD4oJyNyb3VuZHRyaXAtcHJldmlldycpLmRpc2FibGVkID0gdmFsdWVcclxuICAgICAgICB8fCBlbGVtZW50PEhUTUxTZWxlY3RFbGVtZW50PignI3JvdW5kdHJpcC1yb290JykudmFsdWUgPT09ICcnO1xyXG4gICAgZWxlbWVudDxIVE1MQnV0dG9uRWxlbWVudD4oJyNyb3VuZHRyaXAtcGFpcicpLmRpc2FibGVkID0gdmFsdWUgfHwgIXJvdW5kdHJpcFBhaXJUb2tlbjtcclxuICAgIGVsZW1lbnQ8SFRNTEJ1dHRvbkVsZW1lbnQ+KCcjcm91bmR0cmlwLWFwcGx5JykuZGlzYWJsZWQgPSB2YWx1ZSB8fCAhcm91bmR0cmlwUHJldmlld1Rva2VuO1xyXG4gICAgZm9yIChsZXQgaW5kZXggPSAwOyBpbmRleCA8IDM7IGluZGV4ICs9IDEpIHtcclxuICAgICAgICBlbGVtZW50PEhUTUxCdXR0b25FbGVtZW50PihgI3BpY2stbG9jYWwtcmVzb3VyY2UtZm9sZGVyLSR7aW5kZXh9YCkuZGlzYWJsZWQgPSB2YWx1ZTtcclxuICAgICAgICBlbGVtZW50PEhUTUxCdXR0b25FbGVtZW50PihgI2NsZWFyLWxvY2FsLXJlc291cmNlLWZvbGRlci0ke2luZGV4fWApLmRpc2FibGVkID0gdmFsdWU7XHJcbiAgICB9XHJcbiAgICBlbGVtZW50PEhUTUxCdXR0b25FbGVtZW50PignI2ltcG9ydC1idXR0b24nKS5kaXNhYmxlZCA9IHZhbHVlXHJcbiAgICAgICAgfHwgIXN0YXRlLmRvY3VtZW50XHJcbiAgICAgICAgfHwgIXN0YXRlLnJ1bnRpbWVDb21wYXRpYmxlO1xyXG4gICAgZWxlbWVudCgnI2NhbmNlbC1pbXBvcnQnKS5jbGFzc0xpc3QudG9nZ2xlKCdpcy1oaWRkZW4nLCAhdmFsdWUpO1xyXG4gICAgd29ya2Zsb3c/LnJlbmRlcigpO1xyXG4gICAgcm9vdCgpLnF1ZXJ5U2VsZWN0b3JBbGw8SFRNTElucHV0RWxlbWVudCB8IEhUTUxTZWxlY3RFbGVtZW50PihcclxuICAgICAgICAnW2RhdGEtbmFtZS1mb3JdLCBbZGF0YS1hY3Rpb24tZm9yXSwgW2RhdGEta2luZC1mb3JdLCBbZGF0YS1jb21tb24tbGlzdC1mb3JdJyxcclxuICAgICkuZm9yRWFjaCgoY29udHJvbCkgPT4geyBjb250cm9sLmRpc2FibGVkID0gdmFsdWU7IH0pO1xyXG59XHJcblxyXG5mdW5jdGlvbiByZXNldFJvdW5kdHJpcFRva2VucygpOiB2b2lkIHtcclxuICAgIHJvdW5kdHJpcFByZXZpZXdUb2tlbiA9IHVuZGVmaW5lZDtcclxuICAgIHJvdW5kdHJpcFBhaXJUb2tlbiA9IHVuZGVmaW5lZDtcclxuICAgIGVsZW1lbnQ8SFRNTEJ1dHRvbkVsZW1lbnQ+KCcjcm91bmR0cmlwLXBhaXInKS5kaXNhYmxlZCA9IHRydWU7XHJcbiAgICBlbGVtZW50PEhUTUxCdXR0b25FbGVtZW50PignI3JvdW5kdHJpcC1hcHBseScpLmRpc2FibGVkID0gdHJ1ZTtcclxufVxyXG5cclxuZnVuY3Rpb24gcm91bmR0cmlwU291cmNlKCk6IHN0cmluZyB8IG51bGwge1xyXG4gICAgY29uc3Qgc291cmNlID0gZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PignI3NvdXJjZS11cmwnKS52YWx1ZS50cmltKCk7XHJcbiAgICBpZiAoIXNvdXJjZSkge1xyXG4gICAgICAgIHNob3dUb2FzdCgn6K+36L6T5YWlIEZpZ21hIOaWh+S7tuaIluiKgueCuemTvuaOpeOAgicsIHRydWUpO1xyXG4gICAgICAgIHJldHVybiBudWxsO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIHNvdXJjZTtcclxufVxyXG5cclxuZnVuY3Rpb24gcmVuZGVyUm91bmR0cmlwUHJldmlldyhwcmV2aWV3OiBSb3VuZHRyaXBQcmV2aWV3RHRvKTogdm9pZCB7XHJcbiAgICByb3VuZHRyaXBQcmV2aWV3VG9rZW4gPSBwcmV2aWV3LnByZXZpZXdUb2tlbjtcclxuICAgIHJvdW5kdHJpcFBhaXJUb2tlbiA9IHByZXZpZXcucGFpclRva2VuO1xyXG4gICAgY29uc3QgbGluZXMgPSBbXHJcbiAgICAgICAgYOebruagh++8miR7cHJldmlldy5hc3NldFVybH1gLFxyXG4gICAgICAgIGBQcmVmYWLvvJoke3ByZXZpZXcucHJlZmFiVXVpZH1gLFxyXG4gICAgICAgIGBTdXJmYWNl77yaJHtwcmV2aWV3LnN1cmZhY2VJZH0gwrcgRmlnbWEgJHtwcmV2aWV3LmZpZ21hVmVyc2lvbn0gwrcgTGVkZ2VyICR7cHJldmlldy5sZWRnZXJHZW5lcmF0aW9ufWAsXHJcbiAgICAgICAgYOWwhuS/ruaUuSAke3ByZXZpZXcucGxhbi5hcHBseS5sZW5ndGh9IOmhuSDCtyDkv53nlZkgQ29jb3MgJHtwcmV2aWV3LnBsYW4ucHJlc2VydmVDb2Nvcy5sZW5ndGh9IOmhuSDCtyDlt7LmlLbmlZsgJHtwcmV2aWV3LnBsYW4uY29udmVyZ2VkLmxlbmd0aH0g6aG5YCxcclxuICAgICAgICBg5Yay56qBICR7cHJldmlldy5wbGFuLmNvbmZsaWN0cy5sZW5ndGh9IOmhuSDCtyDkuI3mlK/mjIEgJHtwcmV2aWV3LnBsYW4udW5zdXBwb3J0ZWQubGVuZ3RofSDpobkgwrcg5Y+q6K+75pyq5pS5ICR7cHJldmlldy5wbGFuLnJlYWRvbmx5VW5jaGFuZ2VkLmxlbmd0aH0g6aG5YCxcclxuICAgICAgICBwcmV2aWV3LnBhaXJSZXF1aXJlZFxyXG4gICAgICAgICAgICA/IHByZXZpZXcucGFpckVsaWdpYmxlID8gJ+mmluasoeS9v+eUqO+8muivgeaNruS4gOiHtO+8jOivt+WFiOehruiupOmFjeWvuSBTdXJmYWNl77yI5Y+q5YaZIGxlZGdlcu+8jOS4jeaUuSBQcmVmYWLvvInjgIInIDogJ+mmluasoeS9v+eUqO+8mlBhaXIg6K+B5o2u5LiN5LiA6Ie077yM6ZyA5LuO5b2T5YmNIFByZWZhYiDph43mlrDlr7zlh7rjgIInXHJcbiAgICAgICAgICAgIDogcHJldmlldy5ibG9ja2Vycy5sZW5ndGggPyBg6Zi75pat77yaJHtwcmV2aWV3LmJsb2NrZXJzLmpvaW4oJywgJyl9YCA6ICfpooTop4jpgJrov4fvvIzlj6/ljp/lrZDlupTnlKjmlbTkuKrkuI3lj6/lj5jorqHliJLjgIInLFxyXG4gICAgXTtcclxuICAgIGVsZW1lbnQoJyNyb3VuZHRyaXAtc3VtbWFyeScpLnRleHRDb250ZW50ID0gbGluZXMuam9pbignXFxuJyk7XHJcbiAgICBlbGVtZW50PEhUTUxCdXR0b25FbGVtZW50PignI3JvdW5kdHJpcC1wYWlyJykuZGlzYWJsZWQgPSAhcm91bmR0cmlwUGFpclRva2VuO1xyXG4gICAgZWxlbWVudDxIVE1MQnV0dG9uRWxlbWVudD4oJyNyb3VuZHRyaXAtYXBwbHknKS5kaXNhYmxlZCA9ICFyb3VuZHRyaXBQcmV2aWV3VG9rZW47XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHVwZGF0ZVRhcmdldEhpbnQoKTogdm9pZCB7XHJcbiAgICBpZiAoIXN0YXRlLnJ1bnRpbWVDb21wYXRpYmxlKSB7XHJcbiAgICAgICAgZWxlbWVudCgnI2FjdGlvbi1ub3RlJykudGV4dENvbnRlbnQgPSAn5Li76L+b56iL5LiO6Z2i5p2/54mI5pys5LiN5LiA6Ie077yM6ZyA6KaB5a6M5pW06YeN5ZCvIENvY29zIENyZWF0b3InO1xyXG4gICAgICAgIHJldHVybjtcclxuICAgIH1cclxuICAgIGVsZW1lbnQoJyNhY3Rpb24tbm90ZScpLnRleHRDb250ZW50ID0gJ+WvvOWFpeWIsOW9k+WJjeWcuuaZryBDYW52YXMg5qC56IqC54K55LiL77ybRnJhbWUg6ZO+5o6l5bCG6Ieq5Yqo5Yib5bu65bm25omT5byA6aKE5Yi25L2TJztcclxufVxyXG5cclxuZnVuY3Rpb24gcmVzZXRJbXBvcnRCdXR0b24oKTogdm9pZCB7XHJcbiAgICBjb25zdCBidXR0b24gPSBlbGVtZW50PEhUTUxCdXR0b25FbGVtZW50PignI2ltcG9ydC1idXR0b24nKTtcclxuICAgIGJ1dHRvbi5jbGFzc0xpc3QucmVtb3ZlKCdpcy1ydW5uaW5nJywgJ2lzLXN1Y2Nlc3MnLCAnaXMtZXJyb3InKTtcclxuICAgIGJ1dHRvbi5yZW1vdmVBdHRyaWJ1dGUoJ2FyaWEtYnVzeScpO1xyXG4gICAgYnV0dG9uLnRpdGxlID0gJ+WvvOWFpeWIsOW9k+WJjeaJk+W8gOWcuuaZr+aIlumihOWItuS9kyc7XHJcbiAgICBlbGVtZW50KCcjaW1wb3J0LWJ1dHRvbi1sYWJlbCcpLnRleHRDb250ZW50ID0gJ+W8gOWni+WvvOWFpSc7XHJcbiAgICBlbGVtZW50KCcjaW1wb3J0LWJ1dHRvbi1wZXJjZW50JykudGV4dENvbnRlbnQgPSAn4oaSJztcclxuICAgIChlbGVtZW50KCcjaW1wb3J0LWJ1dHRvbi1wcm9ncmVzcycpIGFzIEhUTUxFbGVtZW50KS5zdHlsZS53aWR0aCA9ICcwJSc7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGltcG9ydFByb2dyZXNzKGV2ZW50OiBQcm9ncmVzc0V2ZW50KTogbnVtYmVyIHtcclxuICAgIGNvbnN0IHZhbHVlID0gTWF0aC5tYXgoMCwgTWF0aC5taW4oMSwgZXZlbnQudmFsdWUpKTtcclxuICAgIGlmIChldmVudC5waGFzZSA9PT0gJ2Fzc2V0cycpIHtcclxuICAgICAgICByZXR1cm4gMC4wNSArIHZhbHVlICogMC41NTtcclxuICAgIH1cclxuICAgIGlmIChldmVudC5waGFzZSA9PT0gJ3NjZW5lJykge1xyXG4gICAgICAgIHJldHVybiAwLjYgKyB2YWx1ZSAqIDAuMzg7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gZXZlbnQucGhhc2UgPT09ICdkb25lJyA/IDEgOiAwO1xyXG59XHJcblxyXG5mdW5jdGlvbiB1cGRhdGVQcm9ncmVzcyhldmVudDogUHJvZ3Jlc3NFdmVudCk6IHZvaWQge1xyXG4gICAgaWYgKGV2ZW50LmJhdGNoICYmIGJhdGNoSXRlbXMubGVuZ3RoKSB7XHJcbiAgICAgICAgYmF0Y2hQcm9ncmVzcyA9IGV2ZW50LmJhdGNoO1xyXG4gICAgICAgIGNvbnN0IGN1cnJlbnRSb3cgPSBldmVudC5iYXRjaC5pdGVtcy5maW5kKChpdGVtKSA9PiBpdGVtLmlkID09PSBldmVudC5iYXRjaCEuaXRlbUlkKTtcclxuICAgICAgICBjb25zdCBjdXJyZW50ID0gY3VycmVudFJvdz8uc3RhdHVzID09PSAncnVubmluZycgPyBpbXBvcnRQcm9ncmVzcyhldmVudCkgOiAwO1xyXG4gICAgICAgIGV2ZW50ID0ge1xyXG4gICAgICAgICAgICAuLi5ldmVudCxcclxuICAgICAgICAgICAgdmFsdWU6IE1hdGgubWluKDEsIChldmVudC5iYXRjaC5jb21wbGV0ZWQgKyBjdXJyZW50KSAvIE1hdGgubWF4KDEsIGV2ZW50LmJhdGNoLnRvdGFsKSksXHJcbiAgICAgICAgICAgIG1lc3NhZ2U6IGAke2V2ZW50LmJhdGNoLmluZGV4fSAvICR7ZXZlbnQuYmF0Y2gudG90YWx9IMK3ICR7ZXZlbnQuYmF0Y2gubmFtZX0gwrcgJHtldmVudC5tZXNzYWdlfWAsXHJcbiAgICAgICAgfTtcclxuICAgICAgICByZW5kZXJCYXRjaFJlc3VsdHMoKTtcclxuICAgIH1cclxuICAgIGlmIChbJ2ZldGNoJywgJ2Fzc2V0cycsICdzY2VuZSddLmluY2x1ZGVzKGV2ZW50LnBoYXNlKSkgc2V0QnVzeSh0cnVlKTtcclxuICAgIHdvcmtmbG93Py5wcm9ncmVzcyhldmVudCk7XHJcbiAgICBjb25zdCByZWdpb24gPSBlbGVtZW50KCcjcHJvZ3Jlc3MtcmVnaW9uJyk7XHJcbiAgICBjb25zdCBidXN5ID0gWydmZXRjaCcsICdhc3NldHMnLCAnc2NlbmUnXS5pbmNsdWRlcyhldmVudC5waGFzZSk7XHJcbiAgICByZWdpb24uY2xhc3NMaXN0LnRvZ2dsZSgnaXMtYnVzeScsIGJ1c3kpO1xyXG4gICAgcmVnaW9uLmNsYXNzTGlzdC50b2dnbGUoJ2lzLWVycm9yJywgZXZlbnQucGhhc2UgPT09ICdlcnJvcicpO1xyXG4gICAgZWxlbWVudCgnI3Byb2dyZXNzLWxhYmVsJykudGV4dENvbnRlbnQgPSBldmVudC5tZXNzYWdlO1xyXG4gICAgY29uc3QgdmFsdWUgPSBNYXRoLm1heCgwLCBNYXRoLm1pbigxLCBldmVudC52YWx1ZSkpO1xyXG4gICAgZWxlbWVudCgnI3Byb2dyZXNzLXBlcmNlbnQnKS50ZXh0Q29udGVudCA9IGAke01hdGgucm91bmQodmFsdWUgKiAxMDApfSVgO1xyXG4gICAgKGVsZW1lbnQoJyNwcm9ncmVzcy1iYXInKSBhcyBIVE1MRWxlbWVudCkuc3R5bGUud2lkdGggPSBgJHt2YWx1ZSAqIDEwMH0lYDtcclxuICAgIGNvbnN0IGJ1dHRvbiA9IGVsZW1lbnQ8SFRNTEJ1dHRvbkVsZW1lbnQ+KCcjaW1wb3J0LWJ1dHRvbicpO1xyXG4gICAgY29uc3QgaW1wb3J0aW5nID0gZXZlbnQucGhhc2UgPT09ICdhc3NldHMnIHx8IGV2ZW50LnBoYXNlID09PSAnc2NlbmUnO1xyXG4gICAgaWYgKGltcG9ydEJ1dHRvblJlc2V0VGltZXIpIHtcclxuICAgICAgICBjbGVhclRpbWVvdXQoaW1wb3J0QnV0dG9uUmVzZXRUaW1lcik7XHJcbiAgICAgICAgaW1wb3J0QnV0dG9uUmVzZXRUaW1lciA9IG51bGw7XHJcbiAgICB9XHJcbiAgICBpZiAoaW1wb3J0aW5nKSB7XHJcbiAgICAgICAgY29uc3QgcHJvZ3Jlc3MgPSBldmVudC5iYXRjaCA/IHZhbHVlIDogaW1wb3J0UHJvZ3Jlc3MoZXZlbnQpO1xyXG4gICAgICAgIGJ1dHRvbi5jbGFzc0xpc3QuYWRkKCdpcy1ydW5uaW5nJyk7XHJcbiAgICAgICAgYnV0dG9uLmNsYXNzTGlzdC5yZW1vdmUoJ2lzLXN1Y2Nlc3MnLCAnaXMtZXJyb3InKTtcclxuICAgICAgICBidXR0b24uc2V0QXR0cmlidXRlKCdhcmlhLWJ1c3knLCAndHJ1ZScpO1xyXG4gICAgICAgIGJ1dHRvbi50aXRsZSA9IGV2ZW50Lm1lc3NhZ2U7XHJcbiAgICAgICAgZWxlbWVudCgnI2ltcG9ydC1idXR0b24tbGFiZWwnKS50ZXh0Q29udGVudCA9IGV2ZW50LnBoYXNlID09PSAnYXNzZXRzJyA/ICflh4blpIfotYTmupAnIDogJ+aehOW7uuiKgueCuSc7XHJcbiAgICAgICAgZWxlbWVudCgnI2ltcG9ydC1idXR0b24tcGVyY2VudCcpLnRleHRDb250ZW50ID0gYCR7TWF0aC5yb3VuZChwcm9ncmVzcyAqIDEwMCl9JWA7XHJcbiAgICAgICAgKGVsZW1lbnQoJyNpbXBvcnQtYnV0dG9uLXByb2dyZXNzJykgYXMgSFRNTEVsZW1lbnQpLnN0eWxlLndpZHRoID0gYCR7cHJvZ3Jlc3MgKiAxMDB9JWA7XHJcbiAgICB9IGVsc2UgaWYgKGV2ZW50LnBoYXNlID09PSAnZG9uZScpIHtcclxuICAgICAgICBidXR0b24uY2xhc3NMaXN0LnJlbW92ZSgnaXMtcnVubmluZycsICdpcy1lcnJvcicpO1xyXG4gICAgICAgIGJ1dHRvbi5jbGFzc0xpc3QuYWRkKCdpcy1zdWNjZXNzJyk7XHJcbiAgICAgICAgYnV0dG9uLnJlbW92ZUF0dHJpYnV0ZSgnYXJpYS1idXN5Jyk7XHJcbiAgICAgICAgZWxlbWVudCgnI2ltcG9ydC1idXR0b24tbGFiZWwnKS50ZXh0Q29udGVudCA9ICflr7zlhaXlrozmiJAnO1xyXG4gICAgICAgIGVsZW1lbnQoJyNpbXBvcnQtYnV0dG9uLXBlcmNlbnQnKS50ZXh0Q29udGVudCA9ICcxMDAlJztcclxuICAgICAgICAoZWxlbWVudCgnI2ltcG9ydC1idXR0b24tcHJvZ3Jlc3MnKSBhcyBIVE1MRWxlbWVudCkuc3R5bGUud2lkdGggPSAnMTAwJSc7XHJcbiAgICAgICAgaW1wb3J0QnV0dG9uUmVzZXRUaW1lciA9IHNldFRpbWVvdXQocmVzZXRJbXBvcnRCdXR0b24sIDE0MDApO1xyXG4gICAgfSBlbHNlIGlmIChldmVudC5waGFzZSA9PT0gJ2Vycm9yJyB8fCBldmVudC5waGFzZSA9PT0gJ2NhbmNlbGxlZCcpIHtcclxuICAgICAgICBidXR0b24uY2xhc3NMaXN0LnJlbW92ZSgnaXMtcnVubmluZycsICdpcy1zdWNjZXNzJyk7XHJcbiAgICAgICAgYnV0dG9uLmNsYXNzTGlzdC5hZGQoJ2lzLWVycm9yJyk7XHJcbiAgICAgICAgYnV0dG9uLnJlbW92ZUF0dHJpYnV0ZSgnYXJpYS1idXN5Jyk7XHJcbiAgICAgICAgZWxlbWVudCgnI2ltcG9ydC1idXR0b24tbGFiZWwnKS50ZXh0Q29udGVudCA9IGV2ZW50LnBoYXNlID09PSAnY2FuY2VsbGVkJyA/ICflt7Llj5bmtognIDogJ+WvvOWFpeWksei0pSc7XHJcbiAgICAgICAgZWxlbWVudCgnI2ltcG9ydC1idXR0b24tcGVyY2VudCcpLnRleHRDb250ZW50ID0gJ+mHjeivlSc7XHJcbiAgICAgICAgaW1wb3J0QnV0dG9uUmVzZXRUaW1lciA9IHNldFRpbWVvdXQocmVzZXRJbXBvcnRCdXR0b24sIDE4MDApO1xyXG4gICAgfVxyXG4gICAgaWYgKFsnZG9uZScsICdlcnJvcicsICdjYW5jZWxsZWQnLCAnaWRsZSddLmluY2x1ZGVzKGV2ZW50LnBoYXNlKSkge1xyXG4gICAgICAgIHNldEJ1c3koZmFsc2UpO1xyXG4gICAgfVxyXG4gICAgaWYgKGV2ZW50LnBoYXNlID09PSAnZG9uZScgJiYgIXdvcmtmbG93Py5wZW5kaW5nICYmIHBlbmRpbmdJbXBvcnRSZXZpZXcpIHtcclxuICAgICAgICBjb25zdCByZXZpZXcgPSBwZW5kaW5nSW1wb3J0UmV2aWV3O1xyXG4gICAgICAgIHBlbmRpbmdJbXBvcnRSZXZpZXcgPSBudWxsO1xyXG4gICAgICAgIHdvcmtmbG93Py5jb21wbGV0ZSh7IHJldmlldyB9KTtcclxuICAgICAgICBpbXBvcnRSZXZpZXdQYW5lbD8ub3BlbihyZXZpZXcpO1xyXG4gICAgfVxyXG4gICAgaWYgKGV2ZW50LmJhdGNoPy5yZXN1bHQgJiYgIWJhdGNoSW1wb3J0UGVuZGluZyAmJiBiYXRjaEl0ZW1zLmxlbmd0aCkge1xyXG4gICAgICAgIGlmIChiYXRjaFJlY292ZXJ5VGltZXIpIGNsZWFyVGltZW91dChiYXRjaFJlY292ZXJ5VGltZXIpO1xyXG4gICAgICAgIHdvcmtmbG93Py5lbmQoKTsgc2V0QnVzeShmYWxzZSk7IGNvbXBsZXRlQmF0Y2hQcmVzZW50YXRpb24oZXZlbnQuYmF0Y2gucmVzdWx0KTtcclxuICAgIH1cclxufVxyXG5cclxuZnVuY3Rpb24gZGVzY2VuZGFudHMobm9kZTogVHJlZU5vZGVEdG8pOiBUcmVlTm9kZUR0b1tdIHtcclxuICAgIHJldHVybiBub2RlLmNoaWxkcmVuLmZsYXRNYXAoKGNoaWxkKSA9PiBbY2hpbGQsIC4uLmRlc2NlbmRhbnRzKGNoaWxkKV0pO1xyXG59XHJcblxyXG50eXBlIE5vZGVFZGl0b3JTdGF0ZSA9IFBpY2s8UGFuZWxTdGF0ZSwgJ2RvY3VtZW50JyB8ICdwcmVmZXJyZWRBY3Rpb25zJyB8ICdhY3Rpb25zJyB8ICdraW5kcycgfCAnY29tbW9uTGlzdFByZWZhYnMnIHwgJ3JlbmRlcktpbmRzJ1xyXG4gICAgfCAncGF0Y2hlcycgfCAnZXhwbGljaXRJZHMnIHwgJ25hbWVzJyB8ICdyZW5hbWVkSWRzJyB8ICdkZWZhdWx0cyc+O1xyXG5cclxuZnVuY3Rpb24gY29tbW9uTGlzdFByZXZpZXcoZWRpdG9yOiBOb2RlRWRpdG9yU3RhdGUgPSBzdGF0ZSkge1xyXG4gICAgY29uc3Qgc2VsZWN0aW9ucyA9IG5ldyBNYXAoWy4uLmVkaXRvci5jb21tb25MaXN0UHJlZmFic10uZmlsdGVyKChbaWQsIHVybF0pID0+XHJcbiAgICAgICAgZWRpdG9yLmtpbmRzLmdldChpZCkgPT09ICdjb21tb25MaXN0JyAmJiBCb29sZWFuKGNvbW1vbkxpc3RQcmVmYWJGb3JVcmwodXJsKSkpKTtcclxuICAgIHJldHVybiBhcHBseUNvbW1vbkxpc3RQcmV2aWV3KGVkaXRvci5kb2N1bWVudD8udHJlZSA/PyBbXSwgZWRpdG9yLnByZWZlcnJlZEFjdGlvbnMsIHNlbGVjdGlvbnMsIGVkaXRvci5leHBsaWNpdElkcyxcclxuICAgICAgICBzdGF0ZS5zZXR0aW5ncy5pbXBvcnRIaWRkZW5MYXllcnMgIT09IGZhbHNlKTtcclxufVxyXG5cclxuZnVuY3Rpb24gbWlzc2luZ0NvbW1vbkxpc3QoZWRpdG9yOiBOb2RlRWRpdG9yU3RhdGUpOiBUcmVlTm9kZUR0byB8IHVuZGVmaW5lZCB7XHJcbiAgICByZXR1cm4gZmxhdHRlbihlZGl0b3IuZG9jdW1lbnQ/LnRyZWUgPz8gW10pLmZpbmQoKG5vZGUpID0+IGVkaXRvci5raW5kcy5nZXQobm9kZS5pZCkgPT09ICdjb21tb25MaXN0J1xyXG4gICAgICAgICYmIGVkaXRvci5hY3Rpb25zLmdldChub2RlLmlkKSA9PT0gJ2dlbmVyYXRlJyAmJiAhY29tbW9uTGlzdFByZWZhYkZvclVybChlZGl0b3IuY29tbW9uTGlzdFByZWZhYnMuZ2V0KG5vZGUuaWQpKSk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGNvbW1vbkxpc3RWYWxpZGF0aW9uRXJyb3IoKTogc3RyaW5nIHwgdW5kZWZpbmVkIHtcclxuICAgIGlmIChiYXRjaEl0ZW1zLmxlbmd0aCkge1xyXG4gICAgICAgIGZvciAoY29uc3QgZW50cnkgb2Ygc2VsZWN0ZWRGcmFtZXMoKSkge1xyXG4gICAgICAgICAgICBjb25zdCBlZGl0b3IgPSBlbnRyeS5pdGVtLmlkID09PSBhY3RpdmVCYXRjaElkID8gc3RhdGUgOiBlbnRyeS5lZGl0b3IgPz8gaW5pdGlhbEZyYW1lRWRpdG9yKGVudHJ5Lml0ZW0uZG9jdW1lbnQpO1xyXG4gICAgICAgICAgICBjb25zdCBtaXNzaW5nID0gbWlzc2luZ0NvbW1vbkxpc3QoZWRpdG9yKTtcclxuICAgICAgICAgICAgaWYgKG1pc3NpbmcpIHJldHVybiBg6K+35Li64oCcJHtmcmFtZU5hbWUoZW50cnkpfSAvICR7ZWRpdG9yLm5hbWVzLmdldChtaXNzaW5nLmlkKSA/PyBtaXNzaW5nLm5hbWV94oCd6YCJ5oup5YWs5YWxIExpc3Qg6aKE5Yi25L2T44CCYDtcclxuICAgICAgICB9XHJcbiAgICB9IGVsc2Uge1xyXG4gICAgICAgIGNvbnN0IG1pc3NpbmcgPSBtaXNzaW5nQ29tbW9uTGlzdChzdGF0ZSk7XHJcbiAgICAgICAgaWYgKG1pc3NpbmcpIHJldHVybiBg6K+35Li64oCcJHtlZmZlY3RpdmVOb2RlTmFtZShtaXNzaW5nKX3igJ3pgInmi6nlhazlhbEgTGlzdCDpooTliLbkvZPjgIJgO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIHVuZGVmaW5lZDtcclxufVxyXG5cclxuZnVuY3Rpb24gbm9kZU92ZXJyaWRlKG5vZGU6IFRyZWVOb2RlRHRvLCBlZGl0b3I6IE5vZGVFZGl0b3JTdGF0ZSwgZWZmZWN0aXZlOiBib29sZWFuKTogSW1wb3J0T3ZlcnJpZGUge1xyXG4gICAgY29uc3QgYWN0aW9uID0gKGVmZmVjdGl2ZSA/IGVkaXRvci5hY3Rpb25zIDogZWRpdG9yLnByZWZlcnJlZEFjdGlvbnMpLmdldChub2RlLmlkKSA/PyBzbWFydEFjdGlvbkZvck5vZGUobm9kZSk7XHJcbiAgICBjb25zdCBnZW5lcmF0ZWRLaW5kID0gZWRpdG9yLmtpbmRzLmdldChub2RlLmlkKSA/PyBub2RlLmtpbmQ7XHJcbiAgICBjb25zdCBjb21tb25MaXN0ID0gZ2VuZXJhdGVkS2luZCA9PT0gJ2NvbW1vbkxpc3QnID8gY29tbW9uTGlzdFByZWZhYkZvclVybChlZGl0b3IuY29tbW9uTGlzdFByZWZhYnMuZ2V0KG5vZGUuaWQpKSA6IHVuZGVmaW5lZDtcclxuICAgIGNvbnN0IGFjdGl2ZUxpc3QgPSBhY3Rpb24gPT09ICdnZW5lcmF0ZScgJiYgQm9vbGVhbihjb21tb25MaXN0KTtcclxuICAgIGNvbnN0IGtpbmQgPSBhY3Rpb24gPT09ICdlbXB0eScgPyAnbm9kZSdcclxuICAgICAgICA6IGFjdGlvbiA9PT0gJ3JlbmRlcicgPyBlZGl0b3IucmVuZGVyS2luZHMuZ2V0KG5vZGUuaWQpID8/IChnZW5lcmF0ZWRLaW5kID09PSAnYnV0dG9uJyA/ICdidXR0b24nIDogJ3Nwcml0ZScpXHJcbiAgICAgICAgOiBnZW5lcmF0ZWRLaW5kO1xyXG4gICAgY29uc3QgY2hvc2VuS2luZCA9IGtpbmQgPT09ICdjb21tb25MaXN0JyAmJiAhY29tbW9uTGlzdCA/IGVkaXRvci5kZWZhdWx0cy5nZXQobm9kZS5pZCk/LmtpbmQgPz8gbm9kZS5raW5kIDoga2luZDtcclxuICAgIGNvbnN0IHZhbHVlOiBJbXBvcnRPdmVycmlkZSA9IHtcclxuICAgICAgICBpZDogbm9kZS5pZCwgYWN0aW9uLFxyXG4gICAgICAgIGtpbmQ6IGlzTm9kZU92ZXJyaWRlS2luZChjaG9zZW5LaW5kKSA/IGNob3NlbktpbmQgOiAnYXV0bycsXHJcbiAgICAgICAgbmluZVNsaWNlOiBhY3Rpb24gIT09ICdlbXB0eScgJiYgIWFjdGl2ZUxpc3QgJiYgZWRpdG9yLnBhdGNoZXMuaGFzKG5vZGUuaWQpLCBleHBsaWNpdDogZWRpdG9yLmV4cGxpY2l0SWRzLmhhcyhub2RlLmlkKSxcclxuICAgICAgICAuLi4oY29tbW9uTGlzdCA/IHsgY29tbW9uTGlzdFByZWZhYjogY29tbW9uTGlzdC51cmwgfSA6IHt9KSxcclxuICAgICAgICAuLi4oZWRpdG9yLnJlbmFtZWRJZHMuaGFzKG5vZGUuaWQpID8geyBuYW1lOiBlZGl0b3IubmFtZXMuZ2V0KG5vZGUuaWQpID8/IG5vZGUubmFtZSB9IDoge30pLFxyXG4gICAgfTtcclxuICAgIHJldHVybiBub3JtYWxpemVGaWdtYVNsaWNlRGVjaXNpb24odmFsdWUsIGFjdGl2ZUxpc3QgPyBmYWxzZSA6IG5vZGUucGF0Y2hDYW5kaWRhdGUpO1xyXG59XHJcblxyXG5mdW5jdGlvbiByZWNvbmNpbGVBY3Rpb25zKCk6IHZvaWQge1xyXG4gICAgY29uc3QgcHJldmlldyA9IGNvbW1vbkxpc3RQcmV2aWV3KCk7XHJcbiAgICBzdGF0ZS5wYXRjaGVzID0gZGVmYXVsdE5pbmVTbGljZUlkcyhwcmV2aWV3LnRyZWUpO1xyXG4gICAgY29uc3QgZWZmZWN0aXZlID0gcmVzb2x2ZUVmZmVjdGl2ZUFjdGlvbnMoXHJcbiAgICAgICAgcHJldmlldy50cmVlLFxyXG4gICAgICAgIHByZXZpZXcucHJlZmVycmVkQWN0aW9ucyxcclxuICAgICAgICBzdGF0ZS5wYXRjaGVzLFxyXG4gICAgICAgIHN0YXRlLmV4cGxpY2l0SWRzLFxyXG4gICAgICAgIHN0YXRlLnJlbmFtZWRJZHMsXHJcbiAgICAgICAgc3RhdGUuc2V0dGluZ3MuaW1wb3J0SGlkZGVuTGF5ZXJzICE9PSBmYWxzZSxcclxuICAgICk7XHJcbiAgICBzdGF0ZS5hY3Rpb25zID0gZWZmZWN0aXZlLmFjdGlvbnM7XHJcbiAgICBzdGF0ZS5zdXBwcmVzc2VkID0gZWZmZWN0aXZlLnN1cHByZXNzZWQ7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHJlY29uY2lsZUJhdGNoVmlzaWJpbGl0eSgpOiB2b2lkIHtcclxuICAgIHJlbWVtYmVyQWN0aXZlRnJhbWUoKTtcclxuICAgIGZvciAoY29uc3QgZW50cnkgb2YgYmF0Y2hJdGVtcykge1xyXG4gICAgICAgIGlmICghZW50cnkuZWRpdG9yPy5kb2N1bWVudCkgY29udGludWU7XHJcbiAgICAgICAgY29uc3QgZWRpdG9yID0gZW50cnkuZWRpdG9yO1xyXG4gICAgICAgIGNvbnN0IHByZXZpZXcgPSBjb21tb25MaXN0UHJldmlldyhlZGl0b3IpO1xyXG4gICAgICAgIGVkaXRvci5wYXRjaGVzID0gZGVmYXVsdE5pbmVTbGljZUlkcyhwcmV2aWV3LnRyZWUpO1xyXG4gICAgICAgIGNvbnN0IGVmZmVjdGl2ZSA9IHJlc29sdmVFZmZlY3RpdmVBY3Rpb25zKHByZXZpZXcudHJlZSwgcHJldmlldy5wcmVmZXJyZWRBY3Rpb25zLFxyXG4gICAgICAgICAgICBlZGl0b3IucGF0Y2hlcywgZWRpdG9yLmV4cGxpY2l0SWRzLCBlZGl0b3IucmVuYW1lZElkcywgc3RhdGUuc2V0dGluZ3MuaW1wb3J0SGlkZGVuTGF5ZXJzICE9PSBmYWxzZSk7XHJcbiAgICAgICAgZWRpdG9yLmFjdGlvbnMgPSBlZmZlY3RpdmUuYWN0aW9ucztcclxuICAgICAgICBlZGl0b3Iuc3VwcHJlc3NlZCA9IGVmZmVjdGl2ZS5zdXBwcmVzc2VkO1xyXG4gICAgfVxyXG4gICAgcmVjb25jaWxlQWN0aW9ucygpO1xyXG4gICAgcmVtZW1iZXJBY3RpdmVGcmFtZSgpO1xyXG59XHJcblxyXG5hc3luYyBmdW5jdGlvbiBzZXRJbXBvcnRIaWRkZW5MYXllcnMoZW5hYmxlZDogYm9vbGVhbik6IFByb21pc2U8dm9pZD4ge1xyXG4gICAgaWYgKHN0YXRlLmJ1c3kpIHJldHVybjtcclxuICAgIGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyNpbXBvcnQtaGlkZGVuLWxheWVycycpLmNoZWNrZWQgPSBlbmFibGVkO1xyXG4gICAgY29uc3Qgc2V0dGluZ3MgPSByZWFkU2V0dGluZ3MoZmFsc2UpID8/IHsgLi4uc3RhdGUuc2V0dGluZ3MsIGltcG9ydEhpZGRlbkxheWVyczogZW5hYmxlZCB9O1xyXG4gICAgc3RhdGUuc2V0dGluZ3MgPSBzZXR0aW5ncztcclxuICAgIHJlY29uY2lsZUJhdGNoVmlzaWJpbGl0eSgpO1xyXG4gICAgcmVuZGVyVHJlZSgpOyByZW5kZXJGb250TWFwKCk7IHVwZGF0ZVN1bW1hcnkoKTtcclxuICAgIGF3YWl0IHBlcnNpc3RQYW5lbFNldHRpbmdzKHNldHRpbmdzKTtcclxuICAgIGNvbnN0IGFjdGl2ZSA9IGJhdGNoSXRlbXMuZmluZCgoeyBpdGVtIH0pID0+IGl0ZW0uaWQgPT09IGFjdGl2ZUJhdGNoSWQpO1xyXG4gICAgaWYgKGFjdGl2ZSAmJiBpZ25vcmVkSGlkZGVuRnJhbWUoYWN0aXZlKSAmJiBzZWxlY3RlZEZyYW1lcygpLmxlbmd0aCkgYXdhaXQgYWN0aXZhdGVGcmFtZShzZWxlY3RlZEZyYW1lcygpWzBdLml0ZW0uaWQpO1xyXG59XHJcblxyXG5mdW5jdGlvbiBzZXRBY3Rpb24obm9kZTogVHJlZU5vZGVEdG8sIGFjdGlvbjogSW1wb3J0QWN0aW9uKTogdm9pZCB7XHJcbiAgICBzdGF0ZS5wcmVmZXJyZWRBY3Rpb25zLnNldChub2RlLmlkLCBzYWZlQWN0aW9uKG5vZGUsIGFjdGlvbiwgc3RhdGUua2luZHMuZ2V0KG5vZGUuaWQpID09PSAnY29tbW9uTGlzdCdcclxuICAgICAgICAmJiBCb29sZWFuKGNvbW1vbkxpc3RQcmVmYWJGb3JVcmwoc3RhdGUuY29tbW9uTGlzdFByZWZhYnMuZ2V0KG5vZGUuaWQpKSkpKTtcclxuICAgIHJlY29uY2lsZUFjdGlvbnMoKTtcclxufVxyXG5cclxuZnVuY3Rpb24gZWZmZWN0aXZlTm9kZU5hbWUobm9kZTogVHJlZU5vZGVEdG8pOiBzdHJpbmcge1xyXG4gICAgcmV0dXJuIHN0YXRlLm5hbWVzLmdldChub2RlLmlkKSA/PyBub2RlLm5hbWU7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHVwZGF0ZVByZXZpZXdNZXRhKG5vZGU6IFRyZWVOb2RlRHRvKTogdm9pZCB7XHJcbiAgICBlbGVtZW50KCcjcHJldmlldy1tZXRhJykudGV4dENvbnRlbnQgPSBgJHtlZmZlY3RpdmVOb2RlTmFtZShub2RlKX0gwrcgJHtNYXRoLnJvdW5kKG5vZGUud2lkdGgpfcOXJHtNYXRoLnJvdW5kKG5vZGUuaGVpZ2h0KX1gO1xyXG59XHJcblxyXG5mdW5jdGlvbiBleHBsaWNpdE92ZXJyaWRlcygpOiBJbXBvcnRPdmVycmlkZVtdIHtcclxuICAgIGlmICghc3RhdGUuZG9jdW1lbnQpIHtcclxuICAgICAgICByZXR1cm4gW107XHJcbiAgICB9XHJcbiAgICByZXR1cm4gZmxhdHRlbihzdGF0ZS5kb2N1bWVudC50cmVlKVxyXG4gICAgICAgIC5maWx0ZXIoKG5vZGUpID0+IHN0YXRlLmV4cGxpY2l0SWRzLmhhcyhub2RlLmlkKSB8fCBzdGF0ZS5yZW5hbWVkSWRzLmhhcyhub2RlLmlkKSlcclxuICAgICAgICAubWFwKChub2RlKSA9PiBub2RlT3ZlcnJpZGUobm9kZSwgc3RhdGUsIGZhbHNlKSk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHBlcnNpc3ROb2RlT3ZlcnJpZGVzKCk6IHZvaWQge1xyXG4gICAgaWYgKCFzdGF0ZS5kb2N1bWVudCB8fCBtaXNzaW5nQ29tbW9uTGlzdChzdGF0ZSkpIHtcclxuICAgICAgICByZXR1cm47XHJcbiAgICB9XHJcbiAgICBjb25zdCBmaWxlS2V5ID0gc3RhdGUuZG9jdW1lbnQuZmlsZUtleTtcclxuICAgIGNvbnN0IGFjdGl2ZSA9IGJhdGNoSXRlbXMuZmluZCgoeyBpdGVtIH0pID0+IGl0ZW0uaWQgPT09IGFjdGl2ZUJhdGNoSWQpO1xyXG4gICAgaWYgKGFjdGl2ZSkgeyBhY3RpdmUuY29uZmlndXJlZCA9IHRydWU7IHJlbWVtYmVyQWN0aXZlRnJhbWUoKTsgcmVuZGVyQmF0Y2goKTsgfVxyXG4gICAgY29uc3Qgb3ZlcnJpZGVzID0gZXhwbGljaXRPdmVycmlkZXMoKTtcclxuICAgIGNvbnN0IHNjb3BlSWRzID0gZmxhdHRlbihzdGF0ZS5kb2N1bWVudC50cmVlKS5tYXAoKG5vZGUpID0+IG5vZGUuaWQpO1xyXG4gICAgLy8gU2VyaWFsaXplIHdyaXRlcyBzbyBhIHNsb3dlciBlYXJsaWVyIHJlcXVlc3QgY2FuIG5ldmVyIG92ZXJ3cml0ZSBhIG5ld2VyXHJcbiAgICAvLyBzdHJhdGVneSBzbmFwc2hvdCBhZnRlciByYXBpZCBzZWxlY3QgY2hhbmdlcy5cclxuICAgIG5vZGVPdmVycmlkZVNhdmVUYXNrID0gbm9kZU92ZXJyaWRlU2F2ZVRhc2tcclxuICAgICAgICAuY2F0Y2goKCkgPT4gdW5kZWZpbmVkKVxyXG4gICAgICAgIC50aGVuKGFzeW5jICgpID0+IHtcclxuICAgICAgICAgICAgYXdhaXQgcmVxdWVzdDxJbXBvcnRPdmVycmlkZVtdPignc2F2ZS1ub2RlLW92ZXJyaWRlcycsIGZpbGVLZXksIG92ZXJyaWRlcywgc2NvcGVJZHMpO1xyXG4gICAgICAgIH0pXHJcbiAgICAgICAgLmNhdGNoKChlcnJvcikgPT4ge1xyXG4gICAgICAgICAgICBzaG93VG9hc3QoZXJyb3JNZXNzYWdlKGVycm9yLCAn6IqC54K5562W55Wl5L+d5a2Y5aSx6LSl44CCJyksIHRydWUpO1xyXG4gICAgICAgIH0pO1xyXG59XHJcblxyXG5mdW5jdGlvbiBtYXRjaGVzKG5vZGU6IFRyZWVOb2RlRHRvKTogYm9vbGVhbiB7XHJcbiAgICBpZiAoIXN0YXRlLnNlYXJjaCkge1xyXG4gICAgICAgIHJldHVybiB0cnVlO1xyXG4gICAgfVxyXG4gICAgY29uc3QgaGF5c3RhY2sgPSBgJHtlZmZlY3RpdmVOb2RlTmFtZShub2RlKX0gJHtub2RlLm5hbWV9ICR7bm9kZS50eXBlfSAke25vZGUuaWR9YC50b0xvd2VyQ2FzZSgpO1xyXG4gICAgaWYgKGhheXN0YWNrLmluY2x1ZGVzKHN0YXRlLnNlYXJjaCkpIHtcclxuICAgICAgICByZXR1cm4gdHJ1ZTtcclxuICAgIH1cclxuICAgIHJldHVybiBub2RlLmNoaWxkcmVuLnNvbWUobWF0Y2hlcyk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIG9wdGlvbih2YWx1ZTogc3RyaW5nLCBsYWJlbDogc3RyaW5nKTogSFRNTE9wdGlvbkVsZW1lbnQge1xyXG4gICAgY29uc3QgaXRlbSA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ29wdGlvbicpO1xyXG4gICAgaXRlbS52YWx1ZSA9IHZhbHVlO1xyXG4gICAgaXRlbS50ZXh0Q29udGVudCA9IGxhYmVsO1xyXG4gICAgcmV0dXJuIGl0ZW07XHJcbn1cclxuXHJcbmZ1bmN0aW9uIG1ha2VTZWxlY3QoXHJcbiAgICBjbGFzc05hbWU6IHN0cmluZyxcclxuICAgIHZhbHVlOiBzdHJpbmcsXHJcbiAgICBpdGVtczogQXJyYXk8W3N0cmluZywgc3RyaW5nXT4sXHJcbiAgICBsYWJlbDogc3RyaW5nLFxyXG4pOiBIVE1MU2VsZWN0RWxlbWVudCB7XHJcbiAgICBjb25zdCBzZWxlY3QgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdzZWxlY3QnKTtcclxuICAgIHNlbGVjdC5jbGFzc05hbWUgPSBjbGFzc05hbWU7XHJcbiAgICBzZWxlY3Quc2V0QXR0cmlidXRlKCdhcmlhLWxhYmVsJywgbGFiZWwpO1xyXG4gICAgZm9yIChjb25zdCBba2V5LCB0ZXh0XSBvZiBpdGVtcykge1xyXG4gICAgICAgIHNlbGVjdC5hcHBlbmRDaGlsZChvcHRpb24oa2V5LCB0ZXh0KSk7XHJcbiAgICB9XHJcbiAgICBzZWxlY3QudmFsdWUgPSB2YWx1ZTtcclxuICAgIHJldHVybiBzZWxlY3Q7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGFwcGVuZFRyZWVOb2RlKGNvbnRhaW5lcjogSFRNTEVsZW1lbnQsIG5vZGU6IFRyZWVOb2RlRHRvLCBkZXB0aDogbnVtYmVyKTogdm9pZCB7XHJcbiAgICBpZiAoIW1hdGNoZXMobm9kZSkpIHtcclxuICAgICAgICByZXR1cm47XHJcbiAgICB9XHJcbiAgICBjb25zdCByb3cgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdkaXYnKTtcclxuICAgIHJvdy5jbGFzc05hbWUgPSBgdHJlZS1yb3cke3N0YXRlLnNlbGVjdGVkSWQgPT09IG5vZGUuaWQgPyAnIGlzLXNlbGVjdGVkJyA6ICcnfWA7XHJcbiAgICByb3cuZGF0YXNldC5ub2RlSWQgPSBub2RlLmlkO1xyXG4gICAgcm93LnNldEF0dHJpYnV0ZSgncm9sZScsICd0cmVlaXRlbScpO1xyXG4gICAgcm93LnNldEF0dHJpYnV0ZSgnYXJpYS1sZXZlbCcsIFN0cmluZyhkZXB0aCArIDEpKTtcclxuXHJcbiAgICBjb25zdCBtYWluID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnZGl2Jyk7XHJcbiAgICBtYWluLmNsYXNzTmFtZSA9ICdub2RlLW1haW4nO1xyXG4gICAgbWFpbi5zdHlsZS5zZXRQcm9wZXJ0eSgnLS1kZXB0aCcsIFN0cmluZyhkZXB0aCkpO1xyXG4gICAgY29uc3QgY29sbGFwc2UgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdidXR0b24nKTtcclxuICAgIGNvbGxhcHNlLmNsYXNzTmFtZSA9IGBjb2xsYXBzZSR7bm9kZS5jaGlsZHJlbi5sZW5ndGggPyAnJyA6ICcgaXMtbGVhZid9YDtcclxuICAgIGNvbGxhcHNlLnR5cGUgPSAnYnV0dG9uJztcclxuICAgIGNvbGxhcHNlLmRhdGFzZXQuY29sbGFwc2UgPSBub2RlLmlkO1xyXG4gICAgY29sbGFwc2UudGV4dENvbnRlbnQgPSBzdGF0ZS5jb2xsYXBzZWQuaGFzKG5vZGUuaWQpID8gJ+KAuicgOiAn4oyEJztcclxuICAgIGNvbGxhcHNlLnNldEF0dHJpYnV0ZSgnYXJpYS1sYWJlbCcsIHN0YXRlLmNvbGxhcHNlZC5oYXMobm9kZS5pZCkgPyAn5bGV5byAJyA6ICfmipjlj6AnKTtcclxuICAgIGNvbnN0IGRvdCA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ3NwYW4nKTtcclxuICAgIGRvdC5jbGFzc05hbWUgPSBgdHlwZS1kb3QgJHtcclxuICAgICAgICBub2RlLnR5cGUgPT09ICdURVhUJyA/ICd0ZXh0J1xyXG4gICAgICAgICAgICA6IGlzVmVjdG9yTm9kZVR5cGUobm9kZS50eXBlKSA/ICd2ZWN0b3InXHJcbiAgICAgICAgICAgICAgICA6IG5vZGUudHlwZS5pbmNsdWRlcygnQ09NUE9ORU5UJykgfHwgbm9kZS50eXBlID09PSAnSU5TVEFOQ0UnID8gJ2NvbXBvbmVudCdcclxuICAgICAgICAgICAgICAgICAgICA6ICcnXHJcbiAgICB9YDtcclxuICAgIGNvbnN0IGNvcHkgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdkaXYnKTtcclxuICAgIGNvcHkuY2xhc3NOYW1lID0gJ25vZGUtY29weSc7XHJcbiAgICBjb25zdCBkaXNwbGF5TmFtZSA9IGVmZmVjdGl2ZU5vZGVOYW1lKG5vZGUpO1xyXG4gICAgY29uc3QgbmFtZSA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ2RpdicpO1xyXG4gICAgbmFtZS5jbGFzc05hbWUgPSBgbm9kZS1uYW1lJHtzdGF0ZS5yZW5hbWVkSWRzLmhhcyhub2RlLmlkKSA/ICcgaXMtcmVuYW1lZCcgOiAnJ31gO1xyXG4gICAgbmFtZS50ZXh0Q29udGVudCA9IGRpc3BsYXlOYW1lO1xyXG4gICAgY29uc3Qgc2VsZWN0ZWRBY3Rpb24gPSBzYWZlQWN0aW9uKG5vZGUsIHN0YXRlLmFjdGlvbnMuZ2V0KG5vZGUuaWQpID8/IG5vZGUuYWN0aW9uKTtcclxuICAgIGNvbnN0IHN0cmF0ZWd5U3VtbWFyeSA9IHN0cmF0ZWd5U3VtbWFyeUZvck5vZGUobm9kZSwgc3RhdGUuZXhwbGljaXRJZHMuaGFzKG5vZGUuaWQpLCBzZWxlY3RlZEFjdGlvbik7XHJcbiAgICBuYW1lLnRpdGxlID0gW1xyXG4gICAgICAgIHN0YXRlLnJlbmFtZWRJZHMuaGFzKG5vZGUuaWQpID8gYEZpZ21hIOWOn+WQje+8miR7bm9kZS5uYW1lfWAgOiAn6YCJ5oup6IqC54K577yM5Zyo5Y+z5L6n5L+u5pS55a+85YWl6IqC54K55ZCNJyxcclxuICAgICAgICBzdHJhdGVneVN1bW1hcnkuc3RyYXRlZ3ksXHJcbiAgICAgICAgc3RyYXRlZ3lTdW1tYXJ5Lndhcm5pbmcsXHJcbiAgICBdXHJcbiAgICAgICAgLmZpbHRlcihCb29sZWFuKVxyXG4gICAgICAgIC5qb2luKCcgwrcgJyk7XHJcbiAgICBjb25zdCBtZXRhID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnZGl2Jyk7XHJcbiAgICBtZXRhLmNsYXNzTmFtZSA9ICdub2RlLW1ldGEnO1xyXG4gICAgbWV0YS50ZXh0Q29udGVudCA9IGAke25vZGUudHlwZX0gwrcgJHtNYXRoLnJvdW5kKG5vZGUud2lkdGgpfcOXJHtNYXRoLnJvdW5kKG5vZGUuaGVpZ2h0KX1gO1xyXG4gICAgY29weS5hcHBlbmQobmFtZSwgbWV0YSk7XHJcbiAgICBpZiAoc3RyYXRlZ3lTdW1tYXJ5LnN0cmF0ZWd5KSB7XHJcbiAgICAgICAgY29uc3Qgc3RyYXRlZ3kgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdkaXYnKTtcclxuICAgICAgICBzdHJhdGVneS5jbGFzc05hbWUgPSAnbm9kZS1zdHJhdGVneSc7XHJcbiAgICAgICAgc3RyYXRlZ3kudGV4dENvbnRlbnQgPSBzdHJhdGVneVN1bW1hcnkuc3RyYXRlZ3k7XHJcbiAgICAgICAgc3RyYXRlZ3kudGl0bGUgPSBzdHJhdGVneVN1bW1hcnkuc3RyYXRlZ3k7XHJcbiAgICAgICAgY29weS5hcHBlbmRDaGlsZChzdHJhdGVneSk7XHJcbiAgICB9XHJcbiAgICBpZiAoc3RyYXRlZ3lTdW1tYXJ5Lndhcm5pbmcpIHtcclxuICAgICAgICBjb25zdCB3YXJuaW5nID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnZGl2Jyk7XHJcbiAgICAgICAgd2FybmluZy5jbGFzc05hbWUgPSAnbm9kZS13YXJuaW5nJztcclxuICAgICAgICB3YXJuaW5nLnRleHRDb250ZW50ID0gYOKaoCAke3N0cmF0ZWd5U3VtbWFyeS53YXJuaW5nfWA7XHJcbiAgICAgICAgd2FybmluZy50aXRsZSA9IHN0cmF0ZWd5U3VtbWFyeS53YXJuaW5nO1xyXG4gICAgICAgIGNvcHkuYXBwZW5kQ2hpbGQod2FybmluZyk7XHJcbiAgICB9XHJcbiAgICByb3cuY2xhc3NMaXN0LnRvZ2dsZSgnaGFzLWRldGFpbCcsIEJvb2xlYW4oc3RyYXRlZ3lTdW1tYXJ5LnN0cmF0ZWd5IHx8IHN0cmF0ZWd5U3VtbWFyeS53YXJuaW5nKSk7XHJcbiAgICBtYWluLmFwcGVuZChjb2xsYXBzZSwgZG90LCBjb3B5KTtcclxuXHJcbiAgICBjb25zdCBhY3Rpb25CYWRnZSA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ3NwYW4nKTtcclxuICAgIGFjdGlvbkJhZGdlLmNsYXNzTmFtZSA9ICdub2RlLWFjdGlvbi1iYWRnZSc7XHJcbiAgICBhY3Rpb25CYWRnZS50ZXh0Q29udGVudCA9IGFjdGlvbk9wdGlvbnNGb3JOb2RlKG5vZGUpLmZpbmQoKFt2YWx1ZV0pID0+IHZhbHVlID09PSBzZWxlY3RlZEFjdGlvbik/LlsxXSA/PyBzZWxlY3RlZEFjdGlvbjtcclxuICAgIGFjdGlvbkJhZGdlLnRpdGxlID0gc3RyYXRlZ3lTdW1tYXJ5LnN0cmF0ZWd5IHx8IGFjdGlvbkJhZGdlLnRleHRDb250ZW50O1xyXG4gICAgcm93LmFwcGVuZChtYWluLCBhY3Rpb25CYWRnZSk7XHJcbiAgICBjb250YWluZXIuYXBwZW5kQ2hpbGQocm93KTtcclxuXHJcbiAgICBpZiAoIXN0YXRlLmNvbGxhcHNlZC5oYXMobm9kZS5pZCkgfHwgc3RhdGUuc2VhcmNoKSB7XHJcbiAgICAgICAgbm9kZS5jaGlsZHJlbi5mb3JFYWNoKChjaGlsZCkgPT4gYXBwZW5kVHJlZU5vZGUoY29udGFpbmVyLCBjaGlsZCwgZGVwdGggKyAxKSk7XHJcbiAgICB9XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHJlbmRlck5vZGVQcm9wZXJ0aWVzKCk6IHZvaWQge1xyXG4gICAgY29uc3QgY29udGFpbmVyID0gZWxlbWVudCgnI25vZGUtcHJvcGVydGllcycpO1xyXG4gICAgY29udGFpbmVyLnJlcGxhY2VDaGlsZHJlbigpO1xyXG4gICAgY29uc3Qgbm9kZSA9IHN0YXRlLnNlbGVjdGVkSWQgPyBmaW5kTm9kZShzdGF0ZS5zZWxlY3RlZElkLCBjb21tb25MaXN0UHJldmlldygpLnRyZWUpIDogdW5kZWZpbmVkO1xyXG4gICAgY29uc3Qgc3RhZ2UgPSBlbGVtZW50KCcjcHJldmlldy1zdGFnZScpO1xyXG4gICAgc3RhZ2UuY2xhc3NMaXN0LnRvZ2dsZSgnaXMtZW1wdHktbm9kZScsIEJvb2xlYW4obm9kZSAmJiBzdGF0ZS5hY3Rpb25zLmdldChub2RlLmlkKSA9PT0gJ2VtcHR5JykpO1xyXG4gICAgaWYgKCFub2RlKSB7XHJcbiAgICAgICAgY29uc3QgZW1wdHkgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdwJyk7XHJcbiAgICAgICAgZW1wdHkuY2xhc3NOYW1lID0gJ2luc3BlY3Rvci1lbXB0eSc7XHJcbiAgICAgICAgZW1wdHkudGV4dENvbnRlbnQgPSAn6YCJ5oup6IqC54K577yM5p+l55yL6aKE6KeI5bm26LCD5pW05a+85YWl6K6+572u44CCJztcclxuICAgICAgICBjb250YWluZXIuYXBwZW5kQ2hpbGQoZW1wdHkpO1xyXG4gICAgICAgIHJldHVybjtcclxuICAgIH1cclxuICAgIGNvbnN0IGRpc3BsYXlOYW1lID0gZWZmZWN0aXZlTm9kZU5hbWUobm9kZSk7XHJcbiAgICBjb25zdCBmaWVsZCA9IChsYWJlbDogc3RyaW5nLCBjb250cm9sOiBIVE1MRWxlbWVudCk6IHZvaWQgPT4ge1xyXG4gICAgICAgIGNvbnN0IHJvdyA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ2xhYmVsJyk7XHJcbiAgICAgICAgcm93LmNsYXNzTmFtZSA9ICdmaWVsZCc7XHJcbiAgICAgICAgY29uc3QgaGVhZGluZyA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ3NwYW4nKTtcclxuICAgICAgICBoZWFkaW5nLnRleHRDb250ZW50ID0gbGFiZWw7XHJcbiAgICAgICAgcm93LmFwcGVuZChoZWFkaW5nLCBjb250cm9sKTtcclxuICAgICAgICBjb250YWluZXIuYXBwZW5kQ2hpbGQocm93KTtcclxuICAgIH07XHJcbiAgICBjb25zdCBuYW1lID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnaW5wdXQnKTtcclxuICAgIG5hbWUudHlwZSA9ICd0ZXh0JztcclxuICAgIG5hbWUuY2xhc3NOYW1lID0gJ25vZGUtbmFtZS1pbnB1dCc7XHJcbiAgICBuYW1lLnZhbHVlID0gZGlzcGxheU5hbWU7XHJcbiAgICBuYW1lLm1heExlbmd0aCA9IDk2O1xyXG4gICAgbmFtZS5zcGVsbGNoZWNrID0gZmFsc2U7XHJcbiAgICBuYW1lLmRhdGFzZXQubmFtZUZvciA9IG5vZGUuaWQ7XHJcbiAgICBuYW1lLnNldEF0dHJpYnV0ZSgnYXJpYS1sYWJlbCcsIGAke25vZGUubmFtZX0g5a+85YWl6IqC54K55ZCNYCk7XHJcbiAgICBuYW1lLnRpdGxlID0gYEZpZ21hIOWOn+WQje+8miR7bm9kZS5uYW1lfe+8m0VudGVyIOS/neWtmO+8jEVzYyDlj5bmtohgO1xyXG4gICAgbmFtZS5kaXNhYmxlZCA9IHN0YXRlLmJ1c3k7XHJcbiAgICBmaWVsZCgn5a+85YWl6IqC54K55ZCNJywgbmFtZSk7XHJcblxyXG4gICAgY29uc3Qgc2VsZWN0ZWRBY3Rpb24gPSBzYWZlQWN0aW9uKG5vZGUsIHN0YXRlLmFjdGlvbnMuZ2V0KG5vZGUuaWQpID8/IG5vZGUuYWN0aW9uKTtcclxuICAgIGNvbnN0IGFjdGlvbk9wdGlvbnMgPSBhY3Rpb25PcHRpb25zRm9yTm9kZShub2RlKTtcclxuICAgIGNvbnN0IGFjdGlvbiA9IG1ha2VTZWxlY3QoXHJcbiAgICAgICAgJ2FjdGlvbi1zZWxlY3QnLFxyXG4gICAgICAgIHNlbGVjdGVkQWN0aW9uLFxyXG4gICAgICAgIGFjdGlvbk9wdGlvbnMsXHJcbiAgICAgICAgYCR7ZGlzcGxheU5hbWV9IOWvvOWFpeaWueW8j2AsXHJcbiAgICApO1xyXG4gICAgYWN0aW9uLmRhdGFzZXQuYWN0aW9uRm9yID0gbm9kZS5pZDtcclxuICAgIGFjdGlvbi5kaXNhYmxlZCA9IHN0YXRlLmJ1c3k7XHJcbiAgICBmaWVsZCgn5a+85YWl5pa55byPJywgYWN0aW9uKTtcclxuXHJcbiAgICBjb25zdCBzdW1tYXJ5ID0gc3RyYXRlZ3lTdW1tYXJ5Rm9yTm9kZShub2RlLCBzdGF0ZS5leHBsaWNpdElkcy5oYXMobm9kZS5pZCksIHNlbGVjdGVkQWN0aW9uKTtcclxuICAgIGNvbnN0IG5vdGUgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdkaXYnKTtcclxuICAgIG5vdGUuY2xhc3NOYW1lID0gJ25vZGUtaW5zcGVjdG9yLW5vdGUnO1xyXG4gICAgaWYgKHNlbGVjdGVkQWN0aW9uID09PSAnZW1wdHknKSB7XHJcbiAgICAgICAgY29uc3Qgd2lkdGggPSBNYXRoLm1heCgxLCBub2RlLndpZHRoKSwgaGVpZ2h0ID0gTWF0aC5tYXgoMSwgbm9kZS5oZWlnaHQpO1xyXG4gICAgICAgIGNvbnN0IHNjYWxlID0gTWF0aC5taW4oMTIwIC8gd2lkdGgsIDkwIC8gaGVpZ2h0KTtcclxuICAgICAgICBzdGFnZS5zdHlsZS5zZXRQcm9wZXJ0eSgnLS1mcmFtZS13aWR0aCcsIGAke3dpZHRoICogc2NhbGV9cHhgKTtcclxuICAgICAgICBzdGFnZS5zdHlsZS5zZXRQcm9wZXJ0eSgnLS1mcmFtZS1oZWlnaHQnLCBgJHtoZWlnaHQgKiBzY2FsZX1weGApO1xyXG4gICAgICAgIHVwZGF0ZVByZXZpZXdNZXRhKG5vZGUpO1xyXG4gICAgICAgIG5vdGUudGV4dENvbnRlbnQgPSBzdW1tYXJ5LnN0cmF0ZWd5ID8/ICcnO1xyXG4gICAgICAgIGNvbnRhaW5lci5hcHBlbmRDaGlsZChub3RlKTtcclxuICAgICAgICByZXR1cm47XHJcbiAgICB9XHJcblxyXG4gICAgY29uc3QgZ2VuZXJhdGVkS2luZCA9IHN0YXRlLmtpbmRzLmdldChub2RlLmlkKSA/PyBub2RlLmtpbmQ7XHJcbiAgICBjb25zdCBzZWxlY3RlZEtpbmQgPSBzZWxlY3RlZEFjdGlvbiA9PT0gJ3JlbmRlcidcclxuICAgICAgICA/IHN0YXRlLnJlbmRlcktpbmRzLmdldChub2RlLmlkKSA/PyAoZ2VuZXJhdGVkS2luZCA9PT0gJ2J1dHRvbicgPyAnYnV0dG9uJyA6ICdzcHJpdGUnKSA6IGdlbmVyYXRlZEtpbmQ7XHJcbiAgICBjb25zdCBlZmZlY3RpdmVLaW5kID0gZWZmZWN0aXZlS2luZEZvck5vZGUoXHJcbiAgICAgICAgbm9kZSxcclxuICAgICAgICBzZWxlY3RlZEtpbmQsXHJcbiAgICAgICAgc2VsZWN0ZWRBY3Rpb24sXHJcbiAgICAgICAgc3RhdGUucGF0Y2hlcy5oYXMobm9kZS5pZCksXHJcbiAgICApO1xyXG4gICAgY29uc3Qga2luZE9wdGlvbnMgPSBraW5kT3B0aW9uc0ZvckFjdGlvbihzZWxlY3RlZEFjdGlvbik7XHJcbiAgICBjb25zdCBraW5kID0gbWFrZVNlbGVjdChcclxuICAgICAgICAna2luZC1zZWxlY3QnLFxyXG4gICAgICAgIGlzTm9kZU92ZXJyaWRlS2luZChlZmZlY3RpdmVLaW5kKSA/IGVmZmVjdGl2ZUtpbmQgOiAnYXV0bycsXHJcbiAgICAgICAga2luZE9wdGlvbnMsXHJcbiAgICAgICAgYCR7ZGlzcGxheU5hbWV9IOiKgueCueexu+Wei2AsXHJcbiAgICApO1xyXG4gICAga2luZC5kYXRhc2V0LmtpbmRGb3IgPSBub2RlLmlkO1xyXG4gICAga2luZC5kaXNhYmxlZCA9IHN0YXRlLmJ1c3k7XHJcbiAgICBmaWVsZCgn6IqC54K557G75Z6LJywga2luZCk7XHJcblxyXG4gICAgaWYgKHNlbGVjdGVkQWN0aW9uID09PSAnZ2VuZXJhdGUnICYmIHNlbGVjdGVkS2luZCA9PT0gJ2NvbW1vbkxpc3QnKSB7XHJcbiAgICAgICAgY29uc3Qgc2VsZWN0ZWQgPSBjb21tb25MaXN0UHJlZmFiRm9yVXJsKHN0YXRlLmNvbW1vbkxpc3RQcmVmYWJzLmdldChub2RlLmlkKSk7XHJcbiAgICAgICAgY29uc3QgY29tbW9uTGlzdCA9IG1ha2VTZWxlY3QoJ2NvbW1vbi1saXN0LXNlbGVjdCcsIHNlbGVjdGVkPy51cmwgPz8gJycsXHJcbiAgICAgICAgICAgIFtbJycsICfor7fpgInmi6nlhazlhbEgTGlzdCDpooTliLbkvZMnXSwgLi4uQ09NTU9OX0xJU1RfUFJFRkFCUy5tYXAoKHByZWZhYik6IFtzdHJpbmcsIHN0cmluZ10gPT4gW3ByZWZhYi51cmwsIHByZWZhYi5uYW1lXSldLFxyXG4gICAgICAgICAgICBgJHtkaXNwbGF5TmFtZX0g5YWs5YWxIExpc3Qg6aKE5Yi25L2TYCk7XHJcbiAgICAgICAgY29tbW9uTGlzdC5kYXRhc2V0LmNvbW1vbkxpc3RGb3IgPSBub2RlLmlkO1xyXG4gICAgICAgIGNvbW1vbkxpc3QuZGlzYWJsZWQgPSBzdGF0ZS5idXN5O1xyXG4gICAgICAgIGZpZWxkKCflhazlhbEgTGlzdCDpooTliLbkvZMnLCBjb21tb25MaXN0KTtcclxuICAgIH1cclxuXHJcbiAgICBjb25zdCBwYXRjaCA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ2xhYmVsJyk7XHJcbiAgICBwYXRjaC5jbGFzc05hbWUgPSAndG9nZ2xlLXJvdyBwYXRjaC10b2dnbGUnO1xyXG4gICAgcGF0Y2gudGl0bGUgPSBub2RlLnBhdGNoQ2FuZGlkYXRlXHJcbiAgICAgICAgPyAn5oyJIEZpZ21hIOWOn+Wni+i+ueeVjOWvvOWFpeOAguWPr+aUueS4uuOAjOepuuiKgueCueOAjeaIluOAjOW/veeVpeOAjeOAgidcclxuICAgICAgICA6ICfor6XoioLngrnkuI3mmK/mnInmlYjnmoQgRmlnbWEg5YiG54mHJztcclxuICAgIGNvbnN0IHBhdGNoSW5wdXQgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdpbnB1dCcpO1xyXG4gICAgcGF0Y2hJbnB1dC50eXBlID0gJ2NoZWNrYm94JztcclxuICAgIHBhdGNoSW5wdXQuZGF0YXNldC5wYXRjaEZvciA9IG5vZGUuaWQ7XHJcbiAgICBwYXRjaElucHV0LmNoZWNrZWQgPSBzdGF0ZS5wYXRjaGVzLmhhcyhub2RlLmlkKTtcclxuICAgIHBhdGNoSW5wdXQuZGlzYWJsZWQgPSB0cnVlO1xyXG4gICAgY29uc3QgcGF0Y2hJY29uID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnc3BhbicpO1xyXG4gICAgcGF0Y2hJY29uLnRleHRDb250ZW50ID0gbm9kZS5wYXRjaENhbmRpZGF0ZVxyXG4gICAgICAgID8gbm9kZS5zbGljZU1vZGUgPT09ICduaW5lJyA/ICdGaWdtYSDkuZ3lrqsgwrcg5LyY5YWI5ZCv55SoJyA6IG5vZGUuc2xpY2VNb2RlID8gJ0ZpZ21hIOS4ieWuqyDCtyDkvJjlhYjlkK/nlKgnIDogJ0ZpZ21hIOS4iSAvIOS5neWuqyDCtyDkvJjlhYjlkK/nlKgnXHJcbiAgICAgICAgOiAn5YiH54mHIMK3IOmdnuWAmemAieiKgueCuSc7XHJcbiAgICBwYXRjaC5hcHBlbmQocGF0Y2hJbnB1dCwgcGF0Y2hJY29uKTtcclxuICAgIGNvbnRhaW5lci5hcHBlbmRDaGlsZChwYXRjaCk7XHJcbiAgICBjb25zdCBoaWRkZW5JZ25vcmVkID0gaGlkZGVuTGF5ZXJJZHMoc3RhdGUuZG9jdW1lbnQ/LnRyZWUgPz8gW10sIHN0YXRlLnNldHRpbmdzLmltcG9ydEhpZGRlbkxheWVycyAhPT0gZmFsc2UpLmhhcyhub2RlLmlkKTtcclxuICAgIGZvciAoY29uc3QgdGV4dCBvZiBbc2VsZWN0ZWRBY3Rpb24gPT09ICdnZW5lcmF0ZScgJiYgc2VsZWN0ZWRLaW5kID09PSAnY29tbW9uTGlzdCcgJiYgIWNvbW1vbkxpc3RQcmVmYWJGb3JVcmwoc3RhdGUuY29tbW9uTGlzdFByZWZhYnMuZ2V0KG5vZGUuaWQpKVxyXG4gICAgICAgID8gJ+ivt+mAieaLqeWFt+S9k+eahOWFrOWFsSBMaXN0IOmihOWItuS9k+WQjuWGjeWvvOWFpe+8m+mAieaLqeWJjeayv+eUqOWOn+iKgueCueetlueVpeOAgicgOiB1bmRlZmluZWQsXHJcbiAgICAgICAgaGlkZGVuSWdub3JlZCA/ICfpmpDol4/lm77lsYIgwrcg5pys5qyh5b+955Wl77yI5ZCr5YW25a2Q5qCR77yJ77yb5byA5ZCv4oCc5a+85YWl6ZqQ6JeP5Zu+5bGC4oCd5Y+v5oGi5aSN5Y6f562W55WlJyA6IHVuZGVmaW5lZCxcclxuICAgICAgICBzdW1tYXJ5LnN0cmF0ZWd5LCBgRmlnbWEg5Y6f5ZCN77yaJHtub2RlLm5hbWV9YCwgc3VtbWFyeS53YXJuaW5nXSkge1xyXG4gICAgICAgIGlmICghdGV4dCkgY29udGludWU7XHJcbiAgICAgICAgY29uc3QgcGFyYWdyYXBoID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgncCcpO1xyXG4gICAgICAgIHBhcmFncmFwaC50ZXh0Q29udGVudCA9IHRleHQ7XHJcbiAgICAgICAgaWYgKHRleHQgPT09IHN1bW1hcnkud2FybmluZykgcGFyYWdyYXBoLmNsYXNzTmFtZSA9ICdub2RlLXdhcm5pbmcnO1xyXG4gICAgICAgIG5vdGUuYXBwZW5kQ2hpbGQocGFyYWdyYXBoKTtcclxuICAgIH1cclxuICAgIGNvbnRhaW5lci5hcHBlbmRDaGlsZChub3RlKTtcclxufVxyXG5cclxuZnVuY3Rpb24gcmVuZGVyVHJlZShyZXNldFNjcm9sbCA9IGZhbHNlLCB1cGRhdGVJbnNwZWN0b3IgPSB0cnVlKTogdm9pZCB7XHJcbiAgICBjb25zdCB0cmVlID0gZWxlbWVudCgnI3RyZWUnKTtcclxuICAgIHJlcmVuZGVyUHJlc2VydmluZ1Njcm9sbCh0cmVlLCAoKSA9PiB7XHJcbiAgICAgICAgdHJlZS5yZXBsYWNlQ2hpbGRyZW4oKTtcclxuICAgICAgICBpZiAoIXN0YXRlLmRvY3VtZW50KSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGVtcHR5ID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnZGl2Jyk7XHJcbiAgICAgICAgICAgIGVtcHR5LmNsYXNzTmFtZSA9ICdlbXB0eS1zdGF0ZSc7XHJcbiAgICAgICAgICAgIGNvbnN0IGdseXBoID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnc3BhbicpO1xyXG4gICAgICAgICAgICBnbHlwaC5jbGFzc05hbWUgPSAnZW1wdHktZ2x5cGgnO1xyXG4gICAgICAgICAgICBnbHlwaC50ZXh0Q29udGVudCA9ICfihrMnO1xyXG4gICAgICAgICAgICBjb25zdCB0aXRsZSA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ3N0cm9uZycpO1xyXG4gICAgICAgICAgICB0aXRsZS50ZXh0Q29udGVudCA9ICfov5jmsqHmnInoioLngrknO1xyXG4gICAgICAgICAgICBjb25zdCBib2R5ID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgncCcpO1xyXG4gICAgICAgICAgICBib2R5LnRleHRDb250ZW50ID0gJ+ivu+WPliBGaWdtYSDpk77mjqXlkI7vvIzlj6/kuLrmr4/kuKroioLngrnpgInmi6nlr7zlhaXmlrnlvI/jgIInO1xyXG4gICAgICAgICAgICBlbXB0eS5hcHBlbmQoZ2x5cGgsIHRpdGxlLCBib2R5KTtcclxuICAgICAgICAgICAgdHJlZS5hcHBlbmRDaGlsZChlbXB0eSk7XHJcbiAgICAgICAgICAgIHJldHVybjtcclxuICAgICAgICB9XHJcbiAgICAgICAgY29tbW9uTGlzdFByZXZpZXcoKS50cmVlLmZvckVhY2goKG5vZGUpID0+IGFwcGVuZFRyZWVOb2RlKHRyZWUsIG5vZGUsIDApKTtcclxuICAgIH0sIHJlc2V0U2Nyb2xsKTtcclxuICAgIGlmICh1cGRhdGVJbnNwZWN0b3IpIHJlbmRlck5vZGVQcm9wZXJ0aWVzKCk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHVwZGF0ZVN1bW1hcnkoKTogdm9pZCB7XHJcbiAgICBpZiAoYmF0Y2hJdGVtcy5sZW5ndGgpIHsgcmVtZW1iZXJBY3RpdmVGcmFtZSgpOyByZW5kZXJCYXRjaCgpOyB9XHJcbiAgICBjb25zdCBub2RlcyA9IHN0YXRlLmRvY3VtZW50ID8gZmxhdHRlbihzdGF0ZS5kb2N1bWVudC50cmVlKSA6IFtdO1xyXG4gICAgY29uc3Qgc2VsZWN0ZWQgPSBub2Rlcy5maWx0ZXIoKG5vZGUpID0+IHN0YXRlLmFjdGlvbnMuZ2V0KG5vZGUuaWQpICE9PSAnaWdub3JlJyk7XHJcbiAgICBlbGVtZW50KCcjbm9kZS1jb3VudCcpLnRleHRDb250ZW50ID0gYCR7bm9kZXMubGVuZ3RofSDoioLngrlgO1xyXG4gICAgZWxlbWVudCgnI3NlbGVjdGlvbi1zdW1tYXJ5JykudGV4dENvbnRlbnQgPSBzdGF0ZS5kb2N1bWVudFxyXG4gICAgICAgID8gYCR7c2VsZWN0ZWQubGVuZ3RofSAvICR7bm9kZXMubGVuZ3RofSDkuKroioLngrnlsIblj4LkuI7lr7zlhaVgXHJcbiAgICAgICAgOiAn562J5b6F6K6+6K6h5pWw5o2uJztcclxuICAgIGVsZW1lbnQ8SFRNTEJ1dHRvbkVsZW1lbnQ+KCcjaW1wb3J0LWJ1dHRvbicpLmRpc2FibGVkID0gc3RhdGUuYnVzeVxyXG4gICAgICAgIHx8ICFzdGF0ZS5kb2N1bWVudFxyXG4gICAgICAgIHx8ICFzZWxlY3RlZC5sZW5ndGhcclxuICAgICAgICB8fCAhc3RhdGUucnVudGltZUNvbXBhdGlibGVcclxuICAgICAgICB8fCBCb29sZWFuKGNvbW1vbkxpc3RWYWxpZGF0aW9uRXJyb3IoKSk7XHJcbiAgICB3b3JrZmxvdz8ucmVuZGVyKCk7XHJcbn1cclxuXHJcbmFzeW5jIGZ1bmN0aW9uIHByZXZpZXcobm9kZTogVHJlZU5vZGVEdG8pOiBQcm9taXNlPHZvaWQ+IHtcclxuICAgIGlmIChzdGF0ZS5idXN5KSB7XHJcbiAgICAgICAgcmV0dXJuO1xyXG4gICAgfVxyXG4gICAgc3RhdGUuc2VsZWN0ZWRJZCA9IG5vZGUuaWQ7XHJcbiAgICBjb25zdCByZXZpc2lvbiA9ICsrcHJldmlld1JldmlzaW9uO1xyXG4gICAgY29uc3QgZnJhbWVJZCA9IGFjdGl2ZUJhdGNoSWQ7XHJcbiAgICByZW5kZXJUcmVlKCk7XHJcbiAgICB1cGRhdGVQcmV2aWV3TWV0YShub2RlKTtcclxuICAgIGNvbnN0IHN0YWdlID0gZWxlbWVudCgnI3ByZXZpZXctc3RhZ2UnKTtcclxuICAgIGNvbnN0IGltYWdlID0gZWxlbWVudDxIVE1MSW1hZ2VFbGVtZW50PignI3ByZXZpZXctaW1hZ2UnKTtcclxuICAgIHN0YWdlLmNsYXNzTGlzdC5yZW1vdmUoJ2hhcy1pbWFnZScsICdpcy1sb2FkaW5nJyk7XHJcbiAgICBpbWFnZS5yZW1vdmVBdHRyaWJ1dGUoJ3NyYycpO1xyXG4gICAgaWYgKHN0YXRlLmFjdGlvbnMuZ2V0KG5vZGUuaWQpID09PSAnZW1wdHknKSByZXR1cm47XHJcbiAgICBzdGFnZS5jbGFzc0xpc3QuYWRkKCdpcy1sb2FkaW5nJyk7XHJcbiAgICB0cnkge1xyXG4gICAgICAgIGNvbnN0IHByZWNlZGluZ1N5bmMgPSBiYXRjaFN5bmNUYXNrO1xyXG4gICAgICAgIGNvbnN0IHJlYWQgPSBwcmV2aWV3UmVhZFRhc2suY2F0Y2goKCkgPT4gdW5kZWZpbmVkKS50aGVuKGFzeW5jICgpID0+IHtcclxuICAgICAgICAgICAgYXdhaXQgcHJlY2VkaW5nU3luYztcclxuICAgICAgICAgICAgaWYgKHByZXZpZXdSZXZpc2lvbiAhPT0gcmV2aXNpb24gfHwgZnJhbWVJZCAhPT0gYWN0aXZlQmF0Y2hJZCkgcmV0dXJuIG51bGw7XHJcbiAgICAgICAgICAgIHJldHVybiByZXF1ZXN0PHsgdXJsOiBzdHJpbmcgfT4oJ2dldC1wcmV2aWV3Jywgbm9kZS5pZCk7XHJcbiAgICAgICAgfSk7XHJcbiAgICAgICAgcHJldmlld1JlYWRUYXNrID0gcmVhZC5jYXRjaCgoKSA9PiB1bmRlZmluZWQpO1xyXG4gICAgICAgIGNvbnN0IHJlc3VsdCA9IGF3YWl0IHJlYWQ7XHJcbiAgICAgICAgaWYgKCFyZXN1bHQpIHJldHVybjtcclxuICAgICAgICBpZiAoc3RhdGUuc2VsZWN0ZWRJZCAhPT0gbm9kZS5pZCB8fCBwcmV2aWV3UmV2aXNpb24gIT09IHJldmlzaW9uIHx8IGZyYW1lSWQgIT09IGFjdGl2ZUJhdGNoSWQpIHtcclxuICAgICAgICAgICAgcmV0dXJuO1xyXG4gICAgICAgIH1cclxuICAgICAgICBhd2FpdCBuZXcgUHJvbWlzZTx2b2lkPigocmVzb2x2ZSwgcmVqZWN0KSA9PiB7XHJcbiAgICAgICAgICAgIGltYWdlLm9ubG9hZCA9ICgpID0+IHJlc29sdmUoKTtcclxuICAgICAgICAgICAgaW1hZ2Uub25lcnJvciA9ICgpID0+IHJlamVjdChuZXcgRXJyb3IoJ+mihOiniOWbvueJh+WKoOi9veWksei0peOAgicpKTtcclxuICAgICAgICAgICAgaW1hZ2Uuc3JjID0gcmVzdWx0LnVybDtcclxuICAgICAgICB9KTtcclxuICAgICAgICBpZiAocHJldmlld1JldmlzaW9uID09PSByZXZpc2lvbikgc3RhZ2UuY2xhc3NMaXN0LmFkZCgnaGFzLWltYWdlJyk7XHJcbiAgICB9IGNhdGNoIChlcnJvcikge1xyXG4gICAgICAgIGlmIChwcmV2aWV3UmV2aXNpb24gPT09IHJldmlzaW9uKSBzaG93VG9hc3QoZXJyb3IgaW5zdGFuY2VvZiBFcnJvciA/IGVycm9yLm1lc3NhZ2UgOiAn6aKE6KeI5aSx6LSl44CCJywgdHJ1ZSk7XHJcbiAgICB9IGZpbmFsbHkge1xyXG4gICAgICAgIGlmIChwcmV2aWV3UmV2aXNpb24gPT09IHJldmlzaW9uKSBzdGFnZS5jbGFzc0xpc3QucmVtb3ZlKCdpcy1sb2FkaW5nJyk7XHJcbiAgICB9XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHJlbmRlckFmdGVyQWN0aW9uQ2hhbmdlKCk6IHZvaWQge1xyXG4gICAgY29uc3Qgbm9kZSA9IHN0YXRlLnNlbGVjdGVkSWQgJiYgZmluZE5vZGUoc3RhdGUuc2VsZWN0ZWRJZCk7XHJcbiAgICBpZiAobm9kZSAmJiBlbGVtZW50KCcjcHJldmlldy1zdGFnZScpLmNsYXNzTGlzdC5jb250YWlucygnaXMtZW1wdHktbm9kZScpICE9PSAoc3RhdGUuYWN0aW9ucy5nZXQobm9kZS5pZCkgPT09ICdlbXB0eScpKSB7XHJcbiAgICAgICAgdm9pZCBwcmV2aWV3KG5vZGUpO1xyXG4gICAgfSBlbHNlIHtcclxuICAgICAgICByZW5kZXJUcmVlKCk7XHJcbiAgICB9XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGFwcGx5UHJlc2V0KG5hbWU6IHN0cmluZyk6IHZvaWQge1xyXG4gICAgaWYgKCFzdGF0ZS5kb2N1bWVudCkge1xyXG4gICAgICAgIHJldHVybjtcclxuICAgIH1cclxuICAgIGNvbnN0IGFsbCA9IGZsYXR0ZW4oc3RhdGUuZG9jdW1lbnQudHJlZSk7XHJcbiAgICBpZiAobmFtZSA9PT0gJ3NtYXJ0Jykge1xyXG4gICAgICAgIHN0YXRlLmV4cGxpY2l0SWRzLmNsZWFyKCk7XHJcbiAgICAgICAgc3RhdGUucGF0Y2hlcyA9IGRlZmF1bHROaW5lU2xpY2VJZHMoc3RhdGUuZG9jdW1lbnQudHJlZSk7XHJcbiAgICAgICAgZm9yIChjb25zdCBub2RlIG9mIGFsbCkge1xyXG4gICAgICAgICAgICBjb25zdCBvcmlnaW5hbCA9IHN0YXRlLmRlZmF1bHRzLmdldChub2RlLmlkKSE7XHJcbiAgICAgICAgICAgIHN0YXRlLnByZWZlcnJlZEFjdGlvbnMuc2V0KG5vZGUuaWQsIG9yaWdpbmFsLmFjdGlvbik7XHJcbiAgICAgICAgICAgIHN0YXRlLmtpbmRzLnNldChub2RlLmlkLCBvcmlnaW5hbC5raW5kKTtcclxuICAgICAgICB9XHJcbiAgICB9IGVsc2UgaWYgKG5hbWUgPT09ICdlZGl0YWJsZScpIHtcclxuICAgICAgICBmb3IgKGNvbnN0IG5vZGUgb2YgYWxsKSB7XHJcbiAgICAgICAgICAgIHN0YXRlLnByZWZlcnJlZEFjdGlvbnMuc2V0KG5vZGUuaWQsIGlzVmVjdG9yTm9kZVR5cGUobm9kZS50eXBlKSA/ICdyZW5kZXInIDogJ2dlbmVyYXRlJyk7XHJcbiAgICAgICAgICAgIHN0YXRlLmV4cGxpY2l0SWRzLmFkZChub2RlLmlkKTtcclxuICAgICAgICB9XHJcbiAgICB9IGVsc2Uge1xyXG4gICAgICAgIGZvciAoY29uc3Qgbm9kZSBvZiBhbGwpIHtcclxuICAgICAgICAgICAgc3RhdGUucHJlZmVycmVkQWN0aW9ucy5zZXQobm9kZS5pZCwgbm9kZS5jaGlsZHJlbi5sZW5ndGhcclxuICAgICAgICAgICAgICAgID8gJ2dlbmVyYXRlJ1xyXG4gICAgICAgICAgICAgICAgOiAncmVuZGVyJyk7XHJcbiAgICAgICAgICAgIHN0YXRlLmV4cGxpY2l0SWRzLmFkZChub2RlLmlkKTtcclxuICAgICAgICB9XHJcbiAgICB9XHJcbiAgICByZWNvbmNpbGVBY3Rpb25zKCk7XHJcbiAgICByb290KCkucXVlcnlTZWxlY3RvckFsbDxIVE1MRWxlbWVudD4oJ1tkYXRhLXByZXNldF0nKS5mb3JFYWNoKChidXR0b24pID0+IHtcclxuICAgICAgICBidXR0b24uY2xhc3NMaXN0LnRvZ2dsZSgnYWN0aXZlJywgYnV0dG9uLmRhdGFzZXQucHJlc2V0ID09PSBuYW1lKTtcclxuICAgIH0pO1xyXG4gICAgcmVuZGVyQWZ0ZXJBY3Rpb25DaGFuZ2UoKTtcclxuICAgIHVwZGF0ZVN1bW1hcnkoKTtcclxuICAgIHBlcnNpc3ROb2RlT3ZlcnJpZGVzKCk7XHJcbn1cclxuXHJcbmFzeW5jIGZ1bmN0aW9uIGltcG9ydFRvU2NlbmUoKTogUHJvbWlzZTx2b2lkPiB7XHJcbiAgICBpZiAod29ya2Zsb3cgJiYgd29ya2Zsb3cuc3RlcCAhPT0gMykgcmV0dXJuO1xyXG4gICAgaWYgKCFzdGF0ZS5ydW50aW1lQ29tcGF0aWJsZSkge1xyXG4gICAgICAgIHNob3dUb2FzdCgn5omp5bGV5Li76L+b56iL5LuN5piv5pen54mI77yM6K+35L+d5a2Y6aG555uu5bm25a6M5pW06YeN5ZCvIENvY29zIENyZWF0b3LjgIInLCB0cnVlKTtcclxuICAgICAgICByZXR1cm47XHJcbiAgICB9XHJcbiAgICBpZiAoIXN0YXRlLmRvY3VtZW50IHx8IHN0YXRlLmJ1c3kpIHtcclxuICAgICAgICByZXR1cm47XHJcbiAgICB9XHJcbiAgICBjb25zdCBzZXR0aW5ncyA9IHJlYWRTZXR0aW5ncygpO1xyXG4gICAgaWYgKCFzZXR0aW5ncykge1xyXG4gICAgICAgIHdvcmtmbG93Py5mYWlsKCfor7fmo4Dmn6Xlr7zlhaXlgI3njofkuI7ovpPlh7rnm67lvZXvvIzkv67mraPlkI7lho3mrKHlr7zlhaXjgIInKTtcclxuICAgICAgICByZXR1cm47XHJcbiAgICB9XHJcbiAgICBzdGF0ZS5zZXR0aW5ncyA9IHNldHRpbmdzO1xyXG4gICAgcmVjb25jaWxlQmF0Y2hWaXNpYmlsaXR5KCk7XHJcbiAgICBjb25zdCB2YWxpZGF0aW9uRXJyb3IgPSBjb21tb25MaXN0VmFsaWRhdGlvbkVycm9yKCk7XHJcbiAgICBpZiAodmFsaWRhdGlvbkVycm9yKSB7IHdvcmtmbG93Py5mYWlsKHZhbGlkYXRpb25FcnJvcik7IHNob3dUb2FzdCh2YWxpZGF0aW9uRXJyb3IsIHRydWUpOyByZXR1cm47IH1cclxuICAgIGlmIChiYXRjaEl0ZW1zLmxlbmd0aCkge1xyXG4gICAgICAgIGF3YWl0IGltcG9ydEJhdGNoRnJhbWVzKHNldHRpbmdzKTtcclxuICAgICAgICByZXR1cm47XHJcbiAgICB9XHJcbiAgICBjb25zdCBvdmVycmlkZXMgPSBmbGF0dGVuKGNvbW1vbkxpc3RQcmV2aWV3KCkudHJlZSkubWFwKChub2RlKSA9PiBub2RlT3ZlcnJpZGUobm9kZSwgc3RhdGUsIHRydWUpKTtcclxuICAgIHdvcmtmbG93Py5iZWdpbignaW1wb3J0Jyk7XHJcbiAgICBzZXRCdXN5KHRydWUpO1xyXG4gICAgdXBkYXRlUHJvZ3Jlc3MoeyBwaGFzZTogJ2Fzc2V0cycsIHZhbHVlOiAwLCBtZXNzYWdlOiAn5q2j5Zyo5YeG5aSH5a+85YWl4oCmJyB9KTtcclxuICAgIHRyeSB7XHJcbiAgICAgICAgY29uc3QgcmVzdWx0ID0gYXdhaXQgcmVxdWVzdDxXb3JrZmxvd1Jlc3VsdD4oXHJcbiAgICAgICAgICAgICdpbXBvcnQtc2VsZWN0aW9uJyxcclxuICAgICAgICAgICAgeyBvdmVycmlkZXMsIHNldHRpbmdzIH0sXHJcbiAgICAgICAgKTtcclxuICAgICAgICBjb25zdCBmYWxsYmFja05vdGUgPSByZXN1bHQ/Lndhcm5pbmdzPy5sZW5ndGhcclxuICAgICAgICAgICAgPyBg77ybJHtyZXN1bHQud2FybmluZ3MubGVuZ3RofSDmnaHlr7zlhaUv5pS25bC+5o+Q56S677yI6K+m6KeB57uT5p6c5qOA5p+l77yJYFxyXG4gICAgICAgICAgICA6ICcnO1xyXG4gICAgICAgIHNob3dUb2FzdChyZXN1bHQ/LnByZWZhYlVybFxyXG4gICAgICAgICAgICA/IGDlr7zlhaXlrozmiJDvvIzlt7LliJvlu7rpooTliLbkvZPvvJoke3Jlc3VsdC5wcmVmYWJVcmx9JHtmYWxsYmFja05vdGV9YFxyXG4gICAgICAgICAgICA6IGDlr7zlhaXlrozmiJDvvIzlt7LlnKjlnLrmma/kuK3pgInkuK3moLnoioLngrkke2ZhbGxiYWNrTm90ZX3jgIJgKTtcclxuICAgICAgICB3b3JrZmxvdz8uY29tcGxldGUocmVzdWx0KTtcclxuICAgICAgICBjb25zdCByZXZpZXcgPSByZXN1bHQucmV2aWV3ID8/IHBlbmRpbmdJbXBvcnRSZXZpZXc7XHJcbiAgICAgICAgcGVuZGluZ0ltcG9ydFJldmlldyA9IG51bGw7XHJcbiAgICAgICAgaWYgKHJldmlldykgaW1wb3J0UmV2aWV3UGFuZWw/Lm9wZW4ocmV2aWV3KTtcclxuICAgIH0gY2F0Y2ggKGVycm9yKSB7XHJcbiAgICAgICAgY29uc3QgbWVzc2FnZSA9IGVycm9yTWVzc2FnZShlcnJvciwgJ+WvvOWFpeWksei0peOAgicpO1xyXG4gICAgICAgIHVwZGF0ZVByb2dyZXNzKHsgcGhhc2U6IHdvcmtmbG93Py5jYW5jZWxsZWQgPyAnY2FuY2VsbGVkJyA6ICdlcnJvcicsIHZhbHVlOiAwLCBtZXNzYWdlIH0pO1xyXG4gICAgICAgIHNob3dUb2FzdChtZXNzYWdlLCAhd29ya2Zsb3c/LmNhbmNlbGxlZCk7XHJcbiAgICB9IGZpbmFsbHkge1xyXG4gICAgICAgIHdvcmtmbG93Py5lbmQoKTtcclxuICAgICAgICBzZXRCdXN5KGZhbHNlKTtcclxuICAgICAgICB1cGRhdGVTdW1tYXJ5KCk7XHJcbiAgICB9XHJcbn1cclxuXHJcbmZ1bmN0aW9uIG1lcmdlQmF0Y2hJdGVtcyhpdGVtczogQmF0Y2hGcmFtZUl0ZW1bXSk6IHZvaWQge1xyXG4gICAgZm9yIChjb25zdCBpdGVtIG9mIGl0ZW1zKSB7XHJcbiAgICAgICAgY29uc3QgcHJldmlvdXMgPSBiYXRjaEl0ZW1zLmZpbmQoKGVudHJ5KSA9PiBlbnRyeS5pdGVtLmlkID09PSBpdGVtLmlkKTtcclxuICAgICAgICBpZiAocHJldmlvdXMpIHByZXZpb3VzLml0ZW0gPSB7IC4uLml0ZW0sIGVuYWJsZWQ6IHByZXZpb3VzLml0ZW0uZW5hYmxlZCB9O1xyXG4gICAgICAgIGVsc2UgYmF0Y2hJdGVtcy5wdXNoKHsgaXRlbSwgZWRpdG9yOiBpbml0aWFsRnJhbWVFZGl0b3IoaXRlbS5kb2N1bWVudCksIGNvbmZpZ3VyZWQ6IEJvb2xlYW4oaXRlbS5kb2N1bWVudC5ub2RlT3ZlcnJpZGVzPy5sZW5ndGgpIH0pO1xyXG4gICAgfVxyXG59XHJcblxyXG5hc3luYyBmdW5jdGlvbiByZWFkQmF0Y2hTb3VyY2UoKTogUHJvbWlzZTx2b2lkPiB7XHJcbiAgICBpZiAoc3RhdGUuYnVzeSkgcmV0dXJuO1xyXG4gICAgaWYgKHdvcmtmbG93ICYmICF3b3JrZmxvdy5jcmVkZW50aWFsc1JlYWR5KSB7IHdvcmtmbG93Lm9wZW5DcmVkZW50aWFscygpOyByZXR1cm47IH1cclxuICAgIGNvbnN0IHNvdXJjZSA9IGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyNzb3VyY2UtdXJsJykudmFsdWUudHJpbSgpO1xyXG4gICAgaWYgKCFzb3VyY2UpIHsgc2hvd1RvYXN0KCfor7fnspjotLQgRmlnbWEgU2VjdGlvbiDmiJYgRnJhbWUg6ZO+5o6l44CCJywgdHJ1ZSk7IHJldHVybjsgfVxyXG4gICAgcmVtZW1iZXJBY3RpdmVGcmFtZSgpO1xyXG4gICAgY29uc3Qgc2V0dGluZ3MgPSByZWFkU2V0dGluZ3MoZmFsc2UpOyBpZiAoc2V0dGluZ3MpIHN0YXRlLnNldHRpbmdzID0gc2V0dGluZ3M7XHJcbiAgICB3b3JrZmxvdz8uYmVnaW4oJ2ZldGNoJyk7IHNldEJ1c3kodHJ1ZSk7XHJcbiAgICB1cGRhdGVQcm9ncmVzcyh7IHBoYXNlOiAnZmV0Y2gnLCB2YWx1ZTogMC4wNSwgbWVzc2FnZTogJ+ato+WcqOivu+WPluW5tuivhuWIqyBGaWdtYSDnlYzpnaLigKYnIH0pO1xyXG4gICAgbGV0IGFjdGl2YXRlOiBzdHJpbmcgfCB1bmRlZmluZWQ7XHJcbiAgICB0cnkge1xyXG4gICAgICAgIGF3YWl0IHdhaXRGb3JCYXRjaExpc3RSZWFkeSgpO1xyXG4gICAgICAgIGNvbnN0IHJlc3VsdCA9IGF3YWl0IHJlcXVlc3Q8QmF0Y2hTb3VyY2VSZXN1bHQ+KCdyZXNvbHZlLWJhdGNoLXNvdXJjZScsIHNvdXJjZSk7XHJcbiAgICAgICAgaWYgKHJlc3VsdC5kb2N1bWVudCAmJiAhcmVzdWx0Lml0ZW1zLmxlbmd0aCkge1xyXG4gICAgICAgICAgICBiYXRjaEl0ZW1zID0gW107IGFjdGl2ZUJhdGNoSWQgPSB1bmRlZmluZWQ7IGJhdGNoUmVzdWx0ID0gdW5kZWZpbmVkOyBiYXRjaFByb2dyZXNzID0gdW5kZWZpbmVkO1xyXG4gICAgICAgICAgICBzeW5jQmF0Y2hJdGVtcygpO1xyXG4gICAgICAgICAgICBzdGF0ZS5mb250QXNzZXRzID0gcmVzdWx0LmRvY3VtZW50LmZvbnRBc3NldHMgPz8gc3RhdGUuZm9udEFzc2V0cztcclxuICAgICAgICAgICAgaW5pdGlhbGl6ZURvY3VtZW50KHJlc3VsdC5kb2N1bWVudCk7XHJcbiAgICAgICAgfSBlbHNlIHtcclxuICAgICAgICAgICAgbWVyZ2VCYXRjaEl0ZW1zKHJlc3VsdC5pdGVtcyk7XHJcbiAgICAgICAgICAgIGJhdGNoUmVzdWx0ID0gdW5kZWZpbmVkOyBiYXRjaFByb2dyZXNzID0gdW5kZWZpbmVkO1xyXG4gICAgICAgICAgICBzdGF0ZS5mb250QXNzZXRzID0gQXJyYXkuZnJvbShuZXcgTWFwKGJhdGNoSXRlbXMuZmxhdE1hcCgoeyBpdGVtIH0pID0+IGl0ZW0uZG9jdW1lbnQuZm9udEFzc2V0cyA/PyBbXSkubWFwKChmb250KSA9PiBbZm9udC51cmwsIGZvbnRdKSkudmFsdWVzKCkpO1xyXG4gICAgICAgICAgICBhY3RpdmF0ZSA9IHNlbGVjdGVkRnJhbWVzKCkuZmluZCgoeyBpdGVtIH0pID0+IGl0ZW0uaWQgPT09IGFjdGl2ZUJhdGNoSWQpPy5pdGVtLmlkID8/IHNlbGVjdGVkRnJhbWVzKClbMF0/Lml0ZW0uaWQgPz8gYmF0Y2hJdGVtc1swXT8uaXRlbS5pZDtcclxuICAgICAgICAgICAgYWN0aXZlQmF0Y2hJZCA9IHVuZGVmaW5lZDtcclxuICAgICAgICAgICAgc3luY0JhdGNoSXRlbXMoKTtcclxuICAgICAgICAgICAgZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PignI3NvdXJjZS11cmwnKS52YWx1ZSA9ICcnO1xyXG4gICAgICAgICAgICB3b3JrZmxvdz8uYmF0Y2hSZWFkeSgpO1xyXG4gICAgICAgICAgICBzaG93VG9hc3QoYOW3sua3u+WKoCAke3Jlc3VsdC5hZGRlZH0g5Liq55WM6Z2iJHtyZXN1bHQuZHVwbGljYXRlcyA/IGDvvIzot7Pov4cgJHtyZXN1bHQuZHVwbGljYXRlc30g5Liq6YeN5aSN6aG5YCA6ICcnfeOAgmApO1xyXG4gICAgICAgIH1cclxuICAgIH0gY2F0Y2ggKGVycm9yKSB7XHJcbiAgICAgICAgY29uc3QgbWVzc2FnZSA9IGVycm9yTWVzc2FnZShlcnJvciwgJ+ivu+WPluWksei0peOAgicpO1xyXG4gICAgICAgIGlmICghd29ya2Zsb3c/LmNhbmNlbGxlZCkgd29ya2Zsb3c/LmZhaWwobWVzc2FnZSk7XHJcbiAgICAgICAgc2hvd1RvYXN0KHdvcmtmbG93Py5jYW5jZWxsZWQgPyAn6K+75Y+W5bey5Y+W5raI77yM6YWN572u5bey5L+d55WZ44CCJyA6IG1lc3NhZ2UsICF3b3JrZmxvdz8uY2FuY2VsbGVkKTtcclxuICAgIH0gZmluYWxseSB7XHJcbiAgICAgICAgd29ya2Zsb3c/LmVuZCgpOyBzZXRCdXN5KGZhbHNlKTtcclxuICAgICAgICBpZiAoYWN0aXZhdGUpIGF3YWl0IGFjdGl2YXRlRnJhbWUoYWN0aXZhdGUpO1xyXG4gICAgICAgIHJlbmRlckJhdGNoKCk7IHVwZGF0ZVN1bW1hcnkoKTtcclxuICAgIH1cclxufVxyXG5cclxuZnVuY3Rpb24gb3ZlcnJpZGVzRm9yRnJhbWUoZW50cnk6IEZyYW1lRWRpdG9ySXRlbSk6IEltcG9ydE92ZXJyaWRlW10ge1xyXG4gICAgY29uc3QgZWRpdG9yID0gZW50cnkuZWRpdG9yID8/IGluaXRpYWxGcmFtZUVkaXRvcihlbnRyeS5pdGVtLmRvY3VtZW50KTtcclxuICAgIHJldHVybiBmbGF0dGVuKGNvbW1vbkxpc3RQcmV2aWV3KGVkaXRvcikudHJlZSkubWFwKChub2RlKSA9PiBub2RlT3ZlcnJpZGUobm9kZSwgZWRpdG9yLCB0cnVlKSk7XHJcbn1cclxuXHJcbmFzeW5jIGZ1bmN0aW9uIGltcG9ydEJhdGNoRnJhbWVzKHNldHRpbmdzOiBJbXBvcnRTZXR0aW5ncywgaWRzPzogU2V0PHN0cmluZz4pOiBQcm9taXNlPHZvaWQ+IHtcclxuICAgIGlmIChzdGF0ZS5idXN5IHx8IGJhdGNoSW1wb3J0UGVuZGluZykgcmV0dXJuO1xyXG4gICAgc3RhdGUuc2V0dGluZ3MgPSBzZXR0aW5ncztcclxuICAgIHJlY29uY2lsZUJhdGNoVmlzaWJpbGl0eSgpO1xyXG4gICAgcmVtZW1iZXJBY3RpdmVGcmFtZSgpO1xyXG4gICAgY29uc3QgZW50cmllcyA9IHNlbGVjdGVkRnJhbWVzKCkuZmlsdGVyKCh7IGl0ZW0gfSkgPT4gIWlkcyB8fCBpZHMuaGFzKGl0ZW0uaWQpKTtcclxuICAgIGlmICghZW50cmllcy5sZW5ndGgpIHsgc2hvd1RvYXN0KCfor7flhYjli77pgInopoHlr7zlhaXnmoTnlYzpnaLjgIInLCB0cnVlKTsgcmV0dXJuOyB9XHJcbiAgICBjb25zdCBpbmNvbXBsZXRlID0gZW50cmllcy5maW5kKChlbnRyeSkgPT4gbWlzc2luZ0NvbW1vbkxpc3QoZW50cnkuZWRpdG9yID8/IGluaXRpYWxGcmFtZUVkaXRvcihlbnRyeS5pdGVtLmRvY3VtZW50KSkpO1xyXG4gICAgaWYgKGluY29tcGxldGUpIHsgd29ya2Zsb3c/LmZhaWwoJ+ivt+WFiOS4uuW3sumAieaLqeeahOWFrOWFsSBMaXN0IOexu+Wei+aMh+WumuWFt+S9k+mihOWItuS9k+OAgicpOyByZXR1cm47IH1cclxuICAgIGlmIChiYXRjaENvbmZsaWN0cygpLnNpemUpIHsgd29ya2Zsb3c/LmZhaWwoJ+WtmOWcqOmHjeWkjeeahCBQcmVmYWIg5paH5Lu25ZCN77yM6K+35YWI5Zyo5riF5Y2V5Lit5pS55ZCN44CCJyk7IHJldHVybjsgfVxyXG4gICAgYmF0Y2hJbXBvcnRQZW5kaW5nID0gdHJ1ZTsgYmF0Y2hQcm9ncmVzcyA9IHVuZGVmaW5lZDsgYmF0Y2hTdG9wUmVxdWVzdGVkID0gZmFsc2U7XHJcbiAgICBjb25zdCBwcmV2aW91cyA9IGJhdGNoUmVzdWx0O1xyXG4gICAgd29ya2Zsb3c/LmJlZ2luKCdpbXBvcnQnKTsgc2V0QnVzeSh0cnVlKTsgcmVuZGVyQmF0Y2goKTtcclxuICAgIHVwZGF0ZVByb2dyZXNzKHsgcGhhc2U6ICdhc3NldHMnLCB2YWx1ZTogMCwgbWVzc2FnZTogYOWHhuWkh+WvvOWFpSAke2VudHJpZXMubGVuZ3RofSDkuKrnlYzpnaLigKZgIH0pO1xyXG4gICAgdHJ5IHtcclxuICAgICAgICBhd2FpdCB3YWl0Rm9yQmF0Y2hMaXN0UmVhZHkoKTtcclxuICAgICAgICBhd2FpdCBub2RlT3ZlcnJpZGVTYXZlVGFzaztcclxuICAgICAgICBpZiAoYmF0Y2hTdG9wUmVxdWVzdGVkKSB7XHJcbiAgICAgICAgICAgIGNvbXBsZXRlQmF0Y2hQcmVzZW50YXRpb24oeyBpZDogJ3N0b3BwZWQtYmVmb3JlLXN0YXJ0Jywgc3RvcHBlZDogdHJ1ZSwgY29tcGxldGVkOiAwLCB0b3RhbDogZW50cmllcy5sZW5ndGgsXHJcbiAgICAgICAgICAgICAgICBpdGVtczogZW50cmllcy5tYXAoKHsgaXRlbSB9KSA9PiAoeyBpZDogaXRlbS5pZCwgbmFtZTogaXRlbS5uYW1lLCBzb3VyY2VVcmw6IGl0ZW0uc291cmNlVXJsLCBzdGF0dXM6ICdwZW5kaW5nJyB9KSkgfSk7XHJcbiAgICAgICAgICAgIHJldHVybjtcclxuICAgICAgICB9XHJcbiAgICAgICAgY29uc3QgcmVzdWx0ID0gYXdhaXQgcmVxdWVzdDxCYXRjaEltcG9ydFJlc3VsdD4oJ2ltcG9ydC1iYXRjaCcsIHtcclxuICAgICAgICAgICAgaXRlbXM6IGVudHJpZXMubWFwKChlbnRyeSkgPT4gKHsgaWQ6IGVudHJ5Lml0ZW0uaWQsIG92ZXJyaWRlczogb3ZlcnJpZGVzRm9yRnJhbWUoZW50cnkpIH0pKSwgc2V0dGluZ3MsXHJcbiAgICAgICAgICAgIGZhaWx1cmVQb2xpY3k6ICdjb250aW51ZScsIHByZXNlcnZlUmVzdWx0czogQm9vbGVhbihpZHMpLFxyXG4gICAgICAgIH0pO1xyXG4gICAgICAgIGNvbnN0IG1lcmdlZCA9IGlkcyAmJiBwcmV2aW91cyA/IHByZXZpb3VzLml0ZW1zLm1hcCgoaXRlbSkgPT4gcmVzdWx0Lml0ZW1zLmZpbmQoKG5leHQpID0+IG5leHQuaWQgPT09IGl0ZW0uaWQpID8/IGl0ZW0pIDogcmVzdWx0Lml0ZW1zO1xyXG4gICAgICAgIGJhdGNoUmVzdWx0ID0geyAuLi5yZXN1bHQsIGl0ZW1zOiBtZXJnZWQsIHRvdGFsOiBtZXJnZWQubGVuZ3RoLCBjb21wbGV0ZWQ6IG1lcmdlZC5maWx0ZXIoKGl0ZW0pID0+IGl0ZW0uc3RhdHVzID09PSAnc3VjY2VzcycgfHwgaXRlbS5zdGF0dXMgPT09ICdmYWlsZWQnKS5sZW5ndGggfTtcclxuICAgICAgICBiYXRjaFByb2dyZXNzID0gdW5kZWZpbmVkOyBwZW5kaW5nSW1wb3J0UmV2aWV3ID0gbnVsbDtcclxuICAgICAgICBjb25zdCBjcmVhdGVkID0gbWVyZ2VkLnJlZHVjZSgoc3VtLCBpdGVtKSA9PiBzdW0gKyAoaXRlbS5jcmVhdGVkID8/IDApLCAwKTtcclxuICAgICAgICBjb25zdCB1cGRhdGVkID0gbWVyZ2VkLnJlZHVjZSgoc3VtLCBpdGVtKSA9PiBzdW0gKyAoaXRlbS51cGRhdGVkID8/IDApLCAwKTtcclxuICAgICAgICB3b3JrZmxvdz8uY29tcGxldGUoeyBjcmVhdGVkLCB1cGRhdGVkLCB3YXJuaW5nczogbWVyZ2VkLmZsYXRNYXAoKGl0ZW0pID0+IGl0ZW0ud2FybmluZ3MgPz8gW10pIH0pO1xyXG4gICAgICAgIHNob3dUb2FzdChg5pys5om55a6M5oiQ77ya5oiQ5YqfICR7bWVyZ2VkLmZpbHRlcigoaXRlbSkgPT4gaXRlbS5zdGF0dXMgPT09ICdzdWNjZXNzJykubGVuZ3RofSDpobnvvIzlpLHotKUgJHttZXJnZWQuZmlsdGVyKChpdGVtKSA9PiBpdGVtLnN0YXR1cyA9PT0gJ2ZhaWxlZCcpLmxlbmd0aH0g6aG544CCYCk7XHJcbiAgICB9IGNhdGNoIChlcnJvcikge1xyXG4gICAgICAgIGNvbnN0IG1lc3NhZ2UgPSBlcnJvck1lc3NhZ2UoZXJyb3IsICfmibnph4/lr7zlhaXlpLHotKXjgIInKTtcclxuICAgICAgICB3b3JrZmxvdz8uZmFpbChtZXNzYWdlKTsgc2hvd1RvYXN0KG1lc3NhZ2UsIHRydWUpO1xyXG4gICAgfSBmaW5hbGx5IHtcclxuICAgICAgICBiYXRjaEltcG9ydFBlbmRpbmcgPSBmYWxzZTsgd29ya2Zsb3c/LmVuZCgpOyBzZXRCdXN5KGZhbHNlKTsgcmVuZGVyQmF0Y2goKTsgdXBkYXRlU3VtbWFyeSgpO1xyXG4gICAgfVxyXG59XHJcblxyXG5hc3luYyBmdW5jdGlvbiByZXRyeUJhdGNoKHN0YXR1czogJ2ZhaWxlZCcgfCAncGVuZGluZycpOiBQcm9taXNlPHZvaWQ+IHtcclxuICAgIGlmIChzdGF0ZS5idXN5IHx8ICFiYXRjaFJlc3VsdCkgcmV0dXJuO1xyXG4gICAgY29uc3Qgc2V0dGluZ3MgPSByZWFkU2V0dGluZ3MoKTsgaWYgKCFzZXR0aW5ncykgcmV0dXJuO1xyXG4gICAgY29uc3QgaWRzID0gbmV3IFNldChiYXRjaFJlc3VsdC5pdGVtcy5maWx0ZXIoKGl0ZW0pID0+IGl0ZW0uc3RhdHVzID09PSBzdGF0dXMpLm1hcCgoaXRlbSkgPT4gaXRlbS5pZCkpO1xyXG4gICAgYXdhaXQgaW1wb3J0QmF0Y2hGcmFtZXMoc2V0dGluZ3MsIGlkcyk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGNvbXBsZXRlQmF0Y2hQcmVzZW50YXRpb24ocmVzdWx0OiBCYXRjaEltcG9ydFJlc3VsdCk6IHZvaWQge1xyXG4gICAgYmF0Y2hSZXN1bHQgPSByZXN1bHQ7IGJhdGNoUHJvZ3Jlc3MgPSB1bmRlZmluZWQ7XHJcbiAgICB3b3JrZmxvdz8uY29tcGxldGUoe1xyXG4gICAgICAgIGNyZWF0ZWQ6IHJlc3VsdC5pdGVtcy5yZWR1Y2UoKHN1bSwgaXRlbSkgPT4gc3VtICsgKGl0ZW0uY3JlYXRlZCA/PyAwKSwgMCksXHJcbiAgICAgICAgdXBkYXRlZDogcmVzdWx0Lml0ZW1zLnJlZHVjZSgoc3VtLCBpdGVtKSA9PiBzdW0gKyAoaXRlbS51cGRhdGVkID8/IDApLCAwKSxcclxuICAgICAgICB3YXJuaW5nczogcmVzdWx0Lml0ZW1zLmZsYXRNYXAoKGl0ZW0pID0+IGl0ZW0ud2FybmluZ3MgPz8gW10pLFxyXG4gICAgfSk7XHJcbiAgICByZW5kZXJCYXRjaCgpO1xyXG59XHJcblxyXG5mdW5jdGlvbiB3YXRjaFJlc3RvcmVkQmF0Y2goKTogdm9pZCB7XHJcbiAgICBiYXRjaFJlY292ZXJ5VGltZXIgPSBzZXRUaW1lb3V0KGFzeW5jICgpID0+IHtcclxuICAgICAgICBpZiAoIXBhbmVsSG9zdCkgcmV0dXJuO1xyXG4gICAgICAgIHRyeSB7XHJcbiAgICAgICAgICAgIGNvbnN0IHJlY292ZXJlZCA9IGF3YWl0IHJlcXVlc3Q8QmF0Y2hTdGF0ZT4oJ2dldC1iYXRjaC1zdGF0ZScpO1xyXG4gICAgICAgICAgICBpZiAocmVjb3ZlcmVkLnJ1bm5pbmcpIHtcclxuICAgICAgICAgICAgICAgIGJhdGNoUHJvZ3Jlc3MgPSByZWNvdmVyZWQucnVubmluZzsgcmVuZGVyQmF0Y2hSZXN1bHRzKCk7IHdhdGNoUmVzdG9yZWRCYXRjaCgpOyByZXR1cm47XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgd29ya2Zsb3c/LmVuZCgpOyBzZXRCdXN5KGZhbHNlKTtcclxuICAgICAgICAgICAgaWYgKHJlY292ZXJlZC5sYXN0UmVzdWx0KSBjb21wbGV0ZUJhdGNoUHJlc2VudGF0aW9uKHJlY292ZXJlZC5sYXN0UmVzdWx0KTtcclxuICAgICAgICAgICAgZWxzZSB3b3JrZmxvdz8uZmFpbCgn5ZCO5Y+w5om56YeP5Lu75Yqh5bey57uP57uT5p2f77yM6K+35qOA5p+lIENvY29zIOS4reeahOWvvOWFpee7k+aenOOAgicpO1xyXG4gICAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XHJcbiAgICAgICAgICAgIHdvcmtmbG93Py5lbmQoKTsgc2V0QnVzeShmYWxzZSk7IHdvcmtmbG93Py5mYWlsKGVycm9yTWVzc2FnZShlcnJvciwgJ+ivu+WPluWQjuWPsOaJuemHj+S7u+WKoeWksei0peOAgicpKTtcclxuICAgICAgICB9XHJcbiAgICB9LCA4MDApO1xyXG59XHJcblxyXG5hc3luYyBmdW5jdGlvbiBvcGVuSW1wb3J0UmV2aWV3KHRhYjogJ2Fzc2V0cycgfCAnbm9kZXMnIHwgJ3NvdXJjZScgPSAnYXNzZXRzJyk6IFByb21pc2U8dm9pZD4ge1xyXG4gICAgaWYgKHN0YXRlLmJ1c3kpIHJldHVybjtcclxuICAgIHRyeSB7XHJcbiAgICAgICAgY29uc3QgcmV2aWV3ID0gYXdhaXQgcmVxdWVzdDxJbXBvcnRSZXZpZXcgfCBudWxsPignZ2V0LWltcG9ydC1yZXZpZXcnKTtcclxuICAgICAgICBpZiAocmV2aWV3KSB7XHJcbiAgICAgICAgICAgIGltcG9ydFJldmlld1BhbmVsPy5vcGVuKHJldmlldyk7XHJcbiAgICAgICAgICAgIGNvbnN0IGluZGV4ID0gWydhc3NldHMnLCAnbm9kZXMnLCAnc291cmNlJ10uaW5kZXhPZih0YWIpO1xyXG4gICAgICAgICAgICBpZiAoaW5kZXggPiAwKSBlbGVtZW50KCcjaW1wb3J0LXJldmlldy1kaWFsb2cnKS5xdWVyeVNlbGVjdG9yQWxsPEhUTUxCdXR0b25FbGVtZW50PignLnJldmlldy10YWJzIGJ1dHRvbicpW2luZGV4XT8uY2xpY2soKTtcclxuICAgICAgICB9IGVsc2Ugc2hvd1RvYXN0KCfmnKzmrKHmj5Lku7bkvJror53lsJrml6Dlr7zlhaXmo4Dmn6Xnu5PmnpzvvIzor7flhYjlrozmiJDkuIDmrKHlr7zlhaXjgIInKTtcclxuICAgIH0gY2F0Y2ggKGVycm9yKSB7IHNob3dUb2FzdChlcnJvck1lc3NhZ2UoZXJyb3IsICfor7vlj5bmo4Dmn6Xnu5PmnpzlpLHotKXjgIInKSwgdHJ1ZSk7IH1cclxufVxyXG5cclxuZnVuY3Rpb24gYmluZEV2ZW50cygpOiB2b2lkIHtcclxuICAgIGVsZW1lbnQoJyNvcGVuLWltcG9ydC1yZXZpZXcnKS5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsICgpID0+IHsgdm9pZCBvcGVuSW1wb3J0UmV2aWV3KCk7IH0pO1xyXG4gICAgZWxlbWVudCgnI3NhdmUtdG9rZW4nKS5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsIGFzeW5jICgpID0+IHtcclxuICAgICAgICBjb25zdCBpbnB1dCA9IGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyN0b2tlbi1pbnB1dCcpO1xyXG4gICAgICAgIGlmICghaW5wdXQudmFsdWUudHJpbSgpKSB7XHJcbiAgICAgICAgICAgIHNob3dUb2FzdCgn6K+36L6T5YWlIEZpZ21hIFRva2Vu44CCJywgdHJ1ZSk7XHJcbiAgICAgICAgICAgIHJldHVybjtcclxuICAgICAgICB9XHJcbiAgICAgICAgbGV0IHNhdmVkID0gZmFsc2U7XHJcbiAgICAgICAgc2V0QnVzeSh0cnVlKTtcclxuICAgICAgICB0cnkge1xyXG4gICAgICAgICAgICBjb25zdCB2YXVsdCA9IGF3YWl0IHJlcXVlc3Q8YW55Pignc2V0LXRva2VuJywgaW5wdXQudmFsdWUpO1xyXG4gICAgICAgICAgICBpbnB1dC52YWx1ZSA9ICcnO1xyXG4gICAgICAgICAgICBzZXRDb25uZWN0aW9uKHZhdWx0KTtcclxuICAgICAgICAgICAgc2F2ZWQgPSB0cnVlO1xyXG4gICAgICAgICAgICBzaG93VG9hc3QodmF1bHQucGVyc2lzdGVudCA/ICdUb2tlbiDlt7LnlLHns7vnu5/liqDlr4bkv53lrZjjgIInIDogJ1Rva2VuIOW3suS/neWtmOWIsOacrOasoeS8muivneOAgicpO1xyXG4gICAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XHJcbiAgICAgICAgICAgIHNob3dUb2FzdChlcnJvciBpbnN0YW5jZW9mIEVycm9yID8gZXJyb3IubWVzc2FnZSA6ICfkv53lrZjlpLHotKXjgIInLCB0cnVlKTtcclxuICAgICAgICB9IGZpbmFsbHkge1xyXG4gICAgICAgICAgICBzZXRCdXN5KGZhbHNlKTtcclxuICAgICAgICAgICAgaWYgKHNhdmVkKSB3b3JrZmxvdz8uY2xvc2VDcmVkZW50aWFscygpO1xyXG4gICAgICAgIH1cclxuICAgIH0pO1xyXG5cclxuICAgIGVsZW1lbnQoJyN2ZXJpZnktdG9rZW4nKS5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsIGFzeW5jICgpID0+IHtcclxuICAgICAgICBzZXRCdXN5KHRydWUpO1xyXG4gICAgICAgIHRyeSB7XHJcbiAgICAgICAgICAgIGNvbnN0IHJlc3VsdCA9IGF3YWl0IHJlcXVlc3Q8eyBoYW5kbGU6IHN0cmluZyB9PigndmVyaWZ5LXRva2VuJyk7XHJcbiAgICAgICAgICAgIHNob3dUb2FzdChg6L+e5o6l5oiQ5YqfIMK3ICR7cmVzdWx0LmhhbmRsZX1gKTtcclxuICAgICAgICB9IGNhdGNoIChlcnJvcikge1xyXG4gICAgICAgICAgICBzaG93VG9hc3QoZXJyb3IgaW5zdGFuY2VvZiBFcnJvciA/IGVycm9yLm1lc3NhZ2UgOiAn6L+e5o6l5aSx6LSl44CCJywgdHJ1ZSk7XHJcbiAgICAgICAgfSBmaW5hbGx5IHtcclxuICAgICAgICAgICAgc2V0QnVzeShmYWxzZSk7XHJcbiAgICAgICAgfVxyXG4gICAgfSk7XHJcblxyXG4gICAgZWxlbWVudCgnI2NsZWFyLXRva2VuJykuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCBhc3luYyAoKSA9PiB7XHJcbiAgICAgICAgY29uc3QgdmF1bHQgPSBhd2FpdCByZXF1ZXN0PGFueT4oJ2NsZWFyLXRva2VuJyk7XHJcbiAgICAgICAgc2V0Q29ubmVjdGlvbih2YXVsdCk7XHJcbiAgICAgICAgc2hvd1RvYXN0KCflt7LmuIXpmaTkv53lrZjnmoQgRmlnbWEg5Yet5o2u44CCJyk7XHJcbiAgICB9KTtcclxuXHJcbiAgICBlbGVtZW50KCcjcm91bmR0cmlwLWRldGVjdCcpLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgYXN5bmMgKCkgPT4ge1xyXG4gICAgICAgIGNvbnN0IHNvdXJjZSA9IHJvdW5kdHJpcFNvdXJjZSgpO1xyXG4gICAgICAgIGlmICghc291cmNlKSByZXR1cm47XHJcbiAgICAgICAgcmVzZXRSb3VuZHRyaXBUb2tlbnMoKTtcclxuICAgICAgICBzZXRCdXN5KHRydWUpO1xyXG4gICAgICAgIHRyeSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGRldGVjdGVkID0gYXdhaXQgcmVxdWVzdDxSb3VuZHRyaXBEZXRlY3REdG8+KCdyb3VuZHRyaXAtZGV0ZWN0Jywgc291cmNlKTtcclxuICAgICAgICAgICAgY29uc3Qgc2VsZWN0ID0gZWxlbWVudDxIVE1MU2VsZWN0RWxlbWVudD4oJyNyb3VuZHRyaXAtcm9vdCcpO1xyXG4gICAgICAgICAgICBzZWxlY3QucmVwbGFjZUNoaWxkcmVuKCk7XHJcbiAgICAgICAgICAgIGZvciAoY29uc3Qgcm9vdCBvZiBkZXRlY3RlZC5tYW5hZ2VkUm9vdHMpIHtcclxuICAgICAgICAgICAgICAgIGNvbnN0IG9wdGlvbiA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ29wdGlvbicpO1xyXG4gICAgICAgICAgICAgICAgb3B0aW9uLnZhbHVlID0gcm9vdC5ub2RlSWQ7XHJcbiAgICAgICAgICAgICAgICBvcHRpb24udGV4dENvbnRlbnQgPSByb290LmVycm9yXHJcbiAgICAgICAgICAgICAgICAgICAgPyBgJHtyb290Lm5hbWV9IMK3IOWNj+iuruaNn+Wdj2BcclxuICAgICAgICAgICAgICAgICAgICA6IGAke3Jvb3QubmFtZX0gwrcgJHtyb290LnByZWZhYlV1aWQgPz8gJ+acquefpSBQcmVmYWInfWA7XHJcbiAgICAgICAgICAgICAgICBvcHRpb24uZGlzYWJsZWQgPSBCb29sZWFuKHJvb3QuZXJyb3IpO1xyXG4gICAgICAgICAgICAgICAgc2VsZWN0LmFwcGVuZChvcHRpb24pO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIHNlbGVjdC52YWx1ZSA9IGRldGVjdGVkLnNlbGVjdGVkUm9vdElkXHJcbiAgICAgICAgICAgICAgICA/PyBkZXRlY3RlZC5tYW5hZ2VkUm9vdHMuZmluZCgocm9vdCkgPT4gIXJvb3QuZXJyb3IpPy5ub2RlSWRcclxuICAgICAgICAgICAgICAgID8/ICcnO1xyXG4gICAgICAgICAgICBzZWxlY3QuZGlzYWJsZWQgPSBkZXRlY3RlZC5tYW5hZ2VkUm9vdHMubGVuZ3RoID09PSAwO1xyXG4gICAgICAgICAgICBlbGVtZW50KCcjcm91bmR0cmlwLXN1bW1hcnknKS50ZXh0Q29udGVudCA9IGRldGVjdGVkLm1hbmFnZWRSb290cy5sZW5ndGhcclxuICAgICAgICAgICAgICAgID8gYOajgOa1i+WIsCAke2RldGVjdGVkLm1hbmFnZWRSb290cy5sZW5ndGh9IOS4qiBtYW5hZ2VkIHJvb3QgwrcgRmlnbWEgJHtkZXRlY3RlZC5maWdtYVZlcnNpb25944CC6YCJ5oup55uu5qCH5ZCO55Sf5oiQ5Y+q6K+76aKE6KeI44CCYFxyXG4gICAgICAgICAgICAgICAgOiAn5pyq5qOA5rWL5YiwIG1hbmFnZWQgcm9vdOOAgic7XHJcbiAgICAgICAgfSBjYXRjaCAoZXJyb3IpIHtcclxuICAgICAgICAgICAgc2hvd1RvYXN0KGVycm9yTWVzc2FnZShlcnJvciwgJ1JvdW5kLXRyaXAg5qOA5rWL5aSx6LSl44CCJyksIHRydWUpO1xyXG4gICAgICAgIH0gZmluYWxseSB7XHJcbiAgICAgICAgICAgIHNldEJ1c3koZmFsc2UpO1xyXG4gICAgICAgIH1cclxuICAgIH0pO1xyXG5cclxuICAgIGVsZW1lbnQoJyNyb3VuZHRyaXAtcm9vdCcpLmFkZEV2ZW50TGlzdGVuZXIoJ2NoYW5nZScsICgpID0+IHtcclxuICAgICAgICByZXNldFJvdW5kdHJpcFRva2VucygpO1xyXG4gICAgICAgIGVsZW1lbnQ8SFRNTEJ1dHRvbkVsZW1lbnQ+KCcjcm91bmR0cmlwLXByZXZpZXcnKS5kaXNhYmxlZCA9XHJcbiAgICAgICAgICAgIGVsZW1lbnQ8SFRNTFNlbGVjdEVsZW1lbnQ+KCcjcm91bmR0cmlwLXJvb3QnKS52YWx1ZSA9PT0gJyc7XHJcbiAgICB9KTtcclxuXHJcbiAgICBlbGVtZW50KCcjcm91bmR0cmlwLXByZXZpZXcnKS5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsIGFzeW5jICgpID0+IHtcclxuICAgICAgICBjb25zdCBzb3VyY2UgPSByb3VuZHRyaXBTb3VyY2UoKTtcclxuICAgICAgICBjb25zdCByb290SWQgPSBlbGVtZW50PEhUTUxTZWxlY3RFbGVtZW50PignI3JvdW5kdHJpcC1yb290JykudmFsdWU7XHJcbiAgICAgICAgaWYgKCFzb3VyY2UgfHwgIXJvb3RJZCkgcmV0dXJuO1xyXG4gICAgICAgIHJlc2V0Um91bmR0cmlwVG9rZW5zKCk7XHJcbiAgICAgICAgc2V0QnVzeSh0cnVlKTtcclxuICAgICAgICB0cnkge1xyXG4gICAgICAgICAgICByZW5kZXJSb3VuZHRyaXBQcmV2aWV3KGF3YWl0IHJlcXVlc3Q8Um91bmR0cmlwUHJldmlld0R0bz4oJ3JvdW5kdHJpcC1wcmV2aWV3Jywgc291cmNlLCByb290SWQpKTtcclxuICAgICAgICB9IGNhdGNoIChlcnJvcikge1xyXG4gICAgICAgICAgICBzaG93VG9hc3QoZXJyb3JNZXNzYWdlKGVycm9yLCAnUm91bmQtdHJpcCDpooTop4jlpLHotKXjgIInKSwgdHJ1ZSk7XHJcbiAgICAgICAgfSBmaW5hbGx5IHtcclxuICAgICAgICAgICAgc2V0QnVzeShmYWxzZSk7XHJcbiAgICAgICAgfVxyXG4gICAgfSk7XHJcblxyXG4gICAgZWxlbWVudCgnI3JvdW5kdHJpcC1wYWlyJykuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCBhc3luYyAoKSA9PiB7XHJcbiAgICAgICAgaWYgKCFyb3VuZHRyaXBQYWlyVG9rZW4pIHJldHVybjtcclxuICAgICAgICBjb25zdCB0b2tlbiA9IHJvdW5kdHJpcFBhaXJUb2tlbjtcclxuICAgICAgICByZXNldFJvdW5kdHJpcFRva2VucygpO1xyXG4gICAgICAgIHNldEJ1c3kodHJ1ZSk7XHJcbiAgICAgICAgdHJ5IHtcclxuICAgICAgICAgICAgY29uc3QgcGFpcmVkID0gYXdhaXQgcmVxdWVzdDx7IGdlbmVyYXRpb246IG51bWJlcjsgYmFzZWxpbmVIYXNoOiBzdHJpbmcgfT4oJ3JvdW5kdHJpcC1wYWlyJywgdG9rZW4pO1xyXG4gICAgICAgICAgICBlbGVtZW50KCcjcm91bmR0cmlwLXN1bW1hcnknKS50ZXh0Q29udGVudCA9IGDphY3lr7nlrozmiJAgwrcgTGVkZ2VyIGdlbmVyYXRpb24gJHtwYWlyZWQuZ2VuZXJhdGlvbn1cXG5CYXNlbGluZSAke3BhaXJlZC5iYXNlbGluZUhhc2h9XFxu6K+36YeN5paw55Sf5oiQ5Y+Y5pu06aKE6KeI44CCYDtcclxuICAgICAgICAgICAgc2hvd1RvYXN0KCdTdXJmYWNlIOW3sumFjeWvue+8m+acquS/ruaUuSBQcmVmYWLjgIInKTtcclxuICAgICAgICB9IGNhdGNoIChlcnJvcikge1xyXG4gICAgICAgICAgICBzaG93VG9hc3QoZXJyb3JNZXNzYWdlKGVycm9yLCAnUm91bmQtdHJpcCBQYWlyIOWksei0peOAgicpLCB0cnVlKTtcclxuICAgICAgICB9IGZpbmFsbHkge1xyXG4gICAgICAgICAgICBzZXRCdXN5KGZhbHNlKTtcclxuICAgICAgICB9XHJcbiAgICB9KTtcclxuXHJcbiAgICBlbGVtZW50KCcjcm91bmR0cmlwLWFwcGx5JykuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCBhc3luYyAoKSA9PiB7XHJcbiAgICAgICAgaWYgKCFyb3VuZHRyaXBQcmV2aWV3VG9rZW4pIHJldHVybjtcclxuICAgICAgICBjb25zdCB0b2tlbiA9IHJvdW5kdHJpcFByZXZpZXdUb2tlbjtcclxuICAgICAgICByZXNldFJvdW5kdHJpcFRva2VucygpO1xyXG4gICAgICAgIHNldEJ1c3kodHJ1ZSk7XHJcbiAgICAgICAgdHJ5IHtcclxuICAgICAgICAgICAgY29uc3QgcmVjZWlwdCA9IGF3YWl0IHJlcXVlc3Q8eyB0eG5JZDogc3RyaW5nOyBwcmVmYWJQb3N0aW1hZ2VIYXNoOiBzdHJpbmcgfT4oJ3JvdW5kdHJpcC1hcHBseScsIHRva2VuKTtcclxuICAgICAgICAgICAgZWxlbWVudCgnI3JvdW5kdHJpcC1zdW1tYXJ5JykudGV4dENvbnRlbnQgPSBg5LqL5Yqh5bey5o+Q5LqkIMK3ICR7cmVjZWlwdC50eG5JZH1cXG5Qb3N0aW1hZ2UgJHtyZWNlaXB0LnByZWZhYlBvc3RpbWFnZUhhc2h9XFxu6K+36YeN5paw6aKE6KeI5Lul56Gu6K6kIDAgcGF0Y2jjgIJgO1xyXG4gICAgICAgICAgICBzaG93VG9hc3QoJ1JvdW5kLXRyaXAg5bey5Y6f5a2Q5bqU55So5Yiw5Y6fIFByZWZhYuOAgicpO1xyXG4gICAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XHJcbiAgICAgICAgICAgIHNob3dUb2FzdChlcnJvck1lc3NhZ2UoZXJyb3IsICdSb3VuZC10cmlwIOW6lOeUqOWksei0pe+8jOS6i+WKoeW3suWbnua7muOAgicpLCB0cnVlKTtcclxuICAgICAgICB9IGZpbmFsbHkge1xyXG4gICAgICAgICAgICBzZXRCdXN5KGZhbHNlKTtcclxuICAgICAgICB9XHJcbiAgICB9KTtcclxuXHJcbiAgICBlbGVtZW50KCcjcm91bmR0cmlwLWNhbmNlbCcpLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgKCkgPT4gcmVxdWVzdCgncm91bmR0cmlwLWNhbmNlbCcpKTtcclxuXHJcbiAgICBlbGVtZW50KCcjZmV0Y2gtZG9jdW1lbnQnKS5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsIGFzeW5jICgpID0+IHtcclxuICAgICAgICBpZiAoc3RhdGUuYnVzeSkgcmV0dXJuO1xyXG4gICAgICAgIGNvbnN0IGZvcmNlUmVhZCA9IGZvcmNlRG9jdW1lbnRSZWFkO1xyXG4gICAgICAgIGZvcmNlRG9jdW1lbnRSZWFkID0gZmFsc2U7XHJcbiAgICAgICAgaWYgKHdvcmtmbG93ICYmICF3b3JrZmxvdy5jcmVkZW50aWFsc1JlYWR5KSB7XHJcbiAgICAgICAgICAgIHdvcmtmbG93Lm9wZW5DcmVkZW50aWFscygpO1xyXG4gICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGlmIChiYXRjaEl0ZW1zLmxlbmd0aCAmJiAhZm9yY2VSZWFkKSB7XHJcbiAgICAgICAgICAgIGNvbnN0IHNlbGVjdGVkID0gc2VsZWN0ZWRGcmFtZXMoKTtcclxuICAgICAgICAgICAgaWYgKCFzZWxlY3RlZC5sZW5ndGgpIHJldHVybjtcclxuICAgICAgICAgICAgYXdhaXQgYWN0aXZhdGVGcmFtZShzZWxlY3RlZC5zb21lKCh7IGl0ZW0gfSkgPT4gaXRlbS5pZCA9PT0gYWN0aXZlQmF0Y2hJZCkgPyBhY3RpdmVCYXRjaElkISA6IHNlbGVjdGVkWzBdLml0ZW0uaWQsIHRydWUpO1xyXG4gICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGlmIChmb3JjZVJlYWQgJiYgYmF0Y2hJdGVtcy5sZW5ndGgpIHtcclxuICAgICAgICAgICAgY29uc3QgYWN0aXZlID0gYmF0Y2hJdGVtcy5maW5kKCh7IGl0ZW0gfSkgPT4gaXRlbS5pZCA9PT0gYWN0aXZlQmF0Y2hJZCk7XHJcbiAgICAgICAgICAgIGlmIChhY3RpdmUpIGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyNzb3VyY2UtdXJsJykudmFsdWUgPSBhY3RpdmUuaXRlbS5zb3VyY2VVcmw7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGlmICghZm9yY2VSZWFkICYmIHdvcmtmbG93Py5zb3VyY2VVbmNoYW5nZWQoKSkge1xyXG4gICAgICAgICAgICB3b3JrZmxvdy5uYXZpZ2F0ZSgyKTtcclxuICAgICAgICAgICAgcmV0dXJuO1xyXG4gICAgICAgIH1cclxuICAgICAgICBhd2FpdCByZWFkQmF0Y2hTb3VyY2UoKTtcclxuICAgIH0pO1xyXG4gICAgZWxlbWVudCgnI2FkZC1iYXRjaC1zb3VyY2UnKS5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsIHJlYWRCYXRjaFNvdXJjZSk7XHJcbiAgICBlbGVtZW50KCcjYmF0Y2gtZWRpdC1saXN0JykuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoKSA9PiB3b3JrZmxvdz8ubmF2aWdhdGUoMSkpO1xyXG4gICAgZWxlbWVudCgnI2JhdGNoLXRvZ2dsZS1hbGwnKS5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsICgpID0+IHtcclxuICAgICAgICBpZiAoc3RhdGUuYnVzeSkgcmV0dXJuO1xyXG4gICAgICAgIGNvbnN0IGF2YWlsYWJsZSA9IGF2YWlsYWJsZUZyYW1lcygpO1xyXG4gICAgICAgIGNvbnN0IGVuYWJsZWQgPSBzZWxlY3RlZEZyYW1lcygpLmxlbmd0aCAhPT0gYXZhaWxhYmxlLmxlbmd0aDtcclxuICAgICAgICBhdmFpbGFibGUuZm9yRWFjaCgoeyBpdGVtIH0pID0+IHsgaXRlbS5lbmFibGVkID0gZW5hYmxlZDsgfSk7XHJcbiAgICAgICAgc3luY0JhdGNoSXRlbXMoKTsgcmVuZGVyQmF0Y2goKTsgcmVuZGVyRm9udE1hcCgpOyB3b3JrZmxvdz8ucmVuZGVyKCk7XHJcbiAgICB9KTtcclxuICAgIGVsZW1lbnQoJyNiYXRjaC1yZXRyeS1mYWlsZWQnKS5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsICgpID0+IHJldHJ5QmF0Y2goJ2ZhaWxlZCcpKTtcclxuICAgIGVsZW1lbnQoJyNiYXRjaC1yZXN1bWUtcGVuZGluZycpLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgKCkgPT4gcmV0cnlCYXRjaCgncGVuZGluZycpKTtcclxuICAgIGVsZW1lbnQoJyNyZWZyZXNoLWRvY3VtZW50JykuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoKSA9PiB7XHJcbiAgICAgICAgaWYgKHN0YXRlLmJ1c3kpIHJldHVybjtcclxuICAgICAgICBmb3JjZURvY3VtZW50UmVhZCA9IHRydWU7XHJcbiAgICAgICAgZWxlbWVudDxIVE1MQnV0dG9uRWxlbWVudD4oJyNmZXRjaC1kb2N1bWVudCcpLmNsaWNrKCk7XHJcbiAgICB9KTtcclxuXHJcbiAgICBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjc291cmNlLXVybCcpLmFkZEV2ZW50TGlzdGVuZXIoJ2tleWRvd24nLCAoZXZlbnQpID0+IHtcclxuICAgICAgICBpZiAoZXZlbnQua2V5ID09PSAnRW50ZXInKSB7XHJcbiAgICAgICAgICAgIGVsZW1lbnQ8SFRNTEJ1dHRvbkVsZW1lbnQ+KCcjYWRkLWJhdGNoLXNvdXJjZScpLmNsaWNrKCk7XHJcbiAgICAgICAgfVxyXG4gICAgfSk7XHJcbiAgICBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjc291cmNlLXVybCcpLmFkZEV2ZW50TGlzdGVuZXIoJ2lucHV0JywgcmVzZXRSb3VuZHRyaXBUb2tlbnMpO1xyXG4gICAgZWxlbWVudCgnI3BpY2stYXNzZXQtZm9sZGVyJykuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCBhc3luYyAoKSA9PiB7XHJcbiAgICAgICAgdHJ5IHtcclxuICAgICAgICAgICAgY29uc3QgY3VycmVudCA9IGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyNhc3NldC1mb2xkZXInKS52YWx1ZTtcclxuICAgICAgICAgICAgY29uc3QgcmVzdWx0ID0gYXdhaXQgcmVxdWVzdDx7IGZvbGRlcjogc3RyaW5nOyBhYnNvbHV0ZVBhdGg6IHN0cmluZyB9IHwgbnVsbD4oXHJcbiAgICAgICAgICAgICAgICAncGljay1hc3NldC1mb2xkZXInLFxyXG4gICAgICAgICAgICAgICAgY3VycmVudCxcclxuICAgICAgICAgICAgKTtcclxuICAgICAgICAgICAgaWYgKCFyZXN1bHQpIHtcclxuICAgICAgICAgICAgICAgIHJldHVybjtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBjb25zdCBpbnB1dCA9IGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyNhc3NldC1mb2xkZXInKTtcclxuICAgICAgICAgICAgaW5wdXQudmFsdWUgPSByZXN1bHQuZm9sZGVyO1xyXG4gICAgICAgICAgICBpbnB1dC50aXRsZSA9IHJlc3VsdC5hYnNvbHV0ZVBhdGg7XHJcbiAgICAgICAgICAgIGNvbnN0IHNldHRpbmdzID0gcmVhZFNldHRpbmdzKGZhbHNlKTtcclxuICAgICAgICAgICAgaWYgKHNldHRpbmdzKSB7XHJcbiAgICAgICAgICAgICAgICBhd2FpdCBwZXJzaXN0UGFuZWxTZXR0aW5ncyhzZXR0aW5ncyk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgc2hvd1RvYXN0KGDotYTmupDlsIblhpnlhaUgYXNzZXRzLyR7cmVzdWx0LmZvbGRlcn1gKTtcclxuICAgICAgICB9IGNhdGNoIChlcnJvcikge1xyXG4gICAgICAgICAgICBzaG93VG9hc3QoZXJyb3IgaW5zdGFuY2VvZiBFcnJvciA/IGVycm9yLm1lc3NhZ2UgOiAn6YCJ5oup6LWE5rqQ55uu5b2V5aSx6LSl44CCJywgdHJ1ZSk7XHJcbiAgICAgICAgfVxyXG4gICAgfSk7XHJcbiAgICBlbGVtZW50KCcjcGljay1wcmVmYWItZm9sZGVyJykuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCBhc3luYyAoKSA9PiB7XHJcbiAgICAgICAgdHJ5IHtcclxuICAgICAgICAgICAgY29uc3QgY3VycmVudCA9IGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyNwcmVmYWItZm9sZGVyJykudmFsdWU7XHJcbiAgICAgICAgICAgIGNvbnN0IHJlc3VsdCA9IGF3YWl0IHJlcXVlc3Q8eyBmb2xkZXI6IHN0cmluZzsgYWJzb2x1dGVQYXRoOiBzdHJpbmcgfSB8IG51bGw+KFxyXG4gICAgICAgICAgICAgICAgJ3BpY2stcHJlZmFiLWZvbGRlcicsXHJcbiAgICAgICAgICAgICAgICBjdXJyZW50LFxyXG4gICAgICAgICAgICApO1xyXG4gICAgICAgICAgICBpZiAoIXJlc3VsdCkge1xyXG4gICAgICAgICAgICAgICAgcmV0dXJuO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGNvbnN0IGlucHV0ID0gZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PignI3ByZWZhYi1mb2xkZXInKTtcclxuICAgICAgICAgICAgaW5wdXQudmFsdWUgPSByZXN1bHQuZm9sZGVyO1xyXG4gICAgICAgICAgICBpbnB1dC50aXRsZSA9IHJlc3VsdC5hYnNvbHV0ZVBhdGg7XHJcbiAgICAgICAgICAgIGNvbnN0IHNldHRpbmdzID0gcmVhZFNldHRpbmdzKGZhbHNlKTtcclxuICAgICAgICAgICAgaWYgKHNldHRpbmdzKSB7XHJcbiAgICAgICAgICAgICAgICBhd2FpdCBwZXJzaXN0UGFuZWxTZXR0aW5ncyhzZXR0aW5ncyk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgc2hvd1RvYXN0KGDpooTliLbkvZPlsIblhpnlhaUgYXNzZXRzLyR7cmVzdWx0LmZvbGRlcn1gKTtcclxuICAgICAgICB9IGNhdGNoIChlcnJvcikge1xyXG4gICAgICAgICAgICBzaG93VG9hc3QoZXJyb3IgaW5zdGFuY2VvZiBFcnJvciA/IGVycm9yLm1lc3NhZ2UgOiAn6YCJ5oup6aKE5Yi25L2T55uu5b2V5aSx6LSl44CCJywgdHJ1ZSk7XHJcbiAgICAgICAgfVxyXG4gICAgfSk7XHJcbiAgICBmb3IgKGxldCBpbmRleCA9IDA7IGluZGV4IDwgMzsgaW5kZXggKz0gMSkge1xyXG4gICAgICAgIGVsZW1lbnQoYCNwaWNrLWxvY2FsLXJlc291cmNlLWZvbGRlci0ke2luZGV4fWApLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgYXN5bmMgKCkgPT4ge1xyXG4gICAgICAgIGlmICghc3RhdGUucnVudGltZUNvbXBhdGlibGUpIHtcclxuICAgICAgICAgICAgc2hvd1RvYXN0KCfor7flhYjkv53lrZjpobnnm67lubblrozmlbTph43lkK8gQ29jb3MgQ3JlYXRvcu+8jOWGjemAieaLqeacrOWcsOi1hOa6kOebruW9leOAgicsIHRydWUpO1xyXG4gICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHRyeSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGN1cnJlbnQgPSBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KGAjbG9jYWwtcmVzb3VyY2UtZm9sZGVyLSR7aW5kZXh9YCkudmFsdWU7XHJcbiAgICAgICAgICAgIGNvbnN0IHJlc3VsdCA9IGF3YWl0IHJlcXVlc3Q8eyBmb2xkZXI6IHN0cmluZyB9IHwgbnVsbD4oXHJcbiAgICAgICAgICAgICAgICAncGljay1sb2NhbC1yZXNvdXJjZS1mb2xkZXInLFxyXG4gICAgICAgICAgICAgICAgY3VycmVudCxcclxuICAgICAgICAgICAgICAgIGluZGV4LFxyXG4gICAgICAgICAgICApO1xyXG4gICAgICAgICAgICBpZiAoIXJlc3VsdCkge1xyXG4gICAgICAgICAgICAgICAgcmV0dXJuO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGNvbnN0IGlucHV0ID0gZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PihgI2xvY2FsLXJlc291cmNlLWZvbGRlci0ke2luZGV4fWApO1xyXG4gICAgICAgICAgICBpbnB1dC52YWx1ZSA9IHJlc3VsdC5mb2xkZXI7XHJcbiAgICAgICAgICAgIGlucHV0LnRpdGxlID0gcmVzdWx0LmZvbGRlcjtcclxuICAgICAgICAgICAgY29uc3Qgc2V0dGluZ3MgPSByZWFkU2V0dGluZ3MoZmFsc2UpO1xyXG4gICAgICAgICAgICBpZiAoc2V0dGluZ3MpIHtcclxuICAgICAgICAgICAgICAgIGF3YWl0IHBlcnNpc3RQYW5lbFNldHRpbmdzKHNldHRpbmdzKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBzaG93VG9hc3QoYOW3suWQr+eUqOacrOWcsOWQjOWQjei1hOa6kOebruW9lSAke2luZGV4ICsgMX3jgIJgKTtcclxuICAgICAgICB9IGNhdGNoIChlcnJvcikge1xyXG4gICAgICAgICAgICBzaG93VG9hc3QoZXJyb3IgaW5zdGFuY2VvZiBFcnJvciA/IGVycm9yLm1lc3NhZ2UgOiAn6YCJ5oup5pys5Zyw6LWE5rqQ55uu5b2V5aSx6LSl44CCJywgdHJ1ZSk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIH0pO1xyXG4gICAgICAgIGVsZW1lbnQoYCNjbGVhci1sb2NhbC1yZXNvdXJjZS1mb2xkZXItJHtpbmRleH1gKS5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsIGFzeW5jICgpID0+IHtcclxuICAgICAgICBpZiAoIXN0YXRlLnJ1bnRpbWVDb21wYXRpYmxlKSB7XHJcbiAgICAgICAgICAgIHNob3dUb2FzdCgn6K+35YWI5L+d5a2Y6aG555uu5bm25a6M5pW06YeN5ZCvIENvY29zIENyZWF0b3LjgIInLCB0cnVlKTtcclxuICAgICAgICAgICAgcmV0dXJuO1xyXG4gICAgICAgIH1cclxuICAgICAgICBjb25zdCBpbnB1dCA9IGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oYCNsb2NhbC1yZXNvdXJjZS1mb2xkZXItJHtpbmRleH1gKTtcclxuICAgICAgICBpbnB1dC52YWx1ZSA9ICcnO1xyXG4gICAgICAgIGlucHV0LnRpdGxlID0gJyc7XHJcbiAgICAgICAgY29uc3Qgc2V0dGluZ3MgPSByZWFkU2V0dGluZ3MoZmFsc2UpO1xyXG4gICAgICAgIGlmIChzZXR0aW5ncykge1xyXG4gICAgICAgICAgICBhd2FpdCBwZXJzaXN0UGFuZWxTZXR0aW5ncyhzZXR0aW5ncyk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHNob3dUb2FzdChg5bey5riF6Zmk5pys5Zyw5ZCM5ZCN6LWE5rqQ55uu5b2VICR7aW5kZXggKyAxfeOAgmApO1xyXG4gICAgICAgIH0pO1xyXG4gICAgfVxyXG4gICAgZWxlbWVudCgnI2ltcG9ydC1idXR0b24nKS5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsIGltcG9ydFRvU2NlbmUpO1xyXG4gICAgZWxlbWVudCgnI2NhbmNlbC1pbXBvcnQnKS5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsIGFzeW5jICgpID0+IHtcclxuICAgICAgICBpZiAoIXN0YXRlLmJ1c3kpIHJldHVybjtcclxuICAgICAgICBpZiAoYmF0Y2hJbXBvcnRQZW5kaW5nKSBiYXRjaFN0b3BSZXF1ZXN0ZWQgPSB0cnVlO1xyXG4gICAgICAgIHdvcmtmbG93Py5jYW5jZWxSZXF1ZXN0ZWQoKTtcclxuICAgICAgICB0cnkgeyBhd2FpdCByZXF1ZXN0KGJhdGNoSW1wb3J0UGVuZGluZyA/ICdzdG9wLWltcG9ydC1iYXRjaCcgOiAnY2FuY2VsLWltcG9ydCcpOyB9XHJcbiAgICAgICAgY2F0Y2ggKGVycm9yKSB7XHJcbiAgICAgICAgICAgIGNvbnN0IG1lc3NhZ2UgPSBlcnJvck1lc3NhZ2UoZXJyb3IsICflj5bmtojor7fmsYLlpLHotKXvvIzor7fnqI3lkI7ph43or5XjgIInKTtcclxuICAgICAgICAgICAgd29ya2Zsb3c/LmNhbmNlbFJlcXVlc3RGYWlsZWQobWVzc2FnZSk7XHJcbiAgICAgICAgICAgIHNob3dUb2FzdChtZXNzYWdlLCB0cnVlKTtcclxuICAgICAgICB9XHJcbiAgICB9KTtcclxuXHJcbiAgICBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjdHJlZS1zZWFyY2gnKS5hZGRFdmVudExpc3RlbmVyKCdpbnB1dCcsIChldmVudCkgPT4ge1xyXG4gICAgICAgIHN0YXRlLnNlYXJjaCA9IChldmVudC50YXJnZXQgYXMgSFRNTElucHV0RWxlbWVudCkudmFsdWUudHJpbSgpLnRvTG93ZXJDYXNlKCk7XHJcbiAgICAgICAgcmVuZGVyVHJlZSgpO1xyXG4gICAgfSk7XHJcblxyXG4gICAgZWxlbWVudCgnI3RyZWUnKS5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsIChldmVudCkgPT4ge1xyXG4gICAgICAgIGlmIChzdGF0ZS5idXN5KSByZXR1cm47XHJcbiAgICAgICAgY29uc3QgdGFyZ2V0ID0gZXZlbnQudGFyZ2V0IGFzIEhUTUxFbGVtZW50O1xyXG4gICAgICAgIGNvbnN0IGNvbGxhcHNlSWQgPSB0YXJnZXQuY2xvc2VzdDxIVE1MRWxlbWVudD4oJ1tkYXRhLWNvbGxhcHNlXScpPy5kYXRhc2V0LmNvbGxhcHNlO1xyXG4gICAgICAgIGlmIChjb2xsYXBzZUlkKSB7XHJcbiAgICAgICAgICAgIGlmIChzdGF0ZS5jb2xsYXBzZWQuaGFzKGNvbGxhcHNlSWQpKSB7XHJcbiAgICAgICAgICAgICAgICBzdGF0ZS5jb2xsYXBzZWQuZGVsZXRlKGNvbGxhcHNlSWQpO1xyXG4gICAgICAgICAgICB9IGVsc2Uge1xyXG4gICAgICAgICAgICAgICAgc3RhdGUuY29sbGFwc2VkLmFkZChjb2xsYXBzZUlkKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICByZW5kZXJUcmVlKCk7XHJcbiAgICAgICAgICAgIHJldHVybjtcclxuICAgICAgICB9XHJcbiAgICAgICAgaWYgKHRhcmdldC5jbG9zZXN0KCdzZWxlY3QsIGxhYmVsLCBpbnB1dCwgdGV4dGFyZWEnKSkge1xyXG4gICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IGlkID0gdGFyZ2V0LmNsb3Nlc3Q8SFRNTEVsZW1lbnQ+KCdbZGF0YS1ub2RlLWlkXScpPy5kYXRhc2V0Lm5vZGVJZDtcclxuICAgICAgICBjb25zdCBub2RlID0gaWQgPyBmaW5kTm9kZShpZCkgOiB1bmRlZmluZWQ7XHJcbiAgICAgICAgaWYgKG5vZGUpIHtcclxuICAgICAgICAgICAgdm9pZCBwcmV2aWV3KG5vZGUpO1xyXG4gICAgICAgIH1cclxuICAgIH0pO1xyXG5cclxuICAgIHJvb3QoKS5hZGRFdmVudExpc3RlbmVyKCdjaGFuZ2UnLCAoZXZlbnQpID0+IHtcclxuICAgICAgICBpZiAoc3RhdGUuYnVzeSkgcmV0dXJuO1xyXG4gICAgICAgIGNvbnN0IHRhcmdldCA9IGV2ZW50LnRhcmdldCBhcyBIVE1MSW5wdXRFbGVtZW50IHwgSFRNTFNlbGVjdEVsZW1lbnQ7XHJcbiAgICAgICAgaWYgKCF0YXJnZXQuZGF0YXNldC5uYW1lRm9yICYmICF0YXJnZXQuZGF0YXNldC5hY3Rpb25Gb3IgJiYgIXRhcmdldC5kYXRhc2V0LmtpbmRGb3IgJiYgIXRhcmdldC5kYXRhc2V0LnBhdGNoRm9yXHJcbiAgICAgICAgICAgICYmICF0YXJnZXQuZGF0YXNldC5jb21tb25MaXN0Rm9yKSByZXR1cm47XHJcbiAgICAgICAgaWYgKHRhcmdldC5kYXRhc2V0Lm5hbWVGb3IpIHtcclxuICAgICAgICAgICAgY29uc3Qgbm9kZSA9IGZpbmROb2RlKHRhcmdldC5kYXRhc2V0Lm5hbWVGb3IpO1xyXG4gICAgICAgICAgICBpZiAoIW5vZGUpIHJldHVybjtcclxuICAgICAgICAgICAgY29uc3QgY3VzdG9tTmFtZSA9IHNhbml0aXplTm9kZU5hbWUodGFyZ2V0LnZhbHVlKTtcclxuICAgICAgICAgICAgaWYgKCFjdXN0b21OYW1lKSB7XHJcbiAgICAgICAgICAgICAgICB0YXJnZXQudmFsdWUgPSBlZmZlY3RpdmVOb2RlTmFtZShub2RlKTtcclxuICAgICAgICAgICAgICAgIHNob3dUb2FzdCgn6IqC54K55ZCN5LiN6IO95Li656m644CCJywgdHJ1ZSk7XHJcbiAgICAgICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgc3RhdGUubmFtZXMuc2V0KG5vZGUuaWQsIGN1c3RvbU5hbWUpO1xyXG4gICAgICAgICAgICBpZiAoY3VzdG9tTmFtZSA9PT0gbm9kZS5uYW1lKSB7XHJcbiAgICAgICAgICAgICAgICBzdGF0ZS5yZW5hbWVkSWRzLmRlbGV0ZShub2RlLmlkKTtcclxuICAgICAgICAgICAgfSBlbHNlIHtcclxuICAgICAgICAgICAgICAgIHN0YXRlLnJlbmFtZWRJZHMuYWRkKG5vZGUuaWQpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIC8vIEEgbmFtZSBibHVyIGNhbiBiZSB0aGUgZmlyc3QgY2xpY2sgb24gYSBuYXRpdmUgc2VsZWN0LiBQcmVzZXJ2ZVxyXG4gICAgICAgICAgICAvLyB0aGF0IHNlbGVjdCBpbnN0ZWFkIG9mIGRlc3Ryb3lpbmcgaXRzIG5ld2x5LW9wZW5lZCBtZW51LlxyXG4gICAgICAgICAgICB0YXJnZXQudmFsdWUgPSBjdXN0b21OYW1lO1xyXG4gICAgICAgICAgICB1cGRhdGVQcmV2aWV3TWV0YShub2RlKTtcclxuICAgICAgICAgICAgcm9vdCgpLnF1ZXJ5U2VsZWN0b3JBbGw8SFRNTFNlbGVjdEVsZW1lbnQ+KCdbZGF0YS1hY3Rpb24tZm9yXSwgW2RhdGEta2luZC1mb3JdLCBbZGF0YS1jb21tb24tbGlzdC1mb3JdJylcclxuICAgICAgICAgICAgICAgIC5mb3JFYWNoKChjb250cm9sKSA9PiB7XHJcbiAgICAgICAgICAgICAgICAgICAgaWYgKGNvbnRyb2wuZGF0YXNldC5hY3Rpb25Gb3IgPT09IG5vZGUuaWQpIGNvbnRyb2wuc2V0QXR0cmlidXRlKCdhcmlhLWxhYmVsJywgYCR7Y3VzdG9tTmFtZX0g5a+85YWl5pa55byPYCk7XHJcbiAgICAgICAgICAgICAgICAgICAgaWYgKGNvbnRyb2wuZGF0YXNldC5raW5kRm9yID09PSBub2RlLmlkKSBjb250cm9sLnNldEF0dHJpYnV0ZSgnYXJpYS1sYWJlbCcsIGAke2N1c3RvbU5hbWV9IOiKgueCueexu+Wei2ApO1xyXG4gICAgICAgICAgICAgICAgICAgIGlmIChjb250cm9sLmRhdGFzZXQuY29tbW9uTGlzdEZvciA9PT0gbm9kZS5pZCkgY29udHJvbC5zZXRBdHRyaWJ1dGUoJ2FyaWEtbGFiZWwnLCBgJHtjdXN0b21OYW1lfSDlhazlhbEgTGlzdCDpooTliLbkvZNgKTtcclxuICAgICAgICAgICAgICAgIH0pO1xyXG4gICAgICAgICAgICByZW5kZXJUcmVlKGZhbHNlLCBmYWxzZSk7XHJcbiAgICAgICAgICAgIHBlcnNpc3ROb2RlT3ZlcnJpZGVzKCk7XHJcbiAgICAgICAgICAgIHNob3dUb2FzdChzdGF0ZS5yZW5hbWVkSWRzLmhhcyhub2RlLmlkKVxyXG4gICAgICAgICAgICAgICAgPyBg6IqC54K55bCG5Lul4oCcJHtjdXN0b21OYW1lfeKAneWvvOWFpeOAgmBcclxuICAgICAgICAgICAgICAgIDogJ+W3suaBouWkjSBGaWdtYSDljp/oioLngrnlkI3jgIInKTtcclxuICAgICAgICB9IGVsc2UgaWYgKHRhcmdldC5kYXRhc2V0LmFjdGlvbkZvcikge1xyXG4gICAgICAgICAgICBjb25zdCBub2RlID0gZmluZE5vZGUodGFyZ2V0LmRhdGFzZXQuYWN0aW9uRm9yKTtcclxuICAgICAgICAgICAgaWYgKG5vZGUpIHtcclxuICAgICAgICAgICAgICAgIGNvbnN0IGFjdGlvbiA9IHNhZmVBY3Rpb24obm9kZSwgdGFyZ2V0LnZhbHVlLCBzdGF0ZS5raW5kcy5nZXQobm9kZS5pZCkgPT09ICdjb21tb25MaXN0J1xyXG4gICAgICAgICAgICAgICAgICAgICYmIEJvb2xlYW4oY29tbW9uTGlzdFByZWZhYkZvclVybChzdGF0ZS5jb21tb25MaXN0UHJlZmFicy5nZXQobm9kZS5pZCkpKSk7XHJcbiAgICAgICAgICAgICAgICBzdGF0ZS5leHBsaWNpdElkcy5hZGQobm9kZS5pZCk7XHJcbiAgICAgICAgICAgICAgICBpZiAoYWN0aW9uICE9PSAncmVuZGVyJyAmJiAhbm9kZS5wYXRjaENhbmRpZGF0ZSkge1xyXG4gICAgICAgICAgICAgICAgICAgIHN0YXRlLnBhdGNoZXMuZGVsZXRlKG5vZGUuaWQpO1xyXG4gICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAgICAgc2V0QWN0aW9uKG5vZGUsIGFjdGlvbik7XHJcbiAgICAgICAgICAgICAgICByb290KCkucXVlcnlTZWxlY3RvckFsbDxIVE1MRWxlbWVudD4oJ1tkYXRhLXByZXNldF0nKVxyXG4gICAgICAgICAgICAgICAgICAgIC5mb3JFYWNoKChidXR0b24pID0+IGJ1dHRvbi5jbGFzc0xpc3QucmVtb3ZlKCdhY3RpdmUnKSk7XHJcbiAgICAgICAgICAgICAgICBpZiAoYWN0aW9uID09PSAncmVuZGVyJyAmJiBub2RlLmNoaWxkcmVuLmxlbmd0aCkge1xyXG4gICAgICAgICAgICAgICAgICAgIHNob3dUb2FzdChg4oCcJHtlZmZlY3RpdmVOb2RlTmFtZShub2RlKX3igJ3lsIbkvZzkuLrmlbTlsYLlr7zlhaXvvIwke2Rlc2NlbmRhbnRzKG5vZGUpLmxlbmd0aH0g5Liq5a2Q6IqC54K55LiN5Lya5Y2V54us55Sf5oiQ44CCYCk7XHJcbiAgICAgICAgICAgICAgICB9XHJcbiAgICAgICAgICAgICAgICByZW5kZXJBZnRlckFjdGlvbkNoYW5nZSgpO1xyXG4gICAgICAgICAgICAgICAgcGVyc2lzdE5vZGVPdmVycmlkZXMoKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgIH0gZWxzZSBpZiAodGFyZ2V0LmRhdGFzZXQua2luZEZvcikge1xyXG4gICAgICAgICAgICBjb25zdCBub2RlID0gZmluZE5vZGUodGFyZ2V0LmRhdGFzZXQua2luZEZvcik7XHJcbiAgICAgICAgICAgIGlmICghbm9kZSkgcmV0dXJuO1xyXG4gICAgICAgICAgICBjb25zdCBraW5kID0gdGFyZ2V0LnZhbHVlO1xyXG4gICAgICAgICAgICBpZiAoIWlzTm9kZU92ZXJyaWRlS2luZChraW5kKSkgcmV0dXJuO1xyXG4gICAgICAgICAgICBpZiAoc3RhdGUuYWN0aW9ucy5nZXQobm9kZS5pZCkgPT09ICdyZW5kZXInKSBzdGF0ZS5yZW5kZXJLaW5kcy5zZXQobm9kZS5pZCwga2luZCA9PT0gJ2J1dHRvbicgPyAnYnV0dG9uJyA6ICdzcHJpdGUnKTtcclxuICAgICAgICAgICAgZWxzZSBzdGF0ZS5raW5kcy5zZXQobm9kZS5pZCwga2luZCk7XHJcbiAgICAgICAgICAgIHN0YXRlLmV4cGxpY2l0SWRzLmFkZChub2RlLmlkKTtcclxuICAgICAgICAgICAgcmVjb25jaWxlQWN0aW9ucygpO1xyXG4gICAgICAgICAgICByb290KCkucXVlcnlTZWxlY3RvckFsbDxIVE1MRWxlbWVudD4oJ1tkYXRhLXByZXNldF0nKVxyXG4gICAgICAgICAgICAgICAgLmZvckVhY2goKGJ1dHRvbikgPT4gYnV0dG9uLmNsYXNzTGlzdC5yZW1vdmUoJ2FjdGl2ZScpKTtcclxuICAgICAgICAgICAgcmVuZGVyVHJlZSgpO1xyXG4gICAgICAgICAgICBwZXJzaXN0Tm9kZU92ZXJyaWRlcygpO1xyXG4gICAgICAgIH0gZWxzZSBpZiAodGFyZ2V0LmRhdGFzZXQuY29tbW9uTGlzdEZvcikge1xyXG4gICAgICAgICAgICBjb25zdCBub2RlID0gZmluZE5vZGUodGFyZ2V0LmRhdGFzZXQuY29tbW9uTGlzdEZvcik7XHJcbiAgICAgICAgICAgIGlmICghbm9kZSB8fCBzdGF0ZS5raW5kcy5nZXQobm9kZS5pZCkgIT09ICdjb21tb25MaXN0JyB8fCBzdGF0ZS5hY3Rpb25zLmdldChub2RlLmlkKSAhPT0gJ2dlbmVyYXRlJykgcmV0dXJuO1xyXG4gICAgICAgICAgICBjb25zdCBwcmVmYWIgPSBjb21tb25MaXN0UHJlZmFiRm9yVXJsKHRhcmdldC52YWx1ZSk7XHJcbiAgICAgICAgICAgIGlmIChwcmVmYWIpIHtcclxuICAgICAgICAgICAgICAgIHN0YXRlLmNvbW1vbkxpc3RQcmVmYWJzLnNldChub2RlLmlkLCBwcmVmYWIudXJsKTtcclxuICAgICAgICAgICAgfSBlbHNlIHtcclxuICAgICAgICAgICAgICAgIHN0YXRlLmNvbW1vbkxpc3RQcmVmYWJzLmRlbGV0ZShub2RlLmlkKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBzdGF0ZS5leHBsaWNpdElkcy5hZGQobm9kZS5pZCk7XHJcbiAgICAgICAgICAgIHJlY29uY2lsZUFjdGlvbnMoKTsgcmVuZGVyVHJlZSgpOyBwZXJzaXN0Tm9kZU92ZXJyaWRlcygpO1xyXG4gICAgICAgIH0gZWxzZSBpZiAodGFyZ2V0LmRhdGFzZXQucGF0Y2hGb3IpIHtcclxuICAgICAgICAgICAgLy8gQWxzbyByZWplY3QgYSBzdGFsZSBwYW5lbC9wcm9ncmFtbWF0aWMgYXR0ZW1wdCB0byBkaXNhYmxlIGEgdmFsaWRcclxuICAgICAgICAgICAgLy8gRmlnbWEgZGVmaW5pdGlvbjsgdGhlIHNvdXJjZSBkZWNpc2lvbiBpcyBzaGFyZWQgd2l0aCB0aGUgaW1wb3J0ZXIuXHJcbiAgICAgICAgICAgIHJlY29uY2lsZUFjdGlvbnMoKTtcclxuICAgICAgICAgICAgcmVuZGVyVHJlZSgpO1xyXG4gICAgICAgICAgICBpZiAoZmluZE5vZGUodGFyZ2V0LmRhdGFzZXQucGF0Y2hGb3IpPy5wYXRjaENhbmRpZGF0ZSkgc2hvd1RvYXN0KCdGaWdtYSDliIbniYfpu5jorqTlkK/nlKjjgILlj6/lnKjlr7zlhaXmlrnlvI/kuK3pgInmi6njgIznqbroioLngrnjgI3miJbjgIzlv73nlaXjgI3jgIInKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgdXBkYXRlU3VtbWFyeSgpO1xyXG4gICAgfSk7XHJcblxyXG4gICAgcm9vdCgpLmFkZEV2ZW50TGlzdGVuZXIoJ2tleWRvd24nLCAoZXZlbnQpID0+IHtcclxuICAgICAgICBjb25zdCB0YXJnZXQgPSBldmVudC50YXJnZXQgYXMgSFRNTElucHV0RWxlbWVudDtcclxuICAgICAgICBjb25zdCBpZCA9IHRhcmdldC5kYXRhc2V0Lm5hbWVGb3I7XHJcbiAgICAgICAgaWYgKCFpZCkgcmV0dXJuO1xyXG4gICAgICAgIGlmIChldmVudC5rZXkgPT09ICdFbnRlcicpIHtcclxuICAgICAgICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcclxuICAgICAgICAgICAgdGFyZ2V0LmJsdXIoKTtcclxuICAgICAgICB9IGVsc2UgaWYgKGV2ZW50LmtleSA9PT0gJ0VzY2FwZScpIHtcclxuICAgICAgICAgICAgY29uc3Qgbm9kZSA9IGZpbmROb2RlKGlkKTtcclxuICAgICAgICAgICAgaWYgKG5vZGUpIHRhcmdldC52YWx1ZSA9IGVmZmVjdGl2ZU5vZGVOYW1lKG5vZGUpO1xyXG4gICAgICAgICAgICB0YXJnZXQuYmx1cigpO1xyXG4gICAgICAgIH1cclxuICAgIH0pO1xyXG5cclxuICAgIHJvb3QoKS5xdWVyeVNlbGVjdG9yQWxsPEhUTUxFbGVtZW50PignW2RhdGEtcHJlc2V0XScpLmZvckVhY2goKGJ1dHRvbikgPT4ge1xyXG4gICAgICAgIGJ1dHRvbi5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsICgpID0+IGFwcGx5UHJlc2V0KGJ1dHRvbi5kYXRhc2V0LnByZXNldCA/PyAnc21hcnQnKSk7XHJcbiAgICB9KTtcclxuXHJcbiAgICBlbGVtZW50KCcjaW1wb3J0LWhpZGRlbi1sYXllcnMnKS5hZGRFdmVudExpc3RlbmVyKCdjaGFuZ2UnLCBhc3luYyAoKSA9PiB7XHJcbiAgICAgICAgYXdhaXQgc2V0SW1wb3J0SGlkZGVuTGF5ZXJzKGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyNpbXBvcnQtaGlkZGVuLWxheWVycycpLmNoZWNrZWQpO1xyXG4gICAgfSk7XHJcblxyXG4gICAgcm9vdCgpLnF1ZXJ5U2VsZWN0b3JBbGw8SFRNTElucHV0RWxlbWVudCB8IEhUTUxUZXh0QXJlYUVsZW1lbnQ+KFxyXG4gICAgICAgICcjc2NhbGUsICNhc3NldC1mb2xkZXIsICNwcmVmYWItZm9sZGVyLCAjbG9jYWwtcmVzb3VyY2UtZm9sZGVyLCAjdXBkYXRlLWV4aXN0aW5nLCAjcmVmcmVzaC1hc3NldHMsICNhdXRvLXNhdmUnLFxyXG4gICAgKS5mb3JFYWNoKChjb250cm9sKSA9PiB7XHJcbiAgICAgICAgY29udHJvbC5hZGRFdmVudExpc3RlbmVyKCdjaGFuZ2UnLCBhc3luYyAoKSA9PiB7XHJcbiAgICAgICAgICAgIGNvbnN0IHNldHRpbmdzID0gcmVhZFNldHRpbmdzKGZhbHNlKTtcclxuICAgICAgICAgICAgaWYgKHNldHRpbmdzKSB7XHJcbiAgICAgICAgICAgICAgICBhd2FpdCBwZXJzaXN0UGFuZWxTZXR0aW5ncyhzZXR0aW5ncyk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICB9KTtcclxuICAgIH0pO1xyXG4gICAgZWxlbWVudCgnI2ZvbnQtbWFwLWxpc3QnKS5hZGRFdmVudExpc3RlbmVyKCdjaGFuZ2UnLCBhc3luYyAoZXZlbnQpID0+IHtcclxuICAgICAgICBjb25zdCBzZWxlY3QgPSBldmVudC50YXJnZXQgYXMgSFRNTFNlbGVjdEVsZW1lbnQ7XHJcbiAgICAgICAgY29uc3QgZmFtaWx5ID0gc2VsZWN0LmRhdGFzZXQuZm9udEZhbWlseT8udHJpbSgpO1xyXG4gICAgICAgIGlmICghZmFtaWx5KSByZXR1cm47XHJcbiAgICAgICAgLy8gQW4gZW1wdHkgc3RyaW5nIHJlY29yZHMgYW4gZXhwbGljaXQgb3B0LW91dCBmcm9tIGF1dG9tYXRpYyBtYXRjaGluZy5cclxuICAgICAgICAvLyBVbnJlbmRlcmVkIGZhbWlsaWVzIGFuZCB0ZW1wb3JhcmlseSB1bmF2YWlsYWJsZSBhc3NldHMgc3RheSBpbnRhY3QuXHJcbiAgICAgICAgc3RhdGUuc2V0dGluZ3MgPSB7IC4uLnN0YXRlLnNldHRpbmdzLCBmb250TWFwOiB7IC4uLnN0YXRlLnNldHRpbmdzLmZvbnRNYXAsIFtmYW1pbHldOiBzZWxlY3QudmFsdWUgfSB9O1xyXG4gICAgICAgIGNvbnN0IHNldHRpbmdzID0gcmVhZFNldHRpbmdzKGZhbHNlKSA/PyBzdGF0ZS5zZXR0aW5ncztcclxuICAgICAgICBhd2FpdCBwZXJzaXN0UGFuZWxTZXR0aW5ncyhzZXR0aW5ncyk7XHJcbiAgICB9KTtcclxufVxyXG5cclxubW9kdWxlLmV4cG9ydHMgPSBFZGl0b3IuUGFuZWwuZGVmaW5lKHtcclxuICAgIGxpc3RlbmVyczoge1xyXG4gICAgICAgIHNob3coKSB7fSxcclxuICAgICAgICBoaWRlKCkge30sXHJcbiAgICB9LFxyXG4gICAgdGVtcGxhdGU6IHJlYWRGaWxlU3luYyhqb2luKF9fZGlybmFtZSwgJy4uLy4uLy4uL3N0YXRpYy90ZW1wbGF0ZS9kZWZhdWx0L2luZGV4Lmh0bWwnKSwgJ3V0ZjgnKSxcclxuICAgIHN0eWxlOiByZWFkRmlsZVN5bmMoam9pbihfX2Rpcm5hbWUsICcuLi8uLi8uLi9zdGF0aWMvc3R5bGUvZGVmYXVsdC9pbmRleC5jc3MnKSwgJ3V0ZjgnKSxcclxuICAgICQ6IHtcclxuICAgICAgICBhcHA6ICcjYXBwJyxcclxuICAgIH0sXHJcbiAgICBtZXRob2RzOiB7XHJcbiAgICAgICAgb25JbXBvcnRSZXZpZXdSZWFkeShyZXZpZXc6IEltcG9ydFJldmlldykge1xyXG4gICAgICAgICAgICBpZiAoYmF0Y2hJdGVtcy5sZW5ndGgpIHsgd29ya2Zsb3c/LnJlbWVtYmVyUmV2aWV3KCk7IHJldHVybjsgfVxyXG4gICAgICAgICAgICBpZiAoc3RhdGUuYnVzeSB8fCB3b3JrZmxvdz8ucGVuZGluZykge1xyXG4gICAgICAgICAgICAgICAgcGVuZGluZ0ltcG9ydFJldmlldyA9IHJldmlldztcclxuICAgICAgICAgICAgICAgIHJldHVybjtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICB3b3JrZmxvdz8uY29tcGxldGUoeyByZXZpZXcgfSk7XHJcbiAgICAgICAgICAgIGltcG9ydFJldmlld1BhbmVsPy5vcGVuKHJldmlldyk7XHJcbiAgICAgICAgfSxcclxuICAgICAgICBvblByb2dyZXNzKGV2ZW50OiBQcm9ncmVzc0V2ZW50KSB7XHJcbiAgICAgICAgICAgIHVwZGF0ZVByb2dyZXNzKGV2ZW50KTtcclxuICAgICAgICB9LFxyXG4gICAgfSxcclxuICAgIGFzeW5jIHJlYWR5KCkge1xyXG4gICAgICAgIHBhbmVsSG9zdCA9IHRoaXM7XHJcbiAgICAgICAgaW1wb3J0UmV2aWV3UGFuZWwgPSBuZXcgSW1wb3J0UmV2aWV3UGFuZWwocm9vdCgpLCByZXF1ZXN0LCBzZXRCdXN5KTtcclxuICAgICAgICB3b3JrZmxvdyA9IG5ldyBQYW5lbFdvcmtmbG93KHJvb3QoKSwgKCkgPT4gKHsgLi4uc3RhdGUsIGJhdGNoOiBiYXRjaENvbnRleHQoKSwgdmFsaWRhdGlvbkVycm9yOiBjb21tb25MaXN0VmFsaWRhdGlvbkVycm9yKCkgfSksXHJcbiAgICAgICAgICAgICh0YWIpID0+IHsgdm9pZCBvcGVuSW1wb3J0UmV2aWV3KHRhYik7IH0pO1xyXG4gICAgICAgIGJpbmRFdmVudHMoKTtcclxuICAgICAgICB0cnkge1xyXG4gICAgICAgICAgICBjb25zdCBpbml0aWFsID0gYXdhaXQgcmVxdWVzdDx7XHJcbiAgICAgICAgICAgICAgICB2ZXJzaW9uPzogc3RyaW5nO1xyXG4gICAgICAgICAgICAgICAgdmF1bHQ6IGFueTtcclxuICAgICAgICAgICAgICAgIHNldHRpbmdzOiBJbXBvcnRTZXR0aW5ncztcclxuICAgICAgICAgICAgICAgIGRvY3VtZW50OiBEb2N1bWVudER0byB8IG51bGw7XHJcbiAgICAgICAgICAgICAgICBmb250QXNzZXRzPzogRm9udEFzc2V0T3B0aW9uW107XHJcbiAgICAgICAgICAgIH0+KCdnZXQtc3RhdGUnKTtcclxuICAgICAgICAgICAgc3RhdGUucnVudGltZUNvbXBhdGlibGUgPSBpbml0aWFsLnZlcnNpb24gPT09IHBhY2thZ2VKU09OLnZlcnNpb247XHJcbiAgICAgICAgICAgIHN0YXRlLmZvbnRBc3NldHMgPSBpbml0aWFsLmZvbnRBc3NldHMgPz8gW107XHJcbiAgICAgICAgICAgIHNldENvbm5lY3Rpb24oaW5pdGlhbC52YXVsdCk7XHJcbiAgICAgICAgICAgIGFwcGx5U2V0dGluZ3MoaW5pdGlhbC5zZXR0aW5ncyk7XHJcbiAgICAgICAgICAgIGlmIChpbml0aWFsLmRvY3VtZW50KSB7XHJcbiAgICAgICAgICAgICAgICBpbml0aWFsaXplRG9jdW1lbnQoaW5pdGlhbC5kb2N1bWVudCk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgY29uc3QgYmF0Y2ggPSBhd2FpdCByZXF1ZXN0PEJhdGNoU3RhdGUgfCB1bmRlZmluZWQ+KCdnZXQtYmF0Y2gtc3RhdGUnKTtcclxuICAgICAgICAgICAgaWYgKGJhdGNoPy5pdGVtcy5sZW5ndGgpIHtcclxuICAgICAgICAgICAgICAgIG1lcmdlQmF0Y2hJdGVtcyhiYXRjaC5pdGVtcyk7XHJcbiAgICAgICAgICAgICAgICBzdGF0ZS5mb250QXNzZXRzID0gQXJyYXkuZnJvbShuZXcgTWFwKGJhdGNoLml0ZW1zLmZsYXRNYXAoKGl0ZW0pID0+IGl0ZW0uZG9jdW1lbnQuZm9udEFzc2V0cyA/PyBbXSkubWFwKChmb250KSA9PiBbZm9udC51cmwsIGZvbnRdKSkudmFsdWVzKCkpO1xyXG4gICAgICAgICAgICAgICAgd29ya2Zsb3cuYmF0Y2hSZWFkeSgpO1xyXG4gICAgICAgICAgICAgICAgY29uc3QgYWN0aXZlID0gc2VsZWN0ZWRGcmFtZXMoKVswXSA/PyBiYXRjaEl0ZW1zWzBdO1xyXG4gICAgICAgICAgICAgICAgaWYgKGJhdGNoLnJ1bm5pbmcpIHtcclxuICAgICAgICAgICAgICAgICAgICBhY3RpdmVCYXRjaElkID0gYWN0aXZlLml0ZW0uaWQ7XHJcbiAgICAgICAgICAgICAgICAgICAgT2JqZWN0LmFzc2lnbihzdGF0ZSwgYWN0aXZlLmVkaXRvcik7XHJcbiAgICAgICAgICAgICAgICAgICAgcmVuZGVyVHJlZSgpOyByZW5kZXJGb250TWFwKCk7XHJcbiAgICAgICAgICAgICAgICB9IGVsc2UgYXdhaXQgYWN0aXZhdGVGcmFtZShhY3RpdmUuaXRlbS5pZCk7XHJcbiAgICAgICAgICAgICAgICByZW5kZXJCYXRjaCgpO1xyXG4gICAgICAgICAgICAgICAgaWYgKGJhdGNoLmxhc3RSZXN1bHQpIGNvbXBsZXRlQmF0Y2hQcmVzZW50YXRpb24oYmF0Y2gubGFzdFJlc3VsdCk7XHJcbiAgICAgICAgICAgICAgICBpZiAoYmF0Y2gucnVubmluZykge1xyXG4gICAgICAgICAgICAgICAgICAgIGJhdGNoUHJvZ3Jlc3MgPSBiYXRjaC5ydW5uaW5nOyB3b3JrZmxvdy5iZWdpbignaW1wb3J0Jyk7IHNldEJ1c3kodHJ1ZSk7IHdhdGNoUmVzdG9yZWRCYXRjaCgpO1xyXG4gICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGlmICghc3RhdGUucnVudGltZUNvbXBhdGlibGUpIHtcclxuICAgICAgICAgICAgICAgIHVwZGF0ZVN1bW1hcnkoKTtcclxuICAgICAgICAgICAgICAgIGNvbnN0IGJ1dHRvbiA9IGVsZW1lbnQ8SFRNTEJ1dHRvbkVsZW1lbnQ+KCcjaW1wb3J0LWJ1dHRvbicpO1xyXG4gICAgICAgICAgICAgICAgYnV0dG9uLmNsYXNzTGlzdC5hZGQoJ2lzLWVycm9yJyk7XHJcbiAgICAgICAgICAgICAgICBlbGVtZW50KCcjaW1wb3J0LWJ1dHRvbi1sYWJlbCcpLnRleHRDb250ZW50ID0gJ+ivt+mHjeWQryBDb2Nvcyc7XHJcbiAgICAgICAgICAgICAgICBlbGVtZW50KCcjaW1wb3J0LWJ1dHRvbi1wZXJjZW50JykudGV4dENvbnRlbnQgPSAn4oa7JztcclxuICAgICAgICAgICAgICAgIHNob3dUb2FzdCgn5qOA5rWL5Yiw5pen54mI5Li76L+b56iL5LuN5Zyo6L+Q6KGM77ya6K+35L+d5a2Y6aG555uu5bm25a6M5pW06YeN5ZCvIENvY29zIENyZWF0b3LjgIInLCB0cnVlKTtcclxuICAgICAgICAgICAgfSBlbHNlIHtcclxuICAgICAgICAgICAgICAgIC8vIFJlcGxheSBwZXJzaXN0ZWQgaW4tbWVtb3J5IHJlcG9ydCBpZiBjb21wbGV0aW9uIHByZWNlZGVkIHBhbmVsIHJlYWRpbmVzcy5cclxuICAgICAgICAgICAgICAgIGNvbnN0IHJldmlldyA9IGF3YWl0IHJlcXVlc3Q8SW1wb3J0UmV2aWV3IHwgbnVsbD4oJ2dldC1pbXBvcnQtcmV2aWV3Jyk7XHJcbiAgICAgICAgICAgICAgICBpZiAocmV2aWV3KSB3b3JrZmxvdy5yZW1lbWJlclJldmlldygpO1xyXG4gICAgICAgICAgICAgICAgaWYgKHJldmlldyAmJiAhcmV2aWV3LmNvbmZpcm1lZCAmJiAhYmF0Y2hJdGVtcy5sZW5ndGgpIHtcclxuICAgICAgICAgICAgICAgICAgICB3b3JrZmxvdy5jb21wbGV0ZSh7IHJldmlldyB9KTtcclxuICAgICAgICAgICAgICAgICAgICBpbXBvcnRSZXZpZXdQYW5lbD8ub3BlbihyZXZpZXcpO1xyXG4gICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgfSBjYXRjaCAoZXJyb3IpIHtcclxuICAgICAgICAgICAgc2hvd1RvYXN0KGVycm9yIGluc3RhbmNlb2YgRXJyb3IgPyBlcnJvci5tZXNzYWdlIDogJ+WIneWni+WMluWksei0peOAgicsIHRydWUpO1xyXG4gICAgICAgIH1cclxuICAgIH0sXHJcbiAgICBiZWZvcmVDbG9zZSgpIHt9LFxyXG4gICAgY2xvc2UoKSB7XHJcbiAgICAgICAgaW1wb3J0UmV2aWV3UGFuZWw/LmRpc3Bvc2UoKTtcclxuICAgICAgICBpbXBvcnRSZXZpZXdQYW5lbCA9IG51bGw7XHJcbiAgICAgICAgd29ya2Zsb3cgPSBudWxsO1xyXG4gICAgICAgIHBlbmRpbmdJbXBvcnRSZXZpZXcgPSBudWxsO1xyXG4gICAgICAgIGlmICh0b2FzdFRpbWVyKSBjbGVhclRpbWVvdXQodG9hc3RUaW1lcik7XHJcbiAgICAgICAgaWYgKGltcG9ydEJ1dHRvblJlc2V0VGltZXIpIGNsZWFyVGltZW91dChpbXBvcnRCdXR0b25SZXNldFRpbWVyKTtcclxuICAgICAgICBpZiAoYmF0Y2hSZWNvdmVyeVRpbWVyKSBjbGVhclRpbWVvdXQoYmF0Y2hSZWNvdmVyeVRpbWVyKTtcclxuICAgICAgICBiYXRjaEl0ZW1zID0gW107IGFjdGl2ZUJhdGNoSWQgPSB1bmRlZmluZWQ7IGJhdGNoUmVzdWx0ID0gdW5kZWZpbmVkOyBiYXRjaFByb2dyZXNzID0gdW5kZWZpbmVkO1xyXG4gICAgICAgIGJhdGNoSW1wb3J0UGVuZGluZyA9IGZhbHNlOyBiYXRjaFN5bmNFcnJvciA9IHVuZGVmaW5lZDsgYmF0Y2hTeW5jVGFzayA9IFByb21pc2UucmVzb2x2ZSgpOyBwcmV2aWV3UmV2aXNpb24rKztcclxuICAgICAgICBwcmV2aWV3UmVhZFRhc2sgPSBQcm9taXNlLnJlc29sdmUoKTtcclxuICAgICAgICBwYW5lbEhvc3QgPSBudWxsO1xyXG4gICAgfSxcclxufSk7XHJcbiJdfQ==