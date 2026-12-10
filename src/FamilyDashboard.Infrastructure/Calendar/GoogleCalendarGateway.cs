using System.Collections.Concurrent;
using System.Globalization;
using FamilyDashboard.Core.Calendar;
using FamilyDashboard.Core.Time;
using Google.Apis.Auth.OAuth2;
using Google.Apis.Calendar.v3;
using Google.Apis.Calendar.v3.Data;
using Google.Apis.Services;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace FamilyDashboard.Infrastructure.Calendar;

/// <summary>
/// Reads and writes the family's calendars as a Google Cloud service account. Each calendar must be shared
/// with the service account's email with "Make changes to events" (Holidays is public and read-only).
/// Member tags live in the event's private extended properties, so Google Calendar shows events normally.
/// </summary>
public sealed class GoogleCalendarGateway : ICalendarGateway
{
    private static readonly TimeSpan CacheFor = TimeSpan.FromSeconds(60);
    private readonly GoogleCalendarOptions _options;
    private readonly ILogger<GoogleCalendarGateway> _log;
    private readonly Lazy<CalendarService> _service;
    private readonly ConcurrentDictionary<string, (DateTime At, IReadOnlyList<CalendarEvent> Events)> _cache = new();

    public GoogleCalendarGateway(IOptions<GoogleCalendarOptions> options, ILogger<GoogleCalendarGateway> log)
    {
        _options = options.Value;
        _log = log;
        _service = new Lazy<CalendarService>(CreateService);
    }

    private CalendarService CreateService()
    {
        var json = _options.ServiceAccountKeyJson;
        if (string.IsNullOrWhiteSpace(json) && !string.IsNullOrWhiteSpace(_options.ServiceAccountKeyFile))
            json = File.ReadAllText(_options.ServiceAccountKeyFile);
        if (string.IsNullOrWhiteSpace(json))
            throw new InvalidOperationException("Google Calendar is not configured: set GoogleCalendar:ServiceAccountKeyFile.");
#pragma warning disable CS0618 // FromJson is the simplest way to load a service account key we control.
        var credential = GoogleCredential.FromJson(json).CreateScoped(CalendarService.Scope.Calendar);
#pragma warning restore CS0618
        return new CalendarService(new BaseClientService.Initializer { HttpClientInitializer = credential, ApplicationName = "Family Dashboard" });
    }

    private string? CalendarId(CalendarKind kind) => kind switch
    {
        CalendarKind.Family => _options.FamilyCalendarId,
        CalendarKind.School => _options.SchoolCalendarId,
        CalendarKind.Payments => _options.PaymentsCalendarId,
        CalendarKind.Holidays => _options.HolidaysCalendarId,
        _ => null,
    };

    public async Task<IReadOnlyList<CalendarEvent>> ListAsync(DateOnly from, DateOnly to, IReadOnlyCollection<CalendarKind> calendars, CancellationToken ct = default)
    {
        var all = new List<CalendarEvent>();
        foreach (var kind in calendars)
        {
            var id = CalendarId(kind);
            if (string.IsNullOrWhiteSpace(id)) continue;
            var key = $"{kind}|{from}|{to}";
            if (_cache.TryGetValue(key, out var hit) && DateTime.UtcNow - hit.At < CacheFor)
            {
                all.AddRange(hit.Events);
                continue;
            }
            var request = _service.Value.Events.List(id);
            request.TimeMinDateTimeOffset = new DateTimeOffset(SgTime.ToUtc(from.ToDateTime(TimeOnly.MinValue)), TimeSpan.Zero);
            request.TimeMaxDateTimeOffset = new DateTimeOffset(SgTime.ToUtc(to.ToDateTime(TimeOnly.MinValue)), TimeSpan.Zero);
            request.SingleEvents = true;
            request.OrderBy = EventsResource.ListRequest.OrderByEnum.StartTime;
            request.MaxResults = 2500;
            request.TimeZone = "Asia/Singapore";
            var events = new List<CalendarEvent>();
            string? page = null;
            do
            {
                request.PageToken = page;
                var result = await request.ExecuteAsync(ct);
                events.AddRange((result.Items ?? []).Where(e => e.Status != "cancelled").Select(e => Map(kind, e)));
                page = result.NextPageToken;
            } while (page is not null);
            _cache[key] = (DateTime.UtcNow, events);
            all.AddRange(events);
        }
        return all.OrderBy(e => e.Start).ThenBy(e => e.Title).ToList();
    }

    public async Task<CalendarEvent> UpsertAsync(CalendarEvent ev, CancellationToken ct = default)
    {
        var calendarId = CalendarId(ev.Calendar) ?? throw new InvalidOperationException($"No id configured for the {ev.Calendar} calendar.");
        var body = ToGoogle(ev);
        Event saved = ev.Id is null
            ? await _service.Value.Events.Insert(body, calendarId).ExecuteAsync(ct)
            : await _service.Value.Events.Update(body, calendarId, ev.Id).ExecuteAsync(ct);
        Invalidate(ev.Calendar);
        return Map(ev.Calendar, saved);
    }

    public async Task DeleteAsync(CalendarKind calendar, string id, CancellationToken ct = default)
    {
        var calendarId = CalendarId(calendar);
        if (calendarId is null) return;
        try { await _service.Value.Events.Delete(calendarId, id).ExecuteAsync(ct); }
        catch (Google.GoogleApiException ex) when (ex.HttpStatusCode is System.Net.HttpStatusCode.NotFound or System.Net.HttpStatusCode.Gone)
        {
            _log.LogInformation("Event {Id} was already gone from {Calendar}", id, calendar);
        }
        Invalidate(calendar);
    }

    public async Task SetMembersAsync(CalendarKind calendar, string id, IReadOnlyList<int> memberIds, CancellationToken ct = default)
    {
        var calendarId = CalendarId(calendar) ?? throw new InvalidOperationException($"No id for {calendar}.");
        var patch = new Event
        {
            ExtendedProperties = new Event.ExtendedPropertiesData
            {
                Private__ = new Dictionary<string, string> { [EventTags.MembersKey] = EventTags.Format(memberIds) },
            },
        };
        await _service.Value.Events.Patch(patch, calendarId, id).ExecuteAsync(ct);
        Invalidate(calendar);
    }

    public async Task<bool> CanReachAsync(CalendarKind calendar, CancellationToken ct = default)
    {
        var id = CalendarId(calendar);
        if (string.IsNullOrWhiteSpace(id)) return false;
        try
        {
            await _service.Value.CalendarList.Get(id).ExecuteAsync(ct);
            return true;
        }
        catch (Exception ex)
        {
            try
            {
                // The service account may not have the calendar in its list yet; reading an event page also proves access.
                var r = _service.Value.Events.List(id);
                r.MaxResults = 1;
                await r.ExecuteAsync(ct);
                return true;
            }
            catch
            {
                _log.LogWarning(ex, "Cannot reach the {Calendar} calendar", calendar);
                return false;
            }
        }
    }

    private void Invalidate(CalendarKind kind)
    {
        foreach (var key in _cache.Keys.Where(k => k.StartsWith(kind + "|", StringComparison.Ordinal)))
            _cache.TryRemove(key, out _);
    }

    private static CalendarEvent Map(CalendarKind kind, Event e)
    {
        var allDay = e.Start?.Date is not null;
        DateTime start, end;
        if (allDay)
        {
            start = DateTime.ParseExact(e.Start!.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture);
            end = e.End?.Date is { } ed ? DateTime.ParseExact(ed, "yyyy-MM-dd", CultureInfo.InvariantCulture) : start.AddDays(1);
        }
        else
        {
            start = SgTime.ToLocal(e.Start?.DateTimeDateTimeOffset?.UtcDateTime ?? DateTime.UtcNow);
            end = SgTime.ToLocal(e.End?.DateTimeDateTimeOffset?.UtcDateTime ?? start.AddHours(1));
        }
        var priv = e.ExtendedProperties?.Private__;
        return new CalendarEvent
        {
            Id = e.Id,
            Calendar = kind,
            Title = e.Summary ?? "(No title)",
            Start = start,
            End = end,
            AllDay = allDay,
            Location = e.Location,
            Description = e.Description,
            MemberIds = EventTags.Parse((priv != null && priv.TryGetValue(EventTags.MembersKey, out var mk) ? mk : null)),
            Source = (priv != null && priv.TryGetValue(EventTags.SourceKey, out var sk) ? sk : null),
            Recurrence = e.Recurrence?.ToList(),
            RecurringEventId = e.RecurringEventId,
        };
    }

    private static Event ToGoogle(CalendarEvent ev)
    {
        var priv = new Dictionary<string, string> { [EventTags.MembersKey] = EventTags.Format(ev.MemberIds) };
        if (ev.Source is not null) priv[EventTags.SourceKey] = ev.Source;
        return new Event
        {
            Summary = ev.Title,
            Location = ev.Location,
            Description = ev.Description,
            Start = ToGoogleTime(ev.Start, ev.AllDay),
            End = ToGoogleTime(ev.End, ev.AllDay),
            Recurrence = ev.Recurrence?.ToList(),
            ExtendedProperties = new Event.ExtendedPropertiesData { Private__ = priv },
            // Each adult's default notifications for the calendar apply (Payments 3 d + 1 d, School 1 d, Family 1 h).
            Reminders = new Event.RemindersData { UseDefault = true },
        };
    }

    private static EventDateTime ToGoogleTime(DateTime local, bool allDay) => allDay
        ? new EventDateTime { Date = local.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) }
        : new EventDateTime
        {
            DateTimeDateTimeOffset = new DateTimeOffset(DateTime.SpecifyKind(local, DateTimeKind.Unspecified), TimeSpan.FromHours(8)),
            TimeZone = "Asia/Singapore",
        };
}
