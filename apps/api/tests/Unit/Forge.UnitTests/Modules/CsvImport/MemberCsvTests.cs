using System.Text;
using Forge.Modules.CsvImport.Application.Previews;
using Forge.Modules.CsvImport.Domain;
using Forge.SharedKernel.Problems;

namespace Forge.UnitTests.Modules.CsvImport;

/// <summary>Row checks and messages of forge-csv-preview's <c>parsedRows()</c>.</summary>
public sealed class MemberCsvTests
{
    private static IReadOnlyList<ImportRow> Rows(string csv) => MemberCsv.Rows(Encoding.UTF8.GetBytes(csv), "+91");

    private static string Detail(Action action) => action.Should().Throw<ForgeProblemException>().Which.Message;

    [Fact]
    public void Maps_columns_case_insensitively_and_normalizes_phones()
    {
        var rows = Rows("First_Name, LAST_NAME ,Phone,email,notes,legacy_reference,extra\nAsha,Rao,98765 43210,asha@example.com,  hi  ,L-1,x\n");
        rows.Should().ContainSingle();
        rows[0].Should().Be(new ImportRow(2, "Asha", "Rao", "+919876543210", "asha@example.com", "hi", "L-1", string.Empty));
    }

    [Fact]
    public void Reports_every_issue_of_a_row_in_order()
    {
        var row = Rows($"first_name,last_name,phone,email,notes,legacy_reference\n,Rao,12,bad@,{new string('n', 2001)},{new string('l', 121)}")[0];
        row.Reason.Should().Be(
            "Provide first_name and last_name up to 120 characters each. Invalid phone. Invalid email. Notes exceed 2000 characters. legacy_reference exceeds 120 characters.");
        row.Phone.Should().BeNull();
    }

    [Fact]
    public void Numbers_rows_from_two_skipping_blank_lines_and_treats_missing_columns_as_empty()
    {
        var rows = Rows("first_name,last_name,phone\n\nA,B\n\nC,D,\n");
        rows.Select(r => r.RowNumber).Should().Equal(2, 3);
        rows.Should().OnlyContain(r => r.Phone == null && r.Reason == "Provide a mobile number. Provide an email.");
    }

    [Fact]
    public void A_null_character_replaces_the_row_with_a_single_reason()
    {
        Rows("first_name,last_name\nA\0,B")[0].Should().Be(new ImportRow(2, null, null, null, null, null, null, "Unsupported null character."));
    }

    [Fact]
    public void Rejects_missing_name_columns_invalid_utf8_and_bad_quoting()
    {
        Detail(() => Rows("name,phone\nA,1")).Should().Be("CSV requires first_name and last_name columns.");
        Detail(() => Rows("\n\n")).Should().Be("CSV requires first_name and last_name columns.");
        Detail(() => MemberCsv.Rows([0x66, 0xC3, 0x28], "+91")).Should().Be("Malformed CSV content.");
        Detail(() => Rows("first_name,last_name\n\"A,B")).Should().Be("Malformed CSV content.");
    }
}
