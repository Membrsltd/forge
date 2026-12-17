// Plain wording for the workshop's export messages; the technical names
// (BOM, RFQ) go in the message's tooltip, chosen by exportMessageTitle.

export const EXPORT_MESSAGES = {
  partsListSaved: (path: string) => `Parts list saved: ${path}`,
  partsListUnavailable: "Parts list export isn't available.",
  quotePackSaved: (path: string) => `Supplier quote pack saved: ${path}`,
  quotePackUnavailable: "Supplier quote pack export isn't available.",
  businessPackSaved: "Business pack saved (build roadmap, supplier quote pack, compliance).",
};

/** The technical names behind a message, for its tooltip; none if it has none. */
export const exportMessageTitle = (message: string): string | undefined => {
  const notes = [
    /parts list/i.test(message) ? "Parts list: bill of materials (BOM)" : null,
    /supplier quote pack/i.test(message) ? "Supplier quote pack: request for quotation (RFQ) pack" : null,
  ].filter(Boolean);
  return notes.length ? notes.join(" · ") : undefined;
};
