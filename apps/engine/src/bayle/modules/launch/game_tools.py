"""Changing the tools beside the game's exe (see game_folder): switch one off and on, keep a copy of its files, put a
copy back, and add one from a download. Only a tool's own files are ever touched, never the game's. Whatever a change
replaces is copied first into <data>/game-folder/<game>/<id>/ with a manifest, so it can be put back; nothing is
deleted (a file a restore takes out goes into a copy of its own). Raises OperationError; no wording here."""

from __future__ import annotations

import json
import os
import re
import shutil
import time
from dataclasses import dataclass
from pathlib import Path

from bayle.adapters.archives.extract import ARCHIVE_EXTENSIONS, stage
from bayle.errors import OperationError
from bayle.modules import ports
from bayle.modules.games import game_folder

OFF = game_folder.OFF
_OWN = {  # what belongs to each tool besides its loader; a name ending in / is a folder
    "reshade": ("ReShade64.dll", "ReShade.dll", "ReShade.ini", "ReShadePreset.ini"),
    "erss": ("ERSS.dll", "ERSS.ini", "ERSS/"),
    "gpc": ("GPC-Upscaler.ini", "GPC-Upscaler/"),
}
_SETTINGS = {".ini", ".json", ".toml", ".cfg"}
_SKIP = {".log", ".txt", ".md", ".url", ".pdf"}
_GAMES_OWN = re.compile(
    r"(?i)^(eldenring|nightreign|start_protected_game)\.exe$|^regulation\.bin$|^easyanticheat|^oo2core|\.(bdt|bhd)$"
    r"|^(sd|movie|parts|chr|map|msg|param|script|sfx|menu|event)$|^steam_api"
)
_LOAD = re.compile(r"(?ims)(^\[ReShade\][^\[]*?^[ \t]*Load[ \t]*=[ \t]*)(\w+)")


@dataclass(frozen=True)
class Copy:
    id: str
    key: str  # the tool
    name: str
    made: float
    why: str  # copy | install | restore
    files: int


def _tool(game: Path, key: str) -> game_folder.Tool:
    found = next((t for t in game_folder.report(game) if t.key == key), None)
    if found is None:
        raise OperationError("not_found", "That tool is not in the game's folder.", {"key": key})
    return found


def _files(game: Path, key: str) -> list[str]:
    """The tool's files here, from the game's folder; logs are left out."""
    out: list[str] = []
    for name in _OWN[key]:
        p = game / name.rstrip("/")
        if name.endswith("/"):
            out += [f.relative_to(game).as_posix() for f in p.rglob("*") if f.is_file()] if p.is_dir() else []
        elif p.is_file():
            out.append(name)
    found = next((t for t in game_folder.report(game) if t.key == key), None)
    out += [f for f in (found.files if found else ()) if f not in out and (game / f).is_file()]
    return [f for f in out if Path(f).suffix.lower() != ".log"]


def _home(game_key: str) -> Path:
    return ports.data_root() / "game-folder" / game_key


def _inside(game: Path, name: str) -> Path:
    p = game / name
    if Path(name).is_absolute() or not p.resolve().is_relative_to(game.resolve()):
        raise OperationError("invalid_params", "That file is not in the game's folder.", {"file": name})
    return p


def _keep(game: Path, game_key: str, key: str, name: str, why: str, files: list[str], added: list[str]) -> Path:
    """Copy files into a new copy folder; the manifest goes last, so a half-made copy is never offered."""
    home = _home(game_key)
    base = f"{key}-{time.strftime('%Y%m%d-%H%M%S')}"
    folder, n = home / base, 2
    while folder.exists():
        folder, n = home / f"{base}-{n}", n + 1
    for f in files:
        to = folder / "files" / f
        to.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(game / f, to)
    folder.mkdir(parents=True, exist_ok=True)
    data = {"key": key, "name": name, "made": time.time(), "why": why, "files": files, "added": added}
    (folder / "copy.json").write_text(json.dumps(data, indent=2), encoding="utf-8")
    return folder


def _read(folder: Path) -> dict | None:
    try:
        d = json.loads((folder / "copy.json").read_text(encoding="utf-8"))
        return d if d["key"] in _OWN and isinstance(d["files"], list) and isinstance(d["added"], list) else None
    except OSError, ValueError, KeyError, TypeError:
        return None


def copies(game_key: str) -> list[Copy]:
    home = _home(game_key)
    found = [(f.name, d) for f in (home.iterdir() if home.is_dir() else ()) if (d := _read(f)) is not None]
    out = [Copy(i, d["key"], d["name"], float(d["made"]), d["why"], len(d["files"])) for i, d in found]
    return sorted(out, key=lambda c: -c.made)


def keep_copy(game: Path, game_key: str, key: str) -> None:
    tool = _tool(game, key)
    _keep(game, game_key, key, tool.name, "copy", _files(game, key), [])


def switch(game: Path, game_key: str, key: str, on: bool) -> None:
    """Off renames the DLL Windows starts it by (dxgi.dll.bayle-off); on names it back. ReShade started by GPC-Upscaler
    is switched in GPC-Upscaler's own settings instead (copied first)."""
    tool = _tool(game, key)
    if tool.on == on:
        return
    if tool.switch == "gpc":
        ini = game / "GPC-Upscaler.ini"
        text = ini.read_bytes().decode("utf-8", errors="surrogateescape")
        new, n = _LOAD.subn(lambda m: m[1] + ("true" if on else "false"), text, count=1)
        if not n:
            raise OperationError("cannot_switch", "GPC-Upscaler's settings have no ReShade switch.", {"key": key})
        _keep(game, game_key, "gpc", "GPC-Upscaler", "copy", [ini.name], [])
        _write(ini, new.encode("utf-8", errors="surrogateescape"))
        return
    if not tool.switch:
        raise OperationError("cannot_switch", "Nothing in the folder starts it.", {"key": key})
    now = game / (tool.switch + ("" if tool.on else OFF))
    to = game / (tool.switch + (OFF if tool.on else ""))
    if to.exists():
        raise OperationError("name_taken", f"{to.name} is already there.", {"file": to.name})
    os.rename(now, to)


def _write(path: Path, data: bytes) -> None:
    tmp = path.with_name(path.name + ".bayle-new")
    tmp.write_bytes(data)
    os.replace(tmp, path)


def restore(game: Path, game_key: str, copy_id: str) -> None:
    """Put a copy's files back. The files there now are copied first; the ones its install added are taken out."""
    folder = _home(game_key) / copy_id
    d = _read(folder) if copy_id == Path(copy_id).name else None
    if d is None:
        raise OperationError("not_found", "That copy is not there.", {"id": copy_id})
    targets = [(folder / "files" / f, _inside(game, f)) for f in d["files"]]
    if missing := [src.name for src, _ in targets if not src.is_file()]:
        raise OperationError("copy_damaged", "Files of that copy are gone.", {"files": missing})
    # the same DLL under its other name (switched off or on since the copy) goes too, or the tool would be there twice
    twins = [f.removesuffix(OFF) if f.endswith(OFF) else f + OFF for f in d["files"]]
    added = [f for f in (*d["added"], *twins) if _inside(game, f).is_file()]
    now = sorted({*(f for f in d["files"] if (game / f).is_file()), *added})
    _keep(game, game_key, d["key"], d["name"], "restore", now, [f for f in d["files"] if f not in now])
    for src, to in targets:
        to.parent.mkdir(parents=True, exist_ok=True)
        _write(to, src.read_bytes())
    for f in added:
        if f not in d["files"]:
            (game / f).unlink()  # its bytes are in the copy just made


def is_setup(source: Path) -> bool:
    return source.suffix.lower() == ".exe"


def prepare_setup(game: Path, game_key: str) -> None:
    """Before a tool's own installer runs: a copy of every tool already here."""
    for t in game_folder.report(game):
        _keep(game, game_key, t.key, t.name, "copy", _files(game, t.key), [])


def install(game: Path, game_key: str, source: Path) -> dict:
    """Copy a tool from its download (an archive or a folder) beside the game's exe: {name, kept}. The player's own
    settings files stay (kept). Raises not_a_tool (nothing in it is ReShade, ERSS or GPC-Upscaler), touches_game
    (it would replace a file of the game), name_taken (another tool uses its DLL's name)."""
    if source.suffix.lower() not in ARCHIVE_EXTENSIONS and not source.is_dir():
        raise OperationError("not_a_tool", "Pick a .zip, .7z or .rar.")
    folder, temp = stage(source, ports.temp("installing"))
    try:
        bases = sorted({p.parent for p in folder.rglob("*.dll")}, key=lambda p: len(p.parts))
        base, tool = next(((b, t[0]) for b in bases if (t := game_folder.report(b))), (None, None))
        if base is None or tool is None:
            raise OperationError("not_a_tool", "This is not ReShade, ERSS or GPC-Upscaler.")
        here = next((t for t in game_folder.report(game) if t.key == tool.key), None)
        if here is not None and not here.on:
            raise OperationError("tool_off", f"{tool.name} is here but off. Turn it on first, then update it.")
        names = [
            p.relative_to(base).as_posix()
            for p in sorted(base.rglob("*"))
            if p.is_file() and not (p.parent == base and p.suffix.lower() in _SKIP)
        ]
        if bad := [n for n in names if _GAMES_OWN.search(n.split("/")[0])]:
            raise OperationError("touches_game", "It would replace the game's own files.", {"files": bad[:5]})
        mine = {f.lower() for f in _files(game, tool.key)}
        there = [n for n in names if _inside(game, n).exists()]
        if other := [n for n in there if n.lower() in game_folder.PROXIES and n.lower() not in mine]:
            raise OperationError("name_taken", f"Another tool already uses {other[0]}.", {"file": other[0]})
        kept = [n for n in there if Path(n).suffix.lower() in _SETTINGS]
        write = [n for n in names if n not in kept]
        copy = _keep(
            game, game_key, tool.key, tool.name, "install", [n for n in there if n not in kept],
            [n for n in write if n not in there],
        )  # fmt: skip
        try:
            for n in write:
                (game / n).parent.mkdir(parents=True, exist_ok=True)
                _write(game / n, (base / n).read_bytes())
        except OSError as e:
            restore(game, game_key, copy.name)
            raise OperationError("install_failed", str(e)) from e
        return {"name": tool.name, "kept": kept}
    finally:
        if temp:
            shutil.rmtree(folder, ignore_errors=True)
