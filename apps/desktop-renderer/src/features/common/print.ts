// "Export PDF" in the browser build (UX-20, UX-21): the browser has no PDF
// engine of its own, but its print window can save any page as a PDF.

export const PRINT_LABEL = "Print / Save as PDF";

type PrintWindow = {
  print: () => void;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
};

/**
 * Opens the print window for the current page, with every closed fold opened
 * so the PDF holds the whole page, and closes those folds again afterwards.
 */
export const printPage = (root: ParentNode = document, win: PrintWindow = window): void => {
  const closed = Array.from(root.querySelectorAll("details")).filter((fold) => !fold.open);
  closed.forEach((fold) => (fold.open = true));
  const restore = () => {
    closed.forEach((fold) => (fold.open = false));
    win.removeEventListener("afterprint", restore);
  };
  win.addEventListener("afterprint", restore);
  win.print();
};
