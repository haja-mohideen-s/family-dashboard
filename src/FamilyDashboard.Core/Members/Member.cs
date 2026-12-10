namespace FamilyDashboard.Core.Members;

public enum MemberRole { Adult, Child }

public class Member
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    /// <summary>Hex colour such as #2B59C3. Unique within the family.</summary>
    public string Colour { get; set; } = "#17212B";
    public MemberRole Role { get; set; }
    /// <summary>Adults only. Only these emails can sign in.</summary>
    public string? GoogleEmail { get; set; }
    /// <summary>Adults only. Set when the adult sends their link code to the bot.</summary>
    public long? TelegramChatId { get; set; }
    /// <summary>Optional, for children: shown to the AI so "P5" maps to the right child.</summary>
    public string? SchoolLevel { get; set; }
    public int SortOrder { get; set; }

    public string Initial => string.IsNullOrEmpty(Name) ? "?" : Name[..1].ToUpperInvariant();
    public bool IsAdult => Role == MemberRole.Adult;
}

public static class MemberPalette
{
    /// <summary>Colours offered in Settings. Each passes 4.5:1 against white for text.</summary>
    public static readonly IReadOnlyList<(string Hex, string Name)> Colours =
    [
        ("#2B59C3", "Blue"), ("#8A3FB8", "Purple"), ("#D6336C", "Rose"),
        ("#13896F", "Green"), ("#B7791F", "Ochre"), ("#C2410C", "Orange"),
    ];

    /// <summary>A light tint of a member colour for tags and rows.</summary>
    public static string Tint(string hex, double strength = 0.12)
    {
        if (hex.Length != 7 || hex[0] != '#') return "#F3F4F6";
        int r = Convert.ToInt32(hex[1..3], 16), g = Convert.ToInt32(hex[3..5], 16), b = Convert.ToInt32(hex[5..7], 16);
        int Mix(int c) => (int)Math.Round(255 - (255 - c) * strength);
        return $"#{Mix(r):X2}{Mix(g):X2}{Mix(b):X2}";
    }
}
