namespace Callahan.Api.DTOs;

// Name/Kind nullable so a malformed sync payload gets a 400, not a binder error.
public record WatchBlockData(string? Name, string? Kind, int StartSeconds, int EndSeconds);

// PUT /api/activities/{id}/watch-data, sent by the Garmin sync.
// JoinedLapStarts: seconds (from the first lap's start) of laps the watch
// flagged as continuing the previous one; those laps are merged.
// HalfTimeLapStarts: on the same clock, laps that are half time.
public record WatchDataRequest(int SessionTypeId, List<WatchBlockData>? Blocks, List<int>? JoinedLapStarts = null,
    List<int>? HalfTimeLapStarts = null);

public record WatchBlockDto(string Name, string Kind, int StartSeconds, int EndSeconds);

public record WatchDataDto(int SessionTypeId, string SessionTypeName, List<WatchBlockDto> Blocks);
