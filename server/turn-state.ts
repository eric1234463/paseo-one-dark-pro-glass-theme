import type { PaseoAgentTimelineHandle, PaseoApi } from "@getpaseo/client";
import type { JsonValue } from "@getpaseo/protocol/agent-types";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { extractNextPrompt, nextPromptMetadataKey } from "../shared/next-prompt";
import { summarizeTurnEntries, turnSummaryMetadataKey } from "../shared/turn-summary";

const MAX_TURN_PAGES = 10;

function hasMetadataKey(metadata: Record<string, JsonValue> | undefined, key: string): boolean {
  return Boolean(metadata && Object.hasOwn(metadata, key));
}

function buildClearPatch(metadata: Record<string, JsonValue> | undefined): Record<string, JsonValue> {
  const patch: Record<string, JsonValue> = {};
  if (hasMetadataKey(metadata, nextPromptMetadataKey)) patch[nextPromptMetadataKey] = null;
  if (hasMetadataKey(metadata, turnSummaryMetadataKey)) patch[turnSummaryMetadataKey] = null;
  return patch;
}

async function fetchTurnEntries(
  timeline: PaseoAgentTimelineHandle,
  turnId: string,
  isCurrent: () => boolean,
  signal?: AbortSignal,
) {
  if (!isCurrent()) return null;
  if (typeof timeline.pages !== "function") {
    const { entries } = await timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true });
    return isCurrent() ? { entries: entries.filter((entry) => entry.turnId === turnId), capped: false } : null;
  }

  const newestFirst: Awaited<ReturnType<PaseoAgentTimelineHandle["refetch"]>>["entries"] = [];
  let pageCount = 0;
  for await (const { entries, hasOlder } of timeline.pages({ wholeTurns: true, signal })) {
    if (!isCurrent()) return null;
    pageCount += 1;
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i];
      if (entry.turnId === turnId) {
        newestFirst.push(entry);
      } else if (newestFirst.length > 0 && entry.turnId) {
        // We have reached an older turn. Reverse the collected entries for chronological processing.
        return { entries: newestFirst.reverse(), capped: false };
      }
    }
    if (newestFirst.length === 0 || hasOlder === false) break;
    if (pageCount >= MAX_TURN_PAGES) return { entries: newestFirst.reverse(), capped: true };
    if (!isCurrent()) return null;
  }
  return isCurrent() ? { entries: newestFirst.reverse(), capped: false } : null;
}

export function contributeTurnState(server: PluginServerContext) {
  const turnEpochs = new Map<string, number>();
  let warnedMetadataFailure = false;
  let warnedTimelineFailure = false;

  const bumpEpoch = (agentId: string) => {
    const next = (turnEpochs.get(agentId) ?? 0) + 1;
    turnEpochs.set(agentId, next);
    return next;
  };

  const applyMetadataPatch = async (
    paseo: PaseoApi,
    agentId: string,
    patch: Record<string, JsonValue>,
  ) => {
    if (Object.keys(patch).length === 0) return;
    const handle = paseo.agents.ref(agentId);
    try {
      await handle.setMetadata(patch);
    } catch (error) {
      if (!warnedMetadataFailure) {
        warnedMetadataFailure = true;
        console.warn("[t3-soft] Unable to update agent metadata:", error instanceof Error ? error.message : String(error));
      }
    }
  };

  const removeBefore = server.addHook("agent.turn.before", async ({ agent }, context) => {
    if (agent.background || agent.parentAgentId) return;
    bumpEpoch(agent.id);
    if (context.signal?.aborted) return;
    const paseo = server.paseo ?? context.paseo;
    await applyMetadataPatch(paseo, agent.id, buildClearPatch(agent.metadata));
  });

  const removeAfter = server.addHook("agent.turn.after", async ({ agent, turnId, outcome }, context) => {
    const { signal } = context;
    if (agent.background || agent.parentAgentId || signal?.aborted) return;
    const paseo = server.paseo ?? context.paseo;
    const epoch = bumpEpoch(agent.id);
    if (outcome.kind !== "completed" || !turnId) {
      await applyMetadataPatch(paseo, agent.id, buildClearPatch(agent.metadata));
      return;
    }

    const isCurrent = () => !signal?.aborted && turnEpochs.get(agent.id) === epoch;
    let turn;
    try {
      turn = await fetchTurnEntries(paseo.agents.ref(agent.id).timeline, turnId, isCurrent, signal);
    } catch (error) {
      const aborted = typeof error === "object" && error !== null && "name" in error && error.name === "AbortError";
      if (!aborted && isCurrent() && !warnedTimelineFailure) {
        warnedTimelineFailure = true;
        console.warn("[t3-soft] Unable to fetch turn timeline:", error instanceof Error ? error.message : String(error));
      }
      return;
    }
    if (!isCurrent() || !turn?.entries.length) return;

    // A capped walk still found the newest entries, but cannot produce reliable tool counts.
    const summary = turn.capped ? null : summarizeTurnEntries(turn.entries, turnId);
    const reply = agent.provider === "codex"
      ? turn.entries.findLast(({ item }) => item.type === "assistant_message")?.item
      : undefined;
    const prompt = reply?.type === "assistant_message" ? extractNextPrompt(reply.text) : null;

    const patch: Record<string, JsonValue> = {};
    if (summary) {
      patch[turnSummaryMetadataKey] = summary;
    } else if (hasMetadataKey(agent.metadata, turnSummaryMetadataKey)) {
      patch[turnSummaryMetadataKey] = null;
    }
    if (prompt) {
      patch[nextPromptMetadataKey] = { turnId, prompt };
    } else if (hasMetadataKey(agent.metadata, nextPromptMetadataKey)) {
      patch[nextPromptMetadataKey] = null;
    }

    await applyMetadataPatch(paseo, agent.id, patch);
  });

  const removeArchive = server.addHook("agent.archive.after", async ({ agent }) => {
    turnEpochs.delete(agent.id);
  });

  return () => {
    removeBefore();
    removeAfter();
    removeArchive();
    turnEpochs.clear();
  };
}
