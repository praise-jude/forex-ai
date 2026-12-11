import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "../../../proxy";
import { resetAuthAttemptsForTests } from "../authAttempts";
import { sendNotification } from "../pushNotifier";

vi.mock("../pushNotifier", () => ({ sendNotification: vi.fn() }));

const request = (headers: Record<string, string> = {}) =>
  new NextRequest("https://example.com/api/trade-journal", { headers });

describe("dashboard wrong-password alert", () => {
  beforeEach(() => {
    resetAuthAttemptsForTests();
    vi.mocked(sendNotification).mockClear();
    vi.stubEnv("DASHBOARD_ACCESS_PASSWORD", "right-password");
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("refuses requests with no password without alerting", () => {
    for (let i = 0; i < 20; i++) expect(proxy(request()).status).toBe(401);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("alerts once after repeated wrong passwords, naming the caller and page but not the password", () => {
    const authorization = `Basic ${Buffer.from("x:wrong-guess").toString("base64")}`;
    for (let i = 0; i < 8; i++) {
      expect(proxy(request({ authorization, "cf-connecting-ip": "1.2.3.4", "user-agent": "curl/8.0" })).status).toBe(401);
    }
    expect(sendNotification).toHaveBeenCalledTimes(1);
    const { body } = vi.mocked(sendNotification).mock.calls[0][0];
    expect(body).toContain("1.2.3.4");
    expect(body).toContain("/api/trade-journal");
    expect(body).toContain("curl/8.0");
    expect(body).not.toContain("wrong-guess");
    expect(body).not.toContain(authorization.slice(6));
  });
});
