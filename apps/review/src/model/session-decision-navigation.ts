import type {
  SessionDecision,
} from "./session-decisions";

export function getAdjacentSessionDecision(
  decisions: SessionDecision[],
  current: SessionDecision | null,
  direction: "previous" | "next",
): SessionDecision | null {
  if (decisions.length === 0) {
    return null;
  }

  if (current === null) {
    return direction === "next"
      ? decisions[0]
      : decisions[decisions.length - 1];
  }

  const currentIndex =
    decisions.findIndex(
      ({ handId, decision }) =>
        handId === current.handId &&
        decision.actionIndex ===
        current.decision.actionIndex,
    );

  if (currentIndex === -1) {
    return direction === "next"
      ? decisions[0]
      : decisions[decisions.length - 1];
  }

  const adjacentIndex =
    direction === "next"
      ? currentIndex + 1
      : currentIndex - 1;

  return decisions[adjacentIndex] ?? null;
}