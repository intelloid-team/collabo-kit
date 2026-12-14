# collabo — {{project.name}} 협업 기록

<!-- 이 파일은 kit의 새 프로젝트용 안내 틀이다. 첫 설정(init)이 {{…}} 자리를 project.json 값으로 채워 저장소의 README.md로 만든다. -->

{{project.summary}}

사람과 AI agent가 주고받는 작업 요청(task)·계획(plan)·결과(result)를 모아 두는 저장소입니다.
규칙은 [AGENT_PROTOCOL_v2.md](AGENT_PROTOCOL_v2.md), agent 수칙은 [AGENTS.md](AGENTS.md), 이 프로젝트만의 규칙은 [PROJECT.md](PROJECT.md)에 있습니다.

## 처음 한 번

GitHub 조직에 초대받아 이 저장소에 쓰기 권한이 있어야 합니다. agent(Claude Code 등)와 함께 일한다면 작업 폴더를 작업 기본 폴더(`{{project.work_root}}/`)로 열어 두면 됩니다. agent가 작업 기본 폴더의 지침과 이 저장소의 `AGENTS.md`를 따라 task 만들기, 맡을 일 설명, 나에게 맡기기, 계획·결과 발행을 대신합니다. 제품 코드도 다룬다면 제품 저장소가 있는 폴더를 agent의 추가 작업 폴더로 지정하고, 각 저장소의 내 PC 위치를 개인 설정 `paths`에 적습니다(위치를 적은 저장소만 `doctor`가 점검합니다).

1. 작업 기본 폴더 아래에 `collabo` 이름으로 clone 합니다.

   ```bash
   git clone {{repository_url}} collabo
   ```

2. 이 저장소에서 쓸 git 이름·이메일을 본인 것으로 정합니다. 누가 한 일인지가 이것으로 남습니다(규약 §13.6). agent가 commit 해도 같습니다.

   ```bash
   git config user.name "<이름>"
   ```

   ```bash
   git config user.email "<이메일>"
   ```

3. push 전 검사를 켭니다. Node 22 이상이 있으면 동작하고, 없으면 건너뜁니다.

   ```bash
   git config core.hooksPath .githooks
   ```

4. [framework/config/project.json](framework/config/project.json)의 `people`에 본인 사람 ID·GitHub 계정·위 이메일을 추가합니다(직접 commit 하거나 관리자에게 요청). 있어야 알림을 받고, 작성자로 인식됩니다.
5. 로컬 조회·검사에는 Node 22 이상이 필요합니다. 제품 코드 작업은 해당 제품 저장소의 권한이 따로 필요합니다.
6. 위 설정을 한 번에 점검합니다. agent에게 "환경 점검해 줘"라고 해도 됩니다. 고칠 것을 사람이 할 일(초대 수락·SSO 승인 등)과 agent가 할 일로 나눠 보여 줍니다.

   ```bash
   node framework/tools/collabo.mjs doctor
   ```

## agent와 일하기

agent(Claude Code·Codex 등)는 종류와 관계없이 이 저장소 `AGENTS.md`의 같은 수칙을 따릅니다. 명령을 몰라도 평소 말로 묻고 요청하면 됩니다.

- **그날 첫 대화**
  - 무엇을 묻든 agent가 먼저 최신 기록을 받고(`git pull`), 환경을 점검하고(`doctor --quick`), 브리핑합니다(`brief`).
  - 첫 답은 이 순서입니다: 내 결정이 필요한 것 → 내가 하던 일 → 바뀐 것 → 오늘 할 일 제안
- **사람이 직접 하는 일**
  - GitHub 조직 초대 수락, SSO 승인, git 로그인, 비밀값 입력
  - 계획 승인과 결정
  - agent는 비밀번호·token을 받거나 다루지 않습니다.
- **대화 방식**
  - 기본은 agent가 이끌며 다음 일을 제안합니다.
  - "묻는 말에만 답해"라고 하면 제안과 질문을 멈춥니다. "다시 안내해 줘"라고 하면 돌아옵니다.
  - 이 선택은 내 PC의 개인 설정(`.collabo.local.json`, git에 올리지 않음)에 남아 새 대화에도 이어집니다.

| 이렇게 말하면 | agent가 하는 일 | 내가 정하는 것 |
|---|---|---|
| "오늘 할 일?", "뭐부터 할까?", "내 차례 뭐 있어?" | 최신 받기·점검·브리핑 | 무엇부터 할지 |
| "그동안 뭐가 바뀌었어?", "○○ 님이 한 일 알려 줘" | 바뀐 기록과 git 이력 요약 | — |
| "전체 현황 알려 줘", "다음에 할 작업은?" | 상태와 다음 후보, 그 이유 | 착수 순서 |
| "task-0012 어떻게 됐어?" | 그 task의 요청서·plan·result와 댓글 기록 요약 | — |
| "이거 얼마나 걸려?", "언제 할 수 있어?" | 비슷한 과거 task로 추정, 선행 작업 상태 | 나눌지 |
| "보완할 것 있어?" | 부분 완료·남은 이슈 모음 | 후속 작업으로 정의할지 |
| "이거 누가 하고 있어?", "내가 이어서 해도 돼?" | 수행자와 기다림 판정 | 이어받을지(담당자와 확인) |
| "맡을 일 있어?", "그거 나한테 맡겨 줘" | 담당 미정 목록 → 담당 기록. 계획이 이미 있으면 이어받을지 먼저 묻습니다 | 맡을지, 승인자 |
| "새 작업 만들자: …" | 확인할 것·정할 것을 먼저 묻고 요청서 작성 | 범위·우선순위·승인자 |
| "계획 세워 줘" | 먼저 묻고 계획 작성(승인 대기) | 승인·수정 요청·반려 |
| "승인합니다", "수정해 주세요: …", "반려합니다", "권장대로 해 줘" | 승인자이면 plan에 기록 → 승인이면 실행, 수정 요청이면 고친 계획을 새로 발행 | — |
| "작은 후속으로 남겨 줘" | 새 요청서 없이 직전 결과 끝에 한 줄(규약 §11) | — |
| "묻는 말에만 답해" / "다시 안내해 줘" | 대화 방식 바꾸기 | — |
| "환경 점검해 줘", "처음 설정 도와줘" | 점검과 할 일 나누기 | 초대 수락·SSO 승인 등 |
| "kit 업데이트해 줘" | 새 버전에서 바뀌는 공통 파일·충돌·틀 차이와 변경 이력을 보여 주고, 확인하면 적용 | 적용할지, 충돌·틀 차이를 어떻게 할지 |

agent가 위처럼 하지 않으면 "collabo/AGENTS.md 읽고 따라 줘"라고 말합니다.

## 구성

폴더별 역할은 규약 §2에 있습니다. 자주 여는 곳은 다음과 같습니다.

- `tasks/` 요청서, `agents/common/` plan·result, `threads/` Issue 댓글 기록
- `framework/templates/` 템플릿 — 새 요청서는 `task.template.md`, 추가 요청은 `addendum.template.md`
- `framework/config/project.json` 사람·승인자·제품·Issue 범위·외부 게시 설정, `PROJECT.md` 이 프로젝트만의 규칙

## 일하는 방법

| 할 일 | 방법 |
|---|---|
| 시작 전 | `git pull` |
| 새 task | `tasks/NEXT_ID` 번호로 요청서를 만들고 NEXT_ID를 올려 같은 commit으로 push (규약 §13.2) |
| 문서 발행 | commit 후 바로 push. push가 곧 상대에게 전달·알림입니다 |
| 계획 승인 | 해당 Issue 댓글 첫 줄에 `/approve plan-…`, 수정 요청 `/revise plan-… 사유`, 반려 `/reject plan-… 사유` |
| 질문 | 계획의 질의사항에 `- Q-01 @사람ID: …` 한 줄. 답은 Issue 댓글 `A-01: …` |
| 작은 후속 수정 | 별도 addendum 대신 직전 result 끝에 한 줄 (규약 §11) |
| 내 차례 보기 | Issues에서 `is:open label:collabo assignee:@me` |
| 맡을 일 찾기 | Issues에서 `is:open label:담당:미정` → 맡을 Issue에 댓글 첫 줄 `/claim` |
| 전체 현황 | Issues의 `label:collabo` 목록(상태·우선순위·제품 라벨로 거르기) |
| 로컬 조회 | `node framework/tools/collabo.mjs status --order priority` (규약 §10) |
| kit 갱신 | agent에게 "kit 업데이트해 줘" → 바뀌는 공통 파일·충돌을 보고 확인 → 적용 → 한 commit (`node framework/tools/collabo.mjs update --to vX.Y.Z`, 확인 뒤 `--apply`) |

- 승인자(`approver`)는 기본적으로 그 작업을 결정하는 사람 자신입니다. 다른 사람의 승인을 받으려면 그 사람을 승인자로 적습니다.
- 승인을 다른 사람에게 맡기는(위임) 것도 같습니다. 승인자가 요청서의 `approver`를 그 사람으로 바꿔 기록합니다. 댓글이나 대화로 정한 것만으로는 승인 명령(`/approve`)과 검사가 알지 못합니다. addendum은 부모의 승인자를 이어받으므로, 그 addendum만 맡기려면 그 요청서에 `approver`를 적습니다. `project.json`의 `approvers`는 위임과 관계없이 모든 task를 승인할 수 있습니다.
- 요청서의 `status`는 만들 때 `pending`으로 두고 고치지 않습니다. 지금 상태는 기록으로 계산됩니다(규약 §10).
- Issue는 파일에서 자동으로 만들어지는 사본입니다. 본문·라벨·담당·열고 닫기는 파일 상태를 따르며 손으로 바꿔도 다음 동기화 때 되돌아갑니다.
- `people`에 GitHub 계정이 등록된 사람의 Issue 댓글은 `threads/<task_id>.md`에 자동으로 기록되어 agent도 읽습니다. 등록되지 않은 계정의 댓글은 기록하지 않습니다(규약 §13.5).
- 발행된 plan/result는 고치지 않습니다. 예외는 plan의 승인 3필드(규약 §1-7)와 작은 후속의 한 줄(규약 §11)뿐입니다.
- 저장소 밖 업무 원본의 표기와 외부 게시 여부는 `PROJECT.md`를 따릅니다.
- token·비밀 키·개인 비밀번호는 어디에도 기록하지 않습니다.

## 자동화

| workflow | 하는 일 | 켜는 조건 |
|---|---|---|
| `collabo` | push·PR마다 기록 규칙 검사(도구가 바뀌면 시험도), main push·매일 아침 파일 → Issue 동기화, 매일 아침 빠진 댓글 기록 | 검사는 항상, 동기화는 저장소 변수 `SYNC_ENABLED=true`. 동기화를 쓰지 않으면 아침 실행은 건너뜁니다 |
| `collabo-comments` | `people`의 Issue 댓글을 `threads/`에 기록, 명령(`/approve`·`/revise`·`/reject`·`/claim`) 처리, 이어서 Issue 갱신 | 저장소 변수 `SYNC_ENABLED=true` |
| `collabo-publish`(선택) | 현황 요약과 기록 원문을 외부 저장소에 게시 | `project.json`의 `publish`, 쓰기 자격 비밀값(`PUBLISH_SSH_KEY` 또는 `PUBLISH_TOKEN`), 변수 `PUBLISH_ENABLED=true` |

- 저장소 변수(`SYNC_ENABLED`·`PUBLISH_ENABLED`·`PUBLISH_RUNS_ON`)는 Settings → Secrets and variables → Actions의 **Variables** 탭에 넣습니다. Secrets 탭에 넣으면 workflow가 읽지 못해 오류 없이 꺼진 것처럼 동작합니다. Secrets 탭에는 비밀값(`PUBLISH_SSH_KEY`·`PUBLISH_TOKEN`)만 넣습니다.
- 예약 실행(매일 아침 동기화, 외부 게시)은 GitHub 사정으로 예약 시각보다 몇 시간 늦게 시작될 수 있습니다. 게시물의 "기준" 시각은 실제로 실행된 시각입니다.
- GitHub Actions 무료 사용량은 조직 전체가 나눠 쓰고, job마다 분 단위로 올림 계산됩니다. 그래서 push·댓글 한 건에 job 하나만 돌게 묶었습니다.
- 도구는 `framework/tools/`에 있고 외부 패키지 없이 Node 내장 기능만 씁니다. GitHub의 `actions/checkout`·`actions/setup-node`·`actions/upload-artifact`(MIT)만 사용합니다.
- 도구는 로컬에서도 같습니다: `node framework/tools/collabo.mjs help`. 동기화 미리보기는 `sync --dry-run --out <폴더>`, 게시 미리보기는 `publish --out <폴더>/README.md`로 GitHub에 쓰지 않고 만들어 봅니다.
- 업무 도우미(agent)는 `brief`·`next`·`estimate`·`followups`·`who`·`doctor`로 기록에서 사실과 근거를 읽어 답합니다. 사람은 명령을 몰라도 평소 말로 물으면 됩니다("agent와 일하기"). 개인 설정은 git에 올리지 않는 `.collabo.local.json`에 둡니다.
- 끄기: 저장소 변수를 지우거나 `false`로 바꿉니다. 파일과 이력은 그대로 남습니다(규약 §13.7).

### 외부 게시를 쓰는 경우

- 게시 대상과 범위는 `project.json`의 `publish`에 적습니다: 대상 저장소(`repository`·`branch`·`path`), 게시할 제품(`products`), 함께 옮길 파일(`include`), 경로 줄이기(`rewrite_paths`)와 문구 바꾸기(`replace`), 게시물에 쓰는 기록 작성 주체 이름(`publisher`)과 상태 안내 문장(`status_note`).
- 대상 저장소 쓰기 자격은 저장소 비밀값 `PUBLISH_SSH_KEY`(쓰기 권한이 있는 계정이나 deploy key에 등록한 SSH 개인 키) 또는 `PUBLISH_TOKEN`(대상 저장소 Contents 읽기·쓰기만 허용한 fine-grained token)입니다. 둘 다 있으면 SSH 키를 씁니다.
- 게시 job이 실행될 곳은 저장소 변수 `PUBLISH_RUNS_ON`으로 정합니다. 값은 JSON이고, 없으면 GitHub 서버(`"ubuntu-latest"`)입니다.
- 대상 저장소가 접속 IP 허용 목록을 쓰면 허용된 망에 있는 상시 장비에 self-hosted runner(GitHub `actions/runner`, MIT)를 등록하고 그 label을 적습니다(예: `["self-hosted","docs-runner"]`). runner가 GitHub에 먼저 접속해 일을 받아 가므로 들어오는 방화벽을 열 필요가 없습니다. runner 장비에는 git·ssh가 있어야 합니다.
- 대상 조직이 SAML SSO를 쓰면 게시용 SSH 키를 그 조직에 승인해야 합니다(계정 Settings → SSH and GPG keys → Configure SSO → Authorize).
- 처음에는 수동 실행의 시험 실행으로 쓰기 권한과 게시물(artifact)을 확인한 뒤 정기 게시를 켭니다.
