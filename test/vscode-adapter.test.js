'use strict';
// V1-C2b VS Code 어댑터 시험(명세 §10 V1~V9). 임시 폴더에 bare 원격과 작업 복사본을 만들어 실제 git을 실행한다.
// setup.sh는 표시 파일만 쓰는 임시 스크립트다. 이 PC의 실제 ~/config·원격은 건드리지 않는다.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');

const { createQueue } = require('../app/agent/execution');
const { createGitRunner } = require('../app/agent/git-runner');
const { createVscodeAdapter, parseStatus, isSecret } = require('../app/agent/adapters/vscode');

const quiet = { log() {}, error() {} };
const BASH = process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\bash.exe' : 'bash';
const hasBash = fs.existsSync(BASH) || process.platform !== 'win32';
const OS_NAME = { win32: 'win', darwin: 'mac' }[process.platform] || 'linux';
const UUID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CTX = { deviceId: 'dev', profileId: UUID(1), buttonId: 'b1' };

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }).trim();
const write = (dir, name, text) => fs.writeFileSync(path.join(dir, name), text);

// 원격(bare) 하나와 그 복사본을 만든다. 복사본은 main이 origin/main을 추적한다.
function makeRepo(root, name) {
  const origin = path.join(root, `${name}-origin.git`);
  const work = path.join(root, name);
  git(root, 'init', '--bare', '-b', 'main', origin);
  git(root, 'clone', origin, work);
  setupUser(work);
  write(work, 'a.txt', 'one\n');
  git(work, 'add', '-A');
  git(work, 'commit', '-m', 'init');
  git(work, 'push', '-u', 'origin', 'main');
  return { origin, work };
}

function setupUser(dir) {
  git(dir, 'config', 'user.name', 'tester');
  git(dir, 'config', 'user.email', 'tester@example.invalid');
  git(dir, 'config', 'commit.gpgsign', 'false');
  git(dir, 'config', 'core.autocrlf', 'false');
}

// 다른 사람이 원격에 커밋을 올린 것처럼 한다.
function pushFromElsewhere(root, origin, file = 'remote.txt') {
  const other = fs.mkdtempSync(path.join(root, 'other-'));
  git(root, 'clone', origin, other);
  setupUser(other);
  write(other, file, 'remote\n');
  git(other, 'add', '-A');
  git(other, 'commit', '-m', 'remote change');
  git(other, 'push');
}

function world(t, { realGit = true, exec, now } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sds-vscode-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const clock = { now: 1e6 };
  const stream = realGit ? makeRepo(root, 'stream') : { origin: '', work: path.join(root, 'stream') };
  const config = realGit ? makeRepo(root, 'config') : { origin: '', work: path.join(root, 'config') };
  if (realGit) {
    // setup.sh: 대상 저장소에 표시 파일을 쓴다(Git 추적 대상이 아니라 .git/info/exclude에 넣는다).
    write(config.work, 'setup.sh', 'touch "$1/.synced"\n');
    git(config.work, 'add', '-A');
    git(config.work, 'commit', '-m', 'add setup');
    git(config.work, 'push');
    write(stream.work, '.git/info/exclude', '.synced\n');
  }
  const runner = createGitRunner({ execFile: exec || execFile, queue: createQueue({ maxWaiting: 20 }), now: () => clock.now, log: quiet });
  const tokens = (() => { let n = 0; return () => `token-${++n}`; })();
  const adapter = createVscodeAdapter({
    git: runner,
    loadRepos: () => ({ repos: [{ repoId: 'stream', name: 'stream', path: stream.work }] }),
    configDir: config.work,
    bashPath: BASH,
    exists: realGit ? fs.existsSync : () => true,
    isWorkTree: realGit ? undefined : () => true,
    platform: process.platform,
    now: now || (() => clock.now),
    randomToken: tokens,
    log: quiet,
  });
  return { root, stream, config, runner, adapter, clock, press: (cid, ctx = {}) => adapter.execute(cid, { ...CTX, repoId: null, ...ctx }) };
}

async function finish(runner, runId) {
  for (let i = 0; i < 600; i++) {
    const run = runner.get(runId);
    if (run.status !== 'running') return run;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('실행이 끝나지 않았다');
}

const confirmError = async (promise) => {
  const e = await promise.then(() => assert.fail('CONFIRM_REQUIRED가 와야 한다'), (err) => err);
  assert.equal(e.code, 'CONFIRM_REQUIRED');
  return e.extra.confirm;
};

// ---------- 단위: 상태 파싱·비밀 파일 이름 ----------

test('git status -z 이름 바꾸기 항목은 새 경로 뒤에 원래 경로가 오고 둘 다 목록에 들어간다', () => {
  assert.deepEqual(parseStatus('R  new.txt\0old.txt\0 M a.txt\0?? b dir/c.txt\0'), ['new.txt', 'old.txt', 'a.txt', 'b dir/c.txt']);
  assert.deepEqual(parseStatus(''), []);
});

test('비밀값일 수 있는 파일 이름 패턴', () => {
  for (const f of ['.env', '.env.local', 'x/.env.production', 'a.pem', 'dir/b.key', 'credentials.json', 'credentials-prod.json', 'a/settings.local.json']) {
    assert.equal(isSecret(f), true, f);
  }
  for (const f of ['env.txt', 'notes.md', 'key.txt', 'settings.json', 'a.pem.txt']) assert.equal(isSecret(f), false, f);
});

// ---------- V1·V2 최신화 ----------

test('V1 최신화: 원격의 새 커밋을 합치고 config를 당기고 표시 파일이 생긴다', { skip: !hasBash && 'bash 없음' }, async (t) => {
  const w = world(t);
  pushFromElsewhere(w.root, w.stream.origin);
  pushFromElsewhere(w.root, w.config.origin, 'cfg-remote.txt');
  const { kind, runId } = await w.press('vscode.sync-remote', { repoId: 'stream' });
  assert.equal(kind, 'run');
  const run = await finish(w.runner, runId);
  assert.equal(run.status, 'succeeded', run.message);
  assert.equal(git(w.stream.work, 'rev-parse', 'HEAD'), git(w.stream.origin, 'rev-parse', 'main'));
  assert.ok(fs.existsSync(path.join(w.stream.work, 'remote.txt')));
  assert.ok(fs.existsSync(path.join(w.config.work, 'cfg-remote.txt')), 'config도 최신화된다');
  assert.ok(fs.existsSync(path.join(w.stream.work, '.synced')), 'setup.sh가 대상 저장소 경로를 받아 실행됐다');
});

test('V2 최신화: 갈라짐·추적 브랜치 없음·분리된 HEAD는 해당 단계에서 멈추고 HEAD는 그대로다', async (t) => {
  // 갈라짐(로컬 커밋 + 원격 커밋)
  let w = world(t);
  write(w.stream.work, 'local.txt', 'l\n');
  git(w.stream.work, 'add', '-A');
  git(w.stream.work, 'commit', '-m', 'local');
  pushFromElsewhere(w.root, w.stream.origin);
  let head = git(w.stream.work, 'rev-parse', 'HEAD');
  let run = await finish(w.runner, (await w.press('vscode.sync-remote', { repoId: 'stream' })).runId);
  assert.deepEqual([run.status, run.step, run.code], ['failed', 2, 'STEP_FAILED']);
  assert.equal(git(w.stream.work, 'rev-parse', 'HEAD'), head);
  assert.ok(!fs.existsSync(path.join(w.stream.work, '.synced')), '실패하면 규칙 동기화까지 가지 않는다');

  // 추적 브랜치 없음
  w = world(t);
  git(w.stream.work, 'checkout', '-b', 'topic');
  head = git(w.stream.work, 'rev-parse', 'HEAD');
  run = await finish(w.runner, (await w.press('vscode.sync-remote', { repoId: 'stream' })).runId);
  assert.deepEqual([run.status, run.step], ['failed', 1]);
  assert.match(run.message, /추적 브랜치/);
  assert.equal(git(w.stream.work, 'rev-parse', 'HEAD'), head);

  // 분리된 HEAD
  w = world(t);
  git(w.stream.work, 'checkout', '--detach');
  head = git(w.stream.work, 'rev-parse', 'HEAD');
  run = await finish(w.runner, (await w.press('vscode.sync-remote', { repoId: 'stream' })).runId);
  assert.deepEqual([run.status, run.step], ['failed', 1]);
  assert.match(run.message, /분리된 HEAD/);
  assert.equal(git(w.stream.work, 'rev-parse', 'HEAD'), head);
});

test('최신화는 저장소가 등록되지 않았거나 고르지 않았으면 실행 기록 없이 COMMAND_UNAVAILABLE이다', async (t) => {
  const w = world(t, { realGit: false, exec: () => assert.fail('실행되면 안 된다') });
  for (const repoId of [null, 'nope']) {
    const e = await w.press('vscode.sync-remote', { repoId }).then(() => null, (err) => err);
    assert.equal(e.code, 'COMMAND_UNAVAILABLE', String(repoId));
  }
  const e = await w.press('vscode.nothing').then(() => null, (err) => err);
  assert.equal(e.code, 'COMMAND_UNAVAILABLE');
});

// ---------- V3~V7 config 저장 ----------

function twoChanges(w) {
  write(w.config.work, 'a.txt', 'changed\n');
  write(w.config.work, 'b.txt', 'new\n');
}
const remoteCount = (w) => Number(git(w.config.origin, 'rev-list', '--count', 'main'));

test('V3 config 저장: 변경 2개 → 확인 요청 → 토큰으로 둘째 누름 → 커밋 1개가 원격에 올라간다', async (t) => {
  const w = world(t);
  twoChanges(w);
  const before = remoteCount(w);
  const confirm = await confirmError(w.press('vscode.save-config'));
  assert.deepEqual([...confirm.files].sort(), ['a.txt', 'b.txt']);
  assert.ok(confirm.token && confirm.expiresAt);
  assert.equal(remoteCount(w), before, '확인 전에는 아무것도 올라가지 않는다');
  const { runId } = await w.press('vscode.save-config', { confirmToken: confirm.token });
  const run = await finish(w.runner, runId);
  assert.equal(run.status, 'succeeded', run.message);
  assert.equal(remoteCount(w), before + 1);
  assert.equal(git(w.config.origin, 'log', '-1', '--format=%s', 'main'), `chore(config): 변경 저장 (${OS_NAME})`);
  assert.deepEqual(git(w.config.origin, 'show', '--name-only', '--format=', 'main').split('\n').sort(), ['a.txt', 'b.txt']);
  assert.equal(git(w.config.work, 'status', '--porcelain=v1'), '');
});

test('V3 config 저장: 변경도 push할 커밋도 없으면 "저장할 변경 없음" 실행 기록이다', async (t) => {
  const w = world(t);
  const { kind, runId } = await w.press('vscode.save-config');
  assert.equal(kind, 'run');
  const run = w.runner.get(runId);
  assert.deepEqual([run.status, run.message], ['succeeded', '저장할 변경 없음']);
});

test('config 저장은 이미 스테이징한 삭제와 이름 변경을 커밋한다', async (t) => {
  const w = world(t);
  git(w.config.work, 'rm', 'a.txt');
  git(w.config.work, 'mv', 'setup.sh', 'setup[old].sh');
  const confirm = await confirmError(w.press('vscode.save-config'));
  assert.deepEqual(confirm.files.sort(), ['a.txt', 'setup.sh', 'setup[old].sh']);
  const { runId } = await w.press('vscode.save-config', { confirmToken: confirm.token });
  const run = await finish(w.runner, runId);
  assert.equal(run.status, 'succeeded', run.message);
  assert.equal(git(w.config.origin, 'ls-tree', '--name-only', 'main'), 'setup[old].sh');
  assert.equal(git(w.config.work, 'status', '--porcelain=v1'), '');
});

test('config 저장은 fetch 중에 별도로 스테이징한 파일을 커밋에 넣지 않는다', async (t) => {
  const w = world(t, {
    exec(file, args, options, callback) {
      if (file === 'git' && args[0] === 'fetch') {
        write(options.cwd, '.env', 'test fixture\n');
        git(options.cwd, 'add', '--', '.env');
      }
      execFile(file, args, options, callback);
    },
  });
  write(w.config.work, 'notes.txt', 'confirmed change\n');
  const confirm = await confirmError(w.press('vscode.save-config'));
  assert.deepEqual(confirm.files, ['notes.txt']);
  const { runId } = await w.press('vscode.save-config', { confirmToken: confirm.token });
  const run = await finish(w.runner, runId);
  assert.equal(run.status, 'succeeded', run.message);
  assert.equal(git(w.config.origin, 'show', '--name-only', '--format=', 'main'), 'notes.txt');
  assert.equal(git(w.config.work, 'diff', '--cached', '--name-only'), '.env');
});

test('V4 확인 토큰: 재사용·만료·두 누름 사이의 파일 변경은 다시 확인을 받고 커밋은 0개다', async (t) => {
  const w = world(t);
  twoChanges(w);
  const before = remoteCount(w);
  const headBefore = git(w.config.work, 'rev-parse', 'HEAD');

  // 다른 기기·버튼의 토큰은 쓸 수 없다
  const first = await confirmError(w.press('vscode.save-config'));
  assert.equal((await confirmError(w.press('vscode.save-config', { confirmToken: first.token, deviceId: 'other' }))).token === first.token, false);
  // 한 번 쓴 토큰(위에서 소비됨)은 다시 쓸 수 없다
  const again = await confirmError(w.press('vscode.save-config', { confirmToken: first.token }));
  assert.notEqual(again.token, first.token);

  // 60초가 지난 토큰
  w.clock.now += 61000;
  const expired = await confirmError(w.press('vscode.save-config', { confirmToken: again.token }));
  assert.notEqual(expired.token, again.token);

  // 두 누름 사이에 파일이 추가되면 목록이 달라져 새 토큰
  write(w.config.work, 'c.txt', 'sneaky\n');
  const changed = await confirmError(w.press('vscode.save-config', { confirmToken: expired.token }));
  assert.deepEqual([...changed.files].sort(), ['a.txt', 'b.txt', 'c.txt']);

  assert.equal(git(w.config.work, 'rev-parse', 'HEAD'), headBefore, '커밋 0개');
  assert.equal(remoteCount(w), before);
});

test('DEF-001 같은 경로를 편집하면 새 확인이 필요하고 fetch 중에 바뀌어도 커밋하지 않는다', async (t) => {
  let changeAtFetch = false;
  const w = world(t, {
    exec(file, args, options, cb) {
      if (changeAtFetch && file === 'git' && args[0] === 'fetch') write(options.cwd, 'a.txt', 'third draft\n');
      execFile(file, args, options, cb);
    },
  });
  write(w.config.work, 'a.txt', 'first draft\n');
  const first = await confirmError(w.press('vscode.save-config'));
  write(w.config.work, 'a.txt', 'second draft\n');
  const second = await confirmError(w.press('vscode.save-config', { confirmToken: first.token }));
  assert.deepEqual(second.files, first.files);
  assert.notEqual(second.token, first.token);
  const head = git(w.config.work, 'rev-parse', 'HEAD');
  const remote = remoteCount(w);
  changeAtFetch = true;
  const { runId } = await w.press('vscode.save-config', { confirmToken: second.token });
  const run = await finish(w.runner, runId);
  assert.deepEqual([run.status, run.code], ['failed', 'CONFIRM_REQUIRED']);
  assert.equal(git(w.config.work, 'rev-parse', 'HEAD'), head);
  assert.equal(remoteCount(w), remote);
  assert.equal(git(w.config.work, 'diff', '--cached', '--name-only'), '');
});

test('DEF-001 커밋은 확인한 사본을 쓰고 그 뒤 편집은 로컬 작업 파일에 남긴다', async (t) => {
  const w = world(t, {
    exec(file, args, options, cb) {
      if (file === 'git' && (args[0] === 'commit' || args[1] === 'commit')) write(options.cwd, 'a.txt', 'next draft\n');
      execFile(file, args, options, cb);
    },
  });
  write(w.config.work, 'a.txt', 'confirmed draft\n');
  const confirm = await confirmError(w.press('vscode.save-config'));
  const { runId } = await w.press('vscode.save-config', { confirmToken: confirm.token });
  const run = await finish(w.runner, runId);
  assert.equal(run.status, 'succeeded', run.message);
  assert.equal(git(w.config.origin, 'show', 'main:a.txt'), 'confirmed draft');
  assert.equal(fs.readFileSync(path.join(w.config.work, 'a.txt'), 'utf8'), 'next draft\n');
  assert.equal(git(w.config.work, 'status', '--porcelain'), 'M a.txt');
});

test('DEF-001 같은 수의 로컬 커밋이어도 브랜치와 HEAD가 바뀌면 새 확인이 필요하다', async (t) => {
  const w = world(t);
  write(w.config.work, 'a.txt', 'first local commit\n');
  git(w.config.work, 'commit', '-am', 'draft 1');
  const first = await confirmError(w.press('vscode.save-config'));
  git(w.config.work, 'checkout', '-b', 'new-draft', 'origin/main');
  write(w.config.work, 'a.txt', 'different local commit\n');
  git(w.config.work, 'commit', '-am', 'draft 2');
  const remote = remoteCount(w);
  const second = await confirmError(w.press('vscode.save-config', { confirmToken: first.token }));
  assert.deepEqual(second.files, []);
  assert.notEqual(second.token, first.token);
  assert.equal(remoteCount(w), remote);
});

test('V5 확인한 뒤 원격에 새 커밋이 생기면 커밋하기 전에 실패하고 로컬 커밋은 0개다', async (t) => {
  const w = world(t);
  twoChanges(w);
  const confirm = await confirmError(w.press('vscode.save-config'));
  pushFromElsewhere(w.root, w.config.origin, 'someone-else.txt');
  const headBefore = git(w.config.work, 'rev-parse', 'HEAD');
  const run = await finish(w.runner, (await w.press('vscode.save-config', { confirmToken: confirm.token })).runId);
  assert.deepEqual([run.status, run.step], ['failed', 1]);
  assert.match(run.message, /최신화/);
  assert.equal(git(w.config.work, 'rev-parse', 'HEAD'), headBefore);
  assert.equal(git(w.config.work, 'status', '--porcelain=v1', '--untracked-files=all').split('\n').length, 2, '변경은 그대로 남아 있다');
});

test('V6 push 실패: 커밋은 남고 "PC에는 저장됨" 안내이며 다시 누르면 push 대상으로 보인다', async (t) => {
  const w = world(t);
  twoChanges(w);
  const confirm = await confirmError(w.press('vscode.save-config'));
  // 원격이 사라진 상황은 fetch부터 실패한다. fetch는 되고 push만 실패하도록 push 전용 훅으로 거절한다.
  fs.mkdirSync(path.join(w.config.origin, 'hooks'), { recursive: true });
  const hook = path.join(w.config.origin, 'hooks', 'pre-receive');
  fs.writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const before = remoteCount(w);
  const run = await finish(w.runner, (await w.press('vscode.save-config', { confirmToken: confirm.token })).runId);
  assert.deepEqual([run.status, run.step], ['failed', 4]);
  assert.match(run.message, /PC에는 저장됨, 원격에는 실패/);
  assert.equal(git(w.config.work, 'rev-list', '--count', '@{u}..HEAD'), '1', '커밋은 되돌리지 않는다');
  assert.equal(remoteCount(w), before);

  // 다시 누르면 변경 파일은 없고 push할 커밋만 확인 대상이다
  const retry = await confirmError(w.press('vscode.save-config'));
  assert.deepEqual(retry.files, []);
  fs.rmSync(hook);
  const done = await finish(w.runner, (await w.press('vscode.save-config', { confirmToken: retry.token })).runId);
  assert.equal(done.status, 'succeeded', done.message);
  assert.equal(remoteCount(w), before + 1);
});

test('V7 .env·*.pem 같은 파일이 바뀌었으면 확인 창 없이 COMMAND_UNAVAILABLE이다', async (t) => {
  for (const name of ['.env', 'a.pem', 'credentials-x.json']) {
    const w = world(t);
    write(w.config.work, 'a.txt', 'changed\n');
    write(w.config.work, name, 'secret\n');
    const headBefore = git(w.config.work, 'rev-parse', 'HEAD');
    const e = await w.press('vscode.save-config').then(() => null, (err) => err);
    assert.equal(e.code, 'COMMAND_UNAVAILABLE', name);
    assert.ok(e.message.includes(name));
    assert.equal(git(w.config.work, 'rev-parse', 'HEAD'), headBefore);
  }
});

test('config 저장은 저장소를 고르지 않는다(repoId가 있으면 INVALID_ACTION)', async (t) => {
  const w = world(t, { realGit: false, exec: () => assert.fail('실행되면 안 된다') });
  const e = await w.press('vscode.save-config', { repoId: 'stream' }).then(() => null, (err) => err);
  assert.equal(e.code, 'INVALID_ACTION');
});

// ---------- V8·V9 대기열·인자 ----------

// 호출을 기록하고 응답은 시험이 정한다. hold가 true면 release()까지 끝내지 않는다.
function fakeExec({ hold = false, reply } = {}) {
  const calls = [];
  const waiting = [];
  const fn = (file, args, options, cb) => {
    calls.push({ file, args, options });
    const done = () => {
      const r = reply ? reply(args, file) : { stdout: '' };
      cb(r.error || null, r.stdout || '', r.stderr || '');
    };
    if (hold) waiting.push(done);
    else done();
  };
  fn.calls = calls;
  fn.release = () => waiting.splice(0).forEach((d) => d());
  return fn;
}

test('V8 같은 명령이 실행 중이면 ALREADY_RUNNING이고 다른 저장소의 같은 명령은 대기열에 들어간다', async (t) => {
  const exec = fakeExec({ hold: true });
  const w = world(t, { realGit: false, exec });
  const adapter = createVscodeAdapter({
    git: w.runner,
    loadRepos: () => ({ repos: [{ repoId: 'a', name: 'a', path: path.resolve('/x/a') }, { repoId: 'b', name: 'b', path: path.resolve('/x/b') }] }),
    configDir: path.resolve('/x/config'), bashPath: BASH, exists: () => true, isWorkTree: () => true, log: quiet,
  });
  const go = (repoId) => adapter.execute('vscode.sync-remote', { ...CTX, repoId });
  const first = await go('a');
  assert.equal(w.runner.get(first.runId).status, 'running');
  assert.equal((await go('a').then(() => null, (e) => e)).code, 'ALREADY_RUNNING');
  const queued = await go('b'); // 다른 저장소: 받아들여지고 앞의 작업이 끝나길 기다린다
  assert.equal(w.runner.get(queued.runId).message, '대기 중');
  assert.equal(exec.calls.length, 1, '한 번에 하나만 실행된다');
  for (let i = 0; i < 40 && w.runner.get(first.runId).status === 'running'; i++) {
    exec.release();
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.equal((await finish(w.runner, first.runId)).status, 'succeeded');
  for (let i = 0; i < 40 && w.runner.get(queued.runId).status === 'running'; i++) {
    exec.release();
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.equal((await finish(w.runner, queued.runId)).status, 'succeeded');
  assert.equal((await go('a')).kind, 'run', '끝나면 같은 명령을 다시 누를 수 있다');
});

test('V9 모든 외부 호출은 배열 인자·셸 없음·GIT_TERMINAL_PROMPT=0·60초 제한이다', async (t) => {
  const calls = [];
  const w = world(t, {
    exec(file, args, options, cb) {
      calls.push({ file, args, options });
      if (file === BASH) return cb(null, '', '');
      execFile(file, args, options, cb);
    },
  });
  assert.equal((await finish(w.runner, (await w.press('vscode.sync-remote', { repoId: 'stream' })).runId)).status, 'succeeded');
  twoChanges(w);
  const confirm = await confirmError(w.press('vscode.save-config'));
  const run = await finish(w.runner, (await w.press('vscode.save-config', { confirmToken: confirm.token })).runId);
  assert.equal(run.status, 'succeeded', run.message);
  assert.ok(calls.length >= 12);
  for (const c of calls) {
    assert.ok(Array.isArray(c.args) && c.args.every((a) => typeof a === 'string'), c.file);
    assert.ok(c.file === 'git' || c.file === BASH, c.file);
    assert.equal(c.options.shell, undefined);
    assert.equal(c.options.env.GIT_TERMINAL_PROMPT, '0');
    assert.equal(c.options.timeout, 60000);
  }
  const writeCalls = calls.filter((c) => c.args[0].startsWith('--work-tree='));
  const [add, commit] = writeCalls.map((c) => c.args);
  assert.equal(writeCalls.length, 2);
  assert.equal(add[0], commit[0], '등록과 커밋은 확인 사본을 같이 쓴다');
  assert.deepEqual(add.slice(1), ['add', '--intent-to-add', '--', ':(literal)b.txt']);
  assert.deepEqual(commit.slice(1),
    ['commit', '--only', '-m', `chore(config): 변경 저장 (${OS_NAME})`, '--', ':(literal)a.txt', ':(literal)b.txt']);
  assert.deepEqual(calls.at(-1).args, ['push', '--', 'origin', `${git(w.config.work, 'rev-parse', 'HEAD')}:refs/heads/main`]);
});

test('실행 시간이 넘어 중단되면 실행 기록 코드는 EXECUTION_TIMEOUT이다', async (t) => {
  const killed = Object.assign(new Error('timed out'), { killed: true, signal: 'SIGTERM' });
  const w = world(t, { realGit: false, exec: fakeExec({ reply: () => ({ error: killed }) }) });
  const run = await finish(w.runner, (await w.press('vscode.sync-remote', { repoId: 'stream' })).runId);
  assert.deepEqual([run.status, run.code], ['failed', 'EXECUTION_TIMEOUT']);
});

test('DEF-003 저장 사전 조회에서 status 또는 rev-list 시간 초과는 504로 전파된다', async (t) => {
  const killed = Object.assign(new Error('timed out'), { killed: true, signal: 'SIGTERM' });
  for (const verb of ['status', 'rev-list']) {
    const exec = fakeExec({ reply: (args) => args[0] === verb ? { error: killed } : { stdout: '' } });
    const w = world(t, { realGit: false, exec });
    await assert.rejects(w.press('vscode.save-config'), { status: 504, code: 'EXECUTION_TIMEOUT' });
    assert.deepEqual(exec.calls.map((c) => c.args[0]), verb === 'status' ? ['status'] : ['status', 'rev-list']);
  }
});

test('실행 기록은 끝난 뒤 10분이 지나면 사라진다', async (t) => {
  const w = world(t, { realGit: false, exec: fakeExec() });
  const { runId } = await w.press('vscode.sync-remote', { repoId: 'stream' });
  await finish(w.runner, runId);
  w.clock.now += 9 * 60000;
  assert.ok(w.runner.get(runId));
  w.clock.now += 2 * 60000;
  assert.equal(w.runner.get(runId), null);
});
