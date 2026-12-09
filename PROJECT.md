# PROJECT.md — collabo-kit 저장소의 프로젝트 규칙

이 저장소는 collabo kit의 공개 원본이면서, 새 프로젝트를 만드는 template이다. 공통 규약(`AGENT_PROTOCOL_v2.md`) §12의 각 절은 이 파일의 같은 제목 절을 가리킨다. 새 프로젝트를 만들면 첫 설정(`init`)이 이 파일을 그 프로젝트의 것으로 바꾼다.

## 프로젝트 소개

- 사람과 AI agent의 파일 기반 협업 기록 체계(collabo)의 공통 kit이다. 설계는 [docs/설계_v1.md](docs/설계_v1.md)에 있다.
- 인텔로이드가 만들어 MIT 라이선스로 공개한다([LICENSE](LICENSE)).
- kit 개발과 그 작업 기록(요청서·plan·result)은 비공개 개발 저장소에서 한다. 이 저장소에는 판마다 kit 파일만 commit 하나와 태그로 올린다. 바뀐 내용은 [CHANGELOG.md](CHANGELOG.md)에 있다.

## 제품 구분

| 값 | 뜻 |
|---|---|
| `kit` | kit 자체 — 규약·수칙·템플릿·도구·자동화·문서 |

## 작업 폴더와 업무 원본

- 작업 기본 폴더는 따로 없다. 이 저장소만으로 일한다.
- 저장소 밖 업무 원본은 없다.

## 외부 게시

- 게시하지 않는다.

## 과거 기록

- 이 저장소에는 협업 기록이 없다. `tasks/NEXT_ID`와 빈 폴더 표시만 둔다.

## 그 밖의 규칙

- 공통 파일(규약·AGENTS·CLAUDE·템플릿·도구·workflow)에는 회사·조직 이름을 쓰지 않는다. 이름은 이 파일, `README.md`·`README.en.md`, `CHANGELOG.md`, 설계 문서(`docs/설계_v1.md`), `framework/kit.json`과 저작권 고지(`LICENSE`·`framework/LICENSE`)에만 둔다.
- `framework/kit.json`의 `source: true`는 이 저장소가 kit 원본이라는 표시다. template으로 만든 새 저장소의 첫 설정(`init`)이 이 표시를 보고 kit 전용 파일(`docs/`·`examples/`·`CHANGELOG.md`·`LICENSE`·`README.en.md`)을 지운다.
