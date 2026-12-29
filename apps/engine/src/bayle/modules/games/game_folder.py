"""What players put beside the game's exe themselves: ReShade and the two upscalers (ERSS, GPC-Upscaler). Reads only:
which is there, its version, when it last loaded (each writes a log as it starts), what is missing and what clashes.
No wording here: a problem is a code."""

from __future__ import annotations

import configparser
from dataclasses import dataclass
from pathlib import Path

from bayle.adapters.games.exe import file_version

PROXIES = ("dxgi.dll", "d3d12.dll", "d3d11.dll", "dinput8.dll", "winmm.dll", "version.dll")  # names Windows loads first


@dataclass(frozen=True)
class Tool:
    key: str  # reshade | erss | gpc
    name: str
    version: str | None
    files: tuple[str, ...]  # its loader as it is named here
    last_loaded: float | None  # its log's time; None: it never loaded
    problems: tuple[str, ...]


def _says(dll: Path, word: str) -> bool:
    """Whether the program names itself so (its version resource is UTF-16)."""
    try:
        return word.encode("utf-16-le") in dll.read_bytes()
    except OSError:
        return False


def _when(*logs: Path) -> float | None:
    times = []
    for p in logs:
        try:
            times.append(p.stat().st_mtime)
        except OSError:
            continue
    return max(times, default=None)


def _loads_reshade(ini: Path) -> bool:
    cfg = configparser.ConfigParser(interpolation=None, strict=False, allow_no_value=True)
    try:
        cfg.read_string(ini.read_text(encoding="utf-8-sig", errors="replace"))
    except OSError, configparser.Error:
        return False
    return cfg.get("ReShade", "Load", fallback="false").strip().lower() == "true"


def report(game: Path) -> list[Tool]:
    game = Path(game)
    proxies = [p for n in PROXIES if (p := game / n).is_file()]
    gpc = next((p for p in proxies if _says(p, "GPC-Upscaler")), None)
    reshade = next((p for p in proxies if p != gpc and _says(p, "ReShade")), None)
    beside = next((p for n in ("ReShade64.dll", "ReShade.dll") if (p := game / n).is_file()), None)
    erss_dll = game / "ERSS.dll"
    erss_there = erss_dll.is_file() or (game / "ERSS").is_dir()
    out: list[Tool] = []

    if reshade or beside:
        problems = []
        if reshade and gpc:
            problems.append("reshade_proxy_with_gpc")
        elif not reshade and gpc and not _loads_reshade(game / "GPC-Upscaler.ini"):
            problems.append("reshade_off_in_gpc")
        elif not reshade and not gpc and not erss_there:
            problems.append("reshade_nothing_loads_it")
        dll = reshade or beside
        out.append(
            Tool("reshade", "ReShade", file_version(dll), (dll.name,), _when(game / "ReShade.log"), tuple(problems))
        )
    if erss_there:
        loader = next((p for p in proxies if p not in (gpc, reshade)), None)
        problems = [] if loader else ["erss_loader_missing"]  # 5.x runs without an ERSS.dll of its own
        if gpc:
            problems.append("two_upscalers")
        files = tuple(p.name for p in (loader, erss_dll) if p is not None and p.is_file())
        logs = (game / "ERSS" / "ERSS.log", game / "ERSS.log")
        out.append(Tool("erss", "ERSS", file_version(erss_dll), files, _when(*logs), tuple(problems)))
    if gpc:
        problems = ["reshade_missing_for_gpc"] if _loads_reshade(game / "GPC-Upscaler.ini") and not beside else []
        if erss_there:
            problems.append("two_upscalers")
        log = game / "GPC-Upscaler" / "GPC-Upscaler.log"
        out.append(Tool("gpc", "GPC-Upscaler", file_version(gpc), (gpc.name,), _when(log), tuple(problems)))
    return out
