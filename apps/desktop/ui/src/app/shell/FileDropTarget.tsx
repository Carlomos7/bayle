import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { useApi } from '@/data/ApiProvider';
import { useCurrent } from '@/data/hooks';
import { useDialogs } from '@/state/dialogs';
import { toast } from '@/state/toasts';

const nameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** Drop a mod anywhere on the window to install it. Not over another dialog: what it is asking comes first. */
export function FileDropTarget() {
  const api = useApi();
  const { game, profile } = useCurrent();
  const [over, setOver] = useState<string[] | null>(null);
  const ready = !!game?.supported && !!profile;

  useEffect(() => api.onFileDrop((e) => {
    const { open, show } = useDialogs.getState();
    const free = ready && (!open || open.id === 'install');
    setOver(e.type === 'over' && free ? e.paths : null);
    if (e.type !== 'drop' || !e.paths[0]) return;
    if (!free) {
      toast({ kind: 'warn', title: ready ? 'Close the open window first, then drop the mod again' : 'Pick a profile first, then drop the mod again' });
      return;
    }
    show({ id: 'install', path: e.paths[0] });
    if (e.paths.length > 1) toast({ kind: 'info', title: 'Bayle installs one mod at a time', detail: `Started with ${nameOf(e.paths[0])}. Drop the others after it.` });
  }), [api, ready]);

  if (!over) return null;
  return (
    <div role="status" className="pointer-events-none fixed inset-0 z-[100] grid place-items-center bg-black/60 p-6">
      <div className="flex max-w-[min(90vw,460px)] flex-col items-center gap-2 rounded-lg border-2 border-dashed border-accent bg-panel px-8 py-7 text-center">
        <Download className="size-7 text-accent" />
        <b className="text-body font-semibold">Drop to install into {profile?.name}</b>
        <span className="max-w-full truncate font-mono text-xs text-t3">{over.length > 1 ? `${over.length} items` : nameOf(over[0] ?? '')}</span>
      </div>
    </div>
  );
}
