using System.Text.Json;
using Forge.Infrastructure.Crypto;
using Forge.Infrastructure.Json;
using Forge.SharedKernel.Problems;

namespace Forge.UnitTests.Infrastructure;

/// <summary>Idempotency fingerprints and pagination cursors must be interchangeable with the TypeScript BFF.</summary>
public sealed class ContractParityTests
{
    private sealed record MemberCursor(string CreatedAt, string Id);

    [Fact]
    public void Canonical_json_matches_typescript_canonical()
    {
        foreach (var vector in ParityVectors.Get("canonical").EnumerateArray())
        {
            using var document = JsonDocument.Parse(vector.GetProperty("raw").GetString()!);
            var canonical = JsCompatibleJson.Canonical(document.RootElement);
            canonical.Should().Be(vector.GetProperty("canonical").GetString());
            AppSecret.Hash($"POST|/api/v1/payments|{canonical}").Should().Be(vector.GetProperty("fingerprint").GetString());
        }
    }

    [Fact]
    public void Number_formatting_matches_javascript()
    {
        foreach (var vector in ParityVectors.Get("numbers").EnumerateArray())
        {
            JsCompatibleJson.FormatNumber(vector.GetProperty("value").GetDouble()).Should().Be(vector.GetProperty("text").GetString());
        }
    }

    [Fact]
    public void Cursor_minted_by_typescript_decodes_and_dotnet_mints_identical_cursor()
    {
        var branch = ParityVectors.Get("cursor.branchId").GetString()!;
        var filter = ParityVectors.Get("cursor.filter").GetString()!;
        var nodeCursor = ParityVectors.Get("cursor.nextCursor").GetString()!;
        var codec = new KeysetCursorCodec(TestOptions.Secret(), new FakeCurrentSession(FakeCurrentSession.For(branch)));

        codec.Decode<MemberCursor>(nodeCursor, filter).Should().Be(new MemberCursor("2026-12-01T09:00:00.000Z", "mem_2"));

        var page = codec.Finalize(
            [new MemberCursor("2026-12-01T10:00:00.000Z", "mem_1"), new MemberCursor("2026-12-01T09:00:00.000Z", "mem_2"), new MemberCursor("x", "mem_3")],
            2,
            filter,
            row => row);
        page.Items.Should().HaveCount(2);
        page.NextCursor.Should().Be(nodeCursor);
    }

    [Fact]
    public void Last_page_has_no_cursor()
    {
        var codec = new KeysetCursorCodec(TestOptions.Secret(), new FakeCurrentSession(FakeCurrentSession.For("br_x")));
        codec.Finalize([new MemberCursor("a", "1")], 2, "f", r => r).NextCursor.Should().BeNull();
    }

    [Theory]
    [InlineData("other-branch", "members:active")]
    [InlineData(null, "members:other")]
    public void Cursor_bound_to_another_branch_or_filter_is_rejected(string? branchOverride, string filter)
    {
        var branch = branchOverride ?? ParityVectors.Get("cursor.branchId").GetString()!;
        var codec = new KeysetCursorCodec(TestOptions.Secret(), new FakeCurrentSession(FakeCurrentSession.For(branch)));
        var act = () => codec.Decode<MemberCursor>(ParityVectors.Get("cursor.nextCursor").GetString(), filter);
        act.Should().Throw<ForgeProblemException>().Which.Status.Should().Be(400);
    }

    [Theory]
    [InlineData("abc")]
    [InlineData("a.b.c")]
    [InlineData("eyJ9.forged")]
    public void Malformed_or_forged_cursor_is_rejected(string cursor)
    {
        var codec = new KeysetCursorCodec(TestOptions.Secret(), new FakeCurrentSession(FakeCurrentSession.For("br_x")));
        FluentActions.Invoking(() => codec.Decode<MemberCursor>(cursor, "f")).Should().Throw<ForgeProblemException>()
            .WithMessage("Malformed or filter-mismatched pagination cursor.");
    }

    [Theory]
    [InlineData(null, null)]
    [InlineData("   ", null)]
    [InlineData(" 50%_off\\ ", "%50\\%\\_off\\\\%")]
    public void Ilike_pattern_escapes_like_typescript(string? input, string? expected)
    {
        var codec = new KeysetCursorCodec(TestOptions.Secret(), new FakeCurrentSession(null));
        codec.IlikePattern(input).Should().Be(expected);
    }

    [Fact]
    public void Ilike_pattern_truncates_to_120_and_rejects_nul()
    {
        var codec = new KeysetCursorCodec(TestOptions.Secret(), new FakeCurrentSession(null));
        codec.IlikePattern(new string('a', 200))!.Length.Should().Be(122);
        FluentActions.Invoking(() => codec.IlikePattern("a\0b")).Should().Throw<ForgeProblemException>().WithMessage("Invalid search query.");
    }
}
