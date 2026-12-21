// Dictée vocale locale : whisper.cpp (programme livré avec l'app) + modèle large-v3-turbo (téléchargé après un « oui »).
// Aucun audio ni texte ne quitte le PC : la transcription est un processus enfant local, l'audio passe par son entrée standard
// (rien n'est écrit sur disque). Le SEUL accès réseau de ce module est download(), appelé après confirmation du joueur.
"use strict";
const fs = require("fs");
const path = require("path");
const https = require("https");
const crypto = require("crypto");
const zlib = require("zlib");
const { pipeline } = require("stream/promises");
const { Transform, PassThrough } = require("stream");
const { spawn: nodeSpawn, execFile } = require("child_process");

const MODEL = {
  file: "ggml-large-v3-turbo.bin",
  url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin",
  origin: "huggingface.co/ggerganov/whisper.cpp",
  size: 1624555275, // octets (fp16)
  sha256: "1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69",
  license: "MIT (OpenAI Whisper)",
};
// Accélération NVIDIA (optionnelle, Windows x64) : whisper.cpp compilé CUDA, même version que le programme CPU embarqué.
// Téléchargée SEULEMENT après un « oui » (main.js). Les DLL CUDA (cudart, cublas) sont sous licence NVIDIA, pas MIT.
const CUDA = {
  version: "b5907",
  file: "whisper-bin-win-cuda-12.4.0-x64.zip",
  url: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-win-cuda-12.4.0-x64.zip",
  origin: "github.com/ggml-org/whisper.cpp (release b5907)",
  size: 735571214,
  sha256: "34f872ce724ca1ff0a4afca481853e5ee74250f8cb22153e499f953562846039",
  license: "MIT (whisper.cpp) + licence NVIDIA CUDA Toolkit EULA pour les DLL cudart/cublas (https://docs.nvidia.com/cuda/eula/)",
  minDriver: 551.61, // CUDA 12.4
  minVramMiB: 4000,
  maxUnpacked: 2 * 1024 * 1024 * 1024, // garde-fou anti « zip bomb » (réel : ~1,3 Go)
  dir: "cuda-b5907",
};
const CUDA_TIMEOUT_MS = 90 * 1000;
const MAX_SECONDS = 120; // une dictée plus longue est refusée (mémoire, temps de calcul)
const SAMPLE_RATE = 16000;
const TIMEOUT_MS = 180 * 1000;
const MAX_REDIRECTS = 5;

// Seuls ces hôtes sont acceptés pour le téléchargement (y compris après redirection).
function allowedHost(host) {
  return host === "huggingface.co" || host.endsWith(".huggingface.co") || host === "hf.co" || host.endsWith(".hf.co");
}
// Accélération NVIDIA : GitHub (ggml-org) et son stockage de releases (redirection).
function allowedCudaHost(host) {
  return host === "github.com" || host.endsWith(".githubusercontent.com");
}

// --- Lecture / extraction de zip (sans dépendance) : liste blanche de noms, anti zip-slip, plafond de taille -------------
async function listZip(file) {
  const fd = await fs.promises.open(file, "r");
  try {
    const { size } = await fd.stat();
    const tailLen = Math.min(size, 65557);
    const tail = Buffer.alloc(tailLen);
    await fd.read(tail, 0, tailLen, size - tailLen);
    const e = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (e < 0 || e + 22 > tail.length) throw new Error("dictation.errorBin");
    const count = tail.readUInt16LE(e + 10), cdSize = tail.readUInt32LE(e + 12), cdOff = tail.readUInt32LE(e + 16);
    if (count === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff || cdOff + cdSize > size || cdSize > 16 * 1024 * 1024) throw new Error("dictation.errorBin"); // pas de zip64
    const cd = Buffer.alloc(cdSize);
    await fd.read(cd, 0, cdSize, cdOff);
    const entries = [];
    let p = 0;
    for (let i = 0; i < count; i++) {
      if (p + 46 > cd.length || cd.readUInt32LE(p) !== 0x02014b50) throw new Error("dictation.errorBin");
      const nl = cd.readUInt16LE(p + 28), el = cd.readUInt16LE(p + 30), cl = cd.readUInt16LE(p + 32);
      if (p + 46 + nl > cd.length) throw new Error("dictation.errorBin");
      entries.push({
        flags: cd.readUInt16LE(p + 8), method: cd.readUInt16LE(p + 10), csize: cd.readUInt32LE(p + 20), usize: cd.readUInt32LE(p + 24),
        offset: cd.readUInt32LE(p + 42), name: cd.toString("utf8", p + 46, p + 46 + nl),
      });
      p += 46 + nl + el + cl;
    }
    return { entries, size };
  } finally { await fd.close(); }
}
// Un nom piégé (.., chemin absolu, lecteur, \, flux alternatif) fait refuser TOUTE l'archive.
function unsafeZipName(name) { return !name || /(^|\/)\.\.(\/|$)|^\/|^[A-Za-z]:|[\\:\0]/.test(name); }
// Choisit les fichiers à extraire (aplatis : le nom de fichier seul est utilisé, jamais le chemin de l'archive).
function pickZipEntries(entries, accept, maxTotal) {
  const picked = new Map();
  let total = 0;
  for (const en of entries) {
    if (unsafeZipName(en.name)) throw new Error("dictation.errorBin");
    if (en.name.endsWith("/")) continue;
    const base = en.name.split("/").pop();
    if (!accept(base)) continue;
    if (picked.has(base) || (en.flags & 1) || (en.method !== 0 && en.method !== 8)) throw new Error("dictation.errorBin");
    total += en.usize;
    if (total > maxTotal) throw new Error("dictation.errorBin");
    picked.set(base, en);
  }
  return { picked, total };
}
async function extractZipEntries(zipPath, destDir, picked, archiveSize) {
  fs.mkdirSync(destDir, { recursive: true });
  const fd = await fs.promises.open(zipPath, "r");
  try {
    for (const [base, en] of picked) {
      const lh = Buffer.alloc(30);
      await fd.read(lh, 0, 30, en.offset);
      if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error("dictation.errorBin");
      const start = en.offset + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
      if (start + en.csize > archiveSize) throw new Error("dictation.errorBin");
      let written = 0;
      const cap = new Transform({ transform(chunk, _e, cb) { written += chunk.length; if (written > en.usize) return cb(new Error("dictation.errorBin")); cb(null, chunk); } });
      const src = fs.createReadStream(zipPath, { start, end: start + en.csize - 1 });
      await pipeline(src, en.method === 8 ? zlib.createInflateRaw() : new PassThrough(), cap, fs.createWriteStream(path.join(destDir, base)));
      if (written !== en.usize) throw new Error("dictation.errorBin");
    }
  } finally { await fd.close(); }
}

// Carte NVIDIA : nvidia-smi (livré avec le pilote). Retourne null si absent.
function defaultDetectGpu(platform = process.platform) {
  if (platform !== "win32") return Promise.resolve(null);
  const root = process.env.SystemRoot || "C:\\Windows";
  const candidates = [path.join(root, "System32", "nvidia-smi.exe"), path.join(process.env.ProgramFiles || "C:\\Program Files", "NVIDIA Corporation", "NVSMI", "nvidia-smi.exe")];
  const exe = candidates.find((c) => fs.existsSync(c));
  if (!exe) return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile(exe, ["--query-gpu=name,driver_version,memory.total", "--format=csv,noheader,nounits"], { timeout: 8000, windowsHide: true }, (err, out) => {
      if (err) return resolve(null);
      const line = String(out).split(/\r?\n/).find(Boolean);
      const m = line && /^(.+?),\s*([\d.]+),\s*(\d+)/.exec(line);
      resolve(m ? { name: m[1].trim(), driver: m[2], vramMiB: parseInt(m[3], 10) } : null);
    });
  });
}

// Autres cartes (AMD / Intel) : seulement pour informer. Aucune accélération n'existe pour elles : la version CPU est utilisée.
function classifyOtherGpu(names) {
  for (const raw of names || []) {
    const name = String(raw || "").trim();
    if (/\b(AMD|ATI|Radeon)\b/i.test(name)) return { name, vendor: "amd" };
    if (/\bIntel\b/i.test(name)) return { name, vendor: "intel" };
  }
  return null;
}
function defaultDetectOtherGpu(platform = process.platform) {
  if (platform !== "win32") return Promise.resolve([]);
  const root = process.env.SystemRoot || "C:\\Windows";
  const ps = path.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  if (!fs.existsSync(ps)) return Promise.resolve([]);
  return new Promise((resolve) => {
    execFile(ps, ["-NoProfile", "-NonInteractive", "-Command", "(Get-CimInstance Win32_VideoController).Name"], { timeout: 8000, windowsHide: true }, (err, out) => {
      resolve(err ? [] : String(out).split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
    });
  });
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

// dataDir : dossier où vivent le modèle et l'accélération NVIDIA. binDir : programme whisper.cpp CPU (null = non supporté).
function createDictation({ dataDir, binDir, platform = process.platform, arch = process.arch, spawn = nodeSpawn, get = https.get, onSpawn = null, detectGpu = defaultDetectGpu, detectOtherGpu = defaultDetectOtherGpu, onNotice = () => {}, cuda: cu = CUDA }) {
  const modelPath = path.join(dataDir, MODEL.file);
  const partPath = modelPath + ".part";
  const cudaDir = path.join(dataDir, cu.dir);
  const cudaTmp = cudaDir + ".tmp";
  const cudaZip = path.join(dataDir, cu.file);
  const cudaZipPart = cudaZip + ".part";
  const statePath = path.join(dataDir, "cuda-state.json");
  const exeName = platform === "win32" ? "whisper-cli.exe" : "whisper-cli";
  let verifiedBin = false;
  let verifiedCuda = false;
  let busy = false;
  let downloading = null; // { kind, abort, promise }
  let gpu = null;
  let lastEngine = "";

  function binPath() { return binDir ? path.join(binDir, exeName) : null; }
  function supported() { return !!binDir && platform === "win32" && fs.existsSync(binPath()); }
  function modelPresent() {
    try { return fs.statSync(modelPath).size === MODEL.size; } catch (e) { return false; }
  }

  // --- état de l'accélération NVIDIA (préférence « forcer CPU », échec mémorisé) ---
  function readState() {
    try { const o = JSON.parse(fs.readFileSync(statePath, "utf8")); return { forceCpu: !!o.forceCpu, failed: o.failed && typeof o.failed === "object" ? o.failed : null }; } catch (e) { return { forceCpu: false, failed: null }; }
  }
  function writeState(st) { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(statePath, JSON.stringify(st)); }
  function cudaInstalled() { return fs.existsSync(path.join(cudaDir, exeName)) && fs.existsSync(path.join(cudaDir, "SHA256SUMS")); }
  // Raison pour laquelle la carte ne convient pas (null = convient).
  function gpuBlock() {
    if (platform !== "win32" || arch !== "x64") return "platform";
    if (!gpu) return "nogpu";
    if (!(parseFloat(gpu.driver) >= cu.minDriver)) return "driver";
    if (!(gpu.vramMiB >= cu.minVramMiB)) return "vram";
    return null;
  }
  let otherGpu = null; // carte AMD/Intel détectée sans carte NVIDIA : information seulement
  function cudaActive() {
    const st = readState();
    // un échec mémorisé ne vaut que pour le même pilote : un pilote mis à jour redonne sa chance au GPU
    const failed = st.failed && gpu && st.failed.driver === gpu.driver ? st.failed : null;
    return !st.forceCpu && !failed && !gpuBlock() && cudaInstalled();
  }
  async function refresh() {
    try { gpu = await detectGpu(platform); } catch (e) { gpu = null; }
    otherGpu = null;
    if (!gpu) { try { otherGpu = classifyOtherGpu(await detectOtherGpu(platform)); } catch (e) { otherGpu = null; } }
    return status();
  }
  function status() {
    const st = readState();
    const failed = st.failed && gpu && st.failed.driver === gpu.driver ? st.failed : null;
    return {
      supported: supported(), modelPresent: modelPresent(), downloading: !!downloading, busy, engine: lastEngine,
      model: { file: MODEL.file, size: MODEL.size, sha256: MODEL.sha256, origin: MODEL.origin, license: MODEL.license, url: MODEL.url, dir: dataDir },
      otherGpu, // { name, vendor } ou null : pas d'accélération pour cette carte, CPU utilisé
      cuda: {
        block: gpuBlock(), gpu, installed: cudaInstalled(), active: cudaActive(), forceCpu: st.forceCpu, failed: failed ? failed.reason : null,
        downloading: !!downloading && downloading.kind === "cuda",
        info: { version: cu.version, file: cu.file, size: cu.size, sha256: cu.sha256, origin: cu.origin, license: cu.license, url: cu.url, dir: cudaDir },
      },
    };
  }

  // Un dossier de programme doit être exactement celui qui a été vérifié (empreintes dans SHA256SUMS).
  async function verifyDir(dir) {
    const sums = fs.readFileSync(path.join(dir, "SHA256SUMS"), "utf8").split(/\r?\n/).filter(Boolean);
    if (!sums.length) throw new Error("dictation.errorBin");
    for (const line of sums) {
      const m = /^([0-9a-f]{64})\s+([\w.-]+)$/.exec(line);
      if (!m) throw new Error("dictation.errorBin");
      let actual;
      try { actual = await sha256File(path.join(dir, m[2])); } catch (e) { throw new Error("dictation.errorBin"); }
      if (actual !== m[1]) throw new Error("dictation.errorBin");
    }
  }
  async function verifyBin() { if (verifiedBin) return; await verifyDir(binDir); verifiedBin = true; }
  async function verifyCuda() { if (verifiedCuda) return; await verifyDir(cudaDir); verifiedCuda = true; }

  function freeBytes(dir) { try { const s = fs.statfsSync(dir); return s.bavail * s.bsize; } catch (e) { return Infinity; } }

  // Téléchargement générique : reprise si coupé, taille et SHA256 vérifiés, hôtes limités (y compris après redirection).
  function startDownload(kind, spec, onProgress, finish) {
    if (downloading) { if (downloading.kind === kind) return downloading.promise; return Promise.reject(new Error("dictation.errorBusy")); }
    fs.mkdirSync(dataDir, { recursive: true });
    let aborted = false;
    let currentReq = null;
    const state = { kind, abort: () => { aborted = true; if (currentReq) currentReq.destroy(); } };
    state.promise = (async () => {
      try {
        let have = 0;
        try { have = fs.statSync(spec.part).size; } catch (e) { have = 0; }
        if (have > spec.size) { fs.rmSync(spec.part, { force: true }); have = 0; }
        if (have < spec.size) {
          if (freeBytes(dataDir) < spec.needFree - have) throw new Error("dictation.errorDisk");
          await new Promise((resolve, reject) => {
            const fetch = (url, redirects) => {
              let u;
              try { u = new URL(url); } catch (e) { return reject(new Error("dictation.errorDownload")); }
              if (u.protocol !== "https:" || !spec.hostOk(u.hostname)) return reject(new Error("dictation.errorHost"));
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
                const out = fs.createWriteStream(spec.part, { flags: resumed ? "a" : "w" });
                let done = resumed ? have : 0;
                let last = 0;
                res.on("data", (d) => {
                  done += d.length;
                  const now = Date.now();
                  if (now - last > 250) { last = now; onProgress({ done, total: spec.size }); }
                });
                res.on("error", reject);
                res.pipe(out);
                out.on("error", reject);
                out.on("finish", resolve);
              });
              currentReq.on("error", reject);
              currentReq.setTimeout(60000, () => currentReq.destroy(new Error("dictation.errorDownload")));
            };
            fetch(spec.url, 0);
          });
        }
        if (aborted) throw new Error("dictation.cancelled");
        const size = fs.statSync(spec.part).size;
        if (size !== spec.size) { throw new Error("dictation.errorDownload"); } // coupé : le .part reste pour reprendre
        onProgress({ done: size, total: spec.size, verifying: true });
        const actual = await sha256File(spec.part);
        if (actual !== spec.sha256) { fs.rmSync(spec.part, { force: true }); throw new Error("dictation.errorSha"); }
        await finish(onProgress);
        return status();
      } catch (e) {
        if (aborted && e.message !== "dictation.cancelled") throw new Error("dictation.cancelled");
        throw e;
      } finally { downloading = null; }
    })();
    downloading = state;
    return state.promise;
  }

  // Téléchargement du modèle : appelé SEULEMENT après le « oui » du joueur (voir main.js).
  function download(onProgress = () => {}) {
    return startDownload("model", { url: MODEL.url, part: partPath, size: MODEL.size, sha256: MODEL.sha256, hostOk: allowedHost, needFree: MODEL.size + 100 * 1048576 }, onProgress,
      async () => { fs.renameSync(partPath, modelPath); });
  }

  // Téléchargement de l'accélération NVIDIA : appelé SEULEMENT après le « oui » du joueur (voir main.js).
  function downloadCuda(onProgress = () => {}) {
    if (gpuBlock()) return Promise.reject(new Error("dictation.errorCudaGpu"));
    if (busy) return Promise.reject(new Error("dictation.errorBusy"));
    return startDownload("cuda", { url: cu.url, part: cudaZipPart, size: cu.size, sha256: cu.sha256, hostOk: allowedCudaHost, needFree: cu.size + cu.maxUnpacked }, onProgress, async (progress) => {
      progress({ done: cu.size, total: cu.size, unpacking: true });
      fs.renameSync(cudaZipPart, cudaZip);
      try {
        const { entries, size } = await listZip(cudaZip);
        const { picked, total } = pickZipEntries(entries, (b) => /^[\w.-]+$/.test(b) && (b === exeName || /\.dll$/i.test(b)), cu.maxUnpacked);
        if (!picked.has(exeName)) throw new Error("dictation.errorBin");
        if (freeBytes(dataDir) < total + 50 * 1048576) throw new Error("dictation.errorDisk");
        fs.rmSync(cudaTmp, { recursive: true, force: true });
        await extractZipEntries(cudaZip, cudaTmp, picked, size);
        const lines = [];
        for (const name of [...picked.keys()].sort()) lines.push((await sha256File(path.join(cudaTmp, name))) + "  " + name);
        fs.writeFileSync(path.join(cudaTmp, "SHA256SUMS"), lines.join("\n") + "\n");
        fs.rmSync(cudaDir, { recursive: true, force: true });
        fs.renameSync(cudaTmp, cudaDir);
        verifiedCuda = false;
        const st = readState(); writeState({ forceCpu: st.forceCpu, failed: null }); // une (ré)installation redonne sa chance au GPU
      } catch (e) {
        fs.rmSync(cudaTmp, { recursive: true, force: true });
        throw e;
      } finally { fs.rmSync(cudaZip, { force: true }); fs.rmSync(cudaZipPart, { force: true }); }
    });
  }
  function cancel() { if (downloading) downloading.abort(); }
  function remove() {
    if (downloading || busy) throw new Error("dictation.errorBusy");
    fs.rmSync(modelPath, { force: true });
    fs.rmSync(partPath, { force: true });
    return status();
  }
  function removeCuda() {
    if (downloading || busy) throw new Error("dictation.errorBusy");
    for (const p of [cudaDir, cudaTmp]) fs.rmSync(p, { recursive: true, force: true });
    for (const p of [cudaZip, cudaZipPart]) fs.rmSync(p, { force: true });
    verifiedCuda = false;
    const st = readState(); writeState({ forceCpu: st.forceCpu, failed: null });
    return status();
  }
  // « Forcer la version CPU » : préférence du joueur. La décocher efface aussi un échec mémorisé (nouvel essai du GPU).
  function setForceCpu(on) {
    writeState({ forceCpu: !!on, failed: on ? readState().failed : null });
    return status();
  }

  // Lance whisper-cli (CPU ou CUDA) ; l'audio passe par l'entrée standard. Rejette avec .detail = fin de stderr.
  function runWhisper(exe, cwd, args, wav, timeoutMs) {
    return new Promise((resolve, reject) => {
      const child = spawn(exe, args, { cwd, windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } });
      if (onSpawn) onSpawn(child);
      let text = "";
      let errTail = "";
      const fail = (code, detail) => { const e = new Error(code); e.detail = detail || errTail.trim().split(/\r?\n/).filter(Boolean).slice(-1)[0] || ""; reject(e); };
      const timer = setTimeout(() => { child.kill(); fail("dictation.errorTimeout", "timeout"); }, timeoutMs);
      child.stdout.on("data", (d) => { text += d; });
      if (child.stderr) child.stderr.on("data", (d) => { errTail = (errTail + d).slice(-2000); });
      child.on("error", () => { clearTimeout(timer); fail("dictation.errorBin"); });
      child.on("close", (code) => { clearTimeout(timer); code === 0 ? resolve(text) : fail("dictation.errorRun"); });
      child.stdin.on("error", () => {});
      child.stdin.end(wav);
    });
  }

  // pcm : Buffer 16 bits signés, 16 kHz, mono. Retourne le texte (chaîne vide si silence).
  async function transcribe(pcm, { language = "auto", threads = 8 } = {}) {
    if (!supported()) throw new Error("dictation.errorUnsupported");
    if (!modelPresent()) throw new Error("dictation.errorNoModel");
    if (!Buffer.isBuffer(pcm) || pcm.length < 2 || pcm.length % 2) throw new Error("dictation.errorAudio");
    if (pcm.length > MAX_SECONDS * SAMPLE_RATE * 2) throw new Error("dictation.errorTooLong");
    if (busy || (downloading && downloading.kind === "cuda")) throw new Error("dictation.errorBusy");
    busy = true;
    try {
      if (pcm.length < SAMPLE_RATE * 0.3 * 2 || rms(pcm) < 0.003) return ""; // trop court ou silence
      const lang = /^[a-z]{2}$|^auto$/.test(language) ? language : "auto";
      const args = ["-m", modelPath, "-f", "-", "-l", lang, "-t", String(Math.max(1, Math.min(16, threads | 0))), "-nt", "-np", "-otxt", "-of", "-"];
      const wav = wavFromPcm16(pcm);
      let out;
      if (cudaActive()) {
        try {
          await verifyCuda();
          out = await runWhisper(path.join(cudaDir, exeName), cudaDir, args, wav, CUDA_TIMEOUT_MS);
          lastEngine = "cuda";
        } catch (e) {
          // repli automatique sur la version CPU embarquée : même audio, échec mémorisé pour ce pilote
          const reason = String(e.detail || e.message || "").slice(0, 160);
          verifiedCuda = false;
          try { writeState({ forceCpu: readState().forceCpu, failed: { reason, driver: gpu ? gpu.driver : "", at: Date.now() } }); } catch (e2) { /* disque */ }
          try { onNotice({ kind: "cudaFallback", reason }); } catch (e2) { /* affichage */ }
          out = undefined;
        }
      }
      if (out === undefined) {
        await verifyBin();
        out = await runWhisper(binPath(), binDir, args, wav, TIMEOUT_MS);
        lastEngine = "cpu";
      }
      return cleanText(out);
    } finally { busy = false; }
  }

  return { status, refresh, download, downloadCuda, cancel, remove, removeCuda, setForceCpu, transcribe, MODEL, CUDA: cu };
}

module.exports = { classifyOtherGpu, createDictation, MODEL, CUDA, wavFromPcm16, cleanText, allowedHost, allowedCudaHost, listZip, pickZipEntries, unsafeZipName, MAX_SECONDS };
