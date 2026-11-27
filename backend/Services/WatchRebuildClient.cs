using System.Net;
using System.Text.Json;

namespace Callahan.Api.Services;

public class WatchRebuildException(string message, bool conflict = false) : Exception(message)
{
    public bool Conflict { get; } = conflict;
}

// Asks the watch-rebuild-trigger sidecar (scripts/watch-rebuild) to start the
// "rebuild the watch token" Claude Code thread on the MacBook. No payload: the
// prompt is fixed on the Mac side, so nothing a web request says can reach it.
public class WatchRebuildClient(HttpClient http, IConfiguration config, ILogger<WatchRebuildClient> logger)
{
    public async Task StartAsync(CancellationToken ct)
    {
        var baseUrl = config["WatchRebuild:TriggerBaseUrl"];
        if (string.IsNullOrWhiteSpace(baseUrl))
        {
            throw new WatchRebuildException("Remote rebuild isn't set up on this server.");
        }

        using var request = new HttpRequestMessage(HttpMethod.Post, $"{baseUrl.TrimEnd('/')}/rebuild");
        var token = config["WatchRebuild:TriggerToken"];
        if (!string.IsNullOrWhiteSpace(token)) request.Headers.Add("X-Rebuild-Token", token);

        HttpResponseMessage response;
        try
        {
            response = await http.SendAsync(request, ct);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            logger.LogWarning(ex, "Watch rebuild trigger unreachable");
            throw new WatchRebuildException("Couldn't reach the rebuild service.");
        }

        if (response.IsSuccessStatusCode) return;

        string? reported = null;
        try
        {
            var body = await response.Content.ReadFromJsonAsync<JsonElement>(ct);
            if (body.ValueKind == JsonValueKind.Object && body.TryGetProperty("error", out var e)) reported = e.GetString();
        }
        catch (Exception ex) when (ex is JsonException or HttpRequestException)
        {
            // Fall through to the generic message.
        }

        throw new WatchRebuildException(reported ?? "The rebuild request failed.", response.StatusCode == HttpStatusCode.Conflict);
    }
}
