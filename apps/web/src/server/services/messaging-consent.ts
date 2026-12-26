import type { Context } from "../api/context";

export type MessagingConsent = {
  smsOptIn: boolean;
  whatsappOptIn: boolean;
  emailOptIn: boolean;
  updatedSource: string;
  updatedAt: Date | null;
};

/** A member's messaging opt-ins; a member who was never asked is opted out of every channel. */
export async function messagingConsent(
  context: Context,
  branchId: string,
  memberId: string,
): Promise<MessagingConsent> {
  const row = await context.db.one<MessagingConsent>(
    `SELECT sms_opt_in AS "smsOptIn", whatsapp_opt_in AS "whatsappOptIn", email_opt_in AS "emailOptIn",
       updated_source AS "updatedSource", updated_at AS "updatedAt"
     FROM forge.messaging_consents WHERE branch_id=$1 AND member_id=$2`,
    [branchId, memberId],
  );
  return (
    row ?? {
      smsOptIn: false,
      whatsappOptIn: false,
      emailOptIn: false,
      updatedSource: "default_opt_out",
      updatedAt: null,
    }
  );
}
