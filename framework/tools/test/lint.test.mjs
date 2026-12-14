import test from 'node:test';
import assert from 'node:assert/strict';
import { lintRange } from '../lint.mjs';
import { CONFIG, baseRepo, write, remove, commit, commitAs, g, task, addendum, plan, result } from './helpers.mjs';

const T0 = '20261024T010000Z';
const T1 = '20261024T020000Z';
const PLAN = `agents/common/task-0037-plan-claude-${T0}.md`;
const RESULT = `agents/common/task-0037-result-claude-${T1}.md`;

function lint(root, base, head = 'HEAD') {
  const report = lintRange(root, base, head, CONFIG);
  return { errors: report.errors.map((e) => e.message).join('\n'), warnings: report.warnings.map((e) => e.message).join('\n'), report };
}

function withTask(fields = { owner: 'lee', approver: 'kim', products: ['alpha'] }) {
  const repo = baseRepo();
  write(repo.root, 'tasks/task-0037-pilot.md', task('task-0037', fields));
  write(repo.root, 'tasks/NEXT_ID', '0038\nlast: task-0037-pilot.md\n');
  repo.task = commit(repo.root, 'task-0037');
  return repo;
}

test('새 task와 NEXT_ID를 같은 commit으로 올리면 통과', () => {
  const { root, base } = withTask();
  const { errors } = lint(root, base);
  assert.equal(errors, '');
});

test('NEXT_ID를 올리지 않으면 오류', () => {
  const { root, base } = baseRepo();
  write(root, 'tasks/task-0037-pilot.md', task('task-0037', { owner: 'lee', approver: 'kim', products: ['alpha'] }));
  commit(root, 'task only');
  const { errors } = lint(root, base);
  assert.match(errors, /NEXT_ID를 0038 이상으로/);
  assert.match(errors, /가장 큰 task 번호\(0037\)보다 커야/);
});

test('task-0037부터 owner·approver·products 필수, 사람 ID와 제품 값 검사', () => {
  const { root, base } = withTask({ owner: 'nobody', products: ['web'] });
  const { errors } = lint(root, base);
  assert.match(errors, /필수 키 없음: approver/);
  assert.match(errors, /owner 값\('nobody'\)이/);
  assert.match(errors, /products 값\('web'\)은/);
});

test('같은 번호를 동시에 잡으면 중복과 번호 재사용을 잡는다', () => {
  const repo = withTask();
  write(repo.root, 'tasks/task-0037-other.md', task('task-0037', { owner: 'lee', approver: 'kim', products: ['alpha'] }));
  commit(repo.root, 'second 0037');
  const { errors } = lint(repo.root, repo.task);
  assert.match(errors, /요청서 ID 중복: task-0037/);
  assert.match(errors, /번호 재사용/);
});

test('기존 중복 ID는 경고만', () => {
  const { root, base } = baseRepo();
  write(root, 'tasks/task-0013-legacy.md', task('task-0013'));
  write(root, 'tasks/task-0013-addendum-01-a.md', addendum('task-0013-addendum-01', { title: 'a' }));
  write(root, 'tasks/task-0013-addendum-01-b.md', addendum('task-0013-addendum-01', { title: 'b' }));
  commit(root, 'legacy');
  const { errors, warnings } = lint(root, 'HEAD', 'HEAD');
  assert.equal(errors, '');
  assert.match(warnings, /기존 기록의 요청서 ID 중복/);
  assert.ok(base);
});

test('새 plan은 pending, 스스로 승인하면 오류', () => {
  const repo = withTask();
  write(repo.root, PLAN, plan('task-0037', T0, { approval_status: 'approved', approved_by: 'kim', approved_at: '2026-10-24T10:00:00+09:00' }));
  commit(repo.root, 'plan');
  const { errors } = lint(repo.root, repo.task);
  assert.match(errors, /pending으로 발행한다/);
  assert.match(errors, /approved_by 값은 null/);
});

test('plan_id·task_id·agent_name은 파일명과 같아야 한다', () => {
  const repo = withTask();
  write(repo.root, PLAN, plan('task-0036', '20261024T999999Z', { agent: 'codex' }));
  commit(repo.root, 'bad plan');
  const { errors } = lint(repo.root, repo.task);
  assert.match(errors, /plan_id는 plan-20261024T010000Z/);
  assert.match(errors, /task_id\(task-0036\)가 파일명\(task-0037\)/);
  assert.match(errors, /agent_name\(codex\)이 파일명\(claude\)/);
});

test('승인 3필드만 바꾸는 승인은 통과, 승인자가 아니면 오류', () => {
  const repo = withTask();
  write(repo.root, PLAN, plan('task-0037', T0));
  const published = commit(repo.root, 'plan');
  write(repo.root, PLAN, plan('task-0037', T0, { approval_status: 'approved', approved_by: 'kim', approved_at: '2026-10-24T11:00:00+09:00' }));
  commit(repo.root, 'approve');
  assert.equal(lint(repo.root, published).errors, '');
  g(repo.root, 'reset', '-q', '--hard', published);
  write(repo.root, PLAN, plan('task-0037', T0, { approval_status: 'approved', approved_by: 'lee', approved_at: '2026-10-24T11:00:00+09:00' }));
  commit(repo.root, 'approve by owner');
  assert.match(lint(repo.root, published).errors, /task-0037의 승인자가 아니다: lee/);
});

test('plan 본문 수정은 오류, Collabo-Override는 경고로 낮춘다', () => {
  const repo = withTask();
  write(repo.root, PLAN, plan('task-0037', T0));
  const published = commit(repo.root, 'plan');
  write(repo.root, PLAN, plan('task-0037', T0, {}, '바뀐 본문'));
  commit(repo.root, 'edit plan');
  assert.match(lint(repo.root, published).errors, /승인 3필드 외에 바꿀 수 없다/);
  g(repo.root, 'commit', '-q', '--amend', '-m', 'edit plan\n\nCollabo-Override: 사용자 요청 중복 정리');
  const after = lint(repo.root, published);
  assert.equal(after.errors, '');
  assert.match(after.warnings, /Collabo-Override: 사용자 요청 중복 정리/);
});

test('승인 전 result는 오류, plan 발행 → 승인 → result 순서는 통과', () => {
  const repo = withTask();
  write(repo.root, PLAN, plan('task-0037', T0));
  write(repo.root, RESULT, result('task-0037', T1, T0));
  commit(repo.root, 'plan and result');
  assert.match(lint(repo.root, repo.task).errors, /승인되지 않았다/);
  g(repo.root, 'reset', '-q', '--hard', repo.task);
  write(repo.root, PLAN, plan('task-0037', T0));
  commit(repo.root, 'plan');
  write(repo.root, PLAN, plan('task-0037', T0, { approval_status: 'approved', approved_by: 'kim', approved_at: '2026-10-24T10:30:00+09:00' }));
  commit(repo.root, 'approve');
  write(repo.root, RESULT, result('task-0037', T1, T0));
  commit(repo.root, 'result');
  assert.equal(lint(repo.root, repo.task).errors, '');
});

test('발행된 result 수정·삭제와 threads 고쳐 쓰기는 오류', () => {
  const repo = withTask();
  write(repo.root, PLAN, plan('task-0037', T0, { approval_status: 'approved', approved_by: 'kim', approved_at: '2026-10-24T10:30:00+09:00' }));
  write(repo.root, RESULT, result('task-0037', T1, T0));
  write(repo.root, 'threads/task-0037.md', '# 기록\n\n첫 댓글\n');
  const published = commit(repo.root, 'publish\n\nCollabo-Override: 시험 준비');
  write(repo.root, 'threads/task-0037.md', '# 기록\n\n첫 댓글\n\n둘째 댓글\n');
  commit(repo.root, 'append');
  assert.equal(lint(repo.root, published).errors, '');
  write(repo.root, RESULT, result('task-0037', T1, T0, { status: 'partial' }));
  write(repo.root, 'threads/task-0037.md', '# 바뀐 기록\n');
  commit(repo.root, 'rewrite');
  remove(repo.root, PLAN);
  commit(repo.root, 'delete');
  const { errors } = lint(repo.root, published);
  assert.match(errors, /발행된 result는 고치지 않는다/);
  assert.match(errors, /threads 기록은 뒤에 추가만/);
  assert.match(errors, /협업 기록은 삭제하지 않는다/);
});

test('별도 승인 파일·이름 규칙 위반·NEXT_ID 감소', () => {
  const repo = withTask();
  write(repo.root, 'agents/common/task-0037-approval-kim-20261024T030000Z.md',
    '---\nplan_id: plan-20261024T010000Z\napproval_status: approved\n---\n');
  write(repo.root, 'tasks/Task 37.md', 'x');
  write(repo.root, 'tasks/NEXT_ID', '0030\nlast: x\n');
  commit(repo.root, 'bad');
  const { errors } = lint(repo.root, repo.task);
  assert.match(errors, /별도 승인 파일은 만들지 않는다/);
  assert.match(errors, /요청서 이름 규칙/);
  assert.match(errors, /NEXT_ID를 줄이지 않는다/);
});

test('addendum은 부모를 확인하고 title이 없으면 경고', () => {
  const repo = withTask();
  write(repo.root, 'tasks/task-0037-addendum-01-scope.md', addendum('task-0037-addendum-01'));
  write(repo.root, 'tasks/task-0099-addendum-01-orphan.md', addendum('task-0099-addendum-01', { title: '고아' }));
  commit(repo.root, 'addenda');
  const { errors, warnings } = lint(repo.root, repo.task);
  assert.match(warnings, /title이 없어/);
  assert.match(errors, /부모 요청서\(task-0099\)가 없다/);
});

test('frontmatter 값 해석 오류(따옴표 없는 콜론)를 잡는다', () => {
  const repo = withTask();
  write(repo.root, PLAN, plan('task-0037', T0).replace('approach: test', 'approach: test\nnext_action: 실기 확인: 3단계'));
  commit(repo.root, 'plan');
  assert.match(lint(repo.root, repo.task).errors, /next_action: 지원하지 않는 값/);
});

test('강제 push로 기준 commit이 사라지면 오류, 기준이 없으면 트리 검사만', () => {
  const repo = withTask();
  write(repo.root, 'threads/task-0037.md', '# 기록\n');
  const pushed = commit(repo.root, 'thread');
  g(repo.root, 'reset', '-q', '--hard', repo.task);
  write(repo.root, 'threads/task-0037.md', '# 다른 기록\n');
  commit(repo.root, 'rewritten history');
  assert.match(lint(repo.root, pushed).errors, /이력이 덮어써졌다/);
  const treeOnly = lint(repo.root, '0000000000000000000000000000000000000000');
  assert.equal(treeOnly.errors, '');
});

test('담당 미정 task는 만들 수 있지만, 맡기 전에는 plan을 발행할 수 없다', () => {
  const repo = withTask({ owner: 'unassigned', approver: 'kim', products: ['alpha'] });
  assert.equal(lint(repo.root, repo.base).errors, '');
  write(repo.root, PLAN, plan('task-0037', T0));
  commit(repo.root, 'plan before claim');
  assert.match(lint(repo.root, repo.task).errors, /담당이 정해지지 않은 task에는 plan을 발행하지 않는다/);
});

test('owner 행만 바꾸는 맡기·넘기기는 언제든 허용하고, 다른 수정은 계획 뒤 경고한다', () => {
  const repo = withTask({ owner: 'unassigned', approver: 'kim', products: ['alpha'] });
  write(repo.root, 'tasks/task-0037-pilot.md', task('task-0037', { owner: 'lee', approver: 'kim', products: ['alpha'] }));
  commit(repo.root, 'claim');
  write(repo.root, PLAN, plan('task-0037', T0));
  const planned = commit(repo.root, 'plan after claim');
  assert.equal(lint(repo.root, repo.task).errors, '');
  write(repo.root, 'tasks/task-0037-pilot.md', task('task-0037', { owner: 'park', approver: 'kim', products: ['alpha'] }));
  commitAs(repo.root, 'hand over', '홍길동 <lee@example.com>');
  const handover = lint(repo.root, planned);
  assert.equal(handover.errors, '');
  assert.doesNotMatch(handover.warnings, /계획이 발행된 뒤 요청서를 고쳤다/);
  write(repo.root, 'tasks/task-0037-pilot.md', task('task-0037', { owner: 'nobody', approver: 'kim', products: ['alpha'], title: '범위 변경' }));
  commit(repo.root, 'bad edit');
  const edited = lint(repo.root, planned);
  assert.match(edited.errors, /owner 값\('nobody'\)이/);
  assert.match(edited.warnings, /계획이 발행된 뒤 요청서를 고쳤다/);
});

test('협업 기록을 바꾼 commit의 작성자가 people에 없으면 경고한다', () => {
  const repo = withTask();
  write(repo.root, 'threads/task-0037.md', '# 기록\n');
  commitAs(repo.root, 'thread by lee', '홍길동 <lee@example.com>');
  const known = lint(repo.root, repo.task);
  assert.doesNotMatch(known.warnings, /작성자 이메일/);
  write(repo.root, 'threads/task-0037.md', '# 기록\n\n추가\n');
  commitAs(repo.root, 'thread by stranger', 'Someone <someone@example.com>');
  write(repo.root, 'README.md', '# 기록 밖 파일\n');
  commitAs(repo.root, 'readme by stranger', 'Someone <someone@example.com>');
  const unknown = lint(repo.root, repo.task);
  assert.equal((unknown.warnings.match(/작성자 이메일\(someone@example\.com\)/g) || []).length, 1, '기록 밖 파일만 바꾼 commit은 경고하지 않는다');
  assert.equal(unknown.errors, '');
});

test('이미 담당이 있는 task의 owner는 담당자 본인이나 승인자만 바꾸고, 다른 사람이 바꾸면 오류(Collabo-Override는 경고)', () => {
  const change = (owner, author, message = 'owner 변경', from = 'lee') => {
    const repo = withTask({ owner: from, approver: 'kim', products: ['alpha'] });
    write(repo.root, 'tasks/task-0037-pilot.md', task('task-0037', { owner, approver: 'kim', products: ['alpha'] }));
    commitAs(repo.root, message, author);
    return lint(repo.root, repo.task);
  };
  const takeover = change('park', 'park <park@example.com>');
  assert.match(takeover.errors, /다른 사람의 담당을 바꿨다\(lee → park\)/, '담당자가 아닌 사람이 자기로 바꾸면 오류');
  assert.match(change('lee', '홍길동 <lee@example.com>', 'owner 변경', 'park').errors, /다른 사람의 담당을 바꿨다\(park → lee\)/, '등록된 사람이라도 담당자·승인자가 아니면 오류');
  assert.equal(change('park', 'kim <kim@example.com>').errors, '', '승인자의 재지정은 허용');
  assert.equal(change('unassigned', '홍길동 <lee@example.com>').errors, '', '담당자 본인이 내려놓기는 허용');
  const agreed = change('park', 'park <park@example.com>', 'owner 인수\n\nCollabo-Override: lee와 정한 인수');
  assert.equal(agreed.errors, '');
  assert.match(agreed.warnings, /다른 사람의 담당을 바꿨다.*\[Collabo-Override: lee와 정한 인수\]/);
});

test('merge에서 충돌을 풀며 먼저 맡은 다른 사람의 담당을 버리거나 새 담당을 적으면 오류, 양쪽 변경을 합치기만 하면 통과', () => {
  const setOwner = (repo, owner, author) => {
    write(repo.root, 'tasks/task-0037-pilot.md', task('task-0037', { owner, approver: 'kim', products: ['alpha'] }));
    commitAs(repo.root, `owner ${owner}`, author);
  };
  // theirs는 먼저 push 된 쪽(origin), mine은 아직 push 하지 않은 쪽이다. resolve가 merge 결과를 정한다.
  const merge = (repo, { theirs, mine = () => {}, resolve = () => {}, author }) => {
    g(repo.root, 'checkout', '-q', '-b', 'other');
    theirs();
    const pushed = g(repo.root, 'rev-parse', 'HEAD').trim();
    g(repo.root, 'checkout', '-q', 'main');
    mine();
    try { g(repo.root, 'merge', '-q', '--no-ff', '--no-commit', 'other'); } catch { /* 충돌은 resolve가 푼다 */ }
    resolve();
    commitAs(repo.root, 'merge other', author);
    assert.equal(g(repo.root, 'rev-list', '--parents', '-n', '1', 'HEAD').trim().split(/\s+/).length, 3, 'merge commit이어야 한다');
    return lint(repo.root, pushed);
  };
  const LEE = '홍길동 <lee@example.com>';
  const PARK = 'park <park@example.com>';

  const unassigned = withTask({ owner: 'unassigned', approver: 'kim', products: ['alpha'] });
  const dropped = merge(unassigned, {
    theirs: () => setOwner(unassigned, 'park', PARK),
    mine: () => setOwner(unassigned, 'lee', LEE),
    resolve: () => write(unassigned.root, 'tasks/task-0037-pilot.md', task('task-0037', { owner: 'lee', approver: 'kim', products: ['alpha'] })),
    author: LEE,
  });
  assert.match(dropped.errors, /다른 사람의 담당을 바꿨다\(park → lee\)/, '충돌을 자기 값으로 풀어 먼저 맡은 사람을 지우면 오류');

  const handover = withTask();
  const joined = merge(handover, {
    theirs: () => setOwner(handover, 'park', LEE),
    mine: () => { write(handover.root, 'README.md', '# 안내\n'); commitAs(handover.root, 'readme', PARK); },
    author: PARK,
  });
  assert.equal(joined.errors, '', '담당자가 넘긴 변경을 합치기만 한 merge는 통과');

  const evil = withTask();
  const rewritten = merge(evil, {
    theirs: () => { write(evil.root, 'README.md', '# 안내\n'); commitAs(evil.root, 'readme', PARK); },
    resolve: () => write(evil.root, 'tasks/task-0037-pilot.md', task('task-0037', { owner: 'park', approver: 'kim', products: ['alpha'] })),
    author: PARK,
  });
  assert.match(rewritten.errors, /다른 사람의 담당을 바꿨다\(lee → park\)/, 'merge에서 어느 쪽에도 없던 담당을 적어도 담당 변경으로 검사');
});

// ---- kit에서 더한 시험 ----

test('ignored_authors의 작성자(이관 도구 등)는 작성자 경고에서 뺀다', () => {
  const repo = withTask();
  write(repo.root, 'threads/task-0037.md', '# 기록\n');
  commitAs(repo.root, 'import', 'Importer <IMPORT@example.invalid>');
  const report = lint(repo.root, repo.task);
  assert.doesNotMatch(report.warnings, /작성자 이메일/);
  assert.equal(report.errors, '');
});

test('오류 문구는 실제로 읽은 설정 파일 이름을 가리킨다', () => {
  const repo = baseRepo();
  g(repo.root, 'mv', 'framework/config/project.json', 'framework/config/github.json');
  const base = commit(repo.root, 'v2.3 설정 이름');
  write(repo.root, 'tasks/task-0037-pilot.md', task('task-0037', { owner: 'nobody', approver: 'kim', products: ['alpha'] }));
  write(repo.root, 'tasks/NEXT_ID', '0038\nlast: task-0037-pilot.md\n');
  commit(repo.root, 'task-0037');
  const errors = lintRange(repo.root, base, 'HEAD').errors.map((e) => e.message).join('\n');
  assert.match(errors, /owner 값\('nobody'\)이 framework\/config\/github\.json people에 없다/);
});

// ---- 첫 설정(init) commit 시험 ----

test('첫 설정(init) commit은 kit 기록 정리와 번호 되돌리기를 허용하고, 다른 commit의 정리는 그대로 오류', () => {
  const kit = (fields) => JSON.stringify({ kit: 'example-org/collabo-kit', version: '0.1.0', ...fields, files: {} }, null, 2);
  const template = () => {
    const repo = withTask();
    write(repo.root, 'framework/kit.json', kit({ source: true }));
    write(repo.root, 'threads/task-0037.md', '# 기록\n');
    repo.template = commitAs(repo.root, 'template', 'kim <kim@example.com>');
    for (const rel of ['tasks/task-0036-base.md', 'tasks/task-0037-pilot.md', 'agents/common/task-0036-plan-claude-20261001T000000Z.md',
      'threads/task-0037.md', 'threads/README.md']) remove(repo.root, rel);
    write(repo.root, 'agents/common/.gitkeep', '');
    write(repo.root, 'tasks/NEXT_ID', '0001\nlast: init\n');
    return repo;
  };

  const init = template();
  write(init.root, 'framework/kit.json', kit({}));
  commitAs(init.root, 'collabo init', 'kim <kim@example.com>');
  const cleaned = lint(init.root, init.template);
  assert.equal(cleaned.errors, '');
  assert.match(cleaned.warnings, /첫 설정\(init\): kit 저장소의 기록 4건을 정리했다/);
  assert.doesNotMatch(cleaned.warnings, /보조 문서|\.gitkeep/, '빈 폴더 표시 파일은 경고하지 않는다');

  const wipe = template();
  commitAs(wipe.root, 'source 표시 그대로 정리', 'kim <kim@example.com>');
  const wiped = lint(wipe.root, wipe.template);
  assert.match(wiped.errors, /협업 기록은 삭제하지 않는다/);
  assert.match(wiped.errors, /NEXT_ID를 줄이지 않는다\(0038 → 0001\)/);

  const project = withTask();
  write(project.root, 'framework/kit.json', kit({}));
  const installed = commitAs(project.root, 'kit 설치', 'kim <kim@example.com>');
  write(project.root, 'framework/kit.json', kit({ source: true }));
  commitAs(project.root, 'source 켜기', 'kim <kim@example.com>');
  assert.match(lint(project.root, installed).warnings, /kit 저장소 표시\(source: true\)를 켰다/);
});

// ---- PC 절대 경로 경고(규약 §6.4) ----

test('새 기록의 PC 절대 경로는 경고만 하고, 장비 경로·주소·저장소 기준 경로는 두지 않는다', () => {
  const repo = withTask();
  const body = [
    '- 빌드: `D:\\work\\alpha-app\\build.cmd`',
    '- 로그: /mnt/d/work/alpha-app/log.txt, /c/Users/kim/tmp/a.txt, /Users/park/notes/b.md',
    '- 장비: /opt/alpha/bin/run, /home/device/log/app.log, /etc/alpha.conf',
    '- 주소: https://example.com/a, file 기준: alpha-app/src/main.c, 작업 기본 폴더: 작업/docs/a.md',
  ].join('\n');
  write(repo.root, PLAN, plan('task-0037', T0, {}, body));
  commit(repo.root, 'plan');
  const { errors, warnings } = lint(repo.root, repo.task);
  assert.equal(errors, '');
  assert.match(warnings, /PC 절대 경로 4곳\(예: D:\\work\\alpha-app\\build\.cmd\)/);
  assert.doesNotMatch(warnings, /\/opt|\/home|https|alpha-app\/src/);
});

test('고친 기록은 새로 생긴 줄만 보고, 승인 3필드만 바꾼 승인은 경고하지 않는다', () => {
  const repo = withTask();
  write(repo.root, PLAN, plan('task-0037', T0, {}, '- 위치: D:/work/alpha-app'));
  const published = commit(repo.root, 'plan');
  write(repo.root, PLAN, plan('task-0037', T0, { approval_status: 'approved', approved_by: 'kim', approved_at: '2026-10-24T11:00:00+09:00' }, '- 위치: D:/work/alpha-app'));
  commit(repo.root, 'approve');
  const approved = lint(repo.root, published);
  assert.equal(approved.errors, '');
  assert.doesNotMatch(approved.warnings, /PC 절대 경로/);
  write(repo.root, RESULT, `${result('task-0037', T1, T0)}\n결과: alpha-app/out.bin\n`);
  const resultCommit = commit(repo.root, 'result');
  write(repo.root, RESULT, `${result('task-0037', T1, T0)}\n결과: alpha-app/out.bin\n\n**후속(2026-10-25)**: C:/Users/kim/alpha-app/out2.bin 확인\n`);
  g(repo.root, 'commit', '-q', '-am', 'follow-up\n\nCollabo-Override: 작은 후속(§11)');
  const follow = lint(repo.root, resultCommit);
  assert.equal(follow.errors, '');
  assert.match(follow.warnings, /PC 절대 경로 1곳\(예: C:\/Users\/kim\/alpha-app\/out2\.bin\)/);
});

test('승인 검토를 맡은 plan의 next_actor가 그 task의 승인자가 아니면 경고하고, 요청서 approver로 위임하면 경고가 없다', () => {
  const review = 'plan 검토(승인·수정 요청)';
  const publish = (fields, request = { owner: 'lee', approver: 'kim', products: ['alpha'] }) => {
    const repo = withTask(request);
    write(repo.root, PLAN, plan('task-0037', T0, fields));
    commit(repo.root, 'plan');
    return lint(repo.root, repo.task);
  };
  const warned = publish({ next_actor: 'lee', next_action: review });
  assert.equal(warned.errors, '', '경고일 뿐 push를 막지 않는다');
  assert.match(warned.warnings, /next_actor\(lee\)가 승인 검토를 맡았지만 task-0037의 승인자가 아니다\(승인자: kim\)/);
  assert.match(warned.warnings, /요청서의 approver를 lee로 바꿔 기록/);
  assert.match(publish({ next_actor: 'lee', next_action: 'review the plan (approve or request changes)' }).warnings, /승인 검토를 맡았지만/, '영어 approve도 본다');
  const quiet = (fields, request) => assert.doesNotMatch(publish(fields, request).warnings, /승인 검토를 맡았지만/);
  quiet({ next_actor: 'lee', next_action: review }, { owner: 'lee', approver: 'lee', products: ['alpha'] }); // 위임이 기록된 요청서
  quiet({ next_actor: 'kim', next_action: review });                                                        // 승인자 본인
  quiet({ next_actor: 'kim', next_action: review }, { owner: 'lee', approver: 'lee', products: ['alpha'] }); // 프로젝트 approvers는 위임과 관계없이 승인자
  quiet({ next_actor: 'lee', next_action: '질문 Q-01 답변' });                                                // 승인 검토가 아니다
  quiet({ next_actor: 'lee' });                                                                             // next_action이 없으면 알 수 없다
  quiet({ next_action: review });                                                                           // next_actor가 없으면 기본값(승인자)이다
  const repo = withTask();
  write(repo.root, 'tasks/task-0037-pilot.md', task('task-0037', { owner: 'lee', approver: 'lee', products: ['alpha'] }));
  write(repo.root, PLAN, plan('task-0037', T0, { next_actor: 'lee', next_action: review }));
  commit(repo.root, 'delegate and plan');
  const same = lint(repo.root, repo.task);
  assert.equal(same.errors, '');
  assert.doesNotMatch(same.warnings, /승인 검토를 맡았지만|계획이 발행된 뒤 요청서를 고쳤다/, '같은 commit에서 위임하면 경고가 없다');
});

test('계획이 발행된 뒤 요청서의 approver 행을 더하거나 바꾸는 위임은 경고 없이 통과하고, 위임받은 사람의 승인도 통과한다', () => {
  const repo = withTask();
  const ADD = 'tasks/task-0037-addendum-01-scope.md';
  const ADD_PLAN = `agents/common/task-0037-addendum-01-plan-claude-${T0}.md`;
  const approve = (by) => plan('task-0037-addendum-01', T0, { approval_status: 'approved', approved_by: by, approved_at: '2026-10-24T11:00:00+09:00' });
  write(repo.root, ADD, addendum('task-0037-addendum-01', { title: '범위', owner: 'lee' })); // approver가 없어 부모(kim)를 이어받는다
  write(repo.root, ADD_PLAN, plan('task-0037-addendum-01', T0));
  const planned = commit(repo.root, 'addendum plan');
  write(repo.root, ADD_PLAN, approve('lee'));
  commit(repo.root, 'approve before delegation');
  assert.match(lint(repo.root, planned).errors, /task-0037-addendum-01의 승인자가 아니다: lee \(승인자: kim\)/, '위임을 기록하기 전에는 위임받으려던 사람의 승인이 오류');
  g(repo.root, 'reset', '-q', '--hard', planned);
  write(repo.root, ADD, addendum('task-0037-addendum-01', { title: '범위', owner: 'lee', approver: 'lee' })); // 줄 더하기
  commit(repo.root, 'delegate');
  const added = lint(repo.root, planned);
  assert.equal(added.errors, '');
  assert.doesNotMatch(added.warnings, /계획이 발행된 뒤 요청서를 고쳤다/, 'approver 행을 더해도 owner 행처럼 경고하지 않는다');
  write(repo.root, ADD_PLAN, approve('lee'));
  commit(repo.root, 'approve by delegate');
  assert.equal(lint(repo.root, planned).errors, '', '위임을 기록한 뒤에는 위임받은 사람의 승인이 통과');
  write(repo.root, ADD, addendum('task-0037-addendum-01', { title: '범위 변경', owner: 'lee', approver: 'lee' }));
  commit(repo.root, 'edit title');
  assert.match(lint(repo.root, planned).warnings, /계획이 발행된 뒤 요청서를 고쳤다/, '다른 줄을 함께 고치면 경고는 그대로 난다');
  const other = withTask();
  write(other.root, PLAN, plan('task-0037', T0));
  const planned2 = commit(other.root, 'plan');
  write(other.root, 'tasks/task-0037-pilot.md', task('task-0037', { owner: 'lee', approver: 'lee', products: ['alpha'] })); // 줄 바꾸기
  commit(other.root, 'delegate');
  const changed = lint(other.root, planned2);
  assert.equal(changed.errors, '');
  assert.doesNotMatch(changed.warnings, /계획이 발행된 뒤 요청서를 고쳤다/);
});
