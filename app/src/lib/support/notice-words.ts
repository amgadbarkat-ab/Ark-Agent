/**
 * What the app says when BlackArk answers: in English only, whatever language the app is set to
 * (Amgad, 28 Dec 2026). So these are not given to `t()` and have no Greek, on purpose; everything
 * around them stays in the person's language.
 */
export const NOTICE_WORDS = {
  caseTitle: "BlackArk replied to you",
  oneCase: (number: number, subject: string) => `Case #${number}: ${subject}`,
  manyCases: (count: number) => `${count} of your requests have a new answer.`,
  readAnswer: "Read the answer",
  chatTitle: "BlackArk replied in the chat",
  chatDetail: "Your answer is in the chat with BlackArk.",
  openChat: "Open the chat",
  hide: "Hide this notice",
  newAnswer: "New answer",
  count: (count: number) =>
    count === 1
      ? "1 new answer from BlackArk"
      : `${count} new answers from BlackArk`,
};
