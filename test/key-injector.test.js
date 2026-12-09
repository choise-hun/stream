'use strict';
// V1-C1b 키 주입기: 가짜 execFile·가짜 PowerShell 도우미로 검증한다(명세 §8). 실제 OS 입력은 하지 않는다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn: spawnChild } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const test = require('node:test');
const assert = require('node:assert/strict');

const { createInjector, EXEC_TIMEOUT_MS } = require('../app/agent/key-injector');
const { keyScript } = require('../app/agent/execution');
const { createAgent } = require('../app/server');

const silent = { log() {}, error() {} };
const until = async (fn, ms = 1000) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('until: 시간 초과');
    await new Promise((r) => setTimeout(r, 2));
  }
};

// 가짜 도우미: stdin으로 받은 줄을 requests에 모으고, reply()로 한 줄 응답을 돌려준다.
function fakeHelperFactory({ autoReady = true } = {}) {
  const helpers = [];
  const spawn = (command, args, options) => {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.killed = false;
    child.kill = () => { if (!child.killed) { child.killed = true; setImmediate(() => child.emit('exit', 1)); } };
    const h = { command, args, options, child, requests: [], stdinEnded: false };
    let buf = '';
    child.stdin.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { h.requests.push(buf.slice(0, i)); buf = buf.slice(i + 1); }
    });
    child.stdin.on('end', () => { h.stdinEnded = true; setImmediate(() => child.emit('exit', 0)); });
    h.say = (obj) => child.stdout.write(JSON.stringify(obj) + '\n');
    h.die = () => child.emit('exit', 1);
    helpers.push(h);
    if (autoReady) setImmediate(() => h.say({ ready: true }));
    return child;
  };
  return { spawn, helpers };
}

const win = (spawn, extra = {}) => createInjector({ platform: 'win32', spawn, dawProcess: 'Studio One', log: silent, ...extra });
const lastReq = (h) => JSON.parse(h.requests.at(-1));
const code = async (p) => { try { await p; return null; } catch (e) { return [e.status, e.code]; } };

test('K1 Windows 변환: 허용된 조합은 숫자로, 나머지는 도우미에 보내지 않고 409', async () => {
  const { spawn, helpers } = fakeHelperFactory();
  const inj = win(spawn);
  const p = inj.press('Ctrl+Shift+F19');
  await until(() => helpers[0] && helpers[0].requests.length === 1);
  const req = lastReq(helpers[0]);
  assert.deepEqual([req.mods, req.key, req.target], [[0xa2, 0xa0], 0x82, 'Studio One']);
  helpers[0].say({ id: req.id, ok: true });
  await p;
  for (const bad of ['Win+F19', 'Command+F19', 'F21', 'constructor', '__proto__+F19', 'Ctrl+Ctrl+F19', 'Ctrl+', '', 5, null]) {
    assert.deepEqual(await code(inj.press(bad)), [409, 'COMMAND_UNAVAILABLE'], String(bad));
  }
  assert.equal(helpers[0].requests.length, 1);
  inj.close();
});

test('K2 도우미 입력은 숫자·허용 이름만 든 한 줄 JSON이다', async () => {
  const { spawn, helpers } = fakeHelperFactory();
  const inj = win(spawn, { dawProcess: 'Studio One.exe' });
  const p = inj.press('Alt+F13');
  await until(() => helpers[0] && helpers[0].requests.length === 1);
  const raw = helpers[0].requests[0];
  assert.ok(!/[\r\n]/.test(raw));
  const req = JSON.parse(raw);
  assert.deepEqual(Object.keys(req).sort(), ['id', 'key', 'mods', 'target']);
  assert.equal(req.target, 'Studio One'); // .exe는 뗀다
  assert.ok(req.mods.every(Number.isInteger) && Number.isInteger(req.key));
  helpers[0].say({ id: req.id, ok: true });
  await p;
  assert.equal(helpers[0].command, 'powershell.exe');
  assert.deepEqual(helpers[0].options, { windowsHide: true, stdio: 'pipe' });
  assert.ok(Array.isArray(helpers[0].args) && helpers[0].args.includes('-NoProfile'));
  assert.ok(!helpers[0].args.some((a) => /bypass/i.test(a)), '실행 정책 우회 옵션을 쓰지 않는다');
  inj.close();
});

test('K3 도우미는 한 번만 시작하고 요청은 앞 응답 뒤에만 쓴다', async () => {
  const { spawn, helpers } = fakeHelperFactory();
  const inj = win(spawn);
  const a = inj.press('F19');
  await until(() => helpers[0] && helpers[0].requests.length === 1);
  helpers[0].say({ id: lastReq(helpers[0]).id, ok: true });
  await a;
  const b = inj.press('F18');
  await until(() => helpers[0].requests.length === 2);
  helpers[0].say({ id: lastReq(helpers[0]).id, ok: true });
  await b;
  assert.equal(helpers.length, 1);
  inj.close();
});

test('K4 도우미 응답 코드가 그대로 오류 코드가 되고 모르는 코드는 INPUT_FAILED', async () => {
  const { spawn, helpers } = fakeHelperFactory();
  const inj = win(spawn);
  const cases = [['TARGET_NOT_FOREGROUND', [502, 'TARGET_NOT_FOREGROUND']], ['INPUT_FAILED', [502, 'INPUT_FAILED']], ['WHAT', [502, 'INPUT_FAILED']]];
  for (const [reply, expected] of cases) {
    const n = helpers[0] ? helpers[0].requests.length : 0;
    const p = code(inj.press('F19'));
    await until(() => helpers[0] && helpers[0].requests.length === n + 1);
    helpers[0].say({ id: lastReq(helpers[0]).id, ok: false, code: reply, detail: 'C:\\secret\\path' });
    assert.deepEqual(await p, expected);
  }
  inj.close();
});

test('상주 도우미는 응답 누계가 1 MiB를 넘은 뒤에도 같은 프로세스에서 처리한다', { timeout: 10000 }, async (t) => {
  const script = `
    const lines = require('node:readline').createInterface({ input: process.stdin });
    process.stdout.write('{"ready":true}\\n');
    lines.on('line', (line) => {
      const { id } = JSON.parse(line);
      process.stdout.write(JSON.stringify({ id, ok: true, detail: 'x'.repeat(4096) }) + '\\n');
    });
  `;
  const children = [];
  const inj = win((_command, _args, options) => {
    const child = spawnChild(process.execPath, ['-e', script], options);
    children.push(child);
    return child;
  });
  t.after(() => inj.close());
  for (let i = 0; i < 257; i++) await inj.press('F19');
  assert.equal(children.length, 1);
  assert.equal(children[0].exitCode, null);
});

test('Windows 수식 키 충돌은 기존 502 코드와 다시 시도할 방법을 반환한다', async (t) => {
  const { spawn, helpers } = fakeHelperFactory();
  const inj = win(spawn);
  t.after(() => inj.close());
  const pressing = inj.press('Ctrl+F19');
  const rejected = assert.rejects(pressing, { status: 502, code: 'INPUT_FAILED', message: /손을 떼고/ });
  await until(() => helpers[0]?.requests.length === 1);
  helpers[0].say({ id: lastReq(helpers[0]).id, ok: false, code: 'INPUT_FAILED', detail: 'modifier held' });
  await rejected;
  assert.equal(helpers[0].requests.length, 1);
});

test('K5 시간 초과는 504, 도우미를 종료하고 다음 요청은 새 도우미. 키는 다시 보내지 않는다', async () => {
  assert.equal(EXEC_TIMEOUT_MS, 5000);
  const { spawn, helpers } = fakeHelperFactory();
  const inj = win(spawn, { execTimeoutMs: 40 });
  const p = code(inj.press('F19'));
  await until(() => helpers[0] && helpers[0].requests.length === 1);
  assert.deepEqual(await p, [504, 'EXECUTION_TIMEOUT']);
  assert.ok(helpers[0].child.killed, '도우미 종료가 호출된다');
  helpers[0].say({ id: lastReq(helpers[0]).id, ok: true }); // 늦은 응답은 무시
  const q = inj.press('F18');
  await until(() => helpers[1] && helpers[1].requests.length === 1);
  assert.equal(helpers[0].requests.length, 1, '시간 초과된 키를 다시 보내지 않는다');
  assert.equal(lastReq(helpers[1]).key, 0x81);
  helpers[1].say({ id: lastReq(helpers[1]).id, ok: true });
  await q;
  inj.close();
});

test('K6 도우미가 응답 전에 죽으면 502, 다시 보내지 않고 다음 요청에서 재시작', async () => {
  const { spawn, helpers } = fakeHelperFactory();
  const inj = win(spawn);
  const p = code(inj.press('F19'));
  await until(() => helpers[0] && helpers[0].requests.length === 1);
  helpers[0].die();
  assert.deepEqual(await p, [502, 'INPUT_FAILED']);
  const q = inj.press('F19');
  await until(() => helpers[1] && helpers[1].requests.length === 1);
  assert.equal(helpers[0].requests.length, 1);
  helpers[1].say({ id: lastReq(helpers[1]).id, ok: true });
  await q;
  inj.close();
});

test('K7 준비 전에 죽거나 준비 시간이 지나면 INPUT_FAILED이고 다음 요청에서 다시 시도', async () => {
  const dead = fakeHelperFactory({ autoReady: false });
  const inj = win(dead.spawn);
  const p = code(inj.press('F19'));
  await until(() => dead.helpers.length === 1);
  dead.helpers[0].die();
  assert.deepEqual(await p, [502, 'INPUT_FAILED']);
  assert.equal(dead.helpers[0].requests.length, 0);

  const slow = fakeHelperFactory({ autoReady: false });
  const inj2 = win(slow.spawn, { readyTimeoutMs: 30 });
  assert.deepEqual(await code(inj2.press('F19')), [502, 'INPUT_FAILED']);
  assert.ok(slow.helpers[0].child.killed);
  const q = code(inj2.press('F19'));
  await until(() => slow.helpers.length === 2);
  slow.helpers[1].say({ ready: true });
  await until(() => slow.helpers[1].requests.length === 1);
  slow.helpers[1].say({ id: lastReq(slow.helpers[1]).id, ok: true });
  assert.equal(await q, null);
  inj2.close();
});

test('K7b spawn 자체가 실패해도 INPUT_FAILED', async () => {
  const inj = win(() => { throw new Error('spawn powershell.exe ENOENT'); });
  assert.deepEqual(await code(inj.press('F19')), [502, 'INPUT_FAILED']);
});

test('K8 에이전트 대기열 통합: 도우미에는 한 번에 하나만 가고 시간 초과 뒤에도 막히지 않는다', async () => {
  const { spawn, helpers } = fakeHelperFactory();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sds-k8-'));
  fs.writeFileSync(path.join(root, 'mapping.json'), JSON.stringify([{ key: 'F19', name: 'a' }, { key: 'F18', name: 'b' }, { key: 'F17', name: 'c' }]));
  fs.mkdirSync(path.join(root, 'public'));
  const agent = createAgent({
    publicDir: path.join(root, 'public'), dataDir: path.join(root, 'data'), mappingPath: path.join(root, 'mapping.json'),
    platform: 'win32', dawProcess: 'Studio One', spawn, log: silent,
  });
  // HTTP 없이 같은 대기열 경로를 확인하려고 주입기를 직접 쓰되, 서버의 실제 조립(createAgent)이 시작되는지도 함께 본다.
  assert.equal(typeof agent.server.close, 'function');
  agent.server.emit('close');
  fs.rmSync(root, { recursive: true, force: true });

  const { createQueue } = require('../app/agent/execution');
  const q = createQueue({ maxWaiting: 20 });
  const inj = win(spawn, { execTimeoutMs: 40 });
  const run = (k) => q.enqueue(() => inj.press(k));
  const results = [code(run('F19')), code(run('F18')), code(run('F17'))];
  await until(() => helpers.length === 1 && helpers[0].requests.length === 1);
  const h = helpers[0];
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(h.requests.length, 1, '앞 요청이 끝나기 전에는 다음이 가지 않는다');
  assert.deepEqual(await results[0], [504, 'EXECUTION_TIMEOUT']);
  await until(() => helpers.at(-1).requests.length === 1 && helpers.at(-1) !== h);
  const h2 = helpers.at(-1);
  h2.say({ id: lastReq(h2).id, ok: true });
  await until(() => h2.requests.length === 2);
  h2.say({ id: lastReq(h2).id, ok: true });
  assert.deepEqual(await Promise.all(results.slice(1)), [null, null]);
  inj.close();
});

test('K9 Mac 스크립트: 앞 창 확인이 key code보다 앞이고 osascript 오류가 분류된다', async () => {
  const lines = keyScript('Command+Control+F19', 'com.fender.studioapp');
  assert.equal(lines.length, 8);
  const idx = (s) => lines.findIndex((l) => l.includes(s));
  assert.ok(idx('bundleIdentifier: id') < idx('.activate()') && idx('.activate()') < idx('frontmost: true') && idx('frontmost: true') < idx('keyCode'));
  assert.equal(lines.at(-1), 'se.keyCode(80, { using: ["command down","control down"] });');
  assert.ok(lines.filter((l) => l.includes('TARGET_NOT_FOREGROUND')).length === 2);
  assert.equal(keyScript('F19', 'com.fender.studioapp').at(-1), 'se.keyCode(80);');

  const mac = (err, stderr) => {
    const calls = [];
    const inj = createInjector({
      platform: 'darwin', dawBundleId: 'com.fender.studioapp', log: silent,
      execFile: (c, a, o, cb) => { calls.push({ c, a, o }); cb(err, '', stderr); },
    });
    return { inj, calls };
  };
  const cases = [
    [null, '', null],
    [Object.assign(new Error('x'), { code: 1 }), 'execution error: TARGET_NOT_FOREGROUND (1001)', [502, 'TARGET_NOT_FOREGROUND']],
    [Object.assign(new Error('x'), { code: 1 }), 'osascript is not allowed to send keystrokes. (1002)', [502, 'INPUT_FAILED']],
    [Object.assign(new Error('x'), { code: 1 }), 'osascript: can\'t open default scripting component.', [502, 'INPUT_FAILED']],
    [Object.assign(new Error('x'), { killed: true, signal: 'SIGTERM' }), '', [504, 'EXECUTION_TIMEOUT']],
    [Object.assign(new Error('x'), { code: 1 }), 'something else', [502, 'INPUT_FAILED']],
  ];
  for (const [err, stderr, expected] of cases) {
    const { inj, calls } = mac(err, stderr);
    assert.deepEqual(await code(inj.press('F19')), expected, stderr);
    assert.equal(calls[0].c, 'osascript');
    assert.deepEqual(calls[0].a.slice(0, 2), ['-l', 'JavaScript']);
    assert.deepEqual(calls[0].o, { timeout: 5000 });
  }
  const { inj } = mac(null, '');
  assert.deepEqual(await code(inj.press('Ctrl+F19')), [409, 'COMMAND_UNAVAILABLE']); // Windows 이름은 Mac에서 쓸 수 없다
});

test('K10 DAW_BUNDLE_ID·DAW_PROCESS 형식 검사', () => {
  const ok = (o) => createInjector({ platform: 'darwin', execFile() {}, log: silent, ...o });
  for (const bad of ['a"b.c', 'com.fender studio', 'com.a;b', 'com.a\nb', 'com..a', 'nodots', '', 'com.' + 'a'.repeat(125), 5]) {
    assert.throws(() => ok({ dawBundleId: bad }), /DAW_BUNDLE_ID/, String(bad));
  }
  assert.doesNotThrow(() => ok({ dawBundleId: 'com.fender.studioapp' }));
  for (const bad of ['a"b', 'x;y', 'a\nb', 'a/b', 'a'.repeat(65), '.exe']) {
    assert.throws(() => ok({ dawProcess: bad }), /DAW_PROCESS/, JSON.stringify(bad));
  }
  assert.doesNotThrow(() => ok({ dawProcess: 'FL64.exe' }));
  assert.throws(() => createAgent({ dawBundleId: 'bad id', log: silent }), /DAW_BUNDLE_ID/);
  assert.equal(keyScript('F19', 'a"b.c'), null);
});

test('K10b Windows에서 DAW_PROCESS가 없으면 도우미를 시작하지 않고 409', async () => {
  const { spawn, helpers } = fakeHelperFactory();
  const inj = createInjector({ platform: 'win32', spawn, log: silent });
  assert.deepEqual(await code(inj.press('F19')), [409, 'COMMAND_UNAVAILABLE']);
  assert.equal(helpers.length, 0);
  assert.throws(() => inj.check('F19'));
});

test('K11 close는 도우미를 정리하고 없을 때도 예외가 없다', async () => {
  const { spawn, helpers } = fakeHelperFactory();
  const inj = win(spawn);
  inj.close();
  const p = inj.press('F19');
  await until(() => helpers[0] && helpers[0].requests.length === 1);
  helpers[0].say({ id: lastReq(helpers[0]).id, ok: true });
  await p;
  inj.close();
  await until(() => helpers[0].stdinEnded);
  inj.close();
});
