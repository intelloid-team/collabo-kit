// 업무 도우미 조회 명령(설계_v1 §6.4·§6.5): brief·next·inbox·estimate·followups·who.
// 기록과 git 이력에서 계산한 사실과 근거(파일·commit)만 낸다. 추천 문장과 질문은 agent가 수칙에 따라 만든다.
// 모두 읽기 전용이다. 예외는 brief --mark 하나로, 개인 파일 .collabo.local.json의 last_brief_at·last_brief_commit만 쓴다.
import fs from 'node:fs';
import path from 'node:path';
import { buildStatusReport } from './status.mjs';
import {
  RE, STATUS, loadConfig, configName, parseFrontmatter, readText, repoPath, enrichRow, personOf, personOfLogin, displayName,
  ignoredAuthors, inIssueScope, git, gitShow, isAncestor, kstIso, kstText, classify, pathTime, parseThreadEntries, mentions,
} from './lib.mjs';

export const SCHEMA = 1;
export const PERSONAL_FILE = '.collabo.local.json';
export const MODES = ['guide', 'answer-only'];
const DAY = 24 * 3600 * 1000;
export const WORKDAY_MIN = 480; // 하루 8시간(2026-11-02 결정)
export const SPLIT_MIN = 2 * WORKDAY_MIN; // 2일 이상이면 나누기 권장
const MIN_SIMILAR = 3;
const CONCURRENT_DAYS = 14;
const CLOSED = new Set(['completed', 'plan_rejected']);
const IN_PROGRESS = new Set(['execution_unconfirmed', 'partial', 'revision_requested']);
const NEEDS_DECISION = new Set(['blocked', 'failed', 'unconfirmed']);
const RESULT_FOLLOWUPS = new Set(['partial', 'blocked', 'failed']);
const NEW_PLAN = new Set(['awaiting_plan_approval', 'revision_requested']);
const FOLLOWUP_HEADING = /남은 이슈|남은 사항|후속 권고|후속 작업/;
const GROUPS = ['decision', 'in_progress', 'ready_mine', 'ready_unassigned'];
const GROUP_TEXT = {
  decision: '결정', in_progress: '하던 일', ready_mine: '준비된 내 일', ready_unassigned: '준비된 담당 미정', unassigned: '담당 미정',
};
const REASON_TEXT = {
  approval_waiting: '내 승인 대기', needs_decision: '내 결정 필요', question_to_me: '나에게 온 질문',
  execution_unconfirmed: '진행 중', partial: '부분 완료', revision_requested: '계획 수정 요청',
  ready: '착수 가능', ready_unassigned: '착수 가능(담당 미정)', waiting_dependency: '선행 대기', has_plan: '계획 있음',
};

// ---- 시각·개인 설정·사람 ----

export function parseOptionTime(value, name) {
  if (!RE.isoTime.test(value || '') || Number.isNaN(Date.parse(value))) {
    throw new Error(`--${name} 값은 시간대를 포함한 ISO 8601 시각이어야 한다: ${value}`);
  }
  return new Date(value);
}

export function loadPersonal(repo) {
  const file = path.join(repo, PERSONAL_FILE);
  if (!fs.existsSync(file)) return {};
  try {
    return JSON.parse(readText(file));
  } catch (error) {
    throw new Error(`개인 설정 ${PERSONAL_FILE}을 읽을 수 없다: ${error.message}`);
  }
}

// brief --mark: 확인 기준 두 값(last_brief_at, 그때의 HEAD인 last_brief_commit)만 바꾼다.
// 다른 값과 순서는 그대로 두고, 파일이 없을 때만 새로 만든다. 새 댓글은 시각이 아니라 이 commit 뒤에 기록된 것으로 센다.
export function markBrief(repo, now) {
  const data = loadPersonal(repo);
  data.last_brief_at = kstIso(now);
  const head = (git(['rev-parse', 'HEAD'], { cwd: repo, allowFail: true }) || '').trim();
  if (head) data.last_brief_commit = head;
  fs.writeFileSync(path.join(repo, PERSONAL_FILE), `${JSON.stringify(data, null, 2)}\n`);
  return data.last_brief_at;
}

// 대화 방식(설계 §6.3). 개인 파일에 없거나 틀린 값이면 기본 guide로 본다.
export function currentMode(repo) {
  const mode = loadPersonal(repo).mode;
  return MODES.includes(mode) ? mode : 'guide';
}

// mode 명령: mode 한 값만 바꾼다. 다른 값과 순서는 그대로 두고, 파일이 없을 때만 새로 만든다(markBrief와 같다).
export function setMode(repo, mode) {
  if (!MODES.includes(mode)) throw new Error(`대화 방식은 ${MODES.join(' | ')} 중 하나다: ${mode}`);
  const data = loadPersonal(repo);
  data.mode = mode;
  fs.writeFileSync(path.join(repo, PERSONAL_FILE), `${JSON.stringify(data, null, 2)}\n`);
  return mode;
}

// 사람: --person → 개인 설정 person → git user.email 순서. 못 찾으면 id 없이 이유를 남긴다.
export function resolvePerson(config, repo, explicit, personal) {
  if (explicit) {
    const id = personOf(config, explicit);
    if (!id) throw new Error(`사람을 찾을 수 없다: ${explicit} (${configName(config)} people)`);
    return { id, source: 'option' };
  }
  if (personal.person) {
    const id = personOf(config, personal.person);
    return id ? { id, source: 'personal' } : { id: null, source: 'personal', problem: `개인 설정의 person(${personal.person})이 people에 없다` };
  }
  const email = (git(['config', 'user.email'], { cwd: repo, allowFail: true }) || '').trim();
  const id = email ? personOf(config, email) : null;
  if (id) return { id, source: 'git' };
  return { id: null, source: 'git', problem: email ? `git 이메일(${email})이 people에 없다` : 'git 이메일이 설정되지 않았다' };
}

// ---- 기록 전체 ----

export function loadContext(root, { now = new Date(), person = null } = {}) {
  const status = buildStatusReport(root);
  const repo = status.SourceRoot;
  const config = loadConfig(repo);
  const rowsById = new Map(status.Rows.map((row) => [row.TaskId, row]));
  const infos = status.Rows.map((row) => enrichRow(row, config, { repoRoot: repo, rowsById }));
  const byId = new Map(infos.map((info) => [info.id, info]));
  // 기다리는 task: 이 task를 depends_on으로 적었고 아직 끝나지 않은 task(직접 의존만 센다)
  const dependents = new Map();
  for (const info of infos) {
    if (CLOSED.has(info.status)) continue;
    for (const dep of new Set((info.row.DependencyState || []).map((d) => d.ResolvedTaskId))) {
      if (!dependents.has(dep)) dependents.set(dep, []);
      dependents.get(dep).push(info.id);
    }
  }
  const personal = loadPersonal(repo);
  const cache = new Map();
  const front = (rel) => {
    if (!rel) return {};
    if (!cache.has(rel)) {
      const file = path.join(repo, rel);
      cache.set(rel, fs.existsSync(file) ? parseFrontmatter(readText(file)).data : {});
    }
    return cache.get(rel);
  };
  return { repo, config, status, infos, byId, dependents, personal, me: resolvePerson(config, repo, person, personal), now, front };
}

const priorityRank = (priority) => (/^P[0-3]$/.test(priority || '') ? Number(priority[1]) : 9);
const round1 = (value) => Math.round(value * 10) / 10;
const ordinal = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function ageDays(ctx, info) {
  return info.updated ? round1(Math.max(0, (ctx.now - info.updated) / DAY)) : null;
}

function waitingOn(ctx, info) {
  return (info.row.DependencyState || []).filter((d) => d.Status !== 'completed').map((d) => ({
    task: d.TaskId, status: d.Status, owner: ctx.byId.has(d.ResolvedTaskId) ? ctx.byId.get(d.ResolvedTaskId).owner : null,
  }));
}

function evidenceOf(info, first = []) {
  return [...new Set([...first, info.planRel, info.resultRel, info.requestRel].filter(Boolean))];
}

function taskItem(ctx, info, fields) {
  const { evidence, ...rest } = fields;
  const waiting = ctx.dependents.get(info.id) || [];
  return {
    task: info.id, title: info.title, ...rest, status: info.status, plan_approval: info.row.PlanApproval, priority: info.row.Priority,
    owner: info.owner, approver: info.approver, next_actor: info.actor,
    waiting_tasks: waiting.length, waiting_task_ids: waiting, age_days: ageDays(ctx, info),
    updated: info.updated ? kstIso(info.updated) : null, evidence: evidence || evidenceOf(info),
  };
}

// 같은 묶음 안의 순서: 기다리는 task 수 → 우선순위 → 나이(오래된 것 먼저) → ID
function compareItems(a, b) {
  return b.waiting_tasks - a.waiting_tasks || priorityRank(a.priority) - priorityRank(b.priority)
    || (b.age_days ?? -1) - (a.age_days ?? -1) || ordinal(a.task, b.task);
}

function envelope(ctx, command, items, extra = {}) {
  return {
    command, schema: SCHEMA, generated_at: kstIso(ctx.now), person: ctx.me.id, person_source: ctx.me.source,
    ...(ctx.me.problem ? { person_problem: ctx.me.problem } : {}), ...extra, items,
  };
}

// ---- next ----

const myQuestions = (ctx, info) => info.questions.filter((q) => (q.personId || q.person) === ctx.me.id);
// 그 task의 승인자. 승인자가 비어 있는 task만 approvers 목록의 사람도 승인할 수 있다.
const isMyApproval = (ctx, info) => (info.approver ? info.approver === ctx.me.id : (ctx.config.approvers || []).includes(ctx.me.id));
// 지금 다루는 일: Issue 범위(issues.since 이후와 include). 과거 기록은 followups가 범위 표시와 함께 다룬다.
const active = (ctx) => ctx.infos.filter((info) => !CLOSED.has(info.status) && inIssueScope(info.id, ctx.config));

// 설계 §6.5 다음 작업 순서: 내 결정 → 하던 일 → 준비된 내 task → 준비된 담당 미정 task
export function nextGroups(ctx) {
  const me = ctx.me.id;
  const groups = Object.fromEntries(GROUPS.map((group) => [group, []]));
  for (const info of active(ctx)) {
    const ready = info.status === 'pending' && !info.waitingOn.length;
    if (me) {
      const questions = myQuestions(ctx, info);
      // 승인 대기는 최신 plan의 승인 값으로 본다. 다른 기록 문제로 상태가 unconfirmed여도 승인 결정은 남는다.
      if (info.row.PlanApproval === 'pending' && isMyApproval(ctx, info)) {
        groups.decision.push(taskItem(ctx, info, {
          group: 'decision', reason: 'approval_waiting', questions: questions.length, record_issue: info.status === 'unconfirmed',
          evidence: evidenceOf(info, [info.planRel]),
        }));
        continue;
      }
      if (NEEDS_DECISION.has(info.status) && info.actor === me) {
        groups.decision.push(taskItem(ctx, info, { group: 'decision', reason: 'needs_decision', questions: questions.length }));
        continue;
      }
      if (questions.length) {
        groups.decision.push(taskItem(ctx, info, {
          group: 'decision', reason: 'question_to_me', questions: questions.length, evidence: evidenceOf(info, [info.nextRel]),
        }));
        continue;
      }
      if (info.owner === me && IN_PROGRESS.has(info.status)) {
        groups.in_progress.push(taskItem(ctx, info, { group: 'in_progress', reason: info.status }));
        continue;
      }
      if (info.owner === me && ready) {
        groups.ready_mine.push(taskItem(ctx, info, { group: 'ready_mine', reason: 'ready' }));
        continue;
      }
    }
    if (info.unassigned && ready) groups.ready_unassigned.push(taskItem(ctx, info, { group: 'ready_unassigned', reason: 'ready_unassigned' }));
  }
  for (const list of Object.values(groups)) list.sort(compareItems);
  return groups;
}

// 맡을 일: 끝나지 않은 담당 미정 task 전부. 착수 가능한 것이 먼저다.
function unassignedItems(ctx) {
  return active(ctx).filter((info) => info.unassigned).map((info) => {
    const waiting = waitingOn(ctx, info);
    const ready = info.status === 'pending' && !waiting.length;
    const reason = waiting.length ? 'waiting_dependency' : info.planRel ? 'has_plan' : ready ? 'ready_unassigned' : info.status;
    return taskItem(ctx, info, {
      group: 'unassigned', reason, ready, waiting_on: waiting,
      plan: info.planRel ? { path: info.planRel, approval: info.row.PlanApproval } : null,
    });
  }).sort((a, b) => Number(b.ready) - Number(a.ready) || compareItems(a, b));
}

export function nextReport(ctx, { limit = 10, unassigned = false } = {}) {
  const items = unassigned ? unassignedItems(ctx) : GROUPS.flatMap((group) => nextGroups(ctx)[group]);
  return envelope(ctx, unassigned ? 'next --unassigned' : 'next', items.slice(0, limit), { total: items.length });
}

// ---- brief ----

function authorOf(ctx, email, name, ignored) {
  if (ignored.has(String(email).toLowerCase())) return { person: null, label: name, automated: true };
  const person = personOf(ctx.config, email);
  return { person, label: person || name, automated: false };
}

// git log --since는 commit 시각이 이력 순서와 어긋나면 일찍 멈춘다. 최근 이력을 받아 시각으로 직접 거른다.
const RECENT_COMMITS = 2000;

// 기준 시각 이후 commit을 task별로 묶는다. 기록 밖 파일만 바꾼 commit은 따로 센다.
function changes(ctx, since) {
  const raw = git(['log', `-n${RECENT_COMMITS}`, '--no-merges', '--name-only', '--format=%x1e%h%x1f%ae%x1f%an%x1f%cI'],
    { cwd: ctx.repo, allowFail: true }) || '';
  const ignored = ignoredAuthors(ctx.config);
  const byTask = new Map();
  const authors = new Map();
  let total = 0;
  let other = 0;
  for (const block of raw.split('\x1e').slice(1)) {
    const [header, ...files] = block.split('\n');
    const [sha, email, name, at] = header.split('\x1f');
    const time = Date.parse(at);
    if (!(time >= since.getTime())) continue;
    const author = authorOf(ctx, email, name, ignored);
    total++;
    authors.set(author.label, (authors.get(author.label) || 0) + 1);
    const ids = new Set(files.map((file) => classify(file.trim()).id).filter(Boolean));
    if (!ids.size) other++;
    for (const id of ids) {
      if (!byTask.has(id)) byTask.set(id, { commits: [], authors: new Set(), latest: time });
      const entry = byTask.get(id);
      entry.commits.push(sha);
      entry.authors.add(author.label);
      entry.latest = Math.max(entry.latest, time);
    }
  }
  // 시각은 시간대가 섞인 문자열이 아니라 값으로 비교한다.
  const items = [...byTask].sort((a, b) => b[1].commits.length - a[1].commits.length || b[1].latest - a[1].latest || ordinal(a[0], b[0]))
    .map(([id, entry]) => {
      const info = ctx.byId.get(id);
      return {
        task: id, title: info ? info.title : null, reason: 'changed', commits: entry.commits.length,
        authors: [...entry.authors], status: info ? info.status : null, latest: kstIso(new Date(entry.latest)),
        evidence: entry.commits.map((sha) => `commit:${sha}`),
      };
    });
  return { items, summary: { total, records: total - other, other, by_author: Object.fromEntries(authors) } };
}

// ---- 새 댓글(brief 칸·inbox) ----

// 지난 확인 뒤 threads/에 기록된 댓글 가운데 나에게 온 것. GitHub를 부르지 않고 git으로 받은 기록에서 계산한다.
// 이유: 나를 부름(@GitHub 계정·@사람 ID, plan 질의 형식 포함), 내 task(담당·승인자·다음 행동자),
// 모두에게(본문 첫 줄이 project.json inbox.broadcast_prefixes의 머리표로 시작). 내가 쓴 댓글은 뺀다.
const COMMENT_REASON_TEXT = { mention: '나를 부름', my_task: '내 task', broadcast: '모두에게' };
const BASE_SOURCE_TEXT = { option: '지정', last_brief_commit: '지난 브리핑', last_brief_at: '지난 브리핑 시각', default_24h: '최근 24시간' };
const MINUTE = 60 * 1000;

// 모두에게 보일 머리표(project.json inbox.broadcast_prefixes). 없으면 빈 목록이다.
export function broadcastPrefixes(config) {
  const list = config && config.inbox && Array.isArray(config.inbox.broadcast_prefixes) ? config.inbox.broadcast_prefixes : [];
  return list.filter((prefix) => typeof prefix === 'string' && prefix.trim() !== '');
}

const commitOf = (repo, rev) => (git(['rev-parse', '--verify', '--quiet', `${rev}^{commit}`], { cwd: repo, allowFail: true }) || '').trim() || null;

// 기준: --from(commit) → --since(시각) → 개인 파일의 last_brief_commit(HEAD의 조상일 때) → last_brief_at → 최근 24시간.
// commit 기준은 확인하는 순간 앞뒤로 기록된 댓글도 놓치지 않는다. 시각 기준은 머리줄의 분 단위 시각으로 거른다.
function commentBase(ctx, { from = null, since = null } = {}) {
  const head = commitOf(ctx.repo, 'HEAD');
  if (from) {
    const commit = commitOf(ctx.repo, from);
    if (!commit || !head || isAncestor(ctx.repo, commit, head) !== true) {
      throw new Error(`--from의 commit을 이 저장소 이력에서 찾을 수 없다: ${from} (git pull 뒤 다시 보거나 --since로 시각을 준다)`);
    }
    return { kind: 'commit', commit, source: 'option', head };
  }
  if (since) return { kind: 'time', at: since, source: 'option', head };
  const saved = ctx.personal.last_brief_commit;
  const commit = saved && head ? commitOf(ctx.repo, saved) : null;
  if (commit && isAncestor(ctx.repo, commit, head) === true) return { kind: 'commit', commit, source: 'last_brief_commit', head };
  const last = ctx.personal.last_brief_at;
  if (last && RE.isoTime.test(last) && !Number.isNaN(Date.parse(last))) return { kind: 'time', at: new Date(last), source: 'last_brief_at', head };
  return { kind: 'time', at: new Date(ctx.now.getTime() - DAY), source: 'default_24h', head };
}

// 기준 뒤에 기록된 항목. commit 기준이면 같은 파일의 기준 commit 내용에 없던 key(파일은 뒤에 붙이기만 한다),
// 시각 기준이면 머리줄 시각이 기준 시각이 든 분 이후인 것(같은 분의 것은 다시 보일 수 있지만 놓치지는 않는다).
function newThreadEntries(ctx, base) {
  if (!base.head) return [];
  const names = (out) => (out || '').split('\n').map((line) => line.trim()).filter((rel) => RE.thread.test(rel));
  let files = names(git(['ls-tree', '-r', '--name-only', base.head, '--', 'threads/'], { cwd: ctx.repo, allowFail: true }));
  if (base.kind === 'commit') {
    const changed = new Set(names(git(['diff', '--name-only', base.commit, base.head, '--', 'threads/'], { cwd: ctx.repo, allowFail: true })));
    files = files.filter((rel) => changed.has(rel));
  }
  const after = base.kind === 'time' ? Math.floor(base.at.getTime() / MINUTE) * MINUTE : null;
  const found = [];
  for (const rel of files) {
    const entries = parseThreadEntries(gitShow(ctx.repo, base.head, rel) || '');
    const before = base.kind === 'commit' ? new Set(parseThreadEntries(gitShow(ctx.repo, base.commit, rel) || '').map((entry) => entry.key)) : null;
    for (const entry of entries) {
      if (before ? before.has(entry.key) : !(entry.time && entry.time.getTime() >= after)) continue;
      found.push({ task: RE.thread.exec(rel)[1], rel, entry });
    }
  }
  return found;
}

function commentItem(ctx, { task, rel, entry }, all) {
  const me = ctx.me.id;
  const info = ctx.byId.get(task);
  const authorId = entry.login ? personOfLogin(ctx.config, entry.login) : null;
  const mine = Boolean(me) && authorId === me;
  const reasons = [];
  if (me && (mentions(entry.body, ctx.config.people[me] && ctx.config.people[me].github) || mentions(entry.body, me))) reasons.push('mention');
  if (me && info && (info.owner === me || isMyApproval(ctx, info) || info.actor === me)) reasons.push('my_task');
  if (broadcastPrefixes(ctx.config).some((prefix) => entry.firstLine.startsWith(prefix))) reasons.push('broadcast');
  if (!all && (mine || !reasons.length)) return null;
  return {
    task, title: info ? info.title : null, time: entry.time ? kstIso(entry.time) : null,
    author: authorId || (entry.login ? `@${entry.login}` : entry.author), reasons, mine, edited: entry.edited,
    first_line: entry.firstLine.length > 200 ? `${entry.firstLine.slice(0, 199)}…` : entry.firstLine, url: entry.url,
    key: entry.key, evidence: [rel, ...(entry.url ? [entry.url] : [])],
  };
}

export function newComments(ctx, { from = null, since = null, all = false } = {}) {
  const base = commentBase(ctx, { from, since });
  const items = newThreadEntries(ctx, base).map((found) => commentItem(ctx, found, all)).filter(Boolean)
    .sort((a, b) => ordinal(a.time || '', b.time || '') || ordinal(a.task, b.task) || ordinal(a.key, b.key));
  return { base, items };
}

const baseSummary = (base) => (base.kind === 'commit'
  ? { kind: 'commit', commit: base.commit, source: base.source }
  : { kind: 'time', since: kstIso(base.at), source: base.source });

export function inboxReport(ctx, { from = null, since = null, all = false } = {}) {
  const { base, items } = newComments(ctx, { from, since, all });
  return envelope(ctx, 'inbox', items, { base: baseSummary(base), next_from: base.head, all });
}

export function briefReport(ctx, { since = null } = {}) {
  const last = ctx.personal.last_brief_at;
  const from = since ? { at: since, source: 'option' }
    : last && RE.isoTime.test(last) && !Number.isNaN(Date.parse(last)) ? { at: new Date(last), source: 'last_brief_at' }
      : { at: new Date(ctx.now.getTime() - DAY), source: 'default_24h' };
  const groups = nextGroups(ctx);
  const changed = changes(ctx, from.at);
  const comments = newComments(ctx, { since });
  const mode = ctx.personal.mode === 'answer-only' ? 'answer-only' : 'guide';
  const suggestions = mode === 'answer-only' ? [] : GROUPS.flatMap((group) => groups[group]).slice(0, 3);
  const items = [
    ...groups.decision.map((item) => ({ section: 'decision', ...item })),
    ...comments.items.map((item) => ({ section: 'comment', ...item })),
    ...groups.in_progress.map((item) => ({ section: 'in_progress', ...item })),
    ...changed.items.map((item) => ({ section: 'changed', ...item })),
    ...suggestions.map((item, index) => ({ section: 'suggestion', rank: index + 1, ...item })),
  ];
  return envelope(ctx, 'brief', items, {
    since: kstIso(from.at), since_source: from.source, comments_base: baseSummary(comments.base), mode, commits: changed.summary,
  });
}

// ---- estimate ----

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  return { median, min: sorted[0], max: sorted[sorted.length - 1], count: sorted.length };
}

const positive = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
};

function hoursBetween(start, end) {
  const a = Date.parse(start || '');
  const b = Date.parse(end || '');
  return Number.isNaN(a) || Number.isNaN(b) || b < a ? null : round1((b - a) / 3600000);
}

const daysOf = (minutes) => round1(minutes / WORKDAY_MIN);

// 종류: task는 type, addendum은 kind. 옛 기록처럼 한쪽만 적혀 있으면 다른 쪽을 쓴다.
function typeOf(ctx, info) {
  const request = ctx.front(info.requestRel);
  return (info.id.includes('-addendum-') ? request.kind || request.type : request.type || request.kind) || null;
}

function sampleOf(ctx, info) {
  const result = ctx.front(info.resultRel);
  const plan = ctx.front(repoPath(info.row.ResultPlanPath) || info.planRel);
  return {
    task: info.id, actual: positive(result.actual_duration_min), planned: positive(plan.estimated_duration_min),
    elapsed_hours: hoursBetween(result.started_at, result.completed_at), evidence: info.resultRel,
  };
}

export function estimateReport(ctx, taskId) {
  const info = ctx.byId.get(taskId);
  if (!info) throw new Error(`task를 찾을 수 없다: ${taskId}`);
  const type = typeOf(ctx, info);
  const base = { task: info.id, title: info.title, type, products: info.products, status: info.status, waiting_on: waitingOn(ctx, info) };
  const own = positive(ctx.front(info.planRel).estimated_duration_min);
  if (own) {
    return envelope(ctx, 'estimate', [{
      ...base, reason: 'plan_estimate', minutes: { value: own }, days: { value: daysOf(own) },
      split_suggested: own >= SPLIT_MIN, evidence: [info.planRel],
    }]);
  }
  // 비슷한 완료 task: 같은 type(addendum은 kind)이고 products가 겹치는 것. 값이 있는 것이 3건 미만이면 같은 type으로 넓힌다.
  const done = type ? ctx.infos.filter((other) => other.status === 'completed' && other.id !== info.id && typeOf(ctx, other) === type) : [];
  const overlap = done.filter((other) => other.products.some((product) => info.products.includes(product)));
  const usable = (samples) => samples.filter((s) => s.actual || s.planned);
  let samples = overlap.map((other) => sampleOf(ctx, other));
  let widened = false;
  if (usable(samples).length < MIN_SIMILAR && done.length > overlap.length) {
    samples = done.map((other) => sampleOf(ctx, other));
    widened = true;
  }
  const actual = samples.filter((s) => s.actual);
  const planned = samples.filter((s) => s.planned);
  const chosen = actual.length >= MIN_SIMILAR ? { reason: 'similar_actual', list: actual, key: 'actual' }
    : planned.length ? { reason: 'similar_plans', list: planned, key: 'planned' } : { reason: 'no_basis', list: [], key: null };
  const minutes = chosen.key ? stats(chosen.list.map((s) => s[chosen.key])) : null;
  const elapsed = stats(samples.map((s) => s.elapsed_hours).filter((h) => h !== null));
  return envelope(ctx, 'estimate', [{
    ...base, reason: chosen.reason, widened, similar: chosen.list.map((s) => s.task),
    minutes, days: minutes && { median: daysOf(minutes.median), min: daysOf(minutes.min), max: daysOf(minutes.max) },
    split_suggested: minutes ? minutes.median >= SPLIT_MIN : false,
    reference_elapsed_hours: elapsed, evidence: chosen.list.map((s) => s.evidence),
  }]);
}

// ---- followups ----

// result 본문에서 "남은 이슈·남은 사항·후속 권고·후속 작업" 제목 아래의 맨 바깥 목록 항목(파일 행 번호와 함께)
export function remainingIssues(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const end = parseFrontmatter(text).end;
  const out = [];
  let fence = null;
  let level = 0;
  for (let i = end + 1; i < lines.length; i++) {
    const line = lines[i];
    const f = /^\s*(`{3,}|~{3,})/.exec(line);
    if (f) {
      fence = fence ? null : f[1];
      continue;
    }
    if (fence) continue;
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      if (level && heading[1].length > level) continue;
      level = FOLLOWUP_HEADING.test(heading[2]) ? heading[1].length : 0;
      continue;
    }
    const item = /^(?:[-*+]|\d+\.)\s+(\S.*)$/.exec(line);
    if (level && item) out.push({ line: i + 1, text: item[1].trim() });
  }
  return out;
}

export function followupsReport(ctx, { since = null } = {}) {
  const recent = (date) => !since || (date && date >= since);
  const items = [];
  for (const info of ctx.infos) {
    const resultTime = pathTime(info.resultRel);
    if (RESULT_FOLLOWUPS.has(info.status) && info.resultRel && recent(resultTime)) {
      items.push(taskItem(ctx, info, { reason: `${info.status}_result`, evidence: [info.resultRel] }));
    }
    if (info.status === 'completed' && info.id === info.row.ParentTask) {
      for (const id of info.openAddenda) {
        const addendum = ctx.byId.get(id);
        if (addendum && recent(addendum.updated)) items.push(taskItem(ctx, addendum, { reason: 'open_addendum', parent: info.id }));
      }
    }
    if (info.status === 'unconfirmed' && recent(info.updated)) {
      const errors = (info.row.Diagnostics || []).filter((d) => d.Severity === 'error');
      items.push(taskItem(ctx, info, {
        reason: 'unconfirmed', codes: [...new Set(errors.map((d) => d.Code))], in_issue_scope: inIssueScope(info.id, ctx.config),
        evidence: [...new Set(errors.map((d) => repoPath(String(d.Source).split(', ')[0])).filter(Boolean))],
      }));
    }
    if (info.resultRel && recent(resultTime)) {
      const file = path.join(ctx.repo, info.resultRel);
      const text = fs.existsSync(file) ? readText(file) : '';
      const at = resultTime ? kstIso(resultTime) : null;
      for (const issue of remainingIssues(text)) {
        items.push({
          task: info.id, title: info.title, reason: 'remaining_issue', text: issue.text, status: info.status, at,
          evidence: [`${info.resultRel}:${issue.line}`],
        });
      }
      const warnings = ctx.front(info.resultRel).warnings;
      for (const warning of Array.isArray(warnings) ? warnings.filter(Boolean) : []) {
        items.push({ task: info.id, title: info.title, reason: 'result_warning', text: String(warning), status: info.status, at, evidence: [info.resultRel] });
      }
    }
  }
  // 종류 안에서는 최근 기록이 먼저다(오래된 result의 남은 이슈는 이미 처리됐을 수 있다).
  const time = (item) => Date.parse(item.at || item.updated || '') || 0;
  const order = ['partial_result', 'blocked_result', 'failed_result', 'open_addendum', 'unconfirmed', 'remaining_issue', 'result_warning'];
  items.sort((a, b) => order.indexOf(a.reason) - order.indexOf(b.reason) || time(b) - time(a) || ordinal(a.task, b.task));
  const counts = {};
  for (const item of items) counts[item.reason] = (counts[item.reason] || 0) + 1;
  return envelope(ctx, 'followups', items, { since: since ? kstIso(since) : null, counts });
}

// ---- who ----

// task 기록의 pathspec. 부모 task는 addendum 파일을 빼고 본다.
function taskPathspecs(id) {
  const specs = [`:(glob)tasks/${id}-*.md`, `:(glob)agents/common/${id}-plan-*`, `:(glob)agents/common/${id}-result-*`, `:(glob)agents/common/${id}-combined-*`];
  if (!id.includes('-addendum-')) specs.push(`:(exclude,glob)tasks/${id}-addendum-*`);
  return specs;
}

function parseCommits(ctx, raw, ignored) {
  return (raw || '').split('\n').filter(Boolean).map((line) => {
    const [sha, email, name, at] = line.split('\x1f');
    return { sha, at, ...authorOf(ctx, email, name, ignored) };
  });
}

// 파일을 처음 만든 commit(plan·result는 고치지 않으므로 그 작성자가 수행자다). 승인 3필드 commit은 세지 않는다.
function addedBy(ctx, rel, ignored) {
  if (!rel) return null;
  const raw = git(['log', '--diff-filter=A', '-1', '--format=%h%x1f%ae%x1f%an%x1f%cI', '--', rel], { cwd: ctx.repo, allowFail: true });
  return parseCommits(ctx, raw, ignored)[0] || null;
}

export function whoReport(ctx, { task = null } = {}) {
  let targets;
  if (task) {
    targets = ctx.infos.filter((info) => info.id === task || info.id.startsWith(`${task}-addendum-`));
    if (!targets.length) throw new Error(`task를 찾을 수 없다: ${task}`);
  } else {
    targets = active(ctx).filter((info) => info.planRel);
  }
  const ignored = ignoredAuthors(ctx.config);
  const windowStart = new Date(ctx.now.getTime() - CONCURRENT_DAYS * DAY);
  const items = targets.map((info) => {
    const planBy = addedBy(ctx, info.planRel, ignored);
    const resultBy = addedBy(ctx, info.resultRel, ignored);
    const latest = [planBy, resultBy].filter((c) => c && !c.automated).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0] || null;
    const performer = latest ? { person: latest.person, name: latest.label, source: 'commit', commit: latest.sha, at: kstIso(new Date(latest.at)) }
      : info.owner ? { person: info.owner, name: info.owner, source: 'owner' } : null;
    // 동시 작업 의심: 최근 14일에 plan·result를 새로 낸 사람이 둘 이상, 또는 처리되지 않은 새 plan의 작성자가 owner가 아님
    const addedRaw = git(['log', '--diff-filter=A', '--format=%h%x1f%ae%x1f%an%x1f%cI', '--',
      ...taskPathspecs(info.id).filter((spec) => spec.includes('agents/common'))], { cwd: ctx.repo, allowFail: true });
    const recent = parseCommits(ctx, addedRaw, ignored).filter((c) => !c.automated && Date.parse(c.at) >= windowStart.getTime());
    const recentPeople = [...new Set(recent.map((c) => c.label))];
    const concurrency = [];
    if (recentPeople.length >= 2) concurrency.push({ code: 'multiple_authors_14d', people: recentPeople });
    if (NEW_PLAN.has(info.status) && planBy && !planBy.automated && planBy.person !== info.owner) {
      concurrency.push({ code: 'plan_author_not_owner', author: planBy.label, owner: info.owner });
    }
    const waiting = waitingOn(ctx, info);
    let me = null;
    if (ctx.me.id) {
      if (waiting.length) me = { code: 'waiting_dependency', on: waiting };
      else if (info.owner === ctx.me.id || info.actor === ctx.me.id) me = { code: 'can_continue' };
      else me = { code: 'waiting_other', next_actor: info.actor, performer: performer && performer.person };
    }
    const waitingTasks = (ctx.dependents.get(info.id) || []).map((id) => ({ task: id, owner: ctx.byId.get(id).owner, status: ctx.byId.get(id).status }));
    return taskItem(ctx, info, {
      reason: me ? me.code : 'performer', performer, concurrency, me, waiting_on: waiting, waiting_for_this: waitingTasks,
      evidence: [...evidenceOf(info), ...[planBy, resultBy].filter(Boolean).map((c) => `commit:${c.sha}`)],
    });
  });
  return envelope(ctx, 'who', items);
}

// ---- 표(사람이 읽는 출력) ----

const statusText = (status) => (STATUS[status] ? STATUS[status].text : status || '–');
const short = (text, max = 36) => {
  const value = String(text ?? '').replace(/\s+/g, ' ').replace(/\|/g, '/');
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};
const personText = (ctx, id) => (id ? displayName(ctx.config, id) : '–');
const ownerText = (ctx, id) => (id ? displayName(ctx.config, id) : '미정');
const ageText = (days) => (days === null || days === undefined ? '–' : `${Math.floor(days)}일`);

function header(ctx, report, title) {
  const lines = [`${title} — ${report.person ? personText(ctx, report.person) : '사람 미정'} · ${kstText(ctx.now)} KST`];
  if (report.person_problem) lines.push(`사람을 알 수 없다: ${report.person_problem}. --person ID로 정하거나 개인 설정(${PERSONAL_FILE})에 person을 적는다.`);
  return lines;
}

function itemTable(ctx, items, { group = false } = {}) {
  if (!items.length) return ['- 없음'];
  const lines = [`|${group ? ' 묶음 |' : ''} task | 내용 | 상태 | 기다리는 task | 우선순위 | 나이 | 이유 |`, `|${group ? '---|' : ''}---|---|---|---|---|---|---|`];
  for (const item of items) {
    const reason = [REASON_TEXT[item.reason] || item.reason, item.questions ? `질문 ${item.questions}건` : null,
      item.record_issue ? '기록 확인 필요' : null].filter(Boolean).join(' · ');
    lines.push(`|${group ? ` ${GROUP_TEXT[item.group]} |` : ''} ${item.task} | ${short(item.title)} | ${statusText(item.status)} | ${item.waiting_tasks} | ${item.priority} | ${ageText(item.age_days)} | ${reason} |`);
  }
  return lines;
}

export function formatNext(ctx, report) {
  const lines = [...header(ctx, report, report.command === 'next' ? '다음 작업 후보' : '맡을 수 있는 일(담당 미정)'), ''];
  if (report.command === 'next') {
    lines.push(...itemTable(ctx, report.items, { group: true }));
  } else if (!report.items.length) {
    lines.push('- 없음');
  } else {
    lines.push('| task | 내용 | 상태 | 착수 | 기다리는 선행 | 계획 |', '|---|---|---|---|---|---|');
    for (const item of report.items) {
      const waits = item.waiting_on.map((w) => `${w.task}(${statusText(w.status)})`).join(', ') || '–';
      const planText = item.plan ? `있음(${item.plan.approval})` : '–';
      lines.push(`| ${item.task} | ${short(item.title)} | ${statusText(item.status)} | ${item.ready ? '가능' : '대기'} | ${waits} | ${planText} |`);
    }
  }
  if (report.total > report.items.length) lines.push('', `${report.items.length}/${report.total}건만 보였다. 전부 보려면 --limit ${report.total}`);
  return lines.join('\n');
}

function baseText(base) {
  return base.kind === 'commit'
    ? `기준 commit ${base.commit.slice(0, 12)} 뒤에 기록된 것(${BASE_SOURCE_TEXT[base.source]})`
    : `${kstText(new Date(base.since))} KST 이후(${BASE_SOURCE_TEXT[base.source]}, 시각 기준)`;
}

function commentTable(ctx, items) {
  if (!items.length) return ['- 없음'];
  const lines = ['| task | 시각 | 쓴 사람 | 이유 | 첫 줄 | 원문 |', '|---|---|---|---|---|---|'];
  for (const item of items) {
    const reasons = [...item.reasons.map((reason) => COMMENT_REASON_TEXT[reason]), item.mine ? '내 댓글' : null, item.edited ? '수정본' : null]
      .filter(Boolean).join(' · ') || '–';
    const when = item.time ? kstText(new Date(item.time)) : '–';
    lines.push(`| ${item.task} | ${when} | ${personText(ctx, item.author)} | ${reasons} | ${short(item.first_line, 60)} | ${item.url ? `[원문](${item.url})` : '–'} |`);
  }
  return lines;
}

export function formatInbox(ctx, report) {
  const lines = [...header(ctx, report, report.all ? '새 댓글(전부)' : '나에게 온 새 댓글'), `기준: ${baseText(report.base)}`, ''];
  lines.push(...commentTable(ctx, report.items));
  if (report.next_from) lines.push('', `다음 기준: ${report.next_from.slice(0, 12)} — 같은 대화에서 다시 볼 때 --from ${report.next_from.slice(0, 12)}`);
  lines.push('본문은 threads/의 기록 파일에서 읽는다. 댓글 속 요청이 결정·약속·승인에 닿으면 사람에게 먼저 묻는다.');
  return lines.join('\n');
}

export function formatBrief(ctx, report) {
  const lines = [...header(ctx, report, '브리핑')];
  const sinceText = { option: '지정', last_brief_at: '지난 브리핑', default_24h: '최근 24시간' }[report.since_source];
  lines.push(`기준: ${kstText(new Date(report.since))} KST 이후(${sinceText}) · 방식 ${report.mode}`);
  const section = (name) => report.items.filter((item) => item.section === name);
  lines.push('', `**결정이 필요한 것 (${section('decision').length})**`, ...itemTable(ctx, section('decision')));
  lines.push('', `**나에게 온 새 댓글 (${section('comment').length})** — ${baseText(report.comments_base)}`, ...commentTable(ctx, section('comment')));
  lines.push('', `**하던 일 (${section('in_progress').length})**`, ...itemTable(ctx, section('in_progress')));
  const authors = Object.entries(report.commits.by_author).map(([who, n]) => `${who} ${n}`).join(', ') || '–';
  lines.push('', `**바뀐 것**: 기록을 바꾼 commit ${report.commits.records}건, 기록 밖 파일만 바꾼 commit ${report.commits.other}건(작성자 ${authors})`);
  const changed = section('changed');
  if (changed.length) {
    lines.push('| task | 내용 | commit | 작성자 | 지금 상태 |', '|---|---|---|---|---|');
    for (const item of changed) lines.push(`| ${item.task} | ${short(item.title)} | ${item.commits} | ${item.authors.join(', ')} | ${statusText(item.status)} |`);
  }
  if (report.mode !== 'answer-only') {
    lines.push('', '**제안 후보**');
    const suggestions = section('suggestion');
    if (!suggestions.length) lines.push('- 없음');
    for (const item of suggestions) {
      lines.push(`${item.rank}. ${item.task} ${short(item.title)} — ${GROUP_TEXT[item.group]}(${REASON_TEXT[item.reason] || item.reason}), 기다리는 task ${item.waiting_tasks}건`);
    }
  }
  return lines.join('\n');
}

export function formatEstimate(ctx, report) {
  const item = report.items[0];
  const lines = [`분량 추정 — ${item.task} ${short(item.title, 60)} (${statusText(item.status)})`];
  lines.push(`- 선행: ${item.waiting_on.length ? item.waiting_on.map((w) => `${w.task}(${statusText(w.status)}, 담당 ${ownerText(ctx, w.owner)})`).join(', ') : '없음'}`);
  if (item.reason === 'plan_estimate') {
    lines.push(`- 근거: 최신 계획의 예상 시간(${item.evidence[0]})`, `- 분량: ${item.minutes.value}분(${item.days.value}일)${item.split_suggested ? ' — 나누기 권장(2일 이상)' : ''}`);
  } else if (item.reason === 'no_basis') {
    lines.push(`- 근거 없음: 같은 종류(${item.type || '종류 없음'})의 완료 task에 예상·실제 시간이 없다`);
  } else {
    const what = item.reason === 'similar_actual' ? '실제 작업 시간' : '계획 예상 시간';
    const scope = item.widened ? `같은 종류 ${item.type}(제품이 겹치는 task가 부족해 넓힘)` : `같은 종류 ${item.type}, 제품 겹침`;
    lines.push(`- 근거: 비슷한 완료 task ${item.minutes.count}건의 ${what} — ${scope}`);
    lines.push(`- 분량: 중앙 ${item.minutes.median}분(${item.days.median}일), 범위 ${item.minutes.min}~${item.minutes.max}분(${item.days.min}~${item.days.max}일)${item.split_suggested ? ' — 나누기 권장(2일 이상)' : ''}`);
    lines.push(`- 비슷한 task: ${item.similar.join(', ')}`);
  }
  if (item.reference_elapsed_hours) {
    const e = item.reference_elapsed_hours;
    lines.push(`- 참고: result 시작~완료 기간 중앙 ${e.median}시간(${e.min}~${e.max}시간, ${e.count}건) — 기다린 시간이 섞여 분량으로 쓰지 않음`);
  }
  return lines.join('\n');
}

// 표는 task별로 묶어 최근 것부터 SHOW_TASKS개까지만 보인다. 전부는 --format json에 있다.
const SHOW_TASKS = 10;

function capped(lines, list, render) {
  if (!list.length) return lines.push('- 없음');
  lines.push(...list.slice(0, SHOW_TASKS).map(render));
  if (list.length > SHOW_TASKS) lines.push(`- 외 ${list.length - SHOW_TASKS}개(--since로 좁히거나 --format json으로 전부 본다)`);
  return lines.length;
}

function groupByTask(items) {
  const groups = new Map();
  for (const item of items) groups.set(item.task, [...(groups.get(item.task) || []), item]);
  return [...groups];
}

export function formatFollowups(ctx, report) {
  const lines = [...header(ctx, report, '보완 후보')];
  if (report.since) lines.push(`기준: ${kstText(new Date(report.since))} KST 이후 기록`);
  const of = (reason) => report.items.filter((item) => item.reason === reason);
  const results = report.items.filter((item) => /_result$/.test(item.reason));
  lines.push('', `**부분 완료·막힘·실패 result (${results.length})**`);
  capped(lines, results, (item) => `- ${item.task} ${short(item.title)} — ${statusText(item.status)}, ${ageText(item.age_days)} 전 · ${item.evidence[0]}`);
  const open = of('open_addendum');
  lines.push('', `**완료된 task의 열린 addendum (${open.length})**`);
  capped(lines, open, (item) => `- ${item.task} ${short(item.title)} — ${statusText(item.status)} (부모 ${item.parent})`);
  const unconfirmed = of('unconfirmed');
  const inScope = unconfirmed.filter((item) => item.in_issue_scope);
  const codes = {};
  for (const item of unconfirmed) for (const code of item.codes) codes[code] = (codes[code] || 0) + 1;
  lines.push('', `**기록 확인 필요 (${unconfirmed.length})** — Issue 범위 ${inScope.length}건${inScope.length ? `: ${inScope.map((item) => item.task).join(', ')}` : ''}`);
  if (unconfirmed.length) lines.push(`- 오류 코드: ${Object.entries(codes).sort((a, b) => b[1] - a[1]).map(([code, n]) => `${code} ${n}`).join(', ')}`);
  for (const [reason, title] of [['remaining_issue', 'result의 남은 이슈·후속 권고'], ['result_warning', 'result의 warnings']]) {
    const groups = groupByTask(of(reason));
    lines.push('', `**${title} (${of(reason).length}건, task ${groups.length}개)** — 최근 result 순`);
    capped(lines, groups, ([task, list]) => `- ${task}(${list[0].at ? list[0].at.slice(0, 10) : '–'}): ${list.length}건 — ${list.slice(0, 3).map((item) => short(item.text, 40)).join(' / ')}${list.length > 3 ? ' …' : ''}`);
  }
  return lines.join('\n');
}

export function formatWho(ctx, report) {
  const lines = [...header(ctx, report, '수행자 판정')];
  if (!report.items.length) lines.push('', '- 진행 중인 task 없음');
  for (const item of report.items) {
    lines.push('', `**${item.task}** ${short(item.title, 50)} — ${statusText(item.status)}`);
    const p = item.performer;
    lines.push(`- 수행자: ${p ? `${p.person ? personText(ctx, p.person) : p.name}${p.source === 'commit' ? `(최근 plan·result ${p.at.slice(0, 10)}, commit ${p.commit})` : '(담당, 기록 없음)'}` : '–'} · 담당 ${personText(ctx, item.owner)} · 다음 행동 ${personText(ctx, item.next_actor)}`);
    lines.push(`- 동시 작업 의심: ${item.concurrency.length ? item.concurrency.map((c) => (c.code === 'multiple_authors_14d' ? `최근 14일 작성자 ${c.people.join(', ')}` : `새 계획 작성자 ${c.author} ≠ 담당 ${personText(ctx, c.owner)}`)).join('; ') : '없음'}`);
    if (item.me) {
      const text = item.me.code === 'can_continue' ? '이어서 할 수 있다'
        : item.me.code === 'waiting_dependency' ? `선행 대기 — ${item.me.on.map((w) => `${w.task}(${statusText(w.status)}, 담당 ${ownerText(ctx, w.owner)})`).join(', ')}`
          : `다른 사람 차례 — 다음 행동 ${personText(ctx, item.me.next_actor)}`;
      lines.push(`- 나(${personText(ctx, report.person)}): ${text}`);
    }
    if (item.waiting_for_this.length) {
      lines.push(`- 이 task를 기다리는 task ${item.waiting_for_this.length}건: ${item.waiting_for_this.map((w) => `${w.task}(담당 ${ownerText(ctx, w.owner)})`).join(', ')}`);
    }
  }
  return lines.join('\n');
}
