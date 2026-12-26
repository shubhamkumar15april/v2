using Forge.Modularity;
using Forge.Modules.Classes.Application.Attendance;
using Forge.Modules.Classes.Application.Classes;
using Forge.Modules.Classes.Application.FrontDesk;
using Forge.Modules.Classes.Endpoints;
using Forge.Modules.Classes.Infrastructure;

namespace Forge.Modules.Classes;

/// <summary>
/// Port of apps/web/src/server/features/classes.ts (classes, bookings, check-ins, attendance) and of check-out and
/// occupancy from frontdesk.ts (10 operations).
/// Enabled by <c>Forge:Migration:Modules:Classes</c>.
/// </summary>
public sealed class ClassesModule : IForgeModule
{
    public string Name => "Classes";

    public void AddServices(IServiceCollection services)
    {
        services.AddScoped<IClassStore, ClassStore>();
        services.AddScoped<ListClasses>();
        services.AddScoped<GetClass>();
        services.AddScoped<SaveClass>();
        services.AddScoped<CancelClass>();
        services.AddScoped<MarkAttendance>();
        services.AddScoped<CancelBooking>();

        services.AddScoped<IAttendanceStore, AttendanceStore>();
        services.AddScoped<ListAttendance>();
        services.AddScoped<CheckOut>();

        services.AddScoped<IFrontDeskStore, FrontDeskStore>();
        services.AddScoped<CheckIn>();
        services.AddScoped<CreateBooking>();
    }

    public void MapEndpoints(RouteGroupBuilder api)
    {
        ArgumentNullException.ThrowIfNull(api);
        ClassEndpoints.Map(api);
    }
}
