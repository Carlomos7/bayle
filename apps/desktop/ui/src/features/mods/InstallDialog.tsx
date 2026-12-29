import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { FileArchive, FolderOpen } from 'lucide-react';
import type { InstallPreview, OverhaulSetup } from '@/api';
import { useApi } from '@/data/ApiProvider';
import { useDialogs } from '@/state/dialogs';
import { useAction, useCall, useCurrent, useSetup } from '@/data/hooks';
import { Dialog } from '@/components/bayle/overlay';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/bayle/controls';
import { Tag } from '@/components/bayle/badge';
import { Advanced } from '@/components/bayle/advanced';
import { OverhaulSheet } from '@/features/overhaul';
import { cn, plural } from '@/lib/utils';

/** One way to install: a radio with what it means under it. */
function Way({ checked, onPick, title, tag, children }: { checked: boolean; onPick: () => void; title: string; tag?: string; children: ReactNode }) {
  return (
    <label className={cn('flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5', checked ? 'border-accent bg-hover' : 'border-line2 hover:border-t4')}>
      <input type="radio" name="install-way" checked={checked} onChange={onPick} aria-label={title} className="mt-1 accent-accent" />
      <span className="min-w-0"><span className="flex items-center gap-2 text-body font-medium">{title}{tag && <Tag tone="accent">{tag}</Tag>}</span><span className="mt-0.5 block text-xs text-t3">{children}</span></span>
    </label>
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

  /** The player's pick between merging and a plain install; null until they touch it. */
  const [picked, setPicked] = useState<boolean | null>(null);
  const choice = preview?.detectedAs === 'package' && !!preview.setupId;
  const merging = !!preview?.setupId && (!choice || (picked ?? !!preview.likelyOverhaul));

  const setup = useSetup(merging ? preview?.setupId : undefined, profileId ?? '');
  const blocked = merging ? !setup.data || setup.data.recipe?.check === 'mismatch' : !preview?.items.some((i) => i.include);

  const install = () => {
    if (!profile || !preview) return;
    close();
    // Its toast carries Undo.
    if (merging && setup.data) { const plan = setup.data; void run((a) => a.installOverhaul(profile.id, plan)); }
    else void run((a) => a.install(profile.id, preview));
  };

  if (setupOpen && preview?.setupId && profile) {
    return <OverhaulSheet setupId={preview.setupId} profileId={profile.id} mode="install" open onOpenChange={(o) => { if (!o) close(); }} />;
  }

  return (
    <Dialog open onOpenChange={(o) => !o && close()} width={540}
      title={preview ? `Install ${preview.name}${preview.version ? ` ${preview.version}` : ''}` : 'Install mod'}
      description={preview ? `Into ${profile?.name}. Bayle found ${preview.detectedAs === 'native' ? 'a native (a DLL me3 injects)' : preview.detectedAs === 'overhaul' ? 'a recipe for it, so it is built on top of your other mods' : 'a package (game files me3 overlays)'}.` : 'From a .zip, .7z, .rar, a .dll or a folder. Bayle finds the mod inside, even below a wrapper folder. You can also drop it anywhere on Bayle\'s window.'}
      footer={preview
        ? <><Button variant="ghost" className="mr-auto" onClick={() => { setPreview(null); setPicked(null); setProblem(null); }}>Back</Button><Button variant="ghost" onClick={close}>Cancel</Button><Button variant="primary" onClick={install} disabled={blocked}>Install</Button></>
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
          <div className="flex items-center gap-2 text-xs text-t3"><Tag tone={preview.detectedAs === 'overhaul' ? 'vio' : 'neutral'}>{preview.detectedAs === 'overhaul' ? 'has a recipe' : preview.detectedAs}</Tag><span className="truncate font-mono">{preview.source}</span></div>
          {preview.warnings.map((w) => <p key={w} className="m-0 text-xs text-warn">{w}</p>)}
          <p className="m-0 text-body">{merging ? 'Bayle merges it with your other mods and loads it last, so both keep working.' : preview.detectedAs === 'native' ? 'Bayle adds it to the DLLs me3 loads.' : 'Bayle adds it to the load order as a normal mod.'}</p>
          {!merging && preview.notes?.map((n) => <p key={n} className="m-0 text-ui text-t2">{n}</p>)}
          {merging && (setup.isError ? <p role="alert" className="m-0 text-ui text-bad">{setup.error.message}</p> : !setup.data ? <p role="status" className="m-0 text-xs text-t3">Working out the plan…</p> : <MergePlan setup={setup.data} />)}
          <Advanced label={merging ? 'how it goes in, and every file' : 'how it goes in, and which files'}>
          {choice && (
            <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
              <legend className="mb-2 p-0 text-ui font-semibold">How should it go in?</legend>
              <Way checked={merging} onPick={() => setPicked(true)} title="Merge it as an overhaul" tag={preview.likelyOverhaul ? 'Recommended' : undefined}>
                For big mods that change a lot of the game. Bayle loads it last and combines it with your other mods, so both keep working.
              </Way>
              <Way checked={!merging} onPick={() => setPicked(false)} title="Install as a normal mod">
                For small mods. If another mod changes the same file, only one of them is used.
              </Way>
            </fieldset>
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
