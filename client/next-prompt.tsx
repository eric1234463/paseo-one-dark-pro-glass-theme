import {
  type PluginClientContext,
  type PluginComposer,
  type PluginComposerPillItemProps,
  type PluginComposerPillPopoverProps,
  useActionScope,
  useAgent,
  useComposers,
  usePaseo,
} from "@getpaseo/plugin/client";
import { ComposerPill, copyText, Icon, ScrollView, Shortcut } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Pressable, Text, View } from "react-native";
import {
  formatNextPromptPillLabel,
  isNextPromptVisibleStatus,
  nextPromptAcceptActionId,
  nextPromptKeybinding,
  nextPromptKind,
  nextPromptMetadataKey,
  nextPromptMetadataSchema,
  nextPromptSchema,
  nextPromptScope,
  type NextPromptMetadata,
} from "../shared/next-prompt";

export interface NextPromptDismissStore {
  isDismissed(hostId: string, agentId: string, turnId: string): boolean;
  getDismissedTurnId(hostId: string, agentId: string): string | null;
  dismiss(hostId: string, agentId: string, turnId: string): void;
  subscribe(hostId: string, agentId: string, listener: () => void): () => void;
  clear(): void;
}

function storeKey(hostId: string, agentId: string): string {
  return JSON.stringify([hostId, agentId]);
}

export function createNextPromptDismissStore(): NextPromptDismissStore {
  const dismissedByAgent = new Map<string, string>();
  const listenersByAgent = new Map<string, Set<() => void>>();

  const notify = (key: string) => {
    const listeners = listenersByAgent.get(key);
    if (!listeners) return;
    for (const listener of listeners) listener();
  };

  return {
    isDismissed(hostId, agentId, turnId) {
      return dismissedByAgent.get(storeKey(hostId, agentId)) === turnId;
    },
    getDismissedTurnId(hostId, agentId) {
      return dismissedByAgent.get(storeKey(hostId, agentId)) ?? null;
    },
    dismiss(hostId, agentId, turnId) {
      const key = storeKey(hostId, agentId);
      if (dismissedByAgent.get(key) === turnId) return;
      dismissedByAgent.set(key, turnId);
      notify(key);
    },
    subscribe(hostId, agentId, listener) {
      const key = storeKey(hostId, agentId);
      let listeners = listenersByAgent.get(key);
      if (!listeners) {
        listeners = new Set();
        listenersByAgent.set(key, listeners);
      }
      listeners.add(listener);
      return () => {
        const current = listenersByAgent.get(key);
        if (!current) return;
        current.delete(listener);
        if (current.size === 0) listenersByAgent.delete(key);
      };
    },
    clear() {
      const keys = [...listenersByAgent.keys()];
      dismissedByAgent.clear();
      for (const key of keys) notify(key);
      listenersByAgent.clear();
    },
  };
}

export function acceptPromptIntoEmptyComposer(
  composer: Pick<PluginComposer, "prompt" | "setPrompt" | "focus"> | null | undefined,
  prompt: string,
): boolean {
  if (!composer || composer.prompt.length > 0) return false;
  composer.setPrompt(prompt);
  void Promise.resolve(composer.focus({ selection: { start: prompt.length, end: prompt.length } })).catch(() => {});
  return true;
}

function readActiveSuggestion(
  agentState: { status: string; rawSuggestion: unknown } | null,
  dismissedTurnId: string | null,
): NextPromptMetadata | null {
  if (!agentState || !isNextPromptVisibleStatus(agentState.status)) return null;
  const parsed = nextPromptMetadataSchema.safeParse(agentState.rawSuggestion);
  if (!parsed.success) return null;
  if (dismissedTurnId === parsed.data.turnId) return null;
  return parsed.data;
}

function useActiveNextPrompt(
  dismissStore: NextPromptDismissStore,
  hostId: string,
  agentId: string,
): { suggestion: NextPromptMetadata | null; composer: PluginComposer | null; dismiss: () => void; accept: () => boolean } {
  const paseo = usePaseo();
  const agentState = useAgent(agentId, (agent) => ({
    status: agent.status,
    rawSuggestion: agent.metadata?.[nextPromptMetadataKey],
  }));
  const composers = useComposers({ agentId });
  const composer = composers[0] ?? null;

  const subscribe = useCallback(
    (listener: () => void) => dismissStore.subscribe(hostId, agentId, listener),
    [dismissStore, hostId, agentId],
  );
  const getSnapshot = useCallback(
    () => dismissStore.getDismissedTurnId(hostId, agentId),
    [dismissStore, hostId, agentId],
  );
  const dismissedTurnId = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const suggestion = readActiveSuggestion(agentState, dismissedTurnId);

  const dismiss = useCallback(() => {
    if (!suggestion) return;
    dismissStore.dismiss(hostId, agentId, suggestion.turnId);
    void Promise.resolve(paseo.agents.ref(agentId).setMetadata({ [nextPromptMetadataKey]: null })).catch(() => {});
  }, [agentId, dismissStore, hostId, paseo, suggestion]);

  const accept = useCallback(() => {
    if (!suggestion) return false;
    if (!acceptPromptIntoEmptyComposer(composer, suggestion.prompt)) return false;
    dismissStore.dismiss(hostId, agentId, suggestion.turnId);
    return true;
  }, [agentId, composer, dismissStore, hostId, suggestion]);

  return { suggestion, composer, dismiss, accept };
}

export function contributeNextPrompt(client: PluginClientContext) {
  // Keep rendering historical `kind: "next-prompt"` timeline items silently without composerSuggestion.
  const removeRenderer = client.addTimelineRenderer({
    kind: nextPromptKind,
    version: 1,
    schema: nextPromptSchema,
    Component: () => null,
  });

  const dismissStore = createNextPromptDismissStore();
  const hasActionApi = typeof client.addAction === "function" && typeof client.addKeybinding === "function";
  const removeAction = hasActionApi
    ? client.addAction({
      id: nextPromptAcceptActionId,
      title: "Accept next prompt suggestion",
      icon: "Sparkles",
      context: "agent",
      run(ctx) {
        if (!isNextPromptVisibleStatus(ctx.agent.status)) return;
        const parsed = nextPromptMetadataSchema.safeParse(ctx.agent.metadata?.[nextPromptMetadataKey]);
        if (!parsed.success) return;
        if (dismissStore.isDismissed(ctx.agent.hostId, ctx.agent.id, parsed.data.turnId)) return;
        const composer = ctx.composers({ agentId: ctx.agent.id })[0];
        if (!acceptPromptIntoEmptyComposer(composer, parsed.data.prompt)) return;
        dismissStore.dismiss(ctx.agent.hostId, ctx.agent.id, parsed.data.turnId);
      },
    })
    : null;
  const removeKeybinding = hasActionApi
    ? client.addKeybinding({
      id: nextPromptAcceptActionId,
      action: nextPromptAcceptActionId,
      combo: nextPromptKeybinding,
      when: { scope: nextPromptScope },
    })
    : null;

  function NextPromptPopover({ agentId, host, theme, layout, close }: PluginComposerPillPopoverProps) {
    const { suggestion, composer, dismiss, accept } = useActiveNextPrompt(dismissStore, host.id, agentId);
    const colors = theme.colors;
    const baseFontSize = theme.fontSize?.base ?? 14;
    const contentFontSize = theme.fontSize?.content ?? baseFontSize;
    const smallFontSize = theme.fontSize?.sm ?? 12;
    const draftEmpty = composer !== null && composer.prompt.length === 0;

    const [copyResult, setCopyResult] = useState<{ turnId: string; status: "copied" | "failed" } | null>(null);
    const copyStatus = copyResult?.turnId === suggestion?.turnId ? copyResult?.status : undefined;

    useEffect(() => {
      if (copyResult?.status !== "copied") return;
      const timeout = setTimeout(() => setCopyResult(null), 1500);
      return () => clearTimeout(timeout);
    }, [copyResult]);

    const handleCopy = async () => {
      if (!suggestion || draftEmpty) return;
      const { prompt, turnId } = suggestion;
      if (typeof copyText !== "function") {
        setCopyResult({ turnId, status: "failed" });
        return;
      }
      try {
        await copyText(prompt);
        setCopyResult({ turnId, status: "copied" });
      } catch {
        setCopyResult({ turnId, status: "failed" });
      }
    };
    const handleInsert = () => {
      if (accept()) close();
    };
    const handleDismiss = () => {
      dismiss();
      close();
    };

    if (!suggestion) {
      return (
        <View
          style={{
            padding: 16,
            gap: 12,
            minWidth: layout.compact ? undefined : 280,
            maxWidth: layout.compact ? undefined : 420,
          }}
        >
          <Text style={{ fontSize: baseFontSize, color: colors.foregroundMuted }}>
            No active suggestion for this turn.
          </Text>
          <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close next prompt sheet"
              onPress={close}
              style={({ pressed }) => ({
                minHeight: 44,
                minWidth: 44,
                justifyContent: "center",
                alignItems: "center",
                paddingHorizontal: 16,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: pressed ? colors.surface2 : colors.surface1,
              })}
            >
              <Text style={{ fontSize: baseFontSize, fontWeight: "500", color: colors.foreground }}>Close</Text>
            </Pressable>
          </View>
        </View>
      );
    }

    return (
      <View
        style={{
          padding: 16,
          gap: 12,
          flexShrink: 1,
          minHeight: 0,
          minWidth: layout.compact ? undefined : 280,
          maxWidth: layout.compact ? undefined : 420,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 }}>
            <Icon name="Sparkles" size={16} color={colors.accent} />
            <Text style={{ fontSize: baseFontSize, fontWeight: "600", color: colors.foreground }}>
              Next prompt
            </Text>
            {hasActionApi && draftEmpty && !layout.compact ? (
              <Shortcut action={nextPromptAcceptActionId} />
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close next prompt sheet"
            onPress={close}
            style={({ pressed }) => ({
              width: 44,
              height: 44,
              justifyContent: "center",
              alignItems: "center",
              borderRadius: 8,
              backgroundColor: pressed ? colors.surface2 : "transparent",
            })}
          >
            <Icon name="X" size={16} color={colors.foregroundMuted} />
          </Pressable>
        </View>

        <Text style={{ fontSize: smallFontSize, color: colors.foregroundMuted }}>
          Suggested follow-up · inserts into draft without sending
        </Text>

        <ScrollView
          style={{
            flexGrow: 0,
            flexShrink: 1,
            maxHeight: layout.compact ? 320 : 240,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 8,
            backgroundColor: colors.surface1,
          }}
          contentContainerStyle={{ padding: 12 }}
        >
          <Text
            selectable
            style={{
              fontSize: contentFontSize,
              lineHeight: Math.round(contentFontSize * 1.5),
              color: colors.foreground,
            }}
          >
            {suggestion.prompt}
          </Text>
        </ScrollView>

        {!composer ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Icon name="CircleAlert" size={14} color={colors.foregroundMuted} />
            <Text style={{ flexShrink: 1, fontSize: smallFontSize, color: colors.foregroundMuted }}>
              Composer is unavailable right now.
            </Text>
          </View>
        ) : !draftEmpty ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Icon name="CircleAlert" size={14} color={colors.statusWarning} />
            <Text style={{ flexShrink: 1, fontSize: smallFontSize, color: colors.statusWarning }}>
              Clear your draft to insert this suggestion, or copy it.
            </Text>
          </View>
        ) : null}

        {!draftEmpty && copyStatus === "failed" ? (
          <Text accessibilityLiveRegion="polite" style={{ fontSize: smallFontSize, color: colors.statusWarning }}>
            Could not copy automatically. Select the suggestion above and copy it manually.
          </Text>
        ) : null}

        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}>
          {!draftEmpty ? (
            <Pressable
              accessibilityRole="button"
              onPress={handleCopy}
              style={({ pressed }) => ({
                minHeight: 44,
                minWidth: 44,
                justifyContent: "center",
                alignItems: "center",
                paddingHorizontal: 8,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: pressed ? colors.surface2 : colors.surface1,
              })}
            >
              <Text accessibilityLiveRegion="polite" style={{ fontSize: baseFontSize, color: colors.foreground }}>
                {copyStatus === "copied" ? "Copied" : "Copy"}
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss next prompt suggestion"
            onPress={handleDismiss}
            style={({ pressed }) => ({
              minHeight: 44,
              minWidth: 44,
              justifyContent: "center",
              alignItems: "center",
              paddingHorizontal: 8,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: pressed ? colors.surface2 : colors.surface1,
            })}
          >
            <Text style={{ fontSize: baseFontSize, fontWeight: "500", color: colors.foreground }}>Dismiss</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Insert next prompt into empty draft"
            accessibilityState={{ disabled: !draftEmpty }}
            disabled={!draftEmpty}
            onPress={handleInsert}
            style={({ pressed }) => ({
              minHeight: 44,
              minWidth: 44,
              justifyContent: "center",
              alignItems: "center",
              paddingHorizontal: 16,
              borderRadius: 8,
              backgroundColor: draftEmpty ? colors.accent : colors.surface2,
              opacity: draftEmpty && pressed ? 0.85 : 1,
            })}
          >
            <Text
              style={{
                fontSize: baseFontSize,
                fontWeight: "600",
                color: draftEmpty ? colors.accentForeground : colors.foregroundMuted,
              }}
            >
              Insert
            </Text>
          </Pressable>
        </View>
      </View>
    );
  }

  function NextPromptPill({ agentId, host, theme, layout, openPopover }: PluginComposerPillItemProps) {
    const { suggestion, composer, dismiss, accept } = useActiveNextPrompt(dismissStore, host.id, agentId);
    const draftEmpty = composer !== null && composer.prompt.length === 0;
    // Only activate the scoped keybinding while this agent has a visible suggestion and empty draft;
    // Paseo keeps scopes in unfocused split panes inactive and routes the action to ctx.agent.
    useActionScope(nextPromptScope, { active: Boolean(suggestion) && draftEmpty });
    if (!suggestion) return null;

    const colors = theme.colors;

    if (layout.compact) {
      return (
        <ComposerPill
          icon="Sparkles"
          label={formatNextPromptPillLabel(suggestion.prompt, true, draftEmpty)}
          title="View suggested next prompt"
          onPress={() => openPopover(NextPromptPopover)}
        />
      );
    }

    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1, minWidth: 0 }}>
        <View style={{ flexShrink: 1, minWidth: 0 }}>
          <ComposerPill
            icon="Sparkles"
            label={formatNextPromptPillLabel(suggestion.prompt, false, draftEmpty)}
            onPress={() => {
              if (draftEmpty) accept();
              else openPopover(NextPromptPopover);
            }}
          />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="View full next prompt suggestion"
          hitSlop={8}
          onPress={() => openPopover(NextPromptPopover)}
          style={({ pressed }) => ({
            width: 28,
            height: 28,
            flexShrink: 0,
            justifyContent: "center",
            alignItems: "center",
            borderRadius: 6,
            backgroundColor: pressed ? colors.surface2 : "transparent",
          })}
        >
          <Icon name="Eye" size={14} color={colors.foregroundMuted} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss next prompt suggestion"
          hitSlop={8}
          onPress={dismiss}
          style={({ pressed }) => ({
            width: 28,
            height: 28,
            flexShrink: 0,
            justifyContent: "center",
            alignItems: "center",
            borderRadius: 6,
            backgroundColor: pressed ? colors.surface2 : "transparent",
          })}
        >
          <Icon name="X" size={14} color={colors.foregroundMuted} />
        </Pressable>
      </View>
    );
  }

  const removePill = typeof client.addComposerPillItem === "function"
    ? client.addComposerPillItem({
      id: nextPromptKind,
      title: "Next prompt",
      Component: NextPromptPill,
    })
    : null;

  return () => {
    removePill?.();
    removeKeybinding?.();
    removeAction?.();
    removeRenderer();
    dismissStore.clear();
  };
}
