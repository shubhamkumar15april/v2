namespace Forge.Modules.Organization.Application.Preferences;

/// <summary>GET/PUT /me/preferences: the user's effective preferences and the branch default beneath them.</summary>
public sealed record MyPreferences(string BranchId, string UserId, bool HasPersonalOverride, string BranchPreferencesJson, string PreferencesJson);
