"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const fs_1 = require("fs");
const optimization_1 = require("./optimization");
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
        new optimization_1.OptimizationPanel(root(), request, () => state.busy || !!(workflow === null || workflow === void 0 ? void 0 : workflow.pending) || !state.runtimeCompatible);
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
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiaW5kZXguanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyIuLi8uLi8uLi9zb3VyY2UvcGFuZWxzL2RlZmF1bHQvaW5kZXgudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6Ijs7Ozs7QUFBQSwyQkFBa0M7QUFDbEMsaURBQW1EO0FBQ25ELCtCQUE0QjtBQUM1Qix5RUFBZ0Q7QUFDaEQsbURBQW9EO0FBQ3BELHlDQUEyRjtBQUUzRixrREFBMEQ7QUFFMUQsZ0RBQTJFO0FBQzNFLHlEQUFpRjtBQUNqRiwrQ0FBbUQ7QUFDbkQsK0RBQXlFO0FBQ3pFLCtEQUF5RDtBQUN6RCxtREFBZ0Y7QUFDaEYsbUNBV2lCO0FBQ2pCLHVDQVFxQjtBQTZEckIsSUFBSSxTQUFTLEdBQVEsSUFBSSxDQUFDO0FBQzFCLElBQUksaUJBQWlCLEdBQTZCLElBQUksQ0FBQztBQUN2RCxJQUFJLFFBQVEsR0FBeUIsSUFBSSxDQUFDO0FBQzFDLElBQUksbUJBQW1CLEdBQXdCLElBQUksQ0FBQztBQUNwRCxJQUFJLGlCQUFpQixHQUFHLEtBQUssQ0FBQztBQUM5QixJQUFJLFVBQVUsR0FBeUMsSUFBSSxDQUFDO0FBQzVELElBQUksc0JBQXNCLEdBQXlDLElBQUksQ0FBQztBQUN4RSxJQUFJLG9CQUFvQixHQUFrQixPQUFPLENBQUMsT0FBTyxFQUFFLENBQUM7QUFDNUQsSUFBSSxxQkFBeUMsQ0FBQztBQUM5QyxJQUFJLGtCQUFzQyxDQUFDO0FBRzNDLElBQUksVUFBVSxHQUFzQixFQUFFLENBQUM7QUFDdkMsSUFBSSxhQUFpQyxDQUFDO0FBQ3RDLElBQUksV0FBMEMsQ0FBQztBQUMvQyxJQUFJLGFBQXdDLENBQUM7QUFDN0MsSUFBSSxhQUFhLEdBQWtCLE9BQU8sQ0FBQyxPQUFPLEVBQUUsQ0FBQztBQUNyRCxJQUFJLGNBQXVCLENBQUM7QUFDNUIsSUFBSSxrQkFBa0IsR0FBRyxLQUFLLENBQUM7QUFDL0IsSUFBSSxrQkFBa0IsR0FBRyxLQUFLLENBQUM7QUFDL0IsSUFBSSxlQUFlLEdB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SyxDQUFDLE9BQU8sQ0FBQyxDQUFDLENBQUMsUUFBUSxFQUFFLElBQUksQ0FBQyxDQUFDO1FBQ3ZFLENBQUM7SUFDTCxDQUFDO0lBQ0QsV0FBVyxLQUFJLENBQUM7SUFDaEIsS0FBSztRQUNELGlCQUFpQixhQUFqQixpQkFBaUIsdUJBQWpCLGlCQUFpQixDQUFFLE9BQU8sRUFBRSxDQUFDO1FBQzdCLGlCQUFpQixHQUFHLElBQUksQ0FBQztRQUN6QixRQUFRLEdBQUcsSUFBSSxDQUFDO1FBQ2hCLG1CQUFtQixHQUFHLElBQUksQ0FBQztRQUMzQixJQUFJLFVBQVU7WUFBRSxZQUFZLENBQUMsVUFBVSxDQUFDLENBQUM7UUFDekMsSUFBSSxzQkFBc0I7WUFBRSxZQUFZLENBQUMsc0JBQXNCLENBQUMsQ0FBQztRQUNqRSxJQUFJLGtCQUFrQjtZQUFFLFlBQVksQ0FBQyxrQkFBa0IsQ0FBQyxDQUFDO1FBQ3pELFVBQVUsR0FBRyxFQUFFLENBQUM7UUFBQyxhQUFhLEdBQUcsU0FBUyxDQUFDO1FBQUMsV0FBVyxHQUFHLFNBQVMsQ0FBQztRQUFDLGFBQWEsR0FBRyxTQUFTLENBQUM7UUFDL0Ysa0JBQWtCLEdBQUcsS0FBSyxDQUFDO1FBQUMsY0FBYyxHQUFHLFNBQVMsQ0FBQztRQUFDLGFBQWEsR0FBRyxPQUFPLENBQUMsT0FBTyxFQUFFLENBQUM7UUFBQyxlQUFlLEVBQUUsQ0FBQztRQUM3RyxlQUFlLEdBQUcsT0FBTyxDQUFDLE9BQU8sRUFBRSxDQUFDO1FBQ3BDLFNBQVMsR0FBRyxJQUFJLENBQUM7SUFDckIsQ0FBQztDQUNKLENBQUMsQ0FBQyIsInNvdXJjZXNDb250ZW50IjpbImltcG9ydCB7IHJlYWRGaWxlU3luYyB9IGZyb20gJ2ZzJztcclxuaW1wb3J0IHsgT3B0aW1pemF0aW9uUGFuZWwgfSBmcm9tICcuL29wdGltaXphdGlvbic7XHJcbmltcG9ydCB7IGpvaW4gfSBmcm9tICdwYXRoJztcclxuaW1wb3J0IHBhY2thZ2VKU09OIGZyb20gJy4uLy4uLy4uL3BhY2thZ2UuanNvbic7XHJcbmltcG9ydCB7IEltcG9ydFJldmlld1BhbmVsIH0gZnJvbSAnLi9pbXBvcnQtcmV2aWV3JztcclxuaW1wb3J0IHsgUGFuZWxXb3JrZmxvdywgdHlwZSBCYXRjaFdvcmtmbG93Q29udGV4dCwgdHlwZSBXb3JrZmxvd1Jlc3VsdCB9IGZyb20gJy4vd29ya2Zsb3cnO1xyXG5pbXBvcnQgdHlwZSB7IEJhdGNoRnJhbWVJdGVtLCBCYXRjaEltcG9ydEl0ZW1SZXN1bHQsIEJhdGNoSW1wb3J0UmVzdWx0LCBCYXRjaFByb2dyZXNzLCBCYXRjaFNvdXJjZVJlc3VsdCwgQmF0Y2hTdGF0ZSB9IGZyb20gJy4uLy4uL2JhdGNoLXR5cGVzJztcclxuaW1wb3J0IHsgc2FuaXRpemVBc3NldE5hbWUgfSBmcm9tICcuLi8uLi9pbXBvcnRlci9hc3NldHMnO1xyXG5pbXBvcnQgdHlwZSB7IEltcG9ydFJldmlldyB9IGZyb20gJy4uLy4uL2ltcG9ydC1yZXZpZXctbW9kZWwnO1xyXG5pbXBvcnQgeyBmaW5kRm9udEFzc2V0LCB0eXBlIEZvbnRBc3NldE9wdGlvbiB9IGZyb20gJy4uLy4uL2ltcG9ydGVyL2ZvbnRzJztcclxuaW1wb3J0IHsgaXNOb2RlT3ZlcnJpZGVLaW5kLCBub3JtYWxpemVJbXBvcnRBY3Rpb24gfSBmcm9tICcuLi8uLi9pbXBvcnQtYWN0aW9ucyc7XHJcbmltcG9ydCB7IHNhbml0aXplTm9kZU5hbWUgfSBmcm9tICcuLi8uLi9ub2RlLW5hbWUnO1xyXG5pbXBvcnQgeyBub3JtYWxpemVGaWdtYVNsaWNlRGVjaXNpb24gfSBmcm9tICcuLi8uLi9maWdtYS9pbXBvcnQtcGxhbm5lcic7XHJcbmltcG9ydCB7IGhpZGRlbkxheWVySWRzIH0gZnJvbSAnLi4vLi4vaW1wb3J0LXZpc2liaWxpdHknO1xyXG5pbXBvcnQgeyBDT01NT05fTElTVF9QUkVGQUJTLCBjb21tb25MaXN0UHJlZmFiRm9yVXJsIH0gZnJvbSAnLi4vLi4vY29tbW9uLWxpc3QnO1xyXG5pbXBvcnQge1xyXG4gICAgYXBwbHlDb21tb25MaXN0UHJldmlldyxcclxuICAgIGFjdGlvbk9wdGlvbnNGb3JOb2RlLFxyXG4gICAgZGVmYXVsdE5pbmVTbGljZUlkcyxcclxuICAgIGVmZmVjdGl2ZUtpbmRGb3JOb2RlLFxyXG4gICAgaXNWZWN0b3JOb2RlVHlwZSxcclxuICAgIGtpbmRPcHRpb25zRm9yQWN0aW9uLFxyXG4gICAgcmVyZW5kZXJQcmVzZXJ2aW5nU2Nyb2xsLFxyXG4gICAgcmVzb2x2ZUVmZmVjdGl2ZUFjdGlvbnMsXHJcbiAgICBzbWFydEFjdGlvbkZvck5vZGUsXHJcbiAgICBzdHJhdGVneVN1bW1hcnlGb3JOb2RlLFxyXG59IGZyb20gJy4vbW9kZWwnO1xyXG5pbXBvcnQge1xyXG4gICAgREVGQVVMVF9TRVRUSU5HUyxcclxuICAgIHR5cGUgSW1wb3J0QWN0aW9uLFxyXG4gICAgdHlwZSBJbXBvcnRPdmVycmlkZSxcclxuICAgIHR5cGUgSW1wb3J0U2V0dGluZ3MsXHJcbiAgICB0eXBlIE5vZGVLaW5kLFxyXG4gICAgdHlwZSBQcm9ncmVzc0V2ZW50LFxyXG4gICAgdHlwZSBUcmVlTm9kZUR0byxcclxufSBmcm9tICcuLi8uLi90eXBlcyc7XHJcblxyXG5pbnRlcmZhY2UgRG9jdW1lbnREdG8ge1xyXG4gICAgZmlsZUtleTogc3RyaW5nO1xyXG4gICAgZmlsZU5hbWU6IHN0cmluZztcclxuICAgIHNvdXJjZVVybDogc3RyaW5nO1xyXG4gICAgdHJlZTogVHJlZU5vZGVEdG9bXTtcclxuICAgIGZvbnRzOiBzdHJpbmdbXTtcclxuICAgIGZvbnRBc3NldHM/OiBGb250QXNzZXRPcHRpb25bXTtcclxuICAgIG5vZGVPdmVycmlkZXM/OiBJbXBvcnRPdmVycmlkZVtdO1xyXG59XHJcblxyXG5pbnRlcmZhY2UgUm91bmR0cmlwRGV0ZWN0RHRvIHtcclxuICAgIGZpZ21hVmVyc2lvbjogc3RyaW5nO1xyXG4gICAgbWFuYWdlZFJvb3RzOiBBcnJheTx7IG5vZGVJZDogc3RyaW5nOyBuYW1lOiBzdHJpbmc7IHByZWZhYlV1aWQ/OiBzdHJpbmc7IGVycm9yPzogc3RyaW5nIH0+O1xyXG4gICAgc2VsZWN0ZWRSb290SWQ/OiBzdHJpbmc7XHJcbn1cclxuXHJcbmludGVyZmFjZSBSb3VuZHRyaXBQcmV2aWV3RHRvIHtcclxuICAgIHByZXZpZXdUb2tlbj86IHN0cmluZztcclxuICAgIHBhaXJUb2tlbj86IHN0cmluZztcclxuICAgIHBhaXJSZXF1aXJlZDogYm9vbGVhbjtcclxuICAgIHBhaXJFbGlnaWJsZTogYm9vbGVhbjtcclxuICAgIGZpZ21hVmVyc2lvbjogc3RyaW5nO1xyXG4gICAgc3VyZmFjZUlkOiBzdHJpbmc7XHJcbiAgICBwcmVmYWJVdWlkOiBzdHJpbmc7XHJcbiAgICBhc3NldFVybDogc3RyaW5nO1xyXG4gICAgbGVkZ2VyR2VuZXJhdGlvbjogbnVtYmVyO1xyXG4gICAgYmxvY2tlcnM6IHN0cmluZ1tdO1xyXG4gICAgcGxhbjoge1xyXG4gICAgICAgIGFwcGx5OiB1bmtub3duW107XHJcbiAgICAgICAgcHJlc2VydmVDb2NvczogdW5rbm93bltdO1xyXG4gICAgICAgIGNvbnZlcmdlZDogdW5rbm93bltdO1xyXG4gICAgICAgIGNvbmZsaWN0czogdW5rbm93bltdO1xyXG4gICAgICAgIHVuc3VwcG9ydGVkOiB1bmtub3duW107XHJcbiAgICAgICAgcmVhZG9ubHlVbmNoYW5nZWQ6IHVua25vd25bXTtcclxuICAgIH07XHJcbn1cclxuXHJcbmludGVyZmFjZSBQYW5lbFN0YXRlIHtcclxuICAgIGRvY3VtZW50OiBEb2N1bWVudER0byB8IG51bGw7XHJcbiAgICBzZXR0aW5nczogSW1wb3J0U2V0dGluZ3M7XHJcbiAgICBwcmVmZXJyZWRBY3Rpb25zOiBNYXA8c3RyaW5nLCBJbXBvcnRBY3Rpb24+O1xyXG4gICAgYWN0aW9uczogTWFwPHN0cmluZywgSW1wb3J0QWN0aW9uPjtcclxuICAgIGtpbmRzOiBNYXA8c3RyaW5nLCBOb2RlS2luZD47XHJcbiAgICBjb21tb25MaXN0UHJlZmFiczogTWFwPHN0cmluZywgc3RyaW5nPjtcclxuICAgIHJlbmRlcktpbmRzOiBNYXA8c3RyaW5nLCBOb2RlS2luZD47XHJcbiAgICBwYXRjaGVzOiBTZXQ8c3RyaW5nPjtcclxuICAgIGV4cGxpY2l0SWRzOiBTZXQ8c3RyaW5nPjtcclxuICAgIG5hbWVzOiBNYXA8c3RyaW5nLCBzdHJpbmc+O1xyXG4gICAgcmVuYW1lZElkczogU2V0PHN0cmluZz47XHJcbiAgICBkZWZhdWx0czogTWFwPHN0cmluZywgeyBhY3Rpb246IEltcG9ydEFjdGlvbjsga2luZDogTm9kZUtpbmQgfT47XHJcbiAgICBjb2xsYXBzZWQ6IFNldDxzdHJpbmc+O1xyXG4gICAgc3VwcHJlc3NlZDogU2V0PHN0cmluZz47XHJcbiAgICBzZWxlY3RlZElkPzogc3RyaW5nO1xyXG4gICAgc2VhcmNoOiBzdHJpbmc7XHJcbiAgICBidXN5OiBib29sZWFuO1xyXG4gICAgcnVudGltZUNvbXBhdGlibGU6IGJvb2xlYW47XHJcbiAgICBmb250QXNzZXRzOiBGb250QXNzZXRPcHRpb25bXTtcclxufVxyXG5cclxubGV0IHBhbmVsSG9zdDogYW55ID0gbnVsbDtcclxubGV0IGltcG9ydFJldmlld1BhbmVsOiBJbXBvcnRSZXZpZXdQYW5lbCB8IG51bGwgPSBudWxsO1xyXG5sZXQgd29ya2Zsb3c6IFBhbmVsV29ya2Zsb3cgfCBudWxsID0gbnVsbDtcclxubGV0IHBlbmRpbmdJbXBvcnRSZXZpZXc6IEltcG9ydFJldmlldyB8IG51bGwgPSBudWxsO1xyXG5sZXQgZm9yY2VEb2N1bWVudFJlYWQgPSBmYWxzZTtcclxubGV0IHRvYXN0VGltZXI6IFJldHVyblR5cGU8dHlwZW9mIHNldFRpbWVvdXQ+IHwgbnVsbCA9IG51bGw7XHJcbmxldCBpbXBvcnRCdXR0b25SZXNldFRpbWVyOiBSZXR1cm5UeXBlPHR5cGVvZiBzZXRUaW1lb3V0PiB8IG51bGwgPSBudWxsO1xyXG5sZXQgbm9kZU92ZXJyaWRlU2F2ZVRhc2s6IFByb21pc2U8dm9pZD4gPSBQcm9taXNlLnJlc29sdmUoKTtcclxubGV0IHJvdW5kdHJpcFByZXZpZXdUb2tlbjogc3RyaW5nIHwgdW5kZWZpbmVkO1xyXG5sZXQgcm91bmR0cmlwUGFpclRva2VuOiBzdHJpbmcgfCB1bmRlZmluZWQ7XHJcbnR5cGUgRnJhbWVFZGl0b3JTdGF0ZSA9IFBpY2s8UGFuZWxTdGF0ZSwgJ2RvY3VtZW50JyB8ICdwcmVmZXJyZWRBY3Rpb25zJyB8ICdhY3Rpb25zJyB8ICdraW5kcycgfCAnY29tbW9uTGlzdFByZWZhYnMnIHwgJ3JlbmRlcktpbmRzJyB8ICdwYXRjaGVzJyB8ICdleHBsaWNpdElkcycgfCAnbmFtZXMnIHwgJ3JlbmFtZWRJZHMnIHwgJ2RlZmF1bHRzJyB8ICdjb2xsYXBzZWQnIHwgJ3N1cHByZXNzZWQnIHwgJ3NlbGVjdGVkSWQnIHwgJ3NlYXJjaCc+ICYgeyB0cmVlU2Nyb2xsOiBudW1iZXI7IHByZXNldD86IHN0cmluZyB9O1xyXG5pbnRlcmZhY2UgRnJhbWVFZGl0b3JJdGVtIHsgaXRlbTogQmF0Y2hGcmFtZUl0ZW07IGVkaXRvcj86IEZyYW1lRWRpdG9yU3RhdGU7IGNvbmZpZ3VyZWQ6IGJvb2xlYW4gfVxyXG5sZXQgYmF0Y2hJdGVtczogRnJhbWVFZGl0b3JJdGVtW10gPSBbXTtcclxubGV0IGFjdGl2ZUJhdGNoSWQ6IHN0cmluZyB8IHVuZGVmaW5lZDtcclxubGV0IGJhdGNoUmVzdWx0OiBCYXRjaEltcG9ydFJlc3VsdCB8IHVuZGVmaW5lZDtcclxubGV0IGJhdGNoUHJvZ3Jlc3M6IEJhdGNoUHJvZ3Jlc3MgfCB1bmRlZmluZWQ7XHJcbmxldCBiYXRjaFN5bmNUYXNrOiBQcm9taXNlPHZvaWQ+ID0gUHJvbWlzZS5yZXNvbHZlKCk7XHJcbmxldCBiYXRjaFN5bmNFcnJvcjogdW5rbm93bjtcclxubGV0IGJhdGNoSW1wb3J0UGVuZGluZyA9IGZhbHNlO1xyXG5sZXQgYmF0Y2hTdG9wUmVxdWVzdGVkID0gZmFsc2U7XHJcbmxldCBwcmV2aWV3UmV2aXNpb24gPSAwO1xyXG5sZXQgcHJldmlld1JlYWRUYXNrOiBQcm9taXNlPHVua25vd24+ID0gUHJvbWlzZS5yZXNvbHZlKCk7XHJcbmxldCBiYXRjaFJlY292ZXJ5VGltZXI6IFJldHVyblR5cGU8dHlwZW9mIHNldFRpbWVvdXQ+IHwgbnVsbCA9IG51bGw7XHJcblxyXG5jb25zdCBzdGF0ZTogUGFuZWxTdGF0ZSA9IHtcclxuICAgIGRvY3VtZW50OiBudWxsLFxyXG4gICAgc2V0dGluZ3M6IHsgLi4uREVGQVVMVF9TRVRUSU5HUywgbG9jYWxSZXNvdXJjZUZvbGRlcnM6IFtdLCBmb250TWFwOiB7fSB9LFxyXG4gICAgcHJlZmVycmVkQWN0aW9uczogbmV3IE1hcCgpLFxyXG4gICAgYWN0aW9uczogbmV3IE1hcCgpLFxyXG4gICAga2luZHM6IG5ldyBNYXAoKSxcclxuICAgIGNvbW1vbkxpc3RQcmVmYWJzOiBuZXcgTWFwKCksXHJcbiAgICByZW5kZXJLaW5kczogbmV3IE1hcCgpLFxyXG4gICAgcGF0Y2hlczogbmV3IFNldCgpLFxyXG4gICAgZXhwbGljaXRJZHM6IG5ldyBTZXQoKSxcclxuICAgIG5hbWVzOiBuZXcgTWFwKCksXHJcbiAgICByZW5hbWVkSWRzOiBuZXcgU2V0KCksXHJcbiAgICBkZWZhdWx0czogbmV3IE1hcCgpLFxyXG4gICAgY29sbGFwc2VkOiBuZXcgU2V0KCksXHJcbiAgICBzdXBwcmVzc2VkOiBuZXcgU2V0KCksXHJcbiAgICBzZWFyY2g6ICcnLFxyXG4gICAgYnVzeTogZmFsc2UsXHJcbiAgICBydW50aW1lQ29tcGF0aWJsZTogdHJ1ZSxcclxuICAgIGZvbnRBc3NldHM6IFtdLFxyXG59O1xyXG5cclxuZnVuY3Rpb24gaWdub3JlZEhpZGRlbkZyYW1lKGVudHJ5OiBGcmFtZUVkaXRvckl0ZW0pOiBib29sZWFuIHtcclxuICAgIHJldHVybiBzdGF0ZS5zZXR0aW5ncy5pbXBvcnRIaWRkZW5MYXllcnMgPT09IGZhbHNlICYmIGVudHJ5Lml0ZW0uZG9jdW1lbnQudHJlZVswXT8udmlzaWJsZSA9PT0gZmFsc2U7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGF2YWlsYWJsZUZyYW1lcygpOiBGcmFtZUVkaXRvckl0ZW1bXSB7IHJldHVybiBiYXRjaEl0ZW1zLmZpbHRlcigoZW50cnkpID0+ICFpZ25vcmVkSGlkZGVuRnJhbWUoZW50cnkpKTsgfVxyXG5cclxuZnVuY3Rpb24gc2VsZWN0ZWRGcmFtZXMoKTogRnJhbWVFZGl0b3JJdGVtW10geyByZXR1cm4gYXZhaWxhYmxlRnJhbWVzKCkuZmlsdGVyKCh7IGl0ZW0gfSkgPT4gaXRlbS5lbmFibGVkKTsgfVxyXG5cclxuZnVuY3Rpb24gZWRpdG9yU25hcHNob3QoKTogRnJhbWVFZGl0b3JTdGF0ZSB7XHJcbiAgICByZXR1cm4ge1xyXG4gICAgICAgIGRvY3VtZW50OiBzdGF0ZS5kb2N1bWVudCxcclxuICAgICAgICBwcmVmZXJyZWRBY3Rpb25zOiBuZXcgTWFwKHN0YXRlLnByZWZlcnJlZEFjdGlvbnMpLCBhY3Rpb25zOiBuZXcgTWFwKHN0YXRlLmFjdGlvbnMpLFxyXG4gICAgICAgIGtpbmRzOiBuZXcgTWFwKHN0YXRlLmtpbmRzKSwgcGF0Y2hlczogbmV3IFNldChzdGF0ZS5wYXRjaGVzKSwgZXhwbGljaXRJZHM6IG5ldyBTZXQoc3RhdGUuZXhwbGljaXRJZHMpLFxyXG4gICAgICAgIGNvbW1vbkxpc3RQcmVmYWJzOiBuZXcgTWFwKHN0YXRlLmNvbW1vbkxpc3RQcmVmYWJzKSwgcmVuZGVyS2luZHM6IG5ldyBNYXAoc3RhdGUucmVuZGVyS2luZHMpLFxyXG4gICAgICAgIG5hbWVzOiBuZXcgTWFwKHN0YXRlLm5hbWVzKSwgcmVuYW1lZElkczogbmV3IFNldChzdGF0ZS5yZW5hbWVkSWRzKSwgZGVmYXVsdHM6IG5ldyBNYXAoc3RhdGUuZGVmYXVsdHMpLFxyXG4gICAgICAgIGNvbGxhcHNlZDogbmV3IFNldChzdGF0ZS5jb2xsYXBzZWQpLCBzdXBwcmVzc2VkOiBuZXcgU2V0KHN0YXRlLnN1cHByZXNzZWQpLFxyXG4gICAgICAgIHNlbGVjdGVkSWQ6IHN0YXRlLnNlbGVjdGVkSWQsIHNlYXJjaDogc3RhdGUuc2VhcmNoLCB0cmVlU2Nyb2xsOiBlbGVtZW50KCcjdHJlZScpLnNjcm9sbFRvcCxcclxuICAgICAgICBwcmVzZXQ6IEFycmF5LmZyb20ocm9vdCgpLnF1ZXJ5U2VsZWN0b3JBbGw8SFRNTEVsZW1lbnQ+KCdbZGF0YS1wcmVzZXRdJykpLmZpbmQoKGJ1dHRvbikgPT4gYnV0dG9uLmNsYXNzTGlzdC5jb250YWlucygnYWN0aXZlJykpPy5kYXRhc2V0LnByZXNldCxcclxuICAgIH07XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGluaXRpYWxGcmFtZUVkaXRvcihkb2N1bWVudDogRG9jdW1lbnREdG8pOiBGcmFtZUVkaXRvclN0YXRlIHtcclxuICAgIGNvbnN0IGVkaXRvcjogRnJhbWVFZGl0b3JTdGF0ZSA9IHtcclxuICAgICAgICBkb2N1bWVudCwgcHJlZmVycmVkQWN0aW9uczogbmV3IE1hcCgpLCBhY3Rpb25zOiBuZXcgTWFwKCksIGtpbmRzOiBuZXcgTWFwKCksXHJcbiAgICAgICAgY29tbW9uTGlzdFByZWZhYnM6IG5ldyBNYXAoKSwgcmVuZGVyS2luZHM6IG5ldyBNYXAoKSxcclxuICAgICAgICBwYXRjaGVzOiBkZWZhdWx0TmluZVNsaWNlSWRzKGRvY3VtZW50LnRyZWUpLCBleHBsaWNpdElkczogbmV3IFNldCgpLCBuYW1lczogbmV3IE1hcCgpLCByZW5hbWVkSWRzOiBuZXcgU2V0KCksXHJcbiAgICAgICAgZGVmYXVsdHM6IG5ldyBNYXAoKSwgY29sbGFwc2VkOiBuZXcgU2V0KCksIHN1cHByZXNzZWQ6IG5ldyBTZXQoKSwgc2VsZWN0ZWRJZDogZG9jdW1lbnQudHJlZVswXT8uaWQsXHJcbiAgICAgICAgc2VhcmNoOiAnJywgdHJlZVNjcm9sbDogMCwgcHJlc2V0OiAnc21hcnQnLFxyXG4gICAgfTtcclxuICAgIGZvciAoY29uc3Qgbm9kZSBvZiBmbGF0dGVuKGRvY3VtZW50LnRyZWUpKSB7XHJcbiAgICAgICAgY29uc3QgYWN0aW9uID0gc21hcnRBY3Rpb25Gb3JOb2RlKG5vZGUpO1xyXG4gICAgICAgIGVkaXRvci5wcmVmZXJyZWRBY3Rpb25zLnNldChub2RlLmlkLCBhY3Rpb24pOyBlZGl0b3Iua2luZHMuc2V0KG5vZGUuaWQsIG5vZGUua2luZCk7XHJcbiAgICAgICAgZWRpdG9yLmRlZmF1bHRzLnNldChub2RlLmlkLCB7IGFjdGlvbiwga2luZDogbm9kZS5raW5kIH0pOyBlZGl0b3IubmFtZXMuc2V0KG5vZGUuaWQsIG5vZGUubmFtZSk7XHJcbiAgICAgICAgaWYgKGNvbW1vbkxpc3RQcmVmYWJGb3JVcmwobm9kZS5jb21tb25MaXN0UHJlZmFiKSkgZWRpdG9yLmNvbW1vbkxpc3RQcmVmYWJzLnNldChub2RlLmlkLCBub2RlLmNvbW1vbkxpc3RQcmVmYWIhKTtcclxuICAgIH1cclxuICAgIGZvciAoY29uc3Qgb3ZlcnJpZGUgb2YgZG9jdW1lbnQubm9kZU92ZXJyaWRlcyA/PyBbXSkge1xyXG4gICAgICAgIGNvbnN0IG5vZGUgPSBmaW5kTm9kZShvdmVycmlkZS5pZCwgZG9jdW1lbnQudHJlZSk7IGlmICghbm9kZSkgY29udGludWU7XHJcbiAgICAgICAgY29uc3QgbmFtZSA9IHNhbml0aXplTm9kZU5hbWUob3ZlcnJpZGUubmFtZSk7XHJcbiAgICAgICAgaWYgKG5hbWUgJiYgbmFtZSAhPT0gbm9kZS5uYW1lKSB7IGVkaXRvci5uYW1lcy5zZXQobm9kZS5pZCwgbmFtZSk7IGVkaXRvci5yZW5hbWVkSWRzLmFkZChub2RlLmlkKTsgfVxyXG4gICAgICAgIGlmIChvdmVycmlkZS5leHBsaWNpdCkge1xyXG4gICAgICAgICAgICBjb25zdCBjb21tb25MaXN0ID0gY29tbW9uTGlzdFByZWZhYkZvclVybChvdmVycmlkZS5jb21tb25MaXN0UHJlZmFiKTtcclxuICAgICAgICAgICAgaWYgKGNvbW1vbkxpc3QpIGVkaXRvci5jb21tb25MaXN0UHJlZmFicy5zZXQobm9kZS5pZCwgY29tbW9uTGlzdC51cmwpO1xyXG4gICAgICAgICAgICBlZGl0b3IucHJlZmVycmVkQWN0aW9ucy5zZXQobm9kZS5pZCwgc2FmZUFjdGlvbihub2RlLCBvdmVycmlkZS5hY3Rpb24sIG92ZXJyaWRlLmtpbmQgPT09ICdjb21tb25MaXN0JyAmJiBCb29sZWFuKGNvbW1vbkxpc3QpKSk7XHJcbiAgICAgICAgICAgIGVkaXRvci5raW5kcy5zZXQobm9kZS5pZCwgY29tbW9uTGlzdCAmJiBvdmVycmlkZS5hY3Rpb24gIT09ICdnZW5lcmF0ZScgPyAnY29tbW9uTGlzdCdcclxuICAgICAgICAgICAgICAgIDogb3ZlcnJpZGUuYWN0aW9uID09PSAnZW1wdHknID8gbm9kZS5raW5kIDogb3ZlcnJpZGUua2luZCk7XHJcbiAgICAgICAgICAgIGlmIChvdmVycmlkZS5hY3Rpb24gPT09ICdyZW5kZXInKSBlZGl0b3IucmVuZGVyS2luZHMuc2V0KG5vZGUuaWQsIG92ZXJyaWRlLmtpbmQgPT09ICdidXR0b24nID8gJ2J1dHRvbicgOiAnc3ByaXRlJyk7XHJcbiAgICAgICAgICAgIGlmIChub2RlLnBhdGNoQ2FuZGlkYXRlKSBlZGl0b3IucGF0Y2hlcy5hZGQobm9kZS5pZCk7IGVsc2UgZWRpdG9yLnBhdGNoZXMuZGVsZXRlKG5vZGUuaWQpO1xyXG4gICAgICAgICAgICBlZGl0b3IuZXhwbGljaXRJZHMuYWRkKG5vZGUuaWQpOyBlZGl0b3IucHJlc2V0ID0gdW5kZWZpbmVkO1xyXG4gICAgICAgIH1cclxuICAgIH1cclxuICAgIGNvbnN0IHByZXZpZXcgPSBjb21tb25MaXN0UHJldmlldyhlZGl0b3IpO1xyXG4gICAgZWRpdG9yLnBhdGNoZXMgPSBkZWZhdWx0TmluZVNsaWNlSWRzKHByZXZpZXcudHJlZSk7XHJcbiAgICBjb25zdCBlZmZlY3RpdmUgPSByZXNvbHZlRWZmZWN0aXZlQWN0aW9ucyhwcmV2aWV3LnRyZWUsIHByZXZpZXcucHJlZmVycmVkQWN0aW9ucywgZWRpdG9yLnBhdGNoZXMsIGVkaXRvci5leHBsaWNpdElkcywgZWRpdG9yLnJlbmFtZWRJZHMsXHJcbiAgICAgICAgc3RhdGUuc2V0dGluZ3MuaW1wb3J0SGlkZGVuTGF5ZXJzICE9PSBmYWxzZSk7XHJcbiAgICBlZGl0b3IuYWN0aW9ucyA9IGVmZmVjdGl2ZS5hY3Rpb25zOyBlZGl0b3Iuc3VwcHJlc3NlZCA9IGVmZmVjdGl2ZS5zdXBwcmVzc2VkO1xyXG4gICAgcmV0dXJuIGVkaXRvcjtcclxufVxyXG5cclxuZnVuY3Rpb24gcmVtZW1iZXJBY3RpdmVGcmFtZSgpOiB2b2lkIHtcclxuICAgIGNvbnN0IGFjdGl2ZSA9IGJhdGNoSXRlbXMuZmluZCgoeyBpdGVtIH0pID0+IGl0ZW0uaWQgPT09IGFjdGl2ZUJhdGNoSWQpO1xyXG4gICAgaWYgKGFjdGl2ZSkgYWN0aXZlLmVkaXRvciA9IGVkaXRvclNuYXBzaG90KCk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGZyYW1lTmFtZShlbnRyeTogRnJhbWVFZGl0b3JJdGVtKTogc3RyaW5nIHtcclxuICAgIGNvbnN0IGVkaXRvciA9IGVudHJ5Lml0ZW0uaWQgPT09IGFjdGl2ZUJhdGNoSWQgPyBzdGF0ZSA6IGVudHJ5LmVkaXRvcjtcclxuICAgIHJldHVybiBlZGl0b3I/Lm5hbWVzLmdldChlbnRyeS5pdGVtLnJvb3RJZCkgPz8gZW50cnkuaXRlbS5kb2N1bWVudC5ub2RlT3ZlcnJpZGVzPy5maW5kKChvdmVycmlkZSkgPT4gb3ZlcnJpZGUuaWQgPT09IGVudHJ5Lml0ZW0ucm9vdElkKT8ubmFtZSA/PyBlbnRyeS5pdGVtLm5hbWU7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGJhdGNoQ29uZmxpY3RzKCk6IFNldDxzdHJpbmc+IHtcclxuICAgIGNvbnN0IG5hbWVzID0gbmV3IE1hcDxzdHJpbmcsIHN0cmluZ1tdPigpO1xyXG4gICAgZm9yIChjb25zdCBlbnRyeSBvZiBzZWxlY3RlZEZyYW1lcygpKSB7XHJcbiAgICAgICAgY29uc3Qga2V5ID0gc2FuaXRpemVBc3NldE5hbWUoZnJhbWVOYW1lKGVudHJ5KSkudG9Mb2NhbGVMb3dlckNhc2UoKTtcclxuICAgICAgICBuYW1lcy5zZXQoa2V5LCBbLi4uKG5hbWVzLmdldChrZXkpID8/IFtdKSwgZW50cnkuaXRlbS5pZF0pO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIG5ldyBTZXQoQXJyYXkuZnJvbShuYW1lcy52YWx1ZXMoKSkuZmlsdGVyKChpZHMpID0+IGlkcy5sZW5ndGggPiAxKS5mbGF0KCkpO1xyXG59XHJcblxyXG5mdW5jdGlvbiBiYXRjaENvbnRleHQoKTogQmF0Y2hXb3JrZmxvd0NvbnRleHQgfCB1bmRlZmluZWQge1xyXG4gICAgaWYgKCFiYXRjaEl0ZW1zLmxlbmd0aCkgcmV0dXJuIHVuZGVmaW5lZDtcclxuICAgIGxldCBub2RlcyA9IDA7XHJcbiAgICBsZXQgc2VsZWN0ZWROb2RlcyA9IDA7XHJcbiAgICBmb3IgKGNvbnN0IGVudHJ5IG9mIHNlbGVjdGVkRnJhbWVzKCkpIHtcclxuICAgICAgICBjb25zdCBlZGl0b3IgPSBlbnRyeS5pdGVtLmlkID09PSBhY3RpdmVCYXRjaElkID8gc3RhdGUgOiBlbnRyeS5lZGl0b3I7XHJcbiAgICAgICAgY29uc3QgYWxsID0gZmxhdHRlbihlbnRyeS5pdGVtLmRvY3VtZW50LnRyZWUpO1xyXG4gICAgICAgIG5vZGVzICs9IGFsbC5sZW5ndGg7XHJcbiAgICAgICAgc2VsZWN0ZWROb2RlcyArPSBhbGwuZmlsdGVyKChub2RlKSA9PiAoZWRpdG9yPy5hY3Rpb25zLmdldChub2RlLmlkKSA/PyBub2RlLmFjdGlvbikgIT09ICdpZ25vcmUnKS5sZW5ndGg7XHJcbiAgICB9XHJcbiAgICByZXR1cm4ge1xyXG4gICAgICAgIGNvdW50OiBzZWxlY3RlZEZyYW1lcygpLmxlbmd0aCwgdG90YWw6IGF2YWlsYWJsZUZyYW1lcygpLmxlbmd0aCwgbm9kZXMsIHNlbGVjdGVkTm9kZXMsXHJcbiAgICAgICAgY29uZmxpY3RzOiBiYXRjaENvbmZsaWN0cygpLnNpemUgPiAwLFxyXG4gICAgICAgIC4uLihiYXRjaFJlc3VsdCA/IHsgcmVzdWx0OiB7XHJcbiAgICAgICAgICAgIHN1Y2Nlc3M6IGJhdGNoUmVzdWx0Lml0ZW1zLmZpbHRlcigoaXRlbSkgPT4gaXRlbS5zdGF0dXMgPT09ICdzdWNjZXNzJykubGVuZ3RoLFxyXG4gICAgICAgICAgICBmYWlsZWQ6IGJhdGNoUmVzdWx0Lml0ZW1zLmZpbHRlcigoaXRlbSkgPT4gaXRlbS5zdGF0dXMgPT09ICdmYWlsZWQnKS5sZW5ndGgsXHJcbiAgICAgICAgICAgIHBlbmRpbmc6IGJhdGNoUmVzdWx0Lml0ZW1zLmZpbHRlcigoaXRlbSkgPT4gaXRlbS5zdGF0dXMgPT09ICdwZW5kaW5nJykubGVuZ3RoLFxyXG4gICAgICAgICAgICBzdG9wcGVkOiBiYXRjaFJlc3VsdC5zdG9wcGVkLFxyXG4gICAgICAgIH0gfSA6IHt9KSxcclxuICAgIH07XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGJhdGNoRm9udHMoKTogc3RyaW5nW10ge1xyXG4gICAgaWYgKGJhdGNoSXRlbXMubGVuZ3RoKSByZXR1cm4gQXJyYXkuZnJvbShuZXcgU2V0KHNlbGVjdGVkRnJhbWVzKCkuZmxhdE1hcCgoeyBpdGVtIH0pID0+IGl0ZW0uZG9jdW1lbnQuZm9udHMpKSk7XHJcbiAgICBpZiAoc3RhdGUuc2V0dGluZ3MuaW1wb3J0SGlkZGVuTGF5ZXJzID09PSBmYWxzZSAmJiBzdGF0ZS5kb2N1bWVudD8udHJlZS5ldmVyeSgobm9kZSkgPT4gbm9kZS52aXNpYmxlID09PSBmYWxzZSkpIHJldHVybiBbXTtcclxuICAgIHJldHVybiBzdGF0ZS5kb2N1bWVudD8uZm9udHMgPz8gW107XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHN5bmNCYXRjaEl0ZW1zKHByZWNlZGluZ1ByZXZpZXc6IFByb21pc2U8dW5rbm93bj4gPSBwcmV2aWV3UmVhZFRhc2spOiBQcm9taXNlPHZvaWQ+IHtcclxuICAgIGNvbnN0IGl0ZW1zID0gYmF0Y2hJdGVtcy5tYXAoKHsgaXRlbSB9KSA9PiAoeyBpZDogaXRlbS5pZCwgZW5hYmxlZDogaXRlbS5lbmFibGVkIH0pKTtcclxuICAgIGJhdGNoU3luY1Rhc2sgPSBiYXRjaFN5bmNUYXNrLmNhdGNoKCgpID0+IHVuZGVmaW5lZCkudGhlbihhc3luYyAoKSA9PiB7XHJcbiAgICAgICAgYXdhaXQgcHJlY2VkaW5nUHJldmlldy5jYXRjaCgoKSA9PiB1bmRlZmluZWQpO1xyXG4gICAgICAgIGF3YWl0IHJlcXVlc3QoJ3N5bmMtYmF0Y2gtaXRlbXMnLCBpdGVtcyk7XHJcbiAgICAgICAgYmF0Y2hTeW5jRXJyb3IgPSB1bmRlZmluZWQ7XHJcbiAgICB9KS5jYXRjaCgoZXJyb3IpID0+IHtcclxuICAgICAgICBiYXRjaFN5bmNFcnJvciA9IGVycm9yO1xyXG4gICAgICAgIHNob3dUb2FzdChlcnJvck1lc3NhZ2UoZXJyb3IsICfnlYzpnaLliJfooajkv53lrZjlpLHotKXvvIzor7fph43or5XjgIInKSwgdHJ1ZSk7XHJcbiAgICB9KTtcclxuICAgIHJldHVybiBiYXRjaFN5bmNUYXNrO1xyXG59XHJcblxyXG5hc3luYyBmdW5jdGlvbiB3YWl0Rm9yQmF0Y2hMaXN0UmVhZHkoKTogUHJvbWlzZTx2b2lkPiB7XHJcbiAgICAvLyBTbmFwc2hvdCBib3RoIGRlcGVuZGVuY2llcyBiZWZvcmUgd2FpdGluZy4gTGF0ZXIgcHJldmlld3MgbWF5IHRoZW1zZWx2ZXNcclxuICAgIC8vIHdhaXQgZm9yIGEgbmV3bHkgcXVldWVkIHN5bmMsIHNvIG5ldmVyIG1ha2UgdGhhdCBzeW5jIGRlcGVuZCBvbiB0aGVtLlxyXG4gICAgY29uc3QgcHJlY2VkaW5nU3luYyA9IGJhdGNoU3luY1Rhc2s7XHJcbiAgICBjb25zdCBwcmVjZWRpbmdQcmV2aWV3ID0gcHJldmlld1JlYWRUYXNrO1xyXG4gICAgYXdhaXQgcHJlY2VkaW5nU3luYztcclxuICAgIGF3YWl0IHByZWNlZGluZ1ByZXZpZXcuY2F0Y2goKCkgPT4gdW5kZWZpbmVkKTtcclxuICAgIGlmIChiYXRjaFN5bmNFcnJvcikge1xyXG4gICAgICAgIGNvbnN0IHByZXZpb3VzTWVzc2FnZSA9IGVycm9yTWVzc2FnZShiYXRjaFN5bmNFcnJvciwgJ+eVjOmdouWIl+ihqOS/neWtmOWksei0pe+8jOivt+mHjeivleOAgicpO1xyXG4gICAgICAgIC8vIEEgZmFpbGVkIHNhdmUgbGVhdmVzIHRoZSBvcHRpbWlzdGljIGxpc3QgdW5jb25maXJtZWQuIFJldHJ5IGl0cyBsYXRlc3RcclxuICAgICAgICAvLyBjb250ZW50cyBvbmNlOyBvbmx5IGEgc3VjY2Vzc2Z1bCBiYWNrZW5kIGFja25vd2xlZGdlbWVudCBjbGVhcnMgaXQuXHJcbiAgICAgICAgYXdhaXQgc3luY0JhdGNoSXRlbXMocHJlY2VkaW5nUHJldmlldyk7XHJcbiAgICAgICAgaWYgKGJhdGNoU3luY0Vycm9yKSB0aHJvdyBiYXRjaFN5bmNFcnJvcjtcclxuICAgICAgICBpZiAoZWxlbWVudCgnI3dvcmtmbG93LWVycm9yLW1lc3NhZ2UnKS50ZXh0Q29udGVudCA9PT0gcHJldmlvdXNNZXNzYWdlKSB3b3JrZmxvdz8uY2xlYXJFcnJvcigpO1xyXG4gICAgICAgIGlmIChlbGVtZW50KCcjdG9hc3QnKS50ZXh0Q29udGVudCA9PT0gcHJldmlvdXNNZXNzYWdlKSBzaG93VG9hc3QoJ+eVjOmdouWIl+ihqOW3suWQjOatpe+8jOWPr+S7pee7p+e7reOAgicpO1xyXG4gICAgfVxyXG59XHJcblxyXG5mdW5jdGlvbiBiYXRjaEVsZW1lbnQ8SyBleHRlbmRzIGtleW9mIEhUTUxFbGVtZW50VGFnTmFtZU1hcD4odGFnOiBLLCB0ZXh0ID0gJycsIGNsYXNzTmFtZSA9ICcnKTogSFRNTEVsZW1lbnRUYWdOYW1lTWFwW0tdIHtcclxuICAgIGNvbnN0IHZhbHVlID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCh0YWcpO1xyXG4gICAgdmFsdWUudGV4dENvbnRlbnQgPSB0ZXh0O1xyXG4gICAgdmFsdWUuY2xhc3NOYW1lID0gY2xhc3NOYW1lO1xyXG4gICAgcmV0dXJuIHZhbHVlO1xyXG59XHJcblxyXG5mdW5jdGlvbiBiYXRjaEJ1dHRvbih0ZXh0OiBzdHJpbmcsIGFjdGlvbjogKCkgPT4gdm9pZCwgY2xhc3NOYW1lID0gJ3RleHQtYnV0dG9uJyk6IEhUTUxCdXR0b25FbGVtZW50IHtcclxuICAgIGNvbnN0IGJ1dHRvbiA9IGJhdGNoRWxlbWVudCgnYnV0dG9uJywgdGV4dCwgY2xhc3NOYW1lKTtcclxuICAgIGJ1dHRvbi50eXBlID0gJ2J1dHRvbic7XHJcbiAgICBidXR0b24uZGlzYWJsZWQgPSBzdGF0ZS5idXN5O1xyXG4gICAgYnV0dG9uLm9uY2xpY2sgPSBhY3Rpb247XHJcbiAgICByZXR1cm4gYnV0dG9uO1xyXG59XHJcblxyXG5mdW5jdGlvbiByZW5kZXJCYXRjaCgpOiB2b2lkIHtcclxuICAgIGNvbnN0IGVuYWJsZWQgPSBiYXRjaEl0ZW1zLmxlbmd0aCA+IDA7XHJcbiAgICBlbGVtZW50KCcjYmF0Y2gtc291cmNlLXJlZ2lvbicpLmhpZGRlbiA9ICFlbmFibGVkO1xyXG4gICAgZWxlbWVudCgnI2JhdGNoLWZyYW1lLXJlZ2lvbicpLmhpZGRlbiA9ICFlbmFibGVkO1xyXG4gICAgZWxlbWVudCgnI2JhdGNoLXRhcmdldC1yZWdpb24nKS5oaWRkZW4gPSAhZW5hYmxlZDtcclxuICAgIGVsZW1lbnQoJyNiYXRjaC1yZXN1bHQtcmVnaW9uJykuaGlkZGVuID0gIWVuYWJsZWQgfHwgKCFiYXRjaFJlc3VsdCAmJiAhYmF0Y2hQcm9ncmVzcyk7XHJcbiAgICBjb25zdCBnZW5lcmljUmV2aWV3ID0gcm9vdCgpLnF1ZXJ5U2VsZWN0b3I8SFRNTEVsZW1lbnQ+KCcucmVzdWx0LXJldmlldycpO1xyXG4gICAgaWYgKGdlbmVyaWNSZXZpZXcpIGdlbmVyaWNSZXZpZXcuaGlkZGVuID0gZW5hYmxlZDtcclxuICAgIGVsZW1lbnQoJyNwcmVzZXQtc2NvcGUnKS50ZXh0Q29udGVudCA9IGVuYWJsZWQgPyAn5LuF5L2c55So5LqO5b2T5YmN55WM6Z2iJyA6ICfkvZznlKjkuo7lhajpg6joioLngrknO1xyXG4gICAgY29uc3QgYXZhaWxhYmxlID0gYXZhaWxhYmxlRnJhbWVzKCk7XHJcbiAgICBjb25zdCBoaWRkZW5Db3VudCA9IGJhdGNoSXRlbXMubGVuZ3RoIC0gYXZhaWxhYmxlLmxlbmd0aDtcclxuICAgIGVsZW1lbnQoJyNiYXRjaC1zZWxlY3RlZC1jb3VudCcpLnRleHRDb250ZW50ID0gYOW3sumAiSAke3NlbGVjdGVkRnJhbWVzKCkubGVuZ3RofSAvICR7YXZhaWxhYmxlLmxlbmd0aH1gXHJcbiAgICAgICAgKyAoaGlkZGVuQ291bnQgPyBgIMK3ICR7aGlkZGVuQ291bnR9IOS4qumakOiXj+eVjOmdouacrOasoeW/veeVpWAgOiAnJyk7XHJcbiAgICBlbGVtZW50PEhUTUxCdXR0b25FbGVtZW50PignI2JhdGNoLXRvZ2dsZS1hbGwnKS50ZXh0Q29udGVudCA9IGF2YWlsYWJsZS5sZW5ndGggJiYgc2VsZWN0ZWRGcmFtZXMoKS5sZW5ndGggPT09IGF2YWlsYWJsZS5sZW5ndGggPyAn5Y+W5raI5YWo6YCJJyA6ICflhajpgIknO1xyXG4gICAgZWxlbWVudDxIVE1MQnV0dG9uRWxlbWVudD4oJyNiYXRjaC10b2dnbGUtYWxsJykuZGlzYWJsZWQgPSBzdGF0ZS5idXN5IHx8IGF2YWlsYWJsZS5sZW5ndGggPT09IDA7XHJcbiAgICBjb25zdCBsaXN0ID0gZWxlbWVudCgnI2JhdGNoLXNvdXJjZS1saXN0Jyk7XHJcbiAgICBjb25zdCB0YWJzID0gZWxlbWVudCgnI2JhdGNoLWZyYW1lLXRhYnMnKTtcclxuICAgIGNvbnN0IHRhcmdldHMgPSBlbGVtZW50KCcjYmF0Y2gtdGFyZ2V0LWxpc3QnKTtcclxuICAgIGxpc3QucmVwbGFjZUNoaWxkcmVuKCk7IHRhYnMucmVwbGFjZUNoaWxkcmVuKCk7IHRhcmdldHMucmVwbGFjZUNoaWxkcmVuKCk7XHJcbiAgICBjb25zdCBjb25mbGljdHMgPSBiYXRjaENvbmZsaWN0cygpO1xyXG4gICAgZm9yIChjb25zdCBlbnRyeSBvZiBiYXRjaEl0ZW1zKSB7XHJcbiAgICAgICAgY29uc3QgeyBpdGVtIH0gPSBlbnRyeTtcclxuICAgICAgICBjb25zdCBoaWRkZW5JZ25vcmVkID0gaWdub3JlZEhpZGRlbkZyYW1lKGVudHJ5KTtcclxuICAgICAgICBjb25zdCByb3cgPSBiYXRjaEVsZW1lbnQoJ2RpdicsICcnLCBgYmF0Y2gtaXRlbSR7aXRlbS5lbmFibGVkICYmICFoaWRkZW5JZ25vcmVkID8gJycgOiAnIGlzLWRpc2FibGVkJ31gKTtcclxuICAgICAgICBjb25zdCBjaGVja2VkID0gYmF0Y2hFbGVtZW50KCdpbnB1dCcpO1xyXG4gICAgICAgIGNoZWNrZWQudHlwZSA9ICdjaGVja2JveCc7IGNoZWNrZWQuY2hlY2tlZCA9IGl0ZW0uZW5hYmxlZCAmJiAhaGlkZGVuSWdub3JlZDsgY2hlY2tlZC5kaXNhYmxlZCA9IHN0YXRlLmJ1c3kgfHwgaGlkZGVuSWdub3JlZDtcclxuICAgICAgICBjaGVja2VkLmRhdGFzZXQuYmF0Y2hDaGVja2VkID0gaXRlbS5pZDtcclxuICAgICAgICBjaGVja2VkLnNldEF0dHJpYnV0ZSgnYXJpYS1sYWJlbCcsIGDlr7zlhaUgJHtmcmFtZU5hbWUoZW50cnkpfWApO1xyXG4gICAgICAgIGNoZWNrZWQub25jaGFuZ2UgPSAoKSA9PiB7XHJcbiAgICAgICAgICAgIGlmIChzdGF0ZS5idXN5IHx8IGhpZGRlbklnbm9yZWQpIHJldHVybjtcclxuICAgICAgICAgICAgaXRlbS5lbmFibGVkID0gY2hlY2tlZC5jaGVja2VkO1xyXG4gICAgICAgICAgICBzeW5jQmF0Y2hJdGVtcygpO1xyXG4gICAgICAgICAgICByZW5kZXJCYXRjaCgpOyByZW5kZXJGb250TWFwKCk7IHdvcmtmbG93Py5yZW5kZXIoKTtcclxuICAgICAgICAgICAgaWYgKGFjdGl2ZUJhdGNoSWQgPT09IGl0ZW0uaWQgJiYgIWl0ZW0uZW5hYmxlZCAmJiBzZWxlY3RlZEZyYW1lcygpLmxlbmd0aCkgdm9pZCBhY3RpdmF0ZUZyYW1lKHNlbGVjdGVkRnJhbWVzKClbMF0uaXRlbS5pZCk7XHJcbiAgICAgICAgfTtcclxuICAgICAgICBjb25zdCBjb3B5ID0gYmF0Y2hFbGVtZW50KCdkaXYnLCAnJywgJ2JhdGNoLWl0ZW0tY29weScpO1xyXG4gICAgICAgIGNvbnN0IHRpdGxlID0gYmF0Y2hFbGVtZW50KCdkaXYnLCAnJywgJ2JhdGNoLWl0ZW0tdGl0bGUnKTtcclxuICAgICAgICB0aXRsZS5hcHBlbmQoYmF0Y2hFbGVtZW50KCdzcGFuJywgZnJhbWVOYW1lKGVudHJ5KSksIGJhdGNoRWxlbWVudCgnc3BhbicsIGVudHJ5LmNvbmZpZ3VyZWQgPyAn5bey6YWN572uJyA6ICfmmbrog73pu5jorqQnLCBgYmFkZ2Uke2VudHJ5LmNvbmZpZ3VyZWQgPyAnJyA6ICcgc3VidGxlJ31gKSk7XHJcbiAgICAgICAgaWYgKGhpZGRlbklnbm9yZWQpIHRpdGxlLmFwcGVuZChiYXRjaEVsZW1lbnQoJ3NwYW4nLCAn6ZqQ6JePIMK3IOacrOasoeW/veeVpScsICdiYWRnZSBzdWJ0bGUnKSk7XHJcbiAgICAgICAgaWYgKGNvbmZsaWN0cy5oYXMoaXRlbS5pZCkpIHRpdGxlLmFwcGVuZChiYXRjaEVsZW1lbnQoJ3NwYW4nLCAn5ZCN56ew5Yay56qBJywgJ2JhdGNoLXN0YXR1cy1mYWlsZWQnKSk7XHJcbiAgICAgICAgY29weS5hcHBlbmQodGl0bGUsIGJhdGNoRWxlbWVudCgnZGl2JywgYCR7aXRlbS5zZWN0aW9uTmFtZSA/IGAke2l0ZW0uc2VjdGlvbk5hbWV9IC8gYCA6ICcnfSR7aXRlbS5kb2N1bWVudC5maWxlTmFtZX0gwrcgJHtmbGF0dGVuKGl0ZW0uZG9jdW1lbnQudHJlZSkubGVuZ3RofSDoioLngrlgLCAnYmF0Y2gtaXRlbS1tZXRhJykpO1xyXG4gICAgICAgIGNvbnN0IGFjdGlvbnMgPSBiYXRjaEVsZW1lbnQoJ2RpdicsICcnLCAnYmF0Y2gtaXRlbS1hY3Rpb25zJyk7XHJcbiAgICAgICAgY29uc3QgY29uZmlndXJlID0gYmF0Y2hCdXR0b24oaGlkZGVuSWdub3JlZCA/ICflhYHorrjlr7zlhaXpmpDol4/lm77lsYInIDogJ+iwg+aVtOiKgueCuScsICgpID0+IHtcclxuICAgICAgICAgICAgaWYgKGhpZGRlbklnbm9yZWQpIHsgdm9pZCBzZXRJbXBvcnRIaWRkZW5MYXllcnModHJ1ZSk7IHJldHVybjsgfVxyXG4gICAgICAgICAgICBpZiAoIWl0ZW0uZW5hYmxlZCkgeyBpdGVtLmVuYWJsZWQgPSB0cnVlOyBzeW5jQmF0Y2hJdGVtcygpOyB9XHJcbiAgICAgICAgICAgIHZvaWQgYWN0aXZhdGVGcmFtZShpdGVtLmlkLCB0cnVlKTtcclxuICAgICAgICB9KTtcclxuICAgICAgICBpZiAoaGlkZGVuSWdub3JlZCkgY29uZmlndXJlLnRpdGxlID0gJ+S7heS/ruaUueWvvOWFpemAiemhue+8jOS4jeaUueWPmCBGaWdtYSDlm77lsYLnmoTmmL7pmpDvvJvlt7LmnIkgUHJlZmFiIOS4jeS8muWIoOmZpCc7XHJcbiAgICAgICAgY29uZmlndXJlLmRhdGFzZXQuYmF0Y2hDb25maWd1cmUgPSBpdGVtLmlkO1xyXG4gICAgICAgIGNvbnN0IHJlbW92ZSA9IGJhdGNoQnV0dG9uKCfDlycsICgpID0+IHtcclxuICAgICAgICAgICAgaWYgKHN0YXRlLmJ1c3kpIHJldHVybjtcclxuICAgICAgICAgICAgcmVtZW1iZXJBY3RpdmVGcmFtZSgpO1xyXG4gICAgICAgICAgICBiYXRjaEl0ZW1zID0gYmF0Y2hJdGVtcy5maWx0ZXIoKGNhbmRpZGF0ZSkgPT4gY2FuZGlkYXRlLml0ZW0uaWQgIT09IGl0ZW0uaWQpO1xyXG4gICAgICAgICAgICBsZXQgbmV4dElkOiBzdHJpbmcgfCB1bmRlZmluZWQ7XHJcbiAgICAgICAgICAgIGlmIChhY3RpdmVCYXRjaElkID09PSBpdGVtLmlkKSB7XHJcbiAgICAgICAgICAgICAgICBhY3RpdmVCYXRjaElkID0gdW5kZWZpbmVkO1xyXG4gICAgICAgICAgICAgICAgaWYgKHNlbGVjdGVkRnJhbWVzKCkubGVuZ3RoKSBuZXh0SWQgPSBzZWxlY3RlZEZyYW1lcygpWzBdLml0ZW0uaWQ7XHJcbiAgICAgICAgICAgICAgICBlbHNlIGlmIChiYXRjaEl0ZW1zLmxlbmd0aCkgbmV4dElkID0gYmF0Y2hJdGVtc1swXS5pdGVtLmlkO1xyXG4gICAgICAgICAgICAgICAgZWxzZSB7IHN0YXRlLmRvY3VtZW50ID0gbnVsbDsgcmVuZGVyVHJlZSgpOyB3b3JrZmxvdz8uYmF0Y2hSZWFkeSgpOyB9XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgc3luY0JhdGNoSXRlbXMoKTtcclxuICAgICAgICAgICAgaWYgKG5leHRJZCkgdm9pZCBhY3RpdmF0ZUZyYW1lKG5leHRJZCk7XHJcbiAgICAgICAgICAgIHJlbmRlckJhdGNoKCk7IHJlbmRlckZvbnRNYXAoKTsgd29ya2Zsb3c/LnJlbmRlcigpO1xyXG4gICAgICAgIH0sICdpY29uLWJ1dHRvbicpO1xyXG4gICAgICAgIHJlbW92ZS5kYXRhc2V0LmJhdGNoUmVtb3ZlID0gaXRlbS5pZDsgcmVtb3ZlLnNldEF0dHJpYnV0ZSgnYXJpYS1sYWJlbCcsIGDnp7vpmaQgJHtmcmFtZU5hbWUoZW50cnkpfWApO1xyXG4gICAgICAgIGFjdGlvbnMuYXBwZW5kKGNvbmZpZ3VyZSwgcmVtb3ZlKTsgcm93LmFwcGVuZChjaGVja2VkLCBjb3B5LCBhY3Rpb25zKTsgbGlzdC5hcHBlbmQocm93KTtcclxuICAgICAgICBpZiAoIWl0ZW0uZW5hYmxlZCB8fCBoaWRkZW5JZ25vcmVkKSBjb250aW51ZTtcclxuICAgICAgICBjb25zdCB0YWIgPSBiYXRjaEJ1dHRvbignJywgKCkgPT4geyB2b2lkIGFjdGl2YXRlRnJhbWUoaXRlbS5pZCk7IH0sICdiYXRjaC1mcmFtZS10YWInKTtcclxuICAgICAgICB0YWIuZGF0YXNldC5iYXRjaEZyYW1lID0gaXRlbS5pZDsgdGFiLnNldEF0dHJpYnV0ZSgncm9sZScsICd0YWInKTsgdGFiLnNldEF0dHJpYnV0ZSgnYXJpYS1zZWxlY3RlZCcsIFN0cmluZyhhY3RpdmVCYXRjaElkID09PSBpdGVtLmlkKSk7XHJcbiAgICAgICAgdGFiLmFwcGVuZChiYXRjaEVsZW1lbnQoJ3N0cm9uZycsIGZyYW1lTmFtZShlbnRyeSkpLCBiYXRjaEVsZW1lbnQoJ3NtYWxsJywgZW50cnkuY29uZmlndXJlZCA/ICflt7LphY3nva4gwrcg6Ieq5Yqo5L+d55WZJyA6ICfmmbrog73pu5jorqQnKSk7XHJcbiAgICAgICAgdGFicy5hcHBlbmQodGFiKTtcclxuICAgICAgICBjb25zdCB0YXJnZXQgPSBiYXRjaEVsZW1lbnQoJ2xhYmVsJywgJycsIGBiYXRjaC10YXJnZXQtcm93JHtjb25mbGljdHMuaGFzKGl0ZW0uaWQpID8gJyBpcy1jb25mbGljdCcgOiAnJ31gKTtcclxuICAgICAgICB0YXJnZXQuYXBwZW5kKGJhdGNoRWxlbWVudCgnc3BhbicsIGl0ZW0ubmFtZSkpO1xyXG4gICAgICAgIGNvbnN0IG5hbWUgPSBiYXRjaEVsZW1lbnQoJ2lucHV0Jyk7XHJcbiAgICAgICAgbmFtZS50eXBlID0gJ3RleHQnOyBuYW1lLnZhbHVlID0gZnJhbWVOYW1lKGVudHJ5KTsgbmFtZS5kaXNhYmxlZCA9IHN0YXRlLmJ1c3k7IG5hbWUuZGF0YXNldC5iYXRjaE5hbWUgPSBpdGVtLmlkO1xyXG4gICAgICAgIG5hbWUuc2V0QXR0cmlidXRlKCdhcmlhLWxhYmVsJywgYCR7aXRlbS5uYW1lfSDnmoQgUHJlZmFiIOWQjeensGApO1xyXG4gICAgICAgIG5hbWUudGl0bGUgPSBgYXNzZXRzLyR7ZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PignI3ByZWZhYi1mb2xkZXInKS52YWx1ZX0vJHtzYW5pdGl6ZUFzc2V0TmFtZShmcmFtZU5hbWUoZW50cnkpKX0ucHJlZmFiYDtcclxuICAgICAgICBuYW1lLm9uY2hhbmdlID0gKCkgPT4geyB2b2lkIHJlbmFtZUZyYW1lKGVudHJ5LCBuYW1lLnZhbHVlKTsgfTtcclxuICAgICAgICB0YXJnZXQuYXBwZW5kKG5hbWUpOyB0YXJnZXRzLmFwcGVuZCh0YXJnZXQpO1xyXG4gICAgfVxyXG4gICAgY29uc3QgYWN0aXZlID0gYmF0Y2hJdGVtcy5maW5kKCh7IGl0ZW0gfSkgPT4gaXRlbS5pZCA9PT0gYWN0aXZlQmF0Y2hJZCk7XHJcbiAgICBlbGVtZW50KCcjYmF0Y2gtYWN0aXZlLW5hbWUnKS50ZXh0Q29udGVudCA9IGFjdGl2ZSA/IGDmraPlnKjosIPmlbTvvJoke2ZyYW1lTmFtZShhY3RpdmUpfWAgOiAn6YCJ5oup5LiA5Liq55WM6Z2i5byA5aeL6LCD5pW0JztcclxuICAgIGVsZW1lbnQoJyNiYXRjaC1hY3RpdmUtc3RhdHVzJykudGV4dENvbnRlbnQgPSBhY3RpdmUgJiYgaWdub3JlZEhpZGRlbkZyYW1lKGFjdGl2ZSkgPyAn6ZqQ6JePIMK3IOacrOasoeW/veeVpSdcclxuICAgICAgICA6IGFjdGl2ZT8uY29uZmlndXJlZCA/ICfkv67mlLnlt7Lkv53nlZknIDogJ+ayv+eUqOaZuuiDvem7mOiupCc7XHJcbiAgICBlbGVtZW50KCcjYmF0Y2gtY29uZmxpY3RzJykuaGlkZGVuID0gY29uZmxpY3RzLnNpemUgPT09IDA7XHJcbiAgICBlbGVtZW50KCcjYmF0Y2gtY29uZmxpY3RzJykudGV4dENvbnRlbnQgPSBg5pyJICR7Y29uZmxpY3RzLnNpemV9IOS4queVjOmdoueahCBQcmVmYWIg5paH5Lu25ZCN6YeN5aSN77yI5b+955Wl5aSn5bCP5YaZ77yJ44CC6K+35pS55ZCN5ZCO5byA5aeL5a+85YWl44CCYDtcclxuICAgIHJlbmRlckJhdGNoUmVzdWx0cygpO1xyXG59XHJcblxyXG5mdW5jdGlvbiByZW5kZXJCYXRjaFJlc3VsdHMoKTogdm9pZCB7XHJcbiAgICBjb25zdCByb3dzID0gYmF0Y2hQcm9ncmVzcz8uaXRlbXMgPz8gYmF0Y2hSZXN1bHQ/Lml0ZW1zID8/IFtdO1xyXG4gICAgY29uc3QgbGlzdCA9IGVsZW1lbnQoJyNiYXRjaC1yZXN1bHQtbGlzdCcpOyBsaXN0LnJlcGxhY2VDaGlsZHJlbigpO1xyXG4gICAgZm9yIChjb25zdCBpdGVtIG9mIHJvd3MpIHtcclxuICAgICAgICBjb25zdCByb3cgPSBiYXRjaEVsZW1lbnQoJ2RpdicsICcnLCAnYmF0Y2gtaXRlbScpO1xyXG4gICAgICAgIGNvbnN0IGNvcHkgPSBiYXRjaEVsZW1lbnQoJ2RpdicsICcnLCAnYmF0Y2gtaXRlbS1jb3B5Jyk7XHJcbiAgICAgICAgY29weS5hcHBlbmQoYmF0Y2hFbGVtZW50KCdkaXYnLCBpdGVtLm5hbWUsICdiYXRjaC1pdGVtLXRpdGxlJyksIGJhdGNoRWxlbWVudCgnZGl2JywgaXRlbS5lcnJvciA/PyBpdGVtLnByZWZhYlVybCA/PyBpdGVtLndhcm5pbmdzPy5qb2luKCfvvJsnKSA/PyAoaXRlbS5zdGF0dXMgPT09ICdwZW5kaW5nJyA/ICfnrYnlvoXnu6fnu63lr7zlhaUnIDogJycpLCAnYmF0Y2gtaXRlbS1tZXRhJykpO1xyXG4gICAgICAgIGNvbnN0IHN0YXR1cyA9IHsgcGVuZGluZzogJ+acquWujOaIkCcsIHJ1bm5pbmc6ICfmraPlnKjlr7zlhaUnLCBzdWNjZXNzOiAn5bey5a6M5oiQJywgZmFpbGVkOiAn5aSx6LSlJyB9W2l0ZW0uc3RhdHVzXTtcclxuICAgICAgICBjb25zdCBhY3Rpb25zID0gYmF0Y2hFbGVtZW50KCdkaXYnLCAnJywgJ2JhdGNoLWl0ZW0tYWN0aW9ucycpO1xyXG4gICAgICAgIGFjdGlvbnMuYXBwZW5kKGJhdGNoRWxlbWVudCgnc3BhbicsIHN0YXR1cywgYGJhdGNoLXN0YXR1cy0ke2l0ZW0uc3RhdHVzfWApKTtcclxuICAgICAgICBpZiAoaXRlbS5yZXZpZXdJZCB8fCBpdGVtLnJldmlldykge1xyXG4gICAgICAgICAgICBjb25zdCByZXZpZXcgPSBiYXRjaEJ1dHRvbign5qOA5p+l57uT5p6cJywgKCkgPT4geyB2b2lkIG9wZW5CYXRjaFJldmlldyhpdGVtKTsgfSk7XHJcbiAgICAgICAgICAgIHJldmlldy5kYXRhc2V0LmJhdGNoUmV2aWV3ID0gaXRlbS5pZDsgYWN0aW9ucy5hcHBlbmQocmV2aWV3KTtcclxuICAgICAgICB9XHJcbiAgICAgICAgcm93LmFwcGVuZChjb3B5LCBhY3Rpb25zKTsgbGlzdC5hcHBlbmQocm93KTtcclxuICAgIH1cclxuICAgIGNvbnN0IHN1Y2Nlc3MgPSByb3dzLmZpbHRlcigoaXRlbSkgPT4gaXRlbS5zdGF0dXMgPT09ICdzdWNjZXNzJykubGVuZ3RoO1xyXG4gICAgY29uc3QgZmFpbGVkID0gcm93cy5maWx0ZXIoKGl0ZW0pID0+IGl0ZW0uc3RhdHVzID09PSAnZmFpbGVkJykubGVuZ3RoO1xyXG4gICAgY29uc3QgcGVuZGluZyA9IHJvd3MuZmlsdGVyKChpdGVtKSA9PiBpdGVtLnN0YXR1cyA9PT0gJ3BlbmRpbmcnKS5sZW5ndGg7XHJcbiAgICBlbGVtZW50KCcjYmF0Y2gtcmVzdWx0LWNvdW50JykudGV4dENvbnRlbnQgPSBgJHtzdWNjZXNzfSAvICR7cm93cy5sZW5ndGh9IOW3suWujOaIkGA7XHJcbiAgICBlbGVtZW50PEhUTUxCdXR0b25FbGVtZW50PignI2JhdGNoLXJldHJ5LWZhaWxlZCcpLmhpZGRlbiA9ICFmYWlsZWQgfHwgc3RhdGUuYnVzeTtcclxuICAgIGVsZW1lbnQ8SFRNTEJ1dHRvbkVsZW1lbnQ+KCcjYmF0Y2gtcmVzdW1lLXBlbmRpbmcnKS5oaWRkZW4gPSAhcGVuZGluZyB8fCBzdGF0ZS5idXN5O1xyXG4gICAgZWxlbWVudCgnI2JhdGNoLXJlc3VsdC1ub3RlJykudGV4dENvbnRlbnQgPSByb3dzLnNvbWUoKGl0ZW0pID0+IGl0ZW0ucmVxdWlyZXNBdHRlbnRpb24pXHJcbiAgICAgICAgPyAn6YOo5YiG6aG555qE5L+d5a2Y54q25oCB6ZyA6KaB5qOA5p+l44CC6K+35YWI5ZyoIENvY29zIOehruiupOW9k+WJjeebruagh+S4juS/neWtmOeKtuaAge+8jOWGjemHjeivleaIlue7p+e7reOAgidcclxuICAgICAgICA6ICfngrnlh7vmr4/kuIDpobnnmoTigJzmo4Dmn6Xnu5PmnpzigJ3mn6XnnIvlr7nlupTmiqXlkYrvvJvph43or5Xlkoznu6fnu63kvJrot7Pov4flt7LlrozmiJDpobnjgIInO1xyXG59XHJcblxyXG5hc3luYyBmdW5jdGlvbiBvcGVuQmF0Y2hSZXZpZXcoaXRlbTogQmF0Y2hJbXBvcnRJdGVtUmVzdWx0KTogUHJvbWlzZTx2b2lkPiB7XHJcbiAgICBpZiAoc3RhdGUuYnVzeSkgcmV0dXJuO1xyXG4gICAgdHJ5IHtcclxuICAgICAgICBjb25zdCByZXZpZXdJZCA9IGl0ZW0ucmV2aWV3SWQgPz8gaXRlbS5yZXZpZXc/LmlkO1xyXG4gICAgICAgIGNvbnN0IHJldmlldyA9IHJldmlld0lkID8gYXdhaXQgcmVxdWVzdDxJbXBvcnRSZXZpZXcgfCBudWxsPignZ2V0LWltcG9ydC1yZXZpZXcnLCByZXZpZXdJZCkgOiBudWxsO1xyXG4gICAgICAgIGlmICghcmV2aWV3KSB0aHJvdyBuZXcgRXJyb3IoJ+ivpemhueajgOafpeaKpeWRiuW3sui/h+acn++8jOivt+mHjeaWsOWvvOWFpeWQjuafpeeci+OAgicpO1xyXG4gICAgICAgIGltcG9ydFJldmlld1BhbmVsPy5vcGVuKHJldmlldyk7XHJcbiAgICB9IGNhdGNoIChlcnJvcikgeyBzaG93VG9hc3QoZXJyb3JNZXNzYWdlKGVycm9yLCAn6K+75Y+W5qOA5p+l57uT5p6c5aSx6LSl44CCJyksIHRydWUpOyB9XHJcbn1cclxuXHJcbmFzeW5jIGZ1bmN0aW9uIGFjdGl2YXRlRnJhbWUoaWQ6IHN0cmluZywgbmF2aWdhdGUgPSBmYWxzZSk6IFByb21pc2U8dm9pZD4ge1xyXG4gICAgaWYgKHN0YXRlLmJ1c3kpIHJldHVybjtcclxuICAgIGNvbnN0IGVudHJ5ID0gYmF0Y2hJdGVtcy5maW5kKCh7IGl0ZW0gfSkgPT4gaXRlbS5pZCA9PT0gaWQpO1xyXG4gICAgaWYgKCFlbnRyeSkgcmV0dXJuO1xyXG4gICAgY29uc3QgYWxyZWFkeUFjdGl2ZSA9IGFjdGl2ZUJhdGNoSWQgPT09IGlkICYmIHN0YXRlLmRvY3VtZW50O1xyXG4gICAgcmVtZW1iZXJBY3RpdmVGcmFtZSgpO1xyXG4gICAgY29uc3Qgb2xkSWQgPSBhY3RpdmVCYXRjaElkO1xyXG4gICAgY29uc3Qgb2xkRWRpdG9yID0gZWRpdG9yU25hcHNob3QoKTtcclxuICAgIGNvbnN0IHNldHRpbmdzID0gcmVhZFNldHRpbmdzKGZhbHNlKTsgaWYgKHNldHRpbmdzKSBzdGF0ZS5zZXR0aW5ncyA9IHNldHRpbmdzO1xyXG4gICAgcHJldmlld1JldmlzaW9uKys7XHJcbiAgICBzZXRCdXN5KHRydWUpO1xyXG4gICAgdHJ5IHtcclxuICAgICAgICBhd2FpdCB3YWl0Rm9yQmF0Y2hMaXN0UmVhZHkoKTtcclxuICAgICAgICBjb25zdCBsb2FkZWQgPSBhbHJlYWR5QWN0aXZlID8gc3RhdGUuZG9jdW1lbnQgOiBhd2FpdCByZXF1ZXN0PERvY3VtZW50RHRvPignYWN0aXZhdGUtYmF0Y2gtaXRlbScsIGlkKTtcclxuICAgICAgICBpZiAoIWFscmVhZHlBY3RpdmUgJiYgbG9hZGVkPy5mb250QXNzZXRzKSB7XHJcbiAgICAgICAgICAgIHN0YXRlLmZvbnRBc3NldHMgPSBsb2FkZWQuZm9udEFzc2V0cztcclxuICAgICAgICAgICAgZW50cnkuaXRlbS5kb2N1bWVudC5mb250QXNzZXRzID0gbG9hZGVkLmZvbnRBc3NldHM7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGFjdGl2ZUJhdGNoSWQgPSBpZDtcclxuICAgICAgICBpZiAoZW50cnkuZWRpdG9yKSB7IE9iamVjdC5hc3NpZ24oc3RhdGUsIGVudHJ5LmVkaXRvcik7IHJlY29uY2lsZUFjdGlvbnMoKTsgfVxyXG4gICAgICAgIGVsc2UgaW5pdGlhbGl6ZURvY3VtZW50KGxvYWRlZCA/PyBlbnRyeS5pdGVtLmRvY3VtZW50LCBmYWxzZSk7XHJcbiAgICAgICAgZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PignI3RyZWUtc2VhcmNoJykudmFsdWUgPSBzdGF0ZS5zZWFyY2g7XHJcbiAgICAgICAgZWxlbWVudCgnI2ZpbGUtbmFtZScpLnRleHRDb250ZW50ID0gc3RhdGUuZG9jdW1lbnQ/LmZpbGVOYW1lID8/ICcnO1xyXG4gICAgICAgIGVsZW1lbnQoJyNwcmV2aWV3LXN0YWdlJykuY2xhc3NMaXN0LnJlbW92ZSgnaGFzLWltYWdlJywgJ2lzLWxvYWRpbmcnKTtcclxuICAgICAgICBlbGVtZW50KCcjcHJldmlldy1pbWFnZScpLnJlbW92ZUF0dHJpYnV0ZSgnc3JjJyk7XHJcbiAgICAgICAgZWxlbWVudCgnI3ByZXZpZXctbWV0YScpLnRleHRDb250ZW50ID0gJ+mAieaLqeiKgueCueafpeeci+mihOiniCc7XHJcbiAgICAgICAgcmVuZGVyVHJlZSgpO1xyXG4gICAgICAgIGVsZW1lbnQoJyN0cmVlJykuc2Nyb2xsVG9wID0gZW50cnkuZWRpdG9yPy50cmVlU2Nyb2xsID8/IDA7XHJcbiAgICAgICAgY29uc3QgcHJlc2V0ID0gZW50cnkuZWRpdG9yID8gZW50cnkuZWRpdG9yLnByZXNldCA6IHN0YXRlLmV4cGxpY2l0SWRzLnNpemUgPyB1bmRlZmluZWQgOiAnc21hcnQnO1xyXG4gICAgICAgIHJvb3QoKS5xdWVyeVNlbGVjdG9yQWxsPEhUTUxFbGVtZW50PignW2RhdGEtcHJlc2V0XScpLmZvckVhY2goKGJ1dHRvbikgPT4gYnV0dG9uLmNsYXNzTGlzdC50b2dnbGUoJ2FjdGl2ZScsIGJ1dHRvbi5kYXRhc2V0LnByZXNldCA9PT0gcHJlc2V0KSk7XHJcbiAgICAgICAgcmVuZGVyRm9udE1hcCgpO1xyXG4gICAgfSBjYXRjaCAoZXJyb3IpIHtcclxuICAgICAgICBhY3RpdmVCYXRjaElkID0gb2xkSWQ7IE9iamVjdC5hc3NpZ24oc3RhdGUsIG9sZEVkaXRvcik7XHJcbiAgICAgICAgc2hvd1RvYXN0KGVycm9yTWVzc2FnZShlcnJvciwgJ+WIh+aNoueVjOmdouWksei0pe+8jOivt+mHjeivleOAgicpLCB0cnVlKTtcclxuICAgIH0gZmluYWxseSB7XHJcbiAgICAgICAgc2V0QnVzeShmYWxzZSk7IHJlbmRlckJhdGNoKCk7IHVwZGF0ZVN1bW1hcnkoKTtcclxuICAgICAgICBpZiAobmF2aWdhdGUgJiYgYWN0aXZlQmF0Y2hJZCA9PT0gaWQpIHdvcmtmbG93Py5uYXZpZ2F0ZSgyKTtcclxuICAgICAgICBpZiAoYWN0aXZlQmF0Y2hJZCA9PT0gaWQgJiYgd29ya2Zsb3c/LnN0ZXAgPT09IDIgJiYgc3RhdGUuc2VsZWN0ZWRJZCkge1xyXG4gICAgICAgICAgICBjb25zdCBzZWxlY3RlZCA9IGZpbmROb2RlKHN0YXRlLnNlbGVjdGVkSWQpOyBpZiAoc2VsZWN0ZWQpIHZvaWQgcHJldmlldyhzZWxlY3RlZCk7XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG59XHJcblxyXG5hc3luYyBmdW5jdGlvbiByZW5hbWVGcmFtZShlbnRyeTogRnJhbWVFZGl0b3JJdGVtLCB2YWx1ZTogc3RyaW5nKTogUHJvbWlzZTx2b2lkPiB7XHJcbiAgICBpZiAoc3RhdGUuYnVzeSkgcmV0dXJuO1xyXG4gICAgY29uc3QgbmFtZSA9IHNhbml0aXplTm9kZU5hbWUodmFsdWUpO1xyXG4gICAgaWYgKCFuYW1lKSB7IHNob3dUb2FzdCgnUHJlZmFiIOWQjeensOS4jeiDveS4uuepuuOAgicsIHRydWUpOyByZW5kZXJCYXRjaCgpOyByZXR1cm47IH1cclxuICAgIGF3YWl0IGFjdGl2YXRlRnJhbWUoZW50cnkuaXRlbS5pZCk7XHJcbiAgICBpZiAoYWN0aXZlQmF0Y2hJZCAhPT0gZW50cnkuaXRlbS5pZCkgcmV0dXJuO1xyXG4gICAgc3RhdGUubmFtZXMuc2V0KGVudHJ5Lml0ZW0ucm9vdElkLCBuYW1lKTtcclxuICAgIGlmIChuYW1lID09PSBlbnRyeS5pdGVtLm5hbWUpIHN0YXRlLnJlbmFtZWRJZHMuZGVsZXRlKGVudHJ5Lml0ZW0ucm9vdElkKTsgZWxzZSBzdGF0ZS5yZW5hbWVkSWRzLmFkZChlbnRyeS5pdGVtLnJvb3RJZCk7XHJcbiAgICBlbnRyeS5jb25maWd1cmVkID0gdHJ1ZTtcclxuICAgIHBlcnNpc3ROb2RlT3ZlcnJpZGVzKCk7IHJlbWVtYmVyQWN0aXZlRnJhbWUoKTsgcmVuZGVyVHJlZSgpOyByZW5kZXJCYXRjaCgpOyB1cGRhdGVTdW1tYXJ5KCk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHJvb3QoKTogSFRNTEVsZW1lbnQge1xyXG4gICAgcmV0dXJuIHBhbmVsSG9zdC4kLmFwcCBhcyBIVE1MRWxlbWVudDtcclxufVxyXG5cclxuZnVuY3Rpb24gZWxlbWVudDxUIGV4dGVuZHMgSFRNTEVsZW1lbnQ+KHNlbGVjdG9yOiBzdHJpbmcpOiBUIHtcclxuICAgIGNvbnN0IHZhbHVlID0gcm9vdCgpLnF1ZXJ5U2VsZWN0b3I8VD4oc2VsZWN0b3IpO1xyXG4gICAgaWYgKCF2YWx1ZSkge1xyXG4gICAgICAgIHRocm93IG5ldyBFcnJvcihgUGFuZWwgZWxlbWVudCBub3QgZm91bmQ6ICR7c2VsZWN0b3J9YCk7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gdmFsdWU7XHJcbn1cclxuXHJcbmFzeW5jIGZ1bmN0aW9uIHJlcXVlc3Q8VD4obWVzc2FnZTogc3RyaW5nLCAuLi5hcmdzOiB1bmtub3duW10pOiBQcm9taXNlPFQ+IHtcclxuICAgIHJldHVybiBhd2FpdCBFZGl0b3IuTWVzc2FnZS5yZXF1ZXN0KHBhY2thZ2VKU09OLm5hbWUsIG1lc3NhZ2UsIC4uLmFyZ3MpIGFzIFQ7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHNob3dUb2FzdChtZXNzYWdlOiBzdHJpbmcsIGVycm9yID0gZmFsc2UpOiB2b2lkIHtcclxuICAgIGNvbnN0IHRvYXN0ID0gZWxlbWVudDxIVE1MRGl2RWxlbWVudD4oJyN0b2FzdCcpO1xyXG4gICAgdG9hc3QudGV4dENvbnRlbnQgPSBtZXNzYWdlO1xyXG4gICAgdG9hc3QuY2xhc3NMaXN0LnRvZ2dsZSgnZXJyb3InLCBlcnJvcik7XHJcbiAgICB0b2FzdC5jbGFzc0xpc3QuYWRkKCdzaG93Jyk7XHJcbiAgICBjb25zdCBjcmVkZW50aWFsRGlhbG9nID0gcm9vdCgpLnF1ZXJ5U2VsZWN0b3I8SFRNTERpYWxvZ0VsZW1lbnQ+KCcjY3JlZGVudGlhbC1kaWFsb2cnKTtcclxuICAgIGNvbnN0IGNyZWRlbnRpYWxTdGF0dXMgPSByb290KCkucXVlcnlTZWxlY3RvcjxIVE1MRWxlbWVudD4oJyNjcmVkZW50aWFsLXN0YXR1cycpO1xyXG4gICAgaWYgKGNyZWRlbnRpYWxEaWFsb2c/Lm9wZW4gJiYgY3JlZGVudGlhbFN0YXR1cykge1xyXG4gICAgICAgIGNyZWRlbnRpYWxTdGF0dXMuaGlkZGVuID0gZmFsc2U7XHJcbiAgICAgICAgY3JlZGVudGlhbFN0YXR1cy50ZXh0Q29udGVudCA9IG1lc3NhZ2U7XHJcbiAgICAgICAgY3JlZGVudGlhbFN0YXR1cy5jbGFzc0xpc3QudG9nZ2xlKCdlcnJvcicsIGVycm9yKTtcclxuICAgIH1cclxuICAgIGlmICh0b2FzdFRpbWVyKSB7XHJcbiAgICAgICAgY2xlYXJUaW1lb3V0KHRvYXN0VGltZXIpO1xyXG4gICAgfVxyXG4gICAgdG9hc3RUaW1lciA9IHNldFRpbWVvdXQoKCkgPT4gdG9hc3QuY2xhc3NMaXN0LnJlbW92ZSgnc2hvdycpLCAzNDAwKTtcclxufVxyXG5cclxuZnVuY3Rpb24gZXJyb3JNZXNzYWdlKGVycm9yOiB1bmtub3duLCBmYWxsYmFjazogc3RyaW5nKTogc3RyaW5nIHtcclxuICAgIGlmIChlcnJvciBpbnN0YW5jZW9mIEVycm9yICYmIGVycm9yLm1lc3NhZ2UpIHtcclxuICAgICAgICByZXR1cm4gZXJyb3IubWVzc2FnZTtcclxuICAgIH1cclxuICAgIGlmICh0eXBlb2YgZXJyb3IgPT09ICdzdHJpbmcnICYmIGVycm9yLnRyaW0oKSkge1xyXG4gICAgICAgIHJldHVybiBlcnJvcjtcclxuICAgIH1cclxuICAgIGlmIChlcnJvciAmJiB0eXBlb2YgZXJyb3IgPT09ICdvYmplY3QnICYmICdtZXNzYWdlJyBpbiBlcnJvclxyXG4gICAgICAgICYmIHR5cGVvZiAoZXJyb3IgYXMgeyBtZXNzYWdlPzogdW5rbm93biB9KS5tZXNzYWdlID09PSAnc3RyaW5nJykge1xyXG4gICAgICAgIHJldHVybiAoZXJyb3IgYXMgeyBtZXNzYWdlOiBzdHJpbmcgfSkubWVzc2FnZTtcclxuICAgIH1cclxuICAgIHJldHVybiBmYWxsYmFjaztcclxufVxyXG5cclxuZnVuY3Rpb24gc2V0Q29ubmVjdGlvbih2YXVsdDoge1xyXG4gICAgaGFzVG9rZW46IGJvb2xlYW47XHJcbiAgICBwZXJzaXN0ZW50OiBib29sZWFuO1xyXG4gICAgYmFja2VuZDogc3RyaW5nO1xyXG4gICAgd2FybmluZz86IHN0cmluZztcclxufSk6IHZvaWQge1xyXG4gICAgY29uc3QgcGlsbCA9IGVsZW1lbnQoJyNjb25uZWN0aW9uLXBpbGwnKTtcclxuICAgIHBpbGwuY2xhc3NMaXN0LnRvZ2dsZSgnaXMtb25saW5lJywgdmF1bHQuaGFzVG9rZW4pO1xyXG4gICAgcGlsbC5jbGFzc0xpc3QudG9nZ2xlKCdpcy1vZmZsaW5lJywgIXZhdWx0Lmhhc1Rva2VuKTtcclxuICAgIGVsZW1lbnQoJyNjb25uZWN0aW9uLWxhYmVsJykudGV4dENvbnRlbnQgPSB2YXVsdC5oYXNUb2tlbiA/ICflh63mja7lsLHnu6onIDogJ+acqui/nuaOpSc7XHJcbiAgICBlbGVtZW50KCcjdmF1bHQtYmFkZ2UnKS50ZXh0Q29udGVudCA9IHZhdWx0LnBlcnNpc3RlbnQgPyAn57O757uf5Yqg5a+GJyA6ICfkvJror53lrZjlgqgnO1xyXG4gICAgZWxlbWVudCgnI3ZhdWx0LW5vdGUnKS50ZXh0Q29udGVudCA9IHZhdWx0Lndhcm5pbmdcclxuICAgICAgICA/PyAodmF1bHQucGVyc2lzdGVudCA/IGDnlLEgJHt2YXVsdC5iYWNrZW5kfSDliqDlr4bvvIzpobnnm67kuK3ku4Xkv53lrZjpnZ7mlY/mhJ/orr7nva5gIDogJ1Rva2VuIOS4jeWGmeWFpemhueebruaWh+S7ticpO1xyXG4gICAgKGVsZW1lbnQ8SFRNTEJ1dHRvbkVsZW1lbnQ+KCcjdmVyaWZ5LXRva2VuJykpLmRpc2FibGVkID0gIXZhdWx0Lmhhc1Rva2VuO1xyXG4gICAgKGVsZW1lbnQ8SFRNTEJ1dHRvbkVsZW1lbnQ+KCcjY2xlYXItdG9rZW4nKSkuZGlzYWJsZWQgPSAhdmF1bHQuaGFzVG9rZW47XHJcbiAgICB3b3JrZmxvdz8uc2V0Q29ubmVjdGlvbih2YXVsdC5oYXNUb2tlbik7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGZsYXR0ZW4obm9kZXM6IFRyZWVOb2RlRHRvW10pOiBUcmVlTm9kZUR0b1tdIHtcclxuICAgIHJldHVybiBub2Rlcy5mbGF0TWFwKChub2RlKSA9PiBbbm9kZSwgLi4uZmxhdHRlbihub2RlLmNoaWxkcmVuKV0pO1xyXG59XHJcblxyXG5mdW5jdGlvbiBmaW5kTm9kZShpZDogc3RyaW5nLCBub2RlcyA9IHN0YXRlLmRvY3VtZW50Py50cmVlID8/IFtdKTogVHJlZU5vZGVEdG8gfCB1bmRlZmluZWQge1xyXG4gICAgZm9yIChjb25zdCBub2RlIG9mIG5vZGVzKSB7XHJcbiAgICAgICAgaWYgKG5vZGUuaWQgPT09IGlkKSB7XHJcbiAgICAgICAgICAgIHJldHVybiBub2RlO1xyXG4gICAgICAgIH1cclxuICAgICAgICBjb25zdCBjaGlsZCA9IGZpbmROb2RlKGlkLCBub2RlLmNoaWxkcmVuKTtcclxuICAgICAgICBpZiAoY2hpbGQpIHtcclxuICAgICAgICAgICAgcmV0dXJuIGNoaWxkO1xyXG4gICAgICAgIH1cclxuICAgIH1cclxuICAgIHJldHVybiB1bmRlZmluZWQ7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHJlbmRlckZvbnRNYXAoKTogdm9pZCB7XHJcbiAgICBjb25zdCBsaXN0ID0gZWxlbWVudCgnI2ZvbnQtbWFwLWxpc3QnKTtcclxuICAgIGxpc3QucmVwbGFjZUNoaWxkcmVuKCk7XHJcbiAgICBjb25zdCBmYW1pbGllcyA9IGJhdGNoRm9udHMoKTtcclxuICAgIGlmICghZmFtaWxpZXMubGVuZ3RoKSB7XHJcbiAgICAgICAgY29uc3QgZW1wdHkgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdkaXYnKTtcclxuICAgICAgICBlbXB0eS5jbGFzc05hbWUgPSAnZm9udC1tYXAtZW1wdHknO1xyXG4gICAgICAgIGVtcHR5LnRleHRDb250ZW50ID0gJ+ivu+WPliBGaWdtYSDlkI7vvIzov5nph4zkvJrliJflh7rmo4DmtYvliLDnmoTlrZfkvZPjgIInO1xyXG4gICAgICAgIGxpc3QuYXBwZW5kQ2hpbGQoZW1wdHkpO1xyXG4gICAgICAgIHJldHVybjtcclxuICAgIH1cclxuICAgIGlmICghc3RhdGUuZm9udEFzc2V0cy5sZW5ndGgpIHtcclxuICAgICAgICBjb25zdCBlbXB0eSA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ2RpdicpO1xyXG4gICAgICAgIGVtcHR5LmNsYXNzTmFtZSA9ICdmb250LW1hcC1lbXB0eSBpcy13YXJuaW5nJztcclxuICAgICAgICBlbXB0eS50ZXh0Q29udGVudCA9ICfpobnnm64gYXNzZXRzIOWGheayoeacieajgOa1i+WIsCAudHRmIC8gLm90ZiAvIC5mbnQgLyAud29mZiDlrZfkvZPotYTmupDjgIInO1xyXG4gICAgICAgIGxpc3QuYXBwZW5kQ2hpbGQoZW1wdHkpO1xyXG4gICAgfVxyXG4gICAgZm9yIChjb25zdCBmYW1pbHkgb2YgZmFtaWxpZXMpIHtcclxuICAgICAgICBjb25zdCByb3cgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdkaXYnKTtcclxuICAgICAgICByb3cuY2xhc3NOYW1lID0gJ2ZvbnQtbWFwLXJvdyc7XHJcbiAgICAgICAgY29uc3Qgc291cmNlID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnc3BhbicpO1xyXG4gICAgICAgIHNvdXJjZS5jbGFzc05hbWUgPSAnZm9udC1tYXAtc291cmNlJztcclxuICAgICAgICBzb3VyY2UudGV4dENvbnRlbnQgPSBmYW1pbHk7XHJcbiAgICAgICAgc291cmNlLnRpdGxlID0gZmFtaWx5O1xyXG4gICAgICAgIGNvbnN0IGFycm93ID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnc3BhbicpO1xyXG4gICAgICAgIGFycm93LmNsYXNzTmFtZSA9ICdmb250LW1hcC1hcnJvdyc7XHJcbiAgICAgICAgYXJyb3cudGV4dENvbnRlbnQgPSAn4oaSJztcclxuICAgICAgICBjb25zdCBzZWxlY3QgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdzZWxlY3QnKTtcclxuICAgICAgICBzZWxlY3QuY2xhc3NOYW1lID0gJ2ZvbnQtbWFwLXNlbGVjdCc7XHJcbiAgICAgICAgc2VsZWN0LmRhdGFzZXQuZm9udEZhbWlseSA9IGZhbWlseTtcclxuICAgICAgICBzZWxlY3Quc2V0QXR0cmlidXRlKCdhcmlhLWxhYmVsJywgYCR7ZmFtaWx5fSDmmKDlsITlrZfkvZNgKTtcclxuICAgICAgICBzZWxlY3QuYXBwZW5kQ2hpbGQob3B0aW9uKCcnLCAn5LiN5pig5bCE77yI5L2/55So6buY6K6k5a2X5L2T77yJJykpO1xyXG4gICAgICAgIGNvbnN0IGF1dG9tYXRpYyA9IGZpbmRGb250QXNzZXQoZmFtaWx5LCBzdGF0ZS5mb250QXNzZXRzKTtcclxuICAgICAgICBjb25zdCBoYXNNYXBwaW5nID0gT2JqZWN0LnByb3RvdHlwZS5oYXNPd25Qcm9wZXJ0eS5jYWxsKHN0YXRlLnNldHRpbmdzLmZvbnRNYXAsIGZhbWlseSk7XHJcbiAgICAgICAgY29uc3Qgc2VsZWN0ZWQgPSBoYXNNYXBwaW5nID8gc3RhdGUuc2V0dGluZ3MuZm9udE1hcFtmYW1pbHldIDogYXV0b21hdGljPy51cmwgPz8gJyc7XHJcbiAgICAgICAgaWYgKHNlbGVjdGVkICYmICFzdGF0ZS5mb250QXNzZXRzLnNvbWUoKGFzc2V0KSA9PiBhc3NldC51cmwgPT09IHNlbGVjdGVkKSkge1xyXG4gICAgICAgICAgICAvLyBBc3NpZ25pbmcgYW4gdW5tYXRjaGVkIHNlbGVjdC52YWx1ZSBiZWNvbWVzIGVtcHR5IGluIHRoZSByZWFsXHJcbiAgICAgICAgICAgIC8vIHJlbmRlcmVyLiBLZWVwIHRoZSBwZXJzaXN0ZWQgcmVmZXJlbmNlIHdoaWxlIEFzc2V0REIgaXMgaW5kZXhpbmcuXHJcbiAgICAgICAgICAgIHNlbGVjdC5hcHBlbmRDaGlsZChvcHRpb24oc2VsZWN0ZWQsIGDlt7Lkv53lrZjvvIjotYTmupDmmoLmnKrlsLHnu6rvvIkgwrcgJHtzZWxlY3RlZH1gKSk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGZvciAoY29uc3QgYXNzZXQgb2Ygc3RhdGUuZm9udEFzc2V0cykge1xyXG4gICAgICAgICAgICBjb25zdCBpdGVtID0gb3B0aW9uKGFzc2V0LnVybCwgYCR7YXNzZXQubmFtZX0gwrcgJHthc3NldC5yZWxhdGl2ZVBhdGh9YCk7XHJcbiAgICAgICAgICAgIGl0ZW0uc2VsZWN0ZWQgPSBhc3NldC51cmwgPT09IHNlbGVjdGVkO1xyXG4gICAgICAgICAgICBzZWxlY3QuYXBwZW5kQ2hpbGQoaXRlbSk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHNlbGVjdC52YWx1ZSA9IHNlbGVjdGVkO1xyXG4gICAgICAgIHJvdy5hcHBlbmQoc291cmNlLCBhcnJvdywgc2VsZWN0KTtcclxuICAgICAgICBsaXN0LmFwcGVuZENoaWxkKHJvdyk7XHJcbiAgICB9XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHNhZmVBY3Rpb24obm9kZTogVHJlZU5vZGVEdG8sIGFjdGlvbjogdW5rbm93biwgY29tbW9uTGlzdCA9IGZhbHNlKTogSW1wb3J0QWN0aW9uIHtcclxuICAgIGlmIChjb21tb25MaXN0ICYmIG5vcm1hbGl6ZUltcG9ydEFjdGlvbihhY3Rpb24pID09PSAnZ2VuZXJhdGUnKSByZXR1cm4gJ2dlbmVyYXRlJztcclxuICAgIHJldHVybiBub3JtYWxpemVGaWdtYVNsaWNlRGVjaXNpb24oeyBhY3Rpb246IG5vcm1hbGl6ZUltcG9ydEFjdGlvbihhY3Rpb24pLCBraW5kOiBub2RlLmtpbmQsIG5pbmVTbGljZTogZmFsc2UgfSwgbm9kZS5wYXRjaENhbmRpZGF0ZSkuYWN0aW9uO1xyXG59XHJcblxyXG5mdW5jdGlvbiBpbml0aWFsaXplRG9jdW1lbnQoZG9jdW1lbnQ6IERvY3VtZW50RHRvLCBuYXZpZ2F0ZSA9IHRydWUpOiB2b2lkIHtcclxuICAgIHN0YXRlLmRvY3VtZW50ID0gZG9jdW1lbnQ7XHJcbiAgICBzdGF0ZS5wcmVmZXJyZWRBY3Rpb25zLmNsZWFyKCk7XHJcbiAgICBzdGF0ZS5hY3Rpb25zLmNsZWFyKCk7XHJcbiAgICBzdGF0ZS5raW5kcy5jbGVhcigpO1xyXG4gICAgc3RhdGUuY29tbW9uTGlzdFByZWZhYnMuY2xlYXIoKTtcclxuICAgIHN0YXRlLnJlbmRlcktpbmRzLmNsZWFyKCk7XHJcbiAgICBzdGF0ZS5wYXRjaGVzLmNsZWFyKCk7XHJcbiAgICBzdGF0ZS5leHBsaWNpdElkcy5jbGVhcigpO1xyXG4gICAgc3RhdGUubmFtZXMuY2xlYXIoKTtcclxuICAgIHN0YXRlLnJlbmFtZWRJZHMuY2xlYXIoKTtcclxuICAgIHN0YXRlLmRlZmF1bHRzLmNsZWFyKCk7XHJcbiAgICBzdGF0ZS5jb2xsYXBzZWQuY2xlYXIoKTtcclxuICAgIHN0YXRlLnN1cHByZXNzZWQuY2xlYXIoKTtcclxuICAgIHN0YXRlLnNlbGVjdGVkSWQgPSBkb2N1bWVudC50cmVlWzBdPy5pZDtcclxuICAgIHBlbmRpbmdJbXBvcnRSZXZpZXcgPSBudWxsO1xyXG4gICAgZm9yIChjb25zdCBub2RlIG9mIGZsYXR0ZW4oZG9jdW1lbnQudHJlZSkpIHtcclxuICAgICAgICBjb25zdCBhY3Rpb24gPSBzbWFydEFjdGlvbkZvck5vZGUobm9kZSk7XHJcbiAgICAgICAgc3RhdGUucHJlZmVycmVkQWN0aW9ucy5zZXQobm9kZS5pZCwgYWN0aW9uKTtcclxuICAgICAgICBzdGF0ZS5raW5kcy5zZXQobm9kZS5pZCwgbm9kZS5raW5kKTtcclxuICAgICAgICBzdGF0ZS5kZWZhdWx0cy5zZXQobm9kZS5pZCwgeyBhY3Rpb24sIGtpbmQ6IG5vZGUua2luZCB9KTtcclxuICAgICAgICBzdGF0ZS5uYW1lcy5zZXQobm9kZS5pZCwgbm9kZS5uYW1lKTtcclxuICAgICAgICBpZiAoY29tbW9uTGlzdFByZWZhYkZvclVybChub2RlLmNvbW1vbkxpc3RQcmVmYWIpKSBzdGF0ZS5jb21tb25MaXN0UHJlZmFicy5zZXQobm9kZS5pZCwgbm9kZS5jb21tb25MaXN0UHJlZmFiISk7XHJcbiAgICB9XHJcbiAgICBzdGF0ZS5wYXRjaGVzID0gZGVmYXVsdE5pbmVTbGljZUlkcyhkb2N1bWVudC50cmVlKTtcclxuICAgIGZvciAoY29uc3Qgb3ZlcnJpZGUgb2YgZG9jdW1lbnQubm9kZU92ZXJyaWRlcyA/PyBbXSkge1xyXG4gICAgICAgIGNvbnN0IG5vZGUgPSBmaW5kTm9kZShvdmVycmlkZS5pZCwgZG9jdW1lbnQudHJlZSk7XHJcbiAgICAgICAgaWYgKCFub2RlKSB7XHJcbiAgICAgICAgICAgIGNvbnRpbnVlO1xyXG4gICAgICAgIH1cclxuICAgICAgICBjb25zdCBjdXN0b21OYW1lID0gc2FuaXRpemVOb2RlTmFtZShvdmVycmlkZS5uYW1lKTtcclxuICAgICAgICBpZiAoY3VzdG9tTmFtZSAmJiBjdXN0b21OYW1lICE9PSBub2RlLm5hbWUpIHtcclxuICAgICAgICAgICAgc3RhdGUubmFtZXMuc2V0KG5vZGUuaWQsIGN1c3RvbU5hbWUpO1xyXG4gICAgICAgICAgICBzdGF0ZS5yZW5hbWVkSWRzLmFkZChub2RlLmlkKTtcclxuICAgICAgICB9XHJcbiAgICAgICAgaWYgKG92ZXJyaWRlLmV4cGxpY2l0ID09PSB0cnVlKSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGNvbW1vbkxpc3QgPSBjb21tb25MaXN0UHJlZmFiRm9yVXJsKG92ZXJyaWRlLmNvbW1vbkxpc3RQcmVmYWIpO1xyXG4gICAgICAgICAgICBpZiAoY29tbW9uTGlzdCkgc3RhdGUuY29tbW9uTGlzdFByZWZhYnMuc2V0KG5vZGUuaWQsIGNvbW1vbkxpc3QudXJsKTtcclxuICAgICAgICAgICAgc3RhdGUua2luZHMuc2V0KG5vZGUuaWQsIGNvbW1vbkxpc3QgJiYgb3ZlcnJpZGUuYWN0aW9uICE9PSAnZ2VuZXJhdGUnID8gJ2NvbW1vbkxpc3QnXHJcbiAgICAgICAgICAgICAgICA6IG92ZXJyaWRlLmFjdGlvbiA9PT0gJ2VtcHR5JyA/IG5vZGUua2luZCA6IG92ZXJyaWRlLmtpbmQpO1xyXG4gICAgICAgICAgICBzdGF0ZS5wcmVmZXJyZWRBY3Rpb25zLnNldChub2RlLmlkLCBzYWZlQWN0aW9uKG5vZGUsIG92ZXJyaWRlLmFjdGlvbiwgb3ZlcnJpZGUua2luZCA9PT0gJ2NvbW1vbkxpc3QnICYmIEJvb2xlYW4oY29tbW9uTGlzdCkpKTtcclxuICAgICAgICAgICAgaWYgKG92ZXJyaWRlLmFjdGlvbiA9PT0gJ3JlbmRlcicpIHN0YXRlLnJlbmRlcktpbmRzLnNldChub2RlLmlkLCBvdmVycmlkZS5raW5kID09PSAnYnV0dG9uJyA/ICdidXR0b24nIDogJ3Nwcml0ZScpO1xyXG4gICAgICAgICAgICBpZiAobm9kZS5wYXRjaENhbmRpZGF0ZSkge1xyXG4gICAgICAgICAgICAgICAgc3RhdGUucGF0Y2hlcy5hZGQobm9kZS5pZCk7XHJcbiAgICAgICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgICAgICBzdGF0ZS5wYXRjaGVzLmRlbGV0ZShub2RlLmlkKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBzdGF0ZS5leHBsaWNpdElkcy5hZGQobm9kZS5pZCk7XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG4gICAgcmVjb25jaWxlQWN0aW9ucygpO1xyXG4gICAgcm9vdCgpLnF1ZXJ5U2VsZWN0b3JBbGw8SFRNTEVsZW1lbnQ+KCdbZGF0YS1wcmVzZXRdJykuZm9yRWFjaCgoYnV0dG9uKSA9PiB7XHJcbiAgICAgICAgYnV0dG9uLmNsYXNzTGlzdC50b2dnbGUoXHJcbiAgICAgICAgICAgICdhY3RpdmUnLFxyXG4gICAgICAgICAgICBzdGF0ZS5leHBsaWNpdElkcy5zaXplID09PSAwICYmIGJ1dHRvbi5kYXRhc2V0LnByZXNldCA9PT0gJ3NtYXJ0JyxcclxuICAgICAgICApO1xyXG4gICAgfSk7XHJcbiAgICBlbGVtZW50KCcjZmlsZS1uYW1lJykudGV4dENvbnRlbnQgPSBkb2N1bWVudC5maWxlTmFtZTtcclxuICAgIGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyNzb3VyY2UtdXJsJykudmFsdWUgPSBkb2N1bWVudC5zb3VyY2VVcmw7XHJcbiAgICBlbGVtZW50KCcjZm9udC1oaW50JykudGV4dENvbnRlbnQgPSBkb2N1bWVudC5mb250cy5sZW5ndGhcclxuICAgICAgICA/IGDmo4DmtYvliLDvvJoke2RvY3VtZW50LmZvbnRzLmpvaW4oJ+OAgScpfWBcclxuICAgICAgICA6ICflvZPliY3mlofku7blsJrmnKrlj5HnjrDlrZfkvZPjgIInO1xyXG4gICAgcmVuZGVyRm9udE1hcCgpO1xyXG4gICAgcmVuZGVyVHJlZSh0cnVlKTtcclxuICAgIHVwZGF0ZVN1bW1hcnkoKTtcclxuICAgIGlmIChuYXZpZ2F0ZSkgd29ya2Zsb3c/LmRvY3VtZW50UmVhZHkoKTtcclxufVxyXG5cclxuZnVuY3Rpb24gYXBwbHlTZXR0aW5ncyhzZXR0aW5nczogSW1wb3J0U2V0dGluZ3MpOiB2b2lkIHtcclxuICAgIHN0YXRlLnNldHRpbmdzID0geyAuLi5zZXR0aW5ncywgZm9udE1hcDogeyAuLi5zZXR0aW5ncy5mb250TWFwIH0sIGltcG9ydEhpZGRlbkxheWVyczogc2V0dGluZ3MuaW1wb3J0SGlkZGVuTGF5ZXJzICE9PSBmYWxzZSB9O1xyXG4gICAgZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PignI3NvdXJjZS11cmwnKS52YWx1ZSA9IHNldHRpbmdzLnNvdXJjZVVybDtcclxuICAgIGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyNhc3NldC1mb2xkZXInKS52YWx1ZSA9IHNldHRpbmdzLmFzc2V0Rm9sZGVyO1xyXG4gICAgZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PignI3ByZWZhYi1mb2xkZXInKS52YWx1ZSA9IHNldHRpbmdzLnByZWZhYkZvbGRlcjtcclxuICAgIGNvbnN0IGxvY2FsUmVzb3VyY2VGb2xkZXJzID0gc2V0dGluZ3MubG9jYWxSZXNvdXJjZUZvbGRlcnM/Lmxlbmd0aFxyXG4gICAgICAgID8gc2V0dGluZ3MubG9jYWxSZXNvdXJjZUZvbGRlcnNcclxuICAgICAgICA6IHNldHRpbmdzLmxvY2FsUmVzb3VyY2VGb2xkZXJcclxuICAgICAgICAgICAgPyBbc2V0dGluZ3MubG9jYWxSZXNvdXJjZUZvbGRlcl1cclxuICAgICAgICAgICAgOiBbXTtcclxuICAgIGZvciAobGV0IGluZGV4ID0gMDsgaW5kZXggPCAzOyBpbmRleCArPSAxKSB7XHJcbiAgICAgICAgY29uc3QgaW5wdXQgPSBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KGAjbG9jYWwtcmVzb3VyY2UtZm9sZGVyLSR7aW5kZXh9YCk7XHJcbiAgICAgICAgaW5wdXQudmFsdWUgPSBsb2NhbFJlc291cmNlRm9sZGVyc1tpbmRleF0gPz8gJyc7XHJcbiAgICAgICAgaW5wdXQudGl0bGUgPSBsb2NhbFJlc291cmNlRm9sZGVyc1tpbmRleF0gPz8gJyc7XHJcbiAgICB9XHJcbiAgICBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjc2NhbGUnKS52YWx1ZSA9IFN0cmluZyhzZXR0aW5ncy5zY2FsZSk7XHJcbiAgICBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjdXBkYXRlLWV4aXN0aW5nJykuY2hlY2tlZCA9IHNldHRpbmdzLnVwZGF0ZUV4aXN0aW5nO1xyXG4gICAgZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PignI3JlZnJlc2gtYXNzZXRzJykuY2hlY2tlZCA9IHNldHRpbmdzLnJlZnJlc2hBc3NldHM7XHJcbiAgICBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjYXV0by1zYXZlJykuY2hlY2tlZCA9IHNldHRpbmdzLmF1dG9TYXZlO1xyXG4gICAgZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PignI2ltcG9ydC1oaWRkZW4tbGF5ZXJzJykuY2hlY2tlZCA9IHN0YXRlLnNldHRpbmdzLmltcG9ydEhpZGRlbkxheWVycztcclxuICAgIHVwZGF0ZVRhcmdldEhpbnQoKTtcclxuICAgIHJlbmRlckZvbnRNYXAoKTtcclxuICAgIHdvcmtmbG93Py5yZW5kZXIoKTtcclxufVxyXG5cclxuZnVuY3Rpb24gcmVhZFNldHRpbmdzKHNob3dFcnJvciA9IHRydWUpOiBJbXBvcnRTZXR0aW5ncyB8IG51bGwge1xyXG4gICAgY29uc3QgZm9udE1hcDogUmVjb3JkPHN0cmluZywgc3RyaW5nPiA9IHsgLi4uc3RhdGUuc2V0dGluZ3MuZm9udE1hcCB9O1xyXG4gICAgcm9vdCgpLnF1ZXJ5U2VsZWN0b3JBbGw8SFRNTFNlbGVjdEVsZW1lbnQ+KCdbZGF0YS1mb250LWZhbWlseV0nKS5mb3JFYWNoKChzZWxlY3QpID0+IHtcclxuICAgICAgICBjb25zdCBmYW1pbHkgPSBzZWxlY3QuZGF0YXNldC5mb250RmFtaWx5Py50cmltKCk7XHJcbiAgICAgICAgaWYgKGZhbWlseSAmJiBzZWxlY3QudmFsdWUpIHtcclxuICAgICAgICAgICAgZm9udE1hcFtmYW1pbHldID0gc2VsZWN0LnZhbHVlO1xyXG4gICAgICAgIH1cclxuICAgIH0pO1xyXG4gICAgY29uc3Qgc2NhbGUgPSBOdW1iZXIoZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PignI3NjYWxlJykudmFsdWUpO1xyXG4gICAgaWYgKCFOdW1iZXIuaXNGaW5pdGUoc2NhbGUpIHx8IHNjYWxlIDwgMC4yNSB8fCBzY2FsZSA+IDQpIHtcclxuICAgICAgICBpZiAoc2hvd0Vycm9yKSB7XHJcbiAgICAgICAgICAgIHNob3dUb2FzdCgn5a+85YWl5YCN546H5b+F6aG75ZyoIDAuMjUg5YiwIDQg5LmL6Ze044CCJywgdHJ1ZSk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHJldHVybiBudWxsO1xyXG4gICAgfVxyXG4gICAgY29uc3QgYXNzZXRGb2xkZXIgPSBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjYXNzZXQtZm9sZGVyJykudmFsdWUudHJpbSgpO1xyXG4gICAgaWYgKCFhc3NldEZvbGRlcikge1xyXG4gICAgICAgIGlmIChzaG93RXJyb3IpIHtcclxuICAgICAgICAgICAgc2hvd1RvYXN0KCfor7fpgInmi6npobnnm64gYXNzZXRzIOS4i+eahOi1hOa6kOi+k+WHuuebruW9leOAgicsIHRydWUpO1xyXG4gICAgICAgIH1cclxuICAgICAgICByZXR1cm4gbnVsbDtcclxuICAgIH1cclxuICAgIGNvbnN0IHByZWZhYkZvbGRlciA9IGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyNwcmVmYWItZm9sZGVyJykudmFsdWUudHJpbSgpO1xyXG4gICAgaWYgKCFwcmVmYWJGb2xkZXIpIHtcclxuICAgICAgICBpZiAoc2hvd0Vycm9yKSB7XHJcbiAgICAgICAgICAgIHNob3dUb2FzdCgn6K+36YCJ5oup6aKE5Yi25L2T6L6T5Ye655uu5b2V44CCJywgdHJ1ZSk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHJldHVybiBudWxsO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIHtcclxuICAgICAgICBzb3VyY2VVcmw6IGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyNzb3VyY2UtdXJsJykudmFsdWUudHJpbSgpLFxyXG4gICAgICAgIGFzc2V0Rm9sZGVyLFxyXG4gICAgICAgIHByZWZhYkZvbGRlcixcclxuICAgICAgICBsb2NhbFJlc291cmNlRm9sZGVyczogQXJyYXkuZnJvbSh7IGxlbmd0aDogMyB9LCAoXywgaW5kZXgpID0+XHJcbiAgICAgICAgICAgIGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oYCNsb2NhbC1yZXNvdXJjZS1mb2xkZXItJHtpbmRleH1gKS52YWx1ZS50cmltKCksXHJcbiAgICAgICAgKSxcclxuICAgICAgICBsb2NhbFJlc291cmNlRm9sZGVyOiBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjbG9jYWwtcmVzb3VyY2UtZm9sZGVyLTAnKS52YWx1ZS50cmltKCksXHJcbiAgICAgICAgc2NhbGUsXHJcbiAgICAgICAgdXBkYXRlRXhpc3Rpbmc6IGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyN1cGRhdGUtZXhpc3RpbmcnKS5jaGVja2VkLFxyXG4gICAgICAgIHJlZnJlc2hBc3NldHM6IGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyNyZWZyZXNoLWFzc2V0cycpLmNoZWNrZWQsXHJcbiAgICAgICAgYXV0b1NhdmU6IGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyNhdXRvLXNhdmUnKS5jaGVja2VkLFxyXG4gICAgICAgIGltcG9ydEhpZGRlbkxheWVyczogZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PignI2ltcG9ydC1oaWRkZW4tbGF5ZXJzJykuY2hlY2tlZCxcclxuICAgICAgICBmb250TWFwLFxyXG4gICAgfTtcclxufVxyXG5cclxuYXN5bmMgZnVuY3Rpb24gcGVyc2lzdFBhbmVsU2V0dGluZ3Moc2V0dGluZ3M6IEltcG9ydFNldHRpbmdzKTogUHJvbWlzZTx2b2lkPiB7XHJcbiAgICBzdGF0ZS5zZXR0aW5ncyA9IHsgLi4uc2V0dGluZ3MsIGZvbnRNYXA6IHsgLi4uc2V0dGluZ3MuZm9udE1hcCB9IH07XHJcbiAgICBhd2FpdCByZXF1ZXN0KCdzYXZlLXNldHRpbmdzJywgc3RhdGUuc2V0dGluZ3MpO1xyXG59XHJcblxyXG5mdW5jdGlvbiBzZXRCdXN5KHZhbHVlOiBib29sZWFuKTogdm9pZCB7XHJcbiAgICB2YWx1ZSA9IHZhbHVlIHx8IEJvb2xlYW4od29ya2Zsb3c/LnBlbmRpbmcpO1xyXG4gICAgc3RhdGUuYnVzeSA9IHZhbHVlO1xyXG4gICAgLy8gQ2FwdHVyZSBlZGl0YWJsZSBjb250cm9sIHN0YXRlcyBiZWZvcmUgdGhlIGV4aXN0aW5nIGJ1dHRvbiBsb2NrIGNoYW5nZXMgdGhlbS5cclxuICAgIHdvcmtmbG93Py5yZW5kZXIoKTtcclxuICAgIGVsZW1lbnQ8SFRNTEJ1dHRvbkVsZW1lbnQ+KCcjZmV0Y2gtZG9jdW1lbnQnKS5kaXNhYmxlZCA9IHZhbHVlO1xyXG4gICAgZWxlbWVudDxIVE1MQnV0dG9uRWxlbWVudD4oJyNzYXZlLXRva2VuJykuZGlzYWJsZWQgPSB2YWx1ZTtcclxuICAgIGVsZW1lbnQ8SFRNTEJ1dHRvbkVsZW1lbnQ+KCcjcGljay1hc3NldC1mb2xkZXInKS5kaXNhYmxlZCA9IHZhbHVlO1xyXG4gICAgZWxlbWVudDxIVE1MQnV0dG9uRWxlbWVudD4oJyNwaWNrLXByZWZhYi1mb2xkZXInKS5kaXNhYmxlZCA9IHZhbHVlO1xyXG4gICAgZWxlbWVudDxIVE1MQnV0dG9uRWxlbWVudD4oJyNyb3VuZHRyaXAtZGV0ZWN0JykuZGlzYWJsZWQgPSB2YWx1ZTtcclxuICAgIGVsZW1lbnQ8SFRNTEJ1dHRvbkVsZW1lbnQ+KCcjcm91bmR0cmlwLXByZXZpZXcnKS5kaXNhYmxlZCA9IHZhbHVlXHJcbiAgICAgICAgfHwgZWxlbWVudDxIVE1MU2VsZWN0RWxlbWVudD4oJyNyb3VuZHRyaXAtcm9vdCcpLnZhbHVlID09PSAnJztcclxuICAgIGVsZW1lbnQ8SFRNTEJ1dHRvbkVsZW1lbnQ+KCcjcm91bmR0cmlwLXBhaXInKS5kaXNhYmxlZCA9IHZhbHVlIHx8ICFyb3VuZHRyaXBQYWlyVG9rZW47XHJcbiAgICBlbGVtZW50PEhUTUxCdXR0b25FbGVtZW50PignI3JvdW5kdHJpcC1hcHBseScpLmRpc2FibGVkID0gdmFsdWUgfHwgIXJvdW5kdHJpcFByZXZpZXdUb2tlbjtcclxuICAgIGZvciAobGV0IGluZGV4ID0gMDsgaW5kZXggPCAzOyBpbmRleCArPSAxKSB7XHJcbiAgICAgICAgZWxlbWVudDxIVE1MQnV0dG9uRWxlbWVudD4oYCNwaWNrLWxvY2FsLXJlc291cmNlLWZvbGRlci0ke2luZGV4fWApLmRpc2FibGVkID0gdmFsdWU7XHJcbiAgICAgICAgZWxlbWVudDxIVE1MQnV0dG9uRWxlbWVudD4oYCNjbGVhci1sb2NhbC1yZXNvdXJjZS1mb2xkZXItJHtpbmRleH1gKS5kaXNhYmxlZCA9IHZhbHVlO1xyXG4gICAgfVxyXG4gICAgZWxlbWVudDxIVE1MQnV0dG9uRWxlbWVudD4oJyNpbXBvcnQtYnV0dG9uJykuZGlzYWJsZWQgPSB2YWx1ZVxyXG4gICAgICAgIHx8ICFzdGF0ZS5kb2N1bWVudFxyXG4gICAgICAgIHx8ICFzdGF0ZS5ydW50aW1lQ29tcGF0aWJsZTtcclxuICAgIGVsZW1lbnQoJyNjYW5jZWwtaW1wb3J0JykuY2xhc3NMaXN0LnRvZ2dsZSgnaXMtaGlkZGVuJywgIXZhbHVlKTtcclxuICAgIHdvcmtmbG93Py5yZW5kZXIoKTtcclxuICAgIHJvb3QoKS5xdWVyeVNlbGVjdG9yQWxsPEhUTUxJbnB1dEVsZW1lbnQgfCBIVE1MU2VsZWN0RWxlbWVudD4oXHJcbiAgICAgICAgJ1tkYXRhLW5hbWUtZm9yXSwgW2RhdGEtYWN0aW9uLWZvcl0sIFtkYXRhLWtpbmQtZm9yXSwgW2RhdGEtY29tbW9uLWxpc3QtZm9yXScsXHJcbiAgICApLmZvckVhY2goKGNvbnRyb2wpID0+IHsgY29udHJvbC5kaXNhYmxlZCA9IHZhbHVlOyB9KTtcclxufVxyXG5cclxuZnVuY3Rpb24gcmVzZXRSb3VuZHRyaXBUb2tlbnMoKTogdm9pZCB7XHJcbiAgICByb3VuZHRyaXBQcmV2aWV3VG9rZW4gPSB1bmRlZmluZWQ7XHJcbiAgICByb3VuZHRyaXBQYWlyVG9rZW4gPSB1bmRlZmluZWQ7XHJcbiAgICBlbGVtZW50PEhUTUxCdXR0b25FbGVtZW50PignI3JvdW5kdHJpcC1wYWlyJykuZGlzYWJsZWQgPSB0cnVlO1xyXG4gICAgZWxlbWVudDxIVE1MQnV0dG9uRWxlbWVudD4oJyNyb3VuZHRyaXAtYXBwbHknKS5kaXNhYmxlZCA9IHRydWU7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHJvdW5kdHJpcFNvdXJjZSgpOiBzdHJpbmcgfCBudWxsIHtcclxuICAgIGNvbnN0IHNvdXJjZSA9IGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyNzb3VyY2UtdXJsJykudmFsdWUudHJpbSgpO1xyXG4gICAgaWYgKCFzb3VyY2UpIHtcclxuICAgICAgICBzaG93VG9hc3QoJ+ivt+i+k+WFpSBGaWdtYSDmlofku7bmiJboioLngrnpk77mjqXjgIInLCB0cnVlKTtcclxuICAgICAgICByZXR1cm4gbnVsbDtcclxuICAgIH1cclxuICAgIHJldHVybiBzb3VyY2U7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHJlbmRlclJvdW5kdHJpcFByZXZpZXcocHJldmlldzogUm91bmR0cmlwUHJldmlld0R0byk6IHZvaWQge1xyXG4gICAgcm91bmR0cmlwUHJldmlld1Rva2VuID0gcHJldmlldy5wcmV2aWV3VG9rZW47XHJcbiAgICByb3VuZHRyaXBQYWlyVG9rZW4gPSBwcmV2aWV3LnBhaXJUb2tlbjtcclxuICAgIGNvbnN0IGxpbmVzID0gW1xyXG4gICAgICAgIGDnm67moIfvvJoke3ByZXZpZXcuYXNzZXRVcmx9YCxcclxuICAgICAgICBgUHJlZmFi77yaJHtwcmV2aWV3LnByZWZhYlV1aWR9YCxcclxuICAgICAgICBgU3VyZmFjZe+8miR7cHJldmlldy5zdXJmYWNlSWR9IMK3IEZpZ21hICR7cHJldmlldy5maWdtYVZlcnNpb259IMK3IExlZGdlciAke3ByZXZpZXcubGVkZ2VyR2VuZXJhdGlvbn1gLFxyXG4gICAgICAgIGDlsIbkv67mlLkgJHtwcmV2aWV3LnBsYW4uYXBwbHkubGVuZ3RofSDpobkgwrcg5L+d55WZIENvY29zICR7cHJldmlldy5wbGFuLnByZXNlcnZlQ29jb3MubGVuZ3RofSDpobkgwrcg5bey5pS25pWbICR7cHJldmlldy5wbGFuLmNvbnZlcmdlZC5sZW5ndGh9IOmhuWAsXHJcbiAgICAgICAgYOWGsueqgSAke3ByZXZpZXcucGxhbi5jb25mbGljdHMubGVuZ3RofSDpobkgwrcg5LiN5pSv5oyBICR7cHJldmlldy5wbGFuLnVuc3VwcG9ydGVkLmxlbmd0aH0g6aG5IMK3IOWPquivu+acquaUuSAke3ByZXZpZXcucGxhbi5yZWFkb25seVVuY2hhbmdlZC5sZW5ndGh9IOmhuWAsXHJcbiAgICAgICAgcHJldmlldy5wYWlyUmVxdWlyZWRcclxuICAgICAgICAgICAgPyBwcmV2aWV3LnBhaXJFbGlnaWJsZSA/ICfpppbmrKHkvb/nlKjvvJror4Hmja7kuIDoh7TvvIzor7flhYjnoa7orqTphY3lr7kgU3VyZmFjZe+8iOWPquWGmSBsZWRnZXLvvIzkuI3mlLkgUHJlZmFi77yJ44CCJyA6ICfpppbmrKHkvb/nlKjvvJpQYWlyIOivgeaNruS4jeS4gOiHtO+8jOmcgOS7juW9k+WJjSBQcmVmYWIg6YeN5paw5a+85Ye644CCJ1xyXG4gICAgICAgICAgICA6IHByZXZpZXcuYmxvY2tlcnMubGVuZ3RoID8gYOmYu+aWre+8miR7cHJldmlldy5ibG9ja2Vycy5qb2luKCcsICcpfWAgOiAn6aKE6KeI6YCa6L+H77yM5Y+v5Y6f5a2Q5bqU55So5pW05Liq5LiN5Y+v5Y+Y6K6h5YiS44CCJyxcclxuICAgIF07XHJcbiAgICBlbGVtZW50KCcjcm91bmR0cmlwLXN1bW1hcnknKS50ZXh0Q29udGVudCA9IGxpbmVzLmpvaW4oJ1xcbicpO1xyXG4gICAgZWxlbWVudDxIVE1MQnV0dG9uRWxlbWVudD4oJyNyb3VuZHRyaXAtcGFpcicpLmRpc2FibGVkID0gIXJvdW5kdHJpcFBhaXJUb2tlbjtcclxuICAgIGVsZW1lbnQ8SFRNTEJ1dHRvbkVsZW1lbnQ+KCcjcm91bmR0cmlwLWFwcGx5JykuZGlzYWJsZWQgPSAhcm91bmR0cmlwUHJldmlld1Rva2VuO1xyXG59XHJcblxyXG5mdW5jdGlvbiB1cGRhdGVUYXJnZXRIaW50KCk6IHZvaWQge1xyXG4gICAgaWYgKCFzdGF0ZS5ydW50aW1lQ29tcGF0aWJsZSkge1xyXG4gICAgICAgIGVsZW1lbnQoJyNhY3Rpb24tbm90ZScpLnRleHRDb250ZW50ID0gJ+S4u+i/m+eoi+S4jumdouadv+eJiOacrOS4jeS4gOiHtO+8jOmcgOimgeWujOaVtOmHjeWQryBDb2NvcyBDcmVhdG9yJztcclxuICAgICAgICByZXR1cm47XHJcbiAgICB9XHJcbiAgICBlbGVtZW50KCcjYWN0aW9uLW5vdGUnKS50ZXh0Q29udGVudCA9ICflr7zlhaXliLDlvZPliY3lnLrmma8gQ2FudmFzIOagueiKgueCueS4i++8m0ZyYW1lIOmTvuaOpeWwhuiHquWKqOWIm+W7uuW5tuaJk+W8gOmihOWItuS9kyc7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHJlc2V0SW1wb3J0QnV0dG9uKCk6IHZvaWQge1xyXG4gICAgY29uc3QgYnV0dG9uID0gZWxlbWVudDxIVE1MQnV0dG9uRWxlbWVudD4oJyNpbXBvcnQtYnV0dG9uJyk7XHJcbiAgICBidXR0b24uY2xhc3NMaXN0LnJlbW92ZSgnaXMtcnVubmluZycsICdpcy1zdWNjZXNzJywgJ2lzLWVycm9yJyk7XHJcbiAgICBidXR0b24ucmVtb3ZlQXR0cmlidXRlKCdhcmlhLWJ1c3knKTtcclxuICAgIGJ1dHRvbi50aXRsZSA9ICflr7zlhaXliLDlvZPliY3miZPlvIDlnLrmma/miJbpooTliLbkvZMnO1xyXG4gICAgZWxlbWVudCgnI2ltcG9ydC1idXR0b24tbGFiZWwnKS50ZXh0Q29udGVudCA9ICflvIDlp4vlr7zlhaUnO1xyXG4gICAgZWxlbWVudCgnI2ltcG9ydC1idXR0b24tcGVyY2VudCcpLnRleHRDb250ZW50ID0gJ+KGkic7XHJcbiAgICAoZWxlbWVudCgnI2ltcG9ydC1idXR0b24tcHJvZ3Jlc3MnKSBhcyBIVE1MRWxlbWVudCkuc3R5bGUud2lkdGggPSAnMCUnO1xyXG59XHJcblxyXG5mdW5jdGlvbiBpbXBvcnRQcm9ncmVzcyhldmVudDogUHJvZ3Jlc3NFdmVudCk6IG51bWJlciB7XHJcbiAgICBjb25zdCB2YWx1ZSA9IE1hdGgubWF4KDAsIE1hdGgubWluKDEsIGV2ZW50LnZhbHVlKSk7XHJcbiAgICBpZiAoZXZlbnQucGhhc2UgPT09ICdhc3NldHMnKSB7XHJcbiAgICAgICAgcmV0dXJuIDAuMDUgKyB2YWx1ZSAqIDAuNTU7XHJcbiAgICB9XHJcbiAgICBpZiAoZXZlbnQucGhhc2UgPT09ICdzY2VuZScpIHtcclxuICAgICAgICByZXR1cm4gMC42ICsgdmFsdWUgKiAwLjM4O1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIGV2ZW50LnBoYXNlID09PSAnZG9uZScgPyAxIDogMDtcclxufVxyXG5cclxuZnVuY3Rpb24gdXBkYXRlUHJvZ3Jlc3MoZXZlbnQ6IFByb2dyZXNzRXZlbnQpOiB2b2lkIHtcclxuICAgIGlmIChldmVudC5iYXRjaCAmJiBiYXRjaEl0ZW1zLmxlbmd0aCkge1xyXG4gICAgICAgIGJhdGNoUHJvZ3Jlc3MgPSBldmVudC5iYXRjaDtcclxuICAgICAgICBjb25zdCBjdXJyZW50Um93ID0gZXZlbnQuYmF0Y2guaXRlbXMuZmluZCgoaXRlbSkgPT4gaXRlbS5pZCA9PT0gZXZlbnQuYmF0Y2ghLml0ZW1JZCk7XHJcbiAgICAgICAgY29uc3QgY3VycmVudCA9IGN1cnJlbnRSb3c/LnN0YXR1cyA9PT0gJ3J1bm5pbmcnID8gaW1wb3J0UHJvZ3Jlc3MoZXZlbnQpIDogMDtcclxuICAgICAgICBldmVudCA9IHtcclxuICAgICAgICAgICAgLi4uZXZlbnQsXHJcbiAgICAgICAgICAgIHZhbHVlOiBNYXRoLm1pbigxLCAoZXZlbnQuYmF0Y2guY29tcGxldGVkICsgY3VycmVudCkgLyBNYXRoLm1heCgxLCBldmVudC5iYXRjaC50b3RhbCkpLFxyXG4gICAgICAgICAgICBtZXNzYWdlOiBgJHtldmVudC5iYXRjaC5pbmRleH0gLyAke2V2ZW50LmJhdGNoLnRvdGFsfSDCtyAke2V2ZW50LmJhdGNoLm5hbWV9IMK3ICR7ZXZlbnQubWVzc2FnZX1gLFxyXG4gICAgICAgIH07XHJcbiAgICAgICAgcmVuZGVyQmF0Y2hSZXN1bHRzKCk7XHJcbiAgICB9XHJcbiAgICBpZiAoWydmZXRjaCcsICdhc3NldHMnLCAnc2NlbmUnXS5pbmNsdWRlcyhldmVudC5waGFzZSkpIHNldEJ1c3kodHJ1ZSk7XHJcbiAgICB3b3JrZmxvdz8ucHJvZ3Jlc3MoZXZlbnQpO1xyXG4gICAgY29uc3QgcmVnaW9uID0gZWxlbWVudCgnI3Byb2dyZXNzLXJlZ2lvbicpO1xyXG4gICAgY29uc3QgYnVzeSA9IFsnZmV0Y2gnLCAnYXNzZXRzJywgJ3NjZW5lJ10uaW5jbHVkZXMoZXZlbnQucGhhc2UpO1xyXG4gICAgcmVnaW9uLmNsYXNzTGlzdC50b2dnbGUoJ2lzLWJ1c3knLCBidXN5KTtcclxuICAgIHJlZ2lvbi5jbGFzc0xpc3QudG9nZ2xlKCdpcy1lcnJvcicsIGV2ZW50LnBoYXNlID09PSAnZXJyb3InKTtcclxuICAgIGVsZW1lbnQoJyNwcm9ncmVzcy1sYWJlbCcpLnRleHRDb250ZW50ID0gZXZlbnQubWVzc2FnZTtcclxuICAgIGNvbnN0IHZhbHVlID0gTWF0aC5tYXgoMCwgTWF0aC5taW4oMSwgZXZlbnQudmFsdWUpKTtcclxuICAgIGVsZW1lbnQoJyNwcm9ncmVzcy1wZXJjZW50JykudGV4dENvbnRlbnQgPSBgJHtNYXRoLnJvdW5kKHZhbHVlICogMTAwKX0lYDtcclxuICAgIChlbGVtZW50KCcjcHJvZ3Jlc3MtYmFyJykgYXMgSFRNTEVsZW1lbnQpLnN0eWxlLndpZHRoID0gYCR7dmFsdWUgKiAxMDB9JWA7XHJcbiAgICBjb25zdCBidXR0b24gPSBlbGVtZW50PEhUTUxCdXR0b25FbGVtZW50PignI2ltcG9ydC1idXR0b24nKTtcclxuICAgIGNvbnN0IGltcG9ydGluZyA9IGV2ZW50LnBoYXNlID09PSAnYXNzZXRzJyB8fCBldmVudC5waGFzZSA9PT0gJ3NjZW5lJztcclxuICAgIGlmIChpbXBvcnRCdXR0b25SZXNldFRpbWVyKSB7XHJcbiAgICAgICAgY2xlYXJUaW1lb3V0KGltcG9ydEJ1dHRvblJlc2V0VGltZXIpO1xyXG4gICAgICAgIGltcG9ydEJ1dHRvblJlc2V0VGltZXIgPSBudWxsO1xyXG4gICAgfVxyXG4gICAgaWYgKGltcG9ydGluZykge1xyXG4gICAgICAgIGNvbnN0IHByb2dyZXNzID0gZXZlbnQuYmF0Y2ggPyB2YWx1ZSA6IGltcG9ydFByb2dyZXNzKGV2ZW50KTtcclxuICAgICAgICBidXR0b24uY2xhc3NMaXN0LmFkZCgnaXMtcnVubmluZycpO1xyXG4gICAgICAgIGJ1dHRvbi5jbGFzc0xpc3QucmVtb3ZlKCdpcy1zdWNjZXNzJywgJ2lzLWVycm9yJyk7XHJcbiAgICAgICAgYnV0dG9uLnNldEF0dHJpYnV0ZSgnYXJpYS1idXN5JywgJ3RydWUnKTtcclxuICAgICAgICBidXR0b24udGl0bGUgPSBldmVudC5tZXNzYWdlO1xyXG4gICAgICAgIGVsZW1lbnQoJyNpbXBvcnQtYnV0dG9uLWxhYmVsJykudGV4dENvbnRlbnQgPSBldmVudC5waGFzZSA9PT0gJ2Fzc2V0cycgPyAn5YeG5aSH6LWE5rqQJyA6ICfmnoTlu7roioLngrknO1xyXG4gICAgICAgIGVsZW1lbnQoJyNpbXBvcnQtYnV0dG9uLXBlcmNlbnQnKS50ZXh0Q29udGVudCA9IGAke01hdGgucm91bmQocHJvZ3Jlc3MgKiAxMDApfSVgO1xyXG4gICAgICAgIChlbGVtZW50KCcjaW1wb3J0LWJ1dHRvbi1wcm9ncmVzcycpIGFzIEhUTUxFbGVtZW50KS5zdHlsZS53aWR0aCA9IGAke3Byb2dyZXNzICogMTAwfSVgO1xyXG4gICAgfSBlbHNlIGlmIChldmVudC5waGFzZSA9PT0gJ2RvbmUnKSB7XHJcbiAgICAgICAgYnV0dG9uLmNsYXNzTGlzdC5yZW1vdmUoJ2lzLXJ1bm5pbmcnLCAnaXMtZXJyb3InKTtcclxuICAgICAgICBidXR0b24uY2xhc3NMaXN0LmFkZCgnaXMtc3VjY2VzcycpO1xyXG4gICAgICAgIGJ1dHRvbi5yZW1vdmVBdHRyaWJ1dGUoJ2FyaWEtYnVzeScpO1xyXG4gICAgICAgIGVsZW1lbnQoJyNpbXBvcnQtYnV0dG9uLWxhYmVsJykudGV4dENvbnRlbnQgPSAn5a+85YWl5a6M5oiQJztcclxuICAgICAgICBlbGVtZW50KCcjaW1wb3J0LWJ1dHRvbi1wZXJjZW50JykudGV4dENvbnRlbnQgPSAnMTAwJSc7XHJcbiAgICAgICAgKGVsZW1lbnQoJyNpbXBvcnQtYnV0dG9uLXByb2dyZXNzJykgYXMgSFRNTEVsZW1lbnQpLnN0eWxlLndpZHRoID0gJzEwMCUnO1xyXG4gICAgICAgIGltcG9ydEJ1dHRvblJlc2V0VGltZXIgPSBzZXRUaW1lb3V0KHJlc2V0SW1wb3J0QnV0dG9uLCAxNDAwKTtcclxuICAgIH0gZWxzZSBpZiAoZXZlbnQucGhhc2UgPT09ICdlcnJvcicgfHwgZXZlbnQucGhhc2UgPT09ICdjYW5jZWxsZWQnKSB7XHJcbiAgICAgICAgYnV0dG9uLmNsYXNzTGlzdC5yZW1vdmUoJ2lzLXJ1bm5pbmcnLCAnaXMtc3VjY2VzcycpO1xyXG4gICAgICAgIGJ1dHRvbi5jbGFzc0xpc3QuYWRkKCdpcy1lcnJvcicpO1xyXG4gICAgICAgIGJ1dHRvbi5yZW1vdmVBdHRyaWJ1dGUoJ2FyaWEtYnVzeScpO1xyXG4gICAgICAgIGVsZW1lbnQoJyNpbXBvcnQtYnV0dG9uLWxhYmVsJykudGV4dENvbnRlbnQgPSBldmVudC5waGFzZSA9PT0gJ2NhbmNlbGxlZCcgPyAn5bey5Y+W5raIJyA6ICflr7zlhaXlpLHotKUnO1xyXG4gICAgICAgIGVsZW1lbnQoJyNpbXBvcnQtYnV0dG9uLXBlcmNlbnQnKS50ZXh0Q29udGVudCA9ICfph43or5UnO1xyXG4gICAgICAgIGltcG9ydEJ1dHRvblJlc2V0VGltZXIgPSBzZXRUaW1lb3V0KHJlc2V0SW1wb3J0QnV0dG9uLCAxODAwKTtcclxuICAgIH1cclxuICAgIGlmIChbJ2RvbmUnLCAnZXJyb3InLCAnY2FuY2VsbGVkJywgJ2lkbGUnXS5pbmNsdWRlcyhldmVudC5waGFzZSkpIHtcclxuICAgICAgICBzZXRCdXN5KGZhbHNlKTtcclxuICAgIH1cclxuICAgIGlmIChldmVudC5waGFzZSA9PT0gJ2RvbmUnICYmICF3b3JrZmxvdz8ucGVuZGluZyAmJiBwZW5kaW5nSW1wb3J0UmV2aWV3KSB7XHJcbiAgICAgICAgY29uc3QgcmV2aWV3ID0gcGVuZGluZ0ltcG9ydFJldmlldztcclxuICAgICAgICBwZW5kaW5nSW1wb3J0UmV2aWV3ID0gbnVsbDtcclxuICAgICAgICB3b3JrZmxvdz8uY29tcGxldGUoeyByZXZpZXcgfSk7XHJcbiAgICAgICAgaW1wb3J0UmV2aWV3UGFuZWw/Lm9wZW4ocmV2aWV3KTtcclxuICAgIH1cclxuICAgIGlmIChldmVudC5iYXRjaD8ucmVzdWx0ICYmICFiYXRjaEltcG9ydFBlbmRpbmcgJiYgYmF0Y2hJdGVtcy5sZW5ndGgpIHtcclxuICAgICAgICBpZiAoYmF0Y2hSZWNvdmVyeVRpbWVyKSBjbGVhclRpbWVvdXQoYmF0Y2hSZWNvdmVyeVRpbWVyKTtcclxuICAgICAgICB3b3JrZmxvdz8uZW5kKCk7IHNldEJ1c3koZmFsc2UpOyBjb21wbGV0ZUJhdGNoUHJlc2VudGF0aW9uKGV2ZW50LmJhdGNoLnJlc3VsdCk7XHJcbiAgICB9XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGRlc2NlbmRhbnRzKG5vZGU6IFRyZWVOb2RlRHRvKTogVHJlZU5vZGVEdG9bXSB7XHJcbiAgICByZXR1cm4gbm9kZS5jaGlsZHJlbi5mbGF0TWFwKChjaGlsZCkgPT4gW2NoaWxkLCAuLi5kZXNjZW5kYW50cyhjaGlsZCldKTtcclxufVxyXG5cclxudHlwZSBOb2RlRWRpdG9yU3RhdGUgPSBQaWNrPFBhbmVsU3RhdGUsICdkb2N1bWVudCcgfCAncHJlZmVycmVkQWN0aW9ucycgfCAnYWN0aW9ucycgfCAna2luZHMnIHwgJ2NvbW1vbkxpc3RQcmVmYWJzJyB8ICdyZW5kZXJLaW5kcydcclxuICAgIHwgJ3BhdGNoZXMnIHwgJ2V4cGxpY2l0SWRzJyB8ICduYW1lcycgfCAncmVuYW1lZElkcycgfCAnZGVmYXVsdHMnPjtcclxuXHJcbmZ1bmN0aW9uIGNvbW1vbkxpc3RQcmV2aWV3KGVkaXRvcjogTm9kZUVkaXRvclN0YXRlID0gc3RhdGUpIHtcclxuICAgIGNvbnN0IHNlbGVjdGlvbnMgPSBuZXcgTWFwKFsuLi5lZGl0b3IuY29tbW9uTGlzdFByZWZhYnNdLmZpbHRlcigoW2lkLCB1cmxdKSA9PlxyXG4gICAgICAgIGVkaXRvci5raW5kcy5nZXQoaWQpID09PSAnY29tbW9uTGlzdCcgJiYgQm9vbGVhbihjb21tb25MaXN0UHJlZmFiRm9yVXJsKHVybCkpKSk7XHJcbiAgICByZXR1cm4gYXBwbHlDb21tb25MaXN0UHJldmlldyhlZGl0b3IuZG9jdW1lbnQ/LnRyZWUgPz8gW10sIGVkaXRvci5wcmVmZXJyZWRBY3Rpb25zLCBzZWxlY3Rpb25zLCBlZGl0b3IuZXhwbGljaXRJZHMsXHJcbiAgICAgICAgc3RhdGUuc2V0dGluZ3MuaW1wb3J0SGlkZGVuTGF5ZXJzICE9PSBmYWxzZSk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIG1pc3NpbmdDb21tb25MaXN0KGVkaXRvcjogTm9kZUVkaXRvclN0YXRlKTogVHJlZU5vZGVEdG8gfCB1bmRlZmluZWQge1xyXG4gICAgcmV0dXJuIGZsYXR0ZW4oZWRpdG9yLmRvY3VtZW50Py50cmVlID8/IFtdKS5maW5kKChub2RlKSA9PiBlZGl0b3Iua2luZHMuZ2V0KG5vZGUuaWQpID09PSAnY29tbW9uTGlzdCdcclxuICAgICAgICAmJiBlZGl0b3IuYWN0aW9ucy5nZXQobm9kZS5pZCkgPT09ICdnZW5lcmF0ZScgJiYgIWNvbW1vbkxpc3RQcmVmYWJGb3JVcmwoZWRpdG9yLmNvbW1vbkxpc3RQcmVmYWJzLmdldChub2RlLmlkKSkpO1xyXG59XHJcblxyXG5mdW5jdGlvbiBjb21tb25MaXN0VmFsaWRhdGlvbkVycm9yKCk6IHN0cmluZyB8IHVuZGVmaW5lZCB7XHJcbiAgICBpZiAoYmF0Y2hJdGVtcy5sZW5ndGgpIHtcclxuICAgICAgICBmb3IgKGNvbnN0IGVudHJ5IG9mIHNlbGVjdGVkRnJhbWVzKCkpIHtcclxuICAgICAgICAgICAgY29uc3QgZWRpdG9yID0gZW50cnkuaXRlbS5pZCA9PT0gYWN0aXZlQmF0Y2hJZCA/IHN0YXRlIDogZW50cnkuZWRpdG9yID8/IGluaXRpYWxGcmFtZUVkaXRvcihlbnRyeS5pdGVtLmRvY3VtZW50KTtcclxuICAgICAgICAgICAgY29uc3QgbWlzc2luZyA9IG1pc3NpbmdDb21tb25MaXN0KGVkaXRvcik7XHJcbiAgICAgICAgICAgIGlmIChtaXNzaW5nKSByZXR1cm4gYOivt+S4uuKAnCR7ZnJhbWVOYW1lKGVudHJ5KX0gLyAke2VkaXRvci5uYW1lcy5nZXQobWlzc2luZy5pZCkgPz8gbWlzc2luZy5uYW1lfeKAnemAieaLqeWFrOWFsSBMaXN0IOmihOWItuS9k+OAgmA7XHJcbiAgICAgICAgfVxyXG4gICAgfSBlbHNlIHtcclxuICAgICAgICBjb25zdCBtaXNzaW5nID0gbWlzc2luZ0NvbW1vbkxpc3Qoc3RhdGUpO1xyXG4gICAgICAgIGlmIChtaXNzaW5nKSByZXR1cm4gYOivt+S4uuKAnCR7ZWZmZWN0aXZlTm9kZU5hbWUobWlzc2luZyl94oCd6YCJ5oup5YWs5YWxIExpc3Qg6aKE5Yi25L2T44CCYDtcclxuICAgIH1cclxuICAgIHJldHVybiB1bmRlZmluZWQ7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIG5vZGVPdmVycmlkZShub2RlOiBUcmVlTm9kZUR0bywgZWRpdG9yOiBOb2RlRWRpdG9yU3RhdGUsIGVmZmVjdGl2ZTogYm9vbGVhbik6IEltcG9ydE92ZXJyaWRlIHtcclxuICAgIGNvbnN0IGFjdGlvbiA9IChlZmZlY3RpdmUgPyBlZGl0b3IuYWN0aW9ucyA6IGVkaXRvci5wcmVmZXJyZWRBY3Rpb25zKS5nZXQobm9kZS5pZCkgPz8gc21hcnRBY3Rpb25Gb3JOb2RlKG5vZGUpO1xyXG4gICAgY29uc3QgZ2VuZXJhdGVkS2luZCA9IGVkaXRvci5raW5kcy5nZXQobm9kZS5pZCkgPz8gbm9kZS5raW5kO1xyXG4gICAgY29uc3QgY29tbW9uTGlzdCA9IGdlbmVyYXRlZEtpbmQgPT09ICdjb21tb25MaXN0JyA/IGNvbW1vbkxpc3RQcmVmYWJGb3JVcmwoZWRpdG9yLmNvbW1vbkxpc3RQcmVmYWJzLmdldChub2RlLmlkKSkgOiB1bmRlZmluZWQ7XHJcbiAgICBjb25zdCBhY3RpdmVMaXN0ID0gYWN0aW9uID09PSAnZ2VuZXJhdGUnICYmIEJvb2xlYW4oY29tbW9uTGlzdCk7XHJcbiAgICBjb25zdCBraW5kID0gYWN0aW9uID09PSAnZW1wdHknID8gJ25vZGUnXHJcbiAgICAgICAgOiBhY3Rpb24gPT09ICdyZW5kZXInID8gZWRpdG9yLnJlbmRlcktpbmRzLmdldChub2RlLmlkKSA/PyAoZ2VuZXJhdGVkS2luZCA9PT0gJ2J1dHRvbicgPyAnYnV0dG9uJyA6ICdzcHJpdGUnKVxyXG4gICAgICAgIDogZ2VuZXJhdGVkS2luZDtcclxuICAgIGNvbnN0IGNob3NlbktpbmQgPSBraW5kID09PSAnY29tbW9uTGlzdCcgJiYgIWNvbW1vbkxpc3QgPyBlZGl0b3IuZGVmYXVsdHMuZ2V0KG5vZGUuaWQpPy5raW5kID8/IG5vZGUua2luZCA6IGtpbmQ7XHJcbiAgICBjb25zdCB2YWx1ZTogSW1wb3J0T3ZlcnJpZGUgPSB7XHJcbiAgICAgICAgaWQ6IG5vZGUuaWQsIGFjdGlvbixcclxuICAgICAgICBraW5kOiBpc05vZGVPdmVycmlkZUtpbmQoY2hvc2VuS2luZCkgPyBjaG9zZW5LaW5kIDogJ2F1dG8nLFxyXG4gICAgICAgIG5pbmVTbGljZTogYWN0aW9uICE9PSAnZW1wdHknICYmICFhY3RpdmVMaXN0ICYmIGVkaXRvci5wYXRjaGVzLmhhcyhub2RlLmlkKSwgZXhwbGljaXQ6IGVkaXRvci5leHBsaWNpdElkcy5oYXMobm9kZS5pZCksXHJcbiAgICAgICAgLi4uKGNvbW1vbkxpc3QgPyB7IGNvbW1vbkxpc3RQcmVmYWI6IGNvbW1vbkxpc3QudXJsIH0gOiB7fSksXHJcbiAgICAgICAgLi4uKGVkaXRvci5yZW5hbWVkSWRzLmhhcyhub2RlLmlkKSA/IHsgbmFtZTogZWRpdG9yLm5hbWVzLmdldChub2RlLmlkKSA/PyBub2RlLm5hbWUgfSA6IHt9KSxcclxuICAgIH07XHJcbiAgICByZXR1cm4gbm9ybWFsaXplRmlnbWFTbGljZURlY2lzaW9uKHZhbHVlLCBhY3RpdmVMaXN0ID8gZmFsc2UgOiBub2RlLnBhdGNoQ2FuZGlkYXRlKTtcclxufVxyXG5cclxuZnVuY3Rpb24gcmVjb25jaWxlQWN0aW9ucygpOiB2b2lkIHtcclxuICAgIGNvbnN0IHByZXZpZXcgPSBjb21tb25MaXN0UHJldmlldygpO1xyXG4gICAgc3RhdGUucGF0Y2hlcyA9IGRlZmF1bHROaW5lU2xpY2VJZHMocHJldmlldy50cmVlKTtcclxuICAgIGNvbnN0IGVmZmVjdGl2ZSA9IHJlc29sdmVFZmZlY3RpdmVBY3Rpb25zKFxyXG4gICAgICAgIHByZXZpZXcudHJlZSxcclxuICAgICAgICBwcmV2aWV3LnByZWZlcnJlZEFjdGlvbnMsXHJcbiAgICAgICAgc3RhdGUucGF0Y2hlcyxcclxuICAgICAgICBzdGF0ZS5leHBsaWNpdElkcyxcclxuICAgICAgICBzdGF0ZS5yZW5hbWVkSWRzLFxyXG4gICAgICAgIHN0YXRlLnNldHRpbmdzLmltcG9ydEhpZGRlbkxheWVycyAhPT0gZmFsc2UsXHJcbiAgICApO1xyXG4gICAgc3RhdGUuYWN0aW9ucyA9IGVmZmVjdGl2ZS5hY3Rpb25zO1xyXG4gICAgc3RhdGUuc3VwcHJlc3NlZCA9IGVmZmVjdGl2ZS5zdXBwcmVzc2VkO1xyXG59XHJcblxyXG5mdW5jdGlvbiByZWNvbmNpbGVCYXRjaFZpc2liaWxpdHkoKTogdm9pZCB7XHJcbiAgICByZW1lbWJlckFjdGl2ZUZyYW1lKCk7XHJcbiAgICBmb3IgKGNvbnN0IGVudHJ5IG9mIGJhdGNoSXRlbXMpIHtcclxuICAgICAgICBpZiAoIWVudHJ5LmVkaXRvcj8uZG9jdW1lbnQpIGNvbnRpbnVlO1xyXG4gICAgICAgIGNvbnN0IGVkaXRvciA9IGVudHJ5LmVkaXRvcjtcclxuICAgICAgICBjb25zdCBwcmV2aWV3ID0gY29tbW9uTGlzdFByZXZpZXcoZWRpdG9yKTtcclxuICAgICAgICBlZGl0b3IucGF0Y2hlcyA9IGRlZmF1bHROaW5lU2xpY2VJZHMocHJldmlldy50cmVlKTtcclxuICAgICAgICBjb25zdCBlZmZlY3RpdmUgPSByZXNvbHZlRWZmZWN0aXZlQWN0aW9ucyhwcmV2aWV3LnRyZWUsIHByZXZpZXcucHJlZmVycmVkQWN0aW9ucyxcclxuICAgICAgICAgICAgZWRpdG9yLnBhdGNoZXMsIGVkaXRvci5leHBsaWNpdElkcywgZWRpdG9yLnJlbmFtZWRJZHMsIHN0YXRlLnNldHRpbmdzLmltcG9ydEhpZGRlbkxheWVycyAhPT0gZmFsc2UpO1xyXG4gICAgICAgIGVkaXRvci5hY3Rpb25zID0gZWZmZWN0aXZlLmFjdGlvbnM7XHJcbiAgICAgICAgZWRpdG9yLnN1cHByZXNzZWQgPSBlZmZlY3RpdmUuc3VwcHJlc3NlZDtcclxuICAgIH1cclxuICAgIHJlY29uY2lsZUFjdGlvbnMoKTtcclxuICAgIHJlbWVtYmVyQWN0aXZlRnJhbWUoKTtcclxufVxyXG5cclxuYXN5bmMgZnVuY3Rpb24gc2V0SW1wb3J0SGlkZGVuTGF5ZXJzKGVuYWJsZWQ6IGJvb2xlYW4pOiBQcm9taXNlPHZvaWQ+IHtcclxuICAgIGlmIChzdGF0ZS5idXN5KSByZXR1cm47XHJcbiAgICBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjaW1wb3J0LWhpZGRlbi1sYXllcnMnKS5jaGVja2VkID0gZW5hYmxlZDtcclxuICAgIGNvbnN0IHNldHRpbmdzID0gcmVhZFNldHRpbmdzKGZhbHNlKSA/PyB7IC4uLnN0YXRlLnNldHRpbmdzLCBpbXBvcnRIaWRkZW5MYXllcnM6IGVuYWJsZWQgfTtcclxuICAgIHN0YXRlLnNldHRpbmdzID0gc2V0dGluZ3M7XHJcbiAgICByZWNvbmNpbGVCYXRjaFZpc2liaWxpdHkoKTtcclxuICAgIHJlbmRlclRyZWUoKTsgcmVuZGVyRm9udE1hcCgpOyB1cGRhdGVTdW1tYXJ5KCk7XHJcbiAgICBhd2FpdCBwZXJzaXN0UGFuZWxTZXR0aW5ncyhzZXR0aW5ncyk7XHJcbiAgICBjb25zdCBhY3RpdmUgPSBiYXRjaEl0ZW1zLmZpbmQoKHsgaXRlbSB9KSA9PiBpdGVtLmlkID09PSBhY3RpdmVCYXRjaElkKTtcclxuICAgIGlmIChhY3RpdmUgJiYgaWdub3JlZEhpZGRlbkZyYW1lKGFjdGl2ZSkgJiYgc2VsZWN0ZWRGcmFtZXMoKS5sZW5ndGgpIGF3YWl0IGFjdGl2YXRlRnJhbWUoc2VsZWN0ZWRGcmFtZXMoKVswXS5pdGVtLmlkKTtcclxufVxyXG5cclxuZnVuY3Rpb24gc2V0QWN0aW9uKG5vZGU6IFRyZWVOb2RlRHRvLCBhY3Rpb246IEltcG9ydEFjdGlvbik6IHZvaWQge1xyXG4gICAgc3RhdGUucHJlZmVycmVkQWN0aW9ucy5zZXQobm9kZS5pZCwgc2FmZUFjdGlvbihub2RlLCBhY3Rpb24sIHN0YXRlLmtpbmRzLmdldChub2RlLmlkKSA9PT0gJ2NvbW1vbkxpc3QnXHJcbiAgICAgICAgJiYgQm9vbGVhbihjb21tb25MaXN0UHJlZmFiRm9yVXJsKHN0YXRlLmNvbW1vbkxpc3RQcmVmYWJzLmdldChub2RlLmlkKSkpKSk7XHJcbiAgICByZWNvbmNpbGVBY3Rpb25zKCk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGVmZmVjdGl2ZU5vZGVOYW1lKG5vZGU6IFRyZWVOb2RlRHRvKTogc3RyaW5nIHtcclxuICAgIHJldHVybiBzdGF0ZS5uYW1lcy5nZXQobm9kZS5pZCkgPz8gbm9kZS5uYW1lO1xyXG59XHJcblxyXG5mdW5jdGlvbiB1cGRhdGVQcmV2aWV3TWV0YShub2RlOiBUcmVlTm9kZUR0byk6IHZvaWQge1xyXG4gICAgZWxlbWVudCgnI3ByZXZpZXctbWV0YScpLnRleHRDb250ZW50ID0gYCR7ZWZmZWN0aXZlTm9kZU5hbWUobm9kZSl9IMK3ICR7TWF0aC5yb3VuZChub2RlLndpZHRoKX3DlyR7TWF0aC5yb3VuZChub2RlLmhlaWdodCl9YDtcclxufVxyXG5cclxuZnVuY3Rpb24gZXhwbGljaXRPdmVycmlkZXMoKTogSW1wb3J0T3ZlcnJpZGVbXSB7XHJcbiAgICBpZiAoIXN0YXRlLmRvY3VtZW50KSB7XHJcbiAgICAgICAgcmV0dXJuIFtdO1xyXG4gICAgfVxyXG4gICAgcmV0dXJuIGZsYXR0ZW4oc3RhdGUuZG9jdW1lbnQudHJlZSlcclxuICAgICAgICAuZmlsdGVyKChub2RlKSA9PiBzdGF0ZS5leHBsaWNpdElkcy5oYXMobm9kZS5pZCkgfHwgc3RhdGUucmVuYW1lZElkcy5oYXMobm9kZS5pZCkpXHJcbiAgICAgICAgLm1hcCgobm9kZSkgPT4gbm9kZU92ZXJyaWRlKG5vZGUsIHN0YXRlLCBmYWxzZSkpO1xyXG59XHJcblxyXG5mdW5jdGlvbiBwZXJzaXN0Tm9kZU92ZXJyaWRlcygpOiB2b2lkIHtcclxuICAgIGlmICghc3RhdGUuZG9jdW1lbnQgfHwgbWlzc2luZ0NvbW1vbkxpc3Qoc3RhdGUpKSB7XHJcbiAgICAgICAgcmV0dXJuO1xyXG4gICAgfVxyXG4gICAgY29uc3QgZmlsZUtleSA9IHN0YXRlLmRvY3VtZW50LmZpbGVLZXk7XHJcbiAgICBjb25zdCBhY3RpdmUgPSBiYXRjaEl0ZW1zLmZpbmQoKHsgaXRlbSB9KSA9PiBpdGVtLmlkID09PSBhY3RpdmVCYXRjaElkKTtcclxuICAgIGlmIChhY3RpdmUpIHsgYWN0aXZlLmNvbmZpZ3VyZWQgPSB0cnVlOyByZW1lbWJlckFjdGl2ZUZyYW1lKCk7IHJlbmRlckJhdGNoKCk7IH1cclxuICAgIGNvbnN0IG92ZXJyaWRlcyA9IGV4cGxpY2l0T3ZlcnJpZGVzKCk7XHJcbiAgICBjb25zdCBzY29wZUlkcyA9IGZsYXR0ZW4oc3RhdGUuZG9jdW1lbnQudHJlZSkubWFwKChub2RlKSA9PiBub2RlLmlkKTtcclxuICAgIC8vIFNlcmlhbGl6ZSB3cml0ZXMgc28gYSBzbG93ZXIgZWFybGllciByZXF1ZXN0IGNhbiBuZXZlciBvdmVyd3JpdGUgYSBuZXdlclxyXG4gICAgLy8gc3RyYXRlZ3kgc25hcHNob3QgYWZ0ZXIgcmFwaWQgc2VsZWN0IGNoYW5nZXMuXHJcbiAgICBub2RlT3ZlcnJpZGVTYXZlVGFzayA9IG5vZGVPdmVycmlkZVNhdmVUYXNrXHJcbiAgICAgICAgLmNhdGNoKCgpID0+IHVuZGVmaW5lZClcclxuICAgICAgICAudGhlbihhc3luYyAoKSA9PiB7XHJcbiAgICAgICAgICAgIGF3YWl0IHJlcXVlc3Q8SW1wb3J0T3ZlcnJpZGVbXT4oJ3NhdmUtbm9kZS1vdmVycmlkZXMnLCBmaWxlS2V5LCBvdmVycmlkZXMsIHNjb3BlSWRzKTtcclxuICAgICAgICB9KVxyXG4gICAgICAgIC5jYXRjaCgoZXJyb3IpID0+IHtcclxuICAgICAgICAgICAgc2hvd1RvYXN0KGVycm9yTWVzc2FnZShlcnJvciwgJ+iKgueCueetlueVpeS/neWtmOWksei0peOAgicpLCB0cnVlKTtcclxuICAgICAgICB9KTtcclxufVxyXG5cclxuZnVuY3Rpb24gbWF0Y2hlcyhub2RlOiBUcmVlTm9kZUR0byk6IGJvb2xlYW4ge1xyXG4gICAgaWYgKCFzdGF0ZS5zZWFyY2gpIHtcclxuICAgICAgICByZXR1cm4gdHJ1ZTtcclxuICAgIH1cclxuICAgIGNvbnN0IGhheXN0YWNrID0gYCR7ZWZmZWN0aXZlTm9kZU5hbWUobm9kZSl9ICR7bm9kZS5uYW1lfSAke25vZGUudHlwZX0gJHtub2RlLmlkfWAudG9Mb3dlckNhc2UoKTtcclxuICAgIGlmIChoYXlzdGFjay5pbmNsdWRlcyhzdGF0ZS5zZWFyY2gpKSB7XHJcbiAgICAgICAgcmV0dXJuIHRydWU7XHJcbiAgICB9XHJcbiAgICByZXR1cm4gbm9kZS5jaGlsZHJlbi5zb21lKG1hdGNoZXMpO1xyXG59XHJcblxyXG5mdW5jdGlvbiBvcHRpb24odmFsdWU6IHN0cmluZywgbGFiZWw6IHN0cmluZyk6IEhUTUxPcHRpb25FbGVtZW50IHtcclxuICAgIGNvbnN0IGl0ZW0gPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdvcHRpb24nKTtcclxuICAgIGl0ZW0udmFsdWUgPSB2YWx1ZTtcclxuICAgIGl0ZW0udGV4dENvbnRlbnQgPSBsYWJlbDtcclxuICAgIHJldHVybiBpdGVtO1xyXG59XHJcblxyXG5mdW5jdGlvbiBtYWtlU2VsZWN0KFxyXG4gICAgY2xhc3NOYW1lOiBzdHJpbmcsXHJcbiAgICB2YWx1ZTogc3RyaW5nLFxyXG4gICAgaXRlbXM6IEFycmF5PFtzdHJpbmcsIHN0cmluZ10+LFxyXG4gICAgbGFiZWw6IHN0cmluZyxcclxuKTogSFRNTFNlbGVjdEVsZW1lbnQge1xyXG4gICAgY29uc3Qgc2VsZWN0ID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnc2VsZWN0Jyk7XHJcbiAgICBzZWxlY3QuY2xhc3NOYW1lID0gY2xhc3NOYW1lO1xyXG4gICAgc2VsZWN0LnNldEF0dHJpYnV0ZSgnYXJpYS1sYWJlbCcsIGxhYmVsKTtcclxuICAgIGZvciAoY29uc3QgW2tleSwgdGV4dF0gb2YgaXRlbXMpIHtcclxuICAgICAgICBzZWxlY3QuYXBwZW5kQ2hpbGQob3B0aW9uKGtleSwgdGV4dCkpO1xyXG4gICAgfVxyXG4gICAgc2VsZWN0LnZhbHVlID0gdmFsdWU7XHJcbiAgICByZXR1cm4gc2VsZWN0O1xyXG59XHJcblxyXG5mdW5jdGlvbiBhcHBlbmRUcmVlTm9kZShjb250YWluZXI6IEhUTUxFbGVtZW50LCBub2RlOiBUcmVlTm9kZUR0bywgZGVwdGg6IG51bWJlcik6IHZvaWQge1xyXG4gICAgaWYgKCFtYXRjaGVzKG5vZGUpKSB7XHJcbiAgICAgICAgcmV0dXJuO1xyXG4gICAgfVxyXG4gICAgY29uc3Qgcm93ID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnZGl2Jyk7XHJcbiAgICByb3cuY2xhc3NOYW1lID0gYHRyZWUtcm93JHtzdGF0ZS5zZWxlY3RlZElkID09PSBub2RlLmlkID8gJyBpcy1zZWxlY3RlZCcgOiAnJ31gO1xyXG4gICAgcm93LmRhdGFzZXQubm9kZUlkID0gbm9kZS5pZDtcclxuICAgIHJvdy5zZXRBdHRyaWJ1dGUoJ3JvbGUnLCAndHJlZWl0ZW0nKTtcclxuICAgIHJvdy5zZXRBdHRyaWJ1dGUoJ2FyaWEtbGV2ZWwnLCBTdHJpbmcoZGVwdGggKyAxKSk7XHJcblxyXG4gICAgY29uc3QgbWFpbiA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ2RpdicpO1xyXG4gICAgbWFpbi5jbGFzc05hbWUgPSAnbm9kZS1tYWluJztcclxuICAgIG1haW4uc3R5bGUuc2V0UHJvcGVydHkoJy0tZGVwdGgnLCBTdHJpbmcoZGVwdGgpKTtcclxuICAgIGNvbnN0IGNvbGxhcHNlID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnYnV0dG9uJyk7XHJcbiAgICBjb2xsYXBzZS5jbGFzc05hbWUgPSBgY29sbGFwc2Uke25vZGUuY2hpbGRyZW4ubGVuZ3RoID8gJycgOiAnIGlzLWxlYWYnfWA7XHJcbiAgICBjb2xsYXBzZS50eXBlID0gJ2J1dHRvbic7XHJcbiAgICBjb2xsYXBzZS5kYXRhc2V0LmNvbGxhcHNlID0gbm9kZS5pZDtcclxuICAgIGNvbGxhcHNlLnRleHRDb250ZW50ID0gc3RhdGUuY29sbGFwc2VkLmhhcyhub2RlLmlkKSA/ICfigLonIDogJ+KMhCc7XHJcbiAgICBjb2xsYXBzZS5zZXRBdHRyaWJ1dGUoJ2FyaWEtbGFiZWwnLCBzdGF0ZS5jb2xsYXBzZWQuaGFzKG5vZGUuaWQpID8gJ+WxleW8gCcgOiAn5oqY5Y+gJyk7XHJcbiAgICBjb25zdCBkb3QgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdzcGFuJyk7XHJcbiAgICBkb3QuY2xhc3NOYW1lID0gYHR5cGUtZG90ICR7XHJcbiAgICAgICAgbm9kZS50eXBlID09PSAnVEVYVCcgPyAndGV4dCdcclxuICAgICAgICAgICAgOiBpc1ZlY3Rvck5vZGVUeXBlKG5vZGUudHlwZSkgPyAndmVjdG9yJ1xyXG4gICAgICAgICAgICAgICAgOiBub2RlLnR5cGUuaW5jbHVkZXMoJ0NPTVBPTkVOVCcpIHx8IG5vZGUudHlwZSA9PT0gJ0lOU1RBTkNFJyA/ICdjb21wb25lbnQnXHJcbiAgICAgICAgICAgICAgICAgICAgOiAnJ1xyXG4gICAgfWA7XHJcbiAgICBjb25zdCBjb3B5ID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnZGl2Jyk7XHJcbiAgICBjb3B5LmNsYXNzTmFtZSA9ICdub2RlLWNvcHknO1xyXG4gICAgY29uc3QgZGlzcGxheU5hbWUgPSBlZmZlY3RpdmVOb2RlTmFtZShub2RlKTtcclxuICAgIGNvbnN0IG5hbWUgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdkaXYnKTtcclxuICAgIG5hbWUuY2xhc3NOYW1lID0gYG5vZGUtbmFtZSR7c3RhdGUucmVuYW1lZElkcy5oYXMobm9kZS5pZCkgPyAnIGlzLXJlbmFtZWQnIDogJyd9YDtcclxuICAgIG5hbWUudGV4dENvbnRlbnQgPSBkaXNwbGF5TmFtZTtcclxuICAgIGNvbnN0IHNlbGVjdGVkQWN0aW9uID0gc2FmZUFjdGlvbihub2RlLCBzdGF0ZS5hY3Rpb25zLmdldChub2RlLmlkKSA/PyBub2RlLmFjdGlvbik7XHJcbiAgICBjb25zdCBzdHJhdGVneVN1bW1hcnkgPSBzdHJhdGVneVN1bW1hcnlGb3JOb2RlKG5vZGUsIHN0YXRlLmV4cGxpY2l0SWRzLmhhcyhub2RlLmlkKSwgc2VsZWN0ZWRBY3Rpb24pO1xyXG4gICAgbmFtZS50aXRsZSA9IFtcclxuICAgICAgICBzdGF0ZS5yZW5hbWVkSWRzLmhhcyhub2RlLmlkKSA/IGBGaWdtYSDljp/lkI3vvJoke25vZGUubmFtZX1gIDogJ+mAieaLqeiKgueCue+8jOWcqOWPs+S+p+S/ruaUueWvvOWFpeiKgueCueWQjScsXHJcbiAgICAgICAgc3RyYXRlZ3lTdW1tYXJ5LnN0cmF0ZWd5LFxyXG4gICAgICAgIHN0cmF0ZWd5U3VtbWFyeS53YXJuaW5nLFxyXG4gICAgXVxyXG4gICAgICAgIC5maWx0ZXIoQm9vbGVhbilcclxuICAgICAgICAuam9pbignIMK3ICcpO1xyXG4gICAgY29uc3QgbWV0YSA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ2RpdicpO1xyXG4gICAgbWV0YS5jbGFzc05hbWUgPSAnbm9kZS1tZXRhJztcclxuICAgIG1ldGEudGV4dENvbnRlbnQgPSBgJHtub2RlLnR5cGV9IMK3ICR7TWF0aC5yb3VuZChub2RlLndpZHRoKX3DlyR7TWF0aC5yb3VuZChub2RlLmhlaWdodCl9YDtcclxuICAgIGNvcHkuYXBwZW5kKG5hbWUsIG1ldGEpO1xyXG4gICAgaWYgKHN0cmF0ZWd5U3VtbWFyeS5zdHJhdGVneSkge1xyXG4gICAgICAgIGNvbnN0IHN0cmF0ZWd5ID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnZGl2Jyk7XHJcbiAgICAgICAgc3RyYXRlZ3kuY2xhc3NOYW1lID0gJ25vZGUtc3RyYXRlZ3knO1xyXG4gICAgICAgIHN0cmF0ZWd5LnRleHRDb250ZW50ID0gc3RyYXRlZ3lTdW1tYXJ5LnN0cmF0ZWd5O1xyXG4gICAgICAgIHN0cmF0ZWd5LnRpdGxlID0gc3RyYXRlZ3lTdW1tYXJ5LnN0cmF0ZWd5O1xyXG4gICAgICAgIGNvcHkuYXBwZW5kQ2hpbGQoc3RyYXRlZ3kpO1xyXG4gICAgfVxyXG4gICAgaWYgKHN0cmF0ZWd5U3VtbWFyeS53YXJuaW5nKSB7XHJcbiAgICAgICAgY29uc3Qgd2FybmluZyA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ2RpdicpO1xyXG4gICAgICAgIHdhcm5pbmcuY2xhc3NOYW1lID0gJ25vZGUtd2FybmluZyc7XHJcbiAgICAgICAgd2FybmluZy50ZXh0Q29udGVudCA9IGDimqAgJHtzdHJhdGVneVN1bW1hcnkud2FybmluZ31gO1xyXG4gICAgICAgIHdhcm5pbmcudGl0bGUgPSBzdHJhdGVneVN1bW1hcnkud2FybmluZztcclxuICAgICAgICBjb3B5LmFwcGVuZENoaWxkKHdhcm5pbmcpO1xyXG4gICAgfVxyXG4gICAgcm93LmNsYXNzTGlzdC50b2dnbGUoJ2hhcy1kZXRhaWwnLCBCb29sZWFuKHN0cmF0ZWd5U3VtbWFyeS5zdHJhdGVneSB8fCBzdHJhdGVneVN1bW1hcnkud2FybmluZykpO1xyXG4gICAgbWFpbi5hcHBlbmQoY29sbGFwc2UsIGRvdCwgY29weSk7XHJcblxyXG4gICAgY29uc3QgYWN0aW9uQmFkZ2UgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdzcGFuJyk7XHJcbiAgICBhY3Rpb25CYWRnZS5jbGFzc05hbWUgPSAnbm9kZS1hY3Rpb24tYmFkZ2UnO1xyXG4gICAgYWN0aW9uQmFkZ2UudGV4dENvbnRlbnQgPSBhY3Rpb25PcHRpb25zRm9yTm9kZShub2RlKS5maW5kKChbdmFsdWVdKSA9PiB2YWx1ZSA9PT0gc2VsZWN0ZWRBY3Rpb24pPy5bMV0gPz8gc2VsZWN0ZWRBY3Rpb247XHJcbiAgICBhY3Rpb25CYWRnZS50aXRsZSA9IHN0cmF0ZWd5U3VtbWFyeS5zdHJhdGVneSB8fCBhY3Rpb25CYWRnZS50ZXh0Q29udGVudDtcclxuICAgIHJvdy5hcHBlbmQobWFpbiwgYWN0aW9uQmFkZ2UpO1xyXG4gICAgY29udGFpbmVyLmFwcGVuZENoaWxkKHJvdyk7XHJcblxyXG4gICAgaWYgKCFzdGF0ZS5jb2xsYXBzZWQuaGFzKG5vZGUuaWQpIHx8IHN0YXRlLnNlYXJjaCkge1xyXG4gICAgICAgIG5vZGUuY2hpbGRyZW4uZm9yRWFjaCgoY2hpbGQpID0+IGFwcGVuZFRyZWVOb2RlKGNvbnRhaW5lciwgY2hpbGQsIGRlcHRoICsgMSkpO1xyXG4gICAgfVxyXG59XHJcblxyXG5mdW5jdGlvbiByZW5kZXJOb2RlUHJvcGVydGllcygpOiB2b2lkIHtcclxuICAgIGNvbnN0IGNvbnRhaW5lciA9IGVsZW1lbnQoJyNub2RlLXByb3BlcnRpZXMnKTtcclxuICAgIGNvbnRhaW5lci5yZXBsYWNlQ2hpbGRyZW4oKTtcclxuICAgIGNvbnN0IG5vZGUgPSBzdGF0ZS5zZWxlY3RlZElkID8gZmluZE5vZGUoc3RhdGUuc2VsZWN0ZWRJZCwgY29tbW9uTGlzdFByZXZpZXcoKS50cmVlKSA6IHVuZGVmaW5lZDtcclxuICAgIGNvbnN0IHN0YWdlID0gZWxlbWVudCgnI3ByZXZpZXctc3RhZ2UnKTtcclxuICAgIHN0YWdlLmNsYXNzTGlzdC50b2dnbGUoJ2lzLWVtcHR5LW5vZGUnLCBCb29sZWFuKG5vZGUgJiYgc3RhdGUuYWN0aW9ucy5nZXQobm9kZS5pZCkgPT09ICdlbXB0eScpKTtcclxuICAgIGlmICghbm9kZSkge1xyXG4gICAgICAgIGNvbnN0IGVtcHR5ID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgncCcpO1xyXG4gICAgICAgIGVtcHR5LmNsYXNzTmFtZSA9ICdpbnNwZWN0b3ItZW1wdHknO1xyXG4gICAgICAgIGVtcHR5LnRleHRDb250ZW50ID0gJ+mAieaLqeiKgueCue+8jOafpeeci+mihOiniOW5tuiwg+aVtOWvvOWFpeiuvue9ruOAgic7XHJcbiAgICAgICAgY29udGFpbmVyLmFwcGVuZENoaWxkKGVtcHR5KTtcclxuICAgICAgICByZXR1cm47XHJcbiAgICB9XHJcbiAgICBjb25zdCBkaXNwbGF5TmFtZSA9IGVmZmVjdGl2ZU5vZGVOYW1lKG5vZGUpO1xyXG4gICAgY29uc3QgZmllbGQgPSAobGFiZWw6IHN0cmluZywgY29udHJvbDogSFRNTEVsZW1lbnQpOiB2b2lkID0+IHtcclxuICAgICAgICBjb25zdCByb3cgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdsYWJlbCcpO1xyXG4gICAgICAgIHJvdy5jbGFzc05hbWUgPSAnZmllbGQnO1xyXG4gICAgICAgIGNvbnN0IGhlYWRpbmcgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdzcGFuJyk7XHJcbiAgICAgICAgaGVhZGluZy50ZXh0Q29udGVudCA9IGxhYmVsO1xyXG4gICAgICAgIHJvdy5hcHBlbmQoaGVhZGluZywgY29udHJvbCk7XHJcbiAgICAgICAgY29udGFpbmVyLmFwcGVuZENoaWxkKHJvdyk7XHJcbiAgICB9O1xyXG4gICAgY29uc3QgbmFtZSA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ2lucHV0Jyk7XHJcbiAgICBuYW1lLnR5cGUgPSAndGV4dCc7XHJcbiAgICBuYW1lLmNsYXNzTmFtZSA9ICdub2RlLW5hbWUtaW5wdXQnO1xyXG4gICAgbmFtZS52YWx1ZSA9IGRpc3BsYXlOYW1lO1xyXG4gICAgbmFtZS5tYXhMZW5ndGggPSA5NjtcclxuICAgIG5hbWUuc3BlbGxjaGVjayA9IGZhbHNlO1xyXG4gICAgbmFtZS5kYXRhc2V0Lm5hbWVGb3IgPSBub2RlLmlkO1xyXG4gICAgbmFtZS5zZXRBdHRyaWJ1dGUoJ2FyaWEtbGFiZWwnLCBgJHtub2RlLm5hbWV9IOWvvOWFpeiKgueCueWQjWApO1xyXG4gICAgbmFtZS50aXRsZSA9IGBGaWdtYSDljp/lkI3vvJoke25vZGUubmFtZX3vvJtFbnRlciDkv53lrZjvvIxFc2Mg5Y+W5raIYDtcclxuICAgIG5hbWUuZGlzYWJsZWQgPSBzdGF0ZS5idXN5O1xyXG4gICAgZmllbGQoJ+WvvOWFpeiKgueCueWQjScsIG5hbWUpO1xyXG5cclxuICAgIGNvbnN0IHNlbGVjdGVkQWN0aW9uID0gc2FmZUFjdGlvbihub2RlLCBzdGF0ZS5hY3Rpb25zLmdldChub2RlLmlkKSA/PyBub2RlLmFjdGlvbik7XHJcbiAgICBjb25zdCBhY3Rpb25PcHRpb25zID0gYWN0aW9uT3B0aW9uc0Zvck5vZGUobm9kZSk7XHJcbiAgICBjb25zdCBhY3Rpb24gPSBtYWtlU2VsZWN0KFxyXG4gICAgICAgICdhY3Rpb24tc2VsZWN0JyxcclxuICAgICAgICBzZWxlY3RlZEFjdGlvbixcclxuICAgICAgICBhY3Rpb25PcHRpb25zLFxyXG4gICAgICAgIGAke2Rpc3BsYXlOYW1lfSDlr7zlhaXmlrnlvI9gLFxyXG4gICAgKTtcclxuICAgIGFjdGlvbi5kYXRhc2V0LmFjdGlvbkZvciA9IG5vZGUuaWQ7XHJcbiAgICBhY3Rpb24uZGlzYWJsZWQgPSBzdGF0ZS5idXN5O1xyXG4gICAgZmllbGQoJ+WvvOWFpeaWueW8jycsIGFjdGlvbik7XHJcblxyXG4gICAgY29uc3Qgc3VtbWFyeSA9IHN0cmF0ZWd5U3VtbWFyeUZvck5vZGUobm9kZSwgc3RhdGUuZXhwbGljaXRJZHMuaGFzKG5vZGUuaWQpLCBzZWxlY3RlZEFjdGlvbik7XHJcbiAgICBjb25zdCBub3RlID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnZGl2Jyk7XHJcbiAgICBub3RlLmNsYXNzTmFtZSA9ICdub2RlLWluc3BlY3Rvci1ub3RlJztcclxuICAgIGlmIChzZWxlY3RlZEFjdGlvbiA9PT0gJ2VtcHR5Jykge1xyXG4gICAgICAgIGNvbnN0IHdpZHRoID0gTWF0aC5tYXgoMSwgbm9kZS53aWR0aCksIGhlaWdodCA9IE1hdGgubWF4KDEsIG5vZGUuaGVpZ2h0KTtcclxuICAgICAgICBjb25zdCBzY2FsZSA9IE1hdGgubWluKDEyMCAvIHdpZHRoLCA5MCAvIGhlaWdodCk7XHJcbiAgICAgICAgc3RhZ2Uuc3R5bGUuc2V0UHJvcGVydHkoJy0tZnJhbWUtd2lkdGgnLCBgJHt3aWR0aCAqIHNjYWxlfXB4YCk7XHJcbiAgICAgICAgc3RhZ2Uuc3R5bGUuc2V0UHJvcGVydHkoJy0tZnJhbWUtaGVpZ2h0JywgYCR7aGVpZ2h0ICogc2NhbGV9cHhgKTtcclxuICAgICAgICB1cGRhdGVQcmV2aWV3TWV0YShub2RlKTtcclxuICAgICAgICBub3RlLnRleHRDb250ZW50ID0gc3VtbWFyeS5zdHJhdGVneSA/PyAnJztcclxuICAgICAgICBjb250YWluZXIuYXBwZW5kQ2hpbGQobm90ZSk7XHJcbiAgICAgICAgcmV0dXJuO1xyXG4gICAgfVxyXG5cclxuICAgIGNvbnN0IGdlbmVyYXRlZEtpbmQgPSBzdGF0ZS5raW5kcy5nZXQobm9kZS5pZCkgPz8gbm9kZS5raW5kO1xyXG4gICAgY29uc3Qgc2VsZWN0ZWRLaW5kID0gc2VsZWN0ZWRBY3Rpb24gPT09ICdyZW5kZXInXHJcbiAgICAgICAgPyBzdGF0ZS5yZW5kZXJLaW5kcy5nZXQobm9kZS5pZCkgPz8gKGdlbmVyYXRlZEtpbmQgPT09ICdidXR0b24nID8gJ2J1dHRvbicgOiAnc3ByaXRlJykgOiBnZW5lcmF0ZWRLaW5kO1xyXG4gICAgY29uc3QgZWZmZWN0aXZlS2luZCA9IGVmZmVjdGl2ZUtpbmRGb3JOb2RlKFxyXG4gICAgICAgIG5vZGUsXHJcbiAgICAgICAgc2VsZWN0ZWRLaW5kLFxyXG4gICAgICAgIHNlbGVjdGVkQWN0aW9uLFxyXG4gICAgICAgIHN0YXRlLnBhdGNoZXMuaGFzKG5vZGUuaWQpLFxyXG4gICAgKTtcclxuICAgIGNvbnN0IGtpbmRPcHRpb25zID0ga2luZE9wdGlvbnNGb3JBY3Rpb24oc2VsZWN0ZWRBY3Rpb24pO1xyXG4gICAgY29uc3Qga2luZCA9IG1ha2VTZWxlY3QoXHJcbiAgICAgICAgJ2tpbmQtc2VsZWN0JyxcclxuICAgICAgICBpc05vZGVPdmVycmlkZUtpbmQoZWZmZWN0aXZlS2luZCkgPyBlZmZlY3RpdmVLaW5kIDogJ2F1dG8nLFxyXG4gICAgICAgIGtpbmRPcHRpb25zLFxyXG4gICAgICAgIGAke2Rpc3BsYXlOYW1lfSDoioLngrnnsbvlnotgLFxyXG4gICAgKTtcclxuICAgIGtpbmQuZGF0YXNldC5raW5kRm9yID0gbm9kZS5pZDtcclxuICAgIGtpbmQuZGlzYWJsZWQgPSBzdGF0ZS5idXN5O1xyXG4gICAgZmllbGQoJ+iKgueCueexu+WeiycsIGtpbmQpO1xyXG5cclxuICAgIGlmIChzZWxlY3RlZEFjdGlvbiA9PT0gJ2dlbmVyYXRlJyAmJiBzZWxlY3RlZEtpbmQgPT09ICdjb21tb25MaXN0Jykge1xyXG4gICAgICAgIGNvbnN0IHNlbGVjdGVkID0gY29tbW9uTGlzdFByZWZhYkZvclVybChzdGF0ZS5jb21tb25MaXN0UHJlZmFicy5nZXQobm9kZS5pZCkpO1xyXG4gICAgICAgIGNvbnN0IGNvbW1vbkxpc3QgPSBtYWtlU2VsZWN0KCdjb21tb24tbGlzdC1zZWxlY3QnLCBzZWxlY3RlZD8udXJsID8/ICcnLFxyXG4gICAgICAgICAgICBbWycnLCAn6K+36YCJ5oup5YWs5YWxIExpc3Qg6aKE5Yi25L2TJ10sIC4uLkNPTU1PTl9MSVNUX1BSRUZBQlMubWFwKChwcmVmYWIpOiBbc3RyaW5nLCBzdHJpbmddID0+IFtwcmVmYWIudXJsLCBwcmVmYWIubmFtZV0pXSxcclxuICAgICAgICAgICAgYCR7ZGlzcGxheU5hbWV9IOWFrOWFsSBMaXN0IOmihOWItuS9k2ApO1xyXG4gICAgICAgIGNvbW1vbkxpc3QuZGF0YXNldC5jb21tb25MaXN0Rm9yID0gbm9kZS5pZDtcclxuICAgICAgICBjb21tb25MaXN0LmRpc2FibGVkID0gc3RhdGUuYnVzeTtcclxuICAgICAgICBmaWVsZCgn5YWs5YWxIExpc3Qg6aKE5Yi25L2TJywgY29tbW9uTGlzdCk7XHJcbiAgICB9XHJcblxyXG4gICAgY29uc3QgcGF0Y2ggPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdsYWJlbCcpO1xyXG4gICAgcGF0Y2guY2xhc3NOYW1lID0gJ3RvZ2dsZS1yb3cgcGF0Y2gtdG9nZ2xlJztcclxuICAgIHBhdGNoLnRpdGxlID0gbm9kZS5wYXRjaENhbmRpZGF0ZVxyXG4gICAgICAgID8gJ+aMiSBGaWdtYSDljp/lp4vovrnnlYzlr7zlhaXjgILlj6/mlLnkuLrjgIznqbroioLngrnjgI3miJbjgIzlv73nlaXjgI3jgIInXHJcbiAgICAgICAgOiAn6K+l6IqC54K55LiN5piv5pyJ5pWI55qEIEZpZ21hIOWIhueJhyc7XHJcbiAgICBjb25zdCBwYXRjaElucHV0ID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgnaW5wdXQnKTtcclxuICAgIHBhdGNoSW5wdXQudHlwZSA9ICdjaGVja2JveCc7XHJcbiAgICBwYXRjaElucHV0LmRhdGFzZXQucGF0Y2hGb3IgPSBub2RlLmlkO1xyXG4gICAgcGF0Y2hJbnB1dC5jaGVja2VkID0gc3RhdGUucGF0Y2hlcy5oYXMobm9kZS5pZCk7XHJcbiAgICBwYXRjaElucHV0LmRpc2FibGVkID0gdHJ1ZTtcclxuICAgIGNvbnN0IHBhdGNoSWNvbiA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ3NwYW4nKTtcclxuICAgIHBhdGNoSWNvbi50ZXh0Q29udGVudCA9IG5vZGUucGF0Y2hDYW5kaWRhdGVcclxuICAgICAgICA/IG5vZGUuc2xpY2VNb2RlID09PSAnbmluZScgPyAnRmlnbWEg5Lmd5a6rIMK3IOS8mOWFiOWQr+eUqCcgOiBub2RlLnNsaWNlTW9kZSA/ICdGaWdtYSDkuInlrqsgwrcg5LyY5YWI5ZCv55SoJyA6ICdGaWdtYSDkuIkgLyDkuZ3lrqsgwrcg5LyY5YWI5ZCv55SoJ1xyXG4gICAgICAgIDogJ+WIh+eJhyDCtyDpnZ7lgJnpgInoioLngrknO1xyXG4gICAgcGF0Y2guYXBwZW5kKHBhdGNoSW5wdXQsIHBhdGNoSWNvbik7XHJcbiAgICBjb250YWluZXIuYXBwZW5kQ2hpbGQocGF0Y2gpO1xyXG4gICAgY29uc3QgaGlkZGVuSWdub3JlZCA9IGhpZGRlbkxheWVySWRzKHN0YXRlLmRvY3VtZW50Py50cmVlID8/IFtdLCBzdGF0ZS5zZXR0aW5ncy5pbXBvcnRIaWRkZW5MYXllcnMgIT09IGZhbHNlKS5oYXMobm9kZS5pZCk7XHJcbiAgICBmb3IgKGNvbnN0IHRleHQgb2YgW3NlbGVjdGVkQWN0aW9uID09PSAnZ2VuZXJhdGUnICYmIHNlbGVjdGVkS2luZCA9PT0gJ2NvbW1vbkxpc3QnICYmICFjb21tb25MaXN0UHJlZmFiRm9yVXJsKHN0YXRlLmNvbW1vbkxpc3RQcmVmYWJzLmdldChub2RlLmlkKSlcclxuICAgICAgICA/ICfor7fpgInmi6nlhbfkvZPnmoTlhazlhbEgTGlzdCDpooTliLbkvZPlkI7lho3lr7zlhaXvvJvpgInmi6nliY3msr/nlKjljp/oioLngrnnrZbnlaXjgIInIDogdW5kZWZpbmVkLFxyXG4gICAgICAgIGhpZGRlbklnbm9yZWQgPyAn6ZqQ6JeP5Zu+5bGCIMK3IOacrOasoeW/veeVpe+8iOWQq+WFtuWtkOagke+8ie+8m+W8gOWQr+KAnOWvvOWFpemakOiXj+WbvuWxguKAneWPr+aBouWkjeWOn+etlueVpScgOiB1bmRlZmluZWQsXHJcbiAgICAgICAgc3VtbWFyeS5zdHJhdGVneSwgYEZpZ21hIOWOn+WQje+8miR7bm9kZS5uYW1lfWAsIHN1bW1hcnkud2FybmluZ10pIHtcclxuICAgICAgICBpZiAoIXRleHQpIGNvbnRpbnVlO1xyXG4gICAgICAgIGNvbnN0IHBhcmFncmFwaCA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ3AnKTtcclxuICAgICAgICBwYXJhZ3JhcGgudGV4dENvbnRlbnQgPSB0ZXh0O1xyXG4gICAgICAgIGlmICh0ZXh0ID09PSBzdW1tYXJ5Lndhcm5pbmcpIHBhcmFncmFwaC5jbGFzc05hbWUgPSAnbm9kZS13YXJuaW5nJztcclxuICAgICAgICBub3RlLmFwcGVuZENoaWxkKHBhcmFncmFwaCk7XHJcbiAgICB9XHJcbiAgICBjb250YWluZXIuYXBwZW5kQ2hpbGQobm90ZSk7XHJcbn1cclxuXHJcbmZ1bmN0aW9uIHJlbmRlclRyZWUocmVzZXRTY3JvbGwgPSBmYWxzZSwgdXBkYXRlSW5zcGVjdG9yID0gdHJ1ZSk6IHZvaWQge1xyXG4gICAgY29uc3QgdHJlZSA9IGVsZW1lbnQoJyN0cmVlJyk7XHJcbiAgICByZXJlbmRlclByZXNlcnZpbmdTY3JvbGwodHJlZSwgKCkgPT4ge1xyXG4gICAgICAgIHRyZWUucmVwbGFjZUNoaWxkcmVuKCk7XHJcbiAgICAgICAgaWYgKCFzdGF0ZS5kb2N1bWVudCkge1xyXG4gICAgICAgICAgICBjb25zdCBlbXB0eSA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ2RpdicpO1xyXG4gICAgICAgICAgICBlbXB0eS5jbGFzc05hbWUgPSAnZW1wdHktc3RhdGUnO1xyXG4gICAgICAgICAgICBjb25zdCBnbHlwaCA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ3NwYW4nKTtcclxuICAgICAgICAgICAgZ2x5cGguY2xhc3NOYW1lID0gJ2VtcHR5LWdseXBoJztcclxuICAgICAgICAgICAgZ2x5cGgudGV4dENvbnRlbnQgPSAn4oazJztcclxuICAgICAgICAgICAgY29uc3QgdGl0bGUgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdzdHJvbmcnKTtcclxuICAgICAgICAgICAgdGl0bGUudGV4dENvbnRlbnQgPSAn6L+Y5rKh5pyJ6IqC54K5JztcclxuICAgICAgICAgICAgY29uc3QgYm9keSA9IGRvY3VtZW50LmNyZWF0ZUVsZW1lbnQoJ3AnKTtcclxuICAgICAgICAgICAgYm9keS50ZXh0Q29udGVudCA9ICfor7vlj5YgRmlnbWEg6ZO+5o6l5ZCO77yM5Y+v5Li65q+P5Liq6IqC54K56YCJ5oup5a+85YWl5pa55byP44CCJztcclxuICAgICAgICAgICAgZW1wdHkuYXBwZW5kKGdseXBoLCB0aXRsZSwgYm9keSk7XHJcbiAgICAgICAgICAgIHRyZWUuYXBwZW5kQ2hpbGQoZW1wdHkpO1xyXG4gICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbW1vbkxpc3RQcmV2aWV3KCkudHJlZS5mb3JFYWNoKChub2RlKSA9PiBhcHBlbmRUcmVlTm9kZSh0cmVlLCBub2RlLCAwKSk7XHJcbiAgICB9LCByZXNldFNjcm9sbCk7XHJcbiAgICBpZiAodXBkYXRlSW5zcGVjdG9yKSByZW5kZXJOb2RlUHJvcGVydGllcygpO1xyXG59XHJcblxyXG5mdW5jdGlvbiB1cGRhdGVTdW1tYXJ5KCk6IHZvaWQge1xyXG4gICAgaWYgKGJhdGNoSXRlbXMubGVuZ3RoKSB7IHJlbWVtYmVyQWN0aXZlRnJhbWUoKTsgcmVuZGVyQmF0Y2goKTsgfVxyXG4gICAgY29uc3Qgbm9kZXMgPSBzdGF0ZS5kb2N1bWVudCA/IGZsYXR0ZW4oc3RhdGUuZG9jdW1lbnQudHJlZSkgOiBbXTtcclxuICAgIGNvbnN0IHNlbGVjdGVkID0gbm9kZXMuZmlsdGVyKChub2RlKSA9PiBzdGF0ZS5hY3Rpb25zLmdldChub2RlLmlkKSAhPT0gJ2lnbm9yZScpO1xyXG4gICAgZWxlbWVudCgnI25vZGUtY291bnQnKS50ZXh0Q29udGVudCA9IGAke25vZGVzLmxlbmd0aH0g6IqC54K5YDtcclxuICAgIGVsZW1lbnQoJyNzZWxlY3Rpb24tc3VtbWFyeScpLnRleHRDb250ZW50ID0gc3RhdGUuZG9jdW1lbnRcclxuICAgICAgICA/IGAke3NlbGVjdGVkLmxlbmd0aH0gLyAke25vZGVzLmxlbmd0aH0g5Liq6IqC54K55bCG5Y+C5LiO5a+85YWlYFxyXG4gICAgICAgIDogJ+etieW+heiuvuiuoeaVsOaNric7XHJcbiAgICBlbGVtZW50PEhUTUxCdXR0b25FbGVtZW50PignI2ltcG9ydC1idXR0b24nKS5kaXNhYmxlZCA9IHN0YXRlLmJ1c3lcclxuICAgICAgICB8fCAhc3RhdGUuZG9jdW1lbnRcclxuICAgICAgICB8fCAhc2VsZWN0ZWQubGVuZ3RoXHJcbiAgICAgICAgfHwgIXN0YXRlLnJ1bnRpbWVDb21wYXRpYmxlXHJcbiAgICAgICAgfHwgQm9vbGVhbihjb21tb25MaXN0VmFsaWRhdGlvbkVycm9yKCkpO1xyXG4gICAgd29ya2Zsb3c/LnJlbmRlcigpO1xyXG59XHJcblxyXG5hc3luYyBmdW5jdGlvbiBwcmV2aWV3KG5vZGU6IFRyZWVOb2RlRHRvKTogUHJvbWlzZTx2b2lkPiB7XHJcbiAgICBpZiAoc3RhdGUuYnVzeSkge1xyXG4gICAgICAgIHJldHVybjtcclxuICAgIH1cclxuICAgIHN0YXRlLnNlbGVjdGVkSWQgPSBub2RlLmlkO1xyXG4gICAgY29uc3QgcmV2aXNpb24gPSArK3ByZXZpZXdSZXZpc2lvbjtcclxuICAgIGNvbnN0IGZyYW1lSWQgPSBhY3RpdmVCYXRjaElkO1xyXG4gICAgcmVuZGVyVHJlZSgpO1xyXG4gICAgdXBkYXRlUHJldmlld01ldGEobm9kZSk7XHJcbiAgICBjb25zdCBzdGFnZSA9IGVsZW1lbnQoJyNwcmV2aWV3LXN0YWdlJyk7XHJcbiAgICBjb25zdCBpbWFnZSA9IGVsZW1lbnQ8SFRNTEltYWdlRWxlbWVudD4oJyNwcmV2aWV3LWltYWdlJyk7XHJcbiAgICBzdGFnZS5jbGFzc0xpc3QucmVtb3ZlKCdoYXMtaW1hZ2UnLCAnaXMtbG9hZGluZycpO1xyXG4gICAgaW1hZ2UucmVtb3ZlQXR0cmlidXRlKCdzcmMnKTtcclxuICAgIGlmIChzdGF0ZS5hY3Rpb25zLmdldChub2RlLmlkKSA9PT0gJ2VtcHR5JykgcmV0dXJuO1xyXG4gICAgc3RhZ2UuY2xhc3NMaXN0LmFkZCgnaXMtbG9hZGluZycpO1xyXG4gICAgdHJ5IHtcclxuICAgICAgICBjb25zdCBwcmVjZWRpbmdTeW5jID0gYmF0Y2hTeW5jVGFzaztcclxuICAgICAgICBjb25zdCByZWFkID0gcHJldmlld1JlYWRUYXNrLmNhdGNoKCgpID0+IHVuZGVmaW5lZCkudGhlbihhc3luYyAoKSA9PiB7XHJcbiAgICAgICAgICAgIGF3YWl0IHByZWNlZGluZ1N5bmM7XHJcbiAgICAgICAgICAgIGlmIChwcmV2aWV3UmV2aXNpb24gIT09IHJldmlzaW9uIHx8IGZyYW1lSWQgIT09IGFjdGl2ZUJhdGNoSWQpIHJldHVybiBudWxsO1xyXG4gICAgICAgICAgICByZXR1cm4gcmVxdWVzdDx7IHVybDogc3RyaW5nIH0+KCdnZXQtcHJldmlldycsIG5vZGUuaWQpO1xyXG4gICAgICAgIH0pO1xyXG4gICAgICAgIHByZXZpZXdSZWFkVGFzayA9IHJlYWQuY2F0Y2goKCkgPT4gdW5kZWZpbmVkKTtcclxuICAgICAgICBjb25zdCByZXN1bHQgPSBhd2FpdCByZWFkO1xyXG4gICAgICAgIGlmICghcmVzdWx0KSByZXR1cm47XHJcbiAgICAgICAgaWYgKHN0YXRlLnNlbGVjdGVkSWQgIT09IG5vZGUuaWQgfHwgcHJldmlld1JldmlzaW9uICE9PSByZXZpc2lvbiB8fCBmcmFtZUlkICE9PSBhY3RpdmVCYXRjaElkKSB7XHJcbiAgICAgICAgICAgIHJldHVybjtcclxuICAgICAgICB9XHJcbiAgICAgICAgYXdhaXQgbmV3IFByb21pc2U8dm9pZD4oKHJlc29sdmUsIHJlamVjdCkgPT4ge1xyXG4gICAgICAgICAgICBpbWFnZS5vbmxvYWQgPSAoKSA9PiByZXNvbHZlKCk7XHJcbiAgICAgICAgICAgIGltYWdlLm9uZXJyb3IgPSAoKSA9PiByZWplY3QobmV3IEVycm9yKCfpooTop4jlm77niYfliqDovb3lpLHotKXjgIInKSk7XHJcbiAgICAgICAgICAgIGltYWdlLnNyYyA9IHJlc3VsdC51cmw7XHJcbiAgICAgICAgfSk7XHJcbiAgICAgICAgaWYgKHByZXZpZXdSZXZpc2lvbiA9PT0gcmV2aXNpb24pIHN0YWdlLmNsYXNzTGlzdC5hZGQoJ2hhcy1pbWFnZScpO1xyXG4gICAgfSBjYXRjaCAoZXJyb3IpIHtcclxuICAgICAgICBpZiAocHJldmlld1JldmlzaW9uID09PSByZXZpc2lvbikgc2hvd1RvYXN0KGVycm9yIGluc3RhbmNlb2YgRXJyb3IgPyBlcnJvci5tZXNzYWdlIDogJ+mihOiniOWksei0peOAgicsIHRydWUpO1xyXG4gICAgfSBmaW5hbGx5IHtcclxuICAgICAgICBpZiAocHJldmlld1JldmlzaW9uID09PSByZXZpc2lvbikgc3RhZ2UuY2xhc3NMaXN0LnJlbW92ZSgnaXMtbG9hZGluZycpO1xyXG4gICAgfVxyXG59XHJcblxyXG5mdW5jdGlvbiByZW5kZXJBZnRlckFjdGlvbkNoYW5nZSgpOiB2b2lkIHtcclxuICAgIGNvbnN0IG5vZGUgPSBzdGF0ZS5zZWxlY3RlZElkICYmIGZpbmROb2RlKHN0YXRlLnNlbGVjdGVkSWQpO1xyXG4gICAgaWYgKG5vZGUgJiYgZWxlbWVudCgnI3ByZXZpZXctc3RhZ2UnKS5jbGFzc0xpc3QuY29udGFpbnMoJ2lzLWVtcHR5LW5vZGUnKSAhPT0gKHN0YXRlLmFjdGlvbnMuZ2V0KG5vZGUuaWQpID09PSAnZW1wdHknKSkge1xyXG4gICAgICAgIHZvaWQgcHJldmlldyhub2RlKTtcclxuICAgIH0gZWxzZSB7XHJcbiAgICAgICAgcmVuZGVyVHJlZSgpO1xyXG4gICAgfVxyXG59XHJcblxyXG5mdW5jdGlvbiBhcHBseVByZXNldChuYW1lOiBzdHJpbmcpOiB2b2lkIHtcclxuICAgIGlmICghc3RhdGUuZG9jdW1lbnQpIHtcclxuICAgICAgICByZXR1cm47XHJcbiAgICB9XHJcbiAgICBjb25zdCBhbGwgPSBmbGF0dGVuKHN0YXRlLmRvY3VtZW50LnRyZWUpO1xyXG4gICAgaWYgKG5hbWUgPT09ICdzbWFydCcpIHtcclxuICAgICAgICBzdGF0ZS5leHBsaWNpdElkcy5jbGVhcigpO1xyXG4gICAgICAgIHN0YXRlLnBhdGNoZXMgPSBkZWZhdWx0TmluZVNsaWNlSWRzKHN0YXRlLmRvY3VtZW50LnRyZWUpO1xyXG4gICAgICAgIGZvciAoY29uc3Qgbm9kZSBvZiBhbGwpIHtcclxuICAgICAgICAgICAgY29uc3Qgb3JpZ2luYWwgPSBzdGF0ZS5kZWZhdWx0cy5nZXQobm9kZS5pZCkhO1xyXG4gICAgICAgICAgICBzdGF0ZS5wcmVmZXJyZWRBY3Rpb25zLnNldChub2RlLmlkLCBvcmlnaW5hbC5hY3Rpb24pO1xyXG4gICAgICAgICAgICBzdGF0ZS5raW5kcy5zZXQobm9kZS5pZCwgb3JpZ2luYWwua2luZCk7XHJcbiAgICAgICAgfVxyXG4gICAgfSBlbHNlIGlmIChuYW1lID09PSAnZWRpdGFibGUnKSB7XHJcbiAgICAgICAgZm9yIChjb25zdCBub2RlIG9mIGFsbCkge1xyXG4gICAgICAgICAgICBzdGF0ZS5wcmVmZXJyZWRBY3Rpb25zLnNldChub2RlLmlkLCBpc1ZlY3Rvck5vZGVUeXBlKG5vZGUudHlwZSkgPyAncmVuZGVyJyA6ICdnZW5lcmF0ZScpO1xyXG4gICAgICAgICAgICBzdGF0ZS5leHBsaWNpdElkcy5hZGQobm9kZS5pZCk7XHJcbiAgICAgICAgfVxyXG4gICAgfSBlbHNlIHtcclxuICAgICAgICBmb3IgKGNvbnN0IG5vZGUgb2YgYWxsKSB7XHJcbiAgICAgICAgICAgIHN0YXRlLnByZWZlcnJlZEFjdGlvbnMuc2V0KG5vZGUuaWQsIG5vZGUuY2hpbGRyZW4ubGVuZ3RoXHJcbiAgICAgICAgICAgICAgICA/ICdnZW5lcmF0ZSdcclxuICAgICAgICAgICAgICAgIDogJ3JlbmRlcicpO1xyXG4gICAgICAgICAgICBzdGF0ZS5leHBsaWNpdElkcy5hZGQobm9kZS5pZCk7XHJcbiAgICAgICAgfVxyXG4gICAgfVxyXG4gICAgcmVjb25jaWxlQWN0aW9ucygpO1xyXG4gICAgcm9vdCgpLnF1ZXJ5U2VsZWN0b3JBbGw8SFRNTEVsZW1lbnQ+KCdbZGF0YS1wcmVzZXRdJykuZm9yRWFjaCgoYnV0dG9uKSA9PiB7XHJcbiAgICAgICAgYnV0dG9uLmNsYXNzTGlzdC50b2dnbGUoJ2FjdGl2ZScsIGJ1dHRvbi5kYXRhc2V0LnByZXNldCA9PT0gbmFtZSk7XHJcbiAgICB9KTtcclxuICAgIHJlbmRlckFmdGVyQWN0aW9uQ2hhbmdlKCk7XHJcbiAgICB1cGRhdGVTdW1tYXJ5KCk7XHJcbiAgICBwZXJzaXN0Tm9kZU92ZXJyaWRlcygpO1xyXG59XHJcblxyXG5hc3luYyBmdW5jdGlvbiBpbXBvcnRUb1NjZW5lKCk6IFByb21pc2U8dm9pZD4ge1xyXG4gICAgaWYgKHdvcmtmbG93ICYmIHdvcmtmbG93LnN0ZXAgIT09IDMpIHJldHVybjtcclxuICAgIGlmICghc3RhdGUucnVudGltZUNvbXBhdGlibGUpIHtcclxuICAgICAgICBzaG93VG9hc3QoJ+aJqeWxleS4u+i/m+eoi+S7jeaYr+aXp+eJiO+8jOivt+S/neWtmOmhueebruW5tuWujOaVtOmHjeWQryBDb2NvcyBDcmVhdG9y44CCJywgdHJ1ZSk7XHJcbiAgICAgICAgcmV0dXJuO1xyXG4gICAgfVxyXG4gICAgaWYgKCFzdGF0ZS5kb2N1bWVudCB8fCBzdGF0ZS5idXN5KSB7XHJcbiAgICAgICAgcmV0dXJuO1xyXG4gICAgfVxyXG4gICAgY29uc3Qgc2V0dGluZ3MgPSByZWFkU2V0dGluZ3MoKTtcclxuICAgIGlmICghc2V0dGluZ3MpIHtcclxuICAgICAgICB3b3JrZmxvdz8uZmFpbCgn6K+35qOA5p+l5a+85YWl5YCN546H5LiO6L6T5Ye655uu5b2V77yM5L+u5q2j5ZCO5YaN5qyh5a+85YWl44CCJyk7XHJcbiAgICAgICAgcmV0dXJuO1xyXG4gICAgfVxyXG4gICAgc3RhdGUuc2V0dGluZ3MgPSBzZXR0aW5ncztcclxuICAgIHJlY29uY2lsZUJhdGNoVmlzaWJpbGl0eSgpO1xyXG4gICAgY29uc3QgdmFsaWRhdGlvbkVycm9yID0gY29tbW9uTGlzdFZhbGlkYXRpb25FcnJvcigpO1xyXG4gICAgaWYgKHZhbGlkYXRpb25FcnJvcikgeyB3b3JrZmxvdz8uZmFpbCh2YWxpZGF0aW9uRXJyb3IpOyBzaG93VG9hc3QodmFsaWRhdGlvbkVycm9yLCB0cnVlKTsgcmV0dXJuOyB9XHJcbiAgICBpZiAoYmF0Y2hJdGVtcy5sZW5ndGgpIHtcclxuICAgICAgICBhd2FpdCBpbXBvcnRCYXRjaEZyYW1lcyhzZXR0aW5ncyk7XHJcbiAgICAgICAgcmV0dXJuO1xyXG4gICAgfVxyXG4gICAgY29uc3Qgb3ZlcnJpZGVzID0gZmxhdHRlbihjb21tb25MaXN0UHJldmlldygpLnRyZWUpLm1hcCgobm9kZSkgPT4gbm9kZU92ZXJyaWRlKG5vZGUsIHN0YXRlLCB0cnVlKSk7XHJcbiAgICB3b3JrZmxvdz8uYmVnaW4oJ2ltcG9ydCcpO1xyXG4gICAgc2V0QnVzeSh0cnVlKTtcclxuICAgIHVwZGF0ZVByb2dyZXNzKHsgcGhhc2U6ICdhc3NldHMnLCB2YWx1ZTogMCwgbWVzc2FnZTogJ+ato+WcqOWHhuWkh+WvvOWFpeKApicgfSk7XHJcbiAgICB0cnkge1xyXG4gICAgICAgIGNvbnN0IHJlc3VsdCA9IGF3YWl0IHJlcXVlc3Q8V29ya2Zsb3dSZXN1bHQ+KFxyXG4gICAgICAgICAgICAnaW1wb3J0LXNlbGVjdGlvbicsXHJcbiAgICAgICAgICAgIHsgb3ZlcnJpZGVzLCBzZXR0aW5ncyB9LFxyXG4gICAgICAgICk7XHJcbiAgICAgICAgY29uc3QgZmFsbGJhY2tOb3RlID0gcmVzdWx0Py53YXJuaW5ncz8ubGVuZ3RoXHJcbiAgICAgICAgICAgID8gYO+8myR7cmVzdWx0Lndhcm5pbmdzLmxlbmd0aH0g5p2h5a+85YWlL+aUtuWwvuaPkOekuu+8iOivpuingee7k+aenOajgOafpe+8iWBcclxuICAgICAgICAgICAgOiAnJztcclxuICAgICAgICBzaG93VG9hc3QocmVzdWx0Py5wcmVmYWJVcmxcclxuICAgICAgICAgICAgPyBg5a+85YWl5a6M5oiQ77yM5bey5Yib5bu66aKE5Yi25L2T77yaJHtyZXN1bHQucHJlZmFiVXJsfSR7ZmFsbGJhY2tOb3RlfWBcclxuICAgICAgICAgICAgOiBg5a+85YWl5a6M5oiQ77yM5bey5Zyo5Zy65pmv5Lit6YCJ5Lit5qC56IqC54K5JHtmYWxsYmFja05vdGV944CCYCk7XHJcbiAgICAgICAgd29ya2Zsb3c/LmNvbXBsZXRlKHJlc3VsdCk7XHJcbiAgICAgICAgY29uc3QgcmV2aWV3ID0gcmVzdWx0LnJldmlldyA/PyBwZW5kaW5nSW1wb3J0UmV2aWV3O1xyXG4gICAgICAgIHBlbmRpbmdJbXBvcnRSZXZpZXcgPSBudWxsO1xyXG4gICAgICAgIGlmIChyZXZpZXcpIGltcG9ydFJldmlld1BhbmVsPy5vcGVuKHJldmlldyk7XHJcbiAgICB9IGNhdGNoIChlcnJvcikge1xyXG4gICAgICAgIGNvbnN0IG1lc3NhZ2UgPSBlcnJvck1lc3NhZ2UoZXJyb3IsICflr7zlhaXlpLHotKXjgIInKTtcclxuICAgICAgICB1cGRhdGVQcm9ncmVzcyh7IHBoYXNlOiB3b3JrZmxvdz8uY2FuY2VsbGVkID8gJ2NhbmNlbGxlZCcgOiAnZXJyb3InLCB2YWx1ZTogMCwgbWVzc2FnZSB9KTtcclxuICAgICAgICBzaG93VG9hc3QobWVzc2FnZSwgIXdvcmtmbG93Py5jYW5jZWxsZWQpO1xyXG4gICAgfSBmaW5hbGx5IHtcclxuICAgICAgICB3b3JrZmxvdz8uZW5kKCk7XHJcbiAgICAgICAgc2V0QnVzeShmYWxzZSk7XHJcbiAgICAgICAgdXBkYXRlU3VtbWFyeSgpO1xyXG4gICAgfVxyXG59XHJcblxyXG5mdW5jdGlvbiBtZXJnZUJhdGNoSXRlbXMoaXRlbXM6IEJhdGNoRnJhbWVJdGVtW10pOiB2b2lkIHtcclxuICAgIGZvciAoY29uc3QgaXRlbSBvZiBpdGVtcykge1xyXG4gICAgICAgIGNvbnN0IHByZXZpb3VzID0gYmF0Y2hJdGVtcy5maW5kKChlbnRyeSkgPT4gZW50cnkuaXRlbS5pZCA9PT0gaXRlbS5pZCk7XHJcbiAgICAgICAgaWYgKHByZXZpb3VzKSBwcmV2aW91cy5pdGVtID0geyAuLi5pdGVtLCBlbmFibGVkOiBwcmV2aW91cy5pdGVtLmVuYWJsZWQgfTtcclxuICAgICAgICBlbHNlIGJhdGNoSXRlbXMucHVzaCh7IGl0ZW0sIGVkaXRvcjogaW5pdGlhbEZyYW1lRWRpdG9yKGl0ZW0uZG9jdW1lbnQpLCBjb25maWd1cmVkOiBCb29sZWFuKGl0ZW0uZG9jdW1lbnQubm9kZU92ZXJyaWRlcz8ubGVuZ3RoKSB9KTtcclxuICAgIH1cclxufVxyXG5cclxuYXN5bmMgZnVuY3Rpb24gcmVhZEJhdGNoU291cmNlKCk6IFByb21pc2U8dm9pZD4ge1xyXG4gICAgaWYgKHN0YXRlLmJ1c3kpIHJldHVybjtcclxuICAgIGlmICh3b3JrZmxvdyAmJiAhd29ya2Zsb3cuY3JlZGVudGlhbHNSZWFkeSkgeyB3b3JrZmxvdy5vcGVuQ3JlZGVudGlhbHMoKTsgcmV0dXJuOyB9XHJcbiAgICBjb25zdCBzb3VyY2UgPSBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjc291cmNlLXVybCcpLnZhbHVlLnRyaW0oKTtcclxuICAgIGlmICghc291cmNlKSB7IHNob3dUb2FzdCgn6K+357KY6LS0IEZpZ21hIFNlY3Rpb24g5oiWIEZyYW1lIOmTvuaOpeOAgicsIHRydWUpOyByZXR1cm47IH1cclxuICAgIHJlbWVtYmVyQWN0aXZlRnJhbWUoKTtcclxuICAgIGNvbnN0IHNldHRpbmdzID0gcmVhZFNldHRpbmdzKGZhbHNlKTsgaWYgKHNldHRpbmdzKSBzdGF0ZS5zZXR0aW5ncyA9IHNldHRpbmdzO1xyXG4gICAgd29ya2Zsb3c/LmJlZ2luKCdmZXRjaCcpOyBzZXRCdXN5KHRydWUpO1xyXG4gICAgdXBkYXRlUHJvZ3Jlc3MoeyBwaGFzZTogJ2ZldGNoJywgdmFsdWU6IDAuMDUsIG1lc3NhZ2U6ICfmraPlnKjor7vlj5blubbor4bliKsgRmlnbWEg55WM6Z2i4oCmJyB9KTtcclxuICAgIGxldCBhY3RpdmF0ZTogc3RyaW5nIHwgdW5kZWZpbmVkO1xyXG4gICAgdHJ5IHtcclxuICAgICAgICBhd2FpdCB3YWl0Rm9yQmF0Y2hMaXN0UmVhZHkoKTtcclxuICAgICAgICBjb25zdCByZXN1bHQgPSBhd2FpdCByZXF1ZXN0PEJhdGNoU291cmNlUmVzdWx0PigncmVzb2x2ZS1iYXRjaC1zb3VyY2UnLCBzb3VyY2UpO1xyXG4gICAgICAgIGlmIChyZXN1bHQuZG9jdW1lbnQgJiYgIXJlc3VsdC5pdGVtcy5sZW5ndGgpIHtcclxuICAgICAgICAgICAgYmF0Y2hJdGVtcyA9IFtdOyBhY3RpdmVCYXRjaElkID0gdW5kZWZpbmVkOyBiYXRjaFJlc3VsdCA9IHVuZGVmaW5lZDsgYmF0Y2hQcm9ncmVzcyA9IHVuZGVmaW5lZDtcclxuICAgICAgICAgICAgc3luY0JhdGNoSXRlbXMoKTtcclxuICAgICAgICAgICAgc3RhdGUuZm9udEFzc2V0cyA9IHJlc3VsdC5kb2N1bWVudC5mb250QXNzZXRzID8/IHN0YXRlLmZvbnRBc3NldHM7XHJcbiAgICAgICAgICAgIGluaXRpYWxpemVEb2N1bWVudChyZXN1bHQuZG9jdW1lbnQpO1xyXG4gICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgIG1lcmdlQmF0Y2hJdGVtcyhyZXN1bHQuaXRlbXMpO1xyXG4gICAgICAgICAgICBiYXRjaFJlc3VsdCA9IHVuZGVmaW5lZDsgYmF0Y2hQcm9ncmVzcyA9IHVuZGVmaW5lZDtcclxuICAgICAgICAgICAgc3RhdGUuZm9udEFzc2V0cyA9IEFycmF5LmZyb20obmV3IE1hcChiYXRjaEl0ZW1zLmZsYXRNYXAoKHsgaXRlbSB9KSA9PiBpdGVtLmRvY3VtZW50LmZvbnRBc3NldHMgPz8gW10pLm1hcCgoZm9udCkgPT4gW2ZvbnQudXJsLCBmb250XSkpLnZhbHVlcygpKTtcclxuICAgICAgICAgICAgYWN0aXZhdGUgPSBzZWxlY3RlZEZyYW1lcygpLmZpbmQoKHsgaXRlbSB9KSA9PiBpdGVtLmlkID09PSBhY3RpdmVCYXRjaElkKT8uaXRlbS5pZCA/PyBzZWxlY3RlZEZyYW1lcygpWzBdPy5pdGVtLmlkID8/IGJhdGNoSXRlbXNbMF0/Lml0ZW0uaWQ7XHJcbiAgICAgICAgICAgIGFjdGl2ZUJhdGNoSWQgPSB1bmRlZmluZWQ7XHJcbiAgICAgICAgICAgIHN5bmNCYXRjaEl0ZW1zKCk7XHJcbiAgICAgICAgICAgIGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyNzb3VyY2UtdXJsJykudmFsdWUgPSAnJztcclxuICAgICAgICAgICAgd29ya2Zsb3c/LmJhdGNoUmVhZHkoKTtcclxuICAgICAgICAgICAgc2hvd1RvYXN0KGDlt7Lmt7vliqAgJHtyZXN1bHQuYWRkZWR9IOS4queVjOmdoiR7cmVzdWx0LmR1cGxpY2F0ZXMgPyBg77yM6Lez6L+HICR7cmVzdWx0LmR1cGxpY2F0ZXN9IOS4qumHjeWkjemhuWAgOiAnJ33jgIJgKTtcclxuICAgICAgICB9XHJcbiAgICB9IGNhdGNoIChlcnJvcikge1xyXG4gICAgICAgIGNvbnN0IG1lc3NhZ2UgPSBlcnJvck1lc3NhZ2UoZXJyb3IsICfor7vlj5blpLHotKXjgIInKTtcclxuICAgICAgICBpZiAoIXdvcmtmbG93Py5jYW5jZWxsZWQpIHdvcmtmbG93Py5mYWlsKG1lc3NhZ2UpO1xyXG4gICAgICAgIHNob3dUb2FzdCh3b3JrZmxvdz8uY2FuY2VsbGVkID8gJ+ivu+WPluW3suWPlua2iO+8jOmFjee9ruW3suS/neeVmeOAgicgOiBtZXNzYWdlLCAhd29ya2Zsb3c/LmNhbmNlbGxlZCk7XHJcbiAgICB9IGZpbmFsbHkge1xyXG4gICAgICAgIHdvcmtmbG93Py5lbmQoKTsgc2V0QnVzeShmYWxzZSk7XHJcbiAgICAgICAgaWYgKGFjdGl2YXRlKSBhd2FpdCBhY3RpdmF0ZUZyYW1lKGFjdGl2YXRlKTtcclxuICAgICAgICByZW5kZXJCYXRjaCgpOyB1cGRhdGVTdW1tYXJ5KCk7XHJcbiAgICB9XHJcbn1cclxuXHJcbmZ1bmN0aW9uIG92ZXJyaWRlc0ZvckZyYW1lKGVudHJ5OiBGcmFtZUVkaXRvckl0ZW0pOiBJbXBvcnRPdmVycmlkZVtdIHtcclxuICAgIGNvbnN0IGVkaXRvciA9IGVudHJ5LmVkaXRvciA/PyBpbml0aWFsRnJhbWVFZGl0b3IoZW50cnkuaXRlbS5kb2N1bWVudCk7XHJcbiAgICByZXR1cm4gZmxhdHRlbihjb21tb25MaXN0UHJldmlldyhlZGl0b3IpLnRyZWUpLm1hcCgobm9kZSkgPT4gbm9kZU92ZXJyaWRlKG5vZGUsIGVkaXRvciwgdHJ1ZSkpO1xyXG59XHJcblxyXG5hc3luYyBmdW5jdGlvbiBpbXBvcnRCYXRjaEZyYW1lcyhzZXR0aW5nczogSW1wb3J0U2V0dGluZ3MsIGlkcz86IFNldDxzdHJpbmc+KTogUHJvbWlzZTx2b2lkPiB7XHJcbiAgICBpZiAoc3RhdGUuYnVzeSB8fCBiYXRjaEltcG9ydFBlbmRpbmcpIHJldHVybjtcclxuICAgIHN0YXRlLnNldHRpbmdzID0gc2V0dGluZ3M7XHJcbiAgICByZWNvbmNpbGVCYXRjaFZpc2liaWxpdHkoKTtcclxuICAgIHJlbWVtYmVyQWN0aXZlRnJhbWUoKTtcclxuICAgIGNvbnN0IGVudHJpZXMgPSBzZWxlY3RlZEZyYW1lcygpLmZpbHRlcigoeyBpdGVtIH0pID0+ICFpZHMgfHwgaWRzLmhhcyhpdGVtLmlkKSk7XHJcbiAgICBpZiAoIWVudHJpZXMubGVuZ3RoKSB7IHNob3dUb2FzdCgn6K+35YWI5Yu+6YCJ6KaB5a+85YWl55qE55WM6Z2i44CCJywgdHJ1ZSk7IHJldHVybjsgfVxyXG4gICAgY29uc3QgaW5jb21wbGV0ZSA9IGVudHJpZXMuZmluZCgoZW50cnkpID0+IG1pc3NpbmdDb21tb25MaXN0KGVudHJ5LmVkaXRvciA/PyBpbml0aWFsRnJhbWVFZGl0b3IoZW50cnkuaXRlbS5kb2N1bWVudCkpKTtcclxuICAgIGlmIChpbmNvbXBsZXRlKSB7IHdvcmtmbG93Py5mYWlsKCfor7flhYjkuLrlt7LpgInmi6nnmoTlhazlhbEgTGlzdCDnsbvlnovmjIflrprlhbfkvZPpooTliLbkvZPjgIInKTsgcmV0dXJuOyB9XHJcbiAgICBpZiAoYmF0Y2hDb25mbGljdHMoKS5zaXplKSB7IHdvcmtmbG93Py5mYWlsKCflrZjlnKjph43lpI3nmoQgUHJlZmFiIOaWh+S7tuWQje+8jOivt+WFiOWcqOa4heWNleS4reaUueWQjeOAgicpOyByZXR1cm47IH1cclxuICAgIGJhdGNoSW1wb3J0UGVuZGluZyA9IHRydWU7IGJhdGNoUHJvZ3Jlc3MgPSB1bmRlZmluZWQ7IGJhdGNoU3RvcFJlcXVlc3RlZCA9IGZhbHNlO1xyXG4gICAgY29uc3QgcHJldmlvdXMgPSBiYXRjaFJlc3VsdDtcclxuICAgIHdvcmtmbG93Py5iZWdpbignaW1wb3J0Jyk7IHNldEJ1c3kodHJ1ZSk7IHJlbmRlckJhdGNoKCk7XHJcbiAgICB1cGRhdGVQcm9ncmVzcyh7IHBoYXNlOiAnYXNzZXRzJywgdmFsdWU6IDAsIG1lc3NhZ2U6IGDlh4blpIflr7zlhaUgJHtlbnRyaWVzLmxlbmd0aH0g5Liq55WM6Z2i4oCmYCB9KTtcclxuICAgIHRyeSB7XHJcbiAgICAgICAgYXdhaXQgd2FpdEZvckJhdGNoTGlzdFJlYWR5KCk7XHJcbiAgICAgICAgYXdhaXQgbm9kZU92ZXJyaWRlU2F2ZVRhc2s7XHJcbiAgICAgICAgaWYgKGJhdGNoU3RvcFJlcXVlc3RlZCkge1xyXG4gICAgICAgICAgICBjb21wbGV0ZUJhdGNoUHJlc2VudGF0aW9uKHsgaWQ6ICdzdG9wcGVkLWJlZm9yZS1zdGFydCcsIHN0b3BwZWQ6IHRydWUsIGNvbXBsZXRlZDogMCwgdG90YWw6IGVudHJpZXMubGVuZ3RoLFxyXG4gICAgICAgICAgICAgICAgaXRlbXM6IGVudHJpZXMubWFwKCh7IGl0ZW0gfSkgPT4gKHsgaWQ6IGl0ZW0uaWQsIG5hbWU6IGl0ZW0ubmFtZSwgc291cmNlVXJsOiBpdGVtLnNvdXJjZVVybCwgc3RhdHVzOiAncGVuZGluZycgfSkpIH0pO1xyXG4gICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGNvbnN0IHJlc3VsdCA9IGF3YWl0IHJlcXVlc3Q8QmF0Y2hJbXBvcnRSZXN1bHQ+KCdpbXBvcnQtYmF0Y2gnLCB7XHJcbiAgICAgICAgICAgIGl0ZW1zOiBlbnRyaWVzLm1hcCgoZW50cnkpID0+ICh7IGlkOiBlbnRyeS5pdGVtLmlkLCBvdmVycmlkZXM6IG92ZXJyaWRlc0ZvckZyYW1lKGVudHJ5KSB9KSksIHNldHRpbmdzLFxyXG4gICAgICAgICAgICBmYWlsdXJlUG9saWN5OiAnY29udGludWUnLCBwcmVzZXJ2ZVJlc3VsdHM6IEJvb2xlYW4oaWRzKSxcclxuICAgICAgICB9KTtcclxuICAgICAgICBjb25zdCBtZXJnZWQgPSBpZHMgJiYgcHJldmlvdXMgPyBwcmV2aW91cy5pdGVtcy5tYXAoKGl0ZW0pID0+IHJlc3VsdC5pdGVtcy5maW5kKChuZXh0KSA9PiBuZXh0LmlkID09PSBpdGVtLmlkKSA/PyBpdGVtKSA6IHJlc3VsdC5pdGVtcztcclxuICAgICAgICBiYXRjaFJlc3VsdCA9IHsgLi4ucmVzdWx0LCBpdGVtczogbWVyZ2VkLCB0b3RhbDogbWVyZ2VkLmxlbmd0aCwgY29tcGxldGVkOiBtZXJnZWQuZmlsdGVyKChpdGVtKSA9PiBpdGVtLnN0YXR1cyA9PT0gJ3N1Y2Nlc3MnIHx8IGl0ZW0uc3RhdHVzID09PSAnZmFpbGVkJykubGVuZ3RoIH07XHJcbiAgICAgICAgYmF0Y2hQcm9ncmVzcyA9IHVuZGVmaW5lZDsgcGVuZGluZ0ltcG9ydFJldmlldyA9IG51bGw7XHJcbiAgICAgICAgY29uc3QgY3JlYXRlZCA9IG1lcmdlZC5yZWR1Y2UoKHN1bSwgaXRlbSkgPT4gc3VtICsgKGl0ZW0uY3JlYXRlZCA/PyAwKSwgMCk7XHJcbiAgICAgICAgY29uc3QgdXBkYXRlZCA9IG1lcmdlZC5yZWR1Y2UoKHN1bSwgaXRlbSkgPT4gc3VtICsgKGl0ZW0udXBkYXRlZCA/PyAwKSwgMCk7XHJcbiAgICAgICAgd29ya2Zsb3c/LmNvbXBsZXRlKHsgY3JlYXRlZCwgdXBkYXRlZCwgd2FybmluZ3M6IG1lcmdlZC5mbGF0TWFwKChpdGVtKSA9PiBpdGVtLndhcm5pbmdzID8/IFtdKSB9KTtcclxuICAgICAgICBzaG93VG9hc3QoYOacrOaJueWujOaIkO+8muaIkOWKnyAke21lcmdlZC5maWx0ZXIoKGl0ZW0pID0+IGl0ZW0uc3RhdHVzID09PSAnc3VjY2VzcycpLmxlbmd0aH0g6aG577yM5aSx6LSlICR7bWVyZ2VkLmZpbHRlcigoaXRlbSkgPT4gaXRlbS5zdGF0dXMgPT09ICdmYWlsZWQnKS5sZW5ndGh9IOmhueOAgmApO1xyXG4gICAgfSBjYXRjaCAoZXJyb3IpIHtcclxuICAgICAgICBjb25zdCBtZXNzYWdlID0gZXJyb3JNZXNzYWdlKGVycm9yLCAn5om56YeP5a+85YWl5aSx6LSl44CCJyk7XHJcbiAgICAgICAgd29ya2Zsb3c/LmZhaWwobWVzc2FnZSk7IHNob3dUb2FzdChtZXNzYWdlLCB0cnVlKTtcclxuICAgIH0gZmluYWxseSB7XHJcbiAgICAgICAgYmF0Y2hJbXBvcnRQZW5kaW5nID0gZmFsc2U7IHdvcmtmbG93Py5lbmQoKTsgc2V0QnVzeShmYWxzZSk7IHJlbmRlckJhdGNoKCk7IHVwZGF0ZVN1bW1hcnkoKTtcclxuICAgIH1cclxufVxyXG5cclxuYXN5bmMgZnVuY3Rpb24gcmV0cnlCYXRjaChzdGF0dXM6ICdmYWlsZWQnIHwgJ3BlbmRpbmcnKTogUHJvbWlzZTx2b2lkPiB7XHJcbiAgICBpZiAoc3RhdGUuYnVzeSB8fCAhYmF0Y2hSZXN1bHQpIHJldHVybjtcclxuICAgIGNvbnN0IHNldHRpbmdzID0gcmVhZFNldHRpbmdzKCk7IGlmICghc2V0dGluZ3MpIHJldHVybjtcclxuICAgIGNvbnN0IGlkcyA9IG5ldyBTZXQoYmF0Y2hSZXN1bHQuaXRlbXMuZmlsdGVyKChpdGVtKSA9PiBpdGVtLnN0YXR1cyA9PT0gc3RhdHVzKS5tYXAoKGl0ZW0pID0+IGl0ZW0uaWQpKTtcclxuICAgIGF3YWl0IGltcG9ydEJhdGNoRnJhbWVzKHNldHRpbmdzLCBpZHMpO1xyXG59XHJcblxyXG5mdW5jdGlvbiBjb21wbGV0ZUJhdGNoUHJlc2VudGF0aW9uKHJlc3VsdDogQmF0Y2hJbXBvcnRSZXN1bHQpOiB2b2lkIHtcclxuICAgIGJhdGNoUmVzdWx0ID0gcmVzdWx0OyBiYXRjaFByb2dyZXNzID0gdW5kZWZpbmVkO1xyXG4gICAgd29ya2Zsb3c/LmNvbXBsZXRlKHtcclxuICAgICAgICBjcmVhdGVkOiByZXN1bHQuaXRlbXMucmVkdWNlKChzdW0sIGl0ZW0pID0+IHN1bSArIChpdGVtLmNyZWF0ZWQgPz8gMCksIDApLFxyXG4gICAgICAgIHVwZGF0ZWQ6IHJlc3VsdC5pdGVtcy5yZWR1Y2UoKHN1bSwgaXRlbSkgPT4gc3VtICsgKGl0ZW0udXBkYXRlZCA/PyAwKSwgMCksXHJcbiAgICAgICAgd2FybmluZ3M6IHJlc3VsdC5pdGVtcy5mbGF0TWFwKChpdGVtKSA9PiBpdGVtLndhcm5pbmdzID8/IFtdKSxcclxuICAgIH0pO1xyXG4gICAgcmVuZGVyQmF0Y2goKTtcclxufVxyXG5cclxuZnVuY3Rpb24gd2F0Y2hSZXN0b3JlZEJhdGNoKCk6IHZvaWQge1xyXG4gICAgYmF0Y2hSZWNvdmVyeVRpbWVyID0gc2V0VGltZW91dChhc3luYyAoKSA9PiB7XHJcbiAgICAgICAgaWYgKCFwYW5lbEhvc3QpIHJldHVybjtcclxuICAgICAgICB0cnkge1xyXG4gICAgICAgICAgICBjb25zdCByZWNvdmVyZWQgPSBhd2FpdCByZXF1ZXN0PEJhdGNoU3RhdGU+KCdnZXQtYmF0Y2gtc3RhdGUnKTtcclxuICAgICAgICAgICAgaWYgKHJlY292ZXJlZC5ydW5uaW5nKSB7XHJcbiAgICAgICAgICAgICAgICBiYXRjaFByb2dyZXNzID0gcmVjb3ZlcmVkLnJ1bm5pbmc7IHJlbmRlckJhdGNoUmVzdWx0cygpOyB3YXRjaFJlc3RvcmVkQmF0Y2goKTsgcmV0dXJuO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIHdvcmtmbG93Py5lbmQoKTsgc2V0QnVzeShmYWxzZSk7XHJcbiAgICAgICAgICAgIGlmIChyZWNvdmVyZWQubGFzdFJlc3VsdCkgY29tcGxldGVCYXRjaFByZXNlbnRhdGlvbihyZWNvdmVyZWQubGFzdFJlc3VsdCk7XHJcbiAgICAgICAgICAgIGVsc2Ugd29ya2Zsb3c/LmZhaWwoJ+WQjuWPsOaJuemHj+S7u+WKoeW3sue7j+e7k+adn++8jOivt+ajgOafpSBDb2NvcyDkuK3nmoTlr7zlhaXnu5PmnpzjgIInKTtcclxuICAgICAgICB9IGNhdGNoIChlcnJvcikge1xyXG4gICAgICAgICAgICB3b3JrZmxvdz8uZW5kKCk7IHNldEJ1c3koZmFsc2UpOyB3b3JrZmxvdz8uZmFpbChlcnJvck1lc3NhZ2UoZXJyb3IsICfor7vlj5blkI7lj7Dmibnph4/ku7vliqHlpLHotKXjgIInKSk7XHJcbiAgICAgICAgfVxyXG4gICAgfSwgODAwKTtcclxufVxyXG5cclxuYXN5bmMgZnVuY3Rpb24gb3BlbkltcG9ydFJldmlldyh0YWI6ICdhc3NldHMnIHwgJ25vZGVzJyB8ICdzb3VyY2UnID0gJ2Fzc2V0cycpOiBQcm9taXNlPHZvaWQ+IHtcclxuICAgIGlmIChzdGF0ZS5idXN5KSByZXR1cm47XHJcbiAgICB0cnkge1xyXG4gICAgICAgIGNvbnN0IHJldmlldyA9IGF3YWl0IHJlcXVlc3Q8SW1wb3J0UmV2aWV3IHwgbnVsbD4oJ2dldC1pbXBvcnQtcmV2aWV3Jyk7XHJcbiAgICAgICAgaWYgKHJldmlldykge1xyXG4gICAgICAgICAgICBpbXBvcnRSZXZpZXdQYW5lbD8ub3BlbihyZXZpZXcpO1xyXG4gICAgICAgICAgICBjb25zdCBpbmRleCA9IFsnYXNzZXRzJywgJ25vZGVzJywgJ3NvdXJjZSddLmluZGV4T2YodGFiKTtcclxuICAgICAgICAgICAgaWYgKGluZGV4ID4gMCkgZWxlbWVudCgnI2ltcG9ydC1yZXZpZXctZGlhbG9nJykucXVlcnlTZWxlY3RvckFsbDxIVE1MQnV0dG9uRWxlbWVudD4oJy5yZXZpZXctdGFicyBidXR0b24nKVtpbmRleF0/LmNsaWNrKCk7XHJcbiAgICAgICAgfSBlbHNlIHNob3dUb2FzdCgn5pys5qyh5o+S5Lu25Lya6K+d5bCa5peg5a+85YWl5qOA5p+l57uT5p6c77yM6K+35YWI5a6M5oiQ5LiA5qyh5a+85YWl44CCJyk7XHJcbiAgICB9IGNhdGNoIChlcnJvcikgeyBzaG93VG9hc3QoZXJyb3JNZXNzYWdlKGVycm9yLCAn6K+75Y+W5qOA5p+l57uT5p6c5aSx6LSl44CCJyksIHRydWUpOyB9XHJcbn1cclxuXHJcbmZ1bmN0aW9uIGJpbmRFdmVudHMoKTogdm9pZCB7XHJcbiAgICBlbGVtZW50KCcjb3Blbi1pbXBvcnQtcmV2aWV3JykuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoKSA9PiB7IHZvaWQgb3BlbkltcG9ydFJldmlldygpOyB9KTtcclxuICAgIGVsZW1lbnQoJyNzYXZlLXRva2VuJykuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCBhc3luYyAoKSA9PiB7XHJcbiAgICAgICAgY29uc3QgaW5wdXQgPSBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjdG9rZW4taW5wdXQnKTtcclxuICAgICAgICBpZiAoIWlucHV0LnZhbHVlLnRyaW0oKSkge1xyXG4gICAgICAgICAgICBzaG93VG9hc3QoJ+ivt+i+k+WFpSBGaWdtYSBUb2tlbuOAgicsIHRydWUpO1xyXG4gICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGxldCBzYXZlZCA9IGZhbHNlO1xyXG4gICAgICAgIHNldEJ1c3kodHJ1ZSk7XHJcbiAgICAgICAgdHJ5IHtcclxuICAgICAgICAgICAgY29uc3QgdmF1bHQgPSBhd2FpdCByZXF1ZXN0PGFueT4oJ3NldC10b2tlbicsIGlucHV0LnZhbHVlKTtcclxuICAgICAgICAgICAgaW5wdXQudmFsdWUgPSAnJztcclxuICAgICAgICAgICAgc2V0Q29ubmVjdGlvbih2YXVsdCk7XHJcbiAgICAgICAgICAgIHNhdmVkID0gdHJ1ZTtcclxuICAgICAgICAgICAgc2hvd1RvYXN0KHZhdWx0LnBlcnNpc3RlbnQgPyAnVG9rZW4g5bey55Sx57O757uf5Yqg5a+G5L+d5a2Y44CCJyA6ICdUb2tlbiDlt7Lkv53lrZjliLDmnKzmrKHkvJror53jgIInKTtcclxuICAgICAgICB9IGNhdGNoIChlcnJvcikge1xyXG4gICAgICAgICAgICBzaG93VG9hc3QoZXJyb3IgaW5zdGFuY2VvZiBFcnJvciA/IGVycm9yLm1lc3NhZ2UgOiAn5L+d5a2Y5aSx6LSl44CCJywgdHJ1ZSk7XHJcbiAgICAgICAgfSBmaW5hbGx5IHtcclxuICAgICAgICAgICAgc2V0QnVzeShmYWxzZSk7XHJcbiAgICAgICAgICAgIGlmIChzYXZlZCkgd29ya2Zsb3c/LmNsb3NlQ3JlZGVudGlhbHMoKTtcclxuICAgICAgICB9XHJcbiAgICB9KTtcclxuXHJcbiAgICBlbGVtZW50KCcjdmVyaWZ5LXRva2VuJykuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCBhc3luYyAoKSA9PiB7XHJcbiAgICAgICAgc2V0QnVzeSh0cnVlKTtcclxuICAgICAgICB0cnkge1xyXG4gICAgICAgICAgICBjb25zdCByZXN1bHQgPSBhd2FpdCByZXF1ZXN0PHsgaGFuZGxlOiBzdHJpbmcgfT4oJ3ZlcmlmeS10b2tlbicpO1xyXG4gICAgICAgICAgICBzaG93VG9hc3QoYOi/nuaOpeaIkOWKnyDCtyAke3Jlc3VsdC5oYW5kbGV9YCk7XHJcbiAgICAgICAgfSBjYXRjaCAoZXJyb3IpIHtcclxuICAgICAgICAgICAgc2hvd1RvYXN0KGVycm9yIGluc3RhbmNlb2YgRXJyb3IgPyBlcnJvci5tZXNzYWdlIDogJ+i/nuaOpeWksei0peOAgicsIHRydWUpO1xyXG4gICAgICAgIH0gZmluYWxseSB7XHJcbiAgICAgICAgICAgIHNldEJ1c3koZmFsc2UpO1xyXG4gICAgICAgIH1cclxuICAgIH0pO1xyXG5cclxuICAgIGVsZW1lbnQoJyNjbGVhci10b2tlbicpLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgYXN5bmMgKCkgPT4ge1xyXG4gICAgICAgIGNvbnN0IHZhdWx0ID0gYXdhaXQgcmVxdWVzdDxhbnk+KCdjbGVhci10b2tlbicpO1xyXG4gICAgICAgIHNldENvbm5lY3Rpb24odmF1bHQpO1xyXG4gICAgICAgIHNob3dUb2FzdCgn5bey5riF6Zmk5L+d5a2Y55qEIEZpZ21hIOWHreaNruOAgicpO1xyXG4gICAgfSk7XHJcblxyXG4gICAgZWxlbWVudCgnI3JvdW5kdHJpcC1kZXRlY3QnKS5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsIGFzeW5jICgpID0+IHtcclxuICAgICAgICBjb25zdCBzb3VyY2UgPSByb3VuZHRyaXBTb3VyY2UoKTtcclxuICAgICAgICBpZiAoIXNvdXJjZSkgcmV0dXJuO1xyXG4gICAgICAgIHJlc2V0Um91bmR0cmlwVG9rZW5zKCk7XHJcbiAgICAgICAgc2V0QnVzeSh0cnVlKTtcclxuICAgICAgICB0cnkge1xyXG4gICAgICAgICAgICBjb25zdCBkZXRlY3RlZCA9IGF3YWl0IHJlcXVlc3Q8Um91bmR0cmlwRGV0ZWN0RHRvPigncm91bmR0cmlwLWRldGVjdCcsIHNvdXJjZSk7XHJcbiAgICAgICAgICAgIGNvbnN0IHNlbGVjdCA9IGVsZW1lbnQ8SFRNTFNlbGVjdEVsZW1lbnQ+KCcjcm91bmR0cmlwLXJvb3QnKTtcclxuICAgICAgICAgICAgc2VsZWN0LnJlcGxhY2VDaGlsZHJlbigpO1xyXG4gICAgICAgICAgICBmb3IgKGNvbnN0IHJvb3Qgb2YgZGV0ZWN0ZWQubWFuYWdlZFJvb3RzKSB7XHJcbiAgICAgICAgICAgICAgICBjb25zdCBvcHRpb24gPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdvcHRpb24nKTtcclxuICAgICAgICAgICAgICAgIG9wdGlvbi52YWx1ZSA9IHJvb3Qubm9kZUlkO1xyXG4gICAgICAgICAgICAgICAgb3B0aW9uLnRleHRDb250ZW50ID0gcm9vdC5lcnJvclxyXG4gICAgICAgICAgICAgICAgICAgID8gYCR7cm9vdC5uYW1lfSDCtyDljY/orq7mjZ/lnY9gXHJcbiAgICAgICAgICAgICAgICAgICAgOiBgJHtyb290Lm5hbWV9IMK3ICR7cm9vdC5wcmVmYWJVdWlkID8/ICfmnKrnn6UgUHJlZmFiJ31gO1xyXG4gICAgICAgICAgICAgICAgb3B0aW9uLmRpc2FibGVkID0gQm9vbGVhbihyb290LmVycm9yKTtcclxuICAgICAgICAgICAgICAgIHNlbGVjdC5hcHBlbmQob3B0aW9uKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBzZWxlY3QudmFsdWUgPSBkZXRlY3RlZC5zZWxlY3RlZFJvb3RJZFxyXG4gICAgICAgICAgICAgICAgPz8gZGV0ZWN0ZWQubWFuYWdlZFJvb3RzLmZpbmQoKHJvb3QpID0+ICFyb290LmVycm9yKT8ubm9kZUlkXHJcbiAgICAgICAgICAgICAgICA/PyAnJztcclxuICAgICAgICAgICAgc2VsZWN0LmRpc2FibGVkID0gZGV0ZWN0ZWQubWFuYWdlZFJvb3RzLmxlbmd0aCA9PT0gMDtcclxuICAgICAgICAgICAgZWxlbWVudCgnI3JvdW5kdHJpcC1zdW1tYXJ5JykudGV4dENvbnRlbnQgPSBkZXRlY3RlZC5tYW5hZ2VkUm9vdHMubGVuZ3RoXHJcbiAgICAgICAgICAgICAgICA/IGDmo4DmtYvliLAgJHtkZXRlY3RlZC5tYW5hZ2VkUm9vdHMubGVuZ3RofSDkuKogbWFuYWdlZCByb290IMK3IEZpZ21hICR7ZGV0ZWN0ZWQuZmlnbWFWZXJzaW9ufeOAgumAieaLqeebruagh+WQjueUn+aIkOWPquivu+mihOiniOOAgmBcclxuICAgICAgICAgICAgICAgIDogJ+acquajgOa1i+WIsCBtYW5hZ2VkIHJvb3TjgIInO1xyXG4gICAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XHJcbiAgICAgICAgICAgIHNob3dUb2FzdChlcnJvck1lc3NhZ2UoZXJyb3IsICdSb3VuZC10cmlwIOajgOa1i+Wksei0peOAgicpLCB0cnVlKTtcclxuICAgICAgICB9IGZpbmFsbHkge1xyXG4gICAgICAgICAgICBzZXRCdXN5KGZhbHNlKTtcclxuICAgICAgICB9XHJcbiAgICB9KTtcclxuXHJcbiAgICBlbGVtZW50KCcjcm91bmR0cmlwLXJvb3QnKS5hZGRFdmVudExpc3RlbmVyKCdjaGFuZ2UnLCAoKSA9PiB7XHJcbiAgICAgICAgcmVzZXRSb3VuZHRyaXBUb2tlbnMoKTtcclxuICAgICAgICBlbGVtZW50PEhUTUxCdXR0b25FbGVtZW50PignI3JvdW5kdHJpcC1wcmV2aWV3JykuZGlzYWJsZWQgPVxyXG4gICAgICAgICAgICBlbGVtZW50PEhUTUxTZWxlY3RFbGVtZW50PignI3JvdW5kdHJpcC1yb290JykudmFsdWUgPT09ICcnO1xyXG4gICAgfSk7XHJcblxyXG4gICAgZWxlbWVudCgnI3JvdW5kdHJpcC1wcmV2aWV3JykuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCBhc3luYyAoKSA9PiB7XHJcbiAgICAgICAgY29uc3Qgc291cmNlID0gcm91bmR0cmlwU291cmNlKCk7XHJcbiAgICAgICAgY29uc3Qgcm9vdElkID0gZWxlbWVudDxIVE1MU2VsZWN0RWxlbWVudD4oJyNyb3VuZHRyaXAtcm9vdCcpLnZhbHVlO1xyXG4gICAgICAgIGlmICghc291cmNlIHx8ICFyb290SWQpIHJldHVybjtcclxuICAgICAgICByZXNldFJvdW5kdHJpcFRva2VucygpO1xyXG4gICAgICAgIHNldEJ1c3kodHJ1ZSk7XHJcbiAgICAgICAgdHJ5IHtcclxuICAgICAgICAgICAgcmVuZGVyUm91bmR0cmlwUHJldmlldyhhd2FpdCByZXF1ZXN0PFJvdW5kdHJpcFByZXZpZXdEdG8+KCdyb3VuZHRyaXAtcHJldmlldycsIHNvdXJjZSwgcm9vdElkKSk7XHJcbiAgICAgICAgfSBjYXRjaCAoZXJyb3IpIHtcclxuICAgICAgICAgICAgc2hvd1RvYXN0KGVycm9yTWVzc2FnZShlcnJvciwgJ1JvdW5kLXRyaXAg6aKE6KeI5aSx6LSl44CCJyksIHRydWUpO1xyXG4gICAgICAgIH0gZmluYWxseSB7XHJcbiAgICAgICAgICAgIHNldEJ1c3koZmFsc2UpO1xyXG4gICAgICAgIH1cclxuICAgIH0pO1xyXG5cclxuICAgIGVsZW1lbnQoJyNyb3VuZHRyaXAtcGFpcicpLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgYXN5bmMgKCkgPT4ge1xyXG4gICAgICAgIGlmICghcm91bmR0cmlwUGFpclRva2VuKSByZXR1cm47XHJcbiAgICAgICAgY29uc3QgdG9rZW4gPSByb3VuZHRyaXBQYWlyVG9rZW47XHJcbiAgICAgICAgcmVzZXRSb3VuZHRyaXBUb2tlbnMoKTtcclxuICAgICAgICBzZXRCdXN5KHRydWUpO1xyXG4gICAgICAgIHRyeSB7XHJcbiAgICAgICAgICAgIGNvbnN0IHBhaXJlZCA9IGF3YWl0IHJlcXVlc3Q8eyBnZW5lcmF0aW9uOiBudW1iZXI7IGJhc2VsaW5lSGFzaDogc3RyaW5nIH0+KCdyb3VuZHRyaXAtcGFpcicsIHRva2VuKTtcclxuICAgICAgICAgICAgZWxlbWVudCgnI3JvdW5kdHJpcC1zdW1tYXJ5JykudGV4dENvbnRlbnQgPSBg6YWN5a+55a6M5oiQIMK3IExlZGdlciBnZW5lcmF0aW9uICR7cGFpcmVkLmdlbmVyYXRpb259XFxuQmFzZWxpbmUgJHtwYWlyZWQuYmFzZWxpbmVIYXNofVxcbuivt+mHjeaWsOeUn+aIkOWPmOabtOmihOiniOOAgmA7XHJcbiAgICAgICAgICAgIHNob3dUb2FzdCgnU3VyZmFjZSDlt7LphY3lr7nvvJvmnKrkv67mlLkgUHJlZmFi44CCJyk7XHJcbiAgICAgICAgfSBjYXRjaCAoZXJyb3IpIHtcclxuICAgICAgICAgICAgc2hvd1RvYXN0KGVycm9yTWVzc2FnZShlcnJvciwgJ1JvdW5kLXRyaXAgUGFpciDlpLHotKXjgIInKSwgdHJ1ZSk7XHJcbiAgICAgICAgfSBmaW5hbGx5IHtcclxuICAgICAgICAgICAgc2V0QnVzeShmYWxzZSk7XHJcbiAgICAgICAgfVxyXG4gICAgfSk7XHJcblxyXG4gICAgZWxlbWVudCgnI3JvdW5kdHJpcC1hcHBseScpLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgYXN5bmMgKCkgPT4ge1xyXG4gICAgICAgIGlmICghcm91bmR0cmlwUHJldmlld1Rva2VuKSByZXR1cm47XHJcbiAgICAgICAgY29uc3QgdG9rZW4gPSByb3VuZHRyaXBQcmV2aWV3VG9rZW47XHJcbiAgICAgICAgcmVzZXRSb3VuZHRyaXBUb2tlbnMoKTtcclxuICAgICAgICBzZXRCdXN5KHRydWUpO1xyXG4gICAgICAgIHRyeSB7XHJcbiAgICAgICAgICAgIGNvbnN0IHJlY2VpcHQgPSBhd2FpdCByZXF1ZXN0PHsgdHhuSWQ6IHN0cmluZzsgcHJlZmFiUG9zdGltYWdlSGFzaDogc3RyaW5nIH0+KCdyb3VuZHRyaXAtYXBwbHknLCB0b2tlbik7XHJcbiAgICAgICAgICAgIGVsZW1lbnQoJyNyb3VuZHRyaXAtc3VtbWFyeScpLnRleHRDb250ZW50ID0gYOS6i+WKoeW3suaPkOS6pCDCtyAke3JlY2VpcHQudHhuSWR9XFxuUG9zdGltYWdlICR7cmVjZWlwdC5wcmVmYWJQb3N0aW1hZ2VIYXNofVxcbuivt+mHjeaWsOmihOiniOS7peehruiupCAwIHBhdGNo44CCYDtcclxuICAgICAgICAgICAgc2hvd1RvYXN0KCdSb3VuZC10cmlwIOW3suWOn+WtkOW6lOeUqOWIsOWOnyBQcmVmYWLjgIInKTtcclxuICAgICAgICB9IGNhdGNoIChlcnJvcikge1xyXG4gICAgICAgICAgICBzaG93VG9hc3QoZXJyb3JNZXNzYWdlKGVycm9yLCAnUm91bmQtdHJpcCDlupTnlKjlpLHotKXvvIzkuovliqHlt7Llm57mu5rjgIInKSwgdHJ1ZSk7XHJcbiAgICAgICAgfSBmaW5hbGx5IHtcclxuICAgICAgICAgICAgc2V0QnVzeShmYWxzZSk7XHJcbiAgICAgICAgfVxyXG4gICAgfSk7XHJcblxyXG4gICAgZWxlbWVudCgnI3JvdW5kdHJpcC1jYW5jZWwnKS5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsICgpID0+IHJlcXVlc3QoJ3JvdW5kdHJpcC1jYW5jZWwnKSk7XHJcblxyXG4gICAgZWxlbWVudCgnI2ZldGNoLWRvY3VtZW50JykuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCBhc3luYyAoKSA9PiB7XHJcbiAgICAgICAgaWYgKHN0YXRlLmJ1c3kpIHJldHVybjtcclxuICAgICAgICBjb25zdCBmb3JjZVJlYWQgPSBmb3JjZURvY3VtZW50UmVhZDtcclxuICAgICAgICBmb3JjZURvY3VtZW50UmVhZCA9IGZhbHNlO1xyXG4gICAgICAgIGlmICh3b3JrZmxvdyAmJiAhd29ya2Zsb3cuY3JlZGVudGlhbHNSZWFkeSkge1xyXG4gICAgICAgICAgICB3b3JrZmxvdy5vcGVuQ3JlZGVudGlhbHMoKTtcclxuICAgICAgICAgICAgcmV0dXJuO1xyXG4gICAgICAgIH1cclxuICAgICAgICBpZiAoYmF0Y2hJdGVtcy5sZW5ndGggJiYgIWZvcmNlUmVhZCkge1xyXG4gICAgICAgICAgICBjb25zdCBzZWxlY3RlZCA9IHNlbGVjdGVkRnJhbWVzKCk7XHJcbiAgICAgICAgICAgIGlmICghc2VsZWN0ZWQubGVuZ3RoKSByZXR1cm47XHJcbiAgICAgICAgICAgIGF3YWl0IGFjdGl2YXRlRnJhbWUoc2VsZWN0ZWQuc29tZSgoeyBpdGVtIH0pID0+IGl0ZW0uaWQgPT09IGFjdGl2ZUJhdGNoSWQpID8gYWN0aXZlQmF0Y2hJZCEgOiBzZWxlY3RlZFswXS5pdGVtLmlkLCB0cnVlKTtcclxuICAgICAgICAgICAgcmV0dXJuO1xyXG4gICAgICAgIH1cclxuICAgICAgICBpZiAoZm9yY2VSZWFkICYmIGJhdGNoSXRlbXMubGVuZ3RoKSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGFjdGl2ZSA9IGJhdGNoSXRlbXMuZmluZCgoeyBpdGVtIH0pID0+IGl0ZW0uaWQgPT09IGFjdGl2ZUJhdGNoSWQpO1xyXG4gICAgICAgICAgICBpZiAoYWN0aXZlKSBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjc291cmNlLXVybCcpLnZhbHVlID0gYWN0aXZlLml0ZW0uc291cmNlVXJsO1xyXG4gICAgICAgIH1cclxuICAgICAgICBpZiAoIWZvcmNlUmVhZCAmJiB3b3JrZmxvdz8uc291cmNlVW5jaGFuZ2VkKCkpIHtcclxuICAgICAgICAgICAgd29ya2Zsb3cubmF2aWdhdGUoMik7XHJcbiAgICAgICAgICAgIHJldHVybjtcclxuICAgICAgICB9XHJcbiAgICAgICAgYXdhaXQgcmVhZEJhdGNoU291cmNlKCk7XHJcbiAgICB9KTtcclxuICAgIGVsZW1lbnQoJyNhZGQtYmF0Y2gtc291cmNlJykuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCByZWFkQmF0Y2hTb3VyY2UpO1xyXG4gICAgZWxlbWVudCgnI2JhdGNoLWVkaXQtbGlzdCcpLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgKCkgPT4gd29ya2Zsb3c/Lm5hdmlnYXRlKDEpKTtcclxuICAgIGVsZW1lbnQoJyNiYXRjaC10b2dnbGUtYWxsJykuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoKSA9PiB7XHJcbiAgICAgICAgaWYgKHN0YXRlLmJ1c3kpIHJldHVybjtcclxuICAgICAgICBjb25zdCBhdmFpbGFibGUgPSBhdmFpbGFibGVGcmFtZXMoKTtcclxuICAgICAgICBjb25zdCBlbmFibGVkID0gc2VsZWN0ZWRGcmFtZXMoKS5sZW5ndGggIT09IGF2YWlsYWJsZS5sZW5ndGg7XHJcbiAgICAgICAgYXZhaWxhYmxlLmZvckVhY2goKHsgaXRlbSB9KSA9PiB7IGl0ZW0uZW5hYmxlZCA9IGVuYWJsZWQ7IH0pO1xyXG4gICAgICAgIHN5bmNCYXRjaEl0ZW1zKCk7IHJlbmRlckJhdGNoKCk7IHJlbmRlckZvbnRNYXAoKTsgd29ya2Zsb3c/LnJlbmRlcigpO1xyXG4gICAgfSk7XHJcbiAgICBlbGVtZW50KCcjYmF0Y2gtcmV0cnktZmFpbGVkJykuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoKSA9PiByZXRyeUJhdGNoKCdmYWlsZWQnKSk7XHJcbiAgICBlbGVtZW50KCcjYmF0Y2gtcmVzdW1lLXBlbmRpbmcnKS5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsICgpID0+IHJldHJ5QmF0Y2goJ3BlbmRpbmcnKSk7XHJcbiAgICBlbGVtZW50KCcjcmVmcmVzaC1kb2N1bWVudCcpLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgKCkgPT4ge1xyXG4gICAgICAgIGlmIChzdGF0ZS5idXN5KSByZXR1cm47XHJcbiAgICAgICAgZm9yY2VEb2N1bWVudFJlYWQgPSB0cnVlO1xyXG4gICAgICAgIGVsZW1lbnQ8SFRNTEJ1dHRvbkVsZW1lbnQ+KCcjZmV0Y2gtZG9jdW1lbnQnKS5jbGljaygpO1xyXG4gICAgfSk7XHJcblxyXG4gICAgZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PignI3NvdXJjZS11cmwnKS5hZGRFdmVudExpc3RlbmVyKCdrZXlkb3duJywgKGV2ZW50KSA9PiB7XHJcbiAgICAgICAgaWYgKGV2ZW50LmtleSA9PT0gJ0VudGVyJykge1xyXG4gICAgICAgICAgICBlbGVtZW50PEhUTUxCdXR0b25FbGVtZW50PignI2FkZC1iYXRjaC1zb3VyY2UnKS5jbGljaygpO1xyXG4gICAgICAgIH1cclxuICAgIH0pO1xyXG4gICAgZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PignI3NvdXJjZS11cmwnKS5hZGRFdmVudExpc3RlbmVyKCdpbnB1dCcsIHJlc2V0Um91bmR0cmlwVG9rZW5zKTtcclxuICAgIGVsZW1lbnQoJyNwaWNrLWFzc2V0LWZvbGRlcicpLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgYXN5bmMgKCkgPT4ge1xyXG4gICAgICAgIHRyeSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGN1cnJlbnQgPSBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjYXNzZXQtZm9sZGVyJykudmFsdWU7XHJcbiAgICAgICAgICAgIGNvbnN0IHJlc3VsdCA9IGF3YWl0IHJlcXVlc3Q8eyBmb2xkZXI6IHN0cmluZzsgYWJzb2x1dGVQYXRoOiBzdHJpbmcgfSB8IG51bGw+KFxyXG4gICAgICAgICAgICAgICAgJ3BpY2stYXNzZXQtZm9sZGVyJyxcclxuICAgICAgICAgICAgICAgIGN1cnJlbnQsXHJcbiAgICAgICAgICAgICk7XHJcbiAgICAgICAgICAgIGlmICghcmVzdWx0KSB7XHJcbiAgICAgICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgY29uc3QgaW5wdXQgPSBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjYXNzZXQtZm9sZGVyJyk7XHJcbiAgICAgICAgICAgIGlucHV0LnZhbHVlID0gcmVzdWx0LmZvbGRlcjtcclxuICAgICAgICAgICAgaW5wdXQudGl0bGUgPSByZXN1bHQuYWJzb2x1dGVQYXRoO1xyXG4gICAgICAgICAgICBjb25zdCBzZXR0aW5ncyA9IHJlYWRTZXR0aW5ncyhmYWxzZSk7XHJcbiAgICAgICAgICAgIGlmIChzZXR0aW5ncykge1xyXG4gICAgICAgICAgICAgICAgYXdhaXQgcGVyc2lzdFBhbmVsU2V0dGluZ3Moc2V0dGluZ3MpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIHNob3dUb2FzdChg6LWE5rqQ5bCG5YaZ5YWlIGFzc2V0cy8ke3Jlc3VsdC5mb2xkZXJ9YCk7XHJcbiAgICAgICAgfSBjYXRjaCAoZXJyb3IpIHtcclxuICAgICAgICAgICAgc2hvd1RvYXN0KGVycm9yIGluc3RhbmNlb2YgRXJyb3IgPyBlcnJvci5tZXNzYWdlIDogJ+mAieaLqei1hOa6kOebruW9leWksei0peOAgicsIHRydWUpO1xyXG4gICAgICAgIH1cclxuICAgIH0pO1xyXG4gICAgZWxlbWVudCgnI3BpY2stcHJlZmFiLWZvbGRlcicpLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgYXN5bmMgKCkgPT4ge1xyXG4gICAgICAgIHRyeSB7XHJcbiAgICAgICAgICAgIGNvbnN0IGN1cnJlbnQgPSBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjcHJlZmFiLWZvbGRlcicpLnZhbHVlO1xyXG4gICAgICAgICAgICBjb25zdCByZXN1bHQgPSBhd2FpdCByZXF1ZXN0PHsgZm9sZGVyOiBzdHJpbmc7IGFic29sdXRlUGF0aDogc3RyaW5nIH0gfCBudWxsPihcclxuICAgICAgICAgICAgICAgICdwaWNrLXByZWZhYi1mb2xkZXInLFxyXG4gICAgICAgICAgICAgICAgY3VycmVudCxcclxuICAgICAgICAgICAgKTtcclxuICAgICAgICAgICAgaWYgKCFyZXN1bHQpIHtcclxuICAgICAgICAgICAgICAgIHJldHVybjtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBjb25zdCBpbnB1dCA9IGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oJyNwcmVmYWItZm9sZGVyJyk7XHJcbiAgICAgICAgICAgIGlucHV0LnZhbHVlID0gcmVzdWx0LmZvbGRlcjtcclxuICAgICAgICAgICAgaW5wdXQudGl0bGUgPSByZXN1bHQuYWJzb2x1dGVQYXRoO1xyXG4gICAgICAgICAgICBjb25zdCBzZXR0aW5ncyA9IHJlYWRTZXR0aW5ncyhmYWxzZSk7XHJcbiAgICAgICAgICAgIGlmIChzZXR0aW5ncykge1xyXG4gICAgICAgICAgICAgICAgYXdhaXQgcGVyc2lzdFBhbmVsU2V0dGluZ3Moc2V0dGluZ3MpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIHNob3dUb2FzdChg6aKE5Yi25L2T5bCG5YaZ5YWlIGFzc2V0cy8ke3Jlc3VsdC5mb2xkZXJ9YCk7XHJcbiAgICAgICAgfSBjYXRjaCAoZXJyb3IpIHtcclxuICAgICAgICAgICAgc2hvd1RvYXN0KGVycm9yIGluc3RhbmNlb2YgRXJyb3IgPyBlcnJvci5tZXNzYWdlIDogJ+mAieaLqemihOWItuS9k+ebruW9leWksei0peOAgicsIHRydWUpO1xyXG4gICAgICAgIH1cclxuICAgIH0pO1xyXG4gICAgZm9yIChsZXQgaW5kZXggPSAwOyBpbmRleCA8IDM7IGluZGV4ICs9IDEpIHtcclxuICAgICAgICBlbGVtZW50KGAjcGljay1sb2NhbC1yZXNvdXJjZS1mb2xkZXItJHtpbmRleH1gKS5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsIGFzeW5jICgpID0+IHtcclxuICAgICAgICBpZiAoIXN0YXRlLnJ1bnRpbWVDb21wYXRpYmxlKSB7XHJcbiAgICAgICAgICAgIHNob3dUb2FzdCgn6K+35YWI5L+d5a2Y6aG555uu5bm25a6M5pW06YeN5ZCvIENvY29zIENyZWF0b3LvvIzlho3pgInmi6nmnKzlnLDotYTmupDnm67lvZXjgIInLCB0cnVlKTtcclxuICAgICAgICAgICAgcmV0dXJuO1xyXG4gICAgICAgIH1cclxuICAgICAgICB0cnkge1xyXG4gICAgICAgICAgICBjb25zdCBjdXJyZW50ID0gZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PihgI2xvY2FsLXJlc291cmNlLWZvbGRlci0ke2luZGV4fWApLnZhbHVlO1xyXG4gICAgICAgICAgICBjb25zdCByZXN1bHQgPSBhd2FpdCByZXF1ZXN0PHsgZm9sZGVyOiBzdHJpbmcgfSB8IG51bGw+KFxyXG4gICAgICAgICAgICAgICAgJ3BpY2stbG9jYWwtcmVzb3VyY2UtZm9sZGVyJyxcclxuICAgICAgICAgICAgICAgIGN1cnJlbnQsXHJcbiAgICAgICAgICAgICAgICBpbmRleCxcclxuICAgICAgICAgICAgKTtcclxuICAgICAgICAgICAgaWYgKCFyZXN1bHQpIHtcclxuICAgICAgICAgICAgICAgIHJldHVybjtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBjb25zdCBpbnB1dCA9IGVsZW1lbnQ8SFRNTElucHV0RWxlbWVudD4oYCNsb2NhbC1yZXNvdXJjZS1mb2xkZXItJHtpbmRleH1gKTtcclxuICAgICAgICAgICAgaW5wdXQudmFsdWUgPSByZXN1bHQuZm9sZGVyO1xyXG4gICAgICAgICAgICBpbnB1dC50aXRsZSA9IHJlc3VsdC5mb2xkZXI7XHJcbiAgICAgICAgICAgIGNvbnN0IHNldHRpbmdzID0gcmVhZFNldHRpbmdzKGZhbHNlKTtcclxuICAgICAgICAgICAgaWYgKHNldHRpbmdzKSB7XHJcbiAgICAgICAgICAgICAgICBhd2FpdCBwZXJzaXN0UGFuZWxTZXR0aW5ncyhzZXR0aW5ncyk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgc2hvd1RvYXN0KGDlt7LlkK/nlKjmnKzlnLDlkIzlkI3otYTmupDnm67lvZUgJHtpbmRleCArIDF944CCYCk7XHJcbiAgICAgICAgfSBjYXRjaCAoZXJyb3IpIHtcclxuICAgICAgICAgICAgc2hvd1RvYXN0KGVycm9yIGluc3RhbmNlb2YgRXJyb3IgPyBlcnJvci5tZXNzYWdlIDogJ+mAieaLqeacrOWcsOi1hOa6kOebruW9leWksei0peOAgicsIHRydWUpO1xyXG4gICAgICAgIH1cclxuICAgICAgICB9KTtcclxuICAgICAgICBlbGVtZW50KGAjY2xlYXItbG9jYWwtcmVzb3VyY2UtZm9sZGVyLSR7aW5kZXh9YCkuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCBhc3luYyAoKSA9PiB7XHJcbiAgICAgICAgaWYgKCFzdGF0ZS5ydW50aW1lQ29tcGF0aWJsZSkge1xyXG4gICAgICAgICAgICBzaG93VG9hc3QoJ+ivt+WFiOS/neWtmOmhueebruW5tuWujOaVtOmHjeWQryBDb2NvcyBDcmVhdG9y44CCJywgdHJ1ZSk7XHJcbiAgICAgICAgICAgIHJldHVybjtcclxuICAgICAgICB9XHJcbiAgICAgICAgY29uc3QgaW5wdXQgPSBlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KGAjbG9jYWwtcmVzb3VyY2UtZm9sZGVyLSR7aW5kZXh9YCk7XHJcbiAgICAgICAgaW5wdXQudmFsdWUgPSAnJztcclxuICAgICAgICBpbnB1dC50aXRsZSA9ICcnO1xyXG4gICAgICAgIGNvbnN0IHNldHRpbmdzID0gcmVhZFNldHRpbmdzKGZhbHNlKTtcclxuICAgICAgICBpZiAoc2V0dGluZ3MpIHtcclxuICAgICAgICAgICAgYXdhaXQgcGVyc2lzdFBhbmVsU2V0dGluZ3Moc2V0dGluZ3MpO1xyXG4gICAgICAgIH1cclxuICAgICAgICBzaG93VG9hc3QoYOW3sua4hemZpOacrOWcsOWQjOWQjei1hOa6kOebruW9lSAke2luZGV4ICsgMX3jgIJgKTtcclxuICAgICAgICB9KTtcclxuICAgIH1cclxuICAgIGVsZW1lbnQoJyNpbXBvcnQtYnV0dG9uJykuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCBpbXBvcnRUb1NjZW5lKTtcclxuICAgIGVsZW1lbnQoJyNjYW5jZWwtaW1wb3J0JykuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCBhc3luYyAoKSA9PiB7XHJcbiAgICAgICAgaWYgKCFzdGF0ZS5idXN5KSByZXR1cm47XHJcbiAgICAgICAgaWYgKGJhdGNoSW1wb3J0UGVuZGluZykgYmF0Y2hTdG9wUmVxdWVzdGVkID0gdHJ1ZTtcclxuICAgICAgICB3b3JrZmxvdz8uY2FuY2VsUmVxdWVzdGVkKCk7XHJcbiAgICAgICAgdHJ5IHsgYXdhaXQgcmVxdWVzdChiYXRjaEltcG9ydFBlbmRpbmcgPyAnc3RvcC1pbXBvcnQtYmF0Y2gnIDogJ2NhbmNlbC1pbXBvcnQnKTsgfVxyXG4gICAgICAgIGNhdGNoIChlcnJvcikge1xyXG4gICAgICAgICAgICBjb25zdCBtZXNzYWdlID0gZXJyb3JNZXNzYWdlKGVycm9yLCAn5Y+W5raI6K+35rGC5aSx6LSl77yM6K+356iN5ZCO6YeN6K+V44CCJyk7XHJcbiAgICAgICAgICAgIHdvcmtmbG93Py5jYW5jZWxSZXF1ZXN0RmFpbGVkKG1lc3NhZ2UpO1xyXG4gICAgICAgICAgICBzaG93VG9hc3QobWVzc2FnZSwgdHJ1ZSk7XHJcbiAgICAgICAgfVxyXG4gICAgfSk7XHJcblxyXG4gICAgZWxlbWVudDxIVE1MSW5wdXRFbGVtZW50PignI3RyZWUtc2VhcmNoJykuYWRkRXZlbnRMaXN0ZW5lcignaW5wdXQnLCAoZXZlbnQpID0+IHtcclxuICAgICAgICBzdGF0ZS5zZWFyY2ggPSAoZXZlbnQudGFyZ2V0IGFzIEhUTUxJbnB1dEVsZW1lbnQpLnZhbHVlLnRyaW0oKS50b0xvd2VyQ2FzZSgpO1xyXG4gICAgICAgIHJlbmRlclRyZWUoKTtcclxuICAgIH0pO1xyXG5cclxuICAgIGVsZW1lbnQoJyN0cmVlJykuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoZXZlbnQpID0+IHtcclxuICAgICAgICBpZiAoc3RhdGUuYnVzeSkgcmV0dXJuO1xyXG4gICAgICAgIGNvbnN0IHRhcmdldCA9IGV2ZW50LnRhcmdldCBhcyBIVE1MRWxlbWVudDtcclxuICAgICAgICBjb25zdCBjb2xsYXBzZUlkID0gdGFyZ2V0LmNsb3Nlc3Q8SFRNTEVsZW1lbnQ+KCdbZGF0YS1jb2xsYXBzZV0nKT8uZGF0YXNldC5jb2xsYXBzZTtcclxuICAgICAgICBpZiAoY29sbGFwc2VJZCkge1xyXG4gICAgICAgICAgICBpZiAoc3RhdGUuY29sbGFwc2VkLmhhcyhjb2xsYXBzZUlkKSkge1xyXG4gICAgICAgICAgICAgICAgc3RhdGUuY29sbGFwc2VkLmRlbGV0ZShjb2xsYXBzZUlkKTtcclxuICAgICAgICAgICAgfSBlbHNlIHtcclxuICAgICAgICAgICAgICAgIHN0YXRlLmNvbGxhcHNlZC5hZGQoY29sbGFwc2VJZCk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgcmVuZGVyVHJlZSgpO1xyXG4gICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgfVxyXG4gICAgICAgIGlmICh0YXJnZXQuY2xvc2VzdCgnc2VsZWN0LCBsYWJlbCwgaW5wdXQsIHRleHRhcmVhJykpIHtcclxuICAgICAgICAgICAgcmV0dXJuO1xyXG4gICAgICAgIH1cclxuICAgICAgICBjb25zdCBpZCA9IHRhcmdldC5jbG9zZXN0PEhUTUxFbGVtZW50PignW2RhdGEtbm9kZS1pZF0nKT8uZGF0YXNldC5ub2RlSWQ7XHJcbiAgICAgICAgY29uc3Qgbm9kZSA9IGlkID8gZmluZE5vZGUoaWQpIDogdW5kZWZpbmVkO1xyXG4gICAgICAgIGlmIChub2RlKSB7XHJcbiAgICAgICAgICAgIHZvaWQgcHJldmlldyhub2RlKTtcclxuICAgICAgICB9XHJcbiAgICB9KTtcclxuXHJcbiAgICByb290KCkuYWRkRXZlbnRMaXN0ZW5lcignY2hhbmdlJywgKGV2ZW50KSA9PiB7XHJcbiAgICAgICAgaWYgKHN0YXRlLmJ1c3kpIHJldHVybjtcclxuICAgICAgICBjb25zdCB0YXJnZXQgPSBldmVudC50YXJnZXQgYXMgSFRNTElucHV0RWxlbWVudCB8IEhUTUxTZWxlY3RFbGVtZW50O1xyXG4gICAgICAgIGlmICghdGFyZ2V0LmRhdGFzZXQubmFtZUZvciAmJiAhdGFyZ2V0LmRhdGFzZXQuYWN0aW9uRm9yICYmICF0YXJnZXQuZGF0YXNldC5raW5kRm9yICYmICF0YXJnZXQuZGF0YXNldC5wYXRjaEZvclxyXG4gICAgICAgICAgICAmJiAhdGFyZ2V0LmRhdGFzZXQuY29tbW9uTGlzdEZvcikgcmV0dXJuO1xyXG4gICAgICAgIGlmICh0YXJnZXQuZGF0YXNldC5uYW1lRm9yKSB7XHJcbiAgICAgICAgICAgIGNvbnN0IG5vZGUgPSBmaW5kTm9kZSh0YXJnZXQuZGF0YXNldC5uYW1lRm9yKTtcclxuICAgICAgICAgICAgaWYgKCFub2RlKSByZXR1cm47XHJcbiAgICAgICAgICAgIGNvbnN0IGN1c3RvbU5hbWUgPSBzYW5pdGl6ZU5vZGVOYW1lKHRhcmdldC52YWx1ZSk7XHJcbiAgICAgICAgICAgIGlmICghY3VzdG9tTmFtZSkge1xyXG4gICAgICAgICAgICAgICAgdGFyZ2V0LnZhbHVlID0gZWZmZWN0aXZlTm9kZU5hbWUobm9kZSk7XHJcbiAgICAgICAgICAgICAgICBzaG93VG9hc3QoJ+iKgueCueWQjeS4jeiDveS4uuepuuOAgicsIHRydWUpO1xyXG4gICAgICAgICAgICAgICAgcmV0dXJuO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIHN0YXRlLm5hbWVzLnNldChub2RlLmlkLCBjdXN0b21OYW1lKTtcclxuICAgICAgICAgICAgaWYgKGN1c3RvbU5hbWUgPT09IG5vZGUubmFtZSkge1xyXG4gICAgICAgICAgICAgICAgc3RhdGUucmVuYW1lZElkcy5kZWxldGUobm9kZS5pZCk7XHJcbiAgICAgICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgICAgICBzdGF0ZS5yZW5hbWVkSWRzLmFkZChub2RlLmlkKTtcclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAvLyBBIG5hbWUgYmx1ciBjYW4gYmUgdGhlIGZpcnN0IGNsaWNrIG9uIGEgbmF0aXZlIHNlbGVjdC4gUHJlc2VydmVcclxuICAgICAgICAgICAgLy8gdGhhdCBzZWxlY3QgaW5zdGVhZCBvZiBkZXN0cm95aW5nIGl0cyBuZXdseS1vcGVuZWQgbWVudS5cclxuICAgICAgICAgICAgdGFyZ2V0LnZhbHVlID0gY3VzdG9tTmFtZTtcclxuICAgICAgICAgICAgdXBkYXRlUHJldmlld01ldGEobm9kZSk7XHJcbiAgICAgICAgICAgIHJvb3QoKS5xdWVyeVNlbGVjdG9yQWxsPEhUTUxTZWxlY3RFbGVtZW50PignW2RhdGEtYWN0aW9uLWZvcl0sIFtkYXRhLWtpbmQtZm9yXSwgW2RhdGEtY29tbW9uLWxpc3QtZm9yXScpXHJcbiAgICAgICAgICAgICAgICAuZm9yRWFjaCgoY29udHJvbCkgPT4ge1xyXG4gICAgICAgICAgICAgICAgICAgIGlmIChjb250cm9sLmRhdGFzZXQuYWN0aW9uRm9yID09PSBub2RlLmlkKSBjb250cm9sLnNldEF0dHJpYnV0ZSgnYXJpYS1sYWJlbCcsIGAke2N1c3RvbU5hbWV9IOWvvOWFpeaWueW8j2ApO1xyXG4gICAgICAgICAgICAgICAgICAgIGlmIChjb250cm9sLmRhdGFzZXQua2luZEZvciA9PT0gbm9kZS5pZCkgY29udHJvbC5zZXRBdHRyaWJ1dGUoJ2FyaWEtbGFiZWwnLCBgJHtjdXN0b21OYW1lfSDoioLngrnnsbvlnotgKTtcclxuICAgICAgICAgICAgICAgICAgICBpZiAoY29udHJvbC5kYXRhc2V0LmNvbW1vbkxpc3RGb3IgPT09IG5vZGUuaWQpIGNvbnRyb2wuc2V0QXR0cmlidXRlKCdhcmlhLWxhYmVsJywgYCR7Y3VzdG9tTmFtZX0g5YWs5YWxIExpc3Qg6aKE5Yi25L2TYCk7XHJcbiAgICAgICAgICAgICAgICB9KTtcclxuICAgICAgICAgICAgcmVuZGVyVHJlZShmYWxzZSwgZmFsc2UpO1xyXG4gICAgICAgICAgICBwZXJzaXN0Tm9kZU92ZXJyaWRlcygpO1xyXG4gICAgICAgICAgICBzaG93VG9hc3Qoc3RhdGUucmVuYW1lZElkcy5oYXMobm9kZS5pZClcclxuICAgICAgICAgICAgICAgID8gYOiKgueCueWwhuS7peKAnCR7Y3VzdG9tTmFtZX3igJ3lr7zlhaXjgIJgXHJcbiAgICAgICAgICAgICAgICA6ICflt7LmgaLlpI0gRmlnbWEg5Y6f6IqC54K55ZCN44CCJyk7XHJcbiAgICAgICAgfSBlbHNlIGlmICh0YXJnZXQuZGF0YXNldC5hY3Rpb25Gb3IpIHtcclxuICAgICAgICAgICAgY29uc3Qgbm9kZSA9IGZpbmROb2RlKHRhcmdldC5kYXRhc2V0LmFjdGlvbkZvcik7XHJcbiAgICAgICAgICAgIGlmIChub2RlKSB7XHJcbiAgICAgICAgICAgICAgICBjb25zdCBhY3Rpb24gPSBzYWZlQWN0aW9uKG5vZGUsIHRhcmdldC52YWx1ZSwgc3RhdGUua2luZHMuZ2V0KG5vZGUuaWQpID09PSAnY29tbW9uTGlzdCdcclxuICAgICAgICAgICAgICAgICAgICAmJiBCb29sZWFuKGNvbW1vbkxpc3RQcmVmYWJGb3JVcmwoc3RhdGUuY29tbW9uTGlzdFByZWZhYnMuZ2V0KG5vZGUuaWQpKSkpO1xyXG4gICAgICAgICAgICAgICAgc3RhdGUuZXhwbGljaXRJZHMuYWRkKG5vZGUuaWQpO1xyXG4gICAgICAgICAgICAgICAgaWYgKGFjdGlvbiAhPT0gJ3JlbmRlcicgJiYgIW5vZGUucGF0Y2hDYW5kaWRhdGUpIHtcclxuICAgICAgICAgICAgICAgICAgICBzdGF0ZS5wYXRjaGVzLmRlbGV0ZShub2RlLmlkKTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgICAgIHNldEFjdGlvbihub2RlLCBhY3Rpb24pO1xyXG4gICAgICAgICAgICAgICAgcm9vdCgpLnF1ZXJ5U2VsZWN0b3JBbGw8SFRNTEVsZW1lbnQ+KCdbZGF0YS1wcmVzZXRdJylcclxuICAgICAgICAgICAgICAgICAgICAuZm9yRWFjaCgoYnV0dG9uKSA9PiBidXR0b24uY2xhc3NMaXN0LnJlbW92ZSgnYWN0aXZlJykpO1xyXG4gICAgICAgICAgICAgICAgaWYgKGFjdGlvbiA9PT0gJ3JlbmRlcicgJiYgbm9kZS5jaGlsZHJlbi5sZW5ndGgpIHtcclxuICAgICAgICAgICAgICAgICAgICBzaG93VG9hc3QoYOKAnCR7ZWZmZWN0aXZlTm9kZU5hbWUobm9kZSl94oCd5bCG5L2c5Li65pW05bGC5a+85YWl77yMJHtkZXNjZW5kYW50cyhub2RlKS5sZW5ndGh9IOS4quWtkOiKgueCueS4jeS8muWNleeLrOeUn+aIkOOAgmApO1xyXG4gICAgICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICAgICAgcmVuZGVyQWZ0ZXJBY3Rpb25DaGFuZ2UoKTtcclxuICAgICAgICAgICAgICAgIHBlcnNpc3ROb2RlT3ZlcnJpZGVzKCk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICB9IGVsc2UgaWYgKHRhcmdldC5kYXRhc2V0LmtpbmRGb3IpIHtcclxuICAgICAgICAgICAgY29uc3Qgbm9kZSA9IGZpbmROb2RlKHRhcmdldC5kYXRhc2V0LmtpbmRGb3IpO1xyXG4gICAgICAgICAgICBpZiAoIW5vZGUpIHJldHVybjtcclxuICAgICAgICAgICAgY29uc3Qga2luZCA9IHRhcmdldC52YWx1ZTtcclxuICAgICAgICAgICAgaWYgKCFpc05vZGVPdmVycmlkZUtpbmQoa2luZCkpIHJldHVybjtcclxuICAgICAgICAgICAgaWYgKHN0YXRlLmFjdGlvbnMuZ2V0KG5vZGUuaWQpID09PSAncmVuZGVyJykgc3RhdGUucmVuZGVyS2luZHMuc2V0KG5vZGUuaWQsIGtpbmQgPT09ICdidXR0b24nID8gJ2J1dHRvbicgOiAnc3ByaXRlJyk7XHJcbiAgICAgICAgICAgIGVsc2Ugc3RhdGUua2luZHMuc2V0KG5vZGUuaWQsIGtpbmQpO1xyXG4gICAgICAgICAgICBzdGF0ZS5leHBsaWNpdElkcy5hZGQobm9kZS5pZCk7XHJcbiAgICAgICAgICAgIHJlY29uY2lsZUFjdGlvbnMoKTtcclxuICAgICAgICAgICAgcm9vdCgpLnF1ZXJ5U2VsZWN0b3JBbGw8SFRNTEVsZW1lbnQ+KCdbZGF0YS1wcmVzZXRdJylcclxuICAgICAgICAgICAgICAgIC5mb3JFYWNoKChidXR0b24pID0+IGJ1dHRvbi5jbGFzc0xpc3QucmVtb3ZlKCdhY3RpdmUnKSk7XHJcbiAgICAgICAgICAgIHJlbmRlclRyZWUoKTtcclxuICAgICAgICAgICAgcGVyc2lzdE5vZGVPdmVycmlkZXMoKTtcclxuICAgICAgICB9IGVsc2UgaWYgKHRhcmdldC5kYXRhc2V0LmNvbW1vbkxpc3RGb3IpIHtcclxuICAgICAgICAgICAgY29uc3Qgbm9kZSA9IGZpbmROb2RlKHRhcmdldC5kYXRhc2V0LmNvbW1vbkxpc3RGb3IpO1xyXG4gICAgICAgICAgICBpZiAoIW5vZGUgfHwgc3RhdGUua2luZHMuZ2V0KG5vZGUuaWQpICE9PSAnY29tbW9uTGlzdCcgfHwgc3RhdGUuYWN0aW9ucy5nZXQobm9kZS5pZCkgIT09ICdnZW5lcmF0ZScpIHJldHVybjtcclxuICAgICAgICAgICAgY29uc3QgcHJlZmFiID0gY29tbW9uTGlzdFByZWZhYkZvclVybCh0YXJnZXQudmFsdWUpO1xyXG4gICAgICAgICAgICBpZiAocHJlZmFiKSB7XHJcbiAgICAgICAgICAgICAgICBzdGF0ZS5jb21tb25MaXN0UHJlZmFicy5zZXQobm9kZS5pZCwgcHJlZmFiLnVybCk7XHJcbiAgICAgICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgICAgICBzdGF0ZS5jb21tb25MaXN0UHJlZmFicy5kZWxldGUobm9kZS5pZCk7XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgc3RhdGUuZXhwbGljaXRJZHMuYWRkKG5vZGUuaWQpO1xyXG4gICAgICAgICAgICByZWNvbmNpbGVBY3Rpb25zKCk7IHJlbmRlclRyZWUoKTsgcGVyc2lzdE5vZGVPdmVycmlkZXMoKTtcclxuICAgICAgICB9IGVsc2UgaWYgKHRhcmdldC5kYXRhc2V0LnBhdGNoRm9yKSB7XHJcbiAgICAgICAgICAgIC8vIEFsc28gcmVqZWN0IGEgc3RhbGUgcGFuZWwvcHJvZ3JhbW1hdGljIGF0dGVtcHQgdG8gZGlzYWJsZSBhIHZhbGlkXHJcbiAgICAgICAgICAgIC8vIEZpZ21hIGRlZmluaXRpb247IHRoZSBzb3VyY2UgZGVjaXNpb24gaXMgc2hhcmVkIHdpdGggdGhlIGltcG9ydGVyLlxyXG4gICAgICAgICAgICByZWNvbmNpbGVBY3Rpb25zKCk7XHJcbiAgICAgICAgICAgIHJlbmRlclRyZWUoKTtcclxuICAgICAgICAgICAgaWYgKGZpbmROb2RlKHRhcmdldC5kYXRhc2V0LnBhdGNoRm9yKT8ucGF0Y2hDYW5kaWRhdGUpIHNob3dUb2FzdCgnRmlnbWEg5YiG54mH6buY6K6k5ZCv55So44CC5Y+v5Zyo5a+85YWl5pa55byP5Lit6YCJ5oup44CM56m66IqC54K544CN5oiW44CM5b+955Wl44CN44CCJyk7XHJcbiAgICAgICAgfVxyXG4gICAgICAgIHVwZGF0ZVN1bW1hcnkoKTtcclxuICAgIH0pO1xyXG5cclxuICAgIHJvb3QoKS5hZGRFdmVudExpc3RlbmVyKCdrZXlkb3duJywgKGV2ZW50KSA9PiB7XHJcbiAgICAgICAgY29uc3QgdGFyZ2V0ID0gZXZlbnQudGFyZ2V0IGFzIEhUTUxJbnB1dEVsZW1lbnQ7XHJcbiAgICAgICAgY29uc3QgaWQgPSB0YXJnZXQuZGF0YXNldC5uYW1lRm9yO1xyXG4gICAgICAgIGlmICghaWQpIHJldHVybjtcclxuICAgICAgICBpZiAoZXZlbnQua2V5ID09PSAnRW50ZXInKSB7XHJcbiAgICAgICAgICAgIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7XHJcbiAgICAgICAgICAgIHRhcmdldC5ibHVyKCk7XHJcbiAgICAgICAgfSBlbHNlIGlmIChldmVudC5rZXkgPT09ICdFc2NhcGUnKSB7XHJcbiAgICAgICAgICAgIGNvbnN0IG5vZGUgPSBmaW5kTm9kZShpZCk7XHJcbiAgICAgICAgICAgIGlmIChub2RlKSB0YXJnZXQudmFsdWUgPSBlZmZlY3RpdmVOb2RlTmFtZShub2RlKTtcclxuICAgICAgICAgICAgdGFyZ2V0LmJsdXIoKTtcclxuICAgICAgICB9XHJcbiAgICB9KTtcclxuXHJcbiAgICByb290KCkucXVlcnlTZWxlY3RvckFsbDxIVE1MRWxlbWVudD4oJ1tkYXRhLXByZXNldF0nKS5mb3JFYWNoKChidXR0b24pID0+IHtcclxuICAgICAgICBidXR0b24uYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoKSA9PiBhcHBseVByZXNldChidXR0b24uZGF0YXNldC5wcmVzZXQgPz8gJ3NtYXJ0JykpO1xyXG4gICAgfSk7XHJcblxyXG4gICAgZWxlbWVudCgnI2ltcG9ydC1oaWRkZW4tbGF5ZXJzJykuYWRkRXZlbnRMaXN0ZW5lcignY2hhbmdlJywgYXN5bmMgKCkgPT4ge1xyXG4gICAgICAgIGF3YWl0IHNldEltcG9ydEhpZGRlbkxheWVycyhlbGVtZW50PEhUTUxJbnB1dEVsZW1lbnQ+KCcjaW1wb3J0LWhpZGRlbi1sYXllcnMnKS5jaGVja2VkKTtcclxuICAgIH0pO1xyXG5cclxuICAgIHJvb3QoKS5xdWVyeVNlbGVjdG9yQWxsPEhUTUxJbnB1dEVsZW1lbnQgfCBIVE1MVGV4dEFyZWFFbGVtZW50PihcclxuICAgICAgICAnI3NjYWxlLCAjYXNzZXQtZm9sZGVyLCAjcHJlZmFiLWZvbGRlciwgI2xvY2FsLXJlc291cmNlLWZvbGRlciwgI3VwZGF0ZS1leGlzdGluZywgI3JlZnJlc2gtYXNzZXRzLCAjYXV0by1zYXZlJyxcclxuICAgICkuZm9yRWFjaCgoY29udHJvbCkgPT4ge1xyXG4gICAgICAgIGNvbnRyb2wuYWRkRXZlbnRMaXN0ZW5lcignY2hhbmdlJywgYXN5bmMgKCkgPT4ge1xyXG4gICAgICAgICAgICBjb25zdCBzZXR0aW5ncyA9IHJlYWRTZXR0aW5ncyhmYWxzZSk7XHJcbiAgICAgICAgICAgIGlmIChzZXR0aW5ncykge1xyXG4gICAgICAgICAgICAgICAgYXdhaXQgcGVyc2lzdFBhbmVsU2V0dGluZ3Moc2V0dGluZ3MpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgfSk7XHJcbiAgICB9KTtcclxuICAgIGVsZW1lbnQoJyNmb250LW1hcC1saXN0JykuYWRkRXZlbnRMaXN0ZW5lcignY2hhbmdlJywgYXN5bmMgKGV2ZW50KSA9PiB7XHJcbiAgICAgICAgY29uc3Qgc2VsZWN0ID0gZXZlbnQudGFyZ2V0IGFzIEhUTUxTZWxlY3RFbGVtZW50O1xyXG4gICAgICAgIGNvbnN0IGZhbWlseSA9IHNlbGVjdC5kYXRhc2V0LmZvbnRGYW1pbHk/LnRyaW0oKTtcclxuICAgICAgICBpZiAoIWZhbWlseSkgcmV0dXJuO1xyXG4gICAgICAgIC8vIEFuIGVtcHR5IHN0cmluZyByZWNvcmRzIGFuIGV4cGxpY2l0IG9wdC1vdXQgZnJvbSBhdXRvbWF0aWMgbWF0Y2hpbmcuXHJcbiAgICAgICAgLy8gVW5yZW5kZXJlZCBmYW1pbGllcyBhbmQgdGVtcG9yYXJpbHkgdW5hdmFpbGFibGUgYXNzZXRzIHN0YXkgaW50YWN0LlxyXG4gICAgICAgIHN0YXRlLnNldHRpbmdzID0geyAuLi5zdGF0ZS5zZXR0aW5ncywgZm9udE1hcDogeyAuLi5zdGF0ZS5zZXR0aW5ncy5mb250TWFwLCBbZmFtaWx5XTogc2VsZWN0LnZhbHVlIH0gfTtcclxuICAgICAgICBjb25zdCBzZXR0aW5ncyA9IHJlYWRTZXR0aW5ncyhmYWxzZSkgPz8gc3RhdGUuc2V0dGluZ3M7XHJcbiAgICAgICAgYXdhaXQgcGVyc2lzdFBhbmVsU2V0dGluZ3Moc2V0dGluZ3MpO1xyXG4gICAgfSk7XHJcbn1cclxuXHJcbm1vZHVsZS5leHBvcnRzID0gRWRpdG9yLlBhbmVsLmRlZmluZSh7XHJcbiAgICBsaXN0ZW5lcnM6IHtcclxuICAgICAgICBzaG93KCkge30sXHJcbiAgICAgICAgaGlkZSgpIHt9LFxyXG4gICAgfSxcclxuICAgIHRlbXBsYXRlOiByZWFkRmlsZVN5bmMoam9pbihfX2Rpcm5hbWUsICcuLi8uLi8uLi9zdGF0aWMvdGVtcGxhdGUvZGVmYXVsdC9pbmRleC5odG1sJyksICd1dGY4JyksXHJcbiAgICBzdHlsZTogcmVhZEZpbGVTeW5jKGpvaW4oX19kaXJuYW1lLCAnLi4vLi4vLi4vc3RhdGljL3N0eWxlL2RlZmF1bHQvaW5kZXguY3NzJyksICd1dGY4JyksXHJcbiAgICAkOiB7XHJcbiAgICAgICAgYXBwOiAnI2FwcCcsXHJcbiAgICB9LFxyXG4gICAgbWV0aG9kczoge1xyXG4gICAgICAgIG9uSW1wb3J0UmV2aWV3UmVhZHkocmV2aWV3OiBJbXBvcnRSZXZpZXcpIHtcclxuICAgICAgICAgICAgaWYgKGJhdGNoSXRlbXMubGVuZ3RoKSB7IHdvcmtmbG93Py5yZW1lbWJlclJldmlldygpOyByZXR1cm47IH1cclxuICAgICAgICAgICAgaWYgKHN0YXRlLmJ1c3kgfHwgd29ya2Zsb3c/LnBlbmRpbmcpIHtcclxuICAgICAgICAgICAgICAgIHBlbmRpbmdJbXBvcnRSZXZpZXcgPSByZXZpZXc7XHJcbiAgICAgICAgICAgICAgICByZXR1cm47XHJcbiAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgd29ya2Zsb3c/LmNvbXBsZXRlKHsgcmV2aWV3IH0pO1xyXG4gICAgICAgICAgICBpbXBvcnRSZXZpZXdQYW5lbD8ub3BlbihyZXZpZXcpO1xyXG4gICAgICAgIH0sXHJcbiAgICAgICAgb25Qcm9ncmVzcyhldmVudDogUHJvZ3Jlc3NFdmVudCkge1xyXG4gICAgICAgICAgICB1cGRhdGVQcm9ncmVzcyhldmVudCk7XHJcbiAgICAgICAgfSxcclxuICAgIH0sXHJcbiAgICBhc3luYyByZWFkeSgpIHtcclxuICAgICAgICBwYW5lbEhvc3QgPSB0aGlzO1xyXG4gICAgICAgIGltcG9ydFJldmlld1BhbmVsID0gbmV3IEltcG9ydFJldmlld1BhbmVsKHJvb3QoKSwgcmVxdWVzdCwgc2V0QnVzeSk7XHJcbiAgICAgICAgd29ya2Zsb3cgPSBuZXcgUGFuZWxXb3JrZmxvdyhyb290KCksICgpID0+ICh7IC4uLnN0YXRlLCBiYXRjaDogYmF0Y2hDb250ZXh0KCksIHZhbGlkYXRpb25FcnJvcjogY29tbW9uTGlzdFZhbGlkYXRpb25FcnJvcigpIH0pLFxyXG4gICAgICAgICAgICAodGFiKSA9PiB7IHZvaWQgb3BlbkltcG9ydFJldmlldyh0YWIpOyB9KTtcclxuICAgICAgICBiaW5kRXZlbnRzKCk7XHJcbiAgICAgICAgbmV3IE9wdGltaXphdGlvblBhbmVsKHJvb3QoKSwgcmVxdWVzdCwgKCkgPT4gc3RhdGUuYnVzeSB8fCAhIXdvcmtmbG93Py5wZW5kaW5nIHx8ICFzdGF0ZS5ydW50aW1lQ29tcGF0aWJsZSk7XHJcbiAgICAgICAgdHJ5IHtcclxuICAgICAgICAgICAgY29uc3QgaW5pdGlhbCA9IGF3YWl0IHJlcXVlc3Q8e1xyXG4gICAgICAgICAgICAgICAgdmVyc2lvbj86IHN0cmluZztcclxuICAgICAgICAgICAgICAgIHZhdWx0OiBhbnk7XHJcbiAgICAgICAgICAgICAgICBzZXR0aW5nczogSW1wb3J0U2V0dGluZ3M7XHJcbiAgICAgICAgICAgICAgICBkb2N1bWVudDogRG9jdW1lbnREdG8gfCBudWxsO1xyXG4gICAgICAgICAgICAgICAgZm9udEFzc2V0cz86IEZvbnRBc3NldE9wdGlvbltdO1xyXG4gICAgICAgICAgICB9PignZ2V0LXN0YXRlJyk7XHJcbiAgICAgICAgICAgIHN0YXRlLnJ1bnRpbWVDb21wYXRpYmxlID0gaW5pdGlhbC52ZXJzaW9uID09PSBwYWNrYWdlSlNPTi52ZXJzaW9uO1xyXG4gICAgICAgICAgICBzdGF0ZS5mb250QXNzZXRzID0gaW5pdGlhbC5mb250QXNzZXRzID8/IFtdO1xyXG4gICAgICAgICAgICBzZXRDb25uZWN0aW9uKGluaXRpYWwudmF1bHQpO1xyXG4gICAgICAgICAgICBhcHBseVNldHRpbmdzKGluaXRpYWwuc2V0dGluZ3MpO1xyXG4gICAgICAgICAgICBpZiAoaW5pdGlhbC5kb2N1bWVudCkge1xyXG4gICAgICAgICAgICAgICAgaW5pdGlhbGl6ZURvY3VtZW50KGluaXRpYWwuZG9jdW1lbnQpO1xyXG4gICAgICAgICAgICB9XHJcbiAgICAgICAgICAgIGNvbnN0IGJhdGNoID0gYXdhaXQgcmVxdWVzdDxCYXRjaFN0YXRlIHwgdW5kZWZpbmVkPignZ2V0LWJhdGNoLXN0YXRlJyk7XHJcbiAgICAgICAgICAgIGlmIChiYXRjaD8uaXRlbXMubGVuZ3RoKSB7XHJcbiAgICAgICAgICAgICAgICBtZXJnZUJhdGNoSXRlbXMoYmF0Y2guaXRlbXMpO1xyXG4gICAgICAgICAgICAgICAgc3RhdGUuZm9udEFzc2V0cyA9IEFycmF5LmZyb20obmV3IE1hcChiYXRjaC5pdGVtcy5mbGF0TWFwKChpdGVtKSA9PiBpdGVtLmRvY3VtZW50LmZvbnRBc3NldHMgPz8gW10pLm1hcCgoZm9udCkgPT4gW2ZvbnQudXJsLCBmb250XSkpLnZhbHVlcygpKTtcclxuICAgICAgICAgICAgICAgIHdvcmtmbG93LmJhdGNoUmVhZHkoKTtcclxuICAgICAgICAgICAgICAgIGNvbnN0IGFjdGl2ZSA9IHNlbGVjdGVkRnJhbWVzKClbMF0gPz8gYmF0Y2hJdGVtc1swXTtcclxuICAgICAgICAgICAgICAgIGlmIChiYXRjaC5ydW5uaW5nKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgYWN0aXZlQmF0Y2hJZCA9IGFjdGl2ZS5pdGVtLmlkO1xyXG4gICAgICAgICAgICAgICAgICAgIE9iamVjdC5hc3NpZ24oc3RhdGUsIGFjdGl2ZS5lZGl0b3IpO1xyXG4gICAgICAgICAgICAgICAgICAgIHJlbmRlclRyZWUoKTsgcmVuZGVyRm9udE1hcCgpO1xyXG4gICAgICAgICAgICAgICAgfSBlbHNlIGF3YWl0IGFjdGl2YXRlRnJhbWUoYWN0aXZlLml0ZW0uaWQpO1xyXG4gICAgICAgICAgICAgICAgcmVuZGVyQmF0Y2goKTtcclxuICAgICAgICAgICAgICAgIGlmIChiYXRjaC5sYXN0UmVzdWx0KSBjb21wbGV0ZUJhdGNoUHJlc2VudGF0aW9uKGJhdGNoLmxhc3RSZXN1bHQpO1xyXG4gICAgICAgICAgICAgICAgaWYgKGJhdGNoLnJ1bm5pbmcpIHtcclxuICAgICAgICAgICAgICAgICAgICBiYXRjaFByb2dyZXNzID0gYmF0Y2gucnVubmluZzsgd29ya2Zsb3cuYmVnaW4oJ2ltcG9ydCcpOyBzZXRCdXN5KHRydWUpOyB3YXRjaFJlc3RvcmVkQmF0Y2goKTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgfVxyXG4gICAgICAgICAgICBpZiAoIXN0YXRlLnJ1bnRpbWVDb21wYXRpYmxlKSB7XHJcbiAgICAgICAgICAgICAgICB1cGRhdGVTdW1tYXJ5KCk7XHJcbiAgICAgICAgICAgICAgICBjb25zdCBidXR0b24gPSBlbGVtZW50PEhUTUxCdXR0b25FbGVtZW50PignI2ltcG9ydC1idXR0b24nKTtcclxuICAgICAgICAgICAgICAgIGJ1dHRvbi5jbGFzc0xpc3QuYWRkKCdpcy1lcnJvcicpO1xyXG4gICAgICAgICAgICAgICAgZWxlbWVudCgnI2ltcG9ydC1idXR0b24tbGFiZWwnKS50ZXh0Q29udGVudCA9ICfor7fph43lkK8gQ29jb3MnO1xyXG4gICAgICAgICAgICAgICAgZWxlbWVudCgnI2ltcG9ydC1idXR0b24tcGVyY2VudCcpLnRleHRDb250ZW50ID0gJ+KGuyc7XHJcbiAgICAgICAgICAgICAgICBzaG93VG9hc3QoJ+ajgOa1i+WIsOaXp+eJiOS4u+i/m+eoi+S7jeWcqOi/kOihjO+8muivt+S/neWtmOmhueebruW5tuWujOaVtOmHjeWQryBDb2NvcyBDcmVhdG9y44CCJywgdHJ1ZSk7XHJcbiAgICAgICAgICAgIH0gZWxzZSB7XHJcbiAgICAgICAgICAgICAgICAvLyBSZXBsYXkgcGVyc2lzdGVkIGluLW1lbW9yeSByZXBvcnQgaWYgY29tcGxldGlvbiBwcmVjZWRlZCBwYW5lbCByZWFkaW5lc3MuXHJcbiAgICAgICAgICAgICAgICBjb25zdCByZXZpZXcgPSBhd2FpdCByZXF1ZXN0PEltcG9ydFJldmlldyB8IG51bGw+KCdnZXQtaW1wb3J0LXJldmlldycpO1xyXG4gICAgICAgICAgICAgICAgaWYgKHJldmlldykgd29ya2Zsb3cucmVtZW1iZXJSZXZpZXcoKTtcclxuICAgICAgICAgICAgICAgIGlmIChyZXZpZXcgJiYgIXJldmlldy5jb25maXJtZWQgJiYgIWJhdGNoSXRlbXMubGVuZ3RoKSB7XHJcbiAgICAgICAgICAgICAgICAgICAgd29ya2Zsb3cuY29tcGxldGUoeyByZXZpZXcgfSk7XHJcbiAgICAgICAgICAgICAgICAgICAgaW1wb3J0UmV2aWV3UGFuZWw/Lm9wZW4ocmV2aWV3KTtcclxuICAgICAgICAgICAgICAgIH1cclxuICAgICAgICAgICAgfVxyXG4gICAgICAgIH0gY2F0Y2ggKGVycm9yKSB7XHJcbiAgICAgICAgICAgIHNob3dUb2FzdChlcnJvciBpbnN0YW5jZW9mIEVycm9yID8gZXJyb3IubWVzc2FnZSA6ICfliJ3lp4vljJblpLHotKXjgIInLCB0cnVlKTtcclxuICAgICAgICB9XHJcbiAgICB9LFxyXG4gICAgYmVmb3JlQ2xvc2UoKSB7fSxcclxuICAgIGNsb3NlKCkge1xyXG4gICAgICAgIGltcG9ydFJldmlld1BhbmVsPy5kaXNwb3NlKCk7XHJcbiAgICAgICAgaW1wb3J0UmV2aWV3UGFuZWwgPSBudWxsO1xyXG4gICAgICAgIHdvcmtmbG93ID0gbnVsbDtcclxuICAgICAgICBwZW5kaW5nSW1wb3J0UmV2aWV3ID0gbnVsbDtcclxuICAgICAgICBpZiAodG9hc3RUaW1lcikgY2xlYXJUaW1lb3V0KHRvYXN0VGltZXIpO1xyXG4gICAgICAgIGlmIChpbXBvcnRCdXR0b25SZXNldFRpbWVyKSBjbGVhclRpbWVvdXQoaW1wb3J0QnV0dG9uUmVzZXRUaW1lcik7XHJcbiAgICAgICAgaWYgKGJhdGNoUmVjb3ZlcnlUaW1lcikgY2xlYXJUaW1lb3V0KGJhdGNoUmVjb3ZlcnlUaW1lcik7XHJcbiAgICAgICAgYmF0Y2hJdGVtcyA9IFtdOyBhY3RpdmVCYXRjaElkID0gdW5kZWZpbmVkOyBiYXRjaFJlc3VsdCA9IHVuZGVmaW5lZDsgYmF0Y2hQcm9ncmVzcyA9IHVuZGVmaW5lZDtcclxuICAgICAgICBiYXRjaEltcG9ydFBlbmRpbmcgPSBmYWxzZTsgYmF0Y2hTeW5jRXJyb3IgPSB1bmRlZmluZWQ7IGJhdGNoU3luY1Rhc2sgPSBQcm9taXNlLnJlc29sdmUoKTsgcHJldmlld1JldmlzaW9uKys7XHJcbiAgICAgICAgcHJldmlld1JlYWRUYXNrID0gUHJvbWlzZS5yZXNvbHZlKCk7XHJcbiAgICAgICAgcGFuZWxIb3N0ID0gbnVsbDtcclxuICAgIH0sXHJcbn0pO1xyXG4iXX0=