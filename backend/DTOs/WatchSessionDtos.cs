namespace Callahan.Api.DTOs;

// Name/Kind nullable so a malformed sync payload gets a 400, not a binder error.
public record WatchBlockData(string? Name, string? Kind, int StartSeconds, int EndSeconds);

// PUT /api/activities/{id}/watch-data, sent by the Garmin sync.
public record WatchDataRequest(int SessionTypeId, List<WatchBlockData>? Blocks);

public record WatchBlockDto(string Name, string Kind, int StartSeconds, int EndSeconds);

public record WatchDataDto(int SessionTypeId, string SessionTypeName, List<WatchBlockDto> Blocks);
