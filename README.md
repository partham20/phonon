# Phonon

Record your day-to-day talks (only when everyone agrees), get a transcript, a short summary and a to-do list, and search everything later.

- **Record** in the browser (phone or laptop), or **import** a file (phone call recordings, voice notes).
- **Consent first:** the record button stays off until you type who is in the talk and tick "everyone said yes". Phonon saves who agreed and when.
- **Transcript** by Gemini: Tamil, English or mixed, with speaker names and times. Tamil stays in Tamil script.
- **Summary, to-dos, shopping list, promises, decisions** by Claude.
- **Search** by words (Tamil or English), person and date.
- **Private:** one password to log in. The database is encrypted (SQLCipher) and every audio file is encrypted (AES-256-GCM).
- Works as a phone app: open the site in Chrome and tap "Add to Home screen".

## What it is made of

One small Python program (FastAPI) with plain HTML pages. The only JavaScript is the record button (`app/static/app.js`). It runs in one Docker container.

```
app/main.py      web pages and login
app/worker.py    background job: transcribe, then summarize
app/ai.py        Gemini and Claude calls
app/db.py        encrypted database and search
app/crypto.py    keys and audio encryption
```

## Run it on the Photon machine

You need Docker on that machine, a Gemini API key and an Anthropic API key.

1. Get the code and make the settings file:
   ```bash
   git clone https://github.com/partham20/phonon && cd phonon
   cp .env.example .env
   openssl rand -hex 32     # paste this into PHONON_SECRET
   nano .env                # fill PHONON_PASSWORD, GEMINI_API_KEY, ANTHROPIC_API_KEY
   ```
2. Start it:
   ```bash
   mkdir -p data && sudo chown 10001:10001 data   # the app runs as user 10001, not root
   docker compose up -d --build
   curl http://localhost:8090/healthz    # should print {"ok":true}
   ```
   It listens only on this machine, on port 8090. If Photon already uses 8090, change the first `8090` in `docker-compose.yml`.

## Put it online with the existing Cloudflare Tunnel

Photon already comes in through a Cloudflare Tunnel. Add one more hostname to the same tunnel.

**If you made the tunnel in the Cloudflare dashboard:**
Zero Trust → Networks → Tunnels → your tunnel → Public Hostname → Add a public hostname:
- Subdomain: `phonon`, Domain: `quarks.stream`
- Service: `HTTP` → `localhost:8090`

Save. Open https://phonon.quarks.stream.

**If the tunnel uses a `config.yml` file** (usually `~/.cloudflared/config.yml` or `/etc/cloudflared/config.yml`):
add this above the last catch-all `- service: http_status:404` line:
```yaml
  - hostname: phonon.quarks.stream
    service: http://localhost:8090
```
then:
```bash
cloudflared tunnel route dns <tunnel-name> phonon.quarks.stream
sudo systemctl restart cloudflared
```

If `cloudflared` itself runs in Docker, `localhost` means its own container: use `http://host.docker.internal:8090`, or put both containers on one Docker network and use `http://phonon:8090`.

Optional extra lock: add a Cloudflare Access app for `phonon.quarks.stream` (Zero Trust → Access → Applications) so only your email can even see the login page.

## Daily use

- **Record:** type who is there, tick the consent box, press **Start recording**, press **Stop and save**. Keep the page open while recording.
- **Phone call recordings:** "Or import a file" → pick the file → set when the call happened → Upload.
- Processing takes about a minute; the page refreshes by itself. If it fails, press **Try again**.
- **To-dos** page: tap ○ to mark done.

## Backups

Back up two things: the `data/` folder and your `PHONON_SECRET`. Without the secret the data cannot be opened, so keep it somewhere safe (a password manager). Do not change the secret later; old data would stop opening.

## Settings (.env)

| Name | What it does |
|---|---|
| `PHONON_SECRET` | Encrypts everything. Required, 32+ characters. |
| `PHONON_PASSWORD` | Login password. |
| `PHONON_OWNER_NAME` | Your name as speaker in transcripts. |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Transcription. Default model `gemini-flash-latest`. |
| `ANTHROPIC_API_KEY`, `CLAUDE_MODEL` | Summary. Default model `claude-opus-5-5`. |
| `PHONON_MAX_UPLOAD_MB` | Biggest file you can upload (default 300). |

## Test without API keys

```bash
pip install -r requirements.txt httpx
PHONON_FAKE_AI=1 python -m tests.smoke
```

## Good to know

- To transcribe, the audio is sent to Google (Gemini) and the transcript to Anthropic (Claude). Everything stored on your machine is encrypted.
- On iPhone, recording stops if the screen locks. Phonon asks the phone to keep the screen on while recording.
- Next (after MVP): daily summary sent to the vault.
