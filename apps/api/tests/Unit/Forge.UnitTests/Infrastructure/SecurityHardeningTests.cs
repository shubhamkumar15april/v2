using System.Net;
using FluentAssertions;
using Forge.Infrastructure.Observability;
using Forge.Infrastructure.Options;
using Forge.Infrastructure.Outbound;
using Forge.Infrastructure.Security;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Options;

namespace Forge.UnitTests.Infrastructure;

public sealed class SecurityHardeningTests
{
    // Same table as apps/web/tests/unit/server/platform/outbound-ipv6.test.ts.
    [Theory]
    [InlineData("::")]
    [InlineData("::1")]
    [InlineData("0:0:0:0:0:0:0:1")]
    [InlineData("::127.0.0.1")]
    [InlineData("::ffff:10.0.0.1")]
    [InlineData("::ffff:7f00:1")]
    [InlineData("fe80::1")]
    [InlineData("fe81::1")]
    [InlineData("fe8f::1")]
    [InlineData("febf::1")]
    [InlineData("fec0::1")]
    [InlineData("feff::1")]
    [InlineData("fc00::1")]
    [InlineData("fd12:3456::1")]
    [InlineData("ff02::1")]
    [InlineData("64:ff9b::a9fe:a9fe")]
    [InlineData("64:ff9b::169.254.169.254")]
    [InlineData("64:ff9b:1::8.8.8.8")]
    [InlineData("2002:a9fe:a9fe::1")]
    [InlineData("2002:7f00:1::")]
    [InlineData("2001::1")]
    [InlineData("2001:0:4136:e378::1")]
    [InlineData("2001:db8::1")]
    [InlineData("3fff::1")]
    [InlineData("100::1")]
    [InlineData("1:2:3")]
    [InlineData("::g")]
    [InlineData("1::2::3")]
    public void Ssrf_guard_blocks_non_public_ipv6(string host)
    {
        OutboundGuard.IsNonPublicIp(host).Should().BeTrue();
        OutboundGuard.IsNonPublicIp($"[{host}]").Should().BeTrue();
    }

    [Theory]
    [InlineData("2606:4700::1111")]
    [InlineData("2a00:1450:4001:80b::200e")]
    [InlineData("64:ff9b::8.8.8.8")]
    [InlineData("2002:808:808::1")]
    [InlineData("::ffff:8.8.8.8")]
    public void Ssrf_guard_allows_public_ipv6(string host) => OutboundGuard.IsNonPublicIp(host).Should().BeFalse();

    [Theory]
    [InlineData("fe81::1")]
    [InlineData("fec0::1")]
    [InlineData("64:ff9b::a9fe:a9fe")]
    [InlineData("2002:a00:1::1")]
    public void Connect_time_rule_rejects_embedded_internal_addresses(string address) =>
        OutboundGuard.IsAllowedAddress(IPAddress.Parse(address), allowPrivateLan: true).Should().BeFalse();

    /// <summary>F-13: a public name that resolves here is judged by its address, not its name.</summary>
    [Theory]
    [InlineData("127.0.0.1", false, false)]
    [InlineData("127.0.0.1", true, false)]
    [InlineData("::1", false, false)]
    [InlineData("169.254.169.254", true, false)]
    [InlineData("192.168.1.66", false, false)]
    [InlineData("192.168.1.66", true, true)]
    [InlineData("93.184.216.34", false, true)]
    public void Connect_time_rule_judges_the_resolved_address(string address, bool allowPrivateLan, bool allowed) =>
        OutboundGuard.IsAllowedAddress(IPAddress.Parse(address), allowPrivateLan).Should().Be(allowed);

    [Theory]
    [InlineData("/api/v1/privacy-exports/abc123", "/api/v1/privacy-exports/[redacted]")]
    [InlineData("/API/V1/webhooks/media/0123456789abcdef", "/api/v1/webhooks/media/[redacted]")]
    [InlineData("/api/v1/webhooks/media/", "/api/v1/webhooks/media/")]
    [InlineData("/api/v1/webhooks/payments/br_1", "/api/v1/webhooks/payments/br_1")]
    [InlineData("/api/v1/members", "/api/v1/members")]
    [InlineData(null, "")]
    public void Secret_path_tokens_are_redacted_for_logs(string? path, string expected) =>
        SensitivePaths.Redact(path).Should().Be(expected);

    [Fact]
    public void Unprocessed_forwarded_for_from_an_untrusted_peer_is_ignored_when_proxies_are_configured()
    {
        var options = new ForgeOptions { Http = { TrustProxy = true } };
        options.Http.KnownNetworks.Add("172.30.10.0/24");
        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = IPAddress.Parse("203.0.113.9");
        context.Request.Headers["X-Forwarded-For"] = "1.2.3.4";

        new ClientAddressResolver(Options.Create(options)).Resolve(context).Should().Be("203.0.113.9");
    }

    [Fact]
    public void Processed_forwarded_for_uses_the_resolved_client()
    {
        var options = new ForgeOptions { Http = { TrustProxy = true } };
        options.Http.KnownNetworks.Add("172.30.10.0/24");
        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = IPAddress.Parse("::ffff:198.51.100.7");
        context.Request.Headers["X-Original-For"] = "172.30.10.2:5000";

        new ClientAddressResolver(Options.Create(options)).Resolve(context).Should().Be("198.51.100.7");
    }

    [Fact]
    public void Without_proxy_lists_the_rightmost_hop_is_used_like_the_bff()
    {
        var options = new ForgeOptions { Http = { TrustProxy = true } };
        var context = new DefaultHttpContext();
        context.Request.Headers["X-Forwarded-For"] = "1.2.3.4, 9.9.9.9";

        new ClientAddressResolver(Options.Create(options)).Resolve(context).Should().Be("9.9.9.9");
    }
}
