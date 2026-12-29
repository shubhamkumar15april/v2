namespace Forge.Application.Abstractions;

/// <summary>Ends sign-ins, in the caller's transaction: the one way to do it, whatever the reason (services/sessions.ts).</summary>
public interface IUserSessions
{
    /// <summary>Signs somebody out everywhere: every open session ends, and so does a sign-in that still waits for its second step.</summary>
    Task EndAllAsync(string userId, string reason, CancellationToken cancellationToken);

    /// <summary>Ends one session by its id: a sign-out, a new sign-in on the same device, or too many wrong passwords.</summary>
    Task EndThisAsync(string sessionId, string reason, CancellationToken cancellationToken);

    /// <summary>
    /// Ends one session of one person. A session that had already ended keeps the time and reason it ended for. False when the
    /// person has no such session.
    /// </summary>
    Task<bool> EndAsync(string sessionId, string userId, string reason, CancellationToken cancellationToken);
}
