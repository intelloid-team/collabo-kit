// 완료 기준 시험: 예제 프로젝트에서 검사·동기화(dry-run)·게시(dry-run)가 진입점 명령으로 동작한다.
// 예제(examples/sample)는 kit 저장소에만 있다. 새 프로젝트의 첫 설정이 지우므로 없으면 건너뛴다.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempDir, g, commitAs } from './helpers.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CLI = path.join(REPO_ROOT, 'framework', 'tools', 'collabo.mjs');
const SAMPLE = path.join(REPO_ROOT, 'examples', 'sample');
const HAS_SAMPLE = fs.existsSync(SAMPLE);
const KIM = 'kim <kim@example.com>';

function cli(...args) {
  const run = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  return { code: run.status, out: run.stdout, err: run.stderr };
}

// 예제 기록을 실제 순서로 commit 한 임시 저장소: 설정 → 요청서 → plan(pending) → 승인 → result → 두 번째 요청서.
function sampleRepo() {
  const root = tempDir('collabo-sample-');
  const sample = (rel) => fs.readFileSync(path.join(SAMPLE, rel), 'utf8');
  const put = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'config', 'core.autocrlf', 'false');
  put('framework/config/project.json', sample('framework/config/project.json'));
  put('AGENT_PROTOCOL_v2.md', fs.readFileSync(path.join(REPO_ROOT, 'AGENT_PROTOCOL_v2.md'), 'utf8'));
  put('tasks/NEXT_ID', '0001\n');
  const base = commitAs(root, '설정', KIM);
  const [first, second] = fs.readdirSync(path.join(SAMPLE, 'tasks')).filter((name) => name.startsWith('task-')).sort();
  const [planFile, resultFile] = fs.readdirSync(path.join(SAMPLE, 'agents', 'common')).sort();
  put(`tasks/${first}`, sample(`tasks/${first}`));
  put('tasks/NEXT_ID', `0002\nlast: ${first}\n`);
  commitAs(root, '요청서', KIM);
  const approved = sample(`agents/common/${planFile}`);
  put(`agents/common/${planFile}`, approved.replace(/^approval_status: approved$/m, 'approval_status: pending')
    .replace(/^approved_by: kim$/m, 'approved_by: null').replace(/^approved_at: .*$/m, 'approved_at: null'));
  commitAs(root, 'plan', KIM);
  put(`agents/common/${planFile}`, approved);
  commitAs(root, '승인', KIM);
  put(`agents/common/${resultFile}`, sample(`agents/common/${resultFile}`));
  commitAs(root, 'result', KIM);
  put(`tasks/${second}`, sample(`tasks/${second}`));
  put('tasks/NEXT_ID', sample('tasks/NEXT_ID'));
  commitAs(root, '두 번째 요청서', KIM);
  return { root, base };
}

describe('예제 프로젝트에서 진입점 명령', { skip: HAS_SAMPLE ? false : '예제(examples/sample)는 kit 저장소에만 있다' }, () => {
  if (!HAS_SAMPLE) return;
  const repo = sampleRepo();

  test('검사: 실제 순서로 commit 한 예제 기록은 오류·경고 없이 통과한다', () => {
    const run = cli('lint', '--root', repo.root, '--base', repo.base, '--head', 'HEAD');
    assert.equal(run.code, 0, run.out + run.err);
    assert.match(run.out, /collabo 검사: 오류 0건, 경고 0건/);
  });

  test('동기화(dry-run): GitHub에 쓰지 않고 task마다 Issue 미리보기를 만든다', () => {
    const out = path.join(tempDir(), 'preview');
    const run = cli('sync', '--root', repo.root, '--dry-run', '--out', out);
    assert.equal(run.code, 0, run.out + run.err);
    assert.match(run.out, /동기화: 생성 2, 갱신 0, 변경 없음 0/);
    assert.deepEqual(fs.readdirSync(out).sort(), ['task-0001.md', 'task-0002.md']);
    assert.match(fs.readFileSync(path.join(out, 'task-0001.md'), 'utf8'), /상태: closed \(completed\)/);
    assert.match(fs.readFileSync(path.join(out, 'task-0002.md'), 'utf8'), /상태: open · 라벨: collabo, 상태:착수 전, 우선순위:P2, 제품:admin, 담당:미정/);
  });

  test('게시(dry-run): 요약·목록·원문을 만들고 설정의 작성 주체 이름을 쓴다', () => {
    const out = path.join(tempDir(), 'docs', '현황', 'README.md');
    const run = cli('publish', '--root', repo.root, '--out', out);
    assert.equal(run.code, 0, run.out + run.err);
    assert.match(run.out, /게시: 원문 5개\(새로 쓴 것 5, 지운 것 0, 보류 0\) · 변경 있음/);
    const summary = fs.readFileSync(out, 'utf8');
    assert.match(summary, /^# 도서 대여 서비스 개발 현황$/m);
    assert.match(summary, /^> 도서 대여 개발팀 작업 기록\(요청·계획·결과\)에서/m);
    assert.match(summary, /도서 대여 개발팀이 정리 중입니다/);
    assert.ok(fs.existsSync(path.join(path.dirname(out), '기록', 'README.md')));
    assert.ok(fs.existsSync(path.join(path.dirname(out), '기록', 'AGENT_PROTOCOL_v2.md')));
  });

  test('게시 대상: workflow가 읽는 저장소·branch·경로를 출력한다', () => {
    const run = cli('publish', '--root', repo.root, '--target');
    assert.equal(run.code, 0, run.err);
    assert.equal(run.out, 'repository=example-org/library-docs\nbranch=main\npath=현황/README.md\ndir=현황\n');
  });
});

test('진입점: help 명령은 있는 명령만 성공하고, 게시 설정이 없으면 게시를 거절한다', () => {
  assert.equal(cli('help', 'lint').code, 0);
  assert.equal(cli('help', 'update').code, 0);
  assert.equal(cli('help', 'nosuch').code, 1);
  const root = tempDir('collabo-nopublish-');
  fs.mkdirSync(path.join(root, 'framework', 'config'), { recursive: true });
  fs.writeFileSync(path.join(root, 'framework', 'config', 'project.json'), JSON.stringify({ schema_version: 2, people: {}, publish: null }));
  const run = cli('publish', '--root', root, '--target');
  assert.equal(run.code, 1);
  assert.match(run.err, /게시 설정\(publish\)이 없다/);
});
