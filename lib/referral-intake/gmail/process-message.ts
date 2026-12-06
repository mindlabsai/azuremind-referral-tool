import {
  classifyReferralAttachment,
  defaultContentTypeForKind,
  isSupportedReferralAttachment,
} from "../attachments";
import { createReferralFromIntake } from "../pipeline";
import type { CreateIntakeReferralResult } from "../types";
import {
  downloadGmailAttachment,
  getAccessTokenForRefresh,
  getGmailMessage,
} from "./client";

/**
 * Fetch a Gmail message + all supported attachments (PDF, JPEG, PNG, DOCX)
 * and create a referral via the intake pipeline.
 * Every supported file is preserved; extraction decides which contain referral info.
 * Live mailbox callers must gate with referralIntakeLiveMailbox() before invoking.
 */
export async function processGmailMessageIntoReferral(args: {
  refreshToken: string;
  messageId: string;
  clinicSlug: string;
  mailboxEmail?: string;
  actor?: string;
}): Promise<CreateIntakeReferralResult> {
  try {
    const accessToken = await getAccessTokenForRefresh(args.refreshToken);
    const message = await getGmailMessage({
      accessToken,
      messageId: args.messageId,
    });

    const supportedParts = message.attachmentParts.filter((part) =>
      isSupportedReferralAttachment({
        filename: part.filename,
        contentType: part.mimeType,
      })
    );

    const dedicatedReferralsMailbox = (args.mailboxEmail || "").toLowerCase().startsWith("referrals@");
    // admin@ receives ordinary mail as well. Only a message that still has a
    // referral file becomes a case. referrals@ still records a file-less forward.
    if (!supportedParts.length && !dedicatedReferralsMailbox) {
      return { ok: true };
    }

    const documents: Array<{ filename: string; contentType: string; bytes: Buffer }> = [];
    for (const part of supportedParts) {
      const kind = classifyReferralAttachment({
        filename: part.filename,
        contentType: part.mimeType,
      });
      const bytes = await downloadGmailAttachment({
        accessToken,
        messageId: message.id,
        attachmentId: part.attachmentId,
      });
      documents.push({
        filename: part.filename || `referral.${kind || "bin"}`,
        contentType: kind
          ? defaultContentTypeForKind(kind)
          : part.mimeType || "application/octet-stream",
        bytes,
      });
    }

    const emailBase = {
      provider: "gmail" as const,
      providerThreadId: message.threadId,
      historyId: message.historyId,
      fromAddress: message.fromAddress,
      subject: message.subject,
      receivedAt: message.receivedAt,
      mailboxEmail: args.mailboxEmail,
    };

    // One file, one referral. Several files on the same forward each become a case.
    if (documents.length <= 1) {
      return createReferralFromIntake({
        clinicSlug: args.clinicSlug,
        source: "gp_email",
        actor: args.actor ?? "gmail",
        email: { ...emailBase, providerMessageId: message.id },
        documents,
      });
    }

    const results = [];
    for (let index = 0; index < documents.length; index++) {
      const doc = documents[index]!;
      results.push(
        await createReferralFromIntake({
          clinicSlug: args.clinicSlug,
          source: "gp_email",
          actor: args.actor ?? "gmail",
          email: {
            ...emailBase,
            providerMessageId: `${message.id}:${index}:${doc.filename}`,
          },
          documents: [doc],
        })
      );
    }
    const failed = results.filter((result) => !result.ok);
    const first = results.find((result) => result.referralId) ?? results[0];
    return {
      ok: failed.length === 0,
      referralId: first?.referralId,
      intakeEventId: first?.intakeEventId,
      dashboardStatus: first?.dashboardStatus,
      error: failed.length
        ? failed.map((result) => result.error).filter(Boolean).join("; ")
        : undefined,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      error: message,
      dashboardStatus: "processing_error",
    };
  }
}
