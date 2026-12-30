<script setup lang="ts">
import { toast } from "vue-sonner";
import { Dialog, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import type { HoaMember, DirectusFile, DirectusFolder } from "#core/types/directus";
import type { PickedFile } from "#core/app/composables/useOrgStorage";
import { CC_TOKEN_BOARD, CC_TOKEN_PROPERTY_MANAGER, DEFAULT_CC_BCC_THRESHOLD, ccEntryLabel, isValidEmail } from "#core/shared/email/cc";
import { residencyLabel, standingFor } from "#core/shared/members/residency";
import { findUnknownTags } from "#core/shared/email/merge-fields";
import { EMAIL_VISIBILITIES, emailVisibilityOf, mayBePublic, type EmailVisibility } from "#core/shared/email/visibility";
import { recurrenceOptions, recurrenceSentence, type RecurrenceRule } from "#core/shared/email/recurrence";
import { canBeEssential, defaultEmailClass, isEmailClass, type EmailClass } from "#core/shared/email/email-class";
import type { StoredCanvas } from "#core/shared/email/canvas";
import { readCanvas } from "#core/shared/email/canvas";
import { openedSubject } from "#core/shared/email/draft";
import { useEmailDraft } from "#core/app/composables/useEmailDraft";
import { useSendOnce } from "#core/app/composables/useSendOnce";
import { checkableHtml } from "#core/shared/email/merge-check";
import { countWords, scheduleConfirm, scheduleTime } from "#core/shared/email/notice";

const props = defineProps<{
  emailId?: string;
  /** Recipient preset from the Audience tab deep-links. */
  audience?: "all" | "owners" | "tenants";
  /** `notice`: the plain NoticeComposer at every width (the desk's New ▾ › Quick notice). */
  mode?: "notice";
  /** A template to start from (the Templates page's Use). */
  template?: string;
  /** `ai`: a new email that opens in the builder with the AI wizard open (the New email sheet's AI start). */
  start?: "ai";
}>();

// Phones (W9.2): a plain email opens the NoticeComposer; a designed (block)
// email shows its preview, recipients and Send / Schedule, and is edited on a
// computer (docs/plan-ux-rollout.md 2.8). Read after mount, so the server's
// desk markup hydrates.
const phoneLayout = usePhoneLayout();

const { navigateToOrg, buildOrgPath } = useOrgNavigation();
const emailSystem = useEmailSystem();
const emailTemplates = useEmailTemplates();
const orgStorage = useOrgStorage();
// Under /manage/communications for a manager, helper or committee: the pages
// navigate there, and saving a template (the admin's Templates page) is hidden.
const comms = useCommsBase();

// Await to ensure org is loaded during SSR
const { currentOrg, selectedOrgId, isLoading: orgLoading } = await useSelectedOrg();
// The first load only: a session refresh (every return to the tab) rereads the memberships,
// and a spinner then would take the editor down, with its open panels and undo history.
const isLoading = useFirstLoad(orgLoading);

// Computed organization from the composable
const organization = computed(() => currentOrg.value?.organization || null);
// A session that can't be read (a laptop waking before its network) empties the community for a
// while; once it has been on screen the form stays, so nothing written is lost.
const hadOrganization = ref(false);
watch(
  organization,
  (org) => {
    if (org) hadOrganization.value = true;
  },
  { immediate: true }
);
const orgId = computed(() => selectedOrgId.value);

// Get organization folder ID for file uploads
const orgFolderId = computed(() => {
  const folder = organization.value?.folder;
  if (!folder) return null;
  return typeof folder === "string" ? folder : folder.id;
});

// Form state
const form = reactive({
  subject: "",
  content: "",
  emailType: "basic" as "basic" | "alert" | "newsletter" | "announcement" | "reminder" | "notice",
  // Phase 3a: essential (can't be unsubscribed) or community (opt-out-able).
  // Follows the type until the sender picks one; a newsletter is never essential.
  emailClass: "community" as EmailClass,
  // Who can open the web version. Private until the sender says otherwise.
  visibility: "private" as EmailVisibility,
  contentMode: "visual" as "visual" | "mjml" | "builder",
  greeting: "",
  salutation: "",
  includeBoardFooter: true,
  headerText: "",
  recipientIds: [] as string[],
  attachmentIds: [] as string[],
  cc: [] as string[],
  bcc: [] as string[],
});
/** Choosing a type resets the class to that type's default — the sender can change it after. */
const pickEmailType = (type: typeof form.emailType) => {
  form.emailType = type;
  form.emailClass = defaultEmailClass(type);
};
const emailClassItems = computed(() => [
  { value: "community", label: "Community", icon: "lucide:users" },
  { value: "essential", label: "Essential", icon: "lucide:shield-check", disabled: !canBeEssential(form.emailType) },
]);
const setEmailClass = (value: string) => {
  if (isEmailClass(value) && (value !== "essential" || canBeEssential(form.emailType))) form.emailClass = value;
};

// The block-builder authors MJML into form.content, so the save/send/preview
// pipeline treats "builder" exactly as "mjml" — only the editor UI differs.
const apiContentMode = computed<"visual" | "mjml">(() => (form.contentMode === "builder" ? "mjml" : form.contentMode));

// The builder's blocks, saved beside the content so a draft or a template
// reopens in the builder. Content changed anywhere else no longer comes from
// them, so they go. A new key makes the builder open another canvas.
const builderCanvas = shallowRef<StoredCanvas | null>(null);
const builderKey = ref(0);
const openContent = (content: string, mode: unknown, canvas: unknown) => {
  builderCanvas.value = mode === "mjml" ? readCanvas(canvas) : null;
  builderKey.value++;
  form.content = content;
  form.contentMode = mode !== "mjml" ? "visual" : builderCanvas.value ? "builder" : "mjml";
};
watch(
  () => form.content,
  () => {
    if (form.contentMode !== "builder") builderCanvas.value = null;
  }
);

// Attachment state
interface AttachmentInfo {
  id: string;
  filename: string;
  type: string;
  size: number;
}
const selectedAttachments = ref<AttachmentInfo[]>([]);
const showAttachmentBrowser = ref(false);
const attachmentFiles = ref<DirectusFile[]>([]);
const attachmentFolders = ref<DirectusFolder[]>([]);
const currentAttachmentFolder = ref<string | null>(null);
const attachmentFolderPath = ref<{ id: string | null; name: string }[]>([]);
const isLoadingAttachments = ref(false);
const attachmentSearchQuery = ref("");
const attachmentFileInput = ref<HTMLInputElement | null>(null);
const attachmentSaving = useSaving();

// Selection mode and filter type. `audience` (from the Audience tab deep-link)
// presets the group when not editing an existing email.
const selectionMode = ref<"all" | "selected">("all");
const recipientFilter = ref<"all" | "owners" | "tenants">(!props.emailId && props.audience ? props.audience : "all");

// Recipient filter options
const recipientFilterOptions = [
  { value: "all", label: "All Members", icon: "lucide:users" },
  { value: "owners", label: "Owners Only", icon: "lucide:home" },
  { value: "tenants", label: "Tenants Only", icon: "lucide:key" },
] as const;

// Org's small/large cutoff (defaults to 5 until the recipients route answers).
const ccBccThreshold = ref(DEFAULT_CC_BCC_THRESHOLD);

// Fetch all members for recipient selection
const { data: allMembers } = await useAsyncData(
  `email-members-${orgId.value}`,
  async () => {
    if (!orgId.value) return [];

    try {
      // Through /api/org/communications/recipients (docs/spec-delegation.md):
      // the active members with an email and the unit links residencyFor()
      // reads, with the app's token, and the community's CC/BCC cutoff.
      const res = await $fetch<{ members: HoaMember[]; ccBccThreshold: number | null }>("/api/org/communications/recipients", {
        query: { orgId: orgId.value },
      });
      if (res.ccBccThreshold) ccBccThreshold.value = res.ccBccThreshold;
      const result = res.members;

      return result || [];
    } catch (error) {
      console.error("Error fetching members:", error);
      return [];
    }
  },
  {
    watch: [orgId],
    server: false,
  }
);

// Filter members based on recipient filter
const members = computed(() => {
  const allMembersList = allMembers.value || [];
  if (recipientFilter.value === "all") {
    return allMembersList;
  }
  const target = recipientFilter.value.slice(0, -1); // "owners" -> "owner"
  return allMembersList.filter((m) => standingFor(m as any) === target);
});

// The badge on each row must show the SAME residency the filter above used to
// pick them, or an admin sees "owner" on someone the owners filter excluded.
// An owner's representative is picked with the owners and says so by name.
const residencyOf = (m: any) => residencyLabel(m);

// Computed label for recipient type (fixes template parsing issue)
const recipientTypeLabel = computed(() => {
  return recipientFilter.value === "all" ? "members" : recipientFilter.value;
});

// Count members by type for display
const memberCounts = computed(() => {
  const all = allMembers.value || [];
  return {
    all: all.length,
    owners: all.filter((m) => standingFor(m as any) === "owner").length,
    tenants: all.filter((m) => standingFor(m as any) === "tenant").length,
  };
});

// Load existing email if editing
const { data: existingEmail, refresh: refreshEmail } = await useAsyncData(
  `email-edit-${props.emailId}`,
  async () => {
    if (!props.emailId) return null;

    try {
      const result = await emailSystem.getEmail(props.emailId);
      return result.email;
    } catch (error) {
      console.error("Error loading email:", error);
      return null;
    }
  },
  {
    immediate: !!props.emailId,
  }
);

// Populate form if editing
watch(
  existingEmail,
  (email) => {
    if (email) {
      form.subject = openedSubject(email.subject);
      openContent(email.content || "", (email as any).content_mode, (email as any).builder_canvas);
      form.emailType = email.email_type || "basic";
      form.emailClass =
        isEmailClass((email as any).email_class) && canBeEssential(form.emailType)
          ? (email as any).email_class
          : defaultEmailClass(form.emailType);
      form.visibility = emailVisibilityOf((email as any).visibility);
      form.greeting = email.greeting || "";
      form.salutation = email.salutation || "";
      form.includeBoardFooter = email.include_board_footer ?? true;
      form.headerText = (email as any).header_text || "";
      form.cc = Array.isArray((email as any).cc) ? [...(email as any).cc] : [];
      form.bcc = Array.isArray((email as any).bcc) ? [...(email as any).bcc] : [];

      // Load attachments if they exist (M2M structure from Directus)
      if (email.attachments && Array.isArray(email.attachments) && email.attachments.length > 0) {
        // Extract file IDs and details from M2M junction records
        const attachments = email.attachments as Array<{
          id: number;
          directus_files_id: DirectusFile | string;
        }>;

        form.attachmentIds = [];
        selectedAttachments.value = [];

        for (const attachment of attachments) {
          const file = attachment.directus_files_id;
          if (typeof file === "object" && file?.id) {
            form.attachmentIds.push(file.id);
            selectedAttachments.value.push({
              id: file.id,
              filename: file.filename_download || file.title || "attachment",
              type: file.type || "application/octet-stream",
              size: file.filesize || 0,
            });
          } else if (typeof file === "string") {
            // Fallback if only ID was returned
            form.attachmentIds.push(file);
          }
        }
      }
      // The saved audience. A custom list reopens as that list — before this
      // a reopened draft fell back to "All Members", which is how a resend
      // draft for three people could have gone to everyone.
      const savedFilter = (email as any).recipient_filter;
      const savedIds = (email as any).recipient_ids;
      if (savedFilter === "custom") {
        selectionMode.value = "selected";
        form.recipientIds = Array.isArray(savedIds) ? [...savedIds] : [];
      } else if (savedFilter === "all" || savedFilter === "owners" || savedFilter === "tenants") {
        selectionMode.value = "all";
        recipientFilter.value = savedFilter;
      }
    }
  },
  { immediate: true }
);

// ---- Template library (Phase 9 Stage B) ----
import type { HoaEmailTemplate } from "#core/types/directus";
import { failureReason } from "#core/shared/failure-reason";

const showTemplatePicker = ref(false);
const availableTemplates = ref<HoaEmailTemplate[]>([]);
const loadingTemplates = ref(false);

const openTemplatePicker = async () => {
  if (!orgId.value) return;
  showTemplatePicker.value = true;
  loadingTemplates.value = true;
  try {
    ({ templates: availableTemplates.value } = await $fetch<{ templates: HoaEmailTemplate[] }>("/api/org/communications/templates", {
      query: { orgId: orgId.value },
    }));
  } catch (e: any) {
    toast.error(failureReason(e, "Failed to load templates"));
  } finally {
    loadingTemplates.value = false;
  }
};

const { confirm } = useConfirm();

/** Words on the page that applying a template would replace. */
const hasWordsToReplace = () => !!form.subject.trim() || !/^(\s|<p>(<br\s*\/?>)?<\/p>)*$/.test(form.content);

/** Starts from the template; asks first when the email already has words. Says whether it applied. */
const applyTemplate = async (tpl: HoaEmailTemplate): Promise<boolean> => {
  if (hasWordsToReplace()) {
    showTemplatePicker.value = false;
    const ok = await confirm({
      title: `Replace this email with "${tpl.name}"?`,
      body: "The subject and content you have written will be replaced by the template's. You can undo this only by leaving without saving.",
      confirmLabel: "Replace",
    });
    if (!ok) return false;
  }
  if (tpl.subject) form.subject = tpl.subject;
  openContent(tpl.content || form.content, tpl.content_mode, tpl.content ? (tpl as any).builder_canvas : null);
  if (tpl.email_type) pickEmailType(tpl.email_type);
  if (tpl.greeting != null) form.greeting = tpl.greeting;
  if (tpl.salutation != null) form.salutation = tpl.salutation;
  if (tpl.include_board_footer != null) form.includeBoardFooter = tpl.include_board_footer;
  showTemplatePicker.value = false;
  toast.success(`Started from "${tpl.name}"`);
  return true;
};

// The Templates page's "Use" arrives as ?template=<id>: start from it once,
// only for a new email (a draft keeps its own words).
const startedFromTemplate = ref(false);
watch(
  orgId,
  async (id) => {
    if (!id || !props.template || props.emailId || startedFromTemplate.value || import.meta.server) return;
    try {
      const { templates } = await $fetch<{ templates: HoaEmailTemplate[] }>("/api/org/communications/templates", {
        query: { orgId: id },
      });
      const tpl = templates.find((t) => t.id === props.template);
      if (tpl) {
        startedFromTemplate.value = true;
        await applyTemplate(tpl);
      }
    } catch {
      toast.error("That template didn't load");
    }
  },
  { immediate: true }
);

// The New email sheet's AI start (?start=ai): a new email that opens in the
// builder, with the AI wizard open. Never for a saved draft or a template start.
const openAiWizard = ref(false);
if (props.start === "ai" && !props.emailId && !props.template) {
  form.contentMode = "builder";
  openAiWizard.value = true;
}

const showSaveTemplate = ref(false);
const savingTemplate = useSaving();
const newTemplate = reactive({ name: "", description: "" });

const openSaveTemplate = () => {
  if (!form.subject && !form.content) {
    toast.error("Add some content before saving a template");
    return;
  }
  newTemplate.name = form.subject || "";
  newTemplate.description = "";
  showSaveTemplate.value = true;
};

const saveAsTemplate = async () => {
  if (!orgId.value || !newTemplate.name.trim()) {
    toast.error("Give the template a name");
    return;
  }
  const org = orgId.value;
  await savingTemplate.run(async () => {
    try {
      await emailTemplates.create(org, {
        name: newTemplate.name.trim(),
        description: newTemplate.description.trim() || null,
        email_type: form.emailType,
        subject: form.subject || null,
        content: form.content || null,
        content_mode: apiContentMode.value,
        greeting: form.greeting || null,
        salutation: form.salutation || null,
        include_board_footer: form.includeBoardFooter,
        builder_canvas: canvasForSave(),
      });
      toast.success("Saved as template");
      showSaveTemplate.value = false;
    } catch (e: any) {
      toast.error(failureReason(e, "Failed to save template"));
    }
  });
};

// ---- Merge fields ----
const tiptapRef = ref<{ insertText: (t: string) => void } | null>(null);
const mjmlRef = ref<HTMLTextAreaElement | null>(null);
const mjmlHasCursor = ref(false);
let builderField: HTMLInputElement | HTMLTextAreaElement | null = null;

type TextField = HTMLInputElement | HTMLTextAreaElement;

/** Put `text` at a field's cursor (replacing the selection) and tell v-model. */
const insertIntoField = (el: TextField, text: string) => {
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? start;
  el.setRangeText(text, start, end, "end");
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.focus();
};

/** MJML with no cursor yet: end of the last column, else before </mj-body>, else the end. */
const insertIntoMjmlWithoutCursor = (text: string) => {
  const src = form.content || "";
  const at = ["</mj-column>", "</mj-body>"].map((m) => src.lastIndexOf(m)).find((n) => n >= 0);
  form.content = at == null ? `${src}${text}` : `${src.slice(0, at)}${text}${src.slice(at)}`;
};

const onBuilderFocusin = (e: FocusEvent) => {
  const t = e.target;
  if (t instanceof HTMLTextAreaElement || (t instanceof HTMLInputElement && ["text", "url", ""].includes(t.type))) {
    builderField = t;
  }
};

const insertMergeField = (token: string) => {
  const text = `{{${token}}}`;
  if (form.contentMode === "visual") {
    tiptapRef.value?.insertText(text);
  } else if (form.contentMode === "mjml") {
    const el = mjmlRef.value;
    if (el && mjmlHasCursor.value) insertIntoField(el, text);
    else insertIntoMjmlWithoutCursor(text);
  } else if (builderField?.isConnected) {
    insertIntoField(builderField, text);
  } else {
    navigator.clipboard
      ?.writeText(text)
      .then(() => toast.success(`Copied ${text} — paste it into a text block`))
      .catch(() => toast.info(`Click a text field first, then pick ${text}`));
    if (!navigator.clipboard) toast.info(`Click a text field first, then pick ${text}`);
  }
};

const insertIntoNamedField = (id: "subject" | "greeting", token: string) => {
  const el = document.getElementById(id);
  if (el instanceof HTMLInputElement) insertIntoField(el, `{{${token}}}`);
};

/** True when the test may go ahead (a real send lists them in its checklist): no unknown tags, or the admin chose "Send anyway". */
const confirmKnownTags = async (): Promise<boolean> => {
  const unknown = findUnknownTags([form.subject, form.greeting, form.content].filter(Boolean).join("\n"));
  if (unknown.length === 0) return true;
  return confirm({
    title: "Some merge tags aren't recognized",
    body: `${unknown.map((t) => `{{${t}}}`).join(", ")} will go out as written, braces and all.`,
    confirmLabel: "Send anyway",
    cancelLabel: "Fix",
  });
};

// Computed recipients based on selection mode
const selectedRecipients = computed(() => {
  if (selectionMode.value === "all") {
    return members.value;
  }
  return members.value.filter((m) => form.recipientIds.includes(m.id));
});

const recipientCount = computed(() => selectedRecipients.value.length);

// The recipient choice as it is stored: a draft keeps it, so it reopens with
// the audience it was saved with.
const targetingForSave = () => {
  if (selectionMode.value === "selected") {
    return { recipientFilter: "custom" as const, recipientIds: [...form.recipientIds] };
  }
  return { recipientFilter: recipientFilter.value as "all" | "owners" | "tenants", recipientIds: undefined };
};

const canvasForSave = () => (form.contentMode === "builder" ? builderCanvas.value : null);

/** Everything a save of this email writes: Save Draft, autosave, and the save before a first send or test. */
const draftBody = () => ({
  subject: form.subject,
  content: form.content,
  emailType: form.emailType,
  emailClass: form.emailClass,
  visibility: form.visibility,
  ...targetingForSave(),
  contentMode: apiContentMode.value,
  greeting: form.greeting || undefined,
  salutation: form.salutation || undefined,
  includeBoardFooter: form.includeBoardFooter,
  headerText: form.headerText || undefined,
  attachmentIds: form.attachmentIds.length > 0 ? [...form.attachmentIds] : undefined,
  cc: form.cc.length > 0 ? [...form.cc] : undefined,
  bcc: form.bcc.length > 0 ? [...form.bcc] : undefined,
  canvas: canvasForSave() ?? undefined,
});

// ── Who can open the web version (docs/email-sending.md §12) ──────────────
// Public is offered only for an email to all members; narrowing the audience
// puts it back to private, and widening it again does not bring public back.
const canBePublic = computed(() => mayBePublic(targetingForSave().recipientFilter));
const visibilityItems = EMAIL_VISIBILITIES.map((v) => ({
  value: v.value,
  label: v.label,
  icon: v.value === "public" ? "lucide:globe" : "lucide:lock",
}));
const visibilityBlurb = computed(() => EMAIL_VISIBILITIES.find((v) => v.value === form.visibility)?.blurb);
const setVisibility = (value: string) => {
  form.visibility = canBePublic.value ? emailVisibilityOf(value) : "private";
};
watch(
  canBePublic,
  (can) => {
    if (!can) form.visibility = "private";
  },
  { immediate: true }
);

// ── CC / BCC ──────────────────────────────────────────────────────────────
// The cutoff (ccBccThreshold) is read with the recipients, above.
const ccTokenLabel = ccEntryLabel; // expose to template
const newEmail = reactive<{ cc: string; bcc: string }>({ cc: "", bcc: "" });

const hasBoard = (field: "cc" | "bcc") => form[field].includes(CC_TOKEN_BOARD);
const hasPm = (field: "cc" | "bcc") => form[field].includes(CC_TOKEN_PROPERTY_MANAGER);

const toggleGroup = (field: "cc" | "bcc", token: string) => {
  const i = form[field].indexOf(token);
  if (i > -1) form[field].splice(i, 1);
  else form[field].push(token);
};

const removeEntry = (field: "cc" | "bcc", value: string) => {
  const i = form[field].indexOf(value);
  if (i > -1) form[field].splice(i, 1);
};

const addEmailEntry = (field: "cc" | "bcc") => {
  const value = newEmail[field].trim().toLowerCase();
  if (!value) return;
  if (!isValidEmail(value)) {
    toast.error("Enter a valid email address");
    return;
  }
  if (!form[field].includes(value)) form[field].push(value);
  newEmail[field] = "";
};

// How CC/BCC behave for the current recipient count.
const hasCopies = computed(() => form.cc.length > 0 || form.bcc.length > 0);
const ccBccModeHint = computed(() => {
  if (!hasCopies.value) return "";
  return recipientCount.value <= ccBccThreshold.value
    ? `Small send (≤ ${ccBccThreshold.value}): each recipient's email shows the CC/BCC.`
    : `Large send (> ${ccBccThreshold.value}): CC/BCC contacts each get a single copy.`;
});

// Toggle member selection
const toggleMember = (id: string) => {
  const index = form.recipientIds.indexOf(id);
  if (index > -1) {
    form.recipientIds.splice(index, 1);
  } else {
    form.recipientIds.push(id);
  }
};

const selectAll = () => {
  form.recipientIds = members.value.map((m) => m.id);
};

const deselectAll = () => {
  form.recipientIds = [];
};

// Preview modal
const showPreview = ref(false);
const previewHtml = ref("");
const previewLoading = ref(false);
// Desktop or phone width: the same HTML in a narrower frame, so switching asks the server for nothing.
const previewDevice = ref<"desktop" | "mobile">("desktop");

// Preview state for attachments
const previewAttachments = ref<{ id: string; filename: string; type: string; size: number }[]>([]);

const handlePreview = async () => {
  if (!orgId.value) return;

  previewLoading.value = true;
  try {
    const result = await emailSystem.previewEmail({
      organizationId: orgId.value,
      subject: form.subject,
      content: form.content,
      emailType: form.emailType,
      emailClass: form.emailClass,
      contentMode: apiContentMode.value,
      greeting: form.greeting || undefined,
      salutation: form.salutation || undefined,
      includeBoardFooter: form.includeBoardFooter,
      headerText: form.headerText || undefined,
      attachmentIds: form.attachmentIds.length > 0 ? form.attachmentIds : undefined,
    });
    previewHtml.value = result.html;
    previewAttachments.value = result.attachments || [];
    showPreview.value = true;
  } catch (error: any) {
    toast.error(failureReason(error, "Failed to generate preview"));
  } finally {
    previewLoading.value = false;
  }
};

// Save, send, schedule and the test send: one at a time, the page held meanwhile.
const saving = useSaving();
/** The same, with autosave held off: it waits for one on its way and starts none beside this. */
const runHeld = <T,>(key: string, work: () => Promise<T>) => saving.run(key, () => draft.hold(work));

// Save draft
const handleSaveDraft = async (key: "draft" | "unschedule" = "draft") => {
  if (sendLocked.value) return;
  if (!orgId.value || !form.subject || !form.content) {
    toast.error("Please fill in subject and content");
    return;
  }
  const org = orgId.value;

  return runHeld(key, async () => {
    try {
      const result = await guarded((expect) =>
        emailSystem.saveDraft({
          ...(expect ? { expect } : {}),
          emailId: currentEmailId.value,
          organizationId: org,
          ...draftBody(),
          status: "draft",
        })
      );
      // "Review theirs": their draft is on screen, nothing was saved.
      if (!result) return;
      currentEmailId.value = result.email.id;
      draft.finish();
      toast.success("Draft saved");
      navigateToOrg(comms.path());
      return result;
    } catch (error: any) {
      toast.error(failureReason(error, "Failed to save draft"));
      throw error;
    }
  });
};

// Send stays off after a send, and after a failure that may have sent.
const sendOnce = useSendOnce();
/** Off for good on this page: Send, and what would send again (Schedule) or call it a draft. */
const sendLocked = computed(() => !!sendOnce.locked.value);

/** Send email, to the people the send check resolved less the ones left out. */
const handleSend = async ({ recipientIds, leftOut }: { recipientIds: string[]; leftOut: number }) => {
  if (!orgId.value || !form.subject || !form.content) {
    toast.error("Please fill in subject and content");
    return;
  }
  const org = orgId.value;

  if (recipientIds.length === 0) {
    toast.error("Please select at least one recipient");
    return;
  }

  await runHeld("send", async () => {
    try {
      // For new emails, save first to create the record, then send
      let emailId = currentEmailId.value;

      if (!emailId) {
        // Save as draft first to get an emailId
        const saveResult = await emailSystem.saveDraft({
          organizationId: org,
          ...draftBody(),
          status: "draft",
        });
        emailId = saveResult.email.id;
        // A send that fails from here is tried again on this same email.
        currentEmailId.value = emailId;
      }

      const send = (expect?: { date_updated: string | null }) =>
        emailSystem.sendEmail({
          ...(expect ? { expect } : {}),
          organizationId: org,
          subject: form.subject,
          content: form.content,
          emailType: form.emailType,
          emailClass: form.emailClass,
          contentMode: apiContentMode.value,
          greeting: form.greeting || undefined,
          salutation: form.salutation || undefined,
          includeBoardFooter: form.includeBoardFooter,
          headerText: form.headerText || undefined,
          recipientIds,
          // With someone left out it is a list of people, no longer the whole group.
          recipientFilter: leftOut ? "custom" : targetingForSave().recipientFilter,
          visibility: form.visibility,
          emailId,
          attachmentIds: form.attachmentIds.length > 0 ? form.attachmentIds : undefined,
          cc: form.cc.length > 0 ? form.cc : undefined,
          bcc: form.bcc.length > 0 ? form.bcc : undefined,
        });
      // A saved draft is checked before it goes out; "Review theirs" sends nothing.
      const result = await sendOnce.attempt(() => guarded(send));
      if (!result) return;
      draft.finish();

      const held = result.stats.suppressed;
      const heldNote =
        held && (held.bounced || held.optedOut)
          ? ` · skipped ${[held.bounced ? `${held.bounced} bounced` : "", held.optedOut ? `${held.optedOut} unsubscribed` : ""].filter(Boolean).join(", ")}`
          : "";

      // The send queue: unless the inline tick already finished it, show the
      // send's progress (it carries on in the background if the dialog closes).
      if (result.queued && result.phase !== "done") {
        sendingEmailId.value = result.emailId;
        sendProgress.watchSend(result.emailId, result.progress ?? null);
        showSendProgress.value = true;
        sendingEmails.refresh();
        return;
      }

      const delivered = result.progress?.sent ?? result.stats.delivered;
      const failed = result.progress?.failed ?? result.stats.failed;
      if (failed > 0) {
        toast.warning(`Email sent with ${failed} failures. ${delivered}/${result.stats.total} accepted.`);
      } else {
        toast.success(`Email sent to ${delivered} recipients${heldNote}`);
      }

      navigateToOrg(comms.path());
    } catch (error: any) {
      // The server's sentence (a missing mailing address, a newsletter marked
      // essential, everyone selected unsubscribed) beats $fetch's "[POST] …: 400".
      toast.error(failureReason(error, "Failed to send email"));
    }
  });
};

// ---- Send progress (Phase 3b: the send queue) ----
const sendProgress = useSendProgress();
const sendingEmails = useSendingEmails();
const showSendProgress = ref(false);
// allow-saving-state: the email the progress sheet follows, not a save in flight
const sendingEmailId = ref<string | null>(null);
const closeSendProgress = () => {
  showSendProgress.value = false;
  sendProgress.stop();
  const id = sendingEmailId.value;
  sendingEmailId.value = null;
  navigateToOrg(id ? comms.path(`/${id}`) : comms.path());
};

// ---- Scheduling (Phase 9 Stage C) ----
const scheduleEnabled = ref(false);
const scheduledAt = ref(""); // datetime-local string
const recurrenceRule = ref<RecurrenceRule>("none");
// Phase 4: the Repeat choices name the chosen date's weekday ("Monthly on the
// second Tuesday"), and the sentence under the picker says what will happen.
// Recurrence follows this browser's time zone, which is stored with the email.
const browserTimeZone = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
})();
const scheduledDate = computed(() => (scheduledAt.value ? new Date(scheduledAt.value) : null));
const repeatOptions = computed(() => recurrenceOptions(scheduledDate.value, browserTimeZone));
const repeatSentence = computed(() => recurrenceSentence(recurrenceRule.value, scheduledDate.value, browserTimeZone));
// A date change can take away the nth-weekday choice the picker is on.
watch(repeatOptions, (opts) => {
  if (!opts.some((o) => o.value === recurrenceRule.value)) recurrenceRule.value = "none";
});

const handleSchedule = async () => {
  if (sendLocked.value) return;
  if (!orgId.value || !form.subject || !form.content) {
    toast.error("Please fill in subject and content");
    return;
  }
  if (!scheduledAt.value) {
    toast.error("Pick a date and time to schedule");
    return;
  }
  const org = orgId.value;
  const when = new Date(scheduledAt.value);
  if (Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) {
    toast.error("Schedule time must be in the future");
    return;
  }
  const { recipientFilter: rf, recipientIds: rids } = targetingForSave();
  if (rf === "custom" && (!rids || rids.length === 0)) {
    toast.error("Select at least one recipient to schedule");
    return;
  }

  await runHeld("schedule", async () => {
    try {
      const done = await guarded((expect) =>
        emailSystem.saveDraft({
          ...(expect ? { expect } : {}),
          emailId: currentEmailId.value,
          organizationId: org,
          ...draftBody(),
          status: "scheduled",
          scheduledAt: when.toISOString(),
          recurrenceRule: recurrenceRule.value,
          recurrenceTimeZone: recurrenceRule.value !== "none" ? browserTimeZone : null,
          recipientFilter: rf,
          recipientIds: rids,
        })
      );
      if (!done) return;
      draft.finish();
      toast.success(repeatSentence.value ? `Scheduled. ${repeatSentence.value}` : `Scheduled for ${when.toLocaleString()}`);
      navigateToOrg(comms.path());
    } catch (error: any) {
      toast.error(failureReason(error, "Failed to schedule email"));
    }
  });
};

// Cancel. A new email saves itself, so leaving would keep a draft nobody asked
// for: an empty one goes quietly, one with words is asked about. An email that was
// opened from the list, or that went out or may have, is only ever left.
const handleCancel = async () => {
  const leave = () => navigateToOrg(comms.path());
  if (props.emailId || saving.active.value || sendLocked.value) return leave();
  // Words typed a moment ago are stored first, as leaving would store them.
  await draft.flush();
  const id = currentEmailId.value;
  if (!id || saving.active.value || sendLocked.value) return leave();

  const empty = !hasContent();
  if (!empty) {
    const ok = await confirm({
      title: "Delete this draft?",
      body: "It was saved while you were writing. You can keep it and finish it later, or delete it for good.",
      confirmLabel: "Delete",
      cancelLabel: "Keep draft",
      destructive: true,
    });
    if (!ok) return leave();
  }
  await runHeld("cancel", async () => {
    try {
      // The server deletes it only if it is still a draft (or a failed send that reached nobody).
      await emailSystem.deleteEmail(id);
      draft.finish();
      rememberInAddress(null);
    } catch (error: any) {
      // An empty draft left behind is not worth holding anyone here for.
      if (!empty) {
        toast.error(failureReason(error, "Failed to delete the draft"));
        return;
      }
    }
    leave();
  });
};

// Attachment functions
const openAttachmentBrowser = async () => {
  showAttachmentBrowser.value = true;
  currentAttachmentFolder.value = orgFolderId.value || null;
  attachmentFolderPath.value = [{ id: orgFolderId.value || null, name: "Organization Files" }];
  await loadAttachmentFilesAndFolders();
};

const loadAttachmentFilesAndFolders = async () => {
  isLoadingAttachments.value = true;
  try {
    // The community's library through /api/org/storage/list, which scopes it
    // to the community and the caller's access (docs/spec-delegation.md).
    const listing = await orgStorage.list({ folderId: currentAttachmentFolder.value, scope: "library", limit: 100 });
    attachmentFiles.value = (listing.files as unknown as DirectusFile[]) || [];
    attachmentFolders.value = (listing.folders as unknown as DirectusFolder[]) || [];
  } catch (error) {
    console.error("Failed to load files:", error);
  } finally {
    isLoadingAttachments.value = false;
  }
};

const navigateToAttachmentFolder = async (folderId: string | null, folderName: string) => {
  currentAttachmentFolder.value = folderId;

  const existingIndex = attachmentFolderPath.value.findIndex((f) => f.id === folderId);
  if (existingIndex >= 0) {
    attachmentFolderPath.value = attachmentFolderPath.value.slice(0, existingIndex + 1);
  } else {
    attachmentFolderPath.value.push({ id: folderId, name: folderName });
  }

  await loadAttachmentFilesAndFolders();
};

const selectAttachmentFile = (file: DirectusFile) => {
  if (!file.id) return;

  // Check if already attached
  if (form.attachmentIds.includes(file.id)) {
    toast.info("File already attached");
    return;
  }

  form.attachmentIds.push(file.id);
  selectedAttachments.value.push({
    id: file.id,
    filename: file.filename_download || file.title || "attachment",
    type: file.type || "application/octet-stream",
    size: file.filesize || 0,
  });

  showAttachmentBrowser.value = false;
  toast.success("Attachment added");
};

const removeAttachment = (id: string) => {
  const index = form.attachmentIds.indexOf(id);
  if (index > -1) {
    form.attachmentIds.splice(index, 1);
    selectedAttachments.value = selectedAttachments.value.filter((a) => a.id !== id);
  }
};

// Attach files chosen from the universal (org-scoped) library picker.
const onLibraryPicked = (files: PickedFile[]) => {
  for (const f of files) {
    if (form.attachmentIds.includes(f.id)) continue;
    form.attachmentIds.push(f.id);
    selectedAttachments.value.push({
      id: f.id,
      filename: f.filename_download || f.title || "attachment",
      type: f.type || "application/octet-stream",
      size: f.filesize || 0,
    });
  }
  if (files.length) toast.success("Attachment added");
};

const triggerAttachmentUpload = () => {
  attachmentFileInput.value?.click();
};

const handleAttachmentUpload = async (event: Event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];

  if (!file) return;

  await attachmentSaving.run(async () => {
    try {
      // Route new email uploads into the org's Uploads/Emails subfolder.
      const result = await orgStorage.upload(file, {
        title: file.name,
        source: "email",
      });

      if (result && typeof result === "object" && "id" in result) {
        const uploadedFile = result as DirectusFile;
        form.attachmentIds.push(uploadedFile.id);
        selectedAttachments.value.push({
          id: uploadedFile.id,
          filename: uploadedFile.filename_download || file.name,
          type: uploadedFile.type || file.type,
          size: uploadedFile.filesize || file.size,
        });
        toast.success("File uploaded and attached");
      }
    } catch (error) {
      console.error("Failed to upload file:", error);
      toast.error("Failed to upload file");
    } finally {
      if (input) input.value = "";
    }
  });
};

const filteredAttachmentFiles = computed(() => {
  if (!attachmentSearchQuery.value) return attachmentFiles.value;

  const query = attachmentSearchQuery.value.toLowerCase();
  return attachmentFiles.value.filter(
    (file) => file.title?.toLowerCase().includes(query) || file.filename_download?.toLowerCase().includes(query)
  );
});

const formatFileSize = (bytes: number | null | undefined): string => {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const getFileIcon = (type: string): string => {
  if (type.startsWith("image/")) return "lucide:image";
  if (type.includes("pdf")) return "lucide:file-text";
  if (type.includes("word") || type.includes("document")) return "lucide:file-text";
  if (type.includes("excel") || type.includes("spreadsheet")) return "lucide:file-spreadsheet";
  return "lucide:file";
};

// Placeholder text for greeting field
const greetingPlaceholder = computed(() => emailSystem.defaultGreeting);

// Default salutation based on email type
const defaultSalutation = computed(() => emailSystem.defaultSalutations[form.emailType]);

// Test email state
const { user } = useUserSession();
const testEmails = ref<string[]>([]);
const showTestEmailSection = ref(false);
const testEmailResults = ref<{ email: string; success: boolean; error?: string }[]>([]);

// Initialize test emails with logged-in user's email
watch(
  () => user.value?.email,
  (email) => {
    if (email && testEmails.value.length === 0) {
      testEmails.value = [email];
    }
  },
  { immediate: true }
);

// Track current email ID (from props or after auto-save)
const currentEmailId = ref<string | undefined>(props.emailId);

// ---- The draft saves itself (useEmailDraft) ----
// Only a draft: a scheduled email changes when Schedule or Save Draft is
// pressed. A draft that failed to load never saves its empty form over itself,
// and on a phone the NoticeComposer saves its own words.
const hasContent = () => !!form.subject.trim() || !/^(\s|<p>(<br\s*\/?>)?<\/p>)*$/.test(form.content) || form.attachmentIds.length > 0;
const draft = useEmailDraft({
  emailId: currentEmailId,
  payload: draftBody,
  enabled: () => !!orgId.value && !phoneView.value && (!props.emailId || existingEmail.value?.status === "draft"),
  hasContent,
  askToLeave: () =>
    confirm({
      title: "Leave without saving?",
      body: "Your latest changes couldn't be saved and will be lost.",
      confirmLabel: "Leave",
      destructive: true,
    }),
  save: async (body, { keepalive }): Promise<boolean> => {
    try {
      const result = await guarded((expect) =>
        emailSystem.saveDraft(
          {
            ...body,
            ...(expect ? { expect } : {}),
            emailId: currentEmailId.value,
            organizationId: orgId.value!,
            status: "draft",
            autosave: true,
          },
          { keepalive }
        )
      );
      if (!result) return false;
      if (!currentEmailId.value) {
        currentEmailId.value = result.email.id;
        rememberInAddress(result.email.id);
      }
      return true;
    } catch (e: any) {
      if (e?.data?.data?.code === "not_a_draft") {
        draft.stop();
        toast.error(failureReason(e, "This email is no longer a draft, so your latest changes were not saved."));
      }
      throw e;
    }
  },
});
const draftFailure = computed(() => (draft.failure.value ? failureReason(draft.failure.value, "The draft didn't save") : undefined));
onBeforeRouteLeave(() => draft.confirmLeave());

/** A new email's first save puts its id in the address, so a reload opens it again; null takes it out. The page itself stays as it is. */
const rememberInAddress = (id: string | null) => {
  // Saved on the way out: the address already belongs to the next page.
  if (window.location.pathname !== composePath) return;
  const current = id ? `${composePath}?id=${encodeURIComponent(id)}` : composePath;
  window.history.replaceState({ ...window.history.state, current }, "", current);
};
const composePath = typeof window !== "undefined" ? window.location.pathname : "";

// ---- Someone else on this draft (docs/spec-presence.md) ----
// Presence while a saved draft differs from what was loaded; the save-time
// check on its save, schedule and send. "Review theirs" copies my subject and
// words to the clipboard and reloads the draft as saved.
const formSnapshot = () => JSON.stringify(form);
const loadedSnapshot = ref<string | null>(null);
watch(
  existingEmail,
  (email) => {
    if (email)
      nextTick(() => {
        loadedSnapshot.value = formSnapshot();
        draft.rebase();
      });
  },
  { immediate: true }
);
const editingDraft = computed(() => !!currentEmailId.value && loadedSnapshot.value != null && formSnapshot() !== loadedSnapshot.value);
const { others: draftEditors } = useEditingPresence(
  "hoa_emails",
  () => currentEmailId.value ?? null,
  editingDraft,
  () => orgId.value
);
const draftGuard = useSaveGuard({
  reload: () => refreshEmail(),
  mine: () => `${form.subject}\n\n${form.content}`,
});
watch(
  () => (existingEmail.value as any)?.date_updated,
  (d) => (draftGuard.stamp.value = d ?? null),
  { immediate: true }
);
/**
 * Run a write on a draft opened from the list through the check. An email
 * started here has no one else's save to miss. Undefined after "Review theirs".
 */
const guarded = <R,>(run: (expect: { date_updated: string | null } | undefined) => Promise<R>): Promise<R | undefined> =>
  props.emailId ? draftGuard.save(run) : run(undefined);

// Send test email - auto-saves as draft first to get an email ID for "View in Browser" link
// ---- Phones (W9.2) ----
// Plain (visual) emails and the desk's Quick notice open the NoticeComposer;
// a designed email (block builder or MJML) is shown, sent and scheduled here.
const designed = computed(() => form.contentMode !== "visual");
const phoneView = computed<"notice" | "designed" | null>(() => {
  if (props.mode === "notice") return "notice";
  if (!phoneLayout.value) return null;
  return designed.value ? "designed" : "notice";
});
// What the NoticeComposer starts from: the draft, or the template's words.
const noticeSeed = computed(() => {
  if (existingEmail.value) return { ...existingEmail.value, subject: openedSubject(existingEmail.value.subject) };
  if (startedFromTemplate.value) return { subject: form.subject, content: form.content, email_type: form.emailType } as any;
  return null;
});
const noticeAudience = computed(() => (!props.emailId ? props.audience : undefined));
const isScheduled = computed(() => (existingEmail.value as any)?.status === "scheduled");
const recipientsSentence = computed(() => {
  if (selectionMode.value === "selected") return `${recipientCount.value} chosen ${recipientCount.value === 1 ? "person" : "people"}`;
  const label = recipientFilterOptions.find((o) => o.value === recipientFilter.value)?.label ?? "All Members";
  return `${label} · ${countWords(recipientCount.value)}`;
});
const { confirm: confirmPhone } = useConfirm();
// Phone and desk alike: the send names its count and asks first, in the check sheet:
// who gets it as the server resolves it now, and what is wrong with the email.
const sendCheckOpen = ref(false);
const sendCheckRequest = computed(() => ({
  organizationId: orgId.value,
  emailId: currentEmailId.value,
  ...targetingForSave(),
  emailType: form.emailType,
  emailClass: form.emailClass,
  subject: form.subject,
  greeting: form.greeting || undefined,
  salutation: form.salutation || undefined,
  content: form.content,
}));
const sendCheckHtml = computed(() => (sendCheckOpen.value ? checkableHtml(form.content, apiContentMode.value) : ""));
/** Known only for an email started here: nothing stores whether an older draft was tested. */
const testSent = computed(() => {
  if (testEmailResults.value.some((r) => r.success)) return true;
  return props.emailId || phoneView.value ? null : false;
});
const onSendChecked = (to: { recipientIds: string[]; leftOut: number }) => {
  sendCheckOpen.value = false;
  return handleSend(to);
};
const confirmSend = () => {
  if (sendLocked.value || saving.active.value) return;
  if (!form.subject || !form.content) {
    toast.error("Please fill in subject and content");
    return;
  }
  if (!recipientCount.value) {
    toast.error("Please select at least one recipient");
    return;
  }
  sendCheckOpen.value = true;
};
const phoneScheduleOpen = ref(false);
// The sheet holds itself open while its schedule is being written.
const sheetSaving = useSaving();
const phoneScheduleError = ref<string | null>(null);
const phoneSchedule = async () => {
  const when = scheduleTime(scheduledAt.value, Date.now());
  if ("reason" in when) {
    phoneScheduleError.value = when.reason;
    return;
  }
  phoneScheduleError.value = null;
  if (!(await confirmPhone(scheduleConfirm(recipientCount.value, when.at)))) return;
  recurrenceRule.value = "none";
  await sheetSaving.run(() => handleSchedule());
};
const phoneUnschedule = async () => {
  const ok = await confirmPhone({
    title: "Unschedule this email?",
    body: "It goes back to your drafts and nothing is sent.",
    confirmLabel: "Unschedule",
  });
  if (ok) await handleSaveDraft("unschedule");
};

const handleTestEmail = async () => {
  if (!orgId.value || !form.subject || !form.content) {
    toast.error("Please fill in subject and content first");
    return;
  }

  if (testEmails.value.length === 0) {
    toast.error("Please add at least one test email address");
    return;
  }
  const org = orgId.value;
  if (!(await confirmKnownTags())) return;

  await saving.run("test", async () => {
    testEmailResults.value = [];
    // The test's "View in browser" link opens the stored draft: store the latest words first.
    await draft.flush();

    try {
      // Auto-save as draft first if no email ID exists
      // This ensures the "View in Browser" link works in test emails
      let emailId = currentEmailId.value;

      if (!emailId) {
        const saveResult = await emailSystem.saveDraft({
          organizationId: org,
          ...draftBody(),
          status: "draft",
        });
        emailId = saveResult.email.id;
        currentEmailId.value = emailId;
        toast.info("Email auto-saved as draft");
      }

      const result = await emailSystem.sendTestEmail({
        organizationId: org,
        emailId,
        testEmails: testEmails.value,
        subject: form.subject,
        content: form.content,
        emailType: form.emailType,
        emailClass: form.emailClass,
        contentMode: apiContentMode.value,
        greeting: form.greeting || undefined,
        salutation: form.salutation || undefined,
        includeBoardFooter: form.includeBoardFooter,
        headerText: form.headerText || undefined,
        attachmentIds: form.attachmentIds.length > 0 ? form.attachmentIds : undefined,
      });

      testEmailResults.value = result.results;

      if (result.details.totalFailed === 0) {
        toast.success(result.message);
      } else {
        toast.warning(result.message);
      }
    } catch (error: any) {
      toast.error(failureReason(error, "Failed to send test email"));
    }
  });
};

useSeoMeta({
  title: props.emailId ? "Edit Email" : "Compose Email",
  description: "Create and send emails to your HOA members",
});
</script>

<template>
  <div
    class="min-h-screen t-bg-subtle"
    @keydown.capture="draft.touch"
    @pointerdown.capture="draft.touch"
    @input.capture="draft.touch"
    @paste.capture="draft.touch"
    @drop.capture="draft.touch"
  >
    <div :class="phoneView ? 'px-4 pb-6 pt-2' : 'p-6'">
      <div :ref="saving.root" class="max-w-5xl mx-auto">
        <!-- Phones and Quick notice (W9.2): the plain NoticeComposer, or a
             designed email's preview, recipients and Send / Schedule. -->
        <template v-if="phoneView">
          <AppPageHeader
            :back-to="buildOrgPath(comms.path())"
            back-label="Communications"
            :title="phoneView === 'notice' ? (props.emailId ? 'Edit notice' : 'New notice') : form.subject || 'Designed email'"
            :description="phoneView === 'notice' ? 'A plain email to your members.' : undefined"
          />
          <div v-if="isLoading" class="flex justify-center py-12"><span class="spinner-ios" /></div>
          <CommunicationsNoticeComposer
            v-else-if="phoneView === 'notice'"
            :org-id="orgId ?? null"
            :members="allMembers ?? null"
            :email="noticeSeed"
            :email-id="props.emailId"
            :audience="noticeAudience"
            @reload="refreshEmail()"
          />
          <div v-else class="space-y-4" data-testid="designed-email-phone">
            <AppGroupedList>
              <AppGroupedRow title="To" :meta="recipientsSentence" data-testid="designed-recipients" />
              <AppGroupedRow
                v-if="isScheduled && (existingEmail as any)?.scheduled_at"
                title="Scheduled"
                :meta="new Date((existingEmail as any).scheduled_at).toLocaleString()"
              />
              <AppGroupedRow title="Preview" icon="lucide:eye" button :disabled="previewLoading" @click="handlePreview" />
            </AppGroupedList>
            <div class="grid gap-2">
              <AppButton
                class="w-full"
                :saving="saving.is('send')"
                saving-label="Sending…"
                :disabled="!recipientCount || sendLocked"
                data-testid="designed-send"
                @click="confirmSend"
              >
                <Icon name="lucide:send" />
                Send now
              </AppButton>
              <CommunicationsSendUnclear v-if="sendOnce.locked.value === 'unclear'" :email-id="currentEmailId" />
              <AppButton
                v-if="isScheduled"
                variant="outline"
                class="w-full"
                :saving="saving.is('unschedule')"
                :disabled="sendLocked"
                data-testid="designed-unschedule"
                @click="phoneUnschedule"
              >
                <Icon name="lucide:calendar-x" />
                Unschedule
              </AppButton>
              <AppButton
                v-else
                variant="outline"
                class="w-full"
                :disabled="sendLocked"
                data-testid="designed-schedule"
                @click="
                  phoneScheduleError = null;
                  phoneScheduleOpen = true;
                "
              >
                <Icon name="lucide:clock" />
                Schedule
              </AppButton>
            </div>
            <AppDeskOnly label="Edit this on a computer" hint="Open it on a computer to edit the email." data-testid="designed-desk-only" />
            <AppBottomSheet v-model:open="phoneScheduleOpen" title="Schedule" :description="recipientsSentence" :detents="['medium']">
              <div :ref="sheetSaving.root" class="space-y-1.5">
                <Label for="designed-when">Send on</Label>
                <DateTimeInput id="designed-when" v-model="scheduledAt" />
                <p v-if="phoneScheduleError" class="type-meta text-destructive" role="alert">{{ phoneScheduleError }}</p>
              </div>
              <template #footer>
                <AppButton variant="outline" @click="phoneScheduleOpen = false">Cancel</AppButton>
                <AppButton
                  :saving="sheetSaving.is()"
                  saving-label="Scheduling…"
                  data-testid="designed-schedule-confirm"
                  @click="phoneSchedule"
                  >Schedule</AppButton
                >
              </template>
            </AppBottomSheet>
          </div>
        </template>

        <AppPageHeader
          v-else
          :back-to="buildOrgPath(comms.path())"
          back-label="Communications"
          :title="props.emailId ? 'Edit Email' : 'Compose Email'"
          description="Create and send emails to your HOA members."
        >
          <template #actions>
            <CommunicationsDraftSavePill :state="draft.state.value" :reason="draftFailure" @retry="draft.flush()" />
            <AppButton variant="outline" size="sm" @click="openTemplatePicker">
              <Icon name="lucide:layout-template" class="w-4 h-4 mr-2" />
              Start from template
            </AppButton>
            <AppButton v-if="!comms.managed.value" variant="outline" size="sm" @click="openSaveTemplate">
              <Icon name="lucide:bookmark-plus" class="w-4 h-4 mr-2" />
              Save as template
            </AppButton>
          </template>
        </AppPageHeader>

        <!-- Loading State -->
        <div v-if="!phoneView && isLoading" class="text-center py-12">
          <Icon name="lucide:loader-2" class="w-8 h-8 animate-spin mx-auto mb-4" />
          <p class="text-sm t-text-secondary">Loading...</p>
        </div>

        <!-- No Organization State -->
        <AppEmptyState
          v-else-if="!phoneView && !organization && !hadOrganization"
          icon="lucide:alert-circle"
          title="No organization found"
          description="You aren't associated with any HOA organization, so there's nobody to send to. Ask an admin to add you to one."
        />

        <!-- Main Form -->
        <div v-else-if="!phoneView" class="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <!-- Email Content (Left) -->
          <div class="lg:col-span-2 space-y-6 order-2 lg:order-1">
            <!-- Email Type -->
            <AppCard>
              <div class="p-6 space-y-1.5">
                <CardTitle>Email Type</CardTitle>
                <CardDescription>
                  Sets the tone and styling. Every type is delivered as email, with a web version — it does not post to the resident
                  Announcements feed.
                </CardDescription>
              </div>
              <CardContent>
                <div class="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  <!-- allow-raw-button: a choice tile (email type) -->
                  <!-- allow-shape: a choice tile (email type) -->
                  <button
                    v-for="option in emailSystem.emailTypeOptions"
                    :key="option.value"
                    @click="pickEmailType(option.value)"
                    :class="[
                      'p-3 rounded-lg border-2 text-center transition-all',
                      form.emailType === option.value ? 'border-primary bg-primary/5' : 't-border hover:t-border',
                    ]"
                  >
                    <Icon :name="option.icon" class="w-5 h-5 mx-auto mb-1" />
                    <div class="text-xs font-medium">{{ option.label }}</div>
                  </button>
                </div>

                <!-- Phase 3a: the class decides the footer, the unsubscribe
                     headers and who is left out (opted-out members drop from
                     community mail; bounced addresses from both). -->
                <div class="mt-5 space-y-2" data-email-class>
                  <div class="flex flex-wrap items-center justify-between gap-3">
                    <p class="text-sm font-medium t-text">Delivery</p>
                    <AppSegmentedControl
                      :items="emailClassItems"
                      :model-value="form.emailClass"
                      size="sm"
                      label="Email class"
                      @update:model-value="setEmailClass"
                    />
                  </div>
                  <p class="text-xs t-text-muted">
                    <template v-if="form.emailClass === 'essential'">
                      Essential: dues, meetings, violations, governance. Goes to every member with a working address and can't be
                      unsubscribed — the footer says so.
                    </template>
                    <template v-else>
                      Community: news and announcements. Carries an unsubscribe link and your mailing address; members who opted out are
                      skipped.
                    </template>
                    <template v-if="!canBeEssential(form.emailType)"> A newsletter is always community.</template>
                  </p>
                </div>
              </CardContent>
            </AppCard>

            <!-- Subject & Content -->
            <AppCard>
              <div class="p-6 space-y-1.5">
                <div class="flex items-center justify-between gap-3 flex-wrap">
                  <div class="flex items-center gap-3 flex-wrap">
                    <CardTitle>Email Content</CardTitle>
                    <!-- Optional AI helper — drafts/rewrites subject + body. Lives
                         here (not in the field flow) so Subject → Body stays the
                         primary path. Self-hides when AI is unconfigured. -->
                    <AiDraftWithAi :org-id="orgId" v-model:subject="form.subject" v-model:content="form.content" />
                  </div>
                  <!-- Editor mode toggle: visual rich text · block builder · raw MJML -->
                  <div class="inline-flex rounded-lg border t-border p-0.5">
                    <!-- allow-raw-button: a segment of the content-mode control -->
                    <!-- allow-shape: a segment of the content-mode control -->
                    <button
                      type="button"
                      @click="form.contentMode = 'visual'"
                      :class="[
                        'px-3 py-1 text-xs font-medium rounded-md transition-colors',
                        form.contentMode === 'visual' ? 'bg-primary text-primary-foreground' : 't-text-secondary hover:t-bg-subtle',
                      ]"
                    >
                      <Icon name="lucide:type" class="w-3.5 h-3.5 mr-1 inline" />
                      Visual
                    </button>
                    <!-- allow-raw-button: a segment of the content-mode control -->
                    <!-- allow-shape: a segment of the content-mode control -->
                    <button
                      type="button"
                      @click="form.contentMode = 'builder'"
                      :class="[
                        'px-3 py-1 text-xs font-medium rounded-md transition-colors',
                        form.contentMode === 'builder' ? 'bg-primary text-primary-foreground' : 't-text-secondary hover:t-bg-subtle',
                      ]"
                    >
                      <Icon name="lucide:layout-template" class="w-3.5 h-3.5 mr-1 inline" />
                      Builder
                    </button>
                    <!-- allow-raw-button: a segment of the content-mode control -->
                    <!-- allow-shape: a segment of the content-mode control -->
                    <button
                      type="button"
                      @click="form.contentMode = 'mjml'"
                      :class="[
                        'px-3 py-1 text-xs font-medium rounded-md transition-colors',
                        form.contentMode === 'mjml' ? 'bg-primary text-primary-foreground' : 't-text-secondary hover:t-bg-subtle',
                      ]"
                    >
                      <Icon name="lucide:code-2" class="w-3.5 h-3.5 mr-1 inline" />
                      MJML / HTML
                    </button>
                  </div>
                </div>
              </div>
              <CardContent class="space-y-4">
                <div class="space-y-2">
                  <div class="flex items-center justify-between gap-2">
                    <Label for="subject">Subject *</Label>
                    <EmailMergeFieldPicker @pick="(t: string) => insertIntoNamedField('subject', t)" />
                  </div>
                  <AppInput id="subject" v-model="form.subject" placeholder="Enter email subject..." class="text-lg" />
                </div>

                <div class="space-y-2">
                  <Label for="header-line">Header line (under logo)</Label>
                  <AppInput id="header-line" v-model="form.headerText" placeholder="Official Communication of {{org_name}}" />
                  <p class="text-xs t-text-muted">
                    Optional. Overrides your organization's default for this send. Use
                    <code class="t-bg-subtle px-1 rounded">&#123;&#123;org_name&#125;&#125;</code> or
                    <code class="t-bg-subtle px-1 rounded">&#123;&#123;org_legal_name&#125;&#125;</code> as placeholders (<code
                      class="t-bg-subtle px-1 rounded"
                      >{name}</code
                    >
                    still works). Leave empty to use the org default.
                  </p>
                </div>

                <div class="space-y-2">
                  <div class="flex items-center justify-between gap-2">
                    <Label for="greeting">Greeting</Label>
                    <EmailMergeFieldPicker @pick="(t: string) => insertIntoNamedField('greeting', t)" />
                  </div>
                  <AppInput id="greeting" v-model="form.greeting" :placeholder="greetingPlaceholder" />
                  <p class="text-xs t-text-muted">
                    Leave the greeting without a tag and each email adds the recipient's first name ("Hello Jordan,"). Or place it yourself
                    with
                    <code class="t-bg-subtle px-1 rounded">&#123;&#123;first_name&#125;&#125;</code>. When a member has no first name,
                    "neighbor" is used. The preview shows sample values.
                  </p>
                </div>

                <div class="space-y-2">
                  <div class="flex items-center justify-between gap-2">
                    <Label for="content">Message *</Label>
                    <EmailMergeFieldPicker @pick="insertMergeField" />
                  </div>
                  <TiptapEditor
                    v-if="form.contentMode === 'visual'"
                    ref="tiptapRef"
                    v-model="form.content"
                    placeholder="Write your email message here..."
                    :folder-id="orgFolderId"
                  />
                  <div v-else-if="form.contentMode === 'builder'" @focusin="onBuilderFocusin">
                    <EmailBuilderRoot
                      :key="builderKey"
                      v-model:mjml="form.content"
                      v-model:canvas="builderCanvas"
                      @edit="draft.touch"
                      :org-id="orgId"
                      :open-wizard="openAiWizard"
                      @update:subject="
                        (s: string) => {
                          if (s) form.subject = s;
                        }
                      "
                    />
                  </div>
                  <template v-else>
                    <textarea
                      ref="mjmlRef"
                      v-model="form.content"
                      @focus="mjmlHasCursor = true"
                      rows="18"
                      spellcheck="false"
                      placeholder="<mjml>&#10;  <mj-body>&#10;    <mj-section><mj-column>&#10;      <mj-text>Hello {{first_name}}</mj-text>&#10;    </mj-column></mj-section>&#10;  </mj-body>&#10;</mjml>"
                      class="w-full font-mono text-xs leading-relaxed rounded-lg border t-border t-bg-subtle p-3 focus:outline-none focus:ring-2 focus:ring-primary/40"
                    />
                  </template>
                  <p class="text-xs t-text-muted">
                    <template v-if="form.contentMode === 'visual'">
                      Use the toolbar to format text, add images, or browse your organization's files.
                    </template>
                    <template v-else-if="form.contentMode === 'builder'">
                      Add blocks, drag to reorder, and edit each block's content. Merge fields like
                      <code class="t-bg-subtle px-1 rounded">&#123;&#123;first_name&#125;&#125;</code> work inside text blocks: click a text
                      field, then pick a field above (with no field selected it is copied to your clipboard).
                    </template>
                    <template v-else>
                      Write raw <strong>MJML</strong> (compiled on send) or plain HTML for full control. Merge fields like
                      <code class="t-bg-subtle px-1 rounded">&#123;&#123;first_name&#125;&#125;</code> work in both modes.
                    </template>
                    Preview shows sample values (e.g. "Jordan") in every mode; each recipient gets their own. Add a fallback for empty
                    values with
                    <code class="t-bg-subtle px-1 rounded">&#123;&#123;first_name|friend&#125;&#125;</code>.
                  </p>
                </div>
              </CardContent>
            </AppCard>

            <!-- Footer Options -->
            <AppCard>
              <div class="p-6 space-y-1.5">
                <CardTitle>Footer Options</CardTitle>
                <CardDescription>
                  Applies to every email, visual, MJML or builder: salutation, board list, address, &copy; line and unsubscribe block. In
                  MJML, put <code class="t-bg-subtle px-1 rounded">&lt;!-- @FOOTER --&gt;</code>
                  where the footer should go; otherwise it comes last.
                </CardDescription>
              </div>
              <CardContent class="space-y-4">
                <div class="space-y-2">
                  <Label for="salutation">Custom Salutation</Label>
                  <AppInput id="salutation" v-model="form.salutation" :placeholder="defaultSalutation" />
                  <p class="text-xs t-text-muted">Leave empty to use the default salutation for this email type.</p>
                </div>

                <div class="flex items-center gap-3">
                  <AppSwitch id="include-board" v-model="form.includeBoardFooter" />
                  <Label for="include-board" class="cursor-pointer"> Include board members in footer </Label>
                </div>
              </CardContent>
            </AppCard>

            <!-- Attachments -->
            <AppCard>
              <div class="p-6 space-y-1.5">
                <CardTitle class="flex items-center gap-2">
                  <Icon name="lucide:paperclip" class="w-5 h-5" />
                  Attachments
                </CardTitle>
                <CardDescription> Add files to include with your email </CardDescription>
              </div>
              <CardContent class="space-y-4">
                <!-- Add attachment buttons -->
                <div class="flex gap-2">
                  <AppButton variant="outline" size="sm" @click="openAttachmentBrowser">
                    <Icon name="lucide:folder-open" class="w-4 h-4 mr-2" />
                    Browse Files
                  </AppButton>
                  <StorageFilePickerButton
                    source="email"
                    multiple
                    label="Library"
                    icon="lucide:library"
                    variant="outline"
                    title="Attach from the organization library"
                    @select="onLibraryPicked"
                  />
                  <AppButton
                    variant="outline"
                    size="sm"
                    :saving="attachmentSaving.is()"
                    saving-label="Uploading…"
                    @click="triggerAttachmentUpload"
                  >
                    <Icon name="lucide:upload" class="w-4 h-4 mr-2" />
                    Upload New
                  </AppButton>
                  <input ref="attachmentFileInput" type="file" class="hidden" @change="handleAttachmentUpload" />
                </div>

                <!-- Selected attachments list -->
                <div v-if="selectedAttachments.length > 0" class="space-y-2">
                  <div
                    v-for="attachment in selectedAttachments"
                    :key="attachment.id"
                    class="flex items-center justify-between p-3 t-bg-subtle rounded-lg border"
                  >
                    <div class="flex items-center gap-3 min-w-0">
                      <Icon :name="getFileIcon(attachment.type)" class="w-5 h-5 t-text-muted flex-shrink-0" />
                      <div class="min-w-0">
                        <div class="font-medium text-sm truncate">
                          {{ attachment.filename }}
                        </div>
                        <div class="text-xs t-text-muted">
                          {{ formatFileSize(attachment.size) }}
                        </div>
                      </div>
                    </div>
                    <AppButton variant="ghost" size="sm" @click="removeAttachment(attachment.id)">
                      <Icon name="lucide:x" class="w-4 h-4 t-text-muted" />
                    </AppButton>
                  </div>
                </div>

                <AppEmptyState
                  v-else
                  compact
                  icon="lucide:paperclip"
                  title="No attachments"
                  description="Attach a document from your files, and recipients get it with the email."
                />
              </CardContent>
            </AppCard>
          </div>

          <!-- Recipients & Actions (Right) - Sticky on md+ -->
          <!-- Below lg the column dissolves into the grid (max-lg:contents): the
               recipient cards lead, the content follows, and Send comes last
               instead of sitting above the email it sends. -->
          <div class="max-lg:contents order-1 lg:order-2 lg:sticky lg:top-[calc(var(--app-chrome-h,4rem)+1.5rem)] lg:self-start space-y-6">
            <!-- Recipients Card -->
            <AppCard>
              <div class="p-6 space-y-1.5">
                <CardTitle>Recipients</CardTitle>
                <CardDescription>
                  {{ recipientCount }} member{{ recipientCount !== 1 ? "s" : "" }}
                  selected
                </CardDescription>
              </div>
              <CardContent class="space-y-4">
                <!-- Recipient Filter -->
                <div class="space-y-2">
                  <Label class="text-sm font-medium">Filter Recipients</Label>
                  <div class="grid grid-cols-3 gap-2">
                    <!-- allow-raw-button: a choice tile (recipient filter) -->
                    <!-- allow-shape: a choice tile (recipient filter) -->
                    <button
                      v-for="option in recipientFilterOptions"
                      :key="option.value"
                      @click="recipientFilter = option.value"
                      :class="[
                        'p-2 rounded-lg border text-center transition-all text-xs',
                        recipientFilter === option.value ? 'border-primary bg-primary/5 text-primary' : 't-border hover:t-border',
                      ]"
                    >
                      <Icon :name="option.icon" class="w-4 h-4 mx-auto mb-1" />
                      <div class="font-medium">{{ option.label }}</div>
                      <div class="t-text-muted">({{ memberCounts[option.value] }})</div>
                    </button>
                  </div>
                </div>

                <Separator />

                <!-- Selection Mode -->
                <div class="space-y-3">
                  <div class="flex items-center gap-3">
                    <input type="radio" id="all-members" v-model="selectionMode" value="all" class="w-4 h-4" />
                    <Label for="all-members" class="cursor-pointer"> All {{ recipientTypeLabel }} ({{ members.length }}) </Label>
                  </div>
                  <div class="flex items-center gap-3">
                    <input type="radio" id="selected-members" v-model="selectionMode" value="selected" class="w-4 h-4" />
                    <Label for="selected-members" class="cursor-pointer"> Select specific members </Label>
                  </div>
                </div>

                <!-- Member Selection List -->
                <div v-if="selectionMode === 'selected'" class="border rounded-lg max-h-80 overflow-y-auto">
                  <div class="p-2 border-b t-bg-subtle flex justify-between items-center sticky top-0">
                    <span class="text-sm t-text-secondary"> {{ form.recipientIds.length }} selected </span>
                    <div class="flex gap-2">
                      <AppButton variant="ghost" size="sm" @click="selectAll"> All </AppButton>
                      <AppButton variant="ghost" size="sm" @click="deselectAll"> None </AppButton>
                    </div>
                  </div>
                  <div
                    v-for="member in members"
                    :key="member.id"
                    @click="toggleMember(member.id)"
                    :class="[
                      'p-3 border-b last:border-b-0 cursor-pointer flex items-center gap-3',
                      // hover:t-bg-subtle is unlayered: on a picked row it would
                      // replace the tint while hovered.
                      form.recipientIds.includes(member.id) ? 'bg-primary/5' : 'hover:t-bg-subtle',
                    ]"
                  >
                    <Checkbox :model-value="form.recipientIds.includes(member.id)" @click.stop="toggleMember(member.id)" />
                    <div class="flex-1 min-w-0">
                      <div class="font-medium truncate flex items-center gap-2">
                        {{ member.first_name }} {{ member.last_name }}
                        <span
                          v-if="residencyOf(member)"
                          :class="[
                            'text-[10px] px-1.5 py-0.5 rounded-md uppercase font-semibold',
                            residencyOf(member) !== 'Tenant'
                              ? 'bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-200'
                              : 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-200',
                          ]"
                        >
                          {{ residencyOf(member) }}
                        </span>
                      </div>
                      <div class="text-xs t-text-muted truncate">
                        {{ member.email }}
                      </div>
                    </div>
                  </div>
                  <div v-if="!members.length" class="p-4 text-center t-text-muted text-sm">
                    No {{ recipientTypeLabel }} with email addresses found
                  </div>
                </div>
              </CardContent>
            </AppCard>

            <!-- Who can open the web version -->
            <AppCard data-email-visibility>
              <div class="p-6 space-y-1.5">
                <CardTitle>Who can open it on the web</CardTitle>
                <CardDescription> Each email has a web version, behind its "view in browser" link. </CardDescription>
              </div>
              <CardContent class="space-y-2">
                <AppSegmentedControl
                  v-if="canBePublic"
                  :items="visibilityItems"
                  :model-value="form.visibility"
                  size="sm"
                  label="Who can open it on the web"
                  @update:model-value="setVisibility"
                />
                <p v-else class="text-sm font-medium t-text">Private</p>
                <p class="text-xs t-text-muted">
                  {{ visibilityBlurb }}
                  <template v-if="!canBePublic"> Only an email to all members can be made public.</template>
                </p>
              </CardContent>
            </AppCard>

            <!-- CC / BCC -->
            <AppCard>
              <div class="p-6 space-y-1.5">
                <CardTitle>Copy others</CardTitle>
                <CardDescription> Add the Board, Property Manager, or any address as CC/BCC. </CardDescription>
              </div>
              <CardContent class="space-y-5">
                <template v-for="field in ['cc', 'bcc'] as const" :key="field">
                  <div class="space-y-2">
                    <Label class="text-sm font-medium uppercase tracking-wide">
                      {{ field === "cc" ? "CC" : "BCC" }}
                    </Label>

                    <!-- Group quick-toggles -->
                    <div class="grid grid-cols-2 gap-2">
                      <!-- allow-raw-button: a choice tile (copy group) -->
                      <!-- allow-shape: a choice tile (copy group) -->
                      <button
                        type="button"
                        @click="toggleGroup(field, CC_TOKEN_BOARD)"
                        :class="[
                          'p-2 rounded-lg border text-center transition-all text-xs font-medium',
                          hasBoard(field) ? 'border-primary bg-primary/5 text-primary' : 't-border hover:t-border',
                        ]"
                      >
                        <Icon name="lucide:users" class="w-4 h-4 mx-auto mb-1" />
                        Board
                      </button>
                      <!-- allow-raw-button: a choice tile (copy group) -->
                      <!-- allow-shape: a choice tile (copy group) -->
                      <button
                        type="button"
                        @click="toggleGroup(field, CC_TOKEN_PROPERTY_MANAGER)"
                        :class="[
                          'p-2 rounded-lg border text-center transition-all text-xs font-medium',
                          hasPm(field) ? 'border-primary bg-primary/5 text-primary' : 't-border hover:t-border',
                        ]"
                      >
                        <Icon name="lucide:briefcase" class="w-4 h-4 mx-auto mb-1" />
                        Property Manager
                      </button>
                    </div>

                    <!-- Current entries -->
                    <div v-if="form[field].length" class="flex flex-wrap gap-1.5">
                      <span
                        v-for="entry in form[field]"
                        :key="entry"
                        class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs bg-primary/10 text-primary"
                      >
                        {{ ccTokenLabel(entry) }}
                        <!-- allow-raw-button: the remove mark inside a recipient chip -->
                        <!-- allow-pill: a button, made a capsule -->
                        <button
                          type="button"
                          @click="removeEntry(field, entry)"
                          class="rounded-full hover:opacity-70"
                          :aria-label="`Remove ${ccTokenLabel(entry)}`"
                        >
                          <Icon name="lucide:x" class="w-3 h-3" />
                        </button>
                      </span>
                    </div>

                    <!-- Free-form email entry -->
                    <div class="flex gap-2">
                      <AppInput
                        v-model="newEmail[field]"
                        type="email"
                        placeholder="name@example.com"
                        class="text-sm"
                        @keydown.enter.prevent="addEmailEntry(field)"
                      />
                      <AppButton type="button" variant="outline" size="sm" @click="addEmailEntry(field)"> Add </AppButton>
                    </div>
                  </div>
                </template>

                <p v-if="ccBccModeHint" class="text-xs t-text-muted">
                  <Icon name="lucide:info" class="w-3 h-3 inline mr-1" />{{ ccBccModeHint }}
                </p>
              </CardContent>
            </AppCard>

            <!-- Actions -->
            <AppCard class="max-lg:order-3">
              <CardContent class="pt-6 space-y-3">
                <AppButton
                  class="w-full"
                  size="lg"
                  data-testid="desk-send"
                  @click="confirmSend"
                  :saving="saving.is('send')"
                  saving-label="Sending…"
                  :disabled="recipientCount === 0 || sendLocked"
                >
                  <Icon name="lucide:send" class="w-5 h-5 mr-2" />
                  Send to {{ recipientCount }} member{{ recipientCount !== 1 ? "s" : "" }}
                </AppButton>
                <CommunicationsSendUnclear v-if="sendOnce.locked.value === 'unclear'" :email-id="currentEmailId" />

                <!-- Schedule for later -->
                <div class="rounded-lg border t-border">
                  <!-- This row must NOT be a <button>. A Switch renders its own
                       <button>, and a button inside a button is invalid HTML:
                       the parser auto-closes the outer one, so the DOM never
                       matches what the server serialized and the page hydrates
                       with a mismatch. It also made the switch itself inert —
                       reka-ui set the value, then the click bubbled to the
                       wrapper and flipped it straight back, so only the label
                       ever worked. This is the row shape every other Switch in
                       the app already uses. -->
                  <div class="flex items-center justify-between w-full px-3 py-2">
                    <Label class="text-sm font-medium flex items-center gap-1.5">
                      <Icon name="lucide:calendar-clock" class="w-4 h-4" />
                      Schedule for later
                    </Label>
                    <AppSwitch v-model="scheduleEnabled" aria-label="Schedule for later" />
                  </div>
                  <div v-if="scheduleEnabled" class="px-3 pb-3 pt-1 space-y-3 border-t t-border">
                    <div class="space-y-1.5">
                      <Label for="sched-at" class="text-xs">Send at</Label>
                      <DateTimeInput id="sched-at" v-model="scheduledAt" class="w-full" />
                    </div>
                    <div class="space-y-1.5">
                      <Label for="sched-repeat" class="text-xs">Repeat</Label>
                      <select id="sched-repeat" v-model="recurrenceRule" class="glass-field w-full text-sm rounded-md px-3 py-2">
                        <option v-for="o in repeatOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
                      </select>
                      <p v-if="repeatSentence" class="text-xs t-text-secondary" data-testid="repeat-sentence">
                        {{ repeatSentence }}
                      </p>
                    </div>
                    <AppButton
                      class="w-full"
                      data-testid="desk-schedule"
                      @click="handleSchedule"
                      :saving="saving.is('schedule')"
                      :disabled="sendLocked"
                      saving-label="Scheduling…"
                    >
                      <Icon name="lucide:calendar-clock" class="w-4 h-4 mr-2" />
                      Schedule
                    </AppButton>
                    <p class="text-[11px] t-text-muted">Recipients are locked in at schedule time using the selection above.</p>
                  </div>
                </div>

                <div class="grid grid-cols-2 gap-3">
                  <AppButton variant="outline" @click="handlePreview" :disabled="previewLoading || !form.subject || !form.content">
                    <Icon v-if="previewLoading" name="lucide:loader-2" class="w-4 h-4 mr-2 animate-spin" />
                    <Icon v-else name="lucide:eye" class="w-4 h-4 mr-2" />
                    Preview
                  </AppButton>
                  <AppButton
                    variant="outline"
                    data-testid="desk-draft"
                    @click="handleSaveDraft()"
                    :saving="saving.is('draft')"
                    :disabled="sendLocked"
                  >
                    <Icon name="lucide:save" class="w-4 h-4 mr-2" />
                    Save Draft
                  </AppButton>
                </div>

                <AppEditingPresence :others="draftEditors" />
                <AppButton
                  variant="ghost"
                  class="w-full"
                  data-testid="desk-cancel"
                  :saving="saving.is('cancel')"
                  saving-label="Deleting…"
                  @click="handleCancel"
                >
                  Cancel
                </AppButton>
              </CardContent>
            </AppCard>

            <!-- Test Email -->
            <AppCard>
              <div class="px-6">
                <!-- allow-raw-button: a full-width row that expands the test-send section -->
                <button
                  type="button"
                  class="flex items-center justify-between w-full text-left"
                  @click="showTestEmailSection = !showTestEmailSection"
                >
                  <div class="flex items-center gap-2">
                    <Icon name="lucide:flask-conical" class="w-5 h-5 text-warning" />
                    <CardTitle class="text-base">Test Delivery</CardTitle>
                  </div>
                  <Icon :name="showTestEmailSection ? 'lucide:chevron-up' : 'lucide:chevron-down'" class="w-4 h-4 t-text-muted" />
                </button>
                <CardDescription v-if="!showTestEmailSection"> Send a test email before sending to all recipients </CardDescription>
              </div>

              <CardContent v-if="showTestEmailSection" class="pt-0 space-y-4">
                <p class="text-sm t-text-secondary">
                  Test your email in multiple clients (Gmail, Outlook, etc.) before sending to all recipients.
                </p>

                <FormEmailTagInput
                  v-model="testEmails"
                  :default-email="user?.email"
                  placeholder="Enter email and press Enter"
                  :max-emails="5"
                />

                <!-- Test Results -->
                <div v-if="testEmailResults.length > 0" class="space-y-2">
                  <div class="text-sm font-medium t-text">Results:</div>
                  <div v-for="result in testEmailResults" :key="result.email" class="flex items-center gap-2 text-sm">
                    <Icon
                      :name="result.success ? 'lucide:check-circle' : 'lucide:x-circle'"
                      :class="result.success ? 'text-success' : 'text-destructive'"
                      class="w-4 h-4 flex-shrink-0"
                    />
                    <span class="truncate">{{ result.email }}</span>
                    <span v-if="result.error" class="text-destructive text-xs"> ({{ result.error }}) </span>
                  </div>
                </div>

                <AppButton
                  variant="outline"
                  class="w-full"
                  @click="handleTestEmail"
                  :saving="saving.is('test')"
                  saving-label="Sending…"
                  :disabled="testEmails.length === 0 || !form.subject || !form.content"
                >
                  <Icon name="lucide:send" class="w-4 h-4 mr-2" />
                  Send Test Email{{ testEmails.length > 1 ? "s" : "" }}
                </AppButton>
              </CardContent>
            </AppCard>
          </div>
        </div>

        <!-- Template Picker -->
        <Dialog v-model:open="showTemplatePicker">
          <AppDialogContent class="sm:max-w-2xl max-h-[80vh] flex flex-col">
            <DialogHeader>
              <DialogTitle>Start from a template</DialogTitle>
              <DialogDescription> Pick a saved template to pre-fill the subject, content, and settings. </DialogDescription>
            </DialogHeader>

            <div class="flex-1 overflow-y-auto min-h-[200px]">
              <div v-if="loadingTemplates" class="flex items-center justify-center py-12">
                <Icon name="lucide:loader-2" class="w-7 h-7 animate-spin t-text-muted" />
              </div>
              <AppEmptyState
                v-else-if="availableTemplates.length === 0"
                compact
                icon="lucide:layout-template"
                title="No templates yet"
                description="Build an email you expect to send again, then choose “Save as template” — it will be waiting here next time."
              />
              <div v-else class="space-y-2">
                <!-- allow-raw-button: a template card in a list -->
                <!-- allow-shape: a template card in a list -->
                <button
                  v-for="tpl in availableTemplates"
                  :key="tpl.id"
                  type="button"
                  class="w-full text-left p-3 rounded-lg border t-border hover:border-primary hover:bg-primary/5 transition-colors"
                  @click="applyTemplate(tpl)"
                >
                  <div class="flex items-center gap-2">
                    <span class="font-medium">{{ tpl.name }}</span>
                    <span class="text-[10px] uppercase font-semibold px-1.5 py-0.5 rounded-md t-bg-subtle t-text-secondary">
                      {{ tpl.email_type }}
                    </span>
                    <span
                      v-if="!emailTemplates.isOwnedBy(tpl, orgId || '')"
                      class="text-[10px] uppercase font-semibold px-1.5 py-0.5 rounded-md bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-200"
                    >
                      Global
                    </span>
                  </div>
                  <p v-if="tpl.description" class="text-sm t-text-muted mt-0.5 truncate">
                    {{ tpl.description }}
                  </p>
                  <p v-if="tpl.subject" class="text-xs t-text-muted mt-0.5 truncate">Subject: {{ tpl.subject }}</p>
                </button>
              </div>
            </div>

            <DialogFooter>
              <AppButton variant="outline" @click="showTemplatePicker = false">Cancel</AppButton>
            </DialogFooter>
          </AppDialogContent>
        </Dialog>

        <CommunicationsSendCheckSheet
          v-model:open="sendCheckOpen"
          :request="sendCheckRequest"
          :html="sendCheckHtml"
          :test-sent="testSent"
          :everyone="form.visibility === 'public'"
          @send="onSendChecked"
        />

        <!-- Send progress (the send queue) -->
        <Dialog
          :open="showSendProgress"
          @update:open="
            (v: boolean) => {
              if (!v) closeSendProgress();
            }
          "
        >
          <AppDialogContent class="sm:max-w-md" data-testid="send-progress-dialog">
            <DialogHeader>
              <DialogTitle>{{ sendProgress.done.value ? "Sent" : "Sending" }} “{{ form.subject }}”</DialogTitle>
              <DialogDescription>
                {{
                  sendProgress.done.value
                    ? "Every recipient has been handed to the mail service."
                    : "You can close this — the send carries on in the background."
                }}
              </DialogDescription>
            </DialogHeader>
            <CommunicationsSendProgress
              :progress="sendProgress.progress.value"
              :resuming="sendProgress.resuming.value"
              :resume-error="sendProgress.resumeError.value"
              @resume="sendProgress.resume()"
            />
            <DialogFooter>
              <AppButton data-testid="send-progress-close" @click="closeSendProgress">
                {{ sendProgress.done.value ? "Done" : "Close" }}
              </AppButton>
            </DialogFooter>
          </AppDialogContent>
        </Dialog>

        <!-- Save as Template -->
        <AppBottomSheet
          v-model:open="showSaveTemplate"
          title="Save as template"
          description="Save the current subject, content, type, greeting, and salutation as a reusable template."
          size="sm"
        >
          <form id="email-save-template" :ref="savingTemplate.root" class="space-y-4" @submit.prevent="saveAsTemplate">
            <div class="space-y-2">
              <Label for="tpl-name">Template name *</Label>
              <AppInput id="tpl-name" v-model="newTemplate.name" placeholder="e.g. Monthly Newsletter" />
            </div>
            <div class="space-y-2">
              <Label for="tpl-desc">Description</Label>
              <AppInput id="tpl-desc" v-model="newTemplate.description" placeholder="Optional — when to use this" />
            </div>
          </form>

          <template #footer>
            <AppButton type="button" variant="outline" @click="showSaveTemplate = false">Cancel</AppButton>
            <AppButton type="submit" form="email-save-template" :saving="savingTemplate.is()" :disabled="!newTemplate.name.trim()">
              <Icon name="lucide:bookmark-plus" class="w-4 h-4 mr-2" />
              Save template
            </AppButton>
          </template>
        </AppBottomSheet>

        <!-- Preview Modal -->
        <Dialog v-model:open="showPreview">
          <AppDialogContent class="max-w-4xl max-h-[90vh] overflow-hidden">
            <DialogHeader>
              <DialogTitle>Email Preview</DialogTitle>
              <DialogDescription> This is how your email will appear to recipients </DialogDescription>
            </DialogHeader>
            <!-- An iframe, not v-html: the email's <style> (the board's 2-up columns, mobile
                 stacking) lives in its <head>, which v-html drops. No sandbox flags = no scripts. -->
            <div class="flex justify-center gap-1" role="group" aria-label="Preview width">
              <AppButton
                v-for="d in [
                  { key: 'desktop', label: 'Desktop', icon: 'lucide:monitor' },
                  { key: 'mobile', label: 'Mobile', icon: 'lucide:smartphone' },
                ] as const"
                :key="d.key"
                type="button"
                size="sm"
                :variant="previewDevice === d.key ? 'default' : 'outline'"
                :aria-pressed="previewDevice === d.key"
                @click="previewDevice = d.key"
              >
                <Icon :name="d.icon" class="w-3.5 h-3.5 mr-1.5" />
                {{ d.label }}
              </AppButton>
            </div>
            <iframe
              :srcdoc="previewHtml"
              sandbox=""
              title="Email preview"
              class="w-full h-[70vh] border rounded-lg bg-white mx-auto"
              :style="previewDevice === 'mobile' ? { maxWidth: '375px' } : undefined"
            ></iframe>
            <!-- Attachments in preview -->
            <div v-if="previewAttachments.length > 0" class="mt-4">
              <div class="text-sm font-medium t-text mb-2 flex items-center gap-2">
                <Icon name="lucide:paperclip" class="w-4 h-4" />
                Attachments ({{ previewAttachments.length }})
              </div>
              <div class="flex flex-wrap gap-2">
                <div
                  v-for="attachment in previewAttachments"
                  :key="attachment.id"
                  class="flex items-center gap-2 px-3 py-2 t-bg-subtle rounded-lg text-sm"
                >
                  <Icon :name="getFileIcon(attachment.type)" class="w-4 h-4 t-text-muted" />
                  <span class="font-medium">{{ attachment.filename }}</span>
                  <span class="t-text-muted">({{ formatFileSize(attachment.size) }})</span>
                </div>
              </div>
            </div>
          </AppDialogContent>
        </Dialog>

        <!-- Attachment Browser Dialog -->
        <!-- allow-form-dialog: an attachment picker (its search box filters), not a record form -->
        <Dialog v-model:open="showAttachmentBrowser">
          <AppDialogContent class="sm:max-w-3xl max-h-[80vh] flex flex-col">
            <DialogHeader>
              <DialogTitle>Select Attachment</DialogTitle>
              <DialogDescription> Choose a file to attach to your email </DialogDescription>
            </DialogHeader>

            <!-- Breadcrumb Navigation -->
            <div class="flex items-center gap-1 text-sm border-b pb-2">
              <template v-for="(folder, index) in attachmentFolderPath" :key="folder.id">
                <!-- allow-raw-button: a breadcrumb text link -->
                <button
                  type="button"
                  class="hover:text-primary hover:underline"
                  :class="{ 'font-medium': index === attachmentFolderPath.length - 1 }"
                  @click="navigateToAttachmentFolder(folder.id, folder.name)"
                >
                  {{ folder.name }}
                </button>
                <Icon v-if="index < attachmentFolderPath.length - 1" name="lucide:chevron-right" class="w-4 h-4 t-text-muted" />
              </template>
            </div>

            <!-- Search -->
            <div class="relative">
              <Icon name="lucide:search" class="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 t-text-muted" />
              <AppInput v-model="attachmentSearchQuery" placeholder="Search files..." class="pl-9" />
            </div>

            <!-- File Grid -->
            <div class="flex-1 overflow-y-auto min-h-[300px]">
              <div v-if="isLoadingAttachments" class="flex items-center justify-center h-full">
                <Icon name="lucide:loader-2" class="w-8 h-8 animate-spin t-text-muted" />
              </div>

              <div
                v-else-if="attachmentFolders.length === 0 && filteredAttachmentFiles.length === 0"
                class="flex flex-col items-center justify-center h-full t-text-muted"
              >
                <Icon name="lucide:folder-x" class="w-12 h-12 mb-2" />
                <p>No files found in this folder</p>
              </div>

              <div v-else class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 p-1">
                <!-- Folders -->
                <!-- allow-raw-button: a folder tile -->
                <!-- allow-shape: a folder tile -->
                <button
                  v-for="folder in attachmentFolders"
                  :key="folder.id"
                  type="button"
                  class="flex flex-col items-center p-3 rounded-lg border hover:t-bg-subtle hover:t-border transition-colors"
                  @click="navigateToAttachmentFolder(folder.id, folder.name || 'Folder')"
                >
                  <Icon name="lucide:folder" class="w-10 h-10 text-amber-600 dark:text-amber-400 mb-2" />
                  <span class="text-sm text-center truncate w-full">
                    {{ folder.name || "Folder" }}
                  </span>
                </button>

                <!-- Files -->
                <!-- allow-raw-button: a file tile -->
                <!-- allow-shape: a file tile -->
                <button
                  v-for="file in filteredAttachmentFiles"
                  :key="file.id"
                  type="button"
                  class="flex flex-col items-center p-3 rounded-lg border hover:border-primary transition-colors group"
                  :class="form.attachmentIds.includes(file.id) ? 'border-primary bg-primary/5' : 'hover:t-bg-subtle'"
                  @click="selectAttachmentFile(file)"
                >
                  <div class="w-12 h-12 mb-2 flex items-center justify-center rounded t-bg-subtle">
                    <Icon :name="getFileIcon(file.type || '')" class="w-6 h-6 t-text-muted" />
                  </div>
                  <span class="text-sm text-center truncate w-full group-hover:text-primary">
                    {{ file.title || file.filename_download || "File" }}
                  </span>
                  <span class="text-xs t-text-muted">
                    {{ formatFileSize(file.filesize) }}
                  </span>
                  <Icon v-if="form.attachmentIds.includes(file.id)" name="lucide:check-circle" class="w-4 h-4 text-primary mt-1" />
                </button>
              </div>
            </div>

            <DialogFooter>
              <AppButton variant="outline" @click="showAttachmentBrowser = false"> Cancel </AppButton>
            </DialogFooter>
          </AppDialogContent>
        </Dialog>
      </div>
    </div>
  </div>
</template>
