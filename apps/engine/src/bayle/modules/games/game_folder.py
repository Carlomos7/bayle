"""What players put beside the game's exe themselves: ReShade and the two upscalers (ERSS, GPC-Upscaler). Reads only:
which is there, its version, when it last loaded (each writes a log as it starts), what is missing and what clashes.
No wording here: a problem is a code."""

from __future__ import annotations

import configparser
from dataclasses import dataclass
from pathlib import Path

from bayle.adapters.games.exe import file_version

PROXIES = ("dxgi.dll", "d3d12.dll", "d3d11.dll", "dinput8.dll", "winmm.dll", "version.dll")  # names Windows loads first
OFF = ".bayle-off"  # added to a loader's name while the player has it switched off (game_tools)


@dataclass(frozen=True)
class Tool:
    key: str  # reshade | erss | gpc
    name: str
    version: str | None
    files: tuple[str, ...]  # its loader as it is named here
    last_loaded: float | None  # its log's time; None: it never loaded
    problems: tuple[str, ...]
    on: bool = True
    switch: str = ""  # what switching it changes: its loader's name, "gpc" (GPC-Upscaler starts it) or "" (nothing)
    binds: tuple[tuple[str, str], ...] = ()  # (what it does, "ctrl+home"): the shortcuts it answers to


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


_VK = {
    8: "backspace", 9: "tab", 19: "pause", 32: "space", 33: "pageup", 34: "pagedown", 35: "end", 36: "home",
    45: "insert", 46: "delete", 106: "numpad*", 107: "numpad+", 109: "numpad-", 110: "numpad.", 111: "numpad/",
    **{c: chr(c).lower() for c in (*range(48, 58), *range(65, 91))},
    **{96 + n: f"numpad{n}" for n in range(10)},
    **{111 + n: f"f{n}" for n in range(1, 25)},
}  # fmt: skip


def _ini(path: Path) -> configparser.ConfigParser:
    cfg = configparser.ConfigParser(interpolation=None, strict=False, allow_no_value=True)
    cfg.optionxform = str  # type: ignore[assignment,method-assign]
    try:
        cfg.read_string(path.read_text(encoding="utf-8-sig", errors="replace"))
    except OSError, configparser.Error:
        return configparser.ConfigParser()
    return cfg


def _rows(cfg: configparser.ConfigParser, section: str) -> list[tuple[str, str]]:
    return [(k, v or "") for k, v in cfg.items(section)] if cfg.has_section(section) else []


def _reshade_binds(ini: Path) -> tuple[tuple[str, str], ...]:
    """[INPUT] KeyOverlay=36,0,0,0: a Windows key code, then Ctrl, Shift, Alt."""
    out = []
    for name, value in _rows(_ini(ini), "INPUT"):
        parts = [p.strip() for p in value.split(",")]
        if not name.startswith("Key") or len(parts) != 4 or not all(p.isdigit() for p in parts):
            continue
        key = _VK.get(int(parts[0]))
        if key:
            held = [m for m, p in zip(("ctrl", "shift", "alt"), parts[1:], strict=True) if p != "0"]
            out.append((name[3:], "+".join([*held, key])))
    return tuple(out)


def _gpc_binds(ini: Path) -> tuple[tuple[str, str], ...]:
    cfg = _ini(ini)
    rows = [*_rows(cfg, "Hotkeys"), *(r for r in _rows(cfg, "Interface") if r[0] == "MenuKey")]
    return tuple((k, v.strip().lower()) for k, v in rows if v.strip().lower() not in ("", "none", "off", "0"))


def report(game: Path) -> list[Tool]:
    game = Path(game)
    proxies = [p for n in PROXIES if (p := game / n).is_file()]
    parked = [p for n in PROXIES if (p := game / (n + OFF)).is_file()]
    gpc_off = next((p for p in parked if _says(p, "GPC-Upscaler")), None)
    reshade_off = next((p for p in parked if p != gpc_off and _says(p, "ReShade")), None)
    gpc = next((p for p in proxies if _says(p, "GPC-Upscaler")), None)
    reshade = next((p for p in proxies if p != gpc and _says(p, "ReShade")), None)
    beside = next((p for n in ("ReShade64.dll", "ReShade.dll") if (p := game / n).is_file()), None)
    erss_dll = game / "ERSS.dll"
    erss_there = erss_dll.is_file() or (game / "ERSS").is_dir()
    out: list[Tool] = []

    if reshade or beside or reshade_off:
        problems = []
        by_gpc = not reshade and not reshade_off and gpc is not None
        if reshade_off and not reshade:
            pass  # the player switched it off
        elif reshade and gpc:
            problems.append("reshade_proxy_with_gpc")
        elif not reshade and gpc and not _loads_reshade(game / "GPC-Upscaler.ini"):
            problems.append("reshade_off_in_gpc")
        elif not reshade and not gpc and not erss_there:
            problems.append("reshade_nothing_loads_it")
        dll = reshade or reshade_off or beside
        assert dll is not None
        starter = reshade.name if reshade else reshade_off.name.removesuffix(OFF) if reshade_off else ""
        out.append(
            Tool(
                "reshade",
                "ReShade",
                file_version(dll),
                (dll.name,),
                _when(game / "ReShade.log"),
                tuple(problems),
                bool(reshade) or (not reshade_off and "reshade_off_in_gpc" not in problems),
                "gpc" if by_gpc else starter,
                _reshade_binds(game / "ReShade.ini"),
            )  # fmt: skip
        )
    if erss_there:
        loader = next((p for p in proxies if p not in (gpc, reshade)), None)
        erss_off = None if loader else next((p for p in parked if p not in (gpc_off, reshade_off)), None)
        problems = [] if loader or erss_off else ["erss_loader_missing"]  # 5.x runs without an ERSS.dll of its own
        if gpc:
            problems.append("two_upscalers")
        files = tuple(p.name for p in (loader or erss_off, erss_dll) if p is not None and p.is_file())
        logs = (game / "ERSS" / "ERSS.log", game / "ERSS.log")
        starter = loader.name if loader else erss_off.name.removesuffix(OFF) if erss_off else ""
        out.append(
            Tool("erss", "ERSS", file_version(erss_dll), files, _when(*logs), tuple(problems), not erss_off, starter)
        )
    if gpc_dll := gpc or gpc_off:
        problems = (
            ["reshade_missing_for_gpc"] if gpc and _loads_reshade(game / "GPC-Upscaler.ini") and not beside else []
        )
        if erss_there and gpc:
            problems.append("two_upscalers")
        log = game / "GPC-Upscaler" / "GPC-Upscaler.log"
        out.append(
            Tool("gpc", "GPC-Upscaler", file_version(gpc_dll), (gpc_dll.name,), _when(log), tuple(problems),
                 gpc is not None, gpc_dll.name.removesuffix(OFF), _gpc_binds(game / "GPC-Upscaler.ini"))
        )  # fmt: skip
    return out
