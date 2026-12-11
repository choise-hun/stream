'use strict';
// V1-C2a 어댑터 경계와 Studio One 어댑터 시험(명세 §10 A1·A3~A6·A13). 가짜 주입기·임시 폴더만 쓴다.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const { createRegistry, createQueue } = require('../app/agent/execution');
const { createAdapters } = require('../app/agent/adapters');
const { createProfileStore } = require('../app/agent/profiles');
const { createPress } = require('../app/agent/press');

const AGENT = path.join(__dirname, '../app/agent');
const PRESETS = path.join(__dirname, '../app/presets');
const quiet = { log() {}, error() {} };
const UUID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MAPPING = [
  { key: 'Command+Control+F19', name: '녹음', cid: 'rec', vendor: 'V', format: 'F' },
  { key: 'Command+Control+F18', name: '재생', cid: 'play' },
];

// state.bindings: 키 파일 내용(null이면 읽을 수 없는 파일), state.mapping: mapping.json 내용
function setup(t, { platform = 'darwin', mapping = MAPPING, bindings = {} } = {}) {
  const state = { bindings, mapping };
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sds-adapters-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 }));
  const pressed = [];
  const adapters = createAdapters({
    studioOne: {
      registry: createRegistry({ loadMapping: () => state.mapping }),
      loadBindings: () => state.bindings,
      injector: { check() {}, async press(combo) { pressed.push(combo); } },
      keyQueue: createQueue({ maxWaiting: 20 }),
      platform,
      dryRun: false,
      log: quiet,
    },
  });
  const store = createProfileStore({ dataDir, presetsDir: PRESETS, adapters, log: quiet });
  let clock = 1e6;
  const press = createPress({ store, adapters, now: () => clock });
  const nextRequest = (() => { let n = 0; return () => UUID(++n); })();
  const tap = (profileId, buttonId, revision, extra = {}) => press({ deviceId: 'dev', profileId, device: 'phone', buttonId, revision, requestId: nextRequest(), ...extra });
  return { state, dataDir, pressed, adapters, store, press, tap, tick: (ms) => { clock += ms; } };
}

const layoutWith = (slots) => ({ cols: 4, rows: 6, pages: [{ id: 'p1', name: '메인', slots }], folders: [] });
const button = (id, action) => ({ id, label: '', action });
const command = (cid) => ({ type: 'command', cid, repoId: null });
const available = (adapters, id = 'studio-one') => Object.fromEntries(adapters.get(id).commands().map((c) => [c.cid, c.available]));

// ---------- A1 (H-ARCH-08) ----------

test('A1 배치는 cid로 저장돼 키 파일을 바꿔도 배치 파일은 그대로이고 다음 누름부터 새 키가 나간다', async (t) => {
  const s = setup(t, { bindings: { rec: { mac: 'Command+Control+F19' } } });
  const id = s.store.list()[0].id;
  const rev = s.store.saveLayout(id, 'phone', 1, layoutWith([button('a', command('rec'))]));
  const file = path.join(s.dataDir, 'profiles', `${id}.json`);
  const saved = fs.readFileSync(file, 'utf8');
  assert.ok(!saved.includes('F19'), '배치 파일에 키 문자열이 없다');
  assert.equal((await s.tap(id, 'a', rev)).status, 200);
  s.state.bindings = { rec: { mac: 'Control+Shift+F13' } };
  assert.equal((await s.tap(id, 'a', rev)).status, 200);
  assert.deepEqual(s.pressed, ['Command+Control+F19', 'Control+Shift+F13']);
  assert.equal(fs.readFileSync(file, 'utf8'), saved, '키를 바꿔도 배치 파일은 바뀌지 않는다');
});

// ---------- A3 (H-ARCH-09) ----------

test('A3 어댑터 파일은 서로와 실행 도구를 가져오지 않는다', () => {
  const requires = (file) => [...fs.readFileSync(path.join(AGENT, 'adapters', file), 'utf8').matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]);
  const present = fs.readdirSync(path.join(AGENT, 'adapters')).filter((f) => f.endsWith('.js'));
  const forbid = {
    'studio-one.js': [/child_process/, /git-runner/, /vscode/, /fl-studio/],
    'vscode.js': [/key-injector/, /studio-one/, /fl-studio/],
  };
  const violations = [];
  for (const [file, patterns] of Object.entries(forbid)) {
    if (!present.includes(file)) continue; // vscode.js는 C2b부터 있다
    for (const r of requires(file)) if (patterns.some((p) => p.test(r))) violations.push(`${file} -> ${r}`);
  }
  assert.ok(present.includes('studio-one.js'));
  assert.deepEqual(violations, []);
});

// ---------- A4 (H-ARCH-09) ----------

test('A4 다른 프로그램의 cid는 저장도 실행도 ADAPTER_MISMATCH이고 키 입력은 0회다', async (t) => {
  const s = setup(t);
  const studio = s.store.list()[0].id;
  const vs = s.store.import({
    format: 'streamdeckstyle.profile', version: 1, sourceProfileId: null,
    profile: { name: 'VS', adapter: 'vscode', layouts: { phone: layoutWith([]), tablet: layoutWith([]), desktop: layoutWith([]) } },
  }).id;
  const save = (id, cid) => { try { s.store.saveLayout(id, 'phone', 1, layoutWith([button('a', command(cid))])); } catch (e) { return e.code; } return null; };
  assert.equal(save(studio, 'vscode.sync-remote'), 'ADAPTER_MISMATCH');
  assert.equal(save(vs, 'rec'), 'ADAPTER_MISMATCH');
  assert.equal(save(vs, 'vscode.sync-remote'), null, '자기 프로그램의 명령은 저장된다');

  // 파일을 직접 고쳐 어긋난 배치를 만들어도 누를 때 다시 막는다
  const file = path.join(s.dataDir, 'profiles', `${studio}.json`);
  const p = JSON.parse(fs.readFileSync(file, 'utf8'));
  p.layouts.phone.pages[0].slots = [button('x', command('vscode.save-config'))];
  fs.writeFileSync(file, JSON.stringify(p));
  const r = await s.tap(studio, 'x', 1);
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'ADAPTER_MISMATCH');
  const vsFile = path.join(s.dataDir, 'profiles', `${vs}.json`);
  const q = JSON.parse(fs.readFileSync(vsFile, 'utf8'));
  q.layouts.phone.pages[0].slots = [button('y', command('rec'))];
  fs.writeFileSync(vsFile, JSON.stringify(q));
  assert.equal((await s.tap(vs, 'y', 2)).body.code, 'ADAPTER_MISMATCH'); // 위 저장으로 revision 2
  assert.deepEqual(s.pressed, []);
});

// ---------- A5 ----------

test('A5 fl-studio 프로파일의 명령은 누르면 COMMAND_UNAVAILABLE이고 키 입력은 0회다', async (t) => {
  const s = setup(t);
  const l = layoutWith([button('a', command('fl.unknown'))]);
  const id = s.store.import({ format: 'streamdeckstyle.profile', version: 1, sourceProfileId: null, profile: { name: 'FL', adapter: 'fl-studio', layouts: { phone: l, tablet: l, desktop: l } } }).id;
  const r = await s.tap(id, 'b1', 1); // 가져오면 버튼 ID가 새로 매겨진다
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'COMMAND_UNAVAILABLE');
  assert.deepEqual(s.adapters.get('fl-studio').commands(), []);
  await assert.rejects(s.adapters.get('fl-studio').execute('x', {}), { code: 'COMMAND_UNAVAILABLE' });
  assert.deepEqual(s.pressed, []);
});

// ---------- A6 키 파일 ----------

test('A6 키 목록: mac은 키 파일 → mapping.json, win은 키 파일만, 형식 오류는 그 OS만 막는다', (t) => {
  const bindings = { rec: { win: 'Ctrl+Alt+F19' }, play: { mac: '잘못된', win: 'Ctrl+Shift+F12' } };
  const mac = setup(t, { platform: 'darwin', bindings });
  assert.deepEqual(available(mac.adapters), { rec: true, play: false }, 'play의 mac 항목이 틀렸다');
  const win = setup(t, { platform: 'win32', bindings });
  assert.deepEqual(available(win.adapters), { rec: true, play: true });
  const winOnlyMapping = setup(t, { platform: 'win32', bindings: {} });
  assert.deepEqual(available(winOnlyMapping.adapters), { rec: false, play: false }, 'Windows 키는 자동 변환하지 않는다');
  const unsupported = setup(t, { platform: 'linux', bindings });
  assert.deepEqual(available(unsupported.adapters), { rec: false, play: false });
});

test('A6 키 파일을 읽을 수 없으면 mac은 mapping.json 키만 쓰고 win은 모두 막힌다', (t) => {
  assert.deepEqual(available(setup(t, { platform: 'darwin', bindings: null }).adapters), { rec: true, play: true });
  assert.deepEqual(available(setup(t, { platform: 'win32', bindings: null }).adapters), { rec: false, play: false });
});

test('A6 같은 OS에서 같은 조합이 두 cid에 있으면 둘 다 막고 다른 OS와 다른 cid는 영향 없다', async (t) => {
  const mapping = [...MAPPING, { key: 'Command+Control+F17', name: '다른', cid: 'other' }];
  const bindings = { rec: { win: 'Ctrl+Alt+F19' }, play: { win: 'Alt+Ctrl+F19' }, other: { win: 'Ctrl+F1' } };
  assert.deepEqual(available(setup(t, { platform: 'win32', mapping, bindings }).adapters), { rec: false, play: false, other: true }, '수식 순서가 달라도 같은 조합');
  assert.deepEqual(available(setup(t, { platform: 'darwin', mapping, bindings }).adapters), { rec: true, play: true, other: true });
  const s = setup(t, { platform: 'win32', mapping, bindings });
  await assert.rejects(s.adapters.get('studio-one').execute('rec', {}), { code: 'COMMAND_UNAVAILABLE' });
  assert.deepEqual(s.pressed, []);
});

test('A6 cid가 중복이면 목록에 한 번만 나오고 available: false이며 실행은 COMMAND_UNAVAILABLE이다', async (t) => {
  const s = setup(t, { mapping: [...MAPPING, { key: 'Command+F1', name: '복제', cid: 'rec' }] });
  const list = s.adapters.get('studio-one').commands();
  assert.equal(list.filter((c) => c.cid === 'rec').length, 1);
  assert.equal(list.find((c) => c.cid === 'rec').available, false);
  assert.equal(list.find((c) => c.cid === 'play').available, true);
  await assert.rejects(s.adapters.get('studio-one').execute('rec', {}), { code: 'COMMAND_UNAVAILABLE' });
});

test('A6 중복 CID의 키도 다른 CID와 충돌하면 실행을 막는다', async (t) => {
  const mapping = [
    { cid: 'a', key: 'F1' }, { cid: 'a', key: 'F2' }, { cid: 'a', key: 'F2' },
    { cid: 'b', key: 'F1' }, { cid: 'c', key: 'F2' }, { cid: 'd', key: 'F3' },
  ];
  const mac = setup(t, { platform: 'darwin', mapping });
  assert.deepEqual(available(mac.adapters), { a: false, b: false, c: false, d: true });
  for (const cid of ['a', 'b', 'c']) {
    await assert.rejects(mac.adapters.get('studio-one').execute(cid, {}), { code: 'COMMAND_UNAVAILABLE' });
  }
  assert.deepEqual(mac.pressed, []);

  const override = setup(t, { platform: 'darwin', mapping, bindings: { a: { mac: 'F3' } } });
  assert.deepEqual(available(override.adapters), { a: false, b: true, c: true, d: false });
  const win = setup(t, { platform: 'win32', mapping, bindings: { a: { win: 'F3' }, d: { win: 'F3' }, b: { win: 'F4' } } });
  assert.deepEqual(available(win.adapters), { a: false, b: true, c: false, d: false });
  await assert.rejects(win.adapters.get('studio-one').execute('d', {}), { code: 'COMMAND_UNAVAILABLE' });
  assert.deepEqual(win.pressed, []);
});

test('명령 목록은 표시용 필드만 담고 키 정보를 내보내지 않는다', (t) => {
  const s = setup(t, { mapping: [{ key: 'Command+F1', cid: 'x' }, { key: 'Command+F2', cid: 'y', name: '이름', vendor: 3 }] });
  const [x, y] = s.adapters.get('studio-one').commands();
  assert.deepEqual(x, { cid: 'x', adapter: 'studio-one', name: 'x', vendor: '', format: '', available: true, needsConfirm: false, needsRepo: false });
  assert.equal(y.name, '이름');
  assert.equal(y.vendor, '');
  assert.ok(!JSON.stringify([x, y]).includes('Command'));
});

// ---------- A13 ----------

test('A13 같은 기기의 같은 requestId는 실행하지 않고 첫 결과를 주며 60초 뒤에는 새로 실행한다', async (t) => {
  const s = setup(t);
  const id = s.store.list()[0].id;
  const rev = s.store.saveLayout(id, 'phone', 1, layoutWith([button('a', command('rec'))]));
  const req = { deviceId: 'dev', profileId: id, device: 'phone', buttonId: 'a', revision: rev, requestId: UUID(99) };
  const [first, second] = await Promise.all([s.press(req), s.press(req)]); // 첫 실행이 끝나기 전의 재전송
  assert.deepEqual(first, second);
  const third = await s.press(req); // 끝난 뒤의 재전송
  assert.deepEqual(third, first);
  assert.equal(s.pressed.length, 1);
  assert.equal((await s.press({ ...req, deviceId: 'other' })).status, 200, '다른 기기는 따로 센다');
  assert.equal(s.pressed.length, 2);
  s.tick(60000);
  await s.press(req);
  assert.equal(s.pressed.length, 3);
});

test('실패한 첫 결과도 같은 requestId로는 그대로 다시 준다(실행 0회)', async (t) => {
  const s = setup(t);
  const id = s.store.list()[0].id;
  const rev = s.store.saveLayout(id, 'phone', 1, layoutWith([button('a', command('nobody'))]));
  const req = { deviceId: 'dev', profileId: id, device: 'phone', buttonId: 'a', revision: rev, requestId: UUID(5) };
  const a = await s.press(req);
  assert.equal(a.status, 409);
  assert.deepEqual(await s.press(req), a);
});
