// GET /api/properties/:id against a mocked pool.
//
// The photo column is the fragile part of this endpoint: L_Photos is a longtext
// holding a JSON array, but real rows contain "", null and malformed JSON, so
// most of these tests are about the parser surviving bad data instead of
// failing the whole request.
jest.mock("../src/db", () => ({ query: jest.fn() }));

const request = require("supertest");
const app = require("../src/app");
const pool = require("../src/db");

const BASE = {
  L_ListingID: "1118422731",
  L_Address: "1461 Laurel Way",
  L_City: "Beverly Hills",
  L_State: "CA",
  L_Zip: "90210",
  L_SystemPrice: 3950000,
  L_Keyword2: 4,
  L_Remarks: "A long description",
};

// `[[row]]` mirrors mysql2's [rows, fields] tuple, which the handler destructures.
function mockDetail(row, { photos } = {}) {
  const record = row === undefined ? undefined : { ...row, ...(photos === undefined ? {} : { L_Photos: photos }) };
  pool.query.mockResolvedValueOnce([record === undefined ? [] : [record]]);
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

describe("GET /api/properties/:id", () => {
  it("returns the property with parsed photos", async () => {
    const photos = ["https://example.com/1.jpg", "https://example.com/2.jpg"];
    mockDetail(BASE, { photos: JSON.stringify(photos) });

    const res = await request(app).get("/api/properties/1118422731");

    expect(res.status).toBe(200);
    expect(res.body.L_ListingID).toBe("1118422731");
    expect(res.body.L_Address).toBe("1461 Laurel Way");
    expect(res.body.L_SystemPrice).toBe(3950000);
    expect(res.body.photos).toEqual(photos);
    expect(res.body.photoCount).toBe(2);
  });

  it("looks the property up by the id in the path", async () => {
    mockDetail(BASE, { photos: "[]" });

    await request(app).get("/api/properties/1118422731");

    expect(pool.query).toHaveBeenCalledTimes(1);
    expect(pool.query.mock.calls[0][0]).toContain("WHERE L_ListingID = ?");
    expect(pool.query.mock.calls[0][1]).toEqual(["1118422731"]);
  });

  it("returns 404 with the id in the message for an unknown property", async () => {
    mockDetail(undefined);

    const res = await request(app).get("/api/properties/9999999999");

    expect(res.status).toBe(404);
    expect(res.body.error).toBe("Property not found");
    expect(res.body.message).toContain("9999999999");
  });

  describe("photo parsing survives bad data", () => {
    // Each case is a value that really occurs in rets_property.
    const cases = [
      ["an empty string instead of []", ""],
      ["surrounding whitespace", "   "],
      ["null", null],
      ["undefined", undefined],
      ["malformed JSON", "{not json"],
      ["truncated JSON array", '["https://example.com/1.jpg"'],
      ["a JSON object instead of an array", '{"url":"https://example.com/1.jpg"}'],
      ["a bare JSON string", '"https://example.com/1.jpg"'],
      ["a JSON number", "42"],
    ];

    it.each(cases)("returns an empty photo list for %s", async (_label, raw) => {
      mockDetail(BASE, { photos: raw });

      const res = await request(app).get("/api/properties/1118422731");

      expect(res.status).toBe(200);
      expect(res.body.photos).toEqual([]);
      expect(res.body.photoCount).toBe(0);
    });

    it("returns an empty list when the driver hands back a non-string", async () => {
      // L_Photos is a longtext column, so mysql2 always returns a string. If a
      // future schema change made it a JSON column the driver would hand back an
      // array instead; the parser must still answer with a photo list, not throw.
      pool.query.mockResolvedValueOnce([
        [{ ...BASE, L_Photos: ["https://example.com/1.jpg"] }],
      ]);

      const res = await request(app).get("/api/properties/1118422731");

      expect(res.status).toBe(200);
      expect(res.body.photos).toEqual([]);
      expect(res.body.photoCount).toBe(0);
    });

    it("keeps non-string entries (the frontend filters them)", async () => {
      mockDetail(BASE, { photos: JSON.stringify([42, null, "https://example.com/3.jpg"]) });

      const res = await request(app).get("/api/properties/1118422731");

      expect(res.status).toBe(200);
      expect(res.body.photos).toEqual([42, null, "https://example.com/3.jpg"]);
      expect(res.body.photoCount).toBe(3);
    });
  });

  describe("invalid IDs return 400 without querying", () => {
    it.each([
      ["abc", "non-numeric"],
      ["111abc", "partially numeric"],
      ["1.5", "decimal"],
      ["-1", "negative"],
      ["1e5", "scientific notation"],
      ["123456789012345678901", "21 digits"],
    ])("rejects %s (%s)", async (id) => {
      const res = await request(app).get(`/api/properties/${id}`);

      expect(res.status).toBe(400);
      expect(res.body.error).toBeTruthy();
      expect(pool.query).not.toHaveBeenCalled();
    });

    it("trims a URL-encoded leading space instead of rejecting it", async () => {
      mockDetail(BASE, { photos: "[]" });

      const res = await request(app).get("/api/properties/%201118422731");

      expect(res.status).toBe(200);
      expect(pool.query.mock.calls[0][1]).toEqual(["1118422731"]);
    });

    it("accepts exactly 20 digits", async () => {
      const id = "1".repeat(20);
      mockDetail({ ...BASE, L_ListingID: id }, { photos: "[]" });

      const res = await request(app).get(`/api/properties/${id}`);

      expect(res.status).toBe(200);
      expect(pool.query.mock.calls[0][1]).toEqual([id]);
    });
  });

  describe("database failures", () => {
    it("returns 500 and logs the cause", async () => {
      const error = silenceConsoleError();
      pool.query.mockRejectedValueOnce(new Error("server has gone away"));

      const res = await request(app).get("/api/properties/1118422731");

      expect(res.status).toBe(500);
      expect(res.body).toEqual({ error: "Internal server error" });
      expect(error).toHaveBeenCalledWith(
        "[property detail] query failed:",
        "server has gone away"
      );
    });
  });
});

describe("unknown routes", () => {
  it("returns a JSON 404 for anything outside the API", async () => {
    const res = await request(app).get("/api/nope");

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found" });
  });
});
