// Handles POST {text, condition} from the trial finder's typing box and replies
// {condition, facts}. Runs on Cloudflare Workers AI. Nothing is stored or logged.
//
// Guards, besides the ones in understand.js:
// - only the site's own pages can call it (Origin check), and only with a small JSON body
// - the questions come from the site's data, never from the request
// - per-visitor and overall rate limits per minute
// - with a USAGE database (D1), a daily budget below Cloudflare's free allowance and a daily
//   cap per visitor, so one person can't use up the day for everyone. Visitors are counted by
//   a salted hash of their IP address that changes every day, and old days are deleted.
// - on the Workers Free plan the daily allowance is a hard stop, so it can't run up a bill
import { MAX_TEXT, buildMessages, guessCondition, parseReply, questionsFor, readFacts, saidNoOthers } from './understand.js';

export const MODEL = '@cf/openai/gpt-oss-120b';

// Cloudflare's free allowance is 10,000 neurons a day, reset at 00:00 UTC. Stopping a little
// short keeps one long message from running past it.
export const DAILY_NEURONS = 9000;
export const VISITOR_DAILY = 15; // typed messages per visitor per day
// gpt-oss-120b costs $0.35 per million input tokens and $0.75 per million output tokens,
// and a neuron is $0.011 per thousand. Without a usage count, assume a typical call.
export const neuronsFor = usage => (usage ? (usage.prompt_tokens || 0) * 0.35 / 11 + (usage.completion_tokens || 0) * 0.75 / 11 : 120);

async function visitorId(day, ip, salt = '') {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${day}|${ip}|${salt}`));
  return [...new Uint8Array(bytes).slice(0, 12)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// 'limit' when today's budget is spent, 'visitor' when this visitor has had their share,
// otherwise counts the message and returns null.
async function checkBudget(db, day, who) {
  const [spent, mine] = await db.batch([
    db.prepare('SELECT neurons FROM ai_day WHERE day = ?').bind(day),
    db.prepare('SELECT messages FROM ai_visitor WHERE day = ? AND who = ?').bind(day, who),
  ]);
  if ((spent.results[0]?.neurons || 0) >= DAILY_NEURONS) return 'limit';
  if ((mine.results[0]?.messages || 0) >= VISITOR_DAILY) return 'visitor';
  await db.batch([
    db.prepare('INSERT INTO ai_visitor (day, who, messages) VALUES (?, ?, 1) ON CONFLICT (day, who) DO UPDATE SET messages = messages + 1').bind(day, who),
    db.prepare('DELETE FROM ai_visitor WHERE day < ?').bind(day),
  ]);
  return null;
}
const spend = (db, day, neurons) => db.prepare('INSERT INTO ai_day (day, neurons) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET neurons = neurons + excluded.neurons').bind(day, neurons).run();

const ERRORS = { origin: 403, method: 405, size: 413, input: 400, busy: 429, visitor: 429, limit: 503, failed: 502 };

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
  // The daily budget. If the database itself fails, typing carries on: Cloudflare's own
  // allowance is still a hard stop behind it.
  const db = env.USAGE || null;
  if (db) {
    let over = null;
    try { over = await checkBudget(db, today, await visitorId(today, ip, env.VISITOR_SALT)); } catch {}
    if (over) return fail(over);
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
    if (db) { try { await spend(db, today, neuronsFor(result?.usage)); } catch {} }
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
