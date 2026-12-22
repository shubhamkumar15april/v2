using Forge.Modules.CsvImport.Domain;

namespace Forge.UnitTests.Modules.CsvImport;

/// <summary>csv-parse 6 with <c>{ bom, trim, skip_empty_lines, relax_column_count }</c>, as forge-csv-preview used it.</summary>
public sealed class CsvRecordsTests
{
    [Fact]
    public void Reads_quoted_fields_doubled_quotes_and_line_breaks_inside_quotes()
    {
        var records = CsvRecords.Parse("a,\"b,\"\"c\"\"\",\"line\r\nbreak\"\r\nd,e\n");
        records.Should().HaveCount(2);
        records[0].Should().Equal("a", "b,\"c\"", "line\r\nbreak");
        records[1].Should().Equal("d", "e");
    }

    [Fact]
    public void Trims_unquoted_fields_and_whitespace_around_quotes_but_not_inside_them()
    {
        CsvRecords.Parse("  a  , \t\" b \"  ,c")[0].Should().Equal("a", " b ", "c");
    }

    [Fact]
    public void Skips_blank_and_whitespace_only_lines_and_a_byte_order_mark()
    {
        var records = CsvRecords.Parse("\uFEFFh1,h2\n\n   \r\n\r1,2\r");
        records.Should().HaveCount(2);
        records[0].Should().Equal("h1", "h2");
        records[1].Should().Equal("1", "2");
    }

    [Fact]
    public void Allows_rows_of_any_length_and_keeps_empty_fields()
    {
        var records = CsvRecords.Parse("a,b,c\n1\n,,,\n\"\"");
        records[1].Should().Equal("1");
        records[2].Should().Equal("", "", "", "");
        records[3].Should().Equal("");
    }

    [Theory]
    [InlineData("a,\"unclosed\nb")]
    [InlineData("a,b\"c")]
    [InlineData("a,\"b\"c")]
    public void Rejects_malformed_quoting(string text)
    {
        var parse = () => CsvRecords.Parse(text);
        parse.Should().Throw<FormatException>();
    }
}
