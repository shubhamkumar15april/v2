namespace Forge.Modules.Organization.Domain;

/// <summary>Setting keys for workspace preferences: one per branch, plus a personal override per user.</summary>
public static class WorkspacePreferenceKeys
{
    public const string Branch = "workspace_preferences";

    public static string Personal(string userId) => $"workspace_preferences_user:{userId}";
}
