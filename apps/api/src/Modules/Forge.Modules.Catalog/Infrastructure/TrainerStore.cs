using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Catalog.Application.Trainers;
using NodaTime;

namespace Forge.Modules.Catalog.Infrastructure;

/// <summary>SQL from catalog.ts (trainers and availability).</summary>
internal sealed class TrainerStore(ISqlExecutor sql) : ITrainerStore
{
    private const string TrainerFields = "id,name,specialty,phone,email,status,version";

    private const string InsertSql = """
        INSERT INTO forge.trainers (id,name,specialty,phone,email,status,version,branch_id,created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        """;

    private const string UpdateSql = """
        UPDATE forge.trainers SET name=$3,specialty=$4,phone=$5,email=$6,status=$7,version=$8 WHERE id=$1 AND branch_id=$2
        """;

    private const string AvailabilitySql = """
        SELECT id,starts_at AS "startsAt",ends_at AS "endsAt" FROM forge.trainer_availability
        WHERE trainer_id=$1 AND branch_id=$2 ORDER BY starts_at,id
        """;

    private const string InsertAvailabilitySql = """
        INSERT INTO forge.trainer_availability (id,branch_id,trainer_id,starts_at,ends_at,created_at) VALUES ($1,$2,$3,$4,$5,$6)
        """;

    public Task<IReadOnlyList<TrainerRecord>> ListAsync(string branchId, int limit, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            $"SELECT {TrainerFields} FROM forge.trainers WHERE branch_id=$1 ORDER BY name,id LIMIT $2",
            [branchId, limit],
            MapTrainer,
            cancellationToken);

    public Task<TrainerRecord?> GetAsync(string id, string branchId, bool forUpdate, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            $"SELECT {TrainerFields} FROM forge.trainers WHERE id=$1 AND branch_id=$2{(forUpdate ? " FOR UPDATE" : string.Empty)}",
            [id, branchId],
            MapTrainer,
            cancellationToken);

    public Task InsertAsync(TrainerRecord trainer, string branchId, Instant createdAt, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(trainer);
        return sql.ExecuteAsync(
            InsertSql,
            [trainer.Id, trainer.Name, trainer.Specialty, trainer.Phone, trainer.Email, trainer.Status, trainer.Version, branchId, createdAt],
            cancellationToken);
    }

    public Task UpdateAsync(TrainerRecord trainer, string branchId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(trainer);
        return sql.ExecuteAsync(
            UpdateSql,
            [trainer.Id, branchId, trainer.Name, trainer.Specialty, trainer.Phone, trainer.Email, trainer.Status, trainer.Version],
            cancellationToken);
    }

    public Task<IReadOnlyList<AvailabilityWindow>> ListAvailabilityAsync(string trainerId, string branchId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            AvailabilitySql,
            [trainerId, branchId],
            row => new AvailabilityWindow(
                row.GetString(0), JsTimestamp.Format(row.GetFieldValue<Instant>(1)), JsTimestamp.Format(row.GetFieldValue<Instant>(2))),
            cancellationToken);

    public Task InsertAvailabilityAsync(
        string id, string branchId, string trainerId, Instant startsAt, Instant endsAt, Instant createdAt, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(InsertAvailabilitySql, [id, branchId, trainerId, startsAt, endsAt, createdAt], cancellationToken);

    public async Task<bool> DeleteAvailabilityAsync(string id, string trainerId, string branchId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
                "DELETE FROM forge.trainer_availability WHERE id=$1 AND trainer_id=$2 AND branch_id=$3 RETURNING id",
                [id, trainerId, branchId],
                row => row.GetString(0),
                cancellationToken)
            .ConfigureAwait(false) is not null;

    private static TrainerRecord MapTrainer(DbDataReader row) =>
        new(
            row.GetString(0),
            row.GetString(1),
            row.GetString(2),
            row.IsDBNull(3) ? null : row.GetString(3),
            row.IsDBNull(4) ? null : row.GetString(4),
            row.GetString(5),
            row.GetInt32(6));
}
