// Recording and day pages: live status, jump to a moment, find in transcript.
(function () {
  // While a talk is being processed, check every few seconds and reload when it is done.
  const working = document.getElementById('working');
  if (working) {
    const poll = async () => {
      try {
        const r = await fetch(`/r/${working.dataset.id}/status`, { headers: { Accept: 'application/json' } });
        const s = await r.json();
        if (!['queued', 'transcribing', 'summarizing'].includes(s.status)) return location.reload();
        working.lastChild.textContent = ' ' + s.status.charAt(0).toUpperCase() + s.status.slice(1) + '…';
      } catch (_) {}
      setTimeout(poll, 4000);
    };
    setTimeout(poll, 4000);
  }

  // Tap a time in the transcript to play from there.
  const player = document.getElementById('player');
  const secs = (t) => t.split(':').reduce((a, n) => a * 60 + Number(n), 0);
  const segs = [...document.querySelectorAll('.transcript .seg')];
  document.querySelectorAll('.ts').forEach((b) => b.addEventListener('click', () => {
    if (!player) return;
    player.currentTime = secs(b.dataset.t);
    player.play();
  }));
  if (player && segs.length) {
    const starts = segs.map((s) => secs(s.querySelector('.ts').dataset.t));
    let last = -1;
    player.addEventListener('timeupdate', () => {
      let i = starts.length - 1;
      while (i > 0 && starts[i] > player.currentTime) i--;
      if (i !== last) {
        segs[last]?.classList.remove('playing');
        segs[i].classList.add('playing');
        last = i;
      }
    });
  }

  // Find in transcript.
  const f = document.getElementById('tfilter');
  if (f) f.addEventListener('input', () => {
    const q = f.value.trim().toLowerCase();
    segs.forEach((s) => s.classList.toggle('hide', q && !s.textContent.toLowerCase().includes(q)));
  });
})();
