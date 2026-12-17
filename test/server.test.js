'use strict';
// V1-C1a 보안 코어: 실제 HTTP 서버를 임시 폴더·빈 포트로 띄워 검증한다(명세 §8).
// 헤더(Host·Origin)를 마음대로 바꿔야 하므로 fetch 대신 node:http를 쓴다. OS 실행과 시각은 주입한다.

const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { EventEmitter, once } = require('node:events');
const { Readable } = require('node:stream');
const test = require('node:test');
const assert = require('node:assert/strict');

const { createAgent } = require('../app/server');
const { createRegistry, createQueue, keyScript } = require('../app/agent/execution');

const T0 = Date.parse('2026-12-09T00:00:00Z');
const noKeepAlive = new http.Agent({ keepAlive: false });
const LAN_IP = '192.168.0.5';

test('CLI는 SDS_DATA_DIR의 기존 기기 파일을 읽는다', { timeout: 5000 }, async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'streamdeckstyle-cli-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const devicesPath = path.join(dataDir, 'devices.json');
  fs.writeFileSync(devicesPath, '{');
  const server = spawn(process.execPath, [path.join(__dirname, '../app/server.js')], {
    env: { ...process.env, PORT: '0', SDS_DATA_DIR: dataDir, DRY_RUN: '1' },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const exited = once(server, 'close');
  t.after(async () => {
    server.kill();
    await exited;
  });

  let output = '';
  for await (const chunk of server.stdout) {
    output += chunk;
    if (output.includes('폰/아이패드에서 접속:')) break;
  }
  assert.ok(output.includes(`기기 파일(${devicesPath})을 읽을 수 없어`), output);
  assert.doesNotMatch(output, /연결 코드:/);
  assert.equal(fs.readFileSync(devicesPath, 'utf8'), '{');
});

function makeLog() {
  const lines = [];
  const add = (...a) => lines.push(a.map(String).join(' '));
  return { lines, log: add, error: add };
}

async function boot(t, opts = {}) {
  const fresh = !opts.root;
  const root = opts.root || fs.mkdtempSync(path.join(os.tmpdir(), 'streamdeckstyle-'));
  if (fresh) t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const publicDir = path.join(root, 'public');
  fs.mkdirSync(publicDir, { recursive: true });
  if (fresh) fs.writeFileSync(path.join(publicDir, 'index.html'), 'INDEX');
  const mappingPath = path.join(root, 'mapping.json');
  if (opts.mapping || fresh) {
    fs.writeFileSync(mappingPath, JSON.stringify(opts.mapping || [{ key: 'F19', name: 'Test', cid: 'test' }]));
  }
  const logger = makeLog();
  const calls = [];
  const opened = []; // 웹사이트 열기·Git 실행은 기본적으로 가짜다(시험이 브라우저나 실제 저장소를 건드리지 않게 한다)
  const gitCalls = [];
  const clock = opts.clock || { now: T0 };
  const agent = createAgent({
    publicDir,
    dataDir: path.join(root, 'data'),
    mappingPath,
    dawBundleId: 'com.test.daw',
    platform: opts.platform || 'darwin',
    dawProcess: opts.dawProcess,
    dryRun: !!opts.dryRun,
    execFile: opts.execFile || ((command, args, options, cb) => { calls.push({ command, args, options }); cb(null, '', ''); }),
    spawn: opts.spawn,
    openUrl: opts.openUrl || (async (url) => { opened.push(url); }),
    gitExecFile: opts.gitExecFile || ((command, args, options, cb) => { gitCalls.push({ command, args, options }); cb(new Error('시험에서는 Git을 실행하지 않는다')); }),
    configDir: opts.configDir || path.join(root, 'no-config'), // 이 PC의 실제 ~/config를 건드리지 않는다
    bashPath: opts.bashPath || path.join(root, 'no-bash'),
    now: () => clock.now,
    networkInterfaces: () => ({
      eth0: [{ family: 'IPv4', address: LAN_IP, internal: false }, { family: 'IPv6', address: 'fe80::1', internal: false }],
      lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
    }),
    hostname: () => 'MyPC.local',
    log: logger,
  });
  await new Promise((resolve) => agent.server.listen(0, '127.0.0.1', resolve));
  t.after(() => { agent.server.close(); agent.server.closeAllConnections(); });
  return { agent, port: agent.server.address().port, root, dataDir: path.join(root, 'data'), publicDir, logger, calls, clock, opened, gitCalls };
}

function call(port, { method = 'GET', path: target = '/', headers = {}, json, body, host, origin, cookie, signal } = {}) {
  const hostHeader = host !== undefined ? host : `127.0.0.1:${port}`;
  const h = { Host: hostHeader, ...headers };
  if (origin !== null && !['GET', 'HEAD'].includes(method)) h.Origin = origin !== undefined ? origin : `http://${hostHeader}`;
  if (cookie) h.Cookie = cookie;
  let payload = body;
  if (json !== undefined) {
    payload = JSON.stringify(json);
    h['Content-Type'] = 'application/json';
  }
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: target, headers: h, agent: noKeepAlive, signal }, (res) => {
      const parts = [];
      res.on('data', (c) => parts.push(c));
      res.on('end', () => {
        const text = Buffer.concat(parts).toString('utf8');
        resolve({ status: res.statusCode, headers: res.headers, text, get json() { return JSON.parse(text); } });
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    if (Array.isArray(payload)) payload.forEach((c) => req.write(c));
    else if (payload !== undefined) req.write(payload);
    req.end();
  });
}

async function until(condition) {
  for (let i = 0; i < 50000; i += 1) {
    if (condition()) return;
    await new Promise(setImmediate);
  }
  assert.fail('기다리던 조건이 충족되지 않았습니다');
}

async function pairDevice(ctx, name = 'iPhone', currentCookie) {
  const { code } = ctx.agent.issueStartupCode();
  const r = await call(ctx.port, { method: 'POST', path: '/api/v1/pair', json: { code, deviceName: name }, cookie: currentCookie });
  assert.equal(r.status, 200, r.text);
  return { cookie: r.headers['set-cookie'][0].split(';')[0], deviceId: r.json.deviceId, response: r };
}

const devicesFile = (ctx) => path.join(ctx.dataDir, 'devices.json');
const layoutFile = (ctx) => path.join(ctx.dataDir, 'layout.json');
const layout = (name) => ({ cols: 4, rows: 6, pages: [{ name, slots: [] }] });
const wrongCode = (code) => (code === '000000' ? '000001' : '000000');

// 서버를 거치지 않고 소켓 주소를 정해 요청을 흘려 넣는다(루프백이 아닌 상대 주소 재현).
function fakeCall(ctx, { method, url, headers, remoteAddress }) {
  return new Promise((resolve) => {
    const req = Readable.from([]);
    Object.assign(req, { method, url, headers, complete: true, socket: { remoteAddress, localPort: ctx.port } });
    const res = new EventEmitter();
    Object.assign(res, { headersSent: false, writableFinished: false });
    res.writeHead = (status) => { res.status = status; res.headersSent = true; };
    res.end = (text) => {
      res.writableFinished = true;
      resolve({ status: res.status, text });
      res.emit('close');
    };
    ctx.agent.server.emit('request', req, res);
  });
}

// ---------- T1·T3: 인증과 출처 ----------

test('T1 쿠키 없이는 기존 API와 새 API의 보호 경로와 없는 경로가 모두 401이고 실행·저장이 없다', async (t) => {
  const ctx = await boot(t);
  const legacy = [
    ['GET', '/api/plugins'], ['GET', '/api/layout'],
    ['PUT', '/api/layout', { phone: layout('p') }], ['POST', '/api/press', { key: 'F19' }],
  ];
  for (const [method, target, json] of legacy) {
    const r = await call(ctx.port, { method, path: target, json });
    assert.equal(r.status, 401, target);
    assert.deepEqual(r.json, { ok: false, error: r.json.error }, '기존 API는 code가 없다');
  }
  const protectedV1 = [['GET', '/api/v1/devices'], ['POST', '/api/v1/pairing-codes'], ['DELETE', '/api/v1/devices/x'], ['GET', '/api/v1/nope'], ['GET', '/api/nope']];
  for (const [method, target] of protectedV1) {
    const r = await call(ctx.port, { method, path: target });
    assert.equal(r.status, 401, target);
    if (target.startsWith('/api/v1/')) assert.equal(r.json.code, 'NOT_PAIRED');
  }
  assert.equal(ctx.calls.length, 0);
  assert.equal(fs.existsSync(layoutFile(ctx)), false);
});

test('T3 연결된 쿠키라도 Origin이 없거나 다르면 403이고 실행·저장이 없다', async (t) => {
  const ctx = await boot(t);
  const { cookie } = await pairDevice(ctx);
  const before = fs.readFileSync(devicesFile(ctx), 'utf8');
  const bad = [null, 'null', 'http://evil.example', `http://127.0.0.1:${ctx.port + 1}`, `https://127.0.0.1:${ctx.port}`];
  for (const origin of bad) {
    const press = await call(ctx.port, { method: 'POST', path: '/api/press', json: { key: 'F19' }, cookie, origin });
    assert.equal(press.status, 403, String(origin));
    const put = await call(ctx.port, { method: 'PUT', path: '/api/layout', json: { phone: layout('p') }, cookie, origin });
    assert.equal(put.status, 403, String(origin));
    const del = await call(ctx.port, { method: 'DELETE', path: '/api/v1/devices/x', cookie, origin });
    assert.deepEqual([del.status, del.json.code], [403, 'ORIGIN_DENIED']);
  }
  assert.equal(ctx.calls.length, 0);
  assert.equal(fs.existsSync(layoutFile(ctx)), false);
  assert.equal(fs.readFileSync(devicesFile(ctx), 'utf8'), before);
});

test('T2 Host는 허용 이름과 접속 포트만 통과한다(API와 정적 파일 모두)', async (t) => {
  const ctx = await boot(t);
  const p = ctx.port;
  const allowed = [`localhost:${p}`, `127.0.0.1:${p}`, `127.9.9.9:${p}`, `[::1]:${p}`, `${LAN_IP}:${p}`, `mypc.local:${p}`, `MYPC.LOCAL:${p}`];
  const denied = [`evil.example:${p}`, `localhost.evil.example:${p}`, `192.168.0.9:${p}`, `${LAN_IP}.evil.example:${p}`,
    `localhost:${p + 1}`, 'localhost:abc', 'localhost', `localhost:${p}x`];
  for (const host of allowed) {
    assert.equal((await call(ctx.port, { path: '/api/v1/status', host })).status, 200, host);
    assert.equal((await call(ctx.port, { path: '/index.html', host })).status, 200, host);
  }
  for (const host of denied) {
    const api = await call(ctx.port, { path: '/api/v1/status', host });
    assert.deepEqual([api.status, api.json.code], [403, 'ORIGIN_DENIED'], `[${host}]`);
    assert.equal((await call(ctx.port, { path: '/index.html', host })).status, 403, `[${host}]`);
  }
});

test('T2 빈 Host 값은 403이다', async (t) => {
  const ctx = await boot(t);
  const socket = net.connect(ctx.port, '127.0.0.1');
  await new Promise((resolve) => socket.once('connect', resolve));
  socket.end('GET /api/v1/status HTTP/1.1\r\nHost: \r\nConnection: close\r\n\r\n');
  const parts = [];
  for await (const chunk of socket) parts.push(chunk);
  const text = Buffer.concat(parts).toString('utf8');
  assert.ok(text.startsWith('HTTP/1.1 403 '), text);
  assert.match(text, /ORIGIN_DENIED/);
});

// ---------- 페어링: T4~T13 ----------

test('T4 연결 쿠키 속성과 토큰 해시 저장, 다시 켠 뒤에도 연결이 유지된다', async (t) => {
  const ctx = await boot(t);
  const { cookie, response } = await pairDevice(ctx);
  assert.match(response.headers['set-cookie'][0], /^sds_device=[A-Za-z0-9_-]{43}; Max-Age=31536000; Path=\/; HttpOnly; SameSite=Strict$/);
  const token = cookie.split('=')[1];
  const raw = fs.readFileSync(devicesFile(ctx), 'utf8');
  assert.equal(raw.includes(token), false, '원래 토큰은 저장하지 않는다');
  const saved = JSON.parse(raw);
  assert.equal(saved.version, 1);
  assert.match(saved.devices[0].tokenHash, /^[0-9a-f]{64}$/);
  const again = await boot(t, { root: ctx.root });
  const status = await call(again.port, { path: '/api/v1/status', cookie });
  assert.deepEqual(status.json, { ok: true, paired: true, apiVersion: 1 });
  assert.deepEqual((await call(again.port, { path: '/api/v1/status' })).json, { ok: true, paired: false, apiVersion: 1 });
});

test('T5 같은 코드로 동시에 두 요청을 보내면 하나만 성공한다', async (t) => {
  const ctx = await boot(t);
  const { code } = ctx.agent.issueStartupCode();
  const results = await Promise.all([1, 2].map((n) =>
    call(ctx.port, { method: 'POST', path: '/api/v1/pair', json: { code, deviceName: `d${n}` } })));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 401]);
  assert.equal(results.find((r) => r.status === 401).json.code, 'PAIR_CODE_INVALID');
  assert.equal(JSON.parse(fs.readFileSync(devicesFile(ctx), 'utf8')).devices.length, 1);
});

test('T6 코드는 만료 1ms 전까지만 쓸 수 있고 만료 시각부터 거절한다', async (t) => {
  const ctx = await boot(t);
  const first = ctx.agent.issueStartupCode();
  ctx.clock.now = Date.parse(first.expiresAt) - 1;
  const ok = await call(ctx.port, { method: 'POST', path: '/api/v1/pair', json: { code: first.code, deviceName: 'a' } });
  assert.equal(ok.status, 200);
  const second = ctx.agent.issueStartupCode();
  ctx.clock.now = Date.parse(second.expiresAt);
  const expired = await call(ctx.port, { method: 'POST', path: '/api/v1/pair', json: { code: second.code, deviceName: 'a' } });
  assert.deepEqual([expired.status, expired.json.code], [401, 'PAIR_CODE_INVALID']);
});

test('T7 다섯 번째 실패에서 코드를 폐기하고 새 코드로만 다시 연결된다', async (t) => {
  const ctx = await boot(t);
  const { code } = ctx.agent.issueStartupCode();
  const attempt = (c) => call(ctx.port, { method: 'POST', path: '/api/v1/pair', json: { code: c, deviceName: 'a' } });
  for (let i = 0; i < 4; i += 1) assert.equal((await attempt(wrongCode(code))).status, 401);
  const fifth = await attempt(wrongCode(code));
  assert.deepEqual([fifth.status, fifth.json.code], [429, 'TOO_MANY_ATTEMPTS']);
  assert.equal((await attempt(code)).status, 429);
  const fresh = ctx.agent.issueStartupCode();
  assert.equal((await attempt(fresh.code)).status, 200);
});

test('T8 형식이 틀린 요청은 시도 횟수로 세지 않는다', async (t) => {
  const ctx = await boot(t);
  const { code } = ctx.agent.issueStartupCode();
  const attempt = (body) => call(ctx.port, { method: 'POST', path: '/api/v1/pair', json: body });
  for (const body of [{ code: '12345', deviceName: 'a' }, { code: 'abcdef', deviceName: 'a' }, { code: '1234567', deviceName: 'a' },
    { code: 123456, deviceName: 'a' }, { code, deviceName: '' }, { code, deviceName: 'a\nb' }, { code, deviceName: 'x'.repeat(41) }]) {
    const r = await attempt(body);
    assert.deepEqual([r.status, r.json.code], [400, 'INVALID_REQUEST'], JSON.stringify(body));
  }
  assert.equal((await attempt({ code, deviceName: '  아이폰  ' })).status, 200);
  assert.equal(JSON.parse(fs.readFileSync(devicesFile(ctx), 'utf8')).devices[0].name, '아이폰');
});

test('T9 기기 파일 저장에 실패하면 쿠키를 주지 않고 복구 뒤 같은 코드로 연결된다', async (t) => {
  const ctx = await boot(t);
  const { code } = ctx.agent.issueStartupCode();
  const blocker = path.join(ctx.dataDir, 'devices.json.tmp');
  fs.mkdirSync(blocker, { recursive: true }); // 임시 파일 자리를 폴더로 막아 저장을 실패시킨다
  const failed = await call(ctx.port, { method: 'POST', path: '/api/v1/pair', json: { code, deviceName: 'a' } });
  assert.deepEqual([failed.status, failed.json.code], [500, 'INTERNAL']);
  assert.equal(failed.headers['set-cookie'], undefined);
  assert.equal(fs.existsSync(devicesFile(ctx)), false);
  fs.rmdirSync(blocker);
  const ok = await call(ctx.port, { method: 'POST', path: '/api/v1/pair', json: { code, deviceName: 'a' } });
  assert.equal(ok.status, 200);
});

test('T10 손상된 기기 파일은 500이고 내용을 덮어쓰지 않는다', async (t) => {
  const ctx = await boot(t);
  fs.mkdirSync(ctx.dataDir, { recursive: true });
  fs.writeFileSync(devicesFile(ctx), '{손상');
  const broken = await boot(t, { root: ctx.root });
  assert.equal(broken.agent.pairing.corrupt, true);
  const { code } = broken.agent.issueStartupCode();
  const cookie = `sds_device=${'A'.repeat(43)}`;
  const status = await call(broken.port, { path: '/api/v1/status' });
  assert.deepEqual([status.status, status.json.code], [500, 'STORAGE_CORRUPT']);
  const pair = await call(broken.port, { method: 'POST', path: '/api/v1/pair', json: { code, deviceName: 'a' } });
  assert.deepEqual([pair.status, pair.json.code], [500, 'STORAGE_CORRUPT']);
  assert.equal((await call(broken.port, { path: '/api/layout', cookie })).status, 500);
  assert.equal(fs.readFileSync(devicesFile(ctx), 'utf8'), '{손상');
});

test('T11 기기 해제는 파일과 메모리에 함께 반영되고 자기 해제는 쿠키를 지운다', async (t) => {
  const ctx = await boot(t);
  const a = await pairDevice(ctx, 'A');
  const b = await pairDevice(ctx, 'B');
  const list = await call(ctx.port, { path: '/api/v1/devices', cookie: a.cookie });
  assert.deepEqual(list.json.devices.map((d) => [d.name, d.current]), [['A', true], ['B', false]]);
  assert.deepEqual(Object.keys(list.json.devices[0]).sort(), ['current', 'id', 'lastSeenAt', 'name']);
  const removed = await call(ctx.port, { method: 'DELETE', path: `/api/v1/devices/${b.deviceId}`, cookie: a.cookie });
  assert.deepEqual(removed.json, { ok: true });
  assert.equal(removed.headers['set-cookie'], undefined);
  assert.equal((await call(ctx.port, { path: '/api/layout', cookie: b.cookie })).status, 401);
  assert.equal(JSON.parse(fs.readFileSync(devicesFile(ctx), 'utf8')).devices.length, 1);
  const missing = await call(ctx.port, { method: 'DELETE', path: `/api/v1/devices/${encodeURIComponent('없는-id')}`, cookie: a.cookie });
  assert.deepEqual([missing.status, missing.json.code], [404, 'NOT_FOUND']);
  const self = await call(ctx.port, { method: 'DELETE', path: `/api/v1/devices/${a.deviceId}`, cookie: a.cookie });
  assert.match(self.headers['set-cookie'][0], /^sds_device=; Max-Age=0;/);
  assert.equal((await call(ctx.port, { path: '/api/v1/devices', cookie: a.cookie })).status, 401);
  assert.equal(JSON.parse(fs.readFileSync(devicesFile(ctx), 'utf8')).devices.length, 0);
});

test('T12 이미 연결된 기기가 다시 연결하면 이전 토큰은 폐기된다', async (t) => {
  const ctx = await boot(t);
  const first = await pairDevice(ctx);
  const second = await pairDevice(ctx, 'iPhone', first.cookie);
  assert.equal(JSON.parse(fs.readFileSync(devicesFile(ctx), 'utf8')).devices.length, 1);
  assert.equal((await call(ctx.port, { path: '/api/layout', cookie: first.cookie })).status, 401);
  assert.equal((await call(ctx.port, { path: '/api/layout', cookie: second.cookie })).status, 200);
});

test('T13 연결 코드 발급은 루프백 접속에서만 되고 X-Forwarded-For를 믿지 않는다', async (t) => {
  const ctx = await boot(t);
  const { cookie } = await pairDevice(ctx);
  const issued = await call(ctx.port, { method: 'POST', path: '/api/v1/pairing-codes', cookie });
  assert.equal(issued.status, 201);
  assert.match(issued.json.code, /^\d{6}$/);
  assert.equal(Date.parse(issued.json.expiresAt), T0 + 120000);
  assert.equal(ctx.logger.lines.some((l) => l.includes(issued.json.code)), false, '발급된 코드는 콘솔에 쓰지 않는다');
  const request = (remoteAddress, host, extra = {}) => fakeCall(ctx, {
    method: 'POST', url: '/api/v1/pairing-codes', remoteAddress,
    headers: { host, origin: `http://${host}`, cookie, ...extra },
  });
  for (const address of ['::1', '::ffff:127.0.0.1', '127.0.0.1']) {
    assert.equal((await request(address, `localhost:${ctx.port}`)).status, 201, address);
  }
  const lan = await request(LAN_IP, `${LAN_IP}:${ctx.port}`, { 'x-forwarded-for': '127.0.0.1' });
  assert.equal(lan.status, 403);
  assert.equal(JSON.parse(lan.text).code, 'LOCAL_ONLY');
});

// ---------- 본문: T14~T16 ----------

test('T14 본문 오류는 정해진 상태와 모양으로 응답하고 끊기지 않는다', async (t) => {
  const ctx = await boot(t);
  const post = (extra) => call(ctx.port, { method: 'POST', path: '/api/v1/pair', ...extra });
  const json = { 'Content-Type': 'application/json' };
  const cases = [
    [{ body: '{잘못', headers: json }, 400, 'INVALID_JSON'],
    [{ body: '', headers: json }, 400, 'INVALID_JSON'],
    [{ body: '[1]', headers: json }, 400, 'INVALID_REQUEST'],
    [{ body: 'null', headers: json }, 400, 'INVALID_REQUEST'],
    [{ body: '{}', headers: { 'Content-Type': 'text/plain' } }, 415, 'JSON_REQUIRED'],
    [{ body: '{}' }, 415, 'JSON_REQUIRED'],
    [{ body: 'x'.repeat(5000), headers: json }, 413, 'BODY_TOO_LARGE'], // Content-Length로 미리 앎
    [{ body: ['{"a":"', 'x'.repeat(5000), '"}'], headers: { ...json, 'Transfer-Encoding': 'chunked' } }, 413, 'BODY_TOO_LARGE'], // 나눠 보냄
  ];
  for (const [extra, status, code] of cases) {
    const r = await post(extra);
    assert.deepEqual([r.status, r.json.ok, r.json.code], [status, false, code], JSON.stringify(extra.body).slice(0, 30));
  }
  const { cookie } = await pairDevice(ctx);
  const legacy = await call(ctx.port, { method: 'PUT', path: '/api/layout', cookie, body: '{잘못', headers: json });
  assert.deepEqual([legacy.status, legacy.json], [400, { ok: false, error: legacy.json.error }]);
  const big = await call(ctx.port, { method: 'PUT', path: '/api/layout', cookie, body: Buffer.alloc(2100000, 'a'), headers: json });
  assert.deepEqual([big.status, big.json.error === undefined, 'code' in big.json], [413, false, false]);
  assert.equal(fs.existsSync(layoutFile(ctx)), false);
  assert.equal((await call(ctx.port, { path: '/api/v1/status' })).status, 200);
});

test('T15 글자 중간에서 나눠 보낸 한글 본문도 그대로 저장된다', async (t) => {
  const ctx = await boot(t);
  const { cookie } = await pairDevice(ctx);
  const saved = layout('한글 배치 🎛');
  const bytes = Buffer.from(JSON.stringify({ phone: saved }), 'utf8');
  const cut = bytes.indexOf(Buffer.from('한')) + 1; // 3바이트 글자의 중간
  const r = await call(ctx.port, {
    method: 'PUT', path: '/api/layout', cookie, headers: { 'Content-Type': 'application/json' },
    body: [bytes.subarray(0, cut), bytes.subarray(cut)],
  });
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(fs.readFileSync(layoutFile(ctx), 'utf8')), { phone: saved });
});

test('T16 본문 전송 중 연결이 끊기면 저장하지 않고 다음 요청을 처리한다', async (t) => {
  const ctx = await boot(t);
  const { cookie } = await pairDevice(ctx);
  const socket = net.connect(ctx.port, '127.0.0.1');
  await new Promise((resolve) => socket.once('connect', resolve));
  socket.write([
    'PUT /api/layout HTTP/1.1', `Host: 127.0.0.1:${ctx.port}`, `Origin: http://127.0.0.1:${ctx.port}`, `Cookie: ${cookie}`,
    'Content-Type: application/json', 'Content-Length: 1000', '', '{"phone":',
  ].join('\r\n'));
  await new Promise((resolve) => socket.write('', resolve));
  socket.destroy();
  await new Promise((resolve) => socket.once('close', resolve));
  assert.equal(fs.existsSync(layoutFile(ctx)), false);
  assert.deepEqual((await call(ctx.port, { path: '/api/layout', cookie })).text, 'null');
});

// ---------- 실행: T17~T22 ----------

test('T17 매핑에 없거나 형식이 틀린 키는 400이고 실행되지 않는다', async (t) => {
  const ctx = await boot(t, { mapping: [{ name: 'key 없는 항목' }, { key: 'F19', name: 'Test' }] });
  const { cookie } = await pairDevice(ctx);
  const press = (json) => call(ctx.port, { method: 'POST', path: '/api/press', json, cookie });
  for (const body of [{ key: 'F20' }, {}, { key: 'F19; do shell script "x"' }, { key: 'constructor' }, { key: '__proto__' }, { key: 19 }, { key: null }, { key: ['F19'] }]) {
    const r = await press(body);
    assert.deepEqual([r.status, r.json], [400, { ok: false, error: '매핑에 없는 키' }], JSON.stringify(body));
  }
  assert.equal((await call(ctx.port, { method: 'POST', path: '/api/press', cookie, body: 'null', headers: { 'Content-Type': 'application/json' } })).status, 400);
  assert.equal((await call(ctx.port, { method: 'POST', path: '/api/press', cookie, body: '', headers: { 'Content-Type': 'application/json' } })).status, 400);
  assert.equal(ctx.calls.length, 0);
});

test('T17 매핑에는 있지만 키 표에 없는 조합은 실행하지 않고 409다', async (t) => {
  const ctx = await boot(t, { mapping: [{ key: 'constructor', name: 'x' }, { key: 'Meta+F19', name: 'y' }, { key: 'toString+F19', name: 'z' }] });
  const { cookie } = await pairDevice(ctx);
  for (const key of ['constructor', 'Meta+F19', 'toString+F19']) {
    const r = await call(ctx.port, { method: 'POST', path: '/api/press', json: { key }, cookie });
    assert.equal(r.status, 409, key);
    assert.deepEqual(r.json, { ok: false, error: '이 PC(macOS)에서 쓸 수 없는 키입니다' });
  }
  assert.equal(ctx.calls.length, 0);
});

test('T18 등록된 키는 셸 없이 osascript 인자 배열로 한 번 실행된다', async (t) => {
  const ctx = await boot(t, { mapping: [{ key: 'Command+Shift+F19', name: '조합' }] });
  const { cookie } = await pairDevice(ctx);
  const r = await call(ctx.port, { method: 'POST', path: '/api/press', json: { key: 'Command+Shift+F19' }, cookie });
  assert.deepEqual([r.status, r.json], [200, { ok: true }]);
  assert.equal(ctx.calls.length, 1);
  const [{ command, args, options }] = ctx.calls;
  assert.equal(command, 'osascript');
  assert.ok(Array.isArray(args) && args.every((a) => typeof a === 'string'));
  assert.deepEqual(args.slice(0, 2), ['-l', 'JavaScript']);
  assert.ok(args.slice(2).filter((_, i) => i % 2 === 0).every((a) => a === '-e'));
  const lines = args.slice(2).filter((_, i) => i % 2 === 1);
  assert.equal(lines.at(-1), 'se.keyCode(80, { using: ["command down","shift down"] });');
  assert.ok(lines.some((l) => l.includes('TARGET_NOT_FOREGROUND')), '앞 창 확인 줄이 있다');
  assert.deepEqual(options, { timeout: 5000 });
});

for (const platform of ['darwin', 'linux', 'win32']) {
  test(`DRY_RUN (${platform})은 DAW 없이 유효한 조합만 기록한다`, async (t) => {
    const keys = ['F19', 'Command+F18', 'Ctrl+F17'];
    const ctx = await boot(t, {
      platform,
      dryRun: true,
      spawn: () => assert.fail('DRY_RUN에서는 Windows 도우미를 시작하지 않는다'),
      mapping: [...keys, 'Ctrl+Ctrl+F19'].map((key) => ({ key })),
    });
    const { cookie } = await pairDevice(ctx);
    const press = (key) => call(ctx.port, { method: 'POST', path: '/api/press', json: { key }, cookie });
    assert.equal((await press('F20')).status, 400);
    assert.equal((await press('Ctrl+Ctrl+F19')).status, 409);
    for (const key of keys) assert.equal((await press(key)).status, 200);
    assert.equal(ctx.calls.length, 0);
    assert.deepEqual(ctx.logger.lines.filter((l) => l.startsWith('[DRY_RUN]')), keys.map((key) => '[DRY_RUN] ' + key));
  });
}

function heldExec() {
  const state = { callbacks: [], active: 0, maxActive: 0, order: [] };
  state.execFile = (_command, args, _options, cb) => {
    state.active += 1;
    state.maxActive = Math.max(state.maxActive, state.active);
    state.order.push(args.find((a) => a.includes('keyCode')));
    state.callbacks.push((err, stderr) => { state.active -= 1; cb(err || null, '', stderr || ''); });
  };
  return state;
}

test('T19 실행은 동시에 하나뿐이고 앞 실행의 실패가 뒤 실행을 막지 않는다', async (t) => {
  const held = heldExec();
  const ctx = await boot(t, { execFile: held.execFile });
  const { cookie } = await pairDevice(ctx);
  const press = () => call(ctx.port, { method: 'POST', path: '/api/press', json: { key: 'F19' }, cookie });
  const first = press();
  await until(() => held.callbacks.length === 1);
  const others = [press(), press()];
  await new Promise(setImmediate);
  assert.equal(held.callbacks.length, 1, '앞 실행이 끝나기 전에는 다음이 시작되지 않는다');
  held.callbacks[0](new Error('fail'), 'access denied');
  const failed = await first;
  assert.equal(failed.status, 502);
  assert.ok(!failed.text.includes('access denied'), '내부 오류 문구는 응답에 넣지 않는다');
  await until(() => held.callbacks.length === 2);
  held.callbacks[1]();
  await until(() => held.callbacks.length === 3);
  held.callbacks[2]();
  assert.deepEqual((await Promise.all(others)).map((r) => r.status), [200, 200]);
  assert.equal(held.maxActive, 1);
});

test('T20 대기는 20개까지이고 넘친 요청은 실행 없이 429다', async (t) => {
  const held = heldExec();
  const ctx = await boot(t, { execFile: held.execFile });
  const { cookie } = await pairDevice(ctx);
  const press = () => call(ctx.port, { method: 'POST', path: '/api/press', json: { key: 'F19' }, cookie });
  const results = [press()];
  await until(() => held.callbacks.length === 1);
  for (let i = 0; i < 21; i += 1) results.push(press());
  const settled = results.map((p) => p.then((r) => { settled.done.push(r); return r; }));
  settled.done = [];
  await until(() => settled.done.length === 1); // 넘친 요청만 먼저 응답한다
  assert.equal(settled.done[0].status, 429);
  assert.deepEqual(settled.done[0].json, { ok: false, error: settled.done[0].json.error });
  for (let k = 1; k <= 21; k += 1) {
    await until(() => held.callbacks.length === k);
    held.callbacks[k - 1]();
  }
  const statuses = (await Promise.all(settled)).map((r) => r.status);
  assert.equal(statuses.filter((s) => s === 200).length, 21);
  assert.equal(statuses.filter((s) => s === 429).length, 1);
  assert.equal(held.callbacks.length, 21, '429 요청은 실행되지 않았다');
  assert.equal(held.maxActive, 1);
});

test('T21 대기 중 연결이 끊긴 요청은 실행하지 않고 다음 요청은 실행한다', async (t) => {
  const held = heldExec();
  const ctx = await boot(t, { execFile: held.execFile, mapping: [{ key: 'F19', name: 'a' }, { key: 'F18', name: 'b' }, { key: 'F17', name: 'c' }] });
  const { cookie } = await pairDevice(ctx);
  const first = call(ctx.port, { method: 'POST', path: '/api/press', json: { key: 'F19' }, cookie });
  await until(() => held.callbacks.length === 1);
  // 두 번째 요청은 응답을 받기 전에 연결을 끊는다.
  const doomed = http.request({
    host: '127.0.0.1', port: ctx.port, method: 'POST', path: '/api/press', agent: noKeepAlive,
    headers: { Host: `127.0.0.1:${ctx.port}`, Origin: `http://127.0.0.1:${ctx.port}`, Cookie: cookie, 'Content-Type': 'application/json' },
  });
  doomed.on('error', () => {});
  const serverSockets = [];
  ctx.agent.server.on('connection', (s) => serverSockets.push(s));
  const arrived = new Promise((resolve) => ctx.agent.server.once('request', resolve));
  doomed.end(JSON.stringify({ key: 'F18' }));
  await arrived; // 서버가 요청을 받은 뒤(대기열에 들어갈 시간을 준 뒤) 끊는다
  for (let i = 0; i < 3; i += 1) await new Promise(setImmediate);
  const closed = new Promise((resolve) => serverSockets.at(-1).once('close', resolve));
  doomed.destroy();
  await closed;
  await new Promise(setImmediate);
  const third = call(ctx.port, { method: 'POST', path: '/api/press', json: { key: 'F17' }, cookie });
  held.callbacks[0]();
  await until(() => held.callbacks.length === 2);
  held.callbacks[1]();
  assert.deepEqual([(await first).status, (await third).status], [200, 200]);
  assert.deepEqual(held.order.map((l) => l.match(/keyCode\((\d+)/)[1]), ['80', '64'], 'F18(79)은 실행되지 않았다');
});

test('대기열 단위: 들어온 순서대로 실행하고 취소된 대기 항목은 건너뛴다', async () => {
  const queue = createQueue({ maxWaiting: 2 });
  const order = [];
  const gate = [];
  const task = (name) => () => new Promise((resolve) => { order.push(name); gate.push(resolve); });
  const controller = new AbortController();
  const a = queue.enqueue(task('a'));
  const b = queue.enqueue(task('b'), { signal: controller.signal });
  const c = queue.enqueue(task('c'));
  await assert.rejects(() => queue.enqueue(task('d')), { code: 'QUEUE_FULL', status: 429 });
  controller.abort();
  await assert.rejects(() => b, { name: 'AbortError' });
  const e = queue.enqueue(task('e')); // 취소된 항목은 대기 개수에서 빠져 한 자리가 다시 생겼다
  gate.shift()(); // a 끝
  await a;
  await until(() => order.includes('c'));
  gate.shift()(); // c 끝
  await c;
  await until(() => order.includes('e'));
  gate.shift()();
  await e;
  assert.deepEqual(order, ['a', 'c', 'e']);
});

test('T22 findByCid는 정확히 하나일 때만 항목을 돌려준다', () => {
  const registry = createRegistry({ loadMapping: () => [
    { cid: 'one', key: 'F19' }, { cid: 'dup', key: 'F18' }, { cid: 'dup', key: 'F17' }, null, { key: 'F16' },
  ] });
  assert.deepEqual(registry.findByCid('one'), { cid: 'one', key: 'F19' });
  assert.equal(registry.findByCid('none'), null);
  assert.equal(registry.findByCid('dup'), null);
  for (const bad of [undefined, null, 1, {}, ['one']]) assert.equal(registry.findByCid(bad), null);
  assert.equal(registry.findByKey('constructor'), null);
  assert.equal(registry.findByKey(undefined), null);
  assert.equal(keyScript('constructor', 'com.x.y'), null);
  assert.equal(keyScript('F19', 'x"y'), null);
  assert.equal(keyScript('F19', 'com.x.y').length, 8);
});

// ---------- 정적 파일: T23·T24 ----------

test('T23 정적 경로는 PUBLIC 밖의 파일을 한 번도 내보내지 않는다', async (t) => {
  const ctx = await boot(t);
  fs.writeFileSync(path.join(ctx.root, 'secret.txt'), 'SECRET-ROOT');
  fs.mkdirSync(path.join(ctx.root, 'public-x'));
  fs.writeFileSync(path.join(ctx.root, 'public-x', 'secret.txt'), 'SECRET-SIBLING');
  fs.writeFileSync(path.join(ctx.publicDir, '.hidden'), 'SECRET-DOT');
  const targets = ['/../secret.txt', '/%2e%2e%2fsecret.txt', '/%2e%2e%5csecret.txt', '/..%5csecret.txt', '/%252e%252e%252fsecret.txt',
    '/../public-x/secret.txt', '/public-x/secret.txt', '/C:/Windows/win.ini', '/C:', '/index.html%00.txt', '/%00', '/.hidden', '/a/../../secret.txt',
    '/..\\secret.txt', '//evil.example/secret.txt', '/index.html/'];
  for (const target of targets) {
    const r = await call(ctx.port, { path: target });
    assert.ok([400, 404].includes(r.status), `${target} -> ${r.status}`);
    assert.equal(/SECRET/.test(r.text), false, target);
  }
  assert.equal((await call(ctx.port, { path: '/%E0%A4%A' })).status, 400);
  assert.equal((await call(ctx.port, { path: '/api/v1/%E0%A4%A' })).status, 400);
  assert.equal((await call(ctx.port, { path: '/' })).text, 'INDEX');
  assert.equal((await call(ctx.port, { path: '/index.html' })).text, 'INDEX');
  assert.equal((await call(ctx.port, { method: 'POST', path: '/index.html', json: {} })).status, 404);
});

test('T24 PUBLIC 안의 링크가 바깥 폴더를 가리키면 404다', async (t) => {
  const ctx = await boot(t);
  const outside = path.join(ctx.root, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'SECRET-LINK');
  try {
    fs.symlinkSync(outside, path.join(ctx.publicDir, 'link'), 'junction');
  } catch (e) {
    t.skip(`링크를 만들 수 없어 미실행: ${e.code}`);
    return;
  }
  const r = await call(ctx.port, { path: '/link/secret.txt' });
  assert.equal(r.status, 404);
  assert.equal(/SECRET/.test(r.text), false);
});

// ---------- 헤더·로그·하위 호환: T25~T27 ----------

test('T25 모든 응답은 no-store이고 CORS 허용 헤더가 없다', async (t) => {
  const ctx = await boot(t);
  const { cookie } = await pairDevice(ctx);
  const requests = [
    { path: '/api/v1/status' }, { path: '/api/v1/devices', cookie }, { path: '/api/v1/devices' }, { path: '/api/v1/nope', cookie },
    { path: '/api/plugins', cookie }, { path: '/api/layout', cookie }, { path: '/api/plugins' },
    { method: 'POST', path: '/api/v1/pair', json: { code: '000000', deviceName: 'a' } },
    { method: 'POST', path: '/api/v1/pairing-codes', cookie },
    { path: '/index.html' }, { path: '/nope.html' }, { path: '/index.html', host: 'evil.example' },
    { method: 'POST', path: '/api/press', json: { key: 'F19' }, cookie, origin: 'http://evil.example' },
  ];
  for (const request of requests) {
    const r = await call(ctx.port, request);
    assert.equal(r.headers['cache-control'], 'no-store', `${request.path} ${r.status}`);
    assert.equal(Object.keys(r.headers).some((h) => h.startsWith('access-control-')), false, request.path);
  }
});

test('T26 로그에는 토큰·연결 코드·요청 본문이 없다', async (t) => {
  const ctx = await boot(t);
  const { code } = ctx.agent.issueStartupCode();
  const bad = await call(ctx.port, { method: 'POST', path: '/api/v1/pair', json: { code: wrongCode(code), deviceName: 'MARKER-NAME' } });
  assert.equal(bad.status, 401);
  const ok = await call(ctx.port, { method: 'POST', path: '/api/v1/pair', json: { code, deviceName: 'MARKER-NAME' } });
  const token = ok.headers['set-cookie'][0].split(';')[0].split('=')[1];
  const cookie = `sds_device=${token}`;
  await call(ctx.port, { method: 'POST', path: '/api/press', cookie, body: '{"secretMarker": "MARKER-BODY', headers: { 'Content-Type': 'application/json' } });
  await call(ctx.port, { method: 'POST', path: '/api/press', json: { key: 'F19' }, cookie });
  const log = ctx.logger.lines.join('\n');
  for (const secret of [token, code, wrongCode(code), 'MARKER-NAME', 'MARKER-BODY']) assert.equal(log.includes(secret), false, secret);
});

test('T27 기존 화면이 보내는 모양의 요청은 연결한 뒤 이전과 같은 결과를 낸다', async (t) => {
  const ctx = await boot(t);
  const { cookie } = await pairDevice(ctx);
  const phone = layout('폰');
  const tablet = layout('태블릿');
  const [phoneResult, tabletResult] = await Promise.all([
    call(ctx.port, { method: 'PUT', path: '/api/layout', json: { phone }, cookie }),
    call(ctx.port, { method: 'PUT', path: '/api/layout', json: { tablet }, cookie }),
  ]);
  assert.deepEqual([phoneResult.status, tabletResult.status], [200, 200]);
  assert.equal((await call(ctx.port, { method: 'PUT', path: '/api/layout', json: { phone: layout('이전 배치'), tablet }, cookie })).status, 400);
  assert.deepEqual((await call(ctx.port, { path: '/api/layout', cookie })).json, { phone, tablet });
  assert.deepEqual((await call(ctx.port, { path: '/api/plugins', cookie })).json, [{ key: 'F19', name: 'Test', cid: 'test' }]);
  assert.deepEqual((await call(ctx.port, { method: 'POST', path: '/api/press', json: { key: 'F19' }, cookie })).json, { ok: true });
});

test('T27 기존 단일 배치는 읽을 수 있고 첫 저장에서 현재 기기 배치로 승계한다', async (t) => {
  const ctx = await boot(t);
  const { cookie } = await pairDevice(ctx);
  const saved = layout('기존');
  fs.writeFileSync(layoutFile(ctx), JSON.stringify(saved));
  assert.deepEqual((await call(ctx.port, { path: '/api/layout', cookie })).json, saved);
  const tablet = layout('수정');
  assert.equal((await call(ctx.port, { method: 'PUT', path: '/api/layout', json: { tablet }, cookie })).status, 200);
  assert.deepEqual((await call(ctx.port, { path: '/api/layout', cookie })).json, { tablet });
});

test('URL 해석 실패는 400이고 다음 정상 요청을 처리한다', async (t) => {
  const ctx = await boot(t);
  const bad = await fakeCall(ctx, { method: 'GET', url: 'invalid-test-target', headers: { host: `127.0.0.1:${ctx.port}` }, remoteAddress: '127.0.0.1' });
  assert.equal(bad.status, 400);
  const twoSlash = await fakeCall(ctx, { method: 'GET', url: '//evil.example/x', headers: { host: `127.0.0.1:${ctx.port}` }, remoteAddress: '127.0.0.1' });
  assert.equal(twoSlash.status, 400);
  assert.equal((await call(ctx.port, { path: '/api/v1/status' })).status, 200);
});

test('연결 화면은 본 화면(/)에 합쳐져 연결 전에도 열리고 pair.html은 없다', async (t) => {
  const ctx = await boot(t);
  fs.copyFileSync(path.join(__dirname, '../app/public/index.html'), path.join(ctx.publicDir, 'index.html'));
  const r = await call(ctx.port, { path: '/' });
  assert.equal(r.status, 200);
  assert.match(r.text, /id="root"/);
  assert.equal((await call(ctx.port, { path: '/pair.html' })).status, 404);
  assert.ok(!fs.existsSync(path.join(__dirname, '../app/public/pair.html')));
});

test('콘솔 안내 주소는 /로 끝나고 pair.html을 가리키지 않는다', async (t) => {
  const ctx = await boot(t);
  const { addresses } = ctx.agent.describe(ctx.port);
  assert.ok(addresses.length >= 1);
  for (const a of addresses) assert.match(a, new RegExp(':' + ctx.port + '/$'));
});

// ---------- V1-C2a: 프로파일·명령·누르기 (명세 §6, §10 A11~A15) ----------

const V1 = (ctx, cookie) => (method, target, json) => call(ctx.port, { method, path: `/api/v1${target}`, json, cookie });
const reqUuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const phoneLayout = (slots) => ({ cols: 4, rows: 6, pages: [{ id: 'p1', name: '메인', slots }], folders: [] });
const cmdButton = (id, cid) => ({ id, label: '', action: { type: 'command', cid, repoId: null } });

async function bootPaired(t, opts) {
  const ctx = await boot(t, opts);
  const { cookie, deviceId } = await pairDevice(ctx);
  const api = V1(ctx, cookie);
  const first = (await api('GET', '/profiles')).json.profiles[0];
  return { ctx, api, cookie, deviceId, profileId: first.id };
}

test('C2a 프로파일 경로는 연결 전에 401이고 연결 뒤에 목록·프리셋·명령이 나온다', async (t) => {
  const ctx = await boot(t);
  for (const [m, p] of [['GET', '/api/v1/profiles'], ['GET', '/api/v1/presets'], ['GET', '/api/v1/commands?adapter=studio-one'], ['POST', '/api/v1/press']]) {
    assert.equal((await call(ctx.port, { method: m, path: p })).status, 401, p);
  }
  const { cookie } = await pairDevice(ctx);
  const api = V1(ctx, cookie);
  const profiles = await api('GET', '/profiles');
  assert.equal(profiles.status, 200);
  assert.deepEqual(profiles.json.profiles.map((p) => [p.name, p.adapter]), [['Studio One', 'studio-one']]);
  assert.deepEqual((await api('GET', '/presets')).json.presets, [
    { id: 'studio-one-by-vendor', name: 'Studio One — 제조사별', adapter: 'studio-one' },
    { id: 'studio-one-by-category', name: 'Studio One — 분류별', adapter: 'studio-one' },
    { id: 'studio-one-default', name: 'Studio One', adapter: 'studio-one' }, { id: 'vscode-dev', name: 'VS Code', adapter: 'vscode' },
  ]);
  const cmds = await api('GET', '/commands?adapter=studio-one');
  assert.deepEqual(cmds.json.commands, [{ cid: 'test', adapter: 'studio-one', name: 'Test', vendor: '', format: '', available: true, needsConfirm: false, needsRepo: false }]);
  assert.equal(cmds.headers['cache-control'], 'no-store');
  assert.ok(!cmds.text.includes('F19'), '키는 API로 나가지 않는다');
  for (const q of ['', '?adapter=', '?adapter=nope']) assert.equal((await api('GET', `/commands${q}`)).json.code, 'INVALID_REQUEST', q);
  const vsCommands = await api('GET', '/commands?adapter=vscode');
  assert.deepEqual(vsCommands.json.commands.filter((c) => !c.cid.startsWith('vscode.key.')).map((c) => [c.cid, c.available, c.needsConfirm, c.needsRepo]),
    [
      ['vscode.sync-remote', false, false, true], ['vscode.save-config', false, true, false],
      ...['codex', 'claude', 'gemini'].map((ai) => ['vscode.review-pr.' + ai, false, false, true]),
    ]);
  assert.ok(!vsCommands.text.includes('Command+'), 'VS Code 키도 API로 나가지 않는다');
});

test('C2a 프로파일을 만들고 배치를 저장해 누르면 키가 한 번 나가고 배치 파일에는 키가 없다', async (t) => {
  const { ctx, api, profileId } = await bootPaired(t);
  const saved = await api('PUT', `/profiles/${profileId}/layouts/phone`, { baseRevision: 1, layout: phoneLayout([cmdButton('a', 'test')]) });
  assert.deepEqual(saved.json, { ok: true, revision: 2 });
  const body = { profileId, device: 'phone', buttonId: 'a', revision: 2, requestId: reqUuid(1) };
  const r = await api('POST', '/press', body);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true, state: null });
  assert.equal(ctx.calls.length, 1);
  assert.equal(ctx.calls[0].command, 'osascript');
  assert.ok(ctx.calls[0].args.some((a) => a.includes('keyCode(80')), 'F19');
  assert.ok(!fs.readFileSync(path.join(ctx.dataDir, 'profiles', `${profileId}.json`), 'utf8').includes('F19'));
  // 낡은 revision·없는 버튼·잘못된 필드
  const stale = await api('POST', '/press', { ...body, requestId: reqUuid(2), revision: 1 });
  assert.equal(stale.status, 409);
  assert.deepEqual([stale.json.code, stale.json.revision], ['LAYOUT_CONFLICT', 2]);
  assert.equal((await api('POST', '/press', { ...body, requestId: reqUuid(3), buttonId: 'zz' })).json.code, 'NOT_FOUND');
  assert.equal((await api('POST', '/press', { ...body, requestId: 'x' })).json.code, 'INVALID_REQUEST');
  assert.equal((await api('POST', '/press', { ...body, requestId: reqUuid(4), device: 'tv' })).json.code, 'INVALID_REQUEST');
  assert.equal(ctx.calls.length, 1);
});

test('C2a 키 파일(app/data/bindings)을 바꾸면 다시 켜지 않아도 새 키가 나간다', async (t) => {
  const { ctx, api, profileId } = await bootPaired(t);
  await api('PUT', `/profiles/${profileId}/layouts/phone`, { baseRevision: 1, layout: phoneLayout([cmdButton('a', 'test')]) });
  fs.mkdirSync(path.join(ctx.dataDir, 'bindings'), { recursive: true });
  fs.writeFileSync(path.join(ctx.dataDir, 'bindings', 'studio-one.json'), JSON.stringify({ version: 1, bindings: { test: { mac: 'Command+F18' } } }));
  await api('POST', '/press', { profileId, device: 'phone', buttonId: 'a', revision: 2, requestId: reqUuid(1) });
  assert.ok(ctx.calls[0].args.some((a) => a.includes('keyCode(79, { using: ["command down"] })')), 'F18 + Command');
  fs.writeFileSync(path.join(ctx.dataDir, 'bindings', 'studio-one.json'), '{ 깨짐');
  const r = await api('POST', '/press', { profileId, device: 'phone', buttonId: 'a', revision: 2, requestId: reqUuid(2) });
  assert.equal(r.status, 200, '읽을 수 없는 키 파일이면 mapping.json의 mac 키로 돌아간다');
  assert.ok(ctx.calls[1].args.some((a) => a.includes('keyCode(80')));
});

test('A11 경로의 프로파일 ID가 UUID가 아니면 404이고 저장 폴더를 만들지 않는다', async (t) => {
  const ctx = await boot(t);
  const { cookie } = await pairDevice(ctx);
  const api = V1(ctx, cookie);
  for (const id of ['..%2Fdevices', '%2e%2e', 'x', '11111111-1111-1111-1111-111111111111', '..']) {
    for (const [m, suffix] of [['GET', ''], ['PATCH', ''], ['DELETE', ''], ['GET', '/export'], ['PUT', '/layouts/phone']]) {
      const r = await api(m, `/profiles/${id}${suffix}`, m === 'GET' || m === 'DELETE' ? undefined : { name: 'x', baseRevision: 1, layout: phoneLayout([]) });
      assert.equal(r.status, 404, `${m} ${id}${suffix}`);
    }
  }
  assert.equal(fs.existsSync(path.join(ctx.dataDir, 'profiles')), false, '목록을 부르기 전에는 폴더도 없다');
  const first = (await api('GET', '/profiles')).json.profiles[0].id;
  assert.equal((await api('PUT', `/profiles/${first}/layouts/tv`, { baseRevision: 1, layout: phoneLayout([]) })).json.code, 'INVALID_REQUEST');
});

test('A12 같은 baseRevision으로 동시에 저장하면 하나만 성공하고 하나는 LAYOUT_CONFLICT다', async (t) => {
  const { api, profileId } = await bootPaired(t);
  const put = (name) => api('PUT', `/profiles/${profileId}/layouts/tablet`, { baseRevision: 1, layout: { cols: 8, rows: 4, pages: [{ id: 'p1', name, slots: [] }], folders: [] } });
  const results = await Promise.all([put('가'), put('나')]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const conflict = results.find((r) => r.status === 409).json;
  assert.deepEqual([conflict.code, conflict.revision], ['LAYOUT_CONFLICT', 2]);
  const winner = results.find((r) => r.status === 200) === results[0] ? '가' : '나';
  assert.equal((await api('GET', `/profiles/${profileId}`)).json.profile.layouts.tablet.pages[0].name, winner);
});

test('A13 같은 requestId를 동시에 두 번 보내도 키는 한 번만 나가고 응답이 같다', async (t) => {
  const { ctx, api, profileId } = await bootPaired(t);
  await api('PUT', `/profiles/${profileId}/layouts/phone`, { baseRevision: 1, layout: phoneLayout([cmdButton('a', 'test')]) });
  const body = { profileId, device: 'phone', buttonId: 'a', revision: 2, requestId: reqUuid(7) };
  const [a, b] = await Promise.all([api('POST', '/press', body), api('POST', '/press', body)]);
  assert.deepEqual([a.status, a.text], [b.status, b.text]);
  assert.equal(ctx.calls.length, 1);
  assert.equal((await api('POST', '/press', body)).status, 200);
  assert.equal(ctx.calls.length, 1);
});

test('A13 원 요청이 대기 중 끊겨도 재전송 연결에는 오류를 응답하고 같은 ID로 다시 시도할 수 있다', async (t) => {
  const held = heldExec();
  const { ctx, api, cookie, profileId } = await bootPaired(t, { execFile: held.execFile });
  assert.equal((await api('PUT', `/profiles/${profileId}/layouts/phone`, {
    baseRevision: 1, layout: phoneLayout([cmdButton('a', 'test')]),
  })).status, 200);
  const body = { profileId, device: 'phone', buttonId: 'a', revision: 2, requestId: reqUuid(7) };
  const running = api('POST', '/press', { ...body, requestId: reqUuid(8) });
  await until(() => held.callbacks.length === 1);

  function bodyHandled() {
    return new Promise((resolve) => {
      ctx.agent.server.prependOnceListener('request', (req) => req.once('end', () => setImmediate(resolve)));
    });
  }
  const firstSeen = bodyHandled();
  const original = new AbortController();
  const sendPress = (signal) => call(ctx.port, { method: 'POST', path: '/api/v1/press', json: body, cookie, signal });
  const disconnected = assert.rejects(sendPress(original.signal), { code: 'ABORT_ERR' });
  await firstSeen;
  const duplicateSeen = bodyHandled();
  const duplicate = sendPress(AbortSignal.timeout(2000));
  await duplicateSeen;
  original.abort();
  await disconnected;
  try {
    const canceled = await duplicate;
    assert.equal(canceled.status, 500);
    assert.equal(canceled.json.code, 'INTERNAL');
    assert.equal(held.callbacks.length, 1);
  } finally {
    held.callbacks[0]();
    assert.equal((await running).status, 200);
  }

  const retry = sendPress(AbortSignal.timeout(2000));
  await until(() => held.callbacks.length === 2);
  held.callbacks[1]();
  assert.equal((await retry).status, 200);
  assert.equal(held.callbacks.length, 2, '취소된 요청은 실행하지 않고 재시도만 한 번 실행한다');
});

test('A14 기기에서 처리하는 동작은 INVALID_ACTION이고 실행은 0회다(PC 쪽 동작은 C2b 시험)', async (t) => {
  const { ctx, api, profileId } = await bootPaired(t);
  const slots = [
    ['p', { type: 'page', pageId: 'p1' }], ['i', { type: 'pageIndicator' }], ['t', { type: 'timer', seconds: 5 }], ['s', { type: 'sleep' }],
  ].map(([id, action]) => ({ id, label: '', action }));
  assert.equal((await api('PUT', `/profiles/${profileId}/layouts/phone`, { baseRevision: 1, layout: phoneLayout(slots) })).status, 200);
  let n = 0;
  const press = async (buttonId) => (await api('POST', '/press', { profileId, device: 'phone', buttonId, revision: 2, requestId: reqUuid(++n) })).json;
  for (const id of ['p', 'i', 't', 's']) assert.equal((await press(id)).code, 'INVALID_ACTION', id);
  assert.equal(ctx.calls.length, 0);
  assert.equal(ctx.opened.length, 0);
});

test('A15 프로파일 목록·만들기·이름 변경·삭제·내보내기·가져오기와 마지막 프로파일 삭제 거절', async (t) => {
  const { api, profileId } = await bootPaired(t);
  assert.equal((await api('DELETE', `/profiles/${profileId}`)).json.code, 'LAST_PROFILE');
  const made = await api('POST', '/profiles', { presetId: 'studio-one-default', name: '  둘째 ' });
  assert.equal(made.status, 201);
  assert.equal(made.json.profile.name, '둘째');
  assert.equal((await api('POST', '/profiles', { presetId: 'nope', name: 'x' })).json.code, 'NOT_FOUND');
  assert.equal((await api('POST', '/profiles', { presetId: 'studio-one-default', name: '' })).json.code, 'INVALID_REQUEST');
  const id = made.json.profile.id;
  assert.equal((await api('PATCH', `/profiles/${id}`, { name: '셋째' })).json.profile.name, '셋째');
  const exported = await api('GET', `/profiles/${id}/export`);
  assert.equal(exported.json.format, 'streamdeckstyle.profile');
  const imported = await api('POST', '/profiles/import', exported.json);
  assert.equal(imported.status, 201);
  assert.notEqual(imported.json.profile.id, id);
  assert.equal((await api('POST', '/profiles/import', { ...exported.json, version: 9 })).json.code, 'INVALID_REQUEST');
  assert.equal((await api('DELETE', `/profiles/${id}`)).status, 200);
  assert.equal((await api('GET', `/profiles/${id}`)).status, 404);
  assert.equal((await api('GET', '/profiles')).json.profiles.length, 2);
});

test('C2a 손상된 layout.json은 목록이 500 STORAGE_CORRUPT이고 파일을 덮지 않으며 기존 /api/layout은 그대로다', async (t) => {
  const ctx = await boot(t);
  const { cookie } = await pairDevice(ctx);
  fs.mkdirSync(ctx.dataDir, { recursive: true });
  fs.writeFileSync(layoutFile(ctx), '{ 깨짐');
  const r = await V1(ctx, cookie)('GET', '/profiles');
  assert.equal(r.status, 500);
  assert.equal(r.json.code, 'STORAGE_CORRUPT');
  assert.equal(fs.readFileSync(layoutFile(ctx), 'utf8'), '{ 깨짐');
  assert.equal(fs.existsSync(path.join(ctx.dataDir, 'profiles')), false);
});

test('C2a 구조가 손상된 프로파일은 목록에서 빼고 읽기·저장·누르기를 막으며 파일을 보존한다', async (t) => {
  const { ctx, api, profileId } = await bootPaired(t);
  const good = await api('POST', '/profiles', { presetId: 'studio-one-default', name: '정상' });
  assert.equal(good.status, 201);
  const file = path.join(ctx.dataDir, 'profiles', `${profileId}.json`);
  const saved = fs.readFileSync(file, 'utf8');
  const target = `/profiles/${profileId}`;
  const damage = [
    ['페이지', (l) => { l.pages = [{}]; }],
    ['격자', (l) => { l.cols = 1; }],
    ['폴더', (l) => { l.folders = null; }],
    ['버튼 동작', (l) => { l.pages[0].slots = [{ id: 'a', label: '' }]; }],
    ['리비전', (l) => { l.revision = 0; }],
  ];
  for (const [i, [part, corruptLayout]] of damage.entries()) {
    const profile = JSON.parse(saved);
    corruptLayout(profile.layouts.phone);
    const bytes = JSON.stringify(profile);
    fs.writeFileSync(file, bytes);
    const listing = await api('GET', '/profiles');
    assert.equal(listing.status, 200, part);
    assert.deepEqual(listing.json.profiles.map((p) => p.id), [good.json.profile.id], part);
    for (const response of [
      await api('GET', target),
      await api('PUT', `${target}/layouts/phone`, { baseRevision: 1, layout: phoneLayout([]) }),
      await api('POST', '/press', { profileId, device: 'phone', buttonId: 'a', revision: 1, requestId: reqUuid(i + 1) }),
    ]) assert.deepEqual([response.status, response.json.code], [500, 'STORAGE_CORRUPT'], part);
    assert.equal(fs.readFileSync(file, 'utf8'), bytes, part);
  }
  assert.equal(ctx.calls.length, 0);
});

test('C2a 기존 DRY_RUN·/api/press 응답 모양은 그대로이고 프로파일 누르기도 DRY_RUN이면 키를 보내지 않는다', async (t) => {
  const { ctx, api, profileId } = await bootPaired(t, { dryRun: true });
  await api('PUT', `/profiles/${profileId}/layouts/phone`, { baseRevision: 1, layout: phoneLayout([cmdButton('a', 'test')]) });
  assert.equal((await api('POST', '/press', { profileId, device: 'phone', buttonId: 'a', revision: 2, requestId: reqUuid(1) })).status, 200);
  assert.equal(ctx.calls.length, 0);
  assert.ok(ctx.logger.lines.some((l) => l.includes('[DRY_RUN]')));
});

// ---------- V1-C2b: 저장소 목록·실행 조회·PC 쪽 동작·Git 명령 (HTTP) ----------

const waitRun = async (api, runId) => {
  for (let i = 0; i < 200; i++) {
    const r = (await api('GET', `/runs/${runId}`)).json.run;
    if (r.status !== 'running') return r;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('실행이 끝나지 않았다');
};

test('C2b 저장소 목록은 repoId와 이름만 주고 경로는 주지 않으며 파일 없음·손상·중복을 처리한다', async (t) => {
  const ctx = await boot(t);
  const { cookie } = await pairDevice(ctx);
  const api = V1(ctx, cookie);
  assert.equal((await call(ctx.port, { path: '/api/v1/repos' })).status, 401);
  assert.deepEqual((await api('GET', '/repos')).json, { ok: true, repos: [] }, '파일이 없으면 빈 목록');

  const file = path.join(ctx.dataDir, 'repos.json');
  const abs = path.join(ctx.dataDir, 'valid-repo');
  const ordinary = path.join(ctx.dataDir, 'ordinary');
  const nested = path.join(abs, 'nested');
  fs.mkdirSync(nested, { recursive: true });
  fs.mkdirSync(ordinary);
  execFileSync('git', ['init', '-q'], { cwd: abs });
  fs.writeFileSync(file, JSON.stringify({ version: 1, repos: [
    { repoId: 'a', name: '첫째', path: abs }, { repoId: 'dup', name: 'x', path: abs }, { repoId: 'dup', name: 'y', path: abs },
    { repoId: 'rel', name: 'z', path: 'relative/path' }, { repoId: 'Bad Id', name: 'q', path: abs },
    { repoId: 'missing', path: path.join(ctx.dataDir, 'missing') }, { repoId: 'plain', path: ordinary },
    { repoId: 'nested', path: nested },
  ] }));
  const listed = await api('GET', '/repos');
  assert.deepEqual(listed.json.repos, [{ repoId: 'a', name: '첫째' }]);
  assert.ok(!listed.text.includes('valid-repo'), '경로는 나가지 않는다');

  fs.writeFileSync(file, '{broken');
  const bad = await api('GET', '/repos');
  assert.deepEqual([bad.status, bad.json.code], [500, 'STORAGE_CORRUPT']);
  assert.equal(fs.readFileSync(file, 'utf8'), '{broken', '파일을 고치지 않는다');
});

test('C2b 실행 조회는 UUID가 아니거나 없는 runId를 404로 돌려준다', async (t) => {
  const ctx = await boot(t);
  const { cookie } = await pairDevice(ctx);
  const api = V1(ctx, cookie);
  assert.equal((await call(ctx.port, { path: `/api/v1/runs/${reqUuid(1)}` })).status, 401);
  for (const id of ['../x', 'abc', reqUuid(1)]) assert.deepEqual([(await api('GET', `/runs/${encodeURIComponent(id)}`)).status, (await api('GET', `/runs/${encodeURIComponent(id)}`)).json.code], [404, 'NOT_FOUND'], id);
});

test('C2b 웹사이트·묶음 버튼은 HTTP로 눌리고 열기와 키가 순서대로 나간다', async (t) => {
  const { ctx, api, profileId } = await bootPaired(t);
  const layout = phoneLayout([
    { id: 'w', label: '', action: { type: 'website', url: 'https://example.com' } },
    { id: 'm', label: '', action: { type: 'multi', steps: [{ type: 'website', url: 'https://example.com/x' }, { type: 'command', cid: 'test', repoId: null }] } },
  ]);
  assert.equal((await api('PUT', `/profiles/${profileId}/layouts/phone`, { baseRevision: 1, layout })).status, 200);
  const press = (buttonId, n) => api('POST', '/press', { profileId, device: 'phone', buttonId, revision: 2, requestId: reqUuid(n) });
  assert.deepEqual((await press('w', 1)).json, { ok: true, state: null });
  assert.deepEqual((await press('m', 2)).json, { ok: true, state: null });
  assert.deepEqual(ctx.opened, ['https://example.com/', 'https://example.com/x']);
  assert.equal(ctx.calls.length, 1, '키는 한 번');
});

test('DEF-004 새 URL은 정규화한 길이로 검사하고 기존 긴 URL은 읽고 실행하고 유지할 수 있다', async (t) => {
  const { ctx, api, profileId } = await bootPaired(t);
  const profilePath = `/profiles/${profileId}`;
  const layoutsPath = `${profilePath}/layouts/phone`;
  const raw = 'https://example.invalid/' + '가'.repeat(250);
  const legacy = new URL(raw).href;
  assert.ok(raw.length <= 2048 && legacy.length > 2048);
  const button = (url) => ({ id: 'w', label: '', action: { type: 'website', url } });
  const layout = phoneLayout([button(raw)]);
  const rejected = await api('PUT', layoutsPath, { baseRevision: 1, layout });
  assert.deepEqual([rejected.status, rejected.json.code], [400, 'INVALID_ACTION']);
  const profileFile = path.join(ctx.dataDir, 'profiles', `${profileId}.json`);
  const saved = JSON.parse(fs.readFileSync(profileFile, 'utf8'));
  assert.equal(saved.layouts.phone.revision, 1);

  const short = 'https://example.invalid/가';
  const okay = await api('PUT', layoutsPath, { baseRevision: 1, layout: phoneLayout([button(short)]) });
  assert.equal(okay.status, 200);
  const roundtrip = (await api('GET', profilePath)).json.profile;
  assert.equal(roundtrip.layouts.phone.pages[0].slots[0].action.url, new URL(short).href);
  const exported = (await api('GET', `${profilePath}/export`)).json;
  exported.profile.layouts.phone.pages[0].slots[0] = button(raw);
  const rejectedImport = await api('POST', '/profiles/import', exported);
  assert.deepEqual([rejectedImport.status, rejectedImport.json.code], [400, 'INVALID_ACTION']);

  roundtrip.layouts.phone.pages[0].slots[0] = button(legacy);
  fs.writeFileSync(profileFile, JSON.stringify(roundtrip));
  const restored = await api('GET', profilePath);
  assert.equal(restored.status, 200);
  const legacyLayout = restored.json.profile.layouts.phone;
  assert.equal(legacyLayout.pages[0].slots[0].action.url, legacy);
  legacyLayout.pages[0].slots[0].label = '기존 링크';
  const preserved = await api('PUT', layoutsPath, { baseRevision: 2, layout: legacyLayout });
  assert.equal(preserved.status, 200);
  const pressed = await api('POST', '/press', {
    profileId, device: 'phone', buttonId: 'w', revision: preserved.json.revision, requestId: reqUuid(1),
  });
  assert.deepEqual(pressed.json, { ok: true, state: null });
  assert.deepEqual(ctx.opened, [legacy]);
});

test('C2b VS Code 프로파일 만들기와 최신화 누르기: 202 runId → 실행 조회, 저장소 미선택은 409', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sds-c2b-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const configDir = path.join(root, 'config');
  const repoDir = path.join(root, 'repo');
  fs.mkdirSync(configDir);
  fs.mkdirSync(repoDir);
  execFileSync('git', ['init', '-q'], { cwd: repoDir });
  const bashPath = path.join(root, 'bash');
  fs.writeFileSync(bashPath, '');
  const gitCalls = [];
  let configError;
  const gitExecFile = (file, args, options, cb) => {
    gitCalls.push({ file, args, cwd: options.cwd });
    if (args[0] === 'rev-list') return cb(configError, '0\n', '');
    if (args[0] === 'symbolic-ref') return cb(null, 'main\n', '');
    if (args.includes('--absolute-git-dir')) return cb(null, path.join(options.cwd, '.git'), '');
    if (args.includes('main@{upstream}')) return cb(null, 'refs/remotes/origin/main\n', '');
    if (args[0] === 'rev-parse') return cb(null, 'a'.repeat(40), '');
    cb(null, '', '');
  };
  const ctx = await boot(t, { gitExecFile, configDir, bashPath });
  fs.mkdirSync(ctx.dataDir, { recursive: true });
  fs.writeFileSync(path.join(ctx.dataDir, 'repos.json'), JSON.stringify({ version: 1, repos: [{ repoId: 'main', name: '메인', path: repoDir }] }));
  const { cookie } = await pairDevice(ctx);
  const api = V1(ctx, cookie);

  const made = await api('POST', '/profiles', { presetId: 'vscode-dev', name: 'Git' });
  assert.equal(made.status, 201);
  const p = made.json.profile;
  assert.equal(p.adapter, 'vscode');
  assert.deepEqual(p.layouts.phone.pages[0].slots.map((b) => b.action.cid), [
    'vscode.sync-remote', 'vscode.save-config', 'vscode.review-pr.codex', 'vscode.review-pr.claude', 'vscode.review-pr.gemini',
  ]);
  const press = (buttonId, revision, n) => api('POST', '/press', { profileId: p.id, device: 'phone', buttonId, revision, requestId: reqUuid(n) });

  // 저장소를 고르지 않은 최신화 버튼
  const unpicked = await press('b1', 1, 1);
  assert.deepEqual([unpicked.status, unpicked.json.code], [409, 'COMMAND_UNAVAILABLE']);
  assert.equal(gitCalls.length, 0);

  const slots = p.layouts.phone.pages[0].slots.map((b) => (b.id === 'b1' ? { ...b, action: { ...b.action, repoId: 'main' } } : b));
  const saved = await api('PUT', `/profiles/${p.id}/layouts/phone`, { baseRevision: 1, layout: { ...p.layouts.phone, pages: [{ ...p.layouts.phone.pages[0], slots }] } });
  assert.equal(saved.status, 200);
  const started = await press('b1', saved.json.revision, 2);
  assert.equal(started.status, 202);
  const run = await waitRun(api, started.json.runId);
  assert.deepEqual([run.status, run.step], ['succeeded', 4], run.message);
  assert.deepEqual(gitCalls.filter((c) => ['fetch', 'merge-base', 'merge', 'pull'].includes(c.args[0])).map((c) => c.args[0]),
    ['fetch', 'merge-base', 'merge', 'pull']);
  assert.ok(gitCalls.every((c) => c.file !== 'gh'), 'main에서는 GitHub 조회를 하지 않는다');
  assert.equal(gitCalls[0].cwd, repoDir);

  // config 저장: 가짜 git은 변경도 push할 커밋도 없다고 답하므로 "저장할 변경 없음" 실행 기록이 202로 온다
  gitCalls.length = 0;
  const noChange = await press('b2', saved.json.revision, 3);
  assert.equal(noChange.status, 202);
  assert.deepEqual((await waitRun(api, noChange.json.runId)).message, '저장할 변경 없음');
  assert.deepEqual(gitCalls.map((c) => c.args[0]), ['status', 'rev-list'], '커밋·push는 하지 않는다');

  fs.renameSync(repoDir, repoDir + '-moved');
  const stale = await press('b1', saved.json.revision, 4);
  assert.deepEqual([stale.status, stale.json.code], [409, 'COMMAND_UNAVAILABLE']);
  assert.deepEqual((await api('GET', '/repos')).json, { ok: true, repos: [] });
  const commands = await api('GET', '/commands?adapter=vscode');
  const moved = commands.json.commands.find((c) => c.cid === 'vscode.sync-remote');
  assert.equal(moved.available, false);
  assert.equal(moved.reason, 'NO_REPOS', 'V1-E3 B3 저장소가 이동하면 사유가 NO_REPOS다');
  fs.writeFileSync(path.join(ctx.dataDir, 'repos.json'), '{ broken');
  assert.deepEqual([(await api('GET', '/repos')).status, (await api('GET', '/repos')).json.code], [500, 'STORAGE_CORRUPT'], '손상 응답은 그대로다');
  assert.equal((await api('GET', '/commands?adapter=vscode')).json.commands.find((c) => c.cid === 'vscode.sync-remote').reason, 'NO_REPOS');
  fs.writeFileSync(path.join(ctx.dataDir, 'repos.json'), JSON.stringify({ version: 1, repos: [{ repoId: 'main', name: '메인', path: repoDir }] }));
  assert.equal(gitCalls.length, 2, '사용할 수 없는 저장소에서는 Git 작업을 시작하지 않는다');

  configError = Object.assign(new Error('timeout fixture'), { killed: true, signal: 'SIGTERM' });
  const timeout = await press('b2', saved.json.revision, 5);
  assert.deepEqual([timeout.status, timeout.json.code], [504, 'EXECUTION_TIMEOUT']);
  assert.match(timeout.json.error, /60초/);
  configError = new Error('no upstream fixture');
  const noUpstream = await press('b2', saved.json.revision, 6);
  assert.deepEqual([noUpstream.status, noUpstream.json.code], [409, 'COMMAND_UNAVAILABLE']);
  assert.match(noUpstream.json.error, /추적 브랜치/);
});

test('E2-T4 VS Code 프리셋 단축키 12종은 전용 번들과 고정 키 조합으로 전달된다', async (t) => {
  const calls = [];
  const ctx = await boot(t, {
    platform: 'darwin', dryRun: false,
    execFile(file, args, options, cb) {
      calls.push({ file, args, options });
      cb(null, '', '');
    },
  });
  const { cookie } = await pairDevice(ctx);
  const api = V1(ctx, cookie);
  const made = await api('POST', '/profiles', { presetId: 'vscode-dev', name: 'VS 단축키' });
  assert.equal(made.status, 201, made.text);
  const commands = (await api('GET', '/commands?adapter=vscode')).json.commands;
  const expected = [
    ['command-palette', 35, 'shift', 'command'], ['quick-open', 35, 'command'],
    ['find-in-files', 3, 'shift', 'command'], ['toggle-sidebar', 11, 'command'], ['go-to-definition', 111],
    ['toggle-terminal', 50, 'control'], ['new-terminal', 50, 'shift', 'control'], ['save', 1, 'command'],
    ['toggle-comment', 44, 'command'], ['format-doc', 3, 'shift', 'option'],
    ['quick-fix', 47, 'command'], ['close-editor', 13, 'command'],
  ];
  assert.deepEqual(commands.filter((c) => c.cid.startsWith('vscode.key.')).map((c) => [c.cid, c.available, c.needsConfirm, c.needsRepo]),
    expected.map(([key]) => ['vscode.key.' + key, true, false, false]));
  const p = made.json.profile;
  for (const device of ['phone', 'tablet', 'desktop']) {
    const page = p.layouts[device].pages[1];
    assert.equal(page.name, '단축키');
    assert.deepEqual(page.slots.map((s) => s.action.cid), expected.map(([key]) => 'vscode.key.' + key));
  }
  for (const [i, [, code, ...mods]] of expected.entries()) {
    const { id: buttonId } = p.layouts.phone.pages[1].slots[i];
    const r = await api('POST', '/press', { profileId: p.id, device: 'phone', buttonId, revision: 1, requestId: reqUuid(i + 1) });
    assert.equal(r.status, 200, r.text);
    const call = calls[i];
    assert.equal(call.file, 'osascript');
    assert.ok(call.args.some((arg) => arg.includes('"com.microsoft.VSCode"')));
    const using = mods.length ? ', { using: ' + JSON.stringify(mods.map((mod) => mod + ' down')) + ' }' : '';
    assert.equal(call.args.at(-1), 'se.keyCode(' + code + using + ');');
  }
  assert.equal(calls.length, expected.length);
});

test('E2-T4 VS Code 전면 전환 실패는 대상 이름을 구분하고 실행을 재시도하지 않는다', async (t) => {
  let calls = 0;
  const ctx = await boot(t, {
    platform: 'darwin', dryRun: false,
    execFile(_file, _args, _options, cb) {
      calls++;
      cb(new Error('osascript failed'), '', 'Error: TARGET_NOT_FOREGROUND');
    },
  });
  const { cookie } = await pairDevice(ctx);
  const api = V1(ctx, cookie);
  const made = await api('POST', '/profiles', { presetId: 'vscode-dev', name: 'VS 오류' });
  const p = made.json.profile;
  const r = await api('POST', '/press', {
    profileId: p.id, device: 'phone', buttonId: p.layouts.phone.pages[1].slots[0].id, revision: 1, requestId: reqUuid(1),
  });
  assert.equal(r.status, 502, r.text);
  assert.equal(r.json.code, 'TARGET_NOT_FOREGROUND');
  assert.match(r.json.error, /대상 앱\(VS Code\)/);
  assert.equal(calls, 1);
});

// 실제 CLI와 실제 자식 프로세스. gh·codex는 임시 PATH의 가짜 스크립트이고, 리뷰 명령은 macOS 전용이라 Linux CI에서는 platform만 바꿔 띄운다.
test('DEF-015 서버 CLI가 종료 신호를 받으면 실행 중인 AI와 그 자식을 멈추고 임시 사본을 지운다', { skip: process.platform === 'win32' && 'POSIX 신호 시험', timeout: 30000 }, async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sds-stop-')));
  const at = (...p) => path.join(root, ...p);
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  for (const d of ['bin', 'data', 'tmp', 'home/.codex/skills/pr-review-fix']) fs.mkdirSync(at(d), { recursive: true });
  git(root, 'init', '--bare', '-b', 'main', at('origin.git'));
  git(root, 'clone', at('origin.git'), at('work'));
  fs.writeFileSync(at('work', 'a.txt'), 'one\n');
  git(at('work'), 'add', '-A');
  git(at('work'), '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-m', 'init');
  git(at('work'), 'switch', '-c', 'topic');
  git(at('work'), 'push', '-u', 'origin', 'topic');
  const head = git(at('work'), 'rev-parse', 'HEAD');
  const script = (name, body) => fs.writeFileSync(at('bin', name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  const pr = JSON.stringify({ number: 7, state: 'OPEN', headRefName: 'topic', headRefOid: head, url: 'https://github.com/o/r/pull/7' });
  script('gh', `case "$*" in
  auth*) ;;
  "pr view"*) echo '${pr}' ;;
  *'/reviews?'*) echo '[[{"commit_id":"${head}","state":"COMMENTED","body":"Check the guard"}]]' ;;
  *graphql*) echo '[{"data":{"repository":{"pullRequest":{"reviewThreads":{"nodes":[]}}}}}]' ;;
  *) echo '[[]]' ;;
esac`);
  script('codex', `sleep 60 & echo "$$ $!" > '${at('pids.tmp')}'; mv '${at('pids.tmp')}' '${at('pids')}'; wait`);
  fs.writeFileSync(at('home/.codex/skills/pr-review-fix/SKILL.md'), 'x');
  fs.writeFileSync(at('data/repos.json'), JSON.stringify({ repos: [{ repoId: 'r', path: at('work') }] }));
  fs.writeFileSync(at('mapping.json'), '[]');
  fs.writeFileSync(at('darwin.js'), "Object.defineProperty(process, 'platform', { value: 'darwin' });");
  const probe = net.createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  await once(probe, 'close');
  const server = spawn(process.execPath, ['--require', at('darwin.js'), path.join(__dirname, '../app/server.js')], {
    env: { ...process.env, HOME: at('home'), TMPDIR: at('tmp'), PATH: `${at('bin')}:${process.env.PATH}`, PORT: String(port),
      SDS_DATA_DIR: at('data'), MAPPING: at('mapping.json'), DRY_RUN: '1' },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const exited = once(server, 'exit');
  let pids = [];
  // 좀비(종료됐지만 아직 회수되지 않음)는 살아 있는 것으로 세지 않는다.
  const alive = (pid) => {
    try {
      process.kill(pid, 0);
      return process.platform !== 'linux' || !/\) Z /.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8'));
    } catch {
      return false;
    }
  };
  t.after(() => {
    server.kill('SIGKILL');
    for (const pid of pids) if (alive(pid)) process.kill(pid, 'SIGKILL');
    fs.rmSync(root, { recursive: true, force: true });
  });
  let output = '';
  server.stdout.on('data', (d) => { output += d; });
  const until = async (check, what) => {
    for (let i = 0; i < 400; i++) {
      const value = check();
      if (value) return value;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`${what}\n${output}`);
  };
  const code = (await until(() => /연결 코드: (\d{6})/.exec(output), '연결 코드가 나오지 않았다'))[1];
  const base = `http://localhost:${port}`;
  let cookie = '';
  const api = async (method, url, body) => {
    const r = await fetch(base + '/api/v1' + url, { method, headers: { Origin: base, Cookie: cookie, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    cookie = r.headers.get('set-cookie')?.split(';')[0] || cookie;
    return { status: r.status, json: await r.json() };
  };
  await api('POST', '/pair', { code, deviceName: 't' });
  const { profile } = (await api('POST', '/profiles', { presetId: 'vscode-dev', name: 'x' })).json;
  const layout = profile.layouts.phone;
  const button = layout.pages[0].slots.find((s) => s.action.cid === 'vscode.review-pr.codex');
  button.action.repoId = 'r';
  const saved = await api('PUT', `/profiles/${profile.id}/layouts/phone`, { baseRevision: layout.revision, layout });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  const pressed = await api('POST', '/press', { profileId: profile.id, device: 'phone', buttonId: button.id, revision: saved.json.revision, requestId: reqUuid(1) });
  assert.equal(pressed.status, 202, JSON.stringify(pressed.json));
  await until(() => fs.existsSync(at('pids')), 'AI가 시작되지 않았다');
  pids = fs.readFileSync(at('pids'), 'utf8').trim().split(' ').map(Number);
  assert.deepEqual(pids.map(alive), [true, true]);

  const begun = Date.now();
  server.kill('SIGTERM');
  await exited;
  assert.ok(Date.now() - begun < 5000, '종료가 늘어지지 않는다');
  await until(() => !pids.some(alive), 'AI 프로세스가 남았다');
  assert.deepEqual(fs.readdirSync(at('tmp')).filter((f) => f.startsWith('sds-pr-review-')), []);
  assert.equal(git(at('work'), 'status', '--porcelain'), '');
});
