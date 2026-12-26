using Forge.Modularity;
using Microsoft.AspNetCore.Http;

namespace Forge.UnitTests.Modularity;

/// <summary><c>csvDownload()</c> field encoding: every field quoted, quotes doubled, spreadsheet formulas neutralized.</summary>
public sealed class CsvDownloadTests
{
    [Theory]
    [InlineData("plain", "\"plain\"")]
    [InlineData("say \"hi\"", "\"say \"\"hi\"\"\"")]
    [InlineData("=SUM(A1)", "\"'=SUM(A1)\"")]
    [InlineData("  +1", "\"'  +1\"")]
    [InlineData("@cmd", "\"'@cmd\"")]
    [InlineData("-5", "\"'-5\"")]
    [InlineData("﻿=1", "\"'﻿=1\"")]
    [InlineData("\tx", "\"'\tx\"")]
    [InlineData("a=b", "\"a=b\"")]
    public void Strings_are_quoted_and_formula_prefixes_neutralized(string value, string expected) =>
        CsvDownload.Line([value]).Should().Be(expected + "\r\n");

    [Fact]
    public void Non_strings_are_not_neutralized_and_null_is_empty() =>
        CsvDownload.Line([-5, null, true, 1.5]).Should().Be("\"-5\",\"\",\"true\",\"1.5\"\r\n");

    [Fact]
    public async Task A_download_starts_with_one_byte_order_mark_so_Excel_reads_it_as_utf8()
    {
        var context = new DefaultHttpContext();
        using var body = new MemoryStream();
        context.Response.Body = body;

        await CsvDownload.Create("dues.csv", [["Amount"], ["₹ 1"]]).ExecuteAsync(context);

        body.ToArray().Should().Equal("\uFEFF\"Amount\"\r\n\"₹ 1\"\r\n"u8.ToArray());
    }
}
