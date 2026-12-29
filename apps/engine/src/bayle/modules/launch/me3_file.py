"""me3's own settings file (me3.toml): what it says for a game. Reads only. me3 takes a launch flag over a profile's
setting, and a profile's over this file, and the file in the player's folder over the one beside me3."""

from __future__ import annotations

import tomllib
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from bayle.modules.games import ports as game_ports

KEYS = ("boot_boost", "skip_logos", "skip_steam_init", "exe")


@dataclass(frozen=True)
class Me3File:
    path: str | None = None  # the file that decides (the last one read); None: there is none
    games: dict[str, dict[str, Any]] = field(default_factory=dict)  # game key -> the KEYS it sets
    problem: str = ""  # why it does not read (me3 skips it then)


def read(me3: Path | None) -> Me3File:
    home = game_ports.me3_profiles_dir("")
    places = [Path(me3).parent.parent / "config" / "me3.toml"] if me3 else []
    places += [home.parent / "me3.toml"] if home else []
    path, games, problem = None, {}, ""
    for p in places:
        try:
            data = tomllib.loads(p.read_text(encoding="utf-8-sig"))
        except OSError:
            continue
        except (tomllib.TOMLDecodeError, UnicodeDecodeError) as e:
            path, problem = str(p), str(e)
            continue
        path = str(p)
        rows = data.get("game")
        for key, row in rows.items() if isinstance(rows, dict) else ():
            if isinstance(row, dict):  # me3 takes a later file's whole table for a game, not key by key
                games[key.lower()] = {k: row[k] for k in KEYS if k in row}
    return Me3File(path, games, problem)
