import type { PluginServerContext } from "@getpaseo/plugin/server";

const instruction =
  "When replying directly to the user and your final reply leaves a concrete follow-up they may want to request, " +
  "append one final line in the format **Next prompt:** <one ready-to-send prompt in the user's language>. " +
  "Keep the prompt on a single line under 500 characters. Omit it if there is no useful follow-up " +
  "or the user requested an exact output format. Complete the current request first.";

export function contributeNextPrompt(server: PluginServerContext) {
  return server.addHook("agent.open.before", async ({ request }) => {
    if (request.provider !== "codex" || request.background || request.purpose !== "interactive") return;
    if (!request.capabilities.appendSystemPrompt) return;
    return {
      ...request,
      appendSystemPrompt: [...(request.appendSystemPrompt ?? []), instruction],
    };
  });
}
