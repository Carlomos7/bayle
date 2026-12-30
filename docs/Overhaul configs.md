# Overhaul configs (for mod authors)

An overhaul is a mod that must load after the others and ships merged copies of game files other mods also change
(a mod that rebuilds merged files, for example). The launcher describes each one in a config: one TOML file saying how
to recognise the mod and, optionally, how the launcher can build it itself. It never runs anything from a mod's
download. Nothing about a
particular overhaul is in the launcher's code.

The launcher ships a config for Nightreign Movement LITE (`apps/desktop/src-tauri/resources/overhauls`), shown as
verified. To add one, choose **Merge it as an overhaul** when installing a mod, or put a file in the `overhauls` folder
of the launcher's data folder. A config shown as "your config" is one of these. A file that does not read, or does not fit the format, is left out and the
others still load. Editors can check a file against `apps/desktop/src-tauri/resources/schemas/overhaul.schema.json`.

```toml
overhaul = 1                     # the version of this format
id = "my-overhaul"
label = "My Overhaul"
short_label = "Mine"             # where space is short (the Play page's summary)
game = "eldenring"               # the game's key: eldenring, nightreign, ...

[recognise]
folder = "MyOverhaul"            # its own folder beside the me3 profile (or in the game folder)
manifest = "overhaul.json"        # the manifest kept in that folder (the launcher writes it; an installation.json
                                 # another installer left there is recognised and left alone)
mod_ids = ["my-overhaul", "myoverhaul.dll"]  # profile entries meaning a setup includes it
profile_marks = ["myoverhaul"]   # text marking its profile entries (case aside)
installer_folders = [".myoverhaul-setup"]  # what its own installer keeps beside the profile (optional)
installer_backups = "MyOverhaul Backups"   # its installer's backups of the profile (optional)

[[builds]]                       # one per edition the launcher builds itself; none is fine
id = "my-overhaul-lite"          # written into the build's manifest as "recipe"
requires = [                     # other mods it needs, present and switched on (none is fine)
  { native = "ersc.dll", label = "Seamless Co-op", enable_if_off = true,
    candidates = ["{profile_dir}/SeamlessCoop/ersc.dll", "{game_dir}/SeamlessCoop/ersc.dll"] },
]

[builds.match]
files = ["edition.json", "payload/my-overhaul.dll"]
json = [{ file = "edition.json", key = "edition", equals = "LITE" }]
version = { file = "edition.json", key = "version" }
versions = ["1.2.0"]

[builds.sources]                 # download path -> "<role>/<path>": what its builds read, by role
"payload/mod/**" = "merge/**"
"payload/strings/*.json" = "text/*.json"
"payload/my-hook.hks" = "hooks/my-hook.hks"
"payload/fallback/**" = ""       # left out

[builds.runtime]                 # download path -> path in its own folder: what it runs with
"payload/*.dll" = "*.dll"
"payload/ui/**" = "ui/**"

[builds.output]
mod = "mod"
report = "merge-report.txt"
manifest = "installation.json"

[[builds.steps]]
do = "copy_tree"
from = "payload/ui"
to = "ui"
```

## Recognising it

The Play page offers each installation it finds (`folder`/`manifest` beside the me3 profiles, or in the game folder) as
a profile of its own, launched as its installer set it up. It says a profile includes the overhaul when the profile was
started from its manifest, its folder is beside the profile, or the profile has one of `mod_ids`. An offline launch
with **Skip the overhaul too** turns off the profile entries containing one of `profile_marks`.

## Builds: the launcher builds it itself

### Other mods it needs

`requires` lists the mods a build needs in the profile, present and switched on: `native` names a DLL by its file
name, `package` a package by its id (its folder's name when it has none), case aside. `label` is how messages name
it. The build is refused while one is missing or switched off ("My Overhaul needs Seamless Co-op (ersc.dll) switched
on in the profile."); an install adds it or switches it on as described under *Installing it into a profile*
(`enable_if_off`, `candidates`, where `{profile_dir}` and `{game_dir}` are filled in). The launcher also keeps it on
afterwards: a later change to the profile that would switch off or remove what an overhaul's entries need is
refused. Requirements are the mod author's to declare: the launcher never adds one on a mod's behalf, and a
config without `requires` needs nothing. (Before 3.20 this was
`[builds.install.seamless]`; a config still using it is left out, and the launcher says why.)

For a mod whose download holds the files to merge, the launcher does the merge itself. Nothing from the download runs:
every merge is the launcher's. A setup that another installer made is left as it is.

`match` recognises the download (files that must be there, values in its JSON files) and the versions the build was
written for; another version is refused, and the message says so. The output is the folder holding the package's `mod`
folder. Steps, in order:

| `do` | What it does |
|---|---|
| `copy_tree`, `copy` | Files of the download (`from`) into the output (`to`) as they are. |
| `copy` with `fill` | The same, with each marker text in the file replaced by the full path of a file or folder of the output: `fill = { "@BANKS@" = "mod/sd" }`. |
| `config` | A settings file of the player's: kept when it is there, with only the keys a newer default adds; else the default. |
| `merge` | One file merged by the launcher: the last package before it that ships `file`, then the mod's copy (`patch`), against the game's copy (archives file by file, text entry by entry); with no package shipping it, the mod's copy as it is. |
| `text` | A text archive: the mod's strings (`texts`, a JSON object of text ID to string, by `each` folder, `*` for the rest) set in its `table` (the table's file name in the binder, any case) of the game's own copy, then merged like `merge`. A file the game's archives lack stops the build (the launcher never falls back to a copy in the download). |
| `params` | `regulation.bin`: the launcher's row-by-row combine of that package's copy and the mod's (`patch`) against the game's. |
| `hook` | A script fragment: the packages' own `folder` (for example `action/script`) copied in load order, then `fragment` appended to `entry` (the last package's copy, or `base` up to `base_until` when no package has one). Several `hook` steps for one entry are appended in their order, each wrapping the one before (a fragment that keeps the current `Update` and defines its own wraps the previous hook's). `markers` lists text that means the script already contains the fragment, which is refused (`refuse_text` says why). A compiled entry script (Lua bytecode) is refused, and so is a result that does not compile as Lua 5.1 (checked, never run; the message names the file, the line and the mod whose part it is); packages shipping different entry scripts are a clash, recorded in the report. The report also warns about calls of functions defined nowhere the game looks (the script, the game's shared scripts, the game's own functions) and `env`/`act` IDs the game doesn't handle; `natives` lists the functions the mod's own DLL gives the script (`"ExampleNative"`, or a prefix `"Example*"`), which are then not reported; nor are calls the script makes only after testing the function is there
(`type(F) == "function"`, `F ~= nil`). A `0x…hl` number is refused: the game never compiles one. Code is never
merged. Part of a mod's config (advanced), not a player setting. Before 3.20 this was `script_append` (`append` is now `fragment`, `refuse` is `markers`). |
| `remove` | Leftovers, a `glob` below the output's `mod` folder. |

`merge`, `text` and `params` take `each` to repeat (`{each}` in their paths): `each = { folders_in = "…" }` once per folder in the download, or `each = { game = "languages" }` once per text language of the game (its data, `data/games/<game>.json`); `except` leaves names out of either.
Only the **last** enabled package before it that ships a file is merged with the
mod's copy. Files no format rule covers (behaviour and animation data, `.hkx`) are taken whole, three-way: changed
by one side, its copy; changed differently by both, the mod's copy and a clash. Clashes and the rules' notes are
written to the build's report (`merge-report.txt`).

Only the files the steps name are taken from the download, with one addition: licence and notice files the
download ships (`LICENSE*`, `NOTICE*`, `COPYING*`, third-party notices, a `licenses/` folder), beside a DLL a `copy`
step takes or at the download's top, are copied next to that DLL when present, since their licences ask for them to
travel with the binaries. None is required. What the download says about itself (the values `match.json` checks, its
`version`) is read once, when it is matched, and written into the build's manifest.

The build runs in a staging folder beside the output and replaces it by renaming; the build it replaced is kept in
`.roundtable-build/previous` for Undo rebuild. The manifest records each source's path and sha256, so the launcher
can tell when a build is out of date. The inputs are only read and the profile is never written.

The launcher adds what the build was made for under `inputs` in that manifest: the game's own files it merged
against (the archive indexes and `regulation.bin`, with the version it names), a sha256 of the build as written in
the config, and the launcher's merging rules. When any of them changes, the build is out of date and is rebuilt
before Play ("the game was updated since the last build", "My Overhaul's config changed since the last build"). Only
what the build does counts: a comment, `[builds.install]`, `[builds.sources]` or `[builds.runtime]` changes nothing.
A build made before 3.21 has no `inputs` and is rebuilt once.

### Where its files go: `[builds.sources]` and `[builds.runtime]`

The launcher keeps an overhaul in a layout of its own: the files its builds read in `sources/<id>/`, by role, and
the files it runs with in `overhauls/<id>/`. These two tables say where each file of the download goes, so the
download's own layout is translated once, by data. Since 3.21 they are read and checked; the build above still
reads the download as it is (installing into the launcher's folder comes later).

| Role | What the build does with it |
|---|---|
| `merge` | Files at game paths, merged on top of the profile's packages. |
| `text` | Strings, one file per language. |
| `hooks` | Script fragments appended to a game script. |
| `base` | Fallbacks, used only when no package has the file. |

Each key is a path in the download with `/`; `*` stands for any part of one folder or file name, and `**` (a whole
folder name) for any number of folders. Each value is where matching files go: in `[builds.sources]` it starts with
a role (`merge/...`), in `[builds.runtime]` it is a path in the overhaul's own folder, and it repeats the key's
wildcards in the same order, filled with what they matched. A value of `""` leaves the files out (for example copies
of the game's own files the launcher reads from the game instead). When several keys of one table match a file, the
one with the most fixed characters wins, so a file named in full beats a folder's `**`; two keys that match a file
equally well, or two files that would land in one place, are refused. Matching ignores case. A file may be in both
tables. Files neither table takes are not kept (the mod's installer, its tools, its own metadata).

The download's identity is a sha256 over exactly the files the two tables take, at their download paths, before
translation; files left out, files no table takes and files the mod writes while running (its logs) don't change
it. A config's known versions will be listed by it.

A typical config maps `payload/mod/...` to `merge/`, a character script `payload/mod/action/script/c0000.hks` to `base/`
instead, a script fragment to `hooks/`, and the mod's DLLs, settings file, `ui/` and `audio/` to its own folder. Copies
of the game's own files in the download are left out: the game's own archives are read instead.

## Installing it into a profile

A build may also say what installing that edition does to the player's me3 profile (`[builds.install]`). The
launcher works the changes out from it without writing anything (`overhauls/install_plan.py`), and, with Settings >
Play session > "Install overhauls with the launcher (preview)" on, applies them itself (`mods/overhaul_install.py`;
see *Installing and removing with the launcher* below). Editions the mod's installer knows but
the launcher does not install are listed with the reason in `install_unsupported` (edition -> why) at the top.

```toml
[builds.install]
profile_settings = { profileVersion = "v1", start_online = false }  # top-level keys set
owned_package_ids = ["my-overhaul"]          # the packages it owns: an earlier install's are removed first
owned_dlls = ["myoverhaul.dll"]              # the DLLs it owns (file names, case aside), likewise
required_files = ["MyOverhaul.dll", "mod/regulation.bin"]   # in its folder: the check after an install
required_folders = ["ui"]                    # in its folder, not empty

[[builds.install.set_initializers]]          # other mods' DLLs that get an initializer when they have none
name_prefix = "companionmod"
function = "CompanionInitialize"

[[builds.install.natives]]                   # its DLLs, added after the profile's own, in this order
file = "MyOverhaul.dll"                      # in its own folder
load_early = true                            # optional
initializer = { function = "MyInitialize" }  # optional
after_enabled_natives = true                 # load_after every enabled DLL already there, each optional

[builds.install.package]                     # its package, added after the profile's own
id = "my-overhaul"
folder = "mod"
after_enabled_packages = true                # load_after every enabled package already there, each optional
```

The plan removes an earlier install's own entries, sets the settings that differ, makes sure every mod the build
`requires` is there and switched on (an entry switched off is switched on and pointed at the copy found when
`enable_if_off` allows it, else the install stops; with none, the first candidate that exists is added; with no copy
at all the install stops, naming it), gives the matching DLLs their initializer, and adds the
overhaul's DLLs and package last with the load settings written here. The player's other entries are left as they
are. **Owned entries.** `owned_package_ids` and `owned_dlls` are the one record of which profile entries are the
overhaul's own (list every id and file name any version of it has used): installing it again, any version or
edition, removes those first, so it is an update of the earlier install and never a second set of entries. They are
also how the launcher tells the overhaul's entries from the player's, which entries its `requires` apply to, and
whether a profile already has an overhaul: a profile can have one overhaul for now, so installing a different one
into it stops ("This profile already has Example Overhaul. A profile can have one overhaul for now: …").

It stops for a profile me3 cannot use (two enabled packages with one id, a circle of `load_after`), an enabled
package whose folder is missing, or an unreadable profile. The plan is worked out from the config alone.

## Installing and removing with the launcher (preview)

With the switch on, the Mods page's Overhaul button installs a download the launcher recognises (a build with
`[builds.install]`, at a listed version) into the profile, removes it again, and cleans up what the overhaul's own
installer left. Nothing in it knows a particular overhaul; everything comes from the config.

- **Install** is one journaled operation (undo from Activity; a failure, or an interruption found on the next start,
  puts the previous state back): the install plan written by the profile writer, with paths relative to the profile;
  the launcher's build (`mods/engine.py`) made against the profile as the install leaves it, keeping the player's
  settings file, into the overhaul's own folder beside the profile (`recognise.folder`, where its installer puts it,
  so Play and the rebuild before Play find it as before); its manifest gets `installedBy`, so the launcher always
  builds it itself. Installing again is an update; a profile with another overhaul, or a profile its own installer
  made, is refused (remove that first; taking one over comes later).
- **The launcher's own files** go in the game's library in me3's profiles folder (`rs-<game>/`, made on first use):
  `sources/<id>/` holds the download's files its build reads, at their download paths, with `roundtable.json`
  (where each came from); `overhauls/<id>/roundtable.json` records the install (its build, the download's
  fingerprint, when, from where); `builds/<id>/<profile>/roundtable.json` records its **side effects** on that
  profile: each change to a setting or to an entry it doesn't own, with the value before and after.
- **Remove** is one operation too (Restore in Activity): its owned entries leave the profile; each side effect is put
  back only where the value is still what the install set, anything else is left and said; switching a shared
  dependency (the game's co-op DLL) back off is asked, and Seamless Co-op is never removed. Its folder, the launcher's
  copy of its download and the build kept for Undo rebuild go to the Recycle Bin only when no other profile uses them.
- **A profile its own installer made** (its folder and manifest per `[recognise]`, no `installedBy`) is removed the same
  way; its side effects are worked out from the oldest of its installer's profile backups (`installer_backups`) and
  offered as choices, none ticked. Its leftovers (`installer_folders`, its folder when no profile uses it) are then
  offered with their sizes, its backups last and one at a time.

## Health: logs read after a run

A config can name the logs its mod writes and what a failure looks like. After a run of the game the launcher reads only
the lines written since the launch (at most the last megabyte) and shows each line that matches a `fail` pattern in
Activity as a warning naming the mod. A mod that declares nothing is never read. `[[health]]` works at the top of a
config and as `[[basic.health]]` (written by hand; the setup form does not show it).

```toml
[[health]]
log = "RevivePrototype.log"       # relative to the mod's own folder (recognise.folder, beside the profile)
fail = ["initialization failed"]  # regular expressions; a matching line is a failure
ok = "initialized"                # optional: failures before its last line are ignored; if it never shows
                                  # although the log was written, that is reported as well
```

A log the mod starts over at each launch is read whole when it ends up shorter than at launch; one that is rewritten
to a longer size than before loses its first lines to the check.

## Basic: a config made with the Overhaul setup form

Any mod can be set up as an overhaul (loaded last, merged with the mods before it) without writing build steps. The
form's values are the `[basic]` table; the launcher works out the rest from the mod's own files and writes it into
the same file, so the result is an ordinary config that everything above reads.

```toml
[basic]
version = "1.2"                  # the label shown; nothing depends on it
keep = ["MyMod.ini"]             # settings files the player keeps on updates (new keys added)
not_merged = []                  # binders to use whole instead of merging (older files; the Files table replaces it)
files = { "mod/chr/c0000.behbnd.dcx" = "whole", "extras/notes.txt" = "leave" }  # the Files table: only what differs
natives = [{ file = "MyMod.dll", load_early = false, after_others = true }]  # initializer = "Fn" when needed;
                                 # load = false: only copied, another of the mod's DLLs loads it
skip = ["settings/vanilla"]      # files or folders of the download left out
[basic.place]                    # a file outside the game folders meant for a game path (merged there)
"settings/m00.talkesdbnd.dcx" = "script/talk/m00.talkesdbnd.dcx"
[[basic.texts]]                  # strings of a JSON file set in a message binder of the game, merged on top
file = "msg/{each}/menu_dlc02.msgbnd.dcx"   # {each}: every text language of the game
table = "EventTextForTalk.fmg"  # the table file inside the binder, any case; the form asks when a download leaves it open
texts = { rusru = "settings/rusru.json", "*" = "settings/engus.json" }
```

What each of the mod's files becomes (the form's **Files** table shows each file with this choice and lets the player
change it: `files` stores only the differences, as `merge`, `whole` (copy as it is), `keep`, `copy`, `leave` or
`place:<game path>`; it wins over `keep`, `not_merged`, `place` and `skip`, the older lists):

- The older lists still work in a file that has them. An entry whose action the file's kind cannot have (a `keep` for
  a file in a game folder) is ignored, as it always was. Saving the form folds the lists into `files` and drops them;
  when the form cannot show the Files table (the launcher's copy of the download is gone) saving keeps the lists
  and `files` as they are.
- A `files` or `place` entry naming a file a newer download no longer has is dropped (and said); a DLL or a texts file
  that is gone is an error.
- Paths in `files` (keys and `place:` targets) and in `place` (keys and values) must stay inside their folder: forward
  slashes, no `..`, not absolute, no drive letter. A config that breaks this does not load, and the build refuses any
  step path that leaves the download's folder or the build's.
- An overhaul's `id` can't be a folder name the launcher uses (`packages`, `natives`, `mod`, `.roundtable`, ..., or the
  names set in Settings > Locations).
- Applying a saved setup to the profiles leaves the config file as it is when it already holds the setup, so a
  hand-edited file keeps its comments and order.

- `regulation.bin`: `params`, combined on top of the packages before it;
- a binder in a game folder (`*bnd.dcx`: animations, behaviours, parts, text, talk scripts, ...): `merge`, on top of
  the last package before it that ships the same file, or used whole when none does (unless listed in `not_merged`:
  then copied whole);
- any other file in a game folder: copied into its package (`mod/<path>`);
- a file listed in `place`: `merge` at that game path (or copied there when it is in `not_merged` or not a binder);
  the form proposes one for a loose binder named like a file in a folder of copies of the game's files, and leaves
  that folder out (`skip`);
- `texts`: a `text` step per entry, the JSON files are not copied;
- a download whose game files all sit in one top folder (`payload/mod/...`, whatever it is called) is read with that
  folder as the package root, so its paths are the game's own;
- a settings file listed in `keep`: `config`;
- anything else (its DLLs and their data): copied into its own folder at the same path;
- installers (`.exe`, `.cmd`, `.bat`, `.ps1`, `.py`), `.me3` profiles and empty files: left out. Nothing of the mod's
  runs.

The derived parts are its folder and profile marks (`[recognise]`, all named after the config's `id`) and one
`[[builds]]` with the config's `id` as its build id, `match.files` listing every file it takes, and an install
description: its DLLs with the form's options (loading after the other DLLs unless switched off) and its package
loading after the other packages. A download with the same files is recognised as this mod; one with other files
is set up again. Editing the steps by hand makes the config *advanced*: the form then shows the steps and no longer
rewrites them.

A config from `data/overhauls` is shown as **verified**; one in the local folder (made with the form, written by
hand, or replacing a shipped one) as **your config, not verified**.
