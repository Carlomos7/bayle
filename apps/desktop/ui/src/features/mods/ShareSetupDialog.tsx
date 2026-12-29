import { FEATURES } from '@/lib/features';
import { useQuery } from '@tanstack/react-query';
import { Copy, FileDown } from 'lucide-react';
import type { Profile } from '@/api';
import { useApi } from '@/data/ApiProvider';
import { useCall } from '@/data/hooks';
import { Dialog } from '@/components/bayle/overlay';
import { Button } from '@/components/ui/button';
import { toast } from '@/state/toasts';
import { cn } from '@/lib/utils';

/**
 * Play with friends on the same setup without sending anyone your mod files:
 * a manifest of versions and hashes to share.
 */
export function ShareSetupDialog({ profile, open, onOpenChange }: { profile: Profile; open: boolean; onOpenChange: (o: boolean) => void }) {
  const api = useApi();
  const call = useCall();
  const manifest = useQuery({ queryKey: ['manifest', profile.id], queryFn: () => api.exportManifest(profile.id), enabled: open });
  const m = manifest.data;

  const save = async () => {
    const p = await call((a) => a.saveManifest(profile.id));
    if (p) toast({ kind: 'success', title: 'Setup file saved', detail: `${p}. Send it to a friend; it holds versions and hashes, no mod files.` });
  };
  const copy = () => { if (m) void navigator.clipboard?.writeText(JSON.stringify(m, null, 2)); toast({ kind: 'success', title: 'Setup copied as text' }); };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} width={640} title={`Share ${profile.name} with friends`}
      description="A setup file lists what you have: mod names, versions and fingerprints, loader version and launch options. It holds no mod files, so nothing of anyone's gets redistributed."
      footer={<><Button variant="ghost" icon={<Copy />} onClick={copy} disabled={!m}>Copy</Button><Button variant="primary" icon={<FileDown />} onClick={() => void save()} disabled={!m}>Save setup file</Button></>}>
      {!m ? <p className="text-t3">Reading…</p> : (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-ui text-t3"><span>{m.game}</span><span>me3 {m.me3Version}</span><span>Launch: {m.launch.mode}, online {m.launch.online ? 'on' : 'off'}</span><span>made {m.madeOn}</span></div>
            <ul className="m-0 max-h-[320px] list-none divide-y divide-line overflow-auto rounded-lg border border-line2 p-0 text-ui">
              {m.mods.map((x) => (
                <li key={x.name} className="flex items-center gap-3 px-3 py-1.5">
                  <span className="w-5 text-right text-xs tabular-nums text-t4">{x.order}</span>
                  <span className={cn('flex-1 truncate', !x.enabled && 'text-t4 line-through')}>{x.name}</span>
                  {FEATURES.modVersions && <span className="font-mono text-xs text-t3">{x.version ? `v${x.version}` : ''}</span>}
                  <span className="font-mono text-micro text-t4">{x.hash.slice(0, 8)}</span>
                </li>
              ))}
            </ul>
            {m.configs.length > 0 && <p className="m-0 text-xs text-t3">Also fingerprinted: {m.configs.map((c) => c.file).join(', ')}. Contents stay private; only a fingerprint is shared, so a friend can tell whether yours match.</p>}
          </div>
      )}
    </Dialog>
  );
}
