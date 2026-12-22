/** Record types, one per worksheet of test-data/forge-e2e-data.xlsx. Every row has a unique `key`. */

export interface UserData {
  key: string;
  role: string;
  displayName: string;
  email: string;
  password: string;
}

export interface BranchData {
  key: string;
  name: string;
}

export interface PlanData {
  key: string;
  name: string;
  description: string;
  durationDays: number;
  priceMinor: number;
}

export interface MemberData {
  key: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
}

export interface LeadData {
  key: string;
  firstName: string;
  lastName: string;
  phone: string;
  /** Members need an email, so a lead carries one to be converted without asking for it. */
  email: string;
  stage: string;
  activityNote: string;
}

export interface TrainerData {
  key: string;
  name: string;
}

export interface ExpenseData {
  key: string;
  category: string;
  amountMajor: number;
  supplier: string;
  voidReason: string;
}

export interface InventoryData {
  key: string;
  name: string;
  supplier: string;
  movementDelta: number;
  unit: string;
}

export interface AssetData {
  key: string;
  assetTag: string;
  name: string;
  maintenanceDescription: string;
  maintenanceDueOn: string;
}

export interface AnnouncementData {
  key: string;
  title: string;
  body: string;
}

export interface MemberImportData {
  key: string;
  csv: string;
  expectedValid: number;
  expectedErrors: number;
}

export interface ClassData {
  key: string;
  name: string;
  format: string;
  formatLabel: string;
  meetingLink: string;
}

export interface RouteData {
  key: string;
  group: string;
  path: string;
}

export interface ViewportData {
  key: string;
  width: number;
  height: number;
}

export interface DemoFixtureData {
  key: string;
  value: string;
}

/** Worksheet name → record type. */
export interface TestDataSheets {
  Users: UserData;
  Branches: BranchData;
  Plans: PlanData;
  Members: MemberData;
  Leads: LeadData;
  Trainers: TrainerData;
  Expenses: ExpenseData;
  Inventory: InventoryData;
  Assets: AssetData;
  Announcements: AnnouncementData;
  MemberImports: MemberImportData;
  Classes: ClassData;
  Routes: RouteData;
  Viewports: ViewportData;
  DemoFixtures: DemoFixtureData;
}

export type SheetName = keyof TestDataSheets;

type ColumnType = "text" | "number";

/** Column schema per sheet: the loader rejects a workbook with missing columns, blank cells or bad numbers. */
export const sheetSchemas: { [S in SheetName]: Record<Exclude<keyof TestDataSheets[S], never>, ColumnType> } = {
  Users: { key: "text", role: "text", displayName: "text", email: "text", password: "text" },
  Branches: { key: "text", name: "text" },
  Plans: { key: "text", name: "text", description: "text", durationDays: "number", priceMinor: "number" },
  Members: { key: "text", firstName: "text", lastName: "text", phone: "text", email: "text" },
  Leads: {
    key: "text",
    firstName: "text",
    lastName: "text",
    phone: "text",
    email: "text",
    stage: "text",
    activityNote: "text",
  },
  Trainers: { key: "text", name: "text" },
  Expenses: { key: "text", category: "text", amountMajor: "number", supplier: "text", voidReason: "text" },
  Inventory: { key: "text", name: "text", supplier: "text", movementDelta: "number", unit: "text" },
  Assets: { key: "text", assetTag: "text", name: "text", maintenanceDescription: "text", maintenanceDueOn: "text" },
  Announcements: { key: "text", title: "text", body: "text" },
  MemberImports: { key: "text", csv: "text", expectedValid: "number", expectedErrors: "number" },
  Classes: { key: "text", name: "text", format: "text", formatLabel: "text", meetingLink: "text" },
  Routes: { key: "text", group: "text", path: "text" },
  Viewports: { key: "text", width: "number", height: "number" },
  DemoFixtures: { key: "text", value: "text" },
};
