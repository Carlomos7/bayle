"""An overhaul whose DLLs sit in its folders (basic.propose), full paths filled into a settings file (a copy step's
fill), and the config that ships with the launcher."""

import tomllib
from pathlib import Path

import pytest
from test_overhaul_install import World

from bayle.adapters.overhauls import basic, recipes
from bayle.modules.mods import overhaul_install
from bayle.modules.overhauls.config import OverhaulConfig
from bayle.modules.settings.models import LauncherSettings
from bayle.resources import DATA_DIR

MOVEMENT = DATA_DIR / "overhauls" / "nightreign-movement.toml"


@pytest.fixture
def world(tmp_path, monkeypatch):
    return World(tmp_path, monkeypatch)


def write(folder: Path, files: dict[str, bytes]) -> Path:
    for rel, data in files.items():
        (folder / rel).parent.mkdir(parents=True, exist_ok=True)
        (folder / rel).write_bytes(data)
    return folder


def test_dlls_in_folders_are_proposed_and_one_named_by_another_starts_off(tmp_path):
    folder = write(
        tmp_path / "mod",
        {
            "chr/a.txt": b"x",
            "dll/Main.dll": b"MZ" + "Helper.dll".encode("utf-16-le"),
            "dll/sub/helper.dll": b"MZ helper.dll",
        },
    )
    proposed = basic.propose(folder)
    assert {n.file: n.load for n in proposed.natives} == {"dll/Main.dll": True, "dll/sub/helper.dll": False}

    config = basic.make(id="m", label="M", game="eldenring", basic=proposed, folder=folder)
    [build] = config.builds
    assert build.install is not None
    assert [n.file for n in build.install.natives] == ["dll/Main.dll"]
    assert "dll/sub/helper.dll" in {getattr(s, "to", None) for s in build.steps}  # still copied
    assert basic.level(config, folder) == "basic"


def test_dlls_that_name_each_other_still_load(tmp_path):
    folder = write(tmp_path / "m", {"dll/A.dll": b"MZ B.dll", "dll/B.dll": b"MZ A.dll", "parts/x.partsbnd.dcx": b"x"})
    assert [n.load for n in basic.propose(folder).natives] == [True, True]


def test_one_copy_of_a_dll_that_is_there_twice_loads(tmp_path):
    folder = write(
        tmp_path / "m", {"dll/A.dll": b"MZ A.dll", "old/v1/A.dll": b"MZ A.dll", "parts/x.partsbnd.dcx": b"x"}
    )
    assert {n.file: n.load for n in basic.propose(folder).natives} == {"dll/A.dll": True, "old/v1/A.dll": False}


def test_settings_beside_a_nested_dll_are_kept_on_an_update(tmp_path):
    folder = write(tmp_path / "m", {"dll/A.dll": b"MZ", "dll/A.ini": b"[a]", "parts/x.partsbnd.dcx": b"x"})
    assert "dll/A.ini" in basic.propose(folder).keep


def test_load_order_hints_in_a_download(tmp_path):
    from bayle.modules.mods import install

    profile = tmp_path / "p.me3"
    profile.write_text(
        'profileVersion = "v1"\n\n[[natives]]\npath = "x/ersc.dll"\nload_early = true\n', encoding="utf-8"
    )
    mod = write(
        tmp_path / "m", {"fast.dll": b"MZ", "fast.ini": b"; load fast.dll before ersc.dll, and before gone.dll"}
    )
    assert install.native_options(profile, mod) == {
        "fast.dll": {"load_before": [{"id": "ersc.dll", "optional": True}], "load_early": True}
    }


def test_top_level_dlls_still_win(tmp_path):
    folder = write(tmp_path / "mod", {"chr/a.txt": b"x", "Top.dll": b"MZ", "data/other.dll": b"MZ"})
    assert [n.file for n in basic.propose(folder).natives] == ["Top.dll"]


def filled(steps: list[dict]) -> OverhaulConfig:
    return OverhaulConfig.model_validate(
        {
            "overhaul": 1,
            "id": "banks",
            "label": "Banks",
            "short_label": "Banks",
            "game": "eldenring",
            "recognise": {"folder": "Banks", "manifest": "overhaul.json"},
            "builds": [
                {
                    "id": "banks",
                    "match": {"files": ["loader.ini"]},
                    "output": {"mod": "mod"},
                    "steps": steps,
                    "install": {"package": {"id": "banks", "folder": "mod"}, "owned_package_ids": ["banks"]},
                }
            ],
        }
    )


@pytest.mark.parametrize("mark", ["@BANKS@", "@OTHER@"])
def test_fill_writes_the_final_folder(world, mark):
    folder = write(world.tmp / "dl", {"loader.ini": b"dir=@BANKS@\r\n", "sd/a.bnk": b"b"})
    config = filled(
        [
            {"do": "copy", "from": "sd/a.bnk", "to": "mod/sd/a.bnk"},
            {"do": "copy", "from": "loader.ini", "to": "mod/dll/loader.ini", "fill": {mark: "mod/sd"}},
        ]
    )
    preview = overhaul_install.preview_install(world.profile, folder, loc=world.loc, configs=[config])
    assert preview.ok, preview.refusals
    if mark == "@OTHER@":
        with pytest.raises(Exception, match="has no @OTHER@"):
            overhaul_install.install(preview, loc=world.loc)
        return
    overhaul_install.install(preview, loc=world.loc)
    banks = world.base / "Banks" / "mod" / "sd"
    assert banks.is_dir()
    written = (world.base / "Banks/mod/dll/loader.ini").read_bytes()
    assert written == f"dir={banks.as_posix()}\r\n".encode()


def test_the_shipped_movement_config_reads_and_stays_inside_its_folder():
    config = recipes.read(MOVEMENT)
    [build] = config.builds
    assert build.install is not None
    assert [(n.file.rsplit("/", 1)[-1], n.initializer and n.initializer.function) for n in build.install.natives] == [
        ("ReviveHudBootstrap.dll", "NrrHudBootstrapInitialize"),
        ("er_sound_bank_loader.dll", None),
        ("NightreignMovement.dll", "NrmInitialize"),
    ]
    raw = tomllib.loads(MOVEMENT.read_text(encoding="utf-8"))["builds"][0]["steps"]
    paths = [str(v) for s in raw for k, v in s.items() if k in ("from", "to", "file", "patch")]
    assert not [p for p in paths if ".." in p.split("/") or ":" in p or p.startswith("/")]
    assert len({s["file"] for s in raw if "file" in s}) == len([s for s in raw if "file" in s])


def test_merging_overhauls_is_on_by_default():
    assert LauncherSettings().overhaul_install is True
