# Phonon

Record your day-to-day talks (only when everyone agrees), get a transcript, a short summary and a to-do list, and search everything later.

- **Record** in the browser (phone or laptop), or **import** a file (phone call recordings, voice notes).
- **Consent first:** the record button stays off until you type who is in the talk and tick "everyone said yes". Phonon saves who agreed and when.
- **Transcript** by Gemini: Tamil, English or mixed, with speaker names and times. Tamil stays in Tamil script.
- **Summary, to-dos, shopping list, promises, decisions** by Claude (or Gemini, picked in Settings).
- **Search** by words (Tamil or English), person and date.
- **Day page:** every talk and item of a day, with a one-tap day summary.
- **People:** everyone you talked to and how often; tap to see their talks.
- **Transcript tools:** tap a time to play from there, find words, fix a wrong speaker name everywhere (the summary and to-dos are redone with it).
- **Your own items:** add to-dos by hand; they stay when the summary is redone.
- **Export** a talk or a whole day as Markdown (for the vault).
- **Privacy:** delete the audio but keep the text, by hand or after N days.
- **Private:** one password to log in. The database is encrypted (SQLCipher) and every audio file is encrypted (AES-256-GCM).
- Works as a phone app: open the site in Chrome and tap "Add to Home screen".

## What it is made of

One small Python program (FastAPI) with plain HTML pages and a little JavaScript (`app/static/app.js` for recording, `page.js` for the transcript). It runs in one Docker container.

```
app/main.py      web pages and login
app/settings.py  settings page (engines, feature switches), kept in the encrypted database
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

## Put it online (Tailscale Funnel + Cloudflare Worker)

This network blocks Cloudflare Tunnel connections, so Phonon comes in the same way as chat.quarks.stream: a Cloudflare Worker forwards to this machine's Tailscale Funnel, which shares port 443 with the other apps under the path `/phonon`.

```
phonon.quarks.stream -> Worker quarks-phonon -> https://partha-hp-prodesk-600-g2-mt.tail118042.ts.net/phonon -> 127.0.0.1:8090
```

1. Add the Funnel path (needs `sudo tailscale set --operator=$USER` once):
   ```bash
   tailscale funnel --bg --set-path /phonon http://127.0.0.1:8090
   tailscale funnel status    # "/" -> 8080 stays, "/phonon" -> 8090 is new
   ```
   Funnel strips `/phonon` before passing the request on, so the app still sees `/login`, `/static/...` and so on.
2. Deploy the Worker in `deploy/cloudflare-worker.js` as `quarks-phonon` and add the custom domain `phonon.quarks.stream` to it (Workers & Pages -> quarks-phonon -> Settings -> Domains & Routes). The Worker adds `/phonon` to every path and removes it again from redirects.

If the machine is renamed in Tailscale, its `*.ts.net` name changes and the Worker stops reaching it. Rename it back, or change `HOST` in the Worker and redeploy.

Optional extra lock: add a Cloudflare Access app for `phonon.quarks.stream` (Zero Trust -> Access -> Applications) so only your email can even see the login page.

## Daily use

- **Record:** type who is there (or tap a recent name), switch on "everyone said yes", tap the red button, tap it again to save. Keep the page open and the screen on.
- **Phone call recordings:** "Title, note or import a file" → pick the file → set when the call happened → Upload file.
- Processing takes about a minute; the page updates by itself. If it fails, press **Try again**.
- **To-dos:** tap the box to mark done, × to remove.
- **Settings** (gear tab): summary engine (Claude, Gemini or off), feature switches, auto-delete audio. API keys stay in `.env` and are never shown there.

## Backups

Back up two things: the `data/` folder and your `PHONON_SECRET`. Without the secret the data cannot be opened, so keep it somewhere safe (a password manager). Do not change the secret later; old data would stop opening.

## Settings (.env)

| Name | What it does |
|---|---|
| `PHONON_SECRET` | Encrypts everything. Required, 32+ characters. |
| `PHONON_PASSWORD` | Login password. |
| `PHONON_OWNER_NAME` | Your name as speaker in transcripts. |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Transcription. Default model `gemini-3.8-flash` (the `-latest` aliases only exist on the v1beta API, which this app does not use). |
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
- Colours match parthasarathym.com: black, blue `#2997ff`, amber `#ff9f0a` (top of `app/static/style.css`). Logo and icons are in `app/static/icons/` (`logo.svg` is the source; the PNGs are made from it).
