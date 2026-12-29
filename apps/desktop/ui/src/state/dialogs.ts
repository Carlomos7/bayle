import { create } from 'zustand';

/**
 * App-wide dialogs that menus, shortcuts and pages can all open.
 * Page-local dialogs stay inside their page component.
 */
export type GlobalDialog =
  | { id: 'about' }
  | { id: 'setup' }
  | { id: 'install'; path?: string }
  | { id: 'newProfile'; copyFrom?: string }
  | { id: 'renameProfile'; profileId: string }
  | { id: 'deleteProfile'; profileId: string }
  | { id: 'updates' }
  | { id: 'health' }
  | { id: 'welcome' }
  | { id: 'glossary' };

interface DialogStore {
  open: GlobalDialog | null;
  /** Counts every `show`, so showing the same dialog again (the same file dropped twice) starts it afresh. */
  seq: number;
  show: (d: GlobalDialog) => void;
  close: () => void;
}

export const useDialogs = create<DialogStore>((set) => ({
  open: null,
  seq: 0,
  show: (open) => set((s) => ({ open, seq: s.seq + 1 })),
  close: () => set({ open: null }),
}));
