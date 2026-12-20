#!/usr/bin/env python3
"""Render and package the final IDEAS WRT Bahasa Melayu explainer video.

Produces:
  - site/ideaswrt/media/ideaswrt-intro.mp4 (1920x1080, 30fps, H.264 yuv420p, AAC 192k, +faststart)
  - site/ideaswrt/media/ideaswrt-poster.jpg (1920x1080 crisp 16:9 poster)
  - video-studio/qa/final-contact-sheet.jpg (9 keyframes extracted from the final MP4)
"""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REPO = ROOT.parent
MEDIA_DIR = REPO / "site" / "ideaswrt" / "media"
RENDERS_DIR = ROOT / "renders"
QA_DIR = ROOT / "qa"
MASTER_MP4 = RENDERS_DIR / "master.mp4"
AUDIO_MIX = ROOT / "assets" / "adunan.wav"
FINAL_MP4 = MEDIA_DIR / "ideaswrt-intro.mp4"
POSTER_JPG = MEDIA_DIR / "ideaswrt-poster.jpg"


def run(cmd: list[str], cwd: Path | None = None) -> None:
    print(">>", " ".join(cmd), flush=True)
    subprocess.run(cmd, cwd=str(cwd) if cwd else None, check=True)


def main() -> None:
    RENDERS_DIR.mkdir(parents=True, exist_ok=True)
    QA_DIR.mkdir(parents=True, exist_ok=True)
    MEDIA_DIR.mkdir(parents=True, exist_ok=True)

    npx = shutil.which("npx.cmd") or shutil.which("npx") or "npx"

    # 1. Verify HyperFrames project
    run([npx, "-y", "hyperframes", "check", "--json"], cwd=ROOT)

    # 2. Render video master via HyperFrames (30 fps, 1920x1080)
    run(
        [
            npx, "-y", "hyperframes", "render",
            "-o", str(MASTER_MP4),
            "--fps", "30",
            "--workers", "4",
            "--crf", "18",
            "--keyframe-interval", "2",
        ],
        cwd=ROOT,
    )

    # 3. Final broadcast web encode: H.264 High yuv420p + AAC 192k 48kHz stereo + faststart
    run(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "warning",
            "-i", str(MASTER_MP4),
            "-i", str(AUDIO_MIX),
            "-map", "0:v:0", "-map", "1:a:0",
            "-c:v", "libx264", "-profile:v", "high", "-level:v", "4.1",
            "-pix_fmt", "yuv420p", "-preset", "slow", "-crf", "21",
            "-g", "60", "-keyint_min", "30", "-maxrate", "4500k", "-bufsize", "9000k",
            "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
            "-movflags", "+faststart",
            "-metadata", "title=IDEAS WRT oleh IDEAS Kuching",
            "-metadata:s:a:0", "language=msa",
            "-shortest",
            str(FINAL_MP4),
        ]
    )

    # 4. Generate crisp 16:9 poster from the branded IDEAS Kuching + IDEAS WRT outro hero frame (t=55.0s)
    run(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-ss", "55.0", "-i", str(FINAL_MP4),
            "-frames:v", "1", "-q:v", "2",
            str(POSTER_JPG),
        ]
    )

    # 5. Extract 9 verification frames from the FINAL MP4 and stitch 3x3 contact sheet
    stamps = [5.5, 9.8, 15.0, 26.5, 33.0, 45.8, 49.5, 55.0, 57.2]
    extracted = []
    for i, ts in enumerate(stamps):
        out_f = QA_DIR / f"final-{i:02d}-{ts:.1f}s.png"
        run(
            [
                "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
                "-ss", f"{ts:.2f}", "-i", str(FINAL_MP4),
                "-frames:v", "1",
                str(out_f),
            ]
        )
        extracted.append(out_f)

    # Build 3x3 contact sheet (1920x1080) with PIL
    from PIL import Image, ImageDraw
    sheet = Image.new("RGB", (1920, 1080), (6, 30, 32))
    draw = ImageDraw.Draw(sheet)
    for idx, fpath in enumerate(extracted):
        im = Image.open(fpath).resize((640, 360), Image.Resampling.LANCZOS)
        x = (idx % 3) * 640
        y = (idx // 3) * 360
        sheet.paste(im, (x, y))
        draw.rectangle([x + 8, y + 8, x + 132, y + 36], fill=(6, 30, 32))
        draw.text((x + 16, y + 14), f"t={stamps[idx]:.1f}s", fill=(251, 176, 59))
    sheet_path = QA_DIR / "final-contact-sheet.jpg"
    sheet.save(sheet_path, quality=90)

    # 6. Print ffprobe summary
    probe = subprocess.run(
        [
            "ffprobe", "-v", "error", "-print_format", "json",
            "-show_format", "-show_streams", str(FINAL_MP4),
        ],
        capture_output=True, text=True, check=True,
    )
    info = json.loads(probe.stdout)
    print("\n=== FINAL MP4 VERIFICATION ===")
    print(f"File: {FINAL_MP4} ({FINAL_MP4.stat().st_size / (1024*1024):.2f} MiB)")
    print(f"Poster: {POSTER_JPG} ({POSTER_JPG.stat().st_size / 1024:.1f} KiB)")
    print(f"Duration: {float(info['format']['duration']):.3f}s")
    for s in info["streams"]:
        if s["codec_type"] == "video":
            print(f"Video: {s['codec_name']} {s['width']}x{s['height']} {s['pix_fmt']} fps={s['r_frame_rate']}")
        elif s["codec_type"] == "audio":
            print(f"Audio: {s['codec_name']} {s['sample_rate']}Hz ch={s['channels']} br={s.get('bit_rate')}")


if __name__ == "__main__":
    main()
