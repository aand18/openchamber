import type { SettingsDocument } from '../settings/settings-helpers.js';

export interface EventStreamDataSaverState {
  isEnabled: () => boolean;
  setEnabled: (enabled: boolean) => void;
}

export function createEventStreamDataSaverState(
  loadSettings: () => Promise<SettingsDocument | null | undefined>,
): EventStreamDataSaverState {
  let enabled = false;
  queueMicrotask(() => {
    void loadSettings()
      .then((settings) => { enabled = settings?.eventStreamDataSaver === true; })
      .catch(() => undefined);
  });
  return {
    isEnabled: () => enabled,
    setEnabled: (next) => { enabled = next; },
  };
}