/**
 * useUnitRecords — occupants, pets, vehicles and leases tied to a single unit,
 * split into Current vs History (Phase 6, Track 1).
 *
 * Reads go through the role-aware server route (server/api/hoa/units/records):
 * admins & active board members see every record on the unit; owners/tenants see
 * only records overlapping their own occupancy windows. Writes are admin-only.
 * Pets, vehicles and leases go through POST and PATCH on the same route, which
 * check the unit, the people, the photo and the lease document are this
 * community's (Directus cannot: core/shared/units/record-writes.ts).
 *
 * History UX rule: on turnover we set end_date + status=archived rather than
 * deleting, so a unit's history is always answerable.
 */

export interface UnitRecordMember {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  member_type?: string | null;
  email?: string | null;
}

export interface OccupantRecord {
  id: string;
  is_primary_unit?: boolean | null;
  ownership_percentage?: number | null;
  start_date?: string | null;
  end_date?: string | null;
  /** This link's own residency; the member's `member_type` is only the fallback. */
  member_type?: string | null;
  /** What a representative is to the owner (a label). */
  acts_as?: string | null;
  /** An owner's representative's authority, for admins and the board only. */
  can_vote?: boolean | null;
  can_manage_billing?: boolean | null;
  authorized_by?: string | null;
  authorized_on?: string | null;
  member_id?: UnitRecordMember | null;
}

export interface PetRecord {
  id: string;
  name?: string | null;
  type?: string | null;
  breed?: string | null;
  weight?: string | null;
  image?: string | null;
  status?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  member_id?: UnitRecordMember | null;
}

export interface VehicleRecord {
  id: string;
  make?: string | null;
  model?: string | null;
  color?: string | null;
  year?: string | null;
  license_plate?: string | null;
  /** One of the unit's current spaces (the records route reads its label on the app token). */
  space?: { id: string; label: string } | null;
  image?: string | null;
  status?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  member_id?: UnitRecordMember | null;
}

export interface LeaseRecord {
  id: string;
  status?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  rent_amount?: number | null;
  deposit_amount?: number | null;
  document?: string | null;
  notes?: string | null;
  tenant?: UnitRecordMember | null;
  owner?: UnitRecordMember | null;
  /** An owner's report invited this tenant; set until they join. */
  invited_tenant?: { first_name: string | null; last_name: string | null; email: string | null } | null;
}

export interface UnitRecordsResponse {
  access: "admin" | "board" | "member";
  canManage: boolean;
  unit: {
    id: string;
    unit_number?: string | null;
    status?: string | null;
    mailbox?: string | null;
    address?: { line1?: string | null; line2?: string | null; city?: string | null; state?: string | null; zip?: string | null } | null;
    /** Admins only. */
    account_number?: string | null;
  };
  occupants: OccupantRecord[];
  pets: PetRecord[];
  vehicles: VehicleRecord[];
  leases: LeaseRecord[];
}

// A record is "current" when it has no end_date or its end_date is still in the
// future; everything else is history.
export const isCurrentRecord = (r: { end_date?: string | null }): boolean => {
  if (!r.end_date) return true;
  return new Date(r.end_date).getTime() > Date.now();
};

export const useUnitRecords = (unitId: MaybeRefOrGetter<string>) => {
  const selectedOrgId = useState<string | null>("selectedOrgId", () => null);

  const fetchRecords = async (): Promise<UnitRecordsResponse> => {
    const id = toValue(unitId);
    return await $fetch<UnitRecordsResponse>("/api/hoa/units/records", {
      query: { orgId: selectedOrgId.value, unitId: id },
    });
  };

  const split = <T extends { end_date?: string | null }>(rows: T[] = []) => ({
    current: rows.filter(isCurrentRecord),
    history: rows.filter((r) => !isCurrentRecord(r)),
  });

  // ── Writes (admin only) ──────────────────────────────────────────────────────
  const nowIso = () => new Date().toISOString();

  // Optional fields the forms leave undefined are dropped by JSON, so the
  // route's strict body sees only what was set.
  const createRecord = (kind: "pet" | "vehicle" | "lease", record: Record<string, unknown>) =>
    $fetch("/api/hoa/units/records", {
      method: "POST",
      body: { orgId: selectedOrgId.value, unitId: toValue(unitId), kind, record },
    });

  const patchRecord = (kind: "pet" | "vehicle" | "lease", id: string, patch: Record<string, unknown>) =>
    $fetch("/api/hoa/units/records", {
      method: "PATCH",
      body: { orgId: selectedOrgId.value, id, kind, patch },
    });

  const createPet = (input: Partial<PetRecord> & { member_id: string }) => createRecord("pet", input);

  const updatePet = (id: string, patch: Partial<PetRecord>) => patchRecord("pet", id, patch);

  const createVehicle = (input: Partial<VehicleRecord> & { member_id: string }) => createRecord("vehicle", input);

  const updateVehicle = (id: string, patch: Partial<VehicleRecord>) => patchRecord("vehicle", id, patch);

  // The route sets the unit and organization, and defaults the status and start.
  const createLease = (input: Record<string, unknown> & { tenant: string }) => createRecord("lease", input);

  const updateLease = (id: string, patch: Record<string, unknown>) => patchRecord("lease", id, patch);

  // The signed lease, before the lease is saved: a PDF filed in the community's
  // Records › Leases folder (core/server/api/hoa/units/lease-document.post.ts).
  const uploadLeaseDocument = (file: File) => {
    const form = new FormData();
    form.append("orgId", selectedOrgId.value || "");
    form.append("file", file, file.name);
    return $fetch<{ id: string; filename: string }>("/api/hoa/units/lease-document", { method: "POST", body: form });
  };

  // "Move out / end" — end-date + archive instead of deleting.
  const endRecord = (kind: "pet" | "vehicle" | "lease", id: string, endDate?: string) => {
    const end_date = endDate || nowIso();
    if (kind === "pet" || kind === "vehicle") return patchRecord(kind, id, { end_date, status: "archived" });
    return patchRecord("lease", id, { end_date, status: "expired" });
  };

  return {
    fetchRecords,
    split,
    createPet,
    updatePet,
    createVehicle,
    updateVehicle,
    createLease,
    updateLease,
    uploadLeaseDocument,
    endRecord,
  };
};
