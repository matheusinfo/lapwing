/**
 * Bridges Lapwing's multi-turn tool-calling conversation format to local CLI
 * AI providers (`copilot`, `agy`, `codex`) that accept a single prompt per
 * turn and stream text back.
 *
 * Pure module (no child_process, no I/O) so it can be unit-tested directly.
 */
import type Anthropic from '@anthropic-ai/sdk';
import type { ChatRequest } from './app';
import { TOOL_NAMES } from './prompt';

const FENCE_OPEN = '```lapwing-tool';

export interface ParsedToolCall {
  type: 'tool_use';
  id: string;
  name: string;
  input: Record<string, unknown>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Formats one conversation turn into a clear plain-text transcript section.
 * Tool calls and tool results are preserved so multi-round tool loops work
 * identically to native tool-calling APIs.
 */
function formatMessage(msg: Anthropic.Beta.BetaMessageParam, toolNamesById: Map<string, string>): string {
  const role = msg.role === 'user' ? 'Athlete' : 'Coach';
  if (!msg.content) return '';
  if (typeof msg.content === 'string') {
    return `### ${role}\n${msg.content.trim()}`;
  }
  const blocks = msg.content;
  const parts: string[] = [];
  for (const block of blocks) {
    if (block.type === 'text' && block.text.trim()) {
      parts.push(block.text.trim());
    } else if (block.type === 'tool_use') {
      toolNamesById.set(block.id, block.name);
      parts.push(`[called tool ${block.name} with ${JSON.stringify(block.input ?? {})}]`);
    } else if (block.type === 'tool_result') {
      const name = toolNamesById.get(block.tool_use_id) ?? block.tool_use_id;
      const body =
        typeof block.content === 'string'
          ? block.content
          : Array.isArray(block.content)
            ? block.content
                .map((b) => (b.type === 'text' ? b.text : ''))
                .filter(Boolean)
                .join('\n')
            : '';
      parts.push(`[tool_result ${name}${block.is_error ? ' ERROR' : ''}]\n${body}`);
    }
  }
  if (!parts.length) return '';
  const heading =
    msg.role === 'user' && blocks.every((b) => b.type === 'tool_result') ? 'Tool results' : role;
  return `### ${heading}\n${parts.join('\n\n')}`;
}

function formatToolsSpec(tools: Anthropic.Beta.BetaTool[]): string {
  const specs = tools.map((t) => `- **${t.name}**: ${t.description ?? ''}\n  Input JSON schema: ${JSON.stringify(t.input_schema)}`);
  return [
    '# Tools available in Lapwing',
    'You do NOT have shell, filesystem, web or local IDE tools here. Never try to run shell commands or read files.',
    'Instead, if you need more details from the athlete\'s browser data, call one or more of the Lapwing tools below by outputting ONLY fenced blocks in this exact format and stopping immediately (do not guess or invent tool output):',
    '',
    '```lapwing-tool',
    '{"name":"list_runs","input":{"from":"2026-10-01"}}',
    '```',
    '',
    'Only emit a ```lapwing-tool block when you actually need data not already present in the Athlete snapshot or earlier Tool results. Otherwise answer the athlete directly in Markdown.',
    '',
    ...specs,
  ].join('\n');
}

/**
 * Builds the full prompt sent to a CLI provider for one turn.
 * When `maxChars` is set (e.g. to stay under OS argv limits), older middle
 * turns are trimmed while keeping the instructions, snapshot, first question
 * and most recent turns intact.
 */
export function buildCliPrompt(
  req: ChatRequest,
  instructions: string,
  tools: Anthropic.Beta.BetaTool[],
  maxChars?: number,
): string {
  const language = req.lang === 'en' ? 'English' : 'Brazilian Portuguese (pt-BR)';
  const snapshot = `# Athlete snapshot\n\nLanguage: ${language}\n\n${req.context.trim() || '(No data was sent.)'}`;
  const header = [instructions, formatToolsSpec(tools), snapshot].join('\n\n---\n\n');
  const footer = '---\n\nRespond now as the running coach. Follow the language in the Athlete snapshot (or the athlete\'s latest message).';

  const toolNamesById = new Map<string, string>();
  const rendered = req.messages.map((m) => formatMessage(m, toolNamesById)).filter(Boolean);

  let transcript = `# Conversation\n\n${rendered.join('\n\n')}`;
  let prompt = `${header}\n\n---\n\n${transcript}\n\n${footer}`;

  if (maxChars && prompt.length > maxChars && rendered.length > 2) {
    const budget = Math.max(2000, maxChars - header.length - footer.length - 200);
    const kept: string[] = [];
    let used = 0;
    for (let i = rendered.length - 1; i >= 0; i--) {
      const part = rendered[i];
      if (used + part.length + 2 > budget && kept.length >= 1) break;
      kept.unshift(part);
      used += part.length + 2;
    }
    const omitted = rendered.length - kept.length;
    transcript =
      omitted > 0
        ? `# Conversation\n\n[${omitted} earlier message(s) omitted to fit CLI prompt limit]\n\n${kept.join('\n\n')}`
        : `# Conversation\n\n${kept.join('\n\n')}`;
    prompt = `${header}\n\n---\n\n${transcript}\n\n${footer}`;
  }
  return prompt;
}

const TOOL_BLOCK_RE = /```lapwing-tool[ \t]*\r?\n([\s\S]*?)```/g;

/**
 * Extracts valid `lapwing-tool` calls from a CLI response and strips those
 * fenced blocks from the visible assistant text.
 */
export function parseCliToolCalls(
  rawText: string,
  validNames: Set<string> = TOOL_NAMES,
  idPrefix = 'cli_tool',
): { text: string; toolCalls: ParsedToolCall[] } {
  const toolCalls: ParsedToolCall[] = [];
  let seq = 0;
  const cleaned = rawText.replace(TOOL_BLOCK_RE, (full, body: string) => {
    const trimmed = body.trim();
    if (!trimmed) return full;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return full;
    }
    const items = Array.isArray(parsed) ? parsed : [parsed];
    const valid: ParsedToolCall[] = [];
    for (const item of items) {
      if (!isRecord(item) || typeof item.name !== 'string' || !validNames.has(item.name)) {
        return full;
      }
      const input = item.input === undefined ? {} : item.input;
      if (!isRecord(input)) return full;
      valid.push({ type: 'tool_use', id: `${idPrefix}_${++seq}`, name: item.name, input });
    }
    if (!valid.length) return full;
    toolCalls.push(...valid);
    return '';
  });
  return {
    text: cleaned.replace(/\n{3,}/g, '\n\n').trim(),
    toolCalls,
  };
}

/**
 * Streaming filter that forwards assistant text deltas in real time while
 * suppressing any ```lapwing-tool ... ``` blocks so raw tool JSON never
 * flashes in the chat UI.
 */
export class CliTextFilter {
  private pending = '';
  private insideTool = false;

  constructor(private readonly onText: (delta: string) => void) {}

  push(chunk: string): void {
    if (!chunk) return;
    this.pending += chunk;
    this.drain(false);
  }

  flush(): void {
    this.drain(true);
  }

  private drain(final: boolean): void {
    for (;;) {
      if (this.insideTool) {
        const close = this.pending.indexOf('```');
        if (close < 0) {
          // Keep only the last 2 chars in case a closing ``` splits across chunks.
          if (!final && this.pending.length > 2) this.pending = this.pending.slice(-2);
          if (final) this.pending = '';
          return;
        }
        this.pending = this.pending.slice(close + 3);
        if (this.pending.startsWith('\r\n')) this.pending = this.pending.slice(2);
        else if (this.pending.startsWith('\n')) this.pending = this.pending.slice(1);
        this.insideTool = false;
        continue;
      }

      const idx = this.pending.indexOf(FENCE_OPEN);
      if (idx >= 0) {
        const before = this.pending.slice(0, idx);
        if (before) this.onText(before);
        this.pending = this.pending.slice(idx + FENCE_OPEN.length);
        this.insideTool = true;
        continue;
      }

      if (final) {
        if (this.pending) {
          this.onText(this.pending);
          this.pending = '';
        }
        return;
      }

      // Hold back only a trailing prefix that could still complete ```lapwing-tool.
      let hold = 0;
      const maxCheck = Math.min(this.pending.length, FENCE_OPEN.length - 1);
      for (let len = maxCheck; len >= 1; len--) {
        if (FENCE_OPEN.startsWith(this.pending.slice(-len))) {
          hold = len;
          break;
        }
      }
      const emitLen = this.pending.length - hold;
      if (emitLen > 0) {
        this.onText(this.pending.slice(0, emitLen));
        this.pending = this.pending.slice(emitLen);
      }
      return;
    }
  }
}
