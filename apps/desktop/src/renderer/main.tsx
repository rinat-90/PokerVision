import { StrictMode, useEffect, useState } from "react";
import type { InitialReview } from "../shared/review-contract";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Review } from "./Review";
import "./styles.css";

function Root() {
  const [tab, setTab] = useState<"capture" | "review">("capture");
  const [reviewPath, setReviewPath] = useState<string | null>(null);
  const [initial, setInitial] = useState<InitialReview | null>(null);
  useEffect(() => {
    void window.pokerVision.review.initialReview().then((r) => {
      if (!r) return;
      setInitial(r);
      setTab("review");
    });
  }, []);
  return (
    <>
      <nav className="tabs app-tabs">
        <button type="button" className={tab === "capture" ? "active" : ""} onClick={() => setTab("capture")}>
          Capture
        </button>
        <button type="button" className={tab === "review" ? "active" : ""} onClick={() => setTab("review")}>
          Review recordings
        </button>
      </nav>
      {/* Capture stays mounted so a running capture keeps its state while reviewing. */}
      <div hidden={tab !== "capture"}>
        <App
          onReview={(path) => {
            setReviewPath(path);
            setTab("review");
          }}
        />
      </div>
      {tab === "review" && (
        <div className="app">
          <Review initialPath={reviewPath} initial={initial} />
        </div>
      )}
    </>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root");
createRoot(root).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
