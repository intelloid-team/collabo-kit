# AGENT_PROTOCOL v2 — AI ↔ Human 협업 규약

> 사람과 AI agent가 요청(task)·계획(plan)·결과(result) 파일로 함께 일하는 규약이다. 이 저장소의 모든 기록이 이 규약을 따른다.
> - 사람용 안내(처음 설정·일하는 방법·자동화)는 [README.md](README.md), agent 수칙은 [AGENTS.md](AGENTS.md), 이 프로젝트만의 규칙은 [PROJECT.md](PROJECT.md)에 있다.
> - 이 문서와 기록 안의 경로는 저장소 최상위 기준이다(예: `tasks/task-0001-<slug>.md`).
> - §12는 프로젝트마다 다른 규칙이 `PROJECT.md`의 어느 절에 있는지 정하고, §13은 Git 운영 규칙이다. 나머지는 프로젝트와 무관한 공통 규칙이다.
> - 계약·라이선스 같은 프로젝트 제약은 이 저장소가 아니라 작업 기본 폴더의 지침에 둔다(§12.1).

---

## 0. 한 줄 요약

- 사람의 요청과 AI의 계획·결과는 모두 **Markdown + YAML frontmatter** 파일이다. 기계용 sidecar(JSON/YAML)는 결과에만, 필요할 때만 붙인다.
- **Plan-First**: Agent는 plan을 먼저 발행하고, 사람의 명시적 승인을 받은 뒤에만 실행한다.
- **기록은 불변**: 발행한 파일은 고치지 않는다. 추가 요청은 `task-####-addendum-NN-…` 파일로 쌓는다. 지금 상태는 기록으로 계산한다(§10).
- 키·enum·파일명은 영문 고정, 본문은 **한국어**로 작성한다.

---

## 1. 핵심 원칙

1. **사람이 쓰기 쉬운 형식** — 요청·계획·결과는 Markdown + frontmatter다. 따옴표·escape·주석 부재의 비용이 큰 JSON을 사람 입력에 강제하지 않는다.
2. **발행은 commit + push** — 같은 발행에 속한 파일(result와 sidecar 등)은 한 commit으로 묶고 바로 push 한다. push가 상대에게 전달·알림되는 시점이다(§13.1).
3. **결과 sidecar는 선택** — 기본은 narrative `.md` 한 파일이며 핵심 메타는 frontmatter에 적는다. 기계 소비처가 실제로 있을 때만 sidecar를 추가 발행한다(§6.2).
4. **상태는 기록에서 계산한다** — 요청서의 `status`는 만들 때 `pending`으로 두고 고치지 않는다. 지금 상태는 plan의 승인 값과 result의 `status`로 조회 도구가 계산한다(§10).
5. **Plan-First with Human Approval Gate** — Agent는 task를 맡으면 *먼저 plan을 발행*하고, 사람의 명시적 승인 후에만 실행한다.
6. **원본 Task는 불변, 추가 요청은 Addendum 파일로** — 추가 요청·범위 보정·후속 작업은 `task-####-addendum-NN-*.md`로 누적한다. 직전 작업의 작은 후속은 §11을 따른다.
7. **불변(immutable) timestamped artifact** — 모든 plan/result는 새 timestamp 파일로 발행하며, 이전 파일을 수정하지 않는다.
   **유일한 예외**는 plan의 승인 3필드(`approval_status`, `approved_by`, `approved_at`)를 승인자가 한 번 기록하는 것이다(`pending` → `approved | revision_requested | rejected`). 본문·다른 키는 바꾸지 않으며, 별도 승인 파일을 만들지 않는다. plan이 바뀌면 새 파일(새 `plan_id`)이므로, `plan_id`를 지정한 승인은 곧 그 버전에 대한 승인이다. Git 검사(§13.4)가 이 예외만 허용한다.

---

## 2. 디렉터리 구조

```
collabo/                          # 이 저장소 — 작업 기본 폴더 안에 clone 한다(§12.1)
├─ AGENT_PROTOCOL_v2.md           # 이 규약
├─ AGENTS.md · CLAUDE.md          # agent 수칙 (CLAUDE.md는 AGENTS.md·PROJECT.md를 읽는다)
├─ PROJECT.md                     # 이 프로젝트만의 규칙 (§12)
├─ README.md                      # 사람용 안내: 처음 설정·일하는 방법·자동화
├─ tasks/                         # 요청서(task·addendum), 다음 번호 NEXT_ID(§13.2)
├─ agents/common/                 # plan / result (불변, timestamped)
├─ threads/                       # GitHub Issue 댓글 기록, task별 추가 전용(§13.5)
├─ framework/
│  ├─ config/project.json         # 프로젝트 설정: 사람·승인자·제품·Issue 범위·외부 게시
│  ├─ kit.json                    # 쓰는 kit 버전과 kit이 관리하는 파일 목록
│  ├─ templates/                  # task·plan·result·addendum 템플릿
│  └─ tools/                      # 검사·조회·도우미 도구
├─ .github/                       # 검사·Issue 동기화·댓글 기록·승인 명령·외부 게시 자동화
├─ .githooks/                     # push 전 검사(§13.4)
├─ references/                    # 외부에서 받은 원본 (한글 파일명 허용, §7)
└─ .collabo.local.json            # 개인 설정 — 저장소에 올리지 않는다
```

---

## 3. 형식 (표 1)

| 산출물 | 형식 | 비고 |
|---|---|---|
| 요청서(task·addendum) | Markdown + YAML frontmatter | 검사·조회 도구는 이 형식만 읽는다 |
| plan | Markdown + YAML frontmatter | 〃 |
| result narrative | Markdown + YAML frontmatter | 〃 |
| result sidecar (**선택**) | JSON 또는 YAML | narrative와 같은 이름, 발행 기준은 §6.2 |
| 설정 | JSON (`framework/config/project.json`) | 도구가 읽는다 |
| ID·enum·키 이름 | 영문 고정 | grep/diff/CI 친화 |

확장자가 곧 형식 선언이다. 요청서·plan을 `.yaml`·`.json`으로 쓰면 도구가 읽지 못해 조회 결과가 `unconfirmed`가 된다.

---

## 4. 언어 정책

| 영역 | 언어 |
|---|---|
| Narrative 본문 (지시·계획·요약·노트) | **한국어** |
| YAML/JSON 키 이름, enum 값 | **영문 고정** |
| 프레임워크 산출 파일·디렉터리명, task-ID | **영문+숫자 ASCII** |
| 외부에서 받은 참조/data 파일명 | **한글 허용** (§7) |
| 도메인 용어 (예: API, Latency, Calibration) | **영문 원어 우선**, 첫 등장 시 한국어 병기 |
| 코드 식별자 | **영문** |

- 파일 인코딩: **UTF-8 (BOM 없음)**.
- AI 응답 품질은 한국어/영문 차이가 사실상 없다. 도메인 정확성·팀 공용어 관점에서 본문은 한국어를 기본으로 한다.

---

## 5. Task 지시서 스펙

`tasks/task-####-<slug>.md` (Markdown + YAML frontmatter).

| 키 | 필수 | 설명 |
|---|---|---|
| `task_id` | ○ | `task-####` 형식, 파일명과 같게 |
| `title` | ○ | 한 줄 제목 (한국어 OK) |
| `type` | ○ | `analysis` · `design` · `implementation` · `review` · `bugfix` |
| `priority` | ○ | `P0` · `P1` · `P2` · `P3` |
| `status` | ○ | 만들 때 `pending`. 이후 고치지 않는다 — 현재 상태는 §10 |
| `assigned_to` | ○ | 수행 agent 이름 (예: `claude`) |
| `owner` | ○* | 업무 책임자 사람 ID — `framework/config/project.json`의 `people` 키. 아직 정하지 않았으면 `unassigned` |
| `approver` | ○* | plan 승인자 사람 ID. 기본은 그 작업을 결정하는 사람 자신이고, 다른 사람의 승인을 받으려면 그 사람을 적는다. 승인을 다른 사람에게 맡기는 위임도 이 값으로 기록한다(아래) |
| `products` | ○* | 대상 제품, 여러 개 가능 — 값은 `project.json`의 `products`(§12.2) |
| `created_by` | ○ | 작성자 이메일/식별자 |
| `created_at` | ○ | 시간대를 포함한 ISO8601 |
| `deadline` | | ISO8601 또는 `null` |
| `depends_on` | | 선행 task id 목록 |
| `tags` | | 분류 태그 |
| `references` | | 참조 파일 경로 (한글 파일명 허용) |

\* `project.json`의 `required_from` 이후 task부터 필수다.

- `assigned_to`는 수행 agent이고, 책임·승인은 사람(`owner`·`approver`)에게 둔다.
- **승인 위임**: 승인자가 다른 사람에게 plan 승인을 맡기는 것도 요청서의 `approver`를 그 사람으로 바꿔 기록한다. 댓글·채팅으로 정한 것만으로는 `/approve`·검사·다음 행동자 표시가 알지 못한다. addendum은 부모 값을 이어받으므로 그 addendum만 맡기려면 그 요청서에 `approver`를 적는다(부모 task의 값을 바꾸면 이어받는 addendum 모두에 적용된다). `project.json`의 `approvers`는 위임과 관계없이 모든 task를 승인할 수 있다. `approver` 행은 계획 발행 뒤에도 바꿀 수 있다(§13.4).
- 담당이 정해지지 않은 task(`owner: unassigned`)는 등록된 사람 누구나 맡을 수 있다(§13.5 `/claim` 또는 요청서 owner 행 변경). 이미 담당이 있으면 그 담당자나 승인자만 바꾼다(§13.4). plan은 owner가 정해진 뒤에 발행한다.
- 번호는 전체 일련번호 하나다. 제품별 번호대·연도 폴더·사람별 홀짝 번호는 쓰지 않는다. 할당 절차는 §13.2.
- 저장소 밖 문서는 열 수 있는 위치를 적는다. 이 프로젝트의 표기 방법은 §12.1.

본문 권장 섹션: **역할(Role) / 배경 / 책임(Responsibilities) / 참고 자료(Resources) / Plan-First 지시(Instructions) / 목표(Deliverables) / 완료 기준(Definition of Done)**.

> ⚠ Task 본문에는 반드시 "Plan-First 지시" 섹션을 포함해 Agent에게 plan 선행 발행과 승인 대기를 지시한다. 템플릿(`framework/templates/task.template.md`)은 이를 기본 포함한다.

---

## 6. Plan / Result 스펙

### 6.1 Plan 계획서

파일: `agents/common/task-####[-addendum-NN]-plan-<agent>-<YYYYMMDD>T<HHMMSS>Z.md`

| 구분 | 키 |
|---|---|
| 필수 | `plan_id`(`plan-<파일명의 timestamp>`), `task_id`(addendum이면 `task-####-addendum-NN` 전체 ID), `agent_name`(파일명과 같게), `created_at`, `approval_status`(발행 때 `pending`) |
| 승인 기록 | `approved_by`·`approved_at` — 발행 때 `null`, 승인할 때 §1-7의 예외로 한 번 기록 |
| 권장 | `estimated_duration_min`, `approach`(short slug), `risks`(list), `previous_plan`(재발행이면 직전 `plan_id`) |
| 선택 | `next_actor`(지금 행동할 사람 ID), `next_action`(해야 할 일 한 줄) |

`next_actor`·`next_action`을 비워 두면 상태별 기본값(승인 대기 → `approver`, 그 외 진행 → `owner`)을 쓴다. 같은 `blocked`라도 대상이 다르면 명시한다. plan에서 `next_actor`로 승인 검토를 맡기려면 `next_action`에 승인이라고 적는다. 그 사람은 그 task의 승인자(요청서 `approver` 또는 `approvers`)여야 하고, 아니면 위임부터 요청서 `approver`에 기록한다(§5, 검사는 §13.4).

본문 권장 섹션: **이해한 요구사항 / 접근 방안 / 단계별 계획 / 위험 및 가정 / 질의사항 / 예상 산출물**.

질의사항은 알림 대상이 되도록 한 줄에 하나씩 아래 형식으로 적는다. 답은 후속 문서나 `threads/`의 댓글 기록에 `A-NN`으로 남는다.

```md
- Q-01 @kim: 기존 데이터를 새 형식으로 옮겨야 하는가?
- A-01: 옮기지 않는다(기록 위치 …)       ← 후속 plan/result 또는 threads/ 기록
```

승인을 받지 못한 plan에 대해 Agent는 절대로 실작업·result 발행을 시작하지 않는다. 사용자가 `revision_requested`로 응답한 경우 Agent는 새 timestamp의 plan을 다시 발행한다.

단계가 여러 개인 일은 단계가 든 plan 하나로 승인받고, 단계를 마칠 때마다 result(`partial`)를 낸다. 관문(사전 점검·실행 등)마다 plan을 새로 내지 않는다. 범위가 바뀌면 새 plan(`previous_plan`)이나 addendum으로 한다.

### 6.2 Result 보고서

**필수**: narrative `task-####[-addendum-NN]-result-<agent>-<ts>.md` 1건.

| 구분 | 키 |
|---|---|
| 필수 | `result_id`(`result-<파일명의 timestamp>`), `task_id`(addendum이면 전체 ID), `plan_id`(승인된 plan), `agent_name`, `status`(`completed` · `partial` · `blocked` · `failed`), `started_at`, `completed_at` |
| 권장 | `previous_result`(후속 result면 직전 `result_id`), `artifacts`(간단 리스트), `warnings`(간단 리스트), `has_sidecar` |
| 선택 | `next_actor`, `next_action` — `partial`·`blocked`·`failed`일 때 누가 무엇을 해야 하는지(§6.1과 같은 의미) |
| 선택 | `actual_duration_min` — 실제로 일한 시간(분). 기다린 시간은 넣지 않는다. 분량 추정의 근거로 쓴다(v2.4) |
| 선택(근거) | `implementation_status`, `verification_status`, `device_verification_status`, `deployment_status`, `customer_acceptance_status` — 조회 도구가 구현·시험·실기·배포·고객 인수 근거로 따로 보여 준다(없으면 `unknown`) |

**본문**에는 한 일, 결정, 검증(수치·판정), 인수인계(§6.3)를 담는다. 앞선 plan·result에 이미 있는 배경은 다시 쓰지 않고 가리킨다.
저장소 밖 작업 폴더에는 외부 게시가 어려운 것, 너무 큰 것, 시험 로그 성격의 것, git에 둘 필요가 없는 것만 두고 result에서 가리킨다.
그 폴더는 사람이 정리하며 지우기도 하므로, 판정에 필요한 핵심 근거는 result 본문에 남긴다.

**Sidecar(`.json` 또는 `.yaml`)는 다음 중 하나라도 해당될 때만 발행한다**:

- 외부 자동화 소비처가 존재 (CI/대시보드/스크립트가 결과를 읽어 집계)
- 구조적 payload가 큼 — artifacts 10개 이상, 중첩 metrics, 다수 errors/warnings 등 frontmatter 표현 시 가독성이 떨어지는 경우
- 수치/시계열 데이터 등 사람 narrative와 별개로 정확 파싱이 필요한 경우
- 사용자/후속 agent가 명시적으로 요청한 경우

해당이 없으면 sidecar는 **생략**한다. 단일 진실 원천을 유지하여 중복·불일치·토큰 비용을 최소화한다.

Sidecar 발행 시 규약:
- 포맷은 `.json` 또는 `.yaml` 중 작성자가 선택 (외부 도구 연동이면 JSON 권장)
- narrative `.md`와 **동일 basename + 확장자만 다름**
- 동일 키의 의미·값은 narrative와 일치해야 한다. **불일치 시 narrative가 정본**. sidecar는 추가 상세만 확장한다.
- narrative와 **같은 commit**으로 발행한다.

### 6.3 작업 저장소 / 인수인계 정보 (코드·Git 작업 시 필수)

코드 또는 Git으로 관리되는 산출물을 생성·수정한 result narrative에는 후속 Agent가 같은 상태에서
즉시 작업을 이어갈 수 있도록 **`작업 저장소 / 인수인계` 섹션을 필수로 포함**한다.
문서 분석처럼 Git 저장소와 무관한 작업은 생략할 수 있다.

```md
## 작업 저장소 / 인수인계

- repository: `<clone 가능한 remote URL>`
- branch: `<작업 branch>`
- head_commit: `<result 발행 시점 commit SHA>`
- working_directory: `<저장소 root 기준 상대경로>`
- upstream: `<remote/branch 또는 없음>`
- upstream_status: `<synced | ahead N | behind N | diverged | no-upstream>`
- working_tree_status: `<clean | dirty>`
- verified_at: `<ISO8601, timezone 포함>`
```

작성 규칙:

- `repository`는 후속 작업자가 clone/fetch에 사용할 수 있는 remote를 기록한다.
- SSH host alias를 사용하는 remote라면 alias가 로컬 설정일 수 있음을 바로 아래에 주석으로 알린다.
- `working_directory`는 개인 PC의 절대경로가 아니라 **repository root 기준 상대경로**로 작성한다.
- `head_commit`과 upstream 상태는 result 발행 직전에 실제 Git 상태를 확인하여 기록한다.
- working tree가 dirty이면 미커밋 파일과 후속 작업 시 보존해야 할 변경 범위를 함께 적는다.
- access token, credential, private key 등 비밀정보는 절대 기록하지 않는다.
- 실행 명령, 핵심 진입점, 남은 작업은 기존 `산출물 상세` 및 `남은 이슈 / 후속 권고` 섹션과 연결한다.

### 6.4 경로 표기

기록은 여러 사람이 각자의 PC에서 읽는다. 경로는 PC와 무관하게 적는다.

- 이 저장소 안: 저장소 최상위 기준(`tasks/…`, `agents/common/…`)
- 작업 기본 폴더 안(저장소 밖 업무 파일): `<작업 기본 폴더 이름>/…`. 업무 원본 저장소(SVN 등)의 표기는 `PROJECT.md`를 따른다.
- 제품 코드: `<저장소 이름>/<저장소 기준 경로>`. 저장소 이름은 `project.json`의 `code_repos` 이름이다. 필요하면 commit을 붙인다(`<저장소 이름>@<commit>`).
- 장비·서버 안 경로(`/opt/…`, `/etc/…`)는 그대로 쓴다.
- PC 절대 경로(드라이브 문자 경로, `/mnt/<드라이브>/`, 사용자 홈 `/Users/<이름>/`)는 쓰지 않는다. 새로 쓰거나 고친 줄에 있으면 검사가 경고한다(§13.4). 각자 PC의 저장소 위치는 개인 설정(`.collabo.local.json`의 `paths`)에 둔다.
- 지난 기록의 절대 경로는 고치지 않는다. 읽는 법이 필요하면 `PROJECT.md`의 과거 기록 절(§12.4)에 적는다.

---

## 7. 참조파일·data 파일 정책 (한글 파일명)

외부에서 받은 원본은 `references/`(또는 task가 지정한 경로)에 그대로 보존한다. Agent는 처리 전 파일명을 점검하여 다음 정책을 적용한다.

| 케이스 | 조치 |
|---|---|
| 한글만 포함, ASCII 안전 (공백·괄호 OK) | 그대로 사용 |
| 공백·`()`·`[]`·한글+특수문자 혼재 | 처리는 가능하나 **권장 rename 안내** (사람 확인) |
| 깨진 인코딩(CP949↔UTF-8 mismatch), 제어문자, 250자 초과 | **자동 rename 제안** — `references/_renamed-suggestion.md`에 원본↔제안명 매핑 기록 후 사람 승인 대기 |
| Git/CI 도구 실패 유발 (`:`, `*`, `?`, `"`, `<`, `>`, `|`) | **rename 필수** — 사람 승인 전까지 처리 보류 |

Agent는 절대로 원본 파일을 자동 삭제·이동·덮어쓰기 하지 않는다. result에서 참조 시에는 원본 경로 그대로 인용한다.

---

## 8. Addendum (추가 요청) 스펙

원본 `task-####-…`는 불변. 진행 중 추가 요청·범위 보정·후속 작업은 별도 파일로 누적한다. 직전 작업의 작은 후속은 addendum을 만들지 않는다(§11).

### 8.1 파일명 컨벤션

```
tasks/task-####-addendum-NN-<slug>.md                                       # 사람→AI 추가 요청
agents/common/task-####-addendum-NN-plan-<agent>-<ts>.md                    # 해당 addendum의 plan
agents/common/task-####-addendum-NN-result-<agent>-<ts>.{md,json|yaml}      # 해당 addendum의 result
```
`NN`은 2자리 순번 (`01`, `02`, …).

### 8.2 Addendum 종류 (`kind`)

- `clarification` — 원본 의도 보정/추가 설명
- `scope_extension` — 범위 추가 요청
- `correction` — 결과의 일부 수정 요청
- `progress_check` — 진행 상황 점검 (산출물 없이 상태 응답만)
- `blocker_resolution` — blocked 상태 해소 정보 제공

### 8.3 Addendum frontmatter

```yaml
addendum_id: task-####-addendum-NN       # 필수, 파일명과 같게
parent_task: task-####                   # 필수
title: <한 줄 제목>                      # 권장 — Issue 제목에 쓴다
parent_result: result-<ts>               # 참조하는 직전 result, 없으면 null
kind: scope_extension                    # 필수, §8.2
created_by: kim@example.com              # 필수
created_at: 2026-05-29T10:00:00+09:00    # 필수
priority: P2                             # 필수
# owner / approver / products — 선택, 생략하면 부모 task 값을 이어받는다
```

### 8.4 Plan/Result 분리 (combined 폐지)

addendum도 plan → 승인 → result를 따른다.
v2.2까지 있던 combined 단일 파일(`combined: true`, `approval_status: auto`)은 v2.3에서 없앴다. 조회·검사 도구가 그 승인 값을 다루지 않는다.
계획 승인을 따로 받을 만큼이 아닌 작은 후속은 §11을 따른다. 예전에 `combined: true`로 만든 요청서가 남아 있으면 §11의 마감 행으로 닫는다.

---

## 9. Lifecycle — Plan-First with Human Approval Gate

```
[Human]  tasks/task-####-<slug>.md 작성·push            (status: pending — 이후 고치지 않음)
   │
   ▼
[Agent]  task 픽업 → 필요 시 질의 → plan 발행           (approval_status: pending)
   │
   ▼
[Human]  plan 검토 — 승인 3필드 기록(채팅 승인을 받은 agent, Issue 명령, 직접 수정)
         ├─ 승인       → approved
         ├─ 수정요청   → revision_requested  → Agent가 새 timestamp의 plan 재발행(previous_plan)
         └─ 반려       → rejected             → 종료 또는 새 요청
   │
   ▼ (승인 시에만)
[Agent]  실행 → result 발행
         task-####-result-<agent>-<ts>.md           (필수, status: completed | partial | blocked | failed)
         task-####-result-<agent>-<ts>.json | .yaml (선택, §6.2 기준 충족 시)
   │
   ▼ (필요 시)
[Human]  추가 요청 → tasks/task-####-addendum-NN-<slug>.md → 같은 Plan-First Gate 반복
         (직전 작업의 작은 후속이면 §11)
```

각 단계에서 조회 도구가 보여 주는 상태는 §10의 표와 같다.
불변 원칙: 어떤 단계도 이전 파일을 수정하지 않는다(유일한 예외: §1-7의 승인 3필드). 모든 변경은 새 timestamp 파일로.
Chain 추적: 후속 result는 `previous_result` 필드로 직전 산출물을 가리킨다.
발행: 각 단계의 파일은 commit 후 **즉시 push** 한다(§1-2, §13.1).

---

## 10. 상태 조회와 상태값

지금 상태는 요청서에 적지 않고 기록에서 계산한다. 조회 도구는 읽기 전용이며 Node 22 이상만 있으면 된다.

```sh
node framework/tools/collabo.mjs status                     # 전체 표
node framework/tools/collabo.mjs status --task task-0001    # 한 task와 addendum, 근거·경고
node framework/tools/collabo.mjs status --order priority    # 우선순위 순
node framework/tools/collabo.mjs status --format markdown   # 근거 링크 포함 (json도 가능)
```

| 상태값 (`CurrentStatus`) | 뜻 | Issue 라벨 |
|---|---|---|
| `pending` | 요청만 있고 plan이 없다 | 상태:착수 전 |
| `awaiting_plan_approval` | 최신 plan이 승인 대기 | 상태:승인 대기 |
| `revision_requested` | 최신 plan에 수정 요청 — 새 plan 필요 | 상태:수정 요청 |
| `plan_rejected` | 최신 plan 반려 | 상태:반려 |
| `execution_unconfirmed` | 승인됐지만 result가 아직 없다(실행 여부는 기록으로 확인되지 않음) | 상태:진행 중 |
| `partial` · `blocked` · `failed` · `completed` | 최신 result의 `status` | 상태:부분 완료 · 막힘 · 실패 · 완료 |
| `unconfirmed` | 기록끼리 맞지 않아 확인이 필요하다(요청서 중복, 승인 근거 누락, 체인 끊김, 요청서 `status`만 바꾼 경우 등) — 실패라는 뜻이 아니다 | 상태:확인 필요 |

- 최신 plan·result는 `previous_plan`·`previous_result` 체인의 끝을 우선하고, 그다음 시각으로 정한다.
- 부모 task가 `completed`여도 addendum은 따로 계산한다. 끝나지 않은 addendum은 부모의 `OpenAddenda`에 표시된다.
- 자체 result 없는 addendum은 같은 부모의 result 끝 `Collabo-Closes:` 행으로 마감할 수 있다(§11). 그 addendum은 `completed`로 보고 그 result를 근거로 연결한다.
- `completed`는 그 task가 보고한 범위의 완료다. 실제 설치·실기·고객 인수는 result의 근거 키(§6.2)와 본문에서 따로 확인한다.
- Issue·현황판·외부 게시 요약은 모두 이 조회 결과로 만든다.

---

## 11. 작은 후속 처리

직전 작업의 검증 중에 나온 작은 후속(같은 범위, 한두 파일 수정)은 새 addendum으로 남기지 않는다. 작은 수정마다 task가 늘면 기록이 번잡해지기 때문이다.

1. 사람에게 "직전 result에 한 줄 추가"와 "별도 addendum" 중 무엇으로 할지 묻는다. 기본 제안은 한 줄 추가다. 새 기능이나 동작 범위가 넓어지면 addendum으로 한다.
2. 작업을 마치면 직전 result 끝에 빈 줄 하나와 `**후속(YYYY-MM-DD)**: <한 일과 근거(commit·시험)>` 한 줄을 붙인다.
3. 이 commit은 발행된 result를 고치므로 commit 메시지에 `Collabo-Override: <사유>` 행을 넣는다(§13.4).
4. 승인을 받으려고 이미 만든 요청서·plan이 있으면 같은 commit에서 지운다. 제품 저장소의 commit 메시지는 지운 addendum 대신 원 작업을 가리킨다.

이미 있는 addendum 요청서를 자체 result 없이 마감할 때(예: 요청서에 결과까지 적은 경우)는 같은 부모의 최신 result 끝에 다음 한 줄을 붙인다. 3번과 같이 `Collabo-Override`가 필요하다.

```md
Collabo-Closes: task-####-addendum-NN[, task-####-addendum-NN …] — <마감 사유와 근거>
```

- 행 머리에 `Collabo-Closes:`를 쓰고 바로 뒤에 addendum ID를 쉼표로 나열한다. 그 뒤 설명 문장은 도구가 해석하지 않는다.
- 같은 부모의 addendum만 닫을 수 있다. 자체 result가 있는 addendum이나 기록 확인이 필요한(`unconfirmed`) addendum에는 적용되지 않고 경고로 표시된다.
- 코드 블록 안의 행은 읽지 않는다.

---

## 12. 프로젝트 고유 규칙

프로젝트마다 다른 규칙은 [PROJECT.md](PROJECT.md)에 둔다. 아래 절 번호는 `PROJECT.md`의 같은 제목 절을 가리킨다. 기록에서 §12.x를 인용하면 그 절을 뜻한다.

### 12.1 작업 기본 폴더와 업무 원본

`PROJECT.md` "작업 폴더와 업무 원본" 절. 이 저장소를 clone 할 작업 기본 폴더, 저장소 밖 업무 원본의 위치와 표기법(예: `SVN: <경로> (r<리비전>)`), 제품 코드 저장소를 적는다. 프로젝트 지침과 계약 제약은 작업 기본 폴더의 지침 파일(CLAUDE.md·AGENTS.md)에 두고 이 저장소에는 두지 않는다.

### 12.2 제품 구분

`PROJECT.md` "제품 구분" 절. `project.json`의 `products` 값마다 뜻을 적는다. `owner`·`approver`·`products`가 필수인 시작 번호는 `project.json`의 `required_from`이다.

### 12.3 외부 게시

`PROJECT.md` "외부 게시" 절. 기록이나 현황 요약을 고객 저장소 같은 외부에 게시하는 경우, 그 범위·방법·주의를 적는다. 게시하는 프로젝트라면 기록은 외부 독자가 읽는다는 전제로 쓴다.

### 12.4 과거 기록

`PROJECT.md` "과거 기록" 절. 이 규약 이전에 만든 기록에 적용하는 예외(이름·키 차이 경고, 담당 판단, 제품 분류 규칙 `project.json`의 `legacy`)를 적는다.

---

## 13. Git 저장소 운영

### 13.1 위치와 원칙

- 저장소: 조직의 GitHub 저장소(보통 private, 주소는 `README.md`). 저장소 최상위가 `collabo/`이며 각자 작업 기본 폴더 안에 clone 한다(§12.1).
- 원본은 파일이다. GitHub Issue·현황판은 파일에서 만든 사본이라 지워도 다시 만들 수 있다. 사람이 단 댓글은 §13.5에 따라 파일로 남긴다.
- 발행 = commit + **즉시 push**. 로컬에 쌓아 두지 않는다. 협업 기록은 기본 branch `main`에 직접 push 한다(코드 PR은 각 제품 저장소에서 한다). push가 거부되면 `git pull --rebase` 후 다시 push 한다.
- 외부 게시 범위와 방법은 §12.3을 따른다.
- 계획 승인은 업무 범위에 대한 승인이고, 제품 저장소의 PR 검토는 실제 변경에 대한 검토다. 둘을 대신하지 않는다.

### 13.2 task 번호 할당

1. `git pull`
2. `tasks/NEXT_ID` 첫 줄의 번호로 요청서를 만든다(`task_id`와 파일명).
3. `NEXT_ID` 첫 줄을 1 올리고, 둘째 줄을 `last: <방금 만든 파일 이름>`으로 바꾼다.
4. 2·3을 **같은 commit**으로 만들어 즉시 push 한다.

- 두 사람(또는 agent)이 같은 번호를 잡으면 둘째 줄이 서로 달라 pull 때 충돌한다. 뒤에 push 하는 쪽이 새 번호로 파일명·`task_id`를 바꿔 다시 push 한다. 인원·agent 수와 관계없이 동작한다.
- 충돌을 놓쳐도 검사(§13.4)가 번호 중복과 "commit 전 `NEXT_ID`보다 작은 새 번호"를 오류로 잡는다.
- addendum 번호(`NN`)는 부모 task 안의 순번이며, 중복은 같은 검사가 잡는다.
- 비어 있는 번호는 다시 쓰지 않는다.

### 13.3 연도·제품 구분

- 연도 폴더를 만들지 않는다. 연도를 걸치는 task가 있고 ID는 바뀌면 안 된다. 연도별 보기는 현황판과 `created_at`으로 한다.
- 제품은 `products`로 표시한다(여러 개 가능, 값은 §12.2). 번호대로 구분하지 않는다.
- `agents/common`이 1,000개(GitHub 웹 목록 표시 한도)에 가까워지면 task별 하위 폴더 구성을 별도 task로 검토한다.

### 13.4 검사 (push·PR마다, 필수)

- 새 파일의 이름 규칙과 필수 키(§5·§6.1·§6.2·§8.3). `required_from` 이후 task는 `owner`·`approver`·`products`가 필수다(`owner`는 `unassigned` 가능).
- 요청서의 `owner` 행(맡기·넘기기)과 `approver` 행(승인 위임, §5)은 계획 발행 뒤에도 바꿀 수 있다. 그 밖의 내용을 계획 발행 뒤에 바꾸면 경고한다.
- 맡기는 owner가 `unassigned`일 때만이다. 이미 담당이 있는 task의 owner는 그 담당자(넘기기·내려놓기)나 승인자(재지정)만 바꾸고, 다른 사람이 바꾸면 오류다(commit 작성자 기준, merge에서 충돌을 풀며 한쪽의 담당을 버린 것도 같다). 담당자와 정한 인수는 `Collabo-Override`로 남긴다.
- 담당이 미정인 task에는 plan을 발행할 수 없다.
- 협업 기록을 바꾼 commit의 작성자 이메일이 `people`에 없으면 경고한다(§13.6).
- task 번호 중복, `NEXT_ID`가 가장 큰 번호보다 큰지.
- 발행된 plan/result 수정 금지. 예외는 plan 승인 3필드를 `pending`에서 한 번 바꾸는 것뿐이다.
- task·plan·result·threads의 삭제·이름 변경 금지, threads는 뒤에 추가만 허용.
- 예외: 새 프로젝트의 첫 설정(`collabo init`) commit은 template에 딸려 온 kit 자신의 기록을 지우고 `NEXT_ID`를 0001로 되돌린다. `kit.json`의 kit 저장소 표시(`source: true`)가 빠지는 commit이 그것이며, `Collabo-Override` 없이 통과한다. `tasks/`·`agents/common/`·`threads/`의 빈 폴더 표시 파일 `.gitkeep`은 기록으로 보지 않는다.
- 새 plan은 `approval_status: pending`으로 발행한다(스스로 승인 금지). result는 승인된 plan에만 연결한다.
- 승인 3필드의 `approved_by`는 그 task의 `approver` 또는 `project.json`의 `approvers`에 있는 사람 ID다.
- 새 plan의 `next_actor`가 승인 검토를 맡았는데(`next_action`에 승인 또는 approve가 있다) 그 사람이 그 task의 승인자(요청서 `approver` 또는 `approvers`)가 아니면 경고한다. 승인을 맡기려면 요청서 `approver`를 바꿔 기록한다(§5). 같은 commit에서 위임을 기록하면 경고하지 않는다. 경고만 하며 push를 막지 않는다.
- 과거 기록의 이름·키 차이는 경고로만 표시한다(§12.4).
- 새로 쓰거나 고친 기록의 새 줄에 PC 절대 경로가 있으면 경고한다(§6.4).
- 사용자가 요청한 중복 정리나 작은 후속 처리(§11)처럼 기록을 지우거나 고쳐야 하면 commit 메시지에 `Collabo-Override: <사유>` 행을 넣는다. 그 commit의 수정·삭제 금지 오류가 경고로 바뀌고 사유가 이력에 남는다.
- 검사는 push 뒤 GitHub에서 실행된다. GitHub Free 조직의 private 저장소는 branch 보호를 쓸 수 없어 잘못된 push를 막지 못하므로, 각자 clone 후 `git config core.hooksPath .githooks`로 push 전 검사를 켠다.

### 13.5 GitHub Issue·댓글·명령

- 진행 중인 task마다 Issue 1개가 자동으로 만들어지고 갱신된다. 상태·우선순위·제품 라벨, 다음 행동자 지정·멘션이 붙는다. 상태 변경 외에 새 plan 발행, 새 질문(`Q-NN @사람:`), 다음 행동자 변경 때도 알린다.
- Issue를 만드는 범위는 `project.json`의 `issues.since` 이후 task와 `issues.include`에 적은 과거 task다(`issues.exclude`로 뺄 수 있다).
- 담당이 미정인 task에는 `담당:미정` 라벨이 붙는다. 맡을 일은 Issue 목록에서 `label:담당:미정`으로 찾고, 맡으려면 댓글 첫 줄에 `/claim`을 적는다(`people`에 등록된 사람 누구나). 요청서의 owner가 그 사람으로 바뀌어 commit 된다. 이미 담당이 있으면 처리하지 않는다. `/claim`은 owner만 적으므로, 맡은 사람이 승인도 하려면 plan 발행 전에 요청서 approver 행을 본인으로 적는다.
- 과거 기록의 담당 판단은 §12.4를 따른다.
- `people`에 GitHub 계정이 등록된 사람이 Issue에 단 댓글은 자동으로 `threads/<task_id>.md` 끝에 원문 그대로 추가·commit 된다(작성자·시각·원문 링크). 실패하면 Issue에 `미반영` 라벨이 붙고 다음 실행에서 다시 시도한다. agent는 GitHub 없이 이 파일로 대화를 읽는다.
- 지난 확인 뒤 기록된 댓글 가운데 나에게 온 것은 대화를 시작할 때 `brief`의 새 댓글 칸에, 대화 중에는 `inbox`에 나온다. 나를 부른 댓글(`@`GitHub 계정·`@`사람 ID), 내가 담당·승인하거나 다음 행동자인 task의 댓글, 첫 줄이 `project.json`의 `inbox.broadcast_prefixes` 머리표로 시작하는 댓글이다. 내가 쓴 댓글은 빠진다. 확인 기준은 마지막으로 확인한 commit이라, 확인하는 순간 앞뒤로 기록된 댓글도 다음 확인에 나온다. 언제 다시 볼지와 머리표의 뜻은 프로젝트가 `PROJECT.md`에 정한다.
- `people`에 없는 계정의 댓글은 기록하지 않고 명령으로도 처리하지 않으며 답글도 달지 않는다. Actions 실행 로그에만 남는다. 공개 저장소에서 아무나 댓글로 commit을 만들지 못하게 하기 위해서다. 함께 일하는 사람의 댓글이 기록되지 않으면 그 사람의 GitHub 계정을 `people`에 적는다. 자동 관리 라벨(`collabo`)이 없는 Issue의 댓글도 처리하지 않는다.
- 승인 명령은 승인자로 등록된 계정만 쓸 수 있다. 댓글 첫 줄에 적는다.
  - `/approve plan-YYYYMMDDTHHMMSSZ` — 승인
  - `/revise plan-YYYYMMDDTHHMMSSZ <사유>` — 수정 요청
  - `/reject plan-YYYYMMDDTHHMMSSZ <사유>` — 반려
- 지정한 plan이 지금 승인 대기 중인 최신 plan이 아니면 처리하지 않고 다시 확인을 요청한다. 처리 결과는 plan 승인 3필드의 commit과 Issue 답글로 남고, 사유는 댓글 기록(`threads/`)에 남는다. 로컬에서 3필드를 고쳐 push 해도 같은 효력이다.
- 승인을 다른 사람에게 맡기는 위임은 댓글 명령으로 되지 않는다. 승인자가 요청서 `approver`를 그 사람으로 바꿔 commit 한다(§5). 승인자가 아닌 계정의 명령은 처리하지 않고, 답글로 이 방법을 안내한다.
- Issue는 `completed`이고 열린 addendum이 없을 때 자동으로 닫힌다. `failed`는 재작업 여부를 사람이 정해야 하므로 자동으로 닫지 않는다.

### 13.6 수행자 기록

- 누가 한 일인지는 commit 작성자로 남긴다. 각자 자기 git 이름·이메일로 commit 하고, 그 이메일을 `framework/config/project.json`의 `people.<ID>.emails`에 등록한다(GitHub noreply 이메일은 계정 이름으로 자동 인식).
- agent가 commit 해도 그 agent를 실행한 사람의 git 신원으로 남긴다. 공용 신원으로 commit 하지 않는다.
- 최신 plan·result를 commit 한 사람이 그 task를 수행 중인 사람이다. Issue 본문의 `최근 기록` 칸에 표시된다.
- 여럿이 함께 하는 일은 addendum으로 나눠 각자 맡고, 다른 사람의 결과를 기다려야 하는 일은 `depends_on`으로 적는다.
- 동시에 도는 agent 세션도 같다. 한 task(또는 addendum)에는 result 사슬이 하나만 이어지게 한다. 사슬이 갈라지면 조회 도구는 그중 최신 끝 하나만 상태로 보여 준다(§10).
- 다른 체계(SVN 등)에서 옮겨 온 기록은 이관 전용 신원으로 commit 해서 실제 작성자로 보이지 않게 한다. 그 신원의 이메일은 `project.json`의 `ignored_authors`에 적어 작성자 검사와 수행자 표시에서 뺀다.

### 13.7 원복

- GitHub 연동을 끄려면 `.github/workflows`의 자동화를 비활성화하면 된다. 파일과 이력은 그대로 남는다.
- 다른 곳으로 옮기기 전에 `미반영` 라벨 0건, push 하지 않은 로컬 commit·branch가 없는지 확인한다.

---

## 변경 이력

| 버전 | 날짜 | 변경 |
|---|---|---|
| v2.8 | 2026-12-16 | 새로 기록된 Issue 댓글 가운데 나에게 온 것(나를 부름·내 task·`inbox.broadcast_prefixes` 머리표)을 `brief`의 새 댓글 칸과 `inbox`로 본다. 확인 기준은 마지막으로 확인한 commit(§13.5). 기록 형식은 그대로다. kit v1.4.0 |
| v2.7 | 2026-12-14 | 승인 위임을 기록과 자동화에 반영. 승인 위임은 요청서 `approver`를 바꿔 기록하고 댓글·채팅만으로는 자동화가 모른다(§5). 승인 검토를 맡은 plan의 `next_actor`가 승인자가 아니면 경고(§6.1·§13.4), `approver` 행 수정은 계획 발행 뒤 요청서 수정 경고에서 제외(§13.4), 승인자가 아닌 계정의 `/approve`에는 위임 방법을 답글로 안내(§13.5). kit v1.3.0 |
| v2.6 | 2026-12-07 | 공개 저장소 대비. Issue 댓글 기록·명령 처리는 `people`에 등록된 계정이 `collabo` 라벨이 있는 Issue에 단 댓글만 한다(§13.5). kit v1.2.0 |
| v2.5 | 2026-11-18 | 첫 적용 프로젝트 시범 운영에서 나온 기록 쓰기 규칙. 단계가 든 plan 하나(§6.1), result 본문 기준과 저장소 밖 작업 폴더에 둘 것(§6.2), 경로 표기(§6.4)와 PC 절대 경로 경고(§13.4), 동시에 도는 세션도 addendum으로 나눔(§13.6). 기록 형식은 그대로다. |
| v2.4 | 2026-10-30 | 공통 kit으로 일반화. 프로젝트 고유 규칙은 `PROJECT.md`로 옮기고 §12는 그 절을 가리킨다. 설정 파일은 `framework/config/project.json`(사람·승인자·제품·Issue 범위·외부 게시). result 선택 키 `actual_duration_min`. 도구는 `framework/tools/`의 Node 진입점(`collabo.mjs`, Node 22 이상). 이관 신원은 설정 `ignored_authors`로. 조직·프로젝트 이름과 예시를 일반화. |
| v2.3 | 2026-10-29 | 실제 운영에 맞게 정리. 요청서 `status`는 만들 때 값만 두고 상태는 조회 도구가 계산(§1-4·§9·§10). 필수 키를 검사 도구와 일치(§5·§6·§8.3). 발행 = commit + push. combined 폐지, 작은 후속 처리와 `Collabo-Closes` 마감 행(§8.4·§11). 저장소 고유 규칙을 §12로 모음, 계약 제약은 작업 기본 폴더의 지침으로. 승인자 기본값은 작업을 결정하는 사람 자신. |
| v2.2 | 2026-10-23 | 파일 기반 협업 기록을 Git 저장소로 옮김. task에 `owner`·`approver`·`products`, plan/result에 `next_actor`·`next_action`, 질의 `Q-NN @사람:` 표기 추가. `tasks/NEXT_ID` 번호 할당, 승인 3필드 예외 명문화, `threads/` 댓글 기록, Issue 승인 명령, push·PR 검사(§13). 담당 미정(`owner: unassigned`)과 `/claim`, commit 작성자로 수행자 기록(§13.6). |
| v2.1 | 2026-07-13 | 코드·Git 작업 result에 저장소 remote, branch, HEAD, 작업 위치, upstream/working tree 상태를 기록하는 인수인계 섹션을 추가. |
| v2.0 | 2026-05-28 | XML-first → Markdown/YAML/JSON Hybrid로 전면 개편. Plan-First Approval Gate, Addendum, sidecar Optional, 한국어 본문 정책 도입. |
