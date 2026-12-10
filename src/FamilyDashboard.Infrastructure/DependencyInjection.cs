using FamilyDashboard.Core;
using FamilyDashboard.Core.Calendar;
using FamilyDashboard.Core.Circulars;
using FamilyDashboard.Infrastructure.Ai;
using FamilyDashboard.Infrastructure.Calendar;
using FamilyDashboard.Infrastructure.Data;
using FamilyDashboard.Infrastructure.Jobs;
using FamilyDashboard.Infrastructure.Live;
using FamilyDashboard.Infrastructure.Services;
using FamilyDashboard.Infrastructure.Telegram;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace FamilyDashboard.Infrastructure;

public static class DependencyInjection
{
    public static IServiceCollection AddFamilyDashboard(this IServiceCollection services, IConfiguration config, bool runJobs = true)
    {
        services.Configure<AppOptions>(config.GetSection(AppOptions.Section));
        services.Configure<GoogleCalendarOptions>(config.GetSection(GoogleCalendarOptions.Section));
        services.Configure<GeminiOptions>(config.GetSection(GeminiOptions.Section));
        services.Configure<TelegramOptions>(config.GetSection(TelegramOptions.Section));

        var app = config.GetSection(AppOptions.Section).Get<AppOptions>() ?? new AppOptions();
        var google = config.GetSection(GoogleCalendarOptions.Section).Get<GoogleCalendarOptions>() ?? new GoogleCalendarOptions();
        var gemini = config.GetSection(GeminiOptions.Section).Get<GeminiOptions>() ?? new GeminiOptions();
        var telegram = config.GetSection(TelegramOptions.Section).Get<TelegramOptions>() ?? new TelegramOptions();

        services.TryAddTimeProvider();
        services.AddDbContextFactory<AppDbContext>(o => o.UseSqlite(app.Database));
        services.AddSingleton<ChangeNotifier>();
        services.AddSingleton<LastGoodCalendar>();

        if (app.DemoMode || !google.IsConfigured) services.AddSingleton<ICalendarGateway, InMemoryCalendarGateway>();
        else services.AddSingleton<ICalendarGateway, GoogleCalendarGateway>();

        if (app.DemoMode || !gemini.IsConfigured) services.AddSingleton<ICircularReader, DemoCircularReader>();
        else services.AddHttpClient<ICircularReader, GeminiCircularReader>(c => c.Timeout = TimeSpan.FromSeconds(60));

        if (app.DemoMode || !telegram.IsConfigured) services.AddSingleton<IReminderSender, LogReminderSender>();
        else services.AddHttpClient<IReminderSender, TelegramReminderSender>(c => c.Timeout = TimeSpan.FromSeconds(20));

        services.AddScoped<CalendarWriter>();
        services.AddScoped<MemberService>();
        services.AddScoped<TaskService>();
        services.AddScoped<GroceryService>();
        services.AddScoped<FeeService>();
        services.AddScoped<GoalService>();
        services.AddScoped<TripService>();
        services.AddScoped<CalendarAppService>();
        services.AddScoped<CircularService>();
        services.AddScoped<HomeService>();
        services.AddScoped<WallDeviceService>();
        services.AddScoped<TelegramLinkService>();
        services.AddScoped<Jobs.Jobs>();
        if (runJobs) services.AddHostedService<Scheduler>();
        return services;
    }

    private static void TryAddTimeProvider(this IServiceCollection services)
    {
        if (services.All(s => s.ServiceType != typeof(TimeProvider))) services.AddSingleton(TimeProvider.System);
    }

    /// <summary>Creates or upgrades the database, adds reference data, and in demo mode a sample family.</summary>
    public static async Task InitialiseDatabaseAsync(this IServiceProvider root, CancellationToken ct = default)
    {
        using var scope = root.CreateScope();
        var sp = scope.ServiceProvider;
        var app = sp.GetRequiredService<IOptions<AppOptions>>().Value;
        var log = sp.GetRequiredService<ILoggerFactory>().CreateLogger("Startup");
        var dbf = sp.GetRequiredService<IDbContextFactory<AppDbContext>>();
        await using var db = await dbf.CreateDbContextAsync(ct);
        var dataSource = new Microsoft.Data.Sqlite.SqliteConnectionStringBuilder(db.Database.GetConnectionString()).DataSource;
        if (!string.IsNullOrEmpty(dataSource) && dataSource != ":memory:")
            Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(dataSource))!);
        // Demo data lives next to an in-memory calendar, so it starts fresh each run.
        if (app.DemoMode) await db.Database.EnsureDeletedAsync(ct);
        await db.Database.MigrateAsync(ct);
        await Seeder.SeedReferenceDataAsync(db, ct);
        if (app.DemoMode)
        {
            await Seeder.SeedDemoAsync(db, sp.GetRequiredService<CalendarWriter>(), sp.GetRequiredService<ICalendarGateway>(),
                sp.GetRequiredService<TimeProvider>(), ct);
            log.LogWarning("Demo mode is on: sample data, in-memory calendar, no real reminders.");
        }
    }
}
