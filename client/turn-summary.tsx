import type { PluginChatFooterItemProps, PluginClientContext } from "@getpaseo/plugin/client";
import { useAgent, useComposers } from "@getpaseo/plugin/client";
import { copyText, Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import type { TextStyle } from "react-native";
import { Pressable, ScrollView, Text, View } from "react-native";
import {
  formatFailureCopyText,
  formatFailureFixPrompt,
  formatTurnSummaryAccessibilityLabel,
  formatTurnSummaryParts,
  formatTurnUsageParts,
  isTurnSummaryVisibleStatus,
  turnSummaryMetadataKey,
  turnSummaryMetadataSchema,
  type TurnSummaryFailure,
} from "../shared/turn-summary";

type ExpandedDrawerState = { turnId: string; section: "failures" | "edits" } | null;

function TurnSummaryFooter({ agentId, theme }: PluginChatFooterItemProps) {
  const [expandedDrawer, setExpandedDrawer] = useState<ExpandedDrawerState>(null);
  const [copiedIndex, setCopiedIndex] = useState<{ turnId: string; index: number } | null>(null);
  const agentState = useAgent(agentId, (agent) => ({
    status: agent.status,
    rawSummary: agent.metadata?.[turnSummaryMetadataKey],
    lastUsage: agent.lastUsage,
  }));
  const composers = typeof useComposers === "function" ? useComposers({ agentId }) : [];
  const composer = composers[0] ?? null;
  const draftEmpty = composer !== null && composer.prompt.length === 0;

  useEffect(() => {
    if (!copiedIndex) return;
    const timeout = setTimeout(() => setCopiedIndex(null), 1500);
    return () => clearTimeout(timeout);
  }, [copiedIndex]);

  if (!agentState || !isTurnSummaryVisibleStatus(agentState.status)) return null;

  const parsed = turnSummaryMetadataSchema.safeParse(agentState.rawSummary);
  if (!parsed.success) return null;

  const activity = formatTurnSummaryParts(parsed.data);
  if (activity.length === 0) return null;
  const usage = formatTurnUsageParts(agentState.lastUsage);
  const failures = parsed.data.failures ?? [];
  const editedFilePaths = parsed.data.editedFilePaths ?? [];
  const canExpandFailures = parsed.data.failed > 0 && failures.length > 0;
  const canExpandEdits = parsed.data.filesEdited > 0 && editedFilePaths.length > 0;
  const hasInteractiveControls = canExpandFailures || canExpandEdits;
  const activeSection = expandedDrawer?.turnId === parsed.data.turnId ? expandedDrawer.section : null;
  const failuresExpanded = canExpandFailures && activeSection === "failures";
  const editsExpanded = canExpandEdits && activeSection === "edits";
  const remainingFailures = Math.max(0, parsed.data.failed - failures.length);
  const remainingEdits = Math.max(0, parsed.data.filesEdited - editedFilePaths.length);

  const toggleSection = (section: "failures" | "edits") => {
    setExpandedDrawer((current) =>
      current?.turnId === parsed.data.turnId && current.section === section
        ? null
        : { turnId: parsed.data.turnId, section },
    );
  };

  const handleCopyFailure = async (failure: TurnSummaryFailure, index: number) => {
    if (typeof copyText !== "function") return;
    try {
      await copyText(formatFailureCopyText(failure));
      setCopiedIndex({ turnId: parsed.data.turnId, index });
    } catch {
      // Ignore clipboard failures in footer controls.
    }
  };

  const handleDraftFix = (failure: TurnSummaryFailure) => {
    if (!composer || composer.prompt.length > 0) return;
    const prompt = formatFailureFixPrompt(failure);
    composer.setPrompt(prompt);
    void Promise.resolve(composer.focus({ selection: { start: prompt.length, end: prompt.length } })).catch(() => {});
  };

  const colors = theme.colors;
  const partColors = {
    muted: colors.foregroundMuted,
    warning: colors.statusWarning,
    danger: colors.statusDanger,
  };
  const hasFailed = parsed.data.failed > 0;
  const highContext = usage.some(({ tone }) => tone === "warning");
  const smallFontSize = theme.fontSize?.sm ?? 12;
  const codeFontSize = theme.fontSize?.code ?? 12;
  const textStyle: TextStyle = {
    fontSize: smallFontSize,
    fontVariant: ["tabular-nums"],
    color: colors.foregroundMuted,
  };
  const activityRowStyle = {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: 10,
    rowGap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
  } as const;
  const usageRowStyle = {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: 12,
    rowGap: 4,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingHorizontal: 10,
    paddingVertical: 6,
  } as const;
  const accessibilityLabel = formatTurnSummaryAccessibilityLabel(parsed.data, agentState.lastUsage);

  return (
    <View
      accessible={!hasInteractiveControls}
      accessibilityRole={hasInteractiveControls ? undefined : "text"}
      accessibilityLabel={hasInteractiveControls ? undefined : accessibilityLabel}
      style={{
        marginTop: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.border,
        borderLeftColor: hasFailed ? colors.statusDanger : highContext ? colors.statusWarning : colors.border,
        backgroundColor: colors.surface1,
        overflow: "hidden",
      }}
    >
      <View style={activityRowStyle}>
        <Text style={textStyle}>Last turn</Text>
        {activity.map((part) => {
          if (part.key === "failed") {
            const pillContent = (
              <>
                <Icon name="CircleAlert" size={12} color={colors.statusDanger} />
                <Text style={[textStyle, { fontWeight: "600", color: colors.statusDanger }]}>{part.text}</Text>
                {canExpandFailures ? (
                  <Icon name={failuresExpanded ? "ChevronDown" : "ChevronRight"} size={12} color={colors.statusDanger} />
                ) : null}
              </>
            );
            const pillStyle = {
              flexDirection: "row" as const,
              alignItems: "center" as const,
              gap: 4,
              paddingHorizontal: 6,
              paddingVertical: 2,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: colors.statusDanger,
              backgroundColor: colors.surface2,
            };
            return canExpandFailures ? (
              <Pressable
                key={part.key}
                accessibilityRole="button"
                accessibilityLabel={accessibilityLabel}
                accessibilityHint={failuresExpanded ? "Collapses failed tool call details" : "Expands failed tool call details"}
                accessibilityState={{ expanded: failuresExpanded }}
                hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                onPress={() => toggleSection("failures")}
                style={({ pressed }) => ({
                  ...pillStyle,
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                {pillContent}
              </Pressable>
            ) : (
              <View key={part.key} style={pillStyle}>
                {pillContent}
              </View>
            );
          }

          if (part.key === "filesEdited" && canExpandEdits) {
            return (
              <Pressable
                key={part.key}
                accessibilityRole="button"
                accessibilityLabel={`${part.text} in last turn`}
                accessibilityHint={editsExpanded ? "Collapses edited files list" : "Expands edited files list"}
                accessibilityState={{ expanded: editsExpanded }}
                hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                onPress={() => toggleSection("edits")}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingHorizontal: 6,
                  paddingVertical: 2,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: editsExpanded ? colors.accent : colors.border,
                  backgroundColor: pressed ? colors.surface2 : colors.surface0,
                })}
              >
                <Text style={[textStyle, { color: editsExpanded ? colors.foreground : colors.foregroundMuted }]}>
                  {part.text}
                </Text>
                <Icon
                  name={editsExpanded ? "ChevronDown" : "ChevronRight"}
                  size={12}
                  color={editsExpanded ? colors.foreground : colors.foregroundMuted}
                />
              </Pressable>
            );
          }

          return (
            <Text key={part.key} style={textStyle}>{part.text}</Text>
          );
        })}
      </View>

      {failuresExpanded ? (
        <View style={{
          borderTopWidth: 1,
          borderTopColor: colors.border,
          backgroundColor: colors.surface0,
        }}>
          <ScrollView
            nestedScrollEnabled
            style={{ maxHeight: 220 }}
            contentContainerStyle={{ padding: 8, gap: 6 }}
          >
            {failures.map((failure, index) => {
              const isCopied = copiedIndex?.turnId === parsed.data.turnId && copiedIndex.index === index;
              return (
                <View
                  key={`${failure.tool}-${index}`}
                  style={{
                    gap: 4,
                    padding: 8,
                    borderRadius: 6,
                    borderWidth: 1,
                    borderColor: colors.border,
                    borderLeftColor: colors.statusDanger,
                    backgroundColor: colors.surface1,
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}>
                      <Text style={[textStyle, { fontWeight: "600", color: colors.statusDanger }]}>
                        {failure.tool}
                      </Text>
                      {failure.exitCode !== undefined ? (
                        <Text style={[textStyle, {
                          paddingHorizontal: 5,
                          paddingVertical: 1,
                          borderRadius: 4,
                          backgroundColor: colors.surface2,
                          color: colors.foregroundMuted,
                        }]}>
                          {`exit ${failure.exitCode}`}
                        </Text>
                      ) : null}
                    </View>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 }}>
                      {typeof copyText === "function" ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Copy ${failure.tool} failure details`}
                          hitSlop={6}
                          onPress={() => void handleCopyFailure(failure, index)}
                          style={({ pressed }) => ({
                            paddingHorizontal: 6,
                            paddingVertical: 2,
                            borderRadius: 4,
                            borderWidth: 1,
                            borderColor: colors.border,
                            backgroundColor: pressed ? colors.surface2 : colors.surface0,
                          })}
                        >
                          <Text style={[textStyle, { color: colors.foregroundMuted }]}>
                            {isCopied ? "Copied" : "Copy"}
                          </Text>
                        </Pressable>
                      ) : null}
                      {draftEmpty ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Draft fix prompt for ${failure.tool} failure`}
                          hitSlop={6}
                          onPress={() => handleDraftFix(failure)}
                          style={({ pressed }) => ({
                            paddingHorizontal: 6,
                            paddingVertical: 2,
                            borderRadius: 4,
                            borderWidth: 1,
                            borderColor: colors.border,
                            backgroundColor: pressed ? colors.surface2 : colors.surface0,
                          })}
                        >
                          <Text style={[textStyle, { color: colors.foreground }]}>Draft fix</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                  {failure.target ? (
                    <Text
                      selectable
                      style={{
                        fontFamily: "monospace",
                        fontSize: codeFontSize,
                        lineHeight: Math.round(codeFontSize * 1.4),
                        color: colors.foreground,
                      }}
                    >
                      {failure.target}
                    </Text>
                  ) : null}
                  {failure.reason ? (
                    <Text
                      selectable
                      style={{
                        fontSize: smallFontSize,
                        lineHeight: Math.round(smallFontSize * 1.45),
                        color: colors.foregroundMuted,
                      }}
                    >
                      {failure.reason}
                    </Text>
                  ) : failure.exitCode === undefined ? (
                    <Text style={[textStyle, { color: colors.foregroundMuted }]}>
                      Failed without an error message
                    </Text>
                  ) : null}
                </View>
              );
            })}
            {remainingFailures > 0 ? (
              <Text style={[textStyle, { paddingHorizontal: 2, color: colors.foregroundMuted }]}>
                {`+${remainingFailures} more failed ${remainingFailures === 1 ? "call" : "calls"} in timeline`}
              </Text>
            ) : null}
          </ScrollView>
        </View>
      ) : null}

      {editsExpanded ? (
        <View style={{
          borderTopWidth: 1,
          borderTopColor: colors.border,
          backgroundColor: colors.surface0,
        }}>
          <ScrollView
            nestedScrollEnabled
            style={{ maxHeight: 180 }}
            contentContainerStyle={{ padding: 8, gap: 4 }}
          >
            {editedFilePaths.map((filePath) => (
              <Text
                key={filePath}
                selectable
                style={{
                  fontFamily: "monospace",
                  fontSize: codeFontSize,
                  lineHeight: Math.round(codeFontSize * 1.4),
                  color: colors.foreground,
                }}
              >
                {filePath}
              </Text>
            ))}
            {remainingEdits > 0 ? (
              <Text style={[textStyle, { paddingTop: 2, color: colors.foregroundMuted }]}>
                {`+${remainingEdits} more edited ${remainingEdits === 1 ? "file" : "files"}`}
              </Text>
            ) : null}
          </ScrollView>
        </View>
      ) : null}

      {usage.length > 0 ? (
        <View style={usageRowStyle}>
          {usage.map((part) => {
            const fillColor = part.contextPercent !== undefined
              ? (part.contextPercent >= 90
                ? colors.statusDanger
                : part.contextPercent >= 75
                  ? colors.statusWarning
                  : colors.accent)
              : undefined;
            return (
              <View key={part.key} style={{ flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 }}>
                {part.tone === "warning" ? <Icon name="TriangleAlert" size={12} color={colors.statusWarning} /> : null}
                <Text style={[textStyle, { flexShrink: 1, color: partColors[part.tone] }]}>{part.text}</Text>
                {part.contextPercent !== undefined ? (
                  <View
                    style={{
                      width: 48,
                      height: 4,
                      borderRadius: 2,
                      backgroundColor: colors.surface2,
                      overflow: "hidden",
                    }}
                  >
                    <View
                      style={{
                        width: `${part.contextPercent}%`,
                        height: "100%",
                        borderRadius: 2,
                        backgroundColor: fillColor,
                      }}
                    />
                  </View>
                ) : null}
              </View>
            );
          })}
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
