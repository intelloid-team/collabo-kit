# collabo-kit — file-based collaboration between people and AI agents

collabo-kit is the common kit of collabo, the collaboration record system that Intelloid uses on its projects.
Requests (tasks), plans, and results are kept as Markdown files. People make the decisions and approvals; AI agents drive and carry out the work.

[한국어](README.md)

- Status: v1.4.0 (2026-12-16), released under the MIT License ([LICENSE](LICENSE)). See [CHANGELOG.md](CHANGELOG.md) for changes.
- Language: the protocol, guides, templates, and tool messages are in Korean. This English page is an overview; the Korean [README.md](README.md) and [design document](docs/설계_v1.md) are the reference.
- Origin: the protocol (v2.3) and tools that ran on the first project that adopted collabo, generalized into a kit.

## How it works

- **Files are the source of truth.** Status, whose turn it is, and history are computed from the records in the repository and its git history. GitHub Issues are copies generated from the files.
- **Plan first.** A person writes a task. An agent publishes a plan with `approval_status: pending`. The approver approves it (in chat, by an Issue comment `/approve plan-…`, or by editing three fields). Only then does the agent do the work and publish a result.
- **Published plans and results are immutable.** Changes are made by publishing a new file with a new timestamp.
- **Agent-neutral.** The rules for agents live in one file, [AGENTS.md](AGENTS.md). Claude Code reads it through [CLAUDE.md](CLAUDE.md); other agents can point to the same file.
- **Tools without dependencies.** One entry point, `node framework/tools/collabo.mjs`, built only on the Node.js standard library (Node 22 or later). GitHub Actions use only `actions/checkout`, `actions/setup-node`, and `actions/upload-artifact`.

## What is inside

| Path | Contents |
|---|---|
| [AGENT_PROTOCOL_v2.md](AGENT_PROTOCOL_v2.md) | The common protocol (v2.8) |
| [AGENTS.md](AGENTS.md) · [CLAUDE.md](CLAUDE.md) | Rules for agents, including the assistant rules (how to start a conversation, conversation modes, taking over work) |
| [PROJECT.md](PROJECT.md) | Project-specific rules — in this repository, the rules of the kit repository itself |
| `framework/config/project.json` | Project settings — people, approvers, products, Issue scope, external publishing |
| `framework/kit.json` | The kit version and the files the kit manages |
| `framework/templates/` | Templates for tasks, addenda, plans, and results, and the README and PROJECT templates for new projects |
| `framework/tools/`, `.github/workflows/` | Tools and automation: status, record checks (`lint`), file-to-Issue sync, comment journaling, external publishing, assistant queries (`brief`, `next`, `inbox`, `estimate`, `followups`, `who`), conversation mode (`mode`), environment check (`doctor`), first setup (`init`), and kit update (`update`). Run `node framework/tools/collabo.mjs help`. Tests: `node --test "framework/tools/test/*.test.mjs"` |
| `examples/` | A fictional example project (`sample/`) and an example answer file for `init` (`init-answers.json`) |
| [CHANGELOG.md](CHANGELOG.md) | Kit changes (kept only in the kit repository) |
| [LICENSE](LICENSE) · `framework/LICENSE` | MIT License. `framework/LICENSE` is the notice that travels with the kit files into new projects |

## Starting a new project

1. Create a new repository from this one with "Use this template". Records contain people and work details, so it is usually private (see "Using a public repository" below). Do not fork: a fork of a public repository cannot be private.
2. Clone it as `collabo` inside your project's working folder and ask your agent for "project setup" (프로젝트 설정). The agent asks for the project name, products, people, where the project documents live, and so on, and collects the answers in a temporary answer file outside the repository (shaped like [examples/init-answers.json](examples/init-answers.json)).
3. The agent runs `node framework/tools/collabo.mjs init --answers <answer file>`.
   - It writes `framework/config/project.json`, `PROJECT.md`, and `README.md` from the answers, removes what only the kit repository needs (`docs/`, `examples/`, `CHANGELOG.md`, `LICENSE`, `README.en.md`, and tools outside the managed list), and starts task numbers at 0001.
   - It only runs when `framework/kit.json` has `source: true` and the working tree is clean. It refuses in an already configured project and in the kit repository itself. It does not commit.
4. Turn on the pre-push check (`git config core.hooksPath .githooks`), run `doctor`, and push the changes as one commit. The record check recognizes it as the first-setup commit.
5. Add the few lines the agent suggests to the instruction file of your working folder (CLAUDE.md or AGENTS.md): at the start of every conversation, read and follow `collabo/AGENTS.md` first.
6. New members follow "처음 한 번" (first time) and "agent와 일하기" (working with the agent) in the project's README.
7. To use Issue sync and comment journaling, add `SYNC_ENABLED` = `true` on the **Variables** tab of Settings → Secrets and variables → Actions. A value put on the Secrets tab is not visible to the workflows, which then behave as if sync were off, without any error.

## Updating the kit

- The kit is released as version tags (`vX.Y.Z`): major for changes to the record format or protocol, minor for new features, patch for fixes.
- Tags in this public repository start at v1.2.0. Earlier versions (v1.0.0–v1.1.1) were released before the kit became public.
- In a project, ask the agent to "update the kit" (kit 업데이트해 줘), or preview with `node framework/tools/collabo.mjs update --to vX.Y.Z`.
  - By default the kit is fetched from this public repository (the `kit` value in `framework/kit.json`), so no login is needed. To fetch from somewhere else, such as a private copy, pass `--from <url>` or set `kit_source` in the personal settings file `.collabo.local.json`.
  - Each common file is compared with the hash recorded at installation. Files changed in the project are not overwritten; the differences are shown instead.
  - After review, `--apply` updates the rest; commit the result as one commit.
  - Project files, records, and personal files are never touched. If the templates for new projects change, only the differences are shown.

## Using a public repository

If the records repository is public, all tasks, plans, results, and comment journals are public. Decide first in `PROJECT.md` what must not be written in records (details about clients or people, secrets, and so on).

- With Issue sync on, anyone can comment on Issues, but only comments from GitHub accounts registered in `people` (the `github` value) are journaled to `threads/` and processed as commands (`/claim`, `/approve`, and so on). Comments from other accounts create no commits or replies and appear only in the Actions run log.
- People are recognized only by their GitHub account name. An account whose name matches a person ID or an email of someone in `people` is treated as unregistered.
- Comments on Issues without the `collabo` label are not processed.

## License

[MIT](LICENSE) © 2026 Intelloid. The kit files copied into a new project keep the notice in `framework/LICENSE`. The license of a project repository and the rights to its records are decided by that project.
