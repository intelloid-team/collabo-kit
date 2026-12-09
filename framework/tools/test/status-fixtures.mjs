// 조회 시험용 가상 기록. 기록을 단계별로 만들고, 시험은 단계 사이에 조회 결과를 확인한다.
import fs from 'node:fs';
import path from 'node:path';

export function writeFixture(root, name, header, body = '') {
  const file = path.join(root, name);
  fs.writeFileSync(file, `---\n${header.trim()}\n---\n${body}\n`);
  return file;
}

// yyyyMMddTHHmmssZ → .NET ToString('o') 형식(2026-01-01T01:00:00.0000000+00:00)
function isoOf(stamp) {
  return `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}.0000000+00:00`;
}

export function addRequest(root, id, extra = '', body = '') {
  return writeFixture(root, `tasks/${id}-fixture.md`, `task_id: ${id}
title: '시험 ${id} # title'
priority: P2
status: pending
created_at: 2026-01-01T00:00:00Z
depends_on: []
${extra}`, body);
}

export function addPlan(root, id, { stamp = '20260101T010000Z', approval = 'approved', extra = '', agent = 'codex' } = {}) {
  const date = isoOf(stamp);
  return writeFixture(root, `agents/common/${id}-plan-${agent}-${stamp}.md`, `task_id: ${id}
plan_id: plan-${stamp}
agent_name: ${agent}
created_at: ${date}
approval_status: ${approval}
approved_by: user
approved_at: ${date}
previous_plan: null
${extra}`);
}

export function addResult(root, id, {
  stamp = '20260101T020000Z', status = 'completed', planStamp = '20260101T010000Z', previous = 'null', extra = '', agent = 'codex',
} = {}) {
  return writeFixture(root, `agents/common/${id}-result-${agent}-${stamp}.md`, `task_id: ${id}
result_id: result-${stamp}
plan_id: plan-${planStamp}
agent_name: ${agent}
status: ${status} # 설명용 주석
started_at: 2026-01-01T01:00:00Z
completed_at: ${isoOf(stamp)}
previous_result: ${previous}
${extra}`);
}

export function createFixtureRoot(root) {
  fs.mkdirSync(path.join(root, 'tasks'), { recursive: true });
  fs.mkdirSync(path.join(root, 'agents', 'common'), { recursive: true });
  return root;
}

// 첫 조회 전 기록
export function writeBaseFixtures(root) {
  for (let n = 1; n <= 30; n++) addRequest(root, `task-${String(n).padStart(4, '0')}`);
  addRequest(root, 'task-0001-addendum-01');
  addPlan(root, 'task-0001'); addResult(root, 'task-0001');
  addPlan(root, 'task-0002');
  addPlan(root, 'task-0003', { approval: 'pending' });
  addPlan(root, 'task-0004', { approval: 'pending' }); addResult(root, 'task-0004');
  addPlan(root, 'task-0005');
  addResult(root, 'task-0005', { status: 'partial' });
  addResult(root, 'task-0005', { stamp: '20260101T030000Z', previous: 'result-20260101T020000Z' });
  addPlan(root, 'task-0006'); addResult(root, 'task-0006');
  addPlan(root, 'task-0007'); addResult(root, 'task-0007');
  addResult(root, 'task-0008');
  writeFixture(root, 'tasks/task-0009-second-request.md', `task_id: task-0009
status: pending
created_at: 2026-01-01T00:00:00Z`);
  addPlan(root, 'task-0010');
  writeFixture(root, 'agents/common/task-0010-plan-codex-20260101T010001Z.md', `task_id: task-0010
plan_id: plan-20260101T010000Z
agent_name: codex
created_at: 2026-01-01T01:00:01Z
approval_status: approved
approved_by: user
approved_at: 2026-01-01T01:00:01Z`);
  addResult(root, 'task-0010');
  addPlan(root, 'task-0011');
  addResult(root, 'task-0011', { previous: 'result-20260101T030000Z' });
  addResult(root, 'task-0011', { stamp: '20260101T030000Z', previous: 'result-20260101T020000Z' });
  addPlan(root, 'task-0012'); addResult(root, 'task-0012', { previous: 'result-20251231T000000Z' });
  addPlan(root, 'task-0013', { approval: 'pending' });
  writeFixture(root, 'agents/common/task-0013-approval-codex-20260101T013000Z.md', `task_id: task-0013
plan_id: plan-20260101T010000Z
agent_name: codex
approval_status: approved
approved_by: user
approved_at: 2026-01-01T01:30:00Z
created_at: 2026-01-01T01:30:00Z`);
  addResult(root, 'task-0013');
  addPlan(root, 'task-0014'); addResult(root, 'task-0014');
  addPlan(root, 'task-0014', { stamp: '20260101T040000Z', approval: 'pending' });
  addPlan(root, 'task-0015'); addResult(root, 'task-0015', { status: 'complete' });
  addRequest(root, 'task-0016-addendum-01');
  writeFixture(root, 'agents/common/task-0016-addendum-01-plan-codex-20260101T010000Z.md', `task_id: task-0016
plan_id: plan-20260101T010000Z
agent_name: codex
approval_status: approved
approved_by: user
approved_at: 2026-01-01T01:00:00Z
created_at: 2026-01-01T01:00:00Z`);
  addResult(root, 'task-0016-addendum-01');
  // scalar / block / inline dependency 입력을 별도로 확인한다.
  writeFixture(root, 'tasks/task-0017-fixture.md', `task_id: task-0017
priority: P1
status: pending
created_at: 2026-01-01T00:00:00Z
depends_on: [task-0001, task-0018, task-0999]`);
  writeFixture(root, 'tasks/task-0018-fixture.md', `task_id: task-0018
status: pending
created_at: 2026-01-01T00:00:00Z
depends_on: task-0017`);
  addPlan(root, 'task-0019'); addResult(root, 'task-0019', { extra: 'deployment_status: completed' });
  writeFixture(root, 'tasks/task-0020-fixture.md', `task_id: task-0020
title: |
  multi line
status: pending
created_at: 2026-01-01T00:00:00Z`);
  writeFixture(root, 'tasks/task-0021-fixture.md', `task_id: task-0021
status: pending
created_at: 2026-01-01T00:00:00Z
depends_on:
  - task-0001
  - 'task-0002'`, ['````markdown', '---', 'task_id: task-0998', 'result_id: result-20260101T020000Z', 'status: completed', '---', '````'].join('\n'));
  // 누락 요청서와 재명명은 결과와 부모 완료에 섞지 않는다.
  addPlan(root, 'task-0900'); addResult(root, 'task-0900');
  addRequest(root, 'task-0023-addendum-01', 'renamed_from: task-0031');
  addPlan(root, 'task-0024'); addResult(root, 'task-0024', { agent: 'claude' });
  writeFixture(root, 'tasks/task-0025-fixture.json', 'not yaml');
  addPlan(root, 'task-0026');
  writeFixture(root, 'agents/common/task-0026-plan-codex-20260101T010000Z.json', `task_id: task-9999
status: completed`);
  addResult(root, 'task-0026');
  // 같은 시각의 여러 결과는 임의의 파일명 정렬로 확정하지 않는다.
  addPlan(root, 'task-0028');
  addResult(root, 'task-0028'); addResult(root, 'task-0028', { agent: 'claude', status: 'partial' });
  writeFixture(root, 'agents/common/task-0029-plan-codex-20260101T010000Z.md', `task_id: task-0029
plan_id: plan-20260101T010000Z
agent_name: codex
created_at: 2026-01-01T01:00:00Z
approval_status: approved
approved_by: user`);
  addResult(root, 'task-0029');
  writeFixture(root, 'agents/common/task-0030-readiness-codex-20260101T050000Z.md', `task_id: task-0030
status: completed
created_at: 2026-01-01T05:00:00Z`);
}

// 첫 조회 뒤 차례로 더하거나 바꾸는 기록
export const LATER_STEPS = {
  newResult(root) {
    addResult(root, 'task-0002');
  },
  chronology(root) {
    addPlan(root, 'task-0022');
    addResult(root, 'task-0022', { previous: 'result-20260101T030000Z' });
    addResult(root, 'task-0022', { stamp: '20260101T030000Z', status: 'partial' });
  },
  lateApproval(root) {
    writeFixture(root, 'agents/common/task-0027-plan-codex-20260101T010000Z.md', `task_id: task-0027
plan_id: plan-20260101T010000Z
agent_name: codex
created_at: 2026-01-01T01:00:00Z
approval_status: approved
approved_by: user
approved_at: 2026-01-01T03:00:00Z`);
    addResult(root, 'task-0027');
  },
  badApproval(root) {
    writeFixture(root, 'agents/common/task-0027-plan-codex-20260101T010000Z.md', `task_id: task-0027
plan_id: plan-20260101T010000Z
agent_name: codex
created_at: 2026-01-01T01:00:00Z
approval_status: approved
approved_by: user
approved_at: yesterday`);
  },
  quotedChain(root) {
    addRequest(root, 'task-0034');
    writeFixture(root, 'agents/common/task-0034-plan-codex-20260101T010000Z.md', `task_id: task-0034
plan_id: plan-20260101T010000Z
agent_name: codex
created_at: "2026-01-01T10:00:00+09:00"
approval_status: approved
approved_by: user
approved_at: "2026-01-01T10:30:00+09:00"`);
    writeFixture(root, 'agents/common/task-0034-result-codex-20260101T020000Z.md', `task_id: task-0034
result_id: result-20260101T020000Z
plan_id: plan-20260101T010000Z
agent_name: codex
status: partial
completed_at: "2026-01-01T02:00:00.123Z"
previous_result: null`);
    writeFixture(root, 'agents/common/task-0034-result-codex-20260101T030000Z.md', `task_id: task-0034
result_id: result-20260101T030000Z
plan_id: plan-20260101T010000Z
agent_name: codex
status: completed
completed_at: "2026-01-01T11:00:00.124+09:00"
previous_result: result-20260101T020000Z`);
  },
  quotedLate(root) {
    addRequest(root, 'task-0035');
    writeFixture(root, 'agents/common/task-0035-plan-codex-20260101T010000Z.md', `task_id: task-0035
plan_id: plan-20260101T010000Z
agent_name: codex
created_at: "2026-01-01T10:00:00+09:00"
approval_status: approved
approved_by: user
approved_at: "2026-01-01T12:00:00+09:00"`);
    addResult(root, 'task-0035');
  },
  // v2.2: 담당·승인·대상 제품과 다음 행동 필드
  ownership(root) {
    addRequest(root, 'task-0041', 'owner: kim\napprover: lee\nproducts: [alpha, beta]');
    addRequest(root, 'task-0041-addendum-01');
    addRequest(root, 'task-0042', 'owner: lee\nproducts:\n  - common');
    addPlan(root, 'task-0042', { approval: 'pending', extra: "next_actor: kim\nnext_action: 'API 계약 확인'" });
    addRequest(root, 'task-0043', 'owner: kim');
    addPlan(root, 'task-0043', { extra: 'next_actor: kim' });
    addResult(root, 'task-0043', { extra: 'next_actor: lee\nnext_action: 실기 확인' });
  },
  // v2.3 §11: 자체 result 없는 addendum을 같은 부모의 result 본문 `Collabo-Closes:` 행으로 마감
  closures(root) {
    addRequest(root, 'task-0044'); addRequest(root, 'task-0044-addendum-01'); addRequest(root, 'task-0044-addendum-02');
    addRequest(root, 'task-0045'); addRequest(root, 'task-0045-addendum-01');
    addPlan(root, 'task-0044-addendum-02'); addResult(root, 'task-0044-addendum-02', { status: 'partial' });
    addPlan(root, 'task-0044');
    writeFixture(root, 'agents/common/task-0044-result-codex-20260101T020000Z.md', `task_id: task-0044
result_id: result-20260101T020000Z
plan_id: plan-20260101T010000Z
agent_name: codex
status: completed
started_at: 2026-01-01T01:00:00Z
completed_at: 2026-01-01T02:00:00Z
previous_result: null`, [
      '본문',
      '',
      '```text',
      'Collabo-Closes: task-0044-addendum-09',
      '```',
      '',
      'Collabo-Closes: task-0044-addendum-01, task-0045-addendum-01 — 시험 마감, task-0044-addendum-02는 설명 문장이라 읽지 않는다',
      'Collabo-Closes: task-0044-addendum-02',
    ].join('\n'));
  },
};
