import React from "react";

export type WorkshopSection = {
  label: string;
  /** Where it lives, in plain words. */
  where: string;
  /** The button's text. */
  action: string;
  go: () => void;
  disabled?: boolean;
};

/** Where each part of the work lives, for someone opening the page first. */
export const WorkshopSectionNav = ({ sections }: { sections: WorkshopSection[] }) => (
  <nav className="details__sections" aria-labelledby="workshop-sections-title">
    <h2 className="details__sections-title" id="workshop-sections-title">
      Where everything is
    </h2>
    <ul className="details__sections-list">
      {sections.map((item) => (
        <li key={item.label} className="details__sections-item">
          <strong>{item.label}</strong>
          <span className="details__sections-where">{item.where}</span>
          <button type="button" className="link" onClick={item.go} disabled={item.disabled}>
            {item.action}
          </button>
        </li>
      ))}
    </ul>
  </nav>
);
