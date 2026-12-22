using Forge.Application.Jobs;
using Forge.Modules.Billing.Application.Reconciliation;
using Forge.Modules.CsvImport.Application.Previews;
using Forge.Modules.CsvImport.Domain;
using Forge.Modules.Memberships.Application.Access;
using Forge.Modules.Memberships.Application.Lifecycle;
using Forge.Modules.Privacy.Application.Retention;
using Forge.SharedKernel.Common;

namespace Forge.IntegrationTests.Plpgsql;

/// <summary>A database with <c>infra/supabase/pending/drop_plpgsql_functions.sql</c> applied.</summary>
public sealed class DroppedFunctionsDatabase : ForgeTestDatabase, IAsyncLifetime
{
    public new async ValueTask InitializeAsync()
    {
        await base.InitializeAsync();
        var script = await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, "Plpgsql", "drop_plpgsql_functions.sql"));
        await ExecuteAsync(script);
    }
}

[CollectionDefinition(Name)]
public sealed class DroppedFunctionsCollection : ICollectionFixture<DroppedFunctionsDatabase>
{
    public const string Name = "plpgsql-dropped";
}

/// <summary>The end state of ADR 0004: no function left in schema forge, and the C# replacements still work.</summary>
[Collection(DroppedFunctionsCollection.Name)]
public sealed class DroppedFunctionsTests(DroppedFunctionsDatabase database) : ParityHarness(database)
{
    [Fact]
    public async Task Schema_forge_has_no_functions_left()
    {
        (await Database.ScalarAsync<long>("SELECT count(*) FROM pg_proc WHERE pronamespace = 'forge'::regnamespace")).Should().Be(0);
        (await Database.ScalarAsync<long>("SELECT count(*) FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang WHERE p.pronamespace = 'forge'::regnamespace AND l.lanname = 'plpgsql'"))
            .Should().Be(0);
    }

    [Fact]
    public async Task Csharp_replacements_run_without_the_functions()
    {
        var owner = await Database.SeedSessionAsync();
        var version = await SeedPlanVersionAsync(owner.BranchId);
        var expiring = await SeedMemberAsync(owner.BranchId);
        await SeedMembershipAsync(owner, version, expiring, -40, -5, "active");
        var cancelling = await SeedMemberAsync(owner.BranchId);
        var cancelled = await SeedMembershipAsync(owner, version, cancelling, -10, 30, "active");

        await AllAsync<IMaintenanceTask>(async tasks =>
        {
            foreach (var task in tasks.OrderBy(t => t.Order))
            {
                await task.RunAsync(CancellationToken.None);
            }
        });
        (await Database.ScalarAsync<string>("SELECT status FROM forge.memberships WHERE member_id=@m", null, ("m", expiring))).Should().Be("expired");
        (await Database.ScalarAsync<string>("SELECT status FROM forge.job_runs WHERE branch_id=@b AND job_type='membership_lifecycle'", null, ("b", owner.BranchId)))
            .Should().Be("completed");
        (await Database.ScalarAsync<long>("SELECT count(*) FROM forge.job_checkpoints WHERE branch_id=@b AND job_type='ledger_reconciliation'", null, ("b", owner.BranchId)))
            .Should().Be(1);

        var today = GymCalendar.ParseDate(Today);
        var end = await RunCSharpAsync<CancelMembership, NodaTime.LocalDate?>(
            c => c.ExecuteAsync(owner.BranchId, cancelled, today, CancelMembership.BranchMidnight(today, Zone), owner.UserId, CancellationToken.None));
        end.Should().Be(today);
        (await RunCSharpAsync<MemberAccessStatuses, IReadOnlyDictionary<string, string>>(
            s => s.GetAsync(owner.BranchId, [expiring, cancelling], today, CancellationToken.None)))
            .Should().BeEquivalentTo(new Dictionary<string, string> { [expiring] = "expired", [cancelling] = "expired" }, "a cancelled membership no longer grants access (member_access_status rule)");
        (await RunCSharpAsync<ReconcileLedgers, int>(r => r.ExecuteAsync(owner.BranchId, CancellationToken.None))).Should().Be(0);
        (await RunCSharpAsync<RetentionCandidates, IReadOnlyList<RetentionCandidate>>(r => r.ListAsync(owner.BranchId, today, CancellationToken.None))).Should().BeEmpty();

        var preview = await RunCSharpAsync<CreateImportPreview, ImportPreviewResult>(c => c.ExecuteAsync(
            owner.BranchId, owner.UserId, new string('d', 64), [new ImportRow(1, "New", "Member", "+919811111111", null, null, null)], CancellationToken.None));
        var applied = await RunCSharpAsync<ApplyImportPreview, ApplyImportResult>(a => a.ExecuteAsync(owner.BranchId, preview.PreviewId, 1, CancellationToken.None));
        applied.Should().Be(new ApplyImportResult(null, null, 1, 0, false));
    }
}
