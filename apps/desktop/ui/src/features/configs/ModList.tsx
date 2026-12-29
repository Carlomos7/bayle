import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { ConfigFile } from '@/api';
import { SearchInput } from '@/components/bayle/controls';
import { OverhaulTag, Tag } from '@/components/bayle/badge';
import { SectionLabel } from '@/components/bayle/layout';
import { ModThumb } from '@/components/bayle/mod-thumb';
import { cn } from '@/lib/utils';
import { hits, type Hit, type ModEntry } from './model';

const row = 'relative flex w-full cursor-pointer items-center gap-2 rounded-xs px-2 pl-4 text-left text-ui text-t2 hover:bg-hover hover:text-t1';

/** Left column: one row per mod with settings. Searching also lists the settings it finds, in any mod. */
export function ModList({ mods, files, selected, dirty, onSelect, onHit }: { mods: ModEntry[]; files: Map<string, ConfigFile>; selected?: string; dirty: boolean; onSelect: (m: ModEntry) => void; onHit: (m: ModEntry, h: Hit) => void }) {
  const [q, setQ] = useState('');
  const [rest, setRest] = useState(false);
  const query = q.trim().toLowerCase();
  const found = mods.map((m) => ({ m, hits: query ? m.main.flatMap((f) => hits(files.get(f.id), query)) : [] }))
    .filter(({ m, hits: h }) => !query || h.length > 0 || m.name.toLowerCase().includes(query));
  const main = found.filter(({ m }) => m.main.length);
  const others = found.filter(({ m }) => !m.main.length);

  const mod = (m: ModEntry) => (
    <button type="button" onClick={() => onSelect(m)} aria-current={m.id === selected ? 'true' : undefined}
      className={cn(row, 'h-10 font-medium', m.id === selected && 'bg-accent-soft text-t1 before:absolute before:top-1.5 before:bottom-1.5 before:left-1 before:w-[2px] before:rounded-full before:bg-accent hover:bg-accent-soft hover:shadow-[inset_0_0_0_1px_var(--accent-ring)]')}>
      <ModThumb name={m.name} size={22} dim={m.off} />
      <span className={cn('flex-1 truncate', m.off && 'text-t3')} title={m.name}>{m.name}</span>
      {m.overhaul && <OverhaulTag />}
      {m.off && <Tag>Off</Tag>}
      {dirty && m.id === selected && <span className="size-1.5 shrink-0 rounded-full bg-accent" title="Unsaved changes" />}
    </button>
  );

  return (
    <nav aria-label="Mods with settings" className="flex flex-col gap-3">
      <SearchInput value={q} onChange={setQ} placeholder="Find a mod or setting" aria-label="Find a mod or setting" />
      {found.length === 0 && <p className="m-0 px-2 text-ui text-t3">No mod or setting matches “{q}”.</p>}
      {main.length > 0 && <SectionLabel className="-mb-1.5 px-2">Mods with settings</SectionLabel>}
      <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
        {main.map(({ m, hits: h }) => (
          <li key={m.id}>
            {mod(m)}
            {h.slice(0, 8).map((x) => (
              <button key={`${x.fileId}${x.section}.${x.field.key}`} type="button" onClick={() => onHit(m, x)} className={cn(row, 'h-7 pl-12 text-xs')}>
                <span className="truncate">{x.field.label ?? x.field.key}</span>
              </button>
            ))}
            {h.length > 8 && <p className="m-0 pl-12 text-caption text-t4">and {h.length - 8} more in this mod</p>}
          </li>
        ))}
      </ul>
      {others.length > 0 && (
        <div>
          <button type="button" onClick={() => setRest(!rest)} aria-expanded={rest} className={cn(row, 'h-8 pl-2 text-xs text-t3')}>
            <ChevronRight className={cn('size-3.5 transition-transform', rest && 'rotate-90')} />No settings, only a readme or other files ({others.length})
          </button>
          {rest && <ul className="m-0 flex list-none flex-col gap-0.5 p-0">{others.map(({ m }) => <li key={m.id}>{mod(m)}</li>)}</ul>}
        </div>
      )}
    </nav>
  );
}
