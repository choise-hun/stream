'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../app/server.js'), 'utf8');

function loadServer(t, { execFile, RequestURL = URL } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'streamdeckstyle-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const mapping = path.join(root, 'mapping.json');
  fs.writeFileSync(mapping, JSON.stringify([{ key: 'F19', name: 'Test' }]));
  const layoutPath = path.join(root, 'data', 'layout.json');
  let handler;
  vm.runInNewContext(source, {
    __dirname: root,
    process: { env: { MAPPING: mapping } },
    require(id) {
      if (id === 'http') {
        return { createServer(listener) { handler = listener; return { listen() {} }; } };
      }
      if (id === 'child_process' && execFile) return { execFile };
      return require(id);
    },
    URL: RequestURL, TypeError, Buffer, console: { log() {}, error() {} },
  });

  async function request(method, url, data) {
    const req = Readable.from(data === undefined ? [] : [JSON.stringify(data)]);
    Object.assign(req, { method, url });
    let status;
    let body;
    await handler(req, {
      writeHead(code) { status = code; },
      end(content) { body = JSON.parse(content); },
    });
    return { status, body };
  }

  return { request, layoutPath };
}

test('키 실행 실패는 해당 요청에만 전달되고 대기 중인 다음 키가 실행된다', async (t) => {
  const executions = [];
  const { request } = loadServer(t, {
    execFile(command, _args, _options, callback) {
      assert.equal(command, 'osascript');
      executions.push(callback);
    },
  });
  const input = { key: 'F19' };
  const first = request('POST', '/api/press', input);
  const second = request('POST', '/api/press', input);
  await new Promise(setImmediate);
  assert.equal(executions.length, 1);
  executions[0](new Error('test failure'), '', 'access denied');
  assert.deepEqual(await first, { status: 500, body: { ok: false, error: 'access denied' } });
  assert.equal(executions.length, 2);
  executions[1](null, '', '');
  assert.deepEqual(await second, { status: 200, body: { ok: true } });
});

test('URL 파싱 실패는 400을 반환하고 다음 정상 요청을 처리한다', async (t) => {
  const { request } = loadServer(t, {
    RequestURL: class extends URL {
      constructor(target, base) {
        if (target === 'invalid-test-target') throw new TypeError('test URL parse error');
        super(target, base);
      }
    },
  });
  assert.equal((await request('GET', 'invalid-test-target')).status, 400);
  assert.deepEqual(await request('GET', '/api/layout'), { status: 200, body: null });
});

const layout = (name) => ({ cols: 4, rows: 6, pages: [{ name, slots: [] }] });

test('폰과 태블릿의 저장이 겹쳐도 두 배치가 유지되고 전체 덮어쓰기는 거부한다', async (t) => {
  const { request } = loadServer(t);
  const phone = layout('폰');
  const tablet = layout('태블릿');
  const [phoneResult, tabletResult] = await Promise.all([
    request('PUT', '/api/layout', { phone }),
    request('PUT', '/api/layout', { tablet }),
  ]);
  assert.equal(phoneResult.status, 200);
  assert.equal(tabletResult.status, 200);
  assert.equal((await request('PUT', '/api/layout', { phone: layout('이전 배치'), tablet })).status, 400);
  assert.deepEqual(await request('GET', '/api/layout'), { status: 200, body: { phone, tablet } });
});

test('기존 단일 배치는 읽을 수 있고 첫 저장에서 현재 기기 배치로 승계한다', async (t) => {
  const { request, layoutPath } = loadServer(t);
  const saved = layout('기존');
  fs.mkdirSync(path.dirname(layoutPath));
  fs.writeFileSync(layoutPath, JSON.stringify(saved));
  assert.deepEqual(await request('GET', '/api/layout'), { status: 200, body: saved });
  const tablet = layout('수정');
  assert.equal((await request('PUT', '/api/layout', { tablet })).status, 200);
  assert.deepEqual(await request('GET', '/api/layout'), { status: 200, body: { tablet } });
});
