using System.Globalization;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.Modules.Members.Application.Members;

public sealed record InactiveMemberItem(
    string MemberId, string MemberCode, string MemberName, string? Phone, string MembershipEndDate, string? LastCheckInAt);

/// <summary><c>GET /members/inactive</c>.</summary>
public sealed record InactiveMemberList(string GymDay, int Days, IReadOnlyList<InactiveMemberItem> Items, string? NextCursor);

/// <summary>
/// <c>GET /members/inactive?days=</c> (desk, WF-47): members with a current membership and no check-in for
/// <c>days</c> days (default 14).
/// </summary>
public sealed class ListInactiveMembers(IBranchDirectory branches, IKeysetCursorCodec cursors, IMembersStore store, IClock clock)
{
    private const int DefaultDays = 14;

    public async Task<InactiveMemberList> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("days", "cursor", "limit");
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var today = GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant());
        var days = Days(query.Get("days"));
        var pageSize = Input.Limit(query.Get("limit"), 100, 200);
        var filterKey = cursors.FilterKey("inactive-members", days);
        var after = cursors.Decode<InactiveMemberCursor>(query.Get("cursor"), filterKey);
        var rows = await store.InactiveAsync(branch.Id, GymCalendar.ParseDate(today), days, branch.TimeZone, after, pageSize + 1, cancellationToken)
            .ConfigureAwait(false);
        var page = cursors.Finalize(rows.ToList(), pageSize, filterKey, row => new InactiveMemberCursor(JsTimestamp.Format(row.LastCheckInAt), row.MemberId));
        return new InactiveMemberList(
            today,
            days,
            page.Items.Select(r => new InactiveMemberItem(r.MemberId, r.MemberCode, r.MemberName, r.Phone, r.MembershipEndDate, JsTimestamp.Format(r.LastCheckInAt))).ToList(),
            page.NextCursor);
    }

    /// <summary><c>integer(Number(raw), "days", 1, 365)</c>: text that is no number fails the range check like 0 does.</summary>
    private static int Days(string? raw)
    {
        if (raw is null)
        {
            return DefaultDays;
        }

        const NumberStyles style = NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint | NumberStyles.AllowExponent;
        var number = double.TryParse(Input.JsTrim(raw), style, CultureInfo.InvariantCulture, out var parsed) && double.IsFinite(parsed) ? parsed : 0;
        return (int)Input.WholeNumber(JsonSerializer.SerializeToElement(number), "days", 1, 365);
    }
}
