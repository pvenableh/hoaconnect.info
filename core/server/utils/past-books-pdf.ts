/**
 * Reading a PDF bank statement with the assistant (docs/spec-past-books.md
 * §2.4, PB.8). The route has already checked who is asking and the AI gate;
 * this refuses an empty wallet, sends the PDF to the model with one tool it
 * must call, charges the wallet for what the call used, and answers the
 * statement with every description stripped of account and reference numbers
 * (`pdfStatementFrom`). The model's own words are never kept: only the tool's
 * input, made safe. The account's last four is checked against the PDF's own
 * text (`accountEndingFromText`); the text is read here and never kept.
 */
import type { H3Event } from "h3";
import { extractText, getDocumentProxy } from "unpdf";
import { MODEL_TIERS } from "#core/shared/ai/credits";
import { PDF_SYSTEM, PDF_TOOL, PDF_TOOL_NAME, accountEndingFromText, pdfStatementFrom, settleEnding, type PdfStatement } from "#core/shared/bank/statement-pdf";
import { chargeForCompletion, getWalletSummary } from "./ai-wallet";
import { recordAiActivity } from "./ai-activity";
import { getLlmProvider } from "./llm/provider";
import { refusePast } from "./past-books";

/** A page of a busy statement is a few thousand tokens out; a year of them fits. Under the SDK's non-streaming ceiling. */
export const PDF_MODEL = MODEL_TIERS.standard;
const PDF_MAX_TOKENS = 20000;

export interface PdfReading {
  statement: PdfStatement;
  /** The last four digits the statement prints, to place it on an account. */
  last4: string | null;
  credits: number;
}

/** A scan, or a PDF that will not open here, has no text to check against. */
async function endingInText(bytes: Buffer): Promise<string | null> {
  try {
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: false });
    return accountEndingFromText(text);
  } catch {
    return null;
  }
}

export async function readStatementPdf(event: H3Event, input: { orgId: string; userId: string; bytes: Buffer }): Promise<PdfReading> {
  const { orgId, userId, bytes } = input;
  if ((await getWalletSummary(orgId)).balanceCredits <= 0) {
    throw createError({
      statusCode: 402,
      statusMessage: "The community's AI credits are used up. Add credits to read PDF statements, or upload a CSV or OFX.",
      data: { reason: "insufficient_credits", error: "insufficient_credits" },
    });
  }
  const llm = getLlmProvider();
  const completion = await llm.completeWithTools({
    model: PDF_MODEL,
    maxTokens: PDF_MAX_TOKENS,
    system: [{ text: PDF_SYSTEM, cache: true }],
    messages: [
      {
        role: "user",
        content: [
          { type: "document", source: { type: "base64", media_type: "application/pdf", data: bytes.toString("base64") } },
          { type: "text", text: "Record this statement." },
        ],
      } as any,
    ],
    tools: [PDF_TOOL as any],
    toolChoice: "any",
  });
  const charge = await chargeForCompletion({ orgId, userId, usage: completion.usage, model: PDF_MODEL, feature: "ocr" });

  // A reading cut off part way would look complete. Keep nothing rather than half a statement.
  if (completion.stopReason === "max_tokens") refusePast(422, "pdf_too_long", "This PDF holds too many rows to read at once. Upload fewer months at a time.");
  const call = completion.toolCalls.find((c) => c.name === PDF_TOOL_NAME);
  const statement = call ? pdfStatementFrom(call.input) : null;
  if (completion.stopReason === "refusal" || !statement) {
    refusePast(422, "pdf_unreadable", "The assistant could not read this PDF as a bank statement. Try the bank's CSV or OFX download.");
  }
  const digits = typeof call!.input.account_last4 === "string" ? call!.input.account_last4.replace(/\D/g, "") : "";
  const last4 = settleEnding(digits.length >= 4 ? digits.slice(-4) : null, await endingInText(bytes));

  // The operator's history: what was asked and how much it read, never the rows.
  await recordAiActivity(event, {
    orgId,
    userId,
    surface: "assistant",
    question: "Read a bank statement PDF",
    answer: `${statement!.rows.length} rows read`,
    model: PDF_MODEL,
    usage: completion.usage,
    credits: charge.credits,
    transactionId: charge.transactionId ?? null,
  });
  return { statement: statement!, last4, credits: charge.credits };
}
