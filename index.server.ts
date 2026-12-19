import type { PluginServerContext } from "@getpaseo/plugin/server";
import { contributeNextPrompt } from "./server/next-prompt";
import { contributeTurnState } from "./server/turn-state";

export default function contribute(server: PluginServerContext) {
  const removeNextPrompt = contributeNextPrompt(server);
  const removeTurnState = contributeTurnState(server);
  return () => {
    removeNextPrompt();
    removeTurnState();
  };
}
