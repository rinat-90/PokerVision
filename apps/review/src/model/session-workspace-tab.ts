export type SessionWorkspaceTab =
  | "overview"
  | "decisions"
  | "results"
  | "notes"
  | "compare";

const STORAGE_KEY =
  "pokervision.session-workspace-tab";

const SESSION_WORKSPACE_TABS =
  new Set<SessionWorkspaceTab>([
    "overview",
    "decisions",
    "results",
    "notes",
    "compare",
  ]);

export function loadSessionWorkspaceTab():
  SessionWorkspaceTab {
  const stored =
    localStorage.getItem(STORAGE_KEY);

  if (
    stored !== null &&
    SESSION_WORKSPACE_TABS.has(
      stored as SessionWorkspaceTab,
    )
  ) {
    return stored as SessionWorkspaceTab;
  }

  return "overview";
}

export function saveSessionWorkspaceTab(
  tab: SessionWorkspaceTab,
): void {
  localStorage.setItem(
    STORAGE_KEY,
    tab,
  );
}