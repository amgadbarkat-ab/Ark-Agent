/**
 * Vitrina's voice-overs (Amgad 6 Dec 2026): the computer's own voice, the script only through a file,
 * subtitles timed to the voice. The end-to-end test stands a small script in for espeak, so it runs
 * on any machine with FFmpeg (CI installs it); without FFmpeg it reports that and stops.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isSpeechLanguage,
  MAX_SPEECH_CHARS,
  macVoiceFor,
  missingVoiceAdvice,
  SPEECH_LANGUAGES,
  scriptFrom,
  speechCommand,
  subtitleLines,
  timedSubtitles,
  WINDOWS_SPEECH_SCRIPT,
} from "../src/plugins/speech";
import {
  callTool,
  detectVideoSetup,
  prepareCall,
  useVideoSetup,
} from "../src/plugins/video";

const SCRIPT =
  "Καλώς ήρθατε σε αυτή τη φωτεινή μεζονέτα στην Κηφισιά. Τρία υπνοδωμάτια, δύο μπάνια και ιδιωτικός κήπος, πέντε λεπτά από το μετρό. Θέλετε να την δείτε; Κλείστε ραντεβού σήμερα.";

describe("Vitrina voice-overs: which command speaks", () => {
  test("Windows uses its own PowerShell with a fixed script; the text and file names travel outside the command line", () => {
    const command = speechCommand({
      platform: "win32",
      language: "el",
      textFile: "C:\\t\\script.txt",
      outFile: "C:\\t\\spoken.wav",
    });
    expect(command?.command).toBe(
      "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    );
    expect(command?.args).not.toContain("Bypass");
    expect(command?.args.at(-1)).toBe(WINDOWS_SPEECH_SCRIPT);
    expect(command?.env).toEqual({
      ARK_SPEECH_TEXT: "C:\\t\\script.txt",
      ARK_SPEECH_OUT: "C:\\t\\spoken.wav",
      ARK_SPEECH_LANG: "el",
    });
    expect(WINDOWS_SPEECH_SCRIPT).not.toContain("script.txt");
    // A desktop voice first, then Windows' own voices, where the Greek language pack puts Stefanos.
    expect(WINDOWS_SPEECH_SCRIPT).toContain("System.Speech");
    expect(WINDOWS_SPEECH_SCRIPT).toContain("Windows.Media.SpeechSynthesis");
    expect(WINDOWS_SPEECH_SCRIPT).toContain("NO_VOICE");
  });

  test("a Mac uses say with a voice from its own list, and says how to add one when there is none", () => {
    const listing = [
      "Alex                en_US    # Most people recognize me by my voice.",
      "Eddy (English (UK)) en_GB    # Hello! My name is Eddy.",
      "Melina              el_GR    # Γεια σας! Με λένε Μελίνα.",
    ].join("\n");
    expect(macVoiceFor(listing, "el")).toBe("Melina");
    expect(macVoiceFor(listing, "en")).toBe("Alex");
    expect(macVoiceFor("Alex en_US # hi", "el")).toBeNull();
    const command = speechCommand({
      platform: "darwin",
      language: "el",
      textFile: "/t/script.txt",
      outFile: "/t/spoken.wav",
      macVoice: "Melina",
    });
    expect(command).toEqual({
      command: "/usr/bin/say",
      args: [
        "-v",
        "Melina",
        "-f",
        "/t/script.txt",
        "-o",
        "/t/spoken.wav",
        "--file-format=WAVE",
        "--data-format=LEI16@22050",
      ],
    });
    expect(
      speechCommand({
        platform: "darwin",
        language: "el",
        textFile: "/t/s",
        outFile: "/t/o",
        macVoice: null,
      }),
    ).toBeNull();
    expect(missingVoiceAdvice("darwin", "el")).toContain("Melina");
    expect(missingVoiceAdvice("win32", "el")).toContain("Ελληνικά");
    expect(missingVoiceAdvice("linux", "el")).toContain("espeak-ng");
  });

  test("speaks Greek, English, German, French and Italian, and refuses anything else", () => {
    expect(Object.keys(SPEECH_LANGUAGES).sort()).toEqual([
      "de",
      "el",
      "en",
      "fr",
      "it",
    ]);
    expect(isSpeechLanguage("de")).toBe(true);
    expect(isSpeechLanguage("es")).toBe(false);
    expect(isSpeechLanguage("toString")).toBe(false);
    expect(missingVoiceAdvice("win32", "de")).toContain("Deutsch");
    expect(
      macVoiceFor(
        "Anna                de_DE    # Hallo! Ich heiße Anna.",
        "de",
      ),
    ).toBe("Anna");
  });

  test("Linux uses espeak only where it is installed", () => {
    expect(
      speechCommand({
        platform: "linux",
        language: "el",
        textFile: "/t/s",
        outFile: "/t/o",
        espeak: null,
      }),
    ).toBeNull();
    expect(
      speechCommand({
        platform: "linux",
        language: "el",
        textFile: "/t/s",
        outFile: "/t/o",
        espeak: "/usr/bin/espeak-ng",
      })?.args,
    ).toEqual(["-v", "el", "-f", "/t/s", "-w", "/t/o"]);
  });
});

describe("Vitrina voice-overs: the script and its subtitles", () => {
  test("a script needs text, loses control characters, and is refused past about 90 seconds", () => {
    expect(() => scriptFrom("  ")).toThrow("needs a script");
    expect(scriptFrom("Γεια\u0007 σας  κόσμε")).toBe("Γεια σας κόσμε");
    // A Mac's voice obeys [[ … ]] commands inside plain text, such as minutes of silence.
    expect(scriptFrom("Καλώς [[slnc 99999999]] ήρθατε [[rate 1]]")).toBe(
      "Καλώς ήρθατε",
    );
    expect(() => scriptFrom("[[slnc 5000]]")).toThrow("needs a script");
    expect(() => scriptFrom("α".repeat(MAX_SPEECH_CHARS + 1))).toThrow(
      "Shorten it",
    );
  });

  test("lines follow sentences, including the Greek question mark, and long ones are cut at words", () => {
    const lines = subtitleLines(SCRIPT);
    expect(lines[0]).toBe(
      "Καλώς ήρθατε σε αυτή τη φωτεινή μεζονέτα στην Κηφισιά.",
    );
    expect(lines).toContain("Θέλετε να την δείτε;");
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(70);
    expect(lines.join(" ")).toBe(SCRIPT);
  });

  test("subtitles run back to back from 0 to the end of the voice-over", () => {
    const timed = timedSubtitles(SCRIPT, 14.2);
    expect(timed[0]?.from).toBe(0);
    expect(timed.at(-1)?.to).toBe(14.2);
    for (let i = 1; i < timed.length; i++) {
      expect(timed[i]?.from).toBe(timed[i - 1]?.to as number);
    }
    expect(timedSubtitles(SCRIPT, 0)).toEqual([]);
  });
});

describe("Vitrina voice-overs: end to end", () => {
  const setup = detectVideoSetup({ enabled: true });
  const haveFfmpeg = Boolean(setup.ffmpeg && setup.ffprobe && setup.font);
  let root = "";

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ark-speech-test-"));
    await mkdir(join(root, "media", "in"), { recursive: true });
    // Stands in for espeak: checks it was given the language and a script file, then "speaks" 4 s.
    const fake = join(root, "fake-espeak");
    await writeFile(
      fake,
      [
        "#!/bin/sh",
        '[ "$1" = "-v" ] && [ "$3" = "-f" ] && [ -s "$4" ] && [ "$5" = "-w" ] || exit 9',
        `echo "$2" > "${join(root, "language")}"`,
        `exec "${setup.ffmpeg}" -y -loglevel error -f lavfi -i sine=frequency=300:duration=4 "$6"`,
      ].join("\n"),
    );
    await chmod(fake, 0o755);
    useVideoSetup({
      ...setup,
      mediaDir: join(root, "media"),
      speech: { platform: "linux", espeak: fake },
    });
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("speaks into media/in/voiceovers and answers with the file, its length and timed subtitles", async () => {
    if (!haveFfmpeg) {
      console.log(
        "speech.test.ts: no FFmpeg here; the end-to-end test did not run.",
      );
      return;
    }
    const result = await callTool(
      { url: "builtin://video" },
      "make_voiceover",
      {
        name: "Μεζονέτα Κηφισιά",
        text: SCRIPT,
      },
    );
    expect(result.isError).toBe(false);
    expect(result.text).toContain("voiceovers/mezoneta-kifisia.wav");
    expect(result.text).toContain("4.0 seconds");
    expect(result.text).toContain('"from":0');
    expect(await Bun.file(join(root, "language")).text()).toBe("el\n");
    expect(
      await Bun.file(
        join(root, "media", "in", "voiceovers", "mezoneta-kifisia.wav"),
      ).exists(),
    ).toBe(true);
  });

  test("says how to add a voice when the computer has none", async () => {
    if (!haveFfmpeg) return;
    useVideoSetup({
      ...setup,
      mediaDir: join(root, "media"),
      speech: { platform: "linux", espeak: null },
    });
    const result = await callTool(
      { url: "builtin://video" },
      "make_voiceover",
      {
        name: "x",
        text: "Γεια σας.",
      },
    );
    expect(result.isError).toBe(true);
    expect(result.text).toContain("espeak-ng");
  });

  test("refuses an unknown language", async () => {
    if (!haveFfmpeg) return;
    const result = await callTool(
      { url: "builtin://video" },
      "make_voiceover",
      {
        name: "x",
        text: "Hola.",
        language: "es",
      },
    );
    expect(result.isError).toBe(true);
    expect(result.text).toContain("it (Italian)");
  });
  test("the person approves every word before it is spoken, and is told when a file is replaced", async () => {
    if (!haveFfmpeg) return;
    const first = await prepareCall({}, "make_voiceover", {
      name: "Νέο",
      text: "Τρία υπνοδωμάτια με θέα.",
    });
    expect(first.refused).toBeUndefined();
    expect(first.summary).toContain("«Τρία υπνοδωμάτια με θέα.»");
    expect(first.summary).toContain("voiceovers/neo.wav");
    expect(first.summary).not.toContain("replacing");
    const again = await prepareCall({}, "make_voiceover", {
      name: "Μεζονέτα Κηφισιά",
      text: "Γεια σας.",
    });
    expect(again.summary).toContain("replacing the file of that name");
    const bad = await prepareCall({}, "make_voiceover", {
      name: "x",
      text: " ",
    });
    expect(bad.refused).toContain("needs a script");
  });

  test("a voice-over that runs past 90 seconds is refused and not kept", async () => {
    if (!haveFfmpeg) return;
    const long = join(root, "long-espeak");
    await writeFile(
      long,
      `#!/bin/sh\nexec "${setup.ffmpeg}" -y -loglevel error -f lavfi -i sine=frequency=300:duration=100 "$6"\n`,
    );
    await chmod(long, 0o755);
    useVideoSetup({
      ...setup,
      mediaDir: join(root, "media"),
      speech: { platform: "linux", espeak: long },
    });
    const result = await callTool(
      { url: "builtin://video" },
      "make_voiceover",
      {
        name: "too-long",
        text: "Γεια σας.",
      },
    );
    expect(result.isError).toBe(true);
    expect(result.text).toContain("90 seconds");
    expect(
      await Bun.file(
        join(root, "media", "in", "voiceovers", "too-long.wav"),
      ).exists(),
    ).toBe(false);
  });
});
