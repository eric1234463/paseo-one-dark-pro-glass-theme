import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import React from "react";
import ts from "typescript";
import { z } from "zod";

const moduleCache = new Map();

const norm = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

async function loadTsModule(relativePath, mocks = {}) {
  const url = new URL(relativePath, import.meta.url);
  let outputText = moduleCache.get(url.href);
  if (!outputText) {
    const source = await readFile(url, "utf8");
    outputText = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }).outputText;
    moduleCache.set(url.href, outputText);
  }
  const module = { exports: {} };
  const require = (request) => {
    if (Object.hasOwn(mocks, request)) return mocks[request];
    if (request === "zod") return { z };
    if (request === "react") return React;
    if (request === "react/jsx-runtime") {
      return { jsx: () => null, jsxs: () => null, Fragment: Symbol("Fragment") };
    }
    throw new Error(`Unexpected import in ${relativePath}: ${request}`);
  };
  vm.runInNewContext(outputText, { module, exports: module.exports, require, console });
  return module.exports;
}

const rnStub = {
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
};
const uiStub = {
  ComposerPill: "ComposerPill",
  Icon: "Icon",
  ScrollView: "ScrollView",
  Shortcut: "Shortcut",
};
const clientHookStub = {
  useActionScope: () => null,
  useAgent: () => null,
  useComposers: () => [],
  usePaseo: () => ({ agents: { ref: () => ({ setMetadata: async () => {} }) } }),
};

test("extractNextPrompt follows last-line convention and validates limits", async () => {
  const shared = await loadTsModule("../shared/next-prompt.ts");
  assert.equal(shared.extractNextPrompt("Done.\n\n**Next prompt:** Run the tests"), "Run the tests");
  assert.equal(shared.extractNextPrompt("Done.\r\n**Next prompt:**   Trim me   \r\n"), "Trim me");
  assert.equal(shared.extractNextPrompt("**Next prompt:** Not last\nTrailing line"), null);
  assert.equal(shared.extractNextPrompt("**Next prompt:**    "), null);
  assert.equal(shared.extractNextPrompt(`**Next prompt:** ${"a".repeat(501)}`), null);
  assert.equal(shared.isNextPromptVisibleStatus("idle"), true);
  assert.equal(shared.isNextPromptVisibleStatus("closed"), true);
  assert.equal(shared.isNextPromptVisibleStatus("running"), false);
  assert.equal(shared.isNextPromptVisibleStatus("initializing"), false);
  assert.equal(shared.isNextPromptVisibleStatus("error"), false);
  assert.equal(shared.formatNextPromptPillLabel("A very long suggested follow-up prompt text", true), "Next prompt");
  const desktopLabel = shared.formatNextPromptPillLabel("A very long suggested follow-up prompt text here", false);
  assert.ok(desktopLabel.startsWith("Next: "));
  assert.ok(desktopLabel.endsWith("…"));
  assert.ok(desktopLabel.length <= 40);
});

test("summarizeTurnEntries computes truthful deduplicated counts and hides empty/stale data", async () => {
  const summaryMod = await loadTsModule("../shared/turn-summary.ts");
  assert.equal(summaryMod.summarizeTurnEntries([], "t1"), null);
  assert.equal(
    summaryMod.summarizeTurnEntries([
      { turnId: "t1", item: { type: "assistant_message" } },
      { turnId: "t1", item: { type: "tool_call", callId: "p1", status: "completed", detail: { type: "plan" } } },
      { turnId: "t1", item: { type: "tool_call", callId: "u1", status: "completed", detail: { type: "unknown" } } },
      { turnId: "t1", item: { type: "tool_call", callId: "r1", status: "running", detail: { type: "shell" } } },
      { turnId: "t1", item: { type: "tool_call", callId: "c1", status: "canceled", detail: { type: "shell" } } },
      { turnId: "other", item: { type: "tool_call", callId: "o1", status: "completed", detail: { type: "shell" } } },
    ], "t1"),
    null,
  );

  const summary = summaryMod.summarizeTurnEntries([
    { turnId: "t2", item: { type: "tool_call", callId: "s1", status: "running", detail: { type: "shell" } } },
    { turnId: "t2", item: { type: "tool_call", callId: "s1", status: "completed", detail: { type: "shell" } } },
    { turnId: "t2", item: { type: "tool_call", callId: "s2", status: "failed", detail: { type: "shell" } } },
    { turnId: "t2", item: { type: "tool_call", callId: "e1", status: "completed", detail: { type: "edit", filePath: "a.ts" } } },
    { turnId: "t2", item: { type: "tool_call", callId: "e2", status: "completed", detail: { type: "write", filePath: "a.ts" } } },
    { turnId: "t2", item: { type: "tool_call", callId: "e3", status: "failed", detail: { type: "edit", filePath: "b.ts" } } },
    { turnId: "t2", item: { type: "tool_call", callId: "rd1", status: "completed", detail: { type: "read", filePath: "c.ts" } } },
    { turnId: "t2", item: { type: "tool_call", callId: "rd2", status: "completed", detail: { type: "read", filePath: "c.ts" } } },
    { turnId: "t2", item: { type: "tool_call", callId: "g1", status: "completed", detail: { type: "search" } } },
    { turnId: "t2", item: { type: "tool_call", callId: "f1", status: "completed", detail: { type: "fetch" } } },
    { turnId: "t2", item: { type: "tool_call", callId: "sa1", status: "completed", detail: { type: "sub_agent" } } },
    { turnId: "old", item: { type: "tool_call", callId: "old1", status: "completed", detail: { type: "shell" } } },
  ], "t2");

  assert.deepEqual(norm(summary), {
    turnId: "t2",
    commands: 2,
    filesEdited: 1,
    filesRead: 1,
    searches: 1,
    fetches: 1,
    subAgents: 1,
    failed: 2,
  });
  assert.deepEqual(
    norm(summaryMod.formatTurnSummaryParts(summary).map((p) => `${p.text}:${p.tone}`)),
    [
      "2 cmds:muted",
      "1 file edited:muted",
      "1 file read:muted",
      "1 search:muted",
      "1 fetch:muted",
      "1 sub-agent:muted",
      "2 failed:danger",
    ],
  );
  assert.equal(
    summaryMod.formatTurnSummaryAccessibilityLabel(summary),
    "Latest turn: 2 commands, 1 file edited, 1 file read, 1 search, 1 fetch, 1 sub-agent, 2 failed",
  );
  assert.equal(summaryMod.isTurnSummaryVisibleStatus("idle"), true);
  assert.equal(summaryMod.isTurnSummaryVisibleStatus("running"), false);
  assert.equal(summaryMod.isTurnSummaryVisibleStatus("error"), false);
});

test("next-prompt dismiss store isolates host/agent pairs and never overwrites drafts", async () => {
  const shared = await loadTsModule("../shared/next-prompt.ts");
  const mod = await loadTsModule("../client/next-prompt.tsx", {
    "../shared/next-prompt": shared,
    "@getpaseo/plugin/client": clientHookStub,
    "@getpaseo/plugin/client/ui": uiStub,
    "react-native": rnStub,
  });

  const store = mod.createNextPromptDismissStore();
  let notifiedA = 0;
  let notifiedB = 0;
  const unsubA = store.subscribe("host:1", "agent-a", () => { notifiedA += 1; });
  const unsubB = store.subscribe("host:2", "agent-a", () => { notifiedB += 1; });
  store.dismiss("host:1", "agent-a", "turn-1");
  assert.equal(store.isDismissed("host:1", "agent-a", "turn-1"), true);
  assert.equal(store.isDismissed("host:1", "agent-a", "turn-2"), false);
  assert.equal(store.isDismissed("host:2", "agent-a", "turn-1"), false);
  assert.equal(store.isDismissed("host", "1:agent-a", "turn-1"), false);
  assert.equal(notifiedA, 1);
  assert.equal(notifiedB, 0);
  unsubA();
  unsubB();
  store.clear();
  assert.equal(store.isDismissed("host:1", "agent-a", "turn-1"), false);

  const calls = [];
  const nonEmpty = {
    prompt: "Keep me",
    setPrompt: (text) => calls.push(["set", text]),
    focus: async (opts) => calls.push(["focus", opts]),
  };
  assert.equal(mod.acceptPromptIntoEmptyComposer(nonEmpty, "Suggested"), false);
  assert.equal(mod.acceptPromptIntoEmptyComposer({ ...nonEmpty, prompt: "   " }, "Suggested"), false);
  assert.equal(mod.acceptPromptIntoEmptyComposer(null, "Suggested"), false);
  assert.deepEqual(calls, []);

  const empty = {
    prompt: "",
    setPrompt: (text) => calls.push(["set", text]),
    focus: async (opts) => calls.push(["focus", opts]),
  };
  assert.equal(mod.acceptPromptIntoEmptyComposer(empty, "Suggested"), true);
  assert.deepEqual(norm(calls), [["set", "Suggested"], ["focus", { selection: { start: 9, end: 9 } }]]);
});

test("next-prompt pill activates action scope only when suggestion is visible and draft is empty, without per-pill useActionHandler", async () => {
  const source = await readFile(new URL("../client/next-prompt.tsx", import.meta.url), "utf8");
  assert.equal(source.includes("useActionHandler"), false);

  const shared = await loadTsModule("../shared/next-prompt.ts");
  const scopeCalls = [];
  let currentAgent = null;
  let currentComposers = [];
  const hooks = {
    useActionScope: (name, options) => {
      scopeCalls.push({ name, active: options?.active });
      return null;
    },
    useAgent: (_agentId, selector) => (currentAgent ? selector(currentAgent) : null),
    useComposers: () => currentComposers,
    usePaseo: () => ({ agents: { ref: () => ({ setMetadata: async () => {} }) } }),
  };
  const mod = await loadTsModule("../client/next-prompt.tsx", {
    "../shared/next-prompt": shared,
    "@getpaseo/plugin/client": hooks,
    "@getpaseo/plugin/client/ui": uiStub,
    "react-native": rnStub,
    react: {
      useCallback: (fn) => fn,
      useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
    },
  });

  let PillComponent;
  const cleanup = mod.contributeNextPrompt({
    addTimelineRenderer: () => () => {},
    addAction: () => () => {},
    addKeybinding: () => () => {},
    addComposerPillItem(entry) {
      PillComponent = entry.Component;
      return () => {};
    },
  });

  const renderPill = (agent, prompt) => {
    currentAgent = agent;
    currentComposers = prompt === null ? [] : [{ prompt, setPrompt: () => {}, focus: async () => {} }];
    PillComponent({
      agentId: agent.id,
      workspaceId: "ws-1",
      host: { id: "host-1", label: "Local" },
      layout: { compact: false, platform: "web" },
      theme: { colors: {} },
      openScreen: () => {},
      openPopover: () => {},
    });
  };

  // No suggestion -> inactive.
  renderPill({ id: "a1", status: "idle", metadata: {} }, "");
  // Running turn with stale metadata -> inactive.
  renderPill({ id: "a1", status: "running", metadata: { [shared.nextPromptMetadataKey]: { turnId: "t1", prompt: "Go" } } }, "");
  // Non-empty draft -> inactive.
  renderPill({ id: "a1", status: "idle", metadata: { [shared.nextPromptMetadataKey]: { turnId: "t1", prompt: "Go" } } }, "Existing");
  // Idle + suggestion + empty draft -> active.
  renderPill({ id: "a1", status: "idle", metadata: { [shared.nextPromptMetadataKey]: { turnId: "t1", prompt: "Go" } } }, "");

  assert.deepEqual(norm(scopeCalls), [
    { name: "next-prompt", active: false },
    { name: "next-prompt", active: false },
    { name: "next-prompt", active: false },
    { name: "next-prompt", active: true },
  ]);
  cleanup();
});

test("next-prompt registration drops composerSuggestion, registers scoped Mod+Shift+Y, and guards older clients", async () => {
  const shared = await loadTsModule("../shared/next-prompt.ts");
  const mod = await loadTsModule("../client/next-prompt.tsx", {
    "../shared/next-prompt": shared,
    "@getpaseo/plugin/client": clientHookStub,
    "@getpaseo/plugin/client/ui": uiStub,
    "react-native": rnStub,
  });

  const events = [];
  let renderer;
  let action;
  let keybinding;
  const fullClient = {
    addTimelineRenderer(entry) {
      renderer = entry;
      events.push("register:renderer");
      return () => events.push("cleanup:renderer");
    },
    addAction(entry) {
      action = entry;
      events.push("register:action");
      return () => events.push("cleanup:action");
    },
    addKeybinding(entry) {
      keybinding = entry;
      events.push("register:keybinding");
      return () => events.push("cleanup:keybinding");
    },
    addComposerPillItem(entry) {
      events.push(`register:pill:${entry.id}`);
      return () => events.push("cleanup:pill");
    },
  };

  const cleanup = mod.contributeNextPrompt(fullClient);
  assert.equal(renderer.kind, "next-prompt");
  assert.equal(renderer.version, 1);
  assert.equal("composerSuggestion" in renderer, false);
  assert.equal(renderer.schema.safeParse({ prompt: "Old row" }).success, true);
  assert.equal(action.id, "next-prompt.accept");
  assert.equal(action.context, "agent");
  assert.equal(keybinding.combo, "Mod+Shift+Y");
  assert.notEqual(keybinding.combo, "Tab");
  assert.deepEqual(norm(keybinding.when), { scope: "next-prompt" });
  assert.deepEqual(events, ["register:renderer", "register:action", "register:keybinding", "register:pill:next-prompt"]);

  const draftWrites = [];
  action.run({
    agent: {
      id: "agent-1",
      hostId: "host-1",
      status: "idle",
      metadata: { [shared.nextPromptMetadataKey]: { turnId: "t1", prompt: "Run lint" } },
    },
    composers: () => [{
      prompt: "existing",
      setPrompt: (text) => draftWrites.push(text),
      focus: async () => {},
    }],
  });
  assert.deepEqual(draftWrites, []);

  action.run({
    agent: {
      id: "agent-1",
      hostId: "host-1",
      status: "running",
      metadata: { [shared.nextPromptMetadataKey]: { turnId: "t1", prompt: "Run lint" } },
    },
    composers: () => [{
      prompt: "",
      setPrompt: (text) => draftWrites.push(text),
      focus: async () => {},
    }],
  });
  assert.deepEqual(draftWrites, []);

  action.run({
    agent: {
      id: "agent-1",
      hostId: "host-1",
      status: "idle",
      metadata: { [shared.nextPromptMetadataKey]: { turnId: "t1", prompt: "Run lint" } },
    },
    composers: () => [{
      prompt: "",
      setPrompt: (text) => draftWrites.push(text),
      focus: async () => {},
    }],
  });
  assert.deepEqual(draftWrites, ["Run lint"]);

  // Dismissed suggestion cannot be re-accepted for the same turnId.
  draftWrites.length = 0;
  action.run({
    agent: {
      id: "agent-1",
      hostId: "host-1",
      status: "idle",
      metadata: { [shared.nextPromptMetadataKey]: { turnId: "t1", prompt: "Run lint" } },
    },
    composers: () => [{
      prompt: "",
      setPrompt: (text) => draftWrites.push(text),
      focus: async () => {},
    }],
  });
  assert.deepEqual(draftWrites, []);

  cleanup();
  assert.deepEqual(events.slice(4), ["cleanup:pill", "cleanup:keybinding", "cleanup:action", "cleanup:renderer"]);

  const oldEvents = [];
  const oldCleanup = mod.contributeNextPrompt({
    addTimelineRenderer() {
      oldEvents.push("register:renderer");
      return () => oldEvents.push("cleanup:renderer");
    },
  });
  assert.deepEqual(oldEvents, ["register:renderer"]);
  oldCleanup();
  assert.deepEqual(oldEvents, ["register:renderer", "cleanup:renderer"]);
});

test("turn-summary guards older clients without addChatFooterItem", async () => {
  const summaryMod = await loadTsModule("../shared/turn-summary.ts");
  const mod = await loadTsModule("../client/turn-summary.tsx", {
    "../shared/turn-summary": summaryMod,
    "@getpaseo/plugin/client": clientHookStub,
    "@getpaseo/plugin/client/ui": uiStub,
    "react-native": rnStub,
  });

  const noopCleanup = mod.contributeTurnSummary({});
  assert.doesNotThrow(noopCleanup);

  const events = [];
  const cleanup = mod.contributeTurnSummary({
    addChatFooterItem(entry) {
      events.push(`register:${entry.id}`);
      return () => events.push("cleanup:turn-summary");
    },
  });
  assert.deepEqual(events, ["register:turn-summary"]);
  cleanup();
  assert.deepEqual(events, ["register:turn-summary", "cleanup:turn-summary"]);
});

test("agent-log keeps historical v1 schema compatibility and exposes explicit status and description", async () => {
  const mod = await loadTsModule("../client/agent-log.tsx", {
    "@getpaseo/plugin/client/ui": uiStub,
    "react-native": rnStub,
  });
  let transformer;
  let renderer;
  const cleanup = mod.contributeAgentLog({
    addTimelineTransformer(entry) {
      transformer = entry;
      return () => {};
    },
    addTimelineRenderer(entry) {
      renderer = entry;
      return () => {};
    },
  });
  assert.equal(renderer.schema.safeParse({ description: "Old task", log: "out", failed: false }).success, true);

  assert.equal(
    transformer.transform({
      item: {
        type: "tool_call",
        status: "completed",
        error: null,
        detail: { type: "sub_agent", childSessionId: "child-1", log: "ignored" },
      },
    }),
    undefined,
  );

  const transformed = transformer.transform({
    item: {
      type: "tool_call",
      status: "failed",
      error: "boom",
      detail: {
        type: "sub_agent",
        subAgentType: " explore ",
        description: "  Audit routes  ",
        log: "step 1",
      },
    },
  });
  assert.deepEqual(norm(transformed.items[0].data), {
    description: "Audit routes",
    log: "step 1\n\nboom",
    failed: true,
    status: "failed",
    subAgentType: "explore",
  });
  assert.equal(renderer.schema.safeParse(transformed.items[0].data).success, true);

  for (const status of ["running", "canceled"]) {
    const out = transformer.transform({
      item: {
        type: "tool_call",
        status,
        error: null,
        detail: { type: "sub_agent", description: "Check status", log: "line 1" },
      },
    });
    assert.equal(out.items[0].data.status, status);
    assert.equal(out.items[0].data.failed, false);
    assert.equal(renderer.schema.safeParse(out.items[0].data).success, true);
  }
  assert.equal(
    transformer.transform({
      item: {
        type: "tool_call",
        status: "completed",
        error: null,
        detail: { type: "sub_agent", description: "Empty", log: "   " },
      },
    }),
    undefined,
  );
  cleanup();
});

test("server hooks inject Codex prompt only when capable, avoid timeline.append, prevent stale races, and clear metadata", async () => {
  const nextShared = await loadTsModule("../shared/next-prompt.ts");
  const summaryShared = await loadTsModule("../shared/turn-summary.ts");
  const nextServer = await loadTsModule("../server/next-prompt.ts");
  const turnServer = await loadTsModule("../server/turn-state.ts", {
    "../shared/next-prompt": nextShared,
    "../shared/turn-summary": summaryShared,
  });

  const hooks = new Map();
  const removed = [];
  const server = {
    addHook(name, handler) {
      hooks.set(name, handler);
      return () => removed.push(name);
    },
  };
  const removeNext = nextServer.contributeNextPrompt(server);
  const removeTurn = turnServer.contributeTurnState(server);

  const openHook = hooks.get("agent.open.before");
  assert.equal(await openHook({
    request: { provider: "codex", background: false, purpose: "interactive", capabilities: { appendSystemPrompt: false } },
  }), undefined);
  const updated = await openHook({
    request: { provider: "codex", background: false, purpose: "interactive", capabilities: { appendSystemPrompt: true } },
  });
  assert.equal(updated.appendSystemPrompt.length, 1);

  const metadataWrites = [];
  const appended = [];
  let refetchCount = 0;
  let resolveSlowRefetch;
  const makePaseo = (entries, wait = false) => ({
    agents: {
      ref(id) {
        return {
          timeline: {
            async refetch(opts) {
              refetchCount += 1;
              assert.deepEqual(norm(opts), { direction: "tail", limit: 1, wholeTurns: true });
              if (wait) return new Promise((resolve) => { resolveSlowRefetch = () => resolve({ entries }); });
              return { entries };
            },
            async append(item) {
              appended.push(item);
            },
          },
          async setMetadata(patch) {
            metadataWrites.push({ id, patch });
          },
        };
      },
    },
  });

  const afterHook = hooks.get("agent.turn.after");
  const beforeHook = hooks.get("agent.turn.before");

  await afterHook(
    {
      agent: { id: "a1", provider: "codex", background: false, parentAgentId: null, metadata: {} },
      turnId: "t1",
      outcome: { kind: "completed" },
    },
    {
      paseo: makePaseo([
        { turnId: "t1", item: { type: "tool_call", callId: "s1", status: "completed", detail: { type: "shell" } } },
        { turnId: "t1", item: { type: "assistant_message", text: "Done.\n**Next prompt:** Verify build" } },
      ]),
    },
  );
  assert.equal(refetchCount, 1);
  assert.equal(appended.length, 0);
  assert.deepEqual(norm(metadataWrites), [{
    id: "a1",
    patch: {
      [summaryShared.turnSummaryMetadataKey]: {
        turnId: "t1",
        commands: 1,
        filesEdited: 0,
        filesRead: 0,
        searches: 0,
        fetches: 0,
        subAgents: 0,
        failed: 0,
      },
      [nextShared.nextPromptMetadataKey]: { turnId: "t1", prompt: "Verify build" },
    },
  }]);

  // Non-Codex agents get turnSummary only; empty turns skip setMetadata entirely.
  metadataWrites.length = 0;
  await afterHook(
    {
      agent: { id: "c1", provider: "claude", background: false, parentAgentId: null, metadata: {} },
      turnId: "tc1",
      outcome: { kind: "completed" },
    },
    {
      paseo: makePaseo([
        { turnId: "tc1", item: { type: "tool_call", callId: "e1", status: "completed", detail: { type: "edit", filePath: "x.ts" } } },
        { turnId: "tc1", item: { type: "assistant_message", text: "Done.\n**Next prompt:** Ignore for Claude" } },
      ]),
    },
  );
  assert.deepEqual(norm(metadataWrites), [{
    id: "c1",
    patch: {
      [summaryShared.turnSummaryMetadataKey]: {
        turnId: "tc1",
        commands: 0,
        filesEdited: 1,
        filesRead: 0,
        searches: 0,
        fetches: 0,
        subAgents: 0,
        failed: 0,
      },
    },
  }]);

  metadataWrites.length = 0;
  await afterHook(
    {
      agent: { id: "c2", provider: "claude", background: false, parentAgentId: null, metadata: {} },
      turnId: "tc2",
      outcome: { kind: "completed" },
    },
    { paseo: makePaseo([{ turnId: "tc2", item: { type: "assistant_message", text: "Pure text reply" } }]) },
  );
  assert.deepEqual(metadataWrites, []);

  // Failed turn clears stale metadata.
  metadataWrites.length = 0;
  await afterHook(
    {
      agent: {
        id: "a1",
        provider: "codex",
        background: false,
        parentAgentId: null,
        metadata: {
          [nextShared.nextPromptMetadataKey]: { turnId: "t1", prompt: "Old" },
          [summaryShared.turnSummaryMetadataKey]: { turnId: "t1", commands: 1, filesEdited: 0, filesRead: 0, searches: 0, fetches: 0, subAgents: 0, failed: 0 },
        },
      },
      turnId: "t1f",
      outcome: { kind: "failed", error: { message: "boom" } },
    },
    { paseo: makePaseo([]) },
  );
  assert.deepEqual(norm(metadataWrites), [{
    id: "a1",
    patch: {
      [nextShared.nextPromptMetadataKey]: null,
      [summaryShared.turnSummaryMetadataKey]: null,
    },
  }]);

  // Rejecting setMetadata on a host without entityMetadata does not throw.
  await assert.doesNotReject(() => afterHook(
    {
      agent: { id: "a4", provider: "codex", background: false, parentAgentId: null, metadata: {} },
      turnId: "t4",
      outcome: { kind: "completed" },
    },
    {
      paseo: {
        agents: {
          ref: () => ({
            timeline: { refetch: async () => ({ entries: [{ turnId: "t4", item: { type: "assistant_message", text: "**Next prompt:** Try" } }] }) },
            setMetadata: async () => { throw new Error("Update the host to use metadata."); },
          }),
        },
      },
    },
  ));

  // Race: a newer turn starts while t2 refetch is in flight.
  metadataWrites.length = 0;
  const slowDone = afterHook(
    {
      agent: { id: "a2", provider: "codex", background: false, parentAgentId: null, metadata: {} },
      turnId: "t2",
      outcome: { kind: "completed" },
    },
    {
      paseo: makePaseo([
        { turnId: "t2", item: { type: "assistant_message", text: "Stale.\n**Next prompt:** Stale suggestion" } },
      ], true),
    },
  );
  await beforeHook(
    {
      agent: {
        id: "a2",
        provider: "codex",
        background: false,
        parentAgentId: null,
        metadata: { [nextShared.nextPromptMetadataKey]: { turnId: "t1", prompt: "Old" } },
      },
    },
    { paseo: makePaseo([]) },
  );
  resolveSlowRefetch();
  await slowDone;
  assert.deepEqual(norm(metadataWrites), [{
    id: "a2",
    patch: { [nextShared.nextPromptMetadataKey]: null },
  }]);

  removeNext();
  removeTurn();
  assert.deepEqual(removed, [
    "agent.open.before",
    "agent.turn.before",
    "agent.turn.after",
    "agent.archive.after",
  ]);
});
