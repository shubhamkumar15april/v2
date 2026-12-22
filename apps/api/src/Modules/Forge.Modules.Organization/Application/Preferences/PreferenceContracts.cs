namespace Forge.Modules.Organization.Application.Preferences;

/// <summary>GET/PUT /preferences: the branch's workspace preferences.</summary>
public sealed record WorkspacePreferences(string BranchId, string PreferencesJson);

/// <summary>GET/DELETE /me/preferences: the user's effective preferences and the branch default beneath them.</summary>
public sealed record MyPreferences(string BranchId, string UserId, bool HasPersonalOverride, string BranchPreferencesJson, string PreferencesJson);

/// <summary>PUT /me/preferences response.</summary>
public sealed record MyPreferencesSaved(string BranchId, string UserId, bool HasPersonalOverride, string PreferencesJson);
