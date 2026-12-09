"""Audio -> transcript (Gemini) -> summary and to-dos (Claude)."""
import io
import json
import subprocess
import tempfile

from pydantic import BaseModel

from . import config


# ---------- audio ----------

def to_ogg(audio: bytes) -> tuple[bytes, float]:
    """Convert any audio (webm, m4a, mp3, amr...) to small mono Opus. Returns (ogg, seconds).
    Works in a temp dir; docker-compose mounts /tmp as RAM so plain audio never hits disk."""
    with tempfile.TemporaryDirectory() as d:
        src, dst = f"{d}/in", f"{d}/out.ogg"
        with open(src, "wb") as f:
            f.write(audio)
        subprocess.run(["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", src, "-vn",
                        "-ac", "1", "-ar", "16000", "-c:a", "libopus", "-b:a", "24k", dst],
                       check=True, capture_output=True, timeout=1800)
        dur = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                              "-of", "csv=p=0", dst], capture_output=True, text=True).stdout.strip()
        with open(dst, "rb") as f:
            return f.read(), float(dur or 0)


# ---------- transcription (Gemini) ----------

class Segment(BaseModel):
    start: str      # "mm:ss" or "h:mm:ss"
    speaker: str
    text: str


class Transcript(BaseModel):
    language: str   # e.g. "Tamil", "English", "Tamil + English"
    segments: list[Segment]


def transcribe(ogg: bytes, people: str) -> Transcript:
    if config.FAKE_AI:
        return Transcript(language="English", segments=[
            Segment(start="00:00", speaker=config.OWNER_NAME, text="Buy milk and tomatoes on the way home."),
            Segment(start="00:04", speaker="Amma", text="சரி, நாளைக்கு கோவிலுக்கு போகலாம்."),
        ])
    from google import genai
    from google.genai import types

    client = genai.Client(api_key=config.GEMINI_API_KEY)
    f = client.files.upload(file=io.BytesIO(ogg), config={"mime_type": "audio/ogg"})
    try:
        prompt = (
            "Transcribe this conversation word for word. It may be in Tamil, English, or a mix.\n"
            "- Write Tamil words in Tamil script and English words in English letters, exactly as spoken. "
            "Never translate, never write Tamil in English letters.\n"
            f"- The recorder's owner is {config.OWNER_NAME}. Others present (they agreed to be recorded): "
            f"{people or 'unknown'}. Use these names as speaker labels when you can tell who is speaking, "
            "otherwise 'Speaker 1', 'Speaker 2'.\n"
            "- Start a new segment at every speaker change; give its start time as mm:ss.\n"
            "- Mark unclear words as [unclear]. Skip silence and noise."
        )
        resp = client.models.generate_content(
            model=config.GEMINI_MODEL,
            contents=[f, prompt],
            config=types.GenerateContentConfig(
                response_mime_type="application/json", response_schema=Transcript, temperature=0),
        )
        if resp.parsed is not None:
            return resp.parsed
        return Transcript.model_validate_json(resp.text)
    finally:
        try:
            client.files.delete(name=f.name)
        except Exception:
            pass


# ---------- summary and extraction (Claude) ----------

class Item(BaseModel):
    text: str
    who: str        # who should do it / who promised it; "" if unknown


class Extract(BaseModel):
    title: str              # 3-8 words
    summary: str            # 2-5 sentences, English
    people: list[str]       # names of people in the talk
    todos: list[Item]
    shopping: list[Item]
    promises: list[Item]
    decisions: list[Item]


def summarize(transcript_text: str, recorded_at: str) -> Extract:
    if config.FAKE_AI:
        return Extract(title="Evening errands", summary="Talked about groceries and a temple visit.",
                       people=["Amma"], todos=[Item(text="Go to the temple tomorrow", who="")],
                       shopping=[Item(text="Milk", who=config.OWNER_NAME), Item(text="Tomatoes", who=config.OWNER_NAME)],
                       promises=[], decisions=[Item(text="Temple visit tomorrow", who="")])
    import anthropic

    client = anthropic.Anthropic(api_key=config.ANTHROPIC_API_KEY)
    msg = client.beta.messages.parse(
        model=config.CLAUDE_MODEL,
        max_tokens=16000,
        # If the model declines, the API retries on a fallback model in the same call.
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
        output_format=Extract,
        system=(
            f"You read transcripts of {config.OWNER_NAME}'s everyday conversations (Tamil, English or mixed) "
            "and pull out what matters later. Write the title and summary in English. "
            "Keep each item short and in plain words; keep item text in the language it was said if it is a name "
            "or a thing to buy. Only list things actually said; leave a list empty if there is nothing."
        ),
        messages=[{"role": "user", "content":
                   f"Recorded at {recorded_at}.\n\nTranscript:\n{transcript_text}\n\n"
                   "Give: title, summary, people present, to-dos, shopping items, promises "
                   "(who promised what), and decisions."}],
    )
    if msg.stop_reason == "refusal" or msg.parsed_output is None:
        raise RuntimeError(f"Claude did not return a summary (stop reason: {msg.stop_reason})")
    return msg.parsed_output


def transcript_to_text(t: Transcript) -> str:
    return "\n".join(f"[{s.start}] {s.speaker}: {s.text}" for s in t.segments)


def dumps(t: Transcript) -> str:
    return json.dumps([s.model_dump() for s in t.segments], ensure_ascii=False)
