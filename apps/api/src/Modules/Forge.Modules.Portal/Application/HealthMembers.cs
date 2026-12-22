using Forge.Application.Abstractions;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Portal.Application;

/// <summary>
/// portal.ts <c>healthMember()</c> and <c>ownMember()</c>: health records are visible to the member's trainer and to the
/// member themself (trainer-only for writes); anyone else gets 404 so the record's existence is not revealed.
/// </summary>
public sealed class HealthMembers(ICurrentSession currentSession, IMemberRecords members)
{
    public const string Disclaimer =
        "Workouts and body measurements are non-medical, non-nutrition fitness tracking notes and do not constitute professional medical advice.";

    public Task<MemberRecord> FindAsync(string memberId, bool trainerOnly, bool lockRow, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        if (session.Role != Roles.Trainer && (trainerOnly || session.Role != Roles.Member || session.MemberId != memberId))
        {
            throw Problem.Missing("Member not found.");
        }

        return members.FindAsync(memberId, lockRow, active: true, cancellationToken);
    }

    public Task<MemberRecord> OwnAsync(bool lockRow, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        if (session.Role != Roles.Member || string.IsNullOrEmpty(session.MemberId))
        {
            throw Problem.Forbidden("Member portal requires a linked Member account.");
        }

        return members.FindAsync(session.MemberId, lockRow, active: true, cancellationToken);
    }
}
