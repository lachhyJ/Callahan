using System.Text.Json;
using Callahan.Api.Controllers;
using Callahan.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;

namespace Callahan.Api.Tests;

public class FieldPlanTests : IDisposable
{
    private const string Doc = """
        ### Field 1 — Speed

        | Block | Prescription |
        |---|---|
        | 10m | 3 |

        ### Field 2 — Repeat Effort

        | Block | Prescription |
        |---|---|
        | Repeat | 3 x 6 |
        """;

    private readonly string _dir = Directory.CreateTempSubdirectory("field-plans").FullName;
    private string DocPath => Path.Combine(_dir, "program.md");

    public FieldPlanTests() => File.WriteAllText(DocPath, Doc);

    public void Dispose() => Directory.Delete(_dir, true);

    private ProgramController Controller() => new(new ConfigurationBuilder()
        .AddInMemoryCollection(new Dictionary<string, string?> { ["ProgramDoc:MarkdownPath"] = DocPath })
        .Build());

    private void WritePlans(string fingerprint) => File.WriteAllText(Path.Combine(_dir, FieldPlans.FileName),
        $$"""{"plans":[{"key":"field-1","fingerprint":"{{fingerprint}}","steps":[{"name":"10m","count":3}]}]}""");

    private static JsonElement Body(IActionResult result) =>
        JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value);

    // The expected value is what scripts/field-plans/fingerprint.py prints for
    // the same text, so the two stay in step.
    [Fact]
    public void FingerprintIgnoresBlankLinesAndTrailingSpaces()
    {
        Assert.Equal("9e34beaf63f7a4e7", FieldPlans.Fingerprint("\na  \n\nb — c\n"));
        Assert.Equal("9e34beaf63f7a4e7", FieldPlans.Fingerprint("a\nb — c"));
        Assert.NotEqual("9e34beaf63f7a4e7", FieldPlans.Fingerprint("a\nb — d"));
    }

    [Fact]
    public void APlanMatchingItsSectionIsCurrentAndServed()
    {
        WritePlans(FieldPlans.Fingerprint("| Block | Prescription |\n|---|---|\n| 10m | 3 |"));

        var plan = Assert.Single(Body(Controller().GetFieldPlans()).GetProperty("plans").EnumerateArray());
        Assert.Equal("field-1", plan.GetProperty("key").GetString());
        Assert.False(plan.GetProperty("outOfDate").GetBoolean());
        Assert.Equal(3, plan.GetProperty("steps")[0].GetProperty("count").GetInt32());

        var sessions = Body(Controller().GetFieldSessions()).GetProperty("sessions");
        Assert.Equal("current", sessions[0].GetProperty("watchPlan").GetString());
        Assert.Equal("missing", sessions[1].GetProperty("watchPlan").GetString());
    }

    [Fact]
    public void AnEditedSectionMarksThePlanOutOfDate()
    {
        WritePlans("0000000000000000");

        var plan = Assert.Single(Body(Controller().GetFieldPlans()).GetProperty("plans").EnumerateArray());
        Assert.True(plan.GetProperty("outOfDate").GetBoolean());
        var sessions = Body(Controller().GetFieldSessions()).GetProperty("sessions");
        Assert.Equal("outOfDate", sessions[0].GetProperty("watchPlan").GetString());
    }

    [Theory]
    [InlineData(null)]
    [InlineData("not json")]
    [InlineData("{}")]
    public void NoReadablePlanFileMeansNoPlans(string? content)
    {
        if (content is not null) File.WriteAllText(Path.Combine(_dir, FieldPlans.FileName), content);

        Assert.Empty(Body(Controller().GetFieldPlans()).GetProperty("plans").EnumerateArray());
    }
}
