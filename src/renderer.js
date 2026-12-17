'use strict';

const fs = require('fs');
const { execFile } = require('child_process');
const { CORE_PROCS, labelTask } = require('./parser');
const { getMessages } = require('./i18n');

const MAX_LOG_BYTES = 10 * 1024 * 1024; // 10 MB 自动轮转

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  magenta: '\x1b[35m',
  gray: '\x1b[90m',
};

function nowFullStr() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

// 计算东亚全角字符在终端中的显示列宽（CJK/全角符号占 2 列，其余占 1 列）
function charDisplayWidth(codePoint) {
  if (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    (codePoint >= 0x2e80 && codePoint <= 0xa4cf) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe10 && codePoint <= 0xfe6f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    (codePoint >= 0x1f300 && codePoint <= 0x1f9ff)
  ) {
    return 2;
  }
  return 1;
}

function truncateByWidth(str, maxCols) {
  let width = 0;
  let out = '';
  for (const ch of str) {
    const w = charDisplayWidth(ch.codePointAt(0));
    if (width + w > maxCols - 1) {
      return out + '…';
    }
    out += ch;
    width += w;
  }
  return str;
}

function makeBar(value, maxVal = 2000, width = 16) {
  const ratio = Math.min(1, Math.max(0, value / maxVal));
  const filled = value > 0 ? Math.max(1, Math.round(ratio * width)) : 0;
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}

function formatScreenBadge(screenState, lockState, inUseCharging, lang, useColor) {
  const t = getMessages(lang);
  const c = (color, txt) => (useColor ? `${color}${txt}${ANSI.reset}` : txt);

  let screenTxt;
  if (screenState === 'on') screenTxt = c(ANSI.yellow, t.screenOn);
  else if (screenState === 'off') screenTxt = c(ANSI.green, t.screenOff);
  else screenTxt = c(ANSI.gray, t.screenUnknown);

  let lockTxt = '';
  if (lockState === 'locked') lockTxt = ' / ' + c(ANSI.cyan, t.locked);
  else if (lockState === 'unlocked') lockTxt = ' / ' + c(ANSI.yellow, t.unlocked);

  const pauseTxt = inUseCharging ? ' ' + c(ANSI.red, t.inUsePaused) : '';
  return `${screenTxt}${lockTxt}${pauseTxt}`;
}

function rotateLogIfNeeded(logFile) {
  if (!logFile) return;
  try {
    if (fs.existsSync(logFile)) {
      const stat = fs.statSync(logFile);
      if (stat.size >= MAX_LOG_BYTES) {
        const backup = `${logFile}.1`;
        try { fs.unlinkSync(backup); } catch {}
        fs.renameSync(logFile, backup);
      }
    }
  } catch {}
}

function appendLogFile(logFile, lines) {
  if (!logFile) return;
  try {
    rotateLogIfNeeded(logFile);
    fs.appendFileSync(logFile, lines.join('\n') + '\n', 'utf8');
  } catch {}
}

function writeRoundToLog(logFile, ctx, res) {
  if (!logFile) return;
  const ts = nowFullStr();
  const out = [];
  out.push('');
  out.push(`[${ts}] Round #${ctx.round} (${ctx.windowSec}s) | ${ctx.deviceName} (iOS ${ctx.iosVersion}) | Batt ${ctx.battStr} | Screen:${res.screenState} Lock:${res.lockState} | Lines:${res.totalLines}`);

  const activeProcs = CORE_PROCS
    .filter((p) => res.procCount[p] > 0)
    .sort((a, b) => res.procCount[b] - res.procCount[a]);

  if (activeProcs.length > 0) {
    out.push('  [Procs] ' + activeProcs.map((p) => `${p.replace('.updater', '')}:${res.procCount[p]}`).join(', '));
  } else {
    out.push('  [Procs] idle');
  }

  if (res.newEvents.length > 0) {
    for (const ev of res.newEvents) {
      out.push(`  [Event/${ev.type}] ${ev.time} ${ev.text}`);
    }
  }

  if (res.nativeProgress) {
    const np = res.nativeProgress;
    out.push(`  [Native] ${np.percent.toFixed(1)}% display=${np.display} days=${np.days}${np.calculatedAtLocal ? ` calc=${np.calculatedAtLocal}` : ''}`);
  }
  if (res.runningTasks.length > 0) {
    out.push('  [Running] ' + res.runningTasks.map((t) => t.name.replace(/^com\.apple\./, '')).join(', '));
  }
  if (res.lastDasd) {
    out.push(`  [dasd] queued:${res.lastDasd.queuedTasks.length} paused:${res.lastDasd.pausedTasks.length} classA:${res.lastDasd.classATasks.length} fullRescore:${!!res.lastDasd.isFullRescore}`);
    res.lastDasd.queuedTasks.forEach((t, i) => out.push(`    ${i + 1}. ${labelTask(t, ctx.lang)}`));
    res.lastDasd.pausedTasks.forEach((t, i) => out.push(`    [Paused ${i + 1}] ${labelTask(t, ctx.lang)}`));
  }

  out.push(`  [Status] ${res.isQuiet ? `quiet (${ctx.cleanStreak}/${ctx.requiredRounds})` : 'active'}`);
  appendLogFile(logFile, out);
}

let cursorHidden = false;
function hideCursor() {
  if (process.stdout.isTTY && !cursorHidden) {
    process.stdout.write('\x1b[?25l');
    cursorHidden = true;
  }
}

function showCursor() {
  if (process.stdout.isTTY && cursorHidden) {
    process.stdout.write('\x1b[?25h');
    cursorHidden = false;
  }
}

function renderDashboard(ctx, res) {
  const { lang, plain, noColor, version } = ctx;
  const t = getMessages(lang);
  const useColor = !plain && !noColor && process.stdout.isTTY;
  const c = (color, txt) => (useColor ? `${color}${txt}${ANSI.reset}` : txt);

  const termCols = Math.max(60, Math.min(110, (process.stdout.columns || 80) - 2));
  const hr = '─'.repeat(Math.min(72, termCols));
  const lines = [];

  lines.push(c(ANSI.bold + ANSI.cyan, t.headerTitle(version, ctx.windowSec)));
  lines.push(c(ANSI.gray, hr));
  lines.push(
    `${t.deviceLabel}: ${c(ANSI.bold, ctx.deviceName)} (iOS ${ctx.iosVersion})   ` +
    `${t.batteryLabel}: ${c(ANSI.green, ctx.battStr)}   ` +
    `${t.statusLabel}: ${formatScreenBadge(res.screenState, res.lockState, res.inUseCharging, lang, useColor)}`
  );
  lines.push(
    `${t.timeLabel}: ${nowFullStr()}   ${t.roundLabel}: #${ctx.round}   ${t.totalLinesLabel}: ${res.totalLines} ${t.linesUnit}`
  );

  // 任务清零进度条
  let progressLine;
  if (res.seenTotal > 0) {
    const pct = Math.min(100, Math.round((res.completedTotal / res.seenTotal) * 100));
    const displayPct = (!res.isQuiet && pct === 100) ? 99 : pct;
    const bar = makeBar(displayPct, 100, 20);
    const suffix = (!res.isQuiet && pct === 100) ? t.progressDraining : '';
    progressLine = `${t.progressLabel}: ${c(displayPct === 100 ? ANSI.green : ANSI.cyan, bar)} ${c(ANSI.bold, `${displayPct}%`)} (${res.completedTotal}/${res.seenTotal})${c(ANSI.yellow, suffix)}`;
  } else if (res.isQuiet) {
    progressLine = `${t.progressLabel}: ${c(ANSI.green, makeBar(100, 100, 20))} ${c(ANSI.bold + ANSI.green, '100%')} ${t.progressNoPending}`;
  } else {
    progressLine = `${t.progressLabel}: ${c(ANSI.yellow, makeBar(50, 100, 20))} ${c(ANSI.yellow, t.progressTailRunning)}`;
  }
  lines.push(progressLine);

  // 官方原生 Spotlight 百分比（来自 os_trace_relay Debug 通道）
  if (ctx.nativeEnabled) {
    if (res.nativeProgress) {
      const np = res.nativeProgress;
      const pctNum = Number(np.percent.toFixed(1));
      const nBar = makeBar(pctNum, 100, 20);
      const col = pctNum >= 100 ? ANSI.green : ANSI.magenta;
      const meta = [t.nativeDisplay(np.display), np.calculatedAtLocal ? t.nativeCalcAt(np.calculatedAtLocal) : ''].filter(Boolean).join(', ');
      lines.push(`${t.nativeProgressLabel}: ${c(col, nBar)} ${c(ANSI.bold, `${np.percent.toFixed(1)}%`)} ${c(ANSI.gray, `(${meta})`)}`);
    } else {
      lines.push(`${t.nativeProgressLabel}: ${c(ANSI.gray, t.nativeWaitingHint)}`);
    }
  }
  lines.push(c(ANSI.gray, hr));

  // [1] 四大里程碑阶段状态
  lines.push(c(ANSI.bold, t.secStages));
  for (const st of res.stages) {
    let badge;
    if (st.status === 'running') badge = c(ANSI.yellow + ANSI.bold, t.stageRunning);
    else if (st.status === 'queued') badge = c(ANSI.cyan, t.stageQueued(st.queuedCnt));
    else if (st.status === 'done') badge = c(ANSI.green, t.stageDone);
    else badge = c(ANSI.gray, t.stageIdle);

    const detail = st.procLines > 0 ? c(ANSI.gray, ` (${st.procLines} ${t.linesUnit}/${ctx.windowSec}s)`) : '';
    lines.push(`  ${badge} ${st.label}${detail}`);
  }

  // [2] 核心引擎活跃度
  lines.push('');
  lines.push(c(ANSI.bold, t.secProcs(ctx.windowSec)));
  const activeProcs = CORE_PROCS
    .filter((p) => res.procCount[p] > 0)
    .sort((a, b) => res.procCount[b] - res.procCount[a]);

  if (activeProcs.length === 0) {
    lines.push('  ' + c(ANSI.green, t.allQuietProcs));
  } else {
    for (const p of activeProcs) {
      const name = p.replace('.updater', '').padEnd(21, ' ');
      const count = res.procCount[p];
      const bar = makeBar(count, 2000, 14);
      const col = count >= 500 ? ANSI.yellow : (count >= 100 ? ANSI.cyan : ANSI.gray);
      lines.push(`  ${name} ${c(col, bar)} ${String(count).padStart(5, ' ')} ${t.linesUnit}`);
    }
  }

  // [3] 任务队列
  lines.push('');
  const runningCount = res.runningTasks.length;
  const queuedCount = res.lastDasd ? res.lastDasd.queuedTasks.length : 0;
  const pausedCount = res.lastDasd ? res.lastDasd.pausedTasks.length : 0;
  const classACount = res.lastDasd ? res.lastDasd.classATasks.length : 0;
  const dasdTag = res.lastDasd
    ? (res.sawDasdEval ? t.tagJustNow : t.tagRecent(res.lastDasd.time))
    : t.tagWaiting;

  lines.push(
    c(ANSI.bold, t.secQueue(dasdTag)) +
    `  ${t.cntRunning}: ${c(ANSI.green, String(runningCount))}  ${t.cntQueued}: ${c(ANSI.cyan, String(queuedCount))}  ${t.cntPaused}: ${c(ANSI.yellow, String(pausedCount))}  ${t.cntClassA}: ${c(ANSI.magenta, String(classACount))}`
  );

  const taskWidth = Math.max(40, termCols - 8);
  if (runningCount > 0) {
    lines.push('  ' + c(ANSI.green, t.subRunning));
    res.runningTasks.slice(0, 6).forEach((item) => {
      const lbl = truncateByWidth(labelTask(item.name, lang), taskWidth - 14);
      lines.push(`    • ${lbl} ${c(ANSI.gray, t.startedAt(item.startedAt))}`);
    });
  }

  if (queuedCount > 0) {
    lines.push('  ' + c(ANSI.cyan, t.subQueued));
    res.lastDasd.queuedTasks.slice(0, 10).forEach((item, idx) => {
      const lbl = truncateByWidth(labelTask(item, lang), taskWidth);
      lines.push(`    ${String(idx + 1).padStart(2, ' ')}. ${lbl}`);
    });
    if (queuedCount > 10) {
      lines.push(c(ANSI.gray, `    ${t.moreOmitted(queuedCount - 10)}`));
    }
  }

  if (pausedCount > 0) {
    lines.push('  ' + c(ANSI.yellow, t.subPaused));
    res.lastDasd.pausedTasks.slice(0, 6).forEach((item, idx) => {
      const lbl = truncateByWidth(labelTask(item, lang), taskWidth);
      lines.push(`    ${idx + 1}. ${lbl}`);
    });
  }

  if (runningCount === 0 && queuedCount === 0 && pausedCount === 0) {
    lines.push('  ' + c(ANSI.green, t.noPendingTasks));
  }

  // [4] 最近事件
  lines.push('');
  lines.push(c(ANSI.bold, t.secEvents));
  if (res.events.length === 0) {
    lines.push('  ' + c(ANSI.gray, t.noEvents));
  } else {
    const evWidth = Math.max(36, termCols - 22);
    for (const ev of res.events.slice(0, 6)) {
      const badgeColor =
        ev.type === 'SCREEN' ? ANSI.yellow :
        ev.type === 'LOCK' ? ANSI.magenta :
        ev.type === 'NATIVE' ? ANSI.bold + ANSI.green :
        ev.type === 'DONE' ? ANSI.green : ANSI.cyan;
      const text = truncateByWidth(ev.text, evWidth);
      lines.push(`  ${c(ANSI.gray, ev.time)} ${c(badgeColor, `[${ev.type.padEnd(6, ' ')}]`)} ${text}`);
    }
  }

  // 底部状态栏
  lines.push(c(ANSI.gray, hr));
  if (res.isQuiet) {
    lines.push(c(ANSI.green + ANSI.bold, t.footerQuiet(ctx.cleanStreak, ctx.requiredRounds)));
  } else {
    lines.push(c(ANSI.yellow, t.footerRunning));
  }
  if (ctx.logFile) {
    lines.push(c(ANSI.gray, `${t.logLabel}: ${truncateByWidth(ctx.logFile, termCols - 8)}`));
  }

  if (plain) {
    console.log('\n' + lines.join('\n') + '\n');
  } else {
    hideCursor();
    // 归位覆写 + 清理行尾 + 清理屏底，避免全屏清屏闪烁
    const frame = '\x1b[H' + lines.map((l) => l + '\x1b[K').join('\n') + '\x1b[J\n';
    process.stdout.write(frame);
  }
}

function notifyComplete(title, message) {
  if (process.platform === 'win32') {
    const psScript = `
      [System.Media.SystemSounds]::Exclamation.Play();
      Add-Type -AssemblyName System.Windows.Forms;
      [System.Windows.Forms.MessageBox]::Show('${message.replace(/'/g, "''")}', '${title.replace(/'/g, "''")}', 'OK', 'Information') | Out-Null
    `;
    execFile('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', psScript], () => {});
  } else if (process.platform === 'darwin') {
    const osa = `display notification "${message.replace(/"/g, '\\"')}" with title "${title.replace(/"/g, '\\"')}" sound name "Glass"`;
    execFile('osascript', ['-e', osa], () => {});
  }
}

module.exports = {
  renderDashboard,
  writeRoundToLog,
  appendLogFile,
  notifyComplete,
  nowFullStr,
  showCursor,
  truncateByWidth,
};
