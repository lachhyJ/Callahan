namespace Callahan.Api.DTOs;

// Client is optional: "watch" mints the long-lived Garmin data-field token and
// records it for expiry tracking (see WatchTokenStore). Anything else is a
// normal session token.
public record LoginRequest(string Username, string Password, string? Client = null);
