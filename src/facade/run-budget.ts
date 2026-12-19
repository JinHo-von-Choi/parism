/** 첫 응답의 예산을 적용하고 최종 커서가 가리킬 행만 보관한다. */
import type { ParserRegistry } from "../parsers/registry.js";
import type { ResponseEnvelope } from "../types/envelope.js";
import { countJsonTokens, tokenizerInfo } from "../engine/budget/tokenizer.js";
import { applyBudget, validateTokenizer, type ApplyBudgetInput, type BudgetReport, type CursorBinding } from "../engine/budget/index.js";
import type { parseProjection } from "../engine/projection.js";
import { hashContent } from "../engine/evidence.js";
import { ENVELOPE_SCHEMA_VERSION } from "../engine/review.js";
import type { MaskedRange } from "../engine/mask-map.js";
import type { ResultStore } from "../engine/result-store.js";
import type { RunOptions } from "./envelope.js";

export interface RunBudgetContext {
  cmd: string; args: string[]; cwd: string; maskRanges: readonly MaskedRange[];
  projection: ReturnType<typeof parseProjection> | undefined;
  projectionOmitted: number;
  resultId: string;
}

export function applyRunBudget(
  envelope: ResponseEnvelope,
  budget: NonNullable<RunOptions["budget"]>,
  ctx: RunBudgetContext,
  deps: { registry: ParserRegistry; results: ResultStore },
): ResponseEnvelope {
  /** 실행 오류 메시지에 stderr 전체가 들어갈 수 있다. 실패 사유와 짧은 진단만 유지한다. */
  const failure = envelope.failure?.reason === "parser_not_found" ? undefined : envelope.failure;
  const diagnostic = <T extends { message: string }>(info: T): T =>
    info.message.length <= 256 ? info : { ...info, message: info.message.slice(0, 255) + "…" };
  const reject = (reason: string, message: string): ResponseEnvelope => ({
    ok: false, cmd: envelope.cmd, args: envelope.args, cwd: envelope.cwd,
    exitCode: envelope.exitCode, duration_ms: envelope.duration_ms, diff: null,
    stdout: { raw: "", parsed: null, ...(envelope.stdout.parse_error && { parse_error: diagnostic(envelope.stdout.parse_error) }) },
    stderr: { raw: "", parsed: null },
    failure: failure ? diagnostic(failure) : { kind: "config", reason, message },
    ...(envelope.result_id && { result_id: envelope.result_id }),
    ...(envelope.review && { review: envelope.review }),
  });
  const tokenizer = validateTokenizer(budget.tokenizer);
  if (!tokenizer.ok) return reject("tokenizer_unsupported", tokenizer.message);
  const parsed = envelope.stdout.parsed;
  const binding: CursorBinding = {
    result_id: ctx.resultId,
    content_hash: hashContent(JSON.stringify(parsed ?? null)),
    schema_version: ENVELOPE_SCHEMA_VERSION,
    policy: hashContent(JSON.stringify({
      cmd: ctx.cmd, args: ctx.args, cwd: ctx.cwd,
      projection: ctx.projection?.ok ? ctx.projection.options : null,
      required: budget.required_fields ?? [],
    })),
  };

  let base = envelope;
  const info = tokenizerInfo(tokenizer.id);
  /** 탐색 중에는 예산 상한의 자릿수까지 보고서에 확보한다. */
  const estimate: BudgetReport = {
    requested: { max_tokens: budget.max_tokens, tokenizer: info.id },
    measured_tokens: budget.max_tokens, budget_met: true,
    tokenizer_id: info.id, tokenizer_version: info.version,
    tokenizer_exact: info.exact, tokenizer_scope: info.scope,
  };
  const input: ApplyBudgetInput = {
    value: parsed, budget: { ...budget, tokenizer: tokenizer.id },
    identityFields: [...(deps.registry.contractFor(ctx.cmd, ctx.args)?.rowFields ?? [])],
    resultId: ctx.resultId, binding,
    captureTruncated: envelope.truncated === true,
    silentEmpty: envelope.failure?.reason === "unrecognized_output",
    parseFailed: envelope.failure?.kind === "parse" && envelope.failure.reason === "parser_not_found",
    privacyApplied: ctx.maskRanges.length > 0,
    projectionOmitted: ctx.projectionOmitted,
    measure: (value, surface) => countJsonTokens(JSON.stringify({
      ...base, ...surface, budget: estimate, stdout: { ...base.stdout, parsed: value },
    }), tokenizer.id),
  };

  let outcome = applyBudget(input);
  /** 원문이 행을 밀어낸 경우에만 원문을 빼고 누락 안내까지 포함해 다시 계산한다. */
  if (outcome.error === "budget_exceeded" && budget.overflow !== "error" && parsed != null && (base.stdout.raw || base.stderr.raw)) {
    base = { ...base, stdout: { ...base.stdout, raw: "" }, stderr: { ...base.stderr, raw: "" } };
    input.rawOmitted = true;
    outcome = applyBudget(input);
  }
  if (outcome.continuationRows) {
    const saved = deps.results.putPage({ rows: outcome.continuationRows, binding });
    if (!saved.retained) {
      outcome = applyBudget({
        ...input, continuationUnavailable: `No continuation: ${saved.reason}. Narrow the result with where, select or limit.`,
      });
    }
  }
  const { value, report, omissions, continuation, error } = outcome;
  if (error) report.error = error;
  const response: ResponseEnvelope = {
    ...(error ? reject(error, omissions[0]!.reason) : { ...base, stdout: { ...base.stdout, parsed: value } }),
    budget: report, omission: omissions, ...(continuation && { continuation }),
  };
  /** 보고서 자체의 숫자 자릿수가 달라지면 최종 크기를 다시 센다. */
  const size = () => countJsonTokens(JSON.stringify(response), tokenizer.id);
  let measured = size();
  while (report.measured_tokens !== measured) {
    report.measured_tokens = measured;
    measured = size();
  }
  return response;
}
