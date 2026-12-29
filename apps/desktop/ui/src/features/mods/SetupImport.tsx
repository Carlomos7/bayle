import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { InstallPreview, Profile, SetupImportOptions, SetupPick } from '@/api';
import { useApi } from '@/data/ApiProvider';
import { useAction, useCall, useCurrent } from '@/data/hooks';
import { Dialog } from '@/components/bayle/overlay';
import { Button } from '@/components/ui/button';
import { Checkbox, Input, Segmented, Select } from '@/components/bayle/controls';
import { Tag } from '@/components/bayle/badge';
import { Advanced } from '@/components/bayle/advanced';
import { cn, plural } from '@/lib/utils';

const toggled = <T,>(list: T[], x: T, on: boolean) => (on ? [...list, x] : list.filter((y) => y !== x));

/** Import a whole me3 setup that came as a .zip or folder: a new profile, or into the current one. */
export function SetupImport({ preview, profile, onBack, onClose, onJustOne }: { preview: InstallPreview; profile: Profile; onBack: () => void; onClose: () => void; onJustOne?: () => void }) {
  const api = useApi();
  const call = useCall();
  const { run, pending } = useAction();
  const { game } = useCurrent();
  const setups = preview.setups!;
  const [which, setWhich] = useState(() => Math.max(0, setups.findIndex((s) => s.fits)));
  const [into, setInto] = useState<'new' | 'current'>('new');
  const [typed, setTyped] = useState(setups[which]!.name);
  const [name, setName] = useState(typed);
  const [leaveOut, setLeaveOut] = useState<number[]>([]);
  const [settings, setSettings] = useState<string[]>([]);
  const [choices, setChoices] = useState<Record<string, SetupPick>>({});
  // Work the plan out when the typing stops, not per letter.
  useEffect(() => { const t = setTimeout(() => setName(typed), 350); return () => clearTimeout(t); }, [typed]);

  const setup = setups[which]!;
  const here = setup.mods.filter((m) => m.here);
  const taking = here.filter((m) => !leaveOut.includes(m.index));
  const offered = setup.settings.filter((s) => into === 'new' || !s.same);
  const options: SetupImportOptions = { which, newName: into === 'new' ? name.trim() : null, leaveOut, choices, settings: settings.filter((k) => offered.some((s) => s.key === k)) };
  const plan = useQuery({
    queryKey: ['setupImport', preview.source, profile.id, options],
    queryFn: () => api.planSetupImport(profile.id, preview, options),
    enabled: setup.fits && taking.length > 0 && (into === 'current' || !!name.trim()),
    staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false,
  });
  const waiting = plan.isFetching || (into === 'new' && typed !== name);
  const pick = (i: number) => { setWhich(i); setTyped(setups[i]!.name); setLeaveOut([]); setSettings([]); setChoices({}); };

  const go = async () => {
    if (!plan.data) return;
    const made = await run((a) => a.importSetup(profile.id, preview, plan.data));
    if (!made) return; // its toast says why; the window stays for another try
    onClose();
    if (into === 'new' && game) await call((a) => a.setActiveProfile(game.id, made.profileId));
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()} width={560} title="This looks like a whole me3 setup"
      description={`${setup.name}.me3 lists ${plural(setup.mods.length, 'mod')}. Bayle keeps their order and which ones are on.`}
      footer={<>
        <Button variant="ghost" className="mr-auto" disabled={pending} onClick={onBack}>Back</Button>
        {onJustOne && <Button variant="ghost" disabled={pending} onClick={onJustOne}>Install just one mod…</Button>}
        <Button variant="primary" disabled={!plan.data?.ready || waiting || pending || !taking.length} onClick={() => void go()}>{pending ? 'Importing…' : into === 'new' ? 'Make the profile' : `Add ${plural(taking.length, 'mod')}`}</Button>
      </>}>
      <div className="flex flex-col gap-4">
        {setups.length > 1 && (
          <label className="flex flex-col gap-1.5 text-ui text-t2">It has {setups.length} setups. Which one?
            <Select aria-label="Which setup to import" className="w-full" value={which} onChange={(e) => pick(Number(e.target.value))}>
              {setups.map((s, i) => <option key={i} value={i} disabled={!s.fits}>{s.name} ({s.fits ? plural(s.mods.length, 'mod') : 'another game'})</option>)}
            </Select>
          </label>
        )}
        {!setup.fits ? <p role="alert" className="m-0 text-ui text-warn">This setup is for another game. Switch to that game at the top, then drop it again.</p> : (
          <>
            <div className="flex flex-col gap-2">
              <Segmented aria-label="Where the mods go" value={into} onChange={(v) => { setInto(v); setChoices({}); }}
                options={[{ value: 'new', label: 'New profile' }, { value: 'current', label: `Add to ${profile.name}` }]} />
              {into === 'new'
                ? <Input aria-label="Name of the new profile" value={typed} onChange={(e) => setTyped(e.target.value)} />
                : <p className="m-0 text-xs text-t3">Your own mods stay. You can undo the whole import in Activity.</p>}
            </div>

            <ul className="m-0 max-h-[220px] list-none overflow-y-auto rounded-lg border border-line2 p-0">
              {setup.mods.map((m) => (
                <li key={m.index} className="flex items-center gap-3 border-b border-line px-3 py-2 last:border-b-0">
                  <Checkbox checked={m.here && !leaveOut.includes(m.index)} disabled={!m.here} aria-label={`Import ${m.name}`} onCheckedChange={(on) => setLeaveOut(toggled(leaveOut, m.index, !on))} />
                  <span className={cn('min-w-0 flex-1 truncate text-ui', (!m.here || leaveOut.includes(m.index)) && 'text-t4')} title={m.name}>{m.name}</span>
                  {!m.here ? <span className="text-xs text-warn">not in this download</span> : !m.enabled && <Tag>Off</Tag>}
                  <span className="w-16 text-right text-xs text-t3">{m.kind === 'native' ? 'DLL' : 'package'}</span>
                </li>
              ))}
            </ul>

            {plan.data?.clashes.map((c) => (
              <label key={c.key} className="flex items-center gap-3 text-ui">
                <span className="min-w-0 flex-1">You already have a different <b className="font-semibold">{c.key}</b>{c.mine && c.theirs && <span className="text-t3"> (yours {c.mine}, this one {c.theirs})</span>}</span>
                <Select aria-label={`Which ${c.key} to use`} className="w-[190px]" value={c.choice ?? ''} onChange={(e) => setChoices({ ...choices, [c.key.toLowerCase()]: e.target.value as SetupPick })}>
                  {!c.choice && <option value="">Pick one</option>}
                  <option value="mine">Keep mine</option><option value="incoming">Use this one</option><option value="both">Keep both</option>
                </Select>
              </label>
            ))}
            {plan.isError && <p role="alert" className="m-0 text-ui text-bad">{plan.error.message}</p>}
            {plan.data?.refusals.map((r) => <p key={r} role="alert" className="m-0 text-ui text-bad">{r}</p>)}
            {setup.saveFile && <p className="m-0 text-xs text-warn">Its author plays on a separate save ({setup.saveFile}). Bayle doesn't switch saves for you: without that, this setup uses your normal save. You can set it in Profile settings.</p>}

            <Advanced label="the author's settings, and everything it will do">
              {offered.length > 0 && (
                <div>
                  <p className="m-0 mb-1 text-xs text-t3">Profile settings the author uses. Not used unless you tick them.</p>
                  {offered.map((s) => (
                    <label key={s.key} className="flex cursor-pointer items-center gap-3 py-1 text-ui">
                      <Checkbox checked={settings.includes(s.key)} aria-label={s.label} onCheckedChange={(on) => setSettings(toggled(settings, s.key, on))} />{s.label}: {s.value}
                    </label>
                  ))}
                  {offered.some((s) => settings.includes(s.key) && s.key === 'mem_patch' && s.value === 'off') && <p className="mt-1 mb-0 text-xs text-warn">Less memory can stop the DLC from loading.</p>}
                  {offered.some((s) => settings.includes(s.key) && s.key === 'start_online' && s.value === 'on') && <p className="mt-1 mb-0 text-xs text-warn">Playing on the official servers with mods can get your account banned.</p>}
                </div>
              )}
              <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-xs break-words text-t2">{plan.data?.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
            </Advanced>
          </>
        )}
      </div>
    </Dialog>
  );
}
