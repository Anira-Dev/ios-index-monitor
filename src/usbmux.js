'use strict';

const net = require('net');
const tls = require('tls');
const fs = require('fs');
const path = require('path');

const DEFAULT_TIMEOUT_MS = 8000;

function getPlatformConfig() {
  if (process.platform === 'win32') {
    return {
      connectOpts: { host: '127.0.0.1', port: 27015 },
      pairDir: 'C:\\ProgramData\\Apple\\Lockdown',
    };
  }
  if (process.platform === 'darwin') {
    return {
      connectOpts: { path: '/var/run/usbmuxd' },
      pairDir: '/var/db/lockdown',
    };
  }
  return {
    connectOpts: { path: '/var/run/usbmuxd' },
    pairDir: '/var/lib/lockdown',
  };
}

function unescapeXml(str) {
  return str
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function buildPlist(obj) {
  function encodeVal(v) {
    if (typeof v === 'string') return `<string>${v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</string>`;
    if (typeof v === 'number') return `<integer>${v}</integer>`;
    if (typeof v === 'boolean') return v ? '<true/>' : '<false/>';
    if (Buffer.isBuffer(v)) return `<data>${v.toString('base64')}</data>`;
    if (Array.isArray(v)) return `<array>${v.map(encodeVal).join('')}</array>`;
    if (v && typeof v === 'object') {
      let s = '<dict>';
      for (const [k, val] of Object.entries(v)) s += `<key>${k}</key>${encodeVal(val)}`;
      return s + '</dict>';
    }
    return '<string></string>';
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n${encodeVal(obj)}\n</plist>\n`;
}

function parseSimplePlist(xml) {
  const res = {};
  const re = /<key>([^<]+)<\/key>\s*(?:<string>([\s\S]*?)<\/string>|<integer>([^<]+)<\/integer>|<data>([\s\S]*?)<\/data>|<(true|false)\/>)/g;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const key = unescapeXml(m[1]);
    if (m[2] !== undefined) res[key] = unescapeXml(m[2]);
    else if (m[3] !== undefined) res[key] = parseInt(m[3], 10);
    else if (m[4] !== undefined) res[key] = Buffer.from(m[4].replace(/\s+/g, ''), 'base64');
    else if (m[5] !== undefined) res[key] = m[5] === 'true';
  }
  return res;
}

function htons(port) {
  return ((port & 0xff) << 8) | ((port >> 8) & 0xff);
}

function wrapFriendlyError(err, lang = 'zh') {
  if (!err) return err;
  if (err.code === 'ECONNREFUSED' && process.platform === 'win32') {
    const msg = lang === 'en'
      ? 'Cannot connect to local usbmuxd (127.0.0.1:27015). Please install & start Apple Devices (Microsoft Store) or iTunes.'
      : '无法连接本地 usbmuxd (127.0.0.1:27015)，请确认已安装并运行 Microsoft Store 版「Apple 设备」或 iTunes。';
    return new Error(msg);
  }
  if (err.code === 'ENOENT' && process.platform !== 'win32') {
    const msg = lang === 'en'
      ? 'Cannot find /var/run/usbmuxd. Please ensure usbmuxd service is running.'
      : '未找到 /var/run/usbmuxd，请确认 usbmuxd 服务正在运行。';
    return new Error(msg);
  }
  if (err.code === 'EACCES') {
    const msg = lang === 'en'
      ? 'Permission denied reading Lockdown pairing record. On macOS/Linux, try running with sudo.'
      : '读取配对证书权限不足（EACCES）。在 macOS/Linux 上请尝试使用 sudo 运行。';
    return new Error(msg);
  }
  return err;
}

function usbmuxRequest(payloadObj, tag = 1, timeoutMs = DEFAULT_TIMEOUT_MS, lang = 'zh') {
  const { connectOpts } = getPlatformConfig();
  return new Promise((resolve, reject) => {
    let settled = false;
    const sock = net.createConnection(connectOpts, () => {
      const xml = Buffer.from(buildPlist(payloadObj), 'utf8');
      const header = Buffer.alloc(16);
      header.writeUInt32LE(16 + xml.length, 0);
      header.writeUInt32LE(1, 4);
      header.writeUInt32LE(8, 8);
      header.writeUInt32LE(tag, 12);
      sock.write(Buffer.concat([header, xml]));
    });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { sock.destroy(); } catch {}
      reject(new Error(lang === 'en' ? `usbmuxd request timed out (${timeoutMs}ms)` : `usbmuxd 请求超时 (${timeoutMs}ms)`));
    }, timeoutMs);

    let buf = Buffer.alloc(0);
    const cleanupListeners = () => {
      clearTimeout(timer);
      sock.removeListener('data', onData);
      sock.removeListener('error', onError);
      sock.removeListener('close', onClose);
    };

    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (buf.length >= 4) {
        const len = buf.readUInt32LE(0);
        if (buf.length >= len) {
          const body = buf.subarray(16, len).toString('utf8');
          const rest = buf.subarray(len);
          settled = true;
          cleanupListeners();
          if (rest.length > 0) sock.unshift(rest);
          resolve({ sock, xml: body });
        }
      }
    };

    const onError = (err) => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      try { sock.destroy(); } catch {}
      reject(wrapFriendlyError(err, lang));
    };

    const onClose = () => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      reject(new Error(lang === 'en' ? 'usbmuxd closed connection unexpectedly' : 'usbmuxd 连接意外关闭'));
    };

    sock.on('data', onData);
    sock.on('error', onError);
    sock.on('close', onClose);
  });
}

class LockdownClient {
  constructor(sock, lang = 'zh') {
    this.sock = sock;
    this.lang = lang;
    this.buf = Buffer.alloc(0);
    this.waiters = [];
    this._bind(sock);
  }

  _rejectAll(err) {
    while (this.waiters.length > 0) {
      const w = this.waiters.shift();
      clearTimeout(w.timer);
      w.reject(err);
    }
  }

  _bind(s) {
    s.on('data', (c) => {
      this.buf = Buffer.concat([this.buf, c]);
      this._drain();
    });
    s.on('error', (err) => this._rejectAll(wrapFriendlyError(err, this.lang)));
    s.on('close', () => this._rejectAll(new Error(this.lang === 'en' ? 'lockdownd connection closed' : 'lockdownd 连接已关闭')));
  }

  _drain() {
    while (this.waiters.length > 0 && this.buf.length >= 4) {
      const len = this.buf.readUInt32BE(0);
      if (this.buf.length < 4 + len) break;
      const body = this.buf.subarray(4, 4 + len).toString('utf8');
      this.buf = this.buf.subarray(4 + len);
      const w = this.waiters.shift();
      clearTimeout(w.timer);
      w.resolve(body);
    }
  }

  request(obj, timeoutMs = DEFAULT_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      const xml = Buffer.from(buildPlist(obj), 'utf8');
      const hdr = Buffer.alloc(4);
      hdr.writeUInt32BE(xml.length, 0);
      const waiter = { resolve, reject, timer: null };
      waiter.timer = setTimeout(() => {
        const idx = this.waiters.indexOf(waiter);
        if (idx !== -1) this.waiters.splice(idx, 1);
        reject(new Error(this.lang === 'en' ? `lockdownd request timed out (${timeoutMs}ms)` : `lockdownd 请求超时 (${timeoutMs}ms)`));
      }, timeoutMs);
      this.waiters.push(waiter);
      this.sock.write(Buffer.concat([hdr, xml]));
    });
  }

  upgradeTLS(pairRecord, timeoutMs = DEFAULT_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      let settled = false;
      this.sock.removeAllListeners('data');
      this.sock.removeAllListeners('error');
      this.sock.removeAllListeners('close');

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { tlsSock.destroy(); } catch {}
        reject(new Error(this.lang === 'en' ? `TLS handshake timed out (${timeoutMs}ms)` : `TLS 握手超时 (${timeoutMs}ms)`));
      }, timeoutMs);

      const tlsSock = tls.connect({
        socket: this.sock,
        key: pairRecord.HostPrivateKey,
        cert: pairRecord.HostCertificate,
        ca: pairRecord.RootCertificate,
        rejectUnauthorized: false,
      }, () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.sock = tlsSock;
        this.buf = Buffer.alloc(0);
        this._bind(tlsSock);
        resolve();
      });

      tlsSock.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(wrapFriendlyError(err, this.lang));
      });
    });
  }

  close() {
    this._rejectAll(new Error('client closed'));
    try { this.sock.destroy(); } catch {}
  }
}

async function connectToPort(deviceId, port, lang = 'zh') {
  const { sock, xml } = await usbmuxRequest({
    MessageType: 'Connect',
    DeviceID: deviceId,
    PortNumber: htons(port),
    ClientVersionString: 'ios-index-monitor',
    ProgName: 'ios-index-monitor',
  }, 2, DEFAULT_TIMEOUT_MS, lang);
  if (parseSimplePlist(xml).Number !== 0) {
    sock.destroy();
    throw new Error(lang === 'en' ? `Failed to connect to device port ${port}` : `无法连接到设备端口 ${port}`);
  }
  return sock;
}

function parseDeviceList(xml) {
  const devices = [];
  // 按 <key>Properties</key> 后的 <dict> 块提取每个设备的 DeviceID / SerialNumber / ConnectionType
  const propBlocks = [...xml.matchAll(/<key>DeviceID<\/key>\s*<integer>(\d+)<\/integer>[\s\S]*?<key>Properties<\/key>\s*<dict>([\s\S]*?)<\/dict>/g)];
  for (const m of propBlocks) {
    const props = parseSimplePlist(m[2]);
    devices.push({
      deviceId: parseInt(m[1], 10),
      udid: props.SerialNumber || '',
      connectionType: props.ConnectionType || 'USB',
    });
  }
  // 兜底：若结构略有差异，回退到原始正则
  if (devices.length === 0) {
    const fallback = [...xml.matchAll(/<key>DeviceID<\/key>\s*<integer>(\d+)<\/integer>[\s\S]*?<key>SerialNumber<\/key>\s*<string>([^<]+)<\/string>/g)];
    for (const m of fallback) {
      devices.push({ deviceId: parseInt(m[1], 10), udid: unescapeXml(m[2]), connectionType: 'USB' });
    }
  }
  return devices;
}

async function listUsbDevice(targetUdid, lang = 'zh') {
  const listRes = await usbmuxRequest({
    MessageType: 'ListDevices',
    ClientVersionString: 'ios-index-monitor',
    ProgName: 'ios-index-monitor',
  }, 1, DEFAULT_TIMEOUT_MS, lang);
  listRes.sock.destroy();

  const devices = parseDeviceList(listRes.xml);
  if (devices.length === 0) {
    const msg = lang === 'en'
      ? 'No USB-connected iPhone detected. Please unlock, tap "Trust This Computer", and ensure Apple Devices / usbmuxd is running.'
      : '未检测到通过 USB 连接的 iPhone（请确认已解锁并信任此电脑，且 Apple Devices / usbmuxd 服务正常运行）';
    throw new Error(msg);
  }

  // 优先选择 USB 连接的设备，避免同时开启无线同步时误连 Network 条目
  const usbDevices = devices.filter((d) => String(d.connectionType).toUpperCase() === 'USB');
  const pool = usbDevices.length > 0 ? usbDevices : devices;

  if (targetUdid) {
    const found = pool.find((d) => d.udid.toLowerCase() === targetUdid.toLowerCase())
      || devices.find((d) => d.udid.toLowerCase() === targetUdid.toLowerCase());
    if (!found) {
      throw new Error(lang === 'en' ? `Device UDID not found: ${targetUdid}` : `未找到指定 UDID 的设备: ${targetUdid}`);
    }
    return found;
  }
  return pool[0];
}

function loadPairRecord(udid, lang = 'zh') {
  const { pairDir } = getPlatformConfig();
  const pairFile = path.join(pairDir, `${udid}.plist`);
  if (!fs.existsSync(pairFile)) {
    const msg = lang === 'en'
      ? `Pairing record not found: ${pairFile} (Please tap "Trust This Computer" on your iPhone)`
      : `未找到配对记录: ${pairFile}（请先在手机上点“信任此电脑”）`;
    throw new Error(msg);
  }
  try {
    return parseSimplePlist(fs.readFileSync(pairFile, 'utf8'));
  } catch (err) {
    throw wrapFriendlyError(err, lang);
  }
}

async function queryBattery(deviceId, pairRecord, lang = 'zh') {
  const ld = new LockdownClient(await connectToPort(deviceId, 62078, lang), lang);
  try {
    const sess = parseSimplePlist(await ld.request({
      Request: 'StartSession',
      Label: 'ios-index-monitor',
      HostID: pairRecord.HostID,
      SystemBUID: pairRecord.SystemBUID,
    }));
    if (sess.Error) throw new Error(sess.Error);
    if (sess.EnableSessionSSL) await ld.upgradeTLS(pairRecord);
    return parseSimplePlist(await ld.request({
      Request: 'GetValue',
      Label: 'ios-index-monitor',
      Domain: 'com.apple.mobile.battery',
    }));
  } finally {
    ld.close();
  }
}

async function openSyslogStream(targetUdid, lang = 'zh') {
  const { deviceId, udid } = await listUsbDevice(targetUdid, lang);
  const pairRecord = loadPairRecord(udid, lang);

  const ld = new LockdownClient(await connectToPort(deviceId, 62078, lang), lang);
  try {
    const info = parseSimplePlist(await ld.request({ Request: 'GetValue', Label: 'ios-index-monitor' }));
    const sess = parseSimplePlist(await ld.request({
      Request: 'StartSession',
      Label: 'ios-index-monitor',
      HostID: pairRecord.HostID,
      SystemBUID: pairRecord.SystemBUID,
    }));
    if (sess.Error) throw new Error(`StartSession failed: ${sess.Error}`);
    if (sess.EnableSessionSSL) await ld.upgradeTLS(pairRecord);

    const batt = parseSimplePlist(await ld.request({
      Request: 'GetValue',
      Label: 'ios-index-monitor',
      Domain: 'com.apple.mobile.battery',
    }));

    const srv = parseSimplePlist(await ld.request({
      Request: 'StartService',
      Label: 'ios-index-monitor',
      Service: 'com.apple.syslog_relay',
    }));
    if (srv.Error) throw new Error(`StartService(syslog_relay) failed: ${srv.Error}`);

    let logSock = await connectToPort(deviceId, srv.Port, lang);
    if (srv.EnableServiceSSL) {
      logSock = await new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          try { s.destroy(); } catch {}
          reject(new Error(lang === 'en' ? 'syslog_relay TLS handshake timed out' : 'syslog_relay TLS 握手超时'));
        }, DEFAULT_TIMEOUT_MS);

        const s = tls.connect({
          socket: logSock,
          key: pairRecord.HostPrivateKey,
          cert: pairRecord.HostCertificate,
          ca: pairRecord.RootCertificate,
          rejectUnauthorized: false,
        }, () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(s);
        });
        s.on('error', (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(wrapFriendlyError(err, lang));
        });
      });
    }

    return { deviceId, udid, pairRecord, info, batt, logSock };
  } finally {
    ld.close();
  }
}

async function openOsTraceStream(deviceId, pairRecord, lang = 'zh') {
  const ld = new LockdownClient(await connectToPort(deviceId, 62078, lang), lang);
  try {
    const sess = parseSimplePlist(await ld.request({
      Request: 'StartSession',
      Label: 'ios-index-monitor',
      HostID: pairRecord.HostID,
      SystemBUID: pairRecord.SystemBUID,
    }));
    if (sess.Error) throw new Error(`StartSession failed: ${sess.Error}`);
    if (sess.EnableSessionSSL) await ld.upgradeTLS(pairRecord);

    const srv = parseSimplePlist(await ld.request({
      Request: 'StartService',
      Label: 'ios-index-monitor',
      Service: 'com.apple.os_trace_relay',
    }));
    if (srv.Error) throw new Error(`StartService(os_trace_relay) failed: ${srv.Error}`);

    let sock = await connectToPort(deviceId, srv.Port, lang);
    if (srv.EnableServiceSSL) {
      sock = await new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          try { s.destroy(); } catch {}
          reject(new Error('os_trace_relay TLS handshake timed out'));
        }, DEFAULT_TIMEOUT_MS);

        const s = tls.connect({
          socket: sock,
          key: pairRecord.HostPrivateKey,
          cert: pairRecord.HostCertificate,
          ca: pairRecord.RootCertificate,
          rejectUnauthorized: false,
        }, () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(s);
        });
        s.on('error', (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(wrapFriendlyError(err, lang));
        });
      });
    }

    // 发送 StartActivity（MessageFilter: 65535 包含 Debug 级别，可捕获 fetchPipelineCompleteness）
    const reqXml = Buffer.from(buildPlist({
      Request: 'StartActivity',
      MessageFilter: 65535,
      Pid: -1,
      StreamFlags: 60,
    }), 'utf8');
    const hdr = Buffer.alloc(4);
    hdr.writeUInt32BE(reqXml.length, 0);
    sock.write(Buffer.concat([hdr, reqXml]));

    return sock;
  } finally {
    ld.close();
  }
}

// 零拷贝快速预过滤：只在二进制包内命中关键标记时才做 UTF-8 解码
const TRACE_NEEDLES = [
  Buffer.from('fetchPipelineCompleteness'),
  Buffer.from('PipelineCompleteness:'),
  Buffer.from('[LOCK] received '),
];

function createOsTraceFrameParser(onMatch) {
  let buf = Buffer.alloc(0);
  return function onChunk(chunk) {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 5) {
      const type = buf.readUInt8(0);
      const len = type === 1 ? buf.readUInt32BE(1) : buf.readUInt32LE(1);
      if (buf.length < 5 + len) break;
      const payload = buf.subarray(5, 5 + len);
      buf = buf.subarray(5 + len);

      if (type !== 2 || payload.length < 135) continue;

      let matched = false;
      for (const needle of TRACE_NEEDLES) {
        if (payload.indexOf(needle) !== -1) {
          matched = true;
          break;
        }
      }
      if (!matched) continue;

      const headerSize = payload.readUInt32LE(5);
      if (headerSize >= payload.length) continue;
      const text = payload.subarray(headerSize).toString('utf8').split('\0').filter(Boolean).join(' | ');
      if (text) onMatch(text);
    }
  };
}

module.exports = {
  openSyslogStream,
  openOsTraceStream,
  createOsTraceFrameParser,
  queryBattery,
  parseSimplePlist,
  parseDeviceList,
  unescapeXml,
};
