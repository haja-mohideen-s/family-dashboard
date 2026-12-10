using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using FamilyDashboard.Core;
using FamilyDashboard.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace FamilyDashboard.Infrastructure.Telegram;

/// <summary>Sends messages through the Telegram Bot API.</summary>
public sealed class TelegramReminderSender(HttpClient http, IOptions<TelegramOptions> options) : IReminderSender
{
    private readonly TelegramOptions _o = options.Value;
    public bool IsConfigured => _o.IsConfigured;

    public async Task SendAsync(long chatId, string text, CancellationToken ct = default)
    {
        var response = await http.PostAsJsonAsync($"https://api.telegram.org/bot{_o.BotToken}/sendMessage",
            new { chat_id = chatId, text, disable_web_page_preview = true }, ct);
        if (!response.IsSuccessStatusCode)
        {
            var body = await response.Content.ReadAsStringAsync(ct);
            throw new HttpRequestException($"Telegram returned {(int)response.StatusCode}: {body}");
        }
    }
}

/// <summary>Demo mode and missing bot token: writes reminders to the log instead.</summary>
public sealed class LogReminderSender(ILogger<LogReminderSender> log) : IReminderSender
{
    public bool IsConfigured => false;

    public Task SendAsync(long chatId, string text, CancellationToken ct = default)
    {
        log.LogInformation("Reminder to chat {Chat}: {Text}", chatId, text);
        return Task.CompletedTask;
    }
}

/// <summary>Links an adult's Telegram chat to their member profile with a short code.</summary>
public sealed class TelegramLinkService(IDbContextFactory<AppDbContext> dbf, IReminderSender sender, TimeProvider clock, ILogger<TelegramLinkService> log)
{
    public static readonly TimeSpan CodeLifetime = TimeSpan.FromMinutes(15);

    public async Task<TelegramLinkCode> NewCodeAsync(int memberId, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var now = clock.GetUtcNow().UtcDateTime;
        db.TelegramLinkCodes.RemoveRange(db.TelegramLinkCodes.Where(c => c.MemberId == memberId || c.ExpiresAtUtc < now));
        var code = new TelegramLinkCode
        {
            Code = RandomNumberGenerator.GetInt32(100000, 1000000).ToString(),
            MemberId = memberId,
            ExpiresAtUtc = now + CodeLifetime,
        };
        db.TelegramLinkCodes.Add(code);
        await db.SaveChangesAsync(ct);
        return code;
    }

    /// <summary>Handles one webhook update. Only a valid code links a chat; nothing is sent to unknown chats.</summary>
    public async Task HandleUpdateAsync(JsonNode update, CancellationToken ct = default)
    {
        var message = update["message"];
        var chatId = message?["chat"]?["id"]?.GetValue<long>();
        var text = message?["text"]?.GetValue<string>()?.Trim();
        if (chatId is null || string.IsNullOrEmpty(text)) return;

        var digits = new string(text.Where(char.IsDigit).ToArray());
        await using var db = await dbf.CreateDbContextAsync(ct);
        var now = clock.GetUtcNow().UtcDateTime;
        var linked = await db.Members.FirstOrDefaultAsync(m => m.TelegramChatId == chatId, ct);

        if (digits.Length == 6)
        {
            var code = await db.TelegramLinkCodes.FirstOrDefaultAsync(c => c.Code == digits && c.ExpiresAtUtc > now, ct);
            if (code is not null)
            {
                var member = await db.Members.FindAsync([code.MemberId], ct);
                if (member is { IsAdult: true })
                {
                    member.TelegramChatId = chatId;
                    db.TelegramLinkCodes.Remove(code);
                    await db.SaveChangesAsync(ct);
                    await TrySend(chatId.Value, $"Linked. Task reminders and the morning digest for {member.Name} will arrive here.", ct);
                    return;
                }
            }
            if (linked is null) await TrySend(chatId.Value, "That code didn't work. Open Settings in the Family Dashboard for a new one.", ct);
            return;
        }
        if (linked is null && text.StartsWith("/start", StringComparison.OrdinalIgnoreCase))
            await TrySend(chatId.Value, "Hi. To get reminders, open Settings in the Family Dashboard and send the 6-digit code shown there.", ct);
    }

    private async Task TrySend(long chatId, string text, CancellationToken ct)
    {
        try { await sender.SendAsync(chatId, text, ct); }
        catch (Exception ex) { log.LogWarning(ex, "Telegram reply failed"); }
    }
}
