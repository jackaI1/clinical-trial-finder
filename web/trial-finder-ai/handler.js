// Handles POST {text, condition} from the trial finder's typing box and replies
// {condition, facts}. Runs on Cloudflare Workers AI. Nothing is stored or logged.
//
// Guards, besides the ones in understand.js:
// - only the site's own pages can call it (Origin check), and only with a small JSON body
// - the questions come from the site's data, never from the request
// - per-visitor and overall rate limits, so one visitor can't use up the day's free allowance
// - on the Workers Free plan the daily allowance is a hard stop, so it can't run up a bill
import { MAX_TEXT, buildMessages, guessCondition, parseReply, questionsFor, readFacts, saidNoOthers } from './understand.js';

export const MODEL = '@cf/openai/gpt-oss-120b';

const ERRORS = { origin: 403, method: 405, size: 413, input: 400, busy: 429, limit: 503, failed: 502 };

function reply(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  });
}
const fail = error => reply({ error }, ERRORS[error]);

function replyText(result) {
  if (typeof result?.response === 'string') return result.response;
  return result?.choices?.[0]?.message?.content ?? '';
}

// data: the finder's index (data.js). loadChunk(file): a condition's trials file.
export async function understandRequest(request, env, { data, loadChunk, today = new Date().toISOString().slice(0, 10) }) {
  const allowed = String(env.ALLOWED_ORIGINS || 'https://jacklai.ca').split(',').map(s => s.trim());
  const origin = request.headers.get('origin');
  if (!origin || !allowed.includes(origin)) return fail('origin');
  if (request.method !== 'POST') return fail('method');
  if (Number(request.headers.get('content-length') || 0) > 8000) return fail('size');

  let body;
  try { body = JSON.parse(await request.text()); } catch { return fail('input'); }
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  const condition = body?.condition ?? null;
  const asked = typeof body?.asked === 'string' && /^[a-z0-9_]{1,40}$/.test(body.asked) ? body.asked : null;
  if (!text || text.length > MAX_TEXT * 2) return fail('input');
  if (condition !== null && !data.conditions.some(c => c.id === condition)) return fail('input');

  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  for (const [limiter, key] of [[env.PER_VISITOR, ip], [env.EVERYONE, 'all']]) {
    if (limiter && !(await limiter.limit({ key })).success) return fail('busy');
  }

  // asked: the question they're replying to, if any. Only ever matched against the site's own questions.
  const read = async (picked, asked = null) => {
    const c = data.conditions.find(x => x.id === picked);
    const chunk = c ? await loadChunk(c.file) : null;
    const questions = questionsFor(data, chunk, text, undefined, asked);
    const result = await env.AI.run(env.MODEL || MODEL, {
      messages: buildMessages(data, questions, text, { condition: picked, asked: questions[asked] ? asked : null, today }),
      max_tokens: 3000,
      temperature: 0,
      reasoning_effort: 'low',
    });
    return readFacts(data, questions, parseReply(replyText(result)), { condition: picked });
  };

  try {
    // A message that plainly names one condition skips the model's first read.
    const guess = condition ? null : guessCondition(data, text);
    let out = await read(condition || guess?.condition || null, asked);
    if (guess) {
      out.condition = guess.condition;
      if (guess.dx && !out.facts.dx_main) out.facts.dx_main = { value: guess.dx };
    }
    // Typed before picking a condition: once we know it, read again with its own questions.
    if (!condition && !guess && out.condition) {
      const first = out;
      out = await read(out.condition);
      out.facts = { ...first.facts, ...out.facts };
    }
    if (out.facts.other_dx?.value === 'none' && asked !== 'other_dx' && !saidNoOthers(text)) delete out.facts.other_dx;
    return reply(out);
  } catch (error) {
    const message = String(error?.message || error);
    return fail(/4006|daily free allocation|neurons/i.test(message) ? 'limit' : /429|3040|capacity/i.test(message) ? 'busy' : 'failed');
  }
}
