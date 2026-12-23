# Codex DreamSkin

为 Windows 版 Codex 的首页和对话添加自选壁纸。引擎会识别正在使用的页面，在切换本地对话时复用背景，离开允许的工作区时撤下皮肤。

本仓库提供渲染引擎、主题校验器和可复现的测试。适配参考版本为 **Codex 26.1218.5643.0**。客户端、桌面启动器、系统托管任务和个人壁纸均由使用者自行准备。

## 1.6.2 版

打开只读子智能体详情时，已验证的会话可以在侧栏加载期间保留壁纸。打开账户菜单也会保留背景，真正进入设置后关闭，返回会话再恢复。壁纸关闭时不会因这些操作重新开启。

## 1.6.1 版

Codex 更新后，活动页的底色可能盖住已经加载的壁纸。这个补丁只在工作区开启壁纸时，将活动页或工作区共享框架中对应背景层的 `::before` 底色设为透明。关闭壁纸、切到非活动页或离开工作区时保留原生底色。窗口边框和动画保持不变。

已有 1.6.0 主题无需转换。可用 `npm run test:visual` 在隔离浏览器中复核日夜底色、边框和关闭状态。

## 1.6.0 版

- 右侧网页展开时，诊断采样限定到主会话可见区域。无布局信息时保留未知，展开、收起与驻留的网页均保持原样。
- 原生顶栏延迟出现或换位时，已有的壁纸开关随宿主移动。移除启动时的重复查找，避免把控件放进正文、菜单和浏览器侧栏。
- 新增 48 种快速交错时序，覆盖延迟加载、开关状态、左右顺序、菜单、单图和浏览器。检查中间状态的层数和退出清理。
- 页面先于原生接口完成时，在加载事件或可用后的普通 DOM 更新时重新校验工作区。不会提前授权挂载。
- 传输时转义多字节文字，减少大幅图片和脚本混合时的常驻内存。原图、配色和动画不变。
- 新建聊天时，已验证的首页进入提交状态，或共享会话先加载时间线再显示正文，沿用已有壁纸。旧页面的写入权限立即失效。
- 单图查看器和编辑预览都复用当前壁纸。右键打开会话菜单时保留原图，关闭后重新验证。内嵌任务卡不再改变整页的背景类别。
- 同一工作区的右侧浏览器折叠后，按保留的控制器与所属主区识别。引擎不读网页内容，其他产品、设置及审查页面继续隔离。
- Dot 对话不挂载壁纸或模型面板。启用个性化时，仅让上下两条装饰渐变跟随对话底色。关闭或离开后撤销。
- 本版增加了 9 类组合动作。验收同时检查打开、等待、切换和恢复后的中间状态。

## 既有功能

- 支持从新聊天到首次发送、恢复旧会话、等待输入、归档返回首页，以及打开和关闭图片预览等过渡状态。
- 缓存已核验的页面身份，减少滚动定位和流式正文更新时的全页扫描。写入前仍检查待处理的身份变化。
- 当宿主连续移除静态壁纸层时，在恢复等待期间复用已加载的图像。原生页面占用相同位置时让位。
- 改进断线恢复、多窗口清理和关闭壁纸后的日夜缓存同步。模型配置测试使用合成目录，覆盖只读状态、保存回显、并发冲突和迟到响应。

详见[更新说明与验证边界](CHANGELOG.md)。同时滚动和更新正文的部分压力场景中，主线程耗时增幅仍超过 10%。本次以会话连续性为重点。

## 离线验证

使用 Node.js 24。在仓库根目录执行下列命令。安装依赖需要访问 npm 或使用已有缓存。测试只使用合成页面、本机临时目录和回环模拟端点，不连接正在运行的 Codex。

```sh
npm ci --ignore-scripts
node engine/scripts/injector.mjs --self-test
node engine/scripts/injector.mjs --check-payload --theme-dir fixture-theme
npm test
```

前两个 Node 命令应分别返回 `"pass":true`。完整测试包含多轮交接和长链回放，请预留约二十分钟。

| 命令 | 覆盖内容 |
| --- | --- |
| `npm run test:ui` | 页面守卫、模型面板、双向组合与三步操作链 |
| `npm run test:watcher` | 用临时引擎副本和模拟端点验证暂停、断连、并发和图像缓存 |
| `npm test` | 顺序执行上述两组，共 1,647 个 Node 测试 |
| `npm run test:visual` | 可选。使用独立 Chromium 配置和合成图，检查日夜缺层画面、任务卡边缘、单图预览遮罩及沙箱侧栏色块 |

视觉测试默认使用 Windows 标准位置的 Chrome。其他安装路径可通过 `CHROME_PATH` 指定 Chromium 可执行文件的绝对路径。测试启动一个临时无头实例，结束后清理本次创建的目录。截图仅在内存中对比。若主图层在截图期间已恢复，测试会判定这次取证无效。

## 使用自己的主题

复制 `fixture-theme` 为 `my-theme`，保留 `theme.json`，用自己的 PNG 替换 `background.png`。仓库的示例 PNG 仅为 1×1 占位图，`synthetic.webm` 仅含四字节测试头。先检查主题包。

```sh
node engine/scripts/injector.mjs --check-payload --theme-dir my-theme
```

自动外观模式使用 `day-default` 和 `night-default` 作为默认主题标识。已预载的两份压缩原图可以在本地会话间复用。长时间关闭壁纸会释放缓存，再次开启时需要重新提供图像。带社区 CSS 的主题不参与跨页面暂存。

## 已有本机调试环境时

只连接本人控制、仅监听回环地址的专用 Codex 实例。调试接口可操作页面，请勿对外转发端口或分享实例标识。由宿主启动器提供当前端口和浏览器实例 ID，每次重启后重新获取。以下 PowerShell 7 示例会改变该实例的当前显示。

```powershell
$env:CODEX_DREAM_SKIN_DATA_ROOT = Join-Path $PWD 'local-state'
$targetArgs = @('--port', $env:CODEX_DEBUG_PORT, '--browser-id', $env:CODEX_BROWSER_ID)
node engine/scripts/injector.mjs --once @targetArgs --theme-dir my-theme
node engine/scripts/injector.mjs --verify @targetArgs --theme-dir my-theme
```

需要卸载当前皮肤时，在同一会话执行以下命令。

```powershell
node engine/scripts/injector.mjs --remove @targetArgs
```

长期托管需要独立的宿主集成和所有权校验。公开版不创建系统任务，也不接管其他构建遗留的所有权收据。宿主更新后若页面守卫拒绝挂载，请核对实例归属、产品身份与页面结构，保留保护逻辑。

## 维护入口

- [页面守卫](engine/assets/host-mode-guard.js)和[渲染器](engine/assets/renderer-inject.js)
- [连接与资源交付](engine/scripts/injector.mjs)和[Watcher 生命周期](engine/scripts/watcher-lifecycle.mjs)
- [页面回归](host-mode.test.mjs)、[模型选择器](model-picker.test.mjs)、[操作组合](tests/combinations.mjs)、[连接故障](tests/watcher.test.mjs)及[像素对照](tests/visual.mjs)

本项目为非官方适配，保留 Codex Dream Skin Studio contributors 的 [MIT 许可](LICENSE)。
