export type SettingsDraft = {
  officialLive: boolean;
  spoolmanDb: boolean;
  spoolmanDbUrl: string;
  schedule: string;
  spoolmanUrl: string;
  inventoryOnly: boolean;
};

export function settingsEqual(saved: SettingsDraft, draft: SettingsDraft, keyDraft: string): boolean {
  return (
    saved.officialLive === draft.officialLive &&
    saved.spoolmanDb === draft.spoolmanDb &&
    saved.spoolmanDbUrl === draft.spoolmanDbUrl &&
    saved.schedule === draft.schedule &&
    saved.spoolmanUrl === draft.spoolmanUrl &&
    saved.inventoryOnly === draft.inventoryOnly &&
    keyDraft.trim() === ""
  );
}

/** Update now must persist a dirty toggle before the server is asked to fetch. */
export function planUpdate(saved: SettingsDraft, draft: SettingsDraft, keyDraft = ""): { saveFirst: boolean; settings: SettingsDraft } {
  return { saveFirst: !settingsEqual(saved, draft, keyDraft), settings: draft };
}
