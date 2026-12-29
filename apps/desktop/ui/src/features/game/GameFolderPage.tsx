import { useState } from 'react';
import { CheckCircle2, CircleOff, FolderOpen, Plus, RefreshCw, TriangleAlert } from 'lucide-react';
import type { GameTool, ToolCopy } from '@/api';
import { useAction, useCall, useCurrent, useGameFolder } from '@/data/hooks';
import { EmptyState, Page, PageHeader } from '@/components/bayle/layout';
import { Advanced } from '@/components/bayle/advanced';
import { Switch } from '@/components/bayle/controls';
import { ConfirmDialog } from '@/components/bayle/overlay';
import { Tag } from '@/components/bayle/badge';
import { Button } from '@/components/ui/button';

const when = (d: Date) => d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function ToolCard({ tool }: { tool: GameTool }) {
  const { run, pending } = useAction();
  return (
    <li className="rounded-lg border border-line2 bg-panel px-5 py-4 transition-colors hover:border-t4">
      <div className="flex flex-wrap items-center gap-2">
        {!tool.on ? <CircleOff className="size-4 text-t3" aria-hidden /> : tool.problems.length ? <TriangleAlert className="size-4 text-warn" aria-hidden /> : <CheckCircle2 className="size-4 text-ok" aria-hidden />}
        <h2 className="m-0 text-emphasis font-semibold">{tool.name}</h2>
        {tool.version && <Tag>{tool.version}</Tag>}
        <span className="flex-1" />
        <span className="text-xs text-t3">{tool.lastLoaded ? `Last loaded ${when(tool.lastLoaded)}` : 'No sign that it has ever loaded'}</span>
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => void run((a) => a.copyTool(tool.key))}>Keep a copy</Button>
        {tool.canSwitch && <Switch checked={tool.on} disabled={pending} onCheckedChange={(on) => void run((a) => a.switchTool(tool.key, on))} aria-label={`${tool.name} on`} />}
      </div>
      {tool.files.length > 0 && <div className="mt-1 font-mono text-xs text-t3">{tool.files.join(', ')}</div>}
      {tool.problems.map((p) => <p key={p} className="mt-2 mb-0 text-ui text-warn">{p}</p>)}
      {!tool.on && !tool.problems.length && <p className="mt-2 mb-0 text-ui text-t3">Off. Its files are still here, so you can turn it back on.</p>}
    </li>
  );
}

/** What sits in the game's own folder, outside every profile: ReShade and the upscalers. */
export function GameFolderPage() {
  const { game } = useCurrent();
  const found = useGameFolder();
  const call = useCall();
  const folder = found.data?.folder;
  const { run, pending } = useAction();
  const [adding, setAdding] = useState<string | null>(null);
  const [back, setBack] = useState<ToolCopy | null>(null);
  const pick = async () => {
    const path = await call((a) => a.pickFile({ title: 'Add ReShade, ERSS or GPC-Upscaler', filters: [{ name: 'Download or installer', extensions: ['zip', '7z', 'rar', 'exe'] }] }));
    if (path) setAdding(path);
  };
  const setup = adding?.toLowerCase().endsWith('.exe');
  return (
    <Page>
      <PageHeader eyebrow={game?.name} title="Game folder" subtitle="ReShade and upscalers live beside the game, so they load with every profile. Bayle keeps a copy of anything it replaces."
        actions={<>
          <Button variant="ghost" icon={<RefreshCw />} disabled={found.isFetching} onClick={() => void found.refetch()}>Check again</Button>
          <Button variant="ghost" icon={<FolderOpen />} disabled={!folder} onClick={() => folder && void call((a) => a.openPath(folder))}>Open folder</Button>
          <Button icon={<Plus />} disabled={!folder || pending} onClick={() => void pick()}>Add a tool</Button>
        </>} />
      {found.isError ? <EmptyState title="Bayle couldn't look in the game folder">{found.error.message}</EmptyState>
        : !found.data ? <p className="text-t3">Looking…</p>
        : found.data.tools.length === 0 ? <EmptyState title="Nothing added to the game folder">Bayle looks for ReShade, ERSS and GPC-Upscaler here. None of them is installed.</EmptyState>
        : <ul className="m-0 flex list-none flex-col gap-3 p-0">{found.data.tools.map((t) => <ToolCard key={t.key} tool={t} />)}</ul>}
      {!!found.data?.copies.length && (
        <Advanced label="copies Bayle kept" className="mt-5">
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {found.data.copies.map((c) => (
              <li key={c.id} className="flex items-center gap-3 text-ui">
                <span className="flex-1">{c.name}, {when(c.made)}{c.why && <span className="text-t3"> · {c.why}</span>}</span>
                <span className="text-xs text-t3">{c.files === 1 ? '1 file' : `${c.files} files`}</span>
                <Button size="sm" disabled={pending} onClick={() => setBack(c)}>Put back</Button>
              </li>
            ))}
          </ul>
        </Advanced>
      )}
      <ConfirmDialog open={!!adding} onOpenChange={(o) => !o && setAdding(null)} title={setup ? 'Run this installer?' : 'Add this to the game folder?'} confirmLabel={setup ? 'Run it' : 'Add it'}
        description={setup ? `${adding?.split(/[\\/]/).pop()} is a program from your downloads. Only run it if you got it from the tool's own site. Bayle copies the tools you have first.` : "It loads with every profile, with or without mods. Bayle copies what it replaces first and never overwrites the game's own files. Turn these tools off before you play on the official servers."}
        onConfirm={() => { const path = adding!; setAdding(null); void run((a) => a.installTool(path)); }} />
      <ConfirmDialog open={!!back} onOpenChange={(o) => !o && setBack(null)} title="Put this copy back?" confirmLabel="Put back"
        description="It replaces the tool's files with the ones from this copy. What is there now is kept as a new copy first."
        onConfirm={() => { const id = back!.id; setBack(null); void run((a) => a.restoreTool(id)); }} />
    </Page>
  );
}
