# Reading paper member forms (plan)

**Status: proposed, 2026-12-26. The printed form is designed ([below](#the-printed-form)); nothing is built in the app.** Each phase needs the owner's yes.

**Main need (owner, 2026-12-26): old forms already filled in.** Do [that job](#old-filled-forms) first. There are more than 300, so test computer reading before typing them all. It needs no new app feature. The rest of this plan is for new forms at the desk and waits.

## Old filled forms

A one-time job: turn the pile into one spreadsheet, check it, and load it with the member import Forge already has.

1. **Count and sample.** Count the forms and the different layouts. Take one blank form of each layout.
2. **Time ten by hand.** Type ten forms into the import's template and note the minutes. If the whole pile is a day or two of typing, type it: no reading errors, and no details leave the gym.
3. **Test reading**, only if typing takes too long. Copy the 30 **made-up** people in [test-people.pdf](../product/paper-form/test-people.pdf) onto blank old forms, in different handwriting; numbers 25 to 30 are in Hindi. The right answers for scoring are in [test-people.csv](../product/paper-form/test-people.csv). Their mobile numbers lie outside every Indian number range, so they belong to nobody. **Never import this file:** Forge's phone check is looser and would accept it. Try Claude first, because it can read any layout and return named fields; compare Google on the same copies. The bar is the one in [Phases](#phases).
4. **Read in batches of about 50** into a spreadsheet, one row per form. Write a number on each form and in its row, so a row can be traced to its paper. Unclear values stay empty.
5. **Check every row against its form.** A wrong digit in a mobile number still looks valid, so the import cannot find it.
6. **Import** with **Import CSV**: check the rows, correct them, then the owner applies. Start with one small batch, because there is no undo button for an import.

**What the import takes today:** first name, last name, mobile, email, notes, old member number.

- **Name, mobile and email are all required.** Old forms without an email are refused. Count these in step 1; making email optional would be a separate decision.
- **Each mobile number can be used once per branch.** Family members who share a number are refused after the first. The owner can add them by hand, giving the reason the number is shared.
- **Date of birth, gender, address, relative, emergency contact and goal are not imported.** Add them when the member next visits, or extend the import first (contract, both backends and the database).
- **Plans, payments and dues are not imported.** Active members still need their membership added.

**Consent:** members who filled an old form probably never agreed to an outside service reading it. Ask a legal adviser before sending any real one. Cover ID numbers, health answers, signatures and photos first. Claude's model keeps data for 30 days; Google says it does not store it.

Keep the photos and the spreadsheet only until the import is checked, then delete them.

## What it does at the desk

The desk photographs a filled paper form. Forge reads it and fills the normal Add new member form. A person checks every value and saves as today. Nothing is saved from a scan on its own.

It helps when many paper forms wait to be typed, such as after an event or an open day. For someone standing at the desk, typing the details once is as quick and has no reading errors.

The Forge form does not help with old forms, which have their own layout: see [Old filled forms](#old-filled-forms).

## Recommendation for new forms

1. Print a **Forge form** with one box per field and capital letters in separate squares. Fixed boxes are much easier to read than free layouts.
2. Read it with **Google Cloud Vision**, called from the server.
3. **Test before building the feature** (phase 1). No accuracy figure in this plan has been measured.

### Ways to read a form, compared

| Way | English handwriting | Hindi handwriting | Cost per form | Where the photo goes |
| --- | --- | --- | --- | --- |
| Tesseract.js, inside the browser | Poor: its own FAQ says so | Poor | Free | Stays on the device |
| **Google Cloud Vision** | Supported | Experimental | First 1,000 a month free, then $1.50 per 1,000 | Google, US or EU endpoints; handled in memory, not stored, not used for training |
| Azure Document Intelligence | Supported | Not listed | Not confirmed (500 pages a month free) | Microsoft |
| Claude (Opus 5.6) | To be tested | To be tested | About $0.04 (estimate) | Anthropic; this model requires 30-day retention |

- Claude can read any layout and return named fields directly, so it is the fallback if Google fails the test or if old forms have many layouts.
- Google returns words and their positions. Forge must match them to fields, which is simple only on the Forge form.
- The Claude estimate is one full-size image (4,784 tokens at $4 per million) plus about 1,000 output tokens at $20 per million.

## The printed form

[member-form.pdf](../product/paper-form/member-form.pdf) is the form; [member-form-test.pdf](../product/paper-form/member-form-test.pdf) is the same page marked as a numbered test copy. Both are printed from [member-form.html](../product/paper-form/member-form.html) (add `?test` for the test copy): one A4 page, printed at 100%.

- It asks for the same details as Add new member, and nothing else. First name, last name, mobile and email are marked as needed.
- One pale box per letter, dark tick boxes for choices. Names have 26 boxes, email 52, address 78; longer ones are typed by hand.
- Only the part inside the four black squares would be sent to be read. The consent answer and signature sit below them.
- The consent wording is a draft and names Google. Change it if another service is chosen.
- The code MF1 at the bottom names the layout. A moved box needs a new code.

## At the desk

1. **Enroll and pay → Add new member → Scan a paper form.** The same button can go on New enquiry later.
2. Take a photo or choose a JPEG or PNG. On a phone the button opens the phone's own camera.
3. The photo shows beside the form. Filled fields are marked "Check this"; unclear ones stay empty.
4. The desk corrects the values and saves. The usual checks, messages and duplicate search apply.

If reading fails or the service is off, the empty form is still there to type into. Closing the page discards the photo and the values.

**Fields:** first name, last name, mobile, email, date of birth, gender, address, relative, emergency contact, goal. **Never read:** ID numbers (Aadhaar, PAN), health answers, signatures, payment or plan details.

**Extra care:** mobile, email and date of birth must each be confirmed before saving, because one wrong character still looks valid.

## Privacy

- The photo is never stored by Forge, written to logs or put in the audit record. The audit row holds who scanned, when, and whether it worked.
- The browser shrinks the photo first, which also removes its hidden location data.
- The printed form says that an outside service reads it, with a consent tick box. No tick means typing by hand. The owner or a legal adviser should approve this wording.
- Most duties under India's data protection rules (notice and consent) are reported to start in May 2027. Ask an adviser about sending data abroad and about members under 18.
- Off by default. The owner turns it on for each branch, with their password.

## What must change

| Part | Change |
| --- | --- |
| Contract | One new internal operation, `POST /member-forms/read`: desk roles, rate limited, refused in a closed branch. It returns suggested values and creates no member |
| Backends | The same operation in the BFF and .NET, tested with a fake reader |
| Request size | A limit for this operation only (about 2 MB); the general 256 KB limit stays |
| Database | One migration: `provider_connectors` allows only payment, messaging and accounting today, so it needs a new category. No new table |
| Settings | A connection card: on or off, key (encrypted as today), test button |
| Web | Scan button, photo beside the form, "Check this" marks, printable Forge form |
| Security headers | No change expected: the photo goes to Forge's own server, and the phone's camera app is used. Confirm on real phones |
| Demo mode | A clearly labelled sample form with made-up details; no outside call |

Left out: PDF files, many forms at once, keeping scans, automatic saving, ID documents.

## Phases

1. **Test.** Print the test copy and fill about 30 with **made-up** people in different handwriting, some in Hindi, some photographed badly. Compare Google and Claude field by field. This needs an account and key that the owner creates.
2. **Decide.** Go on only if mobile numbers are right on at least 95% of forms, unclear values come back empty rather than wrong, and checking a form is faster than typing it. The 95% is a suggested bar.
3. **Build** for Add new member, switched off, with demo mode and tests.
4. **Try** at one branch for two weeks. Count corrections per field, never the values.
5. **Extend** to enquiries if the trial is good.

If phase 1 fails, stop there and keep the printed form: it still makes typing faster.

## Tests

- Both backends: allowed roles, closed branch, size and file type, rate limit, service down, unreadable form, and no form content in logs or audit.
- Web: values are only suggestions, the three confirmations, wrong values still refused, keyboard use, phone layout.
- The phase 1 forms stay as a repeatable accuracy check, run by hand because each run calls a paid service.

## Sources (checked 2026-12-26)

- [Tesseract.js FAQ](https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/docs/faq.md)
- Google Cloud Vision: [languages](https://docs.cloud.google.com/vision/docs/languages), [data use](https://docs.cloud.google.com/vision/docs/data-usage), [regions](https://docs.cloud.google.com/vision/docs/ocr), [prices](https://cloud.google.com/vision/pricing?hl=hi)
- Azure: [languages](https://learn.microsoft.com/en-us/azure/ai-services/document-intelligence/language-support/ocr), [prices](https://azure.microsoft.com/en-us/pricing/details/document-intelligence/)
- [Claude image limits](https://platform.claude.com/docs/en/build-with-claude/vision)
- [Data protection rules 2025, timeline](https://www.legal500.com/firms/237811-saga-legal/c-india/news-and-developments/the-privacy-timer-starts-now-analysing-the-dpdp-rules-and-its-18-month-countdown)
