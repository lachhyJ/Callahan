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
// (primary or extra), newest first.
[ApiController]
[Authorize]
[Route("api/club-sessions")]
public class ClubSessionsController : ControllerBase
{
    private const string ClubTrainingName = "Club Training";

    // Club sessions only count from this date (set 2026-11-23: from the Wednesday
    // session just gone). Earlier Club Training activities keep their tag but are
    // not listed, compared or linked to a session page.
    internal static readonly DateOnly CountFrom = new(2026, 11, 18);

    private readonly AppDbContext _db;

    public ClubSessionsController(AppDbContext db)
    {
        _db = db;
    }

    private IQueryable<Activity> ClubQuery() => _db.Activities.AsNoTracking()
        .Where(a => a.Type == ActivityType.Ultimate && a.Date >= CountFrom
            && a.SessionTags.Any(t => t.SessionType.Name == ClubTrainingName));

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
        var row = await ClubQuery().Where(a => a.Id == id)
            .Select(a => new { Json = (string?)a.Track!.SamplesJson, Start = (long?)a.Track.StartEpochMs })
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

        return Ok(new ClubSessionStreamDto(t, s.Spd, hr, lapDtos));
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
