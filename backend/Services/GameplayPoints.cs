using System.Text.Json;
using Callahan.Api.DTOs;

namespace Callahan.Api.Services;

// Points in a gameplay block, read from the lap presses. The watch's rule: the
// first lap is the line-up (rest), then point, rest, point. A half-time lap is
// neither, and the lap after it is a rest again. Pure.
public static class GameplayPoints
{
    // A press this close to a recorded one is the same press.
    private const int PressMatchSeconds = 2;
    // No point is this short: it is a press made to get back in step.
    public const int MinPointSeconds = 20;

    private sealed record Edits(List<int>? Add, List<int>? Remove);
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    // How many presses the hand corrections add and remove, for the Detail tab.
    public static (int Added, int Removed) CountEdits(string? editsJson)
    {
        if (string.IsNullOrWhiteSpace(editsJson)) return (0, 0);
        try
        {
            var edits = JsonSerializer.Deserialize<Edits>(editsJson, Json);
            return (edits?.Add?.Count ?? 0, edits?.Remove?.Count ?? 0);
        }
        catch (JsonException) { return (0, 0); }
    }

    // The stored corrections as two lists, for the editor to start from.
    public static (List<int> Add, List<int> Remove) ParseEdits(string? editsJson)
    {
        if (string.IsNullOrWhiteSpace(editsJson)) return ([], []);
        try
        {
            var edits = JsonSerializer.Deserialize<Edits>(editsJson, Json);
            return (edits?.Add?.ToList() ?? [], edits?.Remove?.ToList() ?? []);
        }
        catch (JsonException) { return ([], []); }
    }

    // What gets stored: null when there is nothing to correct.
    public static string? SerializeEdits(IEnumerable<int> add, IEnumerable<int> remove)
    {
        var a = add.Distinct().Order().ToList();
        var r = remove.Distinct().Order().ToList();
        return a.Count == 0 && r.Count == 0 ? null : JsonSerializer.Serialize(new Edits(a, r), Json);
    }

    public static List<int> ApplyEdits(IEnumerable<int> presses, string? editsJson)
    {
        Edits? edits = null;
        if (!string.IsNullOrWhiteSpace(editsJson))
        {
            try { edits = JsonSerializer.Deserialize<Edits>(editsJson, Json); }
            catch (JsonException) { }
        }
        var result = presses.ToList();
        // Each removal takes only the nearest press: a double press is two
        // within a second or two of each other.
        foreach (var r in edits?.Remove ?? [])
        {
            var near = result.Where(p => Math.Abs(p - r) <= PressMatchSeconds).OrderBy(p => Math.Abs(p - r)).ToList();
            if (near.Count > 0) result.Remove(near[0]);
        }
        return result.Concat(edits?.Add ?? []).Distinct().Order().ToList();
    }

    // presses and blockEnd are seconds from the activity's start; the track
    // counts from its first sample, `offset` seconds after that.
    public static GameplayAnalysisDto Build(
        IReadOnlyList<int> presses, int blockEnd, double offset,
        IReadOnlyList<TrackSample> track, IReadOnlyList<int?>? hr, IReadOnlyList<int>? halfTimeStarts = null)
    {
        var points = new List<GameplayPointDto>();
        var flags = new List<GameplayFlagDto>();
        var laps = new List<GameplayLapDto>();
        var inside = presses.Where(p => p < blockEnd).ToList();
        int restFrom = inside.Count > 0 ? inside[0] : blockEnd;

        bool restNext = true, secondHalf = false;

        for (int i = 0; i < inside.Count; i++)
        {
            int start = inside[i], end = i + 1 < inside.Count ? inside[i + 1] : blockEnd;
            var idx = Enumerable.Range(0, track.Count)
                .Where(k => track[k].T >= start + offset && track[k].T < end + offset).ToList();

            double metres = 0;
            foreach (var k in idx)
                if (k + 1 < track.Count && track[k + 1].T < end + offset)
                    metres += ClubSessionMetrics.Metres(track[k], track[k + 1]);
            var figures = ClubSessionMetrics.FromTrack(idx.Select(k => track[k]).ToList());
            var beats = hr is null ? [] : idx.Where(k => hr[k] is not null).Select(k => hr[k]!.Value).ToList();
            int? avgHr = beats.Count == 0 ? null : (int)Math.Round(beats.Average());

            bool halfTime = halfTimeStarts?.Any(h => Math.Abs(h - start) <= PressMatchSeconds) == true;
            var kind = halfTime ? "half" : restNext ? "rest" : end - start < MinPointSeconds ? "short" : "point";
            restNext = halfTime || !restNext;
            laps.Add(new GameplayLapDto(start, end - start, kind, Math.Round(metres), figures.HighSpeedDistanceM, avgHr));

            if (halfTime)
            {
                secondHalf = true;
                restFrom = end;
            }
            else if (kind == "rest")
            {
                // Two samples, so one GPS spike doesn't raise a flag.
                var fast = idx.Where(k => track[k].Spd >= ClubSessionMetrics.HighSpeedMps).ToList();
                if (fast.Count >= 2)
                    flags.Add(new GameplayFlagDto(
                        (int)Math.Round(track[fast[0]].T - offset),
                        Math.Round(fast.Max(k => track[k].Spd), 1)));
            }
            else if (kind == "point")
            {
                points.Add(new GameplayPointDto(
                    start, end - start, start - restFrom, Math.Round(metres), figures.HighSpeedDistanceM, avgHr)
                    { SecondHalf = secondHalf });
                restFrom = end;
            }
        }
        return new GameplayAnalysisDto(points, flags, laps);
    }
}
