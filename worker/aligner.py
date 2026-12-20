"""Warm forced-alignment engine backed by stable-ts + faster-whisper (int8 CUDA / CPU)
with transparent fallback to stock Whisper via stable_whisper.load_model.

Designed for 6 GB Turing GPUs (e.g. GTX 1660 Ti): keeps a single quantized model
warm in VRAM (~1.8 GB for large-v3-turbo int8) so subsequent line-range re-syncs
complete in ~1-2 seconds, and releases all memory cleanly on unload().
"""
from __future__ import annotations

import gc
import subprocess
import time
from pathlib import Path
from typing import Any, Callable


def _detect_cuda_info() -> dict[str, Any]:
    info: dict[str, Any] = {
        "cuda": False,
        "gpu_name": None,
        "vram_total_mb": None,
        "compute_cap": None,
    }
    try:
        import torch

        if torch.cuda.is_available():
            props = torch.cuda.get_device_properties(0)
            info["cuda"] = True
            info["gpu_name"] = props.name
            info["vram_total_mb"] = int(props.total_memory // (1024 * 1024))
            info["compute_cap"] = (props.major, props.minor)
    except Exception:
        pass
    return info


def query_process_vram_mb() -> int | None:
    """Return approximate GPU VRAM used by this worker process in MiB."""
    try:
        import os

        pid = str(os.getpid())
        creationflags = 0x08000000 if os.name == "nt" else 0
        out = subprocess.check_output(
            [
                "nvidia-smi",
                "--query-compute-apps=pid,used_gpu_memory",
                "--format=csv,noheader,nounits",
            ],
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=2.0,
            creationflags=creationflags,
        )
        for line in out.splitlines():
            parts = [p.strip() for p in line.split(",")]
            if len(parts) == 2 and parts[0] == pid:
                try:
                    return int(float(parts[1]))
                except ValueError:
                    pass
    except Exception:
        pass

    try:
        import torch

        if torch.cuda.is_available():
            reserved = torch.cuda.memory_reserved(0)
            allocated = torch.cuda.memory_allocated(0)
            val = max(reserved, allocated)
            if val > 0:
                return int(val // (1024 * 1024))
    except Exception:
        pass

    return None


def _pick_compute_type(device: str, cuda_info: dict[str, Any]) -> str:
    if device != "cuda":
        return "int8"
    total_mb = cuda_info.get("vram_total_mb") or 0
    cap = cuda_info.get("compute_cap") or (0, 0)
    # 6 GB GPUs and Turing (7.x) benefit from int8 / int8_float16 to stay <= 2 GB VRAM
    if total_mb <= 7168 or cap[0] <= 7:
        return "int8"
    return "float16"


class WarmAligner:
    """Holds one warm alignment model in memory for fast repeated range re-syncs."""

    def __init__(self) -> None:
        self.model: Any = None
        self.model_name: str | None = None
        self.device: str | None = None
        self.backend: str | None = None
        self.compute_type: str | None = None

    def is_warm(self) -> bool:
        return self.model is not None

    def resolve_device(self, requested: str) -> str:
        req = (requested or "auto").lower().strip()
        if req in ("cuda", "cpu"):
            return req
        cuda_info = _detect_cuda_info()
        return "cuda" if cuda_info["cuda"] else "cpu"

    def ensure_loaded(
        self,
        model_name: str,
        device: str,
        on_log: Callable[[str], None] | None = None,
    ) -> None:
        resolved_device = self.resolve_device(device)
        if (
            self.model is not None
            and self.model_name == model_name
            and self.device == resolved_device
        ):
            return

        # Unload any previously loaded model first to protect 6 GB VRAM budget
        if self.model is not None:
            self.unload()

        import stable_whisper

        cuda_info = _detect_cuda_info()
        compute_type = _pick_compute_type(resolved_device, cuda_info)

        # Prefer faster-whisper (CTranslate2 int8) when available
        faster_err: Exception | None = None
        if hasattr(stable_whisper, "load_faster_whisper"):
            try:
                import faster_whisper  # noqa: F401

                if on_log:
                    on_log(
                        f"Loading faster-whisper '{model_name}' on {resolved_device} ({compute_type})…"
                    )
                self.model = stable_whisper.load_faster_whisper(
                    model_name,
                    device=resolved_device,
                    compute_type=compute_type,
                )
                self.model_name = model_name
                self.device = resolved_device
                self.backend = "faster-whisper"
                self.compute_type = compute_type
                return
            except Exception as exc:
                faster_err = exc
                if on_log:
                    on_log(
                        f"faster-whisper unavailable ({exc}); falling back to stable-ts Whisper…"
                    )

        # Fallback to stock Whisper via stable_whisper.load_model
        # Note: stock Whisper uses 'turbo' alias or 'large-v3-turbo' depending on version
        fallback_name = model_name
        if on_log:
            on_log(f"Loading stable-ts Whisper '{fallback_name}' on {resolved_device}…")
        try:
            self.model = stable_whisper.load_model(fallback_name, device=resolved_device)
        except Exception as exc:
            if fallback_name == "large-v3-turbo":
                if on_log:
                    on_log("Retrying with Whisper model alias 'turbo'…")
                self.model = stable_whisper.load_model("turbo", device=resolved_device)
            else:
                if faster_err is not None:
                    raise RuntimeError(
                        f"Failed to load both faster-whisper ({faster_err}) and Whisper ({exc})"
                    ) from exc
                raise

        self.model_name = model_name
        self.device = resolved_device
        self.backend = "whisper"
        self.compute_type = "fp16" if resolved_device == "cuda" else "fp32"

    def align(
        self,
        audio_path: Path,
        lines: list[str],
        language: str,
        model_name: str,
        device: str = "auto",
        on_log: Callable[[str], None] | None = None,
    ) -> dict[str, Any]:
        audio_path = Path(audio_path)
        if not audio_path.is_file():
            raise FileNotFoundError(f"Audio file not found: {audio_path}")

        cleaned_lines = [ln.strip() for ln in lines if ln and ln.strip()]
        if not cleaned_lines:
            raise ValueError("No lyric lines provided for alignment")

        t0 = time.perf_counter()
        self.ensure_loaded(model_name, device, on_log=on_log)
        assert self.model is not None

        lang = (language or "en").strip() or "en"
        if on_log:
            on_log(
                f"Aligning {len(cleaned_lines)} line(s) ({self.backend}:{self.model_name}, {self.device}, lang={lang})…"
            )

        result = self.model.align(
            str(audio_path),
            "\n".join(cleaned_lines),
            language=lang,
            original_split=True,
            fast_mode=False,
        )

        segments = list(result.segments)
        if len(segments) != len(cleaned_lines):
            raise RuntimeError(
                f"Aligner returned {len(segments)} segments for {len(cleaned_lines)} lyric lines"
            )

        timed_lines: list[dict[str, Any]] = []
        for text, seg in zip(cleaned_lines, segments):
            raw_words = [w for w in (getattr(seg, "words", None) or []) if str(w.word).strip()]
            start_ms = max(0, round(float(seg.start) * 1000.0))
            end_ms = max(start_ms + 50, round(float(seg.end) * 1000.0))

            words_out: list[dict[str, Any]] = []
            for idx, w in enumerate(raw_words):
                token = str(w.word).strip()
                w_start = max(0, round(float(w.start) * 1000.0))
                words_out.append(
                    {
                        "text": token + (" " if idx < len(raw_words) - 1 else ""),
                        "start_ms": w_start,
                    }
                )

            if words_out:
                start_ms = min(start_ms, words_out[0]["start_ms"])
                end_ms = max(end_ms, words_out[-1]["start_ms"] + 80)

            entry: dict[str, Any] = {
                "text": text,
                "start_ms": start_ms,
                "end_ms": end_ms,
            }
            if words_out:
                entry["words"] = words_out
            timed_lines.append(entry)

        elapsed = round(time.perf_counter() - t0, 2)
        vram = query_process_vram_mb()
        if on_log:
            on_log(
                f"Aligned {len(timed_lines)} line(s) in {elapsed:.2f}s"
                + (f" (VRAM ~{vram} MiB)" if vram else "")
            )

        return {
            "lines": timed_lines,
            "elapsed_sec": elapsed,
            "vram_mb": vram,
            "backend": self.backend,
            "model": self.model_name,
            "device": self.device,
            "compute_type": self.compute_type,
        }

    def unload(self) -> int:
        if self.model is not None:
            del self.model
            self.model = None
        self.model_name = None
        self.device = None
        self.backend = None
        self.compute_type = None
        gc.collect()
        try:
            import torch

            if torch.cuda.is_available():
                torch.cuda.empty_cache()
                torch.cuda.ipc_collect()
        except Exception:
            pass
        return query_process_vram_mb() or 0
