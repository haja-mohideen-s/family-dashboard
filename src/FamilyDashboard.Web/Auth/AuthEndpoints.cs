using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using FamilyDashboard.Infrastructure;
using FamilyDashboard.Infrastructure.Services;
using FamilyDashboard.Infrastructure.Telegram;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.Google;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;

namespace FamilyDashboard.Web.Auth;

public static class AuthEndpoints
{
    public const string CodeLimit = "codes";

    public static void MapFamilyEndpoints(this WebApplication app)
    {
        var config = app.Configuration;
        var env = app.Environment;

        app.MapGet("/auth/google", (string? returnUrl) =>
            FamilyAuth.GoogleConfigured(config)
                ? Results.Challenge(new AuthenticationProperties { RedirectUri = LocalOnly(returnUrl) }, [GoogleDefaults.AuthenticationScheme])
                : Results.Redirect("/login"));

        // Demo and development only: sign in as one of the adults without Google.
        app.MapPost("/auth/dev", async ([FromForm] int memberId, [FromForm] string? returnUrl, HttpContext http, MemberService members) =>
        {
            if (!FamilyAuth.DevSignInAllowed(config, env)) return Results.NotFound();
            var m = (await members.AllAsync()).FirstOrDefault(x => x.Id == memberId && x.IsAdult);
            if (m is null) return Results.Redirect("/login");
            await http.SignInAsync(FamilyAuth.AdultPrincipal(m), Persistent());
            return Results.LocalRedirect(LocalOnly(returnUrl));
        }).RequireRateLimiting(CodeLimit);

        app.MapPost("/auth/dev-setup", async (HttpContext http, MemberService members) =>
        {
            if (!FamilyAuth.DevSignInAllowed(config, env) || await members.IsSetUpAsync()) return Results.NotFound();
            await http.SignInAsync(FamilyAuth.SetupPrincipal("setup@localhost"), Persistent());
            return Results.LocalRedirect("/setup");
        });

        // After first-time setup the cookie still says "setup": swap it for the adult's own.
        app.MapGet("/auth/refresh", async (HttpContext http, MemberService members) =>
        {
            var email = http.User.FindFirstValue(ClaimTypes.Email);
            var m = email is null ? null : await members.FindAdultByEmailAsync(email);
            if (m is null && FamilyAuth.DevSignInAllowed(config, env))
                m = (await members.AllAsync()).FirstOrDefault(x => x.IsAdult);
            if (m is null) return Results.Redirect("/login");
            await http.SignInAsync(FamilyAuth.AdultPrincipal(m), Persistent());
            return Results.LocalRedirect("/");
        }).RequireAuthorization(Policies.Setup);

        app.MapPost("/auth/logout", async (HttpContext http) =>
        {
            await http.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
            return Results.LocalRedirect("/login");
        });

        // The kitchen tablet trades a 6-digit code (made by an adult in Settings) for a long-lived cookie.
        app.MapPost("/auth/wall", async ([FromForm] string code, HttpContext http, WallDeviceService walls) =>
        {
            var paired = await walls.PairAsync(code.Trim());
            if (paired is null) return Results.LocalRedirect("/wall/pair?error=1");
            await http.SignInAsync(FamilyAuth.WallPrincipal(paired.Value.DeviceId, paired.Value.Token),
                new AuthenticationProperties { IsPersistent = true, ExpiresUtc = DateTimeOffset.UtcNow.AddYears(1), AllowRefresh = true });
            return Results.LocalRedirect("/wall");
        }).RequireRateLimiting(CodeLimit);

        // Telegram calls this when someone messages the bot. The secret header proves it is Telegram.
        app.MapPost("/telegram/webhook", async (HttpContext http, [FromServices] IOptions<TelegramOptions> options, [FromServices] TelegramLinkService link) =>
        {
            var secret = options.Value.WebhookSecret;
            var given = http.Request.Headers["X-Telegram-Bot-Api-Secret-Token"].ToString();
            if (string.IsNullOrEmpty(secret) || !FixedTimeEquals(secret, given)) return Results.Unauthorized();
            var update = await JsonNode.ParseAsync(http.Request.Body);
            if (update is not null) await link.HandleUpdateAsync(update, http.RequestAborted);
            return Results.Ok();
        }).DisableAntiforgery();

        app.MapGet("/healthz", () => Results.Ok("ok"));
    }

    private static AuthenticationProperties Persistent() =>
        new() { IsPersistent = true, ExpiresUtc = DateTimeOffset.UtcNow.AddDays(30), AllowRefresh = true };

    /// <summary>Never redirect off-site after sign-in.</summary>
    private static string LocalOnly(string? url) =>
        !string.IsNullOrEmpty(url) && url.StartsWith('/') && !url.StartsWith("//") && !url.StartsWith("/\\") ? url : "/";

    private static bool FixedTimeEquals(string a, string b) =>
        CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(a), Encoding.UTF8.GetBytes(b));
}
