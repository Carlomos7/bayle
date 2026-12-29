import type { ConfigField, ConfigFile, ConfigFileRef, GameTool } from '@/api';

/** One mod on Mod Configs: the files with its settings, and the rest (readmes, internal files, its recipe). */
export interface ModEntry { id: string; name: string; off: boolean; /** Installed as an overhaul: it has a recipe. */ overhaul: boolean; main: ConfigFileRef[]; more: ConfigFileRef[] }

export function modEntries(files: ConfigFileRef[]): ModEntry[] {
  const out = new Map<string, ModEntry>();
  for (const f of files) {
    const id = f.groupId ?? f.modId;
    let e = out.get(id);
    if (!e) { e = { id, name: f.modName, off: !!f.off, overhaul: false, main: [], more: [] }; out.set(id, e); }
    if (f.isSetup) e.overhaul = true;
    (f.isSetup || f.extra ? e.more : e.main).push(f);
  }
  return [...out.values()];
}

export const rowId = (fileId: string, section: string, key: string) => `cfg:${fileId}:${section}.${key}`;

/* ------------------------------------------------------------------ search */

export interface Hit { fileId: string; section: string; field: ConfigField }

/** The settings a search finds in one file, by name, by the file's own key, or by what the author wrote about it. */
export function hits(file: ConfigFile | undefined, query: string): Hit[] {
  const has = (s?: string) => !!s && s.toLowerCase().includes(query);
  return (file?.sections ?? []).flatMap((s) => s.fields.filter((f) => has(f.label) || has(f.key) || has(f.help)).map((field) => ({ fileId: file!.id, section: s.name, field })));
}

/* ------------------------------------------------------------------ two mods on one button */

interface Bind { modId: string; mod: string; fileId: string; section: string; field: ConfigField; pad: boolean; keys: string[]; /** A tool in the game folder: changed in its own menu. */ tool?: boolean }
export interface KeyClash { a: Bind; b: Bind; keys: string }

const PAD = new Set(['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'l1', 'r1', 'l2', 'r2', 'l3', 'r3', 'start', 'back', 'select', 'up', 'down', 'left', 'right']);
const PAD_SAME: Record<string, string> = { l1: 'lb', r1: 'rb', l2: 'lt', r2: 'rt', select: 'back' };
const KEY = /^(f([1-9]|1\d|2[0-4])|[a-z0-9]|insert|ins|delete|del|home|end|pageup|pgup|pagedown|pgdn|tab|space|backspace|pause|(numpad|num) ?[0-9+*/.-]|[`~\-=[\];',./\\])$/;
const KEY_SAME: Record<string, string> = { ins: 'insert', del: 'delete', pgup: 'pageup', pgdn: 'pagedown' };
const ABOUT_KEYS = /key|bind|button|combo|hotkey|shortcut|pad/i;
const MODS = ['shift', 'ctrl', 'alt'];

/** The button or key a setting is, or undefined when it isn't one (or it is switched off). */
function binding(section: string, field: ConfigField, all: ConfigField[]): { pad: boolean; keys: string[] } | undefined {
  if (field.type === 'bool' || field.type === 'enum' || field.type === 'secret') return undefined;
  if (!ABOUT_KEYS.test(field.key) && !ABOUT_KEYS.test(section)) return undefined;
  if (typeof field.value === 'number') { // a Windows key code: only the F keys can be told from any other number
    return /key/i.test(field.key) && field.value >= 0x70 && field.value <= 0x87 ? { pad: false, keys: [`f${field.value - 0x6f}`] } : undefined;
  }
  const parts = String(field.value).toLowerCase().replace(/^hold_/, '').split('+').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return undefined;
  if (parts.every((p) => PAD.has(p)) && (parts.length > 1 || /pad|button|combo|bind/i.test(`${section} ${field.key}`))) return { pad: true, keys: parts.map((p) => PAD_SAME[p] ?? p).sort() };
  const plain = parts.filter((p) => !MODS.includes(p));
  if (plain.length !== 1 || !KEY.test(plain[0]!)) return undefined;
  // RadialMenu spells Shift+F7 as toggle_key = F7 and toggle_shift = true.
  const stem = field.key.replace(/_?key$/i, '').toLowerCase();
  const held = MODS.filter((m) => parts.includes(m) || all.some((f) => f.value === true && f.key.toLowerCase() === `${stem}_${m}`));
  return { pad: false, keys: [...held, KEY_SAME[plain[0]!] ?? plain[0]!] };
}

const shown = (k: string) => (k.length <= 3 ? k.toUpperCase() : k.charAt(0).toUpperCase() + k.slice(1));

/** Pairs of mods that answer to the same key, or to the same controller buttons. */
export function keyClashes(mods: ModEntry[], files: Map<string, ConfigFile>, tools: GameTool[] = []): KeyClash[] {
  const ofTools = tools.filter((t) => t.on).flatMap((t) => t.binds.map((b): Bind => {
    const parts = b.keys.split('+').filter(Boolean);
    if (b.keys.endsWith('+')) parts.push(`${parts.pop() ?? ''}+`); // numpad+
    return { modId: `tool:${t.key}`, mod: t.name, fileId: '', section: '', field: { key: b.name, label: b.name, type: 'string', value: b.keys }, pad: false, keys: parts, tool: true };
  }));
  const binds = [...ofTools, ...mods.filter((m) => !m.off).flatMap((m) => m.main.flatMap((ref) => (files.get(ref.id)?.sections ?? []).flatMap((s) => s.fields.flatMap((field): Bind[] => {
    const b = binding(s.name, field, s.fields);
    return b ? [{ modId: m.id, mod: m.name, fileId: ref.id, section: s.name, field, ...b }] : [];
  }))))];
  return binds.flatMap((a, i) => binds.slice(i + 1).filter((b) => a.modId !== b.modId && a.pad === b.pad && a.keys.join('+') === b.keys.join('+')).map((b) => ({ a, b, keys: a.keys.map(shown).join(' + ') })));
}
