namespace Callahan.Api.Services;

// The session types the code treats specially, matched by name: their ids are
// only fixed by the seed in AppDbContext, and these must stay equal to it.
public static class SessionTypeNames
{
    // The one type with sub rotations, so the only one that gets on/off-field
    // lap classification.
    public const string Game = "Game";
    public const string ClubTraining = "Club Training";
}
