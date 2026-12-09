'use strict';
// V1-C2b PC 쪽 동작 시험(명세 §10 V10~V13): 묶음·스위치·무작위·웹사이트. 가짜 주입기·가짜 브라우저 열기·임시 폴더만 쓴다.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const { createRegistry, createQueue } = require('../app/agent/execution');
const { createAdapters } = require('../app/agent/adapters');
const { createProfileStore } = require('../app/agent/profiles');
const { createPress, createUrlOpener } = require('../app/agent/press');
const { createInjector } = require('../app/agent/key-injector');
const { ApiError } = require('../app/agent/http-guard');

const PRESETS = path.join(__dirname, '../app/presets');
const quiet = { log() {}, error() {} };
const UUID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MAPPING = [
  { key: 'Command+Control+F19', name: '녹음', cid: 'rec' },
  { key: 'Command+Control+F18', name: '재생', cid: 'play' },
  { key: 'Command+Control+F17', name: '정지', cid: 'stop' },
];

// order: 실행 순서 기록. failOn: 이 키 조합을 누르면 실패. 지연(sleep)은 즉시 끝나고 기록만 한다.
function setup(t, { random = () => 0, platform = 'darwin', loadBindings = () => ({}), injector } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sds-press-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 }));
  const order = [];
  const state = { failOn: new Set(), opened: [], openFail: null, gate: null, onPress: null };
  const keyQueue = createQueue({ maxWaiting: 20 });
  const adapters = createAdapters({
    studioOne: {
      registry: createRegistry({ loadMapping: () => MAPPING }),
      loadBindings,
      injector: injector || {
        check() {},
        async press(combo) {
          if (state.onPress) await state.onPress(combo);
          if (state.failOn.has(combo)) throw new ApiError(502, 'INPUT_FAILED', '키를 보내지 못했어요');
          order.push(combo);
        },
      },
      keyQueue, platform, dryRun: false, log: quiet,
    },
  });
  const store = createProfileStore({ dataDir, presetsDir: PRESETS, adapters, log: quiet });
  const press = createPress({
    store, adapters, keyQueue,
    openUrl: async (url) => {
      if (state.openFail) throw state.openFail;
      state.opened.push(url);
      order.push(`open:${url}`);
    },
    sleep: async (ms) => { order.push(`sleep:${ms}`); if (state.gate) await state.gate; },
    random,
  });
  const profileId = store.list()[0].id;
  let n = 0;
  const save = (slots, rev = 1) => store.saveLayout(profileId, 'phone', rev, { cols: 4, rows: 6, pages: [{ id: 'p1', name: '메인', slots }], folders: [] });
  const tap = (buttonId, revision, extra = {}) => press({ deviceId: 'dev', profileId, device: 'phone', buttonId, revision, requestId: UUID(++n), ...extra });
  return { store, adapters, order, state, save, tap, profileId };
}

const cmd = (cid) => ({ type: 'command', cid, repoId: null });
const btn = (id, action) => ({ id, label: '', action });
const KEY = { rec: 'Command+Control+F19', play: 'Command+Control+F18', stop: 'Command+Control+F17' };

// ---------- V10 묶음 ----------

test('V10 묶음 3단계 중 2단계가 실패하면 STEP_FAILED·failedStep 2이고 3단계는 실행되지 않는다', async (t) => {
  const s = setup(t);
  const rev = s.save([btn('m', { type: 'multi', steps: [cmd('rec'), cmd('play'), { type: 'website', url: 'https://example.com/' }] })]);
  s.state.failOn.add(KEY.play);
  const r = await s.tap('m', rev);
  assert.equal(r.status, 502);
  assert.equal(r.body.code, 'STEP_FAILED');
  assert.equal(r.body.failedStep, 2);
  assert.match(r.body.error, /2단계/);
  assert.deepEqual(s.order, [KEY.rec], '1단계는 실행되고 되돌리지 않으며 3단계는 실행되지 않는다');
  assert.deepEqual(s.state.opened, []);
});

test('V10 묶음 도중 연결이 끊기면 남은 단계를 실행하지 않는다', async (t) => {
  const s = setup(t);
  const rev = s.save([btn('m', { type: 'multi', steps: [cmd('rec'), { type: 'delay', ms: 5 }, cmd('play'), cmd('stop')] })]);
  const ctl = new AbortController();
  s.state.onPress = () => ctl.abort(); // 첫 키를 보내는 사이 연결이 끊긴다
  const e = await s.tap('m', rev, { signal: ctl.signal }).then(() => null, (err) => err);
  assert.equal(e.name, 'AbortError');
  assert.deepEqual(s.order, [KEY.rec], '남은 단계 0회');
});

test('묶음 단계 중 하나라도 이 PC에서 쓸 수 없으면 아무것도 실행하지 않고 COMMAND_UNAVAILABLE이다(C2-D11)', async (t) => {
  const s = setup(t);
  const rev = s.save([
    btn('m', { type: 'multi', steps: [cmd('rec'), cmd('ghost')] }),
    btn('r', { type: 'random', choices: [cmd('rec'), cmd('ghost')] }),
    btn('w', { type: 'multiSwitch', first: [cmd('rec')], second: [cmd('ghost')] }),
  ]);
  for (const id of ['m', 'r', 'w']) {
    const r = await s.tap(id, rev);
    assert.equal(r.body.code, 'COMMAND_UNAVAILABLE', id);
  }
  assert.deepEqual(s.order, []);
});

test('묶음은 지연을 거쳐 차례로 실행하고 200 state null이다', async (t) => {
  const s = setup(t);
  const rev = s.save([btn('m', { type: 'multi', steps: [cmd('rec'), { type: 'delay', ms: 300 }, { type: 'website', url: 'https://example.com/a?b=1' }, cmd('stop')] })]);
  const r = await s.tap('m', rev);
  assert.deepEqual([r.status, r.body], [200, { ok: true, state: null }]);
  assert.deepEqual(s.order, [KEY.rec, 'sleep:300', 'open:https://example.com/a?b=1', KEY.stop]);
});

test('Windows 묶음은 DAW_PROCESS가 없으면 앞 단계의 웹사이트도 열지 않는다', async (t) => {
  const s = setup(t, {
    platform: 'win32',
    loadBindings: () => ({ rec: { win: 'Ctrl+F19' } }),
    injector: createInjector({ platform: 'win32' }),
  });
  assert.equal(s.adapters.get('studio-one').commands().find((c) => c.cid === 'rec').available, true);
  const rev = s.save([btn('m', { type: 'multi', steps: [{ type: 'website', url: 'https://example.com/' }, cmd('rec')] })]);
  const result = await s.tap('m', rev);
  assert.equal(result.status, 409);
  assert.equal(result.body.code, 'COMMAND_UNAVAILABLE');
  assert.match(result.body.error, /DAW_PROCESS/);
  assert.deepEqual(s.order, []);
});

// ---------- V11 직렬화 ----------

test('V11 묶음이 실행 중일 때 다른 키를 누르면 묶음이 끝난 뒤에 실행된다', async (t) => {
  const s = setup(t);
  const rev = s.save([btn('m', { type: 'multi', steps: [cmd('rec'), { type: 'delay', ms: 100 }, cmd('play')] }), btn('k', cmd('stop'))]);
  let release;
  s.state.gate = new Promise((r) => { release = r; });
  const bundle = s.tap('m', rev);
  while (!s.order.includes('sleep:100')) await new Promise((r) => setTimeout(r, 2)); // 묶음이 지연 단계에서 기다리는 중
  const single = s.tap('k', rev);
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(s.order, [KEY.rec, 'sleep:100'], '끼어들지 않는다');
  release();
  await Promise.all([bundle, single]);
  assert.deepEqual(s.order, [KEY.rec, 'sleep:100', KEY.play, KEY.stop]);
});

// ---------- V12 스위치 ----------

test('V12 다중 동작 스위치: 성공할 때만 다음 쪽으로 넘어가고 동작을 바꾸면 처음부터 시작한다', async (t) => {
  const s = setup(t);
  const action = { type: 'multiSwitch', first: [cmd('rec')], second: [cmd('play')] };
  let rev = s.save([btn('s', action)]);
  assert.equal((await s.tap('s', rev)).body.state, 1); // 첫 번째 실행 → 다음은 두 번째
  s.state.failOn.add(KEY.play);
  const failed = await s.tap('s', rev);
  assert.equal(failed.body.code, 'STEP_FAILED');
  s.state.failOn.clear();
  assert.equal((await s.tap('s', rev)).body.state, 0, '실패해도 넘어가지 않아 두 번째가 다시 실행되고, 성공하면 처음으로 돌아간다');
  assert.deepEqual(s.order, [KEY.rec, KEY.play]);

  assert.equal((await s.tap('s', rev)).body.state, 1);
  rev = s.save([btn('s', { ...action, first: [cmd('stop')] })], rev); // 동작을 바꾸면
  s.order.length = 0;
  assert.equal((await s.tap('s', rev)).body.state, 1);
  assert.deepEqual(s.order, [KEY.stop], '처음(첫 번째)부터 다시 시작한다');
});

test('V12 단축키 전환: 두 명령을 번갈아 보내고 실패하면 넘어가지 않는다', async (t) => {
  const s = setup(t);
  const rev = s.save([btn('h', { type: 'hotkeySwitch', firstCid: 'rec', secondCid: 'play' })]);
  assert.equal((await s.tap('h', rev)).body.state, 1);
  assert.equal((await s.tap('h', rev)).body.state, 0);
  assert.equal((await s.tap('h', rev)).body.state, 1);
  s.state.failOn.add(KEY.play);
  assert.equal((await s.tap('h', rev)).body.code, 'STEP_FAILED');
  s.state.failOn.clear();
  assert.equal((await s.tap('h', rev)).body.state, 0);
  assert.deepEqual(s.order, [KEY.rec, KEY.play, KEY.rec, KEY.play]);
});

test('스위치 상태는 기기 종류별로 따로 있다', async (t) => {
  const s = setup(t);
  const action = { type: 'multiSwitch', first: [cmd('rec')], second: [cmd('play')] };
  const layout = (slots) => ({ cols: 4, rows: 6, pages: [{ id: 'p1', name: '메인', slots }], folders: [] });
  const revPhone = s.store.saveLayout(s.profileId, 'phone', 1, layout([btn('s', action)]));
  const revTablet = s.store.saveLayout(s.profileId, 'tablet', 1, layout([btn('s', action)]));
  const press = (device, revision, n) => s.tap('s', revision, { device, requestId: UUID(900 + n) });
  assert.equal((await press('phone', revPhone, 1)).body.state, 1);
  assert.equal((await press('tablet', revTablet, 2)).body.state, 1, '태블릿은 처음부터');
});

// ---------- 무작위 ----------

test('무작위는 같은 확률로 하나만 고르고, 실패해도 다른 것을 대신 실행하지 않는다', async (t) => {
  let pick = 0;
  const s = setup(t, { random: () => pick });
  const rev = s.save([btn('r', { type: 'random', choices: [cmd('rec'), cmd('play'), { type: 'website', url: 'https://example.com/' }] })]);
  assert.equal((await s.tap('r', rev)).status, 200);
  pick = 0.5;
  await s.tap('r', rev);
  pick = 0.999;
  await s.tap('r', rev);
  assert.deepEqual(s.order, [KEY.rec, KEY.play, 'open:https://example.com/']);
  pick = 0.4;
  s.state.failOn.add(KEY.play);
  const failed = await s.tap('r', rev);
  assert.equal(failed.body.code, 'INPUT_FAILED');
  assert.equal(s.order.length, 3, '다른 후보를 대신 실행하지 않는다');
});

// ---------- V13 웹사이트 ----------

test('V13 웹사이트: javascript:·사용자 정보·2049자 주소는 저장 단계에서 INVALID_ACTION이고 열기는 0회다', async (t) => {
  const s = setup(t);
  const long = `https://example.com/${'a'.repeat(2049 - 'https://example.com/'.length)}`;
  assert.equal(long.length, 2049);
  for (const url of ['javascript:alert(1)', 'https://user:pw@example.com/', 'file:///etc/passwd', long, 'not a url']) {
    const e = (() => { try { s.save([btn('w', { type: 'website', url })]); } catch (err) { return err; } })();
    assert.equal(e && e.code, 'INVALID_ACTION', url.slice(0, 30));
  }
  assert.deepEqual(s.state.opened, []);
  const rev = s.save([btn('w', { type: 'website', url: 'https://example.com' })]);
  const r = await s.tap('w', rev);
  assert.deepEqual([r.status, r.body], [200, { ok: true, state: null }]);
  assert.deepEqual(s.state.opened, ['https://example.com/'], '저장 값은 URL.href다');
});

test('브라우저 열기가 실패하면 그 오류가 그대로 나가고(웹사이트 단독) 묶음 안에서는 STEP_FAILED다', async (t) => {
  const s = setup(t);
  const rev = s.save([btn('w', { type: 'website', url: 'https://example.com/' }), btn('m', { type: 'multi', steps: [{ type: 'website', url: 'https://example.com/' }, cmd('rec')] })]);
  s.state.openFail = new ApiError(504, 'EXECUTION_TIMEOUT', '브라우저 열기가 5초를 넘었어요');
  assert.equal((await s.tap('w', rev)).status, 504);
  const r = await s.tap('m', rev);
  assert.deepEqual([r.status, r.body.code, r.body.failedStep], [502, 'STEP_FAILED', 1]);
  assert.deepEqual(s.order, []);
});

test('기본 브라우저 열기는 셸 없이 인자 배열로 부르고 5초 제한을 둔다', async () => {
  const calls = [];
  const exec = (file, args, options, cb) => { calls.push({ file, args, options }); cb(null); };
  for (const [platform, file, head] of [['darwin', '/usr/bin/open', []], ['win32', 'rundll32.exe', ['url.dll,FileProtocolHandler']], ['linux', 'xdg-open', []]]) {
    calls.length = 0;
    await createUrlOpener({ execFile: exec, platform })('https://example.com/?a=1&b=2');
    assert.deepEqual(calls[0].args, [...head, 'https://example.com/?a=1&b=2']);
    assert.equal(calls[0].file, file);
    assert.equal(calls[0].options.timeout, 5000);
    assert.equal(calls[0].options.shell, undefined);
  }
  const hung = createUrlOpener({ execFile: (f, a, o, cb) => cb(Object.assign(new Error('x'), { killed: true, signal: 'SIGTERM' })), platform: 'darwin' });
  assert.equal((await hung('https://example.com/').catch((e) => e)).code, 'EXECUTION_TIMEOUT');
  const broken = createUrlOpener({ execFile: (f, a, o, cb) => cb(new Error('no such file')), platform: 'darwin' });
  assert.equal((await broken('https://example.com/').catch((e) => e)).code, 'INPUT_FAILED');
});
