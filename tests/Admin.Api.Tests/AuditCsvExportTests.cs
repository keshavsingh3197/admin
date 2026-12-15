using Admin.Api.Controllers;
using Xunit;

namespace Admin.Api.Tests;

/// <summary>
/// The audit export opens in spreadsheets, and several columns (user agent, target, details) carry
/// text an outsider can choose. Each cell must be valid RFC 4180 and must never start like a formula.
/// </summary>
public class AuditCsvExportTests
{
    [Theory]
    [InlineData("=HYPERLINK(\"http://x\")", "\"'=HYPERLINK(\"\"http://x\"\")\"")]
    [InlineData("+1", "'+1")]
    [InlineData("-2", "'-2")]
    [InlineData("@SUM(A1)", "'@SUM(A1)")]
    [InlineData("\tcmd", "'\tcmd")]
    [InlineData("\rcmd", "\"'\rcmd\"")]
    public void Formula_like_cells_are_neutralised(string input, string expected)
    {
        Assert.Equal(expected, AuditController.CsvCell(input));
    }

    [Theory]
    [InlineData(null, "")]
    [InlineData("", "")]
    [InlineData("plain", "plain")]
    [InlineData("a,b", "\"a,b\"")]
    [InlineData("say \"hi\"", "\"say \"\"hi\"\"\"")]
    [InlineData("line1\nline2", "\"line1\nline2\"")]
    public void Cells_are_quoted_per_rfc4180(string? input, string expected)
    {
        Assert.Equal(expected, AuditController.CsvCell(input));
    }
}
