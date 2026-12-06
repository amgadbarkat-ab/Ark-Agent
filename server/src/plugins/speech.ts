/**
 * Voice-overs from the computer's own voice (Vitrina, Amgad 6 Dec 2026: as much as possible built in,
 * at no cost to BlackArk or the customer).
 *
 * WHICH VOICE. The one the operating system already has, so nothing is installed, no key is needed and
 * nothing leaves the computer:
 * - Windows: a desktop voice for the language if there is one, otherwise Windows' own voices, where the
 *   Greek language pack puts Greek (Stefanos). Through Windows PowerShell 5.1, which every Windows has.
 * - Mac: `say` with a voice for the language (Greek: Melina, added in System Settings).
 * - Linux: espeak-ng or espeak, if the person installed it.
 *
 * WHAT IS TRUSTED. The script text reaches the voice through a file, never through the command line.
 * The Windows script is a constant; the file names reach it through environment variables. A Mac voice
 * name comes from the system's own list and is passed as one argument, without a shell. The voices are
 * started by their full path (Security Engineer, v0.1.67 L4), and `[[ … ]]` speech commands, which a
 * Mac's voice obeys inside plain text, are taken out of the script (L2).
 */

/** Where the Mac's voice is; `say` is part of every macOS. */
export const MAC_SAY = "/usr/bin/say";

/** Windows PowerShell 5.1, which every Windows has, by its full path. */
export function windowsPowerShell(systemRoot = "C:\\Windows"): string {
  return `${systemRoot.replace(/[\\/]+$/, "")}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
}

/**
 * The voice-over languages (Amgad, 6 Dec 2026: Vitrina also for tourism properties, whose guests
 * come mostly from abroad): Greek, English, German, French and Italian.
 */
export const SPEECH_LANGUAGES = {
  el: { name: "Greek", own: "Ελληνικά", mac: " (Melina)" },
  en: { name: "English", own: "English", mac: "" },
  de: { name: "German", own: "Deutsch", mac: "" },
  fr: { name: "French", own: "Français", mac: "" },
  it: { name: "Italian", own: "Italiano", mac: "" },
} as const;

export type SpeechLanguage = keyof typeof SPEECH_LANGUAGES;

export function isSpeechLanguage(value: unknown): value is SpeechLanguage {
  return typeof value === "string" && Object.hasOwn(SPEECH_LANGUAGES, value);
}

export const MAX_SPEECH_CHARS = 1500;

/** One subtitle line, in seconds of the finished video (the voice-over starts at 0). */
export type TimedLine = { from: number; to: number; text: string };

export type SpeechCommand = {
  command: string;
  args: string[];
  env?: Record<string, string>;
};

/** How to add the language's voice, said when the computer has none. */
export function missingVoiceAdvice(
  platform: string,
  language: SpeechLanguage,
): string {
  const { name: lang, own, mac } = SPEECH_LANGUAGES[language];
  if (platform === "win32") {
    return `This computer has no ${lang} voice. In Windows: Settings → Time & language → Language & region → Add a language → ${own}, with Text-to-speech ticked. Then ask again; nothing needs restarting.`;
  }
  if (platform === "darwin") {
    return `This Mac has no ${lang} voice. System Settings → Accessibility → Spoken Content → System voice → Manage Voices → ${lang}${mac}. Then ask again.`;
  }
  return `This computer has no voice for ${lang}. Install espeak-ng (for example: sudo apt install espeak-ng), then ask again.`;
}

/**
 * Windows: a desktop (SAPI) voice for the language first; otherwise Windows' own (OneCore) voices,
 * which is where a language pack's voice is. Exit 3 with NO_VOICE when neither has one.
 */
export const WINDOWS_SPEECH_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$text = [IO.File]::ReadAllText($env:ARK_SPEECH_TEXT, [Text.Encoding]::UTF8)",
  "$lang = $env:ARK_SPEECH_LANG",
  "$out = $env:ARK_SPEECH_OUT",
  "Add-Type -AssemblyName System.Speech",
  "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer",
  "$v = $s.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq $lang } | Select-Object -First 1",
  "if ($v) { $s.SelectVoice($v.VoiceInfo.Name); $s.SetOutputToWaveFile($out); $s.Speak($text); $s.Dispose(); exit 0 }",
  "$s.Dispose()",
  "Add-Type -AssemblyName System.Runtime.WindowsRuntime",
  "[void][Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]",
  "[void][Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]",
  "$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]",
  "function Await($op, [Type]$type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); [void]$t.Wait(-1); $t.Result }",
  '$voice = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $_.Language -like "$lang*" } | Select-Object -First 1',
  "if (-not $voice) { [Console]::Error.WriteLine('NO_VOICE'); exit 3 }",
  "$w = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer",
  "$w.Voice = $voice",
  "$stream = Await ($w.SynthesizeTextToStreamAsync($text)) ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])",
  "$reader = New-Object Windows.Storage.Streams.DataReader($stream.GetInputStreamAt(0))",
  "$size = [uint32]$stream.Size",
  "[void](Await ($reader.LoadAsync($size)) ([uint32]))",
  "$bytes = New-Object byte[] $size",
  "$reader.ReadBytes($bytes)",
  "[IO.File]::WriteAllBytes($out, $bytes)",
  "exit 0",
].join("\n");

/** The first voice in `say -v ?` output whose locale is the language, or null. */
export function macVoiceFor(
  listing: string,
  language: SpeechLanguage,
): string | null {
  for (const line of listing.split(/\r?\n/)) {
    const match = /^(.+?)\s+([a-z]{2,3})[_-][A-Za-z]{2,4}\s+#/.exec(line);
    if (match?.[1] && match[2] === language) return match[1].trim();
  }
  return null;
}

/** The command that speaks `textFile` into `outFile` (WAV) on this platform. */
export function speechCommand(input: {
  platform: string;
  language: SpeechLanguage;
  textFile: string;
  outFile: string;
  macVoice?: string | null;
  espeak?: string | null;
  systemRoot?: string;
}): SpeechCommand | null {
  const { platform, language, textFile, outFile } = input;
  if (platform === "win32") {
    return {
      command: windowsPowerShell(input.systemRoot),
      args: [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        WINDOWS_SPEECH_SCRIPT,
      ],
      env: {
        ARK_SPEECH_TEXT: textFile,
        ARK_SPEECH_OUT: outFile,
        ARK_SPEECH_LANG: language,
      },
    };
  }
  if (platform === "darwin") {
    if (!input.macVoice) return null;
    return {
      command: MAC_SAY,
      args: [
        "-v",
        input.macVoice,
        "-f",
        textFile,
        "-o",
        outFile,
        "--file-format=WAVE",
        "--data-format=LEI16@22050",
      ],
    };
  }
  if (!input.espeak) return null;
  return {
    command: input.espeak,
    args: ["-v", language, "-f", textFile, "-w", outFile],
  };
}

/** Checks and tidies the script: some text, at most MAX_SPEECH_CHARS, no control characters. */
export function scriptFrom(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("The voice-over needs a script.");
  }
  const clean = [...value]
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return ch === "\n" || (code >= 0x20 && code !== 0x7f);
    })
    .join("")
    .replace(/\[\[[^\]]*\]\]/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
  if (!clean) throw new Error("The voice-over needs a script.");
  if (clean.length > MAX_SPEECH_CHARS) {
    throw new Error(
      `The script is ${clean.length} characters; the most is ${MAX_SPEECH_CHARS} (about 90 seconds of speech). Shorten it.`,
    );
  }
  return clean;
}

const MAX_LINE = 70;

/** Splits a script into subtitle-sized lines: by sentence, then long sentences at commas or words. */
export function subtitleLines(script: string): string[] {
  // Greek asks with ";" and pauses with "·".
  const sentences = script
    .split(/(?<=[.!?;·…])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const lines: string[] = [];
  for (const sentence of sentences) {
    if (sentence.length <= MAX_LINE) {
      lines.push(sentence);
      continue;
    }
    let current = "";
    for (const word of sentence.split(/\s+/)) {
      const next = current ? `${current} ${word}` : word;
      if (next.length > MAX_LINE && current) {
        lines.push(current);
        current = word;
      } else {
        current = next;
        if (/[,:]$/.test(word) && current.length >= MAX_LINE / 2) {
          lines.push(current);
          current = "";
        }
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

/**
 * Subtitles timed to a voice-over `seconds` long: each line gets a share of the time in proportion
 * to its length, back to back from 0, in tenths of a second.
 */
export function timedSubtitles(script: string, seconds: number): TimedLine[] {
  const lines = subtitleLines(script);
  if (lines.length === 0 || !(seconds > 0)) return [];
  const weight = (line: string) => line.length + 8;
  const total = lines.reduce((sum, line) => sum + weight(line), 0);
  const round = (n: number) => Math.round(n * 10) / 10;
  const timed: TimedLine[] = [];
  let at = 0;
  for (const [index, line] of lines.entries()) {
    const to =
      index === lines.length - 1
        ? seconds
        : at + (seconds * weight(line)) / total;
    timed.push({ from: round(at), to: round(to), text: line });
    at = to;
  }
  return timed.filter((line) => line.to > line.from);
}
