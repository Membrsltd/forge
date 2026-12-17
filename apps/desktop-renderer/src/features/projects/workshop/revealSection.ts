/**
 * Scrolls to a section of the page, first opening any closed fold it sits
 * in: a target inside a closed fold would be scrolled to but not seen.
 */
export const revealSection = (id: string, doc: Pick<Document, "getElementById"> = document): boolean => {
  const target = doc.getElementById(id);
  if (!target) return false;
  for (let fold = target.closest("details"); fold; fold = fold.parentElement?.closest("details") ?? null) {
    fold.open = true;
  }
  target.scrollIntoView({ behavior: "smooth", block: "start" });
  return true;
};
