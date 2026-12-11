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
    assert "Amma" in home.text  # recent-people chip

    # audio range request (tap a time in the transcript to jump there)
    part = c.get(f"/r/{rid}/audio", headers={"Range": "bytes=0-99"})
    assert part.status_code == 206 and part.content == audio[:100]
    assert c.get(f"/r/{rid}/status").json()["status"] == "done"

    # fix a speaker name everywhere
    c.post(f"/r/{rid}/speaker", data={"old": "Amma", "new": "Mom"})
    for _ in range(50):  # the summary is redone with the new name
        if c.get(f"/r/{rid}/status").json()["status"] == "done":
            break
        time.sleep(0.2)
    page = c.get(f"/r/{rid}").text
    assert "Mom" in page
    assert "Evening errands" in c.get("/search", params={"q": "Mom"}).text

    # add your own item; it survives a redone summary
    c.post(f"/r/{rid}/items", data={"kind": "todo", "text": "Call the plumber"})
    c.post(f"/r/{rid}/retry", data={"mode": "summary"})
    for _ in range(50):
        if c.get(f"/r/{rid}/status").json()["status"] == "done":
            break
        time.sleep(0.2)
    page = c.get(f"/r/{rid}").text
    assert "Call the plumber" in page and page.count("Tomatoes") == 1, page

    # day page, day summary, export, people
    day = main.today()
    assert "Evening errands" in c.get(f"/day/{day}").text
    c.post(f"/day/{day}/summary")
    assert day + ":" in c.get(f"/day/{day}").text
    md = c.get(f"/day/{day}/export.md").text
    assert "Evening errands" in md and "- [ ] Call the plumber" in md
    assert "Evening errands" in c.get(f"/r/{rid}/export.md").text
    assert "Amma" in c.get("/people").text or "Mom" in c.get("/people").text

    # settings: features can be turned off; keys are never shown
    st = c.get("/settings").text
    assert "Summary and to-dos" in st and "x" * 40 not in st
    c.post("/settings", data={"owner_name": "Partha", "summary_engine": "gemini", "audio_keep_days": "0"})
    assert c.get("/people").status_code == 404
    assert c.get(f"/day/{day}").status_code == 404
    assert c.get(f"/r/{rid}/export.md").status_code == 404
    c.post("/settings", data={"owner_name": "Partha", "summary_engine": "nonsense", "audio_keep_days": "3",
                              "feature_day": "1", "feature_people": "1", "feature_export": "1"})
    from app import settings
    assert settings.get("summary_engine") == "claude" and settings.get("audio_keep_days") == "3"

    # delete audio only: text stays
    c.post(f"/r/{rid}/delete-audio")
    assert c.get(f"/r/{rid}/audio").status_code == 410
    assert "Call the plumber" in c.get(f"/r/{rid}").text

    # icons and manifest are public
    c.cookies.clear()
    for u in ["/static/icons/icon-192.png", "/static/icons/apple-touch-icon.png", "/favicon.ico", "/manifest.webmanifest"]:
        assert c.get(u, follow_redirects=False).status_code == 200, u
print("smoke test OK")
