import type { DemoInvoice, DemoState } from "./types";

/** What an invoice issued now keeps, so renaming the member or the branch later leaves it as it was. */
export function demoIssuedAs(
  branch: DemoState["branch"],
  member: { firstName: string; lastName: string } | undefined,
): DemoInvoice["issuedAs"] {
  return {
    memberName: member ? `${member.firstName} ${member.lastName}` : null,
    branchName: branch.name,
    branchAddress: branch.address ?? null,
  };
}
