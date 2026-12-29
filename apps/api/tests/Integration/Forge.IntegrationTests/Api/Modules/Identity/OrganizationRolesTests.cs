using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using Forge.Application.Abstractions;
using Forge.Infrastructure.Crypto;
using Forge.IntegrationTests.Api.Pipeline;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Forge.IntegrationTests.Api.Modules.Identity;

/// <summary>
/// The organization with its roles in force, as apps/web/tests/database/organization-roles.test.ts checks them in the
/// BFF: who may give what to whom, that nobody gets further than they were given, that one organization never reaches
/// another, that a change counts from the next request, and what one may do with one's own account.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed partial class OrganizationRolesTests(ApiDatabase database) : IAsyncLifetime
{
    private const string Password = "Seeded-Password-42";
    private const string Other = "Another-Password-43";
    private static readonly AppSecret Secret = new(ApiDatabase.AppSecretValue);
    private readonly FakeGoTrue _goTrue = new();
    private readonly string _organization = $"org_{Guid.NewGuid():N}";
    private readonly string _suffix = Guid.NewGuid().ToString("N")[..8];
    private ForgeApiFactory _factory = null!;
    private HttpClient _http = null!;
    private Person _head = null!;
    private string _main = null!;
    private string _north = null!;

    public async ValueTask InitializeAsync()
    {
        await _goTrue.StartAsync();
        _goTrue.UserCreated = (id, email) => database.ExecuteAsync(
            "INSERT INTO auth.users (id,email,raw_app_meta_data) VALUES (@id::uuid,@email,jsonb_build_object('forge_operation',@operation::text))",
            ("id", id.ToString()), ("email", email), ("operation", _goTrue.OperationOf(email)));
        _factory = Factory("on");
        _http = _factory.CreateApiClient();
        await database.ExecuteAsync("DELETE FROM forge.auth_throttles");
        await database.ExecuteAsync("INSERT INTO forge.organizations (id,name) VALUES (@o,'Iron Gym')", ("o", _organization));
        _main = await BranchAsync("Main", _organization);
        _north = await BranchAsync("North", _organization);
        _head = await PersonAsync("head", _organization, "org_head", null, _main, _north);
    }

    public async ValueTask DisposeAsync()
    {
        _http.Dispose();
        await _factory.DisposeAsync();
        await _goTrue.DisposeAsync();
    }

    [Fact]
    public async Task The_page_opens_with_what_one_may_see_and_give()
    {
        var manager = await PersonAsync("manager", _organization, "manager", _main, _main);
        await PersonAsync("north", _organization, "manager", _north, _north);
        var desk = await PersonAsync("desk", _organization, "reception", _main, _main);

        var page = await _head.OkAsync("GET", "/organization?include=assignments,invitations");
        page.GetProperty("canRename").GetBoolean().Should().BeTrue();
        page.GetProperty("rolesReady").GetBoolean().Should().BeTrue();
        Strings(page.GetProperty("branches"), "id").Should().BeEquivalentTo(_main, _north);
        Strings(page.GetProperty("assignable"), "role").Should().Equal("org_head", "owner", "manager", "reception");
        page.GetProperty("included").GetProperty("assignments").GetProperty("items").GetArrayLength().Should().Be(4);

        var own = await manager.OkAsync("GET", "/organization?include=assignments");
        own.GetProperty("canRename").GetBoolean().Should().BeFalse();
        Strings(own.GetProperty("branches"), "id").Should().Equal(_main);
        Strings(own.GetProperty("assignable"), "role").Should().Equal("reception");
        Strings(own.GetProperty("included").GetProperty("assignments").GetProperty("items"), "displayName").Should().NotContain("north");
        (await desk.SendAsync("GET", "/organization")).Status.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task Nobody_gives_or_ends_a_role_above_their_own_or_outside_their_branches()
    {
        var ownerAll = await PersonAsync("owner-all", _organization, "owner", null, _main, _north);
        var ownerMain = await PersonAsync("owner-main", _organization, "owner", _main, _main);
        var manager = await PersonAsync("manager", _organization, "manager", _main, _main);
        var north = await PersonAsync("north", _organization, "manager", _north, _north);
        var desk = await PersonAsync("desk", _organization, "reception", _main, _main);

        foreach (var (by, role, branch) in new[]
                 {
                     (ownerAll, "org_head", null), (ownerAll, "owner", null), (ownerAll, "owner", _main), (ownerMain, "manager", _north),
                     (ownerMain, "manager", null), (manager, "manager", _main), (manager, "owner", _main), (manager, "reception", _north), (desk, "reception", _main),
                 })
        {
            (await GiveAsync(by, desk.UserId, role, branch)).Status.Should().Be(HttpStatusCode.Forbidden, $"{by.Name} gives {role} in {branch}");
            (await InviteAsync(by, "someone", role, branch)).Status.Should().Be(HttpStatusCode.Forbidden, $"{by.Name} invites a {role} to {branch}");
        }

        (await GiveAsync(ownerAll, ownerAll.UserId, "manager", null)).Status.Should().Be(HttpStatusCode.Forbidden, "nobody changes their own access");
        (await EndAsync(_head, await AssignmentAsync(_head))).Status.Should().Be(HttpStatusCode.Forbidden);
        (await EndAsync(ownerAll, await AssignmentAsync(_head))).Status.Should().Be(HttpStatusCode.Forbidden);
        (await EndAsync(manager, await AssignmentAsync(ownerMain))).Status.Should().Be(HttpStatusCode.Forbidden);
        (await EndAsync(manager, await AssignmentAsync(north))).Status.Should().Be(HttpStatusCode.NotFound, "another branch's assignment is not even there");
        (await manager.SendAsync("POST", "/auth/switch-branch", $$"""{"branchId":"{{_north}}"}""")).Status.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task A_permission_is_switched_on_for_one_person_and_only_by_who_has_it()
    {
        var owner = await PersonAsync("owner", _organization, "owner", _main, _main);
        var manager = await PersonAsync("manager", _organization, "manager", _main, _main);
        var row = await AssignmentAsync(manager);
        (await manager.SendAsync("GET", "/audit")).Status.Should().Be(HttpStatusCode.Forbidden);
        (await ChangeAsync(owner, row, """{"audit.read":true}""")).Status.Should().Be(HttpStatusCode.Forbidden, "an Owner may only once somebody lets them");
        var changed = await ChangeAsync(_head, row, """{"audit.read":true}""");
        changed.Status.Should().Be(HttpStatusCode.OK);
        (await manager.SendAsync("GET", "/audit")).Status.Should().Be(HttpStatusCode.OK, "from the next request");
        (await ChangeAsync(_head, row, """{"audit.read":null}""")).Status.Should().Be(HttpStatusCode.PreconditionFailed);
        (await ChangeAsync(_head, changed.Body, """{"audit.read":null}""")).Body.GetProperty("permissions").EnumerateObject().Should().BeEmpty();
        (await manager.SendAsync("GET", "/audit")).Status.Should().Be(HttpStatusCode.Forbidden);

        var allowed = await ChangeAsync(_head, await AssignmentAsync(owner), """{"roles.permissions":true,"payments.refund":false}""");
        allowed.Status.Should().Be(HttpStatusCode.OK);
        var latest = await AssignmentAsync(manager, owner);
        latest.GetProperty("canChangePermissions").GetBoolean().Should().BeTrue();
        (await ChangeAsync(owner, latest, """{"payments.refund":true}""")).Status.Should().Be(HttpStatusCode.Forbidden, "it was taken from the Owner");
        foreach (var fixedOne in new[] { """{"members.read":false}""", """{"organization.manage":true}""", """{"no.such":true}""", "{}" })
        {
            (await ChangeAsync(_head, latest, fixedOne)).Status.Should().Be(HttpStatusCode.UnprocessableEntity, fixedOne);
        }
    }

    [Fact]
    public async Task Changes_need_the_password_and_the_last_role_signs_out()
    {
        var desk = await PersonAsync("desk", _organization, "reception", _main, _main);
        var row = await AssignmentAsync(desk);
        var id = row.GetProperty("id").GetString();
        var none = await _head.SendAsync("POST", $"/role-assignments/{id}/revoke", "{}");
        Code(none.Body).Should().Be("step-up-required");
        (await _head.SendAsync("POST", $"/role-assignments/{id}/revoke", """{"currentPassword":"not the password"}""")).Status.Should().Be(HttpStatusCode.Forbidden);

        (await GiveAsync(_head, desk.UserId, "manager", _north)).Status.Should().Be(HttpStatusCode.Created);
        Code((await GiveAsync(_head, desk.UserId, "manager", _north)).Body).Should().Be("already-assigned");
        (await desk.SendAsync("GET", "/users")).Status.Should().Be(HttpStatusCode.Forbidden, "still the desk in Main");
        await desk.OkAsync("POST", "/auth/switch-branch", $$"""{"branchId":"{{_north}}"}""");
        (await desk.OkAsync("GET", "/session")).GetProperty("user").GetProperty("role").GetString().Should().Be("manager");
        (await InviteAsync(desk, "somebody", "reception", _main)).Status.Should().Be(HttpStatusCode.Forbidden, "a right in North does not reach Main");

        var rows = (await _head.OkAsync("GET", $"/role-assignments?q={desk.Email}")).GetProperty("items").EnumerateArray().ToList();
        rows.Should().HaveCount(2);
        foreach (var held in rows)
        {
            (await EndAsync(_head, held)).Status.Should().Be(HttpStatusCode.OK);
        }

        (await desk.SendAsync("GET", "/overview")).Status.Should().Be(HttpStatusCode.Unauthorized);
        (await database.ScalarAsync<string>("SELECT status FROM forge.organization_memberships WHERE user_id=@u", null, ("u", desk.UserId))).Should().Be("ended");
    }

    [Fact]
    public async Task An_Organization_Head_remains()
    {
        var second = await PersonAsync("second", _organization, "org_head", null, _main, _north);
        (await EndAsync(second, await AssignmentAsync(_head))).Status.Should().Be(HttpStatusCode.OK);
        (await _head.SendAsync("GET", "/organization")).Status.Should().Be(HttpStatusCode.Unauthorized);
        (await EndAsync(second, await AssignmentAsync(second, second))).Status.Should().Be(HttpStatusCode.Forbidden);
        (await database.ScalarAsync<long>(
            "SELECT count(*) FROM forge.role_assignments WHERE organization_id=@o AND role_key='org_head' AND revoked_at IS NULL", null, ("o", _organization)))
            .Should().Be(1);
    }

    [Fact]
    public async Task The_Head_hands_the_role_over_in_one_step()
    {
        var owner = await PersonAsync("next", _organization, "owner", null, _main, _north);
        var manager = await PersonAsync("manager", _organization, "manager", _main, _main);
        Task<Answer> HandAsync(Person by, string userId, string handOver = "true", string secret = Password) => by.SendAsync(
            "POST", "/role-assignments", $$"""{"userId":"{{userId}}","role":"org_head","branchId":null,"handOver":{{handOver}},"currentPassword":"{{secret}}"}""");

        (await HandAsync(_head, owner.UserId, secret: "wrong")).Status.Should().Be(HttpStatusCode.Forbidden);
        (await HandAsync(_head, owner.UserId, "\"yes\"")).Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        (await HandAsync(owner, manager.UserId)).Status.Should().Be(HttpStatusCode.Forbidden, "an Owner may not");
        (await HandAsync(_head, owner.UserId)).Status.Should().Be(HttpStatusCode.Created);
        (await HandAsync(_head, manager.UserId)).Status.Should().Be(HttpStatusCode.Forbidden, "it is no longer theirs");
        (await _head.OkAsync("GET", "/session")).GetProperty("user").GetProperty("roles")[0].GetProperty("key").GetString().Should().Be("owner");
        (await database.ScalarAsync<string>(
            "SELECT string_agg(user_id,',') FROM forge.role_assignments WHERE organization_id=@o AND role_key='org_head' AND revoked_at IS NULL", null, ("o", _organization)))
            .Should().Be(owner.UserId);
    }

    [Fact]
    public async Task Without_a_Head_nobody_changes_roles()
    {
        var owner = await PersonAsync("alone", _organization, "owner", null, _main, _north);
        var desk = await PersonAsync("desk", _organization, "reception", _main, _main);
        await database.ExecuteAsync("UPDATE forge.role_assignments SET role_key='owner' WHERE organization_id=@o AND role_key='org_head'", ("o", _organization));
        (await owner.OkAsync("GET", "/organization")).GetProperty("rolesReady").GetBoolean().Should().BeFalse();
        var answer = await GiveAsync(owner, desk.UserId, "manager", _main);
        answer.Status.Should().Be(HttpStatusCode.Conflict);
        answer.Body.GetProperty("type").GetString().Should().EndWith("organization-head-missing");
    }

    [Fact]
    public async Task An_invitation_works_once_for_its_role_and_place()
    {
        var visitor = Visitor();
        var used = await InviteAsync(_head, "newcomer", "reception", _main);
        used.Status.Should().Be(HttpStatusCode.Created);
        var token = used.Body.GetProperty("token").GetString()!;
        var look = await visitor.OkAsync("POST", "/auth/invitations/lookup", Token(token));
        look.GetProperty("organizationName").GetString().Should().Be("Iron Gym");
        look.GetProperty("hasAccount").GetBoolean().Should().BeFalse();
        var code = await JoinCodeAsync(visitor, token, "newcomer");
        (await visitor.SendAsync("POST", "/auth/invitations/accept", Token(token, "short", code))).Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        await visitor.OkAsync("POST", "/auth/invitations/accept", Token(token, Password, code));
        Code((await visitor.SendAsync("POST", "/auth/invitations/accept", Token(token, Password, code))).Body).Should().Be("invitation-invalid");
        visitor.SignedIn.Should().BeFalse("accepting signs nobody in");
        var newcomer = await SignInAsync("newcomer", Email("newcomer"), Password);
        var session = await newcomer.OkAsync("GET", "/session?include=branches");
        session.GetProperty("user").GetProperty("role").GetString().Should().Be("reception");
        Strings(session.GetProperty("included").GetProperty("branches").GetProperty("items"), "id").Should().Equal(_main);

        var withdrawn = (await InviteAsync(_head, "later", "reception", _main)).Body;
        Code((await InviteAsync(_head, "later", "reception", _main)).Body).Should().Be("already-invited");
        var north = await PersonAsync("north", _organization, "manager", _north, _north);
        var withdraw = $"/invitations/{withdrawn.GetProperty("invitation").GetProperty("id").GetString()}/revoke";
        (await north.SendAsync("POST", withdraw)).Status.Should().Be(HttpStatusCode.NotFound);
        await _head.OkAsync("POST", withdraw);
        (await LookAsync(withdrawn)).Should().Be(HttpStatusCode.NotFound);

        var late = (await InviteAsync(_head, "later", "reception", _main)).Body;
        await database.ExecuteAsync("UPDATE forge.invitations SET expires_at=now()-interval '1 minute' WHERE organization_id=@o AND accepted_at IS NULL", ("o", _organization));
        (await LookAsync(late)).Should().Be(HttpStatusCode.NotFound);

        // It is worth what its sender may still give.
        var manager = await PersonAsync("manager", _organization, "manager", _main, _main);
        var orphan = (await InviteAsync(manager, "orphan", "reception", _main)).Body;
        (await LookAsync(orphan)).Should().Be(HttpStatusCode.OK);
        (await EndAsync(_head, await AssignmentAsync(manager))).Status.Should().Be(HttpStatusCode.OK);
        (await LookAsync(orphan)).Should().Be(HttpStatusCode.NotFound);

        // Somebody with an account joins with its password.
        var second = (await InviteAsync(_head, "north", "reception", _main)).Body.GetProperty("token").GetString()!;
        (await visitor.SendAsync("POST", "/auth/invitations/accept", Token(second, Other))).Status.Should().Be(HttpStatusCode.Unauthorized);
        await visitor.OkAsync("POST", "/auth/invitations/accept", Token(second, Password));
        Strings((await north.OkAsync("GET", "/session?include=branches")).GetProperty("included").GetProperty("branches").GetProperty("items"), "id")
            .Should().BeEquivalentTo(_main, _north);

        async Task<HttpStatusCode> LookAsync(JsonElement created) =>
            (await visitor.SendAsync("POST", "/auth/invitations/lookup", Token(created.GetProperty("token").GetString()!))).Status;
    }

    [Fact]
    public async Task Only_somebody_who_reads_the_invited_address_sets_the_password()
    {
        // Whoever holds the link, its sender for one, sees that a code is needed and never gets it.
        var address = Email("newcomer");
        var holder = Visitor();
        var first = (await InviteAsync(_head, "newcomer", "reception", _main)).Body;
        var token = first.GetProperty("token").GetString()!;
        var look = await holder.OkAsync("POST", "/auth/invitations/lookup", Token(token));
        look.GetProperty("emailCodes").GetBoolean().Should().BeTrue();
        _goTrue.SentCodes.Should().BeEmpty("opening the link sends nothing");
        (await holder.SendAsync("POST", "/auth/invitations/accept", Token(token, Other))).Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        (await holder.SendAsync("POST", "/auth/invitations/accept", Token(token, Other, "000000"))).Status.Should().Be(HttpStatusCode.Unauthorized);
        (await holder.SendAsync("POST", "/auth/invitations/lookup", $$"""{"token":"{{token}}","sendCode":"yes"}""")).Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        var asked = await holder.OkAsync("POST", "/auth/invitations/lookup", $$"""{"token":"{{token}}","sendCode":true}""");
        asked.GetRawText().Should().NotContain(_goTrue.SentCodes[$"email:{address}"]);
        (await holder.SendAsync("POST", "/auth/invitations/accept", Token(token, Other, "000000"))).Status.Should().Be(HttpStatusCode.Unauthorized);
        _goTrue.PasswordOf(address).Should().NotBe(Other);
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.users WHERE email=@e", null, ("e", address))).Should().Be(0);

        // An unfinished attempt is in nobody's way: not of a second invitation, and not of the right code.
        await _head.OkAsync("POST", $"/invitations/{first.GetProperty("invitation").GetProperty("id").GetString()}/revoke");
        var again = (await InviteAsync(_head, "newcomer", "reception", _main)).Body.GetProperty("token").GetString()!;
        await ForgetAttemptsAsync();
        await holder.OkAsync("POST", "/auth/invitations/accept", Token(again, Password, await JoinCodeAsync(holder, again, "newcomer")));
        var newcomer = await SignInAsync("newcomer", address, Password);
        (await newcomer.OkAsync("GET", "/me/account")).GetProperty("emailVerifiedAt").GetString().Should().NotBeNullOrEmpty();
    }

    [Fact]
    public async Task Guessing_the_code_of_an_invitation_stops()
    {
        var visitor = Visitor();
        var token = (await InviteAsync(_head, "guess", "reception", _main)).Body.GetProperty("token").GetString()!;
        var code = await JoinCodeAsync(visitor, token, "guess");
        async Task<Answer> GuessAsync(string value) => await visitor.SendAsync("POST", "/auth/invitations/accept", Token(token, Other, value));
        for (var attempt = 0; attempt < 5; attempt++)
        {
            (await GuessAsync("000000")).Status.Should().Be(HttpStatusCode.Unauthorized);
        }

        (await GuessAsync(code)).Status.Should().Be(HttpStatusCode.TooManyRequests, "too many in a minute");

        // Spread over a day, they still add up.
        await database.ExecuteAsync("UPDATE forge.auth_throttles SET minute=minute-interval '1 hour',attempts=11");
        await database.ExecuteAsync("INSERT INTO forge.auth_throttles (bucket,minute,attempts) SELECT bucket,minute-interval '1 hour',10 FROM forge.auth_throttles");
        var last = await GuessAsync(code);
        last.Status.Should().Be(HttpStatusCode.TooManyRequests);
        last.Body.GetProperty("detail").GetString().Should().Contain("tomorrow");
        await database.ExecuteAsync("UPDATE forge.auth_throttles SET minute=minute-interval '1 day'");
        (await GuessAsync(code)).Status.Should().Be(HttpStatusCode.OK, "a day later");
    }

    [Fact]
    public async Task An_Owner_makes_the_login_for_somebody_who_never_finished_joining()
    {
        var token = (await InviteAsync(_head, "half-way", "reception", _main)).Body.GetProperty("token").GetString()!;
        await JoinCodeAsync(Visitor(), token, "half-way");
        var made = await _head.SendAsync(
            "POST", "/users", Json(("email", Email("half-way")), ("displayName", "Half Way"), ("role", "reception"), ("currentPassword", Password)));
        made.Status.Should().Be(HttpStatusCode.Created);
        await SignInAsync("half-way", Email("half-way"), made.Body.GetProperty("temporaryPassword").GetString()!);
    }

    [Fact]
    public async Task Comparing_and_listing_accounts_reach_only_the_branches_where_one_may()
    {
        var both = await PersonAsync("both", _organization, "owner", _main, _main);
        await PersonAsync("manager-main", _organization, "manager", _main, _main);
        await PersonAsync("manager-north", _organization, "manager", _north, _north);
        (await GiveAsync(_head, both.UserId, "reception", _north)).Status.Should().Be(HttpStatusCode.Created);
        (await ComparedAsync(both)).Should().Equal(_main);
        (await ListedAsync(both)).Should().Contain(Email("manager-main")).And.NotContain(Email("manager-north"));
        (await ComparedAsync(_head)).Should().BeEquivalentTo(_main, _north);

        // As an Owner there too, both are theirs to compare.
        (await GiveAsync(_head, both.UserId, "owner", _north)).Status.Should().Be(HttpStatusCode.Created);
        (await ComparedAsync(both)).Should().BeEquivalentTo(_main, _north);
        (await ListedAsync(both)).Should().Contain(Email("manager-north"));

        static async Task<List<string?>> ComparedAsync(Person by) => Strings((await by.OkAsync("GET", "/branches/overview")).GetProperty("items"), "branchId");
        static async Task<List<string?>> ListedAsync(Person by) => Strings((await by.OkAsync("GET", "/users?scope=all&limit=100")).GetProperty("items"), "email");
    }

    [Fact]
    public async Task A_role_change_is_in_the_log_of_the_branch_it_is_for()
    {
        // The Head works in Main all along.
        await _head.OkAsync("POST", "/auth/switch-branch", $$"""{"branchId":"{{_main}}"}""");
        var invitation = (await InviteAsync(_head, "logged", "reception", _north)).Body.GetProperty("invitation").GetProperty("id").GetString()!;
        await _head.OkAsync("POST", $"/invitations/{invitation}/revoke");
        (await LoggedInAsync("invitation.created", invitation)).Should().Be(_north);
        (await LoggedInAsync("invitation.revoked", invitation)).Should().Be(_north);

        var desk = await PersonAsync("desk", _organization, "reception", _main, _main);
        var given = await GiveAsync(_head, desk.UserId, "manager", _north);
        given.Status.Should().Be(HttpStatusCode.Created);
        (await ChangeAsync(_head, given.Body, """{"audit.read":true}""")).Status.Should().Be(HttpStatusCode.OK);
        (await EndAsync(_head, given.Body)).Status.Should().Be(HttpStatusCode.OK);
        foreach (var action in new[] { "role.assigned", "role.permissions_changed", "role.revoked" })
        {
            (await LoggedInAsync(action, desk.UserId)).Should().Be(_north, action);
        }

        // The same through Accounts, where a person's branches are set in one go.
        var account = (await _head.OkAsync("GET", $"/users?scope=all&q={desk.Email}")).GetProperty("items")[0];
        var moved = await _head.SendAsync(
            "PUT", $"/users/{desk.UserId}/branches", $$"""{"branchIds":["{{_main}}","{{_north}}"],"currentPassword":"{{Password}}"}""",
            account.GetProperty("version").GetInt32());
        moved.Status.Should().Be(HttpStatusCode.OK);
        (await LoggedInAsync("role.assigned", desk.UserId)).Should().Be($"{_north},{_north}");

        Task<string?> LoggedInAsync(string action, string entityId) => database.ScalarAsync<string>(
            "SELECT string_agg(branch_id,',') FROM forge.audit_events WHERE action=@a AND entity_id=@e", null, ("a", action), ("e", entityId));
    }

    [Fact]
    public async Task Leaving_one_organization_ends_nothing_in_another()
    {
        var elsewhere = $"org_{Guid.NewGuid():N}";
        await database.ExecuteAsync("INSERT INTO forge.organizations (id,name) VALUES (@o,'Second gym')", ("o", elsewhere));
        var far = await BranchAsync("Elsewhere", elsewhere);
        var traveller = await PersonAsync("traveller", _organization, "manager", _main, _main);
        await database.ExecuteAsync(
            """
            INSERT INTO forge.organization_memberships (organization_id,user_id) VALUES (@o,@u);
            INSERT INTO forge.role_assignments (id,organization_id,user_id,role_key) VALUES (@i,@o,@u,'org_head');
            INSERT INTO forge.user_branches (user_id,branch_id) VALUES (@u,@b);
            """,
            ("i", $"ras_{Guid.NewGuid():N}"), ("o", elsewhere), ("u", traveller.UserId), ("b", far));
        await traveller.OkAsync("POST", "/auth/switch-branch", $$"""{"branchId":"{{far}}"}""");
        (await EndAsync(_head, await AssignmentAsync(traveller))).Status.Should().Be(HttpStatusCode.OK);
        (await traveller.OkAsync("GET", "/session")).GetProperty("branchId").GetString().Should().Be(far);
        (await traveller.SendAsync("GET", "/organization")).Status.Should().Be(HttpStatusCode.OK);
        (await database.ScalarAsync<string>("SELECT role FROM forge.users WHERE id=@u", null, ("u", traveller.UserId))).Should().Be("owner", "what is left is the Head's role");
    }

    [Fact]
    public async Task One_organization_never_reaches_another()
    {
        var elsewhere = $"org_{Guid.NewGuid():N}";
        await database.ExecuteAsync("INSERT INTO forge.organizations (id,name) VALUES (@o,'Second gym')", ("o", elsewhere));
        var far = await BranchAsync("Elsewhere", elsewhere);
        var stranger = await PersonAsync("stranger", elsewhere, "org_head", null, far);
        var desk = await PersonAsync("desk", _organization, "reception", _main, _main);

        var page = await stranger.OkAsync("GET", "/organization?include=assignments");
        page.GetProperty("name").GetString().Should().Be("Second gym");
        Strings(page.GetProperty("branches"), "id").Should().Equal(far);
        Strings(page.GetProperty("included").GetProperty("assignments").GetProperty("items"), "userId").Should().Equal(stranger.UserId);
        (await EndAsync(stranger, await AssignmentAsync(desk))).Status.Should().Be(HttpStatusCode.NotFound);
        (await ChangeAsync(stranger, await AssignmentAsync(desk), """{"attendance.override":true}""")).Status.Should().Be(HttpStatusCode.NotFound);
        (await GiveAsync(stranger, desk.UserId, "reception", far)).Status.Should().Be(HttpStatusCode.NotFound, "no person of theirs");
        (await InviteAsync(stranger, "far", "manager", _main)).Status.Should().Be(HttpStatusCode.NotFound);
        (await stranger.SendAsync("POST", "/auth/switch-branch", $$"""{"branchId":"{{_main}}"}""")).Status.Should().BeOneOf([HttpStatusCode.Forbidden, HttpStatusCode.NotFound], "with row-level security on, the branch does not even exist");
        (await stranger.OkAsync("GET", $"/role-assignments?q={desk.Email}")).GetProperty("items").GetArrayLength().Should().Be(0);
        (await stranger.OkAsync("GET", $"/users?scope=all&q={desk.Email}")).GetProperty("items").GetArrayLength().Should().Be(0);

        // An account in two organizations is changed by neither alone.
        await database.ExecuteAsync("INSERT INTO forge.organization_memberships (organization_id,user_id) VALUES (@o,@u)", ("o", elsewhere), ("u", desk.UserId));
        await database.ExecuteAsync(
            "INSERT INTO forge.role_assignments (id,organization_id,user_id,role_key) VALUES (@i,@o,@u,'manager')",
            ("i", $"ras_{Guid.NewGuid():N}"), ("o", elsewhere), ("u", desk.UserId));
        (await _head.SendAsync("PATCH", $"/users/{desk.UserId}", """{"status":"disabled"}""", version: 1)).Status.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task The_Head_renames_the_organization_once_for_each_version()
    {
        var owner = await PersonAsync("owner", _organization, "owner", null, _main, _north);
        var version = (await _head.OkAsync("GET", "/organization")).GetProperty("version").GetInt32();
        (await owner.SendAsync("PATCH", "/organization", """{"name":"Mine"}""", version)).Status.Should().Be(HttpStatusCode.Forbidden);
        (await _head.SendAsync("PATCH", "/organization", """{"name":"Iron House"}""", version)).Body.GetProperty("name").GetString().Should().Be("Iron House");
        (await _head.SendAsync("PATCH", "/organization", """{"name":"Iron House"}""", version)).Status.Should().Be(HttpStatusCode.PreconditionFailed);
    }

    [Fact]
    public async Task One_changes_ones_own_account_and_signs_other_devices_out()
    {
        var owner = await PersonAsync("owner", _organization, "owner", null, _main, _north);
        var account = await owner.OkAsync("GET", "/me/account");
        account.GetProperty("roles")[0].GetProperty("roleName").GetString().Should().Be("Owner");
        account.GetProperty("emailVerifiedAt").ValueKind.Should().Be(JsonValueKind.Null);
        (await owner.SendAsync("PATCH", "/me/account", """{"displayName":"Olive"}""", account.GetProperty("version").GetInt32()))
            .Body.GetProperty("displayName").GetString().Should().Be("Olive");

        var phone = await SignInAsync("phone", owner.Email, Password);
        var desk = await PersonAsync("desk", _organization, "reception", _main, _main);
        var sessions = (await owner.OkAsync("GET", "/me/account")).GetProperty("sessions").EnumerateArray().ToList();
        var current = sessions.Single(s => s.GetProperty("current").GetBoolean()).GetProperty("id").GetString();
        var second = sessions.Single(s => !s.GetProperty("current").GetBoolean()).GetProperty("id").GetString();
        (await owner.SendAsync("POST", $"/me/sessions/{current}/revoke")).Status.Should().Be(HttpStatusCode.Conflict);
        (await desk.SendAsync("POST", $"/me/sessions/{second}/revoke")).Status.Should().Be(HttpStatusCode.NotFound);
        await owner.OkAsync("POST", $"/me/sessions/{second}/revoke");
        (await phone.SendAsync("GET", "/overview")).Status.Should().Be(HttpStatusCode.Unauthorized);

        var tablet = await SignInAsync("tablet", owner.Email, Password);
        (await owner.SendAsync("POST", "/auth/logout", """{"scope":"planet"}""")).Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        await owner.OkAsync("POST", "/auth/logout", """{"scope":"everywhere"}""");
        (await tablet.SendAsync("GET", "/overview")).Status.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task A_code_by_email_verifies_signs_in_and_recovers_but_never_skips_the_second_step()
    {
        var owner = await PersonAsync("owner", _organization, "owner", null, _main, _north);
        var visitor = Visitor();
        foreach (var address in new[] { "nobody@example.test", owner.Email })
        {
            (await visitor.OkAsync("POST", "/auth/otp", Asks(address))).GetProperty("requested").GetBoolean().Should().BeTrue();
        }

        await owner.OkAsync("POST", "/me/email-verification");
        _goTrue.SentCodes.Keys.Should().Equal([$"email:{owner.Email}"], "nobody had proved the address yet, so only the last request sent a code");
        (await owner.SendAsync("POST", "/me/email-verification/confirm", """{"code":"000000"}""")).Status.Should().Be(HttpStatusCode.Forbidden);
        (await owner.OkAsync("POST", "/me/email-verification/confirm", $$"""{"code":"{{_goTrue.SentCodes[$"email:{owner.Email}"]}}"}"""))
            .GetProperty("emailVerifiedAt").GetString().Should().NotBeNullOrEmpty();

        await visitor.OkAsync("POST", "/auth/otp", Asks(owner.Email));
        var code = await SentAsync($"email:{owner.Email}");
        var wrong = await visitor.SendAsync("POST", "/auth/otp/verify", Answers(owner.Email, "000000"));
        var unknown = await visitor.SendAsync("POST", "/auth/otp/verify", Answers("nobody@example.test", "000000"));
        wrong.Status.Should().Be(HttpStatusCode.Unauthorized).And.Be(unknown.Status);
        Code(wrong.Body).Should().Be("invalid-code").And.Be(Code(unknown.Body));
        (await visitor.OkAsync("POST", "/auth/otp/verify", Answers(owner.Email, code))).GetProperty("user").GetProperty("id").GetString().Should().Be(owner.UserId);
        (await visitor.SendAsync("GET", "/overview")).Status.Should().Be(HttpStatusCode.OK);
        (await Visitor().SendAsync("POST", "/auth/otp/verify", Answers(owner.Email, code))).Status.Should().Be(HttpStatusCode.Unauthorized, "a code works once");

        await database.ExecuteAsync("DELETE FROM forge.auth_throttles");
        await database.ExecuteAsync("UPDATE forge.users SET mfa_enabled=true WHERE id=@u", ("u", owner.UserId));
        await visitor.OkAsync("POST", "/auth/otp", Asks(owner.Email));
        var second = await Visitor().OkAsync("POST", "/auth/otp/verify", Answers(owner.Email, await SentAsync($"email:{owner.Email}")));
        second.GetProperty("mfaRequired").GetBoolean().Should().BeTrue();
        second.GetProperty("user").ValueKind.Should().Be(JsonValueKind.Null);

        await visitor.OkAsync("POST", "/auth/recovery", Asks(owner.Email));
        var recovery = await SentAsync($"recovery:{owner.Email}");
        (await visitor.SendAsync("POST", "/auth/recovery/confirm", Answers(owner.Email, recovery, "short"))).Status.Should()
            .Be(HttpStatusCode.UnprocessableEntity, "refused before the code is spent");
        (await visitor.OkAsync("POST", "/auth/recovery/confirm", Answers(owner.Email, recovery, Other))).GetProperty("changed").GetBoolean().Should().BeTrue();
        _goTrue.PasswordOf(owner.Email).Should().Be(Other);
        (await owner.SendAsync("GET", "/overview")).Status.Should().Be(HttpStatusCode.Unauthorized, "every session ended");
        (await Visitor().OkAsync("POST", "/auth/login", $$"""{"email":"{{owner.Email}}","password":"{{Other}}"}""")).GetProperty("mfaRequired").GetBoolean().Should().BeTrue();
    }

    [Fact]
    public async Task Nobody_resets_the_two_step_sign_in_of_somebody_above_them()
    {
        var owner = await PersonAsync("owner", _organization, "owner", _main, _main);
        var other = await PersonAsync("other", _organization, "owner", null, _main, _north);
        var desk = await PersonAsync("desk", _organization, "reception", _main, _main);
        const string confirmed = $$"""{"currentPassword":"{{Password}}"}""";
        (await owner.SendAsync("POST", $"/users/{_head.UserId}/mfa-reset", confirmed)).Status.Should().Be(HttpStatusCode.Forbidden);
        (await owner.SendAsync("POST", $"/users/{other.UserId}/mfa-reset", confirmed)).Status.Should().Be(HttpStatusCode.Forbidden);
        (await owner.OkAsync("POST", $"/users/{desk.UserId}/mfa-reset", confirmed)).GetProperty("reset").GetBoolean().Should().BeTrue();
    }

    [Fact]
    public async Task Five_wrong_codes_lock_the_account()
    {
        var desk = await PersonAsync("desk", _organization, "reception", _main, _main);
        var visitor = Visitor();
        await visitor.OkAsync("POST", "/auth/recovery", Asks(desk.Email));
        var code = await SentAsync($"recovery:{desk.Email}");
        for (var attempt = 0; attempt < 5; attempt++)
        {
            (await visitor.SendAsync("POST", "/auth/recovery/confirm", Answers(desk.Email, "000000", Other))).Status.Should().Be(HttpStatusCode.Unauthorized);
        }

        await database.ExecuteAsync("DELETE FROM forge.auth_throttles");
        (await visitor.SendAsync("POST", "/auth/recovery/confirm", Answers(desk.Email, code, Other))).Status.Should().Be(HttpStatusCode.Unauthorized, "even the right one");
        _goTrue.PasswordOf(desk.Email).Should().Be(Password);
    }

    [Fact]
    public async Task Without_an_email_sender_no_code_is_offered()
    {
        await using var factory = Factory(string.Empty);
        using var http = factory.CreateApiClient();
        var visitor = new Person(http, "visitor", string.Empty, string.Empty);
        (await visitor.OkAsync("GET", "/session")).GetProperty("emailCodes").GetBoolean().Should().BeFalse();
        Code((await visitor.SendAsync("POST", "/auth/otp", Asks(_head.Email))).Body).Should().Be("email-codes-off");
        Code((await visitor.SendAsync("POST", "/auth/recovery", Asks(_head.Email))).Body).Should().Be("email-codes-off");

        // Nobody new can show that an address is theirs; somebody who has an account still joins with its password.
        var unknown = (await InviteAsync(_head, "nobody-yet", "reception", _main)).Body.GetProperty("token").GetString()!;
        (await visitor.OkAsync("POST", "/auth/invitations/lookup", Token(unknown))).GetProperty("emailCodes").GetBoolean().Should().BeFalse();
        Code((await visitor.SendAsync("POST", "/auth/invitations/lookup", $$"""{"token":"{{unknown}}","sendCode":true}""")).Body).Should().Be("email-codes-off");
        Code((await visitor.SendAsync("POST", "/auth/invitations/accept", Token(unknown, Password, "000000"))).Body).Should().Be("email-codes-off");
        await PersonAsync("known", _organization, "manager", _north, _north);
        var known = (await InviteAsync(_head, "known", "reception", _main)).Body.GetProperty("token").GetString()!;
        await visitor.OkAsync("POST", "/auth/invitations/accept", Token(known, Password));
    }

    private ForgeApiFactory Factory(string emailCodes) => new(database.RuntimeConnection, settings: new Dictionary<string, string>
    {
        ["Forge:Supabase:Url"] = _goTrue.Url.ToString(),
        ["Forge:Supabase:PublishableKey"] = "sb_publishable_test",
        ["Forge:Supabase:SecretKey"] = "sb_secret_test",
        ["FORGE_PERMISSIONS"] = "all",
        ["FORGE_EMAIL_CODES"] = emailCodes,
        ["Forge:Http:TrustProxy"] = "true",
    }, services: s => s.Replace(ServiceDescriptor.Singleton<IProviderConnectivity>(_relay)).AddSingleton<IStartupFilter, ThrottleTests.ProxyPeer>());

    private string Email(string name) => $"{name}.{_suffix}@example.test";

    private Person Visitor() => new(_http, "visitor", string.Empty, string.Empty);

    private async Task<string> BranchAsync(string name, string organization)
    {
        var id = await database.SeedBranchAsync($"{name} {_suffix}", isDefault: false);
        await database.ExecuteAsync("UPDATE forge.branches SET organization_id=@o WHERE id=@b", ("o", organization), ("b", id));
        return id;
    }

    /// <summary>Somebody with this role, signed in with their password.</summary>
    private async Task<Person> PersonAsync(string name, string organization, string role, string? branch, params string[] opens)
    {
        var userId = $"usr_{Guid.NewGuid():N}";
        await database.ExecuteAsync(
            """
            INSERT INTO auth.users (id,email) VALUES (@auth,@email);
            INSERT INTO forge.users (id,email,display_name,role,status,must_change_password,failed_login_count,security_stamp,mfa_enabled,version,created_at,auth_user_id)
            VALUES (@u,@email,@name,@legacy,'active',false,0,'stamp',false,1,now(),@auth);
            INSERT INTO forge.organization_memberships (organization_id,user_id) VALUES (@o,@u);
            INSERT INTO forge.role_assignments (id,organization_id,user_id,role_key,branch_id) VALUES (@a,@o,@u,@role,@b::text);
            INSERT INTO forge.user_branches (user_id,branch_id) SELECT @u,unnest(@opens::text[]);
            """,
            ("auth", _goTrue.AddUser(Email(name), Password)), ("email", Email(name)), ("u", userId), ("name", name), ("legacy", role == "org_head" ? "owner" : role),
            ("o", organization), ("a", $"ras_{Guid.NewGuid():N}"), ("role", role), ("b", branch), ("opens", opens));
        return await SignInAsync(name, Email(name), Password, userId);
    }

    private async Task<Person> SignInAsync(string name, string email, string password, string userId = "")
    {
        await ForgetAttemptsAsync();
        var person = new Person(_http, name, email, userId);
        await person.OkAsync("POST", "/auth/login", $$"""{"email":"{{email}}","password":"{{password}}"}""");
        return person;
    }

    private async Task<JsonElement> AssignmentAsync(Person person, Person? by = null) =>
        (await (by ?? _head).OkAsync("GET", $"/role-assignments?q={person.Email}")).GetProperty("items")[0];

    private static Task<Answer> GiveAsync(Person by, string userId, string role, string? branch) =>
        by.SendAsync("POST", "/role-assignments", Json(("userId", userId), ("role", role), ("branchId", branch), ("currentPassword", Password)));

    private static Task<Answer> EndAsync(Person by, JsonElement row) =>
        by.SendAsync("POST", $"/role-assignments/{row.GetProperty("id").GetString()}/revoke", Json(("currentPassword", Password)));

    private static Task<Answer> ChangeAsync(Person by, JsonElement row, string permissions) =>
        by.SendAsync(
            "PATCH", $"/role-assignments/{row.GetProperty("id").GetString()}", $$"""{"permissions":{{permissions}},"currentPassword":"{{Password}}"}""",
            row.GetProperty("version").GetInt32());

    private Task<Answer> InviteAsync(Person by, string name, string role, string? branch) =>
        by.SendAsync(
            "POST", "/invitations", Json(("email", Email(name)), ("displayName", name), ("role", role), ("branchId", branch), ("currentPassword", Password)));

    /// <summary>Everybody here shares one network address, which may sign in or open an invitation ten times a minute.</summary>
    private Task ForgetAttemptsAsync() => database.ExecuteAsync("DELETE FROM forge.auth_throttles");

    /// <summary>What the invited person reads in their mailbox after asking for a code.</summary>
    private async Task<string> JoinCodeAsync(Person visitor, string token, string name)
    {
        await visitor.OkAsync("POST", "/auth/invitations/lookup", $$"""{"token":"{{token}}","sendCode":true}""");
        return _goTrue.SentCodes[$"email:{Email(name)}"];
    }

    /// <summary>A code is sent after the answer has left.</summary>
    private async Task<string> SentAsync(string key)
    {
        for (var attempt = 0; attempt < 100 && !_goTrue.SentCodes.ContainsKey(key); attempt++)
        {
            await Task.Delay(50);
        }

        return _goTrue.SentCodes[key];
    }

    private static string Asks(string email) => Json(("email", email));

    private static string Answers(string email, string code, string? newPassword = null) => Json(("email", email), ("code", code), ("newPassword", newPassword));

    private static string Token(string token, string? password = null, string? code = null) => Json(("token", token), ("password", password), ("code", code));

    private static string Json(params (string Name, string? Value)[] fields) =>
        new JsonObject(fields.Select(f => KeyValuePair.Create<string, JsonNode?>(f.Name, f.Value))).ToJsonString();

    private static List<string?> Strings(JsonElement items, string property) => [.. items.EnumerateArray().Select(i => i.GetProperty(property).GetString())];

    private static string Code(JsonElement body) => body.GetProperty("type").GetString()!.Split('/')[^1];

    private sealed record Answer(HttpStatusCode Status, JsonElement Body);

    /// <summary>A browser: it keeps its cookies and sends the CSRF pair.</summary>
    private sealed class Person(HttpClient http, string name, string email, string userId)
    {
        private readonly Dictionary<string, string> _cookies = new(StringComparer.Ordinal);

        public string Name => name;

        public string Email => email;

        public string UserId => userId;

        /// <summary>The address the person's requests come from.</summary>
        public string? From { get; init; }

        public bool SignedIn => _cookies.ContainsKey("forge_session");

        public async Task<JsonElement> OkAsync(string method, string path, string? json = null)
        {
            var answer = await SendAsync(method, path, json);
            ((int)answer.Status).Should().BeInRange(200, 299, $"{name} {method} {path}: {answer.Body}");
            return answer.Body;
        }

        public async Task<Answer> SendAsync(string method, string path, string? json = null, int? version = null)
        {
            using var request = new HttpRequestMessage(new HttpMethod(method), $"/api/v1{path}");
            if (method != "GET")
            {
                _cookies["forge_csrf"] = AppSecret.NewToken();
                request.Headers.Add("X-CSRF-TOKEN", Secret.Sign($"csrf:{_cookies["forge_csrf"]}"));
                request.Json(json ?? "{}");
            }

            if (From is not null)
            {
                request.Headers.Add("X-Forwarded-For", From);
            }

            if (version is not null)
            {
                request.Headers.TryAddWithoutValidation("If-Match", $"\"{version}\"");
            }

            string[] money = ["/payments/", "/refund-requests/", "/enrollments", "/memberships/", "/expenses", "/inventory/"];
            if (method == "POST" && money.Any(start => path.StartsWith(start, StringComparison.Ordinal)))
            {
                request.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString());
            }

            if (_cookies.Count > 0)
            {
                request.Headers.Add("Cookie", string.Join("; ", _cookies.Select(c => $"{c.Key}={c.Value}")));
            }

            using var response = await http.SendAsync(request);
            foreach (var header in response.Headers.TryGetValues("Set-Cookie", out var values) ? values : [])
            {
                var pair = header.Split(';')[0];
                var separator = pair.IndexOf('=', StringComparison.Ordinal);
                if (separator == pair.Length - 1 || header.Contains("1970", StringComparison.Ordinal))
                {
                    _cookies.Remove(pair[..separator]);
                }
                else
                {
                    _cookies[pair[..separator]] = pair[(separator + 1)..];
                }
            }

            var text = await response.Content.ReadAsStringAsync();
            return new Answer(response.StatusCode, text.Length == 0 ? default : JsonDocument.Parse(text).RootElement.Clone());
        }
    }
}
