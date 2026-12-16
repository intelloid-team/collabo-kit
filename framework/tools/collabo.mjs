#!/usr/bin/env node
// collabo 도구 진입점(설계_v1 §5): node framework/tools/collabo.mjs <명령> [옵션]
// 외부 패키지 없이 Node 22 이상의 내장 기능만 쓴다. 출력은 UTF-8·LF다.
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { buildStatusReport, formatStatus, resolveCollaboRoot } from './status.mjs';
import { GitHub, MemoryGitHub, loadConfig, loadStatus, readText, setOutput } from './lib.mjs';
import { lintRange, printReport } from './lint.mjs';
import { runSync, summaryText, writePreview } from './sync.mjs';
import { processEvent, reconcile, outcomeText as commentOutcome } from './comments.mjs';
import { publish, outcomeText as publishOutcome, targetLines } from './publish.mjs';
import {
  loadContext, parseOptionTime, markBrief, currentMode, setMode, PERSONAL_FILE, briefReport, nextReport, inboxReport, estimateReport,
  followupsReport, whoReport, formatBrief, formatNext, formatInbox, formatEstimate, formatFollowups, formatWho,
} from './assistant.mjs';
import { doctorReport, formatDoctor, initProject, formatInit } from './setup.mjs';
import { updateReport, formatUpdate } from './update.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const root = { type: 'string', default: REPO_ROOT };
// 상태: --status FILE을 주면 그 JSON(옛 호출과 같은 형식)을, 없으면 조회 모듈로 계산한다.
const statusFile = { type: 'string' };
const statusOf = (values) => (values.status ? loadStatus(values.status) : buildStatusReport(values.root));

// 도우미 명령 공통: 사람·기준 시각(--now, 시험·재현용)·출력 형식
const helper = { root, person: { type: 'string' }, now: { type: 'string' }, format: { type: 'string', default: 'table' } };
function helperContext(values) {
  requireChoice('format', values.format, ['table', 'json']);
  const now = values.now ? parseOptionTime(values.now, 'now') : new Date();
  return loadContext(values.root, { now, person: values.person ?? null });
}
const render = (values, ctx, report, format) => (values.format === 'json' ? JSON.stringify(report, null, 2) : format(ctx, report));
const optionTime = (values, name) => (values[name] ? parseOptionTime(values[name], name) : null);

const COMMANDS = {
  status: {
    usage: 'status [--root DIR] [--task ID] [--order id|priority] [--format table|markdown|json]',
    summary: '기록에서 계산한 task 상태 조회(규약 §10). 읽기 전용',
    options: {
      root,
      task: { type: 'string' },
      order: { type: 'string', default: 'id' },
      format: { type: 'string', default: 'table' },
    },
    run(values) {
      requireChoice('order', values.order, ['id', 'priority']);
      requireChoice('format', values.format, ['table', 'markdown', 'json']);
      const report = buildStatusReport(values.root, { task: values.task ?? null, order: values.order });
      return formatStatus(report, values.format, { task: values.task ?? null });
    },
  },
  lint: {
    usage: 'lint [--root DIR] [--base REV] [--head REV]',
    summary: '기록 규칙 검사(규약 §13.4). base가 없으면 현재 트리만 본다. 오류가 있으면 실패한다',
    options: { root, base: { type: 'string', default: '' }, head: { type: 'string', default: 'HEAD' } },
    run(values) {
      const report = lintRange(values.root, values.base, values.head);
      printReport(report);
      return report.errors.length ? 1 : 0;
    },
  },
  sync: {
    usage: 'sync [--root DIR] [--only ID] [--dry-run [--out DIR]]',
    summary: '기록 → GitHub Issue 동기화(규약 §13.5). --dry-run은 GitHub에 쓰지 않고 미리보기만 만든다',
    options: {
      root, status: statusFile, only: { type: 'string' }, 'dry-run': { type: 'boolean', default: false }, out: { type: 'string' },
    },
    async run(values) {
      const config = loadConfig(values.root);
      const dryRun = values['dry-run'];
      const client = dryRun ? new MemoryGitHub({ repository: process.env.GITHUB_REPOSITORY || 'example-org/collabo' }) : new GitHub();
      const summary = await runSync({ status: statusOf(values), config, client, repoRoot: values.root, only: values.only ?? null });
      console.log(summaryText(summary));
      if (dryRun && values.out) {
        writePreview(client, values.out);
        console.log(`미리보기: ${values.out}`);
      }
      return 0;
    },
  },
  comments: {
    usage: 'comments [--root DIR] (--event FILE | --reconcile)',
    summary: 'Issue 댓글을 threads/에 기록하고 명령(/approve·/revise·/reject·/claim)을 처리한다. GitHub에 쓴다',
    options: { root, event: { type: 'string' }, reconcile: { type: 'boolean', default: false } },
    async run(values) {
      const config = loadConfig(values.root);
      const client = new GitHub();
      if (values.reconcile) {
        await reconcile({ repoRoot: values.root, config, client });
        return 0;
      }
      const file = values.event ?? process.env.GITHUB_EVENT_PATH;
      if (!file) throw new Error('--event <이벤트 파일> 또는 --reconcile이 필요하다');
      const outcome = await processEvent({ event: JSON.parse(readText(file)), repoRoot: values.root, config, client });
      console.log(commentOutcome(outcome));
      setOutput({ task_id: outcome.taskId || '', changed: outcome.sha ? 'true' : 'false' });
      return 0;
    },
  },
  publish: {
    usage: 'publish [--root DIR] (--out FILE | --target)',
    summary: '현황 요약과 기록 원문을 외부 게시용으로 만든다(규약 §12.3). --target은 대상 저장소·branch·경로를 출력한다',
    options: { root, status: statusFile, out: { type: 'string' }, target: { type: 'boolean', default: false } },
    run(values) {
      const config = loadConfig(values.root);
      if (!config.publish) throw new Error('게시 설정(publish)이 없다');
      if (values.target) return targetLines(config);
      if (!values.out) throw new Error('--out <요약 파일> 또는 --target이 필요하다');
      const annotate = process.env.GITHUB_ACTIONS === 'true';
      const outcome = publish({
        status: statusOf(values), config, repoRoot: values.root, out: values.out,
        log: (line) => console.log(annotate ? `::warning title=collabo publish::${line}` : line),
      });
      console.log(publishOutcome(outcome));
      setOutput({ changed: String(outcome.changed) });
      return 0;
    },
  },
  brief: {
    usage: 'brief [--root DIR] [--person ID] [--since ISO] [--mark] [--now ISO] [--format table|json]',
    summary: '브리핑 사실: 내 결정·나에게 온 새 댓글·하던 일·기준 시각 이후 바뀐 것·제안 후보(설계 §6.2). --mark는 개인 파일의 last_brief_at·last_brief_commit만 쓴다',
    options: { ...helper, since: { type: 'string' }, mark: { type: 'boolean', default: false } },
    run(values) {
      const ctx = helperContext(values);
      const report = briefReport(ctx, { since: optionTime(values, 'since') });
      if (values.mark) markBrief(ctx.repo, ctx.now);
      return render(values, ctx, report, formatBrief);
    },
  },
  next: {
    usage: 'next [--root DIR] [--person ID] [--limit N] [--unassigned] [--now ISO] [--format table|json]',
    summary: '다음 작업 후보와 이유(설계 §6.5). --unassigned는 맡을 수 있는 담당 미정 task 전부',
    options: { ...helper, limit: { type: 'string', default: '10' }, unassigned: { type: 'boolean', default: false } },
    run(values) {
      const limit = Number(values.limit);
      if (!Number.isInteger(limit) || limit < 1) throw new Error(`--limit 값은 1 이상의 정수여야 한다: ${values.limit}`);
      const ctx = helperContext(values);
      return render(values, ctx, nextReport(ctx, { limit, unassigned: values.unassigned }), formatNext);
    },
  },
  inbox: {
    usage: 'inbox [--root DIR] [--person ID] [--from COMMIT | --since ISO] [--all] [--now ISO] [--format table|json]',
    summary: '지난 브리핑 뒤 threads/에 기록된 댓글 가운데 나에게 온 것: 나를 부름·내 task·모두에게 알리는 머리표(설계 §6.4). 읽기 전용. 결과의 다음 기준을 --from에 넣어 같은 대화에서 이어 본다. --all은 모든 새 댓글',
    options: { ...helper, from: { type: 'string' }, since: { type: 'string' }, all: { type: 'boolean', default: false } },
    run(values) {
      if (values.from && values.since) throw new Error('--from과 --since는 함께 쓰지 않는다');
      const ctx = helperContext(values);
      return render(values, ctx, inboxReport(ctx, { from: values.from ?? null, since: optionTime(values, 'since'), all: values.all }), formatInbox);
    },
  },
  estimate: {
    usage: 'estimate --task ID [--root DIR] [--now ISO] [--format table|json]',
    summary: '분량 추정의 근거: 계획 예상 시간 또는 비슷한 완료 task(하루 8시간 환산), 선행 작업',
    options: { ...helper, task: { type: 'string' } },
    run(values) {
      if (!values.task) throw new Error('--task <ID>가 필요하다');
      const ctx = helperContext(values);
      return render(values, ctx, estimateReport(ctx, values.task), formatEstimate);
    },
  },
  followups: {
    usage: 'followups [--root DIR] [--since ISO] [--now ISO] [--format table|json]',
    summary: '보완 후보: 부분 완료·막힘·실패, 완료된 task의 열린 addendum, 기록 확인 필요, result의 남은 이슈·warnings',
    options: { ...helper, since: { type: 'string' } },
    run(values) {
      const ctx = helperContext(values);
      return render(values, ctx, followupsReport(ctx, { since: optionTime(values, 'since') }), formatFollowups);
    },
  },
  who: {
    usage: 'who [--task ID] [--root DIR] [--person ID] [--now ISO] [--format table|json]',
    summary: '수행자·동시 작업 의심·나는 이어서 할지 기다릴지, 그 task를 기다리는 task',
    options: { ...helper, task: { type: 'string' } },
    run(values) {
      const ctx = helperContext(values);
      return render(values, ctx, whoReport(ctx, { task: values.task ?? null }), formatWho);
    },
  },
  mode: {
    usage: 'mode [guide|answer-only] [--root DIR]',
    summary: '대화 방식 보기·바꾸기(설계 §6.3). guide는 agent가 이끌고, answer-only는 묻는 말에만 답한다. 값을 주면 개인 파일의 mode 한 값만 쓴다',
    options: { root },
    positionals: true,
    run(values, positionals) {
      const repo = resolveCollaboRoot(values.root);
      if (positionals.length > 1) throw new Error(`대화 방식은 하나만 준다: ${positionals.join(' ')}`);
      if (!positionals.length) return `대화 방식: ${currentMode(repo)} (개인 설정 ${PERSONAL_FILE})`;
      return `대화 방식을 바꿨다: ${setMode(repo, positionals[0])} (개인 설정 ${PERSONAL_FILE}, 새 대화에도 이어진다)`;
    },
  },
  doctor: {
    usage: 'doctor [--root DIR] [--quick] [--now ISO] [--format table|json]',
    summary: '환경 점검: Node·설정·git 신원·people 등록·push 전 검사·원격 연결·개인 파일·작업 기본 폴더·추가 작업 트리·제품 저장소(설계 §6.4). 읽기 전용. --quick은 네트워크를 쓰지 않는다. 실패가 있으면 종료 코드 1',
    options: { root, quick: { type: 'boolean', default: false }, now: { type: 'string' }, format: { type: 'string', default: 'table' } },
    run(values) {
      requireChoice('format', values.format, ['table', 'json']);
      const now = values.now ? parseOptionTime(values.now, 'now') : new Date();
      const report = doctorReport(values.root, { quick: values.quick, now });
      return { text: values.format === 'json' ? JSON.stringify(report, null, 2) : formatDoctor(report), code: report.summary.fail ? 1 : 0 };
    },
  },
  init: {
    usage: 'init --answers FILE [--root DIR]',
    summary: '첫 설정: 답 파일로 project.json·PROJECT.md·README.md를 만들고 template에 딸려 온 kit의 기록을 정리한다(설계 §7). kit 저장소 표시(source: true)가 있고 작업 트리가 깨끗할 때만 바꾼다. commit은 하지 않는다',
    options: { root, answers: { type: 'string' } },
    run(values) {
      if (!values.answers) throw new Error('--answers <답 파일>이 필요하다(형식 예: examples/init-answers.json)');
      return formatInit(initProject(values.root, values.answers));
    },
  },
  update: {
    usage: 'update --to vX.Y.Z [--apply] [--from 경로|주소] [--root DIR] [--format table|json]',
    summary: 'kit 갱신(설계 §8): 지정한 태그를 받아 관리 파일을 설치 해시로 비교한다. 프로젝트에서 고친 공통 파일은 바꾸지 않고 차이를 보여 준다. --apply는 나머지를 바꾸고 kit.json을 고친다(commit은 따로)',
    options: { root, to: { type: 'string' }, apply: { type: 'boolean', default: false }, from: { type: 'string' }, format: { type: 'string', default: 'table' } },
    run(values) {
      requireChoice('format', values.format, ['table', 'json']);
      if (!values.to) throw new Error('--to vX.Y.Z가 필요하다');
      const report = updateReport(values.root, { to: values.to, from: values.from ?? null, apply: values.apply });
      return values.format === 'json' ? JSON.stringify(report, null, 2) : formatUpdate(report);
    },
  },
  help: {
    usage: 'help [명령]',
    summary: '명령 목록과 사용법. 명령을 주면 그 명령이 있을 때만 성공한다',
    options: {},
    positionals: true,
    run(values, positionals) {
      if (!positionals.length) return overview();
      const command = COMMANDS[positionals[0]];
      if (!command) throw new Error(missingCommand(positionals[0]));
      return `node framework/tools/collabo.mjs ${command.usage}\n  ${command.summary}`;
    },
  },
};

// 설계_v1 §5.2의 명령 중 아직 들어오지 않은 것. 부르면 알리고 실패한다.
const PLANNED = [];

function requireChoice(name, value, choices) {
  if (!choices.includes(value)) throw new Error(`--${name} 값은 ${choices.join(' | ')} 중 하나여야 한다: ${value}`);
}

function missingCommand(name) {
  return PLANNED.includes(name) ? `아직 구현되지 않은 명령: ${name} (kit 개발 중)` : `없는 명령: ${name}`;
}

function overview() {
  const lines = ['사용법: node framework/tools/collabo.mjs <명령> [옵션]', '', '명령:'];
  for (const command of Object.values(COMMANDS)) lines.push(`  ${command.usage}`, `      ${command.summary}`);
  if (PLANNED.length) lines.push('', `준비 중: ${PLANNED.join(', ')}`);
  return lines.join('\n');
}

// 명령은 출력할 문자열이나 종료 코드를 돌려준다. 진행 상황을 바로 찍는 명령은 종료 코드만 돌려준다.
// 출력과 종료 코드가 함께 필요하면(doctor) { text, code }를 돌려준다.
async function main(argv) {
  const [name, ...rest] = argv;
  if (!name || name === '--help' || name === '-h') return overview();
  const command = COMMANDS[name];
  if (!command) throw new Error(missingCommand(name));
  let parsed;
  try {
    parsed = parseArgs({ args: rest, options: command.options, allowPositionals: Boolean(command.positionals), strict: true });
  } catch (error) {
    if (!String(error.code).startsWith('ERR_PARSE_ARGS_')) throw error;
    throw new Error(`옵션을 해석할 수 없다(${rest.join(' ')}). 사용법: node framework/tools/collabo.mjs ${command.usage}`);
  }
  return command.run(parsed.values, parsed.positionals);
}

try {
  const outcome = await main(process.argv.slice(2));
  if (typeof outcome === 'string') process.stdout.write(`${outcome}\n`);
  else if (outcome && typeof outcome === 'object') {
    process.stdout.write(`${outcome.text}\n`);
    process.exitCode = outcome.code;
  } else process.exitCode = outcome ?? 0;
} catch (error) {
  process.stderr.write(`collabo: ${error.message}\n`);
  process.exitCode = 1;
}
