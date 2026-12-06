import { readFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import type { CommandPolicy } from "../engine/policy.js";
import { realPathOf } from "../utils/fs-path.js";
import { LIMIT_SCHEMA, validateConfigLayer } from "./schema.js";

export interface CommandArgRestriction {
  blocked_flags: string[];
}

export interface PrismGuardSecretsConfig {
  env_patterns?:             string[];  // 자식 프로세스 env에서 제거할 변수명 패턴
  output_patterns?:          string[];  // Phase 2.2 placeholder: stdout/stderr 리댁션 패턴
  output_redaction_enabled?: boolean;   // Phase 2.2 placeholder: 리댁션 활성화 여부
}

export interface PrismGuardConfig {
  allowed_commands:         string[];
  allowed_paths:            string[];
  timeout_ms:               number;
  max_output_bytes:         number;   // stdout 최대 크기(bytes). 0=무제한
  max_items:                number;   // 리스트 파서 최대 항목 수. 0=무제한
  default_page_size:        number;   // run_paged 기본 줄 수, 0=비활성
  max_page_size:            number;   // run_paged page_size 상한(줄 수). 넘는 요청은 이 값으로 줄인다
  max_concurrency:          number;   // 동시에 실행하는 자식 프로세스 수 상한. 넘는 요청은 대기한다
  block_patterns:           string[];
  command_arg_restrictions: Record<string, CommandArgRestriction>;
  command_policies?:        Record<string, CommandPolicy>;
  secrets?:                 PrismGuardSecretsConfig;
  /**
   * readonly는 조회 명령만, build는 빌드·시험 실행과 로컬 git 쓰기를, ci는 build와 같은 범위를 허용한다.
   * ci는 CI 러너처럼 사람 없이 도는 환경을 위한 이름이다. 두 프로필의 정책 차이는 없다.
   */
  profile?:                 "readonly" | "build" | "ci";
  /**
   * build·ci 프로필에서 원격 저장소를 바꾸는 git 서브커맨드(push, remote add, remote set-url)를 허용한다.
   * 기본값은 false다. 프로젝트 설정으로는 켤 수 없다.
   */
  allow_git_remote_write?:  boolean;
  /**
   * 경로로 지정한 실행 파일(`./configure`, `/work/build/app`)을 allowed_commands에 없어도 실행한다.
   * build 프로필에서만 동작하고, 파일의 실제 경로가 allowed_paths 안에 있어야 한다. 기본값은 false다.
   */
  workspace_executables?:   boolean;
}

/**
 * 외부 ParserPack 샌드박스에 열어 주는 capability.
 *
 * ## 기본값은 비어 있다
 *
 * 비어 있다는 것은 **모든 접근을 거부한다**는 뜻이다(fail-closed).
 * 파일도, 환경 변수도, 네트워크도 없다.
 *
 * ## 왜 fail-closed 인가
 *
 * 열어 주는 capability 는 **사용자가 정하는 것**이다. 아무도 정하지 않았는데
 * 기본으로 열어 두면, 그 사실을 아무도 몰랐는데 샌드박스가 샌드박스가 아니게 된다.
 *
 * ## 좁히기만 된다
 *
 * 프로젝트 설정은 이 capability 를 **좁힐 수만 있다.** 넓히면 경고 후 버린다.
 * 신뢰하지 않는 프로젝트가 권한을 넓힐 수는 없다.
 */
export interface ExternalCapabilityConfig {
  /** 읽기만 허용할 파일 시스템 경로. [호스트 경로, 게스트가 보는 경로] */
  fs_read?: Array<[string, string]>;
  /** 노출할 환경 변수. [이름, 값] */
  env?:     Array<[string, string]>;
}

export interface PrismParsersConfig {
  strict_schemas?: boolean;
  /** 외부 ParserPack 실행 방식. worker는 팩마다 워커 스레드에서, none은 서버 스레드에서 실행한다. */
  external_isolation?:       "worker" | "none";
  /** 외부 ParserPack 호출 한 번의 시간 상한(ms) */
  external_time_limit_ms?:   number;
  /** 외부 ParserPack 워커의 힙 상한(MB) */
  external_memory_limit_mb?: number;
  /** 외부 ParserPack 샌드박스에 열어 줄 capability. **비우면 전부 거부한다.** */
  external_capabilities?:    ExternalCapabilityConfig;
  adaptive_format_threshold?: {
    json?: number;
    compact?: number;
    json_no_raw?: number;
  };
}

/**
 * 장기 실행 태스크(run의 mode="task") 한도.
 * 일반 실행의 max_concurrency, timeout_ms와 따로 센다. 프로젝트 설정은 두 값을 줄일 수만 있다.
 */
export interface PrismTasksConfig {
  /** 동시에 실행하는 태스크 수 상한. 넘는 요청은 대기시키지 않고 거절한다. */
  max_concurrency: number;
  /** 태스크 하나의 최대 실행 시간(ms). 0은 무제한. */
  timeout_ms:      number;
  /**
   * true면 MCP 프로토콜의 태스크 요청으로 쓰는 `run_task` 도구를 함께 노출한다.
   * MCP SDK의 태스크 API가 experimental이라 기본값은 false다. 호스트 설정에서만 켤 수 있다.
   */
  mcp_extension?:  boolean;
  /**
   * true면 run(mode: "service")의 persist 옵션을 받는다. persist로 띄운 서비스는 서버가 끝나도
   * lease_ms까지 남았다가 감시 프로세스가 종료한다. 호스트 설정에서만 켤 수 있다.
   */
  allow_persistent_services?: boolean;
  /**
   * true면 출력 리댁션이 켜져 있어도 persist 서비스의 원문 로그를 디스크에 남긴다.
   * 기본값은 false다 — 리댁션이 켜진 상태에서 원문 로그를 남기면 가린 값이 디스크에 남는다.
   * 호스트 설정에서만 켤 수 있다.
   */
  allow_persistent_raw_logs?: boolean;
  /**
   * persist 서비스 로그를 남기는 시간(ms). lease가 끝난 뒤 이 시간이 지나면 지운다.
   * 기본값은 0이다 — lease가 끝나면 바로 지운다. 호스트 설정에서만 켤 수 있다.
   */
  persistent_log_retention_ms?: number;
}

/**
 * 실행 영수증. 호스트 설정(전역 설정 파일, 직접 지정한 설정 파일)에서만 읽는다.
 * 프로젝트 설정의 이 항목은 버린다.
 */
export interface PrismReceiptsConfig {
  /** true면 run이 끝날 때마다 영수증을 디스크에 남긴다. */
  enabled:             boolean;
  /** 보관할 영수증 최대 개수. 넘으면 오래된 것부터 지운다. */
  max_entries:         number;
  /** 보관 기간(일). 지난 영수증은 지운다. */
  max_age_days:        number;
  /** 작업 공간 상태에 내용 해시를 포함할 추적되지 않는 파일의 최대 개수 */
  untracked_max_files: number;
  /** 작업 공간 상태에 내용 해시를 포함할 추적되지 않는 파일의 합계 최대 바이트 */
  untracked_max_bytes: number;
  /** 서명 키 파일 경로. 있으면 영수증에 HMAC-SHA256 서명을 붙인다. 키는 자식 프로세스에 넘기지 않는다. */
  key_file?:           string;
}

/** 완료 조건이 되는 명령 목록. 호스트 설정에서만 읽는다. 각 항목은 [명령, 인자...]이다. */
export interface PrismVerifyConfig {
  commands: string[][];
}

/** 결과 보관함 한도. 호스트 설정에서만 읽는다. */
export interface PrismResultsConfig {
  /** 보관할 최대 결과 개수 */
  max_entries: number;
  /** 보관 기간(ms) */
  ttl_ms:      number;
}

/** 응답 모양 기본값 */
export interface PrismOutputConfig {
  /** true면 파싱에 성공해도 stdout.raw를 싣는다. 기본값 false: 파싱 결과가 손실 없이 있으면 raw를 뺀다. */
  include_raw:      boolean;
  /**
   * 결과 행이 이 수를 넘고 limit와 budget이 없으면 앞의 preview_rows행만 싣고
   * 전체를 결과 보관함에 넣어 result_id를 돌려준다. 0이면 끈다.
   */
  auto_retain_rows: number;
  /** auto_retain_rows를 넘었을 때 응답에 싣는 행 수 */
  preview_rows:     number;
}

/** MCP 도구 표면 */
export interface PrismMcpConfig {
  /** core는 run, query_result, describe 세 도구, full은 이전 판의 아홉 도구 전체다. */
  surface: "core" | "full";
  /**
   * run 응답 JSON 한 건의 상한(바이트). 넘으면 stdout.raw·stderr.raw를 줄 경계에서 잘라 맞추고 options.page로 읽게 안내한다.
   * MCP 클라이언트는 이보다 큰 도구 결과를 받지 않는다(Claude Code 기본 25,000토큰).
   */
  max_response_bytes?: number;
}

/** 사용 통계 기록. 호스트 설정에서만 읽는다. */
export interface PrismStatsConfig {
  /** true면 run마다 명령 이름, 결과 분류, 바이트 수를 ~/.parism/stats/events.jsonl에 남긴다. 출력 본문은 남기지 않는다. */
  enabled:     boolean;
  /** 보관할 최대 기록 수. 넘으면 오래된 것부터 지운다. */
  max_entries: number;
}

/** `parism hook`의 동작 */
export interface PrismHookConfig {
  /**
   * Parism으로 바꾼 Bash 호출에 줄 권한 판정. allow는 묻지 않고 실행하고, ask는 사용자에게 묻는다.
   * 지정하지 않으면 모든 조각이 읽기 전용일 때만 allow를 주고, 그 밖에는 판정을 비워 Claude Code의 권한 규칙과 모드를 따른다.
   */
  permission?: "allow" | "ask";
}

export interface PrismConfig {
  guard:      PrismGuardConfig;
  /** 전역 설정 파일에서만 유효. true면 프로젝트 설정이 가드를 넓힐 수 있다. */
  trust_project_config?: boolean;
  parsers?:   PrismParsersConfig;
  telemetry?: PrismTelemetryConfig;
  tasks?:     PrismTasksConfig;
  receipts?:  PrismReceiptsConfig;
  verify?:    PrismVerifyConfig;
  results?:   PrismResultsConfig;
  output?:    PrismOutputConfig;
  mcp?:       PrismMcpConfig;
  stats?:     PrismStatsConfig;
  hook?:      PrismHookConfig;
}

export interface PrismTelemetryConfig {
  enabled?: boolean;
}

type PartialPrismGuardConfig = Partial<PrismGuardConfig>;

const DEFAULT_ENV_SECRET_PATTERNS = [
  "TOKEN", "SECRET", "AUTHZ", "PASSWORD", "PASSWD", "CREDENTIAL",
];

/** 외부 ParserPack 격리 기본값: 워커 스레드, 호출당 500ms, 힙 128MB */
export const EXTERNAL_PARSER_DEFAULTS = {
  external_isolation:       "worker",
  external_time_limit_ms:   500,
  external_memory_limit_mb: 128,
  /** fail-closed — 아무것도 열지 않는다. */
  external_capabilities:    {} as ExternalCapabilityConfig,
} as const satisfies PrismParsersConfig;

export const DEFAULT_TASKS: PrismTasksConfig = { max_concurrency: 2, timeout_ms: 600_000 };

export const DEFAULT_RECEIPTS: PrismReceiptsConfig = {
  enabled:             false,
  max_entries:         500,
  max_age_days:        30,
  untracked_max_files: 2000,
  untracked_max_bytes: 64 * 1024 * 1024,
};

export const DEFAULT_RESULTS: PrismResultsConfig = { max_entries: 16, ttl_ms: 300_000 };

export const DEFAULT_OUTPUT: PrismOutputConfig = { include_raw: false, auto_retain_rows: 100, preview_rows: 50 };

export const DEFAULT_MCP: PrismMcpConfig = { surface: "core", max_response_bytes: 40_000 };

export const DEFAULT_STATS: PrismStatsConfig = { enabled: true, max_entries: 20_000 };

export const DEFAULT_CONFIG: PrismConfig = {
  tasks:    DEFAULT_TASKS,
  receipts: DEFAULT_RECEIPTS,
  verify:   { commands: [] },
  results:  DEFAULT_RESULTS,
  output:   DEFAULT_OUTPUT,
  mcp:      DEFAULT_MCP,
  stats:    DEFAULT_STATS,
  parsers: {
    strict_schemas: false,
    ...EXTERNAL_PARSER_DEFAULTS,
    adaptive_format_threshold: {
      json: 0,
      compact: 50,
      json_no_raw: 200,
    },
  },
  telemetry: {
    enabled: false,
  },
  guard: {
    allowed_commands: [
      "ls", "find", "stat", "du", "df", "tree",
      "ps",
      "ping", "curl", "netstat", "lsof", "ss", "dig",
      "grep", "wc", "head", "tail", "cat",
      "git",
      "env", "pwd", "which",
      "echo", "date", "uname", "hostname",
      "free", "id",
      "kubectl", "docker", "gh",
      "systemctl", "journalctl",
      "helm", "terraform", "apt", "brew",
      "npm", "pnpm", "cargo",
    ],
    allowed_paths:    [process.cwd()],
    timeout_ms:       10000,
    max_output_bytes:  102400,   // 100 KB
    max_items:         500,
    default_page_size: 100,
    max_page_size:     1000,
    max_concurrency:   4,
    block_patterns: [";", "$(", "`", "&&", "||", ">", ">>", "<", "|"],
    command_arg_restrictions: {
      node: { blocked_flags: ["-e", "--eval", "-r", "--require", "-p", "--print", "--input-type"] },
      npx:  { blocked_flags: ["--yes", "-y"] },
      curl: {
        blocked_flags: [
          "-d", "--data", "-F", "--upload-file", "-T",
          "-K", "--config", "-o", "--output", "-O",
        ],
      },
    },
    /**
     * output_patterns는 기본값을 두지 않는다. 키가 없으면 '생략'이라 보고 엔진이 기본 패턴을 쓴다.
     * [] 를 기본값으로 두면 생략과 의도적 비활화를 구별할 수 없어, 리댁션을 켰는데 아무것도 가려지지 않았다.
     */
    secrets: {
      env_patterns:             DEFAULT_ENV_SECRET_PATTERNS,
      output_redaction_enabled: false,
    },
  },
};

/**
 * guard 설정을 기본값과 병합한다.
 * command_arg_restrictions는 하위 키 기준으로 깊은 병합하여 기본 보안 제한 유실을 방지한다.
 * default_page_size는 max_page_size를 넘지 않게 줄인다.
 */
function mergeGuardConfig(userGuard: PartialPrismGuardConfig): PrismGuardConfig {
  const mergedCommandArgRestrictions = {
    ...DEFAULT_CONFIG.guard.command_arg_restrictions,
    ...(userGuard.command_arg_restrictions ?? {}),
  };
  /**
   * secrets도 하위 키로 병합한다. 그래야 output_redaction_enabled 하나만 켜도 env_patterns 기본값이 남는다.
   * 사용자가 명시한 값(빈 배열 포함)은 그대로 이긴다.
   */
  const mergedSecrets = {
    ...DEFAULT_CONFIG.guard.secrets,
    ...(userGuard.secrets ?? {}),
  };
  const merged = { ...DEFAULT_CONFIG.guard, ...userGuard, secrets: mergedSecrets };

  return {
    ...merged,
    command_arg_restrictions: mergedCommandArgRestrictions,
    default_page_size:        Math.min(merged.default_page_size, merged.max_page_size),
  };
}

const REMOVED_KEY_MSG =
  "[parism] guard.env_secret_patterns was removed in 2.0.0 and is ignored; use guard.secrets.env_patterns.";

/**
 * 설정 파일 JSON을 레이어로 바꾼다.
 * 제거된 레거시 키(guard.env_secret_patterns)는 전용 경고를 내고, 나머지 필드는 스키마로 검증한다.
 * 검증은 알 수 없는 키를 버리므로 레거시 키도 결과에 남지 않는다.
 */
function toLayer(json: unknown, source: string): Partial<PrismConfig> {
  const guard = (json as { guard?: unknown } | null | undefined)?.guard;
  if (typeof guard === "object" && guard !== null && "env_secret_patterns" in guard) {
    process.stderr.write(REMOVED_KEY_MSG + "\n");
  }
  return validateConfigLayer(json, source);
}

/** 기본 설정 사본. allowed_paths는 실행 디렉터리 규칙(defaultAllowedPaths)을 따른다. */
function baseConfig(): PrismConfig {
  const defaults = structuredClone(DEFAULT_CONFIG);
  defaults.guard.allowed_paths = defaultAllowedPaths();
  return defaults;
}

function warnIfPathsUnrestricted(config: PrismConfig): void {
  if (config.guard.allowed_paths.length > 0) return;
  console.warn(
    "[parism] WARNING: allowed_paths is empty. " +
    "All filesystem paths are accessible. " +
    "Add paths to guard.allowed_paths in prism.config.json, or set [] to disable restriction.",
  );
}

/**
 * 지정된 경로에서 prism.config.json을 로드한다.
 * 파일이 없거나 파싱 실패 시 기본 설정을 반환한다. 무효 필드는 경고 후 기본값을 유지한다.
 */
export async function loadConfig(configPath: string): Promise<PrismConfig> {
  const json   = await readJsonLayer(configPath);
  const config = json === undefined ? baseConfig() : mergeConfig(baseConfig(), toLayer(json, configPath));
  if (json !== undefined) warnIfPathsUnrestricted(config);
  return config;
}

/** 기본 allowed_paths. cwd가 루트(/)이면 홈 디렉터리로 제한하고 stderr에 경고한다. */
function defaultAllowedPaths(): string[] {
  const cwd = process.cwd();
  if (cwd !== "/") return [cwd];
  process.stderr.write(
    "[parism] WARNING: cwd is /; default allowed_paths is restricted to the home directory.\n",
  );
  return [os.homedir()];
}

function isWithin(child: string, root: string): boolean {
  const resolvedRoot  = path.resolve(root);
  const resolvedChild = path.resolve(child);
  return resolvedChild === resolvedRoot
    || resolvedChild.startsWith(resolvedRoot.endsWith(path.sep) ? resolvedRoot : resolvedRoot + path.sep);
}

/** 0은 무제한. 두 값 중 더 엄격한(작은 0 아닌) 값을 고르고, 둘 다 0일 때만 0이다. */
function narrowLimit(base: number, project: number | undefined): number {
  if (project === undefined || project === 0) return base;
  if (base === 0) return project;
  return Math.min(base, project);
}

/** 유한한 양수가 아닌 프로젝트 값은 무시한다. 기준값이 0(무제한)이면 유효한 프로젝트 값이 한도가 된다. */
function narrowTimeout(base: number, project: unknown): number {
  if (typeof project !== "number" || !Number.isFinite(project) || project <= 0) return base;
  return base === 0 ? project : Math.min(base, project);
}

function unionOf<T>(a: T[], b: T[] = []): T[] {
  return [...new Set([...a, ...b])];
}

/**
 * 프로젝트 allowed_paths 중 기준 경로 안에 있는 항목만 남긴다.
 * 비교와 저장은 심볼릭 링크를 해석한 실경로로 한다. 저장소 안의 링크가 기준 경로 밖을 가리키면 버린다.
 * 남는 항목이 없으면 기준 경로를 유지한다.
 */
function narrowAllowedPaths(base: string[], project: string[] | undefined): string[] {
  if (!project) return base;
  if (base.length === 0) return project;
  const roots = base.map(realPathOf);
  const kept  = project.map(realPathOf).filter(p => roots.some(root => isWithin(p, root)));
  if (kept.length < project.length) {
    process.stderr.write("[parism] WARNING: project allowed_paths outside the base paths were ignored.\n");
  }
  return kept.length > 0 ? kept : base;
}

function narrowArgRestrictions(
  base:    Record<string, CommandArgRestriction>,
  project: Record<string, CommandArgRestriction> = {},
): Record<string, CommandArgRestriction> {
  const result: Record<string, CommandArgRestriction> = { ...base };
  for (const [cmd, restriction] of Object.entries(project)) {
    result[cmd] = { blocked_flags: unionOf(base[cmd]?.blocked_flags ?? [], restriction.blocked_flags) };
  }
  return result;
}

/**
 * 프로젝트 설정 병합 규칙.
 * 전역 설정이 trust_project_config=true가 아니면 프로젝트 설정은 가드를 좁히기만 한다:
 * allowed_commands·allowed_paths는 교집합, timeout_ms·max_output_bytes는 더 엄격한 값,
 * block_patterns·command_arg_restrictions는 합집합, profile·command_policies 등 그 외 키는 무시한다.
 */
function narrowGuard(base: PrismGuardConfig, project: PartialPrismGuardConfig): PrismGuardConfig {
  return {
    ...base,
    allowed_commands:         project.allowed_commands
      ? base.allowed_commands.filter(c => project.allowed_commands!.includes(c))
      : base.allowed_commands,
    allowed_paths:            narrowAllowedPaths(base.allowed_paths, project.allowed_paths),
    timeout_ms:               narrowTimeout(base.timeout_ms, project.timeout_ms),
    max_output_bytes:         narrowLimit(base.max_output_bytes, project.max_output_bytes),
    block_patterns:           unionOf(base.block_patterns, project.block_patterns),
    command_arg_restrictions: narrowArgRestrictions(base.command_arg_restrictions, project.command_arg_restrictions),
  };
}

/**
 * 신뢰하지 않는 프로젝트 설정의 외부 파서 격리 값은 좁히는 방향만 받는다.
 * 격리는 worker로 켜는 것만, 시간과 메모리 상한은 기준값보다 낮추는 것만 반영한다. 넓히려 한 값은 경고 후 버린다.
 */
function narrowParsers(base: PrismParsersConfig | undefined, project: PrismParsersConfig | undefined): PrismParsersConfig | undefined {
  if (!project) return project;
  const { external_isolation, external_time_limit_ms, external_memory_limit_mb, external_capabilities, ...rest } = project;
  const out: PrismParsersConfig = { ...rest };
  let   relaxed                 = false;

  if (external_isolation === "worker") out.external_isolation = external_isolation;
  else if (external_isolation !== undefined) relaxed = true;

  const limits = [
    ["external_time_limit_ms",   external_time_limit_ms],
    ["external_memory_limit_mb", external_memory_limit_mb],
  ] as const;
  for (const [key, value] of limits) {
    if (value === undefined) continue;
    const current = base?.[key];
    if (current === undefined || value <= current) out[key] = value;
    else relaxed = true;
  }

  /**
   * capability 는 **좁히는 방향만** 받는다.
   *
   * 프로젝트가 열어 달라는 경로나 환경 변수는 기준 설정에 **있어야** 한다.
   * 없는 것을 새로 열면 경고 후 버린다 — 신뢰하지 않는 프로젝트가 권한을 넓힐 수는 없다.
   */
  if (external_capabilities !== undefined) {
    const baseFs = new Set((base?.external_capabilities?.fs_read ?? []).map(([host, guest]) => `${host}\u0000${guest}`));
    const baseEnv = new Map((base?.external_capabilities?.env ?? []).map(([key, value]) => [key, value]));
    const fsRead: Array<[string, string]> = [];
    const env:     Array<[string, string]> = [];

    for (const entry of external_capabilities.fs_read ?? []) {
      if (!Array.isArray(entry) || entry.length !== 2) { relaxed = true; continue; }
      if (!baseFs.has(`${entry[0]}\u0000${entry[1]}`)) { relaxed = true; continue; }
      fsRead.push([entry[0], entry[1]]);
    }
    for (const entry of external_capabilities.env ?? []) {
      if (!Array.isArray(entry) || entry.length !== 2) { relaxed = true; continue; }
      if (baseEnv.get(entry[0]) !== entry[1]) { relaxed = true; continue; }
      env.push([entry[0], entry[1]]);
    }
    out.external_capabilities = { fs_read: fsRead, env };
  }

  if (relaxed) {
    process.stderr.write("[parism] WARNING: project config cannot disable external parser isolation, raise its limits, or widen sandbox capabilities; ignored.\n");
  }
  return out;
}

const HOST_ONLY_KEYS = ["receipts", "verify", "results", "stats", "hook"] as const;

/** 레이어에 들어 있는 호스트 전용 키 이름 */
function hostOnlyKeysIn(layer: Partial<PrismConfig>): string[] {
  return HOST_ONLY_KEYS.filter(key => layer[key] !== undefined);
}

/** 프로젝트 설정의 태스크 한도는 기준값보다 작을 때만 반영한다. */
function narrowTasks(base: PrismTasksConfig, project: Partial<PrismTasksConfig> | undefined): PrismTasksConfig {
  if (!project) return base;
  const concurrency = project.max_concurrency;
  return {
    ...base,
    max_concurrency: typeof concurrency === "number" && concurrency >= 1 ? Math.min(base.max_concurrency, concurrency) : base.max_concurrency,
    timeout_ms:      narrowTimeout(base.timeout_ms, project.timeout_ms),
    /** 서버보다 오래 남는 서비스는 호스트만 허용할 수 있다. 프로젝트는 끄는 것만 된다. */
    ...(base.allow_persistent_services === true && { allow_persistent_services: project.allow_persistent_services !== false }),
  };
}

/** 설정 파일을 JSON으로 읽는다. 없으면 undefined, 읽기·파싱 실패는 경고 후 undefined. */
async function readJsonLayer(filePath: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(filePath, "utf-8")) as unknown;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      process.stderr.write(
        `[parism] WARNING: failed to load ${filePath}: ${(err as Error).message}\n`,
      );
    }
    return undefined;
  }
}

/** 프로젝트 레이어의 상대 allowed_paths를 설정 파일 디렉터리 기준 절대경로로 바꾼다. */
function resolveProjectPaths(layer: Partial<PrismConfig>, projectPath: string): Partial<PrismConfig> {
  const guard = layer.guard as PartialPrismGuardConfig | undefined;
  if (!guard?.allowed_paths) return layer;

  const dir = path.dirname(path.resolve(projectPath));
  return {
    ...layer,
    guard: { ...guard, allowed_paths: guard.allowed_paths.map(p => path.resolve(dir, p)) } as PrismGuardConfig,
  };
}

export async function loadConfigMultiLayer(opts?: {
  globalPath?: string;
  projectPath?: string;
  envPrefix?: string;
}): Promise<PrismConfig> {
  let config: PrismConfig = baseConfig();

  const globalPath = opts?.globalPath || path.join(os.homedir(), ".parism", "prism.config.json");
  const projectPath = opts?.projectPath || path.join(process.cwd(), "prism.config.json");
  const envPrefix = opts?.envPrefix || "PARISM_";

  const globalJson   = await readJsonLayer(globalPath);
  let   trustProject = false;
  if (globalJson !== undefined) {
    const layer  = toLayer(globalJson, globalPath);
    trustProject = layer.trust_project_config === true;
    config       = mergeConfig(config, layer);
  }

  const projectJson = await readJsonLayer(projectPath);
  if (projectJson !== undefined) {
    const layer = resolveProjectPaths(toLayer(projectJson, projectPath), projectPath);
    /**
     * 영수증, 검증 묶음, 보관함 한도는 호스트 설정에서만 읽는다. 저장소가 자기 완료 조건을 정하지 못하게 한다.
     * 태스크 한도는 신뢰 여부와 관계없이 줄이는 방향만 받는다.
     */
    const hostOnly = hostOnlyKeysIn(layer);
    if (hostOnly.length > 0) {
      process.stderr.write(`[parism] WARNING: ${hostOnly.join(", ")} in ${projectPath} ignored; these are read from the host config only.\n`);
    }
    const projectLayer: Partial<PrismConfig> = {
      ...layer, receipts: undefined, verify: undefined, results: undefined, stats: undefined, hook: undefined,
      tasks: narrowTasks(config.tasks ?? DEFAULT_TASKS, layer.tasks),
    };
    if (trustProject) {
      config = mergeConfig(config, projectLayer);
    } else {
      config = {
        ...mergeConfig(config, { ...projectLayer, guard: undefined, parsers: narrowParsers(config.parsers, layer.parsers) }),
        guard: narrowGuard(config.guard, (layer.guard ?? {}) as PartialPrismGuardConfig),
      };
    }
  }

  config = mergeConfig(config, envToConfig(envPrefix));
  if (trustProject) config.trust_project_config = true;

  warnIfPathsUnrestricted(config);
  return config;
}

/** 환경 변수의 유한한 0 이상 정수 값을 파싱한다. 유효하지 않으면 경고하고 undefined를 반환한다. */
function parseEnvInt(key: string, value: string | undefined): number | undefined {
  const n = value?.trim() ? Number(value) : NaN;
  if (LIMIT_SCHEMA.safeParse(n).success) return n;
  process.stderr.write(`[parism] WARNING: invalid ${key}: ${JSON.stringify(value)}\n`);
  return undefined;
}

/** 쉼표 구분 목록을 파싱한다. 항목이 하나도 없으면 경고하고 undefined를 반환한다. */
function parseEnvList(key: string, value: string | undefined): string[] | undefined {
  const list = value?.split(",").map(s => s.trim()).filter(Boolean) ?? [];
  if (list.length > 0) return list;
  process.stderr.write(`[parism] WARNING: ignored empty ${key}\n`);
  return undefined;
}

function envToConfig(envPrefix: string): Partial<PrismConfig> {
  const guard: Partial<PrismGuardConfig> = {};
  let parsers: PrismConfig["parsers"] | undefined;
  let telemetry: PrismConfig["telemetry"] | undefined;
  const prefix = envPrefix || "PARISM_";

  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith(prefix)) continue;
    const shortKey = key.slice(prefix.length).toLowerCase();

    if (shortKey === "allowed_commands") {
      const list = parseEnvList(key, value);
      if (list !== undefined) guard.allowed_commands = list;
    } else if (shortKey === "allowed_paths") {
      const list = parseEnvList(key, value);
      if (list !== undefined) guard.allowed_paths = list;
    } else if (shortKey === "timeout_ms") {
      const n = parseEnvInt(key, value);
      if (n !== undefined) guard.timeout_ms = n;
    } else if (shortKey === "max_output_bytes") {
      const n = parseEnvInt(key, value);
      if (n !== undefined) guard.max_output_bytes = n;
    } else if (shortKey === "max_items") {
      const n = parseEnvInt(key, value);
      if (n !== undefined) guard.max_items = n;
    } else if (shortKey === "default_page_size") {
      const n = parseEnvInt(key, value);
      if (n !== undefined) guard.default_page_size = n;
    } else if (shortKey === "strict_schemas") {
      parsers = parsers ?? {};
      parsers.strict_schemas = value === "true" || value === "1";
    } else if (shortKey === "telemetry_enabled") {
      telemetry = telemetry ?? {};
      telemetry.enabled = value === "true" || value === "1";
    } else if (shortKey.startsWith("adaptive_format_")) {
      const thresholdKey = shortKey.replace("adaptive_format_", "") as "json" | "compact" | "json_no_raw";
      const n            = parseEnvInt(key, value);
      if (n !== undefined) {
        parsers = parsers ?? {};
        parsers.adaptive_format_threshold = parsers.adaptive_format_threshold ?? {};
        parsers.adaptive_format_threshold[thresholdKey] = n;
      }
    }
  }

  const result: Partial<PrismConfig> = {};
  if (Object.keys(guard).length > 0) result.guard = guard as PrismGuardConfig;
  if (parsers) result.parsers = parsers;
  if (telemetry) result.telemetry = telemetry;
  return result;
}

/**
 * 상위 레이어를 기준 설정 위에 병합한다.
 * command_policies는 명령 단위로, secrets와 adaptive_format_threshold는 하위 키 단위로 병합해
 * 상위 레이어가 지정하지 않은(또는 검증에서 버려진) 하위 값은 기준값을 유지한다.
 */
function mergeConfig(base: PrismConfig, override: Partial<PrismConfig>): PrismConfig {
  const guard: PartialPrismGuardConfig = { ...base.guard, ...(override.guard ?? {}) };
  if (base.guard.command_policies && override.guard?.command_policies) {
    guard.command_policies = { ...base.guard.command_policies, ...override.guard.command_policies };
  }
  if (base.guard.secrets && override.guard?.secrets) {
    guard.secrets = { ...base.guard.secrets, ...override.guard.secrets };
  }
  const parsers: PrismParsersConfig = { ...(base.parsers ?? {}), ...(override.parsers ?? {}) };
  if (base.parsers?.adaptive_format_threshold && override.parsers?.adaptive_format_threshold) {
    parsers.adaptive_format_threshold = {
      ...base.parsers.adaptive_format_threshold,
      ...override.parsers.adaptive_format_threshold,
    };
  }
  return {
    guard: mergeGuardConfig(guard),
    parsers,
    telemetry: {
      ...(base.telemetry ?? {}),
      ...(override.telemetry ?? {}),
    },
    tasks:    { ...DEFAULT_TASKS,    ...(base.tasks ?? {}),    ...(override.tasks ?? {}) },
    receipts: { ...DEFAULT_RECEIPTS, ...(base.receipts ?? {}), ...(override.receipts ?? {}) },
    verify:   { commands: override.verify?.commands ?? base.verify?.commands ?? [] },
    results:  { ...DEFAULT_RESULTS,  ...(base.results ?? {}),  ...(override.results ?? {}) },
    output:   { ...DEFAULT_OUTPUT,   ...(base.output ?? {}),   ...(override.output ?? {}) },
    mcp:      { ...DEFAULT_MCP,      ...(base.mcp ?? {}),      ...(override.mcp ?? {}) },
    stats:    { ...DEFAULT_STATS,    ...(base.stats ?? {}),    ...(override.stats ?? {}) },
    ...((base.hook ?? override.hook) && { hook: { ...(base.hook ?? {}), ...(override.hook ?? {}) } }),
  };
}
