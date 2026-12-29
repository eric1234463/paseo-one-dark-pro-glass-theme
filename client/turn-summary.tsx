import type { PluginChatFooterItemProps, PluginClientContext } from "@getpaseo/plugin/client";
import { useAgent } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import {
  formatTurnSummaryAccessibilityLabel,
  formatTurnSummaryParts,
  formatTurnUsageParts,
  isTurnSummaryVisibleStatus,
  turnSummaryMetadataKey,
  turnSummaryMetadataSchema,
} from "../shared/turn-summary";

function TurnSummaryFooter({ agentId, theme }: PluginChatFooterItemProps) {
  const agentState = useAgent(agentId, (agent) => ({
    status: agent.status,
    rawSummary: agent.metadata?.[turnSummaryMetadataKey],
    lastUsage: agent.lastUsage,
  }));
  if (!agentState || !isTurnSummaryVisibleStatus(agentState.status)) return null;

  const parsed = turnSummaryMetadataSchema.safeParse(agentState.rawSummary);
  if (!parsed.success) return null;

  const parts = formatTurnSummaryParts(parsed.data);
  if (parts.length === 0) return null;
  parts.push(...formatTurnUsageParts(agentState.lastUsage));

  const colors = theme.colors;
  const partColors = {
    muted: colors.foregroundMuted,
    warning: colors.statusWarning,
    danger: colors.statusDanger,
  };
  const hasFailed = parsed.data.failed > 0;
  const fontSize = theme.fontSize?.sm ?? 12;

  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={formatTurnSummaryAccessibilityLabel(parsed.data, agentState.lastUsage)}
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 6,
        marginTop: 8,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
      }}
    >
      <Icon
        name={hasFailed ? "CircleAlert" : "CircleCheck"}
        size={13}
        color={hasFailed ? colors.statusDanger : colors.foregroundMuted}
      />
      {parts.map((part, index) => (
        <View key={part.key} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {index > 0 ? (
            <Text style={{ fontSize, color: colors.foregroundMuted }}>·</Text>
          ) : null}
          <Text
            style={{
              fontSize,
              fontWeight: part.tone === "muted" ? "400" : "600",
              fontVariant: ["tabular-nums"],
              color: partColors[part.tone],
            }}
          >
            {part.text}
          </Text>
        </View>
      ))}
    </View>
  );
}

export function contributeTurnSummary(client: PluginClientContext) {
  if (typeof client.addChatFooterItem !== "function") return () => {};
  return client.addChatFooterItem({
    id: "turn-summary",
    Component: TurnSummaryFooter,
  });
}
