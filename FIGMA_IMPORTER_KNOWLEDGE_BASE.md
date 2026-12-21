# Figma Importer for Cocos Creator · 技术知识库

> 文档类型：插件架构、实现约束、故障记录与维护手册  
> 适用版本：Cocos Creator 3.8.7  
> 当前插件版本：`1.0.84`
> 当前文档状态：持续维护  
> 最近审计：2026-12-21
> 维护原则：后续每次代码修改前先检查本文档，修改后必须更新“变更记录”“已知问题”和相关实现章节。

## 1. 文档目的

### 2026-12-21 · `1.0.84` 按有效文字对齐设置锚点

- 自动宽度 Label 固定垂直居中，换行 Label 与 RichText 保留 Figma 垂直对齐。文字节点按有效对齐设置锚点，从原框中心计算位置补偿。自动折叠成文字的 `txt_` 容器沿用被吸收文字的样式。

### 2026-12-17 · `1.0.83` 普通容器停止生成遮罩、绘图和滚动组件

- 取消容器的 `cc.Mask`、`cc.Graphics`、`cc.ScrollView` 和 `view/content` 自动生成。需要列表时手动选公共 List 预制体，保留引用实例内部组件。仅椭圆平铺图片在 `__FigmaTiledMask` 上配置 `Mask` 和 `Graphics`。

### 2026-12-17 · `1.0.82` 修正变体属性进入图片名

- 识别母组件名里的变体属性，使用属性值匹配和保存图片。保留画框里的实例名、插件手动命名和原有 Prefab 规则。

### 2026-12-17 · `1.0.81` 分开处理实例图片名和节点名

- 实例作为图片导入时，资源名取母组件名，缺失或为空时取画框中的实例名。场景节点名继续取画框中的实例名或插件内手动设置的名称。

### 2026-12-17 · `1.0.80` 文本统一使用 1.5 倍行高

- `Label` 和 `RichText` 使用导入后字号的 1.5 倍作为行高。解析器忽略 Figma 行高设置，场景脚本在创建或更新文字样式时统一计算。

### 2026-12-14 · `1.0.79` 手动导入空节点

- 单个节点的「导入方式」新增「空节点」。只有按节点明确选择才生效，默认分析及三种预设均不会启用。保留节点名和画框，跳过自身视觉、组件引用及全部子层，支持批量界面独立设置。

### 2026-12-14 · `1.0.78` 独立存储插件来源记录

- Frame Prefab 同步映射和需要追踪的图片来源按资源 UUID 存入项目根目录的 `figma-data`，与 `assets` 同级。旧 Meta 中的 `userData.figmaImporter` 只作迁移读取。Creator 原生图片导入配置仍由 AssetDB 保存。

### 2026-12-04 · `1.0.77` 默认图片资源目录

- 图片默认写到 `assets/figma-importer/texture`。主进程与面板复用默认设置，首次加载的输入框显示相同路径。已有项目保存的路径继续生效。

### 2026-11-26 · `1.0.76` 移除手动 ScrollView 类型

- 节点类型下拉框及 MCP 节点更新使用可手动设置的类型。旧 `scrollView` 覆盖按 `auto` 解析，保留原导入方式及节点名。Figma 明确的滚动溢出仍走原有自动映射。

### 2026-11-18 · `1.0.75` 默认展开更多设置

- 面板初次加载后，导入确认步骤默认显示「更多设置」中的配置。仍可通过标题手动收起和展开。

### 2026-11-18 · `1.0.74` 公共 List 间距随关联实例保存

- 已明确设置的间距写入 Creator 原生 Prefab 实例属性覆盖，以模板组件的本地 fileId 定位。Adapter 在所属组件上记录 Manager 的嵌套字段。缺值时移除对应间距覆盖，让实例从模板继承默认值。
- 保存复核同时检查自定义列表的单值间距及 Adapter 两个 Manager 的间距。

### 2026-11-18 · `1.0.73` 公共 List 继承 Figma 间距

- 公共 List 使用被替换节点自身明确的自动布局固定间距，按原值写入关联实例。普通横/纵布局支持 `itemSpacing`，含换行间距。GRID 使用独立列间距和行间距。`0` 与字段缺失分开，自动分布不作为固定间距。
- 按清单精确识别 7 种模板的实际组件字段。Adapter 主轴写 ViewManager，只有独立交叉轴间距才写 LayoutManager；Grid 横纵分开。缺值时新实例沿用默认，复用实例从源 Prefab 读取对应默认值。只修改关联实例。

### 2026-11-18 · `1.0.72` 导入方式决定节点类型

- 导入方式决定下方可用类型。只有「生成」能启用已选的公共 List。切到「PNG 整层」后使用 Sprite / Button，按原 Figma 节点导出图片。公共 List 选择可保存，切回「生成」时恢复。
- 提交节点名时原位更新属性面板控件，避免从名称输入框点向下拉框时替换该控件。收到重复的空闲状态时保留已显示的节点属性。

### 2026-11-18 · `1.0.71` 公共 List 的导入方式文案

- 已选择公共 List 的节点使用通用「生成」文案，并保留「忽略」选项。公共 List 的类型和具体资源在「节点类型」及二级下拉框中展示。

### 2026-11-18 · `1.0.70` 公共 List 实例原位替换

- 公共 List 的原生 Prefab 实例直接挂到被替换节点原有的父节点，名称取该节点的导入名。继续按原框体适配宽高、保留源资产关联并跳过原图层和图片；普通组件标记引用沿用原规则。
- 宿主来源记录以原生 `PrefabInstance.fileId` 识别直接实例；模板节点与组件 fileId 保持原值。保存审计核对原生实例链接。更新导入时可替换旧版外层、复用同源实例、切换资源或恢复 Figma 节点。

### 2026-11-18 · `1.0.69` 公共 List 预制体替换

- 节点类型「公共 List 预制体」提供二级下拉框，目录取自用户的 `common_list.json`，包含 7 条名称和精确 AssetDB 路径。选定后策略按 Figma 文件和节点 ID 保存；选项能在单界面及批量界面使用。
- 导入前将选中的源节点投影为已有 Prefab 引用，优先于本节点的 PNG、切片和组件文本/描述标记。原始图层和后代不参与资源准备或场景生成；自动合并的祖先保留结构以容纳替换。明确选择忽略或整层导入的祖先继续决定其子树是否参与导入。
- 精确路径关联项目原 Prefab 的 UUID，预检确认路径、类型、Meta 和依赖关系。场景中按替换节点的 Figma 未旋转尺寸乘导入倍率设置实例根的 UITransform，保留源 Prefab 内容、Scale 和链接。普通组件参数引用仍只通过 Scale 适配，Popup 前缀尺寸规则保持。

### 2026-11-16 · `1.0.68` 组件描述标记 Prefab 引用

- 主组件 Description 独立行 `prefab=CommonItemIcon` 可声明项目已有 Prefab，兼容 `prefab:CommonItemIcon`，无需隐藏文字节点或把 TEXT 属性绑定到图层。新入口最终仍归一到 `FigmaNode.prefabName`，共用原有资源预检、规划边界和原生关联实例流程。
- parser 保留完整文件及 nodes 响应中的 components/componentSets 描述，并按精确 ID 解析。INSTANCE 只查 componentId 对应的组件元数据；COMPONENT 支持自身 description 或同 ID 元数据；直接 COMPONENT_SET 支持自身/同 ID 的组件集描述，不按父组件集向变体或实例继承，也不按名称猜测。
- 旧有效 prefab TEXT 参数（包括定义默认值）的优先级保持；显式空值禁用引用且不回退描述。描述中的多个不同值拒绝解析；普通说明行、FRAME/TEXT 图层描述不触发。不为标记额外请求远端未发布描述。
- 迁移：先填写组件描述，再删除未使用的 prefab TEXT 属性，解除该未绑定属性导致的 Figma Invalid assets；仅清空旧属性会阻止描述回退。跨文件库需发布、使用方文件接收更新，然后重新读取；批量列表旧条目需移除重加，不沿用已读取快照。
- Popup 前缀根宽高、普通实例/母组件各轴 Scale、原 UUID 关联和不透明内部子树均沿用既有行为。此入口不负责把 Figma 主组件内部变化同步到 Cocos 源 Prefab。
- 验证状态：本轮完整 `npm test` 693/693，含类型、构建与 Cocos/MCP 分发检查；已通过 `deploy:local` 同步 AJ 工程，`-VerifyOnly` 核对 66 个运行文件 SHA-256 一致。未宣称真实 Figma 库发布、目标文件接收更新或业务工程导入已通过。更新扩展后提醒完整重启 Creator，不自动操作用户编辑器。

### 2026-11-13 · `1.0.67` Button ZoomScale 1.15 与 Figma 母组件倍率

- 生成或设置的 Button 使用 `SCALE` 过渡、`zoomScale=1.15`，`duration=0.1` 保持。原有祖先 Button 互斥规则继续适用；引用 Prefab 内部 Button 不扫描或改写。
- 普通带有效 prefab TEXT 参数的 INSTANCE，按 Figma 实例未旋转 size / 真正 main component 的未旋转 size 计算 X/Y 各轴倍率，允许两轴不同。实例 Scale XY = 引擎 Prefab authored Scale XY × 对应 Figma 倍率 × 全局 importScale；Z 及源镜像符号保留，根 UITransform 宽高不改写。主组件定义自身按 `1×1`。
- 用户再次强调：引擎中普通引用组件的比例大小调整必须写 Scale，禁止用修改被引用实例的宽高代替缩放；该约束已记录到 `AGENTS.md`。Popup 前缀继续按此前专门要求做宽高适配。
- 母组件可以在当前文件内取得；远程组件通过 component key 查询 `getComponent` 元数据，再按 `meta.file_key/node_id` 读取真正定义。缺失、无权限、零尺寸或源 Scale 无法读取时提示并保持当前 Scale，不猜引擎比例，不以 frame/AABB 或引擎根宽高回退为绝对尺寸 fit。
- Figma 倍率只存每个 SceneNodeSpec 的独立字段，不修改按名称/UUID 共用的 PrefabAssetSpec。全局 importScale 单独进入最终 Scale 计算，不混入 Figma ratio 数据；源 asset.data 的 UI/Scale 只读并立即复制数值，首次和复用每次从源 Scale 重算，缓存仅限单次导入，不累乘实例上次结果。
- Popup 前缀引用仍优先按 Figma 未旋转宽高 × importScale 覆盖实例根宽高，不再额外按母组件 ratio 缩放。仅处理本次实际参数引用；失败提示经 main 回传 review 和 batch。
- 新增独立 Creator 3.8.7 `_lscale` 保存/重开探针，验证 loadAny 源数据隔离及源 Prefab/Meta 前后哈希保持。探针旧 fit 函数只用于生成测试 Scale Vec3，不证明新 REST 母组件解析和各轴倍率已真机端到端验证；见 `docs/evidence/prefab-scale-creator387.md`。
- 验证与部署：完整 `npm test` 683/683，Cocos/MCP 类型、构建与分发门禁通过；已同步用户指定扩展目录，66 个运行文件 SHA-256 一致。覆盖 Button 首次/重导入 1.15、母组件跨文件元数据、本地上下文、同源独立倍率、重复导入不累乘、各轴倍率与告警回传；更新后完整重启 Creator，重新读取设计再导入。

### 2026-11-13 · `1.0.66` 更正 Popup 参数值前缀的尺寸条件

- 用户更正尺寸条件：`prefab` TEXT 参数值经过空白清理、NFKC 和大小写归一后，以 `popup` 开头的实际引用均按 Figma 未旋转宽高 × 导入倍率调整实例根 UITransform，包含 Popup、PopupCell、PopupWhatever。参数值采用与现有名称匹配一致的规范化，不使用 Figma 节点显示名或脚本继承识别。
- 仅作用于本次导入中带有效参数、完成预检并实际引用的节点；本版当时其他普通引用保持原尺寸，现已由 1.0.67 增加 Figma 母组件各轴倍率。无参数节点及源 Prefab 资源不改写；源关联、定位节点身份和内部业务组件沿用既有保护。
- 本次变更修正参数前缀判断及其自动回归。2026-11-12 的 Creator 3.8.7 探针只证明原生实例尺寸覆盖、保存与重开的机制，本次未重新运行真机探针；证据范围见 `docs/evidence/prefab-reference-creator387.md`。
- 验证：完整 `npm test` 651/651，Cocos/MCP 类型、构建及分发检查通过；场景回归覆盖 Popup 前缀首次创建、重复导入宽高更新、锚点/缩放/内部组件保留，其他引用及无参数实例不改尺寸；解析/规划说明与实际写入共用同一判定函数。

### 2026-11-12 · `1.0.65` Figma prefab TEXT 属性引用现有 Prefab

- 已读取用户示例 `CommonItemIcon` 实例，确认当前组件属性为 `prefab#2003:2: { type: TEXT, value: CommonItemIcon }`。parser 只读取当前节点的 TEXT 属性，兼容 Figma ID 后缀；INSTANCE 使用实际值（空值禁用），COMPONENT/COMPONENT_SET 支持自身默认值。多个同名参数冲突时明确拒绝。
- `prefabName` 是终结边界，除 ignore 外优先于切图、自动类型及切片。规划器/面板保留引用说明和受抑制子树；自动祖先合并、背景折叠、蒙版及本地同名父图不能吞掉引用。显式祖先终结策略仍作用于整棵子树。
- `prefab-resources.ts` 在任何资源写入前递归索引 assets 下的 .prefab，按规范化名称唯一匹配并核对 AssetDB 类型、导入状态、URL 和 Meta UUID。缺失、同名歧义、身份未就绪均报错；按实际嵌套 PrefabInfo.asset 校验循环，不把脚本中保留的 Prefab 引用误认为立即嵌套。单项和批量统一预检，整批目标禁止互相引用，来源绑定及 pending UUID 同样纳入自引用保护。
- SceneSpec 仅带外部几何及验证后的 Prefab 引用，不带原始绘制、字体、自动布局或子节点。使用稳定外层定位节点保存 Figma 身份，内部原生实例作为不透明边界。schema1 来源记录增加可选 prefabInstances（carrier fileId → asset UUID/instance fileId）；未知实例不按名字认领，重复引用不接管模板组件，切换/移除仅处理精确归属实例。
- 尺寸条件已按用户 2026-11-13 的更正更新为 Popup 参数值前缀，详见 1.0.66 条目：命中时按 Figma 未旋转宽高×导入倍率调整实例根 UITransform，保留锚点、缩放及内部适配；本版当时其他普通引用保留原尺寸，现按 1.0.67 的 Figma 母组件各轴倍率规则处理。仅处理实际参数引用，源 Prefab 不写入。
- 保存审计区分外层身份与嵌套来源身份；review 节点/组件 ID 用 instance 路径命名空间，单独审计 Prefab 链接。内部资源仍参加引用保护且一律不属于插件可清空组件。
- 验证：完整 `npm test` 649/649，包含 Cocos/MCP 类型、清理构建和分发门禁；真实 Creator 3.8.7 原生创建、宽高/位置覆盖、保存与重开以及定位节点父级路径均通过，源模板保持。实际稀疏序列化已作为夹具验证链接审计。用户业务项目未改写，业务脚本/最终视觉不以最小原生探针代替验收。

### 2026-10-26 · `1.0.64` 本地引用、字体持久化与隐藏图层策略

- 用户反馈指定目录有同名资源却另建：有效 Figma 切片此前在 `processRemote` 跳过本地查找，Tiled 也只查专用来源变体。恢复指定目录项目内 SpriteFrame 原 UUID 直引，保留本地像素/边距；Figma 切片原边界用于未命中本地、需要生成的新资源。普通目录、格式、根文件优先顺序不变。
- 字体丢失根因：已保存 URL 暂未出现在字体列表时，真实 select.value 变为空，旧 readSettings 再删除整批 family 映射。现在补保留引用的选项、逐 family 保存，不因切 Frame/换设计/索引暂缺清空；无键保留自动匹配，显式空字符串代表不映射并持久化。
- `ImportSettings.importHiddenLayers` 默认 true，面板更多设置/MCP 设置均支持。false 时 `hiddenLayerIds` 按 visible=false 及隐藏祖先筛出整子树，资源准备前统一 ignore，SceneSpec/面板有效动作/批量统计一致；不将 opacity=0 当隐藏。
- Section/Group 的隐藏祖先状态传给拆出的 Frame 根但不改源对象；关闭时批量跳过隐藏根，全部隐藏时不给空 Prefab，面板提供重新允许隐藏导入的入口。已有整个 Prefab 文件不自动删除，内部受管节点清理沿用原有保护。

### 2026-10-26 · `1.0.63` 允许输出与本地搜索目录重叠

- 用户选定的资源输出目录是本次写入目标，不能仅因它也作为本地搜索目录、或位于更大搜索目录内就禁止写入。删除 1.0.61 新增的切片目录重叠拦截；不需要修改用户设置或迁移资源。
- 有效 Figma 切片仍只使用 `AssetWriter.buildUrl` 生成的输出 URL，不把本地匹配路径作为写入目标。PNG/JPG 格式选择、原图恢复均在输出路径内，输出范围外素材只读，原有 UUID 校验保留。
- 普通及无有效切片资源的本地同名优先规则不变；三/九宫仍使用 Figma 原边界直接缩中心。升级后完整重启 Creator，重新导入失败项即可。

### 2026-10-26 · `1.0.62` 界面列表同步顺序与错误恢复

- 移除当前 Frame 原先先异步激活下一项，再排队同步列表。两者等同一个旧同步/预览结束后，可同时进入主进程；激活持有 `activeController` 时，同步被正常互斥拒绝。
- 面板把这一次异常保留在 `batchSyncError`，后续激活、读取、导入在发出新请求前反复抛出旧错误，等待不会恢复。现在先排队同步最新列表再激活，并在这些入口等待已有同步/预览结束后，对旧失败重新保存最新列表一次；确认成功才继续。
- 不清空仍在执行的主进程锁，不忽略同步失败；重试失败仍阻止后续导入。Figma 切片、资源、Prefab 保存和批次执行逻辑保持。

### 2026-10-26 · `1.0.61` Figma 三/九宫定义最高优先

- 用户明确：Figma 已设置三/九宫时按 Figma 定义处理。当前数据来源是 `analyzeSliceGrid` 对 3/9 个可见直接子层的连续几何分析，没有新增或虚构 Figma 原生切片字段；无效几何不强行启用。
- 有效切片统一规范化为切片资源，优先于旧 `nineSlice:false`、Export/前缀自动策略；主进程与面板共享归一规则，面板标明来源并禁止取消切片。显式忽略整个节点/祖先继续生效，不改用户明确的祖先整层边界。
- 按 Figma 原边距乘倍率取整，固定端帽保持，拉伸区域直接采样到约两逻辑像素。移除 1.0.60 自动扩边及重复像素前提；中心渐变/图案/Alpha 变化不取消定义，不能承诺还原原尺寸后像素完全一致。
- 有效切片先于同名本地/输出旧边距，使用完整原图缓存或 Figma 导出重新生成输出图，不修改指定素材库。单界面同名组以首个有效切片为唯一来源；其他节点共用，定义冲突说明选择原因。普通及无有效几何资源保留旧复用规则。
- 升级后完整重启 Creator 并重新导入即可应用有效切片，无需为重算边距额外强制刷新；强制刷新仍会重新下载原图。跨界面导入可共用完整原图缓存，但各项重新应用本项定义；真实 Creator 最终渲染待升级验收。

### 2026-10-26 · `1.0.60` 九宫边缘过渡与中心最小化

- `compactSlicePng` 原本要求原始切片中心带的完整行/列完全重复；分界内侧少量过渡会导致整个方向跳过。现将每侧不超过 `max(1, round(2 × scale))` 个物理像素的短过渡完整保留在固定边缘，并同步扩大输出 SpriteFrame 的切片边距。
- 剩余中心必须包含原中心样本，且完整行/列严格 RGBA 相同才可缩小；不引入颜色容差。两轴独立检查，图案、渐变、透明度、画布、旋转及大小保护继续生效。
- 完整源图与原始边距单独保留；写入失败或小图边距无法确认时，用原图及原边距恢复。下载缓存、节点几何、资源复用顺序与批量流程不变。
- 两张实际资源只读试算均为 124×58→36×43，按新边距还原原尺寸后 RGBA 差异为零；原 PNG、Meta、Prefab 哈希不变。升级后重启 Creator，开启“强制刷新资源”重新导入才会更新已有输出图片；显式本地目录继续优先复用。

### 2026-10-23 · `1.0.59` Section / Frame 批量导入

- Section / Group 收集外层 Frame，遇 Frame 停止，不进入组件/实例内部，包含隐藏 Frame。每项建立独立 DocumentSession、节点索引、字体集合和根计划；来源仍以 Frame 的 fileKey + nodeId 哈希绑定，两种入口等价。每批最多 100 项，追加去重，不覆盖已有编辑状态；文件/其他节点保留单项路径。
- 四步面板增加来源清单、显式 Frame 标签、逐界面完整节点编辑状态和整批共享设置。字体来自勾选项联合集合；结果支持逐项检查、重试失败和继续未完成。
- 主进程持有完整批次锁和配置快照，串行复用 performImport / Prefab-first；所有目标名称和已有 Prefab 来源在首次写入前预检。同名图片沿用当前规则。MCP 保持单项 allowlist；批次与面板单次、MCP、预览、清理、Round-trip 互斥。
- 停止只阻止后续项，当前项继续保存验证；普通失败按策略处理。保存已发送后的异常、快照回滚失败、场景仍脏或无法查询时标记 requiresAttention 并强制暂停。preserveResults 使重试保留原成功结果与报告编号，面板重开可恢复当前插件会话。
- 检查服务按编号保留最近 32 份记录，来源文档、资源记录和预览缓存隔离。历史报告深复制并明确只读，服务端拒绝清理；最新报告继续原安全校验，不改 Scene 会话生命周期。进度和摘要只携带 reviewId，避免重复广播缩略图。
- 验证见第 16 节本次记录；真实 Creator 3.8.7 / Figma 项目外观验收不以模拟测试代替。需完整重启 Creator。

### 2026-10-19 · `1.0.58` 恢复同名资源提前合组

- 用户明确项目约定：同一界面的同名资源必定代表同一资源，无需验证来源/内容是否一致。普通整层 PNG 与 IMAGE 按规范化目标资源名提前合组；同名只导出、下载、裁切和写入第一份，渐变也在生成前查本批共用结果。普通路径改用 `AssetWriter.write`，不调用 `resolve`/`existingForSource`，避免全项目 Meta 索引、来源哈希、内容比较及变体分叉。
- 指定本地目录仍按既有目录/扩展名/根目录优先顺序匹配；其次在非刷新导入中按名称引用输出目录已有 SpriteFrame。新建结果以导入会话内名称 Map 共享，整层 PNG 与普通 IMAGE 跨阶段共用。原有资源保留 UUID 和九宫参数；普通资源不再优先使用 1.0.57 的历史变体绑定，不自动删除旧变体或来源 Meta。刷新输出资源仍只处理一份同名图片，本地目录优先级不变。
- 原节点几何、显隐与实例透明度独立；同名 IMAGE 包装节点逐实例计算叶层透明度，避免把第一份实例透明度传给其他节点。蒙版改色的白底安全核验、九宫自身有效性与最小化检查、Tiled 专用尺寸/来源规则、资源就绪/UUID 检查保留，不属于同名相同性比较。
- 回归覆盖同名整层只请求首节点、普通 IMAGE 一次下载/写入、强制刷新合组、显隐与不同实例透明度、跨 PNG/IMAGE 共用、本地/输出资源优先、跳过旧来源变体查询。完整 `npm test` 通过 476/476，Cocos/MCP 构建及分发检查通过；Creator 3.8.7 实际显示仍待验收。10/16 手势拉伸继续按用户决定搁置。

### 2026-10-16 · `1.0.57` 资源复用、前缀合并与实例改色

- 用户确认的资源优先级：先按原目录、扩展名、根目录优先顺序匹配指定目录中的已有同名资源；没有指定目录命中时，普通重复导入保留已核实的历史来源绑定，新界面无绑定则读取输出目录的导入前同名索引。命中复用原 UUID/九宫参数，不因 Figma 同批节点具有不同 imageRef、裁切或尺寸而取消名称映射；多个已有候选仍遵循既有选择顺序，显式刷新保留原设置。输出索引在任何写入前建立，本批新建的资源不冒充导入前已有资源，防止新建同名异图误合组。
- 实证根因：需要新导入的节点曾按输出文件名提前合组，未比较来源/像素；隐藏 IMAGE 与显示整层 PNG 使用不同像素策略；资源就绪/子资源索引缺失曾被视为不存在；普通写入缺少持久来源身份与跨任务去重。只有未命中已有名称映射时，才由 `AssetWriter.resolve` 结合哈希来源、实际内容及 SpriteFrame 配置决策，`existingForSource` 验证历史映射。源映射存于 Meta 插件命名空间，新资源相同内容/配置可共享，异图/异配置分叉，失败日志供中断重试恢复。
- `image-fill.ts` 对无自定义裁切矩阵的普通 IMAGE 统一中心 FILL/FIT，使用预乘 Alpha 重采样和透明留白，不随显隐改变像素语义，不烘焙 node.opacity。解析保留 `imageTransform`，复杂填充不冒充普通图。缓存保留原始字节，输出采用单独版本的源标识。pngjs 连同新模块打入 dist，用户运行不依赖 node_modules。
- `icon_` / `img_` 非根节点不再仅依赖杂乱子树启发或单图折叠。规划器、资源收集、SceneSpec 与面板共享默认整层边界；自身九宫优先，内层独立九宫/用户覆盖冲突显式保留，终端子树不重复导出。祖先同名资源提升不得吞掉独立九宫或蒙版；transform 更新边界不准备无消费者的子资源。
- `mask-tint.ts` 使用解析后的真实 Alpha 蒙版证据，严格限制为一个蒙版加一个同框纯色矩形。白底逐像素核验针对最终引用资产，不能拿工程外同名图片替代核验。仅对可证明白 RGB + Alpha 的底图使用实例 Sprite Color；覆盖色 Alpha、填充不透明度、覆盖节点不透明度乘一次，父节点仍由 UIOpacity 处理。重新导入移除 tint 时显式恢复白色；不修改共享 SpriteFrame/贴图，不新增材质。复杂/彩色/来源不明时记录原因并完整合成。
- 九宫的重复带 RGBA 检查原本已经存在；本轮确定修复的是 `compactSlicePng` 无法验证画布/倍率/边距却仍继续写旧边距的路径。现在完整 PNG + 清空边距 + SIMPLE 回退。固定端帽与跨边界图案、错误画布及恢复均有回归。原蓝色胶囊截图根因尚未证实，缺少可读取截图、原始透明 PNG、Figma 节点与 Cocos Meta，不能将单元测试视为宿主视觉验收。
- 报告在原资源/节点对比之外增加结构化 decisions，解释复用、新建、更新、合并、改色、回退。边界、像素算法、并发及失败重试有自动回归；Creator 3.8.7 中的真实渲染与实际中断重启仍待验收。第 1 条手势拉伸已按用户决定搁置，不计为已修复，不等待补素材，仅在用户重新提出时继续。
- 最终验证：构建、Cocos/MCP 分发门禁和最终全量 474/474 项测试通过。新增已有资源优先、导入前输出快照与二次导入历史映射保持回归；真实资源写入模拟连续两次边距保存失败，返回完整 PNG、仅一个资源、UUID 稳定且无 pending 残留。测试前按锁文件校验从本机缓存补齐缺失依赖，并在确认与 Git HEAD/既有清单逐字节一致后将冻结素材恢复 LF；未改变协议或预期哈希。

### 2026-09-20 · 新图片透明度与 JPG 引用

- `raster-format.ts` 使用 pngjs 解码逐像素判断 Alpha，兼容 RGBA、RGB/tRNS、调色板、低位灰度与 16 位 Alpha；不得只凭“带 Alpha 通道”判断透明度，也不得先将 16 位 Alpha 四舍五入到 8 位。完全不透明的新 PNG 通过 Creator 的 Electron `nativeImage.toJPEG(95)` 编码为 JPG，有任意透明像素保留原 PNG。
- `AssetWriter.write()` 在实际写资产前确定格式、路径与已有状态，再调用资源检查记录器。已有 PNG 保留格式；JPG 刷新在原路径覆盖并保留 UUID。同一次九宫写入/完整原图恢复共享最终路径，避免九宫失败回退生成另一份 PNG，或将 PNG 字节写进 JPG。pngjs 打包到分发产物，Electron 延迟加载，不要求用户安装 node_modules。
- `LocalResourceLibrary` 同名匹配扩展为 PNG/JPG/JPEG；仍按 Figma 原始名，不使用插件改名。显式图片后缀优先，无后缀按 PNG → JPG → JPEG；目录优先级及同格式的根目录优先/稳定排序不变。项目内匹配仍直接引用原 UUID，跳过转换、九宫处理、下载与覆盖，强制刷新不改变该优先级。项目外 JPG 复制时保留真实格式，不伪装 PNG。
- 普通输出、九宫、Tiled 与渐变重复导入会查找已有 JPG/JPEG，不因原请求为 PNG 重复生成资源；Tiled 沿用原有专用 Meta 规则。下载缓存仍保存原始内容，实际输出路径以 SpriteAssetSpec.url 为准。原图直取的 WebP/GIF/BMP 本次不转码。
- 已知限制：JPG 质量 95 仍有损，细线/九宫接缝需在 Creator 实际视觉验收；不能将磁盘压缩理解为纹理内存下降。超过 1600 万像素、损坏 PNG 或编码失败时警告并安全保留 PNG。已有 PNG 不迁移、不删除；没有批量改写项目资源或 Prefab。回归覆盖透明度、格式选择、重复引用、强刷保留 UUID、九宫恢复路径与检查报告真实路径；真实 Creator 视觉验收待执行。

### 2026-09-12 · V2 导入结果检查

- 基于 `v2-MCP` 开发，保留该分支既有 MCP、Mask、字号/行高和切片规则。完成导入后面板自动打开结果检查；MCP 导入也生成报告并通知已打开的面板，MCP 简要结果增加 `reviewAvailable`。
- `ImportReviewRecorder` 在资源写入前记录文件是否已存在及覆盖前缩略图，按最终资产 URL 合并资源行、按真实 Scene 引用列出消费者。“下载”“缓存命中”不能直接判定为新文件；覆盖已有/本地复用资源不允许删除。
- Scene 在构建前捕获节点快照，构建与保存后捕获结果，按 Prefab fileId（普通场景为 UUID）对齐；报告显示新增、删除、名称、父级、顺序、显隐、几何和主要组件属性变化，并标识插件受管组件。Figma 原树与最终映射作为另一视图保留。
- 面板勾选只存于本地待确认集合。主进程收到“确定修改”后校验报告编号、允许删除集合、文件/Meta 哈希、编辑目标、目标节点树与其他引用；Scene 只清空受管 Sprite.spriteFrame，保留节点、组件、尺寸和 Tiled/Sliced 属性。通过 AssetDB 删除图片及其 Meta；不得直接递归删除目录。
- 删除前保存原图片、Meta、目标文件与 manifest 到项目 `temp/figma-importer/review-backups/<id>`。目标保存失败则尝试恢复引用并保留文件；个别文件删除失败则保留文件、显示明确提示。确认过程中核查已保存目标的 UUID 引用，排除 AssetDB 依赖索引更新延迟造成的误判。
- 已知限制：报告只保留当前插件会话最新一次结果；新场景须先保存为资源再重新导入以启用删除。覆盖前预览有 24 MB 总预算及单图 16 MB 读取上限，实际图片预览上限 32 MB；Figma 来源按需读取当前版本，复杂隐藏节点预览可能透明。组件对比不是任意用户脚本的完整字段审计。项目临时目录被清理后备份不再保留。Creator 3.8.7 真机 AssetDB 删除与保存链路仍需实际验收。

### 2026-09-10 当前修正规则

- 导入框体精度：所有插件主动写入的 `UITransform` 宽、高在倍率及布局计算后统一四舍五入保留两位小数，覆盖普通/根节点、Sprite、三/九宫、平铺/超边界辅助节点、ScrollView 的 view/content 和布局拉伸尺寸。仅在尺寸写入端取整，不提前舍入 Figma 原始数据，也不主动舍入节点坐标/旋转/缩放。NONE/RESIZE_HEIGHT 文本及其他运行时组件后续自动计算的尺寸不锁定，可能再次产生多位小数。

- 水平对齐始终读取 Figma 的 `textAlignHorizontal`（LEFT/CENTER/RIGHT，缺失及不支持的 JUSTIFIED 暂退回 LEFT）。普通 Label 的 Cocos `Overflow.NONE` 模式竖直统一 CENTER；自动换行 `RESIZE_HEIGHT` 模式竖直按 Figma `textAlignVertical`（TOP/CENTER/BOTTOM，缺失为 TOP）。按溢出模式判断，不按字符串是否有换行判断，空文本同样适用。RichText 没有 Label 的 Overflow 枚举，保留既有自动排版和 Figma 竖直对齐。`1.0.84` 起节点按最终对齐设置锚点并补偿坐标，最终文字尺寸仍由引擎计算。

- 三/九宫 Sprite 使用 `SLICED`：重写已有带切片边界的资源时，即使未传入新边界也保留 `sliced` 标记；Scene 加载 SpriteFrame 后用实际 inset 边界兜底识别。`TILED` 优先，明确 `sliceFallback` 的失败资源仍按 SIMPLE 导入并提示，不能伪装切片成功。
- 自动按钮遵循祖先互斥：任意祖先已有 `cc.Button` 时，后代不再自动添加 Button；增量导入通过原有组件清理/所有权保护流程移除旧的受管嵌套 Button。祖先取消按钮后，后代可恢复自动按钮。兄弟按钮不互相抑制。
- 自 `1.0.80` 起，Label 和 RichText 的行高按最终字号 × 1.5 计算，覆盖早期按 Figma 像素行高导入的规则。字号最多保留两位小数，字号和行高均不乘导入倍率。
- 已知限制：真实切片边界写入失败仍会降级；上述修改已补自动化回归，实际九宫拉伸、按钮点击传播和字体视觉需在 Creator 3.8.7 验收。

本文档是本插件的长期知识库，不是普通使用说明。它记录：

- 插件的边界、运行环境和 Cocos Creator 约束；
- 从 Figma 链接读取到 Cocos 节点/预制体生成的完整链路；
- 资源、字体、缓存、Token 和配置的生命周期；
- 节点策略与 Cocos 组件映射规则；
- 已修复问题、当前已知限制和回归风险；
- 测试、构建、发布及后续对话的变更记录。

### 1.1 后续对话的强制维护流程

每次后续修改都按以下顺序执行：

1. 读取本文档的“当前实现摘要”“已知问题”和“变更记录”。
2. 检查修改是否违反本文档中的安全、资源路径、预制体生命周期和 Cocos 3.8.7 约束。
3. 修改代码及测试。
4. 执行 `npm test`，必要时在实际 Cocos 项目中验证。
5. 更新本文档中的版本、实现章节、测试状态、已知问题和变更记录。
6. 验证通过后执行 `npm run deploy:local`，同步到用户指定的 `D:\projectAJ\client\trunk\extensions\figma-importer-cocos`；随后以 `npm run deploy:local -- -VerifyOnly` 核对内容。这是用户 2026-11-12 明确的持续授权，后续同路径更新不重复询问。
7. 在提交说明中引用本文档对应的变更条目。

如果实现和本文档冲突，以代码和可复现测试为事实来源；修复代码后必须同步修正文档，不允许长期保留矛盾描述。

部署目录仅保留 `package.json`、`dist/`、`static/`、`i18n/`、`mcp-dist/`、`LICENSE`、`THIRD-PARTY-NOTICES.txt`。部署清单去掉 scripts/devDependencies；开发源码、测试、文档、脚本、node_modules 和锁文件不部署。旧版本备份置于仓库忽略目录 `node_modules/.local-deploy/`，任何清理严格限制在上述精确插件路径，拒绝链接目录和 Git 工作副本；不动项目 assets、配置或其他扩展，不自动关闭/重启正在运行的 Creator。部署完成后提醒完整重启 Creator。

### 1.2 Git 引用路径与 SourceTree 兼容约束

**维护要求（2026-09-09）：后续开发必须保持 SourceTree 能正确读取本地及远程分支；Git 命令行正常不等于 SourceTree 正常。**

- 手动创建的目录、临时文件及 Git 引用使用短名称、浅层级；完整绝对路径以不超过 240 个字符为保守预算（不是工具兼容性保证），不要叠加多层完整哈希、时间戳和 UUID。计算长度时包括仓库根路径与 Git 公共目录；worktree 应用 `git rev-parse --path-format=absolute --git-common-dir` 定位实际引用目录。
- 已复现案例：Windows SourceTree 3.4.32 自带 LibGit2Sharp 遍历 `refs/codex/turn-diffs/checkpoints/…` 时，262 字符的路径使引用枚举提前结束，表现为历史图有分支标签、左侧分支列表却为空；同一份引用放到短路径后正常。对照仓库 PSD_Figma 的检查点路径为 257 字符，当时正常，但余量不足，不能作为安全标准。
- Codex 自动生成的检查点路径不由插件业务代码控制；本约定不能保证应用自动遵守短路径预算。不得擅自截断、重命名或删除检查点引用，也不得宣称改了本文档就永久解决。优先为新工作副本选择短根目录；迁移现有仓库需另行确认，并更新相关工具的绝对路径。
- 出现分支列表异常或发现超长引用时，先停止并发 Git 写入，备份实际 Git 公共目录中的 `refs` 和已有的 `packed-refs` 到引用目录之外。记录 `git for-each-ref --format="%(refname) %(objectname)"`、`git rev-parse HEAD` 和 `git status --porcelain` 的结果，然后在目标仓库执行：

```powershell
git -c core.longpaths=true pack-refs --all
```

- 这是保留引用名及目标对象的存储整理，不是删除检查点、合并分支或推送。不要手工编辑 `packed-refs`，也不要用删除 `.git/refs/codex`、`reset --hard` 或强制推送替代。执行前确认目标仓库与备份，命令失败立即停止。
- 整理后逐项核对全部引用名/对象 ID、HEAD 和工作区状态不变，再重新打开 SourceTree 仓库标签页，确认本地及远程分支均可列出；不能只以 `git branch` 成功验收。必要时使用当前安装的 LibGit2Sharp 作只读枚举复测。
- `core.longpaths=true` 仅用于上述 Git 命令，不能证明 SourceTree 内置库已兼容长路径。后续自动生成超长检查点仍可能复发；开发交接时检查路径风险及分支可读性，发现复发按上述流程处理。本次未安装自动清理、定时任务或 Git hook。

## 2. 项目定位与边界

### 2.1 目标

将 Figma 文件或带 `node-id` 的 Frame 链接转换为 Cocos Creator 3.8.7 可使用的 UI 节点、SpriteFrame、字体引用和 Prefab 资源，同时尽可能保留 Figma 的层级、尺寸、布局和视觉效果。

### 2.2 非目标

- 不尝试把任意 Figma 矢量路径转换成 Cocos `cc.Graphics` 路径；矢量视觉节点统一优先走 Figma PNG + Cocos `Sprite`。
- 不把 Token、Figma file key、node id 或解密结果写入项目资源、日志、导出的节点数据或普通缓存文件。
- 不依据 Cocos 当前选中的节点导入。普通文件导入固定从 Canvas 根节点开始；Frame 链接创建独立 Prefab。
- Frame 链接只允许修改其来源绑定的目标 Prefab；必须先打开并验证该 Prefab，绝不把节点临时挂入导入前的场景或其他 Prefab。目标 Prefab 有未保存修改时先阻断。

### 2.3 运行约束

| 项目 | 约束 |
|---|---|
| Cocos Creator | `3.8.7`，package engines 为 `>=3.8.7 <3.9.0` |
| 插件类型 | Cocos Creator v2 extension，`package_version: 2` |
| 主进程入口 | `dist/main.js` |
| Scene script | `dist/scene.js` |
| 面板入口 | `dist/panels/default` |
| MCP 入口 | `mcp-dist/server.js`，Node.js 18+，stdio 单文件 bundle |
| 语言 | TypeScript，构建目标由 `tsconfig.json` 控制 |
| 测试 | Node.js built-in test runner，`node --test tests/*.test.js` |
| 默认参考画布 | `640 × 1136`，Frame Prefab 居中时使用 |

## 3. 架构总览

```mermaid
flowchart TD
    UI[默认面板 default] -->|Cocos Editor.Message| MAIN[主进程 main.ts]
    AI[AI 客户端] -->|stdio| MCP[MCP Server]
    MCP -->|Named Pipe / Unix Socket + 会话鉴权| MAIN
    MAIN --> URL[URL 解析]
    MAIN --> CLIENT[FigmaClient]
    CLIENT --> PARSER[parser.ts]
    PARSER --> ANALYZER[analyzer.ts]
    ANALYZER --> PLANNER[import-planner.ts 统一导入规划]
    UI -->|按 fileKey + nodeId 持久化| PLANNER
    PLANNER --> DECISIONS[节点角色、动作、折叠与原因]
    DECISIONS --> ASSETS[assets/local-resources/cache/svg]
    ASSETS --> SPECS[SceneNodeSpec]
    SPECS --> ASSETDB[AssetDB 创建或定位 Prefab]
    ASSETDB --> PREFAB[打开并验证目标 Prefab]
    PREFAB --> SCENE[scene.ts 按 fileId 增量同步]
    SCENE --> NODES[Cocos Node/组件树]
    SCENE --> SAVE[scene:save-scene]
    MAIN --> VAULT[TokenVault]
    MAIN --> PROFILE[Cocos Project Profile]
```

### 3.1 进程职责

#### 面板进程：`source/panels/default/index.ts`

- 渲染 UI、节点树、策略原因/警告、预览、导入设置和进度；
- 保存用户配置；
- 将节点动作、Cocos 类型和九宫选项的显式覆盖项传给主进程；
- 不读取 Figma Token 明文；
- 不直接访问 Figma API 或 Cocos 场景对象。

#### 扩展主进程：`source/main.ts`

- 管理 Token、Figma API 客户端和当前文档会话；
- 解析 URL、拉取 Figma 文档、执行节点分析和统一导入规划；
- 按 Figma `fileKey + nodeId` 读取、校验并持久化节点覆盖项；
- 构建图片、SVG、字体和本地资源引用；
- 生成 `SceneNodeSpec`；
- 通过 AssetDB 创建或定位并打开目标 Prefab，再调用 Scene Script 原地增量建树；
- 向面板发送阶段进度和错误。

#### MCP 进程：`mcp/src/server.ts`

- 通过 stdio 向 AI 客户端提供固定的语义工具，不暴露任意 Creator 消息；
- 发现当前 Cocos 项目扩展在系统临时目录发布的会话描述符，并通过本机 Named Pipe/Unix Socket 通信；
- 不持有、读取或回显 Figma Token；Figma 网络访问仍只发生在扩展主进程；
- 只覆盖单向读取、查询、预览、受限设置、节点策略/改名、确认导入和取消，明确排除 Round-trip；
- 插件面板无需常开，但 Cocos Creator 必须打开目标项目并启用扩展。

#### 场景脚本：`source/scene.ts`

- 在 Cocos scene process 中操作 `cc.Node` 和组件；
- 根据 `SceneNodeSpec` 创建或更新节点；
- 配置 UITransform、Sprite、Label、Layout、Button 等。只有椭圆平铺图片的辅助节点需要 Mask 和 Graphics。
- 校验 Prefab 编辑模式、目标 UUID 和根 fileId，按所有权清理旧受管节点；
- 不负责 Figma 网络请求和 Token 管理。

### 3.2 锚点与坐标转换

- 普通非文字节点使用 Cocos 中心锚点 `(0.5, 0.5)`。公共 List 实例保留模板根锚点，引用的 Prefab 内部不参与文字锚点计算。
- `framePosition` 根据父节点实际锚点、父 UITransform 尺寸、节点尺寸和 Figma Frame 边界直接计算本地中心位置，避免导入后再次遍历和修改节点。
- `textPlacement` 为组件对齐和 `UITransform` 提供同一份结果。水平左、中、右映射为 X = 0、0.5、1。垂直上、中、下映射为 Y = 1、0.5、0。自动宽度 Label 的 Y 固定为 0.5。
- 有滚动方向的画框按普通容器换算子节点坐标。增量导入清理旧滚动辅助层时，先保持世界坐标迁出手工子节点，再按 Figma 数据更新已映射子节点。
- Frame Prefab 根节点使用中心锚点和本地位置 `(0, 0)`；实例放入中心锚点的 640×1136 Canvas 时即位于参考边界中心。

## 4. 目录与模块地图

```text
source/
├─ main.ts                         主进程、导入编排、消息方法
├─ mcp-api.ts                      MCP 语义 API、文档会话、节点查询与改名合并
├─ mcp-bridge/
│  ├─ protocol.ts                 IPC 白名单、请求/响应和稳定错误
│  ├─ discovery.ts                本地会话描述符、项目哈希和 endpoint
│  └─ server.ts                   Cocos 主进程 JSONL IPC Server
├─ scene.ts                        Cocos 场景脚本、节点/组件构建
├─ types.ts                        Figma、策略、场景规格、设置类型
├─ import-actions.ts               动作归一、终端动作与 Sprite 类型收口
├─ figma/
│  ├─ client.ts                    Figma REST API、重试、取消
│  ├─ parser.ts                    不可信 JSON → 规范化 FigmaNode
│  ├─ analyzer.ts                  节点类型、动作、布局、切片候选分析
│  ├─ import-planner.ts             语义角色、视觉折叠、原因与统一导入计划
│  ├─ slicing.ts                   三宫/九宫格边界识别
│  └─ url.ts                       Figma URL/file key/node id 解析
├─ importer/
│  ├─ figma-data.ts                项目独立记录、UUID 校验、原子替换与回读
│  ├─ assets.ts                    资源写入、同名复用、SpriteFrame UUID
│  ├─ local-resources.ts           本地同名 PNG/JPG/JPEG 搜索（兼容 SVG 查询）
│  ├─ cache.ts                     哈希键图片缓存
│  ├─ fonts.ts                     项目字体扫描和映射匹配
│  └─ svg.ts                       渐变 SVG/PNG 生成
├─ security/
│  └─ token-vault.ts               Token 加密、会话内存回退
└─ panels/default/
   ├─ index.ts                     默认面板交互逻辑
   └─ model.ts                     可测试的智能动作与选项模型

static/
├─ template/default/index.html     面板结构
└─ style/default/index.css         面板样式

tests/                             单元测试
mcp/src/                           stdio MCP Server 与本地 Bridge Client
mcp-dist/server.js                 可直接分发的 Node 18+ 单文件 MCP 入口
MCP.md                             MCP 连接、工具与安全边界
README.md                          面向使用者的简要说明
FIGMA_IMPORTER_KNOWLEDGE_BASE.md   本知识库（本文档）
```

## 5. 核心数据模型

### 5.1 Figma 数据流

`parseDocument()` 保存完整文件及选中节点响应中 `components` 的 `name`、`componentSetId`、`key`、`remote` 和 `description`。本地组件元数据缺少名称时，可从同一文档中相同 ID 的 `COMPONENT` 定义补全。Section 按 Frame 拆分时复制组件元数据，图片命名不增加组件库请求。

`parser.ts` 将 Figma API 返回值规范化为 `FigmaNode`，避免后续模块直接依赖不稳定的原始 JSON。关键字段包括：

- `id`、`name`、`type`、`visible`；
- `absoluteBoundingBox`、旋转、圆角、约束；
- `fills`、`strokes`、`effects`、透明度；
- `children`、Auto Layout 属性、溢出方向；
- `hasExportSettings`：由原始 `exportSettings` 是否为非空数组派生；
- 文本内容与 `style.fontFamily`。

`parseDocument()` 还建立 `nodeById` 和字体集合，主进程后续按 node id 获取图片和资源。插件只保留“是否人工设置过 Export”这一策略信号，不保留未使用的格式、后缀和尺寸约束元数据。几何方面同时保留 `absoluteBoundingBox`、`size` 与 `relativeTransform`：前者是页面坐标中的旋转后轴对齐包围盒，后两者分别代表未旋转本地尺寸和父级局部仿射矩阵。

### 5.2 节点策略类型

`ImportAction`：

| 动作 | 含义 | 是否遍历子节点 |
|---|---|---|
| `generate` | 生成可编辑 Cocos 节点/组件 | 是，容器通常保留层级 |
| `empty` | 手动保留当前节点的名称和画框，仅生成 Node 和 UITransform | 否 |
| `render` | 当前节点及其子树导出为一张 PNG，绑定 Sprite | 否，子树不单独生成 |
| `transform` | 只更新映射节点的几何/可见性 | 按已有节点更新 |
| `ignore` | 忽略当前节点及其整棵子树 | 否 |

`merge` 和 `svg` 不再是当前 `ImportAction`，仅由 `normalizeImportAction()` 作为旧面板热加载兼容值接收，并统一转换为 `render`。面板只展示一个“PNG 整层”，避免两个动作产生相同结果却让用户误以为存在差异。

`NodeKind` 包括 `node`、`sprite`、`label`、`richText`、`button`、`layout`、`commonList` 和 `auto`。

`import-planner.ts` 是节点最终策略的统一规划层。它使用 `NodeSemanticRole` 将节点归类为 `root`、`panel`、`list`、`layout`、`button`、`image`、`text`、`view`、`content` 或 `unknown`，并为每个节点生成 `NodeImportPlan`：

- `reason`：说明节点为什么保留结构、转 PNG、折叠或采用用户覆盖；
- `kind`：折叠或语义识别后的最终 Cocos 类型；
- `fold`：单图片、单文字或背景提升计划；
- `absorbedNodeIds`：被父节点吸收、但仍需参与增量追踪的全部 Figma 节点 ID。

规划器是面板说明、资源准备和 `SceneNodeSpec` 的共同事实来源，避免三个阶段各自重复推断。用户显式覆盖的优先级高于自动折叠，规划器不会悄悄改回默认结果。

节点名覆盖是独立于导入策略的可选项：面板节点树中的名称可直接编辑，按 `fileKey + nodeId` 恢复；它只修改最终 Cocos `Node.name`，不会改变 Figma 原名、语义角色、资源同名匹配或动作/类型的 `explicit` 状态。改名后的子节点会被视为必须保留的结构边界，自动折叠和本地同名母节点提升不得把它吸收掉。输入统一经过 `sanitizeNodeName()`，过滤控制字符和路径分隔符、压缩空白并限制为 96 个字符。

### 5.3 SceneNodeSpec

主进程不会把原始 FigmaNode 直接传给 Scene Script，而是生成 `SceneNodeSpec`。它包含：

- 几何：`frame`（页面轴对齐包围盒）、`intrinsicSize`（未旋转本地尺寸）、`relativeTransform`（父级局部矩阵）、已转为度数的 `rotation`、`parentFrame`、`cornerRadii`；
- 渲染：`fills`、`strokes`、`opacity`、`sprite`；
- 语义：`action`、`kind`、最终 Cocos `name`、`figmaType`、`figmaId`、`planReason`；
- 布局：Auto Layout、padding、spacing、alignment、constraints；
- 资源：SpriteFrame UUID、字体 UUID；
- 增量映射：普通场景用运行时 UUID；Frame Prefab 用持久 `PrefabInfo.fileId`。`aliasFigmaIds` 可将折叠来源映射到同一节点，`flattenBoundary` 明确清理边界；
- 子节点：递归 `children`。

## 6. 完整导入流程

### 6.1 读取 Figma

1. 面板调用 `fetch-document`。
2. 主进程通过 `parseFigmaSource()` 解析链接：支持 design URL、file URL、原始 file key 和 `node-id`。
3. `FigmaClient` 使用 Token 请求 `/v1/files/:fileKey`，带重试和取消控制。
4. `parseDocument()` 规范化所有页面/根节点，并收集字体。`1.0.68` 在分析节点树前按精确组件 ID 解析 description 中独立行 `prefab=名称` / `prefab:名称`，归一到现有 `prefabName`；完整文件、单节点和 Section 拆分共用解析结果，旧有效 TEXT 参数及显式空值优先。描述只提供已有 Prefab 引用入口，不改变后续 Popup/Scale 写入规则。
5. 面板显示节点树、动作策略、警告和图片预览；节点名输入框支持回车/失焦保存、Esc 放弃，改名项以强调色标识，搜索同时匹配修改名与 Figma 原名。

### 6.2 节点动作决策

智能默认决策由 `analyzer.ts` 生成。隐藏状态和节点导入策略独立。下列自动规则适用于未手动选择「空节点」的节点。

- 显式 `empty` 优先于该节点的文字、矢量、Export、切片、蒙版和 Prefab 引用。规划器与面板共用 `ancestorsOfEmptyNodes`，保留到达空节点所需的祖先结构。外层显式忽略、整层图片、更新、另一个空节点以及 Prefab 引用仍阻断后代。关闭隐藏图层导入时，隐藏节点仍跳过。
- `TEXT` 除显式 `ignore` 和 `empty` 外按 `generate` 处理，保留可编辑文字。
- Figma 隐藏节点与可见节点使用相同的文字、矢量、容器、Export、三/九宫、本地资源和 PNG 决策；节点及其可生成子树照常进入 SceneSpec，Cocos 仅把该节点自身设置为 `active=false`（Inactive）；
- 隐藏父节点默认保留完整子树，子节点各自保留 Figma 可见性。可见父节点不会自动折叠或通过同名母资源提升吞掉隐藏后代，避免丢失可独立启用的 Inactive 状态边界；显式 `ignore` 和显式 PNG 整层仍按用户选择阻断后代；
- 非 `TEXT` 节点只要原始 `exportSettings` 是非空数组，就视为设计者显式指定的资源边界，智能模式默认 `render` 为 PNG 整层并抑制其设计子树；隐藏状态不取消该 Export 规则；
- 手动 Export 规则同样作用于导入根节点和设置了滚动方向的容器。缺失、空数组或非数组 Export 设置不触发。
- Figma 矢量类型 `VECTOR`、`BOOLEAN_OPERATION`、`STAR`、`LINE`、`REGULAR_POLYGON`、`RECTANGLE`、`ELLIPSE` 始终为 `render`；
- 矢量节点最终为 PNG Sprite，不使用 `cc.Graphics` 近似任意路径；
- 含子节点的 Frame/Group/Component/Instance 默认保留容器层级；
- 智能模式将严格多段 `snake_case` 视为潜在资源边界，但只有其所有“有效可见”直接子层均为非结构化命名、子树中不存在 TEXT、结构化名称、运行时语义、显式滚动/Layout、手动 Export 或三/九宫边界，并且子树确实含有视觉内容时，才自动 `render` 为 PNG 整层；
- “有效可见”会排除隐藏、完全透明和零面积子层。规则由过去的“任意一个非结构化子层即收口”改为保守的“全为非结构化纯视觉子树才收口”，因此 `panel_view` 这类结构化与临时设计层混合的容器会保留层级；
- `panel_*`、`list_*`、`layout_*`、`btn_*`、`view`、`content` 等 Cocos 运行时语义容器受结构保护，不会仅因内部存在 `Ellipse 1`、`Group 91` 等默认名称就整体 PNG；
- 统一规划器会在安全条件满足时折叠视觉包装层：`img_*` 的唯一同框图片/三九宫子树提升为父节点 Sprite，`txt_*` 的唯一同框 TEXT 子层提升为父节点 Label；父节点保留名称和几何，视觉或文字引用来自被吸收子层；
- “同框”使用 `0.0001 px` 级浮点容差，并要求父子边界都存在、无旋转、线性变换仅为单位矩阵。文字包装层存在 padding/偏移、图片相差亚像素以上、缩放/镜像或边界未知时一律保留两层，不能用折叠换取表面上的结构简洁；
- Button 可把位于首位、与父节点同框且自身 opacity 为 `1` 的唯一背景资源提升到父节点 Sprite，同时保留文字、图标等语义兄弟；父节点有独立视觉、运行时行为、变换不兼容或被吸收子树任一节点存在手动覆盖时不折叠；
- `TreeNodeDto.renderSubtree` 继续表示终端 PNG 边界；折叠则由独立的 `fold` 计划表达，不能再依赖“无 children 的 Sprite”猜测；
- 面板分别保存“用户/预设希望使用的动作”和“考虑父级终端动作后的有效动作”；每次切换动作都会从根节点重新计算抑制关系。外层 PNG 整层改回“生成”后，内层自动 PNG 边界会恢复，而该内层边界的后代仍保持忽略；
- 用户可对可编辑节点手动选择 `RichText`。动作、节点类型和九宫选项只保存显式变化，并按 Figma `fileKey + nodeId` 持久化；三/九宫候选智能默认开启，用户手动关闭后会保存为显式覆盖；再次读取同一文件时自动恢复，不影响其他 Figma 文件；
- 图片填充、复杂效果、不支持的渐变/描边等情况走 PNG；
- 可安全表达的 Auto Layout 才映射为 Cocos Layout；
- `overflowDirection` 保留用于智能合并保护。它不会触发 `ScrollView` 或自动选择公共 List。`clipsContent` 不再决定 Cocos 容器遮罩，普通容器也不再通过 `Graphics` 绘制纯色填充或描边。
- 三宫/九宫候选按子节点名和几何覆盖关系识别；一旦 `patchCandidate=true`，智能模式与主进程默认将 `nineSlice` 设为 `true`，写入 SpriteFrame border 并把 Sprite 设置为 `SLICED`。用户仍可手动关闭；如果导入时无法计算连续边界，或 Cocos 无法保存/回读 border，当前节点降级为 PNG 整层和 `Sprite.Type.SIMPLE`，整次 Prefab 导入继续进行，并在完成进度与面板提示中报告降级数量。只有 PNG 下载失败或 SpriteFrame 本体未生成时才阻断。

面板“智能”预设会对矢量节点强制使用 `render`。面板文案中：

- 矢量节点显示“PNG Sprite”；
- 容器手动整层渲染或命名规则自动收口时显示“PNG 整层”；
- “PNG Sprite”不是父树合并，只代表当前矢量节点自身的 PNG；
- 每个节点可以显示规划原因和折叠摘要，例如“保留语义容器”“折叠单图片子层”“提升背景子层”；风险警告单独展示，不与正常策略原因混用。

### 6.3 资源准备

`source/importer/assets.ts` 的 `imageResourceName` 在图片查找、分组和写入前处理组件变体。组件元数据带 `componentSetId` 时识别自定义属性，缺少该字段时仍识别 `Property 1=`、`属性 1=` 等编号前缀。单属性用值，多属性按原顺序用下划线连接各值。值为空时实例回退到画框名。保留普通名称里的等号，不改变原始元数据和场景节点名。

遇到 `empty` 后跳过自身和后代资源，不解析 Prefab 引用、不下载图片、不复用同名图片，也不创建文字或蒙版。生成的 `SceneNodeSpec` 只带名称、原始身份、几何与显隐，`kind=node`、`flattenBoundary=true`，没有折叠别名和子节点。旧关联实例从宿主移除，源 Prefab 不变。

`buildAssets()` 中的 `imageName` 仅对 `INSTANCE` 用精确的 `componentId` 读取母组件名，缺失或空白则回退到当前节点名。母组件名中的斜杠按文件名规则处理。整层图片、IMAGE、切片及渐变的本地匹配、输出查找、同名复用和写入采用同一名称。导出像素仍使用当前实例或其 IMAGE 填充。保留实例原名用于前缀判断、节点映射与导入报告，独立子层自行取名。Prefab 描述及参数解析规则不变。

`buildAssets()` 按节点策略收集 PNG 请求、渐变请求和本地资源命中。

1. 先查最多 3 个本地同名资源目录，顺序为 1 → 2 → 3；
2. 同名命中后复用第一个确定结果，不重复导入；
3. 项目 `assets` 内的资源优先直接解析成 Cocos SpriteFrame；
4. 外部资源或需要独立元数据的资源复制到资源输出目录；
5. 没有本地命中时才调用 Figma Images API；
6. 下载图片写入项目缓存，再由 `AssetWriter` 生成项目资源和 SpriteFrame UUID；
7. 同名即同资源：普通 PNG/IMAGE/渐变在导出或生成前按名称共用；无已有资源时只写入第一份，跨路径复用本批结果，不逐节点比较像素或切片配置，不创建内容后缀变体；
8. 母节点命中本地同名资源前会递归检查整棵子树；当前节点已自动启用三/九宫，或后代存在 RichText、忽略、三/九宫及其他显式覆盖时，不走会清除切片状态的普通母资源提升；切片节点仍由统一资源写入链处理。

Figma Export 中的 format（JPG/PNG/SVG/PDF）、suffix 和 constraint（SCALE/WIDTH/HEIGHT）只用于表明设计者人工设置过资源边界。整层资源始终走插件统一的 PNG 路径，下载与缓存继续使用 `ImportSettings.scale`；默认值为 `1`，不会读取或叠加 Figma Export 自带倍率、目标宽度或目标高度。

三/九宫几何识别不再用固定距离阈值合并相邻段起点。三宫直接验证三段是否沿同一轴首尾连续且覆盖父节点；九宫先按每列/每行应各含 3 个单元的拓扑分组，再验证 3×3 每个格子唯一、同行同高、同列同宽及全部接缝连续。`2 px` 容差只用于吸收 Figma 浮点坐标误差和轻微接缝误差，不用于判定相邻切片是否属于同一行/列，因此中心伸缩带为 `1 px` 或 `2 px` 都不会被误合并。Rectangle 命名只决定 PNG 整层资源边界；只有几何分析成功才设置 `patchCandidate=true` 并自动启用 Cocos `SLICED`。旧配置或手动状态仍可能让无效节点带着 `nineSlice=true` 进入执行端，此时统一降级为整体 PNG，不再抛错终止导入。

### 6.3.1 旋转、尺寸与锚点坐标

- REST 节点的 `absoluteBoundingBox` 是旋转后的页面轴对齐包围盒，不能同时作为节点本地尺寸再叠加旋转；本地尺寸优先使用 `size`，仅在旧数据缺失时回退到 `absoluteBoundingBox`。
- 子节点角度优先从 `relativeTransform` 的线性矩阵通过 `atan2(-m10, m00)` 提取，并统一转换为 Cocos 使用的度数；原始 `rotation` 只作为矩阵缺失时的回退值，不能把 `PI` 直接传给 `setRotationFromEuler()`。
- 先用 `relativeTransform` 将未旋转框的中心换算到父级局部坐标，结合父锚点和 Cocos 的 Y 轴方向求出原中心。缺少矩阵时由 `framePosition` 换算。
- `positionFromCenter` 使用未旋转设计框按导入倍率换算、写入 `UITransform` 时保留两位小数的宽高 `W`、`H`。将偏移 `((ax - 0.5) × W × scaleX, (ay - 0.5) × H × scaleY)` 按节点局部旋转角旋转，再加到原中心。`scaleX/Y` 是节点自身的缩放。每次重新计算，保留原 Z 坐标。字体加载和文字重排不再触发二次补偿。
- 最外层 Frame 仍固定放在 Prefab 根中心，普通子节点由各自父级局部矩阵逐层组合，因此嵌套旋转不会被当成页面绝对坐标重复计算。
- Cocos Node 没有直接对应 Figma 仿射斜切的通用 UI 属性；普通旋转、缩放前的本地尺寸和父级局部位置可精确还原，含斜切或非标准镜像的节点必须转 PNG 或增加专门矩阵渲染方案，不能宣称无损生成普通 Node。

### 6.4 场景构建

主进程调用 `scene:execute-scene-script` 的 `importDocument()`：

- 普通文件导入：忽略当前 Cocos 选中节点，从 Canvas 根节点开始；无 Canvas 时使用场景根；
- 单 Frame 链接：由 6.5 的 Prefab-first 路径处理，不进入普通场景建树分支；
- 多根节点文件：创建 `Figma · 文件名` 包装节点，并按横向间隔排列；
- `updateExisting` 仅使用插件保存的 UUID 映射，不读取当前选中节点；
- 折叠节点通过 `aliasFigmaIds` 把父节点和被吸收子树的 Figma ID 映射到同一个 Cocos UUID；别名会去重，且不会覆盖导入根的保留键；
- `flattenBoundary=true` 只用于 PNG 整层以及完全吸收后代的单图片/单文字折叠；背景提升使用 `flattenBoundary=false`，只吸收背景来源并继续生成语义兄弟；
- 增量导入在分层与折叠状态之间反复切换时，会依据显式边界和别名迁移/清理旧映射，避免残留、重复节点或误删边界外映射；未被插件映射的手工节点继续保留；
- 增量导入从分层节点切换为 PNG 整层时，会删除旧 `nodeMaps` 中已不再生成的 Figma 子节点；未被插件映射的用户手工子节点会保留并按世界坐标迁移到仍存在的父节点；
- 旧滚动层迁移按同步记录中的组件和辅助节点 fileId 验权，保留业务子节点。若 `view` 已改名，可通过 `ScrollView.content.parent` 识别原视口。仅更新变换时保留原组件和辅助层归属。
- `view` 直属手工节点以及 `__FigmaBackground` 内手工后代也会在辅助节点销毁前使用 `setParent(..., true)` 迁出，保证延迟销毁阶段不丢节点且世界坐标不变；
- 本轮未重建但仍保留在导入根下的旧映射会合并回新 `nodeMap`，后续恢复该 Figma 节点时复用原 UUID，不会创建重名副本；
- 单根与多根导入之间切换时，会区分“直接 Figma 根”和“合成包装根”，不会把旧根挂到自身；切回单根时清理旧包装与映射兄弟，同时迁出其中未映射的用户节点；
- Scene Script 会独立归一旧 `merge/svg` 动作，将旧 `scrollView` 类型按普通节点处理。旧面板覆盖按「自动」解析。
- Cocos 节点名使用 Figma 名称，经过文件系统/节点名安全清理。
- 每个生成节点都从 Figma `visible` 同步 `Node.active`；隐藏节点导入为 Inactive，重新导入后会继续跟随 Figma 显隐状态，而不是被当作缺失节点删除。
- 生成或设置的 Button 指向当前节点，采用 `Button.Transition.SCALE`、`zoomScale=1.15` 和 `duration=0.1`。祖先已有 Button 时不自动创建后代 Button；Prefab 参数引用作为不透明边界，其内部业务 Button 不进入此配置流程。

### 6.5 Frame Prefab 导入生命周期

Frame 链接的 Prefab 流程是当前最重要的特殊路径：

1. 由最外层 Frame 名称确定 `db://assets/<prefabFolder>/<frameName>.prefab`，并以 `SHA-256(fileKey + nodeId)` 建立来源身份；Project Profile 只保存来源哈希到 Prefab UUID 的绑定，不保存明文 fileKey/nodeId；
2. 首次导入通过公开 `asset-db:create-asset` 写入 Cocos 3.8.7 最小有效 Prefab；同源再次导入复用原 UUID。Frame 改名或 Prefab 目录变化时通过 `move-asset` 保持 UUID；目标路径被其他资源占用时拒绝覆盖；
3. 调用 `asset-db:open-asset` 后轮询 Scene Script，只有 `queryMode() === 'prefab'`、当前资源 UUID 和根节点 fileId 全部匹配才允许开始；
4. 切换前若当前场景/Prefab 已脏，或打开后目标 Prefab 已脏，均阻断并提示用户先处理，避免 Cocos 弹出保存询问。握手前不会调用 `importDocument`，所以导入前选中的场景或 Prefab 不会被写入、删除或作为中转；
5. 主进程从独立记录解析 Figma 节点哈希到 `PrefabInfo.fileId` 的映射，Scene Script 再定位本次会话的 runtime UUID。节点改名、移动或换父级时复用原 Node，保留 fileId、外部引用和手工脚本。
6. Figma 管理的兄弟节点按设计顺序排列；手工兄弟保持彼此相对顺序。删除 Figma 节点时只清理上一代精确声明的受管 fileId，手工后代迁移到存活父节点；清理后重新计算 Layout，避免已删除节点继续影响布局；待删除节点含手工组件时 fail-closed；
7. `figma-data/prefabs/<UUID>.json` 保存来源和节点的 SHA-256、fileId、节点/组件/辅助节点所有权及嵌套实例关联。记录不包含 Token、明文 fileKey 或 nodeId。
8. 保存前再次验证仍在同一 Prefab，使用 `scene:save-scene` 保存并等待 dirty 清零。审计磁盘 fileId、原生资源身份和旧记录后，原子替换独立文件并回读校验。初次创建或保存后记录写入中断时，使用 Project Profile 中的 pending 记录核对来源、UUID、根节点和磁盘 fileId，匹配后再恢复。写入独立记录无需重新导入 Prefab。
9. 成功后清空节点选择并选中已打开的目标 Prefab。旧 `scene:create-prefab`、当前场景临时根、残影清理和 linked Frame runtime `nodeMaps` 路径已移除。

单项导入与批量预检均优先读取独立文件。仅文件不存在时兼容旧 `userData.figmaImporter`，成功同步后按 UUID 保存新记录。没有可信记录或来源冲突时拒绝接管同名 Prefab。

## 7. Cocos 组件映射

隐藏过滤在 `buildAssets` 归一策略前执行：`hiddenLayerIds` 根据源 visible 标记整子树，以派生 ignore 阻止资源准备和 SceneSpec，不修改源对象或保存的用户策略。面板/MCP 使用共享规则，Section 拆分继承隐藏祖先；批量跳过隐藏根但不删除旧 Prefab，全部隐藏时允许从列表重新启用。

| Figma 语义 | Cocos 结果 | 备注 |
|---|---|---|
| Frame/Group/Component/Instance 容器 | `Node` + `UITransform` | 保留子节点层级 |
| 文本 | 默认使用 `Label`，可手动选 `RichText` | 按有效对齐设置锚点并补偿坐标，行高为导入字号 × 1.5 |
| PNG/矢量/复杂视觉 | `Sprite` + `SpriteFrame` | 矢量不走 Graphics |
| 普通容器纯色填充和描边 | 无额外绘图组件 | 不挂载 `Graphics`，文字描边和图片渲染规则不变 |
| Button 命名/语义 | `Button` | 根据 `kind` 推断 |
| Auto Layout | `Layout` | 不安全的 Wrap/Grid 保留绝对几何 |
| `clipsContent` | 不生成容器 `Mask` | 椭圆平铺图片的 `__FigmaTiledMask` 单独保留 `Mask` 和 `Graphics` |
| 滚动方向 | 普通容器，适用时保留 `Layout` | 不创建 `ScrollView` 和 `view/content` |
| 手动选择公共 List | 项目已有 Prefab 的关联实例原位替换 | 使用原节点名和宽高，跳过原图层和资源 |
| Constraints | 不自动添加组件 | 保留绝对几何，Widget 由用户手动配置 |
| 透明度 | `UIOpacity` | 与 Figma opacity 对应 |
| 三宫/九宫 | `Sprite.Type.SLICED` | SpriteFrame 写入边界元数据；计算或回读失败时降级为 PNG 整层 `SIMPLE` |

## 8. 资源、缓存与目录配置

### 8.1 资源输出目录

`assetFolder` 是项目 `assets` 下的相对目录，默认 `figma-importer/texture`。输出资源直接写入所选目录。文件名由母组件名或 Figma 节点名按第 6.3 节规则清理得到。

### 8.2 Prefab 输出目录

`prefabFolder` 是项目 `assets` 下的相对目录，可由面板选择并自动创建。Frame Prefab 文件名使用最外层 Frame 名称。

### 8.3 本地同名资源目录

`localResourceFolders` 最多 3 项，可为空。匹配规则：

- 递归扫描 PNG/JPG/JPEG（保留 SVG 查询兼容）；
- 图片按第 6.3 节确定的资源名匹配。
- 第一个命中目录优先；
- 同目录内资源名带图片后缀时优先该格式，否则按 PNG → JPG → JPEG。同格式根目录优先，其余按确定性排序取第一个。
- 本地目录负责检索，输出目录负责写入。`1.0.64` 起指定目录内同名项目 SpriteFrame 对三/九宫、Tiled 和普通资源都优先直引，保留原 UUID/像素/边距；强制刷新不覆盖本地命中。未命中、需要新生成的切片才按 Figma 原边界处理。两种目录可重叠，生成流程仅写选定输出路径。
- 请求三/九宫但本地 SpriteFrame 没有边距时仍直引并提示暂按普通 Sprite；项目内同名图片未就绪时停止，不另建替代。项目外素材没有可直接引用的 Cocos UUID，仍作为输入导入项目。
- 未命中本地目录且未启用刷新时，没有有效 Figma 定义的同名输出仍直接复用。有效切片重新使用完整源图生成，防止把已压缩输出图当完整画布。项目外素材没有 Cocos UUID，仍作为输入素材导入项目。
- `1.0.58` 普通资源以名称为复用依据，不优先查找旧历史来源变体，不做同名内容一致性验证；未命中已有资源时本批同名节点共用首次导入结果。场景实例透明度、显隐和尺寸各自保留。

`1.0.63` 起选定的输出目录始终可写，即使也被列入 `localResourceFolders` 或位于某个搜索目录内。有效 Figma 切片使用输出 URL，PNG/JPG 和恢复写入不转向输出范围外的本地匹配路径；仅输出范围外原素材保持只读。不得恢复按目录重叠整批拒绝的限制。

本地 Tiled 直引以节点实例 `tileScale=导入倍率×paintScale` 表达周期倍率，不修改 SpriteFrame。已有 inset 继续由 Creator 原生 Tiled 解释，不宣称强制将带边距的整张 PNG 作为无边距周期。

### 8.4 下载缓存

`LocalAssetCache` 使用哈希键构建缓存路径，不使用明文 fileKey、nodeId 或 Token。缓存只保存 PNG/SVG 字节，失败或过期时允许重新下载。

### 8.5 新生成三/九宫中心带最小化

`source/importer/sliced-png.ts` 用 Figma 原始逻辑边距和导出倍率计算物理边距，保留 `max(1, round(2 × scale))` 个物理像素中心带。`1.0.61` 起 Figma 定义最高优先：三宫只缩其轴，九宫缩两轴；中心本来较小时不扩大。不再按像素差异否定缩图，也不把边缘过渡划入固定端帽以改变设计边距。

两轴按定义从完整原图组合复制，固定边角逐字节保留，拉伸区取中心样本。移除 `borderAdjustment` 与重复带检查。中心原本有图案/渐变/Alpha 变化时，其细节按拉伸定义取样，不承诺原尺寸 RGBA 无损还原，也不承诺 PNG 文件字节数一定减少。

`CompactSliceResult.sourceBorders` 保存完整源图对应的原始边距。小图写入异常后尽力恢复原图与原边距并继续上抛；小图切片回读未确认时同样先恢复，再继续原有九宫/普通图降级。恢复后不报告成功的边距调整。原始下载缓存和 Figma 切片分析不被修改。

未命中指定本地资源、需要生成的有效 Figma 切片应用此流程；优先使用完整原图缓存，不能重新裁切旧小图。指定目录命中的已有资源保留原边距并跳过最小化。输出同名路径保留 UUID，范围外素材不改写；输出同时作为指定搜索目录时按本地直引规则复用。安装插件本身不改写资源，需重新导入。

### 8.6 字体映射保留

Project Profile 的 `fontMap` 是保存依据。已保存 URL 暂未出现在字体索引中时补占位 option，读设置保留未显示 family，字体 change 只修改该 family。显式空字符串代表不映射，无键才自动建议。切 Frame 更新选项前捕获当前设置，resolveFonts 跳过空引用。

### 8.7 项目根目录的 figma-data

以 `Editor.Project.path` 为根，`prefabs` 和 `images` 分目录保存。主资源 UUID 规范化后作为文件名，JSON 包含 `version`、`kind`、`uuid`、`record`。读取检查目录、文件类型和记录身份，不能通过链接跳转。写入复用 `atomicReplaceWithin`，回读字节一致后才视为完成。仅在写入时建目录。

图片的 `AssetWriter.resolve` 和 `existingForSource` 沿用来源哈希、内容校验、配置、独占更新及 pending 恢复。扫描以现有图片的原生 UUID 为准，按需读取 `figma-data/images/<UUID>.json`。普通同名图片不增加来源索引。原生 SpriteFrame 类型、切片边距、裁剪与图集设置继续保存至 Creator Meta。导入结果检查记录独立文件的存在性和哈希，清理前一并备份，实际删除前复核。清理后保留独立记录，没有对应图片的记录不参与图片复用。

## 9. Token 安全模型

`TokenVault` 是唯一允许接触 Token 明文的模块。

1. 面板调用 `set-token`，Token 进入主进程；
2. 主进程优先使用 Electron `safeStorage`；
3. Windows 使用 DPAPI，macOS 使用系统钥匙串；
4. Linux 检测到 `basic_text` 或不可安全存储时拒绝持久化；
5. 安全存储不可用时仅保留当前编辑器会话内存；
6. 面板只接收 `VaultStatus`，不接收 Token 明文；
7. Token 不进入 Profile、项目文件、资源、普通缓存或日志。

任何新增网络/缓存/日志功能都必须先检查是否可能携带 Token、fileKey、nodeId 或 Authorization header。

## 10. 配置与消息接口

### 10.1 Project Profile

插件使用 Cocos Project Profile 保存：

- `settings`：来源 URL、资源目录、Prefab 目录、本地资源目录、倍率、更新策略、字体映射及 `importHiddenLayers`（缺省 true）等；
- `nodeMaps`：Figma file key → Figma node id → Cocos node UUID 的增量更新映射；折叠来源允许多个 Figma ID 指向同一 UUID；
- `nodeOverrides`：Figma file key → Figma node id → 显式动作、Cocos 类型、九宫选项和可选的已清洗 Cocos 节点名。只保存用户改动；仅改名的记录保持 `explicit: false`，不会改变智能策略。读取时执行名称清洗、类型与旧动作归一；写入时只替换当前已读取 Frame 的节点范围，同一 Figma 文件中其他 Frame 的配置不会被“智能”清空。
- `prefabBindingsV1`：Frame 来源 SHA-256 → Prefab UUID；用于 Frame 改名、目录变化和资源移动后继续定位同一资产；
- `pendingPrefabSyncV1` 保存独立记录提交前的短期恢复信息，包含 Prefab UUID 及本次同步记录。

Frame Prefab 的节点映射保存在 `figma-data/prefabs`，Figma 节点身份为 SHA-256 键。普通场景导入继续使用 `nodeMaps`。

### 10.2 主进程消息

| 消息 | 作用 |
|---|---|
| `open-panel` | 打开面板 |
| `get-state` | 获取 Token 状态、设置、文档、字体 |
| `set-token` / `clear-token` / `verify-token` | Token 生命周期 |
| `save-settings` | 保存导入设置 |
| `save-node-overrides` | 按当前 Figma 文件保存节点策略与可选节点名覆盖 |
| `pick-asset-folder` | 选择资源输出目录 |
| `pick-prefab-folder` | 选择 Prefab 目录 |
| `pick-local-resource-folder` | 选择本地同名资源目录 |
| `fetch-document` | 读取 Figma 文档 |
| `get-preview` | 获取单节点 PNG 预览 |
| `import-selection` | 启动导入 |
| `cancel-import` | 取消当前导入 |
| `progress` | 面板进度回调 |

### 10.3 MCP Bridge 方法

MCP 不直接调用 `methods[method]`，而是由 `FigmaImporterMcpApi` 显式分派以下 allowlist：`getStatus`、`fetchDocument`、`listNodes`、`getPreview`、`updateSettings`、`updateNodes`、`renameNodes`、`importDocument`、`cancelImport`。每次成功读取会生成随机 `documentSessionId`；另一次读取、插件重载或项目切换都会让旧 session/cursor 失效。导入需要 `confirm=true` 和客户端唯一 `operationId`；相同 ID 的已完成结果在当前插件会话内去重返回，取消也必须同时匹配文档 session 与 operationId，不能取消面板或其他客户端的操作。

节点改名使用目标节点 scope 做 read-merge-write：保留既有 action/kind/nineSlice/explicit，只替换 `name`；没有显式策略的新改名记录保持 `explicit:false`，重置名称时允许 Profile 删除纯名称记录。根节点默认拒绝改名，明确允许后会提示链接 Frame 的 Prefab 文件名可能变化。Token、任意目录读取、动态 Editor/Scene 消息和全部 Round-trip 方法不在 allowlist。

### 10.4 Scene Script 方法

| 方法 | 作用 |
|---|---|
| `inspectPrefabContext` | 只读验证当前处于目标 Prefab、UUID 和根 fileId 均匹配 |
| `importDocument` | 按 `SceneImportPayload` 创建/更新 Cocos 节点树 |
| `removeImportedNode` | 普通场景路径的兼容清理方法；Frame Prefab-first 流程不再调用 |

## 11. UI/UX 设计约束

- 面板内部内容不足时必须支持纵向滚动；
- 项目面板字体保持可读尺寸，不用过小字号压缩信息；
- 导入倍率、资源输出目录、Prefab 目录和本地资源目录分组展示；
- 导入确认步骤的「更多设置」在面板初次加载时默认展开，用户可手动收起；
- 字体映射采用“Figma 字体 → 项目字体”下拉选择，自动匹配后允许手动覆盖；
- 导入按钮显示资源阶段、场景阶段和完成状态；
- Frame Prefab 导入后提示“已创建并打开预制体”；
- 不再显示“导入到当前选中节点”选项；
- 矢量节点在树中显示“PNG Sprite”，避免误解为父层整层合并；
- 子树压平只显示“PNG 整层”，不再提供结果相同的“合并子树”选项；
- 导入方式菜单不随下方节点类型筛选。PNG 整层只显示 `Sprite` / `Button`；切回“生成”恢复 Node、Layout 等类型及已有公共 List 选择。旧版 ScrollView 配置按「自动」处理。
- 可编辑的生成节点提供 `Label` / `RichText` 等适用类型；RichText 需要用户明确选择，不通过节点视觉外观猜测；
- `ignore` 忽略整棵子树。`empty` 保留当前节点，显示按比例绘制的虚线画框和说明，隐藏类型及切片控件。两者都跳过子层，并优先于当前节点的默认三/九宫策略。
- 节点行显示统一规划器给出的策略原因和折叠摘要；原有分析风险继续以独立警告行展示，原因与警告均进入悬浮提示；
- 错误提示必须包含可定位的阶段和资源路径，但不能泄露 Token。

批量列表、预览与激活的面板异步依赖：移除当前 Frame 时先将最新列表排入 `batchSyncTask`，再激活下一项；激活、重新读取、导入前统一等待列表同步与已有预览。若上次同步失败，待已有请求结束后重新提交当前最新列表一次，确认成功才继续。不得仅清除 `batchSyncError` 而未保存列表，也不得通过清除主进程操作锁实现恢复。

## 12. 已知问题与诊断手册

`1.0.83` 升级后请完整重启 Creator，保留配套的 `figma-data`，重新读取设计并正常增量导入原 Prefab。「更新」仅同步几何和可见性，不清理旧组件。需要滚动的节点在「生成」下选择「公共 List 预制体」。旧 `view/content` 上若有手加脚本会阻止替换，请先确认脚本的迁移位置。无归属的场景组件受保护。

`1.0.81` 可能生成带 `Property 1=` 的图片，导致本地无前缀的素材未被复用。升级后先保留旧图，完整重启 Creator，检查本地同名资源目录，重新读取并导入受影响的界面。核对 SpriteFrame 引用、图片尺寸及切片显示后再确认旧资源是否可清理。

实例图片与预期不一致时，先检查母组件名和本地同名资源目录。只有取不到母组件名才回退到实例名，有母组件名但本地缺图时将按母组件名生成图片。相同资源名的普通图片仍共用一份，即使实例视觉有差异也不会自动分图。旧图不会自动改名或清理。需完整重启 Creator、重新读取设计后再导入。

选择「空节点」后仍看到原内容时，先核对 Creator 的运行版本，再检查外层是否手动设置了整层图片或引用了 Prefab。空节点只移除导入器管理的内容，手工子节点会保留。若待删除的已映射子节点带有手工脚本，需先移走脚本再重试。旧图片资产不会自动删除。

升级至 `1.0.78` 后，建议把 `figma-data` 和相应资源一起提交、备份、还原。历史 Meta 中的记录保留原样，迁移后可能已经过时。独立记录损坏时会阻断更新，应从同一版本恢复文件。请勿删除或重新生成原生 Meta。旧资源已有的节点缺失或手工改动不会通过更换记录目录自动修复。

Windows PowerShell 子进程若找不到 `Get-FileHash`，检查 `PSModulePath` 是否指向系统 WindowsPowerShell 模块目录。本次仅在当前命令进程内设置该目录。PowerShell 下用 `npm.cmd run deploy:local -- -VerifyOnly` 透传参数，并核对命令回显包含 `-VerifyOnly`。本机的 `npm.ps1` 会吞掉分隔符，导致预期的仅暂存操作实际执行完整部署。

`1.0.77` 将新项目的图片资源目录默认设为 `assets/figma-importer/texture`。升级后看到原目录时，检查面板第 3 步保存的项目设置。

`1.0.76` 起，旧版强制 ScrollView 类型按「自动」处理。普通 Figma 容器按当前设计属性生成；此前已导入的实例需重新导入，才能用现有增量逻辑更新旧的滚动辅助层。

`1.0.75` 起，「更多设置」在第 3 步默认展开，便于核对本地目录和字体映射。若打开就折叠，先确认 Creator 已完整重启并加载新版扩展。

公共 List 间距取选中节点自身的固定自动布局间距。没有固定值时使用模板默认值。导入结果若提示间距无法同步，核对清单所选 Prefab 的 List 组件、轴向设置和原生属性覆盖。若整个 Manager 已被覆盖，插件会提示冲突，需要在实例上确认现有设置。

| 公共 List Prefab | 组件与间距字段 |
| --- | --- |
| `CommonCustomList` | 根节点 `CommonCustomListView.space`，按列表主轴 |
| `CommonCustomListEx` | 根节点 `CommonCustomListViewEx.spacing`，按列表主轴 |
| `CommonListViewGrid` | 根节点 `CommonListViewGrid.spacingX` 和 `spacingY`，分别对应水平和垂直 |
| `CommonListAdapter`、`CommonListAdapter2` | 根节点脚本 `viewManager.spacing`（主轴）和 `layoutManager.spacing`（独立交叉轴） |
| `PopupSelectRewardList`、`PopupItemInfoList` | 直接子节点 `node_icon` 的 `cc.Layout.spacingX` 和 `spacingY`，两个 AJ 模板当前都为横向 Layout |

`1.0.73` 的 AJ 导入中，`Panel.prefab` 的 `Frame 1` 在场景里读到并应用 `spacingX=38`，保存重开后恢复为模板的 `40`。原因是脚本属性的实时赋值缺少原生实例覆盖记录。升级到 `1.0.74` 后重新导入，再核对保存重开的值。

`1.0.72` 修复节点下拉框展开时偶尔立即关闭的两条面板刷新路径：节点名编辑失焦提交，或重复的异步空闲通知。预览加载完成只刷新图片状态。

公共 List 节点的导入方式显示「生成」。核对具体绑定时查看「公共 List 预制体」二级下拉框。

用 Frame 链接生成输出 Prefab 时，最外层 Frame 对应宿主 Prefab 的根身份。公共 List 可在该 Frame 内选模块进行原位替换。选中宿主根进行替换时，预检会提示改选 Frame 内的节点。

公共 List 若预检报路径不存在或 AssetDB 尚未就绪，核对二级下拉框所选 Prefab 在项目 `assets` 下的原路径，并等待 Creator 识别资源后重试。插件按清单路径查找，同名资产无法代替缺失路径。

### prefab 描述/参数引用的匹配、尺寸和更新边界（1.0.68）

- 推荐在主组件 Description 独立行写 `prefab=CommonItemIcon`（兼容冒号分隔），不需要隐藏图层。INSTANCE 只读取 componentId 精确匹配的组件元数据描述；COMPONENT 可用自身描述或同 ID 元数据，直接组件集可用自身/同 ID 描述，但不继承给变体或实例。普通说明行、FRAME/TEXT 描述及同名图层不触发，描述多值冲突拒绝解析。
- 旧组件属性 `prefab`（或其 Figma ID 后缀键）必须为有效 TEXT；实际值及组件定义默认值仍优先，显式空值禁用引用且不回退描述。要恢复普通节点流程，应移除描述标记并移除旧有效参数，或用旧 TEXT 的显式空值关闭，然后重新读取再导入。
- Figma Invalid assets 若由未绑定的 prefab TEXT 属性引起，迁移时先写描述，再删除未使用的旧属性；保留空属性并不能启用描述引用。跨文件库需发布并由使用方文件接收更新，再重新读取设计。插件不额外查询未发布描述；旧文档会话和旧批量条目不会自动刷新，批量需移除重加。
- 名称匹配采用 NFKC、大小写不敏感及可选 `.prefab` 后缀；仅排除本次明确输出 URL/来源绑定/pending UUID，不排除整个输出目录。这样源组件与本次同名外层输出可以重复导入，真正多个可用同名来源仍拒绝。
- 解析后的引用名称规范化（空白清理、NFKC、大小写不敏感）后以 popup 开头的实际引用，优先按 Figma 未旋转宽高×全局导入倍率设置实例根宽高，PopupCell、PopupWhatever 同样命中，不再额外叠加母组件 ratio。判断不读取 Figma 节点显示名或脚本继承；未触发引用的节点及源 Prefab 资源不改写。创建选项显式关闭 autoAdaptToCreate（类型声明指按 2D/3D 选择组件），不把该选项当作尺寸控制依据。
- 普通引用 INSTANCE 的 `ratioX=instance.size.width/mainComponent.size.width`、`ratioY=instance.size.height/mainComponent.size.height`，两轴允许不同；主组件定义自身用 `1×1`。只用未旋转 size，不用旋转后的页面包围盒。母组件先查当前文档，远程定义按 component key → getComponent 元数据 → `meta.file_key/node_id` 定位，不能把组件集或同名节点当作实际母组件。这个远端请求只用于缩放几何，不用来补取未发布描述。
- 各节点 ratio 放在各自 SceneNodeSpec，不写入共享 PrefabAssetSpec；源 Prefab authored Scale 从 `assetManager.loadAny` 返回的 `asset.data` 只读取得并复制 x/y/z。最终 Scale XY=authoredScale XY×ratio XY×importScale，Z 和源镜像保留；普通引用的根 UITransform 宽高不改写，不依赖引擎宽高反推 Figma 倍率。
- 母组件缺失、无权限、零尺寸、ratio 无效或源 Scale 无法读取时，保持当前 Scale 并提示，不猜倍率、不回退绝对尺寸 fit。首次与复用均重算，缓存只在单次导入内有效，不从上次实例 Scale 累乘；提示回传 main/review/batch。源 UI/Scale 及内部组件不改写。
- 原生 Scale override 的保存与重开、loadAny 源数据隔离和源文件字节保持已有独立证据，见 `docs/evidence/prefab-scale-creator387.md`；其中旧 fit 函数仅产生测试 Vec3，不能作为新母组件 REST 解析/倍率链路的真机端到端证据。
- 来源记录丢失、附件 instance ID 改变、手工嵌套实例或旧受管节点包含未知业务组件时拒绝认领/删除；按报告原因处理后重试，不按节点名称猜归属。
- 原生创建必须提供 `type: cc.Prefab`，否则 Creator 会解除原关联。隔离 Creator 3.8.7 的创建、尺寸覆盖、保存及重开证据见 `docs/evidence/prefab-reference-creator387.md`。用户业务脚本与最终画面仍需在升级后实际导入验收。
- 描述和参数都只选择现有 Cocos Prefab；引用后跳过 Figma 节点视觉和内部子树，不自动改写引擎源 Prefab。Figma 库主组件内部更新与 Cocos 源模板更新是独立步骤，不把本入口称为跨文件内部同步。

### 指定本地目录有同名资源却仍另建（1.0.64）

1.0.61 的 Figma 切片优先实现将有效切片的 localMatch 强制清空，导致指定目录明明存在同名资源也生成输出；Tiled 原先也不查同名本地目录。现在先复用指定目录已有项目内 SpriteFrame，保留原 UUID/像素/边距，不修改素材库；仅未命中时走原生成流程。外部素材无项目 UUID，仍必须复制/导入，不等同于项目内直引。

### 字体映射经常需要重新指定（1.0.64）

资产索引暂缺已保存 URL 时，浏览器会将没有对应 option 的 select.value 变为空；旧 readSettings 先删所有当前字体映射，使修改其他设置也可能永久清掉它。补齐已保存 URL 的占位选项并保留未渲染 family，逐项保存显式选择；空字符串专门保留“不映射”，resolveFonts 跳过它。

### 隐藏图层导入设置（1.0.64）

默认 true 保持旧行为；false 忽略源 visible=false 及其后代，不因 opacity=0 排除节点。它不会编辑 Figma 源文件或本地已烘焙 PNG；可见平铺对源节点的必要依赖仍可准备。关闭后重导会按既有规则清理不再出现的受管子节点，手工内容保护不变；跳过整个隐藏 Frame 不删除旧 Prefab。Section 祖先隐藏也计入，Frame 独立链接仅依据接口返回的根/子树可见性。

### 输出目录位于本地素材搜索目录时切片导入失败（1.0.63）

1.0.61 新增的目录重叠拦截把可写输出与本地搜索范围混为一谈；当用户将输出本身列为搜索目录，或选择其父目录用于检索时，所有有效三/九宫都会报“该目录位于指定本地素材库中”并中断。该限制过严，1.0.63 已删除。

以显式 `assetFolder` 作为可写目标，源库是否包含它不影响导入；仅输出范围外素材只读。旧版临时可从本地目录列表移除输出本身/其祖先搜索项，不删除任何图片或 Meta；新版无需此操作。实际任务失败后可重试失败项；未批量修改项目设置或现有资源。

### 任务已完成仍反复提示等待后才能修改列表（1.0.62）

通过延迟 `activate-batch-item` 并在激活时拒绝 `sync-batch-items` 可确定复现：删除当前活动 Frame 的事件先发起下一项激活，后同步新列表，出现一次忙碌错误；随后激活完成但后续操作仍因缓存的 `batchSyncError` 直接失败。主进程导入/激活/预览均有 `finally` 释放锁，此问题不应通过强行清锁处理。

修复将最新列表同步安排在自动切换之前，并统一在切换/读取/导入前等待同步与预览，对旧失败重新提交当前最新列表一次。失败仍阻止继续并显示真实错误；不无限重试、不无条件清错。升级并完整重启 Creator 后需重新添加界面；实际导入未结束时仍正常互斥。

独立的面板关闭重开边界：关闭面板不取消已发出的主进程预览，立即重开可能短暂遇到仍在执行的旧预览；旧异步回调的生命周期隔离仍待完善。本次不通过清除主进程锁绕过它，也不宣称已修复全部关闭重开时序。升级使用完整重启 Creator 加载新实例。

### Figma 切片被旧边距/关闭配置覆盖（1.0.61）

此前有效 Figma 几何仍可被旧 `nineSlice:false` 取消，且本地/输出/shared 资源在切片分析前直接返回旧边距。现在主进程/面板统一切片优先，同名组选择首个有效切片来源，用原图缓存或 Figma 生成到输出，避免本地与普通同名资源抢先。多个同名有效定义相互矛盾时保留第一个并解释，不创建变体；跨界面同名按各项重新应用定义。

1.0.60 的短过渡扩边已按用户最新要求撤销。当前按原 Figma 分界直接缩中心，中心非重复像素不再触发跳过，原尺寸像素一致性不再是前提。坏画布、无效倍率、旋转/翻转、特殊 PNG 与元数据失败仍按原保护恢复完整图或降级，不能把错误坐标强行写成切片。

### 识别为九宫但中心没有缩小（1.0.60）

检查“九宫资源最小化”记录与资源复用来源。`1.0.59` 中此算法与上一版相同；实际样本的中心带在原分界内侧仍有 2 px 过渡，因此严格重复检查选择保留完整 PNG，并非批量入口漏执行。`1.0.60` 在有限范围内将过渡保留到固定边缘，剩余完全重复区域才缩小；复杂图案、渐变或超过预算的过渡仍可合理跳过。

输出目录已有同名图且未刷新时会直接复用。替换扩展、完整重启 Creator 后，在第 3 步“更多设置”开启“强制刷新资源”重新导入，以生成本次小图和新边距。指定本地素材目录的同名资源仍优先直引并跳过最小化；不要把升级安装当成已经改写现有 PNG/Prefab。实际 Creator 重新导入与最终渲染需在安装新版后验收。

### 批量会话与报告边界（1.0.59）

队列最多 100 个 Frame，仅在当前插件主进程会话恢复；完整重启或项目切换后重新添加。报告保留最近 32 份，历史只能查看，重新导入目标可生成可修改报告。已完成项和已写入图片不会因停止/后续失败自动回滚。安全暂停后应检查目标及保存状态，再决定重试或继续。跨界面同名图片按项目约定共用。

Section 展开外层 Frame，不拆内部布局 Frame、组件或实例内 Frame；子 Section / Group 继续收集。隐藏内容和复杂效果的 Figma 渲染限制沿用原逻辑。同名 Prefab 组件替换仍属后续规划，本次不实现。

### 同名资源逐节点准备造成多余开销（1.0.58 修正）

1.0.57 曾以可能存在同名异图为前提，逐节点导出并比较内容/配置，还通过全项目 Meta 索引核验来源映射。用户于 2026-10-19 明确“同名必定同资源”，上述相同性验证不适用于本项目。1.0.58 恢复普通 PNG/IMAGE/渐变按名称提前合组及跨阶段共用，未命中已有资源时仅处理第一份；原有资源名称优先、实例属性和必要切片/改色检查保留。旧变体文件与 Meta 不自动清理，普通导入按名称引用。完整 476/476 项回归与分发检查通过，Creator 视觉验收待执行。

### 冻结协议逐字节回归在 Windows 失败（1.0.56 修复）

全局 `core.autocrlf=true` 曾将 manifest 锁定的全部 12 个 LF 文件检出为 CRLF，导致第一项 canonical-json.ts 哈希校验失败。逐一验证发现仅 CRLF→LF 即可恢复原始 12 个 SHA-256；新增精确路径 `.gitattributes` 强制这些文件 `text eol=lf`，并将当前副本按原始字节恢复。逐字节门禁及 manifest 不变，不在测试中忽略换行或接受多套哈希。新增测试保证每个 manifest 文件有明确的 LF 规则；后续新增锁定文件须同步维护规则。

不修改用户全局 Git 配置，也不影响其他源文件或项目资产。下方历史版本记录中的“唯一失败”保留为当时事实，本问题自 1.0.56 起已修复。

### 全新导入也提示“保存后节点或组件内容已变化”（1.0.55）

该检查比较同一次导入保存前后的快照，与旧文件是否删除无关。旧 refreshReviewAfter 将完整 nodes JSON（仅排除运行时节点 UUID）直接比较，文字/布局延后更新宽高等几何差异也导致只读。1.0.55 改为按稳定节点/组件标识逐项核对；仅导入收尾允许几何变化并报告前五项，采用保存后快照建立新的严格清理基线。非几何属性、结构、管理归属和资源引用变更仍拒绝；等价 UUID 编码、对象/属性枚举顺序不应触发误报，真实节点顺序仍保护。

原始日志未保存字段差异，不能反推 02:24:14 那次具体变化；后续阻断会给出最多五项具体节点/组件/字段差异及前后值。仍无法证明的变化继续只读，不按名称猜测替换对象、不忽略组件增删、不关闭引用保护。正常几何同步在报告提示中可见，不主动修改 Prefab、资产或引擎设置。真实 Creator 重导入尚待验收；报告生成后的手动几何修改依然会使删除前严格校验失效。

### 资源对比列表点击后回到顶部（1.0.50 修复）

旧回调 `this.selected = asset.id; this.render()` 会清空并重建 `.review-content`，导致内层 `.review-resource-list` 的 scrollTop 和 DOM 焦点丢失。点击改为原位更新各行 selected/aria-pressed，并只替换右侧详情；每次切换递增预览序号，避免旧请求覆盖新资源。重复点击当前资源直接返回。筛选、搜索、翻页仍允许列表重建。

### 资源定位累积多选（1.0.49 修复）

Creator 的 `Editor.Selection.select('asset', uuid)` 会追加资源选择。导入报告的定位按钮现在先 `clear('asset')` 再 `select`，每次只保留目标资源；不清除场景节点选择，也不触发资源删除/报告确认。

### 导入对比触发 `Since v3.6…mask…` 警告（1.0.48 修复）

原因是旧快照代码对所有组件试读 `color`，Mask 兼容接口每次读取均会调用 `warnID(9007)`；一次存在性判断加 RGBA 四次读取导致“一条＋重复四次”。1.0.48 将 Mask 从通用属性采集分支分离，只记录当前支持的遮罩属性与实际 Sprite 的资源引用。颜色采集只允许 Sprite/Label/RichText/Graphics，并缓存 getter 返回值；不关闭控制台警告、不删除或修改 Mask。重新加载插件后需重新导入生成快照；先前的控制台记录需自行清空。

此修复不代表已解决 Tiled 缓冲区超限或报告编辑目标校验，它们仍为独立待处理事项。

### 12.1 `The plug-in main process failed to load. Cannot find module 'uuid'`

`1.0.34` 起，仓库直接版本化完整 `dist`，正式下载内容不需要安装依赖或本地构建。若仍出现该错误，说明 Cocos 正在加载旧插件副本、旧扩展注册路径或不完整的历史压缩包，而不是当前构建：

1. 完整退出 Cocos Creator；
2. 删除或在扩展管理器中移除重复的旧插件目录和提交号临时目录；
3. 确认唯一保留目录含 `package.json`、`dist/main.js`、`dist/scene.js`、`dist/panels/default/index.js`、`static` 与 `i18n`；
4. 重新打开项目并启用插件，检查 `package.json` 版本与面板 `runtimeCompatible` 是否一致。

开发者修改 TypeScript 后仍必须执行 `npm run build` 并把更新后的 `dist` 一并提交；使用者直接下载正式仓库时不执行 `npm install`。

### 12.2 矢量不可见或出现 `cc.Graphics` 冲突

检查：

- 面板动作是否为“PNG Sprite”；
- 输出目录是否生成对应 PNG 和 `.meta`；
- Scene Script 是否为最新 `dist/scene.js`；
- 节点是否同时残留 Sprite 和 Graphics，场景脚本应先移除生成组件；
- Figma Images API 是否返回有效 PNG URL。

### 12.3 导入时提示保存当前 Prefab

Frame 链接会先切换到其来源绑定的目标 Prefab，再开始任何节点写入。导入前打开的场景或其他 Prefab 不再创建临时节点，也不会被插件保存。如果目标 Prefab 本身已脏，插件会直接提示先保存并停止：

- 确认提示中的资源是否就是本次目标 Prefab，并先手工保存；
- 完整重启 Cocos 以加载最新插件版本；
- 检查控制台是否出现“目标 Prefab 尚未安全打开”或 UUID/fileId 不匹配；
- 检查是否仍有旧版扩展目录/旧 `dist` 被 Cocos 加载。

### 12.4 多次导入出现顶层残影

历史原因是旧版流程先在当前场景创建临时根，再调用私有 `scene:create-prefab`，节点选择缓存或异常中断会留下不可选中的编辑器残影。`1.0.29` 起 Frame 链接在任何建树前先打开并验证目标 Prefab，已完全移除当前场景临时根和 `create-prefab` 路径；多次导入不会再向原场景产生新残影。旧版本已经遗留的节点或编辑器绘制缓存不会被新流程越权修改，需在层级面板删除一次或重新打开场景清除。

### 12.5 资源 URL 超时 `等待 Cocos 资源导入超时`

检查 `db://assets/...` 是否位于项目 `assets` 内、目标目录是否可写、Asset DB 是否完成导入。PNG/SVG 写入后必须等待 Asset DB 返回 UUID，不能直接假设文件已可用。

### 12.6 字体显示为默认字体

字体映射填项目内字体资源的下拉项，不填操作系统绝对路径。插件扫描 `ttf/otf/fnt/woff/woff2`，自动匹配失败时手动选择 `db://assets/...` 字体资源。

### 12.7 导入后文字锚点或 Position 改变

`1.0.84` 起左上对齐的换行文字锚点为 `(0, 1)`。锚点变化时 Position 会随之改变，验收时比较原文字框的边界和对齐点。已有界面需完整重启 Creator，重新读取设计并按「生成」增量导入。「更新」保留已有文字锚点，切换为「空节点」时恢复中心锚点。

### 12.8 文字节点偏移或高度异常

`Label.Overflow.NONE` 会按实际字体度量重算 UITransform，不能同时把同一 Label 的宽高锁死为 Figma 文本框。Cocos 3.8.7 的 TTF 排版器还会在 `NONE` 下强制设置 `wrapping = false`，因此 `enableWrapText` 不能恢复自动折行。

当前导入标准（2026-12-21 更新，覆盖历史版本的行高、固定框和描边补偿策略）

- 按 Figma 框初始化尺寸，再设置文本样式和映射字体，由 Cocos 排版器决定最终尺寸；不再强制恢复框尺寸，不再添加描边边距或字号最低高度补偿；
- `Label.fontSize` 与 `RichText.fontSize` 不乘导入倍率，并按 Figma 属性面板的显示精度最多保留两位小数；内部 `17.8873233795166` 在面板显示为 `17.89` 时写入 Cocos `17.89`，Figma `18` 与 `24.5` 仍分别写入 `18` 与 `24.5`；
- `textAutoResize = WIDTH_AND_HEIGHT` 使用 `Overflow.NONE`、关闭自动换行；`HEIGHT` 和 `NONE` 均使用 `Overflow.RESIZE_HEIGHT`、开启自动换行；不使用 `CLAMP`、不缩小字号、不添加省略号。旧 Scene 数据缺少该字段时退回自动宽度；Figma 解析器缺省值仍为固定尺寸 `NONE`；
- CRLF、CR、U+2028、U+2029 统一转换为 `\n`，只有实际包含 `\n` 才判定为多行；
- `textPlacement` 统一处理水平、竖直对齐和文字锚点。水平缺失或 `JUSTIFIED` 按左对齐，竖直缺失按顶部对齐。自动宽度 Label 强制竖直居中。显式换行和空文本不改变锚点规则。
- `source/scene.ts` 的 `applyTextSize` 按最终字号统一计算 `lineHeight = fontSize × 1.5`。字号 17.89 对应行高 26.835，缺省字号 16 对应行高 24。Figma 的自动、固定、百分比行高和导入倍率均不参与计算。已有界面需在完整重启 Creator 后重新导入文字样式，只更新变换的节点保留旧值。
- TTF Label 的 UITransform 高度约为 `(显式行数 + 0.26) × lineHeight`（再叠加描边扩展），是 Cocos 的 `BASELINE_RATIO` 度量结果，不代表节点位置发生偏移；BitmapFont 使用另一套度量路径。

固定宽度文本由 Cocos 按导入宽度自动折行，不再根据框高猜测换行，也不提示用户强制插入换行符。字体度量差异仍可能导致与 Figma 的实际折行位置不同。描边外观继续保留，仅移除插件自行扩框的处理；RichText 保留原有 `maxWidth` 排版，不再做导入后的尺寸回写。

### 12.9 字体资源正确但字形仍有差异

位置补偿只能保证 Cocos 实测文字相对 Figma 布局框的中心或左上基准一致。严格字形还原还要求项目字体文件与 Figma 的字体家族、字重和样式一致。当前字体映射以 `fontFamily` 为键，同一家族多个字重需手动选择最合适的项目字体；Cocos 3.8.7 的 TTF/SystemFont 路径不会应用 `Label.spacingX`，Figma `letterSpacing` 只有 BitmapFont 或自定义逐字排版方案才能严格还原。

### 12.10 `Cannot set property view of #<ScrollView> which has only a getter`

该错误来自旧版插件给只读的 `ScrollView.view` 赋值。`1.0.83` 已停止自动生成滚动层。迁移时读取 `ScrollView.content` 节点，以定位旧的受管视口。

### 12.11 带 `list` 名称的普通容器整体偏移半宽/半高

`1.0.83` 中 `list_`、`scroll_`、`clipsContent` 和 Figma 滚动方向均不会自动生成滚动层。增量导入会清理有归属的旧 `view/content`、`__FigmaContent` 辅助层。手动选用的公共 List 保留原生关联和内部组件。

### 12.12 结构化资源节点为何自动变成 PNG 整层

智能模式把 `img_hongbao_bg_mini`、`panel_reward_bg` 这类至少包含两个 ASCII 段的严格 `snake_case` 名称视为潜在设计素材边界，但不再因“出现任意一个非结构化直接子层”就整体收口。当前只有同时满足以下条件才会自动 PNG 整层：

- 不是导入根节点，也不是受保护的 panel/list/layout/button/view/content 或显式滚动容器或 Layout；
- 所有有效可见直接子层均为非结构化命名；
- 整棵候选子树中没有 TEXT、结构化名称、运行时语义、手动 Export 或三/九宫等独立边界；
- 子树至少包含一个真实视觉内容。

隐藏、完全透明和零面积子层不参与判断。`panel_view` 内即使存在 `Ellipse 1`，只要同时存在结构化或运行时语义子节点，也必须保留可编辑层级。若节点确实是纯视觉杂乱子树，最终 kind 才收口为 Sprite（Button 保留 Button + Sprite），不会生成空 Layout 或 ScrollView。

### 12.13 Figma 手动 Export 为何自动变成 PNG 整层

Figma 节点的 `exportSettings` 为非空数组，表示设计者明确把该节点当作可导出的资源边界。对非 `TEXT` 节点，智能模式因此默认选择“PNG 整层”并抑制其设计子树；这条显式意图规则不受节点显隐、结构化命名、是否为导入根节点或是否声明滚动方向限制。隐藏节点仍会准备资源并导入，但 Cocos 节点为 Inactive；文字仍导入为可编辑 `Label`，缺失、空数组或非数组 Export 设置不会触发。

插件不会照搬 Export 条目的输出细节。JPG/PNG/SVG/PDF、文件名后缀以及 SCALE/WIDTH/HEIGHT 约束都只用于确认“人工设置过 Export”；实际资源固定走 PNG，并使用插件导入倍率，默认 `1`。因此 Figma 中的 @2x、固定宽度或固定高度不会导致 Cocos 资源被二次缩放。

### 12.14 Round-trip 开发门禁

导出端 handoff、manifest 与 golden fixtures 已镜像并逐文件校验。Round-trip 现为独立 production 路径：完整文件 REST 读取强制 `plugin_data=shared`，严格解析 managed root/header/chunks/node/resource metadata/visualManifest，生成 Canonical F；再以 Prefab UUID 经 AssetDB 定位原资产，按稳定 node/component fileId 生成 Canonical C，最后执行五类 scalar leaf 的 B/F/C Diff3。

P0 Writer 选择 Raw Prefab Copy-on-write，只修改 `_lpos.x/y`、`UITransform._contentSize.width/height`、经 PaintProjection 与 AssetDB 双重证明的 `_spriteFrame.__uuid__`。事务包含 opaque one-use token、Figma version/Prefab/meta/ledger generation 二次校验、排他锁、exact backup、prepare journal、原子 replace、reimport、semantic preserve post-audit、字段级 baseline 推进、receipt 与失败 rollback。启动恢复只清理 owner bytes 完全匹配且 PID 已不存在的 stale lock。

Round-trip 区域与普通导入按钮保持代码隔离；首次 Pair 只建立 genesis ledger，不改 Prefab。自 `1.0.38` 起该区域通过模板功能开关暂时隐藏并设为不可交互，主进程接口、协议实现、测试夹具和已有同步数据均保留，普通 Figma → Cocos 导入不受影响。`.cocos-figma-sync` 位于项目根且不进入 AssetDB，插件不自动修改用户 `.gitignore`。当前代码级实现候选已完成；真实 Creator 3.8.7/Figma Desktop 证据未归档前仍不能标记 G2。

### 12.15 自动折叠与运行时语义的边界

- 单图片、单文字和 Button 背景提升只在父子边界严格同框、边界已知、无旋转/缩放/镜像，且父节点视觉与运行时行为均安全时执行；不满足条件时保留原层级，不冒险折叠。
- Figma 无法自动推断项目自定义 Cocos 脚本、事件绑定和业务运行时组件；这类能力仍需项目模板、后处理或 Cocos 内手动配置。
- `Ellipse 1` 等默认命名节点可能是真实视觉，也可能只是设计占位。插件不会按名字自动删除；不应进入 Prefab 时必须在节点策略中显式选择“忽略”。
- 空的 `txt_*` Frame 可作为可编辑文字占位，但无法仅凭 Figma 数据可靠判断应使用 Label 还是 RichText；RichText 默认需要在节点类型中手动选择，选择结果会按 `fileKey + nodeId` 恢复。
- Cocos 3.8.7 的 RichText 只接受 TTF/OTF 字体资产；若其字体映射指向 `.fnt` BitmapFont，导入会给出明确错误并回滚该次构建，避免生成运行时无效组件。BitmapFont 仍可用于普通 Label。
- 本轮仍遵循“不自动生成 `cc.Widget`”的既有约束；目标 Prefab 中已有的 Widget 或自定义组件不能作为 Figma 自动推断结果。

## 13. 测试与质量门禁

`1.0.84`（2026-12-21）完整 `npm test` 803/803 通过，包括 Cocos 和 MCP 的构建与分发检查。场景测试从锚点、宽高、缩放和旋转反推原文字框中心，并检查数字变长时固定边、自动布局、折叠文字、隐藏文字、渲染组件切换、更新变换和增量导入。

`1.0.83`（2026-12-17）完整 `npm test` 797/797 通过，含构建和 Cocos、MCP 分发检查。`node scripts/verify-batch-ui.js` 的 650px、420px 面板检查和 `git diff --check` 均通过。覆盖滚动方向、普通容器、隐藏层、椭圆平铺、旧版组件延迟移除、视口改名、手工脚本保护和公共 List 引用内部组件保留。

`1.0.82`（2026-12-17）完整 `npm test` 790/790 通过，含构建及 Cocos、MCP 分发检查。测试覆盖编号属性、自定义属性、多属性、空值回退、等号保留、重复实例复用和节点名。用实际构建对 AJ 项目三个带前缀的文件名做只读匹配，全部在 `assets/textures` 找到对应原图。未修改业务资产或在 Creator 实际导入。

`1.0.81`（2026-12-17）完整 `npm test` 787/787 通过，包含 Creator 与 MCP 构建、分发检查。覆盖文件及节点响应、Section 拆分、整层 PNG、单图片实例、母组件名缺失与空白、同母不同名、同实例名不同母组件、目录分隔符、本地和输出资源复用、三/九宫、独立平铺子图及手动改名。`node scripts/verify-batch-ui.js` 的 650px、420px 面板回归通过。模拟 Figma 和 Creator 接口，未在业务工程实际导入。

`1.0.80`（2026-12-17）完整 `npm test` 781/781 通过，含 Creator 与 MCP 构建及分发检查。解析与模拟场景测试覆盖忽略 Figma 行高、缺省和小数字号、0.5/1/1.5/2 倍导入、单行和多行文本、增量复用 Label 后按新字号更新行高。未在业务工程实际导入。

`1.0.79`（2026-12-14）完整 `npm test` 780/780 通过，含 Creator 与 MCP 构建及分发检查。用 `node scripts/verify-batch-ui.js` 在 650px、420px 宽度检查编译后的面板，验证空画框预览、切片切换、批量界面隔离和提交内容。测试使用模拟的 Creator 和 Figma 接口，未在业务工程实际导入。

`1.0.78`（2026-12-14）完整 `npm test` 760/760 通过，含 Cocos 和 MCP 构建及分发检查。临时工程覆盖新建、旧记录迁移、清空本地绑定后重导、初次创建和保存后写入失败恢复、异源及损坏阻断、图片复用与清理备份、目录边界。AJ 工程只读检查中，77 份历史记录均可解析，75 个现存 Prefab 的根 fileId 全部匹配。按保存后完整审计，8 个全部匹配，67 个原有记录与部分节点或组件已不一致，另有 2 份旧 Meta 没有对应文件。未修改这些资源，未在运行中的 Creator 执行实际导入。

`1.0.77` 本轮验证状态（2026-12-04）：完整 `npm test` 744/744，覆盖默认图片路径和已保存路径。Cocos 和 MCP 分发检查、真实浏览器面板回归通过。AJ 扩展已同步，核对 68 个运行文件哈希。

`1.0.76` 本轮验证状态（2026-11-26）：完整 `npm test` 743/743，Cocos 和 MCP 分发检查及真实浏览器面板回归通过。测试覆盖下拉选项、旧覆盖保留其它设置、自动识别及 MCP 查询与更新类型。AJ 扩展已同步并核对 68 个运行文件哈希。

`1.0.75` 本轮验证状态（2026-11-18）：完整 `npm test` 741/741，Cocos 和 MCP 分发检查通过。`node scripts/verify-batch-ui.js` 验证第三步默认展开、手动收起再展开和 650/420px 面板布局。AJ 现有扩展已同步，`deploy:local -- -VerifyOnly` 核对 68 个运行文件哈希。

`1.0.74` 本轮验证状态（2026-11-18）：完整 `npm test` 741/741，Cocos 和 MCP 分发检查通过。用 AJ 源资产核对 7 个模板的字段路径和归属。在隔离 Creator 3.8.7 工程中，普通脚本字段与嵌套 Manager 字段在保存重开后保留 `38/17`，缺值回源的后续保存重开为 `40/6`，源 Prefab 和 Meta 哈希一致。AJ 扩展已同步并核对 68 个运行文件哈希，项目原 `Panel.prefab` 待用户重启 Creator 后重新导入验收。

`1.0.73` 本轮验证状态（2026-11-18）：完整 `npm test` 736/736，Cocos 和 MCP 分发检查通过。验证固定值和零、缺值、原始数值、网格与 Adapter 轴向、实例复用恢复模板默认及源数据只读。AJ 现有扩展已同步，`deploy:local -- -VerifyOnly` 核对 68 个运行文件哈希。AJ 的实际验收发现间距未保存，见 `1.0.74`。

`1.0.72` 本轮验证状态（2026-11-18）：完整 `npm test` 725/725，Cocos 和 MCP 分发检查通过。覆盖导入方式优先、PNG 资源恢复、List 记忆和重开恢复，以及改名、进度通知和预览完成时下拉控件身份保持。已同步 AJ 现有扩展，`deploy:local -- -VerifyOnly` 核对 67 个运行文件哈希。

`1.0.71` 本轮验证状态（2026-11-18）：完整 `npm test` 720/720，已确认公共 List 使用「生成」文案。已同步 AJ 现有扩展，`deploy:local -- -VerifyOnly` 核对 67 个运行文件哈希。

`1.0.70` 本轮验证状态（2026-11-18）：完整 `npm test` 720/720，Cocos 和 MCP 分发检查通过。覆盖实例原位命名、宽高、旧外层清理、重开后的身份复用、切换和保存文件审计。已更新 AJ 现有扩展，`deploy:local -- -VerifyOnly` 核对 67 个运行文件哈希。业务工程实际导入待重启后验收。

`1.0.69` 本轮验证状态（2026-11-18）：完整 `npm test` 709/709，Cocos 和 MCP 分发检查通过。覆盖二级选择、缺选拦截、切换恢复、跨 Frame 保存、精确路径及同名隔离、实例宽高和资源跳过。已同步 AJ 现有插件目录，`deploy:local -- -VerifyOnly` 确认 67 个运行文件哈希一致。业务项目导入待重启后验收。

`1.0.68` 本轮验证状态（2026-11-16）：完整 `npm test` 693/693，含类型、清理构建与 Cocos/MCP 分发检查；AJ 工程 66 个运行文件部署及 `-VerifyOnly` SHA-256 校验通过。新增回归覆盖完整文件及 nodes 元数据、同文件/跨文件实例精确 ID、组件集不继承、旧 TEXT 优先与空值禁用、冲突拒绝、Section/Frame 拆分及旧 Popup/Scale 行为。真实 Figma 库发布、使用方接收更新与用户业务工程导入尚需现场验收，不以既有原生 Prefab 探针替代。

标准命令：

```bash
npm run build
npm test
```

`npm test` 会先构建 TypeScript，再运行 `tests/*.test.js`。当前覆盖：

- Figma URL 和 node id 解析；
- 多页面文档解析和缺失边界保护；
- 节点动作、矢量/基础形状 PNG 策略和安全 Layout 降级；
- 结构化命名识别、全非结构化纯视觉子树 PNG 收口、语义保护、旧 merge/svg 动作归一和面板选项；
- Figma Export 标记解析、显式 PNG 整层边界、根节点/滚动容器 生效，以及隐藏节点统一策略、Inactive 状态、TEXT/空 Export 优先级；
- 嵌套 PNG 边界的动作恢复与后代抑制重算；
- 三宫/九宫候选与真实边界；
- Figma 三/九宫原边界优先、中心含渐变/Alpha 差异时按定义缩小、固定角保留、三宫轴/倍率、源图缓存验证、同名切片源优先及失败恢复；
- PNG/SVG、渐变和本地同名资源；
- 字体匹配；
- Cocos Sprite、椭圆平铺遮罩、公共 List 和 Prefab 根布局，以及普通 Sprite 的 `TRIMMED`/`CUSTOM` 尺寸模式切换；
- 普通节点的中心锚点、滚动容器的普通布局、旧 `view/content` 的迁移及手工组件保护。
- Figma `size`/`relativeTransform` 到 Cocos 中心锚点的位置、尺寸和角度换算，包括 `PI → 180°` 与嵌套旋转父子坐标；
- 增量导入时 Mask/Graphics、Label/LabelOutline 的延迟销毁生命周期；
- 统一 import planner 的角色识别、单图片/单文字折叠、Button 背景提升、冲突时保守降级以及 `panel_view` 语义保留；
- 折叠 `SceneNodeSpec` 的子资源引用、`aliasFigmaIds`/`flattenBoundary` 生成和面板原因/警告摘要；
- Scene 中折叠别名共用 UUID、背景提升保留语义/手工兄弟、分层与折叠反复切换无残留或重复节点；
- Frame Prefab 来源哈希不泄露明文、最小 Prefab 序列化、独立来源记录与旧 Meta 兼容读取，以及 runtime UUID 全部变化后仍按 fileId 原地复用、改名、换父和保留手工脚本/子节点。
- RichText 可编辑占位和渲染组件互斥；节点策略/名称覆盖按 Figma file key 隔离、输入清洗、恢复与清空；
- 节点名覆盖写入 SceneNodeSpec、仅改名不改变策略，以及被改名子节点不会被自动折叠或本地资源母节点提升吞并；
- 分层节点改为 PNG 整层时的旧映射子节点清理与手工子节点保留；
- 旧 ScrollView 直接改为 PNG 整层时的辅助层清理、手工节点迁移和旧 SceneSpec 兼容；
- 保留映射回填、节点恢复不重复、单根/多根双向切换及失败回滚；
- Token 加密和明文不落盘；
- 缓存哈希键不泄露 fileKey/nodeId；
- 下载即用分发门禁：主进程、Scene、Panel、模板、样式、语言包、本地 `require` 完整性、未随包分发的外部模块以及 `dist` Git 忽略状态；
- Round-trip 协议 hash/canonical/Geometry、Shared Data reader、Cocos identity reader、Diff3、ledger、事务、资源 proof、精确回滚与启动恢复。

已发布基线：`104` 项测试通过（截至 2026-08-21）。其中原有 `68` 项单向导入回归保持通过，新增 `36` 项覆盖 Round-trip 协议、读取、Creator fixture、Diff3、ledger、事务与恢复。

`1.0.64` 代码级回归（2026-10-26）：完整 `npm test` 596/596 通过，包含 Cocos/MCP 清理重建、类型检查与分发门禁。覆盖本地切片/Tiled 原 UUID 与文件不变、外部素材导入、字体映射跨设计/Frame/重开保留、显式空值、隐藏层资源/SceneSpec/MCP/批量一致。真实编译面板浏览器验证缺失字体 option、手动不映射、隐藏开关默认/过滤/恢复、既有批次交互与 650/420px 布局，全部通过；Creator 最终渲染待升级后验收。

`1.0.63` 代码级回归（2026-10-26）：完整 `npm test` 554/554 通过，Cocos/MCP 清理构建、类型检查与分发门禁通过。目录重叠测试覆盖输出本身作为第 2 搜索项、搜索根包含输出、搜索目录被显式选为输出；最后一项直接调用 `AssetWriter.write` 在临时文件上验证原 UUID、Figma 边距、无关 Meta 保留及输出外 PNG/Meta 字节不变，仅模拟 AssetDB I/O，未修改真实项目素材。普通复用与目录顺序回归保持。

`1.0.62` 代码级回归（2026-10-26）：完整 `npm test` 552/552 通过，含 Cocos/MCP 清理重建、类型检查及分发检查。新增 7 项面板回归覆盖慢激活与同步互斥、切换/读取/导入恢复、重试仍失败时阻断、仅清对应旧错误、预览与快速变更串行、删空列表。真实编译面板 650/420px 浏览器检查通过，新增确定性延迟激活下先同步后切换、恢复配置与再次导入。

`1.0.61` 代码级回归（2026-10-26）：完整 `npm test` 545/545 通过，含 Cocos/MCP 清理重建、类型检查及分发门禁；真实编译面板 650/420px 浏览器检查包含来源优先锁定与忽略后再启用，全部通过。两张实际 PNG 只读试算 124×58→32×41，原边距与固定角一致，PNG/Meta/Prefab 哈希不变；不对拉伸区宣称像素无损，Creator 最终显示待重新导入验收。

`1.0.60` 代码级回归（2026-10-26）：完整 `npm test` 533/533 通过，包含 Cocos/MCP 清理构建、MCP 类型检查与分发门禁。九宫定向测试 41/41；两张实际资源只读还原校验 RGBA 差异为零，未改写项目资源。Creator 3.8.7 重新导入后的最终渲染待安装新版验收。

`1.0.28` 代码级回归（2026-08-26）：TypeScript 构建通过；除冻结副本逐字节校验外的 `146` 项测试全部通过。完整 `npm test` 为 `146/147`，唯一失败是 Windows 工作树把旧 Round-trip 冻结源文件从 LF 检出为 CRLF，导致 manifest 的原始字节 SHA-256 不匹配；本版本未修改该协议、manifest 或冻结文件，也未放宽逐字节门禁。真实 Cocos Creator 3.8.7 连续导入仍需实机验收，不能以 Node 模拟测试替代。

`1.0.29` 代码级回归（2026-08-26）：TypeScript 构建通过；Prefab 同步与 Scene 定向测试 `64/64` 通过。完整 `npm test` 为 `163/164`，新增测试全部通过；唯一失败仍是上述未修改的 Round-trip 冻结文件 CRLF 原始字节哈希差异。真实 Creator 的 AssetDB/Prefab 编辑模式边界仍需实机验收。

`1.0.30` 代码级回归（2026-08-26）：TypeScript 构建通过；节点名与导入规划定向测试 `15/15` 通过。完整 `npm test` 为 `166/167`，本版本新增测试全部通过；唯一失败仍是未修改的 Round-trip 冻结文件 CRLF 原始字节哈希差异。面板内联输入与根 Frame 改名后的 Prefab 移动仍需在真实 Cocos Creator 3.8.7 中验收。

`1.0.31` 代码级回归（2026-08-26）：TypeScript 构建通过；Parser 与 Scene 几何定向测试 `63/63` 通过。完整 `npm test` 为 `169/170`，新增的 180° 旋转、未旋转本地尺寸和嵌套父级局部坐标测试全部通过；唯一失败仍是未修改的 Round-trip 冻结文件 CRLF 原始字节哈希差异。既有 Prefab 需要重启插件后重新导入才能更新，真实 Cocos Creator 3.8.7 的视觉结果仍需实机验收。

`1.0.32` 代码级回归（2026-08-26）：TypeScript 构建通过，Scene 定向测试 `57/57`；完整 `npm test` 为 `169/170`。Label 描边宽度、Content Size 对称扩张和中心位置回归通过；唯一失败仍是未修改的 Round-trip 冻结文件 CRLF 原始字节哈希差异。既有 Prefab 需要重新导入才能更新文字框宽度。

`1.0.33` 代码级回归（2026-08-27）：TypeScript 构建通过；分析器、导入规划与 Scene 定向测试 `99/99` 通过。完整 `npm test` 为 `173/174`，隐藏文字、隐藏父子树、显式 Export、三/九宫及折叠边界回归全部通过；唯一失败仍是未修改的 Round-trip 冻结文件在 Windows CRLF 检出下产生原始字节 SHA-256 差异，本版本未修改或放宽该门禁。真实 Cocos Creator 3.8.7 仍需验证隐藏父子节点在 Prefab 编辑模式中的显隐切换和连续重新导入。

`1.0.34` 代码级回归（2026-08-27）：清理后 TypeScript 构建通过，下载即用分发门禁通过；生成 `34` 个 `dist` 文件，主进程、Scene、Panel 和所有本地模块可解析，运行时仅依赖 Node 内置模块及 Cocos 提供的 `cc`/Electron，不需要 `node_modules`。完整 `npm test` 为 `173/174`，唯一失败仍是未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。

`1.0.35` 代码级回归（2026-08-27）：TypeScript 构建、分发门禁和 Scene 定向测试 `59/59` 通过；完整 `npm test` 为 `174/175`。新增文字框高度下限、描边上下对称扩张和中心位置不变回归；唯一失败仍是未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。

`1.0.36` 代码级回归（2026-08-27）：TypeScript 构建、分发门禁及三/九宫相关定向测试 `100/100` 通过；完整 `npm test` 为 `177/178`。候选默认启用、显式关闭、SpriteFrame border 写入回读和 Scene `SLICED` 路径均有回归；唯一失败仍是未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。

`1.0.37` 代码级回归（2026-08-27）：TypeScript 构建、分发门禁及 Sprite 尺寸模式定向测试通过；完整 `npm test` 为 `182/183`。普通 Sprite 的 Figma 目标尺寸等于 SpriteFrame `originalSize` 时保持 `TRIMMED`，透明像素裁剪不会误判为缩放；发生等比缩放时按裁剪尺寸同比例调整并转为 `CUSTOM`，非等比缩放保留目标尺寸，三/九宫与 Tiled 始终使用 `CUSTOM`。唯一失败仍是未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。

`1.0.38` 代码级回归（2026-08-27）：面板 Round-trip 卡片从初始 HTML 即隐藏并通过 `inert`、`aria-hidden` 和强制 CSS 规则禁止交互，避免面板加载闪现或留下空白；底层 Round-trip 实现未删除。模板功能开关回归、TypeScript 构建与分发门禁通过；完整 `npm test` 为 `183/184`，唯一失败仍是未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。

`1.0.39` 代码级回归（2026-08-27）：修复三/九宫薄中心带被坐标聚类吞并的问题；Figma 实例 `img_yushi_line` 的 `437×294` 纵向三宫（`115 + 1 + 178`）正确得到 `top=115`、`bottom=178`，1 px 中心行列的九宫同样通过。命名匹配但几何不连续的节点继续 PNG 整层导入但不自动启用切片。TypeScript 构建、分发门禁及定向测试 `38/38` 通过；完整 `npm test` 为 `185/186`，唯一失败仍是未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。

`1.0.40` 代码级回归（2026-08-27）：普通 Label 的 Content Size 高度无论 Figma 原框是否小于字号，都会在基础高度上下各增加一个 Cocos 实际描边宽度；基础高度仍取 `max(FigmaHeight, fontSize)`。中心锚点和位置保持不变，描边框向四周对称扩张。TypeScript 构建、分发门禁及 Scene 定向测试 `64/64` 通过；完整 `npm test` 为 `185/186`，唯一失败仍是未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。

`1.0.41` 代码级回归（2026-08-28）：当 `absoluteRenderBounds` 确实超出 `absoluteBoundingBox` 时，节点 PNG 改用 Figma 视觉边界导出；Cocos 原节点继续保留原尺寸、位置、层级和旋转，仅在内部创建反向抵消累计旋转的 `__FigmaOverflowVisual` Sprite 承载扩展画布。普通图片、原图填充、本地资源、三/九宫和 Tiled 仍走原有几何边界路径；视觉边界使用独立缓存变体，不污染旧缓存。TypeScript 构建、分发门禁及定向测试 `92/92` 通过；完整测试 `190/191`，唯一失败仍是未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异，真实 Creator 3.8.7 视觉仍需实机验收。

`1.0.42` 代码级回归（2026-08-28）：修复 Creator 3.8.7 将插件新写入的图片按 `Texture` 导入时，插件因一直等待不存在的 SpriteFrame 而误报 30 秒超时。资源写入器现在先确认基础图片导入完成，再自动把 Meta 类型切换为 `sprite-frame` 并重新导入；随后继续应用原三/九宫或 Tiled 元数据。Tiled 仍保持不裁剪、不进图集、边界清零和 `Sprite.Type.TILED`，不改变其尺寸与显示路径。构建、分发门禁及资源/Scene 定向测试 `74/74` 通过；完整测试 `191/192`，唯一失败仍是未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。

`1.0.43` 代码级回归（2026-08-28）：有效隐藏的纯 IMAGE 填充节点不再交给 Figma 节点渲染接口，因为隐藏祖先会让该接口返回透明 PNG；插件改为根据 `imageRef` 下载原图。仅无描边、无特效、无圆角、单个可见 IMAGE 填充的 Rectangle，以及与其等大的无视觉单层包装节点进入该路径，避免改变复杂裁剪、效果和布局语义。原图使用独立缓存键与版本，旧透明缓存不会继续命中。构建、分发门禁及定向测试 `123/123` 通过；完整测试 `192/193`，唯一失败仍是未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。

`1.0.44` 代码级回归（2026-08-28）：三/九宫连续边界计算失败不再中断导入，节点改用相同整层 PNG 并以 `Sprite.Type.SIMPLE` 创建；SpriteFrame border 保存、重新导入或回读失败时同样返回已生成的普通 SpriteFrame。降级原因随导入结果返回，完成进度与面板 Toast 显示降级数量。图片下载失败或 SpriteFrame 本体缺失仍保持阻断。TypeScript 构建、分发门禁及定向测试 `108/108` 通过；完整 `npm test` 为 `194/195`，唯一失败仍是未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。

`1.0.45` 代码级回归（2026-09-03）：`Label.fontSize` 与 `RichText.fontSize` 不再乘导入倍率，并按 Figma 面板精度最多保留两位小数；导入倍率为 `2` 时，内部值 `17.8873233795166` 写入 Cocos `17.89`，Figma `24.5` 仍写入 `24.5`。Scene 定向测试 `67/67`、TypeScript 构建及分发门禁通过；完整 `npm test` 为 `195/196`，唯一失败仍是未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。

## 14. 发布与版本策略

1. 修改 `source`、`static`、脚本或测试；
2. 更新 `package.json` 与 `package-lock.json` 版本；
3. 执行 `npm run build`，先清空旧 `dist`/`mcp-dist`，再生成当前源码对应的 Cocos 产物与 MCP 单文件 bundle；
4. 执行 `npm run verify:distribution` 与 `npm test`，确认所有入口存在、没有未分发的运行时模块，并确认 `dist` 不再被 Git 忽略；
5. 提交时必须包含完整 `dist` 与 `mcp-dist/server.js`；Cocos 扩展可直接安装，AI 客户端用 Node.js 18+ 直接运行 MCP bundle，无需分发 `node_modules`；
6. 在实际 Cocos Creator 3.8.7 项目重启插件验证；
7. 更新本文档的变更记录；
8. 提交中文变更说明，并将同一个当前分支提交推送到两个指定 Git 远端；两个远端都成功才算发布完成。

版本递增原因：Cocos 可能继续加载旧主进程；版本变化可让面板检测到主进程/面板不一致并提示重启。

### 14.1 双远端推送规则

- 后续用户要求“推送”“传 Git”或发布时，必须把同一个提交分别推送到两个指定 Git 地址，不得只推一个远端后宣称完成；
- 远端地址与凭据仅保存在本地 Git 配置中，不得写入项目源码、测试、README 或知识库；
- 推送前读取本地远端配置，向两个已配置远端推送后分别验证目标分支均已接收同一提交。

## 15. 设计决策记录

| 决策 | 原因 | 当前结论 |
|---|---|---|
| Token 不写明文 | 避免项目、日志和缓存泄露 | `TokenVault` + safeStorage/会话内存 |
| MCP 使用 stdio + 本地鉴权 IPC | AI 客户端与 Cocos 主进程生命周期独立，且不能开放网络端口或任意 Creator RPC | 单文件 MCP Server 通过项目绑定描述符发现 Named Pipe/Unix Socket；随机 authToken、固定白名单和帧大小限制 |
| MCP 节点改名合并现有策略 | name-only 写入若走默认校验会意外变成 `generate/auto/explicit:true` | 按目标 ID 原子式 read-merge-write，保留所有策略字段；根改名需显式确认 |
| 文本不导出切图 | 保留 Label 可编辑性 | TEXT 始终 `generate` |
| 动态文字按对齐设置锚点 | 数字和文案长度变化时保留对齐边或中心 | 用原设计框补偿坐标，保持首次定位和重复导入一致 |
| 矢量不使用 Graphics | 任意 Figma 路径无法被简单 Graphics 准确表达 | 矢量/基础形状 PNG + Sprite |
| Frame 链接生成 Prefab | 用户希望复制链接即得到独立 Prefab | 最外层 Frame 为根，自动打开 |
| 不读取 Cocos 选中节点 | 避免导入到错误场景/Prefab或产生残影 | 普通导入固定 Canvas 根 |
| Frame Prefab-first + fileId 增量同步 | runtime UUID 会在重开后变化，临时场景根会污染当前场景 | 先创建/打开/握手目标 Prefab；同源复用资产 UUID，节点按 PrefabInfo.fileId 原地更新 |
| 同名资源复用首个命中 | 避免后缀泛滥和重复资源 | 确定性查找，不追加随机名 |
| ScrollView 使用标准三层结构 | 与 Cocos 常用结构兼容 | ScrollView → view → content，三层均为中心锚点 |
| ScrollView 自动识别使用已知滚动枚举 | 误判会改写层级和坐标 | Figma 横向、纵向或双向滚动枚举触发自动映射 |
| 仅收口全非结构化纯视觉子树 | 单个默认命名装饰层不足以证明整个容器没有运行时结构，激进收口会误伤 `panel_view` | 非根严格 snake_case 容器只有在全部有效直接子层均非结构化、子树无可编辑/运行时边界且确有视觉内容时才 PNG 整层 |
| 用统一规划器表达语义与折叠 | 分散在分析器、面板和 Scene 的重复推断容易产生显示与实际导入不一致 | `NodeImportPlan` 统一输出角色、原因、最终类型和折叠来源，三端消费同一结果 |
| 安全提升视觉子层 | `img/txt` 包装层和 Button 背景应减少无价值层级，但不能破坏坐标、组件或增量更新 | 满足几何/变换/组件约束才折叠；`aliasFigmaIds` 与 `flattenBoundary` 保证分层↔折叠可逆且不留残影 |
| 节点覆盖按设计文件持久化 | RichText、忽略占位和项目业务类型无法完全由 Figma 自动推断 | 只保存用户显式修改，并按 `fileKey + nodeId` 隔离和恢复；用户覆盖优先于自动规划 |
| Figma 手动 Export 作为显式资源边界 | 设计者已明确声明节点应整体输出，继续拆分会违背设计语义 | 非 TEXT 节点默认 PNG 整层，隐藏节点同样准备资源但导入为 Inactive；根节点和显式 ScrollView 也生效，格式、后缀和尺寸约束不改变插件 PNG/倍率策略 |
| 隐藏状态与导入策略分离 | Figma 隐藏只表达初始运行状态，不代表节点、资源或子树可以丢弃 | 隐藏层继续走文字、图片、矢量、Export、三/九宫和本地资源统一逻辑，生成节点写入 `active=false`；自动折叠和同名母资源提升不得吞掉独立隐藏边界 |
| 隐藏纯 IMAGE 直接下载原图 | Figma 节点渲染接口在节点自身或祖先隐藏时会返回透明 PNG，即使内部 IMAGE 填充本身可见 | 仅对视觉等价的纯 IMAGE Rectangle/等大单层包装按 `imageRef` 下载原图；复杂效果、描边、圆角、裁剪与多子层继续走原渲染路径 |
| 有效三/九宫识别即默认启用，失败可降级 | 只看 Rectangle 数量会把无效几何送入切片执行链；边界失败若阻断会让一个可用整图拖垮整个 Prefab | 按三段/九格拓扑验证连续边界；成功时写入 border 并使用 `SLICED`，计算或 Cocos 元数据回读失败时保留整体 PNG、使用 `SIMPLE` 并报告警告，图片本体失败才阻断 |
| 普通 Sprite 原生尺寸优先使用 TRIMMED | 所有图片无条件写成 `CUSTOM` 会丢失 Cocos 对裁剪后原生尺寸的语义，但用裁剪矩形判断缩放又会把透明像素误判为尺寸变化 | 普通 SIMPLE Sprite 先应用 `TRIMMED`，以 SpriteFrame `originalSize` 判断是否缩放；未缩放保留 TRIMMED，等比缩放按裁剪尺寸同比例转 CUSTOM，非等比缩放使用目标尺寸；SLICED/TILED 固定 CUSTOM |
| 超边界视觉使用隔离 Sprite | `use_absolute_bounds=true` 会按几何框裁掉外描边/阴影，直接扩大原节点又会破坏已有坐标、布局和运行时引用 | 仅当 `absoluteRenderBounds` 超出几何框超过 `0.5 px` 时使用视觉边界 PNG；原节点几何不变，内部 `__FigmaOverflowVisual` 负责扩展尺寸、中心偏移和累计旋转抵消；切片、平铺、本地资源保持旧路径 |
| 仓库下载后可直接拖入 Cocos，并可直接连接 MCP | 插件使用者不应理解 TypeScript 构建流程；缺失产物会让主进程或 AI 连接失败 | `dist` 与 `mcp-dist/server.js` 纳入版本控制；分发门禁验证 Cocos 入口和 MCP 脱离 `node_modules` 加载，`node_modules` 继续不分发 |
| 只保留一个 PNG 整层动作 | `merge` 与容器 `render` 的请求、缓存、资源和 Scene 结果完全相同 | 面板删除“合并子树”；旧 `merge/svg` 输入兼容归一为 `render` |
| 不自动导入 Widget | 避免 Constraints 适配组件改变已还原的绝对位置 | 导入后由用户在 Cocos 中手动配置 |
| 不安全 Auto Layout 降级绝对布局 | 防止 Layout 重排破坏视觉 | 保留 Node + 几何位置 |
| 旋转使用 `relativeTransform` 并以度数写入 Cocos | Figma 页面包围盒已经包含旋转，原始角度值直接传给 Cocos 会把 `PI` 错当成约 `3.14°` | 使用未旋转 `size`、父级局部矩阵和中心点换算；普通 180° 与嵌套旋转不再产生二次包围盒误差 |
| Round-trip 使用 Raw Prefab Copy-on-write | 需要逐字段 patch，同时机器化证明脚本、未知组件和结构保持不变 | 完整 pre/post/rollback projection；仅 Creator 3.8.7 可 Apply，真机证据完成前不称 G2 |
| Round-trip 面板暂时关闭但不删除实现 | 当前优先稳定单向导入，同时保留后续恢复双向能力 | 模板功能开关设为关闭，卡片隐藏且不可交互；主进程消息、协议、ledger 与测试继续保留 |

## 16. 变更记录

### 2026-12-21 · `1.0.84` · 文字按对齐方式确定锚点并补偿坐标

- 为保持动态数字和文案的对齐位置，`source/scene.ts` 统一推导 Label 和 RichText 的对齐与锚点。自动宽度 Label 的 Y 为 0.5。按原框和局部变换计算坐标，保留 1.5 倍行高和已有换行规则。普通非文字节点和引用 Prefab 内部组件维持原逻辑。
- `npm test` 803/803 通过。未在业务项目执行实际导入。完整重启 Creator 后，用「生成」重新导入文字，核对所用字体的实际排版及动态文字的固定边。
- `git diff --check` 通过。已用 `npm.cmd run deploy:local` 备份旧版并同步至 AJ 工程，`npm.cmd run deploy:local -- -VerifyOnly` 复核 69 个运行文件的 SHA-256 全部一致。

### 2026-12-17 · `1.0.83` · 停用容器绘制、裁剪与自动滚动

- 项目容器无需在导入时绘制填充、描边或裁剪。分析器、面板、主进程和 MCP 统一采用普通容器规则，由用户手动选择公共 List 预制体。场景脚本只为椭圆平铺图片创建辅助 Mask 和 Graphics。
- 旧 Prefab 正常增量导入时按记录清理旧组件和滚动层，等待延迟销毁后再记录组件 ID。保留手工子节点。替换为公共 List 前先检查旧辅助层，遇到手工脚本停止更新。仅同步变换时保留旧组件。
- `npm test` 797/797 通过，两种宽度的面板回归通过。只读核对 AJ 的 `CrossArenaMainView`，8 个 Mask 和 10 个 Graphics 均有归属记录。未改写项目资源，尚未在 Creator 内重新导入验收。
- 已执行 `npm.cmd run deploy:local`，备份旧版并同步到 AJ 工程。`npm.cmd run deploy:local -- -VerifyOnly` 独立核对 69 个运行文件，SHA-256 全部一致。完整重启 Creator 后重新读取设计并正常增量导入。

### 2026-12-17 · `1.0.82` · 修正 Figma 变体的图片资源名

- 上版直接使用母组件完整名称，导致变体的属性键进入图片名。保留组件集 ID，在图片匹配和输出时提取变体值。完整测试 790/790 通过，三份项目样本均匹配成功。
- 已用 `npm.cmd run deploy:local` 同步 AJ 工程，`-VerifyOnly` 核对 69 个运行文件的 SHA-256 全部一致。原有三张图片仍被 `CrossArenaMainView.prefab` 引用，未清理或替换。重新导入后需在 Creator 核对分隔线与宝箱的显示效果。

### 2026-12-17 · `1.0.81` · 实例图片按母组件名查找和保存

- 为避免同一个母组件因画框里的实例改名而重复生成图片，解析并保留组件名称。图片优先使用母组件名，无法取得时保留原实例名。同步修改面板说明。场景节点名、手动命名、Prefab 引用和增量同步身份沿用原逻辑。
- 完整 `npm test` 787/787 及两种宽度面板回归通过。已执行 `npm.cmd run deploy:local` 同步到 AJ 项目，使用 `-VerifyOnly` 独立核对 69 个运行文件的 SHA-256 一致。已有资源不做批量迁移，实际界面视觉待 Creator 重启并重新导入后确认。

### 2026-12-17 · `1.0.80` · 文本行高统一为字号的 1.5 倍

- 按用户要求统一导入行距。移除 `parseTextStyle` 的像素行高读取和缺省 1.2 倍计算，`Label` 与 `RichText` 按同一规则写入字号和行高。保留换行、对齐、描边和字体映射设置。
- 完整 `npm test` 781/781 通过。已用 `npm.cmd run deploy:local` 同步 AJ 项目插件，`-VerifyOnly` 确认 69 个运行文件的 SHA-256 一致。未操作业务资产。行高变化可能影响引擎自动排版后的文本框高度，需要在 Creator 中核对实际字体效果。

### 2026-12-14 · `1.0.79` · 手动选择空节点

- 在「调整节点」的「导入方式」里逐节点选择「空节点」。默认策略和预设不自动选择该选项。沿用既有节点覆盖的保存范围，MCP 支持按节点显式设置和查询 `empty`。
- 面板保留节点名输入和画框预览。导入规划、资源收集、Prefab 预检和场景脚本均跳过原内容与子树。增量导入清理旧生成组件、旧折叠别名和受管后代，保护手工内容及源 Prefab。
- 完整 `npm test` 780/780 和浏览器面板验证通过。已同步至 AJ 工程扩展目录，`npm.cmd run deploy:local -- -VerifyOnly` 复核 69 个运行文件的 SHA-256 一致。未操作 AJ 业务资产，完整重启 Creator 后再导入。

### 2026-12-14 · `1.0.78` · 插件同步记录移至项目根目录的 figma-data

- 主进程、Prefab 同步、图片写入和导入结果检查共用独立存储。保留原生 UUID、增量映射、引用实例、误覆盖保护和中断恢复，停止在资源 Meta 新增或更新插件字段。
- 首次使用旧记录时按需迁移，不批量清理项目资产。完整 `npm test` 760/760，AJ 扩展已同步并以 `-VerifyOnly` 独立核对 69 个运行文件的 SHA-256。业务资产仅做只读样本检查。部署后运行中的 Creator 仍报告 1.0.77，需完整重启再导入。

### 2026-12-04 · `1.0.77` · 默认图片存放到 texture 子目录

- 将图片资源的默认路径设为 `figma-importer/texture`，已有项目继续使用其保存的路径。

### 2026-11-26 · `1.0.76` · 移除手动 ScrollView

- 删除节点类型里的 ScrollView 选项，统一主进程和 MCP 的手动类型校验。旧覆盖迁移到自动类型，查询仍能报告自动识别的结果。

### 2026-11-18 · `1.0.75` · 更多设置默认展开

- 设置折叠区初始打开，保留原生手动切换。摘要只显示本地目录和字体映射的数量。

### 2026-11-18 · `1.0.74` · 持久化公共 List 间距

- 在有固定 Figma 间距时记录精确的实例属性覆盖。复用实例时按模板恢复缺值并清理对应的旧覆盖，保留其他实例属性记录。

### 2026-11-18 · `1.0.73` · 公共 List 读取 Figma 固定间距

- 解析显式横、纵和网格间距，向所选 List 的关联实例应用数值，缺省值按源模板恢复。

### 2026-11-18 · `1.0.72` · 导入方式优先

- 面板、插件主进程和 MCP 统一以导入方式决定公共 List 是否生效，切换 PNG 时保留预制体设置供生成模式恢复。
- 改名和重复空闲通知保留当前节点下拉框，避免刷新时打断选择。

### 2026-11-18 · `1.0.71` · 恢复公共 List 导入方式的通用文案

- 节点树和属性面板共用「生成」显示；公共 List 原位替换沿用现有类型和资源选择。

### 2026-11-18 · `1.0.70` · 公共 List 实例原位替换

- 原生关联实例承接原节点的名称、几何和层级位置。新增直接实例身份记录及保存审计，重导入可从旧版外层结构迁移。

### 2026-11-18 · `1.0.69` · 公共 List 预制体替换

- 实现节点类型和二级下拉选择、持久化、批量导入与 MCP 策略表示。沿用原生 Prefab 预检及关联流程，实例根按源节点框体适配，并在资源准备前截断原 Figma 内容。

### 2026-11-16 · `1.0.68` · 组件 Description 标记引用现有 Prefab

- 变更：新增独立行 `prefab=CommonItemIcon` / `prefab:CommonItemIcon` 描述入口，无需为 prefab TEXT 参数建立隐藏图层；旧有效 TEXT 优先，空值禁用不回退。
- 原因：用户只需识别组件并关联引擎已有 Prefab，未绑定 TEXT 属性会触发 Figma Invalid assets，添加隐藏节点增加维护负担。
- 影响模块：parser/DocumentSession 元数据归一及对应回归；单节点、完整文件和批量共用 prefabName，原资源预检、UUID、Popup/Scale 和内部保留语义保持。
- 已知限制或迁移：实例只接受 componentId 精确描述；组件集描述不向变体/实例继承；不额外抓取未发布描述。先填写描述再删除未使用的旧 TEXT 属性，发布库并由目标文件接收后重新读取；旧批量条目移除重加。该入口不自动同步引擎源 Prefab 内部。
- 验证命令/结果：`npm test` 693/693，含完整构建、类型与 Cocos/MCP 分发检查；`npm.cmd run deploy:local` 和 `npm.cmd run deploy:local -- -VerifyOnly` 通过，66 个运行文件 SHA-256 一致。旧 1.0.67 完整备份保留于忽略目录 `node_modules/.local-deploy/backup-20261116-120601-e3ee97`。
- Cocos/Figma 实机验证：本轮库发布、目标文件接收更新和业务工程导入未宣称通过；既有 1.0.65/1.0.67 原生探针的证据范围不变。

### 2026-11-13 · `1.0.67` · Button ZoomScale 1.15 与 Figma 母组件倍率

- 最终验证：完整 `npm test` 683/683，构建和分发检查通过，指定扩展目录 1.0.67 的 66 个运行文件部署哈希一致；源码、测试和内部文档未部署到引擎目录。
- 生成或设置的 Button 使用 SCALE、ZoomScale 1.15，duration 0.1 保持；不扫描修改引用 Prefab 内部 Button。
- 普通参数 INSTANCE 的 Figma 实例/真正母组件未旋转 size 各轴比值乘源 authored Scale，再乘全局 importScale。允许 X/Y 倍率不同，保留 Z/镜像，普通实例根宽高不改；主组件定义自身按 `1×1`。
- 支持当前文件母组件及远程 component key → getComponent 元数据 → `file_key/node_id` 定位。缺失、无权限、零尺寸等情况保持当前 Scale 并提示，不猜引擎比例或回退绝对尺寸 fit；提示进入 main/review/batch。
- ratio 只存每节点 SceneNodeSpec，禁止改共享 PrefabAssetSpec；全局导入倍率独立参与最终计算。源 UI/Scale 只读并复制数值，缓存仅限单次导入，首次/复用均从源重算不累乘。Popup 前缀仍优先写 Figma 宽高，不额外叠加母组件 ratio。
- 保留 1.0.66 历史条目。独立 Creator 3.8.7 已验证 `_lscale` 覆盖保存/重开及源 Prefab/Meta 哈希保持，证据见 `docs/evidence/prefab-scale-creator387.md`；旧探针 fit 函数只用于产生测试 Scale，不将该结果称为新 Figma 母组件 REST 算法真机端到端验收。

### 2026-11-13 · `1.0.66` · Popup 参数引用按前缀调整宽高

- 按用户更正，将尺寸触发条件扩展为 `prefab` TEXT 参数值规范化后以 popup 开头，包含 PopupCell、PopupWhatever；NFKC、空白和大小写处理与现有 Prefab 名称匹配一致。
- 保持作用域为本次实际引用的参数节点；本版当时其他普通引用保持模板尺寸，后由 1.0.67 增加 Figma 母组件各轴倍率。不以节点显示名或脚本继承判断，不修改无参数节点或源 Prefab 文件。重复导入、实例归属及资源剪枝继续使用已有流程。
- 同步修正 README、MCP 说明、当前边界说明及历史尺寸描述，区分本次条件回归和 2026-11-12 的原生创建/尺寸保存探针。本次未重跑 Creator 真机探针，业务最终画面仍需升级后导入验收。
- 验证与部署：完整 `npm test` 651/651，Cocos/MCP 类型、构建及分发门禁通过；1.0.66 已同步用户指定扩展目录，64 个运行文件 SHA-256 核对一致。源码、测试及内部文档未部署到引擎目录；更新后完整重启 Creator、重新读取并导入生效。

### 2026-11-12 · `1.0.65` · prefab TEXT 参数复用原生 Prefab

- 用户指定后续每次更新同时部署 `D:\projectAJ\client\trunk\extensions\figma-importer-cocos`，该目录只留运行部分。新增 `AGENTS.md` 持久维护约定和 `scripts/deploy-local.ps1`（`npm run deploy:local`）：先暂存、备份，再在精确路径内更新/清除旧开发文件，并逐文件 SHA-256 校验；失败尝试恢复备份。当前同步维持 1.0.65，不额外改变运行功能版本。
- 新增参数解析、资源只读预检、原子树资源剪枝、SceneSpec 引用和面板引用说明；单项/MCP/批量共享同一逻辑。
- 新增稳定外层定位节点和原生关联实例，schema1 可选附件身份、重复引用命名空间、保存链接审计及引用清理保护；重导/切换/删除不认领未知手工实例。
- 尺寸策略已在 1.0.66 按用户更正为 prefab 参数值的 Popup 前缀：命中时按 Figma 宽高设置实际实例根；本版当时其他普通引用保持原尺寸，现按 1.0.67 的 Figma 母组件各轴倍率规则处理。不按脚本继承判断，不改源 Prefab。
- 按锁文件完整性恢复了失效 Junction 指向的 esbuild、MCP SDK 和 zod 本地开发依赖，没有升级依赖版本。
- 真机：独立 Creator 3.8.7 验证了原生 type 参数、定位节点下创建、源关联/实例 ID、根位置与尺寸覆盖的保存和重开，源模板保持。未导入或改写用户业务项目。
- 最终验证：完整 `npm test` 649/649，Cocos/MCP 类型、构建和分发检查全部通过；`git diff --check` 通过。用户实际画面需替换扩展、完整重启 Creator、重新读取并导入后验收。

### 2026-10-26 · `1.0.64` · 同名本地引用、字体映射保存及隐藏图层开关

- 修复有效切片/Tiled 绕过指定同名本地目录，原 UUID/像素/边距优先复用；缺少可用 SpriteFrame 时不另建替代，未命中资源继续原生成规则。
- 修复缺失字体选项导致已保存映射被空值覆盖，逐 family 保存、跨 Frame/设计保留，记住显式不映射。
- 新增默认开启的 importHiddenLayers，资源/SceneSpec/面板/MCP 统一隐藏子树策略；Section 隐藏祖先继承、批量隐藏根跳过和全隐藏恢复入口保持一致。
- 验证：完整 `npm test` 596/596，Cocos/MCP 类型、构建和分发检查全部通过；真实编译面板 650/420px 浏览器检查覆盖字体暂缺引用保留/不映射/跨 Frame、隐藏开关过滤与恢复、现有停止/重试与慢切换顺序。未改写真实项目资源或字体配置，实际 Creator 显示待升级后验收。
- 迁移：完整重启 Creator。目录和字体设置按项目保留；隐藏选项缺省 true，重新导入后才应用到已有受管节点，整个隐藏 Prefab 文件不自动删除。

### 2026-10-26 · `1.0.63` · 允许显式输出目录与本地搜索目录重叠

- 移除有效 Figma 三/九宫的目录重叠阻断。输出本身也是搜索目录、或输出位于搜索根内时，继续按 Figma 原边界生成到该输出路径。
- 不改变 AssetWriter 的目标生成、格式选择、原 UUID 核验与完整图恢复，也不将本地匹配路径变成写入目标；输出范围外 PNG/Meta 保持只读。普通资源本地优先不变。
- 验证：替换旧目录重叠阻断回归为三类允许写入的场景，包含真实 AssetWriter 临时文件写入与原 UUID/Meta 保留；定向 24/24，完整 `npm test` 554/554 和 Cocos/MCP 构建分发检查全部通过。只读审查确认写入目标仍来自输出 URL。
- 迁移：替换扩展并完整重启 Creator，重试失败项；无需移动/删除资源或更改目录配置。

### 2026-10-26 · `1.0.62` · 修复界面列表持续忙碌误报

- 修复删除当前 Frame 时激活下一项与列表同步争用主进程操作锁的顺序；先提交最新列表再激活。
- 将切换/读取/导入的列表就绪检查统一，旧同步异常会在已有请求完成后重新保存最新列表一次；成功继续，失败阻止，不清主进程锁。
- 恢复成功时，仅清除与上次同步错误文本一致的错误横幅/提示；健康同步保留其他实际错误。当前已激活 Frame 也经过列表恢复检查，避免旧快速返回跳过恢复。
- 验证：新增 7 项回归，完整 `npm test` 552/552、Cocos/MCP 构建及分发检查全部通过；真实编译面板 650/420px 浏览器校验覆盖慢激活、同步前置、移除后配置与再次导入。只读复核未发现本次新增循环等待或同步争用。
- 不改变实际导入互斥、停止、保存与资源处理规则；Figma 三/九宫原定义优先继续生效。升级后完整重启 Creator 并重新添加界面。

### 2026-10-26 · `1.0.61` · 以 Figma 三/九宫定义为最高优先级

- 有效切片按源几何统一启用，优先于旧关闭状态、自动策略和同名资源旧边距；面板共享规则、解释来源并锁定切片开关，仍支持显式忽略。
- `compactSlicePng` 直接以原边距缩定义的中心，移除重复像素条件及自动扩边。固定角、模式/轴与倍率保持；保留异常 PNG、无效画布、Meta 失败及原图恢复保护。采样拉伸区域不宣称逐像素还原。
- 有效切片使用完整原图缓存/Figma 导出写输出，指定素材库不改写；单界面同名组首个有效切片优先，其他同名实例共用；普通及无有效几何的资源复用规则保持。
- 验证：完整 `npm test` 545/545、Cocos/MCP 构建/分发门禁及真实面板浏览器 650/420px 检查全部通过，独立复核未发现本次行为错配。更新既有回归以验证新优先级，补旧小图缓存、同名先普通后切片、IMAGE/渐变共用及素材库写入阻断。
- 实际样本只读 PNG 试算两张均 124×58→32×41，原边距与固定角保持；PNG/Meta/Prefab 哈希不变，不包含项目素材或私有来源标识。
- 迁移：替换扩展、完整重启 Creator 后重新导入；有效切片无需额外强刷即可重算，强刷仍用于重新下载完整源图。安装本身不重导项目，真实 Creator 最终渲染待验收。

### 2026-10-26 · `1.0.60` · 九宫短边缘过渡保留及中心最小化

- 修复中心带含窄边缘过渡时完全跳过缩小：将每侧最多两逻辑像素（按倍率取整、至少一物理像素）的过渡保留到固定端帽，同步扩大输出边距，仅裁掉其余严格重复的完整行/列；两轴独立判断。
- 写入异常与小图边距确认失败均恢复完整源图及原始边距；诊断新增原/新边距，恢复时清除调整记录。资源名称复用、本地目录优先、缓存、节点尺寸与批量行为不变。
- 新增 14 项合成回归覆盖各侧过渡、三宫、2 倍倍率、单轴超预算、渐变和 Alpha 保护，以及两类原边距恢复；定向测试 41/41 通过。
- 验证：完整 `npm test` 533/533 通过，Cocos/MCP 清理构建、类型检查及分发门禁通过；独立复核未发现像素保留或恢复错误。
- 两张实际 PNG 只读试算均为 124×58→36×43，按新边距还原原尺寸后 RGBA 完全一致，原项目 PNG/Meta/Prefab 哈希未改变。未将项目素材、来源标识或项目路径加入仓库。
- 迁移：完整重启 Creator，开启“强制刷新资源”重新导入以更新输出目录已有图片；显式本地资源仍复用。未自动重新导入项目；真实 Creator 视觉验收待升级后进行。

### 2026-10-23 · `1.0.59` · Section / Frame 批量导入与逐界面节点工作区

- 新增 batch-types.ts / batch-import.ts 及六个明确 Editor 消息，支持来源解析、激活、同步、恢复、串行执行、停止后续；旧单项和 MCP 协议兼容，图片、字号、切片、坐标算法不变。
- 面板按已确认方案加入列表与 Frame 标签，逐项编辑状态和共享设置分别保存，结果记录实际保存时的名称与路径；支持去重、冲突提示、失败策略、重试、继续。
- 报告按编号查看，历史只读，最新保留原清理门禁。新增来源规划、主进程集成和面板事件回归，覆盖来源一致、串行互斥、保存歧义暂停、停止/重试、报告保留、旧 MCP 兼容。
- 验证：完整 `npm test` 519/519 通过，包含 Cocos/MCP 清理重建、类型检查和脱离 node_modules 的分发门禁；18 项面板回归包含在全量中。`scripts/verify-batch-ui.js` 对真实编译面板执行 650/420px 浏览器点击与布局检查，覆盖切换保留、完整节点控件、停止/继续/重试和按编号只读报告，全部通过。`git diff --check` 通过。
- 迁移与限制：完整重启 Creator；会话列表不跨插件重启持久化，每批 100 项、报告最近 32 份，历史清理只读；真实 Creator / Figma 项目的外观、字体和资源显示仍需实际验收。

### 2026-09-13 · `1.0.56` · 修复冻结协议 Windows 换行回归

- 确认 12 个 manifest 锁定文件均仅因 CRLF 与原哈希不一致；恢复 LF 后全部匹配原始 SHA-256，不修改协议、manifest 哈希或原有逐字节测试。
- 新增 `.gitattributes` 精确路径规则固定 12 个文件为 LF；新增规则覆盖回归，避免以后新增冻结文件遗漏跨平台保护。不修改全局 Git 设置、其他工作区文件或导入逻辑。
- 验证：完整 `npm test` 353/353 全部通过，Cocos/MCP 构建与分发检查通过；12 个冻结文件分别在 Git autocrlf=true/false/input 的检出过滤下均匹配原始哈希（36 项检查）。`git diff --check` 通过，冻结文件相对 Git 原始内容无差异。
- 未提交或推送。

### 2026-09-13 · `1.0.55` · 保存收尾分级校验与差异诊断

- compareSavedReviewScene 按稳定身份核对节点结构和全部已记录组件属性；资源 UUID 等价表示规范化后比较，子资源后缀仍区分；拒绝空/重复标识、组件增删/替换、归属变化、资源丢失或替换及无效几何。
- 仅收尾阶段接纳几何更新，返回保存后实际快照及 saveAdjustments（计数、最多五项详情），在导入提示呈现。refreshReviewAfter 失败列出具体节点/组件/字段差异；不改变节点、组件、图片、Tiled 或容量设置。
- sessionFor 的严格指纹及项目/场景引用扫描、文件哈希、保存、备份、删除规则不变；报告生成后发生几何改动仍不允许按过期报告清理。
- 报告消费者/三九宫关联识别、清理槽位及场景外部引用扫描使用同样的 UUID 规范化，避免允许等价编码后漏掉真实引用或无法清空对应槽位。
- 新增保存几何接纳、确认后过期保护、外部引用保护、等价 UUID、真实引用变化、结构/属性风险、差异限长、完整报告回填测试；已有重载测试增加保存后几何变化与真实对象清理尺寸保留断言。
- 验证：导入检查定向测试 39/39，完整回归 351/352；唯一失败仍为冻结协议 canonical-json.ts 的既有 Windows CRLF 字节哈希校验。Cocos/MCP 构建和分发检查、真实编译面板无头浏览器检查及 diff 空白检查通过。
- 真实 Creator 重新导入尚待用户验收；旧日志无法确认具体字段，不声称已经复现该次快照。未提交或推送。

### 2026-09-13 · `1.0.54` · Tiled 图片像素承载实际尺寸，节点不再补偿缩放

- 新增 tiled-png：PNG 面积缩小/周期边界双线性放大，透明度加权避免透明 RGB 污染，保留 PNG 色彩元数据；非 PNG 通过 Creator Electron 解码。源/目标大小、倍率、位深和动画格式有边界检查，失败明确报错而不悄悄退回节点缩放。
- processTiled 在原图下载/缓存之后生成实际尺寸 PNG，按 requestedScale / sourceRenderScale 处理 IMAGE 与 PATTERN，避免已按倍率导出的 PATTERN 再缩一次；新绑定 tileScale=1。全局导入倍率仍参与图片尺寸，非整数像素取整并提示。
- 资源 key 增加 figma-visible-pixels-v1 和请求倍率，旧原图资产不被误复用，原下载缓存保持兼容且不写入缩小结果。普通 PNG、三/九宫和多填充/布尔节点原生 Tiled 排除条件保持不变。
- 现有 Scene 路径对新矩形资源直接挂载 TILED Sprite，Scale=1，无缩放辅助节点；旧 payload 的 tileScale 保持兼容。重导入迁移测试验证旧辅助节点移除、手工子节点保留、父节点位置和尺寸不变；椭圆遮罩继续保留且 Sprite Scale=1。
- 用当前真实 img_jade_panelbg2__tile_4427ae0708.png 只读试算，26×28→13×14，输出 PNG 194 字节，原资产字节未变。没有替用户修改当前 Prefab、手工节点、Figma 文件或全局缓冲设置，未提交/推送。
- 同纹理密度的格数不变，本次不声称解决 StaticVBAccessor 超限；需重启 Creator 后重新导入进行真实视觉验收。
- 验证：新增 9 项资源测试和 2 项 Scene 测试通过，椭圆旧测试补充 Scale=1 断言；完整回归 341/342，唯一失败仍为原有冻结协议文件 Windows CRLF 哈希问题。Cocos/MCP 构建、分发检查和 `git diff --check` 通过。

### 2026-09-13 · `1.0.53` · 描边宽度保留两位小数

- Label.outlineWidth 与 Graphics.lineWidth 统一在倍率和最小宽度计算后取两位小数；保留原有最小值，不改变 Figma 原始数据、图片内描边、颜色、Tiled 或节点坐标。不直接写入当前项目 Prefab。
- 新增文字/图形回归，覆盖舍入、进位、倍率后舍入及原有最小值。
- 验证：Cocos/MCP 构建及分发检查通过；完整测试 330/331，唯一失败仍为既有冻结协议文件的 Windows CRLF 哈希差异；`git diff --check` 通过。未提交或推送。
- 排查 00:48:17 的 JadeView 导入：平铺资源 count=0，当前 Prefab 为 SIMPLE 51、SLICED 2、TILED 0，已无旧 img_jade_panelbg2 辅助树。尚需具体 Figma 目标节点才能判断预期 Tiled 为何未命中，未擅自将普通 Sprite 改为平铺。
- 00:48:31 的“导入编辑目标已切换”仍来自旧 refreshReviewAfter 实现（旧错误文字和堆栈），需完整重启 Creator 加载 1.0.52 起的修复后复验。该轮导入日志没有新增 StaticVBAccessor 错误，最近一次在导入前的 00:44:44。

### 2026-09-13 · `1.0.52` · 导入报告校验与弹窗兜底

- 修复 attachReview 将 refreshReviewAfter 的异常连同整个报告吞掉的问题。报告独立收尾，短暂目标不稳定最多尝试三次；失败仍缓存并展示只读报告。完整报告分析失败也降级为无外部读写依赖的基础报告。
- Prefab 注册使用已核实的目标 UUID；仅在目标 UUID/模式、根 fileId、节点结构和记录组件属性一致时重新绑定保存后重载的对象。原资源清理的指纹、外部引用、备份和保存校验继续保留。
- readOnlyReason 同时控制界面勾选、确定按钮和后台确认接口；只读节点对比明确标注为历史快照。自动打开面板并发送报告，面板就绪补取未确认报告，相同报告重复通知不重置勾选。
- 不修改图片导出、坐标体系、九宫压缩、Tiled 或项目设置；未提交/推送。更新后需要完整重启 Creator，实际项目导入验收由用户执行。
- 验证：报告定向测试 29/29，真实编译面板浏览器检查通过（只读弹窗/禁止确认、重复通知保留勾选、原滚动和定位回归）；完整测试 328/329，唯一失败仍为既有冻结协议文件 CRLF 哈希差异。Cocos/MCP 构建与分发检查、`git diff --check` 通过。

### 2026-09-13 · `1.0.51` · 来源页区分三/九宫合并

- ImportReview.sourceTree 新增可选 sliceMerge（模式、Figma 父 id、实际 Cocos 目标名）；主进程根据记录的 sliced 资源、实际映射节点的 Sprite 类型/资源引用及分析通过的 3/9 宫几何生成标记。不凭名字或单纯缺少映射猜测。
- 无独立目标的切片子层显示“九宫合并 → 父资源名”或“三宫合并 → 父资源名”，并解释不单独创建节点。独立目标优先；普通 PNG、Tiled、失败降级、未导入父节点和直接隐藏的非参与子层不误标。
- 只修改报告模型与展示，不修改切片分割线、PNG 最小化、节点合并或资源清理行为。旧报告需重新导入生成标记；没有自动提交或推送。
- 新增五项模型回归（九宫、横/纵三宫、非九宫排除、独立/隐藏子层），报告定向测试 23/23 通过；浏览器脚本新增三/九宫说明和普通未导入提示并存的校验。
- 验证：浏览器检查、构建、Cocos/MCP 分发和 `git diff --check` 通过；完整测试 322/323，唯一失败仍为既有 Round-trip 冻结文件换行符哈希问题。Creator 内重新导入验收尚待执行。

### 2026-09-13 · `1.0.50` · 修复资源对比列表滚动复位

- 不再在选择资源时调用整页 render，保留左栏 DOM、scrollTop、勾选和焦点，只更新右侧详情及选中状态；增加 aria-pressed 状态，同一资源重复点击不重新请求预览。
- 浏览器回归构造 75 个资源，分别在 920px、420px 宽度下滚动至下方行，验证连续切换后 DOM 引用/滚动值不变、详情正确切换、仅一项高亮、勾选与键盘焦点保留，并继续验证单选定位与确认清理流程。
- 验证：浏览器脚本通过；`npm test` 构建、Cocos/MCP 分发检查通过，完整测试 317/318，唯一失败仍为既有 Round-trip 冻结文件换行符哈希问题；`git diff --check` 通过。尚未在 Creator 内手动操作验收。
- 沿用尚未提交的 Mask 警告和单选定位修复；没有自动提交或推送。搜索/筛选/分页策略及资源导入、删除确认逻辑未修改。

### 2026-09-13 · `1.0.49` · 资源面板定位改为单选

- “在资源面板中定位”在选择目标前只清空 asset 类别的选择，避免 Creator 将连续定位解释为多选。未改全局选择逻辑或导入完成时的资源选择。
- 浏览器回归覆盖已有多选→单选、连续定位新建/引用已有/覆盖已有资源、重复点击同图、场景选择保留、报告勾选不变及已删除资源无定位按钮。
- 验证：`node scripts/verify-import-review-ui.js` 通过；`npm test` 构建和 Cocos/MCP 分发检查通过，测试 317/318，唯一失败仍为既有 Round-trip 冻结文件换行符哈希问题；`git diff --check` 通过。浏览器使用真实编译面板及模拟 Creator Selection，未替用户在 Creator 中执行导入或清理。
- 沿用同一 V2 工作区中尚未提交的 1.0.48 Mask 警告修复；本次没有自动提交或推送。

### 2026-09-13 · `1.0.48` · 修复报告采集 Mask 旧属性警告

- 影响范围仅 `source/import-review-scene.ts` 的只读快照采集：Mask 使用独立属性白名单，跳过旧 color/spriteFrame 及渲染兼容属性；Sprite 类型的 subComp 仍能提供贴图引用，矩形/Graphics 遮罩无须依赖 Sprite。
- 颜色只在 Sprite/Label/RichText/Graphics 上采集，各 getter 每次快照只读一次；Graphics 同时记录 fillColor/strokeColor。不再试读自定义非渲染组件的 color。
- 不改遮罩设置/效果、不修改节点位置尺寸、不改变九宫最小化或 Tiled，不修改报告目标校验。
- 回归新增四项：Mask 旧 getter 访问即抛异常且 capture/register/refresh 均不触发；无 Sprite 遮罩；渲染颜色只读一次且变化仍可比较；自定义 color 不被读取。定向报告测试 18/18 通过；`npm test` 完整测试 317/318，唯一失败仍为既有 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异；构建、Cocos/MCP 分发检查及 `git diff --check` 通过。
- Creator 实机重新导入尚待用户验证；更新后重新加载插件并重新生成报告，旧日志不会自动清除。

### 2026-09-12 · `1.0.47` · V2 恢复三/九宫图片最小化

- 历史来源：`main` 的 `a42fcc7`（2026-08-21）包含 `compactSlicePng`，当前 V2 在该提交前分叉，因此重新移植，未切换分支或合并 main 的其他功能。
- 实现：`source/importer/sliced-png.ts` 以逻辑单位边距及导出倍率计算像素边距，保留两逻辑像素中心带；横纵方向分别验证整个中心带的 RGBA 完全重复后再复制拼接，固定边角逐字节保留。不同像素、旋转/翻转、尺寸不符、高位深/特殊 PNG、超过 16×1024×1024 像素或 64 MiB 文件均保守跳过，支持只优化一轴。
- 色彩与缓存：保留 gAMA/cHRM/sRGB/iCCP/pHYs；不做有损重采样；缓存仍为最小化前原始 PNG，最小化在 `processRemote` 写资产前执行。普通 PNG、Tiled、原始 IMAGE/PATTERN 路径不变，节点几何与 `SLICED + CUSTOM` 继续由既有 Scene 逻辑负责。
- 失败保护：资源写入后必须精确回读四个边距和 `trimType=none`，不再仅以任意边距非零认定九宫成功；小图切片未确认时先恢复完整 PNG，再按原逻辑继续或降级 SIMPLE。基础 AssetDB 写入异常仍报告失败。
- 分发：pngjs 7.0.0 作为开发依赖，经 esbuild 打入 `dist/importer/sliced-png.js`，附 MIT 许可；使用者不需要安装运行依赖。更新源码后必须使用 `npm run build` 生成分发产物。
- 可观测性：诊断日志记录 status/reason、sourceWidth/sourceHeight、width/height、sourceBytes/bytes。跳过优化不是九宫失败，不混入“三/九宫降级”计数。
- 验证：新增水平/垂直/九宫、倍率、薄中心带、图案与 alpha 保护、单轴渐变、gamma、坏图/大图/尺寸保护、缓存重复执行、失败恢复和场景几何回归，共 24 项新增测试全部通过。`npm test` 构建、Cocos/MCP 分发检查通过，完整测试 313/314；唯一失败仍为既有 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。`git diff --check` 通过。
- 真实项目只读试算：`common_bg_tanchu_04` 488×472→26×26；`common_xian_03` 429×6→34×6；`img_bj_datc_a` 536×704→318×171；`img_zrjj_weibaomingd 1` 122×36→32×33。四张图片按原九宫边距还原尺寸后，逐像素 RGBA 差异均为 0。没有改写现有 PNG/Prefab；Creator 内重新导入与视觉验收尚待执行。之前的 Tiled 容量超限、报告 Mask 属性警告和报告目标校验问题不属于此次修改。

### 2026-09-12 · `1.0.46` · V2 导入收尾检查

- 新增资源对比弹窗、真实引用节点与来源说明、覆盖前/实际/Figma 图片预览、状态筛选和分页。
- 新资源勾选延迟到“确定修改”执行；增加节点树与文件变更校验、外部引用保护、备份及失败恢复，已有资源不可经此入口删除。
- 新增导入前后节点树高亮与组件主要属性、Figma 原始层级映射；支持面板重新查看和 MCP 导入完成通知。
- 添加清理服务/Scene 回归与真实浏览器面板交互脚本 `scripts/verify-import-review-ui.js`（通过 `CHROME_PATH` 可指定 Chrome/Edge）。清理专项测试 `14/14` 通过；构建、Cocos/MCP 分发和浏览器验证通过；完整回归 `289/290`，唯一失败仍为既有冻结文件 Windows CRLF 哈希差异，未修改冻结协议文件。

记录格式：`日期 · 版本/提交 · 变更 · 验证 · 影响/迁移说明`。

### 2026-09-09 · 仓库维护（不变更插件版本）

- 新增第 1.2 节 SourceTree 兼容约束：短路径预算、引用备份、标准打包流程与分支可读性验收；不擅自删除或改名 Codex 检查点。
- 前序排障确认 262 字符检查点路径导致内置 LibGit2Sharp 提前结束枚举；打包后恢复 3 个本地、6 个远程分支，全部 12 个引用、HEAD 和工作区状态保持不变。
- 本次仅更新知识库，未修改代码或构建产物，未运行业务测试/构建；提交前执行 `git diff --check`。自动检查点仍可能复发，不把文档约束当作应用层永久修复。

### 2026-09-03 · `1.0.45`

- 修改普通 Label 与 RichText 的字号写入标准：Cocos `fontSize` 不乘导入倍率，并将 Figma 内部高精度浮点值规范到属性面板最多两位小数的显示精度。
- 新增非 1 倍导入回归，确认内部 `17.8873233795166` 写为面板值 `17.89`，同时 Figma `24.5` 保持 Cocos `24.5`；其他节点几何和图片输出倍率逻辑保持不变。
- Scene 定向测试 `67/67`、TypeScript 构建及分发门禁通过；完整测试 `195/196`，唯一失败仍为未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。既有 Prefab 需重新导入后更新字号。

### 2026-08-31 · `1.0.45`

- 新增单向 Figma → Cocos MCP：Node.js 18+ stdio 单文件 Server 通过本机 Named Pipe/Unix Socket 连接 Cocos 扩展主进程，固定开放状态、读取、分页查询、预览、受限设置、节点策略、节点改名、确认导入和按操作取消 9 个工具；不开放 Token、目录选择、任意 Creator RPC 或 Round-trip。
- 新增 AI 节点改名：名称覆盖按 `fileKey + nodeId` 原子合并最新策略，保留 action/kind/nineSlice/explicit；支持清除覆盖，根节点改名必须显式确认。
- MCP 会话绑定 Cocos 项目与文档快照；分页 cursor 绑定查询和节点覆盖，自动发现首次选定项目后不静默切换。IPC 使用随机 authToken、白名单、请求 ID、1 MiB 帧限制和版本化 JSONL 协议。
- 导入要求 `confirm=true` 与客户端 operationId；幂等缓存同时绑定文档、有效设置和最终节点策略，取消只影响匹配的 MCP 导入。SDK 取消信号会关闭 Bridge 并安全请求取消对应 Cocos 操作。
- 构建新增 `mcp-dist/server.js` 单文件产物与分发门禁，真实验证 initialize/tools/list、严格 9 工具 allowlist、脱离 `node_modules` 加载及 Round-trip/Token 能力符号不进入 MCP bundle。Round-trip 实现未纳入本次开发范围。
- MCP 不使用浏览器或浏览器自动化：Figma 数据由 Cocos 主进程使用既有 Token 直连固定 REST API；9 个工具统一声明 `openWorldHint=false`，仅导入继续保留本地项目写入确认。协议测试验证发布 bundle 不再声明浏览器/open-world 权限。
- Cocos/MCP TypeScript 构建、分发门禁和 `174/174` 项非 Round-trip 回归通过；完整测试 `209/210`，唯一失败仍是未修改的 Round-trip 冻结文件在 Windows CRLF 下的原始字节哈希差异。

### 2026-08-28 · `1.0.44`

- 移除三/九宫几何计算失败的阻断异常：即使旧持久化策略或手动选择让无效节点保持 `nineSlice=true`，仍会下载当前节点的整体 PNG、抑制设计子树，并以普通 `Sprite.Type.SIMPLE` 完成导入。
- SpriteFrame border 保存、AssetDB 重新导入或回读校验失败时不再丢弃已成功生成的 PNG/SpriteFrame；资源返回 `sliced=false` 和降级原因，Scene 自动走普通 Sprite 路径。PNG 下载失败、基础图片导入失败或 SpriteFrame 根本不存在仍然报错。
- 资源阶段按节点去重收集降级原因，导入结果携带 `warnings`；Prefab 和普通场景完成进度、面板 Toast 均显示临时降级数量，不把降级伪装成正常九宫成功。
- 新增 Cocos 拒绝持久化 border 时仍返回普通 SpriteFrame 的回归；TypeScript 构建、分发门禁及定向测试 `108/108` 通过，完整测试 `194/195`，唯一失败仍为未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。

### 2026-08-28 · `1.0.43`

- 修复隐藏 `huodong_img_gou_01` 等纯图片节点导入透明：Figma 对隐藏节点或隐藏祖先调用节点 PNG 渲染时会直接返回透明图，插件现在识别视觉等价的纯 IMAGE 填充并按 `imageRef` 下载原始图片。
- 支持无视觉、与图片等大的单层 Frame/Group/Component/Instance 包装；有描边、特效、圆角、多子层或复杂缩放模式的节点仍走原渲染流程，避免改变既有坐标体系和复杂视觉语义。
- 新路径使用 `source-image-v1` 独立缓存变体，并在普通整层渲染后写入资源，因此不会继续复用旧透明缓存，也能修正旧版同名透明文件。
- 新增隐藏 Rectangle 与等大隐藏包装节点的分析回归；构建、分发门禁及定向测试 `123/123` 通过，完整测试 `192/193`，唯一失败仍为未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。现有项目重启插件后重新导入即可生效，无需在 Figma 中手动显示图层。

### 2026-08-28 · `1.0.42`

- 修复 `等待 Cocos 资源导入超时` 假超时：图片文件和 ImageAsset 已成功导入、但项目默认类型为 `Texture` 时，插件不再等待一个永远不会出现的 SpriteFrame。
- 写入流程拆分为“等待基础图片”与“等待 SpriteFrame”两个阶段；缺少 SpriteFrame 时自动保存 `userData.type=sprite-frame`、触发 AssetDB 重新导入，再继续绑定资源。
- 转换完成后仍执行既有 Tiled/切片 Meta：Tiled 保持 `trimType=none`、`packable=false`、四边 border 为 `0`，Scene 端仍使用 `Sprite.Type.TILED`。超时错误现在能区分图片本体未完成和 SpriteFrame 未生成。
- 新增从 Texture 自动转换并保留 Tiled 设置的回归；构建、分发门禁及资源/Scene 定向测试 `74/74` 通过，完整测试 `191/192`，唯一失败仍为未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。现有 `img_yushi_panelbg2__tile_4427ae0708.png` 无需手工删除，下次重新导入会自动修复其 Meta。

### 2026-08-28 · `1.0.41`

- 修复 Figma 外描边、投影等视觉内容超出 Frame 时被裁切：只有 `absoluteRenderBounds` 真正越过 `absoluteBoundingBox` 的整层 PNG 才调用 `use_absolute_bounds=false`，其余资源仍维持原导出方式。
- Cocos 逻辑节点的 Content Size、位置、层级、锚点和旋转不变；扩展 PNG 放入自动管理的 `__FigmaOverflowVisual` 子节点，并抵消节点及祖先累计旋转，避免已在 Figma 页面坐标中栅格化的图片再次旋转。
- 三/九宫、Tiled、原始 IMAGE/PATTERN 资源和本地同名资源不启用扩展画布；视觉边界缓存增加独立变体且旧缓存键保持不变。预览会与最终导出选择同一种边界语义。
- 新增视觉边界判定、Figma 请求参数、Parser 数据保留、Scene 几何不变/辅助节点生成与重复导入清理回归；构建、分发门禁及定向测试 `92/92` 通过，完整测试 `190/191`，唯一失败为未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。真实 Cocos Creator 3.8.7 中需重新导入目标 Frame，并检查外描边/阴影像素、层级裁剪与不同嵌套旋转节点。

### 2026-08-27 · `1.0.40`

- 修改普通 Label 高度补偿：从“仅原框低于字号时加入上下描边”改为始终使用 `max(FigmaHeight, fontSize) + 2 × outlineWidth`，确保上、下各预留一个 Cocos 实际描边宽度。
- 宽度继续使用 `FigmaWidth + 2 × outlineWidth`；节点仍为中心锚点且不修改中心位置，因此四个方向对称扩张，不产生单侧位移。
- 更新回归：`100×20`、字号 `16`、描边 `5` 的文字框由 `110×20` 改为 `110×30`；原框 `100×12` 时仍得到 `110×26`。
- TypeScript 构建、分发门禁及 Scene 定向测试 `64/64` 通过；完整测试 `185/186`，唯一失败仍为未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。既有 Prefab 需重新导入后才会更新文字 Content Size。

### 2026-08-27 · `1.0.39`

- 修复 `img_yushi_line` 三宫计算失败：旧实现把 Y 起点 `115` 与 `116` 按 `≤2 px` 聚成同一行，导致三段被误判为两段；新实现按首尾连续的三段拓扑判断，不再用段间距离聚类。
- 九宫改为每列/每行各 3 个单元的拓扑分组，再验证 3×3 单元唯一性、同行/同列尺寸以及四周和内部接缝；1 px、2 px 中心伸缩带均可识别，原 `2 px` 容差仅承担浮点和接缝误差。
- Rectangle 命名组仍按 PNG 整层导入，但只有连续边界计算成功才默认启用三/九宫；无效几何在面板中给出“不自动启用切片”的明确提示，避免导入阶段才失败。
- 新增真实 `437×294 = 115 + 1 + 178` 纵向三宫与 1 px 中心行列九宫回归；构建、分发门禁和定向测试 `38/38` 通过，完整测试 `185/186`，唯一失败仍为未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。既有资源需要使用本版本重新导入，才能写入正确 SpriteFrame border 和 `SLICED` 类型。

### 2026-08-27 · `1.0.38`

- 暂时关闭面板 Round-trip 模块：卡片在初始模板中设置 `data-feature-enabled="false"`、`hidden`、`inert` 和 `aria-hidden="true"`，配合强制 CSS 隐藏规则，面板打开过程中不会闪现，也不会留下可聚焦控件或布局空白。
- 只关闭用户界面，不删除 Round-trip 主进程消息、协议、事务、ledger、测试夹具或已有项目同步数据；普通读取 Figma、节点策略和 Prefab 导入流程不受影响。
- 新增面板模板回归，确认功能开关保持关闭，同时保留检测和应用控件的实现，未来恢复时只需显式开启模板开关并重新验收。
- TypeScript 构建和分发检查通过；完整测试 `183/184`，唯一失败仍为未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。

### 2026-08-27 · `1.0.37`

- 普通 `Sprite.Type.SIMPLE` 资源默认使用 `Sprite.SizeMode.TRIMMED`，让节点自动采用 SpriteFrame 裁剪后的原生尺寸。
- Scene 执行端以 SpriteFrame `originalSize` 与 Figma 目标尺寸判断是否缩放，而不是用裁剪后的 `rect` 判断，因此透明留白被裁掉时仍保持 `TRIMMED`。未缩放比较容差为 `0.51 px`，用于吸收栅格图片整数像素取整误差。
- 若宽高缩放倍率一致，则把 TRIMMED 后的 Content Size 按相同倍率等比放大并显式改为 `CUSTOM`；若宽高倍率不同，则以 Figma 目标尺寸使用 `CUSTOM`，避免丢失设计中的非等比拉伸。
- 三/九宫 `SLICED`、平铺 `TILED` 仍固定为 `CUSTOM`，因为两者必须依赖目标 Content Size 才能正确拉伸或平铺；SpriteFrame 赋值前临时设为 `CUSTOM`，避免新组件默认模式提前改写节点尺寸。
- 新增原生尺寸保持 `TRIMMED`、透明像素裁剪不误判、等比缩放裁剪矩形、非等比目标尺寸、缩放后转 `CUSTOM`、SLICED/TILED 保持 `CUSTOM` 的 Scene 回归；构建与分发检查通过，完整测试 `182/183`，唯一失败仍为未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。既有 Prefab 需重新导入后才会更新 Size Mode。

### 2026-08-27 · `1.0.36`

- 修复三/九宫识别结果未传入执行端：`patchCandidate=true` 时，面板智能状态与主进程默认决策同步设置 `nineSlice=true`，无需再手动点击切片按钮；用户显式关闭仍会持久化并优先于智能默认。
- 切片节点不再进入会把 `nineSlice` 强制清零的普通本地母资源提升分支；资源写入后重新读取 SpriteFrame `.meta`，确认至少一个 border 大于 `0` 后才返回 `sliced=true`。
- Scene 继续根据资源的 `sliced` 设置 `Sprite.Type.SLICED`；无法计算连续边界或 Cocos 未能保存 border 时直接给出节点/资源错误，不再静默生成 `SIMPLE`。
- TypeScript 构建、分发门禁及三/九宫相关定向测试 `100/100` 通过；完整测试 `177/178`，唯一失败仍为未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。既有 `YushiView.prefab` 和 `img_yushi_line.png.meta` 需在安装 `1.0.36`、完整重启 Cocos 后重新导入才会更新。

### 2026-08-27 · `1.0.35`

- 普通 Label 新增高度下限：当 `Figma 文字框高度 × 导入倍率 < Cocos 最终 fontSize` 时，最终高度设置为 `fontSize + 2 × outlineWidth`，上下对称补足字体和描边空间。
- 当 Figma 文字框高度不小于字号时继续保留原高度；节点中心锚点与位置不变，避免补高造成视觉中心偏移。无描边时公式中的 `outlineWidth` 为 `0`，RichText 不受影响。
- 新增 `12 px` 原高、`16 px` 字号、`5 px` 描边得到 `26 px` 最终高度的回归测试；既有 Prefab 需使用新版本重新导入后生效。
- TypeScript 构建、分发门禁和 Scene 定向测试 `59/59` 通过；完整测试 `174/175`，唯一失败仍为未修改的 Round-trip 冻结文件 Windows CRLF 原始字节哈希差异。

### 2026-08-27 · `1.0.34`

- 修复仓库下载后直接放入 Cocos 时缺少 `dist/main.js` 的发布缺陷：取消对 `dist/` 的 Git 忽略，完整编译产物作为插件正式组成部分随仓库版本化。
- 安装说明改为下载整个目录后直接放入项目 `extensions`，普通使用者不再需要 Node.js、`npm install` 或 `npm run build`；开发者修改源码后仍必须同步提交新 `dist`。
- 构建新增受限的 `dist` 清理步骤，删除旧源码遗留的陈旧 JS，避免已经删除的模块继续混入发布包；本轮因此移除了残留且未被当前入口使用的 `sliced-png.js`/`pngjs` 引用。
- 新增分发完整性门禁：校验主进程、Scene Script、全部 Panel 入口、模板、样式、语言包、本地模块解析、Cocos/Electron 宿主模块白名单和 Git 忽略状态，并冒烟加载三个入口及验证 `openPanel`/`importDocument`/Panel `ready` 导出；未来出现新的未随仓库分发的外部运行时依赖时测试会直接失败。
- 清理构建生成 `34` 个文件，分发门禁通过；完整测试 `173/174`，唯一失败仍为未修改的 Round-trip 冻结文件 Windows CRLF 字节哈希差异。
- 迁移：旧下载目录应整体替换为 `1.0.34` 仓库内容并完整重启 Cocos；不要同时保留旧插件目录或提交号临时副本。

### 2026-08-27 · `1.0.33`

- 移除“Figma 隐藏层默认忽略”的分支：隐藏层与可见层统一执行文字、矢量、容器、手动 Export、三/九宫、本地同名资源和 PNG 策略，并正常准备所需资源。
- SceneSpec 保留隐藏节点及其子树，Cocos 节点从 Figma `visible` 同步 `active`；隐藏父节点导入为 Inactive，子节点仍保留各自可见性，重新导入会继续同步状态。
- 自动折叠、Button 背景提升和同名母资源提升增加显隐边界保护：可见父节点不会吞掉隐藏来源，带隐藏后代的子树不会被隐式压平；显式“忽略”和显式“PNG 整层”仍作为用户指定的终止边界。
- “分层高保真”预设不再把隐藏节点改成忽略；策略原因中的旧“隐藏节点”改为准确的“节点已忽略”。
- TypeScript 构建通过；分析器、导入规划和 Scene 定向测试 `99/99`，完整测试 `173/174`。唯一失败仍为未修改的 Round-trip 冻结文件 CRLF 原始字节哈希差异。
- 迁移：重新导入同一 Frame 后，旧版本曾省略的隐藏层会作为受管 Inactive 节点补入 Prefab；显式设置为“忽略”的节点不会恢复。

### 2026-08-26 · `1.0.32`

- 普通 Label 启用内置描边后，Content Size 宽度改为 `Figma 原宽 × 导入倍率 + 2 × outlineWidth`，即左右分别扩张一个当前实际描边宽度；高度不扩张。
- 扩宽发生在字体加载后的最终几何收口阶段，节点中心锚点与位置不变；无描边 Label、RichText 和其他节点不受影响，再次导入取消描边时会从 Figma 原宽重新计算。
- 新增 `100 px` 原宽、`5 px` 描边得到 `110 px` 最终宽度的回归，并验证中心位置不变、左右边界各外扩 `5 px`。
- TypeScript 构建通过，Scene 定向测试 `57/57`；完整测试 `169/170`，唯一失败仍为未修改的 Round-trip 冻结文件 CRLF 字节哈希差异。
- 迁移：已生成 Prefab 需要重启插件后重新导入才会应用新的文字框宽度。

### 2026-08-26 · `1.0.31`

- 根据实际导入结果确认：180° 设计节点曾被写为约 `-3.141592653589793°`，说明旧链路把原始 `PI` 数值直接当成 Cocos 欧拉角度，并额外做了符号翻转，所以视觉上只有轻微旋转。
- Parser 现在优先从 `relativeTransform` 提取角度并转换为度数；Scene 直接使用统一后的角度，不再二次取负。
- 几何改为使用未旋转 `size` 设置 `UITransform`，对子节点用父级局部矩阵变换本地中心来计算中心锚点位置；根 Frame 保持 Prefab 中心，避免用旋转后的 `absoluteBoundingBox` 重复计算尺寸和位置。
- 新增实际 68×17、180° 右侧图片节点与嵌套 90° 父子节点回归。TypeScript 构建通过，Parser/Scene 定向测试 `63/63`；完整测试 `169/170`，唯一失败仍为未修改的 Round-trip 冻结文件 CRLF 字节哈希差异。
- 迁移：已生成的旧 Prefab 不会自动改写；重启 Cocos 插件并重新导入对应 Frame 后生效。普通旋转可按矩阵还原，斜切等 Cocos 普通 Node 无原生等价表达的仿射效果仍应转 PNG。

### 2026-08-26 · `1.0.30`

- 节点树名称改为可编辑输入框，支持回车/失焦保存、Esc 放弃、修改态高亮，并让搜索、预览、动作提示与无障碍标签使用最终导入名。
- 名称覆盖按 `fileKey + nodeId` 写入既有 `nodeOverrides`，与动作/类型/九宫的显式覆盖相互独立；恢复 Figma 原名会删除名称覆盖，空名会被拒绝，控制字符和路径分隔符统一清洗。
- 最终名称只在 `SceneNodeSpec`/Cocos 建树阶段生效，不参与 Figma 语义识别与本地资源同名匹配；被改名的后代会阻止自动折叠和母节点资源提升，避免用户指定的节点在导入时消失。
- 最外层 Frame 改名会同步决定目标 Prefab 名称；既有来源绑定继续通过移动同一 Prefab 保持 UUID，不会新建同源副本。
- TypeScript 构建通过，节点名/规划定向测试 `15/15`；完整测试 `166/167`，唯一失败仍为未修改的 Round-trip 冻结源文件 CRLF 字节哈希差异。真实 Cocos Creator 3.8.7 面板交互和 Prefab 改名移动仍待实机验收。

### 2026-08-26 · `1.0.29`

- Frame 链接改为 Prefab-first：首次用公开 AssetDB API 创建最小有效 Prefab，随后打开并校验 `prefab` 模式、目标 UUID 和根 fileId，握手成功后才调用 Scene Script；删除私有 `scene:create-prefab`、当前场景临时根、残影清理和延迟打开链路。
- 新增来源安全记录：Prefab Meta 仅保存来源/节点 SHA-256、Cocos fileId 和节点/组件/辅助节点所有权，不保存 Token、明文 fileKey 或 nodeId；同名不同源、无来源标记或损坏记录全部 fail-closed。
- 同一 Frame 重复导入改为 fileId 级原地同步：重开 Prefab 后 runtime UUID 即使全部变化，仍可复用原 Node；节点改名、位移、换父和层级顺序不重建，Prefab UUID、节点 fileId、手工脚本和手工子节点得到保护。
- stale 清理只作用于上一代精确声明的受管节点；手工后代按世界坐标迁出，待删除节点或 `view/content`、Tiled、Background 辅助树含手工组件时会在几何/名称变更前拒绝继续。`view/content` 与 `tiledMask/__FigmaTiledSprite` 的保留名内层槽位也逐层验权，手工替换不会被当成辅助节点改写。Creator 本轮自动分配 fileId 的新节点/组件会按导入前对象快照正确认领，不会被误判成手工内容。
- `prefabBindingsV1` 让 Frame 改名或 Prefab 目录变化时通过 `move-asset` 保持同一 UUID；保存前后重复验证目标上下文、AssetDB 类型、dirty、UUID 和 Meta。`pendingPrefabSyncV1` 的 UUID 优先于普通绑定，保存 IPC 结果不确定时也保留恢复依据；只有确认对应资产不存在或新记录已经提交后才清理。
- 新增 `prefab-sync` 安全/序列化测试与 Prefab 重开增量场景测试；覆盖落盘 fileId 完整性、嵌套 PrefabInstance、pending 恢复、错误 Prefab 上下文零修改拒绝、自动 fileId、辅助树手工组件与保留名槽位保护及 stale 清理后的布局重算。TypeScript 构建通过，定向测试 `64/64`，完整测试 `163/164`。唯一失败仍是未修改的 Round-trip 冻结文件 CRLF 原始字节哈希差异；真实 Cocos Creator 3.8.7 的 AssetDB 打开、保存、重导入仍需实机验收。
- 迁移：旧版生成但没有 `userData.figmaImporter` 的同名 Prefab 不会被自动接管；先移动或重命名后再首次导入。

### 2026-08-26 · `1.0.28`

- 将结构化容器的自动 PNG 规则从“任一直接子层非结构化”改为“所有有效直接子层均非结构化的纯视觉子树”；TEXT、结构化名称、panel/list/layout/button/view/content、滚动/Layout、手动 Export 和三/九宫边界都会阻止误收口，修复 `panel_view` 被 `Ellipse 1` 连带压平的问题。
- 新增 `import-planner.ts` 统一导入规划，输出节点语义角色、策略原因、最终 Cocos 类型与视觉折叠计划；面板、资源准备和 SceneSpec 使用同一规划结果。
- 新增 `img_* → 单图片/三九宫`、`txt_* → 单 TEXT` 的安全折叠，以及 Button 全尺寸首背景提升；只有边界以 `0.0001 px` 容差同框、无旋转/缩放/镜像且整棵被吸收子树无用户覆盖时才执行，否则保留层级。折叠后保留父节点名称和几何，使用子层视觉/文字引用，并保留图片来源类型与单子层 opacity 组合。
- `SceneNodeSpec` 新增 `aliasFigmaIds`、`flattenBoundary` 和 `planReason`；折叠来源映射到同一 Cocos UUID，分层与折叠反复切换时按显式边界清理，背景提升继续保留语义兄弟和用户手工节点。
- 节点类型新增可手动选择的 `RichText`；节点动作、类型和九宫覆盖按 Figma `fileKey + nodeId` 写入 Project Profile，同一设计重新读取后恢复，其他设计相互隔离；保存只覆盖当前 Frame 范围，不会误删同文件其他 Frame 的覆盖项。
- 节点树新增策略原因、折叠摘要与独立警告展示；继续遵循不自动生成 `cc.Widget` 的约束。
- 已增加分析器、import planner、Scene 折叠/增量映射、RichText、字体兼容校验与节点覆盖持久化测试；TypeScript 构建通过，本轮相关及其余非冻结字节门禁共 `146` 项通过。完整 `npm test` 的唯一失败来自 Windows CRLF 检出导致旧冻结文件字节哈希不一致，本轮未修改该协议文件；Cocos Creator 3.8.7 实机结果仍待验收。
- 已知限制：自定义 Cocos 脚本、事件和运行时组件无法由 Figma 自动推断；设计占位必须显式忽略；空文字占位默认不能可靠区分 Label 与 RichText，RichText 需手动选择。

### 2026-08-21 · Round-trip T01–T10 实现候选（开发分支，未发布）

- 镜像 exporter 协议/Schema/fixtures，加入逐文件 SHA-256、canonical JSON、Unicode chunk、Geometry v1 与 1,000 组正逆向量门禁。
- 新增 Figma Shared Data reader/projector、Prefab UUID/fileId/component reader、五 leaf Diff3、独立 dry-run/Pair/Apply 面板与消息。
- 新增项目根 ledger/baseline/lock/journal/backup/receipt、one-use token、Raw Prefab 白名单 Writer、SpriteFrame/paint proof、semantic audit、rollback 和 dead-owner 启动恢复。
- reimport 故障注入证明 exact-byte rollback 且 ledger 不前进；ledger commit 后进程中断会补全 committed receipt，不会误回滚；Creator 非 3.8.7 或目标 Prefab 已被编辑器加载时在写前阻断。
- Round-trip 使用独立取消控制器，preview txnId 与最终 receipt 一致，同一已消费 Apply token 只返回既有结果。
- 隔离 Creator 3.8.7 工程已证明扩展启用、fixture 迁移/导入、AssetDB UUID API 唯一定位，以及 position/contentSize 的真实 raw write → reimport → post-audit → ledger/receipt commit；证据见 `docs/evidence/creator387-isolated-probe.md`。
- 全量 `npm test` 为 104/104；完整 Creator/Figma 外部证据尚待完成，因此当前状态为实现候选而非最终 G2。

### 2026-08-20 · `1.0.27`

- 从 Figma 原始 `exportSettings` 派生手动 Export 标记；可见非文字节点只要 Export 数组非空，智能模式即默认 PNG 整层并抑制设计子树。
- 手动 Export 作为显式意图可作用于导入根节点和明确滚动方向的 ScrollView；隐藏节点仍在智能模式中默认忽略，文字仍为可编辑 Label，空或非数组 Export 不触发。
- Export 格式、后缀和 SCALE/WIDTH/HEIGHT 约束不进入插件数据模型；实际资源固定走 PNG，并使用插件导入倍率（默认 `1`）。
- 补充解析、节点策略及边界优先级回归测试；`68` 项测试通过。
- 记录双远端发布要求：未来同一提交必须推送到两个 Git 地址，全部成功后才可报告推送完成。
- 删除项目文档中的远端地址；远端信息仅由本地 Git 配置维护。

### 2026-08-10 · 知识库初始化

- 新增本文档，覆盖架构、数据流、安全、资源、Prefab 生命周期、测试和故障处理。
- 建立“后续对话先检查、修改后记录”的维护规则。

### 2026-08-10 · `1.0.15` / `4454b20`

- 加强多次 Prefab 导入残影清理：临时根节点先停用，再移除和销毁。
- 清空 `create-prefab` 可能留下的节点选择状态。
- 保留 `snapshot-abort` 撤销边界，避免当前 Prefab 被插件临时操作标记为脏。
- 27 项测试通过。

### 2026-08-10 · `1.0.16`

- 普通导入节点改为最终使用 Cocos 默认中心锚点 `(0.5, 0.5)`。
- 改为整棵节点树构建完成后统一切换锚点，并按 Figma Frame 边界补偿位置，避免父子节点在导入过程中发生偏移。
- Graphics 图形同步从左上绘制坐标改为中心绘制坐标；ScrollView `view/content` 保留左上锚点。
- 新增中心锚点与子节点位置回归测试；28 项测试通过。

### 2026-08-10 · `1.0.17`

- 将中心锚点计算从导入完成后的归一化阶段前移到建树阶段。
- 普通节点创建时直接设置 `(0.5, 0.5)`，按父节点锚点和实际尺寸计算中心位置，移除二次遍历与 Graphics 重绘。
- 保留 ScrollView `view/content` 的左上锚点，并补充嵌套节点位置回归测试。
- 29 项测试通过。

### 2026-08-10 · `1.0.18`

- 面板顶部移除装饰图标。
- 移除顶部 Cocos Creator 版本号文案，标题区域改为简洁的两列布局。
- 保留插件标题、副标题和连接状态显示；构建后需重启面板加载新模板。

### 2026-08-11 · `1.0.19`

- 停止根据 Figma Constraints 自动创建 `cc.Widget`。
- 保留节点的中心锚点、尺寸和绝对位置，避免 Widget 适配逻辑覆盖导入结果。
- 新增 Constraints 场景回归测试；30 项测试通过。

### 2026-08-11 · `1.0.20`

- 字体描边改用 Cocos 3.8.7 `Label.enableOutline`、`outlineColor`、`outlineWidth`，不再创建 `LabelOutline`。
- 修复 Label 设置字符串/字体后 UITransform 被重新计算导致的文字偏移和高度异常：恢复 Figma Frame 尺寸，并保留原始行高。
- 新增文字描边、文字框尺寸和位置回归测试；31 项测试通过。

### 2026-08-11 · `1.0.21`

- 修复 Cocos `Label.Overflow.NONE/RESIZE_HEIGHT` 根据字体度量自动扩展文字框的问题。
- 导入文字统一使用 `CLAMP` 保持 Figma 已提供的文本框尺寸，避免 17px 被重新扩展为约 21.34px 并造成中心锚点偏移。
- 增加溢出模式回归断言；31 项测试通过。

### 2026-08-11 · `1.0.22`

- 按用户标准恢复所有文字为 `Label.Overflow.NONE`。
- 初步实现单行水平/竖直居中及多行左上对齐。
- Figma 文本框改为对齐参考框：单行保持中心，多行在字体测量后补偿左上位置，避免 NONE 自动尺寸改变布局基准。
- 新增单行与多行对齐回归测试；32 项测试通过。

### 2026-08-11 · `1.0.23`

- 按 Cocos Creator 3.8.7 引擎实际语义修正 `NONE` 文本策略：移除无效的自动换行设置，所有 Label 明确使用 `enableWrapText = false`。
- 仅把显式换行文本判定为多行，规范化 CRLF/CR/U+2028/U+2029；不再通过文本框高度或 `maxLines` 猜测多行。
- 单行最终度量中心锁定 Figma 布局框中心；显式多行最终度量左上锁定 Figma 布局框左上。
- 多行补偿在节点局部坐标中计算并按节点角度旋转，旋转文字同样保持原局部左上基准。
- 对疑似 Figma 自动折行但没有显式换行的文本增加分析警告，避免静默产生错误布局。
- 测试替身按 3.8.7 的 NONE 尺寸重算、基线扩展和描边扩展建模；新增自动折行警告、换行规范化、误判、映射字体最终度量和旋转补偿回归测试，36 项测试通过。

### 2026-08-11 · `1.0.24`

- 修复 ScrollView 标准结构的组件引用：`scroll.content` 改为绑定 content 节点，不再错误传入 `UITransform`。
- 删除对只读 `scroll.view` 的赋值，由 Cocos 3.8.7 根据 `content.parent` 自动解析 view。
- 测试替身加入与 3.8.7 一致的 content 类型检查和只读 view getter，原有 ScrollView 层级测试扩展为组件引用回归测试；36 项测试通过。

### 2026-08-11 · `1.0.25`

- 修复普通 `panel_list` / `list_tabs` 等节点仅因名称被误判为 ScrollView，导致子树整体偏移的问题；智能识别现只使用 Figma 明确的滚动溢出属性。
- ScrollView 自动生成的 view/content 改用中心锚点，content 在子节点创建前预计算最终尺寸并补偿位置，保证可见区域与 Figma 坐标完全一致。
- 单轴滚动只扩展对应内容轴，裁剪但不滚动的容器继续使用普通 Node/Layout + Mask。
- 增量导入时若节点从旧版误判 ScrollView 恢复为普通容器，会自动移除遗留 view/content 并把业务子节点恢复到正确父层级。
- 重复导入仍有有效 Auto Layout 时直接复用 content 的 Layout，取消布局时才移除，避免 Cocos 延迟销毁让新布局在帧末一起消失；双轴滚动用 content 实际尺寸换算局部坐标，但 CENTER/MAX/STRETCH 的布局可用区仍以 Figma 视口尺寸为准，避免扩容改变设计对齐。
- 增量导入会复用本轮仍需要的 Layout、Mask、ScrollView 和渲染组件；切换互斥渲染组件时等待 Cocos 完成延迟销毁后再创建，避免同一帧删除/重建导致组件冲突或帧末消失。
- 清理旧版 `LabelOutline` 时先等待其 `onDisable()` 完成，再配置 Label 内置描边或切换渲染器；取消 Mask 但继续使用 Graphics 时重建 Graphics，避免 Mask 的延迟 `onDisable()` 在帧末把新画面禁用。
- 复用 Label 时显式重置默认字体、白色和描边状态，防止增量导入继承上一次的组件属性。
- 滚动方向按已知枚举、忽略大小写解析，未知值不会触发智能 ScrollView；手动 ScrollView 的未知方向安全回退为纵向。
- 新增真实列表命名、中心锚点、大内容坐标合成、横纵单轴边界、Layout 对齐与变化、结构组件复用、延迟销毁渲染切换、异常方向、旧辅助节点清理及旧组件迁移回归测试；51 项测试通过。

### 2026-08-14 · `1.0.26`

- 新增严格多段 `snake_case` 资源边界识别：非最外层容器只要存在未结构化的直接可见子层，智能模式就在最近边界自动设置 PNG 整层；隐藏噪声和显式 ScrollView 不触发。
- 删除面板“合并子树”，三/九 Rectangle 自动收口改用 `render`；旧 `merge/svg` 请求仍在主进程入口兼容归一为 PNG 整层。
- 面板模型新增可测试的智能动作、动作选项和终端抑制重算；RECTANGLE、ELLIPSE 与其他矢量类型统一显示“PNG Sprite”，PNG 整层只显示实际有效的 Sprite/Button 类型。
- `ignore` 统一为忽略整棵子树；九宫/三宫选择参与有效动作重算；Auto 按钮在 PNG 模式下与主进程一致显示 Button + Sprite。
- PNG 整层的最终节点类型强制收口为 Sprite，Button 保留 Button + Sprite，不再生成空 Layout/ScrollView。
- 增量导入从分层或旧 ScrollView 切换为 PNG 整层时自动清理旧映射子树，同时迁移并保留用户手工添加的未映射子节点；保留映射会继续写回，Scene Script 同时增加旧动作的独立防御性归一。
- 修复单根/多根双向切换、自父循环、旧包装残留和失败导入回滚；迁移 `view` 直属节点及背景辅助层手工后代时保持世界坐标。
- 新增命名边界、根节点保护、隐藏噪声、隐藏三/九宫、ScrollView 保护、嵌套终端抑制、旧动作兼容、面板选项、根模式切换和增量清理回归测试；66 项测试通过。

### `1.0.14` / `2f92870`

- Figma `RECTANGLE`、`ELLIPSE` 等基础形状加入矢量 PNG 路径。
- 智能模式强制矢量节点使用 `render`，避免 `cc.Graphics`。
- Frame Prefab 导入使用撤销边界，跳过当前 Prefab 自动保存。

### `1.0.13` / `5d012eb`

- 面板将矢量节点的 `render` 动作显示为“PNG Sprite”，与容器“PNG 整层”区分。

### `1.0.12` / `0103c0e`

- 删除“导入到当前选中节点”设置和逻辑。
- 普通导入固定从 Canvas 根节点开始。

### `1.0.11` / `1e54ef4`

- Frame 链接导入创建 Prefab 后自动打开并选中资源。
- 销毁临时根节点并清理旧导入根，修复顶层残影的主要来源。

### `1.0.10` 之前的关键变更

- `3bb9a23`：Prefab 使用最外层 Frame 名称命名。
- `95e2d6b`：修复矢量节点误用 Graphics。
- `8b412c7`：文字不导出切图、母节点同名资源复用。
- `94723e7`：支持最多三个本地同名资源目录。
- `34c9e26`：支持 Prefab 目录和可视化字体映射。
- `08522b7`：支持 Frame Prefab 根节点居中到 640×1136 Canvas。

## 17. 后续变更记录模板

复制以下模板追加到“变更记录”顶部：

```markdown
### YYYY-MM-DD · `版本` / `提交`

- 变更：
- 原因：
- 影响模块：
- 验证命令/结果：
- Cocos 实机验证：
- 已知限制或迁移说明：
```

## 18. 当前审计结论

- 架构边界清晰：面板、主进程、场景脚本职责分离。
- Token 安全策略满足“不以明文存在”的要求。
- Frame Prefab 已采用 Prefab-first：命名、最小根 UITransform、中心位置、来源绑定、打开握手、fileId 增量同步和自动选中形成完整代码链路；不再借用当前场景。
- 普通导入不读取当前选中节点，减少误导入和残影风险。
- 矢量与基础形状默认 PNG Sprite，不依赖 `cc.Graphics`。
- 普通容器不生成 Mask、Graphics 和 ScrollView。公共 List 须手动选取，椭圆平铺图片仍使用独立遮罩。
- 智能模式只在全部有效直接子层均非结构化、整棵子树为纯视觉且没有运行时/可编辑边界时收口；`panel_view` 等语义容器不会再因单个默认命名子层被压平。
- 统一 import planner 已成为角色、原因、类型与视觉折叠的事实来源；`img/txt` 单子层折叠和 Button 背景提升具备几何、变换、父节点视觉及手动覆盖保护。
- 折叠来源通过 `aliasFigmaIds` 共用节点；普通场景用 runtime UUID，Frame Prefab 用持久 fileId，`flattenBoundary` 区分完整吸收与背景提升，支持分层和折叠间安全增量切换。
- Figma 手动 Export 已形成更高优先级的显式资源边界：非文字节点自动 PNG 整层，根节点、设置了滚动方向的容器 和隐藏节点同样生效；隐藏节点最终以 Inactive 状态进入 Cocos。
- Figma Export 的格式、后缀及尺寸约束不会改变插件输出：整层资源固定 PNG，倍率继续由插件设置控制并默认 `1`。
- 子树压平对用户仅暴露“PNG 整层”，旧动作值在入口兼容归一。
- 节点策略原因和警告已在面板分开展示；RichText 可手动选择，节点策略和 Cocos 节点名覆盖按 Figma 文件与节点持久化。
- 资源、缓存、字体、三/九宫和滚动节点均有明确实现入口和测试覆盖。
- 仓库已包含清理后生成的完整 `dist`，下载后可直接放入 Cocos；分发门禁阻止入口缺失、陈旧 JS、未随包分发的外部模块和再次忽略 `dist`。
- Round-trip 底层实现仍保留，但 `1.0.38` 已暂时关闭面板入口；当前用户界面只暴露稳定的 Figma → Cocos 导入流程。
- 不自动生成 Widget；自定义 Cocos 脚本/运行时组件、设计占位忽略和 Label/RichText 业务选择仍需要显式配置。
- `1.0.44` 的三/九宫失败整体 PNG 降级、`1.0.41` 的超边界外描边/阴影视觉 Sprite、`1.0.40` 的文字框四向描边补偿、`1.0.39` 的 1/2 px 薄中心带三/九宫拓扑识别、`1.0.37` 的 Sprite `TRIMMED`/`CUSTOM` 尺寸模式切换、`1.0.34` 的下载即用分发及 `1.0.33` 的隐藏节点统一导入均已进入自动门禁；仍需在真实 Cocos Creator 3.8.7 中重新导入验证三/九宫降级提示、超边界描边/阴影、Sprite Size Mode、三/九宫实际资源、隐藏父子节点显隐切换、连续重新导入、描边文字视觉、旋转视觉、Frame 改名/目录移动、目标 Prefab dirty 阻断和旧版无来源标记 Prefab 迁移。
