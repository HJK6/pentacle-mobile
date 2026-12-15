# Typed question cards

A question may carry an optional `card` object (contract: the daemon's typed question
cards document). The deck, the overlay and the embedded card draw the kind of ask and its
details in fixed places. A question without `card`, or with a `card` this build cannot read,
shows the generic card unchanged and stays answerable.

## Reading a card

- `src/services/typedQuestionCard.ts` — `parseQuestionCard(raw, {responseMode, options})`
  is the strict reader: version, kind, subkind, every block type and its limits, option
  extras (`group`/`chip`, `entry`, `image`), `input`, `design`, and the kind rules (`recommended`
  only on single choice and never on check, review or routine; `routine` has two options; a
  review has one; a link `url` is `https://` with no whitespace; a review's `design.screens`
  never repeats a `view_id`). Anything unreadable returns `null`.
- `durableQuestionCardModel` (`agentQuestionNotifications.ts`) stores the card as
  `question.typed_card` and carries each option's `value` and extras. A typed card is always
  allowed his own answer text.
- `typed_cards_v1.json` in `tests/fixtures/` is the contract fixture (twelve cards); the
  harness fixture `session:typed_cards` builds its notifications from it.

## Drawing

`src/components/questions/typed/`:

| File | What |
|---|---|
| `TypedCardBody.tsx` | title, deadline, blocks, answer area, blocks after, own-answer field; routes a review to `ReviewCard` |
| `TypedBlocks.tsx` | amount + facts (one box), flag, link, meter, steps, list, image, preview, text |
| `TypedOptions.tsx` | plain rows with RECOMMENDED, grouped rows with "Applies to" chips, number stepper, picture tiles with the picked one larger |
| `TypedFooter.tsx` | Skip + Send; routine buttons; action primary (and "Send code"); input "Send 8 mm"; review Give feedback / Approve / Cancel / Send feedback |
| `LaterChips.tsx` | "Or do it later" on an action card: In 1 hour, Tonight (9 PM, hidden from 8 PM), Tomorrow morning (8 AM), Pick a time |
| `ReviewCard.tsx` | screen carousel, strip, drag, Design hand-off, stale-version line, feedback box with speech to text |
| `typedAnswer.ts` | selection, "can send", and the text-slot encoding (pure) |
| `QuestionPicture.tsx`, `useQuestionPicture.ts` | blob pictures with a placeholder; cached per session |

The header shows the kind line (`APPROVAL · SPEND`, `REVIEW · DESIGN`) above the source line.
Typed cards are drawn in the theme's green.

## Rules worth knowing

- **One Send, one question.** Send on a typed card submits that card only. A typed card is
  never part of the deck's send-all, and an untouched recommendation is never sent from
  another card.
- **Recommendation.** Shown selected while the card has no draft; it is a suggestion, not an
  answer. Touching the card (typing, choosing) ends it. `check`, `review`, `routine` never
  preselect.
- **One text field.** Typing clears the selection; choosing an option afterwards keeps the
  text as a note. Encoding: input `8 mm` (+ `\nnote`), entry `85%` (+ `\nnote`), note on an
  option, own answer with no selection, the code as text.
- **Action card.** Without an input, the first option is the footer's primary and the others
  are chips that answer by themselves (a typed own answer is sent alone, and then every option
  is a chip that sends with it as the note). With an input, the value is sent as text (a number
  with its unit), and the options are chips.
- **Action card primary.** The recommended option when the card names one, otherwise the first;
  the rest are chips. An option's `entry` is never sent from an action card (no number is drawn).
- **Only the deck card draws typed controls.** The session question overlay, Later → Open card
  and the chat and unified lists draw and send a typed card as the ordinary question its options
  describe (`useMobileQuestionFlow(…, typed)` is true only in `QuestionDeckCard`). The session
  overlay does not list a typed card at all (`isTypedQuestionModel`), so its send-all never carries one.
- **Later** sends `prompt.snooze` only. The card leaves when the daemon reports `snoozed_until`
  in the future and comes back when it is due; a failed snooze keeps the card with an inline error.
  "Pick a time" is an in-app sheet (day, hour, minute): the build carries no native date picker module.
- **Review.** Pictures are always the card's own blobs. Tapping the picture refreshes the
  question (`notification.list`) and opens that screen in Design; if `design.current` is false
  the card says "A newer version has been published…" and opens the board. Give feedback opens a
  box with a mic (record, upload, transcribe with chat voice's `runVoiceUpload`/`transcribeBlob`
  into `Dictation` in `questionDictation.ts`); the mic never delivers to a chat or answers. The
  card reads "Sending…" while the answer is on its way and "Approved" / "Feedback sent" only once
  it is stored; the line stays up for 1.5 s before the card leaves, and reads "will be told when you
  are back online" when the answer is only in the outbox. A failed send brings the controls back. A Design lookup that finishes after the
  card changed opens nothing, and the arrows are inert while it runs. There is no Undo.

## Times in card text

Times written in UTC on a card (`around 13:30 UTC`, `15:00–16:00Z`) are drawn in the phone's zone with the zone shown, by the chat converter `localizeUtcInText` and no converter of its own; the card's notification `created_at` is the context, so an undated time means the day the question was asked. `durableQuestionCardModel` converts the title, body, every block's text, `deadline`, and option `label` and `description`; `questionCardTime.ts` (vendored from pentacle) only finds those texts, after `parseQuestionCard` has checked the card's limits on the words as delivered. Option `value`s, link `url`s, image `alt`, `group`, `chip` and everything sent stay as delivered. `tests/chatTimeZone.test.tsx` pins that a card text and the same text in chat read the same; `tests/questions/typedCardTimeZone.test.tsx` draws a card in two zones. See `docs/CHAT_TRANSCRIPT_RENDERING.md`.

## Tests

`tests/typedQuestionCard.test.ts`, `tests/questions/typed*.test.ts(x)`, and the
`session:typed_cards` group in `tests/harnessScreenshotFixtures.test.ts`. Open a card in a
harness build at `/pentacle/questions?notificationId=typed-<id>`.
