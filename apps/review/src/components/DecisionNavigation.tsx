import "./DecisionNavigation.css";

interface DecisionNavigationProps {
  position: number;
  total: number;
  hasPrevious: boolean;
  hasNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
}

export function DecisionNavigation({
 position,
 total,
 hasPrevious,
 hasNext,
 onPrevious,
 onNext,
}: DecisionNavigationProps) {
  return (
    <div className="decision-navigation">
      <button
        type="button"
        className="secondary-button"
        disabled={!hasPrevious}
        onClick={onPrevious}
      >
        ← Previous decision
      </button>

      <span className="decision-navigation-position">
        Decision {position} / {total}
      </span>

      <button
        type="button"
        className="secondary-button"
        disabled={!hasNext}
        onClick={onNext}
      >
        Next decision →
      </button>
    </div>
  );
}