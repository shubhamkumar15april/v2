// Whether a password is easy to guess (OWASP ASVS 2.1.7). Mirrored by PasswordStrength in .NET: change both together.

/** Words that open lists of common passwords, and words anybody would try on a gym's own app. */
const commonWords = [
  "administrator", "password", "passcode", "sunshine", "princess", "football", "baseball", "superman", "starwars",
  "whatever", "computer", "internet", "iloveyou", "changeme", "reception", "trustno", "welcome", "letmein", "charlie",
  "michael", "jessica", "freedom", "cricket", "krishna", "fitness", "workout", "manager", "trainer", "default",
  "monkey", "dragon", "master", "shadow", "secret", "ganesh", "qwerty", "batman", "summer", "winter", "spring",
  "autumn", "member", "access", "hello", "login", "admin", "india", "money", "owner", "staff", "guest", "forge",
  "jesus", "pass", "love", "user", "test", "temp", "gym", "god",
]; // prettier-ignore
const rows = [
  "abcdefghijklmnopqrstuvwxyz",
  "01234567890",
  "qwertyuiop",
  "asdfghjkl",
  "zxcvbnm",
  "1qaz2wsx3edc4rfv5tgb",
];
const runs = [...rows, ...rows.map((row) => [...row].reverse().join(""))];

const standIns: Record<string, string> = {
  "@": "a", "4": "a", "8": "b", "3": "e", "9": "g", "1": "i", "!": "i", "|": "i", l: "i", "0": "o", $: "s", "5": "s", "7": "t", "+": "t",
}; // prettier-ignore
/** One character for each character: p@ssw0rd and password read the same. */
const plain = (text: string) => Array.from(text, (character) => standIns[character] ?? character).join("");
const words = commonWords.map(plain);

/** Blanks out alphabet, number and keyboard rows of four or more, and one character repeated three times or more. */
function withoutRuns(text: string): string {
  let left = "";
  for (let at = 0; at < text.length;) {
    let length = 1;
    while (text[at + length] === text[at]) length += 1;
    if (length < 3) {
      length = 1;
      while (at + length < text.length && runs.some((run) => run.includes(text.slice(at, at + length + 1))))
        length += 1;
      if (length < 4) length = 1;
    }
    left += length === 1 ? text[at] : " ";
    at += length;
  }
  return left;
}

/**
 * Takes away what a guesser tries first (common words, number and keyboard rows, the person's own name and address) and
 * asks whether enough is left. `about` is what is known of the person: email address, name, gym.
 */
export function easyToGuess(password: string, about: readonly string[] = []): boolean {
  const own = about
    .flatMap((text) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u))
    .filter((word) => word.length >= 4)
    .map(plain)
    .sort((a, b) => b.length - a.length);
  let left = plain(withoutRuns(password.toLowerCase()));
  for (const word of [...own, ...words]) left = left.replaceAll(word, " ");
  return left.replace(/[^\p{L}\p{N}]/gu, "").length < 6;
}
