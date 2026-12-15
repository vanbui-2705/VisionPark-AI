import { describe, it, expect, beforeEach, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { AppRoutes } from "../../src/app/router.tsx";
import { AuthProvider } from "../../src/modules/auth/AuthContext.tsx";

function j(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
    });
}

function CurrentPath() {
    const { pathname } = useLocation();
    return <span hidden data-testid="current-path">{pathname}</span>;
}

function renderApp(
    initial: string,
    fetcher?: (url: unknown) => Promise<Response>,
) {
    if (fetcher) {
        vi.spyOn(globalThis, "fetch").mockImplementation(
            fetcher as unknown as typeof fetch,
        );
    }

    return render(
        <MemoryRouter initialEntries={[initial]}>
            <AuthProvider>
                <AppRoutes />
                <CurrentPath />
            </AuthProvider>
        </MemoryRouter>,
    );
}

describe("Route guards", () => {
    beforeEach(() => {
        localStorage.clear();
        vi.restoreAllMocks();
    });

    it('keeps system building management unavailable to building admins', async () => {
        localStorage.setItem('visionpark.access_token', 'tok');
        const calls: string[] = [];
        renderApp('/admin/buildings', async (url) => {
            const path = String(url);
            calls.push(path);
            if (path.includes('/auth/me')) return j({ id: '1', username: 'building-admin', display_name: 'Building Admin', role: 'BUILDING_ADMIN', active: true });
            return j([]);
        });
        expect(await screen.findByText(/403/i)).toBeInTheDocument();
        expect(calls.some((path) => path.endsWith('/api/v1/buildings'))).toBe(false);
    });

    it("guest -> /admin/lanes redirects to /login", async () => {
        renderApp("/admin/lanes");

        await waitFor(() =>
            expect(screen.getByText(/VisionPark/i)).toBeInTheDocument(),
        );

        expect(
            screen.getByRole("button", { name: /đăng nhập/i }),
        ).toBeInTheDocument();
    });

    it("OPERATOR can read lanes but cannot create them", async () => {
        localStorage.setItem("visionpark.access_token", "tok");

        renderApp("/admin/lanes", async (u) => {
            const s = String(u);

            if (s.includes("/auth/me")) {
                return j({
                    id: "1",
                    username: "op",
                    display_name: "Op",
                    role: "OPERATOR",
                    active: true,
                });
            }

            if (s.includes("/lanes")) return j([]);

            return j({});
        });

        expect(await screen.findByText(/Quản lý làn/i)).toBeInTheDocument();

        expect(
            screen.queryByRole("button", { name: /Tạo làn/i }),
        ).not.toBeInTheDocument();
    });

    it.each(
        ["ACCOUNTANT", "BUILDING_ADMIN", "SYSTEM_ADMIN"].flatMap((role) =>
            ["/station", "/station/scan", "/station/fullscreen", "/station/scan/fullscreen"].map(
                (path) => [role, path],
            ),
        ),
    )("%s cannot access station operations via %s", async (role, path) => {
        localStorage.setItem("visionpark.access_token", "tok");

        renderApp(path, async (u) =>
            String(u).includes("/auth/me")
                ? j({
                      id: "1",
                      username: role.toLowerCase(),
                      role,
                      is_active: true,
                  })
                : j({}),
        );

        expect(await screen.findByText(/403/i)).toBeInTheDocument();
    });

    it("ACCOUNTANT can use dashboard without requesting lane, detection or system health data", async () => {
        localStorage.setItem("visionpark.access_token", "tok");

        const calls: string[] = [];

        renderApp("/admin/dashboard", async (u) => {
            const url = String(u);
            calls.push(url);

            if (url.includes("/auth/me")) {
                return j({
                    id: "1",
                    username: "accountant",
                    display_name: "Accountant",
                    role: "ACCOUNTANT",
                    active: true,
                });
            }

            // FIX PR #26:
            // API danh sách tòa nhà phải trả về mảng.
            if (url.includes("/api/v1/buildings")) {
                return j([]);
            }

            if (url.includes("/parking/summary")) {
                return j({
                    total: 0,
                    parked: 0,
                    manual: 0,
                });
            }

            if (url.includes("/parking/transactions")) {
                return j([]);
            }

            if (url.includes("/health/ready")) {
                return j({
                    status: "ready",
                    alpr: {
                        status: "ready",
                        provider: "real",
                    },
                });
            }

            return j({});
        });

        expect(
            await screen.findByText("Parking Operations"),
        ).toBeInTheDocument();

        expect(screen.queryByText(/403/)).not.toBeInTheDocument();

        expect(
            calls.some(
                (url) =>
                    url.includes("/alpr/detections") || url.includes("/lanes") || url.includes("/health/ready"),
            ),
        ).toBe(false);
    });

    it("SYSTEM_ADMIN cannot access detection or parking history routes", async () => {
        localStorage.setItem("visionpark.access_token", "tok");
        for (const path of ["/detections", "/detections/123", "/parking", "/parking/123", "/admin/detections", "/admin/parking"]) {
            const view = renderApp(path, async (u) =>
                String(u).includes("/auth/me")
                    ? j({
                          id: "admin-1",
                          username: "admin",
                          display_name: "Admin",
                          role: "SYSTEM_ADMIN",
                          active: true,
                      })
                    : j({}),
            );
            expect(await screen.findByText(/403/i)).toBeInTheDocument();
            view.unmount();
        }
    });

    it("SYSTEM_ADMIN dashboard shows governance and infrastructure without operational station, detection or parking modules", async () => {
        localStorage.setItem("visionpark.access_token", "tok");
        const calls: string[] = [];
        renderApp("/admin/dashboard", async (input) => {
            const path = new URL(String(input), "http://localhost").pathname;
            calls.push(path);
            if (path.endsWith("/auth/me")) {
                return j({
                    id: "admin-1",
                    username: "admin",
                    display_name: "System Admin",
                    role: "SYSTEM_ADMIN",
                    active: true,
                });
            }
            if (path.endsWith("/buildings")) {
                return j([{ id: "b1", code: "HQ", name: "Tòa nhà chính" }]);
            }
            if (path.endsWith("/users")) {
                return j([
                    { id: "admin-1", username: "admin", display_name: "System Admin", role: "SYSTEM_ADMIN", is_active: true, last_login_at: null },
                    { id: "op-1", username: "operator", display_name: "Operator", role: "OPERATOR", is_active: true, last_login_at: null },
                ]);
            }
            if (path.endsWith("/health/ready")) {
                return j({
                    status: "ready",
                    database: { status: "ready" },
                    alpr: { status: "ready", provider: "real" },
                });
            }
            return j([]);
        });

        expect(await screen.findByRole("heading", { name: "Tổng quan hệ thống" })).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: "Tòa nhà đã tạo" })).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: "Công việc chính" })).toBeInTheDocument();

        expect(screen.queryByRole("link", { name: /Quét biển số/i })).not.toBeInTheDocument();
        expect(screen.queryByRole("link", { name: /Lịch sử nhận diện/i })).not.toBeInTheDocument();
        expect(screen.queryByRole("link", { name: /Lịch sử đỗ xe/i })).not.toBeInTheDocument();
        expect(screen.queryByText("Parking Operations")).not.toBeInTheDocument();
        expect(screen.queryByText("Nhận diện gần đây")).not.toBeInTheDocument();

        expect(
            calls.some(
                (path) =>
                    path.includes("/alpr/detections") ||
                    path.includes("/parking/transactions") ||
                    path.includes("/parking/summary"),
            ),
        ).toBe(false);
    });

    it("BUILDING_ADMIN sees scoped supervision instead of Station and infrastructure diagnostics", async () => {
        localStorage.setItem("visionpark.access_token", "tok");
        const calls: string[] = [];
        renderApp("/admin/dashboard", async (input) => {
            const path = new URL(String(input), "http://localhost").pathname;
            calls.push(path);
            if (path.endsWith("/auth/me")) {
                return j({
                    id: "manager",
                    username: "manager",
                    display_name: "Building manager",
                    role: "BUILDING_ADMIN",
                    building_id: "site-a",
                    active: true,
                });
            }
            if (path.endsWith("/errors")) return j({ total: 0, items: [] });
            if (path.endsWith("/summary")) return j({ total: 0, parked: 0, manual: 0 });
            if (path.endsWith("/revenue-today")) {
                return j({ building_id: "site-a", date: "2026-12-13", revenue_vnd: 1500000, paid_count: 12 });
            }
            return j([]);
        });

        expect(await screen.findByText("Parking Operations")).toBeInTheDocument();
        expect(screen.getByText("TỔNG DOANH THU")).toBeInTheDocument();
        expect(screen.getByText("1.500.000 ₫")).toBeInTheDocument();
        expect(screen.queryByRole("link", { name: /Quét biển số/i })).not.toBeInTheDocument();
        expect(screen.queryByRole("heading", { name: "System Health" })).not.toBeInTheDocument();
        expect(calls).not.toContain("/health/ready");
        fireEvent.click(screen.getByRole("link", { name: "Error Center" }));
        expect(await screen.findByRole("heading", { name: "Error Center" })).toBeInTheDocument();
        await waitFor(() => expect(calls).toContain("/api/v1/errors"));
    });

    it("ACCOUNTANT can open M5 revenue and only requests financial data", async () => {
        localStorage.setItem("visionpark.access_token", "tok");
        const calls: string[] = [];
        renderApp("/admin/m5", async (input) => {
            const path = new URL(String(input), "http://localhost").pathname;
            calls.push(path);
            if (path.endsWith("/auth/me")) {
                return j({ id: "cashier", username: "cashier", role: "ACCOUNTANT", building_id: "site-a", active: true });
            }
            if (path.endsWith("/buildings")) return j([{ id: "site-a", name: "Site A" }]);
            if (path.endsWith("/daily-stats")) {
                return j([{ stat_date: "2026-10-08", vehicle_type: "CAR", entries: 1, exits: 1, revenue: 50000 }]);
            }
            return j([]);
        });

        expect(await screen.findByRole("heading", { name: "Báo cáo doanh thu" })).toBeInTheDocument();
        expect(await screen.findByText("50.000")).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: /Xuất báo cáo/i }));
        expect(screen.getByRole("menuitem", { name: /Xuất thống kê PDF/i })).toBeEnabled();
        expect(screen.queryByText("Cấu hình sức chứa bãi xe")).not.toBeInTheDocument();
        expect(screen.queryByText("Đỉnh xe")).not.toBeInTheDocument();
        expect(calls.filter((path) => path.includes("/m5/") || path.endsWith("/settings/lot")))
            .toEqual(["/api/v1/m5/daily-stats"]);
    });

    it("BUILDING_ADMIN M5 page supports overnight night shift and capacity drawer validation", async () => {
        localStorage.setItem("visionpark.access_token", "tok");
        let lastShiftUrl = "";
        renderApp("/admin/m5", async (input) => {
            const url = new URL(String(input), "http://localhost");
            const path = url.pathname;
            if (path.endsWith("/auth/me")) {
                return j({ id: "manager", username: "manager", role: "BUILDING_ADMIN", building_id: "site-a", active: true });
            }
            if (path.endsWith("/buildings")) return j([{ id: "site-a", name: "Demo building A" }]);
            if (path.endsWith("/m5/dashboard")) {
                return j({ building_id: "site-a", lanes_total: 3, lanes_active: 3, parked: 10, capacity: 100, available: 90, occupancy_status: "OK" });
            }
            if (path.endsWith("/parking/availability")) {
                return j([
                    { vehicle_type: "CAR", occupied: 4, safe_capacity: 50, physical_capacity: 60, available: 46, available_for_visitor: 46, status: "AVAILABLE" },
                    { vehicle_type: "MOTORBIKE", occupied: 5, safe_capacity: 80, physical_capacity: 100, available: 75, available_for_visitor: 75, status: "AVAILABLE" },
                    { vehicle_type: "BICYCLE", occupied: 1, safe_capacity: 20, physical_capacity: 30, available: 19, available_for_visitor: 19, status: "AVAILABLE" },
                ]);
            }
            if (path.endsWith("/settings/lot")) {
                return j({
                    revision: 1,
                    settings: {
                        schema_version: 1,
                        information: {},
                        capacities: {
                            CAR: { physical_capacity: 60, safe_capacity: 50, nearly_full_threshold: 80, full_threshold: 100 },
                            MOTORBIKE: { physical_capacity: 100, safe_capacity: 80, nearly_full_threshold: 80, full_threshold: 100 },
                            BICYCLE: { physical_capacity: 30, safe_capacity: 20, nearly_full_threshold: 80, full_threshold: 100 },
                        },
                    },
                });
            }
            if (path.endsWith("/m5/cash-shifts")) {
                lastShiftUrl = url.toString();
                return j({ entries: 7, exits: 5, cash_revenue_vnd: 120000 });
            }
            return j([]);
        });

        expect(await screen.findByRole("heading", { name: "Báo cáo vận hành" })).toBeInTheDocument();
        expect(await screen.findByText("Ô tô")).toBeInTheDocument();
        expect(screen.getByText("Xe máy")).toBeInTheDocument();
        expect(screen.getByText("Xe đạp")).toBeInTheDocument();
        expect(screen.getByText("Live · 15s")).toBeInTheDocument();

        // Test overnight night shift (+1 day on end time)
        fireEvent.click(screen.getByRole("button", { name: /Ca đêm/i }));
        fireEvent.click(screen.getByRole("button", { name: "Xem báo cáo ca" }));
        expect(await screen.findByText("120.000 ₫")).toBeInTheDocument();
        const shiftParams = new URL(lastShiftUrl).searchParams;
        const shiftStartDate = new Date(shiftParams.get("start") ?? "");
        const shiftEndDate = new Date(shiftParams.get("end") ?? "");
        expect(shiftEndDate.getTime() - shiftStartDate.getTime()).toBe(8 * 60 * 60 * 1000);

        // Test capacity drawer & safe > physical visual validation
        fireEvent.click(screen.getByRole("button", { name: /Cấu hình sức chứa/i }));
        expect(await screen.findByRole("dialog", { name: "Cấu hình sức chứa bãi xe" })).toBeInTheDocument();
        const safeInputs = screen.getAllByLabelText("Sức chứa an toàn");
        fireEvent.change(safeInputs[0], { target: { value: "999" } });
        expect(screen.getByRole("alert")).toHaveTextContent(/999.*không được vượt quá sức chứa vật lý/i);
        expect(screen.getByRole("button", { name: "Lưu cấu hình" })).toBeDisabled();
    });

    it("ACCOUNTANT can open audit", async () => {
        localStorage.setItem("visionpark.access_token", "tok");

        const accountant = renderApp("/admin/audit-logs", async (u) => {
            const url = String(u);

            if (url.includes("/auth/me")) {
                return j({
                    id: "1",
                    username: "accountant",
                    display_name: "Accountant",
                    role: "ACCOUNTANT",
                    active: true,
                });
            }

            if (url.includes("/audit-logs")) {
                return j({
                    items: [],
                    total: 0,
                    page: 0,
                    pageSize: 20,
                    totalPages: 1,
                });
            }

            return j({});
        });

        expect(
            await screen.findByRole("heading", {
                name: "Nhật ký tài chính",
            }),
        ).toBeInTheDocument();

        accountant.unmount();
    });

    it("SYSTEM_ADMIN cannot access /admin/lanes (tenant-only)", async () => {
        localStorage.setItem("visionpark.access_token", "tok");

        renderApp("/admin/lanes", async (u) => {
            const url = String(u);
            if (url.includes("/auth/me")) {
                return j({
                    id: "1",
                    username: "admin",
                    display_name: "System Admin",
                    role: "SYSTEM_ADMIN",
                    active: true,
                });
            }
            if (url.includes("/health/ready")) {
                return j({ status: "ready", alpr: { ready: true, provider: "real" } });
            }
            return j({});
        });

        expect(await screen.findByText(/403/i)).toBeInTheDocument();
    });

    it("BUILDING_ADMIN can access /admin/lanes", async () => {
        localStorage.setItem("visionpark.access_token", "tok");

        renderApp("/admin/lanes", async (u) => {
            const url = String(u);
            if (url.includes("/auth/me")) {
                return j({
                    id: "2",
                    username: "ba",
                    display_name: "Building Admin",
                    role: "BUILDING_ADMIN",
                    building_id: "b1",
                    active: true,
                });
            }
            if (url.includes("/lanes")) {
                return j([]);
            }
            return j({});
        });

        expect(await screen.findByText(/Quản lý làn/i)).toBeInTheDocument();
    });

    it("OPERATOR follows a legacy detection link without raw or audit controls", async () => {
        localStorage.setItem("visionpark.access_token", "tok");

        const calls: string[] = [];

        renderApp("/admin/detections/123", async (u) => {
            const url = String(u);
            calls.push(url);

            if (url.includes("/auth/me")) {
                return j({
                    id: "1",
                    username: "operator",
                    display_name: "Operator",
                    role: "OPERATOR",
                    active: true,
                });
            }

            if (url.includes("/alpr/detections/123")) {
                return j({
                    id: "123",
                    status: "PENDING",
                    created_at: "2026-10-08T00:00:00Z",
                });
            }

            return j({});
        });

        expect(
            await screen.findByRole("button", { name: "Hình ảnh" }),
        ).toBeInTheDocument();
        expect(screen.getByTestId("current-path")).toHaveTextContent(/^\/detections\/123$/);
        expect(screen.getByRole("link", { name: "VisionPark" })).toHaveAttribute("href", "/");
        expect(screen.queryByRole("link", { name: "UI Kit" })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Dữ liệu thô" })).not.toBeInTheDocument();

        expect(
            screen.queryByRole("button", { name: "Nhật ký" }),
        ).not.toBeInTheDocument();

        expect(calls.some((url) => url.includes("/audit-logs"))).toBe(false);
    });

    it("BUILDING_ADMIN can access user management without a false 403", async () => {
        localStorage.setItem("visionpark.access_token", "tok");
        renderApp("/admin/users", async (u) => {
            const url = String(u);
            if (url.includes("/auth/me"))
                return j({
                    id: "1",
                    username: "ba",
                    display_name: "Building admin",
                    role: "BUILDING_ADMIN",
                    building_id: "b1",
                    active: true,
                });
            if (url.includes("/users")) return j([]);
            return j({});
        });
        expect(await screen.findByText(/User Management/i)).toBeInTheDocument();
        expect(screen.queryByText(/403/)).not.toBeInTheDocument();
    });

    it("forced-password users are redirected before the application shell loads", async () => {
        localStorage.setItem("visionpark.access_token", "tok");
        const calls: string[] = [];
        renderApp("/admin/dashboard", async (u) => {
            const url = String(u);
            calls.push(url);
            if (url.includes("/auth/me"))
                return j({
                    id: "1",
                    username: "ba",
                    display_name: "Building admin",
                    role: "BUILDING_ADMIN",
                    active: true,
                    must_change_password: true,
                });
            return j({});
        });
        expect(
            await screen.findByRole("heading", { name: /Đổi mật khẩu/i }),
        ).toBeInTheDocument();
        expect(calls.some((url) => url.includes("/health/ready"))).toBe(false);
    });

    it.each(["/", "/station/fullscreen", "/station/scan/fullscreen"])("%s redirects OPERATOR to /station/scan", async (path) => {
        localStorage.setItem("visionpark.access_token", "tok");

        renderApp(path, async (u) => {
            const s = String(u);

            if (s.includes("/auth/me")) {
                return j({
                    id: "1",
                    username: "op",
                    display_name: "Op",
                    role: "OPERATOR",
                    active: true,
                });
            }

            if (s.includes("/lanes/active")) {
                return j([]);
            }

            if (s.includes("/parking/transactions")) {
                return j([]);
            }

            if (s.includes("/health/ready")) {
                return j({
                    status: "ready",
                    alpr: {
                        provider: "real",
                    },
                });
            }

            return j({});
        });

        expect(
            await screen.findByRole("heading", { name: "Trạm quét biển số" }),
        ).toBeInTheDocument();
        expect(screen.getByTestId("current-path")).toHaveTextContent(/^\/station\/scan$/);
    });
});
