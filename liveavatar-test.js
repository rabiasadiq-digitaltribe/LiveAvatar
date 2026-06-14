// ====== CONFIG - apni values yahan daalo ======
const LIVEAVATAR_API_KEY = "218d2cde-67e1-11f1-8d28-066a7fa2e369";
const AVATAR_ID = "65f9e3c9-d48b-4118-b73a-4ae2e3cbb8f0";       // preset avatar ka ID
const CONTEXT_ID = "4db890ce-73ac-4bbb-9e4a-719c18adf23c";     // LiveAvatar Contexts se milega
const VOICE_ID = "YOUR_VOICE_ID";         // optional, default avatar voice use hogi agar empty

const MASHWARA_URL = "https://api.digitaltribe.cloud/mashwara-tts-service/briefing-tts";
const MASHWARA_TOKEN = "eyJhbGciOiJIUzUxMiJ9.eyJzdWIiOiI1ZTliNmQwOC00MGViLTQ1ZWMtOTM3Yi0wOTc2N2JhMTY0MzYiLCJlbWFpbCI6InN5ZWQueWFzaXJAcGRhLmdvdi5wayIsInJvbGVzIjpbImFkbWluIiwidXNlciJdLCJuYW1lIjoiU3llZCBZYXNpciIsImlhdCI6MTc3OTQ5MzUzNCwiZXhwIjoxNzc5NTc5OTM0fQ.VC3aoA26PU_tkMeJTsJaAQwExFzhHjX700RuS-zD54T6vqh0MfNPzHdhyBkpJe6K45YTBlrqpgRkbCBR5qni1w";
const MASHWARA_SESSION_ID = "b2b57daa-b880-4567-b716-88046e829e7c";
const { spawn } = require("child_process");
const WebSocket = require("ws");

// ====== STEP 1: LiveAvatar Session Token banayo (LITE mode) ======
async function createSessionToken() {
  const response = await fetch("https://api.liveavatar.com/v1/sessions/token", {
    method: "POST",
    headers: {
      "X-API-KEY": LIVEAVATAR_API_KEY,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      mode: "LITE",
      avatar_id: AVATAR_ID,
      is_sandbox: true,        // testing - credits consume nahi honge
      max_session_duration: 60 // sandbox max 60 sec
    })
  });

  const data = await response.json();
  console.log("STEP 1 - token response:", JSON.stringify(data, null, 2));

  if (!data.data) {
    throw new Error("Session token nahi bana: " + JSON.stringify(data));
  }
  return data.data; // { session_id, session_token }
}

// ====== STEP 2: Session START karo - asal ws_url yahan se milta hai ======
async function startSession(sessionToken) {
  const response = await fetch("https://api.liveavatar.com/v1/sessions/start", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${sessionToken}`,
      "Content-Type": "application/json"
    }
  });

  const data = await response.json();
  console.log("STEP 2 - start response:", JSON.stringify(data, null, 2));

  if (!data.data) {
    throw new Error("Session start nahi hua: " + JSON.stringify(data));
  }
  return data.data; // { session_id, ws_url, livekit_url, livekit_client_token, max_session_duration }
}

// ====== STEP 3: Mashwara TTS se audio (mp3) generate karo ======
async function getMashwaraAudio(text) {
  const response = await fetch(MASHWARA_URL, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${MASHWARA_TOKEN}`,
      "X-PDA-SESSION-ID": MASHWARA_SESSION_ID,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ text })
  });

  if (!response.ok) {
    throw new Error("Mashwara TTS failed: " + response.status);
  }

  const arrayBuffer = await response.arrayBuffer();
  return Buffer.from(arrayBuffer); // mp3 raw bytes
}

// ====== STEP 4: MP3 ko PCM 16-bit 24kHz mono mein convert karo (ffmpeg) ======
function mp3ToPCM(mp3Buffer) {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn("ffmpeg", [
      "-i", "pipe:0",
      "-f", "s16le",
      "-ar", "24000",
      "-ac", "1",
      "pipe:1"
    ]);

    const chunks = [];
    ffmpeg.stdout.on("data", (chunk) => chunks.push(chunk));
    ffmpeg.stderr.on("data", () => {});
    ffmpeg.on("close", (code) => {
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error("ffmpeg failed with code " + code));
    });
    ffmpeg.on("error", reject);

    ffmpeg.stdin.write(mp3Buffer);
    ffmpeg.stdin.end();
  });
}

// ====== STEP 5: WebSocket se connect karo aur audio bhejo (SDK ke chunking rules) ======
function generateEventId() {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// SDK jaisa hi chunking: pehla chunk 400ms (19200 bytes), baaki 1s (48000 bytes)
function splitPcmBufferToChunks(pcmBuffer) {
  const firstChunkBytes = 24000 * 0.4 * 2; // 19200
  const subsequentChunkBytes = 24000 * 1.0 * 2; // 48000
  const result = [];
  if (pcmBuffer.length === 0) return result;

  result.push(pcmBuffer.slice(0, firstChunkBytes));
  for (let i = firstChunkBytes; i < pcmBuffer.length; i += subsequentChunkBytes) {
    result.push(pcmBuffer.slice(i, i + subsequentChunkBytes));
  }
  return result;
}

function sendAudioToLiveAvatar(wsUrl, pcmBuffer) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);

    ws.on("open", () => {
      console.log("WebSocket connected, 'connected' state ka wait kar rahe hain...");
    });

    ws.on("message", (msg) => {
      const parsed = JSON.parse(msg.toString());
      console.log("LiveAvatar event:", parsed);

      // session_token jaisa hi: state_updated 'connected' aane par audio bhejo
      if (parsed.type === "session.state_updated" && parsed.state === "connected") {
        console.log("Session connected — audio bhej rahe hain...");

        const event_id = generateEventId();
        const chunks = splitPcmBufferToChunks(pcmBuffer);

        for (const chunk of chunks) {
          ws.send(JSON.stringify({
            type: "agent.speak",
            event_id: event_id,
            audio: chunk.toString("base64")
          }));
        }

        ws.send(JSON.stringify({
          type: "agent.speak_end",
          event_id: event_id
        }));
      }

      if (parsed.type === "agent.speak_started") {
        console.log("Avatar bolna shuru ho gaya");
      }
      if (parsed.type === "agent.speak_ended") {
        console.log("Avatar bol chuka, session band kar rahe hain...");
        ws.close();
        resolve();
      }
    });

    ws.on("error", (err) => reject(err));
    ws.on("close", () => console.log("WebSocket closed"));
  });
}

// ====== MAIN ======
async function main() {
  try {
    // 1. Session token banayo
    const { session_token } = await createSessionToken();

    // 2. Session start karo - asal ws_url milega
    const sessionInfo = await startSession(session_token);
    const wsUrl = sessionInfo.ws_url;

    if (!wsUrl) {
      throw new Error("ws_url nahi mila - response check karo (LITE mode confirm karo)");
    }
    console.log("WS URL:", wsUrl);

    // 3. Mashwara se audio generate karo
    const text = "Hello, this is a test of Mashwara TTS connected to LiveAvatar.";
    const mp3Buffer = await getMashwaraAudio(text);
    console.log("Mashwara audio mil gaya, size:", mp3Buffer.length);

    // 4. PCM mein convert karo
    const pcmBuffer = await mp3ToPCM(mp3Buffer);
    console.log("PCM convert ho gaya, size:", pcmBuffer.length);

    // 5. LiveAvatar ko bhejo
    await sendAudioToLiveAvatar(wsUrl, pcmBuffer);

    console.log("Done!");
  } catch (err) {
    console.error("Error:", err.message);
  }
}

main();