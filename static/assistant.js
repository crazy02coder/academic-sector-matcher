'use strict';
/* Voice of the assistant. The microphone goes to /ws/assistant as 16 kHz PCM; the server bridges it to Gemini Live and sends
   back 24 kHz speech, the transcript and the events of the tools. The orb breathes with the state: slowly when idle, with the
   microphone while listening, with its own voice while speaking, turning while it thinks. copilot.js draws the chat. */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const ICON = {
    mic: '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z"/><path d="M19 11a7 7 0 0 1-14 0M12 18v3"/>',
    micOff: '<path d="m3 3 18 18M9 9v3a3 3 0 0 0 5.1 2.1M15 9.3V6a3 3 0 0 0-5.7-1.3"/><path d="M19 11a7 7 0 0 1-1.2 3.9M5 11a7 7 0 0 0 10.8 5.9M12 18v3"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  };
  const svg = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;
  const STATUS = {idle: 'Hazır', connecting: 'Bağlanıyor…', listening: 'Dinliyorum', thinking: 'Bakıyorum…', speaking: 'Konuşuyor', muted: 'Mikrofon kapalı', ended: 'Görüşme bitti'};
  const RETRY = [600, 1500, 3000, 5000, 8000];  // waits between reconnects (ms); after the last one the session ends
  const HUES = {mavi: 226, turkuaz: 180, mor: 266, turuncu: 28, 'yeşil': 148, gece: 238};

  /* ------------------------------------------------------------ orb */
  const MOTION = {  // drift: how fast the colour sways, pulse: how much it grows, rate: how fast it breathes
    idle: {drift: .5, pulse: .06, rate: 1.3}, muted: {drift: .3, pulse: .04, rate: 1}, listening: {drift: .8, pulse: .04, rate: 1.8},
    speaking: {drift: .5, pulse: .035, rate: 1.4}, thinking: {drift: 2.6, pulse: .11, rate: 3.2}, connecting: {drift: 2, pulse: .09, rate: 2.6},
  };
  class Orb {
    constructor(canvas) { Object.assign(this, {canvas, ctx: canvas.getContext('2d'), state: 'idle', level: 0, born: performance.now(), spin: 0, shown: 0, hue: HUES.mavi, sway: 0, last: 0, pulse: .06, rate: 1.3, phase: 0, drift: .5, dark: false}); }
    paint(name) { this.hue = HUES[name] ?? HUES.mavi; this.dark = name === 'gece'; }
    resize() {
      const r = this.canvas.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.round(r.width * dpr); this.canvas.height = Math.round(r.height * dpr); this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0); this.w = r.width; this.h = r.height;
    }
    color(shift, alpha, light = 54) { return `hsla(${(this.hue + Math.sin(this.sway) * 16 + shift).toFixed(1)}, 78%, ${this.dark ? light - 20 : light}%, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`; }
    draw(now, target) {
      const c = this.ctx; if (!this.w) this.resize(); if (!this.w) return;
      const dt = this.last ? Math.min(.05, (now - this.last) / 1000) : 0, t = (now - this.born) / 1000, m = MOTION[this.state] || MOTION.idle; this.last = now;
      this.drift += (m.drift - this.drift) * .05; this.pulse += (m.pulse - this.pulse) * .05; this.rate += (m.rate - this.rate) * .05;
      this.sway += this.drift * dt; this.phase += this.rate * dt; this.level += (target - this.level) * .18; this.shown = Math.min(1, this.shown + .025);
      const cx = this.w / 2, cy = this.h / 2, base = Math.min(this.w, this.h) * .27 * (1 - (1 - this.shown) ** 3), grow = Math.sin(this.phase) * this.pulse, energy = this.state === 'listening' || this.state === 'speaking' ? this.level : 0;
      c.clearRect(0, 0, this.w, this.h);
      for (let i = 3; i >= 1; i--) { c.beginPath(); c.arc(cx, cy, base * (1.25 + i * .22 + energy * .5 + grow * 2.4), 0, Math.PI * 2); c.fillStyle = this.color(i * 12, .06 / i + energy * .05 + (grow + this.pulse) * .12, 62); c.fill(); }
      c.beginPath();
      for (let i = 0; i <= 96; i++) {
        const a = i / 96 * Math.PI * 2, r = base * (1 + grow + energy * .28 + Math.sin(a * 3 + t * 1.3) * .035 + Math.sin(a * 5 - t * 1.9) * .02 + Math.sin(a * 7 + t * 2.7) * energy * .09);
        c.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
      const g = c.createRadialGradient(cx - base * .35, cy - base * .4, base * .1, cx, cy, base * 1.3);
      g.addColorStop(0, 'rgba(255,255,255,.88)'); g.addColorStop(.35, this.color(0, .95)); g.addColorStop(1, this.color(28, .9, 44)); c.fillStyle = g; c.fill();
      if (this.state === 'thinking' || this.state === 'connecting') {
        this.spin += .05; c.lineWidth = 3; c.lineCap = 'round';
        for (let k = 0; k < 3; k++) { const s = this.spin * (1 + k * .4) + k * 2; c.beginPath(); c.strokeStyle = this.color(k * 18, .7 - k * .18); c.arc(cx, cy, base * (1.18 + k * .12 + grow), s, s + Math.PI * (.5 + k * .15)); c.stroke(); }
      }
    }
  }

  /* ------------------------------------------------------------ session */
  // The microphone is averaged down to 16 kHz and sent in pieces of 40 ms (25 messages a second).
  const WORKLET = rate => `class MicProc extends AudioWorkletProcessor {
    constructor() { super(); this.ratio = sampleRate / ${rate}; this.acc = 0; this.sum = 0; this.n = 0; this.buf = new Int16Array(${Math.round(rate * .04)}); this.len = 0; this.energy = 0; this.count = 0; }
    process(inputs) {
      const ch = inputs[0][0]; if (!ch) return true;
      for (let i = 0; i < ch.length; i++) {
        const v = ch[i]; this.energy += v * v; this.count += 1; this.sum += v; this.n += 1; this.acc += 1;
        if (this.acc >= this.ratio) {
          this.acc -= this.ratio; const s = Math.max(-1, Math.min(1, this.sum / this.n)); this.sum = 0; this.n = 0; this.buf[this.len++] = s < 0 ? s * 0x8000 : s * 0x7fff;
          if (this.len === this.buf.length) { const out = this.buf.slice(0); this.port.postMessage({pcm: out.buffer, level: Math.sqrt(this.energy / this.count)}, [out.buffer]); this.len = 0; this.energy = 0; this.count = 0; }
        }
      }
      return true;
    }
  }
  registerProcessor('va-mic', MicProc);`;
  const b64 = buffer => { const b = new Uint8Array(buffer); let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); };
  const unb64 = str => { const bin = atob(str), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out.buffer; };

  class Assistant {
    constructor(root) {
      Object.assign(this, {root, state: 'idle', micLevel: 0, playLevel: 0, playHead: 0, nodes: [], muted: false, recvRate: 24000, sendRate: 16000, retries: 0, messages: []});
      this.render(); this.orb = new Orb($('.va-orb', root)); this.loop = this.loop.bind(this); requestAnimationFrame(this.loop);
    }
    /* Given by copilot.js: render(), hello(), bubble(speaker, text, partial), addNote(text, error, once). */
    setState(state, label) { this.state = state; this.orb.state = state; this.root.dataset.state = state; this.setStatus(label || STATUS[state] || ''); }
    setStatus(text) { const el = $('.va-status', this.root); if (el) el.textContent = text; }

    async start(withMic, resume = false) {
      if (this.ws) return;
      clearTimeout(this.retryTimer); this.failed = false; this.readyAt = 0; this.closed = false; this.greeting = withMic && !resume; clearTimeout(this.greetTimer);
      $('.va-end', this.root).hidden = false; this.setState('connecting');
      if (!this.playCtx) try {
        const AC = window.AudioContext || window.webkitAudioContext;
        try { this.playCtx = new AC({sampleRate: this.recvRate}); } catch { this.playCtx = new AC(); }
        // Some browsers never answer resume() when the click is too old; the session must not wait for it.
        if (this.playCtx.state === 'suspended') await Promise.race([this.playCtx.resume(), new Promise(done => setTimeout(done, 1200))]);
        if (this.closed) return;
        this.analyser = this.playCtx.createAnalyser(); this.analyser.fftSize = 512; this.analyser.connect(this.playCtx.destination); this.analyserData = new Uint8Array(this.analyser.fftSize);
      } catch { /* without sound the text still appears */ }
      const first = await this.hello().catch(() => null); if (this.closed) return;
      if (!first) { this.dropped(); return; }
      const ws = this.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/assistant`);
      ws.onmessage = e => this.onMessage(e);
      ws.onclose = () => { if (this.ws === ws) this.dropped(); };
      ws.onerror = () => this.setStatus('Bağlantı kurulamadı.');
      await new Promise(resolve => { ws.onopen = resolve; ws.addEventListener('close', resolve); setTimeout(resolve, 8000); });
      if (ws.readyState === 1) ws.send(JSON.stringify({type: 'hello', resume, history: this.messages.slice(-24), ...first}));
      if (withMic && !this.micStream && this.ws === ws) {
        try { await this.startMic(); $('.va-mic', this.root).hidden = false; } catch (err) {
          if (!this.closed) {
            this.muted = true;
            this.addNote(err?.name === 'NotFoundError' ? 'Mikrofon bulunamadı; yazarak konuşabilirsiniz.' : err?.name === 'NotReadableError' ? 'Mikrofonu başka bir uygulama kullanıyor; yazarak konuşabilirsiniz.'
              : 'Mikrofon izni verilmedi. Adres çubuğundaki mikrofon simgesinden izin verebilir ya da yazarak konuşabilirsiniz.');
          }
        }
        if (this.closed) { this.freeMic(); return; }  // ended while the browser was asking for permission
        if (this.muted && this.state === 'listening') this.setState('muted');
      }
      if (this.ws?.readyState === 1) this.ws.send('{"type":"go"}');  // the greeting may start
      if (this.greeting) this.greetTimer = setTimeout(() => { this.greeting = false; }, 20000);
    }
    async startMic() {
      this.micStream = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: true, noiseSuppression: true, autoGainControl: true}});
      this.micCtx = new (window.AudioContext || window.webkitAudioContext)(); if (this.micCtx.state === 'suspended') await this.micCtx.resume();
      const src = this.micCtx.createMediaStreamSource(this.micStream), url = URL.createObjectURL(new Blob([WORKLET(this.sendRate)], {type: 'application/javascript'}));
      await this.micCtx.audioWorklet.addModule(url); URL.revokeObjectURL(url);
      const node = new AudioWorkletNode(this.micCtx, 'va-mic');
      node.port.onmessage = e => {
        this.micLevel = Math.min(1, (e.data.level * 4.2) ** .75);
        // During the greeting the microphone stays silent: on speakers the assistant would hear and interrupt itself.
        if (!this.muted && !this.greeting && this.ws?.readyState === 1) this.ws.send(JSON.stringify({type: 'audio', pcm: b64(e.data.pcm)}));
      };
      src.connect(node); const sink = this.micCtx.createGain(); sink.gain.value = 0; node.connect(sink); sink.connect(this.micCtx.destination);
    }
    onMessage(e) {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      const rest = () => this.setState(this.muted ? 'muted' : 'listening');
      switch (m.type) {
        case 'ready': $('.va-name', this.root).textContent = m.name || 'Asistan'; this.orb.paint(m.color); this.readyAt = Date.now(); this.recovering = false; this.recvRate = m.receive_rate || this.recvRate; rest(); break;
        case 'state': this.setState(m.state); break;
        case 'audio': this.play(m.pcm); break;
        case 'interrupted': this.cutAudio(); break;
        case 'partial': this.bubble(m.speaker, m.text, true); break;
        case 'message': this.bubble(m.speaker, m.text, false); break;
        case 'turn_complete': this.turnDone = true; if (!this.nodes.length) this.greeting = false; if (this.state === 'thinking') rest(); break;
        case 'error': this.addNote(m.message, true); this.setStatus(m.message); if (m.fatal) this.failed = true; break;
        case 'reconnect': this.reconnectWanted = true; this.softDrop = Boolean(m.soft); break;
      }
    }
    play(pcm) {
      if (!this.playCtx || !this.analyser) return;
      if (this.playCtx.state === 'suspended') this.playCtx.resume().catch(() => {});
      const bytes = unb64(pcm); if (bytes.byteLength < 2) return;
      this.turnDone = false;
      const ints = new Int16Array(bytes, 0, bytes.byteLength >> 1), f = Float32Array.from(ints, x => x / 0x8000), buf = this.playCtx.createBuffer(1, f.length, this.recvRate); buf.copyToChannel(f, 0);
      const node = this.playCtx.createBufferSource(), now = this.playCtx.currentTime; node.buffer = buf; node.connect(this.analyser);
      if (this.playHead < now) this.playHead = now + .05;  // a small cushion: no gap between the pieces
      node.start(this.playHead); this.playHead += buf.duration; this.nodes.push(node);
      node.onended = () => {
        this.nodes = this.nodes.filter(n => n !== node);
        if (!this.nodes.length && this.turnDone) this.greeting = false;
        if (!this.nodes.length && this.state === 'speaking') this.setState(this.muted ? 'muted' : 'listening');
      };
      if (this.state !== 'speaking') this.setState('speaking');
    }
    cutAudio() {  // the user spoke over it: what is waiting is thrown away
      this.nodes.forEach(n => { try { n.stop(); } catch { /* already over */ } }); this.nodes = []; this.playHead = 0; this.greeting = false; this.setState(this.muted ? 'muted' : 'listening');
    }
    setMuted(muted) {
      this.muted = muted; const b = $('.va-mic', this.root); b.innerHTML = svg(muted ? 'micOff' : 'mic'); b.classList.toggle('off', muted); b.setAttribute('aria-pressed', String(muted));
      if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({type: 'mute', value: muted}));
      if (this.state === 'listening' || this.state === 'muted') this.setState(muted ? 'muted' : 'listening');
    }
    loop(now) {
      if (!this.root.isConnected) { this.stop(false); return; }
      if (this.analyser) { this.analyser.getByteTimeDomainData(this.analyserData); let s = 0; for (const x of this.analyserData) { const v = (x - 128) / 128; s += v * v; } this.playLevel = Math.min(1, (Math.sqrt(s / this.analyserData.length) * 3.5) ** .75); }
      this.orb.draw(now, this.state === 'speaking' ? this.playLevel : this.state === 'listening' ? this.micLevel : 0); this.raf = requestAnimationFrame(this.loop);
    }
    closeConnection() { const ws = this.ws; this.ws = null; try { ws?.close(); } catch { /* closed */ } this.cutAudio(); }
    dropped() {  // after a healthy session, or when the server asks for it, the same conversation goes on by itself
      const soft = this.softDrop; this.softDrop = false; this.ws = null; if (!soft) this.cutAudio();
      const lived = this.readyAt && Date.now() - this.readyAt > 3000; this.readyAt = 0; if (lived) this.retries = 0;
      const again = !this.failed && (this.reconnectWanted || lived || this.recovering); this.reconnectWanted = false;
      if (this.root.isConnected && again && this.retries < RETRY.length) {
        this.recovering = true; this.addNote('Bağlantı yenileniyor…', false, true); if (!soft) this.setState('connecting', 'Bağlantı yenileniyor…');
        this.retryTimer = setTimeout(() => this.start(false, true), RETRY[this.retries++]); return;
      }
      if (!this.failed) this.addNote('Sesli bağlantı kurulamadı. Yazarak devam edebilirsiniz.', true, true);
      this.stop(false);
    }
    freeMic() { try { this.micStream?.getTracks().forEach(t => t.stop()); } catch { /* none */ } try { this.micCtx?.close(); } catch { /* none */ } this.micStream = this.micCtx = null; }
    stop() {
      this.closed = true; clearTimeout(this.greetTimer); clearTimeout(this.retryTimer); this.recovering = false; this.retries = 0; this.closeConnection(); this.freeMic();
      try { this.playCtx?.close(); } catch { /* none */ } this.playCtx = this.analyser = null; cancelAnimationFrame(this.raf); this.setState('ended');
    }
  }
  window.AsmVoice = {Assistant, svg, HUES};
})();
