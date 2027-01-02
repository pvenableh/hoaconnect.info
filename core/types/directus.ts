
export interface ExtensionSeoMetadata {
    title?: string;
    meta_description?: string;
    og_image?: string;
    additional_fields?: Record<string, unknown>;
    sitemap?: {
        change_frequency: 'always' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'never';
        priority: string;
    };
    no_index?: boolean;
    no_follow?: boolean;
}

export interface AiAction {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Catalog key (e.g. create_task, send_email). @required */
	action_type: string;
	/** @required */
	status: 'pending' | 'approved' | 'rejected' | 'executed' | 'failed';
	/** @description internal | record_update | scheduling | comms. */
	category?: string | null;
	/** @description low | medium | high. */
	risk?: string | null;
	/** @description Reaches residents/board — always requires approval. */
	outbound?: boolean | null;
	/** @description The action's parameters. */
	payload?: Record<string, any> | null;
	/** @description Human-readable preview of what will happen. */
	preview?: Record<string, any> | null;
	/** @description Execution result (on success). */
	result?: Record<string, any> | null;
	/** @description Failure detail (on failed execution). */
	error_message?: string | null;
	entity_type?: string | null;
	entity_id?: string | null;
	conversation?: AiConversation | string | null;
	/** @description The staff member whose turn proposed this action. */
	requested_by?: DirectusUser | string | null;
	/** @description Who approved/rejected it. */
	approved_by?: DirectusUser | string | null;
	date_created?: string | null;
	date_updated?: string | null;
	/** @description Human one-line summary of the proposed action. */
	title?: string | null;
	/** @description Board Room plan id — every step of one plan shares it (plan_id). */
	session_id?: string | null;
	/** @description { edits[], reason, note }: why a card was skipped, or which fields were changed before approving. Written only by the app. */
	feedback?: Record<string, any> | null;
}

export interface AiActivity {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	user?: DirectusUser | string | null;
	/** @description ask | assistant | draft | email | landing | director */
	surface?: string;
	/** @description answer | cached | compose | reason. Null where there is no router. */
	route?: string | null;
	/** @description The router's reason for the route. */
	why?: string | null;
	/** @description Topic key (core/shared/ai/subject.ts). */
	subject?: string | null;
	/** @description What was asked, emails and phone numbers masked. */
	question?: string | null;
	/** @description What was answered, emails and phone numbers masked. */
	answer?: string | null;
	/** @description The citations as they were returned. */
	citations?: Record<string, any> | null;
	/** @description The focused record's type, if any. */
	entity_type?: string | null;
	/** @description ai_conversations id (no foreign key). */
	conversation?: string | null;
	/** @description ai_transactions id (no foreign key). */
	transaction?: string | null;
	/** @description Credits charged. */
	credits?: number;
	/** @description Model input tokens. */
	input_tokens?: number;
	/** @description Model output tokens. */
	output_tokens?: number;
	/** @description Model id, or records / cache. */
	model?: string | null;
	date_created?: string | null;
}

export interface AiActivityView {
	/** @primaryKey */
	id: string;
	viewer?: DirectusUser | string | null;
	/** @required */
	activity: AiActivity | string;
	date_created?: string | null;
}

export interface AiAnswerCache {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Which surface gave the answer. */
	surface?: 'ask' | 'assistant';
	/** @description sha256 of organization|surface|tiers|normalized question. Unique: one row per key. */
	question_hash?: string;
	/** @description The caller's visibility tiers, sorted and joined. */
	tiers?: string;
	/** @description [{ collection, id, date_updated }] for each cited source. A hit is valid only while every one is unchanged. */
	sources?: Record<string, any> | null;
	/** @description The answer as it was returned. */
	answer?: string | null;
	/** @description The citations as they were returned. */
	citations?: Record<string, any> | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface AiContextSnapshot {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Which context this snapshot holds (currently just 'org'). */
	context_type?: string;
	/** @description The assembled plain-text org-context block placed in the system prompt. */
	content?: string | null;
	/** @description Rough token estimate of `content` (~len/4). */
	token_estimate?: number | null;
	/** @description When this L2 snapshot goes stale and should be rebuilt. */
	expires_at?: string | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface AiConversation {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description The staff member who owns this conversation. */
	user?: DirectusUser | string | null;
	/** @description Short human label (first message or AI-derived). */
	title?: string | null;
	/** @description Most recent Anthropic model id used in this conversation. */
	model?: string | null;
	date_created?: string | null;
	date_updated?: string | null;
	/** @description What this conversation is scoped to: { entityType, entityId, label } or { scope, route }. */
	context?: Record<string, any> | null;
}

export interface AiDocChunk {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Which collection the chunk's source row lives in. @required */
	source_collection: 'hoa_governance' | 'hoa_documents' | 'hoa_financial_reports';
	/** @description The source row id (governance or document). @required */
	source_id: string;
	/** @description Source title, denormalized for citation display. */
	source_title?: string | null;
	/** @description Section number for governance (e.g. "4.2.1"), if any. */
	section?: string | null;
	/** @description 0-based position of this chunk within its source. */
	chunk_index?: number | null;
	/** @description The chunk's plain text (what gets cited). */
	chunk_text?: string | null;
	/** @description Voyage embedding vector (unit-normalized float array). */
	embedding?: Record<string, any> | null;
	/** @description Voyage tokens billed for this chunk. */
	tokens?: number | null;
	/** @description sha256 of the source text — re-ingestion skips unchanged sources. */
	content_hash?: string | null;
	date_created?: string | null;
	/** @description Who may be answered from this chunk. Existing rows read as owners. */
	audience?: 'owners' | 'board' | null;
}

export interface AiLedgerChunk {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description The org_audit_log row this chunk indexes. Unique — one chunk per entry. @required */
	entry: string;
	/** @description Copied from the entry at index time. Defaults to the NARROWER tier so a bad write withholds rather than leaks. @required */
	visibility: 'owners' | 'board';
	/** @description The entry's event type, for filtering and display. */
	event_type?: string | null;
	/** @description The entry's own timestamp — retrieval's recency floor sorts on this. */
	occurred_at?: string | null;
	/** @description The entry's one-sentence summary, denormalized for citation display. */
	summary?: string | null;
	/** @description Exactly what was embedded (embeddableLedgerText) — what the lexical fallback matches on too. */
	chunk_text?: string | null;
	/** @description Voyage embedding vector (unit-normalized float array). */
	embedding?: Record<string, any> | null;
	/** @description Voyage tokens billed for this chunk. */
	tokens?: number | null;
	/** @description sha256 of chunk_text — a re-index skips an entry whose text is unchanged. */
	content_hash?: string | null;
	date_created?: string | null;
}

export interface AiMemory {
	/** @primaryKey */
	id: string;
	/** @description Whose memory this is. @required */
	organization: HoaOrganization | string;
	/** @description Empty = the board's memory, read by everyone the community lets use the staff assistant. Set = this person's alone. */
	user?: DirectusUser | string | null;
	/** @description What sort of memory this is. @required */
	kind: 'fact' | 'preference' | 'instruction' | 'decision' | 'recap';
	/** @description The memory itself, 400 characters at most. @required */
	fact: string;
	/** @description What it is about. There is no value for a member, household or unit: a memory is never about a resident. */
	about_type?: 'community' | 'vendor' | 'project' | 'meeting' | 'space' | 'document' | null;
	/** @description The id of the record it is about. */
	about_id?: string | null;
	/** @description The record's name when the memory was saved. */
	about_label?: string | null;
	/** @description About money: only roles that see money read it. */
	money?: boolean;
	/** @description Who said it. */
	taught_by?: DirectusUser | string | null;
	/** @description Who wrote these words. */
	written_by?: 'person' | 'assistant' | null;
	/** @description How the assistant came to know it. Recap and nightly show as Learned overnight until seen. */
	learned_via?: 'chat' | 'recap' | 'nightly' | 'review' | null;
	/** @description The conversation it came from. */
	source_conversation?: AiConversation | string | null;
	/** @description The message it came from. */
	source_message?: AiMessage | string | null;
	/** @description Forgetting keeps the row with status forgotten. @required */
	status: 'active' | 'forgotten' | 'superseded';
	/** @description The memory that replaced this one. */
	superseded_by?: AiMemory | string | null;
	/** @description Who forgot it. */
	forgotten_by?: DirectusUser | string | null;
	/** @description Empty until someone has seen a memory learned out of sight. */
	reviewed_at?: string | null;
	/** @description When it was written. */
	date_created?: string | null;
	/** @description When it last changed. */
	date_updated?: string | null;
}

export interface AiMessage {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	conversation: AiConversation | string;
	/** @required */
	role: 'user' | 'assistant';
	/** @description The message text (assistant body is plain text/markdown). */
	content?: string | null;
	/** @description Anthropic model id used for an assistant turn. */
	model?: string | null;
	input_tokens?: number | null;
	output_tokens?: number | null;
	cache_read_tokens?: number | null;
	cache_write_tokens?: number | null;
	date_created?: string | null;
}

export interface AiNoticeHistory {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description sha256 of noticeType:entityType:entityId:YYYY-MM — the once-a-month key. @required */
	notice_hash: string;
	/** @description e.g. request-aged, invoice-overdue. */
	notice_type?: string | null;
	entity_type?: string | null;
	entity_id?: string | null;
	priority?: 'urgent' | 'high' | 'medium' | 'low' | null;
	/** @description Calendar month, YYYY-MM. */
	period?: string | null;
	/** @description The notice's headline, as sent. */
	title?: string | null;
	/** @description How many people the bell row reached. */
	recipients?: number | null;
	date_created?: string | null;
}

export interface AiPersonProfile {
	/** @primaryKey */
	id: string;
	/** @description The person. @required */
	user: DirectusUser | string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The person's own switch. Off: nothing is read from or written to memory in their conversations. */
	memory_enabled?: boolean;
	/** @description At most 8 lessons computed by rule from the person's skips and edits. Rebuilt by the app. */
	lessons?: Record<string, any> | null;
	/** @description High-water marks: how far through their decisions the lesson pass has read. */
	sources?: Record<string, any> | null;
	/** @description When the lessons were last built. */
	date_built?: string | null;
}

export interface AiSettingsChange {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	actor?: DirectusUser | string | null;
	/** @description What changed. */
	kind?: string;
	subject_member?: HoaMember | string | null;
	/** @description The setting before the change. */
	before?: Record<string, any> | null;
	/** @description The setting after the change. */
	after?: Record<string, any> | null;
	date_created?: string | null;
}

export interface AiTransaction {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	type: 'debit' | 'purchase' | 'grant' | 'refund';
	/** @description Positive magnitude of credits. @required */
	credits: number;
	feature?: 'draft' | 'rewrite' | 'summarize' | 'ask' | 'chat' | 'plan' | null;
	/** @description Anthropic model id used (for debits). */
	model?: string | null;
	input_tokens?: number | null;
	output_tokens?: number | null;
	cache_read_tokens?: number | null;
	cache_write_tokens?: number | null;
	/** @description Stripe payment_intent id — idempotency key for purchases. */
	stripe_id?: string | null;
	/** @description Acting user (for debits). */
	user?: DirectusUser | string | null;
	date_created?: string | null;
	/** @description How the turn was answered (debits only). answer and cached cost 0 credits. */
	route?: 'answer' | 'cached' | 'compose' | 'reason' | null;
}

export interface AiWallet {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Cached total balance (allowance + purchased). */
	balance_credits?: number;
	/** @description Plan-funded credits remaining this period (resets). */
	allowance_credits?: number;
	/** @description Purchased credits remaining (never expire). */
	purchased_credits?: number;
	/** @description This plan's monthly allowance grant. */
	included_credits?: number;
	/** @description When the allowance pool next resets. */
	period_resets_at?: string | null;
	auto_refill_enabled?: boolean | null;
	/** @description Balance below which auto-refill triggers. */
	auto_refill_threshold?: number | null;
	auto_refill_pack?: 'small' | 'medium' | 'large' | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface AutopayAuthorization {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The owner who agreed. */
	member?: HoaMember | string | null;
	/** @description Who agreed, as named then. Kept if the member is deleted. */
	member_name?: string | null;
	/** @description The method at sign-up. */
	payment_method?: PaymentMethod | string | null;
	/** @description The method in words, kept after it is removed. @required */
	method_label: string;
	/** @description What autopay may pay. @required */
	scope: 'dues' | 'all';
	/** @description The most autopay may charge in a calendar month. Empty: none. */
	ceiling?: number | null;
	/** @description The exact words the owner agreed to. @required */
	text: string;
	/** @description Which wording it was. @required */
	text_version: string;
	/** @description When the owner agreed. @required */
	authorized_at: string;
	/** @description When it stopped. Empty: in force. */
	ended_at?: string | null;
	/** @description Why it stopped. */
	ended_by?: 'owner' | 'method_removed' | 'staff' | 'member_left' | null;
	/** @description Stripe's mode at sign-up, as payment_transactions. */
	livemode?: boolean | null;
}

export interface BankAccount {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Null after a disconnect; history stays. */
	connection?: HoaConnection | string | null;
	/** @description Plaid account_id (demo: demo-acct-1). Unique. @required */
	external_id: string;
	name?: string | null;
	/** @description Last four digits. */
	mask?: string | null;
	/** @description checking, savings, ... */
	subtype?: string | null;
	/** @description The fund this account holds. Null reads as Operating. */
	fund?: FinanceFund | string | null;
	/** @description Owners see this account's balance. Defaults on for Operating-mapped accounts (set by the route). */
	owner_visible?: boolean;
	/** @description At most one per organization (checked by the route): where Stripe payouts and unassigned deposits land. */
	receives_payments?: boolean;
	/** @description Hidden: left out of the feed and the holdings, e.g. a card account. */
	status?: 'active' | 'hidden' | 'disconnected' | 'statements';
	/** @description From the last sync. */
	balance_current?: number | null;
	/** @description From the last sync. */
	balance_available?: number | null;
	balance_at?: string | null;
	sort?: number | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface BankRowLine {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The bank row. @required */
	row: BankTransaction | string;
	/** @description The worksheet year, for reads by year. */
	past_year?: PastYear | string | null;
	/** @description Order within the row. */
	position?: number | null;
	/** @description Signed, as the row. @required */
	amount: number;
	/** @description What the line is. */
	kind?: 'owner_payment' | 'paid_ahead' | 'expense' | 'transfer' | 'bank_interest' | 'other_income' | 'bank_fee' | 'owner_refund' | 'not_ours' | 'unexplained' | 'loan_draw' | 'loan_principal' | null;
	/** @description The home. */
	unit?: HoaUnit | string | null;
	/** @description The person. */
	member?: HoaMember | string | null;
	/** @description The fund. */
	fund?: FinanceFund | string | null;
	/** @description An income key or an expense category key. */
	category?: 'dues' | 'assessment' | 'late_fee' | 'bank_interest' | 'other_income' | 'insurance' | 'landscaping' | 'utilities' | 'maintenance' | 'management' | 'professional' | 'admin' | 'taxes_licenses' | 'bank_fees' | 'reserve_projects' | 'amenities' | 'other' | 'loan_interest' | null;
	/** @description [{ month: "YYYY-MM", cents }] */
	for_months?: Record<string, any> | null;
	/** @description Who chose the months. */
	months_by?: 'rule' | 'person' | 'assistant' | null;
	/** @description The vendor paid. */
	vendor?: HoaVendor | string | null;
	/** @description The other half of a transfer. */
	other_row?: BankTransaction | string | null;
	/** @description A person's note. */
	note?: string | null;
	/** @description Where a suggestion came from. */
	suggested_from?: 'assistant' | 'same_payee' | 'dues_amount' | 'pairing' | 'split_rule' | 'helper' | 'pack' | null;
	/** @description Why it was suggested. */
	suggested_reason?: string | null;
	/** @description Who confirmed it. Empty: a suggestion, counted nowhere. */
	confirmed_by?: DirectusUser | string | null;
	/** @description When it was confirmed. */
	confirmed_at?: string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	/** @description The helper who suggested the line. */
	suggested_by?: DirectusUser | string | null;
	/** @description The loan this line belongs to: draw, principal, interest or fee. */
	loan?: HoaLoan | string | null;
}

export interface BankStatementImport {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The account the statement is of. @required */
	account: BankAccount | string;
	/** @description The file's format. */
	format?: 'csv' | 'ofx' | 'pdf' | null;
	/** @description First day of the statement. */
	period_start?: string | null;
	/** @description Last day of the statement. */
	period_end?: string | null;
	/** @description The statement's balance before its first row. */
	opening_balance?: number | null;
	/** @description The statement's balance after its last row. */
	closing_balance?: number | null;
	/** @description Rows written. */
	row_count?: number | null;
	/** @description Rows not written as duplicates. */
	already_here?: number | null;
	/** @description Opening plus the rows equals closing. */
	adds_up?: boolean;
	/** @description What it is out by. */
	gap?: number;
	/** @description The statement as uploaded. */
	file?: DirectusFile | string | null;
	/** @description The statement filed under Financial reports. */
	report?: HoaFinancialReport | string | null;
	/** @description Which CSV column is which, offered again next time. */
	column_map?: Record<string, any> | null;
	/** @description Where it is. */
	state?: 'draft' | 'imported' | 'removed';
	/** @description Replay key, <organization>:<clientKey>. */
	client_key?: string | null;
	/** @description Why it was removed. */
	removed_reason?: string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface BankTransaction {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	account: BankAccount | string;
	/** @description Plaid transaction_id: the replay key. Unique. @required */
	external_id: string;
	/** @description The pending row a posted one replaces. */
	pending_external_id?: string | null;
	/** @required */
	date: string;
	/** @description Positive is money in. @required */
	amount: number;
	/** @description Plaid's name for it. */
	name?: string | null;
	merchant?: string | null;
	/** @description Plaid personal_finance_category.primary. */
	category_hint?: string | null;
	pending?: boolean;
	/** @description Plaid removed it: marked, never deleted; any match it had is dropped. */
	removed_at?: string | null;
	match_kind?: 'none' | 'deposit' | 'transfer' | 'expense' | 'ignored' | 'payout' | 'loan';
	deposit?: PaymentDeposit | string | null;
	transfer?: FundTransfer | string | null;
	expense?: PaymentExpense | string | null;
	/** @description The other side of a transfer. */
	pair?: BankTransaction | string | null;
	matched_by?: DirectusUser | string | null;
	matched_at?: string | null;
	/** @description At most 500 characters (route-checked). */
	note?: string | null;
	date_created?: string | null;
	date_updated?: string | null;
	/** @description The unit this payment is with, confirmed by a person. Stays when a name on the list changes. */
	unit?: HoaUnit | string | null;
	/** @description The vendor this payment is with, confirmed by a person. */
	vendor?: HoaVendor | string | null;
	/** @description Who confirmed the unit or vendor. */
	party_by?: DirectusUser | string | null;
	/** @description When the unit or vendor was confirmed. */
	party_at?: string | null;
	/** @description The Stripe payout on this line. */
	payout?: StripePayout | string | null;
	/** @description The payout's id while this row is matched to it: one row per payout. */
	payout_key?: string | null;
	/** @description The bank feed, or an uploaded statement. Written only by the app's server routes. */
	source?: 'plaid' | 'upload';
	/** @description The upload it came from. */
	statement_import?: BankStatementImport | string | null;
	/** @description The statement's balance after the row. */
	running_balance?: number | null;
	/** @description The payee, in its comparable form. Set by the app. */
	payee_key?: string | null;
	/** @description The answer this row last taught the payee memory. Set by the app. */
	learned?: string | null;
}

export interface BillingAccountMember {
	/** @primaryKey */
	id: string;
	/** @required */
	billing_account: BillingAccount | string;
	/** @required */
	user: DirectusUser | string;
	/** @required */
	role: 'owner' | 'billing_admin' | 'viewer';
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface BillingAccount {
	/** @primaryKey */
	id: string;
	/** @description e.g. "Acme Property Management" @required */
	name: string;
	/** @description Account lifecycle (mirrors Stripe) */
	status?: 'active' | 'past_due' | 'canceled' | 'suspended' | null;
	/** @description Primary billing contact */
	owner?: DirectusUser | string | null;
	/** @description SOURCE OF TRUTH for every org pointing at this account (entitlement resolves up). */
	subscription_status?: 'active' | 'trial' | 'past_due' | 'canceled' | 'expired' | null;
	/** @description One trial per agency; child properties don't carry their own once account-billed. */
	trial_ends_at?: string | null;
	/** @description Comped agency — bypasses subscription checks for all child orgs. */
	is_free_account?: boolean | null;
	/** @description The agency plan/tier */
	subscription_plan?: SubscriptionPlan | string | null;
	billing_cycle?: 'monthly' | 'yearly' | null;
	/** @description The single Stripe customer */
	stripe_customer_id?: string | null;
	/** @description The single Stripe subscription */
	stripe_subscription_id?: string | null;
	/** @description Denormalized mirror of the live Stripe quantity (= active property count). Not a hard cap. */
	seats_purchased?: number | null;
	/** @description Reserved: properties bundled before per-seat pricing. Left 0/unused in v1 (flat per-property). */
	included_properties?: number | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface BlockHero {
	/** @primaryKey */
	id: string;
	status?: 'published' | 'draft' | 'archived';
	sort?: number | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	title?: string | null;
	subtitle?: string | null;
	cta_text?: string | null;
	cta_link?: string | null;
	background_image?: DirectusFile | string | null;
	foreground_image?: DirectusFile | string | null;
	/** @description Reverse of hoa_organizations.hero. HOA Admin update/delete scope through it (scripts/lib/org-write-scopes.ts). */
	hoa_organizations?: HoaOrganization[] | string[];
}

export interface BlockSetting {
	/** @primaryKey */
	id: string;
	status?: 'published' | 'draft' | 'archived';
	sort?: number | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	heading_font?: 'serif' | `sans-serif` | null;
	body_font?: 'serif' | `sans-serif` | null;
	logo?: DirectusFile | string | null;
	icon?: DirectusFile | string | null;
	colors?: Array<{ primary: string; secondary: string; accent: string }> | null;
	description?: string | null;
	title?: string | null;
	seo?: ExtensionSeoMetadata | null;
	organization?: HoaOrganization | string | null;
	theme?: 'classic' | 'modern' | null;
	/** @description Custom line shown under the logo in emails, e.g. "Official Communication of {name}". Supports {name} and {legal_name}. */
	header_text?: string | null;
	/** @description Homepage link shown in the email footer. Falls back to the org's external site or resident portal. */
	homepage_url?: string | null;
	/** @description Building photo shown full-width at the bottom of the email footer. */
	footer_image?: DirectusFile | string | null;
	/** @description Public landing config (widgets, neighborhood/walk-score, listings, inquiry routing, cached geo). Edited via Settings → Public site. */
	landing?: Record<string, any> | null;
	/** @description Recipient count at/below which CC/BCC are attached to each email (everyone sees the CC). Above it, CC/BCC contacts each get one copy. Default 5. */
	cc_bcc_threshold?: number | null;
	/** @description Display name on outgoing email (defaults to the org name) */
	from_name?: string | null;
	/** @description From address — only used once the sending domain is verified */
	from_email?: string | null;
	/** @description Authenticated sending domain (SendGrid) */
	email_domain?: string | null;
	/** @description SendGrid domain-authentication id */
	email_domain_id?: string | null;
	/** @description Sending domain DNS validated in SendGrid */
	email_domain_verified?: boolean | null;
	/** @description CNAME records the org must add to DNS */
	email_domain_dns?: Record<string, any> | null;
	/** @description Reminder settings (core/shared/reminders/settings.ts): send_hour, and per rule enabled / stages / days / tenants / approved_at. Every rule is off until turned on. */
	reminders?: Record<string, any> | null;
	/** @description Name under the Home Screen icon and in the installed app. Blank uses the organization name. */
	app_name?: string | null;
	/** @description Shown in every email's footer, above the unsubscribe line. Plain text, up to 500 characters: line breaks are kept and http(s)/mailto links are clickable. No HTML. */
	email_footer_text?: string | null;
	/** @description themed (default): the branded bands. classic: white page, centered logo, rules between sections, like a plain letter. */
	email_layout?: 'themed' | 'classic' | null;
	/** @description The community's pages: facebook, instagram, x, linkedin, youtube, each an https address. Edited on the app's Branding page. */
	social_links?: Record<string, any> | null;
	/** @description The callout at the foot of agenda and minutes emails: off, heading, message. Empty shows the default. Edited on the app's Branding page. */
	email_callout?: Record<string, any> | null;
	/** @description The photo behind the email callout. Empty uses the public page's photo. */
	email_callout_image?: DirectusFile | string | null;
	/** @description The picture at the top of the app. Empty uses the square icon, then the logo. Edited on the app's Branding page. */
	header_image?: DirectusFile | string | null;
}

export interface BooksOpening {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description Draft until opened. */
	state?: 'draft' | 'open';
	/** @description [{ bankAccountId, label, mask, endingCents, unclearedCents, inTransitCents }] */
	statement_lines?: Record<string, any> | null;
	/** @description Σ (ending − uncleared + in transit). */
	statement_total?: number | null;
	/** @description [{ fundId, cents }]: each fund's opening cash as entered. */
	fund_lines?: Record<string, any> | null;
	/** @description The under-review line as opened: total less the fund lines. */
	under_review_opening?: number | null;
	/** @description File ids of the statements. */
	files?: Record<string, any> | null;
	/** @description A note. */
	note?: string | null;
	/** @description When it was opened. */
	opened_at?: string | null;
	/** @description Who opened it. */
	opened_by?: DirectusUser | string | null;
	/** @description Who started it. */
	created_by?: DirectusUser | string | null;
	date_created?: string | null;
	/** @description Mid-year start: the year's income and expense to date from the old books, [{ fund, kind: income|expense|waived, category, cents }] (ledger rule L28). */
	year_to_date?: Record<string, any> | null;
}

export interface BudgetLine {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The budget. @required */
	budget: Budget | string;
	/** @description Money in or out. @required */
	kind: 'income' | 'expense';
	/** @description Money out: an expense category key. Money in: an income group key (core/shared/finance/categories.ts). @required */
	category: string;
	/** @description The year's amount. @required */
	amount: number;
	/** @description Twelve amounts from the fiscal year's first month. Empty: spread evenly. */
	months?: Record<string, any> | null;
}

export interface Budget {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The year the fiscal year ends in. @required */
	fiscal_year: number;
	/** @description Empty: Operating. */
	fund?: FinanceFund | string | null;
	/** @description "<organization>:<fiscal_year>:<fund id, or operating>". Operating is stored with no fund. @required */
	scope_key: string;
	/** @description Draft until adopted. */
	state?: 'draft' | 'adopted';
	/** @description When the board adopted it. */
	adopted_on?: string | null;
	/** @description The budget PDF the board voted on. */
	document?: HoaFinancialReport | string | null;
	/** @description What the first figures were filled from. */
	started_from?: 'actuals' | 'budget' | 'blank' | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	/** @description For each change after it was adopted, oldest first: the day, the reason and the figures before it. */
	earlier_versions?: Record<string, any> | null;
}

export interface Coupon {
	/** @primaryKey */
	id: string;
	sort?: number | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	/** @required */
	code: string;
	status?: 'active' | 'inactive' | 'expired' | null;
	valid_from?: string | null;
	max_uses?: number | null;
	max_uses_per_user?: number | null;
	min_purchase_amount?: number | null;
	/** @description Only for new signups. */
	is_first_purchase_only?: boolean | null;
	/** @required */
	amount: number;
	title?: string | null;
	description?: string | null;
	/** @required */
	type: 'percentage' | 'amount';
	valid_until?: string | null;
	stripe_coupon_id?: string | null;
	usage?: CouponUsage[] | string[];
	applicable_plans?: CouponsSubscriptionPlan[] | string[];
}

export interface CouponsSubscriptionPlan {
	/** @primaryKey */
	id: number;
	coupons_id?: Coupon | string | null;
	subscription_plans_id?: SubscriptionPlan | string | null;
}

export interface CouponUsage {
	/** @primaryKey */
	id: string;
	sort?: number | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	coupon?: Coupon | string | null;
	user?: DirectusUser | string | null;
	organization?: HoaOrganization | string | null;
	used_at?: string | null;
	discount_applied?: number | null;
	subscription_plan?: SubscriptionPlan | string | null;
}

export interface ExternalLedger {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	kind: 'balance' | 'payment';
	unit?: HoaUnit | string | null;
	/** @description As in the file. @required */
	unit_number: string;
	/** @description Billed for the unit on that day. */
	member?: HoaMember | string | null;
	/** @description Balance: as of. Payment: received. @required */
	day: string;
	/** @description Balance: signed, positive is owed. Payment: positive. @required */
	amount: number;
	/** @description Balance rows, when the file has it. */
	past_due?: number | null;
	/** @description Payment rows. */
	method?: string | null;
	reference?: string | null;
	/** @description One uuid per file. @required */
	import_id: string;
	/** @required */
	dedupe_key: string;
	imported_by?: DirectusUser | string | null;
	date_created?: string | null;
}

export interface FinanceFund {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Unique per organization among active funds (checked by the route). At most 80 characters. @required */
	name: string;
	/** @description Exactly one operating fund per organization (checked by the route). @required */
	kind: 'operating' | 'reserve' | 'special_assessment' | 'other';
	/** @description Closed: no new charges, schedules or expenses. */
	status?: 'active' | 'closed';
	/** @description May be negative. */
	opening_balance?: number | null;
	/** @description Rows dated before it are inside the balance. */
	opening_balance_date?: string | null;
	/** @description Owners see this fund's balance, target and transfers (Q1: true by default). */
	owner_visible?: boolean;
	/** @description One owner-facing sentence. */
	purpose?: string | null;
	/** @description Reserve goal or special-assessment total. */
	target_amount?: number | null;
	project?: HoaProject | string | null;
	sort?: number | null;
	closed_at?: string | null;
	closed_by?: DirectusUser | string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	/** @description Class name in your books */
	accounting_class?: string | null;
	/** @description Where this fund's money goes. Written only by the app's server routes. */
	payout_account?: PayoutAccount | string | null;
	/** @description Empty: the default pay-to account. */
	pay_to?: PayToAccount | string | null;
	/** @description Holds structural-integrity reserve money (718.112(2)(g)). */
	sirs?: boolean;
	/** @description The board chose that this reserve shares Operating's bank account. */
	shares_operating_account?: boolean;
	/** @description { sent_on, how } */
	assessment_notice?: Record<string, any> | null;
	/** @description { kind: "return" | "credit", cents, meeting, decided_on, by, at } */
	close_out?: Record<string, any> | null;
}

export interface FundTransfer {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	from_fund: FinanceFund | string;
	/** @description Different from from_fund, same organization (checked by the route). @required */
	to_fund: FinanceFund | string;
	/** @description Greater than zero. @required */
	amount: number;
	/** @description Set when done. */
	date?: string | null;
	/** @required */
	reason: string;
	/** @required */
	status: 'proposed' | 'approved' | 'rejected' | 'done' | 'void';
	approval?: MoneyApproval | string | null;
	/** @description Bank reference when done. */
	reference?: string | null;
	proposed_by?: DirectusUser | string | null;
	done_by?: DirectusUser | string | null;
	date_created?: string | null;
	date_updated?: string | null;
	/** @description bank_pair: proposed from a pair of bank feed rows. */
	source?: 'manual' | 'bank_pair';
	from_account?: BankAccount | string | null;
	to_account?: BankAccount | string | null;
	/** @description fund_move: money changes funds. bank_move: a fund's own money changes banks, and no fund balance changes. */
	kind?: 'fund_move' | 'bank_move';
	/** @description { meeting, held_on, result, document } */
	vote?: Record<string, any> | null;
	/** @description A loan between funds. */
	is_loan?: boolean;
	/** @description Required when the transfer is a loan (checked by the route). */
	repay_by?: string | null;
	/** @description The loan this transfer pays back. */
	repays?: FundTransfer | string | null;
	/** @description Who made the row. Null is from before the QuickBooks link. */
	origin?: 'app' | 'quickbooks' | null;
	/** @description QuickBooks company id, once written. */
	qbo_realm?: string | null;
	/** @description QuickBooks entity id, once written. */
	qbo_id?: string | null;
}

export interface HoaAcknowledgment {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	announcement: HoaAnnouncement | string;
	/** @required */
	member: HoaMember | string;
	/** @required */
	acknowledged_at: string;
	/** @required */
	method: 'swipe' | 'button';
	/** @description <announcement>:<member>. Unique: one acknowledgment per member per notice. @required */
	ack_key: string;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface HoaActivity {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description The acting member. */
	member?: HoaMember | string | null;
	/** @description The auth identity. */
	user?: DirectusUser | string | null;
	/** @required */
	event_type: 'page_view' | 'download' | 'doc_view' | 'session_start' | 'login' | 'logout' | 'payment' | 'request' | 'profile_update' | 'upload' | 'search' | 'responsibility' | 'board_term';
	path?: string | null;
	target_collection?: string | null;
	target_id?: string | null;
	label?: string | null;
	metadata?: Record<string, any> | null;
	session_id?: string | null;
	ip?: string | null;
	user_agent?: string | null;
	date_created?: string | null;
}

export interface HoaAmenity {
	/** @primaryKey */
	id: string;
	status?: 'published' | 'draft' | 'archived';
	sort?: number | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	title?: string | null;
	icon?: string | null;
	description?: string | null;
	image?: DirectusFile | string | null;
	organization?: HoaOrganization | string | null;
}

export interface HoaAnnouncement {
	/** @primaryKey */
	id: string;
	status?: 'published' | 'draft' | 'archived';
	sort?: number | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	title?: string | null;
	content?: string | null;
	announcement_type?: 'general' | 'urgent' | 'maintenance' | 'event' | 'reminder' | null;
	publish_date?: string | null;
	expiry_date?: string | null;
	target_audience?: 'all' | 'owners' | 'tenants' | `board members` | null;
	organization?: HoaOrganization | string | null;
	is_pinned?: boolean | null;
	/** @description Optional CTA button label shown on the announcement. */
	button_text?: string | null;
	/** @description CTA button destination — an internal path (/docs) or a full URL. */
	button_link?: string | null;
	/** @description Open the CTA link in a new tab even if it looks internal. */
	external_link?: boolean | null;
	/** @description Surface this announcement as a toast for members. Off = sheet/feed only. */
	show_toast?: boolean | null;
	/** @description Members must confirm they have seen this notice. */
	requires_acknowledgment?: boolean;
	/** @description Acknowledge by this date (reminders key off it). */
	ack_due?: string | null;
}

export interface HoaAreaGrant {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description A key of HELPER_AREA_KEYS (core/shared/roles/area-grants.ts). Checked by the route. @required */
	area: 'documents' | 'feedback' | 'projects' | 'responsibilities';
	/** @description A member of this community (a helper). Exactly one of member / team. */
	member?: HoaMember | string | null;
	/** @description A team of this community (a committee). Exactly one of member / team. */
	team?: HoaTeam | string | null;
	/** @required */
	starts_at: string;
	/** @description Null while the grant is open. Exclusive: the grant stops at this instant. */
	ends_at?: string | null;
	/** @description The admin who opened the row */
	granted_by?: DirectusUser | string | null;
	/** @description The admin who ended it */
	ended_by?: DirectusUser | string | null;
	end_reason?: 'revoked' | 'transition' | null;
	/** @description Frozen by the server when the row ends, so a departed holder still reads correctly. */
	holder_name?: string | null;
	date_created?: string | null;
	user_created?: DirectusUser | string | null;
}

export interface HoaBoardApproval {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description The decision it follows. Empty when an idea went straight to the board. */
	decision?: HoaPoll | string | null;
	/** @description The idea, when there is one. */
	idea?: HoaIdea | string | null;
	/** @description The chosen option's key, frozen with its label and cost so the record reads the same if the decision is deleted. */
	option_id?: string | null;
	option_label?: string | null;
	option_cost?: number | null;
	/** @description The words voted on. @required */
	motion: string;
	/** @description How it is to be approved. */
	method?: 'sign_off' | 'board_vote' | 'meeting_vote';
	/** @description The meeting it is on, or was ratified at. */
	meeting?: HoaMeeting | string | null;
	status?: 'pending' | 'passed' | 'failed' | 'tabled';
	/** @description Meeting votes; optional elsewhere. */
	moved_by?: HoaMember | string | null;
	/** @description Meeting votes; optional elsewhere. */
	seconded_by?: HoaMember | string | null;
	/** @description Kept by the vote route. */
	yes?: number;
	/** @description Kept by the vote route. */
	no?: number;
	/** @description Kept by the vote route. */
	abstain?: number;
	decided_at?: string | null;
	/** @description Who closed the vote or signed off. */
	decided_by?: DirectusUser | string | null;
	/** @description Required on failed and tabled. At most 1000 characters. Checked by the route. */
	note?: string | null;
	/** @description The project it started. */
	project?: HoaProject | string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface HoaBoardApprovalVote {
	/** @primaryKey */
	id: string;
	/** @required */
	approval: HoaBoardApproval | string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Who voted. Empty once the member is deleted; the vote stays counted. */
	member?: HoaMember | string | null;
	/** @required */
	vote: 'yes' | 'no' | 'abstain';
	date_updated?: string | null;
}

export interface HoaBoardMember {
	/** @primaryKey */
	id: string;
	status?: 'published' | 'draft' | 'archived';
	sort?: number | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	hoa_member?: HoaMember | string | null;
	term_start?: string | null;
	term_end?: string | null;
	title?: 'president' | 'vice_president' | 'secretary' | 'treasurer' | 'director' | null;
	icon?: string | null;
	message?: string | null;
	/** @description Set by End term or Change office. Null while the term runs. */
	end_reason?: 'term_ended' | 'resigned' | 'removed' | 'changed_office' | null;
	/** @description Frozen when the term is ended: deleting a member sets hoa_member to null. */
	holder_name?: string | null;
}

export interface HoaChannelMember {
	/** @primaryKey */
	id: string;
	/** @required */
	channel: HoaChannel | string;
	/** @required */
	user: DirectusUser | string;
	/** @description Optional reference to hoa_members for member invitations */
	hoa_member?: HoaMember | string | null;
	/** @description Channel-specific role */
	role?: 'admin' | 'member' | 'guest' | null;
	invited_by?: DirectusUser | string | null;
	/** @description Last time user read messages in this channel */
	last_read_at?: string | null;
	/** @description Whether to send notifications for this channel */
	notifications_enabled?: boolean | null;
	date_created?: string | null;
	/** @description Presence heartbeat (≤90 s old = has the channel open). Server-written. */
	present_at?: string | null;
	/** @description This row's channel when its person's membership in the channel's community posts there (posts_in), else null. Written only by /api/internal/sync-admin-scope and the channel routes; chat message and mention creates are scoped with it. */
	posts_to?: string | null;
}

export interface HoaChannelMention {
	/** @primaryKey */
	id: string;
	/** @required */
	message: HoaChannelMessage | string;
	/** @required */
	mentioned_user: DirectusUser | string;
	/** @required */
	mentioned_by: DirectusUser | string;
	/** @required */
	channel: HoaChannel | string;
	/** @description Whether the mention has been read */
	is_read?: boolean | null;
	date_created?: string | null;
}

export interface HoaChannelMessage {
	/** @primaryKey */
	id: string;
	status?: 'published' | 'draft' | 'deleted' | null;
	/** @description Message content (HTML with mentions) @required */
	content: string;
	/** @required */
	channel: HoaChannel | string;
	/** @description Parent message for threaded replies */
	parent_message?: HoaChannelMessage | string | null;
	/** @description Whether message has been edited */
	is_edited?: boolean | null;
	/** @description Array of file IDs attached to the message */
	attachments?: Record<string, any> | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	/** @description When the message was last edited. */
	edited_at?: string | null;
}

export interface HoaChannelModerationLog {
	/** @primaryKey */
	id: string;
	organization?: HoaOrganization | string | null;
	channel?: HoaChannel | string | null;
	/** @description Who took the action (or the reporter). */
	moderator?: DirectusUser | string | null;
	action?: 'hide' | 'remove' | 'report' | 'edit' | null;
	reason?: string | null;
	/** @description Plain message uuid — survives a hard delete of the message. */
	message_id?: string | null;
	/** @description Snapshot of the message author. */
	message_author?: DirectusUser | string | null;
	/** @description Stripped-HTML snapshot of the message content. */
	message_snippet?: string | null;
	date_created?: string | null;
}

export interface HoaChannel {
	/** @primaryKey */
	id: string;
	status?: 'published' | 'draft' | 'archived' | 'deleted' | null;
	sort?: number | null;
	/** @description Channel name (e.g., general, announcements) @required */
	name: string;
	/** @description URL-friendly identifier @required */
	slug: string;
	/** @description Channel description/purpose */
	description?: string | null;
	/** @description If true, only invited members can see this channel */
	is_private?: boolean | null;
	/** @description If true, all new members automatically join this channel */
	is_default?: boolean | null;
	/** @required */
	organization: HoaOrganization | string;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	/** @description The ticket this channel is the internal discussion thread for. */
	request?: HoaRequest | string | null;
	/** @description Pinned channels float to the top of the sidebar. */
	is_pinned?: boolean | null;
	/** @description Optional: the project this channel discusses. */
	project?: HoaProject | string | null;
	/** @description Optional: the vendor this channel discusses. */
	vendor?: HoaVendor | string | null;
	/** @description Optional folder name. Channels sharing a category group together in the roster sidebar; empty means ungrouped. */
	category?: string | null;
	/** @description A direct message: a private channel with exactly two members. */
	is_dm?: boolean | null;
	/** @description Members enrolled in / invited to this channel. */
	channel_members?: HoaChannelMember[] | string[];
}

export interface HoaCommentReport {
	/** @primaryKey */
	id: string;
	status?: 'open' | 'reviewed' | 'dismissed' | 'actioned' | null;
	/** @required */
	reason: 'vulgar' | 'harassment' | 'spam' | 'off_topic' | 'other';
	/** @description Optional context from the reporter */
	details?: string | null;
	/** @required */
	comment: HoaComment | string;
	reporter?: DirectusUser | string | null;
	/** @description Moderator note on resolution */
	resolution_note?: string | null;
	/** @required */
	organization: HoaOrganization | string;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface HoaComment {
	/** @primaryKey */
	id: string;
	sort?: number | null;
	status?: 'published' | 'draft' | 'deleted' | null;
	/** @description e.g. hoa_announcements, hoa_requests, hoa_documents, hoa_meetings, payment_requests @required */
	target_collection: string;
	/** @description id of the target row (string to tolerate uuid/int pks) @required */
	target_id: string;
	/** @description Parent comment for threaded replies */
	parent_comment?: HoaComment | string | null;
	/** @description HTML with @mentions (TipTap), same as channel messages */
	body?: string | null;
	/** @description Array of file IDs */
	attachments?: Record<string, any> | null;
	/** @description Array of mentioned user IDs */
	mentioned_users?: Record<string, any> | null;
	is_edited?: boolean | null;
	/** @description Board/admin-only note — hidden from members */
	is_internal?: boolean | null;
	/** @description Hidden by a moderator — not shown to members */
	is_hidden?: boolean | null;
	/** @description Why the comment was hidden */
	hidden_reason?: string | null;
	/** @description Moderator who hid the comment */
	hidden_by?: DirectusUser | string | null;
	/** @description Open report count (denormalized) */
	report_count?: number | null;
	/** @required */
	organization: HoaOrganization | string;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	/** @description Decisions: the key of the option a question is about. */
	option_id?: string | null;
}

export interface HoaConnection {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description What the Building access page reads it as. One monthly add-on per category. @required */
	category: 'access_control' | 'cameras' | 'bank_feed' | 'accounting';
	/** @description The adapter (core/server/connections/). One per community and provider (checked by the route). @required */
	provider: 'swiftlane' | 'verkada' | 'demo' | 'plaid' | 'quickbooks' | 'stripe_fc';
	/** @description "Front entrance", shown to admins. At most 80 characters. @required */
	label: string;
	/** @description Failing: a read failed for an auth reason; an admin replaces the credentials. Paused: by an admin or because the add-on was turned off. @required */
	status: 'active' | 'paused' | 'failing';
	/** @description The credentials, sealed (AES-256-GCM). Never read by a route that answers a browser, never exported. @required */
	secret: string;
	/** @description The token's last four characters, so an admin can tell which one is saved. */
	secret_hint?: string | null;
	/** @description Which encryption key sealed the secret: its fingerprint, for finding rows a key rotation must reseal. @required */
	key_version: number;
	/** @description Non-secret choices: which doors or cameras to show, a site id. */
	settings?: Record<string, any> | null;
	/** @description The last read or test that worked. */
	last_ok_at?: string | null;
	/** @description The last failure, in our words (never the provider's response body). */
	last_error?: string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	/** @description Plaid item_id, for the webhook later. */
	external_id?: string | null;
	/** @description Plaid institution_id, for duplicate checks. */
	institution?: string | null;
	/** @description Plaid transactions sync cursor. Never exported. */
	sync_cursor?: string | null;
	last_synced_at?: string | null;
	/** @description Set while a sync runs, so a second one waits. */
	syncing_since?: string | null;
	/** @description The last sync attempt, whether or not it worked. */
	last_attempt_at?: string | null;
	/** @description When the bank connection expires unless an admin reconnects it. */
	deactivates_on?: string | null;
}

export interface HoaConnectionView {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Null once the connection is deleted; the row stays. */
	connection?: HoaConnection | string | null;
	/** @description Who looked. */
	user?: DirectusUser | string | null;
	/** @description What they opened. @required */
	kind: 'event_list' | 'event_photo' | 'people_list' | 'door_list' | 'camera_list' | 'camera_snapshot' | 'camera_live';
	/** @description The provider's event or camera id, when one item was opened. */
	subject?: string | null;
	date_created?: string | null;
}

export interface HoaDataExport {
	/** @primaryKey */
	id: string;
	/** @description The community whose data this archive contains. @required */
	organization: HoaOrganization | string;
	/** @description The admin who asked for it. Kept even if they later leave. */
	requested_by?: DirectusUser | string | null;
	/** @description queued → running → ready | failed. `expired` once the archive is purged. @required */
	status: 'queued' | 'running' | 'ready' | 'failed' | 'expired';
	/** @description full = verbatim, for the board. shareable = safe to hand an incoming manager. @required */
	tier: 'full' | 'shareable';
	/** @description Whether documents and photos are in the archive, not just the records. */
	include_files?: boolean;
	/** @description The archive. Cleared when the export expires; the row survives. */
	file?: DirectusFile | string | null;
	/** @description Archive size. bigInteger — a files-included export passes 2 GB routinely. */
	size_bytes?: number | null;
	/** @description The manifest.json the worker wrote — row counts per collection, what was withheld. */
	manifest?: Record<string, any> | null;
	/** @description Why a failed export failed. Shown to the admin who requested it. */
	error?: string | null;
	/** @description The worker purges the archive past this and flips status to `expired`. */
	expires_at?: string | null;
	date_started?: string | null;
	date_completed?: string | null;
	date_created?: string | null;
}

export interface HoaDirectorBriefing {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Who asked for this briefing. */
	user?: DirectusUser | string | null;
	scope_type?: 'org' | 'entity' | null;
	/** @description Singular: request | member | project | … */
	entity_type?: string | null;
	entity_id?: string | null;
	/** @description Agenda subject: requests | money | projects | community | vendors | meetings | operations. */
	subject?: string | null;
	/** @description Free-text steer the person typed, if any. */
	topic?: string | null;
	/** @description The plan's shared thread — equals ai_actions.session_id for its steps. */
	plan_id?: string | null;
	/** @description scope::subject::topic — derived by directorBriefingCacheKey(); do not hand-edit. */
	cache_key?: string | null;
	/** @description The briefing prose, TL;DR line already split off. */
	intro?: string | null;
	/** @description TL;DR bullets, in order. */
	points?: Record<string, any> | null;
	/** @description Money-mode snapshot, when the subject was money. */
	money?: Record<string, any> | null;
	/** @description Compact agenda the plan was grounded in. */
	agenda?: Record<string, any> | null;
	/** @description How many steps this plan proposed. */
	step_count?: number | null;
	date_created?: string | null;
}

export interface HoaDirectorMinute {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Who recorded these minutes. */
	author?: DirectusUser | string | null;
	scope_type?: 'org' | 'entity' | null;
	/** @description Singular: request | member | project | … */
	entity_type?: string | null;
	entity_id?: string | null;
	/** @description Agenda subject: requests | money | projects | community | vendors | meetings | operations. */
	subject?: string | null;
	/** @description Free-text steer the person typed, if any. */
	topic?: string | null;
	/** @description The plan's shared thread — equals ai_actions.session_id for its steps. */
	plan_id?: string | null;
	session?: HoaDirectorSession | string | null;
	title?: string | null;
	/** @description One-paragraph recap. */
	summary?: string | null;
	/** @description The briefing as it stood when the meeting ended. */
	intro?: string | null;
	/** @description TL;DR bullets. */
	points?: Record<string, any> | null;
	money?: Record<string, any> | null;
	/** @description Each proposed step and how it was decided. */
	steps?: Record<string, any> | null;
	/** @description Action items captured in the room. */
	captured?: Record<string, any> | null;
	/** @description The shared question thread. */
	qa?: Record<string, any> | null;
	/** @description { done, skipped, failed, open, total, captured } */
	stats?: Record<string, any> | null;
	/** @required */
	status: 'recorded' | 'shared';
	date_created?: string | null;
}

export interface HoaDirectorSession {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Who convened the meeting. */
	host?: DirectusUser | string | null;
	/** @description Whose screen everyone is following. */
	presenter?: DirectusUser | string | null;
	scope_type?: 'org' | 'entity' | null;
	/** @description Singular: request | member | project | … */
	entity_type?: string | null;
	entity_id?: string | null;
	/** @description Agenda subject: requests | money | projects | community | vendors | meetings | operations. */
	subject?: string | null;
	/** @description Free-text steer the person typed, if any. */
	topic?: string | null;
	/** @description The plan's shared thread — equals ai_actions.session_id for its steps. */
	plan_id?: string | null;
	/** @description What this meeting is called. */
	title?: string | null;
	/** @required */
	status: 'live' | 'ended';
	/** @description Which step the presenter is on. */
	current_slide?: number | null;
	/** @description Bumped on every step decision — the signal to re-fetch ai_actions. */
	revision?: number;
	/** @description What caused the last revision bump. */
	last_activity?: Record<string, any> | null;
	/** @description [{ userId, name, role, status, lastSeen }] */
	attendees?: Record<string, any> | null;
	/** @description Attendees follow along but cannot decide steps. */
	view_only?: boolean | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface HoaDocumentCategory {
	/** @primaryKey */
	id: string;
	status?: 'published' | 'draft' | 'archived';
	sort?: number | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	name?: string | null;
	slug?: string | null;
	description?: string | null;
	icon?: string | null;
	sort_by_date?: boolean | null;
	organization?: HoaOrganization | string | null;
}

export interface HoaDocument {
	/** @primaryKey */
	id: string;
	status?: 'published' | 'draft' | 'archived';
	sort?: number | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	title?: string | null;
	file?: DirectusFile | string | null;
	organization?: HoaOrganization | string | null;
	date_published?: string | null;
	folder?: DirectusFolder | string | null;
	document_category?: HoaDocumentCategory | string | null;
}

export interface HoaEmailActivity {
	/** @primaryKey */
	id: string;
	user_created?: string | null;
	date_created?: string | null;
	/** @required */
	event: 'processed' | 'dropped' | 'delivered' | 'deferred' | 'bounce' | 'open' | 'click' | 'spam_report' | 'unsubscribe' | 'group_unsubscribe' | 'group_resubscribe';
	/** @description Email address this event relates to */
	email?: string | null;
	/** @description SendGrid message ID for correlation */
	sg_message_id?: string | null;
	/** @description URL that was clicked (for click events) */
	clicked_url?: string | null;
	user_agent?: string | null;
	ip?: string | null;
	/** @description Bounce/drop reason */
	reason?: string | null;
	/** @description Raw event timestamp from SendGrid (Unix timestamp) */
	event_timestamp?: number | null;
	email_recipient?: HoaEmailRecipient | string | null;
	member?: HoaMember | string | null;
	organization?: HoaOrganization | string | null;
	/** @description The hoa_emails record this activity event belongs to (from the email_id custom_arg). */
	email_record?: HoaEmail | string | null;
	/** @description SendGrid's bounce type: bounce (permanent) or blocked (refused). Auto-pause counts permanent ones. */
	bounce_type?: string | null;
}

export interface HoaEmailPartial {
	/** @primaryKey */
	id: string;
	/** @required */
	name: string;
	slug?: string | null;
	type?: 'header' | 'footer' | 'web_version_bar' | null;
	description?: string | null;
	mjml_source?: string | null;
	variables_schema?: Record<string, any> | null;
	instance_variables?: Record<string, any> | null;
	is_default?: boolean | null;
	/** @description Null = a platform/system row shared by all orgs. */
	organization?: HoaOrganization | string | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface HoaEmailRecipient {
	/** @primaryKey */
	id: string;
	sort?: number | null;
	user_created?: string | null;
	date_created?: string | null;
	/** @description Email address at time of sending */
	recipient_email?: string | null;
	/** @description Recipient name at time of sending */
	recipient_name?: string | null;
	/** @description The send queue's state: queued → claimed → sent | failed | suppressed | unknown. Delivery events live in delivery_status. */
	status?: 'queued' | 'claimed' | 'sent' | 'failed' | 'suppressed' | 'unknown' | 'pending' | 'delivered' | 'bounced' | null;
	sent_at?: string | null;
	/** @description Error message if delivery failed */
	error_message?: string | null;
	/** @description SendGrid message ID for tracking */
	sg_message_id?: string | null;
	email?: HoaEmail | string | null;
	/** @description The hoa_member this recipient row belongs to. */
	member?: HoaMember | string | null;
	/** @description member: one personalised message to one member. copy: a standalone CC/BCC copy of a large send (no member). */
	kind?: 'member' | 'copy' | null;
	/** @description Which occurrence of the email this row belongs to (m:<enqueue time> or s:<scheduled time>). */
	run_key?: string | null;
	/** @description Send order within the occurrence. */
	position?: number | null;
	/** @description email:run_key:m:member or email:run_key:a:address — unique, so nobody is queued twice for one occurrence. */
	dedupe_key?: string | null;
	/** @description The sending run's token while the row is claimed. */
	claim?: string | null;
	/** @description When a run claimed the row. */
	claimed_at?: string | null;
	/** @description The merge values at enqueue (name, unit, balance…). Admin-only: non-admin policies cannot read it. */
	member_fields?: Record<string, any> | null;
	/** @description { cc, bcc } carried on this message (small sends only). */
	copies?: Record<string, any> | null;
	/** @description Why the row was held back. */
	suppressed_reason?: 'bounced' | 'opted_out' | 'bounced_mid_send' | 'opted_out_mid_send' | 'private' | null;
	/** @description SendGrid's delivery event for this message (the webhook writes it). */
	delivery_status?: 'delivered' | 'bounced' | null;
}

export interface HoaEmail {
	/** @primaryKey */
	id: string;
	status?: 'draft' | 'scheduled' | 'sending' | 'sent' | 'failed' | 'paused' | null;
	sort?: number | null;
	user_created?: string | null;
	date_created?: string | null;
	user_updated?: string | null;
	date_updated?: string | null;
	/** @description Email subject line @required */
	subject: string;
	/** @description Email body content (HTML supported) @required */
	content: string;
	/** @description Type of email for categorization @required */
	email_type: 'basic' | 'alert' | 'newsletter' | 'announcement' | 'reminder' | 'notice';
	/** @description When to send the email (leave empty for immediate send) */
	scheduled_at?: string | null;
	/** @description When the email was actually sent */
	sent_at?: string | null;
	/** @description Greeting template with {{first_name}} placeholder (e.g., 'Hello {{first_name}},') */
	greeting?: string | null;
	/** @description Custom salutation for footer (e.g., 'Warm regards', 'Best wishes') */
	salutation?: string | null;
	/** @description Whether to include board members in footer */
	include_board_footer?: boolean | null;
	/** @description Total recipients count */
	recipient_count?: number | null;
	/** @description Delivered count */
	delivered_count?: number | null;
	/** @description Failed delivery count */
	failed_count?: number | null;
	/** @required */
	organization: HoaOrganization | string;
	urgent?: boolean | null;
	subtitle?: string | null;
	/** @description Template this email was created from (optional) */
	template?: HoaEmailTemplate | string | null;
	/** @description Who a scheduled email is sent to */
	recipient_filter?: 'all' | 'owners' | 'tenants' | 'custom' | null;
	/** @description Array of hoa_members ids (used when recipient_filter = custom) */
	recipient_ids?: Record<string, any> | null;
	/** @description Repeat cadence for a scheduled email */
	recurrence_rule?: 'none' | 'weekly' | 'monthly' | 'daily' | 'biweekly' | 'monthly_nth_weekday' | 'monthly_last_weekday' | 'quarterly' | 'annual' | null;
	/** @description Last successful send */
	last_run_at?: string | null;
	/** @description Next scheduled run (recurring) */
	next_run_at?: string | null;
	/** @description How `content` should be interpreted by the renderer */
	content_mode?: 'visual' | 'mjml' | null;
	/** @description Pretty URL slug for the public web view (/{org}/announcements/email/{web_slug}). Auto-derived from the subject; falls back to the id. */
	web_slug?: string | null;
	/** @description Optional override of the org's default header line for this send. */
	header_text?: string | null;
	/** @description Optional override of the org's default footer building photo for this send. */
	footer_image?: DirectusFile | string | null;
	/** @description CC recipients — emails and/or group tokens (@board, @property_manager) */
	cc?: string[] | null;
	/** @description BCC recipients — emails and/or group tokens (@board, @property_manager) */
	bcc?: string[] | null;
	/** @description Public emails appear in the community feed for every member. Private ones are only visible to the people they were sent to. */
	visibility?: 'public' | 'private' | null;
	/** @description essential: dues, meetings, governance — cannot be unsubscribed. community: newsletters, announcements — members can opt out. A newsletter is always community. */
	email_class?: 'essential' | 'community' | null;
	/** @description People this occurrence will be sent to (members + CC/BCC copies, not held back). Empty while getting ready. */
	total_recipients?: number | null;
	/** @description Accepted by SendGrid — derived from the recipient rows. */
	total_sent?: number | null;
	/** @description Refused or unrenderable — derived from the recipient rows. */
	total_failed?: number | null;
	/** @description Held back (bounced or opted out) — derived from the recipient rows. */
	total_suppressed?: number | null;
	/** @description Its run stopped mid-send; may or may not have gone. Never resent automatically. */
	total_unknown?: number | null;
	/** @description The occurrence in flight (or last sent). */
	send_run_key?: string | null;
	/** @description When this occurrence was queued. */
	send_started_at?: string | null;
	/** @description When this occurrence finished. */
	send_finished_at?: string | null;
	/** @description The first 20 failures of the occurrence, as "address: reason". */
	send_errors?: Record<string, any> | null;
	/** @description What stopped the last run before it sent anything; cleared by the next chunk that sends. */
	send_last_error?: string | null;
	/** @description IANA time zone the repeat follows (the composer's). UTC when empty. */
	recurrence_timezone?: string | null;
	/** @description The block builder's canvas, so the email reopens as blocks. Written by the composer; the email that is sent is `content`. */
	builder_canvas?: Record<string, any> | null;
	/** @description Email recipients and their delivery status */
	recipients?: HoaEmailRecipient[] | string[];
	attachments?: HoaEmailsFile[] | string[];
}

export interface HoaEmailSendLease {
	/** @primaryKey */
	id: string;
	/** @description The email this lease locks. Unique. */
	email?: HoaEmail | string;
	/** @description The holding run's UUID. */
	token?: string;
	purpose?: 'prepare' | 'send' | null;
	worker?: 'inline' | 'cron' | 'manual' | null;
	/** @description A lease older than 3 minutes belongs to a dead run and may be broken. */
	started_at?: string;
}

export interface HoaEmailsFile {
	/** @primaryKey */
	id: number;
	hoa_emails_id?: HoaEmail | string | null;
	directus_files_id?: DirectusFile | string | null;
}

export interface HoaEmailTemplate {
	/** @primaryKey */
	id: string;
	status?: 'published' | 'draft' | 'archived' | null;
	sort?: number | null;
	/** @description Template name shown in the picker @required */
	name: string;
	/** @description Which email type this template seeds */
	email_type?: 'basic' | 'alert' | 'newsletter' | 'announcement' | 'reminder' | 'notice' | null;
	/** @description Short description shown in the template library */
	description?: string | null;
	/** @description Default subject (merge fields like {{first_name}} allowed) */
	subject?: string | null;
	/** @description How `content` should be interpreted by the renderer */
	content_mode?: 'visual' | 'mjml' | null;
	/** @description Default board-footer toggle */
	include_board_footer?: boolean | null;
	/** @description Template body (HTML, or raw MJML when content_mode = mjml) */
	content?: string | null;
	/** @description Default greeting, e.g. Hello {{first_name}}, */
	greeting?: string | null;
	/** @description Default closing salutation */
	salutation?: string | null;
	/** @description Owning organization (leave empty for a global template) */
	organization?: HoaOrganization | string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	/** @description The block builder's canvas, so the email reopens as blocks. Written by the composer; the email that is sent is `content`. */
	builder_canvas?: Record<string, any> | null;
}

export interface HoaFinancialReport {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Defaults from type and period. At most 160 characters. @required */
	title: string;
	/** @required */
	report_type: 'balance_sheet' | 'income_statement' | 'budget' | 'budget_vs_actual' | 'reserve_study' | 'audit' | 'tax_return' | 'bank_statement' | 'other';
	/** @description Null for a point-in-time report such as a balance sheet. */
	period_start?: string | null;
	/** @required */
	period_end: string;
	/** @description The year the fiscal year ends in. Written by the route from period_end and the organization's start month. @required */
	fiscal_year: number;
	/** @description Marked record-financial-report, in records/financial-reports. @required */
	file: DirectusFile | string;
	/** @description Labels "from your bookkeeper". */
	source?: 'manager' | 'bookkeeper' | 'board' | 'bank';
	/** @description Withdrawn stays on record; only drafts delete. */
	status?: 'draft' | 'published' | 'withdrawn';
	/** @description Owners: every member. Board: board seats, admins and managers with the documents grant. */
	audience?: 'owners' | 'board';
	/** @description A reserve study's fund; shown only at Track. */
	fund?: FinanceFund | string | null;
	notes?: string | null;
	published_at?: string | null;
	published_by?: DirectusUser | string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface HoaForm {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	title: string;
	description?: string | null;
	/** @description The document to read and sign. */
	document?: DirectusFile | string | null;
	/** @required */
	audience: 'owners' | 'tenants' | 'board' | 'all';
	/** @description Sign by this date (reminders key off it). */
	due_date?: string | null;
	/** @required */
	status: 'draft' | 'open' | 'closed';
	/** @description Set when the form is opened; reminders count days from here. */
	sent_at?: string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface HoaFormSignature {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	form: HoaForm | string;
	/** @required */
	member: HoaMember | string;
	/** @required */
	signed_at: string;
	/** @description The name the person typed as their signature. @required */
	signed_name: string;
	/** @description Audit trail, set by the server. */
	ip?: string | null;
	/** @description Audit trail, set by the server. */
	user_agent?: string | null;
	/** @description Optional signed copy. */
	signed_file?: DirectusFile | string | null;
	/** @description <form>:<member>. Unique: one signature per member per form. @required */
	sign_key: string;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface HoaGovernance {
	/** @primaryKey */
	id: string;
	status?: 'published' | 'draft' | 'archived' | null;
	category?: 'bylaw' | 'rule' | 'ccr' | 'policy' | 'guideline' | null;
	/** @required */
	title: string;
	/** @description e.g. "4.2.1" (sortable) */
	section_number?: string | null;
	effective_date?: string | null;
	/** @description Short plain-text blurb (powers search snippets) */
	summary?: string | null;
	/** @description The rule body */
	content?: string | null;
	/** @description Keyword list */
	tags?: string[] | null;
	/** @description Parent section */
	parent?: HoaGovernance | string | null;
	/** @required */
	organization: HoaOrganization | string;
	sort?: number | null;
	date_created?: string | null;
	user_created?: DirectusUser | string | null;
	date_updated?: string | null;
	user_updated?: DirectusUser | string | null;
}

export interface HoaGoverningAuditLog {
	/** @primaryKey */
	id: string;
	occurred_at?: string | null;
	/** @description text_edit | flag_status | publish | review_state | … A string: later phases add values. */
	action?: string | null;
	organization?: HoaOrganization | string | null;
	/** @description SET NULL on delete: the row outlives the account. */
	actor_user?: DirectusUser | string | null;
	/** @description Denormalized on purpose. */
	actor_name?: string | null;
	actor_email?: string | null;
	document?: HoaGoverningDocument | string | null;
	provision?: HoaGoverningProvision | string | null;
	flag?: HoaStatuteFlag | string | null;
	summary?: string | null;
	reason?: string | null;
	before?: Record<string, any> | null;
	after?: Record<string, any> | null;
}

export interface HoaGoverningDocument {
	/** @primaryKey */
	id: string;
	organization?: HoaOrganization | string | null;
	/** @description Stable key from an import (e.g. bylaws:3.5). Matched on re-import so nothing is duplicated. */
	source_key?: string | null;
	sort?: number | null;
	title?: string | null;
	kind?: 'declaration' | 'articles' | 'bylaws' | 'amendment' | 'rules' | 'prospectus' | 'other';
	/** @description e.g. "By-Law", "Decl.", "Art." */
	citation_prefix?: string | null;
	executed_on?: string | null;
	recorded_on?: string | null;
	/** @description Official Records book */
	or_book?: string | null;
	or_page_start?: number | null;
	or_page_end?: number | null;
	clerk_file_no?: string | null;
	county?: string | null;
	/** @description The document this one amends, if any. */
	amends?: HoaGoverningDocument | string | null;
	status?: 'draft' | 'in_review' | 'published' | 'superseded';
	/** @description Markdown. Lets a reader tell an original error from an import error. */
	transcriber_notes?: string | null;
	/** @description The full transcription as imported, verbatim. Never searched; provisions are. */
	transcription?: string | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface HoaGoverningPage {
	/** @primaryKey */
	id: string;
	organization?: HoaOrganization | string | null;
	source?: HoaGoverningSource | string | null;
	page_number?: number | null;
	image?: DirectusFile | string | null;
	text?: string | null;
	/** @description text_layer or ocr */
	extraction?: string | null;
}

export interface HoaGoverningProvisionLink {
	/** @primaryKey */
	id: string;
	organization?: HoaOrganization | string | null;
	from_provision?: HoaGoverningProvision | string | null;
	to_provision?: HoaGoverningProvision | string | null;
	type?: 'amends' | 'replaces' | 'adds_to' | 'conflicts_with';
	note?: string | null;
}

export interface HoaGoverningProvision {
	/** @primaryKey */
	id: string;
	organization?: HoaOrganization | string | null;
	document?: HoaGoverningDocument | string | null;
	parent?: HoaGoverningProvision | string | null;
	/** @description Stable key from an import (e.g. bylaws:3.5). Matched on re-import so nothing is duplicated. */
	source_key?: string | null;
	sort?: number | null;
	/** @description Normalized, e.g. "By-Law 3.5". */
	citation?: string | null;
	/** @description As printed, e.g. ".5". */
	original_label?: string | null;
	heading?: string | null;
	/** @description VERBATIM. Never corrected, reflowed or summarized. Original typos stay. */
	text?: string | null;
	text_format?: 'markdown';
	or_page_start?: number | null;
	or_page_end?: number | null;
	review_state?: 'ocr_draft' | 'reviewed' | 'verified';
	reviewed_by?: DirectusUser | string | null;
	reviewed_at?: string | null;
	block_type?: 'text' | 'execution' | 'exhibit' | 'drawing';
	/** @description A handwritten or doubtful reading. */
	uncertain?: boolean | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface HoaGoverningSource {
	/** @primaryKey */
	id: string;
	organization?: HoaOrganization | string | null;
	document?: HoaGoverningDocument | string | null;
	file?: DirectusFile | string | null;
	is_recorded_copy?: boolean | null;
	/** @description The copy the published text was taken from. */
	is_authoritative?: boolean | null;
	notes?: string | null;
	page_count?: number | null;
	date_created?: string | null;
}

export interface HoaIdeaCategory {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Unique in the community, case ignored. Checked by the route. @required */
	label: string;
	sort?: number | null;
	/** @description No longer offered for new ideas; ideas that have it keep it. A category in use is archived, never deleted. */
	archived?: boolean;
	date_created?: string | null;
}

export interface HoaIdeaEvent {
	/** @primaryKey */
	id: string;
	/** @required */
	idea: HoaIdea | string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Empty on the row that records the idea's creation. */
	from_status?: 'submitted' | 'under_review' | 'voting' | 'approved' | 'declined' | 'done' | null;
	/** @required */
	to_status: 'submitted' | 'under_review' | 'voting' | 'approved' | 'declined' | 'done';
	/** @description The note given with the change, if any. */
	note?: string | null;
	/** @description Who made the change. Empty when the decision opening made it on its own. */
	actor?: DirectusUser | string | null;
	/** @required */
	at: string;
}

export interface HoaIdeaReport {
	/** @primaryKey */
	id: string;
	/** @required */
	idea: HoaIdea | string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Who reported it. */
	reporter?: DirectusUser | string | null;
	/** @required */
	reason: 'spam' | 'offensive' | 'personal' | 'duplicate' | 'other';
	/** @description At most 1 000 characters. Checked by the route. */
	details?: string | null;
	/** @description Dismissed: the idea stays. Actioned: the idea was hidden. */
	status?: 'open' | 'dismissed' | 'actioned';
	/** @description Why it was dismissed or actioned. */
	resolution_note?: string | null;
	/** @description Who dismissed or actioned it. */
	resolved_by?: DirectusUser | string | null;
	resolved_at?: string | null;
	date_created?: string | null;
}

export interface HoaIdea {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	title: string;
	/** @description Plain text with line breaks, at most 5 000 characters. Checked by the route. @required */
	body: string;
	/** @description The community's category. Empty shows as Other. */
	category?: HoaIdeaCategory | string | null;
	/** @description Changed by the status route (core/shared/ideas/status.ts); voting is set when the linked decision opens. */
	status?: 'submitted' | 'under_review' | 'voting' | 'approved' | 'declined' | 'done';
	/** @description The board's words on the latest status change. Required on declined. At most 1 000 characters. */
	status_note?: string | null;
	status_changed_at?: string | null;
	/** @description Hide the author from other members. Whoever runs ideas still sees the name. */
	is_anonymous?: boolean;
	/** @description Hidden by a moderator: absent for members, kept for the author and whoever runs ideas. */
	is_hidden?: boolean;
	hidden_reason?: string | null;
	/** @description The decision it was put to. */
	decision?: HoaPoll | string | null;
	/** @description The project it started. */
	project?: HoaProject | string | null;
	/** @description Kept by the support route, so a list never reads every support row. */
	support_count?: number;
	/** @description Kept by the comment routes. */
	comment_count?: number;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	/** @description Images, at most 4. Record files: served through the asset proxy, never publicly. */
	images?: HoaIdeasImage[] | string[];
}

export interface HoaIdeasImage {
	/** @primaryKey */
	id: string;
	hoa_ideas_id?: HoaIdea | string;
	directus_files_id?: DirectusFile | string;
	sort?: number | null;
}

export interface HoaIdeaSupport {
	/** @primaryKey */
	id: string;
	/** @required */
	idea: HoaIdea | string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	member: HoaMember | string;
	/** @description The member's account when they supported. Set by the route, not stamped. */
	user?: DirectusUser | string | null;
	date_created?: string | null;
}

export interface HoaInvitation {
	/** @primaryKey */
	id: string;
	sort?: number | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	email?: string | null;
	organization?: HoaOrganization | string | null;
	invited_by?: DirectusUser | string | null;
	role?: DirectusRole | string | null;
	token?: string | null;
	invitation_status?: 'pending' | 'accepted' | 'expired' | `canceled ` | null;
	/** @required */
	expires_at: string;
	accepted_at?: string | null;
	/** @description Property-manager grants chosen at invite time, copied onto the member row on acceptance. Null for non-manager invitations. */
	manager_permissions?: Record<string, any> | null;
	/** @description Residency the invitee is being invited as. Copied to hoa_members.member_type on accept; null falls back to owner there. */
	member_type?: 'owner' | 'tenant' | null;
	/** @description The unit this person is being invited to. Used to create their hoa_member_units link on accept. Optional — an invitation with no unit still works. */
	unit?: HoaUnit | string | null;
}

export interface HoaJoinRequest {
	/** @primaryKey */
	id: string;
	date_created?: string | null;
	date_updated?: string | null;
	/** @description Review state of this join request. */
	status?: 'pending' | 'approved' | 'rejected' | null;
	/** @description The user asking to join. @required */
	user: DirectusUser | string;
	/** @description The org they want to join. @required */
	organization: HoaOrganization | string;
	/** @description Unit the applicant says they live in. */
	unit_number?: string | null;
	/** @description Owner or tenant, as claimed by the applicant. */
	member_type?: 'owner' | 'tenant' | null;
	/** @description Optional note from the applicant. */
	message?: string | null;
	/** @description Admin who approved/rejected. */
	processed_by?: DirectusUser | string | null;
	processed_at?: string | null;
	rejection_reason?: string | null;
}

export interface HoaLease {
	/** @primaryKey */
	id: string;
	status?: 'active' | 'expired' | 'terminated' | null;
	/** @required */
	unit: HoaUnit | string;
	/** @description The lessee */
	tenant?: HoaMember | string | null;
	/** @description Landlord / owner (optional) */
	owner?: HoaMember | string | null;
	start_date?: string | null;
	end_date?: string | null;
	rent_amount?: number | null;
	deposit_amount?: number | null;
	/** @description Signed lease PDF */
	document?: DirectusFile | string | null;
	notes?: string | null;
	/** @required */
	organization: HoaOrganization | string;
	sort?: number | null;
	date_created?: string | null;
	user_created?: DirectusUser | string | null;
	date_updated?: string | null;
	user_updated?: DirectusUser | string | null;
}

export interface HoaLoanEntry {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The loan. @required */
	loan: HoaLoan | string;
	/** @description The day. @required */
	date: string;
	/** @description What happened. @required */
	kind: 'draw' | 'payment' | 'early_paydown' | 'added' | 'statement';
	/** @description Principal. */
	principal?: number | null;
	/** @description Interest. */
	interest?: number | null;
	/** @description Fee. */
	fee?: number | null;
	/** @description What the lender says is owed. Statement only. */
	lender_owed?: number | null;
	/** @description Interest paid this year, as printed. Statement only. */
	lender_interest_ytd?: number | null;
	/** @description The feed row it is, after the books start. */
	bank_row?: BankTransaction | string | null;
	/** @description Where the money moved. */
	bank_account?: BankAccount | string | null;
	/** @description The interest spending this entry made. */
	interest_expense?: PaymentExpense | string | null;
	/** @description The fee spending this entry made. */
	fee_expense?: PaymentExpense | string | null;
	/** @description A bill the lender paid straight to a contractor. */
	direct_expense?: PaymentExpense | string | null;
	/** @description A note. */
	note?: string | null;
	/** @description When it was undone. */
	voided_at?: string | null;
	/** @description Who undid it. */
	voided_by?: DirectusUser | string | null;
	/** @description Why it was undone. */
	void_reason?: string | null;
	/** @description A double press makes one entry. */
	client_key?: string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface HoaLoanFile {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The loan. @required */
	loan: HoaLoan | string;
	/** @description The lender statement entry it backs, if any. */
	entry?: HoaLoanEntry | string | null;
	/** @description The private file. @required */
	file: DirectusFile | string;
	/** @description What it is. @required */
	kind: 'agreement' | 'change' | 'statement' | 'schedule' | 'board_vote' | 'other';
	/** @description Its name. */
	title?: string | null;
	/** @description The date on it. */
	dated?: string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface HoaLoan {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The loan's name. @required */
	title: string;
	/** @description What it paid for. Owners read this. */
	purpose?: string | null;
	/** @description The lender. */
	lender?: HoaVendor | string | null;
	/** @description Last four of the loan number. Never the whole number. */
	loan_mask?: string | null;
	/** @description Whose loan it is. Empty reads as Operating. */
	fund?: FinanceFund | string | null;
	/** @description The most that can be drawn. */
	credit_limit?: number | null;
	/** @description Last day to draw. */
	draw_until?: string | null;
	/** @description Day of closing. @required */
	start_date: string;
	/** @description What the lender said was owed, for a loan older than the records. */
	opening_owed?: number | null;
	/** @description The day of that figure. */
	opening_owed_on?: string | null;
	/** @description The account payments leave from. */
	pay_from?: BankAccount | string | null;
	/** @description Automatic payment is promised. */
	autopay_required?: boolean;
	/** @description The least to keep at the lender. */
	deposit_required?: number | null;
	/** @description Ids of the accounts that count toward it. */
	deposit_accounts?: Record<string, any> | null;
	/** @description How the lender measures it. */
	deposit_note?: string | null;
	/** @description What happens when a promise is broken, in the lender's words. */
	rate_if_broken?: string | null;
	/** @description The rules on paying early. */
	early_note?: string | null;
	/** @description Assessments are promised to the bank. */
	assessments_pledged?: boolean;
	/** @description Owners can see this loan. */
	owner_visible?: boolean;
	/** @description Never deleted once it has entries. */
	status?: 'active' | 'paid_off' | 'removed';
	/** @description A double press makes one loan. */
	client_key?: string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface HoaLoanTerm {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The loan. @required */
	loan: HoaLoan | string;
	/** @description The day these terms begin. @required */
	from_date: string;
	/** @description Yearly percent. @required */
	rate: number;
	/** @description What is paid; none when nothing is due yet. @required */
	pays: 'interest_only' | 'equal' | 'none';
	/** @description The equal payment, as the lender set it. */
	payment?: number | null;
	/** @description First payment under these terms. Its day of the month repeats. */
	first_due?: string | null;
	/** @description Last payment under these terms. */
	last_due?: string | null;
	/** @description A large last payment, when there is one. */
	final_payment?: number | null;
	/** @description How the lender works out interest. */
	day_count?: 'month' | 'actual_360' | 'actual_365';
	/** @description The lender's own list: [{ due, interest, principal }] in cents. */
	schedule?: Record<string, any> | null;
	/** @description Why there is a new row. @required */
	reason: 'start' | 'rate_change' | 'new_stage' | 'early_paydown' | 'other';
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface HoaMailingListMember {
	/** @primaryKey */
	id: string;
	user_created?: string | null;
	date_created?: string | null;
	mailing_list?: HoaMailingList | string | null;
	member?: HoaMember | string | null;
}

export interface HoaMailingList {
	/** @primaryKey */
	id: string;
	status?: 'published' | 'draft' | 'archived' | null;
	sort?: number | null;
	user_created?: string | null;
	date_created?: string | null;
	user_updated?: string | null;
	date_updated?: string | null;
	/** @required */
	name: string;
	description?: string | null;
	/** @description Filter type for auto-populating members */
	filter_type?: 'all' | 'owners' | 'tenants' | 'custom' | null;
	/** @description Custom filter criteria (for custom filter type) */
	filter_criteria?: Record<string, any> | null;
	/** @description Cached member count */
	member_count?: number | null;
	organization?: HoaOrganization | string | null;
	members?: HoaMailingListMember[] | string[];
}

export interface HoaMeetingAttendee {
	/** @primaryKey */
	id: string;
	/** @required */
	meeting: HoaMeeting | string;
	/** @description The person who attended */
	hoa_member?: HoaMember | string | null;
	/** @description The hoa_board_members term active on the meeting date */
	board_term?: HoaBoardMember | string | null;
	/** @description Role/title at the time of the meeting (frozen for history) */
	role_at_meeting?: string | null;
	is_board_member?: boolean | null;
	attendance?: 'present' | 'absent' | 'excused' | 'proxy' | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface HoaMeetingPaper {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	meeting: HoaMeeting | string;
	/** @required */
	kind: 'agenda' | 'minutes';
	/** @description <meeting>:<kind>, one agenda and one set of minutes per meeting */
	paper_key?: string;
	/** @description approved is minutes only @required */
	status: 'draft' | 'posted' | 'approved';
	/** @description The working copy: an array of blocks (core/shared/meetings/paper/blocks.ts) */
	blocks?: Record<string, any> | null;
	/** @description What members see; null until posted */
	posted_blocks?: Record<string, any> | null;
	/** @description First posted */
	posted_at?: string | null;
	/** @description Whoever posted the latest version */
	posted_by?: DirectusUser | string | null;
	/** @description Latest repost; null until reposted */
	revised_at?: string | null;
	/** @description Minutes only */
	approved_at?: string | null;
	/** @description The meeting that approved the minutes */
	approved_at_meeting?: HoaMeeting | string | null;
	/** @description The stored PDF (a later package) */
	pdf_file?: DirectusFile | string | null;
	/** @description The last notification (a later package) */
	sent_at?: string | null;
	sent_count?: number | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface HoaMeetingRsvp {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	meeting: HoaMeeting | string;
	/** @required */
	member: HoaMember | string;
	/** @required */
	response: 'going' | 'maybe' | 'not_going';
	/** @description <meeting>:<member>, one RSVP each */
	rsvp_key?: string;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface HoaMeeting {
	/** @primaryKey */
	id: string;
	sort?: number | null;
	/** @required */
	title: string;
	type?: 'board' | 'annual' | 'special' | 'committee' | null;
	status?: 'scheduled' | 'in_progress' | 'completed' | 'canceled' | null;
	/** @description Date & time the meeting starts */
	meeting_date?: string | null;
	/** @description Optional end date/time */
	end_date?: string | null;
	/** @description Physical location */
	location?: string | null;
	/** @description Video conference / livestream link */
	virtual_url?: string | null;
	/** @description Meeting notice document */
	notice_file?: DirectusFile | string | null;
	/** @description Meeting agenda */
	agenda?: string | null;
	/** @description Meeting minutes (published after the meeting) */
	minutes?: string | null;
	/** @description Link to recording (YouTube, Vimeo, etc.) */
	recording_url?: string | null;
	/** @description Uploaded recording file */
	recording_file?: DirectusFile | string | null;
	/** @description Visible to members when true */
	is_published?: boolean | null;
	target_audience?: 'all' | 'owners' | 'tenants' | 'board_members' | null;
	/** @required */
	organization: HoaOrganization | string;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	/** @description Whether a quorum was present, as recorded in the minutes. Empty: not recorded. */
	quorum?: 'met' | 'not_met' | null;
	/** @description The agenda will not turn up: stop asking for it. */
	agenda_unavailable?: boolean | null;
	/** @description The minutes will not turn up: stop asking for them. */
	minutes_unavailable?: boolean | null;
	presentations?: HoaMeetingsPresentation[] | string[];
	attendees?: HoaMeetingAttendee[] | string[];
	attachments?: HoaMeetingsFile[] | string[];
}

export interface HoaMeetingsFile {
	/** @primaryKey */
	id: string;
	hoa_meetings_id?: HoaMeeting | string | null;
	directus_files_id?: DirectusFile | string | null;
	/** @description What the file is. Empty: read from its name. */
	kind?: 'agenda' | 'minutes' | 'other' | null;
}

export interface HoaMeetingsPresentation {
	/** @primaryKey */
	id: string;
	hoa_meetings_id?: HoaMeeting | string;
	hoa_presentations_id?: HoaPresentation | string;
	sort?: number | null;
}

export interface HoaMemberChangeRequest {
	/** @primaryKey */
	id: string;
	/** @description Review state */
	status?: 'pending' | 'approved' | 'rejected' | 'cancelled' | null;
	/** @description What the resident is changing */
	kind?: 'name' | 'contact' | 'mailing_address' | 'vehicle' | 'pet' | 'lease' | null;
	/** @description Add / update / remove */
	action?: 'create' | 'update' | 'delete' | null;
	/** @description Owning organization (tenant scope) @required */
	organization: HoaOrganization | string;
	/** @description The member this change belongs to @required */
	member: HoaMember | string;
	/** @description User who submitted the request */
	submitted_by?: DirectusUser | string | null;
	/** @description Admin / PM who decided */
	reviewed_by?: DirectusUser | string | null;
	/** @description hoa_members | hoa_vehicles | hoa_pets | hoa_leases */
	target_collection?: string | null;
	/** @description Existing record id (null for new) */
	target_id?: string | null;
	/** @description Proposed field values */
	payload?: Record<string, any> | null;
	/** @description Resident's note to the reviewer */
	note?: string | null;
	/** @description Reviewer's note (esp. on reject) */
	review_note?: string | null;
	reviewed_at?: string | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface HoaMemberRestriction {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description The membership whose posting is paused. Set by the route; kept as null if the membership is deleted. @required */
	member: HoaMember | string;
	/** @description Inclusive: the pause starts at this instant. @required */
	starts_at: string;
	/** @description Null = until lifted. Exclusive: posting resumes at this instant, with no write. */
	ends_at?: string | null;
	/** @description Set when an admin ends it early. */
	lifted_at?: string | null;
	/** @description The admin who lifted it early */
	lifted_by?: DirectusUser | string | null;
	/** @description The admin who paused the member's posting */
	imposed_by?: DirectusUser | string | null;
	/** @description Shown to the member on every page of the community while the pause lasts. @required */
	member_note: string;
	/** @description Admins only. Never shown to the member or written to the ledger. */
	internal_note?: string | null;
	/** @description The member's name, frozen by the server when the row ends. */
	holder_name?: string | null;
	date_created?: string | null;
	user_created?: DirectusUser | string | null;
}

export interface HoaMember {
	/** @primaryKey */
	id: string;
	status?: 'archived' | 'active' | 'inactive' | 'pending';
	sort?: number | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	user?: DirectusUser | string | null;
	organization?: HoaOrganization | string | null;
	role?: DirectusRole | string | null;
	first_name?: string | null;
	last_name?: string | null;
	email?: string | null;
	phone?: string | null;
	member_type?: 'owner' | 'tenant' | null;
	total_payments?: number | null;
	last_payment_date?: string | null;
	last_payment_amount?: number | null;
	payment_status?: 'current' | 'overdue' | 'delinquent' | null;
	outstanding_balance?: number | null;
	company?: string | null;
	/** @description Per-manager grant flags for Property Manager members (inquiries, violations, directory, documents, communications). Enforced app-side + in server routes. */
	manager_permissions?: Record<string, any> | null;
	/** @description Separate mailing address { line1, line2, city, state, zip } (off-site owners). */
	mailing_address?: Record<string, any> | null;
	/** @description Opted out of community email (newsletters, announcements). Essential mail — dues, meetings, governance — still arrives. */
	email_community_opt_out?: boolean | null;
	/** @description When the member opted out of community email. */
	email_community_opt_out_at?: string | null;
	/** @description Where the opt-out came from: the unsubscribe page, a one-click unsubscribe, a spam report, or an admin. */
	email_community_opt_out_source?: 'link' | 'one_click' | 'spam' | 'admin' | null;
	/** @description The address hard-bounced. No email is sent to it until an admin clears this on the Members page. */
	email_bounced?: boolean | null;
	/** @description When the address bounced. */
	email_bounced_at?: string | null;
	/** @description The bounce classification and SendGrid's reason. */
	email_bounced_reason?: string | null;
	/** @description Credential in this member's unsubscribe links: 24 random bytes, base64url. Minted at send time; never shown in the app. */
	unsubscribe_token?: string | null;
	/** @description The property-manager hat: identity only (badge, queue-first home, routing). Never grants access — that comes from admin or manager_permissions. */
	is_manager?: boolean;
	/** @description What this manager does here, e.g. Accounting or Maintenance. Shown only with the manager hat. */
	manager_title?: string | null;
	/** @description Per area { work, notify }. Areas: inquiries, violations, directory, documents, communications, feedback, projects, activity, contact_platform, vendors, billing. notify picks who is addressed for the area (admins when nobody). work mirrors manager_permissions until the cutover. */
	manager_areas?: Record<string, any> | null;
	/** @description The organization on an active or pending HOA Admin membership, else null. Written only by /api/internal/sync-admin-scope; the HOA Admin policy scopes every rule with it. */
	admin_of?: string | null;
	/** @description The organization on an active Property Manager membership, else null. Written only by /api/internal/sync-admin-scope; the Property Manager policy scopes its rules with it. */
	manager_of?: string | null;
	/** @description manager_of when the manager holds the communications grant, else null. Scopes the manager's reads of emails and recipients. */
	communications_of?: string | null;
	/** @description manager_of when the manager holds the inquiries grant, else null. Scopes the manager's reads and edits of requests and internal comments. */
	inquiries_of?: string | null;
	/** @description The organization on an active membership, else null. Written only by /api/internal/sync-admin-scope; the HOA Member policy scopes requests and poll votes with it. */
	active_in?: string | null;
	/** @description active_in, unless the member's posting is paused (hoa_member_restrictions), else null. Written only by /api/internal/sync-admin-scope; the HOA Member policy scopes comments, reactions and reports with it. */
	posts_in?: string | null;
	/** @description This member's AI override: { "*" or surface: "allow" | "deny" }. Null = inherit. Written only by the app's server routes. */
	ai_access?: Record<string, any> | null;
	/** @description <importId>:<line>:<slot> of the import that made the row. */
	import_ref?: string | null;
	units?: HoaMemberUnit[] | string[];
	vehicles?: HoaVehicle[] | string[];
	pets?: HoaPet[] | string[];
	board_member_terms?: HoaBoardMember[] | string[];
}

export interface HoaMemberUnit {
	/** @primaryKey */
	id: string;
	status?: 'published' | 'draft' | 'archived';
	sort?: number | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	is_primary_unit?: boolean | null;
	start_date?: string | null;
	end_date?: string | null;
	ownership_percentage?: number | null;
	member_id?: HoaMember | string | null;
	unit_id?: HoaUnit | string | null;
	/** @description Residency on THIS unit. Preferred over hoa_members.member_type by residencyFor(); null falls back to the member's own value while unit links are still being filled in. */
	member_type?: 'owner' | 'tenant' | 'representative' | null;
	/** @description Owner's representative only: may cast this unit's one vote. Off until the board turns it on. */
	can_vote?: boolean | null;
	/** @description Owner's representative only: the owner who authorized them. */
	authorized_by?: string | null;
	/** @description Owner's representative only: the day the owner authorized them. */
	authorized_on?: string | null;
	/** @description Owner's representative only: may see and pay this unit's owner's charges. Off until the board turns it on. */
	can_manage_billing?: boolean | null;
	/** @description Owner's representative only: what they are to the owner. A label; it grants nothing. */
	acts_as?: 'property_manager' | 'family' | 'attorney' | null;
}

export interface HoaMinutesSignature {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description The signed minutes @required */
	paper: HoaMeetingPaper | string;
	signed_by?: DirectusUser | string | null;
	/** @description The paper's id while the signature stands; null once withdrawn */
	active_key?: string | null;
	/** @description The name the person typed as their signature @required */
	signed_name: string;
	/** @description Their role when they signed, for example Secretary */
	signed_title?: string | null;
	/** @description Set by the server @required */
	signed_at: string;
	/** @description Hash of signed_record @required */
	content_hash: string;
	/** @description What was signed: the posted blocks and the meeting facts the PDF prints */
	signed_record?: Record<string, any> | null;
	/** @description When the minutes changed after signing; null while it stands */
	withdrawn_at?: string | null;
	/** @description Audit trail, set by the server */
	ip?: string | null;
	/** @description Audit trail, set by the server */
	user_agent?: string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface HoaNewsletterBlock {
	/** @primaryKey */
	id: string;
	sort?: number | null;
	/** @required */
	name: string;
	/** @required */
	slug: string;
	description?: string | null;
	category?: 'header' | 'hero' | 'content' | `two-column` | 'cta' | 'image' | 'stats' | 'quote' | 'list' | 'divider' | 'social' | 'footer' | null;
	/** @description MJML with {{{variable}}} slots. */
	mjml_source?: string | null;
	/** @description [{ key, label, type, default }] describing the block's slots. */
	variables_schema?: Record<string, any> | null;
	thumbnail?: DirectusFile | string | null;
	/** @description Platform block available to every org. */
	is_system?: boolean | null;
	/** @description Null = a platform/system row shared by all orgs. */
	organization?: HoaOrganization | string | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface HoaOrganization {
	/** @primaryKey */
	id: string;
	status?: 'active' | 'inactive' | 'archived' | 'suspended';
	sort?: number | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	name?: string | null;
	billing_cycle?: 'monthly' | 'yearly' | null;
	city?: string | null;
	state?: string | null;
	zip?: string | null;
	street_address?: string | null;
	stripe_customer_id?: string | null;
	stripe_subscription_id?: string | null;
	subscription_status?: 'active' | 'trial' | 'canceled' | 'expired' | null;
	trial_ends_at?: string | null;
	member_count?: number | null;
	custom_domain?: string | null;
	domain_verified?: boolean | null;
	phone?: string | null;
	email?: string | null;
	settings?: BlockSetting | string | null;
	hero?: BlockHero | string | null;
	domain_type?: string | null;
	domain_config?: unknown[] | null;
	/** @required */
	slug: string;
	folder?: DirectusFolder | string | null;
	subscription_plan?: SubscriptionPlan | string | null;
	default_monthly_dues?: number | null;
	payment_grace_period_days?: number | null;
	late_fee_amount?: number | null;
	late_fee_enabled?: boolean | null;
	payment_instructions?: string | null;
	maintenance_mode?: boolean | null;
	show_board?: boolean | null;
	is_free_account?: boolean | null;
	legal_name?: string | null;
	type?: 'residential' | 'commercial' | null;
	/** @description Per-org optional module on/off toggles (managed from Settings → Modules). Missing keys are treated as enabled. */
	modules?: Record<string, any> | null;
	/** @description External marketing site URL (e.g. https://yourbuilding.com). When set, the built-in landing is disabled and HOA Connect serves the resident portal only. */
	external_url?: string | null;
	/** @description Inquiry → management-contact routing (managed from Settings → Property management). board_default notifies the board on every inquiry. */
	inquiry_routing?: Record<string, any> | null;
	/** @description Optional agency billing account. When set, the org's own subscription_* fields are advisory and entitlement resolves up to this account. Null = self-billed (default). */
	billing_account?: BillingAccount | string | null;
	/** @description Public landing insights counter ({ views, inquiries }). Maintained by the app. */
	landing_stats?: Record<string, any> | null;
	/** @description Stripe Connect (Express) account id — acct_... */
	stripe_connect_account_id?: string | null;
	/** @description Synced from Stripe via the account.updated webhook */
	connect_onboarding_status?: 'none' | 'pending' | 'restricted' | 'active' | null;
	/** @description Mirror of Stripe account.charges_enabled */
	connect_charges_enabled?: boolean | null;
	/** @description Mirror of Stripe account.payouts_enabled */
	connect_payouts_enabled?: boolean | null;
	/** @description AI assistant trust dial: 0 ask everything · 1 low-risk internal · 2 up to medium · 3 all non-outbound. Outbound always asks. */
	ai_autonomy_tier?: 0 | 1 | 2 | 3 | null;
	/** @description Public try-the-app demo org. Drives email/payment/AI guardrails. */
	is_demo?: boolean | null;
	/** @description Cached total file-storage usage (bytes). Maintained by the app; recomputed to self-heal. */
	storage_used_bytes?: number | null;
	/** @description Manual extra storage grant (bytes), stacked on top of the plan limit. For comps / one-off grants. */
	storage_extra_bytes?: number | null;
	/** @description Enabled paid add-ons keyed by id, e.g. { "extra_storage_100": true }. */
	active_addons?: Record<string, any> | null;
	/** @description Management-transition grace window. While this is in the future the community keeps working even though its subscription status says otherwise. */
	grace_ends_at?: string | null;
	/** @description Interpretation of the existing late_fee_amount. */
	late_fee_kind?: 'flat' | 'percent' | 'greater_of' | null;
	late_fee_repeat?: 'once' | 'monthly' | null;
	/** @description Max total late fees on one charge. Empty = uncapped. */
	late_fee_cap?: number | null;
	/** @description The community's time zone (IANA). Reminders fire on its wall clock and the digest goes out at each member's hour in it. */
	timezone?: `America/New_York` | `America/Chicago` | `America/Denver` | `America/Phoenix` | `America/Los_Angeles` | `America/Anchorage` | `Pacific/Honolulu` | `America/Puerto_Rico` | null;
	/** @description Unit count the board declared at signup. The subscription band uses the larger of this and the real unit count. Edit here to correct it. */
	declared_units?: number | null;
	regime?: 'condominium' | 'hoa' | 'coop' | null;
	/** @description e.g. "Fla. Stat. ch. 718" */
	governing_statute?: string | null;
	/** @description The statute the declaration itself names. */
	original_statute_cited?: string | null;
	/** @description Does the declaration adopt the statute "as amended from time to time"? Null = not yet answered. */
	incorporates_future_amendments?: boolean | null;
	incorporates_future_amendments_note?: string | null;
	/** @description Owners read the published register. Admin only; each change is logged. */
	responsibilities_published?: boolean;
	/** @description Owners see published jobs nobody holds, as “Unassigned since …”. Admin only; each change is logged. */
	responsibilities_show_unassigned?: boolean;
	/** @description When an admin pressed Go live. Empty means the community is still setting up. Clear it here to put a community back into setup. */
	launched_at?: string | null;
	/** @description How a payment is applied across open charges. No settings UI in Phase 1 (Q2). */
	allocation_order?: 'due_date_then_type' | 'due_date_only' | 'fees_last' | 'interest_first' | null;
	/** @description Month (1-12) the fiscal year starts in. 1 is a calendar year. */
	fiscal_year_start_month?: number | null;
	/** @description True while a QuickBooks link leads this community's money (mode quickbooks_leads, not frozen). Kept by the app; read by the payment_schedules update and delete permissions. */
	quickbooks_leads?: boolean;
	/** @description Operator-set locks: { key: { reason, locked_at, by } }. Written only by /api/ops/communities/:id/feature-lock. */
	feature_locks?: Record<string, any> | null;
	/** @description Who pays the online processing fee. The community sets this. */
	convenience_fee_payer?: 'owner' | 'community' | 'owner_card';
	/** @description Flat fee on a bank payment, in cents. Empty: platform default (300). Platform operator only. */
	convenience_fee_bank_cents?: number | null;
	/** @description Percent fee on a card, in basis points. Empty: platform default (300). Platform operator only. */
	convenience_fee_card_bps?: number | null;
	/** @description Charged when a payment is returned. Empty: off. */
	returned_payment_fee?: number | null;
	/** @description Stripe runs in test mode for this community. Platform operator only, through the ops console. */
	payments_test_mode?: boolean;
	/** @description Who can use each AI surface: { v, audiences, member_monthly_credits }. Null = defaults. Written only by the app's server routes. */
	ai_access?: Record<string, any> | null;
	/** @description The percent part of “greater of”. */
	late_fee_percent?: number | null;
	/** @description Charge interest on late balances. */
	interest_enabled?: boolean;
	/** @description Percent a year, simple. */
	interest_rate?: number | null;
	/** @description [{ from: "YYYY-MM-DD", rate }] */
	interest_rate_history?: Record<string, any> | null;
	/** @description The preset last applied. */
	collection_rules_preset?: 'fl_condo' | 'fl_hoa' | null;
	/** @description First day of this community's books in HOA Connect */
	books_start_date?: string | null;
	/** @description "Help improve the assistant". Off: AI turns are counted but no text is kept. Written only by the app's server routes. */
	ai_improve_opt_in?: boolean;
	/** @description Owners can see Finances. Written only by the app's server routes. */
	owners_see_finances?: boolean;
	/** @description Owners can see vendors on Finances. Written only by the app's server routes. */
	owners_see_vendors?: boolean;
	/** @description [{ from: "YYYY-MM-DD", enabled, kind, amount, percent, repeat, cap, graceDays }]: the late-fee settings in force from each day. */
	late_fee_history?: Record<string, any> | null;
	/** @description The go-live steps a person marks done. Written only by the app's server routes. */
	payments_launch?: Record<string, any> | null;
	/** @description The law the community follows. Written only by the app's server routes. */
	governing_law?: 'fl_718' | 'fl_719' | 'fl_720' | 'other' | null;
	/** @description { turned_over, set_at, set_by }. Written only by the app's server routes. */
	governing_law_detail?: Record<string, any> | null;
	/** @description How each fund's money reaches its bank account. Set by the platform operator only. */
	fund_routing?: 'sweep' | 'routed';
	/** @description When routed payouts were switched on. Set by the operator's switch. */
	fund_routing_from?: string | null;
	/** @description { owners_may_ask, max_installments, min_installment_cents, min_total_cents }. Empty: the defaults. Written only by the app's server routes. */
	payment_plan_rules?: Record<string, any> | null;
	/** @description The board has typed monthly totals, so owners see Finances at the Records level. Written only by the app's server routes. */
	month_totals_on?: boolean;
	/** @description The community's switch for the assistant's memory. Off: nothing is read and nothing is written. */
	ai_memory_enabled?: boolean;
	/** @description Background learning: a recap after a quiet conversation and a nightly pass. Off stops both. */
	ai_background_enabled?: boolean;
	/** @description Credits per UTC day the assistant may spend on background learning for this community (1,000 credits = $1). Empty = the default of 40 credits for each active staff member; 0 stops it. The platform pays this, not the community. */
	ai_background_daily_cap?: number | null;
	/** @description Rule 28 leaves out Stripe movements before this moment. Set by a test-data reset only. */
	stripe_books_from?: string | null;
	/** @description Whether the assistant looks at payees not seen before. */
	bank_learner_ai?: 'off' | 'ask' | 'auto';
	/** @description Most AI credits a month the bank learner may use. */
	bank_learner_ai_cap?: number;
	/** @description Empty reads HOA Connect and not chosen yet. Written only by server routes. */
	payment_setup?: 'hoa_connect' | 'quickbooks_app_bills' | 'quickbooks_bookkeeper_bills' | 'other_system' | null;
	/** @description Which ways to pay are on. Written only by server routes. */
	payment_options?: Record<string, any> | null;
	/** @description A prepared setup change: { to, start, by, at }. */
	payment_setup_next?: Record<string, any> | null;
	/** @description [{ from, to, start, by, at, posted, asked }] */
	payment_setup_history?: Record<string, any> | null;
	amenities?: HoaAmenity[] | string[];
	/** @description QuickBooks links of this community. Used by the payment_schedules permission rule. */
	quickbooks_links?: QuickbooksLink[] | string[];
}

export interface HoaPage {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description The page heading and its tab title. At most 80 characters. @required */
	title: string;
	/** @description Lowercase letters, digits and dashes; unique in the community (checked by the route). The address is /[slug]/p/<slug>. @required */
	slug: string;
	/** @description A line under the title. At most 600 characters. */
	intro?: string | null;
	/** @description Optional header image: a record file (record-page) in Records › Pages, served through the asset proxy. */
	cover?: DirectusFile | string | null;
	/** @description Who may open it. Members, owners, tenants and board reach whom a meeting with that audience reaches; public adds anyone. @required */
	visibility: 'public' | 'members' | 'owners' | 'tenants' | 'board';
	/** @description A draft is seen only by those who edit pages. @required */
	status: 'draft' | 'published';
	/** @description None: by its link only. Pages: in the pages list. Pinned: also its own nav entry (3 at most). Public menu: a link in the public site's nav (public pages only). @required */
	nav_slot: 'none' | 'pages' | 'pinned' | 'public_menu';
	/** @description A lucide icon name for a pinned or menu link. Checked by the route. */
	nav_icon?: string | null;
	/** @description The body, in order: PageBlock[] (core/shared/pages/blocks.ts). At most 40 blocks and 200 KB. Live blocks name a record, never copy it. */
	blocks?: Record<string, any> | null;
	sort?: number | null;
	/** @description First publish. Kept when the page goes back to draft. */
	published_at?: string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface HoaPet {
	/** @primaryKey */
	id: string;
	status?: 'published' | 'draft' | 'archived';
	sort?: number | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	member_id?: HoaMember | string | null;
	name?: string | null;
	type?: 'dog' | 'cat' | 'bird' | 'reptile' | 'other' | null;
	breed?: string | null;
	weight?: string | null;
	image?: DirectusFile | string | null;
	/** @description Tenancy (denormalized from member/unit) */
	organization?: HoaOrganization | string | null;
	/** @description The unit this record is tied to (persists across tenants) */
	unit_id?: HoaUnit | string | null;
	/** @description Registration / residency window start */
	start_date?: string | null;
	/** @description Set on move-out instead of deleting */
	end_date?: string | null;
}

export interface HoaPollEligibleUnit {
	/** @primaryKey */
	id: string;
	/** @required */
	poll: HoaPoll | string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Null once the unit is deleted; unit_number and weight stay. */
	unit?: HoaUnit | string | null;
	/** @description Frozen when the ballot opened. */
	unit_number?: string | null;
	/** @description Frozen: the unit's voting_weight, or 1 under unit weighting. */
	weight?: number;
	date_created?: string | null;
}

export interface HoaPollOption {
	/** @primaryKey */
	id: string;
	/** @required */
	poll: HoaPoll | string;
	/** @description Copied from the poll by the route, so an option read is scoped on its own query. @required */
	organization: HoaOrganization | string;
	/** @description What hoa_poll_votes.option_id and the ledger tally carry. Unique within the poll; the row id is a UUIDv5 of (poll, key). @required */
	key: string;
	/** @required */
	sort: number;
	/** @required */
	label: string;
	summary?: string | null;
	/** @description At most 6, each at most 40 characters. Checked by the route. */
	tags?: string[] | null;
	cost?: number | null;
	/** @description e.g. per unit, one-time */
	cost_note?: string | null;
	date_created?: string | null;
	/** @description images, at most 6. Record files: served through the asset proxy, never publicly. */
	images?: HoaPollOptionsImage[] | string[];
	/** @description PDF attachments, at most 5. Record files: served through the asset proxy, never publicly. */
	attachments?: HoaPollOptionsAttachment[] | string[];
}

export interface HoaPollOptionsAttachment {
	/** @primaryKey */
	id: string;
	hoa_poll_options_id?: HoaPollOption | string;
	directus_files_id?: DirectusFile | string;
	sort?: number | null;
}

export interface HoaPollOptionsImage {
	/** @primaryKey */
	id: string;
	hoa_poll_options_id?: HoaPollOption | string;
	directus_files_id?: DirectusFile | string;
	sort?: number | null;
}

export interface HoaPoll {
	/** @primaryKey */
	id: string;
	status?: 'draft' | 'open' | 'closed' | null;
	/** @required */
	title: string;
	description?: string | null;
	allow_multiple?: boolean | null;
	/** @description Hide voter identity in the UI */
	is_anonymous?: boolean | null;
	closes_at?: string | null;
	target_audience?: 'all' | 'owners' | 'tenants' | 'board_members' | null;
	/** @required */
	organization: HoaOrganization | string;
	date_created?: string | null;
	user_created?: DirectusUser | string | null;
	/** @description Poll: one vote per member. Ballot: one vote per unit. Set at create, never changed. */
	kind?: 'poll' | 'ballot';
	/** @description The case for the decision, sanitized on the server. At most 20 000 characters, checked by the route. `description` stays the one-line summary. */
	body?: string | null;
	/** @description A record file: served through the asset proxy, never publicly. */
	cover_image?: DirectusFile | string | null;
	/** @description Polls: after_vote or after_close. A ballot is always after_close, whatever this says. */
	results_visibility?: 'after_vote' | 'after_close';
	/** @description Set by the open route. */
	opened_at?: string | null;
	/** @description Set by the close route or the auto-close. */
	closed_at?: string | null;
	/** @description Ballots only: share of the eligible voting weight that must vote for the result to stand (0–100). */
	quorum_percent?: number | null;
	/** @description Ballots only: share an option needs to pass (50–100). Empty means plurality. */
	threshold_percent?: number | null;
	/** @description What threshold_percent is a share of. */
	threshold_base?: 'votes_cast' | 'eligible';
	/** @description Ballots: set when it opens. Unit: one vote per unit. Percentage: each unit's voting_weight. */
	weighting?: 'unit' | 'percentage' | null;
	/** @description Ballots: the size of the frozen eligibility list. */
	eligible_units?: number | null;
	/** @description Ballots: the sum of the frozen weights (the unit count under unit weighting). */
	eligible_weight?: number | null;
	/** @description When a draft was shared as Coming to a vote. */
	shared_at?: string | null;
}

export interface HoaPollVoteLog {
	/** @primaryKey */
	id: string;
	/** @required */
	poll: HoaPoll | string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Ballots: the unit whose vote this was. */
	unit?: HoaUnit | string | null;
	/** @description Who did it. */
	member?: HoaMember | string | null;
	/** @required */
	action: 'cast' | 'changed' | 'withdrawn';
	/** @description The option keys after the action (empty when withdrawn). */
	option_ids?: string[] | null;
	/** @required */
	at: string;
}

export interface HoaPollVote {
	/** @primaryKey */
	id: string;
	/** @required */
	poll: HoaPoll | string;
	/** @required */
	option_id: string;
	user?: DirectusUser | string | null;
	/** @required */
	organization: HoaOrganization | string;
	date_created?: string | null;
	/** @description Ballots: the unit this vote is for. The row is the unit's vote; user is null. */
	unit?: HoaUnit | string | null;
	/** @description Who last set this vote. Shown only to the unit's current owners. */
	cast_by?: HoaMember | string | null;
	date_updated?: string | null;
}

export interface HoaPresence {
	/** @primaryKey */
	id: string;
	/** @description Unique: organization|user|target_collection|target_id. @required */
	presence_key: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The editor. @required */
	user: DirectusUser | string;
	/** @description The record's collection. @required */
	target_collection: string;
	/** @description The record's id. @required */
	target_id: string;
	/** @required */
	beat_at: string;
}

export interface HoaPresentation {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	title: string;
	description?: string | null;
	/** @description A member sees a deck only when it is published and on a published meeting. */
	status?: 'draft' | 'published';
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	/** @description Off: a member sees the deck only once a meeting it is on has started. On: as soon as it is published on a published meeting. */
	show_before_meeting?: boolean;
}

export interface HoaPresentationSlide {
	/** @primaryKey */
	id: string;
	/** @required */
	presentation: HoaPresentation | string;
	/** @description Copied from the deck by the route, so a slide read is scoped on its own query. @required */
	organization: HoaOrganization | string;
	/** @required */
	sort: number;
	/** @description A key of SLIDE_KINDS (core/shared/presentations/slides.ts). Checked by the route. @required */
	kind: 'image' | 'poll';
	/** @description Image slides only. A record file: served through the asset proxy, never publicly. */
	file?: DirectusFile | string | null;
	/** @description Of the stored image, in pixels */
	width?: number | null;
	/** @description Of the stored image, in pixels */
	height?: number | null;
	/** @description At most 2000 characters. Checked by the route. */
	alt_text?: string | null;
	/** @description Live slides only: the id of the record the slide shows, in the collection its kind names. */
	live_ref?: string | null;
	/** @description Per-slide settings of a live kind. The poll kind stores nothing here. */
	live_options?: Record<string, any> | null;
	date_created?: string | null;
}

export interface HoaProjectEvent {
	/** @primaryKey */
	id: string;
	sort?: number | null;
	status?: 'draft' | 'scheduled' | 'active' | 'completed' | 'archived' | null;
	/** @required */
	project: HoaProject | string;
	/** @required */
	title: string;
	description?: string | null;
	type?: 'phase' | 'milestone' | 'meeting' | 'inspection' | 'payment' | 'other' | null;
	event_date?: string | null;
	/** @description Business days; end_date is computed app-side */
	duration_days?: number | null;
	end_date?: string | null;
	is_milestone?: boolean | null;
	/** @description Upstream event this one waits on */
	depends_on?: HoaProjectEvent | string | null;
	assigned_to?: DirectusUser | string | null;
	approval?: 'none_needed' | 'needs_approval' | 'approved' | null;
	approved_by?: DirectusUser | string | null;
	approved_at?: string | null;
	/** @description Single-purpose shareable approval link token */
	approval_token?: string | null;
	/** @description Optional per-phase cost (board-only) */
	cost_amount?: number | null;
	/** @required */
	organization: HoaOrganization | string;
	date_created?: string | null;
	date_updated?: string | null;
	user_created?: DirectusUser | string | null;
	/** @description Public approval link expiry */
	approval_token_expires?: string | null;
	/** @description Note left by the approver/rejecter */
	approval_note?: string | null;
	/** @description The meeting this step was decided at. */
	meeting?: HoaMeeting | string | null;
	/** @description The paper this step came from. */
	record?: VendorRecord | string | null;
	/** @description Send reminders about this date. */
	remind?: boolean | null;
	/** @description Who to remind. Empty: whoever the step is assigned to, else the project's people. */
	remind_to?: DirectusUser | string | null;
	/** @description What this date is. */
	kind_hint?: 'start' | 'payment' | 'milestone' | 'finish' | 'warranty' | 'notice' | null;
	tasks?: HoaTask[] | string[];
	spawned_projects?: HoaProject[] | string[];
	files?: HoaProjectEventsFile[] | string[];
}

export interface HoaProjectEventsFile {
	/** @primaryKey */
	id: string;
	hoa_project_events_id?: HoaProjectEvent | string | null;
	directus_files_id?: DirectusFile | string | null;
}

export interface HoaProject {
	/** @primaryKey */
	id: string;
	sort?: number | null;
	status?: 'planning' | 'active' | 'on_hold' | 'completed' | 'archived' | null;
	/** @required */
	title: string;
	description?: string | null;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Committee/team that owns this project */
	team?: HoaTeam | string | null;
	/** @description Parent project (sub-project nesting) */
	parent_project?: HoaProject | string | null;
	start_date?: string | null;
	due_date?: string | null;
	completion_date?: string | null;
	/** @description Timeline line color */
	color?: string | null;
	icon?: string | null;
	/** @description Residents can see this project (read-only) */
	member_visible?: boolean | null;
	/** @description Planned budget (board-only) */
	budget_amount?: number | null;
	/** @description Actual spend (manual; expense rollup comes later) */
	actual_spend?: number | null;
	date_created?: string | null;
	date_updated?: string | null;
	user_created?: DirectusUser | string | null;
	/** @description Milestone this project was spawned from */
	parent_event?: HoaProjectEvent | string | null;
	/** @description The decision it came from. */
	decision?: HoaPoll | string | null;
	/** @description The board approval that started it. */
	board_approval?: HoaBoardApproval | string | null;
	/** @description Moments already offered or dismissed for telling residents. */
	update_asked?: Record<string, any> | null;
	children?: HoaProject[] | string[];
	events?: HoaProjectEvent[] | string[];
	tasks?: HoaTask[] | string[];
	requests?: HoaRequest[] | string[];
	assigned_to?: HoaProjectsUser[] | string[];
	files?: HoaProjectsFile[] | string[];
	vendors?: HoaProjectsVendor[] | string[];
	expenses?: PaymentExpense[] | string[];
}

export interface HoaProjectsFile {
	/** @primaryKey */
	id: string;
	hoa_projects_id?: HoaProject | string | null;
	directus_files_id?: DirectusFile | string | null;
}

export interface HoaProjectsUser {
	/** @primaryKey */
	id: string;
	hoa_projects_id?: HoaProject | string | null;
	directus_users_id?: DirectusUser | string | null;
}

export interface HoaProjectsVendor {
	/** @primaryKey */
	id: string;
	hoa_projects_id?: HoaProject | string | null;
	hoa_vendors_id?: HoaVendor | string | null;
	/** @description What this vendor does on the project */
	role?: string | null;
}

export interface HoaReaction {
	/** @primaryKey */
	id: string;
	/** @description hoa_comments (react to a comment) or any entity @required */
	target_collection: string;
	/** @required */
	target_id: string;
	/** @description Unicode emoji or shortcode @required */
	emoji: string;
	/** @description Reacting user */
	user?: DirectusUser | string | null;
	/** @required */
	organization: HoaOrganization | string;
	date_created?: string | null;
}

export interface HoaReminderLog {
	/** @primaryKey */
	id: string;
	organization?: HoaOrganization | string;
	rule?: 'dues' | 'meeting' | 'request' | 'violation' | 'poll' | 'coverage';
	/** @description The rule's stage: before, due, overdue, week, day, hour, status, stale, opened, closing, closed, expired. */
	stage?: string | null;
	/** @description <rule>:<entity>:<stage>@<anchor>:<user>. UNIQUE — written BEFORE the send, so a second tick's insert is refused (RECORD_NOT_UNIQUE) rather than sent. */
	reminder_key?: string;
	recipient?: DirectusUser | string | null;
	entity_collection?: string | null;
	entity_id?: string | null;
	/** @description What the reminder asked for (bell,push,email); each member's preferences decide what they got. */
	channels?: string | null;
	result?: 'claimed' | 'sent' | 'failed';
	/** @description The channel counts, or the error. */
	detail?: string | null;
	sent_at?: string | null;
	/** @description The claim. */
	date_created?: string | null;
}

export interface HoaRequest {
	/** @primaryKey */
	id: string;
	status?: 'open' | 'in_progress' | 'waiting' | 'resolved' | 'closed' | null;
	/** @required */
	type: 'maintenance' | 'arc' | 'violation' | 'complaint' | 'task' | 'question';
	/** @required */
	title: string;
	description?: string | null;
	priority?: 'low' | 'normal' | 'high' | 'urgent' | null;
	/** @description Optional subcategory per type */
	category?: string | null;
	/** @description Reporter */
	submitted_by?: DirectusUser | string | null;
	/** @description Owner (board/manager/committee) */
	assigned_to?: DirectusUser | string | null;
	/** @description Unit/property the request concerns */
	unit?: HoaUnit | string | null;
	/** @description Subject member (violator, requester) */
	member?: HoaMember | string | null;
	due_date?: string | null;
	/** @description Array of file IDs (photos for maintenance/violations) */
	attachments?: Record<string, any> | null;
	/** @description Type-specific fields (Tier 2 — see requestWorkflows.ts) */
	metadata?: Record<string, any> | null;
	/** @required */
	organization: HoaOrganization | string;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	/** @description Parent ticket this request/task was spawned from. */
	parent_request?: HoaRequest | string | null;
	/** @description Project this request is attached to */
	project?: HoaProject | string | null;
	tasks?: HoaTask[] | string[];
}

export interface HoaResponsibility {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	title: string;
	description?: string | null;
	/** @required */
	category: 'finance' | 'building' | 'mechanical_safety' | 'compliance_records' | 'community';
	cadence?: 'continuous' | 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'annual' | 'as_needed' | null;
	basis?: 'contract' | 'bylaws' | 'statute' | 'resolution' | 'practice' | 'unknown';
	/** @description Contract name, bylaw article, statute section, resolution date… */
	basis_reference?: string | null;
	/** @description A key from AREAS (core/shared/transition/grants.ts). Checked by the routes; nothing syncs with manager_areas. */
	area?: string | null;
	/** @description Unassigned is never stored: a job with no current holder reads as unassigned. */
	status?: 'active' | 'disputed' | 'retired';
	last_verified?: string | null;
	/** @description Who last verified the row */
	last_verified_by?: DirectusUser | string | null;
	/** @description Per-row opt-out. Owners see nothing until the community publishes the register. */
	member_visible?: boolean;
	/** @description A project this job belongs to */
	project?: HoaProject | string | null;
	notes?: string | null;
	sort?: number | null;
	date_created?: string | null;
	date_updated?: string | null;
	user_created?: DirectusUser | string | null;
	user_updated?: DirectusUser | string | null;
	evidence?: HoaResponsibilitiesFile[] | string[];
	assignees?: HoaResponsibilityAssignee[] | string[];
	tasks?: HoaTask[] | string[];
}

export interface HoaResponsibilitiesFile {
	/** @primaryKey */
	id: string;
	hoa_responsibilities_id?: HoaResponsibility | string | null;
	directus_files_id?: DirectusFile | string | null;
}

export interface HoaResponsibilityAssignee {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	responsibility: HoaResponsibility | string;
	/** @description A board office: the person is read from the board terms for the date. */
	office?: 'president' | 'vice_president' | 'secretary' | 'treasurer' | 'director' | null;
	/** @description A member of this community */
	member?: HoaMember | string | null;
	/** @description A user with a membership here */
	user?: DirectusUser | string | null;
	/** @description A vendor of this community */
	vendor?: HoaVendor | string | null;
	/** @description A team of this community */
	team?: HoaTeam | string | null;
	/** @description A name with no record: “City of Miami Beach”, “Nobody” */
	label?: string | null;
	role?: 'owner' | 'performs' | 'backup' | 'oversight';
	/** @required */
	start_date: string;
	/** @description Null while the row is current. Inclusive. */
	end_date?: string | null;
	/** @description Frozen by the server when the row is ended, so a departed holder still reads correctly. */
	holder_name?: string | null;
	notes?: string | null;
	sort?: number | null;
	date_created?: string | null;
	date_updated?: string | null;
	user_created?: DirectusUser | string | null;
	user_updated?: DirectusUser | string | null;
}

export interface HoaSpaceAssignment {
	/** @primaryKey */
	id: string;
	/** @required */
	space: HoaSpace | string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Empty once the unit is deleted; unit_number stays. */
	unit?: HoaUnit | string | null;
	/** @description The unit's number when assigned, frozen, so history reads after a rename or delete. */
	unit_number?: string | null;
	/** @description Its date of record. Today or earlier, never later. @required */
	starts_on: string;
	/** @description Empty: the current assignment. Its last day otherwise. */
	ends_on?: string | null;
	note?: string | null;
	/** @description Who assigned it. */
	assigned_by?: DirectusUser | string | null;
	/** @description Who released or replaced it. */
	ended_by?: DirectusUser | string | null;
	date_created?: string | null;
}

export interface HoaSpaceMap {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description "Garage level P1". @required */
	title: string;
	/** @description Floor plan: an image with pins. Grid: rows × columns, one space per cell. @required */
	kind: 'floor_plan' | 'grid';
	/** @description Floor plans: the plan, a record file (record-space-map) in Records › Spaces, served through the asset proxy. */
	image?: DirectusFile | string | null;
	/** @description The stored image's width in pixels. */
	width?: number | null;
	/** @description The stored image's height in pixels. */
	height?: number | null;
	/** @description Grids: rows, 1–40. */
	grid_rows?: number | null;
	/** @description Grids: columns, 1–40. */
	grid_columns?: number | null;
	sort?: number | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface HoaSpace {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description The community's space type. */
	type?: HoaSpaceType | string | null;
	/** @description "P-14", "Locker 7". Unique in the community, case ignored. Checked by the route. @required */
	label: string;
	/** @description Empty: on no map, still in the list. */
	map?: HoaSpaceMap | string | null;
	/** @description Floor plans: the pin across the image, as a share 0–1, so it survives a resized image. */
	pin_x?: number | null;
	/** @description Floor plans: the pin down the image, as a share 0–1. */
	pin_y?: number | null;
	/** @description Grids: the cell's row, from 1. */
	grid_row?: number | null;
	/** @description Grids: the cell's column, from 1. */
	grid_column?: number | null;
	/** @description Assigned is set by the assignment routes only. */
	status?: 'available' | 'assigned' | 'out_of_service';
	/** @description The current assignment's unit, kept by the routes so a list never reads history. */
	current_unit?: HoaUnit | string | null;
	/** @description The board's notes ("EV charger", "low clearance"). Never shown to members. At most 1 000 characters. */
	notes?: string | null;
	/** @description Shown to the unit it is assigned to ("Fob opens the left gate"). */
	member_note?: string | null;
	sort?: number | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface HoaSpaceType {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Unique in the community, case ignored. Checked by the route. @required */
	label: string;
	/** @description A lucide icon name from SPACE_TYPE_ICONS (core/shared/spaces/types.ts). Checked by the route. */
	icon?: string | null;
	sort?: number | null;
	/** @description No longer offered for new spaces; spaces that have it keep it. A type in use is archived, never deleted. */
	archived?: boolean;
	date_created?: string | null;
}

export interface HoaStatuteFlag {
	/** @primaryKey */
	id: string;
	organization?: HoaOrganization | string | null;
	/** @description Stable key from an import (e.g. bylaws:3.5). Matched on re-import so nothing is duplicated. */
	source_key?: string | null;
	topic?: string | null;
	document_rule?: string | null;
	statute_rule?: string | null;
	/** @description The citation as curated, verbatim. May be empty, compound, or a case. */
	statute_citation?: string | null;
	relationship?: 'statute_controls' | 'statute_supplements' | 'document_controls' | 'consistent' | 'counsel_review' | null;
	severity?: 'info' | 'low' | 'medium' | 'high';
	note?: string | null;
	status?: 'suggested' | 'confirmed' | 'dismissed' | 'counsel_confirmed';
	confirmed_by?: DirectusUser | string | null;
	confirmed_at?: string | null;
	origin?: 'curated' | 'ai_suggested';
	/** @description For ai_suggested flags: the provision text the suggestion relied on. */
	quoted_text?: string | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface HoaStatuteFlagsProvision {
	/** @primaryKey */
	id: string;
	flag?: HoaStatuteFlag | string | null;
	provision?: HoaGoverningProvision | string | null;
	sort?: number | null;
}

export interface HoaStatuteFlagsReference {
	/** @primaryKey */
	id: string;
	flag?: HoaStatuteFlag | string | null;
	reference?: HoaStatuteReference | string | null;
	sort?: number | null;
}

export interface HoaStatuteReference {
	/** @primaryKey */
	id: string;
	/** @description e.g. "FL" */
	jurisdiction?: string | null;
	/** @description e.g. "718.112(2)(b)" */
	code?: string | null;
	title?: string | null;
	summary?: string | null;
	url?: string | null;
	/** @description The edition of the statute that was read. */
	edition?: string | null;
	checked_on?: string | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface HoaTask {
	/** @primaryKey */
	id: string;
	sort?: number | null;
	status?: 'new' | 'approved' | 'in_progress' | 'completed' | null;
	/** @required */
	title: string;
	description?: string | null;
	priority?: 'low' | 'medium' | 'high' | 'urgent' | null;
	schedule?: 'today' | 'this_week' | 'later' | 'unscheduled' | null;
	due_date?: string | null;
	date_completed?: string | null;
	/** @description Parent task (subtask nesting) */
	parent_task?: HoaTask | string | null;
	/** @description Denormalized discriminator for where this task lives */
	category?: 'quick' | 'project' | 'event' | 'request' | 'team' | null;
	project?: HoaProject | string | null;
	project_event?: HoaProjectEvent | string | null;
	request?: HoaRequest | string | null;
	team?: HoaTeam | string | null;
	/** @required */
	organization: HoaOrganization | string;
	date_created?: string | null;
	date_updated?: string | null;
	user_created?: DirectusUser | string | null;
	/** @description The standing job this task was spawned from */
	responsibility?: HoaResponsibility | string | null;
	subtasks?: HoaTask[] | string[];
	assigned_to?: HoaTasksUser[] | string[];
}

export interface HoaTasksUser {
	/** @primaryKey */
	id: string;
	hoa_tasks_id?: HoaTask | string | null;
	directus_users_id?: DirectusUser | string | null;
}

export interface HoaTeamMember {
	/** @primaryKey */
	id: string;
	/** @required */
	team: HoaTeam | string;
	/** @required */
	user: DirectusUser | string;
	member?: HoaMember | string | null;
	role?: 'member' | 'lead' | null;
	/** @required */
	organization: HoaOrganization | string;
	date_created?: string | null;
	user_created?: DirectusUser | string | null;
}

export interface HoaTeam {
	/** @primaryKey */
	id: string;
	sort?: number | null;
	status?: 'active' | 'archived' | null;
	/** @description Free-text team name @required */
	name: string;
	/** @description Optional — grants manager rights on the matching request type */
	domain?: 'none' | 'violations' | 'arc' | 'maintenance' | 'finance' | 'general' | null;
	color?: string | null;
	icon?: string | null;
	description?: string | null;
	/** @required */
	organization: HoaOrganization | string;
	date_created?: string | null;
	user_created?: DirectusUser | string | null;
	members?: HoaTeamMember[] | string[];
}

export interface HoaTemplateBlock {
	/** @primaryKey */
	id: string;
	sort?: number | null;
	/** @required */
	template_id: HoaEmailTemplate | string;
	/** @required */
	block_id: HoaNewsletterBlock | string;
	instance_variables?: Record<string, any> | null;
	date_created?: string | null;
}

export interface HoaThreadFollow {
	/** @primaryKey */
	id: string;
	/** @description Unique: thread|user. @required */
	follow_key: string;
	/** @description The thread. @required */
	thread: HoaThread | string;
	/** @description The follower. @required */
	user: DirectusUser | string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description New activity since last_read_at. A muted row never turns unread. */
	unread?: boolean;
	/** @description Stop-following state. */
	muted?: boolean;
	/** @description Latest activity this person may see. */
	last_activity_at?: string | null;
	/** @description Who did the latest thing. */
	last_actor?: DirectusUser | string | null;
	/** @description When this person last opened the thread. */
	last_read_at?: string | null;
	/** @description The newest comment this person may read mentioned them. Cleared on read and by the next comment that does not. */
	mentioned?: boolean;
}

export interface HoaThread {
	/** @primaryKey */
	id: string;
	/** @description Unique: organization|target_collection|target_id. @required */
	thread_key: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The record's collection. @required */
	target_collection: string;
	/** @description The record's id (string to tolerate uuid/int keys). @required */
	target_id: string;
	/** @description The record's name, restamped on each new comment. */
	title?: string | null;
	/** @description Stamped on every write. */
	date_updated?: string | null;
}

export interface HoaUnit {
	/** @primaryKey */
	id: string;
	status?: 'active' | 'inactive' | 'archived';
	sort?: number | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	organization?: HoaOrganization | string | null;
	unit_number?: string | null;
	/** @description Who lives in this unit — drives the owner-occupancy stat on the public landing. */
	occupancy?: 'owner' | 'tenant' | 'vacant' | null;
	/** @description Percentage interest as the declaration states it, e.g. 3.5714. Empty: none defined. A ballot is weighted only when every active unit has one. */
	voting_weight?: number | null;
	/** @description Mailbox number for this unit. */
	mailbox?: string | null;
	/** @description Monthly dues for this unit */
	dues_rate?: number | null;
	/** @description { line1, line2, city, state, zip }. Written only by the app's server routes. */
	address?: Record<string, any> | null;
	/** @description The account number in the books it came from. Unique per community. */
	account_number?: string | null;
	members?: HoaMemberUnit[] | string[];
	leases?: HoaLease[] | string[];
}

export interface HoaVehicle {
	/** @primaryKey */
	id: string;
	status?: 'published' | 'draft' | 'archived';
	sort?: number | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	make?: string | null;
	model?: string | null;
	year?: string | null;
	license_plate?: string | null;
	image?: DirectusFile | string | null;
	member_id?: HoaMember | string | null;
	/** @description Tenancy (denormalized from member/unit) */
	organization?: HoaOrganization | string | null;
	/** @description The unit this record is tied to (persists across tenants) */
	unit_id?: HoaUnit | string | null;
	/** @description Registration / residency window start */
	start_date?: string | null;
	/** @description Set on move-out instead of deleting */
	end_date?: string | null;
	/** @description One of its unit's current spaces, or empty. Checked by the vehicle routes; cleared when the space is released or reassigned. Replaces parking_spot. */
	space?: HoaSpace | string | null;
	/** @description Vehicle color, e.g. Black. */
	color?: string | null;
}

export interface HoaVendor {
	/** @primaryKey */
	id: string;
	/** @description Vendor type @required */
	category: 'management' | 'attorney' | 'accountant' | 'insurance' | 'elevator' | 'landscaping' | 'plumbing' | 'electrical' | 'cleaning' | 'security' | 'pest_control' | 'hvac' | 'general_contractor' | 'other';
	/** @description Custom label when category is 'Other' */
	category_other?: string | null;
	status?: 'active' | 'inactive' | 'archived' | 'reference' | null;
	/** @description Visible in the member-facing vendor directory */
	show_to_members?: boolean | null;
	/** @description Company / firm name (primary label) */
	company?: string | null;
	/** @description Contact person (optional) */
	name?: string | null;
	email?: string | null;
	phone?: string | null;
	website?: string | null;
	address?: string | null;
	/** @description When this vendor started serving the community */
	active_since?: string | null;
	/** @description When the relationship ended (leave blank if current) */
	active_until?: string | null;
	notes?: string | null;
	sort?: number | null;
	/** @description MANAGEMENT vendors only: which inquiries route here */
	management_role?: 'rental_sales' | 'violations' | 'general' | null;
	/** @description MANAGEMENT vendors: email on a routed inquiry */
	notify_email?: boolean | null;
	/** @description MANAGEMENT vendors: in-app notify the linked login */
	notify_inapp?: boolean | null;
	/** @description Optional: linked login user (Property Manager) */
	user?: DirectusUser | string | null;
	/** @description Optional: linked member row */
	hoa_member?: HoaMember | string | null;
	/** @required */
	organization: HoaOrganization | string;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	/** @description When the current contract or insurance cover runs out (leave blank if none) */
	contract_end?: string | null;
	/** @description Usual expense category */
	default_category?: 'insurance' | 'landscaping' | 'utilities' | 'maintenance' | 'management' | 'professional' | 'admin' | 'taxes_licenses' | 'bank_fees' | 'reserve_projects' | 'amenities' | 'other' | 'loan_interest' | null;
	/** @description What they do, in the board's words: Cameras, Gates. */
	services?: string | null;
	/** @description Who suggested them. */
	referred_by?: string | null;
}

export interface JurisdictionRule {
	/** @primaryKey */
	id: string;
	/** @description US-FL; US for federal rows. @required */
	jurisdiction: string;
	/** @description Kind of community. @required */
	community_kind: 'condominium' | 'hoa' | 'cooperative' | 'any';
	/** @description Which rule (spec-month-close §10.2). @required */
	rule: string;
	/** @description First fiscal-year end it applies to. @required */
	effective_from: string;
	/** @description Last one; empty while current. */
	effective_to?: string | null;
	/** @description The rule's values, shaped per rule. */
	data?: Record<string, any> | null;
	/** @description e.g. s. 718.111(13), Fla. Stat. (2026). */
	citation?: string | null;
	/** @description Where the text was read. */
	source_url?: string | null;
	/** @description Who confirmed it. */
	confirmed?: 'confirm_with_counsel' | 'counsel' | 'cpa';
	/** @description Who confirmed. */
	confirmed_by?: string | null;
	/** @description When. */
	confirmed_on?: string | null;
	/** @description Open questions. */
	note?: string | null;
}

export interface LaunchKit {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description One current kit per community. */
	status?: 'current' | 'replaced';
	/** @description When the letters' figures were read. */
	as_of?: string | null;
	/** @description The email's subject. */
	subject?: string | null;
	/** @description The board's opening words. */
	intro?: string | null;
	/** @description The sign-off. */
	sign_off?: string | null;
	/** @description Households that get a letter. */
	households?: number | null;
	/** @description Households with no email. */
	letters_only?: number | null;
	/** @description [{ memberId, why }]: households with no pay link. */
	no_code?: Record<string, any> | null;
	/** @description To pay now, all households, in cents. */
	total_cents?: number | null;
	/** @description The letters as one PDF. */
	letters_file?: DirectusFile | string | null;
	/** @description When a letter was last previewed. */
	previewed_at?: string | null;
	/** @description Who previewed it. */
	previewed_by?: DirectusUser | string | null;
	/** @description The send, once sent. */
	email?: HoaEmail | string | null;
	/** @description Who made it. */
	created_by?: DirectusUser | string | null;
	date_created?: string | null;
}

export interface LedgerAccountLabel {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description Chart code. @required */
	account: string;
	/** @description The accountant's name for the line. @required */
	label: string;
	/** @description Their grouping. */
	group_label?: string | null;
	/** @description Order in reports. */
	sort?: number | null;
}

export interface LedgerBankCheck {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description YYYY-MM. @required */
	period: string;
	/** @description The account. @required */
	bank_account: BankAccount | string;
	/** @description <bank account>:<period>: one per account and month. @required */
	scope_key: string;
	/** @description The ledger's balance. */
	ledger_balance_cents?: number | null;
	/** @description The bank's balance. */
	bank_balance_cents?: number | null;
	/** @description Where the bank's balance came from. */
	bank_balance_source?: 'statement' | 'feed' | 'typed' | null;
	/** @description The uploaded statement. */
	statement_import?: BankStatementImport | string | null;
	/** @description The statement file. */
	statement_file?: DirectusFile | string | null;
	/** @description Who typed the balance. */
	typed_by?: DirectusUser | string | null;
	/** @description When. */
	typed_at?: string | null;
	/** @description Noted as on the way. */
	on_the_way_cents?: number | null;
	/** @description The items to look at and the noted ones, as they stood. */
	items?: Record<string, any> | null;
	/** @description The account agrees with the bank. */
	agrees?: boolean;
}

export interface LedgerEntry {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description Community-local day. @required */
	entry_date: string;
	/** @description YYYY-MM of entry_date. @required */
	period: string;
	/** @description What sort of entry. @required */
	kind: 'event' | 'reversal' | 'opening' | 'adjusting' | 'closing';
	/** @description The posting rule, L1 to L37. @required */
	rule: string;
	/** @description The posting table's version. @required */
	rules_version: number;
	/** @description The source row's collection; empty for adjusting and closing. */
	source_collection?: string | null;
	/** @description The source row's id. */
	source_id?: string | null;
	/** @description Replay key: <organization>:<rule>:<source_collection>:<source_id>[:<part>]. @required */
	source_key: string;
	/** @description The entry this reverses. */
	reverses?: LedgerEntry | string | null;
	/** @description YYYY-MM the entry belongs to when that month is signed off. */
	corrects_period?: string | null;
	/** @description Short, plain; no contact details. */
	memo?: string | null;
	/** @description Who made it. @required */
	made_by: 'app' | 'rebuild' | 'accountant' | 'board';
	/** @description The second person's approval, where one was needed. */
	approval?: MoneyApproval | string | null;
	/** @description The person behind an adjusting entry; empty for app entries. */
	author?: DirectusUser | string | null;
	/** @description When it was written. */
	created_at?: string | null;
}

export interface LedgerLine {
	/** @primaryKey */
	id: string;
	/** @description The entry. @required */
	entry: LedgerEntry | string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description From the entry. */
	entry_date?: string | null;
	/** @description From the entry. */
	period?: string | null;
	/** @description Order within the entry. */
	line_no?: number | null;
	/** @description The fund; never empty. @required */
	fund: FinanceFund | string;
	/** @description Chart code, e.g. 1100. @required */
	account: string;
	/** @description Signed whole cents; debit positive. @required */
	amount_cents: number;
	/** @description Required on 1000 lines. */
	bank_account?: BankAccount | string | null;
	/** @description Required on 1200, 1210, 2200, 2210. */
	counter_fund?: FinanceFund | string | null;
	/** @description Required on 1100 lines. */
	charge?: PaymentRequest | string | null;
	/** @description Required on 1100 and 2100 lines. */
	member?: HoaMember | string | null;
	/** @description From the charge. */
	unit?: HoaUnit | string | null;
	/** @description The loan a 2300 line is for. */
	loan?: HoaLoan | string | null;
}

export interface LedgerPeriod {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description YYYY-MM. @required */
	period: string;
	/** @description <organization>:<period>: one per community and month. @required */
	scope_key: string;
	/** @description Where the month is. */
	state?: 'open' | 'checked' | 'signed_off';
	/** @description Who marked it checked. */
	checked_by?: DirectusUser | string | null;
	/** @description When. */
	checked_at?: string | null;
	/** @description Who signed it off. */
	signed_by?: DirectusUser | string | null;
	/** @description When. */
	signed_at?: string | null;
	/** @description List: who, who agreed, when, why. */
	reopened?: Record<string, any> | null;
	/** @description A note. */
	note?: string | null;
}

export interface LedgerRebuild {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description When it started. */
	started_at?: string | null;
	/** @description When it finished. */
	finished_at?: string | null;
	/** @description The version it rebuilt to. */
	rules_version?: number | null;
	/** @description Nothing written. */
	dry_run?: boolean;
	/** @description Entries removed in open months. */
	entries_removed?: number | null;
	/** @description Entries written. */
	entries_written?: number | null;
	/** @description Months it would have changed but could not. */
	refused?: Record<string, any> | null;
	/** @description How it ended. */
	result?: string | null;
}

export interface LedgerYear {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The year it ends in. @required */
	fiscal_year: number;
	/** @description <organization>:<fiscal_year>: one per community and year. @required */
	scope_key: string;
	/** @description First day. */
	starts_on?: string | null;
	/** @description Last day. */
	ends_on?: string | null;
	/** @description Open until closed. */
	state?: 'open' | 'closed';
	/** @description The closing entry. */
	closing_entry?: LedgerEntry | string | null;
	/** @description Who closed it. */
	closed_by?: DirectusUser | string | null;
	/** @description When. */
	closed_at?: string | null;
	/** @description Annual revenue that sets the tier. */
	revenue_cents?: number | null;
	/** @description The report_tiers row used. */
	tier_rule?: JurisdictionRule | string | null;
	/** @description The tier code, copied at close. */
	tier?: string | null;
	/** @description How unpaid bills were handled. */
	unpaid_bills?: 'none' | 'entered' | 'left_to_accountant' | 'not_answered' | null;
	/** @description Per reserve fund: amount needed, method, date, interest policy, waived, straight-line estimate. */
	reserve_notes?: Record<string, any> | null;
	/** @description The year-end pack. */
	pack_file?: DirectusFile | string | null;
	/** @description When the pack was made. */
	pack_made_at?: string | null;
}

export interface MoneyApprovalDecision {
	/** @primaryKey */
	id: string;
	/** @required */
	approval: MoneyApproval | string;
	/** @description Who decided. */
	decided_by?: DirectusUser | string | null;
	/** @description The board office they held when they decided. */
	office?: string | null;
	decision?: 'approve' | 'reject';
	note?: string | null;
	/** @description {approval}:{decided_by}: one decision per person per approval. */
	unique_key?: string;
	date_created?: string | null;
}

export interface MoneyApproval {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	kind: 'spend' | 'void' | 'waive' | 'move' | 'transfer' | 'credit' | 'refund' | 'opening' | 'plan' | 'adjust' | 'reopen';
	/** @description The expense, for spend and void. */
	expense?: PaymentExpense | string | null;
	/** @description The owner charge, for waive. */
	charge?: PaymentRequest | string | null;
	/** @description Starts at 1; a change to the amount, vendor or payee opens the next. */
	round?: number;
	state?: 'pending' | 'approved' | 'rejected' | 'cannot_approve' | 'superseded';
	/** @description The rule's mode at the last decision (core/shared/money/approval-rule.ts). */
	mode?: 'committee' | 'majority' | null;
	/** @description Approvals the rule needed at the last decision. */
	needed?: number | null;
	/** @description Who asked for it. Never decides it. */
	requested_by?: DirectusUser | string | null;
	/** @description User ids who cannot decide: the requester and anyone who changed the amount, vendor or payee in this round. */
	excluded?: Record<string, any> | null;
	/** @description Why: for a void or a waiver. */
	reason?: string | null;
	date_created?: string | null;
	/** @description When it was approved, rejected or superseded. */
	decided_at?: string | null;
	/** @description A partial waiver's cut. Empty: all that remains. */
	amount?: number | null;
	/** @description A move's change: { member, unit, from_member, from_unit }. */
	proposed?: Record<string, any> | null;
	/** @description The fund transfer, for transfer. */
	transfer?: FundTransfer | string | null;
	/** @description For a credit. */
	member?: HoaMember | string | null;
	/** @description For a refund. */
	transaction?: PaymentTransaction | string | null;
	/** @description Refund lines. */
	lines?: Record<string, any> | null;
	/** @description When it was carried out. */
	executed_at?: string | null;
	/** @description { stripeRefundId?, transactionId?, error?, attempts } */
	execution?: Record<string, any> | null;
	/** @description For an opening adjustment. */
	opening_adjustment?: OpeningAdjustment | string | null;
	/** @description Replay key of the ask, <kind>:<clientKey>: a second submit finds this approval. */
	client_key?: string | null;
	/** @description The payment plan, for kind plan. */
	payment_plan?: PaymentPlan | string | null;
}

export interface MonthTotal {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description YYYY-MM. @required */
	month: string;
	/** @description "<organization>:<month>". @required */
	scope_key: string;
	/** @description [{ kind: income | expense, category, fund, amount }]. Keys from core/shared/finance/categories.ts; fund null: Operating. @required */
	lines: Record<string, any>;
	/** @description What the bank statement says the month ended with. @required */
	closing_balance: number;
	/** @description The month's bank statement. Who may open it is the report's own audience. */
	statement?: HoaFinancialReport | string | null;
	/** @description When the year was switched to recorded money. Empty: in use. */
	set_aside_at?: string | null;
	/** @description Who switched it. */
	set_aside_by?: DirectusUser | string | null;
	/** @description Why. */
	set_aside_reason?: string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface OpeningAdjustment {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description What it changes. @required */
	kind: 'fund' | 'statement' | 'owner';
	/** @description For fund and owner. */
	fund?: FinanceFund | string | null;
	/** @description Signed: + into the fund, the change to the total, or what the owner owes. */
	amount?: number;
	/** @description Of an old owner balance, the late fees, interest or costs. */
	fees_amount?: number | null;
	/** @description For owner. */
	member?: HoaMember | string | null;
	/** @description For owner. */
	unit?: HoaUnit | string | null;
	/** @description The year the CPA confirmed. */
	year?: number | null;
	/** @description Why. @required */
	reason: string;
	/** @description The CPA's letter, schedule or workpaper. */
	document?: DirectusFile | string | null;
	/** @description Where it is. */
	status?: 'proposed' | 'posted' | 'rejected' | 'withdrawn';
	/** @description The board's approval. */
	approval?: MoneyApproval | string | null;
	/** @description Who proposed it. */
	requested_by?: DirectusUser | string | null;
	/** @description When it was posted. */
	posted_at?: string | null;
	/** @description { chargeIds?, transactionId? } */
	posted_rows?: Record<string, any> | null;
	/** @description Replay key. */
	client_key?: string | null;
	date_created?: string | null;
	/** @description The worksheet year it came from. */
	past_year?: PastYear | string | null;
	/** @description The worksheet's figures when it was asked for. */
	worksheet_snapshot?: Record<string, any> | null;
}

export interface OpsAuditLog {
	/** @primaryKey */
	id: string;
	/** @required */
	occurred_at: string;
	/** @description A string, not an enum: later phases add values. @required */
	action: string;
	/** @description SET NULL on delete: the row outlives the account. */
	actor_user?: DirectusUser | string | null;
	/** @description app_admin or platform_support, as checked when it ran. */
	actor_role?: string;
	/** @description Denormalized on purpose. */
	actor_name?: string | null;
	actor_email?: string | null;
	/** @required */
	reason: string;
	/** @required */
	summary: string;
	/** @description SET NULL: a refund stays on record after the community is gone. */
	organization?: HoaOrganization | string | null;
	organization_name?: string | null;
	billing_account?: BillingAccount | string | null;
	stripe_mode?: string;
	stripe_ids?: Record<string, any> | null;
	amount_cents?: number | null;
	currency?: string | null;
	before?: Record<string, any> | null;
	after?: Record<string, any> | null;
	/** @description Unique: one submit is one row. */
	idempotency_key?: string;
	schema_version?: number;
	date_created?: string | null;
}

export interface OpsJobHeartbeat {
	/** @description The job key (core/shared/ops/jobs.ts). @primaryKey */
	id: string;
	last_started_at?: string | null;
	last_finished_at?: string | null;
	last_status?: string | null;
	last_via?: string | null;
	last_ok_at?: string | null;
	last_error?: string | null;
	last_summary?: Record<string, any> | null;
}

export interface OrgAuditLog {
	/** @primaryKey */
	id: string;
	/** @description The community this happened to. @required */
	organization: HoaOrganization | string;
	/** @description A string, not an enum: Phase 5 adds values and old readers must not break. @required */
	event_type: 'management_transition' | 'manager_onboarded' | 'admin_promoted';
	/** @description When it happened — not necessarily when the row was written. @required */
	occurred_at: string;
	/** @description Who did it. SET NULL on delete — the entry outlives the account. */
	actor_user?: DirectusUser | string | null;
	/** @description Denormalized on purpose: the row must still read correctly once the account is gone. */
	actor_name?: string | null;
	actor_email?: string | null;
	/** @description Who may see it. Phase 5's visibility-policy module decides this centrally. @required */
	visibility: 'owners' | 'board';
	/** @description The human sentence. Must make sense without this codebase. */
	summary?: string;
	/** @description The structured record of what changed. */
	payload?: Record<string, any> | null;
	/** @description Which payload shape this row holds. */
	schema_version?: number;
	date_created?: string | null;
}

export interface OversightGrant {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description A person holding it. */
	holder_member?: HoaMember | string | null;
	/** @description A group holding it. */
	holder_group?: OversightGroup | string | null;
	/** @description The grant. @required */
	grant: 'books_view' | 'month_check' | 'month_signoff' | 'adjust_approve' | 'transfer_approve';
	/** @description The named set it came from, for display. */
	preset?: string | null;
	/** @description Who gave it. */
	given_by?: DirectusUser | string | null;
	/** @description When it was written. */
	given_at?: string | null;
	/** @description Who ended it. */
	ended_by?: DirectusUser | string | null;
	/** @description When it ended. */
	ended_at?: string | null;
	/** @description A note. */
	note?: string | null;
}

export interface OversightGroupMember {
	/** @primaryKey */
	id: string;
	/** @description The group. @required */
	group: OversightGroup | string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The member. @required */
	member: HoaMember | string;
	/** @description Who added them. */
	added_by?: DirectusUser | string | null;
	/** @description When it was written. */
	added_at?: string | null;
	/** @description When they left. */
	ended_at?: string | null;
}

export interface OversightGroup {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description e.g. Finance committee. @required */
	name: string;
	/** @description What it is for. */
	purpose?: string | null;
	/** @description Who made it. */
	created_by?: DirectusUser | string | null;
	/** @description When it was written. */
	created_at?: string | null;
	/** @description When it ended. */
	ended_at?: string | null;
}

export interface PastHelper {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The helper's membership (active when granted). @required */
	member: HoaMember | string;
	/** @description The helper's login. */
	user?: DirectusUser | string | null;
	/** @description Read and note, or read, note and suggest labels. */
	level?: 'read_note' | 'suggest';
	/** @description When the access ends. */
	expires_at?: string | null;
	/** @description Who granted it. */
	granted_by?: DirectusUser | string | null;
	/** @description When it was last renewed. */
	renewed_at?: string | null;
	/** @description Who renewed it. */
	renewed_by?: DirectusUser | string | null;
	/** @description When it was taken back. */
	revoked_at?: string | null;
	/** @description Who took it back. */
	revoked_by?: DirectusUser | string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface PastQuestionRow {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The question. @required */
	question: PastQuestion | string;
	/** @description The past bank row; empty once its statement is removed. */
	row?: BankTransaction | string | null;
	/** @description The row's date, name and amount when asked. */
	row_text?: string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface PastQuestion {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description What is asked. */
	question?: string;
	/** @description The person asked. */
	asked_member?: HoaMember | string | null;
	/** @description Their login when asked. */
	asked_user?: DirectusUser | string | null;
	/** @description Who asked. */
	asked_by?: DirectusUser | string | null;
	/** @description Open until answered; closed once someone has read the answer. */
	state?: 'open' | 'answered' | 'closed';
	/** @description The past fiscal year it is about, if any. */
	year?: number | null;
	/** @description The bank account it is about, if any. */
	account?: BankAccount | string | null;
	/** @description The uploaded statement it is about, if any. */
	statement?: BankStatementImport | string | null;
	/** @description A file the asker attached. */
	file?: DirectusFile | string | null;
	/** @description The answer. */
	answer?: string | null;
	/** @description A file attached to the answer. */
	answer_file?: DirectusFile | string | null;
	/** @description Who typed the answer: the person asked, or whoever wrote it down for them. */
	answered_by?: DirectusUser | string | null;
	/** @description When it was answered. */
	answered_at?: string | null;
	/** @description The helper grant it was answered under, if any. */
	helper?: PastHelper | string | null;
	/** @description Who closed it. */
	closed_by?: DirectusUser | string | null;
	/** @description When it was closed. */
	closed_at?: string | null;
	/** @description Why it was closed; needed when there is no answer. */
	closed_note?: string | null;
	/** @description The question this follows up, if any. */
	follows?: PastQuestion | string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface PastRate {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description YYYY-MM. @required */
	from_month: string;
	/** @description A later rate replaces an earlier one of its own stream. */
	stream?: 'dues' | 'assessment';
	/** @description Which homes. */
	scope?: 'all' | 'group' | 'unit' | null;
	/** @description Unit ids. */
	units?: Record<string, any> | null;
	/** @description How it is split. */
	method?: 'equal' | 'unit_rate' | 'percent_interest' | null;
	/** @description The amount. */
	amount?: number | null;
	/** @description Per home, where they differ. */
	unit_amounts?: Record<string, any> | null;
	/** @description How often. */
	frequency?: 'monthly' | 'quarterly' | 'yearly' | 'once' | 'quarterly_monthly' | 'yearly_monthly' | null;
	/** @description For a once-only charge. */
	due_date?: string | null;
	/** @description What it was. */
	title?: string | null;
	/** @description [{ fundId, cents?, bps? }] */
	fund_lines?: Record<string, any> | null;
	/** @description From a record, or suggested from payments. */
	basis?: 'record' | 'from_payments' | null;
	/** @description The minutes or notice. */
	document?: DirectusFile | string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface PastReferenceRow {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The fiscal year. */
	year?: number | null;
	/** @description The home. */
	unit?: HoaUnit | string | null;
	/** @description The old ledger's date. */
	date?: string | null;
	/** @description The old ledger's words. */
	description?: string | null;
	/** @description Charged. */
	charged?: number | null;
	/** @description Paid. */
	paid?: number | null;
	/** @description The upload it came from, to remove one load whole. */
	import_key?: string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface PastRowNote {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The past bank row. @required */
	row: BankTransaction | string;
	/** @description The worksheet year, once made. */
	past_year?: PastYear | string | null;
	/** @description What the author knows about the row. */
	note?: string | null;
	/** @description Who wrote it. */
	author?: DirectusUser | string | null;
	/** @description The helper grant it was written under, if any. */
	helper?: PastHelper | string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface PastYearNote {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The fiscal year. */
	year?: number | null;
	/** @description The home. */
	unit?: HoaUnit | string | null;
	/** @description Who wrote it. */
	member?: HoaMember | string | null;
	/** @description What looks wrong. */
	note?: string | null;
	/** @description Their proof. */
	file?: DirectusFile | string | null;
	/** @description Open until answered. */
	state?: 'open' | 'answered';
	/** @description The answer. */
	answer?: string | null;
	/** @description Who answered. */
	answered_by?: DirectusUser | string | null;
	/** @description When it was answered. */
	answered_at?: string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface PastYear {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The year the fiscal year ends in. @required */
	year: number;
	/** @description "<organization>:<year>": one per community and year. @required */
	scope_key: string;
	/** @description Where the year's money comes from. */
	source?: 'statements' | 'reference_ledger';
	/** @description Working until closed. */
	state?: 'working' | 'closed';
	/** @description Per home, cents owed on the first day. */
	opening_owed?: Record<string, any> | null;
	/** @description Per fund, cents held on the first day. Typed, not from statements. */
	opening_funds?: Record<string, any> | null;
	/** @description Per home and month, the owed total (null: owes nothing). */
	overrides?: Record<string, any> | null;
	/** @description The old treasurer's totals, for comparison only (§8.1). */
	old_records?: Record<string, any> | null;
	/** @description When it was closed. */
	closed_at?: string | null;
	/** @description Who closed it. */
	closed_by?: DirectusUser | string | null;
	/** @description Why it was reopened. */
	reopened_reason?: string | null;
	/** @description When owners were shown it. */
	shared_at?: string | null;
	/** @description Who shared it. */
	shared_by?: DirectusUser | string | null;
	/** @description When sharing was taken back. */
	unshared_at?: string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	/** @description The last month owners see, YYYY-MM. Empty on a shared year: all of it. */
	shared_through?: string | null;
}

export interface PayeeMemory {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description The payee, in its comparable form. @required */
	payee_key: string;
	/** @description Money out or in. @required */
	direction: 'out' | 'in';
	/** @description organization:direction:payee_key. Set by the app. @required */
	key: string;
	/** @description The payee as last seen. */
	label?: string | null;
	/** @description What people answered, with counts. */
	answers?: Record<string, any> | null;
	/** @description Rows a person tagged. */
	total?: number;
	last_tagged_at?: string | null;
	/** @description When a person last changed the leading answer. */
	last_corrected_at?: string | null;
	/** @description The assistant's guess. Not evidence. */
	assistant?: Record<string, any> | null;
	/** @description The assistant has looked at this payee. */
	ai_checked_at?: string | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface PayLink {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	member: HoaMember | string;
	/** @description HMAC of the short code (§2.3). A database reader cannot rebuild a code. */
	code_hash?: string;
	source?: 'email' | 'statement' | 'letter' | 'staff';
	/** @description Equals the token's expiry. */
	expires_at?: string;
	/** @description Set when staff turn off this home's links. */
	revoked_at?: string | null;
	/** @description Who turned it off. */
	revoked_by?: DirectusUser | string | null;
	/** @description Emails and statements that carried it. */
	sent_count?: number;
	/** @description Opens, including email scanners that prefetch links. */
	opened_count?: number;
	/** @description Last open. */
	last_opened_at?: string | null;
	/** @description Payments that succeeded from it. */
	paid_count?: number;
	/** @description Last payment that succeeded. */
	last_paid_at?: string | null;
	/** @description [{ at }]: failed card payments, trimmed to 24 hours (§3.3). */
	card_failures?: Record<string, any> | null;
	date_created?: string | null;
}

export interface PaymentAllocation {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	transaction: PaymentTransaction | string;
	/** @description Null for credit rows. */
	payment_request?: PaymentRequest | string | null;
	/** @description Resolved at write time, never null. @required */
	fund: FinanceFund | string;
	/** @description Denormalized, for credits and statements. */
	member?: HoaMember | string | null;
	/** @description Credits are allocation kinds, not their own table (Q3). @required */
	kind: 'payment' | 'credit' | 'credit_applied' | 'refund';
	/** @description Negative for refund rows and for the credit side of credit_applied. @required */
	amount: number;
	/** @description The transaction's date (refund: the refund's date). @required */
	date: string;
	/** @description Refund rows: the Stripe charge id and refunded-to-date amount. Replay key with payment_request. */
	refund_ref?: string | null;
	date_created?: string | null;
	/** @description Replay key (core/shared/funds/dedupe.ts): pay:<transaction>:<charge|credit>, refund:<refund_ref>:<charge|credit:<fund>>, credit_applied:<transaction>:<held cents>:<charge|credit>. A second copy of a row is refused. */
	dedupe_key?: string | null;
	/** @description credit_applied:<transaction>:<held cents before>, on the first row of one application of held credit (applied once). */
	application_key?: string | null;
}

export interface PaymentDeposit {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Closed takes no payments; void only while empty. */
	status?: 'open' | 'closed' | 'void';
	/** @description The day it went to the bank; set on close. */
	deposit_date?: string | null;
	/** @description What the slip or bank says. Compared with the summed payments, never forced. */
	bank_total?: number | null;
	/** @description Slip number. */
	reference?: string | null;
	notes?: string | null;
	opened_by?: DirectusUser | string | null;
	closed_by?: DirectusUser | string | null;
	closed_at?: string | null;
	date_created?: string | null;
	date_updated?: string | null;
	/** @description The bank account this deposit was found on. */
	bank_account?: BankAccount | string | null;
}

export interface PaymentExpense {
	/** @primaryKey */
	id: string;
	status?: 'draft' | 'submitted' | 'approved' | 'rejected' | 'paid' | 'void' | null;
	category?: 'insurance' | 'landscaping' | 'utilities' | 'maintenance' | 'management' | 'professional' | 'admin' | 'taxes_licenses' | 'bank_fees' | 'reserve_projects' | 'amenities' | 'other' | 'loan_interest' | null;
	/** @required */
	title: string;
	/** @description Who was paid */
	vendor?: string | null;
	/** @description USD (decimal) @required */
	amount: number;
	expense_date?: string | null;
	paid_date?: string | null;
	description?: string | null;
	/** @description Internal notes */
	notes?: string | null;
	/** @description Receipt or invoice */
	receipt?: DirectusFile | string | null;
	/** @required */
	organization: HoaOrganization | string;
	sort?: number | null;
	date_created?: string | null;
	user_created?: DirectusUser | string | null;
	date_updated?: string | null;
	user_updated?: DirectusUser | string | null;
	/** @description Roll this expense up into a project's budget */
	project?: HoaProject | string | null;
	/** @description Who entered it. Never approves it. */
	entered_by?: DirectusUser | string | null;
	/** @description The current spend approval. */
	approval?: MoneyApproval | string | null;
	/** @description Who recorded it paid. */
	paid_by?: DirectusUser | string | null;
	/** @description Check number or transfer reference. */
	paid_reference?: string | null;
	/** @description Recorded paid before its approval was met. Stays true for good. */
	paid_without_approval?: boolean;
	void_reason?: string | null;
	/** @description Null reads as the organization's operating fund. */
	fund?: FinanceFund | string | null;
	/** @description The directory vendor paid. `vendor` keeps what was typed. */
	vendor_ref?: HoaVendor | string | null;
	/** @description Recorded from a bank debit, already paid. */
	paid_at_bank?: boolean;
	/** @description The first day it covers, when it covers more than a month. */
	covers_from?: string | null;
	/** @description The last day it covers. Changes no total. */
	covers_to?: string | null;
}

export interface PaymentMethod {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	member: HoaMember | string;
	/** @description Customer id on the org's CONNECTED account, not the platform account. */
	stripe_customer_id?: string | null;
	stripe_payment_method_id?: string | null;
	type?: 'card' | 'us_bank_account' | null;
	last4?: string | null;
	/** @description Card brand, or bank name for ACH. */
	brand?: string | null;
	is_autopay?: boolean | null;
	/** @description Day of month, 1–28, autopay charges this method. */
	autopay_day?: number | null;
	status?: 'active' | 'disabled' | null;
	sort?: number | null;
	date_created?: string | null;
	user_created?: DirectusUser | string | null;
	date_updated?: string | null;
	user_updated?: DirectusUser | string | null;
	/** @description What autopay may pay. */
	autopay_scope?: 'dues' | 'all';
	/** @description The most one autopay charge may be. Empty: none. */
	autopay_ceiling?: number | null;
	/** @description When the owner authorized autopay (Reg E 1005.10(b)). */
	autopay_authorized_at?: string | null;
	/** @description The exact words the owner agreed to; emailed as their copy. */
	autopay_authorization_text?: string | null;
}

export interface PaymentName {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description The unit that goes by this name. A name has a unit or a vendor, not both. */
	unit?: HoaUnit | string | null;
	/** @description The vendor that goes by this name. */
	vendor?: HoaVendor | string | null;
	/** @description As it appears at the bank. @required */
	name: string;
	/** @description The comparable form the app matches on. Set by the app. @required */
	key: string;
	/** @description Units only: this name holds title to the unit. A record; it grants nothing. */
	holds_title?: boolean;
	/** @description First day in use. Blank: not known. */
	start_date?: string | null;
	/** @description Last day in use. Blank: still used. Names are ended, never deleted. */
	end_date?: string | null;
	added_by?: DirectusUser | string | null;
	ended_by?: DirectusUser | string | null;
	/** @description When it was marked ended. */
	ended_at?: string | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface PaymentNotice {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Whose bill. */
	member?: HoaMember | string | null;
	unit?: HoaUnit | string | null;
	/** @description Where they sent it. */
	pay_to?: PayToAccount | string | null;
	/** @required */
	method: 'zelle' | 'check' | 'bill_pay' | 'wire' | 'other';
	/** @description Greater than zero (checked by the route). @required */
	amount: number;
	/** @description Not in the future, not over 60 days back. @required */
	sent_on: string;
	/** @description Confirmation or check number. */
	reference?: string | null;
	status?: 'open' | 'matched' | 'withdrawn' | 'dismissed';
	/** @description Set when matched. */
	transaction?: PaymentTransaction | string | null;
	settled_by?: DirectusUser | string | null;
	/** @description When it was matched, withdrawn or dismissed. */
	settled_at?: string | null;
	/** @description notice:<uuid>, the replay key. @required */
	client_key: string;
	/** @description Set in a second write (the app token is user_created). */
	created_by?: DirectusUser | string | null;
	date_created?: string | null;
}

export interface PaymentPlan {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description Who owes. */
	member?: HoaMember | string | null;
	/** @description Who owes, as named then. Kept if the member is deleted. */
	member_name?: string | null;
	/** @description The home. */
	unit?: HoaUnit | string | null;
	/** @description Where the plan is. */
	status?: 'asked' | 'active' | 'paid_off' | 'ended' | 'rejected' | 'withdrawn';
	/** @description <organization>:<member>:<unit> while asked or active; empty after. One open plan per home and owner. */
	open_key?: string | null;
	/** @description What the plan covered when asked, in cents. */
	total_cents?: number | null;
	/** @description [{ n, due, cents }]: as asked, then as settled at approval. */
	installments?: Record<string, any> | null;
	/** @description The charge ids the plan covered when asked. */
	covered?: Record<string, any> | null;
	/** @description [{ charge, fund, request_type, cents, amount_before }]: what approval took off each charge. */
	moved?: Record<string, any> | null;
	/** @description Autopay pays the installments. */
	autopay?: boolean;
	/** @description The owner's note to the board. */
	note?: string | null;
	/** @description The approval that decides the ask. */
	approval?: MoneyApproval | string | null;
	/** @description Who asked. */
	requested_by?: DirectusUser | string | null;
	/** @description When the board approved it. */
	approved_at?: string | null;
	/** @description When it was paid off or ended. */
	ended_at?: string | null;
	/** @description Why it ended early. */
	end_reason?: 'board' | 'sold' | null;
	/** @description The first late installment's due date. Empty: on track. */
	late_since?: string | null;
	/** @description [{ kind, n, at }]: what the owner and treasurer were told. */
	notices?: Record<string, any> | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface PaymentRequest {
	/** @primaryKey */
	id: string;
	sort?: number | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	status?: 'draft' | 'active' | 'paid' | 'partially_paid' | 'overdue' | 'canceled' | null;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	member: HoaMember | string;
	/** @required */
	request_type: 'monthly_dues' | 'assessment' | 'late_fee' | 'other' | 'fine' | 'interest' | 'collection_cost' | 'balance_forward';
	/** @required */
	title: string;
	description?: string | null;
	amount?: number | null;
	due_date?: string | null;
	amount_paid?: number | null;
	amount_remaining?: number | null;
	paid_at?: string | null;
	email_sent?: boolean | null;
	email_sent_at?: string | null;
	reminder_sent?: boolean | null;
	reminder_sent_at?: string | null;
	notes?: string | null;
	metadata?: 'json' | null;
	unit?: HoaUnit | string | null;
	period_start?: string | null;
	period_end?: string | null;
	/** @description Manual = created by a board member directly, not by this engine. */
	source?: 'schedule' | 'manual' | 'late_fee' | 'plan' | 'quickbooks' | 'bulk' | 'violation' | 'interest' | 'opening' | null;
	/** @description id of the schedule/charge/plan named by `source`. No FK: the target collection varies. */
	source_id?: string | null;
	/** @description The open or last waive approval. */
	waiver?: MoneyApproval | string | null;
	/** @description Withdrawn within 24 hours of being entered, before anything was paid or reminded. */
	withdrawn_at?: string | null;
	/** @description Who withdrew it. */
	withdrawn_by?: DirectusUser | string | null;
	withdrawn_reason?: string | null;
	/** @description Null reads as the organization's operating fund. */
	fund?: FinanceFund | string | null;
	/** @description Replay key for assessment-published charges (assessment:<key>:<member>:<unit>:<installment>); null for every other charge. */
	dedupe_key?: string | null;
	/** @description QuickBooks company id, on mirrored charges. */
	qbo_realm?: string | null;
	/** @description QuickBooks invoice id. The mirror keys on (qbo_realm, qbo_id); source_id stays a uuid. */
	qbo_id?: string | null;
	/** @description Who made the row. Null is from before the QuickBooks link. */
	origin?: 'app' | 'quickbooks' | null;
	transactions?: PaymentTransaction[] | string[];
}

export interface PaymentSchedule {
	/** @primaryKey */
	id: string;
	sort?: number | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	status?: 'active' | 'paused' | 'completed' | 'canceled' | null;
	organization?: HoaOrganization | string | null;
	member?: HoaMember | string | null;
	/** @required */
	title: string;
	description?: string | null;
	/** @required */
	amount: number;
	/** @required */
	frequency: 'monthly' | 'quarterly' | 'annually';
	/** @required */
	start_date: string;
	end_date?: string | null;
	/** @required */
	next_payment_date: string;
	total_payments_generated?: number | null;
	last_payment_gnerated_at?: string | null;
	/** @description Generation cadence. Existing `frequency` stays for display; the worker reads this. */
	cadence?: 'monthly' | 'quarterly' | 'semiannual' | 'annual' | null;
	amount_source?: 'fixed' | 'per_unit_rate' | 'ownership_pct' | null;
	/** @description { "all": true } or { "units": [unit ids] } */
	audience?: Record<string, any> | null;
	/** @description How many days before due_date a charge is generated. */
	generate_days_ahead?: number | null;
	/** @description YYYY-MM of the last period this schedule generated. Written by the worker; idempotency key. */
	last_generated_period?: string | null;
	/** @description Null reads as the organization's operating fund. */
	fund?: FinanceFund | string | null;
	/** @description How much each unit owes. */
	split_method?: 'equal' | 'unit_rate' | 'percent_interest' | null;
	/** @description Who in the unit pays it. */
	co_owner_split?: 'primary' | 'ownership';
	/** @description The wizard's set of per-fund schedules. */
	schedule_group?: string | null;
	/** @description A unit-rate group's share for this fund, in basis points. */
	fund_share_bps?: number | null;
	/** @description Who made it. */
	created_by?: DirectusUser | string | null;
	/** @description split_told: the periods the Treasurer was told a unit was skipped. */
	metadata?: Record<string, any> | null;
	/** @description Replay key: <schedule_group>:<fund> (one group per wizard submit). */
	dedupe_key?: string | null;
	/** @description Bill the period's amount (a quarter's, a year's) as monthly installments that add up exactly; the extra cents in the last month (PB.9a). */
	bill_monthly?: boolean;
}

export interface PaymentTransaction {
	/** @primaryKey */
	id: string;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	status?: 'pending' | 'succeeded' | 'failed' | 'canceled' | 'refunded' | null;
	organization?: HoaOrganization | string | null;
	member?: HoaMember | string | null;
	amount?: number | null;
	currency?: string | null;
	description?: string | null;
	/** @required */
	stripe_payment_intent_id: string;
	stripe_charge_id?: string | null;
	stripe_customer_id?: string | null;
	stripe_payment_method_id?: string | null;
	stripe_payment_method?: 'card' | 'us_bank_account' | null;
	last4?: string | null;
	receipt_url?: string | null;
	receipt_email?: string | null;
	processing_fee?: number | null;
	net_amount?: number | null;
	notes?: string | null;
	metadata?: 'json' | null;
	payment_request?: PaymentRequest | string | null;
	/** @description Null reads online (Stripe rows, old rows); the webhook leaves it null. */
	method?: 'online' | 'check' | 'zelle' | 'ach' | 'cash' | 'money_order' | 'wire' | 'other' | 'credit_memo' | null;
	/** @description Check or confirmation number, as written by the recorder. */
	reference?: string | null;
	/** @description Offline payments: the day it was received. Allocations are dated by it. */
	received_on?: string | null;
	/** @description The deposit this payment went to the bank in. */
	deposit?: PaymentDeposit | string | null;
	/** @description Who entered an offline payment (the app token is user_created). */
	recorded_by?: DirectusUser | string | null;
	/** @description QuickBooks company id, on mirrored payments. */
	qbo_realm?: string | null;
	/** @description QuickBooks entity id (Payment or CreditMemo). The mirror keys on (qbo_realm, qbo_id); stripe_payment_intent_id = qbo_<realm>_<Entity>_<id> stays the replay key. */
	qbo_id?: string | null;
	/** @description Fee the owner paid on top of dues. Never allocated. */
	convenience_fee?: number | null;
	/** @description Fee the community bore. */
	absorbed_fee?: number | null;
	/** @description The application_fee_amount taken on this payment. */
	platform_fee?: number | null;
	/** @description Stripe's cost, from the balance transaction. */
	stripe_fee?: number | null;
	/** @description Set when the payment goes processing (a bank debit in flight). */
	pending_since?: string | null;
	/** @description Dispute state, from the dispute webhooks. */
	disputed?: 'none' | 'open' | 'won' | 'lost';
	/** @description Stripe's livemode for this payment. False: a test payment, never platform revenue. Empty: written before this field. */
	livemode?: boolean | null;
	/** @description Fee given back by refunds. */
	fee_refunded?: number | null;
	/** @description The Stripe payout it arrived in. */
	payout?: StripePayout | string | null;
	/** @description The home it is for; empty when several, or not known. */
	unit?: HoaUnit | string | null;
	/** @description Received, nobody named yet. */
	unidentified?: boolean;
	/** @description When a payer was named. */
	assigned_at?: string | null;
	/** @description Who named them. */
	assigned_by?: DirectusUser | string | null;
	/** @description Replay key: bank_row:<bank row> on a payment recorded from a bank row (one payment per row). */
	dedupe_key?: string | null;
	/** @description When the money is in the Stripe balance, from the balance transaction. */
	available_on?: string | null;
	/** @description Stripe's balance transaction (txn_…) for this payment. */
	balance_transaction?: string | null;
	/** @description Who made the row. Null is from before the QuickBooks link. */
	origin?: 'app' | 'quickbooks' | null;
	/** @description G4 (call 43): the bank account a direct payment (Zelle, ACH, wire) was first posted to. Saved by the ledger writer, never by a person; later setting changes do not move it. Server token only. */
	landed_bank_account?: BankAccount | string | null;
}

export interface PayoutAccount {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description ba_… */
	stripe_external_account_id?: string | null;
	/** @description Last 4 of the account number. */
	last4?: string | null;
	/** @description The bank's name. */
	bank_name?: string | null;
	/** @description Stripe's default account for its currency. */
	is_default?: boolean;
	/** @description Waiting for Stripe, in use, refused a payout, or removed. */
	status?: 'pending' | 'active' | 'failing' | 'removed';
	/** @description Why the last payout to it failed. */
	failure_message?: string | null;
	/** @description The same account in the bank feed. */
	bank_account?: BankAccount | string | null;
	/** @description Live Stripe, not test. */
	livemode?: boolean;
	/** @description Who added it. */
	created_by?: DirectusUser | string | null;
	date_created?: string | null;
	/** @description When it was removed. */
	removed_at?: string | null;
}

export interface PayToAccount {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Staff only; members never see it. @required */
	name: string;
	/** @description The same account in the bank feed. */
	bank_account?: BankAccount | string | null;
	/** @description Exactly one among active rows (checked by the route). */
	is_default?: boolean;
	/** @description An email address or US phone number. */
	zelle_address?: string | null;
	/** @description The name the bank shows. */
	zelle_name?: string | null;
	/** @description The bank's own code image; never drawn by us. */
	zelle_qr?: DirectusFile | string | null;
	check_payee?: string | null;
	/** @description Lines separated by newlines. */
	check_address?: string | null;
	check_dropbox?: string | null;
	/** @description The account reference to quote in bank bill pay. */
	bill_pay_reference?: string | null;
	/** @description Empty reads Unit {unit}. */
	memo?: string | null;
	status?: 'active' | 'archived';
	/** @description Set when a detail members send money by changes. */
	details_changed_at?: string | null;
	details_changed_by?: DirectusUser | string | null;
	sort?: number | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface PhoneAccount {
	/** @primaryKey */
	id: string;
	/** @description One per community. @required */
	organization: HoaOrganization | string;
	/** @description AC… */
	twilio_subaccount_sid?: string | null;
	/** @description Sealed string from sealSecret, never the raw token. Not a conceal/hash field: those mask reads and break signature checks. */
	twilio_subaccount_token?: string | null;
	/** @description Which encryption key sealed the token. */
	key_version?: number | null;
	/** @description Suspended with the line; a 30-day hold. */
	twilio_subaccount_status?: 'active' | 'suspended' | null;
	/** @description Start of the 30-day hold. */
	suspended_at?: string | null;
	/** @description Null = the default limit, USD. */
	monthly_limit_usd?: number | null;
	/** @description The limit the two usage triggers were made for. */
	triggers_limit_usd?: number | null;
	/** @description UT… */
	alert_trigger_sid?: string | null;
	/** @description UT… */
	limit_trigger_sid?: string | null;
	/** @description UTC YYYY-MM. */
	usage_month?: string | null;
	/** @description Spend so far this month, USD. */
	usage_usd?: number | null;
	/** @description When the usage figures were last read. */
	usage_checked_at?: string | null;
	/** @description Equal to the current month: the 80% alert was sent. */
	alert_sent_month?: string | null;
	/** @description Equal to the current month: the line is blocked at the limit. */
	blocked_month?: string | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface PhoneCall {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	line?: PhoneLine | string | null;
	/** @description The caller's leg. @required */
	call_sid: string;
	/** @description As Twilio sent it. */
	from_number?: string | null;
	/** @required */
	outcome: 'missed' | 'answered' | 'voicemail' | 'blocked';
	entry?: PhoneDirectoryEntry | string | null;
	/** @description Label at the time, so the list still reads after an edit. */
	entry_label?: string | null;
	/** @description Set when the entry was a board seat. */
	board_title?: string | null;
	/** @description Who was rung, or would have been. */
	routed_member?: HoaMember | string | null;
	/** @description The person pressed 1. */
	accepted_at?: string | null;
	/** @description Seconds connected. */
	duration?: number | null;
	/** @description Set when the caller is sent to voicemail. */
	voicemail_for?: 'person' | 'admins' | null;
	/** @description RE… */
	recording_sid?: string | null;
	/** @description Seconds. */
	voicemail_duration?: number | null;
	/** @description What the caller said. Never exported. */
	transcription?: string | null;
	transcription_status?: 'pending' | 'completed' | 'failed' | null;
	/** @description The delivery claim. */
	notified_at?: string | null;
	/** @description First play by anyone allowed to hear it. */
	heard_at?: string | null;
	date_created?: string | null;
	/** @description A server is telling them now. Lapses after ten minutes. */
	notify_claimed_at?: string | null;
}

export interface PhoneDirectoryEntry {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	line: PhoneLine | string;
	/** @description 1 to 9. If two rows share a key, the older date_created wins. @required */
	menu_key: number;
	/** @description Spoken to the caller. @required */
	label: string;
	/** @required */
	target_kind: 'board_seat' | 'member' | 'number' | 'voicemail';
	/** @description Set only for a board seat. */
	board_title?: 'president' | 'vice_president' | 'secretary' | 'treasurer' | null;
	/** @description Set only for a member. */
	member?: HoaMember | string | null;
	/** @description E.164. Set only for a number. */
	number?: string | null;
	/** @description Off: not spoken, key not accepted. */
	active?: boolean;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface PhoneLine {
	/** @primaryKey */
	id: string;
	/** @description The unique index is what enforces one line per community. @required */
	organization: HoaOrganization | string;
	/** @required */
	state: 'pending' | 'active' | 'suspended' | 'released';
	/** @description A pending older than 5 minutes is stale. */
	state_changed_at?: string | null;
	/** @description E.164. Null when released; the wanted number while pending. */
	phone_number?: string | null;
	/** @description PN…. Null when released. */
	twilio_number_sid?: string | null;
	/** @description Null = the default greeting. */
	greeting_text?: string | null;
	/** @description Null = the default. */
	after_hours_text?: string | null;
	quiet_hours_enabled?: boolean;
	/** @description HH:mm, the community's time zone. */
	quiet_start?: string | null;
	/** @description HH:mm, the community's time zone. */
	quiet_end?: string | null;
	show_on_site?: boolean;
	/** @description standard, or a voice key from the spec's voice list. @required */
	voice: 'standard';
	/** @description Rendered prompt files. Never exported. */
	audio?: Record<string, any> | null;
	/** @description Who bought the line. A plain field: no second author write. */
	purchased_by?: DirectusUser | string | null;
	/** @description When the line was bought. */
	purchased_at?: string | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface ProjectHomeOwed {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The project. @required */
	project: HoaProject | string;
	/** @description The home. @required */
	unit: HoaUnit | string;
	/** @description What it still owed on that day, in dollars. */
	owed?: number;
	/** @description The day that was true. */
	owed_on?: string;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface ProjectPayment {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The project it paid for. @required */
	project: HoaProject | string;
	/** @description The past bank row; empty once its statement is removed. */
	row?: BankTransaction | string | null;
	/** @description The step it belongs to. */
	step?: HoaProjectEvent | string | null;
	/** @description The bank's date. */
	paid_on?: string;
	/** @description What of the row was for this project, in dollars, above zero. */
	amount?: number;
	/** @description What it was for: Roof contract, Permits. */
	label?: string;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface PushSubscription {
	/** @primaryKey */
	id: string;
	/** @description The signed-in member this browser belongs to. @required */
	user: DirectusUser | string;
	/** @description Push service URL issued by the browser. Unique — it identifies the subscription. @required */
	endpoint: string;
	/** @description Subscription public key (encryption). */
	p256dh?: string | null;
	/** @description Subscription auth secret (encryption). */
	auth?: string | null;
	/** @description Which browser/device this subscription is, so a member can recognize it. */
	user_agent?: string | null;
	/** @description Stamped on each successful send. Stale rows are pruning candidates. */
	last_used_at?: string | null;
	date_created?: string | null;
}

export interface QuickbooksAccountMap {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	link: QuickbooksLink | string;
	/** @description <link>:<role>:<fund or any>:<type or any> */
	map_key?: string;
	/** @required */
	role: 'item' | 'credit_item' | 'class' | 'location' | 'receivable' | 'clearing' | 'fee' | 'bank' | 'undeposited';
	fund?: FinanceFund | string | null;
	request_type?: string | null;
	/** @required */
	qbo_id: string;
	qbo_name?: string | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface QuickbooksCustomerMap {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	link: QuickbooksLink | string;
	/** @required */
	qbo_customer_id: string;
	display_name?: string | null;
	/** @description Snapshot for matching, so matching never calls Intuit. */
	address?: string | null;
	unit?: HoaUnit | string | null;
	/** @description The member billed. */
	member?: HoaMember | string | null;
	status?: 'unmatched' | 'suggested' | 'confirmed' | 'ignored';
	/** @description Match score, 0 to 100. */
	score?: number | null;
	confirmed_by?: DirectusUser | string | null;
	confirmed_at?: string | null;
	/** @description Set on confirm: the next pass mirrors this customer's held invoices. */
	needs_backfill?: boolean;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface QuickbooksFundMap {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	link: QuickbooksLink | string;
	/** @required */
	qbo_kind: 'class' | 'item';
	/** @required */
	qbo_id: string;
	qbo_name?: string | null;
	/** @description Null reads as Operating. */
	fund?: FinanceFund | string | null;
	/** @description Items only. Null reads as other. */
	request_type?: 'monthly_dues' | 'assessment' | 'late_fee' | 'other' | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface QuickbooksHold {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	link: QuickbooksLink | string;
	/** @description <realm>:<Entity>:<id> */
	hold_key?: string;
	/** @required */
	reason: 'possible_duplicate' | 'recorded_in_quickbooks' | 'billed_in_quickbooks' | 'changed_in_quickbooks' | 'deleted_in_quickbooks';
	qbo_entity?: string | null;
	qbo_id?: string | null;
	qbo_customer_id?: string | null;
	label?: string | null;
	amount?: number | null;
	day?: string | null;
	/** @description The payment it may duplicate, or that was changed. */
	transaction?: PaymentTransaction | string | null;
	charge?: PaymentRequest | string | null;
	status?: 'open' | 'settled';
	decision?: 'same' | 'separate' | 'ignore' | 'restore' | null;
	settled_by?: DirectusUser | string | null;
	settled_at?: string | null;
	date_created?: string | null;
}

export interface QuickbooksLink {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @description Null once disconnected or swept. */
	connection?: HoaConnection | string | null;
	/** @description QuickBooks company id. @required */
	realm_id: string;
	/** @description From CompanyInfo. @required */
	company_name: string;
	/** @required */
	environment: 'sandbox' | 'production' | 'demo';
	/** @description app_leads is refused until it is built. */
	mode?: 'quickbooks_leads' | 'app_leads';
	/** @description Frozen: disconnected or replaced; rows kept. One link not frozen per organization (route-checked). */
	status?: 'backfilling' | 'live' | 'failing' | 'frozen' | 'confirming';
	/** @description Company change: nothing dated before it is imported. */
	cutover_date?: string | null;
	/** @description { entity, startPosition }; null when the backfill is done. */
	backfill_cursor?: Record<string, any> | null;
	/** @description Next change-data-capture start. */
	cdc_since?: string | null;
	/** @description Set by the webhook, cleared by a pass. */
	dirty_since?: string | null;
	/** @description One writer per realm. */
	lease_until?: string | null;
	lease_owner?: string | null;
	/** @description Set in a second write: the app token is the author of a create. */
	connected_by?: DirectusUser | string | null;
	connected_at?: string | null;
	disconnected_by?: DirectusUser | string | null;
	disconnected_at?: string | null;
	last_run_at?: string | null;
	/** @description Our sentence, never Intuit's body. */
	last_error?: string | null;
	date_created?: string | null;
	date_updated?: string | null;
	/** @description Who records Zelle, checks and cash. */
	offline_recorder?: 'app' | 'bookkeeper';
	/** @description Nothing of ours dated before it is written. Null: writing not started. */
	push_from?: string | null;
	push_state?: 'off' | 'on' | 'paused';
	/** @description <environment>:<realm>; null once frozen; demo:<org> for the sample. */
	active_key?: string | null;
	/** @description { classes, locations }, from the company's preferences. */
	tracking?: Record<string, any> | null;
}

export interface QuickbooksOutbox {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	/** @required */
	link: QuickbooksLink | string;
	/** @required */
	kind: 'customer' | 'invoice' | 'invoice_update' | 'invoice_void' | 'payment' | 'money_back' | 'credit' | 'fee' | 'payout' | 'fund_transfer';
	/** @description The collection of our row. @required */
	source_collection: string;
	/** @description Our row. @required */
	source_id: string;
	/** @description One write per key: a replay writes nothing twice. */
	dedupe_key?: string;
	/** @description First 40 hex of SHA-256 of dedupe_key; sent as requestid. @required */
	request_id: string;
	/** @description Of the planned record, to see a later change. @required */
	payload_hash: string;
	amount?: number | null;
	day?: string | null;
	/** @description For the screen. */
	label?: string | null;
	status?: 'waiting' | 'sending' | 'unknown' | 'sent' | 'needs_person' | 'not_needed';
	/** @description A code; words are made on read. */
	reason?: string | null;
	attempts?: number;
	next_try?: string | null;
	/** @description Of the row while sending. */
	lease_until?: string | null;
	qbo_entity?: string | null;
	qbo_id?: string | null;
	sync_token?: string | null;
	sent_at?: string | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface QuickbooksSyncRun {
	/** @primaryKey */
	id: string;
	/** @required */
	organization: HoaOrganization | string;
	link?: QuickbooksLink | string | null;
	/** @required */
	trigger: 'connect' | 'cron' | 'webhook' | 'manual' | 'transition';
	/** @required */
	started_at: string;
	finished_at?: string | null;
	outcome?: 'ok' | 'partial' | 'rate_limited' | 'failed' | null;
	/** @description Intuit calls made. */
	calls?: number;
	/** @description { created, updated, voided, held, unmapped } */
	counts?: Record<string, any> | null;
	/** @description Our sentence, never Intuit's body. */
	error?: string | null;
	date_created?: string | null;
}

export interface RouteRun {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The day planned. */
	run_date?: string | null;
	/** @description <organization>:<day>:<n> */
	run_key?: string | null;
	/** @description The Stripe balance available when planned, in cents. */
	available_cents?: number | null;
	/** @description { routes, carried, unmapped, notOurs } */
	plan?: Record<string, any> | null;
	/** @description What the plan could not do. */
	problems?: Record<string, any> | null;
	/** @description How far the run got. */
	status?: 'planned' | 'sent' | 'partial' | 'held' | 'dry';
	date_created?: string | null;
}

export interface SetupImport {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description What was imported. */
	kind?: 'homes';
	/** @description Imported, or undone. */
	status?: 'imported' | 'undone';
	/** @description The file as uploaded. */
	file?: DirectusFile | string | null;
	/** @description The file's name. */
	file_name?: string | null;
	/** @description The file's SHA-256. */
	file_sha256?: string | null;
	/** @description Which column is which, offered again next time. */
	column_map?: Record<string, any> | null;
	/** @description Replay key, <organization>:<clientKey>. */
	client_key?: string | null;
	/** @description The plan the person checked. */
	fingerprint?: string | null;
	/** @description Homes and owners made, the same and changed. */
	counts?: Record<string, any> | null;
	/** @description { units, members, links }: the ids made, for Undo. */
	made?: Record<string, any> | null;
	/** @description The changes applied, with the old values. */
	changes?: Record<string, any> | null;
	/** @description The file's balance lines. */
	balances?: Record<string, any> | null;
	/** @description Who imported it. */
	created_by?: DirectusUser | string | null;
	date_created?: string | null;
	/** @description When it was undone. */
	undone_at?: string | null;
	/** @description Who undid it. */
	undone_by?: DirectusUser | string | null;
}

export interface StatementSend {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The household. */
	member?: HoaMember | string | null;
	/** @description <request key>:<member>: one statement per household per send. */
	send_key?: string;
	/** @description The statement's first day. */
	period_from?: string | null;
	/** @description The statement's last day. */
	period_to?: string | null;
	/** @description Sending until the email is handed off. */
	status?: 'sending' | 'sent' | 'failed';
	/** @description Who sent it. */
	sent_by?: DirectusUser | string | null;
	date_created?: string | null;
}

export interface StripePayout {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description po_… */
	stripe_payout_id?: string;
	/** @description The connected account. */
	stripe_account?: string | null;
	/** @description What reached the bank. */
	amount?: number | null;
	/** @description Stripe's status. */
	status?: 'pending' | 'in_transit' | 'paid' | 'failed' | 'canceled' | null;
	/** @description When Stripe expects it to arrive. */
	arrival_date?: string | null;
	/** @description Made by Stripe's schedule. */
	automatic?: boolean;
	/** @description Last 4 of the receiving account. */
	destination_last4?: string | null;
	/** @description The community's account that received it. */
	bank_account?: BankAccount | string | null;
	/** @description Charges in the payout. */
	gross?: number | null;
	/** @description Stripe fees. */
	fees?: number | null;
	/** @description Refunds. */
	refunds?: number | null;
	/** @description Anything else. */
	other?: number | null;
	/** @description The balance transactions in it. */
	items?: Record<string, any> | null;
	/** @description When the items were read from Stripe. */
	items_read_at?: string | null;
	/** @description Why it failed. */
	failure_message?: string | null;
	/** @description Live Stripe, not test. */
	livemode?: boolean;
	/** @description The bank line it matched. */
	bank_transaction?: BankTransaction | string | null;
	date_created?: string | null;
	/** @description The account a routed payout went to. */
	payout_account?: PayoutAccount | string | null;
	/** @description route:<organization>:<day>:<account> */
	route_key?: string | null;
	/** @description [{ fund, cents }]: what a routed payout carries. */
	route_lines?: Record<string, any> | null;
	/** @description QuickBooks company id, once written. */
	qbo_realm?: string | null;
	/** @description QuickBooks transfer id, once written. */
	qbo_id?: string | null;
}

export interface StripeWebhookEvent {
	/** @primaryKey */
	id: string;
	/** @description evt_… */
	stripe_event_id?: string;
	/** @description The event type. */
	type?: string | null;
	/** @description ev.account: the connected account, null for platform events. */
	account?: string | null;
	livemode?: boolean;
	/** @description pi_…, ch_…, dp_… */
	object_id?: string | null;
	/** @description The community the event names. Null for platform events. */
	organization?: HoaOrganization | string | null;
	status?: 'processing' | 'done' | 'failed' | 'refused' | 'ignored';
	/** @description Why it failed, was refused or ignored. */
	reason?: string | null;
	/** @description Account-guard facts. */
	details?: Record<string, any> | null;
	attempts?: number;
	/** @description When the current attempt claimed it. */
	received_at?: string | null;
	/** @description When it was done, refused or ignored. */
	finished_at?: string | null;
}

export interface SubscriptionPlan {
	/** @primaryKey */
	id: string;
	status?: 'published' | 'draft' | 'archived';
	sort?: number | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	name?: string | null;
	slug?: string | null;
	description?: string | null;
	price_monthly?: number | null;
	stripe_price_id_monthly?: string | null;
	stripe_price_id_yearly?: string | null;
	price_yearly?: number | null;
	features?: 'json' | null;
	max_members?: number | null;
	max_storage_gb?: number | null;
	max_documents?: number | null;
	is_active?: boolean | null;
	is_featured?: boolean | null;
	trial_days?: number | null;
	/** @description Monthly AI-credit allowance for this plan tier. */
	included_credits?: number;
	/** @description Band lower bound (units). */
	min_units?: number | null;
	/** @description Band upper bound (units). Null = no cap (Enterprise). */
	max_units?: number | null;
	/** @description Standard one-time setup fee (USD). */
	onboarding_fee?: number | null;
	/** @description Stripe one-time Price id for standard onboarding. */
	stripe_price_id_onboarding?: string | null;
	/** @description Display billing unit. Always 'building' — never 'unit'. */
	billing_unit?: string;
	/** @description Hide price, show 'Contact us' (Enterprise / Signature). */
	is_contact_only?: boolean;
}

export interface SupportMessage {
	/** @primaryKey */
	id: string;
	/** @description The request (CASCADE). */
	request?: SupportRequest | string;
	/** @description Who wrote it. SET NULL: author_name is kept. */
	author?: DirectusUser | string | null;
	author_name?: string | null;
	author_kind?: string;
	body?: string;
	internal?: boolean;
	attachments?: Record<string, any> | null;
	date_created?: string | null;
}

export interface SupportRequest {
	/** @primaryKey */
	id: string;
	/** @description The community it's about. SET NULL: the request outlives it. */
	organization?: HoaOrganization | string | null;
	/** @description The agency billing account it's about, if any. */
	billing_account?: BillingAccount | string | null;
	/** @description Who asked. SET NULL: the name and email below are kept. */
	requester?: DirectusUser | string | null;
	requester_name?: string | null;
	requester_email?: string | null;
	requester_roles?: Record<string, any> | null;
	category?: string;
	status?: string;
	priority?: string;
	subject?: string;
	page?: string | null;
	app_version?: string | null;
	source?: string;
	/** @description Unique: one automatic entry per cause. */
	auto_key?: string | null;
	last_message_at?: string | null;
	last_message_by?: string | null;
	closed_at?: string | null;
	date_created?: string | null;
	date_updated?: string | null;
}

export interface TransactionFileRow {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The document. @required */
	document: TransactionFile | string;
	/** @description The past bank row; empty once its statement is removed. */
	row?: BankTransaction | string | null;
	/** @description The row's date, name and amount when attached. */
	row_text?: string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface TransactionFile {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The document as uploaded. @required */
	file: DirectusFile | string;
	/** @description What it is. */
	kind?: 'invoice' | 'receipt' | 'check' | 'other';
	/** @description Owners may open it, once its month is shared with them. */
	owners_see?: boolean;
	/** @description Who last chose whether owners see it. */
	owners_see_by?: DirectusUser | string | null;
	/** @description When that was chosen. */
	owners_see_at?: string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface VendorContact {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The vendor. @required */
	vendor: HoaVendor | string;
	/** @description Their name. */
	name?: string;
	/** @description What they do there. */
	role?: string | null;
	/** @description Email. */
	email?: string | null;
	/** @description Phone. */
	phone?: string | null;
	/** @description Anything to remember. */
	note?: string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface VendorRecordPayment {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The contract, proposal or invoice. @required */
	record: VendorRecord | string;
	/** @description The past bank row; empty once its statement is removed. */
	row?: BankTransaction | string | null;
	/** @description The expense. */
	expense?: PaymentExpense | string | null;
	/** @description The payment's date, name and amount when connected. */
	row_text?: string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
}

export interface VendorRecord {
	/** @primaryKey */
	id: string;
	/** @description The community. @required */
	organization: HoaOrganization | string;
	/** @description The vendor. @required */
	vendor: HoaVendor | string;
	/** @description What it is. */
	kind?: 'proposal' | 'contract' | 'amendment' | 'invoice' | 'license' | 'insurance' | 'other';
	/** @description What it is for. */
	title?: string;
	/** @description What the board decided. */
	outcome?: 'unknown' | 'open' | 'accepted' | 'declined';
	/** @description The price, in dollars. */
	amount?: number | null;
	/** @description How often that price is paid. */
	amount_per?: 'once' | 'month' | 'quarter' | 'year';
	/** @description The date on it. */
	dated_on?: string | null;
	/** @description When it starts. */
	starts_on?: string | null;
	/** @description When it ends. */
	ends_on?: string | null;
	/** @description The terms worth remembering. */
	summary?: string | null;
	/** @description The document. */
	file?: DirectusFile | string | null;
	/** @description The project it was for. */
	project?: HoaProject | string | null;
	/** @description Set by an import, so running it again adds nothing twice. */
	import_key?: string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	user_updated?: DirectusUser | string | null;
	date_updated?: string | null;
	/** @description What happens when a contract ends. */
	renewal?: 'unknown' | 'ends' | 'renews';
	/** @description How many months each renewal lasts. */
	renews_months?: number | null;
	/** @description The last day to give notice, in days before the end. */
	notice_by_days?: number | null;
	/** @description The first day to give notice, in days before the end. */
	notice_from_days?: number | null;
	/** @description Someone else to tell about it. */
	also_tell?: DirectusUser | string | null;
	/** @description The last day of the term that was decided. */
	handled_term?: string | null;
	/** @description What was decided for that term. */
	handled_as?: 'kept' | 'notice' | 'done' | null;
	/** @description Who said so. */
	handled_by?: DirectusUser | string | null;
	/** @description When. */
	handled_at?: string | null;
}

export interface WaitlistSignup {
	/** @primaryKey */
	id: string;
	status?: 'new' | 'contacted' | 'qualified' | 'archived' | null;
	sort?: number | null;
	name?: string | null;
	/** @description Required. */
	email?: string | null;
	role?: 'board_member' | 'property_manager' | 'developer' | 'resident' | 'other' | null;
	association_name?: string | null;
	unit_count?: `0-30` | `31-60` | `61-100` | `101-200` | `200+` | null;
	city?: string | null;
	state?: string | null;
	/** @description Features the lead is most interested in. */
	interests?: string[] | null;
	/** @description What the lead wants to achieve. */
	goals?: string | null;
	/** @description Which marketing page the signup came from. */
	source_page?: string | null;
	user_agent?: string | null;
	date_created?: string | null;
}

export interface DirectusAccess {
	/** @primaryKey */
	id: string;
	role?: DirectusRole | string | null;
	user?: DirectusUser | string | null;
	policy?: DirectusPolicy | string;
	sort?: number | null;
}

export interface DirectusActivity {
	/** @primaryKey */
	id: number;
	action?: string;
	user?: DirectusUser | string | null;
	timestamp?: string;
	ip?: string | null;
	user_agent?: string | null;
	collection?: string;
	item?: string;
	origin?: string | null;
	revisions?: DirectusRevision[] | string[];
}

export interface DirectusCollection {
	/** @primaryKey */
	collection: string;
	icon?: string | null;
	note?: string | null;
	display_template?: string | null;
	hidden?: boolean;
	singleton?: boolean;
	translations?: Array<{ language: string; translation: string; singular: string; plural: string }> | null;
	archive_field?: string | null;
	archive_app_filter?: boolean;
	archive_value?: string | null;
	unarchive_value?: string | null;
	sort_field?: string | null;
	accountability?: 'all' | 'activity' | null | null;
	color?: string | null;
	item_duplication_fields?: 'json' | null;
	sort?: number | null;
	group?: DirectusCollection | string | null;
	collapse?: string;
	preview_url?: string | null;
	versioning?: boolean;
}

export interface DirectusComment {
	/** @primaryKey */
	id: string;
	collection?: DirectusCollection | string;
	item?: string;
	comment?: string;
	date_created?: string | null;
	date_updated?: string | null;
	user_created?: DirectusUser | string | null;
	user_updated?: DirectusUser | string | null;
}

export interface DirectusField {
	/** @primaryKey */
	id: number;
	collection?: DirectusCollection | string;
	field?: string;
	special?: string[] | null;
	interface?: string | null;
	options?: 'json' | null;
	display?: string | null;
	display_options?: 'json' | null;
	readonly?: boolean;
	hidden?: boolean;
	sort?: number | null;
	width?: string | null;
	translations?: 'json' | null;
	note?: string | null;
	conditions?: 'json' | null;
	required?: boolean | null;
	group?: DirectusField | string | null;
	validation?: 'json' | null;
	validation_message?: string | null;
	searchable?: boolean;
}

export interface DirectusFile {
	/** @primaryKey */
	id: string;
	storage?: string;
	filename_disk?: string | null;
	filename_download?: string;
	title?: string | null;
	type?: string | null;
	folder?: DirectusFolder | string | null;
	uploaded_by?: DirectusUser | string | null;
	created_on?: string;
	modified_by?: DirectusUser | string | null;
	modified_on?: string;
	charset?: string | null;
	filesize?: number | null;
	width?: number | null;
	height?: number | null;
	duration?: number | null;
	embed?: string | null;
	description?: string | null;
	location?: string | null;
	tags?: string[] | null;
	metadata?: 'json' | null;
	focal_point_x?: number | null;
	focal_point_y?: number | null;
	tus_id?: string | null;
	tus_data?: 'json' | null;
	uploaded_on?: string | null;
	/** @description How bright the photo is where floating controls sit (top and bottom thirds). Measured at upload; null = unknown. Written only by the app's server routes. */
	tone?: 'light' | 'dark' | null;
}

export interface DirectusFolder {
	/** @primaryKey */
	id: string;
	name?: string;
	parent?: DirectusFolder | string | null;
	/** @description Reverse of hoa_organizations.folder. File and folder permissions scope through it (scripts/lib/folder-org-filters.ts). */
	hoa_organizations?: HoaOrganization[] | string[];
}

export interface DirectusMigration {
	/** @primaryKey */
	version: string;
	name?: string;
	timestamp?: string | null;
}

export interface DirectusPermission {
	/** @primaryKey */
	id: number;
	collection?: string;
	action?: string;
	permissions?: 'json' | null;
	validation?: 'json' | null;
	presets?: 'json' | null;
	fields?: string[] | null;
	policy?: DirectusPolicy | string;
}

export interface DirectusPolicy {
	/** @primaryKey */
	id: string;
	/** @required */
	name: string;
	icon?: string;
	description?: string | null;
	ip_access?: string[] | null;
	enforce_tfa?: boolean;
	admin_access?: boolean;
	app_access?: boolean;
	permissions?: DirectusPermission[] | string[];
	users?: DirectusAccess[] | string[];
	roles?: DirectusAccess[] | string[];
}

export interface DirectusPreset {
	/** @primaryKey */
	id: number;
	bookmark?: string | null;
	user?: DirectusUser | string | null;
	role?: DirectusRole | string | null;
	collection?: string | null;
	search?: string | null;
	layout?: string | null;
	layout_query?: 'json' | null;
	layout_options?: 'json' | null;
	refresh_interval?: number | null;
	filter?: 'json' | null;
	icon?: string | null;
	color?: string | null;
}

export interface DirectusRelation {
	/** @primaryKey */
	id: number;
	many_collection?: string;
	many_field?: string;
	one_collection?: string | null;
	one_field?: string | null;
	one_collection_field?: string | null;
	one_allowed_collections?: string[] | null;
	junction_field?: string | null;
	sort_field?: string | null;
	one_deselect_action?: string;
}

export interface DirectusRevision {
	/** @primaryKey */
	id: number;
	activity?: DirectusActivity | string;
	collection?: string;
	item?: string;
	data?: 'json' | null;
	delta?: 'json' | null;
	parent?: DirectusRevision | string | null;
	version?: DirectusVersion | string | null;
}

export interface DirectusRole {
	/** @primaryKey */
	id: string;
	/** @required */
	name: string;
	icon?: string;
	description?: string | null;
	parent?: DirectusRole | string | null;
	children?: DirectusRole[] | string[];
	policies?: DirectusAccess[] | string[];
	users?: DirectusUser[] | string[];
}

export interface DirectusSession {
	/** @primaryKey */
	token: string;
	user?: DirectusUser | string | null;
	expires?: string;
	ip?: string | null;
	user_agent?: string | null;
	share?: DirectusShare | string | null;
	origin?: string | null;
	next_token?: string | null;
}

export interface DirectusSettings {
	/** @primaryKey */
	id: number;
	project_name?: string;
	project_url?: string | null;
	project_color?: string;
	project_logo?: DirectusFile | string | null;
	public_foreground?: DirectusFile | string | null;
	public_background?: DirectusFile | string | null;
	public_note?: string | null;
	auth_login_attempts?: number | null;
	auth_password_policy?: null | `/^.{8,}$/` | `/(?=^.{8,}$)(?=.*\\d)(?=.*[a-z])(?=.*[A-Z])(?=.*[!@#$%^&*()_+}{';'?>.<,])(?!.*\\s).*$/` | null;
	storage_asset_transform?: 'all' | 'none' | 'presets' | null;
	storage_asset_presets?: Array<{ key: string; fit: 'contain' | 'cover' | 'inside' | 'outside'; width: number; height: number; quality: number; withoutEnlargement: boolean; format: 'auto' | 'jpeg' | 'png' | 'webp' | 'tiff' | 'avif'; transforms: 'json' }> | null;
	custom_css?: string | null;
	storage_default_folder?: DirectusFolder | string | null;
	basemaps?: Array<{ name: string; type: 'raster' | 'tile' | 'style'; url: string; tileSize: number; attribution: string }> | null;
	mapbox_key?: string | null;
	module_bar?: 'json' | null;
	project_descriptor?: string | null;
	default_language?: string;
	custom_aspect_ratios?: Array<{ text: string; value: number }> | null;
	public_favicon?: DirectusFile | string | null;
	default_appearance?: 'auto' | 'light' | 'dark';
	default_theme_light?: string | null;
	theme_light_overrides?: 'json' | null;
	default_theme_dark?: string | null;
	theme_dark_overrides?: 'json' | null;
	report_error_url?: string | null;
	report_bug_url?: string | null;
	report_feature_url?: string | null;
	public_registration?: boolean;
	public_registration_verify_email?: boolean;
	public_registration_role?: DirectusRole | string | null;
	public_registration_email_filter?: 'json' | null;
	visual_editor_urls?: Array<{ url: string }> | null;
	project_id?: string | null;
	mcp_enabled?: boolean;
	mcp_allow_deletes?: boolean;
	mcp_prompts_collection?: string | null;
	mcp_system_prompt_enabled?: boolean;
	mcp_system_prompt?: string | null;
	project_owner?: string | null;
	project_usage?: string | null;
	org_name?: string | null;
	product_updates?: boolean | null;
	project_status?: string | null;
}

export interface DirectusUser {
	/** @primaryKey */
	id: string;
	first_name?: string | null;
	last_name?: string | null;
	email?: string | null;
	password?: string | null;
	location?: string | null;
	title?: string | null;
	description?: string | null;
	tags?: string[] | null;
	avatar?: DirectusFile | string | null;
	language?: string | null;
	tfa_secret?: string | null;
	status?: 'draft' | 'invited' | 'unverified' | 'active' | 'suspended' | 'archived';
	role?: DirectusRole | string | null;
	token?: string | null;
	last_access?: string | null;
	last_page?: string | null;
	provider?: string;
	external_identifier?: string | null;
	auth_data?: 'json' | null;
	email_notifications?: boolean | null;
	appearance?: null | 'auto' | 'light' | 'dark' | null;
	theme_dark?: string | null;
	theme_light?: string | null;
	theme_light_overrides?: 'json' | null;
	theme_dark_overrides?: 'json' | null;
	text_direction?: 'auto' | 'ltr' | 'rtl';
	/** @description Per-category email/bell toggles + digest settings. Managed from the account preferences UI. */
	notification_preferences?: Record<string, any> | null;
	/** @description Per-user workspace preferences (dock palette, position, labels, glass). Managed from the account menu's Dock appearance. */
	app_prefs?: Record<string, any> | null;
	/** @description Reverse of hoa_members.user. Required by permission filters that scope on $CURRENT_USER.hoa_members. */
	hoa_members?: HoaMember[] | string[];
	/** @description Reverse of billing_account_members.user. Required by permission filters that scope on $CURRENT_USER.billing_account_members. */
	billing_account_members?: BillingAccountMember[] | string[];
	/** @description Channels this user belongs to. Exists so permission filters can resolve $CURRENT_USER.channel_memberships.channel. */
	channel_memberships?: HoaChannelMember[] | string[];
	policies?: DirectusAccess[] | string[];
}

export interface DirectusWebhook {
	/** @primaryKey */
	id: number;
	name?: string;
	method?: null;
	url?: string;
	status?: 'active' | 'inactive';
	data?: boolean;
	actions?: 'create' | 'update' | 'delete';
	collections?: string[];
	headers?: Array<{ header: string; value: string }> | null;
	was_active_before_deprecation?: boolean;
	migrated_flow?: DirectusFlow | string | null;
}

export interface DirectusDashboard {
	/** @primaryKey */
	id: string;
	name?: string;
	icon?: string;
	note?: string | null;
	date_created?: string | null;
	user_created?: DirectusUser | string | null;
	color?: string | null;
	panels?: DirectusPanel[] | string[];
}

export interface DirectusPanel {
	/** @primaryKey */
	id: string;
	dashboard?: DirectusDashboard | string;
	name?: string | null;
	icon?: string | null;
	color?: string | null;
	show_header?: boolean;
	note?: string | null;
	type?: string;
	position_x?: number;
	position_y?: number;
	width?: number;
	height?: number;
	options?: 'json' | null;
	date_created?: string | null;
	user_created?: DirectusUser | string | null;
}

export interface DirectusNotification {
	/** @primaryKey */
	id: number;
	timestamp?: string | null;
	status?: string | null;
	recipient?: DirectusUser | string;
	sender?: DirectusUser | string | null;
	subject?: string;
	message?: string | null;
	collection?: string | null;
	item?: string | null;
}

export interface DirectusShare {
	/** @primaryKey */
	id: string;
	name?: string | null;
	collection?: DirectusCollection | string;
	item?: string;
	role?: DirectusRole | string | null;
	password?: string | null;
	user_created?: DirectusUser | string | null;
	date_created?: string | null;
	date_start?: string | null;
	date_end?: string | null;
	times_used?: number | null;
	max_uses?: number | null;
}

export interface DirectusFlow {
	/** @primaryKey */
	id: string;
	name?: string;
	icon?: string | null;
	color?: string | null;
	description?: string | null;
	status?: string;
	trigger?: string | null;
	accountability?: string | null;
	options?: 'json' | null;
	operation?: DirectusOperation | string | null;
	date_created?: string | null;
	user_created?: DirectusUser | string | null;
	operations?: DirectusOperation[] | string[];
}

export interface DirectusOperation {
	/** @primaryKey */
	id: string;
	name?: string | null;
	key?: string;
	type?: string;
	position_x?: number;
	position_y?: number;
	options?: 'json' | null;
	resolve?: DirectusOperation | string | null;
	reject?: DirectusOperation | string | null;
	flow?: DirectusFlow | string;
	date_created?: string | null;
	user_created?: DirectusUser | string | null;
}

export interface DirectusTranslation {
	/** @primaryKey */
	id: string;
	/** @required */
	language: string;
	/** @required */
	key: string;
	/** @required */
	value: string;
}

export interface DirectusVersion {
	/** @primaryKey */
	id: string;
	key?: string;
	name?: string | null;
	collection?: DirectusCollection | string;
	item?: string;
	hash?: string | null;
	date_created?: string | null;
	date_updated?: string | null;
	user_created?: DirectusUser | string | null;
	user_updated?: DirectusUser | string | null;
	delta?: 'json' | null;
}

export interface DirectusExtension {
	enabled?: boolean;
	/** @primaryKey */
	id: string;
	folder?: string;
	source?: string;
	bundle?: string | null;
}

export interface Schema {
	ai_actions: AiAction[];
	ai_activity: AiActivity[];
	ai_activity_views: AiActivityView[];
	ai_answer_cache: AiAnswerCache[];
	ai_context_snapshots: AiContextSnapshot[];
	ai_conversations: AiConversation[];
	ai_doc_chunks: AiDocChunk[];
	ai_ledger_chunks: AiLedgerChunk[];
	ai_memories: AiMemory[];
	ai_messages: AiMessage[];
	ai_notice_history: AiNoticeHistory[];
	ai_person_profiles: AiPersonProfile[];
	ai_settings_changes: AiSettingsChange[];
	ai_transactions: AiTransaction[];
	ai_wallets: AiWallet[];
	autopay_authorizations: AutopayAuthorization[];
	bank_accounts: BankAccount[];
	bank_row_lines: BankRowLine[];
	bank_statement_imports: BankStatementImport[];
	bank_transactions: BankTransaction[];
	billing_account_members: BillingAccountMember[];
	billing_accounts: BillingAccount[];
	block_hero: BlockHero[];
	block_settings: BlockSetting[];
	books_openings: BooksOpening[];
	budget_lines: BudgetLine[];
	budgets: Budget[];
	coupons: Coupon[];
	coupons_subscription_plans: CouponsSubscriptionPlan[];
	coupon_usage: CouponUsage[];
	external_ledger: ExternalLedger[];
	finance_funds: FinanceFund[];
	fund_transfers: FundTransfer[];
	hoa_acknowledgments: HoaAcknowledgment[];
	hoa_activity: HoaActivity[];
	hoa_amenities: HoaAmenity[];
	hoa_announcements: HoaAnnouncement[];
	hoa_area_grants: HoaAreaGrant[];
	hoa_board_approvals: HoaBoardApproval[];
	hoa_board_approval_votes: HoaBoardApprovalVote[];
	hoa_board_members: HoaBoardMember[];
	hoa_channel_members: HoaChannelMember[];
	hoa_channel_mentions: HoaChannelMention[];
	hoa_channel_messages: HoaChannelMessage[];
	hoa_channel_moderation_log: HoaChannelModerationLog[];
	hoa_channels: HoaChannel[];
	hoa_comment_reports: HoaCommentReport[];
	hoa_comments: HoaComment[];
	hoa_connections: HoaConnection[];
	hoa_connection_views: HoaConnectionView[];
	hoa_data_exports: HoaDataExport[];
	hoa_director_briefings: HoaDirectorBriefing[];
	hoa_director_minutes: HoaDirectorMinute[];
	hoa_director_sessions: HoaDirectorSession[];
	hoa_document_categories: HoaDocumentCategory[];
	hoa_documents: HoaDocument[];
	hoa_email_activity: HoaEmailActivity[];
	hoa_email_partials: HoaEmailPartial[];
	hoa_email_recipients: HoaEmailRecipient[];
	hoa_emails: HoaEmail[];
	hoa_email_send_leases: HoaEmailSendLease[];
	hoa_emails_files: HoaEmailsFile[];
	hoa_email_templates: HoaEmailTemplate[];
	hoa_financial_reports: HoaFinancialReport[];
	hoa_forms: HoaForm[];
	hoa_form_signatures: HoaFormSignature[];
	hoa_governance: HoaGovernance[];
	hoa_governing_audit_log: HoaGoverningAuditLog[];
	hoa_governing_documents: HoaGoverningDocument[];
	hoa_governing_pages: HoaGoverningPage[];
	hoa_governing_provision_links: HoaGoverningProvisionLink[];
	hoa_governing_provisions: HoaGoverningProvision[];
	hoa_governing_sources: HoaGoverningSource[];
	hoa_idea_categories: HoaIdeaCategory[];
	hoa_idea_events: HoaIdeaEvent[];
	hoa_idea_reports: HoaIdeaReport[];
	hoa_ideas: HoaIdea[];
	hoa_ideas_images: HoaIdeasImage[];
	hoa_idea_supports: HoaIdeaSupport[];
	hoa_invitations: HoaInvitation[];
	hoa_join_requests: HoaJoinRequest[];
	hoa_leases: HoaLease[];
	hoa_loan_entries: HoaLoanEntry[];
	hoa_loan_files: HoaLoanFile[];
	hoa_loans: HoaLoan[];
	hoa_loan_terms: HoaLoanTerm[];
	hoa_mailing_list_members: HoaMailingListMember[];
	hoa_mailing_lists: HoaMailingList[];
	hoa_meeting_attendees: HoaMeetingAttendee[];
	hoa_meeting_papers: HoaMeetingPaper[];
	hoa_meeting_rsvps: HoaMeetingRsvp[];
	hoa_meetings: HoaMeeting[];
	hoa_meetings_files: HoaMeetingsFile[];
	hoa_meetings_presentations: HoaMeetingsPresentation[];
	hoa_member_change_requests: HoaMemberChangeRequest[];
	hoa_member_restrictions: HoaMemberRestriction[];
	hoa_members: HoaMember[];
	hoa_member_units: HoaMemberUnit[];
	hoa_minutes_signatures: HoaMinutesSignature[];
	hoa_newsletter_blocks: HoaNewsletterBlock[];
	hoa_organizations: HoaOrganization[];
	hoa_pages: HoaPage[];
	hoa_pets: HoaPet[];
	hoa_poll_eligible_units: HoaPollEligibleUnit[];
	hoa_poll_options: HoaPollOption[];
	hoa_poll_options_attachments: HoaPollOptionsAttachment[];
	hoa_poll_options_images: HoaPollOptionsImage[];
	hoa_polls: HoaPoll[];
	hoa_poll_vote_log: HoaPollVoteLog[];
	hoa_poll_votes: HoaPollVote[];
	hoa_presence: HoaPresence[];
	hoa_presentations: HoaPresentation[];
	hoa_presentation_slides: HoaPresentationSlide[];
	hoa_project_events: HoaProjectEvent[];
	hoa_project_events_files: HoaProjectEventsFile[];
	hoa_projects: HoaProject[];
	hoa_projects_files: HoaProjectsFile[];
	hoa_projects_users: HoaProjectsUser[];
	hoa_projects_vendors: HoaProjectsVendor[];
	hoa_reactions: HoaReaction[];
	hoa_reminder_log: HoaReminderLog[];
	hoa_requests: HoaRequest[];
	hoa_responsibilities: HoaResponsibility[];
	hoa_responsibilities_files: HoaResponsibilitiesFile[];
	hoa_responsibility_assignees: HoaResponsibilityAssignee[];
	hoa_space_assignments: HoaSpaceAssignment[];
	hoa_space_maps: HoaSpaceMap[];
	hoa_spaces: HoaSpace[];
	hoa_space_types: HoaSpaceType[];
	hoa_statute_flags: HoaStatuteFlag[];
	hoa_statute_flags_provisions: HoaStatuteFlagsProvision[];
	hoa_statute_flags_references: HoaStatuteFlagsReference[];
	hoa_statute_references: HoaStatuteReference[];
	hoa_tasks: HoaTask[];
	hoa_tasks_users: HoaTasksUser[];
	hoa_team_members: HoaTeamMember[];
	hoa_teams: HoaTeam[];
	hoa_template_blocks: HoaTemplateBlock[];
	hoa_thread_follows: HoaThreadFollow[];
	hoa_threads: HoaThread[];
	hoa_units: HoaUnit[];
	hoa_vehicles: HoaVehicle[];
	hoa_vendors: HoaVendor[];
	jurisdiction_rules: JurisdictionRule[];
	launch_kits: LaunchKit[];
	ledger_account_labels: LedgerAccountLabel[];
	ledger_bank_checks: LedgerBankCheck[];
	ledger_entries: LedgerEntry[];
	ledger_lines: LedgerLine[];
	ledger_periods: LedgerPeriod[];
	ledger_rebuilds: LedgerRebuild[];
	ledger_years: LedgerYear[];
	money_approval_decisions: MoneyApprovalDecision[];
	money_approvals: MoneyApproval[];
	month_totals: MonthTotal[];
	opening_adjustments: OpeningAdjustment[];
	ops_audit_log: OpsAuditLog[];
	ops_job_heartbeats: OpsJobHeartbeat[];
	org_audit_log: OrgAuditLog[];
	oversight_grants: OversightGrant[];
	oversight_group_members: OversightGroupMember[];
	oversight_groups: OversightGroup[];
	past_helpers: PastHelper[];
	past_question_rows: PastQuestionRow[];
	past_questions: PastQuestion[];
	past_rates: PastRate[];
	past_reference_rows: PastReferenceRow[];
	past_row_notes: PastRowNote[];
	past_year_notes: PastYearNote[];
	past_years: PastYear[];
	payee_memory: PayeeMemory[];
	pay_links: PayLink[];
	payment_allocations: PaymentAllocation[];
	payment_deposits: PaymentDeposit[];
	payment_expenses: PaymentExpense[];
	payment_methods: PaymentMethod[];
	payment_names: PaymentName[];
	payment_notices: PaymentNotice[];
	payment_plans: PaymentPlan[];
	payment_requests: PaymentRequest[];
	payment_schedules: PaymentSchedule[];
	payment_transactions: PaymentTransaction[];
	payout_accounts: PayoutAccount[];
	pay_to_accounts: PayToAccount[];
	phone_accounts: PhoneAccount[];
	phone_calls: PhoneCall[];
	phone_directory_entries: PhoneDirectoryEntry[];
	phone_lines: PhoneLine[];
	project_home_owed: ProjectHomeOwed[];
	project_payments: ProjectPayment[];
	push_subscriptions: PushSubscription[];
	quickbooks_account_map: QuickbooksAccountMap[];
	quickbooks_customer_map: QuickbooksCustomerMap[];
	quickbooks_fund_map: QuickbooksFundMap[];
	quickbooks_holds: QuickbooksHold[];
	quickbooks_links: QuickbooksLink[];
	quickbooks_outbox: QuickbooksOutbox[];
	quickbooks_sync_runs: QuickbooksSyncRun[];
	route_runs: RouteRun[];
	setup_imports: SetupImport[];
	statement_sends: StatementSend[];
	stripe_payouts: StripePayout[];
	stripe_webhook_events: StripeWebhookEvent[];
	subscription_plans: SubscriptionPlan[];
	support_messages: SupportMessage[];
	support_requests: SupportRequest[];
	transaction_file_rows: TransactionFileRow[];
	transaction_files: TransactionFile[];
	vendor_contacts: VendorContact[];
	vendor_record_payments: VendorRecordPayment[];
	vendor_records: VendorRecord[];
	waitlist_signups: WaitlistSignup[];
	directus_access: DirectusAccess[];
	directus_activity: DirectusActivity[];
	directus_collections: DirectusCollection[];
	directus_comments: DirectusComment[];
	directus_fields: DirectusField[];
	directus_files: DirectusFile[];
	directus_folders: DirectusFolder[];
	directus_migrations: DirectusMigration[];
	directus_permissions: DirectusPermission[];
	directus_policies: DirectusPolicy[];
	directus_presets: DirectusPreset[];
	directus_relations: DirectusRelation[];
	directus_revisions: DirectusRevision[];
	directus_roles: DirectusRole[];
	directus_sessions: DirectusSession[];
	directus_settings: DirectusSettings;
	directus_users: DirectusUser[];
	directus_webhooks: DirectusWebhook[];
	directus_dashboards: DirectusDashboard[];
	directus_panels: DirectusPanel[];
	directus_notifications: DirectusNotification[];
	directus_shares: DirectusShare[];
	directus_flows: DirectusFlow[];
	directus_operations: DirectusOperation[];
	directus_translations: DirectusTranslation[];
	directus_versions: DirectusVersion[];
	directus_extensions: DirectusExtension[];
}

export enum CollectionNames {
	ai_actions = 'ai_actions',
	ai_activity = 'ai_activity',
	ai_activity_views = 'ai_activity_views',
	ai_answer_cache = 'ai_answer_cache',
	ai_context_snapshots = 'ai_context_snapshots',
	ai_conversations = 'ai_conversations',
	ai_doc_chunks = 'ai_doc_chunks',
	ai_ledger_chunks = 'ai_ledger_chunks',
	ai_memories = 'ai_memories',
	ai_messages = 'ai_messages',
	ai_notice_history = 'ai_notice_history',
	ai_person_profiles = 'ai_person_profiles',
	ai_settings_changes = 'ai_settings_changes',
	ai_transactions = 'ai_transactions',
	ai_wallets = 'ai_wallets',
	autopay_authorizations = 'autopay_authorizations',
	bank_accounts = 'bank_accounts',
	bank_row_lines = 'bank_row_lines',
	bank_statement_imports = 'bank_statement_imports',
	bank_transactions = 'bank_transactions',
	billing_account_members = 'billing_account_members',
	billing_accounts = 'billing_accounts',
	block_hero = 'block_hero',
	block_settings = 'block_settings',
	books_openings = 'books_openings',
	budget_lines = 'budget_lines',
	budgets = 'budgets',
	coupons = 'coupons',
	coupons_subscription_plans = 'coupons_subscription_plans',
	coupon_usage = 'coupon_usage',
	external_ledger = 'external_ledger',
	finance_funds = 'finance_funds',
	fund_transfers = 'fund_transfers',
	hoa_acknowledgments = 'hoa_acknowledgments',
	hoa_activity = 'hoa_activity',
	hoa_amenities = 'hoa_amenities',
	hoa_announcements = 'hoa_announcements',
	hoa_area_grants = 'hoa_area_grants',
	hoa_board_approvals = 'hoa_board_approvals',
	hoa_board_approval_votes = 'hoa_board_approval_votes',
	hoa_board_members = 'hoa_board_members',
	hoa_channel_members = 'hoa_channel_members',
	hoa_channel_mentions = 'hoa_channel_mentions',
	hoa_channel_messages = 'hoa_channel_messages',
	hoa_channel_moderation_log = 'hoa_channel_moderation_log',
	hoa_channels = 'hoa_channels',
	hoa_comment_reports = 'hoa_comment_reports',
	hoa_comments = 'hoa_comments',
	hoa_connections = 'hoa_connections',
	hoa_connection_views = 'hoa_connection_views',
	hoa_data_exports = 'hoa_data_exports',
	hoa_director_briefings = 'hoa_director_briefings',
	hoa_director_minutes = 'hoa_director_minutes',
	hoa_director_sessions = 'hoa_director_sessions',
	hoa_document_categories = 'hoa_document_categories',
	hoa_documents = 'hoa_documents',
	hoa_email_activity = 'hoa_email_activity',
	hoa_email_partials = 'hoa_email_partials',
	hoa_email_recipients = 'hoa_email_recipients',
	hoa_emails = 'hoa_emails',
	hoa_email_send_leases = 'hoa_email_send_leases',
	hoa_emails_files = 'hoa_emails_files',
	hoa_email_templates = 'hoa_email_templates',
	hoa_financial_reports = 'hoa_financial_reports',
	hoa_forms = 'hoa_forms',
	hoa_form_signatures = 'hoa_form_signatures',
	hoa_governance = 'hoa_governance',
	hoa_governing_audit_log = 'hoa_governing_audit_log',
	hoa_governing_documents = 'hoa_governing_documents',
	hoa_governing_pages = 'hoa_governing_pages',
	hoa_governing_provision_links = 'hoa_governing_provision_links',
	hoa_governing_provisions = 'hoa_governing_provisions',
	hoa_governing_sources = 'hoa_governing_sources',
	hoa_idea_categories = 'hoa_idea_categories',
	hoa_idea_events = 'hoa_idea_events',
	hoa_idea_reports = 'hoa_idea_reports',
	hoa_ideas = 'hoa_ideas',
	hoa_ideas_images = 'hoa_ideas_images',
	hoa_idea_supports = 'hoa_idea_supports',
	hoa_invitations = 'hoa_invitations',
	hoa_join_requests = 'hoa_join_requests',
	hoa_leases = 'hoa_leases',
	hoa_loan_entries = 'hoa_loan_entries',
	hoa_loan_files = 'hoa_loan_files',
	hoa_loans = 'hoa_loans',
	hoa_loan_terms = 'hoa_loan_terms',
	hoa_mailing_list_members = 'hoa_mailing_list_members',
	hoa_mailing_lists = 'hoa_mailing_lists',
	hoa_meeting_attendees = 'hoa_meeting_attendees',
	hoa_meeting_papers = 'hoa_meeting_papers',
	hoa_meeting_rsvps = 'hoa_meeting_rsvps',
	hoa_meetings = 'hoa_meetings',
	hoa_meetings_files = 'hoa_meetings_files',
	hoa_meetings_presentations = 'hoa_meetings_presentations',
	hoa_member_change_requests = 'hoa_member_change_requests',
	hoa_member_restrictions = 'hoa_member_restrictions',
	hoa_members = 'hoa_members',
	hoa_member_units = 'hoa_member_units',
	hoa_minutes_signatures = 'hoa_minutes_signatures',
	hoa_newsletter_blocks = 'hoa_newsletter_blocks',
	hoa_organizations = 'hoa_organizations',
	hoa_pages = 'hoa_pages',
	hoa_pets = 'hoa_pets',
	hoa_poll_eligible_units = 'hoa_poll_eligible_units',
	hoa_poll_options = 'hoa_poll_options',
	hoa_poll_options_attachments = 'hoa_poll_options_attachments',
	hoa_poll_options_images = 'hoa_poll_options_images',
	hoa_polls = 'hoa_polls',
	hoa_poll_vote_log = 'hoa_poll_vote_log',
	hoa_poll_votes = 'hoa_poll_votes',
	hoa_presence = 'hoa_presence',
	hoa_presentations = 'hoa_presentations',
	hoa_presentation_slides = 'hoa_presentation_slides',
	hoa_project_events = 'hoa_project_events',
	hoa_project_events_files = 'hoa_project_events_files',
	hoa_projects = 'hoa_projects',
	hoa_projects_files = 'hoa_projects_files',
	hoa_projects_users = 'hoa_projects_users',
	hoa_projects_vendors = 'hoa_projects_vendors',
	hoa_reactions = 'hoa_reactions',
	hoa_reminder_log = 'hoa_reminder_log',
	hoa_requests = 'hoa_requests',
	hoa_responsibilities = 'hoa_responsibilities',
	hoa_responsibilities_files = 'hoa_responsibilities_files',
	hoa_responsibility_assignees = 'hoa_responsibility_assignees',
	hoa_space_assignments = 'hoa_space_assignments',
	hoa_space_maps = 'hoa_space_maps',
	hoa_spaces = 'hoa_spaces',
	hoa_space_types = 'hoa_space_types',
	hoa_statute_flags = 'hoa_statute_flags',
	hoa_statute_flags_provisions = 'hoa_statute_flags_provisions',
	hoa_statute_flags_references = 'hoa_statute_flags_references',
	hoa_statute_references = 'hoa_statute_references',
	hoa_tasks = 'hoa_tasks',
	hoa_tasks_users = 'hoa_tasks_users',
	hoa_team_members = 'hoa_team_members',
	hoa_teams = 'hoa_teams',
	hoa_template_blocks = 'hoa_template_blocks',
	hoa_thread_follows = 'hoa_thread_follows',
	hoa_threads = 'hoa_threads',
	hoa_units = 'hoa_units',
	hoa_vehicles = 'hoa_vehicles',
	hoa_vendors = 'hoa_vendors',
	jurisdiction_rules = 'jurisdiction_rules',
	launch_kits = 'launch_kits',
	ledger_account_labels = 'ledger_account_labels',
	ledger_bank_checks = 'ledger_bank_checks',
	ledger_entries = 'ledger_entries',
	ledger_lines = 'ledger_lines',
	ledger_periods = 'ledger_periods',
	ledger_rebuilds = 'ledger_rebuilds',
	ledger_years = 'ledger_years',
	money_approval_decisions = 'money_approval_decisions',
	money_approvals = 'money_approvals',
	month_totals = 'month_totals',
	opening_adjustments = 'opening_adjustments',
	ops_audit_log = 'ops_audit_log',
	ops_job_heartbeats = 'ops_job_heartbeats',
	org_audit_log = 'org_audit_log',
	oversight_grants = 'oversight_grants',
	oversight_group_members = 'oversight_group_members',
	oversight_groups = 'oversight_groups',
	past_helpers = 'past_helpers',
	past_question_rows = 'past_question_rows',
	past_questions = 'past_questions',
	past_rates = 'past_rates',
	past_reference_rows = 'past_reference_rows',
	past_row_notes = 'past_row_notes',
	past_year_notes = 'past_year_notes',
	past_years = 'past_years',
	payee_memory = 'payee_memory',
	pay_links = 'pay_links',
	payment_allocations = 'payment_allocations',
	payment_deposits = 'payment_deposits',
	payment_expenses = 'payment_expenses',
	payment_methods = 'payment_methods',
	payment_names = 'payment_names',
	payment_notices = 'payment_notices',
	payment_plans = 'payment_plans',
	payment_requests = 'payment_requests',
	payment_schedules = 'payment_schedules',
	payment_transactions = 'payment_transactions',
	payout_accounts = 'payout_accounts',
	pay_to_accounts = 'pay_to_accounts',
	phone_accounts = 'phone_accounts',
	phone_calls = 'phone_calls',
	phone_directory_entries = 'phone_directory_entries',
	phone_lines = 'phone_lines',
	project_home_owed = 'project_home_owed',
	project_payments = 'project_payments',
	push_subscriptions = 'push_subscriptions',
	quickbooks_account_map = 'quickbooks_account_map',
	quickbooks_customer_map = 'quickbooks_customer_map',
	quickbooks_fund_map = 'quickbooks_fund_map',
	quickbooks_holds = 'quickbooks_holds',
	quickbooks_links = 'quickbooks_links',
	quickbooks_outbox = 'quickbooks_outbox',
	quickbooks_sync_runs = 'quickbooks_sync_runs',
	route_runs = 'route_runs',
	setup_imports = 'setup_imports',
	statement_sends = 'statement_sends',
	stripe_payouts = 'stripe_payouts',
	stripe_webhook_events = 'stripe_webhook_events',
	subscription_plans = 'subscription_plans',
	support_messages = 'support_messages',
	support_requests = 'support_requests',
	transaction_file_rows = 'transaction_file_rows',
	transaction_files = 'transaction_files',
	vendor_contacts = 'vendor_contacts',
	vendor_record_payments = 'vendor_record_payments',
	vendor_records = 'vendor_records',
	waitlist_signups = 'waitlist_signups',
	directus_access = 'directus_access',
	directus_activity = 'directus_activity',
	directus_collections = 'directus_collections',
	directus_comments = 'directus_comments',
	directus_fields = 'directus_fields',
	directus_files = 'directus_files',
	directus_folders = 'directus_folders',
	directus_migrations = 'directus_migrations',
	directus_permissions = 'directus_permissions',
	directus_policies = 'directus_policies',
	directus_presets = 'directus_presets',
	directus_relations = 'directus_relations',
	directus_revisions = 'directus_revisions',
	directus_roles = 'directus_roles',
	directus_sessions = 'directus_sessions',
	directus_settings = 'directus_settings',
	directus_users = 'directus_users',
	directus_webhooks = 'directus_webhooks',
	directus_dashboards = 'directus_dashboards',
	directus_panels = 'directus_panels',
	directus_notifications = 'directus_notifications',
	directus_shares = 'directus_shares',
	directus_flows = 'directus_flows',
	directus_operations = 'directus_operations',
	directus_translations = 'directus_translations',
	directus_versions = 'directus_versions',
	directus_extensions = 'directus_extensions'
}