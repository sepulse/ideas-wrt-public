# IDEAS WRT Video Studio

Broadcast-grade 16:9 Bahasa Melayu explainer video (`57.50s`, `1920 × 1080`, `30 fps`, H.264 `yuv420p`, AAC `192 kbps`, `+faststart`) styled in the **IDEAS Kuching** (`ideaskuching.org`) visual identity.

## Single-Pass Gemini Malay TTS

The entire Bahasa Melayu narration (`narasi.txt`, 101 words, `54.00s`) was generated in **ONE SINGLE Gemini TTS API call** (`gemini-3.8-flash-tts`, voice `Leda`, `ms-MY`) to guarantee uniform cadence, intonation, and tonal continuity from start to finish — zero chunk splitting or concatenation.

Full single-call receipt, SHA-256 hashes, loudness verification (`-16.00 LUFS`, `-1.89 dBTP`), and silence boundaries are recorded in [`tts-manifest.json`](tts-manifest.json).

## Audio Attribution (CC0 1.0)

Reused from the IDEAS Kuching `_motion` asset set (all CC0 1.0):
- Ambient music bed: `assets/sungai.mp3` — *Overlook (uplifting ambient loop)* by SondreDrakensson
- Opening chime: `assets/mesej.mp3` — *Chime Notification* by Jofae
- Scene UI clicks: `assets/klik.mp3` — *Soft UI Button Click* by Jummit

## Pipeline

```powershell
# 1. Generate single-pass Gemini TTS voiceover (only if script changes)
python video-studio/scripts/generate_tts.py

# 2. Verify spoken transcript & extract phrase timestamps
python video-studio/scripts/align_audio.py

# 3. Mix voiceover + ducked CC0 ambient bed (-16 LUFS) & build synced WebVTT
python video-studio/scripts/mix_audio.py
python video-studio/scripts/build_vtt.py

# 4. Validate, render 1080p MP4, poster JPG, and QA contact sheet
python video-studio/scripts/build_video.py
```

## Outputs

- `site/ideaswrt/media/ideaswrt-intro.mp4`
- `site/ideaswrt/media/ideaswrt-poster.jpg`
- `site/ideaswrt/media/ideaswrt-ms.vtt`
