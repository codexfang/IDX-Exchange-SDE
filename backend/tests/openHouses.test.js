// GET /api/properties/:id/openhouses against a mocked pool.
//
// The handler makes two queries: one to confirm the property exists (so an
// unknown listing is a 404 rather than an empty list) and one for the open
// houses themselves.
jest.mock("../src/db", () => ({ query: jest.fn() }));

const request = require("supertest");
const app = require("../src/app");
const pool = require("../src/db");

const OPEN_HOUSE = {
  id: 1,
  L_ListingID: "1178585070",
  L_DisplayId: "OC25001234",
  OpenHouseDate: "2025-06-14T00:00:00.000Z",
  OH_StartTime: "13:00:00",
  OH_EndTime: "16:00:00",
  OH_StartDate: "2025-06-14T00:00:00.000Z",
  OH_EndDate: "2025-06-14T00:00:00.000Z",
  all_data: JSON.stringify({ OpenHouseDate: "2025-06-14" }),
  updated_date: "2025-06-01T10:00:00.000Z",
};

// First query: does the property exist? Second: its open houses.
function mockLookup(exists, openHouses = []) {
  pool.query.mockResolvedValueOnce([exists ? [{ L_ListingID: "1178585070" }] : []]);
  if (exists) pool.query.mockResolvedValueOnce([openHouses]);
}

function silenceConsoleError() {
  return jest.spyOn(console, "error").mockImplementation(() => {});
}

beforeEach(() => {
  pool.query.mockReset();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("GET /api/properties/:id/openhouses", () => {
  it("returns the open houses with a count", async () => {
    mockLookup(true, [OPEN_HOUSE]);

    const res = await request(app).get("/api/properties/1178585070/openhouses");

    expect(res.status).toBe(200);
    expect(res.body.listingId).toBe("1178585070");
    expect(res.body.count).toBe(1);
    expect(res.body.openHouses).toEqual([OPEN_HOUSE]);
  });

  it("returns several open houses for the same listing", async () => {
    mockLookup(true, [OPEN_HOUSE, { ...OPEN_HOUSE, id: 2 }]);

    const res = await request(app).get("/api/properties/1178585070/openhouses");

    expect(res.body.count).toBe(2);
    expect(res.body.openHouses.map((oh) => oh.id)).toEqual([1, 2]);
  });

  it("asks MySQL for the rows in date then start-time order", async () => {
    mockLookup(true, [OPEN_HOUSE]);

    await request(app).get("/api/properties/1178585070/openhouses");

    const sql = pool.query.mock.calls[1][0];
    expect(sql).toContain("FROM rets_openhouse");
    expect(sql).toContain("WHERE L_ListingID = ?");
    expect(sql).toContain("ORDER BY OpenHouseDate ASC, OH_StartTime ASC");
    expect(pool.query.mock.calls[1][1]).toEqual(["1178585070"]);
  });

  it("returns 200 with an empty list when the property simply has none", async () => {
    mockLookup(true, []);

    const res = await request(app).get("/api/properties/1118422731/openhouses");

    expect(res.status).toBe(200);
    expect(res.body.openHouses).toEqual([]);
    expect(res.body.count).toBe(0);
  });

  it("returns 404 (not an empty list) for an unknown property", async () => {
    mockLookup(false);

    const res = await request(app).get("/api/properties/9999999999/openhouses");

    expect(res.status).toBe(404);
    expect(res.body.error).toBe("Property not found");
    expect(res.body.message).toContain("9999999999");
    // The second query must not run for a property that does not exist.
    expect(pool.query).toHaveBeenCalledTimes(1);
  });

  it("returns 400 for a malformed ID without querying", async () => {
    const res = await request(app).get("/api/properties/not-a-number/openhouses");

    expect(res.status).toBe(400);
    expect(res.body.error).toBeTruthy();
    expect(pool.query).not.toHaveBeenCalled();
  });

  it("is not swallowed by the /:id route", async () => {
    // Express matches routes in registration order, so /:id must be declared
    // after /:id/openhouses or this URL would return a property object.
    mockLookup(true, [OPEN_HOUSE]);

    const res = await request(app).get("/api/properties/1178585070/openhouses");

    expect(res.body.openHouses).toBeDefined();
    expect(res.body.L_ListingID).toBeUndefined();
    expect(res.body.photos).toBeUndefined();
  });

  describe("database failures", () => {
    it("returns 500 when the lookup fails", async () => {
      const error = silenceConsoleError();
      pool.query.mockRejectedValueOnce(new Error("connection lost"));

      const res = await request(app).get("/api/properties/1178585070/openhouses");

      expect(res.status).toBe(500);
      expect(res.body).toEqual({ error: "Internal server error" });
      expect(error).toHaveBeenCalledWith(
        "[openhouses] query failed:",
        "connection lost"
      );
    });

    it("returns 500 when the open house query fails", async () => {
      silenceConsoleError();
      pool.query
        .mockResolvedValueOnce([[{ L_ListingID: "1178585070" }]])
        .mockRejectedValueOnce(new Error("lock wait timeout"));

      const res = await request(app).get("/api/properties/1178585070/openhouses");

      expect(res.status).toBe(500);
      expect(res.body.error).toBe("Internal server error");
    });
  });
});
