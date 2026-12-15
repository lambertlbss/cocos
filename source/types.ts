import type { BatchProgress } from './batch-types';
import type { PrefabInstanceAttachment } from './prefab-instance';

export type ImportAction = 'ignore' | 'generate' | 'render' | 'transform' | 'empty';

/** 仅用于兼容旧面板热加载期间可能发来的动作值。 */
export type LegacyImportAction = ImportAction | 'svg' | 'merge';

export type NodeKind =
    | 'auto'
    | 'node'
    | 'sprite'
    | 'label'
    | 'richText'
    | 'button'
    | 'scrollView'
    | 'layout'
    | 'commonList';

export type NodeSemanticRole =
    | 'root'
    | 'panel'
    | 'list'
    | 'layout'
    | 'button'
    | 'image'
    | 'text'
    | 'view'
    | 'content'
    | 'unknown';

export type ImportPlanReason =
    | 'ignored'
    | 'empty-node'
    | 'prefab-reference'
    | 'root-structure'
    | 'manual-export'
    | 'slice-resource'
    | 'prefix-merge'
    | 'prefix-merge-slice-conflict'
    | 'prefix-merge-override-conflict'
    | 'semantic-container'
    | 'editable-text'
    | 'single-image-fold'
    | 'single-text-fold'
    | 'background-promotion'
    | 'visual-fallback'
    | 'default-generate'
    | 'user-override';

export type VisualFoldKind = 'single-image' | 'single-text' | 'background';

export interface ImportDecision {
    action: ImportAction;
    kind: NodeKind;
    nineSlice: boolean;
    /** Derived during planning only: retain this ancestor so an explicit empty child survives. */
    preserveForEmpty?: boolean;
    /** 用户是否主动修改过该节点的默认策略。 */
    explicit?: boolean;
    /** 最终写入 Cocos 的节点名；不改变 Figma 原始语义名与资源匹配。 */
    name?: string;
    /** Public List selection, stored as an allowlisted AssetDB URL. */
    commonListPrefab?: string;
}

export interface VisualFoldPlan {
    kind: VisualFoldKind;
    /** 提供 Sprite/Label 数据的 Figma 节点。 */
    sourceNodeId: string;
    /** 不再单独创建、但仍需追踪到父 Cocos 节点的源节点 ID。 */
    absorbedNodeIds: string[];
}

export interface NodeImportPlan {
    nodeId: string;
    role: NodeSemanticRole;
    reason: ImportPlanReason;
    /** 折叠后父节点实际应使用的 Cocos 类型。 */
    kind?: NodeKind;
    fold?: VisualFoldPlan;
    warning?: string;
}

export interface Rect {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface FigmaColor {
    r: number;
    g: number;
    b: number;
    a?: number;
}

export interface FigmaPaint {
    type: string;
    visible?: boolean;
    opacity?: number;
    blendMode?: string;
    color?: FigmaColor;
    imageRef?: string;
    /** Explicit crop transform; the standard centered FILL/FIT path cannot infer it. */
    imageTransform?: number[][];
    filters?: Record<string, number>;
    scaleMode?: string;
    rotation?: number;
    /** Figma PATTERN paint 的平铺源节点。 */
    sourceNodeId?: string;
    tileType?: string;
    scalingFactor?: number;
    spacing?: { x: number; y: number };
    horizontalAlignment?: string;
    verticalAlignment?: string;
    gradientHandlePositions?: Array<{ x: number; y: number }>;
    gradientStops?: Array<{ position: number; color: FigmaColor }>;
}

export interface FigmaEffect {
    type: string;
    visible?: boolean;
    radius?: number;
    spread?: number;
    offset?: { x: number; y: number };
    color?: FigmaColor;
}

export interface FigmaTextStyle {
    fontFamily?: string;
    fontPostScriptName?: string;
    fontWeight?: number;
    fontSize?: number;
    textAlignHorizontal?: string;
    textAlignVertical?: string;
    letterSpacing?: number;
    lineHeightPx?: number;
    textAutoResize?: string;
    textTruncation?: string;
    maxLines?: number;
}

export interface FigmaNode {
    id: string;
    name: string;
    type: string;
    visible: boolean;
    children: FigmaNode[];
    absoluteBoundingBox?: Rect;
    absoluteRenderBounds?: Rect;
    /** Figma 未旋转前的本地尺寸（geometry=paths）。 */
    size?: { width: number; height: number };
    relativeTransform?: number[][];
    /** 已转换为度数，方向与 Figma 属性面板一致。 */
    rotation: number;
    opacity: number;
    blendMode?: string;
    /** Preserve actual Figma mask semantics; a named group is not mask evidence. */
    isMask?: boolean;
    maskType?: string;
    componentId?: string;
    /** 组件描述 prefab= 标记或兼容的 TEXT 参数指定的项目 Prefab 名称。 */
    prefabName?: string;
    /** Exact AssetDB URL for a selected public List Prefab. */
    prefabPath?: string;
    /** Figma 实例相对其真正母组件的各轴倍率，不含导入倍率。 */
    prefabScale?: { x: number; y: number };
    prefabScaleWarning?: string;
    clipsContent: boolean;
    cornerRadius?: number;
    rectangleCornerRadii?: number[];
    arcData?: {
        startingAngle: number;
        endingAngle: number;
        innerRadius: number;
    };
    fills: FigmaPaint[];
    strokes: FigmaPaint[];
    strokeWeight: number;
    strokeAlign?: string;
    effects: FigmaEffect[];
    /** 当前节点是否在 Figma Export 面板中配置过至少一个导出项。 */
    hasExportSettings: boolean;
    characters?: string;
    style?: FigmaTextStyle;
    layoutMode?: string;
    /** Fixed gaps present in the Figma response. Missing values retain List defaults. */
    commonListSpacing?: CommonListSpacing;
    layoutWrap?: string;
    layoutPositioning?: string;
    primaryAxisAlignItems?: string;
    counterAxisAlignItems?: string;
    primaryAxisSizingMode?: string;
    counterAxisSizingMode?: string;
    itemSpacing: number;
    counterAxisSpacing: number;
    paddingLeft: number;
    paddingRight: number;
    paddingTop: number;
    paddingBottom: number;
    overflowDirection?: string;
    constraints?: {
        horizontal?: string;
        vertical?: string;
    };
}

export interface CommonListSpacing {
    primary?: number;
    x?: number;
    y?: number;
}

/** Read-only mother-component geometry retained outside an extracted Frame tree. */
export type FigmaComponentGeometry = Pick<FigmaNode,
    'id' | 'type' | 'size' | 'absoluteBoundingBox' | 'relativeTransform' | 'rotation'>;

export interface TreeNodeDto {
    id: string;
    name: string;
    type: string;
    visible: boolean;
    width: number;
    height: number;
    action: ImportAction;
    kind: NodeKind;
    commonListPrefab?: string;
    /** 智能模式是否应把该容器及其后代收口为当前节点的一张 PNG。 */
    renderSubtree?: boolean;
    patchCandidate: boolean;
    /** 已通过几何校验、可直接写入 Cocos SpriteFrame 的切片模式。 */
    sliceMode?: 'horizontal' | 'vertical' | 'nine';
    /** 智能策略的正常判定原因；与 warning（风险提示）分开。 */
    reason?: ImportPlanReason;
    /** 面板预告的视觉折叠类型。最终导入仍会按用户覆盖重新规划。 */
    fold?: VisualFoldKind;
    /** 默认计划中会被当前节点吸收的源节点 ID。 */
    absorbedNodeIds?: string[];
    warning?: string;
    children: TreeNodeDto[];
}

export interface ParsedSource {
    fileKey: string;
    nodeId?: string;
}

export interface DocumentSession {
    fileKey: string;
    fileName: string;
    sourceUrl: string;
    sourceNodeId?: string;
    roots: FigmaNode[];
    nodeById: Map<string, FigmaNode>;
    tree: TreeNodeDto[];
    fonts: string[];
    /** REST components 元数据；remote 实例必须按发布 key 定位真正母组件。 */
    components?: Record<string, { key?: string; remote?: boolean; description?: string }>;
    componentNodes?: Map<string, FigmaComponentGeometry>;
}

export interface ImportOverride {
    id: string;
    action: ImportAction;
    kind: NodeKind;
    nineSlice: boolean;
    /** true 表示用户主动修改过默认值，导入规划器不得悄悄覆盖。 */
    explicit?: boolean;
    /** 可选的 Cocos 节点名覆盖。 */
    name?: string;
    /** Selected List URL, also saved while a different import action is active. */
    commonListPrefab?: string;
}

export interface ImportSettings {
    sourceUrl: string;
    assetFolder: string;
    prefabFolder: string;
    /** 最多三个本地同名资源目录，按数组顺序优先匹配。 */
    localResourceFolders: string[];
    /** 兼容旧版本设置，始终等于 localResourceFolders[0] 或空字符串。 */
    localResourceFolder: string;
    scale: number;
    updateExisting: boolean;
    refreshAssets: boolean;
    /** 缺省为 true；关闭时忽略隐藏节点及其后代。 */
    importHiddenLayers: boolean;
    autoSave: boolean;
    fontMap: Record<string, string>;
}

export interface ImportRequest {
    overrides: ImportOverride[];
    settings: ImportSettings;
}

export interface SpriteAssetSpec {
    uuid: string;
    url: string;
    sliced: boolean;
    /** Requested slicing could not be verified; import continues as SIMPLE. */
    sliceFallback?: string;
    tiled?: boolean;
    /** Per-instance multiply color, only after a white RGB + alpha source is verified. */
    tint?: FigmaColor;
    /** Legacy payload multiplier. New imports bake tile size into PNG pixels and set this to 1. */
    tileScale?: number;
    /**
     * Figma page-space pixels rendered outside the node's geometric frame.
     * The owning Cocos node keeps its original geometry; Scene creates an
     * isolated visual helper for this expanded raster canvas.
     */
    renderFrame?: Rect;
}

export interface PrefabAssetSpec {
    name: string;
    uuid: string;
    url: string;
}

export interface SceneNodeSpec {
    figmaId: string;
    name: string;
    figmaType: string;
    action: ImportAction;
    kind: NodeKind;
    /** 普通引用使用 Figma 母组件相对倍率；Popup 前缀引用调整宽高。 */
    prefab?: PrefabAssetSpec;
    /** A selected public List uses the replaced Figma node's width and height. */
    prefabFitToFrame?: boolean;
    commonListSpacing?: CommonListSpacing;
    prefabScale?: { x: number; y: number };
    prefabScaleWarning?: string;
    frame: Rect;
    parentFrame?: Rect;
    /** 未旋转前的节点尺寸；frame 仍保存页面坐标中的轴对齐包围盒。 */
    intrinsicSize?: { width: number; height: number };
    /** 导入根不使用相对页面变换，固定放在目标画布中心。 */
    isRoot?: boolean;
    rotation: number;
    /** 当前节点叠加全部 Figma 祖先旋转后的页面旋转角。 */
    worldRotation?: number;
    opacity: number;
    visible: boolean;
    clipsContent: boolean;
    cornerRadii: [number, number, number, number];
    fills: FigmaPaint[];
    strokes: FigmaPaint[];
    strokeWeight: number;
    characters?: string;
    textStyle?: FigmaTextStyle;
    layout?: {
        mode?: string;
        sourceMode?: string;
        wrap?: string;
        primaryAlign?: string;
        counterAlign?: string;
        primarySizing?: string;
        counterSizing?: string;
        itemSpacing: number;
        counterSpacing: number;
        paddingLeft: number;
        paddingRight: number;
        paddingTop: number;
        paddingBottom: number;
    };
    overflowDirection?: string;
    constraints?: {
        horizontal?: string;
        vertical?: string;
    };
    relativeTransform?: number[][];
    sprite?: SpriteAssetSpec;
    fontUuid?: string;
    /** 这些源节点被折叠到当前节点，均映射至当前 Cocos UUID。 */
    aliasFigmaIds?: string[];
    /** 当前节点是层级收口边界，更新时需清理旧的已映射后代。 */
    flattenBoundary?: boolean;
    planReason?: ImportPlanReason;
    children: SceneNodeSpec[];
}

/**
 * Prefab 编辑模式下的增量同步上下文。Figma 原始 ID 只在进程间临时传递，
 * 持久化时会由主进程转换成不可逆哈希。
 */
export interface PrefabSceneSyncContext {
    prefabUuid: string;
    rootFileId: string;
    existingNodeFileIds: Record<string, string>;
    managedNodeFileIds: string[];
    managedComponentFileIds: string[];
    managedHelperFileIds: string[];
    /** 承载节点 fileId 或直接实例 fileId -> 关联 Prefab 实例身份。 */
    prefabInstances?: Record<string, PrefabInstanceAttachment>;
}

export interface PrefabSceneSyncCapture {
    nodeFileIds: Record<string, string>;
    managedNodeFileIds: string[];
    managedComponentFileIds: string[];
    managedHelperFileIds: string[];
    prefabInstances?: Record<string, PrefabInstanceAttachment>;
}

export interface PrefabEditingState {
    ready: boolean;
    mode: string;
    currentUuid: string;
    rootUuid?: string;
    rootFileId?: string;
    reason?: string;
}

export interface ProgressEvent {
    batch?: BatchProgress;
    phase: 'idle' | 'fetch' | 'assets' | 'scene' | 'done' | 'error' | 'cancelled';
    value: number;
    message: string;
}

export const DEFAULT_SETTINGS: ImportSettings = {
    sourceUrl: '',
    assetFolder: 'figma-importer/texture',
    prefabFolder: 'figma-importer/prefabs',
    localResourceFolders: [],
    localResourceFolder: '',
    scale: 1,
    updateExisting: true,
    refreshAssets: false,
    importHiddenLayers: true,
    autoSave: false,
    fontMap: {},
};
