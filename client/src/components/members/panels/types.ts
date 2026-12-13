// Response shapes shared by more than one member workspace panel.
export interface ServerPlan {
  id: string;
  name: string;
  active: boolean;
  versions: { id: string; versionNo: number; durationDays: number; priceMinor: number; currency: string }[];
}

export interface MemberOpenInvoice {
  id: string;
  number: string;
  dueDate: string;
  status: string;
  totalMinor: number;
  outstandingMinor: number;
  currency: string;
}
