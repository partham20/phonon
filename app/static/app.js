// Phonon recorder: consent first, then record in the browser and upload.
(function () {
  const $ = (id) => document.getElementById(id);
  const form = $('rec-form'), btn = $('rec-btn'), people = $('consent_people'), ok = $('consent_ok');
  const msg = $('rec-msg'), timeEl = $('rec-time');
  let rec = null, chunks = [], started = 0, timer = null, wakeLock = null, retry = false, meter = null;
  const idleText = timeEl.textContent;

  // Tap a recent name to add it to "who is in this talk".
  document.querySelectorAll('#people-chips .chip').forEach((chip) => chip.addEventListener('click', () => {
    const names = people.value.split(',').map((n) => n.trim()).filter(Boolean);
    const i = names.findIndex((n) => n.toLowerCase() === chip.dataset.name.toLowerCase());
    if (i >= 0) names.splice(i, 1); else names.push(chip.dataset.name);
    people.value = names.join(', ');
    chip.classList.toggle('picked', i < 0);
    refresh();
  }));

  // Live sound level, so you can see the mic is really hearing something.
  function startMeter(stream) {
    const canvas = $('level');
    if (!canvas || !window.AudioContext) return;
    const ctx = new AudioContext(), src = ctx.createMediaStreamSource(stream), an = ctx.createAnalyser();
    an.fftSize = 256; src.connect(an);
    const buf = new Uint8Array(an.frequencyBinCount), g = canvas.getContext('2d'), bars = 32;
    canvas.hidden = false;
    let raf = 0;
    const color = getComputedStyle(document.documentElement).getPropertyValue('--brand').trim() || '#2997ff';
    const draw = () => {
      an.getByteFrequencyData(buf);
      g.clearRect(0, 0, canvas.width, canvas.height);
      const w = canvas.width / bars;
      for (let i = 0; i < bars; i++) {
        const v = buf[Math.floor(i * buf.length / bars / 1.5)] / 255, h = Math.max(3, v * canvas.height);
        g.fillStyle = color; g.globalAlpha = .35 + v * .65;
        g.fillRect(i * w + 1, (canvas.height - h) / 2, w - 3, h);
      }
      raf = requestAnimationFrame(draw);
    };
    draw();
    meter = () => { cancelAnimationFrame(raf); ctx.close(); canvas.hidden = true; };
  }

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
      btn.setAttribute('aria-label', 'Stop and save');
      btn.classList.add('recording');
      form.classList.add('recording-now');
      timeEl.textContent = '0:00';
      startMeter(stream);
      people.readOnly = true; ok.disabled = true;
      timer = setInterval(() => {
        const s = Math.floor((Date.now() - started) / 1000);
        timeEl.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      }, 500);
      try { wakeLock = await navigator.wakeLock?.request('screen'); } catch (_) {}
      msg.textContent = 'Recording. Keep this page open and the screen on.';
    } catch (e) {
      reset('Could not use the microphone: ' + e.message);
    }
  }

  function reset(text) {
    rec = null; btn.classList.remove('recording'); form.classList.remove('recording-now');
    btn.setAttribute('aria-label', 'Start recording'); timeEl.textContent = idleText;
    people.readOnly = false; ok.disabled = false; msg.textContent = text || ''; refresh();
  }

  async function upload() {
    clearInterval(timer);
    if (meter) { meter(); meter = null; }
    try { wakeLock && wakeLock.release(); } catch (_) {}
    btn.disabled = true; msg.textContent = 'Saving…';
    ok.disabled = false; // disabled fields are not sent
    const type = rec.mimeType || 'audio/webm';
    const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
    const blob = new Blob(chunks, { type });
    if (blob.size < 1024) {
      // iPhone gives a web page no microphone during a phone or video call, or once the screen locks.
      reset('No sound was recorded. End any call and keep the screen on while recording, then try again.');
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
      msg.textContent = 'Upload failed: ' + e.message + '. Tap the button to try again.';
      btn.disabled = false; retry = true;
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
