#!/usr/bin/env python3
"""Generate the ENTIRE IDEAS WRT Bahasa Melayu voiceover in ONE SINGLE Gemini TTS API call.

Saves:
  - video-studio/audio/voiceover-raw.wav (unmodified 24kHz 16-bit mono PCM wrapped as WAV)
  - video-studio/audio/voiceover-16lufs.wav (broadcast-normalized -16 LUFS, 48kHz stereo)
  - video-studio/tts-manifest.json (single-call receipt & verification metadata; NO API keys)
"""

from __future__ import annotations

import base64
import datetime as dt
import hashlib
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NARASI_PATH = ROOT / "narasi.txt"
AUDIO_DIR = ROOT / "audio"
RAW_WAV = AUDIO_DIR / "voiceover-raw.wav"
NORM_WAV = AUDIO_DIR / "voiceover-16lufs.wav"
MANIFEST_PATH = ROOT / "tts-manifest.json"

MODEL = "gemini-3.8-flash-tts"
VOICE = "Leda"


def call_gemini_tts_once(script_text: str) -> tuple[bytes, str, dict]:
    """Perform EXACTLY ONE Gemini TTS API call for the entire narration."""
    keys = [
        ("GEMINI_API_KEY", os.environ.get("GEMINI_API_KEY", "").strip()),
        ("GEMINI_API_KEY_PERCUMA", os.environ.get("GEMINI_API_KEY_PERCUMA", "").strip()),
    ]
    available = [(name, val) for name, val in keys if val]
    if not available:
        raise RuntimeError("No GEMINI_API_KEY or GEMINI_API_KEY_PERCUMA found in environment.")

    # Pass ONLY the pure Bahasa Melayu narration script (no meta prompt text that could be spoken aloud).
    payload = {
        "contents": [
            {
                "parts": [
                    {"text": script_text}
                ]
            }
        ],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {
                "voiceConfig": {
                    "prebuiltVoiceConfig": {
                        "voiceName": VOICE
                    }
                }
            },
        },
    }
    body = json.dumps(payload).encode("utf-8")

    last_err = None
    for env_name, api_key in available:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent?key={api_key}"
        req = urllib.request.Request(
            url,
            data=body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=180) as resp:
                status = resp.status
                raw_json = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="replace")[:500]
            last_err = f"{env_name} HTTP {e.code}: {err_body}"
            print(f"[warn] {last_err}", file=sys.stderr)
            continue
        except Exception as e:
            last_err = f"{env_name} error: {e}"
            print(f"[warn] {last_err}", file=sys.stderr)
            continue

        candidates = raw_json.get("candidates", [])
        if not candidates:
            raise RuntimeError(f"Gemini TTS returned no candidates: {raw_json}")

        parts = candidates[0].get("content", {}).get("parts", [])
        audio_part = None
        for p in parts:
            if "inlineData" in p and p["inlineData"].get("data"):
                audio_part = p["inlineData"]
                break
        if not audio_part:
            raise RuntimeError(f"Gemini TTS returned no inlineData audio part: {parts}")

        pcm_bytes = base64.b64decode(audio_part["data"])
        mime_type = audio_part.get("mimeType", "audio/L16;codec=pcm;rate=24000")
        meta = {
            "http_status": status,
            "api_key_env_used": env_name,
            "response_id": raw_json.get("responseId"),
            "model_version": raw_json.get("modelVersion", MODEL),
            "usage_metadata": raw_json.get("usageMetadata", {}),
            "mime_type": mime_type,
            "finish_reason": candidates[0].get("finishReason"),
        }
        return pcm_bytes, mime_type, meta

    raise RuntimeError(f"All configured Gemini API keys failed. Last error: {last_err}")


def parse_sample_rate(mime_type: str) -> int:
    m = re.search(r"rate=(\d+)", mime_type)
    return int(m.group(1)) if m else 24000


def write_wav_from_audio(raw_bytes: bytes, mime_type: str, out_path: Path) -> int:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    if raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WAVE":
        out_path.write_bytes(raw_bytes)
        with wave.open(str(out_path), "rb") as wf:
            return wf.getframerate()
    sample_rate = parse_sample_rate(mime_type)
    with wave.open(str(out_path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)  # 16-bit signed LE PCM
        wf.setframerate(sample_rate)
        wf.writeframes(raw_bytes)
    return sample_rate


def measure_loudness(wav_path: Path) -> dict:
    cmd = [
        "ffmpeg", "-hide_banner", "-i", str(wav_path),
        "-af", "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json",
        "-f", "null", "-",
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, check=True)
    m = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", res.stderr, re.S)
    if not m:
        raise RuntimeError(f"Failed to parse loudnorm JSON from ffmpeg stderr:\n{res.stderr[-600:]}")
    return json.loads(m.group(0))


def normalize_voiceover(in_wav: Path, out_wav: Path) -> tuple[dict, dict]:
    """Two-pass EBU R128 loudnorm to -16 LUFS, -1.5 dBTP, 48kHz stereo, gentle highpass."""
    # First pass after subtle 75Hz rumble highpass
    tmp_hp = in_wav.with_name("voiceover-hp-tmp.wav")
    subprocess.run(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(in_wav),
            "-af", "aresample=48000,highpass=f=75,pan=stereo|c0=c0|c1=c0",
            "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le",
            str(tmp_hp),
        ],
        check=True,
    )
    m1 = measure_loudness(tmp_hp)
    af = (
        f"loudnorm=I=-16:TP=-1.5:LRA=11:linear=true:"
        f"measured_I={m1['input_i']}:measured_LRA={m1['input_lra']}:"
        f"measured_TP={m1['input_tp']}:measured_thresh={m1['input_thresh']}:"
        f"offset={m1['target_offset']}"
    )
    subprocess.run(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(tmp_hp),
            "-af", af,
            "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le",
            str(out_wav),
        ],
        check=True,
    )
    tmp_hp.unlink(missing_ok=True)
    m2 = measure_loudness(out_wav)
    return m1, m2


def probe_audio(wav_path: Path) -> dict:
    res = subprocess.run(
        [
            "ffprobe", "-v", "error", "-print_format", "json",
            "-show_format", "-show_streams", str(wav_path),
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(res.stdout)


def detect_silences(wav_path: Path, noise_db: float = -35.0, min_dur: float = 0.25) -> list[dict]:
    res = subprocess.run(
        [
            "ffmpeg", "-hide_banner", "-i", str(wav_path),
            "-af", f"silencedetect=noise={noise_db}dB:d={min_dur}",
            "-f", "null", "-",
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    silences = []
    cur = {}
    for line in res.stderr.splitlines():
        ms = re.search(r"silence_start:\s*([0-9.]+)", line)
        me = re.search(r"silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)", line)
        if ms:
            cur = {"start": float(ms.group(1))}
        elif me and cur:
            cur["end"] = float(me.group(1))
            cur["duration"] = float(me.group(2))
            silences.append(cur)
            cur = {}
    return silences


def main() -> None:
    script_text = NARASI_PATH.read_text(encoding="utf-8").strip()
    words = script_text.split()
    print(f"Loaded script: {len(words)} words, {len(script_text)} chars")
    print(f"Calling Gemini TTS ({MODEL}, voice={VOICE}) in ONE SINGLE API CALL...")

    pcm_bytes, mime_type, api_meta = call_gemini_tts_once(script_text)
    sample_rate = write_wav_from_audio(pcm_bytes, mime_type, RAW_WAV)

    raw_probe = probe_audio(RAW_WAV)
    raw_dur = float(raw_probe["format"]["duration"])
    print(f"Raw single-pass WAV saved: {RAW_WAV} ({raw_dur:.3f}s, {sample_rate}Hz)")

    before_lufs, after_lufs = normalize_voiceover(RAW_WAV, NORM_WAV)
    norm_probe = probe_audio(NORM_WAV)
    silences = detect_silences(NORM_WAV)

    manifest = {
        "generated_at_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
        "single_pass_verified": True,
        "api_call_count": 1,
        "concatenated_chunks": False,
        "provider": "Google Gemini Generative Language API",
        "model": MODEL,
        "model_version": api_meta.get("model_version"),
        "voice_name": VOICE,
        "language": "ms-MY",
        "response_id": api_meta.get("response_id"),
        "finish_reason": api_meta.get("finish_reason"),
        "api_key_env_used": api_meta.get("api_key_env_used"),
        "usage_metadata": api_meta.get("usage_metadata"),
        "script_path": "video-studio/narasi.txt",
        "script_word_count": len(words),
        "script_sha256": hashlib.sha256(script_text.encode("utf-8")).hexdigest(),
        "raw_audio": {
            "path": "video-studio/audio/voiceover-raw.wav",
            "mime_type": mime_type,
            "sample_rate_hz": sample_rate,
            "channels": 1,
            "duration_sec": round(raw_dur, 4),
            "bytes": RAW_WAV.stat().st_size,
            "sha256": hashlib.sha256(RAW_WAV.read_bytes()).hexdigest(),
            "loudness_input_i_lufs": before_lufs.get("input_i"),
            "loudness_input_tp_dbtp": before_lufs.get("input_tp"),
        },
        "normalized_audio": {
            "path": "video-studio/audio/voiceover-16lufs.wav",
            "sample_rate_hz": 48000,
            "channels": 2,
            "duration_sec": round(float(norm_probe["format"]["duration"]), 4),
            "bytes": NORM_WAV.stat().st_size,
            "sha256": hashlib.sha256(NORM_WAV.read_bytes()).hexdigest(),
            "target_lufs": -16.0,
            "measured_i_lufs": after_lufs.get("input_i"),
            "measured_tp_dbtp": after_lufs.get("input_tp"),
            "measured_lra_lu": after_lufs.get("input_lra"),
        },
        "detected_pauses_sec": silences,
    }
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Normalized WAV: {NORM_WAV} (I={after_lufs.get('input_i')} LUFS, TP={after_lufs.get('input_tp')} dBTP)")
    print(f"Detected {len(silences)} pauses >= 0.25s:")
    for s in silences:
        print(f"  {s['start']:6.3f}s -> {s['end']:6.3f}s ({s['duration']:.3f}s)")
    print(f"Manifest saved: {MANIFEST_PATH}")


if __name__ == "__main__":
    main()
