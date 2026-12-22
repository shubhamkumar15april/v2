// Response shapes shared by more than one member workspace panel.
import type { Plan } from "@/modules/catalog";

/** A plan with its price versions, as the catalog API returns it. */
export type ServerPlan = Plan;

export interface MemberOpenInvoice {
  id: string;
  number: string;
  dueDate: string;
  status: string;
  totalMinor: number;
  outstandingMinor: number;
  currency: string;
}
