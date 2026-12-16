import { describe, expect, it } from "vitest";

import { parseErrorMessage } from "../api";
import { plainQueryLimitMessage } from "../queryLimitMessage";

describe("plainQueryLimitMessage", () => {
  it("rewords a walk that found too many people", () => {
    expect(plainQueryLimitMessage("descendants() reached more than 10,000 people; give fewer generations, e.g. generations=5"))
      .toBe("More than 10,000 people were found, more than one filter can use. Try fewer generations or fewer people.");
  });

  it("doesn't suggest generations for spouses and siblings", () => {
    expect(plainQueryLimitMessage("spouses_of() reached more than 10,000 people; start from fewer people"))
      .toBe("More than 10,000 people were found, more than one filter can use. Try fewer people.");
  });

  it("rewords places and several calls together", () => {
    expect(plainQueryLimitMessage("enclosed_by() reached more than 10,000 places; start from a smaller place"))
      .toBe("More than 10,000 places were found, more than one filter can use. Start from a smaller place.");
    expect(
      plainQueryLimitMessage(
        "ancestors() and this query's other calls reached more than 10,000 records together; " +
          "give fewer generations, e.g. generations=5, or call fewer functions",
      ),
    ).toMatch(/^Together, this filter's rules found more than 10,000 people or places/);
  });

  it("leaves every other message alone", () => {
    expect(plainQueryLimitMessage("unknown field 'brith' on Person")).toBe("unknown field 'brith' on Person");
  });

  it("is what a rejected query says", async () => {
    const body = { error: { code: 422, message: "Invalid 'where_expr'", messages: { json: { where_expr: [
      "descendants() reached more than 10,000 people; give fewer generations, e.g. generations=5",
    ] } } } };
    expect(await parseErrorMessage(new Response(JSON.stringify(body), { status: 422 })))
      .toBe("More than 10,000 people were found, more than one filter can use. Try fewer generations or fewer people.");
  });
});
