/**
 * The Mods page over the gateway: the mods of a profile (read, switch on/off, reorder, remove, options, rebuild, take
 * over an installer, add a Shared mod to another profile), plus the install dialog (modInstall.ts) and Share setup
 * (shareSetup.ts) and the Overhaul sheet (overhaul.ts). Engine side: routers/mods.py, mod_library.py, mod_install.py.
 *
 * `getProfile` belongs to the shell adapter; its `mods` is `readMods(gateway, profileId)` from modsCommon.ts, which also
 * fills the id → index map the writes here use (a miss is read again).
 *
 * Not connected: upgradeMod,
 * copying a Separate mod to another profile, and running a rebuild tool the player has
 * not allowed yet (no dialog to allow it).
 */
import type { BayleApi } from '../../BayleApi';
import type { ActionResult, ActivityEntry, ModFile } from '../../types';
import type { components } from '../engine.gen';
import type { Gateway } from '../hub';
import { GatewayError } from '../transport';
import { installApi, type Held } from './modInstall';
import { overhaulApi } from './overhaul';
import { baseName, forget, guarded, modIdOf, notWired, OP, readFacts, rowOf, runJob, said, type EngineOptions } from './modsCommon';
import { shareSetupApi, type Pickers } from './shareSetup';

const OPS = {
  useChoices: 'mod_library_use_choices',
  use: 'mod_library_use',
  takeoverChoices: 'mod_install_takeover_choices',
  checkTakeover: 'mod_install_check_takeover',
  takeover: 'mod_install_takeover',
  files: 'mods_files',
  renameStart: 'mods_rename_start',
  renamePreview: 'mods_rename_preview',
  rename: 'mods_rename',
  text: 'mods_text',
  saveText: 'mods_save_text',
  settings: 'mods_settings',
  setSetting: 'mods_set_setting',
  extras: 'mods_extras',
  setExtra: 'mods_set_extra',
  openSettings: 'mods_open_settings',
  me3Args: 'mods_set_me3_args',
} as const;

type S = components['schemas'];

const TRI = ['default', 'on', 'off'] as const;
const OPTION_KEYS = { savefile: 'savefile', startOnline: 'start_online', disableArxan: 'disable_arxan', memPatch: 'mem_patch', heapMb: 'mem_patch_heap_size' } as const;
const INIT_KIND = { none: 0, function: 1, delay: 2 } as const;
const stem = (p: string) => baseName(p).replace(/\.me3$/i, '');
const KINDS: Record<string, string> = {
  dll: 'Plugin (DLL)', ini: 'Settings file', json: 'Settings file', toml: 'Settings file', cfg: 'Settings file', txt: 'Text',
  dcx: 'Game data (packed)', bnd: 'Game data (packed)', bdt: 'Game data (packed)', bhd: 'Game data (packed)', regulation: 'Game data',
  xml: 'Game data (XML)', hks: 'Animation script', lua: 'Script', png: 'Image', md: 'Notes',
};
/** What a file is, in plain words, from its extension. */
const describeFile = (path: string) => KINDS[path.split('.').pop()?.toLowerCase() ?? ''] ?? 'File';
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export function modsApi(gateway: Gateway, pickers: Pickers): Partial<BayleApi> {
  const call = <T>(operation: string, params?: Record<string, unknown>) => gateway.call<T>(operation, params).catch((e: unknown) => { throw said(e); });

  /** At most one install is open: the dialog shows one download at a time. */
  const installs = new Map<string, Held>();

  async function rebuild(profileId: string): Promise<ActivityEntry> {
    return (await runJob(gateway, OP.rebuild, { profile: profileId }, 'rebuild')).entry;
  }

  return {
    ...installApi(gateway, installs),
    ...overhaulApi(gateway, installs),
    ...shareSetupApi(gateway, pickers),

    async setModsEnabled(profileId, modIds, enabled) {
      const rows = await Promise.all(modIds.map((id) => rowOf(gateway, profileId, id)));
      await guarded(profileId, async () => {
        for (const r of rows) await call(OP.setEnabled, { profile: profileId, index: r.index, enabled, expect: r.name });
      });
      const what = rows.length === 1 ? rows[0]!.name : `${rows.length} mods`;
      return { message: `${enabled ? 'Turned on' : 'Turned off'} ${what}` };
    },

    async reorderMods(profileId, kind, orderedIds) {
      // A move changes the block indexes after it, so each step reads the profile again; one drag is one step.
      for (let step = 0; step <= orderedIds.length; step++) {
        const facts = await readFacts(gateway, profileId);
        const hidden = new Set(facts.loads_nothing);
        const shown = facts.display[kind] ?? [];
        const wanted = await Promise.all(orderedIds.map((id) => rowOf(gateway, profileId, id)));
        // The engine's positions count every entry of the kind, including the ones that load nothing and have no row.
        const queue = wanted.map((r) => r.index);
        const target = shown.map((i) => (hidden.has(i) ? i : queue.shift() ?? i));
        const at = target.findIndex((i, k) => shown[k] !== i);
        if (at < 0) break;
        const row = wanted.find((r) => r.index === target[at])!;
        const moved = await guarded(profileId, () => call<S['MoveResult']>(OP.move, { profile: profileId, index: row.index, to: at, expect: row.name }));
        forget(profileId);
        if (!moved.moved) throw new GatewayError({ code: 'move_refused', message: moved.problem || `${moved.name} can't go there.` });
        const after = shown.filter((i) => i !== row.index);
        after.splice(at, 0, row.index);
        if (after.every((i, k) => i === target[k])) break;
      }
      return { message: 'Load order changed' };
    },

    async removeMods(profileId, modIds, opts) {
      const rows = await Promise.all(modIds.map((id) => rowOf(gateway, profileId, id)));
      // Taking an entry out renumbers the ones after it, so the last goes first.
      const order = [...rows].sort((a, b) => b.index - a.index);
      let entry: ActivityEntry | undefined;
      await guarded(profileId, async () => {
        for (const r of order) {
          // The page's confirm dialog is the confirmation; the folder goes to the Recycle Bin when that is safe.
          entry = (await runJob(gateway, OP.remove, { profile: profileId, index: r.index, name: r.name, confirmed: true }, 'profile')).entry;
        }
      });
      forget(profileId);
      let detail: string | undefined;
      if (opts?.rebuild) {
        try { await rebuild(profileId); } catch (e) { detail = `The merged game data was not rebuilt: ${(e as Error).message}`; }
      }
      const one = rows.length === 1;
      return {
        message: one ? `Removed ${rows[0]!.name}` : `Removed ${rows.length} mods`,
        detail: detail ?? (one ? undefined : 'Each one has its own Undo in Activity.'),
        // One toast, one Undo: only a single removal offers it.
        ...(one && entry ? { entry } : {}),
      };
    },

    async updateMod(profileId, modId, patch) {
      // staysLast is derived by the engine (mods_fix_order restores it), so it is never sent.
      const row = await rowOf(gateway, profileId, modId);
      if (patch.name !== undefined && row.kind === 'native') {
        // A DLL is shown by a name, not by its folder: only what Bayle calls it changes.
        await guarded(profileId, () => call(OPS.setExtra, { profile: profileId, index: row.index, expect: row.name, title: patch.name }));
        return { message: patch.name ? `Named ${row.name} ${patch.name}` : `${row.name} goes by its file name again` };
      }
      if (patch.name !== undefined) {
        const ref = { profile: profileId, index: row.index, name: patch.name };
        const plan = await guarded(profileId, () => call<S['RenamePreview']>(OPS.renamePreview, ref));
        if (!plan.ok) throw new GatewayError({ code: 'cannot_rename', message: plan.refusals[0] ?? "That name can't be used." });
        const { entry } = await guarded(profileId, () => runJob(gateway, OPS.rename, { ...ref, expect: row.name }, 'profile'));
        forget(profileId);
        return { entry, message: `Renamed ${row.name} to ${patch.name}` };
      }
      const { enabled } = patch;
      const options = { ...patch };
      delete options.enabled;
      delete options.staysLast;
      if (!Object.keys(options).length) {
        if (enabled !== undefined) await guarded(profileId, () => call(OP.setEnabled, { profile: profileId, index: row.index, enabled, expect: row.name }));
        return { message: `Saved ${row.name}` };
      }
      await guarded(profileId, async () => {
        // save_options takes every option at once: start from what the engine has and apply the patch.
        const o = await call<EngineOptions>(OP.options, { profile: profileId, index: row.index });
        if (o.name !== row.name) throw new GatewayError({ code: 'stale', message: 'The profile changed; look again.' });
        const n = options.native;
        await call(OP.saveOptions, {
          profile: profileId,
          index: row.index,
          enabled: enabled ?? o.enabled,
          id: options.packageId ?? o.id,
          load_after: options.loadAfter ? options.loadAfter.map((d) => ({ id: d.packageId, optional: d.optional })) : o.load_after,
          load_before: o.load_before,
          optional: n?.optional ?? o.optional,
          load_early: n?.loadEarly ?? o.load_early,
          finalizer: n?.finalizer ?? o.finalizer,
          init_kind: n?.initializer ? INIT_KIND[n.initializer.kind] : o.init_kind,
          init_value: n?.initializer ? n.initializer.value : o.init_value,
          rebuild_file: options.rebuildFile ?? o.rebuild_file,
          expect: row.name,
        });
      });
      forget(profileId);
      return { message: `Saved ${row.name}` };
    },

    async modFolderName(profileId, modId) {
      const row = await rowOf(gateway, profileId, modId);
      return (await guarded(profileId, () => call<S['RenameStart']>(OPS.renameStart, { profile: profileId, index: row.index }))).name;
    },

    getProfileText: (profileId) => call<S['TextView']>(OPS.text, { profile: profileId }),

    async saveProfileText(profileId, text, crlf) {
      await call(OPS.saveText, { profile: profileId, text, crlf }).catch((e: unknown) => {
        const why = e instanceof GatewayError && e.code === 'invalid_toml' ? e.details?.why : undefined;
        throw why ? new GatewayError({ code: 'invalid_toml', message: `This text can't be read as a profile: ${String(why)}` }) : e;
      });
      forget(profileId);
      return { message: `Saved ${baseName(profileId)}` };
    },

    async getProfileExtras(profileId) {
      const [x, facts] = await Promise.all([call<S['Extras']>(OPS.extras, { profile: profileId }), readFacts(gateway, profileId)]);
      const idOf = new Map(facts.entries.map((e) => [e.index, modIdOf(profileId, e)]));
      return {
        me3Args: x.me3_args,
        mods: Object.fromEntries(x.mods.flatMap((m) => {
          const id = idOf.get(m.index);
          return id ? [[id, { note: m.note, program: m.program, beforePlay: m.before_play }] as const] : [];
        })),
      };
    },

    async setModExtra(profileId, modId, change) {
      const row = await rowOf(gateway, profileId, modId);
      await call(OPS.setExtra, { profile: profileId, index: row.index, expect: row.name, note: change.note ?? null, before_play: change.beforePlay ?? null });
      return { message: change.note !== undefined ? 'Saved the note' : change.beforePlay ? 'Its settings open before every Play' : 'Its settings no longer open before Play' };
    },

    async openModSettings(profileId, modId) {
      const row = await rowOf(gateway, profileId, modId);
      await call(OPS.openSettings, { profile: profileId, index: row.index, expect: row.name });
      return { message: `Opened the settings of ${row.name}` };
    },

    async setMe3Args(profileId, text) {
      await call(OPS.me3Args, { profile: profileId, text });
      return { message: 'Saved the launch options' };
    },

    async getProfileOptions(profileId) {
      const o = await call<S['Me3SettingsView']>(OPS.settings, { profile: profileId });
      const tri = (n: number) => TRI[n] ?? 'default';
      return {
        savefile: o.savefile, startOnline: tri(o.start_online), disableArxan: tri(o.disable_arxan), memPatch: tri(o.mem_patch),
        heapMb: o.mem_patch_heap_size, heapApplies: o.heap_applies, heapShown: o.heap_shown,
      };
    },

    // The dialog asks before it turns online play on, so that answer goes along.
    async setProfileOption(profileId, key, value) {
      const sent = key === 'savefile' || key === 'heapMb' ? value : TRI.indexOf(value as (typeof TRI)[number]);
      await call(OPS.setSetting, { profile: profileId, key: OPTION_KEYS[key], value: sent, confirmed: true });
      forget(profileId);
      return { message: 'Saved the profile settings' };
    },

    async rebuildMerged(profileId) {
      const entry = await rebuild(profileId);
      return { entry, message: 'Rebuilt the merged game data' };
    },

    async takeOverInstaller(profileId) {
      const choices = await call<S['OverhaulChoices']>(OPS.takeoverChoices, { profile: profileId });
      // The UI has no choice step: the rows the installer copied come ticked, and those are what is taken over.
      const plan = await call<S['OverhaulPlan']>(OPS.checkTakeover, { profile: profileId, chosen: choices.ticked });
      if (plan.refusals.length) throw new GatewayError({ code: 'cannot_take_over', message: plan.refusals[0]! });
      const { entry } = await runJob(gateway, OPS.takeover, { profile: profileId, chosen: choices.ticked, revert: false, expect: plan.stamp }, 'profile');
      forget(profileId);
      return { entry, message: `Took over ${plan.label || choices.label}` };
    },

    // Only a Shared mod can be linked into another profile; the engine has no copy of a Separate one.
    async addModsToProfile(targetProfileId, fromProfileId, modIds): Promise<ActionResult> {
      let entry: ActivityEntry | undefined;
      for (const id of modIds) {
        const row = await rowOf(gateway, fromProfileId, id);
        const choices = await call<S['UseChoices']>(OPS.useChoices, { profile: fromProfileId, index: row.index }).catch((e: unknown) => {
          // shortcut: a Separate mod is not copied between profiles, upgrade when the engine can (share it first, then add).
          if (e instanceof GatewayError && e.code === 'not_shared') throw new GatewayError({ code: 'not_shared', message: `${row.name} belongs to this profile only. Install it in ${stem(targetProfileId)} instead.` });
          throw e;
        });
        const to = choices.profiles.find((p) => p.profile.toLowerCase() === targetProfileId.toLowerCase());
        if (!to) throw new GatewayError({ code: 'not_found', message: `${stem(targetProfileId)} can't use ${choices.name}.` });
        if (to.has_copy) throw new GatewayError({ code: 'has_copy', message: `${to.name} has its own copy of ${choices.name}. Remove it there first.` });
        if (to.uses) continue;
        entry = (await runJob(gateway, OPS.use, { profile: fromProfileId, index: row.index, targets: [to.profile] }, 'profile')).entry;
      }
      forget(targetProfileId);
      return { message: `Added ${modIds.length} ${plural(modIds.length, 'mod', 'mods')} to ${stem(targetProfileId)}`, ...(entry && modIds.length === 1 ? { entry } : {}) };
    },

    // shortcut: no clash notes yet (the engine's file list carries none); add them with a per-file conflict read.
    async listModFiles(profileId, modId) {
      const row = await rowOf(gateway, profileId, modId);
      const r = await guarded(profileId, () => call<S['ModFiles']>(OPS.files, { profile: profileId, index: row.index }));
      const files = r.files.map((f): ModFile => ({ path: f.replaceAll('/', '\\'), what: describeFile(f), ...(r.native ? { main: true } : {}) }));
      return r.truncated ? [...files, { path: '…', what: 'More files than are listed here' }] : files;
    },
    // shortcut: the engine has no "newer release" for a mod, upgrade with a release source.
    async upgradeMod() { throw notWired('upgradeMod'); },
  };
}
