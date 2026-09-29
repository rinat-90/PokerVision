import type {
  SessionWorkspaceTab,
} from "./session-workspace-tab";

export type ReviewKeyboardAction =
  | {
  type: "select-workspace-tab";
  tab: SessionWorkspaceTab;
}
  | {
  type: "previous-decision";
}
  | {
  type: "next-decision";
}
  | {
  type: "next-unreviewed";
};

export function getReviewKeyboardAction(
  key: string,
): ReviewKeyboardAction | null {
  switch (key.toLowerCase()) {
    case "1":
      return {
        type: "select-workspace-tab",
        tab: "overview",
      };

    case "2":
      return {
        type: "select-workspace-tab",
        tab: "decisions",
      };

    case "3":
      return {
        type: "select-workspace-tab",
        tab: "results",
      };

    case "4":
      return {
        type: "select-workspace-tab",
        tab: "notes",
      };

    case "5":
      return {
        type: "select-workspace-tab",
        tab: "compare",
      };

    case "n":
      return {
        type: "next-unreviewed",
      };

    case "j":
      return {
        type: "previous-decision",
      };

    case "k":
      return {
        type: "next-decision",
      };

    default:
      return null;
  }
}

export function shouldIgnoreReviewShortcut(
  target: EventTarget | null,
): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  const tagName =
    target.tagName.toLowerCase();

  return (
    tagName === "input" ||
    tagName === "textarea" ||
    tagName === "select" ||
    target.isContentEditable
  );
}