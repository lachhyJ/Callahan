using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Callahan.Api.Services;

// The watch's step tables for Field 1 and Field 2: field-plans.json, kept
// beside the program document (not in this repo, like the document itself).
// Each plan records a fingerprint of the doc section it was written from, so a
// section edited without redoing the plan is reported as out of date. See
// docs/program-sync.md.
public static class FieldPlans
{
    public const string FileName = "field-plans.json";

    public sealed record Plan(string Key, string Fingerprint, JsonElement Steps);

    // Plans by key. Empty when the file is missing or unreadable: the watch
    // then says it has no plan rather than running a wrong one.
    public static IReadOnlyDictionary<string, Plan> Read(string markdownPath)
    {
        var empty = new Dictionary<string, Plan>();
        var dir = Path.GetDirectoryName(markdownPath);
        if (string.IsNullOrEmpty(dir)) return empty;
        var path = Path.Combine(dir, FileName);
        if (!File.Exists(path)) return empty;
        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(path));
            var plans = new Dictionary<string, Plan>();
            foreach (var p in doc.RootElement.GetProperty("plans").EnumerateArray())
            {
                var key = p.GetProperty("key").GetString();
                var steps = p.GetProperty("steps");
                if (key is null || steps.ValueKind != JsonValueKind.Array) continue;
                var fingerprint = p.TryGetProperty("fingerprint", out var f) ? f.GetString() ?? "" : "";
                plans[key] = new Plan(key, fingerprint, steps.Clone());
            }
            return plans;
        }
        catch (Exception e) when (e is JsonException or KeyNotFoundException or InvalidOperationException or IOException)
        {
            return empty;
        }
    }

    // Of a section body: trailing spaces and blank lines don't count, so a
    // re-save or reflowed spacing doesn't flag the plan. Mirrored by
    // scripts/field-plans/fingerprint.py.
    public static string Fingerprint(string body)
    {
        var lines = body.Split('\n').Select(l => l.TrimEnd()).Where(l => l.Length > 0);
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(string.Join('\n', lines)));
        return Convert.ToHexStringLower(hash)[..16];
    }
}
