# iOS Index Monitor (`ios-index-monitor`)

一个**零第三方依赖**的跨平台命令行工具，通过 USB 直接读取 iPhone 实时系统日志，把 iOS 升级或换机后**设置里不显示的后台索引进度**（Spotlight 语义嵌入、相册人脸/人物/OCR/场景识别、邮件正文回填、Siri 建议收割等）翻译成直观的实时终端仪表盘。

## 核心特性
- **双通道零依赖 & 纯本地离线**：仅需 Node.js `>= 18`，主通道 `syslog_relay` 实时追踪 `dasd` 后台调度流水线，辅助通道 `os_trace_relay`（零拷贝 Buffer 预过滤）直接读取苹果官方隐藏在 `<Debug>` 日志里的 **`fetchPipelineCompleteness` 原生精确百分比**与原生锁屏事件。
- **防闪烁 TUI 仪表盘**：支持中/英双语（`--lang zh|en`）、CJK 宽度自适应防折行、无闪烁局部覆写与 `Ctrl+C` 优雅退出。
- **精准状态机追踪**：
  - 区分「正在运行」「排队等待」「亮屏挂起 (`InUseChargingMode`)」「仅限解锁 (`ClassA`)」与「已完成」；
  - 仅在 `dasd` 真正全量重算（`Rescoring all`）或明确 `COMPLETED` 时推进任务清零进度条，杜绝局部评估桶导致的进度虚跳；
  - 实时汇总四大重建阶段状态并记录屏幕亮灭与锁屏/解锁切换事件。
- **跑完自动提醒**：连续静默达标后自动触发系统提示音与桌面通知（Windows / macOS），日志满 10 MB 自动轮转。

## 环境要求
- **Node.js** `>= 18`
- **Windows**：已安装 Microsoft Store 版 **Apple Devices（Apple 设备）** 或 **iTunes**（提供本地 `usbmuxd` 服务 `127.0.0.1:27015`），手机用数据线连接电脑并点过一次「信任此电脑」。
- **macOS / Linux**：插线并信任此电脑（内置 `/var/run/usbmuxd`；若读取 `/var/db/lockdown` 提示 `EACCES`，请使用 `sudo` 运行）。

## 快速开始

```bash
# 直接运行（默认每 10 秒刷新一次 TUI 面板）
node bin/cli.js

# Windows 用户可直接双击
start_monitor.bat

# 运行零依赖单元测试
npm test
```

### 常用参数

```bash
node bin/cli.js --interval 10         # 每 10 秒刷新一次（默认）
node bin/cli.js --quiet-seconds 120   # 连续静默 120 秒判定完成（默认）
node bin/cli.js --plain               # 纯文本滚动输出模式（便于重定向）
node bin/cli.js --once                # 仅采集一轮后退出
node bin/cli.js --lang en             # 切换全英文界面与任务标签
node bin/cli.js --no-color            # 禁用 ANSI 颜色
node bin/cli.js --no-native           # 禁用 os_trace_relay 原生百分比辅助通道
node bin/cli.js --no-notify           # 完成后不弹窗提醒
node bin/cli.js --udid <DEVICE_UDID>  # 多台设备时指定目标 UDID
node bin/cli.js --version             # 查看版本号
```

## 常见问题（FAQ）

1. **如何立即触发「官方原生进度」显示？**
   本工具通过 `os_trace_relay` 自动监听 `spotlightknowledged` 的 `fetchPipelineCompleteness` 官方数值（与「设置」App 使用同一数据源）。在监测期间打开一次手机上的 **「设置 → 搜索」**（或等待系统充电时自动重算），顶部就会立即显示官方精确百分比、`display=shown/hidden` 与计算时间。
2. **为什么刷机后中途重启一下，“设置”里的索引进度条就消失了？**
   这是 iOS 升级/刷机后的常见现象：中途重启会重置设置页的 `post-update` 进度展示状态，导致界面不再显示进度条，但底层 `dasd` 队列其实仍在继续运行。用本工具插线即可看到真实进度，无需为此反复平刷。
2. **Windows 报错 `无法连接本地 usbmuxd (127.0.0.1:27015)`？**
   请先从 Microsoft Store 安装并打开一次 **Apple 设备（Apple Devices）**，再重新插拔数据线并在 iPhone 上点击「信任此电脑」。
3. **为什么插着电且满电了，索引还是显示“亮屏挂起”？**
   iOS 的重度后台索引任务（Spotlight 语义嵌入、相册分析）带有 `Require Device Inactivity` 与 `InUseChargingMode` 限制，**必须息屏锁屏 + 插电静置**才会全速运行。

## License
MIT
