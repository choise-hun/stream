'use strict';
// V1-C2a 프로파일 모델 단위 시험(명세 §10 A2·A7~A10·A15). 임시 폴더만 쓰고 실제 DAW·키 입력은 없다.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const { createRegistry, createQueue } = require('../app/agent/execution');
const { createAdapters } = require('../app/agent/adapters');
const { createProfileStore, validateLayout } = require('../app/agent/profiles');

const PRESETS = path.join(__dirname, '../app/presets');
const quiet = { log() {}, error() {} };
const MAPPING = [{ key: 'F19', name: 'Test', cid: 'test' }, { key: 'F18', name: 'Other', cid: 'other' }];

function makeAdapters(mapping = MAPPING) {
  return createAdapters({
    studioOne: {
      registry: createRegistry({ loadMapping: () => mapping }),
      loadBindings: () => ({}),
      injector: { check() {}, async press() {} },
      keyQueue: createQueue({ maxWaiting: 20 }),
      platform: 'darwin',
      dryRun: false,
      log: quiet,
    },
  });
}

function makeStore(t, opts = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sds-profiles-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 }));
  const store = createProfileStore({ dataDir, presetsDir: PRESETS, adapters: makeAdapters(opts.mapping), log: quiet, fs: opts.fs });
  return { store, dataDir };
}

const ctx = (adapter = 'studio-one') => ({ adapter, ownerOf: makeAdapters().snapshot() });
const btn = (id, action) => ({ id, label: '', action });
const lay = (slots = [], extra = {}) => ({ cols: 4, rows: 6, pages: [{ id: 'p1', name: '메인', slots }], folders: [], ...extra });
const cmd = (cid = 'test') => ({ type: 'command', cid, repoId: null });
const codeOf = (fn) => { try { fn(); } catch (e) { return e.code; } return null; };

// ---------- A9 ----------

test('A9 validateLayout: 형식·범위 위반은 INVALID_REQUEST, 동작 위반은 INVALID_ACTION, 경계값은 통과', () => {
  const ok = (l, adapter) => validateLayout(l, ctx(adapter));
  const bad = (l, adapter) => codeOf(() => ok(l, adapter));
  const name = (n) => lay([], { pages: [{ id: 'p1', name: n, slots: [] }] });
  assert.equal(bad(name('가'.repeat(40))), null);
  assert.equal(bad(name('가'.repeat(41))), 'INVALID_REQUEST');
  assert.equal(bad(name('   ')), 'INVALID_REQUEST');
  assert.equal(ok(name('  메인  ')).pages[0].name, '메인');
  assert.equal(bad(lay([], { cols: 1 })), 'INVALID_REQUEST');
  assert.equal(bad(lay([], { rows: 11 })), 'INVALID_REQUEST');
  assert.equal(bad(lay([], { pages: [] })), 'INVALID_REQUEST');
  assert.equal(bad(lay([btn('a', cmd()), btn('a', cmd())])), 'INVALID_REQUEST', '버튼 ID 중복');
  assert.equal(bad(lay([btn('a b', cmd())])), 'INVALID_REQUEST', 'ID 문자');
  assert.equal(bad(lay([btn('a', { type: 'nope' })])), 'INVALID_ACTION');
  assert.equal(bad(lay([btn('a', { type: 'page', pageId: 'zzz' })])), 'INVALID_ACTION', '없는 페이지');
  assert.equal(bad(lay([btn('a', { type: 'folder', folderId: 'zzz' })])), 'INVALID_ACTION', '없는 폴더');
  assert.equal(bad(lay([btn('a', { type: 'page', pageId: 'p1' })])), null);
  // 폴더 안에는 폴더를 넣을 수 없다
  const nested = lay([], { folders: [{ id: 'f1', name: 'F', slots: [btn('x', { type: 'folder', folderId: 'f1' })] }] });
  assert.equal(bad(nested), 'INVALID_ACTION');
  // command의 repoId: studio-one은 null만, vscode는 형식에 맞는 문자열도 가능
  assert.equal(bad(lay([btn('a', { type: 'command', cid: 'test', repoId: 'x' })])), 'INVALID_REQUEST');
  assert.equal(bad(lay([btn('a', { type: 'command', cid: 'vscode.sync-remote', repoId: 'my-repo' })]), 'vscode'), null);
  assert.equal(bad(lay([btn('a', { type: 'command', cid: 'vscode.sync-remote', repoId: 'Bad Repo' })]), 'vscode'), 'INVALID_REQUEST');
  assert.equal(bad(lay([btn('a', { type: 'hotkeySwitch', firstCid: 'a', secondCid: 'b' })]), 'vscode'), 'INVALID_ACTION');
  // 모르는 cid는 저장된다
  assert.equal(bad(lay([btn('a', cmd('만든-곳이-다른-명령'))])), null);
  // 모르는 필드는 버린다
  assert.deepEqual(ok(lay([{ id: 'a', label: 'L', extra: 1, action: { type: 'sleep', x: 1 } }])).pages[0].slots[0], { id: 'a', label: 'L', action: { type: 'sleep' } });
});

test('A9 website: http·https만, 사용자 정보·제어 문자·2049자는 INVALID_ACTION, 저장 값은 href', () => {
  const site = (url) => codeOf(() => validateLayout(lay([btn('a', { type: 'website', url })]), ctx()));
  assert.equal(site('https://example.com'), null);
  assert.equal(site('javascript:alert(1)'), 'INVALID_ACTION');
  assert.equal(site('https://user:pw@example.com'), 'INVALID_ACTION');
  assert.equal(site('https://exa\nmple.com'), 'INVALID_ACTION');
  assert.equal(site('not a url'), 'INVALID_ACTION');
  assert.equal(site('https://example.com/' + 'a'.repeat(2048 - 20)), null);
  assert.equal(site('https://example.com/' + 'a'.repeat(2049)), 'INVALID_ACTION');
  const saved = validateLayout(lay([btn('a', { type: 'website', url: 'HTTPS://Example.com' })]), ctx());
  assert.equal(saved.pages[0].slots[0].action.url, 'https://example.com/');
});

test('A9 묶음: 단계 1~20, 후보 2~20, 지연 0~5000·합 10000 이하, 위험한 동작은 INVALID_ACTION', () => {
  const act = (a) => codeOf(() => validateLayout(lay([btn('a', a)]), ctx()));
  const steps = (n) => Array.from({ length: n }, () => cmd());
  const delay = (ms) => ({ type: 'delay', ms });
  assert.equal(act({ type: 'multi', steps: steps(20) }), null);
  assert.equal(act({ type: 'multi', steps: steps(21) }), 'INVALID_REQUEST');
  assert.equal(act({ type: 'multi', steps: [] }), 'INVALID_REQUEST');
  assert.equal(act({ type: 'multi', steps: [cmd(), delay(5000), delay(5000)] }), null, '합 10000');
  assert.equal(act({ type: 'multi', steps: [cmd(), delay(5000), delay(5000), delay(1)] }), 'INVALID_REQUEST', '합 10001');
  assert.equal(act({ type: 'multi', steps: [delay(5001)] }), 'INVALID_REQUEST');
  assert.equal(act({ type: 'multi', steps: [{ type: 'multi', steps: [cmd()] }] }), 'INVALID_ACTION', '묶음 중첩');
  assert.equal(act({ type: 'multi', steps: [{ type: 'folder', folderId: 'x' }] }), 'INVALID_ACTION');
  assert.equal(act({ type: 'multiSwitch', first: [cmd()], second: [delay(100)] }), null);
  assert.equal(act({ type: 'multiSwitch', first: [cmd()] }), 'INVALID_REQUEST');
  assert.equal(act({ type: 'random', choices: steps(2) }), null);
  assert.equal(act({ type: 'random', choices: steps(1) }), 'INVALID_REQUEST');
  assert.equal(act({ type: 'random', choices: [cmd(), delay(1)] }), 'INVALID_ACTION', '후보에 지연 불가');
  // Git 명령은 묶음에 넣을 수 없다(vscode 프로파일에서도)
  const git = { type: 'command', cid: 'vscode.sync-remote', repoId: 'r' };
  assert.equal(codeOf(() => validateLayout(lay([btn('a', { type: 'multi', steps: [git] })]), ctx('vscode'))), 'INVALID_ACTION');
  // 다른 프로그램의 명령은 묶음 안에서도 ADAPTER_MISMATCH
  assert.equal(act({ type: 'multi', steps: [git] }), 'ADAPTER_MISMATCH');
});

// ---------- A10 가져오기 ----------

test('A10 가져오기: 내부 ID는 새로 만들고 참조도 일관되게 바꾸며 자기 참조만 새 프로파일 ID가 된다', (t) => {
  const { store } = makeStore(t);
  const other = '11111111-1111-4111-8111-111111111111';
  const source = '22222222-2222-4222-8222-222222222222';
  const layout = {
    cols: 4, rows: 6,
    pages: [
      { id: 'home', name: '홈', slots: [btn('x', { type: 'page', pageId: 'second' }), btn('y', { type: 'folder', folderId: 'box' }), btn('s', { type: 'profile', profileId: source }), btn('o', { type: 'profile', profileId: other })] },
      { id: 'second', name: '둘째', slots: [] },
    ],
    folders: [{ id: 'box', name: '상자', slots: [btn('z', { type: 'page', pageId: 'home' })] }],
  };
  const file = { format: 'streamdeckstyle.profile', version: 1, sourceProfileId: source, profile: { name: '복사', adapter: 'studio-one', layouts: { phone: layout, tablet: layout, desktop: layout } } };
  const p = store.import(file);
  const l = p.layouts.phone;
  assert.equal(l.revision, 1);
  assert.deepEqual(l.pages.map((x) => x.id), ['p1', 'p2']);
  assert.deepEqual(l.folders.map((x) => x.id), ['f1']);
  const [toPage, toFolder, toSelf, toOther] = l.pages[0].slots.map((b) => b.action);
  assert.equal(toPage.pageId, 'p2');
  assert.equal(toFolder.folderId, 'f1');
  assert.equal(toSelf.profileId, p.id, '자기 참조는 새 프로파일 ID');
  assert.equal(toOther.profileId, other, '다른 프로파일 참조는 그대로');
  assert.equal(l.folders[0].slots[0].action.pageId, 'p1');
  assert.notEqual(p.id, source);
  // 형식이 다르면 INVALID_REQUEST
  assert.equal(codeOf(() => store.import({ ...file, version: 2 })), 'INVALID_REQUEST');
  assert.equal(codeOf(() => store.import({ ...file, format: 'x' })), 'INVALID_REQUEST');
  // 내보내기는 revision이 없고 sourceProfileId는 원본 ID다
  const exported = store.export(p.id);
  assert.equal(exported.sourceProfileId, p.id);
  assert.equal('revision' in exported.profile.layouts.phone, false);
});

test('A5 fl-studio 프로파일도 가져올 수 있다', (t) => {
  const { store } = makeStore(t);
  const l = lay();
  const p = store.import({ format: 'streamdeckstyle.profile', version: 1, sourceProfileId: null, profile: { name: 'FL', adapter: 'fl-studio', layouts: { phone: l, tablet: l, desktop: l } } });
  assert.equal(p.adapter, 'fl-studio');
});

// ---------- A7·A8 이전 ----------

const legacy = (name, slots) => ({ cols: 4, rows: 6, pages: [{ name, slots }] });
const seedLegacy = (dataDir, value, raw) => {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'layout.json'), raw !== undefined ? raw : JSON.stringify(value));
};
const slotsOf = (p, device) => p.layouts[device].pages[0].slots;

test('A7 이전: 기기별 layout.json은 cid 버튼이 되고 desktop은 tablet 복사, 한쪽만 있으면 나머지는 프리셋', (t) => {
  const { store, dataDir } = makeStore(t);
  const phone = legacy('폰', [{ cid: 'test', label: '테스트' }, null]);
  const tablet = legacy('태블릿', [null, { cid: 'other' }]);
  seedLegacy(dataDir, { phone, tablet });
  const before = fs.readFileSync(path.join(dataDir, 'layout.json'));
  const [summary] = store.list();
  assert.equal(summary.name, 'Studio One');
  const p = store.get(summary.id);
  assert.deepEqual(slotsOf(p, 'phone'), [{ id: 'b1', label: '테스트', action: { type: 'command', cid: 'test', repoId: null } }, null]);
  assert.deepEqual(p.layouts.phone.pages[0].id, 'p1');
  assert.equal(slotsOf(p, 'tablet')[1].action.cid, 'other');
  assert.deepEqual(p.layouts.desktop.pages, p.layouts.tablet.pages);
  assert.deepEqual(p.layouts.phone.folders, []);
  assert.equal(p.layouts.phone.revision, 1);
  assert.deepEqual(fs.readFileSync(path.join(dataDir, 'layout.json')), before, 'layout.json은 그대로');
  // 한 번만 옮긴다
  assert.equal(store.list().length, 1);
});

test('A7 이전: 옛 단일 배치는 phone·tablet에 복사, 한쪽만 있으면 없는 쪽은 프리셋, 파일이 없으면 프리셋 하나', (t) => {
  let ctx = makeStore(t);
  seedLegacy(ctx.dataDir, legacy('단일', [{ cid: 'test' }]));
  let p = ctx.store.get(ctx.store.list()[0].id);
  assert.equal(slotsOf(p, 'phone')[0].action.cid, 'test');
  assert.equal(slotsOf(p, 'tablet')[0].action.cid, 'test');

  ctx = makeStore(t);
  seedLegacy(ctx.dataDir, { tablet: legacy('태', [{ cid: 'test' }]) });
  p = ctx.store.get(ctx.store.list()[0].id);
  assert.equal(p.layouts.phone.pages[0].name, '메인', '없는 쪽은 프리셋');
  assert.deepEqual(p.layouts.phone.pages[0].slots, []);
  assert.equal(slotsOf(p, 'desktop')[0].action.cid, 'test');

  ctx = makeStore(t);
  p = ctx.store.get(ctx.store.list()[0].id);
  assert.deepEqual([p.layouts.phone.cols, p.layouts.phone.rows, p.layouts.tablet.cols, p.layouts.tablet.rows], [4, 6, 8, 4]);
  assert.equal(p.layouts.phone.pages.length, 1);
});

test('A7 이전: 손상된 layout.json은 STORAGE_CORRUPT이고 profiles 폴더도 없고 파일 바이트도 그대로', (t) => {
  for (const raw of ['{ not json', JSON.stringify({ phone: { cols: 4, rows: 6, pages: [{ name: '', slots: [] }] } }), JSON.stringify({ pages: [{ name: 'x', slots: [{ label: 'cid 없음' }] }], cols: 4, rows: 6 }), '[1]']) {
    const { store, dataDir } = makeStore(t);
    seedLegacy(dataDir, null, raw);
    assert.equal(codeOf(() => store.list()), 'STORAGE_CORRUPT', raw);
    assert.equal(fs.existsSync(path.join(dataDir, 'profiles')), false);
    assert.equal(fs.existsSync(path.join(dataDir, 'profiles.migrating')), false);
    assert.equal(fs.readFileSync(path.join(dataDir, 'layout.json'), 'utf8'), raw);
  }
});

test('A8 이전 도중 쓰기가 실패하면 반쯤 만든 폴더가 남지 않고 다음 요청이 다시 시도한다', (t) => {
  let fail = true;
  const failingFs = { ...fs, writeFileSync: (file, ...rest) => { if (fail && String(file).includes('profiles.migrating')) throw new Error('디스크 오류'); return fs.writeFileSync(file, ...rest); } };
  const { store, dataDir } = makeStore(t, { fs: failingFs });
  seedLegacy(dataDir, legacy('x', [{ cid: 'test' }]));
  assert.throws(() => store.list(), /디스크 오류/);
  assert.deepEqual(fs.readdirSync(dataDir).sort(), ['layout.json']);
  fail = false;
  assert.equal(store.list().length, 1);
  assert.equal(fs.existsSync(path.join(dataDir, 'profiles.migrating')), false);
});

// ---------- A2·A15·저장 규칙 ----------

test('A2 한 기기 종류의 저장은 다른 기기의 내용과 revision을 건드리지 않는다', (t) => {
  const { store } = makeStore(t);
  const id = store.list()[0].id;
  const before = store.get(id);
  const saved = store.saveLayout(id, 'phone', 1, lay([btn('a', cmd())]));
  assert.equal(saved, 2);
  const after = store.get(id);
  assert.equal(after.layouts.phone.revision, 2);
  assert.deepEqual(after.layouts.tablet, before.layouts.tablet);
  assert.deepEqual(after.layouts.desktop, before.layouts.desktop);
  assert.equal(store.saveLayout(id, 'tablet', 1, lay()), 2, '기기마다 따로 센다');
  const err = (() => { try { store.saveLayout(id, 'phone', 1, lay()); } catch (e) { return e; } })();
  assert.equal(err.code, 'LAYOUT_CONFLICT');
  assert.deepEqual(err.extra, { revision: 2 });
});

test('A15 마지막 프로파일은 지울 수 없고 두 번째가 있으면 지울 수 있다', (t) => {
  const { store } = makeStore(t);
  const first = store.list()[0].id;
  assert.equal(codeOf(() => store.remove(first)), 'LAST_PROFILE');
  const second = store.create({ presetId: 'studio-one-default', name: '둘째' });
  store.remove(first);
  assert.deepEqual(store.list().map((p) => p.id), [second.id]);
  assert.equal(codeOf(() => store.remove(first)), 'NOT_FOUND');
});

test('프로파일 파일이 손상되면 그 프로파일만 STORAGE_CORRUPT이고 목록에서 빠지며 파일은 덮이지 않는다', (t) => {
  const { store, dataDir } = makeStore(t);
  const good = store.list()[0].id;
  const second = store.create({ presetId: 'studio-one-default', name: '둘째' });
  const file = path.join(dataDir, 'profiles', `${second.id}.json`);
  fs.writeFileSync(file, '{ 깨짐');
  assert.equal(codeOf(() => store.get(second.id)), 'STORAGE_CORRUPT');
  assert.equal(codeOf(() => store.saveLayout(second.id, 'phone', 1, lay())), 'STORAGE_CORRUPT');
  assert.deepEqual(store.list().map((p) => p.id), [good]);
  assert.equal(fs.readFileSync(file, 'utf8'), '{ 깨짐');
});

test('프로파일 이름은 앞뒤 공백을 뺀 1~40자이고 ID가 UUID가 아니면 파일을 찾지 않고 NOT_FOUND다', (t) => {
  const { store } = makeStore(t);
  const id = store.list()[0].id;
  assert.equal(store.rename(id, '  새 이름 ').name, '새 이름');
  assert.equal(codeOf(() => store.rename(id, '')), 'INVALID_REQUEST');
  assert.equal(codeOf(() => store.rename(id, 'x'.repeat(41))), 'INVALID_REQUEST');
  for (const bad of ['../x', '..', 'abc', '11111111-1111-1111-1111-111111111111']) assert.equal(codeOf(() => store.get(bad)), 'NOT_FOUND', bad);
});
