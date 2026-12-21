// Dictée vocale : barre sous chaque terminal (champ de texte + micro + Envoyer).
// Le micro enregistre en local (16 kHz mono), l'audio part vers le processus principal (whisper.cpp, sur ce PC) et le texte
// revient dans le champ. Rien n'est envoyé à l'agent sans clic sur « Envoyer » (ou Ctrl+Entrée).
"use strict";

(() => {
  const api = window.squad && window.squad.dictation;
  if (!api) return;
  const RATE = 16000;
  const MAX_SECONDS = 120;
  let recorder = null; // une seule dictée à la fois, toutes fenêtres confondues
  let progressTo = null;
  api.onProgress((p) => { if (progressTo) progressTo(p); });

  async function startRecording(onStop) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }, video: false });
    const ctx = new AudioContext({ sampleRate: RATE });
    await ctx.audioWorklet.addModule("dictation-worklet.js");
    const source = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, "dictation-capture", { numberOfInputs: 1, numberOfOutputs: 0 });
    const chunks = [];
    let samples = 0;
    let stopped = false;
    const rec = {
      stop() {
        if (stopped) return;
        stopped = true;
        stream.getTracks().forEach((tr) => tr.stop());
        node.disconnect(); source.disconnect();
        ctx.close().catch(() => {});
        const pcm = new Int16Array(samples);
        let at = 0;
        for (const c of chunks) for (let i = 0; i < c.length; i++) { const v = Math.max(-1, Math.min(1, c[i])); pcm[at++] = v < 0 ? v * 32768 : v * 32767; }
        onStop(pcm);
      },
    };
    node.port.onmessage = (e) => {
      chunks.push(e.data); samples += e.data.length;
      if (samples >= MAX_SECONDS * RATE) rec.stop();
    };
    source.connect(node);
    return rec;
  }

  function micError(e) {
    if (e && (e.name === "NotAllowedError" || e.name === "SecurityError")) return t("dictation.noMicAccess");
    if (e && (e.name === "NotFoundError" || e.name === "OverconstrainedError")) return t("dictation.noMic");
    return (e && e.message) || t("dictation.errorRun");
  }

  window.attachDictation = (box, agentId) => {
    const bar = document.createElement("div");
    bar.className = "dict-bar";
    const field = document.createElement("textarea");
    field.className = "dict-field";
    field.rows = 1;
    field.maxLength = 4000;
    const mic = document.createElement("button");
    mic.type = "button"; mic.className = "btn small dict-mic";
    const send = document.createElement("button");
    send.type = "button"; send.className = "btn small primary dict-send";
    const note = document.createElement("span");
    note.className = "dict-note muted small-text";
    note.setAttribute("role", "status");
    note.setAttribute("aria-live", "polite");
    const cancel = document.createElement("button");
    cancel.type = "button"; cancel.className = "btn small"; cancel.hidden = true;
    bar.append(field, mic, send, cancel, note);
    box.append(bar);

    let state = "idle"; // idle | recording | working | downloading
    let supported = true;
    const relabel = () => {
      field.placeholder = t("dictation.placeholder");
      field.setAttribute("aria-label", t("dictation.fieldLabel"));
      mic.textContent = state === "recording" ? "⏹" : "🎤";
      mic.title = mic.ariaLabel = state === "recording" ? t("dictation.micStop") : t("dictation.mic");
      mic.classList.toggle("recording", state === "recording");
      send.textContent = t("dictation.send");
      send.title = t("dictation.sendHint");
      cancel.textContent = t("pause.cancel");
      mic.disabled = !supported || state === "working" || state === "downloading";
    };
    const say = (msg) => { note.textContent = msg || ""; };
    const setState = (s) => { state = s; relabel(); };
    relabel();
    document.addEventListener("squad:lang", relabel);
    api.status().then((s) => { if (s && !s.supported) { supported = false; relabel(); say(t("dictation.unsupported")); } }).catch(() => {});

    const sendNow = () => {
      const text = field.value.replace(/\s*[\r\n]+\s*/g, " ").trim();
      if (!text) return;
      window.squad.term.write(agentId, text + "\r");
      field.value = "";
      say("");
    };
    send.onclick = sendNow;
    field.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendNow(); }
    });

    cancel.onclick = () => api.cancel();

    async function ensureModel() {
      const s = await api.status();
      if (!s.supported) { supported = false; relabel(); say(t("dictation.unsupported")); return false; }
      if (s.modelPresent) return true;
      // pas de modèle : la fenêtre native demande le « oui » (taille, origine, licence, SHA256) avant tout téléchargement
      setState("downloading"); cancel.hidden = false;
      say(t("dictation.waitingConsent"));
      progressTo = (p) => {
        say(p.verifying ? t("dictation.verifying") : t("dictation.downloading", { pct: Math.floor((p.done / p.total) * 100), mb: Math.floor(p.done / 1048576), total: Math.floor(p.total / 1048576) }));
      };
      try {
        const r = await api.download();
        if (!r || r.cancelled) { say(t("dictation.notDownloaded")); return false; }
        say(t("dictation.ready"));
        return false; // le joueur reclique sur le micro pour parler
      } finally { progressTo = null; cancel.hidden = true; setState("idle"); }
    }

    mic.onclick = async () => {
      try {
        if (state === "recording") { recorder && recorder.stop(); return; }
        if (state !== "idle" || recorder) return;
        if (!(await ensureModel())) return;
        say(t("dictation.listening"));
        const rec = await startRecording(async (pcm) => {
          recorder = null;
          setState("working");
          say(t("dictation.working"));
          try {
            const text = await api.transcribe(pcm.buffer, localStorage.getItem("squad.dictLang") || "auto");
            if (text) { field.value = (field.value ? field.value.replace(/\s+$/, "") + " " : "") + text; field.focus(); say(""); }
            else say(t("dictation.empty"));
          } catch (e) { say(""); showError(e); } finally { setState("idle"); }
        });
        recorder = rec;
        setState("recording");
      } catch (e) { recorder = null; setState("idle"); say(micError(e)); }
    };
  };

  const remove = document.getElementById("dict-remove");
  if (remove) remove.onclick = () => api.remove().then((s) => { if (s) document.getElementById("dict-state").textContent = s.modelPresent ? "" : t("dictation.removed"); }).catch((e) => showError(e));
})();
