// collabo 자동화 공용 함수 (AGENT_PROTOCOL_v2 §13).
// 외부 패키지 없이 Node 22 이상의 내장 기능만 쓴다. 상태 판정은 조회 도구(status.mjs)의 결과를 그대로 쓰고,
// 여기서는 파일 이름·frontmatter 검사와 GitHub·요약 표시에 필요한 보조 정보만 계산한다.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { KNOWN_KEYS } from './status.mjs';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const ZERO_SHA = /^0+$/;

export const RE = {
  request: /^tasks\/(task-(\d{4})(?:-addendum-(\d{2}))?)-([a-z0-9][a-z0-9-]*)\.md$/,
  artifact: /^agents\/common\/(task-(\d{4})(?:-addendum-(\d{2}))?)-(plan|result|combined)-([a-z0-9][a-z0-9-]*?)-(\d{8}T\d{6}Z)\.(md|json|yaml)$/,
  thread: /^threads\/(task-\d{4}(?:-addendum-\d{2})?)\.md$/,
  taskId: /^task-\d{4}(?:-addendum-\d{2})?$/,
  isoTime: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/,
};

// 조회 도구가 읽는 키(status.mjs 한 곳에서 정한다). 이 키의 값이 해석되지 않으면 조회 결과가 unconfirmed 가 되므로 검사에서 오류로 본다.
export { KNOWN_KEYS };
const LIST_KEYS = new Set(['depends_on', 'products']);
export const APPROVAL_KEYS = ['approval_status', 'approved_by', 'approved_at'];
// 담당자가 아직 없는 task의 owner 값. 누구나 계획 전에 맡을 수 있다(§13.5 /claim).
export const UNASSIGNED = 'unassigned';
// 사람이 아닌 commit 작성자. 수행자 판단·작성자 검사에서 뺀다. 이관 도구 같은 다른 작성자는 설정의 ignored_authors에 적는다.
export const BOT_EMAIL = '41898282+github-actions[bot]@users.noreply.github.com';

export function ignoredAuthors(config) {
  return new Set([BOT_EMAIL, ...((config && config.ignored_authors) || [])].map((email) => email.toLowerCase()));
}

export const STATUS = {
  pending: { label: '착수 전', color: 'cfd3d7', text: '착수 전(계획 없음)' },
  awaiting_plan_approval: { label: '승인 대기', color: 'fbca04', text: '계획 승인 대기' },
  revision_requested: { label: '수정 요청', color: 'f9d0c4', text: '계획 수정 요청' },
  plan_rejected: { label: '반려', color: '3f3f3f', text: '계획 반려' },
  execution_unconfirmed: { label: '진행 중', color: '1d76db', text: '진행 중(승인됨, 결과 전)' },
  partial: { label: '부분 완료', color: 'bfdadc', text: '부분 완료' },
  blocked: { label: '막힘', color: 'b60205', text: '막힘' },
  failed: { label: '실패', color: 'd93f0b', text: '실패' },
  completed: { label: '완료', color: '0e8a16', text: '완료' },
  unconfirmed: { label: '확인 필요', color: 'c5def5', text: '기록 확인 필요' },
};
export const DEFAULT_ACTION = {
  pending: '계획 작성·발행',
  awaiting_plan_approval: '계획 검토 후 승인·수정 요청·반려',
  revision_requested: '계획 수정 후 새 plan 발행',
  execution_unconfirmed: '작업 수행 후 result 발행',
  partial: '잔여 작업 진행 또는 후속 addendum 정의',
  blocked: '막힌 원인 해소 결정',
  failed: '재작업 여부 결정',
  unconfirmed: '기록 점검 후 정정 문서 발행',
};
const CLOSED_STATUSES = new Set(['completed', 'plan_rejected']);
export const CLAIM_ACTION = '맡을 사람 정하기 — Issue 댓글 /claim';

export function readText(file) {
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
}

// 설정은 framework/config/project.json을 먼저 읽고, 없으면 v2.3의 github.json을 읽는다(이전 기간 호환).
export const CONFIG_FILES = ['framework/config/project.json', 'framework/config/github.json'];

export function loadConfig(root = REPO_ROOT) {
  const rel = CONFIG_FILES.find((name) => fs.existsSync(path.join(root, name)));
  if (!rel) throw new Error(`설정 파일이 없다: ${CONFIG_FILES.join(' 또는 ')}`);
  const config = JSON.parse(readText(path.join(root, rel)));
  // 오류 문구가 실제로 읽은 파일 이름을 가리키도록 남긴다(JSON으로 내보내지 않는다).
  Object.defineProperty(config, 'file', { value: rel, enumerable: false });
  return config;
}

export function configName(config) {
  return (config && config.file) || CONFIG_FILES[0];
}

// products는 {id, name} 목록(project.json) 또는 문자열 목록(github.json)이다. 값만 돌려준다.
export function productIds(config) {
  return (config.products || []).map((product) => (typeof product === 'string' ? product : product.id));
}

export function loadStatus(file) {
  return JSON.parse(readText(file));
}

// GitHub Actions 단계 출력(GITHUB_OUTPUT)에 key=value 행을 더한다. Actions 밖에서는 아무것도 하지 않는다.
export function setOutput(values) {
  if (!process.env.GITHUB_OUTPUT) return;
  fs.appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(values).map(([k, v]) => `${k}=${v}\n`).join(''));
}

// 조회 결과의 경로는 기록 폴더 이름부터 시작한다(collabo/tasks/…). 저장소 기준 경로로 바꾼다.
export function repoPath(statusPath) {
  if (!statusPath) return null;
  return statusPath.replace(/\\/g, '/').replace(/^[^/]+\//, '');
}

export function classify(rel) {
  rel = rel.replace(/\\/g, '/');
  if (rel === 'tasks/NEXT_ID') return { kind: 'next_id' };
  let m = RE.request.exec(rel);
  if (m) return { kind: m[3] ? 'addendum' : 'task', id: m[1], num: Number(m[2]), slug: m[4] };
  m = RE.artifact.exec(rel);
  if (m) {
    return { kind: m[7] === 'md' ? m[4] : 'sidecar', role: m[4], id: m[1], num: Number(m[2]), agent: m[5], ts: m[6], ext: m[7] };
  }
  m = RE.thread.exec(rel);
  if (m) return { kind: 'thread', id: m[1] };
  for (const [prefix, kind] of [['tasks/', 'tasks_other'], ['agents/common/', 'common_other'], ['threads/', 'threads_other']]) {
    if (rel.startsWith(prefix)) return { kind };
  }
  return { kind: 'other' };
}

export const PROTECTED_KINDS = new Set(['task', 'addendum', 'plan', 'result', 'combined', 'sidecar', 'thread']);

export function parentId(id) {
  return id.replace(/-addendum-\d{2}$/, '');
}

export function taskNumber(id) {
  const m = /^task-(\d{4})/.exec(id || '');
  return m ? Number(m[1]) : NaN;
}

// ---- frontmatter (조회 도구와 같은 단순 YAML 부분집합. 검사용이라 오류 문구를 자세히 남긴다) ----

function unquote(raw, strict) {
  const value = raw.trim();
  let m = /^'((?:[^']|'')*)'\s*(?:#.*)?$/.exec(value);
  if (m) return m[1].replace(/''/g, "'");
  if (value.startsWith('"')) {
    m = /^"((?:\\.|[^"\\])*)"\s*(?:#.*)?$/.exec(value);
    if (!m) throw new Error('닫히지 않은 따옴표');
    return JSON.parse(`"${m[1]}"`);
  }
  const bare = value.replace(/\s+#.*$/, '').trim();
  if (bare === '' || bare === 'null' || bare === '~') return null;
  if (strict && (/^[[\]{}>|!&*]/.test(bare) || /:\s/.test(bare))) {
    throw new Error('지원하지 않는 값(따옴표로 감싸야 함)');
  }
  return bare;
}

export function parseFrontmatter(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const out = { ok: false, data: {}, errors: [], end: -1 };
  if (lines[0] !== '---') {
    out.errors.push('첫 행에 frontmatter(---)가 없다');
    return out;
  }
  let listKey = null;
  for (let i = 1; i < lines.length && i <= 1000; i++) {
    const line = lines[i];
    if (line.trim() === '---') {
      out.end = i;
      out.ok = out.errors.length === 0;
      return out;
    }
    const m = /^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/.exec(line);
    if (m) {
      const [, key, raw] = m;
      const strict = KNOWN_KEYS.has(key);
      listKey = null;
      if (Object.hasOwn(out.data, key)) {
        out.errors.push(`중복 키 ${key} (${i + 1}행)`);
        continue;
      }
      try {
        const bare = raw.replace(/\s+#.*$/, '').trim();
        if (bare === '') {
          out.data[key] = LIST_KEYS.has(key) ? [] : null;
          listKey = key;
        } else if (/^\[.*\]$/.test(bare) && (LIST_KEYS.has(key) || !strict)) {
          const inner = bare.slice(1, -1);
          out.data[key] = inner.trim() ? inner.split(',').map((part) => unquote(part, strict)) : [];
        } else {
          out.data[key] = unquote(raw, strict);
        }
      } catch (error) {
        out.errors.push(`${key}: ${error.message} (${i + 1}행)`);
        out.data[key] = null;
      }
      continue;
    }
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (listKey && item) {
      if (!Array.isArray(out.data[listKey])) out.data[listKey] = [];
      try {
        out.data[listKey].push(unquote(item[1], LIST_KEYS.has(listKey)));
      } catch (error) {
        out.errors.push(`${listKey}: ${error.message} (${i + 1}행)`);
      }
    } else if (/^\S/.test(line) && !line.startsWith('#')) {
      out.errors.push(`해석할 수 없는 행 (${i + 1}행)`);
    }
  }
  out.errors.push('frontmatter 종료(---)가 없다');
  return out;
}

export function bodyAfterFrontmatter(text) {
  const parsed = parseFrontmatter(text);
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  return parsed.end >= 0 ? lines.slice(parsed.end + 1).join('\n') : text;
}

export function firstHeading(text) {
  let fence = null;
  for (const line of bodyAfterFrontmatter(text).split('\n')) {
    const f = /^\s*(`{3,}|~{3,})/.exec(line);
    if (f) { fence = fence ? null : f[1][0]; continue; }
    if (!fence && /^#\s+\S/.test(line)) {
      return line.replace(/^#\s+/, '').replace(/^(작업 요청|추가 요청|Addendum\s*\d+)\s*[:：]\s*/i, '').trim();
    }
  }
  return null;
}

// 승인 3필드만 제자리에서 바꾼다(§1-7). 값 뒤의 주석과 다른 행은 그대로 둔다.
export function rewriteApproval(text, { status, by, at }) {
  const parsed = parseFrontmatter(text);
  if (!parsed.ok) throw new Error('plan frontmatter를 해석할 수 없다');
  if (parsed.data.approval_status !== 'pending') throw new Error(`승인 대기 상태가 아니다: ${parsed.data.approval_status}`);
  const values = { approval_status: status, approved_by: by, approved_at: at };
  const lines = text.split('\n');
  const seen = new Set();
  for (let i = 1; i < parsed.end; i++) {
    const m = /^(approval_status|approved_by|approved_at)(:\s*)(.*?)(\s+#.*)?(\r?)$/.exec(lines[i]);
    if (!m) continue;
    const [, key, sep, , comment = '', cr] = m;
    lines[i] = `${key}${sep}${values[key]}${comment}${cr}`;
    seen.add(key);
  }
  for (const key of APPROVAL_KEYS) {
    if (!seen.has(key)) throw new Error(`plan frontmatter에 ${key} 행이 없다`);
  }
  return lines.join('\n');
}

// frontmatter 최상위 키 하나의 값을 바꾼다. 키가 없으면 닫는 --- 앞에 넣는다. 주석과 다른 행은 그대로 둔다.
export function setFrontmatterValue(text, key, value) {
  const parsed = parseFrontmatter(text);
  if (parsed.end < 0) throw new Error('frontmatter를 해석할 수 없다');
  const lines = text.split('\n');
  const pattern = new RegExp(`^${key}(:\\s*)(.*?)(\\s+#.*)?(\\r?)$`);
  for (let i = 1; i < parsed.end; i++) {
    const m = pattern.exec(lines[i]);
    if (m) {
      lines[i] = `${key}${m[1]}${value}${m[3] || ''}${m[4]}`;
      return lines.join('\n');
    }
  }
  lines.splice(parsed.end, 0, `${key}: ${value}${lines[parsed.end].endsWith('\r') ? '\r' : ''}`);
  return lines.join('\n');
}

// ---- 질문(Q-NN @사람:) ----

export function extractQA(text) {
  const questions = [];
  const answers = new Set();
  let fence = null;
  for (const line of bodyAfterFrontmatter(text).split('\n')) {
    const f = /^\s*(`{3,}|~{3,})/.exec(line);
    if (f) { fence = fence ? null : f[1][0]; continue; }
    if (fence) continue;
    let m = /^\s*(?:[-*+]\s+|\d+\.\s+)?\**Q-(\d{1,3})\**\s+@([A-Za-z0-9_.-]+)\s*[:：]\s*(.+?)\s*$/.exec(line);
    if (m) {
      questions.push({ num: m[1].padStart(2, '0'), person: m[2], text: m[3] });
      continue;
    }
    m = /^\s*(?:[-*+]\s+|\d+\.\s+)?\**A-(\d{1,3})\**\s*[:：]/.exec(line);
    if (m) answers.add(m[1].padStart(2, '0'));
  }
  return { questions, answers };
}

// ---- 댓글 기록(threads/<task>.md) ----

// 항목 형식은 comments.mjs renderEntry: 표시 줄, 머리줄(시각·쓴 사람·꼬리표·원문 주소), 빈 줄, 본문.
// 본문 속 표시는 renderEntry가 `<!-- collabo\:`로 바꿔 두므로 한 줄 전체가 표시와 같은 줄은 항목의 시작뿐이다.
const ENTRY_MARK = /^<!-- collabo:comment=(\S+) -->$/;
const ENTRY_HEAD = /^### (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) KST · (.+?) · \[원문\]\((\S+)\)\s*$/;

// 기록 파일의 항목을 차례대로 돌려준다. 머리줄을 읽지 못한 항목도 key와 본문은 남긴다(time·login은 null).
export function parseThreadEntries(text) {
  const entries = [];
  let current = null;
  for (const line of String(text || '').replace(/\r\n/g, '\n').split('\n')) {
    const mark = ENTRY_MARK.exec(line);
    if (mark) {
      current = { key: mark[1], lines: [] };
      entries.push(current);
    } else if (current) current.lines.push(line);
  }
  return entries.map(({ key, lines }) => {
    const first = lines.findIndex((line) => line.trim() !== '');
    const head = first >= 0 ? ENTRY_HEAD.exec(lines[first]) : null;
    const body = (head ? lines.slice(first + 1) : lines).join('\n').trim();
    const [author = null, ...tags] = head ? head[3].split(' · ') : [];
    const login = author ? ((/\(@([^)\s]+)\)$/.exec(author) || /^@(\S+)$/.exec(author) || [])[1] || null) : null;
    return {
      key, id: key.split('@')[0], time: head ? new Date(`${head[1]}T${head[2]}:00+09:00`) : null, author, login,
      edited: tags.includes('수정본'), late: tags.includes('재처리 시점 내용'), url: head ? head[4] : null,
      body, firstLine: (body.split('\n').find((line) => line.trim() !== '') || '').trim(),
    };
  });
}

// 본문이 그 이름을 부르는가: `@이름`이 앞뒤 경계와 함께 나온다(대소문자 무시). 이메일 주소 속 `@`는 부름이 아니다.
export function mentions(text, name) {
  if (!name) return false;
  const escaped = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9_.@/-])@${escaped}(?![A-Za-z0-9_-])`, 'i').test(String(text || ''));
}

// ---- 사람·범위 ----

// 사람 ID·GitHub 계정·등록 이메일·GitHub noreply 이메일(12345+login@users.noreply.github.com)로 사람 ID를 찾는다.
export function personOf(config, ref) {
  if (!ref) return null;
  if (config.people[ref]) return ref;
  const lower = String(ref).toLowerCase();
  const noreply = /^(?:\d+\+)?([a-z0-9-]+)@users\.noreply\.github\.com$/.exec(lower);
  for (const [id, person] of Object.entries(config.people)) {
    const login = person.github && person.github.toLowerCase();
    if ((login && (login === lower || (noreply && noreply[1] === login))) ||
        (person.emails || []).some((email) => email.toLowerCase() === lower)) return id;
  }
  return null;
}

// GitHub가 알려 준 계정 이름(댓글 작성자 등)은 people의 github 값과만 맞춘다. 사람 ID와도 맞추면
// 사람 ID와 같은 이름의 남의 GitHub 계정이 그 사람(승인자일 수도 있다)으로 인정된다(v1.2.0).
export function personOfLogin(config, login) {
  if (!login) return null;
  const lower = String(login).toLowerCase();
  for (const [id, person] of Object.entries(config.people)) {
    if (person.github && person.github.toLowerCase() === lower) return id;
  }
  return null;
}

export function githubOf(config, personId) {
  return (personId && config.people[personId] && config.people[personId].github) || null;
}

export function displayName(config, personId) {
  if (!personId) return '–';
  const person = config.people[personId];
  if (!person) return personId;
  return person.name && person.name !== personId ? `${person.name}(${personId})` : personId;
}

export function matchesPattern(id, pattern) {
  return pattern.endsWith('*') ? id.startsWith(pattern.slice(0, -1)) : id === pattern;
}

export function inIssueScope(id, config) {
  const { since, include = [], exclude = [] } = config.issues;
  if (exclude.some((p) => matchesPattern(id, p))) return false;
  return taskNumber(id) >= taskNumber(since) || include.some((p) => matchesPattern(id, p));
}

// 과거 기록 설정(config.legacy)은 required_from 앞의 task에만 쓴다. 새 기록은 요청서의 값이 원본이다.
export function legacyFor(id, config) {
  if (taskNumber(id) >= taskNumber(config.required_from)) return {};
  const entries = Object.entries(config.legacy || {});
  const exact = entries.find(([p]) => p === id);
  if (exact) return exact[1];
  const pattern = entries.filter(([p]) => p.endsWith('*') && matchesPattern(id, p))
    .sort((a, b) => b[0].length - a[0].length)[0];
  return pattern ? pattern[1] : {};
}

export function productsOf(row, config) {
  return (row.Products && row.Products.length ? row.Products : legacyFor(row.TaskId, config).products) || [];
}

export function findRequestPath(files, id) {
  return files.find((rel) => {
    const info = classify(rel);
    return (info.kind === 'task' || info.kind === 'addendum') && info.id === id;
  }) || null;
}

// 담당·승인자 해석. 값이 처음 적힌 곳(자기 → 부모 → 과거 기록 설정)을 쓴다. owner가 unassigned면 null(미정)이다.
// required_from부터는 기본값으로 채우지 않는다. 그 앞의 과거 기록은 owner가 없으면 기본 담당자를 쓰되,
// 요청서의 assigned_to가 unassigned인 것은 원래 맡은 사람이 없던 일이므로 미정으로 둔다.
function resolveRole(config, id, key, sources) {
  for (const source of sources) {
    const value = source && source[key];
    if (value === undefined || value === null || value === '') continue;
    if (key === 'owner' && value === UNASSIGNED) return null;
    return personOf(config, value) || value;
  }
  if (taskNumber(id) >= taskNumber(config.required_from)) return null;
  const assigned = sources.map((source) => source && source.assigned_to).find(Boolean);
  return key === 'owner' && assigned === UNASSIGNED ? null : config.fallback[key];
}

// readMeta(id)는 그 ID 요청서의 frontmatter(없으면 null). addendum은 부모 값을 이어받는다.
export function rolesFor(config, id, readMeta) {
  const own = readMeta(id) || {};
  const parent = id.includes('-addendum-') ? readMeta(parentId(id)) || {} : {};
  const sources = [own, parent, legacyFor(id, config)];
  const approver = resolveRole(config, id, 'approver', sources);
  return {
    owner: resolveRole(config, id, 'owner', sources), approver,
    allowedApprovers: new Set([approver, ...(config.approvers || [])].filter(Boolean)),
  };
}

export function tsToDate(ts) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(ts || '');
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])) : null;
}

export function pathTime(rel) {
  const m = /(\d{8}T\d{6}Z)\.[a-z]+$/.exec(rel || '');
  return m ? tsToDate(m[1]) : null;
}

export function kstIso(date = new Date()) {
  const shifted = new Date(date.getTime() + 9 * 3600 * 1000);
  return shifted.toISOString().replace(/\.\d{3}Z$/, '+09:00');
}

export function kstText(date, withTime = true) {
  if (!date) return '–';
  const iso = kstIso(date);
  return withTime ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : iso.slice(0, 10);
}

// 상태 JSON 행에 담당·다음 행동·표시용 제목을 붙인다. 상태 자체는 바꾸지 않는다.
export function enrichRow(row, config, { repoRoot = REPO_ROOT, rowsById = new Map(), readFile = readText } = {}) {
  const legacy = legacyFor(row.TaskId, config);
  // 상태 JSON의 Owner·Approver는 addendum이면 이미 부모 값을 이어받은 값이다.
  const sources = [{ owner: row.Owner, approver: row.Approver, assigned_to: row.AssignedTo }, legacy];
  const owner = resolveRole(config, row.TaskId, 'owner', sources);
  const approver = resolveRole(config, row.TaskId, 'approver', sources);
  const products = productsOf(row, config);
  const requestRel = repoPath((row.RequestPaths || [])[0]);
  const read = (rel) => {
    if (!rel) return null;
    try { return readFile(path.join(repoRoot, rel)); } catch { return null; }
  };
  const requestText = read(requestRel);
  const title = row.Title || (requestText && firstHeading(requestText)) ||
    (requestRel ? path.basename(requestRel, '.md').replace(/^task-\d{4}(-addendum-\d{2})?-/, '') : row.TaskId);
  const status = row.CurrentStatus;
  const waitingOn = (row.DependencyState || []).filter((d) => d.Status !== 'completed').map((d) => d.TaskId);
  let actor = null;
  let action = null;
  if (!CLOSED_STATUSES.has(status)) {
    if (status === 'pending' && waitingOn.length) {
      action = `선행 작업 완료 대기: ${waitingOn.join(', ')}`;
    } else {
      const role = (config.next_actor_by_status || {})[status];
      actor = personOf(config, row.NextActor) || (role === 'approver' ? approver : role === 'owner' ? owner : null);
      action = row.NextAction || (role === 'owner' && !owner && !actor ? CLAIM_ACTION : DEFAULT_ACTION[status] || null);
    }
  }
  const nextRel = repoPath(row.NextSource);
  const qa = nextRel && nextRel.startsWith('agents/') ? extractQA(read(nextRel) || '') : { questions: [], answers: new Set() };
  const threadText = read(`threads/${row.TaskId}.md`) || '';
  const threadAnswers = extractQA(threadText).answers;
  const questions = qa.questions
    .filter((q) => !qa.answers.has(q.num) && !threadAnswers.has(q.num))
    .map((q) => ({ ...q, personId: personOf(config, q.person) }));
  const times = [pathTime(row.PlanPath), pathTime(row.ResultPath)].filter(Boolean);
  if (requestText) {
    const created = parseFrontmatter(requestText).data.created_at;
    if (created && !Number.isNaN(Date.parse(created))) times.push(new Date(created));
  }
  const updated = times.length ? new Date(Math.max(...times.map((t) => t.getTime()))) : null;
  return {
    row, id: row.TaskId, title, status, owner, unassigned: !owner, approver, products, actor, action, waitingOn,
    questions, updated, requestRel, planRel: repoPath(row.PlanPath), resultRel: repoPath(row.ResultPath),
    nextRel, statusInfo: STATUS[status] || { label: status, color: 'ededed', text: status },
    openAddenda: row.OpenAddenda || [], rowsById,
  };
}

export function shortHash(text) {
  return crypto.createHash('sha1').update(text).digest('hex').slice(0, 12);
}

// kit 관리 파일의 설치 해시(설계 §4.3). 줄 끝을 LF로 맞춘 내용으로 계산해 OS·git 줄 끝 설정과 관계없이 같다.
export function contentHash(text) {
  return `sha256:${crypto.createHash('sha256').update(String(text).replace(/\r\n/g, '\n'), 'utf8').digest('hex')}`;
}

// 파일의 설치 해시. 파일이 없으면 null.
export function fileHash(root, rel) {
  const file = path.join(root, rel);
  return fs.existsSync(file) && fs.statSync(file).isFile() ? contentHash(fs.readFileSync(file, 'utf8')) : null;
}

// ---- git ----

export function git(args, { cwd = REPO_ROOT, input, allowFail = false } = {}) {
  try {
    return execFileSync('git', ['-c', 'core.quotepath=false', ...args], {
      cwd, input, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (error) {
    if (allowFail) return null;
    const stderr = error.stderr ? String(error.stderr).trim() : '';
    throw new Error(`git ${args.join(' ')} 실패: ${stderr || error.message}`);
  }
}

export function gitShow(cwd, rev, rel) {
  return git(['show', `${rev}:${rel}`], { cwd, allowFail: true });
}

// 파일을 마지막으로 commit 한 사람(§13.6 수행자 기록). 자동 commit·이관 commit(ignoredAuthors)이면 null.
export function lastAuthor(cwd, rel, ignored = ignoredAuthors(null)) {
  const out = (git(['log', '-1', '--format=%an%x09%ae', '--', rel], { cwd, allowFail: true }) || '').trim();
  if (!out) return null;
  const [name, email = ''] = out.split('\t');
  return ignored.has(email.toLowerCase()) ? null : { name, email };
}

export function isAncestor(cwd, older, newer) {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', older, newer], { cwd, stdio: 'ignore' });
    return true;
  } catch (error) {
    return error.status === 1 ? false : null;
  }
}

// ---- GitHub REST (fetch) ----

// 읽기 요청의 재시도 규칙: 지수 백오프(대기를 2배씩 늘림) + 지터(무작위 가산), 대기 상한이 있다.
// 대기 = min(maxMs, baseMs × 2^(재시도 순번−1)) 에 최대 25%를 더한다. 기본값은 2·4·8·16초(+지터)로 최대 네 번 다시 시도한다.
// GitHub의 일시 오류(502·503 등)와 네트워크 끊김이 몇 초 안에 풀리는 경우를 견디기 위한 것이고,
// 몇 분 이상 가는 장애는 그대로 실패해 사람이 보게 둔다(다음 예약 실행이 이어서 처리한다).
export const RETRY_DEFAULTS = Object.freeze({ retries: 4, baseMs: 2000, maxMs: 60000, jitter: 0.25 });

// 다시 보내도 결과가 같은 요청만 재시도한다. 쓰기(POST·PATCH·DELETE)는 첫 요청이 서버에서 처리됐는데
// 응답만 잃은 경우 중복(Issue·댓글 두 개)이 생길 수 있어 재시도하지 않는다. 실패하면 다음 실행이 바로잡는다.
const RETRY_METHODS = new Set(['GET', 'HEAD']);
// 일시적이라고 볼 수 있는 응답: 시간 초과·속도 제한·서버 쪽 오류. 400·401·404·422 등 요청 자체의 문제는 다시 해도 같다.
const RETRY_STATUS = new Set([408, 429, 500, 502, 503, 504]);

// 몇 번째 재시도인지(attempt, 0부터)에 따른 대기 시간(ms). random은 시험에서 고정할 수 있게 받는다.
export function backoffDelay(attempt, { baseMs, maxMs, jitter } = RETRY_DEFAULTS, random = Math.random) {
  const base = Math.min(maxMs, baseMs * 2 ** attempt);
  return Math.min(maxMs, Math.round(base * (1 + jitter * random())));
}

// Retry-After 헤더(초 또는 HTTP 날짜)를 ms로. 없거나 읽을 수 없으면 null.
export function parseRetryAfter(value, now = Date.now()) {
  if (value == null || String(value).trim() === '') return null;
  const text = String(value).trim();
  if (/^\d+$/.test(text)) return Number(text) * 1000;
  // HTTP 날짜에는 요일·월 이름이 있다. 숫자와 기호뿐인 값('-5' 등)은 Date.parse가 날짜로 받아들이므로 먼저 거른다.
  if (!/[A-Za-z]/.test(text)) return null;
  const at = Date.parse(text);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

// Node fetch(undici)는 연결 실패·재설정·DNS 오류 등을 TypeError('fetch failed')로, 응답 본문을 읽다 끊기면 TypeError('terminated')로 던진다.
// 주소 형식 오류('Failed to parse URL')처럼 다시 해도 같은 것은 포함하지 않는다.
function isNetworkError(error) {
  return Boolean(error) && error.name === 'TypeError' && /^(fetch failed|terminated)$/.test(error.message);
}

function networkErrorText(error) {
  return `네트워크 오류(${(error.cause && (error.cause.code || error.cause.message)) || error.message})`;
}

// 실패한 읽기 요청을 다시 해 볼 만하면 기다릴 시간(ms), 아니면 null. response가 null이면 네트워크 오류다.
function retryWaitMs({ retry, random, attempt, response }) {
  if (!response) return backoffDelay(attempt, retry, random);
  const asked = parseRetryAfter(response.headers.get('retry-after'));
  // GitHub의 2차 속도 제한은 403과 Retry-After로 온다. 서버가 알려 준 시간만큼 기다리고, 상한보다 길면 기다리지 않고 실패시킨다.
  if (asked !== null && [403, 429, 503].includes(response.status)) return asked <= retry.maxMs ? asked : null;
  if (!RETRY_STATUS.has(response.status)) return null;
  return backoffDelay(attempt, retry, random);
}

function logRetry({ method, url, attempt, retries, waitMs, reason }) {
  const line = `GitHub API 일시 오류, ${(waitMs / 1000).toFixed(1)}초 뒤 다시 시도(${attempt}/${retries}): ${method} ${url} → ${reason}`;
  // Actions에서는 주석(노란 표시)으로 남겨, 성공한 실행에서도 재시도가 있었음을 나중에 알 수 있게 한다.
  if (process.env.GITHUB_ACTIONS === 'true') console.log(`::warning title=collabo GitHub API::${line}`);
  else console.error(line);
}

export class GitHub {
  // retry: { retries, baseMs, maxMs, jitter } 일부만 바꿀 수 있다. retries: 0이면 재시도하지 않는다.
  // fetchImpl·sleep·random·onRetry는 시험에서 바꿔 끼우기 위한 것이다.
  constructor({ token = process.env.GITHUB_TOKEN, repository = process.env.GITHUB_REPOSITORY,
    api = process.env.GITHUB_API_URL || 'https://api.github.com',
    retry = {}, fetchImpl = (...args) => fetch(...args), sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    random = Math.random, onRetry = logRetry } = {}) {
    if (!token || !repository) throw new Error('GITHUB_TOKEN과 GITHUB_REPOSITORY가 필요하다');
    this.token = token;
    this.repo = repository;
    this.api = api;
    this.server = process.env.GITHUB_SERVER_URL || 'https://github.com';
    this.retry = { ...RETRY_DEFAULTS, ...retry };
    this.fetchImpl = fetchImpl;
    this.sleep = sleep;
    this.random = random;
    this.onRetry = onRetry;
  }

  async request(method, url, body) {
    const target = url.startsWith('http') ? url : `${this.api}${url}`;
    const init = {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'collabo-automation',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    };
    const retries = RETRY_METHODS.has(method) ? this.retry.retries : 0;
    for (let attempt = 0; ; attempt += 1) {
      let response = null;
      let text = '';
      let failure = null;
      try {
        response = await this.fetchImpl(target, init);
        text = await response.text();
      } catch (error) {
        if (!isNetworkError(error)) throw error;
        // 응답은 받았는데 본문을 읽다 끊긴 경우도 실패다. 받은 응답을 성공으로 쓰지 않는다.
        response = null;
        failure = error;
      }
      if (response && response.ok) return { data: text ? JSON.parse(text) : null, link: response.headers.get('link') };

      const reason = failure ? networkErrorText(failure) : `${response.status} ${text.slice(0, 300)}`;
      const waitMs = attempt < retries ? retryWaitMs({ retry: this.retry, random: this.random, attempt, response }) : null;
      if (waitMs === null) {
        const note = attempt > 0 ? ` (${attempt}회 재시도 뒤에도 실패)` : '';
        throw new Error(`${method} ${url} → ${reason}${note}`, failure ? { cause: failure } : undefined);
      }
      this.onRetry({ method, url, attempt: attempt + 1, retries, waitMs, reason: reason.split('\n')[0].slice(0, 120) });
      await this.sleep(waitMs);
    }
  }

  async paginate(url) {
    const items = [];
    let next = `${url}${url.includes('?') ? '&' : '?'}per_page=100`;
    while (next) {
      const { data, link } = await this.request('GET', next);
      items.push(...data);
      const m = link && /<([^>]+)>;\s*rel="next"/.exec(link);
      next = m ? m[1] : null;
    }
    return items;
  }

  repoUrl() { return `${this.server}/${this.repo}`; }
  listIssues(label) { return this.paginate(`/repos/${this.repo}/issues?state=all&labels=${encodeURIComponent(label)}`); }
  async createIssue(fields) { return (await this.request('POST', `/repos/${this.repo}/issues`, fields)).data; }
  async updateIssue(number, fields) { return (await this.request('PATCH', `/repos/${this.repo}/issues/${number}`, fields)).data; }
  listComments(number) { return this.paginate(`/repos/${this.repo}/issues/${number}/comments`); }
  async createComment(number, body) { return (await this.request('POST', `/repos/${this.repo}/issues/${number}/comments`, { body })).data; }
  listLabels() { return this.paginate(`/repos/${this.repo}/labels`); }
  async createLabel(fields) { return (await this.request('POST', `/repos/${this.repo}/labels`, fields)).data; }
  async addLabels(number, labels) { return (await this.request('POST', `/repos/${this.repo}/issues/${number}/labels`, { labels })).data; }
  async removeLabel(number, name) {
    try { await this.request('DELETE', `/repos/${this.repo}/issues/${number}/labels/${encodeURIComponent(name)}`); } catch (error) {
      if (!/→ 404/.test(error.message)) throw error;
    }
  }
}

// 시험·로컬 미리보기용. 실제 API 대신 메모리에 기록하고 호출 내역을 남긴다.
export class MemoryGitHub {
  constructor({ repository = 'example-org/collabo', issues = [], labels = [], comments = {} } = {}) {
    this.repo = repository;
    this.issues = issues.map((issue) => ({ state: 'open', labels: [], assignees: [], ...issue }));
    this.labels = labels.map((label) => (typeof label === 'string' ? { name: label } : label));
    this.comments = comments;
    this.calls = [];
    this.nextId = 1000;
  }

  repoUrl() { return `https://github.com/${this.repo}`; }
  async listIssues(label) {
    return this.issues.filter((issue) => issue.labels.some((l) => (l.name || l) === label)).map((issue) => structuredClone(issue));
  }
  async createIssue(fields) {
    const number = this.issues.reduce((max, issue) => Math.max(max, issue.number), 0) + 1;
    const issue = { number, state: 'open', state_reason: null, body: '', ...fields,
      labels: (fields.labels || []).map((name) => ({ name })), assignees: (fields.assignees || []).map((login) => ({ login })) };
    this.issues.push(issue);
    this.calls.push(['createIssue', number, fields]);
    return structuredClone(issue);
  }
  async updateIssue(number, fields) {
    const issue = this.issues.find((i) => i.number === number);
    Object.assign(issue, fields);
    if (fields.labels) issue.labels = fields.labels.map((name) => ({ name }));
    if (fields.assignees) issue.assignees = fields.assignees.map((login) => ({ login }));
    this.calls.push(['updateIssue', number, fields]);
    return structuredClone(issue);
  }
  async listComments(number) { return structuredClone(this.comments[number] || []); }
  async createComment(number, body) {
    const comment = { id: this.nextId++, body, user: { login: 'github-actions[bot]', type: 'Bot' },
      html_url: `${this.repoUrl()}/issues/${number}#issuecomment-${this.nextId}` };
    (this.comments[number] ||= []).push(comment);
    this.calls.push(['createComment', number, body]);
    return structuredClone(comment);
  }
  async listLabels() { return structuredClone(this.labels); }
  async createLabel(fields) { this.labels.push(fields); this.calls.push(['createLabel', fields.name]); return fields; }
  async addLabels(number, labels) {
    const issue = this.issues.find((i) => i.number === number);
    for (const name of labels) if (!issue.labels.some((l) => l.name === name)) issue.labels.push({ name });
    this.calls.push(['addLabels', number, labels]);
  }
  async removeLabel(number, name) {
    const issue = this.issues.find((i) => i.number === number);
    issue.labels = issue.labels.filter((l) => l.name !== name);
    this.calls.push(['removeLabel', number, name]);
  }
}

export function argValue(argv, name, fallback = null) {
  const index = argv.indexOf(name);
  return index >= 0 && index + 1 < argv.length ? argv[index + 1] : fallback;
}
