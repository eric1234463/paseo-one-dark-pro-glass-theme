import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

async function loadPluginContribution(events) {
  const source = await readFile(new URL("../index.client.tsx", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
    },
  });
  const contribution = (name) => {
    return () => {
      events.push(`register:${name}`);
      return () => events.push(`cleanup:${name}`);
    };
  };
  const modules = {
    "./client/agent-log": { contributeAgentLog: contribution("agent-log") },
    "./client/malformed-tool-call": { contributeMalformedToolCall: contribution("malformed-tool-call") },
    "./client/next-prompt": { contributeNextPrompt: contribution("next-prompt") },
    "./client/turn-summary": { contributeTurnSummary: contribution("turn-summary") },
  };
  const module = { exports: {} };
  const require = (request) => {
    if (!Object.hasOwn(modules, request)) throw new Error(`Unexpected import: ${request}`);
    return modules[request];
  };
  vm.runInNewContext(outputText, { module, exports: module.exports, require });
  return module.exports.default;
}

test("registers the theme and supporting features without a sidebar view", async () => {
  const events = [];
  const contribute = await loadPluginContribution(events);
  const registeredMethods = [];
  const client = new Proxy({}, {
    get(_target, method) {
      if (typeof method !== "string") return undefined;
      return (contribution) => {
        registeredMethods.push(method);
        if (method === "addTheme") {
          assert.equal(contribution.id, "one-dark-pro-glass");
          assert.equal(contribution.name, "T3 Soft");
          assert.equal(contribution.appearance, "dark");
        }
        return () => events.push(`cleanup:${method}`);
      };
    },
  });

  const cleanup = contribute(client);

  assert.deepEqual(registeredMethods, ["addTheme"]);
  assert.deepEqual(events, [
    "register:agent-log",
    "register:malformed-tool-call",
    "register:next-prompt",
    "register:turn-summary",
  ]);

  cleanup();

  assert.deepEqual(events.slice(4), [
    "cleanup:agent-log",
    "cleanup:malformed-tool-call",
    "cleanup:next-prompt",
    "cleanup:turn-summary",
  ]);
});

test("server entry registers next-prompt and turn-state hooks without Compare RPCs and cleans them up", async () => {
  const source = await readFile(new URL("../index.server.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  });
  const events = [];
  const contribution = (name) => () => {
    events.push(`register:${name}`);
    return () => events.push(`cleanup:${name}`);
  };
  const modules = {
    "./server/next-prompt": { contributeNextPrompt: contribution("next-prompt") },
    "./server/turn-state": { contributeTurnState: contribution("turn-state") },
  };
  const module = { exports: {} };
  vm.runInNewContext(outputText, {
    module,
    exports: module.exports,
    require: (request) => {
      if (!Object.hasOwn(modules, request)) throw new Error(`Unexpected import: ${request}`);
      return modules[request];
    },
  });

  const handled = [];
  const cleanup = module.exports.default({
    handle(contract) {
      handled.push(contract.name);
    },
  });

  assert.deepEqual(events, ["register:next-prompt", "register:turn-state"]);
  assert.deepEqual(handled, []);

  cleanup();
  assert.deepEqual(events.slice(2), ["cleanup:next-prompt", "cleanup:turn-state"]);
});
