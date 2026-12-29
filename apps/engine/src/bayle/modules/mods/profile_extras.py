"""What the player keeps with a profile that me3 has no place for: a name for a DLL, a note per mod, the mods whose own settings window
opens before Play, and extra me3 launch options. Kept in the profile's settings.json (see profile_settings), so they
go along when the profile is copied. A mod is known by its entry's path."""

from __future__ import annotations

import shlex
from pathlib import Path

from bayle.errors import OperationError
from bayle.modules.mods import install, profile_settings
from bayle.modules.mods.checks import same_folder
from bayle.modules.mods.profile_edit import entries, read_text, resolve, roots

NOTE_MAX = 2000
NAME_MAX = 80
# Bayle chooses the profile, the game and the save itself; a second one stops me3 from starting.
_OURS = {
    "-p", "--profile", "-g", "--game", "-s", "--steam-id", "-e", "--exe", "--auto-detect", "--savefile", "--online",
    "-h", "--help",
}  # fmt: skip


def ref(entry: dict) -> str:
    return str(entry.get("path") or "").replace("\\", "/").lower()


def program_of(profile: Path, entry: dict) -> Path | None:
    """The mod's own settings window. None for a DLL lying loose among others: the folder is not its own."""
    if not entry.get("path"):
        return None
    there = resolve(profile, entry["path"])
    folder = there.parent if entry["kind"] == "native" else there
    if entry["kind"] == "native" and same_folder(folder, roots(profile, read_text(profile))[1]):
        return None
    name = install.settings_program(folder) if folder.is_dir() else None
    return folder / name if name else None


def read(profile: Path) -> dict:
    """{"mods": [{index, name, note, program, before_play}], "me3_args"}: one row per mod that has any."""
    kept = profile_settings.load(profile)
    notes, before = kept.get("notes") or {}, kept.get("open_before_play") or []
    rows = []
    for e in entries(profile):
        program = program_of(profile, e)
        note = str(notes.get(ref(e)) or "")
        if note or program:
            rows.append(
                {
                    "index": e["index"],
                    "name": e["name"],
                    "note": note,
                    "program": program.name if program else "",
                    "before_play": bool(program) and ref(e) in before,
                }
            )
    return {"mods": rows, "me3_args": str(kept.get("me3_args") or "")}


def names(profile: Path) -> dict[str, str]:
    """The player's own names for DLLs, by ref."""
    return dict(profile_settings.load(profile).get("names") or {})


def set_name(profile: Path, entry: dict, name: str) -> None:
    """Only what Bayle shows: the file and its folder keep their names. "" goes back to the file name."""
    kept = names(profile)
    name = " ".join(name.split())[:NAME_MAX]
    if name and name != entry["name"]:
        kept[ref(entry)] = name
    else:
        kept.pop(ref(entry), None)
    profile_settings.update(profile, names=kept or None)


def set_note(profile: Path, entry: dict, text: str) -> None:
    notes = dict(profile_settings.load(profile).get("notes") or {})
    text = text.strip()[:NOTE_MAX]
    if text:
        notes[ref(entry)] = text
    else:
        notes.pop(ref(entry), None)
    profile_settings.update(profile, notes=notes or None)


def set_before_play(profile: Path, entry: dict, on: bool) -> None:
    before = [r for r in profile_settings.load(profile).get("open_before_play") or [] if r != ref(entry)]
    if on:
        before.append(ref(entry))
    profile_settings.update(profile, open_before_play=before or None)


def renamed(profile: Path, was: dict, now: dict) -> None:
    """A renamed mod keeps its note and switch. The old name's stay too, so undoing the rename finds them."""
    kept = profile_settings.load(profile)
    notes, before = dict(kept.get("notes") or {}), list(kept.get("open_before_play") or [])
    if ref(was) in notes:
        notes[ref(now)] = notes[ref(was)]
    if ref(was) in before and ref(now) not in before:
        before.append(ref(now))
    if notes or before:
        profile_settings.update(profile, notes=notes or None, open_before_play=before or None)


def programs_before_play(profile: Path) -> list[Path]:
    before = profile_settings.load(profile).get("open_before_play") or []
    if not before:
        return []
    rows = [e for e in entries(profile) if ref(e) in before and e.get("enabled", True)]
    return list(dict.fromkeys(p for e in rows if (p := program_of(profile, e)) is not None))


def split_args(text: str) -> list[str]:
    """The launch options as me3 gets them. Raises invalid_value (details: option) for one Bayle sets itself."""
    try:
        parts = [p.strip('"') if p.startswith('"') else p for p in shlex.split(text, posix=False)]
    except ValueError as e:
        raise OperationError("invalid_value", f"The launch options can't be read: {e}.") from e
    for p in parts:
        if p == "--":  # the rest is for the game
            break
        if p.split("=")[0] in _OURS:
            why = "Turn it on in the profile's settings." if p.startswith("--online") else "Bayle sets it itself."
            raise OperationError("invalid_value", f"{p} can't be used here. {why}", {"option": p})
    if parts and not parts[0].startswith("-"):
        raise OperationError("invalid_value", "Launch options start with a dash, like --diagnostics.")
    return parts


def set_me3_args(profile: Path, text: str) -> None:
    split_args(text)
    profile_settings.update(profile, me3_args=text.strip() or None)


def me3_args(profile: Path) -> list[str]:
    """What Play adds; an option an edited file got wrong is left out rather than stopping Play."""
    try:
        return split_args(str(profile_settings.load(profile).get("me3_args") or ""))
    except OperationError:
        return []
