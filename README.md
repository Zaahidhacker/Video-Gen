# Video-Gen — Cinematic B-roll Studio

One line in, a directed shot out. Video-Gen turns a short idea into a full shot
plan — camera, lens, light, movement, grade, sound — then renders it with
**Gemini Omni 1.2 Flash** (`gemini-omni-1.2-flash`). Three to fifteen second
B-roll clips with native audio, made for editors who need cutaways, not demos.

Live site: https://video-gen-rouge.vercel.app

## Why this is different from gemini.google.com

gemini.google.com sends your words to the model as written. Video-Gen directs
the shot first:

1. **Director Mode (on by default).** Your one line goes to Gemini first. It
   thinks about the scene, plans the camera, lens, light, movement, colour
   grade and sound, then builds the full generation prompt. The video model
   never sees a bare sentence.
2. **Cinematic presets.** Eight B-roll shot types — aerial drone, macro detail,
   golden hour, slow push-in, tracking, timelapse, night neon, product hero.
   One tap sets the camera language.
3. **Cost before you render.** Every clip is priced live from Google's rates
   (about $0.07 a second at 720p). Draft at 360p for $0.19, render the keeper
   at 720p or higher.
4. **Edit in conversation.** Every clip keeps its interaction ID. Refine the
   light, grade or mood with one line, or extend the clip by 5 seconds —
   no re-upload, no re-brief.

## Architecture — no server, your key stays yours

This is a **static site**. There is no backend, no database, no proxy. Every
call goes straight from your browser to Google's Gemini API with your own API
key. The key is stored only in your browser's local storage and is sent to
Google and nowhere else.

That shape is deliberate: video generation is a long, synchronous call (a
render takes minutes), which would time out on a serverless function. Calling
from the browser avoids that entirely — and because the key lives in your
browser, nobody who visits the public link can spend your quota.

- **Generation:** `POST https://generativelanguage.googleapis.com/v1beta/interactions`
  with `{ model: "gemini-omni-1.2-flash", input, response_format: { type: "video", duration, aspect_ratio, resolution } }`.
- **Planning (Director Mode):** `POST /v1beta/models/gemini-4-hydrogen:generateContent`
  with a director brief — think, plan, then build the final prompt.
- **Editing / extending:** the same interactions call with
  `previous_interaction_id` and a one-line instruction.

## Setup

1. Create a Gemini API key in [Google AI Studio](https://aistudio.google.com/apikey)
   on a project **with billing attached**. Omni 1.2 Flash has **no free tier** —
   a free-tier key fails on this model.
2. Open the site, click **API key — not set**, paste the key, hit **Test key**.
   The test calls `GET /v1beta/models/gemini-omni-1.2-flash` — a 200 means the
   key works and the model is reachable.
3. Describe the shot, pick a preset, hit **Generate clip**. Keep the tab open
   while it renders.

## Cost

From Google's pricing page (December 2026). Video output is $12.00 per million
tokens; input tokens are $1.50 per million on top.

| Resolution | Per second | 8 s clip | 15 s clip |
|------------|-----------|----------|-----------|
| 360p — Draft | $0.023 | $0.19 | $0.35 |
| 720p — Master | $0.070 | $0.56 | $1.04 |
| 1080p — Upscaled | $0.104 | $0.83 | $1.56 |
| 4K — Upscaled | $0.209 | $1.67 | $3.13 |

1080p and 4K are upscaled from the native render, not native detail. Paid-tier
limits are 8 requests a minute and 40 a day on Tier 1. Every edit and every
extension is a fresh render, billed as a new clip. Outputs carry an invisible
SynthID watermark.

## Run it locally

No build step, no dependencies to install. Serve the folder statically:

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

Or open `index.html` directly — everything is plain HTML, CSS and one JS file.

## Files

- `index.html` — the page: studio, presets, cost, how-it-works.
- `styles.css` — the design system (dark cinema, one amber accent, Inter).
- `app.js` — all logic: key storage, Director Mode planner, Omni calls,
  editing, extending, history, cost math.
- `README.md` — this file.

## Limits, honestly

- Clips are 3–15 seconds. Extension appends 3–10 seconds per turn, up to
  30 seconds total.
- No negative prompts, temperature, or system instructions on this model —
  exclusions go in the prompt text.
- Reference images (up to 6) and reference video are not wired into the UI
  yet — text-to-video only in this version.
- If the tab closes mid-render, the clip is lost (its interaction ID is only
  known once the call returns). Download clips you want to keep; videos stay
  in the session only.
- The planner model (`gemini-4-hydrogen`) is a setting in the code — if Google
  renames it, update `PLANNER_MODEL` in `app.js`.
