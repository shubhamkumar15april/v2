"use client";

import React from "react";
import * as Radix from "@radix-ui/react-dropdown-menu";
import { cn } from "../lib/utils";

/**
 * A menu of actions or choices: arrow keys, Home and End, typing a name, Esc back to its button. Only menu items go
 * inside. A form belongs in a `FormSheet` that an item opens; a list of links to read is not a menu.
 * An item that opens a page: `asChild` with a `Link` inside.
 */
export const Menu = ({
  children,
  onOpenChange,
}: {
  children: React.ReactNode;
  onOpenChange?: (open: boolean) => void;
}) => (
  <Radix.Root modal={false} onOpenChange={onOpenChange}>
    {children}
  </Radix.Root>
);
/** Wraps the button that opens the menu. */
export const MenuTrigger = ({ children }: { children: React.ReactNode }) => (
  <Radix.Trigger asChild>{children}</Radix.Trigger>
);
export const MenuGroup = Radix.Group;
export const MenuRadioGroup = Radix.RadioGroup;
export const MenuSeparator = () => <Radix.Separator className="my-2 border-t border-[var(--color-border)]" />;

export function MenuContent({ align, className, ...props }: React.ComponentProps<typeof Radix.Content>) {
  return (
    <Radix.Portal>
      <Radix.Content
        align={align ?? "start"}
        sideOffset={8}
        collisionPadding={12}
        className={cn(
          "glass-popover no-print z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto rounded-2xl border border-[var(--color-border-strong)] p-2.5 text-[var(--color-text-primary)]",
          className,
        )}
        {...props}
      />
    </Radix.Portal>
  );
}

const item =
  "flex w-full cursor-default items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-medium outline-none select-none data-[disabled]:opacity-50 data-[highlighted]:bg-[var(--color-bg-hover)] data-[highlighted]:ring-2 data-[highlighted]:ring-[var(--color-accent)]/60 data-[highlighted]:ring-inset";

export function MenuItem({
  tone = "default",
  className,
  ...props
}: React.ComponentProps<typeof Radix.Item> & { tone?: "default" | "danger" }) {
  return (
    <Radix.Item
      className={cn(
        item,
        tone === "danger" ? "text-[var(--color-danger-text)]" : "text-[var(--color-text-primary)]",
        className,
      )}
      {...props}
    />
  );
}

/** One of a few choices, inside a `MenuRadioGroup`. */
export function MenuRadioItem({ className, ...props }: React.ComponentProps<typeof Radix.RadioItem>) {
  return <Radix.RadioItem className={cn(item, className)} {...props} />;
}
