import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import React from "react";
import ts from "typescript";
import { z } from "zod";

const moduleCache = new Map();

const norm = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

async function loadTsModule(relativePath, mocks = {}, options = {}) {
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
  const jsxRuntime = options.jsxRuntime ?? {
    jsx: () => null,
    jsxs: () => null,
    Fragment: Symbol("Fragment"),
  };
  const require = (request) => {
    if (Object.hasOwn(mocks, request)) return mocks[request];
    if (request === "zod") return { z };
    if (request === "react") return React;
    if (request === "react/jsx-runtime") return jsxRuntime;
    throw new Error(`Unexpected import in ${relativePath}: ${request}`);
  };
  vm.runInNewContext(outputText, { module, exports: module.exports, require, console: options.console ?? console, ...options.globals });
  return module.exports;
}

const elementJsxRuntime = {
  jsx: (type, props) => ({ type, props: props ?? {} }),
  jsxs: (type, props) => ({ type, props: props ?? {} }),
  Fragment: Symbol("Fragment"),
};

function findElements(node, predicate, results = []) {
  if (node == null || typeof node === "boolean" || typeof node === "string" || typeof node === "number") {
    return results;
  }
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, results);
    return results;
  }
  if (typeof node === "object" && "props" in node) {
    if (predicate(node)) results.push(node);
    findElements(node.props?.children, predicate, results);
  }
  return results;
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
  assert.equal(shared.formatNextPromptPillLabel("Long follow-up", true, true), "Next prompt");
  const fullPreview = "A very long suggested follow-up prompt text here";
  assert.equal(shared.formatNextPromptPillLabel(fullPreview, false, true), `Insert: ${fullPreview}`);
  const longerPrompt = "a".repeat(60);
  assert.equal(shared.formatNextPromptPillLabel(longerPrompt, false, false), `Preview next: ${"a".repeat(55)}…`);
  const emojiAtBoundary = `${"a".repeat(54)}😀x`;
  assert.equal(shared.formatNextPromptPillLabel(emojiAtBoundary, false, true), `Insert: ${emojiAtBoundary}`);
  assert.equal(shared.formatNextPromptPillLabel(`${emojiAtBoundary}y`, false, true), `Insert: ${"a".repeat(54)}😀…`);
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
    commands: 1,
    filesEdited: 1,
    filesRead: 1,
    searches: 1,
    fetches: 1,
    subAgents: 1,
    failed: 2,
    failures: [
      { tool: "Shell" },
      { tool: "Edit", target: "b.ts" },
    ],
    editedFilePaths: ["a.ts"],
  });
  assert.deepEqual(
    norm(summaryMod.formatTurnSummaryParts(summary).map((p) => `${p.text}:${p.tone}`)),
    [
      "2 failed:danger",
      "1 cmd:muted",
      "1 file edited:muted",
      "1 file read:muted",
      "1 search:muted",
      "1 fetch:muted",
      "1 sub-agent:muted",
    ],
  );
  assert.equal(
    summaryMod.formatTurnSummaryAccessibilityLabel(summary),
    "Latest turn: 2 failed tool calls, 1 command, 1 file edited, 1 file read, 1 search, 1 fetch, 1 sub-agent",
  );
  assert.equal(summaryMod.isTurnSummaryVisibleStatus("idle"), true);
  assert.equal(summaryMod.isTurnSummaryVisibleStatus("running"), false);
  assert.equal(summaryMod.isTurnSummaryVisibleStatus("error"), false);
});

test("summarizeTurnEntries counts each failed call only once in failed after dedup and keeps failed-only summaries visible", async () => {
  const summaryMod = await loadTsModule("../shared/turn-summary.ts");

  const failedOnly = summaryMod.summarizeTurnEntries([
    { turnId: "tf", item: { type: "tool_call", callId: "s1", status: "running", detail: { type: "shell" } } },
    { turnId: "tf", item: { type: "tool_call", callId: "s1", status: "failed", detail: { type: "shell" } } },
    { turnId: "tf", item: { type: "tool_call", callId: "s1", status: "failed", detail: { type: "shell" } } },
    { turnId: "tf", item: { type: "tool_call", callId: "e1", status: "failed", detail: { type: "edit", filePath: "a.ts" } } },
    { turnId: "tf", item: { type: "tool_call", callId: "w1", status: "failed", detail: { type: "write", filePath: "b.ts" } } },
    { turnId: "tf", item: { type: "tool_call", callId: "r1", status: "completed", detail: { type: "read", filePath: "c.ts" } } },
    { turnId: "tf", item: { type: "tool_call", callId: "r1", status: "failed", detail: { type: "read", filePath: "c.ts" } } },
    { turnId: "tf", item: { type: "tool_call", callId: "q1", status: "failed", detail: { type: "search" } } },
    { turnId: "tf", item: { type: "tool_call", callId: "f1", status: "failed", detail: { type: "fetch" } } },
    { turnId: "tf", item: { type: "tool_call", callId: "sa1", status: "failed", detail: { type: "sub_agent" } } },
    { turnId: "tf", item: { type: "tool_call", callId: "p1", status: "pending", detail: { type: "shell" } } },
    { turnId: "tf", item: { type: "tool_call", callId: "x1", status: "canceled", detail: { type: "read", filePath: "d.ts" } } },
  ], "tf");

  assert.deepEqual(norm(failedOnly), {
    turnId: "tf",
    commands: 0,
    filesEdited: 0,
    filesRead: 0,
    searches: 0,
    fetches: 0,
    subAgents: 0,
    failed: 7,
    failures: [
      { tool: "Shell" },
      { tool: "Edit", target: "a.ts" },
      { tool: "Write", target: "b.ts" },
      { tool: "Read", target: "c.ts" },
      { tool: "Search" },
    ],
  });
  assert.deepEqual(
    norm(summaryMod.formatTurnSummaryParts(failedOnly).map((p) => `${p.text}:${p.tone}`)),
    ["7 failed:danger"],
  );
  assert.equal(summaryMod.formatTurnSummaryAccessibilityLabel(failedOnly), "Latest turn: 7 failed tool calls");

  const retriedToSuccess = summaryMod.summarizeTurnEntries([
    { turnId: "tr", item: { type: "tool_call", callId: "s1", status: "failed", detail: { type: "shell" } } },
    { turnId: "tr", item: { type: "tool_call", callId: "s1", status: "completed", detail: { type: "shell" } } },
    { turnId: "tr", item: { type: "tool_call", callId: "r2", status: "completed", detail: { type: "read", filePath: "ok.ts" } } },
    { turnId: "tr", item: { type: "tool_call", callId: "r3", status: "failed", detail: { type: "read", filePath: "bad.ts" } } },
    { turnId: "tr", item: { type: "tool_call", callId: "q2", status: "completed", detail: { type: "search" } } },
    { turnId: "tr", item: { type: "tool_call", callId: "q3", status: "failed", detail: { type: "search" } } },
    { turnId: "tr", item: { type: "tool_call", callId: "p2", status: "pending", detail: { type: "fetch" } } },
    { turnId: "tr", item: { type: "tool_call", callId: "c2", status: "canceled", detail: { type: "sub_agent" } } },
  ], "tr");

  assert.deepEqual(norm(retriedToSuccess), {
    turnId: "tr",
    commands: 1,
    filesEdited: 0,
    filesRead: 1,
    searches: 1,
    fetches: 0,
    subAgents: 0,
    failed: 2,
    failures: [
      { tool: "Read", target: "bad.ts" },
      { tool: "Search" },
    ],
  });
});

test("summarizeTurnEntries captures bounded failure context, exit codes, and fallback reasons", async () => {
  const summaryMod = await loadTsModule("../shared/turn-summary.ts");
  const longOutput = `${"ok line\n".repeat(60)}ERR: missing fixture`;
  const summary = summaryMod.summarizeTurnEntries([
    {
      turnId: "t-err",
      item: {
        type: "tool_call",
        callId: "c1",
        status: "failed",
        error: null,
        detail: { type: "shell", command: "npm test\n  --watch=false", exitCode: 1, output: longOutput },
      },
    },
    {
      turnId: "t-err",
      item: {
        type: "tool_call",
        callId: "c2",
        status: "failed",
        error: { message: "ENOENT: no such file" },
        detail: { type: "edit", filePath: "/repo/src/missing.ts" },
      },
    },
    {
      turnId: "t-err",
      item: {
        type: "tool_call",
        callId: "c3",
        status: "failed",
        error: null,
        detail: { type: "fetch", url: "https://example.test/api", code: 503, codeText: "Service Unavailable" },
      },
    },
    {
      turnId: "t-err",
      item: {
        type: "tool_call",
        callId: "c4",
        name: "custom_mcp",
        mcp: { server: "dash", tool: "pg_query" },
        status: "failed",
        error: "permission denied",
        detail: { type: "unknown" },
      },
    },
  ], "t-err");

  assert.equal(summary.failed, 4);
  assert.deepEqual(norm(summary.failures[0]), {
    tool: "Shell",
    target: "npm test --watch=false",
    exitCode: 1,
    reason: `…${longOutput.slice(-299).trimStart()}`,
  });
  assert.deepEqual(norm(summary.failures[1]), {
    tool: "Edit",
    target: "/repo/src/missing.ts",
    reason: "ENOENT: no such file",
  });
  assert.deepEqual(norm(summary.failures[2]), {
    tool: "Fetch",
    target: "https://example.test/api",
    reason: "HTTP 503 Service Unavailable",
  });
  assert.deepEqual(norm(summary.failures[3]), {
    tool: "dash.pg_query",
    reason: "permission denied",
  });
});

test("manifest splits daemon and app requirements and the package and lockfile pin SDK 0.23.0", async () => {
  const manifest = JSON.parse(await readFile(new URL("../paseo-plugin.json", import.meta.url), "utf8"));
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const lock = JSON.parse(await readFile(new URL("../package-lock.json", import.meta.url), "utf8"));

  assert.equal(manifest.requirements?.paseo, ">=0.23.0");
  assert.equal(manifest.requirements?.app, ">=0.21.6");
  for (const [name, version] of Object.entries({
    "@getpaseo/client": "0.23.0",
    "@getpaseo/plugin": "0.23.0",
    "@getpaseo/protocol": "0.23.0",
    zod: "4.6.7",
  })) {
    assert.equal(pkg.devDependencies?.[name], version);
    assert.equal(lock.packages?.[""]?.devDependencies?.[name], version);
    assert.equal(lock.packages?.[`node_modules/${name}`]?.version, version);
  }
  assert.deepEqual(pkg.files, ["paseo-plugin.json", "index.client.tsx", "index.server.ts", "client/", "server/", "shared/"]);
});

test("Next Prompt opens the mobile sheet, copies with an active draft, and changes desktop action with draft state", async () => {
  const shared = await loadTsModule("../shared/next-prompt.ts");
  let currentAgent = null;
  let currentComposer = null;
  const metadataClears = [];
  const hooks = {
    useActionScope: () => null,
    useAgent: (_agentId, selector) => (currentAgent ? selector(currentAgent) : null),
    useComposers: () => (currentComposer ? [currentComposer] : []),
    usePaseo: () => ({
      agents: {
        ref: (id) => ({
          setMetadata: async (patch) => { metadataClears.push({ id, patch }); },
        }),
      },
    }),
  };
  const nextPromptUI = { ...uiStub };
  let copyResult = null;
  let effectDependency;
  let cleanupEffect;
  let nextTimeout = 0;
  const timers = new Map();
  const canceledTimers = [];
  const react = {
    useCallback: (fn) => fn,
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
    useState: () => [copyResult, (value) => { copyResult = value; }],
    useEffect: (effect, [dependency]) => {
      if (dependency === effectDependency) return;
      cleanupEffect?.();
      effectDependency = dependency;
      cleanupEffect = effect();
    },
  };
  const mod = await loadTsModule("../client/next-prompt.tsx", {
    "../shared/next-prompt": shared,
    "@getpaseo/plugin/client": hooks,
    "@getpaseo/plugin/client/ui": nextPromptUI,
    "react-native": rnStub,
    react,
  }, {
    jsxRuntime: elementJsxRuntime,
    globals: {
      setTimeout: (callback, delay) => {
        assert.equal(delay, 1500);
        const handle = ++nextTimeout;
        timers.set(handle, callback);
        return handle;
      },
      clearTimeout: (handle) => {
        canceledTimers.push(handle);
        timers.delete(handle);
      },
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

  const fullPrompt = "Run the full regression suite and summarize every failing case before editing anything else.";
  const theme = {
    colors: {
      surface0: "#141414",
      surface1: "#1B1B1B",
      surface2: "#2C2C2C",
      border: "#242424",
      foreground: "#F5F5F5",
      foregroundMuted: "#A3A3A3",
      accent: "#51A2FF",
      accentForeground: "#141414",
      statusSuccess: "#22C55E",
      statusWarning: "#EAB308",
      statusDanger: "#EF4444",
    },
    fontSize: { sm: 12, base: 14, content: 14 },
  };
  const compactLayout = { compact: true, platform: "ios" };
  let PopoverComponent = null;
  let closed = 0;
  const composerCalls = [];

  const renderPill = (layout = compactLayout) => PillComponent({
    agentId: currentAgent.id,
    workspaceId: "ws-1",
    host: { id: "host-mobile", label: "Mobile" },
    layout,
    theme,
    openScreen: () => {},
    openPopover: (Component) => { PopoverComponent = Component; },
  });
  const renderPopover = () => PopoverComponent({
    agentId: currentAgent.id,
    workspaceId: "ws-1",
    host: { id: "host-mobile", label: "Mobile" },
    layout: compactLayout,
    theme,
    openScreen: () => {},
    close: () => { closed += 1; },
  });

  // Turn 1: non-empty draft blocks Insert, full prompt is shown.
  currentAgent = {
    id: "agent-m1",
    status: "idle",
    metadata: { [shared.nextPromptMetadataKey]: { turnId: "turn-1", prompt: fullPrompt } },
  };
  currentComposer = {
    prompt: "Keep existing text",
    setPrompt: (text) => composerCalls.push(["set", text]),
    focus: async (opts) => composerCalls.push(["focus", opts]),
    send: () => composerCalls.push(["send"]),
  };

  const pillTree = renderPill();
  const [pill] = findElements(pillTree, (el) => el.type === "ComposerPill");
  assert.ok(pill);
  assert.equal(pill.props.label, "Next prompt");
  pill.props.onPress();
  assert.equal(typeof PopoverComponent, "function");

  const blockedPopover = renderPopover();
  assert.equal(findElements(blockedPopover, (el) => el.type === "Text" && el.props.children === fullPrompt).length, 1);
  const [blockedInsert] = findElements(blockedPopover, (el) => el.props.accessibilityLabel === "Insert next prompt into empty draft");
  assert.equal(blockedInsert.props.disabled, true);
  assert.equal(blockedInsert.props.accessibilityState?.disabled, true);
  blockedInsert.props.onPress();
  assert.deepEqual(composerCalls, []);
  assert.equal(closed, 0);

  const buttonByText = (tree, text) => findElements(tree, (el) =>
    el.type === "Pressable" && el.props.children?.props?.children === text)[0];
  assert.ok(findElements(blockedPopover, ({ props }) => props.children ===
    "Suggested follow-up · inserts into draft without sending").length);
  const copy = buttonByText(blockedPopover, "Copy");
  const manualCopyHint = (tree) => findElements(tree, ({ props }) =>
    props.children === "Could not copy automatically. Select the suggestion above and copy it manually.")[0];
  await copy.props.onPress();
  assert.equal(manualCopyHint(renderPopover()).props.accessibilityLiveRegion, "polite");
  assert.deepEqual(composerCalls, []);

  const clipboardWrites = [];
  nextPromptUI.copyText = async (text) => { clipboardWrites.push(text); };
  await copy.props.onPress();
  assert.deepEqual(clipboardWrites, [fullPrompt]);
  const copiedPopover = renderPopover();
  assert.ok(buttonByText(copiedPopover, "Copied"));
  assert.equal(manualCopyHint(copiedPopover), undefined);
  const [expiryHandle] = timers.keys();
  const expire = timers.get(expiryHandle);
  timers.delete(expiryHandle);
  expire();
  assert.ok(buttonByText(renderPopover(), "Copy"));

  nextPromptUI.copyText = async () => { throw new Error("Clipboard denied"); };
  await copy.props.onPress();
  const deniedPopover = renderPopover();
  assert.ok(manualCopyHint(deniedPopover));
  assert.ok(buttonByText(deniedPopover, "Copy"));
  assert.deepEqual(composerCalls, []);

  nextPromptUI.copyText = async () => {};
  await copy.props.onPress();
  assert.ok(buttonByText(renderPopover(), "Copied"));
  const [unmountHandle] = timers.keys();
  assert.equal(typeof timers.get(unmountHandle), "function");
  cleanupEffect?.();
  assert.equal(canceledTimers.at(-1), unmountHandle);
  assert.equal(timers.has(unmountHandle), false);
  copyResult = null;
  cleanupEffect = undefined;
  effectDependency = undefined;

  currentComposer = { ...currentComposer, prompt: "   " };
  const [whitespaceInsert] = findElements(renderPopover(),
    ({ props }) => props.accessibilityLabel === "Insert next prompt into empty draft");
  assert.equal(whitespaceInsert.props.disabled, true);
  whitespaceInsert.props.onPress();
  assert.deepEqual(composerCalls, []);

  // Empty draft enables Insert, sets full prompt, focuses end, never sends, closes, and hides pill.
  currentComposer = { ...currentComposer, prompt: "" };
  const readyPopover = renderPopover();
  const [readyInsert] = findElements(readyPopover, (el) => el.props.accessibilityLabel === "Insert next prompt into empty draft");
  assert.equal(readyInsert.props.disabled, false);
  assert.equal(buttonByText(readyPopover, "Copy"), undefined);
  readyInsert.props.onPress();
  assert.deepEqual(norm(composerCalls), [
    ["set", fullPrompt],
    ["focus", { selection: { start: fullPrompt.length, end: fullPrompt.length } }],
  ]);
  assert.equal(closed, 1);
  assert.equal(renderPill(), null);
  assert.deepEqual(metadataClears, []);

  // Turn 2: Dismiss clears metadata, closes popover, and hides pill.
  PopoverComponent = null;
  currentAgent = {
    id: "agent-m1",
    status: "idle",
    metadata: { [shared.nextPromptMetadataKey]: { turnId: "turn-2", prompt: fullPrompt } },
  };
  const turn2PillTree = renderPill();
  const [turn2Pill] = findElements(turn2PillTree, (el) => el.type === "ComposerPill");
  turn2Pill.props.onPress();
  const turn2Popover = renderPopover();
  const [dismissButton] = findElements(turn2Popover, (el) => el.props.accessibilityLabel === "Dismiss next prompt suggestion");
  dismissButton.props.onPress();
  assert.equal(closed, 2);
  assert.deepEqual(norm(metadataClears), [{ id: "agent-m1", patch: { [shared.nextPromptMetadataKey]: null } }]);
  assert.equal(renderPill(), null);

  currentAgent.metadata[shared.nextPromptMetadataKey] = { turnId: "turn-3", prompt: fullPrompt };
  const desktop = { compact: false, platform: "web" };
  currentComposer = { ...currentComposer, prompt: "existing draft" };
  const desktopTree = renderPill(desktop);
  assert.equal(desktopTree.props.style.gap, 4);
  const [previewPill] = findElements(desktopTree, ({ type }) => type === "ComposerPill");
  assert.match(previewPill.props.label, /^Preview next: .+…$/);
  assert.equal(findElements(desktopTree, ({ props }) => props.name === "Eye").length, 1);
  PopoverComponent = null;
  previewPill.props.onPress();
  assert.equal(typeof PopoverComponent, "function");
  assert.equal(composerCalls.length, 2);

  currentComposer = { ...currentComposer, prompt: "" };
  const [insertPill] = findElements(renderPill(desktop), ({ type }) => type === "ComposerPill");
  assert.match(insertPill.props.label, /^Insert: .+…$/);
  PopoverComponent = null;
  insertPill.props.onPress();
  assert.equal(PopoverComponent, null);
  assert.deepEqual(composerCalls[2], ["set", fullPrompt]);
  assert.equal(renderPill(desktop), null);

  cleanup();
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

test("turn usage formats partial counters and skips missing or invalid metrics", async () => {
  const { formatTurnUsageParts } = await loadTsModule("../shared/turn-summary.ts");
  for (const usage of [
    undefined,
    null,
    {},
    { inputTokens: 0, outputTokens: 0, totalCostUsd: 0 },
    { inputTokens: NaN, outputTokens: Infinity, contextWindowUsedTokens: -1, contextWindowMaxTokens: 100, totalCostUsd: -1 },
    { inputTokens: -1, contextWindowUsedTokens: 5, contextWindowMaxTokens: 0, totalCostUsd: Infinity },
    { contextWindowUsedTokens: Infinity, contextWindowMaxTokens: 100, totalCostUsd: NaN },
    { contextWindowUsedTokens: 5, contextWindowMaxTokens: Infinity },
  ]) {
    assert.deepEqual(norm(formatTurnUsageParts(usage)), []);
  }
  for (const [usage, tokenText] of [
    [{ inputTokens: 12_400, outputTokens: 1800 }, "12.4k in / 1.8k out"],
    [{ inputTokens: 42, outputTokens: -1 }, "42 in"],
    [{ inputTokens: NaN, outputTokens: 1000 }, "1k out"],
    [{ inputTokens: 99_900, outputTokens: 0 }, "99.9k in / 0 out"],
    [{ inputTokens: 120_500 }, "121k in"],
    [{ outputTokens: 1_234_567 }, "1.23M out"],
    [{ outputTokens: 2_000_000 }, "2M out"],
  ]) {
    assert.deepEqual(norm(formatTurnUsageParts(usage)), [{ key: "tokens", text: `${tokenText} tokens`, tone: "muted" }]);
  }
  for (const [used, pct, tone] of [
    [0, 0, "muted"],
    [844, 84, "muted"],
    [845, 85, "muted"],
    [849, 85, "muted"],
    [850, 85, "warning"],
    [1050, 100, "warning"],
  ]) {
    assert.deepEqual(norm(formatTurnUsageParts({
      contextWindowUsedTokens: used,
      contextWindowMaxTokens: 1000,
    })), [{ key: "context", text: `Context ${pct}%`, tone, contextPercent: pct }]);
  }
  assert.deepEqual(norm(formatTurnUsageParts({ totalCostUsd: 0.002 })), [{ key: "cost", text: "<$0.01", tone: "muted" }]);
  assert.deepEqual(norm(formatTurnUsageParts({ totalCostUsd: 0.184 })), [{ key: "cost", text: "$0.18", tone: "muted" }]);
});

test("turn footer appends and announces usage only for a visible summary with tool activity", async () => {
  const shared = await loadTsModule("../shared/turn-summary.ts");
  const summary = {
    turnId: "t1", commands: 2, filesEdited: 0, filesRead: 0, searches: 0, fetches: 0, subAgents: 0, failed: 1,
  };
  const lastUsage = {
    inputTokens: 12_400, outputTokens: 1800, contextWindowUsedTokens: 85, contextWindowMaxTokens: 100, totalCostUsd: 0.184,
  };
  const validMetadata = { [shared.turnSummaryMetadataKey]: summary };
  let agent = { status: "idle", lastUsage, metadata: validMetadata };
  let currentComposer = null;
  const copiedTexts = [];
  const stateSlots = [null, null];
  let slotCursor = 0;
  const { contributeTurnSummary } = await loadTsModule(
    "../client/turn-summary.tsx",
    {
      "../shared/turn-summary": shared,
      "@getpaseo/plugin/client": {
        useAgent: (id, select) => {
          assert.equal(id, "a1");
          return select(agent);
        },
        useComposers: () => (currentComposer ? [currentComposer] : []),
      },
      "@getpaseo/plugin/client/ui": {
        ...uiStub,
        copyText: async (text) => { copiedTexts.push(text); },
      },
      "react-native": rnStub,
      react: {
        useState: (initial) => {
          const idx = slotCursor++;
          if (stateSlots[idx] === undefined) stateSlots[idx] = initial;
          return [stateSlots[idx], (update) => {
            stateSlots[idx] = typeof update === "function" ? update(stateSlots[idx]) : update;
          }];
        },
        useEffect: () => {},
      },
    },
    { jsxRuntime: elementJsxRuntime },
  );
  let Footer;
  contributeTurnSummary({ addChatFooterItem: ({ Component }) => { Footer = Component; } });
  const colors = { accent: "#51A2FF", foreground: "#F5F5F5", foregroundMuted: "#AAAAAA", statusWarning: "#FFAA00", statusDanger: "#FF0000", border: "#303030", surface0: "#141414", surface1: "#1D1D1D", surface2: "#222222" };
  const render = () => {
    slotCursor = 0;
    return Footer({ agentId: "a1", theme: { colors } });
  };
  const rendered = render();
  assert.equal(rendered.props.accessibilityLabel,
    "Latest turn: 1 failed tool call, 2 commands, 12.4k input and 1.8k output tokens, 85% context used, $0.18");
  const [activity, failuresDrawer, editsDrawer, usage] = rendered.props.children;
  assert.equal(failuresDrawer, null);
  assert.equal(editsDrawer, null);
  const textNodes = (tree) => findElements(tree, ({ type }) => type === "Text");
  const icons = (tree) => findElements(tree, ({ type }) => type === "Icon").map(({ props }) => props.name);
  const activityParts = textNodes(activity);
  assert.deepEqual(activityParts.map(({ props }) => props.children), ["Last turn", "1 failed", "2 cmds"]);
  assert.equal(activityParts[1].props.style[1].color, colors.statusDanger);
  assert.equal(rendered.props.style.borderLeftColor, colors.statusDanger);
  assert.deepEqual(icons(activity), ["CircleAlert"]);
  assert.deepEqual(textNodes(usage).map(({ props }) => props.children), ["12.4k in / 1.8k out tokens", "Context 85%", "$0.18"]);
  assert.equal(usage.props.style.borderTopWidth, 1);

  // When failures details and edited files are present, both pills are expandable and failures expose Copy + Draft fix.
  const draftedPrompts = [];
  currentComposer = {
    prompt: "",
    setPrompt: (value) => { draftedPrompts.push(value); },
    focus: () => {},
  };
  agent = {
    status: "idle",
    lastUsage,
    metadata: {
      [shared.turnSummaryMetadataKey]: {
        ...summary,
        filesEdited: 2,
        editedFilePaths: ["src/a.ts"],
        failed: 2,
        failures: [{ tool: "Shell", target: "npm test", exitCode: 1, reason: "AssertionError: expected 2" }],
      },
    },
  };
  const expandableTree = render();
  assert.equal(expandableTree.props.accessible, false);
  const [failButton, editsButton] = findElements(expandableTree, ({ type }) => type === "Pressable");
  assert.ok(failButton && editsButton);
  assert.equal(failButton.props.accessibilityRole, "button");
  assert.deepEqual(norm(failButton.props.accessibilityState), { expanded: false });
  assert.deepEqual(icons(failButton), ["CircleAlert", "ChevronRight"]);

  failButton.props.onPress();
  const expandedTree = render();
  const expandedFailButton = findElements(expandedTree, ({ type }) => type === "Pressable")[0];
  assert.deepEqual(norm(expandedFailButton.props.accessibilityState), { expanded: true });
  assert.deepEqual(icons(expandedFailButton), ["CircleAlert", "ChevronDown"]);
  const drawerButtons = findElements(expandedTree.props.children[1], ({ type }) => type === "Pressable");
  assert.deepEqual(drawerButtons.map((b) => textNodes(b)[0].props.children), ["Copy", "Draft fix"]);
  await drawerButtons[0].props.onPress();
  assert.deepEqual(copiedTexts, ["Shell (exit 1)\nnpm test\nAssertionError: expected 2"]);
  drawerButtons[1].props.onPress();
  assert.deepEqual(draftedPrompts, ["Please investigate and fix the failed Shell (npm test) call. Error: AssertionError: expected 2"]);
  const expandedTexts = textNodes(expandedTree.props.children[1]).map(({ props }) => props.children);
  assert.deepEqual(expandedTexts, [
    "Shell",
    "exit 1",
    "Copy",
    "Draft fix",
    "npm test",
    "AssertionError: expected 2",
    "+1 more failed call in timeline",
  ]);

  // Toggling edited files switches to the edits drawer.
  editsButton.props.onPress();
  const editsTree = render();
  assert.equal(editsTree.props.children[1], null);
  assert.deepEqual(textNodes(editsTree.props.children[2]).map(({ props }) => props.children), [
    "src/a.ts",
    "+1 more edited file",
  ]);

  // Advancing to a new turn automatically collapses the drawer without stale state.
  agent = {
    status: "idle",
    lastUsage,
    metadata: {
      [shared.turnSummaryMetadataKey]: {
        ...summary,
        turnId: "t2",
        failed: 1,
        failures: [{ tool: "Edit", target: "src/app.ts", reason: "Target not found" }],
      },
    },
  };
  const nextTurnTree = render();
  assert.equal(nextTurnTree.props.children[1], null);
  assert.equal(nextTurnTree.props.children[2], null);
  assert.deepEqual(
    norm(findElements(nextTurnTree, ({ type }) => type === "Pressable")[0].props.accessibilityState),
    { expanded: false },
  );

  const noFailureMetadata = { [shared.turnSummaryMetadataKey]: { ...summary, failed: 0 } };
  for (const [context, color, expectedIcons] of [
    [84, colors.border, []],
    [85, colors.statusWarning, ["TriangleAlert"]],
  ]) {
    agent = {
      status: "idle",
      metadata: noFailureMetadata,
      lastUsage: { contextWindowUsedTokens: context, contextWindowMaxTokens: 100 },
    };
    const tree = render();
    assert.deepEqual(textNodes(tree).map(({ props }) => props.children), ["Last turn", "2 cmds", `Context ${context}%`]);
    assert.equal(textNodes(tree)[2].props.style[1].color, context >= 85 ? colors.statusWarning : colors.foregroundMuted);
    assert.equal(tree.props.style.borderLeftColor, color);
    assert.deepEqual(icons(tree), expectedIcons);
  }

  for (const usage of [undefined, null, {}]) {
    agent = { status: "idle", lastUsage: usage, metadata: noFailureMetadata };
    const tree = render();
    assert.equal(tree.props.accessibilityLabel, "Latest turn: 2 commands");
    assert.equal(tree.props.children[3], null);
    assert.deepEqual(textNodes(tree).map(({ props }) => props.children), ["Last turn", "2 cmds"]);
  }
  for (const [status, metadata] of [
    ["idle", {}],
    ["closed", { [shared.turnSummaryMetadataKey]: null }],
    ["running", validMetadata],
    ["idle", { [shared.turnSummaryMetadataKey]: { ...summary, commands: 0, failed: 0 } }],
  ]) {
    agent = { status, lastUsage, metadata };
    assert.equal(render(), null);
  }
});

test("agent-log renders historical rows and shows the failure reason before the scrollable log", async () => {
  const slots = [false, false];
  let cursor = 0;
  const copiedLogs = [];
  const mod = await loadTsModule("../client/agent-log.tsx", {
    "@getpaseo/plugin/client/ui": {
      ...uiStub,
      copyText: async (text) => { copiedLogs.push(text); },
    },
    "react-native": rnStub,
    react: {
      useState: (initial) => {
        const idx = cursor++;
        if (slots[idx] === undefined) slots[idx] = initial;
        return [slots[idx], (update) => {
          slots[idx] = typeof update === "function" ? update(slots[idx]) : update;
        }];
      },
      useEffect: () => {},
    },
  }, { jsxRuntime: elementJsxRuntime });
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
    log: "step 1",
    error: "boom",
    failed: true,
    status: "failed",
    subAgentType: "explore",
  });
  assert.equal(renderer.schema.safeParse(transformed.items[0].data).success, true);

  const colors = { statusDanger: "#EF4444", statusSuccess: "#22C55E", border: "#303030" };
  const render = (data) => {
    cursor = 0;
    return renderer.Component({ item: { data }, theme: { colors } });
  };
  const text = (tree) => findElements(tree, ({ type }) => type === "Text").map(({ props }) => props.children);
  const historical = renderer.schema.parse({ description: "", failed: false, log: "line 1\r\nline 2\r\n" });
  assert.deepEqual(text(render(historical)), ["Agent log · 2 lines", "Completed"]);

  const failedData = transformed.items[0].data;
  const collapsed = render(failedData);
  assert.deepEqual(text(collapsed), ["Agent log · explore · 1 line", "Audit routes", "Failed"]);
  const [header] = findElements(collapsed, ({ type }) => type === "Pressable");
  assert.equal(header.props.style({ pressed: false }).borderColor, colors.statusDanger);
  const badge = header.props.children.at(-1);
  assert.equal(badge.props.style.flexShrink, 0);
  assert.equal(badge.props.children[0].props.name, "CircleAlert");
  header.props.onPress();
  const expandedTree = render(failedData);
  const [callout, copyRow, scrollView] = expandedTree.props.children[1].props.children;
  assert.deepEqual(text(callout), ["Failure reason", "boom"]);
  assert.equal(callout.props.style.borderColor, colors.statusDanger);
  const [copyButton] = findElements(copyRow, ({ type }) => type === "Pressable");
  assert.equal(text(copyButton)[0], "Copy log");
  await copyButton.props.onPress();
  assert.deepEqual(copiedLogs, ["step 1"]);
  assert.equal(scrollView.type, "ScrollView");
  assert.equal(scrollView.props.style.maxHeight, 240);
  assert.deepEqual(text(scrollView), ["step 1"]);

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

test("malformed-tool-call strips raw function_calls XML from assistant messages and keeps prose", async () => {
  const shared = await loadTsModule("../shared/malformed-tool-call.ts");
  const open = "<atem:function_calls>";
  const close = "</atem:function_calls>";
  const xml = `${open}\n<atem:invoke name="ctx_execute">\n<atem:parameter name="language">shell</atem:parameter>\n</atem:invoke>\n${close}`;

  assert.equal(shared.extractMalformedToolCalls("ordinary reply"), null);
  // Mentioning the tag without an invoke is prose, not a malformed call.
  assert.equal(shared.extractMalformedToolCalls(`discussing ${open} syntax`), null);
  assert.deepEqual(norm(shared.extractMalformedToolCalls(xml)), { cleanedText: "", toolNames: ["ctx_execute"] });
  assert.deepEqual(norm(shared.extractMalformedToolCalls(`Dispatching now.\n\n${xml}\n\nThen checking.`)), {
    cleanedText: "Dispatching now.\n\nThen checking.",
    toolNames: ["ctx_execute"],
  });
  // Unterminated block (still streaming) is stripped with its invoke name.
  assert.deepEqual(norm(shared.extractMalformedToolCalls(`Working.${open}<atem:invoke name="bash">`)), {
    cleanedText: "Working.",
    toolNames: ["bash"],
  });
  // Duplicate invokes collapse to one name.
  assert.deepEqual(norm(shared.extractMalformedToolCalls(`${xml}${xml}`).toolNames), ["ctx_execute"]);

  const retryPrompts = [];
  let retryComposer = {
    prompt: "",
    setPrompt: (value) => { retryPrompts.push(value); },
    focus: () => {},
  };
  const mod = await loadTsModule(
    "../client/malformed-tool-call.tsx",
    {
      "@getpaseo/plugin/client": { useComposers: () => (retryComposer ? [retryComposer] : []) },
      "@getpaseo/plugin/client/ui": { ...uiStub, Markdown: "Markdown" },
      "react-native": rnStub,
      "../shared/malformed-tool-call": shared,
    },
    { jsxRuntime: elementJsxRuntime },
  );
  let transformer;
  let renderer;
  const cleanup = mod.contributeMalformedToolCall({
    addTimelineTransformer(entry) {
      transformer = entry;
      return () => {};
    },
    addTimelineRenderer(entry) {
      renderer = entry;
      return () => {};
    },
  });
  assert.equal(transformer.query.itemType, "assistant_message");
  assert.equal(transformer.transform({ item: { type: "assistant_message", text: "ordinary reply" } }), undefined);

  const transformed = transformer.transform({ item: { type: "assistant_message", text: `Done.\n\n${xml}` } });
  assert.equal(transformed.items[0].type, "plugin");
  assert.equal(transformed.items[0].kind, "malformed-tool-call");
  assert.deepEqual(norm(transformed.items[0].data), { text: "Done.", toolNames: ["ctx_execute"] });
  assert.equal(renderer.schema.safeParse(transformed.items[0].data).success, true);

  const props = {
    item: transformed.items[0],
    theme: { colors: { foregroundMuted: "#aaaaaa", statusWarning: "#ffaa00" }, fontSize: { sm: 12 } },
  };
  const rendered = renderer.Component(props);
  const markdown = (tree) => findElements(tree, ({ type }) => type === "Markdown")[0];
  assert.equal(Object.hasOwn(markdown(rendered).props, "workspace"), false);
  assert.deepEqual(norm(markdown(renderer.Component({ ...props, workspaceId: "workspace-1" })).props), {
    workspace: "workspace-1",
    children: "Done.",
  });
  for (const [toolNames, label] of [
    [["ctx_execute"], "ctx_execute"],
    [["ctx_execute", "another_long_tool_name"], "ctx_execute, another_long_tool_name"],
    [[], "unknown tool"],
  ]) {
    const tree = renderer.Component({ ...props, item: { data: { text: "Done.", toolNames } } });
    const [title, body] = findElements(tree, ({ type }) => type === "Text");
    assert.equal(title.props.children, "Tool call not run");
    assert.equal(title.props.style.color, props.theme.colors.statusWarning);
    assert.match(body.props.children, /Ask the agent to retry if needed/);
    assert.ok(body.props.children.includes(`(${label})`));
    const notice = tree.props.children[1];
    assert.equal(notice.props.style.alignItems, "flex-start");
    assert.equal(notice.props.style.borderRadius, 8);
    const [icon, textContainer, retryButton] = notice.props.children;
    assert.equal(icon.props.children.props.name, "CircleAlert");
    assert.equal(textContainer.props.style.flex, 1);
    assert.equal(textContainer.props.style.minWidth, 0);
    assert.equal(retryButton.type, "Pressable");
    retryButton.props.onPress();
  }
  assert.deepEqual(retryPrompts, [
    "Please retry the tool call (ctx_execute) using a native tool call.",
    "Please retry the tool call (ctx_execute, another_long_tool_name) using a native tool call.",
    "Please retry the tool call (unknown tool) using a native tool call.",
  ]);
  retryComposer = { prompt: "existing draft", setPrompt: () => { throw new Error("must not overwrite"); }, focus: () => {} };
  assert.equal(findElements(renderer.Component(props), ({ type }) => type === "Pressable").length, 0);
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
        editedFilePaths: ["x.ts"],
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

async function createTurnStateFixture({ timeline, serviceAccount = false, console: consoleMock } = {}) {
  const nextShared = await loadTsModule("../shared/next-prompt.ts");
  const summaryShared = await loadTsModule("../shared/turn-summary.ts");
  const { contributeTurnState } = await loadTsModule("../server/turn-state.ts", {
    "../shared/next-prompt": nextShared,
    "../shared/turn-summary": summaryShared,
  }, { console: consoleMock });

  const hooks = new Map();
  const refs = [];
  const writes = [];
  const api = (account) => ({
    agents: {
      ref(id) {
        refs.push({ account, id });
        return {
          timeline,
          setMetadata: async (patch) => { writes.push(norm(patch)); },
        };
      },
    },
  });
  contributeTurnState({
    ...(serviceAccount ? { paseo: api("service") } : {}),
    addHook(name, handler) {
      hooks.set(name, handler);
      return () => hooks.delete(name);
    },
  });

  const caller = api("caller");
  const agent = { id: "a1", provider: "codex", metadata: {} };
  return {
    writes,
    refs,
    summaryKey: summaryShared.turnSummaryMetadataKey,
    promptKey: nextShared.nextPromptMetadataKey,
    before: (metadata, signal) => hooks.get("agent.turn.before")(
      { agent: { ...agent, metadata } },
      { paseo: caller, signal },
    ),
    after: (signal, metadata = {}) => hooks.get("agent.turn.after")(
      { agent: { ...agent, metadata }, turnId: "target", outcome: { kind: "completed" } },
      { paseo: caller, signal },
    ),
  };
}

const toolEntry = (callId, type = "shell", status = "completed", turnId = "target") => ({
  turnId,
  item: { type: "tool_call", callId, status, detail: { type } },
});

const replyEntry = (prompt) => ({
  turnId: "target",
  item: { type: "assistant_message", text: `Done.\n\n**Next prompt:** ${prompt}` },
});

function pagedTimeline(pages, reads) {
  return {
    async *pages() {
      for (const [index, entries] of pages.entries()) {
        reads.push(index);
        yield { entries, hasOlder: index < pages.length - 1 };
      }
    },
    refetch: async () => assert.fail("refetch should only run without pages()"),
  };
}

test("turn paging merges three pages chronologically and picks the latest tool status and Codex prompt", async () => {
  const reads = [];
  const fixture = await createTurnStateFixture({
    timeline: pagedTimeline([
      [toolEntry("shell"), replyEntry("Verify the build")],
      [replyEntry("Ignore this older prompt"), toolEntry("edit", "edit", "running"), toolEntry("edit", "edit")],
      [toolEntry("shell", "shell", "running"), toolEntry("search", "search")],
    ], reads),
  });
  await fixture.after();
  assert.deepEqual(reads, [0, 1, 2]);
  assert.deepEqual(fixture.writes, [{
    [fixture.summaryKey]: {
      turnId: "target", commands: 1, filesEdited: 1, filesRead: 0, searches: 1, fetches: 0, subAgents: 0, failed: 0,
    },
    [fixture.promptKey]: { turnId: "target", prompt: "Verify the build" },
  }]);
});

test("turn paging stops at the previous turn and handles a newer turn at the tail", async () => {
  const prev = toolEntry("previous", "fetch", "completed", "previous");
  const next = toolEntry("newer", "fetch", "completed", "next");
  for (const { pages, expectedReads, commands } of [
    { pages: [[prev, toolEntry("new")], [prev]], expectedReads: [0], commands: 1 },
    {
      pages: [[toolEntry("new"), next], [prev, toolEntry("old")], [prev]],
      expectedReads: [0, 1],
      commands: 2,
    },
    { pages: [[next], [toolEntry("old")]], expectedReads: [0], commands: 0 },
  ]) {
    const reads = [];
    const fixture = await createTurnStateFixture({ timeline: pagedTimeline(pages, reads) });
    await fixture.after();
    assert.deepEqual(reads, expectedReads);
    assert.equal(fixture.writes.length, commands ? 1 : 0);
    if (commands) {
      const summary = fixture.writes[0][fixture.summaryKey];
      assert.equal(summary.commands, commands);
      assert.equal(summary.fetches, 0);
    }
  }
});

test("a new turn invalidates an in-flight page walk before it can fetch more or write stale metadata", async () => {
  let markPageRequested;
  let finishPage;
  const pageRequested = new Promise((resolve) => { markPageRequested = resolve; });
  const pageResult = new Promise((resolve) => { finishPage = resolve; });
  const signal = new AbortController().signal;
  const reads = [];
  const fixture = await createTurnStateFixture({
    timeline: {
      async *pages(options) {
        assert.equal(options.wholeTurns, true);
        assert.equal(options.signal, signal);
        reads.push(0);
        yield { entries: [toolEntry("new")], hasOlder: true };
        reads.push(1);
        markPageRequested();
        await pageResult;
        yield { entries: [toolEntry("old")], hasOlder: true };
        reads.push(2);
        yield { entries: [], hasOlder: false };
      },
    },
  });
  const pending = fixture.after(signal);
  await Promise.race([pageRequested, pending.then(() => assert.fail("expected the second page request"))]);
  await fixture.before({ [fixture.summaryKey]: { turnId: "previous" } }, signal);
  finishPage();
  await pending;
  assert.deepEqual(reads, [0, 1]);
  assert.deepEqual(fixture.writes, [{ [fixture.summaryKey]: null }]);
});

test("turn paging caps requests at ten and skips incomplete summaries", async () => {
  for (const pageCount of [10, 11]) {
    const reads = [];
    const pages = Array.from({ length: pageCount }, (_, index) => [toolEntry(`tool-${index}`)]);
    const fixture = await createTurnStateFixture({ timeline: pagedTimeline(pages, reads) });
    await fixture.after();
    assert.deepEqual(reads, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    if (pageCount === 10) {
      assert.equal(fixture.writes.length, 1);
      assert.equal(fixture.writes[0][fixture.summaryKey].commands, 10);
    } else {
      assert.deepEqual(fixture.writes, []);
    }
  }
});

test("capped turn paging retains a known latest Codex prompt and clears stale metadata", async () => {
  for (const latestPrompt of ["Verify build", null]) {
    const reads = [];
    const pages = Array.from({ length: 11 }, (_, index) => [toolEntry(`tool-${index}`)]);
    pages[0].push(latestPrompt
      ? replyEntry(latestPrompt)
      : { turnId: "target", item: { type: "assistant_message", text: "Done." } });
    pages[1].push(replyEntry("Ignore this older prompt"));
    const fixture = await createTurnStateFixture({ timeline: pagedTimeline(pages, reads) });
    await fixture.after(undefined, {
      [fixture.summaryKey]: { turnId: "previous" },
      [fixture.promptKey]: { turnId: "previous", prompt: "Stale prompt" },
    });
    assert.deepEqual(reads, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    assert.deepEqual(fixture.writes, [{
      [fixture.summaryKey]: null,
      [fixture.promptKey]: latestPrompt ? { turnId: "target", prompt: latestPrompt } : null,
    }]);
  }
});

test("paging aborts and transient errors discard partial results and warn at most once", async () => {
  const warnings = [];
  const abortController = new AbortController();
  let requests = 0;
  let failure = Object.assign(new Error("Request aborted"), { name: "AbortError" });
  const fixture = await createTurnStateFixture({
    console: { warn: (...args) => warnings.push(args.join(" ")) },
    timeline: {
      async *pages() {
        requests += 1;
        yield { entries: [toolEntry("first")], hasOlder: true };
        throw failure;
      },
    },
  });
  abortController.abort();
  await fixture.after(abortController.signal);
  await fixture.before({ [fixture.summaryKey]: { turnId: "prior" } }, abortController.signal);
  assert.deepEqual(fixture.refs, []);
  assert.equal(requests, 0);

  await assert.doesNotReject(() => fixture.after());
  assert.deepEqual(warnings, []);

  failure = new Error("Timeline changed while paging history; restart from the beginning.");
  await assert.doesNotReject(() => fixture.after());
  await assert.doesNotReject(() => fixture.after());
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Timeline changed while paging history/);
  assert.equal(requests, 3);
  assert.deepEqual(fixture.writes, []);
});

test("turn hooks prefer the service account and fall back to caller and refetch on older hosts", async () => {
  for (const serviceAccount of [true, false]) {
    let refetches = 0;
    const fixture = await createTurnStateFixture({
      serviceAccount,
      timeline: {
        async refetch(options) {
          refetches += 1;
          assert.deepEqual(norm(options), { direction: "tail", limit: 1, wholeTurns: true });
          return { entries: [toolEntry("shell")] };
        },
      },
    });
    await fixture.before({ [fixture.summaryKey]: { turnId: "prior" } });
    assert.deepEqual(fixture.writes, [{ [fixture.summaryKey]: null }]);
    await fixture.after();
    assert.equal(refetches, 1);
    assert.equal(fixture.writes.length, 2);
    assert.equal(fixture.writes[1][fixture.summaryKey].commands, 1);
    const preferredRef = { account: serviceAccount ? "service" : "caller", id: "a1" };
    assert.deepEqual(fixture.refs, [preferredRef, preferredRef, preferredRef]);
  }
});
