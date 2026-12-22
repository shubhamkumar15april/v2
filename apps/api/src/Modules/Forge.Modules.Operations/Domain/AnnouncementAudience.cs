namespace Forge.Modules.Operations.Domain;

/// <summary>Who an announcement is addressed to (<c>forge.announcements.audience</c> CHECK constraint).</summary>
public static class AnnouncementAudience
{
    public const string AllStaff = "all_staff";
    public const string Trainers = "trainers";
    public const string Members = "members";

    public static IReadOnlyList<string> All { get; } = [AllStaff, Trainers, Members];
}
