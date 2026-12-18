/**
 * Every board term of one community, with the office, dates, reason it ended and
 * the member. Admin read (Directus items); the Members page's Board tab count and
 * the editable Roster (components/Members/BoardTerms.vue) share it under one key.
 */
export async function useBoardTerms(orgId: Ref<string | null | undefined>) {
  const { list } = useDirectusItems("hoa_board_members");
  return await useAsyncData(
    `board-terms-${orgId.value}`,
    async () => {
      if (!orgId.value) return [];
      try {
        const result = (await list({
          fields: [
            "id", "title", "term_start", "term_end", "message", "status", "end_reason", "holder_name",
            "hoa_member.id", "hoa_member.first_name", "hoa_member.last_name", "hoa_member.email",
          ],
          filter: { hoa_member: { organization: { _eq: orgId.value } } },
          sort: ["-term_start", "title"],
        })) as any[];
        return result || [];
      } catch (error) {
        console.error("Error fetching board terms:", error);
        return [];
      }
    },
    { watch: [orgId], server: false }
  );
}
