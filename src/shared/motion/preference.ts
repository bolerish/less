export const MOTION_PREFERENCE_KEY = "less:motion";
// Hiding reads this module on every page, so it must not load a schema library.
export const MOTION_PREFERENCES = ["system", "full", "reduced"] as const;
export type MotionPreference = (typeof MOTION_PREFERENCES)[number];
let preference: MotionPreference = "system";
const listeners = new Set<() => void>();

export function getMotionPreference(): MotionPreference {
  return preference;
}

export function isMotionReduced(): boolean {
  return (
    preference === "reduced" ||
    (preference === "system" && matchMedia("(prefers-reduced-motion: reduce)").matches)
  );
}

export function subscribeMotionPreference(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function parseMotionPreference(value: unknown): MotionPreference {
  return MOTION_PREFERENCES.find((candidate) => candidate === value) ?? "system";
}

function updatePreference(value: unknown): void {
  const next = parseMotionPreference(value);
  if (next === preference) return;
  preference = next;
  for (const listener of listeners) listener();
}

export async function setMotionPreference(value: MotionPreference): Promise<void> {
  await browser.storage.local.set({ [MOTION_PREFERENCE_KEY]: value });
  updatePreference(value);
}

export async function initializeMotionPreference(): Promise<() => void> {
  let changed = false;
  const onChanged: Parameters<typeof browser.storage.onChanged.addListener>[0] = (
    changes,
    area,
  ) => {
    if (area !== "local" || !(MOTION_PREFERENCE_KEY in changes)) return;
    changed = true;
    updatePreference(changes[MOTION_PREFERENCE_KEY].newValue);
  };
  browser.storage.onChanged.addListener(onChanged);
  try {
    const stored = await browser.storage.local.get(MOTION_PREFERENCE_KEY);
    if (!changed) updatePreference(stored[MOTION_PREFERENCE_KEY]);
  } catch {
    // A failed read keeps the system motion preference available.
  }
  return () => browser.storage.onChanged.removeListener(onChanged);
}
