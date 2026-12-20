"""Render each slide's narration with one locally loaded Piper voice."""

import json
import os
from pathlib import Path
import sys
import wave

from piper import PiperVoice
from piper.config import SynthesisConfig


def main() -> None:
    model_path = Path(sys.argv[1])
    narrations = json.loads(Path(sys.argv[2]).read_text(encoding="utf-8"))
    output_dir = Path(sys.argv[3])
    synthesis_config = SynthesisConfig(length_scale=float(sys.argv[4]))
    voice = PiperVoice.load(model_path)
    durations = []

    for index, narration in enumerate(narrations):
        if not isinstance(narration, str) or not narration.strip():
            raise ValueError(f"Slide {index} has no narration")
        raw_path = output_dir / f"audio-{index}.raw.wav"
        final_path = output_dir / f"audio-{index}.wav"
        with wave.open(str(raw_path), "wb") as audio:
            voice.synthesize_wav(narration, audio, syn_config=synthesis_config)

        with wave.open(str(raw_path), "rb") as audio:
            channels = audio.getnchannels()
            sample_width = audio.getsampwidth()
            sample_rate = audio.getframerate()
            frames = audio.getnframes()
            if not frames or sample_rate <= 0:
                raise ValueError(f"Slide {index} produced no audio")
            samples = audio.readframes(frames)

        pause_frames = round(sample_rate * 0.9)
        with wave.open(str(final_path), "wb") as audio:
            audio.setnchannels(channels)
            audio.setsampwidth(sample_width)
            audio.setframerate(sample_rate)
            audio.writeframes(samples)
            audio.writeframes(bytes(pause_frames * channels * sample_width))
        raw_path.unlink()
        os.chmod(final_path, 0o600)
        durations.append((frames + pause_frames) / sample_rate)

    duration_path = output_dir / "durations.json"
    duration_path.write_text(json.dumps(durations), encoding="utf-8")
    os.chmod(duration_path, 0o600)


if __name__ == "__main__":
    main()
