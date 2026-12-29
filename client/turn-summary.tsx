import type { PluginChatFooterItemProps, PluginClientContext } from "@getpaseo/plugin/client";
import { useAgent } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { TextStyle } from "react-native";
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

  const activity = formatTurnSummaryParts(parsed.data);
  if (activity.length === 0) return null;
  const usage = formatTurnUsageParts(agentState.lastUsage);

  const colors = theme.colors;
  const partColors = {
    muted: colors.foregroundMuted,
    warning: colors.statusWarning,
    danger: colors.statusDanger,
  };
  const hasFailed = parsed.data.failed > 0;
  const highContext = usage.some(({ tone }) => tone === "warning");
  const textStyle: TextStyle = {
    fontSize: theme.fontSize?.sm ?? 12,
    fontVariant: ["tabular-nums"],
    color: colors.foregroundMuted,
  };
  const rowStyle = { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8, rowGap: 4 } as const;

  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={formatTurnSummaryAccessibilityLabel(parsed.data, agentState.lastUsage)}
      style={{
        gap: 4,
        marginTop: 8,
        padding: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.border,
        borderLeftColor: hasFailed ? colors.statusDanger : highContext ? colors.statusWarning : colors.border,
        backgroundColor: colors.surface1,
      }}
    >
      <View style={rowStyle}>
        <Text style={textStyle}>Last turn</Text>
        {activity.map((part) => part.key === "failed" ? (
          <View key={part.key} style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 4,
            paddingHorizontal: 4,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: colors.statusDanger,
            backgroundColor: colors.surface2,
          }}>
            <Icon name="CircleAlert" size={12} color={colors.statusDanger} />
            <Text style={[textStyle, { fontWeight: "600", color: colors.statusDanger }]}>{part.text}</Text>
          </View>
        ) : (
          <Text key={part.key} style={textStyle}>{part.text}</Text>
        ))}
      </View>
      {usage.length > 0 ? (
        <View style={[rowStyle, { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 4 }]}>
          {usage.map((part) => (
            <View key={part.key} style={{ flexDirection: "row", alignItems: "center", gap: 4, minWidth: 0 }}>
              {part.tone === "warning" ? <Icon name="TriangleAlert" size={12} color={colors.statusWarning} /> : null}
              <Text style={[textStyle, { flexShrink: 1, color: partColors[part.tone] }]}>{part.text}</Text>
            </View>
          ))}
        </View>
      ) : null}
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
