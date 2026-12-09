---
result_id: result-<YYYYMMDDTHHMMSS>Z
task_id: task-XXXX
plan_id: plan-<YYYYMMDDTHHMMSS>Z
agent_name: claude
status: completed                # completed | failed | partial | blocked
started_at: <YYYY-MM-DDTHH:MM:SS+09:00>
completed_at: <YYYY-MM-DDTHH:MM:SS+09:00>
actual_duration_min: null        # (선택) 실제로 일한 시간(분). 기다린 시간은 넣지 않는다
previous_result: null            # 후속 result라면 직전 result_id
artifacts:
  - path: <상대경로>
    type: document               # document | code | diagram | data | other
    note: <간단 설명>
warnings: []
has_sidecar: false               # sidecar(.json/.yaml) 동반 발행 여부
next_actor: null                 # (선택) partial·blocked·failed일 때 행동할 사람 ID
next_action: null                # (선택) 해야 할 일 한 줄
---

# 결과 보고: <task title>

## 요약
<핵심 결과 3~5줄. 무엇을 했고 무엇을 결정했는지.>

## 핵심 의사결정
- <결정 1과 근거>
- <결정 2와 근거>

## 산출물 상세
<frontmatter의 artifacts를 풀어서 설명. 각 파일에서 무엇을 봐야 하는지.>

## 작업 저장소 / 인수인계 (코드·Git 작업 시 필수)

- repository: `<clone 가능한 remote URL>`
- branch: `<작업 branch>`
- head_commit: `<result 발행 시점 commit SHA>`
- working_directory: `<repository root 기준 상대경로>`
- upstream: `<remote/branch 또는 없음>`
- upstream_status: `<synced | ahead N | behind N | diverged | no-upstream>`
- working_tree_status: `<clean | dirty>`
- verified_at: `<YYYY-MM-DDTHH:MM:SS+09:00>`

> SSH host alias를 사용하는 remote라면 다른 환경에 동일 alias 설정이 필요함을 명시한다.
> Git 저장소와 무관한 작업은 본 섹션을 생략할 수 있다.

## 남은 이슈 / 후속 권고
- <이슈 1>
- <권고 1>

## 검증 (어떻게 확인했는가)
- <수행한 점검·테스트>
