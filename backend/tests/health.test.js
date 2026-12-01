// GET /api/health against a mocked pool.
jest.mock("../src/db", () => ({ query: jest.fn() }));

const request = require("supertest");
const app = require("../src/app");
const pool = require("../src/db");

beforeEach(() => {
  pool.query.mockReset();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("GET /api/health", () => {
  it("reports ok when the database answers", async () => {
    pool.query.mockResolvedValueOnce([[{ "1": 1 }]]);

    const res = await request(app).get("/api/health");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok", database: "connected" });
    // The cheapest possible round trip: the pool is reachable and the socket is
    // usable, without touching a real table.
    expect(pool.query.mock.calls[0][0]).toBe("SELECT 1");
  });

  it("reports 500 when the database is unreachable", async () => {
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    pool.query.mockRejectedValueOnce(new Error("ECONNREFUSED"));

    const res = await request(app).get("/api/health");

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ status: "error", database: "unreachable" });
    expect(error).toHaveBeenCalledWith(
      "[health] database check failed:",
      "ECONNREFUSED"
    );
  });
});
