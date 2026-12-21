import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = path.join(root, "app");
const destination = path.join(root, "THIRD-PARTY-NOTICES.md");
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const pkg = readJson(path.join(app, "package.json"));
const lock = readJson(path.join(app, "package-lock.json"));

assert.ok(lock.lockfileVersion >= 2 && lock.packages, "A package-lock.json with a packages map is required.");
assert.deepEqual(lock.packages[""].dependencies, pkg.dependencies, "Install dependencies to synchronize package-lock.json.");

// npm marks entries reachable only through devDependencies with dev: true.
// Keep production entries at every depth, including separately installed versions.
const production = Object.entries(lock.packages)
  .filter(([location, entry]) => location && entry.dev !== true)
  .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);

// Unrecognized identifiers and compound license expressions need individual review.
const permissive = new Set([
  "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "BlueOak-1.0.0",
  "ISC", "MIT", "Python-2.0", "0BSD", "Unlicense", "Zlib",
]);

const packages = production.map(([location, entry]) => {
  const manifestPath = path.join(app, location, "package.json");
  assert.ok(fs.existsSync(manifestPath), `Missing ${location}/package.json. Run npm ci in app first.`);
  const manifest = readJson(manifestPath);
  assert.equal(manifest.version, entry.version, `Installed version does not match the lockfile: ${location}`);
  const license = typeof manifest.license === "string" && manifest.license.trim()
    ? manifest.license.trim() : "Unknown";
  return {
    name: manifest.name,
    version: manifest.version,
    license,
    location,
    review: !permissive.has(license),
  };
});

const escapeCell = (value) => String(value).replaceAll("|", "\\|").replace(/[\r\n]+/g, " ");
const review = packages.filter((entry) => entry.review);
const lines = [
  "# Third-party notices",
  "",
  `This inventory lists the ${packages.length} production package installations used by ${pkg.productName}, including transitive dependencies.`,
  "Versions and package locations are checked against `app/package-lock.json`. License identifiers come from the corresponding installed `app/node_modules/**/package.json` files.",
  "",
  "Regenerate from the repository root after installing the locked dependencies in `app`:",
  "",
  "```sh",
  "npm --prefix app ci --ignore-scripts",
  "node tools/generate-third-party-notices.mjs",
  "```",
  "",
  "## License review",
  "",
  review.length
    ? `${review.length} package installation(s) have non-permissive, unknown or unrecognized license metadata and require review.`
    : "All listed license identifiers are recognized permissive licenses. No GPL, AGPL or unknown license identifier was found.",
  "",
  ...review.map((entry) => `- ${entry.name}@${entry.version} (${entry.license}) — ${entry.location}`),
  ...(review.length ? [""] : []),
  "## Production dependencies",
  "",
  "| Package | Version | License | Installed location (under `app/`) | Review |",
  "| --- | --- | --- | --- | --- |",
  ...packages.map((entry) => `| ${[entry.name, entry.version, entry.license, entry.location, entry.review ? "Required" : "Permissive"].map(escapeCell).join(" | ")} |`),
  "",
  "## Bundled binaries and downloaded models (not npm)",
  "",
  "| Component | Version | License | Where | Notes |",
  "| --- | --- | --- | --- | --- |",
  "| whisper.cpp (`whisper-cli.exe` + ggml DLLs) | release b5907 | MIT | `app/vendor/whisper/win-x64`, shipped in the Windows build as `resources/whisper` | Official ggml-org release `whisper-bin-x64.zip` (SHA256 `ecca07b2…582b`); license text in `LICENSE-whisper.cpp.txt` |",
  "| Whisper large-v3-turbo (`ggml-large-v3-turbo.bin`, fp16) | - | MIT (OpenAI Whisper) | Not shipped: downloaded only after the user confirms, from `huggingface.co/ggerganov/whisper.cpp` | SHA256 `1fc70f77…2bc69` checked after download |",
  "| whisper.cpp CUDA build (`whisper-cli.exe` + ggml/CUDA DLLs) | release b5907 | MIT (whisper.cpp) + NVIDIA CUDA Toolkit EULA (cudart, cublas, nvrtc DLLs; https://docs.nvidia.com/cuda/eula/) | Not shipped: optional download after the user confirms, from `github.com/ggml-org/whisper.cpp` (zip, 735,571,214 bytes) | SHA256 `34f872ce…6039` checked after download; only `whisper-cli.exe` and `.dll` files are extracted |",
  "",
];

const output = lines.join("\n");
if (process.argv.includes("--check")) {
  assert.equal(fs.readFileSync(destination, "utf8"), output, "THIRD-PARTY-NOTICES.md is out of date.");
} else {
  fs.writeFileSync(destination, output, "utf8");
}
console.log(`${packages.length} production package installations checked, ${review.length} require license review.`);
