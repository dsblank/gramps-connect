import { describe, expect, it } from "vitest";
import { feedbackDetails, formLink, githubLink, issueBody, type Feedback, type FeedbackForm } from "../feedback";

const FORM: FeedbackForm = {
  url: "https://docs.google.com/forms/d/e/X/viewform",
  kind: "entry.1", message: "entry.2", language: "entry.3", details: "entry.4",
};
const problem: Feedback = {
  kind: "problem", message: "The map is empty & grey\nIt worked before.", language: "da", details: ["Gramps Connect 1.0.0"],
};
const params = (url: string) => new URL(url).searchParams;

describe("feedback links", () => {
  it("fills in a GitHub issue", () => {
    const { url, copy } = githubLink(problem);
    expect(copy).toBeNull();
    expect(params(url).get("title")).toBe("The map is empty & grey");
    expect(params(url).get("body")).toBe("The map is empty & grey\nIt worked before.\n\n- Gramps Connect 1.0.0");
  });

  it("fills in each question of the form", () => {
    const { url, copy } = formLink(problem, FORM);
    expect(copy).toBeNull();
    expect(Object.fromEntries(params(url))).toEqual({
      usp: "pp_url", "entry.1": "Problem", "entry.2": problem.message, "entry.3": "da", "entry.4": "Gramps Connect 1.0.0",
    });
  });

  it("sends suggestions as JSON the merge script can read", () => {
    const suggestions = { language: "da", suggestions: [{ english: "Clear", context: "sky", text: "Klar" }, { english: "Copy", text: "Kopiér" }] };
    const body = issueBody({ kind: "translation", message: "", language: "da", details: [], suggestions });
    expect(JSON.parse(body.replace(/^```json\n|\n```$/g, ""))).toEqual(suggestions);
  });

  it("copies text too long for a link instead, keeping the link short", () => {
    const long = { ...problem, message: "æ".repeat(3000) };
    for (const link of [githubLink(long), formLink(long, FORM)]) {
      expect(link.copy).toContain(long.message);
      expect(link.url.length).toBeLessThan(2000);
    }
    expect(params(formLink(long, FORM).url).get("entry.1")).toBe("Problem");
  });
});

it("leaves the server's deprecated settings out of the details", () => {
  const lines = feedbackDetails({
    metadata: { gramps: { version: "6.0.0" }, deprecations: [{ option: "OLD_SETTING" }] },
    appVersion: "1.0.0", language: "da", desktop: false, screen: "map", browser: "Firefox",
  });
  expect(lines).toEqual([
    "Gramps 6.0.0", "Gramps Connect 1.0.0", "display language: da", "running as: hosted server", "screen: map", "browser: Firefox",
  ]);
});
