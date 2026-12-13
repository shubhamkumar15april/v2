"use client";

import React from "react";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="mx-auto max-w-lg py-8">
      <Card>
        <CardTitle>Something went wrong</CardTitle>
        <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
          An unexpected rendering error occurred. Try reloading this view.
        </p>
        <div className="mt-4">
          <Button type="button" onClick={reset}>
            Retry
          </Button>
        </div>
      </Card>
    </div>
  );
}
