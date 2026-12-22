namespace Forge.Modules.Integrations.Domain;

/// <summary><c>computeRetryBackoffSeconds()</c>: 60 s, 240 s, 960 s, then 3600 s.</summary>
public static class RetryBackoff
{
    public static int Seconds(int attemptCount)
    {
        var step = Math.Max(1, attemptCount);
        return (int)Math.Min(3600, 60 * Math.Pow(4, step - 1));
    }
}
