namespace Forge.Modules.Operations.Application.Announcements;

/// <summary>One row of <c>GET /announcements</c>; timestamps in JavaScript <c>toISOString()</c> form.</summary>
public sealed record AnnouncementItem(
    string Id, string Title, string Body, string Audience, string PublishAt, string? ExpiresAt, int Version);

/// <summary><c>GET /announcements</c> response: one keyset page.</summary>
public sealed record AnnouncementPage(IReadOnlyList<AnnouncementItem> Items, string? NextCursor);

/// <summary>Keyset of the announcement list: newest publish time first, then id.</summary>
public sealed record AnnouncementCursor(string PublishAt, string Id);

/// <summary><c>POST /announcements</c> response (201).</summary>
public sealed record AnnouncementCreated(string Id, string Title, string Audience, string PublishAt, int Version);
