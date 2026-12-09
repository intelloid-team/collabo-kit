import test from 'node:test';
import assert from 'node:assert/strict';
import { GitHub, RETRY_DEFAULTS, backoffDelay, parseRetryAfter } from '../lib.mjs';

const API = 'https://api.example.test';
const res = (status, body = '{}', headers = {}) => new Response(body, { status, headers });
// Node fetch가 연결 실패·재설정에 던지는 오류와 같은 모양
const networkError = (code) => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(code), { code }) });
// 응답은 왔는데 본문을 읽다 끊긴 경우
const bodyCut = () => ({
  ok: true,
  status: 200,
  headers: new Headers(),
  text: async () => { throw Object.assign(new TypeError('terminated'), { cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }) }); },
});

// 준비한 응답(또는 던질 오류)을 차례로 돌려주는 가짜 fetch. 대기는 기록만 하고 실제로 기다리지 않는다.
function fixture(steps, options = {}) {
  const queue = [...steps];
  const calls = [];
  const sleeps = [];
  const retries = [];
  const github = new GitHub({
    token: 'test-token', repository: 'example-org/collabo', api: API, random: () => 0,
    sleep: async (ms) => { sleeps.push(ms); },
    onRetry: (info) => retries.push(info),
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init.method });
      const step = queue.shift();
      assert.ok(step, '준비한 응답보다 요청이 많다');
      if (step instanceof Error) throw step;
      return step;
    },
    ...options,
  });
  return { github, calls, sleeps, retries };
}

async function failure(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return assert.fail('실패해야 하는데 성공했다');
}

test('재시도 기본값: 2초에서 시작해 2배씩, 4번까지, 대기는 60초를 넘지 않는다', () => {
  assert.deepEqual({ ...RETRY_DEFAULTS }, { retries: 4, baseMs: 2000, maxMs: 60000, jitter: 0.25 });
  assert.deepEqual([0, 1, 2, 3].map((n) => backoffDelay(n, RETRY_DEFAULTS, () => 0)), [2000, 4000, 8000, 16000]);
  // 지터는 계산한 대기의 최대 25%까지 더한다
  assert.deepEqual([0, 1, 2, 3].map((n) => backoffDelay(n, RETRY_DEFAULTS, () => 1)), [2500, 5000, 10000, 20000]);
  // 상한: 재시도를 늘려도 60초 넘게 기다리지 않는다(지터를 더한 값도 포함)
  assert.equal(backoffDelay(5, RETRY_DEFAULTS, () => 0), 60000);
  assert.equal(backoffDelay(12, RETRY_DEFAULTS, () => 1), 60000);
});

test('Retry-After: 초·HTTP 날짜를 읽고, 없거나 읽을 수 없으면 null', () => {
  assert.equal(parseRetryAfter('7'), 7000);
  assert.equal(parseRetryAfter(' 0 '), 0);
  assert.equal(parseRetryAfter('Wed, 21 Oct 2026 07:28:30 GMT', Date.parse('Wed, 21 Oct 2026 07:28:00 GMT')), 30000);
  assert.equal(parseRetryAfter('Wed, 21 Oct 2026 07:28:00 GMT', Date.parse('Wed, 21 Oct 2026 07:29:00 GMT')), 0);
  for (const value of [null, undefined, '', '   ', '곧', '-5']) assert.equal(parseRetryAfter(value), null, String(value));
});

test('읽기(GET): 서버 오류 뒤 다시 보내 성공하면 결과를 돌려준다', async () => {
  const { github, calls, sleeps, retries } = fixture([res(502, '{"message":"Server Error"}'), res(200, '[1,2]')]);
  const { data } = await github.request('GET', '/x');
  assert.deepEqual(data, [1, 2]);
  assert.deepEqual(calls, [{ url: `${API}/x`, method: 'GET' }, { url: `${API}/x`, method: 'GET' }]);
  assert.deepEqual(sleeps, [2000]);
  assert.equal(retries.length, 1);
  assert.deepEqual({ ...retries[0], reason: undefined }, { method: 'GET', url: '/x', attempt: 1, retries: 4, waitMs: 2000, reason: undefined });
  assert.match(retries[0].reason, /^502 /);
});

test('읽기(GET): 대기가 2배씩 늘어난다(2→4→8→16초), 지터를 더하면 최대 25%', async () => {
  const failures = () => [res(502), res(503), res(504), res(500), res(200, '{"ok":true}')];
  const plain = fixture(failures());
  assert.deepEqual((await plain.github.request('GET', '/x')).data, { ok: true });
  assert.deepEqual(plain.sleeps, [2000, 4000, 8000, 16000]);
  assert.deepEqual(plain.retries.map((r) => r.attempt), [1, 2, 3, 4]);
  const jittered = fixture(failures(), { random: () => 1 });
  await jittered.github.request('GET', '/x');
  assert.deepEqual(jittered.sleeps, [2500, 5000, 10000, 20000]);
});

test('읽기(GET): 재시도를 다 쓰면 마지막 오류를 알린다(→ 상태 형식은 그대로)', async () => {
  const { github, calls, sleeps } = fixture([res(502, 'a'), res(502, 'b'), res(502, 'c'), res(502, 'd'), res(502, '{"message":"Server Error"}')]);
  const error = await failure(github.request('GET', '/x'));
  assert.match(error.message, /^GET \/x → 502 \{"message":"Server Error"\} \(4회 재시도 뒤에도 실패\)$/);
  assert.equal(calls.length, 5);
  assert.equal(sleeps.length, 4);
});

test('쓰기(POST·PATCH·DELETE)는 서버 오류에도 재시도하지 않는다 — 중복 생성을 막는다', async () => {
  for (const method of ['POST', 'PATCH', 'DELETE']) {
    const { github, calls, sleeps } = fixture([res(502, '{"message":"Server Error"}'), res(200, '{}')]);
    const error = await failure(github.request(method, '/x', method === 'DELETE' ? undefined : { a: 1 }));
    assert.match(error.message, new RegExp(`^${method} /x → 502 `), method);
    assert.doesNotMatch(error.message, /재시도/);
    assert.equal(calls.length, 1, method);
    assert.deepEqual(sleeps, [], method);
  }
  // 네트워크 오류도 마찬가지다: 요청이 서버에서 처리됐는지 알 수 없다
  const post = fixture([networkError('ECONNRESET'), res(201, '{}')]);
  await failure(post.github.request('POST', '/x', { a: 1 }));
  assert.equal(post.calls.length, 1);
});

test('요청 자체의 오류(401·404·422)는 읽기라도 재시도하지 않는다', async () => {
  for (const status of [400, 401, 404, 410, 422]) {
    const { github, calls } = fixture([res(status), res(200)]);
    const error = await failure(github.request('GET', '/x'));
    assert.match(error.message, new RegExp(`→ ${status}`));
    assert.equal(calls.length, 1, String(status));
  }
});

test('429·403(2차 속도 제한)은 Retry-After가 있으면 알려 준 만큼 기다리고, 상한보다 길면 기다리지 않는다', async () => {
  const asked = fixture([res(429, '{}', { 'retry-after': '7' }), res(403, '{}', { 'retry-after': '3' }), res(200, '[]')]);
  await asked.github.request('GET', '/x');
  assert.deepEqual(asked.sleeps, [7000, 3000]);

  const withoutHeader = fixture([res(429), res(200, '[]')]);
  await withoutHeader.github.request('GET', '/x');
  assert.deepEqual(withoutHeader.sleeps, [2000]);

  // 1차 속도 제한 등 Retry-After 없는 403은 곧 풀리지 않으므로 재시도하지 않는다
  const plain403 = fixture([res(403, '{"message":"rate limit"}'), res(200)]);
  assert.match((await failure(plain403.github.request('GET', '/x'))).message, /→ 403/);
  assert.equal(plain403.calls.length, 1);

  const tooLong = fixture([res(429, '{}', { 'retry-after': '120' }), res(200)]);
  assert.match((await failure(tooLong.github.request('GET', '/x'))).message, /→ 429/);
  assert.equal(tooLong.calls.length, 1);
  assert.deepEqual(tooLong.sleeps, []);
});

test('네트워크 오류(연결 재설정·DNS 등)는 읽기에서 재시도하고, 계속되면 원인과 함께 알린다', async () => {
  const recovers = fixture([networkError('ECONNRESET'), networkError('ETIMEDOUT'), res(200, '{"ok":true}')]);
  assert.deepEqual((await recovers.github.request('GET', '/x')).data, { ok: true });
  assert.deepEqual(recovers.sleeps, [2000, 4000]);
  assert.match(recovers.retries[0].reason, /^네트워크 오류\(ECONNRESET\)$/);

  const last = networkError('ECONNRESET');
  const steps = [networkError('ECONNRESET'), networkError('ECONNRESET'), networkError('ECONNRESET'), networkError('ECONNRESET'), last];
  const down = fixture(steps);
  const error = await failure(down.github.request('GET', '/x'));
  assert.equal(error.message, 'GET /x → 네트워크 오류(ECONNRESET) (4회 재시도 뒤에도 실패)');
  assert.equal(error.cause, last);
  assert.equal(down.calls.length, 5);

  // 원인 코드가 없으면 오류 메시지를 쓴다
  const bare = fixture([new TypeError('fetch failed')], { retry: { retries: 0 } });
  assert.equal((await failure(bare.github.request('GET', '/x'))).message, 'GET /x → 네트워크 오류(fetch failed)');
});

test('응답은 왔는데 본문을 읽다 끊기면 성공으로 보지 않고 다시 요청한다', async () => {
  const { github, calls } = fixture([bodyCut(), res(200, '{"a":1}')]);
  assert.deepEqual((await github.request('GET', '/x')).data, { a: 1 });
  assert.equal(calls.length, 2);
});

test('다시 해도 같은 예외(주소 형식 오류, 응답 해석 실패)는 재시도하지 않고 그대로 던진다', async () => {
  const badUrl = fixture([new TypeError('Failed to parse URL from nope')]);
  const error = await failure(badUrl.github.request('GET', '/x'));
  assert.equal(error.message, 'Failed to parse URL from nope');
  assert.equal(badUrl.calls.length, 1);

  const badJson = fixture([res(200, 'not json'), res(200, '{}')]);
  assert.ok((await failure(badJson.github.request('GET', '/x'))) instanceof SyntaxError);
  assert.equal(badJson.calls.length, 1);
});

test('paginate: 쪽마다 따로 재시도하고, 이미 받은 쪽은 다시 받지 않는다', async () => {
  const next = { link: `<${API}/p2>; rel="next"` };
  const { github, calls, sleeps } = fixture([res(200, '[1,2]', next), res(502), res(200, '[3]')]);
  assert.deepEqual(await github.paginate('/x'), [1, 2, 3]);
  assert.deepEqual(calls.map((c) => c.url), [`${API}/x?per_page=100`, `${API}/p2`, `${API}/p2`]);
  assert.deepEqual(sleeps, [2000]);
});

test('retry 설정: retries 0이면 재시도하지 않고, 일부만 바꿔도 나머지는 기본값이다', async () => {
  const off = fixture([res(502), res(200)], { retry: { retries: 0 } });
  assert.match((await failure(off.github.request('GET', '/x'))).message, /^GET \/x → 502 /);
  assert.equal(off.calls.length, 1);

  const fast = fixture([res(502), res(502), res(200, '{}')], { retry: { baseMs: 10 } });
  await fast.github.request('GET', '/x');
  assert.deepEqual(fast.sleeps, [10, 20]);
  assert.equal(fast.github.retry.retries, 4);
});

test('removeLabel: 라벨이 이미 없으면(404) 넘어가고, 서버 오류는 재시도 없이 알린다', async () => {
  const gone = fixture([res(404, '{"message":"Label does not exist"}')]);
  await gone.github.removeLabel(7, '미반영');
  assert.deepEqual(gone.calls, [{ url: `${API}/repos/example-org/collabo/issues/7/labels/${encodeURIComponent('미반영')}`, method: 'DELETE' }]);

  const broken = fixture([res(502), res(200)]);
  assert.match((await failure(broken.github.removeLabel(7, '미반영'))).message, /→ 502/);
  assert.equal(broken.calls.length, 1);
});

test('재시도 알림: Actions에서는 노란 주석(::warning)으로, 로컬에서는 오류 출력(stderr)으로 남긴다', async (t) => {
  const saved = process.env.GITHUB_ACTIONS;
  t.after(() => {
    if (saved === undefined) delete process.env.GITHUB_ACTIONS;
    else process.env.GITHUB_ACTIONS = saved;
  });
  const out = [];
  const err = [];
  t.mock.method(console, 'log', (line) => out.push(line));
  t.mock.method(console, 'error', (line) => err.push(line));
  const steps = () => [res(502, '{"message":"Server Error"}'), res(200, '[]')];

  process.env.GITHUB_ACTIONS = 'true';
  await fixture(steps(), { onRetry: undefined }).github.request('GET', '/x');
  assert.equal(out.length, 1);
  assert.equal(err.length, 0);
  assert.match(out[0], /^::warning title=collabo GitHub API::GitHub API 일시 오류, 2\.0초 뒤 다시 시도\(1\/4\): GET \/x → 502 /);

  delete process.env.GITHUB_ACTIONS;
  await fixture(steps(), { onRetry: undefined }).github.request('GET', '/x');
  assert.equal(out.length, 1);
  assert.equal(err.length, 1);
  assert.match(err[0], /^GitHub API 일시 오류, 2\.0초 뒤 다시 시도\(1\/4\): GET \/x → 502 /);
});
