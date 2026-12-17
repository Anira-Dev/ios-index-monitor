'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { IndexMonitorTracker, classifyStage } = require('../src/parser');
const { parseSimplePlist, parseDeviceList } = require('../src/usbmux');

test('1. 同轮内 Evaluating -> STARTED -> COMPLETED 不会回流到 queued', () => {
  const tracker = new IndexMonitorTracker('zh');
  const res = tracker.processWindow([
    'Dec 17 16:53:32 iPhone dasd[87] <Notice>: Rescoring all 1100 pending activities [Periodic timer fired]',
    'Dec 17 16:53:32 iPhone dasd[87] <Notice>: Evaluating 1 activities (initial candidates: 1100, passenger candidates: 100)',
    'Dec 17 16:53:32 iPhone dasd[87] <Notice>: com.apple.mediaanalysisd.photos.face:ECB024:[',
    '\t{name: Activity Group Policy, policyWeight: 0.500, response: {MNP, 0.00, [{com.apple.dasd.defaultIntensive.currentAvailableLimit == 0}]}}',
    ' ], Decision: MNP}',
    'Dec 17 16:53:32 iPhone dasd[87] <Notice>: Launching com.apple.mediaanalysisd.photos.face:ECB024 at Utility QoS (reasons: none)',
    'Dec 17 16:53:32 iPhone dasd[87] <Notice>: COMPLETED <_DASActivity: "com.apple.mediaanalysisd.photos.face:ECB024", Maintenance, 60s>',
  ]);

  assert.equal(res.lastDasd.queuedTasks.length, 0);
  assert.equal(res.runningTasks.length, 0);
  assert.equal(res.completedTotal, 1);
  assert.equal(res.seenTotal, 1);
});

test('2. 局部评估桶（非 Rescoring all）不会误将未扫到的任务标为完成', () => {
  const tracker = new IndexMonitorTracker('zh');
  // 第 1 轮：全量扫描发现 2 个核心任务
  const r1 = tracker.processWindow([
    'Dec 17 16:49:34 iPhone dasd[87] <Notice>: Rescoring all 1105 pending activities [Periodic timer fired]',
    'Dec 17 16:49:34 iPhone dasd[87] <Notice>: Evaluating 2 activities (initial candidates: 1105, passenger candidates: 100)',
    'Dec 17 16:49:34 iPhone dasd[87] <Notice>: com.apple.spotlightknowledged.pipelines.fullembedding.processing.backlog:2C7128:[',
    '\t{name: Activity Group Policy, policyWeight: 0.500, response: {MNP, 0.00, [{com.apple.dasd.defaultIntensive.currentAvailableLimit == 0}]}}',
    ' ], Decision: MNP}',
    'Dec 17 16:49:34 iPhone dasd[87] <Notice>: com.apple.mediaanalysisd.photos.ocr:A1B2C3:[',
    '\t{name: Activity Group Policy, policyWeight: 0.500, response: {MNP, 0.00, [{com.apple.dasd.defaultIntensive.currentAvailableLimit == 0}]}}',
    ' ], Decision: MNP}',
  ]);
  assert.equal(r1.seenTotal, 2);
  assert.equal(r1.completedTotal, 0);
  assert.equal(r1.lastDasd.queuedTasks.length, 2);

  // 第 2 轮：局部评估（initial candidates: 530，无 Rescoring all），只扫到 1 个新任务
  const r2 = tracker.processWindow([
    'Dec 17 16:49:44 iPhone dasd[87] <Notice>: Evaluating 1 activities (initial candidates: 530, passenger candidates: 10)',
    'Dec 17 16:49:44 iPhone dasd[87] <Notice>: com.apple.email.back-fill-message-bodies:67935C:[',
    '\t{name: Activity Group Policy, policyWeight: 0.500, response: {MNP, 0.00, [{com.apple.dasd.defaultIntensive.currentAvailableLimit == 0}]}}',
    ' ], Decision: MNP}',
  ]);
  // 进度条不能虚跳，之前 2 个仍在队列中，总数变为 3
  assert.equal(r2.completedTotal, 0);
  assert.equal(r2.seenTotal, 3);
  assert.equal(r2.lastDasd.queuedTasks.length, 3);
});

test('3. 真正的 Rescoring all 扫描中消失的任务正确计为已完成', () => {
  const tracker = new IndexMonitorTracker('zh');
  tracker.processWindow([
    'Dec 17 16:49:34 iPhone dasd[87] <Notice>: Rescoring all 1105 pending activities [Periodic timer fired]',
    'Dec 17 16:49:34 iPhone dasd[87] <Notice>: Evaluating 2 activities (initial candidates: 1105, passenger candidates: 100)',
    'Dec 17 16:49:34 iPhone dasd[87] <Notice>: com.apple.mediaanalysisd.photos.ocr:A1B2C3:[',
    '\t{name: Activity Group Policy, policyWeight: 0.500, response: {MNP, 0.00, []}}',
    ' ], Decision: MNP}',
    'Dec 17 16:49:34 iPhone dasd[87] <Notice>: com.apple.email.back-fill-message-bodies:67935C:[',
    '\t{name: Activity Group Policy, policyWeight: 0.500, response: {MNP, 0.00, []}}',
    ' ], Decision: MNP}',
  ]);

  const r2 = tracker.processWindow([
    'Dec 17 16:50:34 iPhone dasd[87] <Notice>: Rescoring all 1104 pending activities [Periodic timer fired]',
    'Dec 17 16:50:34 iPhone dasd[87] <Notice>: Evaluating 1 activities (initial candidates: 1104, passenger candidates: 100)',
    'Dec 17 16:50:34 iPhone dasd[87] <Notice>: com.apple.email.back-fill-message-bodies:67935C:[',
    '\t{name: Activity Group Policy, policyWeight: 0.500, response: {MNP, 0.00, []}}',
    ' ], Decision: MNP}',
  ]);
  assert.equal(r2.seenTotal, 2);
  assert.equal(r2.completedTotal, 1);
  assert.deepEqual(r2.lastDasd.queuedTasks, ['com.apple.email.back-fill-message-bodies']);
});

test('4. dasd 多行策略块精准识别 InUseChargingMode 与 classALocked，不跨任务串台', () => {
  const tracker = new IndexMonitorTracker('zh');
  const res = tracker.processWindow([
    'Dec 17 15:42:24 iPhone dasd[87] <Notice>: Rescoring all 1100 pending activities [Periodic timer fired]',
    'Dec 17 15:42:24 iPhone dasd[87] <Notice>: Evaluating 3 activities (initial candidates: 1100, passenger candidates: 50)',
    'Dec 17 15:42:24 iPhone dasd[87] <Notice>: com.apple.mediaanalysisd.progress:ECB024:[',
    '\t{name: Policy1, response: {MNP, 0.00, []}}',
    '\t{name: Policy2, response: {MNP, 0.00, []}}',
    '\t{name: Policy3, response: {MNP, 0.00, []}}',
    '\t{name: Policy4, response: {MNP, 0.00, []}}',
    '\t{name: CPM Mode Policy, policyWeight: 1.000, response: {MNP, 0.00, [{activeMode == InUseChargingMode}]}}',
    ' ], Decision: MNP}',
    'Dec 17 15:42:24 iPhone dasd[87] <Notice>: com.apple.spotlightknowledged.pipelines.embedding.index-processing.ab:930055:[',
    '\t{name: File Protection Policy, policyWeight: 0.010, response: {AMNP, 0.00, [{classALocked == 1 && activityFileProtection == ClassA}]}}',
    ' ], Decision: AMNP}',
    'Dec 17 15:42:24 iPhone dasd[87] <Notice>: com.apple.email.back-fill-message-bodies:67935C:[',
    '\t{name: Activity Group Policy, policyWeight: 0.500, response: {MNP, 0.00, [{com.apple.dasd.defaultIntensive.currentAvailableLimit == 0}]}}',
    ' ], Decision: MNP}',
    // 干扰行：不应被误塞进 queued
    "Dec 17 15:42:24 iPhone dasd[87] <Notice>: 'com.apple.spotlightknowledged.task:EF6588' has compatibility score of 0.100000 with 'com.apple.mediaanalysisd.photos.scene:112233'.",
  ]);

  assert.deepEqual(res.lastDasd.pausedTasks, ['com.apple.mediaanalysisd.progress']);
  assert.deepEqual(res.lastDasd.classATasks, ['com.apple.spotlightknowledged.pipelines.embedding.index-processing.ab']);
  assert.deepEqual(res.lastDasd.queuedTasks, ['com.apple.email.back-fill-message-bodies']);
});

test('5. 同轮先亮屏再息屏按顺序记录两次事件，且最终状态为 off', () => {
  const tracker = new IndexMonitorTracker('zh');
  const res = tracker.processWindow([
    'Dec 17 16:40:01 iPhone powerexperienced[129] <Notice>: evaluatePowerMode: <private>: 0 display 1, audioSession 0',
    'Dec 17 16:40:06 iPhone powerexperienced[129] <Notice>: evaluatePowerMode: <private>: 0 display 0, audioSession 0',
  ]);

  assert.equal(res.screenState, 'off');
  const screenEvents = res.newEvents.filter((e) => e.type === 'SCREEN');
  assert.equal(screenEvents.length, 2);
  assert.match(screenEvents[0].text, /亮起/);
  assert.match(screenEvents[1].text, /熄灭/);
});

test('6. 仅亮屏看锁屏（仅 display=1）不误判为 unlocked', () => {
  const tracker = new IndexMonitorTracker('zh');
  tracker.processWindow([
    'Dec 17 16:40:00 iPhone dasd[87] <Notice>: com.apple.spotlightknowledged.pipelines.embedding.index-processing.ab:930055:[',
    '\t{name: File Protection Policy, response: {AMNP, 0.00, [{classALocked == 1 && activityFileProtection == ClassA}]}}',
    ' ], Decision: AMNP}',
  ]);
  assert.equal(tracker.lockState, 'locked');

  const res = tracker.processWindow([
    'Dec 17 16:40:10 iPhone powerexperienced[129] <Notice>: evaluatePowerMode: <private>: 0 display 1, audioSession 0',
  ]);
  assert.equal(res.screenState, 'on');
  assert.equal(res.lockState, 'locked');
});

test('7. 四大阶段排队数互斥无重复计数，之和严格等于总排队数', () => {
  const tracker = new IndexMonitorTracker('zh');
  const tasks = [
    'com.apple.spotlightknowledged.pipelines.glpmailattachments.processing.backlog',
    'com.apple.email.back-fill-message-bodies',
    'com.apple.spotlightknowledged.pipelines.fullembedding.processing.backlog',
    'com.apple.mediaanalysisd.photos.ocr',
    'com.apple.proactive.ProactiveHarvesting.Harvest.PeriodicBackground',
  ];

  // 确认每个任务只归属唯一阶段
  assert.equal(classifyStage(tasks[0]), 'mail_search');
  assert.equal(classifyStage(tasks[1]), 'mail_search');
  assert.equal(classifyStage(tasks[2]), 'spotlight');
  assert.equal(classifyStage(tasks[3]), 'photos');
  assert.equal(classifyStage(tasks[4]), 'suggest');

  const lines = [
    'Dec 17 16:49:34 iPhone dasd[87] <Notice>: Rescoring all 1100 pending activities [Periodic timer fired]',
    'Dec 17 16:49:34 iPhone dasd[87] <Notice>: Evaluating 5 activities (initial candidates: 1100, passenger candidates: 100)',
  ];
  tasks.forEach((t, idx) => {
    const hex = String(100000 + idx);
    lines.push(`Dec 17 16:49:34 iPhone dasd[87] <Notice>: ${t}:${hex}:[`);
    lines.push('\t{name: Activity Group Policy, response: {MNP, 0.00, []}}');
    lines.push(' ], Decision: MNP}');
  });

  const res = tracker.processWindow(lines);
  const stageSum = res.stages.reduce((acc, s) => acc + s.queuedCnt, 0);
  assert.equal(res.lastDasd.queuedTasks.length, 5);
  assert.equal(stageSum, 5);
});

test('8. parseSimplePlist 正确反转义 XML 实体（如设备名中的撇号和 &）', () => {
  const xml = '<dict><key>DeviceName</key><string>Anira&apos;s iPhone &amp; Watch</string><key>ProductVersion</key><string>27.3</string></dict>';
  const parsed = parseSimplePlist(xml);
  assert.equal(parsed.DeviceName, "Anira's iPhone & Watch");
  assert.equal(parsed.ProductVersion, '27.3');
});

test('9. parseDeviceList 正确区分 Network 与 USB 连接条目', () => {
  const xml = `
    <array>
      <dict>
        <key>DeviceID</key><integer>2</integer>
        <key>Properties</key>
        <dict>
          <key>ConnectionType</key><string>Network</string>
          <key>SerialNumber</key><string>00008150-NET</string>
        </dict>
      </dict>
      <dict>
        <key>DeviceID</key><integer>1</integer>
        <key>Properties</key>
        <dict>
          <key>ConnectionType</key><string>USB</string>
          <key>SerialNumber</key><string>00008150-USB</string>
        </dict>
      </dict>
    </array>
  `;
  const list = parseDeviceList(xml);
  assert.equal(list.length, 2);
  assert.equal(list[0].connectionType, 'Network');
  assert.equal(list[1].connectionType, 'USB');
  assert.equal(list[1].udid, '00008150-USB');
});

test('10. feedNativeTrace 精准解析 fetchPipelineCompleteness 官方原生百分比', () => {
  const tracker = new IndexMonitorTracker('zh');
  tracker.feedNativeTrace(
    '/usr/libexec/spotlightknowledged.updater | SpotlightKnowledgeDaemon | fetchPipelineCompleteness: display=hidden days=1 percent=0.842500 calculatedAt=2026-12-17 09:02:57 +0000'
  );
  const res = tracker.flushWindow();
  assert.ok(res.nativeProgress);
  assert.equal(res.nativeProgress.display, 'hidden');
  assert.equal(res.nativeProgress.days, 1);
  assert.equal(Number(res.nativeProgress.percent.toFixed(2)), 84.25);
  assert.ok(res.newEvents.some((e) => e.type === 'NATIVE' && e.text.includes('84.3%')));
});

test('11. feedNativeTrace 精准识别 [LOCK] received locking / unlocking 原生锁屏事件', () => {
  const tracker = new IndexMonitorTracker('zh');
  tracker.feedNativeTrace('/usr/libexec/spotlightknowledged.updater | [LOCK] received locking');
  let res = tracker.flushWindow();
  assert.equal(res.lockState, 'locked');

  tracker.feedNativeTrace('/usr/libexec/spotlightknowledged.updater | [LOCK] received unlocking');
  res = tracker.flushWindow();
  assert.equal(res.lockState, 'unlocked');
});
