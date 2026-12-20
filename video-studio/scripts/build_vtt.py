#!/usr/bin/env python3
"""Generate synced Bahasa Melayu WebVTT captions for site/ideaswrt/media/ideaswrt-ms.vtt."""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ALIGN_PATH = ROOT / "audio" / "alignment.json"
OUT_VTT = ROOT.parent / "site" / "ideaswrt" / "media" / "ideaswrt-ms.vtt"
VOICE_OFFSET_SEC = 0.50
MAX_VIDEO_SEC = 57.50


def fmt_ts(sec: float) -> str:
    sec = max(0.0, min(sec, MAX_VIDEO_SEC))
    ms = int(round(sec * 1000))
    h, rem = divmod(ms, 3_600_000)
    m, rem = divmod(rem, 60_000)
    s, ms = divmod(rem, 1000)
    return f"{h:02d}:{m:02d}:{s:02d}.{ms:03d}"


def main() -> None:
    data = json.loads(ALIGN_PATH.read_text(encoding="utf-8"))
    captions = data["captions"]

    lines = ["WEBVTT", ""]
    prev_end = 0.0
    for idx, cue in enumerate(captions):
        start = round(float(cue["start_sec"]) + VOICE_OFFSET_SEC, 3)
        end = round(float(cue["end_sec"]) + VOICE_OFFSET_SEC, 3)
        if idx == len(captions) - 1:
            end = round(float(data["audio_duration_sec"]) + VOICE_OFFSET_SEC, 3)
        if start < prev_end + 0.02:
            start = round(prev_end + 0.02, 3)
        if end <= start:
            end = round(start + 0.5, 3)
        prev_end = end
        lines.append(f"{fmt_ts(start)} --> {fmt_ts(end)}")
        for ln in cue["lines"]:
            lines.append(ln.strip())
        lines.append("")

    OUT_VTT.parent.mkdir(parents=True, exist_ok=True)
    OUT_VTT.write_text("\n".join(lines), encoding="utf-8")
    print(f"WebVTT saved: {OUT_VTT} ({len(captions)} cues, ends at {fmt_ts(prev_end)})")


if __name__ == "__main__":
    main()
