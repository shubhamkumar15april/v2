using NodaTime;

namespace Forge.Modules.Classes.Domain;

/// <summary>Class and booking rules from classes.ts.</summary>
public static class ClassRules
{
    public static readonly IReadOnlyList<string> DeliveryModes = ["in_person", "google_meet", "zoom", "hybrid"];

    /// <summary>A booking cancelled less than two hours before the class starts is a late cancellation.</summary>
    public static readonly Duration LateCancelWindow = Duration.FromMilliseconds(7_200_000);

    /// <summary>
    /// Whether the meeting host fits the delivery mode: Google Meet needs meet.google.com, Zoom needs zoom.us or a
    /// subdomain, hybrid accepts either.
    /// </summary>
    public static bool HostFits(string mode, string hostname)
    {
        var meet = hostname == "meet.google.com";
        var zoom = hostname == "zoom.us" || hostname.EndsWith(".zoom.us", StringComparison.Ordinal);
        return mode switch
        {
            "google_meet" => meet,
            "zoom" => zoom,
            _ => meet || zoom,
        };
    }
}
