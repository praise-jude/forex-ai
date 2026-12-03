import { describe, expect, it } from "vitest";
import { publicOrigin } from "../publicOrigin";

describe("publicOrigin", () => {
  it("uses APP_BASE_URL when set, even though the request came from the tunnel's internal address", () => {
    expect(publicOrigin("http://localhost:3400/api/account/verify-email?token=x", { APP_BASE_URL: "https://forex.royalmancloud.com" })).toBe(
      "https://forex.royalmancloud.com"
    );
  });

  it("drops trailing slashes and whitespace from APP_BASE_URL", () => {
    expect(publicOrigin("http://localhost:3400/x", { APP_BASE_URL: " https://forex.royalmancloud.com/ " })).toBe("https://forex.royalmancloud.com");
  });

  it("falls back to the request's own origin when APP_BASE_URL is missing or blank", () => {
    expect(publicOrigin("http://localhost:3000/api/x?y=1", {})).toBe("http://localhost:3000");
    expect(publicOrigin("http://localhost:3000/api/x", { APP_BASE_URL: "   " })).toBe("http://localhost:3000");
  });
});
