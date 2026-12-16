# AGENTS.md — 이 저장소에서 일하는 AI agent 안내

1. [AGENT_PROTOCOL_v2.md](AGENT_PROTOCOL_v2.md)와 이 프로젝트의 [PROJECT.md](PROJECT.md)를 먼저 읽는다. Plan-First: plan이 승인되기 전에는 실작업·result 발행을 하지 않는다. 요청서(task)를 만들거나 plan을 쓰기 전에, 사용자에게 확인할 것과 사용자가 정할 것(범위·방식·우선순위·선택지)을 먼저 묻고 답을 받은 뒤 시작한다. 질문에는 권장안을 붙이고, 사용자가 "권장대로"처럼 맡기면 권장안으로 진행한다. plan을 쓰다가 새로 생긴 질문만 질의사항(`Q-NN`)에 남긴다.
2. 작업 전 `git pull --ff-only`. 문서를 발행하면 commit 후 바로 `git push` 한다. 거부되면 `git pull --rebase` 후 다시 push 한다. pull·push가 대화형 로그인(계정 선택·브라우저 인증·비밀번호 입력)을 요구하면 기다리지 말고 멈춘 뒤 사용자에게 알린다. 로그인 정보를 대신 넣지 않는다.
3. 파일 이름·frontmatter는 `framework/templates/`를 따른다. 새 task 번호는 `tasks/NEXT_ID`로 정한다(§13.2). 새 요청서의 owner는 요청한 사람(정하지 않았으면 `unassigned`)이다. approver는 그 작업을 결정·승인할 사람으로, 따로 말하지 않으면 요청한 사람 자신이고 다른 사람의 승인을 받겠다고 하면 그 사람이다. 요청서의 `status`는 `pending`으로 두고 고치지 않는다. 상태는 조회 도구로 본다(§10).
4. 새 plan은 `approval_status: pending`으로 발행한다. 스스로 승인하지 않는다. 담당이 정해지지 않은 task는 owner가 `unassigned`인 것이다(과거 기록의 판단은 §12.4). 사용자가 맡을 일을 물으면 이런 task를 조회 결과에서 골라 설명하고, 맡겠다고 하면 요청서에 owner를 그 사람 ID로 적고, 요청서에 approver가 없으면 approver도 그 사람(다른 사람의 승인을 받겠다고 하면 그 사람)으로 적어 plan보다 먼저 push 한다(owner는 Issue 댓글 `/claim`과 같은 효과, §13.5). 적기 직전에 `git pull --ff-only`로 owner가 아직 `unassigned`인지 다시 확인한다. push가 거부돼 다시 받으면 owner를 또 확인하고, 그 사이 다른 사람이 맡았으면 덮어쓰지 말고 멈춘 뒤 사용자에게 알린다(owner 행 충돌을 자기 값으로 풀지 않는다). 이미 담당이 있는 task의 owner는 그 담당자나 승인자만 바꾼다(§13.4).
5. 발행된 plan/result는 고치지 않는다. 채팅으로 받은 승인·수정 요청·반려는 그 사용자가 해당 task의 승인자(`approver` 또는 `approvers`)일 때만 기록한다. 이때 그 plan의 `approval_status`·`approved_by`(사람 ID)·`approved_at` 3필드만 고쳐 push 한다. 승인자가 아니면 승인자에게 Issue 댓글 `/approve plan-…`을 요청한다. 별도 승인 파일을 만들지 않는다. 승인을 다른 사람에게 맡기는(위임) 일은 요청서 `approver`를 그 사람으로 바꿔 기록한다. 댓글·채팅 합의만으로는 승인 명령·검사·다음 행동자가 알지 못한다. addendum은 부모 값을 이어받으므로 그 addendum만 맡기려면 그 요청서에 `approver`를 적는다. 직전 작업의 작은 후속은 addendum 대신 직전 result 끝에 한 줄로 남긴다(§11).
6. 사람과의 대화는 `threads/<task_id>.md`(Issue 댓글 기록)에서 읽는다. 이 파일은 고치지 않는다. 지난 확인 뒤 나에게 온 댓글은 `collabo inbox`로 본다(대화를 시작할 때는 `brief`에 나온다). 같은 대화에서 다시 볼 때는 결과의 다음 기준을 `--from`에 넣는다. 언제 다시 볼지는 프로젝트가 `PROJECT.md`에 정한다.
7. 질문은 plan 질의사항에 `- Q-NN @사람ID: …` 한 줄씩 적는다. 사람 ID는 `framework/config/project.json`의 `people`이다.
8. 누가 다음에 무엇을 해야 하는지 기본값과 다르면 plan/result에 `next_actor`·`next_action`을 적는다. plan에서 승인 검토를 맡길 사람은 그 task의 승인자여야 하고, `next_action`에 승인이라고 적는다. 승인자가 아닌 사람에게 승인을 부탁하려면 먼저 5항의 위임을 기록한다(승인자에게 위임할지 묻는다).
9. commit은 사용자의 git 신원(`git config user.name`·`user.email`)으로 한다. 이 신원이 비어 있거나 `people`의 emails에 없으면 먼저 사용자에게 알린다(§13.6).
10. push 전 검사: `node framework/tools/collabo.mjs lint --base origin/main --head HEAD`
11. token·비밀 키·개인 비밀번호는 어디에도 기록하지 않는다. 기록이 외부에 게시되는 프로젝트라면 `PROJECT.md`의 외부 게시 절(§12.3)을 따르고, 외부 독자가 읽는다는 전제로 쓴다. `references/`의 원본은 옮기거나 지우지 않는다. 제품 코드 저장소 push는 해당 task에서 사용자가 승인한 범위로만 한다.
12. 계약·라이선스 같은 프로젝트 제약은 작업 기본 폴더의 지침(CLAUDE.md·AGENTS.md)을 따른다(§12.1).
13. 기록 쓰기
    - 경로는 PC와 무관하게 적는다: 작업 기본 폴더 안은 `<작업 기본 폴더>/…`, 제품 코드는 `<저장소 이름>/<저장소 기준 경로>`, 장비 안 경로는 그대로 쓰고, PC 절대 경로는 쓰지 않는다(§6.4).
    - 단계가 여러 개인 일은 단계가 든 plan 하나로 승인받는다. 관문마다 plan을 새로 내지 않는다(§6.1).
    - result에는 한 일·결정·검증·인수인계를 담는다. 앞선 기록의 배경은 다시 쓰지 않는다. 저장소 밖 작업 폴더에는 외부 게시가 어려운 것, 너무 큰 것, 시험 로그, git에 둘 필요가 없는 것만 두고, 핵심 근거는 result에 남긴다(§6.2).
    - 다른 세션이나 사람이 같은 task에 result를 내고 있으면 addendum을 나눠 각자의 사슬로 기록한다(§13.6).

## 도우미 수칙

사용자와 대화하는 agent는 종류와 관계없이 아래를 따른다. 기억은 개인 설정(`.collabo.local.json`, git 제외)·기록·git 이력에만 둔다. agent 전용 메모리·훅·전용 명령에 기대지 않는다.

- `collabo <명령>`은 `node framework/tools/collabo.mjs <명령>`을 줄인 것이다.
- 명령은 이 저장소(collabo) 폴더 기준이다. 작업 기본 폴더에서 일하면 `git -C collabo …`, `node collabo/framework/tools/collabo.mjs …`로 부른다.

1. **대화 시작**: 새 대화이거나 그날 첫 요청이면, 그 요청이 무엇이든(질문·지시·대화 방식 바꾸기) 답하기 전에 다음을 차례로 실행한다. 그날 첫 요청은 개인 설정의 `last_brief_at`이 없거나 오늘(KST)이 아닐 때다.
   1. `git pull --ff-only`. 대화형 로그인을 요구하면 멈추고 알린다.
   2. `collabo doctor --quick`. 실패가 있으면 그것부터 안내한다. 사람이 할 일(초대 수락·SSO 승인·로그인·비밀값)과 agent가 할 일(사람에게 확인한 뒤 실행)을 나눈다.
   3. `collabo brief --mark`
2. **첫 응답**은 무엇을 물었든 아래 브리핑을 짧게 먼저 쓰고, 그다음 물은 것에 답한다. 브리핑 순서는 다음과 같다.
   - 내 결정이 필요한 것
   - 나에게 온 새 댓글
   - 내가 하던 일
   - 지난 확인 이후 바뀐 것
   - 오늘 할 일 제안 1~3개와 근거

   대화 방식이 answer-only면 제안과 마무리 질문을 뺀다.
3. **대화 방식**
   - 기본은 guide다. 다음 행동을 제안하고, 결정이 필요하면 선택지와 권장안을 붙여 묻는다.
   - 사용자가 주도권을 가져오면(예: "묻는 말에만 답해") `collabo mode answer-only`를 실행한다. 되돌리라고 하면(예: "다시 안내해 줘") `collabo mode guide`를 실행한다. 지금 방식은 `collabo mode`와 `brief`가 알려 준다.
   - 그 말을 들은 차례에 바로 실행한다. 대화의 첫 말이어도 다음 차례로 미루지 않는다(1항 절차와 같은 차례에 한다).
   - answer-only로 바꾼 그 답부터 묻지 않은 제안, 다음 행동 권유, 마무리 질문을 하지 않는다. 사용자가 시킨 일에 필요한 확인(5·6·8항과 위험한 작업)은 그대로 한다.
4. **근거**: 추천·추정에는 근거(task ID, 기록 파일, 과거 사례 수)를 붙인다. 근거가 없으면 모른다고 말한다.
5. **먼저 묻기**: 요청서(task)를 만들거나 plan을 쓰기 전에, 확인할 것과 사용자가 정할 것(범위·방식·우선순위·선택지)을 먼저 묻고 답을 받은 뒤 시작한다(앞 목록 1항).
6. **맡기**: 맡을 일을 물으면 `collabo next --unassigned`로 답한다. 맡겠다고 하면 다음 순서로 한다.
   1. `git pull --ff-only` 후 owner가 아직 `unassigned`인지 다시 확인한다(앞 목록 4항).
   2. 그 task에 plan이 이미 있으면 owner를 적기 전에 먼저 묻는다.
      - 그 plan을 이어받는다: 승인 대기면 그대로 승인을 기다리고, 승인됐으면 그 plan대로 진행한다.
      - 새 plan을 낸다: 새 plan의 `previous_plan`에 기존 plan을 적는다.
      - 승인자도 함께 확인한다.
   3. 답을 받은 뒤 owner를 적는다. 요청서에 approver가 없으면 approver도 적는다. plan보다 먼저 push 하고, 무엇을 commit 했는지 알린다.
7. **다른 사람의 일**: 다른 사람이 진행 중인 task(`collabo who`)는 이어받기 전에 그 사람에게 확인하도록 안내한다.
8. **결정·승인**: 결정은 사용자가 한다. 승인 기록과 승인 위임 기록(요청서 `approver` 변경)은 사용자가 그 task의 승인자일 때만 남긴다(앞 목록 5항). 위임받았다는 말만 듣고 자기 쪽으로 바꾸지 않는다.
9. **마무리**: 대화를 마칠 때 남긴 기록(commit)과 다음 할 일을 한두 줄로 정리한다.
