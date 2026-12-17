import React from "react";
import "./summary-card.css";

export type SummaryFact = {
  /** What the number is, in plain words: "Overall score". */
  label: string;
  /** The number itself, kept short: "61/100". */
  value: React.ReactNode;
  /** Optional context in a smaller size: "Go from 78 · Hold from 55". */
  note?: React.ReactNode;
};

type SummaryCardProps = {
  /** id for the title, so the card can be named by it. */
  titleId: string;
  /** Colours the card's edge: matches the verdict tones. */
  tone?: "go" | "hold" | "nogo" | "pending" | "neutral";
  /** A small line above the title, such as a verdict chip. */
  eyebrow?: React.ReactNode;
  /** The answer, in one line. */
  title: React.ReactNode;
  /** One sentence on why. Longer reasoning belongs in a Details below. */
  lede?: React.ReactNode;
  /** A short warning that must not be folded away, e.g. why a verdict overrides its score. */
  caveat?: React.ReactNode;
  /** Two to four key numbers. */
  facts?: SummaryFact[];
  /** The one thing to do next. */
  action?: { label: React.ReactNode; text: React.ReactNode; controls?: React.ReactNode };
  /** Anything else, typically a collapsed Details with the full reasoning. */
  children?: React.ReactNode;
};

/**
 * The answer first: what the result is, the few numbers behind it, and what
 * to do next, before any of the detail.
 *
 * The facts are a description list, so a screen reader reads each number with
 * its label rather than as a run of figures.
 */
export const SummaryCard = ({
  titleId,
  tone = "neutral",
  eyebrow,
  title,
  lede,
  caveat,
  facts = [],
  action,
  children,
}: SummaryCardProps) => (
  <section className={`summary-card summary-card--${tone}`} aria-labelledby={titleId}>
    {eyebrow && <div className="summary-card__eyebrow">{eyebrow}</div>}
    <h2 id={titleId} className="summary-card__title">
      {title}
    </h2>
    {lede && <p className="summary-card__lede">{lede}</p>}
    {caveat && <p className="summary-card__caveat">{caveat}</p>}
    {facts.length > 0 && (
      <dl className="summary-card__facts">
        {facts.map((fact) => (
          <div className="summary-card__fact" key={fact.label}>
            <dt>{fact.label}</dt>
            <dd>
              <span className="summary-card__value">{fact.value}</span>
              {fact.note && <small className="summary-card__note">{fact.note}</small>}
            </dd>
          </div>
        ))}
      </dl>
    )}
    {action && (
      <div className="summary-card__action">
        <p className="summary-card__action-label">{action.label}</p>
        <p className="summary-card__action-text">{action.text}</p>
        {action.controls && <div className="summary-card__controls">{action.controls}</div>}
      </div>
    )}
    {children}
  </section>
);
