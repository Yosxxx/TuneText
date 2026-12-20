"""Vocal isolation via Demucs (htdemucs, two-stems=vocals) with strict VRAM cleanup.

Running Demucs in a short-lived child process guarantees 100% CUDA memory release
(zero allocator fragmentation) before the warm faster-whisper aligner loads on
6 GB GPUs such as the GTX 1660 Ti.
"""
from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Callable


def vocals_path(work_dir: Path) -> Path:
    return work_dir / "separated" / "htdemucs" / "vocals.wav"


def separate_vocals(
    wav_path: Path,
    work_dir: Path,
    device: str = "auto",
    on_progress: Callable[[str, float, str | None], None] | None = None,
) -> Path:
    """Isolate vocals from `wav_path` into `work_dir/separated/htdemucs/vocals.wav`."""
    wav_path = Path(wav_path)
    work_dir = Path(work_dir)
    if not wav_path.is_file():
        raise FileNotFoundError(f"Source WAV not found: {wav_path}")

    resolved_device = _resolve_device(device)
    out_dir = work_dir / "separated"
    out_dir.mkdir(parents=True, exist_ok=True)

    if on_progress:
        on_progress(f"Separating vocals (htdemucs, {resolved_device})", 0.05, None)

    cmd = [
        sys.executable,
        "-m",
        "demucs",
        "--two-stems=vocals",
        "-n",
        "htdemucs",
        "-d",
        resolved_device,
        "--filename",
        "{stem}.{ext}",
        "-o",
        str(out_dir),
        str(wav_path),
    ]

    env = dict(os.environ)
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUNBUFFERED"] = "1"

    creationflags = 0x08000000 if os.name == "nt" else 0  # CREATE_NO_WINDOW
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        env=env,
        creationflags=creationflags,
    )

    pct_re = re.compile(r"(\d{1,3})%\|")
    pending = b""
    assert proc.stdout is not None
    while True:
        chunk = proc.stdout.read(2048)
        if not chunk:
            break
        pending += chunk
        parts = re.split(rb"[\r\n]", pending)
        pending = parts[-1]
        for raw in parts[:-1]:
            line = raw.decode("utf-8", "replace").strip()
            if not line:
                continue
            m = pct_re.search(line)
            if m:
                pct = min(99, max(0, int(m.group(1)))) / 100.0
                if on_progress:
                    on_progress(f"Separating vocals ({int(pct * 100)}%)", pct, None)
            elif on_progress:
                on_progress(f"Separating vocals (htdemucs, {resolved_device})", -1.0, line)

    rc = proc.wait()
    if rc != 0:
        raise RuntimeError(f"demucs exited with code {rc}")

    vocals = vocals_path(work_dir)
    if not vocals.is_file():
        raise RuntimeError(f"demucs finished but expected output is missing: {vocals}")

    if on_progress:
        on_progress("Vocals isolated (VRAM released)", 1.0, f"Vocals saved: {vocals.name}")

    return vocals


def _resolve_device(requested: str) -> str:
    req = (requested or "auto").lower().strip()
    if req in ("cuda", "cpu"):
        return req
    try:
        import torch

        return "cuda" if torch.cuda.is_available() else "cpu"
    except Exception:
        return "cpu"
