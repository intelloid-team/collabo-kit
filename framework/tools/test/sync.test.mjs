import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryGitHub } from '../lib.mjs';
import { runSync, parseMarker } from '../sync.mjs';
import { CONFIG, tempDir, write, task, addendum, plan } from './helpers.mjs';

const P = 'collabo/agents/common/';
const T = 'collabo/tasks/';

function row(id, fields) {
  return {
    TaskId: id, ParentTask: id.replace(/-addendum-\d{2}$/, ''), Title: null, Priority: 'P1', DependsOn: [], DependencyState: [],
    CurrentStatus: 'pending', ReportedStatus: 'none', PlanApproval: 'none', RequestPaths: [], PlanPath: null, ResultPath: null,
    AssignedTo: 'claude', Owner: null, Approver: null, Products: [], NextActor: null, NextAction: null, NextSource: null,
    RelatedAddenda: [], OpenAddenda: [], Diagnostics: [], ...fields,
  };
}

function fixture() {
  const root = tempDir();
  write(root, 'tasks/task-0037-pilot.md', task('task-0037', { title: '협업 저장소 시범', owner: 'lee', approver: 'kim', products: ['alpha'] }));
  write(root, 'agents/common/task-0037-plan-claude-20261024T010000Z.md',
    plan('task-0037', '20261024T010000Z', {}, '## 질의사항\n- Q-01 @lee: migration이 항목을 보존하는가?\n- Q-02 @kim: 일정 확인\n\n```md\n- Q-09 @lee: 예시는 무시\n```\n'));
  write(root, 'threads/task-0037.md', '# 기록\n\nA-02: 일정 확정\n');
  write(root, 'tasks/task-0036-addendum-01-extra.md', addendum('task-0036-addendum-01', { heading: '추가 범위 시험' }));
  return root;
}

function status(overrides = {}) {
  return {
    Rows: [
      row('task-0037', {
        Title: '협업 저장소 시범', CurrentStatus: 'awaiting_plan_approval', PlanApproval: 'pending', Owner: 'lee', Approver: 'kim',
        Products: ['alpha'], RequestPaths: [`${T}task-0037-pilot.md`], PlanPath: `${P}task-0037-plan-claude-20261024T010000Z.md`,
        NextSource: `${P}task-0037-plan-claude-20261024T010000Z.md`, ...overrides['task-0037'],
      }),
      row('task-0036-addendum-01', {
        Priority: 'P1', RequestPaths: [`${T}task-0036-addendum-01-extra.md`],
        DependencyState: [{ TaskId: 'task-0030-addendum-04', ResolvedTaskId: 'task-0030-addendum-04', Status: 'unconfirmed' }],
        ...overrides['task-0036-addendum-01'],
      }),
      row('task-0030-addendum-04', { CurrentStatus: 'completed', ReportedStatus: 'completed', ...overrides['task-0030-addendum-04'] }),
      row('task-0038', { Title: '반려된 일', CurrentStatus: 'plan_rejected', Products: ['beta'], Owner: 'lee', Approver: 'kim', ...overrides['task-0038'] }),
      row('task-0039', { Title: '실패한 일', CurrentStatus: 'failed', Products: ['common'], Owner: 'park', Approver: 'kim', ...overrides['task-0039'] }),
      row('task-0040', {
        Title: '맡을 사람을 찾는 일', Owner: 'unassigned', Approver: 'kim', Products: ['alpha'],
        RequestPaths: [`${T}task-0040-open.md`], NextSource: `${T}task-0040-open.md`, ...overrides['task-0040'],
      }),
      row('task-0020', { Title: '범위 밖', CurrentStatus: 'pending' }),
    ],
  };
}

const quiet = () => {};
const sync = (client, root, s = status(), extra = {}) =>
  runSync({ status: s, config: CONFIG, client, repoRoot: root, log: quiet, shaOf: () => 'a'.repeat(40), ancestor: () => null, ...extra });
const issueOf = (client, id) => client.issues.find((i) => parseMarker(i.body).task === id);
const labels = (issue) => issue.labels.map((l) => l.name).sort();

test('범위 안의 task만 Issue로 만들고 라벨·담당·열림 상태를 정한다', async () => {
  const root = fixture();
  const client = new MemoryGitHub();
  const summary = await sync(client, root);
  assert.equal(summary.created, 6);
  assert.equal(issueOf(client, 'task-0020'), undefined);
  const pilot = issueOf(client, 'task-0037');
  assert.equal(pilot.title, '[task-0037] 협업 저장소 시범');
  assert.deepEqual(labels(pilot), ['collabo', '상태:승인 대기', '우선순위:P1', '제품:alpha']);
  assert.deepEqual(pilot.assignees.map((a) => a.login), ['kim-gh']);
  assert.match(pilot.body, /`\/approve plan-20261024T010000Z`/);
  assert.match(pilot.body, /Q-01 → 홍길동\(lee\): migration/);
  assert.doesNotMatch(pilot.body, /Q-02/, 'threads의 A-02로 답한 질문은 열린 질문에서 빠진다');
  assert.doesNotMatch(pilot.body, /Q-09/, '코드 블록 안 예시는 질문이 아니다');
  assert.doesNotMatch(pilot.body, /@lee-gh|@kim-gh/, '본문에는 멘션을 넣지 않는다');
  const waiting = issueOf(client, 'task-0036-addendum-01');
  assert.equal(waiting.title, '[task-0036-addendum-01] 추가 범위 시험');
  assert.deepEqual(waiting.assignees, []);
  assert.match(waiting.body, /선행 작업 완료 대기: task-0030-addendum-04/);
  assert.deepEqual([issueOf(client, 'task-0030-addendum-04').state, issueOf(client, 'task-0030-addendum-04').state_reason], ['closed', 'completed']);
  assert.deepEqual([issueOf(client, 'task-0038').state, issueOf(client, 'task-0038').state_reason], ['closed', 'not_planned']);
  const failed = issueOf(client, 'task-0039');
  assert.equal(failed.state, 'open');
  assert.deepEqual(failed.assignees.map((a) => a.login), ['kim-gh'], 'failed는 승인자 차례');
  const open = issueOf(client, 'task-0040');
  assert.ok(labels(open).includes('담당:미정'));
  assert.deepEqual(open.assignees, []);
  assert.match(open.body, /\| 담당 · 승인 \| 미정 — 댓글 `\/claim`으로 맡기 · kim \|/);
  assert.match(open.body, /\| 다음 행동 \| 맡을 사람 정하기 — Issue 댓글 \/claim \|/);
  assert.ok(!labels(pilot).includes('담당:미정'));
});

test('담당이 정해지면 담당:미정 라벨이 빠지고 owner 차례가 된다', async () => {
  const root = fixture();
  const client = new MemoryGitHub();
  await sync(client, root);
  await sync(client, root, status({ 'task-0040': { Owner: 'lee' } }));
  const claimed = issueOf(client, 'task-0040');
  assert.ok(!labels(claimed).includes('담당:미정'));
  assert.deepEqual(claimed.assignees.map((a) => a.login), ['lee-gh']);
  assert.match(client.comments[claimed.number].at(-1).body, /다음: @lee-gh — 계획 작성·발행/);
});

test('최근 기록을 commit 한 사람을 보여 준다', async () => {
  const root = fixture();
  const client = new MemoryGitHub();
  const authors = { 'agents/common/task-0037-plan-claude-20261024T010000Z.md': { name: 'Gildong', email: 'LEE@example.com' } };
  await sync(client, root, status(), { authorOf: (rel) => authors[rel] || (rel ? { name: '외부 작성자', email: 'x@example.com' } : null) });
  assert.match(issueOf(client, 'task-0037').body, /\| 최근 기록 \| .* KST · 홍길동\(lee\) \|/);
  assert.match(issueOf(client, 'task-0040').body, /KST · 외부 작성자 \|/);
});

test('알림 댓글은 사건마다 한 번, 같은 상태로 다시 돌리면 아무것도 바꾸지 않는다', async () => {
  const root = fixture();
  const client = new MemoryGitHub();
  await sync(client, root);
  const pilot = issueOf(client, 'task-0037');
  const comments = client.comments[pilot.number].map((c) => c.body);
  assert.equal(comments.length, 2, '상태 1건 + 열린 질문 1건');
  assert.match(comments[0], /계획 승인 대기\*\* · 다음: @kim-gh/);
  assert.match(comments[1], /질문 Q-01\*\* → @lee-gh/);
  const before = client.calls.length;
  const again = await sync(client, root);
  assert.equal(again.comments, 0);
  assert.equal(again.updated, 0);
  assert.equal(client.calls.length, before);
});

test('승인되면 새 알림이 가고 담당이 owner로 바뀌며 사람이 단 라벨은 남는다', async () => {
  const root = fixture();
  const client = new MemoryGitHub();
  await sync(client, root);
  const pilot = issueOf(client, 'task-0037');
  pilot.labels.push({ name: '긴급' });
  const next = status({ 'task-0037': { CurrentStatus: 'execution_unconfirmed', PlanApproval: 'approved' } });
  const summary = await sync(client, root, next);
  assert.equal(summary.comments, 1);
  const updated = issueOf(client, 'task-0037');
  assert.deepEqual(updated.assignees.map((a) => a.login), ['lee-gh']);
  assert.deepEqual(labels(updated), ['collabo', '긴급', '상태:진행 중', '우선순위:P1', '제품:alpha']);
  assert.match(client.comments[updated.number].at(-1).body, /진행 중\(승인됨, 결과 전\)\*\* · 다음: @lee-gh — 작업 수행 후 result 발행/);
});

test('본문 기록이 사라져도 댓글의 표시로 중복 알림을 막는다', async () => {
  const root = fixture();
  const client = new MemoryGitHub();
  await sync(client, root);
  const pilot = issueOf(client, 'task-0037');
  pilot.body = pilot.body.replace(/events=[a-z0-9:,]*/, 'events=');
  const summary = await sync(client, root);
  assert.equal(summary.comments, 0);
});

test('더 새 commit 기준으로 갱신된 Issue는 건너뛰고, 사라진 addendum이 열리면 부모를 다시 연다', async () => {
  const root = fixture();
  const client = new MemoryGitHub();
  await sync(client, root);
  const skipped = await sync(client, root, status({ 'task-0037': { CurrentStatus: 'completed' } }), {
    shaOf: () => 'b'.repeat(40), ancestor: (older, newer) => older === 'b'.repeat(40) && newer === 'a'.repeat(40),
  });
  assert.equal(skipped.skipped, 6);
  assert.equal(issueOf(client, 'task-0037').state, 'open');
  await sync(client, root, status({ 'task-0030-addendum-04': { OpenAddenda: ['task-0030-addendum-05'] } }));
  assert.equal(issueOf(client, 'task-0030-addendum-04').state, 'open');
});

test('명시한 next_actor와 next_action을 기본값보다 앞세운다', async () => {
  const root = fixture();
  const client = new MemoryGitHub();
  await sync(client, root, status({ 'task-0039': { NextActor: 'lee', NextAction: '로그 원인 확인' } }));
  const failed = issueOf(client, 'task-0039');
  assert.deepEqual(failed.assignees.map((a) => a.login), ['lee-gh']);
  assert.match(failed.body, /홍길동\(lee\) — 로그 원인 확인/);
  assert.match(failed.body, /park · kim/, 'owner park, 승인자 kim');
});

test('task-0037부터는 비어 있는 승인자를 기본값으로 채우지 않는다', async () => {
  const root = fixture();
  const client = new MemoryGitHub();
  await sync(client, root, status({ 'task-0039': { Approver: null } }));
  const failed = issueOf(client, 'task-0039');
  assert.deepEqual(failed.assignees, []);
  assert.match(failed.body, /\| 담당 · 승인 \| park · – \|/);
});

test('같은 task의 Issue가 둘 생기면 뒤 번호를 닫고 앞 번호로 모은다', async () => {
  const root = fixture();
  const client = new MemoryGitHub();
  await sync(client, root);
  const pilot = issueOf(client, 'task-0037');
  client.issues.push({ ...structuredClone(pilot), number: 99, title: '복제', labels: [...pilot.labels, { name: '긴급' }] });
  const summary = await sync(client, root);
  assert.equal(summary.duplicates, 1);
  const dup = client.issues.find((i) => i.number === 99);
  assert.deepEqual([dup.state, dup.state_reason], ['closed', 'not_planned']);
  assert.deepEqual(labels(dup), ['긴급', '중복'], '관리 라벨을 떼어 다음 동기화 대상에서 빠진다');
  assert.match(client.comments[99].at(-1).body, new RegExp(`#${pilot.number}에서 이어 갑니다`));
  assert.equal((await client.listIssues('collabo')).filter((i) => parseMarker(i.body).task === 'task-0037').length, 1);
});
