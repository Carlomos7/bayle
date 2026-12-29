import { useState } from 'react';
import { CheckCircle2, Download, FolderOpen, Search, TriangleAlert } from 'lucide-react';
import { useDialogs } from '@/state/dialogs';
import { useUi } from '@/state/ui';
import type { Me3Setup } from '@/api';
import { useCall, useCurrent, useGames, useMe3Setup, useProfiles, useSettings } from '@/data/hooks';
import { Dialog } from '@/components/bayle/overlay';
import { Button } from '@/components/ui/button';
import { Wordmark } from '@/components/bayle/layout';
import { Select } from '@/components/bayle/controls';
import { Advanced } from '@/components/bayle/advanced';
import { cn, plural } from '@/lib/utils';

const ME3_PAGE = 'https://github.com/garyttierney/me3/releases/latest';

/** The me3 the player already has: which profile to start with per game, and what its settings file says. */
function Me3Step({ setup }: { setup: Me3Setup }) {
  const call = useCall();
  const games = (useGames().data ?? []).filter((g) => g.supported);
  const { game: current } = useCurrent();
  const pickMe3 = async () => {
    const p = await call((a) => a.pickFile({ title: 'Where is me3.exe?', filters: [{ name: 'me3', extensions: ['exe'] }] }));
    if (p) await call((a) => a.updateSettings({ paths: { me3: p } } as never), { title: 'me3 set' });
  };
  const box = 'flex items-center gap-3 rounded-lg border border-line2 bg-panel px-4 py-3';
  if (!setup.exe) {
    return (
      <div className={box}>
        <TriangleAlert className="size-4 shrink-0 text-warn" />
        <div className="min-w-0 flex-1"><div className="text-body font-medium">me3 isn't installed yet</div><div className="text-xs text-t3">It starts the game with your mods. Get its installer, run it, then come back here.</div></div>
        <Button size="sm" variant="ghost" onClick={() => void pickMe3()}>I have it</Button>
        <Button size="sm" variant="primary" onClick={() => void call((a) => a.openUrl(ME3_PAGE))}>Get me3</Button>
      </div>
    );
  }
  const toml = games.flatMap((g) => { const f = setup.file.games[g.id]; return f && Object.keys(f).length ? [{ g, f }] : []; });
  // The two switches are one choice for every game; the first game's file decides them.
  const boot = toml.find((t) => t.f.boot_boost !== undefined)?.f.boot_boost;
  const skip = toml.find((t) => t.f.skip_logos !== undefined)?.f.skip_logos;
  const exes = Object.fromEntries(toml.flatMap(({ g, f }) => (f.exe && g.id === current?.id ? // the engine saves the selected game's program only
     [[g.id, f.exe] as const] : [])));
  const bringIn = () => call((a) => a.updateSettings({
    launch: { useMe3File: false, ...(boot !== undefined ? { bootBoost: boot } : {}), ...(skip !== undefined ? { showLogos: !skip } : {}) },
    ...(Object.keys(exes).length ? { paths: { games: exes } } : {}),
  } as never), { title: 'Your me3 settings are in Bayle', detail: 'Change them any time in Settings, under Launch.' });
  return (
    <>
      <div className={box}>
        <CheckCircle2 className="size-4 shrink-0 text-ok" />
        <div className="min-w-0 flex-1">
          <div className="text-body font-medium">{setup.profiles.length ? 'We found your me3 setup' : 'me3 is ready'}{setup.version && <span className="text-t3"> · {setup.version}</span>}</div>
          <div className="truncate font-mono text-xs text-t3">{setup.exe}</div>
        </div>
        <Button size="sm" variant="ghost" onClick={() => void pickMe3()}>Change</Button>
      </div>
      {games.map((g) => {
        const mine = setup.profiles.filter((p) => p.gameId === g.id);
        if (!mine.length) return null;
        const active = mine.find((p) => p.path === g.activeProfileId);
        return (
          <div key={g.id} className={box}>
            <div className="min-w-0 flex-1"><div className="text-body font-medium">{g.name}</div><div className="text-xs text-t3">{plural(mine.length, 'profile')} found. They stay where they are.</div></div>
            <Select aria-label={`Profile to use for ${g.name}`} className="w-[230px]" value={active?.path ?? ''} onChange={(e) => e.target.value && void call((a) => a.setActiveProfile(g.id, e.target.value))}>
              {!active && <option value="">Pick one to use</option>}
              {mine.map((p) => <option key={p.path} value={p.path} disabled={!!p.problem}>{p.name} ({p.problem ? "can't be read" : plural(p.mods, 'mod')})</option>)}
            </Select>
          </div>
        );
      })}
      {setup.file.problem ? <p className="m-0 text-ui text-warn">Your me3.toml can't be read, so me3 skips it: {setup.file.problem}</p> : toml.length > 0 && (
        <Advanced label="your me3.toml settings">
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-ui text-t2">
            {toml.map(({ g, f }) => <li key={g.id}><b className="font-medium text-t1">{g.name}:</b> {Object.entries(f).map(([k, v]) => `${k} = ${String(v)}`).join(', ')}</li>)}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="primary" onClick={() => void bringIn()}>Use these in Bayle</Button>
            <Button size="sm" onClick={() => void call((a) => a.updateSettings({ launch: { useMe3File: true } } as never), { title: 'Bayle follows me3.toml' })}>Keep following the file</Button>
          </div>
          <p className="m-0 text-xs text-t3">The file itself is never changed.</p>
        </Advanced>
      )}
    </>
  );
}

/**
 * First run: three short screens, each one question, all skippable.
 * 1 Where is the game  2 me3  3 What do you want to do first.
 * Ends on Mods. Reopen it any time from Help › Welcome tour.
 */
export function Welcome() {
  const open = useDialogs((s) => s.open?.id === 'welcome');
  const close = useDialogs((s) => s.close);
  const show = useDialogs((s) => s.show);
  const setOnboarded = useUi((s) => s.setOnboarded);
  const games = useGames();
  const settings = useSettings();
  const me3 = useMe3Setup(open);
  const call = useCall();
  const [step, setStep] = useState(0);
  const supported = (games.data ?? []).filter((g) => g.supported);
  const folderOf = (id: string) => settings.data?.paths.games[id];

  const { game } = useCurrent();
  const profiles = useProfiles(game?.id ?? '');
  const finish = (then?: () => void) => { setOnboarded(true); close(); setStep(0); then?.(); };
  // Look around: Mods needs a profile to show; one is made only when the game has none yet.
  const lookAround = async () => {
    if (!game?.supported || !profiles.data || profiles.data.length) return;
    const r = await call((a) => a.createProfile(game.id, 'My mods'), { title: 'Made an empty profile, My mods', detail: 'Add mods to it when you like.' });
    if (r) await call((a) => a.setActiveProfile(game.id, r.profileId));
  };
  // The engine wants the game's program, not its folder.
  const pickGame = async (gameId: string, name: string) => {
    const p = await call((a) => a.pickFile({ title: `Where is ${name} installed?`, filters: [{ name: 'Game program', extensions: ['exe'] }] }));
    if (p) await call((a) => a.updateSettings({ paths: { games: { [gameId]: p } } } as never), { title: `${name} folder set` });
  };

  const steps = [
    {
      title: 'Where are your games?',
      body: (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {supported.map((g) => {
            const f = folderOf(g.id);
            return (
              <li key={g.id} className="flex items-center gap-3 rounded-lg border border-line2 bg-panel px-4 py-3">
                {f ? <CheckCircle2 className="size-4 shrink-0 text-ok" /> : <FolderOpen className="size-4 shrink-0 text-warn" />}
                <div className="min-w-0 flex-1">
                  <div className="text-body font-medium">{g.name}{f ? ' found' : ''}</div>
                  <div className="truncate font-mono text-xs text-t3">{f ?? 'Not found. Pick the game\'s .exe.'}</div>
                </div>
                <Button size="sm" variant="ghost" onClick={() => void pickGame(g.id, g.name)}>{f ? 'Change' : 'Pick game'}</Button>
              </li>
            );
          })}
        </ul>
      ),
      note: 'Bayle looked in the usual Steam folders. Nothing in the game folder is changed by this.',
    },
    {
      title: 'Your me3 setup',
      body: me3.data ? <Me3Step setup={me3.data} /> : <p role="status" className="m-0 text-ui text-t3">{me3.isError ? me3.error.message : 'Looking for me3…'}</p>,
      note: 'me3 is the program that loads mods, without touching the game\'s own files. To move a profile into Bayle\'s folder, use its menu on Mods.',
    },
    {
      title: 'What first?',
      body: (
        <div className="grid grid-cols-2 gap-3 max-[640px]:grid-cols-1">
          {[
            { icon: <Download />, title: 'Add a mod', hint: 'From a download: a .zip, .7z, .rar, a .dll or a folder.', run: () => finish(() => show({ id: 'install' })) },
            { icon: <Search />, title: 'Just look around', hint: 'Start on Mods with an empty profile. Add things when you like.', run: () => finish(() => void lookAround()) },
          ].map((c) => (
            <button key={c.title} type="button" onClick={c.run} className="flex flex-col items-start gap-2 rounded-lg border border-line2 bg-panel p-4 text-left transition-colors hover:border-t4 hover:bg-hover">
              <span className="text-accent [&_svg]:size-5">{c.icon}</span>
              <b className="font-semibold">{c.title}</b>
              <span className="text-xs leading-snug text-t3">{c.hint}</span>
            </button>
          ))}
        </div>
      ),
      note: 'Whatever you pick, everything Bayle does can be undone from Activity.',
    },
  ];
  const s = steps[step]!;
  const last = step === steps.length - 1;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && finish()} width={640} header={<Wordmark className="mb-3" />}
      title={<span className="flex items-center gap-3">{s.title}<span className="text-xs font-normal text-t4">{step + 1} of {steps.length}</span></span>}
      description={step === 0 ? 'Three quick questions and you are in. You can skip any of them.' : undefined}
      footer={<>
        <Button variant="ghost" className="mr-auto" onClick={() => finish()}>Skip</Button>
        {step > 0 && <Button variant="ghost" onClick={() => setStep(step - 1)}>Back</Button>}
        {!last && <Button variant="primary" onClick={() => setStep(step + 1)}>Next</Button>}
      </>}>
      <div className="flex flex-col gap-3">
        <div className="flex gap-1" aria-hidden>{steps.map((_, i) => <span key={i} className={cn('h-1 flex-1 rounded-full', i <= step ? 'bg-accent' : 'bg-line2')} />)}</div>
        {s.body}
        <p className="m-0 text-xs text-t3">{s.note}</p>
      </div>
    </Dialog>
  );
}

const WORDS: { word: string; means: string }[] = [
  { word: 'Profile', means: 'One set of mods, in order. It can have its own standard save (.sl2); Seamless Co-op saves (.co2) are shared between profiles. Launch runs the active one.' },
  { word: 'Package', means: 'A mod made of game files. me3 lays its files over the game\'s own.' },
  { word: 'Native', means: 'A mod that is a program (a .dll). It runs inside the game. These are the ones a game update can break.' },
  { word: 'Recipe', means: 'How Bayle installs a mod: which files go where and what gets merged. Most mods come with one or Bayle writes it.' },
  { word: 'Merge', means: 'When two mods change the same file, Bayle combines both sets of changes instead of keeping only one.' },
  { word: 'Clash', means: 'Two mods changed the exact same thing. One has to win. The later mod wins unless you pick.' },
  { word: 'Loads last', means: 'A big mod built on top of everything above it, so it has to be at the bottom of the list.' },
  { word: 'Rebuild', means: 'Redo the merge after something changed. Launch does it for you.' },
];

/** The eight words Bayle uses, in plain language. Help › Words Bayle uses. */
export function Glossary() {
  const open = useDialogs((s) => s.open?.id === 'glossary');
  const close = useDialogs((s) => s.close);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()} width={560} title="Words Bayle uses" description="Eight words. Everything else is plain English."
      footer={<Button onClick={close}>Close</Button>}>
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-5 gap-y-2.5 text-ui">
        {WORDS.map((w) => <div key={w.word} className="contents"><dt className="font-semibold">{w.word}</dt><dd className="m-0 text-t2">{w.means}</dd></div>)}
      </dl>
    </Dialog>
  );
}
