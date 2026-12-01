namespace Callahan.Api.Models;

public class ActivitySessionType
{
    public int Id { get; set; }
    public required string Name { get; set; }
    public ActivityType ActivityType { get; set; }
    public int SortOrder { get; set; }

    // Training family, independent of ActivityType. Field-family types are
    // cross-type - offered in the classify picker for both Running and Ultimate
    // activities (see ActivitiesController.UpdateSessionTypes). Defaults to Run
    // so a new Running type added later doesn't need to remember to set it.
    public SessionTypeFamily Family { get; set; } = SessionTypeFamily.Run;

    // The name Callahan gives a Garmin activity once this type is set on it
    // (see GarminActivityNamer). May hold `{club}` (the covering season's
    // ClubName) and `{city}` (Garmin's locationName). Null means never rename:
    // games are named by hand with the opponent, which Callahan doesn't know.
    public string? GarminName { get; set; }

    // The same, used when this type is an extra tag after another ("Field 1 +
    // Throws" for Solo, whose own GarminName is "Throws Solo"). Null means use
    // GarminName.
    public string? GarminExtraName { get; set; }
}
