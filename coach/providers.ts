/**
 * HTTP AI provider runners for the Lapwing coach server:
 *   - openrouter: OpenRouter Chat Completions API (defaults to `openrouter/free`)
 *   - openai:     Any OpenAI-compatible Chat Completions HTTP API (OpenAI, Gemini, Groq, etc.)
 *   - anthropic:  Anthropic Messages API (`@anthropic-ai/sdk`)
 *
 * Every runner implements the same `CoachRunner` contract so `coach/app.ts`
 * and the browser's `src/screens/coach/` work identically across providers.
 */
import Anthropic from '@anthropic-ai/sdk';
import type { ChatRequest, CoachConfig, CoachRunner, Effort } from './app';
import { buildParams } from './app';
import { COACH_INSTRUCTIONS, COACH_TOOLS, TOOL_NAMES } from './prompt';

export type CoachProvider = 'openrouter' | 'openai' | 'anthropic';

export const PROVIDERS: CoachProvider[] = ['openrouter', 'openai', 'anthropic'];

export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
export const OPENROUTER_DEFAULT_MODEL = 'openrouter/free';

export class ProviderError extends Error {
  constructor(
    readonly code: 'auth' | 'workspace' | 'rate_limit' | 'network' | 'overloaded' | 'bad_request' | 'api',
    message: string,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

// ---- Anthropic ----

export function createAnthropicRunner(
  client: Anthropic,
  config: Pick<CoachConfig, 'model' | 'effort' | 'maxTokens' | 'fallbacks'>,
): CoachRunner {
  return async (req, handlers, signal) => {
    const params = buildParams(req, { ...config, ratePerMinute: 0, maxConcurrent: 0, maxBodyBytes: 0, provider: 'anthropic' });
    const stream = client.beta.messages.stream(params, { signal });
    stream.on('text', (text) => handlers.onText(text));
    stream.on('streamEvent', (event) => {
      if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') {
        handlers.onTool(event.content_block.name);
      }
    });
    const message = await stream.finalMessage();
    return {
      content: message.content,
      stop_reason: message.stop_reason,
      stop_details: message.stop_details ?? null,
      model: message.model,
      usage: message.usage,
    };
  };
}

// ---- OpenAI-compatible HTTP API (OpenRouter, OpenAI, Gemini, Groq, ...) ----

export interface OpenAIProviderConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  maxTokens: number;
  headers?: Record<string, string>;
  fetch?: typeof fetch;
}

interface OpenAIMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

/** Converts Lapwing's Anthropic-style message list into OpenAI Chat Completions messages. */
export function toOpenAIMessages(req: ChatRequest, instructions = COACH_INSTRUCTIONS): OpenAIMessage[] {
  const language = req.lang === 'en' ? 'English' : 'Brazilian Portuguese (pt-BR)';
  const snapshot = `# Athlete snapshot\n\nLanguage: ${language}\n\n${req.context.trim() || '(No data was sent.)'}`;
  const out: OpenAIMessage[] = [{ role: 'system', content: `${instructions}\n\n---\n\n${snapshot}` }];

  for (const m of req.messages) {
    if (!m.content) continue;
    if (typeof m.content === 'string') {
      out.push({ role: m.role, content: m.content });
      continue;
    }
    const blocks = m.content;
    if (m.role === 'user') {
      const texts: string[] = [];
      for (const b of blocks) {
        if (b.type === 'tool_result') {
          const body =
            typeof b.content === 'string'
              ? b.content
              : Array.isArray(b.content)
                ? b.content
                    .map((x) => (x.type === 'text' ? x.text : ''))
                    .filter(Boolean)
                    .join('\n')
                : '';
          out.push({
            role: 'tool',
            tool_call_id: b.tool_use_id,
            content: b.is_error ? `Error: ${body}` : body,
          });
        } else if (b.type === 'text') {
          texts.push(b.text);
        }
      }
      if (texts.length) out.push({ role: 'user', content: texts.join('\n\n') });
    } else {
      const texts: string[] = [];
      const calls: NonNullable<OpenAIMessage['tool_calls']> = [];
      for (const b of blocks) {
        if (b.type === 'text') texts.push(b.text);
        else if (b.type === 'tool_use') {
          calls.push({
            id: b.id,
            type: 'function',
            function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) },
          });
        }
      }
      out.push({
        role: 'assistant',
        content: texts.length ? texts.join('\n\n') : null,
        ...(calls.length ? { tool_calls: calls } : {}),
      });
    }
  }
  return out;
}

export function toOpenAITools(tools: Anthropic.Beta.BetaTool[] = COACH_TOOLS) {
  return tools.map((t) => ({
    type: 'function' as const,
    function: {
      name: t.name,
      description: t.description ?? '',
      parameters: t.input_schema,
    },
  }));
}

interface OpenAIStreamChunk {
  model?: string;
  choices?: {
    delta?: {
      content?: string | null;
      tool_calls?: {
        index: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }[];
    };
    finish_reason?: string | null;
  }[];
  usage?: Record<string, unknown>;
}

export function createOpenAIRunner(cfg: OpenAIProviderConfig): CoachRunner {
  const fetchFn = cfg.fetch ?? ((...args) => globalThis.fetch(...args));
  const endpoint = `${cfg.baseUrl.replace(/\/+$/, '')}/chat/completions`;

  return async (req, handlers, signal) => {
    let res: Response;
    try {
      res = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey}`,
          ...cfg.headers,
        },
        body: JSON.stringify({
          model: cfg.model,
          messages: toOpenAIMessages(req),
          tools: toOpenAITools(),
          max_tokens: cfg.maxTokens,
          stream: true,
        }),
        signal,
      });
    } catch (err) {
      if (signal.aborted) throw err;
      throw new ProviderError('network', err instanceof Error ? err.message : String(err));
    }

    if (!res.ok || !res.body) {
      let detail = `HTTP ${res.status}`;
      try {
        const body = (await res.json()) as { error?: { message?: string }; message?: string };
        detail = body.error?.message ?? body.message ?? detail;
      } catch {
        // Non-JSON error body.
      }
      if (res.status === 401 || res.status === 403) throw new ProviderError('auth', detail);
      if (res.status === 429) throw new ProviderError('rate_limit', detail);
      if (res.status >= 500) throw new ProviderError('overloaded', detail);
      if (res.status === 400) throw new ProviderError('bad_request', detail);
      throw new ProviderError('api', detail);
    }

    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    let text = '';
    let model = cfg.model;
    let finishReason: string | null = null;
    let usage: unknown = {};
    const toolAcc = new Map<number, { id: string; name: string; args: string; notified: boolean }>();

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) return;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') return;
      let chunk: OpenAIStreamChunk;
      try {
        chunk = JSON.parse(payload) as OpenAIStreamChunk;
      } catch {
        return;
      }
      if (chunk.model) model = chunk.model;
      if (chunk.usage) usage = chunk.usage;
      const choice = chunk.choices?.[0];
      if (!choice) return;
      if (choice.finish_reason) finishReason = choice.finish_reason;
      const delta = choice.delta;
      if (delta?.content) {
        text += delta.content;
        handlers.onText(delta.content);
      }
      if (delta?.tool_calls) {
        for (const tc of delta.tool_calls) {
          let entry = toolAcc.get(tc.index);
          if (!entry) {
            entry = { id: tc.id ?? `call_${tc.index}`, name: '', args: '', notified: false };
            toolAcc.set(tc.index, entry);
          }
          if (tc.id) entry.id = tc.id;
          if (tc.function?.name) {
            entry.name += tc.function.name;
            if (!entry.notified && TOOL_NAMES.has(entry.name)) {
              entry.notified = true;
              handlers.onTool(entry.name);
            }
          }
          if (tc.function?.arguments) entry.args += tc.function.arguments;
        }
      }
    };

    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        handleLine(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
      }
    }
    if (buf.trim()) handleLine(buf);

    const content: Anthropic.Beta.BetaContentBlock[] = [];
    if (text) content.push({ type: 'text', text, citations: null } as Anthropic.Beta.BetaContentBlock);
    const orderedTools = [...toolAcc.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
    for (const tc of orderedTools) {
      if (!tc.name) continue;
      if (!tc.notified) handlers.onTool(tc.name);
      let input: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(tc.args || '{}') as unknown;
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          input = parsed as Record<string, unknown>;
        }
      } catch {
        // Keep empty object so the browser tool returns a helpful input error.
      }
      content.push({ type: 'tool_use', id: tc.id, name: tc.name, input } as Anthropic.Beta.BetaContentBlock);
    }

    const stop_reason: Anthropic.Beta.BetaStopReason =
      orderedTools.length > 0 || finishReason === 'tool_calls'
        ? 'tool_use'
        : finishReason === 'length'
          ? 'max_tokens'
          : finishReason === 'content_filter'
            ? 'refusal'
            : 'end_turn';

    return { content, stop_reason, stop_details: null, model, usage };
  };
}

// ---- Environment resolution ----

export interface ResolvedProvider {
  provider: CoachProvider;
  model: string;
  runner?: CoachRunner;
  note?: string;
}

const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

export function resolveProviderFromEnv(
  env: NodeJS.ProcessEnv,
  defaults: { effort: Effort; maxTokens: number; fallbacks: boolean },
): ResolvedProvider {
  const rawProvider = env.COACH_PROVIDER?.trim().toLowerCase();
  const openrouterKey = env.OPENROUTER_API_KEY?.trim();
  const openaiKey = env.OPENAI_API_KEY?.trim();
  const openaiBase = env.OPENAI_BASE_URL?.trim();
  const anthropicKey = env.ANTHROPIC_API_KEY?.trim();
  const anthropicToken = env.ANTHROPIC_AUTH_TOKEN?.trim();
  const anthropicWorkspace = env.ANTHROPIC_WORKSPACE_ID?.trim();
  const explicitModel = env.COACH_MODEL?.trim();
  const effortEnv = env.COACH_EFFORT?.trim() as Effort | undefined;
  const effort = effortEnv && EFFORTS.includes(effortEnv) ? effortEnv : defaults.effort;

  let provider: CoachProvider;
  if (rawProvider && PROVIDERS.includes(rawProvider as CoachProvider)) {
    provider = rawProvider as CoachProvider;
  } else if (rawProvider) {
    return {
      provider: 'openrouter',
      model: explicitModel || OPENROUTER_DEFAULT_MODEL,
      note: `unknown COACH_PROVIDER="${rawProvider}" (use openrouter, openai or anthropic)`,
    };
  } else if (openrouterKey || (openaiKey && openaiBase?.includes('openrouter.ai'))) {
    provider = 'openrouter';
  } else if (openaiKey) {
    provider = 'openai';
  } else if (anthropicKey || anthropicToken) {
    provider = 'anthropic';
  } else {
    return {
      provider: 'openrouter',
      model: explicitModel || OPENROUTER_DEFAULT_MODEL,
      note: 'set OPENROUTER_API_KEY, OPENAI_API_KEY or ANTHROPIC_API_KEY',
    };
  }

  if (provider === 'openrouter') {
    const apiKey = openrouterKey || openaiKey;
    const model = explicitModel || OPENROUTER_DEFAULT_MODEL;
    if (!apiKey) {
      return { provider, model, note: 'set OPENROUTER_API_KEY' };
    }
    return {
      provider,
      model,
      runner: createOpenAIRunner({
        apiKey,
        baseUrl: openaiBase || OPENROUTER_BASE_URL,
        model,
        maxTokens: defaults.maxTokens,
        headers: { 'X-Title': 'Lapwing Coach' },
      }),
    };
  }

  if (provider === 'openai') {
    const model = explicitModel || 'gpt-4.1-mini';
    if (!openaiKey) {
      return { provider, model, note: 'set OPENAI_API_KEY' };
    }
    return {
      provider,
      model,
      runner: createOpenAIRunner({
        apiKey: openaiKey,
        baseUrl: openaiBase || 'https://api.openai.com/v1',
        model,
        maxTokens: defaults.maxTokens,
      }),
    };
  }

  // anthropic
  const model = explicitModel || 'claude-opus-5-5';
  if (!anthropicKey && !anthropicToken) {
    return { provider, model, note: 'set ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN' };
  }
  const client = new Anthropic({
    apiKey: anthropicKey || null,
    authToken: anthropicToken || null,
    defaultHeaders: anthropicWorkspace ? { 'anthropic-workspace-id': anthropicWorkspace } : undefined,
  });
  return {
    provider,
    model,
    runner: createAnthropicRunner(client, {
      model,
      effort,
      maxTokens: defaults.maxTokens,
      fallbacks: defaults.fallbacks,
    }),
  };
}
