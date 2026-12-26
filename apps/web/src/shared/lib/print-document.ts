/**
 * Opens the browser's print dialog, where "Save as PDF" is one of the printers. Browsers offer the page title as the
 * PDF's file name, so the title names the document while the dialog is open.
 */
export function printDocument(name: string): void {
  const title = document.title;
  const restore = () => {
    document.title = title;
    window.removeEventListener("afterprint", restore);
  };
  window.addEventListener("afterprint", restore);
  document.title = name.replace(/[\\/:*?"<>|]+/g, "-");
  window.print();
}
