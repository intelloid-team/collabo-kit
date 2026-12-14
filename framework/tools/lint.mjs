// collabo 기록 규칙 검사 (AGENT_PROTOCOL_v2 §13.4).
//   node framework/tools/collabo.mjs lint --base <commit> --head <commit>
// base가 없거나 0이면(첫 push·새 branch) 현재 트리 검사만 한다. 오류가 있으면 종료 코드 1.
// commit 메시지의 `Collabo-Override: <사유>` 행은 그 commit의 수정·삭제 금지·담당 변경 오류를 경고로 낮춘다(중복 정리·정한 인수 등 사용자 요청 시).
// 첫 설정(init) commit은 kit 기록 정리를 Override 없이 허용한다(설계 §7.1).
import {
  ZERO_SHA, RE, APPROVAL_KEYS, PROTECTED_KINDS, UNASSIGNED, classify, parseFrontmatter, loadConfig, configName,
  productIds, ignoredAuthors, git, gitShow, personOf, taskNumber, parentId, findRequestPath, rolesFor,
} from './lib.mjs';

const PRIORITIES = new Set(['P0', 'P1', 'P2', 'P3']);
const RESULT_STATUSES = new Set(['completed', 'partial', 'blocked', 'failed']);
const DECISIONS = new Set(['approved', 'revision_requested', 'rejected']);
const pad = (n) => String(n).padStart(4, '0');
const KIT_FILE = 'framework/kit.json';
// 사람마다 다른 PC 절대 경로: 드라이브 문자 경로, WSL의 /mnt/<드라이브>/, 사용자 홈(/Users/<이름>/, Git Bash의 /c/Users/<이름>/).
// 장비·서버 안 경로(/opt/…, /home/…)는 대상이 아니다. 기록에는 작업 기본 폴더나 저장소 이름 기준으로 적는다(§6.4).
const PC_PATH = /(?<![A-Za-z0-9])[A-Za-z]:[\\/](?![\\/])|(?<![\w.])\/mnt\/[a-z]\/|(?<![\w.])(?:\/[a-z])?\/Users\/[^/\s]+\//;
const PATH_KINDS = new Set(['task', 'addendum', 'plan', 'result']);

export class Report {
  constructor() { this.errors = []; this.warnings = []; }
  error(where, message) { this.errors.push({ where, message }); }
  warn(where, message) { this.warnings.push({ where, message }); }
}

export function parseNextId(text) {
  const m = /^(\d{4})\s*$/m.exec((text || '').split(/\r?\n/)[0] || '');
  return m ? Number(m[1]) : null;
}

function listFiles(cwd, rev) {
  return git(['ls-tree', '-r', '-z', '--name-only', rev], { cwd }).split('\0').filter(Boolean);
}

function frontmatterAt(cwd, rev, rel, report) {
  const text = gitShow(cwd, rev, rel);
  if (text === null) return null;
  const fm = parseFrontmatter(text);
  if (report) for (const message of fm.errors) report.error(rel, `frontmatter: ${message}`);
  return fm.data;
}

function metaReader(cwd, rev, files) {
  return (id) => {
    const rel = findRequestPath(files, id);
    return rel ? parseFrontmatter(gitShow(cwd, rev, rel) || '').data : null;
  };
}

function requireKeys(data, keys, rel, report) {
  for (const key of keys) {
    const value = data[key];
    if (value === undefined || value === null || (Array.isArray(value) && !value.length)) report.error(rel, `필수 키 없음: ${key}`);
  }
}

function checkTime(data, key, rel, report) {
  const value = data[key];
  if (value && (!RE.isoTime.test(value) || Number.isNaN(Date.parse(value)))) {
    report.error(rel, `${key} 값은 시간대를 포함한 ISO8601이어야 한다: ${value}`);
  }
}

function checkPeople(data, keys, rel, config, report, allow = []) {
  for (const key of keys) {
    if (data[key] && !allow.includes(data[key]) && !config.people[data[key]]) {
      report.error(rel, `${key} 값('${data[key]}')이 ${configName(config)} people에 없다`);
    }
  }
}

const hasPlanAt = (cwd, rev, id) => listFiles(cwd, rev).some((p) => {
  const c = classify(p);
  return c.kind === 'plan' && c.id === id;
});

// 현재 트리 전체 규칙: 요청서 ID 중복, NEXT_ID.
export function lintTree(cwd, rev, config, report) {
  const files = listFiles(cwd, rev);
  const ids = new Map();
  let maxTask = 0;
  for (const rel of files) {
    const info = classify(rel);
    if (info.kind !== 'task' && info.kind !== 'addendum') continue;
    if (!ids.has(info.id)) ids.set(info.id, []);
    ids.get(info.id).push(rel);
    maxTask = Math.max(maxTask, info.num);
  }
  const legacy = new Set((config.lint && config.lint.legacy_duplicate_ids) || []);
  for (const [id, paths] of ids) {
    if (paths.length < 2) continue;
    if (legacy.has(id)) report.warn(paths.join(', '), `기존 기록의 요청서 ID 중복: ${id}`);
    else report.error(paths.join(', '), `요청서 ID 중복: ${id} — 뒤에 만든 쪽을 새 번호로 바꾼다(§13.2)`);
  }
  const next = parseNextId(gitShow(cwd, rev, 'tasks/NEXT_ID'));
  if (next === null) report.error('tasks/NEXT_ID', '없거나 첫 줄이 4자리 번호가 아니다');
  else if (next <= maxTask) report.error('tasks/NEXT_ID', `NEXT_ID(${pad(next)})는 가장 큰 task 번호(${pad(maxTask)})보다 커야 한다`);
  return { files, next, maxTask };
}

function checkRequest(ctx, rel, info) {
  const { cwd, sha, config, report } = ctx;
  const data = frontmatterAt(cwd, sha, rel, report);
  if (!data) return;
  if (info.kind === 'task') {
    requireKeys(data, ['task_id', 'title', 'type', 'priority', 'status', 'assigned_to', 'created_by', 'created_at'], rel, report);
    if (data.task_id && data.task_id !== info.id) report.error(rel, `task_id(${data.task_id})가 파일명(${info.id})과 다르다`);
    if (taskNumber(info.id) >= taskNumber(config.required_from)) {
      requireKeys(data, ['owner', 'approver', 'products'], rel, report);
    }
    if (ctx.nextBefore !== null && info.num < ctx.nextBefore) {
      report.error(rel, `번호 재사용(이 commit 전 NEXT_ID ${pad(ctx.nextBefore)}) — git pull 후 새 번호로 바꾼다(§13.2)`);
    }
    if (ctx.nextAfter === null || ctx.nextAfter <= info.num) {
      report.error(rel, `같은 commit에서 tasks/NEXT_ID를 ${pad(info.num + 1)} 이상으로 올려야 한다(§13.2)`);
    }
  } else {
    requireKeys(data, ['addendum_id', 'parent_task', 'kind', 'created_by', 'created_at', 'priority'], rel, report);
    if (data.addendum_id && data.addendum_id !== info.id) report.error(rel, `addendum_id(${data.addendum_id})가 파일명(${info.id})과 다르다`);
    if (data.parent_task && data.parent_task !== parentId(info.id)) report.error(rel, `parent_task(${data.parent_task})가 파일명의 부모(${parentId(info.id)})와 다르다`);
    if (!findRequestPath(ctx.files(), parentId(info.id))) report.error(rel, `부모 요청서(${parentId(info.id)})가 없다`);
    if (!data.title) report.warn(rel, 'title이 없어 Issue 제목은 본문 첫 제목으로 대신한다');
  }
  if (data.priority && !PRIORITIES.has(data.priority)) report.error(rel, `priority 값('${data.priority}')은 P0~P3 중 하나여야 한다`);
  checkTime(data, 'created_at', rel, report);
  checkPeople(data, ['owner'], rel, config, report, [UNASSIGNED]);
  checkPeople(data, ['approver'], rel, config, report);
  const products = productIds(config);
  for (const product of data.products || []) {
    if (!products.includes(product)) report.error(rel, `products 값('${product}')은 ${products.join(' | ')} 중 하나여야 한다`);
  }
  for (const dep of data.depends_on || []) {
    if (!RE.taskId.test(dep || '')) report.error(rel, `depends_on 값('${dep}')이 task ID 형식이 아니다`);
  }
}

// 승인 검토를 맡은 plan의 next_actor는 그 task의 허용 승인자(요청서 approver 또는 project.json approvers)여야 한다.
// 승인을 다른 사람에게 맡기는 위임은 요청서 approver에 기록한다(§5) — 댓글·채팅 합의만으로는 /approve와 이 검사가 모른다.
// 승인 검토인지는 next_action 문구로 안다(질문 전달 등과 구별하려고). next_action이 없으면 보지 않는다. 경고만 한다.
const APPROVAL_REVIEW = /승인|approv/i;
function checkReviewerIsApprover(ctx, rel, info, data) {
  const { cwd, sha, config, report } = ctx;
  const actor = personOf(config, data.next_actor);
  if (!actor || !APPROVAL_REVIEW.test(String(data.next_action || ''))) return;
  const { allowedApprovers } = rolesFor(config, info.id, metaReader(cwd, sha, ctx.files()));
  if (allowedApprovers.has(actor)) return;
  report.warn(rel, `next_actor(${actor})가 승인 검토를 맡았지만 ${info.id}의 승인자가 아니다(승인자: ${[...allowedApprovers].join(', ') || '없음'}) — 승인을 맡기려면 요청서의 approver를 ${actor}로 바꿔 기록한다. 댓글·채팅 합의만으로는 /approve와 검사가 알지 못한다(§5)`);
}

function checkArtifact(ctx, rel, info) {
  const { cwd, sha, config, report } = ctx;
  if (info.kind === 'sidecar') return;
  const data = frontmatterAt(cwd, sha, rel, report);
  if (!data) return;
  if (!findRequestPath(ctx.files(), info.id)) report.error(rel, `요청서(${info.id})가 없다`);
  if (data.task_id && data.task_id !== info.id) {
    report.error(rel, `task_id(${data.task_id})가 파일명(${info.id})과 다르다(addendum이면 전체 ID)`);
  }
  if (data.agent_name && data.agent_name !== info.agent) report.error(rel, `agent_name(${data.agent_name})이 파일명(${info.agent})과 다르다`);
  checkPeople(data, ['next_actor'], rel, config, report);
  if (info.kind === 'plan') {
    requireKeys(data, ['plan_id', 'task_id', 'agent_name', 'created_at', 'approval_status'], rel, report);
    if (data.plan_id && data.plan_id !== `plan-${info.ts}`) report.error(rel, `plan_id는 plan-${info.ts}여야 한다`);
    if (data.approval_status !== 'pending') report.error(rel, '새 plan은 approval_status: pending으로 발행한다(스스로 승인 금지)');
    for (const key of ['approved_by', 'approved_at']) if (data[key]) report.error(rel, `새 plan의 ${key} 값은 null이어야 한다`);
    checkTime(data, 'created_at', rel, report);
    if (!rolesFor(config, info.id, metaReader(cwd, sha, ctx.files())).owner) {
      report.error(rel, '담당이 정해지지 않은 task에는 plan을 발행하지 않는다 — 먼저 맡는다(Issue 댓글 /claim 또는 요청서 owner, §13.5)');
    }
    checkReviewerIsApprover(ctx, rel, info, data);
    return;
  }
  if (info.kind === 'combined') {
    report.warn(rel, 'combined 파일은 v2.3에서 없앴다(§8.4) — plan·result로 나누고, 작은 후속은 직전 result에 한 줄로 남긴다(§11)');
    return;
  }
  requireKeys(data, ['result_id', 'task_id', 'plan_id', 'agent_name', 'status', 'started_at', 'completed_at'], rel, report);
  if (data.result_id && data.result_id !== `result-${info.ts}`) report.error(rel, `result_id는 result-${info.ts}여야 한다`);
  if (data.status && !RESULT_STATUSES.has(data.status)) report.error(rel, `status 값('${data.status}')은 completed | partial | blocked | failed 중 하나여야 한다`);
  checkTime(data, 'started_at', rel, report);
  checkTime(data, 'completed_at', rel, report);
  if (data.plan_id) {
    const plan = ctx.files().find((p) => {
      const c = classify(p);
      return c.kind === 'plan' && c.id === info.id && `plan-${c.ts}` === data.plan_id;
    });
    if (!plan) report.error(rel, `plan_id(${data.plan_id})에 해당하는 ${info.id} plan이 없다`);
    else if ((frontmatterAt(cwd, sha, plan) || {}).approval_status !== 'approved') {
      report.error(rel, `연결된 plan(${data.plan_id})이 승인되지 않았다 — 승인 전 result 발행 금지`);
    }
  }
}

function checkPlanEdit(ctx, rel, info) {
  const { cwd, sha, parent, config, report } = ctx;
  const beforeText = gitShow(cwd, parent, rel) || '';
  const afterText = gitShow(cwd, sha, rel) || '';
  const before = parseFrontmatter(beforeText);
  const after = parseFrontmatter(afterText);
  const strip = (text, end) => text.split(/\r?\n/)
    .filter((line, i) => !(i > 0 && i < end && /^(approval_status|approved_by|approved_at):/.test(line))).join('\n');
  if (before.end < 0 || after.end < 0 || strip(beforeText, before.end) !== strip(afterText, after.end)) {
    ctx.guard(rel, '발행된 plan은 승인 3필드 외에 바꿀 수 없다 — 바뀐 계획은 새 plan 파일로 발행한다');
    return;
  }
  const changed = APPROVAL_KEYS.some((key) => before.data[key] !== after.data[key]);
  if (!changed) return;
  if (before.data.approval_status !== 'pending') {
    ctx.guard(rel, `승인 기록은 pending에서 한 번만 바꾼다(이전 값 ${before.data.approval_status})`);
  }
  const decision = after.data.approval_status;
  if (!DECISIONS.has(decision)) report.error(rel, `approval_status 값('${decision}')은 approved | revision_requested | rejected 중 하나여야 한다`);
  const by = after.data.approved_by;
  const person = personOf(config, by);
  if (!by) report.error(rel, 'approved_by가 없다');
  else if (!person) report.error(rel, `approved_by 값('${by}')이 ${configName(config)} people에 없다`);
  else {
    if (person !== by) report.warn(rel, `approved_by는 사람 ID(${person})로 적는다`);
    const roles = rolesFor(config, info.id, metaReader(cwd, sha, ctx.files()));
    if (!roles.allowedApprovers.has(person)) report.error(rel, `${info.id}의 승인자가 아니다: ${person} (승인자: ${[...roles.allowedApprovers].join(', ')})`);
  }
  if (!after.data.approved_at) report.error(rel, 'approved_at이 없다');
  checkTime(after.data, 'approved_at', rel, report);
}

// 맡기는 담당이 비어 있을 때만이다. 이미 담당이 있으면 그 담당자나 승인자(rev 시점)만 owner를 바꾼다(넘기기·재지정).
function checkOwnerChange(ctx, rel, info, rev, previous, next) {
  if (!previous || previous === UNASSIGNED || previous === next) return;
  const { cwd, config } = ctx;
  const by = personOf(config, ctx.author);
  const roles = rolesFor(config, info.id, metaReader(cwd, rev, listFiles(cwd, rev)));
  if (by && (by === personOf(config, previous) || roles.allowedApprovers.has(by))) return;
  ctx.guard(rel, `다른 사람의 담당을 바꿨다(${previous} → ${next || '없음'}) — 담당자 본인이나 승인자만 바꾼다. 담당자와 정한 인수라면 commit 메시지에 Collabo-Override: <사유>를 넣는다(§13.4)`);
}

// 요청서는 owner 행(맡기·넘기기)과 approver 행(승인 위임, §5)만 언제든 바꿀 수 있다. 다른 내용을 계획 발행 뒤에 바꾸면 경고한다.
function checkRequestEdit(ctx, rel, info) {
  const { cwd, sha, parent, config, report } = ctx;
  const beforeText = gitShow(cwd, parent, rel) || '';
  const afterText = gitShow(cwd, sha, rel) || '';
  const data = frontmatterAt(cwd, sha, rel, report) || {};
  checkPeople(data, ['owner'], rel, config, report, [UNASSIGNED]);
  checkOwnerChange(ctx, rel, info, parent, parseFrontmatter(beforeText).data.owner, data.owner);
  const strip = (text) => {
    const end = parseFrontmatter(text).end;
    return text.split(/\r?\n/).filter((line, i) => !(i > 0 && i < end && /^(owner|approver):/.test(line))).join('\n');
  };
  if (strip(beforeText) !== strip(afterText) && hasPlanAt(cwd, parent, info.id)) {
    report.warn(rel, '계획이 발행된 뒤 요청서를 고쳤다 — 범위 변경은 addendum으로 남긴다(§1-6)');
  }
}

// merge의 각 쪽 변경은 그 쪽 commit에서 검사한다. 여기서는 충돌을 풀며 한쪽이 적은 담당을 버렸거나
// 어느 쪽에도 없던 담당을 새로 적은 것만 본다(담당 변경으로 검사).
function checkMergeOwners(ctx, parents) {
  const { cwd, sha } = ctx;
  const base = (git(['merge-base', '--octopus', ...parents], { cwd, allowFail: true }) || '').trim();
  const ownerAt = (rev, rel) => (rev ? parseFrontmatter(gitShow(cwd, rev, rel) || '').data.owner : undefined);
  const changed = new Set(parents.flatMap((p) => git(['diff-tree', '-r', '-z', '--name-only', '--no-commit-id', p, sha], { cwd }).split('\0').filter(Boolean)));
  for (const rel of changed) {
    const info = classify(rel);
    if (info.kind !== 'task' && info.kind !== 'addendum') continue;
    const after = ownerAt(sha, rel);
    const sides = parents.map((p) => ownerAt(p, rel));
    const original = ownerAt(base, rel);
    const i = sides.findIndex((side) => side && side !== UNASSIGNED && side !== after && (side !== original || !sides.includes(after)));
    if (i >= 0) checkOwnerChange(ctx, rel, info, parents[i], sides[i], after);
  }
}

// kit.json(설계 §4.3). 없으면 null, 읽을 수 없으면 빈 객체.
function kitJsonAt(cwd, rev) {
  const text = gitShow(cwd, rev, KIT_FILE);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

// 새 기록은 전체, 고친 기록은 새로 생긴 줄만 본다. 오류가 아니라 경고다(§6.4).
function checkPcPaths(ctx, rel, kind, beforeText = null) {
  if (!PATH_KINDS.has(kind)) return;
  const old = new Set((beforeText || '').split(/\r?\n/));
  const found = [];
  const each = new RegExp(PC_PATH.source, 'g');
  for (const line of (gitShow(ctx.cwd, ctx.sha, rel) || '').split(/\r?\n/)) {
    if (old.has(line)) continue;
    for (const m of line.matchAll(each)) found.push(line.slice(m.index).split(/[\s`'")\]|<>]/)[0].slice(0, 60));
  }
  if (found.length) {
    ctx.report.warn(rel, `PC 절대 경로 ${found.length}곳(예: ${found[0]}) — 사람마다 다른 위치다. 작업 기본 폴더나 저장소 이름 기준으로 적는다(§6.4)`);
  }
}

function checkPlanHasNoApprovalFile(ctx, rel) {
  const data = parseFrontmatter(gitShow(ctx.cwd, ctx.sha, rel) || '').data;
  if (data.approval_status) ctx.report.error(rel, '별도 승인 파일은 만들지 않는다 — plan의 승인 3필드를 바꾼다(§1-7)');
  else ctx.report.warn(rel, '보조 문서는 result의 artifacts나 업무 원본 저장소에 둔다 — 상태 조회에서 읽지 않는다');
}

export function lintCommit(cwd, sha, config, report) {
  const parents = git(['rev-list', '--parents', '-n', '1', sha], { cwd }).trim().split(/\s+/).slice(1);
  const short = sha.slice(0, 7);
  if (parents.length === 0) {
    report.warn(short, '최초 commit: 개별 변경 검사를 생략한다');
    return;
  }
  const parent = parents[0];
  const message = git(['log', '-1', '--format=%B', sha], { cwd });
  const override = /^Collabo-Override:\s*(.+)$/m.exec(message);
  const author = git(['log', '-1', '--format=%ae', sha], { cwd }).trim();
  let touched = false;
  let files = null;
  const ctx = {
    cwd, sha, parent, config, report, author,
    files: () => (files ||= listFiles(cwd, sha)),
    nextBefore: parseNextId(gitShow(cwd, parent, 'tasks/NEXT_ID')),
    nextAfter: parseNextId(gitShow(cwd, sha, 'tasks/NEXT_ID')),
    guard: (where, text) => (override
      ? report.warn(where, `${text} [Collabo-Override: ${override[1].trim()}]`)
      : report.error(where, `${text} (${short})`)),
  };
  if (parents.length > 1) return checkMergeOwners(ctx, parents);
  // 첫 설정(init) commit: kit 저장소 표시(source: true)가 이 commit에서 빠진다. kit 기록 정리와 번호 되돌리기를 허용한다(설계 §7.1).
  const kitBefore = kitJsonAt(cwd, parent);
  const kitAfter = kitJsonAt(cwd, sha);
  const setup = Boolean(kitBefore && kitBefore.source === true && kitAfter && kitAfter.source !== true);
  if (kitBefore && kitBefore.source !== true && kitAfter && kitAfter.source === true) {
    report.warn(KIT_FILE, 'kit 저장소 표시(source: true)를 켰다 — kit 저장소 자신만 쓰는 값이다. 첫 설정(init)이 이 표시를 보고 기록을 지운다(설계 §4.3)');
  }
  let cleaned = 0;
  const parts = git(['diff-tree', '-r', '-z', '-M', '--no-commit-id', '--name-status', parent, sha], { cwd }).split('\0');
  for (let i = 0; i < parts.length - 1;) {
    const status = parts[i++];
    if (!status) continue;
    const letter = status[0];
    const oldPath = parts[i++];
    const newPath = letter === 'R' || letter === 'C' ? parts[i++] : oldPath;
    const before = classify(oldPath);
    const info = classify(newPath);
    if ([before.kind, info.kind].some((kind) => PROTECTED_KINDS.has(kind) || kind === 'next_id')) touched = true;
    if (letter === 'D' || letter === 'R') {
      if (PROTECTED_KINDS.has(before.kind) && setup && letter === 'D') cleaned++;
      else if (PROTECTED_KINDS.has(before.kind)) ctx.guard(oldPath, letter === 'D' ? '협업 기록은 삭제하지 않는다' : `협업 기록의 이름을 바꾸지 않는다(→ ${newPath})`);
      if (before.kind === 'next_id' && letter === 'D') report.error(oldPath, 'tasks/NEXT_ID를 지우지 않는다');
      if (letter === 'D') continue;
    }
    if (letter === 'A' || letter === 'C' || letter === 'R') {
      if (info.kind.endsWith('_other') && /(^|\/)\.gitkeep$/.test(newPath)) continue; // 빈 폴더 표시
      checkPcPaths(ctx, newPath, info.kind);
      if (info.kind === 'task' || info.kind === 'addendum') checkRequest(ctx, newPath, info);
      else if (['plan', 'result', 'combined', 'sidecar'].includes(info.kind)) checkArtifact(ctx, newPath, info);
      else if (info.kind === 'tasks_other' && newPath !== 'tasks/README.md') report.error(newPath, '요청서 이름 규칙: tasks/task-NNNN-<slug>.md 또는 task-NNNN-addendum-NN-<slug>.md');
      else if (info.kind === 'common_other') checkPlanHasNoApprovalFile(ctx, newPath);
      else if (info.kind === 'threads_other' && newPath !== 'threads/README.md') report.warn(newPath, 'threads에는 task ID 이름의 댓글 기록만 둔다');
      continue;
    }
    if (letter === 'M' || letter === 'T') {
      checkPcPaths(ctx, newPath, info.kind, gitShow(cwd, parent, newPath));
      if (info.kind === 'plan') checkPlanEdit(ctx, newPath, info);
      else if (['result', 'combined', 'sidecar'].includes(info.kind)) ctx.guard(newPath, '발행된 result는 고치지 않는다 — 새 result로 재발행한다');
      else if (info.kind === 'thread') {
        const beforeText = gitShow(cwd, parent, newPath) || '';
        if (!(gitShow(cwd, sha, newPath) || '').startsWith(beforeText)) ctx.guard(newPath, 'threads 기록은 뒤에 추가만 한다');
      } else if (info.kind === 'task' || info.kind === 'addendum') {
        checkRequestEdit(ctx, newPath, info);
      } else if (info.kind === 'next_id' && ctx.nextBefore !== null && (ctx.nextAfter === null || (ctx.nextAfter < ctx.nextBefore && !setup))) {
        report.error(newPath, `NEXT_ID를 줄이지 않는다(${pad(ctx.nextBefore)} → ${ctx.nextAfter === null ? '?' : pad(ctx.nextAfter)})`);
      }
    }
  }
  if (setup) report.warn(KIT_FILE, `첫 설정(init): kit 저장소의 기록 ${cleaned}건을 정리했다(설계 §7.1)`);
  if (touched && !ignoredAuthors(config).has(author.toLowerCase()) && !personOf(config, author)) {
    report.warn(short, `작성자 이메일(${author})이 ${configName(config)} people의 emails에 없다 — 누가 한 일인지 남지 않는다(§13.6)`);
  }
}

export function lintRange(cwd, base, head, config = loadConfig(cwd)) {
  const report = new Report();
  lintTree(cwd, head, config, report);
  const hasBase = base && !ZERO_SHA.test(base) && git(['cat-file', '-e', `${base}^{commit}`], { cwd, allowFail: true }) !== null;
  if (!hasBase) {
    if (base && !ZERO_SHA.test(base)) report.warn(base.slice(0, 7), '기준 commit을 찾을 수 없어 개별 변경 검사를 생략한다');
    return report;
  }
  if (git(['merge-base', '--is-ancestor', base, head], { cwd, allowFail: true }) === null) {
    report.error(base.slice(0, 7), '이력이 덮어써졌다(강제 push) — 지워진 기록이 있는지 확인한다');
  }
  const commits = git(['rev-list', '--reverse', `${base}..${head}`], { cwd }).split(/\s+/).filter(Boolean);
  for (const sha of commits) lintCommit(cwd, sha, config, report);
  return report;
}

export function printReport(report, { annotate = process.env.GITHUB_ACTIONS === 'true' } = {}) {
  for (const { where, message } of report.warnings) console.log(annotate ? `::warning title=collabo::${where}: ${message}` : `경고  ${where}: ${message}`);
  for (const { where, message } of report.errors) console.log(annotate ? `::error title=collabo::${where}: ${message}` : `오류  ${where}: ${message}`);
  console.log(`collabo 검사: 오류 ${report.errors.length}건, 경고 ${report.warnings.length}건`);
}
