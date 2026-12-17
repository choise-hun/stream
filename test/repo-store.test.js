'use strict';
// V1-E3a Mac 앱의 저장소 목록 시험(명세 §7 A1~A8). macos/RepoStore.swift를 실제로 컴파일해 임시 폴더에서 실행하고,
// 결과 파일을 서버의 repos()로 다시 읽어 대조한다. 이 Mac의 실제 repos.json은 건드리지 않는다.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const test = require('node:test');
const assert = require('node:assert/strict');

const { createQueue } = require('../app/agent/execution');
const { createGitRunner } = require('../app/agent/git-runner');
const { createVscodeAdapter } = require('../app/agent/adapters/vscode');

const ROOT = path.join(__dirname, '..');
const quiet = { log() {}, error() {} };
const ID_RE = /^[a-z0-9-]{1,32}$/;
const NAME = '무제 폴더';

const git = (cwd, ...args) => execFileSync('git', args, {
  cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
}).trim();

test('V1-E3a 저장소 목록', { skip: process.platform === 'darwin' ? false : 'macOS 앱 코드라 swiftc가 있는 Mac에서만 실행한다' }, async (t) => {
  const buildDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sds-repo-cli-'));
  t.after(() => fs.rmSync(buildDir, { recursive: true, force: true }));
  const bin = path.join(buildDir, 'repo-store-cli');
  execFileSync('swiftc', [
    '-warnings-as-errors', path.join(ROOT, 'macos/RepoStore.swift'), path.join(ROOT, 'test/support/repo-store-cli/main.swift'), '-o', bin,
  ], { stdio: ['ignore', 'inherit', 'inherit'] });
  const cli = (...args) => JSON.parse(execFileSync(bin, args, { encoding: 'utf8' }));

  const runner = createGitRunner({ execFile, queue: createQueue({ maxWaiting: 20 }), log: quiet });

  function world(t) {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sds-repo-store-')));
    t.after(() => {
      fs.chmodSync(root, 0o755);
      fs.rmSync(root, { recursive: true, force: true });
    });
    const file = path.join(root, 'repos.json');
    return {
      root,
      file,
      repo(name) {
        const dir = path.join(root, 'work', name);
        fs.mkdirSync(dir, { recursive: true });
        git(dir, 'init', '-b', 'main');
        return dir;
      },
      write: (value) => fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)),
      read: () => JSON.parse(fs.readFileSync(file, 'utf8')),
      serverRepos: () => createVscodeAdapter({
        git: runner, loadRepos: () => JSON.parse(fs.readFileSync(file, 'utf8')), configDir: null, bashPath: null, log: quiet,
      }).repos(),
    };
  }

  await t.test('V1-E3 A1 파일이 없을 때 추가하면 서버가 그대로 읽는다', (t) => {
    const w = world(t);
    const dir = w.repo(NAME);
    assert.deepEqual(cli('list', w.file), { entries: [] });
    const { entry } = cli('add', w.file, dir);
    const expected = { repoId: 'repo', name: NAME, path: fs.realpathSync.native(dir) };
    assert.deepEqual(entry, { ...expected, problem: '' });
    assert.deepEqual(w.read(), { version: 1, repos: [expected] });
    assert.deepEqual(w.serverRepos(), [expected]);
    assert.deepEqual(cli('list', w.file), { entries: [{ ...expected, problem: '' }] });
  });

  await t.test('V1-E3 A2 모르는 필드와 틀린 항목을 추가·제거 뒤에도 보존한다', (t) => {
    const w = world(t);
    const before = {
      version: 7,
      메모: { 배열: [1, 0.1, -2.5e-7, 12345678901234567890, true, false, null, '가/나 "'] },
      repos: [
        { repoId: 'gone', name: '사라진 폴더', path: path.join(w.root, 'gone'), 색: '빨강', 순위: 1 },
        'not-an-object',
        null,
        { repoId: 3, path: '/x' },
        { repoId: 'BAD ID', path: 'relative' },
        { repoId: 'dup', path: '/a' },
        { repoId: 'dup', path: '/b' },
      ],
    };
    w.write(before);
    assert.deepEqual(cli('list', w.file).entries.map((e) => [e.repoId, e.name, e.problem]), [
      ['gone', '사라진 폴더', 'folderMissing'],
      ['BAD ID', 'BAD ID', 'invalidId'],
      ['dup', 'dup', 'invalidId'],
      ['dup', 'dup', 'invalidId'],
    ]);
    const { entry } = cli('add', w.file, w.repo('app'));
    const added = { repoId: entry.repoId, name: entry.name, path: entry.path };
    assert.deepEqual(w.read(), { ...before, repos: [...before.repos, added] });
    assert.deepEqual(cli('remove', w.file, entry.repoId, entry.path), { removed: true });
    assert.deepEqual(w.read(), before);

    // repoId와 path가 모두 같은 항목 하나만 뺀다. 없으면 파일을 쓰지 않는다.
    const bytes = fs.readFileSync(w.file);
    assert.deepEqual(cli('remove', w.file, 'dup', '/c'), { removed: false });
    assert.deepEqual(fs.readFileSync(w.file), bytes);
    assert.deepEqual(cli('remove', w.file, 'dup', '/b'), { removed: true });
    assert.deepEqual(w.read(), { ...before, repos: before.repos.slice(0, -1) });
  });

  await t.test('V1-E3 A2 repos 키만 없으면 빈 목록으로 보고 다른 필드를 보존한다', (t) => {
    const w = world(t);
    w.write({ note: 'keep' });
    const { entry } = cli('add', w.file, w.repo('app'));
    assert.deepEqual(w.read(), { note: 'keep', repos: [{ repoId: 'app', name: 'app', path: entry.path }] });
  });

  await t.test('V1-E3 A3 손상된 파일은 바이트를 바꾸지 않는다', (t) => {
    const w = world(t);
    const dir = w.repo('app');
    for (const text of ['', '{"repos": [', '{"repos": [],}', '[]', '{"repos": {}}', '{"repos": null}', '﻿{"repos": []}']) {
      w.write(text);
      assert.deepEqual(cli('list', w.file), { error: 'corrupt' }, text);
      assert.deepEqual(cli('add', w.file, dir), { error: 'corrupt' }, text);
      assert.deepEqual(cli('remove', w.file, 'app', dir), { error: 'corrupt' }, text);
      assert.equal(fs.readFileSync(w.file, 'utf8'), text);
    }
    w.write({ repos: [] });
    fs.chmodSync(w.file, 0o000);
    assert.deepEqual(cli('add', w.file, dir), { error: 'unreadable' });
    fs.chmodSync(w.file, 0o600);
    assert.deepEqual(w.read(), { repos: [] });
  });

  await t.test('V1-E3 A4 링크나 대소문자만 다른 같은 폴더는 중복이다', (t) => {
    const w = world(t);
    const dir = w.repo('app');
    const link = path.join(w.root, 'link');
    fs.symlinkSync(dir, link);
    const { entry } = cli('add', w.file, dir);
    const bytes = fs.readFileSync(w.file);
    const aliases = [dir, link];
    if (fs.existsSync(path.join(w.root, 'work', 'APP'))) aliases.push(path.join(w.root, 'work', 'APP'));
    for (const alias of aliases) assert.deepEqual(cli('add', w.file, alias), { error: 'duplicate', entry }, alias);
    assert.deepEqual(fs.readFileSync(w.file), bytes);

    // 파일에 링크 경로로 적혀 있어도 같은 폴더로 본다.
    w.write({ repos: [{ repoId: 'via-link', name: 'x', path: link }] });
    assert.equal(cli('add', w.file, dir).error, 'duplicate');
    // 기존 폴더가 사라졌으면 경로 문자열로 비교한다.
    const gone = path.join(w.root, 'gone');
    w.write({ repos: [{ repoId: 'gone', name: 'gone', path: gone }] });
    assert.equal(cli('add', w.file, gone).error, 'duplicate');
  });

  await t.test('V1-E3 A4 링크로 선택하면 실제 경로를 저장하고, repos.json 링크는 유지한다', (t) => {
    const w = world(t);
    const dir = w.repo('app');
    const link = path.join(w.root, 'link');
    fs.symlinkSync(dir, link);
    const target = path.join(w.root, 'real-repos.json');
    fs.writeFileSync(target, '{"repos": []}', { mode: 0o600 });
    fs.symlinkSync('real-repos.json', w.file);
    assert.equal(cli('add', w.file, link).entry.path, dir);
    assert.ok(fs.lstatSync(w.file).isSymbolicLink());
    assert.equal(JSON.parse(fs.readFileSync(target, 'utf8')).repos[0].path, dir);
    assert.equal(fs.statSync(target).mode & 0o777, 0o600);
  });

  await t.test('V1-E3 A5 폴더 이름으로 repoId를 만든다', () => {
    const a = (n) => 'a'.repeat(n);
    const cases = [
      ['streamdeckstyle', [], 'streamdeckstyle'],
      ['My App_v2.0', [], 'my-app-v2-0'],
      [NAME, [], 'repo'],
      [NAME, ['repo'], 'repo-2'],
      ['app', ['app', 'app-2'], 'app-3'],
      [a(40), [], a(32)],
      [a(40), [a(32)], `${a(30)}-2`],
    ];
    for (const [name, taken, expected] of cases) {
      const { repoId } = cli('id', name, ...taken);
      assert.equal(repoId, expected);
      assert.match(repoId, ID_RE);
    }
    assert.equal(cli('id', `${a(31)} b`).repoId, a(31));
  });

  await t.test('V1-E3 A5 같은 이름의 폴더는 이름에 repoId를 붙여 구분한다', (t) => {
    const w = world(t);
    cli('add', w.file, w.repo('one/app'));
    const { entry } = cli('add', w.file, w.repo('two/app'));
    assert.deepEqual([entry.repoId, entry.name], ['app-2', 'app (app-2)']);
  });

  await t.test('V1-E3 A6 작업 트리 루트 판정이 서버와 같다', (t) => {
    const w = world(t);
    const repo = w.repo('app');
    git(repo, '-c', 'user.name=tester', '-c', 'user.email=tester@example.invalid', '-c', 'commit.gpgsign=false',
      'commit', '--allow-empty', '-m', 'init');
    const sub = path.join(repo, 'sub');
    const subWithGit = path.join(repo, 'sub-empty-git');
    const plain = path.join(w.root, 'plain');
    fs.mkdirSync(sub);
    fs.mkdirSync(path.join(subWithGit, '.git'), { recursive: true });
    fs.mkdirSync(plain);
    const bare = path.join(w.root, 'bare.git');
    git(w.root, 'init', '--bare', bare);
    const linked = path.join(w.root, 'linked');
    git(repo, 'worktree', 'add', linked);
    for (const [dir, expected] of [
      [plain, 'notGit'], [sub, 'notGit'], [subWithGit, 'notGit'], [bare, 'notGit'], [linked, 'root'], [repo, 'root'],
    ]) {
      assert.equal(cli('git-root', dir).status, expected, dir);
      assert.equal(runner.isWorkTree(dir), expected === 'root', dir);
    }

    // .git은 있는데 git이 실패하거나 끝나지 않으면 "저장소가 아님"이 아니라 "확인 못 함"이다.
    const broken = path.join(w.root, 'broken');
    fs.mkdirSync(path.join(broken, '.git'), { recursive: true });
    assert.equal(cli('git-root', broken).status, 'unknown');
    const fakeBin = path.join(w.root, 'bin');
    fs.mkdirSync(fakeBin);
    fs.writeFileSync(path.join(fakeBin, 'git'), '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 });
    const started = Date.now();
    const slow = JSON.parse(execFileSync(bin, ['git-root', repo], { encoding: 'utf8', env: { ...process.env, PATH: `${fakeBin}:/usr/bin:/bin` } }));
    assert.equal(slow.status, 'unknown');
    assert.ok(Date.now() - started < 10000);
  });

  await t.test('V1-E3 A7 목록을 읽은 뒤 바뀐 파일 내용을 덮어쓰지 않는다', async (t) => {
    const w = world(t);
    const dir = w.repo('app');
    w.write({ repos: [] });
    const child = spawn(bin, ['list-then-add', w.file, dir], { stdio: ['pipe', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { out += chunk; });
    await once(child.stdout, 'data');
    assert.deepEqual(JSON.parse(out), { entries: [] });
    const other = { repoId: 'app', name: '다른 항목', path: path.join(w.root, 'other') };
    w.write({ repos: [other] });
    child.stdin.end('\n');
    await once(child, 'close');
    assert.deepEqual(w.read().repos, [other, { repoId: 'app-2', name: 'app', path: dir }]);
  });

  await t.test('V1-E3 A8 쓸 수 없는 폴더면 기존 내용을 유지한다', (t) => {
    const w = world(t);
    const dir = w.repo('app');
    w.write({ repos: [] });
    const bytes = fs.readFileSync(w.file);
    fs.chmodSync(w.root, 0o555);
    assert.deepEqual(cli('add', w.file, dir), { error: 'writeFailed' });
    assert.deepEqual(fs.readFileSync(w.file), bytes);
    fs.chmodSync(w.root, 0o755);
    assert.deepEqual(fs.readdirSync(w.root).sort(), ['repos.json', 'work']);
  });
});
