import { useState } from 'react';
import type { ConfigFileRef, ConfigPaste } from '@/api';
import { useAction, useCall } from '@/data/hooks';
import { toast } from '@/state/toasts';
import { Dialog } from '@/components/bayle/overlay';
import { Button } from '@/components/ui/button';
import { TextEditor } from './TextEditor';

/** Seamless Co-op: hand your settings to a friend, or use theirs. A paste shows what changes before it is written. */
export function CoopShare({ profileId, file, blocked }: { profileId: string; file: ConfigFileRef; blocked: boolean }) {
  const call = useCall();
  const { run, pending } = useAction();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [plan, setPlan] = useState<ConfigPaste | null>(null);

  const copy = () => void call(async (a) => {
    await navigator.clipboard.writeText(await a.shareConfig(profileId, file.id));
    toast({ kind: 'success', title: 'Settings copied, password included', detail: 'Paste them to a friend you trust.' });
  });
  const close = () => { setOpen(false); setText(''); setPlan(null); };
  const check = () => void call(async (a) => setPlan(await a.checkConfigPaste(profileId, file.id, text)));
  const use = () => void run((a) => a.pasteConfig(profileId, file.id, text, plan!.stamp)).then((r) => { if (r) close(); });

  return (
    <>
      <Button size="sm" onClick={copy} disabled={blocked} title={blocked ? 'Save or discard your changes first' : 'Copies every co-op setting, the password too'}>Copy for a friend</Button>
      <Button size="sm" onClick={() => setOpen(true)} disabled={blocked} title={blocked ? 'Save or discard your changes first' : undefined}>Use a friend's settings…</Button>
      <Dialog open={open} onOpenChange={(o) => !o && close()} width={560} title="Use a friend's co-op settings"
        description={plan ? undefined : 'Paste the text they copied from Bayle. You see what changes before anything is saved.'}
        footer={<>
          <Button variant="ghost" className="mr-auto" onClick={close}>Cancel</Button>
          {plan ? <><Button variant="ghost" onClick={() => setPlan(null)}>Back</Button><Button variant="primary" onClick={use} disabled={pending || !plan.changes.length}>Use these settings</Button></>
            : <Button variant="primary" onClick={check} disabled={!text.trim()}>Show what changes</Button>}
        </>}>
        {!plan ? <TextEditor value={text} onChange={setText} label="Your friend's settings" />
          : plan.changes.length === 0 ? <p className="m-0 text-ui text-t2">You already have the same settings.</p>
          : (
            <ul className="m-0 max-h-[50vh] list-none divide-y divide-line overflow-auto rounded-lg border border-line2 p-0">
              {plan.changes.map((c) => <li key={c.label} className="flex gap-3 px-3 py-2 text-ui"><span className="flex-1">{c.label}</span><span className="font-mono text-t3">{c.mine || 'empty'}</span><span aria-label="becomes">→</span><span className="font-mono">{c.theirs || 'empty'}</span></li>)}
            </ul>
          )}
        {!!plan?.unknown.length && <p className="mt-2 mb-0 text-xs text-t3">Your version of the mod doesn't have: {plan.unknown.join(', ')}. These are skipped.</p>}
      </Dialog>
    </>
  );
}
