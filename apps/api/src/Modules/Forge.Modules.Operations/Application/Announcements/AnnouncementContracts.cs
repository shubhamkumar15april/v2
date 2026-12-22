namespace Forge.Modules.Operations.Application.Announcements;

/// <summary>One row of <c>GET /announcements</c>; timestamps in JavaScript <c>toISOString()</c> form.</summary>
public sealed record AnnouncementItem(
    string Id, string Title, string Body, string Audience, string PublishAt, string? ExpiresAt, int Version);

/// <summary><c>GET /announcements</c> response. Not paginated: <see cref="NextCursor"/> is always null.</summary>
public sealed record AnnouncementPage(IReadOnlyList<AnnouncementItem> Items, string? NextCursor);

/// <summary><c>POST /announcements</c> response (201).</summary>
public sealed record AnnouncementCreated(string Id, string Title, string Audience, string PublishAt, int Version);

/// <summary><c>PATCH /announcements/{id}</c> response; the new version is also sent as the ETag.</summary>
public sealed record AnnouncementUpdated(string Id, string Title, int Version);
