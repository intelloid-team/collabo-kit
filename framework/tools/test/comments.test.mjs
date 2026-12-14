import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryGitHub, parseFrontmatter } from '../lib.mjs';
import { processEvent, reconcile, commitAndPush, parseCommand } from '../comments.mjs';
import { lintRange } from '../lint.mjs';
import { CONFIG, baseRepo, tempDir, write, read, commit, g, task, addendum, plan } from './helpers.mjs';

const OLD = '20261024T010000Z';
const NEW = '20261024T020000Z';
const NEW_PLAN = `agents/common/task-0037-plan-claude-${NEW}.md`;
const BODY = '<!-- collabo:task=task-0037 sha= events= -->\n본문';
const NOW = new Date('2026-10-24T03:00:00Z');

function setup() {
  const repo = baseRepo({ bare: true });
  write(repo.root, 'tasks/task-0037-pilot.md', task('task-0037', { owner: 'lee', approver: 'kim', products: ['alpha'] }));
  write(repo.root, 'tasks/NEXT_ID', '0038\nlast: task-0037-pilot.md\n');
  write(repo.root, `agents/common/task-0037-plan-claude-${OLD}.md`, plan('task-0037', OLD, {
    created_at: '2026-10-24T10:00:00+09:00', approval_status: 'revision_requested', approved_by: 'kim', approved_at: '2026-10-24T10:30:00+09:00',
  }));
  write(repo.root, NEW_PLAN, plan('task-0037', NEW, { created_at: '2026-10-24T11:00:00+09:00' }));
  commit(repo.root, 'task-0037 plans\n\nCollabo-Override: 시험 준비');
  g(repo.root, 'push', '-q', 'origin', 'main');
  repo.start = g(repo.root, 'rev-parse', 'HEAD').trim();
  return repo;
}

let nextId = 5000;
function event(login, body, { action = 'created', issueBody = BODY, type = 'User' } = {}) {
  const id = nextId++;
  return {
    action,
    issue: { number: 7, body: issueBody, labels: [{ name: 'collabo' }] },
    comment: {
      id, body, user: { login, type }, html_url: `https://github.com/example-org/collabo/issues/7#issuecomment-${id}`,
      created_at: '2026-10-24T02:00:00Z', updated_at: action === 'edited' ? '2026-10-24T02:30:00Z' : '2026-10-24T02:00:00Z',
    },
  };
}

const client = () => new MemoryGitHub({ issues: [{ number: 7, body: BODY, labels: [{ name: 'collabo' }] }] });
const originShow = (repo, rel) => g(repo.origin, 'show', `main:${rel}`);
const replies = (gh) => (gh.comments[7] || []).map((c) => c.body);

test('명령 첫 줄 해석', () => {
  assert.deepEqual(parseCommand(`/approve plan-${NEW}\n좋습니다`), { verb: 'approve', planId: `plan-${NEW}`, reason: '' });
  assert.deepEqual(parseCommand(`/revise plan-${NEW} 시험 범위 추가`), { verb: 'revise', planId: `plan-${NEW}`, reason: '시험 범위 추가' });
  assert.equal(parseCommand(`승인합니다 /approve plan-${NEW}`), null);
  assert.deepEqual(parseCommand('/claim\n제가 하겠습니다'), { verb: 'claim' });
  assert.deepEqual(parseCommand('/claim 제가 합니다'), { verb: 'claim' });
  assert.equal(parseCommand('/claimed'), null);
});

test('/claim은 담당 미정 task를 맡고, 이미 담당이 있거나 미등록 계정이면 처리하지 않는다', async () => {
  const repo = setup();
  write(repo.root, 'tasks/task-0038-open.md', task('task-0038', { owner: 'unassigned', approver: 'kim', products: ['alpha'] }));
  write(repo.root, 'tasks/task-0038-addendum-01-more.md', addendum('task-0038-addendum-01', { title: '추가 범위' }));
  write(repo.root, 'tasks/NEXT_ID', '0039\nlast: task-0038-open.md\n');
  commit(repo.root, 'open tasks');
  g(repo.root, 'push', '-q', 'origin', 'main');
  const start = g(repo.root, 'rev-parse', 'HEAD').trim();
  const gh = client();
  const on = (id) => ({ issueBody: `<!-- collabo:task=${id} sha= events= -->\n본문` });
  const run = (login, body, id) => processEvent({ event: event(login, body, on(id)), repoRoot: repo.root, config: CONFIG, client: gh, now: NOW });
  const added = await run('kim-gh', '/claim', 'task-0038-addendum-01');
  assert.ok(added.sha);
  assert.match(originShow(repo, 'tasks/task-0038-addendum-01-more.md'), /^owner: kim$/m, '부모를 따라 미정이던 addendum에 owner를 넣는다');
  await run('lee-gh', '/claim\n제가 맡겠습니다', 'task-0038');
  assert.match(originShow(repo, 'tasks/task-0038-open.md'), /^owner: lee$/m);
  assert.match(g(repo.origin, 'log', '-1', '--format=%s%n%b', 'main'), /^claim: task-0038 → lee[\s\S]*담당: lee/);
  await run('kim-gh', '/claim', 'task-0038');
  const outsider = await run('stranger', '/claim', 'task-0038-addendum-01');
  assert.match(outsider.skipped, /people에 없는 계정\(@stranger\)/);
  const texts = replies(gh);
  assert.equal(texts.length, 3, 'people에 없는 계정에는 답하지 않는다');
  assert.match(texts[0], /처리됨: 담당 \*\*kim\*\*/);
  assert.match(texts[1], /처리됨: 담당 \*\*홍길동\(lee\)\*\*/);
  assert.match(texts[2], /이미 담당자가 있습니다: 홍길동\(lee\)/);
  assert.equal(lintRange(repo.origin, start, 'main', CONFIG).errors.length, 0);
});

test('사람 댓글을 threads에 원문 그대로 추가하고 같은 이벤트는 다시 쓰지 않는다', async () => {
  const repo = setup();
  const gh = client();
  const e = event('lee-gh', '확인했습니다.\n- A-01: 항목은 보존됩니다');
  const first = await processEvent({ event: e, repoRoot: repo.root, config: CONFIG, client: gh, now: NOW });
  assert.ok(first.sha);
  const thread = originShow(repo, 'threads/task-0037.md');
  assert.match(thread, /^# task-0037 댓글 기록/);
  assert.match(thread, /### 2026-10-24 11:00 KST · 홍길동\(lee\) \(@lee-gh\) · \[원문\]/);
  assert.match(thread, /확인했습니다\.\n- A-01: 항목은 보존됩니다\n$/);
  const again = await processEvent({ event: e, repoRoot: repo.root, config: CONFIG, client: gh, now: NOW });
  assert.equal(again.sha, null);
  const edited = await processEvent({ event: { ...e, action: 'edited', comment: { ...e.comment, body: '고친 내용', updated_at: '2026-10-24T02:30:00Z' } }, repoRoot: repo.root, config: CONFIG, client: gh, now: NOW });
  assert.ok(edited.sha);
  assert.match(originShow(repo, 'threads/task-0037.md'), /11:30 KST · 홍길동\(lee\) \(@lee-gh\) · 수정본[\s\S]*고친 내용/);
  assert.deepEqual(replies(gh), [], '일반 댓글에는 답하지 않는다');
  assert.equal(lintRange(repo.origin, repo.start, 'main', CONFIG).errors.length, 0);
});

test('승인자가 아니거나 최신·대기 계획이 아니면 승인하지 않고 이유를 답한다', async () => {
  const repo = setup();
  const gh = client();
  const run = (login, body) => processEvent({ event: event(login, body), repoRoot: repo.root, config: CONFIG, client: gh, now: NOW });
  await run('lee-gh', `/approve plan-${NEW}`);
  const outsider = await run('stranger', `/approve plan-${NEW}`);
  await run('kim-gh', `/approve plan-${OLD}`);
  await run('kim-gh', '/approve plan-20991231T000000Z');
  await run('kim-gh', `/revise plan-${NEW}`);
  assert.match(outsider.skipped, /people에 없는 계정\(@stranger\)/);
  const texts = replies(gh);
  assert.equal(texts.length, 4, 'people에 없는 계정에는 답하지 않는다');
  assert.match(texts[0], /task-0037의 승인자가 아닙니다: 홍길동\(lee\)/);
  assert.match(texts[0], /승인을 맡기려면 현재 승인자가 요청서의 `approver`를 바꿔 기록합니다\(댓글만으로는 위임되지 않습니다\)/, '거절 답글이 위임 방법을 안내한다');
  assert.match(texts[1], new RegExp(`plan-${OLD}\`는 최신 계획이 아닙니다`));
  assert.match(texts[2], /계획이 없습니다/);
  assert.match(texts[3], /사유를 같은 줄에/);
  assert.equal(parseFrontmatter(originShow(repo, NEW_PLAN)).data.approval_status, 'pending');
  assert.equal((originShow(repo, 'threads/task-0037.md').match(/<!-- collabo:comment=/g) || []).length, 4, '명령 댓글도 대화로 기록된다(people에 없는 계정은 빼고)');
});

test('위임을 요청서 approver에 기록하기 전에는 거절하고, 기록한 뒤에는 위임받은 계정의 /approve가 승인 3필드를 기록한다', async () => {
  const repo = setup();
  const gh = client();
  const run = (login, body) => processEvent({ event: event(login, body), repoRoot: repo.root, config: CONFIG, client: gh, now: NOW });
  const refused = await run('lee-gh', `/approve plan-${NEW}`);
  assert.equal(refused.decision.ok, false);
  assert.match(replies(gh)[0], /task-0037의 승인자가 아닙니다.*요청서의 `approver`를 바꿔 기록합니다/);
  assert.equal(parseFrontmatter(originShow(repo, NEW_PLAN)).data.approval_status, 'pending', '댓글만으로는 위임되지 않는다');
  write(repo.root, 'tasks/task-0037-pilot.md', task('task-0037', { owner: 'lee', approver: 'lee', products: ['alpha'] }));
  commit(repo.root, 'task-0037 요청서: 승인자를 lee로 지정');
  g(repo.root, 'push', '-q', 'origin', 'main');
  const granted = await run('lee-gh', `/approve plan-${NEW}`);
  assert.equal(granted.decision.status, 'approved');
  const data = parseFrontmatter(originShow(repo, NEW_PLAN)).data;
  assert.deepEqual([data.approval_status, data.approved_by], ['approved', 'lee']);
  assert.match(replies(gh)[1], /처리됨: `plan-20261024T020000Z` → \*\*승인\*\*/);
  assert.equal(lintRange(repo.origin, repo.start, 'main', CONFIG).errors.length, 0, '위임 기록과 승인 기록 모두 검사를 통과한다');
});

test('승인자의 /approve는 승인 3필드만 바꿔 push 하고, 두 번째 명령은 이미 처리됐다고 답한다', async () => {
  const repo = setup();
  const gh = client();
  const outcome = await processEvent({ event: event('kim-gh', `/approve plan-${NEW}`), repoRoot: repo.root, config: CONFIG, client: gh, now: NOW });
  assert.equal(outcome.decision.status, 'approved');
  const data = parseFrontmatter(originShow(repo, NEW_PLAN)).data;
  assert.deepEqual([data.approval_status, data.approved_by, data.approved_at], ['approved', 'kim', '2026-10-24T12:00:00+09:00']);
  assert.match(originShow(repo, NEW_PLAN), /approval_status: approved        # pending \| approved/);
  assert.match(g(repo.origin, 'log', '-1', '--format=%s%n%b', 'main'), /^approve: task-0037 plan-20261024T020000Z → approved[\s\S]*결정: kim/);
  assert.match(replies(gh)[0], /처리됨: `plan-20261024T020000Z` → \*\*승인\*\*/);
  assert.equal(lintRange(repo.origin, repo.start, 'main', CONFIG).errors.length, 0);
  await processEvent({ event: event('kim-gh', `/reject plan-${NEW} 다시 봄`), repoRoot: repo.root, config: CONFIG, client: gh, now: NOW });
  assert.match(replies(gh)[1], /이미 approved 상태입니다/);
});

test('/revise는 사유와 함께 revision_requested로 기록한다', async () => {
  const repo = setup();
  const gh = client();
  await processEvent({ event: event('kim-gh', `/revise plan-${NEW} 시험에 통합 시험 단계를 추가`), repoRoot: repo.root, config: CONFIG, client: gh, now: NOW });
  assert.equal(parseFrontmatter(originShow(repo, NEW_PLAN)).data.approval_status, 'revision_requested');
  assert.match(originShow(repo, 'threads/task-0037.md'), /시험에 통합 시험 단계를 추가/);
});

test('자동 댓글·다른 Issue·PR 댓글은 건너뛴다', async () => {
  const repo = setup();
  const gh = client();
  const skip = async (e) => (await processEvent({ event: e, repoRoot: repo.root, config: CONFIG, client: gh, now: NOW })).skipped;
  assert.equal(await skip(event('github-actions[bot]', '알림', { type: 'Bot' })), '자동 댓글');
  assert.equal(await skip(event('kim-gh', '<!-- collabo:reply -->\n처리됨')), '자동 댓글');
  assert.equal(await skip(event('kim-gh', '안녕', { issueBody: '일반 Issue' })), 'collabo Issue가 아님');
  const forged = event('kim-gh', `/approve plan-${NEW}`);
  forged.issue.labels = []; // 표시를 흉내 낸 남의 Issue: collabo 라벨이 없다
  assert.equal(await skip(forged), 'collabo Issue가 아님');
  assert.equal(parseFrontmatter(originShow(repo, NEW_PLAN)).data.approval_status, 'pending');
  const pr = event('kim-gh', '리뷰');
  pr.issue.pull_request = {};
  assert.equal(await skip(pr), 'Issue 댓글이 아님');
});

test('people에 없는 계정의 댓글은 기록·명령 처리·답 댓글을 하지 않는다(공개 저장소 대비)', async () => {
  const repo = setup();
  const gh = client();
  const before = g(repo.origin, 'rev-parse', 'main').trim();
  for (const body of ['광고 댓글', `/approve plan-${NEW}`, '/claim']) {
    const outcome = await processEvent({ event: event('stranger', body), repoRoot: repo.root, config: CONFIG, client: gh, now: NOW });
    assert.equal(outcome.skipped, 'people에 없는 계정(@stranger) — 기록·명령 처리 안 함');
  }
  // 승인자의 사람 ID(kim)·이메일과 같은 이름의 계정도 people 밖이다. 사람은 github 값(kim-gh)으로만 찾는다.
  for (const login of ['kim', 'KIM', 'park', 'kim@example.com']) {
    const outcome = await processEvent({ event: event(login, `/approve plan-${NEW}`), repoRoot: repo.root, config: CONFIG, client: gh, now: NOW });
    assert.equal(outcome.skipped, `people에 없는 계정(@${login}) — 기록·명령 처리 안 함`);
  }
  assert.equal(g(repo.origin, 'rev-parse', 'main').trim(), before, 'commit이 생기지 않는다');
  assert.deepEqual(replies(gh), []);
  assert.equal(parseFrontmatter(originShow(repo, NEW_PLAN)).data.approval_status, 'pending');
});

test('push가 밀리면 최신 origin 위에 다시 적용한다', async () => {
  const repo = setup();
  const other = tempDir('collabo-other-');
  g(other, 'clone', '-q', repo.origin, '.');
  g(other, 'config', 'core.autocrlf', 'false');
  let calls = 0;
  const outcome = await commitAndPush({
    repoRoot: repo.root, config: CONFIG,
    apply: () => {
      calls++;
      if (calls === 1) {
        write(other, 'threads/task-0036.md', '# task-0036 댓글 기록\n');
        commit(other, 'competing');
        g(other, 'push', '-q', 'origin', 'main');
      }
      write(repo.root, 'threads/task-0037.md', `# task-0037 댓글 기록\n\n시도 ${calls}\n`);
      return { message: 'threads: 시험', paths: ['threads/task-0037.md'] };
    },
  });
  assert.equal(calls, 2);
  assert.ok(outcome.sha);
  assert.match(originShow(repo, 'threads/task-0036.md'), /task-0036/);
  assert.match(originShow(repo, 'threads/task-0037.md'), /시도 2/);
});

test('자체 검사에 걸리는 변경은 push 하지 않고 미반영 라벨을 붙인다', async () => {
  const repo = setup();
  write(repo.root, 'threads/task-0037.md', '# task-0037 댓글 기록\n\n옛 기록\n');
  commit(repo.root, 'thread');
  g(repo.root, 'push', '-q', 'origin', 'main');
  const gh = client();
  const broken = async ({ apply, ...rest }) => commitAndPush({
    ...rest,
    apply: () => {
      const change = apply();
      write(repo.root, 'threads/task-0037.md', '# 덮어씀\n');
      return change;
    },
  });
  await assert.rejects(processEvent({ event: event('lee-gh', '댓글'), repoRoot: repo.root, config: CONFIG, client: gh, now: NOW, push: broken }), /자체 검사 실패/);
  assert.ok(gh.issues[0].labels.some((l) => l.name === '미반영'));
  assert.match(originShow(repo, 'threads/task-0037.md'), /옛 기록/);
});

test('재처리는 빠진 people 댓글만 기록하고(people 밖은 건수만 로그) 미반영 라벨을 뗀다', async () => {
  const repo = setup();
  const known = event('lee-gh', '이미 기록됨');
  const gh = client();
  await processEvent({ event: known, repoRoot: repo.root, config: CONFIG, client: gh, now: NOW });
  gh.issues[0].labels.push({ name: '미반영' });
  gh.comments[7] = [known.comment, event('kim-gh', '놓친 댓글').comment, event('stranger', '모르는 계정 댓글').comment,
    { id: 1, body: '<!-- collabo:event=state:000000000000 -->', user: { login: 'bot', type: 'Bot' } }];
  const logs = [];
  const added = await reconcile({ repoRoot: repo.root, config: CONFIG, client: gh, log: (line) => logs.push(line) });
  assert.equal(added, 1);
  assert.deepEqual(logs, ['댓글 재처리: 1건 기록', 'people에 없는 계정의 댓글 1건은 기록하지 않음: @stranger(1)']);
  const thread = originShow(repo, 'threads/task-0037.md');
  assert.equal((thread.match(/이미 기록됨/g) || []).length, 1);
  assert.match(thread, /놓친 댓글/);
  assert.doesNotMatch(thread, /모르는 계정 댓글/);
  assert.ok(!gh.issues[0].labels.some((l) => l.name === '미반영'));
  assert.ok(read(repo.root, 'threads/task-0037.md').includes('놓친 댓글'));
});
