---
plan_id: plan-<YYYYMMDDTHHMMSS>Z
task_id: task-XXXX              # addendum이면 task-XXXX-addendum-NN (파일명과 같게)
agent_name: claude
created_at: <YYYY-MM-DDTHH:MM:SS+09:00>
estimated_duration_min: 0
approach: <short-slug>          # 접근 방식을 단어 1~3개로
risks:
  - <위험 1>
approval_status: pending        # pending | approved | rejected | revision_requested
approved_by: null
approved_at: null
previous_plan: null             # 재발행한 경우 직전 plan_id
next_actor: null                # (선택) 지금 행동할 사람 ID. 비우면 승인자. 승인 검토를 맡길 사람은 그 task의 승인자여야 한다
next_action: null               # (선택) 해야 할 일 한 줄. 승인 검토면 승인이라고 적는다. ': '가 들어가면 따옴표로 감싼다
---

# 작업 계획서: <task title>

## 이해한 요구사항
<task 지시서를 어떻게 이해했는지. 의역해서 다시 적는다.>

## 착수 전 확인한 결정 (있으면)
<plan을 쓰기 전에 사용자에게 묻고 받은 답. 날짜와 함께 적는다.>

## 접근 방안
<기술적·방법론적 접근. 대안이 있다면 선정 근거 포함.>

## 단계별 계획
1. <단계 1 — 예상 시간>
2. <단계 2>
3. <단계 3>

## 위험 및 가정
- 위험: <식별된 위험과 완화책>
- 가정: <명시되지 않았지만 진행을 위해 가정한 사항>

## 질의사항 (있으면)
<!-- plan을 쓰다가 새로 생긴 질문만. 한 줄에 하나, 답할 사람을 @사람ID로 지정한다(규약 §6.1). 답은 Issue 댓글이나 후속 문서에 A-NN으로 남는다. -->
- Q-01 @<사람ID>: <질문 1>

## 예상 산출물
- `<경로/파일명>` — <간단 설명>

---

> **승인 대기 중**: 승인자가 승인(채팅 승인, Issue 댓글 `/approve plan-<YYYYMMDDTHHMMSS>Z`, 또는 승인 3필드 직접 기록)하기 전까지 Agent는 실작업을 시작하지 않습니다.
