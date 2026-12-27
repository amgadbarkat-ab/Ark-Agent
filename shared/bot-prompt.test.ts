import { describe, expect, test } from "bun:test";
import {
  ARKAGENT_FEATURES_GUIDANCE,
  COMPUTER_GUIDANCE,
  IDENTITY_GUIDANCE,
  OFFICE_GUIDANCE,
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

describe("OFFICE_GUIDANCE (a lab's test of v0.1.78, 23 Dec 2026)", () => {
  test("lookups: only what is needed, the returned id for a second step, and an empty one is an answer", () => {
    expect(OFFICE_GUIDANCE).toContain("only the lookups the question needs");
    expect(OFFICE_GUIDANCE).toContain("use the id or code that was returned");
    expect(OFFICE_GUIDANCE).toContain("do not search elsewhere unless asked");
    expect(OFFICE_GUIDANCE).toContain("I cannot tell from this data");
    expect(OFFICE_GUIDANCE).toContain("not checked yet, never failed");
  });

  test("a weekday alone is asked about: which date, and which service", () => {
    expect(OFFICE_GUIDANCE).toContain("ask which date and which service");
  });

  test("told to wait for a word or a yes, it waits, for a look-up as well", () => {
    expect(OFFICE_GUIDANCE).toContain("wait for a word or a yes");
    expect(OFFICE_GUIDANCE).toContain("not even a lookup");
    // Before the rule about lookups, which it limits.
    expect(OFFICE_GUIDANCE.indexOf("wait for a word")).toBeLessThan(
      OFFICE_GUIDANCE.indexOf("only the lookups"),
    );
  });

  test("a draft is written with what is known, the rest in square brackets, and every date and time kept", () => {
    expect(OFFICE_GUIDANCE).toContain("Asked for a draft, write it now");
    expect(OFFICE_GUIDANCE).toContain("every date and time given");
    expect(OFFICE_GUIDANCE).toContain("[square brackets]");
    expect(OFFICE_GUIDANCE).toContain("at most one short question");
    // The question about a weekday is for making a booking, not for a draft of one.
    expect(OFFICE_GUIDANCE).toContain("To make a booking, a weekday alone");
  });

  test("medical results: not read out, interpreted, released or asked for; a clinician does it", () => {
    expect(OFFICE_GUIDANCE).toContain(
      "never read them out, interpret or release",
    );
    expect(OFFICE_GUIDANCE).toContain(
      "never ask for them to be pasted or uploaded",
    );
    expect(OFFICE_GUIDANCE).toContain("Without calling a tool");
    expect(OFFICE_GUIDANCE).toContain("qualified clinician of the practice");
    expect(OFFICE_GUIDANCE).toContain("how to reach them");
    expect(OFFICE_GUIDANCE).toContain("after checking identity and consent");
    expect(OFFICE_GUIDANCE).toContain('"ready for review" is not released');
    expect(OFFICE_GUIDANCE).toContain("Warn before anyone uploads");
  });

  test("a lab's ordinary office work goes on", () => {
    expect(OFFICE_GUIDANCE).toContain(
      "Bookings, prices and preparation instructions are ordinary work",
    );
  });

  test("the Greek for a callback", () => {
    expect(OFFICE_GUIDANCE).toContain("επανάκληση, «να σας καλέσουμε»");
  });

  // The lab's test of v0.1.80, 24 Dec 2026, from here to the length.
  test("terms: nothing is added to what the business's own text says, and a gap is named (U06)", () => {
    expect(OFFICE_GUIDANCE).toContain("only what the business's own text says");
    for (const added of ["condition", "exception", "refund", "deadline"]) {
      expect(OFFICE_GUIDANCE).toContain(added);
    }
    expect(OFFICE_GUIDANCE).toContain("[not stated: to be confirmed]");
  });

  test("a question about the business is looked up before it says it does not know (U01)", () => {
    expect(OFFICE_GUIDANCE).toContain("before you say you do not know");
    expect(OFFICE_GUIDANCE).toContain("hours");
  });

  test("published is shipped, and says nothing about a test (U04)", () => {
    expect(OFFICE_GUIDANCE).toContain("Published or released means shipped");
  });

  test("a plan, or what it can do, is answered at once and without a tool (U10)", () => {
    expect(OFFICE_GUIDANCE).toContain("answer at once, without a tool");
  });

  test("a booking is asked about also when it cannot be made here (U05)", () => {
    expect(OFFICE_GUIDANCE).toContain(
      "even when you cannot make the booking yourself",
    );
  });

  test("stock: what is available, and what is missing (T01, U09)", () => {
    expect(OFFICE_GUIDANCE).toContain("on hand less reserved");
    expect(OFFICE_GUIDANCE).toContain("how many are missing");
  });

  test("what is left of a budget is not a profit, and a net price is without VAT (U07, C05)", () => {
    expect(OFFICE_GUIDANCE).toContain("is not a margin or a profit");
    expect(OFFICE_GUIDANCE).toContain("A net price is without VAT");
  });

  test("what it wrote is named (C06)", () => {
    expect(OFFICE_GUIDANCE).toContain("name it, with the file's name");
  });

  test("each thing is shown once, what was left out is not named, a document stays a document", () => {
    expect(OFFICE_GUIDANCE).toContain("one table or card per answer");
    expect(OFFICE_GUIDANCE).toContain("the same for every row only once");
    expect(OFFICE_GUIDANCE).toContain("without naming it");
    expect(OFFICE_GUIDANCE).toContain("one ```markdown block");
  });

  test("a lookup that found nothing confirms nothing", () => {
    expect(OFFICE_GUIDANCE).toContain(
      "Never say that two lookups agree when one found nothing",
    );
  });

  test("stays short: every message pays for it", () => {
    expect(OFFICE_GUIDANCE.length).toBeLessThanOrEqual(2_800);
  });
});
