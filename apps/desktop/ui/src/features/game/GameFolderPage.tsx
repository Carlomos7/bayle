import { CheckCircle2, FolderOpen, RefreshCw, TriangleAlert } from 'lucide-react';
import type { GameTool } from '@/api';
import { useCall, useCurrent, useGameFolder } from '@/data/hooks';
import { EmptyState, Page, PageHeader } from '@/components/bayle/layout';
import { Tag } from '@/components/bayle/badge';
import { Button } from '@/components/ui/button';

const when = (d: Date) => d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function ToolCard({ tool }: { tool: GameTool }) {
  return (
    <li className="rounded-lg border border-line2 bg-panel px-5 py-4 transition-colors hover:border-t4">
      <div className="flex flex-wrap items-center gap-2">
        {tool.problems.length ? <TriangleAlert className="size-4 text-warn" aria-hidden /> : <CheckCircle2 className="size-4 text-ok" aria-hidden />}
        <h2 className="m-0 text-emphasis font-semibold">{tool.name}</h2>
        {tool.version && <Tag>{tool.version}</Tag>}
        <span className="flex-1" />
        <span className="text-xs text-t3">{tool.lastLoaded ? `Last loaded ${when(tool.lastLoaded)}` : 'No sign that it has ever loaded'}</span>
      </div>
      {tool.files.length > 0 && <div className="mt-1 font-mono text-xs text-t3">{tool.files.join(', ')}</div>}
      {tool.problems.map((p) => <p key={p} className="mt-2 mb-0 text-ui text-warn">{p}</p>)}
    </li>
  );
}

/** What sits in the game's own folder, outside every profile: ReShade and the upscalers. Bayle only looks. */
export function GameFolderPage() {
  const { game } = useCurrent();
  const found = useGameFolder();
  const call = useCall();
  const folder = found.data?.folder;
  return (
    <Page>
      <PageHeader eyebrow={game?.name} title="Game folder" subtitle="ReShade and upscalers live beside the game, so they load with every profile. Bayle only looks here; it changes nothing."
        actions={<>
          <Button variant="ghost" icon={<RefreshCw />} disabled={found.isFetching} onClick={() => void found.refetch()}>Check again</Button>
          <Button icon={<FolderOpen />} disabled={!folder} onClick={() => folder && void call((a) => a.openPath(folder))}>Open folder</Button>
        </>} />
      {found.isError ? <EmptyState title="Bayle couldn't look in the game folder">{found.error.message}</EmptyState>
        : !found.data ? <p className="text-t3">Looking…</p>
        : found.data.tools.length === 0 ? <EmptyState title="Nothing added to the game folder">Bayle looks for ReShade, ERSS and GPC-Upscaler here. None of them is installed.</EmptyState>
        : <ul className="m-0 flex list-none flex-col gap-3 p-0">{found.data.tools.map((t) => <ToolCard key={t.key} tool={t} />)}</ul>}
    </Page>
  );
}
