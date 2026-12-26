using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Classes.Application.Classes;

/// <summary>
/// <c>PATCH /classes/{id}</c> with <c>attendance</c> (desk, WF-35): who came to the class. Only the listed bookings change,
/// so two people can mark the same class; <c>booked</c> takes a mark back. Open once the class starts.
/// </summary>
public sealed class MarkAttendance(IClassStore store, IAuditWriter audit, IClock clock)
{
    private static readonly string[] Marks = ["attended", "no_show", "booked"];

    /// <summary>Runs inside the caller's transaction, on the row it locked.</summary>
    public async Task<ClassItem> ExecuteAsync(ClassRecord record, JsonElement attendance, string branchId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(record);
        if (attendance.ValueKind != JsonValueKind.Array || attendance.GetArrayLength() is < 1 or > 500)
        {
            throw Problem.Invalid("attendance must list 1 to 500 bookings.");
        }

        var marks = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var value in attendance.EnumerateArray())
        {
            var row = Input.RequireObject(value);
            marks[Input.RequiredString(Input.Get(row, "bookingId"), "bookingId", 64)] = Input.Choice(Input.Get(row, "status"), "status", Marks);
        }

        if (record.Status != "scheduled")
        {
            throw Problem.Conflict("Class is cancelled.");
        }

        if (record.StartsAt > clock.GetCurrentInstant())
        {
            throw Problem.Conflict("Attendance can be marked once the class has started.");
        }

        if (await store.MarkAttendanceAsync(record.Id, branchId, marks, cancellationToken).ConfigureAwait(false) != marks.Count)
        {
            throw Problem.Missing("Booking not found.");
        }

        int Count(string status) => marks.Values.Count(mark => mark == status);
        await audit.WriteAsync(
                "class.attendance_marked",
                "class",
                record.Id,
                new Dictionary<string, object?> { ["attended"] = Count("attended"), ["noShow"] = Count("no_show"), ["cleared"] = Count("booked") },
                cancellationToken: cancellationToken)
            .ConfigureAwait(false);
        return new ClassItem(
            record.Id, record.Name, record.TrainerId, JsTimestamp.Format(record.StartsAt), JsTimestamp.Format(record.EndsAt), record.Capacity, record.Status,
            record.Version, record.DeliveryMode, record.MeetingUrl, record.Location);
    }
}
