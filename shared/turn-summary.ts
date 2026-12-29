import type { AgentUsage } from "@getpaseo/protocol/agent-types";
import { z } from "zod";

export const turnSummaryMetadataKey = "paseo-one-dark-pro-glass-theme.turnSummary";

export const MAX_TURN_SUMMARY_FAILURES = 5;
export const MAX_TURN_SUMMARY_EDITED_FILES = 10;

const MAX_TOOL_LENGTH = 64;
const MAX_TARGET_LENGTH = 160;
const MAX_REASON_LENGTH = 300;

export const turnSummaryFailureSchema = z.object({
  tool: z.string().min(1),
  target: z.string().optional(),
  reason: z.string().optional(),
  exitCode: z.number().int().optional(),
});

export const turnSummaryCountsSchema = z.object({
  commands: z.number().int().min(0),
  filesEdited: z.number().int().min(0),
  filesRead: z.number().int().min(0),
  searches: z.number().int().min(0),
  fetches: z.number().int().min(0),
  subAgents: z.number().int().min(0),
  failed: z.number().int().min(0),
});

export const turnSummaryMetadataSchema = turnSummaryCountsSchema.extend({
  turnId: z.string().min(1),
  failures: z.array(turnSummaryFailureSchema).optional(),
  editedFilePaths: z.array(z.string().min(1)).optional(),
});

export type TurnSummaryFailure = z.infer<typeof turnSummaryFailureSchema>;
export type TurnSummaryCounts = z.infer<typeof turnSummaryCountsSchema>;
export type TurnSummaryMetadata = z.infer<typeof turnSummaryMetadataSchema>;

export interface TurnSummaryEntryInput {
  turnId?: string;
  item: {
    type: string;
    callId?: string;
    name?: string;
    status?: string;
    error?: unknown;
    mcp?: {
      server: string;
      tool: string;
    };
    detail?: {
      type: string;
      filePath?: string;
      command?: string;
      output?: unknown;
      exitCode?: number | null;
      query?: string;
      url?: string;
      code?: number;
      codeText?: string;
      branchName?: string;
      log?: string;
      commands?: readonly {
        command?: string;
        status?: string;
        exitCode?: number | null;
        log?: string;
      }[];
      subAgentType?: string;
      description?: string;
      label?: string;
    };
  };
}

export interface TurnSummaryPart {
  key: keyof TurnSummaryCounts | "tokens" | "context" | "cost";
  text: string;
  tone: "muted" | "warning" | "danger";
  contextPercent?: number;
}

export type TurnUsageInput = Readonly<AgentUsage>;

function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function truncateStart(text: string, maxChars: number): string {
  const chars = Array.from(text);
  if (chars.length <= maxChars) return text;
  return `${chars.slice(0, Math.max(1, maxChars - 1)).join("").trimEnd()}…`;
}

function truncateTail(text: string, maxChars: number): string {
  const chars = Array.from(text);
  if (chars.length <= maxChars) return text;
  return `…${chars.slice(-(Math.max(1, maxChars - 1))).join("").trimStart()}`;
}

function normalizeInlineText(text: string | undefined, maxChars: number): string | undefined {
  if (!text) return undefined;
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (!collapsed) return undefined;
  return truncateStart(collapsed, maxChars);
}

function normalizePathText(filePath: string | undefined, maxChars: number): string | undefined {
  if (!filePath) return undefined;
  const trimmed = filePath.trim();
  if (!trimmed) return undefined;
  return truncateTail(trimmed, maxChars);
}

function humanizeToolName(name: string | undefined): string {
  const trimmed = name?.trim() ?? "";
  if (!trimmed) return "Tool";
  if (/[:./]/.test(trimmed) || trimmed.includes("__")) return trimmed;
  const words = trimmed
    .replace(/[._-]+/g, " ")
    .split(" ")
    .filter((segment) => segment.length > 0)
    .join(" ");
  if (!words) return "Tool";
  return words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();
}

function extractErrorText(error: unknown): string | undefined {
  if (error == null) return undefined;
  if (typeof error === "string") return error.trim() || undefined;
  if (typeof error === "object" && !Array.isArray(error)) {
    const record = error as Record<string, unknown>;
    for (const key of ["content", "message", "error"] as const) {
      if (typeof record[key] === "string" && record[key].trim()) {
        return record[key].trim();
      }
    }
  }
  try {
    const serialized = JSON.stringify(error);
    return serialized && serialized !== "{}" ? serialized : undefined;
  } catch {
    return String(error).trim() || undefined;
  }
}

function extractFailureDetail(item: TurnSummaryEntryInput["item"]): TurnSummaryFailure {
  const detail = item.detail;
  let tool: string;
  let target: string | undefined;
  let exitCode: number | undefined;
  let fallbackReason: string | undefined;
  let fallbackFromTail = false;

  switch (detail?.type) {
    case "shell":
      tool = "Shell";
      target = normalizeInlineText(detail.command, MAX_TARGET_LENGTH);
      if (typeof detail.exitCode === "number" && Number.isInteger(detail.exitCode)) {
        exitCode = detail.exitCode;
      }
      if (typeof detail.output === "string" && detail.output.trim()) {
        fallbackReason = detail.output.trim();
        fallbackFromTail = true;
      }
      break;
    case "read":
      tool = "Read";
      target = normalizePathText(detail.filePath, MAX_TARGET_LENGTH);
      break;
    case "edit":
      tool = "Edit";
      target = normalizePathText(detail.filePath, MAX_TARGET_LENGTH);
      break;
    case "write":
      tool = "Write";
      target = normalizePathText(detail.filePath, MAX_TARGET_LENGTH);
      break;
    case "search":
      tool = "Search";
      target = normalizeInlineText(detail.query, MAX_TARGET_LENGTH);
      break;
    case "fetch":
      tool = "Fetch";
      target = normalizeInlineText(detail.url, MAX_TARGET_LENGTH);
      if (typeof detail.code === "number" && Number.isFinite(detail.code)) {
        fallbackReason = detail.codeText?.trim()
          ? `HTTP ${detail.code} ${detail.codeText.trim()}`
          : `HTTP ${detail.code}`;
      } else if (detail.codeText?.trim()) {
        fallbackReason = detail.codeText.trim();
      }
      break;
    case "worktree_setup": {
      tool = "Worktree setup";
      const failedCmd = detail.commands?.find((cmd) => cmd.status === "failed");
      target = normalizeInlineText(failedCmd?.command ?? detail.branchName, MAX_TARGET_LENGTH);
      if (typeof failedCmd?.exitCode === "number" && Number.isInteger(failedCmd.exitCode)) {
        exitCode = failedCmd.exitCode;
      }
      const log = failedCmd?.log?.trim() || detail.log?.trim();
      if (log) {
        fallbackReason = log;
        fallbackFromTail = true;
      }
      break;
    }
    case "sub_agent":
      tool = detail.subAgentType?.trim() || "Task";
      target = normalizeInlineText(detail.description, MAX_TARGET_LENGTH);
      if (detail.log?.trim()) {
        fallbackReason = detail.log.trim();
        fallbackFromTail = true;
      }
      break;
    case "plan":
      tool = "Plan";
      break;
    case "plain_text":
      tool = item.mcp ? `${item.mcp.server}.${item.mcp.tool}` : humanizeToolName(item.name);
      target = normalizeInlineText(detail.label, MAX_TARGET_LENGTH);
      break;
    default:
      tool = item.mcp ? `${item.mcp.server}.${item.mcp.tool}` : humanizeToolName(item.name);
      if (typeof detail?.output === "string" && detail.output.trim()) {
        fallbackReason = detail.output.trim();
        fallbackFromTail = true;
      }
      break;
  }

  const explicitError = extractErrorText(item.error);
  const rawReason = explicitError ?? fallbackReason;
  const reason = rawReason
    ? (explicitError || !fallbackFromTail
      ? truncateStart(rawReason, MAX_REASON_LENGTH)
      : truncateTail(rawReason, MAX_REASON_LENGTH))
    : undefined;

  return {
    tool: truncateStart(tool, MAX_TOOL_LENGTH),
    ...(target ? { target } : {}),
    ...(reason ? { reason } : {}),
    ...(exitCode !== undefined ? { exitCode } : {}),
  };
}

export function isTurnSummaryVisibleStatus(status: string | undefined | null): boolean {
  return status === "idle" || status === "closed";
}

export function summarizeTurnEntries(
  entries: readonly TurnSummaryEntryInput[],
  turnId: string,
): TurnSummaryMetadata | null {
  if (!turnId) return null;
  const toolCalls = new Map<string, TurnSummaryEntryInput["item"]>();
  entries.forEach((entry, index) => {
    if (entry.turnId !== turnId || entry.item.type !== "tool_call" || !entry.item.detail) return;
    const key = entry.item.callId ? `call:${entry.item.callId}` : `idx:${index}`;
    toolCalls.set(key, entry.item);
  });

  let commands = 0;
  const editedFiles = new Set<string>();
  let anonymousEdits = 0;
  const readFiles = new Set<string>();
  let anonymousReads = 0;
  let searches = 0;
  let fetches = 0;
  let subAgents = 0;
  let failed = 0;
  const failures: TurnSummaryFailure[] = [];

  for (const item of toolCalls.values()) {
    const status = item.status;
    if (status === "failed") {
      failed += 1;
      if (failures.length < MAX_TURN_SUMMARY_FAILURES) {
        failures.push(extractFailureDetail(item));
      }
      continue;
    }
    if (status !== "completed") continue;

    const detail = item.detail;
    if (!detail) continue;
    switch (detail.type) {
      case "shell":
        commands += 1;
        break;
      case "edit":
      case "write": {
        const path = detail.filePath?.trim() ?? "";
        if (path) editedFiles.add(path);
        else anonymousEdits += 1;
        break;
      }
      case "read": {
        const path = detail.filePath?.trim() ?? "";
        if (path) readFiles.add(path);
        else anonymousReads += 1;
        break;
      }
      case "search":
        searches += 1;
        break;
      case "fetch":
        fetches += 1;
        break;
      case "sub_agent":
        subAgents += 1;
        break;
      default:
        break;
    }
  }

  const editedFilePaths = [...editedFiles]
    .slice(0, MAX_TURN_SUMMARY_EDITED_FILES)
    .map((filePath) => normalizePathText(filePath, MAX_TARGET_LENGTH))
    .filter((filePath): filePath is string => Boolean(filePath));

  const summary: TurnSummaryMetadata = {
    turnId,
    commands,
    filesEdited: editedFiles.size + anonymousEdits,
    filesRead: readFiles.size + anonymousReads,
    searches,
    fetches,
    subAgents,
    failed,
    ...(failures.length > 0 ? { failures } : {}),
    ...(editedFilePaths.length > 0 ? { editedFilePaths } : {}),
  };
  const total =
    summary.commands +
    summary.filesEdited +
    summary.filesRead +
    summary.searches +
    summary.fetches +
    summary.subAgents +
    summary.failed;
  return total > 0 ? summary : null;
}

export function formatTurnSummaryParts(summary: TurnSummaryCounts): TurnSummaryPart[] {
  const parts: TurnSummaryPart[] = [];
  if (summary.failed > 0) {
    parts.push({ key: "failed", text: `${summary.failed} failed`, tone: "danger" });
  }
  if (summary.commands > 0) {
    parts.push({ key: "commands", text: pluralize(summary.commands, "cmd", "cmds"), tone: "muted" });
  }
  if (summary.filesEdited > 0) {
    parts.push({
      key: "filesEdited",
      text: pluralize(summary.filesEdited, "file edited", "files edited"),
      tone: "muted",
    });
  }
  if (summary.filesRead > 0) {
    parts.push({
      key: "filesRead",
      text: pluralize(summary.filesRead, "file read", "files read"),
      tone: "muted",
    });
  }
  if (summary.searches > 0) {
    parts.push({
      key: "searches",
      text: pluralize(summary.searches, "search", "searches"),
      tone: "muted",
    });
  }
  if (summary.fetches > 0) {
    parts.push({
      key: "fetches",
      text: pluralize(summary.fetches, "fetch", "fetches"),
      tone: "muted",
    });
  }
  if (summary.subAgents > 0) {
    parts.push({
      key: "subAgents",
      text: pluralize(summary.subAgents, "sub-agent", "sub-agents"),
      tone: "muted",
    });
  }
  return parts;
}

function isNonNegativeFinite(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function formatTokenCount(count: number): string {
  if (count < 1000) return String(Math.round(count));
  if (count < 100_000) return `${Number((count / 1000).toFixed(1))}k`;
  if (count < 1_000_000) return `${Math.round(count / 1000)}k`;
  return `${Number((count / 1_000_000).toFixed(2))}M`;
}

function formatUsageParts(
  usage: TurnUsageInput | null | undefined,
  accessible: boolean,
): TurnSummaryPart[] {
  if (!usage) return [];
  const { inputTokens, outputTokens, contextWindowUsedTokens, contextWindowMaxTokens, totalCostUsd } = usage;
  const parts: TurnSummaryPart[] = [];
  const input = isNonNegativeFinite(inputTokens) ? inputTokens : undefined;
  const output = isNonNegativeFinite(outputTokens) ? outputTokens : undefined;
  if ((input ?? 0) > 0 || (output ?? 0) > 0) {
    const tokens: string[] = [];
    if (input !== undefined) tokens.push(`${formatTokenCount(input)} ${accessible ? "input" : "in"}`);
    if (output !== undefined) tokens.push(`${formatTokenCount(output)} ${accessible ? "output" : "out"}`);
    parts.push({
      key: "tokens",
      text: accessible ? `${tokens.join(" and ")} tokens` : `${tokens.join(" / ")} tokens`,
      tone: "muted",
    });
  }
  if (
    isNonNegativeFinite(contextWindowUsedTokens) &&
    isNonNegativeFinite(contextWindowMaxTokens) &&
    contextWindowMaxTokens > 0
  ) {
    const ratio = contextWindowUsedTokens / contextWindowMaxTokens;
    const pct = Math.min(100, Math.round(ratio * 100));
    parts.push({
      key: "context",
      text: accessible ? `${pct}% context used` : `Context ${pct}%`,
      tone: ratio >= 0.85 ? "warning" : "muted",
      ...(accessible ? {} : { contextPercent: pct }),
    });
  }
  if (isNonNegativeFinite(totalCostUsd) && totalCostUsd > 0) {
    parts.push({
      key: "cost",
      text: totalCostUsd < 0.01 ? (accessible ? "less than $0.01" : "<$0.01") : `$${totalCostUsd.toFixed(2)}`,
      tone: "muted",
    });
  }
  return parts;
}

export function formatTurnUsageParts(usage: TurnUsageInput | null | undefined): TurnSummaryPart[] {
  return formatUsageParts(usage, false);
}

export function formatFailureCopyText(failure: TurnSummaryFailure): string {
  const header = failure.exitCode !== undefined ? `${failure.tool} (exit ${failure.exitCode})` : failure.tool;
  const lines = [header];
  if (failure.target) lines.push(failure.target);
  if (failure.reason) lines.push(failure.reason);
  return lines.join("\n");
}

export function formatFailureFixPrompt(failure: TurnSummaryFailure): string {
  const subject = failure.target ? `${failure.tool} (${failure.target})` : failure.tool;
  const detail = failure.reason
    ? ` Error: ${failure.reason}`
    : failure.exitCode !== undefined
      ? ` Exit code: ${failure.exitCode}.`
      : "";
  return `Please investigate and fix the failed ${subject} call.${detail}`;
}

export function formatTurnSummaryAccessibilityLabel(
  summary: TurnSummaryCounts,
  usage?: TurnUsageInput | null,
): string {
  const parts: string[] = [];
  if (summary.failed > 0) parts.push(pluralize(summary.failed, "failed tool call", "failed tool calls"));
  if (summary.commands > 0) parts.push(pluralize(summary.commands, "command", "commands"));
  if (summary.filesEdited > 0) parts.push(pluralize(summary.filesEdited, "file edited", "files edited"));
  if (summary.filesRead > 0) parts.push(pluralize(summary.filesRead, "file read", "files read"));
  if (summary.searches > 0) parts.push(pluralize(summary.searches, "search", "searches"));
  if (summary.fetches > 0) parts.push(pluralize(summary.fetches, "fetch", "fetches"));
  if (summary.subAgents > 0) parts.push(pluralize(summary.subAgents, "sub-agent", "sub-agents"));
  parts.push(...formatUsageParts(usage, true).map(({ text }) => text));
  return parts.length > 0 ? `Latest turn: ${parts.join(", ")}` : "Latest turn";
}
