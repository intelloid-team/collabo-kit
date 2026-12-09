# PROJECT.md — {{project.name}}

<!-- 이 파일은 kit의 새 프로젝트용 규칙 틀이다. 첫 설정(init)이 {{…}} 자리를 답 파일 값으로 채워 저장소의 PROJECT.md로 만든다. 절 제목은 규약 §12가 가리키므로 바꾸지 않는다. -->

이 프로젝트만의 규칙이다. 공통 규약(`AGENT_PROTOCOL_v2.md`) §12의 각 절은 이 파일의 같은 제목 절을 가리킨다.

## 프로젝트 소개

- {{project.summary}}
- 계약·라이선스 같은 프로젝트 제약은 작업 기본 폴더(`{{project.work_root}}/`)의 지침 파일에 있다. 이 저장소에는 두지 않는다.

## 제품 구분

| 값 | 뜻 |
|---|---|
{{products.rows}}

## 작업 폴더와 업무 원본

- 작업 기본 폴더는 `{{project.work_root}}/`이고, 이 저장소는 그 안 `collabo/`에 둔다.
- {{external_docs.line}}
- {{code_repos.line}}

## 외부 게시

{{publish.lines}}

## 과거 기록

- 예외 없음. task-0001부터 이 규약으로 쓴다.

## 그 밖의 규칙

- 아직 없다. 생기면 여기에 적는다.
