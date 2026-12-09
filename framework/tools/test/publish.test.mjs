import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  selectRows, renderSummary, writeIfChanged, recordRows, recordFiles, transformText, syncMirror, publish,
  renderIndex, withSubject, targetLines,
} from '../publish.mjs';
import { CONFIG, tempDir, write, read, task, addendum, plan, result } from './helpers.mjs';

const NOW = new Date('2026-10-24T09:00:00Z');
const P = 'collabo/agents/common/';

function row(id, fields) {
  return {
    TaskId: id, Title: `${id} 제목`, Priority: 'P2', DependencyState: [], CurrentStatus: 'pending', PlanApproval: 'none',
    RequestPaths: [], PlanPath: null, ResultPath: null, Owner: 'kim', Approver: 'kim', Products: ['alpha'], NextActor: null,
    NextAction: null, NextSource: null, OpenAddenda: [], Diagnostics: [], ...fields,
  };
}

const rows = [
  row('task-0037', { Title: '현황 | 요약', CurrentStatus: 'awaiting_plan_approval', Priority: 'P1', PlanPath: `${P}task-0037-plan-claude-20261023T010000Z.md` }),
  row('task-0038', { CurrentStatus: 'blocked', Owner: 'lee', NextActor: 'lee', NextAction: 'SRV1 재시작 확인' }),
  row('task-0039', { CurrentStatus: 'completed', ResultPath: `${P}task-0039-result-claude-20261020T010000Z.md` }),
  row('task-0040', { CurrentStatus: 'completed', ResultPath: `${P}task-0040-result-claude-20260801T010000Z.md` }),
  row('task-0041', { CurrentStatus: 'plan_rejected' }),
  row('task-0042', { Products: ['beta'], CurrentStatus: 'partial' }),
  row('task-0043', { Products: ['common'], CurrentStatus: 'partial' }),
  row('task-0044', { Owner: 'unassigned', CurrentStatus: 'pending' }),
  row('task-0020', { CurrentStatus: 'pending' }),
];

test('알파·공통 task만 고르고, 막힌 일부터 보이며, 링크 없이 읽힌다', () => {
  const root = tempDir();
  const infos = selectRows({ Rows: rows }, CONFIG, { repoRoot: root });
  assert.deepEqual(infos.map((i) => i.id), ['task-0037', 'task-0038', 'task-0039', 'task-0040', 'task-0041', 'task-0043', 'task-0044']);
  const text = renderSummary(infos, CONFIG, { now: NOW });
  const open = text.split('## 진행 중인 작업')[1].split('## 최근')[0];
  const order = ['task-0038', 'task-0037', 'task-0043'].map((id) => open.indexOf(id));
  assert.ok(order.every((v, i) => v > 0 && (i === 0 || v > order[i - 1])), `순서: ${order}`);
  assert.doesNotMatch(open, /task-0041|task-0039/);
  assert.match(open, /현황 \\\| 요약/);
  assert.match(open, /홍길동\(lee\) — SRV1 재시작 확인/);
  assert.match(text, /## 최근 30일 완료[\s\S]*task-0039/);
  assert.doesNotMatch(text.split('## 최근 30일 완료')[1], /task-0040/);
  assert.match(text, /\| 막힘 \| 1 \|/);
  assert.match(open, /kim — 계획 검토·승인/);
  assert.doesNotMatch(text, /후속 addendum|result 발행/, '고객용 문구에는 내부 용어를 쓰지 않는다');
  assert.match(open, /남은 범위 진행 또는 후속 작업 정의/);
  assert.match(open, /\| task-0044 \|.*\| 담당자 지정 대기 \|/);
  assert.doesNotMatch(text, /\/claim/, '고객 요약에는 내부 명령을 쓰지 않는다');
  assert.doesNotMatch(text, /\]\(|collabo\/|agents\/common/);
  assert.match(text, /^> 기준: 2026-10-24 18:00 KST$/m);
});

test('치환 목록을 적용한다', () => {
  const config = { ...CONFIG, publish: { ...CONFIG.publish, replace: { SRV1: '시험용 가상 서버' } } };
  const infos = selectRows({ Rows: rows }, config, { repoRoot: tempDir() });
  const text = renderSummary(infos, config, { now: NOW });
  assert.doesNotMatch(text, /SRV1/);
  assert.match(text, /시험용 가상 서버 재시작 확인/);
});

test('기준 시각만 바뀐 날은 쓰지 않는다', () => {
  const root = tempDir();
  write(root, 'tasks/task-0037-pilot.md', task('task-0037'));
  const file = path.join(root, 'out', 'README.md');
  const infos = selectRows({ Rows: rows }, CONFIG, { repoRoot: root });
  assert.equal(writeIfChanged(file, renderSummary(infos, CONFIG, { now: NOW })), true);
  assert.equal(writeIfChanged(file, renderSummary(infos, CONFIG, { now: new Date(NOW.getTime() + 86400000) })), false);
  assert.match(fs.readFileSync(file, 'utf8'), /2026-10-24 18:00/);
  const changed = selectRows({ Rows: rows.map((r) => (r.TaskId === 'task-0038' ? { ...r, CurrentStatus: 'failed' } : r)) }, CONFIG, { repoRoot: root });
  assert.equal(writeIfChanged(file, renderSummary(changed, CONFIG, { now: NOW })), true);
});

// ---- 원문 동기화 ----

const T = 'collabo/tasks/';
const MIRROR_CONFIG = { ...CONFIG, legacy: { 'task-00*': { products: ['alpha'] }, 'task-0013*': { products: ['beta'] } } };
const fakeToken = () => `${'gh'}${'p_'}${'A'.repeat(36)}`;
const PLAN1 = 'agents/common/task-0001-plan-claude-20261001T000000Z.md';
const RESULT1 = 'agents/common/task-0001-result-claude-20261002T000000Z.md';
const PLAN37 = 'agents/common/task-0037-plan-claude-20261024T010000Z.md';

function mirrorRepo() {
  const root = tempDir();
  write(root, 'tasks/task-0001-req.md', task('task-0001', { title: '요구사항' }, '참고: D:/Work/code/app/src/main.ts'));
  write(root, 'tasks/task-0013-beta.md', task('task-0013', { title: '베타 과거 작업' }));
  write(root, 'tasks/task-0037-new.md', task('task-0037', { title: '새 알파', owner: 'lee', approver: 'kim', products: ['alpha'] }));
  write(root, 'tasks/task-0038-new.md', task('task-0038', { title: '새 베타', owner: 'lee', approver: 'kim', products: ['beta'] }));
  write(root, PLAN1, plan('task-0001', '20261001T000000Z', {}, '서버 접속: ssh tester@10.0.0.5 (tester/tester)'));
  write(root, RESULT1, result('task-0001', '20261002T000000Z', '20261001T000000Z'));
  write(root, 'agents/common/task-0001-notes.md', '# 인수인계\n');
  write(root, 'agents/common/task-0013-plan-claude-20261001T000000Z.md', plan('task-0013', '20261001T000000Z'));
  write(root, PLAN37, plan('task-0037', '20261024T010000Z', {}, `배포 token ${fakeToken()}`));
  write(root, 'threads/task-0001.md', '# 댓글\n');
  write(root, 'AGENT_PROTOCOL_v2.md', '# 규약\n');
  write(root, 'framework/templates/task.template.md', '---\ntask_id: task-XXXX\n---\n');
  write(root, 'README.md', '# 저장소 안내\n');
  return root;
}

const mirrorStatus = {
  Rows: [
    row('task-0001', { Title: '요구사항', Products: [], CurrentStatus: 'completed', RequestPaths: [`${T}task-0001-req.md`], PlanPath: `collabo/${PLAN1}`, ResultPath: `collabo/${RESULT1}` }),
    row('task-0013', { Title: '베타 과거 작업', Products: [], RequestPaths: [`${T}task-0013-beta.md`] }),
    row('task-0037', { Title: '새 알파', CurrentStatus: 'awaiting_plan_approval', RequestPaths: [`${T}task-0037-new.md`], PlanPath: `collabo/${PLAN37}` }),
    row('task-0038', { Title: '새 베타', Products: ['beta'], RequestPaths: [`${T}task-0038-new.md`] }),
  ],
};

test('원문 대상: 게시 제품의 요청서·계획·결과·보조 문서와 규약·지침, threads와 다른 제품은 빼고', () => {
  const root = mirrorRepo();
  const ids = new Set(recordRows(mirrorStatus, MIRROR_CONFIG).map((r) => r.TaskId));
  assert.deepEqual([...ids], ['task-0001', 'task-0037'], 'task-0013(과거 기록)·0038은 beta');
  assert.deepEqual(recordFiles(root, MIRROR_CONFIG, ids), [
    'tasks/task-0001-req.md', 'tasks/task-0037-new.md',
    'agents/common/task-0001-notes.md', PLAN1, RESULT1, PLAN37,
    'AGENT_PROTOCOL_v2.md', 'framework/templates/task.template.md',
  ]);
});

test('로컬 절대 경로만 줄이고 사내 IP·시험 계정·URL은 그대로 둔다', () => {
  const text = [
    'D:/Work/code/app/src/main.ts',
    'D:\\Work\\업무\\문서\\x.md',
    'C:\\Users\\kim\\.claude\\plans\\a.md · C:/Users/USER/Desktop/work/app',
    'ssh tester@10.0.0.5 (tester/tester) · https://github.com/example-org/app',
  ].join('\n');
  assert.equal(transformText(text, MIRROR_CONFIG), [
    'app/src/main.ts',
    '업무/문서\\x.md',
    '~/.claude\\plans\\a.md · ~/Desktop/work/app',
    'ssh tester@10.0.0.5 (tester/tester) · https://github.com/example-org/app',
  ].join('\n'));
});

test('비밀 값이 든 파일은 보류하고, 목록에 없는 옛 파일은 지우며, 같은 내용은 다시 쓰지 않는다', () => {
  const root = mirrorRepo();
  const dest = path.join(tempDir(), '기록');
  write(dest, 'tasks/task-0099-old.md', '# 옛 파일\n');
  write(dest, PLAN37, '# 예전에 올라간 파일\n');
  const ids = new Set(['task-0001', 'task-0037']);
  const files = recordFiles(root, MIRROR_CONFIG, ids);
  const first = syncMirror(root, dest, files, MIRROR_CONFIG);
  assert.deepEqual(first.held, [{ rel: PLAN37, reason: 'GitHub token' }]);
  assert.equal(first.written, files.length - 1);
  assert.equal(first.removed, 2, '옛 파일과 이번에 보류된 파일을 지운다');
  assert.ok(!fs.existsSync(path.join(dest, PLAN37)));
  assert.match(read(dest, 'tasks/task-0001-req.md'), /참고: app\/src\/main\.ts/);
  assert.match(read(dest, PLAN1), /ssh tester@10\.0\.0\.5 \(tester\/tester\)/);
  const second = syncMirror(root, dest, files, MIRROR_CONFIG);
  assert.deepEqual([second.written, second.removed], [0, 0]);
});

test('게시: 요약은 기록 폴더 원문에 연결하고 목록 페이지를 만들며, 다음 날 같은 내용이면 변경 없음', () => {
  const root = mirrorRepo();
  const out = path.join(tempDir(), '현황', 'README.md');
  const logs = [];
  const first = publish({ status: mirrorStatus, config: MIRROR_CONFIG, repoRoot: root, out, now: NOW, log: (line) => logs.push(line) });
  assert.equal(first.changed, true);
  assert.equal(first.published, 7);
  assert.deepEqual(logs, [`보류: ${PLAN37} (GitHub token)`]);
  const summary = fs.readFileSync(out, 'utf8');
  assert.match(summary, /^# 개발 현황$/m);
  assert.match(summary, /작업 기록 원문은 \[기록\]\(기록\/README\.md\)에 있습니다/);
  assert.match(summary, /\| \[task-0037\]\(기록\/tasks\/task-0037-new\.md\) \| 새 알파 \|/);
  assert.match(summary, /\| 2026-10-24 \|$/m, '보류된 계획에는 링크를 걸지 않는다');
  const index = read(path.dirname(out), '기록/README.md');
  assert.match(index, /- \[AGENT_PROTOCOL_v2\.md\]\(AGENT_PROTOCOL_v2\.md\)/);
  assert.match(index, /\| \[task-0001\]\(tasks\/task-0001-req\.md\) \| 요구사항 \| alpha \| 완료 \| 4 \|/);
  assert.match(index, /\| \[task-0037\]\(tasks\/task-0037-new\.md\) \| 새 알파 \| alpha \| 계획 승인 대기 \| 1 \|/);
  assert.doesNotMatch(index + summary, /task-0013|task-0038|threads/);
  const second = publish({ status: mirrorStatus, config: MIRROR_CONFIG, repoRoot: root, out, now: new Date(NOW.getTime() + 86400000), log: () => {} });
  assert.equal(second.changed, false);
});

// ---- kit에서 더한 시험 ----

test('주격 조사: 마지막 글자에 받침이 있으면 이, 없으면(한글이 아니어도) 가', () => {
  assert.equal(withSubject('시험팀'), '시험팀이');
  assert.equal(withSubject('개발사'), '개발사가');
  assert.equal(withSubject('ACME'), 'ACME가');
});

test('게시 문구: 작성 주체 이름과 상태 안내는 설정을 따르고, 없으면 이름 없이 일반 문장을 쓴다', () => {
  const infos = selectRows({ Rows: rows }, CONFIG, { repoRoot: tempDir() });
  const named = renderSummary(infos, CONFIG, { now: NOW });
  assert.match(named, /^> 시험팀 작업 기록\(요청·계획·결과\)에서 평일 하루 한 번 자동으로 만듭니다/m);
  assert.match(named, /^> 상태는 작업 기록 기준입니다\. 배포·현장 적용·인수 완료를 뜻하지 않습니다\.$/m);
  assert.match(named, /맞지 않는 부분이 있어 시험팀이 정리 중입니다/);
  const plain = { ...CONFIG, publish: { ...CONFIG.publish, publisher: null, status_note: '상태는 기록 기준입니다.' } };
  const text = renderSummary(infos, plain, { now: NOW });
  assert.match(text, /^> 작업 기록\(요청·계획·결과\)에서/m);
  assert.match(text, /^> 상태는 기록 기준입니다\.$/m);
  assert.match(text, /맞지 않는 부분이 있어 정리 중입니다/);
  assert.match(renderIndex([], CONFIG, { now: NOW }), /^> 시험팀 협업 저장소에서 자동으로 옮긴 원문입니다/m);
  assert.match(renderIndex([], plain, { now: NOW }), /^> 협업 저장소에서 자동으로 옮긴 원문입니다/m);
});

test('게시 대상 값: 저장소·branch·경로와 sparse checkout 폴더, 값이 없으면 거절', () => {
  assert.equal(targetLines(CONFIG), 'repository=example-org/docs\nbranch=main\npath=현황/README.md\ndir=현황');
  assert.throws(() => targetLines({ ...CONFIG, publish: { ...CONFIG.publish, path: '' } }), /path/);
  assert.throws(() => targetLines({ ...CONFIG, publish: null }), /게시 설정/);
});
