import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, FileText, Keyboard, MoreHorizontal, Wrench } from 'lucide-react';
import type { ConfigFileRef } from '@/api';
import { useAction, useConfigContents, useConfigFiles, useGameFolder, useCurrent } from '@/data/hooks';
import { useSearchRequest } from '@/app/nav';
import { toast } from '@/state/toasts';
import { EmptyState, Notice, Page, PageHeader } from '@/components/bayle/layout';
import { OverhaulTag, Tag } from '@/components/bayle/badge';
import { ModThumb } from '@/components/bayle/mod-thumb';
import { Dialog } from '@/components/bayle/overlay';
import { Button, LinkButton } from '@/components/ui/button';
import { DropdownMenu, header, item, type MenuEntry } from '@/components/bayle/menu';
import { useDialogs } from '@/state/dialogs';
import { plural } from '@/lib/utils';
import { OverhaulSheet } from '@/features/overhaul';
import { CoopShare } from './CoopShare';
import { FileSettings, type FileSettingsProps } from './FileSettings';
import { ModList } from './ModList';
import { keyClashes, modEntries, rowId, type Hit, type ModEntry } from './model';

type DraftHandle = NonNullable<Parameters<FileSettingsProps['onDraft']>[1]>;
/** What the right side shows: a mod's settings, or one of its other files (a readme). */
interface Shown { mod: string; file?: string }

const lower = (s: string) => s.replaceAll('\\', '/').toLowerCase();

/**
 * Mod Configs: one entry per mod, all its settings on one page.
 * Changes stay a draft until Save; leaving a mod with a draft asks first.
 */
export function ConfigsPage() {
  const { game, profile } = useCurrent();
  const files = useConfigFiles(profile?.id);
  const showDialog = useDialogs((s) => s.show);
  const [chosen, setChosen] = useState<Shown | undefined>();
  const [asked, setAsked] = useState<string | undefined>();
  const [pending, setPending] = useState<{ to: Shown; scroll?: string } | null>(null);
  const [scroll, setScroll] = useState<{ row: string } | undefined>();
  const [overhaul, setOverhaul] = useState<string | null>(null);
  const { run, pending: saving } = useAction();

  // /configs?file=<id or name> (palette, Mods) opens that file's mod, "mod:<id>" a mod, "setup:<id>" a recipe.
  useSearchRequest('/configs', 'file', (id) => { if (id.startsWith('setup:')) setOverhaul(id.slice(6)); else setAsked(id); });

  const mods = useMemo(() => modEntries(files.data ?? []), [files.data]);
  if (asked && files.data) { setAsked(undefined); const to = find(mods, asked); if (to) setChosen(to); }

  const mod = mods.find((m) => m.id === chosen?.mod) ?? mods.find((m) => m.main.length) ?? mods[0];
  const extra = mod?.more.find((f) => f.id === chosen?.file && !f.isSetup) ?? (mod?.main.length ? undefined : mod?.more.find((f) => !f.isSetup));
  const ids = useMemo(() => [...mods.flatMap((m) => m.main.map((f) => f.id)), ...(extra ? [extra.id] : [])], [mods, extra]);
  const contents = useConfigContents(profile?.id, ids);
  const tools = useGameFolder().data?.tools;
  const clashes = useMemo(() => keyClashes(mods, contents.files, tools), [mods, contents.files, tools]);

  /* ---------------------------------------------------------------- drafts: one Save for the whole mod */
  const handles = useRef(new Map<string, DraftHandle>());
  const [drafts, setDrafts] = useState<Record<string, { count: number; valid: boolean }>>({});
  const onDraft = useCallback((id: string, d: DraftHandle | null) => {
    if (d) handles.current.set(id, d); else handles.current.delete(id);
    setDrafts((was) => {
      const count = d?.count ?? 0, valid = d?.valid ?? true;
      if ((was[id]?.count ?? 0) === count && (was[id]?.valid ?? true) === valid) return was;
      return { ...was, [id]: { count, valid } };
    });
  }, []);
  const count = Object.values(drafts).reduce((n, d) => n + d.count, 0);
  const valid = Object.values(drafts).every((d) => d.valid);

  const save = async (): Promise<boolean> => {
    if (!profile) return false;
    if (!valid) { toast({ kind: 'warn', title: 'Fix the highlighted values first', detail: 'Nothing was saved.' }); return false; }
    for (const [id, d] of [...handles.current]) {
      const change = d.count ? d.change() : null;
      if (change && !(await run((a) => a.saveConfigFile(profile.id, id, change)))) return false;
    }
    return true;
  };
  const discard = () => handles.current.forEach((d) => d.discard());

  // Ctrl+S saves the open mod.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (count) void save();
        else toast({ kind: 'info', title: 'Nothing to save' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /* ---------------------------------------------------------------- moving between mods */
  const go = (to: Shown, row?: string) => {
    const stay = to.mod === mod?.id && to.file === extra?.id;
    if (count && !stay) { setPending({ to, scroll: row }); return; }
    setChosen(to);
    setScroll(row ? { row } : undefined);
  };
  const leave = () => { if (pending) { setChosen(pending.to); setScroll(pending.scroll ? { row: pending.scroll } : undefined); } setPending(null); };
  // A search result or a clash: bring its setting into view and mark it for a moment.
  const shownRow = useRef<object | undefined>(undefined);
  useEffect(() => {
    const el = scroll && scroll !== shownRow.current ? document.getElementById(scroll.row) : null;
    if (!el) return;
    shownRow.current = scroll;
    el.scrollIntoView({ block: 'center' });
    el.animate([{ backgroundColor: 'var(--accent-soft)' }, { backgroundColor: 'transparent' }], 1600);
  }, [scroll, contents.files]);

  if (!profile) return <Page><PageHeader eyebrow={`Mod Configs · ${game?.name ?? ''}`} title="Loading…" /></Page>;

  const overhaulItems: MenuEntry[] = [
    header('Pick the mod'),
    ...profile.mods.filter((m) => m.kind === 'package').map((m): MenuEntry => item(m.name, () => (m.setupId ? setOverhaul(m.setupId) : showDialog({ id: 'install' })), {
      hint: m.setupId ? 'has a recipe' : 'install it again to write one',
      icon: <Wrench />,
    })),
  ];
  const open = (f: ConfigFileRef) => { if (f.isSetup) setOverhaul(f.id.replace(/^setup:/, '')); else go({ mod: mod!.id, file: f.id }); };
  const withSettings = mods.filter((m) => m.main.length).length;
  const list = extra ? [extra] : mod?.main ?? [];
  const total = list.reduce((n, f) => n + (contents.files.get(f.id)?.sections ?? []).reduce((m, s) => m + s.fields.length, 0), 0);
  const about = [total ? plural(total, 'setting') : '', list.length > 1 ? `in ${plural(list.length, 'separate file')}` : '', mod?.overhaul ? 'your other mods are merged into it' : ''].filter(Boolean).join(' · ').replace(' · in ', ' in ');
  const coop = mod?.main.find((f) => f.coop);
  const onHit = (m: ModEntry, h: Hit) => go({ mod: m.id }, rowId(h.fileId, h.section, h.field.key));

  return (
    <Page>
      <PageHeader
        eyebrow={<>Mod Configs <span aria-hidden>·</span> {game?.name}</>}
        title={profile.name}
        subtitle={`${plural(withSettings, 'mod')} you can change. Most mods read their settings when the game starts.`}
        actions={<DropdownMenu align="end" items={overhaulItems} trigger={<LinkButton className="flex items-center gap-1.5 text-ui"><Wrench className="size-3.5" />Write a recipe for a mod…</LinkButton>} />}
      />
      {clashes.length > 0 && (
        <div className="mb-5 overflow-hidden rounded-lg border border-line2">
          {clashes.map(({ a, b, keys }) => (
            <Notice key={`${a.fileId}${a.section}${a.field.key}${b.fileId}${b.section}${b.field.key}`} tone="warn" icon={<Keyboard />} title={`${a.mod} and ${b.mod} both use ${keys}.`}
              actions={[a, b].filter((x) => !x.tool).map((x) => <Button key={x.modId} size="sm" onClick={() => go({ mod: x.modId }, rowId(x.fileId, x.section, x.field.key))}>Change in {x.mod}</Button>)}>
              Pressing it does both.{[a, b].filter((x) => x.tool).map((x) => ` ${x.mod}'s (${x.field.label}) is changed in its own menu in the game.`).join('')}
            </Notice>
          ))}
        </div>
      )}
      {files.isSuccess && mods.length === 0 ? (
        <EmptyState title="Nothing to configure yet">Some mods come with settings you can change. When one does, it shows up here, so you never edit a file by hand.</EmptyState>
      ) : (
        <div className="grid grid-cols-[280px_minmax(0,1fr)] gap-7 max-[1000px]:grid-cols-[240px_minmax(0,1fr)] max-[880px]:grid-cols-1">
          <aside className="sticky top-4 max-h-[calc(100vh-120px)] self-start overflow-y-auto max-[880px]:static max-[880px]:max-h-none">
            <ModList mods={mods} files={contents.files} selected={mod?.id} dirty={count > 0} onSelect={(m) => go({ mod: m.id })} onHit={onHit} />
          </aside>
          {mod && (
            <div className="flex min-w-0 flex-col">
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <ModThumb name={mod.name} size={44} dim={mod.off} />
                <div className="min-w-0 flex-1 pl-1.5">
                  <div className="flex items-center gap-2">
                    <h2 className="m-0 min-w-0 truncate font-serif text-title leading-tight font-semibold" title={mod.name}>{mod.name}</h2>
                    {mod.overhaul && <OverhaulTag />}
                    {mod.off && <Tag>Off</Tag>}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-t3">{extra ? extra.name : about}</div>
                </div>
                {extra && mod.main.length > 0 && <Button size="sm" variant="ghost" icon={<ArrowLeft />} onClick={() => go({ mod: mod.id })}>Back to settings</Button>}
                {coop && !extra && <CoopShare profileId={profile.id} file={coop} blocked={count > 0} />}
                {mod.more.length > 0 && (
                  <DropdownMenu align="end" items={mod.more.map((f) => item(f.isSetup ? 'What Bayle does for this mod' : f.name, () => open(f), { icon: f.isSetup ? <Wrench /> : <FileText />, hint: f.viaFile }))}
                    trigger={<Button size="sm" variant="ghost" icon={<MoreHorizontal />}>Other files</Button>} />
                )}
              </div>
              {mod.off && <p className="mt-0 mb-3 text-ui text-t3">This mod is off in this profile. You can still change its settings.</p>}
              <div className="flex flex-col gap-6">
                {list.map((ref, i) => {
                  const f = contents.files.get(ref.id);
                  if (f) return <FileSettings key={ref.id} profileId={profile.id} file={f} attached={!!ref.attached} place={list.length > 1 ? `File ${i + 1} of ${list.length}` : undefined} onDraft={onDraft} />;
                  const why = contents.errors.get(ref.id);
                  return <p key={ref.id} className="m-0 text-ui text-t3">{why ? `${ref.name} can't be opened: ${why}` : 'Opening…'}</p>;
                })}
                {list.length === 0 && <p className="m-0 text-ui text-t3">This mod has no settings to change.</p>}
              </div>

              {count > 0 && (
                <div role="region" aria-label="Unsaved changes" data-unsaved-bar className="sticky bottom-0 z-[2] mt-5 -mb-2 flex items-center gap-3 rounded-lg border border-line2 bg-raise px-4 py-2.5 shadow-pop">
                  <span className="size-1.5 rounded-full bg-accent" />
                  <span className="flex-1 text-ui"><b className="font-semibold">{plural(count, 'unsaved change')}</b><span className="ml-1.5 text-t3">Nothing is written until you save.</span></span>
                  <Button variant="ghost" size="sm" onClick={discard}>Discard</Button>
                  <Button variant="primary" size="sm" onClick={() => void save()} disabled={saving || !valid} title={valid ? 'Ctrl+S' : 'Fix the highlighted values first'}>Save</Button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <Dialog open={!!pending} onOpenChange={(o) => !o && setPending(null)} title={`Save your changes to ${mod?.name ?? 'this mod'}?`}
        description={`${plural(count, 'change')} not saved yet. Leaving without saving drops ${count === 1 ? 'it' : 'them'}.`}
        footer={<>
          <Button variant="ghost" className="mr-auto" onClick={() => setPending(null)}>Cancel</Button>
          <Button variant="ghost-danger" onClick={() => { discard(); leave(); }}>Discard</Button>
          <Button variant="primary" disabled={saving} onClick={() => void save().then((ok) => (ok ? leave() : setPending(null)))}>Save</Button>
        </>} />

      {overhaul && <OverhaulSheet setupId={overhaul} profileId={profile.id} mode="edit" open onOpenChange={(o) => !o && setOverhaul(null)} />}
    </Page>
  );
}

/** Where a link to this page leads: a file by id or name, or "mod:<id>" (a DLL's path finds the mod that holds it). */
function find(mods: ModEntry[], asked: string): Shown | undefined {
  if (asked.startsWith('mod:')) {
    const id = lower(asked.slice(4));
    const folder = id.endsWith('.dll') ? id.slice(0, id.lastIndexOf('/') + 1) : `${id}/`;
    const m = mods.find((x) => lower(x.id) === id || [...x.main, ...x.more].some((f) => lower(f.modId) === id))
      ?? mods.find((x) => folder.length > 1 && x.main.some((f) => lower(f.id).startsWith(folder)));
    return m && { mod: m.id };
  }
  for (const same of [(f: ConfigFileRef) => f.id === asked, (f: ConfigFileRef) => f.name === asked]) {
    for (const m of mods) {
      if (m.main.some(same)) return { mod: m.id };
      const f = m.more.find((x) => !x.isSetup && same(x));
      if (f) return { mod: m.id, file: f.id };
    }
  }
  return undefined;
}
