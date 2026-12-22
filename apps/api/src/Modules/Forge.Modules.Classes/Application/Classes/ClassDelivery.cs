using System.Text.Json;
using Forge.Application.Common;
using Forge.Modules.Classes.Domain;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Classes.Application.Classes;

/// <summary>
/// <c>delivery()</c> in classes.ts: the delivery mode, then the location, then (for online modes) an HTTPS meeting URL
/// on the provider's host, returned in its normalized <c>href</c> form.
/// </summary>
public static class ClassDelivery
{
    public const string UrlRequired = "A valid HTTPS meeting URL is required.";
    public const string UrlProvider = "Enter an HTTPS meeting URL for the selected provider.";

    public sealed record Options(string DeliveryMode, string? MeetingUrl, string? Location);

    public static Options Read(JsonElement? mode, JsonElement? url, JsonElement? location)
    {
        var deliveryMode = Input.Choice(mode, "deliveryMode", ClassRules.DeliveryModes);
        var place = Input.Optional(location, "location");
        if (deliveryMode == "in_person")
        {
            return new Options(deliveryMode, null, place);
        }

        MeetingUrl.Parsed? parsed;
        try
        {
            parsed = MeetingUrl.Parse(Input.RequiredString(url, "meetingUrl", 500));
        }
        catch (ForgeProblemException)
        {
            parsed = null;
        }

        if (parsed is null)
        {
            throw Problem.Invalid(UrlRequired);
        }

        if (parsed.Protocol != "https:" || parsed.HasCredentials || !ClassRules.HostFits(deliveryMode, parsed.Hostname))
        {
            throw Problem.Invalid(UrlProvider);
        }

        return new Options(deliveryMode, parsed.Href, place);
    }
}
