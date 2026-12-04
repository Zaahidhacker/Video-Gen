/* ============================================================
   VIDEO-GEN — app logic
   Static site. Every call goes straight from this browser to
   Google's Gemini API with the user's own key. No server, no
   proxy, no key ever leaves this browser except to Google.
   Model: gemini-omni-1.2-flash on the Interactions API.
   Planner: gemini-4-hydrogen on generateContent (Director Mode).
   ============================================================ */

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const OMNI_MODEL = 'gemini-omni-1.2-flash';
const PLANNER_MODEL = 'gemini-4-hydrogen';

/* Cost math from Google's pricing page (checked Dec 2026):
   video output $12.00 per 1M tokens; input $1.50 per 1M tokens. */
const TOKENS_PER_SECOND = { '360p': 1931, '720p': 5792, '1080p': 8688, '4K': 17376 };
const USD_PER_MILLION_OUTPUT = 12;

const LS_KEY = 'videogen.apiKey';
const LS_HISTORY = 'videogen.history';
const LS_SPEND = 'videogen.sessionSpend';
const LS_PLANNER = 'videogen.plannerModel';

/* ---------------- Shot presets ---------------- */
const PRESETS = [
  {
    id: 'drone', name: 'Aerial Drone', desc: 'A high, slow, sweeping drone shot over the scene — scale and place in one move.',
    tags: ['High altitude', 'Slow push', 'Wide lens'],
    fragment: 'Shot as a high aerial drone shot, slow and smooth, gliding forward over the scene. Wide lens, deep focus, the subject small inside a vast landscape.'
  },
  {
    id: 'macro', name: 'Macro Detail', desc: 'Extreme close-up on texture and detail, shallow focus, the world falling away behind it.',
    tags: ['Extreme close-up', 'Shallow focus', 'Soft light'],
    fragment: 'Shot as an extreme macro close-up, shallow depth of field, the subject razor-sharp while the background melts into soft blur. Delicate, tactile, intimate.'
  },
  {
    id: 'golden', name: 'Golden Hour', desc: 'Low warm sun, long shadows, honeyed light — the hour every B-roll wants.',
    tags: ['Low sun', 'Warm grade', 'Long shadows'],
    fragment: 'Shot at golden hour, low warm sun raking across the scene, long soft shadows, honeyed highlights and a warm cinematic colour grade.'
  },
  {
    id: 'pushin', name: 'Slow Push-In', desc: 'A slow, deliberate dolly toward the subject. Quiet tension, cinema\'s oldest move.',
    tags: ['Slow dolly', 'Single take', 'Shallow focus'],
    fragment: 'Shot as one slow, deliberate dolly push-in toward the subject, the frame tightening gently over the whole clip. Steady, unhurried, cinematic.'
  },
  {
    id: 'tracking', name: 'Tracking Shot', desc: 'The camera moves with the subject, keeping pace — motion that feels effortless.',
    tags: ['Camera tracks', 'Smooth glide', 'Side profile'],
    fragment: 'Shot as a smooth tracking shot, the camera gliding alongside the subject and keeping pace, background drifting past in soft motion blur.'
  },
  {
    id: 'timelapse', name: 'Timelapse', desc: 'Time compressed — clouds, crowds, light moving fast while the frame holds still.',
    tags: ['Locked frame', 'Fast time', 'Moving light'],
    fragment: 'Shot as a timelapse from a locked-off frame, time compressed so clouds, light and movement flow quickly while the composition holds perfectly still.'
  },
  {
    id: 'neon', name: 'Night Neon', desc: 'Wet streets, neon reflections, deep shadows — moody, electric, after dark.',
    tags: ['Night', 'Neon', 'Wet reflections'],
    fragment: 'Shot at night in wet streets under neon light, reflections shimmering on the ground, deep shadows, cool blues against warm neon, moody and electric.'
  },
  {
    id: 'product', name: 'Product Hero', desc: 'A slow orbit around the product in soft studio light — the shot that sells it.',
    tags: ['Slow orbit', 'Studio light', 'Clean grade'],
    fragment: 'Shot as a slow, graceful orbit around the product in soft studio light, gentle highlights rolling across its surface, clean background, premium product-film grade.'
  },
];

/* ---------------- State ---------------- */
const state = {
  apiKey: localStorage.getItem(LS_KEY) || '',
  plannerModel: localStorage.getItem(LS_PLANNER) || PLANNER_MODEL,
  aspect: '16:9',
  duration: 8,
  resolution: '720p',
  presetId: null,
  generating: false,
  currentInteractionId: null,
  currentPrompt: '',
  currentCost: 0,
  sessionSpend: parseFloat(localStorage.getItem(LS_SPEND) || '0') || 0,
  history: JSON.parse(localStorage.getItem(LS_HISTORY) || '[]'),
};
const videoBlobs = new Map(); // interactionId -> object URL (this session only)

/* ---------------- Helpers ---------------- */
const $ = (id) => document.getElementById(id);
const money = (n) => '$' + n.toFixed(2);
const clipCost = (resolution, seconds) =>
  (TOKENS_PER_SECOND[resolution] * seconds * USD_PER_MILLION_OUTPUT) / 1_000_000;

function show(el) { el.hidden = false; }
function hide(el) { el.hidden = true; }

function apiErrorMessage(status, bodyText) {
  let detail = '';
  try { detail = (JSON.parse(bodyText).error || {}).message || ''; } catch (e) { /* plain text */ }
  if (status === 400 && /API_KEY_INVALID/i.test(detail)) {
    return 'That API key isn\'t valid. Check it in the key dialog — it starts with "AIza" — and make sure it was created in Google AI Studio.';
  }
  if (status === 400) return 'Google rejected the request: ' + (detail || 'invalid argument') + '.';
  if (status === 403) return 'Permission denied. The key\'s project needs billing attached — Omni 1.2 Flash has no free tier. Enable billing on the Google Cloud project, then try again.';
  if (status === 404) return 'Model not found. Google may have renamed the model — check the Omni guide linked in the footer.';
  if (status === 429) return 'Rate limit hit. Tier 1 allows 8 requests a minute and 40 a day. Wait a minute and try again.';
  if (status >= 500) return 'Google\'s API had a problem (' + status + '). Wait a moment and try again — you are only billed for clips that render.';
  return 'Request failed (' + status + '): ' + (detail || bodyText.slice(0, 200));
}

async function googleFetch(url, options) {
  const res = await fetch(url, options);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(apiErrorMessage(res.status, text));
  }
  return res;
}

/* ---------------- Cost line + session spend ---------------- */
function refreshCostLine() {
  const cost = clipCost(state.resolution, state.duration);
  const draft = clipCost('360p', state.duration);
  $('costLine').innerHTML =
    state.duration + 's at ' + state.resolution + ' · about <strong>' + money(cost) +
    '</strong> per clip · draft at 360p costs ' + money(draft);
  $('generateSub').textContent =
    $('directorMode').checked ? 'Director plans it, Omni renders it' : 'Your words, straight to Omni';
}
function refreshSpend() {
  $('sessionSpend').textContent = 'Session ' + money(state.sessionSpend);
  localStorage.setItem(LS_SPEND, String(state.sessionSpend));
}

/* ---------------- Presets ---------------- */
function renderPresets() {
  const chips = $('presetChips');
  const grid = $('presetGrid');
  chips.innerHTML = '';
  grid.innerHTML = '';
  for (const p of PRESETS) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip' + (state.presetId === p.id ? ' is-active' : '');
    chip.textContent = p.name;
    chip.setAttribute('aria-pressed', state.presetId === p.id ? 'true' : 'false');
    chip.addEventListener('click', () => selectPreset(state.presetId === p.id ? null : p.id));
    chips.appendChild(chip);

    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'card preset-card';
    card.innerHTML =
      '<p class="card-num">' + p.tags[0] + '</p><h3>' + p.name + '</h3><p>' + p.desc + '</p>' +
      '<span class="preset-tags">' + p.tags.map((t) => '<span>' + t + '</span>').join('') + '</span>';
    card.addEventListener('click', () => {
      selectPreset(p.id);
      document.getElementById('studio').scrollIntoView({ behavior: 'smooth' });
      $('prompt').focus({ preventScroll: true });
    });
    grid.appendChild(card);
  }
}
function selectPreset(id) {
  state.presetId = id;
  renderPresets();
}
function presetFragment() {
  const p = PRESETS.find((x) => x.id === state.presetId);
  return p ? p.fragment : '';
}

/* ---------------- API key dialog ---------------- */
function openKeyDialog() {
  show($('keyDialogBackdrop'));
  $('apiKeyInput').value = state.apiKey;
  $('keyStatus').textContent = '';
  $('keyStatus').className = 'dialog-status';
  setTimeout(() => $('apiKeyInput').focus(), 50);
}
function closeKeyDialog() { hide($('keyDialogBackdrop')); }
function refreshKeyPill() {
  const pill = $('keyPill');
  if (state.apiKey) {
    pill.textContent = 'API key — set';
    pill.classList.add('is-set');
  } else {
    pill.textContent = 'API key — not set';
    pill.classList.remove('is-set');
  }
}
async function testKey(key) {
  const status = $('keyStatus');
  status.textContent = 'Checking key…';
  status.className = 'dialog-status';
  try {
    const res = await fetch(API_BASE + '/models/' + OMNI_MODEL + '?key=' + encodeURIComponent(key));
    if (res.ok) {
      status.textContent = 'Key works — Omni 1.2 Flash is reachable on this key.';
      status.className = 'dialog-status is-ok';
      return true;
    }
    const text = await res.text().catch(() => '');
    status.textContent = apiErrorMessage(res.status, text);
    status.className = 'dialog-status is-error';
    return false;
  } catch (e) {
    status.textContent = 'Couldn\'t reach Google. Check your connection and try again.';
    status.className = 'dialog-status is-error';
    return false;
  }
}

/* ---------------- Director Mode (planner) ---------------- */
const DIRECTOR_BRIEF =
  'You are a cinematographer and director planning a single cinematic B-roll shot. ' +
  'Your rule: always give your fullest quality. Think about the scene, plan the shot, then build the final generation prompt.\n\n' +
  'Think: what is the one clear subject and the one clear action? What mood should the viewer feel?\n' +
  'Plan: choose the camera (lens, framing, depth of field), the camera movement, the light, the colour grade, and the sound. ' +
  'One continuous shot unless the idea clearly needs a cut. No dialogue unless the idea asks for it. No visible text, no visible watermark, no logos.\n\n' +
  'Build: write the final video generation prompt as one vivid paragraph a video model can shoot from. ' +
  'Reply with JSON only, exactly this shape:\n' +
  '{"plan": "2-3 sentences: the thinking and the plan, plain words.", "finalPrompt": "the full generation prompt paragraph."}';

async function planShot(idea, presetText) {
  const userText =
    'Shot idea: ' + idea + '\n' +
    (presetText ? 'Shot style: ' + presetText + '\n' : '') +
    'Return the JSON plan and final prompt.';
  const res = await googleFetch(
    API_BASE + '/models/' + encodeURIComponent(state.plannerModel) + ':generateContent?key=' + encodeURIComponent(state.apiKey),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: DIRECTOR_BRIEF }] },
        contents: [{ parts: [{ text: userText }] }],
        generationConfig: { temperature: 0.7, maxOutputTokens: 1500 },
      }),
    }
  );
  const data = await res.json();
  const text = (data.candidates?.[0]?.content?.parts || [])
    .map((p) => p.text || '').join('').trim();
  if (!text) throw new Error('The planner returned nothing. Try again.');
  try {
    const json = JSON.parse(text);
    if (json.finalPrompt) return { plan: json.plan || '', finalPrompt: json.finalPrompt };
  } catch (e) { /* fall through: try to find JSON inside the text */ }
  const match = text.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const json = JSON.parse(match[0]);
      if (json.finalPrompt) return { plan: json.plan || '', finalPrompt: json.finalPrompt };
    } catch (e) { /* fall through */ }
  }
  return { plan: '', finalPrompt: text };
}

function directPrompt(idea, presetText) {
  const parts = [presetText, idea,
    'Cinematic, photorealistic, highest quality, natural motion, filmic colour grade. ' +
    'No visible text, no visible watermark, no logos.'];
  return parts.filter(Boolean).join(' ');
}

/* ---------------- Video extraction (defensive) ---------------- */
function findVideoPart(node, seen) {
  if (!node || typeof node !== 'object') return null;
  if (seen.has(node)) return null;
  seen.add(node);
  if (node.type === 'video' && (node.data || node.uri)) {
    return { data: node.data || null, uri: node.uri || null, mimeType: node.mime_type || node.mimeType || 'video/mp4' };
  }
  if (Array.isArray(node)) {
    for (const item of node) { const hit = findVideoPart(item, seen); if (hit) return hit; }
    return null;
  }
  for (const key of Object.keys(node)) {
    const hit = findVideoPart(node[key], seen);
    if (hit) return hit;
  }
  return null;
}

/* URI delivery: poll the file until ACTIVE, then download the bytes. */
async function downloadUriVideo(uri) {
  const key = state.apiKey;
  const metaUrl = uri + (uri.includes('?') ? '&' : '?') + 'key=' + encodeURIComponent(key);
  let stateName = '';
  for (let i = 0; i < 24; i++) {
    const res = await googleFetch(metaUrl);
    const file = await res.json();
    stateName = file.state || '';
    if (stateName === 'ACTIVE') break;
    if (stateName === 'FAILED') throw new Error('Google failed to prepare the video file. Try again.');
    await new Promise((r) => setTimeout(r, 5000));
  }
  if (stateName !== 'ACTIVE') throw new Error('The video file is taking too long to prepare. Try again in a moment.');
  const dlRes = await googleFetch(metaUrl + '&alt=media');
  return await dlRes.blob();
}

/* ---------------- Generation ---------------- */
let elapsedTimer = null;
let elapsedSeconds = 0;
let progressTimer = null;

function setStageBusy(phase) {
  hide($('stageEmpty'));
  hide($('resultVideo'));
  hide($('stageActions'));
  hide($('stageMeta'));
  hide($('editRow'));
  hide($('stageError'));
  show($('stageProgress'));
  $('stagePhase').textContent = phase;
  $('progressFill').style.width = '4%';
  elapsedSeconds = 0;
  $('stageElapsed').textContent = '0:00';
  clearInterval(elapsedTimer);
  elapsedTimer = setInterval(() => {
    elapsedSeconds += 1;
    const m = Math.floor(elapsedSeconds / 60);
    const s = String(elapsedSeconds % 60).padStart(2, '0');
    $('stageElapsed').textContent = m + ':' + s;
  }, 1000);
  clearInterval(progressTimer);
  let pct = 4;
  progressTimer = setInterval(() => {
    pct = Math.min(92, pct + (92 - pct) * 0.04 + 0.4);
    $('progressFill').style.width = pct.toFixed(1) + '%';
    if (elapsedSeconds > 90) $('stagePhase').textContent = 'Still rendering — Omni is working on the clip…';
  }, 2000);
}
function stopStageTimers() {
  clearInterval(elapsedTimer);
  clearInterval(progressTimer);
  elapsedTimer = null;
  progressTimer = null;
}
function setStageError(message) {
  stopStageTimers();
  hide($('stageProgress'));
  const err = $('stageError');
  err.textContent = message;
  show(err);
  $('generateBtn').disabled = false;
  state.generating = false;
}

async function callInteractions(body) {
  const res = await googleFetch(
    API_BASE + '/interactions?key=' + encodeURIComponent(state.apiKey),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }
  );
  return await res.json();
}

function showVideo(blob, mimeType, interactionId, cost, prompt) {
  stopStageTimers();
  const url = URL.createObjectURL(blob);
  const video = $('resultVideo');
  video.src = url;
  hide($('stageEmpty'));
  hide($('stageProgress'));
  hide($('stageError'));
  show(video);
  $('progressFill').style.width = '100%';
  video.play().catch(() => { /* user can press play */ });

  const dl = $('downloadBtn');
  dl.href = url;
  dl.download = 'videogen-' + interactionId.slice(0, 8) + '.mp4';
  show($('stageActions'));
  $('metaInteraction').textContent = interactionId;
  $('metaCost').textContent = money(cost) + ' · ' + state.duration + 's ' + state.resolution;
  show($('stageMeta'));
  show($('editRow'));
  $('generateBtn').disabled = false;
  state.generating = false;

  videoBlobs.set(interactionId, url);
  addHistory({ interactionId, prompt, aspect: state.aspect, duration: state.duration, resolution: state.resolution, cost, createdAt: Date.now() });
}

async function generateClip() {
  if (state.generating) return;
  const idea = $('prompt').value.trim();
  if (!idea) {
    setStageError('Describe the shot first — one line is enough.');
    $('prompt').focus();
    return;
  }
  if (!state.apiKey) { openKeyDialog(); return; }

  state.generating = true;
  $('generateBtn').disabled = true;
  hide($('stageError'));

  const useDirector = $('directorMode').checked;
  const presetText = presetFragment();
  let finalPrompt = '';
  let plan = '';

  try {
    if (useDirector) {
      setStageBusy('Thinking…');
      const planned = await planShot(idea, presetText);
      plan = planned.plan;
      finalPrompt = planned.finalPrompt;
      $('stagePhase').textContent = 'Planning the shot…';
    } else {
      finalPrompt = directPrompt(idea, presetText);
    }
    state.currentPrompt = finalPrompt;

    setStageBusy(useDirector && plan ? 'Rendering — ' + plan : 'Rendering your clip…');
    $('stagePhase').textContent = 'Rendering your clip…';

    const body = {
      model: OMNI_MODEL,
      input: finalPrompt,
      response_format: {
        type: 'video',
        duration: state.duration + 's',
        aspect_ratio: state.aspect,
        resolution: state.resolution,
      },
    };
    if (state.resolution === '1080p' || state.resolution === '4K') {
      body.response_format.delivery = 'uri';
    }
    const interaction = await callInteractions(body);
    const videoPart = findVideoPart(interaction, new Set());
    if (!videoPart) {
      throw new Error('Omni finished but returned no video. Try again, or shorten the prompt.');
    }
    let blob;
    if (videoPart.data) {
      const bin = atob(videoPart.data.replace(/\s/g, ''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      blob = new Blob([bytes], { type: videoPart.mimeType });
    } else if (videoPart.uri) {
      $('stagePhase').textContent = 'Preparing the video file…';
      blob = await downloadUriVideo(videoPart.uri);
    } else {
      throw new Error('Omni finished but returned no video. Try again.');
    }
    const cost = clipCost(state.resolution, state.duration);
    state.sessionSpend += cost;
    refreshSpend();
    state.currentInteractionId = interaction.id || 'unknown';
    state.currentCost = cost;
    showVideo(blob, videoPart.mimeType, state.currentInteractionId, cost, finalPrompt);
  } catch (e) {
    setStageError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
  }
}

async function editClip(instruction) {
  if (state.generating || !state.currentInteractionId) return;
  if (!instruction.trim()) return;
  state.generating = true;
  $('editBtn').disabled = true;
  $('generateBtn').disabled = true;
  hide($('stageError'));
  setStageBusy('Editing your clip…');
  try {
    const interaction = await callInteractions({
      model: OMNI_MODEL,
      previous_interaction_id: state.currentInteractionId,
      input: instruction.trim() + ' Keep everything else the same.',
    });
    const videoPart = findVideoPart(interaction, new Set());
    if (!videoPart) throw new Error('Omni finished the edit but returned no video. Try again.');
    let blob;
    if (videoPart.data) {
      const bin = atob(videoPart.data.replace(/\s/g, ''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      blob = new Blob([bytes], { type: videoPart.mimeType });
    } else if (videoPart.uri) {
      $('stagePhase').textContent = 'Preparing the video file…';
      blob = await downloadUriVideo(videoPart.uri);
    } else {
      throw new Error('Omni finished the edit but returned no video. Try again.');
    }
    const cost = clipCost(state.resolution, state.duration);
    state.sessionSpend += cost;
    refreshSpend();
    state.currentInteractionId = interaction.id || state.currentInteractionId;
    state.currentCost = cost;
    showVideo(blob, videoPart.mimeType, state.currentInteractionId, cost, state.currentPrompt);
    $('editInput').value = '';
  } catch (e) {
    setStageError(e instanceof Error ? e.message : 'The edit failed. Try again.');
  } finally {
    $('editBtn').disabled = false;
  }
}

async function extendClip() {
  if (state.generating || !state.currentInteractionId) return;
  state.generating = true;
  $('generateBtn').disabled = true;
  hide($('stageError'));
  setStageBusy('Extending your clip…');
  try {
    const interaction = await callInteractions({
      model: OMNI_MODEL,
      previous_interaction_id: state.currentInteractionId,
      input: 'Extend this clip by 5 seconds, continuing the same shot, camera movement and action seamlessly from where it ends. Keep everything else the same.',
    });
    const videoPart = findVideoPart(interaction, new Set());
    if (!videoPart) throw new Error('Omni finished the extension but returned no video. Try again.');
    let blob;
    if (videoPart.data) {
      const bin = atob(videoPart.data.replace(/\s/g, ''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      blob = new Blob([bytes], { type: videoPart.mimeType });
    } else if (videoPart.uri) {
      $('stagePhase').textContent = 'Preparing the video file…';
      blob = await downloadUriVideo(videoPart.uri);
    } else {
      throw new Error('Omni finished the extension but returned no video. Try again.');
    }
    const cost = clipCost(state.resolution, state.duration);
    state.sessionSpend += cost;
    refreshSpend();
    state.currentInteractionId = interaction.id || state.currentInteractionId;
    state.currentCost = cost;
    showVideo(blob, videoPart.mimeType, state.currentInteractionId, cost, state.currentPrompt);
  } catch (e) {
    setStageError(e instanceof Error ? e.message : 'The extension failed. Try again.');
  }
}

/* ---------------- History ---------------- */
function saveHistory() {
  localStorage.setItem(LS_HISTORY, JSON.stringify(state.history.slice(0, 12)));
}
function addHistory(entry) {
  state.history.unshift(entry);
  state.history = state.history.slice(0, 12);
  saveHistory();
  renderHistory();
}
function renderHistory() {
  const list = $('historyList');
  list.innerHTML = '';
  $('historyEmpty').hidden = state.history.length > 0;
  for (const item of state.history) {
    const li = document.createElement('li');
    const url = videoBlobs.get(item.interactionId);
    li.innerHTML =
      '<span class="history-thumb">' + (url ? '<video src="' + url + '" muted preload="metadata"></video>' : '▶') + '</span>' +
      '<span class="history-info"><p></p><span>' + item.duration + 's · ' + item.resolution + ' · ' + item.aspect + ' · ' + money(item.cost) + '</span></span>';
    li.querySelector('p').textContent = item.prompt.length > 90 ? item.prompt.slice(0, 90) + '…' : item.prompt;
    li.title = item.prompt + '\nInteraction: ' + item.interactionId;
    li.addEventListener('click', () => {
      const blobUrl = videoBlobs.get(item.interactionId);
      if (blobUrl) {
        const video = $('resultVideo');
        video.src = blobUrl;
        hide($('stageEmpty'));
        hide($('stageProgress'));
        hide($('stageError'));
        show(video);
        state.currentInteractionId = item.interactionId;
        state.currentPrompt = item.prompt;
        $('metaInteraction').textContent = item.interactionId;
        $('metaCost').textContent = money(item.cost) + ' · ' + item.duration + 's ' + item.resolution;
        show($('stageMeta'));
        show($('stageActions'));
        show($('editRow'));
        $('downloadBtn').href = blobUrl;
        $('downloadBtn').download = 'videogen-' + item.interactionId.slice(0, 8) + '.mp4';
        document.getElementById('studio').scrollIntoView({ behavior: 'smooth' });
      } else {
        state.currentInteractionId = item.interactionId;
        state.currentPrompt = item.prompt;
        $('prompt').value = '';
        setStageError('That clip\'s video wasn\'t kept after reload — videos stay in this session only. Download clips you want to keep. Its interaction ID is still saved: ' + item.interactionId);
      }
    });
    list.appendChild(li);
  }
}

/* ---------------- Wiring ---------------- */
function init() {
  refreshKeyPill();
  refreshCostLine();
  refreshSpend();
  renderPresets();
  renderHistory();

  $('vfAspect').textContent = state.aspect + ' · ' + state.resolution;

  /* Aspect */
  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.seg-btn').forEach((b) => {
        b.classList.remove('is-active');
        b.setAttribute('aria-pressed', 'false');
      });
      btn.classList.add('is-active');
      btn.setAttribute('aria-pressed', 'true');
      state.aspect = btn.dataset.aspect;
      $('stageFrame').classList.toggle('is-vertical', state.aspect === '9:16');
      $('vfAspect').textContent = state.aspect + ' · ' + state.resolution;
    });
  });

  /* Duration */
  $('duration').addEventListener('input', (e) => {
    state.duration = Number(e.target.value);
    $('durationOut').textContent = state.duration + 's';
    refreshCostLine();
  });

  /* Resolution */
  $('resolution').addEventListener('change', (e) => {
    state.resolution = e.target.value;
    $('vfAspect').textContent = state.aspect + ' · ' + state.resolution;
    refreshCostLine();
  });

  /* Director toggle */
  $('directorMode').addEventListener('change', refreshCostLine);
  $('directorWhy').addEventListener('click', () => {
    const note = $('directorNote');
    note.hidden = !note.hidden;
  });

  /* Generate */
  $('composer').addEventListener('submit', (e) => {
    e.preventDefault();
    generateClip();
  });

  /* Edit + extend */
  $('editRow').addEventListener('submit', (e) => {
    e.preventDefault();
    editClip($('editInput').value);
  });
  $('extendBtn').addEventListener('click', extendClip);

  /* Copy prompt */
  $('copyPromptBtn').addEventListener('click', async () => {
    if (!state.currentPrompt) return;
    try {
      await navigator.clipboard.writeText(state.currentPrompt);
      $('copyPromptBtn').textContent = 'Copied';
      setTimeout(() => { $('copyPromptBtn').textContent = 'Copy prompt'; }, 1500);
    } catch (e) {
      $('copyPromptBtn').textContent = 'Copy failed';
      setTimeout(() => { $('copyPromptBtn').textContent = 'Copy prompt'; }, 1500);
    }
  });

  /* History clear */
  $('clearHistory').addEventListener('click', () => {
    state.history = [];
    saveHistory();
    renderHistory();
  });

  /* Key dialog */
  $('keyPill').addEventListener('click', openKeyDialog);
  $('keyDialogClose').addEventListener('click', closeKeyDialog);
  $('keyDialogBackdrop').addEventListener('click', (e) => {
    if (e.target === $('keyDialogBackdrop')) closeKeyDialog();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('keyDialogBackdrop').hidden) closeKeyDialog();
  });
  $('keyTestBtn').addEventListener('click', async () => {
    const key = $('apiKeyInput').value.trim();
    if (!key) { $('keyStatus').textContent = 'Paste your key first.'; return; }
    await testKey(key);
  });
  $('keyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const key = $('apiKeyInput').value.trim();
    if (!key) return;
    const ok = await testKey(key);
    if (ok) {
      state.apiKey = key;
      localStorage.setItem(LS_KEY, key);
      refreshKeyPill();
      setTimeout(closeKeyDialog, 600);
    }
  });
  $('keyClearBtn').addEventListener('click', () => {
    state.apiKey = '';
    localStorage.removeItem(LS_KEY);
    $('apiKeyInput').value = '';
    refreshKeyPill();
    $('keyStatus').textContent = 'Key removed from this browser.';
    $('keyStatus').className = 'dialog-status';
  });

  /* Video timecode in the viewfinder */
  $('resultVideo').addEventListener('timeupdate', (e) => {
    const t = e.target.currentTime || 0;
    const h = String(Math.floor(t / 3600)).padStart(2, '0');
    const m = String(Math.floor((t % 3600) / 60)).padStart(2, '0');
    const s = String(Math.floor(t % 60)).padStart(2, '0');
    const f = String(Math.floor((t % 1) * 24)).padStart(2, '0');
    $('vfTime').textContent = h + ':' + m + ':' + s + ':' + f;
  });

  /* Warn before leaving mid-generation */
  window.addEventListener('beforeunload', (e) => {
    if (state.generating) e.preventDefault();
  });
}

init();
