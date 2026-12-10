using System.Security.Claims;
using FamilyDashboard.Core.Members;
using FamilyDashboard.Infrastructure;
using FamilyDashboard.Infrastructure.Services;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.Google;
using Microsoft.AspNetCore.Components.Authorization;
using Microsoft.Extensions.Options;

namespace FamilyDashboard.Web.Auth;

public static class Roles
{
    public const string Adult = "adult";
    /// <summary>Parent 1 before the family exists: may only open the setup page.</summary>
    public const string Setup = "setup";
    /// <summary>A paired kitchen tablet: may only open wall mode.</summary>
    public const string Wall = "wall";
}

public static class Policies
{
    public const string Adult = "adult";
    public const string Setup = "setup";
    public const string Wall = "wall";
}

public static class FamilyClaims
{
    public const string MemberId = "fd:member";
    public const string DeviceId = "fd:device";
    public const string DeviceToken = "fd:token";
}

public static class FamilyAuth
{
    /// <summary>True when Google sign-in has a client id and secret.</summary>
    public static bool GoogleConfigured(IConfiguration config) =>
        !string.IsNullOrWhiteSpace(config["Authentication:Google:ClientId"]) &&
        !string.IsNullOrWhiteSpace(config["Authentication:Google:ClientSecret"]);

    /// <summary>The "pick who you are" sign-in, for demo mode and local development only.</summary>
    public static bool DevSignInAllowed(IConfiguration config, IWebHostEnvironment env) =>
        !GoogleConfigured(config) && (env.IsDevelopment() || config.GetValue<bool>("App:DemoMode"));

    public static IServiceCollection AddFamilyAuth(this IServiceCollection services, IConfiguration config)
    {
        var auth = services.AddAuthentication(o =>
            {
                o.DefaultScheme = CookieAuthenticationDefaults.AuthenticationScheme;
                o.DefaultChallengeScheme = CookieAuthenticationDefaults.AuthenticationScheme;
            })
            .AddCookie(o =>
            {
                o.Cookie.Name = "fd.auth";
                o.Cookie.HttpOnly = true;
                o.Cookie.SameSite = SameSiteMode.Lax;
                o.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;
                o.ExpireTimeSpan = TimeSpan.FromDays(30);
                o.SlidingExpiration = true;
                o.LoginPath = "/login";
                o.AccessDeniedPath = "/denied";
                o.Events.OnValidatePrincipal = ValidatePrincipalAsync;
            });

        if (GoogleConfigured(config))
        {
            auth.AddGoogle(o =>
            {
                o.ClientId = config["Authentication:Google:ClientId"]!;
                o.ClientSecret = config["Authentication:Google:ClientSecret"]!;
                o.Scope.Add("email");
                o.Events.OnTicketReceived = OnGoogleTicketAsync;
            });
        }

        services.AddAuthorizationBuilder()
            .AddPolicy(Policies.Adult, p => p.RequireRole(Roles.Adult))
            .AddPolicy(Policies.Setup, p => p.RequireRole(Roles.Setup, Roles.Adult))
            .AddPolicy(Policies.Wall, p => p.RequireRole(Roles.Wall, Roles.Adult));
        services.AddCascadingAuthenticationState();
        services.AddScoped<CurrentUser>();
        return services;
    }

    /// <summary>Only the two adults on the allow-list get in. Anyone else is turned away before a cookie is written.</summary>
    private static async Task OnGoogleTicketAsync(TicketReceivedContext ctx)
    {
        var email = ctx.Principal?.FindFirstValue(ClaimTypes.Email);
        var principal = email is null ? null : await PrincipalForEmailAsync(ctx.HttpContext.RequestServices, email);
        if (principal is null)
        {
            ctx.Response.Redirect("/denied");
            ctx.HandleResponse();
            return;
        }
        ctx.Principal = principal;
    }

    /// <summary>Builds the cookie identity for a Google email, or null if the email is not allowed.</summary>
    public static async Task<ClaimsPrincipal?> PrincipalForEmailAsync(IServiceProvider sp, string email)
    {
        var members = sp.GetRequiredService<MemberService>();
        var adult = await members.FindAdultByEmailAsync(email);
        if (adult is not null) return AdultPrincipal(adult);

        var admin = sp.GetRequiredService<IOptions<AppOptions>>().Value.AdminEmail;
        if (!await members.IsSetUpAsync() && !string.IsNullOrWhiteSpace(admin) &&
            string.Equals(admin.Trim(), email.Trim(), StringComparison.OrdinalIgnoreCase))
            return SetupPrincipal(email);
        return null;
    }

    public static ClaimsPrincipal AdultPrincipal(Member m) => new(new ClaimsIdentity(
    [
        new Claim(ClaimTypes.Name, m.Name),
        new Claim(ClaimTypes.Email, m.GoogleEmail ?? ""),
        new Claim(FamilyClaims.MemberId, m.Id.ToString()),
        new Claim(ClaimTypes.Role, Roles.Adult),
    ], CookieAuthenticationDefaults.AuthenticationScheme));

    public static ClaimsPrincipal SetupPrincipal(string email) => new(new ClaimsIdentity(
    [
        new Claim(ClaimTypes.Name, "Setup"),
        new Claim(ClaimTypes.Email, email),
        new Claim(ClaimTypes.Role, Roles.Setup),
    ], CookieAuthenticationDefaults.AuthenticationScheme));

    public static ClaimsPrincipal WallPrincipal(int deviceId, string token) => new(new ClaimsIdentity(
    [
        new Claim(ClaimTypes.Name, "Kitchen wall"),
        new Claim(FamilyClaims.DeviceId, deviceId.ToString()),
        new Claim(FamilyClaims.DeviceToken, token),
        new Claim(ClaimTypes.Role, Roles.Wall),
    ], CookieAuthenticationDefaults.AuthenticationScheme));

    /// <summary>
    /// Re-checks every cookie against the database, so removing an adult or revoking a wall tablet
    /// takes effect on the next request rather than in 30 days.
    /// </summary>
    private static async Task ValidatePrincipalAsync(CookieValidatePrincipalContext ctx)
    {
        var p = ctx.Principal;
        if (p is null) { ctx.RejectPrincipal(); return; }
        var sp = ctx.HttpContext.RequestServices;
        bool ok;
        if (p.IsInRole(Roles.Wall))
        {
            ok = int.TryParse(p.FindFirstValue(FamilyClaims.DeviceId), out var id) &&
                 await sp.GetRequiredService<WallDeviceService>().ValidateAsync(id, p.FindFirstValue(FamilyClaims.DeviceToken) ?? "");
        }
        else if (p.IsInRole(Roles.Adult))
        {
            ok = int.TryParse(p.FindFirstValue(FamilyClaims.MemberId), out var id) &&
                 (await sp.GetRequiredService<MemberService>().AllAsync()).Any(m => m.Id == id && m.IsAdult);
        }
        else if (p.IsInRole(Roles.Setup))
        {
            ok = !await sp.GetRequiredService<MemberService>().IsSetUpAsync();
        }
        else ok = false;

        if (!ok)
        {
            ctx.RejectPrincipal();
            await ctx.HttpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
        }
    }
}

/// <summary>Who is using this screen. Read once per circuit from the auth cookie.</summary>
public sealed class CurrentUser(AuthenticationStateProvider auth)
{
    private ClaimsPrincipal? _user;

    public async Task<ClaimsPrincipal> PrincipalAsync() => _user ??= (await auth.GetAuthenticationStateAsync()).User;

    /// <summary>The signed-in adult's member id. Throws for wall tablets, which never write.</summary>
    public async Task<int> MemberIdAsync()
    {
        var p = await PrincipalAsync();
        return int.TryParse(p.FindFirstValue(FamilyClaims.MemberId), out var id)
            ? id
            : throw new InvalidOperationException("Only a signed-in adult can make changes.");
    }

    public async Task<string> NameAsync() => (await PrincipalAsync()).Identity?.Name ?? "";
}
