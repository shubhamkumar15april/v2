using System.Text.Json;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Memberships.Application.Writes;

/// <summary>
/// <c>PATCH /memberships/{id}</c> (desk): one change per request. <c>autoRenew</c> sets the flag; <c>freeze</c> with dates and
/// a reason freezes the membership; <c>freeze: null</c> ends the current freeze today, or calls off one planned for later.
/// </summary>
public sealed class PatchMembership(MembershipWrites memberships, AutoRenewals autoRenewals)
{
    public Task<MembershipChanged> ExecuteAsync(string membershipId, JsonElement input, CancellationToken cancellationToken)
    {
        Input.RequireObject(input);
        return (Input.Get(input, "freeze"), Input.Get(input, "autoRenew")) switch
        {
            (null, not null) => autoRenewals.SetAsync(membershipId, input, cancellationToken),
            ({ ValueKind: JsonValueKind.Null }, null) => memberships.ResumeAsync(membershipId, cancellationToken),
            ({ } freeze, null) => memberships.FreezeAsync(membershipId, freeze, cancellationToken),
            _ => throw Problem.Invalid("Send either freeze or autoRenew."),
        };
    }
}
