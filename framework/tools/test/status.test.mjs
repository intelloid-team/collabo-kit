// 조회 도구 시험: node --test "framework/tools/test/*.test.mjs"
// 첫 묶음은 가상 기록 96건으로 상태 판정을 확인한다.
// 기록을 단계별로 더하므로 조회 결과는 단계마다 미리 계산해 두고, 시험은 그 결과를 확인한다.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildStatusReport, formatJson, formatMarkdown, parseScalar, parseTime, readHeader } from '../status.mjs';
import { LATER_STEPS, addPlan, addRequest, addResult, createFixtureRoot, writeBaseFixtures, writeFixture } from './status-fixtures.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function findRow(report, id) {
  const found = report.Rows.filter((r) => r.TaskId === id);
  if (found.length !== 1) throw new Error(`잘못된 행 수 ${id} : ${found.length}`);
  return found[0];
}

const codes = (row) => row.Diagnostics.map((d) => d.Code);

function hashes(dir) {
  const out = new Map();
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const full = path.join(entry.parentPath, entry.name);
    out.set(full, crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex'));
  }
  return out;
}

function sameHashes(a, b) {
  return a.size === b.size && [...a].every(([file, hash]) => b.get(file) === hash);
}

// 독립 기준: ms까지는 Date.parse로, 남은 소수 자리는 100ns 단위로 더한다(0001-01-01 기준).
function expectedTicks(iso) {
  const m = /^(.*T\d\d:\d\d:\d\d)(?:\.(\d+))?(Z|[+-]\d\d:\d\d)$/.exec(iso);
  const digits = (m[2] ?? '').padEnd(7, '0');
  const ms = Date.parse(`${m[1]}.${digits.slice(0, 3)}${m[3]}`);
  return (BigInt(ms) + 62135596800000n) * 10000n + BigInt(Number(digits.slice(3, 7)));
}

function withTemp(prefix, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---- 가상 기록의 단계별 조회 결과 ----
const run = withTemp('collabo-status-tests-', (root) => {
  createFixtureRoot(root);
  writeBaseFixtures(root);
  const r = {};
  r.before = hashes(root);
  r.report = buildStatusReport(root);
  r.renamed = buildStatusReport(root, { task: 'task-0031' });
  r.priority = buildStatusReport(root, { order: 'priority' });
  r.filtered = buildStatusReport(root, { task: 'task-0001' });
  r.repeat = buildStatusReport(root);
  r.after = hashes(root);
  LATER_STEPS.newResult(root);
  r.updated = buildStatusReport(root);
  LATER_STEPS.chronology(root);
  r.chronology = buildStatusReport(root, { task: 'task-0022' });
  LATER_STEPS.lateApproval(root);
  r.lateApproval = buildStatusReport(root, { task: 'task-0027' });
  LATER_STEPS.badApproval(root);
  r.badApproval = buildStatusReport(root, { task: 'task-0027' });
  try {
    buildStatusReport(root, { task: 'task-0997' });
    r.notFound = false;
  } catch {
    r.notFound = true;
  }
  LATER_STEPS.quotedChain(root);
  r.quoted = buildStatusReport(root, { task: 'task-0034' });
  r.quotedHeader = readHeader(path.join(root, 'agents', 'common', 'task-0034-result-codex-20260101T030000Z.md'));
  LATER_STEPS.quotedLate(root);
  r.quotedLate = buildStatusReport(root, { task: 'task-0035' });
  LATER_STEPS.ownership(root);
  r.v22 = buildStatusReport(root);
  LATER_STEPS.closures(root);
  r.closure = buildStatusReport(root);
  return r;
});

describe('상태 판정(가상 기록)', () => {
  const { report } = run;
  const row = (id) => findRow(report, id);
  test('본문·부록·sidecar·readiness가 독립 상태로 집계되지 않음', () => assert.equal(report.Rows.length, 34));
  test('초기 pending을 후속 완료가 대체', () => assert.equal(row('task-0001').CurrentStatus, 'completed'));
  test('완료한 부모에 열린 addendum 표시', () => assert.ok(row('task-0001').OpenAddenda.includes('task-0001-addendum-01')));
  test('부모 완료를 addendum에 전파하지 않음', () => assert.equal(row('task-0001-addendum-01').CurrentStatus, 'pending'));
  test('승인만 있고 실행 기록 없으면 미확인', () => assert.equal(row('task-0002').CurrentStatus, 'execution_unconfirmed'));
  test('승인 대기 조회', () => assert.equal(row('task-0003').CurrentStatus, 'awaiting_plan_approval'));
  test('미승인 결과는 정상 완료로 판정하지 않음', () => assert.equal(row('task-0004').CurrentStatus, 'unconfirmed'));
  test('원본 완료 선언은 별도로 보존', () => assert.equal(row('task-0004').ReportedStatus, 'completed'));
  test('partial→완료 result 체인', () => assert.equal(row('task-0005').CurrentStatus, 'completed'));
  test('후속 result 근거 선택', () => assert.match(row('task-0005').ResultPath, /030000Z/));
  test('다른 task의 같은 plan/result ID를 전역 중복으로 오판하지 않음', () => {
    assert.equal(row('task-0006').CurrentStatus, 'completed');
    assert.equal(row('task-0007').CurrentStatus, 'completed');
  });
  test('없는 plan은 다른 task에서 가져오지 않음', () => assert.ok(codes(row('task-0008')).includes('missing_reference')));
  test('중복 요청서 미확인', () => assert.equal(row('task-0009').CurrentStatus, 'unconfirmed'));
  test('같은 task/agent ID 중복 표시', () => assert.ok(codes(row('task-0010')).includes('duplicate_artifact_id')));
  test('순환 결과 체인 미확인', () => assert.equal(row('task-0011').CurrentStatus, 'unconfirmed'));
  test('순환 원인 표시', () => assert.ok(codes(row('task-0011')).includes('chain_cycle')));
  test('끊긴 이전 결과 체인 미확인', () => assert.equal(row('task-0012').CurrentStatus, 'unconfirmed'));
  test('독립 승인 부속 기록을 plan 승인으로 연결', () => assert.equal(row('task-0013').CurrentStatus, 'completed'));
  test('원본 승인 근거 노출', () => assert.match(row('task-0013').ApprovalSource, /approval-codex/));
  test('완료 후 새 pending plan 대기 상태 노출', () => assert.equal(row('task-0014').CurrentStatus, 'awaiting_plan_approval'));
  test('새 plan과 기존 완료 선언을 분리', () => assert.equal(row('task-0014').ReportedStatus, 'completed'));
  test('비표준 complete를 조용히 completed로 변환하지 않음', () => {
    assert.equal(row('task-0015').CurrentStatus, 'unconfirmed');
    assert.equal(row('task-0015').ReportedStatus, 'complete');
  });
  test('부모 header만 쓴 legacy addendum을 파일명으로 분리해 경고', () => assert.ok(codes(row('task-0016-addendum-01')).includes('legacy_parent_id')));
  test('legacy 자식의 결과가 부모 완료로 섞이지 않음', () => assert.equal(row('task-0016').CurrentStatus, 'pending'));
  test('순환 의존성 경고', () => assert.ok(codes(row('task-0017')).includes('dependency_cycle')));
  test('누락 의존성 표시', () => assert.equal(row('task-0017').DependencyState.filter((d) => d.Status === 'missing').length, 1));
  test('scalar depends_on 처리', () => assert.equal(row('task-0018').DependsOn.length, 1));
  test('quoted #는 주석으로 삭제하지 않음', () => assert.equal(row('task-0019').Title, '시험 task-0019 # title'));
  test('명시된 배포 증적 필드만 표시', () => assert.equal(row('task-0019').Evidence.deployment, 'completed'));
  test('결과 완료가 고객 인수 완료를 의미하지 않음', () => assert.equal(row('task-0019').Evidence.customer_acceptance, 'unknown'));
  test('해석하지 못하는 metadata는 미확인', () => assert.equal(row('task-0020').CurrentStatus, 'unconfirmed'));
  test('block depends_on 처리', () => assert.equal(row('task-0021').DependsOn.length, 2));
  test('고아 plan/result에 원 요청서 누락 표시', () => assert.equal(row('task-0900').CurrentStatus, 'unconfirmed'));
  test('재명명된 ID를 유일한 원본 근거로 조회', () => assert.equal(run.renamed.Rows[0].TaskId, 'task-0023-addendum-01'));
  test('다른 agent result의 유일한 같은 task plan 재사용', () => assert.equal(row('task-0024').CurrentStatus, 'completed'));
  test('지원하지 않는 정본 포맷을 생략하지 않고 경고', () => assert.ok(codes(row('task-0025')).includes('unsupported_format')));
  test('Markdown 정본의 sidecar를 중복 상태로 읽지 않음', () => assert.equal(row('task-0026').CurrentStatus, 'completed'));
  test('같은 시각의 서로 다른 result는 최신판 모호성 표시', () => assert.equal(row('task-0028').CurrentStatus, 'unconfirmed'));
  test('승인자/시각 없는 승인은 증거 부족 표시', () => assert.equal(row('task-0029').CurrentStatus, 'unconfirmed'));
  test('readiness 노트의 completed를 result로 취급하지 않음', () => assert.equal(row('task-0030').CurrentStatus, 'pending'));
  test('원본 priority 정렬과 같은 우선순위 ID 정렬', () => assert.equal(run.priority.Rows[0].TaskId, 'task-0017'));
  test('부모 조회에 addendum 포함', () => assert.equal(run.filtered.Rows.length, 2));
  test('Markdown 근거 링크 제공', () => assert.match(formatMarkdown(run.filtered), /\[task-0001-fixture\.md\]\(.*tasks\/task-0001-fixture\.md\)/));
  test('같은 원본 조회의 결정적 출력', () => assert.equal(JSON.stringify(report), JSON.stringify(run.repeat)));
  test('조회가 fixture 파일 내용/개수를 변경하지 않음', () => assert.ok(sameHashes(run.before, run.after)));
  test('새 원본 추가 후 재조회만으로 반영', () => assert.equal(findRow(run.updated, 'task-0002').CurrentStatus, 'completed'));
  test('날짜만이 아니라 명시적 체인 끝의 결과를 표시', () => assert.equal(run.chronology.Rows[0].ReportedStatus, 'completed'));
  test('체인 시각 역전은 완료 판정을 보류', () => {
    assert.equal(run.chronology.Rows[0].CurrentStatus, 'unconfirmed');
    assert.ok(codes(run.chronology.Rows[0]).includes('chain_time_conflict'));
  });
  test('결과 이후의 승인을 소급 완료 근거로 쓰지 않음', () => {
    assert.equal(run.lateApproval.Rows[0].CurrentStatus, 'unconfirmed');
    assert.ok(codes(run.lateApproval.Rows[0]).includes('approval_after_result'));
  });
  test('날짜가 아닌 승인 시각은 미확인', () => {
    assert.equal(run.badApproval.Rows[0].CurrentStatus, 'unconfirmed');
    assert.ok(codes(run.badApproval.Rows[0]).includes('invalid_approval_time'));
  });
  test('없는 task를 조용히 빈 정상 결과로 반환하지 않음', () => assert.equal(run.notFound, true));

  // quoted scalar는 JSON 날짜 변환·로컬 시간대와 무관하게 원문 문자열이어야 한다.
  const timestampCases = [
    ['"2026-10-02T03:04:05Z"', '2026-10-02T03:04:05Z'],
    ['"2026-10-02T03:04:05.052Z"', '2026-10-02T03:04:05.052Z'],
    ['"2026-10-02T12:04:05+09:00"', '2026-10-02T12:04:05+09:00'],
    ['"2026-10-02T12:04:05.0521234+09:00"', '2026-10-02T12:04:05.0521234+09:00'],
    ['"2026-10-01T23:34:05-03:30"', '2026-10-01T23:34:05-03:30'],
    ['"2026-10-02T03:04:05+00:00"', '2026-10-02T03:04:05+00:00'],
    ["'2026-10-02T12:04:05+09:00'", '2026-10-02T12:04:05+09:00'],
    ['2026-10-02T03:04:05.052Z', '2026-10-02T03:04:05.052Z'],
    ['"2026-10-02T12:04:05+09:00" # 승인 메모', '2026-10-02T12:04:05+09:00'],
  ];
  for (const [raw, expected] of timestampCases) {
    test(`날짜 scalar 원문/타입 보존: ${raw}`, () => assert.equal(parseScalar(raw), expected));
    test(`날짜 scalar timezone/fraction 해석: ${raw}`, () => assert.equal(parseTime(parseScalar(raw)), expectedTicks(expected)));
  }
  const textCases = [
    [String.raw`""`, ''],
    [String.raw`"null"`, 'null'],
    [String.raw`"한글 \"제목\" \\ 경로 \u0041 \uD83D\uDE00"`, '한글 "제목" \\ 경로 A \u{1F600}'],
    [String.raw`"본문\n다음 줄 # 문자열" # 바깥 주석`, '본문\n다음 줄 # 문자열'],
  ];
  for (const [raw, expected] of textCases) {
    test(`빈값/JSON escape 원문 의미 보존: ${raw}`, () => assert.equal(parseScalar(raw), expected));
  }
  for (const raw of [String.raw`"bad\q"`, '"닫히지 않은 문자열']) {
    test(`잘못된 quoted scalar 거부: ${raw}`, () => assert.throws(() => parseScalar(raw)));
  }
  for (const raw of ['"2026-10-02T03:04:05"', '"2026-02-30T03:04:05Z"', '"yesterday"']) {
    test(`timezone 누락/유효하지 않은 날짜 거부: ${raw}`, () => assert.equal(parseTime(parseScalar(raw)), null));
  }
  // 호출 환경의 시간대(TZ)와 무관하게 같은 시각으로 해석하는지 확인한다.
  for (const zone of ['UTC', 'Asia/Seoul']) {
    test(`호출 환경 TZ=${zone} 와 독립인 문자열 해석`, () => {
      const saved = process.env.TZ;
      try {
        process.env.TZ = zone;
        const decoded = parseScalar('"2026-10-02T12:04:05.052+09:00"');
        assert.equal(decoded, '2026-10-02T12:04:05.052+09:00');
        assert.equal(parseTime(decoded), expectedTicks('2026-10-02T12:04:05.052+09:00'));
      } finally {
        if (saved === undefined) delete process.env.TZ;
        else process.env.TZ = saved;
      }
    });
  }

  const quotedRow = run.quoted.Rows[0];
  test('quoted ISO plan/승인/이전 result 체인의 정상 완료', () => {
    assert.equal(quotedRow.CurrentStatus, 'completed');
    assert.equal(quotedRow.Diagnostics.length, 0);
  });
  test('quoted 체인의 최신 결과/승인 연결', () => {
    assert.match(quotedRow.ResultPath, /030000Z/);
    assert.equal(quotedRow.PlanApproval, 'approved');
  });
  test('frontmatter에서도 offset/fraction 문자열 보존', () => assert.equal(run.quotedHeader.data.get('completed_at'), '2026-01-01T11:00:00.124+09:00'));
  test('quoted offset 승인도 결과 이후이면 소급 완료 금지', () => {
    assert.equal(run.quotedLate.Rows[0].CurrentStatus, 'unconfirmed');
    assert.ok(codes(run.quotedLate.Rows[0]).includes('approval_after_result'));
  });

  // v2.2: 담당·승인·대상 제품과 다음 행동 필드
  const v22 = (id) => findRow(run.v22, id);
  test('v2.2 owner·approver·inline products 읽기', () => {
    assert.equal(v22('task-0041').Owner, 'kim');
    assert.equal(v22('task-0041').Approver, 'lee');
    assert.deepEqual(v22('task-0041').Products, ['alpha', 'beta']);
  });
  test('addendum은 부모 담당·승인·제품을 상속', () => {
    assert.equal(v22('task-0041-addendum-01').Owner, 'kim');
    assert.equal(v22('task-0041-addendum-01').Approver, 'lee');
    assert.deepEqual(v22('task-0041-addendum-01').Products, ['alpha', 'beta']);
  });
  test('block products 읽기, 없는 approver는 null', () => {
    assert.deepEqual(v22('task-0042').Products, ['common']);
    assert.equal(v22('task-0042').Approver, null);
  });
  test('처리되지 않은 새 계획의 next_actor·next_action 사용', () => {
    assert.equal(v22('task-0042').CurrentStatus, 'awaiting_plan_approval');
    assert.equal(v22('task-0042').NextActor, 'kim');
    assert.equal(v22('task-0042').NextAction, 'API 계약 확인');
  });
  test('결과가 최신이면 결과의 next_actor 사용', () => {
    assert.equal(v22('task-0043').NextActor, 'lee');
    assert.equal(v22('task-0043').NextAction, '실기 확인');
    assert.match(v22('task-0043').NextSource, /task-0043-result-/);
  });
  test('JSON 출력에 v2.2 필드 포함', () => {
    const j41 = JSON.parse(formatJson(run.v22)).Rows.find((r) => r.TaskId === 'task-0041');
    assert.equal(j41.Owner, 'kim');
    assert.equal(j41.Products.length, 2);
    assert.ok('NextActor' in j41);
  });

  // v2.3 §11: 자체 result 없는 addendum을 같은 부모의 result 본문 `Collabo-Closes:` 행으로 마감
  const closed = (id) => findRow(run.closure, id);
  test('부모 result의 마감 행으로 addendum 완료·근거 연결', () => {
    const c01 = closed('task-0044-addendum-01');
    assert.equal(c01.CurrentStatus, 'completed');
    assert.match(c01.ClosedBy, /task-0044-result-codex-/);
    assert.equal(c01.ResultPath, c01.ClosedBy);
  });
  test('마감한 addendum은 부모의 열린 addendum에서 빠짐', () => assert.ok(!closed('task-0044').OpenAddenda.includes('task-0044-addendum-01')));
  test('다른 부모의 addendum은 마감하지 않음', () => assert.equal(closed('task-0045-addendum-01').CurrentStatus, 'pending'));
  test('자체 result가 있으면 마감 행보다 자체 기록 우선', () => {
    assert.equal(closed('task-0044-addendum-02').CurrentStatus, 'partial');
    assert.equal(closed('task-0044-addendum-02').ClosedBy, null);
  });
  test('적용하지 않은 마감 행은 부모 행에 경고', () => assert.equal(codes(closed('task-0044')).filter((c) => c === 'closure_not_applied').length, 2));
  test('코드 블록 안의 마감 행은 읽지 않음', () => assert.ok(!run.closure.Rows.some((r) => r.TaskId === 'task-0044-addendum-09')));
});

// ---- 실제 기록 시험을 어느 기록에나 쓸 수 있게 바꾼 것(이 저장소의 기록과, kit 저장소에서는 예제에도 돌린다) ----
// 예제(examples/sample)는 kit 저장소에만 있다. 새 프로젝트의 첫 설정이 지우므로 없으면 건너뛴다.
const SAMPLE = path.join(REPO_ROOT, 'examples', 'sample');
const HAS_SAMPLE = fs.existsSync(SAMPLE);
const corpora = [['이 저장소 기록', REPO_ROOT], ...(HAS_SAMPLE ? [['예제', SAMPLE]] : [])];
for (const [label, corpus] of corpora) {
  describe(`일반 시험: ${label}`, () => {
    const tasksBefore = hashes(path.join(corpus, 'tasks'));
    const commonBefore = hashes(path.join(corpus, 'agents', 'common'));
    const actual = buildStatusReport(corpus);
    // 프로젝트 루트 입력: 기록을 임시 프로젝트의 collabo/ 아래에 복사해 두 입력 경로를 비교한다.
    const [fromProject, fromCollabo] = withTemp('collabo-status-corpus-', (project) => {
      for (const dir of ['tasks', path.join('agents', 'common')]) {
        fs.cpSync(path.join(corpus, dir), path.join(project, 'collabo', dir), { recursive: true });
      }
      return [buildStatusReport(project, { order: 'priority' }), buildStatusReport(path.join(project, 'collabo'), { order: 'priority' })];
    });
    const tasksAfter = hashes(path.join(corpus, 'tasks'));
    const commonAfter = hashes(path.join(corpus, 'agents', 'common'));
    test('전체 기록 조회', () => {
      assert.equal(actual.Rows.length, actual.TotalTaskCount);
      const requested = fs.readdirSync(path.join(corpus, 'tasks'))
        .map((name) => /^(task-[0-9]{4}(?:-addendum-[0-9]{2})?)(?:-[^.]*)?\.md$/.exec(name)?.[1]).filter(Boolean);
      const rows = new Set(actual.Rows.map((r) => r.TaskId));
      assert.deepEqual(requested.filter((id) => !rows.has(id)), []);
    });
    test('출력 근거 파일이 모두 존재', () => {
      const base = path.dirname(actual.SourceRoot);
      const paths = actual.Rows.flatMap((r) => [...r.RequestPaths, r.PlanPath, r.ResultPath, r.ApprovalSource]).filter(Boolean);
      assert.deepEqual(paths.filter((p) => !fs.existsSync(path.join(base, p))), []);
    });
    test('프로젝트 루트 입력과 priority 모드에서도 전체 항목 유지', () => {
      assert.deepEqual(fromProject, fromCollabo);
      assert.deepEqual(fromProject.Rows.map((r) => r.TaskId).sort(), actual.Rows.map((r) => r.TaskId));
    });
    test('조회 전후 요청서 SHA256 동일', () => assert.ok(sameHashes(tasksBefore, tasksAfter)));
    test('조회 전후 plan/result 기록 SHA256 동일', () => assert.ok(sameHashes(commonBefore, commonAfter)));
  });
}

describe('일반 시험: 예제 내용', { skip: HAS_SAMPLE ? false : '예제(examples/sample)는 kit 저장소에만 있다' }, () => {
  if (!HAS_SAMPLE) return;
  const sample = buildStatusReport(SAMPLE);
  test('완료된 task는 경고 없이 completed', () => {
    assert.equal(findRow(sample, 'task-0001').CurrentStatus, 'completed');
    assert.deepEqual(findRow(sample, 'task-0001').Diagnostics, []);
  });
  test('담당 미정 task는 선행 task 완료 상태와 함께 pending', () => {
    const row = findRow(sample, 'task-0002');
    assert.equal(row.CurrentStatus, 'pending');
    assert.equal(row.Owner, 'unassigned');
    assert.deepEqual(row.DependencyState, [{ TaskId: 'task-0001', ResolvedTaskId: 'task-0001', Status: 'completed' }]);
  });
});

// ---- 2026-11-02 결정: PowerShell(.NET) 고유 동작은 따르지 않고 검사 도구와 같은 규칙을 쓴다 ----
describe('명확한 규칙(PowerShell 고유 동작을 따르지 않음)', () => {
  const header = (id) => `task_id: ${id}\nstatus: pending\ncreated_at: 2026-01-01T00:00:00Z`;
  const report = withTemp('collabo-status-rules-', (root) => {
    createFixtureRoot(root);
    writeFixture(root, 'tasks/task-0101-fixture.md', 'task_id: task-0101\nStatus: completed\ncreated_at: 2026-01-01T00:00:00Z');
    addRequest(root, 'task-0102');
    addPlan(root, 'task-0102', { approval: 'Approved' });
    addRequest(root, 'task-0103');
    addPlan(root, 'task-0103');
    addResult(root, 'task-0103', { previous: 'NULL' });
    writeFixture(root, 'tasks/task-\uFF10\uFF11\uFF10\uFF14-fixture.md', header('task-0104'));
    writeFixture(root, 'tasks/.task-0105-draft.md', header('task-0105'));
    writeFixture(root, 'tasks/task-0106-fixture.MD', header('task-0106'));
    fs.writeFileSync(path.join(root, 'tasks', 'task-0107-fixture.md'), `\uFEFF---\r\n${header('task-0107').replaceAll('\n', '\r\n')}\r\n---\r\n`);
    fs.writeFileSync(path.join(root, 'tasks', 'task-0108-fixture.md'), Buffer.concat([
      Buffer.from('---\ntask_id: task-0108\ntitle: '), Buffer.from([0xff]), Buffer.from('\nstatus: pending\ncreated_at: 2026-01-01T00:00:00Z\n---\n'),
    ]));
    fs.writeFileSync(path.join(root, 'tasks', 'task-0109-fixture.md'), Buffer.concat([
      Buffer.from(`---\n${header('task-0109')}\n---\n`), Buffer.from([0xff, 0xfe]), Buffer.from('\n'),
    ]));
    addRequest(root, 'task-0110');
    writeFixture(root, 'agents/common/task-0110-plan-codex-20260101T010000Z.md',
      'task_id: task-0110\nplan_id: plan-20260101T010000Z\nagent_name: codex\ncreated_at: 2026-01-01 01:00:00Z\napproval_status: pending');
    addRequest(root, 'task-0111');
    addRequest(root, 'task-0111-addendum-01');
    addPlan(root, 'task-0111');
    writeFixture(root, 'agents/common/task-0111-result-codex-20260101T020000Z.md',
      'task_id: task-0111\nresult_id: result-20260101T020000Z\nplan_id: plan-20260101T010000Z\nagent_name: codex\nstatus: completed\ncompleted_at: 2026-01-01T02:00:00Z',
      'collabo-closes: task-0111-addendum-01');
    return buildStatusReport(root);
  });
  const row = (id) => findRow(report, id);
  test('키 이름은 대소문자를 구분한다(Status는 status가 아님)', () => {
    assert.equal(row('task-0101').CurrentStatus, 'pending');
    assert.equal(row('task-0101').SourceStatus, null);
  });
  test('승인 값은 대소문자를 구분한다(Approved는 비표준)', () => {
    assert.equal(row('task-0102').PlanApproval, 'unknown');
    assert.ok(codes(row('task-0102')).includes('unknown_approval'));
  });
  test('NULL은 null이 아니라 값이다', () => assert.ok(codes(row('task-0103')).includes('missing_reference')));
  test('전각 숫자 파일 이름은 task 기록이 아니다', () => assert.ok(!report.Rows.some((r) => r.TaskId === 'task-0104')));
  test('점으로 시작하는 파일과 대문자 확장자는 읽지 않는다', () => {
    assert.ok(!report.Rows.some((r) => r.TaskId === 'task-0105' || r.TaskId === 'task-0106'));
    assert.equal(report.SourceCount, 16);
  });
  test('UTF-8 BOM과 CRLF는 같은 결과', () => {
    assert.equal(row('task-0107').CurrentStatus, 'pending');
    assert.deepEqual(row('task-0107').Diagnostics, []);
  });
  test('frontmatter의 잘못된 UTF-8은 오류, 본문의 것은 보지 않는다', () => {
    assert.equal(row('task-0108').CurrentStatus, 'unconfirmed');
    assert.ok(row('task-0108').Diagnostics.some((d) => d.Message === 'invalid_header:UTF-8로 읽을 수 없는 바이트가 있다'));
    assert.deepEqual(row('task-0109').Diagnostics, []);
  });
  test('ISO 8601 밖의 시각(공백 구분)은 시각으로 보지 않는다', () => assert.ok(codes(row('task-0110')).includes('missing_timestamp')));
  test('마감 행 머리 Collabo-Closes:는 대소문자를 구분한다', () => assert.equal(row('task-0111-addendum-01').CurrentStatus, 'pending'));
});
