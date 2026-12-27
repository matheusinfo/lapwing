/**
 * AI provider runners for the Lapwing coach server:
 *   - copilot:   GitHub Copilot CLI (`copilot --output-format json`)
 *   - agy:       Antigravity CLI (`agy --output-format stream-json`)
 *   - codex:     OpenAI Codex CLI (`codex exec --ephemeral --json -`)
 *   - openai:    Any OpenAI-compatible Chat Completions HTTP API (fetch, no extra deps)
 *   - anthropic: Anthropic Messages API (`@anthropic-ai/sdk`)
 *
 * Every runner implements the same `CoachRunner` contract so `coach/app.ts`
 * and the browser's `src/screens/coach/` work identically across providers.
 */
import Anthropic from '@anthropic-ai/sdk';
import { spawn } from 'node:child_process';
import { accessSync, constants as fsConstants } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import type { ChatRequest, CoachConfig, CoachRunner, CoachTurnResult, Effort } from './app';
import { buildParams } from './app';
import { buildCliPrompt, CliTextFilter, parseCliToolCalls } from './cli-bridge';
import { COACH_INSTRUCTIONS, COACH_TOOLS, TOOL_NAMES } from './prompt';

export type CoachProvider = 'copilot' | 'agy' | 'codex' | 'openai' | 'anthropic';

export const PROVIDERS: CoachProvider[] = ['copilot', 'agy', 'codex', 'openai', 'anthropic'];

export class ProviderError extends Error {
  constructor(
    readonly code: 'auth' | 'workspace' | 'rate_limit' | 'network' | 'overloaded' | 'bad_request' | 'api',
    message: string,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

/** Checks whether an executable exists on PATH (or at an explicit path). */
export function resolveBinary(bin: string, envPath = process.env.PATH ?? ''): string | null {
  const name = bin.trim();
  if (!name) return null;
  const canRun = (p: string): boolean => {
    try {
      accessSync(p, fsConstants.X_OK);
      return true;
    } catch {
      return false;
    }
  };
  if (isAbsolute(name) || name.includes('/')) return canRun(name) ? name : null;
  for (const dir of envPath.split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, name);
    if (canRun(candidate)) return candidate;
  }
  return null;
}

// ---- Anthropic ----

export function createAnthropicRunner(client: Anthropic, config: Pick<CoachConfig, 'model' | 'effort' | 'maxTokens' | 'fallbacks'>): CoachRunner {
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

// ---- OpenAI-compatible HTTP API ----

export interface OpenAIProviderConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  maxTokens: number;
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

// ---- Local CLI providers: copilot, agy, codex ----

export type CliProvider = 'copilot' | 'agy' | 'codex';

export interface CliProviderConfig {
  provider: CliProvider;
  binary: string;
  /** Optional explicit model; undefined lets the CLI use its own default. */
  model?: string;
  /** Optional reasoning effort for CLIs that accept it (`copilot`, `agy`). */
  effort?: Effort;
  /** Directory used as cwd for the spawned CLI (defaults to `/tmp`). */
  cwd?: string;
}

/** Classifies CLI error text into a Lapwing error code. */
export function classifyCliError(message: string): ProviderError {
  const lower = message.toLowerCase();
  if (/(auth|login|logged in|unauthorized|token|credential|forbidden|not authenticated|401|403)/.test(lower)) {
    return new ProviderError('auth', message);
  }
  if (/(rate limit|too many requests|quota|429|limit reached)/.test(lower)) {
    return new ProviderError('rate_limit', message);
  }
  if (/(overloaded|503|529|unavailable|temporarily)/.test(lower)) {
    return new ProviderError('overloaded', message);
  }
  if (/(econnrefused|enotfound|etimedout|network|fetch failed|socket|offline)/.test(lower)) {
    return new ProviderError('network', message);
  }
  return new ProviderError('api', message);
}

/** Max argv length for `agy --print=<prompt>` (Linux MAX_ARG_STRLEN is 128 KiB). */
const AGY_MAX_PROMPT_CHARS = 115_000;

export function createCliRunner(cfg: CliProviderConfig): CoachRunner {
  return async (req, handlers, signal): Promise<CoachTurnResult> => {
    const prompt = buildCliPrompt(
      req,
      COACH_INSTRUCTIONS,
      COACH_TOOLS,
      cfg.provider === 'agy' ? AGY_MAX_PROMPT_CHARS : undefined,
    );

    let args: string[];
    let useStdin = false;
    if (cfg.provider === 'copilot') {
      args = [
        '--output-format',
        'json',
        '--no-custom-instructions',
        '--disable-builtin-mcps',
        '--available-tools',
        '',
        '--no-ask-user',
      ];
      if (cfg.model) args.push('--model', cfg.model);
      if (cfg.effort) args.push('--reasoning-effort', cfg.effort);
      useStdin = true;
    } else if (cfg.provider === 'agy') {
      args = ['--output-format', 'stream-json', '--disable-slash-commands', '--no-server'];
      if (cfg.model) args.push('--model', cfg.model);
      if (cfg.effort) args.push('--effort', cfg.effort);
      args.push(`--print=${prompt}`);
    } else {
      args = ['exec', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--json'];
      if (cfg.model) args.push('-m', cfg.model);
      args.push('-');
      useStdin = true;
    }

    return await new Promise<CoachTurnResult>((resolve, reject) => {
      const child = spawn(cfg.binary, args, {
        cwd: cfg.cwd ?? '/tmp',
        stdio: [useStdin ? 'pipe' : 'ignore', 'pipe', 'pipe'],
        env: process.env,
      });

      let settled = false;
      let killTimer: ReturnType<typeof setTimeout> | undefined;
      const done = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(killTimer);
        signal.removeEventListener('abort', onAbort);
        fn();
      };

      const onAbort = () => {
        child.kill('SIGTERM');
        killTimer = setTimeout(() => child.kill('SIGKILL'), 2000);
        done(() => reject(new DOMException('Aborted', 'AbortError')));
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });

      if (useStdin && child.stdin) {
        child.stdin.on('error', () => {
          // Child exited early; exit handler reports the real error.
        });
        child.stdin.end(prompt);
      }

      const filter = new CliTextFilter((delta) => handlers.onText(delta));
      let stdoutBuf = '';
      let stderrText = '';
      let rawText = '';
      let finalText: string | null = null;
      let reportedModel = cfg.model ?? cfg.provider;
      let usage: unknown = {};
      let cliError: string | null = null;

      const handleJsonLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('{')) return;
        let ev: Record<string, unknown>;
        try {
          ev = JSON.parse(trimmed) as Record<string, unknown>;
        } catch {
          return;
        }

        if (cfg.provider === 'copilot') {
          const type = ev.type;
          const data = (ev.data ?? {}) as Record<string, unknown>;
          if (type === 'assistant.message_delta' && typeof data.deltaContent === 'string') {
            rawText += data.deltaContent;
            filter.push(data.deltaContent);
          } else if (type === 'assistant.message') {
            if (typeof data.model === 'string' && data.model) reportedModel = data.model;
            if (typeof data.content === 'string') finalText = data.content;
          } else if (type === 'result') {
            if (ev.usage) usage = ev.usage;
            if (typeof ev.exitCode === 'number' && ev.exitCode !== 0 && !cliError) {
              cliError = `Copilot CLI exited with code ${ev.exitCode}.`;
            }
          } else if (type === 'session.error' && typeof data.message === 'string') {
            cliError = data.message;
          }
        } else if (cfg.provider === 'agy') {
          const event = ev.event;
          if (event === 'step_update') {
            const u = (ev.step_update ?? {}) as Record<string, unknown>;
            if (u.step_type === 'agent_response' && typeof u.text_delta === 'string') {
              rawText += u.text_delta;
              filter.push(u.text_delta);
            }
          } else if (event === 'result') {
            const r = (ev.result ?? {}) as Record<string, unknown>;
            if (r.usage) usage = r.usage;
            if (r.status === 'ERROR') {
              cliError = typeof r.error === 'string' && r.error ? r.error : 'Antigravity CLI failed.';
            } else if (typeof r.response === 'string') {
              finalText = r.response;
            }
          }
        } else {
          // codex exec --json
          const type = ev.type;
          if (type === 'item.completed') {
            const item = (ev.item ?? {}) as Record<string, unknown>;
            if (item.type === 'agent_message' && typeof item.text === 'string') {
              rawText += (rawText ? '\n\n' : '') + item.text;
              finalText = rawText;
              filter.push(item.text);
            }
          } else if (type === 'turn.completed' && ev.usage) {
            usage = ev.usage;
          } else if (type === 'error' && typeof ev.message === 'string') {
            cliError = ev.message;
          } else if (type === 'turn.failed') {
            const errObj = (ev.error ?? {}) as Record<string, unknown>;
            cliError = typeof errObj.message === 'string' ? errObj.message : 'Codex CLI turn failed.';
          }
        }
      };

      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        stdoutBuf += chunk;
        let nl: number;
        while ((nl = stdoutBuf.indexOf('\n')) >= 0) {
          handleJsonLine(stdoutBuf.slice(0, nl));
          stdoutBuf = stdoutBuf.slice(nl + 1);
        }
      });

      child.stderr?.setEncoding('utf8');
      child.stderr?.on('data', (chunk: string) => {
        if (stderrText.length < 4000) stderrText += chunk;
      });

      child.on('error', (err) => {
        done(() => reject(new ProviderError('api', `Could not start ${cfg.provider} CLI (${cfg.binary}): ${err.message}`)));
      });

      child.on('close', (code) => {
        if (stdoutBuf.trim()) handleJsonLine(stdoutBuf);
        filter.flush();
        if (settled) return;

        const fullRaw = finalText ?? rawText;
        if ((code !== 0 && code !== null) || (cliError && !fullRaw.trim())) {
          const detail = cliError || stderrText.trim() || `${cfg.provider} CLI exited with code ${code}`;
          done(() => reject(classifyCliError(detail)));
          return;
        }

        // If the CLI never streamed deltas (e.g. only emitted finalText), stream it now.
        if (!rawText && fullRaw) {
          const fallbackFilter = new CliTextFilter((d) => handlers.onText(d));
          fallbackFilter.push(fullRaw);
          fallbackFilter.flush();
        }

        const { text, toolCalls } = parseCliToolCalls(fullRaw, TOOL_NAMES, `${cfg.provider}_${Date.now().toString(36)}`);
        const content: Anthropic.Beta.BetaContentBlock[] = [];
        if (text) content.push({ type: 'text', text, citations: null } as Anthropic.Beta.BetaContentBlock);
        for (const call of toolCalls) {
          handlers.onTool(call.name);
          content.push(call as unknown as Anthropic.Beta.BetaContentBlock);
        }

        done(() =>
          resolve({
            content,
            stop_reason: toolCalls.length ? 'tool_use' : 'end_turn',
            stop_details: null,
            model: reportedModel,
            usage,
          }),
        );
      });
    });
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
  const openaiKey = env.OPENAI_API_KEY?.trim();
  const openaiBase = env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1';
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
      provider: 'anthropic',
      model: explicitModel || 'claude-opus-5-5',
      note: `unknown COACH_PROVIDER="${rawProvider}" (use copilot, agy, codex, openai or anthropic)`,
    };
  } else if (openaiKey) {
    provider = 'openai';
  } else if (anthropicKey || anthropicToken) {
    provider = 'anthropic';
  } else {
    return {
      provider: 'copilot',
      model: explicitModel || 'default',
      note: 'set COACH_PROVIDER=copilot|agy|codex, OPENAI_API_KEY, or ANTHROPIC_API_KEY',
    };
  }

  if (provider === 'copilot' || provider === 'agy' || provider === 'codex') {
    const requestedBin = env.COACH_CLI_PATH?.trim() || provider;
    const binary = resolveBinary(requestedBin, env.PATH);
    if (!binary) {
      return {
        provider,
        model: explicitModel || 'default',
        note: `${provider} CLI not found on PATH (${requestedBin})`,
      };
    }
    return {
      provider,
      model: explicitModel || 'default',
      runner: createCliRunner({
        provider,
        binary,
        model: explicitModel || undefined,
        effort: effortEnv && EFFORTS.includes(effortEnv) ? effortEnv : undefined,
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
        baseUrl: openaiBase,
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
