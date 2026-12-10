using System.Text.Json;
using Callahan.Api.Data;
using Callahan.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace Callahan.Api.Services;

public record WatchBuildRecord(string Build, DateTime SeenUtc);

// The build stamp the watch app last reported, as one AppSettings row. The app
// sends it with its field-plan download, which happens each time it opens.
public static class WatchBuildStore
{
    public const string SettingKey = "watch-build";
    public const string Header = "X-Callahan-Watch-Build";
    private const int MaxLength = 40;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public static async Task<WatchBuildRecord?> GetAsync(AppDbContext db)
    {
        var row = await db.AppSettings.AsNoTracking().FirstOrDefaultAsync(s => s.Key == SettingKey);
        if (row is null) return null;
        try
        {
            return JsonSerializer.Deserialize<WatchBuildRecord>(row.Value, Json);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    public static async Task RecordAsync(AppDbContext db, string build, DateTime nowUtc)
    {
        if (string.IsNullOrWhiteSpace(build) || build.Length > MaxLength) return;
        var value = JsonSerializer.Serialize(new WatchBuildRecord(build, nowUtc), Json);
        var row = await db.AppSettings.FirstOrDefaultAsync(s => s.Key == SettingKey);
        if (row is null) db.AppSettings.Add(new AppSetting { Key = SettingKey, Value = value });
        else row.Value = value;
        await db.SaveChangesAsync();
    }
}
