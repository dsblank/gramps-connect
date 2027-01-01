import { afterEach, describe, expect, it } from "vitest";
import { parseErrorMessage } from "../api";
import { describeTaskFailure } from "../taskApi";
import { mediaSize, setPlanLimits } from "../treeLimits";

const PEOPLE = "Not allowed by people quota";
const MEDIA = "Not allowed by media quota";
const refused = (message: string) => new Response(JSON.stringify({ error: { code: 405, message } }), { status: 405 });
const PLAN = { max_people: 1000, max_media_bytes: 2e9, canChange: true };

afterEach(() => setPlanLimits(null));

describe("a family tree's limits", () => {
  it("names the plan's number and where to change it", async () => {
    setPlanLimits(PLAN);
    expect(await parseErrorMessage(refused(PEOPLE))).toBe(
      "This would be more than the 1,000 people your plan allows. You can choose another plan under Family Trees → Manage payments.",
    );
    expect(await parseErrorMessage(refused(MEDIA))).toMatch(/^This would be more than the 2 GB of media your plan allows\./);
  });

  it("doesn't offer another plan where nothing can be paid", async () => {
    setPlanLimits({ ...PLAN, canChange: false });
    expect(await parseErrorMessage(refused(PEOPLE))).toBe("This would be more than the 1,000 people your plan allows.");
  });

  it("speaks of no plan elsewhere", async () => {
    const message = await parseErrorMessage(refused(PEOPLE));
    expect(message).toMatch(/more people than this family tree may have/);
    expect(message).not.toMatch(/plan/);
  });

  it("explains an import that failed in the background too", () => {
    const failed = (error: unknown) => describeTaskFailure({ result_object: { error }, info: "x" });
    expect(failed({ code: 405, message: MEDIA })).toMatch(/more media than/);
    expect(failed(PEOPLE)).toMatch(/more people than/);
    expect(failed("Bad file")).toBe("Bad file");
    expect(describeTaskFailure({ result_object: null, info: "x" })).toBe("x");
  });

  it("shows sizes in plain units", () => {
    expect([mediaSize(412_345_678), mediaSize(2e9), mediaSize(0)]).toEqual(["412.3 MB", "2 GB", "0 MB"]);
  });
});
