import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  loadSessionWorkspaceTab,
  saveSessionWorkspaceTab,
} from "./session-workspace-tab";

describe("session workspace tab persistence", () => {
  const storage = new Map<string, string>();

  beforeEach(() => {
    storage.clear();

    vi.stubGlobal("localStorage", {
      getItem: (key: string) =>
        storage.get(key) ?? null,

      setItem: (
        key: string,
        value: string,
      ) => {
        storage.set(key, value);
      },
    });
  });

  it("defaults to overview", () => {
    expect(
      loadSessionWorkspaceTab(),
    ).toBe("overview");
  });

  it("restores a saved tab", () => {
    saveSessionWorkspaceTab(
      "decisions",
    );

    expect(
      loadSessionWorkspaceTab(),
    ).toBe("decisions");
  });

  it("persists all supported tabs", () => {
    const tabs = [
      "overview",
      "decisions",
      "results",
      "notes",
      "compare",
    ] as const;

    for (const tab of tabs) {
      saveSessionWorkspaceTab(tab);

      expect(
        loadSessionWorkspaceTab(),
      ).toBe(tab);
    }
  });

  it("falls back to overview for invalid data", () => {
    localStorage.setItem(
      "pokervision.session-workspace-tab",
      "invalid",
    );

    expect(
      loadSessionWorkspaceTab(),
    ).toBe("overview");
  });
});