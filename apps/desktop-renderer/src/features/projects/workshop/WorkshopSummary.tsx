import React from "react";
import { SummaryCard } from "../../common/SummaryCard";
import type { Verdict } from "../../../lib/verdict";

export type WorkshopFact = { label: string; value: string; note?: string };
export type WorkshopAction = { label: string; text: string; controls?: React.ReactNode };

type WorkshopSummaryProps = {
  projectName: string;
  /** The shared verdict (Go from 78, Hold from 55). */
  verdict: Verdict;
  /** The workshop's own tone class: yes, maybe, no or pending. */
  verdictTone: string;
  hasReport: boolean;
  ideaLine: string;
  facts: WorkshopFact[];
  action: WorkshopAction;
};

/** The answer first: the idea, its verdict, the numbers and one next step. */
export const WorkshopSummary = ({ projectName, verdict, verdictTone, hasReport, ideaLine, facts, action }: WorkshopSummaryProps) => (
  <SummaryCard
    titleId="workshop-summary-title"
    tone={hasReport ? verdict.tone : "pending"}
    eyebrow={
      <>
        <span className={`details__verdict-chip details__verdict-chip--${verdictTone}`}>{verdict.label}</span>{" "}
        <span className="details__verdict-meaning">{verdict.meaning}</span>
      </>
    }
    title={projectName}
    lede={ideaLine}
    facts={facts}
    action={action}
  />
);
