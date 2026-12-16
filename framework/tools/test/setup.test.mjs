// 환경 점검(doctor)과 첫 설정(init) 시험.
// 완료 기준 시험(예제 답 파일로 만든 새 프로젝트)은 kit 저장소(kit.json의 source: true)에서만 돈다. 새 프로젝트에는 kit 기록과 예제가 없다.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { doctorReport, formatDoctor, initProject, formatInit, redactUrl } from '../setup.mjs';
import { tempDir, g, write, read, commitAs } from './helpers.mjs';
import { fileHash } from '../lib.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CLI = path.join(REPO_ROOT, 'framework', 'tools', 'collabo.mjs');
const KIT = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'framework', 'kit.json'), 'utf8'));
const ANSWERS = path.join(REPO_ROOT, 'examples', 'init-answers.json');
const IS_SOURCE = KIT.source === true && fs.existsSync(ANSWERS);
const KIM = 'kim <kim@example.com>';

// 저장소 안의 실제 파일 목록(.git 제외, 문자 코드 순)
function walk(root, dir = '') {
  const out = [];
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (entry.name === '.git') continue;
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...walk(root, rel));
    else out.push(rel);
  }
  return out.sort();
}

// ---- doctor ----

// 작업 기본 폴더(<tmp>/작업) 안의 collabo 저장소. origin·제품 저장소는 로컬 bare 저장소라 네트워크 없이 접속을 확인한다.
function readyProject() {
  const base = tempDir('collabo-doctor-');
  const workRoot = path.join(base, '작업');
  const root = path.join(workRoot, 'collabo');
  const origin = path.join(base, 'origin.git');
  const app = path.join(base, 'alpha-app');
  const appOrigin = path.join(base, 'alpha-app.git');
  fs.mkdirSync(root, { recursive: true });
  g(base, 'init', '-q', '--bare', origin);
  g(base, 'init', '-q', '--bare', appOrigin);
  g(base, 'init', '-q', app);
  g(app, 'remote', 'add', 'origin', appOrigin);
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'config', 'core.autocrlf', 'false');
  g(root, 'config', 'user.name', 'kim');
  g(root, 'config', 'user.email', 'kim@example.com');
  g(root, 'config', 'core.hooksPath', '.githooks');
  g(root, 'remote', 'add', 'origin', origin);
  write(root, 'framework/config/project.json', JSON.stringify({
    schema_version: 2,
    project: { name: '점검 시험', summary: '시험용 가상 프로젝트', work_root: '작업', external_docs: null },
    products: [{ id: 'alpha', name: '제품 A' }],
    code_repos: [{ name: 'alpha-app', url: appOrigin, products: ['alpha'] }],
    people: {
      kim: { name: 'kim', github: 'kim-gh', emails: ['kim@example.com'] },
      park: { name: 'park', github: null, emails: ['park@example.com'] },
    },
    approvers: ['kim'],
    fallback: { owner: 'kim', approver: 'kim' },
    required_from: 'task-0001',
    issues: { since: 'task-0001', include: [], exclude: [] },
    publish: null,
  }, null, 2));
  write(root, '.githooks/pre-push', '#!/bin/sh\nexit 0\n');
  write(root, 'tasks/NEXT_ID', '0001\nlast: init\n');
  write(root, 'agents/common/.gitkeep', '');
  write(root, '.gitignore', '.collabo.local.json\n');
  write(root, '.collabo.local.json', JSON.stringify({ person: 'kim', mode: 'guide', paths: { 'alpha-app': app } }, null, 2));
  write(workRoot, 'CLAUDE.md', '# 점검 시험\n\n## 협업\n- 협업 규칙은 `collabo/AGENTS.md`를 따른다.\n');
  commitAs(root, '첫 설정', KIM);
  return { base, workRoot, root, origin, app };
}

const statuses = (report) => Object.fromEntries(report.items.map((item) => [`${item.check}${item.target ? `:${item.target}` : ''}`, item.status]));
const itemOf = (report, check) => report.items.find((item) => item.check === check);

test('doctor: 다 갖춘 프로젝트는 실패·주의 없이 통과하고, --quick은 원격 접속을 생략한다', () => {
  const p = readyProject();
  const quick = doctorReport(p.root, { quick: true });
  assert.deepEqual(statuses(quick), {
    node: 'ok', repository: 'ok', config: 'ok', records: 'ok', work_root: 'ok', work_root_guide: 'ok', git_identity: 'ok',
    person: 'ok', personal: 'ok', pre_push: 'ok', remote: 'skip', 'code_repo:alpha-app': 'ok',
  });
  assert.equal(quick.person, 'kim');
  assert.equal(quick.person_source, 'personal');
  assert.deepEqual(Object.keys(quick).slice(0, 5), ['command', 'schema', 'generated_at', 'person', 'person_source']);
  assert.match(itemOf(doctorReport(p.workRoot, { quick: true }), 'repository').message, /\/작업\/collabo$/, '작업 기본 폴더를 주면 그 안의 collabo를 본다');
  const full = doctorReport(p.root);
  assert.equal(itemOf(full, 'remote').status, 'ok');
  assert.equal(itemOf(full, 'code_repo_access').status, 'ok');
  assert.deepEqual(full.summary, { ok: 13, warn: 0, fail: 0, skip: 0 });
});

test('doctor: 고칠 것을 사람이 할 일과 agent가 할 일로 나누고, 실패가 있으면 종료 코드 1, 주소의 token은 가린다', () => {
  const p = readyProject();
  g(p.root, 'config', '--unset', 'core.hooksPath');
  g(p.root, 'config', 'user.email', 'someone@example.com');
  g(p.root, 'remote', 'set-url', 'origin', 'https://user:secret-token@example.invalid/collabo.git');
  write(p.root, '.collabo.local.json', JSON.stringify({ mode: 'quiet', paths: { 'alpha-app': path.join(p.base, 'no-such-app') } }));
  fs.rmSync(path.join(p.workRoot, 'CLAUDE.md'));
  const report = doctorReport(p.root, { quick: true });
  assert.equal(itemOf(report, 'pre_push').status, 'fail');
  assert.deepEqual(itemOf(report, 'pre_push').fix, { actor: 'agent', action: 'push 전 검사를 켠다', commands: ['git config core.hooksPath .githooks'] });
  assert.equal(itemOf(report, 'person').status, 'fail');
  assert.match(itemOf(report, 'person').message, /someone@example\.com/);
  assert.equal(itemOf(report, 'personal').status, 'fail');
  assert.match(itemOf(report, 'personal').message, /mode는 guide \| answer-only 중 하나다: quiet/);
  assert.equal(itemOf(report, 'work_root_guide').status, 'warn');
  assert.ok(itemOf(report, 'work_root_guide').fix.lines.some((line) => line.includes('collabo/AGENTS.md')), '지침 파일에 넣을 줄을 제안한다');
  assert.equal(itemOf(report, 'code_repo').status, 'warn');
  assert.equal(itemOf(report, 'code_repo').fix.actor, 'human');
  assert.equal(report.person, null);
  const text = formatDoctor(report);
  assert.match(text, /사람이 할 일\n- 제품 저장소 위치 alpha-app: /);
  assert.match(text, /agent가 할 일\(사람에게 확인한 뒤\)[\s\S]*`git config core\.hooksPath \.githooks`/);
  assert.match(itemOf(report, 'remote').message, /https:\/\/\*\*\*@example\.invalid\/collabo\.git/);
  assert.doesNotMatch(JSON.stringify(report) + text, /secret-token/);
  const run = spawnSync(process.execPath, [CLI, 'doctor', '--root', p.root, '--quick'], { encoding: 'utf8' });
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stdout, /결과: 실패 3건, 주의 2건/);
});

test('doctor: 개인 설정 paths에 위치를 적지 않은 제품 저장소는 점검하지 않고 한 줄로만 알린다', () => {
  const p = readyProject();
  write(p.root, '.collabo.local.json', JSON.stringify({ person: 'kim', mode: 'guide', paths: {} }));
  const report = doctorReport(p.root);
  const repoItems = report.items.filter((item) => item.check === 'code_repo' || item.check === 'code_repo_access');
  assert.equal(repoItems.length, 1, '접근 권한 확인도 하지 않는다');
  assert.equal(repoItems[0].status, 'skip');
  assert.match(repoItems[0].message, /^내 PC에 없음 1개\(개인 설정 paths에 위치가 없다\): alpha-app/);
  assert.equal(repoItems[0].fix, undefined);
  assert.equal(report.summary.warn, 0);
});

test('doctor: 원격에 접속하지 못하면 실패로 알리고, git 저장소가 아니면 저장소 점검에서 멈춘다', () => {
  const p = readyProject();
  g(p.root, 'remote', 'set-url', 'origin', path.join(p.base, 'missing.git'));
  const remote = itemOf(doctorReport(p.root), 'remote');
  assert.equal(remote.status, 'fail');
  assert.equal(remote.fix.actor, 'human');
  const plain = tempDir('collabo-nogit-');
  if (spawnSync('git', ['rev-parse', '--git-dir'], { cwd: plain }).status === 0) return; // 임시 폴더가 다른 git 저장소 안이면 확인할 수 없다
  assert.deepEqual(doctorReport(plain, { quick: true }).items.map((item) => [item.check, item.status]), [['node', 'ok'], ['repository', 'fail']]);
});

const posixPath = (p) => p.replace(/\\/g, '/');

// 추가 작업 트리 설정을 넣어 commit 한다. 작업 트리 원격은 로컬 bare 저장소다.
function withTrees(p, trees, change = (config) => config) {
  const file = path.join(p.root, 'framework', 'config', 'project.json');
  const config = change({ ...JSON.parse(fs.readFileSync(file, 'utf8')), work_trees: trees });
  fs.writeFileSync(file, JSON.stringify(config, null, 2));
  commitAs(p.root, '작업 트리 설정', KIM);
}

test('doctor 작업 트리: 폴더 없음은 주의, 연결 안 됨·origin 다름은 실패, 연결되면 통과. 빠른 점검은 원격을 보지 않는다', () => {
  const p = readyProject();
  const treeOrigin = path.join(p.base, '자료.git');
  g(p.base, 'init', '-q', '--bare', '-b', 'main', treeOrigin);
  withTrees(p, [{ path: '자료', url: treeOrigin, setup: 'README 처음 한 번 7번' }, { path: '없는 폴더', url: treeOrigin }]);
  const tree = path.join(p.workRoot, '자료');
  fs.mkdirSync(tree);
  let report = doctorReport(p.root, { quick: true });
  assert.equal(statuses(report)['work_tree:없는 폴더'], 'warn');
  assert.equal(statuses(report)['work_tree:자료'], 'fail');
  const failed = report.items.find((item) => item.target === '자료');
  assert.match(failed.message, /자료 폴더가 .*자료\.git에 연결되지 않았다/);
  assert.equal(failed.fix.actor, 'agent');
  assert.match(failed.fix.action, /README 처음 한 번 7번$/);
  g(tree, 'init', '-q', '-b', 'main');
  g(tree, 'remote', 'add', 'origin', path.join(p.base, 'other.git'));
  report = doctorReport(p.root, { quick: true });
  assert.equal(statuses(report)['work_tree:자료'], 'fail');
  assert.match(report.items.find((item) => item.target === '자료').message, /origin\(.*other\.git\)이 설정 주소\(.*자료\.git\)와 다르다/);
  g(tree, 'remote', 'set-url', 'origin', treeOrigin);
  report = doctorReport(p.root, { quick: true });
  assert.equal(statuses(report)['work_tree:자료'], 'ok');
  assert.equal(statuses(report)['work_tree_access:자료'], undefined, '빠른 점검은 원격 접속을 하지 않는다');
  const run = spawnSync(process.execPath, [CLI, 'doctor', '--root', p.root, '--quick'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /\| 작업 트리 없는 폴더 \| 주의 \|/);
});

test('doctor 작업 트리: 전체 점검은 원격 접근과 이 PC가 받지 않은 commit을 본다(fetch 없이)', () => {
  const p = readyProject();
  const treeOrigin = path.join(p.base, '자료.git');
  g(p.base, 'init', '-q', '--bare', '-b', 'main', treeOrigin);
  withTrees(p, [{ path: '자료', url: treeOrigin }]);
  const seed = path.join(p.base, 'seed');
  g(p.base, 'clone', '-q', treeOrigin, seed);
  g(seed, 'commit', '-q', '--allow-empty', '-m', '하나');
  g(seed, 'push', '-q', 'origin', 'HEAD:main');
  const tree = path.join(p.workRoot, '자료');
  g(p.base, 'clone', '-q', treeOrigin, tree);
  assert.equal(statuses(doctorReport(p.root))['work_tree_access:자료'], 'ok');
  g(seed, 'commit', '-q', '--allow-empty', '-m', '둘');
  g(seed, 'push', '-q', 'origin', 'HEAD:main');
  const behind = doctorReport(p.root).items.find((item) => item.check === 'work_tree_access');
  assert.equal(behind.status, 'warn');
  assert.match(behind.message, /원격에 이 PC가 받지 않은 commit이 있다/);
  assert.deepEqual(behind.fix.commands, ['git -C 자료 pull --ff-only']);
  g(tree, 'fetch', '-q', 'origin');
  assert.equal(statuses(doctorReport(p.root))['work_tree_access:자료'], 'warn', 'fetch만 하고 합치지 않았으면 아직 받지 않은 것이다');
  g(tree, 'merge', '-q', '--ff-only', 'origin/main');
  assert.equal(statuses(doctorReport(p.root))['work_tree_access:자료'], 'ok');
  // 설정 주소에 계정 정보가 붙어 달라도 같은 저장소면 origin 주소로 접속한다(설정 주소로는 접속하지 않는다).
  withTrees(p, [{ path: '자료', url: `https://someone@${posixPath(treeOrigin)}` }]);
  assert.equal(statuses(doctorReport(p.root))['work_tree:자료'], 'ok');
  assert.equal(statuses(doctorReport(p.root))['work_tree_access:자료'], 'ok', '접속은 origin 으로 한다');
  fs.rmSync(treeOrigin, { recursive: true, force: true });
  assert.equal(statuses(doctorReport(p.root))['work_tree_access:자료'], 'warn', '원격에 접속하지 못하면 주의');
});

test('doctor 작업 트리: 작업 기본 폴더 밖이면 생략하고, 설정 모양이 틀리면 설정 파일 실패, 개인 파일의 기준 commit 모양도 본다', () => {
  const p = readyProject();
  withTrees(p, [{ path: '자료', url: path.join(p.base, '자료.git') }], (config) => ({ ...config, project: { ...config.project, work_root: '다른 폴더' } }));
  assert.equal(statuses(doctorReport(p.root, { quick: true })).work_tree, 'skip');
  withTrees(p, [{ path: '../밖', url: '' }, 'x'], (config) => ({ ...config, inbox: { broadcast_prefixes: ['[장비]', ''] } }));
  const config = itemOf(doctorReport(p.root, { quick: true }), 'config');
  assert.equal(config.status, 'fail');
  assert.match(config.message, /work_trees\[0\]\.path는 작업 기본 폴더 기준 상대 경로다/);
  assert.match(config.message, /work_trees\[0\]\.url\(origin 주소\)이 없다/);
  assert.match(config.message, /work_trees\[1\]는 \{ path, url, setup \} 객체다/);
  assert.match(config.message, /inbox\.broadcast_prefixes는 머리표 글의 목록이다/);
  write(p.root, '.collabo.local.json', JSON.stringify({ person: 'kim', mode: 'guide', last_brief_commit: '아님', paths: { 'alpha-app': p.app } }));
  assert.match(itemOf(doctorReport(p.root, { quick: true }), 'personal').message, /last_brief_commit이 commit 값이 아니다: 아님/);
});

test('redactUrl: 주소의 사용자 정보만 가린다', () => {
  assert.equal(redactUrl('https://user:token@github.com/org/repo.git'), 'https://***@github.com/org/repo.git');
  assert.equal(redactUrl('git@github.com:org/repo.git'), 'git@github.com:org/repo.git');
  assert.equal(redactUrl('fatal: unable to access \'https://x-access-token:abc@github.com/o/r/\''), 'fatal: unable to access \'https://***@github.com/o/r/\'');
});

// ---- init ----

// 작은 template: kit 저장소 표시(source: true)와 관리 목록, 틀 2개, kit 기록 몇 건과 kit 전용 도구·변경 이력
function miniTemplate() {
  const root = tempDir('collabo-template-');
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'config', 'core.autocrlf', 'false');
  const managed = ['framework/tools/collabo.mjs', 'framework/templates/README.project.md', 'framework/templates/PROJECT.project.md', 'framework/LICENSE'];
  for (const rel of managed) write(root, rel, fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8'));
  write(root, 'framework/tools/test/compare-old.mjs', '// kit 전용 비교 도구\n');
  write(root, 'LICENSE', 'MIT License\n\nCopyright (c) 2026 example\n');
  write(root, 'README.en.md', '# kit (English)\n');
  write(root, 'framework/kit.json', JSON.stringify({ kit: 'example-org/collabo-kit', version: '0.1.0', source: true, files: Object.fromEntries(managed.map((rel) => [rel, null])) }, null, 2));
  write(root, 'framework/config/project.json', JSON.stringify({ schema_version: 2, people: { kim: { name: 'kim', github: null, emails: ['kim@example.com'] } }, products: [{ id: 'kit', name: 'kit' }] }));
  write(root, 'tasks/task-0001-kit.md', '---\ntask_id: task-0001\n---\n');
  write(root, 'tasks/NEXT_ID', '0002\nlast: task-0001-kit.md\n');
  write(root, 'agents/common/task-0001-plan-claude-20261001T000000Z.md', '---\nplan_id: plan-20261001T000000Z\n---\n');
  write(root, 'docs/설계.md', '# 설계\n');
  write(root, 'examples/sample/README.md', '# 예제\n');
  write(root, 'README.md', '# kit\n');
  write(root, 'PROJECT.md', '# kit 규칙\n');
  write(root, 'CHANGELOG.md', '# 변경 이력\n\n## [0.1.0] - 2026-11-01\n- 시험용\n');
  commitAs(root, 'template', KIM);
  return root;
}

const answers = (patch = {}) => ({
  schema: 1,
  project: { name: '새 프로젝트', summary: '시험용 새 프로젝트', work_root: '업무', external_docs: { kind: 'svn', notation: 'SVN: <경로> (r<리비전>)' } },
  repository_url: 'https://github.com/example-org/new-collabo.git',
  products: [{ id: 'app', name: '앱' }],
  code_repos: [],
  people: { kim: { name: 'kim', github: 'kim-gh', emails: ['kim@example.com'] } },
  approvers: ['kim'],
  sync: true,
  publish: null,
  ...patch,
});
function answersFile(value) {
  const file = path.join(tempDir('collabo-answers-'), 'answers.json');
  fs.writeFileSync(file, JSON.stringify(value));
  return file;
}
const snapshot = (root) => `${g(root, 'rev-parse', 'HEAD')}${g(root, 'status', '--porcelain', '--untracked-files=all')}${walk(root).join('\n')}`;

test('init: 답이 틀리거나, 작업 트리가 깨끗하지 않거나, 이미 설정된 프로젝트면 아무것도 바꾸지 않는다', () => {
  const root = miniTemplate();
  const before = snapshot(root);
  const wrong = answersFile(answers({ project: { name: '', summary: '설명', work_root: 'a/b' }, products: [{ id: 'App', name: '' }], approvers: ['nobody'] }));
  assert.throws(() => initProject(root, wrong), (error) => {
    assert.match(error.message, /답 파일에 고칠 곳이 5건/);
    for (const where of [/project\.name: /, /project\.work_root: 경로가 아니라/, /products\[0\]\.id: /, /products\[0\]\.name: /, /approvers: people에 없는 사람: nobody/]) assert.match(error.message, where);
    return true;
  });
  assert.equal(snapshot(root), before);
  write(root, 'memo.txt', '메모\n');
  assert.throws(() => initProject(root, answersFile(answers())), /작업 트리에 commit 하지 않은 변경이 1건/);
  fs.rmSync(path.join(root, 'memo.txt'));
  assert.equal(snapshot(root), before);
  g(root, 'remote', 'add', 'origin', 'https://someone@github.com/Example-Org/collabo-kit.git');
  assert.throws(() => initProject(root, answersFile(answers())), /이 저장소는 kit 저장소 자신이다\(origin https:\/\/\*\*\*@github\.com\/Example-Org\/collabo-kit\.git\)/);
  assert.equal(snapshot(root), before);
  g(root, 'remote', 'set-url', 'origin', 'https://github.com/example-org/new-collabo.git');
  initProject(root, answersFile(answers()));
  commitAs(root, 'collabo init', KIM);
  const configured = snapshot(root);
  assert.throws(() => initProject(root, answersFile(answers())), /이미 설정된 프로젝트다/);
  assert.equal(snapshot(root), configured);
});

test('init: kit 기록과 관리 목록 밖 도구·kit 변경 이력·공개 안내를 지우고, 설정·규칙·안내와 설치 해시를 쓴다', () => {
  const root = miniTemplate();
  const outcome = initProject(root, answersFile(answers()));
  assert.deepEqual(walk(root), [
    'PROJECT.md', 'README.md', 'agents/common/.gitkeep', 'framework/LICENSE', 'framework/config/project.json', 'framework/kit.json',
    'framework/templates/PROJECT.project.md', 'framework/templates/README.project.md', 'framework/tools/collabo.mjs', 'tasks/NEXT_ID',
  ]);
  assert.deepEqual(outcome.deleted, { 'tasks/': 1, 'agents/common/': 1, 'docs/': 1, 'examples/': 1, 'kit 전용 파일': 4 });
  const kit = JSON.parse(read(root, 'framework/kit.json'));
  assert.equal('source' in kit, false);
  assert.deepEqual(Object.keys(kit.files), ['framework/tools/collabo.mjs', 'framework/templates/README.project.md', 'framework/templates/PROJECT.project.md', 'framework/LICENSE']);
  assert.match(read(root, 'framework/LICENSE'), /MIT License/, 'kit 파일의 라이선스 고지는 남는다');
  for (const [rel, hash] of Object.entries(kit.files)) assert.equal(hash, fileHash(root, rel), `${rel}의 설치 해시`);
  assert.match(kit.files['framework/tools/collabo.mjs'], /^sha256:[0-9a-f]{64}$/);
  assert.equal(read(root, 'tasks/NEXT_ID'), '0001\nlast: init\n');
  const config = JSON.parse(read(root, 'framework/config/project.json'));
  assert.deepEqual(config.fallback, { owner: 'kim', approver: 'kim' });
  assert.deepEqual(config.project.external_docs, { kind: 'svn', notation: 'SVN: <경로> (r<리비전>)' });
  const rules = read(root, 'PROJECT.md');
  assert.match(rules, /^# PROJECT\.md — 새 프로젝트$/m);
  for (const heading of ['프로젝트 소개', '제품 구분', '작업 폴더와 업무 원본', '외부 게시', '과거 기록', '그 밖의 규칙']) assert.match(rules, new RegExp(`^## ${heading}$`, 'm'));
  assert.match(rules, /^\| `app` \| 앱 \|$/m);
  assert.match(rules, /업무 원본은 SVN에 있다\. 기록에는 `SVN: <경로> \(r<리비전>\)`로 적는다\./);
  assert.match(rules, /^- 게시하지 않는다\.$/m);
  const readme = read(root, 'README.md');
  assert.match(readme, /^# collabo — 새 프로젝트 협업 기록$/m);
  assert.match(readme, /git clone https:\/\/github\.com\/example-org\/new-collabo\.git collabo/);
  assert.doesNotMatch(rules + readme, /\{\{|<!--/, '틀의 자리와 안내 주석이 남지 않는다');
  const text = formatInit(outcome);
  assert.match(text, /지운 kit 기록과 kit 전용 파일 8건/);
  assert.match(text, /SYNC_ENABLED=true/);
  assert.match(text, /- 대화를 시작하면 무엇을 묻든 답하기 전에 `collabo\/AGENTS\.md`\(도우미 수칙 포함\)를 읽고 따른다/);
});

// ---- 완료 기준 ----

describe('완료 기준: 예제 답 파일로 만든 새 프로젝트가 doctor·lint를 통과한다', { skip: IS_SOURCE ? false : '첫 설정 시험은 kit 저장소에서만 돈다' }, () => {
  if (!IS_SOURCE) return;
  // kit 작업 트리를 "Use this template"처럼 새 이력 하나로 복사한다. 작업 기본 폴더는 예제 답의 도서대여/다.
  const base = tempDir('collabo-newproject-');
  const workRoot = path.join(base, '도서대여');
  const root = path.join(workRoot, 'collabo');
  const files = g(REPO_ROOT, 'ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0')
    .filter((rel) => rel && fs.existsSync(path.join(REPO_ROOT, rel)));
  for (const rel of files) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.copyFileSync(path.join(REPO_ROOT, rel), path.join(root, rel));
  }
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'config', 'core.autocrlf', 'false');
  g(root, 'config', 'user.name', 'kim');
  g(root, 'config', 'user.email', 'kim@example.com');
  g(root, 'remote', 'add', 'origin', 'https://github.com/example-org/library-collabo.git');
  const template = commitAs(root, 'Initial commit', KIM);
  // 새 저장소에 복사된 도구로 실행한다(관리 목록에서 빠진 파일이 있으면 여기서 드러난다).
  const run = (...args) => spawnSync(process.execPath, [path.join(root, 'framework', 'tools', 'collabo.mjs'), ...args], { encoding: 'utf8', cwd: root });
  const init = run('init', '--root', root, '--answers', ANSWERS);
  g(root, 'config', 'core.hooksPath', '.githooks');
  fs.writeFileSync(path.join(workRoot, 'CLAUDE.md'), '# 사내 도서 대여 서비스\n\n## 협업\n- 협업 규칙은 `collabo/AGENTS.md`를 따른다.\n');
  commitAs(root, 'collabo init: 사내 도서 대여 서비스 첫 설정', KIM);
  const lint = run('lint', '--root', root, '--base', template, '--head', 'HEAD');
  const doctor = run('doctor', '--root', root, '--quick', '--format', 'json');
  const status = run('status', '--root', root, '--format', 'json');

  test('init이 예제 답으로 첫 설정을 마친다', () => {
    assert.equal(init.status, 0, init.stderr);
    assert.match(init.stdout, /^첫 설정을 마쳤다 — 사내 도서 대여 서비스$/m);
  });

  test('lint: 첫 설정 commit을 알아보고 오류 없이 통과한다', () => {
    assert.equal(lint.status, 0, lint.stdout + lint.stderr);
    assert.match(lint.stdout, /첫 설정\(init\): kit 저장소의 기록 \d+건을 정리했다/);
    assert.match(lint.stdout, /collabo 검사: 오류 0건, 경고 1건/);
  });

  test('doctor --quick: 실패·주의 없이 통과한다(제품 저장소는 위치를 적기 전이라 한 줄로만 알린다)', () => {
    assert.equal(doctor.status, 0, doctor.stdout + doctor.stderr);
    const report = JSON.parse(doctor.stdout);
    assert.equal(report.summary.fail, 0);
    assert.equal(report.summary.warn, 0);
    assert.equal(report.person, 'kim');
    assert.deepEqual(report.items.filter((item) => item.check === 'code_repo').map((item) => item.message.split(' — ')[0]),
      ['내 PC에 없음 2개(개인 설정 paths에 위치가 없다): library-web·library-admin']);
  });

  test('status: 빈 기록으로 동작한다', () => {
    assert.equal(status.status, 0, status.stderr);
    assert.deepEqual(JSON.parse(status.stdout).Rows, []);
  });

  test('만든 설정은 예제 프로젝트의 설정과 같고, 남은 도구·틀은 관리 목록과 같고, kit 기록은 없다', () => {
    const strip = (text) => JSON.parse(text, (key, value) => (key.startsWith('_') ? undefined : value));
    assert.deepEqual(strip(read(root, 'framework/config/project.json')), strip(fs.readFileSync(path.join(REPO_ROOT, 'examples', 'sample', 'framework', 'config', 'project.json'), 'utf8')));
    const common = (rel) => rel.startsWith('framework/tools/') || rel.startsWith('framework/templates/');
    assert.deepEqual(walk(root).filter(common), Object.keys(KIT.files).filter(common).sort());
    assert.deepEqual(walk(root).filter((rel) => /^(tasks|agents|threads|docs|examples)\//.test(rel)), ['agents/common/.gitkeep', 'tasks/NEXT_ID']);
  });

  test('다시 부르면 이미 설정된 프로젝트라 거절한다', () => {
    const again = run('init', '--root', root, '--answers', ANSWERS);
    assert.equal(again.status, 1);
    assert.match(again.stderr, /이미 설정된 프로젝트다/);
  });
});
