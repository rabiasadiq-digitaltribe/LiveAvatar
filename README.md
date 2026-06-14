# LiveAvatar Voice Agent — Setup Guide

## Architecture / Flow

```
[Browser Mic]
     |  PCM16 16kHz audio (WebSocket)
     v
[agent_server.py]  --(Deepgram STT)--> text
     |
     |  conversation history
     v
[LiteLLM / Qwen]  --> reply text
     |
     v (sent back to browser over WebSocket)
[Browser]
     |
     |  reply text -> POST /tts
     v
[mashwara-proxy-fixed.js]  --(Mashwara TTS API)--> mp3
     |
     |  mp3 -> PCM16 24kHz base64
     v
[LiveAvatar session.repeatAudio()]
     |
     v
[Avatar video speaks the reply]
```

Three processes run side by side:

1. `mashwara-proxy-fixed.js` (Node.js) — port **8787** — bypasses CORS for Mashwara TTS
2. `agent_server.py` (Python) — port **8765** — STT (Deepgram) + LLM (LiteLLM/Qwen)
3. `test.html` — opened in browser — connects to both, talks to LiveAvatar

---

## 1. Setup `mashwara-proxy-fixed.js`

Open the file and fill in your real values:

```js
const MASHWARA_TOKEN = "YOUR_BEARER_TOKEN";
const MASHWARA_SESSION_ID = "YOUR_X_PDA_SESSION_ID";
```

Run:
```cmd
node mashwara-proxy-fixed.js
```
Should print: `Mashwara proxy server chal raha hai: http://localhost:8787`

---

## 2. Setup `agent_server.py`

### Install dependencies
```cmd
pip install -r requirements_agent.txt
```

### Create `.env` file (copy from `.env.example`)
```env
DEEPGRAM_API_KEY=your_deepgram_api_key
LITELLM_API_KEY=your_litellm_api_key
LITELLM_BASE_URL=https://litellm.digitaltribe.cloud
LITELLM_MODEL=qwen-3-32b
AGENT_SERVER_PORT=8765
```

### Run
```cmd
python agent_server.py
```
Should print: `Agent server (STT + LLM) running on ws://localhost:8765`

---

## 3. Open `test.html`

Open with a local web server (e.g. VS Code "Live Server" extension), NOT by double-clicking
(double-click = `file://` URL, microphone may be blocked by the browser).

### Steps in the page:
1. Click **"1. Session Start Karo"** — avatar video connects (LiveAvatar LITE mode, sandbox)
2. Click **"2. Mic Start (Bolna shuru karo)"** — allow microphone permission
3. Speak — your words appear as "You: ..."
4. The LLM reply appears as "Avatar: ..." and the avatar speaks it aloud

Click the mic button again to stop listening. "Session Band Karo" ends the LiveAvatar session.

---

## Notes / Limits

- `is_sandbox: true` and `max_session_duration: 60` — sandbox sessions are capped at 60 seconds.
  For longer sessions, set `is_sandbox: false` (consumes credits) and increase the duration
  according to your plan.
- Deepgram model is `nova-2`, English (`en`). Change `language` in `agent_server.py` if needed
  (e.g. `"ur"` for Urdu, if supported by your Deepgram plan).
- Conversation history resets when the page reloads. Send `{"type": "reset"}` over the agent
  WebSocket to clear it manually.