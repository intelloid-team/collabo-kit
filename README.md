# collabo-kit — 사람과 AI agent의 파일 기반 협업 체계

인텔로이드가 프로젝트마다 쓰는 협업 기록 체계(collabo)의 공통 kit입니다.
요청(task)·계획(plan)·결과(result)를 Markdown 파일로 남기고, 사람은 결정·승인을 맡고 AI agent가 작업을 이끌고 수행합니다.

[English](README.en.md)

- 상태: v1.4.1(2026-12-16). MIT 라이선스([LICENSE](LICENSE))로 공개합니다. 변경 이력은 [CHANGELOG.md](CHANGELOG.md)에 있습니다.
- 설계: [docs/설계_v1.md](docs/설계_v1.md) · 도우미 답 예시: [docs/도우미_시나리오.md](docs/도우미_시나리오.md)
- 출발점: 첫 적용 프로젝트에서 운영한 규약 v2.3과 도구입니다. 규약·안내·도구의 메시지는 한국어입니다.


## 무엇이 들어 있나

| 파일 | 내용 |
|---|---|
| [AGENT_PROTOCOL_v2.md](AGENT_PROTOCOL_v2.md) | 공통 규약(v2.8) |
| [AGENTS.md](AGENTS.md) · [CLAUDE.md](CLAUDE.md) | agent 수칙과 도우미 수칙(대화 시작·대화 방식·맡기) — 어떤 agent든 같은 수칙을 읽는다 |
| [PROJECT.md](PROJECT.md) | 프로젝트 고유 규칙 — 이 저장소에서는 kit 저장소 자신의 것 |
| `framework/config/project.json` | 프로젝트 설정 — 사람·승인자·제품·Issue 범위·외부 게시 |
| `framework/kit.json` | kit 버전과 kit이 관리하는 파일 |
| `framework/templates/` | task·addendum·plan·result 템플릿, 새 프로젝트용 안내·규칙 틀(`README.project.md`·`PROJECT.project.md`) |
| `examples/` | 가상의 예제 프로젝트(`sample/`: 설정과 기록 몇 건)와 첫 설정 답 파일의 예(`init-answers.json`) |
| [CHANGELOG.md](CHANGELOG.md) | kit 변경 이력 — kit 저장소에만 둔다(새 프로젝트의 첫 설정이 지운다) |
| [LICENSE](LICENSE) · `framework/LICENSE` | MIT 라이선스. `framework/LICENSE`는 새 프로젝트에 함께 가는 kit 파일의 고지다 |
| `framework/tools/`, `.github/workflows/` | 도구와 자동화(Node 22 이상) — `node framework/tools/collabo.mjs help`. 조회·검사·Issue 동기화·댓글 기록·외부 게시, 도우미 조회(`brief`·`next`·`inbox`·`estimate`·`followups`·`who`), 대화 방식(`mode`), 환경 점검(`doctor`)·첫 설정(`init`)·kit 갱신(`update`)이 동작한다. 시험: `node --test "framework/tools/test/*.test.mjs"`. 이 저장소에서는 push·PR마다 검사와 시험만 돌고 Issue 동기화·게시는 꺼져 있다 |

공통 파일과 프로젝트 파일, 개인 파일의 경계는 설계 §3에 있습니다.

## 새 프로젝트 시작

1. 이 저장소에서 "Use this template"으로 새 저장소를 만듭니다. 기록에는 사람과 업무 내용이 들어가므로 보통 private으로 만듭니다(public으로 쓰려면 아래 "공개 저장소에서 쓸 때"). fork는 쓰지 않습니다. 공개 저장소의 fork는 private으로 둘 수 없기 때문입니다.
2. 작업 기본 폴더 안에 `collabo`로 clone 하고, agent에게 "프로젝트 설정"을 요청합니다. agent가 프로젝트 이름·제품·사람·업무 원본 위치 등을 묻고, 답을 저장소 밖 임시 답 파일([examples/init-answers.json](examples/init-answers.json) 모양)로 모읍니다.
3. agent가 `node framework/tools/collabo.mjs init --answers <답 파일>`을 실행합니다(설계 §7).
   - 답으로 `framework/config/project.json`·`PROJECT.md`·`README.md`를 만들고, kit 저장소에만 필요한 것(`docs/`·`examples/`·`CHANGELOG.md`·`LICENSE`·`README.en.md`, 관리 목록 밖의 도구)을 지우고, 번호를 0001부터 시작하게 합니다.
   - kit 저장소 표시(`framework/kit.json`의 `source: true`)가 있고 작업 트리가 깨끗할 때만 바꿉니다. 이미 설정된 프로젝트와 이 kit 저장소 자신에서는 거절합니다. commit은 하지 않습니다.
4. push 전 검사를 켜고(`git config core.hooksPath .githooks`) `doctor`로 점검한 뒤, 변경을 한 commit으로 올립니다. 검사가 이 commit을 첫 설정으로 알아봅니다.
5. agent가 제안하는 몇 줄을 작업 기본 폴더의 지침 파일(CLAUDE.md 또는 AGENTS.md)에 넣습니다(대화를 시작하면 무엇을 묻든 먼저 `collabo/AGENTS.md`를 읽고 따른다는 안내).
6. 새 인원은 그 프로젝트 README의 "처음 한 번"과 "agent와 일하기"를 따라 시작합니다(틀: [framework/templates/README.project.md](framework/templates/README.project.md)).
7. Issue 동기화와 댓글 기록을 쓰려면 저장소 Settings → Secrets and variables → Actions의 **Variables** 탭에 `SYNC_ENABLED`=`true`를 넣습니다. Secrets 탭에 넣으면 workflow가 읽지 못해 오류 없이 꺼진 것처럼 동작합니다.

## kit 갱신

- kit은 버전 태그(`vX.Y.Z`)로 냅니다. 규칙과 항목은 [CHANGELOG.md](CHANGELOG.md)에 있습니다(major: 기록 형식·규약이 바뀜, minor: 기능 추가, patch: 수정).
- 공개 저장소의 태그는 v1.2.0부터 있습니다. 그 전 판(v1.0.0~v1.1.1)은 공개 전에 낸 판입니다.
- 프로젝트에서는 agent에게 "kit 업데이트해 줘"라고 하거나 `node framework/tools/collabo.mjs update --to vX.Y.Z`로 먼저 미리 봅니다.
  - 기본으로 공개 저장소(`framework/kit.json`의 `kit`)에서 받으므로 로그인이 필요 없습니다. 다른 곳(비공개 사본 등)에서 받으려면 `--from <주소>`를 주거나 개인 설정 `.collabo.local.json`의 `kit_source`에 적습니다. GitHub 계정이 여럿인 PC에서 비공개 사본을 받으려면 계정이 든 주소(`https://<계정>@github.com/<조직>/<저장소>.git`)를 씁니다.
  - 공통 파일마다 설치 때의 해시와 비교합니다. 프로젝트에서 고친 파일은 바꾸지 않고 차이를 보여 줍니다.
  - 확인한 뒤 `--apply`로 나머지를 바꾸고 한 commit으로 올립니다.
  - 프로젝트·기록·개인 파일은 건드리지 않습니다. 새 프로젝트용 틀이 바뀌면 그 차이만 보여 줍니다.
- 자세한 상태 표와 안전장치는 설계 §8에 있습니다.

## 공개 저장소에서 쓸 때

기록 저장소를 public으로 두면 요청서·plan·result와 댓글 기록이 모두 공개됩니다. 기록에 적지 않을 것(고객·사람의 세부 정보, 비밀값 등)을 `PROJECT.md`에 먼저 정합니다.

- Issue 동기화를 켜면 누구나 Issue에 댓글을 달 수 있습니다. 그래도 `people`에 GitHub 계정(`github` 값)이 등록된 사람의 댓글만 `threads/`에 기록되고 명령(`/claim`·`/approve` 등)으로 처리됩니다. 등록되지 않은 계정의 댓글은 commit도 답글도 만들지 않고 Actions 실행 로그에만 남습니다(규약 §13.5).
- 사람은 GitHub 계정 이름으로만 알아봅니다. 사람 ID나 이메일과 같은 이름의 다른 계정은 등록되지 않은 계정으로 봅니다.
- `collabo` 라벨이 없는 Issue의 댓글은 처리하지 않습니다.
- 함께 일하는 사람의 댓글이 기록되지 않으면 그 사람의 GitHub 계정을 `framework/config/project.json`의 `people`에 적습니다.

## 라이선스

[MIT](LICENSE) © 2026 Intelloid. 새 프로젝트에 함께 가는 kit 파일에는 `framework/LICENSE`의 고지가 남습니다. 프로젝트 저장소 자체의 라이선스와 기록의 권리는 그 프로젝트가 정합니다.

