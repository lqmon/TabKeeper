import type { RecoveryView } from "../../backend";
import { recoveryMessage } from "./message";

export function RecoveryBanner({ view, onReview, onReopen }: { view: RecoveryView; onReview(): void; onReopen(): void }) {
  return (
    <div className="banner" role="alert">
      <span>
        {recoveryMessage(view.recovery.browser, view.baseline.tabCount, view.current.tabCount, view.missing.length, view.suspect.length)}
      </span>
      <button onClick={onReview}>Review</button>
      {view.missing.length > 0 && <button className="primary" onClick={onReopen}>Reopen missing</button>}
    </div>
  );
}
