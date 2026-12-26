# Codex DreamSkin

给 Codex 换张壁纸，最费劲的地方居然是让它别动 (눈_눈)

我给 Windows 版 Codex 配了两张图，白天是窗边的花，晚上是月光下的书桌。切换深浅主题，壁纸跟着换。切换对话，它就老老实实待在原地。

[下载 v1.6.2](https://github.com/Mknecar/codex-dreamskin/releases/tag/v1.6.2) · [查看更新记录](CHANGELOG.md)

## 在我的 Codex 里

![夜间首页，月光下的书桌和右上角的壁纸开关](docs/screenshots/night-home.png)

点右上角的「壁纸」就能调。图片太亮，先把「壁纸亮度」往左拉一点。如果还想保留画面的亮度，又怕文字看不清，可以单独调高「底纱浓度」。

| 日间窗口右上角 | 壁纸设置 |
| :---: | :---: |
| ![日间窗口右上角的壁纸入口](docs/screenshots/day-toolbar.png) | ![壁纸设置面板，可调底纱、亮度、适配方式和字体发光](docs/screenshots/wallpaper-settings.png) |

上面是我日常使用的 Windows 客户端实机截图，已裁去侧栏和个人信息。图里的壁纸是我自己配的，公开版不附带这些图片。

## 下载前先看一眼

压缩包里有壁纸引擎、主题校验工具和测试。准备好 **Node.js 24** 和一张 PNG，就能先检查自己的主题。要在客户端里显示壁纸，还需要一个能提供本机调试端口和浏览器实例 ID 的 Codex 启动器。公开版没有一键安装程序。

适配参考版本为 Windows 版 **Codex 26.1218.5643.0**。

## 壁纸什么时候会收起来？

| 你在做什么 | 背景会怎样 |
| --- | --- |
| 从首页发出第一条消息，或切回旧对话 | 同一工作区沿用当前壁纸 |
| 打开账户菜单，或在右侧查看子智能体的只读记录 | 菜单展开和侧栏加载时，主对话保留背景 |
| 右侧打开网页 | 壁纸留在主对话区，网页保持原样 |
| 进入设置、审查页或 Dot 对话 | 这些页面使用原生背景 |
| 手动关闭壁纸 | 切换页面也不会自动重新打开 |

**v1.6.2** 修了两处壁纸闪断。现在点开头像菜单，或在右边看子智能体的进度，主对话的背景都会保留。

## 先试一张自己的图

解压后，在项目根目录打开终端。先从 npm 或已有缓存安装依赖。下面几步不会连接正在运行的 Codex。

```sh
npm ci --ignore-scripts
```

把 [`fixture-theme`](fixture-theme) 复制一份，改名为 `my-theme`。保留里面的 `theme.json`，用自己的 PNG 替换 `background.png`，然后运行下面的命令。示例图只有 1 × 1 像素，`synthetic.webm` 也只有四个字节，都是测试用的占位文件。

```sh
node engine/scripts/injector.mjs --check-payload --theme-dir my-theme
```

看到 `"pass":true`，说明图片和主题配置通过了检查。此时客户端还没变。

<details>
<summary>日间、夜间和图片缓存</summary>

自动外观模式默认使用 `day-default` 和 `night-default` 两个主题标识。预载后，本地对话之间可以复用这两张压缩原图。长时间关闭壁纸会释放缓存，再次开启时需要重新提供图片。带社区 CSS 的主题不会跨页暂存。

</details>

## 在自己的 Codex 里试用

已有本机调试环境的话，用 **PowerShell 7** 执行下面的命令。第一条 Node 命令应用壁纸，第二条核对当前状态。

只连接你自己控制、仅监听本机回环地址的专用实例。调试接口能操作页面，请勿对外转发端口或分享实例标识。启动器需要提供当前的 `CODEX_DEBUG_PORT` 和 `CODEX_BROWSER_ID`，每次重启客户端后都要重新获取。

```powershell
$env:CODEX_DREAM_SKIN_DATA_ROOT = Join-Path $PWD 'local-state'
$targetArgs = @('--port', $env:CODEX_DEBUG_PORT, '--browser-id', $env:CODEX_BROWSER_ID)
node engine/scripts/injector.mjs --once @targetArgs --theme-dir my-theme
node engine/scripts/injector.mjs --verify @targetArgs --theme-dir my-theme
```

想恢复原来的界面，在同一个 PowerShell 窗口运行下面这条命令。

```powershell
node engine/scripts/injector.mjs --remove @targetArgs
```

如果 Codex 更新后不再显示壁纸，先确认端口和实例标识仍对应当前窗口，再核对页面结构。引擎认不出工作区时会停下来，请保留这项保护。需要常驻时，请自行配置启动器并验证实例归属。公开版不会创建系统任务，也不会接管其他版本留下的托管记录。

## 已知问题

预览没有工具栏的图片时，偶尔还能看到原来的底色。在模拟边滚动边接收回复的压力测试中，部分场景的主线程耗时增幅仍超过 10%。详见[更新记录](CHANGELOG.md)。

## 开发和测试

可以直接用示例主题跑测试。在项目根目录执行以下命令，已经装过依赖就跳过第一行。

```sh
npm ci --ignore-scripts
node engine/scripts/injector.mjs --self-test
node engine/scripts/injector.mjs --check-payload --theme-dir fixture-theme
npm test
```

两条 Node 命令应分别返回 `"pass":true`。完整测试建议预留约 20 分钟。测试用的是合成页面、临时目录和本机模拟服务，不会连接你正在使用的 Codex。

| 命令 | 检查内容 |
| --- | --- |
| `npm run test:ui` | 页面识别、模型面板和连续操作 |
| `npm run test:watcher` | 暂停、断线恢复、并发和图片缓存 |
| `npm test` | 依次运行上面两组，v1.6.2 共 1,647 项 |
| `npm run test:visual` | 另行检查日夜底色、任务卡边缘、图片预览遮罩和侧栏 |

视觉测试默认在 Windows 的常用安装目录查找 Chrome。也可以用 `CHROME_PATH` 指定 Chromium 可执行文件的绝对路径。测试会临时启动独立的无头浏览器，只在内存中比较截图，结束后清理临时目录。如果截图时壁纸已经恢复，测试会判定该样本无效。

<details>
<summary>从哪里开始读代码？</summary>

- 看壁纸出现在哪些页面，从[页面判断](engine/assets/host-mode-guard.js)和[渲染器](engine/assets/renderer-inject.js)开始。
- 看引擎怎样连接客户端、加载图片和处理断线，读[入口脚本](engine/scripts/injector.mjs)和[后台运行逻辑](engine/scripts/watcher-lifecycle.mjs)。
- 对应测试有[页面切换](host-mode.test.mjs)、[模型选择器](model-picker.test.mjs)、[连续操作](tests/combinations.mjs)、[连接故障](tests/watcher.test.mjs)和[画面对比](tests/visual.mjs)。

</details>

Codex DreamSkin 是非官方项目，沿用 Codex Dream Skin Studio contributors 的 [MIT 许可](LICENSE)。
