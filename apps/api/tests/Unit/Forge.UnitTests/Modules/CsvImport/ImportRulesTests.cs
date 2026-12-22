using Forge.Modules.CsvImport.Domain;

namespace Forge.UnitTests.Modules.CsvImport;

public sealed class ImportRulesTests
{
    private static readonly HashSet<string> None = new(StringComparer.Ordinal);

    [Fact]
    public void Later_rows_with_a_repeated_phone_or_legacy_reference_are_rejected_in_row_order()
    {
        ImportRow[] rows =
        [
            new(2, "B", "B", "+911", null, null, "L-1"),
            new(1, "A", "A", "+911", null, null, null),
            new(3, "C", "C", "+913", null, null, "l-1"),
        ];
        var check = ImportRules.Check(rows, None, None);
        check.Valid.Select(r => r.RowNumber).Should().Equal(1);
        check.Errors.Should().Equal(
            new ImportRowError(2, ImportRules.DuplicatePhone),
            new ImportRowError(3, ImportRules.DuplicateLegacyReference));
    }

    [Fact]
    public void Own_reason_and_clashes_with_existing_members_are_joined()
    {
        ImportRow[] rows = [new(1, "A", "A", "+911", null, null, "OLD", "Invalid email.")];
        ImportRules.Check(rows, new HashSet<string> { "+911" }, new HashSet<string> { "OLD" }).Errors.Single().Reason
            .Should().Be("Invalid email. Duplicate phone. Duplicate legacy_reference.");
    }

    [Fact]
    public void Rows_without_phone_or_legacy_reference_are_valid()
    {
        ImportRules.Check([new(1, "A", "A", null, null, null, null), new(2, "B", "B", null, null, null, null)], None, None).Valid.Should().HaveCount(2);
    }

    [Theory]
    [InlineData(1, "M-000001")]
    [InlineData(123456, "M-123456")]
    [InlineData(1234567, "M-1234567")]
    public void Member_codes_pad_to_six_digits(long number, string expected) => ImportRules.MemberCode(number).Should().Be(expected);
}
