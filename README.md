# T3 Soft for Paseo

Paseo theme adapted from [T3 Soft](https://t3themes.com/themes/t3-soft/)
by octanethegenio. The earlier [One Dark Pro Night Flat](https://t3themes.com/themes/one-dark-pro-night-flat/)
palette was by pantharshit007. The original Glass palette came from Otty's
`one-dark-pro-glass.ottytheme`, a port of bukitoka/one-dark-pro-max's
`one-dark-pro-glass.json` for Zed.

`index.client.tsx` registers the theme with one `client.addTheme` call —
Paseo fills in the remaining dark-theme tokens.
`index.server.ts` registers the turn-state hooks for Codex Next Prompt and
latest completed turn summaries.

## Agent timeline

In Paseo, open **Settings → Chat** and set **Chat display** to
**Collapse tool calls**. Consecutive calls share a collapsed disclosure. On a
phone, tap the group to open its activity sheet, then tap a call to inspect its
details. A standalone call keeps its own native row. A sub-agent that returns a log without a child session has a separate,
collapsed **Agent log** row showing its task description (up to two lines while
collapsed, full text when expanded), line count, and a right-aligned status badge (**Running**,
**Completed**, **Failed**, or **Canceled**) with icon and text. Expand a failed
row to see the failure reason above the scrollable log when available. Historical
version 1 `agent-log` rows without `status`, `subAgentType`, or `error` continue to
render. Keep **Expand thinking** off to open raw reasoning on demand.

Assistant messages that contain raw `<atem:function_calls>` XML — some
models emit an intended tool call as plain text instead of a native call —
are sanitized by `client/malformed-tool-call.tsx`: the XML block is removed,
surrounding prose still renders as Markdown, and a **Tool call not run**
warning names the affected tools. Ask the agent to retry the call if needed.

Assistant messages, including interim explanations, rendered Markdown tables
and final replies, stay in the timeline alongside user messages, plans and
permission prompts. Paseo owns the display setting and remembers the choice
for the client. **Collapse turns** also folds interim messages after a turn
ends, and **Full** shows each tool call separately.

## Latest turn summary

After a completed interactive turn with tool activity, a compact **Last turn** footer
(`client/turn-summary.tsx`) summarizes real counts from that turn only (such as
commands, unique files edited or read, searches, fetches, sub-agents, and
failed calls). Failed calls appear first with an alert badge. Turns with no
recorded tool activity, running turns, and stale entries are hidden. On Paseo app versions newer than 0.22.4, the footer can
also show input and output tokens, context window usage, and estimated USD
cost in a separate row when the agent's `lastUsage` provides those values.
Context usage at 85% or higher includes a warning icon.

## Codex Next Prompt

When a Codex reply ends with `**Next prompt:** <prompt>`, a compact composer
pill (`client/next-prompt.tsx`) appears above that agent's composer using
`addComposerPillItem` and `useComposers({ agentId })`, isolated per agent and
host. On desktop, **Insert** fills an empty draft and focuses the composer.
**Preview next** opens the full suggestion when the draft has text. Preview
and dismiss buttons sit beside the pill. On compact/mobile layouts, tapping the
pill opens the full scrollable suggestion in a native bottom sheet. With an
existing draft (including whitespace), **Insert** stays disabled and **Copy** is
uses the client clipboard when available. If copying fails, select and copy the
suggestion manually. Inserting leaves the
prompt in the draft for review before sending. Suggestions are cleared when the next turn starts (or fails /
cancels), and dismissing persists to agent metadata when supported. Press
**Mod+Shift+Y** (customizable in **Settings → Shortcuts**, scoped to the
focused agent with an active suggestion; never **Tab**) to accept the current
agent's suggestion into an empty draft. Historical `kind: "next-prompt"`
timeline items remain registered with a silent renderer without
`composerSuggestion`, and the obsolete `v0.17.4` composer patch is no longer
used. Suggestions require Codex CLI 0.121.0 or later.

Paseo's native Diff tab is unchanged.

## Install

```bash
npm ci
npm run typecheck
paseo plugin install "$PWD"
```

Run these commands from the repository root. The plugin requires a Paseo daemon
`>=0.23.0` and a Paseo app `>=0.21.6`. The development SDK
(`@getpaseo/plugin`) is pinned to `0.23.0`. Newer client APIs
(`addComposerPillItem`, `addChatFooterItem`, `addAction`, `addKeybinding`) are
also guarded at runtime for graceful degradation. Then pick **T3 Soft** under
Settings → Appearance. Requires **Enable plugins** on the target daemon.
