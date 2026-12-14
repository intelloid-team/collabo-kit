// Issue 댓글 → threads/<task>.md 기록과 명령 처리 (AGENT_PROTOCOL_v2 §13.5).
//   node framework/tools/collabo.mjs comments --event "$GITHUB_EVENT_PATH"   issue_comment 이벤트 1건
//   node framework/tools/collabo.mjs comments --reconcile                    빠진 댓글 다시 기록, '미반영' 라벨 해제
// 명령은 댓글 첫 줄: /approve·/revise·/reject plan-<ts> [사유] (승인자), /claim (담당 미정 task 맡기, 등록된 사람 누구나).
// people에 없는 계정의 댓글은 기록도 명령 처리도 답 댓글도 하지 않고 실행 로그에만 남긴다(공개 저장소에서 아무나 commit을 만들지 못하게, v1.2.0).
// 댓글 작성자는 people의 github 값으로만 찾는다(personOfLogin). 사람 ID와 같은 이름의 다른 계정은 people 밖이다.
// 쓰기는 매번 origin 최신 상태 위에 다시 적용한 뒤 push 하므로 동시에 실행돼도 기록이 섞이지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import {
  REPO_ROOT, RE, BOT_EMAIL, classify, parseFrontmatter, readText, configName, rewriteApproval, setFrontmatterValue,
  personOfLogin, displayName, rolesFor, findRequestPath, tsToDate, kstIso, kstText, git,
} from './lib.mjs';
import { parseMarker, MANAGED } from './sync.mjs';
import { Report, lintCommit } from './lint.mjs';

export const FAILED_LABEL = '미반영';
const COMMAND = /^\/(approve|revise|reject)\s+(plan-\d{8}T\d{6}Z)\b[ \t]*(.*)$/;
const DECISION = { approve: 'approved', revise: 'revision_requested', reject: 'rejected' };
const DECISION_TEXT = { approved: '승인', revision_requested: '수정 요청', rejected: '반려' };
const BOT = { name: 'github-actions[bot]', email: BOT_EMAIL };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function parseCommand(body) {
  const first = (body || '').replace(/^\uFEFF/, '').split(/\r?\n/)[0].trim();
  if (/^\/claim(?:\s|$)/.test(first)) return { verb: 'claim' };
  const m = COMMAND.exec(first);
  return m ? { verb: m[1], planId: m[2], reason: m[3].trim() } : null;
}

const isHuman = (comment) => comment.user && comment.user.type !== 'Bot' && !/<!-- collabo:/.test(comment.body || '');

export function threadHeader(taskId) {
  return `# ${taskId} 댓글 기록\n\nGitHub Issue 댓글을 자동으로 옮긴 기록입니다(AGENT_PROTOCOL_v2 §13.5). 뒤에 추가만 하며 고치지 않습니다.\n`;
}

export function entryKey(comment, edited = false) {
  return edited ? `${comment.id}@${comment.updated_at}` : String(comment.id);
}

export function renderEntry(comment, config, { edited = false, late = false } = {}) {
  const person = personOfLogin(config, comment.user.login);
  const author = person ? `${displayName(config, person)} (@${comment.user.login})` : `@${comment.user.login}`;
  const when = kstText(new Date(edited ? comment.updated_at : comment.created_at));
  const text = (comment.body || '').replace(/\r\n/g, '\n').replace(/<!-- collabo:/g, '<!-- collabo\\:').trimEnd();
  const tags = [edited && '수정본', late && '재처리 시점 내용'].filter(Boolean).map((t) => ` · ${t}`).join('');
  return `\n<!-- collabo:comment=${entryKey(comment, edited)} -->\n### ${when} KST · ${author}${tags} · [원문](${comment.html_url})\n\n${text}\n`;
}

export function appendEntries(repoRoot, taskId, entries) {
  const file = path.join(repoRoot, 'threads', `${taskId}.md`);
  let current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : threadHeader(taskId);
  let added = 0;
  for (const entry of entries) {
    if (current.includes(`<!-- collabo:comment=${entry.key} -->`)) continue;
    current += entry.text;
    added++;
  }
  if (added) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, current);
  }
  return added;
}

function requestMeta(repoRoot, id) {
  const files = fs.readdirSync(path.join(repoRoot, 'tasks')).map((name) => `tasks/${name}`);
  const rel = findRequestPath(files, id);
  return rel ? parseFrontmatter(readText(path.join(repoRoot, rel))).data : null;
}

export function findPlans(repoRoot, taskId) {
  return fs.readdirSync(path.join(repoRoot, 'agents', 'common'))
    .map((name) => ({ rel: `agents/common/${name}`, info: classify(`agents/common/${name}`) }))
    .filter((p) => p.info.kind === 'plan' && p.info.id === taskId)
    .map((p) => {
      const text = fs.readFileSync(path.join(repoRoot, p.rel), 'utf8');
      const data = parseFrontmatter(text).data;
      const time = Date.parse(data.created_at) || tsToDate(p.info.ts).getTime();
      return { ...p, text, data, id: data.plan_id || `plan-${p.info.ts}`, time };
    })
    .sort((a, b) => a.time - b.time || a.info.ts.localeCompare(b.info.ts));
}

// 승인 명령 판정. 파일은 바꾸지 않고 바꿀 내용을 돌려준다.
export function decide({ repoRoot, config, taskId, login, command, now = new Date() }) {
  const person = personOfLogin(config, login);
  const no = (reply) => ({ ok: false, reply: `처리하지 않음: ${reply}` });
  if (!person) return no(`@${login} 계정이 ${configName(config)}의 people에 없습니다.`);
  const roles = rolesFor(config, taskId, (id) => requestMeta(repoRoot, id));
  if (!roles.allowedApprovers.has(person)) {
    return no(`${taskId}의 승인자가 아닙니다: ${displayName(config, person)} (승인자: ${[...roles.allowedApprovers].map((p) => displayName(config, p)).join(', ')}). 승인을 맡기려면 현재 승인자가 요청서의 \`approver\`를 바꿔 기록합니다(댓글만으로는 위임되지 않습니다).`);
  }
  const plans = findPlans(repoRoot, taskId);
  const latest = plans[plans.length - 1];
  const latestText = latest ? ` 최신 계획은 \`${latest.id}\`(${latest.data.approval_status})입니다.` : '';
  const target = plans.find((p) => p.id === command.planId);
  if (!target) return no(`${taskId}에 \`${command.planId}\` 계획이 없습니다.${latestText}`);
  if (target !== latest) return no(`\`${command.planId}\`는 최신 계획이 아닙니다.${latestText} 확인한 뒤 다시 명령하세요.`);
  if (target.data.approval_status !== 'pending') return no(`\`${command.planId}\`는 이미 ${target.data.approval_status} 상태입니다.`);
  if (command.verb !== 'approve' && !command.reason) return no('수정 요청·반려에는 사유를 같은 줄에 적습니다. 예) `/revise plan-… 시험 범위에 통합 시험 추가`');
  const status = DECISION[command.verb];
  return {
    ok: true, status, person, planId: target.id, rel: target.rel,
    text: rewriteApproval(target.text, { status, by: person, at: kstIso(now) }),
  };
}

// /claim 판정: 담당이 미정인 task를 댓글 쓴 사람이 맡는다. 요청서의 owner 한 줄만 바꾸거나 넣는다.
export function decideClaim({ repoRoot, config, taskId, login }) {
  const person = personOfLogin(config, login);
  const no = (reply) => ({ ok: false, reply: `처리하지 않음: ${reply}` });
  if (!person) return no(`@${login} 계정이 ${configName(config)}의 people에 없습니다.`);
  const files = fs.readdirSync(path.join(repoRoot, 'tasks')).map((name) => `tasks/${name}`);
  const rel = findRequestPath(files, taskId);
  if (!rel) return no(`${taskId} 요청서가 없습니다.`);
  const { owner } = rolesFor(config, taskId, (id) => requestMeta(repoRoot, id));
  if (owner) return no(`이미 담당자가 있습니다: ${displayName(config, owner)}. 바꾸려면 요청서의 owner를 고칩니다.`);
  const text = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
  return { ok: true, claim: true, person, rel, text: setFrontmatterValue(text, 'owner', person) };
}

// origin 최신 위에 apply()를 다시 적용하고 commit·push 한다. apply는 { message, paths } 또는 null을 돌려준다.
export async function commitAndPush({ repoRoot, config, apply, branch = 'main', attempts = 5 }) {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    git(['fetch', '--quiet', 'origin', branch], { cwd: repoRoot });
    git(['reset', '--quiet', '--hard', `origin/${branch}`], { cwd: repoRoot });
    const change = apply();
    if (!change) return { sha: null };
    git(['add', '--', ...change.paths], { cwd: repoRoot });
    git(['-c', `user.name=${BOT.name}`, '-c', `user.email=${BOT.email}`, 'commit', '--quiet', '-m', change.message], { cwd: repoRoot });
    const report = new Report();
    lintCommit(repoRoot, git(['rev-parse', 'HEAD'], { cwd: repoRoot }).trim(), config, report);
    if (report.errors.length) {
      throw new Error(`자체 검사 실패: ${report.errors.map((e) => `${e.where}: ${e.message}`).join('; ')}`);
    }
    if (git(['push', '--quiet', 'origin', `HEAD:${branch}`], { cwd: repoRoot, allowFail: true }) !== null) {
      return { sha: git(['rev-parse', 'HEAD'], { cwd: repoRoot }).trim() };
    }
    await sleep(800 * attempt + Math.floor(Math.random() * 700));
  }
  throw new Error(`push 재시도 ${attempts}회 실패`);
}

export async function processEvent({ event, repoRoot = REPO_ROOT, config, client, now = new Date(), push = commitAndPush }) {
  const { action, issue, comment } = event;
  if (!issue || !comment || issue.pull_request) return { skipped: 'Issue 댓글이 아님' };
  if (!isHuman(comment)) return { skipped: '자동 댓글' };
  const marker = parseMarker(issue.body);
  // 표시(marker)는 누구나 Issue 본문에 흉내 낼 수 있다. 라벨은 저장소 권한이 있어야 붙이므로 동기화·재처리처럼 collabo 라벨도 본다.
  const managed = (issue.labels || []).some((l) => (l.name || l) === MANAGED);
  if (!marker || !RE.taskId.test(marker.task) || !managed) return { skipped: 'collabo Issue가 아님' };
  const login = comment.user.login;
  if (!personOfLogin(config, login)) return { skipped: `people에 없는 계정(@${login}) — 기록·명령 처리 안 함` };
  const taskId = marker.task;
  const edited = action === 'edited';
  const command = edited ? null : parseCommand(comment.body);
  let decision = null;
  let result;
  try {
    result = await push({
      repoRoot, config,
      apply: () => {
        const paths = [];
        if (appendEntries(repoRoot, taskId, [{ key: entryKey(comment, edited), text: renderEntry(comment, config, { edited }) }])) {
          paths.push(`threads/${taskId}.md`);
        }
        decision = !command ? null
          : command.verb === 'claim' ? decideClaim({ repoRoot, config, taskId, login })
            : decide({ repoRoot, config, taskId, login, command, now });
        if (decision && decision.ok) {
          fs.writeFileSync(path.join(repoRoot, decision.rel), decision.text);
          paths.push(decision.rel);
        }
        if (!paths.length) return null;
        const subject = !(decision && decision.ok) ? `threads: ${taskId} 댓글 기록`
          : decision.claim ? `claim: ${taskId} → ${decision.person}`
            : `approve: ${taskId} ${decision.planId} → ${decision.status}`;
        const lines = [subject, '', `원문: ${comment.html_url}`, `작성: @${login}`];
        if (decision && decision.ok) lines.push(`${decision.claim ? '담당' : '결정'}: ${decision.person}`);
        return { message: lines.join('\n'), paths };
      },
    });
  } catch (error) {
    await client.addLabels(issue.number, [FAILED_LABEL]);
    throw error;
  }
  if (decision) {
    const commit = result.sha ? result.sha.slice(0, 7) : '–';
    const reply = !decision.ok ? decision.reply
      : decision.claim
        ? `처리됨: 담당 **${displayName(config, decision.person)}** (commit ${commit}). 다음은 계획 작성입니다 — agent가 plan을 pending으로 발행합니다.`
        : `처리됨: \`${decision.planId}\` → **${DECISION_TEXT[decision.status]}** (${displayName(config, decision.person)}, commit ${commit}). 상태 표시는 곧 바뀝니다.`;
    await client.createComment(issue.number, `<!-- collabo:reply -->\n${reply}`);
  }
  return { taskId, sha: result.sha, decision };
}

// 모든 collabo Issue에서 기록에 없는 사람 댓글을 다시 옮긴다. 실패했던 Issue의 '미반영' 라벨도 정리한다.
// people에 없는 계정의 댓글은 옮기지 않고 건수만 실행 로그에 남긴다.
export async function reconcile({ repoRoot = REPO_ROOT, config, client, push = commitAndPush, log = console.log }) {
  let total = 0;
  const outsiders = new Map();
  for (const issue of await client.listIssues(MANAGED)) {
    const marker = parseMarker(issue.body);
    if (!marker || !RE.taskId.test(marker.task)) continue;
    const comments = [];
    for (const c of (await client.listComments(issue.number)).filter(isHuman)) {
      if (personOfLogin(config, c.user.login)) comments.push(c);
      else outsiders.set(c.user.login, (outsiders.get(c.user.login) || 0) + 1);
    }
    let added = 0;
    if (comments.length) {
      await push({
        repoRoot, config,
        apply: () => {
          added = appendEntries(repoRoot, marker.task, comments.map((c) => ({
            key: entryKey(c), text: renderEntry(c, config, { late: c.updated_at !== c.created_at }),
          })));
          return added ? { message: `threads: ${marker.task} 빠진 댓글 ${added}건 기록`, paths: [`threads/${marker.task}.md`] } : null;
        },
      });
    }
    total += added;
    if ((issue.labels || []).some((l) => (l.name || l) === FAILED_LABEL)) await client.removeLabel(issue.number, FAILED_LABEL);
  }
  log(`댓글 재처리: ${total}건 기록`);
  if (outsiders.size) {
    const count = [...outsiders.values()].reduce((a, b) => a + b, 0);
    const shown = [...outsiders].slice(0, 10).map(([who, n]) => `@${who}(${n})`).join(', ');
    log(`people에 없는 계정의 댓글 ${count}건은 기록하지 않음: ${shown}${outsiders.size > 10 ? ` 외 ${outsiders.size - 10}개 계정` : ''}`);
  }
  return total;
}

export function outcomeText(outcome) {
  if (outcome.skipped) return `건너뜀: ${outcome.skipped}`;
  const command = outcome.decision ? ` · 명령 ${outcome.decision.ok ? outcome.decision.status : '거절'}` : '';
  return `${outcome.taskId}: commit ${outcome.sha || '없음'}${command}`;
}
