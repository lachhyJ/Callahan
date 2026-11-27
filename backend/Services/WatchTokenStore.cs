using System.Text.Json;
using Callahan.Api.Data;
using Callahan.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Callahan.Api.Services;

public record WatchTokenRecord(string Jti, DateTime ExpiresUtc);

// What the server knows about the Garmin data field's baked-in token, as one
// AppSettings row. Two facts, both learned from the token itself rather than from
// anything the athlete reports: the newest token the bake script minted
// (Minted), and the one the watch was last seen polling with (Installed).
// Installed is what makes the Dashboard banner honest: the file being built
// proves nothing about the watch, only a poll carrying the new token does.
public record WatchTokenState(
    WatchTokenRecord? Minted,
    WatchTokenRecord? Installed,
    DateOnly? LastPushDate);

public record WatchTokenStatus(string State, DateTime? ExpiresUtc, int? DaysLeft);

public static class WatchTokenStore
{
    public const string SettingKey = "watch-token";
    public const string ClientClaim = "client";
    public const string WatchClient = "watch";
    public const int WarnDays = 5;

    // The watch polls every couple of seconds during an activity; once a token
    // has been recorded there is nothing new to write until a different one
    // shows up. Process-local on purpose: a restart costs one redundant write.
    private static string? _lastRecordedJti;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public static async Task<WatchTokenState> GetAsync(AppDbContext db)
    {
        var row = await db.AppSettings.AsNoTracking().FirstOrDefaultAsync(s => s.Key == SettingKey);
        if (row is null) return new WatchTokenState(null, null, null);
        try
        {
            return JsonSerializer.Deserialize<WatchTokenState>(row.Value, Json)
                ?? new WatchTokenState(null, null, null);
        }
        catch (JsonException)
        {
            return new WatchTokenState(null, null, null);
        }
    }

    public static async Task SaveAsync(AppDbContext db, WatchTokenState state)
    {
        var value = JsonSerializer.Serialize(state, Json);
        var row = await db.AppSettings.FirstOrDefaultAsync(s => s.Key == SettingKey);
        if (row is null) db.AppSettings.Add(new AppSetting { Key = SettingKey, Value = value });
        else row.Value = value;
        await db.SaveChangesAsync();
    }

    public static async Task RecordMintedAsync(AppDbContext db, WatchTokenRecord minted)
    {
        var state = await GetAsync(db);
        await SaveAsync(db, state with { Minted = minted });
    }

    // Called for every validated watch-client token (i.e. every poll).
    public static async Task RecordSeenAsync(AppDbContext db, WatchTokenRecord seen)
    {
        if (_lastRecordedJti == seen.Jti) return;
        var state = await GetAsync(db);
        if (state.Installed?.Jti != seen.Jti) await SaveAsync(db, state with { Installed = seen });
        _lastRecordedJti = seen.Jti;
    }

    public static async Task MarkPushedAsync(AppDbContext db, DateOnly today)
    {
        var state = await GetAsync(db);
        await SaveAsync(db, state with { LastPushDate = today });
    }

    // States, in the order they win:
    //   awaiting-watch  a newer token was minted than the one the watch has used.
    //                   Stays until a poll carries it, so the banner can't clear
    //                   on the strength of a build the watch never received.
    //   expired         the token the watch last used is past its expiry.
    //   expiring        inside WarnDays.
    //   ok              nothing to do.
    //   untracked       nothing recorded yet (first deploy, or a pre-tracking build).
    public static WatchTokenStatus Compute(WatchTokenState state, DateTime nowUtc)
    {
        var minted = state.Minted;
        var installed = state.Installed;

        if (minted is not null && minted.Jti != installed?.Jti
            && (installed is null || minted.ExpiresUtc > installed.ExpiresUtc))
        {
            return new WatchTokenStatus("awaiting-watch", minted.ExpiresUtc, DaysLeft(minted.ExpiresUtc, nowUtc));
        }

        if (installed is null) return new WatchTokenStatus("untracked", null, null);

        var days = DaysLeft(installed.ExpiresUtc, nowUtc);
        var stateName = installed.ExpiresUtc <= nowUtc ? "expired" : days <= WarnDays ? "expiring" : "ok";
        return new WatchTokenStatus(stateName, installed.ExpiresUtc, days);
    }

    private static int DaysLeft(DateTime expiresUtc, DateTime nowUtc) =>
        (int)Math.Ceiling((expiresUtc - nowUtc).TotalDays);
}
