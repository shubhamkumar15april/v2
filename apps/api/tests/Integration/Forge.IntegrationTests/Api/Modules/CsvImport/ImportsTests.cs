using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;

namespace Forge.IntegrationTests.Api.Modules.CsvImport;

/// <summary>
/// The two-stage member CSV import served by Forge.Modules.CsvImport, restating imports.ts and the retired
/// forge-csv-preview edge function: upload forms and limits, row checks, idempotent Owner apply and audit.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class ImportsTests(ApiDatabase database) : IAsyncLifetime
{
    private ForgeApiFactory _factory = null!;
    private HttpClient _client = null!;

    public ValueTask InitializeAsync()
    {
        _factory = new ForgeApiFactory(database.RuntimeConnection);
        _client = _factory.CreateApiClient();
        return ValueTask.CompletedTask;
    }

    public async ValueTask DisposeAsync()
    {
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    private static string Phone() => "98" + Random.Shared.Next(10000000, 99999999).ToString(System.Globalization.CultureInfo.InvariantCulture);

    private async Task<(HttpStatusCode Status, JsonElement Body)> SendAsync(HttpRequestMessage request)
    {
        using var response = await _client.SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        return (response.StatusCode, text.Length == 0 ? default : JsonDocument.Parse(text).RootElement.Clone());
    }

    private Task<(HttpStatusCode Status, JsonElement Body)> PreviewAsync(string token, HttpContent content)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/imports/members/preview").WithSessionAndCsrf(token);
        request.Content = content;
        return SendAsync(request);
    }

    private static StringContent Csv(string text) => new(text, Encoding.UTF8, "text/csv");

    private Task<(HttpStatusCode Status, JsonElement Body)> ApplyAsync(string token, string previewId, int expected, string? key)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/imports/{previewId}/apply")
            .WithSessionAndCsrf(token)
            .Json($$"""{"confirm":true,"expectedValidRowCount":{{expected}}}""");
        if (key is not null)
        {
            request.Headers.Add("Idempotency-Key", key);
        }

        return SendAsync(request);
    }

    private static string Detail(JsonElement body) => body.GetProperty("detail").GetString()!;

    [Fact]
    public async Task Preview_checks_rows_and_apply_creates_members_once_with_an_audit_row()
    {
        var (token, _, branchId) = await database.CreateSessionAsync("owner");
        var phone = Phone();
        var namelessPhone = Phone();
        var meeraPhone = Phone();

        // Every imported row needs a mobile number and an email, so only the duplicate phone and the missing name fail.
        var csv = $"first_name,last_name,phone,email,legacy_reference\n" +
            $"Asha,Rao,{phone},asha.{phone}@example.com,L-{phone}\n" +
            $"Ravi,Kumar,{phone},ravi.{phone}@example.com,\n" +
            $",Nameless,{namelessPhone},nameless.{namelessPhone}@example.com,\n" +
            $"Meera,Iyer,{meeraPhone},meera.{meeraPhone}@example.com,\n";

        var (status, preview) = await PreviewAsync(token, Csv(csv));
        status.Should().Be(HttpStatusCode.OK);
        preview.GetProperty("previewId").GetString().Should().StartWith("imp_");
        preview.GetProperty("totalRows").GetInt32().Should().Be(4);
        preview.GetProperty("validRowCount").GetInt32().Should().Be(2);
        preview.GetProperty("errorCount").GetInt32().Should().Be(2);
        preview.GetProperty("errors").EnumerateArray().Select(e => (e.GetProperty("rowNumber").GetInt32(), e.GetProperty("reason").GetString()))
            .Should().Equal((3, "Duplicate phone."), (4, "Provide first_name and last_name up to 120 characters each."));
        preview.GetProperty("expiresAt").GetString().Should().MatchRegex(@"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$");
        var previewId = preview.GetProperty("previewId").GetString()!;

        (await ApplyAsync(token, previewId, 2, null)).Status.Should().Be(HttpStatusCode.BadRequest);
        var (mismatch, mismatchBody) = await ApplyAsync(token, previewId, 3, "k-mismatch");
        mismatch.Should().Be(HttpStatusCode.UnprocessableEntity);
        Detail(mismatchBody).Should().Be("Expected valid row count mismatch (2).");

        var key = "imp-" + Guid.NewGuid().ToString("N");
        var (applied, body) = await ApplyAsync(token, previewId, 2, key);
        applied.Should().Be(HttpStatusCode.OK);
        body.GetRawText().Should().Be("""{"createdCount":2,"skippedCount":0,"duplicateFile":false}""");
        (await ApplyAsync(token, previewId, 2, key)).Body.GetRawText().Should().Be(body.GetRawText());

        (await database.ScalarAsync<long>(
            "SELECT count(*) FROM forge.members WHERE branch_id=@b AND (phone=@p OR first_name='Meera')",
            null,
            ("b", branchId),
            ("p", "+91" + phone))).Should().Be(2);
        (await database.ScalarAsync<long>(
            "SELECT count(*) FROM forge.audit_events WHERE entity_id=@id AND action='import.members_applied'", null, ("id", previewId))).Should().Be(1);

        var (again, againBody) = await PreviewAsync(token, Csv(csv));
        again.Should().Be(HttpStatusCode.OK);
        var (duplicate, duplicateBody) = await ApplyAsync(token, againBody.GetProperty("previewId").GetString()!, 0, "k-dup");
        duplicate.Should().Be(HttpStatusCode.OK);
        duplicateBody.GetProperty("duplicateFile").GetBoolean().Should().BeTrue();

        var (missing, missingBody) = await ApplyAsync(token, "imp_missing", 0, "k-missing");
        missing.Should().Be(HttpStatusCode.NotFound);
        Detail(missingBody).Should().Be("Import preview not found.");
    }

    [Fact]
    public async Task Preview_accepts_a_multipart_file_and_rejects_bad_uploads()
    {
        var (token, _, _) = await database.CreateSessionAsync("manager");
        using var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(Encoding.UTF8.GetBytes($"first_name,last_name,phone,email\nAsha,Rao,{Phone()},asha@example.com\n"));
        file.Headers.ContentType = new MediaTypeHeaderValue("text/csv");
        form.Add(new StringContent("ignored"), "note");
        form.Add(file, "file", "members.csv");
        var (status, body) = await PreviewAsync(token, form);
        status.Should().Be(HttpStatusCode.OK);
        body.GetProperty("validRowCount").GetInt32().Should().Be(1);

        using var noFile = new MultipartFormDataContent { { new StringContent("x"), "note" } };
        Detail((await PreviewAsync(token, noFile)).Body).Should().Be("CSV file must be between 1 byte and 5 MiB.");
        Detail((await PreviewAsync(token, Csv(string.Empty))).Body).Should().Be("CSV file upload required.");
        Detail((await PreviewAsync(token, Csv(new string('a', (5 * 1024 * 1024) + 1)))).Body).Should().Be("CSV exceeds 5 MiB limit.");
        Detail((await PreviewAsync(token, Csv("name\nA"))).Body).Should().Be("CSV requires first_name and last_name columns.");
        Detail((await PreviewAsync(token, Csv("first_name,last_name\n\"A,B"))).Body).Should().Be("Malformed CSV content.");
    }

    [Fact]
    public async Task Preview_is_for_management_and_apply_for_owners()
    {
        var (desk, _, _) = await database.CreateSessionAsync("reception");
        (await PreviewAsync(desk, Csv("first_name,last_name\nA,B"))).Status.Should().Be(HttpStatusCode.Forbidden);

        var (manager, _, _) = await database.CreateSessionAsync("manager");
        var (_, preview) = await PreviewAsync(manager, Csv("first_name,last_name\nA,B"));
        (await ApplyAsync(manager, preview.GetProperty("previewId").GetString()!, 1, "k-manager")).Status.Should().Be(HttpStatusCode.Forbidden);
    }
}
