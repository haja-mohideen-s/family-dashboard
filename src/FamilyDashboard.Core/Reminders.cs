namespace FamilyDashboard.Core;

/// <summary>Sends a text message to an adult (Telegram in production).</summary>
public interface IReminderSender
{
    bool IsConfigured { get; }
    Task SendAsync(long chatId, string text, CancellationToken ct = default);
}

/// <summary>A reminder waiting to be sent. Sent exactly once; retried on failure.</summary>
public class ReminderOutbox
{
    public int Id { get; set; }
    public int? TaskId { get; set; }
    public int MemberId { get; set; }
    public string Text { get; set; } = "";
    public DateTime DueAtUtc { get; set; }
    public DateTime? SentAtUtc { get; set; }
    public int Attempts { get; set; }
    public string? LastError { get; set; }
}

public class TelegramLinkCode
{
    public string Code { get; set; } = "";
    public int MemberId { get; set; }
    public DateTime ExpiresAtUtc { get; set; }
}

public class WallDevice
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public string TokenHash { get; set; } = "";
    public DateTime CreatedAtUtc { get; set; }
    public DateTime? LastSeenAtUtc { get; set; }
    public DateTime? RevokedAtUtc { get; set; }
}

public class WallPairingCode
{
    public string Code { get; set; } = "";
    public string DeviceName { get; set; } = "";
    public DateTime ExpiresAtUtc { get; set; }
}

/// <summary>Records that a daily/quarterly job ran for a period, so it runs once.</summary>
public class JobRun
{
    public string JobName { get; set; } = "";
    public string PeriodKey { get; set; } = "";
    public DateTime CompletedAtUtc { get; set; }
}
