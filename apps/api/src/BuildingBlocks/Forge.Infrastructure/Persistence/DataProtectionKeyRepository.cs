using System.Xml.Linq;
using Microsoft.AspNetCore.DataProtection.Repositories;
using Npgsql;

namespace Forge.Infrastructure.Persistence;

/// <summary>
/// ASP.NET Core Data Protection key ring in <c>forge.data_protection_keys</c>, shared by every api and worker instance.
/// The framework's interface is synchronous; it reads the ring once at start and then about once a day.
/// </summary>
internal sealed class DataProtectionKeyRepository(ForgeDataSources dataSources) : IXmlRepository
{
    public IReadOnlyCollection<XElement> GetAllElements()
    {
        using var command = dataSources.Runtime.CreateCommand("SELECT xml FROM forge.data_protection_keys WHERE xml IS NOT NULL ORDER BY id");
        using var reader = command.ExecuteReader();
        var keys = new List<XElement>();
        while (reader.Read())
        {
            keys.Add(XElement.Parse(reader.GetString(0)));
        }

        return keys;
    }

    public void StoreElement(XElement element, string friendlyName)
    {
        ArgumentNullException.ThrowIfNull(element);
        using var command = dataSources.Runtime.CreateCommand("INSERT INTO forge.data_protection_keys (friendly_name,xml) VALUES ($1,$2)");
        command.Parameters.Add(new NpgsqlParameter { Value = friendlyName });
        command.Parameters.Add(new NpgsqlParameter { Value = element.ToString(SaveOptions.DisableFormatting) });
        command.ExecuteNonQuery();
    }
}
