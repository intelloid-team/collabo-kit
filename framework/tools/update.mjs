// kit 갱신(update, 설계_v1 §8): 지정한 kit 태그를 받아 관리 파일을 설치 해시로 비교하고, 프로젝트에서 고치지 않은 파일만 바꾼다.
// 프로젝트에서 고친 공통 파일은 바꾸지 않고 차이를 보여 준다. 프로젝트·기록·개인 파일은 관리 목록에 있어도 쓰지 않는다.
// --apply는 깨끗한 작업 트리에서만 하고 commit은 하지 않는다. 받아 오기는 대화형 로그인을 띄우지 않는다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { git, readText, fileHash, kstIso } from './lib.mjs';
import { SCHEMA, PERSONAL_FILE, loadPersonal } from './assistant.mjs';
import { redactUrl } from './setup.mjs';

const KIT_FILE = 'framework/kit.json';
const TAG = /^v\d+\.\d+\.\d+$/;
const FETCH_TIMEOUT_MS = 120000;
const DIFF_LINES = 80;
export const TEMPLATES = ['framework/templates/README.project.md', 'framework/templates/PROJECT.project.md'];
// 관리 목록에 있어도 쓰지 않는 경로: 프로젝트 파일·기록·개인 파일. kit.json은 version·files만 고친다.
const NEVER = [/^framework\/config\//, /^framework\/kit\.json$/, /^PROJECT\.md$/, /^README\.md$/, /^\.gitignore$/,
  /^tasks\//, /^agents\//, /^threads\//, /^references\//, /^\.collabo\.local\.json$/];
export const STATE_TEXT = {
  same: '그대로', update: '갱신', add: '새 파일', remove: '없어짐', local: '프로젝트에서 고침', conflict: '충돌', unknown: '확인 필요', protected: '쓰지 않음',
};
const ACTION = {
  same: '—', update: '목표 버전으로 바꾼다', add: '더한다', remove: '지운다', local: '그대로 둔다(kit은 바뀌지 않음)',
  conflict: '바꾸지 않는다 — 차이를 보고 정한다', unknown: '바꾸지 않는다 — 설치 해시가 없어 차이를 보고 정한다', protected: '쓰지 않는다(프로젝트·기록 파일)',
};
const ORDER = ['conflict', 'unknown', 'update', 'add', 'remove', 'local', 'protected', 'same'];
const CHANGES = new Set(['update', 'add', 'remove']);

const posix = (p) => String(p).replace(/\\/g, '/');
const lastLine = (text) => String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() || '';
const versionOf = (text) => {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(text || ''));
  return m ? m.slice(1).map(Number) : null;
};
const compareVersion = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

function readKit(dir) {
  try {
    return JSON.parse(readText(path.join(dir, KIT_FILE)));
  } catch (error) {
    throw new Error(`${KIT_FILE}를 읽을 수 없다: ${error.message}`);
  }
}

// 지정한 태그만 임시 폴더로 받는다. 로컬 경로는 file:// 주소로 바꿔 얕게 받는다.
export function fetchKit(source, tag) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'collabo-update-'));
  const url = fs.existsSync(source) ? pathToFileURL(path.resolve(source)).href : source;
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
  if (!env.GIT_SSH_COMMAND && !env.GIT_SSH) env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes -o ConnectTimeout=10';
  // 받은 내용 그대로(저장소의 줄 끝) 풀어 둔다. 사용자 git 설정의 줄 끝 변환이 프로젝트에 옮겨지지 않게 한다.
  const run = spawnSync('git', ['-c', 'core.quotepath=false', '-c', 'core.autocrlf=false', '-c', 'core.eol=lf', '-c', 'advice.detachedHead=false',
    'clone', '-q', '--depth', '1', '--branch', tag, url, path.join(dir, 'kit')], {
    env, encoding: 'utf8', timeout: FETCH_TIMEOUT_MS, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (run.status !== 0) {
    fs.rmSync(dir, { recursive: true, force: true });
    const why = run.error && run.error.code === 'ETIMEDOUT' ? `${FETCH_TIMEOUT_MS / 1000}초 안에 받지 못했다` : redactUrl(lastLine(run.stderr) || `종료 코드 ${run.status}`);
    throw new Error(`kit ${tag}을(를) 받지 못했다(${redactUrl(source)}): ${why} — 태그 이름과 저장소 권한·로그인을 확인한다(로그인은 사람이 한다)`);
  }
  return { dir: path.join(dir, 'kit'), cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

// 관리 파일마다 설치 해시(installed)·지금 파일(current)·목표 파일(target)을 비교해 상태를 정한다(설계 §8 상태 표).
export function planUpdate(repo, target) {
  const installed = readKit(repo).files || {};
  const wanted = readKit(target).files || {};
  const paths = [...new Set([...Object.keys(installed), ...Object.keys(wanted)])].sort();
  return paths.map((rel) => {
    const base = installed[rel] || null;
    const listed = rel in installed;
    const goal = rel in wanted ? fileHash(target, rel) : null;
    const kept = goal !== null; // 목표 버전에도 관리 파일로 남는가
    const current = fileHash(repo, rel);
    let state;
    if (NEVER.some((re) => re.test(rel))) state = 'protected';
    else if (!listed) state = current === null ? 'add' : current === goal ? 'same' : 'conflict';
    else if (!kept) state = current === null ? 'same' : base && current === base ? 'remove' : base ? 'conflict' : 'unknown';
    else if (!base) state = current === goal ? 'same' : 'unknown';
    else if (goal === base) state = current === base ? 'same' : 'local';
    else if (current === base) state = 'update';
    else state = current === goal ? 'same' : 'conflict';
    return { path: rel, state, installed: base, current, target: goal, kept };
  });
}

function removeEmptyDirs(repo, rel) {
  for (let dir = path.posix.dirname(rel); dir !== '.'; dir = path.posix.dirname(dir)) {
    const full = path.join(repo, dir);
    try {
      if (fs.readdirSync(full).length) return;
      fs.rmdirSync(full);
    } catch {
      return;
    }
  }
}

// 갱신·새 파일·없어짐만 바꾸고 kit.json의 version과 설치 해시를 고친다. 충돌·확인 필요는 파일도 설치 해시도 그대로 둔다.
// kit에서 없어졌지만 프로젝트에서 고쳐 남긴 파일은 관리 목록에서 빼 프로젝트 파일로 둔다.
export function applyUpdate(repo, target, items) {
  for (const item of items) {
    const dest = path.join(repo, item.path);
    if (item.state === 'update' || item.state === 'add') {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join(target, item.path), dest);
    } else if (item.state === 'remove') {
      fs.rmSync(dest, { force: true });
      removeEmptyDirs(repo, item.path);
    }
  }
  const kit = readKit(repo);
  const next = readKit(target);
  const byPath = new Map(items.map((item) => [item.path, item]));
  const files = {};
  for (const rel of Object.keys(next.files || {})) {
    const item = byPath.get(rel);
    if (!item || !item.kept) continue;
    files[rel] = ['update', 'add', 'same'].includes(item.state) ? item.target : item.installed;
  }
  const updated = { ...kit, version: next.version, files };
  fs.writeFileSync(path.join(repo, KIT_FILE), `${JSON.stringify(updated, null, 2)}\n`);
  return updated;
}

// 두 파일의 차이(git diff --no-index). 임시 폴더에 "프로젝트/<경로>"·"kit-<버전>/<경로>"로 복사해 상대 경로로 비교한다
// (절대 경로를 주면 OS마다 머리줄 표기가 달라진다). 한쪽이 없으면 빈 파일과 비교하고, 너무 길면 앞부분만 낸다.
function diffText(repo, target, rel, version) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'collabo-diff-'));
  const side = (root, label) => {
    const dest = path.join(scratch, label, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const file = path.join(root, rel);
    if (fs.existsSync(file)) fs.copyFileSync(file, dest);
    else fs.writeFileSync(dest, '');
    return `${label}/${rel}`;
  };
  try {
    const a = side(repo, '프로젝트');
    const b = side(target, `kit-${version}`);
    const run = spawnSync('git', ['-c', 'core.quotepath=false', '-c', 'core.autocrlf=false', 'diff', '--no-index', '--no-color', '--', a, b], { cwd: scratch, encoding: 'utf8', windowsHide: true });
    const lines = String(run.stdout || '').split('\n').filter((line) => !/^(diff --git|index [0-9a-f]+\.\.)/.test(line));
    return lines.length > DIFF_LINES ? `${lines.slice(0, DIFF_LINES).join('\n')}\n… (${lines.length - DIFF_LINES}줄 더 있음)` : lines.join('\n').trimEnd();
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

// 받아 온 태그의 CHANGELOG.md에서 설치 버전 다음부터 목표 버전까지의 항목. 제목 형식은 "## [x.y.z] - 날짜"다.
function changelogEntries(target, fromVersion, toVersion) {
  const file = path.join(target, 'CHANGELOG.md');
  if (!fs.existsSync(file)) return [];
  const from = versionOf(fromVersion);
  const to = versionOf(toVersion);
  const entries = [];
  let current = null;
  for (const line of readText(file).split('\n')) {
    const m = /^## \[(\d+\.\d+\.\d+)\]/.exec(line);
    if (!m && line.startsWith('## ')) {
      current = null; // "## [미출시]" 같은 버전 아닌 절은 보이지 않는다
      continue;
    }
    if (m) {
      current = { version: m[1], lines: [line] };
      const v = versionOf(m[1]);
      if ((!from || compareVersion(v, from) > 0) && (!to || compareVersion(v, to) <= 0)) entries.push(current);
      continue;
    }
    if (current) current.lines.push(line);
  }
  return entries.map((e) => ({ version: e.version, text: e.lines.join('\n').trimEnd() }));
}

export function updateReport(root, { to, from = null, apply = false, now = new Date() } = {}) {
  const top = (git(['rev-parse', '--show-toplevel'], { cwd: root, allowFail: true }) || '').trim();
  if (!top) throw new Error(`git 저장소가 아니다: ${posix(path.resolve(root))}`);
  const repo = path.resolve(top);
  const kit = readKit(repo);
  if (kit.source === true) throw new Error('kit 저장소 자신이다 — update는 kit을 쓰는 프로젝트에서 실행한다. kit의 새 버전은 태그로 낸다');
  if (!TAG.test(to || '')) throw new Error(`--to 값은 vX.Y.Z 모양의 태그다: ${to || '(없음)'}`);
  // 받아 올 곳: --from → 개인 설정 kit_source(사람마다 다른 GitHub 계정 주소 등) → kit.json의 kit으로 만든 GitHub 주소
  const personal = loadPersonal(repo);
  const own = typeof personal.kit_source === 'string' && personal.kit_source.trim() ? personal.kit_source.trim() : null;
  if (!kit.kit && !from && !own) throw new Error(`${KIT_FILE}에 kit 저장소 이름(kit)이 없다 — --from으로 kit 저장소 주소를 준다`);
  if (apply) {
    const dirty = git(['status', '--porcelain', '--untracked-files=all'], { cwd: repo }).split('\n').filter(Boolean);
    if (dirty.length) throw new Error(`작업 트리에 commit 하지 않은 변경이 ${dirty.length}건 있어 아무것도 바꾸지 않았다 — 정리한 뒤 다시 실행한다`);
  }
  const fallback = `https://github.com/${kit.kit}.git`;
  const source = from || own || fallback;
  const sourceFrom = from ? 'option' : own ? 'personal' : 'default';
  let fetched;
  try {
    fetched = fetchKit(source, to);
  } catch (error) {
    if (sourceFrom !== 'default') throw error;
    throw new Error(`${error.message}. GitHub 계정이 여럿이면 계정이 든 주소(예: https://<GitHub 계정>@github.com/${kit.kit}.git)를 개인 설정 ${PERSONAL_FILE}의 kit_source에 적거나 --from으로 준다`);
  }
  try {
    const next = readKit(fetched.dir);
    const items = planUpdate(repo, fetched.dir);
    const summary = {};
    for (const item of items) summary[item.state] = (summary[item.state] || 0) + 1;
    const diffs = items.filter((item) => item.state === 'conflict' || item.state === 'unknown')
      .map((item) => ({ path: item.path, state: item.state, text: diffText(repo, fetched.dir, item.path, next.version) }));
    const templates = items.filter((item) => TEMPLATES.includes(item.path) && item.target !== item.installed && item.target !== null)
      .map((item) => ({ path: item.path, text: diffText(repo, fetched.dir, item.path, next.version) }));
    const changelog = changelogEntries(fetched.dir, kit.version, next.version);
    const warnings = [];
    if (`v${next.version}` !== to) warnings.push(`태그(${to})와 받아 온 kit.json의 version(${next.version})이 다르다`);
    if (apply) applyUpdate(repo, fetched.dir, items);
    return {
      command: 'update', schema: SCHEMA, generated_at: kstIso(now), from: kit.version, to: next.version, tag: to, source: redactUrl(source), source_from: sourceFrom, applied: apply,
      summary, warnings,
      items: items.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || (a.path < b.path ? -1 : 1))
        .map((item) => ({ path: item.path, state: item.state, action: ACTION[item.state] })),
      diffs, templates, changelog,
    };
  } finally {
    fetched.cleanup();
  }
}

export function formatUpdate(report) {
  const s = report.summary;
  const lines = [`kit 갱신 ${report.applied ? '적용' : '미리보기'} — ${report.from} → ${report.to} (태그 ${report.tag}, 출처 ${report.source})`];
  for (const warning of report.warnings) lines.push(`주의: ${warning}`);
  const shown = report.items.filter((item) => item.state !== 'same');
  lines.push('');
  if (shown.length) {
    lines.push('| 상태 | 파일 | 할 일 |', '|---|---|---|');
    for (const item of shown) lines.push(`| ${STATE_TEXT[item.state]} | \`${item.path}\` | ${item.action} |`);
  } else lines.push('- 바뀌는 공통 파일이 없다.');
  lines.push('', `요약: ${ORDER.filter((state) => s[state]).map((state) => `${STATE_TEXT[state]} ${s[state]}`).join(', ')}`);
  if (report.diffs.length) {
    lines.push('', '충돌·확인 필요 — 바꾸지 않았다. 차이를 보고 어떻게 할지 정한다(그 내용이 kit에 들어가야 하는지도 판단한다).');
    for (const d of report.diffs) lines.push('', `### ${d.path} (${STATE_TEXT[d.state]})`, '```diff', d.text || '(차이 없음)', '```');
  }
  if (report.templates.length) {
    lines.push('', '새 프로젝트용 틀이 바뀌었다 — 프로젝트의 README.md·PROJECT.md는 바꾸지 않았다. 옮길지는 사람이 정한다.');
    for (const t of report.templates) lines.push('', `### ${t.path}`, '```diff', t.text || '(차이 없음)', '```');
  }
  if (report.changelog.length) {
    lines.push('', `kit 변경 이력(${report.from} 다음 ~ ${report.to})`);
    for (const entry of report.changelog) lines.push('', entry.text);
  }
  lines.push('', '다음 할 일');
  if (!report.applied) {
    lines.push(`- 바꾸려면: \`node framework/tools/collabo.mjs update --to ${report.tag} --apply${report.source_from === 'option' ? ' --from <같은 출처>' : ''}\``);
  } else {
    lines.push('- 바뀐 파일을 확인하고 시험(`node --test "framework/tools/test/*.test.mjs"`)과 `doctor`를 돌린 뒤 한 commit으로 올린다.');
    lines.push('- commit 전이면 `git restore .`로 되돌리고 새로 생긴 파일을 지우면 처음 상태가 된다.');
  }
  if (s.conflict || s.unknown) lines.push('- 충돌·확인 필요 파일은 위 차이를 보고 정한다. 그대로 두면 다음 갱신에서도 다시 알린다.');
  return lines.join('\n');
}
