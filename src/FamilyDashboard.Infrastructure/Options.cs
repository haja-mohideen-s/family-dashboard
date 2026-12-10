namespace FamilyDashboard.Infrastructure;

public sealed class AppOptions
{
    public const string Section = "App";
    /// <summary>Use sample data, an in-memory calendar, a canned AI reader and log-only reminders.</summary>
    public bool DemoMode { get; set; }
    /// <summary>SQLite connection string. The file lives on the persistent volume.</summary>
    public string Database { get; set; } = "Data Source=data/family.db";
    public string BackupFolder { get; set; } = "data/backups";
    public int BackupsToKeep { get; set; } = 14;
    /// <summary>Public base URL, used in Telegram messages, e.g. https://family.example.com</summary>
    public string? PublicUrl { get; set; }
    /// <summary>Hour (Singapore) of the morning digest.</summary>
    public int MorningDigestHour { get; set; } = 7;
    /// <summary>Parent 1's Google email. Only this account may run first-time setup.</summary>
    public string? AdminEmail { get; set; }
}

public sealed class GoogleCalendarOptions
{
    public const string Section = "GoogleCalendar";
    /// <summary>Path to the service account JSON key file.</summary>
    public string? ServiceAccountKeyFile { get; set; }
    /// <summary>The service account JSON itself (alternative to the file, e.g. from a secret store).</summary>
    public string? ServiceAccountKeyJson { get; set; }
    public string? FamilyCalendarId { get; set; }
    public string? SchoolCalendarId { get; set; }
    public string? PaymentsCalendarId { get; set; }
    public string HolidaysCalendarId { get; set; } = "en.singapore#holiday@group.v.calendar.google.com";

    public bool IsConfigured =>
        (!string.IsNullOrWhiteSpace(ServiceAccountKeyFile) || !string.IsNullOrWhiteSpace(ServiceAccountKeyJson)) &&
        !string.IsNullOrWhiteSpace(FamilyCalendarId);
}

public sealed class GeminiOptions
{
    public const string Section = "Gemini";
    public string? ApiKey { get; set; }
    public string Model { get; set; } = "gemini-2.5-flash";
    public string Endpoint { get; set; } = "https://generativelanguage.googleapis.com/v1beta";
    public bool IsConfigured => !string.IsNullOrWhiteSpace(ApiKey);
}

public sealed class TelegramOptions
{
    public const string Section = "Telegram";
    public string? BotToken { get; set; }
    /// <summary>Sent by Telegram in X-Telegram-Bot-Api-Secret-Token on each webhook call.</summary>
    public string? WebhookSecret { get; set; }
    /// <summary>The bot's @username, shown in Settings.</summary>
    public string? BotUsername { get; set; }
    public bool IsConfigured => !string.IsNullOrWhiteSpace(BotToken);
}
