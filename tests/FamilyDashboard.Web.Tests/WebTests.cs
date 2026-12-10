using System.Net;
using System.Text.RegularExpressions;
using FamilyDashboard.Web.Auth;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;

namespace FamilyDashboard.Web.Tests;

/// <summary>Runs the real app in demo mode against a throwaway database.</summary>
public sealed class DemoApp : WebApplicationFactory<Program>
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "fd-tests-" + Guid.NewGuid().ToString("N"));

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        Directory.CreateDirectory(_dir);
        builder.UseEnvironment("Development");
        builder.UseSetting("App:DemoMode", "true");
        builder.UseSetting("App:Database", $"Data Source={Path.Combine(_dir, "test.db")}");
        builder.UseSetting("App:KeysFolder", Path.Combine(_dir, "keys"));
        builder.UseSetting("App:BackupFolder", Path.Combine(_dir, "backups"));
        builder.UseSetting("Telegram:WebhookSecret", "test-secret");
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        try { Directory.Delete(_dir, true); } catch (IOException) { }
    }
}

public sealed class WebTests(DemoApp app) : IClassFixture<DemoApp>
{
    private HttpClient Client() => app.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false, HandleCookies = true });

    [Fact]
    public async Task Health_check_answers()
    {
        var r = await Client().GetAsync("/healthz");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
    }

    [Theory]
    [InlineData("/")]
    [InlineData("/tasks")]
    [InlineData("/fees")]
    [InlineData("/wall")]
    public async Task Signed_out_visitors_are_sent_to_sign_in(string path)
    {
        var r = await Client().GetAsync(path);
        Assert.Equal(HttpStatusCode.Redirect, r.StatusCode);
        Assert.StartsWith("/login", r.Headers.Location!.PathAndQuery.TrimStart('h').Replace("http://localhost", ""));
    }

    [Fact]
    public async Task An_adult_can_sign_in_and_see_home()
    {
        var c = Client();
        await SignInAsync(c, returnUrl: "/");
        var home = await c.GetAsync("/");
        Assert.Equal(HttpStatusCode.OK, home.StatusCode);
        var html = await home.Content.ReadAsStringAsync();
        Assert.Contains("Due today and overdue", html);
        Assert.Contains("Next deadlines", html);
    }

    [Fact]
    public async Task Sign_in_never_redirects_off_site()
    {
        var c = Client();
        var r = await SignInAsync(c, returnUrl: "//evil.example/steal");
        Assert.Equal("/", r.Headers.Location!.OriginalString);
    }

    [Fact]
    public async Task Wall_mode_is_readable_by_an_adult()
    {
        var c = Client();
        await SignInAsync(c, "/");
        var wall = await c.GetAsync("/wall");
        Assert.Equal(HttpStatusCode.OK, wall.StatusCode);
        var html = await wall.Content.ReadAsStringAsync();
        Assert.Contains("Refreshes every 5 minutes", html);
        Assert.Contains("http-equiv=\"refresh\"", html);
    }

    [Fact]
    public async Task A_wrong_pairing_code_does_not_pair()
    {
        var c = Client();
        var token = await AntiforgeryAsync(c, "/wall/pair");
        var r = await c.PostAsync("/auth/wall", new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["code"] = "000000", ["__RequestVerificationToken"] = token,
        }));
        Assert.Equal(HttpStatusCode.Redirect, r.StatusCode);
        Assert.Contains("error=1", r.Headers.Location!.OriginalString);
    }

    [Fact]
    public async Task Telegram_webhook_needs_the_secret()
    {
        var body = new StringContent("{\"message\":{\"chat\":{\"id\":5},\"text\":\"/start\"}}", System.Text.Encoding.UTF8, "application/json");
        var r = await Client().PostAsync("/telegram/webhook", body);
        Assert.True(r.StatusCode == HttpStatusCode.Unauthorized, r.StatusCode + " " + await r.Content.ReadAsStringAsync());

        var ok = new HttpRequestMessage(HttpMethod.Post, "/telegram/webhook") { Content = new StringContent("{\"message\":{\"chat\":{\"id\":5},\"text\":\"/start\"}}", System.Text.Encoding.UTF8, "application/json") };
        ok.Headers.Add("X-Telegram-Bot-Api-Secret-Token", "test-secret");
        Assert.Equal(HttpStatusCode.OK, (await Client().SendAsync(ok)).StatusCode);
    }

    [Fact]
    public async Task Only_listed_adults_get_in_with_Google()
    {
        using var scope = app.Services.CreateScope();
        Assert.Null(await FamilyAuth.PrincipalForEmailAsync(scope.ServiceProvider, "stranger@example.com"));
        var adult = await FamilyAuth.PrincipalForEmailAsync(scope.ServiceProvider, "PARENT1@example.com");
        Assert.NotNull(adult);
        Assert.True(adult!.IsInRole(Roles.Adult));
    }

    private static async Task<string> AntiforgeryAsync(HttpClient c, string page)
    {
        var html = await c.GetStringAsync(page);
        var m = Regex.Match(html, "name=\"__RequestVerificationToken\" value=\"([^\"]+)\"");
        Assert.True(m.Success, "No antiforgery token on " + page);
        return WebUtility.HtmlDecode(m.Groups[1].Value);
    }

    private static async Task<HttpResponseMessage> SignInAsync(HttpClient c, string returnUrl)
    {
        var html = await c.GetStringAsync("/login");
        var token = WebUtility.HtmlDecode(Regex.Match(html, "name=\"__RequestVerificationToken\" value=\"([^\"]+)\"").Groups[1].Value);
        var memberId = Regex.Match(html, "name=\"memberId\" value=\"(\\d+)\"").Groups[1].Value;
        var r = await c.PostAsync("/auth/dev", new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["memberId"] = memberId, ["returnUrl"] = returnUrl, ["__RequestVerificationToken"] = token,
        }));
        Assert.Equal(HttpStatusCode.Redirect, r.StatusCode);
        return r;
    }
}
