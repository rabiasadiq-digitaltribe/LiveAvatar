

import asyncio
import json
import os
import httpx
import websockets

from dotenv import load_dotenv
from deepgram import (
    DeepgramClient,
    LiveTranscriptionEvents,
    LiveOptions,
)

load_dotenv()

DEEPGRAM_API_KEY = os.getenv("DEEPGRAM_API_KEY")
LITELLM_API_KEY  = os.getenv("LITELLM_API_KEY")
LITELLM_BASE_URL = os.getenv("LITELLM_BASE_URL", "https://litellm.digitaltribe.cloud")
LITELLM_MODEL    = os.getenv("LITELLM_MODEL", "qwen-3-32b")
SERVER_PORT      = int(os.getenv("AGENT_SERVER_PORT", "8765"))

SYSTEM_PROMPT = (
    "You are a helpful AI assistant with a soft, warm, and calm demeanor. "
    "Keep your responses very short and conversational (1-3 sentences)."
)

deepgram_client = DeepgramClient(api_key=DEEPGRAM_API_KEY)

print("LITELLM_BASE_URL:", LITELLM_BASE_URL)
print("LITELLM_MODEL   :", LITELLM_MODEL)
print("DEEPGRAM_API_KEY:", "present" if DEEPGRAM_API_KEY else "MISSING")


async def get_llm_reply(conversation_history: list) -> str:
    async with httpx.AsyncClient(timeout=30.0) as client:
        response = await client.post(
            f"{LITELLM_BASE_URL}/chat/completions",
            headers={
                "Authorization": f"Bearer {LITELLM_API_KEY}",
                "Content-Type": "application/json",
            },
            json={
                "model": LITELLM_MODEL,
                "messages": conversation_history,
            },
        )
        response.raise_for_status()
        import re
        content = response.json()["choices"][0]["message"]["content"]
        content = re.sub(r"<think>.*?</think>", "", content, flags=re.DOTALL).strip()
        return content

active_connections = set()


async def handle_client(websocket):
    # Block multiple connections on free tier
    if len(active_connections) >= 1:
        await websocket.send(json.dumps({"type": "error", "text": "Server busy, try again."}))
        await websocket.close()
        return

    active_connections.add(websocket)
    print("Client connected.")

    conversation_history = [{"role": "system", "content": SYSTEM_PROMPT}]
    transcript_queue = asyncio.Queue()

    # --- Deepgram v3 connection ---
    dg_connection = deepgram_client.listen.asyncwebsocket.v("1")

    async def on_transcript(self, result, **kwargs):
        try:
            sentence = result.channel.alternatives[0].transcript
            if result.is_final and sentence.strip():
                print(f"[STT] {sentence}")
                await transcript_queue.put(sentence)
        except Exception as e:
            print(f"[on_transcript error] {e}")

    async def on_error(self, error, **kwargs):
        print(f"[Deepgram ERROR] {error}")

    async def on_close(self, close, **kwargs):
        print("[Deepgram] Connection closed.")

    dg_connection.on(LiveTranscriptionEvents.Transcript, on_transcript)
    dg_connection.on(LiveTranscriptionEvents.Error,      on_error)
    dg_connection.on(LiveTranscriptionEvents.Close,      on_close)

    options = LiveOptions(
        model="nova-2",
        encoding="linear16",
        sample_rate=16000,
        language="en",
        interim_results=False,
        endpointing=600,
    )

    connected = await dg_connection.start(options)
    if not connected:
        print("Deepgram connection failed.")
        active_connections.discard(websocket)
        await websocket.close()
        return

    print("Deepgram nova-2 connected.")

    async def receive_audio():
        try:
            async for message in websocket:
                if isinstance(message, bytes):
                    await dg_connection.send(message)
                elif isinstance(message, str):
                    try:
                        data = json.loads(message)
                        if data.get("type") == "reset":
                            conversation_history.clear()
                            conversation_history.append(
                                {"role": "system", "content": SYSTEM_PROMPT}
                            )
                            print("History reset.")
                    except json.JSONDecodeError:
                        pass
        except websockets.exceptions.ConnectionClosed:
            pass
        finally:
            try:
                await dg_connection.finish()
            except Exception:
                pass

    async def process_transcripts():
        while True:
            try:
                transcript = await asyncio.wait_for(
                    transcript_queue.get(), timeout=1.0
                )
            except asyncio.TimeoutError:
                try:
                    await websocket.ping()
                except Exception:
                    break
                continue
            except asyncio.CancelledError:
                break

            await websocket.send(json.dumps({
                "type": "transcript",
                "text": transcript,
            }))

            conversation_history.append({"role": "user", "content": transcript})

            try:
                reply = await get_llm_reply(conversation_history)
            except Exception as e:
                print("LLM error:", e)
                reply = "Sorry, kuch masla aa gaya."

            conversation_history.append({"role": "assistant", "content": reply})
            print(f"[LLM] {reply}")

            await websocket.send(json.dumps({
                "type": "reply",
                "text": reply,
            }))

    try:
        await asyncio.gather(receive_audio(), process_transcripts())
    except websockets.exceptions.ConnectionClosed:
        print("Client disconnected.")
    except Exception as e:
        print(f"Handler error: {e}")
    finally:
        active_connections.discard(websocket)
        try:
            await dg_connection.finish()
        except Exception:
            pass
        print("Client cleaned up.")


async def main():
    print(f"Agent server running on ws://localhost:{SERVER_PORT}")
    async with websockets.serve(handle_client, "localhost", SERVER_PORT):
        await asyncio.Future()


if __name__ == "__main__":
    asyncio.run(main())