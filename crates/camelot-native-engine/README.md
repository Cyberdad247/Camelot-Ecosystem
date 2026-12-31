# Native engine

Runs a small language model on your own computer: [llama.cpp](https://github.com/ggml-org/llama.cpp)
in C++, on the GPU through Vulkan. Bifrost sends it chat, classify, extract,
summarize and plan requests, and uses 9router when it is off.

| Fixed by hash | Version |
| --- | --- |
| llama.cpp | v1.2.0 (`7b923e60af99`) |
| Model | SmolLM3 3B, 4-bit, 1.9 GB, Apache-2.0 |

The server listens on `127.0.0.1` only and needs a key. It refuses to start if
the model file has changed.

## Set up on Windows

You need Git, CMake, Python 3 (only to compile), Visual Studio Build Tools with
C++, and the [Vulkan SDK](https://vulkan.lunarg.com/sdk/home). In PowerShell,
from the repository folder:

```powershell
cargo build --release -p camelot-native-engine
$engine = ".\target\release\camelot-native-engine.exe"
& $engine build   # compiles llama.cpp
& $engine fetch   # downloads the model
& $engine serve   # leave this window open
```

`serve` prints where the key file is. In `apps/bifrost/.env`, set:

```
LLAMA_SERVER_URL=http://127.0.0.1:8101
LLAMA_SERVER_API_KEY=<the text in the key file>
```

Bifrost must run on the same computer.

## Compare with Ollama

Give Ollama the same model file, so only the engines differ. The file is
`SmolLM3-Q4_K_M.gguf`, in the folder that `serve` prints.

```powershell
"FROM $env:LOCALAPPDATA\camelot-native-engine\SmolLM3-Q4_K_M.gguf" | Set-Content Modelfile
ollama create smollm3-bench -f Modelfile
& $engine bench --ollama-model smollm3-bench
```

Keep Ollama until the native engine is faster on your GPU.

## Limits

- `serve --help` lists the settings. The defaults are 8,192 tokens of context,
  one request at a time, and 256 MiB for reusing earlier prompts.
- With those defaults it used 2.9 GB of memory on a processor.
- llama.cpp puts as much of the model on the GPU as fits. `--gpu-layers 0` uses
  only the processor.
- Requests marked local-only never leave this computer. If the engine is off,
  they fail instead of going to 9router.
- Code and review requests always go to 9router, because this model is too small.
