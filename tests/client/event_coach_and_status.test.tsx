import { render } from "solid-js/web";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { apiRequestMock, notifyMock, navigateMock, showConfirmModalMock, showYesNoModalMock } = vi.hoisted(() => ({
  apiRequestMock: vi.fn(),
  notifyMock: vi.fn(),
  navigateMock: vi.fn(),
  showConfirmModalMock: vi.fn(),
  showYesNoModalMock: vi.fn(),
}));

vi.mock("@/utils/api", () => ({
  apiRequest: apiRequestMock,
}));

vi.mock("@/stores/notifications", () => ({
  useNotifications: () => ({ notify: notifyMock }),
}));

vi.mock("@solidjs/router", () => ({
  useParams: () => ({ id: "42" }),
  useNavigate: () => navigateMock,
  useSearchParams: () => [{}, vi.fn()],
  useBeforeLeave: vi.fn(),
}));

vi.mock("@/utils/modal", () => ({
  showConfirmModal: showConfirmModalMock,
  showYesNoModal: showYesNoModalMock,
}));

vi.mock("@/components/RichTextEditor", () => ({
  default: (props: any) => (
    <textarea
      value={props.value || ""}
      onInput={(e) => props.onInput?.(e.currentTarget.value)}
    />
  ),
}));

vi.mock("@/components/UploadWidget", () => ({
  default: () => <div data-testid="upload-widget" />,
}));

vi.mock("@/components/Markdown", () => ({
  default: (props: any) => <div>{props.content}</div>,
}));

vi.mock("@/components/Avatar", () => ({
  default: () => <div />,
}));

import EventDetailPage from "../../src/client/pages/EventDetailPage";
import DetailsTab from "../../src/client/pages/admin/events/tabs/DetailsTab";

async function flushPromises() {
  for (let i = 0; i < 6; i++) {
    await new Promise((r) => setTimeout(r, 0));
  }
}

describe("Coach Leave/Rejoin Cancellation & Custom Event Status", () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    vi.clearAllMocks();
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("prompts Yes/No when the last coach leaves and only leaves on Yes", async () => {
    const futureStart = new Date(Date.now() + 86400000).toISOString();
    const futureEnd = new Date(Date.now() + 90000000).toISOString();

    apiRequestMock.mockImplementation(async (method: string, path: string) => {
      if (method === "GET" && path === "/api/event/42") {
        return {
          event: {
            id: 42,
            title: "River Session",
            start: futureStart,
            end: futureEnd,
            upfront_cost: 0,
            max_attendees: 10,
            attendee_count: 1,
            requires_coach: true,
            is_canceled: false,
            status: "confirmed",
            tags: [],
          },
        };
      }
      if (method === "GET" && path === "/api/event/42/attendees") {
        return { attendees: [{ id: 7, first_name: "Coach", last_name: "One", is_instructor: 1, is_attending: 1 }] };
      }
      if (method === "GET" && path === "/api/event/42/coachCount") return { count: 1 };
      if (method === "GET" && path === "/api/auth/status") return { authenticated: true };
      if (method === "GET" && path.startsWith("/api/user/elements/")) {
        return { id: 7, is_instructor: 1, filled_legal_info: 1, is_member: 1, free_sessions: 3, permissions: [] };
      }
      if (method === "GET" && path === "/api/user/debt-status") return { restricted: false };
      if (method === "GET" && path.startsWith("/api/globals/")) return { res: {} };
      if (method === "GET" && path === "/api/event/42/waitlist") return { count: 0, isOnWaitlist: false };
      if (method === "POST" && path === "/api/event/42/leave") return { message: "Left successfully", canceled: true };
      return {};
    });

    const dispose = render(() => <EventDetailPage />, root);
    await flushPromises();

    const leaveBtn = Array.from(document.body.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Leave Event")
    );
    expect(leaveBtn).toBeTruthy();

    // Select "No" -> should NOT call /leave
    showConfirmModalMock.mockResolvedValueOnce(false);
    leaveBtn!.click();
    await flushPromises();

    expect(showConfirmModalMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringMatching(/leaving this event will cancel it/i),
      { confirmText: "Yes", cancelText: "No" }
    );
    expect(apiRequestMock).not.toHaveBeenCalledWith("POST", "/api/event/42/leave", expect.anything());

    // Select "Yes" -> SHOULD call /leave
    showConfirmModalMock.mockResolvedValueOnce(true);
    leaveBtn!.click();
    await flushPromises();

    expect(apiRequestMock).toHaveBeenCalledWith("POST", "/api/event/42/leave", {});
    dispose();
  });

  it("allows a coach to join a canceled event and asks Yes/No to uncancel", async () => {
    const futureStart = new Date(Date.now() + 86400000).toISOString();
    const futureEnd = new Date(Date.now() + 90000000).toISOString();

    apiRequestMock.mockImplementation(async (method: string, path: string) => {
      if (method === "GET" && path === "/api/event/42") {
        return {
          event: {
            id: 42,
            title: "Canceled River Session",
            start: futureStart,
            end: futureEnd,
            upfront_cost: 0,
            max_attendees: 10,
            attendee_count: 0,
            requires_coach: true,
            is_canceled: true,
            status: "confirmed",
            tags: [],
          },
        };
      }
      if (method === "GET" && path === "/api/event/42/attendees") return { attendees: [] };
      if (method === "GET" && path === "/api/event/42/coachCount") return { count: 0 };
      if (method === "GET" && path === "/api/auth/status") return { authenticated: true };
      if (method === "GET" && path.startsWith("/api/user/elements/")) {
        return { id: 7, is_instructor: 1, filled_legal_info: 1, is_member: 1, free_sessions: 3, permissions: [] };
      }
      if (method === "GET" && path === "/api/user/debt-status") return { restricted: false };
      if (method === "GET" && path.startsWith("/api/globals/")) return { res: {} };
      if (method === "GET" && path === "/api/event/42/waitlist") return { count: 0, isOnWaitlist: false };
      if (method === "POST" && path === "/api/event/42/attend") return { message: "Joined successfully" };
      return {};
    });

    const dispose = render(() => <EventDetailPage />, root);
    await flushPromises();

    const joinBtn = Array.from(document.body.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Join Event")
    );
    expect(joinBtn).toBeTruthy();
    expect(joinBtn!.disabled).toBe(false);

    // Choose "No" (join without uncanceling)
    showYesNoModalMock.mockResolvedValueOnce(false);
    joinBtn!.click();
    await flushPromises();

    expect(showYesNoModalMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.stringMatching(/do you want to uncancel the event/i)
    );
    expect(apiRequestMock).toHaveBeenCalledWith("POST", "/api/event/42/attend", { uncancel: false });

    // Choose "Yes" (join and uncancel)
    const joinBtnAfterRefetch = Array.from(document.body.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Join Event")
    );
    expect(joinBtnAfterRefetch).toBeTruthy();
    showYesNoModalMock.mockResolvedValueOnce(true);
    joinBtnAfterRefetch!.click();
    await flushPromises();

    expect(apiRequestMock).toHaveBeenCalledWith("POST", "/api/event/42/attend", { uncancel: true });
    dispose();
  });

  it("lets admins easily select preset or custom statuses and canceled state in DetailsTab", async () => {
    apiRequestMock.mockResolvedValue({ url: "/default.png" });
    const onSaved = vi.fn();

    const dispose = render(
      () => (
        <DetailsTab
          event={{
            id: 42,
            title: "Edit Me",
            start: "2026-12-01T10:00",
            end: "2026-12-01T12:00",
            location: "Boathouse",
            description: "Desc",
            difficulty_level: 1,
            upfront_cost: 0,
            signup_required: true,
            requires_coach: true,
            is_canceled: false,
            max_attendees: 10,
            upfront_refund_cutoff: null,
            is_offsite: false,
            image_id: null,
            status: "confirmed",
            tags: [],
          }}
          allTags={[]}
          globalDefaultUrl="/default.png"
          onSaved={onSaved}
        />
      ),
      root
    );
    await flushPromises();

    // Click Draft preset
    const draftBtn = Array.from(root.querySelectorAll(".status-preset-btn")).find((b) =>
      b.textContent?.includes("Draft")
    ) as HTMLButtonElement;
    expect(draftBtn).toBeTruthy();
    draftBtn.click();
    await flushPromises();
    expect(draftBtn.classList.contains("active")).toBe(true);

    // Click Custom preset and enter custom status
    const customBtn = Array.from(root.querySelectorAll(".status-preset-btn")).find((b) =>
      b.textContent?.includes("Custom")
    ) as HTMLButtonElement;
    customBtn.click();
    await flushPromises();

    const customInput = root.querySelector('.custom-status-input-row input[type="text"]') as HTMLInputElement;
    expect(customInput).toBeTruthy();
    customInput.value = "High Water";
    customInput.dispatchEvent(new Event("input", { bubbles: true }));

    // Toggle Event Canceled checkbox
    const canceledCheckbox = root.querySelector('.event-canceled-toggle input[type="checkbox"]') as HTMLInputElement;
    canceledCheckbox.checked = true;
    canceledCheckbox.dispatchEvent(new Event("change", { bubbles: true }));
    await flushPromises();

    // Submit form
    const form = root.querySelector("#event-form") as HTMLFormElement;
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flushPromises();

    expect(apiRequestMock).toHaveBeenCalledWith(
      "PUT",
      "/api/admin/event/42",
      expect.objectContaining({
        status: "High Water",
        is_canceled: true,
      })
    );
    expect(onSaved).toHaveBeenCalled();
    dispose();
  });
});
