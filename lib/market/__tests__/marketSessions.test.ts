import { describe, expect, it } from "vitest";
import { formatCountdown, getAllSessionStatuses, getOverlapLabel, getSessionStatus } from "../marketSessions";

describe("marketSessions", () => {
  describe("London -- DST-aware via Europe/London", () => {
    it("is open right at 08:00 local during GMT winter (08:00 UTC)", () => {
      const utcMs = Date.UTC(2026, 0, 15, 8, 0, 0); // Jan 15, 2026 -- GMT (UTC+0)
      expect(getSessionStatus("london", utcMs).isOpen).toBe(true);
    });

    it("is closed one minute before 08:00 local during GMT winter", () => {
      const utcMs = Date.UTC(2026, 0, 15, 7, 59, 0);
      expect(getSessionStatus("london", utcMs).isOpen).toBe(false);
    });

    it("is open at 07:00 UTC during BST summer, when a fixed +0 offset would wrongly say closed", () => {
      const utcMs = Date.UTC(2026, 6, 15, 7, 0, 0); // Jul 15, 2026 -- BST (UTC+1) -- 07:00 UTC = 08:00 local
      expect(getSessionStatus("london", utcMs).isOpen).toBe(true);
    });

    it("is closed at 06:00 UTC during BST summer (07:00 local, before the 08:00 open)", () => {
      const utcMs = Date.UTC(2026, 6, 15, 6, 0, 0);
      expect(getSessionStatus("london", utcMs).isOpen).toBe(false);
    });
  });

  describe("New York -- DST-aware via America/New_York", () => {
    it("is open at 13:00 UTC during EST winter (08:00 local)", () => {
      const utcMs = Date.UTC(2026, 0, 15, 13, 0, 0);
      expect(getSessionStatus("newyork", utcMs).isOpen).toBe(true);
    });

    it("is closed at 12:00 UTC during EST winter (07:00 local)", () => {
      const utcMs = Date.UTC(2026, 0, 15, 12, 0, 0);
      expect(getSessionStatus("newyork", utcMs).isOpen).toBe(false);
    });

    it("is open at 12:00 UTC during EDT summer, when a fixed -5 offset would wrongly say closed", () => {
      const utcMs = Date.UTC(2026, 6, 15, 12, 0, 0); // EDT (UTC-4) -- 12:00 UTC = 08:00 local
      expect(getSessionStatus("newyork", utcMs).isOpen).toBe(true);
    });

    it("is closed at 11:00 UTC during EDT summer (07:00 local)", () => {
      const utcMs = Date.UTC(2026, 6, 15, 11, 0, 0);
      expect(getSessionStatus("newyork", utcMs).isOpen).toBe(false);
    });
  });

  describe("Sydney -- DST-aware via Australia/Sydney, 07:00-16:00 local", () => {
    it("is open at 20:30 UTC during AEDT summer (07:30 local the next morning)", () => {
      const utcMs = Date.UTC(2026, 0, 14, 20, 30, 0); // Wed in Jan -- AEDT (UTC+11) -- Thu 07:30 local
      expect(getSessionStatus("sydney", utcMs).isOpen).toBe(true);
    });

    it("is closed at the same 20:30 UTC during AEST winter, when AEDT's offset would wrongly say open", () => {
      const utcMs = Date.UTC(2026, 6, 14, 20, 30, 0); // Tue in Jul -- AEST (UTC+10) -- Wed 06:30 local
      expect(getSessionStatus("sydney", utcMs).isOpen).toBe(false);
    });

    it("is closed over London's lunch -- the bug the old 22:00-07:00 local window had", () => {
      expect(getSessionStatus("sydney", Date.UTC(2026, 0, 15, 12, 0, 0)).isOpen).toBe(false);
    });

    it("counts down to the 16:00 local close", () => {
      const utcMs = Date.UTC(2026, 0, 15, 2, 0, 0); // AEDT -- 13:00 local, closes at 16:00 (~3h away)
      const status = getSessionStatus("sydney", utcMs);
      expect(status.isOpen).toBe(true);
      expect(status.nextTransition).toBe("close");
      expect(Math.abs(status.msUntilTransition - 3 * 60 * 60_000)).toBeLessThan(2 * 60_000);
    });
  });

  describe("Tokyo -- 09:00-18:00 Tokyo time, no DST", () => {
    it("is open at 01:00 UTC regardless of the time of year, labelled in Tokyo time", () => {
      const winterMs = Date.UTC(2026, 0, 15, 1, 0, 0);
      const summerMs = Date.UTC(2026, 6, 15, 1, 0, 0);
      expect(getSessionStatus("tokyo", winterMs).isOpen).toBe(true);
      expect(getSessionStatus("tokyo", summerMs).isOpen).toBe(true);
      expect(getSessionStatus("tokyo", winterMs).localWindowLabel).toBe("09:00 - 18:00");
      expect(getSessionStatus("tokyo", Date.UTC(2026, 0, 15, 8, 59)).isOpen).toBe(true);
      expect(getSessionStatus("tokyo", Date.UTC(2026, 0, 15, 9, 0)).isOpen).toBe(false);
    });

    it("is closed at 12:00 UTC regardless of the time of year", () => {
      const winterMs = Date.UTC(2026, 0, 15, 12, 0, 0);
      const summerMs = Date.UTC(2026, 6, 15, 12, 0, 0);
      expect(getSessionStatus("tokyo", winterMs).isOpen).toBe(false);
      expect(getSessionStatus("tokyo", summerMs).isOpen).toBe(false);
    });
  });

  describe("getOverlapLabel", () => {
    it("is non-null and names both sessions during the London/New York overlap", () => {
      const utcMs = Date.UTC(2026, 0, 15, 14, 0, 0); // winter: London 14:00 local, NY 09:00 local -- both open
      const overlap = getOverlapLabel(getAllSessionStatuses(utcMs));
      expect(overlap).not.toBeNull();
      expect(overlap).toContain("London");
      expect(overlap).toContain("New York");
    });

    it("is null when only a single session is open", () => {
      const utcMs = Date.UTC(2026, 0, 15, 5, 0, 0); // only Tokyo open at this instant
      const statuses = getAllSessionStatuses(utcMs);
      expect(statuses.filter((s) => s.isOpen)).toHaveLength(1);
      expect(getOverlapLabel(statuses)).toBeNull();
    });
  });

  describe("formatCountdown", () => {
    it("formats hours and minutes", () => {
      expect(formatCountdown(2 * 60 * 60_000 + 41 * 60_000)).toBe("2h 41m");
    });

    it("omits the hour part when under an hour", () => {
      expect(formatCountdown(45 * 60_000)).toBe("45m");
    });
  });
});

describe("the weekend", () => {
  it("shows every session closed on a Sunday morning, with London opening on Monday", () => {
    const sundayNoonUtc = Date.UTC(2026, 10, 8, 11, 42);
    const statuses = getAllSessionStatuses(sundayNoonUtc);
    expect(statuses.every((s) => !s.isOpen)).toBe(true);
    expect(getOverlapLabel(statuses)).toBeNull();
    const london = statuses.find((s) => s.id === "london")!;
    expect(london.nextTransition).toBe("open");
    expect(london.nigeriaTransitionLabel).toBe("09:00 WAT"); // Monday 08:00 London = 09:00 Lagos in winter
  });

  it("Sydney reopens with the market on Sunday evening", () => {
    const sydney = getSessionStatus("sydney", Date.UTC(2026, 10, 8, 11, 42));
    expect(sydney.nextTransition).toBe("open");
    expect(sydney.nigeriaTransitionLabel).toBe("23:00 WAT"); // Sunday 5pm New York = 22:00 UTC
  });
});
