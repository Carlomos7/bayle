import { useEffect, useState } from 'react';
import { Ban, Download } from 'lucide-react';
import { useApi } from '@/data/ApiProvider';
import { useCurrent } from '@/data/hooks';
import { useDialogs } from '@/state/dialogs';
import { toast } from '@/state/toasts';
import { cn } from '@/lib/utils';

const nameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;

/**
 * Why a drop would be refused right now, or null. A drop goes over nothing but the install dialog's own first screens:
 * the DOM check catches page-local dialogs and sheets, and the overhaul sheet (a drop there loses the player's choices).
 */
function refusal(ready: boolean): string | null {
  if (!ready) return 'Pick a profile first, then drop the mod again';
  const { open } = useDialogs.getState();
  const installing = open?.id === 'install';
  const shown = [...document.querySelectorAll('[role="dialog"]:not([data-state="closed"]), [role="alertdialog"]:not([data-state="closed"])')];
  const free = (!open || installing) && (shown.length === 0 || (installing && shown.length === 1 && !shown[0]!.classList.contains('bayle-sheet')));
  return free ? null : 'Close the open window first, then drop the mod again';
}

/** Drop a mod anywhere on the window to install it. Not over another dialog: what it is asking comes first. */
export function FileDropTarget() {
  const api = useApi();
  const { game, profile } = useCurrent();
  /** The last drag, kept after it ends so the overlay can fade out with its words still on it. */
  const [drag, setDrag] = useState<{ paths: string[]; no: string | null } | null>(null);
  const [over, setOver] = useState(false);
  const ready = !!game?.supported && !!profile;

  useEffect(() => api.onFileDrop((e) => {
    setOver(e.type === 'over');
    if (e.type === 'leave') return;
    const no = refusal(ready);
    if (e.type === 'over') { setDrag({ paths: e.paths, no }); return; }
    if (!e.paths[0]) return;
    if (no) { toast({ kind: 'warn', title: no }); return; }
    useDialogs.getState().show({ id: 'install', path: e.paths[0] });
    if (e.paths.length > 1) toast({ kind: 'info', title: 'Bayle installs one mod at a time', detail: `Started with ${nameOf(e.paths[0])}. Drop the others after it.` });
  }), [api, ready]);

  if (!drag) return null;
  const { paths, no } = drag;
  // Always mounted after the first drag and hidden by CSS, so it cannot get stuck waiting for an animation to end.
  return (
    <div role="status" data-open={over} aria-hidden={!over}
      className={cn('pointer-events-none fixed inset-0 z-[100] grid place-items-center bg-black/60 p-6 transition-[opacity,visibility] duration-150 motion-reduce:transition-none',
        over ? 'visible opacity-100 starting:opacity-0' : 'invisible opacity-0')}>
      <div className={cn('flex max-w-[min(90vw,460px)] flex-col items-center gap-2 rounded-lg border-2 border-dashed bg-panel px-8 py-7 text-center transition-transform duration-150 motion-reduce:transition-none',
        no ? 'border-warn' : 'border-accent', over ? 'scale-100 starting:scale-95' : 'scale-95')}>
        {no ? <Ban className="size-7 text-warn" /> : <Download className="size-7 text-accent" />}
        <b className="text-body font-semibold">{no ? "Can't drop here" : 'Release to install'}</b>
        <span className="text-ui text-t2">{no ?? `Into ${profile?.name}`}</span>
        <span className="max-w-full truncate font-mono text-xs text-t3">{paths.length > 1 ? `${paths.length} items` : nameOf(paths[0] ?? '')}</span>
      </div>
    </div>
  );
}
