import React, { useState } from "react";
import { useDialog } from "../common/useDialog";
import { Icon } from "../common/Icon";
import { DISCLAIMER_TEXT } from "../../lib/disclaimer";

type DisclaimerDialogProps = {
  onAccept: () => Promise<void>;
  onCancel: () => void;
};

export const DisclaimerDialog = ({ onAccept, onCancel }: DisclaimerDialogProps) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useDialog<HTMLDivElement>(onCancel, !busy);

  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      await onAccept();
    } catch {
      setError("That could not be saved. Try again.");
      setBusy(false);
    }
  };

  return (
    <div className="modal" onMouseDown={(event) => event.target === event.currentTarget && !busy && onCancel()}>
      <div
        ref={ref}
        className="modal__panel"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="disclaimer-title"
        aria-describedby="disclaimer-body"
      >
        <span className="modal__icon" aria-hidden="true">
          <Icon name="shield" size={22} />
        </span>
        <h2 id="disclaimer-title">Before your first analysis</h2>
        <p id="disclaimer-body">{DISCLAIMER_TEXT}</p>
        {error && (
          <p className="notice notice--bad" role="alert">
            {error}
          </p>
        )}
        <div className="modal__actions">
          <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" data-autofocus onClick={() => void accept()} disabled={busy}>
            {busy ? "Starting…" : "I understand — start analysis"}
          </button>
        </div>
        <p className="modal__foot">You will only be asked this once on this device.</p>
      </div>
    </div>
  );
};
