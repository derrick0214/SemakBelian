/**
 * ILMU API client (YTL AI Labs, https://docs.ilmu.ai). OpenAI-compatible chat completions.
 *
 * Configuration (server-side only, never sent to the browser):
 *   ILMU_API_KEY     required to enable AI features
 *   ILMU_BASE_URL    default https://api.ilmu.ai/v1
 *   ILMU_MODEL       default ilmu-mini-v3.3 (available on pay-as-you-go; nemo-super needs a Claw plan)
 *   ILMU_VISION_MODEL default ilmu-vision-v1.3, for reading scanned documents; set to "off" to keep local OCR only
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
  /** null when ILMU_VISION_MODEL=off. */
  visionModel: string | null;
  timeoutMs: number;
}

export function ilmuConfig(env: NodeJS.ProcessEnv = process.env): IlmuConfig | null {
  const apiKey = env.ILMU_API_KEY?.trim();
  if (!apiKey) return null;
  return {
    apiKey,
    baseUrl: (env.ILMU_BASE_URL?.trim() || 'https://api.ilmu.ai/v1').replace(/\/+$/, ''),
    model: env.ILMU_MODEL?.trim() || 'ilmu-mini-v3.3',
    visionModel: env.ILMU_VISION_MODEL?.trim().toLowerCase() === 'off' ? null : env.ILMU_VISION_MODEL?.trim() || 'ilmu-vision-v1.3',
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

type Message = { role: 'system' | 'user'; content: string | Array<Record<string, unknown>> };

/** Posts one chat completion with retries and returns the reply text. */
async function complete(config: IlmuConfig, payload: { model: string; messages: Message[]; max_tokens: number; json: boolean }) {
  const body = JSON.stringify({
    model: payload.model,
    temperature: 0,
    max_tokens: payload.max_tokens,
    ...(payload.json ? { response_format: { type: 'json_object' } } : {}),
    messages: payload.messages,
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
    return { content, model: reply.model ?? payload.model, usage: reply.usage ?? null };
  }
}

/**
 * Sends a system and user prompt in JSON mode and returns the parsed object.
 * The system prompt must describe the JSON shape; callers validate the result.
 */
export async function chatJson(config: IlmuConfig, system: string, user: string, maxTokens = 2000): Promise<{ data: unknown; model: string; usage: unknown }> {
  const reply = await complete(config, { model: config.model, max_tokens: maxTokens, json: true,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }] });
  try {
    return { data: parseJsonReply(reply.content), model: reply.model, usage: reply.usage };
  } catch {
    throw new IlmuError('ILMU returned a reply that is not JSON', 200, null);
  }
}

/** Sends one image (PNG or JPEG) with an instruction to the vision model and returns its plain-text reply. */
export async function readImage(config: IlmuConfig, image: Uint8Array, mime: string, instruction: string, maxTokens = 4000) {
  if (!config.visionModel) throw new IlmuError('ILMU vision is turned off', null, null);
  const url = `data:${mime};base64,${Buffer.from(image).toString('base64')}`;
  const reply = await complete(config, { model: config.visionModel, max_tokens: maxTokens, json: false, messages: [{
    role: 'user', content: [{ type: 'text', text: instruction }, { type: 'image_url', image_url: { url, detail: 'high' } }],
  }] });
  return { text: reply.content, model: reply.model };
}
