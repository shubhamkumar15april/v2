namespace Forge.Application.Abstractions;

/// <summary>Executes a trivial query (<c>SELECT 1</c>) to prove database connectivity.</summary>
public interface IDatabaseHealthProbe
{
    Task CheckAsync(CancellationToken cancellationToken);
}
