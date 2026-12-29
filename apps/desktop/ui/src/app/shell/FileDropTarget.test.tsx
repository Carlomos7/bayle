// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiProvider } from '@/data/ApiProvider';
import { resetEngineState } from '@/data/engine';
import type { BayleApi, FileDrop, InstallPreview, OverhaulSetup } from '@/api';
import { createGateway } from '@/api/gateway/hub';
import { fakeTransport } from '@/api/gateway/fakeTransport.test-util';
import { createMockApi } from '@/api/mock/mockApi';
import { useDialogs } from '@/state/dialogs';
import { InstallDialog } from '@/features/mods/InstallDialog';
import { FileDropTarget } from './FileDropTarget';

afterEach(() => { cleanup(); resetEngineState(); useDialogs.getState().close(); });

const wrap = (api: BayleApi, ui: React.ReactNode) =>
  render(<ApiProvider runtime={{ mode: 'preview', gateway: createGateway(fakeTransport({ state: 'ready', epoch: 1 })), api }}>{ui}</ApiProvider>);

describe('dropping a mod on the window', () => {
  it('shows where it goes, then opens the install dialog with the dropped file', async () => {
    let send: (e: FileDrop) => void = () => {};
    wrap({ ...createMockApi(), onFileDrop: (l) => { send = l; return () => {}; } }, <FileDropTarget />);
    const path = 'C:\\Downloads\\Cool.zip';
    await waitFor(() => { act(() => send({ type: 'over', paths: [path] })); expect(screen.getByText('Cool.zip')).toBeTruthy(); });
    act(() => send({ type: 'leave', paths: [] }));
    expect(screen.getByText('Cool.zip').closest('[role="status"]')?.getAttribute('data-open')).toBe('false');
    act(() => send({ type: 'drop', paths: [path] }));
    expect(useDialogs.getState().open).toEqual({ id: 'install', path });
  });

  it('leaves another open dialog alone', async () => {
    let send: (e: FileDrop) => void = () => {};
    wrap({ ...createMockApi(), onFileDrop: (l) => { send = l; return () => {}; } }, <FileDropTarget />);
    await waitFor(() => { act(() => send({ type: 'over', paths: ['a.zip'] })); expect(screen.getByText('a.zip')).toBeTruthy(); });
    act(() => useDialogs.getState().show({ id: 'about' }));
    act(() => send({ type: 'drop', paths: ['a.zip'] }));
    expect(useDialogs.getState().open).toEqual({ id: 'about' });
  });
});

describe('the install dialog asks how a package goes in', () => {
  const preview = (over: Partial<InstallPreview>): InstallPreview => ({ source: 'x.zip', detectedAs: 'package', name: 'Big', setupId: 'install:i1', items: [{ path: 'chr', what: 'game files', include: true, size: '1 KB' }], warnings: [], ...over });
  const setup: OverhaulSetup = { id: 'install:i1', name: 'Big', version: '', savedOn: null, gameDir: '', languages: 0, files: [], dlls: [{ name: 'a.dll', loadEarly: false, loadAfterOthers: true, initFunction: '' }] };
  const open = async (p: InstallPreview) => {
    wrap({ ...createMockApi(), previewInstall: async () => p, getSetup: async () => setup }, <InstallDialog path="x.zip" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Advanced/ }));
    await screen.findByText('How should it go in?');
  };
  const checked = (name: string) => (screen.getByRole('radio', { name }) as HTMLInputElement).checked;

  it('starts on merging for a likely overhaul, and the player can switch', async () => {
    await open(preview({ likelyOverhaul: true }));
    expect(checked('Merge it as an overhaul')).toBe(true);
    expect(await screen.findByText('Loads 1 DLL: a.dll')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Install as a normal mod' }));
    expect(screen.getByRole('button', { name: 'Install' })).toBeTruthy();
    expect(screen.getByText('chr')).toBeTruthy();
  });

  it('starts on a normal install for anything else', async () => {
    await open(preview({}));
    expect(checked('Install as a normal mod')).toBe(true);
  });
});
