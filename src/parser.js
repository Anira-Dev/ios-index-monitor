'use strict';

const TRACKED_TASK_RE = /spotlightknowledged|mediaanalysisd|photoanalysisd|assetsd\.backgroundjobservice|ProactiveHarvesting|email\.back-fill|hybridsearch/i;

// 轻量日常增量 / UI 刷新任务（不计入主重建进度分母，也不打断静默完成倒计时）
const LIGHTWEIGHT_TASK_RE = /settings-ui-pipeline-completeness|\.priority$|urgent/i;

const CORE_PROCS = [
  'spotlightknowledged.updater',
  'hybridsearchd',
  'mediaanalysisd',
  'photoanalysisd',
  'suggestd',
  'searchd',
  'assetsd',
  'maild',
];

const TASK_DICTIONARY = [
  [/fullembedding\.processing\.backlog/i, { zh: 'Spotlight 全量语义嵌入积压', en: 'Spotlight Full Embedding Backlog' }],
  [/embedding\.index-processing\.ab/i, { zh: 'Spotlight 加密分区(A/B)嵌入索引', en: 'Spotlight Class A/B Embedding Index' }],
  [/all\.reindex\.ab/i, { zh: 'Spotlight 加密分区(A/B)全量重建', en: 'Spotlight Class A/B Full Reindex' }],
  [/settings-ui-pipeline-completeness/i, { zh: '设置页索引进度 UI 刷新', en: 'Settings UI Indexing Progress Sync' }],
  [/pipelines\.migration/i, { zh: 'Spotlight 索引数据迁移', en: 'Spotlight Index Migration' }],
  [/glpembedding/i, { zh: 'Spotlight GLP 语义嵌入', en: 'Spotlight GLP Embedding' }],
  [/glpindexing/i, { zh: 'Spotlight GLP 索引', en: 'Spotlight GLP Indexing' }],
  [/glpmailattachments/i, { zh: 'Spotlight 邮件附件索引', en: 'Spotlight Mail Attachments Index' }],
  [/glpinsightsembedding/i, { zh: 'Spotlight 洞察嵌入', en: 'Spotlight Insights Embedding' }],
  [/salientpostings/i, { zh: 'Spotlight 关键特征词索引', en: 'Spotlight Salient Postings' }],
  [/lssr5identificationdocuments/i, { zh: '证件文档语义索引', en: 'ID & Documents Semantic Index' }],
  [/lssr5eventsandorders/i, { zh: '日程与订单语义索引', en: 'Events & Orders Semantic Index' }],
  [/lssr5smartreplies/i, { zh: '智能回复语义索引', en: 'Smart Replies Semantic Index' }],
  [/lssr5carkeydata/i, { zh: '车钥匙数据语义索引', en: 'Car Key Data Semantic Index' }],
  [/spotlightknowledged\.task\.keyphrases/i, { zh: 'Spotlight 关键词短语提取', en: 'Spotlight Keyphrases Extraction' }],
  [/spotlightknowledged\.task/i, { zh: 'Spotlight 知识库后台任务', en: 'Spotlight Knowledge Task' }],
  [/mediaanalysisd\.photos\.face/i, { zh: '相册人脸识别', en: 'Photos Face Detection' }],
  [/mediaanalysisd\.photos\.person/i, { zh: '相册人物归类', en: 'Photos Person Recognition' }],
  [/mediaanalysisd\.photos\.full\.cluster/i, { zh: '相册人脸聚类', en: 'Photos Face Clustering' }],
  [/mediaanalysisd\.photos\.visualsearch/i, { zh: '相册视觉查找索引', en: 'Photos Visual Look Up' }],
  [/mediaanalysisd\.photos\.ocr/i, { zh: '相册图片文字识别 (OCR)', en: 'Photos Live Text / OCR' }],
  [/mediaanalysisd\.photos\.scene/i, { zh: '相册场景与物体识别', en: 'Photos Scene Classification' }],
  [/mediaanalysisd\.photos\.richcaption/i, { zh: '相册语义描述生成', en: 'Photos Rich Captioning' }],
  [/mediaanalysisd\.photos\.fullimage/i, { zh: '相册全图深度分析', en: 'Photos Full Image Analysis' }],
  [/mediaanalysisd\.photos\.textunderstanding/i, { zh: '相册文本语义理解', en: 'Photos Text Understanding' }],
  [/mediaanalysisd\.photos\.full/i, { zh: '相册全量媒体分析', en: 'Photos Full Media Analysis' }],
  [/mediaanalysisd\.progress/i, { zh: '相册/媒体分析进度汇总', en: 'Media Analysis Progress' }],
  [/photoanalysisd\.graph/i, { zh: '相册回忆与人物图谱构建', en: 'Photos Memories & Graph Build' }],
  [/photoanalysisd\.photolibrary/i, { zh: '相册图库元数据整理', en: 'Photo Library Maintenance' }],
  [/photoanalysisd/i, { zh: '照片深度分析', en: 'Photos Deep Analysis' }],
  [/assetsd\.backgroundjobservice\.duplicatedetector/i, { zh: '相册重复照片检测', en: 'Photos Duplicate Detector' }],
  [/assetsd\.backgroundjobservice\.cascadedonation/i, { zh: '相册搜索资产同步', en: 'Photos Cascade Donation' }],
  [/assetsd\.backgroundjobservice\.lowprioritysearch/i, { zh: '相册搜索索引更新', en: 'Photos Search Index Update' }],
  [/assetsd\.backgroundjobservice\.hubble/i, { zh: '相册视觉特征索引 (Hubble)', en: 'Photos Visual Feature Index (Hubble)' }],
  [/assetsd\.backgroundjobservice/i, { zh: '相册后台资产任务', en: 'Photos Assets Background Job' }],
  [/ProactiveHarvesting/i, { zh: 'Siri 建议/第三方 App 内容收割', en: 'Proactive Harvesting (Apps/Siri)' }],
  [/email\.back-fill/i, { zh: '邮件正文回填', en: 'Mail Message Bodies Backfill' }],
];

const STAGES = [
  { id: 'mail_search', zh: '基础搜索与邮件回填', en: 'Core Search & Mail Backfill', procs: ['searchd', 'maild'] },
  { id: 'spotlight', zh: 'Spotlight 语义嵌入与知识库', en: 'Spotlight Semantic & Knowledge', procs: ['spotlightknowledged.updater', 'hybridsearchd'] },
  { id: 'photos', zh: '相册人脸 / OCR / 场景 / 图谱', en: 'Photos Face / OCR / Scene / Graph', procs: ['mediaanalysisd', 'photoanalysisd', 'assetsd'] },
  { id: 'suggest', zh: 'Siri 建议与 App 内容收割', en: 'Siri Suggestions & App Harvesting', procs: ['suggestd'] },
];

// 互斥单归属阶段分类，确保四阶段计数之和严格等于总队列数
function classifyStage(taskName) {
  if (/email\.back-fill|glpmailattachments/i.test(taskName)) return 'mail_search';
  if (/spotlightknowledged|hybridsearch/i.test(taskName)) return 'spotlight';
  if (/mediaanalysisd|photoanalysisd|assetsd/i.test(taskName)) return 'photos';
  if (/ProactiveHarvesting/i.test(taskName)) return 'suggest';
  return 'spotlight';
}

function isLightweightTask(taskName) {
  return LIGHTWEIGHT_TASK_RE.test(taskName);
}

function labelTask(taskName, lang = 'zh') {
  const short = taskName.replace(/^com\.apple\./, '');
  for (const [re, labels] of TASK_DICTIONARY) {
    if (re.test(taskName)) {
      return `${labels[lang] || labels.zh} (${short})`;
    }
  }
  return short;
}

function nowTimeStr() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

class IndexMonitorTracker {
  constructor(lang = 'zh') {
    this.lang = lang;
    this.seenCoreTasks = new Set();    // 本会话出现过的核心重建任务（用于进度条分母）
    this.knownQueued = new Set();      // 互斥集合：排队等待
    this.knownPaused = new Set();      // 互斥集合：亮屏挂起
    this.knownClassA = new Set();      // 互斥集合：仅限解锁 (ClassA)
    this.runningTasks = new Map();     // 互斥集合：正在运行 taskName -> { startedAt }
    this.completedTasks = [];          // [{ name, completedAt }]
    this.completedCoreSet = new Set(); // 已完成的核心重建任务（进度条分子）
    this.stageEverActive = new Set();
    this.events = [];

    this.screenState = 'unknown';      // 'unknown' | 'on' | 'off'
    this.lockState = 'unknown';        // 'unknown' | 'locked' | 'unlocked'
    this.inUseCharging = false;
    this.lastDasd = null;
    this.nativeProgress = null;        // { percent, display, days, calculatedAtLocal, updatedAt }

    this._resetWindow();
  }

  _resetWindow() {
    this._winTotalLines = 0;
    this._winProcCount = {};
    for (const p of CORE_PROCS) this._winProcCount[p] = 0;
    this._winNewEvents = [];
    this._winSawDasdEval = false;
    this._winSawFullRescore = false;
    this._winInitialCandidates = null;
    this._winQueued = new Set();
    this._winPaused = new Set();
    this._winClassA = new Set();
    this._winStarted = new Set();
    this._winCompleted = new Set();
    this._winInUseMode = false;
    this._winSawClassALocked = false;
    this._winSawClassAUnlocked = false;
    this._winSawDeviceActive = false;
    this._currentEvalBlock = null;     // { taskName, lines: [] }
  }

  _pushEvent(type, text) {
    if (this.events.length > 0 && this.events[0].type === type && this.events[0].baseText === text) {
      const prev = this.events[0];
      prev.count = (prev.count || 1) + 1;
      prev.time = nowTimeStr();
      prev.text = `${text} (×${prev.count})`;
      return null;
    }
    const ev = { time: nowTimeStr(), type, text, baseText: text, count: 1 };
    this.events.unshift(ev);
    if (this.events.length > 30) this.events.pop();
    this._winNewEvents.push(ev);
    return ev;
  }

  _updateScreen(nextState, reason) {
    if (this.screenState !== nextState) {
      this.screenState = nextState;
      const msg = this.lang === 'en'
        ? `Screen ${nextState === 'on' ? 'ON' : 'OFF'} (${reason})`
        : `屏幕${nextState === 'on' ? '亮起' : '熄灭'} (${reason})`;
      this._pushEvent('SCREEN', msg);
      // 息屏时清除残留的 unlocked 标记，避免误显示“息屏 / 已解锁”
      if (nextState === 'off' && this.lockState === 'unlocked') {
        this.lockState = 'unknown';
      }
    }
  }

  _updateLock(nextState, reason) {
    if (this.lockState !== nextState) {
      this.lockState = nextState;
      const msg = this.lang === 'en'
        ? `Device ${nextState === 'locked' ? 'LOCKED' : 'UNLOCKED'} (${reason})`
        : `设备已${nextState === 'locked' ? '锁屏' : '解锁'} (${reason})`;
      this._pushEvent('LOCK', msg);
    }
  }

  _removeFromWaitSets(name) {
    this.knownQueued.delete(name);
    this.knownPaused.delete(name);
    this.knownClassA.delete(name);
    this._winQueued.delete(name);
    this._winPaused.delete(name);
    this._winClassA.delete(name);
  }

  _finalizeEvalBlock(block) {
    if (!block) return;
    const { taskName, text, decision } = block;
    // Decision: CP 表示放行，不计入阻塞排队
    if (decision === 'CP') return;
    // 如果本轮已经启动或完成，不再放回排队集合
    if (this._winStarted.has(taskName) || this._winCompleted.has(taskName) || this.runningTasks.has(taskName)) return;

    if (!isLightweightTask(taskName)) {
      this.seenCoreTasks.add(taskName);
    }

    if (/InUseChargingMode/.test(text)) {
      this._winInUseMode = true;
      this._winSawDeviceActive = true;
      this._updateScreen('on', 'InUseChargingMode');
      if (!isLightweightTask(taskName)) this.completedCoreSet.delete(taskName);
      this._winPaused.add(taskName);
      this._winQueued.delete(taskName);
    } else if (/classALocked == 1 && activityFileProtection == ClassA/.test(text)) {
      this._winSawClassALocked = true;
      this._winClassA.add(taskName);
      this._winQueued.delete(taskName);
    } else {
      if (!isLightweightTask(taskName)) this.completedCoreSet.delete(taskName);
      this._winQueued.add(taskName);
    }
  }

  // 处理来自 os_trace_relay Debug 辅助通道的官方原生记录
  feedNativeTrace(text) {
    if (!text) return;

    // 1. 解析官方原生 Spotlight 索引完成度
    const m = text.match(/fetchPipelineCompleteness:\s*display=(\S+)\s+days=(\d+)\s+percent=([0-9.]+)(?:\s+calculatedAt=([0-9-]+\s+[0-9:]+\s+[+-]\d{4}))?/);
    if (m) {
      const display = m[1];
      const days = parseInt(m[2], 10);
      const rawPct = parseFloat(m[3]);
      const percent = Math.max(0, Math.min(100, rawPct <= 1 ? rawPct * 100 : rawPct));
      let calculatedAtLocal = '';
      if (m[4]) {
        const dt = new Date(m[4].replace(' ', 'T').replace(' ', ''));
        if (!Number.isNaN(dt.getTime())) {
          const pad = (n) => String(n).padStart(2, '0');
          calculatedAtLocal = `${pad(dt.getHours())}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())}`;
        }
      }

      const prevPct = this.nativeProgress ? this.nativeProgress.percent.toFixed(1) : null;
      const prevDisp = this.nativeProgress ? this.nativeProgress.display : null;
      this.nativeProgress = {
        percent,
        display,
        days,
        calculatedAtLocal,
        updatedAt: nowTimeStr(),
      };

      if (prevPct !== percent.toFixed(1) || prevDisp !== display) {
        const msg = this.lang === 'en'
          ? `Native Spotlight progress: ${percent.toFixed(1)}% (display=${display}${calculatedAtLocal ? `, calc ${calculatedAtLocal}` : ''})`
          : `官方原生 Spotlight 进度: ${percent.toFixed(1)}% (设置显示=${display}${calculatedAtLocal ? `, 计算于 ${calculatedAtLocal}` : ''})`;
        this._pushEvent('NATIVE', msg);
      }
      return;
    }

    // 2. 解析 spotlightknowledged.updater 原生锁屏/解锁事件
    if (/\[LOCK\]\s+received locking/i.test(text)) {
      this._updateLock('locked', 'os_trace locking');
      return;
    }
    if (/\[LOCK\]\s+received unlocking/i.test(text)) {
      this._updateLock('unlocked', 'os_trace unlocking');
    }
  }

  // 流式逐行输入，避免高负载下缓存全量日志导致内存暴涨
  feedLine(l) {
    if (!l) return;
    this._winTotalLines++;

    // 如果正在读取 dasd 多行评估块，先判断是否结束或继续累积
    if (this._currentEvalBlock) {
      if (/^[A-Z][a-z]{2}\s+\d+\s+\d+:\d+:\d+\s+/.test(l)) {
        // 遇到新的 syslog 时间戳行，说明上一块异常截断，直接收尾
        this._finalizeEvalBlock(this._currentEvalBlock);
        this._currentEvalBlock = null;
      } else {
        this._currentEvalBlock.text += ' ' + l;
        if (/classALocked == 1/.test(l)) this._winSawClassALocked = true;
        if (/\[Backlight On\]: Required:0\.00, Observed:1\.00/.test(l)) {
          this._winSawDeviceActive = true;
          this._updateScreen('on', 'Backlight On');
        }
        if (/\{Device Active\}/.test(l)) this._winSawDeviceActive = true;
        const decM = l.match(/\],\s*Decision:\s*(MNP|AMNP|CP)\}/);
        if (decM) {
          this._currentEvalBlock.decision = decM[1];
          this._finalizeEvalBlock(this._currentEvalBlock);
          this._currentEvalBlock = null;
        }
        return;
      }
    }

    // 1. 统计核心进程活跃度
    const pm = l.match(/^[A-Z][a-z]{2}\s+\d+\s+\d+:\d+:\d+\s+\S+\s+([^\[\(\s]+)/);
    if (pm && this._winProcCount[pm[1]] !== undefined) {
      this._winProcCount[pm[1]]++;
    }

    // 2. 按行序实时追踪屏幕亮灭（仅信任 powerexperienced display 1/0 与 dasd 策略，避免 SpringBoard AOD/动画日志抖动）
    if (/powerexperienced\[\d+\].*display 1\b/.test(l)) {
      this._updateScreen('on', 'display=1');
    } else if (/powerexperienced\[\d+\].*display 0\b/.test(l)) {
      this._updateScreen('off', 'display=0');
    } else if (/\[Backlight On\]: Required:0\.00, Observed:1\.00/.test(l)) {
      this._winSawDeviceActive = true;
      this._updateScreen('on', 'Backlight On');
    } else if (/activeMode == InUseChargingMode/.test(l)) {
      this._winInUseMode = true;
      this._winSawDeviceActive = true;
      this._updateScreen('on', 'InUseChargingMode');
    } else if (/\{Device Active\}/.test(l)) {
      this._winSawDeviceActive = true;
    }

    // 3. 严格锁屏/解锁信号
    if (/classALocked == 1/.test(l) || /SpringBoard.*CoverSheet.*presented|SBScreenLockState.*1/i.test(l)) {
      this._winSawClassALocked = true;
    } else if (/classALocked == 0/.test(l) || /SpringBoard.*(?:coverSheetDidDismiss|didDismissCoverSheet|lockState\s*->\s*0)/i.test(l)) {
      this._winSawClassAUnlocked = true;
    }

    // 4. 解析 dasd 日志
    if (!/\bdasd\[\d+\]/.test(l)) return;

    if (/Rescoring all \d+ pending activities/.test(l)) {
      this._winSawFullRescore = true;
      return;
    }

    const evM = l.match(/Evaluating \d+ activities \(initial candidates: (\d+)/);
    if (evM) {
      this._winSawDasdEval = true;
      this._winInitialCandidates = parseInt(evM[1], 10);
      return;
    }

    // 显式忽略非排队干扰行
    if (/has compatibility score|confirmed run for|Initiating BGST|DecisionToRun:1/.test(l)) {
      return;
    }

    // STARTED / Launching
    const startM = l.match(/(?:STARTED <_DASActivity: "|Launching )(com\.apple\.[A-Za-z0-9._-]+):[0-9A-F]{6}/);
    if (startM && TRACKED_TASK_RE.test(startM[1])) {
      const name = startM[1];
      this._winStarted.add(name);
      this._winCompleted.delete(name);
      if (!isLightweightTask(name)) {
        this.seenCoreTasks.add(name);
        this.completedCoreSet.delete(name);
      }
      this._removeFromWaitSets(name);
      if (!this.runningTasks.has(name)) {
        this.runningTasks.set(name, { startedAt: nowTimeStr() });
        this._pushEvent('START', this.lang === 'en' ? `Started: ${labelTask(name, 'en')}` : `开始执行: ${labelTask(name, 'zh')}`);
      }
      return;
    }

    // COMPLETED / NO LONGER RUNNING
    const doneM = l.match(/(?:COMPLETED <_DASActivity: "|NO LONGER RUNNING )(com\.apple\.[A-Za-z0-9._-]+):[0-9A-F]{6}/);
    if (doneM && TRACKED_TASK_RE.test(doneM[1])) {
      const name = doneM[1];
      this._winCompleted.add(name);
      this._winStarted.delete(name);
      this.runningTasks.delete(name);
      this._removeFromWaitSets(name);
      const isCore = !isLightweightTask(name);
      if (isCore) this.seenCoreTasks.add(name);
      const alreadyDone = isCore && this.completedCoreSet.has(name);
      if (isCore) this.completedCoreSet.add(name);
      if (!alreadyDone) {
        this.completedTasks.unshift({ name, completedAt: nowTimeStr() });
        if (this.completedTasks.length > 30) this.completedTasks.pop();
        this._pushEvent('DONE', this.lang === 'en' ? `Completed: ${labelTask(name, 'en')}` : `已完成: ${labelTask(name, 'zh')}`);
      }
      return;
    }

    // 分阶段延后任务：Deferring phased com.apple.xxx:HEX
    const deferM = l.match(/Deferring phased (com\.apple\.[A-Za-z0-9._-]+):[0-9A-F]{6}/);
    if (deferM && TRACKED_TASK_RE.test(deferM[1])) {
      const name = deferM[1];
      if (!this.runningTasks.has(name) && !this._winCompleted.has(name)) {
        if (!isLightweightTask(name)) {
          this.seenCoreTasks.add(name);
          this.completedCoreSet.delete(name);
        }
        this._winQueued.add(name);
      }
      return;
    }

    // 评估块开始：com.apple.xxx:HEX:[
    const blockStart = l.match(/(com\.apple\.[A-Za-z0-9._-]+):[0-9A-F]{6}:\[/);
    if (blockStart && TRACKED_TASK_RE.test(blockStart[1])) {
      this._currentEvalBlock = { taskName: blockStart[1], text: l, decision: null };
      const singleLineDec = l.match(/\],\s*Decision:\s*(MNP|AMNP|CP)\}/);
      if (singleLineDec) {
        this._currentEvalBlock.decision = singleLineDec[1];
        this._finalizeEvalBlock(this._currentEvalBlock);
        this._currentEvalBlock = null;
      }
    }
  }

  flushWindow() {
    // 若窗口末尾还有未闭合的评估块，先行收尾
    if (this._currentEvalBlock) {
      this._finalizeEvalBlock(this._currentEvalBlock);
      this._currentEvalBlock = null;
    }

    const prevClassACount = this.lastDasd ? this.lastDasd.classATasks.length : 0;
    const classAReleased = this._winSawFullRescore && prevClassACount > 0 && this._winClassA.size === 0;

    this.inUseCharging = this._winInUseMode;

    // 严格锁屏/解锁判定（不单凭 display=1 猜解锁）
    if (this._winSawClassALocked) {
      this._updateLock('locked', 'ClassA locked');
      if (this.screenState === 'unknown') {
        this._updateScreen('off', 'ClassA locked');
      }
    } else if (this._winSawClassAUnlocked || this._winInUseMode || this._winSawDeviceActive || classAReleased) {
      const reason = this._winSawClassAUnlocked
        ? 'ClassA unlocked'
        : (this._winInUseMode ? 'InUseChargingMode' : (classAReleased ? 'ClassA released' : 'Device Active'));
      this._updateLock('unlocked', reason);
    }

    // 合并队列状态（保证互斥：running / completed 绝不回流到 queued）
    if (this._winSawDasdEval || this._winQueued.size > 0 || this._winPaused.size > 0 || this._winClassA.size > 0) {
      if (this._winSawFullRescore) {
        this.knownQueued = new Set(this._winQueued);
        this.knownPaused = new Set(this._winPaused);
        this.knownClassA = new Set(this._winClassA);
        for (const name of this.seenCoreTasks) {
          if (!this.knownQueued.has(name) && !this.knownPaused.has(name) && !this.knownClassA.has(name) && !this.runningTasks.has(name)) {
            this.completedCoreSet.add(name);
          }
        }
      } else {
        for (const t of this._winQueued) { this.knownQueued.add(t); this.knownPaused.delete(t); this.knownClassA.delete(t); }
        for (const t of this._winPaused) { this.knownPaused.add(t); this.knownQueued.delete(t); }
        for (const t of this._winClassA) { this.knownClassA.add(t); this.knownQueued.delete(t); }
      }

      // 再次强制互斥清理
      for (const name of this.runningTasks.keys()) {
        this.knownQueued.delete(name);
        this.knownPaused.delete(name);
        this.knownClassA.delete(name);
      }
      for (const name of this._winCompleted) {
        this.knownQueued.delete(name);
        this.knownPaused.delete(name);
        this.knownClassA.delete(name);
      }

      this.lastDasd = {
        time: nowTimeStr(),
        initialCandidates: this._winInitialCandidates,
        isFullRescore: this._winSawFullRescore,
        queuedTasks: [...this.knownQueued],
        pausedTasks: [...this.knownPaused],
        classATasks: [...this.knownClassA],
      };

      // 兜底清理已静默的残留 runningTasks
      if (this.knownQueued.size === 0 && this.knownPaused.size === 0) {
        if (this._winProcCount['suggestd'] < 15) this.runningTasks.delete('com.apple.proactive.ProactiveHarvesting.Harvest.PeriodicBackground');
        if (this._winProcCount['spotlightknowledged.updater'] < 15) {
          for (const k of [...this.runningTasks.keys()]) {
            if (/spotlightknowledged/i.test(k)) this.runningTasks.delete(k);
          }
        }
        if (this._winProcCount['mediaanalysisd'] < 15) {
          for (const k of [...this.runningTasks.keys()]) {
            if (/mediaanalysisd/i.test(k)) this.runningTasks.delete(k);
          }
        }
      }
    }

    const procCount = { ...this._winProcCount };
    const indexActivityLines =
      procCount['spotlightknowledged.updater'] +
      procCount['hybridsearchd'] +
      procCount['mediaanalysisd'] +
      procCount['photoanalysisd'] +
      procCount['suggestd'];

    // 仅统计核心重建任务的待办数用于静默判定（不因 0.1s 轻量增量打断完成倒计时）
    const coreQueued = this.lastDasd ? this.lastDasd.queuedTasks.filter((t) => !isLightweightTask(t)) : [];
    const corePaused = this.lastDasd ? this.lastDasd.pausedTasks.filter((t) => !isLightweightTask(t)) : [];
    const coreRunning = [...this.runningTasks.keys()].filter((t) => !isLightweightTask(t));

    // 互斥阶段汇总（四阶段排队之和严格等于总排队/挂起/ClassA 之和）
    const allWaitTasks = this.lastDasd
      ? [...this.lastDasd.queuedTasks, ...this.lastDasd.pausedTasks, ...this.lastDasd.classATasks]
      : [];
    const runningList = [...this.runningTasks.keys()];

    const stages = STAGES.map((st) => {
      const procLines = st.procs.reduce((sum, p) => sum + (procCount[p] || 0), 0);
      const hasRunning = runningList.some((t) => classifyStage(t) === st.id);
      const queuedCnt = allWaitTasks.filter((t) => classifyStage(t) === st.id).length;
      const isActive = hasRunning || procLines >= 20;
      if (isActive || queuedCnt > 0) this.stageEverActive.add(st.id);

      let status = 'idle';
      if (isActive) status = 'running';
      else if (queuedCnt > 0) status = 'queued';
      else if (this.stageEverActive.has(st.id)) status = 'done';

      return {
        id: st.id,
        label: this.lang === 'en' ? st.en : st.zh,
        status,
        procLines,
        queuedCnt,
      };
    });

    const isQuiet = coreQueued.length === 0 && corePaused.length === 0 && coreRunning.length === 0 && indexActivityLines < 15;

    const result = {
      totalLines: this._winTotalLines,
      procCount,
      indexActivityLines,
      sawDasdEval: this._winSawDasdEval,
      lastDasd: this.lastDasd,
      runningTasks: [...this.runningTasks.entries()].map(([name, meta]) => ({ name, ...meta })),
      completedTasks: this.completedTasks.slice(0, 8),
      completedTotal: this.completedCoreSet.size,
      seenTotal: this.seenCoreTasks.size,
      stages,
      events: this.events.slice(0, 8),
      newEvents: [...this._winNewEvents],
      screenState: this.screenState,
      lockState: this.lockState,
      inUseCharging: this.inUseCharging,
      nativeProgress: this.nativeProgress,
      isQuiet,
    };

    this._resetWindow();
    return result;
  }

  // 兼容批量数组输入（便于单元测试与离线分析）
  processWindow(lines) {
    for (const l of lines) this.feedLine(l);
    return this.flushWindow();
  }
}

module.exports = {
  CORE_PROCS,
  IndexMonitorTracker,
  classifyStage,
  isLightweightTask,
  labelTask,
};
