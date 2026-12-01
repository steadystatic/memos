import { create } from "@bufbuild/protobuf";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSidebarRouteKind } from "@/components/AppSidebar/routes";
import { isMemoDetailPath, isMemoResourcePath } from "@/components/MemoView/navigation";
import MemoDetail from "@/pages/MemoDetail";
import { getMemoDetailPath, isSpaceMemoHandle, memoMatchesSpaceRoute, parseSpaceMemoHandle } from "@/router/routes";
import { State } from "@/types/proto/api/common_pb";
import { type Memo, MemoSchema } from "@/types/proto/api/memo_service_pb";

const state = vi.hoisted(() => ({
  currentUser: { name: "users/mike" } as { name: string } | undefined,
  getMemo: vi.fn(),
  listMemos: vi.fn(),
  listMemoComments: vi.fn(),
  setMemoDetail: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/connect", () => ({ memoServiceClient: state }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ currentUser: state.currentUser, isInitialized: true }) }));
vi.mock("@/contexts/InstanceContext", () => ({ useInstance: () => ({ isInitialized: true }) }));
vi.mock("@/contexts/AppSidebarContext", () => ({ useAppSidebar: () => ({ setMemoDetail: state.setMemoDetail }) }));
vi.mock("@/components/MemoView", () => ({ default: ({ memo }: { memo: Memo }) => <article>{memo.content}</article> }));
vi.mock("@/components/MemoView/MemoViewContext", () => ({ computeCommentAmount: () => 0 }));
vi.mock("@/components/MemoCommentSection", () => ({ default: () => null }));
vi.mock("@/contexts/MentionResolutionContext", () => ({
  MentionResolutionProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/pages/NotFound", () => ({ default: () => <div>not found page</div> }));
vi.mock("@/utils/i18n", () => ({ useTranslate: () => (key: string) => key }));
vi.mock("@/lib/toast", () => ({ toast: { add: state.toastError, close: vi.fn() }, showErrorToast: state.toastError }));

const createClient = () => new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });

function renderSpaceMemo(client: QueryClient, initialPath: string) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route path="/spaces/:spaceUid/:handle" element={<MemoDetail />} />
          <Route path="/404" element={<div>not found redirect</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("space handle URL helpers", () => {
  it("parses memo and comment handles including hyphenated keys", () => {
    expect(parseSpaceMemoHandle("haymakr-19")).toEqual({ spaceKey: "haymakr", memoSeq: 19 });
    expect(parseSpaceMemoHandle("Haymakr-19-3")).toEqual({ spaceKey: "haymakr", memoSeq: 19, commentSeq: 3 });
    expect(parseSpaceMemoHandle("my-space-42")).toEqual({ spaceKey: "my-space", memoSeq: 42 });
    expect(parseSpaceMemoHandle("my-space-42-7")).toEqual({ spaceKey: "my-space", memoSeq: 42, commentSeq: 7 });
    expect(parseSpaceMemoHandle("unknown")).toBeNull();
    expect(parseSpaceMemoHandle("haymakr-0")).toBeNull();
    expect(parseSpaceMemoHandle("-12")).toBeNull();
    expect(isSpaceMemoHandle("haymakr-19")).toBe(true);
    expect(isSpaceMemoHandle("explore")).toBe(false);
  });

  it("builds canonical handle paths for Space memos and falls back to /memos/<uid>", () => {
    expect(getMemoDetailPath({ name: "memos/abc123", space: "spaces/haymakr", handle: "haymakr-19" })).toBe("/spaces/haymakr/haymakr-19");
    expect(
      getMemoDetailPath({
        name: "memos/abc123",
        space: "spaces/8ca81c85-18f9-4e16-a500-c1b267689159",
        handle: "standingorder-5",
      }),
    ).toBe("/spaces/8ca81c85-18f9-4e16-a500-c1b267689159/standingorder-5");
    expect(getMemoDetailPath({ name: "memos/abc123", space: "", handle: "" })).toBe("/memos/abc123");
    expect(getMemoDetailPath({ name: "memos/abc123" })).toBe("/memos/abc123");
  });

  it("matches space route by UID or space key and rejects mismatched spaces", () => {
    const memo = { space: "spaces/8ca81c85-18f9-4e16-a500-c1b267689159", handle: "standingorder-5" };
    expect(memoMatchesSpaceRoute(memo, "8ca81c85-18f9-4e16-a500-c1b267689159")).toBe(true);
    expect(memoMatchesSpaceRoute(memo, "standingorder")).toBe(true);
    expect(memoMatchesSpaceRoute(memo, "homelab")).toBe(false);
  });

  it("classifies handle URLs as memo routes in sidebar and navigation helpers", () => {
    expect(getSidebarRouteKind("/spaces/haymakr/haymakr-19")).toBe("memo");
    expect(getSidebarRouteKind("/spaces/haymakr/haymakr-19-3")).toBe("memo");
    expect(getSidebarRouteKind("/spaces/haymakr/unknown")).toBe("common");
    expect(isMemoResourcePath("/spaces/haymakr/haymakr-19")).toBe(true);
    expect(isMemoResourcePath("/spaces/haymakr/unknown")).toBe(false);
    expect(isMemoDetailPath("/spaces/haymakr/haymakr-19", "memos/abc", { space: "spaces/haymakr", handle: "haymakr-19" })).toBe(true);
    expect(isMemoDetailPath("/spaces/haymakr/haymakr-19", "memos/comment", { space: "spaces/haymakr", handle: "haymakr-19-3" })).toBe(false);
  });
});

describe("MemoDetail via /spaces/:spaceUid/:handle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.currentUser = { name: "users/mike" };
    state.listMemoComments.mockResolvedValue({ comments: [], nextPageToken: "" });
  });

  it("loads a Space memo by handle and sets back-navigation origin to its Space", async () => {
    const client = createClient();
    const memo = create(MemoSchema, {
      name: "memos/8RM3PKB6GLgAjZU2eqVDnN",
      content: "Review hay#4",
      space: "spaces/haymakr",
      handle: "haymakr-19",
      state: State.NORMAL,
    });
    state.listMemos.mockResolvedValue({ memos: [memo], nextPageToken: "" });
    state.getMemo.mockResolvedValue(memo);

    renderSpaceMemo(client, "/spaces/haymakr/haymakr-19");

    expect(await screen.findByText("Review hay#4")).toBeInTheDocument();
    expect(state.listMemos).toHaveBeenCalledWith(
      expect.objectContaining({ filter: 'handle == "haymakr-19"', state: State.NORMAL, pageSize: 1 }),
      expect.anything(),
    );
    expect(state.setMemoDetail).toHaveBeenLastCalledWith(
      expect.objectContaining({
        memo,
        from: "/spaces/haymakr",
      }),
    );
    client.clear();
  });

  it("falls back to archived memos when not found in NORMAL state", async () => {
    const client = createClient();
    const archived = create(MemoSchema, {
      name: "memos/archived1",
      content: "Archived note",
      space: "spaces/haymakr",
      handle: "haymakr-7",
      state: State.ARCHIVED,
    });
    state.listMemos
      .mockResolvedValueOnce({ memos: [], nextPageToken: "" })
      .mockResolvedValueOnce({ memos: [archived], nextPageToken: "" });
    state.getMemo.mockResolvedValue(archived);

    renderSpaceMemo(client, "/spaces/haymakr/haymakr-7");

    expect(await screen.findByText("Archived note")).toBeInTheDocument();
    expect(state.listMemos).toHaveBeenCalledTimes(2);
    client.clear();
  });

  it("redirects to /404 when the handle belongs to a different Space", async () => {
    const client = createClient();
    const memo = create(MemoSchema, {
      name: "memos/8RM3PKB6GLgAjZU2eqVDnN",
      content: "Review hay#4",
      space: "spaces/haymakr",
      handle: "haymakr-19",
      state: State.NORMAL,
    });
    state.listMemos.mockResolvedValue({ memos: [memo], nextPageToken: "" });

    renderSpaceMemo(client, "/spaces/homelab/haymakr-19");

    expect(await screen.findByText("not found redirect")).toBeInTheDocument();
    client.clear();
  });

  it("renders NotFound immediately for non-handle subroutes without calling listMemos", async () => {
    const client = createClient();
    renderSpaceMemo(client, "/spaces/haymakr/not-a-handle");

    expect(await screen.findByText("not found page")).toBeInTheDocument();
    expect(state.listMemos).not.toHaveBeenCalled();
    client.clear();
  });

  it("redirects to /404 when no memo matches the handle", async () => {
    const client = createClient();
    state.listMemos.mockResolvedValue({ memos: [], nextPageToken: "" });

    renderSpaceMemo(client, "/spaces/haymakr/haymakr-999");

    await waitFor(() => expect(screen.getByText("not found redirect")).toBeInTheDocument());
    client.clear();
  });
});
