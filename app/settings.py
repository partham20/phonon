"""User settings kept in the encrypted database. API keys stay in .env, never here."""
from . import config, db

DEFAULTS = {
    "owner_name": config.OWNER_NAME,
    # claude | gemini (same key as transcription) | off
    "summary_engine": "claude",
    "audio_keep_days": "0",            # 0 = keep audio forever; otherwise delete audio (not text) after N days
    "feature_day": "1",                # day page with day summary and export
    "feature_people": "1",             # people page
    "feature_export": "1",             # download as Markdown (for the vault)
    "feature_level_meter": "1",        # live sound level while recording
}
ENGINES = {
    "summary_engine": [("claude", "Claude"), ("gemini", "Gemini"), ("off", "Off (transcript only)")],
}
FEATURES = [
    ("feature_day", "Day page", "One page per day with a day summary and export."),
    ("feature_people", "People", "Everyone you talked to, with how often."),
    ("feature_export", "Export", "Download a talk or a day as Markdown for your vault."),
    ("feature_level_meter", "Sound meter", "Show the microphone level while recording."),
]


def all_settings() -> dict:
    out = dict(DEFAULTS)
    with db.connect() as con:
        out.update({k: v for k, v in con.execute("SELECT key, value FROM settings")})
    return out


def get(key: str) -> str:
    return all_settings()[key]


def on(key: str) -> bool:
    return get(key) == "1"


def save(values: dict):
    with db.connect() as con:
        for k, v in values.items():
            if k in DEFAULTS:
                con.execute("INSERT INTO settings(key, value) VALUES (?, ?) "
                            "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (k, str(v).strip()[:100]))
