// Test réel Electron (manuel, hors npm test) : réglages Codex risqués dans Rôles, pilotés par le protocole de débogage.
// Usage : node test/manual/ui-rights.mjs <dossier app> <dossier données temp vide> <dossier projets temp>
// Attendu : annulation => select revient au défaut et rien d enregistré ; oui => enregistré.
import { spawn } from "node:child_process";
import fs from "node:fs";
const [,, app, data, root] = process.argv;
const exe = app + "/node_modules/electron/dist/electron.exe";
const p = spawn(exe, [app, "--remote-debugging-port=9333"], { env: { ...process.env, SQUAD2_DATA: data, SQUAD_ROOT: root }, stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 40; i++) { try { targets = await (await fetch("http://127.0.0.1:9333/json")).json(); if (targets.some((t) => t.type === "page")) break; } catch {} await sleep(500); }
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const waits = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (waits.has(d.id)) { waits.get(d.id)(d); waits.delete(d.id); } };
const cdp = (method, params = {}) => new Promise((res) => { const i = ++id; waits.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = (expr) => new Promise((res) => { const i = ++id; waits.set(i, res); ws.send(JSON.stringify({ id: i, method: "Runtime.evaluate", params: { expression: expr, awaitPromise: true, returnByValue: true } })); }).then((d) => d.result && d.result.result ? d.result.result.value ?? d.result.exceptionDetails : d);
await sleep(3000);
console.log("ready", await ev("!!window.squadReady"));
await ev("document.getElementById('roles-btn').click()");
await sleep(1500);
const sel = "document.querySelectorAll('#roles-table select[aria-label]')";
console.log("selects", await ev(`[...${sel}].map(s=>s.getAttribute('aria-label')).slice(0,8).join('|')`));
await ev("window.__log=[];const o=window.confirmStop;window.confirmStop=function(...a){window.__log.push('called');const p=o(...a);p.then(v=>window.__log.push('resolved '+v));return p};document.getElementById('confirm').addEventListener('close',()=>window.__log.push('close rv='+document.getElementById('confirm').returnValue));document.getElementById('confirm').addEventListener('cancel',()=>window.__log.push('cancel'));window.addEventListener('unhandledrejection',e=>window.__log.push('rej '+(e.reason&&e.reason.message)));1");
const cases = [["danger-full-access", "no"], ["never", "no"], ["danger-full-access", "yes"], ["never", "yes"], ["read-only", "-"]];
for (const [val, btn] of cases) {
  await ev(`(()=>{const s=[...document.querySelectorAll('#roles-table select')].find(x=>[...x.options].some(o=>o.value==='${val}'));window.__s=s;s.value='${val}';s.dispatchEvent(new Event('change'));})()`);
  await sleep(300);
  const open = await ev("document.getElementById('confirm').open");
  const during = await ev("window.__s.value||'(défaut)'");
  if (open) await ev(`[...document.querySelectorAll('#confirm button')].find(b=>b.value==='${btn}').click()`);
  await sleep(1000);
  const after = await ev(`(()=>{const s=[...document.querySelectorAll('#roles-table select')].find(x=>[...x.options].some(o=>o.value==='${val}'));return s.value||'(défaut)'})()`);
  const rights = fs.existsSync(data + "/settings.json") ? JSON.stringify(JSON.parse(fs.readFileSync(data + "/settings.json", "utf8")).codexRights) : "absent";
  console.log(val, btn, "dialog:", open, "pendant:", during, "après:", after, rights);
}
p.kill();
process.exit(0);
