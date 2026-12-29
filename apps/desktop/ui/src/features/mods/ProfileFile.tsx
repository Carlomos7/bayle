import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Profile, Tri } from '@/api';
import { ConfirmDialog, Dialog } from '@/components/bayle/overlay';
import { Advanced } from '@/components/bayle/advanced';
import { Input, Select } from '@/components/bayle/controls';
import { Button } from '@/components/ui/button';
import { useApi } from '@/data/ApiProvider';
import { useAction, useProfileExtras, useProfileOptions } from '@/data/hooks';
import { TextEditor } from '@/features/configs/TextEditor';

/* ------------------------------------------------------------------ edit as text */

/** The profile's .me3 file. A save that does not parse changes nothing and says why. */
export function ProfileTextDialog({ profile, onClose }: { profile: Profile; onClose: () => void }) {
  const api = useApi();
  const { run, pending } = useAction();
  // Read once: a refresh in the background must not replace what is being typed.
  const file = useQuery({ queryKey: ['profileText', profile.id], queryFn: () => api.getProfileText(profile.id), staleTime: Infinity, gcTime: 0 });
  const [typed, setTyped] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const text = typed ?? file.data?.text ?? '';
  const dirty = !!file.data && text !== file.data.text;
  const leave = () => (dirty ? setAsking(true) : onClose());
  const save = async () => {
    if (await run((a) => a.saveProfileText(profile.id, text, file.data!.crlf))) onClose();
  };
  return (
    <>
      <Dialog open onOpenChange={(o) => !o && leave()} width={820} title={`Edit ${profile.name} as text`} description="The profile file me3 reads. Bayle checks it before saving and keeps the version you had."
        footer={<><Button variant="ghost" onClick={leave}>Cancel</Button><Button variant="primary" disabled={!dirty || pending} onClick={() => void save()}>Save</Button></>}>
        {file.isError ? <p className="m-0 text-bad">{file.error.message}</p>
          : !file.data ? <p className="m-0 text-t3">Reading…</p>
          : <TextEditor value={text} onChange={setTyped} label={`${profile.name} as text`} />}
      </Dialog>
      <ConfirmDialog open={asking} onOpenChange={setAsking} title="Close without saving?" danger confirmLabel="Discard changes" description="The profile stays as it was." onConfirm={onClose} />
    </>
  );
}

/* ------------------------------------------------------------------ profile settings */

function Row({ label, help, children }: { label: string; help: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-4 border-b border-line py-3 last:border-b-0">
      <div className="min-w-0 flex-1"><div className="text-body font-medium">{label}</div><div className="mt-0.5 text-xs text-t3">{help}</div></div>
      <div className="w-[190px] shrink-0">{children}</div>
    </div>
  );
}

function TriSelect({ label, value, disabled, onChange }: { label: string; value: Tri; disabled: boolean; onChange: (v: Tri) => void }) {
  return (
    <Select aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as Tri)}>
      <option value="default">me3's default</option><option value="on">On</option><option value="off">Off</option>
    </Select>
  );
}

const SIZES = [12288, 16384, 24576];

/** me3's own options for this profile. Each change is saved as it is made. */
export function ProfileOptionsDialog({ profile, onClose }: { profile: Profile; onClose: () => void }) {
  const options = useProfileOptions(profile.id);
  const extras = useProfileExtras(profile.id).data;
  const { run, pending } = useAction();
  const [askOnline, setAskOnline] = useState(false);
  const o = options.data;
  const sizes = o?.heapMb && !SIZES.includes(o.heapMb) ? [o.heapMb, ...SIZES] : SIZES;
  const saveName = (name: string) => { if (o && name.trim() !== o.savefile) void run((a) => a.setProfileOption(profile.id, 'savefile', name.trim())); };
  return (
    <>
      <Dialog open onOpenChange={(open) => !open && onClose()} width={600} title={`${profile.name} settings`} description="How me3 starts the game with this profile. The defaults suit most setups."
        footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
        {options.isError ? <p className="m-0 text-bad">{options.error.message}</p> : !o ? <p className="m-0 text-t3">Reading…</p> : (
          <div>
            {o.heapShown && (
              <Row label="Memory for the game" help={o.heapApplies ? "Too little stops the DLC from loading. Leave it on me3's default unless a mod asks for more." : 'Not used while "Give the game more memory" is off.'}>
                <Select aria-label="Memory for the game" value={String(o.heapMb)} disabled={pending || !o.heapApplies} onChange={(e) => void run((a) => a.setProfileOption(profile.id, 'heapMb', Number(e.target.value)))}>
                  <option value="0">me3's default</option>
                  {sizes.map((mb) => <option key={mb} value={mb}>{mb % 1024 ? `${mb} MB` : `${mb / 1024} GB`}</option>)}
                </Select>
              </Row>
            )}
            <Row label="Give the game more memory" help="Large mods need it.">
              <TriSelect label="Give the game more memory" value={o.memPatch} disabled={pending} onChange={(v) => void run((a) => a.setProfileOption(profile.id, 'memPatch', v))} />
            </Row>
            <Row label="Connect to the official servers" help="A ban risk with mods. Seamless Co-op does not need it.">
              <TriSelect label="Connect to the official servers" value={o.startOnline} disabled={pending} onChange={(v) => (v === 'on' ? setAskOnline(true) : void run((a) => a.setProfileOption(profile.id, 'startOnline', v)))} />
            </Row>
            <Row label="Turn off Arxan" help="The game's own tamper protection. Some mods need it off.">
              <TriSelect label="Turn off Arxan" value={o.disableArxan} disabled={pending} onChange={(v) => void run((a) => a.setProfileOption(profile.id, 'disableArxan', v))} />
            </Row>
            <Row label="Save file name" help="Empty: the game's usual save. A new name starts with an empty save.">
              <Input key={o.savefile} aria-label="Save file name" defaultValue={o.savefile} disabled={pending} placeholder="ER0000.sl2" onBlur={(e) => saveName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
            </Row>
            {extras && (
              <Advanced label="extra me3 launch options" className="mt-3">
                <div>
                  <Input key={extras.me3Args} aria-label="Extra me3 launch options" className="font-mono" defaultValue={extras.me3Args} disabled={pending} placeholder="--diagnostics"
                    onBlur={(e) => { const text = e.target.value.trim(); if (text !== extras.me3Args) void run((a) => a.setMe3Args(profile.id, text)); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
                  <p className="mt-1.5 mb-0 text-xs text-t3">Added to every launch of this profile, and wins over the same option in Settings. A wrong one can stop the game from starting; clear this box to go back.</p>
                </div>
              </Advanced>
            )}
          </div>
        )}
      </Dialog>
      <ConfirmDialog open={askOnline} onOpenChange={setAskOnline} title="Connect to the official servers with mods?" danger confirmLabel="Turn it on"
        description="Playing on the official servers with changed game files can get your account banned." onConfirm={() => void run((a) => a.setProfileOption(profile.id, 'startOnline', 'on'))} />
    </>
  );
}
