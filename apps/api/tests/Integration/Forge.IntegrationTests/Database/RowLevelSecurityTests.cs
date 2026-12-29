using Forge.Application.Abstractions;
using Forge.Infrastructure.Options;
using Forge.Infrastructure.Persistence;
using Npgsql;

namespace Forge.IntegrationTests.Database;

/// <summary>
/// The database's own wall between tenants, asked directly as the application's role: a query that forgets its branch
/// still cannot reach another gym. The same cases as apps/web/tests/database/row-level-security.test.ts.
/// </summary>
public sealed class RowLevelSecurityTests : IClassFixture<RowLevelSecurityTests.WalledDatabase>
{
    private readonly WalledDatabase _db;

    public RowLevelSecurityTests(WalledDatabase db) => _db = db;

    [Fact]
    public async Task Without_a_scope_nothing_is_visible()
    {
        await using var work = _db.Work(null);
        (await work.IdsAsync("forge.settings", "branch_id")).Should().BeEmpty();
        (await work.IdsAsync("forge.branches")).Should().BeEmpty();
        (await work.IdsAsync("forge.users")).Should().BeEmpty();
    }

    [Fact]
    public async Task Each_scope_sees_only_its_own_rows()
    {
        await using var branch = _db.Work(DataScope.ForBranch(_db.Main));
        (await branch.IdsAsync("forge.settings", "branch_id")).Should().Equal(_db.Main);
        await using var signIn = _db.Work(DataScope.SignIn);
        (await signIn.IdsAsync("forge.branches")).Should().Contain([_db.Main, _db.Other]);
        (await signIn.IdsAsync("forge.settings", "branch_id")).Should().BeEmpty("sign-in reads no gym records");
        await using var system = _db.Work(DataScope.System);
        (await system.IdsAsync("forge.settings", "branch_id")).Should().BeEquivalentTo(_db.Main, _db.Other);
    }

    [Fact]
    public async Task Rows_of_another_branch_cannot_be_written()
    {
        await using var work = _db.Work(DataScope.ForBranch(_db.Main));
        (await work.Sql.ExecuteAsync("UPDATE forge.settings SET version=version+1 WHERE branch_id=$1", [_db.Other], default)).Should().Be(0);
        var insert = () => work.Sql.ExecuteAsync(
            "INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at) VALUES ($1,'x','{}',1,'test',now())", [_db.Other], default);
        (await insert.Should().ThrowAsync<PostgresException>()).Which.SqlState.Should().Be("42501");
    }

    [Fact]
    public async Task A_scope_ends_with_its_transaction_and_returns_after_a_savepoint()
    {
        // One connection, so the next request gets the one just used, as behind a pooler.
        await using var source = _db.Source(poolMax: 1);
        await using (var first = _db.Work(DataScope.ForBranch(_db.Main), source))
        {
            await first.Unit.InTransactionAsync(async cancel =>
            {
                var refused = () => first.Unit.InTransactionAsync<int>(async inner =>
                {
                    await first.Session.LimitToAsync(DataScope.ForBranch(_db.Other), inner);
                    (await first.IdsAsync("forge.settings", "branch_id")).Should().Equal(_db.Other);
                    await first.Session.LimitToAsync(DataScope.ForBranch(_db.Main), inner);
                    throw new InvalidOperationException("undo");
                }, cancel);
                await refused.Should().ThrowAsync<InvalidOperationException>();
                (await first.IdsAsync("forge.settings", "branch_id")).Should().Equal(_db.Main);
                return 0;
            });
        }

        await using var second = _db.Work(null, source);
        (await second.IdsAsync("forge.settings", "branch_id")).Should().BeEmpty();
    }

    public sealed class WalledDatabase : IAsyncLifetime
    {
        private readonly ForgeTestDatabase _database = new();
        private NpgsqlDataSource? _source;

        public string Main { get; private set; } = string.Empty;

        public string Other { get; private set; } = string.Empty;

        public async ValueTask InitializeAsync()
        {
            await _database.InitializeAsync();
            Main = await _database.SeedBranchAsync("Main");
            Other = await _database.SeedBranchAsync("Other", isDefault: false);
            foreach (var branch in new[] { Main, Other })
            {
                await _database.ExecuteAsync(
                    "INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at) VALUES (@b,'policies','{}',1,'test',now())", ("b", branch));
            }

            await _database.EnableRowSecurityAsync();
            _source = Source(poolMax: 4);
        }

        public async ValueTask DisposeAsync()
        {
            if (_source is not null)
            {
                await _source.DisposeAsync();
            }

            await _database.DisposeAsync();
        }

        internal NpgsqlDataSource Source(int poolMax) =>
            ForgeDataSources.Build(_database.RuntimeConnection, new DatabaseOptions { PoolMax = poolMax }, "forge-tests");

        internal ScopedWork Work(DataScope? scope, NpgsqlDataSource? source = null) => new(new ForgeSession(source ?? _source!, new RowSecurity(true), scope));
    }

    /// <summary>The data access of one request, with row-level security on whatever the environment says.</summary>
    internal sealed class ScopedWork(ForgeSession session) : IAsyncDisposable
    {
        public ForgeSession Session => session;

        public SqlExecutor Sql { get; } = new(session);

        public ForgeUnitOfWork Unit { get; } = new(session);

        public async Task<IReadOnlyList<string>> IdsAsync(string table, string column = "id") =>
            await Sql.QueryAsync($"SELECT {column} FROM {table} ORDER BY 1", [], row => row.GetString(0), default);

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }
}
