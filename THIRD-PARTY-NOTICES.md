# Third-party notices

This inventory lists the 22 production package installations used by Billy Squad, including transitive dependencies.
Versions and package locations are checked against `app/package-lock.json`. License identifiers come from the corresponding installed `app/node_modules/**/package.json` files.

Regenerate from the repository root after installing the locked dependencies in `app`:

```sh
npm --prefix app ci --ignore-scripts
node tools/generate-third-party-notices.mjs
```

## License review

All listed license identifiers are recognized permissive licenses. No GPL, AGPL or unknown license identifier was found.

## Production dependencies

| Package | Version | License | Installed location (under `app/`) | Review |
| --- | --- | --- | --- | --- |
| @xterm/addon-fit | 0.11.0 | MIT | node_modules/@xterm/addon-fit | Permissive |
| @xterm/headless | 6.0.0 | MIT | node_modules/@xterm/headless | Permissive |
| @xterm/xterm | 6.0.0 | MIT | node_modules/@xterm/xterm | Permissive |
| argparse | 2.0.1 | Python-2.0 | node_modules/argparse | Permissive |
| builder-util-runtime | 9.7.0 | MIT | node_modules/builder-util-runtime | Permissive |
| debug | 4.4.3 | MIT | node_modules/debug | Permissive |
| electron-updater | 6.8.11 | MIT | node_modules/electron-updater | Permissive |
| semver | 7.7.4 | ISC | node_modules/electron-updater/node_modules/semver | Permissive |
| fs-extra | 10.1.0 | MIT | node_modules/fs-extra | Permissive |
| graceful-fs | 4.2.12 | BlueOak-1.0.0 | node_modules/graceful-fs | Permissive |
| js-yaml | 4.3.3 | MIT | node_modules/js-yaml | Permissive |
| jsonfile | 6.2.1 | MIT | node_modules/jsonfile | Permissive |
| lazy-val | 1.0.5 | MIT | node_modules/lazy-val | Permissive |
| lodash.escaperegexp | 4.1.2 | MIT | node_modules/lodash.escaperegexp | Permissive |
| lodash.isequal | 4.5.0 | MIT | node_modules/lodash.isequal | Permissive |
| ms | 2.1.3 | MIT | node_modules/ms | Permissive |
| node-addon-api | 7.1.1 | MIT | node_modules/node-addon-api | Permissive |
| node-pty | 1.1.0 | MIT | node_modules/node-pty | Permissive |
| sax | 1.8.1 | BlueOak-1.0.0 | node_modules/sax | Permissive |
| semver | 7.8.6 | ISC | node_modules/semver | Permissive |
| tiny-typed-emitter | 2.1.0 | MIT | node_modules/tiny-typed-emitter | Permissive |
| universalify | 2.0.1 | MIT | node_modules/universalify | Permissive |

## Bundled binaries and downloaded models (not npm)

| Component | Version | License | Where | Notes |
| --- | --- | --- | --- | --- |
| whisper.cpp (`whisper-cli.exe` + ggml DLLs) | release b5907 | MIT | `app/vendor/whisper/win-x64`, shipped in the Windows build as `resources/whisper` | Official ggml-org release `whisper-bin-x64.zip` (SHA256 `ecca07b2…582b`); license text in `LICENSE-whisper.cpp.txt` |
| Whisper large-v3-turbo (`ggml-large-v3-turbo.bin`, fp16) | - | MIT (OpenAI Whisper) | Not shipped: downloaded only after the user confirms, from `huggingface.co/ggerganov/whisper.cpp` | SHA256 `1fc70f77…2bc69` checked after download |
| whisper.cpp CUDA build (`whisper-cli.exe` + ggml/CUDA DLLs) | release b5907 | MIT (whisper.cpp) + NVIDIA CUDA Toolkit EULA (cudart, cublas, nvrtc DLLs; https://docs.nvidia.com/cuda/eula/) | Not shipped: optional download after the user confirms, from `github.com/ggml-org/whisper.cpp` (zip, 735,571,214 bytes) | SHA256 `34f872ce…6039` checked after download; only `whisper-cli.exe` and `.dll` files are extracted |
