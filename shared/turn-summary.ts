import type { AgentUsage } from "@getpaseo/protocol/agent-types";
import { z } from "zod";

export const turnSummaryMetadataKey = "paseo-one-dark-pro-glass-theme.turnSummary";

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
});

export type TurnSummaryCounts = z.infer<typeof turnSummaryCountsSchema>;
export type TurnSummaryMetadata = z.infer<typeof turnSummaryMetadataSchema>;

export interface TurnSummaryEntryInput {
  turnId?: string;
  item: {
    type: string;
    callId?: string;
    status?: string;
    detail?: {
      type: string;
      filePath?: string;
    };
  };
}

export interface TurnSummaryPart {
  key: keyof TurnSummaryCounts | "tokens" | "context" | "cost";
  text: string;
  tone: "muted" | "warning" | "danger";
}

export type TurnUsageInput = Readonly<AgentUsage>;

function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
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

  for (const item of toolCalls.values()) {
    const status = item.status;
    if (status === "failed") {
      failed += 1;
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

  const summary: TurnSummaryMetadata = {
    turnId,
    commands,
    filesEdited: editedFiles.size + anonymousEdits,
    filesRead: readFiles.size + anonymousReads,
    searches,
    fetches,
    subAgents,
    failed,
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
