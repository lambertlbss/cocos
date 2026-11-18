const COMMON_PREFAB_ROOT = 'db://assets/bundles/prefabs/common/';

/** Public List catalog supplied for this project's existing assets. */
export const COMMON_LIST_PREFABS: ReadonlyArray<Readonly<{ name: string; url: string }>> = [
    { name: 'CommonCustomList', url: `${COMMON_PREFAB_ROOT}CommonCustomList.prefab` },
    { name: 'CommonCustomListEx', url: `${COMMON_PREFAB_ROOT}CommonCustomListEx.prefab` },
    { name: 'CommonListViewGrid', url: `${COMMON_PREFAB_ROOT}CommonListViewGrid.prefab` },
    { name: 'CommonListAdapter', url: `${COMMON_PREFAB_ROOT}scrollAdapter/CommonListAdapter.prefab` },
    { name: 'CommonListAdapter2', url: `${COMMON_PREFAB_ROOT}scrollAdapter/CommonListAdapter2.prefab` },
    { name: 'PopupSelectRewardList', url: `${COMMON_PREFAB_ROOT}popup/PopupSelectRewardList.prefab` },
    { name: 'PopupItemInfoList', url: `${COMMON_PREFAB_ROOT}popup/PopupItemInfoList.prefab` },
];

export function commonListPrefabForUrl(value: unknown) {
    return COMMON_LIST_PREFABS.find((prefab) => prefab.url === value);
}
