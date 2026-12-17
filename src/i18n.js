'use strict';

const MESSAGES = {
  zh: {
    windowTitle: 'iPhone 后台索引实时监测 (TUI)',
    headerTitle: (ver, sec) => `iPhone 后台索引实时监测 v${ver}  (零 Token 离线版 · 每 ${sec} 秒刷新)`,
    deviceLabel: '设备',
    batteryLabel: '电量',
    statusLabel: '状态',
    timeLabel: '时间',
    roundLabel: '轮次',
    totalLinesLabel: '本轮总日志',
    linesUnit: '行',
    battCharging: '充电中',
    battFullPlugged: '已充满/插电',
    battPlugged: '已插电',
    battUnplugged: '未充电',
    screenOn: '亮屏',
    screenOff: '息屏',
    screenUnknown: '屏幕待检测',
    locked: '已锁屏',
    unlocked: '已解锁',
    inUsePaused: '[亮屏挂起中]',
    progressLabel: '任务清零进度',
    nativeProgressLabel: '官方原生进度',
    nativeWaitingHint: '等待读取（打开手机「设置 → 搜索」可即时触发）',
    nativeCalcAt: (t) => `计算于 ${t}`,
    nativeDisplay: (d) => `设置UI=${d}`,
    progressDraining: ' (队列已空，进程收尾中)',
    progressNoPending: '(当前无待办索引任务)',
    progressTailRunning: '队列已空，后台进程收尾执行中...',
    secStages: '[1] 后台重建阶段总览',
    stageRunning: '[▶ 进行中]',
    stageQueued: (n) => `[⏳ 排队 ${n}]`,
    stageDone: '[✓ 已静默]',
    stageIdle: '[✓ 无待办]',
    secProcs: (sec) => `[2] 索引引擎实时活跃度 (近 ${sec} 秒)`,
    allQuietProcs: '全部索引进程静默 (0 行)',
    secQueue: (tag) => `[3] 任务队列 (${tag})`,
    tagJustNow: '刚刚更新',
    tagRecent: (t) => `最近 ${t}`,
    tagWaiting: '等待评估',
    cntRunning: '运行中',
    cntQueued: '排队',
    cntPaused: '亮屏挂起',
    cntClassA: '仅限解锁',
    subRunning: '▶ 正在运行:',
    subQueued: '⏳ 排队等待:',
    subPaused: '⏸ 因亮屏使用暂停 (请息屏充电):',
    startedAt: (t) => `[${t} 启动]`,
    moreOmitted: (n) => `... 其余 ${n} 项省略（完整列表见 monitor.log）`,
    noPendingTasks: '✓ 当前无排队或挂起的后台索引任务',
    secEvents: '[4] 最近事件记录 (亮屏 / 解锁 / 任务动态)',
    noEvents: '暂无新事件',
    footerQuiet: (c, req) => `状态: 本轮已静默 — 连续达标 ${c}/${req} 轮（达标后自动提醒退出）`,
    footerRunning: '状态: 后台索引仍在推进中...  (按 Ctrl+C 可随时退出)',
    logLabel: '日志',
    connecting: (sec) => `正在连接已插入的 iPhone，请稍候（首次刷新需要 ${sec} 秒）...`,
    reconnecting: (err) => `连接中断: ${err}，5 秒后自动重连...`,
    retrying: (err) => `连接失败: ${err}，5 秒后自动重试...`,
    doneTitle: 'iPhone 后台索引已完成',
    doneMsg: (name, sec) => `iPhone (${name}) 后台索引已全部跑完并持续静默超过 ${sec} 秒！`,
    unknownArg: (arg) => `未知参数: ${arg}（运行 --help 查看帮助）`,
    exitedByUser: '用户已手动停止监测。',
    helpText: `
ios-index-monitor - 零依赖实时监测 iPhone 后台索引与媒体分析进度

用法:
  ios-index-monitor [选项]
  node bin/cli.js [选项]

选项:
  -i, --interval <秒>       刷新间隔秒数（默认: 10）
  --quiet-seconds <秒>      连续静默多久判定完成并提醒（默认: 120）
  --plain                   使用纯文本滚动输出（不启用清屏 TUI 面板）
  --once                    仅采集 1 轮后退出
  --lang <zh|en>            界面与任务说明语言（默认: zh）
  --udid <UDID>             指定目标设备 UDID（多设备连接时使用）
  --log <文件路径>           指定日志输出路径（默认: ./monitor.log）
  --no-log                  不写入本地日志文件
  --no-color                禁用终端 ANSI 颜色输出
  --no-native               禁用 os_trace_relay 原生百分比辅助通道
  --no-notify               完成后不弹出系统提醒
  -v, --version             显示版本号
  -h, --help                显示帮助信息
`,
  },
  en: {
    windowTitle: 'iOS Index Monitor (TUI)',
    headerTitle: (ver, sec) => `iOS Background Index Monitor v${ver}  (Offline · ${sec}s refresh)`,
    deviceLabel: 'Device',
    batteryLabel: 'Battery',
    statusLabel: 'State',
    timeLabel: 'Time',
    roundLabel: 'Round',
    totalLinesLabel: 'Syslog',
    linesUnit: 'lines',
    battCharging: 'Charging',
    battFullPlugged: 'Full/Plugged',
    battPlugged: 'Plugged',
    battUnplugged: 'Unplugged',
    screenOn: 'Screen ON',
    screenOff: 'Screen OFF',
    screenUnknown: 'Screen --',
    locked: 'Locked',
    unlocked: 'Unlocked',
    inUsePaused: '[InUse Paused]',
    progressLabel: 'Queue Progress',
    nativeProgressLabel: 'Native Progress',
    nativeWaitingHint: 'Waiting (open Settings -> Search on iPhone to trigger)',
    nativeCalcAt: (t) => `calc ${t}`,
    nativeDisplay: (d) => `UI=${d}`,
    progressDraining: ' (queue empty, finishing tail)',
    progressNoPending: '(no pending indexing tasks)',
    progressTailRunning: 'Queue empty, background daemon finishing...',
    secStages: '[1] Rebuild Pipeline Stages',
    stageRunning: '[▶ Running ]',
    stageQueued: (n) => `[⏳ Queued ${n}]`,
    stageDone: '[✓ Quiet   ]',
    stageIdle: '[✓ Idle    ]',
    secProcs: (sec) => `[2] Indexing Daemon Activity (last ${sec}s)`,
    allQuietProcs: 'All indexing daemons idle (0 lines)',
    secQueue: (tag) => `[3] Task Queue (${tag})`,
    tagJustNow: 'just updated',
    tagRecent: (t) => `last ${t}`,
    tagWaiting: 'waiting eval',
    cntRunning: 'Running',
    cntQueued: 'Queued',
    cntPaused: 'Paused',
    cntClassA: 'ClassA',
    subRunning: '▶ Running:',
    subQueued: '⏳ Queued:',
    subPaused: '⏸ Paused while in use (lock screen while plugged in):',
    startedAt: (t) => `[started ${t}]`,
    moreOmitted: (n) => `... ${n} more omitted (see monitor.log)`,
    noPendingTasks: '✓ No queued or paused indexing tasks',
    secEvents: '[4] Recent Events (Screen / Lock / Tasks)',
    noEvents: 'No events yet',
    footerQuiet: (c, req) => `Status: Quiet — ${c}/${req} consecutive rounds (auto-notify on completion)`,
    footerRunning: 'Status: Background indexing in progress...  (Press Ctrl+C to stop)',
    logLabel: 'Log',
    connecting: (sec) => `Connecting to USB iPhone (first refresh in ${sec}s)...`,
    reconnecting: (err) => `Disconnected: ${err}. Reconnecting in 5s...`,
    retrying: (err) => `Connection failed: ${err}. Retrying in 5s...`,
    doneTitle: 'iPhone Background Indexing Complete',
    doneMsg: (name, sec) => `iPhone (${name}) background indexing finished and stayed quiet for ${sec}s!`,
    unknownArg: (arg) => `Unknown option: ${arg} (run --help for usage)`,
    exitedByUser: 'Monitoring stopped by user.',
    helpText: `
ios-index-monitor - Zero-dependency CLI dashboard for iPhone background indexing

Usage:
  ios-index-monitor [options]
  node bin/cli.js [options]

Options:
  -i, --interval <sec>      Refresh interval in seconds (default: 10)
  --quiet-seconds <sec>     Quiet duration before completion alert (default: 120)
  --plain                   Plain scrolling output (disable TUI)
  --once                    Sample 1 round and exit
  --lang <zh|en>            Display language (default: zh)
  --udid <UDID>             Target device UDID when multiple devices are connected
  --log <path>              Log file path (default: ./monitor.log)
  --no-log                  Disable local log file
  --no-color                Disable ANSI colors
  --no-native               Disable os_trace_relay native percentage channel
  --no-notify               Disable completion desktop alert
  -v, --version             Show version
  -h, --help                Show help
`,
  },
};

function getMessages(lang) {
  return MESSAGES[lang === 'en' ? 'en' : 'zh'];
}

module.exports = {
  getMessages,
};
