---
task_id: task-0001
title: 내 대여 이력 화면
type: implementation
priority: P2
status: pending
assigned_to: claude
owner: kim
approver: kim
products: [web]
created_by: kim@example.com
created_at: 2026-10-01T09:30:00+09:00
deadline: null
depends_on: []
tags: [web, 화면]
references: []
---

# 작업 요청: 내 대여 이력 화면

## 역할 (Role)
사내 웹 서비스의 화면과 API에 익숙한 엔지니어처럼 사고할 것.

## 배경 (Context)
직원이 자기가 빌렸던 책과 반납일을 한 화면에서 보고 싶다는 요청이 많다.

## 책임 (Responsibilities)
- 로그인한 직원의 대여 이력(제목·대여일·반납일·상태)을 최신순으로 보여 준다.
- 연체 중인 책은 맨 위에 강조한다.

## 참고 자료 (Resources)
- 공유: 요구사항/대여이력.md

## Plan-First 지시 (Instructions) — **중요, 변경 금지**
1. 본 지시서를 검토한 후, **추가 질문이 있으면 먼저 사람에게 질의**할 것.
2. 질의 응답이 정리되면 `agents/common/task-0001-plan-<agent>-<timestamp>.md`로 **plan을 먼저 발행**할 것.
3. 사람의 **명시적 승인(approval_status: approved)** 을 받기 전에는 실제 작업 또는 result 생성을 시작하지 말 것.
4. 승인 후에만 작업을 진행하고 `agents/common/task-0001-result-<agent>-<timestamp>.md`(필수)를 발행할 것.
5. 작업 도중 가정·범위가 바뀌면 진행을 멈추고 사람에게 확인할 것.
6. 원본 task 파일은 절대 수정하지 말 것. 추가 요청은 `tasks/task-0001-addendum-NN-<slug>.md`로 받는다.

## 완료 기준 (Definition of Done)
- 직원 화면에서 대여 이력이 최신순으로 보이고, 연체 중인 책이 맨 위에 강조된다.
