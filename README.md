# Codex DreamSkin

给 Codex 桌面端的聊天区域添加自选背景。页面守卫区分空白首页、对话、设置页和图片预览，在切换会话或替换视图后阻止旧页面继续写入。

这是面向开发者的 Windows 渲染引擎和测试集。只包含引擎、主题校验器与合成样例。宿主基线为 26.1209.5187.0，未捆绑客户端、启动器或个人壁纸。

## 先离线试跑

在 Node.js 24 下，从仓库根目录执行。以下命令不连接正在运行的客户端。

```sh
npm ci --ignore-scripts
npm test
node engine/scripts/injector.mjs --self-test
node engine/scripts/injector.mjs --check-payload --theme-dir fixture-theme
```

最后两条命令应返回 `"pass":true`。测试覆盖空白对话、页面切换、预览遮罩和异步返回等场景。`background.png` 是 1×1 像素占位图，`synthetic.webm` 仅含四字节测试头。

## 深浅色切换

已预载日夜两张背景时，离开对话页会暂存最多两份压缩图片。即使后台监听器离线，经过设置页再返回对话也能按当前外观恢复对应背景。带社区 CSS 的主题不参与暂存。此行为由模拟页面回归测试覆盖。

## 换成自己的背景

复制 `fixture-theme` 为 `my-theme`，保留 `theme.json`，用自己的 PNG 替换 `background.png`。再用上面的 `--check-payload` 检查新目录。自定义主题请勿提交到版本库。

## 已有本机调试环境时

仅连接本人控制、仅监听回环地址的专用 Codex 实例。调试接口具有页面操作权限，请勿转发端口或分享实例标识。通过宿主启动器取得当前端口和浏览器实例 ID，重启后重新获取。下面示例采用 PowerShell 7，两个环境变量由调用方提供。

```powershell
$env:CODEX_DREAM_SKIN_DATA_ROOT = Join-Path $PWD 'local-state'
$targetArgs = @('--port', $env:CODEX_DEBUG_PORT, '--browser-id', $env:CODEX_BROWSER_ID)
node engine/scripts/injector.mjs --once @targetArgs --theme-dir my-theme
node engine/scripts/injector.mjs --verify @targetArgs --theme-dir my-theme
# 需要撤下皮肤时执行
node engine/scripts/injector.mjs --remove @targetArgs
```

宿主更新后，先核对页面结构与实例归属。守卫拒绝挂载时不要关闭保护。发布包验证限于离线测试，未在实际桌面进程重放操作。

## 代码入口

- [页面守卫](engine/assets/host-mode-guard.js) 控制挂载时机和清理。
- [渲染器](engine/assets/renderer-inject.js) 处理背景、设置与切换。
- [测试集](host-mode.test.mjs) 展示如何用模拟页面复现状态变化。

保留 Codex Dream Skin Studio contributors 的 [MIT 许可](LICENSE)。本项目为非官方适配。
