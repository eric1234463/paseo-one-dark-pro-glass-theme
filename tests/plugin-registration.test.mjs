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
    "./client/compare-panel": { contributeComparePanel: contribution("compare-panel") },
    "./client/next-prompt": { contributeNextPrompt: contribution("next-prompt") },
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
    "register:compare-panel",
    "register:next-prompt",
  ]);

  cleanup();

  assert.deepEqual(events.slice(3), [
    "cleanup:agent-log",
    "cleanup:compare-panel",
    "cleanup:next-prompt",
  ]);
});
