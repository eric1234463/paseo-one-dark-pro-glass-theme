import type { PaseoApi } from "@getpaseo/client";
import type { JsonValue } from "@getpaseo/protocol/agent-types";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { extractNextPrompt, nextPromptMetadataKey } from "../shared/next-prompt";
import { summarizeTurnEntries, turnSummaryMetadataKey } from "../shared/turn-summary";

function hasMetadataKey(metadata: Record<string, JsonValue> | undefined, key: string): boolean {
  return Boolean(metadata && Object.hasOwn(metadata, key));
}

function buildClearPatch(metadata: Record<string, JsonValue> | undefined): Record<string, JsonValue> {
  const patch: Record<string, JsonValue> = {};
  if (hasMetadataKey(metadata, nextPromptMetadataKey)) patch[nextPromptMetadataKey] = null;
  if (hasMetadataKey(metadata, turnSummaryMetadataKey)) patch[turnSummaryMetadataKey] = null;
  return patch;
}

export function contributeTurnState(server: PluginServerContext) {
  const turnEpochs = new Map<string, number>();
  let warnedMetadataFailure = false;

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

  const removeBefore = server.addHook("agent.turn.before", async ({ agent }, { paseo }) => {
    if (agent.background || agent.parentAgentId) return;
    bumpEpoch(agent.id);
    await applyMetadataPatch(paseo, agent.id, buildClearPatch(agent.metadata));
  });

  const removeAfter = server.addHook("agent.turn.after", async ({ agent, turnId, outcome }, { paseo }) => {
    if (agent.background || agent.parentAgentId) return;
    const epoch = bumpEpoch(agent.id);
    if (outcome.kind !== "completed" || !turnId) {
      await applyMetadataPatch(paseo, agent.id, buildClearPatch(agent.metadata));
      return;
    }

    const { entries } = await paseo.agents.ref(agent.id).timeline.refetch({
      direction: "tail",
      limit: 1,
      wholeTurns: true,
    });
    if (turnEpochs.get(agent.id) !== epoch) return;

    const turnEntries = entries.filter((entry) => entry.turnId === turnId);
    if (turnEntries.length === 0) return;

    const summary = summarizeTurnEntries(turnEntries, turnId);
    const reply = agent.provider === "codex"
      ? turnEntries.findLast(({ item }) => item.type === "assistant_message")?.item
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
