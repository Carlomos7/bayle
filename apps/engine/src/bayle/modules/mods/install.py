"""Installing a mod: what a download or folder contains (package, DLL or profile; its game folders, settings files and documents), the plan the install dialog shows, copying it into the profile's folders and adding its entries, and adding mods already on disk."""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from bayle.modules.games.locate import Locations

import re
import shutil
import time
from pathlib import Path

from bayle.adapters.archives.extract import ARCHIVE_EXTENSIONS, stage
from bayle.adapters.overhauls.basic import INSTALLER_SUFFIXES
from bayle.modules.games import catalog as games
from bayle.modules.mods import configs, naming, operations, overhaul_install
from bayle.modules.mods import profile as profile_tools
from bayle.modules.mods.checks import (
    ACCEPTABLE_FOLDERS,
    IGNORED_DLLS,
    RUNTIME_DLL,
    _children,
    loose_files,
    same_folder,
)
from bayle.modules.mods.models import ModError
from bayle.modules.mods.profile_edit import entries, is_array_form, read_text, rel, resolve, roots, slug
from bayle.modules.mods.profile_writer import ProfileWriter

REGULATION = games.ELDEN_RING.regulation  # the parameter file a package may ship


def detect_kind(folder: Path) -> str:
    """'me3' | 'native' | 'package' | 'unknown' for one folder."""
    folder = Path(folder)
    kids = _children(folder)
    dlls = [c for c in kids if c.is_file() and c.suffix.lower() == ".dll" and c.name.lower() not in IGNORED_DLLS]
    assets = any(c.is_dir() and c.name.lower() in ACCEPTABLE_FOLDERS for c in kids) or (folder / REGULATION).is_file()
    if dlls and not assets:
        return "native"
    if assets:
        return "package"
    if any(p.name.lower() not in IGNORED_DLLS for p in folder.rglob("*.dll")):
        return "native"
    if loose_files(folder):
        return "package"
    if any(folder.rglob("*.me3")):
        return "me3"  # only a profile, no mod files of its own
    return "unknown"


JUNK_FOLDERS = {"__macosx", "screenshots", "images", "docs", "documentation", "readme", "optional files"}


def _is_mod_root(d: Path) -> bool:
    """A folder that is a mod itself: game folders / regulation.bin / loose game files (a package), DLLs (a native)
    or a .me3 (a whole profile) directly inside it."""
    kids = _children(d)
    return (
        any(c.is_dir() and c.name.lower() in ACCEPTABLE_FOLDERS - {"_backup", "_unknown"} for c in kids)
        or (d / REGULATION).is_file()
        or bool(loose_files(d))
        or any(c.is_file() and c.suffix.lower() == ".dll" and c.name.lower() not in IGNORED_DLLS for c in kids)
    )


DOC_SUFFIXES = {
    ".txt",
    ".md",
    ".pdf",
    ".url",
    ".html",
    ".htm",
    ".rtf",
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".bmp",
}

SETTINGS_SUFFIXES = {".ini", ".toml", ".json", ".cfg", ".conf", ".yaml", ".yml", ".xml"}

LOADER_DLLS = {"dinput8.dll", "modengine2.dll", "mod_loader.dll", "me3-mod-host.dll"}  # me3 loads mods itself


def _top_dlls(root: Path) -> list[Path]:
    """The DLLs directly in a mod folder (mod loaders and runtimes left out)."""
    return [
        c for c in _children(root) if c.is_file() and c.suffix.lower() == ".dll" and c.name.lower() not in IGNORED_DLLS
    ]


_SETUP_NAME = re.compile(r"install|setup|merge", re.I)


def overhaul_hint(unpacked: Path, root: Path) -> dict | None:
    """Why a download with game files may be an overhaul (a note for the player, never a decision): {reason, file} with
    reason "installer" (it ships a script named like one) or "regulation_with_dlls"; None otherwise. A script with any
    other name, or an example .me3, says nothing: ordinary mods ship both."""
    unpacked, root = Path(unpacked), Path(root)
    if detect_kind(root) != "package":
        return None
    for p in sorted(p for p in unpacked.rglob("*") if p.is_file()):
        if p.suffix.lower() in INSTALLER_SUFFIXES and _SETUP_NAME.search(p.stem):
            return {"reason": "installer", "file": p.relative_to(unpacked).as_posix()}
    if (root / REGULATION).is_file() and _top_dlls(root):
        return {"reason": "regulation_with_dlls", "file": REGULATION}
    return None


def shipped_profiles(unpacked: Path) -> list[Path]:
    return sorted(p for p in Path(unpacked).rglob("*.me3") if p.is_file())


def pick_dlls(unpacked: Path, root: Path, dlls: list[Path]) -> list[dict]:
    """Which of a download's DLLs me3 should load: [{path (from root), load, why}]. The author's own .me3 decides when
    it lists any of them (why "listed", "not_listed" or "author_off"); without one, a DLL in the folder of a program
    the mod brings along (its Python, a helper .exe) or a known runtime is left out ("bundled"). When that would leave
    nothing, all of them load."""
    unpacked, root = Path(unpacked), Path(root)
    listed: dict[Path, bool] = {}
    for me3 in shipped_profiles(unpacked):
        try:
            shipped = [e for e in entries(me3) if e["kind"] == "native" and e.get("path")]
        except Exception:  # an example that does not read says nothing
            continue
        for e in shipped:
            parts = [x for x in re.split(r"[\\/]", e["path"]) if x not in ("", ".")]
            exact = me3.parent.joinpath(*parts)
            hits = [d for d in dlls if same_folder(d, exact)] or [
                d for d in dlls if d.name.lower() == parts[-1].lower()
            ]
            for d in hits:
                listed[d] = listed.get(d, False) or bool(e.get("enabled", True))

    def bundled(d: Path) -> bool:
        if RUNTIME_DLL.match(d.name):
            return True
        here = d.parent
        while here != root and root in here.parents:
            if any(c.suffix.lower() in {".exe", ".pyd"} for c in _children(here)):
                return True
            here = here.parent
        return False

    rows = []
    for d in dlls:
        if any(listed.values()):
            load = listed.get(d, False)
            why = "listed" if load else "author_off" if d in listed else "not_listed"
        else:
            load = not bundled(d)
            why = "" if load else "bundled"
        rows.append({"path": d.relative_to(root).as_posix(), "load": load, "why": why})
    if rows and not any(r["load"] for r in rows):
        rows = [{**r, "load": True, "why": ""} for r in rows]
    return rows


_PROGRAM = re.compile(r"^(settings?|config(uration)?|configurator)$", re.I)
_WARNS = re.compile(
    r"\b(offline only|only (play |use it )?offline|anti-?cheat|banned?|do not|don't|never|warning|important)\b", re.I
)


def settings_program(folder: Path) -> str | None:
    """The mod's own settings window, by name (Settings.cmd, Config.exe), at the top of its folder."""
    return next(
        (
            c.name
            for c in sorted(_children(Path(folder)), key=lambda c: c.name.lower())
            if c.is_file() and c.suffix.lower() in {".cmd", ".bat", ".exe"} and _PROGRAM.match(c.stem)
        ),
        None,
    )


def author_says(unpacked: Path, limit: int = 4) -> list[str]:
    """The lines of the download's readme that warn about something, as written."""
    out: list[str] = []
    for f in sorted(Path(unpacked).rglob("*")):
        if f.suffix.lower() not in {".txt", ".md"} or not re.match(r"(?i)(readme|install)", f.name):
            continue
        try:
            text = f.read_bytes()[:65536].decode("utf-8-sig", errors="replace")
        except OSError:
            continue
        for line in text.splitlines():
            line = line.strip(" \t#*->|=")
            if 12 <= len(line) <= 220 and _WARNS.search(line) and line not in out:
                out.append(line)
                if len(out) == limit:
                    return out
    return out


def author_settings(profile: Path, unpacked: Path) -> list[dict]:
    """The me3 profile settings the author's example sets differently from this profile: [{key, value, now}]. Shown to
    the player; only the ones they tick are written. savefile is never offered: it would switch saves."""
    now = profile_tools.read_settings(read_text(profile))
    out: dict[str, dict] = {}
    for me3 in shipped_profiles(unpacked):
        try:
            shipped = profile_tools.read_settings(read_text(me3))
        except OSError, ValueError:
            continue
        for k, v in shipped.items():
            if k != "savefile" and now.get(k) != v:
                out.setdefault(k, {"key": k, "value": v, "now": now.get(k)})
    return list(out.values())


def _own_installer(folder: Path, kind: str) -> str | None:
    """The setup program of a download that is one (a tool for the game's folder, not a mod): an .exe or .msi named like
    an installer, with no game files beside it."""
    if kind == "package":
        return None
    for p in sorted(Path(folder).rglob("*")):
        if p.suffix.lower() in {".exe", ".msi"} and re.search(r"(?<!un)(install|setup)", p.stem, re.I):
            return p.name
    return None


def contents(root: Path, kind: str) -> list[dict]:
    """What sits at the top of a mod, grouped, with whether it installs by default:
    game (game folders and files), regulation (regulation.bin), dll, settings (a DLL mod's own files), doc
    (readmes, licences, images), profile (a .me3 shipped as an example), loader (another mod loader's DLL, which me3
    replaces) and other (not recognised: kept as shipped, since a mod may need a file this launcher does not know)."""
    root = Path(root)
    loose = {Path(f).name for f, _ in loose_files(root)}
    has_dlls = kind == "native" or bool(_top_dlls(root))  # a mixed package's DLLs have settings files too
    out = []
    for c in sorted(_children(root), key=lambda x: (x.is_file(), x.name.lower())):
        low, suf = c.name.lower(), c.suffix.lower()
        if c.is_dir():
            if low in ACCEPTABLE_FOLDERS - {"_backup", "_unknown"}:
                group = "game"
            elif kind == "native":
                group = "files"  # a DLL mod's own folder (its data, locale, a helper DLL)
            else:
                group = "other"
        elif low == REGULATION:
            group = "regulation"
        elif c.name in loose:
            group = "game"
        elif suf == ".dll":
            group = "dll" if low not in IGNORED_DLLS else "loader" if low in LOADER_DLLS else "other"
        elif suf == ".me3":
            group = "profile"
        elif has_dlls and (
            suf in SETTINGS_SUFFIXES
            or (suf == ".txt" and not re.match(r"(?i)^(readme|license|licence|changelog|credits)", low))
        ):
            group = "settings"
        elif suf in DOC_SUFFIXES or re.match(r"(?i)^(readme|license|licence|changelog|credits|notice)", low):
            group = "doc"
        else:
            group = "other"
        try:
            size = c.stat().st_size if c.is_file() else sum(x.stat().st_size for x in c.rglob("*") if x.is_file())
        except OSError:
            size = 0
        out.append(
            {
                "name": c.name,
                "group": group,
                "size": size,
                "on": group not in ("doc", "profile", "loader"),
            }
        )
    return out


def extras(top: Path, root: Path) -> list[dict]:
    """Files the archive has beside the mod folder rather than in it (a readme or an example .me3 next to mod/). Not
    part of the mod, so left out unless ticked; a ticked one is copied into the mod's folder. 'extra' is its path
    from the top of the unpacked archive."""
    top, root = Path(top), Path(root)
    out, seen = [], {c.name.lower() for c in _children(root)}
    here = root.parent
    while here == top or top in here.parents:
        for c in sorted(_children(here), key=lambda x: x.name.lower()):
            if not c.is_file() or c.name.lower() in seen:
                continue
            seen.add(c.name.lower())
            suf, low = c.suffix.lower(), c.name.lower()
            doc = suf in DOC_SUFFIXES or re.match(r"(?i)^(readme|license|licence|changelog|credits|notice)", low)
            group = "profile" if suf == ".me3" else "doc" if doc else "other"
            size = c.stat().st_size
            out.append(
                {"name": c.name, "group": group, "size": size, "on": False, "extra": c.relative_to(top).as_posix()}
            )
        if here == top:
            break
        here = here.parent
    return out


def find_roots(folder: Path, max_depth: int = 4) -> list[Path]:
    """Every mod inside an unpacked archive or folder, however it is wrapped: a folder named after the mod, a mod/
    folder next to a readme, or several variants side by side (English/mod and Italian/mod). A mod folder is not
    looked inside further."""
    found: list[Path] = []

    def walk(d: Path, depth: int):
        if _is_mod_root(d):
            if _only_regulation(d) and depth < max_depth:  # a leftover regulation.bin beside the real mod folder
                inner: list[Path] = []
                for c in sorted(_children(d), key=lambda x: x.name.lower()):
                    if c.is_dir() and c.name.lower() not in JUNK_FOLDERS:
                        inner += [r for r in find_roots(c, max_depth - depth - 1) if not _only_regulation(r)]
                if inner:
                    found.extend(inner)
                    return
            found.append(d)
            return
        if depth >= max_depth:
            return
        for c in sorted(_children(d), key=lambda x: x.name.lower()):
            if c.is_dir() and c.name.lower() not in JUNK_FOLDERS:
                walk(c, depth + 1)

    walk(Path(folder), 0)
    return found


def _only_regulation(d: Path) -> bool:
    """A mod folder whose only game file is regulation.bin (no game folders, DLLs or other loose game files)."""
    kids = _children(d)
    return (
        (d / REGULATION).is_file()
        and not any(c.is_dir() and c.name.lower() in ACCEPTABLE_FOLDERS - {"_backup", "_unknown"} for c in kids)
        and not any(c.is_file() and c.suffix.lower() == ".dll" and c.name.lower() not in IGNORED_DLLS for c in kids)
        and all(Path(f).name.lower() == REGULATION for f, _ in loose_files(d))
    )


def find_root(folder: Path) -> Path:
    """The one mod inside (see find_roots); the folder itself when there is none."""
    roots_found = find_roots(folder)
    return roots_found[0] if roots_found else Path(folder)


def detect(source: Path, root: Path | None = None) -> dict:
    """What a folder (already extracted) contains: root, kind, asset folders, DLLs, the .me3 if any. root picks one
    of several mods inside (find_roots); otherwise the first."""
    root = Path(root) if root is not None else find_root(Path(source))
    kind = detect_kind(root)
    kids = _children(root)
    assets = sorted(c.name for c in kids if c.is_dir() and c.name.lower() in ACCEPTABLE_FOLDERS)
    if (root / REGULATION).is_file():
        assets.append(REGULATION)
    dlls = sorted(p for p in root.rglob("*.dll") if p.name.lower() not in IGNORED_DLLS)
    me3 = next(iter(root.rglob("*.me3")), None)
    has_dirs = any(c.is_dir() and c.name.lower() in ACCEPTABLE_FOLDERS for c in kids)
    loose = loose_files(root) if kind == "package" and not has_dirs else []
    for _f, sub in loose:
        label = sub or REGULATION
        if label not in assets:
            assets.append(label)
    msg = root / "msg"
    languages = sorted(c.name for c in _children(msg) if c.is_dir()) if kind == "package" and msg.is_dir() else []
    return {
        "root": root,
        "kind": kind,
        "mixed": kind == "package" and bool(_top_dlls(root)),  # game data and DLLs: both kinds of entries
        "assets": assets,
        "dlls": dlls,
        "me3": me3,
        "loose": loose,
        "languages": languages,
        "size": sum(p.stat().st_size for p in root.rglob("*") if p.is_file()),
    }


def plan_install(
    profile: Path,
    source: Path,
    name: str | None = None,
    pkg_id: str | None = None,
    variant: str | None = None,
    *,
    loc: Locations,
) -> dict:
    """Unpack (archives, into the launcher's temp folder) and describe what install() would do. The unpacked copy is
    kept in the plan ('unpacked'), so replan() can change the folder name, id or variant without unpacking again."""
    profile = Path(profile)
    from bayle.modules import ports

    ports.adopt_legacy_profile_folders(profile.parent)
    staging_root = ports.temp("installing")
    for old in staging_root.iterdir():  # a crash mid-install can leave a temp folder behind
        try:
            if old.is_dir() and time.time() - old.stat().st_mtime > 3600:
                shutil.rmtree(old, ignore_errors=True)
        except OSError:
            pass
    folder, temp = stage(source, staging_root)
    source = Path(source)
    default = source.stem if source.suffix.lower() in (*ARCHIVE_EXTENSIONS, ".dll") else source.name
    return _plan(profile, folder, temp, default, name, pkg_id, variant, loc)


def replan(
    profile: Path,
    plan: dict,
    name: str | None = None,
    pkg_id: str | None = None,
    variant: str | None = None,
    *,
    loc: Locations,
) -> dict:
    """The same unpacked source with another folder name, id or variant."""
    return _plan(
        Path(profile),
        Path(plan["unpacked"]),
        bool(plan.get("staging")),
        plan["default_name"],
        name,
        pkg_id,
        variant,
        loc,
    )


def _plan(profile: Path, folder: Path, temp: bool, default_name: str, name, pkg_id, variant, loc: Locations) -> dict:
    candidates = find_roots(folder)
    labels = []
    for c in candidates:
        try:
            labels.append(c.relative_to(folder).as_posix() or folder.name)
        except ValueError:
            labels.append(c.name)
    pick = labels.index(variant) if variant in labels else 0
    d = detect(folder, candidates[pick] if candidates else folder)
    text = read_text(profile)
    pk_root, nt_root = roots(profile, text)
    base = slug(name) if name else slug(default_name).lower()  # typed names are kept as typed
    if not name and d["kind"] == "native" and len(d["dlls"]) == 1:
        base = slug(Path(d["dlls"][0]).stem)  # a DLL mod's folder is named after its DLL, as the DLL spells it
    if not name and not temp and same_folder(Path(d["root"]).parent, pk_root if d["kind"] == "package" else nt_root):
        base = Path(d["root"]).name  # already in place: keep the folder's own name
    plan = {
        **d,
        "name": base,
        "default_name": default_name,
        "unpacked": folder,
        "staging": folder if temp else None,
        "array_form": is_array_form(text),
        "variants": labels if len(labels) > 1 else [],
        "variant": labels[pick] if labels else "",
    }
    if d["kind"] == "me3":
        plan["error"] = (
            "This is a whole me3 profile, not a mod. Copy its .me3 next to yours and pick it as a profile instead."
        )
        plan["profiles_inside"] = [str(m.relative_to(folder)) for m in folder.rglob("*.me3")]
    elif setup := _own_installer(folder, d["kind"]):
        plan["error"] = (
            f"This download has its own installer ({setup}), so Bayle can't install it as a mod. Unpack it, close the "
            "game and run that installer. The Game folder page then shows what it added."
        )
    elif d["kind"] == "unknown":
        plan["error"] = (
            "No game folders (parts, chr, msg, ...), no regulation.bin, no known game file and no DLL found in here."
        )
    elif d["kind"] == "package":
        plan["dest"] = _same_case(pk_root / base)
        plan["name"] = plan["dest"].name
        ident = slug(pkg_id) if pkg_id else base
        plan["id"] = ident
        plan["entries"] = [{"kind": "package", "id": ident, "path": rel(profile, plan["dest"])}]
        # a mixed package's own DLLs (only those directly in it; nested ones are its files)
        plan["natives"] = pick_dlls(folder, d["root"], _top_dlls(d["root"]))
        taken = {(e.get("id") or "").lower() for e in entries(profile) if e["kind"] == "package"}
        plan["id_taken"] = ident.lower() in taken
    else:
        plan["dest"] = _same_case(nt_root / base)
        plan["name"] = plan["dest"].name
        plan["entries"] = []
        plan["natives"] = pick_dlls(folder, d["root"], d["dlls"])
    if plan.get("dest") and Path(plan["dest"]).exists():
        plan["exists"] = True
        try:
            plan["in_place"] = Path(plan["dest"]).resolve() == Path(d["root"]).resolve()
        except OSError:
            plan["in_place"] = False
    if plan.get("dest") and not plan.get("in_place"):
        problem = folder_problem(Path(plan["dest"]), _deepest(d["root"]))
        if problem:
            plan["name_problem"] = problem
    existing = {resolve(profile, e["path"]).resolve(): e for e in entries(profile) if e.get("path")}
    if plan.get("natives"):
        options = native_options(profile, folder)
        for n in plan["natives"]:
            there = Path(plan["dest"]) / n["path"]
            n["entry"] = {"kind": "native", "path": rel(profile, there), **options.get(there.name.lower(), {})}
            n["listed"] = there.resolve() in existing
            if n["listed"]:  # what the player set stays, over what the author says
                n["listed_as"] = existing[there.resolve()]["path"]
                n["entry"]["load_early"] = bool(existing[there.resolve()].get("load_early"))
        if plan.get("exists") and not plan.get("in_place") and any(n["listed"] for n in plan["natives"]):
            for n in plan["natives"]:  # an update keeps what the player loads now: a DLL they left out stays out
                if n["listed"]:
                    n["load"] = True
                elif n["load"] and (Path(plan["dest"]) / n["path"]).is_file():
                    n.update(load=False, why="left_out")
        plan["entries"] += [n["entry"] for n in plan["natives"] if n["load"]]
    plan["already_listed"] = [
        e["path"] for e in plan.get("entries") or [] if resolve(profile, e["path"]).resolve() in existing
    ]
    if plan.get("already_listed") and plan.get("id_taken"):
        plan["id_taken"] = False  # reinstalling over itself keeps its own id
    if d["kind"] in ("package", "native") and not plan.get("already_listed"):
        from bayle.modules.mods import order as mod_order

        tgt = mod_order.target(profile, loc)
        if tgt is not None and not same_folder(Path(plan["dest"]), tgt["folder"]):
            plan["stay_last"] = tgt["name"]  # new entries go before it; the dialog offers to keep this one after
    if d["kind"] in ("package", "native"):
        plan["contents"] = contents(d["root"], d["kind"]) + extras(folder, d["root"])
        plan["profiles_inside"] = [str(m.relative_to(folder)) for m in folder.rglob("*.me3")]
        plan["overhaul_hint"] = overhaul_hint(folder, d["root"])
        plan["overhaul"] = _overhaul_of(folder, loc)
        plan["author_settings"] = author_settings(profile, folder)
        plan["author_says"] = author_says(folder)
        plan["settings_program"] = settings_program(d["root"])
        plan["own_me3"] = any(p.name.lower() in {"me3.exe", "me3-launcher.exe"} for p in folder.rglob("*.exe"))
    if d["kind"] == "package" and (d["root"] / REGULATION).is_file():
        plan.update(regulation_order(profile, skip=plan.get("dest")))
        from bayle.modules.mods import rebuild as merge

        plan.update(merge.offer(profile, d["root"], plan["regulation_packages"], loc=loc))
    return plan


_ORDER_WORDS = re.compile(r"\bload\s+[`'\"]?([\w.\-]+\.dll)[`'\"]?\s+(before|after)\s+[`'\"]?([\w.\-]+\.dll)", re.I)
_NATIVE_OPTIONS = ("load_early", "initializer", "finalizer", "load_before", "load_after")


def native_options(profile: Path, unpacked: Path) -> dict[str, dict]:
    """How the mod's author says its DLLs load, by DLL name: the options in a .me3 the download ships as an example, and
    "load a.dll before b.dll" in its notes or settings (only for a b.dll the profile has; a starts early when b does,
    as me3 puts early DLLs first). Every dependency is optional, so a mod that is not there never stops me3."""
    out: dict[str, dict] = {}
    files = [p for p in Path(unpacked).rglob("*") if p.is_file()]
    for f in (p for p in files if p.suffix.lower() == ".me3"):
        try:
            shipped = entries(f)
        except Exception:  # an example that does not read says nothing
            continue
        for e in shipped:
            opts = {k: e[k] for k in _NATIVE_OPTIONS if e.get(k)}
            if e["kind"] == "native" and e.get("path") and opts:
                for k in ("load_before", "load_after"):
                    if k in opts:
                        opts[k] = [{"id": d["id"], "optional": True} for d in opts[k]]
                out[re.split(r"[\\/]", e["path"])[-1].lower()] = opts
    here = {Path(e["path"]).name.lower(): e for e in entries(profile) if e["kind"] == "native" and e.get("path")}
    for f in (p for p in files if p.suffix.lower() in {".txt", ".md", ".ini", ".toml"} and p.stat().st_size < 262144):
        for mine, side, other in _ORDER_WORDS.findall(f.read_text(encoding="utf-8", errors="replace")):
            there = here.get(other.lower())
            if there is None or mine.lower() == other.lower():
                continue
            opts = out.setdefault(mine.lower(), {})
            deps = opts.setdefault(f"load_{side.lower()}", [])
            if all(d["id"].lower() != other.lower() for d in deps):
                deps.append({"id": Path(there["path"]).name, "optional": True})
            if side.lower() == "before" and there.get("load_early"):
                opts["load_early"] = True
    return out


def _same_case(dest: Path) -> Path:
    """dest, spelled as the folder already there whose name differs only in case: an update keeps the folder's own
    spelling, and a case-sensitive drive doesn't get the same mod twice under two spellings."""
    if not dest.parent.is_dir():
        return dest
    low = dest.name.lower()
    return next((c for c in _children(dest.parent) if c.is_dir() and c.name.lower() == low), dest)


def folder_problem(dest: Path, inside: int | None = None) -> str | None:
    """Why a new mod folder can't be dest (the folder rules every install follows): a name Windows refuses, one of
    the launcher's own folder names, or a path too long once the mod's deepest file (inside characters below it) is
    in; None when it is fine."""
    why = naming.unsafe(dest.name)
    if why:
        return f"Pick another folder name: {why}."
    if dest.name.lower() in naming.reserved():
        return f"Pick another folder name: {dest.name} is a name the launcher uses for its own folders."
    return naming.path_problem(dest, inside)


def _overhaul_of(folder: Path, loc: Locations) -> dict | None:
    """The overhaul config that describes the download, if one does: {id, label, version, verified}, or {refusal}
    when one fits it but not this version or edition (no opt-in: the way out is named); None when none fits."""
    from bayle.adapters.overhauls import recipes

    try:
        found = overhaul_install.find_download(folder, loc.game.key, recipes.load(loc.game.key))
    except overhaul_install.NotAnOverhaul:
        return None
    except overhaul_install.OverhaulError as e:
        return {"refusal": str(e)}
    cfg = found.config
    return {"id": cfg.id, "label": cfg.label, "version": found.version, "verified": recipes.verified(cfg.id)}


def regulation_order(profile: Path, skip: Path | None = None) -> dict:
    """The enabled packages that ship a regulation.bin, in me3's effective load order. me3 serves one regulation.bin:
    the last of these. {regulation_packages: [{index, name}], regulation_winner: name or None}. skip leaves out the
    package in that folder (the mod being reinstalled)."""

    profile = Path(profile)
    text = read_text(profile)
    items = {e["index"]: e for e in entries(profile)}
    order = profile_tools.me3_order(profile, text).rows
    by_id = {
        (e.get("id") or Path(e.get("path") or "").name).lower(): e for e in items.values() if e["kind"] == "package"
    }
    ships = []
    for row in order:
        e = by_id.get(str(row["id"]).lower())
        folder = resolve(profile, e["path"]) if e else None
        if skip is not None and folder is not None and same_folder(folder, Path(skip)):
            continue
        if e and folder is not None and e.get("enabled", True) and (folder / REGULATION).is_file():
            ships.append({"index": e["index"], "name": e["name"]})
    return {"regulation_packages": ships, "regulation_winner": ships[-1]["name"] if ships else None}


def _copy_into(plan: dict, into: Path) -> None:
    """The mod's files, as the plan picked them, into a new folder `into`."""
    loose = {Path(f).name: sub for f, sub in (plan.get("loose") or [])}
    skip = {n.lower() for n in plan.get("exclude") or []}
    root = Path(plan["root"])

    def left_out(folder, names):
        junk = {"__MACOSX", "Thumbs.db", ".DS_Store"}
        top = Path(folder) == root
        return [n for n in names if n in junk or (top and n.lower() in skip)]

    if loose:
        # loose game files go into the folder the game serves them from; everything else copies as it is
        into.mkdir(parents=True, exist_ok=True)
        for c in _children(root):
            if c.name.lower() in skip:
                continue
            sub = loose.get(c.name)
            if c.is_file() and sub is not None:
                target = (into / sub) if sub else into
                target.mkdir(parents=True, exist_ok=True)
                shutil.copy2(c, target / c.name)
            elif c.is_dir():
                shutil.copytree(c, into / c.name, ignore=left_out)
            else:
                shutil.copy2(c, into / c.name)
    else:
        shutil.copytree(root, into, ignore=left_out)
    for c in plan.get("contents") or []:  # ticked files from beside the mod folder
        if c.get("extra") and c["name"].lower() not in skip:
            shutil.copy2(Path(plan["unpacked"]) / c["extra"], into / c["name"])


def install(profile: Path, plan: dict, overwrite: bool = False, then=None, *, loc: Locations) -> dict:
    """Install the mod as one recoverable operation (see mods.operations): its files are copied into a staging
    folder beside their place and the new profile text is worked out, nothing live changing; then the folder takes
    its place (an existing one, on an update, is kept aside for a rollback) and the profile is written under one
    journal. then(): work that needs the new state (a rebuild); when it fails, the whole install is undone. Returns
    {dest, entries, backup, in_place, order_problem, operation, update, kept}."""

    profile = Path(profile)
    if plan.get("error") or plan.get("name_problem"):
        raise ModError(plan.get("error") or plan["name_problem"])
    dest = Path(plan["dest"])
    in_place = bool(plan.get("in_place"))
    update = dest.exists() and not in_place
    if update and not overwrite:
        raise ModError(f"{dest.name} already exists in {dest.parent}")
    with operations.lock(profile):
        operations.recover(profile)
        op = operations.start(profile, f"{'update' if update else 'install'} of {plan['name']}")
        try:
            out = _prepare(profile, plan, dest, in_place, update, op, loc)
        except BaseException:
            op.discard()
            raise
        operations.commit(op, then)
    if plan.get("staging"):
        shutil.rmtree(plan["staging"], ignore_errors=True)
    return out


def _prepare(profile: Path, plan: dict, dest: Path, in_place: bool, update: bool, op, loc: Locations) -> dict:
    """Stage install()'s files and profile text in op. Nothing live changes."""

    skip = {n.lower() for n in plan.get("exclude") or []}
    kept: list[str] = []
    staged = dest
    if not in_place:
        staged = dest.with_name(f".{dest.name}.staging-{op.id}")
        _copy_into(plan, staged)
        configs.keep_installed(profile, dest, staged)
        if update:
            kept = operations.keep_user_edits(profile, dest, staged)
        op.replace_folder(dest, staged)
    writer = ProfileWriter(profile, loc)
    listed = set(plan.get("already_listed") or [])
    added = [
        e
        for e in plan["entries"]
        if e["path"] not in listed
        and not (e["kind"] == "native" and Path(e["path"]).relative_to(rel(profile, dest)).parts[0].lower() in skip)
    ]
    after_it = bool(plan.get("after_overlay"))  # kept after the mod that must stay last on purpose
    before = plan.get("insert_before")  # a package's name: where it is now, not where it was when the plan was made
    if isinstance(before, str):
        before = writer.find("package", before)
    deepest = _deepest(staged)
    for e in added:
        # a package goes where the plan says; a DLL above the DLLs of the mod that must stay last
        writer.add_entry(
            e["kind"], e, before=before if e["kind"] == "package" else None, after_last=after_it, deepest=deepest
        )
    changed = bool(plan.get("apply_settings"))
    for path, early in (plan.get("listed_natives") or {}).items():  # DLLs already in the profile the player changed
        at = next((i["index"] for i in writer.entries() if i["kind"] == "native" and i.get("path") == path), None)
        if at is None:
            continue
        changed = True
        if early is None:
            writer.remove_entry(at)
        else:
            writer.set_options(at, {"load_early": early})
    for k, v in (plan.get("apply_settings") or {}).items():
        writer.set_setting(k, v)
    problem = None
    bak = None
    if added or changed:
        change = writer.plan(f"before installing {plan['name']}")
        bak = writer.commit(change, operation=op)
        problem = change.notes.get("order_problem")
    out = {
        "dest": dest,
        "entries": added,
        "backup": bak,
        "in_place": in_place,
        "order_problem": problem,
        "operation": str(op.dir),
        "update": update,
        "kept": kept,
    }
    operations.describe(op, profile, plan, dest, in_place, update, added, kept)
    return out


def add_existing(profile: Path, folders: list[Path], kind: str = "package", *, loc: Locations) -> dict:
    """List files that already sit in place as entries, last in the load order. Nothing is copied. Packages are
    folders and get an id from the path below the packages folder ('improved-textures/architecture' ->
    improved-textures-architecture); natives are DLL files, named by their file."""
    profile = Path(profile)
    writer = ProfileWriter(profile, loc)
    pk_root, _nt = roots(profile, writer.text)
    have = {(e.get("id") or "").lower() for e in writer.entries() if e["kind"] == "package"}
    added = []
    for f in folders:
        f = Path(f)
        if kind == "native":
            row = {"kind": "native", "path": rel(profile, f)}
            writer.add_native(row["path"])
            added.append(row)
            continue
        try:
            below = f.resolve().relative_to(pk_root.resolve())
        except OSError, ValueError:
            below = Path(f.name)
        ident = slug("-".join(below.parts)) or slug(f.name)
        base, n = ident, 2
        while ident.lower() in have:
            ident, n = f"{base}-{n}", n + 1
        have.add(ident.lower())
        row = {"kind": "package", "id": ident, "path": rel(profile, f)}
        writer.add_package(ident, row["path"], deepest=_deepest(f))
        added.append(row)
    if not added:
        return {"entries": [], "backup": None, "order_problem": None}
    change = writer.plan("before adding existing mods")
    bak = writer.commit(change)
    return {"entries": added, "backup": bak, "order_problem": change.notes.get("order_problem")}


def _deepest(folder: Path) -> int:
    """The longest path of a file below folder, from folder, in characters (for the writer's Paths rule)."""
    try:
        return max((len(p.relative_to(folder).as_posix()) for p in Path(folder).rglob("*") if p.is_file()), default=0)
    except OSError:
        return 0
