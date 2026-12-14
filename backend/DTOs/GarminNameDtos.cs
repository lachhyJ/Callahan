namespace Callahan.Api.DTOs;

public record PendingGarminNameDto(int Id, string GarminActivityId, string? CurrentName, string Name, bool Manual);

public record SetGarminNameRequest(string? Name);

// Name is what Garmin has as far as Callahan knows; Pending is a rename still
// waiting to be pushed.
public record GarminNameStatusDto(string? Name, string? Pending);

public record GarminNameResultRequest(string Outcome, string Name, string? LiveName);

public record GarminNameBackfillDto(int Id, DateOnly Date, string? CurrentName, string Name, string? Opponent = null);
