import { describe, expect, test } from "vitest";
import { planUpdate, settingsEqual, type SettingsDraft } from "../src/lib/settings-draft";

const saved: SettingsDraft = {
  officialLive: false,
  spoolmanDb: false,
  spoolmanDbUrl: "https://donkie.github.io/SpoolmanDB/filaments.json",
  schedule: "off",
  spoolmanUrl: "",
  inventoryOnly: false,
};

describe("toggle then Update without Save", () => {
  test("saves the enabled draft before an update starts", () => {
    const draft = { ...saved, spoolmanDb: true };
    expect(settingsEqual(saved, draft, "")).toBe(false);
    const plan = planUpdate(saved, draft);
    expect(plan.saveFirst).toBe(true);
    expect(plan.settings.spoolmanDb).toBe(true);
  });

  test("does not save again when the toggle is already stored", () => {
    const stored = { ...saved, spoolmanDb: true };
    expect(planUpdate(stored, stored).saveFirst).toBe(false);
  });
});
