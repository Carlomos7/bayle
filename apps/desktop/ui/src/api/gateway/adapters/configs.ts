/**
 * Mod Configs over the gateway: the profile's settings files, opening and saving one, attaching and detaching.
 *
 * A profile is identified by its .me3 path (the UI's ProfileId); a settings file by its path (ConfigFileId); a mod
 * on this page by the path the engine attaches files to (its DLL or its package folder).
 *
 * One mod is one entry: an overhaul's DLLs and packages (part_of) are listed under it, and what isn't a player's
 * settings (readmes, internal files) is marked `extra`.
 */
import type { BayleApi } from '../../BayleApi';
import type { ActionResult, ConfigFile, ConfigFileRef, ConfigFormat, ConfigPaste, ConfigSection, ConfigValue } from '../../types';
import type { components } from '../engine.gen';
import type { Gateway } from '../hub';
import { GatewayError } from '../transport';
import { asValue, editJson, langOf, parseForm, valueText, type FieldSpot, type FormLang } from './configForm';
import { COOP, COOP_SECTIONS, plainName } from './configWords';

/** Operation ids this adapter uses (OpenAPI operationId of the mod_configs router). */
const OP = {
  page: 'mod_configs',
  open: 'mod_configs_open',
  save: 'mod_configs_save',
  attach: 'mod_configs_attach',
  detach: 'mod_configs_detach',
  share: 'mod_configs_share',
  checkPaste: 'mod_configs_check_paste',
  paste: 'mod_configs_paste',
} as const;

/* ------------------------------------------------------------------ what the engine sends (ModConfigsState, ConfigFileRead) */

type S = components['schemas'];
export type EngineConfigFile = S['ConfigFile'];
export type EngineConfigNode = S['ModNode'];
export type EngineConfigState = S['ModConfigsState'];
export type EngineConfigRead = S['ConfigFileRead'];
type EngineSaved = S['ConfigSaved'];
type EnginePaste = S['PastePlan'];
type EngineSeamless = NonNullable<EngineConfigRead['seamless']>;

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const same = (a: string, b: string) => a.replaceAll('\\', '/').toLowerCase() === b.replaceAll('\\', '/').toLowerCase();

const NEXT_LAUNCH = 'It applies the next time the game starts.';

const gone = (what: string) => new GatewayError({ code: 'not_found', message: what });
const stale = () => new GatewayError({ code: 'stale', message: 'This file was not opened here, or changed since. Open it again, then save.' });

/** The id a mod has on this page: what files attach to, else the node's own key (Seamless Co-op, the overhaul). */
const modIdOf = (n: EngineConfigNode) => n.target ?? n.key;

interface Listed { ref: ConfigFileRef; node: EngineConfigNode; file: EngineConfigFile }

/** The name the player knows the mod by: Seamless Co-op for its DLL, and no .dll at the end. */
const modName = (n: EngineConfigNode) => (n.kind === 'seamless' ? 'Seamless Co-op' : n.name.replace(/\.dll$/i, ''));

/** Papers that come with a mod, not settings: licenses, notices, credits. */
const PAPERS = /licen[cs]e|notice|copying|credits|changelog/i;

export function listedFiles(state: EngineConfigState): Listed[] {
  const overhaul = state.nodes.find((n) => n.kind === 'overhaul');
  const known = overhaul?.files.some((f) => f.how === 'found'); // the overhaul says which files are the player's
  const seen = new Set<string>();
  return state.nodes.flatMap((node) => {
    const owner = node.part_of && overhaul ? overhaul : undefined;
    const files = node.files.filter((f) => f.exists && !seen.has(f.path.toLowerCase()));
    const hasForm = files.some((f) => f.kind === 'form' || f.kind === 'seamless');
    return files.map((file): Listed => {
      seen.add(file.path.toLowerCase());
      const isSetup = file.how === 'overhaul';
      const ref: ConfigFileRef = { id: isSetup ? `setup:${file.path}` : file.path, modId: modIdOf(node), modName: modName(owner ?? node), name: baseName(file.path) };
      if (isSetup) ref.isSetup = true;
      if (owner) ref.groupId = modIdOf(owner);
      if (node.kind === 'native' && node.target) ref.viaFile = baseName(node.target);
      if (node.kind === 'seamless' && file.kind === 'seamless') ref.coop = true;
      if (!node.enabled) ref.off = true;
      if (file.how === 'attached') ref.attached = true;
      const form = file.kind === 'form' || file.kind === 'seamless';
      const mine = file.how === 'attached' || (form && !(owner && known)) || (file.kind === 'text' && !hasForm && !PAPERS.test(ref.name) && node.kind === 'native' && !(owner && known));
      if (!isSetup && !mine) ref.extra = true;
      return { ref, node, file };
    });
  });
}

/** Seamless Co-op's settings in words, its languages as a list, and its difficulty presets. */
function dressCoop(sections: ConfigSection[], coop: EngineSeamless): ConfigFile['presets'] {
  for (const s of sections) {
    s.label = COOP_SECTIONS[s.name.toUpperCase()] ?? s.label;
    for (const f of s.fields) {
      const w = COOP[f.key.toLowerCase()];
      if (w) { f.label = w.label; f.help = w.help; }
      if (w?.options && f.type === 'enum') f.options = f.options?.map((o) => ({ ...o, label: w.options![o.value] ?? o.label }));
      if (f.key.toLowerCase() === 'mod_language_override') { f.type = 'enum'; f.options = coop.languages.map((l) => ({ value: l, label: l || 'Same as the game' })); }
      const at = coop.spec?.keys.indexOf(f.key) ?? -1;
      if (at >= 0) { f.label = coop.spec!.labels[at] ?? f.label; f.unit = '%'; }
    }
  }
  const spec = coop.spec;
  if (!spec) return undefined;
  const section = sections.find((s) => s.fields.some((f) => spec.keys.includes(f.key)));
  if (!section) return undefined;
  section.note = spec.hint;
  return Object.entries(spec.presets).map(([name, v]) => ({ name, values: Object.fromEntries((v as number[]).map((n, i) => [`${section.name}.${spec.keys[i]}`, n])) }));
}

/** The values another version of the file gives this form's fields. */
function valuesOf(lang: FormLang, text: string, sections: ConfigSection[]): Record<string, ConfigValue> {
  const spots = parseForm(lang, text)?.spots;
  return Object.fromEntries(sections.flatMap((s) => s.fields.flatMap((f) => {
    const k = `${s.name}.${f.key}`, was = spots?.get(k);
    return was && f.type !== 'readonly' ? [[k, asValue(f.type, was.raw)] as const] : [];
  })));
}

const formatOf = (name: string): ConfigFormat => {
  const lang = langOf(name);
  if (lang) return lang;
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  return ext === 'md' ? 'markdown' : ext === 'json' ? 'json' : 'text';
};

/** What a save needs from the read it follows: the file's sha, how to write it, and where each form field sits. */
interface Opened { sha: string; seamless: boolean; spots: Map<string, FieldSpot>; /** A JSON file is written whole, from the text it had. */ json?: string }

export function configsApi(gateway: Gateway): Partial<BayleApi> {
  // Saved against the sha the file had when it was read (the engine refuses a changed file with `stale`).
  const opened = new Map<string, Opened>();
  const slot = (profileId: string, id: string) => `${profileId}\n${id}`;
  const state = (profileId: string) => gateway.call<EngineConfigState>(OP.page, { profile: profileId });

  /** The mod (and its file, when named) a call is about: ids come from listConfigFiles. */
  async function resolve(profileId: string, modId: string, fileName?: string) {
    const node = (await state(profileId)).nodes.find((n) => same(modIdOf(n), modId));
    if (!node?.target) throw gone('That mod is no longer in the profile.');
    const file = fileName ? node.files.find((f) => same(baseName(f.path), fileName)) : undefined;
    if (fileName && !file) throw gone(`${fileName} is not beside ${node.name} any more.`);
    return { node, target: node.target, file };
  }

  const done = (message: string, detail?: string): ActionResult => ({ message, ...(detail ? { detail } : {}) });

  return {
    async listConfigFiles(profileId) {
      return listedFiles(await state(profileId)).map((l) => l.ref);
    },

    async getConfigFile(profileId, id): Promise<ConfigFile> {
      const hit = listedFiles(await state(profileId)).find((l) => l.ref.id === id);
      if (!hit) throw gone('That file is no longer listed for this profile.');
      const coop = hit.file.kind === 'seamless';
      const r = await gateway.call<EngineConfigRead>(OP.open, { profile: profileId, path: hit.file.path, seamless: coop });
      const lang = langOf(hit.ref.name);
      const form = lang ? parseForm(lang, r.text) : null;
      opened.set(slot(profileId, id), { sha: r.sha, seamless: hit.file.kind === 'seamless', spots: form?.spots ?? new Map(), ...(lang === 'json' ? { json: r.text } : {}) });
      const out: ConfigFile = { ...hit.ref, path: r.path, format: formatOf(hit.ref.name), text: r.text };
      const sections = form?.sections;
      if (sections) {
        out.sections = sections;
        if (coop && r.seamless) out.presets = dressCoop(sections, r.seamless);
      }
      if (r.original != null) {
        out.original = r.original;
        const was = lang && sections ? valuesOf(lang, r.original, sections) : {};
        sections?.forEach((s) => s.fields.forEach((f) => {
          const v = was[`${s.name}.${f.key}`];
          // A password is never "reset": the mod comes with an empty one, which the engine refuses.
          if (v === undefined || f.type === 'secret') return;
          if (r.original_from === 'first_save' && f.default !== undefined) return; // the author's own default is better
          f.default = v;
          f.defaultIsFirst = r.original_from === 'first_save';
        }));
      }
      if (r.previous != null && r.previous !== r.text) out.previous = { text: r.previous, values: lang && sections ? valuesOf(lang, r.previous, sections) : {} };
      return out;
    },

    async shareConfig(profileId, id) {
      return (await gateway.call<S['ShareText']>(OP.share, { profile: profileId, ini: id })).text;
    },

    async checkConfigPaste(profileId, id, text): Promise<ConfigPaste> {
      const p = await gateway.call<EnginePaste>(OP.checkPaste, { profile: profileId, ini: id, text });
      return {
        changes: Object.entries(p.changes).map(([k, [mine, theirs]]) => ({ label: COOP[k.toLowerCase()]?.label ?? plainName(k), mine, theirs })),
        unknown: p.unknown,
        stamp: p.stamp,
      };
    },

    async pasteConfig(profileId, id, text, stamp) {
      const r = await gateway.call<S['ConfigPasted']>(OP.paste, { profile: profileId, ini: id, text, expect: stamp });
      return done(r.saved === 1 ? '1 setting changed' : `${r.saved} settings changed`, NEXT_LAUNCH);
    },

    async saveConfigFile(profileId, id, change) {
      const was = opened.get(slot(profileId, id));
      if (!was) throw stale();
      const base = { profile: profileId, path: id, expect: was.sha };
      let saved: EngineSaved;
      if ('text' in change) {
        saved = await gateway.call<EngineSaved>(OP.save, { ...base, kind: 'text', text: change.text });
      } else {
        const edits = Object.entries(change.values).map(([k, value]) => {
          const spot = was.spots.get(k);
          if (!spot) throw gone(`${k} is no longer in this file.`);
          return { spot, value };
        });
        saved = await gateway.call<EngineSaved>(OP.save, was.json !== undefined
          ? { ...base, kind: 'text', text: editJson(was.json, edits) }
          : { ...base, kind: was.seamless ? 'seamless' : 'values', edits: edits.map(({ spot, value }) => ({ section: spot.section, key: spot.key, value: valueText(spot, value) })) });
      }
      opened.delete(slot(profileId, id)); // the sha moved on; the page reads the file again
      // No Activity entry: a save is an immediate write the engine does not log as a job.
      return done(`Saved ${saved.name}`, saved.missing?.length ? `Not in the file, so not written: ${saved.missing.join(', ')}` : NEXT_LAUNCH);
    },

    async attachConfig(profileId, modId, fileNames) {
      let mod = '';
      for (const name of fileNames) {
        const { node, target, file } = await resolve(profileId, modId, name);
        await gateway.call(OP.attach, { profile: profileId, target, file: file!.path });
        mod = node.name;
      }
      return done(fileNames.length === 1 ? `${fileNames[0]} attached to ${mod}` : `${fileNames.length} files attached to ${mod}`, 'Edit it on Mod Configs.');
    },

    async detachConfig(profileId, modId, fileName) {
      const { node, target, file } = await resolve(profileId, modId, fileName);
      await gateway.call(OP.detach, { profile: profileId, target, file: file!.path });
      return done(`${fileName} detached`, `${node.name}: the file stays where it is.`);
    },

    // The files the engine finds beside the mod without a tie (its `found` ones); a file the player browsed to is not among them.
    async listAttachableConfigs(profileId, modId) {
      const node = (await state(profileId)).nodes.find((n) => same(modIdOf(n), modId));
      return (node?.files ?? []).filter((f) => f.how === 'found' && f.exists).map((f) => baseName(f.path));
    },
  };
}
