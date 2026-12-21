// Dictée vocale locale : whisper.cpp (programme livré avec l'app) + modèle large-v3-turbo (téléchargé après un « oui »).
// Aucun audio ni texte ne quitte le PC : la transcription est un processus enfant local, l'audio passe par son entrée standard
// (rien n'est écrit sur disque). Le SEUL accès réseau de ce module est download(), appelé après confirmation du joueur.
"use strict";
const fs = require("fs");
const path = require("path");
const https = require("https");
const crypto = require("crypto");
const { spawn: nodeSpawn } = require("child_process");

const MODEL = {
  file: "ggml-large-v3-turbo.bin",
  url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin",
  origin: "huggingface.co/ggerganov/whisper.cpp",
  size: 1624555275, // octets (fp16)
  sha256: "1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69",
  license: "MIT (OpenAI Whisper)",
};
const MAX_SECONDS = 120; // une dictée plus longue est refusée (mémoire, temps de calcul)
const SAMPLE_RATE = 16000;
const TIMEOUT_MS = 180 * 1000;
const MAX_REDIRECTS = 5;

// Seuls ces hôtes sont acceptés pour le téléchargement (y compris après redirection).
function allowedHost(host) {
  return host === "huggingface.co" || host.endsWith(".huggingface.co") || host === "hf.co" || host.endsWith(".hf.co");
}

function wavFromPcm16(pcm) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(36 + pcm.length, 4); header.write("WAVE", 8);
  header.write("fmt ", 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24); header.writeUInt32LE(SAMPLE_RATE * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write("data", 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function rms(pcm) {
  const n = pcm.length >> 1;
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) { const v = pcm.readInt16LE(i * 2) / 32768; sum += v * v; }
  return Math.sqrt(sum / n);
}

// Whisper invente du texte sur le silence ou le bruit : on retire les sorties connues.
function cleanText(raw) {
  const text = String(raw || "").replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, " ").replace(/\s+/g, " ").trim();
  if (/^(sous-titr|merci d'avoir regardé|thanks for watching|subtitles by|amara\.org)/i.test(text)) return "";
  return text;
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash("sha256");
    fs.createReadStream(file).on("data", (d) => h.update(d)).on("error", reject).on("end", () => resolve(h.digest("hex")));
  });
}

// dataDir : dossier où vit le modèle. binDir : dossier du programme whisper.cpp (null = non supporté sur ce système).
function createDictation({ dataDir, binDir, platform = process.platform, spawn = nodeSpawn, get = https.get, onSpawn = null }) {
  const modelPath = path.join(dataDir, MODEL.file);
  const partPath = modelPath + ".part";
  const exeName = platform === "win32" ? "whisper-cli.exe" : "whisper-cli";
  let verifiedBin = false;
  let busy = false;
  let downloading = null; // { abort }

  function binPath() { return binDir ? path.join(binDir, exeName) : null; }
  function supported() { return !!binDir && platform === "win32" && fs.existsSync(binPath()); }
  function modelPresent() {
    try { return fs.statSync(modelPath).size === MODEL.size; } catch (e) { return false; }
  }
  function status() {
    return {
      supported: supported(), modelPresent: modelPresent(), downloading: !!downloading, busy,
      model: { file: MODEL.file, size: MODEL.size, sha256: MODEL.sha256, origin: MODEL.origin, license: MODEL.license, url: MODEL.url, dir: dataDir },
    };
  }

  // Le programme livré doit être exactement celui qui a été vérifié (empreintes dans SHA256SUMS).
  async function verifyBin() {
    if (verifiedBin) return;
    const sums = fs.readFileSync(path.join(binDir, "SHA256SUMS"), "utf8").split(/\r?\n/).filter(Boolean);
    for (const line of sums) {
      const m = /^([0-9a-f]{64})\s+(\S+)$/.exec(line);
      if (!m) throw new Error("dictation.errorBin");
      let actual;
      try { actual = await sha256File(path.join(binDir, m[2])); } catch (e) { throw new Error("dictation.errorBin"); }
      if (actual !== m[1]) throw new Error("dictation.errorBin");
    }
    verifiedBin = true;
  }

  // Téléchargement : appelé SEULEMENT après le « oui » du joueur (voir main.js). Reprise si coupé, SHA256 vérifié.
  function download(onProgress = () => {}) {
    if (downloading) return downloading.promise;
    fs.mkdirSync(dataDir, { recursive: true });
    let aborted = false;
    let currentReq = null;
    const state = { abort: () => { aborted = true; if (currentReq) currentReq.destroy(); } };
    state.promise = (async () => {
      try {
        let have = 0;
        try { have = fs.statSync(partPath).size; } catch (e) { have = 0; }
        if (have > MODEL.size) { fs.rmSync(partPath, { force: true }); have = 0; }
        if (have < MODEL.size) {
          await new Promise((resolve, reject) => {
            const fetch = (url, redirects) => {
              let u;
              try { u = new URL(url); } catch (e) { return reject(new Error("dictation.errorDownload")); }
              if (u.protocol !== "https:" || !allowedHost(u.hostname)) return reject(new Error("dictation.errorHost"));
              const headers = { "User-Agent": "BillySquad" };
              if (have > 0) headers.Range = "bytes=" + have + "-";
              currentReq = get(u, { headers }, (res) => {
                if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
                  res.resume();
                  if (redirects >= MAX_REDIRECTS) return reject(new Error("dictation.errorDownload"));
                  return fetch(new URL(res.headers.location, u).toString(), redirects + 1);
                }
                const resumed = res.statusCode === 206;
                if (res.statusCode !== 200 && !resumed) { res.resume(); return reject(new Error("dictation.errorDownload")); }
                const out = fs.createWriteStream(partPath, { flags: resumed ? "a" : "w" });
                let done = resumed ? have : 0;
                let last = 0;
                res.on("data", (d) => {
                  done += d.length;
                  const now = Date.now();
                  if (now - last > 250) { last = now; onProgress({ done, total: MODEL.size }); }
                });
                res.on("error", reject);
                res.pipe(out);
                out.on("error", reject);
                out.on("finish", resolve);
              });
              currentReq.on("error", reject);
              currentReq.setTimeout(60000, () => currentReq.destroy(new Error("dictation.errorDownload")));
            };
            fetch(MODEL.url, 0);
          });
        }
        if (aborted) throw new Error("dictation.cancelled");
        const size = fs.statSync(partPath).size;
        if (size !== MODEL.size) { throw new Error("dictation.errorDownload"); } // coupé : le .part reste pour reprendre
        onProgress({ done: size, total: MODEL.size, verifying: true });
        const actual = await sha256File(partPath);
        if (actual !== MODEL.sha256) { fs.rmSync(partPath, { force: true }); throw new Error("dictation.errorSha"); }
        fs.renameSync(partPath, modelPath);
        return status();
      } catch (e) {
        if (aborted && e.message !== "dictation.cancelled") throw new Error("dictation.cancelled");
        throw e;
      } finally { downloading = null; }
    })();
    downloading = state;
    return state.promise;
  }
  function cancel() { if (downloading) downloading.abort(); }
  function remove() {
    if (downloading || busy) throw new Error("dictation.errorBusy");
    fs.rmSync(modelPath, { force: true });
    fs.rmSync(partPath, { force: true });
    return status();
  }

  // pcm : Buffer 16 bits signés, 16 kHz, mono. Retourne le texte (chaîne vide si silence).
  async function transcribe(pcm, { language = "auto", threads = 8 } = {}) {
    if (!supported()) throw new Error("dictation.errorUnsupported");
    if (!modelPresent()) throw new Error("dictation.errorNoModel");
    if (!Buffer.isBuffer(pcm) || pcm.length < 2 || pcm.length % 2) throw new Error("dictation.errorAudio");
    if (pcm.length > MAX_SECONDS * SAMPLE_RATE * 2) throw new Error("dictation.errorTooLong");
    if (busy) throw new Error("dictation.errorBusy");
    busy = true;
    try {
      if (pcm.length < SAMPLE_RATE * 0.3 * 2 || rms(pcm) < 0.003) return ""; // trop court ou silence
      await verifyBin();
      const lang = /^[a-z]{2}$|^auto$/.test(language) ? language : "auto";
      const args = ["-m", modelPath, "-f", "-", "-l", lang, "-t", String(Math.max(1, Math.min(16, threads | 0))), "-nt", "-np", "-otxt", "-of", "-"];
      const out = await new Promise((resolve, reject) => {
        const child = spawn(binPath(), args, { cwd: binDir, windowsHide: true, stdio: ["pipe", "pipe", "ignore"], env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } });
        if (onSpawn) onSpawn(child);
        let text = "";
        const timer = setTimeout(() => { child.kill(); reject(new Error("dictation.errorTimeout")); }, TIMEOUT_MS);
        child.stdout.on("data", (d) => { text += d; });
        child.on("error", () => { clearTimeout(timer); reject(new Error("dictation.errorBin")); });
        child.on("close", (code) => { clearTimeout(timer); code === 0 ? resolve(text) : reject(new Error("dictation.errorRun")); });
        child.stdin.on("error", () => {});
        child.stdin.end(wavFromPcm16(pcm));
      });
      return cleanText(out);
    } finally { busy = false; }
  }

  return { status, download, cancel, remove, transcribe, MODEL };
}

module.exports = { createDictation, MODEL, wavFromPcm16, cleanText, allowedHost, MAX_SECONDS };
