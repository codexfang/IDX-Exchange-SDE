// Unit tests for the pure query-building helpers.
//
// These functions carry the security-relevant behaviour (the sort whitelist and
// the parameterised WHERE clause), so they are tested directly as well as
// through the routes.
const {
  MAX_LIMIT,
  DEFAULT_LIMIT,
  MAX_LISTING_ID_LENGTH,
  SORTABLE_FIELDS,
  validate,
  validateListingId,
  buildWhere,
  buildOrderBy,
} = require("../src/propertyQuery");

describe("validate", () => {
  it("fills in the pagination defaults for an empty query", () => {
    expect(validate({})).toEqual({ clean: { limit: DEFAULT_LIMIT, offset: 0 } });
    expect(DEFAULT_LIMIT).toBe(20);
    expect(MAX_LIMIT).toBe(100);
  });

  it("keeps only the recognised parameters", () => {
    const { clean } = validate({ city: "Irvine", bogus: "ignored" });

    expect(clean).toEqual({ city: "Irvine", limit: 20, offset: 0 });
  });

  it("lowercases nothing itself and leaves casing to the SQL", () => {
    // The WHERE clause applies LOWER(TRIM(...)) so the index on L_City stays
    // usable; the value is lowercased in buildWhere, not here.
    const { clean } = validate({ city: "IRVINE" });
    expect(clean.city).toBe("IRVINE");
  });

  it("rejects a city longer than 100 characters", () => {
    const { errors } = validate({ city: "x".repeat(101) });
    expect(errors).toEqual(["city must be 100 characters or fewer"]);
  });

  it("accepts a city of exactly 100 characters", () => {
    const { errors, clean } = validate({ city: "x".repeat(100) });
    expect(errors).toBeUndefined();
    expect(clean.city).toHaveLength(100);
  });

  it("rejects fractional prices", () => {
    expect(validate({ minPrice: "1.5" }).errors).toEqual([
      "minPrice must be a whole number",
    ]);
  });

  it("accepts the bed-count boundaries", () => {
    expect(validate({ beds: "0" }).clean.beds).toBe(0);
    expect(validate({ beds: "52" }).clean.beds).toBe(52);
  });

  it("accepts the limit boundary", () => {
    expect(validate({ limit: "1" }).clean.limit).toBe(1);
    expect(validate({ limit: String(MAX_LIMIT) }).clean.limit).toBe(MAX_LIMIT);
  });

  it("accepts offset 0", () => {
    expect(validate({ offset: "0" }).clean.offset).toBe(0);
  });

  it("normalises sortOrder case", () => {
    expect(validate({ sortBy: "L_SystemPrice", sortOrder: "DESC" }).clean)
      .toMatchObject({ sortBy: "L_SystemPrice", sortOrder: "desc" });
  });

  it("exposes the sortable columns for the error message", () => {
    expect(SORTABLE_FIELDS).toEqual([
      "L_SystemPrice",
      "ListingContractDate",
      "LM_Int2_3",
      "L_Keyword2",
    ]);
  });
});

describe("validateListingId", () => {
  it("accepts a normal listing id", () => {
    expect(validateListingId("1118422731")).toEqual({
      listingId: "1118422731",
    });
  });

  it("trims surrounding whitespace before validating", () => {
    expect(validateListingId(" 1118422731 ")).toEqual({
      listingId: "1118422731",
    });
  });

  it("requires a value", () => {
    expect(validateListingId("").error).toBe("Listing ID is required");
    expect(validateListingId(undefined).error).toBe("Listing ID is required");
    expect(validateListingId(null).error).toBe("Listing ID is required");
  });

  it("accepts at most 20 digits", () => {
    expect(MAX_LISTING_ID_LENGTH).toBe(20);
    expect(validateListingId("1".repeat(20)).listingId).toBe("1".repeat(20));
    expect(validateListingId("1".repeat(21)).error).toMatch(/20 digits or fewer/);
  });

  it.each(["abc", "-1", "1.5", "1e5", "111 842", "١٢٣"])(
    "rejects %p as non-numeric",
    (bad) => {
      expect(validateListingId(bad).error).toBe(
        "Listing ID must contain only digits"
      );
    }
  );
});

describe("buildWhere", () => {
  it("returns no WHERE clause when there are no filters", () => {
    expect(buildWhere({})).toEqual({ where: "", values: [] });
  });

  it("lowercases the city so it matches the functional comparison", () => {
    const { where, values } = buildWhere({ city: "Beverly Hills" });
    expect(where).toBe("WHERE LOWER(TRIM(L_City)) = ?");
    expect(values).toEqual(["beverly hills"]);
  });

  it("adds one placeholder per filter, in order", () => {
    const { where, values } = buildWhere({
      minPrice: 300000,
      maxPrice: 900000,
      beds: 3,
      baths: 2.5,
    });

    expect(where).toBe(
      "WHERE L_SystemPrice >= ? AND L_SystemPrice <= ? AND L_Keyword2 >= ? AND LM_Dec_3 >= ?"
    );
    expect(values).toEqual([300000, 900000, 3, 2.5]);
  });

  it("adds the sort null-check without binding a value", () => {
    const { where, values } = buildWhere({ sortBy: "LM_Int2_3" });

    expect(where).toBe("WHERE LM_Int2_3 IS NOT NULL");
    expect(values).toEqual([]);
  });

  it("keeps filters and the sort null-check together", () => {
    const { where, values } = buildWhere({ beds: 2, sortBy: "L_SystemPrice" });

    expect(where).toBe("WHERE L_Keyword2 >= ? AND L_SystemPrice IS NOT NULL");
    expect(values).toEqual([2]);
  });
});

describe("buildOrderBy", () => {
  it("falls back to the primary key when no sort is requested", () => {
    expect(buildOrderBy()).toBe("ORDER BY id ASC");
    expect(buildOrderBy({})).toBe("ORDER BY id ASC");
  });

  it("matches the id direction to the sort direction", () => {
    // A mixed direction (price DESC, id ASC) forces a filesort; matching them
    // lets MySQL read the index backwards instead.
    expect(buildOrderBy({ sortBy: "L_SystemPrice", sortOrder: "desc" })).toBe(
      "ORDER BY L_SystemPrice DESC, id DESC"
    );
    expect(buildOrderBy({ sortBy: "L_SystemPrice", sortOrder: "asc" })).toBe(
      "ORDER BY L_SystemPrice ASC, id ASC"
    );
  });

  it("defaults to ascending", () => {
    expect(buildOrderBy({ sortBy: "ListingContractDate" })).toBe(
      "ORDER BY ListingContractDate ASC, id ASC"
    );
  });

  it("maps every whitelisted sort field to a real column", () => {
    for (const field of SORTABLE_FIELDS) {
      expect(buildOrderBy({ sortBy: field })).toContain(`ORDER BY ${field} ASC`);
    }
  });
});
