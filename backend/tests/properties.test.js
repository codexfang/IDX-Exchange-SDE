// GET /api/properties against a mocked pool.
//
// supertest still drives the real Express router and the real validation and
// query-building code, but every SQL result is supplied here. That keeps the
// suite runnable on a fresh clone (no MySQL) and lets the tests assert on the
// exact SQL text and the bound parameters, which is where the interesting bugs
// live: a missing WHERE clause, a dropped filter value, or an unparameterised
// LIMIT.
jest.mock("../src/db", () => ({ query: jest.fn() }));

const request = require("supertest");
const app = require("../src/app");
const pool = require("../src/db");

const ROW = {
  L_ListingID: "1118422731",
  L_Address: "1461 Laurel Way",
  L_City: "Beverly Hills",
  L_State: "CA",
  L_Zip: "90210",
  L_SystemPrice: 3950000,
  L_Keyword2: 4,
  LM_Dec_3: "5.0",
  LM_Int2_3: 3677,
};

// The handler issues two queries: a COUNT and then the page of rows. Queue one
// resolved value for each so a test only has to say what the database "returned".
function mockQueries({ total = 1, rows = [ROW], countOnly = false } = {}) {
  pool.query.mockResolvedValueOnce([[{ total }]]);
  if (!countOnly) pool.query.mockResolvedValueOnce([rows]);
}

const countSql = () => pool.query.mock.calls[0][0];
const countParams = () => pool.query.mock.calls[0][1];
const dataSql = () => pool.query.mock.calls[1][0];
const dataParams = () => pool.query.mock.calls[1][1];

function silenceConsoleError() {
  return jest.spyOn(console, "error").mockImplementation(() => {});
}

beforeEach(() => {
  pool.query.mockReset();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("GET /api/properties", () => {
  describe("success and response shape", () => {
    it("returns the page, the total and the defaults", async () => {
      mockQueries({ total: 55212, rows: [ROW] });

      const res = await request(app).get("/api/properties");

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        total: 55212,
        limit: 20,
        offset: 0,
        sortBy: null,
        sortOrder: null,
        results: [ROW],
      });
    });

    it("counts the whole table and pages it with LIMIT/OFFSET", async () => {
      mockQueries();

      await request(app).get("/api/properties");

      expect(pool.query).toHaveBeenCalledTimes(2);
      expect(countSql()).toContain("SELECT COUNT(*) AS total FROM rets_property");
      expect(countSql()).not.toContain("WHERE");
      expect(dataSql()).toContain("FROM rets_property");
      expect(dataSql()).toContain("ORDER BY id ASC");
      expect(dataSql()).toContain("LIMIT ? OFFSET ?");
      // limit and offset are bound, never interpolated into the SQL text.
      expect(dataParams()).toEqual([20, 0]);
    });

    it("returns an empty page without error when nothing matches", async () => {
      mockQueries({ total: 0, rows: [] });

      const res = await request(app).get("/api/properties?city=Nowhere");

      expect(res.status).toBe(200);
      expect(res.body.total).toBe(0);
      expect(res.body.results).toEqual([]);
    });
  });

  describe("pagination", () => {
    it("passes limit and offset through to the data query", async () => {
      mockQueries({ total: 100, rows: [ROW] });

      const res = await request(app).get("/api/properties?limit=10&offset=20");

      expect(res.status).toBe(200);
      expect(res.body.limit).toBe(10);
      expect(res.body.offset).toBe(20);
      expect(dataParams()).toEqual([10, 20]);
    });

    it("keeps the unfiltered total regardless of the page", async () => {
      mockQueries({ total: 55212, rows: [ROW] });

      const res = await request(app).get("/api/properties?limit=20&offset=55200");

      expect(res.body.total).toBe(55212);
      expect(dataParams()).toEqual([20, 55200]);
    });

    it("accepts the maximum page size of 100", async () => {
      mockQueries();

      const res = await request(app).get("/api/properties?limit=100");

      expect(res.status).toBe(200);
      expect(res.body.limit).toBe(100);
    });
  });

  describe("filters", () => {
    it("filters by city case-insensitively", async () => {
      mockQueries();

      await request(app).get("/api/properties?city=Irvine");

      expect(countSql()).toContain("WHERE LOWER(TRIM(L_City)) = ?");
      expect(countParams()).toEqual(["irvine"]);
      expect(dataSql()).toContain("WHERE LOWER(TRIM(L_City)) = ?");
    });

    it("trims surrounding whitespace from the city", async () => {
      mockQueries();

      await request(app).get("/api/properties?city=%20%20Irvine%20");

      expect(countParams()).toEqual(["irvine"]);
    });

    it("filters by 5-digit zipcode", async () => {
      mockQueries();

      await request(app).get("/api/properties?zipcode=90210");

      expect(countSql()).toContain("WHERE TRIM(L_Zip) = ?");
      expect(countParams()).toEqual(["90210"]);
    });

    it("filters by minimum price", async () => {
      mockQueries();

      await request(app).get("/api/properties?minPrice=300000");

      expect(countSql()).toContain("WHERE L_SystemPrice >= ?");
      expect(countParams()).toEqual([300000]);
    });

    it("filters by maximum price", async () => {
      mockQueries();

      await request(app).get("/api/properties?maxPrice=900000");

      expect(countSql()).toContain("WHERE L_SystemPrice <= ?");
      expect(countParams()).toEqual([900000]);
    });

    it("filters by beds", async () => {
      mockQueries();

      await request(app).get("/api/properties?beds=3");

      expect(countSql()).toContain("WHERE L_Keyword2 >= ?");
      expect(countParams()).toEqual([3]);
    });

    it("filters by half baths", async () => {
      mockQueries();

      await request(app).get("/api/properties?baths=2.5");

      expect(countSql()).toContain("WHERE LM_Dec_3 >= ?");
      expect(countParams()).toEqual([2.5]);
    });

    it("ANDs every filter together in a single WHERE clause", async () => {
      mockQueries();

      await request(app).get(
        "/api/properties?city=Irvine&zipcode=92618&minPrice=300000&maxPrice=900000&beds=3&baths=2"
      );

      const where = countSql().slice(countSql().indexOf("WHERE"));
      expect(where).toBe(
        "WHERE LOWER(TRIM(L_City)) = ? AND TRIM(L_Zip) = ? AND L_SystemPrice >= ? AND L_SystemPrice <= ? AND L_Keyword2 >= ? AND LM_Dec_3 >= ?"
      );
      // Order matters: the placeholders are positional.
      expect(countParams()).toEqual([
        "irvine",
        "92618",
        300000,
        900000,
        3,
        2,
      ]);
      // The data query must filter identically, or the total would not describe
      // the page it is attached to.
      expect(dataParams().slice(0, 6)).toEqual(countParams());
    });

    it("accepts a zero minimum price", async () => {
      mockQueries();

      const res = await request(app).get("/api/properties?minPrice=0");

      expect(res.status).toBe(200);
      expect(countParams()).toEqual([0]);
    });
  });

  describe("sorting", () => {
    it("sorts ascending by default when only sortBy is given", async () => {
      mockQueries();

      const res = await request(app).get("/api/properties?sortBy=L_SystemPrice");

      expect(res.body.sortBy).toBe("L_SystemPrice");
      expect(res.body.sortOrder).toBe("asc");
      expect(dataSql()).toContain("ORDER BY L_SystemPrice ASC, id ASC");
    });

    it("sorts descending with a matching id tie-break", async () => {
      mockQueries();

      const res = await request(app).get(
        "/api/properties?sortBy=L_SystemPrice&sortOrder=DESC"
      );

      expect(res.body.sortOrder).toBe("desc");
      expect(dataSql()).toContain("ORDER BY L_SystemPrice DESC, id DESC");
    });

    it("excludes rows with no value for the sort column", async () => {
      mockQueries();

      await request(app).get("/api/properties?sortBy=LM_Int2_3&sortOrder=asc");

      expect(countSql()).toContain("WHERE LM_Int2_3 IS NOT NULL");
      // The null check takes no placeholder, so the params stay unchanged.
      expect(countParams()).toEqual([]);
      expect(dataParams()).toEqual([20, 0]);
    });

    it("combines a filter and a sort", async () => {
      mockQueries();

      await request(app).get(
        "/api/properties?beds=4&sortBy=L_SystemPrice&sortOrder=desc"
      );

      expect(countSql()).toContain(
        "WHERE L_Keyword2 >= ? AND L_SystemPrice IS NOT NULL"
      );
      expect(countParams()).toEqual([4]);
      expect(dataSql()).toContain("ORDER BY L_SystemPrice DESC, id DESC");
    });
  });

  describe("invalid input returns 400 and never reaches the database", () => {
    const bad = [
      ["minPrice=abc", /minPrice must be a whole number/],
      ["minPrice=-5", /minPrice must be a whole number/],
      ["maxPrice=abc", /maxPrice must be a whole number/],
      ["beds=abc", /beds must be a whole number/],
      ["beds=53", /beds must be 52 or less/],
      ["baths=abc", /baths must be a positive number/],
      ["baths=-1", /baths must be a positive number/],
      ["limit=0", /limit must be at least 1/],
      ["limit=101", /limit must be 100 or less/],
      ["limit=abc", /limit must be a whole number/],
      ["offset=-1", /offset must be a whole number/],
      ["offset=abc", /offset must be a whole number/],
      ["zipcode=9021", /zipcode must be a 5-digit number/],
      ["zipcode=abcde", /zipcode must be a 5-digit number/],
      ["city=", /city must not be empty/],
      ["minPrice=900000&maxPrice=100000", /minPrice cannot be greater than maxPrice/],
      ["sortBy=ListPrice", /sortBy must be one of/],
      ["sortBy=L_SystemPrice; DROP TABLE rets_property", /sortBy must be one of/],
      ["sortBy=L_SystemPrice&sortOrder=up", /sortOrder must be asc or desc/],
      ["sortOrder=desc", /sortOrder requires sortBy/],
    ];

    it.each(bad)("rejects ?%s", async (qs, message) => {
      const res = await request(app).get(`/api/properties?${qs}`);

      expect(res.status).toBe(400);
      expect(res.body.error).toBe("Invalid query parameters");
      expect(res.body.details.join(" ")).toMatch(message);
      expect(pool.query).not.toHaveBeenCalled();
    });

    it("reports every invalid parameter at once", async () => {
      const res = await request(app).get(
        "/api/properties?sortBy=ListPrice&limit=500&zipcode=1"
      );

      expect(res.status).toBe(400);
      expect(res.body.details).toHaveLength(3);
      expect(pool.query).not.toHaveBeenCalled();
    });
  });

  describe("database failures", () => {
    it("returns 500 when the count query fails", async () => {
      const error = silenceConsoleError();
      pool.query.mockRejectedValueOnce(new Error("connection lost"));

      const res = await request(app).get("/api/properties");

      expect(res.status).toBe(500);
      expect(res.body).toEqual({ error: "Internal server error" });
      expect(error).toHaveBeenCalledWith(
        "[properties] query failed:",
        "connection lost"
      );
      // The failure is logged for the operator but never leaked to the client.
      expect(JSON.stringify(res.body)).not.toContain("connection lost");
    });

    it("returns 500 when the data query fails after the count succeeds", async () => {
      silenceConsoleError();
      pool.query
        .mockResolvedValueOnce([[{ total: 10 }]])
        .mockRejectedValueOnce(new Error("lock wait timeout"));

      const res = await request(app).get("/api/properties");

      expect(res.status).toBe(500);
      expect(res.body.error).toBe("Internal server error");
    });
  });
});
