#!/usr/bin/env bash
# Henter stemme-modellen og skrifttyperne én gang (caches i GitHub Actions)
set -e
cd "$(dirname "$0")" && mkdir -p models && cd models
get() { [ -s "$1" ] || curl -sSL --retry 3 -o "$1" "$2"; }
get kokoro.onnx https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.int8.onnx
get voices.bin https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin
get Anton.ttf https://raw.githubusercontent.com/google/fonts/main/ofl/anton/Anton-Regular.ttf
get Inter.ttf "https://raw.githubusercontent.com/google/fonts/main/ofl/inter/Inter%5Bopsz%2Cwght%5D.ttf"
