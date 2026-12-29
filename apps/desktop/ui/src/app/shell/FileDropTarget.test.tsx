// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { ApiProvider } from '@/data/ApiProvider';
import { resetEngineState } from '@/data/engine';
import type { BayleApi, FileDrop } from '@/api';
import { createGateway } from '@/api/gateway/hub';
import { fakeTransport } from '@/api/gateway/fakeTransport.test-util';
import { createMockApi } from '@/api/mock/mockApi';
import { useDialogs } from '@/state/dialogs';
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
