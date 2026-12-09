import { readItem, readItems, readFiles } from "@directus/sdk";
import { resolveSender, sendOrganizationEmail, type EmailAttachment, type EmailTemplateData } from "../../utils/sendgrid";
import { buildEmailHtml, buildEmailText, buildRawEmailHtml, mergeGreeting, processHtmlForEmail, type EmailType } from "../../utils/email-templates-mjml";
import { checkSendCompliance, recipientCompliance } from "#core/shared/email/unsubscribe";
import { resolveEmailBranding } from "../../utils/email-branding";
import { SAMPLE_MERGE_VALUES, applyMergeFields } from "../../utils/email-merge";
import type { HoaBoardMember, HoaMember, HoaOrganization, BlockSetting, DirectusFile } from "#core/types/directus";
import { assertEmailFilesInOrg, assetIdFromSrc, imageTags } from "#core/server/utils/org-files";

interface CidImage {
  cid: string;
  content: string; // base64
  type: string;
  filename: string;
}

/**
 * Extract images from content and prepare them as CID attachments
 * CID (Content-ID) embedding works better in Outlook than base64 data URIs
 */
async function extractImagesAsCid(
  content: string,
  directusUrl: string,
  staticToken: string
): Promise<{ processedContent: string; cidImages: CidImage[] }> {
  let processedContent = content;
  const cidImages: CidImage[] = [];
  // The same matcher assertEmailFilesInOrg checked, so only checked files are fetched.
  const matches = imageTags(content);

  console.log(`[test.post] Processing ${matches.length} image(s) in content`);

  for (const match of matches) {
    const [fullMatch, beforeSrc, src, afterSrc = ""] = match;
    if (!src) continue;
    const isSelfClosing = fullMatch.endsWith('/>');

    // Check if this is a Directus asset URL
    if (src.includes(directusUrl) || src.includes('/assets/')) {
      try {
        // Extract asset ID from URL
        const assetId = assetIdFromSrc(src, directusUrl);
        if (!assetId) {
          console.log(`[test.post] Could not extract asset ID from: ${src}`);
          continue;
        }

        const assetUrl = `${directusUrl}/assets/${assetId}`;

        console.log(`[test.post] Downloading image: ${assetId}`);

        // Download the image
        const response = await fetch(assetUrl, {
          headers: {
            Authorization: `Bearer ${staticToken}`,
          },
        });

        if (!response.ok) {
          console.error(`[test.post] Failed to download image ${assetId}: ${response.status}`);
          continue;
        }

        // Get content type and determine extension
        const contentType = response.headers.get('content-type') || 'image/png';
        const ext = contentType.split('/')[1] || 'png';

        // Convert to base64
        const arrayBuffer = await response.arrayBuffer();
        const base64 = Buffer.from(arrayBuffer).toString('base64');

        // Generate unique CID
        const cid = `image-${assetId}@hoamail`;
        const filename = `image-${assetId}.${ext}`;

        cidImages.push({
          cid,
          content: base64,
          type: contentType,
          filename,
        });

        console.log(`[test.post] Prepared CID image: ${cid} (${contentType})`);

        // Replace the src with cid: reference
        const cleanAfterSrc = afterSrc.replace(/\s*\/\s*$/, '');
        const newImgTag = isSelfClosing
          ? `<img${beforeSrc}src="cid:${cid}"${cleanAfterSrc} />`
          : `<img${beforeSrc}src="cid:${cid}"${cleanAfterSrc}>`;
        processedContent = processedContent.replace(fullMatch, newImgTag);
      } catch (error) {
        console.error(`[test.post] Error processing image:`, error);
      }
    }
  }

  return { processedContent, cidImages };
}

interface TestEmailBody {
  organizationId: string;
  emailId: string; // Required - email must be saved as draft first for "View in Browser" link
  testEmails: string[]; // Array of email addresses to send test to
  subject: string;
  subtitle?: string;
  content: string;
  emailType: EmailType;
  contentMode?: "visual" | "mjml";
  greeting?: string;
  salutation?: string;
  includeBoardFooter?: boolean;
  urgent?: boolean;
  attachmentIds?: string[]; // File IDs from Directus to attach
  /** essential | community — the class the real send will use. */
  emailClass?: string;
}

interface TestEmailResult {
  email: string;
  success: boolean;
  messageId?: string | null;
  error?: string;
}

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const body = await readBody<TestEmailBody>(event);

  const { organizationId, emailId, testEmails, subject, subtitle, content, emailType, contentMode = "visual", greeting, salutation, includeBoardFooter = true, urgent, attachmentIds, emailClass: requestedClass } = body;

  // Validation
  if (!organizationId || !emailId || !testEmails || !testEmails.length || !subject || !content || !emailType) {
    throw createError({
      statusCode: 400,
      message: "Missing required fields: organizationId, emailId, testEmails, subject, content, emailType",
    });
  }

  // Authorize: must be an org admin, or a property manager with the
  // "communications" grant — the same gate as send.post.ts. Without it any
  // signed-in user could mail five addresses under another org's branding.
  await requireAreaWork(event, organizationId, "communications");

  // Limit to 5 test emails to prevent abuse
  if (testEmails.length > 5) {
    throw createError({
      statusCode: 400,
      message: "Maximum 5 test email addresses allowed",
    });
  }

  // Basic email validation for all addresses
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const invalidEmails = testEmails.filter(email => !emailRegex.test(email));
  if (invalidEmails.length > 0) {
    throw createError({
      statusCode: 400,
      message: `Invalid email address format: ${invalidEmails.join(", ")}`,
    });
  }

  // Every file this test would read or mail — attachments and the body's
  // images — must be this community's (org-files.ts), before any is touched.
  // Until 2026-11-12 any file id went, another community's private PDF included.
  await assertEmailFilesInOrg(organizationId, {
    attachmentIds,
    content,
    directusUrl: useRuntimeConfig().directus.url as string,
  });

  try {
    const config = useRuntimeConfig();
    const directus = getTypedDirectus();

    // Get organization with settings
    const organization = await directus.request(
      readItem("hoa_organizations", organizationId, {
        fields: ["id", "name", "legal_name", "type", "email", "phone", "street_address", "city", "state", "zip", "slug", {
          settings: ["id", "logo", "title", "description", "header_text", "homepage_url", "email_footer_text", "footer_image", "colors", "theme", "from_name", "from_email", "email_domain_verified"],
        }],
      })
    ) as HoaOrganization & { settings: BlockSetting | null };

    if (!organization) {
      throw createError({
        statusCode: 404,
        message: "Organization not found",
      });
    }

    // The same class rules as the real send, so a test that would be refused
    // (community mail, no postal address) is refused here first. A test
    // address isn't a member, so the footer carries the generic unsubscribe
    // page and no List-Unsubscribe header — the real send adds both.
    const compliance = checkSendCompliance({ emailType, requestedClass, org: organization });
    // The org's white-label sender, as members will see it (resolveSender —
    // the one rule every org sender uses since Phase 3b).
    const sender = resolveSender(organization as any, "test");
    if (compliance.ok === false) {
      throw createError({ statusCode: compliance.statusCode, message: compliance.message, data: { code: compliance.code } });
    }
    const rc = recipientCompliance({
      emailClass: compliance.emailClass,
      org: organization,
      mailingAddress: compliance.mailingAddress,
      appUrl: config.public.appUrl as string,
      emailId,
      token: null,
    });

    // Get board members if needed
    let boardMembers: Array<{ name: string; title: string; icon?: string }> = [];
    if (includeBoardFooter) {
      const boardMemberRecords = await directus.request(
        readItems("hoa_board_members", {
          filter: {
            hoa_member: {
              organization: { _eq: organizationId },
              status: { _eq: "active" },
            },
            status: { _eq: "published" },
          },
          fields: ["id", "title", "icon", {
            hoa_member: ["id", "first_name", "last_name"],
          }],
          sort: ["sort"],
        })
      ) as Array<HoaBoardMember & { hoa_member: HoaMember }>;

      boardMembers = boardMemberRecords
        .filter((bm) => bm.hoa_member)
        .map((bm) => ({
          name: `${bm.hoa_member.first_name || ""} ${bm.hoa_member.last_name || ""}`.trim() || "Board Member",
          title: bm.title || "Board Member",
          icon: bm.icon || '',
        }));
    }

    // Process content to extract images as CID attachments
    const { processedContent, cidImages } = await extractImagesAsCid(
      content,
      config.directus.url,
      config.directus.staticToken
    );

    // Convert CID images to email attachments with inline disposition
    const inlineAttachments: EmailAttachment[] = cidImages.map((img) => ({
      content: img.content,
      filename: img.filename,
      type: img.type,
      disposition: "inline" as const,
      contentId: img.cid,
    }));

    // Process file attachments if provided
    let emailAttachments: EmailAttachment[] = [];
    if (attachmentIds && attachmentIds.length > 0) {
      console.log(`[test.post] Processing ${attachmentIds.length} file attachment(s)`);

      // Fetch file metadata from Directus
      const files = await directus.request(
        readFiles({
          filter: {
            id: { _in: attachmentIds },
          },
          fields: ["id", "filename_download", "type", "title"],
        })
      ) as DirectusFile[];

      // Download each file and convert to base64
      for (const file of files) {
        try {
          const fileUrl = `${config.directus.url}/assets/${file.id}`;
          const response = await fetch(fileUrl, {
            headers: {
              Authorization: `Bearer ${config.directus.staticToken}`,
            },
          });

          if (!response.ok) {
            console.error(`[test.post] Failed to download attachment ${file.id}: ${response.status}`);
            continue;
          }

          const arrayBuffer = await response.arrayBuffer();
          const base64Content = Buffer.from(arrayBuffer).toString("base64");

          emailAttachments.push({
            content: base64Content,
            filename: file.filename_download || file.title || "attachment",
            type: file.type || "application/octet-stream",
            disposition: "attachment",
          });

          console.log(`[test.post] Prepared attachment: ${file.filename_download || file.title}`);
        } catch (attachError) {
          console.error(`[test.post] Error processing attachment ${file.id}:`, attachError);
        }
      }
    }

    // Combine regular attachments with inline CID images
    const allAttachments = [...emailAttachments, ...inlineAttachments];
    console.log(`[test.post] Total attachments: ${allAttachments.length} (${emailAttachments.length} files + ${inlineAttachments.length} inline images)`);

    // Check if we should use dynamic templates
    const templateId = config.sendgridEmailTemplateId;
    const useDynamicTemplate = !!templateId;
    console.log(`[test.post] Using dynamic template: ${useDynamicTemplate} (templateId: ${templateId || 'none'})`);

    // Build org logo URL if available
    let orgLogoUrl: string | undefined;
    if (organization.settings?.logo) {
      orgLogoUrl = `${config.directus.url}/assets/${organization.settings.logo}`;
    }

    // Build org address string
    const orgAddress = [
      organization.street_address,
      organization.city,
      organization.state,
      organization.zip,
    ].filter(Boolean).join(', ');

    // Build org website URL (slug-based)
    const orgUrl = organization.slug
      ? `${config.public.appUrl}/${organization.slug}`
      : `${config.public.appUrl}`;

    // Apply merge fields with sample values so test emails show realistic data
    // (test recipients aren't members, so there's no real per-recipient data).
    const sampleValues = SAMPLE_MERGE_VALUES(organization);
    const mergedContent = applyMergeFields(processedContent, sampleValues);
    const mergedSubject = applyMergeFields(subject, sampleValues) || subject;

    // Process the HTML content for email (inline styles, etc.)
    const processedHtmlContent = processHtmlForEmail(mergedContent);

    // Build personalized greeting for test
    let personalizedContent = processedHtmlContent;
    if (greeting) {
      personalizedContent = `<p>${mergeGreeting(greeting, sampleValues)}</p>${processedHtmlContent}`;
    }
    if (salutation) {
      personalizedContent = `${personalizedContent}<p>${salutation}</p>`;
    }

    // Build the email with test recipient name
    console.log(`[test.post] Building email HTML with content (${processedContent.length} chars): "${processedContent.substring(0, 200)}..."`);

    const text = buildEmailText({
      organization,
      subject: `[TEST] ${mergedSubject}`,
      content: mergedContent,
      emailType,
      greeting,
      salutation,
      boardMembers: includeBoardFooter ? boardMembers : undefined,
      mergeValues: sampleValues,
      directusUrl: config.directus.url,
      complianceFooter: rc.footer,
    });

    console.log(`[test.post] Sending test email to: ${testEmails.join(", ")}`);
    console.log(`[test.post] Text length: ${text.length}`);
    console.log(`[test.post] Text version preview: "${text.substring(0, 300)}..."`);
    console.log(`[test.post] Inline attachments: ${inlineAttachments.length}`);

    // Send test email to each address
    const results: TestEmailResult[] = [];

    for (const testEmail of testEmails) {
      try {
        let sendResult;

        if (contentMode === "mjml") {
          // Raw MJML/HTML mode: compile/pass-through the author's content.
          const rawBranding = resolveEmailBranding(organization, null, { appUrl: config.public.appUrl as string });
          const html = buildRawEmailHtml(mergedContent, {
            organization,
            emailType,
            salutation,
            boardMembers: includeBoardFooter ? boardMembers : undefined,
            directusUrl: config.directus.url,
            footerImage: rawBranding.footerImage,
            homepageUrl: rawBranding.homepageUrl, footerText: rawBranding.footerText,
            complianceFooter: rc.footer,
          });
          sendResult = await sendOrganizationEmail({
            to: testEmail,
            toName: "Test Recipient",
            subject: `[TEST] ${mergedSubject}`,
            html,
            text,
            ...sender,
            attachments: allAttachments.length > 0 ? allAttachments : undefined,
            organizationId,
          });
        } else if (useDynamicTemplate) {
          // Use SendGrid dynamic template
          const templateData: EmailTemplateData = {
            // Recipient info
            first_name: sampleValues.first_name || '',
            unit: sampleValues.unit || '',

            // Email content
            subject: `[TEST] ${mergedSubject}`,
            subtitle: subtitle || '',
            // The footer goes in `compliance_footer` only; the SendGrid template
            // must render {{{compliance_footer}}}, or it would be sent twice.
            content: personalizedContent,
            salutation: salutation || undefined,
            urgent: urgent || false,
            category: emailType, // For preview text

            // Organization info
            org_name: organization.name || 'Your HOA',
            org_legal_name: organization.legal_name || '',
            org_type: organization.type || undefined,
            org_logo_url: orgLogoUrl || '',
            org_url: orgUrl,
            org_address: orgAddress || undefined,
            org_email: organization.email || undefined,
            org_phone_number: organization.phone || '',

            // Board members
            board_members: includeBoardFooter && boardMembers.length > 0 ? boardMembers : [],

            // Links - use the email ID for the "View in Browser" link
            Weblink: `${config.public.appUrl}/api/email/view/${emailId}`,
            unsubscribe_url: rc.unsubscribeUrl || undefined,
            preferences_url: rc.preferencesUrl,
            compliance_footer: rc.footer.html,

            // Meta
            year: new Date().getFullYear().toString(),
          };

          console.log(`[test.post] Using dynamic template with data:`, JSON.stringify(templateData, null, 2));

          sendResult = await sendOrganizationEmail({
            to: testEmail,
            toName: "Test Recipient",
            subject: `[TEST] ${mergedSubject}`,
            html: `${personalizedContent}${rc.footer.html}`, // Fallback if template fails
            text,
            ...sender,
            attachments: allAttachments.length > 0 ? allAttachments : undefined,
            templateId,
            templateData,
            organizationId,
          });
        } else {
          // Fall back to MJML-generated HTML
          // A test send has to be the real send, or it is not a test: resolve
          // the header line / footer photo / homepage link exactly as
          // send.post.ts does.
          const branding = resolveEmailBranding(organization, null, {
            appUrl: config.public.appUrl as string,
          });
          const html = buildEmailHtml({
            organization,
            subject: `[TEST] ${mergedSubject}`,
            content: mergedContent,
            emailType,
            greeting,
            salutation,
            boardMembers: includeBoardFooter ? boardMembers : undefined,
            mergeValues: sampleValues,
            directusUrl: config.directus.url,
            appUrl: config.public.appUrl as string,
            headerText: branding.headerText,
            footerImage: branding.footerImage,
            homepageUrl: branding.homepageUrl, footerText: branding.footerText,
            complianceFooter: rc.footer,
          });

          console.log(`[test.post] HTML built successfully (${html.length} chars)`);
          console.log(`[test.post] HTML sample (first 500 chars): "${html.substring(0, 500)}"`);

          sendResult = await sendOrganizationEmail({
            to: testEmail,
            toName: "Test Recipient",
            subject: `[TEST] ${mergedSubject}`,
            html,
            text,
            ...sender,
            attachments: allAttachments.length > 0 ? allAttachments : undefined,
            organizationId,
          });
        }

        console.log(`[test.post] Test email sent successfully to ${testEmail}`);
        results.push({
          email: testEmail,
          success: true,
          messageId: sendResult.messageId,
        });
      } catch (sendError: any) {
        console.error(`[test.post] Failed to send test email to ${testEmail}:`, sendError);
        results.push({
          email: testEmail,
          success: false,
          error: sendError.message || "Failed to send",
        });
      }
    }

    const successCount = results.filter(r => r.success).length;
    const failedCount = results.filter(r => !r.success).length;

    return {
      success: successCount > 0,
      message: failedCount === 0
        ? `Test email sent to ${successCount} address${successCount > 1 ? "es" : ""}`
        : `Sent to ${successCount}, failed for ${failedCount} address${failedCount > 1 ? "es" : ""}`,
      results,
      details: {
        htmlLength: personalizedContent.length,
        textLength: text.length,
        imagesProcessed: cidImages.length,
        attachmentsIncluded: emailAttachments.length,
        boardMembersIncluded: boardMembers.length,
        totalSent: successCount,
        totalFailed: failedCount,
      },
    };
  } catch (error: any) {
    console.error("Test email send error:", error);
    if (error.statusCode) {
      throw error;
    }
    throw createError({
      statusCode: 500,
      message: error.message || "Failed to send test email",
    });
  }
});
