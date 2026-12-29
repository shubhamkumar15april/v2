using System.Globalization;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Leads.Domain;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.Modules.Leads.Application.Renewals;

/// <summary>
/// <c>GET /renewals</c> (desk): active or expired memberships ending within <c>window</c> days either side of today
/// (1–60, else the branch's renewal window) that have not been renewed, with any open follow-up. Signed keyset cursors by end date.
/// </summary>
public sealed class ListRenewals(ICurrentSession currentSession, IBranchDirectory branches, IKeysetCursorCodec cursors, IRenewalStore store, IClock clock)
{
    public async Task<RenewalPage> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("window", "q", "cursor", "limit");
        currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var today = GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant());
        // Without a window it is the branch's own, as on the dashboard.
        var width = JsNumber(query.Get("window"));
        var days = width is >= 1 and <= RenewalRules.MaxWindowDays && width == Math.Floor(width) ? (int?)(int)width : null;
        var pattern = cursors.IlikePattern(query.Get("q"));
        var pageSize = Input.Limit(query.Get("limit"));
        var filterKey = cursors.FilterKey("renewals", days, pattern);
        var after = cursors.Decode<RenewalCursor>(query.Get("cursor"), filterKey);

        var rows = await store.ListAsync(
                branch.Id, today, days, pattern, after, pageSize + 1, cancellationToken)
            .ConfigureAwait(false);
        var page = cursors.Finalize(rows, pageSize, filterKey, row => new RenewalCursor(row.EndDate, row.MembershipId));
        return new RenewalPage(page.Items, page.NextCursor);
    }

    /// <summary>
    /// JavaScript <c>Number(value)</c> for a query parameter: absent or blank is 0, surrounding whitespace is ignored,
    /// hex/octal/binary prefixes and exponents are understood, anything else is NaN.
    /// </summary>
    private static double JsNumber(string? value)
    {
        var text = Input.JsTrim(value ?? string.Empty);
        if (text.Length == 0)
        {
            return 0;
        }

        if (text.Length > 2 && text[0] == '0' && char.ToLowerInvariant(text[1]) is 'x' or 'o' or 'b')
        {
            var radix = char.ToLowerInvariant(text[1]) switch { 'x' => 16, 'o' => 8, _ => 2 };
            try
            {
                return Convert.ToInt64(text[2..], radix);
            }
            catch (Exception e) when (e is FormatException or OverflowException or ArgumentException)
            {
                return double.NaN;
            }
        }

        return text switch
        {
            "Infinity" or "+Infinity" => double.PositiveInfinity,
            "-Infinity" => double.NegativeInfinity,
            _ when text.All(c => char.IsAsciiDigit(c) || c is '+' or '-' or '.' or 'e' or 'E')
                && double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out var number) => number,
            _ => double.NaN,
        };
    }
}
