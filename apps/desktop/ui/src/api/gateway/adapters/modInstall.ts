/**
 * The install dialog over the engine (routers/mod_install.py, modules/mods/mod_install.py): previewInstall opens the
 * download (the engine unpacks and plans it and holds it by an install id), install finishes it with what the dialog
 * ticked.
 *
 * The BayleApi has no "close" or "replan" calls, so this adapter keeps the open install itself, by source path, with
 * the profile's stamp the engine gave. Opening another download closes the one before; install ends its own. A
 * dialog cancelled and never followed by another install keeps its unpacked copy until then.
 * shortcut: no cancel hook in BayleApi to close the open install at once, upgrade with a closeInstall member.
 *
 * A download the engine matches to an overhaul (option `matched`) opens the Overhaul sheet
 * (detectedAs 'overhaul', setupId `install:<install id>`); overhaul.ts reads its form and finishes it. A hint
 * (`suggested`) is only a note: every package carries the setupId so the dialog offers both ways, and starts on a
 * normal install.
 */
import type { BayleApi } from '../../BayleApi';
import type { IncomingSetup, InstallPreview, SetupImportPlan } from '../../types';
import type { components } from '../engine.gen';
import type { Gateway } from '../hub';
import { GatewayError } from '../transport';
import { baseName, bytes, forget, runJob, said } from './modsCommon';

const OP = {
  sources: 'mod_install_sources',
  open: 'mod_install_open',
  replan: 'mod_install_replan',
  close: 'mod_install_close',
  finish: 'mod_install_finish',
  openSetup: 'profile_transfer_open_bundled',
  planSetup: 'profile_transfer_preview',
  importSetup: 'profile_transfer_import',
  closeSetup: 'profile_transfer_discard',
} as const;

/** The plan (modules/mods/install.py _plan + library facts), the parts used here; the contract has no schema for it (a dict). */
interface EnginePlan {
  kind: 'package' | 'native' | 'me3' | 'profile' | 'unknown';
  name: string;
  id?: string;
  variant?: string;
  exists?: boolean;
  id_taken?: boolean;
  name_problem?: string;
  already_listed?: string[];
  contents?: { name: string; group: string; size: number; on: boolean }[];
  library?: { blocked?: boolean };
  option?: 'plain' | 'suggested' | 'matched' | 'refused';
  overhaul?: { refusal?: string } | null;
  overhaul_hint?: { reason: string; file: string } | null;
  natives?: { path: string; load: boolean; why: string; entry: { load_early?: boolean } }[];
  author_settings?: { key: string; value: unknown; now: unknown }[];
  author_says?: string[];
  own_me3?: boolean;
  error?: string | null;
  variants?: string[];
  setups?: { path: string; name: string; fits: boolean; savefile?: string | null; settings: { key: string; value: unknown; now: unknown }[]; mods: IncomingSetup['mods'] }[];
  root?: string;
  unpacked?: string;
  entries?: { kind: string; path: string; load_early?: boolean; load_before?: { id: string }[]; load_after?: { id: string }[] }[];
}
interface Opened extends Omit<components['schemas']['Opened'], 'plan'> { plan: EnginePlan }

export interface Held { installId: string; profile: string; plan: EnginePlan; stamp: [number, number] | null; overhaulOn: boolean; /** The download, open as a setup to import. */ setup?: Promise<string> }

const WHAT: Record<string, string> = {
  game: 'game files', regulation: 'game parameters', dll: 'DLL', settings: 'settings', doc: 'notes', profile: 'a me3 profile',
  loader: 'another mod loader', files: "the mod's files", other: 'not recognised',
};

const HINT: Record<string, (file: string) => string> = {
  installer: (f) => `it comes with its own install script (${baseName(f)})`,
  regulation_with_dlls: () => 'it changes the game\'s parameters and has its own DLLs',
};
const WHY: Record<string, string> = {
  listed: 'the author loads it', not_listed: "not in the author's setup", author_off: 'off in the author\'s setup',
  bundled: 'part of a program inside this mod', left_out: 'you left it out before',
};
const SETTING: Record<string, string> = {
  start_online: 'Connect to the official servers', disable_arxan: 'Turn off Arxan',
  mem_patch: 'Give the game more memory', mem_patch_heap_size: 'Memory for the game (MB)',
};
const shown = (v: unknown) => (v === true ? 'on' : v === false ? 'off' : v == null ? "me3's default" : String(v));

function toPreview(source: string, plan: EnginePlan, overhaulOn: boolean, installId: string): InstallPreview {
  const warnings: string[] = [];
  if (plan.name_problem) warnings.push(plan.name_problem);
  if (plan.id_taken) warnings.push(`Another mod in this profile already uses the id "${plan.id}".`);
  if (plan.already_listed?.length) warnings.push('This mod is already in the profile, so installing updates it.');
  if (plan.library?.blocked) warnings.push("A shared copy of this mod can't be updated from here.");
  if (plan.own_me3) warnings.push('This download brings its own copy of me3, which you already have. If its page also offers a plugin or mod-only version, use that one.');
  const offered = overhaulOn && !!installId;
  const overhaul = plan.option === 'matched' && offered;
  const choice = plan.kind === 'package' && offered && (plan.option === 'suggested' || plan.option === 'plain');
  const notes = (plan.entries ?? []).filter((e) => e.kind === 'native').flatMap((e) => {
    const how = [
      ...(e.load_early ? ['starts early'] : []),
      ...(e.load_before?.length ? [`loads before ${e.load_before.map((d) => d.id).join(', ')}`] : []),
      ...(e.load_after?.length ? [`loads after ${e.load_after.map((d) => d.id).join(', ')}`] : []),
    ];
    return how.length ? [`${baseName(e.path)} ${how.join(' and ')}, as its author says.`] : [];
  });
  return {
    source,
    detectedAs: overhaul ? 'overhaul' : plan.kind === 'native' ? 'native' : 'package',
    ...(overhaul || choice ? { setupId: `install:${installId}` } : {}),
    ...(choice && plan.overhaul_hint ? { overhaulHint: HINT[plan.overhaul_hint.reason]?.(plan.overhaul_hint.file) } : {}),
    ...(plan.option === 'refused' && plan.overhaul?.refusal ? { overhaulRefused: plan.overhaul.refusal } : {}),
    ...(plan.natives?.length ? { dlls: plan.natives.map((n) => ({ path: n.path, load: n.load, early: !!n.entry.load_early, why: WHY[n.why], risky: ['not_listed', 'author_off', 'bundled'].includes(n.why) })) } : {}),
    ...(plan.author_settings?.length ? { authorSettings: plan.author_settings.map((s) => ({ key: s.key, label: SETTING[s.key] ?? s.key, value: shown(s.value), now: shown(s.now), use: false })) } : {}),
    ...(plan.author_says?.length ? { authorSays: plan.author_says } : {}),
    name: plan.name,
    // shortcut: the engine reads no version from a download, shown empty until it does.
    items: (plan.contents ?? []).map((c) => ({ path: c.name, what: WHAT[c.group] ?? c.group, include: c.on, size: bytes(c.size) })),
    warnings,
    ...(notes.length ? { notes } : {}),
    ...(plan.setups?.length ? { setups: plan.setups.map((s) => ({
      name: s.name, fits: s.fits, mods: s.mods, ...(s.savefile ? { saveFile: s.savefile } : {}),
      settings: s.settings.map((x) => ({ key: x.key, label: SETTING[x.key] ?? x.key, value: shown(x.value), same: x.value === x.now })),
    })) } : {}),
    ...(plan.error ? { onlySetup: plan.error } : {}),
    ...(plan.variants?.length ? { variants: plan.variants, variant: plan.variant } : {}),
  };
}

/** open: the installs held now, by source path; the overhaul adapter reads and ends them too. */
export function installApi(gateway: Gateway, open: Map<string, Held>): Partial<BayleApi> {
  const call = <T>(operation: string, params?: Record<string, unknown>) => gateway.call<T>(operation, params).catch((e: unknown) => { throw said(e); });
  const closeAll = async () => {
    for (const [source, h] of [...open]) {
      open.delete(source);
      if (h.setup) await h.setup.then((resource) => gateway.call(OP.closeSetup, { resource })).catch(() => undefined);
      await gateway.call(OP.close, { install_id: h.installId }).catch(() => undefined);
    }
  };

  const heldFor = (source: string, profileId?: string) => {
    const held = open.get(source);
    if (!held || (profileId && held.profile !== profileId)) throw new GatewayError({ code: 'unknown_install', message: 'The download was closed. Read it again.' });
    return held;
  };

  return {
    async previewInstall(source) {
      if (!source.profileId) throw new GatewayError({ code: 'invalid_params', message: 'Pick a profile to install into first.' });
      const { usable } = await call<components['schemas']['Sources']>(OP.sources, { paths: [source.path] });
      if (!usable.length) throw new GatewayError({ code: 'not_installable', message: 'Bayle can install a folder, a .zip, .7z or .rar, or a .dll.' });
      await closeAll();
      const o = await call<Opened>(OP.open, { profile: source.profileId, source: source.path });
      open.set(source.path, { installId: o.install_id, profile: source.profileId, plan: o.plan, stamp: o.stamp, overhaulOn: o.overhaul_on });
      return toPreview(source.path, o.plan, o.overhaul_on, o.install_id);
    },

    async install(profileId, preview) {
      const held = heldFor(preview.source, profileId);
      const name = preview.name.trim();
      // A name typed in the dialog plans again (the folder, id and what is already taken follow the name).
      if (name && name !== held.plan.name) held.plan = (await call<{ plan: EnginePlan }>(OP.replan, { install_id: held.installId, name, id: '', variant: held.plan.variant || null })).plan;
      const choices = {
        name: held.plan.name,
        id: held.plan.id ?? '',
        variant: held.plan.variant || null,
        exclude: preview.items.filter((i) => !i.include).map((i) => i.path),
        dlls: preview.dlls ? preview.dlls.filter((d) => d.load).map((d) => d.path) : null,
        early: preview.dlls ? preview.dlls.filter((d) => d.load && d.early).map((d) => d.path) : null,
        settings: preview.authorSettings?.filter((s) => s.use).map((s) => s.key) ?? [],
      };
      const { result, entry } = await runJob(gateway, OP.finish, { install_id: held.installId, choices, expect: held.stamp }, 'install');
      open.delete(preview.source);
      forget(profileId);
      const r = result as { name: string; update: boolean };
      return { entry, message: `${r.update ? 'Updated' : 'Installed'} ${r.name}` };
    },

    async previewVariant(preview, variant) {
      const held = heldFor(preview.source);
      // Named after its own folder: under the download's name, a second mod from it would replace the first.
      const parts = variant.split('/');
      const name = parts.findLast((p) => !/^(mods?|packages?|natives?|dlls?|files|game)$/i.test(p)) ?? parts.at(-1)!;
      held.plan = { ...(await call<{ plan: EnginePlan }>(OP.replan, { install_id: held.installId, name, id: '', variant })).plan, setups: held.plan.setups };
      return toPreview(preview.source, held.plan, held.overhaulOn, held.installId);
    },

    async planSetupImport(profileId, preview, o) {
      const held = heldFor(preview.source, profileId);
      // The unpacked files stay the install's: closing it deletes them.
      held.setup ??= call<components['schemas']['OpenedResource']>(OP.openSetup, { unpacked: held.plan.unpacked, profiles: held.plan.setups?.map((s) => s.path) ?? [] }).then((r) => r.resource);
      held.setup.catch(() => { held.setup = undefined; });
      const v = await call<components['schemas']['PreviewView']>(OP.planSetup, {
        resource: await held.setup, profile: profileId, which: o.which, new_profile: o.newName !== null, new_name: o.newName ?? '',
        choices: o.choices, leave_out: o.leaveOut, settings: o.settings,
      });
      const clashes = v.clashes as { key: string; label_in: string; label_mine: string; choice: SetupImportPlan['clashes'][number]['choice'] | null }[];
      return {
        serial: v.serial, lines: v.lines ?? [], refusals: v.refusals ?? [], ready: !!v.ok && !v.undecided,
        clashes: clashes.map((c) => ({ key: c.key, theirs: c.label_in || undefined, mine: c.label_mine || undefined, choice: c.choice ?? undefined })),
      };
    },

    async importSetup(profileId, preview, plan) {
      const held = heldFor(preview.source, profileId);
      const { result, entry } = await runJob(gateway, OP.importSetup, { resource: await held.setup, expect: plan.serial }, 'install');
      await closeAll();
      forget(profileId);
      const r = result as { name: string; profile: string; new: boolean };
      const name = r.name.replace(/\.me3$/i, '');
      return { entry, message: r.new ? `Made the profile ${name}` : `Added the setup to ${name}`, profileId: r.profile };
    },
  };
}
