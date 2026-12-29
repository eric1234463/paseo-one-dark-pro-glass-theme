import { z } from "zod";

export const nextPromptKind = "next-prompt";
export const nextPromptMetadataKey = "paseo-one-dark-pro-glass-theme.nextPrompt";
export const nextPromptAcceptActionId = "next-prompt.accept";
export const nextPromptScope = "next-prompt";
export const nextPromptKeybinding = "Mod+Shift+Y";

// Preserved for historical `kind: "next-prompt"` version 1 timeline rows.
export const nextPromptSchema = z.object({ prompt: z.string().trim().min(1).max(500) });

export const nextPromptMetadataSchema = z.object({
  turnId: z.string().min(1),
  prompt: z.string().trim().min(1).max(500),
});

export type NextPromptMetadata = z.infer<typeof nextPromptMetadataSchema>;

export function extractNextPrompt(text: string): string | null {
  const lastLine = text.trimEnd().split(/\r?\n/).at(-1);
  const candidate = lastLine?.match(/^\*\*Next prompt:\*\* (.+)$/)?.[1];
  const parsed = nextPromptSchema.safeParse({ prompt: candidate });
  return parsed.success ? parsed.data.prompt : null;
}

export function isNextPromptVisibleStatus(status: string | undefined | null): boolean {
  return status === "idle" || status === "closed";
}

export function formatNextPromptPillLabel(prompt: string, compact: boolean, draftEmpty: boolean): string {
  if (compact) return "Next prompt";
  const normalized = prompt.replace(/\s+/g, " ").trim();
  const characters = Array.from(normalized);
  const maxChars = 56;
  const preview = characters.length > maxChars
    ? `${characters.slice(0, maxChars - 1).join("").trimEnd()}…`
    : normalized;
  return `${draftEmpty ? "Insert" : "Preview next"}: ${preview}`;
}
