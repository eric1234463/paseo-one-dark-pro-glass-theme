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
  key: keyof TurnSummaryCounts;
  text: string;
  tone: "muted" | "danger";
}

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
    if (status !== "completed" && status !== "failed") continue;
    if (status === "failed") failed += 1;

    const detail = item.detail;
    if (!detail) continue;
    switch (detail.type) {
      case "shell":
        commands += 1;
        break;
      case "edit":
      case "write": {
        if (status !== "completed") break;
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
  if (summary.failed > 0) {
    parts.push({ key: "failed", text: `${summary.failed} failed`, tone: "danger" });
  }
  return parts;
}

export function formatTurnSummaryAccessibilityLabel(summary: TurnSummaryCounts): string {
  const parts: string[] = [];
  if (summary.commands > 0) parts.push(pluralize(summary.commands, "command", "commands"));
  if (summary.filesEdited > 0) parts.push(pluralize(summary.filesEdited, "file edited", "files edited"));
  if (summary.filesRead > 0) parts.push(pluralize(summary.filesRead, "file read", "files read"));
  if (summary.searches > 0) parts.push(pluralize(summary.searches, "search", "searches"));
  if (summary.fetches > 0) parts.push(pluralize(summary.fetches, "fetch", "fetches"));
  if (summary.subAgents > 0) parts.push(pluralize(summary.subAgents, "sub-agent", "sub-agents"));
  if (summary.failed > 0) parts.push(`${summary.failed} failed`);
  return parts.length > 0 ? `Latest turn: ${parts.join(", ")}` : "Latest turn";
}
