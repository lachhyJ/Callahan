namespace Callahan.Api.Services;

// Runs SoftDeletePurger shortly after startup and then once a day, so reads
// never delete anything. Same coarse loop shape as TaperReminderService.
public class SoftDeletePurgeService : BackgroundService
{
    // Long enough that a short-lived host (pipeline tests, the e2e seed) is
    // done or seeded before the first sweep touches the database.
    public static readonly TimeSpan StartupDelay = TimeSpan.FromMinutes(1);
    public static readonly TimeSpan Interval = TimeSpan.FromDays(1);

    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<SoftDeletePurgeService> _logger;
    private readonly TimeProvider _time;

    public SoftDeletePurgeService(IServiceScopeFactory scopeFactory, ILogger<SoftDeletePurgeService> logger, TimeProvider time)
    {
        _scopeFactory = scopeFactory;
        _logger = logger;
        _time = time;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            await Task.Delay(StartupDelay, _time, stoppingToken);
            while (true)
            {
                await SweepAsync(stoppingToken);
                await Task.Delay(Interval, _time, stoppingToken);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // App shutting down.
        }
    }

    private async Task SweepAsync(CancellationToken stoppingToken)
    {
        try
        {
            using var scope = _scopeFactory.CreateScope();
            var purged = await scope.ServiceProvider.GetRequiredService<SoftDeletePurger>().PurgeAsync(stoppingToken);
            if (purged > 0) _logger.LogInformation("Purged {Count} rows past their recovery window", purged);
        }
        catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
        {
            // Never let one bad sweep kill the hosted service — log and retry
            // at the next interval.
            _logger.LogError(ex, "Soft-delete purge failed");
        }
    }
}
