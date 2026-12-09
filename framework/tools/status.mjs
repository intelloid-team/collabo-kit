// collabo 기록의 보고·승인 상태를 읽기 전용으로 조회한다(AGENT_PROTOCOL_v2 §10).
// v2.3의 framework/task-status.ps1을 옮겼다. 같은 기록에 같은 결과(JSON SchemaVersion 1)를 낸다.
// 본문·코드 블록은 상태 입력이 아니다. 예외는 result 본문 행 머리의 `Collabo-Closes: <addendum ID>, …`(규약 §11)뿐이다.
// CurrentStatus는 기록의 정합성을 반영한 조회값이며 실제 배포·고객 인수 판정이 아니다.
// 외부 패키지·원격 접속·캐시·원본 쓰기를 쓰지 않는다. 판정은 대소문자를 구분하고 OS와 관계없이 같다.
import fs from 'node:fs';
import path from 'node:path';

export const SCHEMA_VERSION = 1;

// frontmatter에서 읽는 키. 이 밖의 키는 건너뛴다. 값이 해석되지 않으면 그 기록은 확인 필요(unconfirmed)가 된다.
export const KNOWN_KEYS = new Set([
  'task_id', 'addendum_id', 'parent_task', 'title', 'priority', 'status', 'assigned_to',
  'agent_name', 'plan_id', 'result_id', 'previous_plan', 'previous_result', 'approval_status',
  'approved_by', 'approved_at', 'created_at', 'started_at', 'completed_at', 'depends_on',
  'renamed_from', 'combined', 'kind', 'estimated_duration_min', 'actual_duration_min', 'verification_status',
  'implementation_status', 'device_verification_status', 'deployment_status', 'customer_acceptance_status',
  // v2.2: 담당·승인·대상 제품과 다음 행동(알림·현황판 입력). 값은 사람 ID(framework/config/project.json).
  'owner', 'approver', 'products', 'next_actor', 'next_action',
]);
const LIST_KEYS = new Set(['depends_on', 'products']);
const SOURCE_EXTENSIONS = new Set(['.md', '.json', '.yaml', '.yml']);
const APPROVALS = ['approved', 'pending', 'rejected', 'revision_requested'];
const RESULT_STATUSES = ['completed', 'partial', 'blocked', 'failed'];
const PRIORITIES = ['P0', 'P1', 'P2', 'P3'];
const PLAN_STATES = {
  approved: 'execution_unconfirmed', pending: 'awaiting_plan_approval',
  revision_requested: 'revision_requested', rejected: 'plan_rejected',
};
const EVIDENCE_ASPECTS = ['implementation', 'verification', 'device_verification', 'deployment', 'customer_acceptance'];
const EVIDENCE_NOTE = '본문의 구현/시험/실기/배포/인수 근거는 연결된 결과에서 확인; 기록 밖 실제 상태는 미검증';

const ordinal = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const has = (value) => value !== null && value !== undefined && value !== '';
const text = (value) => (value === null || value === undefined ? '' : Array.isArray(value) ? value.map(text).join(' ') : String(value));
const parentOf = (id) => id.replace(/-addendum-[0-9]{2}$/, '');
const valueOf = (meta, key) => (meta.has(key) ? meta.get(key) : null);

function issue(code, message, source, severity) {
  return { Code: code, Message: message, Source: source, Severity: severity };
}

function addIssue(record, code, message, critical = false) {
  record.issues.push(issue(code, message, record.path, critical ? 'error' : 'warning'));
}

// ---- 파일 읽기 ----

const strictUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const lenientUtf8 = new TextDecoder('utf-8', { ignoreBOM: true });

function withoutBom(buffer) {
  return buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf ? buffer.subarray(3) : buffer;
}

// \r\n·\r·\n에서 나눈다. 마지막 줄바꿈 뒤에는 빈 줄을 만들지 않는다. UTF-8 여러 바이트 문자에는 이 두 바이트가 없다.
function splitLines(buffer) {
  const lines = [];
  let start = 0;
  for (let i = 0; i < buffer.length; i++) {
    const byte = buffer[i];
    if (byte !== 0x0a && byte !== 0x0d) continue;
    lines.push(buffer.subarray(start, i));
    if (byte === 0x0d && buffer[i + 1] === 0x0a) i++;
    start = i + 1;
  }
  if (start < buffer.length) lines.push(buffer.subarray(start));
  return lines;
}

function decodeStrict(bytes) {
  try {
    return strictUtf8.decode(bytes);
  } catch {
    throw new Error('UTF-8로 읽을 수 없는 바이트가 있다');
  }
}

// ---- frontmatter (단순 YAML 부분집합) ----

export function parseScalar(raw) {
  let value = raw.trim();
  let m = /^'((?:[^']|'')*)'\s*(?:#.*)?$/s.exec(value);
  if (m) return m[1].replaceAll("''", "'");
  if (value.startsWith('"')) {
    m = /^"((?:\\.|[^"\\])*)"\s*(?:#.*)?$/s.exec(value);
    if (!m) throw new Error('지원하지 않는 quoted scalar');
    return JSON.parse(`"${m[1]}"`);
  }
  value = value.replace(/\s+#.*$/s, '');
  if (value === 'null' || value === '~' || value === '') return null;
  if (/^[[\]{}>|!&*]/.test(value) || /:\s/.test(value)) {
    throw new Error('지원하지 않는 YAML 구조/태그/여러 줄 값');
  }
  return value.trim();
}

// 앞 frontmatter만 읽는다. 끝 구분자까지의 줄은 UTF-8이어야 한다(본문은 보지 않는다).
export function readHeader(file) {
  const data = new Map();
  const issues = [];
  const lines = splitLines(withoutBom(fs.readFileSync(file)));
  try {
    const line = (index) => (index < lines.length ? decodeStrict(lines[index]) : null);
    if (line(0) !== '---') throw new Error('파일 첫 행에 frontmatter가 없다');
    let closed = false;
    let listKey = null;
    for (let lineNumber = 2; lineNumber <= 1000; lineNumber++) {
      const current = line(lineNumber - 1);
      if (current === null) break;
      if (current.trim() === '---') {
        closed = true;
        break;
      }
      let m = /^([a-zA-Z_][a-zA-Z0-9_]*):\s*(.*)$/s.exec(current);
      if (m) {
        const key = m[1];
        let raw = m[2];
        listKey = null;
        if (!KNOWN_KEYS.has(key)) continue;
        if (data.has(key)) {
          issues.push(`duplicate_key:${key} (line ${lineNumber})`);
          data.set(key, null);
          continue;
        }
        try {
          if (LIST_KEYS.has(key)) {
            raw = raw.replace(/\s+#.*$/s, '').trim();
            if (raw === '') {
              listKey = key;
              data.set(key, []);
            } else if ((m = /^\[(.*)\]$/s.exec(raw))) {
              const inner = m[1];
              data.set(key, inner.trim() ? inner.split(',').map(parseScalar) : []);
            } else {
              data.set(key, [parseScalar(raw)]);
            }
          } else {
            data.set(key, parseScalar(raw));
          }
        } catch {
          issues.push(`unsupported_value:${key} (line ${lineNumber})`);
          data.set(key, null);
        }
      } else if (listKey && (m = /^\s+-\s+(.+)$/s.exec(current))) {
        try {
          data.get(listKey).push(parseScalar(m[1]));
        } catch {
          issues.push(`unsupported_value:${listKey} (line ${lineNumber})`);
        }
      } else if (/^\S/.test(current) && !current.startsWith('#')) {
        issues.push(`unsupported_header_line:${lineNumber}`);
      }
    }
    if (!closed) throw new Error('frontmatter 종료 구분자가 없거나 1000행 제한을 초과했다');
  } catch (error) {
    issues.push(`invalid_header:${error.message}`);
  }
  return { data, issues };
}

// frontmatter 뒤 본문에서 코드 블록 밖의 `Collabo-Closes:` 행만 읽는다. 뒤의 설명 문장은 해석하지 않는다.
export function readClosures(file) {
  const ids = [];
  let inHeader = true;
  let fence = null;
  let lineNumber = 0;
  for (const bytes of splitLines(withoutBom(fs.readFileSync(file)))) {
    const line = lenientUtf8.decode(bytes);
    lineNumber++;
    if (inHeader) {
      if (lineNumber > 1 && line.trim() === '---') inHeader = false;
      continue;
    }
    let m = /^\s*(`{3,}|~{3,})/.exec(line);
    if (m) {
      if (fence === null) fence = m[1];
      else if (m[1].startsWith(fence)) fence = null;
      continue;
    }
    m = /^Collabo-Closes:\s*(task-[0-9]{4}-addendum-[0-9]{2}(?:\s*,\s*task-[0-9]{4}-addendum-[0-9]{2})*)/.exec(line);
    if (fence === null && m) {
      for (const id of m[1].split(/\s*,\s*/)) if (!ids.includes(id)) ids.push(id);
    }
  }
  return ids;
}

// ---- 시각 ----
// .NET DateTimeOffset처럼 0001-01-01부터의 100ns 단위(UTC)로 비교한다. ms로 줄이면 소수 7자리 시각의 앞뒤가 바뀔 수 있다.

const TICKS_PER_SECOND = 10000000n;
const TICKS_PER_DAY = 864000000000n;
const MAX_TICKS = 3155378975999999999n;
const DAYS_BEFORE_MONTH = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
const ISO_TIME = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.([0-9]+))?)?(?:Z|([+-])([0-9]{2}):([0-9]{2}))$/;

const isLeap = (year) => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);

function utcTicks(year, month, day, hour, minute, second, fraction, offsetMinutes) {
  if (year < 1 || month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return null;
  const monthDays = [31, isLeap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (day > monthDays) return null;
  const before = year - 1;
  const days = before * 365 + Math.floor(before / 4) - Math.floor(before / 100) + Math.floor(before / 400)
    + DAYS_BEFORE_MONTH[month - 1] + (month > 2 && isLeap(year) ? 1 : 0) + day - 1;
  const local = BigInt(days) * TICKS_PER_DAY + BigInt(hour * 3600 + minute * 60 + second) * TICKS_PER_SECOND + BigInt(fraction);
  const utc = local - BigInt(offsetMinutes * 60) * TICKS_PER_SECOND;
  return utc < 0n || utc > MAX_TICKS ? null : utc;
}

// 시간대를 포함한 ISO 8601 값만 시각으로 본다. 소수는 7자리(100ns)까지 쓰고 나머지는 버린다.
export function parseTime(raw) {
  if (typeof raw !== 'string') return null;
  const m = ISO_TIME.exec(raw);
  if (!m) return null;
  let offset = 0;
  if (m[8]) {
    const hours = Number(m[9]);
    const minutes = Number(m[10]);
    if (minutes > 59 || hours * 60 + minutes > 14 * 60) return null;
    offset = (m[8] === '-' ? -1 : 1) * (hours * 60 + minutes);
  }
  const fraction = m[7] ? Number(`${m[7]}0000000`.slice(0, 7)) : 0;
  return utcTicks(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0), fraction, offset);
}

function fileStampTicks(relative) {
  const m = /([0-9]{8}T[0-9]{6}Z)\.[^.]+$/.exec(relative);
  if (!m) return null;
  const s = m[1];
  return utcTicks(Number(s.slice(0, 4)), Number(s.slice(4, 6)), Number(s.slice(6, 8)),
    Number(s.slice(9, 11)), Number(s.slice(11, 13)), Number(s.slice(13, 15)), 0, 0);
}

function recordTime(record) {
  const key = record.kind === 'result' ? 'completed_at' : 'created_at';
  const valid = parseTime(valueOf(record.meta, key));
  if (valid !== null) return valid;
  addIssue(record, 'missing_timestamp', `유효한 ${key} 없음: 파일명 시각은 표시 순서에만 사용`, true);
  return fileStampTicks(record.path) ?? 0n;
}

// ---- 기록 ----

// 점(.)으로 시작하는 파일은 OS와 관계없이 건너뛴다. 이름은 문자 코드 순으로 정렬한다.
function listSourceFiles(dir) {
  const names = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || !SOURCE_EXTENSIONS.has(path.extname(entry.name))) continue;
    let isFile = entry.isFile();
    if (entry.isSymbolicLink()) {
      try {
        isFile = fs.statSync(path.join(dir, entry.name)).isFile();
      } catch {
        isFile = false;
      }
    }
    if (isFile) names.push(entry.name);
  }
  return names.sort(ordinal);
}

function readArtifact(full, name, collaboRoot, location) {
  const relative = path.relative(path.dirname(collaboRoot), full).replaceAll('\\', '/');
  const record = {
    path: relative, fullPath: full, taskId: null, kind: 'note', meta: new Map(), issues: [],
    time: 0n, previous: null, approval: 'unknown', approvalSource: null, approvalTime: null, plan: null, closes: [],
  };
  const extension = path.extname(name);
  const base = name.slice(0, name.length - extension.length);
  const idMatch = /^(task-[0-9]{4}(?:-addendum-[0-9]{2})?)(?:-|$)/.exec(base);
  if (!idMatch) return null;
  const fileId = idMatch[1];
  if (extension !== '.md') {
    // narrative .md가 있으면 JSON/YAML sidecar는 중복 상태 입력으로 읽지 않는다.
    if (location === 'common' && fs.existsSync(`${full.slice(0, full.length - extension.length)}.md`)) return null;
    if (location !== 'tasks' && !/-(plan|result|combined)-/.test(base)) return null;
    record.taskId = fileId;
    record.kind = location === 'tasks' ? 'request' : /-plan-/.test(base) ? 'plan' : 'result';
    addIssue(record, 'unsupported_format', '첫 버전은 Markdown frontmatter만 해석한다', true);
    return record;
  }
  const header = readHeader(full);
  record.meta = header.data;
  const task = valueOf(record.meta, 'task_id');
  const addendum = valueOf(record.meta, 'addendum_id');
  record.taskId = has(addendum) ? addendum : has(task) ? task : fileId;
  if (location === 'tasks') record.kind = 'request';
  else if (has(valueOf(record.meta, 'result_id')) || /-(result|combined)-/.test(base)) record.kind = 'result';
  else if (/-plan-/.test(base)) record.kind = 'plan';
  else if (has(valueOf(record.meta, 'plan_id')) && has(valueOf(record.meta, 'approval_status'))) record.kind = 'approval';
  else return null;
  for (const message of header.issues) addIssue(record, 'header_error', message, true);
  if (!/^task-[0-9]{4}(?:-addendum-[0-9]{2})?$/.test(record.taskId)) {
    addIssue(record, 'invalid_task_id', '유효한 task/addendum 식별자가 없다', true);
    record.taskId = fileId;
  }
  if (!has(task) && !has(addendum)) addIssue(record, 'missing_task_id', 'frontmatter 식별자 없음', true);
  if (record.taskId !== fileId) {
    if (!has(addendum) && fileId.startsWith(`${record.taskId}-addendum-`)) {
      record.taskId = fileId;
      addIssue(record, 'legacy_parent_id', '부모 task_id만 기록돼 같은 부모의 파일명으로 addendum을 분리함');
    } else {
      addIssue(record, 'task_id_conflict', `파일명 ${fileId} 와 header ${record.taskId} 불일치`, true);
    }
  }
  if (has(addendum) && has(task) && task !== addendum && task !== parentOf(addendum)) {
    addIssue(record, 'parent_id_conflict', 'task_id와 addendum_id가 다른 부모를 가리킴', true);
  }
  const parent = valueOf(record.meta, 'parent_task');
  if (has(parent) && record.taskId.includes('-addendum-') && parent !== parentOf(record.taskId)) {
    addIssue(record, 'parent_id_conflict', 'parent_task와 addendum_id 불일치', true);
  }
  record.time = recordTime(record);
  if (record.kind === 'result') record.closes = readClosures(full);
  return record;
}

function selectReference(record, id, records, kind, familyFallback) {
  const key = kind === 'plan' ? 'plan_id' : 'result_id';
  let candidates = records.filter((r) => r.kind === kind && r.taskId === record.taskId && valueOf(r.meta, key) === id);
  if (!candidates.length && familyFallback) {
    const family = parentOf(record.taskId);
    candidates = records.filter((r) => r.kind === kind && parentOf(r.taskId) === family && valueOf(r.meta, key) === id);
    if (candidates.length === 1) {
      addIssue(record, 'family_reference', `이전 ${kind} 은 같은 부모의 별도 범위 ${candidates[0].taskId}; 완료 상태는 전파하지 않음`);
    }
  }
  if (candidates.length > 1) {
    const agent = valueOf(record.meta, 'agent_name');
    const sameAgent = candidates.filter((r) => valueOf(r.meta, 'agent_name') === agent);
    if (sameAgent.length === 1) candidates = sameAgent;
  }
  if (candidates.length !== 1) {
    const code = candidates.length ? 'ambiguous_reference' : 'missing_reference';
    addIssue(record, code, `${kind} ${id} 연결 후보 ${candidates.length}개 (task/agent 범위)`, true);
    return null;
  }
  return candidates[0];
}

function chainIssues(record) {
  const issues = [];
  const seen = new Set();
  for (let cursor = record; cursor; cursor = cursor.previous) {
    if (seen.has(cursor.path)) {
      issues.push(issue('chain_cycle', 'previous 체인 순환', cursor.path, 'error'));
      break;
    }
    seen.add(cursor.path);
    issues.push(...cursor.issues);
  }
  return issues;
}

// 명시적 previous 체인의 끝을 우선한다. 시각이 같으면 정상 완료로 확정하지 않는다.
function latest(records) {
  if (!records.length) return null;
  const referenced = new Set();
  for (const record of records) {
    if (record.previous && record.previous.taskId === record.taskId) referenced.add(record.previous.path);
  }
  let heads = records.filter((r) => !referenced.has(r.path));
  if (!heads.length) heads = records;
  const sorted = [...heads].sort((a, b) => (a.time === b.time ? ordinal(a.path, b.path) : a.time > b.time ? -1 : 1));
  if (sorted.length > 1 && sorted[0].time === sorted[1].time) {
    addIssue(sorted[0], 'ambiguous_latest', '최신 시각이 동일한 기록이 여러 개다; 파일명으로 정상 완료를 결정하지 않음', true);
  }
  return sorted[0];
}

function sortedUnique(issues) {
  const sorted = [...issues].sort((a, b) => ordinal(a.Source, b.Source) || ordinal(a.Code, b.Code) || ordinal(a.Message, b.Message));
  return sorted.filter((x, i) => i === 0 || x.Source !== sorted[i - 1].Source || x.Code !== sorted[i - 1].Code || x.Message !== sorted[i - 1].Message);
}

function isDirectory(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

// root는 collabo 폴더 또는 그것을 담은 프로젝트 폴더다.
export function resolveCollaboRoot(root) {
  const resolved = path.resolve(root);
  if (!fs.existsSync(resolved)) throw new Error(`경로가 없다: ${root}`);
  const collabo = isDirectory(path.join(resolved, 'tasks')) ? resolved : path.join(resolved, 'collabo');
  for (const dir of ['tasks', 'agents/common']) {
    if (!isDirectory(path.join(collabo, dir))) throw new Error(`필수 디렉터리 없음: ${dir}`);
  }
  return collabo;
}

// ---- 조회 단계: v2.3 Get-TaskStatusReport와 같은 순서로 진행한다 ----

function readRecords(collabo) {
  const all = [];
  let sourceCount = 0;
  for (const location of ['tasks', 'common']) {
    const dir = location === 'tasks' ? path.join(collabo, 'tasks') : path.join(collabo, 'agents', 'common');
    for (const name of listSourceFiles(dir)) {
      sourceCount++;
      const record = readArtifact(path.join(dir, name), name, collabo, location);
      if (record) all.push(record);
    }
  }
  return { all, sourceCount };
}

// ID 중복을 표시하고 previous 체인과 독립 승인 기록을 연결한다.
function linkRecords(all) {
  // ID는 task + agent + 종류의 namespace 안에서만 중복 판정한다.
  const idGroups = new Map();
  for (const record of all) {
    if (record.kind !== 'plan' && record.kind !== 'result') continue;
    const key = record.kind === 'plan' ? 'plan_id' : 'result_id';
    const group = `${record.taskId}|${record.kind}|${text(valueOf(record.meta, 'agent_name'))}|${text(valueOf(record.meta, key))}`;
    if (!idGroups.has(group)) idGroups.set(group, []);
    idGroups.get(group).push(record);
  }
  for (const group of idGroups.values()) {
    if (group.length > 1) for (const record of group) addIssue(record, 'duplicate_artifact_id', '같은 task/agent/종류의 식별자가 중복됨', true);
  }
  for (const record of all) {
    if (record.kind === 'plan' || record.kind === 'result') {
      const key = record.kind === 'plan' ? 'plan_id' : 'result_id';
      if (!has(valueOf(record.meta, key))) addIssue(record, 'missing_artifact_id', `${key} 없음`, true);
      const previous = valueOf(record.meta, record.kind === 'plan' ? 'previous_plan' : 'previous_result');
      if (has(previous)) {
        record.previous = selectReference(record, previous, all, record.kind, true);
        if (record.previous && record.previous.time > record.time) {
          addIssue(record, 'chain_time_conflict', 'previous 기록의 시각이 현재 기록보다 늦음', true);
        }
      }
    }
    if (record.kind === 'approval') record.plan = selectReference(record, valueOf(record.meta, 'plan_id'), all, 'plan', false);
  }
}

// plan마다 승인 값과 근거를 정한다. 같은 plan을 가리키는 독립 승인 기록이 plan보다 늦으면 그것을 쓴다.
function resolvePlanApprovals(all) {
  for (const plan of all.filter((r) => r.kind === 'plan')) {
    plan.approval = valueOf(plan.meta, 'approval_status');
    plan.approvalSource = plan.path;
    const approval = latest(all.filter((r) => r.kind === 'approval' && r.plan && r.plan.path === plan.path));
    if (approval && approval.time >= plan.time) {
      plan.approval = valueOf(approval.meta, 'approval_status');
      plan.approvalSource = approval.path;
      plan.issues.push(...approval.issues);
    }
    if (!APPROVALS.includes(plan.approval)) {
      addIssue(plan, 'unknown_approval', `비표준 승인 값: ${text(plan.approval)}`, true);
      plan.approval = 'unknown';
    }
    if (plan.approval === 'approved') {
      const approvalMeta = approval && plan.approvalSource === approval.path ? approval.meta : plan.meta;
      if (!has(valueOf(approvalMeta, 'approved_by')) || !has(valueOf(approvalMeta, 'approved_at'))) {
        addIssue(plan, 'missing_approval_evidence', 'approved이나 승인자/승인 시각 누락', true);
      }
      plan.approvalTime = parseTime(valueOf(approvalMeta, 'approved_at'));
      if (plan.approvalTime === null) addIssue(plan, 'invalid_approval_time', '승인 시각이 timezone을 포함한 ISO8601 값이 아님', true);
    }
  }
}

// result마다 plan을 연결하고 결과 상태·승인 근거·승인 시각을 확인한다.
function checkResults(all) {
  for (const result of all.filter((r) => r.kind === 'result')) {
    const id = valueOf(result.meta, 'plan_id');
    if (has(id)) result.plan = selectReference(result, id, all, 'plan', false);
    else addIssue(result, 'missing_result_plan', 'result의 plan_id 없음', true);
    const status = valueOf(result.meta, 'status');
    if (!RESULT_STATUSES.includes(status)) addIssue(result, 'unknown_result_status', `비표준 결과 상태: ${text(status)}`, true);
    if (result.plan && result.plan.approval !== 'approved') {
      addIssue(result, 'result_without_approval', '연결된 계획에 명시적 승인 기록 없음', true);
    }
    if (result.plan && result.plan.approvalTime !== null && result.plan.approvalTime > result.time) {
      addIssue(result, 'approval_after_result', '승인 기록 시각보다 result 완료 시각이 빠름; 소급 승인으로 추정하지 않음', true);
    }
  }
}

// task(또는 addendum) ID별 기록 묶음. ID의 문자 코드 순이고 묶음 안은 읽은 순서다.
function groupByTask(all) {
  const entities = new Map();
  for (const record of all) {
    if (!entities.has(record.taskId)) entities.set(record.taskId, []);
    entities.get(record.taskId).push(record);
  }
  return [...entities].sort((a, b) => ordinal(a[0], b[0]));
}

// 한 task의 조회 행. 마감 행·상속·의존성은 모든 행을 만든 뒤 finishRows에서 채운다.
function buildRow(taskId, group) {
  const requests = group.filter((r) => r.kind === 'request');
  const plans = group.filter((r) => r.kind === 'plan');
  const results = group.filter((r) => r.kind === 'result');
  const issues = group.flatMap((r) => r.issues);
  const request = requests.length === 1 ? requests[0] : null;
  if (requests.length !== 1) {
    issues.push(issue('request_count', `요청서 ${requests.length}개: 정본 미확인`, requests.map((r) => r.path).join(', '), 'error'));
  }
  const latestPlan = latest(plans);
  const latestResult = latest(results);
  let state = 'pending';
  let reported = 'none';
  let approval = 'none';
  let approvalSource = null;
  const active = [];
  if (request) active.push(...request.issues);
  if (latestResult) {
    reported = valueOf(latestResult.meta, 'status');
    state = reported;
    active.push(...chainIssues(latestResult));
    if (latestResult.plan) {
      active.push(...chainIssues(latestResult.plan));
      approval = latestResult.plan.approval;
      approvalSource = latestResult.plan.approvalSource;
    }
  }
  // 새 계획과 이전 결과는 별도로 보여준다. 초기 pending 요청서는 최신 결과를 덮지 않는다.
  const unhandledPlan = latestPlan !== null && (latestResult === null || latestResult.plan === null
    || (latestPlan.path !== latestResult.plan.path && latestPlan.time > latestResult.plan.time));
  if (unhandledPlan) {
    approval = latestPlan.approval;
    approvalSource = latestPlan.approvalSource;
    state = PLAN_STATES[approval] ?? 'unconfirmed';
    active.push(...chainIssues(latestPlan));
  }
  const sourceStatus = request ? valueOf(request.meta, 'status') : null;
  if (latestResult === null && latestPlan === null && has(sourceStatus) && sourceStatus !== 'pending') {
    reported = sourceStatus;
    state = 'unconfirmed';
    issues.push(issue('request_only_status', '요청서 상태만 있고 결과/승인 증거 없음', request.path, 'warning'));
  }
  issues.push(...active);
  if (requests.length !== 1 || active.some((x) => x.Severity === 'error')) state = 'unconfirmed';
  let priority = request ? valueOf(request.meta, 'priority') : null;
  let dependencies = request ? (valueOf(request.meta, 'depends_on') ?? []).filter(has) : [];
  if (latestPlan && latestPlan.approval === 'approved' && !chainIssues(latestPlan).some((x) => x.Severity === 'error')) {
    if (has(valueOf(latestPlan.meta, 'priority'))) priority = valueOf(latestPlan.meta, 'priority');
    if (latestPlan.meta.has('depends_on')) dependencies = (valueOf(latestPlan.meta, 'depends_on') ?? []).filter(has);
  }
  if (!PRIORITIES.includes(priority)) priority = 'unknown';
  const evidence = {};
  for (const aspect of EVIDENCE_ASPECTS) {
    const value = latestResult ? valueOf(latestResult.meta, `${aspect}_status`) : null;
    evidence[aspect] = has(value) ? value : 'unknown';
  }
  // v2.2: 담당·승인·제품은 요청서 값, 다음 행동은 최신 기록(처리되지 않은 새 계획 > 최신 결과 > 요청서)의 명시값이다.
  // 값이 없으면 null로 두고 계산하지 않는다. 상태별 기본 행동자는 알림 도구가 설정 파일 규칙으로 정한다.
  const requestMeta = request ? request.meta : new Map();
  const nextSource = unhandledPlan ? latestPlan : latestResult ?? request;
  const nextMeta = nextSource ? nextSource.meta : new Map();
  return {
    TaskId: taskId,
    ParentTask: parentOf(taskId),
    Title: request ? valueOf(request.meta, 'title') : null,
    Priority: priority,
    DependsOn: dependencies,
    DependencyState: [],
    SourceStatus: sourceStatus,
    CurrentStatus: state,
    ReportedStatus: reported,
    PlanApproval: approval,
    ApprovalSource: approvalSource,
    RequestPaths: requests.map((r) => r.path),
    PlanPath: latestPlan ? latestPlan.path : null,
    ResultPath: latestResult ? latestResult.path : null,
    ClosedBy: null,
    ResultPlanPath: latestResult && latestResult.plan ? latestResult.plan.path : null,
    RenamedFrom: request ? valueOf(request.meta, 'renamed_from') : null,
    AssignedTo: valueOf(requestMeta, 'assigned_to'),
    Owner: valueOf(requestMeta, 'owner'),
    Approver: valueOf(requestMeta, 'approver'),
    Products: (valueOf(requestMeta, 'products') ?? []).filter(has),
    NextActor: valueOf(nextMeta, 'next_actor'),
    NextAction: valueOf(nextMeta, 'next_action'),
    NextSource: nextSource ? nextSource.path : null,
    RelatedAddenda: [],
    OpenAddenda: [],
    Evidence: evidence,
    EvidenceNote: EVIDENCE_NOTE,
    Diagnostics: sortedUnique(issues),
  };
}

// ID별 행과 재명명 이전 ID. 이전 ID는 그 ID의 행이 없고 가리키는 행이 하나일 때만 풀린다.
function indexRows(rows) {
  const byId = new Map();
  const aliases = new Map();
  for (const row of rows) {
    byId.set(row.TaskId, row);
    if (has(row.RenamedFrom)) {
      if (!aliases.has(row.RenamedFrom)) aliases.set(row.RenamedFrom, []);
      aliases.get(row.RenamedFrom).push(row.TaskId);
    }
  }
  const resolveAlias = (id) => (!byId.has(id) && aliases.has(id) && aliases.get(id).length === 1 ? aliases.get(id)[0] : id);
  return { byId, resolveAlias };
}

// §11: 자체 result 없이 같은 부모의 result 본문 `Collabo-Closes:` 행으로 마감한 addendum은 completed로 보고 그 result를 근거로 둔다.
function applyClosures(all, byId) {
  for (const closer of all.filter((r) => r.kind === 'result' && r.closes.length)) {
    const family = parentOf(closer.taskId);
    for (const target of closer.closes) {
      const row = byId.get(target);
      let problem = null;
      if (parentOf(target) !== family) problem = `같은 부모의 addendum만 마감할 수 있다: ${target}`;
      else if (!row || !row.RequestPaths.length) problem = `마감할 addendum 요청서가 없다: ${target}`;
      else if (has(row.ClosedBy)) problem = `이미 다른 result가 마감했다: ${target}`;
      else if (has(row.ResultPath)) problem = `자체 result가 있어 마감 행을 적용하지 않는다: ${target}`;
      else if (row.CurrentStatus === 'unconfirmed') problem = `기록 확인이 필요해 마감 행을 적용하지 않는다: ${target}`;
      if (problem) {
        if (byId.has(closer.taskId)) byId.get(closer.taskId).Diagnostics.push(issue('closure_not_applied', problem, closer.path, 'warning'));
        continue;
      }
      row.CurrentStatus = 'completed';
      row.ReportedStatus = 'completed';
      row.ResultPath = closer.path;
      row.ClosedBy = closer.path;
    }
  }
}

// 열린 addendum, addendum의 담당·승인·제품 상속, 의존 task 상태와 순환을 채운다.
function finishRows(rows, byId, resolveAlias) {
  for (const row of rows) {
    if (row.TaskId === row.ParentTask) {
      row.RelatedAddenda = rows.filter((r) => r.TaskId !== row.TaskId && r.ParentTask === row.TaskId).map((r) => r.TaskId);
      row.OpenAddenda = row.RelatedAddenda.filter((id) => byId.get(id).CurrentStatus !== 'completed');
    } else if (byId.has(row.ParentTask)) {
      // addendum에 담당·승인·제품이 없으면 부모 요청서 값을 이어받는다(부모 값은 상속하지 않은 원값).
      const parentRow = byId.get(row.ParentTask);
      if (!has(row.Owner)) row.Owner = parentRow.Owner;
      if (!has(row.Approver)) row.Approver = parentRow.Approver;
      if (!row.Products.length) row.Products = [...parentRow.Products];
    }
    const source = row.RequestPaths.join(', ');
    row.DependencyState = row.DependsOn.map((dependency) => {
      const target = resolveAlias(dependency);
      return { TaskId: dependency, ResolvedTaskId: target, Status: byId.has(target) ? byId.get(target).CurrentStatus : 'missing' };
    });
    for (const dependency of row.DependencyState) {
      if (dependency.Status !== 'completed') {
        row.Diagnostics.push(issue('dependency_not_complete', `${dependency.TaskId}: ${dependency.Status}`, source, 'warning'));
      }
    }
    // 의존성 순환은 준비 상태 경고이며 기존의 결과 선언을 자동 취소하지 않는다.
    const pending = row.DependencyState.map((d) => d.ResolvedTaskId);
    const seen = new Set();
    while (pending.length) {
      const next = pending.pop();
      if (next === row.TaskId) {
        row.Diagnostics.push(issue('dependency_cycle', 'depends_on 순환', source, 'warning'));
        break;
      }
      if (seen.has(next)) continue;
      seen.add(next);
      if (!byId.has(next)) continue;
      for (const child of byId.get(next).DependsOn) pending.push(resolveAlias(child));
    }
  }
}

// --task는 그 task와 addendum을 고른다(재명명 이전 ID도 받는다). 정렬은 ID 순 또는 우선순위·ID 순이다.
function selectRows(rows, task, order, resolveAlias) {
  let selected = rows;
  if (task) {
    const filter = resolveAlias(task);
    selected = rows.filter((r) => r.TaskId === filter || r.TaskId.startsWith(`${filter}-addendum-`));
    if (!selected.length) throw new Error(`task를 찾을 수 없거나 재명명 참조가 모호함: ${task}`);
  }
  return [...selected].sort(order === 'priority'
    ? (a, b) => ordinal(a.Priority, b.Priority) || ordinal(a.TaskId, b.TaskId)
    : (a, b) => ordinal(a.TaskId, b.TaskId));
}

export function buildStatusReport(root, { task = null, order = 'id' } = {}) {
  const collabo = resolveCollaboRoot(root);
  const { all, sourceCount } = readRecords(collabo);
  linkRecords(all);
  resolvePlanApprovals(all);
  checkResults(all);
  const rows = groupByTask(all).map(([taskId, group]) => buildRow(taskId, group));
  const { byId, resolveAlias } = indexRows(rows);
  applyClosures(all, byId);
  finishRows(rows, byId, resolveAlias);
  return {
    SchemaVersion: SCHEMA_VERSION, SourceRoot: collabo, SourceCount: sourceCount, ArtifactCount: all.length,
    TotalTaskCount: rows.length, Order: order, Rows: selectRows(rows, task, order, resolveAlias),
  };
}

// ---- 출력 ----

function evidenceLinks(row) {
  return [...new Set([...row.RequestPaths, row.PlanPath, row.ResultPath, row.ApprovalSource].filter(has))].sort(ordinal);
}

export function formatJson(report) {
  return JSON.stringify(report, null, 2);
}

export function formatMarkdown(report) {
  const lines = [
    '원본 기록 기반 조회 — 실제 설치/인수 상태가 아니다. `unconfirmed`는 증거·체인 확인 필요, `execution_unconfirmed`는 승인 후 실행 기록 없음이다.',
    '구현/자동검증/실기/배포/인수의 명시적 메타데이터는 JSON `Evidence`에 표시한다. 본문만 있는 증거는 원본 링크에서 확인한다.',
    '',
    '| Task | 우선순위 | 조회 상태 | 보고 상태 | 계획 승인 | 열린 addendum | 근거 / 경고 |',
    '|---|---|---|---|---|---|---|',
  ];
  for (const row of report.Rows) {
    const sources = evidenceLinks(row).map((p) => `[${p.slice(p.lastIndexOf('/') + 1)}](${p})`).join('<br>');
    const warnings = row.Diagnostics.map((d) => `${d.Code}: ${d.Message}`.replaceAll('|', '&#124;').replaceAll('\n', ' ')).join('<br>');
    lines.push(`| ${row.TaskId} | ${row.Priority} | ${row.CurrentStatus} | ${text(row.ReportedStatus)} | ${row.PlanApproval} | ${row.OpenAddenda.join(', ')} | ${sources}<br>${warnings} |`);
  }
  return lines.join('\n');
}

// v2.3 도구의 표 배치(열 폭은 가장 긴 값, 숫자 열은 오른쪽 맞춤, 열 사이 한 칸)를 그대로 만든다.
function formatColumns(rows, columns) {
  const cells = rows.map((row) => columns.map((c) => text(c.value(row))));
  const widths = columns.map((c, i) => Math.max(c.name.length, ...cells.map((line) => line[i].length)));
  const render = (values, filler) => values.map((v, i) => (columns[i].right ? v.padStart(widths[i], filler) : v.padEnd(widths[i], filler))).join(' ');
  return [render(columns.map((c) => c.name), ' '), render(columns.map((c) => '-'.repeat(c.name.length)), ' '), ...cells.map((line) => render(line, ' '))];
}

export function formatTable(report, { task = null } = {}) {
  const lines = ['원본 보고/승인 조회 (실제 설치/고객 인수 미검증). pending 요청서는 초기 기록이다.', ''];
  if (report.Rows.length) {
    lines.push(...formatColumns(report.Rows, [
      { name: 'TaskId', value: (r) => r.TaskId },
      { name: 'Priority', value: (r) => r.Priority },
      { name: 'CurrentStatus', value: (r) => r.CurrentStatus },
      { name: 'ReportedStatus', value: (r) => r.ReportedStatus },
      { name: 'PlanApproval', value: (r) => r.PlanApproval },
      { name: 'OpenAddenda', value: (r) => r.OpenAddenda.length, right: true },
      { name: 'Warnings', value: (r) => r.Diagnostics.length, right: true },
    ]), '', '');
  }
  if (task) {
    for (const row of report.Rows) {
      lines.push(`${row.TaskId}: ${text(row.Title)}`, ...evidenceLinks(row));
      for (const d of row.Diagnostics) lines.push(`  [${d.Severity}/${d.Code}] ${d.Message} — ${d.Source}`);
    }
  } else {
    lines.push('근거/경고 상세: --task task-NNNN 또는 --format markdown/json. 우선순위 조회: --order priority.');
  }
  return lines.join('\n');
}

export function formatStatus(report, format, options = {}) {
  if (format === 'json') return formatJson(report);
  if (format === 'markdown') return formatMarkdown(report);
  return formatTable(report, options);
}
