using Admin.Api.Controllers;
using Admin.Api.Models;
using Admin.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.RateLimiting;
using Xunit;

namespace Admin.Api.Tests;

/// <summary>
/// Family spam reports feed call blocking on every phone in a family, so input validation,
/// the match key and what one member can see about another are the parts that matter.
/// </summary>
public class FamilySpamReportServiceTests
{
    [Theory]
    [InlineData("+91 98765 43210", "+919876543210", "9876543210")]
    [InlineData("098765-43210", "09876543210", "9876543210")]
    [InlineData("9876543210", "9876543210", "9876543210")]
    [InlineData("(022) 2345.6789", "02223456789", "2223456789")]
    [InlineData("121", "121", "121")]
    [InlineData("+92 300 1234567", "+923001234567", "3001234567")]
    public void Normalizes_numbers_and_keys_on_last_ten_digits(string input, string phone, string key)
    {
        Assert.True(FamilySpamReportService.TryNormalizePhone(input, out var p, out var k));
        Assert.Equal(phone, p);
        Assert.Equal(key, k);
    }

    [Fact]
    public void Same_number_in_different_formats_shares_a_key()
    {
        FamilySpamReportService.TryNormalizePhone("+91 98765 43210", out _, out var a);
        FamilySpamReportService.TryNormalizePhone("09876543210", out _, out var b);
        Assert.Equal(a, b);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("12")]                       // too short
    [InlineData("123456789012345678901")]    // 21 digits
    [InlineData("98765abc10")]               // letters are rejected, not stripped
    [InlineData("+91 98765 43210; DROP")]
    [InlineData("{\"$ne\": null}")]          // query-operator injection attempt
    [InlineData("++919876543210")]
    [InlineData("98765\n43210")]           // control characters inside
    public void Rejects_invalid_numbers(string? input)
        => Assert.False(FamilySpamReportService.TryNormalizePhone(input, out _, out _));

    [Fact]
    public void Validate_accepts_known_categories_only()
    {
        Assert.Null(FamilySpamReportService.Validate(new FamSpamReportRequest("+919876543210", "Scam / Fraud", null)));
        Assert.NotNull(FamilySpamReportService.Validate(new FamSpamReportRequest("+919876543210", "scam", null)));
        Assert.NotNull(FamilySpamReportService.Validate(new FamSpamReportRequest("+919876543210", "<script>", null)));
        Assert.NotNull(FamilySpamReportService.Validate(null));
    }

    [Fact]
    public void Validate_limits_note_length()
    {
        var ok = new string('a', FamilySpamReportService.MaxNoteLength);
        Assert.Null(FamilySpamReportService.Validate(new FamSpamReportRequest("9876543210", "Other", ok)));
        Assert.NotNull(FamilySpamReportService.Validate(new FamSpamReportRequest("9876543210", "Other", ok + "a")));
    }

    [Fact]
    public void Categories_match_the_mobile_app_report_sheet()
    {
        Assert.Equal(
            new[] { "Harassment", "Loan / Credit", "Other", "Robocall", "Scam / Fraud", "Telemarketer" },
            FamilySpamReportService.Categories.OrderBy(c => c, StringComparer.Ordinal).ToArray());
    }

    [Fact]
    public void Repeat_reports_bump_one_reporter_and_new_members_add_reporters()
    {
        var t0 = new DateTime(2026, 12, 1, 10, 0, 0, DateTimeKind.Utc);
        var report = new FamSpamReport { FamilyId = "fam-1", NumberKey = "9876543210", PhoneNumber = "+919876543210" };

        FamilySpamReportService.ApplyReport(report, "user-a", "Telemarketer", null, t0);
        FamilySpamReportService.ApplyReport(report, "user-a", "Scam / Fraud", "asked for OTP", t0.AddMinutes(5));
        FamilySpamReportService.ApplyReport(report, "user-b", "Robocall", null, t0.AddMinutes(10));

        Assert.Equal(2, report.Reporters.Count);
        var a = report.Reporters.Single(r => r.UserId == "user-a");
        Assert.Equal(2, a.Count);
        Assert.Equal("Scam / Fraud", a.Category);
        Assert.Equal("asked for OTP", a.Note);
        Assert.Equal(t0.AddMinutes(10), report.LastReportedAt);
    }

    [Fact]
    public void Dto_never_reveals_other_members_ids()
    {
        var t0 = new DateTime(2026, 12, 1, 10, 0, 0, DateTimeKind.Utc);
        var report = new FamSpamReport { FamilyId = "fam-1", NumberKey = "9876543210", PhoneNumber = "+919876543210" };
        FamilySpamReportService.ApplyReport(report, "user-a", "Telemarketer", null, t0);
        FamilySpamReportService.ApplyReport(report, "user-b", "Scam / Fraud", null, t0.AddMinutes(1));

        var forA = FamilySpamReportService.ToDto(report, "user-a");
        var forC = FamilySpamReportService.ToDto(report, "user-c");

        Assert.True(forA.ReportedByMe);
        Assert.False(forC.ReportedByMe);
        Assert.Equal(2, forA.ReporterCount);
        Assert.Equal(2, forA.Count);
        Assert.Equal("Scam / Fraud", forA.Category); // most recent report wins
        Assert.DoesNotContain(typeof(FamSpamReportDto).GetProperties(), p => p.Name.Contains("User", StringComparison.OrdinalIgnoreCase));
        Assert.DoesNotContain(typeof(FamSpamReportDto).GetProperties(), p => p.Name.Contains("Family", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void Clients_cannot_choose_the_family()
    {
        // The family comes from the JWT user server-side; the request must not carry one (IDOR guard).
        Assert.DoesNotContain(typeof(FamSpamReportRequest).GetProperties(), p => p.Name.Contains("Family", StringComparison.OrdinalIgnoreCase));
        Assert.DoesNotContain(typeof(FamSpamReportRequest).GetProperties(), p => p.Name.Contains("User", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public void Controller_requires_auth_and_is_rate_limited()
    {
        var type = typeof(FamilySpamReportsController);
        Assert.Single(type.GetCustomAttributes(typeof(AuthorizeAttribute), inherit: true));
        Assert.Empty(type.GetMethods().SelectMany(m => m.GetCustomAttributes(typeof(AllowAnonymousAttribute), true)));
        var limit = Assert.Single(type.GetCustomAttributes(typeof(EnableRateLimitingAttribute), true));
        Assert.Equal("family-spam-report", ((EnableRateLimitingAttribute)limit).PolicyName);
    }
}
