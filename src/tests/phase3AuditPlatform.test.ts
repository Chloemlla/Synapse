import { describe, expect, it, jest } from "@jest/globals";
import {
  appendHashChainedEntry,
  verifyHashChain,
  type HashChainEntryRecord,
  type HashChainTip,
} from "../services/audit/auditHashChain";
import {
  captureSnapshotsForHold,
  listLegalHoldSnapshotProviders,
  registerLegalHoldSnapshotProvider,
  releaseSnapshotsForHold,
} from "../services/legal/legalHoldSnapshotRegistry";

describe("auditHashChain", () => {
  it("appends a valid sequential chain and retries once on E11000 conflict", async () => {
    const store: Array<HashChainEntryRecord & { seq: number; entryHash: string }> = [];
    let failOnce = true;

    const append = (action: string) =>
      appendHashChainedEntry({
        chainName: "test_chain",
        findLatestTip: async (): Promise<HashChainTip | null> => {
          const last = store[store.length - 1];
          return last ? { seq: last.seq, entryHash: last.entryHash } : null;
        },
        buildBase: () => ({ action, createdAt: new Date("2027-01-01T00:00:00.000Z") }),
        createEntry: async (entry) => {
          if (failOnce && store.length === 1) {
            failOnce = false;
            const err = Object.assign(new Error("E11000 duplicate key"), { code: 11000 });
            throw err;
          }
          store.push(entry);
          return entry;
        },
      });

    const first = await append("forensic.create");
    const second = await append("forensic.export");
    expect(first.seq).toBe(1);
    expect(second.seq).toBe(2);
    expect(second.previousEntryHash).toBe(first.entryHash);

    const verification = verifyHashChain([{ action: "legacy_row" }, ...store]);
    expect(verification).toEqual({
      ok: true,
      checked: 2,
      skippedLegacy: 1,
      brokenAtSeq: null,
      reason: null,
      headSeq: 2,
      headHash: second.entryHash,
    });
  });

  it("detects entry tampering and sequence gaps", () => {
    const rows: Array<HashChainEntryRecord & { seq: number; entryHash: string }> = [];
    return (async () => {
      for (const action of ["a", "b"]) {
        await appendHashChainedEntry({
          chainName: "tamper_test",
          findLatestTip: async () => rows[rows.length - 1] ?? null,
          buildBase: () => ({ action }),
          createEntry: async (entry) => {
            rows.push(entry);
            return entry;
          },
        });
      }
      const tampered = rows.map((row, idx) => (idx === 1 ? { ...row, action: "tampered" } : row));
      expect(verifyHashChain(tampered)).toMatchObject({
        ok: false,
        brokenAtSeq: 2,
        reason: "entry_hash_mismatch",
      });
      const gapped = [{ ...rows[0] }, { ...rows[1], seq: 3 }];
      expect(verifyHashChain(gapped)).toMatchObject({
        ok: false,
        brokenAtSeq: 3,
        reason: "seq_gap: expected 2, got 3",
      });
    })();
  });
});

describe("legalHoldSnapshotRegistry", () => {
  it("invokes matching providers and isolates plugin errors", async () => {
    const capture = jest.fn(async () => ({ captured: true, count: 3 }));
    const release = jest.fn(async () => ({ captured: true, count: 1 }));
    registerLegalHoldSnapshotProvider({
      id: "unit-good",
      label: "Good Provider",
      scopes: ["user"],
      captureSnapshot: capture,
      releaseSnapshot: release,
    });
    registerLegalHoldSnapshotProvider({
      id: "unit-bad",
      label: "Failing Provider",
      scopes: ["user"],
      captureSnapshot: async () => {
        throw new Error("boom");
      },
    });

    expect(listLegalHoldSnapshotProviders().some((p) => p.id === "unit-good")).toBe(true);

    const ctx = {
      holdId: "h1",
      scope: "user" as const,
      value: "u1",
      caseRef: "CASE-1",
      reason: "test",
      actorUsername: "admin",
    };
    const captured = await captureSnapshotsForHold(ctx);
    expect(captured.find((r) => r.providerId === "unit-good")).toMatchObject({ captured: true, count: 3 });
    expect(captured.find((r) => r.providerId === "unit-bad")).toMatchObject({ captured: false, error: "boom" });

    const released = await releaseSnapshotsForHold(ctx);
    expect(released.find((r) => r.providerId === "unit-good")).toMatchObject({ captured: true, count: 1 });
  });
});
