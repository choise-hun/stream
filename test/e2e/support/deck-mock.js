// 버튼판 화면용 가짜 에이전트 API (V1-D1). mock-app의 routes 옵션으로 건다.
// 요청을 calls에 기록하고, o.reply가 특정 요청의 응답({ status, body, delay })을 바꾼다.
'use strict';
const { json } = require('./mock-app');

const PID = '00000000-0000-4000-8000-0000000000a1';
const uuidN = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const CMDS = [
  { cid: 'transport.play', adapter: 'studio-one', name: '재생 / 정지', vendor: '', format: '', available: true, needsConfirm: false },
  { cid: 'transport.record', adapter: 'studio-one', name: '녹음', vendor: '', format: '', available: true, needsConfirm: false },
  { cid: 'mixer.open', adapter: 'studio-one', name: '믹서 열기', vendor: '', format: '', available: false, needsConfirm: false },
  { cid: 'vscode.sync-config', adapter: 'vscode', name: 'config 저장', vendor: '', format: '', available: true, needsConfirm: true },
];

const cmd = (id, label, cid) => ({ id, label, action: { type: 'command', cid, repoId: null } });
const LONG = 'A Very Long Button Label That Must Never Break The Key Layout On Narrow Screens';

function page(n, slots) { return { id: `p${n}`, name: `${n}페이지`, slots }; }

function layoutOf(cols, rows, { pages = 3, empty = false } = {}) {
  const list = [];
  for (let n = 1; n <= pages; n++) {
    const slots = [];
    if (!empty && n === 1) {
      slots.push(cmd('b1', '재생 / 정지', 'transport.play'), cmd('b2', LONG, 'transport.record'), cmd('b3', '', 'mixer.open'),
        { id: 'b4', label: '믹싱', action: { type: 'folder', folderId: 'f1' } }, { id: 'b5', label: '타이머', action: { type: 'timer', seconds: 60 } },
        { id: 'b6', label: '', action: { type: 'website', url: 'https://example.com/' } }, cmd('b7', '', 'transport.record'));
    } else if (!empty) slots.push(cmd(`b${n}0`, `${n}페이지 키`, 'transport.play'));
    list.push(page(n, slots));
  }
  return { revision: 3, cols, rows, pages: list, folders: [{ id: 'f1', name: '믹싱', slots: [] }] };
}

function profileOf({ adapter = 'studio-one', name = 'Studio One', pages = 3, empty = false } = {}) {
  return {
    schemaVersion: 1, id: PID, name, adapter,
    layouts: { phone: layoutOf(4, 6, { pages, empty }), tablet: layoutOf(8, 4, { pages, empty }), desktop: layoutOf(8, 4, { pages, empty }) },
  };
}

/**
 * @param {object} [o]
 * @param {boolean} [o.paired=true]
 * @param {object} [o.profile] profileOf()의 결과를 바꾼 것
 * @param {Array} [o.profiles] 목록 응답(기본: 프로파일 1개)
 * @param {Array} [o.commands] 명령 목록(기본 CMDS 중 adapter가 같은 것)
 * @param {(req: {method: string, path: string, body: any, n: number}) => (undefined|{status?: number, body?: object, delay?: number, gate?: Promise, abort?: boolean})} [o.reply]
 *   n은 같은 경로의 몇 번째 요청인지(1부터). undefined면 기본 응답
 */
function deckRoutes(o = {}) {
  const calls = [];
  const counts = new Map();
  const state = { paired: o.paired !== false, abort: false };
  const profile = o.profile || profileOf();

  const handler = async (route, request) => {
    const url = new URL(request.url());
    const method = request.method();
    let body;
    try { body = request.postDataJSON(); } catch { body = undefined; }
    const path = url.pathname;
    const key = `${method} ${path.replace(/\/runs\/.+/, '/runs/:id')}`;
    const n = (counts.get(key) || 0) + 1;
    counts.set(key, n);
    calls.push({ method, path: path + url.search, body, n });
    if (state.abort) return route.abort('connectionrefused');

    let r = o.reply && o.reply({ method, path, body, n });
    if (!r) {
      const pub = path === '/api/v1/status' || (method === 'POST' && path === '/api/v1/pair');
      if (!pub && !state.paired) r = { status: 401, body: { ok: false, error: 'PC에 연결되지 않았습니다', code: 'NOT_PAIRED' } };
      else if (path === '/api/v1/status') r = { body: { ok: true, paired: state.paired, apiVersion: 1 } };
      else if (method === 'POST' && path === '/api/v1/pair') { state.paired = true; r = { body: { ok: true, deviceId: uuidN(9) } }; }
      else if (path === '/api/v1/profiles') r = { body: { ok: true, profiles: o.profiles || [{ id: profile.id, name: profile.name, adapter: profile.adapter }] } };
      else if (path === `/api/v1/profiles/${profile.id}`) r = { body: { ok: true, profile } };
      else if (path === '/api/v1/commands') r = { body: { ok: true, commands: o.commands || CMDS.filter((c) => c.adapter === url.searchParams.get('adapter')) } };
      else if (path === '/api/v1/repos') r = { body: { ok: true, repos: [{ repoId: 'config', name: 'config' }] } };
      else if (method === 'POST' && path === '/api/v1/press') r = { body: { ok: true, state: null } };
      else if (method === 'PUT' && /^\/api\/v1\/profiles\/[^/]+\/layouts\/[a-z]+$/.test(path)) r = { body: { ok: true, revision: body.baseRevision + 1 } };
      else if (method === 'GET' && path === '/api/v1/devices') r = { body: { ok: true, devices: [{ id: uuidN(9), name: 'Mac', lastSeenAt: '2026-12-11T00:00:00.000Z', current: true }, { id: uuidN(8), name: 'iPad', lastSeenAt: '2026-12-10T00:00:00.000Z', current: false }] } };
      else if (method === 'DELETE' && path.startsWith('/api/v1/devices/')) r = { body: { ok: true } };
      else if (method === 'POST' && path === '/api/v1/pairing-codes') r = { status: 201, body: { ok: true, code: '482913', expiresAt: '2026-12-11T00:10:00.000Z' } };
      else r = { status: 404, body: { ok: false, error: '없는 경로입니다', code: 'NOT_FOUND' } };
    }
    if (r.delay) await new Promise((res) => setTimeout(res, r.delay));
    if (r.gate) await r.gate; // 시험이 풀어 줄 때까지 응답을 붙잡는다
    if (r.abort) return route.abort('connectionrefused');
    return json(route, r.body || {}, r.status || 200);
  };
  return { routes: [[(url) => url.pathname.startsWith('/api/v1/'), handler]], calls, state, profile };
}

module.exports = { deckRoutes, profileOf, layoutOf, CMDS, PID, uuidN };
