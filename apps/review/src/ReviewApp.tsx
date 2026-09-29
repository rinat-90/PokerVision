import {
  useEffect,
  useState,
} from "react";

import type {
  Dispatch,
  KeyboardEvent,
  SetStateAction,
} from "react";

import type {HandReview} from "@poker-vision/hand-review";

import type {ReviewSessionSummary} from "./model/review-session-summary";

import {ActionTimeline} from "./components/ActionTimeline";

import {AnalysisPanel} from "./components/AnalysisPanel";

import {HandSwitcher} from "./components/HandSwitcher";

import {PokerTable} from "./components/PokerTable";

import {SessionSummary} from "./components/SessionSummary";

import type {ReviewSessionInsights} from "./model/review-session-insights";

import {SessionInsights} from "./components/SessionInsights";

import type {ReviewDecisionQuality} from "./model/review-decision-quality";

import {DecisionQualitySummary} from "./components/DecisionQualitySummary";

import {DecisionFilters} from "./components/DecisionFilters";

import {createDecisionFilter, filterDecisions} from "./model/decision-filter";

import {SessionDecisionBrowser} from "./components/SessionDecisionBrowser";

import type {SessionDecision} from "./model/session-decisions";

import {filterSessionDecisions} from "./model/session-decisions";

import {sortSessionDecisions} from "./model/session-decision-sort";

import type {SessionDecisionSort} from "./model/session-decision-sort";

import {
  createDecisionEvSummary,
  filterSessionDecisionsByEv,
} from "./model/session-decision-ev";

import type {DecisionEvBucket} from "./model/session-decision-ev";

import {DecisionDetailPanel} from "./components/DecisionDetailPanel";

import {
  clearDecisionComparison,
  createDecisionComparison,
  selectComparisonDecision,
} from "./model/decision-comparison";

import {DecisionComparisonPanel} from "./components/DecisionComparisonPanel";

import type {DecisionComparison} from "./model/decision-comparison";

import type {DecisionReviewStateMap} from "./model/decision-review-state";

import {
  getDecisionReviewState,
  updateDecisionNote,
  updateDecisionReviewed,
} from "./model/decision-review-state";

import {ShowdownTable} from "./components/ShowdownTable";

import {HandResultSummary} from "./components/HandResultSummary";

import {createHandResult} from "./model/hand-result";

import type {SessionHandResult} from "./model/session-results";

import {SessionResults} from "./components/SessionResults";

import {
  createSessionReviewCompletion,
  getNextUnreviewedDecision,
} from "./model/session-review-completion";

import {SessionReviewCompletion} from "./components/SessionReviewCompletion";

import type {SessionReviewFilter} from "./model/session-review-filter";

import {filterSessionDecisionsByReview} from "./model/session-review-filter";

import {createSessionReviewNotes} from "./model/session-review-notes";

import {SessionReviewNotes} from "./components/SessionReviewNotes";

import type {ReviewSession} from "./model/review-session";

import {SessionMenu} from "./components/SessionMenu";

import {
  DecisionNavigation,
} from "./components/DecisionNavigation";

import {
  createSessionReviewExport,
  serializeSessionReviewExport,
} from "./model/session-review-export";

import {
  loadSessionWorkspaceTab,
  saveSessionWorkspaceTab,
  type SessionWorkspaceTab,
} from "./model/session-workspace-tab";

import {
  getReviewKeyboardAction,
  shouldIgnoreReviewShortcut,
} from "./model/review-keyboard-shortcuts";

import {
  getAdjacentSessionDecision,
} from "./model/session-decision-navigation";

import {formatGameFormat} from "./utils/format";

interface ReviewAppProps {
  review: HandReview;
  hands: HandReview[];
  sessionSummary: ReviewSessionSummary;
  sessionInsights: ReviewSessionInsights;
  decisionQuality: ReviewDecisionQuality;
  sessionDecisions: SessionDecision[];
  sessionResults: SessionHandResult[];
  session: ReviewSession;
  decisionReviewState: DecisionReviewStateMap;
  error: string | null;
  setDecisionReviewState: Dispatch<SetStateAction<DecisionReviewStateMap>>;
  onImportSession: () => void;
  onRenameSession: (name: string,) => void;
  onOpenHand: () => void;
  onSelectHand: (handId: string,) => void;
  onPreviousHand: () => void;
  onNextHand: () => void;
  onRemoveHand: (handId: string,) => void;
  onClearSession: () => void;
}

export function ReviewApp({
  review,
  session,
  hands,
  decisionReviewState,
  error,
  setDecisionReviewState,
  sessionSummary,
  sessionInsights,
  decisionQuality,
  sessionDecisions,
  sessionResults,
  onOpenHand,
  onSelectHand,
  onPreviousHand,
  onNextHand,
  onRemoveHand,
  onClearSession,
  onImportSession,
  onRenameSession,
}: ReviewAppProps) {
  const [
    decisionFilter,
    setDecisionFilter,
  ] = useState(
    createDecisionFilter,
  );

  const [
    sessionDecisionSort,
    setSessionDecisionSort,
  ] = useState<SessionDecisionSort>(
    "session",
  );

  const [
    decisionEvBucket,
    setDecisionEvBucket,
  ] = useState<DecisionEvBucket>(
    "all",
  );

  const [
    sessionReviewFilter,
    setSessionReviewFilter,
  ] = useState<SessionReviewFilter>(
    "all",
  );

  const [
    decisionComparison,
    setDecisionComparison,
  ] = useState<DecisionComparison>(
    createDecisionComparison,
  );

  const [
    sessionName,
    setSessionName,
  ] = useState(session.name);

  const [
    sessionWorkspaceTab,
    setSessionWorkspaceTab,
  ] = useState<SessionWorkspaceTab>(
    loadSessionWorkspaceTab,
  );

  const selectSessionWorkspaceTab = (
    tab: SessionWorkspaceTab,
  ) => {
    setSessionWorkspaceTab(tab);
    saveSessionWorkspaceTab(tab);
  };

  useEffect(() => {
    setSessionName(session.name);
  }, [session.name]);

  const saveSessionName = () => {
    const normalizedName =
      sessionName.trim();

    if (normalizedName.length === 0) {
      setSessionName(session.name);
      return;
    }

    onRenameSession(
      normalizedName,
    );
  };

  const handleSessionNameKeyDown = (
    event: KeyboardEvent<HTMLInputElement>,
  ) => {
    if (event.key === "Enter") {
      event.preventDefault();
      event.currentTarget.blur();
    }

    if (event.key === "Escape") {
      event.preventDefault();
      setSessionName(session.name);
      event.currentTarget.blur();
    }
  };

  const allActions =
    review.streets.flatMap(
      (street) =>
        street.actions,
    );

  const filteredDecisions =
    filterDecisions(
      review.decisions,
      decisionFilter,
    );

  const filteredSessionDecisions =
    filterSessionDecisions(
      sessionDecisions,
      decisionFilter,
    );

  const decisionEvSummary =
    createDecisionEvSummary(
      filteredSessionDecisions,
    );

  const evFilteredSessionDecisions =
    filterSessionDecisionsByEv(
      filteredSessionDecisions,
      decisionEvBucket,
    );

  const reviewFilteredSessionDecisions =
    filterSessionDecisionsByReview(
      evFilteredSessionDecisions,
      decisionReviewState,
      sessionReviewFilter,
    );

  const sortedSessionDecisions =
    sortSessionDecisions(
      reviewFilteredSessionDecisions,
      sessionDecisionSort,
    );

  const visibleActionIndexes =
    new Set(
      filteredDecisions.map(
        (decision) =>
          decision.actionIndex,
      ),
    );

  const filteredActions =
    allActions.filter(
      (action) =>
        visibleActionIndexes.has(
          action.actionIndex,
        ),
    );

  const streets = Array.from(
    new Set(
      sessionDecisions.map(
        ({ decision }) =>
          decision.street,
      ),
    ),
  );

  const actions = Array.from(
    new Set(
      sessionDecisions.map(
        ({ decision }) =>
          decision.action,
      ),
    ),
  );

  const [
    activeActionIndex,
    setActiveActionIndex,
  ] = useState(
    allActions[0]?.actionIndex ?? 0,
  );

  const [
    showdownSelected,
    setShowdownSelected,
  ] = useState(false);

  const selectAction = (
    actionIndex: number,
  ) => {
    setShowdownSelected(false);
    setActiveActionIndex(actionIndex);
  };

  const selectShowdown = () => {
    if (review.showdown === undefined) {
      return;
    }

    setShowdownSelected(true);
  };

  const activeAction =
    allActions.find(
      (action) =>
        action.actionIndex ===
        activeActionIndex,
    );

  const activeDecision =
    review.decisions.find(
      (decision) =>
        decision.actionIndex ===
        activeActionIndex,
    );

  const activeSessionDecision =
    activeDecision !== undefined
      ? {
        handId: review.id,
        decision: activeDecision,
      }
      : undefined;

  const activeSessionDecisionIndex =
    activeSessionDecision === undefined
      ? -1
      : sessionDecisions.findIndex(
        ({ handId, decision }) =>
          handId === activeSessionDecision.handId &&
          decision.actionIndex ===
          activeSessionDecision.decision.actionIndex,
      );

  const sessionDecisionPosition =
    activeSessionDecisionIndex >= 0
      ? activeSessionDecisionIndex + 1
      : 0;

  const activeDecisionReviewState =
    activeSessionDecision !== undefined
      ? getDecisionReviewState(
        decisionReviewState,
        activeSessionDecision,
      )
      : undefined;

  const handleReviewedChange = (
    reviewed: boolean,
  ) => {
    if (
      activeSessionDecision ===
      undefined
    ) {
      return;
    }

    setDecisionReviewState(
      (current) =>
        updateDecisionReviewed(
          current,
          activeSessionDecision,
          reviewed,
        ),
    );
  };

  const handleNoteChange = (
    note: string,
  ) => {
    if (
      activeSessionDecision ===
      undefined
    ) {
      return;
    }

    setDecisionReviewState(
      (current) =>
        updateDecisionNote(
          current,
          activeSessionDecision,
          note,
        ),
    );
  };

  const hero =
    review.players.find(
      (player) =>
        player.id === review.heroPlayerId,
    );

  const handResult =
    createHandResult(review);

  const activeState =
    activeAction?.state;

  const activePlayer =
    activeAction !== undefined
      ? review.players.find(
        (player) =>
          player.id ===
          activeAction.playerId,
      )
      : undefined;

  const activeActionPosition =
    filteredActions.findIndex(
      (action) =>
        action.actionIndex ===
        activeActionIndex,
    );

  const comparisonActionIndexes =
    new Set(
      [
        decisionComparison.left,
        decisionComparison.right,
      ]
        .filter(
          (
            decision,
          ): decision is SessionDecision =>
            decision !== undefined,
        )
        .map(
          ({ handId, decision }) =>
            `${handId}-${decision.actionIndex}`,
        ),
    );

  const toggleComparisonDecision = (
    decision: SessionDecision,
  ) => {
    setDecisionComparison(
      (current) =>
        selectComparisonDecision(
          current,
          decision,
        ),
    );
  };

  const clearComparison = () => {
    setDecisionComparison(
      clearDecisionComparison(),
    );
  };

  const selectSessionDecision = (
    handId: string,
    actionIndex: number,
  ) => {
    if (handId === review.id) {
      setActiveActionIndex(
        actionIndex,
      );

      return;
    }

    onSelectHand(handId);

    sessionStorage.setItem(
      "pokervision.pending-action-index",
      String(actionIndex),
    );
  };

  const reviewCompletion =
    createSessionReviewCompletion(
      sessionDecisions,
      decisionReviewState,
    );

  const reviewNotes =
    createSessionReviewNotes(
      sessionDecisions,
      decisionReviewState,
    );

  const handleNextUnreviewed = () => {
    const nextDecision =
      getNextUnreviewedDecision(
        sessionDecisions,
        decisionReviewState,
        activeSessionDecision ?? null,
      );

    if (nextDecision === null) {
      return;
    }

    selectSessionDecision(
      nextDecision.handId,
      nextDecision.decision.actionIndex,
    );
  };

  const handlePreviousDecision = () => {
    const previousDecision =
      getAdjacentSessionDecision(
        sessionDecisions,
        activeSessionDecision ?? null,
        "previous",
      );

    if (previousDecision === null) {
      return;
    }

    selectSessionDecision(
      previousDecision.handId,
      previousDecision.decision.actionIndex,
    );
  }

  const handleNextDecision = () => {
    const nextDecision =
      getAdjacentSessionDecision(
        sessionDecisions,
        activeSessionDecision ?? null,
        "next",
      );

    if (nextDecision === null) {
      return;
    }

    selectSessionDecision(
      nextDecision.handId,
      nextDecision.decision.actionIndex,
    );
  };

  const handleKeyDown = (
    event: KeyboardEvent<HTMLDivElement>,
  ) => {
    if (event.shiftKey) {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        onPreviousHand();
      }

      if (event.key === "ArrowRight") {
        event.preventDefault();
        onNextHand();
      }

      return;
    }

    if (event.key === "ArrowLeft") {
      const previousAction =
        filteredActions[
        activeActionPosition - 1
          ];

      if (previousAction !== undefined) {
        event.preventDefault();

        setActiveActionIndex(
          previousAction.actionIndex,
        );
      }
    }

    if (event.key === "ArrowRight") {
      const nextAction =
        filteredActions[
        activeActionPosition + 1
          ];

      if (nextAction !== undefined) {
        event.preventDefault();

        setActiveActionIndex(
          nextAction.actionIndex,
        );
      }
    }
  };

  useEffect(() => {
    const pendingActionIndex =
      sessionStorage.getItem(
        "pokervision.pending-action-index",
      );

    if (pendingActionIndex !== null) {
      sessionStorage.removeItem(
        "pokervision.pending-action-index",
      );

      const actionIndex =
        Number(
          pendingActionIndex,
        );

      const exists =
        allActions.some(
          (action) =>
            action.actionIndex ===
            actionIndex,
        );

      if (exists) {
        setActiveActionIndex(
          actionIndex,
        );

        return;
      }
    }

    setActiveActionIndex(
      allActions[0]?.actionIndex ?? 0,
    );
  }, [review.id]);

  useEffect(() => {
    const activeIsVisible =
      filteredActions.some(
        (action) =>
          action.actionIndex ===
          activeActionIndex,
      );

    if (!activeIsVisible) {
      setActiveActionIndex(
        filteredActions[0]
          ?.actionIndex ?? 0,
      );
    }
  }, [
    decisionFilter,
    review.id,
  ]);

  useEffect(() => {
    const handleKeyDown = (
      event: globalThis.KeyboardEvent,
    ) => {
      if (
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        shouldIgnoreReviewShortcut(
          event.target,
        )
      ) {
        return;
      }

      const action =
        getReviewKeyboardAction(
          event.key,
        );

      if (action === null) {
        return;
      }

      event.preventDefault();

      if (
        action.type ===
        "select-workspace-tab"
      ) {
        selectSessionWorkspaceTab(
          action.tab,
        );

        return;
      }

      if (
        action.type ===
        "previous-decision"
      ) {
        handlePreviousDecision();
        return;
      }

      if (
        action.type ===
        "next-decision"
      ) {
        handleNextDecision();
        return;
      }

      handleNextUnreviewed();

      handleNextUnreviewed();
    };

    window.addEventListener(
      "keydown",
      handleKeyDown,
    );

    return () => {
      window.removeEventListener(
        "keydown",
        handleKeyDown,
      );
    };
  }, [
    handleNextUnreviewed,
    handlePreviousDecision,
    handleNextDecision,
  ]);

  const comparisonLeftReview =
    decisionComparison.left
      ? hands.find(
        (hand) =>
          hand.id ===
          decisionComparison.left?.handId,
      )
      : undefined;

  const comparisonRightReview =
    decisionComparison.right
      ? hands.find(
        (hand) =>
          hand.id ===
          decisionComparison.right?.handId,
      )
      : undefined;

  const exportSession = () => {
    const reviewExport =
      createSessionReviewExport(
        session,
        decisionReviewState,
        new Date().toISOString(),
      );

    const json =
      serializeSessionReviewExport(
        reviewExport,
      );

    const blob = new Blob(
      [json],
      {
        type: "application/json",
      },
    );

    const url =
      URL.createObjectURL(blob);

    const anchor =
      document.createElement("a");

    anchor.href = url;
    anchor.download =
      `pokervision-session-${new Date()
        .toISOString()
        .slice(0, 10)}.review.json`;

    anchor.click();

    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="app"
      tabIndex={0}
      onKeyDown={handleKeyDown}
    >
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            PV
          </div>

          <div>
            <div className="brand-name">
              PokerVision
            </div>

            <div className="brand-subtitle">
              Hand Review
            </div>
          </div>
        </div>

        <div className="session-name">
          <input
            className="session-name-input"
            type="text"
            value={sessionName}
            aria-label="Session name"
            onChange={(event) =>
              setSessionName(
                event.target.value,
              )
            }
            onBlur={saveSessionName}
            onKeyDown={
              handleSessionNameKeyDown
            }
          />
        </div>

        <HandSwitcher
          hands={hands}
          selectedHandId={review.id}
          onSelectHand={onSelectHand}
          onPreviousHand={onPreviousHand}
          onNextHand={onNextHand}
          onRemoveHand={onRemoveHand}
        />

        <div className="topbar-actions">
  <span className="status">
    {
      review.summary
        .analyzedDecisionPoints
    }{" "}
    analyzed
  </span>

          <button
            className="primary-button open-hand-button"
            type="button"
            onClick={onOpenHand}
            aria-label="Open hand"
            title="Open hand"
          >
  <span className="open-hand-button-label">
    Open hand
  </span>

            <svg
              className="open-hand-button-icon"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v8A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5v-10Z"
              />
            </svg>
          </button>

          <SessionMenu
            onImport={onImportSession}
            onExport={exportSession}
            onClear={onClearSession}
          />
        </div>
      </header>

      {error !== null ? (
        <div
          className="review-error"
          role="alert"
        >
          <strong>
            Something went wrong
          </strong>

          <span>
      {error}
    </span>
        </div>
      ) : null}

      <main className="workspace">

        <section className="review">
          <div className="review-header">
            <div>
              <div className="eyebrow">
                {review.id}
              </div>

              <h1>
                Hand Review
              </h1>

              <p>
                Review reconstructed actions
                and decision analysis.
              </p>
            </div>

            <div className="hand-summary">
              <div>
                <span>Game</span>
                <strong>
                  {formatGameFormat(
                    review.gameFormat,
                  )}
                </strong>
              </div>

              <div>
                <span>Blinds</span>
                <strong>
                  {review.blinds.smallBlind}
                  {" / "}
                  {review.blinds.bigBlind}
                </strong>
              </div>

              <div>
                <span>Hero</span>
                <strong>
                  {hero?.position ?? "—"}
                </strong>
              </div>
            </div>
          </div>

          {activeAction !== undefined ? (
            <>
              <div className="review-grid">
                {showdownSelected ? (
                  <ShowdownTable
                    review={review}
                    hero={hero}
                  />
                ) : activeState !== undefined ? (
                  <PokerTable
                    action={activeAction}
                    state={activeState}
                    players={review.players}
                    hero={hero}
                  />
                ) : null}

                {!showdownSelected ? (
                  <AnalysisPanel
                    decision={activeDecision}
                    playerName={
                      activePlayer?.name ??
                      activeAction.playerId
                    }
                    action={activeAction.type}
                    amount={activeAction.amount}
                  />
                ) : null}
              </div>

              <ActionTimeline
                review={review}
                activeActionIndex={activeActionIndex}
                showdownSelected={showdownSelected}
                visibleActionIndexes={visibleActionIndexes}
                onSelectAction={selectAction}
                onSelectShowdown={selectShowdown}
              />

              <DecisionNavigation
                position={sessionDecisionPosition}
                total={sessionDecisions.length}
                hasPrevious={
                  activeSessionDecisionIndex > 0
                }
                hasNext={
                  activeSessionDecisionIndex >= 0 &&
                  activeSessionDecisionIndex <
                  sessionDecisions.length - 1
                }
                onPrevious={handlePreviousDecision}
                onNext={handleNextDecision}
              />
            </>
          ) : (
            <section className="panel empty-state">
              No actions found.
            </section>
          )}

          {handResult !== undefined ? (
            <HandResultSummary result={handResult} />
          ) : null}
          <nav
            className="session-workspace-tabs"
            aria-label="Session workspace"
          >
            {(
              [
                ["overview", "Overview", "1"],
                ["decisions", "Decisions", "2"],
                ["results", "Results", "3"],
                ["notes", "Notes", "4"],
                ["compare", "Compare", "5"],
              ] as const
            ).map(([tab, label, shortcut]) => (
              <button
                key={tab}
                className={
                  sessionWorkspaceTab === tab
                    ? "session-workspace-tab session-workspace-tab-active"
                    : "session-workspace-tab"
                }
                type="button"
                onClick={() =>
                  selectSessionWorkspaceTab(tab)
                }
              >
                <span>{label}</span>

                <kbd className="workspace-shortcut">
                  {shortcut}
                </kbd>
              </button>
            ))}
          </nav>

          <div className="session-workspace-content">
            {sessionWorkspaceTab === "overview" ? (
              <>
                <SessionSummary
                  summary={sessionSummary}
                />

                <SessionInsights
                  insights={sessionInsights}
                />

                <DecisionQualitySummary
                  quality={decisionQuality}
                />

                <SessionReviewCompletion
                  completion={reviewCompletion}
                  onNextUnreviewed={
                    handleNextUnreviewed
                  }
                />
              </>
            ) : null}

            {sessionWorkspaceTab === "decisions" ? (
              <>
                <DecisionFilters
                  filter={decisionFilter}
                  streets={streets}
                  actions={actions}
                  onChange={setDecisionFilter}
                />

                <SessionDecisionBrowser
                  decisions={
                    sortedSessionDecisions
                  }
                  sort={sessionDecisionSort}
                  evSummary={decisionEvSummary}
                  evBucket={decisionEvBucket}
                  comparisonActionIndexes={
                    comparisonActionIndexes
                  }
                  onEvBucketChange={
                    setDecisionEvBucket
                  }
                  activeHandId={review.id}
                  activeActionIndex={
                    activeActionIndex
                  }
                  reviewFilter={
                    sessionReviewFilter
                  }
                  onReviewFilterChange={
                    setSessionReviewFilter
                  }
                  onSelectDecision={
                    selectSessionDecision
                  }
                  onToggleComparison={
                    toggleComparisonDecision
                  }
                  onSortChange={
                    setSessionDecisionSort
                  }
                  decisionReviewState={
                    decisionReviewState
                  }
                />

                <DecisionDetailPanel
                  decision={activeDecision}
                  reviewState={
                    activeDecisionReviewState
                  }
                  onReviewedChange={
                    handleReviewedChange
                  }
                  onNoteChange={
                    handleNoteChange
                  }
                />
              </>
            ) : null}

            {sessionWorkspaceTab === "results" ? (
              <SessionResults
                results={sessionResults}
                activeHandId={review.id}
                onSelectHand={onSelectHand}
              />
            ) : null}

            {sessionWorkspaceTab === "notes" ? (
              <SessionReviewNotes
                notes={reviewNotes}
                onSelectDecision={
                  selectSessionDecision
                }
              />
            ) : null}

            {sessionWorkspaceTab === "compare" ? (
              <DecisionComparisonPanel
                left={decisionComparison.left}
                right={decisionComparison.right}
                leftReview={comparisonLeftReview}
                rightReview={comparisonRightReview}
                onClear={clearComparison}
              />
            ) : null}
          </div>
        </section>
      </main>
    </div>
  );
}
