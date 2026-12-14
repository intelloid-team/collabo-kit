---
task_id: task-XXXX
title: <한 줄 제목 — 한국어>
type: analysis            # analysis | design | implementation | review | bugfix
priority: P2              # P0 | P1 | P2 | P3
status: pending           # 만들 때 pending, 이후 고치지 않는다 — 현재 상태는 조회 도구 (규약 §10)
assigned_to: claude
owner: <사람ID>           # 업무 책임자 — project.json people, 아직 없으면 unassigned
approver: <사람ID>        # plan 승인자 — 기본은 작업을 결정하는 사람 자신. 다른 사람의 승인을 받거나 승인을 맡기려면(위임) 그 사람
products: [<제품 값>]     # project.json products, 여러 개 가능
created_by: <email>
created_at: <YYYY-MM-DDTHH:MM:SS+09:00>
deadline: null            # ISO8601 또는 null
depends_on: []            # 선행 task id 목록
tags: []
references: []            # 참조 파일 경로 (한글 파일명 허용)
---

# 작업 요청: <제목>

## 역할 (Role)
<이 작업을 수행하는 Agent에게 기대하는 사고 방식과 전문성. 예: "이 제품의 도메인과 기술 스택에 익숙한 시니어 엔지니어처럼 사고할 것.">

## 배경 (Context)
<이 작업이 왜 필요한지. 비즈니스/규제/기술적 동기.>

## 책임 (Responsibilities)
- <항목 1>
- <항목 2>

## 참고 자료 (Resources)
- `AGENT_PROTOCOL_v2.md`, `PROJECT.md`
- 위 frontmatter `references` 목록

## Plan-First 지시 (Instructions) — **중요, 변경 금지**
1. 본 지시서를 검토한 후, **추가 질문이 있으면 먼저 사람에게 질의**할 것.
2. 질의 응답이 정리되면 `agents/common/task-XXXX-plan-<agent>-<timestamp>.md`로 **plan을 먼저 발행**할 것.
3. 사람의 **명시적 승인(approval_status: approved)** 을 받기 전에는 실제 작업 또는 result 생성을 시작하지 말 것.
4. 승인 후에만 작업을 진행하고 `agents/common/task-XXXX-result-<agent>-<timestamp>.md`(필수) 및 필요 시 sidecar `.json`/`.yaml`을 발행할 것.
5. 작업 도중 가정·범위가 바뀌면 진행을 멈추고 사람에게 확인할 것.
6. 원본 task 파일은 절대 수정하지 말 것. 추가 요청은 `tasks/task-XXXX-addendum-NN-<slug>.md`로 받는다.

## 목표 (Deliverables)
- [ ] <산출물 1>
- [ ] <산출물 2>

## 완료 기준 (Definition of Done)
- <기준 1>
- <기준 2>
