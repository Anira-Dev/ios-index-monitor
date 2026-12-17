#!/usr/bin/env node
'use strict';

const path = require('path');
const pkg = require('../package.json');
const { openSyslogStream, openOsTraceStream, createOsTraceFrameParser, queryBattery } = require('../src/usbmux');
const { IndexMonitorTracker } = require('../src/parser');
const { getMessages } = require('../src/i18n');
const {
  renderDashboard,
  writeRoundToLog,
  appendLogFile,
  notifyComplete,
  nowFullStr,
  showCursor,
} = require('../src/renderer');

function parseArgs(argv) {
  const opts = {
    windowSec: 10,
    quietSec: 120,
    plain: false,
    once: false,
    lang: 'zh',
    notify: true,
    noColor: false,
    nativeEnabled: true,
    udid: null,
    logFile: path.join(process.cwd(), 'monitor.log'),
    help: false,
    version: false,
    unknown: null,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '-v' || a === '--version') opts.version = true;
    else if (a === '--plain') opts.plain = true;
    else if (a === '--once') opts.once = true;
    else if (a === '--no-notify') opts.notify = false;
    else if (a === '--no-color') opts.noColor = true;
    else if (a === '--no-native') opts.nativeEnabled = false;
    else if (a === '--no-log') opts.logFile = null;
    else if ((a === '-i' || a === '--interval') && argv[i + 1]) opts.windowSec = Math.max(3, parseInt(argv[++i], 10) || 10);
    else if (a === '--quiet-seconds' && argv[i + 1]) opts.quietSec = Math.max(10, parseInt(argv[++i], 10) || 120);
    else if (a === '--lang' && argv[i + 1]) opts.lang = argv[++i] === 'en' ? 'en' : 'zh';
    else if (a === '--udid' && argv[i + 1]) opts.udid = argv[++i];
    else if (a === '--log' && argv[i + 1]) opts.logFile = path.resolve(argv[++i]);
    else if (/^\d+$/.test(a)) opts.windowSec = Math.max(3, parseInt(a, 10));
    else opts.unknown = a;
  }
  return opts;
}

function formatBattery(batt, lang) {
  const t = getMessages(lang);
  if (!batt) return '?';
  const cap = batt.BatteryCurrentCapacity !== undefined ? batt.BatteryCurrentCapacity : '?';
  let state = t.battUnplugged;
  if (batt.BatteryIsCharging) state = t.battCharging;
  else if (batt.FullyCharged && batt.ExternalConnected) state = t.battFullPlugged;
  else if (batt.ExternalConnected) state = t.battPlugged;
  return `${cap}%(${state})`;
}

let activeLogSock = null;
let activeTraceSock = null;

async function runSession(opts, state, tracker) {
  const t = getMessages(opts.lang);
  const { deviceId, pairRecord, info, batt, logSock } = await openSyslogStream(opts.udid, opts.lang);
  activeLogSock = logSock;

  // 并行启动 os_trace_relay 辅助通道（失败自动静默降级，不影响主面板）
  let traceSock = null;
  if (opts.nativeEnabled) {
    try {
      traceSock = await openOsTraceStream(deviceId, pairRecord, opts.lang);
      activeTraceSock = traceSock;
      const onTraceChunk = createOsTraceFrameParser((text) => tracker.feedNativeTrace(text));
      traceSock.on('data', onTraceChunk);
      traceSock.on('error', () => {
        try { traceSock.destroy(); } catch {}
        if (activeTraceSock === traceSock) activeTraceSock = null;
        traceSock = null;
      });
    } catch {
      traceSock = null;
    }
  }

  let battStr = formatBattery(batt, opts.lang);
  let lastBattQuery = Date.now();

  appendLogFile(opts.logFile, [
    '============================================================',
    `[${nowFullStr()}] Connected: ${info.DeviceName} (iOS ${info.ProductVersion}) | Batt ${battStr}`,
  ]);

  let carry = '';
  // 流式逐行送入解析器，内存占用恒定极低
  logSock.on('data', (chunk) => {
    const text = carry + chunk.toString('utf8').replace(/\0/g, '');
    const parts = text.split(/\r?\n/);
    carry = parts.pop() || '';
    for (const p of parts) {
      if (p) tracker.feedLine(p);
    }
  });

  return new Promise((resolve) => {
    let finished = false;
    const cleanup = (reason) => {
      if (finished) return;
      finished = true;
      clearInterval(timer);
      if (activeLogSock === logSock) activeLogSock = null;
      if (traceSock) {
        if (activeTraceSock === traceSock) activeTraceSock = null;
        try { traceSock.destroy(); } catch {}
      }
      try { logSock.destroy(); } catch {}
      resolve(reason);
    };

    logSock.on('error', (err) => cleanup({ error: err.message }));
    logSock.on('close', () => cleanup({ error: opts.lang === 'en' ? 'Device disconnected' : '设备连接已断开' }));

    const requiredRounds = Math.max(2, Math.ceil(opts.quietSec / opts.windowSec));

    const timer = setInterval(() => {
      state.round++;

      // 每 60 秒静默刷新一次电量
      if (Date.now() - lastBattQuery >= 60000) {
        lastBattQuery = Date.now();
        queryBattery(deviceId, pairRecord, opts.lang)
          .then((b) => { battStr = formatBattery(b, opts.lang); })
          .catch(() => {});
      }

      const res = tracker.flushWindow();
      if (res.isQuiet) state.cleanStreak++;
      else state.cleanStreak = 0;

      const ctx = {
        version: pkg.version,
        round: state.round,
        windowSec: opts.windowSec,
        deviceName: info.DeviceName || 'iPhone',
        iosVersion: info.ProductVersion || '?',
        battStr,
        cleanStreak: state.cleanStreak,
        requiredRounds,
        lang: opts.lang,
        plain: opts.plain,
        noColor: opts.noColor,
        nativeEnabled: opts.nativeEnabled,
        logFile: opts.logFile,
      };

      writeRoundToLog(opts.logFile, ctx, res);
      renderDashboard(ctx, res);

      if (opts.once) {
        cleanup({ done: true });
        return;
      }

      if (state.cleanStreak >= requiredRounds) {
        const doneMsg = t.doneMsg(ctx.deviceName, opts.quietSec);
        appendLogFile(opts.logFile, [`[${nowFullStr()}] ✅ ${doneMsg}`]);
        showCursor();
        console.log(`\n✅ ${doneMsg}\n`);
        if (opts.notify) {
          notifyComplete(t.doneTitle, doneMsg);
        }
        cleanup({ done: true });
      }
    }, opts.windowSec * 1000);
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const t = getMessages(opts.lang);

  if (opts.version) {
    console.log(`ios-index-monitor v${pkg.version}`);
    process.exit(0);
  }
  if (opts.help) {
    console.log(t.helpText);
    process.exit(0);
  }
  if (opts.unknown) {
    console.error(t.unknownArg(opts.unknown));
    process.exit(1);
  }

  const handleExit = () => {
    showCursor();
    if (activeLogSock) {
      try { activeLogSock.destroy(); } catch {}
    }
    if (activeTraceSock) {
      try { activeTraceSock.destroy(); } catch {}
    }
    appendLogFile(opts.logFile, [`[${nowFullStr()}] ${t.exitedByUser}`]);
    console.log(`\n${t.exitedByUser}`);
    process.exit(0);
  };
  process.on('SIGINT', handleExit);
  process.on('SIGTERM', handleExit);

  if (!opts.plain && process.stdout.isTTY) {
    process.stdout.write(`\x1b]0;${t.windowTitle}\x07`);
    process.stdout.write('\x1b[2J\x1b[H');
  }

  const state = { round: 0, cleanStreak: 0 };
  const tracker = new IndexMonitorTracker(opts.lang);

  console.log(t.connecting(opts.windowSec));

  while (true) {
    try {
      const result = await runSession(opts, state, tracker);
      if (result && result.done) break;
      showCursor();
      console.log(`[${nowFullStr()}] ${t.reconnecting(result?.error || '?')}`);
    } catch (err) {
      showCursor();
      console.log(`[${nowFullStr()}] ${t.retrying(err.message)}`);
    }
    if (opts.once) break;
    await new Promise((r) => setTimeout(r, 5000));
  }
  showCursor();
}

main();
