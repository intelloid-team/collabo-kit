// 환경 점검(doctor)과 첫 설정(init) (설계_v1 §5.2·§6.4·§7).
// doctor는 읽기 전용이다. 고칠 명령은 보여 주기만 하고, 실행은 agent가 사람에게 확인한 뒤 한다. 비밀 값은 읽거나 쓰지 않는다.
// init은 kit 저장소 표시(kit.json의 source: true)가 있고, 작업 트리가 깨끗하고, 답 파일이 맞을 때만 지우고 쓴다. commit은 하지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { RE, UNASSIGNED, loadConfig, configName, personOf, git, isAncestor, readText, kstIso, kstText, fileHash } from './lib.mjs';
import { SCHEMA, PERSONAL_FILE, MODES, resolvePerson } from './assistant.mjs';

const MIN_NODE = 22;
const KIT_FILE = 'framework/kit.json';
const NEXT_ID = 'tasks/NEXT_ID';
const KEEP = 'agents/common/.gitkeep';
const PROBE_TIMEOUT_MS = 20000;
const ID = /^[a-z][a-z0-9-]*$/;
const DOC_KINDS = ['svn', 'shared-folder', 'none'];
const DOC_PLACE = { svn: 'SVN', 'shared-folder': '공유 폴더' };
// 첫 설정이 지우는 kit 저장소 자신의 기록(설계 §7.1). tasks/는 NEXT_ID만 남긴다.
const KIT_RECORDS = ['tasks/', 'agents/common/', 'threads/', 'docs/', 'examples/'];
// kit 저장소에만 있는 파일. kit의 변경 이력은 kit에 두고, 프로젝트 업무의 변경 이력은 프로젝트가 따로 둔다(2026-11-02 결정).
// 루트 LICENSE·README.en.md는 kit 저장소의 공개 안내다. kit 파일의 라이선스 고지는 관리 파일 framework/LICENSE로 남고,
// 프로젝트 저장소 루트의 라이선스는 그 프로젝트가 정한다(v1.2.0).
const KIT_ONLY_FILES = ['CHANGELOG.md', 'LICENSE', 'README.en.md'];
// 이 폴더에서 kit 관리 목록(kit.json files)에 없는 파일은 kit 전용 도구라 함께 지운다.
const MANAGED_DIRS = ['framework/tools/', 'framework/templates/'];
const NEXT_ACTOR_BY_STATUS = {
  pending: 'owner', awaiting_plan_approval: 'approver', revision_requested: 'owner', execution_unconfirmed: 'owner',
  partial: 'owner', blocked: 'approver', failed: 'approver', unconfirmed: 'approver',
};

const posix = (p) => String(p).replace(/\\/g, '/');
const same = (a, b) => String(a).normalize('NFC').toLowerCase() === String(b).normalize('NFC').toLowerCase();
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const hasText = (value) => typeof value === 'string' && value.trim() !== '';
const isDir = (dir) => {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
};
const gitValue = (cwd, args) => (git(args, { cwd, allowFail: true }) || '').trim();

// 주소에 들어 있는 사용자 정보(아이디·token)는 가린다.
export function redactUrl(text) {
  return String(text || '').replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi, '$1***@');
}

// 같은 저장소인지 비교하는 열쇠: 접속 방식·사용자 정보·끝의 .git과 /를 빼고 소문자로 맞춘다.
function repoKey(url) {
  return posix(String(url || '').trim())
    .replace(/^[a-z][a-z0-9+.-]*:\/\/([^/@]+@)?/i, '')
    .replace(/^[^/@:]+@([^:/]+):/, '$1/')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}

// 원격 접속 확인. 대화형 로그인(비밀번호·브라우저·ssh 암호)을 띄우지 않고, 시간 제한을 넘기면 실패로 본다.
function probe(cwd, args) {
  const env = {
    ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_HTTP_LOW_SPEED_LIMIT: '1000', GIT_HTTP_LOW_SPEED_TIME: '10',
  };
  if (!env.GIT_SSH_COMMAND && !env.GIT_SSH && !gitValue(cwd, ['config', 'core.sshCommand'])) {
    env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes -o ConnectTimeout=10';
  }
  const run = spawnSync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd, env, encoding: 'utf8', timeout: PROBE_TIMEOUT_MS, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (run.status === 0) return { ok: true, stdout: String(run.stdout || '') };
  if (run.error && run.error.code === 'ETIMEDOUT') return { ok: false, detail: `${PROBE_TIMEOUT_MS / 1000}초 안에 응답이 없다` };
  const lines = String(run.stderr || (run.error && run.error.message) || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const line = lines.find((text) => /^(fatal|error|remote):/i.test(text)) || lines.at(-1) || `종료 코드 ${run.status}`;
  return { ok: false, detail: redactUrl(line) };
}

// 작업 기본 폴더를 주면 그 안의 collabo/를 쓴다.
function locateRepo(root) {
  const dir = path.resolve(root);
  if (!fs.existsSync(path.join(dir, 'framework')) && fs.existsSync(path.join(dir, 'collabo', 'framework'))) return path.join(dir, 'collabo');
  return dir;
}

function configProblems(config) {
  const problems = [];
  const people = isObject(config.people) ? config.people : null;
  if (!people || !Object.keys(people).length) problems.push('people이 비어 있다');
  if (!Array.isArray(config.products) || !config.products.length) problems.push('products가 비어 있다');
  for (const id of config.approvers || []) if (people && !people[id]) problems.push(`approvers의 ${id}가 people에 없다`);
  // 선택 키: work_trees(추가 작업 트리), inbox.broadcast_prefixes(모두에게 보일 머리표)
  if (config.work_trees !== undefined && !Array.isArray(config.work_trees)) problems.push('work_trees는 목록이다');
  (Array.isArray(config.work_trees) ? config.work_trees : []).forEach((entry, index) => {
    const where = `work_trees[${index}]`;
    if (!isObject(entry)) problems.push(`${where}는 { path, url, setup } 객체다`);
    else {
      if (!isRelativeTree(entry.path)) problems.push(`${where}.path는 작업 기본 폴더 기준 상대 경로다(.. 없이): ${entry.path}`);
      if (!hasText(entry.url)) problems.push(`${where}.url(origin 주소)이 없다`);
      if (entry.setup !== undefined && !hasText(entry.setup)) problems.push(`${where}.setup(처음 받는 법)은 글이다`);
    }
  });
  if (config.inbox !== undefined) {
    const prefixes = isObject(config.inbox) ? config.inbox.broadcast_prefixes : null;
    if (!isObject(config.inbox) || (prefixes !== undefined && !(Array.isArray(prefixes) && prefixes.every(hasText)))) {
      problems.push('inbox.broadcast_prefixes는 머리표 글의 목록이다');
    }
  }
  return problems;
}

const isRelativeTree = (rel) => hasText(rel) && !path.isAbsolute(rel) && !/^[A-Za-z]:/.test(rel) && !posix(rel).split('/').includes('..');

// 같은 폴더인가: 실제 경로(8.3 짧은 이름·링크 풀기)로 맞춘다. Windows·macOS는 대소문자를 가리지 않는다.
function samePath(a, b) {
  const real = (p) => {
    try {
      return fs.realpathSync.native(p);
    } catch {
      return path.resolve(p);
    }
  };
  const [x, y] = [a, b].map((p) => posix(real(p)).normalize('NFC').replace(/\/+$/, ''));
  return ['win32', 'darwin'].includes(process.platform) ? x.toLowerCase() === y.toLowerCase() : x === y;
}

// 작업 기본 폴더의 지침 파일에 넣을 줄(설계 §3.3: 프로젝트 개요·계약 제약·협업 규칙 한 줄). 파일이 이미 있으면 협업 절만 낸다.
// agent는 작업 기본 폴더의 지침만 스스로 읽는다. 짧은 말에도 collabo의 도우미 수칙을 따르도록 대화를 시작할 때 읽게 한다(설계 §3.3).
export function guideLines(config, { existing = false } = {}) {
  const collabo = ['## 협업', '- 대화를 시작하면 무엇을 묻든 답하기 전에 `collabo/AGENTS.md`(도우미 수칙 포함)를 읽고 따른다. 이 프로젝트의 규칙은 `collabo/PROJECT.md`에 있다.'];
  if (existing) return collabo;
  const project = config.project || {};
  return [`# ${project.name || '프로젝트'}`, '', project.summary || '', '', '## 계약·라이선스 제약', '- (이 프로젝트의 계약·라이선스 제약을 적는다)', '', ...collabo];
}

function guideFiles(dir) {
  return ['CLAUDE.md', 'AGENTS.md'].map((name) => path.join(dir, name)).filter((file) => fs.existsSync(file));
}

// ---- doctor ----

export function doctorReport(root, { quick = false, now = new Date() } = {}) {
  const items = [];
  const add = (check, status, message, fix = null, extra = {}) => {
    items.push({ check, ...extra, status, message, ...(fix ? { fix } : {}) });
  };
  const human = (action, more = {}) => ({ actor: 'human', action, ...more });
  const agent = (action, more = {}) => ({ actor: 'agent', action, ...more });
  let me = { id: null, source: 'git', problem: '설정 파일을 읽지 못했다' };
  const finish = () => {
    const summary = { ok: 0, warn: 0, fail: 0, skip: 0 };
    for (const item of items) summary[item.status]++;
    return {
      command: 'doctor', schema: SCHEMA, generated_at: kstIso(now), person: me.id, person_source: me.source,
      ...(me.problem ? { person_problem: me.problem } : {}), quick, summary, items,
    };
  };

  // 도구
  const version = process.versions.node;
  if (Number(version.split('.')[0]) >= MIN_NODE) add('node', 'ok', `Node ${version}`);
  else add('node', 'fail', `Node ${version} — ${MIN_NODE} 이상이 필요하다`, human(`Node ${MIN_NODE} 이상을 설치한다`));

  // 저장소·설정·기록 폴더
  const located = locateRepo(root);
  const top = isDir(located) ? gitValue(located, ['rev-parse', '--show-toplevel']) : '';
  if (!top) {
    add('repository', 'fail', `git 저장소가 아니다: ${posix(located)}`, human('collabo 저장소를 clone 한 폴더에서 다시 점검한다(README 처음 한 번)'));
    return finish();
  }
  const repo = path.resolve(top);
  add('repository', 'ok', posix(repo));
  let config = null;
  try {
    config = loadConfig(repo);
    const problems = configProblems(config);
    if (!isObject(config.people)) config.people = {}; // 이후 점검이 사람을 찾을 수 있게(문제는 위에서 알린다)
    if (problems.length) add('config', 'fail', `${configName(config)}: ${problems.join('; ')}`, agent('설정 파일을 고친다(값은 사람에게 확인한다)'));
    else add('config', 'ok', configName(config));
  } catch (error) {
    add('config', 'fail', `설정 파일을 읽을 수 없다 — ${error.message}`, agent('설정 파일을 고친다(값은 사람에게 확인한다)'));
  }
  const nextFile = path.join(repo, NEXT_ID);
  const next = fs.existsSync(nextFile) ? readText(nextFile).split(/\r?\n/)[0].trim() : '';
  const missing = [!/^\d{4}$/.test(next) && `${NEXT_ID}(첫 줄 4자리 번호)`, !isDir(path.join(repo, 'agents', 'common')) && 'agents/common/'].filter(Boolean);
  if (missing.length) add('records', 'fail', `기록 폴더·파일이 없거나 틀리다: ${missing.join(', ')}`, agent('빠진 폴더·파일을 만든다. 새 프로젝트라면 첫 설정(init)을 마친다'));
  else add('records', 'ok', `tasks/·agents/common/ (다음 번호 ${next})`);

  // 작업 기본 폴더와 그 지침
  const workRoot = config && isObject(config.project) ? config.project.work_root : null;
  const parent = path.dirname(repo);
  const inCollabo = same(path.basename(repo), 'collabo');
  if (!config) add('work_root', 'skip', '설정 파일을 읽지 못해 생략');
  else if (!workRoot) add('work_root', 'skip', '작업 기본 폴더를 쓰지 않는 프로젝트(project.work_root 없음)');
  else if (inCollabo && same(path.basename(parent), workRoot)) add('work_root', 'ok', `${posix(parent)}/collabo`);
  else {
    add('work_root', 'warn', `저장소가 작업 기본 폴더(${workRoot}/collabo)에 있지 않다 — 지금 ${posix(repo)}`,
      human(`작업 기본 폴더 ${workRoot}/ 안에 collabo 이름으로 clone 한다(README 처음 한 번)`));
  }
  if (!config || !workRoot) add('work_root_guide', 'skip', '작업 기본 폴더가 없어 생략');
  else if (!inCollabo) add('work_root_guide', 'skip', '작업 기본 폴더 밖이라 생략');
  else {
    const found = guideFiles(parent);
    const linked = found.find((file) => readText(file).includes('collabo/AGENTS.md'));
    if (linked) add('work_root_guide', 'ok', `${path.basename(linked)}가 collabo/AGENTS.md를 가리킨다`);
    else {
      add('work_root_guide', 'warn', found.length ? `${found.map((file) => path.basename(file)).join('·')}에 collabo/AGENTS.md 안내가 없다` : '작업 기본 폴더에 지침 파일(CLAUDE.md·AGENTS.md)이 없다',
        agent('넣을 줄을 사람에게 보여 주고, 확인하면 작업 기본 폴더의 지침 파일에 적는다', { lines: guideLines(config, { existing: found.length > 0 }) }));
    }
  }

  // 추가 작업 트리(project.json work_trees): 작업 기본 폴더 안의 다른 git 작업 트리가 정한 원격에 연결됐는지 본다.
  // 폴더가 없으면 이 PC에서 쓰지 않는 것일 수 있어 주의, 폴더가 있는데 연결되지 않았거나 origin이 다르면 실패다.
  const trees = config && Array.isArray(config.work_trees) ? config.work_trees.filter((entry) => isObject(entry) && isRelativeTree(entry.path) && hasText(entry.url)) : [];
  if (trees.length && !(workRoot && inCollabo && same(path.basename(parent), workRoot))) {
    add('work_tree', 'skip', `저장소가 작업 기본 폴더 안에 있지 않아 작업 트리 ${trees.length}개 점검을 생략했다`);
  } else {
    for (const entry of trees) {
      const target = posix(entry.path);
      const dir = path.resolve(parent, entry.path);
      const setup = hasText(entry.setup) ? entry.setup : `git clone ${redactUrl(entry.url)}`;
      const connect = agent(`처음 받는 법을 사람에게 보이고, 확인하면 그대로 연결한다. 로그인·권한 승인은 사람이 한다 — ${setup}`);
      if (!isDir(dir)) {
        add('work_tree', 'warn', `${posix(dir)} 폴더가 없다 — 이 PC에서 쓰지 않으면 무시해도 된다`, human(`쓸 PC라면 처음 받는 법대로 받는다 — ${setup}`), { target });
        continue;
      }
      const top = gitValue(dir, ['rev-parse', '--show-toplevel']);
      if (!top || !samePath(top, dir)) {
        add('work_tree', 'fail', `${posix(dir)} 폴더가 ${redactUrl(entry.url)}에 연결되지 않았다(git 작업 트리가 아니다)`, connect, { target });
        continue;
      }
      const localOrigin = gitValue(dir, ['remote', 'get-url', 'origin']);
      if (repoKey(localOrigin) !== repoKey(entry.url)) {
        add('work_tree', 'fail', `${posix(dir)} 폴더의 origin(${redactUrl(localOrigin) || '없음'})이 설정 주소(${redactUrl(entry.url)})와 다르다`, connect, { target });
        continue;
      }
      add('work_tree', 'ok', `${posix(dir)} — origin ${redactUrl(localOrigin)}`, null, { target });
      if (quick) continue;
      // 원격 branch(따라가는 branch가 있으면 그것, 없으면 원격 HEAD)의 commit이 이 작업 트리 HEAD에 들어 있는지만 본다.
      // fetch는 하지 않는다(읽기 전용). 접속은 설정 주소가 아니라 origin으로 한다. 위에서 같은 저장소임을 확인했고,
      // origin 주소에는 이 PC의 계정 이름이 들어 있을 수 있다(GitHub 계정이 여럿인 PC에서 설정 주소로는 계정을 묻다 막힌다).
      const upstream = gitValue(dir, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
      const ref = upstream.startsWith('origin/') ? `refs/heads/${upstream.slice('origin/'.length)}` : 'HEAD';
      const remote = probe(dir, ['ls-remote', 'origin', ref]);
      const sha = remote.ok ? (/^([0-9a-f]{40})\s/m.exec(remote.stdout) || [])[1] : null;
      if (!remote.ok) add('work_tree_access', 'warn', `접근할 수 없다 — ${remote.detail}`, human('조직 초대 수락·SSO 승인·권한을 확인한다'), { target });
      else if (sha && isAncestor(dir, sha, 'HEAD') !== true) {
        add('work_tree_access', 'warn', `원격에 이 PC가 받지 않은 commit이 있다(${sha.slice(0, 12)})`,
          agent('사람에게 확인한 뒤 받는다', { commands: [`git -C ${target} pull --ff-only`] }), { target });
      } else add('work_tree_access', 'ok', `접근 확인 — ${redactUrl(entry.url)}`, null, { target });
    }
  }

  // 사람: git 신원·people 등록·개인 파일
  const name = gitValue(repo, ['config', 'user.name']);
  const email = gitValue(repo, ['config', 'user.email']);
  if (name && email) add('git_identity', 'ok', `${name} <${email}>`);
  else {
    add('git_identity', 'fail', `git ${[!name && 'user.name', !email && 'user.email'].filter(Boolean).join('·')}이 비어 있다 — commit 작성자로 누가 한 일인지 남는다(§13.6)`,
      agent('이름·이메일을 사람에게 물어 이 저장소의 git 신원을 정한다', { commands: ['git config user.name "<이름>"', 'git config user.email "<이메일>"'] }));
  }
  const byEmail = config && email ? personOf(config, email) : null;
  if (!config) add('person', 'skip', '설정 파일을 읽지 못해 생략');
  else if (!email) add('person', 'skip', 'git 이메일이 없어 생략');
  else if (!byEmail) {
    add('person', 'fail', `git 이메일(${email})이 ${configName(config)} people에 없다 — 작성자·알림을 알아볼 수 없다(§13.6)`,
      agent('사람 ID·GitHub 계정을 사람에게 물어 people에 등록하는 commit을 만든다'));
  } else if (!config.people[byEmail].github) {
    add('person', 'warn', `${byEmail}의 GitHub 계정이 비어 있다 — Issue 알림·담당 지정을 받지 못한다`, agent('GitHub 계정을 사람에게 물어 people에 적는 commit을 만든다'));
  } else add('person', 'ok', `${byEmail} (${email})`);

  let personal = {};
  const personalFile = path.join(repo, PERSONAL_FILE);
  const tracked = git(['ls-files', '--error-unmatch', '--', PERSONAL_FILE], { cwd: repo, allowFail: true }) !== null;
  if (!fs.existsSync(personalFile) && !tracked) add('personal', 'ok', `${PERSONAL_FILE} 없음 — 기본값(git 이메일로 사람 찾기, guide 방식)`);
  else {
    const problems = [];
    const notes = [];
    try {
      personal = JSON.parse(readText(personalFile));
    } catch (error) {
      problems.push(`JSON을 읽을 수 없다(${error.message})`);
    }
    if (!isObject(personal)) {
      if (!problems.length) problems.push('JSON 객체가 아니다');
      personal = {};
    }
    if (personal.person && config && !personOf(config, personal.person)) problems.push(`person(${personal.person})이 people에 없다`);
    else if (personal.person && byEmail && personOf(config, personal.person) !== byEmail) notes.push(`person(${personal.person})과 git 이메일의 사람(${byEmail})이 다르다`);
    if (personal.mode !== undefined && !MODES.includes(personal.mode)) problems.push(`mode는 ${MODES.join(' | ')} 중 하나다: ${personal.mode}`);
    if (personal.last_brief_at && (!RE.isoTime.test(personal.last_brief_at) || Number.isNaN(Date.parse(personal.last_brief_at)))) problems.push(`last_brief_at이 시각이 아니다: ${personal.last_brief_at}`);
    if (personal.last_brief_commit !== undefined && !/^[0-9a-f]{7,64}$/i.test(String(personal.last_brief_commit))) problems.push(`last_brief_commit이 commit 값이 아니다: ${personal.last_brief_commit}`);
    if (personal.paths !== undefined && !isObject(personal.paths)) problems.push('paths는 저장소 이름별 위치 객체다');
    if (personal.kit_source !== undefined && !hasText(personal.kit_source)) problems.push('kit_source는 kit 저장소 주소(문자열)다');
    if (tracked) problems.push('git에 올라가 있다 — 개인 설정은 저장소에 올리지 않는다');
    else if (git(['check-ignore', '-q', '--', PERSONAL_FILE], { cwd: repo, allowFail: true }) === null) notes.push('.gitignore에 없어 실수로 올릴 수 있다');
    const fix = agent('개인 파일을 고친다', tracked ? { commands: [`git rm --cached ${PERSONAL_FILE}`] } : {});
    const summary = [personal.person && `person ${personal.person}`, `mode ${personal.mode || 'guide'}`].filter(Boolean).join(', ');
    if (problems.length) add('personal', 'fail', `${PERSONAL_FILE}: ${problems.join('; ')}`, fix);
    else if (notes.length) add('personal', 'warn', `${PERSONAL_FILE}: ${notes.join('; ')}`, fix);
    else add('personal', 'ok', `${PERSONAL_FILE} — ${summary}`);
  }
  if (config) me = resolvePerson(config, repo, null, personal);

  // push 전 검사
  const hooks = gitValue(repo, ['config', 'core.hooksPath']);
  if (!fs.existsSync(path.join(repo, '.githooks', 'pre-push'))) add('pre_push', 'fail', '.githooks/pre-push가 없다', agent('kit의 공통 파일을 다시 받는다(kit 갱신)'));
  else if (posix(hooks).replace(/^\.\//, '').replace(/\/+$/, '') === '.githooks') add('pre_push', 'ok', 'core.hooksPath = .githooks');
  else {
    add('pre_push', 'fail', hooks ? `core.hooksPath가 ${hooks}라 collabo 검사가 돌지 않는다` : 'push 전 검사가 꺼져 있다(core.hooksPath 없음)',
      agent('push 전 검사를 켠다', { commands: ['git config core.hooksPath .githooks'] }));
  }

  // 원격 연결
  const origin = gitValue(repo, ['remote', 'get-url', 'origin']);
  if (!origin) add('remote', 'fail', 'origin이 없다', human('collabo 저장소 주소를 알려 준다(agent가 git remote add origin <주소>를 실행한다)'));
  else if (quick) add('remote', 'skip', `빠른 점검이라 접속 확인을 생략했다 — origin ${redactUrl(origin)}`);
  else {
    const result = probe(repo, ['ls-remote', '--heads', 'origin']);
    if (result.ok) add('remote', 'ok', `origin 접속 확인 — ${redactUrl(origin)}`);
    else add('remote', 'fail', `origin에 접속할 수 없다 — ${result.detail}`, human('조직 초대 수락·SSO 승인·git 로그인을 확인한다. 비밀번호·token은 agent에게 주지 않는다'));
  }

  // 제품 코드 저장소: 개인 파일 paths에 위치를 적은 저장소만 내 PC 위치와, 전체 점검이면 접근 권한을 본다.
  // 적지 않은 저장소는 이 PC에서 쓰지 않는 것으로 보고 한 줄로만 알린다(설계 §4.4, 2026-11-18 결정).
  const repos = config && Array.isArray(config.code_repos) ? config.code_repos : [];
  if (config && !repos.length) add('code_repo', 'skip', '제품 코드 저장소 설정(code_repos)이 없다');
  const unset = [];
  for (const entry of repos) {
    const target = entry.name;
    const where = isObject(personal.paths) ? personal.paths[entry.name] : null;
    if (!where) {
      unset.push(entry.name);
      continue;
    }
    const local = path.resolve(repo, where);
    const localOrigin = isDir(local) ? gitValue(local, ['remote', 'get-url', 'origin']) : '';
    const fixPath = human('clone 한 위치를 알려 준다(agent가 개인 파일 paths에 적는다). 없으면 clone 한 뒤 알려 준다', { commands: [`git clone ${redactUrl(entry.url)}`] });
    if (!isDir(local)) add('code_repo', 'warn', `${posix(local)}가 없다`, fixPath, { target });
    else if (!localOrigin) add('code_repo', 'warn', `${posix(local)}는 origin이 있는 git 저장소가 아니다`, fixPath, { target });
    else if (repoKey(localOrigin) !== repoKey(entry.url)) add('code_repo', 'warn', `${posix(local)}의 origin(${redactUrl(localOrigin)})이 설정 주소(${redactUrl(entry.url)})와 다르다`, fixPath, { target });
    else add('code_repo', 'ok', posix(local), null, { target });
    if (quick) continue;
    const access = probe(repo, ['ls-remote', '--heads', entry.url]);
    if (access.ok) add('code_repo_access', 'ok', `접근 확인 — ${redactUrl(entry.url)}`, null, { target });
    else add('code_repo_access', 'warn', `접근할 수 없다 — ${access.detail}`, human('제품 저장소의 조직 초대 수락·SSO 승인·권한을 확인한다'), { target });
  }
  if (unset.length) {
    add('code_repo', 'skip', `내 PC에 없음 ${unset.length}개(개인 설정 paths에 위치가 없다): ${unset.join('·')} — 작업할 저장소는 clone 한 뒤 위치를 paths에 적으면 점검한다`);
  }
  return finish();
}

const STATUS_TEXT = { ok: '통과', warn: '주의', fail: '실패', skip: '생략' };
const CHECK_TEXT = {
  node: 'Node', repository: '저장소', config: '설정 파일', records: '기록 폴더', work_root: '작업 기본 폴더', work_root_guide: '작업 기본 폴더 지침',
  git_identity: 'git 신원', person: 'people 등록', personal: '개인 파일', pre_push: 'push 전 검사', remote: '원격 연결',
  code_repo: '제품 저장소 위치', code_repo_access: '제품 저장소 권한', work_tree: '작업 트리', work_tree_access: '작업 트리 원격',
};
const cell = (text) => String(text).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

export function formatDoctor(report) {
  const s = report.summary;
  const lines = [`환경 점검 — ${report.person || '사람 미정'} · ${kstText(new Date(report.generated_at))} KST${report.quick ? ' · 빠른 점검(네트워크 확인 생략)' : ''}`, ''];
  lines.push('| 점검 | 판정 | 내용 |', '|---|---|---|');
  for (const item of report.items) lines.push(`| ${CHECK_TEXT[item.check] || item.check}${item.target ? ` ${item.target}` : ''} | ${STATUS_TEXT[item.status]} | ${cell(item.message)} |`);
  for (const [actor, title] of [['human', '사람이 할 일'], ['agent', 'agent가 할 일(사람에게 확인한 뒤)']]) {
    const todo = report.items.filter((item) => item.fix && item.fix.actor === actor);
    if (!todo.length) continue;
    lines.push('', title);
    for (const item of todo) {
      lines.push(`- ${CHECK_TEXT[item.check] || item.check}${item.target ? ` ${item.target}` : ''}: ${item.fix.action}`);
      for (const command of item.fix.commands || []) lines.push(`  - \`${command}\``);
      for (const line of item.fix.lines || []) lines.push(`      ${line}`.trimEnd());
    }
  }
  lines.push('', `결과: 실패 ${s.fail}건, 주의 ${s.warn}건, 통과 ${s.ok}건, 생략 ${s.skip}건${s.fail ? ' — 실패를 고친 뒤 다시 점검한다' : ''}`);
  return lines.join('\n');
}

// ---- init ----

// 답 파일 검사(설계 §7.2). 고칠 곳을 모두 모아 돌려준다. 빈 목록이면 쓸 수 있다.
export function validateAnswers(answers, { origin = '' } = {}) {
  const problems = [];
  const bad = (where, text) => problems.push(`${where}: ${text}`);
  if (!isObject(answers)) return ['답 파일이 JSON 객체가 아니다'];
  if (answers.schema !== 1) bad('schema', '1이어야 한다');
  const project = answers.project;
  if (!isObject(project)) bad('project', '프로젝트 정보가 필요하다');
  else {
    if (!hasText(project.name)) bad('project.name', '프로젝트 이름이 필요하다');
    if (!hasText(project.summary)) bad('project.summary', '한 줄 설명이 필요하다');
    if (!hasText(project.work_root)) bad('project.work_root', '작업 기본 폴더 이름이 필요하다');
    else if (/[\\/]/.test(project.work_root)) bad('project.work_root', `경로가 아니라 폴더 이름 하나다: ${project.work_root}`);
    const docs = project.external_docs;
    if (docs !== null && docs !== undefined) {
      if (!isObject(docs) || !DOC_KINDS.includes(docs.kind)) bad('project.external_docs.kind', `${DOC_KINDS.join(' | ')} 중 하나다`);
      else if (docs.kind !== 'none' && !hasText(docs.notation)) bad('project.external_docs.notation', '기록에 적는 표기법이 필요하다(예: SVN: <경로> (r<리비전>))');
    }
  }
  if (answers.repository_url !== undefined && answers.repository_url !== null && !hasText(answers.repository_url)) bad('repository_url', '문자열이어야 한다');
  else if (!hasText(answers.repository_url) && !origin) bad('repository_url', 'collabo 저장소 주소가 필요하다(origin도 없다)');

  const products = new Set();
  if (!Array.isArray(answers.products) || !answers.products.length) bad('products', '제품이 하나 이상 필요하다');
  else {
    answers.products.forEach((item, i) => {
      if (!isObject(item) || typeof item.id !== 'string' || !ID.test(item.id)) bad(`products[${i}].id`, '영문 소문자로 시작하고 a-z·0-9·-만 쓴다');
      else if (products.has(item.id)) bad(`products[${i}].id`, `중복: ${item.id}`);
      else products.add(item.id);
      if (!isObject(item) || !hasText(item.name)) bad(`products[${i}].name`, '이름이 필요하다');
    });
  }
  if (answers.code_repos !== undefined && !Array.isArray(answers.code_repos)) bad('code_repos', '목록이어야 한다');
  else {
    const names = new Set();
    (answers.code_repos || []).forEach((item, i) => {
      if (!isObject(item) || !hasText(item.name)) bad(`code_repos[${i}].name`, '이름이 필요하다');
      else if (names.has(item.name)) bad(`code_repos[${i}].name`, `중복: ${item.name}`);
      else names.add(item.name);
      if (!isObject(item) || !hasText(item.url)) bad(`code_repos[${i}].url`, '주소가 필요하다');
      const listed = isObject(item) ? item.products : undefined;
      if (listed !== undefined && !Array.isArray(listed)) bad(`code_repos[${i}].products`, '목록이어야 한다');
      for (const id of Array.isArray(listed) ? listed : []) if (!products.has(id)) bad(`code_repos[${i}].products`, `products에 없는 값: ${id}`);
    });
  }

  const people = isObject(answers.people) ? answers.people : null;
  const emails = new Map();
  if (!people || !Object.keys(people).length) bad('people', '사람이 한 명 이상 필요하다');
  for (const [id, person] of Object.entries(people || {})) {
    if (!ID.test(id) || id === UNASSIGNED) bad(`people.${id}`, `사람 ID는 영문 소문자로 시작하고 a-z·0-9·-만 쓴다(${UNASSIGNED} 제외)`);
    if (!isObject(person)) {
      bad(`people.${id}`, '이름·GitHub 계정·이메일 객체가 필요하다');
      continue;
    }
    if (!hasText(person.name)) bad(`people.${id}.name`, '이름이 필요하다');
    if (person.github !== null && person.github !== undefined && !hasText(person.github)) bad(`people.${id}.github`, 'GitHub 계정 이름이나 null이다');
    if (!Array.isArray(person.emails)) bad(`people.${id}.emails`, '이메일 목록이 필요하다(commit 작성자를 알아보는 데 쓴다)');
    for (const address of Array.isArray(person.emails) ? person.emails : []) {
      if (typeof address !== 'string' || !/^[^@\s]+@[^@\s]+$/.test(address)) bad(`people.${id}.emails`, `이메일이 아니다: ${address}`);
      else if (emails.has(address.toLowerCase())) bad(`people.${id}.emails`, `${emails.get(address.toLowerCase())}와 겹친다: ${address}`);
      else emails.set(address.toLowerCase(), id);
    }
  }
  const known = (id) => Boolean(people && people[id]);
  if (!Array.isArray(answers.approvers) || !answers.approvers.length) bad('approvers', '모든 task를 승인할 수 있는 사람이 한 명 이상 필요하다');
  else for (const id of answers.approvers) if (!known(id)) bad('approvers', `people에 없는 사람: ${id}`);
  if (answers.fallback !== undefined && answers.fallback !== null) {
    if (!isObject(answers.fallback)) bad('fallback', 'owner·approver 객체다');
    else for (const key of ['owner', 'approver']) if (answers.fallback[key] !== undefined && !known(answers.fallback[key])) bad(`fallback.${key}`, `people에 없는 사람: ${answers.fallback[key]}`);
  }
  if (answers.sync !== undefined && typeof answers.sync !== 'boolean') bad('sync', 'true 또는 false다');

  const publish = answers.publish;
  if (publish !== undefined && publish !== null) {
    if (!isObject(publish)) bad('publish', '게시 설정 객체나 null이다');
    else {
      if (typeof publish.repository !== 'string' || !/^[^/\s]+\/[^/\s]+$/.test(publish.repository)) bad('publish.repository', '<조직>/<저장소> 모양이다');
      for (const key of ['branch', 'path']) if (!hasText(publish[key])) bad(`publish.${key}`, '값이 필요하다');
      if (!Array.isArray(publish.products) || !publish.products.length) bad('publish.products', '게시할 제품이 하나 이상 필요하다');
      else for (const id of publish.products) if (!products.has(id)) bad('publish.products', `products에 없는 값: ${id}`);
      for (const key of ['include', 'rewrite_paths']) if (publish[key] !== undefined && !Array.isArray(publish[key])) bad(`publish.${key}`, '목록이다');
      if (publish.replace !== undefined && !isObject(publish.replace)) bad('publish.replace', '바꿀 문구 객체다');
    }
  }
  return problems;
}

function projectConfig(answers) {
  const first = answers.approvers[0];
  const docs = answers.project.external_docs;
  return {
    schema_version: 2,
    _comment: 'collabo 프로젝트 설정(AGENT_PROTOCOL_v2 §12·§13). 첫 설정(init)으로 만들었다. 사람 ID는 task의 owner·approver, plan/result의 next_actor·approved_by에 쓴다. github 값이 null이면 그 사람에게는 멘션·담당 지정을 하지 않는다.',
    project: {
      name: answers.project.name,
      summary: answers.project.summary,
      work_root: answers.project.work_root,
      external_docs: docs && docs.kind !== 'none' ? { kind: docs.kind, notation: docs.notation } : null,
    },
    products: answers.products.map(({ id, name }) => ({ id, name })),
    code_repos: (answers.code_repos || []).map(({ name, url, products }) => ({ name, url, products: products || [] })),
    people: Object.fromEntries(Object.entries(answers.people).map(([id, p]) => [id, { name: p.name, github: p.github ?? null, emails: [...p.emails] }])),
    approvers: [...answers.approvers],
    fallback: { owner: (answers.fallback && answers.fallback.owner) || first, approver: (answers.fallback && answers.fallback.approver) || first },
    required_from: 'task-0001',
    next_actor_by_status: { ...NEXT_ACTOR_BY_STATUS },
    issues: { since: 'task-0001', include: [], exclude: [] },
    legacy: {},
    lint: { legacy_duplicate_ids: [] },
    ignored_authors: [],
    publish: answers.publish ?? null,
  };
}

// 틀 맨 위의 안내 주석(틀을 고치는 사람용) 한 줄과 그 뒤 빈 줄을 뺀다.
function stripTemplateNote(text) {
  const lines = text.split('\n');
  const i = lines.findIndex((line) => /^<!--.*-->\s*$/.test(line));
  if (i >= 0) lines.splice(i, lines[i + 1] === '' ? 2 : 1);
  return lines.join('\n');
}

function fill(template, values, name) {
  const text = template.replace(/\{\{([a-z_.]+)\}\}/g, (all, key) => {
    if (!(key in values)) throw new Error(`${name}: 채울 값이 없는 자리 ${all}`);
    return values[key];
  });
  const left = /\{\{[^}]*\}\}/.exec(text);
  if (left) throw new Error(`${name}: 채우지 못한 자리 ${left[0]}`);
  return text;
}

function projectValues(config) {
  const { project, products, code_repos: repos, publish } = config;
  const docs = project.external_docs;
  const docsLine = docs ? `업무 원본은 ${DOC_PLACE[docs.kind]}에 있다. 기록에는 \`${docs.notation}\`로 적는다.` : '저장소 밖 업무 원본은 없다.';
  const reposLine = repos.length
    ? `제품 코드는 ${repos.map((r) => `\`${r.name}\``).join('·')} 저장소에 있다(\`project.json\`의 \`code_repos\`). 내 PC의 위치는 개인 설정(\`${PERSONAL_FILE}\`)의 \`paths\`에 적고, 위치를 적은 저장소만 \`doctor\`가 점검한다. 기록에는 \`<저장소 이름>/<저장소 기준 경로>\`로 적는다(규약 §6.4).`
    : '제품 코드 저장소는 따로 없다.';
  const publishLines = publish
    ? [`- \`${publish.repository}\`(${publish.branch})의 \`${publish.path}\`에 현황 요약을, 그 옆 \`기록/\` 폴더에 게시 제품(${publish.products.map((id) => `\`${id}\``).join('·')}) task의 원문을 게시한다(\`collabo-publish\`, README "자동화").`,
      '- 게시하는 프로젝트이므로 기록은 외부 독자가 읽는다는 전제로 쓴다. token·비밀 키·개인 비밀번호는 기록하지 않는다.'].join('\n')
    : '- 게시하지 않는다.';
  return {
    'project.name': project.name,
    'project.summary': project.summary,
    'project.work_root': project.work_root,
    'products.rows': products.map((p) => `| \`${p.id}\` | ${p.name} |`).join('\n'),
    'external_docs.line': docsLine,
    'code_repos.line': reposLine,
    'publish.lines': publishLines,
  };
}

// 프로젝트용 kit.json: source 표시를 빼고, 실제로 설치한 관리 파일의 해시를 적는다(갱신 도구가 프로젝트에서 고쳤는지 이것으로 안다).
function projectKit(kit, repo) {
  return {
    _comment: '쓰는 kit 버전과 kit이 관리하는 공통 파일 목록·설치 해시. kit 갱신 도구가 이 목록으로 공통 파일을 바꾼다(프로젝트에서 고친 파일은 바꾸지 않고 보여 준다). 첫 설정(init)으로 만들었다.',
    kit: kit.kit,
    version: kit.version,
    files: Object.fromEntries(Object.keys(kit.files).map((rel) => [rel, fileHash(repo, rel)])),
  };
}

function writeText(repo, rel, text) {
  const file = path.join(repo, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

// 지운 파일이 있던 폴더 중 빈 폴더를 안쪽부터 지운다.
function removeEmptyDirs(repo, files) {
  const dirs = new Set();
  for (const rel of files) for (let dir = path.posix.dirname(rel); dir !== '.'; dir = path.posix.dirname(dir)) dirs.add(dir);
  for (const dir of [...dirs].sort((a, b) => b.length - a.length)) {
    const full = path.join(repo, dir);
    try {
      if (!fs.readdirSync(full).length) fs.rmdirSync(full);
    } catch {
      // 이미 없다
    }
  }
}

function deletedGroups(files) {
  const groups = {};
  for (const rel of files) {
    const key = KIT_RECORDS.find((dir) => rel.startsWith(dir)) || 'kit 전용 파일';
    groups[key] = (groups[key] || 0) + 1;
  }
  return groups;
}

export function initProject(root, answersFile) {
  const located = locateRepo(root);
  const top = isDir(located) ? gitValue(located, ['rev-parse', '--show-toplevel']) : '';
  if (!top) throw new Error(`git 저장소가 아니다: ${posix(located)}`);
  const repo = path.resolve(top);
  let kit = null;
  try {
    kit = JSON.parse(readText(path.join(repo, KIT_FILE)));
  } catch {
    // 아래에서 거절한다
  }
  if (!isObject(kit) || kit.source !== true) {
    throw new Error(`이미 설정된 프로젝트다 — ${KIT_FILE}에 kit 저장소 표시(source: true)가 없어 아무것도 바꾸지 않았다. 설정을 바꾸려면 framework/config/project.json을 직접 고친다`);
  }
  // template으로 만든 새 저장소도 source: true를 그대로 갖는다. origin이 kit 저장소 자신이면 kit의 기록을 지우지 않도록 거절한다.
  const origin = gitValue(repo, ['remote', 'get-url', 'origin']);
  if (origin && hasText(kit.kit) && repoKey(origin).endsWith(`/${kit.kit.toLowerCase()}`)) {
    throw new Error(`이 저장소는 kit 저장소 자신이다(origin ${redactUrl(origin)}) — 첫 설정은 template으로 만든 새 저장소에서 실행한다. 아무것도 바꾸지 않았다`);
  }
  const dirty = git(['status', '--porcelain', '--untracked-files=all'], { cwd: repo }).split('\n').filter(Boolean);
  if (dirty.length) {
    throw new Error(`작업 트리에 commit 하지 않은 변경이 ${dirty.length}건 있어 아무것도 바꾸지 않았다(예: ${dirty.slice(0, 3).map((line) => line.slice(3)).join(', ')}) — 정리한 뒤 다시 실행한다. 답 파일은 저장소 밖에 둔다`);
  }
  let answers;
  try {
    answers = JSON.parse(readText(path.resolve(answersFile)));
  } catch (error) {
    throw new Error(`답 파일을 읽을 수 없다: ${error.message}`);
  }
  const problems = validateAnswers(answers, { origin });
  if (problems.length) throw new Error(`답 파일에 고칠 곳이 ${problems.length}건 있어 아무것도 바꾸지 않았다\n${problems.map((p) => `- ${p}`).join('\n')}`);

  const tracked = git(['ls-files', '-z'], { cwd: repo }).split('\0').filter(Boolean);
  const managed = Object.keys(isObject(kit.files) ? kit.files : {});
  const absent = managed.filter((rel) => !tracked.includes(rel));
  if (!managed.includes('framework/tools/collabo.mjs') || absent.length) {
    throw new Error(`${KIT_FILE}의 관리 목록이 저장소와 맞지 않아 아무것도 바꾸지 않았다${absent.length ? `(없는 파일: ${absent.join(', ')})` : '(도구 목록이 없다)'}`);
  }
  const config = projectConfig(answers);
  const template = (rel) => stripTemplateNote(readText(path.join(repo, 'framework', 'templates', rel)));
  const repository = hasText(answers.repository_url) ? answers.repository_url : redactUrl(origin);
  const texts = {
    'framework/config/project.json': `${JSON.stringify(config, null, 2)}\n`,
    'PROJECT.md': fill(template('PROJECT.project.md'), projectValues(config), 'PROJECT.project.md'),
    'README.md': fill(template('README.project.md'), {
      'project.name': config.project.name, 'project.summary': config.project.summary, 'project.work_root': config.project.work_root, repository_url: repository,
    }, 'README.project.md'),
    [NEXT_ID]: '0001\nlast: init\n',
    [KIT_FILE]: `${JSON.stringify(projectKit(kit, repo), null, 2)}\n`,
    [KEEP]: '',
  };
  const managedSet = new Set(managed);
  const doomed = tracked.filter((rel) => (KIT_RECORDS.some((dir) => rel.startsWith(dir)) && rel !== NEXT_ID)
    || (MANAGED_DIRS.some((dir) => rel.startsWith(dir)) && !managedSet.has(rel)) || KIT_ONLY_FILES.includes(rel));
  for (const rel of doomed) fs.rmSync(path.join(repo, rel), { force: true });
  removeEmptyDirs(repo, doomed);
  for (const [rel, text] of Object.entries(texts)) writeText(repo, rel, text);
  return {
    project: config.project.name, deleted: deletedGroups(doomed), deleted_total: doomed.length, written: Object.keys(texts),
    work_root: config.project.work_root, guide: guideLines(config, { existing: guideFiles(path.dirname(repo)).length > 0 }),
    sync: answers.sync === true, publish: Boolean(config.publish),
  };
}

export function formatInit(outcome) {
  const groups = Object.entries(outcome.deleted).map(([key, count]) => `${key} ${count}건`).join(', ') || '없음';
  const lines = [
    `첫 설정을 마쳤다 — ${outcome.project}`,
    `- 지운 kit 기록과 kit 전용 파일 ${outcome.deleted_total}건: ${groups}`,
    `- 쓴 파일: ${outcome.written.join(', ')}`,
    '- commit은 하지 않았다. commit 전이면 `git restore .`로 되돌리고 새로 생긴 `agents/common/.gitkeep`을 지우면 처음 상태가 된다.',
    '',
    '다음 할 일',
    '1. push 전 검사를 켠다: `git config core.hooksPath .githooks`',
    '2. 점검한다: `node framework/tools/collabo.mjs doctor --quick` — 실패가 있으면 먼저 고친다(git 신원·people 등록 등)',
    `3. 변경을 확인하고 한 commit으로 올린다(검사가 첫 설정 commit으로 알아본다): \`git add -A\` → \`git commit -m "collabo init: ${outcome.project} 첫 설정"\` → \`git push\``,
    `4. 작업 기본 폴더(${outcome.work_root}/)의 지침 파일(CLAUDE.md 또는 AGENTS.md)에 아래 줄을 넣는다(사람이 확인한 뒤):`,
    ...outcome.guide.map((line) => `      ${line}`.trimEnd()),
  ];
  let n = 5;
  if (outcome.sync) lines.push(`${n++}. Issue 동기화: GitHub 저장소 Settings → Secrets and variables → Actions의 Variables 탭에 \`SYNC_ENABLED=true\`(사람). Secrets 탭에 넣으면 오류 없이 무시된다`);
  if (outcome.publish) lines.push(`${n++}. 외부 게시: 쓰기 자격(\`PUBLISH_SSH_KEY\` 또는 \`PUBLISH_TOKEN\`)은 Secrets 탭, \`PUBLISH_ENABLED=true\`는 Variables 탭(사람, README "외부 게시를 쓰는 경우")`);
  lines.push(`${n}. 전체 점검: \`node framework/tools/collabo.mjs doctor\` (원격 접속·제품 저장소 권한까지)`);
  return lines.join('\n');
}
