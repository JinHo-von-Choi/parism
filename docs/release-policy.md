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
- **min-release-age**: 기본으로 켜지 않는다. 켜면 외부 긴급 패치를 설치할 수 없으므로, 도입할 때는 (1) 정확한 패키지의 한시 예외 절차와 (2) 감사 실행 시 `NPM_CONFIG_MIN_RELEASE_AGE=0` 완화를 먼저 정한다
- **OSV-Scanner**: 도입하지 않았다. `npm audit` 대비 추가로 잡는 권고를 측정하지 않았고, 두 번째 필수 게이트로 넣을 근거가 아직 없다

## MCP 프로토콜

`serveStdio`가 연결마다 시대를 정한다. 2025-era(`initialize`)와 2026-07-28(`server/discover`)을 모두 받는다. 한 연결은 한 시대만 쓴다 — 2025-era로 연 연결에 `server/discover`를 보내면 `-32601`이다.

## 되돌리기

```bash
# main 보호 해제
gh api --method DELETE repos/JinHo-von-Choi/parism/branches/main/protection
# 태그 ruleset 해제
gh api --method DELETE repos/JinHo-von-Choi/parism/rulesets/28850193
```
