#!/usr/bin/env python3
"""Mix the single-pass Gemini Malay voiceover with subtle CC0 ambient music and UI cues.

Outputs:
  - video-studio/assets/adunan.wav (57.50s, 48kHz stereo, broadcast loudness ~-16 LUFS, TP <= -1.5 dBTP)
"""

from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VO_WAV = ROOT / "audio" / "voiceover-16lufs.wav"
ASSETS = ROOT / "assets"
OUT_WAV = ASSETS / "adunan.wav"
TOTAL_DUR = 57.50
VOICE_DELAY_MS = 500


def measure_loudness(wav_path: Path) -> dict:
    res = subprocess.run(
        [
            "ffmpeg", "-hide_banner", "-i", str(wav_path),
            "-af", "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json",
            "-f", "null", "-",
        ],
        capture_output=True, text=True, check=True,
    )
    m = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", res.stderr, re.S)
    return json.loads(m.group(0)) if m else {}


def main() -> None:
    # Subtle CC0 ambient bed (Overlook by SondreDrakensson) looped smoothly to 57.50s,
    # ducked well below the voiceover (~ -20 dB beneath narration) and gently swelling in the outro.
    # Soft CC0 UI clicks/chime timed to scene transitions:
    #   0.10s chime (hook opening), 7.15s click (intro), 17.35s click (stability),
    #   28.35s click (ui), 35.75s click (features), 47.25s click (cta)
    filter_complex = (
        f"[0:a]aresample=48000,adelay={VOICE_DELAY_MS}:all=1,volume=1.00[vo];"
        f"[1:a]aresample=48000,aloop=loop=-1:size=2e+09,atrim=0:{TOTAL_DUR},"
        f"lowpass=f=4200,afade=in:st=0:d=1.2,afade=out:st={TOTAL_DUR-2.6:.2f}:d=2.55,"
        f"volume='0.095+0.035*between(t,6.85,7.55)+0.035*between(t,16.85,17.85)"
        f"+0.035*between(t,27.80,28.90)+0.035*between(t,46.75,47.75)+0.095*between(t,54.65,{TOTAL_DUR})':eval=frame[bed];"
        f"[2:a]aresample=48000,volume=0.14,adelay=100:all=1[chime];"
        f"[3:a]aresample=48000,volume=0.22,asplit=5[c1][c2][c3][c4][c5];"
        f"[c1]adelay=7150:all=1[k1];"
        f"[c2]adelay=17350:all=1[k2];"
        f"[c3]adelay=28350:all=1[k3];"
        f"[c4]adelay=35750:all=1[k4];"
        f"[c5]adelay=47250:all=1[k5];"
        f"[vo][bed][chime][k1][k2][k3][k4][k5]amix=inputs=8:normalize=0:dropout_transition=0,"
        f"alimiter=limit=0.84:level=0:latency=1,apad=whole_dur={TOTAL_DUR},atrim=0:{TOTAL_DUR}[out]"
    )
    subprocess.run(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(VO_WAV),
            "-i", str(ASSETS / "sungai.mp3"),
            "-i", str(ASSETS / "mesej.mp3"),
            "-i", str(ASSETS / "klik.mp3"),
            "-filter_complex", filter_complex,
            "-map", "[out]",
            "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le",
            "-t", f"{TOTAL_DUR:.2f}",
            str(OUT_WAV),
        ],
        check=True,
    )
    lufs = measure_loudness(OUT_WAV)
    print(f"Mixed audio saved: {OUT_WAV} ({TOTAL_DUR:.2f}s)")
    print(f"Broadcast loudness: I={lufs.get('input_i')} LUFS, TP={lufs.get('input_tp')} dBTP, LRA={lufs.get('input_lra')} LU")


if __name__ == "__main__":
    main()
