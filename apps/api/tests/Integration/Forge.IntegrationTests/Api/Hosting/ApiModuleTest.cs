using System.Globalization;
using System.Net;
using System.Text.Json;
using Forge.Infrastructure.Security.Supabase;
using Forge.SharedKernel.Common;
using Microsoft.Extensions.DependencyInjection;
using NodaTime;

namespace Forge.IntegrationTests.Api.Hosting;

/// <summary>An API call's outcome; <see cref="Detail"/> and <see cref="Code"/> read the problem body.</summary>
public sealed record ApiResult(HttpStatusCode Status, JsonElement Body, HttpResponseMessage Response)
{
    public string Detail => Body.GetProperty("detail").GetString()!;

    public string Code => Body.GetProperty("type").GetString()!.Split('/')[^1];

    public string? Location => Response.Headers.Location?.ToString();

    public string Text(string name) => Body.GetProperty(name).GetString()!;

    public long Number(string name) => Body.GetProperty(name).GetInt64();

    /// <summary>Same status and JSON value; a replay is read back from <c>jsonb</c>, which does not keep the key order.</summary>
    public bool Replays(ApiResult first) => Status == first.Status && JsonElement.DeepEquals(Body, first.Body);
}

/// <summary>Host, client and seeds shared by the module tests of the operations ported last (front desk and back office).</summary>
public abstract class ApiModuleTest(ApiDatabase database) : IAsyncLifetime
{
    private ForgeApiFactory _factory = null!;
    private HttpClient _client = null!;

    protected ApiDatabase Database { get; } = database;

    /// <summary>The provider's password check; nobody's password is right until a test registers it.</summary>
    internal FakePasswordVerifier Passwords { get; } = new();

    protected static string Today { get; } = GymCalendar.GymDay("Asia/Kolkata", SystemClock.Instance.GetCurrentInstant());

    public ValueTask InitializeAsync()
    {
        _factory = new ForgeApiFactory(Database.RuntimeConnection, services: AddServices);
        _client = _factory.CreateApiClient();
        return ValueTask.CompletedTask;
    }

    /// <summary>Stand-ins for services of the host.</summary>
    protected virtual void AddServices(IServiceCollection services) => services.AddSingleton<IPasswordVerifier>(Passwords);

    public async ValueTask DisposeAsync()
    {
        _client.Dispose();
        await _factory.DisposeAsync();
        GC.SuppressFinalize(this);
    }

    protected static string Day(int offset) =>
        DateOnly.ParseExact(Today, "yyyy-MM-dd", CultureInfo.InvariantCulture).AddDays(offset).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    protected static string At(Duration fromNow) =>
        (SystemClock.Instance.GetCurrentInstant() + fromNow).ToDateTimeUtc().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);

    protected static string NewId(string prefix) => $"{prefix}_{Guid.NewGuid():N}";

    protected Task<ApiResult> GetAsync(string path, SeededSession session) => SendAsync(HttpMethod.Get, path, session);

    protected Task<ApiResult> PostAsync(string path, SeededSession session, string json = "{}", string? key = null) =>
        SendAsync(HttpMethod.Post, path, session, json, key: key);

    protected async Task<ApiResult> SendAsync(
        HttpMethod method, string path, SeededSession session, string json = "{}", string? ifMatch = null, string? key = null)
    {
        using var request = new HttpRequestMessage(method, "/api/v1" + path);
        if (method == HttpMethod.Get)
        {
            request.WithSession(session.RawToken);
        }
        else
        {
            request.WithSessionAndCsrf(session.RawToken).Json(json);
        }

        if (ifMatch is not null)
        {
            request.Headers.TryAddWithoutValidation("If-Match", ifMatch);
        }

        if (key is not null)
        {
            request.Headers.TryAddWithoutValidation("Idempotency-Key", key);
        }

        return await ReadAsync(request);
    }

    /// <summary>A signed-in write without the CSRF cookie and header, as another site's page would send it.</summary>
    protected async Task<ApiResult> SendWithoutTokenAsync(HttpMethod method, string path, SeededSession session)
    {
        using var request = new HttpRequestMessage(method, "/api/v1" + path);
        return await ReadAsync(request.WithSession(session.RawToken).Json("{}"));
    }

    protected async Task<ApiResult> ReadAsync(HttpRequestMessage request)
    {
        var response = await _client.SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        return new ApiResult(response.StatusCode, text.Length == 0 ? default : JsonDocument.Parse(text).RootElement.Clone(), response);
    }

    /// <summary>A session of another user in the same branch.</summary>
    protected Task<SeededSession> ColleagueAsync(SeededSession session, string role) =>
        SeedColleagueAsync(session.BranchId, role);

    protected async Task<string> SeedMemberAsync(string branchId, string firstName = "Asha", string status = "active", string? email = null)
    {
        var id = NewId("mem");
        await Database.ExecuteAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,phone,email,allow_duplicate_phone,status,version,created_at)
            VALUES (@m,@b,@code,@first,'Rao','+919800000001',@email,true,@status,1,now())
            """,
            ("m", id), ("b", branchId), ("code", "M-" + Random.Shared.Next(100000, 999999)), ("first", firstName), ("email", email), ("status", status));
        return id;
    }

    /// <summary>A plan with one version; returns the plan and version ids.</summary>
    protected async Task<(string PlanId, string VersionId)> SeedPlanAsync(string branchId, string name = "Monthly", int days = 30, long price = 150000, bool active = true)
    {
        var plan = NewId("pln");
        var version = NewId("plv");
        await Database.ExecuteAsync(
            """
            INSERT INTO forge.plans (id,branch_id,name,description,active,version,created_at) VALUES (@p,@b,@n,'',@a,1,now());
            INSERT INTO forge.plan_versions (id,plan_id,version_no,duration_days,price_minor,currency,freeze_allowed,max_freeze_days,effective_from,created_at)
              VALUES (@v,@p,1,@d,@price,'INR',true,20,'2020-01-01',now());
            """,
            ("p", plan), ("b", branchId), ("v", version), ("n", name), ("a", active), ("d", days), ("price", price));
        return (plan, version);
    }

    protected async Task<string> SeedMembershipAsync(
        string branchId, string memberId, string versionId, int startOffset, int endOffset, string status = "active", bool autoRenew = false)
    {
        var id = NewId("ms");
        await Database.ExecuteAsync(
            """
            INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,created_by,created_at,auto_renew)
            VALUES (@s,@b,@m,@v,@from::date,@to::date,@status,150000,'INR','seed',now(),@auto)
            """,
            ("s", id), ("b", branchId), ("m", memberId), ("v", versionId), ("from", Day(startOffset)), ("to", Day(endOffset)), ("status", status), ("auto", autoRenew));
        return id;
    }

    protected async Task<string> SeedInvoiceAsync(string branchId, string memberId, string dueDate, long totalMinor, string status = "open")
    {
        var id = NewId("inv");
        await Database.ExecuteAsync(
            """
            INSERT INTO forge.invoices (id,branch_id,member_id,number,issue_date,due_date,status,total_minor,currency,version,created_by,created_at)
            VALUES (@i,@b,@m,@i,@d::date,@d::date,@s,@t,'INR',1,'seed',now())
            """,
            ("i", id), ("b", branchId), ("m", memberId), ("d", dueDate), ("s", status), ("t", totalMinor));
        return id;
    }

    protected Task<long> CountAsync(string sql, params (string Name, object? Value)[] parameters) =>
        Database.ScalarAsync<long>("SELECT count(*) FROM " + sql, null, parameters);

    private Task<SeededSession> SeedColleagueAsync(string branchId, string role) =>
        Database.SeedSessionAsync(new SessionSeed { Role = role, ExtraBranches = [branchId], ActiveBranch = branchId });
}
