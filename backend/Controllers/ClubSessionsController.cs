using System.Text.Json;
using Callahan.Api.Data;
using Callahan.Api.DTOs;
using Callahan.Api.Models;
using Callahan.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Callahan.Api.Controllers;

// Club Training sessions: any Ultimate activity carrying the Club Training tag
// (primary or extra), newest first. The stream and gameplay-analysis routes
// below also serve Games: the analysis belongs to a recording's watch blocks,
// not to what kind of session it was tagged as.
[ApiController]
[Authorize]
[Route("api/club-sessions")]
public class ClubSessionsController : ControllerBase
{
    private const string ClubTrainingName = "Club Training";
    private const string GameName = "Game";
    private const int MaxNotesLength = 4000;
    private const int MaxCheckedFlags = 200;
    private const int MaxPressEdits = 200;
    private const int MaxPressSecond = 172800;
    private const int MaxFlagKeyLength = 40;
    private const int MaxVerdicts = 200;
    private static readonly string[] VerdictTypes = ["add", "drop", "move"];
    private static readonly string[] VerdictWhys = ["doubled", "late", "missing", "end"];
    private static readonly string[] VerdictValues = ["accepted", "dismissed"];

    // Club sessions only count from this date (set 2026-11-23: from the Wednesday
    // session just gone). Earlier Club Training activities keep their tag but are
    // not listed, compared or linked to a session page.
    internal static readonly DateOnly CountFrom = new(2026, 11, 18);

    // A shorter watch block is a mis-press: kept in the data, left off the page.
    private const int MinBlockSeconds = 30;

    private readonly AppDbContext _db;

    public ClubSessionsController(AppDbContext db)
    {
        _db = db;
    }

    private IQueryable<Activity> ClubQuery() => _db.Activities.AsNoTracking()
        .Where(a => a.Type == ActivityType.Ultimate && a.Date >= CountFrom
            && a.SessionTags.Any(t => t.SessionType.Name == ClubTrainingName));

    // Activities whose gameplay blocks can be analysed: club sessions (from any
    // date) and games.
    private IQueryable<Activity> GameplayQuery() => _db.Activities.AsNoTracking()
        .Where(a => a.Type == ActivityType.Ultimate
            && a.SessionTags.Any(t => t.SessionType.Name == ClubTrainingName || t.SessionType.Name == GameName));

    [HttpGet]
    public async Task<ActionResult<List<ClubSessionDto>>> GetAll()
    {
        var rows = await ClubQuery()
            .OrderByDescending(a => a.Date).ThenByDescending(a => a.StartTimeLocal)
            .Select(a => new { Activity = a, a.Track!.SamplesJson })
            .ToListAsync();
        return Ok(rows.Select(r => ToDto(r.Activity, r.SamplesJson)).ToList());
    }

    [HttpGet("{id}")]
    public async Task<ActionResult<ClubSessionDto>> Get(int id)
    {
        var row = await ClubQuery().Where(a => a.Id == id)
            .Select(a => new { Activity = a, a.Track!.SamplesJson })
            .FirstOrDefaultAsync();
        return row is null ? NotFound() : Ok(ToDto(row.Activity, row.SamplesJson));
    }

    // The per-sample stream behind the session chart. Its own route so the list
    // and summary reads never load the track blob for it. 204 when the session
    // has no decodable track (nothing to draw).
    [HttpGet("{id}/stream")]
    public async Task<ActionResult<ClubSessionStreamDto>> GetStream(int id)
    {
        var row = await GameplayQuery().Where(a => a.Id == id)
            .Select(a => new
            {
                Json = (string?)a.Track!.SamplesJson,
                Start = (long?)a.Track.StartEpochMs,
                IsGame = a.SessionTags.Any(t => t.SessionType.Name == GameName),
            })
            .FirstOrDefaultAsync();
        if (row is null) return NotFound();
        if (row.Json is null || row.Start is null) return NoContent();

        TrackSamplesDto? s;
        try { s = JsonSerializer.Deserialize<TrackSamplesDto>(row.Json, ActivitiesController.TrackJson); }
        catch (JsonException) { return NoContent(); }
        if (s?.T is not { Count: > 1 } || s.Spd is null || s.Spd.Count != s.T.Count) return NoContent();

        var t = s.T.Select(x => (int)Math.Round(x)).ToList();
        // A length mismatch means a malformed write; drop HR rather than misalign it.
        var hr = s.Hr is not null && s.Hr.Count == t.Count && s.Hr.Any(h => h is not null) ? s.Hr : null;

        var laps = await _db.ActivityLaps.AsNoTracking()
            .Where(l => l.ActivityId == id && l.StartTimeGmt != null)
            .ToListAsync();
        // Filtered in memory: SQLite can't compare the decimal column server-side.
        laps = laps.Where(l => (l.DurationSeconds ?? 0m) > 0m).OrderBy(l => l.StartTimeGmt).ToList();
        var epoch = DateTimeOffset.FromUnixTimeMilliseconds(row.Start.Value).UtcDateTime;
        int span = t[^1];
        List<ClubSessionLapDto> lapDtos = laps.Count < 2 ? [] : laps
            .Select(l =>
            {
                double start = (DateTime.SpecifyKind(l.StartTimeGmt!.Value, DateTimeKind.Utc) - epoch).TotalSeconds;
                double end = start + (double)l.DurationSeconds!.Value;
                return new ClubSessionLapDto(l.LapIndex,
                    (int)Math.Round(Math.Clamp(start, 0, span)),
                    (int)Math.Round(Math.Clamp(end, 0, span)));
            })
            .Where(l => l.EndSec > l.StartSec)
            .ToList();

        var watchBlocks = await _db.WatchBlocks.AsNoTracking()
            .Where(b => b.WatchSession!.ActivityId == id)
            .OrderBy(b => b.Index)
            .ToListAsync();

        var analyses = await _db.GameplayAnalyses.AsNoTracking()
            .Where(g => g.ActivityId == id)
            .ToListAsync();
        var track = ActivitiesController.TryDecodeTrack(row.Json) ?? [];

        return Ok(new ClubSessionStreamDto(t, s.Spd, hr, lapDtos, ToBlockDtos(watchBlocks, laps, epoch, s, hr, analyses, track, row.IsGame)));
    }

    // Opt a gameplay block in to (or out of) point analysis. Opting out keeps
    // any press corrections. Games start opted in; club sessions start out.
    [HttpPut("{id}/analysis")]
    public async Task<IActionResult> PutAnalysis(int id, GameplayAnalysisRequest request)
    {
        var row = await RowFor(id, request.BlockStartSeconds);
        if (row is null) return NotFound();
        row.Enabled = request.Enabled;
        await _db.SaveChangesAsync();
        return NoContent();
    }

    // The player's own account of what happened in the block.
    [HttpPut("{id}/analysis/notes")]
    public async Task<IActionResult> PutAnalysisNotes(int id, GameplayNotesRequest request)
    {
        var notes = request.Notes?.Trim();
        if (notes?.Length > MaxNotesLength) return BadRequest(new { error = $"Notes are limited to {MaxNotesLength} characters." });
        var row = await RowFor(id, request.BlockStartSeconds);
        if (row is null) return NotFound();
        row.Notes = string.IsNullOrEmpty(notes) ? null : notes;
        await _db.SaveChangesAsync();
        return NoContent();
    }

    // Replaces the player's hand corrections to the lap presses: seconds from the
    // activity's start, presses to add and recorded presses to drop. Sending
    // two empty lists goes back to the laps as recorded.
    [HttpPut("{id}/analysis/edits")]
    public async Task<IActionResult> PutAnalysisEdits(int id, GameplayEditsRequest request)
    {
        if (request.Add.Count > MaxPressEdits || request.Remove.Count > MaxPressEdits
            || request.Add.Concat(request.Remove).Any(s => s < 0 || s > MaxPressSecond))
            return BadRequest(new { error = "Invalid press edits." });
        var row = await RowFor(id, request.BlockStartSeconds);
        if (row is null) return NotFound();
        row.PressEditsJson = GameplayPoints.SerializeEdits(request.Add, request.Remove);
        await _db.SaveChangesAsync();
        return NoContent();
    }

    // Replaces the set of flags marked checked. Keys are made by the screen.
    [HttpPut("{id}/analysis/checked")]
    public async Task<IActionResult> PutAnalysisChecked(int id, GameplayCheckedRequest request)
    {
        var keys = request.Flags.Distinct().ToList();
        if (keys.Count > MaxCheckedFlags || keys.Any(k => string.IsNullOrWhiteSpace(k) || k.Length > MaxFlagKeyLength))
            return BadRequest(new { error = "Invalid flag keys." });
        var row = await RowFor(id, request.BlockStartSeconds);
        if (row is null) return NotFound();
        row.CheckedFlagsJson = keys.Count == 0 ? null : JsonSerializer.Serialize(keys);
        await _db.SaveChangesAsync();
        return NoContent();
    }

    // Replaces what the player did with the suggested presses (accepted or
    // dismissed). One verdict per suggestion key; the last one sent wins.
    [HttpPut("{id}/analysis/suggestions")]
    public async Task<IActionResult> PutAnalysisSuggestions(int id, GameplaySuggestionsRequest request)
    {
        var verdicts = request.Verdicts.GroupBy(v => v.Key).Select(g => g.Last()).ToList();
        if (verdicts.Count > MaxVerdicts || verdicts.Any(v =>
                string.IsNullOrWhiteSpace(v.Key) || v.Key.Length > MaxFlagKeyLength
                || !VerdictTypes.Contains(v.Type) || !VerdictWhys.Contains(v.Why) || !VerdictValues.Contains(v.Verdict)
                || v.Sec < 0 || v.Sec > MaxPressSecond || v.From is < 0 or > MaxPressSecond))
            return BadRequest(new { error = "Invalid suggestion verdicts." });
        var row = await RowFor(id, request.BlockStartSeconds);
        if (row is null) return NotFound();
        row.SuggestionVerdictsJson = verdicts.Count == 0 ? null : JsonSerializer.Serialize(verdicts, JsonSerializerOptions.Web);
        await _db.SaveChangesAsync();
        return NoContent();
    }

    // The analysis row for one gameplay block, added (tracked) when it has none
    // yet; null when the activity can't be analysed or has no such block.
    private async Task<GameplayAnalysis?> RowFor(int id, int blockStartSeconds)
    {
        var activity = await GameplayQuery().Where(a => a.Id == id)
            .Select(a => new { IsGame = a.SessionTags.Any(t => t.SessionType.Name == GameName) })
            .FirstOrDefaultAsync();
        if (activity is null) return null;
        if (!await _db.WatchBlocks.AnyAsync(b => b.WatchSession!.ActivityId == id
                && b.Kind == "gameplay" && b.StartSeconds == blockStartSeconds))
            return null;

        var row = await _db.GameplayAnalyses.FirstOrDefaultAsync(
            g => g.ActivityId == id && g.BlockStartSeconds == blockStartSeconds);
        if (row is null)
            _db.GameplayAnalyses.Add(row = new GameplayAnalysis
            {
                ActivityId = id,
                BlockStartSeconds = blockStartSeconds,
                Enabled = activity.IsGame,
            });
        return row;
    }

    private static IReadOnlyList<string> ParseChecked(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return [];
        try { return JsonSerializer.Deserialize<List<string>>(json) ?? []; }
        catch (JsonException) { return []; }
    }

    private static IReadOnlyList<SuggestionVerdictDto> ParseVerdicts(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return [];
        try { return JsonSerializer.Deserialize<List<SuggestionVerdictDto>>(json, JsonSerializerOptions.Web) ?? []; }
        catch (JsonException) { return []; }
    }

    // Block times count from the activity's start (the first lap's), while the
    // stream counts from the first GPS sample, which can be a few seconds later.
    private static List<ClubSessionBlockDto> ToBlockDtos(
        List<WatchBlock> blocks, List<ActivityLap> laps, DateTime epoch, TrackSamplesDto s, IReadOnlyList<int?>? hr,
        List<GameplayAnalysis> analyses, IReadOnlyList<TrackSample> track, bool isGame)
    {
        if (blocks.Count == 0) return [];
        double SinceEpoch(ActivityLap l) => (DateTime.SpecifyKind(l.StartTimeGmt!.Value, DateTimeKind.Utc) - epoch).TotalSeconds;
        double offset = laps.Count == 0 ? 0 : SinceEpoch(laps[0]);
        double span = s.T[^1];

        GameplayAnalysisDto? Analyse(WatchBlock b)
        {
            var row = analyses.FirstOrDefault(g => g.BlockStartSeconds == b.StartSeconds);
            // A game is analysed unless switched off; a club block only once opted in.
            if (b.Kind != "gameplay" || !(row?.Enabled ?? isGame) || laps.Count == 0 || track.Count != s.T.Count) return null;
            var presses = laps
                .Select(l => (int)Math.Round(SinceEpoch(l) - offset))
                .Where(p => p >= b.StartSeconds - 2 && p < b.EndSeconds - 2)
                .ToList();
            var (added, removed) = GameplayPoints.CountEdits(row?.PressEditsJson);
            var (addList, removeList) = GameplayPoints.ParseEdits(row?.PressEditsJson);
            return GameplayPoints.Build(
                GameplayPoints.ApplyEdits(presses, row?.PressEditsJson), b.EndSeconds, offset, track, hr, b.HalfTimeStarts)
                with
                {
                    EditsAdded = added, EditsRemoved = removed,
                    RecordedPresses = presses, AddedPresses = addList, RemovedPresses = removeList,
                    BlockEndSec = b.EndSeconds, HalfTimeStarts = b.HalfTimeStarts,
                    Notes = row?.Notes, CheckedFlags = ParseChecked(row?.CheckedFlagsJson),
                    SuggestionVerdicts = ParseVerdicts(row?.SuggestionVerdictsJson),
                };
        }

        var result = new List<ClubSessionBlockDto>();
        foreach (var b in blocks.Where(b => b.EndSeconds - b.StartSeconds >= MinBlockSeconds))
        {
            double from = b.StartSeconds + offset, to = b.EndSeconds + offset;
            int startSec = (int)Math.Round(Math.Clamp(from, 0, span));
            int endSec = (int)Math.Round(Math.Clamp(to, 0, span));
            if (endSec <= startSec) continue;

            var inside = Enumerable.Range(0, s.T.Count).Where(i => s.T[i] >= from && s.T[i] < to).ToList();
            var figures = ClubSessionMetrics.FromTrack(inside.Select(i => new TrackSample(s.T[i], 0, 0, s.Spd[i])).ToList());
            var beats = hr is null ? [] : inside.Where(i => hr[i] is not null).Select(i => hr[i]!.Value).ToList();
            // A lap belongs to the block its midpoint falls in, so rounding at
            // the edges can't count one twice.
            var distances = laps
                .Where(l =>
                {
                    double mid = SinceEpoch(l) + (double)l.DurationSeconds!.Value / 2;
                    return l.DistanceM is not null && mid >= from && mid < to;
                })
                .Select(l => (double)l.DistanceM!.Value)
                .ToList();

            result.Add(new ClubSessionBlockDto(
                b.Name, b.Kind, startSec, endSec, b.EndSeconds - b.StartSeconds,
                distances.Count == 0 ? null : distances.Sum(),
                figures.HighSpeedDistanceM,
                beats.Count == 0 ? null : (int)Math.Round(beats.Average()))
            {
                BlockStartSeconds = b.StartSeconds,
                Analysis = Analyse(b),
            });
        }
        return result;
    }

    private static ClubSessionDto ToDto(Activity a, string? samplesJson)
    {
        var raw = ClubSessionMetrics.ParseRaw(a.RawJson);
        ClubSessionMetrics.TrackFigures? track = null;
        if (samplesJson is not null && ActivitiesController.TryDecodeTrack(samplesJson) is { Count: > 0 } samples)
            track = ClubSessionMetrics.FromTrack(samples);
        return new ClubSessionDto(
            a.Id, a.Date, a.StartTimeLocal, a.DurationSeconds, a.Notes, a.DistanceKm, a.Calories, a.AvgHeartRate,
            raw.MaxHeartRate, a.ActivityTrainingLoad, a.AerobicTrainingEffect, a.AnaerobicTrainingEffect,
            a.TrainingEffectLabel, raw.ZoneSeconds,
            track is null ? null : (decimal)track.HighSpeedDistanceM, track?.SprintCount, a.GarminNamePending,
            raw.MovingSeconds, raw.ModerateIntensityMinutes, raw.VigorousIntensityMinutes,
            raw.SweatLossMl, raw.BodyBatteryChange);
    }
}
