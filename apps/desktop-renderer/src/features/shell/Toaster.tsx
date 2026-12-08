import React, { useEffect, useState } from "react";
import { Icon } from "../common/Icon";
import { Toast, dismissToast, subscribeToasts } from "../../lib/toast";

export const Toaster = () => {
  const [toasts, setToasts] = useState<Toast[]>([]);
  useEffect(() => subscribeToasts(setToasts), []);

  return (
    <div className="toaster" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast toast--${toast.tone}`} role={toast.tone === "bad" ? "alert" : "status"}>
          <Icon name={toast.tone === "bad" ? "alert" : toast.tone === "good" ? "circleCheck" : "info"} size={18} />
          <p>{toast.message}</p>
          <button type="button" className="icon-button" onClick={() => dismissToast(toast.id)} aria-label="Dismiss message">
            <Icon name="x" size={16} />
          </button>
        </div>
      ))}
    </div>
  );
};
