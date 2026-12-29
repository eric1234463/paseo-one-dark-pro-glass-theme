import type { PluginClientContext, PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { useComposers } from "@getpaseo/plugin/client";
import { Icon, Markdown } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import { z } from "zod";
import { extractMalformedToolCalls } from "../shared/malformed-tool-call";

const kind = "malformed-tool-call";

const schema = z.object({
  text: z.string(),
  toolNames: z.array(z.string()),
});

// Renders an assistant message that contained raw `<atem:function_calls>`
// XML: the surrounding prose (rendered as Markdown, as Paseo would render
// the original message) plus a warning naming the calls that were
// emitted as text instead of native tool calls and therefore not executed.
function MalformedToolCall({ agentId, item, theme, workspaceId }: PluginTimelineItemProps<z.infer<typeof schema>>) {
  const { text, toolNames } = item.data;
  const composers = typeof useComposers === "function" ? useComposers({ agentId }) : [];
  const composer = composers[0] ?? null;
  const draftEmpty = composer !== null && composer.prompt.length === 0;
  const colors = theme.colors;
  const smallFontSize = theme.fontSize?.sm ?? 12;
  const label = toolNames.length > 0 ? toolNames.join(", ") : "unknown tool";

  const handleDraftRetry = () => {
    if (!composer || composer.prompt.length > 0) return;
    const prompt = `Please retry the tool call (${label}) using a native tool call.`;
    composer.setPrompt(prompt);
    void Promise.resolve(composer.focus({ selection: { start: prompt.length, end: prompt.length } })).catch(() => {});
  };

  return (
    <View style={{ gap: 4 }}>
      {text ? <Markdown {...(workspaceId === undefined ? {} : { workspace: workspaceId })}>{text}</Markdown> : null}
      <View style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 8,
        backgroundColor: colors.surface1,
        borderColor: colors.border,
        borderLeftColor: colors.statusWarning,
        borderWidth: 1,
        borderRadius: 8,
        paddingHorizontal: 10,
        paddingVertical: 8,
      }}>
        <View style={{ marginTop: 2 }}>
          <Icon name="CircleAlert" size={12} color={colors.statusWarning} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <Text style={{ fontSize: smallFontSize, fontWeight: "600", color: colors.statusWarning }}>
            Tool call not run
          </Text>
          <Text style={{ fontSize: smallFontSize, color: colors.foregroundMuted }}>
            {`The model printed the tool call (${label}) as text. Ask the agent to retry if needed.`}
          </Text>
        </View>
        {draftEmpty ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Draft retry prompt for ${label}`}
            hitSlop={6}
            onPress={handleDraftRetry}
            style={({ pressed }) => ({
              flexShrink: 0,
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: pressed ? colors.surface2 : colors.surface0,
            })}
          >
            <Text style={{ fontSize: smallFontSize, fontWeight: "500", color: colors.foreground }}>
              Draft retry
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

export function contributeMalformedToolCall(client: PluginClientContext) {
  const removeTransformer = client.addTimelineTransformer({
    id: kind,
    query: { itemType: "assistant_message" },
    transform: ({ item }) => {
      const extracted = extractMalformedToolCalls(item.text ?? "");
      if (!extracted) return undefined;
      return {
        items: [{
          type: "plugin",
          kind,
          version: 1,
          data: {
            text: extracted.cleanedText,
            toolNames: extracted.toolNames,
          },
        }],
      };
    },
  });
  const removeRenderer = client.addTimelineRenderer({ kind, version: 1, schema, Component: MalformedToolCall });
  return () => {
    removeTransformer();
    removeRenderer();
  };
}
