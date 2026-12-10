using FamilyDashboard.Core;
using FamilyDashboard.Core.Circulars;
using FamilyDashboard.Core.Fees;
using FamilyDashboard.Core.Goals;
using FamilyDashboard.Core.Grocery;
using FamilyDashboard.Core.Members;
using FamilyDashboard.Core.School;
using FamilyDashboard.Core.Tasks;
using FamilyDashboard.Core.Trips;
using Microsoft.EntityFrameworkCore;

namespace FamilyDashboard.Infrastructure.Data;

public class AppDbContext(DbContextOptions<AppDbContext> options) : DbContext(options)
{
    public DbSet<Member> Members => Set<Member>();
    public DbSet<TaskItem> Tasks => Set<TaskItem>();
    public DbSet<ReminderOutbox> Reminders => Set<ReminderOutbox>();
    public DbSet<Fee> Fees => Set<Fee>();
    public DbSet<FeePayment> FeePayments => Set<FeePayment>();
    public DbSet<GroceryItem> Grocery => Set<GroceryItem>();
    public DbSet<Goal> Goals => Set<Goal>();
    public DbSet<Milestone> Milestones => Set<Milestone>();
    public DbSet<Trip> Trips => Set<Trip>();
    public DbSet<TripTraveller> TripTravellers => Set<TripTraveller>();
    public DbSet<Booking> Bookings => Set<Booking>();
    public DbSet<PackingItem> PackingItems => Set<PackingItem>();
    public DbSet<PreTripTaskTemplate> PreTripTemplates => Set<PreTripTaskTemplate>();
    public DbSet<SchoolPeriod> SchoolPeriods => Set<SchoolPeriod>();
    public DbSet<CircularDraft> CircularDrafts => Set<CircularDraft>();
    public DbSet<WallDevice> WallDevices => Set<WallDevice>();
    public DbSet<WallPairingCode> WallPairingCodes => Set<WallPairingCode>();
    public DbSet<TelegramLinkCode> TelegramLinkCodes => Set<TelegramLinkCode>();
    public DbSet<JobRun> JobRuns => Set<JobRun>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<Member>(e =>
        {
            e.Property(m => m.Name).HasMaxLength(40);
            e.Property(m => m.Colour).HasMaxLength(7);
            e.HasIndex(m => m.GoogleEmail).IsUnique();
            e.Ignore(m => m.Initial);
            e.Ignore(m => m.IsAdult);
        });
        b.Entity<TaskItem>(e =>
        {
            e.Property(t => t.Title).HasMaxLength(200);
            e.HasIndex(t => new { t.DoneAtUtc, t.DueAtUtc });
            e.Ignore(t => t.IsDone);
            e.Ignore(t => t.DueDate);
        });
        b.Entity<ReminderOutbox>().HasIndex(r => new { r.SentAtUtc, r.DueAtUtc });
        b.Entity<Fee>(e =>
        {
            e.Property(f => f.Amount).HasConversion<double>();
            e.Ignore(f => f.IsClosed);
        });
        b.Entity<FeePayment>().Property(p => p.Amount).HasConversion<double>();
        b.Entity<GroceryItem>().Property(g => g.Name).HasMaxLength(80);
        b.Entity<Goal>(e =>
        {
            e.HasMany(g => g.Milestones).WithOne().HasForeignKey(m => m.GoalId).OnDelete(DeleteBehavior.Cascade);
            e.Ignore(g => g.Progress);
            e.Ignore(g => g.NextMilestone);
        });
        b.Entity<Trip>(e =>
        {
            e.Property(t => t.Budget).HasConversion<double?>();
            e.HasMany(t => t.Travellers).WithOne().HasForeignKey(x => x.TripId).OnDelete(DeleteBehavior.Cascade);
            e.HasMany(t => t.Bookings).WithOne().HasForeignKey(x => x.TripId).OnDelete(DeleteBehavior.Cascade);
            e.HasMany(t => t.Packing).WithOne().HasForeignKey(x => x.TripId).OnDelete(DeleteBehavior.Cascade);
            e.Ignore(t => t.Nights);
            e.Ignore(t => t.BookedCost);
        });
        b.Entity<TripTraveller>().HasKey(x => new { x.TripId, x.MemberId });
        b.Entity<Booking>().Property(x => x.Cost).HasConversion<double?>();
        b.Entity<WallDevice>().HasIndex(w => w.TokenHash).IsUnique();
        b.Entity<WallPairingCode>().HasKey(w => w.Code);
        b.Entity<TelegramLinkCode>().HasKey(t => t.Code);
        b.Entity<JobRun>().HasKey(j => new { j.JobName, j.PeriodKey });
    }
}
