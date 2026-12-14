// 시험용 임시 collabo 저장소. 실제 설정 대신 고정된 시험 설정(가상 사람·제품)을 쓴다.
// task 번호(required_from task-0037 등)는 여러 시험이 함께 쓰는 고정 값이다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const CONFIG = {
  schema_version: 2,
  project: { name: '시험 프로젝트', summary: '시험용 가상 프로젝트', work_root: null, external_docs: null },
  people: {
    kim: { name: 'kim', github: 'kim-gh', emails: ['kim@example.com'] },
    lee: { name: '홍길동', github: 'lee-gh', emails: ['lee@example.com'] },
    park: { name: 'park', github: null, emails: [] },
  },
  approvers: ['kim'],
  products: [{ id: 'alpha', name: '제품 A' }, { id: 'beta', name: '제품 B' }, { id: 'gamma', name: '제품 C' }, { id: 'common', name: '공통' }],
  code_repos: [],
  required_from: 'task-0037',
  fallback: { owner: 'kim', approver: 'kim' },
  next_actor_by_status: {
    pending: 'owner', awaiting_plan_approval: 'approver', revision_requested: 'owner', execution_unconfirmed: 'owner',
    partial: 'owner', blocked: 'approver', failed: 'approver', unconfirmed: 'approver',
  },
  issues: { since: 'task-0037', include: ['task-0030-addendum-04', 'task-0036-addendum-*'], exclude: [] },
  legacy: { 'task-0030-addendum-04': { products: ['alpha'] }, 'task-0036-addendum-*': { products: ['alpha'] } },
  lint: { legacy_duplicate_ids: ['task-0013-addendum-01'] },
  ignored_authors: ['import@example.invalid'],
  publish: {
    title: '개발 현황', publisher: '시험팀', products: ['alpha', 'common'], repository: 'example-org/docs', branch: 'main',
    path: '현황/README.md', include: ['AGENT_PROTOCOL_v2.md', 'framework/templates/'],
    rewrite_paths: [['D:/Work/code/', ''], ['D:/Work/업무/', '업무/']],
    replace: {},
  },
};

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'tester', GIT_AUTHOR_EMAIL: 'tester@example.com',
  GIT_COMMITTER_NAME: 'tester', GIT_COMMITTER_EMAIL: 'tester@example.com',
};

export function g(cwd, ...args) {
  return execFileSync('git', ['-c', 'core.quotepath=false', ...args], { cwd, env: GIT_ENV, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
}

export function tempDir(prefix = 'collabo-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function write(root, rel, text) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

export function remove(root, rel) {
  fs.rmSync(path.join(root, rel));
}

export function read(root, rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

export function commit(root, message, ...paths) {
  g(root, 'add', '-A', ...(paths.length ? ['--', ...paths] : []));
  g(root, 'commit', '-q', '--allow-empty', '-m', message);
  return g(root, 'rev-parse', 'HEAD').trim();
}

// 작성자를 지정해 commit 한다(예: '홍길동 <lee@example.com>').
export function commitAs(root, message, author) {
  g(root, 'add', '-A');
  g(root, 'commit', '-q', '--allow-empty', `--author=${author}`, '-m', message);
  return g(root, 'rev-parse', 'HEAD').trim();
}

export function task(id, fields = {}, body = '') {
  const lines = ['---', `task_id: ${id}`, `title: ${fields.title || `${id} 시험`}`, 'type: implementation',
    `priority: ${fields.priority || 'P1'}`, 'status: pending', 'assigned_to: claude'];
  for (const key of ['owner', 'approver']) if (fields[key] !== undefined) lines.push(`${key}: ${fields[key]}`);
  if (fields.products !== undefined) lines.push(`products: [${fields.products.join(', ')}]`);
  if (fields.depends_on) lines.push(`depends_on: [${fields.depends_on.join(', ')}]`);
  lines.push('created_by: kim@example.com', `created_at: ${fields.created_at || '2026-10-24T09:00:00+09:00'}`, '---', '', `# 작업 요청: ${fields.title || `${id} 시험`}`, '', body);
  return lines.join('\n');
}

export function addendum(id, fields = {}) {
  const parent = id.replace(/-addendum-\d{2}$/, '');
  const lines = ['---', `addendum_id: ${id}`, `parent_task: ${parent}`];
  if (fields.title) lines.push(`title: ${fields.title}`);
  for (const key of ['owner', 'approver']) if (fields[key] !== undefined) lines.push(`${key}: ${fields[key]}`);
  lines.push('kind: scope_extension', 'created_by: kim@example.com', 'created_at: 2026-10-24T09:00:00+09:00', 'priority: P2', '---', '', `# 추가 요청: ${fields.heading || '범위 추가'}`, '');
  return lines.join('\n');
}

export function plan(id, ts, fields = {}, body = '') {
  return ['---', `plan_id: plan-${ts}`, `task_id: ${id}`, `agent_name: ${fields.agent || 'claude'}`,
    `created_at: ${fields.created_at || '2026-10-24T10:00:00+09:00'}`, 'estimated_duration_min: 30', 'approach: test',
    'risks:', '  - 없음',
    `approval_status: ${fields.approval_status || 'pending'}        # pending | approved | rejected | revision_requested`,
    `approved_by: ${fields.approved_by || 'null'}`, `approved_at: ${fields.approved_at || 'null'}`, 'previous_plan: null',
    ...(fields.next_actor ? [`next_actor: ${fields.next_actor}`] : []),
    ...(fields.next_action ? [`next_action: ${fields.next_action}`] : []),
    '---', '', '# 작업 계획서', '', body].join('\n');
}

export function result(id, ts, planTs, fields = {}) {
  return ['---', `result_id: result-${ts}`, `task_id: ${id}`, `plan_id: plan-${planTs}`, 'agent_name: claude',
    `status: ${fields.status || 'completed'}`, 'started_at: 2026-10-24T11:00:00+09:00', 'completed_at: 2026-10-24T12:00:00+09:00',
    'previous_result: null', 'artifacts: []', 'warnings: []', '---', '', '# 결과 보고', ''].join('\n');
}

// 기본 저장소: 설정, task-0036(승인된 plan 포함), NEXT_ID 0037.
export function baseRepo({ bare = false } = {}) {
  const root = tempDir();
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'config', 'core.autocrlf', 'false');
  write(root, 'framework/config/project.json', JSON.stringify(CONFIG, null, 2));
  write(root, 'tasks/task-0036-base.md', task('task-0036', {}));
  write(root, 'agents/common/task-0036-plan-claude-20261001T000000Z.md',
    plan('task-0036', '20261001T000000Z', { approval_status: 'approved', approved_by: 'kim', approved_at: '2026-10-01T10:00:00+09:00' }));
  write(root, 'tasks/NEXT_ID', '0037\nlast: init\n');
  write(root, 'threads/README.md', '# threads\n');
  const base = commit(root, 'import');
  if (!bare) return { root, base };
  const origin = tempDir('collabo-origin-');
  g(origin, 'init', '-q', '--bare', '-b', 'main');
  g(root, 'remote', 'add', 'origin', origin);
  g(root, 'push', '-q', 'origin', 'main');
  return { root, base, origin };
}
