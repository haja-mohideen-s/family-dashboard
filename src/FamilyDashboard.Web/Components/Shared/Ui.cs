using System.Globalization;
using FamilyDashboard.Core.Calendar;
using FamilyDashboard.Core.Members;
using FamilyDashboard.Core.Time;
using FamilyDashboard.Infrastructure.Live;
using Microsoft.AspNetCore.Components;

namespace FamilyDashboard.Web.Components.Shared;

/// <summary>Small formatting helpers so every screen says dates, times and money the same way.</summary>
public static class Fmt
{
    private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
    public const string Ink = "#17212B";

    public static string Time(DateTime local) => SgTime.Clock(local);
    public static string Date(DateOnly d) => SgTime.ShortDate(d);
    public static string LongDate(DateOnly d) => d.ToString("dddd d MMMM", Inv);
    public static string DayMonth(DateOnly d) => d.ToString("d MMM", Inv);
    public static string Month(DateOnly d) => d.ToString("MMMM yyyy", Inv);
    public static string Money(decimal amount) => Core.Fees.FeeSchedule.Money(amount);
    public static string Iso(DateOnly d) => d.ToString("yyyy-MM-dd", Inv);

    /// <summary>CSS variables for a member's colour and its pale tint.</summary>
    public static string Vars(string colour) => $"--c:{colour};--t:{MemberPalette.Tint(colour, 0.12)}";
    public static string Vars(Member? m) => Vars(m?.Colour ?? Ink);

    /// <summary>A lighter version of a member colour that reads on the night background.</summary>
    public static string Night(string hex)
    {
        hex = hex.TrimStart('#');
        if (hex.Length != 6) return "#C9D2DC";
        int Mix(int c) => (int)Math.Round(c + (255 - c) * 0.38);
        var r = Mix(Convert.ToInt32(hex[..2], 16));
        var g = Mix(Convert.ToInt32(hex[2..4], 16));
        var b = Mix(Convert.ToInt32(hex[4..], 16));
        return $"#{r:X2}{g:X2}{b:X2}";
    }

    /// <summary>"Haja", "Mira + Ilyas", "Everyone".</summary>
    public static string Who(CalendarEvent e, IReadOnlyList<Member> members)
    {
        if (e.Calendar == CalendarKind.Holidays) return "Public holiday";
        if (e.IsForEveryone) return "Everyone";
        var names = members.Where(m => e.MemberIds.Contains(m.Id)).Select(m => m.Name).ToList();
        return names.Count == 0 ? "" : string.Join(" + ", names);
    }

    /// <summary>The colour an event's line segment takes: the adult doing it, else the child; ink when shared by everyone.</summary>
    public static string EventColour(CalendarEvent e, IReadOnlyList<Member> members)
    {
        if (e.Calendar == CalendarKind.Holidays) return "#C2410C";
        var tagged = members.Where(m => e.MemberIds.Contains(m.Id)).ToList();
        if (tagged.Count == 0) return Ink;
        return (tagged.FirstOrDefault(m => m.IsAdult) ?? tagged[0]).Colour;
    }

    public static string EventTime(CalendarEvent e)
    {
        if (e.AllDay) return "All day";
        return Time(e.Start);
    }

    public static string CalendarName(CalendarKind k) => k switch
    {
        CalendarKind.Family => "Family",
        CalendarKind.School => "School",
        CalendarKind.Payments => "Payments",
        CalendarKind.Holidays => "Public holidays",
        _ => k.ToString(),
    };

    public static string Plural(int n, string one, string many) => n == 1 ? $"1 {one}" : $"{n} {many}";
}

/// <summary>
/// A page that reloads when another phone changes something it shows.
/// Changes arrive through <see cref="ChangeNotifier"/>; the page names the topics it cares about.
/// </summary>
public abstract class LivePage : ComponentBase, IDisposable
{
    [Inject] protected ChangeNotifier Notifier { get; set; } = default!;
    [Inject] protected Auth.CurrentUser User { get; set; } = default!;
    [Inject] protected Toasts Toasts { get; set; } = default!;
    [Inject] protected TimeProvider Clock { get; set; } = default!;

    protected abstract IReadOnlyCollection<string> WatchTopics { get; }
    protected abstract Task LoadAsync();
    protected int MeId { get; private set; }
    protected bool Loaded { get; private set; }
    protected DateOnly Today => SgTime.Today(Clock);
    protected DateTime NowLocal => SgTime.Now(Clock);

    protected override async Task OnInitializedAsync()
    {
        var p = await User.PrincipalAsync();
        if (p.IsInRole(Auth.Roles.Adult)) MeId = await User.MemberIdAsync();
        await LoadAsync();
        Loaded = true;
        Notifier.Changed += OnChanged;
    }

    private async Task OnChanged(ChangeEvent e)
    {
        if (!WatchTopics.Contains(e.Topic)) return;
        await InvokeAsync(async () =>
        {
            await LoadAsync();
            if (e.ByMemberId is { } by && by != MeId && !string.IsNullOrEmpty(e.Summary)) Toasts.Show($"Just updated: {e.Summary}");
            StateHasChanged();
        });
    }

    /// <summary>Runs a change and shows a plain message if it is refused.</summary>
    protected async Task<bool> Try(Func<Task> action, string? done = null, Func<Task>? undo = null)
    {
        try
        {
            await action();
            if (done is not null) Toasts.Show(done, undo);
            return true;
        }
        catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or Core.Safety.SensitiveDataException)
        {
            Toasts.Show(ex.Message);
            return false;
        }
    }

    public virtual void Dispose()
    {
        Notifier.Changed -= OnChanged;
        GC.SuppressFinalize(this);
    }
}

/// <summary>One message at a time at the bottom of the screen, with an optional undo.</summary>
public sealed class Toasts
{
    public string? Message { get; private set; }
    public Func<Task>? Undo { get; private set; }
    public event Action? Changed;
    private CancellationTokenSource? _cts;

    public void Show(string message, Func<Task>? undo = null, int? seconds = null)
    {
        _cts?.Cancel();
        _cts = new CancellationTokenSource();
        Message = message;
        Undo = undo;
        Changed?.Invoke();
        var token = _cts.Token;
        _ = Task.Delay(TimeSpan.FromSeconds(seconds ?? (undo is null ? 4 : 6)), token).ContinueWith(t =>
        {
            if (t.IsCanceled) return;
            Clear();
        }, TaskScheduler.Default);
    }

    public void Clear()
    {
        Message = null;
        Undo = null;
        Changed?.Invoke();
    }
}
