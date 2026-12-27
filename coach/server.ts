/**
 * Lapwing coach server: a small Node HTTP server that connects the Coach
 * screen to a configured AI API provider so API keys never reach the browser.
 *
 *   npm run coach            # development: reads .env, listens on 127.0.0.1:8001
 *   npm run build:coach      # bundles it into coach/dist/server.mjs (no node_modules needed)
 *   node coach/dist/server.mjs
 *
 * Environment:
 *   COACH_PROVIDER     openrouter | openai | anthropic (auto-detects OPENROUTER_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY)
 *   OPENROUTER_API_KEY API key for OpenRouter (https://openrouter.ai/keys, defaults to openrouter/free)
 *   OPENAI_API_KEY     API key for OpenAI-compatible HTTP endpoints (OpenAI, Gemini, Groq, etc.)
 *   OPENAI_BASE_URL    default https://api.openai.com/v1 (https://openrouter.ai/api/v1 for openrouter)
 *   ANTHROPIC_API_KEY  API key for Anthropic Messages API
 *   ANTHROPIC_AUTH_TOKEN  alternative to ANTHROPIC_API_KEY, sent as Bearer token
 *   ANTHROPIC_WORKSPACE_ID  workspace (wrkspc_…) for keys not scoped to one
 *   COACH_PORT         default 8001          COACH_HOST   default 127.0.0.1 (0.0.0.0 in Docker)
 *   COACH_MODEL        provider-specific model (unset uses provider default)
 *   COACH_EFFORT       low | medium | high | xhigh | max (default medium)
 *   COACH_MAX_TOKENS   default 64000         COACH_RATE_PER_MIN  default 20
 *   COACH_FALLBACKS    "off" disables Anthropic's server-side fallback model
 *
 * It has no login of its own: serve it only behind the app's web server, under
 * /api/coach/, and behind something that authenticates (e.g. Cloudflare
 * Access). Anyone who can reach it can use the configured provider.
 */
import { createServer } from 'node:http';
import { createCoachHandler, DEFAULT_CONFIG, type CoachConfig, type Effort } from './app';
import { resolveProviderFromEnv } from './providers';

const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

function intEnv(name: string, fallback: number): number {
  const value = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const effortEnv = process.env.COACH_EFFORT?.trim() as Effort | undefined;
const effort = effortEnv && EFFORTS.includes(effortEnv) ? effortEnv : DEFAULT_CONFIG.effort;
const maxTokens = intEnv('COACH_MAX_TOKENS', DEFAULT_CONFIG.maxTokens);
const fallbacks = process.env.COACH_FALLBACKS !== 'off';

const resolved = resolveProviderFromEnv(process.env, { effort, maxTokens, fallbacks });

const config: CoachConfig = {
  ...DEFAULT_CONFIG,
  provider: resolved.provider,
  model: resolved.model,
  effort,
  maxTokens,
  ratePerMinute: intEnv('COACH_RATE_PER_MIN', DEFAULT_CONFIG.ratePerMinute),
  fallbacks,
  runner: resolved.runner,
};

const port = intEnv('COACH_PORT', 8001);
const host = process.env.COACH_HOST || '127.0.0.1';
const handle = createCoachHandler(config);
const server = createServer((req, res) => void handle(req, res));
server.listen(port, host, () => {
  const status = resolved.runner ? '' : `, NOT CONFIGURED: ${resolved.note ?? 'check .env'}`;
  console.log(
    `Lapwing coach on http://${host}:${port} (provider ${config.provider}, model ${config.model}${status})`,
  );
});

const stop = () => server.close(() => process.exit(0));
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
