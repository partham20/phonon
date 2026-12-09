"""Settings, all read from environment variables (see .env.example)."""
import os
from pathlib import Path

DATA_DIR = Path(os.environ.get("PHONON_DATA_DIR", "/data"))
AUDIO_DIR = DATA_DIR / "audio"
DB_PATH = DATA_DIR / "phonon.db"

# One long random string. Every key (database, audio, login cookie) comes from it.
# Lose it and the data cannot be opened. Change it and the old data cannot be opened.
SECRET = os.environ.get("PHONON_SECRET", "")
PASSWORD = os.environ.get("PHONON_PASSWORD", "")
OWNER_NAME = os.environ.get("PHONON_OWNER_NAME", "Me")

GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "")
GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-flash-latest")
ANTHROPIC_API_KEY = os.environ.get("ANTHROPIC_API_KEY", "")
CLAUDE_MODEL = os.environ.get("CLAUDE_MODEL", "claude-opus-5-5")

# For local testing only: skip Gemini and Claude and return dummy results.
FAKE_AI = os.environ.get("PHONON_FAKE_AI") == "1"

MAX_UPLOAD_MB = int(os.environ.get("PHONON_MAX_UPLOAD_MB", "300"))
COOKIE_SECURE = os.environ.get("PHONON_COOKIE_SECURE", "1") == "1"


def check():
    missing = [n for n, v in [("PHONON_SECRET", SECRET), ("PHONON_PASSWORD", PASSWORD)] if not v]
    if not FAKE_AI:
        missing += [n for n, v in [("GEMINI_API_KEY", GEMINI_API_KEY), ("ANTHROPIC_API_KEY", ANTHROPIC_API_KEY)] if not v]
    if missing:
        raise SystemExit(f"Missing settings: {', '.join(missing)}. See .env.example")
    if len(SECRET) < 32:
        raise SystemExit("PHONON_SECRET must be at least 32 characters.")
