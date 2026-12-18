/**
 * Publishing a draft that already exists (the Documents page's Publish).
 * Nothing is sent until the admin agrees to a confirm that names who hears of
 * it; then one call to the publish route with every id, which writes one
 * notification for the batch.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }) }));
const { toast } = await import("vue-sonner");

const confirmMock = vi.fn(async (_o: any) => true);
vi.stubGlobal("useConfirm", () => ({ confirm: confirmMock }));
const fetchMock = vi.fn(async (_url: string, _o?: any): Promise<any> => ({ published: ["d1", "d2"], skipped: 0, recorded: true, recordError: null }));
vi.stubGlobal("$fetch", fetchMock);

const { usePublishDocuments, publishConfirmText } = await import("../../core/app/composables/usePublishDocuments");

const D1 = { id: "d1", title: "UniFi proposal" };
const D2 = { id: "d2", title: "Swiftlane proposal" };

beforeEach(() => {
  confirmMock.mockClear().mockResolvedValue(true);
  fetchMock.mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
});

describe("publishConfirmText", () => {
  it("names one document, counts several, and says every member is notified", () => {
    expect(publishConfirmText([D1])).toMatchObject({ title: 'Publish "UniFi proposal"?', confirmLabel: "Publish" });
    const many = publishConfirmText([D1, D2]);
    expect(many).toMatchObject({ title: "Publish 2 documents?", confirmLabel: "Publish 2" });
    expect(many.body).toBe("Every member can open them and is notified in the app, and in their email digest if they get one.");
  });
});

describe("usePublishDocuments", () => {
  it("asks first, then publishes every id in one call", async () => {
    const { publish } = usePublishDocuments();
    expect(await publish("org1", [D1, D2])).toBe(true);
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/org/documents/publish", { method: "POST", body: { orgId: "org1", documentIds: ["d1", "d2"] } });
    expect(toast.success).toHaveBeenCalledWith("2 documents published", { description: "Members can open them now." });
  });

  it("sends nothing when the confirm is declined, or with no community or no documents", async () => {
    const { publish } = usePublishDocuments();
    confirmMock.mockResolvedValueOnce(false);
    expect(await publish("org1", [D1])).toBe(false);
    expect(await publish(null, [D1])).toBe(false);
    expect(await publish("org1", [])).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a refusal says nothing was published and reports false", async () => {
    fetchMock.mockRejectedValueOnce({ data: { statusMessage: "You don't work on documents here." } });
    const { publish, publishing } = usePublishDocuments();
    expect(await publish("org1", [D1])).toBe(false);
    expect(toast.error).toHaveBeenCalledWith("Couldn't publish", { description: "You don't work on documents here." });
    expect(publishing.value).toBe(false);
  });

  it("a second press while one is on its way sends nothing more", async () => {
    let finish!: (v: any) => void;
    fetchMock.mockImplementationOnce(() => new Promise((ok) => (finish = ok)));
    const { publish, publishing } = usePublishDocuments();
    const first = publish("org1", [D1]);
    await new Promise((r) => setTimeout(r, 0));
    expect(publishing.value).toBe(true);
    expect(await publish("org1", [D1])).toBe(false);
    finish({ published: ["d1"], skipped: 0, recorded: true, recordError: null });
    expect(await first).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith("Document published", { description: "Members can open it now." });
  });
});
