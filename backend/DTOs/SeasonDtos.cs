namespace Callahan.Api.DTOs;

public record SeasonDto(
    int Id,
    string Name,
    DateOnly StartDate,
    DateOnly EndDate,
    int? TargetTournamentId,
    string? TargetTournamentName,
    int TournamentCount,
    string? ClubName = null);

public record CreateSeasonRequest(string Name, DateOnly StartDate, DateOnly EndDate, int? TargetTournamentId, string? ClubName = null);

public record UpdateSeasonRequest(string Name, DateOnly StartDate, DateOnly EndDate, int? TargetTournamentId, string? ClubName = null);

public record AttachTournamentsResponse(int Attached);
