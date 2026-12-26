import type { Page } from "@playwright/test";
import { AppShell } from "@components/app-shell.component";
import { BranchesPage, MyAccountPage, NotFoundPage, ReconciliationPage, RetentionPage } from "./admin.page";
import { AnnouncementsPage } from "./announcements.page";
import { AssetsPage } from "./assets.page";
import { AttendancePage } from "./attendance.page";
import { BillingPage } from "./billing.page";
import { ClassesPage, NewClassPage } from "./classes.page";
import { EnrollPage } from "./enroll.page";
import { InactiveMembersPage } from "./inactive-members.page";
import { ExpensesPage } from "./expenses.page";
import { InsightsPage } from "./insights.page";
import { InventoryPage } from "./inventory.page";
import { LeadDetailPage, LeadsPage } from "./leads.page";
import { LoginPage } from "./login.page";
import { MemberImportPage } from "./member-import.page";
import { MemberProfilePage } from "./member-profile.page";
import { MembersPage } from "./members.page";
import { OverviewPage } from "./overview.page";
import { PlansPage } from "./plans.page";
import { ReportsPage } from "./reports.page";
import { RoutePage } from "./route.page";
import { SettingsPage } from "./settings.page";
import { SetupPage } from "./setup.page";

/**
 * Facade over every page object, exposed to tests as the `app` fixture: `app.leads.createLead(...)`.
 * Page objects are created on first use, so a test pays only for the screens it touches.
 */
export class ForgeApp {
  private readonly cache = new Map<string, unknown>();

  constructor(readonly page: Page) {}

  private lazy<T>(name: string, create: () => T): T {
    if (!this.cache.has(name)) this.cache.set(name, create());
    return this.cache.get(name) as T;
  }

  get shell() {
    return this.lazy("shell", () => new AppShell(this.page));
  }
  get setup() {
    return this.lazy("setup", () => new SetupPage(this.page));
  }
  get login() {
    return this.lazy("login", () => new LoginPage(this.page));
  }
  get overview() {
    return this.lazy("overview", () => new OverviewPage(this.page));
  }
  get members() {
    return this.lazy("members", () => new MembersPage(this.page));
  }
  get memberProfile() {
    return this.lazy("memberProfile", () => new MemberProfilePage(this.page));
  }
  get enroll() {
    return this.lazy("enroll", () => new EnrollPage(this.page));
  }
  get inactiveMembers() {
    return this.lazy("inactiveMembers", () => new InactiveMembersPage(this.page));
  }
  get attendance() {
    return this.lazy("attendance", () => new AttendancePage(this.page));
  }
  get billing() {
    return this.lazy("billing", () => new BillingPage(this.page));
  }
  get plans() {
    return this.lazy("plans", () => new PlansPage(this.page));
  }
  get classes() {
    return this.lazy("classes", () => new ClassesPage(this.page));
  }
  get newClass() {
    return this.lazy("newClass", () => new NewClassPage(this.page));
  }
  get leads() {
    return this.lazy("leads", () => new LeadsPage(this.page));
  }
  get leadDetail() {
    return this.lazy("leadDetail", () => new LeadDetailPage(this.page));
  }
  get expenses() {
    return this.lazy("expenses", () => new ExpensesPage(this.page));
  }
  get inventory() {
    return this.lazy("inventory", () => new InventoryPage(this.page));
  }
  get assets() {
    return this.lazy("assets", () => new AssetsPage(this.page));
  }
  get announcements() {
    return this.lazy("announcements", () => new AnnouncementsPage(this.page));
  }
  get insights() {
    return this.lazy("insights", () => new InsightsPage(this.page));
  }
  get reports() {
    return this.lazy("reports", () => new ReportsPage(this.page));
  }
  get memberImport() {
    return this.lazy("memberImport", () => new MemberImportPage(this.page));
  }
  get branches() {
    return this.lazy("branches", () => new BranchesPage(this.page));
  }
  get retention() {
    return this.lazy("retention", () => new RetentionPage(this.page));
  }
  get reconciliation() {
    return this.lazy("reconciliation", () => new ReconciliationPage(this.page));
  }
  get myAccount() {
    return this.lazy("myAccount", () => new MyAccountPage(this.page));
  }
  get notFound() {
    return this.lazy("notFound", () => new NotFoundPage(this.page));
  }
  get settings() {
    return this.lazy("settings", () => new SettingsPage(this.page));
  }

  /** Any route by path, for sweeps over many screens. */
  route(path: string): RoutePage {
    return new RoutePage(this.page, path);
  }
}
