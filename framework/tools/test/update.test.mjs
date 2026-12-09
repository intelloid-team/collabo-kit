// kit 갱신(update) 시험. 시험용 kit 태그는 임시 저장소에만 만든다(GitHub에 올리지 않는다).
// 완료 기준 시험(예제 프로젝트에서 v1.0.0 → 시험용 v1.0.1)은 kit 저장소(kit.json의 source: true)에서만 돈다.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { updateReport, formatUpdate } from '../update.mjs';
import { fileHash } from '../lib.mjs';
import { tempDir, g, write, read, commitAs } from './helpers.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const KIT = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'framework', 'kit.json'), 'utf8'));
const ANSWERS = path.join(REPO_ROOT, 'examples', 'init-answers.json');
const IS_SOURCE = KIT.source === true && fs.existsSync(ANSWERS);
const KIM = 'kim <kim@example.com>';
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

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
const snapshot = (root) => walk(root).map((rel) => `${rel} ${fileHash(root, rel)}`).join('\n');

// 작은 kit 저장소와 그 v1.0.0으로 만든 프로젝트. 관리 파일로 상태 일곱 가지와 쓰지 않는 경로를 만든다.
function fixture() {
  const kit = tempDir('collabo-kitsrc-');
  g(kit, 'init', '-q', '-b', 'main');
  g(kit, 'config', 'core.autocrlf', 'false');
  const v100 = {
    'AGENTS.md': '# 수칙\n',
    'framework/tools/same.mjs': '// 그대로\n',
    'framework/tools/upd.mjs': '// v1.0.0\n',
    'framework/tools/old.mjs': '// kit에서 없어질 파일\n',
    'framework/tools/local.mjs': '// 프로젝트가 고칠 파일\n',
    'framework/tools/both.mjs': '// 둘 다 고칠 파일\n',
    'framework/tools/oldmod.mjs': '// kit에서 없어지고 프로젝트가 고친 파일\n',
    'framework/tools/nohash.mjs': '// 설치 해시가 없는 파일\n',
    'framework/templates/README.project.md': '# {{project.name}}\n',
  };
  for (const [rel, text] of Object.entries(v100)) write(kit, rel, text);
  write(kit, 'README.md', '# kit\n');
  write(kit, 'framework/kit.json', json({ kit: 'example-org/collabo-kit', version: '1.0.0', source: true, files: Object.fromEntries(Object.keys(v100).map((rel) => [rel, null])) }));
  commitAs(kit, 'v1.0.0', KIM);
  g(kit, 'tag', '-a', 'v1.0.0', '-m', 'v1.0.0');

  // 프로젝트: v1.0.0 파일 그대로에 설치 해시를 적은 kit.json(첫 설정이 하는 일). nohash는 해시 이전처럼 비워 둔다.
  const project = tempDir('collabo-proj-');
  g(project, 'init', '-q', '-b', 'main');
  g(project, 'config', 'core.autocrlf', 'false');
  for (const [rel, text] of Object.entries(v100)) write(project, rel, text);
  write(project, 'README.md', '# 프로젝트 안내\n');
  write(project, 'PROJECT.md', '# 프로젝트 규칙\n');
  write(project, 'tasks/NEXT_ID', '0001\nlast: init\n');
  const installed = Object.fromEntries(Object.keys(v100).map((rel) => [rel, rel.endsWith('nohash.mjs') ? null : fileHash(project, rel)]));
  write(project, 'framework/kit.json', json({ _comment: '시험', kit: 'example-org/collabo-kit', version: '1.0.0', files: installed }));
  commitAs(project, '첫 설정', KIM);

  // kit v1.0.1
  write(kit, 'framework/tools/upd.mjs', '// v1.0.1\n');
  fs.rmSync(path.join(kit, 'framework/tools/old.mjs'));
  fs.rmSync(path.join(kit, 'framework/tools/oldmod.mjs'));
  write(kit, 'framework/tools/new.mjs', '// v1.0.1에서 새로\n');
  write(kit, 'framework/tools/clash.mjs', '// kit의 새 파일\n');
  write(kit, 'framework/tools/both.mjs', '// kit이 고침\n');
  write(kit, 'framework/tools/nohash.mjs', '// 설치 해시가 없는 파일 v1.0.1\n');
  write(kit, 'framework/templates/README.project.md', '# {{project.name}}\n\n## agent와 일하기\n');
  write(kit, 'README.md', '# kit v1.0.1\n');
  write(kit, 'CHANGELOG.md', '# 변경 이력\n\n## [1.0.1] - 2026-11-03\n### 고침\n- 시험용 고침\n\n## [1.0.0] - 2026-11-02\n### 추가\n- 처음\n');
  const v101 = ['AGENTS.md', 'framework/tools/same.mjs', 'framework/tools/upd.mjs', 'framework/tools/local.mjs', 'framework/tools/both.mjs',
    'framework/tools/nohash.mjs', 'framework/tools/new.mjs', 'framework/tools/clash.mjs', 'framework/templates/README.project.md', 'README.md'];
  write(kit, 'framework/kit.json', json({ kit: 'example-org/collabo-kit', version: '1.0.1', source: true, files: Object.fromEntries(v101.map((rel) => [rel, null])) }));
  commitAs(kit, 'v1.0.1', KIM);
  g(kit, 'tag', '-a', 'v1.0.1', '-m', 'v1.0.1');

  // 프로젝트에서 고친 것
  write(project, 'framework/tools/local.mjs', '// 프로젝트가 고침\n');
  write(project, 'framework/tools/both.mjs', '// 프로젝트도 고침\n');
  write(project, 'framework/tools/oldmod.mjs', '// 프로젝트가 고쳐 쓰는 중\n');
  write(project, 'framework/tools/clash.mjs', '// 프로젝트가 먼저 만든 같은 이름\n');
  commitAs(project, '프로젝트에서 공통 파일 고침', KIM);
  return { kit, project };
}

const states = (report) => Object.fromEntries(report.items.map((item) => [item.path, item.state]));
const EXPECTED = {
  'AGENTS.md': 'same',
  'README.md': 'protected',
  'framework/templates/README.project.md': 'update',
  'framework/tools/both.mjs': 'conflict',
  'framework/tools/clash.mjs': 'conflict',
  'framework/tools/local.mjs': 'local',
  'framework/tools/new.mjs': 'add',
  'framework/tools/nohash.mjs': 'unknown',
  'framework/tools/old.mjs': 'remove',
  'framework/tools/oldmod.mjs': 'conflict',
  'framework/tools/same.mjs': 'same',
  'framework/tools/upd.mjs': 'update',
};

test('update 미리보기: 관리 파일을 일곱 상태로 나누고, 아무것도 바꾸지 않는다', () => {
  const { kit, project } = fixture();
  const before = snapshot(project);
  const report = updateReport(project, { to: 'v1.0.1', from: kit });
  assert.deepEqual(states(report), EXPECTED);
  assert.equal(report.applied, false);
  assert.equal(snapshot(project), before);
  assert.deepEqual(report.diffs.map((d) => d.path), ['framework/tools/both.mjs', 'framework/tools/clash.mjs', 'framework/tools/nohash.mjs', 'framework/tools/oldmod.mjs']);
  assert.match(report.diffs.find((d) => d.path.endsWith('both.mjs')).text, /-\/\/ 프로젝트도 고침\n\+\/\/ kit이 고침/);
  assert.match(report.diffs.find((d) => d.path.endsWith('both.mjs')).text, /--- a\/프로젝트\/framework\/tools\/both\.mjs/);
  assert.deepEqual(report.templates.map((t) => t.path), ['framework/templates/README.project.md']);
  assert.match(report.templates[0].text, /\+## agent와 일하기/);
  assert.deepEqual(report.changelog.map((e) => e.version), ['1.0.1'], '설치 버전 다음부터 목표 버전까지');
  const text = formatUpdate(report);
  assert.match(text, /^kit 갱신 미리보기 — 1\.0\.0 → 1\.0\.1/);
  assert.match(text, /\| 충돌 \| `framework\/tools\/both\.mjs` \| 바꾸지 않는다/);
  assert.match(text, /프로젝트의 README\.md·PROJECT\.md는 바꾸지 않았다/);
  assert.match(text, /## \[1\.0\.1\] - 2026-11-03/);
  assert.match(text, /update --to v1\.0\.1 --apply/);
});

test('update --apply: 갱신·새 파일·없어짐만 바꾸고 설치 해시를 고친다. 충돌·확인 필요와 프로젝트 파일은 그대로', () => {
  const { kit, project } = fixture();
  const keep = ['README.md', 'PROJECT.md', 'tasks/NEXT_ID', 'framework/tools/local.mjs', 'framework/tools/both.mjs', 'framework/tools/oldmod.mjs',
    'framework/tools/clash.mjs', 'framework/tools/nohash.mjs'].map((rel) => [rel, read(project, rel)]);
  const report = updateReport(project, { to: 'v1.0.1', from: kit, apply: true });
  assert.equal(report.applied, true);
  for (const [rel, text] of keep) assert.equal(read(project, rel), text, `${rel}는 그대로`);
  assert.equal(read(project, 'framework/tools/upd.mjs'), '// v1.0.1\n');
  assert.equal(read(project, 'framework/tools/new.mjs'), '// v1.0.1에서 새로\n');
  assert.equal(read(project, 'framework/templates/README.project.md'), '# {{project.name}}\n\n## agent와 일하기\n');
  assert.equal(fs.existsSync(path.join(project, 'framework/tools/old.mjs')), false);
  assert.equal(fs.existsSync(path.join(project, 'CHANGELOG.md')), false, 'kit 변경 이력은 프로젝트에 넣지 않는다');
  const installed = JSON.parse(read(project, 'framework/kit.json'));
  assert.equal(installed.version, '1.0.1');
  assert.equal(installed._comment, '시험', 'kit.json의 다른 값은 그대로');
  const files = installed.files;
  assert.equal(files['framework/tools/upd.mjs'], fileHash(project, 'framework/tools/upd.mjs'));
  assert.equal(files['framework/tools/new.mjs'], fileHash(project, 'framework/tools/new.mjs'));
  assert.equal(files['framework/tools/same.mjs'], fileHash(project, 'framework/tools/same.mjs'));
  assert.notEqual(files['framework/tools/local.mjs'], fileHash(project, 'framework/tools/local.mjs'), '프로젝트에서 고친 파일은 설치 해시를 그대로 둔다');
  assert.notEqual(files['framework/tools/both.mjs'], fileHash(project, 'framework/tools/both.mjs'), '충돌은 다음 갱신에서도 다시 알린다');
  assert.equal(files['framework/tools/nohash.mjs'], null);
  assert.equal(files['framework/tools/clash.mjs'], null, '이름이 겹친 새 파일은 확인 필요로 남긴다');
  assert.equal('framework/tools/old.mjs' in files, false);
  assert.equal('framework/tools/oldmod.mjs' in files, false, 'kit에서 없어졌지만 프로젝트에서 고친 파일은 프로젝트 파일이 된다');
  assert.match(formatUpdate(report), /^kit 갱신 적용/);
  const again = updateReport(project, { to: 'v1.0.1', from: kit });
  assert.deepEqual(Object.entries(states(again)).filter(([, state]) => !['same', 'protected'].includes(state)).sort(),
    [['framework/tools/both.mjs', 'conflict'], ['framework/tools/clash.mjs', 'unknown'], ['framework/tools/local.mjs', 'local'], ['framework/tools/nohash.mjs', 'unknown']]);
});

test('update는 --from이 없으면 개인 설정 kit_source에서 받아 온다(사람마다 다른 GitHub 계정 주소)', () => {
  const { kit, project } = fixture();
  write(project, '.collabo.local.json', json({ person: 'kim', kit_source: kit }));
  const report = updateReport(project, { to: 'v1.0.1' });
  assert.equal(report.source_from, 'personal');
  assert.deepEqual(states(report), EXPECTED);
  assert.doesNotMatch(formatUpdate(report), /--from/, '개인 설정으로 받았으면 다음 할 일에 --from을 붙이지 않는다');
  write(project, '.collabo.local.json', json({ person: 'kim', kit_source: path.join(project, 'no-such-kit') }));
  assert.throws(() => updateReport(project, { to: 'v1.0.1' }), (error) => !/kit_source에 적거나/.test(error.message) && /받지 못했다/.test(error.message),
    '개인 설정의 주소가 틀리면 그 오류를 그대로 알린다');
});

test('update는 kit 저장소 자신·작업 트리 변경(--apply)·틀린 태그에서 아무것도 바꾸지 않는다', () => {
  const { kit, project } = fixture();
  assert.throws(() => updateReport(kit, { to: 'v1.0.1', from: kit }), /kit 저장소 자신이다/);
  assert.throws(() => updateReport(project, { to: '1.0.1', from: kit }), /vX\.Y\.Z 모양의 태그/);
  assert.throws(() => updateReport(project, { to: 'v9.9.9', from: kit }), /kit v9\.9\.9을\(를\) 받지 못했다/);
  write(project, 'memo.txt', '메모\n');
  const before = snapshot(project);
  assert.throws(() => updateReport(project, { to: 'v1.0.1', from: kit, apply: true }), /작업 트리에 commit 하지 않은 변경이 1건/);
  assert.equal(snapshot(project), before);
});

// ---- 완료 기준 ----

describe('완료 기준: 예제 프로젝트에서 v1.0.0 → 시험용 v1.0.1 갱신', { skip: IS_SOURCE ? false : '갱신 완료 기준 시험은 kit 저장소에서만 돈다' }, () => {
  if (!IS_SOURCE) return;
  const base = tempDir('collabo-update-dod-');
  const kitSrc = path.join(base, 'kit');
  const root = path.join(base, '도서대여', 'collabo');
  const copyTree = (from, to, files) => {
    for (const rel of files) {
      fs.mkdirSync(path.dirname(path.join(to, rel)), { recursive: true });
      fs.copyFileSync(path.join(from, rel), path.join(to, rel));
    }
  };
  // 1. kit 작업 트리를 새 이력으로 복사하고 v1.0.0 태그를 만든다.
  const files = g(REPO_ROOT, 'ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter((rel) => rel && fs.existsSync(path.join(REPO_ROOT, rel)));
  copyTree(REPO_ROOT, kitSrc, files);
  g(kitSrc, 'init', '-q', '-b', 'main');
  g(kitSrc, 'config', 'core.autocrlf', 'false');
  const kitJson = JSON.parse(read(kitSrc, 'framework/kit.json'));
  write(kitSrc, 'framework/kit.json', json({ ...kitJson, version: '1.0.0' }));
  commitAs(kitSrc, 'v1.0.0', KIM);
  g(kitSrc, 'tag', '-a', 'v1.0.0', '-m', 'v1.0.0');
  // 2. v1.0.0으로 예제 프로젝트를 만든다("Use this template" → 예제 답으로 첫 설정 → commit).
  copyTree(kitSrc, root, g(kitSrc, 'ls-files', '-z').split('\0').filter(Boolean));
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'config', 'core.autocrlf', 'false');
  g(root, 'config', 'user.name', 'kim');
  g(root, 'config', 'user.email', 'kim@example.com');
  g(root, 'config', 'core.hooksPath', '.githooks');
  g(root, 'remote', 'add', 'origin', 'https://github.com/example-org/library-collabo.git');
  commitAs(root, 'Initial commit', KIM);
  const run = (...args) => spawnSync(process.execPath, [path.join(root, 'framework', 'tools', 'collabo.mjs'), ...args], { encoding: 'utf8', cwd: root });
  const init = run('init', '--root', root, '--answers', ANSWERS);
  fs.writeFileSync(path.join(base, '도서대여', 'CLAUDE.md'), '# 사내 도서 대여 서비스\n\n## 협업\n- 대화를 시작하면 무엇을 묻든 답하기 전에 `collabo/AGENTS.md`를 읽고 따른다.\n');
  commitAs(root, 'collabo init: 사내 도서 대여 서비스 첫 설정', KIM);
  // 3. kit v1.0.1: 도구 고침, 새 관리 파일, 관리 파일 삭제, 틀 고침, CLAUDE.md 고침, 변경 이력
  const append = (dir, rel, text) => fs.appendFileSync(path.join(dir, rel), text);
  append(kitSrc, 'framework/tools/lint.mjs', '// v1.0.1 시험용 고침\n');
  append(kitSrc, 'framework/templates/README.project.md', '\n## v1.0.1 시험용 절\n');
  append(kitSrc, 'CLAUDE.md', '\nkit v1.0.1 시험용 줄\n');
  write(kitSrc, 'framework/templates/guide.example.md', '# 시험용 새 틀\n');
  fs.rmSync(path.join(kitSrc, 'framework/templates/result.template.yaml'));
  const next = JSON.parse(read(kitSrc, 'framework/kit.json'));
  delete next.files['framework/templates/result.template.yaml'];
  next.files['framework/templates/guide.example.md'] = null;
  write(kitSrc, 'framework/kit.json', json({ ...next, version: '1.0.1' }));
  write(kitSrc, 'CHANGELOG.md', '# 변경 이력\n\n## [1.0.1] - 2026-11-03\n### 고침\n- 시험용 v1.0.1\n\n## [1.0.0] - 2026-11-02\n### 추가\n- kit v1\n');
  commitAs(kitSrc, 'v1.0.1', KIM);
  g(kitSrc, 'tag', '-a', 'v1.0.1', '-m', 'v1.0.1');
  // 4. 프로젝트에서 공통 파일을 고친다: AGENTS.md(kit은 그대로) · CLAUDE.md(kit도 고침)
  append(root, 'AGENTS.md', '\n프로젝트에서 더한 줄\n');
  append(root, 'CLAUDE.md', '\n프로젝트에서 더한 다른 줄\n');
  const beforeUpdate = commitAs(root, '공통 파일을 프로젝트에서 고침', KIM);
  const projectFiles = ['framework/config/project.json', 'PROJECT.md', 'README.md', 'tasks/NEXT_ID', 'agents/common/.gitkeep', 'AGENTS.md', 'CLAUDE.md'].map((rel) => [rel, read(root, rel)]);
  // 5. 미리보기와 적용(새 저장소에 복사된 도구로 실행한다)
  const preview = run('update', '--root', root, '--to', 'v1.0.1', '--from', kitSrc, '--format', 'json');
  const applied = run('update', '--root', root, '--to', 'v1.0.1', '--from', kitSrc, '--apply');
  const afterKit = JSON.parse(read(root, 'framework/kit.json'));
  const afterFiles = projectFiles.map(([rel]) => [rel, read(root, rel)]);
  const leftOver = fs.existsSync(path.join(root, 'framework/templates/result.template.yaml'));
  commitAs(root, 'kit v1.0.1로 갱신', KIM);
  const lint = run('lint', '--root', root, '--base', beforeUpdate, '--head', 'HEAD');
  const doctor = run('doctor', '--root', root, '--quick', '--format', 'json');
  const status = run('status', '--root', root, '--format', 'json');

  test('첫 설정이 설치 해시를 적었다', () => {
    assert.equal(init.status, 0, init.stderr);
    assert.ok(Object.values(JSON.parse(read(kitSrc, 'framework/kit.json')).files).every((hash) => hash === null), 'kit 저장소의 kit.json은 해시를 비워 둔다');
  });

  test('미리보기: 갱신·새 파일·없어짐·프로젝트에서 고침·충돌을 나눈다', () => {
    assert.equal(preview.status, 0, preview.stderr);
    const report = JSON.parse(preview.stdout);
    const changed = Object.fromEntries(report.items.filter((item) => item.state !== 'same').map((item) => [item.path, item.state]));
    assert.deepEqual(changed, {
      'AGENTS.md': 'local',
      'CLAUDE.md': 'conflict',
      'framework/templates/README.project.md': 'update',
      'framework/templates/guide.example.md': 'add',
      'framework/templates/result.template.yaml': 'remove',
      'framework/tools/lint.mjs': 'update',
    });
    assert.deepEqual(report.changelog.map((e) => e.version), ['1.0.1']);
    assert.deepEqual(report.templates.map((t) => t.path), ['framework/templates/README.project.md']);
  });

  test('적용: 고치지 않은 공통 파일만 바뀌고 kit.json 버전·해시가 고쳐진다', () => {
    assert.equal(applied.status, 0, applied.stderr);
    assert.match(applied.stdout, /^kit 갱신 적용 — 1\.0\.0 → 1\.0\.1/);
    assert.equal(afterKit.version, '1.0.1');
    assert.equal(afterKit.files['framework/tools/lint.mjs'], fileHash(kitSrc, 'framework/tools/lint.mjs'));
    assert.equal(afterKit.files['framework/templates/guide.example.md'], fileHash(kitSrc, 'framework/templates/guide.example.md'));
    assert.equal('framework/templates/result.template.yaml' in afterKit.files, false);
    assert.equal(leftOver, false);
    assert.deepEqual(afterFiles, projectFiles, '프로젝트·기록 파일과 프로젝트에서 고친 공통 파일은 그대로');
  });

  test('갱신 commit 뒤 lint·doctor·status가 통과한다', () => {
    assert.equal(lint.status, 0, lint.stdout + lint.stderr);
    assert.match(lint.stdout, /collabo 검사: 오류 0건/);
    assert.equal(doctor.status, 0, doctor.stdout + doctor.stderr);
    assert.equal(JSON.parse(doctor.stdout).summary.fail, 0);
    assert.equal(status.status, 0, status.stderr);
    assert.deepEqual(JSON.parse(status.stdout).Rows, []);
  });
});
