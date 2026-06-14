
const http = require("http");

// ====== CONFIG - apni values yahan daalo ======
const MASHWARA_URL = "https://api.digitaltribe.cloud/mashwara-tts-service/briefing-tts";
const MASHWARA_TOKEN = "replace_with_your_actual_token";
const MASHWARA_SESSION_ID = "replace_with_your_actual_session_id";

const PORT = 8787;

const server = http.createServer(async (req, res) => {
  // CORS headers - taake browser se call ho sake
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === "POST" && req.url === "/tts") {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", async () => {
      try {
        const { text } = JSON.parse(body);

        const mashwaraRes = await fetch(MASHWARA_URL, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${MASHWARA_TOKEN}`,
            "X-PDA-SESSION-ID": MASHWARA_SESSION_ID,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ text })
        });

        if (!mashwaraRes.ok) {
          res.writeHead(mashwaraRes.status, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Mashwara error: " + mashwaraRes.status }));
          return;
        }

        const arrayBuffer = await mashwaraRes.arrayBuffer();
        res.writeHead(200, { "Content-Type": "audio/mpeg" });
        res.end(Buffer.from(arrayBuffer));

      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  res.writeHead(404);
  res.end("Not found");
});

server.listen(PORT, () => {
  console.log(`Mashwara proxy server chal raha hai: http://localhost:${PORT}`);
  console.log(`Test: POST http://localhost:${PORT}/tts  body: {"text": "..."}`);
});