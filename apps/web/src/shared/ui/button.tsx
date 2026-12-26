"use client";

import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { cn } from "../lib/utils";
import { useOnlineStatus } from "../auth/online-context";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-text)] disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        primary: "bg-[var(--color-accent)] text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hover)]",
        secondary:
          "border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] hover:border-[var(--color-border-strong)] hover:bg-[var(--color-bg-subtle)]",
        danger: "bg-[var(--color-danger-solid)] text-[var(--color-danger-ink)] hover:opacity-90",
        // For opening a destructive step from a row or a header; the solid red one is the step's own confirm button.
        dangerOutline:
          "border border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-danger-text)] hover:border-[var(--color-danger)]/50 hover:bg-[var(--color-danger-bg)]",
        ghost:
          "text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]",
      },
      size: {
        default: "min-h-11 px-4 py-2 text-sm",
        sm: "min-h-11 sm:min-h-9 px-3 py-1.5 text-xs whitespace-nowrap",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  allowOffline?: boolean;
  loading?: boolean;
}

export function Button({
  className,
  variant,
  size,
  asChild = false,
  allowOffline = false,
  loading = false,
  disabled,
  title,
  children,
  ...props
}: ButtonProps) {
  const online = useOnlineStatus();
  const blockedOffline = !allowOffline && !online;
  const effectiveDisabled = Boolean(disabled || loading || blockedOffline);
  const resolvedTitle = title ?? (blockedOffline ? "Connection required while offline" : undefined);

  if (asChild) {
    return (
      <Slot
        className={cn(
          buttonVariants({ variant, size }),
          effectiveDisabled ? "pointer-events-none opacity-50" : undefined,
          className,
        )}
        aria-disabled={effectiveDisabled || undefined}
        aria-busy={loading || undefined}
        tabIndex={effectiveDisabled ? -1 : undefined}
        title={resolvedTitle}
        {...props}
      >
        {children}
      </Slot>
    );
  }

  return (
    <button
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={effectiveDisabled}
      aria-busy={loading || undefined}
      title={resolvedTitle}
      {...props}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}
