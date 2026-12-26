using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Forge.Modules.Integrations.Application;
using Forge.Modules.Integrations.Domain;
using Forge.SharedKernel.Problems;

namespace Forge.UnitTests.Modules.Integrations;

/// <summary>Razorpay-only payment webhooks: raw-body hex HMAC signatures and the real event payload shape.</summary>
public sealed class RazorpayWebhookTests
{
    private const string Secret = "whsec_forge_test_secret_12345";

    private static string Sign(string body, string secret = Secret) =>
        Convert.ToHexStringLower(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(body)));

    [Fact]
    public void Signature_accepts_only_the_raw_body_hex_hmac()
    {
        const string body = """{"event":"payment.captured"}""";
        var sig = Sign(body);
        WebhookSignature.VerifyRazorpay(body, sig, Secret).Should().BeTrue();
        WebhookSignature.VerifyRazorpay(body, sig.ToUpperInvariant(), Secret).Should().BeTrue();
        WebhookSignature.VerifyRazorpay(body, "sha256=" + sig, Secret).Should().BeFalse();
        WebhookSignature.VerifyRazorpay(body, $"t=1796823000,v1={sig}", Secret).Should().BeFalse();
        WebhookSignature.VerifyRazorpay(body + " ", sig, Secret).Should().BeFalse();
        WebhookSignature.VerifyRazorpay(body, null, Secret).Should().BeFalse();
        WebhookSignature.VerifyRazorpay(body, "not-hex", Secret).Should().BeFalse();
        WebhookSignature.VerifyRazorpay(body, Sign(body, "short-secret"), "short-secret").Should().BeFalse();
    }

    [Fact]
    public void Parse_reads_payment_order_and_notes()
    {
        var hook = RazorpayWebhook.Parse(Json("""
            {"entity":"event","event":"order.paid","payload":{
              "payment":{"entity":{"id":"pay_1","amount":50000,"currency":"inr","status":"captured","notes":{"forge_invoice_id":" inv_1 "}}},
              "order":{"entity":{"id":"order_1","receipt":"INV-7","notes":[]}}}}
            """));
        hook.ExternalEventId.Should().Be("order.paid:pay_1");
        hook.PaymentReference.Should().Be("pay_1");
        hook.AmountMinor.Should().Be(50000);
        hook.Currency.Should().Be("INR");
        hook.InvoiceId.Should().Be("inv_1");
        hook.InvoiceNumber.Should().Be("INV-7");
        hook.IsCapture.Should().BeTrue();
    }

    [Fact]
    public void Parse_rejects_bad_amounts_and_non_capture_states()
    {
        var authorized = RazorpayWebhook.Parse(Json("""
            {"event":"payment.captured","payload":{"payment":{"entity":{"id":"pay_2","amount":10.5,"currency":"INR","status":"authorized"}}}}
            """));
        authorized.AmountMinor.Should().BeNull();
        authorized.IsCapture.Should().BeFalse();

        var link = RazorpayWebhook.Parse(Json("""
            {"event":"payment_link.paid","payload":{"payment_link":{"entity":{"id":"plink_1","reference_id":"INV-9"}}}}
            """));
        link.ExternalEventId.Should().Be("payment_link.paid:plink_1");
        link.InvoiceNumber.Should().Be("INV-9");
        link.PaymentReference.Should().BeNull();

        // Two refunds of one payment are two events, each with its own amount.
        static RazorpayWebhook Refund(string refund) => RazorpayWebhook.Parse(Json($$$$$"""
            {"event":"refund.processed","payload":{"refund":{"entity":{{{{{refund}}}}}},
             "payment":{"entity":{"id":"pay_1","amount":150000,"currency":"INR","status":"refunded"}}}}
            """));
        var ours = Refund("""{"id":"rfnd_1","amount":5000,"status":"processed","receipt":"rfr_1"}""");
        ours.ExternalEventId.Should().Be("refund.processed:rfnd_1");
        ours.AmountMinor.Should().Be(5000);
        ours.PaymentReference.Should().Be("pay_1");
        ours.Refund!.RequestId.Should().Be("rfr_1");
        var outside = Refund("""{"id":"rfnd_2","amount":700,"status":"processed","receipt":"their own note"}""");
        outside.ExternalEventId.Should().Be("refund.processed:rfnd_2");
        outside.Refund!.RequestId.Should().BeNull();

        var missing = () => RazorpayWebhook.Parse(Json("""{"event":"payment.captured","payload":{}}"""));
        missing.Should().Throw<ForgeProblemException>().Which.Message.Should().Be("Webhook payload has no payment, order or payment link entity.");
    }

    private static JsonElement Json(string text)
    {
        using var document = JsonDocument.Parse(text);
        return document.RootElement.Clone();
    }
}
