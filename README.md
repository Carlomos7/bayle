<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/bayle-wordmark-dark.png">
  <img src="docs/assets/brand/bayle-wordmark.png" alt="Bayle, FromSoft Mod Manager" width="480">
</picture>

**An all-in-one toolkit for managing mods, profiles, and saves, with tools for resolving compatibility issues and merging mod changes.**

[![Release](https://img.shields.io/github/v/release/Carlomos7/bayle?include_prereleases&sort=semver)](https://github.com/Carlomos7/bayle/releases/latest)
[![Tests](https://github.com/Carlomos7/bayle/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/Carlomos7/bayle/actions/workflows/test.yml)
[![License: GPL v3](https://img.shields.io/badge/license-GPLv3-blue.svg)](LICENSE)
![Platforms](https://img.shields.io/badge/platform-Windows-lightgrey)

</div>

Bayle Modding Suite (Bayle for short) is a desktop app that manages your me3 profiles and mods, edits mod settings, looks after your saves,
and launches the game. Pick a game and a profile at the top, then press **Launch**.

Bayle is an unofficial fan project and is not affiliated with or endorsed by FromSoftware or Bandai Namco.

## Features

- **Profiles and mods.** Install mods from `.zip`, `.7z`, `.rar`, a `.dll` or a folder, or by drag and drop.
  Reorder them with me3's rules, set per-mod options, and rename or duplicate a profile. Every change can be undone
  from Activity.
- **Mod Configs.** Edit a mod's `.ini`, `.cfg` or `.toml` settings as a form, or open any file in a code editor with
  syntax highlighting, find and replace, and error markers. Seamless Co-op settings have their own panel, with sharing
  for your group.
- **Merging.** Combine several parameter packs into one, and merge files that two mods both ship, against the game's
  own copies. Set up any mod as an overhaul: the launcher merges it on top of the mods before it and rebuilds it when
  they change.
- **Saves.** Check and repair saves, keep a library of save copies, and drag characters between saves or accounts.
  Every write is backed up, verified, and waits for the game to let go of the file.
- **Library.** Keep mods in one shared folder for all your profiles, adopt an existing setup into it, and export or
  import a profile to share it with friends.
- **Launch.** Launch with mods, offline or vanilla. The launcher checks for problems first, rebuilds merged mods that
  are out of date, and warns before you play online with changed game data.
- **Updates.** Signed updates in the app, on a Stable or a Beta channel. If a version can't start, Bayle still offers
  the next update, its logs and a way to report it.

Dark Souls III and Sekiro have placeholder pages until their support lands.

## Download

Get Bayle 6 from [Releases](https://github.com/Carlomos7/bayle/releases): `Bayle_<version>_x64-setup.exe`, installed
per user.

**Requirements:** Windows 10 or 11; Steam with Elden Ring or Nightreign; and
[me3](https://github.com/garyttierney/me3). Setup installs Microsoft Edge WebView2 Runtime if it is missing (Windows 11
includes it). Linux and the Steam Deck come later.

**Coming from Bayle 5?** Uninstall it first, then install Bayle 6: your mods, profiles, saves and Bayle 5's data stay
on your PC. The release notes say how to bring Bayle 5's settings and backups over. Bayle 5 (the Qt app) is kept on the
[`legacy/qt-desktop`](https://github.com/Carlomos7/bayle/tree/legacy/qt-desktop) branch.

Bayle explains itself in the app: **Help › How to use** (F1). The Bayle 5 guide stays on `legacy/qt-desktop`.

<details>
<summary><b>Windows blocked the install</b></summary>

The installer isn't code-signed yet, so SmartScreen or Defender can wrongly flag it. In SmartScreen choose **More
info**, then **Run anyway**. If Defender removed it, open **Windows Security → Virus & threat protection → Protection
history**, find the Bayle entry, and choose **Restore** (or **Allow on device**), then run the setup again. Your
settings and data are kept.

If you can, please share the detection name from Protection history, so we can report the false positive.

</details>

## Building from source

Bayle is being rewritten in Rust; the Python version is kept on
[`legacy/python-engine`](https://github.com/Carlomos7/bayle/tree/legacy/python-engine).

You need [Rust](https://rustup.rs), [Node.js](https://nodejs.org) 22 and [pnpm](https://pnpm.io).

```bash
git clone https://github.com/Carlomos7/bayle.git
cd bayle/apps/desktop/ui && pnpm install
pnpm dev                              # the interface, on sample data
pnpm verify                           # typecheck, lint and build
cd .. && cargo build                  # the app (after pnpm verify: it embeds ui/dist)
```

`apps/desktop/README.md` says what is where. Technical decisions are recorded in [docs/decisions](docs/decisions).

## Contributing

`main` is the only long-lived branch (GitHub Flow). Work happens on short-lived `feat/...`, `fix/...`, `docs/...` and
`chore/...` branches, merged into `main` by pull request (squash merge, the PR title in Conventional Commit form).
Every pull request and push to `main` checks that the interface and the app build.

Versions follow [SemVer 2.0](https://semver.org) (`X.Y.Z`; pre-releases such as `6.0.0-beta.1` on the Beta channel).
A release is built, signed and published by `.github/workflows/desktop-release-build.yml`, and its update manifest is
deployed from the `updates` branch; both wait for the owner's approval. See [CONTRIBUTING.md](CONTRIBUTING.md) and
[CHANGELOG.md](CHANGELOG.md) for the version history.

Issues and pull requests are welcome.

## License

[GNU General Public License v3.0 or later](LICENSE). Third-party notices are in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Credits

- [me3](https://github.com/garyttierney/me3): the mod loader this launcher drives.
- [Seamless Co-op](https://www.nexusmods.com/eldenring/mods/510): the co-op mod whose settings the launcher edits.
- [SoulsFormatsNEXT](https://github.com/soulsmods/SoulsFormatsNEXT), after TKGP's SoulsFormats: file layouts, and the
  animation event (TAE) reader and writer ported from it.
- [Soulstruct](https://github.com/Grimrukh/soulstruct) and [constrata](https://github.com/Grimrukh/constrata) by
  Grimrukh: the talk script (ESD) reader and writer, and the binary structure library.
- [ER-Save-Editor](https://github.com/ClayAmore/ER-Save-Editor) by ClayAmore: save layout and item ID tables.
- [UXM Selective Unpack](https://github.com/Nordgaren/UXM-Selective-Unpack) by Nordgaren, after TKGP's UXM: the game
  archive keys.
- [me3-manager](https://github.com/2Pz/me3-manager) by 2Pz.
- [Tauri](https://tauri.app): the desktop shell, installer and updater.
- Fonts: Cormorant Garamond and Geist.

Full license texts and every bundled library are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
