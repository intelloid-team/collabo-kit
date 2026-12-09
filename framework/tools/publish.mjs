// 외부 게시물 생성 (AGENT_PROTOCOL_v2 §12.3). 외부 독자는 협업 저장소를 볼 수 없으므로 게시물만으로 읽히게 만든다.
//   node framework/tools/collabo.mjs publish --out <대상 저장소>/<publish.path>
//  - <out>: 현황 요약. 기준 시각 행만 바뀐 날은 다시 쓰지 않는다.
//  - <out 폴더>/기록/: 게시 대상 제품 task의 요청서·plan·result 원문과 규약·지침(publish.include). threads/는 넣지 않는다.
//    원문은 그대로 옮기고 로컬 절대 경로만 줄인다. token·비밀 키로 보이는 값이 있는 파일은 보류하고 경고한다.
// 바뀐 것이 있으면 stdout과 GITHUB_OUTPUT의 changed=true로 알린다.
// 게시물에 쓰는 기록 작성 주체 이름(publish.publisher)과 상태 안내 문장(publish.status_note)은 설정으로 정한다.
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, STATUS, CLAIM_ACTION, enrichRow, inIssueScope, displayName, kstText, productsOf } from './lib.mjs';

export const RECORDS = '기록';
const INDEX = 'README.md';
const TEXT_EXT = new Set(['.md', '.json', '.yaml', '.yml', '.txt']);
const ID_PREFIX = /^(task-\d{4}(?:-addendum-\d{2})?)[-.]/;
const ORDER = ['blocked', 'failed', 'awaiting_plan_approval', 'revision_requested', 'execution_unconfirmed',
  'partial', 'unconfirmed', 'pending', 'completed'];
const STAMP = /^> 기준: .*$/m;
// 고객용 기본 행동 문구. 내부 용어(addendum·result 발행)를 쓰지 않는다. 문서에 next_action을 적었으면 그 문구를 쓴다.
const CUSTOMER_ACTION = {
  pending: '계획 작성',
  awaiting_plan_approval: '계획 검토·승인',
  revision_requested: '계획 수정',
  execution_unconfirmed: '작업 수행·결과 보고',
  partial: '남은 범위 진행 또는 후속 작업 정의',
  blocked: '막힌 원인 해소 결정',
  failed: '재작업 여부 결정',
  unconfirmed: '작업 기록 정리',
};
// 협업 기록에 있으면 안 되는 값. 걸린 파일은 게시하지 않는다.
// 그 밖의 값(시험 환경 계정, 내부 주소, 접속 정보 등)을 공개할지는 프로젝트가 정한다(PROJECT.md 외부 게시).
export const HOLD = [
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/],
  ['비밀 키', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['AWS 접근 키', /\bAKIA[0-9A-Z]{16}\b/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
];
const DAY = 24 * 3600 * 1000;
const DEFAULT_STATUS_NOTE = '상태는 작업 기록 기준입니다. 배포·현장 적용·인수 완료를 뜻하지 않습니다.';

const wanted = (config, products) => products.some((product) => config.publish.products.includes(product));

// 한글 이름 뒤 주격 조사: 마지막 글자에 받침이 있으면 '이', 없으면(한글이 아니어도) '가'.
export function withSubject(name) {
  const code = name.charCodeAt(name.length - 1) - 0xac00;
  return `${name}${code >= 0 && code < 11172 && code % 28 ? '이' : '가'}`;
}

// 게시물에 쓰는 문장. 작성 주체 이름이 없으면 이름 없이 쓴다.
export function publishTexts(config) {
  const publisher = config.publish.publisher || null;
  return {
    source: `${publisher ? `${publisher} ` : ''}작업 기록(요청·계획·결과)에서 평일 하루 한 번 자동으로 만듭니다. 직접 고치지 마세요.`,
    statusNote: config.publish.status_note || DEFAULT_STATUS_NOTE,
    unconfirmed: `작업 기록끼리 맞지 않는 부분이 있어 ${publisher ? `${withSubject(publisher)} ` : ''}정리 중입니다. 작업 실패를 뜻하지 않습니다.`,
    mirror: `${publisher ? `${publisher} ` : ''}협업 저장소에서 자동으로 옮긴 원문입니다. 직접 고치지 마세요.`,
  };
}

export function selectRows(status, config, { repoRoot = REPO_ROOT } = {}) {
  const rowsById = new Map(status.Rows.map((row) => [row.TaskId, row]));
  return status.Rows.filter((row) => inIssueScope(row.TaskId, config))
    .map((row) => enrichRow(row, config, { repoRoot, rowsById }))
    .filter((info) => wanted(config, info.products));
}

// 원문을 옮길 task: 게시 대상 제품의 모든 task(과거 기록 포함).
export function recordRows(status, config) {
  return status.Rows.filter((row) => wanted(config, productsOf(row, config)));
}

function walk(dir, base = '') {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    return entry.isDirectory() ? walk(path.join(dir, entry.name), rel) : [rel];
  });
}

export function recordFiles(repoRoot, config, ids) {
  const files = [];
  for (const dir of ['tasks', 'agents/common']) {
    for (const name of fs.readdirSync(path.join(repoRoot, dir)).sort()) {
      const m = ID_PREFIX.exec(name);
      if (m && ids.has(m[1])) files.push(`${dir}/${name}`);
    }
  }
  for (const entry of config.publish.include || []) {
    const full = path.join(repoRoot, entry);
    if (entry.endsWith('/')) files.push(...walk(full).sort().map((rel) => `${entry}${rel}`));
    else if (fs.existsSync(full)) files.push(entry);
  }
  // 기록 폴더의 README.md는 목록 페이지로 쓴다.
  return files.filter((rel) => rel !== INDEX);
}

export function holdReason(text) {
  const hit = HOLD.find(([, pattern]) => pattern.test(text));
  return hit ? hit[0] : null;
}

// 로컬 절대 경로를 읽기 좋게 줄인다(저장소 이름부터 보이게, 사용자 폴더는 ~/). 그 밖의 내용은 바꾸지 않는다.
export function transformText(text, config) {
  let out = text;
  for (const [from, to] of config.publish.rewrite_paths || []) {
    for (const variant of new Set([from, from.replace(/\//g, '\\')])) out = out.split(variant).join(to);
  }
  out = out.replace(/(?<![A-Za-z])[A-Za-z]:[\\/]Users[\\/][^\\/\s"'`<>|]+[\\/]/g, '~/');
  return Object.entries(config.publish.replace || {}).reduce((acc, [from, to]) => acc.split(from).join(to), out);
}

// destRoot(기록 폴더)를 files와 똑같이 맞춘다. 목록에 없는 파일은 지운다.
export function syncMirror(repoRoot, destRoot, files, config) {
  const result = { written: 0, removed: 0, held: [], published: new Set() };
  for (const rel of files) {
    let data = fs.readFileSync(path.join(repoRoot, rel));
    if (TEXT_EXT.has(path.extname(rel).toLowerCase())) {
      const text = data.toString('utf8');
      const reason = holdReason(text);
      if (reason) {
        result.held.push({ rel, reason });
        continue;
      }
      data = Buffer.from(transformText(text, config), 'utf8');
    }
    result.published.add(rel);
    const dest = path.join(destRoot, rel);
    if (fs.existsSync(dest) && fs.readFileSync(dest).equals(data)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data);
    result.written++;
  }
  for (const rel of walk(destRoot)) {
    if (rel === INDEX || result.published.has(rel)) continue;
    fs.rmSync(path.join(destRoot, rel));
    result.removed++;
  }
  return result;
}

// 한글 경로는 그대로 두고 링크를 깨는 문자만 바꾼다(GitHub은 한글 링크를 그대로 연다).
const href = (target) => target.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29');

function link(text, target, published) {
  return target && published.has(target) ? `[${text}](${href(`${RECORDS}/${target}`)})` : text;
}

export function renderSummary(infos, config, { now = new Date(), recentDays = 30, published = new Set() } = {}) {
  const swap = (text) => Object.entries(config.publish.replace || {})
    .reduce((acc, [from, to]) => acc.split(from).join(to), String(text ?? ''));
  const cell = (text) => swap(text).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const rank = (info) => ORDER.indexOf(info.status) < 0 ? ORDER.length : ORDER.indexOf(info.status);
  const isDone = (info) => (info.status === 'completed' && !info.openAddenda.length) || info.status === 'plan_rejected';
  const open = infos.filter((info) => !isDone(info))
    .sort((a, b) => rank(a) - rank(b) || (a.row.Priority || 'P9').localeCompare(b.row.Priority || 'P9') || a.id.localeCompare(b.id));
  const done = infos.filter((info) => info.status === 'completed' && info.updated && now - info.updated <= recentDays * DAY)
    .sort((a, b) => b.updated - a.updated);
  const counts = new Map();
  for (const info of open) counts.set(info.status, (counts.get(info.status) || 0) + 1);
  const action = (info) => {
    if (info.row.NextAction) return info.action;
    if (info.actor) return CUSTOMER_ACTION[info.status] || info.action;
    return info.action === CLAIM_ACTION ? '담당자 지정 대기' : info.action;
  };
  const next = (info) => (info.actor ? `${displayName(config, info.actor)} — ${action(info)}` : action(info) || '–');
  const idCell = (info) => link(info.id, info.requestRel, published);
  const latest = (info) => link(kstText(info.updated, false), info.resultRel || info.planRel, published);
  const texts = publishTexts(config);
  const lines = [
    `# ${config.publish.title || '개발 현황'}`,
    '',
    `> ${texts.source}`,
    `> 기준: ${kstText(now)} KST`,
    `> ${texts.statusNote}`,
    ...(published.size ? ['', `작업 기록 원문은 [${RECORDS}](${href(`${RECORDS}/${INDEX}`)})에 있습니다. 작업 번호를 누르면 요청서, 최근 기록 날짜를 누르면 최신 계획·결과가 열립니다.`] : []),
    '',
    '## 한눈에 보기',
    '',
    '| 상태 | 건수 |',
    '|---|---|',
    ...ORDER.filter((s) => counts.has(s)).map((s) => `| ${STATUS[s].text} | ${counts.get(s)} |`),
    `| 최근 ${recentDays}일 완료 | ${done.length} |`,
    '',
    '## 진행 중인 작업',
    '',
  ];
  if (open.length) {
    lines.push('| 작업 | 내용 | 우선순위 | 상태 | 다음 행동 | 최근 기록 |', '|---|---|---|---|---|---|',
      ...open.map((info) => `| ${idCell(info)} | ${cell(info.title)} | ${info.row.Priority || '–'} | ${STATUS[info.status] ? STATUS[info.status].text : info.status} | ${cell(next(info))} | ${latest(info)} |`));
  } else {
    lines.push('진행 중인 작업이 없습니다.');
  }
  lines.push('', `## 최근 ${recentDays}일 완료`, '');
  if (done.length) {
    lines.push('| 작업 | 내용 | 완료 기록 |', '|---|---|---|',
      ...done.map((info) => `| ${idCell(info)} | ${cell(info.title)} | ${latest(info)} |`));
  } else {
    lines.push('해당 기간에 완료된 작업이 없습니다.');
  }
  lines.push('', '## 읽는 법', '',
    '- **계획 승인 대기**: 담당자가 작성한 작업 계획을 승인자가 검토하는 단계입니다. 승인 전에는 실제 작업을 시작하지 않습니다.',
    '- **진행 중(승인됨, 결과 전)**: 계획이 승인되어 작업 중이며 결과 보고가 아직 없습니다.',
    '- **부분 완료**: 결과 보고 중 일부 범위가 남아 후속 작업으로 이어집니다.',
    `- **기록 확인 필요**: ${texts.unconfirmed}`,
    '- **착수 전**: 선행 작업 완료나 계획 작성을 기다립니다.',
    '');
  return lines.join('\n');
}

// 기록 폴더 첫 화면: 규약·지침과 task별 원문 목록.
export function renderIndex(infos, config, { now = new Date(), published = new Set() } = {}) {
  const cell = (text) => String(text ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const docs = (id) => [...published].filter((rel) => (ID_PREFIX.exec(path.posix.basename(rel)) || [])[1] === id).length;
  const own = (target) => (published.has(target) ? `[${target}](${href(target)})` : target);
  const guides = [...published].filter((rel) => !rel.startsWith('tasks/') && !rel.startsWith('agents/'));
  const lines = [
    '# 작업 기록 원문',
    '',
    `> ${publishTexts(config).mirror}`,
    `> 기준: ${kstText(now)} KST`,
    '> 요청서(`tasks/`)와 계획·결과(`agents/common/`)는 한 번 발행하면 고치지 않는 기록이라, 같은 작업의 문서가 시간순으로 쌓입니다. 진행 규칙은 `AGENT_PROTOCOL_v2.md`에 있습니다.',
    '',
    '## 규약·지침',
    '',
    ...(guides.length ? guides.sort().map((rel) => `- ${own(rel)}`) : ['- 없음']),
    '',
    '## 작업별 원문',
    '',
    '| 작업 | 내용 | 제품 | 상태 | 문서 수 |',
    '|---|---|---|---|---|',
    ...infos.slice().sort((a, b) => a.id.localeCompare(b.id)).map((info) => {
      const request = info.requestRel && published.has(info.requestRel) ? `[${info.id}](${href(info.requestRel)})` : info.id;
      const state = STATUS[info.status] ? STATUS[info.status].text : info.status;
      return `| ${request} | ${cell(info.title)} | ${info.products.join(', ')} | ${state} | ${docs(info.id)} |`;
    }),
    '',
  ];
  return lines.join('\n');
}

export function writeIfChanged(file, content) {
  const previous = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  if (previous !== null && previous.replace(STAMP, '') === content.replace(STAMP, '')) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return true;
}

export function publish({ status, config, repoRoot = REPO_ROOT, out, now = new Date(), log = console.log }) {
  const rows = recordRows(status, config);
  const destRoot = path.join(path.dirname(out), RECORDS);
  const mirror = syncMirror(repoRoot, destRoot, recordFiles(repoRoot, config, new Set(rows.map((row) => row.TaskId))), config);
  for (const { rel, reason } of mirror.held) log(`보류: ${rel} (${reason})`);
  const rowsById = new Map(status.Rows.map((row) => [row.TaskId, row]));
  const infos = rows.map((row) => enrichRow(row, config, { repoRoot, rowsById }));
  const indexChanged = writeIfChanged(path.join(destRoot, INDEX), renderIndex(infos, config, { now, published: mirror.published }));
  const summaryChanged = writeIfChanged(out, renderSummary(selectRows(status, config, { repoRoot }), config, { now, published: mirror.published }));
  return {
    changed: summaryChanged || indexChanged || mirror.written > 0 || mirror.removed > 0,
    published: mirror.published.size, written: mirror.written, removed: mirror.removed, held: mirror.held,
  };
}

export function outcomeText(outcome) {
  return `게시: 원문 ${outcome.published}개(새로 쓴 것 ${outcome.written}, 지운 것 ${outcome.removed}, 보류 ${outcome.held.length}) · ${outcome.changed ? '변경 있음' : '변경 없음'}`;
}

// workflow가 대상 저장소를 가져올 때 쓰는 값(GITHUB_OUTPUT 형식). dir은 sparse checkout 할 폴더다.
export function targetLines(config) {
  const p = config.publish;
  if (!p) throw new Error('게시 설정(publish)이 없다');
  for (const key of ['repository', 'branch', 'path']) {
    if (!p[key] || /[\r\n]/.test(p[key])) throw new Error(`게시 설정의 ${key} 값이 없거나 잘못됐다`);
  }
  return [`repository=${p.repository}`, `branch=${p.branch}`, `path=${p.path}`, `dir=${path.posix.dirname(p.path)}`].join('\n');
}
