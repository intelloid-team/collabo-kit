// 도우미 조회 명령 시험: 설계 §6.5의 판단 규칙과 2026-11-02 결정(8시간 환산·브리핑 기본 24시간·--unassigned).
// 가상 기록 저장소를 만들고 commit 작성자·시각을 정해 둔다. 기준 시각은 --now와 같은 NOW로 고정한다.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  loadContext, nextGroups, nextReport, briefReport, inboxReport, estimateReport, followupsReport, whoReport, markBrief, remainingIssues,
  currentMode, setMode, formatBrief, formatInbox,
} from '../assistant.mjs';
import { threadHeader, renderEntry } from '../comments.mjs';
import { CONFIG, tempDir, write, task } from './helpers.mjs';

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'collabo.mjs');
const NOW = new Date('2026-10-24T12:00:00+09:00');
const KIM = ['kim', 'kim@example.com'];
const LEE = ['홍길동', 'lee@example.com'];

function commitAt(root, date, [name, email], message) {
  const env = {
    ...process.env, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email,
    GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date,
  };
  execFileSync('git', ['add', '-A'], { cwd: root, env });
  execFileSync('git', ['commit', '-q', '--allow-empty', '-m', message], { cwd: root, env });
}

function planDoc(id, ts, { approval = 'pending', by = null, at = null, created, estimate = null, previous = null, body = '' }) {
  return ['---', `plan_id: plan-${ts}`, `task_id: ${id}`, 'agent_name: claude', `created_at: ${created}`,
    ...(estimate ? [`estimated_duration_min: ${estimate}`] : []), `approval_status: ${approval}`, `approved_by: ${by || 'null'}`,
    `approved_at: ${at || 'null'}`, `previous_plan: ${previous || 'null'}`, '---', '', '# 작업 계획서', '', body].join('\n');
}

function resultDoc(id, ts, planTs, { status = 'completed', started, completed, actual = null, warnings = [], body = '' }) {
  return ['---', `result_id: result-${ts}`, `task_id: ${id}`, `plan_id: plan-${planTs}`, 'agent_name: claude', `status: ${status}`,
    `started_at: ${started}`, `completed_at: ${completed}`, ...(actual ? [`actual_duration_min: ${actual}`] : []), 'previous_result: null',
    ...(warnings.length ? ['warnings:', ...warnings.map((w) => `  - ${w}`)] : ['warnings: []']), '---', '', '# 결과 보고', '', body].join('\n');
}

const plan = (root, id, ts, fields) => write(root, `agents/common/${id}-plan-claude-${ts}.md`, planDoc(id, ts, fields));
const result = (root, id, ts, planTs, fields) => write(root, `agents/common/${id}-result-claude-${ts}.md`, resultDoc(id, ts, planTs, fields));
const analysis = (id, fields) => task(id, fields).replace('type: implementation', 'type: analysis');

// 완료된 implementation task(제품 alpha): 계획 예상 300·600·900분
function completed(root, id, estimate, actual = null) {
  write(root, `tasks/${id}-done.md`, task(id, { owner: 'kim', approver: 'kim', products: ['alpha'] }));
  plan(root, id, '20261001T000000Z', { approval: 'approved', by: 'kim', at: '2026-10-01T10:00:00+09:00', created: '2026-10-01T09:00:00+09:00', estimate });
  result(root, id, '20261002T000000Z', '20261001T000000Z', { started: '2026-10-01T11:00:00+09:00', completed: '2026-10-02T09:00:00+09:00', actual });
}

function fixture() {
  const root = tempDir('collabo-assistant-');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
  execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: root });
  execFileSync('git', ['config', 'user.email', 'lee@example.com'], { cwd: root });
  write(root, 'framework/config/project.json', JSON.stringify(CONFIG, null, 2));
  write(root, 'tasks/NEXT_ID', '0070\n');
  fs.mkdirSync(path.join(root, 'agents', 'common'), { recursive: true });
  for (const [id, estimate] of [['task-0060', 300], ['task-0061', 600], ['task-0062', 900]]) completed(root, id, estimate, id === 'task-0060' ? 280 : id === 'task-0061' ? 610 : null);
  commitAt(root, '2026-10-02T10:00:00+09:00', KIM, '완료된 task');
  // 요청서(10/10): 승인 대기 task-0050과 이것을 기다리는 task 2건, 준비된 일, 담당 미정, 분석 task
  const at = (date) => ({ created_at: `${date}T09:00:00+09:00` });
  write(root, 'tasks/task-0050-wait.md', task('task-0050', { owner: 'lee', approver: 'kim', products: ['alpha'], priority: 'P1', ...at('2026-10-10') }));
  write(root, 'tasks/task-0051-after.md', task('task-0051', { owner: 'unassigned', approver: 'kim', products: ['alpha'], depends_on: ['task-0050'], ...at('2026-10-10') }));
  write(root, 'tasks/task-0052-after.md', task('task-0052', { owner: 'kim', approver: 'kim', products: ['alpha'], depends_on: ['task-0050'], ...at('2026-10-10') }));
  write(root, 'tasks/task-0053-ready.md', task('task-0053', { owner: 'kim', approver: 'kim', products: ['alpha'], priority: 'P2', ...at('2026-10-10') }));
  write(root, 'tasks/task-0054-open.md', task('task-0054', { owner: 'unassigned', approver: 'kim', products: ['beta'], priority: 'P1', ...at('2026-10-10') }));
  write(root, 'tasks/task-0055-partial.md', task('task-0055', { owner: 'kim', approver: 'kim', products: ['alpha'], ...at('2026-10-10') }));
  write(root, 'tasks/task-0056-blocked.md', task('task-0056', { owner: 'lee', approver: 'kim', products: ['alpha'], ...at('2026-10-10') }));
  write(root, 'tasks/task-0057-shared.md', task('task-0057', { owner: 'kim', approver: 'kim', products: ['alpha'], ...at('2026-10-10') }));
  write(root, 'tasks/task-0059-analysis.md', analysis('task-0059', { owner: 'kim', approver: 'kim', products: ['alpha'], ...at('2026-10-10') }));
  commitAt(root, '2026-10-10T09:00:00+09:00', KIM, '요청서');
  // 부분 완료(남은 이슈 2건·warnings 1건), 계획 예상 1200분
  plan(root, 'task-0055', '20261010T000000Z', { approval: 'approved', by: 'kim', at: '2026-10-10T11:00:00+09:00', created: '2026-10-10T10:00:00+09:00', estimate: 1200 });
  result(root, 'task-0055', '20261012T000000Z', '20261010T000000Z', {
    status: 'partial', started: '2026-10-10T12:00:00+09:00', completed: '2026-10-12T09:00:00+09:00', warnings: ['경고 하나'],
    body: ['## 요약', '- 요약은 아니다', '', '## 남은 이슈 / 후속 권고', '- 첫째 남은 일', '  - 하위 항목', '1. 둘째 남은 일', '```', '- 코드 블록 안', '```', '', '## 검증', '- 남은 일 아님'].join('\n'),
  });
  commitAt(root, '2026-10-12T09:00:00+09:00', KIM, 'task-0055');
  // 막힘(담당 lee, 다음 행동은 승인자 kim). plan은 lee, 승인은 kim, result는 lee
  plan(root, 'task-0056', '20261015T000000Z', { created: '2026-10-15T09:00:00+09:00' });
  commitAt(root, '2026-10-15T09:00:00+09:00', LEE, 'task-0056 plan');
  plan(root, 'task-0056', '20261015T000000Z', { approval: 'approved', by: 'kim', at: '2026-10-15T10:00:00+09:00', created: '2026-10-15T09:00:00+09:00' });
  commitAt(root, '2026-10-15T10:00:00+09:00', KIM, 'task-0056 승인');
  // 담당 kim의 승인된 계획(10/15) — 뒤에 lee가 새 계획을 낸다(동시 작업 의심 두 가지)
  plan(root, 'task-0057', '20261015T010000Z', { approval: 'approved', by: 'kim', at: '2026-10-15T11:00:00+09:00', created: '2026-10-15T10:00:00+09:00' });
  commitAt(root, '2026-10-15T11:00:00+09:00', KIM, 'task-0057 plan');
  result(root, 'task-0056', '20261016T000000Z', '20261015T000000Z', { status: 'blocked', started: '2026-10-15T11:00:00+09:00', completed: '2026-10-16T09:00:00+09:00' });
  commitAt(root, '2026-10-16T09:00:00+09:00', LEE, 'task-0056 result');
  plan(root, 'task-0050', '20261020T000000Z', { created: '2026-10-20T09:00:00+09:00', body: '## 질의사항\n- Q-01 @kim: 범위?\n- Q-02 @kim: 일정?\n- Q-03 @lee: 자료?' });
  commitAt(root, '2026-10-20T09:00:00+09:00', LEE, 'task-0050 plan');
  plan(root, 'task-0057', '20261021T000000Z', { created: '2026-10-21T09:00:00+09:00', previous: 'plan-20261015T010000Z' });
  commitAt(root, '2026-10-21T09:00:00+09:00', LEE, 'task-0057 새 plan');
  // 기준 시각 24시간 안: 요청서 하나와 기록 밖 파일 하나
  write(root, 'tasks/task-0058-new.md', task('task-0058', { owner: 'kim', approver: 'kim', products: ['alpha'], ...at('2026-10-24') }));
  commitAt(root, '2026-10-24T09:00:00+09:00', KIM, '새 요청서');
  write(root, 'README.md', '# 안내\n');
  commitAt(root, '2026-10-24T09:30:00+09:00', LEE, '안내');
  return root;
}

const repo = fixture();
const ctx = (person = 'kim', root = repo) => loadContext(root, { now: NOW, person });
const ids = (items) => items.map((item) => item.task);

describe('next: 내 결정 → 하던 일 → 준비된 내 일 → 준비된 담당 미정', () => {
  const groups = nextGroups(ctx());
  test('내 결정: 승인 대기(기다리는 task 수 먼저), 내가 다음 행동자인 막힘', () => {
    assert.deepEqual(ids(groups.decision), ['task-0050', 'task-0056', 'task-0057'], '기다리는 task 수 → (같은 P1) 오래된 것 먼저');
    assert.equal(groups.decision[0].reason, 'approval_waiting');
    assert.equal(groups.decision[0].waiting_tasks, 2);
    assert.deepEqual(groups.decision[0].waiting_task_ids, ['task-0051', 'task-0052']);
    assert.equal(groups.decision[0].questions, 2, 'kim에게 온 질문만 센다');
    assert.equal(groups.decision[1].reason, 'needs_decision');
  });
  test('하던 일: 내가 담당인 부분 완료', () => assert.deepEqual(ids(groups.in_progress), ['task-0055']));
  test('준비된 일: 선행이 끝난 내 task와 담당 미정 task만', () => {
    assert.deepEqual(ids(groups.ready_mine), ['task-0059', 'task-0058', 'task-0053'], 'P1의 오래된 것 → P1의 새것 → P2');
    assert.deepEqual(ids(groups.ready_unassigned), ['task-0054']);
  });
  test('다른 사람에게는 그 사람에게 온 질문만 결정이다', () => {
    const lee = nextGroups(ctx('lee'));
    assert.deepEqual(lee.decision.map((item) => [item.task, item.reason, item.questions]), [['task-0050', 'question_to_me', 1]]);
    assert.deepEqual(ids(lee.ready_unassigned), ['task-0054']);
  });
  test('--unassigned: 선행을 기다리는 것까지 전부, 착수 가능한 것이 먼저', () => {
    const report = nextReport(ctx('lee'), { unassigned: true });
    assert.deepEqual(ids(report.items), ['task-0054', 'task-0051']);
    assert.equal(report.items[1].reason, 'waiting_dependency');
    assert.deepEqual(report.items[1].waiting_on, [{ task: 'task-0050', status: 'awaiting_plan_approval', owner: 'lee' }]);
  });
  test('공통 JSON 모양과 근거', () => {
    const report = nextReport(ctx(), { limit: 2 });
    assert.deepEqual(Object.keys(report).slice(0, 5), ['command', 'schema', 'generated_at', 'person', 'person_source']);
    assert.equal(report.schema, 1);
    assert.equal(report.items.length, 2);
    assert.equal(report.total, 8);
    assert.match(report.items[0].evidence[0], /^agents\/common\/task-0050-plan-claude-/);
  });
});

describe('brief: 기준 시각과 개인 파일', () => {
  test('기록이 없으면 최근 24시간 — 그 안의 commit을 task별로 묶고 기록 밖 commit은 따로 센다', () => {
    const report = briefReport(ctx());
    assert.equal(report.since_source, 'default_24h');
    assert.equal(report.since, '2026-10-23T12:00:00+09:00');
    assert.deepEqual(report.commits, { total: 2, records: 1, other: 1, by_author: { kim: 1, lee: 1 } });
    const changed = report.items.filter((item) => item.section === 'changed');
    assert.deepEqual(changed.map((item) => [item.task, item.commits, item.authors.join()]), [['task-0058', 1, 'kim']]);
  });
  test('결정·하던 일과 제안 후보 3건(next 상위)', () => {
    const report = briefReport(ctx());
    assert.deepEqual(ids(report.items.filter((item) => item.section === 'decision')), ['task-0050', 'task-0056', 'task-0057']);
    assert.deepEqual(ids(report.items.filter((item) => item.section === 'suggestion')), ['task-0050', 'task-0056', 'task-0057']);
  });
  test('--since를 주면 그 시각부터', () => {
    const report = briefReport(ctx(), { since: new Date('2026-10-20T00:00:00+09:00') });
    assert.equal(report.since_source, 'option');
    assert.equal(report.commits.total, 4);
  });
  test('--mark는 last_brief_at·last_brief_commit만 쓰고 다른 값과 순서는 그대로 둔다. 다음 브리핑은 그 시각부터', () => {
    const root = fixture();
    const file = path.join(root, '.collabo.local.json');
    fs.writeFileSync(file, JSON.stringify({ person: 'kim', mode: 'guide', paths: { app: 'D:/work/app' } }));
    assert.equal(markBrief(root, NOW), '2026-10-24T12:00:00+09:00');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(Object.keys(saved), ['person', 'mode', 'paths', 'last_brief_at', 'last_brief_commit']);
    assert.equal(saved.last_brief_commit, execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim());
    assert.deepEqual(saved.paths, { app: 'D:/work/app' });
    const later = loadContext(root, { now: new Date('2026-10-25T12:00:00+09:00') });
    assert.equal(later.me.id, 'kim', '개인 파일의 person');
    assert.equal(briefReport(later).since_source, 'last_brief_at');
  });
  test('개인 설정 mode가 answer-only이면 제안 후보를 내지 않는다', () => {
    const root = fixture();
    fs.writeFileSync(path.join(root, '.collabo.local.json'), JSON.stringify({ person: 'kim', mode: 'answer-only' }));
    const report = briefReport(loadContext(root, { now: NOW }));
    assert.equal(report.mode, 'answer-only');
    assert.equal(report.items.filter((item) => item.section === 'suggestion').length, 0);
  });
});

// 새 댓글: kim의 task-0040, lee의 task-0041. 기록은 댓글 기록 도구와 같은 형식(renderEntry)으로 쓴다.
describe('새 댓글: brief 칸과 inbox', () => {
  const INBOX_CONFIG = { ...CONFIG, inbox: { broadcast_prefixes: ['[장비]'] } };
  const SINCE = new Date('2026-10-23T00:00:00+09:00');
  const entry = (id, login, at, body) => renderEntry({
    id, user: { login, type: 'User' }, created_at: at, updated_at: at, body, html_url: `https://example.invalid/issues/9#issuecomment-${id}`,
  }, INBOX_CONFIG);
  function append(root, id, ...entries) {
    const file = path.join(root, 'threads', `${id}.md`);
    write(root, `threads/${id}.md`, (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : threadHeader(id)) + entries.join(''));
  }
  function commentRepo() {
    const root = tempDir('collabo-inbox-');
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
    execFileSync('git', ['config', 'core.autocrlf', 'false'], { cwd: root });
    write(root, 'framework/config/project.json', JSON.stringify(INBOX_CONFIG, null, 2));
    write(root, 'tasks/NEXT_ID', '0042\n');
    fs.mkdirSync(path.join(root, 'agents', 'common'), { recursive: true });
    write(root, 'tasks/task-0040-mine.md', task('task-0040', { owner: 'kim', approver: 'kim', products: ['alpha'] }));
    write(root, 'tasks/task-0041-theirs.md', task('task-0041', { owner: 'lee', approver: 'lee', products: ['alpha'] }));
    commitAt(root, '2026-10-20T09:00:00+09:00', KIM, '요청서');
    append(root, 'task-0041',
      entry(101, 'lee-gh', '2026-10-23T01:00:00Z', '[알림] 시작합니다'),
      entry(102, 'lee-gh', '2026-10-23T02:00:00Z', '@kim-gh 자료 위치를 알려 주세요'),
      entry(103, 'lee-gh', '2026-10-23T03:00:00Z', '[장비] 시험 장비 사용 시작'));
    append(root, 'task-0040',
      entry(104, 'lee-gh', '2026-10-23T04:00:00Z', '확인했습니다'),
      entry(105, 'kim-gh', '2026-10-23T05:00:00Z', '@kim-gh 내 메모'));
    commitAt(root, '2026-10-23T15:00:00+09:00', LEE, '댓글 기록');
    return root;
  }
  const kimCtx = (root, now = NOW) => loadContext(root, { now, person: 'kim' });
  const rows = (report) => report.items.map((item) => [item.key, item.task, item.reasons.join('+'), item.mine]);

  test('나를 부름·내 task·모두에게 알리는 머리표만 보이고, 내 댓글은 빠지며, 시각 순이다', () => {
    const report = inboxReport(kimCtx(commentRepo()), { since: SINCE });
    assert.deepEqual(rows(report), [['102', 'task-0041', 'mention', false], ['103', 'task-0041', 'broadcast', false], ['104', 'task-0040', 'my_task', false]]);
    assert.deepEqual(report.base, { kind: 'time', since: '2026-10-23T00:00:00+09:00', source: 'option' });
    assert.equal(report.items[0].author, 'lee');
    assert.equal(report.items[0].time, '2026-10-23T11:00:00+09:00');
    assert.equal(report.items[0].first_line, '@kim-gh 자료 위치를 알려 주세요');
    assert.deepEqual(report.items[0].evidence, ['threads/task-0041.md', 'https://example.invalid/issues/9#issuecomment-102']);
  });
  test('--all은 나와 상관없는 댓글과 내 댓글까지 보인다', () => {
    assert.deepEqual(rows(inboxReport(kimCtx(commentRepo()), { since: SINCE, all: true })), [
      ['101', 'task-0041', '', false], ['102', 'task-0041', 'mention', false], ['103', 'task-0041', 'broadcast', false],
      ['104', 'task-0040', 'my_task', false], ['105', 'task-0040', 'mention+my_task', true],
    ]);
  });
  test('기준 commit: brief --mark 뒤에 기록된 것만 보인다. 확인하는 순간 앞에 쓰였어도 뒤에 기록되면 보인다', () => {
    const root = commentRepo();
    fs.writeFileSync(path.join(root, '.collabo.local.json'), JSON.stringify({ person: 'kim' }));
    markBrief(root, NOW);
    append(root, 'task-0041', entry(106, 'lee-gh', '2026-10-24T02:50:00Z', '@kim 확인 직전에 쓴 질문'));
    commitAt(root, '2026-10-24T12:05:00+09:00', LEE, '댓글 기록(확인 뒤)');
    const later = loadContext(root, { now: new Date('2026-10-24T13:00:00+09:00') });
    const report = briefReport(later);
    assert.deepEqual(report.comments_base.kind, 'commit');
    assert.deepEqual(report.comments_base.source, 'last_brief_commit');
    assert.deepEqual(report.items.filter((item) => item.section === 'comment').map((item) => item.key), ['106']);
    assert.equal(inboxReport(later, { since: NOW }).items.length, 0, '확인 시각으로만 거르면 놓친다');
  });
  test('--from으로 이어 보기: 결과의 다음 기준 뒤에 기록된 것만. 이력에 없는 commit은 오류', () => {
    const root = commentRepo();
    const first = inboxReport(kimCtx(root), { since: SINCE });
    append(root, 'task-0040', entry(107, 'lee-gh', '2026-10-24T04:00:00Z', '두 번째 답'));
    commitAt(root, '2026-10-24T13:00:00+09:00', LEE, '댓글 기록 더');
    const next = inboxReport(kimCtx(root), { from: first.next_from });
    assert.deepEqual(rows(next), [['107', 'task-0040', 'my_task', false]]);
    assert.deepEqual(next.base, { kind: 'commit', commit: first.next_from, source: 'option' });
    assert.throws(() => inboxReport(kimCtx(root), { from: 'f'.repeat(40) }), /--from의 commit을 이 저장소 이력에서 찾을 수 없다/);
  });
  test('개인 파일의 기준 commit이 이력에 없으면 지난 브리핑 시각으로 거른다(그 분의 것부터)', () => {
    const root = commentRepo();
    fs.writeFileSync(path.join(root, '.collabo.local.json'), JSON.stringify({
      person: 'kim', last_brief_at: '2026-10-23T12:00:30+09:00', last_brief_commit: 'f'.repeat(40),
    }));
    const report = inboxReport(loadContext(root, { now: NOW }));
    assert.deepEqual(report.base, { kind: 'time', since: '2026-10-23T12:00:30+09:00', source: 'last_brief_at' });
    assert.deepEqual(report.items.map((item) => item.key), ['103', '104']);
  });
  test('brief 표: 결정 다음에 새 댓글 칸, 쓴 사람·이유·첫 줄·원문', () => {
    const root = commentRepo();
    const text = formatBrief(kimCtx(root), briefReport(kimCtx(root), { since: SINCE }));
    assert.match(text, /\*\*결정이 필요한 것 \(\d+\)\*\*[\s\S]*\*\*나에게 온 새 댓글 \(3\)\*\* — 2026-10-23 00:00 KST 이후\(지정, 시각 기준\)[\s\S]*\*\*하던 일/);
    assert.match(text, /\| task-0041 \| 2026-10-23 11:00 \| 홍길동\(lee\) \| 나를 부름 \| @kim-gh 자료 위치를 알려 주세요 \| \[원문\]\(https:\/\/example\.invalid\/issues\/9#issuecomment-102\) \|/);
    assert.match(formatInbox(kimCtx(root), inboxReport(kimCtx(root), { since: SINCE })), /^나에게 온 새 댓글 — kim/);
  });
  test('진입점: inbox 표·JSON, --from과 --since를 함께 주면 오류', () => {
    const root = commentRepo();
    const run = (...args) => spawnSync(process.execPath, [CLI, 'inbox', '--root', root, '--person', 'kim', '--now', '2026-10-24T12:00:00+09:00', ...args], { encoding: 'utf8' });
    const table = run('--since', '2026-10-23T00:00:00+09:00');
    assert.equal(table.status, 0, table.stderr);
    assert.match(table.stdout, /다음 기준: [0-9a-f]{12} — 같은 대화에서 다시 볼 때 --from [0-9a-f]{12}/);
    const json = JSON.parse(run('--since', '2026-10-23T00:00:00+09:00', '--format', 'json').stdout);
    assert.equal(json.command, 'inbox');
    assert.deepEqual(json.items.map((item) => item.key), ['102', '103', '104']);
    assert.match(json.next_from, /^[0-9a-f]{40}$/);
    assert.match(run('--from', json.next_from, '--since', '2026-10-23T00:00:00+09:00').stderr, /--from과 --since는 함께 쓰지 않는다/);
  });
});

describe('사람 정하기', () => {
  test('--person이 없으면 git user.email로 people에서 찾는다', () => assert.deepEqual(loadContext(repo, { now: NOW }).me, { id: 'lee', source: 'git' }));
  test('찾지 못하면 이유를 남기고 내 항목은 비운다', () => {
    const root = fixture();
    execFileSync('git', ['config', 'user.email', 'nobody@example.com'], { cwd: root });
    const context = loadContext(root, { now: NOW });
    assert.equal(context.me.id, null);
    assert.match(context.me.problem, /nobody@example\.com/);
    assert.deepEqual(ids(nextGroups(context).decision), []);
  });
  test('없는 --person은 오류', () => assert.throws(() => ctx('nobody'), /사람을 찾을 수 없다/));
});

describe('estimate: 근거 있는 값만', () => {
  test('최신 plan의 예상 시간 — 하루 8시간 환산, 2일 이상이면 나누기 권장', () => {
    const item = estimateReport(ctx(), 'task-0055').items[0];
    assert.equal(item.reason, 'plan_estimate');
    assert.deepEqual([item.minutes.value, item.days.value, item.split_suggested], [1200, 2.5, true]);
  });
  test('plan이 없으면 같은 type·겹치는 products의 완료 task plan 예상 — 중앙·범위·건수', () => {
    const item = estimateReport(ctx(), 'task-0053').items[0];
    assert.equal(item.reason, 'similar_plans');
    assert.deepEqual(item.minutes, { median: 600, min: 300, max: 900, count: 3 });
    assert.deepEqual(item.days, { median: 1.3, min: 0.6, max: 1.9 });
    assert.equal(item.widened, false);
    assert.equal(item.split_suggested, false);
    assert.deepEqual(item.reference_elapsed_hours, { median: 22, min: 22, max: 22, count: 3 }, 'result 시작~완료 기간은 참고로만');
  });
  test('제품이 겹치는 task가 3건 미만이면 같은 type으로 넓히고 표시한다', () => {
    const item = estimateReport(ctx(), 'task-0054').items[0];
    assert.equal(item.widened, true);
    assert.equal(item.minutes.count, 3);
  });
  test('실제 작업 시간이 3건 이상이면 그것을 먼저 쓴다', () => {
    const root = fixture();
    const file = path.join(root, 'agents/common/task-0062-result-claude-20261002T000000Z.md');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('previous_result: null', 'actual_duration_min: 950\nprevious_result: null'));
    const item = estimateReport(loadContext(root, { now: NOW, person: 'kim' }), 'task-0053').items[0];
    assert.equal(item.reason, 'similar_actual');
    assert.deepEqual(item.minutes, { median: 610, min: 280, max: 950, count: 3 });
  });
  test('같은 type의 완료 task가 없으면 근거 없음', () => {
    const item = estimateReport(ctx(), 'task-0059').items[0];
    assert.equal(item.reason, 'no_basis');
    assert.equal(item.minutes, null);
  });
  test('선행 작업 상태를 함께 낸다', () => {
    assert.deepEqual(estimateReport(ctx(), 'task-0052').items[0].waiting_on, [{ task: 'task-0050', status: 'awaiting_plan_approval', owner: 'lee' }]);
  });
});

describe('followups: 보완 후보', () => {
  const report = followupsReport(ctx());
  const of = (reason) => report.items.filter((item) => item.reason === reason);
  test('부분 완료·막힘 result', () => {
    assert.deepEqual(ids(of('partial_result')), ['task-0055']);
    assert.deepEqual(ids(of('blocked_result')), ['task-0056']);
  });
  test('남은 이슈 제목 아래 맨 바깥 목록 항목만(코드 블록·다른 절 제외), 파일:행 근거', () => {
    assert.deepEqual(of('remaining_issue').map((item) => item.text), ['첫째 남은 일', '둘째 남은 일']);
    assert.match(of('remaining_issue')[0].evidence[0], /task-0055-result-claude-20261012T000000Z\.md:\d+$/);
  });
  test('result frontmatter의 warnings', () => assert.deepEqual(of('result_warning').map((item) => item.text), ['경고 하나']));
  test('--since 이후 result만', () => assert.equal(followupsReport(ctx(), { since: new Date('2026-10-13T00:00:00+09:00') }).items.filter((item) => item.reason === 'remaining_issue').length, 0));
  test('remainingIssues: 하위 제목은 같은 절로 보고 같은 수준의 다른 제목에서 멈춘다', () => {
    const text = '---\na: 1\n---\n## 후속 작업\n- 하나\n### 세부\n- 둘\n## 끝\n- 셋\n';
    assert.deepEqual(remainingIssues(text).map((item) => item.text), ['하나', '둘']);
  });
});

describe('who: 수행자와 동시 작업 의심', () => {
  test('새 계획을 owner가 아닌 사람이 냈고, 최근 14일에 plan을 낸 사람이 둘이다', () => {
    const item = whoReport(ctx(), { task: 'task-0057' }).items[0];
    assert.equal(item.performer.person, 'lee');
    assert.deepEqual(item.concurrency.map((c) => c.code), ['multiple_authors_14d', 'plan_author_not_owner']);
    assert.deepEqual(item.me, { code: 'can_continue' });
  });
  test('승인 3필드를 고친 commit은 수행자·동시 작업에 넣지 않는다', () => {
    const item = whoReport(ctx(), { task: 'task-0056' }).items[0];
    assert.equal(item.performer.person, 'lee');
    assert.deepEqual(item.concurrency, []);
  });
  test('선행 대기와 다른 사람 차례, 이 task를 기다리는 task', () => {
    assert.equal(whoReport(ctx(), { task: 'task-0052' }).items[0].me.code, 'waiting_dependency');
    const park = whoReport(ctx('park'), { task: 'task-0050' }).items[0];
    assert.equal(park.me.code, 'waiting_other');
    assert.deepEqual(park.waiting_for_this.map((w) => [w.task, w.owner]), [['task-0051', null], ['task-0052', 'kim']]);
  });
  test('--task가 없으면 plan이 있고 끝나지 않은 task 전부', () => {
    assert.deepEqual(ids(whoReport(ctx()).items), ['task-0050', 'task-0055', 'task-0056', 'task-0057']);
  });
});

describe('진입점', () => {
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args, '--root', repo, '--now', '2026-10-24T12:00:00+09:00'], { encoding: 'utf8' });
  test('표와 JSON', () => {
    const table = run('next', '--person', 'kim');
    assert.equal(table.status, 0, table.stderr);
    assert.match(table.stdout, /\| 결정 \| task-0050 \|/);
    const json = JSON.parse(run('brief', '--person', 'kim', '--format', 'json').stdout);
    assert.equal(json.command, 'brief');
    assert.equal(json.person, 'kim');
  });
  test('잘못된 시각·개수는 오류', () => {
    assert.match(spawnSync(process.execPath, [CLI, 'brief', '--root', repo, '--now', 'yesterday'], { encoding: 'utf8' }).stderr, /--now 값은/);
    assert.match(run('next', '--limit', '0').stderr, /--limit 값은/);
    assert.match(run('estimate').stderr, /--task <ID>가 필요하다/);
  });
});

describe('대화 방식 mode', () => {
  test('mode 한 값만 바꾸고 다른 값과 순서는 그대로 둔다. 파일이 없으면 만든다', () => {
    const root = fixture();
    const file = path.join(root, '.collabo.local.json');
    assert.equal(currentMode(root), 'guide', '개인 파일이 없으면 guide');
    assert.equal(setMode(root, 'answer-only'), 'answer-only');
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { mode: 'answer-only' });
    fs.writeFileSync(file, JSON.stringify({ person: 'kim', mode: 'guide', last_brief_at: '2026-10-24T09:00:00+09:00', paths: { app: 'D:/work/app' } }));
    setMode(root, 'answer-only');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(Object.keys(saved), ['person', 'mode', 'last_brief_at', 'paths']);
    assert.deepEqual(saved, { person: 'kim', mode: 'answer-only', last_brief_at: '2026-10-24T09:00:00+09:00', paths: { app: 'D:/work/app' } });
    assert.equal(briefReport(loadContext(root, { now: NOW })).mode, 'answer-only', '새로 읽은 맥락(새 대화)에서도 이어진다');
    assert.throws(() => setMode(root, 'quiet'), /대화 방식은 guide \| answer-only 중 하나다: quiet/);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).mode, 'answer-only', '틀린 값이면 파일을 바꾸지 않는다');
  });
  test('진입점: mode는 지금 방식을 보이고, 값을 주면 바꾼다', () => {
    const root = fixture();
    const cli = (...args) => spawnSync(process.execPath, [CLI, 'mode', ...args, '--root', root], { encoding: 'utf8' });
    assert.match(cli().stdout, /^대화 방식: guide/);
    assert.match(cli('answer-only').stdout, /^대화 방식을 바꿨다: answer-only/);
    assert.match(cli().stdout, /^대화 방식: answer-only/);
    assert.equal(cli('guide', 'answer-only').status, 1);
    const wrong = cli('loud');
    assert.equal(wrong.status, 1);
    assert.match(wrong.stderr, /대화 방식은 guide \| answer-only 중 하나다: loud/);
  });
});
