#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ "$(uname -s)" == "Darwin" ]]; then
  data_dir="${HOME}/Library/Application Support/helmdeck"
else
  data_dir="${XDG_CONFIG_HOME:-${HOME}/.config}/helmdeck"
fi
root="${DECK_BRIEFING_TTS_DIR:-${data_dir}/briefing-tts}"
voices="${root}/voices"
revision='c10ece1aade47bb51c153c893d14e5bf8e5b7117'

mkdir -p "$voices"
if command -v uv >/dev/null 2>&1; then
  uv venv --seed --allow-existing "${root}/venv"
  uv pip install --no-build --python "${root}/venv/bin/python" 'piper-tts==1.8.0'
else
  if [[ ! -x "${root}/venv/bin/python" ]]; then
    python3 -m venv "${root}/venv"
  fi
  "${root}/venv/bin/python" -m pip install --only-binary=:all: 'piper-tts==1.8.0'
fi

download_verified() {
  local relative="$1" expected="$2" destination="$3" actual temporary
  if [[ -f "$destination" ]]; then
    actual="$(shasum -a 256 "$destination" | awk '{print $1}')"
    if [[ "$actual" == "$expected" ]]; then return; fi
    echo "Existing file has unexpected checksum: $destination" >&2
    exit 1
  fi
  temporary="$(mktemp "${destination}.tmp.XXXXXX")"
  if ! curl -fsSL --retry 3 "https://huggingface.co/rhasspy/piper-voices/resolve/${revision}/${relative}" -o "$temporary"; then
    rm -f "$temporary"
    exit 1
  fi
  actual="$(shasum -a 256 "$temporary" | awk '{print $1}')"
  if [[ "$actual" != "$expected" ]]; then
    rm -f "$temporary"
    echo "Checksum mismatch for $relative" >&2
    exit 1
  fi
  mv "$temporary" "$destination"
}

download_verified 'en/en_US/john/medium/en_US-john-medium.onnx' '789c6c875726e627ddee93d51d8727859abe9c091c3d141591f4b83c2072e988' "${voices}/en_US-john-medium.onnx"
download_verified 'en/en_US/john/medium/en_US-john-medium.onnx.json' 'af60f177b6b550f3d7a302720c0fb89e7f94a82b5dca464775ef63b1c69ba09a' "${voices}/en_US-john-medium.onnx.json"
download_verified 'ru/ru_RU/irina/medium/ru_RU-irina-medium.onnx' '8ff38212d23da300bbe3705c645e6e5b9475f0bfde01558eb17813e22acaaaaa' "${voices}/ru_RU-irina-medium.onnx"
download_verified 'ru/ru_RU/irina/medium/ru_RU-irina-medium.onnx.json' 'c2ec28bb38e2b59e93b959b3e40348c1afebbd272f30fed5d41205d08e98a9d7' "${voices}/ru_RU-irina-medium.onnx.json"
download_verified 'uk/uk_UA/ukrainian_tts/medium/uk_UA-ukrainian_tts-medium.onnx' '7920419ac5f6fd8b6450520f24b52ed5a319cb53dd018fbcd71c9e079cbac84f' "${voices}/uk_UA-ukrainian_tts-medium.onnx"
download_verified 'uk/uk_UA/ukrainian_tts/medium/uk_UA-ukrainian_tts-medium.onnx.json' '4e96e72917ca9b94edc77d6ccfee03a73f450ba2fc1ca93c2e562bc014e5aa55' "${voices}/uk_UA-ukrainian_tts-medium.onnx.json"

echo "Local briefing voices installed in $voices"
