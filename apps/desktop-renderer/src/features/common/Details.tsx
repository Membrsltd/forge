import React from "react";
import "./details.css";

type DetailsProps = {
  /** What the section is, e.g. "How this was calculated". */
  label: React.ReactNode;
  /** A few words on what is inside, shown next to the label while collapsed,
   *  e.g. "5 scores, 20,000 trials". */
  hint: React.ReactNode;
  children: React.ReactNode;
  /** Start expanded. Collapsed unless this is set. */
  defaultOpen?: boolean;
  className?: string;
  onToggle?: (open: boolean) => void;
};

/**
 * A collapsed-by-default section for detail that most people can skip.
 *
 * Built on the native <details>/<summary> pair, so the browser provides the
 * keyboard behaviour (Tab to the summary, Enter or Space to toggle) and
 * announces the expanded state to screen readers; nothing here re-implements
 * that.
 */
export const Details = ({
  label,
  hint,
  children,
  defaultOpen = false,
  className,
  onToggle,
}: DetailsProps) => (
  <details
    className={className ? `disclosure ${className}` : "disclosure"}
    // Only the initial state: the element owns it afterwards.
    open={defaultOpen || undefined}
    onToggle={onToggle ? (event) => onToggle(event.currentTarget.open) : undefined}
  >
    <summary className="disclosure__summary">
      <span className="disclosure__chevron" aria-hidden="true" />
      <span className="disclosure__text">
        <span className="disclosure__label">{label}</span>
        <span className="disclosure__hint">{hint}</span>
      </span>
    </summary>
    <div className="disclosure__body">{children}</div>
  </details>
);
