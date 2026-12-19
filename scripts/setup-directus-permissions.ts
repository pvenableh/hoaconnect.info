/**
 * Comprehensive Directus Roles & Policies Setup Script
 *
 * This script ensures that HOA Admin and HOA Member roles have proper permissions
 * for all collections defined in types/directus.ts. It supports:
 * - Organization-scoped access (users only see data in their org)
 * - Role-based permissions (Admin has full CRUD, Member has limited access)
 * - File/folder access for organization assets
 * - Audit mode to check current permissions without making changes
 *
 * NOTE: Directus 10.10+ uses a policy-based permission model where permissions
 * are assigned to policies, and policies are assigned to roles.
 *
 * Run with: dotenv -- tsx scripts/setup-directus-permissions.ts
 * Audit mode: dotenv -- tsx scripts/setup-directus-permissions.ts --audit
 *
 * Or use npm scripts:
 *   npm run setup:permissions
 *   npm run setup:permissions:audit
 */

import { FOLDER_OF_MY_ORG } from "./lib/folder-org-filters";
import { HERO_OF_MY_COMMUNITY } from "./lib/org-write-scopes";
import { chatCreateValidation, isRemovedAdminRule, isRemovedManagerRule, mentionsAnyMembership, pinAdminUpdate, scopeAdminPermission, scopeManagerPermission, scopeMemberPermission } from "./lib/admin-scope-perms";
import { baseOf, planSharedValidations, type LiveRule, type PolicyKind } from "./lib/shared-write-validations";
import { MANAGER_SCOPE_FIELDS, MEMBER_SCOPE_FIELDS, adminScopeChanges, channelScopeChanges, postingOrgsByUser, scopeChanges, type ScopedChannelRow, type ScopedMembership, type ScopedMembershipWithGrants } from "../core/shared/roles/admin-scope";
import { readRestrictedNow } from "./lib/restricted-members";
import { MEMBER_MEETING_COLLECTIONS, narrowCommentRule, narrowMemberCommentRule } from "./lib/meeting-audience-perms";
import { DIRECTORY_FIELDS, MEMBER_REMOVED_SYSTEM_READS, MY_HOUSEHOLD_ROWS, MY_UNIT_ROWS, OWN_MEMBER_ROWS, OWN_RECORD_POLICY, PUBLISHED_DOCUMENTS } from "./lib/member-privacy-perms";
import { ADMIN_FILE_FIELDS, PLACEMENT_FIELDS, adminWritableFields, fieldsWithout } from "../core/shared/roles/admin-file-fields";
import { ADMIN_SHUT_FIELDS } from "../core/shared/roles/admin-shut-fields";
import { aiShutFields } from "../core/shared/roles/ai-token-fields";

// ============================================================================
// Configuration
// ============================================================================

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;

// Role UUIDs - these must match your Directus instance
const ROLES = {
  HOA_ADMIN: "38494e81-9b49-4c64-a197-fcb8097cd433",
  HOA_MEMBER: "558b04ed-fdcc-48c2-9cd0-977cccf988b9",
  APP_ADMIN: "c4903b32-db6f-4479-a627-55be7f328321", // Global admin (has all permissions)
  // Property Manager — external management staff; org-scoped, admin-granted.
  // Created by scripts/create-property-management.ts (fixed UUIDs).
  PROPERTY_MANAGER: "b3c5a96f-ca24-41f1-8c1f-5683db384844",
} as const;

// Policy UUIDs - these must match your Directus instance
// In Directus 10.10+, permissions are assigned to policies, not directly to roles
const POLICIES = {
  HOA_ADMIN: "d09e906c-b418-4cd1-a680-fe5fbbc05576",
  HOA_MEMBER: "58d28da6-d31f-40bf-966e-cfbee05b3464",
  PROPERTY_MANAGER: "e3459a90-725a-4861-82c4-c0047d961420",
} as const;

// Permission levels.
// "read_create_update" = read all in org + create + update, but NOT delete
// (the safe ceiling for a Property Manager on operational collections).
type PermissionLevel =
  | "full"
  | "read_create_update"
  // Read everything in scope + create, but never edit or delete afterwards.
  // Channel mentions are the case: a member creates one by @-mentioning
  // someone in a message they are posting, and must not be able to rewrite or
  // remove a mention once it exists.
  | "read_create"
  | "read_only"
  // Read-only scoped to member_visible projects, budget/cost fields stripped.
  // Project-management collections only (hoa_projects/events/tasks). Members
  // otherwise reach these through the elevated /api/org/* routes.
  | "member_visible_read"
  | "member_specific"
  | "none";

interface CollectionConfig {
  collection: string;
  adminLevel: PermissionLevel;
  memberLevel: PermissionLevel;
  // Property Manager level. Optional — omitted means "none" (no access).
  pmLevel?: PermissionLevel;
  filterType: "organization" | "member" | "channel" | "email" | "none";
  description: string;
}

// ============================================================================
// Collection Configurations
// ============================================================================

/**
 * Collection permission configurations
 *
 * filterType determines how organization scoping is applied:
 * - "organization": Direct organization field on collection
 * - "member": Filter through member relationship (e.g., pets, vehicles)
 * - "channel": Filter through channel -> organization path
 * - "email": Filter through email -> organization path
 * - "none": No organization filter (e.g., system settings)
 */
const COLLECTION_CONFIGS: CollectionConfig[] = [
  // ========== Core HOA Collections ==========
  {
    collection: "hoa_organizations",
    adminLevel: "full",
    memberLevel: "read_only",
    pmLevel: "read_only", // PM needs org context to load the app
    filterType: "none", // Special: filtered by membership
    description: "Organization profiles",
  },
  {
    collection: "hoa_members",
    adminLevel: "full",
    memberLevel: "read_only", // Members can see other members in their org
    pmLevel: "read_only", // Directory (grant gated app-side)
    filterType: "organization",
    description: "Organization members",
  },
  {
    collection: "hoa_units",
    adminLevel: "full",
    memberLevel: "read_only",
    pmLevel: "read_only", // Requests reference units
    filterType: "organization",
    description: "Property units",
  },
  {
    collection: "hoa_member_units",
    adminLevel: "full",
    // Read only: a write rule could check only the person, not the unit, so a
    // resident could link themselves to another community's unit. Links are
    // made by /api/hoa/member-units/assign and the invitation and join routes.
    memberLevel: "read_only",
    // A PM READS the junction — it is where residency lives since Phase 2, and
    // a client query runs on the USER'S OWN token. Without this, a manager's
    // composer and audience counts fell back to hoa_members.member_type while
    // the actual send (static admin token) resolved through the link, so the
    // two disagree the moment a link carries a residency. Read-only, and
    // scoped exactly like the HOA Member's existing grant on this collection —
    // an ordinary resident already reads their org's links, so this is
    // consistency, not a widening.
    pmLevel: "read_only",
    filterType: "none", // Filtered through member -> organization
    description: "Member-unit relationships",
  },

  // ========== Board Members ==========
  {
    collection: "hoa_board_members",
    adminLevel: "full",
    memberLevel: "read_only",
    pmLevel: "read_only", // PM may need board context (e.g. notify-the-board)
    filterType: "none", // Filtered through hoa_member -> organization
    description: "Board member terms and roles",
  },

  // ========== Content Collections ==========
  {
    collection: "hoa_amenities",
    adminLevel: "full",
    memberLevel: "read_only",
    filterType: "organization",
    description: "Organization amenities",
  },
  {
    collection: "hoa_announcements",
    adminLevel: "full",
    memberLevel: "read_only",
    filterType: "organization",
    description: "Announcements and notices",
  },
  {
    collection: "hoa_documents",
    adminLevel: "full",
    memberLevel: "read_only",
    pmLevel: "read_only", // Documents (grant gated app-side)
    filterType: "organization",
    description: "Document storage",
  },
  {
    collection: "hoa_document_categories",
    adminLevel: "full",
    memberLevel: "read_only",
    pmLevel: "read_only",
    filterType: "organization",
    description: "Document categories",
  },

  // ========== Communication - Channels ==========
  {
    collection: "hoa_channels",
    adminLevel: "full",
    memberLevel: "read_only", // Members can read channels in their org
    filterType: "organization",
    description: "Communication channels",
  },
  {
    collection: "hoa_channel_members",
    adminLevel: "full",
    memberLevel: "member_specific", // Members can update their own channel membership
    filterType: "channel",
    description: "Channel membership",
  },
  {
    collection: "hoa_channel_messages",
    adminLevel: "full",
    memberLevel: "full", // Members can create/edit their own messages
    filterType: "channel",
    description: "Channel messages",
  },
  {
    collection: "hoa_channel_mentions",
    adminLevel: "full",
    // A member CREATES a mention every time they @-mention someone in a
    // message they post, so read_only here does not describe the product.
    // Production has carried the create grant by hand; declaring it is what
    // stops the next `setup:permissions` run from removing it and silently
    // breaking @-mentions for every non-admin.
    memberLevel: "read_create",
    filterType: "channel",
    description: "Message mentions",
  },

  // ========== Email System ==========
  {
    collection: "hoa_emails",
    adminLevel: "full",
    memberLevel: "none", // Only admins can manage emails
    pmLevel: "read_only", // Communications view; actual send is via server route (grant-gated)
    filterType: "organization",
    description: "Email campaigns",
  },
  {
    collection: "hoa_email_recipients",
    adminLevel: "full",
    memberLevel: "none",
    pmLevel: "read_only",
    filterType: "email",
    description: "Email recipients",
  },
  {
    collection: "hoa_email_activity",
    adminLevel: "full",
    memberLevel: "none",
    filterType: "none", // Filtered through email_recipient -> email -> organization
    description: "Email activity tracking",
  },

  // ========== Mailing Lists ==========
  {
    collection: "hoa_mailing_lists",
    adminLevel: "full",
    memberLevel: "none", // Only admins can manage mailing lists
    filterType: "organization",
    description: "Mailing lists",
  },
  {
    collection: "hoa_mailing_list_members",
    adminLevel: "full",
    memberLevel: "none",
    filterType: "none", // Filtered through mailing_list -> organization
    description: "Mailing list members",
  },

  // ========== Invitations ==========
  {
    collection: "hoa_invitations",
    adminLevel: "full",
    memberLevel: "none", // Only admins can manage invitations
    filterType: "organization",
    description: "Member invitations",
  },

  // ========== Pets & Vehicles ==========
  {
    collection: "hoa_pets",
    adminLevel: "full",
    // Read only: a write rule could check only the person, not the unit or
    // community. Residents change theirs through change requests
    // (core/server/utils/change-requests.ts), admins through /api/hoa/units/records.
    memberLevel: "read_only",
    filterType: "member",
    description: "Member pets",
  },
  {
    collection: "hoa_vehicles",
    adminLevel: "full",
    memberLevel: "read_only", // As pets, above
    filterType: "member",
    description: "Member vehicles",
  },

  // ========== Payment System ==========
  {
    collection: "payment_requests",
    adminLevel: "full",
    // Own rows only (see the payment-read override below): org-wide money is
    // read through the money:read server routes (plan decision 16).
    memberLevel: "read_only",
    filterType: "organization",
    description: "Payment requests",
  },
  {
    collection: "payment_schedules",
    adminLevel: "full",
    memberLevel: "read_only",
    filterType: "organization",
    description: "Payment schedules",
  },
  {
    collection: "payment_transactions",
    adminLevel: "full",
    memberLevel: "read_only", // Members can see their transactions
    filterType: "organization",
    description: "Payment transactions",
  },
  {
    collection: "payment_methods",
    adminLevel: "full",
    // Org-wide filterType would let any member read every other member's saved
    // Stripe payment method (see the special-case override below) — unlike
    // pets/vehicles this collection holds live Stripe ids, so read is narrowed
    // to the member's own row, not the org.
    memberLevel: "read_only",
    filterType: "organization",
    description: "Saved payment methods (Stripe, connected account)",
  },

  // ========== Project Management (Phase 2–3) ==========
  // Members & Property Managers reach projects/events/tasks ONLY through the
  // elevated /api/org/* routes (static token, member_visible + grant scoping
  // enforced server-side), so their Directus-level access here is "none". Admin
  // gets full CRUD, org-scoped.
  {
    collection: "hoa_projects",
    adminLevel: "full",
    memberLevel: "member_visible_read",
    filterType: "organization",
    description: "Projects (PM module)",
  },
  {
    collection: "hoa_project_events",
    adminLevel: "full",
    memberLevel: "member_visible_read",
    filterType: "organization",
    description: "Project events / milestones",
  },
  {
    collection: "hoa_tasks",
    adminLevel: "full",
    memberLevel: "member_visible_read",
    filterType: "organization",
    description: "Tasks (polymorphic)",
  },
  // M2M junctions — org-scoped through their parent (special filters below).
  {
    collection: "hoa_projects_users",
    adminLevel: "full",
    memberLevel: "none",
    filterType: "none",
    description: "Project assignee junction",
  },
  {
    collection: "hoa_projects_files",
    adminLevel: "full",
    memberLevel: "none",
    filterType: "none",
    description: "Project files junction",
  },
  {
    collection: "hoa_projects_vendors",
    adminLevel: "full",
    memberLevel: "none",
    filterType: "none",
    description: "Project vendors junction",
  },
  {
    collection: "hoa_project_events_files",
    adminLevel: "full",
    memberLevel: "none",
    filterType: "none",
    description: "Project-event files junction",
  },
  {
    collection: "hoa_tasks_users",
    adminLevel: "full",
    memberLevel: "none",
    filterType: "none",
    description: "Task assignee junction",
  },

  // ========== Responsibilities register (plan §3.4, docs/spec-responsibilities.md) ==========
  // No policy reads or writes these. Every read and write is a route under
  // /api/org/responsibilities (core/server/utils/responsibility-access.ts),
  // with the admin token. That keeps basis, notes, history and vendor contact
  // fields from owners (they read GET published), keeps "nothing is deleted"
  // true at the API (there is no delete route), and keeps the register out of
  // the HOA Admin policy's any-membership scope. "none" also removes anything
  // a hand-made permission left behind.
  {
    collection: "hoa_responsibilities",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Responsibilities register (routes only)",
  },
  {
    collection: "hoa_responsibility_assignees",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Register holders, dated (routes only)",
  },
  // ========== Delegation to members (docs/spec-delegation.md) ==========
  // No policy reads or writes it: every read and write is an admin-only route
  // under /api/org/area-grants, so a holder can never widen their own grants
  // and every change writes a ledger entry. "none" also removes anything a
  // hand-made permission left behind.
  {
    collection: "hoa_area_grants",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Helper and committee grants (routes only)",
  },
  // ========== Restricted members (docs/spec-member-restrictions.md) ==========
  // No policy reads or writes it: an admin pauses and lifts through
  // /api/org/member-restrictions, and the member reads only the member-facing
  // fields of their own pause (/mine). The internal note never leaves the
  // server. "none" also removes anything a hand-made permission left behind.
  {
    collection: "hoa_member_restrictions",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Paused posting (routes only)",
  },
  {
    collection: "hoa_responsibilities_files",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "none",
    description: "Register evidence junction (routes only)",
  },
  // ========== Meeting presentations (docs/spec-meeting-presentations.md) ==========
  // No policy reads or writes any of the three: every read and write is a
  // route with the app's token behind the `meetings` area, so a member never
  // sees a draft deck. "none" also removes anything a hand-made permission
  // left behind.
  {
    collection: "hoa_presentations",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Presentation decks (routes only)",
  },
  {
    collection: "hoa_presentation_slides",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Presentation slides (routes only)",
  },
  {
    collection: "hoa_meetings_presentations",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "none",
    description: "Meeting decks junction (routes only)",
  },
  // ========== Decisions (docs/spec-decisions.md) ==========
  // No policy reads or writes any of the new collections: every read and write
  // is a route under /api/org/polls with the app's token, so a vote's unit and
  // who cast it never reach anyone outside the unit. "none" also removes
  // anything a hand-made permission left behind. hoa_polls and hoa_poll_votes
  // joined them in step 6 of the spec: the member and admin rules made by
  // create-polls-collections.ts let anyone with the Directus API read who voted
  // for what on an anonymous poll, and vote past the deadline. Nothing in the
  // browser reads either any more (the feed, the home queue and the poll card
  // use the routes).
  {
    collection: "hoa_polls",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Decisions (routes only)",
  },
  {
    collection: "hoa_poll_votes",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Decision votes (routes only)",
  },
  {
    collection: "hoa_poll_options",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Decision options (routes only)",
  },
  {
    collection: "hoa_poll_options_images",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "none",
    description: "Decision option images junction (routes only)",
  },
  {
    collection: "hoa_poll_options_attachments",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "none",
    description: "Decision option attachments junction (routes only)",
  },
  {
    collection: "hoa_poll_eligible_units",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Ballot eligibility lists (routes only)",
  },
  {
    collection: "hoa_poll_vote_log",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Vote change log (routes only)",
  },

  // ========== Ideas (docs/spec-ideas.md): routes only, no policy ==========
  {
    collection: "hoa_ideas",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Ideas (routes only)",
  },
  {
    collection: "hoa_ideas_images",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "none",
    description: "Idea images junction (routes only)",
  },
  {
    collection: "hoa_idea_categories",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Idea categories (routes only)",
  },
  {
    collection: "hoa_idea_supports",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Idea supports (routes only)",
  },
  {
    collection: "hoa_idea_reports",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Idea reports (routes only)",
  },
  {
    collection: "hoa_idea_events",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Idea history (routes only)",
  },

  // ========== The track (docs/spec-decision-track.md): routes only, no policy ==========
  {
    collection: "hoa_board_approvals",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Board approvals (routes only)",
  },
  {
    collection: "hoa_board_approval_votes",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Board approval votes (routes only)",
  },

  // ========== Spaces (docs/spec-spaces.md): routes only, no policy ==========
  {
    collection: "hoa_space_types",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Space types (routes only)",
  },
  {
    collection: "hoa_space_maps",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Space maps (routes only)",
  },
  {
    collection: "hoa_spaces",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Spaces (routes only)",
  },
  {
    collection: "hoa_space_assignments",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Space assignment history (routes only)",
  },

  // ========== Pages (docs/spec-pages.md): routes only, no policy ==========
  {
    collection: "hoa_pages",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Community pages (routes only)",
  },

  // ========== Connections (docs/spec-connections.md): routes only, no policy ==========
  // hoa_connections holds sealed credentials: no policy may ever read it.
  {
    collection: "hoa_connections",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Door-access and camera connections, credentials sealed (routes only)",
  },
  {
    collection: "hoa_connection_views",
    adminLevel: "none",
    memberLevel: "none",
    pmLevel: "none",
    filterType: "organization",
    description: "Connection view audit (routes only)",
  },

  // ========== Settings & Branding ==========
  {
    collection: "block_settings",
    adminLevel: "full",
    memberLevel: "read_only",
    pmLevel: "read_only", // Org logo/branding for the app shell
    filterType: "none", // Filtered through organization relationship
    description: "Organization branding settings",
  },
  {
    collection: "block_hero",
    adminLevel: "full",
    memberLevel: "read_only",
    filterType: "none", // Filtered through organization -> hero
    description: "Hero block settings",
  },

  // ========== Subscription (Admin only for security) ==========
  {
    collection: "subscription_plans",
    adminLevel: "read_only", // Even admins shouldn't modify plans
    memberLevel: "read_only",
    filterType: "none",
    description: "Subscription plans",
  },
  {
    collection: "coupons",
    adminLevel: "none", // App admin only
    memberLevel: "none",
    filterType: "none",
    description: "Discount coupons",
  },
  {
    collection: "coupon_usage",
    adminLevel: "none", // App admin only
    memberLevel: "none",
    filterType: "none",
    description: "Coupon usage tracking",
  },
  {
    collection: "coupons_subscription_plans",
    adminLevel: "none",
    memberLevel: "none",
    filterType: "none",
    description: "Coupon-plan relationships",
  },
];

// ============================================================================
// Filter Builders
// ============================================================================

/**
 * Build organization filter based on collection type
 * Uses $CURRENT_USER.hoa_members.organization for org-scoped access
 */
function buildOrgFilter(filterType: CollectionConfig["filterType"]): any {
  const currentUserOrgs = "$CURRENT_USER.hoa_members.organization";

  switch (filterType) {
    case "organization":
      // Direct organization field on the collection
      return {
        organization: {
          _in: currentUserOrgs,
        },
      };

    case "member":
      // Filter through member_id -> organization
      return {
        member_id: {
          organization: {
            _in: currentUserOrgs,
          },
        },
      };

    case "channel":
      // Filter through channel -> organization
      return {
        channel: {
          organization: {
            _in: currentUserOrgs,
          },
        },
      };

    case "email":
      // Filter through email -> organization
      return {
        email: {
          organization: {
            _in: currentUserOrgs,
          },
        },
      };

    case "none":
      return null;
  }
}

/**
 * Build member-specific filter for collections where members
 * can only access their own data
 */
function buildMemberSpecificFilter(collection: string): any {
  const currentUserMembers = "$CURRENT_USER.hoa_members.id";

  switch (collection) {
    case "hoa_pets":
    case "hoa_vehicles":
      return {
        member_id: {
          _in: currentUserMembers,
        },
      };

    case "hoa_member_units":
      return {
        member_id: {
          _in: currentUserMembers,
        },
      };

    case "hoa_channel_members":
      return {
        hoa_member: {
          _in: currentUserMembers,
        },
      };

    default:
      return null;
  }
}

// ============================================================================
// Types
// ============================================================================

interface Role {
  id: string;
  name: string;
}

interface Policy {
  id: string;
  name: string;
  roles: string[];
}

interface Permission {
  id?: number;
  policy: string;  // Directus 10.10+ uses policy instead of role
  collection: string;
  action: "create" | "read" | "update" | "delete";
  permissions: any;
  validation: any;
  fields: string[];
}

interface ExistingPermission {
  id: number;
  action: string;
  permissions: any;
  validation: any;
  fields: string[];
}

// ============================================================================
// Directus Client & API Helpers
// ============================================================================

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing required environment variables:");
  console.error("   - DIRECTUS_URL");
  console.error("   - DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

/**
 * Make authenticated API requests to Directus
 * Using fetch directly for policy/permission operations since SDK doesn't support all policy operations
 */
async function directusApi<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const url = `${DIRECTUS_URL}${endpoint}`;
  const response = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}`,
      ...options.headers,
    },
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(
      `API Error ${response.status}: ${JSON.stringify(errorData)}`
    );
  }

  // Handle empty responses (e.g., 204 No Content for DELETE operations)
  const text = await response.text();
  if (!text) {
    return undefined as T;
  }

  const data = JSON.parse(text);
  return data.data as T;
}

/** Every field the collection has now. */
async function liveFields(collection: string): Promise<string[]> {
  const rows = await directusApi<{ field: string }[]>(`/fields/${collection}`);
  const live = (rows ?? []).map((r) => r.field);
  if (!live.length) throw new Error(`No fields read for ${collection}: refusing to write an empty field list`);
  return live;
}

/**
 * The field list for the HOA Admin create and update on a collection with
 * file fields the policy may not write (core/shared/roles/admin-file-fields.ts):
 * its live fields but those. Read once per run.
 */
const adminWriteFieldCache = new Map<string, string[]>();
async function adminWriteFields(collection: string): Promise<string[]> {
  if (!adminWriteFieldCache.has(collection)) {
    const rows = await directusApi<{ field: string }[]>(`/fields/${collection}`);
    const live = (rows ?? []).map((r) => r.field);
    if (!live.length) throw new Error(`No fields read for ${collection}: refusing to write an empty field list`);
    adminWriteFieldCache.set(collection, adminWritableFields(collection, live));
  }
  return adminWriteFieldCache.get(collection)!;
}

/**
 * The field list for a community policy's create and update on files or
 * folders: every live field but where it sits (`folder`, `parent`), which the
 * app's routes write after checking (PLACEMENT_FIELDS,
 * core/shared/roles/admin-file-fields.ts). Read once per run.
 */
const placementFieldCache = new Map<string, string[]>();
async function placementWriteFields(collection: "directus_files" | "directus_folders"): Promise<string[]> {
  if (!placementFieldCache.has(collection)) {
    const rows = await directusApi<{ field: string }[]>(`/fields/${collection}`);
    const live = (rows ?? []).map((r) => r.field);
    if (!live.length) throw new Error(`No fields read for ${collection}: refusing to write an empty field list`);
    placementFieldCache.set(collection, fieldsWithout(live, PLACEMENT_FIELDS[collection]));
  }
  return placementFieldCache.get(collection)!;
}

/**
 * Get or create a policy for a role
 * In Directus 10.10+, permissions are assigned to policies, not directly to roles
 */
async function getOrCreatePolicyForRole(
  roleId: string,
  roleName: string
): Promise<string> {
  const policyName = `${roleName} Policy`;

  // First, check if a policy already exists for this role
  try {
    const policies = await directusApi<Policy[]>(
      `/policies?filter=${encodeURIComponent(JSON.stringify({ name: { _eq: policyName } }))}&fields=id,name,roles`
    );

    if (policies && policies.length > 0) {
      const policy = policies[0];
      console.log(`   📋 Found existing policy: ${policy.name} (${policy.id})`);
      return policy.id;
    }
  } catch (error: any) {
    console.log(`   ⚠️  Error checking for existing policy: ${error.message}`);
  }

  // Create a new policy for this role
  try {
    console.log(`   🆕 Creating new policy: ${policyName}`);
    const newPolicy = await directusApi<Policy>("/policies", {
      method: "POST",
      body: JSON.stringify({
        name: policyName,
        admin_access: false,
        app_access: true,
      }),
    });

    // Link the policy to the role
    await directusApi(`/roles/${roleId}`, {
      method: "PATCH",
      body: JSON.stringify({
        policies: [newPolicy.id],
      }),
    });

    console.log(`   ✅ Created and linked policy: ${newPolicy.id}`);
    return newPolicy.id;
  } catch (error: any) {
    throw new Error(`Failed to create policy for ${roleName}: ${error.message}`, { cause: error });
  }
}

// ============================================================================
// Permission Management Functions
// ============================================================================

async function getExistingPermissions(
  policyId: string,
  collection: string
): Promise<ExistingPermission[]> {
  try {
    const filter = {
      policy: { _eq: policyId },
      collection: { _eq: collection },
    };
    const permissions = await directusApi<ExistingPermission[]>(
      `/permissions?filter=${encodeURIComponent(JSON.stringify(filter))}&fields=id,action,permissions,validation,fields`
    );
    return permissions || [];
  } catch (error: any) {
    console.error(
      `   ⚠️  Error fetching permissions for ${collection}:`,
      error.message
    );
    return [];
  }
}

/**
 * Whether an existing permission already matches the desired one. Compares the
 * permissions + validation filters (deep) and the field list (order-insensitive
 * — Directus may store ["*"] or arbitrary order). Used by both audit and apply
 * so the two agree and apply is a true no-op when nothing changed.
 */
function permissionMatches(
  existing: ExistingPermission,
  desired: Permission
): boolean {
  const sameJson = (a: unknown, b: unknown) =>
    JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const sortFields = (f: string[] | null | undefined) => [...(f || [])].sort();
  // A shared write carries one combined validation (alignSharedWrites); it
  // matches when the policy's own branch of it does.
  const kind = policyKind(desired.policy);
  const own = kind ? baseOf(existing.validation, kind) : existing.validation;
  return (
    sameJson(existing.permissions, desired.permissions) &&
    (sameJson(existing.validation, desired.validation) || sameJson(own, desired.validation)) &&
    sameJson(sortFields(existing.fields), sortFields(desired.fields))
  );
}

/**
 * The HOA Admin policy's scope (scripts/lib/admin-scope-perms.ts).
 * "scoped": every admin rule reads $CURRENT_USER.hoa_members.admin_of, so an
 * admin holds admin rights only where they administer. "legacy": every
 * community they belong to, as before. main() picks "scoped" only once every
 * membership's admin_of is right (scripts/add-admin-scope.ts); scoping before
 * that would lock admins out of their own communities.
 */
let ADMIN_SCOPE: "scoped" | "legacy" = "legacy";

/** Which of the three community policies a policy id is. */
function policyKind(policyId: string): PolicyKind | null {
  if (policyId === POLICIES.HOA_MEMBER) return "member";
  if (policyId === POLICIES.HOA_ADMIN) return "admin";
  if (policyId === POLICIES.PROPERTY_MANAGER) return "manager";
  return null;
}
/** The same for the Property Manager policy, by grant (scripts/lib/admin-scope-perms.ts). */
let MANAGER_SCOPE: "scoped" | "legacy" = "legacy";
/**
 * Where a member may write (scripts/lib/admin-scope-perms.ts, "HOA Member").
 * "scoped": requests and votes through active_in, comments, reactions and
 * reports through posts_in, chat through posts_to. "legacy": any membership,
 * whatever its status. "scoped" only once the fields exist and are right on
 * every row; before that it would stop everyone writing.
 */
let MEMBER_POSTING_SCOPE: "scoped" | "legacy" = "legacy";
const UNSCOPED_ADMIN_RULES: string[] = [];

async function createOrUpdatePermission(
  permission: Permission,
  existingPermissions: ExistingPermission[],
  auditMode: boolean
): Promise<{ created: boolean; updated: boolean; skipped: boolean }> {
  if (permission.policy === POLICIES.HOA_ADMIN && ADMIN_SCOPE === "scoped") {
    permission = scopeAdminPermission(permission);
    if (mentionsAnyMembership(permission.permissions) || mentionsAnyMembership(permission.validation)) {
      UNSCOPED_ADMIN_RULES.push(`${permission.collection}.${permission.action}`);
    }
  }
  if (permission.policy === POLICIES.PROPERTY_MANAGER && MANAGER_SCOPE === "scoped") {
    permission = scopeManagerPermission(permission);
  }
  const existing = existingPermissions.find(
    (p) => p.action === permission.action
  );

  // Already in the desired state — never touch it (keeps apply idempotent and
  // its "updated" count honest).
  if (existing && permissionMatches(existing, permission)) {
    return { created: false, updated: false, skipped: true };
  }

  if (auditMode) {
    if (existing) {
      console.log(
        `   📋 Would update ${permission.action}: permissions/validation/fields differ`
      );
      return { created: false, updated: true, skipped: false };
    } else {
      console.log(`   📋 Would create ${permission.action} permission`);
      return { created: true, updated: false, skipped: false };
    }
  }

  try {
    if (existing) {
      await directusApi(`/permissions/${existing.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          permissions: permission.permissions,
          validation: permission.validation,
          fields: permission.fields,
        }),
      });
      console.log(`   ✅ Updated ${permission.action}`);
      return { created: false, updated: true, skipped: false };
    } else {
      await directusApi("/permissions", {
        method: "POST",
        body: JSON.stringify(permission),
      });
      console.log(`   ✅ Created ${permission.action}`);
      return { created: true, updated: false, skipped: false };
    }
  } catch (error: any) {
    console.error(
      `   ❌ Failed ${permission.action}: ${error.message || error}`
    );
    return { created: false, updated: false, skipped: true };
  }
}

async function removePermissions(
  existingPermissions: ExistingPermission[],
  auditMode: boolean
): Promise<number> {
  if (existingPermissions.length === 0) return 0;

  if (auditMode) {
    console.log(`   📋 Would remove ${existingPermissions.length} permissions`);
    return existingPermissions.length;
  }

  try {
    const ids = existingPermissions.map((p) => p.id);
    // Delete permissions one by one (bulk delete may not be supported)
    for (const id of ids) {
      await directusApi(`/permissions/${id}`, {
        method: "DELETE",
      });
    }
    console.log(`   🗑️  Removed ${ids.length} permissions`);
    return ids.length;
  } catch (error: any) {
    console.error(`   ❌ Failed to remove permissions: ${error.message}`);
    return 0;
  }
}

// ============================================================================
// Permission Setup Functions
// ============================================================================

/**
 * Field lists for a read_only level, where "*" would say too much. Members and
 * managers read the board roster, not why a term ended or the name frozen on
 * it (plan §3.4: owners see the present; history is for admins, the board and
 * the responsibilities area, through /api/org/responsibilities). Every field
 * that existed before end_reason and holder_name is listed, so no read narrows.
 */
const READ_ONLY_FIELDS: Record<string, string[]> = {
  hoa_board_members: [
    "id", "status", "sort", "user_created", "date_created", "user_updated", "date_updated",
    "hoa_member", "term_start", "term_end", "title", "icon", "message",
  ],
};

/**
 * Read field lists at EVERY level, for collections that hold a value no app
 * user should read through Directus. Pinned to what production had on
 * 2026-11-14: a full run on 2026-11-15 replaced these lists with "*", which let
 * any member read every member's `unsubscribe_token` and email-bounce fields,
 * and the recipients' merge fields. The server reads those with the admin
 * token (the digest worker, the unsubscribe routes, the role context), so the
 * app needs none of them here. A field added to one of these collections is
 * invisible to app users until it is listed: that is the safe default.
 */
const READ_FIELDS: Record<string, string[]> = {
  hoa_members: [
    "id", "status", "sort", "user_created", "date_created", "user_updated", "date_updated",
    "user", "organization", "role", "first_name", "last_name", "email", "phone", "member_type",
    "total_payments", "last_payment_date", "last_payment_amount", "payment_status", "outstanding_balance",
    "company", "manager_permissions", "mailing_address", "payment_tracking",
    "units", "vehicles", "pets", "board_member_terms",
    // Added 2026-11-15: the HOA Admin policy's scope. Says no more than `role`
    // already does, and keeps $CURRENT_USER.hoa_members.admin_of resolvable
    // however Directus reads the user's own context. The manager scopes, the
    // same way: `role` and `manager_permissions` already say as much.
    "admin_of", "manager_of", "communications_of", "inquiries_of",
    // Not active_in or posts_in (2026-11-17): posts_in null on an active
    // membership says its posting is paused, which only admins and the board
    // see (docs/spec-member-restrictions.md). Directus resolves
    // $CURRENT_USER.* without the user's permissions (11.13.4,
    // permissions/utils/fetch-dynamic-variable-data.ts: UsersService with no
    // accountability), so a rule reads them without this list.
  ],
  // Every field there was on 2026-11-17 except posts_to, which says whether a
  // co-member's posting is paused (above). Was "*".
  hoa_channel_members: [
    "id", "channel", "user", "hoa_member", "role", "invited_by", "last_read_at", "notifications_enabled",
    "date_created", "present_at",
  ],
  hoa_email_recipients: [
    "id", "sort", "user_created", "date_created", "recipient_email", "recipient_name", "status",
    "sent_at", "error_message", "sg_message_id", "email", "member", "kind", "run_key", "position",
    "dedupe_key", "claimed_at", "copies", "suppressed_reason", "delivery_status",
  ],
};

/**
 * Actions no policy gets on a collection, whatever its level says. Channel
 * messages are edited and moderated only through the server
 * (/api/hoa/channels/[channel]/edit, /api/hoa/channels/moderate), which check
 * authorship and roles. Production never had an update permission here; the
 * level's org-wide filter would let any member rewrite anyone's message.
 */
const WITHHELD_ACTIONS: Record<string, string[]> = {
  hoa_channel_messages: ["update"],
  // Membership is the fence for every channel read below, so nobody may write
  // their own way through it. Invites, removals, read markers, mute and
  // presence all go through /api/hoa/channels/* with the admin token; no app
  // path writes this collection on a user's token. With create allowed, a
  // member could enrol themselves in any private channel and read it.
  hoa_channel_members: ["create", "update", "delete"],
};

/**
 * Row scopes that replace a level's org-wide filter for one policy and action.
 *
 * Channels are an internal admin and board tool that a member joins only by
 * invitation (core/server/utils/channel-enrollment.ts): access is a real
 * hoa_channel_members row, because realtime enforces the subscriber's own
 * permissions. The level's filter ("any channel in an org I belong to") let
 * any member read every private channel and direct message in their community
 * and delete anyone's message. These scopes are the same rule the server's
 * search applies (core/server/utils/channel-scope.ts):
 *   - HOA Member (members and the board): channels they are enrolled in.
 *   - HOA Admin: those, plus every non-private channel of their orgs. Direct
 *     messages are private, so they stay with their two people.
 *   - Delete: authors only. Moderators hide and remove through
 *     /api/hoa/channels/moderate, which records it.
 * Create keeps its membership validation (CHANNEL_MEMBERSHIP_CREATE).
 */
const MY_CHANNELS = { _in: "$CURRENT_USER.channel_memberships.channel" };
const OPEN_CHANNEL_IN_MY_ORGS = {
  _and: [
    { organization: { _in: "$CURRENT_USER.hoa_members.organization" } },
    { is_private: { _neq: true } },
  ],
};
const MY_OWN = { user_created: { _eq: "$CURRENT_USER" } };

const SCOPES: Record<string, Partial<Record<string, Partial<Record<Permission["action"], object>>>>> = {
  // Other people's records (scripts/lib/member-privacy-perms.ts).
  hoa_documents: { "HOA Member": { read: PUBLISHED_DOCUMENTS } },
  hoa_units: { "HOA Member": { read: MY_UNIT_ROWS } },
  hoa_vehicles: { "HOA Member": { read: MY_HOUSEHOLD_ROWS } },
  hoa_pets: { "HOA Member": { read: MY_HOUSEHOLD_ROWS } },
  hoa_channels: {
    "HOA Member": { read: { id: MY_CHANNELS } },
  },
  hoa_channel_members: {
    "HOA Member": { read: { channel: MY_CHANNELS } },
  },
  hoa_channel_messages: {
    "HOA Member": { read: { channel: MY_CHANNELS }, delete: MY_OWN },
    "HOA Admin": {
      read: { _or: [{ channel: MY_CHANNELS }, { channel: OPEN_CHANNEL_IN_MY_ORGS }] },
      delete: MY_OWN,
    },
  },
};

function buildPermissionsForLevel(
  policyId: string,
  collection: string,
  level: PermissionLevel,
  config: CollectionConfig
): Permission[] {
  if (level === "none") {
    return [];
  }

  const orgFilter = buildOrgFilter(config.filterType);
  const permissions: Permission[] = [];

  // Special handling for hoa_organizations - uses membership filter
  const effectiveFilter =
    collection === "hoa_organizations"
      ? { id: { _in: "$CURRENT_USER.hoa_members.organization" } }
      : orgFilter;

  // Special handling for board members - filter through hoa_member
  const boardMemberFilter =
    collection === "hoa_board_members"
      ? {
          hoa_member: {
            organization: {
              _in: "$CURRENT_USER.hoa_members.organization",
            },
          },
        }
      : null;

  // Special handling for block_settings - filter through organization relation
  const blockSettingsFilter =
    collection === "block_settings"
      ? {
          organization: {
            _in: "$CURRENT_USER.hoa_members.organization",
          },
        }
      : null;

  // Special handling for mailing list members
  const mailingListMemberFilter =
    collection === "hoa_mailing_list_members"
      ? {
          mailing_list: {
            organization: {
              _in: "$CURRENT_USER.hoa_members.organization",
            },
          },
        }
      : null;

  // Special handling for payment_methods — live Stripe ids — and for charges,
  // recurring charges and transactions: the member level (read_only) is
  // narrowed to "my own member record" rather than the ordinary org-wide
  // filter. Org-wide money is read only through the server routes that check
  // money:read (/api/org/money/*; plan decision 16;
  // scripts/narrow-payment-reads.ts applies just this). Admin (full) is
  // untouched — it falls through to effectiveFilter below and stays org-scoped.
  const OWN_ROW_COLLECTIONS = ["payment_methods", "payment_requests", "payment_schedules", "payment_transactions"];
  const paymentMethodsFilter =
    OWN_ROW_COLLECTIONS.includes(collection) && level === "read_only"
      ? { member: { user: { _eq: "$CURRENT_USER" } } }
      : null;

  // Special handling for email activity
  const emailActivityFilter =
    collection === "hoa_email_activity"
      ? {
          email_recipient: {
            email: {
              organization: {
                _in: "$CURRENT_USER.hoa_members.organization",
              },
            },
          },
        }
      : null;

  // Special handling for hoa_member_units
  const memberUnitsFilter =
    collection === "hoa_member_units"
      ? {
          member_id: {
            organization: {
              _in: "$CURRENT_USER.hoa_members.organization",
            },
          },
        }
      : null;

  // Special handling for PM junction collections — org-scoped through the
  // parent project/event so an HOA Admin only touches their own org's rows.
  const currentUserOrgs = "$CURRENT_USER.hoa_members.organization";
  const junctionParent: Record<string, string> = {
    hoa_projects_users: "hoa_projects_id",
    hoa_projects_files: "hoa_projects_id",
    hoa_projects_vendors: "hoa_projects_id",
    hoa_project_events_files: "hoa_project_events_id",
    hoa_tasks_users: "hoa_tasks_id",
  };
  const junctionFilter = junctionParent[collection]
    ? { [junctionParent[collection]]: { organization: { _in: currentUserOrgs } } }
    : null;

  // Determine the filter to use
  const filter =
    boardMemberFilter ||
    blockSettingsFilter ||
    paymentMethodsFilter ||
    mailingListMemberFilter ||
    emailActivityFilter ||
    memberUnitsFilter ||
    junctionFilter ||
    effectiveFilter;

  // ⚠️ POSTING into a channel is gated on MEMBERSHIP OF THAT CHANNEL, not on
  // sharing an organization with it. The org filter is right for read, update
  // and delete — an admin moderates their org — but using it on CREATE would
  // let anyone write into any channel in their organization, private ones
  // included. Production has always had the membership form here; the generic
  // `validation: filter` this replaces was the escalation, and the audit
  // reported it as ordinary drift on both the HOA Admin and HOA Member
  // policies for two collections.
  const CHANNEL_MEMBERSHIP_CREATE = new Set([
    "hoa_channel_messages",
    "hoa_channel_mentions",
  ]);
  // Once the posting scope is ready, the channel row must also say its person
  // posts in the channel's community (posts_to; scripts/lib/admin-scope-perms.ts).
  const createValidation = CHANNEL_MEMBERSHIP_CREATE.has(collection)
    ? chatCreateValidation(MEMBER_POSTING_SCOPE === "scoped")
    : filter;

  switch (level) {
    case "read_only":
      permissions.push({
        policy: policyId,
        collection,
        action: "read",
        permissions: filter || {},
        validation: null,
        fields: READ_ONLY_FIELDS[collection] ?? ["*"],
      });
      break;

    case "member_visible_read": {
      // Residents read only member_visible projects (and events/tasks under
      // them), never budget/cost fields. Mirrors the hand-built Phase-2 grant
      // in create-projects-collections.ts, on the canonical org-resolution
      // form ($CURRENT_USER.hoa_members.organization).
      const orgScope = { organization: { _in: currentUserOrgs } };
      const VISIBLE_FILTERS: Record<string, any> = {
        hoa_projects: { _and: [orgScope, { member_visible: { _eq: true } }] },
        hoa_project_events: { _and: [orgScope, { project: { member_visible: { _eq: true } } }] },
        hoa_tasks: { _and: [orgScope, { project: { member_visible: { _eq: true } } }] },
      };
      const VISIBLE_FIELDS: Record<string, string[]> = {
        hoa_projects: [
          "id", "status", "title", "description", "organization", "team",
          "parent_project", "parent_event", "children", "start_date", "due_date",
          "completion_date", "color", "icon", "member_visible", "events", "tasks",
          "date_created", "date_updated",
        ],
        hoa_project_events: [
          "id", "status", "project", "title", "description", "type", "event_date",
          "duration_days", "end_date", "is_milestone", "depends_on", "approval",
          "organization", "tasks", "date_created", "date_updated", "sort",
        ],
        hoa_tasks: [
          "id", "status", "title", "priority", "due_date", "parent_task",
          "subtasks", "project", "project_event", "organization", "sort",
        ],
      };
      permissions.push({
        policy: policyId,
        collection,
        action: "read",
        permissions: VISIBLE_FILTERS[collection] || filter || {},
        validation: null,
        fields: VISIBLE_FIELDS[collection] || ["*"],
      });
      break;
    }

    case "read_create":
      // Read everything in scope, and create — but never update or delete.
      permissions.push(
        {
          policy: policyId,
          collection,
          action: "read",
          permissions: filter || {},
          validation: null,
          fields: ["*"],
        },
        {
          policy: policyId,
          collection,
          action: "create",
          permissions: {},
          validation: createValidation,
          fields: ["*"],
        }
      );
      break;

    case "read_create_update":
      // Like "full" but without delete — the safe ceiling for operational
      // collections a manager works in.
      permissions.push(
        {
          policy: policyId,
          collection,
          action: "read",
          permissions: filter || {},
          validation: null,
          fields: ["*"],
        },
        {
          policy: policyId,
          collection,
          action: "create",
          permissions: {},
          validation: createValidation,
          fields: ["*"],
        },
        {
          policy: policyId,
          collection,
          action: "update",
          permissions: filter || {},
          validation: filter,
          fields: ["*"],
        }
      );
      break;

    case "member_specific":
      // Members can read all in their org, but only create/update/delete their own
      const memberFilter = buildMemberSpecificFilter(collection);

      permissions.push(
        {
          policy: policyId,
          collection,
          action: "read",
          permissions: filter || {},
          validation: null,
          fields: ["*"],
        },
        {
          policy: policyId,
          collection,
          action: "create",
          permissions: {},
          validation: memberFilter,
          fields: ["*"],
        },
        {
          policy: policyId,
          collection,
          action: "update",
          permissions: memberFilter,
          validation: memberFilter,
          fields: ["*"],
        },
        {
          policy: policyId,
          collection,
          action: "delete",
          permissions: memberFilter,
          validation: null,
          fields: ["*"],
        }
      );
      break;

    case "full":
      permissions.push(
        {
          policy: policyId,
          collection,
          action: "create",
          permissions: {},
          validation: createValidation,
          fields: ["*"],
        },
        {
          policy: policyId,
          collection,
          action: "read",
          permissions: filter || {},
          validation: null,
          fields: ["*"],
        },
        {
          policy: policyId,
          collection,
          action: "update",
          permissions: filter || {},
          validation: filter,
          fields: ["*"],
        },
        {
          policy: policyId,
          collection,
          action: "delete",
          permissions: filter || {},
          validation: null,
          fields: ["*"],
        }
      );
      break;
  }

  // The landing-page hero has no organization column: an HOA Admin changes only
  // their own community's hero, through block_hero.hoa_organizations
  // (scripts/lib/org-write-scopes.ts). Read and create stay open; a new hero is
  // linked to its community after it is created.
  if (collection === "block_hero") {
    for (const p of permissions) {
      if (p.action === "update" || p.action === "delete") {
        p.permissions = HERO_OF_MY_COMMUNITY;
        p.validation = null;
      }
    }
  }

  return permissions;
}

async function setupCollectionPermissions(
  policyId: string,
  roleName: string,
  config: CollectionConfig,
  auditMode: boolean
): Promise<{ created: number; updated: number; removed: number }> {
  const level =
    roleName === "HOA Admin"
      ? config.adminLevel
      : roleName === "Property Manager"
        ? config.pmLevel ?? "none"
        : config.memberLevel;

  console.log(`\n📦 ${config.collection} (${config.description})`);
  console.log(`   Level: ${level}`);

  const existingPermissions = await getExistingPermissions(
    policyId,
    config.collection
  );

  const stats = { created: 0, updated: 0, removed: 0 };

  if (level === "none") {
    // Remove all existing permissions for this collection
    if (existingPermissions.length > 0) {
      stats.removed = await removePermissions(
        existingPermissions,
        auditMode
      );
    } else {
      console.log(`   ⏭️  No permissions (as expected)`);
    }
    return stats;
  }

  const desiredPermissions = buildPermissionsForLevel(
    policyId,
    config.collection,
    level,
    config
  )
    .filter((p) => !(WITHHELD_ACTIONS[config.collection] ?? []).includes(p.action))
    // Rules a policy no longer holds (scripts/lib/admin-scope-perms.ts): the
    // write goes through a server route, so an existing one is removed below.
    .filter((p) => !(roleName === "HOA Admin" && isRemovedAdminRule(config.collection, p.action)))
    .filter((p) => !(roleName === "Property Manager" && isRemovedManagerRule(config.collection, p.action)))
    .map((p) =>
      p.action === "read" && READ_FIELDS[config.collection]
        ? {
            ...p,
            // A co-member's contact details and balances are not directory fields.
            fields: roleName === "HOA Member" && config.collection === "hoa_members" ? DIRECTORY_FIELDS : READ_FIELDS[config.collection]!,
          }
        : p
    )
    .map((p) => {
      const scope = SCOPES[config.collection]?.[roleName]?.[p.action];
      return scope ? { ...p, permissions: scope } : p;
    });

  // File fields the HOA Admin policy may not write: an explicit field list on
  // its create and update (core/shared/roles/admin-file-fields.ts).
  if (roleName === "HOA Admin" && ADMIN_FILE_FIELDS[config.collection]) {
    for (const p of desiredPermissions) {
      if (p.action === "create" || p.action === "update") p.fields = await adminWriteFields(config.collection);
    }
  }

  // Fields only a route writes (core/shared/roles/admin-shut-fields.ts).
  if (roleName === "HOA Admin" && ADMIN_SHUT_FIELDS[config.collection]) {
    for (const p of desiredPermissions) {
      const rule = p.action === "create" || p.action === "update" ? ADMIN_SHUT_FIELDS[config.collection]![p.action] : undefined;
      if (!rule) continue;
      const fields = Array.isArray(p.fields) && !p.fields.includes("*") ? p.fields : await liveFields(config.collection);
      p.fields = fieldsWithout([...fields, ...(rule.add ?? [])], rule.shut);
    }
  }

  // AI settings only the app's token touches (core/shared/roles/ai-token-fields.ts),
  // for every role: a `["*"]` row is expanded without them.
  for (const p of desiredPermissions) {
    const shut = aiShutFields(config.collection, roleName, p.action);
    if (!shut.length) continue;
    const fields = Array.isArray(p.fields) && !p.fields.includes("*") ? p.fields : await liveFields(config.collection);
    p.fields = fieldsWithout(fields, shut);
  }

  for (const permission of desiredPermissions) {
    const result = await createOrUpdatePermission(
      permission,
      existingPermissions,
      auditMode
    );
    if (result.created) stats.created++;
    if (result.updated) stats.updated++;
  }

  // Remove permissions that shouldn't exist
  const desiredActions = desiredPermissions.map((p) => p.action);
  const extraPermissions = existingPermissions.filter(
    (p) => !desiredActions.includes(p.action as any)
  );

  if (extraPermissions.length > 0) {
    stats.removed = await removePermissions(
      extraPermissions,
      auditMode
    );
  }

  return stats;
}

/**
 * The second HOA Member policy: a person's own member rows with every field
 * (scripts/lib/member-privacy-perms.ts). Made and attached BEFORE the directory
 * rule narrows, so nobody is ever without their own record. Throws on failure.
 */
async function ownRecordPolicy(auditMode: boolean): Promise<{ created: number; updated: number }> {
  console.log(`\n🔑 ${OWN_RECORD_POLICY.name} (a person's own hoa_members rows)`);
  let created = 0;
  let updated = 0;
  const found = await directusApi<{ id: string }[]>(`/policies?filter[id][_eq]=${OWN_RECORD_POLICY.id}&fields=id`);
  if (!found?.length) {
    created++;
    if (auditMode) console.log("   📋 Would create the policy");
    else {
      await directusApi("/policies", { method: "POST", body: JSON.stringify({ ...OWN_RECORD_POLICY, admin_access: false, app_access: false }) });
      console.log("   ✅ Created the policy");
    }
  }
  // The read rule first, so the policy grants as soon as it is attached.
  if (found?.length || !auditMode) {
    const result = await createOrUpdatePermission(
      { policy: OWN_RECORD_POLICY.id, collection: "hoa_members", action: "read", permissions: OWN_MEMBER_ROWS, validation: {}, fields: READ_FIELDS.hoa_members! },
      await getExistingPermissions(OWN_RECORD_POLICY.id, "hoa_members"),
      auditMode
    );
    if (result.created) created++;
    if (result.updated) updated++;
    if (!auditMode && result.skipped && !(await getExistingPermissions(OWN_RECORD_POLICY.id, "hoa_members")).length) {
      throw new Error("The own-record rule was not written: leaving hoa_members as it is");
    }
  } else {
    console.log("   📋 Would create read permission");
    created++;
  }
  for (const [name, roleId] of [["HOA Member", ROLES.HOA_MEMBER], ["HOA Admin", ROLES.HOA_ADMIN], ["Property Manager", ROLES.PROPERTY_MANAGER]] as const) {
    if (auditMode && !found?.length) console.log(`   📋 Would attach it to the ${name} role`);
    else created += await ensureRolePolicy(roleId, OWN_RECORD_POLICY.id, `${OWN_RECORD_POLICY.name} policy on the ${name} role`, auditMode);
  }
  return { created, updated };
}

// ============================================================================
// File System Permissions
// ============================================================================

async function setupFilePermissions(
  policyId: string,
  roleName: string,
  auditMode: boolean
): Promise<{ created: number; updated: number }> {
  console.log(`\n📁 Setting up file system permissions for ${roleName}...`);

  const existingFilePerms = await getExistingPermissions(
    policyId,
    "directus_files"
  );
  const existingFolderPerms = await getExistingPermissions(
    policyId,
    "directus_folders"
  );

  const stats = { created: 0, updated: 0 };

  // File permissions - users can access files in their organization's folder
  // Through the folder's organization, never $CURRENT_USER.hoa_members.organization.folder:
  // mixed with the org path every other rule uses, that path made nested reads
  // answer 500 (scripts/lib/folder-org-filters.ts). A payload validation cannot
  // follow a relation, so create and update carry none.
  const fileFilter = { folder: FOLDER_OF_MY_ORG };

  const isAdmin = roleName === "HOA Admin";

  const filePermissions: Permission[] = [
    {
      policy: policyId,
      collection: "directus_files",
      action: "read",
      permissions: fileFilter,
      validation: null,
      fields: ["*"],
    },
  ];

  // Only admins can upload/modify files
  if (isAdmin) {
    filePermissions.push(
      // Not `folder`: where a file sits is the app's to write (PLACEMENT_FIELDS).
      {
        policy: policyId,
        collection: "directus_files",
        action: "create",
        permissions: {},
        validation: null,
        fields: await placementWriteFields("directus_files"),
      },
      {
        policy: policyId,
        collection: "directus_files",
        action: "update",
        permissions: fileFilter,
        validation: null,
        fields: await placementWriteFields("directus_files"),
      },
      {
        policy: policyId,
        collection: "directus_files",
        action: "delete",
        permissions: fileFilter,
        validation: null,
        fields: ["*"],
      }
    );
  }

  for (const permission of filePermissions) {
    const result = await createOrUpdatePermission(
      permission,
      existingFilePerms,
      auditMode
    );
    if (result.created) stats.created++;
    if (result.updated) stats.updated++;
  }

  // Folder permissions
  const folderFilter = FOLDER_OF_MY_ORG;

  const folderPermissions: Permission[] = [
    {
      policy: policyId,
      collection: "directus_folders",
      action: "read",
      permissions: folderFilter,
      validation: null,
      fields: ["*"],
    },
  ];

  if (isAdmin) {
    // A rename, not a move: `parent` is the app's to write (PLACEMENT_FIELDS).
    folderPermissions.push({
      policy: policyId,
      collection: "directus_folders",
      action: "update",
      permissions: folderFilter,
      validation: null,
      fields: await placementWriteFields("directus_folders"),
    });
  }

  for (const permission of folderPermissions) {
    const result = await createOrUpdatePermission(
      permission,
      existingFolderPerms,
      auditMode
    );
    if (result.created) stats.created++;
    if (result.updated) stats.updated++;
  }

  return stats;
}

// ============================================================================
// User Permissions (self-read)
// ============================================================================

async function setupUserPermissions(
  policyId: string,
  roleName: string,
  auditMode: boolean
): Promise<{ created: number; updated: number }> {
  console.log(`\n👤 Setting up user self-access for ${roleName}...`);

  const existingPerms = await getExistingPermissions(policyId, "directus_users");
  const stats = { created: 0, updated: 0 };

  // Users can read their own user record
  const selfFilter = {
    id: {
      _eq: "$CURRENT_USER.id",
    },
  };

  const permissions: Permission[] = [
    {
      policy: policyId,
      collection: "directus_users",
      action: "read",
      permissions: selfFilter,
      validation: null,
      fields: [
        "id",
        "first_name",
        "last_name",
        "email",
        "avatar",
        "role",
        "status",
      ],
    },
    {
      policy: policyId,
      collection: "directus_users",
      action: "update",
      permissions: selfFilter,
      validation: selfFilter,
      fields: ["first_name", "last_name", "avatar", "password"],
    },
  ];

  for (const permission of permissions) {
    const result = await createOrUpdatePermission(
      permission,
      existingPerms,
      auditMode
    );
    if (result.created) stats.created++;
    if (result.updated) stats.updated++;
  }

  return stats;
}

// ============================================================================
// Main Execution
// ============================================================================

/**
 * Is hoa_members.admin_of present and right on every membership? Only then
 * may the HOA Admin policy be scoped by it.
 */
async function adminScopeReadiness(): Promise<{ ready: boolean; reason: string }> {
  try {
    await directusApi("/fields/hoa_members/admin_of");
  } catch {
    return { ready: false, reason: "hoa_members.admin_of does not exist (run pnpm add:admin-scope)" };
  }
  // directusApi already unwraps `data`.
  const rows = await directusApi<ScopedMembership[]>(
    "/items/hoa_members?fields=id,role,status,organization,admin_of&limit=-1"
  );
  if (!Array.isArray(rows) || rows.length === 0) {
    return { ready: false, reason: "read no memberships, so admin_of cannot be checked" };
  }
  const wrong = adminScopeChanges(rows, ROLES.HOA_ADMIN);
  if (wrong.length) {
    return { ready: false, reason: `${wrong.length} memberships have the wrong admin_of (run pnpm add:admin-scope)` };
  }
  const admins = rows.filter((r) => r.admin_of).length;
  return { ready: true, reason: `${rows.length} memberships, admin_of right on all (${admins} administer a community)` };
}

/**
 * The HOA Admin role also carries the HOA Member policy. Directus unions a
 * role's policies, so a global HOA Admin keeps member-level access in a
 * community where they are only a member, once the admin policy no longer
 * reaches there.
 */
async function ensureRolePolicy(roleId: string, policyId: string, label: string, auditMode: boolean): Promise<number> {
  const existing = await directusApi<{ id: string }[]>(
    `/access?filter[role][_eq]=${roleId}&filter[policy][_eq]=${policyId}&fields=id&limit=1`
  );
  if (Array.isArray(existing) && existing.length) {
    console.log(`   ⏭️  ${label}: already attached`);
    return 0;
  }
  if (auditMode) {
    console.log(`   📋 Would attach ${label}`);
    return 1;
  }
  await directusApi("/access", { method: "POST", body: JSON.stringify({ role: roleId, policy: policyId }) });
  console.log(`   ✅ Attached ${label}`);
  return 1;
}

/** Are the manager scope fields present and right on every membership? */
async function managerScopeReadiness(): Promise<{ ready: boolean; reason: string }> {
  for (const f of MANAGER_SCOPE_FIELDS) {
    try {
      await directusApi(`/fields/hoa_members/${f}`);
    } catch {
      return { ready: false, reason: `hoa_members.${f} does not exist (run pnpm add:admin-scope)` };
    }
  }
  const rows = await directusApi<ScopedMembershipWithGrants[]>(
    `/items/hoa_members?fields=id,role,status,organization,manager_permissions,${MANAGER_SCOPE_FIELDS.join(",")}&limit=-1`
  );
  if (!Array.isArray(rows) || rows.length === 0) {
    return { ready: false, reason: "read no memberships, so the manager scopes cannot be checked" };
  }
  const wrong = scopeChanges(rows, { hoaAdmin: ROLES.HOA_ADMIN, propertyManager: ROLES.PROPERTY_MANAGER }, MANAGER_SCOPE_FIELDS);
  if (wrong.length) {
    return { ready: false, reason: `${wrong.length} memberships have a wrong manager scope (run pnpm add:admin-scope)` };
  }
  const managers = rows.filter((r) => r.manager_of).length;
  return { ready: true, reason: `${rows.length} memberships, manager scopes right on all (${managers} manage a community)` };
}

/**
 * Are active_in, posts_in and the channel rows' posts_to present and right on
 * every row? Only then may the HOA Member policy's writes be scoped by them.
 */
async function postingScopeReadiness(): Promise<{ ready: boolean; reason: string }> {
  for (const [collection, field] of [...MEMBER_SCOPE_FIELDS.map((f) => ["hoa_members", f]), ["hoa_channel_members", "posts_to"]]) {
    try {
      await directusApi(`/fields/${collection}/${field}`);
    } catch {
      return { ready: false, reason: `${collection}.${field} does not exist (run pnpm add:admin-scope)` };
    }
  }
  const roles = { hoaAdmin: ROLES.HOA_ADMIN, propertyManager: ROLES.PROPERTY_MANAGER };
  const rows = await directusApi<ScopedMembershipWithGrants[]>(
    `/items/hoa_members?fields=id,user,role,status,organization,${MEMBER_SCOPE_FIELDS.join(",")}&limit=-1`
  );
  if (!Array.isArray(rows) || rows.length === 0) {
    return { ready: false, reason: "read no memberships, so the posting scope cannot be checked" };
  }
  // A paused member's posts_in is null: read the pauses as the sync does.
  const restricted = await readRestrictedNow(DIRECTUS_URL!, DIRECTUS_STATIC_TOKEN!);
  const paused = (id: string) => restricted.has(id);
  const wrong = scopeChanges(rows, roles, MEMBER_SCOPE_FIELDS, paused);
  if (wrong.length) {
    return { ready: false, reason: `${wrong.length} memberships have a wrong active_in or posts_in (run pnpm add:admin-scope)` };
  }
  const channelRows = await directusApi<ScopedChannelRow[]>(
    "/items/hoa_channel_members?fields=id,user,posts_to,channel.id,channel.organization&limit=-1"
  );
  const wrongChannels = channelScopeChanges(channelRows ?? [], postingOrgsByUser(rows, roles, paused));
  if (wrongChannels.length) {
    return { ready: false, reason: `${wrongChannels.length} channel rows have a wrong posts_to (run pnpm add:admin-scope)` };
  }
  const posting = rows.filter((r) => r.posts_in).length;
  return { ready: true, reason: `${rows.length} memberships, ${channelRows?.length ?? 0} channel rows, right on all (${posting} post in a community, ${restricted.size} paused)` };
}

/**
 * Every rule of a policy, whichever script made it, gets that policy's scope.
 * The per-feature schema scripts (meetings, polls, comments, requests, teams,
 * vendors, expenses, …) write their own permissions on collections this file
 * does not manage, all with the any-membership path; without this pass the
 * scope would stop at the collections above. Only the path is rewritten
 * (or, for a rule listed as removed, the rule is deleted), and, for a
 * create or update in `narrow`, the field list (file fields the policy may
 * not write, core/shared/roles/admin-file-fields.ts).
 */
async function scopeStrayRules(
  policyId: string,
  label: string,
  scope: (p: { collection: string; action: string; permissions: unknown; validation: unknown }) => { permissions: unknown; validation: unknown },
  removed: (collection: string, action: string) => boolean,
  auditMode: boolean,
  pin: <P extends { collection: string; action: string; permissions: unknown; validation: unknown }>(p: P) => P = (p) => p,
  narrow: Readonly<Record<string, string[]>> = {}
): Promise<{ updated: number; removed: number }> {
  const rules = await directusApi<(ExistingPermission & { collection: string })[]>(
    `/permissions?filter[policy][_eq]=${policyId}&fields=id,collection,action,permissions,validation,fields&limit=-1`
  );
  const narrowed = (r: { collection: string; action: string }) =>
    (r.action === "create" || r.action === "update") && narrow[r.collection] ? narrow[r.collection]! : null;
  const sortFields = (f: string[] | null | undefined) => JSON.stringify([...(f ?? [])].sort());
  const fieldsDiffer = (r: ExistingPermission & { collection: string }) => {
    const want = narrowed(r);
    return !!want && sortFields(r.fields) !== sortFields(want);
  };
  const kind = policyKind(policyId);
  // A combined validation holds the member's branch, which reaches through any
  // membership by design: judge and scope the policy's own branch only, and
  // leave the combining to alignSharedWrites.
  const own = (r: { validation: unknown }) => (kind ? (baseOf(r.validation, kind) ?? r.validation) : r.validation);
  const fixed = (r: ExistingPermission & { collection: string }) => {
    const p = { collection: r.collection, action: r.action, permissions: r.permissions, validation: own(r) };
    return pin({ ...p, ...scope(p) });
  };
  const drop = (rules ?? []).filter((r) => removed(r.collection, r.action));
  const stray = (rules ?? []).filter((r) => {
    if (removed(r.collection, r.action)) return false;
    const f = fixed(r);
    return JSON.stringify(f.permissions ?? null) !== JSON.stringify(r.permissions ?? null) ||
      JSON.stringify(f.validation ?? null) !== JSON.stringify(own(r) ?? null) ||
      fieldsDiffer(r);
  });
  if (!stray.length && !drop.length) {
    console.log(`   ⏭️  None: every ${label} rule is scoped`);
    return { updated: 0, removed: 0 };
  }
  const names = [...new Set(stray.map((r) => r.collection))].sort();
  const dropped = drop.map((r) => `${r.collection}.${r.action}`);
  const fileFieldRules = stray.filter(fieldsDiffer).map((r) => `${r.collection}.${r.action}`);
  if (auditMode) {
    if (stray.length) console.log(`   📋 Would scope ${stray.length} ${label} rules on ${names.length} collections: ${names.join(", ")}`);
    if (fileFieldRules.length) console.log(`   📋 …of which file fields left out: ${fileFieldRules.join(", ")}`);
    if (drop.length) console.log(`   📋 Would remove ${label} rules: ${dropped.join(", ")}`);
    return { updated: stray.length, removed: drop.length };
  }
  for (const r of stray) {
    const scoped = fixed(r);
    const fields = narrowed(r);
    await directusApi(`/permissions/${r.id}`, {
      method: "PATCH",
      body: JSON.stringify({ permissions: scoped.permissions, validation: scoped.validation, ...(fields ? { fields } : {}) }),
    });
  }
  for (const r of drop) await directusApi(`/permissions/${r.id}`, { method: "DELETE" });
  if (stray.length) console.log(`   ✅ Scoped ${stray.length} ${label} rules on ${names.length} collections: ${names.join(", ")}`);
  if (fileFieldRules.length) console.log(`   ✅ …of which file fields left out: ${fileFieldRules.join(", ")}`);
  if (drop.length) console.log(`   🗑️  Removed ${label} rules: ${dropped.join(", ")}`);
  return { updated: stray.length, removed: drop.length };
}

/**
 * No community policy places a file or folder: every create and update on
 * `directus_files` and `directus_folders` in the HOA Member, HOA Admin and
 * Property Manager policies lists every field but `folder` / `parent`, whichever
 * script made the rule (PLACEMENT_FIELDS). Directus cannot check a placement,
 * so on their own token a member or admin could put a file or folder into
 * another community's library; the app's routes check and place them.
 */
async function narrowPlacementRules(auditMode: boolean): Promise<{ updated: number }> {
  const ids = [POLICIES.HOA_MEMBER, POLICIES.HOA_ADMIN, POLICIES.PROPERTY_MANAGER];
  const rules = await directusApi<{ id: number; policy: string; collection: "directus_files" | "directus_folders"; action: string; fields: string[] | null }[]>(
    `/permissions?filter[policy][_in]=${ids.join(",")}&filter[collection][_in]=directus_files,directus_folders&filter[action][_in]=create,update&fields=id,policy,collection,action,fields&limit=-1`
  );
  const sorted = (f: string[] | null | undefined) => JSON.stringify([...(f ?? [])].sort());
  const todo: { id: number; name: string; fields: string[] }[] = [];
  // The main pass writes these three itself (setupFilePermissions); counting
  // them here too would double them in a dry run.
  const mainPass = (r: { policy: string; collection: string; action: string }) =>
    r.policy === POLICIES.HOA_ADMIN && (r.collection === "directus_files" || r.action === "update");
  for (const r of rules ?? []) {
    if (mainPass(r)) continue;
    const want = await placementWriteFields(r.collection);
    if (sorted(r.fields) !== sorted(want)) {
      const kind = policyKind(r.policy);
      todo.push({ id: r.id, name: `${kind ?? r.policy}:${r.collection}.${r.action}`, fields: want });
    }
  }
  if (!todo.length) {
    console.log("   ⏭️  None: no community rule places a file or folder");
    return { updated: 0 };
  }
  if (auditMode) {
    console.log(`   📋 Would leave out folder/parent on ${todo.length}: ${todo.map((t) => t.name).join(", ")}`);
    return { updated: todo.length };
  }
  for (const t of todo) {
    await directusApi(`/permissions/${t.id}`, { method: "PATCH", body: JSON.stringify({ fields: t.fields }) });
  }
  console.log(`   ✅ Left out folder/parent on ${todo.length}: ${todo.map((t) => t.name).join(", ")}`);
  return { updated: todo.length };
}

/**
 * Every create or update rule the three community policies share gets one
 * validation, the union of theirs (scripts/lib/shared-write-validations.ts).
 * Directus ANDs the validations of every policy a role holds, so without this
 * an admin's write had to pass the member rule as well as the admin one. Runs
 * last, on the live rules, so it sees what every other script wrote.
 */
async function alignSharedWrites(auditMode: boolean): Promise<{ updated: number }> {
  const ids = [POLICIES.HOA_MEMBER, POLICIES.HOA_ADMIN, POLICIES.PROPERTY_MANAGER];
  const rows = await directusApi<{ id: number; policy: string; collection: string; action: string; validation: unknown }[]>(
    `/permissions?filter[policy][_in]=${ids.join(",")}&filter[action][_in]=create,update&fields=id,policy,collection,action,validation&limit=-1`
  );
  const rules: LiveRule[] = (rows ?? []).flatMap((r) => {
    const kind = policyKind(r.policy);
    return kind ? [{ id: r.id, kind, collection: r.collection, action: r.action, validation: r.validation }] : [];
  });
  const plan = planSharedValidations(rules);
  for (const s of plan.skipped) console.log(`   ⏭️  Left as it is: ${s}`);
  if (!plan.changes.length) {
    console.log(`   ⏭️  None to change: ${plan.combined.length} shared writes carry one validation (${plan.combined.join(", ") || "none"})`);
    return { updated: 0 };
  }
  const label = (c: (typeof plan.changes)[number]) => `${c.collection}.${c.action} (${c.kind})`;
  if (auditMode) {
    console.log(`   📋 Would align ${plan.changes.length} rules: ${plan.changes.map(label).join(", ")}`);
    return { updated: plan.changes.length };
  }
  for (const c of plan.changes) {
    await directusApi(`/permissions/${c.id}`, { method: "PATCH", body: JSON.stringify({ validation: c.validation }) });
  }
  console.log(`   ✅ Aligned ${plan.changes.length} rules: ${plan.changes.map(label).join(", ")}`);
  return { updated: plan.changes.length };
}

/**
 * A meeting's audience is who may see it (docs/spec-meeting-audience.md), and
 * Directus cannot express residency in a filter. So the HOA Member policy
 * keeps no rule on hoa_meetings, hoa_meeting_attendees or hoa_meetings_files
 * (create-meetings-collections.ts made a read on each), and its hoa_comments
 * read and create leave meetings out (scripts/lib/meeting-audience-perms.ts).
 * Members reach all of it through /api/org/meetings/* and the asset proxy.
 * Runs after the member scope pass and before alignSharedWrites, which then
 * carries the narrowed member branch into the other policies' comment create.
 */
async function memberMeetingRules(auditMode: boolean): Promise<{ updated: number; removed: number }> {
  const rules = await directusApi<{ id: number; collection: string; action: string; permissions: unknown; validation: unknown }[]>(
    `/permissions?filter[policy][_eq]=${POLICIES.HOA_MEMBER}&filter[collection][_in]=${[...MEMBER_MEETING_COLLECTIONS, "hoa_comments"].join(",")}&fields=id,collection,action,permissions,validation&limit=-1`
  );
  const drop = (rules ?? []).filter((r) => (MEMBER_MEETING_COLLECTIONS as readonly string[]).includes(r.collection));
  const narrow = (rules ?? [])
    .filter((r) => r.collection === "hoa_comments")
    .flatMap((r) => {
      const patch = narrowMemberCommentRule(r);
      return patch ? [{ rule: r, patch }] : [];
    });
  const dropped = drop.map((r) => `${r.collection}.${r.action}`);
  const narrowed = narrow.map((n) => `hoa_comments.${n.rule.action}`);
  if (!drop.length && !narrow.length) {
    console.log("   ⏭️  None: the HOA Member policy reads no meeting rows and no comments on a meeting or a decision");
    return { updated: 0, removed: 0 };
  }
  if (auditMode) {
    if (drop.length) console.log(`   📋 Would remove HOA Member rules: ${dropped.join(", ")}`);
    if (narrow.length) console.log(`   📋 Would leave routed threads (meetings, decisions, ideas) out of HOA Member rules: ${narrowed.join(", ")}`);
    return { updated: narrow.length, removed: drop.length };
  }
  for (const { rule, patch } of narrow) {
    await directusApi(`/permissions/${rule.id}`, { method: "PATCH", body: JSON.stringify(patch) });
  }
  for (const r of drop) await directusApi(`/permissions/${r.id}`, { method: "DELETE" });
  if (drop.length) console.log(`   🗑️  Removed HOA Member rules: ${dropped.join(", ")}`);
  if (narrow.length) console.log(`   ✅ Left meetings and decisions out of HOA Member rules: ${narrowed.join(", ")}`);
  return { updated: narrow.length, removed: drop.length };
}

/**
 * The Property Manager policy's hoa_comments read and create leave meetings
 * out too (scripts/lib/meeting-audience-perms.ts): the read was scoped only to
 * the inquiries grant, so it reached every meeting's thread, internal notes
 * included. Only the manager's own branch of the shared create is narrowed;
 * alignSharedWrites carries it into the other policies' copies.
 */
async function managerMeetingCommentRules(auditMode: boolean): Promise<{ updated: number }> {
  const rules = await directusApi<{ id: number; collection: string; action: string; permissions: unknown; validation: unknown }[]>(
    `/permissions?filter[policy][_eq]=${POLICIES.PROPERTY_MANAGER}&filter[collection][_eq]=hoa_comments&fields=id,collection,action,permissions,validation&limit=-1`
  );
  const narrow = (rules ?? []).flatMap((r) => {
    const patch = narrowCommentRule(r, "manager");
    return patch ? [{ rule: r, patch }] : [];
  });
  const narrowed = narrow.map((n) => `hoa_comments.${n.rule.action}`);
  if (!narrow.length) {
    console.log("   ⏭️  None: the Property Manager policy reads and writes no comments on a meeting or a decision");
    return { updated: 0 };
  }
  if (auditMode) {
    console.log(`   📋 Would leave routed threads (meetings, decisions, ideas) out of Property Manager rules: ${narrowed.join(", ")}`);
    return { updated: narrow.length };
  }
  for (const { rule, patch } of narrow) {
    await directusApi(`/permissions/${rule.id}`, { method: "PATCH", body: JSON.stringify(patch) });
  }
  console.log(`   ✅ Left meetings and decisions out of Property Manager rules: ${narrowed.join(", ")}`);
  return { updated: narrow.length };
}

async function main() {
  const auditMode = process.argv.includes("--audit");

  console.log(
    "╔══════════════════════════════════════════════════════════════╗"
  );
  console.log(
    "║       Directus Roles & Policies Setup Script                 ║"
  );
  console.log(
    "╚══════════════════════════════════════════════════════════════╝"
  );
  console.log();

  if (auditMode) {
    console.log("🔍 AUDIT MODE - No changes will be made");
    console.log("   This will show what would be created/updated/removed\n");
  } else {
    console.log("⚡ APPLY MODE - Changes will be made to Directus\n");
  }

  console.log(`📡 Connecting to: ${DIRECTUS_URL}`);
  console.log();

  const totalStats = {
    created: 0,
    updated: 0,
    removed: 0,
    errors: 0,
  };

  try {
    // Process each role with its associated policy
    // Optional role filter: `--only="Property Manager"` (repeatable / comma-list)
    // applies the reconcile to a subset of roles only. Useful when adding a new
    // role without re-reconciling (and possibly mutating) the others.
    const onlyArg = process.argv
      .filter((a) => a.startsWith("--only="))
      .flatMap((a) => a.slice("--only=".length).split(","))
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    const allRoles = [
      { id: ROLES.HOA_ADMIN, name: "HOA Admin", policyId: POLICIES.HOA_ADMIN },
      { id: ROLES.HOA_MEMBER, name: "HOA Member", policyId: POLICIES.HOA_MEMBER },
      { id: ROLES.PROPERTY_MANAGER, name: "Property Manager", policyId: POLICIES.PROPERTY_MANAGER },
    ];
    const rolesToProcess = onlyArg.length
      ? allRoles.filter((r) => onlyArg.includes(r.name.toLowerCase()))
      : allRoles;

    if (onlyArg.length) {
      console.log(`🎯 Role filter active — processing: ${rolesToProcess.map((r) => r.name).join(", ") || "(none matched)"}\n`);
    }

    // Optional collection filter: `--collections=hoa_projects,hoa_tasks` narrows
    // the reconcile to specific collections. Surgical — lets you apply ONE
    // collection's permissions for a role without re-reconciling (and risking
    // drift on) every other collection. Also skips the file/user self-access
    // steps, which aren't collection-scoped.
    const collectionsArg = process.argv
      .filter((a) => a.startsWith("--collections="))
      .flatMap((a) => a.slice("--collections=".length).split(","))
      .map((s) => s.trim())
      .filter(Boolean);

    const configsToProcess = collectionsArg.length
      ? COLLECTION_CONFIGS.filter((c) => collectionsArg.includes(c.collection))
      : COLLECTION_CONFIGS;

    if (collectionsArg.length) {
      console.log(`🎯 Collection filter active — processing: ${configsToProcess.map((c) => c.collection).join(", ") || "(none matched)"}`);
      console.log(`   (file + user self-access steps skipped)\n`);
    }

    // The HOA Admin and Property Manager policies' scopes. --preview-admin-scope
    // shows the scoped diff in an audit before the fields exist; it never applies it.
    const preview = auditMode && process.argv.includes("--preview-admin-scope");
    const readiness = await adminScopeReadiness();
    ADMIN_SCOPE = readiness.ready || preview ? "scoped" : "legacy";
    console.log(`🔑 HOA Admin policy scope: ${ADMIN_SCOPE === "scoped" ? "communities they administer (admin_of)" : "every community they belong to (legacy)"}`);
    console.log(`   ${readiness.ready ? "✅" : "⚠️ "} ${readiness.reason}${preview && !readiness.ready ? " — previewing anyway (audit only)" : ""}`);
    const managerReadiness = await managerScopeReadiness();
    MANAGER_SCOPE = managerReadiness.ready || preview ? "scoped" : "legacy";
    console.log(`🔑 Property Manager policy scope: ${MANAGER_SCOPE === "scoped" ? "communities they manage, by grant (manager_of, communications_of, inquiries_of)" : "every community they belong to (legacy)"}`);
    console.log(`   ${managerReadiness.ready ? "✅" : "⚠️ "} ${managerReadiness.reason}${preview && !managerReadiness.ready ? " — previewing anyway (audit only)" : ""}`);
    const postingReadiness = await postingScopeReadiness();
    MEMBER_POSTING_SCOPE = postingReadiness.ready || preview ? "scoped" : "legacy";
    console.log(`🔑 HOA Member writes: ${MEMBER_POSTING_SCOPE === "scoped" ? "active memberships, and posting not paused (active_in, posts_in, posts_to)" : "any membership, whatever its status (legacy)"}`);
    console.log(`   ${postingReadiness.ready ? "✅" : "⚠️ "} ${postingReadiness.reason}${preview && !postingReadiness.ready ? " — previewing anyway (audit only)" : ""}`);
    if (rolesToProcess.some((r) => r.name === "HOA Admin")) {
      totalStats.created += await ensureRolePolicy(ROLES.HOA_ADMIN, POLICIES.HOA_MEMBER, "HOA Member policy on the HOA Admin role", auditMode);
    }
    if (rolesToProcess.some((r) => r.name === "Property Manager") && MANAGER_SCOPE === "scoped") {
      totalStats.created += await ensureRolePolicy(ROLES.PROPERTY_MANAGER, POLICIES.HOA_MEMBER, "HOA Member policy on the Property Manager role", auditMode);
    }

    const doesMembers = rolesToProcess.some((r) => r.name === "HOA Member");
    if (doesMembers && (!collectionsArg.length || collectionsArg.includes("hoa_members"))) {
      // Not caught: without it the narrowed directory rule must not be written.
      const own = await ownRecordPolicy(auditMode);
      totalStats.created += own.created;
      totalStats.updated += own.updated;
    }
    if (doesMembers) {
      const unfiltered = MEMBER_REMOVED_SYSTEM_READS.filter((c) => !collectionsArg.length || collectionsArg.includes(c));
      for (const collection of unfiltered) {
        const reads = (await getExistingPermissions(POLICIES.HOA_MEMBER, collection)).filter((p) => p.action === "read");
        if (!reads.length) continue;
        console.log(`\n📦 ${collection} (system collection, read with no filter)`);
        totalStats.removed += await removePermissions(reads, auditMode);
      }
    }

    for (const role of rolesToProcess) {
      console.log("\n" + "═".repeat(60));
      console.log(`🎭 Processing role: ${role.name}`);
      console.log(`   Role ID: ${role.id}`);
      console.log(`   Policy ID: ${role.policyId}`);
      console.log("═".repeat(60));

      const policyId = role.policyId;

      // Setup collection permissions
      for (const config of configsToProcess) {
        try {
          const stats = await setupCollectionPermissions(
            policyId,
            role.name,
            config,
            auditMode
          );
          totalStats.created += stats.created;
          totalStats.updated += stats.updated;
          totalStats.removed += stats.removed;
        } catch (error: any) {
          console.error(`   ❌ Error: ${error.message}`);
          totalStats.errors++;
        }
      }

      // File + user self-access aren't collection-scoped — skip when a
      // collection filter is narrowing the run.
      if (collectionsArg.length) continue;

      // Setup file permissions
      try {
        const fileStats = await setupFilePermissions(
          policyId,
          role.name,
          auditMode
        );
        totalStats.created += fileStats.created;
        totalStats.updated += fileStats.updated;
      } catch (error: any) {
        console.error(
          `   ❌ Error setting up file permissions: ${error.message}`
        );
        totalStats.errors++;
      }

      // Setup user self-access
      try {
        const userStats = await setupUserPermissions(
          policyId,
          role.name,
          auditMode
        );
        totalStats.created += userStats.created;
        totalStats.updated += userStats.updated;
      } catch (error: any) {
        console.error(
          `   ❌ Error setting up user permissions: ${error.message}`
        );
        totalStats.errors++;
      }
    }

    if (ADMIN_SCOPE === "scoped" && rolesToProcess.some((r) => r.name === "HOA Admin") && !collectionsArg.length) {
      console.log("\n🔑 HOA Admin rules made by other scripts");
      // File fields left out of the create and update on tables another script
      // makes the rules for (hoa_meetings); the main pass narrows its own.
      const managed = new Set(COLLECTION_CONFIGS.map((c) => c.collection));
      const narrow: Record<string, string[]> = {};
      for (const c of Object.keys(ADMIN_FILE_FIELDS).filter((c) => !managed.has(c))) narrow[c] = await adminWriteFields(c);
      const r = await scopeStrayRules(POLICIES.HOA_ADMIN, "HOA Admin", scopeAdminPermission, isRemovedAdminRule, auditMode, pinAdminUpdate, narrow);
      totalStats.updated += r.updated;
      totalStats.removed += r.removed;
    }
    if (MANAGER_SCOPE === "scoped" && rolesToProcess.some((r) => r.name === "Property Manager") && !collectionsArg.length) {
      console.log("\n🔑 Property Manager rules made by other scripts");
      const r = await scopeStrayRules(POLICIES.PROPERTY_MANAGER, "Property Manager", scopeManagerPermission, isRemovedManagerRule, auditMode);
      totalStats.updated += r.updated;
      totalStats.removed += r.removed;
    }

    if (MEMBER_POSTING_SCOPE === "scoped" && rolesToProcess.some((r) => r.name === "HOA Member") && !collectionsArg.length) {
      console.log("\n🔑 HOA Member writes made by other scripts (requests, votes, comments, reactions, reports)");
      // Only the member's own branch of a shared validation is rewritten here;
      // alignSharedWrites below combines it with the admin and manager ones again.
      const r = await scopeStrayRules(POLICIES.HOA_MEMBER, "HOA Member", scopeMemberPermission, () => false, auditMode);
      totalStats.updated += r.updated;
      totalStats.removed += r.removed;
    }

    if (rolesToProcess.some((r) => r.name === "HOA Member") && !collectionsArg.length) {
      console.log("\n📅 Meetings and decisions follow their audience (HOA Member reads none of their rows or threads)");
      const r = await memberMeetingRules(auditMode);
      totalStats.updated += r.updated;
      totalStats.removed += r.removed;
    }

    if (rolesToProcess.some((r) => r.name === "Property Manager") && !collectionsArg.length) {
      console.log("\n📅 Meeting and decision comments go through the routes (Property Manager)");
      const r = await managerMeetingCommentRules(auditMode);
      totalStats.updated += r.updated;
    }

    if (!collectionsArg.length) {
      console.log("\n📂 Where files and folders sit (the app's to write)");
      const placed = await narrowPlacementRules(auditMode);
      totalStats.updated += placed.updated;
    }

    if (!collectionsArg.length) {
      console.log("\n🤝 Writes the community policies share (one validation each)");
      const r = await alignSharedWrites(auditMode);
      totalStats.updated += r.updated;
    }

    if (UNSCOPED_ADMIN_RULES.length) {
      console.log(`\n⚠️  HOA Admin rules still reaching through any membership: ${UNSCOPED_ADMIN_RULES.join(", ")}`);
    }

    // Summary
    console.log("\n" + "═".repeat(60));
    console.log("📊 SUMMARY");
    console.log("═".repeat(60));

    if (auditMode) {
      console.log(`   Would create: ${totalStats.created} permissions`);
      console.log(`   Would update: ${totalStats.updated} permissions`);
      console.log(`   Would remove: ${totalStats.removed} permissions`);
    } else {
      console.log(`   Created: ${totalStats.created} permissions`);
      console.log(`   Updated: ${totalStats.updated} permissions`);
      console.log(`   Removed: ${totalStats.removed} permissions`);
    }

    if (totalStats.errors > 0) {
      console.log(`   Errors: ${totalStats.errors}`);
    }

    console.log();

    if (auditMode) {
      console.log("💡 To apply changes, run without --audit flag:");
      console.log("   npx tsx scripts/setup-directus-permissions.ts");
    } else {
      console.log("✅ All permissions have been configured!");
      console.log("\n📌 Next steps:");
      console.log("   1. Test with an HOA Admin account");
      console.log("   2. Test with an HOA Member account");
      console.log("   3. Verify organization isolation is working");
    }
  } catch (error: any) {
    console.error("\n❌ Fatal error:", error.message);
    console.error(error);
    process.exit(1);
  }
}

main();
