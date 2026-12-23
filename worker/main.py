"""TuneText persistent JSON-Lines stdio RPC AI worker.

Reads one JSON request per line on stdin and writes strictly JSON-Lines events
and results on stdout. All third-party library stdout prints (torch, whisper,
tqdm, yt-dlp) are redirected to stderr so the RPC framing never breaks.
"""
from __future__ import annotations

import contextlib
import glob
import importlib.util
import json
import os
import shutil
import sys
import traceback
from pathlib import Path
from typing import Any

# Ensure local worker/ directory is importable regardless of cwd
WORKER_DIR = Path(__file__).resolve().parent
if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))

from aligner import WarmAligner, _detect_cuda_info, query_process_vram_mb  # noqa: E402
from separator import separate_vocals  # noqa: E402

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", line_buffering=True)

REAL_STDOUT = sys.stdout
# Redirect default sys.stdout to stderr so stray prints never break JSONL framing
sys.stdout = sys.stderr


def emit(payload: dict[str, Any]) -> None:
    REAL_STDOUT.write(json.dumps(payload, ensure_ascii=False) + "\n")
    REAL_STDOUT.flush()


def has_pkg(name: str) -> bool:
    try:
        return importlib.util.find_spec(name) is not None
    except Exception:
        return False


def ensure_ffmpeg() -> str | None:
    """Make ffmpeg/ffprobe findable on PATH (including WinGet Gyan.FFmpeg packages)."""
    ff = shutil.which("ffmpeg")
    fp = shutil.which("ffprobe")
    if ff and fp:
        return str(Path(ff).resolve().parent)

    local_appdata = os.environ.get("LOCALAPPDATA", "")
    if local_appdata:
        winget_packages = os.path.join(local_appdata, "Microsoft", "WinGet", "Packages")
        candidates = glob.glob(os.path.join(winget_packages, "Gyan.FFmpeg*", "*", "bin"))
        if not candidates:
            candidates = glob.glob(os.path.join(winget_packages, "Gyan.FFmpeg*", "bin"))
        for candidate in sorted(candidates):
            cand_path = Path(candidate)
            has_ff = (cand_path / "ffmpeg.exe").is_file() or (cand_path / "ffmpeg").is_file()
            has_fp = (cand_path / "ffprobe.exe").is_file() or (cand_path / "ffprobe").is_file()
            if has_ff and has_fp:
                current_path = os.environ.get("PATH", "")
                path_parts = current_path.split(os.pathsep) if current_path else []
                if str(cand_path) not in path_parts:
                    os.environ["PATH"] = (
                        str(cand_path) + (os.pathsep + current_path if current_path else "")
                    )
                return str(cand_path)

    ff = shutil.which("ffmpeg")
    return str(Path(ff).resolve().parent) if ff else None


def picture_options(max_height: int | None) -> dict[str, Any]:
    """Best sound, with the picture at `max_height` or the nearest there is (None: the best).

    `res` is the short side, so upright videos follow the same choice.
    """
    options: dict[str, Any] = {"format": "bv*+ba/b"}
    if max_height:
        options["format_sort"] = [f"res:{int(max_height)}"]
    return options


def download_url(
    url: str,
    out_dir: Path,
    req_id: str,
    max_height: int | None = None,
) -> dict[str, Any]:
    """Download video/audio URL with yt-dlp and YouTube 403 player-client fallbacks."""
    import yt_dlp

    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    def progress_hook(status: dict[str, Any]) -> None:
        st = status.get("status")
        if st == "downloading":
            total = status.get("total_bytes") or status.get("total_bytes_estimate") or 0
            done = status.get("downloaded_bytes") or 0
            frac = min(0.95, float(done) / float(total)) if total else 0.2
            emit(
                {
                    "id": req_id,
                    "type": "progress",
                    "step": f"Downloading the song ({int(frac * 100)}%)",
                    "progress": frac,
                }
            )
        elif st == "finished":
            emit(
                {
                    "id": req_id,
                    "type": "progress",
                    "step": "Finishing the download…",
                    "progress": 0.96,
                }
            )

    ffmpeg_dir = ensure_ffmpeg()

    base_opts: dict[str, Any] = {
        **picture_options(max_height),
        "merge_output_format": "mp4",
        "outtmpl": str(out_dir / "source_download.%(ext)s"),
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "retries": 10,
        "fragment_retries": 10,
        "extractor_retries": 3,
        "socket_timeout": 30,
        "http_chunk_size": 10 * 1024 * 1024,
        "progress_hooks": [progress_hook],
    }
    if ffmpeg_dir:
        base_opts["ffmpeg_location"] = ffmpeg_dir

    last_err: Exception | None = None
    info: dict[str, Any] | None = None
    for client in (None, "tv", "web_safari", "mweb", "android_vr"):
        attempt = dict(base_opts)
        if client:
            attempt["extractor_args"] = {"youtube": {"player_client": [client]}}
            emit(
                {
                    "id": req_id,
                    "type": "progress",
                    "step": "Trying another way to download…",
                    "progress": 0.1,
                    "log": f"403 Forbidden — retrying with player_client={client}",
                }
            )
        try:
            with contextlib.redirect_stdout(sys.stderr):
                with yt_dlp.YoutubeDL(attempt) as ydl:
                    info = ydl.extract_info(url, download=True)
            break
        except yt_dlp.utils.DownloadError as exc:
            msg = str(exc)
            if "403" not in msg and "Forbidden" not in msg:
                raise
            last_err = exc

    if info is None:
        raise RuntimeError(
            "YouTube blocked this download. Use a song file from your computer instead."
        ) from last_err

    # Locate the resulting downloaded file
    candidates = sorted(
        out_dir.glob("source_download.*"),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    media_file = next(
        (p for p in candidates if p.is_file() and not p.name.endswith(".part")),
        None,
    )
    if media_file is None:
        raise RuntimeError("yt-dlp completed but no output media file was found")

    return {
        "file_path": str(media_file),
        "title": info.get("track") or info.get("title") or "",
        "artist": info.get("artist") or info.get("uploader") or "",
        "album": info.get("album") or "",
    }


def main() -> None:
    ensure_ffmpeg()
    aligner = WarmAligner()
    emit({"type": "ready", "pid": os.getpid()})

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = ""
        try:
            req = json.loads(line)
            req_id = str(req.get("id") or "")
            cmd = str(req.get("cmd") or "").strip()

            if cmd == "ping":
                cuda_info = _detect_cuda_info()
                emit(
                    {
                        "id": req_id,
                        "type": "result",
                        "data": {
                            "ok": True,
                            "python": sys.version.split()[0],
                            "cuda": cuda_info["cuda"],
                            "gpu_name": cuda_info["gpu_name"],
                            "vram_total_mb": cuda_info["vram_total_mb"],
                            "vram_mb": query_process_vram_mb(),
                            "warm": aligner.is_warm(),
                            "loaded_model": aligner.model_name,
                            "backend": aligner.backend,
                            "has_demucs": has_pkg("demucs"),
                            "has_stable_ts": has_pkg("stable_whisper"),
                            "has_faster_whisper": has_pkg("faster_whisper"),
                            "has_yt_dlp": has_pkg("yt_dlp"),
                        },
                    }
                )

            elif cmd == "separate":
                ensure_ffmpeg()
                # Release any warm aligner model before running Demucs on 6 GB GPUs
                if aligner.is_warm():
                    aligner.unload()
                    emit(
                        {
                            "id": req_id,
                            "type": "progress",
                            "step": "Finding the vocals…",
                            "progress": 0.02,
                        }
                    )

                wav_path = Path(req["wav_path"])
                work_dir = Path(req["work_dir"])
                device = str(req.get("device") or "auto")

                def on_sep_progress(step: str, progress: float, log: str | None) -> None:
                    msg: dict[str, Any] = {"id": req_id, "type": "progress", "step": step}
                    if progress >= 0.0:
                        msg["progress"] = progress
                    if log:
                        msg["log"] = log
                    emit(msg)

                vocals = separate_vocals(
                    wav_path=wav_path,
                    work_dir=work_dir,
                    device=device,
                    on_progress=on_sep_progress,
                )
                emit(
                    {
                        "id": req_id,
                        "type": "result",
                        "data": {"vocals_path": str(vocals)},
                    }
                )

            elif cmd == "align":
                ensure_ffmpeg()
                audio_path = Path(req["audio_path"])
                lines_in = req.get("lines") or []
                language = str(req.get("language") or "en")
                model_name = str(req.get("model") or "large-v3-turbo")
                device = str(req.get("device") or "auto")

                def on_log(msg_text: str) -> None:
                    emit(
                        {
                            "id": req_id,
                            "type": "progress",
                            "log": msg_text,
                        }
                    )

                with contextlib.redirect_stdout(sys.stderr):
                    data = aligner.align(
                        audio_path=audio_path,
                        lines=lines_in,
                        language=language,
                        model_name=model_name,
                        device=device,
                        on_log=on_log,
                    )
                emit({"id": req_id, "type": "result", "data": data})

            elif cmd == "unload":
                vram_after = aligner.unload()
                emit(
                    {
                        "id": req_id,
                        "type": "result",
                        "data": {"unloaded": True, "vram_mb": vram_after},
                    }
                )

            elif cmd == "download":
                url = str(req["url"])
                out_dir = Path(req["out_dir"])
                data = download_url(
                    url=url,
                    out_dir=out_dir,
                    req_id=req_id,
                    max_height=req.get("max_height"),
                )
                emit({"id": req_id, "type": "result", "data": data})

            elif cmd == "shutdown":
                aligner.unload()
                emit({"id": req_id, "type": "result", "data": {"bye": True}})
                break

            else:
                emit(
                    {
                        "id": req_id,
                        "type": "error",
                        "error": f"Unknown worker command: {cmd!r}",
                    }
                )

        except Exception as exc:
            tb = traceback.format_exc()
            emit(
                {
                    "id": req_id,
                    "type": "error",
                    "error": str(exc) or repr(exc),
                    "traceback": tb,
                }
            )


if __name__ == "__main__":
    main()
