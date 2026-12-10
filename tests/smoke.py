"""End-to-end check without real AI keys:  PHONON_FAKE_AI=1 python -m tests.smoke"""
import os, subprocess, tempfile, time

os.environ.setdefault("PHONON_FAKE_AI", "1")
os.environ.setdefault("PHONON_SECRET", "x" * 40)
os.environ.setdefault("PHONON_PASSWORD", "pw")
os.environ.setdefault("PHONON_COOKIE_SECURE", "0")
os.environ["PHONON_DATA_DIR"] = tempfile.mkdtemp()

from fastapi.testclient import TestClient  # noqa: E402
from app import config, main  # noqa: E402

with TestClient(main.app) as c:
    assert c.get("/", follow_redirects=False).status_code == 303
    assert c.post("/login", data={"password": "bad"}).status_code == 401
    assert c.post("/login", data={"password": "pw"}, follow_redirects=False).status_code == 303
    wav = os.path.join(os.environ["PHONON_DATA_DIR"], "t.wav")
    subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "sine=d=2", wav], check=True)
    audio = open(wav, "rb").read()
    no = c.post("/recordings", data={"consent_people": "Amma"}, files={"audio": ("t.wav", audio, "audio/wav")})
    assert no.status_code == 400, no.text
    r = c.post("/recordings", headers={"Accept": "application/json"},
               data={"consent_people": "Amma", "consent_ok": "yes"},
               files={"audio": ("t.wav", audio, "audio/wav")})
    rid = r.json()["id"]
    for _ in range(50):
        page = c.get(f"/r/{rid}").text
        if "Transcript" in page or "Failed" in page:
            break
        time.sleep(0.2)
    assert "Evening errands" in page and "கோவிலுக்கு" in page, page
    assert c.get(f"/r/{rid}/audio").content == audio
    stored = open(next((config.AUDIO_DIR).iterdir()), "rb").read()
    assert audio[:44] not in stored, "audio not encrypted"
    assert b"SQLite format 3" not in open(config.DB_PATH, "rb").read(16), "db not encrypted"
    assert "Evening errands" in c.get("/search", params={"q": "கோவில்"}).text
    assert "Evening errands" in c.get("/search", params={"person": "Amma"}).text
    assert "Milk" in c.get("/items").text
    home = c.get("/")
    assert home.status_code == 200 and "Milk" in home.text and "Evening errands" in home.text
    # Rename a speaker: transcript, search and summary follow.
    assert "Who is who?" in c.get(f"/r/{rid}").text
    c.post(f"/r/{rid}/speakers", data={"speaker:Amma": "Mother"})
    for _ in range(50):
        page = c.get(f"/r/{rid}").text
        if "Working:" not in page:
            break
        time.sleep(0.2)
    assert "<b>Mother</b> சரி" in page and "<b>Amma</b> சரி" not in page, page
    assert "Evening errands" in c.get("/search", params={"person": "Mother"}).text
print("smoke test OK")
