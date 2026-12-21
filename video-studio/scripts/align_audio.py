#!/usr/bin/env python3
"""Verify single-pass Gemini TTS narration audio and extract exact phrase timestamps.

Uses Gemini 2.5 Flash audio inspection + ffmpeg silencedetect to:
  1. Verify exact spoken transcript (confirming zero leaked style prompts or mispronunciations)
  2. Extract exact timestamps for every scene beat & caption cue
  3. Write video-studio/audio/alignment.json
"""

from __future__ import annotations

import base64
import json
import os
import re
import subprocess
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NORM_WAV = ROOT / "audio" / "voiceover-16lufs.wav"
OUT_JSON = ROOT / "audio" / "alignment.json"
NARASI_PATH = ROOT / "narasi.txt"


def ffmpeg_silencedetect(wav_path: Path, noise_db: float = -34.0, min_dur: float = 0.20) -> list[dict]:
    res = subprocess.run(
        [
            "ffmpeg", "-hide_banner", "-i", str(wav_path),
            "-af", f"silencedetect=noise={noise_db}dB:d={min_dur}",
            "-f", "null", "-",
        ],
        capture_output=True, text=True, check=True,
    )
    out = []
    cur = {}
    for line in res.stderr.splitlines():
        ms = re.search(r"silence_start:\s*([0-9.]+)", line)
        me = re.search(r"silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)", line)
        if ms:
            cur = {"start": round(float(ms.group(1)), 3)}
        elif me and cur:
            cur["end"] = round(float(me.group(1)), 3)
            cur["duration"] = round(float(me.group(2)), 3)
            out.append(cur)
            cur = {}
    return out


def probe_duration(wav_path: Path) -> float:
    res = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nk=1:nw=1", str(wav_path)],
        capture_output=True, text=True, check=True,
    )
    return float(res.stdout.strip())


def gemini_align(wav_path: Path, script_text: str, silences: list[dict], duration: float) -> dict:
    # Encode compact MP3 for fast upload to Gemini 2.5 Flash
    tmp_mp3 = wav_path.with_suffix(".tmp.mp3")
    subprocess.run(
        ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(wav_path), "-b:a", "96k", str(tmp_mp3)],
        check=True,
    )
    b64 = base64.b64encode(tmp_mp3.read_bytes()).decode("ascii")
    tmp_mp3.unlink(missing_ok=True)

    api_key = os.environ.get("GEMINI_API_KEY") or os.environ.get("GEMINI_API_KEY_PERCUMA")
    if not api_key:
        raise RuntimeError("No GEMINI_API_KEY set")

    prompt = f"""Listen carefully to this Bahasa Melayu voiceover audio (total duration: {duration:.3f} seconds).

Reference script:
{script_text}

Detected silence intervals from ffmpeg (seconds):
{json.dumps(silences)}

Return ONLY valid JSON with this exact structure:
{{
  "heard_transcript": "<verbatim transcript of what is actually spoken in the audio>",
  "quality_notes": "<brief note on pronunciation of IDEAS WRT, TM Unifi, GN630V AX3000, OpenWrt, TP-Link, ASUS, SQM, DNS Director, WireGuard, ideaskuching.org/ideaswrt, tone consistency, and whether any extra prompt text was read aloud>",
  "extra_prompt_read_aloud": false,
  "tone_consistent": true,
  "beats": [
    {{
      "id": "hook",
      "start_sec": 0.0,
      "end_sec": 0.0,
      "text": "..."
    }}
  ],
  "captions": [
    {{
      "start_sec": 0.0,
      "end_sec": 0.0,
      "lines": ["line 1 (<=42 chars)", "optional line 2 (<=42 chars)"]
    }}
  ]
}}

Rules:
- Provide 6 beats matching the 6 paragraphs of the script (ids: hook, intro, stability, ui, features, cta).
- Provide 12-16 clean WebVTT caption cues covering the entire narration with exact timestamps (use the ffmpeg silence boundaries to snap start/end cleanly to 0.01s).
- In captions, write clean display spelling like "IDEAS WRT", "Skyworth GN630V AX3000", "ideaskuching.org/ideaswrt".
- Ensure cues never overlap and stay within [0.0, {duration:.2f}].
"""
    payload = {
        "contents": [
            {
                "parts": [
                    {"inlineData": {"mimeType": "audio/mpeg", "data": b64}},
                    {"text": prompt},
                ]
            }
        ],
        "generationConfig": {"responseMimeType": "application/json", "temperature": 0.1},
    }
    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key={api_key}"
    req = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"), headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as r:
        resp = json.loads(r.read().decode("utf-8"))
    txt = resp["candidates"][0]["content"]["parts"][0]["text"]
    return json.loads(txt)


def main() -> None:
    dur = probe_duration(NORM_WAV)
    silences = ffmpeg_silencedetect(NORM_WAV)
    script_text = NARASI_PATH.read_text(encoding="utf-8").strip()
    data = gemini_align(NORM_WAV, script_text, silences, dur)
    data["audio_duration_sec"] = round(dur, 4)
    data["silences_sec"] = silences
    OUT_JSON.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Alignment saved to {OUT_JSON}")
    print("Quality notes:", data.get("quality_notes"))
    print("Extra prompt read aloud:", data.get("extra_prompt_read_aloud"))
    print("Tone consistent:", data.get("tone_consistent"))
    print("Beats:")
    for b in data.get("beats", []):
        print(f"  [{b['id']:10s}] {b['start_sec']:6.2f}s -> {b['end_sec']:6.2f}s | {b['text'][:65]}")


if __name__ == "__main__":
    main()
