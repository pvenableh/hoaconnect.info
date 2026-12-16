import { vi } from "vitest";

/** The toast the phone line's screens call; `vi.mock("vue-sonner", () => import("./phone-line-toast"))` serves it. */
export const toast = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
