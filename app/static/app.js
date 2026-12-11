// Phonon recorder: consent first, then record in the browser and upload.
(function () {
  const $ = (id) => document.getElementById(id);
  const form = $('rec-form'), btn = $('rec-btn'), people = $('consent_people'), ok = $('consent_ok');
  const msg = $('rec-msg'), timeEl = $('rec-time');
  let rec = null, chunks = [], started = 0, timer = null, wakeLock = null, retry = false;

  const localNow = () => {
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  };
  const consentGiven = () => ok.checked && people.value.trim().length > 0;
  const refresh = () => { if (!rec) btn.disabled = !consentGiven(); };
  people.addEventListener('input', refresh);
  ok.addEventListener('change', () => { if (ok.checked) $('consent_at').value = localNow(); refresh(); });
  $('when').value = localNow().slice(0, 16);

  function pickMime() {
    for (const m of ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm']) {
      if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) return m;
    }
    return '';
  }

  async function start() {
    if (!consentGiven()) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const mime = pickMime();
      rec = new MediaRecorder(stream, mime ? { mimeType: mime } : {});
      chunks = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = () => { stream.getTracks().forEach((t) => t.stop()); upload(); };
      rec.start(1000);
      started = Date.now();
      $('recorded_at').value = localNow();
      btn.textContent = '■ Stop and save';
      btn.classList.add('recording');
      people.readOnly = true; ok.disabled = true;
      timer = setInterval(() => {
        const s = Math.floor((Date.now() - started) / 1000);
        timeEl.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      }, 500);
      try { wakeLock = await navigator.wakeLock?.request('screen'); } catch (_) {}
      msg.textContent = 'Recording. Keep this page open.';
    } catch (e) {
      msg.textContent = 'Could not use the microphone: ' + e.message;
      rec = null;
    }
  }

  async function upload() {
    clearInterval(timer);
    try { wakeLock && wakeLock.release(); } catch (_) {}
    btn.disabled = true; btn.textContent = 'Uploading…';
    ok.disabled = false; // disabled fields are not sent
    const type = rec.mimeType || 'audio/webm';
    const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
    const blob = new Blob(chunks, { type });
    if (blob.size < 1024) {
      // iPhone gives a web page no microphone during a phone or video call, or once the screen locks.
      msg.textContent = 'No sound was recorded. End any call and keep the screen on while recording, then try again.';
      rec = null; btn.textContent = '● Start recording'; btn.classList.remove('recording'); people.readOnly = false; refresh();
      return;
    }
    const fd = new FormData(form);
    fd.set('audio', blob, `recording.${ext}`);
    fd.set('source', 'mic');
    try {
      const res = await fetch('/recordings', { method: 'POST', body: fd, headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || res.status);
      rec = null;
      location.href = (await res.json()).url;
    } catch (e) {
      msg.textContent = 'Upload failed: ' + e.message + '. Tap to retry.';
      btn.textContent = 'Retry upload'; btn.disabled = false; retry = true;
    }
  }

  btn.addEventListener('click', () => {
    if (retry) { retry = false; upload(); return; }
    if (!rec) start(); else if (rec.state === 'recording') rec.stop();
  });

  form.addEventListener('submit', (e) => {
    if (!$('file').files.length) { e.preventDefault(); msg.textContent = 'Pick a file to import, or use Start recording.'; return; }
    $('recorded_at').value = $('when').value ? $('when').value + ':00' : localNow();
    if (!$('consent_at').value) $('consent_at').value = localNow();
    $('source').value = 'import';
  });

  window.addEventListener('beforeunload', (e) => { if (rec && rec.state === 'recording') { e.preventDefault(); e.returnValue = ''; } });
})();
