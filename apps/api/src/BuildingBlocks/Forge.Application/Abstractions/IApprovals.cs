using System.Text.Json;
using System.Text.Json.Serialization;

namespace Forge.Application.Abstractions;

/// <summary>What can need a second person. The Organization Head sets a limit for the first four.</summary>
public static class ApprovalKinds
{
    public const string Refund = "refund";
    public const string Discount = "discount";
    public const string Void = "void";
    public const string Expense = "expense";
    public const string Owner = "owner";

    public static readonly IReadOnlyList<string> Limited = [Refund, Discount, Void, Expense];

    public static readonly IReadOnlyList<string> All = [.. Limited, Owner];
}

/// <summary>
/// Something that waits for a second person, or did. <paramref name="PersonName"/> is the member or person it concerns;
/// <paramref name="BranchName"/> is null when it concerns the whole organization.
/// </summary>
public sealed record Approval(
    string Id, string Kind, string Status, string About, string? PersonName, string? Reason, long? AmountMinor, string? Currency, string? BranchName,
    string? MemberId, string? InvoiceId, string? PaymentId, string CreatedAt, string? RequestedByName, bool RequestedByMe, string? DecidedAt,
    string? DecidedByName, bool CanApprove);

/// <summary>The member of an enrollment.</summary>
public sealed record EnrolledMember(string Id, string MemberCode);

/// <summary>A 202: nothing is done yet. An enrollment's new member is saved all the same.</summary>
public sealed record ApprovalRequested(
    Approval Approval, [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] EnrolledMember? Member = null);

/// <summary>
/// What is asked for. <paramref name="BranchId"/> null: it concerns the whole organization. <paramref name="Payload"/> is
/// what to do once approved; both backends read it, so its JSON names stay the same.
/// </summary>
public sealed record NewApproval(
    string Kind, string? BranchId, string About, object Payload, string? SubjectId = null, string? Reason = null, long? AmountMinor = null, string? Currency = null);

/// <summary>What a waiting request would do, and for whom.</summary>
public sealed record AskedFor(JsonElement Payload, string RequestedBy);

/// <summary>A place in the list of approvals.</summary>
public sealed record ApprovalCursor(string CreatedAt, string Id);

/// <summary>
/// What one person may do alone, and the requests that wait for a second one (services/approvals.ts). Off until roles
/// decide about accounts and a limit is set.
/// </summary>
public interface IApprovals
{
    Task<bool> ReadyAsync(CancellationToken cancellationToken);

    /// <summary>The kinds the signed-in person may approve: whoever may do it may approve it.</summary>
    IReadOnlyList<string> KindsToApprove();

    /// <summary>
    /// Whether this needs a second person: its own amount passes the limit, or passes it together with what the same person
    /// did alone in the last 24 hours in any branch. When it does not, it is counted. Call it inside the transaction that
    /// does the work: it locks that person's count until the end.
    /// </summary>
    Task<bool> OverLimitAsync(string kind, long amountMinor, string currency, CancellationToken cancellationToken);

    /// <summary>Whether the organization wants a second person for this role.</summary>
    Task<bool> OwnerNeedsApprovalAsync(string role, CancellationToken cancellationToken);

    /// <summary>Stores what is asked for, inside the caller's transaction. The answer is a 202 with it.</summary>
    Task<Approval> AskAsync(NewApproval asked, CancellationToken cancellationToken);

    /// <summary>A request the signed-in person may decide about or asked for.</summary>
    Task<Approval?> ReadAsync(string id, CancellationToken cancellationToken);

    /// <summary>Locks a request that still waits, inside the decision's transaction. Null: it has been decided.</summary>
    Task<AskedFor?> TakeAsync(string id, CancellationToken cancellationToken);

    /// <summary>Saves the signed-in person's decision and forgets what the request would have done.</summary>
    Task CloseAsync(string id, bool approved, CancellationToken cancellationToken);

    /// <summary>Newest first.</summary>
    Task<IReadOnlyList<Approval>> ListAsync(bool waiting, ApprovalCursor? after, int take, CancellationToken cancellationToken);
}

/// <summary>Does what was asked for once a second person agreed. One for each kind but refunds.</summary>
public interface IApprovedAction
{
    string Kind { get; }

    /// <summary>
    /// Runs inside the decision's transaction, and checks everything again. What it returns runs once that is saved
    /// (emails, doors and payment links); its result, if any, goes into the answer.
    /// </summary>
    Task<Func<CancellationToken, Task<object?>>?> CarryOutAsync(JsonElement payload, string askedBy, CancellationToken cancellationToken);
}
