# 릴리스 정책

`@nerdvana/parism`을 npm에 게시하는 경로와 그 게이트를 적는다.

## 게시 경로

`.github/workflows/publish.yml`이 태그 푸시(`v*`)와 수동 실행에서 같은 검사를 거친다.

1. **test** — Node 22와 24에서 `npm ci` → `npm run build` → `npm test`
2. **candidate** — Node 24에서 빌드·시험·Rust 엔진 바이트 동일성 게이트·저장소 감사(`--omit=dev --audit-level=high`, `--audit-level=critical`)를 지나 **후보 tarball을 한 번** 만든다. SHA, integrity, npm 버전을 기록해 아티팩트로 올린다
3. **consumer** — Node 20(소비자 최저 버전)에서 후보 tarball을 빈 프로젝트에 설치해 감사 0건(`npm audit --json`의 `metadata.vulnerabilities.total`), CLI 버전, SDK·엔진 진입점 import를 확인한다
4. **publish** — `release` 환경, OIDC(`id-token: write`). 같은 SHA·같은 npm에서 다시 만든 tarball의 integrity가 후보와 같은지 확인하고, 태그·`package.json`·`dist/version.js` 버전이 일치할 때만 `npm publish --provenance --access public`을 한다. 게시 뒤 레지스트리의 `dist.integrity`가 후보와 같고 `dist.attestations.provenance`가 있는지 확인한 다음 전파를 기다린다

후보와 게시 tarball의 해시가 다르면 게시하지 않는다. 감사한 파일과 게시하는 파일이 같아야 한다.

## 저장소 보호

- **main**: 필수 검사 11개(`test (22)`, `test (24)`, `lint-types`, `consumer`, `audit`, `rust (parism-regex)`, `rust (parism-sandbox)`, `sandbox`, `platform (macos-latest)`, `platform (windows-latest)`, `Analyze (javascript-typescript)`). 관리자는 우회할 수 있다(`enforce_admins: false`). PR 리뷰는 요구하지 않는다. force push와 브랜치 삭제는 막는다
- **태그**: `refs/tags/v*`에 ruleset `release-tags`가 creation·update·deletion을 막는다. 관리자만 우회한다
- **release 환경**: 배포는 `v*` 태그에서만 허용한다. `workflow_dispatch`로 게시하려면 `v*` 태그 ref에서 실행해야 한다

## Node 지원

- **소비자 하한**: `engines: ">=20"`. Node 20은 2026-04-30에 지원이 끝났지만 설치본의 계약은 유지한다. `consumer` 잡이 Node 20에서 후보 tarball을 직접 설치해 확인한다
- **개발 도구 하한**: Node 22와 24. vitest 5는 Node 20을 지원하지 않는다
- **게시 도구**: Node 24에 딸린 npm을 쓰고 `npm install -g npm@latest`로 바꾸지 않는다. candidate와 publish의 npm 버전이 다르면 게시를 막는다

## 공급망

- **감사**: 저장소 트리는 `--omit=dev --audit-level=high`와 `--audit-level=critical`, 후보 tarball의 소비자 트리는 `npm audit --json`의 `metadata.vulnerabilities.total === 0`
- **SBOM**: `audit` 잡이 CycloneDX 1.5 SBOM을 만들어 아티팩트로 올린다
- **min-release-age**: 저장소 `.npmrc`에 `min-release-age=3`을 켰다. npm 11.10.0부터 지원하는 설정이고 단위는 일이다. 새로 게시된 판본을 3일 동안 설치하지 않는다
  - **한시 예외**: 보안 수정이 3일 안에 필요하면 그 패키지 이름만 `.npmrc`의 `min-release-age-exclude[]`에 적는 PR을 올린다. PR 본문에 권고 ID, 사유, 예외를 끝낼 날짜를 적고 끝나면 다시 뺀다. 와일드카드로 범위를 넓히지 않는다
  - **감사 완화**: CI와 게시 워크플로의 `npm audit` 스텝은 `NPM_CONFIG_MIN_RELEASE_AGE=0`으로 실행한다. 창이 보안 수정을 막으면 감사가 통과해도 취약한 판본이 남기 때문이다
  - **Dependabot**: 버전 업데이트 기본 대기 3일과 같은 창이다
- **OSV-Scanner**: 두 번째 필수 게이트로 넣지 않는다. 2026-12-07에 `package-lock.json`의 179개 패키지를 OSV `querybatch`로 조회해 `npm audit --json`과 비교했고, 두 쪽 모두 권고 0건이라 추가로 잡는 것이 없었다. 의존성 트리가 바뀌면 같은 비교를 다시 돌리고, 추가로 잡는 권고가 있을 때만 게이트로 올린다

## MCP 프로토콜

`serveStdio`가 연결마다 시대를 정한다. 2025-era(`initialize`)와 2026-07-28(`server/discover`)을 모두 받는다. 한 연결은 한 시대만 쓴다 — 2025-era로 연 연결에 `server/discover`를 보내면 `-32601`이다.

## 네이티브 정규식 엔진 플랫폼 패키지

메인 패키지는 `@nerdvana/parism-regex-<os>-<cpu>[-<libc>]` 8종을 `optionalDependencies`로 참조한다. 참조는 **게시 시점에만** 붙는다. 저장소의 `package.json`에는 없어서 `npm ci`가 깨지지 않는다.

1. `native-regex.yml`의 `build`가 8종을 만들어 아티팩트로 올린다
2. `publish-platforms`가 8종을 OIDC trusted publishing으로 게시한다. `NPM_TOKEN`을 쓰지 않는다. 신뢰 게시는 npm 11.5.1 이상에서만 되므로 이 잡은 Node 24를 쓰고, 게시 전에 npm 판본을 확인한다. 플랫폼 패키지마다 npm 레지스트리에서 이 워크플로를 신뢰 게시자로 등록해야 한다
3. `publish.yml`의 `native-platforms` 잡이 그 판본의 8종을 확인한다. 8종 모두 있으면 `scripts/verify-native-platforms.mjs`로 tarball, 바이너리, 이 호스트에서의 설치와 실행까지 확인하고 메인 패키지가 참조를 붙인다. 하나도 없으면 참조 없이 게시한다. 일부만 있으면 실패한다 — 일부만 실린 메인 패키지는 호스트에 따라 엔진이 조용히 사라진다
4. `candidate`와 `publish`가 같은 조건으로 참조를 붙여 tarball이 바이트 단위로 같게 한다

순서 주의: `native-regex.yml`의 빌드·게시 잡은 태그 푸시로 돌지 않는다. `v*` 태그 ref를 골라 수동 실행(`workflow_dispatch`)해야 한다. `publish.yml`이 그보다 먼저 끝나면 그 판본은 엔진 없이 게시된다. 같은 판본은 다시 게시할 수 없으므로, 엔진을 실으려면 플랫폼 게시가 끝난 뒤에 게시 워크플로를 실행한다.

현재는 플랫폼 패키지를 게시하지 않는다. 엔진 없이 게시되는 상태가 기본이다.

## 되돌리기

```bash
# main 보호 해제
gh api --method DELETE repos/JinHo-von-Choi/parism/branches/main/protection
# 태그 ruleset 해제
gh api --method DELETE repos/JinHo-von-Choi/parism/rulesets/28850193
```
