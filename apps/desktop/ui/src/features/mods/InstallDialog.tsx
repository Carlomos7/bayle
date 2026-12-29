import { useCallback, useEffect, useRef, useState } from 'react';
import { FileArchive, FolderOpen } from 'lucide-react';
import type { InstallPreview, OverhaulSetup } from '@/api';
import { useApi } from '@/data/ApiProvider';
import { useDialogs } from '@/state/dialogs';
import { useAction, useCall, useCurrent, useSetup } from '@/data/hooks';
import { Dialog } from '@/components/bayle/overlay';
import { Button } from '@/components/ui/button';
import { Checkbox, Select } from '@/components/bayle/controls';
import { Tag } from '@/components/bayle/badge';
import { Advanced } from '@/components/bayle/advanced';
import { OverhaulSheet } from '@/features/overhaul';
import { useQueryClient } from '@tanstack/react-query';
import { qk } from '@/data/queryKeys';
import { cn, plural } from '@/lib/utils';
import { SetupImport } from './SetupImport';

type Dll = NonNullable<InstallPreview['dlls']>[number];

/** The DLLs of a download: which ones me3 loads, and which of those start early. */
function DllList({ dlls, onChange }: { dlls: Dll[]; onChange: (dlls: Dll[]) => void }) {
  const set = (path: string, patch: Partial<Dll>) => onChange(dlls.map((d) => (d.path === path ? { ...d, ...patch } : d)));
  return (
    <div>
      <div className="mb-2 text-ui font-semibold">Which DLLs should me3 load?</div>
      <ul className="m-0 max-h-[240px] list-none overflow-y-auto rounded-lg border border-line2 p-0">
        {dlls.map((d) => (
          <li key={d.path} className="border-b border-line px-3 py-2 last:border-b-0">
            <div className="flex items-center gap-3">
              <Checkbox checked={d.load} aria-label={`Load ${d.path}`} onCheckedChange={(load) => set(d.path, { load })} />
              <span className={cn('min-w-0 flex-1 truncate font-mono text-ui', !d.load && 'text-t4')} title={d.path}>{d.path}</span>
              {d.load && <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-t3"><Checkbox checked={d.early} aria-label={`Start ${d.path} early`} onCheckedChange={(early) => set(d.path, { early })} />start early</label>}
            </div>
            {d.why && <div className={cn('mt-0.5 pl-7 text-xs', d.load && d.risky ? 'text-warn' : 'text-t3')}>{d.load && d.risky ? `Careful: ${d.why}. Loading it can stop the game from starting.` : d.why}</div>}
          </li>
        ))}
      </ul>
      <p className="mt-1.5 mb-0 text-xs text-t3">Files you don't load are still copied, since the mod may need them. Change the order later by dragging on Mods.</p>
    </div>
  );
}

/** What installing it as an overhaul does, and what stops it. */
function MergePlan({ setup }: { setup: OverhaulSetup }) {
  const loaded = setup.dlls.filter((d) => d.load !== false).map((d) => d.name);
  const stops = setup.recipe?.check === 'mismatch' ? (setup.recipe.differences ?? ["This download doesn't match its setup."]) : [];
  return (
    <>
      {stops.map((s) => <p key={s} role="alert" className="m-0 text-ui text-bad">{s}</p>)}
      <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-ui text-t2">
        {loaded.length > 0 && <li>Loads {plural(loaded.length, 'DLL')}: {loaded.join(', ')}</li>}
        {setup.plan?.map((line, i) => <li key={i}>{line}</li>)}
      </ul>
    </>
  );
}

/** Install a mod on one screen: Bayle picks how it goes in and says what it will do; Install does it. */
export function InstallDialog({ path }: { path?: string }) {
  const close = useDialogs((s) => s.close);
  const { profile } = useCurrent();
  const api = useApi();
  const call = useCall();
  const { run } = useAction();
  const [preview, setPreview] = useState<InstallPreview | null>(null);
  const [loading, setLoading] = useState(false);
  /** Why the download can't be installed; stays on screen, unlike a toast. */
  const [problem, setProblem] = useState<string | null>(null);
  /** The file-by-file sheet, for changing the plan before it runs. */
  const [setupOpen, setSetupOpen] = useState(false);
  /** Install one mod of a download that holds a whole setup. */
  const [justOne, setJustOne] = useState(false);
  const cache = useQueryClient();

  const profileId = profile?.id;
  const read = useCallback(async (source: string) => {
    setLoading(true);
    setProblem(null);
    try { setPreview(await api.previewInstall({ path: source, profileId })); } catch (e) { setProblem((e as Error).message); } finally { setLoading(false); }
  }, [api, profileId]);

  const pick = async (kind: 'file' | 'folder') => {
    const src = await call((a) => (kind === 'file'
      ? a.pickFile({ title: 'Install a mod', filters: [{ name: 'Mods', extensions: ['zip', '7z', 'rar', 'dll'] }] })
      : a.pickFolder({ title: 'Install a mod folder' })));
    if (src) await read(src);
  };

  // Opened with a path (e.g. "Add a folder that is not loaded"): read it straight away.
  const started = useRef(false);
  useEffect(() => {
    if (!path || !profileId || started.current) return;
    started.current = true;
    void read(path);
  }, [path, profileId, read]);

  /** The player's pick between merging and a plain install; null until they touch it. Bayle only picks merging for an overhaul it has a recipe for. */
  const [picked, setPicked] = useState<boolean | null>(null);
  const known = preview?.detectedAs === 'overhaul';
  const merging = !!preview?.setupId && (picked ?? known);

  const setup = useSetup(merging ? preview?.setupId : undefined, profileId ?? '');
  const blocked = merging ? !setup.data || setup.data.recipe?.check === 'mismatch' : !preview?.items.some((i) => i.include) || (preview.detectedAs === 'native' && !!preview.dlls && !preview.dlls.some((d) => d.load));
  const loads = preview?.dlls?.filter((d) => d.load) ?? [];
  const skips = (preview?.dlls?.length ?? 0) - loads.length;

  const install = () => {
    if (!profile || !preview) return;
    close();
    // Its toast carries Undo.
    if (merging && setup.data) { const plan = setup.data; void run((a) => a.installOverhaul(profile.id, plan)); }
    else void run((a) => a.install(profile.id, preview));
  };

  const back = () => { setPreview(null); setPicked(null); setProblem(null); setJustOne(false); };
  const pickVariant = async (variant: string) => {
    const next = await call((a) => a.previewVariant(preview!, variant));
    if (!next) return;
    setPicked(null);
    setPreview(next);
    if (next.setupId) cache.removeQueries({ queryKey: qk.setup(next.setupId) }); // it was about the other mod
  };

  if (preview?.setups && profile && (!justOne || preview.onlySetup)) {
    return <SetupImport preview={preview} profile={profile} onBack={back} onClose={close} onJustOne={preview.onlySetup ? undefined : () => setJustOne(true)} />;
  }

  if (setupOpen && preview?.setupId && profile) {
    return <OverhaulSheet setupId={preview.setupId} profileId={profile.id} mode="install" open onOpenChange={(o) => { if (!o) close(); }} />;
  }

  return (
    <Dialog open onOpenChange={(o) => !o && close()} width={540}
      title={preview ? `Install ${preview.name}${preview.version ? ` ${preview.version}` : ''}` : 'Install mod'}
      description={preview ? `Into ${profile?.name}. Bayle found ${preview.detectedAs === 'native' ? 'a native (a DLL me3 injects)' : preview.detectedAs === 'overhaul' ? 'a recipe for it, so it is built on top of your other mods' : 'a package (game files me3 overlays)'}.` : 'From a .zip, .7z, .rar, a .dll or a folder. Bayle finds the mod inside, even below a wrapper folder. You can also drop it anywhere on Bayle\'s window.'}
      footer={preview
        ? <><Button variant="ghost" className="mr-auto" onClick={back}>Back</Button><Button variant="ghost" onClick={close}>Cancel</Button>
          {preview.overhaulRefused
            ? <Button disabled title={preview.overhaulRefused}>Install as overhaul</Button>
            : preview.setupId && <Button onClick={() => setPicked(!merging)}>{merging ? 'Install as normal mod…' : 'Install as overhaul…'}</Button>}
          <Button variant="primary" onClick={install} disabled={blocked}>{merging ? 'Install as overhaul' : known || picked === false ? 'Install as normal mod' : 'Install'}</Button></>
        : <Button variant="ghost" onClick={close}>Cancel</Button>}>
      {!preview ? (
        <div className="grid grid-cols-2 gap-3">
          <button type="button" disabled={loading} onClick={() => void pick('file')} className="flex flex-col items-start gap-2 rounded-lg border border-line2 p-4 text-left enabled:hover:border-t4 enabled:hover:bg-hover disabled:opacity-60">
            <FileArchive className="size-5 text-accent" /><b className="font-semibold">A file</b><span className="text-xs text-t3">.zip, .7z, .rar or .dll</span>
          </button>
          <button type="button" disabled={loading} onClick={() => void pick('folder')} className="flex flex-col items-start gap-2 rounded-lg border border-line2 p-4 text-left enabled:hover:border-t4 enabled:hover:bg-hover disabled:opacity-60">
            <FolderOpen className="size-5 text-accent" /><b className="font-semibold">A folder</b><span className="text-xs text-t3">already unpacked</span>
          </button>
          {loading && <p role="status" className="col-span-2 m-0 text-xs text-t3">Reading the download…</p>}
          {problem && <p role="alert" className="col-span-2 m-0 text-ui text-bad">{problem}</p>}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2 text-xs text-t3"><Tag tone={known ? 'vio' : 'neutral'}>{known ? 'known overhaul' : preview.detectedAs}</Tag><span className="truncate font-mono">{preview.source}</span></div>
          {preview.setups && <div className="flex items-center gap-3 text-ui text-t2"><span className="flex-1">This download is a whole me3 setup.</span><Button size="sm" onClick={() => setJustOne(false)}>Import all of it</Button></div>}
          {preview.variants && (
            <label className="flex flex-col gap-1.5 text-ui text-t2">
              This download has {plural(preview.variants.length, 'mod')} in it. Bayle installs one at a time.
              <Select aria-label="Which mod to install" className="w-full" value={preview.variant} onChange={(e) => void pickVariant(e.target.value)}>
                {preview.variants.map((v) => <option key={v} value={v}>{v}</option>)}
              </Select>
            </label>
          )}
          {preview.warnings.map((w) => <p key={w} className="m-0 text-xs text-warn">{w}</p>)}
          <p className="m-0 text-body">{merging ? 'Bayle merges it with your other mods and loads it last, so both keep working.' : preview.detectedAs === 'native' ? 'Bayle adds it to the DLLs me3 loads.' : 'Bayle adds it to the load order as a normal mod.'}</p>
          {!known && merging && <p className="m-0 text-ui text-warn">Only do this if the mod's page calls it an overhaul or says to merge it. Your other mods get merged into it, and it loads last.</p>}
          {(known || preview.overhaulRefused) && !merging && <p className="m-0 text-ui text-warn">{preview.overhaulRefused ?? 'Bayle knows this one as an overhaul.'} As a normal mod, only one version of a file it shares with another mod is used.</p>}
          {preview.overhaulHint && !merging && <p className="m-0 text-ui text-t2">This might be an overhaul: {preview.overhaulHint}. Check the mod's page. If it is one, use Install as overhaul.</p>}
          {!merging && loads.length > 0 && <p className="m-0 text-ui text-t2">Loads {loads.map((d) => d.path.split('/').pop()).join(', ')}.{skips > 0 && ` ${plural(skips, 'other DLL')} won't be loaded; Advanced says why.`}</p>}
          {!!preview.authorSays?.length && (
            <div className="rounded-lg border border-line2 px-3 py-2">
              <div className="text-xs font-semibold text-t2">From the author's readme</div>
              <ul className="m-0 mt-1 flex list-disc flex-col gap-0.5 pl-4 text-xs text-t2">{preview.authorSays.map((l) => <li key={l}>{l}</li>)}</ul>
            </div>
          )}
          {!merging && preview.notes?.map((n) => <p key={n} className="m-0 text-ui text-t2">{n}</p>)}
          {merging && (setup.isError ? <p role="alert" className="m-0 text-ui text-bad">{setup.error.message}</p> : !setup.data ? <p role="status" className="m-0 text-xs text-t3">Working out the plan…</p> : <MergePlan setup={setup.data} />)}
          <Advanced label={merging ? 'how it goes in, and every file' : 'how it goes in, and which files'}>
          {!merging && !!preview.dlls?.length && <DllList dlls={preview.dlls} onChange={(dlls) => setPreview({ ...preview, dlls })} />}
          {!merging && !!preview.authorSettings?.length && (
            <div>
              <div className="mb-1 text-ui font-semibold">Profile settings the author uses</div>
              <p className="m-0 mb-2 text-xs text-t3">Not used unless you tick them. They change the whole profile, so every mod in it is affected.</p>
              {preview.authorSettings.map((x) => (
                <label key={x.key} className="flex cursor-pointer items-center gap-3 py-1 text-ui">
                  <Checkbox checked={x.use} aria-label={x.label} onCheckedChange={(use) => setPreview({ ...preview, authorSettings: preview.authorSettings!.map((y) => (y.key === x.key ? { ...y, use } : y)) })} />
                  <span className="flex-1">{x.label}: {x.value}</span><span className="text-xs text-t3">now {x.now}</span>
                </label>
              ))}
              {preview.authorSettings.some((x) => x.use && x.key === 'mem_patch' && x.value === 'off') && <p className="mt-1 mb-0 text-xs text-warn">Less memory can stop the DLC from loading.</p>}
              {preview.authorSettings.some((x) => x.use && x.key === 'start_online' && x.value === 'on') && <p className="mt-1 mb-0 text-xs text-warn">Playing on the official servers with mods can get your account banned.</p>}
            </div>
          )}
            {merging && setup.data && <Button size="sm" className="self-start" onClick={() => setSetupOpen(true)}>Change files and DLLs…</Button>}
          {!merging && <ul className="m-0 list-none overflow-hidden rounded-lg border border-line2 p-0">
            {preview.items.map((it, i) => (
              <li key={it.path} className="flex items-center gap-3 border-b border-line px-3 py-2 last:border-b-0">
                <Checkbox checked={it.include} aria-label={`Include ${it.path}`}
                  onCheckedChange={(on) => setPreview({ ...preview, items: preview.items.map((x, j) => (j === i ? { ...x, include: on } : x)) })} />
                <span className={cn('flex-1 truncate font-mono text-ui', !it.include && 'text-t4 line-through')}>{it.path}</span>
                <span className="text-xs text-t3">{it.what}</span><span className="w-14 text-right text-xs text-t4 tabular-nums">{it.size}</span>
              </li>
            ))}
          </ul>}
          </Advanced>
        </div>
      )}
    </Dialog>
  );
}
