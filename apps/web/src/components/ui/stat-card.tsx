import * as React from "react";
import { Card } from "./card";

export function StatCard({
  label,
  value,
  period,
  unit,
  source,
  limitation,
}: {
  label: string;
  value: string | number;
  period: string;
  unit: string;
  source: string;
  limitation?: string;
}) {
  return (
    <Card className="flex flex-col justify-between gap-2">
      <div>
        <p className="text-xs font-medium text-[var(--color-text-secondary)]">{label}</p>
        <p className="font-display tabular-nums mt-1.5 text-2xl font-bold tracking-tight text-[var(--color-text-primary)]">
          {value}
        </p>
      </div>
      <div className="border-t border-[var(--color-border)] pt-2 text-xs text-[var(--color-text-secondary)]">
        <p>
          <span>{period}</span> · <span>{unit}</span> · <span>Source: {source}</span>
        </p>
        {limitation ? <p className="mt-0.5 text-[var(--color-warning-text)]">{limitation}</p> : null}
      </div>
    </Card>
  );
}
