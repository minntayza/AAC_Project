"""AI module: Anthropic Claude vision/translation + ElevenLabs TTS."""
import os
import base64
import hashlib
import json
import mimetypes
import logging
import tempfile
import threading
from collections import OrderedDict
from pathlib import Path
import requests

ANTHROPIC_API_KEY = os.environ.get("ANTHROPIC_API_KEY")
ANTHROPIC_BASE_URL = (os.environ.get("ANTHROPIC_BASE_URL") or "https://api.anthropic.com").rstrip("/")
ELEVENLABS_API_KEY = os.environ.get("ELEVENLABS_API_KEY")

logger = logging.getLogger(__name__)


def _call_anthropic(body: dict) -> dict:
    resp = requests.post(
        f"{ANTHROPIC_BASE_URL}/v1/messages",
        headers={
            "x-api-key": ANTHROPIC_API_KEY,
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
        },
        json=body,
        timeout=120,
    )
    if resp.status_code != 200:
        raise RuntimeError(f"Anthropic API error {resp.status_code}: {resp.text[:300]}")
    return resp.json()


def _extract_text(response: dict) -> str:
    blocks = response.get("content", [])
    for b in blocks:
        if b.get("type") == "text":
            return b["text"]
    return blocks[-1].get("text", "") if blocks else ""


def process_image_for_aac(image_bytes: bytes) -> dict:
    """Send image to Claude → caption + Burmese translation (mimo-v2.5-pro)."""
    mime = mimetypes.guess_type("image")[0] or "image/jpeg"
    b64 = base64.b64encode(image_bytes).decode("utf-8")
    response = _call_anthropic({
        "model": "mimo-v2.5-pro",
        "max_tokens": 10000,
        "messages": [{
            "role": "user",
            "content": [
                {"type": "image", "source": {"type": "base64", "media_type": mime, "data": b64}},
                {
                    "type": "text",
                    "text": (
                        "Describe this image in one simple sentence suitable for an autistic child. "
                        "Then translate that sentence to Burmese. "
                        'Return JSON with "english_text" and "burmese_text" fields. '
                        "Keep sentences 2-6 words."
                    )
                }
            ]
        }]
    })
    text = _extract_text(response)
    start = text.find("{")
    end = text.rfind("}") + 1
    return json.loads(text[start:end])


def suggest_sentences(time_of_day: str, recent_icons: list[str], mood: str = "") -> list[str]:
    """Get 3-4 context-aware sentence suggestions (mimo-v2.5-pro)."""
    prompt = (
        f"Time: {time_of_day}. Recent icon taps: {recent_icons}. Mood: {mood or 'neutral'}.\n"
        "Suggest 3 short sentences (in Burmese) a non-verbal autistic child might want to say. "
        "Keep each 2-5 words. Return as JSON array of strings."
    )
    response = _call_anthropic({
        "model": "mimo-v2.5-pro",
        "max_tokens": 10000,
        "messages": [{"role": "user", "content": prompt}]
    })
    text = _extract_text(response)
    start = text.find("[")
    end = text.rfind("]") + 1
    return json.loads(text[start:end])


def summarize_conversation(conversation_text: str) -> str:
    """Summarize Burmese AAC conversation data into concise Burmese (mimo-v2.5-pro)."""
    prompt = (
        f"Below are Burmese AAC sentences from a child. Summarize in 2-3 Burmese sentences "
        f"what the child wants about food/drinks and actions. Output only the summary.\n\n"
        f"Sentences: {conversation_text}\n\nSummary:"
    )
    response = _call_anthropic({
        "model": "mimo-v2.5-pro",
        "max_tokens": 10000,
        "messages": [{"role": "user", "content": prompt}]
    })
    return _extract_text(response).strip().strip('"').strip("'")


_TTS_CACHE_MAX_MEM = 256
_TTS_CACHE_MAX_DISK = 500
_TTS_CACHE_DIR = Path(tempfile.gettempdir()) / "aac_tts_cache"
_tts_mem_cache: OrderedDict[str, bytes] = OrderedDict()
_tts_cache_lock = threading.Lock()
_tts_inflight: dict[str, threading.Event] = {}


def _tts_cache_key(text: str, voice: str) -> str:
    normalized = " ".join(text.strip().split())
    return hashlib.sha256(f"{voice}:{normalized}".encode("utf-8")).hexdigest()


def _read_tts_cache(key: str) -> bytes | None:
    with _tts_cache_lock:
        cached = _tts_mem_cache.get(key)
        if cached is not None:
            _tts_mem_cache.move_to_end(key)
            return cached

    disk_path = _TTS_CACHE_DIR / f"{key}.mp3"
    try:
        if disk_path.is_file():
            data = disk_path.read_bytes()
            if data:
                with _tts_cache_lock:
                    _tts_mem_cache[key] = data
                    _tts_mem_cache.move_to_end(key)
                    while len(_tts_mem_cache) > _TTS_CACHE_MAX_MEM:
                        _tts_mem_cache.popitem(last=False)
                return data
    except OSError:
        pass
    return None


def _write_tts_cache(key: str, audio_bytes: bytes) -> None:
    with _tts_cache_lock:
        _tts_mem_cache[key] = audio_bytes
        _tts_mem_cache.move_to_end(key)
        while len(_tts_mem_cache) > _TTS_CACHE_MAX_MEM:
            _tts_mem_cache.popitem(last=False)

    try:
        _TTS_CACHE_DIR.mkdir(parents=True, exist_ok=True)
        tmp_path = _TTS_CACHE_DIR / f"{key}.{os.getpid()}.{threading.get_ident()}.tmp"
        final_path = _TTS_CACHE_DIR / f"{key}.mp3"
        tmp_path.write_bytes(audio_bytes)
        os.replace(tmp_path, final_path)

        # Keep disk cache bounded
        files = list(_TTS_CACHE_DIR.glob("*.mp3"))
        if len(files) > _TTS_CACHE_MAX_DISK:
            files.sort(key=lambda p: p.stat().st_mtime)
            for old in files[: len(files) - _TTS_CACHE_MAX_DISK]:
                try:
                    old.unlink()
                except OSError:
                    pass
    except OSError as err:
        logger.debug("TTS disk cache write skipped: %s", err)


def text_to_speech(text: str, voice: str = "my-MM-NilarNeural") -> bytes | None:
    """Generate natural Burmese speech via Microsoft Azure Neural TTS (edge-tts) with gTTS fallback.
    Uses in-memory LRU + shared disk cache + in-flight deduplication for fast repeat playback.
    """
    import asyncio
    import io

    clean_text = " ".join(text.strip().split())
    if not clean_text:
        return None

    key = _tts_cache_key(clean_text, voice)

    # 1. Fast path: memory or shared disk cache hit
    cached = _read_tts_cache(key)
    if cached is not None:
        return cached

    # 2. Deduplicate concurrent synthesis for the exact same text
    is_owner = False
    with _tts_cache_lock:
        event = _tts_inflight.get(key)
        if event is None:
            event = threading.Event()
            _tts_inflight[key] = event
            is_owner = True

    if not is_owner:
        event.wait(timeout=15)
        cached = _read_tts_cache(key)
        if cached is not None:
            return cached

    audio_bytes: bytes | None = None
    try:
        try:
            import edge_tts

            async def _edge_gen():
                buf = io.BytesIO()
                communicate = edge_tts.Communicate(clean_text, voice)
                async for chunk in communicate.stream():
                    if chunk["type"] == "audio":
                        buf.write(chunk["data"])
                buf.seek(0)
                return buf.read()

            audio_bytes = asyncio.run(asyncio.wait_for(_edge_gen(), timeout=12))
            if not audio_bytes:
                audio_bytes = None
        except Exception as err:
            logger.warning("Edge Neural TTS failed (%s), falling back to gTTS", err)

        if audio_bytes is None:
            try:
                from gtts import gTTS
                tts = gTTS(text=clean_text, lang="my", slow=False)
                buf = io.BytesIO()
                tts.write_to_fp(buf)
                buf.seek(0)
                audio_bytes = buf.read() or None
            except Exception as err:
                logger.error("gTTS fallback failed: %s", err)
                audio_bytes = None

        if audio_bytes:
            _write_tts_cache(key, audio_bytes)
        return audio_bytes
    finally:
        if is_owner:
            with _tts_cache_lock:
                done_event = _tts_inflight.pop(key, None)
            if done_event is not None:
                done_event.set()
