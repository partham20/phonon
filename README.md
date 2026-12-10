# Phonon

Private, consent-first memory of your conversations.
Record (or import a call recording) → transcribe Tamil / English / Tanglish with speakers → summary, to-dos, shopping, promises, decisions → search. Daily summary as Markdown.

Runs on your own PC. Only you can sign in. Everything on disk is encrypted.

## How it works (plain version)

| Part | What it does |
|---|---|
| Website (Next.js) | The app you open at phonon.quark.stream. On a phone: browser menu → **Add to Home screen**. |
| Consent step | You can't start recording until you log who agreed and how. Stored with the recording. |
| Gemini | Turns audio into text with speaker labels (A, B…) and times. You then name the speakers. |
| Claude | Writes the summary and pulls out to-dos, shopping, promises, decisions, mood, topics. |
| Database | One SQLite file, fully encrypted (SQLCipher). Search uses it too. |
| Audio | Each file encrypted with AES-256-GCM. |
| Docker | Runs all of the above in one box on your PC. |
| Cloudflare Tunnel | Lets you reach the PC from your phone anywhere, without opening router ports. |

**Privacy note:** audio is sent to Google (Gemini) for transcription and text to Anthropic (Claude) for summaries. Nothing else leaves your PC. Both use paid API keys, whose data isn't used for training by default.

**One key unlocks everything:** `PHONON_MASTER_KEY`. Back it up (password manager). Lose it and the data can't be read.

## Set up on the home PC (Linux)

You need: Docker, git, the Cloudflare tunnel that's already on the PC, a Gemini API key, a Claude API key.

### 1. Get the code
```bash
git clone https://github.com/partham20/phonon.git
cd phonon
cp .env.example .env
```

### 2. Make the secrets
```bash
# master key (prints a long random string)
docker run --rm node:22-slim node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"

# password hash (put your own login password in the quotes)
docker run --rm -v "$PWD/scripts:/s" node:22-slim node /s/hash-password.mjs 'your-long-password'
```
Open `.env` and fill in:
- `PHONON_MASTER_KEY` = the master key
- `PHONON_PASSWORD_HASH` = the hash (starts with `scrypt:`)
- `GEMINI_API_KEY` from https://aistudio.google.com/apikey
- `ANTHROPIC_API_KEY` from https://console.anthropic.com
- `PHONON_OWNER_NAME` = your name

### 3. Start it
```bash
mkdir -p data          # must be owned by you, not root
docker compose up -d --build
```
Check: open http://localhost:3000 on the PC. Data is saved in `./data` (encrypted).

### 4. Point phonon.quark.stream at it (Cloudflare Tunnel)
Pick the one that matches how your tunnel was set up:

- **Set up in the Cloudflare dashboard:** Zero Trust → Networks → Tunnels → your tunnel → **Public Hostname** → Add:
  subdomain `phonon`, domain `quark.stream`, service `HTTP` → `localhost:3000`.
- **Set up with a config file** (`~/.cloudflared/config.yml` or `/etc/cloudflared/config.yml`): add above the final `- service: http_status:404` line:
  ```yaml
    - hostname: phonon.quark.stream
      service: http://localhost:3000
  ```
  then `cloudflared tunnel route dns <tunnel-name> phonon.quark.stream` and `sudo systemctl restart cloudflared`.

Optional extra lock: put Cloudflare Access (email one-time code) in front of the hostname.

### Update later
```bash
git pull && docker compose up -d --build
```

### Backup
Copy the `data/` folder and keep your `.env` (master key) somewhere safe, separately.

## Using it

- **Record:** Record → pick type → ask consent (suggested words shown in English and Tamil) → add names → tick the box → Start. Keep the screen on while recording.
- **Phone calls:** Android can't let a web app record calls. Use your phone's built-in call recorder, then **Import file / call**. AMR/3GP files are converted automatically.
- **After processing:** name the speakers ("Speaker A = Amma"). Extraction re-runs with names.
- **Home:** open to-dos, shopping, promises. Tick to close.
- **Search:** words (Tamil or English), person, topic, date range. Click a result to jump to that moment.
- **Daily:** Home → Daily summary → Generate. **Download Markdown** for your vault.

## For developers

```bash
npm install
cp .env.example .env   # set PHONON_STT=mock PHONON_LLM=mock to run offline
npm run dev            # http://localhost:3000
npm test               # unit + end-to-end pipeline tests
```

Code map (`src/lib`): `consent.ts` rules · `crypto.ts` encryption · `db.ts` schema · `storage.ts` encrypted audio · `stt/` transcription (Gemini, Sarvam, mock) · `analyze.ts` Claude extraction · `pipeline.ts` background worker · `search.ts` search.

Not in this MVP: automatic sync to the vault, mood trends over time, live streaming transcription.
