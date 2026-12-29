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
  design review has one option and a report review has three; a link `url` is `https://` with no whitespace; a review's `design.screens`
  never repeats a `view_id`). Anything unreadable returns `null`. Subkinds: `spend`, `send`,
  `limit`, `permission`, `routine` on approval; `code` on action; `secret` on input (below). A
  report review uses `review` with subkind `report` (below).
- `durableQuestionCardModel` (`agentQuestionNotifications.ts`) stores the card as
  `question.typed_card` and carries each option's `value` and extras. A typed card is always
  allowed his own answer text, except a secret card, which never is.
- `typed_cards_v1.json` in `tests/fixtures/` is the contract fixture (twelve cards); the
  harness fixture `session:typed_cards` builds its notifications from it. `secret_card_v1.json`
  (byte-identical to pentacle's `services/agent-orch/tests/fixtures/secret_card_v1.json`) holds the
  two invented secret cards; the harness fixture `session:secret_cards` builds from it.

## Completed questions in chat

Chat reads confirmed answers from the notification record. It merges recent terminal
records after reconnect and looks up older rows by notification ID. A thread also
requires the full source and an exact question ID. The saved choice comes from the
answer values, never the recommendation. The collapsed heading opens the original
card in place with static options and any saved note. Only known answer text survives
when the original context is missing. Secret entries, secret views, codes, skipped
answers and unsettled attempts never become completed cards.

## Drawing

`src/components/questions/typed/`:

| File | What |
|---|---|
| `TypedCardBody.tsx` | title, deadline, blocks, answer area, blocks after, own-answer field; routes a review to `ReviewCard` |
| `TypedFields.tsx` | Value and code inputs. Later and other generic surfaces reuse the same code field and keep replies separate. |
| `TypedBlocks.tsx` | amount + facts (one box), flag, link, meter, steps, list, image, preview, text |
| `TypedOptions.tsx` | plain rows with RECOMMENDED, grouped rows with "Applies to" chips, number stepper, picture tiles with the picked one larger |
| `TypedFooter.tsx` | Skip and Send, Send code, input "Send 8 mm", review Give feedback / Approve / Cancel / Send feedback |
| `LaterChips.tsx` | "Or do it later" on an action card: In 1 hour, Tonight (9 PM, hidden from 8 PM), Tomorrow morning (8 AM), Pick a time |
| `PlanReader.tsx`, `PlanFrame.tsx`, `usePlanReview.ts` | the plan row, the reader over the chat, and the proof an answer needs (below) |
| `ReviewCard.tsx` | screen carousel, strip, drag, Design hand-off, stale-version line, feedback box with speech to text |
| `typedAnswer.ts` | selection, "can send", and the text-slot encoding (pure) |
| `SecretCard.tsx` | the secret card's fields (lock, dots, eye), "Saved as" / "Used by", the decline chip, the refusal line, the "Saved" receipt |
| `secretEntry.ts` | what is typed on the secret card on screen (`useSecretEntry`), the values sent, the refusal words |
| `QuestionPicture.tsx`, `useQuestionPicture.ts` | blob pictures with a placeholder; cached per session; image blocks and the larger picked option open in the image viewer |

The header shows the kind line (`APPROVAL · SPEND`, `REVIEW · DESIGN`) above the source line.
Typed cards are drawn in the theme's green.

## Rules worth knowing

- **One Send, one question.** Send on a typed card submits that card only. A typed card is
  never part of the deck's send-all, and an untouched recommendation is never sent from
  another card.
- **Recommendation.** Shown selected while the card has no draft; it is a suggestion, not an
  answer. Touching the card (typing, choosing) ends it. `check`, `review`, `routine` never
  preselect.
- **Choices and notes.** Choose before or after writing. Tap an explicit choice again
  to clear it. The words stay as an own answer after the last choice is cleared.
  An input value (`8 mm`) or an option entry (`85%`) goes on the first line and a note
  on the next. The same Send submits the selection and words in one answer.
- **Long answers.** The embedded card follows the focused note as it grows to
  the chat composer's height limit. The native editor then scrolls within that
  space and keeps the insertion point. Editing at the same height or refreshing
  the question leaves the card at its current scroll position.
- **Routine and action.** Options wait for Send. A code goes through its own input
  alone. Clear it to choose an option or write a reply without a code. Clear that
  reply and any selection to enable code entry again.
- **Pictures.** A tap on an image block opens it in `ImageViewerModal` among the card's image
  blocks; the larger picture under picture options opens alone. The viewer reads the picture by its
  blob key, so it can share the file. A picture that is loading or unavailable does not open, a
  picture option's tile only picks it, and a review's screens keep Design and the strip.
- **Only the deck card draws typed controls.** The session question overlay, Later → Open card
  and the chat and unified lists draw and send a typed card as the ordinary question its options
  describe (`useMobileQuestionFlow(…, typed)` is true only in `QuestionDeckCard`). A card with a plan opens in the deck
  instead. The session
  overlay does not list a typed card at all (`isTypedQuestionModel`), so its send-all never carries one.
- **Later** sends `prompt.snooze` only. The card leaves when the daemon reports `snoozed_until`
  in the future and comes back when it is due; a failed snooze keeps the card with an inline error.
  "Pick a time" is an in-app sheet (day, hour, minute): the build carries no native date picker module.
- **Review.** Pictures are always the card's own blobs. Tapping the picture refreshes the
  question (`notification.list`) and opens that screen in Design; if `design.current` is false
  the card says "A newer version has been published…" and opens the board. Give feedback opens a
  box with a mic (record, upload, transcribe with chat voice's `runVoiceUpload`/`transcribeBlob`
  into `Dictation` in `questionDictation.ts`); the mic never delivers to a chat or answers.
  During capture the shared feedback box shows the voice recording strip, sampling the normalized
  meter until stop, cancellation or unmount. A recorder reset, interruption or cap discards the
  take and shows an error while preserving typed feedback. Design’s answer bar uses the same box. The
  feedback field can include an explicitly selected option. With a note this yields
  "Answer sent". Words alone send feedback. Only the separate Approve action yields
  "Approved". The card reads "Sending…" while the answer is on its way and shows the result once
  it is stored; the line stays up for 1.5 s before the card leaves, and reads "will be told when you
  are back online" when the answer is only in the outbox. A failed send brings the controls back. A Design lookup that finishes after the
  card changed opens nothing, and the arrows are inert while it runs. There is no Undo.

## Report review

A report card uses the publisher's `stream_id`, `asset_id`, positive `revision` and a
title of at most 80 Unicode code points. Its three single-choice options, in order,
are `accept`, `reject` and `feedback`. It has no design or recommended option.
An unreadable card keeps the ordinary answer form.

The question deck and lane cards share `ReportCard` and `useReportReview`. Their
`asset.get` sends `report_schema: 2`, `client_name: "phone"` and the phone build
as `client_build`. Until the format is known, Submit is disabled and a failed
read offers Retry.

**Version 2.** The tile opens the outline. Tap a row to expand it. The comment
mark opens a section comment and the check mark toggles acceptance. Hold the
title or a part for half a second to comment there. Submit sends staged accepts,
comments and replies with `asset.review.submit`. A partial submission leaves
the card open. Version 2 has no Reject.

**Version 1.** The existing card and viewer are unchanged. Decisions
wait for matching report and comment reads. An asset update for the same publisher
and report refreshes both, even when the revision stays the same. Unresolved comments
replace Accept and Reject with Submit feedback on both surfaces. A failed read
offers Retry. A new publication cannot inherit the old decision.

The tile opens `ReportViewerModal` on that publication alone. Tap a block to select
it and its plus to comment. Tap a numbered block to follow up or delete a comment.
The ordinary viewer retains its report switcher and chat actions. If an open
question prevents deletion, the viewer stays open and names the question.

Reject opens the reason field above the scrolling report. Its mic and the comment
sheet use the existing dictation and recording strip. The send button transcribes
the take and submits the result directly. Leaving the field cancels the take.
Report cards are excluded from multi-question voice answers.

All three decisions use the existing `prompt.answer` helper. Accept sends the
selection alone. Reject includes the reason in `text`. Feedback includes the
unresolved count as `1 comment` or `n comments` in `text`. The daemon maps this to
the stored choice answer's `custom_text`. Comments stay on the report. Answering
does not change the report's review status or send comments to chat.

## Plans

A `decision` may carry `plan: {revision}`, the lowercase SHA-256 of the plan's own bytes. Lists and notifications
name only that revision, never the words. A card whose plan this build cannot read is drawn with nothing to answer.

- **Proof.** `readQuestionPlan` asks `prompt.status` for the open question. The reply must name this question, this
  notification, this thread when the card stands in one, and exactly the revision on the card, and the words must
  hash to it. Until then the choices, the words, Skip and Send are closed. Later stays. A refused read shows its line
  with Retry.
- **Reader.** `Read full plan` opens the plan over the chat, thread or list (`PlanFrame`), or as its own screen from a
  notification. Back and Answer return to the same draft; Answer also brings the choices into view. The place in the
  plan is kept. The reader belongs to the question it was opened on: a replacement never opens by itself. It stands
  while its own question is read again or the connection is away, and closes when the plan is refused. A new
  connection closes the answers until the plan is proved again.
- **Answer.** Every answer carries `plan_revision`. The plan is read once more before the answer leaves. Offline, a card
  proved before may queue one answer, and the service checks its revision when it arrives.
- **Refused.** A refused answer stays as the draft of its own question and is not sent again by itself. Nothing moves to
  a replacement: a draft is kept under the question, notification, revision and thread.
- **Only on the card.** Spoken answers leave a card with a plan out, and `resolveNotification` carries no revision, so
  the service refuses it for such a question.

## Secret entry card

`input` with subkind `secret` asks for a password, key or token (spec_pentacle__secure_input_question_card_2026_12,
items 13 to 19; stills `qtypes-secret`, `qtypes-secret-shown`). The card carries names only: `secret.name` (where
the value is kept, 1 to 4 `/`-separated parts of `[a-z0-9][a-z0-9-]{0,39}`), `used_by` (≤ 60) and one or two
`fields` (`id` `[a-z0-9][a-z0-9-]{0,23}` and not one of the twelve names every plain object already has, such as
`constructor`; `label` ≤ 40; `secret` true or false; optional `placeholder` ≤ 40; at least one secret field). It is
single choice with exactly the one decline `{label: "I don’t have it", value: "none"}`, and no `input`,
`recommended` or `design`. These lengths count characters, as the web reader and the daemon do; the other kinds'
limits are unchanged. Same rules as `pentacle-chat-core/src/services/questionCard.ts` on pentacle. The name parts,
`used_by`, and each field's `label` and `placeholder` may not begin or end with a whitespace, U+0085, U+2028, U+2029
or U+FEFF character (one explicit set, the same on the phone, the web and the daemon). The card's other text (title,
deadline, flag, blocks) is outside that rule, so a reader can differ on such a character there; a secret card one
reader refuses is still drawn as a secret question that takes no typed answer, never as a plain one.

- **Face.** `INPUT · SECRET`, the title, the body or blocks, one field per entry (with two, each labelled above),
  "Saved as" with the name in mono and "Used by", the decline as a chip, then Skip and Save with the lock. Save is
  disabled until every field has a value. No free text field, no mic (the header mic is not drawn), no Paste
  button, no Later.
- **Field.** A secret field is a secure text entry (dots, no keyboard learning) with an eye that shows and hides the
  value and keeps it; shown, the value wraps. A field with `secret` false is an ordinary one-line field. All of
  them have autocorrect, autocapitalize, spell check and autofill off. Pasting is the system's own paste.
  iOS draws a hidden and a shown field as different inputs: showing puts the focus and the cursor back,
  hiding ends the editing (the keyboard goes down); either way the value is kept. The value is always what
  the field itself holds. As in any iOS password field, the first key typed into a hidden field after it gets
  the focus again replaces what it held: this is intended, so what is saved is what the dots stand for.
- **Save** calls `secretPut` (`secret.put {question_id, values}` on the operator connection, an ordinary RPC that is
  never written to the outbox or replayed, 90 s wait). It is never an answer: the daemon answers the card itself.
  While it is in flight Skip, the decline, the fields, the eye and the page arrows are inactive. The question id
  (only the id) is marked as saving until the reply comes (`secretSaves`), so after a page change, a close and
  reopen, or on another surface, Skip, the decline, Later, Send, a second Save, the fields and the eye stay
  inactive until then. Saved, the card reads "Saved" and "Saved as <name>" for at least 1.5 s and until the daemon's
  answer has taken it off the deck, then the deck moves on (a deck it empties closes). The daemon answers before it
  replies, so the deck holds the card's entry on its page when the answer comes first; the values and what is shown
  are forgotten at that answer, and the receipt follows the reply.
  A refusal keeps the card and the values with fixed words per rule (the web's words); no reply, or a lost
  connection, reads "No reply came back, so it may or may not be saved…". A reply's or error's own text is never shown.
- **Nothing kept.** The values live in the deck's `useSecretEntry` (a `Map`, and a `Set` for what is shown), never in
  the shared question draft, app storage, a log or analytics; they are forgotten on another page, on close, on
  Skip, on the decline, once saved, when the embedded card is hidden, when the screen is left (a chat, another
  tab) and when the app goes to the background. While the app is not in front a cover hides the card, so the
  app switcher never pictures it. A reply that comes back after leaving, or after the deck is unmounted, is
  dropped; what waits for it holds only the question id, the card's key and a value-free token. The phone's exposure map is in the build's evidence (`exposure-map.md`).
- **Elsewhere.** Where a typed card is drawn as a plain question (Chats, unified, session screen, Later group), a
  secret card is its body and the decline only: no Custom field, no note, and Later offers its presets without
  "Something else". Voice answers leave it out (`isVoiceEligible`). A question marked input/secret whose card
  this build cannot read keeps that mark (`secret_kind`) and is drawn the same way: never a plain answerable
  question.

## Times in card text

Times written in UTC on a card (`around 13:30 UTC`, `15:00–16:00Z`) are drawn in the phone's zone with the zone shown, by the chat converter `localizeUtcInText` and no converter of its own; the card's notification `created_at` is the context, so an undated time means the day the question was asked. `durableQuestionCardModel` converts the title, body, every block's text, `deadline`, and option `label` and `description`; `questionCardTime.ts` (vendored from pentacle) only finds those texts, after `parseQuestionCard` has checked the card's limits on the words as delivered. Option `value`s, link `url`s, image `alt`, `group`, `chip` and everything sent stay as delivered. `tests/chatTimeZone.test.tsx` pins that a card text and the same text in chat read the same; `tests/questions/typedCardTimeZone.test.tsx` draws a card in two zones. See `docs/CHAT_TRANSCRIPT_RENDERING.md`.

## Tests

`tests/typedQuestionCard.test.ts`, `tests/typedQuestionCardSecret.test.ts`, `tests/secretPut.test.ts`,
`tests/questions/typed*.test.ts(x)`, `tests/questions/planCards.test.tsx`, `tests/planAnswerOutbox.test.ts`, `tests/questions/secret*.test.tsx`, and the `session:typed_cards`
group in `tests/harnessScreenshotFixtures.test.ts`. Open a card in a harness build at
`/pentacle/questions?notificationId=typed-<id>` (`typed-secret`, `typed-secret-login` with `session:secret_cards`).
