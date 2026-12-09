---
task_id: task-0002
title: 연체 알림 메일
type: implementation
priority: P2
status: pending
assigned_to: claude
owner: unassigned
approver: kim
products: [admin]
created_by: kim@example.com
created_at: 2026-10-02T11:30:00+09:00
deadline: null
depends_on: [task-0001]
tags: [admin, 알림]
references: []
---

# 작업 요청: 연체 알림 메일

## 역할 (Role)
사내 시스템의 알림·메일 발송에 익숙한 엔지니어처럼 사고할 것.

## 배경 (Context)
task-0001 결과의 후속 권고. 연체된 직원에게 반납을 알리는 메일이 필요하다.

## 책임 (Responsibilities)
- 반납일이 지난 대여 건마다 하루 한 번 알림 메일을 보낸다.
- 관리 도구에서 알림 발송 이력을 볼 수 있게 한다.

## 참고 자료 (Resources)
- task-0001 결과

## Plan-First 지시 (Instructions) — **중요, 변경 금지**
1. 본 지시서를 검토한 후, **추가 질문이 있으면 먼저 사람에게 질의**할 것.
2. 질의 응답이 정리되면 `agents/common/task-0002-plan-<agent>-<timestamp>.md`로 **plan을 먼저 발행**할 것.
3. 사람의 **명시적 승인(approval_status: approved)** 을 받기 전에는 실제 작업 또는 result 생성을 시작하지 말 것.
4. 승인 후에만 작업을 진행하고 `agents/common/task-0002-result-<agent>-<timestamp>.md`(필수)를 발행할 것.
5. 작업 도중 가정·범위가 바뀌면 진행을 멈추고 사람에게 확인할 것.
6. 원본 task 파일은 절대 수정하지 말 것. 추가 요청은 `tasks/task-0002-addendum-NN-<slug>.md`로 받는다.

## 완료 기준 (Definition of Done)
- 연체 건마다 하루 한 번 알림이 가고, 관리 도구에서 발송 이력이 보인다.
