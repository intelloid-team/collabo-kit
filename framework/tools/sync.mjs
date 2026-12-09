// 상태 조회 결과 → GitHub Issue 동기화 (AGENT_PROTOCOL_v2 §13.5).
// 파일이 원본이고 Issue는 다시 만들 수 있는 사본이다. 본문·라벨·담당·열림 상태는 매번 파일 기준으로 덮어쓴다.
//   node framework/tools/collabo.mjs sync [--only task-0001] [--dry-run --out <dir>]
import fs from 'node:fs';
import path from 'node:path';
import {
  REPO_ROOT, STATUS, enrichRow, inIssueScope, githubOf, displayName, personOf,
  shortHash, kstText, git, isAncestor, lastAuthor, ignoredAuthors,
} from './lib.mjs';

export const MANAGED = 'collabo';
export const UNASSIGNED_LABEL = '담당:미정';
const DUPLICATE_LABEL = '중복';
const MANAGED_PREFIXES = ['상태:', '우선순위:', '제품:', '담당:'];
const PRIORITY_COLOR = { P0: 'b60205', P1: 'd93f0b', P2: 'fbca04', P3: 'c2e0c6', unknown: 'ededed' };
const MARKER = /<!-- collabo:task=(task-\d{4}(?:-addendum-\d{2})?) sha=([0-9a-f]*) events=([a-z0-9:,]*) -->/;
const EVENT = /<!-- collabo:event=([a-z]+:[0-9a-f]{12}) -->/g;

export function parseMarker(body) {
  const m = MARKER.exec(body || '');
  return m ? { task: m[1], sha: m[2], events: m[3] ? m[3].split(',') : [] } : null;
}

export function issueTitle(info) {
  return `[${info.id}] ${info.title}`;
}

export function desiredLabels(info) {
  const open = desiredState(info).state === 'open';
  return [MANAGED, `상태:${info.statusInfo.label}`, `우선순위:${info.row.Priority || 'unknown'}`,
    ...info.products.map((product) => `제품:${product}`), ...(open && info.unassigned ? [UNASSIGNED_LABEL] : [])];
}

export function labelColor(name) {
  if (name === MANAGED) return '5319e7';
  if (name === '미반영') return 'e11d21';
  if (name === UNASSIGNED_LABEL) return 'd4c5f9';
  if (name === DUPLICATE_LABEL) return 'cfd3d7';
  if (name.startsWith('상태:')) return (Object.values(STATUS).find((s) => `상태:${s.label}` === name) || {}).color || 'ededed';
  if (name.startsWith('우선순위:')) return PRIORITY_COLOR[name.slice('우선순위:'.length)] || 'ededed';
  return 'c5def5';
}

const labelNames = (labels) => (labels || []).map((label) => label.name || label);
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

export function mergeLabels(existing, desired) {
  const kept = labelNames(existing).filter((name) => name !== MANAGED && !MANAGED_PREFIXES.some((p) => name.startsWith(p)));
  return [...new Set([...desired, ...kept])];
}

export function desiredState(info) {
  if (info.status === 'plan_rejected') return { state: 'closed', state_reason: 'not_planned' };
  if (info.status === 'completed' && !info.openAddenda.length) return { state: 'closed', state_reason: 'completed' };
  return { state: 'open' };
}

function link(ctx, rel) {
  return rel ? `[${path.posix.basename(rel)}](${ctx.repoUrl}/blob/${ctx.branch}/${encodeURI(rel)})` : '–';
}

function who(ctx, personId, mention = false) {
  if (!personId) return '–';
  const login = githubOf(ctx.config, personId);
  return mention && login ? `@${login}` : displayName(ctx.config, personId);
}

function planId(rel) {
  const m = /(\d{8}T\d{6}Z)\.md$/.exec(rel || '');
  return m ? `plan-${m[1]}` : null;
}

export function eventsFor(info, ctx) {
  const events = [];
  const stateKey = `state:${shortHash([info.status, info.row.PlanApproval, info.nextRel, info.planRel, info.actor].join('|'))}`;
  const lines = [`**${info.statusInfo.text}**${info.actor ? ` · 다음: ${who(ctx, info.actor, true)} — ${info.action}` : info.action ? ` · ${info.action}` : ''}`];
  if (info.status === 'awaiting_plan_approval' && info.planRel) {
    lines.push(`- 계획: ${link(ctx, info.planRel)}`,
      `- 승인: 댓글 첫 줄에 \`/approve ${planId(info.planRel)}\` (수정 요청 \`/revise ${planId(info.planRel)} 사유\` · 반려 \`/reject ${planId(info.planRel)} 사유\`)`);
  } else if (info.nextRel) {
    lines.push(`- 최신 기록: ${link(ctx, info.nextRel)}`);
  }
  events.push({ key: stateKey, body: `<!-- collabo:event=${stateKey} -->\n${lines.join('\n')}` });
  for (const q of info.questions) {
    const key = `q:${shortHash(`${info.nextRel}|${q.num}`)}`;
    const target = q.personId ? who(ctx, q.personId, true) : `@${q.person}`;
    events.push({
      key,
      body: `<!-- collabo:event=${key} -->\n**질문 Q-${q.num}** → ${target}: ${q.text}\n- 출처: ${link(ctx, info.nextRel)}\n- 답은 이 Issue에 \`A-${q.num}: …\` 형식의 댓글로 남기면 기록에 반영됩니다.`,
    });
  }
  return events;
}

// author: 최신 기록 파일을 commit 한 사람({ name, email }). 수행자를 보여 주는 근거다(§13.6).
export function renderBody(info, ctx, { events = [], sha = '', author = null } = {}) {
  const deps = (info.row.DependencyState || [])
    .map((d) => `${d.TaskId} (${(STATUS[d.Status] || { label: d.Status }).label})`).join(', ') || '–';
  const authorId = author && personOf(ctx.config, author.email);
  const by = author ? ` · ${authorId ? displayName(ctx.config, authorId) : author.name}` : '';
  const owner = info.unassigned ? '미정 — 댓글 `/claim`으로 맡기' : who(ctx, info.owner);
  const out = [
    `<!-- collabo:task=${info.id} sha=${sha} events=${events.join(',')} -->`,
    `> 자동 생성 — \`collabo\` 파일 기준 사본입니다. 본문을 고쳐도 다음 동기화 때 덮어씁니다. 의견·질문·승인은 댓글로 남기세요(댓글은 \`threads/${info.id}.md\`에 자동 기록).`,
    '',
    '| 항목 | 내용 |',
    '|---|---|',
    `| 상태 | **${info.statusInfo.text}** (\`${info.status}\`) |`,
    `| 다음 행동 | ${info.actor ? `${who(ctx, info.actor)} — ${info.action}` : info.action || '–'} |`,
    `| 담당 · 승인 | ${owner} · ${who(ctx, info.approver)} |`,
    `| 우선순위 · 제품 | ${info.row.Priority || '–'} · ${info.products.join(', ') || '–'} |`,
    `| 수행 agent | ${info.row.AssignedTo || '–'} |`,
    `| 선행 작업 | ${deps} |`,
    `| 열린 addendum | ${info.openAddenda.join(', ') || '–'} |`,
    `| 최근 기록 | ${kstText(info.updated)} KST${by} |`,
    '',
    '**문서**',
    `- 요청서: ${link(ctx, info.requestRel)}`,
    `- 최신 계획: ${info.planRel ? `${link(ctx, info.planRel)} — 승인 \`${info.row.PlanApproval}\`` : '–'}`,
    `- 최신 결과: ${info.resultRel ? `${link(ctx, info.resultRel)} — \`${info.row.ReportedStatus}\`` : '–'}`,
  ];
  if (info.status === 'awaiting_plan_approval' && info.planRel) {
    const id = planId(info.planRel);
    out.push('', '**승인 방법** — 승인자가 댓글 첫 줄에 적습니다.', `\`/approve ${id}\` · \`/revise ${id} <사유>\` · \`/reject ${id} <사유>\``);
  }
  if (info.questions.length) {
    out.push('', '**열린 질문**', ...info.questions.map((q) => `- Q-${q.num} → ${q.personId ? who(ctx, q.personId) : q.person}: ${q.text}`));
  }
  const diagnostics = (info.row.Diagnostics || []).filter((d) => d.Code !== 'dependency_not_complete');
  if (diagnostics.length) {
    out.push('', `<details><summary>기록 점검 ${diagnostics.length}건 (오류 ${diagnostics.filter((d) => d.Severity === 'error').length})</summary>`, '',
      ...diagnostics.map((d) => `- \`${d.Code}\` ${String(d.Source || '').replace(/^[^/]+\//, '')}: ${d.Message}`), '', '</details>');
  }
  out.push('', `<sub>기준 commit ${sha ? sha.slice(0, 7) : '–'} · 상태 조회 collabo status</sub>`);
  return out.join('\n');
}

export function desiredAssignees(info, config) {
  const login = githubOf(config, info.actor);
  return login ? [login] : [];
}

function taskSha(repoRoot, info) {
  const id = info.id;
  const specs = [`:(glob)tasks/${id}-*.md`, `:(glob)agents/common/${id}-plan-*`, `:(glob)agents/common/${id}-result-*`,
    `:(glob)agents/common/${id}-combined-*`, `threads/${id}.md`];
  return (git(['log', '-1', '--format=%H', '--', ...specs], { cwd: repoRoot, allowFail: true }) || '').trim();
}

async function ensureLabels(client, names, log) {
  const existing = new Set(labelNames(await client.listLabels()));
  for (const name of new Set(names)) {
    if (existing.has(name)) continue;
    await client.createLabel({ name, color: labelColor(name), description: 'collabo 자동 관리' });
    log(`라벨 생성: ${name}`);
  }
}

async function withAssigneeFallback(call, fields, log) {
  try {
    return await call(fields);
  } catch (error) {
    if (!fields.assignees || !/→ 422/.test(error.message)) throw error;
    log(`담당 지정 실패(저장소 권한 확인 필요): ${fields.assignees.join(', ')}`);
    const { assignees, ...rest } = fields;
    return call(rest);
  }
}

export async function runSync({ status, config, client, repoRoot = REPO_ROOT, only = null, log = console.log,
  shaOf = (info) => taskSha(repoRoot, info), ancestor = (a, b) => isAncestor(repoRoot, a, b),
  authorOf = (rel) => (rel ? lastAuthor(repoRoot, rel, ignoredAuthors(config)) : null) }) {
  const rowsById = new Map(status.Rows.map((row) => [row.TaskId, row]));
  const infos = status.Rows.filter((row) => inIssueScope(row.TaskId, config) && (!only || row.TaskId === only))
    .map((row) => enrichRow(row, config, { repoRoot, rowsById }));
  const ctx = { config, repoUrl: client.repoUrl(), branch: (config.repository && config.repository.branch) || 'main' };
  const byTask = new Map();
  const duplicates = [];
  for (const issue of (await client.listIssues(MANAGED)).sort((a, b) => a.number - b.number)) {
    const marker = parseMarker(issue.body);
    if (!marker) continue;
    if (byTask.has(marker.task)) duplicates.push({ issue, marker });
    else byTask.set(marker.task, { issue, marker });
  }
  await ensureLabels(client, [...infos.flatMap(desiredLabels), ...(duplicates.length ? [DUPLICATE_LABEL] : [])], log);
  const summary = { created: 0, updated: 0, unchanged: 0, comments: 0, skipped: 0, duplicates: 0 };
  // 동기화가 동시에 돌면 같은 task의 Issue가 둘 생길 수 있다. 뒤 번호를 닫고 앞 번호로 모은다.
  for (const { issue, marker } of duplicates) {
    const keep = byTask.get(marker.task).issue.number;
    await client.createComment(issue.number, `<!-- collabo:dup -->\n같은 task의 Issue가 둘 생겨 이쪽을 닫습니다. #${keep}에서 이어 갑니다.`);
    await client.updateIssue(issue.number, {
      state: 'closed', state_reason: 'not_planned',
      labels: [...labelNames(issue.labels).filter((n) => n !== MANAGED && !MANAGED_PREFIXES.some((p) => n.startsWith(p))), DUPLICATE_LABEL],
    });
    log(`중복 Issue 닫음: ${marker.task} #${issue.number} → #${keep}`);
    summary.duplicates++;
  }
  for (const info of infos) {
    const found = byTask.get(info.id);
    const sha = shaOf(info);
    if (found && found.marker.sha && sha && found.marker.sha !== sha && ancestor(sha, found.marker.sha) === true) {
      log(`건너뜀 ${info.id}: 더 새 commit(${found.marker.sha.slice(0, 7)}) 기준으로 이미 갱신됨`);
      summary.skipped++;
      continue;
    }
    const events = eventsFor(info, ctx);
    const author = authorOf(info.nextRel);
    const title = issueTitle(info);
    const labels = mergeLabels(found ? found.issue.labels : [], desiredLabels(info));
    const assignees = desiredAssignees(info, config);
    let issue = found && found.issue;
    let pending = events.filter((event) => !(found && found.marker.events.includes(event.key)));
    if (!issue) {
      issue = await withAssigneeFallback((f) => client.createIssue(f),
        { title, body: renderBody(info, ctx, { sha, author }), labels, ...(assignees.length ? { assignees } : {}) }, log);
      log(`생성 #${issue.number} ${info.id}`);
      summary.created++;
    } else if (pending.length) {
      const seen = new Set((await client.listComments(issue.number)).flatMap((c) => [...(c.body || '').matchAll(EVENT)].map((m) => m[1])));
      pending = pending.filter((event) => !seen.has(event.key));
    }
    for (const event of pending) {
      await client.createComment(issue.number, event.body);
      summary.comments++;
    }
    const body = renderBody(info, ctx, { events: events.map((e) => e.key), sha, author });
    const state = desiredState(info);
    const patch = {};
    if (issue.title !== title) patch.title = title;
    if ((issue.body || '') !== body) patch.body = body;
    if (!sameSet(labelNames(issue.labels), labels)) patch.labels = labels;
    if (state.state === 'open' && !sameSet((issue.assignees || []).map((a) => a.login), assignees)) patch.assignees = assignees;
    if (issue.state !== state.state) Object.assign(patch, state);
    if (Object.keys(patch).length) {
      await withAssigneeFallback((f) => client.updateIssue(issue.number, f), patch, log);
      if (found) summary.updated++;
    } else {
      summary.unchanged++;
    }
  }
  return summary;
}

export function summaryText(summary) {
  return `동기화: 생성 ${summary.created}, 갱신 ${summary.updated}, 변경 없음 ${summary.unchanged}, 알림 댓글 ${summary.comments}, 건너뜀 ${summary.skipped}, 중복 닫음 ${summary.duplicates}`;
}

// 미리보기(--dry-run --out): 메모리 Issue마다 제목·상태·라벨·담당·본문·알림 댓글을 파일 하나로 쓴다.
export function writePreview(client, out) {
  fs.mkdirSync(out, { recursive: true });
  for (const issue of client.issues) {
    const comments = (client.comments[issue.number] || []).map((c) => c.body).join('\n\n---\n\n');
    fs.writeFileSync(path.join(out, `${parseMarker(issue.body).task}.md`),
      `# ${issue.title}\n\n상태: ${issue.state}${issue.state_reason ? ` (${issue.state_reason})` : ''} · 라벨: ${labelNames(issue.labels).join(', ')} · 담당: ${(issue.assignees || []).map((a) => a.login).join(', ') || '–'}\n\n${issue.body}\n\n## 알림 댓글\n\n${comments || '–'}\n`);
  }
}
