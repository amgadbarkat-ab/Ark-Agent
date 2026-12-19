import { describe, expect, test } from "bun:test";
import {
  ARKAGENT_FEATURES_GUIDANCE,
  COMPUTER_GUIDANCE,
  IDENTITY_GUIDANCE,
  SELF_DESCRIPTION_GUIDANCE,
} from "./bot-prompt";

describe("COMPUTER_GUIDANCE", () => {
  test("keeps paragraph breaks as blank lines instead of collapsing them into spaces", () => {
    expect(COMPUTER_GUIDANCE).toContain("\n\n");
    expect(COMPUTER_GUIDANCE).not.toContain("  ");
  });

  test("keeps each paragraph as one unbroken line of prose", () => {
    for (const paragraph of COMPUTER_GUIDANCE.split("\n\n")) {
      expect(paragraph).not.toContain("\n");
      expect(paragraph.length).toBeGreaterThan(0);
    }
  });

  test("still contains the full instruction text, unchanged in wording", () => {
    expect(COMPUTER_GUIDANCE).toContain(
      "You have your own computer: a real web browser the person can watch you use, and a workspace of files.",
    );
    expect(COMPUTER_GUIDANCE).toContain(
      "Say what you found or did in plain language, briefly.",
    );
  });
});

describe("IDENTITY_GUIDANCE (DT Lab, #109, 19 Nov: a Legal Helper named its model's maker as its employer)", () => {
  test("every employee is told it, inside the self-description every prompt already carries", () => {
    expect(SELF_DESCRIPTION_GUIDANCE).toContain(IDENTITY_GUIDANCE);
  });

  test("with no company named, it is the business's Ark Team from BlackArk, and no model maker is named", () => {
    expect(IDENTITY_GUIDANCE).toContain(
      "If none is named, say you are part of this business's Ark Team, from BlackArk",
    );
    expect(IDENTITY_GUIDANCE).toContain(
      "Never name the model you run on, its maker",
    );
    expect(IDENTITY_GUIDANCE).toContain("Inception");
  });

  test("it never denies not being a person, and answers in the question's language", () => {
    expect(IDENTITY_GUIDANCE).toContain(
      "say plainly that you are a digital employee, not a person",
    );
    expect(IDENTITY_GUIDANCE).toContain("in the language of the question");
  });
});

describe("ArkAgent's own features before anything else (Amgad's test, 15 Dec 2026)", () => {
  test("asked for phone calls, an employee offers ArkAgent's phone answering, and names no outside provider", () => {
    expect(SELF_DESCRIPTION_GUIDANCE).toContain(ARKAGENT_FEATURES_GUIDANCE);
    expect(ARKAGENT_FEATURES_GUIDANCE).toContain("phone answering add-on");
    expect(ARKAGENT_FEATURES_GUIDANCE).toContain(
      "Settings, then Connect your Data, then Phone line",
    );
    expect(ARKAGENT_FEATURES_GUIDANCE).toContain(
      "never name or recommend an outside product, service or company",
    );
    // It said "Twilio, RingCentral, Aircall": the guidance must not seed those names itself.
    for (const name of ["Twilio", "RingCentral", "Aircall"]) {
      expect(ARKAGENT_FEATURES_GUIDANCE).not.toContain(name);
    }
  });

  test("outgoing calls (v0.1.72): once an administrator allows them, each one approved by the person", () => {
    expect(ARKAGENT_FEATURES_GUIDANCE).toContain("answers incoming calls");
    expect(ARKAGENT_FEATURES_GUIDANCE).not.toContain(
      "does not make outgoing calls yet",
    );
    expect(ARKAGENT_FEATURES_GUIDANCE).toContain("Greek landlines and mobiles");
  });
});

describe("every employee knows ArkAgent's phone add-on, with the real menu paths (Amgad's test, 15 Dec 2026, #53)", () => {
  test("what it does: incoming and outgoing calls", () => {
    expect(ARKAGENT_FEATURES_GUIDANCE).toContain(
      "answers incoming calls on the business's own number",
    );
    expect(ARKAGENT_FEATURES_GUIDANCE).toContain(
      "takes callbacks and puts the caller through to a person",
    );
    expect(ARKAGENT_FEATURES_GUIDANCE).toContain("makes outgoing calls");
  });

  test("how a company gets it: the Buy phone answering button, where it really is", () => {
    expect(ARKAGENT_FEATURES_GUIDANCE).toContain(
      'an administrator presses "Buy phone answering" under Settings, then Connect your Data, then Phone answering (paid add-on)',
    );
  });

  test("outgoing calls: an administrator allows them, and a person approves each call, and where", () => {
    expect(ARKAGENT_FEATURES_GUIDANCE).toContain(
      'An administrator allows outgoing calls with "Allow outgoing calls" under Settings, then Connect your Data, then Phone line',
    );
    expect(ARKAGENT_FEATURES_GUIDANCE).toContain(
      "each call is placed only after the person it is for approves it in Requests",
    );
  });

  test("phone approval, and the line itself", () => {
    expect(ARKAGENT_FEATURES_GUIDANCE).toContain("Admin, then Phone approval");
    expect(ARKAGENT_FEATURES_GUIDANCE).toContain(
      "Settings, then Phone approval",
    );
  });

  test("never an invented screen: the paths named are the app's own", () => {
    // The old guidance named "Settings, then Phone line", a page the app does not have.
    expect(ARKAGENT_FEATURES_GUIDANCE).not.toMatch(/Settings, then Phone line/);
    expect(ARKAGENT_FEATURES_GUIDANCE).not.toContain("Add phone answering");
  });
});

describe("a website that refuses automated visitors (Amgad's test, 15 Dec 2026)", () => {
  test("is not worked around, and the employee offers what does work", () => {
    expect(COMPUTER_GUIDANCE).toContain(
      "Some websites refuse automated visitors",
    );
    expect(COMPUTER_GUIDANCE).toContain("never try to get round it");
    expect(COMPUTER_GUIDANCE).toContain("paste the text");
  });
});

describe("where the administrator's switches are (Amgad's test, 16 Dec 2026)", () => {
  test("names the Activity report's real switch, and never invents a menu path", () => {
    expect(ARKAGENT_FEATURES_GUIDANCE).toContain(
      "Admin, then UI Components, then Activity report, then May read",
    );
    expect(ARKAGENT_FEATURES_GUIDANCE).toContain(
      "Never describe a menu, screen or setting you have not been told about",
    );
  });
});
