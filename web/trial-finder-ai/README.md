# Typing for the trial finder

This folder lets people type instead of tapping. Someone writes "I'm 58, type 2 diabetes for about 6 years, on metformin, last A1C was 8.1", and a small Cloudflare Worker taps the matching answer buttons for them.

It runs on [Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/) with the open model `gpt-oss-120b`, which won a benchmark of the free models ([docs/typing_benchmark.md](../../docs/typing_benchmark.md)). The free plan includes 10,000 neurons a day, roughly 60 to 120 typed messages. On the free plan that's a hard stop, so it can't run up a bill. When the allowance runs out, the page says so and people keep tapping.

- [`understand.js`](understand.js) picks the questions to ask about (just the one on screen for a short reply like "Toronto" or "64", which costs a fraction of a full description), builds the prompt and reads the reply. Every answer must be one of the question's own buttons, and anything else is dropped.
- A message that plainly names one condition ("PTSD", "crohn's") is matched to it by the site's own search words, so the model reads it once instead of twice. "No other diagnoses" is only kept when the message says so ("nothing else", "otherwise healthy"), because the model tended to guess it.
- [`handler.js`](handler.js) handles a request: checks it came from the site, applies rate limits, calls the model and reports a used-up allowance.
- [`worker.js`](worker.js) runs the handler as its own Worker. jacklai.ca runs the same handler inside its site Worker instead, at `/api/understand`.

## Privacy

What someone types goes to Cloudflare, which already hosts the site. Cloudflare's [Workers AI data usage](https://developers.cloudflare.com/workers-ai/platform/data-usage/) commitments: inputs and outputs aren't kept after the response, aren't used to train models and aren't shared with other customers. Cloudflare keeps only metadata like token counts and timestamps. The model runs on Cloudflare's own servers, so the text doesn't go to OpenAI. The Worker stores nothing and logs nothing (observability is off), and the page tells people what's sent before they type.

## Prompt injection

Nothing the model writes is shown or run, so the most a crafted message can do is tap wrong buttons for the person who typed it, which they see and can change. The text is fenced off as data, the questions come from the site's own files rather than the request, only the site's own pages can call the Worker, messages are capped at 1,000 characters, and each visitor gets 10 a minute (30 a minute for everyone together).

## Daily budget

With a D1 database bound as `USAGE` (tables in [`schema.sql`](schema.sql)), the handler keeps a running total of today's neurons from each reply's token counts and stops at 9,000, a little short of the free 10,000. Each visitor also gets 15 messages a day, so one person can't use up the day for everyone. Visitors are counted by a salted hash of their IP address (set the salt with `npx wrangler secret put VISITOR_SALT`); the hash changes every day and older days are deleted. Without the database, only the per-minute limits apply.

## Turning it on

You need a free Cloudflare account.

```sh
cd web/trial-finder-ai
npx wrangler deploy
```

Set `ALLOWED_ORIGINS` and `DATA_BASE` in [`wrangler.jsonc`](wrangler.jsonc) to the site that hosts the finder. Then add one line to `web/trial-finder/index.html`, before the `app.js` script, with the address `wrangler deploy` printed:

```html
<script>window.TRIAL_FINDER_AI = 'https://trial-finder-ai.<your-subdomain>.workers.dev';</script>
```

The text box switches on by itself when that address is set.

## Testing

`node --test tests/js/understand.test.mjs` (from the repository root) checks question picking, the prompt, how replies are read and the request handler, with a fake model, so it never calls Cloudflare.
