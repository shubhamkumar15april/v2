using System.Text.Json;
using Forge.Application.Jobs;
using Forge.Modules.Billing.Application.Reconciliation;
using Forge.Modules.CsvImport.Application.Previews;
using Forge.Modules.CsvImport.Domain;
using Forge.Modules.Privacy.Application.Retention;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Problems;
using Npgsql;

namespace Forge.IntegrationTests.Plpgsql;

/// <summary>
/// Ledger reconciliation, retention, the whole maintenance run and CSV import (20261207000500/600,
/// 20261209000200) against Forge.Modules.Billing, Privacy and CsvImport and the C# maintenance steps.
/// </summary>
[Collection(ParityCollection.Name)]
public sealed class OperationsParityTests(ParityDatabase database) : ParityHarness(database)
{
    private const string LedgerSnapshot = """
        SELECT jsonb_build_object(
          'incidents', (SELECT coalesce(jsonb_agg(jsonb_build_array(category,entity_type,entity_id,details,status) ORDER BY category,entity_id),'[]')
            FROM forge.reconciliation_incidents WHERE branch_id=@b),
          'audit', (SELECT coalesce(jsonb_agg(jsonb_build_array(actor_role,action,entity_type,entity_id,metadata,request_id) ORDER BY entity_id),'[]')
            FROM forge.audit_events WHERE branch_id=@b AND action LIKE 'reconciliation.%'),
          'checkpoints', (SELECT coalesce(jsonb_agg(jsonb_build_array(job_type,effective_through_gym_day) ORDER BY job_type),'[]')
            FROM forge.job_checkpoints WHERE branch_id=@b)
        )::text
        """;

    private const string CleanupSnapshot = """
        SELECT jsonb_build_object(
          'exports', (SELECT coalesce(jsonb_agg(jsonb_build_array(id,snapshot IS NULL,deleted_at IS NULL) ORDER BY id),'[]') FROM forge.export_artifacts WHERE branch_id=@b),
          'previews', (SELECT coalesce(jsonb_agg(jsonb_build_array(id,parsed_rows,errors) ORDER BY id),'[]') FROM forge.import_previews WHERE branch_id=@b),
          'idempotency', (SELECT coalesce(jsonb_agg(key ORDER BY key),'[]') FROM forge.idempotency_records WHERE branch_id=@b),
          'mfa', (SELECT coalesce(jsonb_agg(id ORDER BY id),'[]') FROM forge.mfa_challenges WHERE user_id=@u)
        )::text
        """;

    private const string ImportSnapshot = """
        SELECT jsonb_build_object(
          'members', (SELECT coalesce(jsonb_agg(jsonb_build_array(member_code,first_name,last_name,phone,email,notes,legacy_reference,status,version) ORDER BY member_code),'[]')
            FROM forge.members WHERE branch_id=@b),
          'sequence', (SELECT last_number FROM forge.member_sequences WHERE branch_id='*'),
          'previews', (SELECT coalesce(jsonb_agg(jsonb_build_array(id,file_hash,total_rows,valid_row_count,parsed_rows,errors,applied_at IS NOT NULL) ORDER BY id),'[]')
            FROM forge.import_previews WHERE branch_id=@b)
        )::text
        """;

    /// <summary>A snapshot query as a jsonb sub-select, so several can be merged with <c>||</c>.</summary>
    private static string AsJsonb(string snapshot) => snapshot.Replace(")::text", ")", StringComparison.Ordinal);

    /// <summary>Compact JSON, so PostgreSQL's spaced jsonb text compares equal to System.Text.Json output.</summary>
    private static string Normalize(string json) => JsonSerializer.Serialize(JsonDocument.Parse(json).RootElement);

    private async Task SeedLedgerMismatchesAsync(SeededSession owner)
    {
        var member = await SeedMemberAsync(owner.BranchId);
        async Task<string> Invoice(string status, long total)
        {
            var id = NewId("inv");
            await ExecAsync(
                """
                INSERT INTO forge.invoices (id,branch_id,member_id,number,issue_date,due_date,status,total_minor,currency,version,created_by,created_at)
                VALUES (@i,@b,@m,@n,current_date,current_date,@s,@t,'INR',1,@u,now())
                """,
                ("i", id), ("b", owner.BranchId), ("m", member), ("n", id), ("s", status), ("t", total), ("u", owner.UserId));
            return id;
        }

        async Task<string> Payment(long amount)
        {
            var id = NewId("pay");
            await ExecAsync(
                """
                INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,recorded_by,created_at)
                VALUES (@p,@b,@m,@a,'INR','cash',now(),@u,now())
                """,
                ("p", id), ("b", owner.BranchId), ("m", member), ("a", amount), ("u", owner.UserId));
            return id;
        }

        Task Allocate(string payment, string invoice, long amount) => ExecAsync(
            "INSERT INTO forge.payment_allocations (id,branch_id,payment_id,invoice_id,amount_minor,created_by,created_at) VALUES (@id,@b,@p,@i,@a,@u,now())",
            ("id", NewId("alc")), ("b", owner.BranchId), ("p", payment), ("i", invoice), ("a", amount), ("u", owner.UserId));

        await Allocate(await Payment(1000), await Invoice("open", 800), 1200);
        await Allocate(await Payment(500), await Invoice("void", 500), 500);
        await Allocate(await Payment(700), await Invoice("paid", 700), 700);
        var item = NewId("itm");
        await ExecAsync(
            """
            INSERT INTO forge.inventory_items (id,branch_id,name,category,unit,reorder_threshold,supplier,unit_cost_minor,currency,version,created_at)
            VALUES (@i,@b,'Shaker','retail','unit',1,'',100,'INR',1,now())
            """,
            ("i", item), ("b", owner.BranchId));
        await ExecAsync(
            "INSERT INTO forge.inventory_movements (id,branch_id,item_id,delta,reason,created_by,created_at) VALUES (@id,@b,@i,-3,'sale',@u,now())",
            ("id", NewId("mov")), ("b", owner.BranchId), ("i", item), ("u", owner.UserId));
    }

    [Fact]
    public async Task Reconcile_ledgers_matches_and_opens_each_incident_once()
    {
        var owner = await Database.SeedSessionAsync();
        await SeedLedgerMismatchesAsync(owner);

        for (var attempt = 0; attempt < 2; attempt++)
        {
            var (count, expected) = await RunSqlAsync("SELECT forge.reconcile_ledgers(@b)", LedgerSnapshot, ("b", owner.BranchId));
            var actualCount = await RunCSharpAsync<ReconcileLedgers, int>(r => r.ExecuteAsync(owner.BranchId, CancellationToken.None));
            actualCount.ToString(System.Globalization.CultureInfo.InvariantCulture).Should().Be(count, $"attempt {attempt}");
            (await SnapshotAsync(LedgerSnapshot, ("b", owner.BranchId))).Should().Be(expected, $"attempt {attempt}");
            if (attempt == 0)
            {
                actualCount.Should().Be(4, "invoice over-allocation, void invoice, payment imbalance and negative stock");
            }
        }
    }

    [Fact]
    public async Task Maintenance_steps_match_run_maintenance()
    {
        var owner = await Database.SeedSessionAsync();
        await SeedLedgerMismatchesAsync(owner);
        var version = await SeedPlanVersionAsync(owner.BranchId);
        await SeedMembershipAsync(owner, version, await SeedMemberAsync(owner.BranchId), -40, -5, "active");
        await ExecAsync(
            """
            INSERT INTO forge.export_artifacts (id,branch_id,member_id,token_hash,content_type,snapshot,created_at,expires_at)
            SELECT @e1,@b,m.id,'h1','text/csv','{}'::jsonb,now(),now() - interval '1 minute' FROM forge.members m WHERE m.branch_id=@b LIMIT 1;
            INSERT INTO forge.export_artifacts (id,branch_id,member_id,token_hash,content_type,snapshot,created_at,expires_at)
            SELECT @e2,@b,m.id,'h2','text/csv','{}'::jsonb,now(),now() + interval '1 hour' FROM forge.members m WHERE m.branch_id=@b LIMIT 1;
            INSERT INTO forge.import_previews (id,branch_id,created_by,file_hash,total_rows,valid_row_count,parsed_rows,errors,created_at,expires_at,applied_at) VALUES
              (@p1,@b,@u,'a',1,1,'[{"x":1}]','[]',now(),now() - interval '1 minute',NULL),
              (@p2,@b,@u,'b',1,1,'[{"x":1}]','[{"rowNumber":1}]',now(),now() - interval '1 minute',now()),
              (@p3,@b,@u,'c',1,1,'[{"x":1}]','[]',now(),now() + interval '1 hour',NULL);
            INSERT INTO forge.idempotency_records (branch_id,user_id,key,request_hash,status,created_at,expires_at) VALUES
              (@b,@u,'old','h','completed',now(),now() - interval '1 minute'),(@b,@u,'new','h','completed',now(),now() + interval '1 hour');
            INSERT INTO forge.mfa_challenges (id,user_id,token_hash,expires_at,created_at,auth_session_id) VALUES
              (@c1,@u,'t1',now() - interval '1 minute',now(),gen_random_uuid()),(@c2,@u,'t2',now() + interval '1 hour',now(),gen_random_uuid());
            """,
            ("b", owner.BranchId), ("u", owner.UserId), ("e1", NewId("exp")), ("e2", NewId("exp")),
            ("p1", NewId("imp")), ("p2", NewId("imp")), ("p3", NewId("imp")), ("c1", NewId("mfc")), ("c2", NewId("mfc")));
        var snapshot = $"SELECT (({AsJsonb(MembershipSnapshot)}) || ({AsJsonb(LedgerSnapshot)}) || ({AsJsonb(CleanupSnapshot)}))::text";

        var (_, expected) = await RunSqlAsync("SELECT forge.run_maintenance()", snapshot, ("b", owner.BranchId), ("u", owner.UserId));
        await AllAsync<IMaintenanceTask>(async tasks =>
        {
            tasks.Select(t => t.Name).Should().Equal(["membership_lifecycle", "ledger_reconciliation", "expiry_cleanup"]);
            foreach (var task in tasks.OrderBy(t => t.Order))
            {
                await task.RunAsync(CancellationToken.None);
            }
        });

        var actual = await SnapshotAsync(snapshot, ("b", owner.BranchId), ("u", owner.UserId));
        actual.Should().Be(expected);
        actual.Should().Contain("\"expired\"").And.Contain("negative_inventory").And.Contain("\"new\"").And.NotContain("\"old\"");
    }

    [Fact]
    public async Task Retention_candidates_match_including_the_leap_day_cutoff()
    {
        var owner = await Database.SeedSessionAsync();
        var version = await SeedPlanVersionAsync(owner.BranchId);
        async Task<string> WithAssessment(bool deleted = false)
        {
            var member = await SeedMemberAsync(owner.BranchId);
            await ExecAsync(
                """
                WITH consent AS (
                  INSERT INTO forge.consents (id,branch_id,member_id,purpose,granted_at,evidence_note,recorded_by,created_at)
                  VALUES (@c,@b,@m,'health_data',now(),'Form',@u,now()))
                INSERT INTO forge.assessments (id,branch_id,member_id,assessed_on,assessor_user_id,measures,consent_id,deleted_at,created_at)
                VALUES (@a,@b,@m,'2020-01-01',@u,'{}',@c,CASE WHEN @d THEN now() END,now())
                """,
                ("a", NewId("asm")), ("c", NewId("con")), ("b", owner.BranchId), ("m", member), ("u", owner.UserId), ("d", deleted));
            return member;
        }

        async Task Ended(string member, string start, string end, string status = "expired") => await ExecAsync(
            """
            INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,created_by,created_at)
            VALUES (@s,@b,@m,@v,@start::date,@end::date,@status,1000,'INR',@u,now())
            """,
            ("s", NewId("ms")), ("b", owner.BranchId), ("m", member), ("v", version), ("start", start), ("end", end), ("status", status), ("u", owner.UserId));

        await Ended(await WithAssessment(), "2024-01-01", "2025-02-28");
        await Ended(await WithAssessment(), "2024-01-01", "2025-03-01");
        await WithAssessment();
        await Ended(await WithAssessment(), "2027-01-01", "2029-01-01", "active");
        var held = await WithAssessment();
        await ExecAsync(
            "INSERT INTO forge.legal_holds (id,branch_id,member_id,reason,active,created_by,created_at) VALUES (@h,@b,@m,'audit',true,@u,now())",
            ("h", NewId("hold")), ("b", owner.BranchId), ("m", held), ("u", owner.UserId));
        await WithAssessment(deleted: true);
        await SeedMemberAsync(owner.BranchId);

        foreach (var today in new[] { "2028-02-29", "2028-03-01", Today })
        {
            var expected = await SnapshotAsync(
                """
                SELECT coalesce(jsonb_agg(jsonb_build_array(member_id,member_code,display_name,last_end,assessment_count,legal_hold) ORDER BY member_id),'[]')::text
                FROM forge.retention_candidates(@b,@d::date)
                """,
                ("b", owner.BranchId), ("d", today));
            var actual = await RunCSharpAsync<RetentionCandidates, IReadOnlyList<RetentionCandidate>>(
                r => r.ListAsync(owner.BranchId, GymCalendar.ParseDate(today), CancellationToken.None));
            var asJson = JsonSerializer.Serialize(actual.Select(c => new object?[]
            {
                c.MemberId, c.MemberCode, c.DisplayName, c.LastEnd?.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture), c.AssessmentCount, c.LegalHold,
            }));
            Normalize(asJson).Should().Be(Normalize(expected), today);
        }
    }

    private static readonly ImportRow[] Rows =
    [
        new(2, "Asha", "Rao", "+919800000002", "asha@example.test", null, "LEG-2"),
        new(1, "Ravi", "Kumar", "+919800000001", null, "front desk", "LEG-1"),
        new(3, "Dup", "Phone", "+919800000001", null, null, null),
        new(4, "Dup", "Legacy", "+919800000004", null, null, "leg-2"),
        new(5, "Taken", "Phone", "+919800000099", null, null, null),
        new(6, "Taken", "Legacy", null, null, null, "OLD-1"),
        new(7, "Bad", "Row", null, null, null, null, "Missing phone."),
        new(8, "Bad", "Twice", "+919800000002", null, null, null, "Invalid email."),
        new(9, "No", "Phone", null, "np@example.test", null, null),
    ];

    private static string RowsJson() => JsonSerializer.Serialize(Rows.Select(r => new
    {
        rowNumber = r.RowNumber,
        firstName = r.FirstName,
        lastName = r.LastName,
        phone = r.Phone,
        email = r.Email,
        notes = r.Notes,
        legacyReference = r.LegacyReference,
        reason = r.Reason,
    }));

    [Fact]
    public async Task Create_import_preview_matches_and_refuses_staff()
    {
        var owner = await Database.SeedSessionAsync();
        await SeedMemberAsync(owner.BranchId, phone: "+919800000099", legacy: "old-1");
        var hash = new string('a', 64);

        var (result, expected) = await RunSqlAsync(
            "SELECT forge.create_import_preview(@b,@u,@h,@r::jsonb)::text", ImportSnapshot, ("b", owner.BranchId), ("u", owner.UserId), ("h", hash), ("r", RowsJson()));
        var actual = await RunCSharpAsync<CreateImportPreview, ImportPreviewResult>(c => c.ExecuteAsync(owner.BranchId, owner.UserId, hash, Rows, CancellationToken.None));

        (await SnapshotAsync(ImportSnapshot, ("b", owner.BranchId))).Should().Be(expected.Replace("\"" + JsonDocument.Parse(result!).RootElement.GetProperty("previewId").GetString(), "\"" + actual.PreviewId, StringComparison.Ordinal));
        var sql = JsonDocument.Parse(result!).RootElement;
        (actual.TotalRows, actual.ValidRowCount, actual.ErrorCount).Should().Be((sql.GetProperty("totalRows").GetInt32(), sql.GetProperty("validRowCount").GetInt32(), sql.GetProperty("errorCount").GetInt32()));
        actual.Errors.Select(x => (x.RowNumber, x.Reason)).Should().Equal(sql.GetProperty("errors").EnumerateArray().Select(x => (x.GetProperty("rowNumber").GetInt32(), x.GetProperty("reason").GetString()!)));
        actual.ValidRowCount.Should().Be(3);

        var staff = await Database.SeedSessionAsync(new SessionSeed { Role = "staff" });
        var sqlRefusal = () => RunSqlAsync("SELECT forge.create_import_preview(@b,@u,@h,'[]'::jsonb)::text", ImportSnapshot, ("b", staff.BranchId), ("u", staff.UserId), ("h", hash));
        (await sqlRefusal.Should().ThrowAsync<PostgresException>()).Which.SqlState.Should().Be("42501");
        var csharpRefusal = () => RunCSharpAsync<CreateImportPreview, ImportPreviewResult>(c => c.ExecuteAsync(staff.BranchId, staff.UserId, hash, [], CancellationToken.None));
        (await csharpRefusal.Should().ThrowAsync<ForgeProblemException>()).Which.Status.Should().Be(403);
        var badHash = () => RunCSharpAsync<CreateImportPreview, ImportPreviewResult>(c => c.ExecuteAsync(owner.BranchId, owner.UserId, "ABC", [], CancellationToken.None));
        await badHash.Should().ThrowAsync<ForgeProblemException>();
    }

    [Fact]
    public async Task Apply_import_preview_matches_every_outcome()
    {
        var owner = await Database.SeedSessionAsync();
        await SeedMemberAsync(owner.BranchId, phone: "+919800000099", legacy: "old-1");
        var preview = await RunCSharpAsync<CreateImportPreview, ImportPreviewResult>(
            c => c.ExecuteAsync(owner.BranchId, owner.UserId, new string('b', 64), Rows, CancellationToken.None));

        // A member created after the preview takes one of the valid phones, so that row is skipped on apply.
        await SeedMemberAsync(owner.BranchId, phone: "+919800000002");

        async Task Compare(string previewId, int expectedCount, string label)
        {
            var (result, expected) = await RunSqlAsync(
                "SELECT forge.apply_import_preview(@b,@p,@n)::text", ImportSnapshot, ("b", owner.BranchId), ("p", previewId), ("n", expectedCount));
            var actual = await RunCSharpAsync<ApplyImportPreview, ApplyImportResult>(a => a.ExecuteAsync(owner.BranchId, previewId, expectedCount, CancellationToken.None));
            (await SnapshotAsync(ImportSnapshot, ("b", owner.BranchId))).Should().Be(expected, label);

            var sql = JsonDocument.Parse(result!).RootElement;
            if (sql.TryGetProperty("failure", out var failure))
            {
                actual.Failure.Should().Be(failure.GetString(), label);
                actual.Expected.Should().Be(sql.TryGetProperty("expected", out var e) ? e.GetInt32() : null, label);
            }
            else
            {
                actual.Failure.Should().BeNull(label);
                (actual.CreatedCount, actual.SkippedCount, actual.DuplicateFile)
                    .Should().Be((sql.GetProperty("createdCount").GetInt32(), sql.GetProperty("skippedCount").GetInt32(), sql.GetProperty("duplicateFile").GetBoolean()), label);
            }
        }

        await Compare("imp_missing", 3, "not found");
        await Compare(preview.PreviewId, 2, "count mismatch");
        var sequenceBefore = await Database.ScalarAsync<long>("SELECT last_number::bigint FROM forge.member_sequences WHERE branch_id='*'");
        var membersBefore = await Database.ScalarAsync<long>("SELECT count(*) FROM forge.members WHERE branch_id=@b", null, ("b", owner.BranchId));
        await Compare(preview.PreviewId, 3, "applied");

        // F-17: the skipped row (phone taken after the preview) takes no number, so the codes have no gap.
        var created = await Database.ScalarAsync<long>("SELECT count(*) FROM forge.members WHERE branch_id=@b", null, ("b", owner.BranchId)) - membersBefore;
        created.Should().Be(2);
        (await Database.ScalarAsync<long>("SELECT last_number::bigint FROM forge.member_sequences WHERE branch_id='*'")).Should().Be(sequenceBefore + created);
        await Compare(preview.PreviewId, 3, "applied again");

        var again = await RunCSharpAsync<CreateImportPreview, ImportPreviewResult>(
            c => c.ExecuteAsync(owner.BranchId, owner.UserId, new string('b', 64), Rows, CancellationToken.None));
        await Compare(again.PreviewId, 0, "same file in a new preview");

        var expired = await RunCSharpAsync<CreateImportPreview, ImportPreviewResult>(
            c => c.ExecuteAsync(owner.BranchId, owner.UserId, new string('c', 64), Rows, CancellationToken.None));
        await ExecAsync("UPDATE forge.import_previews SET expires_at=now() - interval '1 second' WHERE id=@p", ("p", expired.PreviewId));
        await Compare(expired.PreviewId, 0, "expired");
    }
}
