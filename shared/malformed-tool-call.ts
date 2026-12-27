// Some models served through OpenAI-compatible endpoints (notably
// opencode-go/muse-ember-1.1) intermittently emit an intended tool call as
// Anthropic-style `<atem:function_calls>` XML inside the assistant message
// text instead of a native function_call. Pi stores that block as plain
// text and never executes it, so the chat view shows raw XML.
//
// This helper detects those blocks so the client timeline transformer can
// strip them from the rendered message. It is display-only: the call was
// not executed upstream and this plugin cannot run it.
export interface MalformedToolCallText {
  cleanedText: string;
  toolNames: string[];
}

const FUNCTION_CALLS_OPEN = "<atem:function_calls>";
const FUNCTION_CALLS_CLOSE = "</atem:function_calls>";
const BLOCK_PATTERN = /<atem:function_calls>[\s\S]*?<\/atem:function_calls>/g;
const INVOKE_PATTERN = /<atem:invoke\s+name="([^"]+)"\s*>/g;

function collectInvokeNames(text: string, into: string[]) {
  for (const match of text.matchAll(INVOKE_PATTERN)) {
    if (!into.includes(match[1])) into.push(match[1]);
  }
}

export function extractMalformedToolCalls(text: string): MalformedToolCallText | null {
  if (!text.includes(FUNCTION_CALLS_OPEN) && !text.includes(FUNCTION_CALLS_CLOSE)) {
    return null;
  }

  const toolNames: string[] = [];
  let cleaned = text.replace(BLOCK_PATTERN, (block) => {
    collectInvokeNames(block, toolNames);
    return "";
  });

  // Unterminated block (still streaming, or truncated output): everything
  // from the opening tag to the end belongs to the malformed call.
  const tailStart = cleaned.indexOf(FUNCTION_CALLS_OPEN);
  if (tailStart >= 0) {
    collectInvokeNames(cleaned.slice(tailStart), toolNames);
    cleaned = cleaned.slice(0, tailStart);
  }

  // Orphan closing tags left behind by partial blocks.
  cleaned = cleaned.replace(/<\/?atem:[\w-]+[^>]*>/g, "");

  if (toolNames.length === 0) return null;

  const cleanedText = cleaned.replace(/\n{3,}/g, "\n\n").trim();
  return { cleanedText, toolNames };
}
