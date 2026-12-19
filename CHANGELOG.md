# Changelog

모든 주요 변경사항은 이 파일에 기록된다.

이 프로젝트는 [Semantic Versioning](https://semver.org/spec/v2.0.0.html)을 따르며,
포맷은 [Keep a Changelog](https://keepachangelog.com/ko/1.1.0/)을 따른다.

## [Unreleased]

## [3.0.5] - 2026-12-20

### Fixed

- `query_result`와 `fetch_result`가 같은 결과의 만료·퇴출 상태를 공유한다. 이어 읽을 행을 저장할 수 없으면 커서를 발급하지 않고 `omission`에 사유를 남긴다.
- 다음 페이지의 두 커서가 모두 원본 기준으로 다음 행을 가리킨다. 한 행도 담지 못해 `budget_too_small`을 받으면 `max_tokens`를 늘려 같은 커서로 다시 요청할 수 있다.
- 첫 페이지에서 원문 때문에 행이 들어가지 않으면 원문을 생략하고 응답 크기를 다시 계산한다. 그래도 담을 수 없거나 `overflow: "error"`에서 전체 결과가 예산을 넘으면 `budget.error`에 `budget_exceeded`를 표시한다. 실행·파싱 오류와 보관한 결과의 식별자는 유지한다.
- `where`와 `limit`으로 제외한 행 수를 예산으로 생략한 행 수와 구분해 표시한다.
- `run(options.page)`와 `run_paged`에 명령 앞의 환경 변수 대입을 적용한다. 값이 바뀌면 이전 실행의 캐시를 사용하지 않는다.

## [3.0.4] - 2026-12-08

### Added

- MCP SDK를 v2(`@modelcontextprotocol/server` 2.4.0)로 올렸다. stdio는 `serveStdio`가 연결마다 시대를 정하고 2025-era(`initialize`)와 2026-07-28(`server/discover`)을 모두 받는다.
- 두 시대 통신 시험(`tests/server-eras.test.ts`): 메모리 전송 2025-era, `createMcpHandler` + 고정 2026-07-28 클라이언트, stdio 자식 프로세스의 양쪽 시작 교환.
- MCP 공식 Tasks 확장(`io.modelcontextprotocol/tasks`)을 구현했다. 요청별 능력으로 이 확장을 선언한 클라이언트에는 `run(mode: "task")`이 `{ task: ... }` 봉투 대신 태스크 핸들(`resultType: "task"`, `taskId`)을 돌려준다. 이후 `tasks/get`이 상태와 최종 결과(`result`)를, `tasks/cancel`이 취소를, `tasks/update`가 빈 확인을 돌려준다. 선언하지 않은 클라이언트는 봉투를 그대로 받는다.
- `subscriptions/listen`으로 태스크 상태 알림(`notifications.taskIds`)을 요청하면서 `io.modelcontextprotocol/tasks` 확장을 선언하지 않은 클라이언트는 `-32021`로 거절된다. 확장을 선언한 요청과 태스크 알림을 요청하지 않는 구독은 그대로 처리된다.
- Tasks 확장은 2026-07-28 연결에만 켜진다. 2025-era 연결은 봉투에 능력을 실어도 핸들을 받지 않고, `tasks/*`는 필요한 능력을 알리며 `-32021`로 거절된다. 진입 계층이 2025-era로 정한 인스턴스는 봉투에 2026 판본을 실어도 켜지지 않는다. `ttlMs`는 남은 시간이 아니라 생성 시점부터의 만료 기간이고, 실행 시간 제한이 무제한이면 `null`이다. `tasks/get`의 결과는 `mcp.max_response_bytes` 안으로 줄이고, 남은 예산이 최소 봉투보다 작으면 결과를 싣지 않고 상태만 돌려준다. 서비스 식별자(`svc_`)는 `tasks/*`로 받지 않는다. `tasks/update`는 `inputResponses`가 있어야 한다.

### Removed

- MCP 태스크 확장(`tasks.mcp_extension`, `run_task` 도구)을 뺐다. v2가 experimental 태스크 가로채기를 삭제했고, parism의 태스크·서비스는 `run(mode: "task")` + `task_id`로 그대로 쓴다.

### Added

- 실행 영수증에 **실행 시작 시점의 작업 공간 상태**(`workspace_before`)를 싣는다. 실행 도중 상태가 바뀌면 그 영수증은 `unverifiable`이다 — 바뀌기 전 시험의 통과가 바뀐 뒤 상태에 붙지 않는다.
- 영수증 파일 밖에 **신뢰 위치**(앵커)를 남긴다. 첫 줄의 `prev`, 마지막 줄의 해시, 줄 수를 대조해 끝부분 삭제·앞부분 교체·외부 추가를 잡는다.
- `parism add`에 `--approve`가 필요하다. 승인 없이는 팩을 읽지 않고 거절하며, 승인하면 내용 해시·실행 방식(`worker`/`sandbox`)을 `registry.json`에 남긴다. 시작 시 로더는 승인 해시와 지금 내용을 대조한다.
- `tasks.allow_persistent_raw_logs`, `tasks.persistent_log_retention_ms`. persist 서비스 로그는 lease가 끝나면 지워진다.

### Changed

- 영수증 쓰기를 잠금 안에서 직렬화하고, 파일을 임시 파일에 쓴 뒤 `rename`으로 교체한다. 보관 정리는 **앞부분에서 연속으로만** 지운다 — 역순으로 끝난 실행이 있어도 체인이 유지된다.
- 영수증 판정(`check`·`verify`·`export`·Stop 훅)이 한 스냅샷과 같은 서명 정책을 쓴다. Stop 훅은 체인이 깨진 영수증을 통과 근거로 쓰지 않는다.
- `check`와 `export`가 서명 키로 체인을 검사한다. 이전에는 `check`가 서명 없이 체인만 봤다.
- 상태 해시 범위가 다르거나 추적되지 않는 파일 내용이 해시에 없으면 `unverifiable`이다.
- 등록된 팩은 언제나 격리 실행으로만 읽는다. `parsers.external_isolation: "none"`은 더 이상 지원하지 않는다.
- `parism test`는 등록된 팩의 fixture를 워커 안에서 되짚는다. 팩 모듈을 메인 스레드로 가져오지 않는다.
- 서명 키와 세션 기준선을 임시 파일에 쓴 뒤 `rename`으로 게시한다. 읽는 쪽은 완성된 값만 본다.
- 프로덕션 의존성에서 쓰지 않는 `@modelcontextprotocol/client`·`@modelcontextprotocol/core`·`@modelcontextprotocol/node`를 뺐다. `package.json`에 두 번 들어가 있던 `@modelcontextprotocol/server`를 한 항목으로 합쳤다.

### Fixed

- `parism receipts export --format github`가 실패한 명령과 상세 사유를 이스케이프한다. 줄바꿈이 든 명령 문자열로 워크플로 명령을 주입할 수 있었다.
- markdown 표의 이스케이프가 백슬래시를 빠뜨렸다.
- persist 서비스 로그가 lease가 끝난 뒤에도 남았다.
- 출력 리댁션이 켜진 상태에서 persist 서비스가 원문을 디스크에 썼다. 이제 거절한다.

## [3.0.3] - 2026-11-14

### Added

- `parism hook install --client agy`가 Antigravity CLI의 `.agents/hooks.json`(`--scope user`면 `~/.gemini/config/hooks.json`)에 `parism` 이름으로 `PreToolUse`, `Stop`, `SessionStart` 훅을 쓴다. `run_command` 명령을 `overwrite.CommandLine`으로 바꾸고, 금지 인자는 `deny`로 막고, 확인되지 않은 변경이 있으면 `Stop`에서 `continue`로 종료를 미룬다.

## [3.0.2] - 2026-11-12

### Added

- 명령 앞 대입(`CI=1 npm test`)과 `env NAME=값 명령`을 받는다. 빌드 플래그, 색, 로그, 버퍼처럼 그 명령의 동작만 바꾸는 변수만 받고(`CFLAGS`, `LDFLAGS`, `CI`, `NODE_ENV`, `DEBIAN_FRONTEND`, `NO_COLOR`, `RUST_LOG` 등), 실행할 프로그램이나 불러올 코드를 바꾸는 변수(`PATH`, `LD_*`, `NODE_OPTIONS`, `PYTHONPATH`, `CC`, `GIT_SSH_COMMAND`)는 거절한다. 서비스와 훅에도 적용된다.

### Fixed

- 서비스의 `ready_pattern`에서 `^`와 `$`가 출력 끝부분 전체가 아니라 줄마다 맞는다(`^Listening on`).

## [3.0.1] - 2026-11-12

### Changed

- build·ci 프로필에서 `curl -o`, `--output`, `-O`로 내려받은 파일을 쓴다. 출력 경로는 `allowed_paths` 검사를 받는다. readonly 프로필은 계속 `/dev/null`만 받는다.
- `nginx -g`의 값(`daemon off;`)은 nginx 설정 지시어라 `block_patterns` 검사에서 뺀다.

## [3.0.0] - 2026-11-12

### Added

- **명령 한 줄(`command`).** `run({ command: "ps aux | grep node | head -n 5" })`처럼 받는다. 셸을 띄우지 않는 렉서가 따옴표, 백슬래시, 따옴표 밖의 `~`와 글로브, `#` 주석, 맨 앞의 `cd <dir> &&`, `2>&1`, `2>/dev/null`을 처리한다. 명령 치환, 변수 확장, 리다이렉션, 백그라운드, `;`, `&&`, `||`, 환경 변수 대입은 실행하지 않고 `unsupported_shell_operator`와 `failure.suggestion`을 돌려준다. `cmd`에 명령줄 전체를 넣은 호출도 같이 해석한다.
- **파이프 단계.** `grep`, `head`, `tail`, `wc`, `sort`, `uniq`, `cut`을 자식 프로세스 없이 처리한다. 파싱 결과의 행에 옮길 수 있으면 행에 적용하고(`_compiled_pipeline.mode: "rows"`), 아니면 표준 출력 줄에 적용한다(`"text"`). 정규식은 Rust 엔진으로 찾는다. 시험 러너·린터 뒤의 `head`, `tail`은 적용하지 않는다.
- **큰 결과 미리보기.** 행이 `output.auto_retain_rows`(100)를 넘고 `limit`, `budget`이 없으면 앞의 `output.preview_rows`(50)행과 `result_id`, `_hint`를 돌려주고 전체를 보관한다.
- **core 도구 표면.** 기본 도구는 `run`, `query_result`, `describe` 셋이다. `run`이 태스크·서비스 시작과 조회(`task_id`), 원문 페이지(`options.page`)를 맡고, `query_result`가 값의 출처(`pointer`), 다음 페이지(`cursor`), 비교(`compare_with`)를 맡고, `describe`가 실행 없는 판정(`command`)을 맡는다. 고급 옵션은 `run`의 `options` 객체로 받는다. `mcp.surface: "full"`은 이전의 9개 도구다.
- **MCP annotations, `isError`, `structuredContent`.** 도구마다 `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`를 싣고, 가드·설정·실행 실패를 `isError: true`로 알리며, 결과 JSON을 `structuredContent`로도 보낸다.
- **부작용 등급.** `describe()`의 `side_effects`와 `describe(cmd)`의 `side_effect`가 `read_only`, `local_state`, `process_control`, `network` 가운데 하나를 준다. `describe("git commit")`처럼 서브커맨드를 붙이면 그 서브커맨드의 플래그와 등급만 준다.
- **실패 × 변경 귀속.** 시험·진단 실패마다 `git diff --unified=0 HEAD`와 추적되지 않는 파일에 대조한 `attribution`(`modified_line`, `modified_file`, `unmodified`), `diff_hunk_preview`, `attribution_frame`, `imports_changed`를 붙이고 보고서에 `attribution` 합계를 싣는다.
- **build·ci 프로필의 로컬 git 쓰기.** `init`, `add`, `commit`, `checkout`, `switch`, `restore`, `stash`, `merge`, `rebase`, `reset`, `clean`, `rm`, `mv`, `cherry-pick`, `revert`, `apply`, `clone`, `fetch`, `pull`, `update-ref`, `symbolic-ref`, `gc`, `config`(허용 키). `push`와 원격 변경은 `guard.allow_git_remote_write`가 있어야 한다. 저장소를 바꾼 실행에는 `_delta`(브랜치, HEAD, 스테이징·수정·추적 안 됨 파일 수)가 붙는다. `ci` 프로필은 build와 같은 범위다.
- **서비스.** `run(mode: "service")`가 서버를 띄우고 `ready_pattern`이나 `ready_port`로 준비를 확인한 뒤 돌려준다. `lease_ms`(최대 5분)가 지나거나 서버가 끝나면 프로세스 그룹을 SIGTERM, SIGKILL로 종료한다. `persist`(호스트 설정 `tasks.allow_persistent_services`)는 서버가 끝나도 lease까지 남긴다.
- **훅.** `parism hook install`이 Claude Code(또는 Gemini CLI) 설정에 `PreToolUse`, `Stop`, `SessionStart` 훅을 병합한다. Bash 명령을 `parism exec`로 바꿔 가드·파싱·리댁션·영수증을 거치게 하고(읽기 전용 명령만 묻지 않고 실행하고 나머지는 클라이언트의 권한 규칙을 따른다), 허용된 명령의 금지 인자를 막고, 시작 이후 바뀐 작업 공간에 통과한 시험·빌드 영수증이 없으면 종료를 막는다.
- **`parism exec`.** 명령 한 줄(또는 `;`, `&&`, `||`로 이은 목록)을 엔진으로 실행하고 셸처럼 출력한다. `$?`와 `${PIPESTATUS[N]}`를 앞 조각의 종료 코드로 바꾼다.
- **영수증 해시 체인과 자동 서명 키.** 영수증마다 앞 줄의 SHA-256(`prev`)을 싣고 HMAC-SHA256으로 서명한다. `key_file`이 없으면 `~/.parism/receipts/receipts.key`를 만들어 쓴다. `parism receipts verify`가 체인과 서명을 검사하고, `receipts check`도 체인 검사에 실패하면 통과하지 않는다.
- **`parism receipts export`.** 영수증과 사용 통계를 `markdown`, `github`(`$GITHUB_STEP_SUMMARY`와 `::error`), `sarif`, `json`으로 낸다.
- **에이전트 스킬(`skills/parism/SKILL.md`)과 `parism skill install`.** 에이전트가 Parism 도구를 적은 호출로 쓰는 방법(명령 한 줄, 서버 쪽 행 고르기·정렬·세기, `query_result`, 시험 러너, 태스크·서비스, 거절 대처)을 담은 Claude Code 스킬을 패키지에 넣고, `.claude/skills/parism`(`--scope user`면 `~/.claude/skills/parism`)에 복사하는 명령을 더했다.
- **`du` 바이트 크기.** 단위가 바이트인 실행(`-b`, `--bytes`, `-B1`, `--block-size=1`)은 `entries[].size_bytes`를 수로 낸다. `size`는 출력 글자 그대로라 문자열로 정렬됐다.
- **`@nerdvana/parism/sdk`.** `sh.exec`, `sh.git.status`, `sh.ps`, `sh.vitest.run` 같은 타입 있는 함수로 명령을 실행한다.
- **`parism stats`, `parism doctor`.** 사용 통계(`~/.parism/stats/events.jsonl`)로 아낀 토큰, 재질의, 리댁션, 가드 차단, Stop 게이트를 집계하고, 설정과 설치 상태를 점검한다.
- **리댁션 기본 패턴.** URL의 `user:password@`, 이름이 비밀을 뜻하는 대입의 값(이름은 남긴다), JWT, PEM 개인 키 머리글을 더했다.
- **git 조회 서브커맨드.** 모든 프로필에서 `reflog`, `worktree list`, `fsck`, `cat-file`, `rev-list`, `ls-tree`, `for-each-ref`, `show-ref`, `merge-base`, `name-rev`, `count-objects`, `stash list`·`show`를 실행한다. `reflog expire`·`delete`는 막는다.
- **응답 크기 상한(`mcp.max_response_bytes`, 기본 40000).** `run` 응답이 상한을 넘으면 `stdout.raw`를 줄 경계에서 잘라 맞추고 `_hint`로 `options.page` 읽기를 안내한다. 100KB 가까운 원문은 클라이언트의 도구 결과 상한을 넘어 통째로 버려졌다.
- **git 검색.** 모든 프로필에서 `git log -S`·`-G`·`--grep`과 `git grep`을 실행한다. 검색어에는 `block_patterns`를 적용하지 않는다. build·ci 프로필은 `git reflog expire`·`delete`와 `git gc`도 실행한다.
- **`git -C <dir>`, `git --git-dir=<dir>`.** 앞쪽의 `-C`와 `--git-dir`을 작업 디렉터리로 옮겨 실행한다(`.git`이면 그 상위 디렉터리, bare 저장소면 그 디렉터리). 옮긴 디렉터리도 `allowed_paths` 검사를 받는다.
- **설정 항목.** `output`, `mcp`, `stats`, `hook`, `guard.allow_git_remote_write`, `tasks.allow_persistent_services`, `guard.profile: "ci"`.

### Changed

- 리댁션을 켜면 `stdout.parsed`와 보관 결과(`query_result`, `explain_result`, 이어 읽기)도 가린다. 이름에 `PASSWORD`, `SECRET`, `TOKEN`, `API_KEY` 등이 든 필드의 값은 통째로 가린다.
- 파싱 결과가 손실 없이 있으면 `stdout.raw`를 싣지 않는다. `include_raw` 옵션과 `output.include_raw` 설정으로 되돌린다.
- MCP 응답 JSON을 계약 버전과 관계없이 한 줄로 직렬화한다.
- 결과 보관 시간 기본값을 300초로 늘렸다.
- 서버 지침을 1.5KB 이하로 줄이고 자세한 안내는 `describe`로 옮겼다.
- 보관할 결과가 결과 하나의 상한을 넘는다는 것이 근거를 만들기 전에 확인되면 근거를 만들지 않는다. 1MB `git status --porcelain`의 근거 보관 실행 p95가 2,079ms에서 104ms로 줄었다.
- `ParismEngine.run`을 다섯 단계 함수(`facade/run-pipeline.ts`)로 나누고 보관 결과 연산, `run_paged`, `describe`를 각 모듈로 옮겼다.
- `realPathOf`를 `src/utils/fs-path.ts`로, 바이트 동일성 검증을 `src/fixtures/regex-byte-identity.ts`로 옮겼다.
- git 실행에 `core.editor=true`, `sequence.editor=true`를 붙여 편집기를 기다리며 멈추지 않게 한다. 자식 프로세스에 `GIT_TERMINAL_PROMPT=0`을 준다.
- `echo`는 모르는 대시 낱말(`echo ---`)을 글자로 출력한다.
- 파이프 단계(`| grep`)를 거친 결과의 `_summary`는 `total`(명령이 낸 행), `matched`(거른 뒤의 행), `shown`(돌려준 행)을 모두 싣는다. 파이프 뒤에 투영을 하면 `total`이 거른 뒤의 행 수로 바뀌던 것을 고쳤다.
- 투영(`select`, `where`, `aggregate`)이 실패하면 원문은 2KB 이하일 때만 싣는다. 그보다 크면 빼고 `failure.message`에 크기를 적는다.
- `wait_ms`가 30000을 넘으면 거절하지 않고 30000으로 줄인다.
- 명령에 표준 입력을 주지 않는다(`/dev/null`). 입력을 읽는 명령이 열린 파이프를 시간 제한까지 기다렸다.
- `git branch --contains`, `--no-contains`, `--points-at`, `--sort`를 허용한다.
- `curl -o /dev/null`(`--output=/dev/null`)을 허용한다. 다른 출력 파일은 계속 막는다. 경로 검사는 `/dev/null`을 허용 경로 밖으로 보지 않는다.
- `python3 -c`, `node -e`, `ruby -e`, `perl -e`의 인라인 코드 인자와 `sqlite3`(데이터베이스 파일 다음 인자), `psql -c`, `mysql -e`의 SQL 인자는 `block_patterns` 검사에서 뺀다. 셸 없이 인터프리터에 그대로 넘어가므로 코드 안의 `;`, `|`, `>`는 셸 연산자가 아니다. 인터프리터를 쓸 수 있는지는 허용 목록과 정책이 정한다.
- 루트 `prism.config.json`에서 리댁션을 무력화하던 `output_patterns: []`를 뺐다.
- 개발 의존성 `minimatch`를 11.0.8로 고정해 `npm audit` 경고를 없앴다.
- CI에 `crates/parism-regex`, `crates/parism-sandbox`의 Rust 시험 잡을 더했다.

### Fixed

- `npx`로 부른 도구가 패키지 이름 뒤의 플래그를 받지 못하던 문제. `npx --no tsc --noEmit`에서 npx가 `--noEmit`을 npm 설정으로 읽어 tsc가 `.js`를 썼다. 실행 인자를 `npx --no -- <도구> ...`로 만든다.
- `systeminfo` 파서가 `BIOS Version`을 `os_version`에, `OS Build Type`을 `os_build`에 넣던 문제. 키를 정확한 이름으로 읽고 `os_build`는 `OS Version`의 빌드 번호에서 읽는다.

## [2.3.0] - 2026-11-12

아래 옵션, 도구, 응답 필드는 `contract_version: "next"`에서만 동작한다. 기본 계약의 응답 형태는 바뀌지 않는다.

### Added

- **`lspci` 파서.** 장치마다 `slot`, `class`, `description`을 돌려준다. `-D`(도메인 포함 슬롯)를 받는다. 기본 계약에서도 동작한다.
- **`guard.workspace_executables`.** 켜면 build 프로필에서 경로로 지정한 실행 파일(`./configure`, 빌드한 바이너리)을 `allowed_commands`에 없어도 실행한다. 실제 파일이 `allowed_paths` 안에 있어야 하고, 기본값은 꺼짐이며 신뢰하지 않는 프로젝트 설정으로는 켤 수 없다.
- **시험·빌드·린트 파서.** `vitest`, `jest`, `tsc`, `eslint`(직접 실행 또는 `npx`), `pytest`, `go test`, `ruff check`, `mypy`, `cargo test`, `cargo build`, `cargo check`의 결과를 구조화한다. 실패한 시험과 진단은 모두 싣고 통과한 항목은 개수만 싣는다. 러너가 보고한 실패 수와 파싱한 항목 수가 다르면 결과를 만들지 않고 원문을 돌려준다.
- **`run`의 `machine_format`.** 러너의 기계용 출력 형식 인자를 실행 전에 덧붙인다. 덧붙인 인자도 가드 검사를 받고 응답의 `args`에 실린다. vitest와 pytest의 보고서는 임시 파일로 받아 읽고 지운다. 결정 기록: `docs/adr/2026-11-11-devloop-runner-guard.md`.
- **장기 실행 태스크.** `run`의 `mode: "task"`는 명령을 시작하고 식별자를 바로 돌려준다. `task` 도구로 상태를 조회하고 그 태스크만 취소한다. 상태 조회에 `wait_ms`를 주면 태스크가 끝나거나 새 실패가 나올 때까지(최대 30초) 기다렸다가 답한다. 태스크는 `tasks.timeout_ms`(기본 10분)와 전용 슬롯 `tasks.max_concurrency`(기본 2)를 쓰고, 슬롯이 차면 대기 없이 거절한다. `cargo test`와 `go test` 태스크는 실행 중에 통과·실패 수와 실패한 시험 이름을 돌려준다.
- **MCP 태스크 요청.** 호스트 설정에서 `tasks.mcp_extension`을 켜면 서버가 태스크 기능을 선언하고 `run_task` 도구를 노출한다. MCP 태스크를 지원하는 클라이언트는 `tasks/get`, `tasks/result`, `tasks/cancel`로 같은 태스크를 다룬다. MCP SDK의 experimental API를 쓰므로 기본값은 꺼짐이다.
- **`query_result` 도구.** 보관한 결과에 `select`, `where`, `sort_by`, `limit`, `aggregate`를 다시 건다. 처음 실행의 프로젝션과 무관하게 파싱한 전체 결과에 적용하고, 명령은 다시 실행하지 않는다. `row_pointers`로 돌려준 행의 원래 위치를 알려 주어 `explain_result`로 이어 갈 수 있다.
- **집계 `aggregate`.** `{ group_by?, sum?, distinct? }`로 행을 묶어 묶음마다 `count`, `sum_<필드>`, `distinct_<필드>`를 가진 행 하나를 낸다. `run`과 `query_result`에서 쓴다.
- **시험·진단 결과의 근거.** `tsc`, `mypy`, `cargo build`의 진단 필드와 `cargo test`, `go test`의 실패한 시험 이름이 원문 어느 구간에서 왔는지 `explain_result`로 조회한다.
- **출처 표시 `_origin`.** 파싱 결과가 있는 응답에 외부 문자열 필드(`external`)와 고정 값 필드(`fixed`)의 경로를 싣는다. 분류표가 없는 파서는 값의 형으로 분류하고 `basis: "value_types"`로 알린다. `fixed` 필드에 형식 밖의 값이 들어오면 `schema_violation`으로 결과를 비운다. 내장 파서는 모두 분류표가 있다. 직접 등록한 파서와 명령이 낸 JSON을 그대로 읽은 결과는 값의 형으로 분류한다.
- **실행 영수증.** 호스트 설정에서 `receipts.enabled`를 켜면 `run`이 끝날 때마다 명령, 종료 코드, 결과 요약, git 작업 공간 상태를 `~/.parism/receipts/receipts.jsonl`에 남긴다. `parism receipts check`는 `verify.commands`나 `--require`로 지정한 명령마다 통과한 최신 영수증이 있는지 판정한다(`ok`, `missing`, `failed`, `stale`, `unverifiable`, `bad_signature`). 작업 공간 상태는 작업 트리 파일의 경로와 내용으로 만들어, 통과한 내용 그대로 스테이징하거나 커밋한 뒤에도 `ok`다. `receipts.key_file`을 주면 HMAC-SHA256 서명을 붙인다.
- **git 조회 서브커맨드.** 모든 프로필에서 `reflog`, `worktree list`, `fsck`, `cat-file`, `rev-list`, `ls-tree`, `for-each-ref`, `show-ref`, `merge-base`, `name-rev`, `count-objects`, `stash list`·`show`를 실행한다. `reflog expire`·`delete`는 막는다.
- **`git -C <dir>`, `git --git-dir=<dir>`.** 앞쪽의 `-C`와 `--git-dir`을 작업 디렉터리로 옮겨 실행한다(`.git`이면 그 상위 디렉터리, bare 저장소면 그 디렉터리). 옮긴 디렉터리도 `allowed_paths` 검사를 받는다.
- **설정 항목.** `tasks`, `results`, `receipts`, `verify`. `results`, `receipts`, `verify`는 호스트 설정에서만 읽고, 프로젝트 설정의 `tasks`는 줄이는 방향만 반영한다.
- **실행 하나만 취소.** 실행기가 `AbortSignal`을 받아 그 실행의 프로세스 그룹에만 종료 신호를 보낸다. 실패 사유는 `cancelled`다.
- **`describe`의 `next_contract`.** 새 계약에서만 동작하는 옵션, 도구, 필드의 안내를 돌려준다.

### Changed

- `@modelcontextprotocol/sdk` 의존성 범위를 `~1.32.1`로 좁혔다. 태스크 요청 기능이 SDK의 experimental API에 기대므로 마이너 버전이 올라가도 자동으로 따라가지 않게 한다.

- `contract_version: "next"`의 `run` 응답은 들여쓰기 없이 직렬화한다.
- 결과 보관함은 프로젝션을 적용하기 전의 파싱 결과도 함께 보관한다. 보관 크기 한도(결과당 2MiB, 합계 32MiB)는 그 크기까지 포함해 적용한다.
- 결과 보관함의 최대 개수와 보관 시간을 `results` 설정으로 바꿀 수 있다. 기본값은 16개, 60초 그대로다.
- build 프로필의 `cargo build`, `cargo test`, `cargo check`가 대상 선택 옵션(`--lib`, `-p`, `--features` 등)과 `--message-format=json`을 받는다.
- `cargo build`, `cargo test`, `cargo check`를 기계용 형식 밖의 인자로 실행하면 `unsupported_format`과 바꿔 실행할 인자(`hint.args`)를 돌려준다. `cargo tree`의 동작은 그대로다.

### Fixed

- **검색어와 출력 형식 값의 차단 패턴 오탐.** `grep`의 검색어(첫 위치 인자, `-e`), `find`의 `-regex`, `git`의 `--format`과 `--pretty` 값에는 `block_patterns` 검사를 하지 않는다. `grep -E "BEGIN|END"`와 `git show --format="%an <%ae>"`가 `injection_pattern`으로 막히지 않는다. 정책의 `textFlags`와 `patternPositional`로 지정한다.
- **`cmd`에 명령줄 전체를 넣은 호출의 거절 안내.** `cmd: "git status"`처럼 인자를 붙여 호출하면 `command_not_allowed` 메시지가 실행 파일 이름만 `cmd`에 두고 인자는 `args`로 넘기라고 알려 준다. 첫 낱말이 허용된 명령일 때만 안내한다.
- `ss`: 출력이 크기 상한에서 잘렸을 때 잘렸다는 표시 줄을 연결 행으로 읽던 문제. 큐 길이가 숫자가 아닌 줄은 행으로 세지 않는다.
- `systeminfo`: 메모리 값에 숫자가 없으면(`N/A`) `total_memory_mb`, `available_memory_mb`가 `null`이다.

## [2.2.1] - 2026-10-29

2.2.0 은 npm 에 배포되지 않았다. 2.2.0 의 변경은 모두 이 버전에 들어 있다.

### Fixed

- 실행할 수 없는 샌드박스 바이너리(`PARISM_SANDBOX_BIN`)를 지정하면 parism 을 실행한 프로세스 그룹 전체가 SIGTERM 을 받아 종료되던 문제. spawn 이 pid 없이 돌아온 자식에게 오류가 전달되기 전에 `kill()` 을 부르면 Node 는 pid 0 으로 신호를 보낸다. 이제 pid 가 없는 자식은 보관하지 않고, pid 가 없거나 이미 끝난 자식에게는 신호를 보내지 않는다. 명령 실행기의 종료 경로도 같은 방식으로 막았다.

## [2.2.0] - 2026-10-29

### 호환성 주의

- **MCP 결과 첫 줄에 cwd 배너가 붙는다.** `run`과 `run_paged`의 텍스트 결과는 `[cwd] <실제 절대 경로>`와 빈 줄 하나로 시작한다. 텍스트를 바로 JSON으로 파싱하던 소비자는 앞의 두 줄을 빼야 한다. 결정 기록: `docs/adr/2026-10-22-mcp-cwd-banner.md`.
- **스키마 의존성이 zod 4로 바뀐다.** zod 3.x 전체가 영향받는 high 취약점(GHSA-mrhx-c7xc-m3w5)을 해소하는 수정판이 4.6.6에만 있다. 커스텀 파서는 zod 4로 스키마를 작성한다. `zod-to-json-schema` 의존성을 없애고 `exportJsonSchema`는 `z.toJSONSchema`로 만든다.

### Added

- **환경 인식.** 명령이 없어서 스폰이 실패하면(ENOENT) `failure.availability`에 설치 상태, 이 호스트에 있는 패키지 관리자 기준의 설치 명령, 같은 일을 하는 대체 명령을 싣는다. 실패에는 `failure.errorCode`가 붙는다. `describe(cmd)`는 명령이 없거나 실행 권한이 없을 때 `availability.status`를 돌려준다. 결정 기록: `docs/adr/2026-10-22-environment-awareness-layer.md`.
- **네이티브 정규식 엔진.** 사용자가 준 패턴을 쓰는 마스킹, 근거 대응표, fixture 정제를 역추적 없는 Rust 엔진(`crates/parism-regex`)으로 실행할 수 있다. Rust와 의미가 다른 패턴(`i`·`m`·`u`·`y` 플래그, 역참조, lookaround)은 TypeScript로 실행하고, 그 사실을 결과의 `regex_engine.fallbacks`에 사유와 함께 싣는다. 바이트 동일성 게이트에서 2,886건을 비교해 불일치는 0건이었다. 엔진 선택은 `PARISM_REGEX_ENGINE`, 바이너리 경로는 `PARISM_REGEX_BIN`으로 정한다. npm 배포본에는 바이너리가 없어 TypeScript 엔진으로 동작한다. 결정 기록: `docs/adr/2026-10-22-native-regex-engine.md`.
- **외부 파서 샌드박스.** 팩 디렉터리에 `parser.wasm`과 `contract.json`이 있으면 Wasmtime capability 샌드박스(`crates/parism-sandbox`)에서 실행한다. 파일과 환경 변수는 `parsers.external_capabilities`로 열어 준 것만 쓸 수 있고, 네트워크는 없다. 결정 기록: `docs/adr/2026-10-22-agent-parser-sandbox.md` 7절.

### Fixed

- 출력 마스킹을 켜면 `failure.message`도 마스킹한다. 비정상 종료 메시지에 stderr와 인자가 마스킹 없이 들어갔다.
- `json-no-raw`와 적응형 형식으로 응답에서 뺀 `stdout.raw`를 마스킹 단계가 다시 채우지 않는다.
- 기본 계약(`contract_version` 미지정)에서 `budget`으로 받은 cursor를 `fetch_result`로 이어 읽을 수 있다. 결과 식별자가 `"unretained"`로 나가고 페이지가 보관되지 않았다. 이어 읽기 페이지는 최대 16개까지 보관한다.
- pnpm이 없을 때 인자와 상관없이 `npm install`을 대체 명령으로 내지 않는다. 뜻이 같은 하위 명령(install, add, list, outdated, run, test, audit)과 옵션만 npm으로 옮긴다.
- 대체 명령은 인자까지 가드를 통과할 때만 안내한다.

### Security

- `body-parser`, `fast-uri`, `ip-address`, `qs`를 패치 버전으로 올렸다. `npm audit` 결과는 0건이다.

## [2.1.1] - 2026-10-22

이번 릴리즈는 **코드가 아니라 파이프라인**을 고친다. 런타임 동작과 공개 API는 바뀌지 않는다.

### Security — 의존성 취약점 2건 패치

- **`proxy-addr` 2.0.7 → 2.0.8** (critical). IPv4-mapped IPv6 trust subnet을 통한 IP 스푸핑(GHSA-jqcg-44mw-7w3h). `express` 를 통해 `@modelcontextprotocol/sdk` 가 끌어온 전이 의존성이었다. **이 수치는 `package-lock.json` 에 고정돼 있었다** — 로컬 `node_modules` 가 낡은 것만 문제가 아니었다. `npm ci` 로도 그대로 재현됐다.
- **`@modelcontextprotocol/sdk` 1.31.0 → 1.32.1** (high 2건 + moderate). 요청 크기 검증 중 메모리 고갈(GHSA-46jr-4wx8-v453), 다른 서비스용 토큰 수락(GHSA-rvq5-wwqv-78pq), 실험적 task의 세션 비연결(GHSA-22jm-h49p-29qw).
- **개발 의존성의 critical RCE도 함께 해소** — `vitest` 3 → 5, `@vitest/coverage-v8` 3 → 5. `tinypool` 의 worker options 프로토타입 오염 Gadget(GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr). 메이저 업그레이드였으나 1,745건 시험이 전부 통과했다. `npm audit` 결과 **0 vulnerabilities**.
- **CI에 의존성 보안 게이트 신설** (`ci.yml` 의 `audit` 잡). 프로덕션 트리는 high 이상이면 차단, 개발 트리는 critical 만 차단. 게이트가 없으면 "기억해서 고치는" 방식은 반드시 새어난다 — critical 취약점이 3개월간 lock 파일에 고정된 채 방치된 것이 그 증거였다.
- **Dependabot 설정 신설** (`.github/dependabot.yml`). 게이트는 위반을 막을 뿐 고치는 일을 하지 않는다. 런타임 의존성은 메이저 없이 묶고, 개발 의존성 메이저는 분리해 눈에 띄게 한다.
- **CodeQL 정적 분석 신설** (`.github/workflows/codeql.yml`). `npm audit` 는 **알려진** 취약점만 본다. parism 은 에이전트가 만든 명령을 실행하고 파서를 동적으로 적재하므로 실행 시점 위험이 크다.

### Fixed — stale `dist` 가 유발한 테스트 오판

- **`dist/` 가 3개월간 낡은 상태였다.** `dist/version.js` 의 `PACKAGE_VERSION` 는 `1.1.0` 이었고 `src/version.ts` 는 `2.1.0` 이었다. `dist/` 는 `.gitignore` 대상이라 git 이 추적해 주지 않는다.
- **증상** — `npm test` 가 3건을 실패시켰다. `version-sync` 시험이 `PACKAGE_VERSION = "2.1.0"` 을 찾지 못하고, `inspect` 시험이 `too many arguments for 'inspect'` 로 죽었다 — `dist` 의 `inspect` 가 단일 인자(`<command>`) 구버전이라 가변 인자(`<command...>`) 계약과 어긋났기 때문이다.
- **원인은 소스 결함이 아니었다.** `npm run build` 후 3건 모두 해소됐다. CI 는 항상 빌드 후 테스트하므로 Green 이었지만, **로컬 개발자와 에이전트는 stale `dist` 로 잘못된 실패를 진단하게 된다.**
- **재발 방지** — `pretest` / `pretest:coverage` 훅으로 테스트 전에 빌드가 자동으로 돈다. `tsconfig` 에 `incremental: true` 를 켜서 훅 비용을 낮췄다(**cold 9.4초 → warm 1.9초**).
- **배포 게이트 신설** — `publish.yml` 이 배포 직전에 **태그 · `package.json` · `dist/version.js` 의 세 버전**이 같은지 확인한다. 셋 중 하나만 올리면 조용히 어긋나고, 특히 셋째가 어긋나면 배포본이 옛말을 한다.

### Added — `parism eval` 의 시나리오 주입

- **`runEvalSuite` 가 시나리오와 설정을 받는다.** `runEvalSuite({ names?, scenarios?, configPath? })`. **`node_modules` 와 `dist` 는 이제 같아야 한다** — hook 이 보장한다.
- **왜 필요한가** — 기대값이 어긋난 경로가 시나리오에 없다면 그 경로는 검증되지 않는다. 내장 시나리오는 모두 기대와 일치하므로, 불일치가 뱉는 메시지("관측할 수 없었다", "기대와 다르다")는 아무도 지나가지 않았다. 사용자 정의 시나리오로 그 경로를 집어 확인할 수 있다.
- **판정 로직이 시험되지 않고 있었다** — `src/cli/eval.ts` 의 파일 전체 커버리지가 17.78%, **함수 커버리지가 0%** 였다. 세 판단(execution·parse·task)을 나누는 코드가 **한 번도 실행되지 않았다.** 판정 로직이 조용히 사라져도 아무도 몰랐다.
- **새 시험 파일** (`tests/cli/eval-runtime.test.ts`) — 내장 시나리오는 **불변식만** 본다(관측값의 종류, 막히면 null 인 관계, 집계의 합). "이 호스트에서 이 값이 나온다" 는 주장은 하지 않는다 — 주장이 틀리면 그건 시험이 아니라 다른 호스트의 거짓말이 된다. 정확한 값은 **사용자 정의 시나리오**로 본다. 설정을 직접 주면 허용 명령·허용 경로를 정하므로 호스트와 무관하게 결과가 정해진다.
- **커버리지** — `src/cli/eval.ts` 17.78% → **89.52%**(함수 100%), `src/cli` 디렉터리 70.44% → **93.75%**(함수 100%).

### Changed — `src/facade/engine.ts` 모듈 분리

- **`src/facade/engine.ts` 가 1,274줄에서 740줄로 줄었다.** 한 파일에 타입 정의·순수 계산·상태 있는 클래스가 뒤섞여 있어서, 어느 하나를 고치려면 1,274줄을 전부 읽어야 했다.
- **새 모듈 3개** — `src/facade/envelope.ts`(봉투를 만드는 순수 함수와 공개 타입, 193줄), `src/facade/review.ts`(재검토·근거 조립, 251줄), `src/facade/run-budget.ts`(토큰 예산 적용, 245줄).
- **방향은 한쪽으로만.** 이 세 모듈은 `ParismEngine` 을 모른다. 엔진이 이들을 부른다.
- **공개 API는 그대로다.** `ExecOptions`·`RunOptions`·`RunPagedOptions`·`ExplainResult`·`FetchResult` 의 **실체**는 옮겼지만 **import 경로**는 바꾸지 않았다 — `@nerdvana/parism/engine` 에서 꺼내던 이름이 그대로여야 한다. `dist/facade/engine.d.ts` 의 export 목록이 릴리즈 전과 **동일함**을 확인했다.
- **커버리지는 줄지 않았다** — 분리 전후 `src/facade` 집계가 84.58 / 74.18 / 90.76 / 85.98 로 **완전히 동일**하다. 동작을 바꾸지 않고 자리를 옮긴 것이다.

### Documentation — 결정 기록(ADR) 정식화

- **ADR 4편 신설 + 인덱스** (`docs/adr/`). 결정이 SPECIFICATION 산재해 있으면 맥락을 잃는다. 각 ADR 은 **기각된 대안**을 함께 둔다 — 대안 없이 결정만 남은 문서는 나중에 같은 논리를 다시 처음부터 하게 만든다.
- **가드의 4겹 방어선과 "막힌 것 ≠ 실패" 계약** — 4층(화이트리스트·인젝션 패턴·인자 제한·명령 정책), 그리고 `guard_error` 가 만들어진 이유.
- **의미 diff의 identity 규칙과 "거짓 삭제 0"** — 도메인별 identity 규칙, kubernetes uid 부재, ps PID 재사용, 그리고 왜 "못 찾았다고 새로 생긴 것이 아니다" 를 규칙으로 삼는지.
- **토큰 예산의 최종 상한 검증** — 재는 대상이 최종 payload 인 이유, 한 번만 줄이는 이유, 못 맞추면 거짓으로 참이라 하지 않는 이유.
- **Phase 2 — 에이전트 생성 파서의 샌드박스 보안 설계** — `TODOS.md` 의 선결 조건. **`node:vm` 을 기각했다.** Node.js 공식 문서가 보안 메커니즘이 아니라고 명시하고 `constructor` 체인 탈출이 알려져 있다. 진짜 경계는 **`child_process.fork` + Node.js 권한 모델(`--permission`)** 이며, 파일 쓰기·네트워크·자식 프로세스·환경 변수·네이티브 애드온은 기본 차단이다. 격리를 끄는 설정은 없다 — 격리가 없으면 거절한다.
- **`TODOS.md` 갱신** — 샌드박스 ADR 을 완료로 표시하고 "Phase 2: 구현 착수" 항목을 새로 열었다.

### Changed — 도구 체인

- `vitest` 3 → 5, `@vitest/coverage-v8` 3 → 5 (tinypool critical RCE 해소). **1,745건 시험 전부 통과**, 실행 시간 14.5초 → 14.0초.
- `eslint` 10.0.3 → 10.13.0, `typescript-eslint` 8.56.1 → 8.72.0, `@types/node` 22.19.13 → 22.20.5.

### Verified

- `npm run build` — 오류 0
- `npx tsc --noEmit` — 오류 0
- `npm run lint` — 오류 0, 경고 0
- `npm test` — 74 파일 / **1,762건 통과** (9 skip), 0 실패
- `npm run test:coverage` — statements 92.09% · branches 85.53% · functions 96.28% · lines 94.52% (임계치 80% 통과)
- `npm audit` — **0 vulnerabilities** (프로덕션·개발 전체)
- `npm ls --depth=0` — invalid 없음

### Breaking notes

없다. 공개 API·런타임 동작·CLI 계약이 바뀌지 않는다. `runEvalSuite` 의 시그니처가 바뀌었으나 이 모듈은 패키지 `exports` 맵 밖에 있어 외부에서 직접 import 할 수 없고, 내부 호출부는 한 곳(`src/cli.ts`)뿐이며 갱신했다.

### Known limitations

- `vitest` 5 의 v8 커버리지 수집은 vitest 3 보다 **엄격**하다. 같은 코드의 커버리지 수치가 낮게 나오는데 추이된 코드가 아니라 계측 범위다. `src/fixtures/run.ts`(35%)와 `src/facade/engine.ts`(79%)가 다음 커버리지 대상이다.
- `typescript` 7.0.2, `zod` 4.6.7, `commander` 15.0.0 의 메이저 업그레이드는 **이번 릴리즈에 넣지 않았다.** `zod` 4 는 `zod-to-json-schema` 3 과 호환되지 않고, 각각 별도 마이그레이션이 필요하다.

## [2.1.0] - 2026-10-05

### Added — M1 근거 조회
- **근거 조회(`contract_version: 'next'` + `explain_result`)** — 계획서 5장 M1. `run` 에 `contract_version`, `evidence`, `retain` 인자를 추가했다. `review` 는 기존 봉투 필드의 뜻을 바꾸지 않고 옆에 붙는다: `result_id`, `parser_id`, `content_hash`, `schema_version`, `source_complete`, `parse_complete`, `representation_lossless`, `privacy_transform`, `retained`, `warnings`. 완성도는 `true`/`false`/**`unknown`** 세 값을 쓴다 — 확인하지 못한 것을 거짓으로 말하지 않기 위해 `unknown` 을 도입했다.
- 필드 근거는 **마스킹된 정규 원문의 UTF-8 바이트 구간**으로 준다. 원문에 그대로 있는 값은 `verbatim`, 변환이 끼면 `derived` 로 밝히고 그 변환(`parseInt`, `trim`, `strip_tree_prefix`)을 함께 준다. 구간이 정말 그 값을 담는지 검증해 맞지 않으면 근거가 아니라 "근거 없음"으로 남긴다.
- 결과 저장은 서버 인스턴스·세션에 묶인 메모리 TTL/LRU 이다(결과당 2MiB, 합계 32MiB, 16개, 60초). **보관한 결과도 재실행하지 않는다** — 모르는 id 나 만료된 id 는 그 사실과 함께 실패를 돌려준다.
- MCP 도구 `explain_result(result_id, pointer)` 추가. `run` 에 `retain: true` 와 함께 쓸 때만 작동한다.
- `ps` 파서가 근거를 만든다(열 위치가 고정이라 정확하다). 근거는 V8 정규식 `d` 플래그로 얻은 캡처 그룹 위치에서 나온다.
- **`git status --porcelain` 파서와 근거.** 계획서 5장 근거 조회 MVP 의 두 번째. `-z` 는 경로를 가공 없이 내고 NUL 로 레코드를 나누지만, **`-z` 없이 쓰면 줄 구분 + C 스타일 이스케이프 + 따옴표**로 온다. 실측 그대로: 개행 구분 `?? "line\nbreak.txt"`, `-z` `?? line<LF>break.txt`(따옴표 없음). 두 형식을 같은 파서가 읽되 레코드 경계·경로 해석·이름 변경 표기를 나눠 처리한다. 줄 모드에서만 항목에 `quoted: true` 가 붙어 **출력이 가공되었음을 값으로 밝힌다.**
- porcelain 결과는 행 배열(`entries`)로 파싱한다. 각 항목은 `xy`(두 자리 상태), `index`, `worktree`, `path`, 이름 변경·복사 시 `orig_path`. 이름 변경 표기는 형식마다 다르다 — **새 경로가 먼저**이고 원래 경로가 뒤다: `-z` 는 다음 NUL 레코드(`RM renamed.txt<NUL>keep.txt<NUL>`), 줄 모드는 한 줄의 ` -> `(실측: `R  old.txt -> new.txt`). 경로 자체에 `' -> '` 가 들어갈 수 있어 화살표는 **따옴표 바깥에서** 찾는다(아래 A-11 참조). 스테이징 안 됨은 공백으로 오므로(`" M src/a.ts"`) 상태 문자 인식에 공백을 넣어야 한다.
- 이 형식의 근거는 **레코드 번호**를 함께 준다. 레코드가 NUL 로 나뉘므로 줄 번호가 통하지 않기 때문이다. 경로에 개행이 있어도 근거 구간이 정확하다 — 줄로 나누어 계산하면 어긋나는 자리다. 줄 모드에서 이스케이프가 풀린 경로는 근거가 원문의 **따옴표 구간**을 가리키고 `transform: 'unescape_c_quotes'` 로 그 변환을 밝힌다.
- `git` 에 `-z`, `--null`, `--branch`, `--verbose`, `-u`, `--untracked-files` 를 가드 정책에 열었다. 파서 계약이 받겠다고 안내하던 인자를 가드가 막아 안내가 거짓말이 되던 곳이다.

### Added — M2 토큰 예산
- **토큰 예산과 누락 내역(`budget`)** — 계획서 6장 M2. 큰 명령 결과를 예산 안에 받으면서 **무엇이 빠졌는지** 알 수 있다. 핵심은 "예산 때문에 사라진 정보"와 "파서 오류 때문에 사라진 정보"를 섞지 않는 것이다. `budget: { max_tokens, tokenizer, required_fields, overflow: 'page' | 'error' }`.
- 응답에 `budget` 보고(`requested`, `measured_tokens`, `tokenizer_id`, `tokenizer_version`, `budget_met`, `tokenizer_exact`, `tokenizer_scope`)와 `omission` 목록이 실린다. omission 은 `stage`('capture'|'parse'|'projection'|'budget'|'privacy')와 `reason`, `rows_total`/`rows_returned`/`rows_omitted`, `omitted_fields`, `unknown_counts`, `next_cursor` 를 구분해 담는다.
- **고정 토크나이저**(`parism/approx`)를 제품 계약으로 넣고 ID·버전·적용 범위를 결과에 노출한다. 새 런타임 의존성은 없다. `byte` 모드는 문자 수로 재 문자 단위로 정확하다. **지원하지 않는 토크나이저는 조용히 대체하지 않고 `tokenizer_unsupported` 로 거절한다** — 추정을 정확한 예산으로 포장하지 않는다. 이 약속은 parism JSON payload 에만 성립하며 전송·클라이언트·모델 내부 토큰은 포함하지 않는다(`tokenizer_scope` 에 밝힌다).
- `fetch_result(result_id, cursor, budget)` 추가 — 재실행 없이 같은 결과의 다음 페이지를 돌려준다. cursor 는 진행 규칙(스냅샷 identity·투영·정책·스키마)과 위치를 함께 묶고 서명된 형태로 실려 **클라이언트가 임의 오프셋을 조립할 수 없다**. 이미 만료·퇴출된 id 는 그 사실과 함께 거절하고 자동 재실행하지 않는다.
- 필수 필드(`required_fields`)는 예산이 빡빡해도 남는다. 파서가 선언한 행 identity 도 생략하지 않는다. **필수 필드가 없으면 조용히 일부만 내보내지 않고 명시적으로 실패한다** — 부분 성공은 조용한 손실이다.
- 예산이 최소 봉투(약 1,200 토큰)에 못 미치면 **실행 전에** `budget_too_small` 로 거절한다. 실행해 놓고 나서야 알리면 명령만 돌고 아무 값도 못 받는 결과가 된다.

### Added — M3 의미 diff
- **의미 diff(`compare_results`)** — 계획서 7장 M3. **이미 존재하는 두 결과만 비교한다.** 새 명령을 실행하지 않고, 원격에 접속하지 않고, 감시 루프를 만들지 않는다. 결과에 `comparable`, `refusals`(사유·무시한 차이), `added`, `removed`, `changed`, `unchanged_count`, `ignored_fields`, `partial`, `key_conflicts` 를 담고, 필드 변화에는 이전·현재 근거 포인터를 붙인다.
- **실행 환경 지문(fingerprint)** — `cmd`, argv 해시, 실제 작업 디렉터리, 가드 정책 해시, 파서·스키마·내용 해시, 플랫폼·선택된 도구 버전, locale, 사용자가 명시한 문맥. **지문은 세계 상태를 캡처한 인증서가 아니다** — 같은 지문이어도 그 사이 파일이 바뀌었을 수 있다.
- 비밀 유출을 막는 두 장치를 분리했다. **argv 는 해시로 식별하고 표시에는 마스킹한 값만** 쓴다. **환경 변수는 '이름'만 관찰 기록에 남기고 값은 담지 않는다** — 관찰 기록은 동일성 비교 키에 들어가지 않는다.
- 지문 호환성을 `same`/`compatible`/`unknown`/`incompatible` 네 등급으로 나눈다. OS 나 파서 버전이 달라졌다고 모든 비교를 막지 않되, **판단할 수 없으면 `unknown` 이고 strict 비교는 거절한다.**
- 행 identity 규칙: git 은 저장소 identity(실경로) + 정규 경로, 이름 변경은 확정 정보(원래 경로)가 있을 때만 연결. kubernetes 는 context/namespace/kind + `metadata.uid` 이며 **uid 없는 표 출력으로는 같은 자원이라고 말하지 않는다**(재생성된 같은 이름과 구분이 안 된다). **ps 는 PID 만을 identity 로 삼지 않고 비교를 보류한다**(PID 재사용).
- **거짓 삭제 0**: 어느 한쪽이라도 불완전하면(수집 잘림·파서 실패·표현 손실) 없는 행을 '삭제'로 단정하지 않고 `partial.withheld_reasons` 에 보류를 남긴다. identity 를 확정하지 못한 행이 있어도 '추가'나 '삭제'를 단정하지 않는다 — 못 찾았다고 새로 생긴 것이 아니다.
- 중복 identity 는 오류다. 조용히 한 행을 버리지 않는다(`duplicate_identity`).

### Added — 계획서 8장 실패를 재현하는 fixture 회귀 고리
- **fixture 매니페스트(`manifest_version` 1)** — 계획서 8장 "실패를 재현하는 parser test" 의 저장 형식. `cmd`/`args` 의 정제본, `stdout`/`stderr` 의 정제본, exit 상태, `content_hash`, parism·파서·스키마·플랫폼·도구 버전, `redactions`, 그리고 사람이 검토한 `expected`(값·실패 계약·누락·근거·완전성)를 담는다. **기대값에 `reviewed_by` 가 없으면 '계약'이 아니라 '제안' 이다** — replay 는 이를 계약 위반으로 세지 않는다. 필수로 두면 '기대값은 썼지만 아직 아무도 보지 않았다' 는 상태가 표현 불가능해져 그 상태의 fixture 가 검증에서 조용히 사라진다.
- **캡처 시 정제** — `parism capture` 가 저장하기 전에 시크릿(`ghp_`, `glpat-`, `AKIA`, `xox*-`, JWT), 홈 경로, `--token=` 류 인자 값을 가리고 **무엇을 가렸는지** `redactions` 에 남긴다. 예전에는 출력을 그대로 적어 그 파일을 이슈에 붙이는 순간 원문이 퍼졌다. 민감한 값은 형태를 남기고 값만 바꾸므로 fixture 가 조립된 것처럼 보이지 않는다. argv 는 비교 키가 사라지지 않게 옵션 이름과 **길이**를 남긴다(`--token=<redacted:12>`).
- **오프라인 replay(`parism test <dir>`)** — 저장된 stdout 만 써서(명령을 다시 실행하지 않는다) 현재 파서로 되짚고, 통과/실패가 아니라 **변화된 경로**를 돌려준다: `/evidence/entries/0/path/0/line  value  기대 9 → 실제 0`. `runFixtureTests` 와는 별개 — pack 안의 fixture 와 manifest 로 저장된 fixture 를 각자 되짚고, 판정 방식(변화 경로 목록)만 하나로 통일했다.
- **기대값을 쓰는 경로가 코드에 없다.** 되짚기는 읽기만 한다. 자동 갱신은 회귀를 숨기는 가장 싼 방법이라 막았다. 깨진 매니페스트와 매니페스트가 아닌 파일은 조용히 건너뛰지 않고 이유를 함께 보고한다.
- **근거 기대는 부분 확인이 기본이다.** 파서가 낸 포인터를 전부 적어야 통과하는 방식이면 사람이 쓸 수 없다. 적은 포인터만 확인하고, 전수 대조가 필요할 때만 `exhaustive: true` 로 켠다. 기대 span 에 적지 않은 필드는 이 fixture 가 검증하지 않는다는 뜻이다.

### Changed — 파서 팩 fixture 도 `parism test` 가 되짚는다
- `runFixtureTests`(팩 안의 `fixtures`)를 `parism test` 에 연결했다(계획서 4.5장 "runFixtureTests helper 를 CLI test 과 연결"). 매니페스트 fixture(사람이 캡처해 기대값을 적은 것)와 **한 명령**에서 함께 돌아간다 — 따로 돌리면 어느 한쪽의 회귀가 안 보인다.
- **fixture 비교를 `JSON.stringify` 동등성에서 구조적 비교로 바꿨다**(계획서 4.5장). 파서가 객체 키 순서만 바꿔도 실패로 fell 했다. 키 순서는 계약이 아니고 배열 순서는 값이다. 실패 시 **어느 경로가 달라졌는지**를 남긴다.
- 워커 격리로 등록된 팩은 팩 객체(`schema`·`fixtures`)를 메인 스레드로 가져올 수 없다. 격리를 풀어 되짚는 대신 **"되짚을 수 없다" 고 밝히고 건너뛴다** — 조용히 통과시키면 회귀 0건이라는 거짓말이 된다.

### Changed — M1 · M2 · M3
- Breaking notes: `git status --porcelain` 은 이제 **지원 형식**이므로 더 이상 `failure.hint` 의 '대안 형식 안내' 대상이 아니다. long 형식을 사람이 읽으려 할 때의 안내로만 남았다.
- Breaking notes: `ps` 파서에 `--forest` 트리 접두사 제거가 `depth` 뿐 아니라 근거에서도 드러난다(`strip_tree_prefix`).
- 근거를 요청한 경우(`evidence` 가 `none` 이 아님)에는 적응형 compact 를 켜지 않는다. compact 는 표로 접어 결과 구조를 바꾸므로 근거 포인터가 가리키는 대상이 사라진다. 근거는 '어디서 나왔나'를 묻는 요청이므로 구조 훼손을 감수하지 않는다. `format: 'compact'` 를 명시하면 그대로 압축하고, 근거가 안 만들어진 이유를 `warnings` 로 알린다.
- 결과 원문이 적응형 포맷으로 응답에서 빠져도 보관본과 `content_hash` 는 실제 출력을 가리킨다. 근거 구간이 가리키는 대상이 사라지지 않게 하는 것이 목적이다.
- Breaking notes: `git status --porcelain` 항목에 `quoted` 필드가 추가된다. 줄 모드에서만 값이 채워지며(`-z` 는 가공이 없어 `undefined`), **경로 값의 뜻은 두 모드에서 같다** — 원래 파일 이름이다. 줄 모드의 표시와 원래 이름이 다를 때 그 사실을 알려 주는 것이 이 필드의 목적이다.

### Changed — M0 안정화
- Breaking notes: `toCompact()` 는 `unknown` 대신 `CompactOutcome`(`{ ok: true, value }` | `{ ok: false, reason, message }`)을 돌린다. `parism inspect` 도 이 계약을 따른다.
- Breaking notes: 격리 실행 외부 ParserPack 의 `contract.noise`, `contract.rowLine`, `contract.acceptedValues` 는 메인 스레드에서 `RegExp` 가 아니다. `source`/`flags` 서술자로 접근하거나 워커가 계산한 줄 수(`facts`)를 써야 한다. 이전 동작을 되돌리려면 `parsers.external_isolation: "none"` 을 전역 설정에 둔다. 이 규칙은 내장 파서(43종)에 적용되지 않는다.
- Breaking notes: `DEFAULT_CONFIG.guard.secrets.output_patterns` 의 기본값 `[]` 을 제거했다. 키를 생략하면 기본 패턴 7개를 쓰고, `[]` 를 명시하면 의도적 비활화로 구별된다. 이전처럼 `[]` 를 기본값으로 두려면 설정 파일에 `output_patterns: []` 을 적어야 한다.
- `guard.secrets` 는 이제 하위 키로 병합한다. `output_redaction_enabled` 하나만 켜도 `env_patterns` 기본값이 남는다.

### Added — 정확성 게이트
- **정확성 게이트(`experiments/corpus.mjs`)** — 계획서 10장. seed 고정(`20261005`) 변형 입력을 **생성기가 기대값과 함께 만든다.** 무작위 입력에서 크래시가 안 나는 것을 파싱 정답으로 삼지 않는다(계획서가 경계한 착오). 다섯 가지를 각각 판정하고 **하나라도 깨지면 exit 1** 다: 값 보존(만든 값이 그대로 돌아왔는가), 레코드 수, 원문 범위(근거 구간이 원문 안에 있고 그 값을 담는가), 명시적 unknown(파싱될 수 없는 입력은 조용한 빈 결과가 아니라 **명시적으로 실패**하는가), 민감 문자(canary 가 새지 않는가). 두 파서(`git status --porcelain`, `ps`)를 대상으로 한다. 기본 1,200 케이스이며 5,000 · 20,000 으로 늘려도 통과한다. **게이트가 고장 난 게이트와 구별되지 않도록, 고친 결함을 되살려 게이트가 실제로 잡는지 확인했다** (이모지 결함 되살리면 192건, 화살표 결함 되살리면 14건, 각각 exit 1).

### Changed — 문서 정직성 (계획서 4.5장 "LLM 오류 0%·CFR 0%·실측 아닌 추론시간 주장을 삭제하거나 시뮬레이션이라고 명확히 고친다")
- **재현할 수 없는 수치를 문서에서 지웠다.** README·README.en 이 인용하던 `CFR 4.18% / 28.6%`(에이전트가 raw 를 직접 파싱할 때의 오독률), `CFR 0%`(parism), 설명 토큰 `61% 감소`, JSON `205%` 무거움 — 넷 모두 출처로 든 `docs/plans/2026-03-06-benchmark.md` 가 **더 이상 존재하지 않았다.** CFR 는 에이전트를 실제로 돌려야 재현되고, parism 의 CFR 은 한 번도 측정하지 않았다(사람 실험 실시 0명). **"결정론적 파서라서 실패하지 않는다" 는 추론이지 측정값이 아니다.**
- **되살릴 수 있는 것은 되살렸다.** 토큰 비용은 이 저장소에서 직접 잴 수 있으므로 지우는 대신 재측정했다 — `experiments/token-cost.mjs`. 200개 항목에서 raw 5,044 대 JSON 12,204 토큰(`+142.0%`), 500개에서 12,545 대 30,122(`+140.1%`). **README 의 205% 와 다르다** — 토크나이저가 명시되지 않았고 원본 문서가 없어 어떤 항목 집합이었는지 알 수 없다. 수치가 더 이상 문장이 아니라 **돌릴 수 있는 스크립트**가 됐다.
- **`experiments/` 를 lint 대상에 넣었다** (`eslint src tests experiments`). `.mjs` 는 순수 JavaScript 이라 `function f(x: unknown): number {}` 같은 **타입 주석이 문법 오류**인데, 검사 대상이 아니어서 **CI 가 한 번도 실행하지 않은 채 통과했다.** 실제로 두 번 물렸다. 전역 선언(`console`·`process`·`Buffer`·`structuredClone`)은 좁혀서 넣었고, 쓰지 않는 이름은 계속 `no-undef` 로 걸린다.
- **죽은 코드 12건을 제거했다** — 미사용 import 9건, 미사용 지역변수 3건. 특히 사람 실험 스크립트의 `ARMS` 상수는 **코드에 있는데 쓰이지 않았고** 실험군 이름 `A`/`B` 가 여덟 곳에 손으로 흩어져 있었다. 하나만 빠지면 한쪽 실험군이 조용히 0건이 된다. `ARMS` 를 단일 출처로 만들고, 보고서에 실험군 이름을 밝히고, 채점 시트에 모르는 실험군 값이 들어오면 **거절**하게 했다.
- **SPECIFICATION 의 깨진 문서 참조**를 표시했다(`2026-03-06-benchmark.md`).

### Fixed — 예산이 상한을 넘은 응답을 참이라 보고하던 결함 (결함 A-17, M2 의 "최종 상한 검증")
- **`budget_met: true` 가 소비자가 지불하는 비용에 대해 참이 아니었다.** 실측: `max_tokens: 1400` → `measured_tokens: 1330`, `budget_met: true` → **실제 전달 1,939 토큰(상한의 138%)**. 원인은 예산 보고와 누락 목록이 **검색이 끝난 뒤에** 붙어서, 소비자가 받는 응답이 재었던 것보다 컸기 때문이다. 계획서 M2 가 명시한 **"최종 상한 검증"** 이 아예 없었다.
- 이제 **검색 단계부터 예산 보고의 자리를 함께 재고**, 확인 단계에서 한 번 더 확인한다. 못 맞추면 `budget_met: false` 와 명시적 누락 항목으로 알린다 — 조용히 넘기지 않는다. `measured_tokens` 도 SPEC 의 정의("최종 payload 를 실제로 센 수")대로 **실제 전달 수**를 실린다. 실측: 40개 항목, 상한 5종 × format 2종 = 12케이스 전부 `measured_tokens` 와 실제 전달 수가 정확히 일치하고 `budget_met` 도 참거짓이 없다.
- **`raw` 를 넣으면 상한이 자주 안 닫힌다** — 원문이 행 수와 무관한 고정 비용이기 때문이다. `json` 은 작은 상한에서, `json-no-raw` 는 거의 모든 상한에서 닫힌다. 상한이 제어하려는 비용을 원문이 지배하면 상한은 비용 제어 수단이 아니며, 이제 그 사실을 `budget_met: false` 로 말한다.
- **행을 0개까지 줄이는 쪽은 피했다.** 처음 구현은 못 맞으면 반복해 행을 줄였는데, 줄일 때마다 누락 항목이 자라 그만큼 다시 커져 끝내 상한을 못 맞췄다(5,000 상한을 3회 시도 후에도 5,340). **못 맞추는 것보다 아무 값도 못 받는 쪽이 나쁘다** — 줄이지 않은 쪽을 그대로 두고 정직하게 알린다.
- **회귀 시험 11건**(`tests/engine/budget.test.ts`). 결함을 되살려 **10건이 실패하는 것**을 확인했다. 만들면서 저지른 실수도 남긴다 — 처음엔 빈 임시 디렉터리로 돌렸는데 가드가 **실행 디렉터리(cwd)** 를 검사해 `path_not_allowed` 로 거절했고, 시험이 조용히 조기 반환해 **아무것도 검사하지 않은 채 통과했다.** 조기 반환하는 시험은 아무것도 검사하지 않은 시험이다.
- **새 게이트 `experiments/budget-diff-gate.mjs`** — M2·M3 종료 조건(예산 정확성·값 복원·필수 필드 recall·silent-loss·거짓 삭제·대상 거절·key 충돌)을 실제로 잰다. 12종 통과, 결함 되살리면 14건 실패. **재지 않는 것을 분명히 적었다** — "순서만 변경하면 diff 0" 은 같은 명령을 두 번 돌려서는 순서만 다른 동일 내용을 만들 수 없어(단위 시험이 맡는다), 사람 실험의 `silent_loss` 는 사람이 답해야 한다(게이트는 '엔진이 omission 으로 알렸는가' 만 잰다).

### Fixed — 근거가 조용히 무너지던 결함 세 건
- **근거 구간이 인코딩된 표기를 담고 있어 검증이 통과하지 않던 결함**. `verifySpans` 의 문자열 대조가 `text.slice(start,end) === value` 였고 **transform 을 고려하지 않았다.** 그런데 구간은 인코딩된 표기를 가리킨다 — git 은 공백이 든 경로를 따옴표로 감싸므로 구간이 `"with space.ts"` 를 담고 값은 `with space.ts` 였다. 값을 지어내지는 않지만 **증명할 수 있는 근거를 버렸다.** 정확성 게이트 1,200 케이스에서 `source_kind: "none"` 으로 낮아진 구간이 **8,819건**이었다. 이제 transform 별 역변환을 알고 **정확히 같을 때만** 통과시킨다. 느슨해지는 방향이 아니다: 인코딩을 가리키는 transform 만 넣고(`trim`·`strip_tree_prefix` 는 구간이 이미 다듬어졌으므로 제외), 부분 일치를 허용하지 않으며, **모르는 변환은 통과시키지 않는다.** **계층 역전도 만들지 않았다** — C 이스케이프 코덱은 의존이 하나도 없는 순수 텍스트 변환이라 `src/engine/c-quotes.ts` 로 빼고 **파서가 엔진에서 가져가게** 했다(파서는 이미 엔진에 의존하므로 반대 방향이 자연스럽다).
- **근거 구간(바이트)을 문자 인덱스로 잘라 비 ASCII 이후가 전부 어긋나던 결함**. `evidenceToByteSpans` 는 근거를 문자 위치에서 **바이트 위치로** 바꾼다(맞다 — 근거는 사람이 원문에서 바이트로 짚는 것이다). 그런데 `verifySpans` 가 그 바이트를 문자열 인덱스로 잘랐다. 실측: `emoji-😀.ts` 가 있는 실제 git 저장소에서 **`plain.ts` 까지** 근거를 잃었다 — 앞의 이모지 10바이트가 뒤를 전부 밀었다. **"이 출력은 아스키여서 괜찮다" 는 보장도 되지 않는다.** `explain_result` 의 `quoted`(사용자에게 보여주는 근거 원문 조각)도 같은 절단을 쓰고 있었다. `sliceByBytes` 로 바이트를 문자 인덱스로 되돌린다. 순수 아스키면 표를 만들지 않고, 표는 마지막 원문 하나만 기억한다(엔진은 한 결과에 같은 원문으로 포인터를 전부 돈다).
- **마스킹 구간을 잘못된 좌표계로 옮겨 뒤쪽 근거를 삼키던 결함**. `maskWithRanges` 가 뒤 단계의 구간을 최초 좌표계로 되돌릴 때 **같은 단계의 구간에도 앞 구간의 길이 감소를 적용**했다(같은 단계는 치환 전의 같은 문자열에서 나오므로 좌표계가 같다) **부호도 반대**였다(치환이 문자를 줄였으니 최초 좌표는 더 뒤다). 실측: 참 구간 `[282,324)` 가 `[250,292)` 로 **32글자 앞당겨져** 앞 레코드의 끝·개행·**다음 레코드의 상태 두 글자**를 삼켰다. 그 레코드의 `xy` 근거가 경로 한가운데를 가리켰다. **값이 틀린 게 아니라 근거가 없는 값이라 아무도 몰랐다** — 근거를 조회해야 드러나는 종류다. 구간마다 발견 단계를 기억하고 같은 문자열에서 나온 구간끼리는 이동시키지 않는다.
- **정확성 게이트의 지표가 마스킹을 근거 약화로 세고 있었다**. 가려진 값은 검증할 수 있는 것이 아니다 — 시크릿이 `[REDACTED]` 로 바뀌었으니 물리적으로 같을 수 없다. 엔진은 이런 구간을 `masked` 로 따로 보고하므로 옳은 처리인데, 게이트는 '검증 실패' 로 세고 있었다. 갈라 세도록 바꾸고, 포인터·transform 별로갈라 세어 **총합만 세지 않게** 했다. 그 지표가 위 두 결함을 드러냈다.
- 위 셋의 종합 효과: 정확성 게이트 1,200 케이스에서 `source_kind: "none"` 으로 낮아진 구간이 **8,819건 → 0건.** 남은 177건은 전부 가려진 값이라 낮추는 것이 옳다.
- **`parism eval` 이 help 에는 있는데 실행되지 않던 결함** (계획서 4.5장 "eval 진입점 누락"). `commander` 에 등록한 명령과 `process.argv[2]` 를 **실제로 라우팅하는 목록**이 따로 관리되고 있었고 앞에만 `eval` 이 없었다. 그래서 `parism eval ...` 은 CLI 경로를 타지 않고 **MCP 서버를 띄우고 exit 0 으로 끝났다** — 사용자에게는 성공한 것처럼 보였다. 실측: 출력 0바이트·0.42초, **stdin 을 열어두면 종료하지 않는다**(exit 124, MCP 서버가 떴다는 증거), 같은 조건의 `inspect` 는 즉시 끝난다. `--help` 는 정상적으로 `eval` 을 광고하고 있었다 — help 가 거짓말을 했다. 라우팅을 `src/cli/routing.ts` 로 옮겨 단일 출처로 만들고 `eval` 을 넣었다. 앞으로 명령을 추가하며 라우팅을 잊어도 **등록된 명령과 라우팅 목록을 대조하는 시험**이 먼저 깨진다(결함 되살려 2건 실패 확인).
- **`parism eval` 이 서로 다른 세 가지를 한 비율에 섞던 결함** (계획서 4.5장 "판정을 execution/parse/task 로 분리"). 예전 판정은 `result.ok` 한 개였다. 실측으로 드러난 예: `node --version` 이 실패로 집계됐는데 실제로는 **가드가 정상적으로 막은 것**이었다(`command_not_allowed`). 명령이 안 돌았고 파싱도 없었고 과제도 없었는데 "완료율 85.7%" 의 실패 1건으로 적혔다. 더 나빴던 건 시나리오가 **호스트를 재고 있었다**는 점이다 — `retry-rate` 가 `curl -I http://localhost:9999`·`docker ps`·`kubectl get pods` 를 돌렸고, **재시도를 한 번도 세지 않았다**. 이제 세 층으로 나누어 따로 집계하고, **기대값을 세우지 않은 항목은 비율에 넣지 않는다**(모르면 안다고 적지 않는다). `retry-rate` 는 이름이 하는 일을 실제하게 고쳤다 — 빈 임시 저장소에서 결과를 보관한 뒤 새 파일을 만들고, **나중에 만든 파일이 보이면 재실행**이다. 관측이 추정에 의존하지 않는다.
- **따옴표 안의 경로를 UTF-16 코드 단위로 읽어 이모지가 깨지던 결함**. `readQuotedToken` 이 `text[i]`(코드 단위) 한 개씩 `Buffer.from(ch, "utf8")` 로 인코딩했다. 이모지는 서로게이트 쌍이라 단위 두 개이므로 각각 U+FFFD 가 됐다 — 실측 `?? "emoji-😀.ts"` → `emoji-��.ts`. **한글 같은 BMP 문자는 코드 단위 하나가 코드 포인트라 드러나지 않아 멀쩡했다** — BMP 만 보는 시험으로는 이 결함을 놓친다. 코드 포인트 단위로 읽는다. 8진 바이트 이스케이프와 개행·탭·역슬래시는 계속 정상이고, **되돌릴 수 없는 이스케이프는 `undefined` 로 거절한다.**
- **줄 모드 이름 변경에서 화살표를 경로 안에서 찾아 경로를 잘라내던 결함**. 구분자를 `lastIndexOf(" -> ")` 로 찾았다. 실제 git 출력 `R  "arrow -> here.txt" -> "new -> name.txt"` 에서 " -> " 가 **세 번** 나오고 마지막 것이 **새 경로의 따옴표 안쪽**이라, `path` 가 `name.txt"` 가 되었다(닫는 따옴표까지 값에 남는다). 오류 없이 조용히 틀린 값이었다. 따옴표 상태를 따라가며 바깥의 화살표만 센다. **이 원문은 실제 `git mv` 후 `git status --porcelain` 을 돌려 얻은 것이다** — git 은 공백이 든 경로를 항상 따옴표로 감싸므로 이런 화살표는 반드시 인용된다. `-z` 모드는 가공 없이 NUL 로만 나누므로 영향이 없었다.
- **이름 변경의 짝 레코드가 비어 있으면 `orig_path: ""` 를 지어내던 문제**. 실제 git 은 그런 출력을 내지 않지만 넣으면 **빈 문자열이 원래 경로**로 붙는다. 모른다 하면 없는 것이지 빈 문자열이 아니다. 빈 레코드는 짝으로 받지 않는다.
- **스캐폴드가 컴파일되지 않는 결함**. `parism init-parser` 가 만드는 코드는 `import type { ParserPack, ParseContext } from "@nerdvana/parism"` 라고 적지만 루트 모듈이 **아무것도 내보내지 않았다** — CLI/MCP 실행 진입점이기 때문이다. tarball 을 설치해 스캐폴드를 타입 검사하면 `has no exported member 'ParserPack'` 로 실패했다(실측). 5분짜리 안내가 처음부터 컴파일되지 않는 코드를 내놓는 셈이었다. 공개 타입을 루트에서 타입 전용으로 다시 내보낸다 — **런타임에 지워지므로 비용이 없다.** 값(함수·상수)은 내보내지 않는다. 루트는 실행 파일이지 라이브러리 입구가 아니다.
- **스캐폴드가 컴파일에 필요한 두 조건을 말하지 않던 결함**. 버전 없이 `npm install zod` 하면 **4** 가 깔리고, 프로젝트가 CommonJS 면 ESM 전용 패키지를 못 쓴다. 그대로 두면 두 가지 오류가 난다. `init-parser` 가 이제 `README.md` 를 함께 만들고 그 안에 조건을 적는다.
- **명령 문자열의 인용 한계를 말하지 않던 문제**. `parism inspect 'echo "hello   world"'` 는 공백으로 나눈 뒤 따옴표를 **문자 그대로** 자식에게 넘긴다(실측: 출력이 `"hello world"` 로 따옴표를 달고 나온다). 이제 인자를 따로 주면 **argv 모드**로 그대로 전달하고, 한 토큰에 공백이 있으면 문자열 모드임을 먼저 알린다(계획서 4.5장).
- **저장소가 기록한 크기가 실제 보관본의 2.6배를 과소 보고하던 결함(M1)**. 엔진이 저장소에 건네는 `bytes` 가 원문과 본문만 세고 **근거 맵을 아예 세지 않았다.** 근거는 값 자체를 함께 담기 때문에 실제 보관본에서 가장 큰 구성요소다. 결과는 문서에 적힌 한도가 거짓말을 하는 것이었다 — 실측: 3,200행 `git status` 결과가 1.58MiB 로 기록되어(한도 2MiB 안) `retained=true` 로 보관되었지만 실제 점유는 **4.11MiB, 한도의 두 배**였다. 지금은 올바르게 거절된다. 한도를 세는 비용이 한도를 넘게 만들지 않도록, 상한을 넘는 순간 계산을 멈춘다(이미 거절이라는 결론이 났으므로 그 이상 정확한 값은 쓸 곳이 없다).
- **토큰 예산이 행 수에 대해 이차로 늘던 결함(M2)**. `applyBudget` 의 이분 탐색이 찾은 행 수를 버리고 전체 행에서 한 행씩 덜며 payload 를 다시 재서 O(n log n) 이 O(n²) 으로 무너졌다. 계측 호출 횟수를 직접 세어 확정했다(2,000행에서 2,012회 — 로그 탐색으로는 11회면 충분). 2,000행에서 **7,959ms → 67ms**. 답은 같고 비용만 줄었다(전 시험 1,399건 동일 통과).
- **근거 구간 변환이 포인터마다 원문 전체를 다시 훑던 결함(M1)**. `evidenceToByteSpans` 가 반복문 안에서 줄 시작 위치 표를 다시 만들어 O(포인터 × 원문 길이) 이었다. 근거·보관 조합에서 1,937ms → **322ms**, on 전체 1,227ms → **487ms**. 근거만 켜면 149ms, 보관만 켜면 93ms 였던 것과 대비해 조합별로 지목했다.
- **호출되지 않던 `toFieldEvidence` 와 `toByteSpan` 제거.** 어느 곳에서도 쓰이지 않는 죽은 코드였고, `toFieldEvidence` 는 근거를 내는 유일한 파서(`git status`)가 쓰는 `line=0` 규약도 처리하지 못했다.
- `parism test` 가 `"not yet implemented"` 을 찍고 exit 1 이던 스텁이었다. 계획서 8장 "CLI 를 닫힌 회귀 고리로 만든다" 가 열려 있었다. capture → 정제된 fixture → replay → 변화 경로 보고로 닫았다.
- **마스킹이 근거 구간을 어긋나게 만들 수 있던 문제**를 미리 막았다. 근거 바이트 오프셋은 마스킹된 정규 원문 기준이라 마스킹 전 위치를 그대로 쓰면 어긋난다. 마스킹 전후 대응표(`src/engine/mask-map.ts`)를 만들어 정확히 옮기고, 가려진 구간 안의 값은 치환 토큰을 가리키며 `masked` 로 드러난다.
- `ps` 근거의 숫자 대조를 문자열이 아니라 수치로 하였다. `"0.0"` 과 `0`, `"1.20"` 과 `1.2` 처럼 표기가 달라도 값이 같으면 근거다. 문자열 비교로는 같은 값을 다른 값으로 판단해 근거를 버리고 있었다.
- **외부 ParserPack 계약 정규식이 서버 스레드에서 실행되던 결함(서버 정지 위험)**. 워커가 보낸 `noise`/`rowLine`/`acceptedValues` 의 `RegExp` 를 메인 스레드가 그대로 만들어 실행해, 외부 팩이 선언한 재귀 역추적 패턴 하나(소스 `^(a+)+b$`)이 워커 시간 상한 500ms 를 무시하고 서버 스레드를 90초 넘게 막았다(실측: 40자 입력에서 호출이 종료되지 않음). 이제 계약 정규식은 워커 안에서만 실행한다. `noise`/`rowLine` 은 원문 줄 분류를, `acceptedValues` 는 플래그 값 판정을 워커가 수행해 줄 수와 참/거짓만 돌려준다. 메인 스레드에는 `{ __parism_regex__: { source, flags } }` 서술자만 전달된다. 판정 결과가 없으면 형식을 거절한다(검증 없는 통과를 막는다). 같은 실측 입력은 이제 상한에 걸려 `parser_exception` 으로 끝나고, 메인 스레드는 0.99ms 안에 다른 요청에 응답한다.
- **리댁션을 켜도 기본 패턴이 적용되지 않던 결함**. 설정 로더가 `guard.secrets.output_patterns` 기본값을 `[]` 로 만들어, 사용자가 패턴을 생략하면 "값이 없다"는 뜻이 아니라 "의도적으로 비활성"이 되어 기본 패턴 7개가 전혀 쓰이지 않았다. 합성 비밀 5종(sk-, ghp_, AKIA, xoxb-, glpat-)이 모두 그대로 반환됐다. 기본값을 두지 않게 바꿔 이제 생략하면 기본 패턴을 쓰고, `[]` 를 명시하면 의도적 비활화로 구별된다. SPECIFICATION이 원래 문서화하던 계약("`undefined` 이면 7개 DEFAULT 패턴, `[]` 이면 레덕션 비활성")에 코드가 맞지 않았다.
- **`guard.secrets` 를 하위 키로 병합하지 않아 기본값이 조용히 사라지던 결함**. `output_redaction_enabled` 하나만 켜면 `secrets` 객체가 통째로 갈아끼워져 `env_patterns` 기본값 6개가 사라지고, 자식 프로세스 환경 변수 시크릿 제거가 통째로 꺼졌다. 이제 `env_patterns`와 `output_patterns`는 사용자가 명시한 값만 덮어쓴다.
- **compact 가 값을 조용히 잃고 있던 결함**. 중첩 배열을 구분자 문자열로 이어 붙여 `["a|b","c"]`와 `["a","b","c"]`가 모두 `"a|b|c"` 가 되었고(복원 불가), 배열 안의 `null`은 문자열 `"null"` 이 되고 객체는 `"[object Object]"` 이 되었다.
- **compact 가 프로세스 예외를 내던 결함**. 객체 뒤에 `null` 이 섞인 행 배열(예: 49개 객체 + `null`)에서 `TypeError: Cannot read properties of null` 로 죽었고, 순환 참조와 `BigInt` 값도 `TypeError` 를 냈다. 헤더가 하는 포맷 변환이 실행 전체를 중단시킬 수 있었다. 이제 `toCompact` 는 예외를 내지 않고 `CompactOutcome` 을 돌리며, 값이 섞인 배열은 압축하지 않고 그대로 두고, 순환/`BigInt`/깊이 64 초과 는 `representation_not_lossless` 로 보고한다. 엔진은 그 경우 압축을 적용하지 않고 원형 JSON 과 `stdout.raw` 를 모두 남긴다.
- **compact 가 첫 항목만 보고 형식을 정하던 결함**. `[{a:1},"str"]` 에서 두 번째 행이 `[null]` 이 되어 조용히 사라졌다. 이제 모든 행의 유형을 확인하고, 섞여 있으면 그 배열을 압축하지 않는다.
- **`find`/`du` 가 파일명 끝의 공백을 지우던 결함**. 줄 구분자로 나눈 뒤 경로에 `trim()` 을 적용해 `report ` 가 `report` 로, `dir /inner  ` 가 `dir /inner` 로 바뀌었다 — 다른 경로로 오인될 수 있는 손실이었다. `find -print0` 경로는 원래 정확했으나 줄바꿈 경로가 아니었다. 이제 두 경로가 같은 값을 낸다.
- **`kubectl get pods` 의 RESTARTS 열 밀림**. 재시작 횟수가 0이 아니면 kubectl 이 `2 (5d ago)` 처럼 괄호 표기를 RESTARTS 뒤에 붙이는데, 이를 한 열로 세어 `age: "(5d"`, `ip: "ago)"`, `node: "8d"` 로 읽었다. 닫는 괄호까지를 RESTARTS 값으로 묶고 그 다음 칸을 AGE 로 읽으며, 괄호 표기를 `last_restart` 로도 보존한다.
- **`git status --porcelain` 에 `-z` 없이 주면 모든 항목이 하나로 뭉치던 결함**. NUL 레코드 전용 파서가 줄 구분 출력을 통째로 한 레코드로 읽었다. 실측: 미추적 파일 4개 + 수정한 파일 1개 + 이름 변경 1건(6건)이 **항목 하나로** 합쳐지고 `path` 에 개행과 ` -> ` 표기가 그대로 남았다. `-z` 여부를 판별해 레코드 경계(NUL vs 개행)·경로 해석(가공 없음 vs C 이스케이프 해제)·이름 변경 표기(다음 레코드 vs ` -> `)를 나눠 처리한다. 두 형식의 항목 수와 경로 집합이 같은지 실제 저장소로 대조했다.

### Fixed
- **레지스트리 크기 시험이 아무것도 검사하지 않던 문제**. `tests/parsers/registry.test.ts` 의 "44개 내장 파서" 시험은 각 명령에 대해 `expect(registry.parse(cmd, [], "")).toBeDefined()` 만 확인했다. 그런데 `parse()` 는 **파서가 등록되지 않은 명령어에도** `{ parsed: null }` 이라는 객체를 돌려준다(실측: 존재하지 않는 명령어 → `{"parsed":null}`). 따라서 **파서가 하나도 없어도 전부 통과하는 시험이었다.** 등록 여부·크기·대조군(미등록 명령어가 등록되어 있지 않음)을 보도록 바꿨다. **변이로 확인했다** — `register("ss", …)` 한 줄을 주석 처리하니 `42 ≠ 43` 으로 깨졌다.
- **`parism capture` 가 "저장했다" 고 말하면서 저장하지 않던 결함 (결함 A-18)**. `--output` 기본값이 **문자열** `"~/.parism/fixtures"` 였다. 셸이 아니라 Node 라서 `~` 가 전개되지 않아, fixture 가 **작업 디렉터리 안의 `~` 폴더**에 쓰이고 exit 0 이었다. 메시지가 집 경로처럼 보여 사용자는 저장됐다고 믿었고, README 가 안내하는 다음 단계 `parism test ~/.parism/fixtures` 는 그 파일을 찾지 못했다 — **회귀 고리가 처음부터 연결돼 있지 않았다.** 기본값을 실제 경로로 계산하고(`defaultFixturesDir()`), `--output '~/x'` 도 펼치도록(`expandTilde()`) 메시지에 **펼친 경로**를 그대로 찍는다. 회귀 시험 6건(`tests/cli/capture-home-dir.test.ts`) — `createCli()` 를 실제로 실행해 cwd 를 바꿔 두고 관측한다. `captureCommand()` 를 직접 부르는 시험으로는 잡히지 않는다. **결함을 되살려 6건 중 2건이 실패하는 것을 확인했다.**

### Documentation
- **문서 전면 재작성 (README.md · README.en.md)**. 외부에서 읽는 문서인 두 README 에 있던 내부 개발 서술(과거 수치를 지운 이야기, 계획서 장 번호, "실제로 그랬다" 류 메모, 자기 참조)을 걷어내고, 무엇인지 · 왜 필요한가 · 무엇이 달라지는가 · 어떻게 쓰는가 순서로 다시 짰다. 영어판은 한국어판 정稿를 그대로 미러링한다.
  - **근거 조회가 두 벌로 서술되던 것을 하나로 통합**했다(`run` 파라미터 표와 별도 절이 같은 내용을 반복).
  - **43종 명령어 표로 축약**했다. 필드 단위 상세는 `describe({ cmd })` 와 SPECIFICATION §3.2 가 담당한다. 44줄짜리 파서 필드 나열을 지웠다.
  - 파서가 없는 경우·형식 밖 인자·네이티브 JSON 패스스루를 한 곳에 모았다. 실패 값 네 가지(`parser_exception` / `schema_violation` / `unsupported_format` / `unrecognized_output`)를 표로 확정했다.
  - 마이그레이션·설정·커스텀 파서 절에서 버전 이력 서술과 내부 구현 이름을 걷어내고, 지금 필요한 사실만 남겼다.
- **"44종" 이 사실이 아니었다.** `registry.parsers.size` 를 재서 **43** 이다. 커밋을 거슬러 올라가도 v0.3(e5b8152) 시점에 이미 43이었다 — 44라는 수는 한 번도 사실이 아니었다. SPECIFICATION 3곳과 CHANGELOG 1곳을 43으로 고쳤다.
- **명령어 지원 표의 허용 표시가 틀렸다.** `pnpm list` 를 기본 허용(O)으로 적었으나 실측 `command_not_allowed` 이다 — `pnpm` 은 `allowed_commands` 에 직접 넣어야 한다. `yarn list` 도 마찬가지이며 추가로 build 프로필이 필요하다. 실행해 확인했다(허용 목록에 `pnpm` 을 넣자 가드를 통과했다 — 이후 실행 자체는 이 호스트에 pnpm 이 없어 `spawn ENOENT`).
- **투영 효과 96% 수치가 재현되지 않았다.** README 의 "500개 항목에 `select`+`limit` 이 응답 토큰을 96% 줄인다(28,609 → 1,066, gpt-tokenizer)"는 출처 스크립트가 없었다. `experiments/token-cost.mjs` 에 해당 측정을 추가해 다시 쟀고 **97.6%(30,122 → 725, `parism/approx`)** 이 나왔다 — 같은 스크립트 안에서 재현된다. 앞의 raw/JSON 수치와 비교 대상이 다르다(둘 다 parism 응답이고 차이는 투영이 만든다)고 출력에 명시했다.
- **죽은 링크를 걷어냈다.** SPECIFICATION 의 각주 4개와 참고 자료 링크 5개, 총 9개가 저장소에 없는 파일(`docs/plans/2026-03-*` 4개와 `Requirements.md`)을 가리키고 있었다. 존재하는 문서만 남겼다.

### Breaking notes
- **`parism capture` 가 쓰는 fixture JSON 형식이 바뀌었다.** 최상위 `command`/`args`/`exitCode` 대신 매니페스트가 된다: `tool.command`, `tool.args`, `exit.code`, `stdout`, `stderr`, `captured_at`, 그리고 `manifest_version`·`id`·`content_hash`·`versions`·`redactions` 이 추가된다. 예전 파일에는 형식 버전을 표시할 방법이 없어 조용히 깨졌다. 이제 `parism test` 가 형식이 다른 파일을 통과시키지 않고 그 사실을 보고한다. 읽고 있던 코드가 있으면 `fixture.command` → `fixture.tool.command`, `fixture.exitCode` → `fixture.exit.code` 로 바꾸면 된다. 파일 이름도 `${cmd}-${timestamp}.json` 에서 명령어를 slug 처리한 `${slug(cmd)}-${timestamp}.json` 으로 바뀐다.

### Verified
- **경쟁 도구 비교(RT / jc / Nushell)** — 계획서 10장. 이전까지 "도구가 이 호스트에 없어 미실측" 이었으나 **jc 1.26.0 과 nushell 0.116.1 을 실제로 설치해 측정했다.** 실험 A 와 동일 fixture·동일 질문(`.ts` + 2,048B 초과 중 큰 순 3개)에서: nushell 이 한 파이프라인으로 조건·정렬·상위 3개를 끝내고 가장 작은 관련 출력(307B)과 정확한 순서를 냈다. **parism 은 이기지 못했다.** 조합해 순서까지 맞추면 13.2ms / 190B 다. jc 는 `jc --find` 가 `path`·`node` 만 주고 **크기가 없어** '큰 순' 을 낼 수 없으며(직접 부르면 빈 배열, stdin 으로 먹여야 파싱됨) 이를 실패가 아니라 **'측정 불가'** 로 적었다 — 계획서의 "지원 범위가 다른 도구에 억지로 실패를 부여하지 않는다" 규칙. RT 는 **어떤 도구인지 특정하지 못해 비교에서 뺐다** — 추측으로 다른 도구를 대신 넣지 않는다. 또한 이 과제에서 parism 에도 필드 근거가 없고(`find` 는 근거 파서가 아님) 그 사실을 `review` 경고로 알린다는 것을 `explain_result` 로 되짚어 확인했다. 근거 열은 선언이 아니라 실측이다.
- **사람 실험(5~8명) 절차와 도구** — 계획서 10장의 남은 절반. `experiments/human-study/` 에 30과제(6묶음 × 5), 절차서, 채점 시트, 분석 스크립트를 놓았다. **실시된 사람은 0명이고 채점 시트는 빈 템플릿이다** — 절차만 있고 결과는 없다. 설계 요지: 기계 채점(`correct`·`wrong_kind`)과 사람 채점(`attempts`·`verify_seconds`·`gave_up`)을 분리하고, 오답보다 무거운 실패(`fabricated_evidence`·`silent_loss`)를 따로 세며, 거절 사유 4종을 각각 별도 과제로 둔다. 분석은 유의성 검정을 하지 않고(5~8명으로 불가) 판정하지 않는다. n<5면 구간을 내지 않고, 평균 대신 중앙값·p90 을 쓴다. 헤더가 없는 채점 시트는 열이 밀려 엉뚱한 숫자를 내므로 막고 종료한다.
- **성능 게이트(`experiments/perf-gate.mjs`)** — 계획서 10장. 같은 커밋 안에서 `off`(새 인자 없음)와 `on`(근거+예산+보관)을 1KB/100KB/1MB × concurrency 1/4/16 으로 재고 on 이 기존 경로에 추가한 비용을 공개했다. 필드 근거를 실제로 내는 파서가 `git status`·`ps` 뿐이라 `ls -l` 과 `git status --porcelain` 을 나란히 재었다(한쪽만 재면 근거 구축 비용이 빠져 결론이 거짓이 된다). 실측: 소량이면 on 추가 비용이 3~6% 안이지만 100KB 를 넘으면 p50 +58~276%, 1MB 에서는 +132~548%(conc 16, `ls` 기준 throughput −87.1%). **10% 목표는 규모가 크면 크게 어긋난다 — 이 표는 초기 예산을 대체하지 않는다.** 이전 릴리스 대비 '기능 off 회귀 없음' 판정은 하지 않는다(빌드 차이와 코드 차이를 분리할 수 없다). 워커 CPU 는 외부 ParserPack 이 없어 **측정하지 않았다**. 전체 표와 판독법은 `experiments/README.md` 부록 G.
- **성능 게이트가 잡은 이차 비용 2건**(A-7·A-8) — 값을 정확히 냈지만 규모에서 무너졌다. 예산 7,959ms → 67ms(2,000행), 근거 1,937ms → 322ms(1MB). 수정 후 `git` 1MB conc16 의 on 추가 비용은 +2,105% 에서 +328.9% 로 내려갔지만 10% 목표에는 여전히 멀다.
- **tarball 소비 smoke test** — `npm pack` 한 tarball 을 클린 디렉터리에 설치하고 **설치본만** import 해서 12개 항목 31개 검사를 돌렸다. 통과: bin 버전, 환경변수·설정 파일의 `allowed_paths` 반영, 리댁션 켬/끔 양쪽 계약, porcelain 두 형식의 경로 집합 일치, `-z` 근거 바이트 구간이 원문을 정확히 가리킴, 근거 구간이 원문 범위 안, 수집 절단 시 `review` 가 근거 범위를 알림, 잘못된 포인터 거절, 예산 상한 준수, 미지원 토크나이저 실행 전 거절, 120행을 이어 읽기로 누락·중복 없이 복원, 위조 cursor 거절, 동일 fixture diff 0, 스테이징 전환이 그 행만 변경, 보관 안 된 결과 거절(재실행 없음), 외부 팩 격리가 메인 스레드를 장악하지 않음(13ms), `contract_version` 생략 시 새 필드 없음, 기존 봉투 필드 유지, 허용 밖 cwd·명령 거절.
- 발견(패키지 결함이 아니라 사용 방식): `createEngine({ configPath })` 는 다층 설정 대신 `loadConfig` 단일 층을 쓴다. 그래서 `PARISM_ALLOWED_PATHS` 같은 **환경변수 레이어가 반영되지 않는다** — 허용 경로를 설정 파일에 직접 적어야 한다. 기본 `allowed_paths` 는 프로세스 cwd 이므로 임시 디렉터리에서 시험하려면 명시적으로 지정해야 한다.
- 발견(사용자 놀람 여부): `package.json` 의 `exports` 맵에 `./package.json` 과 `require` 조건이 없다. ESM 전용 패키지이므로 `require` 해석이 막히는 것은 의도된 것으로 보고 **보고만 한다**(패키징 결함으로 단정하지 않음). 다만 소비자가 버전 확인을 위해 `require.resolve('@nerdvana/parism/package.json')` 을 쓰는 패턴은 막힌다.
- 회귀 시험 10건 추가(`tests/parsers/git-status-porcelain.test.ts`), 전체 시험 **59 파일 / 1,392 통과 / 9 생략**, `tsc --noEmit`·`eslint`(경고 0)·`npm run build` 통과.
- **실험 A·B 하네스**(계획서 10장) — `experiments/`에 기계 채점 가능한 부분을 구현해 실행했다. A 19항목·B 21항목 전부 통과. fixture 는 고정 시드로 재현된다. `experiments/README.md` 에 측정한 것과 **측정하지 않은 것**(사람의 판단·확인 시간·토큰 절감률·경쟁 도구 비교)을 구분해 적었다.
  - A: 조건 만족 37건에서 정답 recall 3/3, 근거 구간이 원문을 정확히 가리킴(불일치 0), 최종 payload 898/1400, 근사치임을 `tokenizer_exact: false` 로 밝힘.
  - B: `git status` 는 `?? c.txt → A  c.txt`(새로 생긴 이상)와 `" M b.txt → M  b.txt"`(해결된 이상)를 `changed` 로 잡고 양쪽 근거 포인터를 붙인다. 단순 JSON 비교는 같은 109자를 1줄 어긋난 것으로 보인다.
  - B: `kubectl get pods` 표에는 `metadata.uid` 가 없어 **`comparable: false` 로 보류한다.** 사람이 보면 CrashLoopBackOff(재시작 0→7)가 바로 보이지만, parism 은 그걸 비교로 말하지 않는다 — 재생성된 같은 이름과 구분이 안 되므로 확언할 근거가 없다.
- **harness 자체가 잡은 제품 결함 3건**(모두 실제 저장소·원문과 대조하다 드러남).
- **`retain: false` 로 발급한 id 의 거절 사유가 `unknown_id` 였다.** `not_retained`(처음부터 보관하지 않음)과 `unknown_id`(이 세션이 모르는 id)는 원인이 다른데 타입에 `not_retained` 이 선언돼 있고도 어디서도 나오지 않았다. `ResultStore.markNotRetained()` 로 그 사실을 기록하고 두 사유를 구분한다. 회귀 시험 3건.
- **git 행 identity 가 프로세스 cwd 에 의존했다.** `normalizePath` 가 `resolve(value)` 를 써 저장소 identity 가 넘어와도 쓰이지 않았다. 같은 저장소의 같은 파일이 실행 위치마다 다른 key 를 갖는다. 저장소 기준으로 정규화했다. 회귀 시험 2건.
- **`comparable` 이 항상 `true` 였고 `key_conflicts` 는 항상 빈 배열이었다.** identity 를 확정하지 못한 행이 있어 보류 사유를 남기면서 "비교가 성립했다"고 동시에 말했고, 중복 identity 를 찾아놓고 결과를 버렸다. 둘 다 고쳤다. 회귀 시험 2건.
- `CompareRowResult` 에 `label` 추가. `key` 는 `저장소identity<NUL>경로` 형식이라 사람이 읽을 수 없었고, 무엇이 변했는지 말하려면 이름이 보여야 한다. `key` 는 비교·대조용으로 그대로 둔다.
- 발견(하네스 작성 중): `git status --porcelain` 은 경로순으로 정렬해 **같은 파일 집합으로는 출력 순서를 뒤집을 수 없다.** 계획서가 "순서 변화와 잘린 결과를 섞어"라 한 그 부분은 이 도메인에서 성립하지 않는다. 하네스는 "목록이 1건 늘어남"으로 그 자리를 대신 채우고 그 사실을 주석에 남겼다.
- 발견(실행 환경, 제품 결함 아님): 소스를 tsx 로 직접 실행하면 이 호스트에서 `spawn(detached=true)` 가 ENOENT 를 내 모든 명령이 `spawn_failed` 가 된다. `dist` 는 같은 인자로 정상이다. 실험이 제품에 대한 측정치가 되려면 `npm run build` 후 `dist` 를 재야 한다.
- 회귀 시험 7건 추가(`tests/engine/compare.test.ts`, `tests/engine/result-store.test.ts`, `tests/engine/evidence.test.ts`), 전체 시험 **59 파일 / 1,398 통과 / 9 생략**.
- **60초 데모**(계획서 11장) — `experiments/demo-60s.mjs`. 세 장면(예산→근거→이어 읽기)을 실제로 돌려 README 첫 화면에 실측값을 넣었다. **약속이 아니라 측정값**이며 고정 시드로 재현된다.
  - 장면 1: 200행 중 87행 표시, 119행 생략, measured 18355/20000, 파싱 오류 0건. 표시한 수·뺀 수·이유·파싱 실패가 각각 다른 필드로 분리된다.
  - 장면 2: `git status --porcelain` 은 `byte[3,13) = "changed.ts"` 를 준다. `ls` 는 필드 근거가 없는데 `source_kind: "none"` 으로 **"근거 없음"** 이라고 말한다.
  - 장면 3: 이어 읽기 1회로 206행 전부 복원(중복 0), 명령 실행 횟수 여전히 1회. 그 뒤 `unknown_id` 와 `not_retained` 을 구분해 거절하고 재실행하지 않는다.
  - 같은 87행을 원문까지 받으면 18,355 토큰, 필수 필드만 받으면 1,266 토큰. 2,000 토큰 예산에서는 실측 0행(원문만으로 상한 초과), 20,000 토큰에서는 138행.
- **한 행도 담지 못해 예산을 넘었을 때 그 사실을 밝히지 않던 결함.** 실측: 206행 fixture 에 2,000 토큰 예산을 걸면 0행이 나오는데 최종 payload 는 5,396 토큰이었다. 넘은 것은 행이 아니라 **raw 원문**인데, omission 에 그 사실이 없어 '0행을 내보내면서 왜 5천 토큰인지' 알 수 없었다. 이제 `no row fits the budget ... the remaining N tokens are the response envelope and raw output, not rows` 로 밝힌다. 회귀 시험 1건.

## [2.0.2] - 2026-10-03

### Added
- 파서 계약의 형식 선언: `acceptedFlags`(출력 형식을 검증한 플래그와 값 방식 `bool`, `value`, `attached`), `acceptedValues`(플래그 값 패턴), `acceptedPositionals`(`min`, `max`, `pattern`), `requiredFlags`(하나 이상 필요), `exclusiveFlags`(하나까지만), `leadingFlags`(서브커맨드 앞 전역 옵션), `subcommands`(서브커맨드별 계약, 빈 문자열 키는 서브커맨드 없는 실행), `plusFlags`, `singleDashLong`. 선언 밖의 인자는 파서를 실행하지 않고 `parse_error.reason = "unsupported_format"`이며 메시지에 원인 인자를 밝힌다. raw와 native JSON 폴백은 그대로다. `supports(args)`는 선언 검사를 통과한 뒤 추가로 적용하는 선택 규칙으로 남는다. `ParserPack`도 같은 필드를 쓴다(`ParserPack`이 `ParserContract`를 확장한다).
- 출력 계약 필드 `rowsKey`(데이터 줄마다 행 하나를 담는 배열의 키), `rowLine`(행이 되는 데이터 줄 패턴), `rowFields`(행 필드 이름 목록), `nulRecords`(행이 NUL로 끝남), `blankRecords`(빈 줄과 공백만 있는 줄도 행, `grep`), `outputFlags`(인자에 있으면 출력 모양 필드를 덧씌우는 플래그 표, 예: `find -print0`, `du -0`, `grep -Z`, `wc --total=only`). `contractFor(cmd, args)`는 `outputFlags`까지 반영한다.
- 파서 불변식 모듈 `src/parsers/invariants.ts`: `checkInvariants(parsed, raw, contract)`가 조용한 빈 결과(`silent_empty`), 행 수와 데이터 줄 수 불일치(`row_count`), 유한하지 않은 숫자(`non_finite`), 스키마 밖 필드(`field_names`)를 위반 목록으로 돌려준다. `countDataLines`, `countRowLines`도 내보낸다. 런타임에는 기존 `unrecognized_output` 판정만 이 모듈을 쓴다.
- `failure.hint = { args, reason }`와 `stdout.parse_error.hint`: `unsupported_format`일 때 같은 정보를 내장 파서나 native JSON 폴백이 처리하는 형식으로 얻는 인자를 안내한다. 예: `uname -r` → `-a`, `ls -lh` → `-l`, `git status -s` → `status`, `git status -s --ignored` → `status --ignored`, `git log --oneline --graph` → `log --format=%h %s`, `git log -n 3` → `log -n 3 --format=%h%x09%an%x09%aI%x09%s`(작성자와 작성 시각 포함), `git branch` → `branch -v`, `journalctl -o json -n 5` → `-n 5 -o short-iso`, `free --tera` → `-b`, `docker ps -q` → `ps`, `kubectl get pods -o yaml` → `get pods -o json`, `gh issue list` → `--json` 필드 추가, `npm ls --parseable` → `ls --json`, `git log --oneline --decorate` → `log --oneline --decorate=full`, `git diff --stat HEAD~1`(`--name-only`, `--name-status`, `--numstat` 등) → `diff HEAD~1`, `git branch --show-current` → `branch -v`, `grep -r x .` → `-n -r x .`, `ps -e`(`-A`, `ax`, aux에 있는 열만 고른 `-eo`) → `aux`, `systemctl status cron`(`is-active`, `is-failed`) → `list-units --all cron.service`. 같은 정보를 얻을 인자가 없으면 hint가 없다(`ps -ef`, `ps -eo pid,ppid`, `systemctl is-enabled`). 안내 인자는 readonly 기본 정책을 통과한다.
- `ParserRegistry.contractFor(cmd, args)`(서브커맨드를 반영한 유효 계약)와 `ParserRegistry.parseWithFallback(...)`(native JSON 폴백까지 적용한 결과, 엔진이 쓰는 경로).
- `UnrecognizedOutputError`(`src/parsers/registry.ts`): 파서가 값을 얻을 수 없거나 줄 해석이 모호할 때 던지면 레지스트리가 `parse_error.reason = "unrecognized_output"`으로 보고한다(`parser_exception`이 아니다).
- 내장 파서의 선택 출력 필드(해당 형식일 때만 나타난다): `ls`의 `directory`, `stat`의 `link_target`과 `files[]`, `du`의 `modified_at`, `df`의 `type`, `size`, `block_size`, `ps`의 `depth`, `curl -I`의 `header_values`와 `history`, `grep`의 `byte_offset`과 `context`, `git status`의 `renamed`, `ignored`, `unmerged`, `detached`, `detached_at`, `git log`의 `refs`와 `author`, `date`(`--format=%h%x09%an%x09%aI%x09%s`), `dig`의 `queries`(쿼리가 여럿일 때 응답마다의 결과), `wc --total=only`의 `total`, 개수 플래그가 없거나 여럿인 `wc`의 `lines`, `words`, `chars`, `bytes`, `max_line_length`, `git diff`의 `files[].status`, `old_path`, `binary`, `git branch`의 `detached`, `points_to`, `worktree`, `upstream_gone`, `apt search`의 `description`, `npm ls`의 `deduped`, `problem`, `cargo tree`의 `depth`, `deduped`, `proc_macro`, `source`.
- `run`(MCP 도구와 `ParismEngine.run`)의 서버 측 투영과 필터 인자 `select`, `where`, `sort_by`, `limit`, `array`(`src/engine/projection.ts`). 파싱 결과의 최상위 배열(계약의 `rowsKey`, 배열이 여럿이면 `array`로 지정)에 `where`, `sort_by`, `limit`, `select` 순서로 적용한다. 조건 연산은 `eq`, `ne`, `prefix`, `contains`, `gt`, `gte`, `lt`, `lte`이며 zod 스키마로 검사한다. 결과에 `_summary: { total, matched, shown }`(결과 객체 안이면 `parsed._summary`, 결과가 배열이면 `stdout._summary`)를 남기고 `stdout.raw`는 싣지 않는다. 투영할 때 파서는 `max_items` 없이 전체 행을 내며 보이는 행만 `max_items`로 자른다(`_summary.truncated`). 결과 객체 안의 대상이 아닌 배열도 `max_items`로 자르고 그 키를 `_summary.truncated_arrays`에 남긴다. `select` 결과 행은 프로토타입 없는 객체라 `__proto__` 같은 필드 이름도 일반 필드로 남는다. `compact`, `json-no-raw`와 함께 쓸 수 있고 적응형 형식 임계값은 투영한 행 수를 본다. 문법 오류는 실행 전에 `failure = { kind: "config", reason: "invalid_projection" }`, 알 수 없는 필드와 형 불일치는 실행 뒤 `unknown_field`, `type_mismatch`(`array_not_found`, `array_ambiguous` 포함)이며 raw를 남긴다. 500개 항목의 `ls -l`에서 `select: ["name","size_bytes"], limit: 50`은 응답 토큰을 96% 줄인다.
- `describe`의 선택 인자 `cmd`(`ParismEngine.describe(cmd)`, `src/facade/capabilities.ts`): 한 명령의 유효 정책(서브커맨드, 플래그, 위치 인자 규칙, 출처 `default`/`build`/`config`/`none`), guard도 허용하는 파서 형식 선언(`requires`, `values`, `flags`, `rows_key`, `row_fields`, 서브커맨드별), 대체 형식 안내(`alternatives`), 현재 guard를 통과하는 예시를 한 응답으로 돌려준다. 기본 명령 40종 모두 2KB 이하이며 MCP 도구는 이 응답을 들여쓰기 없이 직렬화한다. 허용되지 않은 명령은 예외 대신 `failure.reason = "command_not_allowed"`를 담은 결과다. `ParserRegistry.declaredContract`, `hasParser`, `formatHint`를 더했다.
- 파서 결과 통계(`OutcomeStats`, `src/engine/telemetry.ts`): `telemetry.enabled=true`일 때만 프로세스 안에 명령별 결과 횟수(`parsed`, `unsupported_format`, `unrecognized_output`, `parser_exception`, `schema_violation`, `parser_not_found`, 사유별 `guard`, `exec`)를 모아 `describe`의 `stats`로 보여 준다. 외부 전송과 저장은 없고, 허용 목록 밖 명령은 `(unlisted)` 한 항목으로 모은다. 활성 시 `run` 한 번에 더해지는 비용은 약 0.12µs다.
- MCP 안내문에 `describe(cmd)`와 투영 인자를 적었다.
- 외부 ParserPack 격리 실행(`src/parsers/external/`): `~/.parism/parsers/`의 팩을 팩마다 워커 스레드에서 읽고 실행한다. 서버 스레드는 팩 모듈을 실행하지 않고 계약 선언만 받으며, 함수 선언(`supports`, `hint`)은 호출마다 워커에서 평가한다. 레지스트리의 `parse()`는 `SharedArrayBuffer`와 `Atomics.wait`로 응답을 기다려 동기 API를 유지한다. 호출 하나(계약 함수와 `parse` 왕복, 다시 띄운 워커의 기동 대기 전부)의 시간 상한, 워커 V8 힙 상한(`resourceLimits.maxOldGenerationSizeMb`, `Buffer`처럼 힙 밖에 잡는 메모리는 제외)을 넘기거나 워커가 비정상 종료하면 `parse_error.reason = "parser_exception"`이다. 워커 기동과 모듈 로드의 상한은 2초다. `strict_schemas` 검사는 워커가 팩 스키마로 수행한다. 워커의 `console`과 `process.stdout.write` 출력은 stderr로 간다(파일 기술자 1에 직접 쓰는 출력은 막지 못한다). 결함 격리이며 보안 샌드박스가 아니다(SECURITY.md, `docs/adr/2026-07-21-external-parser-sandbox.md`).
- 외부 ParserPack 장애 뒤 대기: 워커 장애(시간 상한 초과, 비정상 종료, 메모리 상한 초과, 다시 띄울 때의 기동 실패) 뒤에는 대기 시간 동안 워커를 띄우지 않고 바로 `parser_exception`(`... is paused for N ms after its worker stopped`)으로 답한다. 대기 시간은 2초에서 시작해 장애가 이어지면 두 배씩 늘어 30초에서 멈추고, 워커가 답하고 장애가 없었던 호출 뒤에 2초로 돌아간다. 대기 시간이 지난 뒤의 호출이 워커를 다시 띄우며, 기동이 그 호출의 상한 안에 끝나지 않으면 그 호출만 `parser_exception`(`... is still starting ...`)이고 워커는 기동을 이어 간다. 장애 뒤 다시 읽을 때 최상위 코드가 3초 걸리는 팩에서 호출 하나가 서버 스레드를 막는 최장 시간은 3161ms에서 501ms가 됐다(기본 상한). `IsolationLimits`에 `cooldownMs`, `cooldownMaxMs`를 더했다.
- `ParserRegistry.withCallDeadline(cmd, task)`와 `IsolatedParser.withDeadline(task)`(선택): task 안의 외부 팩 호출이 시간 상한 하나를 함께 쓴다. `parse()`가 스스로 쓰며 엔진의 `run`은 파싱과 투영용 계약 조회를 한 호출로 묶는다.
- 설정 `parsers.external_isolation`(`"worker"` 기본, `"none"`), `parsers.external_time_limit_ms`(기본 500), `parsers.external_memory_limit_mb`(기본 128). 신뢰하지 않는 프로젝트 설정은 격리를 켜거나 상한을 낮추는 값만 반영하고 격리를 끄거나 상한을 올리는 값은 경고 후 버린다.
- `ParserRegistry.registerIsolated(parser)`, `ParserRegistry.close()`, `IsolatedParser`, `IsolatedParseResult` 타입. `loadExternalParsers`의 세 번째 인자(`isolation`, `timeLimitMs`, `memoryLimitMb`)와 `externalParserOptions(config.parsers)`.
- `npm run benchmark:external`(`benchmarks/external-parse.ts`): 서버 스레드 실행과 워커 실행의 호출 지연, 워커 기동, 재기동 비용을 잰다. Node 24(tsx)에서 20줄 입력 호출당 평균 34.5µs와 142.1µs, 500줄 입력 365.8µs와 2000.3µs, 워커 기동 중앙값 157.7ms, 상한 초과 뒤 첫 호출(대기 시간 없이 잰 재기동과 파싱) 164.9ms.
- 플랫폼 시험(`tests/platform/`): 현재 OS에서 쓸 수 있는 명령을 시험 시점에 실행해 실제 출력에 파서 불변식과 기본 필드 검사를 적용한다. 출력은 저장하지 않으며 없는 명령은 건너뛴다. `CI` 환경 변수가 있으면 현재 OS에서 실제로 실행한 사례가 하나 이상이어야 통과한다. CI에 macOS, Windows(Node 22) 플랫폼 작업을 더했다.

### Changed
- 내장 파서의 `supports()` 함수(`src/parsers/supports.ts`)를 명령별 선언(`src/parsers/contracts.ts`)으로 바꿨다. 실측에서 처리를 확인한 인자만 허용하고, 조용히 틀린 결과를 내던 인자는 교정 전까지 `unsupported_format`이다. 형식과 무관한 파서(`head`, `tail`, `cat`, `kill`)와 이 호스트에서 실측하지 못한 명령(`tree`, `terraform`, `brew`, `pnpm`, `yarn`, `tasklist`, `ipconfig`, `systeminfo`)은 인자를 제한하지 않는다.
- `parism init-parser` 템플릿이 `supports` 대신 `acceptedFlags` 예시를 만든다.
- 계약 함수(`supports`, `hint`)가 던진 예외는 `parse()` 밖으로 전파되지 않고 `parser_exception`이다. `contractFor`와 `formatHint`는 이때 `undefined`를 돌려주므로 엔진의 `run`과 `describe(cmd)`는 예외 대신 응답을 돌려준다.
- `parism add`는 팩 이름을 워커에서 읽는다(팩 모듈을 CLI 스레드에서 실행하지 않는다).
- Breaking notes: 외부 ParserPack은 기본적으로 워커 스레드에서 실행한다. `parse()`가 구조화 복제할 수 없는 값(함수, Promise, Symbol이 든 값)을 돌려주거나 서버 스레드의 전역 상태에 기대면 `parser_exception`이거나 결과가 달라진다. 클래스 인스턴스는 프로토타입 없는 일반 객체로 전달된다. 호출 한 번이 500ms를 넘거나 힙이 128MB를 넘으면 `parser_exception`이다. 이전 동작은 전역 설정 `parsers.external_isolation: "none"`으로 되돌린다. `UnrecognizedOutputError`는 클래스가 아니라 예외 이름으로 판정한다. 격리 실행 팩은 `ParserRegistry.getPack()`으로 조회되지 않는다(`listPacks()`에는 있다).
- 실행이 실패했거나(종료 코드, 시간 초과, 스폰 실패) stdout 없이 stderr만 있으면 파싱 오류는 `stdout.parse_error`에만 남고 `failure`는 실행 결과의 것을 유지한다. 실패한 `ping`, `id`, `curl -I`의 `failure`는 `kind: "exec"`, `reason: "non_zero_exit"`이며 메시지에 stderr가 그대로 있다. 시간 초과(`timeout`)와 출력 상한 초과(`output_overflow`)도 파싱 오류에 가려지지 않는다. 이때 `unsupported_format`의 안내는 `stdout.parse_error.hint`에만 있다.
- 선언 범위 확대(실측 출력의 필드 값으로 확인): `wc`는 개수 플래그 없이(`wc file`) 또는 여럿(`-lw`, `-lwc`, `--lines --words`)으로도 받는다(`--total=only`는 개수 플래그 하나와만). `lsof`는 `-u`(사용자 선택, `-u x`, `-ux`, `-u ^root`)를 받는다. `dig`는 `+time=N`, `+tries=N`, `+retry=N`을 받는다.
- readonly, build 기본 정책이 `git`의 `--ignored`(`--ignored=<mode>`)를 받는다. `git status` 계약은 `--ignored`의 `traditional`, `matching`, `no`를 받고, `git log` 계약은 `--format=%h%x09%an%x09%aI%x09%s`(`%H`, `--pretty=format:` 형식 포함)를 받는다.
- Breaking notes: 다음 인자는 이제 `unsupported_format`이다(raw는 그대로, JSON 출력이면 native JSON 폴백).
  - `ls`: `-Q`, `-b`, `-g`, `-o`, `-G`, `-i`, `-s`, `-h`, `--si`, `--quoting-style`, `--block-size`, `--time-style`(`long-iso`, `full-iso` 외), `--color=always`, `-l` 없는 호출. `-R`, `-F`, `-p`, `--full-time`, 위치 인자 2개 이상은 `-l`과 함께 받는다.
  - `find`: `-ls`, `-printf`, `-exec` 등 출력을 바꾸는 식. `stat`: `-c`, `-t`, `-f`, `--printf`. `df`: `-B`(1K, 1M 외), `-i`, `--output`.
  - `ps`: BSD user 형식(`ps aux` 계열) 외의 대시 형식(`-ef`, `-eo`, `-p` 등). `ss`: `-s`. `lsof`: `-t`, `-F`, `-R`.
  - `dig`: `+short`, `+trace`, `+nocomments`, 뒤에 `+answer`가 없는 `+noall`, `-u`. `curl -I`: `-i`, `-w`, URL 2개 이상.
  - `grep`: `-n` 없는 `-A`, `-B`, `-C`, `-NUM`, `-o`나 `-c`와 함께 쓴 문맥 옵션, `-l`/`-L` 없는 `-Z`, `-z`, `-d`/`--directories`의 `read`, `skip`, `recurse` 밖 값, `-D`/`--devices`의 `read`, `skip` 밖 값. `wc`: `--total`의 `auto`, `always`, `only`, `never` 밖 값. `free`: `-w`, `--tera`, `--peta`, `--tebi`, `--pebi`. `id`: `-n`, `-r`, `-z` 조합.
  - `systemctl`: `list-units` 외의 서브커맨드. `journalctl`: short 계열 외의 `-o`(`json`, `cat`, `verbose`, `export`).
  - `apt`: `show`, `policy`. `npm`: `ls`/`list`의 `--json`, `--parseable`, 그 밖의 서브커맨드. `cargo`: `tree` 외의 서브커맨드와 `--prefix`(`none`, `indent` 외), `-e`.
  - `docker`: `ps`의 `-q`, `-s`, `--format`, `ps`와 `stats --no-stream` 외의 서브커맨드. `gh`: `pr list` 외의 서브커맨드, `-q`, `-w`. `kubectl get`: `-o` 값 `wide` 외, `-A`, `-w`, `--show-labels`.
  - `git`: `status`의 `-s`, `--porcelain`, `-z`. `log`는 `--oneline`, `--format=oneline|%h %s|%H %s`, `--pretty=oneline` 가운데 하나가 있어야 하며 `--graph`, `--stat`, `-p`, 짧은 참조 꼬리표(`--decorate`, `--decorate=short`)는 형식 밖이다(`--decorate=full`은 받는다). `branch`는 `-v`가 있어야 한다. `diff`의 `--stat` 계열, `--name-only`, `--summary`.
  - `grep -r`(`-R`, `-d recurse`)에서 파일 이름 열이 나오는 실행은 `-n`이나 `-b`가 있어야 한다(`-h`, `-l`, `-L`, `-c`는 그대로 받는다). 번호 열이 없으면 콜론이 든 파일 이름과 구분자를 가를 수 없다. 안내는 `-n`을 더한다.
  - `git log`의 `--decorate`, `--decorate=short`: 짧은 참조 이름(`feature`)은 괄호로 시작하는 제목(`(wip) first`)과 모양이 같다. `--decorate=full`을 안내한다.
  - 서브커맨드를 선언한 명령(`git`, `docker`, `gh`, `kubectl`, `helm`, `npm`, `apt`, `systemctl`, `cargo`)의 선언 밖 서브커맨드(`git show`, `docker images`, `gh issue list` 등)는 `failure.reason`이 `parser_not_found` 대신 `unsupported_format`이다. 출력이 JSON이면 이전과 같이 native JSON 폴백이 `parsed`를 채운다.
  - `dir`은 Windows에서만 파싱한다.
- Breaking notes: 기존 필드의 값이 다음과 같이 정해진다.
  - `git status.branch`: detached HEAD는 `HEAD`. `git diff.files_changed`: 새 파일, 삭제 파일, 이름 바꾼 파일(새 경로)을 포함한다. `git branch.upstream`: `-v`의 `[ahead N]`, `[gone]`는 `null`이고 상류 이름은 `-vv`에서만 채운다. `message`가 대괄호로 시작해도 상류로 읽지 않는다.
  - `dig.query_type`: QUESTION 섹션이 없으면 빈 문자열. `systemctl.units[].failed`: ACTIVE 열이 `failed`인 유닛(행 앞 기호와 무관). `lsof.entries[].state`: TCP 상태 이름일 때만 채우고 `(readlink: ...)` 같은 안내는 `name`에 남는다. `lsof.entries[].device`: 값이 없는 열은 빈 문자열.
  - `df.filesystems[].blocks_1k`: 1K 블록일 때만 있다. 단위 붙은 크기(`-h`, `-H`, `--si`)는 `size`에 값 그대로("547G") 담고, 다른 블록 단위(`-m`, `-B1M`)는 `size`와 `block_size`다. `stat.file`: 링크 이름만(대상은 `link_target`). `curl -I.headers`: 같은 이름의 헤더는 `, `로 이은 값. `apt.packages[].status`: 설치되지 않은 패키지는 빈 문자열.
  - `ss.connections[]`: 유닛 소켓은 `local_address`가 경로, `local_port`가 inode, `peer_port`가 상대 inode. Netid 열이 없는 출력은 `netid`가 필터에서 정해지며(`-t`면 `tcp`) 정할 수 없으면 빈 문자열이고, State 열이 없으면 `state`는 빈 문자열.
  - `ls.entries[].name`, `target`: `-F`, `-p`의 표시 기호는 포함하지 않는다. `ps.processes[].command`: 공백을 그대로 보존한다. `journalctl.entries[].hostname`: `--no-hostname`이면 빈 문자열. `free.unit`: 10진 단위는 `kilo`, `mega`, `giga`.
  - `ping`, `id`, `curl -I`, `lsof`, `env`는 값을 얻지 못하면 기본값으로 채운 결과 대신 `unrecognized_output`이다.
  - `dig`: 쿼리가 여럿이면 맨 위 `query`, `query_type`, `answers`, `query_time_ms`, `server`는 첫 응답의 것이고 응답마다의 결과는 `queries[]`에 있다. 루트 이름은 `"."`, 루트를 가리키는 값(MX `0 .`)은 점을 지킨다.
  - `wc --total=only`: 이름이 빈 항목 대신 `{ total }`이다.
  - `git log.commits[].refs`: `--decorate=full`이 찍은 전체 이름 그대로다(`HEAD -> refs/heads/main`, `tag: refs/tags/v1.0`, `refs/remotes/origin/main`).
  - `git branch.branches[].ahead`, `behind`: 상류가 사라졌으면(`[gone]`, `[origin/x: gone]`) `0` 대신 `null`이고 `upstream_gone: true`다.
  - `wc.entries[]`: 개수 플래그가 없거나 여럿이면 `count` 대신 `lines`, `words`, `chars`, `bytes`, `max_line_length` 가운데 고른 열이다.
- 실행기가 `execFile` 대신 `spawn`으로 프로세스를 띄운다. stdout, stderr 각각의 버퍼 상한(10MB)과 `failure.reason` 분류는 그대로다.
- 새 설정 `guard.max_page_size`(기본 1000): `run_paged`의 `page_size`가 이 값을 넘으면 이 값으로 줄이고 `page_info.requested_page_size`에 요청값을 남긴다.
- 새 설정 `guard.max_concurrency`(기본 4): 동시에 실행하는 자식 프로세스 수 상한. 넘는 요청은 대기한다.
- `guard.secrets`와 `parsers.adaptive_format_threshold`는 레이어 사이에서 하위 키 단위로 병합한다.
- `SPECIFICATION.md`의 기본 명령 수와 `describe`·`dry_run`·`failure` 표, `SECURITY.md`의 경로 검사 범위를 실제 동작에 맞췄다.
- 기본 정책이나 `build` 프로필 정책을 쓰는 기본 명령은 인자가 정확히 `--version` 하나이면 정책 검사 없이 통과한다. `guard.command_policies`로 정책을 덮어쓴 명령은 그 정책을 따른다. `--help`는 허용하지 않는다(일부 명령은 페이저나 매뉴얼 뷰어를 띄운다).
- 기본 정책에 읽기 용도의 인자를 더했다: `date`의 `+`로 시작하는 출력 형식 위치 인자 하나, `ls`의 `-f`, `-q`, `-T`, `-D`, `--zero`, `--hyperlink`, `ps`의 `--width`, `-q`, `tree`의 `--filesfirst`, `-H`, `which`의 `--all`, `grep`의 `--exclude-from`(값은 경로 검사). `echo`는 `-n`, `-e`, `-E`를 받는다.
- 명령 정책 필드 `positionalChars`(위치 인자 허용 문자), `positionalPrefix`(위치 인자 접두사), `maxPositionals`(위치 인자 최대 개수), `plusFlags`(`+` 인자를 플래그로 분해), `textPositionals`(위치 인자를 검색어나 출력 문자열로 보고 `key=값`의 `=` 뒤 값을 따로 경로 검사하지 않음)를 추가했다. `guard.command_policies`에서도 쓸 수 있다.
- Breaking notes:
  - 새로 정책을 받은 24종은 정책에 없는 플래그와 위치 인자를 `arg_not_allowed`로 거부한다. 필요하면 `guard.command_policies`로 허용한다. 의도적으로 거부하는 정상 사용은 다음과 같다.
    - 24종 모두: `--help`
    - 끝나지 않는 추적과 반복 실행: `tail -f`, `tail -F`, `tail --follow`, `free -s`, `netstat -c`, `lsof -r`, `lsof +r`, `ping -f`
    - 재귀 중 심볼릭 링크를 따라가는 옵션: `grep -R`, `du -L`, `tree -l`, `ls -L`
    - 출력 파일과 덤프 파일: `tree -o`, `ss -D`
    - 시스템 상태 변경: `ss -K`, `ss -E`, `date -s`, `date --set`, `hostname`의 위치 인자, `hostname -F`, `hostname -b`
    - 파일 목록이나 묶음 입력을 읽는 옵션: `wc --files0-from`, `date -f`, `dig -f`
    - `ps`의 환경 표시 수식어 `e`와 허용 글자 밖의 위치 인자(숫자 pid 목록은 `-p`로 지정한다)
    - `ps`의 `-x`(BSD식 위치 인자 `x`는 받는다)와 사용자·그룹 선택 옵션 `-u`, `-U`, `-g`, `-G`, `--user`(사용자별 목록은 `-o`로 `user` 열을 출력해 거른다)
    - `lsof`의 `+`로 시작하는 옵션 전부(`+D`, `+d`, `+c`, `+L` 등)
    - `echo`의 `-n`, `-e`, `-E` 밖의 대시로 시작하는 인자
    - `date`의 위치 인자 중 `+`로 시작하지 않는 것과 두 번째 위치 인자
  - 위치 인자 `key=값`, `+opt=값`의 값이 허용 경로 밖으로 해석되면 `path_not_allowed`가 된다(`curl`, `grep`, `echo`의 위치 인자 제외).
  - 정책이 있는 명령의 위치 인자와 플래그 값도 위 경로 규칙으로 검사하므로, 허용 경로 밖으로 해석되는 값(중간 `..`, 밖을 가리키는 링크 이름)은 `path_not_allowed`가 된다.
  - 무효한 설정 필드는 이전처럼 적용되지 않고 무시된다. 정수가 아닌 수치 환경 변수(`1.5` 등)도 무시된다.
  - `guard.secrets`의 일부 하위 키만 지정하면 나머지 하위 키는 기본값을 유지한다. 이전에는 지정하지 않은 하위 키가 비었다. `adaptive_format_threshold`도 같다.
  - `run_paged`의 `page_size`는 최대 1000이며, 페이지 출력은 `max_output_bytes`로 잘린다.
  - `git log --format=%G?` 같은 서명 상태 표시는 검증 프로그램을 실행하지 않으므로 검증 결과를 보여 주지 않는다.

### Fixed
- `systemctl list-units`: 대기 작업이 있을 때 붙는 `JOB` 범례 줄과 UTF-8 화살표 범례를 출력 검사에서 데이터 행으로 세지 않는다.
- `df`: macOS가 사용률 뒤에 붙이는 inode 열(`iused`, `ifree`, `%iused`)을 읽는다. 마운트 위치가 `mounted_on`에 정확히 담기고, inode 값은 `inodes_used`, `inodes_free`, `inodes_use_percent` 필드에 담긴다.
- `parism add`: 팩 이름이 영문자나 숫자로 시작하고 영문자, 숫자, `.`, `_`, `-`로 된 1~64자가 아니거나 설치 경로가 `~/.parism/parsers/` 바로 아래가 아니면 디렉터리를 만들기 전에 거부한다. 시작 시 로더는 `registry.json`에서 형식 밖 이름의 항목을 경고와 함께 건너뛴다.
- `git status`: 이름 바꾸기(`renamed: a -> b`)를 경로로 쓰지 않고 `renamed[]`의 `{old, new}`로 가르며 `staged`에는 새 경로를 둔다. 따옴표로 감싼 비ASCII 경로를 푼다. detached HEAD는 `branch: "HEAD"`와 `detached`, `detached_at`로 나타낸다. `--ignored` 대상은 `untracked`와 따로 `ignored[]`에 담는다. 병합 충돌 항목은 `unmerged[]`다.
- `git diff`: 새 파일, 삭제 파일, 이름 바꾸기, 모드만 바뀐 파일, 바이너리 변경이 `files_changed`에 들어가며 이름을 바꾼 파일의 `path`는 새 경로다. 따옴표 경로와 끝 탭이 붙은 공백 경로를 푼다.
- `git branch`: detached HEAD 항목(`* (HEAD detached at abc1234) ...`)과 `-a`의 `origin/HEAD -> origin/main` 줄을 읽는다. `-v`에서 `[ahead 2]`는 상류 이름이 아니라 `ahead`로 읽는다. `git log --decorate=full`의 참조는 `refs[]`로 가른다.
- `grep`: `-r`에 피연산자가 하나일 때 파일인지 디렉터리인지 출력으로 가린다(가릴 수 없으면 `unrecognized_output`). 문맥 줄(`-A/-B/-C/-NUM`, `-n` 필요)을 `context`로 표시하고 `--` 구분자를 버린다. `-b`, `-L`, `-Z`(파일 목록), `-T`를 읽는다.
- `stat`: 파일 여러 개는 `files[]`로, 심볼릭 링크는 `file`과 `link_target`으로 가른다. `curl -I`: 리다이렉트를 따라간 응답(`-L`)은 최종 응답을 본문으로 하고 앞선 응답을 `history`에 담으며, 반복 헤더는 `header_values`로 보존한다.
- `ping`, `id`, `curl -I`: 통계 줄, `uid=`/`gid=`, HTTP 상태 줄이 없으면 0과 빈 값으로 채운 결과 대신 `unrecognized_output`이다. `ping`은 `+N errors` 구획과 소수 손실률을 읽는다. `env`: `NAME=value`가 아닌 줄(여러 줄 값)이 있으면 `unrecognized_output`이며 `-0` 출력을 읽는다.
- `apt list`/`apt search`: 대괄호가 없는 줄(설치되지 않은 패키지)을 포함한 모든 행을 읽고 `search`의 설명 줄을 `description`으로 담는다.
- `npm ls`: UTF-8 트리의 부모 행(`├─┬`)을 읽고, `deduped` 표시를 이름과 버전에서 떼며, 마지막 자식 아래 들여쓰기까지 반영해 깊이를 센다.
- `ss`: Netid, State 열이 없는 출력과 머리 줄이 없는(`-H`) 출력을 읽고, 유닉스 소켓의 경로와 inode를 주소와 포트로 읽으며, `-i`의 이어지는 줄을 행으로 세지 않는다. `lsof`: 머리 줄의 열 위치로 가르므로 DEVICE, SIZE/OFF, NODE가 빈 줄에서도 NAME이 밀리지 않는다. `state`는 TCP 상태 이름(`LISTEN`)일 때만 담고 `(readlink: Permission denied)` 같은 안내는 `name`에 둔다.
- `systemctl list-units`: `failed`는 ACTIVE 열이 `failed`인 유닛이다. 행 앞 기호는 not-found 같은 로드 상태에도 붙으므로 쓰지 않는다. `--no-legend`와 `--plain` 출력을 읽는다. `journalctl`: short 계열 형식(기본 `short`, `short-precise`, `short-iso`, `short-iso-precise`, `short-full`, `short-unix`, `short-monotonic`, `with-unit`)과 `--no-hostname`을 읽으며 시각으로 시작하지 않는 줄은 직전 항목의 `message`에 붙인다.
- `dig`: QUESTION 섹션이 없으면 `query_type`은 `A`가 아니라 빈 문자열이다. `+multiline` 괄호 레코드와 `+noall +answer` 출력을 읽는다. `df`: 1K가 아닌 블록 단위(`-m`, `-B1M`)는 `blocks_1k`에 담지 않고 `size`와 `block_size`로 나타내며 공백이 든 마운트 위치를 지킨다. `-T`의 종류 열을 읽는다.
- `ls -l`: `-R`과 피연산자 둘 이상의 구획을 `directory`로 나누고 `-F`, `-p`의 표시 기호를 이름과 링크 대상에서 뗀다. `--time-style=long-iso`, `--full-time`의 시각을 읽는다.
- `ps`: `--no-headers`의 첫 줄과 `--headers`가 되풀이하는 머리 줄을 올바르게 처리하고, `f`, `--forest` 트리의 가지를 떼어 `depth`로 나타내며 command의 공백을 보존한다. `du --time`, `du -0`, `find -print0`을 읽는다.
- `free -h`의 `0B`와 `--si`, `--kilo`, `--mega`, `--giga`를 읽는다. `docker stats --no-stream`의 pids `0`은 `null`이 아니라 `0`이다. `cargo tree`는 `(*)`, `(proc-macro)`를 경로로 읽지 않는다.
- `compact` 형식은 객체 배열의 모든 행에서 키를 모아 열을 만든다(첫 행에 없는 선택 필드도 열이 된다).
- `grep -d recurse`(`--directories=recurse`)는 `-r`처럼 파일 이름 열을 읽는다. 재귀 여부는 `-r`, `-R`, `-d`의 마지막 것이 정한다.
- `du`: 단문자 묶음 안의 `-0`(`-s0`, `-sh0`)도 NUL 구분으로 읽고, 값 옵션 뒤의 `0`(`-d0`)은 값으로 본다.
- 불변식 검사: `git log`, `git branch`, `git diff`의 `rowFields`에 선택 필드(`refs`, `author`, `date`, `detached`, `points_to`, `worktree`, `status`, `old_path`, `binary`)를 넣었다. NUL로 끝나는 출력(`find -print0`, `du -0`, `grep -Z -l`)은 NUL로, `ps`의 머리 줄은 위치가 아니라 모양으로(`--no-headers`, `--headers`), 출력 전체가 JSON 배열이면 원소 수로 행을 센다.
- `grep`: 빈 줄과 공백만 있는 일치 줄(`grep -v`, 빈 패턴, `^$`)을 버리지 않고 행으로 담는다(`text: ""`). 불변식도 빈 줄을 행으로 센다(`blankRecords`).
- `git log --decorate=full`: 꼬리표는 git의 참조 모양(`HEAD`, `HEAD -> refs/...`, `tag: refs/...`, `refs/...`)일 때만 `refs`로 읽는다. 꼬리표 없는 커밋의 `(wip) first` 같은 제목은 제목 그대로다. 마지막 `--no-decorate`는 꼬리표 해석을 끈다.
- `git branch`: `-a -v`, `-r -v`, `-avv`에서 열을 맞추느라 공백이 여럿 든 `origin/HEAD        -> origin/main` 줄을 버리지 않고 `points_to`로 읽는다. 사라진 상류(`[gone]`)를 앞섬, 뒤짐 0으로 읽지 않는다.
- `npm ls <패키지>`: 설치되지 않은 패키지를 찾은 트리의 `(empty)` 표시를 의존성으로 담지 않고 빈 `dependencies`로 돌려준다.
- `wc`, `ls -l`, `stat`: 파일 이름을 공백까지 그대로 담는다(겹친 공백, 탭, 앞뒤 공백). `wc`는 개수 열 다음 한 칸 뒤, `ls -l`은 시각 열 다음 한 칸 뒤, `stat`은 `File: ` 다음부터가 이름이다.
- 설정 값 검증: 전역·프로젝트 설정 파일, 환경 변수, `loadConfig(configPath)`의 각 필드를 스키마(`src/config/schema.ts`)로 검사한다. 형식이 틀린 필드는 stderr에 한 번 경고하고 무시하며 앞 레이어의 값을 유지한다. 수치 상한은 유한한 0 이상 정수만 받는다. 잘못된 타입의 필드가 있어도 기동은 계속한다.
- 빈 `PARISM_ALLOWED_PATHS`, `PARISM_ALLOWED_COMMANDS`는 경고 후 무시한다.
- `loadConfig(configPath)`도 실행 디렉터리가 `/`이면 기본 `allowed_paths`를 홈 디렉터리로 제한한다.
- 경로 검사 대상 수집을 정책이 있는 명령과 없는 명령에 같은 규칙으로 적용한다. 위치 인자와 플래그 값 중 `/`를 포함하거나 `.`, `~`로 시작하거나 `cwd` 기준으로 존재하는 항목(링크 포함)을 가리키는 것을 검사하고, 정책의 `path` 위치 인자와 `path` 플래그 값은 항상 검사한다.
- 기본 `allowed_commands` 40종 모두에 기본 정책을 둔다. 새로 정책을 받은 명령: `ls`, `stat`, `du`, `df`, `tree`, `ps`, `ping`, `netstat`, `lsof`, `ss`, `dig`, `grep`, `wc`, `head`, `tail`, `cat`, `pwd`, `which`, `echo`, `date`, `uname`, `hostname`, `free`, `id`.
- `git` 실행 인자에 `-c core.hooksPath=/dev/null`, `-c log.showSignature=false`, `-c gpg.program=false`, `-c gpg.ssh.program=false`, `-c gpg.x509.program=false`를 더하고, `log`, `show`에 `--no-show-signature`를 붙인다.
- 시간 초과 시 POSIX에서는 프로세스 그룹 전체를 종료한다. 자식이 띄운 프로세스가 남지 않는다.
- 시간 초과나 버퍼 상한 초과로 종료시킨 실행은 자식이 끝나고 200ms 뒤 stdout, stderr 스트림을 닫고 결과를 확정한다. 프로세스 그룹 밖으로 분리된 자손이 출력 파이프를 갖고 있어도 결과 반환과 동시 실행 자리가 그 자손의 종료를 기다리지 않는다.
- 실행 중인 프로세스 그룹을 추적하고, 서버가 SIGINT, SIGTERM을 받거나 프로세스가 끝날 때 종료한다. 다른 처리기가 없으면 신호의 기본 종료 동작을 유지한다.
- `ps`의 위치 인자는 BSD식 옵션 낱말로 보고 `auxfwrljsvhcmnSHTgZ` 글자로만 이루어진 경우에만 받는다. 환경 변수를 함께 출력하는 수식어 `e`, 값을 받는 글자, 숫자 pid 목록 등 그 밖의 위치 인자는 `arg_not_allowed`다.
- `ps`의 대시 옵션에서 `-x`와 사용자·그룹 선택 옵션 `-u`, `-U`, `-g`, `-G`, `--user`를 뺐다. procps는 대시 옵션 해석이 실패하면 인자 전체를 BSD식으로 다시 읽고, 이때 대시 낱말의 글자도 BSD식 옵션이 된다.
- `ps`를 실행할 때 대시 옵션 낱말의 전체 선택 글자 `e`를 같은 뜻의 `A`로 바꿔 넘긴다(`-ef`는 `-Af`로 실행). `A`는 BSD식 해석에 없는 글자라 다시 읽기가 실패하므로 대시 옵션의 `e`가 환경 표시 수식어로 쓰이지 않는다. 값 플래그의 값, 긴 옵션, 위치 인자는 바꾸지 않으며 봉투의 `args`는 호출자가 준 값 그대로다.
- `lsof`의 `+`로 시작하는 인자는 `-` 옵션과 같이 플래그로 보고, 정책에 없으면 `arg_not_allowed`다.
- `key=값`, `+opt=값` 형태의 위치 인자는 첫 `=` 뒤 값이 `/`를 포함하거나 `.`, `~`로 시작하면 그 값도 경로 검사를 받는다. 정책이 있는 명령과 없는 명령 모두에 적용하며, 위치 인자 규칙이 `url`인 명령(`curl`)과 위치 인자를 검색어나 출력 문자열로 받는 명령(`grep`, `echo`)은 제외한다. 제외한 명령도 인자 전체는 같은 경로 규칙으로 검사한다.
- 설정을 읽을 때 `default_page_size`가 `max_page_size`보다 크면 `max_page_size`로 줄인다. `page_info.requested_page_size`는 호출자가 상한보다 큰 `page_size`를 준 경우에만 표시된다.
- 검증하지 않은 설정 객체로 `ParismEngine`을 만들 때 `max_concurrency`가 1 미만이면 1로, 유한한 수가 아니면 기본값 4로 본다. 이전에는 생성자에서 `RangeError`가 났다.
- `run_paged`의 페이지 출력(stdout, stderr)에 `max_output_bytes`를 적용하고, 넘으면 `truncated: true`를 표시한다.
- `id -u`, `id -g`가 `0`을 출력할 때 `unrecognized_output`으로 처리하던 문제를 고쳤다. 최상위 값이 모두 숫자인 결과의 `0`은 인식된 값으로 본다.

## [2.0.1] - 2026-10-03

### Documentation
- README 명령 표의 열 구성과 표기를 정리하고, `terraform plan`에 build 프로필 표시를 추가했다.

## [2.0.0] - 2026-10-03

### Breaking

| 변경 | 영향 대상 | 호환 수단 |
|-|-|-|
| 정책 명령의 미등록 플래그·서브커맨드 차단 | git, npm, pnpm, docker, kubectl, helm, terraform, cargo, apt, brew, systemctl, journalctl, gh, curl, find, env, node, npx 사용자 | `guard.profile: "build"`, `guard.command_policies` 덮어쓰기, 차단 메시지에 차단 인자 명시 |
| `cargo` 기본 정책은 `--version`, `-V`만 허용 | `cargo tree`, `metadata`, `search`, `pkgid` 사용자 | `guard.profile: "build"` |
| `npm audit`은 위치 인자를 받지 않음 | `npm audit <동사>` 사용자 | 없음(의도) |
| `build` 프로필의 `npx`는 설치된 실행 파일만 실행(`--no`를 앞에 붙임) | 설치하지 않은 패키지를 `npx`로 실행하던 사용자 | 패키지를 먼저 설치 |
| `kubectl -o`/`--output`은 `json`, `yaml`, `wide`, `name`, `jsonpath=`, `jsonpath-as-json=`, `custom-columns=`, `go-template=`, `template=`만 허용 | `*-file` 형식 사용자 | 인라인 형식 사용 |
| 값을 붙여서만 받는 플래그: git `--pretty`, `--format`(branch, tag 제외), `-U`, `--unified`, tag `-n`, brew `--json` | 값을 다음 인자로 주던 사용자 | `--pretty=oneline`, `-U3`처럼 붙여 쓴다 |
| git `blame`, `shortlog`의 `-n`과 docker `logs`의 `-f`는 값을 받지 않는 플래그로, journalctl `-n`, `--lines`는 줄 수 형식(N, +N, all)의 다음 인자만 값으로 받는 플래그로 처리 | 해당 플래그 뒤 인자를 값으로 기대하던 사용자 | 없음(각 명령의 실제 문법) |
| `find` 정책에서 `-L` 제거 | `find -L` 사용자 | `guard.command_policies` |
| 정책 없는 명령의 경로 검사 확대: 슬래시를 포함한 위치 인자, cwd 기준으로 존재하는 항목을 가리키는 위치 인자와 플래그 부착 값 | 이 인자가 `allowed_paths` 밖으로 해석되던 사용자 | `allowed_paths`에 경로 추가 |
| `apt` 파서 `name`에서 suite를 분리 | `name`의 `/suite` 부분을 읽던 소비자 | `suite` 필드 |
| `free` 파서 옵션 없는 기본 `unit`이 `"bytes"`에서 `"KB"`로 바뀜 | `unit`을 읽던 소비자 | `*_bytes` 필드 |
| 프로젝트 `allowed_paths`의 상대경로는 설정 파일 디렉터리 기준으로 해석하고, 심볼릭 링크를 해석한 실경로로 비교·저장 | 프로젝트 설정에 상대경로나 링크를 쓰던 사용자 | 기준 경로 안의 실제 디렉터리를 지정 |
| 기본 `allowed_commands`에서 `env` 인자 사용 불가 | `env` 단독은 유지 | 없음(의도) |
| `failure.reason` 값 2종 추가 | reason을 전수 switch 하는 소비자 | CHANGELOG 명시, SPECIFICATION 표 갱신 |
| 지원하지 않는 형식에서 `parsed=null` | `git log` 기본, `ps -ef`, `ss -tln`, `ls`(-l 없음) 등을 쓰던 소비자 | native JSON 폴백 유지, `stdout.raw` 유지 |
| 프로젝트 `prism.config.json`이 가드를 넓히지 못함 | 저장소별로 명령을 추가하던 사용자 | 전역 `~/.parism/prism.config.json`의 `trust_project_config: true` |
| 200개 이상 응답에서 raw 제거 | raw를 직접 읽던 소비자 | `adaptive_format_threshold.json_no_raw: 0`으로 비활성 |

추가 변경:
- `guard.env_secret_patterns` 키를 제거했다. 설정에 남아 있으면 stderr에 경고하고 무시한다. `guard.secrets.env_patterns`를 사용한다.
- `yarn`은 기본 `allowed_commands`와 기본 정책에서 빠졌고 `build` 프로필에서만 허용된다.
- 기본 `allowed_commands`에 읽기 전용 명령 `free`, `id`, `lsof`, `ss`, `dig`를 추가했다. 프로젝트 설정이 가드를 넓히지 못하므로 파서가 있는 명령을 기본 목록에 둔다.
- 실행 디렉터리가 `/`이면 기본 `allowed_paths`는 홈 디렉터리이며 stderr에 경고한다.
- 숫자가 아닌 `PARISM_TIMEOUT_MS`, `PARISM_MAX_OUTPUT_BYTES`, `PARISM_MAX_ITEMS`, `PARISM_DEFAULT_PAGE_SIZE`, `PARISM_ADAPTIVE_FORMAT_*` 값은 무시하고 stderr에 경고한다.
- 객체 프로토타입 키 이름(`constructor` 등)의 명령은 정책이 없는 명령으로 검사한다.
- `failure.reason`에 `output_overflow`(출력이 실행기 버퍼 상한을 넘음)가 추가됐다.
- `package.json`의 `files`에서 `prism.config.json`을 뺐다. 저장소의 `prism.config.json`은 예시이며 패키지에 포함되지 않는다.

### Added
- `guard.profile`(`readonly` 기본, `build`)과 `guard.command_policies`: 명령별 서브커맨드·플래그·위치 인자 허용목록.
- `trust_project_config`: 전역 설정에서만 켤 수 있는 프로젝트 설정 신뢰 옵션.
- 파서 계약 `ParserContract`(`supports`, `headerLines`, `noise`)와 실패 사유 `unsupported_format`, `unrecognized_output`.
- `run_paged` 실행 결과 재사용: 같은 명령의 후속 페이지는 30초 안에서 재실행하지 않으며 `page_info.cache = { hit, age_ms }`로 알린다. 성공한 실행만 저장하고 `includeDiff`가 다르면 따로 저장한다. 최대 16항목, 합계 32 MiB, LRU.
- `ls` 파서의 `char_device`, `block_device` 유형과 `target`, `free` 파서의 `*_bytes` 필드, `apt` 파서의 `suite` 필드.

### Changed
- 적응형 포맷: `json_no_raw` 임계값 이상이면 compact이면서 raw를 비우고, `compact` 임계값 이상이면 compact로 응답한다.
- 실행기: stderr에도 `max_output_bytes`를 적용하고 버퍼 상한 초과를 `output_overflow`로 분류한다.
- 파서: `ls`(setuid, sticky, 장치, ACL, 심볼릭 링크), `free`(단위 환산), `id -u/-g/-G`, `grep`(출력 형식 판정, 옵션 값을 파일 인자로 세지 않음), `git`(앞에 오는 전역 옵션을 건너뛰고 서브커맨드 판정), `npm ls`(ASCII 트리), `netstat`(UDP), `uname -a`, `apt`(`name`과 `suite` 분리), `tree`(들여쓰기 기반 디렉터리 판정), `systemctl list-units`(대기 작업이 있을 때 붙는 `JOB` 열과 `job` 필드).
- `curl`: `-w`/`--write-out` 값의 `%output{` 지시어를 차단한다.
- `git`: 서브커맨드 조회가 객체 프로토타입 키에 영향을 받지 않는다.
- `@modelcontextprotocol/sdk`를 1.31.0으로 갱신했다.

### Removed
- `guard.env_secret_patterns`(위 Breaking 참조).

### Known limitations
- `ls`는 `-h`/`--si`, `--time-style` 변형을 처리하지 않는다(`unsupported_format` 또는 `unrecognized_output`).
- `tree`는 비어 있는 디렉터리를 파일로 분류한다.
- `uname`은 `-a` 외 단일 옵션 출력을 해석하지 않는다.

### Documentation
- `SECURITY.md` 위협 모델을 argv 허용목록 기준으로 다시 썼다.
- `docs/adr/2026-07-21-external-parser-sandbox.md`의 격리 방식을 `worker_threads` 또는 `child_process.fork`로 바꿨다.

## [1.1.0] - 2026-07-21

### Added
- `describe` MCP 도구 — 허용 명령, 사용 가능 파서, guard 제한, 버전 정보를 단일 호출로 반환. 에이전트 온보딩에 사용.
- `dry_run` MCP 도구 — 실제 실행 없이 guard 통과 여부만 확인. `would_pass`, `reason`, `message` 반환.
- `TelemetryField` 타입 (`types/envelope.ts`) — `guard_ms`, `exec_ms`, `parse_ms`, `redact_ms`, `total_ms`, `raw_bytes` 단계별 성능 메트릭.
- `PipelineTimer` 유틸 (`src/engine/telemetry.ts`) — `performance.now()` 기반 파이프라인 스톱워치.
- `PrismTelemetryConfig` 설정 (`config/loader.ts`) — `config.telemetry.enabled` 로 텔레메트리 활성화.
- `ResponseEnvelope.telemetry?` 필드 — `config.telemetry.enabled=true` 시에만 응답 봉투에 포함.
- `ParismEngine.describe()` / `ParismEngine.dryRun()` 메서드 — 라이브러리 모드에서도 사용 가능.
- `src/version.ts` — `PACKAGE_VERSION` 상수를 독립 모듈로 분리하여 순환 의존성 방지.
- `ParserRegistry.listCommands()` — 내장 파서 43종의 명령 이름 목록 반환.
- `createEngine({ configPath })` — 지정된 설정 파일 경로를 단일 로더로 로드하여 `ParismEngine` 인스턴스에 반영. 미지정 시 기존 multi-layer 로드 유지.

### Changed
- `MCP_INSTRUCTIONS` 에 `describe`, `dry_run` 도구 안내 추가 및 사용 순서 권고 (describe 먼저 호출).
- `ParismEngine.run()` 에 텔레메트리 계측 삽입 (guard/exec/parse/redact 각 단계 타이밍).
- `describe().available_parsers` — 내장 파서 43종 명령 이름과 등록된 커스텀 ParserPack 이름을 합쳐 반환.
- `DEFAULT_CONFIG.telemetry`, `loadConfig()`, `loadConfigMultiLayer()`/`mergeConfig()` — `telemetry` 필드를 설정 로딩 경로 전체에 포함. `envToConfig()` 에 `PARISM_TELEMETRY_ENABLED` 처리 추가로 설정 파일 또는 환경 변수로 `telemetry.enabled` 활성화 가능.
- `PATH_TAKING_COMMANDS` 에 `node`, `npx`, `npm` 추가 — 슬래시로 시작하지 않는 상대경로 스크립트 인자도 `allowed_paths` 경로 검사 대상에 포함.
- 배포 `prism.config.json` 의 `guard.block_patterns` 를 DEFAULT_CONFIG 수준으로 복원.

### Fixed
- `envToConfig()` — `PARISM_*` 환경 변수 미설정 시 빈 배열이 이전 설정 레이어를 덮어쓰던 버그 수정. `Partial<PrismGuardConfig>` 사용하여 실제 설정된 필드만 emit.
- Guard 인젝션 패턴 검사 — `args.join(" ")` 방식에서 개별 인자 순회로 변경하여 교차 경계 오탐 방지 (예: `["foo>", ">bar"]` → `>>` 오탐 제거).
- `PATH_TAKING_COMMANDS` 에 `git`, `docker`, `kubectl`, `cargo` 추가 — 경로 인자를 받는 명령의 경로 guard 검증 누락 수정.

### Documentation
- `SPECIFICATION.md` §6.6, `README.md`, `README.en.md` — 설정 3레이어 병합과 `PARISM_*` 환경 변수 오버레이 목록 기록.
- `SECURITY.md`, `SPECIFICATION.md` — `allowed_paths` 경로 인자 검사 명령 목록에 `node`, `npx`, `npm` 반영.
- `README.md` — `describe` guard_summary 필드명, `parse_error.reason` 값 집합, `parism test` 상태 표기 정정.
- `docs/adr/2026-07-21-external-parser-sandbox.md` — 외부 ParserPack 실행 격리 전략 ADR 신설.

## [1.0.0] - 2026-04-15

### Changed
- 첫 stable 릴리스. API 안정성 보장: Semantic Versioning 을 따르며, `ResponseEnvelope` 계약, `ParismEngine` 라이브러리 API, `ParserPack` SDK 는 v2.0.0 전까지 breaking change 없이 유지된다.
- v0.6.0-alpha.1 / v0.6.0-alpha.2 의 모든 개선 항목을 포함하며, alpha 레이블만 제거된다.

### Deprecated
- `guard.env_secret_patterns` 제거 예정 버전을 v0.7.0 → v2.0.0 으로 조정 (stable 릴리스 이후 breaking 정책 정합화).
- `ResponseEnvelope.guard_error` 권고 — v2.0.0 에서 제거 예정. 새 소비자는 `ResponseEnvelope.failure` 를 사용한다.

## [0.6.0-alpha.2] - 2026-04-15

### Added
- `docs/mcp-clients/` 디렉터리 — Claude Desktop, Claude Code, Cursor, Gemini CLI, Codex CLI, GitHub Copilot CLI 6개 클라이언트 설정 가이드
- `ResponseEnvelope.guard_error?` 필드 선언 (하위 호환 유지, `failure` 필드가 권위 필드)
- `CHANGELOG.md` 에 v0.1 → v0.6.0-alpha.1 변경 이력 누적 기록

### Changed
- `MCP_INSTRUCTIONS` 에 v0.6 기능 반영 — `failure` 필드, `output_redaction_enabled`, `strict_schemas` 안내 추가 (1,496 chars, 1,500 limit 내)
- `README.md` 에 Guard 응답 예시 `failure` 필드 병기, `prism.config.json` 예시를 `guard.secrets` / `parsers.strict_schemas` 스키마로 교체, 라이브러리 모드 섹션 확장 (+47줄)
- `README.md` 에서 Claude Desktop / Cursor 개별 연동 섹션을 `docs/mcp-clients/` 로 분리하고 단일 표로 consolidation
- `SECURITY.md` 에 `failure.kind: "guard"` 권위 필드 명시, 참고 문서 블록 추가
- `SPECIFICATION.md` 변경이력 v0.6 행의 "대안" 셀에 구체적 철회 이력 기록
- `src/server.ts` `buildRunResult` / `buildPagedResult` 의 `includeDiff` 기본값을 `true` → `false` 로 정정 (@internal test helpers, MCP 도구 기본값과 일치)
- `src/facade/engine.ts` 의 `as unknown as ResponseEnvelope` 캐스트 제거

### Fixed
- `src/config/loader.ts` 의 `guard.env_secret_patterns` deprecation 주석이 `v0.6.0 제거 예정` 으로 잘못 표기되어 있던 것을 `v0.7.0 제거 예정` 으로 정정

## [0.6.0-alpha.1] - 2026-04-15

### Added
- `ResponseEnvelope.failure` 통합 실패 필드 (kind: `guard` / `exec` / `parse` / `config`)
- `guard.secrets` 설정 섹션 통합 (`env_patterns`, `output_patterns`, `output_redaction_enabled`)
- Zod 기반 `ParserPack` 스키마 계약, `config.parsers.strict_schemas` opt-in 런타임 검증
- `src/engine/redactor.ts` — 출력 시크릿 레덕션 레이어 (파싱 후 직렬화 전 단계 적용)
- `ParismEngine` 라이브러리 파사드 (`src/facade/engine.ts`), `createEngine()` 팩토리
- `package.json` `./engine` subpath export — 라이브러리 모드 개방
- `SECURITY.md` — 위협 모델, 4겹 방어선 한계, 신뢰할 수 없는 입력 격리 권고
- `SPECIFICATION.md` — 단일 소스 설계 스펙 (v0.1 → v0.6 변경 이력 포함)

### Changed
- `src/server.ts` 비즈니스 로직을 `ParismEngine` 에 위임 (237 → 129 LOC)
- `package.json` version 0.5.0 → 0.6.0-alpha.1
- 벤치마크 러너는 기존 `defaultRegistry` 경로 유지 (순수 파서 속도 측정 보존)

### Deprecated
- `guard.env_secret_patterns` → `guard.secrets.env_patterns` (v0.7.0 제거 예정)

### Security
- `output_redaction_enabled` opt-in: 활성 시 stdout/stderr raw 필드에 7 개 기본 패턴 (`sk-*`, `ghp_*`, `gho_*`, `glpat-*`, `AKIA*`, `xox[baprs]-*`, `Bearer *`) 을 `[REDACTED]` 로 치환

## [0.5.0] - 2026-03-28

### Added
- ParserPack SDK 도입, CLI 5 개 명령어 (`capture`, `init-parser`, `test`, `add`, `inspect`)
- `createRegistry()` DI 팩토리 (기존 `defaultRegistry` 싱글턴은 deprecated 유지)
- 외부 파서 자동 로더 (`~/.parism/parsers/`)

## [0.4.0] - 2026-03-12

### Changed
- 비판적 수용 피드백 반영: 경로 가드 강화, 스냅샷 성능, 문서 정합성, 파서 실패 관측 개선

## [0.3.0]

### Added
- `run_paged` 도구 및 페이지네이션 (`page_info.total_lines`, `has_next`)

## [0.2.0]

### Added
- Guard 4 겹 방어선 (화이트리스트 / 경로 / 인젝션 패턴 / 인자 플래그)

## [0.1.0] - 2026-03-06

### Added
- 초기 릴리스: MCP 서버 + execFile 게이트웨이, 내장 파서 카탈로그
