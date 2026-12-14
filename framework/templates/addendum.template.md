---
addendum_id: task-XXXX-addendum-NN
parent_task: task-XXXX
title: <한 줄 제목 — 한국어>         # Issue 제목에 쓴다
# owner / approver / products: (선택) 생략하면 부모 task 값을 이어받는다. 이 addendum만 다른 사람에게 승인을 맡기려면 approver를 적는다
parent_result: result-<YYYYMMDDTHHMMSS>Z   # 참조하는 직전 result, 없으면 null
kind: clarification              # clarification | scope_extension | correction | progress_check | blocker_resolution
created_by: <email>
created_at: <YYYY-MM-DDTHH:MM:SS+09:00>
priority: P2                     # P0 | P1 | P2 | P3
---

# 추가 요청: <간단 제목>

## 배경
<원본 task 또는 직전 result의 어느 부분에 대해 보정·확장·점검이 필요한지.>

## 요청 내용
- <요청 1>
- <요청 2>

## 적용 범위
<기존 산출물과 어떻게 연결되는지. 어떤 파일/섹션에 영향이 있는지.>

## Plan-First 지시
- 새 plan을 발행하고 승인을 받은 뒤 result를 발행한다(규약 §8.4).
- 직전 작업의 작은 후속(같은 범위, 한두 파일)이면 이 요청서 대신 직전 result 끝에 한 줄로 남긴다(규약 §11).

## 완료 기준
- <기준>
