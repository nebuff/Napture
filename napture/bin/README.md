# Bundled tools

Binaries dropped in this folder are shipped with Napture (electron-builder copies
them to `resources/bin`) and are preferred over the system `PATH`.

- `yt-dlp` / `yt-dlp.exe` — the media downloader backend.
- `ffmpeg` / `ffmpeg.exe` — converts audio to MP3 and merges video/audio
  streams for MP4.

Both are fetched for the current platform by `npm run fetch:media-tools` (run
before packaging); the release binaries are git-ignored. Drop in your own copies
to override them. Without FFmpeg, Napture reports that MP3 needs FFmpeg and only
single-file MP4 formats can be saved.
