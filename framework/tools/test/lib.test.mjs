import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseFrontmatter, rewriteApproval, setFrontmatterValue, classify, extractQA, inIssueScope, legacyFor, personOf, personOfLogin, rolesFor,
  firstHeading, kstIso, repoPath, loadConfig, configName, productIds, ignoredAuthors, KNOWN_KEYS, parseThreadEntries, mentions,
} from '../lib.mjs';
import { KNOWN_KEYS as STATUS_KEYS } from '../status.mjs';
import { threadHeader, renderEntry } from '../comments.mjs';
import { CONFIG, tempDir, write } from './helpers.mjs';

test('frontmatter: 목록·주석·따옴표·null·중복 키', () => {
  const fm = parseFrontmatter([
    '---', 'task_id: task-0037   # 주석', "title: 'API: 응답 형식 정리'", 'products: [alpha, common]', 'depends_on:',
    '  - task-0030-addendum-04', '  - "task-0036"', 'approved_by: null', 'risks:', '  - path: a.md', '    note: 하위 키',
    'next_action: "실기: 확인"', '---', '# 본문',
  ].join('\n'));
  assert.equal(fm.ok, true, fm.errors.join(','));
  assert.equal(fm.data.task_id, 'task-0037');
  assert.equal(fm.data.title, 'API: 응답 형식 정리');
  assert.deepEqual(fm.data.products, ['alpha', 'common']);
  assert.deepEqual(fm.data.depends_on, ['task-0030-addendum-04', 'task-0036']);
  assert.equal(fm.data.approved_by, null);
  assert.equal(fm.data.next_action, '실기: 확인');
  const bad = parseFrontmatter('---\ntitle: a\ntitle: b\nstatus: x: y\n- 들여쓰지 않은 항목\n');
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join('\n'), /중복 키 title[\s\S]*status: 지원하지 않는 값[\s\S]*해석할 수 없는 행[\s\S]*종료\(---\)가 없다/);
  assert.match(parseFrontmatter('# 제목만').errors[0], /frontmatter\(---\)가 없다/);
});

test('승인 3필드만 바꾸고 주석·CRLF·다른 행을 보존한다', () => {
  const text = '---\r\nplan_id: plan-1\r\napproval_status: pending   # 값 목록\r\napproved_by: null\r\napproved_at: null\r\nnote: 그대로\r\n---\r\n본문\r\n';
  const out = rewriteApproval(text, { status: 'approved', by: 'kim', at: '2026-10-24T12:00:00+09:00' });
  assert.equal(out, text.replace('pending', 'approved').replace('approved_by: null', 'approved_by: kim')
    .replace('approved_at: null', 'approved_at: 2026-10-24T12:00:00+09:00'));
  assert.throws(() => rewriteApproval(out, { status: 'rejected', by: 'x', at: 'y' }), /승인 대기 상태가 아니다/);
  assert.throws(() => rewriteApproval('---\napproval_status: pending\n---\n', { status: 'approved', by: 'x', at: 'y' }), /approved_by 행이 없다/);
});

test('파일 분류', () => {
  assert.deepEqual(classify('tasks/task-0030-addendum-05-integration.md'), { kind: 'addendum', id: 'task-0030-addendum-05', num: 30, slug: 'integration' });
  assert.equal(classify('tasks/task-0037-pilot.md').kind, 'task');
  assert.equal(classify('tasks/NEXT_ID').kind, 'next_id');
  assert.deepEqual(classify('agents/common/task-0030-addendum-04-plan-claude-20261023T010203Z.md'),
    { kind: 'plan', role: 'plan', id: 'task-0030-addendum-04', num: 30, agent: 'claude', ts: '20261023T010203Z', ext: 'md' });
  assert.equal(classify('agents/common/task-0035-result-codex-20261002T030405Z.json').kind, 'sidecar');
  assert.equal(classify('agents/common/task-0023-notes.md').kind, 'common_other');
  assert.equal(classify('threads/task-0037.md').kind, 'thread');
  assert.equal(classify('framework/old-tool.ps1').kind, 'other');
});

test('질문·답 추출은 코드 블록을 건너뛴다', () => {
  const { questions, answers } = extractQA('---\na: 1\n---\n- Q-01 @lee: 보존되나?\n* **Q-2** @kim-gh： 일정?\n```\n- Q-03 @x: 예시\n```\nA-01: 예\n');
  assert.deepEqual(questions.map((q) => [q.num, q.person, q.text]), [['01', 'lee', '보존되나?'], ['02', 'kim-gh', '일정?']]);
  assert.deepEqual([...answers], ['01']);
});

test('범위·과거 기록 설정·사람 찾기·제목·시각', () => {
  assert.equal(inIssueScope('task-0037', CONFIG), true);
  assert.equal(inIssueScope('task-0036-addendum-03', CONFIG), true);
  assert.equal(inIssueScope('task-0036', CONFIG), false);
  assert.deepEqual(legacyFor('task-0036-addendum-03', CONFIG), { products: ['alpha'] });
  assert.deepEqual(legacyFor('task-0001', CONFIG), {});
  assert.equal(personOf(CONFIG, 'LEE-GH'), 'lee');
  assert.equal(personOf(CONFIG, 'kim@example.com'), 'kim');
  assert.equal(personOf(CONFIG, 'user'), null);
  assert.equal(firstHeading('---\na: 1\n---\n```\n# 아님\n```\n# 추가 요청: 추가 범위 시험\n'), '추가 범위 시험');
  assert.equal(kstIso(new Date('2026-10-24T15:30:00Z')), '2026-10-25T00:30:00+09:00');
  assert.equal(repoPath('collabo/tasks/a.md'), 'tasks/a.md');
  assert.equal(personOf(CONFIG, '12345+kim-gh@users.noreply.github.com'), 'kim');
  assert.equal(personOf(CONFIG, 'lee-gh@users.noreply.github.com'), 'lee');
  assert.equal(personOf(CONFIG, '1+someone@users.noreply.github.com'), null);
});

test('GitHub 계정 이름은 people의 github 값과만 맞춘다(사람 ID·이메일과 같은 이름의 다른 계정 제외)', () => {
  assert.equal(personOfLogin(CONFIG, 'kim-gh'), 'kim');
  assert.equal(personOfLogin(CONFIG, 'LEE-GH'), 'lee', '대소문자는 가리지 않는다');
  assert.equal(personOfLogin(CONFIG, 'kim'), null, '사람 ID와 같은 이름의 계정');
  assert.equal(personOfLogin(CONFIG, 'park'), null, 'github 값이 없는 사람의 ID');
  assert.equal(personOfLogin(CONFIG, 'kim@example.com'), null);
  assert.equal(personOfLogin(CONFIG, ''), null);
  assert.equal(personOf(CONFIG, 'kim'), 'kim', 'personOf는 사람 ID도 받는다(기록 안의 값용)');
});

test('담당·승인자: 미정, addendum 상속, 과거 기록 기본값', () => {
  const metas = {
    'task-0037': { owner: 'unassigned', approver: 'kim' },
    'task-0038': { owner: 'lee' },
    'task-0038-addendum-01': { owner: 'unassigned' },
    'task-0036': { assigned_to: 'unassigned' },
    'task-0035': { assigned_to: 'claude' },
  };
  const roles = (id) => rolesFor(CONFIG, id, (x) => metas[x] || null);
  assert.deepEqual([roles('task-0037').owner, roles('task-0037').approver], [null, 'kim']);
  assert.equal(roles('task-0037-addendum-02').owner, null, '부모가 미정이면 addendum도 미정');
  assert.equal(roles('task-0038-addendum-01').owner, null, 'addendum이 미정으로 열 수 있다');
  assert.equal(roles('task-0038-addendum-02').owner, 'lee');
  assert.equal(roles('task-0038').approver, null, 'task-0037부터는 비어 있는 승인자를 기본값으로 채우지 않는다');
  assert.deepEqual([...roles('task-0038').allowedApprovers], ['kim']);
  assert.equal(roles('task-0036').owner, null, '과거 기록의 assigned_to: unassigned는 미정');
  assert.equal(roles('task-0036-addendum-03').owner, null);
  assert.equal(roles('task-0035').owner, 'kim', '과거 기록은 기본 담당자');
});

test('승인 위임: addendum에 적은 approver가 부모 값보다 우선하고, 프로젝트 approvers는 위임과 관계없이 허용된다', () => {
  const metas = {
    'task-0037': { owner: 'lee', approver: 'kim' },
    'task-0037-addendum-01': { approver: 'lee' },
    'task-0037-addendum-02': {},
  };
  const roles = (id) => rolesFor(CONFIG, id, (x) => metas[x] || null);
  assert.equal(roles('task-0037-addendum-01').approver, 'lee', 'addendum에 적은 값이 우선');
  assert.deepEqual([...roles('task-0037-addendum-01').allowedApprovers].sort(), ['kim', 'lee'], '위임받은 사람과 프로젝트 approvers(kim)가 모두 승인할 수 있다');
  assert.equal(roles('task-0037-addendum-02').approver, 'kim', '적지 않으면 부모 값을 이어받는다');
  assert.deepEqual([...roles('task-0037-addendum-02').allowedApprovers], ['kim']);
});

test('frontmatter 값 하나만 바꾸거나 없으면 넣는다', () => {
  const text = '---\naddendum_id: task-0036-addendum-01\nowner: unassigned   # 맡기 전\npriority: P1\n---\n본문\n';
  assert.equal(setFrontmatterValue(text, 'owner', 'lee'), text.replace('owner: unassigned', 'owner: lee'));
  const missing = '---\r\ntask_id: task-0036\r\n---\r\n본문\r\n';
  assert.equal(setFrontmatterValue(missing, 'owner', 'lee'), '---\r\ntask_id: task-0036\r\nowner: lee\r\n---\r\n본문\r\n');
  assert.throws(() => setFrontmatterValue('# 제목', 'owner', 'lee'), /frontmatter/);
});

// ---- kit에서 더한 시험 ----

test('설정: project.json을 먼저 읽고, 없으면 github.json을 읽으며, 읽은 파일 이름을 기억한다', () => {
  const root = tempDir();
  write(root, 'framework/config/github.json', JSON.stringify({ schema_version: 1, people: {}, products: ['alpha', 'common'] }));
  let config = loadConfig(root);
  assert.equal(configName(config), 'framework/config/github.json');
  assert.deepEqual(productIds(config), ['alpha', 'common'], 'v2.3의 문자열 제품 목록');
  assert.ok(!('file' in JSON.parse(JSON.stringify(config))), '읽은 파일 이름은 JSON으로 내보내지 않는다');
  write(root, 'framework/config/project.json', JSON.stringify(CONFIG));
  config = loadConfig(root);
  assert.equal(configName(config), 'framework/config/project.json');
  assert.deepEqual(productIds(config), ['alpha', 'beta', 'gamma', 'common'], '{id, name} 제품 목록');
  assert.equal(configName(CONFIG), 'framework/config/project.json', '읽지 않은 설정은 project.json으로 부른다');
  assert.throws(() => loadConfig(tempDir()), /설정 파일이 없다/);
});

test('사람이 아닌 작성자: GitHub Actions bot은 늘, 이관 도구 등은 설정의 ignored_authors', () => {
  const bot = '41898282+github-actions[bot]@users.noreply.github.com';
  assert.deepEqual([...ignoredAuthors(CONFIG)], [bot, 'import@example.invalid']);
  assert.deepEqual([...ignoredAuthors({})], [bot]);
});

test('알려진 키는 조회 도구와 같은 목록이고, actual_duration_min도 엄격하게 읽는다', () => {
  assert.equal(KNOWN_KEYS, STATUS_KEYS);
  assert.ok(KNOWN_KEYS.has('actual_duration_min'));
  assert.equal(parseFrontmatter('---\nactual_duration_min: 210\n---\n').data.actual_duration_min, '210');
  assert.equal(parseFrontmatter('---\nactual_duration_min: [1, 2]\n---\n').errors.length, 1);
});

test('댓글 기록: renderEntry 형식의 항목을 차례로 읽는다(수정본·people 밖 계정·본문 속 표시·형식 밖 항목)', () => {
  const note = (id, login, at, body, more = {}) => ({
    id, user: { login, type: 'User' }, created_at: at, updated_at: at, body, html_url: `https://example.invalid/issues/9#issuecomment-${id}`, ...more,
  });
  const text = threadHeader('task-0040')
    + renderEntry(note(11, 'lee-gh', '2026-10-24T01:05:00Z', '[장비] 시험 장비 사용 시작\n\n@kim-gh 끝나면 알립니다'), CONFIG)
    + renderEntry(note(11, 'lee-gh', '2026-10-24T01:05:00Z', '[장비] 고침', { updated_at: '2026-10-24T02:00:00Z' }), CONFIG, { edited: true })
    + renderEntry(note(12, 'stranger', '2026-10-24T03:00:00Z', '\n첫 줄\n<!-- collabo:comment=99 -->\n둘째 줄'), CONFIG);
  const entries = parseThreadEntries(text);
  assert.deepEqual(entries.map((e) => [e.key, e.id, e.login, e.edited, kstIso(e.time), e.firstLine]), [
    ['11', '11', 'lee-gh', false, '2026-10-24T10:05:00+09:00', '[장비] 시험 장비 사용 시작'],
    ['11@2026-10-24T02:00:00Z', '11', 'lee-gh', true, '2026-10-24T11:00:00+09:00', '[장비] 고침'],
    ['12', '12', 'stranger', false, '2026-10-24T12:00:00+09:00', '첫 줄'],
  ]);
  assert.equal(entries[0].author, '홍길동(lee) (@lee-gh)');
  assert.equal(entries[0].url, 'https://example.invalid/issues/9#issuecomment-11');
  assert.match(entries[0].body, /^\[장비\] 시험 장비 사용 시작\n\n@kim-gh 끝나면 알립니다$/);
  assert.match(entries[2].body, /<!-- collabo\\:comment=99 -->/, '본문 속 표시는 새 항목이 아니다');
  assert.deepEqual(parseThreadEntries('# 머리\n\n<!-- collabo:comment=5 -->\n형식 밖 본문\n').map((e) => [e.key, e.time, e.login, e.body]),
    [['5', null, null, '형식 밖 본문']]);
  assert.deepEqual(parseThreadEntries(''), []);
});

test('부름: @이름의 앞뒤 경계, 대소문자 무시, 이메일 주소 속 @는 부름이 아니다', () => {
  assert.equal(mentions('@Kim-GH 확인 부탁', 'kim-gh'), true);
  assert.equal(mentions('(@kim) 답', 'kim'), true);
  assert.equal(mentions('- Q-01 @kim: 범위?', 'kim'), true);
  assert.equal(mentions('끝에서 부름 @kim.', 'kim'), true);
  assert.equal(mentions('@kimchi 는 다른 이름', 'kim'), false);
  assert.equal(mentions('@kim-gh 는 다른 이름', 'kim'), false);
  assert.equal(mentions('kim@example.com 으로', 'example'), false);
  assert.equal(mentions('a@kim 붙은 것', 'kim'), false);
  assert.equal(mentions('아무 말', null), false);
  assert.equal(mentions('a.b 는 정규식 글자', 'a.b'), false);
  assert.equal(mentions('@a.b 부름', 'a.b'), true);
});
