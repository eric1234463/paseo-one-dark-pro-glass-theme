import type { PluginClientContext, PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { copyText, Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { z } from "zod";

const kind = "agent-log";
const statusSchema = z.enum(["running", "completed", "failed", "canceled"]);
type AgentLogStatus = z.infer<typeof statusSchema>;

const schema = z.object({
  description: z.string(),
  log: z.string(),
  failed: z.boolean(),
  // Optional so historical version 1 agent-log rows remain valid.
  error: z.string().optional(),
  status: statusSchema.optional(),
  subAgentType: z.string().optional(),
});

function resolveStatusMeta(status: AgentLogStatus, colors: PluginTimelineItemProps["theme"]["colors"]) {
  switch (status) {
    case "running":
      return { label: "Running", icon: "Clock", color: colors.accent };
    case "failed":
      return { label: "Failed", icon: "CircleAlert", color: colors.statusDanger };
    case "canceled":
      return { label: "Canceled", icon: "Ban", color: colors.statusWarning };
    case "completed":
      return { label: "Completed", icon: "CircleCheck", color: colors.statusSuccess };
  }
}

function AgentLog({ item, theme }: PluginTimelineItemProps<z.infer<typeof schema>>) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const { description, log, error, failed, subAgentType } = item.data;

  useEffect(() => {
    if (!copied) return;
    const timeout = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timeout);
  }, [copied]);

  const handleCopyLog = async () => {
    if (typeof copyText !== "function") return;
    try {
      await copyText(log);
      setCopied(true);
    } catch {
      // Ignore clipboard failures in timeline log actions.
    }
  };

  const trimmedDescription = description.trim();
  const trimmedType = subAgentType?.trim() ?? "";
  const status: AgentLogStatus = item.data.status ?? (failed ? "failed" : "completed");
  const colors = theme.colors;
  const statusMeta = resolveStatusMeta(status, colors);
  const borderColor = status === "failed" ? colors.statusDanger : colors.border;
  const lineCount = log.replace(/(?:\r\n|\r|\n)$/, "").split(/\r\n|\r|\n/).length;
  const logDetails = `${lineCount} ${lineCount === 1 ? "line" : "lines"}`;
  const heading = trimmedType ? `Agent log · ${trimmedType}` : "Agent log";
  const metadataLine = `${heading} · ${logDetails}`;
  const accessibilityLabel = trimmedDescription
    ? `${heading}, ${statusMeta.label}, ${trimmedDescription}, ${logDetails}`
    : `${heading}, ${statusMeta.label}, ${logDetails}`;
  const baseFontSize = theme.fontSize?.base ?? 14;
  const smallFontSize = theme.fontSize?.sm ?? 12;
  const codeFontSize = theme.fontSize?.code ?? 12;

  return (
    <View style={{ marginVertical: 4 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={expanded ? "Collapses agent log output" : "Expands agent log output"}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "flex-start",
          gap: 8,
          minHeight: 44,
          paddingHorizontal: 10,
          paddingVertical: 8,
          borderWidth: 1,
          borderColor,
          borderLeftColor: statusMeta.color,
          borderTopLeftRadius: 8,
          borderTopRightRadius: 8,
          borderBottomLeftRadius: expanded ? 0 : 8,
          borderBottomRightRadius: expanded ? 0 : 8,
          backgroundColor: pressed ? colors.surface2 : colors.surface1,
        })}
      >
        <View style={{ marginTop: 2 }}>
          <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={14} color={colors.foregroundMuted} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <Text style={{ fontSize: smallFontSize, fontWeight: "500", color: colors.foregroundMuted }}>
            {metadataLine}
          </Text>
          {trimmedDescription ? (
            <Text
              numberOfLines={expanded ? undefined : 2}
              style={{ fontSize: baseFontSize, lineHeight: Math.round(baseFontSize * 1.4), color: colors.foreground }}
            >
              {trimmedDescription}
            </Text>
          ) : null}
        </View>
        <View style={{
          flexDirection: "row",
          alignItems: "center",
          flexShrink: 0,
          gap: 4,
          paddingHorizontal: 8,
          paddingVertical: 3,
          borderRadius: 6,
          backgroundColor: colors.surface2,
        }}>
          <Icon name={statusMeta.icon} size={12} color={statusMeta.color} />
          <Text style={{ fontSize: smallFontSize, fontWeight: "600", color: statusMeta.color }}>
            {statusMeta.label}
          </Text>
        </View>
      </Pressable>
      {expanded && (
        <View style={{
          borderWidth: 1,
          borderTopWidth: 0,
          borderColor,
          borderLeftColor: statusMeta.color,
          borderBottomLeftRadius: 8,
          borderBottomRightRadius: 8,
          backgroundColor: colors.surface0,
        }}>
          {error ? (
            <View style={{
              margin: 8,
              padding: 8,
              gap: 4,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: colors.statusDanger,
              backgroundColor: colors.surface2,
            }}>
              <Text style={{ fontSize: smallFontSize, fontWeight: "600", color: colors.statusDanger }}>
                Failure reason
              </Text>
              <Text selectable style={{ fontSize: baseFontSize, color: colors.foreground }}>{error}</Text>
            </View>
          ) : null}
          {typeof copyText === "function" ? (
            <View style={{
              flexDirection: "row",
              justifyContent: "flex-end",
              paddingHorizontal: 8,
              paddingTop: error ? 0 : 8,
            }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Copy agent log output"
                hitSlop={6}
                onPress={() => void handleCopyLog()}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: pressed ? colors.surface2 : colors.surface1,
                })}
              >
                <Text style={{ fontSize: smallFontSize, color: colors.foregroundMuted }}>
                  {copied ? "Copied" : "Copy log"}
                </Text>
              </Pressable>
            </View>
          ) : null}
          <ScrollView
            nestedScrollEnabled
            style={{ maxHeight: 240 }}
            contentContainerStyle={{ padding: 8 }}
          >
            <Text
              selectable
              style={{
                fontFamily: "monospace",
                fontSize: codeFontSize,
                lineHeight: Math.round(codeFontSize * 1.5),
                color: colors.foregroundMuted,
              }}
            >
              {log}
            </Text>
          </ScrollView>
        </View>
      )}
    </View>
  );
}

export function contributeAgentLog(client: PluginClientContext) {
  const removeTransformer = client.addTimelineTransformer({
    id: kind,
    query: { itemType: "tool_call" },
    transform: ({ item }) => {
      const { detail } = item;
      // Native Task rows link to the child's timeline but do not render inline logs.
      if (detail.type !== "sub_agent" || detail.childSessionId || !detail.log?.trim()) return undefined;
      const error = item.status === "failed" ? item.error : null;
      const errorText = error == null || typeof error === "string" ? error : JSON.stringify(error, null, 2);
      const subAgentType = detail.subAgentType?.trim();
      return {
        items: [{
          type: "plugin",
          kind,
          version: 1,
          data: {
            description: detail.description?.trim() ?? "",
            log: detail.log,
            ...(errorText ? { error: errorText } : {}),
            failed: item.status === "failed",
            status: item.status,
            ...(subAgentType ? { subAgentType } : {}),
          },
        }],
      };
    },
  });
  const removeRenderer = client.addTimelineRenderer({ kind, version: 1, schema, Component: AgentLog });
  return () => {
    removeTransformer();
    removeRenderer();
  };
}
