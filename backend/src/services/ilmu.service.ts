/**
 * ILMU API client (YTL AI Labs, https://docs.ilmu.ai). OpenAI-compatible chat completions.
 *
 * Configuration (server-side only, never sent to the browser):
 *   ILMU_API_KEY     required to enable AI features
 *   ILMU_BASE_URL    default https://api.ilmu.ai/v1
 *   ILMU_MODEL       default ilmu-mini-v3.3 (available on pay-as-you-go; nemo-super needs a Claw plan)
 *   ILMU_TIMEOUT_MS  default 30000
 *
 * Every request sends X-ILMU-No-Capture: true so ILMU keeps only the usage record, not the
 * supplier document content. Rate-limit 429s and 5xx are retried with Retry-After; a used-up
 * quota, a missing balance, a bad key or a model outside the plan are not retried.
 */

export class IlmuError extends Error {
  constructor(message: string, readonly status: number | null, readonly code: string | null) {
    super(message);
  }
}

export interface IlmuConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
}

export function ilmuConfig(env: NodeJS.ProcessEnv = process.env): IlmuConfig | null {
  const apiKey = env.ILMU_API_KEY?.trim();
  if (!apiKey) return null;
  return {
    apiKey,
    baseUrl: (env.ILMU_BASE_URL?.trim() || 'https://api.ilmu.ai/v1').replace(/\/+$/, ''),
    model: env.ILMU_MODEL?.trim() || 'ilmu-mini-v3.3',
    timeoutMs: Number(env.ILMU_TIMEOUT_MS) > 0 ? Number(env.ILMU_TIMEOUT_MS) : 30_000,
  };
}

/** Parses a JSON reply, removing a markdown fence that some models add even in JSON mode. */
export function parseJsonReply(text: string): unknown {
  const fenced = text.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return JSON.parse(fenced ? fenced[1] : text);
}

const RETRIES = 2;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function retryable(status: number, reason: string | null) {
  if (status === 429) return reason !== 'billing.token_quota_exhausted';
  return status >= 500;
}

function explain(status: number, code: string | null, reason: string | null, message: string) {
  if (status === 401) return 'The ILMU API key is missing, wrong or deactivated';
  if (status === 402) return 'The ILMU pay-as-you-go balance is used up';
  if (status === 403) return 'This ILMU model is not available on the current plan';
  if (status === 429 && reason === 'billing.token_quota_exhausted') return 'The ILMU monthly quota is used up';
  if (status === 429) return 'ILMU rate limit reached; try again shortly';
  return `ILMU request failed (${status}${code ? ' ' + code : ''}): ${message}`.slice(0, 300);
}

/**
 * Sends a system and user prompt in JSON mode and returns the parsed object.
 * The system prompt must describe the JSON shape; callers validate the result.
 */
export async function chatJson(config: IlmuConfig, system: string, user: string, maxTokens = 2000): Promise<{ data: unknown; model: string; usage: unknown }> {
  const body = JSON.stringify({
    model: config.model,
    temperature: 0,
    max_tokens: maxTokens,
    response_format: { type: 'json_object' },
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
  });
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(config.baseUrl + '/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + config.apiKey, 'Content-Type': 'application/json', 'X-ILMU-No-Capture': 'true' },
        body,
        signal: AbortSignal.timeout(config.timeoutMs),
      });
    } catch (error) {
      if (attempt < RETRIES && (error as Error).name !== 'TimeoutError') { await sleep(500 * 2 ** attempt); continue; }
      throw new IlmuError((error as Error).name === 'TimeoutError' ? 'ILMU did not answer in time' : 'Could not reach ILMU', null, null);
    }
    if (!res.ok) {
      const reason = res.headers.get('x-ilmu-error-code');
      const detail = await res.json().catch(() => null) as { error?: { message?: string; code?: string } } | null;
      if (attempt < RETRIES && retryable(res.status, reason)) {
        const header = res.headers.get('retry-after');
        const wait = Math.min(header !== null && Number.isFinite(Number(header)) ? Number(header) : 2 ** attempt, 5);
        await sleep(wait * 1000);
        continue;
      }
      const code = detail?.error?.code ?? null;
      throw new IlmuError(explain(res.status, code, reason, detail?.error?.message ?? res.statusText), res.status, reason ?? code);
    }
    const reply = await res.json() as { model?: string; usage?: unknown; choices?: Array<{ message?: { content?: string | null } }> };
    const content = reply.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) throw new IlmuError('ILMU returned an empty reply', res.status, null);
    try {
      return { data: parseJsonReply(content), model: reply.model ?? config.model, usage: reply.usage ?? null };
    } catch {
      throw new IlmuError('ILMU returned a reply that is not JSON', res.status, null);
    }
  }
}
