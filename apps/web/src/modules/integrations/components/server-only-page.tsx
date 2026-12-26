import React from "react";
import { PageHeader } from "@/shared/layout/page-header";
import { Card } from "@/shared/ui/card";

/** Demo mode never pretends that an outside service is connected (spec A2). */
export function ServerOnlyPage(props: { title: string; subtitle: string; backHref?: string; text: string }) {
  return (
    <div className="space-y-6">
      <PageHeader title={props.title} subtitle={props.subtitle} backHref={props.backHref} />
      <Card>
        <p className="text-sm text-[var(--color-text-secondary)]">{props.text}</p>
      </Card>
    </div>
  );
}
