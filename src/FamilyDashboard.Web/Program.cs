using FamilyDashboard.Infrastructure;
using FamilyDashboard.Web.Auth;
using FamilyDashboard.Web.Components;
using FamilyDashboard.Web.Components.Shared;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.HttpOverrides;

// `dotnet FamilyDashboard.Web.dll --healthcheck` is the container health check (the runtime image has no curl).
if (args.Contains("--healthcheck"))
{
    using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(4) };
    var port = Environment.GetEnvironmentVariable("ASPNETCORE_HTTP_PORTS")?.Split(';')[0] ?? "8080";
    try { return (await http.GetAsync($"http://127.0.0.1:{port}/healthz")).IsSuccessStatusCode ? 0 : 1; }
    catch (HttpRequestException) { return 1; }
    catch (TaskCanceledException) { return 1; }
}

var builder = WebApplication.CreateBuilder(args);

// Optional local overrides that are never committed (see .gitignore).
builder.Configuration.AddJsonFile($"appsettings.{builder.Environment.EnvironmentName}.local.json", optional: true, reloadOnChange: true);

builder.Services.AddRazorComponents()
    .AddInteractiveServerComponents(o =>
    {
        // Phones lock their screens a lot: keep a dropped circuit around long enough to come back to it.
        o.DisconnectedCircuitRetentionPeriod = TimeSpan.FromMinutes(10);
    });
builder.Services.AddFamilyDashboard(builder.Configuration);
builder.Services.AddFamilyAuth(builder.Configuration);
builder.Services.AddScoped<Toasts>();
// Keep sign-in cookies valid across restarts: the keys live on the data volume next to the database.
builder.Services.AddDataProtection()
    .SetApplicationName("FamilyDashboard")
    .PersistKeysToFileSystem(new DirectoryInfo(builder.Configuration["App:KeysFolder"] ?? "data/keys"));
// Pairing and link codes are 6 digits: slow down anyone guessing them.
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.AddPolicy(AuthEndpoints.CodeLimit, http => RateLimitPartition.GetFixedWindowLimiter(
        http.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(5), QueueLimit = 0 }));
});
builder.Services.Configure<ForwardedHeadersOptions>(o =>
{
    // The app runs behind the host's HTTPS proxy.
    o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    o.KnownIPNetworks.Clear();
    o.KnownProxies.Clear();
});

var app = builder.Build();

await app.Services.InitialiseDatabaseAsync();

app.UseForwardedHeaders();
if (!app.Environment.IsDevelopment())
{
    app.UseExceptionHandler("/Error", createScopeForErrors: true);
    app.UseHsts();
}
// Friendly "not found" page for browsers. API calls (Telegram, sign-in posts) keep their plain status codes.
app.UseWhen(ctx => HttpMethods.IsGet(ctx.Request.Method),
    branch => branch.UseStatusCodePagesWithReExecute("/not-found", createScopeForStatusCodePages: true));

app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();
app.UseAntiforgery();

app.MapStaticAssets();
app.MapFamilyEndpoints();
app.MapRazorComponents<App>()
    .AddInteractiveServerRenderMode();

app.Run();
return 0;

public partial class Program;
