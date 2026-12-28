"use client";

import { useEffect } from "react";

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const FIELDS = "input:not([type=hidden]), select, textarea";

/** What is wrong with a field, in the desk's words; the browser's own text for limits, which it states exactly. */
export function fieldMessage(field: Field): string {
  const { validity } = field;
  if (validity.valueMissing) {
    if (field.type === "checkbox") return "Tick this box to continue.";
    if (field.type === "radio" || field instanceof HTMLSelectElement) return "Choose one.";
    if (field.type === "date" || field.type === "datetime-local") return "Choose a date.";
    if (field.type === "file") return "Choose a file.";
    return "Fill in this field.";
  }
  if (validity.typeMismatch && field.type === "email") return "Enter an email like name@example.com.";
  if (validity.typeMismatch && field.type === "url") return "Enter a full web address, starting with https://.";
  if (validity.patternMismatch && field.title) return field.title;
  return field.validationMessage || "Check this field.";
}

/** The element the message goes under: the field, or the row it shares with a button, an icon or its label. */
function anchorOf(field: Field): Element {
  let anchor: Element = field;
  for (let i = 0; i < 4; i++) {
    const parent = anchor.parentElement;
    if (!parent || parent.matches("form, fieldset, td, body")) break;
    const { display, flexDirection, gridTemplateColumns, position } = getComputedStyle(parent);
    const inRow =
      (display.includes("flex") && !flexDirection.startsWith("column")) ||
      (display.includes("grid") && gridTemplateColumns.trim().split(/\s+/).length > 1);
    const holdsIcon = position === "relative" && parent.querySelectorAll(FIELDS).length === 1;
    if (!inRow && !holdsIcon) break;
    anchor = parent;
  }
  return anchor;
}

/**
 * Marks every field a form refuses, in red with the reason under it, in place of the browser's pop-up that names one
 * at a time. It listens for the browser's own check, so each form keeps its rules; a form with `noValidate` shows its
 * own messages. A mark goes when its field is right. Mounted once, in the root layout.
 */
export function FormErrors() {
  useEffect(() => {
    const marks = new Map<Field, { message: HTMLElement; restore: () => void }>();
    let batch: Field[] = [];
    let counter = 0;

    const clear = (field: Field) => {
      const mark = marks.get(field);
      if (!mark) return;
      marks.delete(field);
      mark.message.remove();
      mark.restore();
      if (marks.size === 0) gone.disconnect();
    };
    // React removes a field without knowing about the message beside it.
    const gone = new MutationObserver(() => {
      for (const field of [...marks.keys()]) if (!field.isConnected) clear(field);
    });

    const mark = (field: Field) => {
      const existing = marks.get(field);
      if (existing) {
        existing.message.textContent = fieldMessage(field);
        return;
      }
      const message = document.createElement("p");
      message.id = `field-error-${++counter}`;
      message.className = "field-error";
      message.textContent = fieldMessage(field);
      const anchor = anchorOf(field);
      anchor.after(message);
      // Inside a label the text would become part of the field's name; as a description it is still read out.
      if (message.closest("label")) message.setAttribute("aria-hidden", "true");
      const before = { invalid: field.getAttribute("aria-invalid"), described: field.getAttribute("aria-describedby") };
      field.setAttribute("aria-invalid", "true");
      field.setAttribute("aria-describedby", [before.described, message.id].filter(Boolean).join(" "));
      const put = (name: string, value: string | null) =>
        value === null ? field.removeAttribute(name) : field.setAttribute(name, value);
      marks.set(field, {
        message,
        restore: () => {
          put("aria-invalid", before.invalid);
          put("aria-describedby", before.described);
        },
      });
      if (marks.size === 1) gone.observe(document.body, { childList: true, subtree: true });
    };

    const show = () => {
      const fields = batch;
      batch = [];
      const groups = new Set<string>();
      let first: Field | null = null;
      for (const field of fields) {
        if (!field.isConnected || field.validity.valid) continue;
        if (field.type === "radio" && field.name) {
          if (groups.has(field.name)) continue;
          groups.add(field.name);
        }
        mark(field);
        first ??= field;
      }
      first?.focus({ preventScroll: true });
      first?.scrollIntoView?.({ block: "center" });
    };

    const onInvalid = (event: Event) => {
      event.preventDefault();
      batch.push(event.target as Field);
      if (batch.length === 1) setTimeout(show);
    };
    const onChange = (event: Event) => {
      if (marks.size === 0) return;
      const changed = event.target as Field;
      for (const field of [...marks.keys()]) {
        if (field.form !== changed.form) continue;
        // Another field may have settled this one (a radio group, an end date after its start).
        if (field.validity.valid) clear(field);
        else if (field === changed) mark(field);
      }
    };
    const onReset = (event: Event) => {
      for (const field of [...marks.keys()]) if (field.form === event.target) clear(field);
    };

    document.addEventListener("invalid", onInvalid, true);
    document.addEventListener("input", onChange);
    document.addEventListener("change", onChange);
    document.addEventListener("reset", onReset);
    return () => {
      document.removeEventListener("invalid", onInvalid, true);
      document.removeEventListener("input", onChange);
      document.removeEventListener("change", onChange);
      document.removeEventListener("reset", onReset);
      for (const field of [...marks.keys()]) clear(field);
    };
  }, []);
  return null;
}
