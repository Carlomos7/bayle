import { useEffect, useState } from 'react';
import { ExternalLink, FileWarning, FolderOpen, History, MoreHorizontal, RotateCcw, Unlink } from 'lucide-react';
import type { ConfigFile, ConfigValue } from '@/api';
import { useAction, useCall } from '@/data/hooks';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/bayle/controls';
import { DropdownMenu, item, sep } from '@/components/bayle/menu';
import { Notice } from '@/components/bayle/layout';
import { cn, plural } from '@/lib/utils';
import { FieldRow } from './FieldRow';
import { MarkdownView, TextEditor } from './TextEditor';
import { rowId } from './model';
import { fieldKey, isMarkdown, isTextOnly, useConfigDraft, type ConfigDraft } from './useConfigDraft';

export interface FileSettingsProps {
  profileId: string;
  /** The file as it is now. A draft keeps the version it was started on until it is saved or reloaded. */
  file: ConfigFile;
  attached: boolean;
  /** Name the file: the mod has more than one. */
  titled: boolean;
  /** Tells the page about this file's draft (one Save covers the whole mod). */
  onDraft: (fileId: string, draft: Pick<ConfigDraft, 'count' | 'valid' | 'change' | 'discard'> | null) => void;
}

/** One settings file, as settings or as text. */
export function FileSettings({ profileId, file: latest, attached, titled, onDraft }: FileSettingsProps) {
  const call = useCall();
  const { run } = useAction();
  const [file, setFile] = useState(latest);
  const draft = useConfigDraft(file);
  const [asText, setAsText] = useState(false);
  const [mdEdit, setMdEdit] = useState(false);
  const outdated = latest !== file;
  // Nothing to lose, or it is our own save coming back: show the new version. Otherwise the player decides.
  if (outdated && (draft.count === 0 || draft.matches(latest))) setFile(latest);

  const valid = draft.valid && !(outdated && draft.textEdited); // saving the whole text would undo the other change
  useEffect(() => { onDraft(file.id, { count: draft.count, valid, change: draft.change, discard: draft.discard }); });
  useEffect(() => () => onDraft(file.id, null), [file.id, onDraft]);

  const textOnly = isTextOnly(file);
  const showText = textOnly || asText;
  const formDirty = draft.count > (draft.textEdited ? 1 : 0);
  const lockReason = formDirty ? 'Save or discard the changes first' : draft.textEdited ? 'Save or discard the text changes first' : undefined;
  const folder = file.path.replace(/[\\/][^\\/]*$/, '');

  const setAll = (values: Record<string, ConfigValue>) => file.sections?.forEach((s) => s.fields.forEach((f) => {
    const v = values[fieldKey(s.name, f.key)];
    if (v !== undefined) draft.setValue(s.name, f.key, v);
  }));
  const defaults = Object.fromEntries((file.sections ?? []).flatMap((s) => s.fields.flatMap((f) => (f.default !== undefined && f.type !== 'readonly' ? [[fieldKey(s.name, f.key), f.default] as const] : []))));
  const canReset = showText ? file.original !== undefined && file.original !== draft.text : Object.keys(defaults).length > 0;
  const reset = () => (showText ? draft.setText(file.original!) : setAll(defaults));
  const back = () => (showText ? draft.setText(file.previous!.text) : setAll(file.previous!.values));

  return (
    <section aria-label={file.name}>
      <div className="flex items-center gap-3 border-b border-line pb-2">
        <span className={cn('min-w-0 flex-1 truncate font-mono text-xs', titled ? 'text-t2' : 'text-t4')} title={file.path}>{file.name}</span>
        {!textOnly && (
          <label className={cn('flex items-center gap-2 text-xs text-t2', lockReason ? 'cursor-not-allowed' : 'cursor-pointer hover:text-t1')} title={lockReason}>
            Edit as text
            <Switch checked={asText} onCheckedChange={setAsText} disabled={!!lockReason} aria-label={`Edit ${file.name} as text`} />
          </label>
        )}
        {isMarkdown(file) && <Button size="sm" variant="ghost" onClick={() => setMdEdit(!mdEdit)} aria-pressed={mdEdit}>{mdEdit ? 'Read' : 'Edit'}</Button>}
        <DropdownMenu align="end" items={[
          item('Reset all to default', reset, { icon: <RotateCcw />, disabled: !canReset, why: "Bayle doesn't know this mod's defaults", hint: 'You can check it before you save' }),
          item('Undo the last save', back, { icon: <History />, disabled: !file.previous, why: 'Nothing saved yet', hint: 'You can check it before you save' }),
          sep,
          item('Open in editor', () => void call((a) => a.openPath(file.path)), { icon: <ExternalLink /> }),
          item('Open folder', () => void call((a) => a.openPath(folder)), { icon: <FolderOpen /> }),
          ...(attached ? [sep, item('Detach from this mod', () => void run((a) => a.detachConfig(profileId, file.modId, file.name)), { icon: <Unlink />, hint: 'The file stays where it is' })] : []),
        ]} trigger={<Button variant="ghost" size="sm" iconOnly aria-label={`More for ${file.name}`} icon={<MoreHorizontal />} />} />
      </div>

      {outdated && draft.count > 0 && (
        <Notice tone="warn" icon={<FileWarning />} title="This file changed outside Bayle."
          actions={<Button size="sm" onClick={() => { draft.discard(); setFile(latest); }}>Load the new version</Button>}>
          {draft.textEdited ? 'Load it before you save. Your unsaved text is dropped.' : 'Saving keeps that change and adds yours.'}
        </Notice>
      )}

      <div className="pt-4">
        {isMarkdown(file) && !mdEdit ? <MarkdownView text={draft.text} />
          : showText ? <TextEditor value={draft.text} onChange={draft.setText} label={`${file.name} as text`} />
          : (
            <div className="flex flex-col gap-8">
              {file.sections?.map((s) => (
                <div key={s.name}>
                  {s.label && (
                    <h3 className="m-0 flex items-center gap-3 text-section font-semibold text-t1 after:h-px after:flex-1 after:bg-line2">
                      {s.label}<span className="text-xs font-normal text-t3">{plural(s.fields.length, 'setting')}</span>
                    </h3>
                  )}
                  {s.note && <p className="m-0 mt-1 text-xs text-t3">{s.note}</p>}
                  {file.presets && s.note && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {file.presets.map((p) => <Button key={p.name} size="sm" onClick={() => setAll(p.values)}>{p.name}</Button>)}
                    </div>
                  )}
                  <div className="mt-1">
                    {s.fields.map((f) => (
                      <FieldRow key={f.key} id={rowId(file.id, s.name, f.key)} field={f} value={draft.value(s.name, f)} edited={draft.isEdited(s.name, f)} error={draft.error(s.name, f)}
                        onChange={(v) => draft.setValue(s.name, f.key, v)} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
      </div>
    </section>
  );
}
