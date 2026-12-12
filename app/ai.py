"""Audio -> transcript -> summary and to-dos.

Transcription: Gemini.
Summary:       Claude or Gemini, or off.
"""
import io
import json
import subprocess
import tempfile

from pydantic import BaseModel

from . import config


class EngineError(RuntimeError):
    """A clear, user-facing reason an engine cannot run."""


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


# ---------- shapes ----------

class Segment(BaseModel):
    start: str      # "mm:ss" or "h:mm:ss"
    speaker: str
    text: str


class Transcript(BaseModel):
    language: str   # e.g. "Tamil", "English", "Tamil + English"
    segments: list[Segment]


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


EMPTY = Extract(title="", summary="", people=[], todos=[], shopping=[], promises=[], decisions=[])


def clock(sec: float) -> str:
    sec = int(sec)
    h, m, s = sec // 3600, sec % 3600 // 60, sec % 60
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


# ---------- transcription ----------

def transcribe(ogg: bytes, people: str, engine: str, owner: str, s: dict) -> Transcript:
    if config.FAKE_AI:
        return Transcript(language="English", segments=[
            Segment(start="00:00", speaker=owner, text="Buy milk and tomatoes on the way home."),
            Segment(start="00:04", speaker="Amma", text="சரி, நாளைக்கு கோவிலுக்கு போகலாம்."),
        ])
    return _gemini_transcribe(ogg, people, owner)


def _gemini_client():
    if not config.GEMINI_API_KEY:
        raise EngineError("GEMINI_API_KEY is not set in .env. Add it to use Phonon.")
    from google import genai
    return genai.Client(api_key=config.GEMINI_API_KEY)


def _gemini_transcribe(ogg: bytes, people: str, owner: str) -> Transcript:
    from google.genai import types

    client = _gemini_client()
    f = client.files.upload(file=io.BytesIO(ogg), config={"mime_type": "audio/ogg"})
    try:
        prompt = (
            "Transcribe this conversation word for word. It may be in Tamil, English, or a mix.\n"
            "- Write Tamil words in Tamil script and English words in English letters, exactly as spoken. "
            "Never translate, never write Tamil in English letters.\n"
            f"- The recorder's owner is {owner}. Others present (they agreed to be recorded): "
            f"{people or 'unknown'}. Use these names as speaker labels when you can tell who is speaking, "
            "otherwise 'Speaker 1', 'Speaker 2'.\n"
            "- Start a new segment at every speaker change; give its start time as mm:ss.\n"
            "- Mark unclear words as [unclear]. Skip silence and noise."
        )
        resp = client.models.generate_content(
            model=config.GEMINI_MODEL, contents=[f, prompt],
            config=types.GenerateContentConfig(
                response_mime_type="application/json", response_schema=Transcript, temperature=0),
        )
        return resp.parsed if resp.parsed is not None else Transcript.model_validate_json(resp.text)
    finally:
        try:
            client.files.delete(name=f.name)
        except Exception:
            pass


# ---------- summary ----------

def _system(owner: str) -> str:
    return (f"You read transcripts of {owner}'s everyday conversations (Tamil, English or mixed) "
            "and pull out what matters later. Write the title and summary in English. "
            "Keep each item short and in plain words; keep names and things to buy as said. "
            "Only list things actually said; leave a list empty if there is nothing.")


def _ask(transcript_text: str, recorded_at: str) -> str:
    return (f"Recorded at {recorded_at}.\n\nTranscript:\n{transcript_text}\n\n"
            "Give: title (3-8 words), summary (2-5 sentences), people present, to-dos, shopping items, "
            "promises (who promised what), and decisions. Answer as JSON.")


def summarize(transcript_text: str, recorded_at: str, engine: str, owner: str, s: dict) -> Extract:
    if engine == "off":
        return EMPTY
    if config.FAKE_AI:
        return Extract(title="Evening errands", summary="Talked about groceries and a temple visit.",
                       people=["Amma"], todos=[Item(text="Go to the temple tomorrow", who="")],
                       shopping=[Item(text="Milk", who=owner), Item(text="Tomatoes", who=owner)],
                       promises=[], decisions=[Item(text="Temple visit tomorrow", who="")])
    system, ask = _system(owner), _ask(transcript_text, recorded_at)
    if engine == "gemini":
        return _gemini_json(system, ask, Extract)
    return _claude(system, ask, Extract)


class DaySummary(BaseModel):
    summary: str            # one short paragraph
    highlights: list[str]   # up to 6 bullet points


def summarize_day(day: str, notes: str, engine: str, owner: str, s: dict) -> DaySummary:
    if config.FAKE_AI or engine == "off":
        return DaySummary(summary=f"{day}: " + (notes[:200] or "No talks."), highlights=[])
    system = (f"You write {owner}'s short daily review from summaries of the day's conversations. "
              "Plain English, warm and brief. Mention open to-dos and promises.")
    ask = f"Day: {day}\n\n{notes}\n\nGive a one-paragraph summary and up to 6 highlights, as JSON."
    if engine == "gemini":
        return _gemini_json(system, ask, DaySummary)
    return _claude(system, ask, DaySummary)


def _claude(system: str, ask: str, schema):
    if not config.ANTHROPIC_API_KEY:
        raise EngineError("ANTHROPIC_API_KEY is not set in .env. Add it, or pick another summary engine.")
    import anthropic

    client = anthropic.Anthropic(api_key=config.ANTHROPIC_API_KEY)
    msg = client.beta.messages.parse(
        model=config.CLAUDE_MODEL, max_tokens=16000,
        # If the model declines, the API retries on a fallback model in the same call.
        betas=["server-side-fallback-2026-07-01"], fallbacks="default",
        output_format=schema, system=system, messages=[{"role": "user", "content": ask}],
    )
    if msg.stop_reason == "refusal" or msg.parsed_output is None:
        raise EngineError(f"Claude did not return a summary (stop reason: {msg.stop_reason})")
    return msg.parsed_output


def _gemini_json(system: str, ask: str, schema):
    from google.genai import types

    resp = _gemini_client().models.generate_content(
        model=config.GEMINI_MODEL, contents=ask,
        config=types.GenerateContentConfig(system_instruction=system, response_mime_type="application/json",
                                           response_schema=schema, temperature=0),
    )
    return resp.parsed if resp.parsed is not None else schema.model_validate_json(resp.text)


def transcript_to_text(t: Transcript) -> str:
    return "\n".join(f"[{s.start}] {s.speaker}: {s.text}" if s.speaker else f"[{s.start}] {s.text}"
                     for s in t.segments)


def dumps(t: Transcript) -> str:
    return json.dumps([s.model_dump() for s in t.segments], ensure_ascii=False)
