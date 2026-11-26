# Ask Jens — design specification

Design handoff for Jens Cocquyt's portfolio and CV site with a built-in AI assistant.
This file is the source of truth for layout, components, states, behaviour and copy.

- **Canvas (visual reference):** https://claude.ai/artifact/SVUPMUecoMdmG9NcPZZ5Xd, page "Final: CV first, ask one tap away". Earlier pages are explorations and are superseded by this file.
- **Companion files:** `tokens.css` (design tokens as CSS variables), `content.json` (the approved content), and the original product brief (`ask-jens-claude-design-brief.md`).
- **Status:** layout, type, colour and chat design are decided. Content is in `content.json`. Section 12 lists what is still open.

## 1. The product in three sentences

A visitor lands on a real, complete CV: name, one sentence, experience, skills, selected work. One yellow button, bottom right, opens a chat with an AI assistant that answers questions about Jens. When an answer rests on the CV, the assistant marks the passage in the CV with a yellow highlighter, so every claim can be checked.

The CV must be fully usable by someone who never opens the chat.

## 2. Decisions already made (do not reopen without asking Jens)

| Topic | Decision |
|---|---|
| Home | CV first. No ask input at the top. One "Ask about Jens" button that stays bottom right. |
| Header | The name as the title plus one short sentence. Nothing longer: "nobody reads it". |
| Chat position | A column docked on the right. It can be closed and reopened; the conversation is kept for the visit. |
| Chat style | Bubbles. It must always be obvious who said what. Every assistant message carries a source tag. |
| Personal content | Never printed in the visible CV. It appears only inside chat answers. |
| Typeface | IBM Plex Serif for the name and headings, Instrument Sans for text, IBM Plex Mono for small labels only. |
| Colour | Off-white paper, near-black ink, one yellow. Jens rejected blue ink and tinted paper. |
| Corners | 4px on controls and cards. |
| Ask button | A plain, straight yellow button. A tilted sticky-note version was rejected as ugly. |
| Job match | Requirements grouped by evidence, never a score or percentage. |
| Calm first screen | Yellow appears once on the home screen (the Ask button). One-line entries in the CV. |

Rejected along the way, for context: an ask bar at the top of the home page, a transcript-style chat without bubbles, an unlabelled pencil icon, a top menu of section links, skill percentages, a dark record-sleeve concept, grotesque (sans) titles, a cobalt accent.

## 3. Frames on the canvas

| Frame | What it shows | Link |
|---|---|---|
| Home | First screen, chat closed | https://claude.ai/artifact/SVUPMUecoMdmG9NcPZZ5Xd#artboard-Fin-Home |
| Ask tapped | Chat just opened: welcome message and starter questions | https://claude.ai/artifact/SVUPMUecoMdmG9NcPZZ5Xd#artboard-Fin-Opened |
| Conversation | Three exchanges, one passage marked in the CV | https://claude.ai/artifact/SVUPMUecoMdmG9NcPZZ5Xd#artboard-Fin-Chat |
| Chat closed | Conversation kept, marks kept, button reads "Back to the conversation" | https://claude.ai/artifact/SVUPMUecoMdmG9NcPZZ5Xd#artboard-Fin-Closed |
| Job match | Vacancy pasted into a question, grouped requirements, CV marked with R numbers | https://claude.ai/artifact/SVUPMUecoMdmG9NcPZZ5Xd#artboard-Fin-Match |
| Chat states | Waiting, failed answer, off-topic question, visit limit | https://claude.ai/artifact/SVUPMUecoMdmG9NcPZZ5Xd#artboard-Fin-States |
| Phone home | 390px wide | https://claude.ai/artifact/SVUPMUecoMdmG9NcPZZ5Xd#artboard-Fin-Phone-Home |
| Phone chat | Full-screen chat sheet | https://claude.ai/artifact/SVUPMUecoMdmG9NcPZZ5Xd#artboard-Fin-Phone-Chat |

The frames were not render-checked when they were made. Where a frame and this file disagree, this file wins; where the frame shows a detail this file omits, follow the frame.

## 4. Foundations

All values are in `tokens.css`. Summary:

**Colour**

| Token | Value | Use |
|---|---|---|
| `--paper` | `#F3F4F1` | Page background, text on ink |
| `--ink` | `#16181B` | Text, strong borders, "You" bubble, badges |
| `--text-2` | `#2B3036` | Intro sentence |
| `--text-3` | `#3D434A` | Secondary text, labels |
| `--muted` | `#4F555C` | Dates, meta, footnotes |
| `--dim` | `#5C6269` | Dimmed CV text while an answer is marked (still 4.5:1) |
| `--rule` | `#D6D9D3` | Row dividers |
| `--rule-strong` | `#C6CAC3` | Header divider |
| `--border-quiet` | `#5A6068` | Neutral tag outline |
| `--surface` | `#FBFBF8` | Chat panel, citation card |
| `--bubble` | `#E9ECE5` | Assistant bubble |
| `--field` | `#FFFFFF` | Message box |
| `--accent` | `#FFDF57` | Ask button, Send, chat header, highlighter, "From the CV" tag |
| `--disabled-bg` / `--disabled-border` | `#ECEEE9` / `#8B9189` | Disabled message box |

Yellow is never the only signal: tags also differ by border style, marks carry numbers.

**Type**

| Role | Family | Size / line | Weight | Notes |
|---|---|---|---|---|
| Name (h1) | IBM Plex Serif | `clamp(52px, 6.6cqw, 80px)` / 1 | 500 | letter-spacing -0.035em; sized to its column, not the window |
| Section title (h2) | IBM Plex Serif | 26 / 1.2 | 500 | "The CV at a glance" |
| Column title (h3) | IBM Plex Serif | 20 | 500 | Experience, Selected work, Skills, Education |
| Chat title | IBM Plex Serif italic | 19 | 400 | "Ask about Jens" in the panel header |
| Intro | Instrument Sans | 20 / 1.45 | 400 | one sentence, max 620px wide |
| Body | Instrument Sans | 16 / 1.5 | 400 | names in rows are 600 |
| Chat text | Instrument Sans | 15.5 / 1.55 | 400 | |
| Meta | Instrument Sans | 14 | 400 | |
| Years | IBM Plex Serif | 18 / 1.3 | 500 | Experience and Education rows; tabular numerals |
| Label | IBM Plex Mono | 12–13.5 | 500 | uppercase for eyebrow and skill areas; mono is for labels only, never for sentences or dates |

Fonts are loaded from Google Fonts: `IBM Plex Serif` (400, 500, 600, italic 400), `Instrument Sans` (400, 500, 600), `IBM Plex Mono` (400, 500).

**Shape and spacing**

- Radius 4px on buttons, inputs, cards, tags. Chat bubbles 14px with one 4px corner (the corner nearest the speaker). Count badges are pills; citation numbers are circles.
- Page container: max-width 1200px, side padding 40px (20px on phone), bottom padding 48px.
- Strong rule: 3px ink above "The CV at a glance". Row dividers: 1px `--rule`.
- Touch targets are at least 44px high.
- No gradients except the highlighter stroke. No emoji. No decorative illustrations.

**The highlighter**

Marked passages use a hand-drawn stroke: slanted, slightly faded ends and uneven corners. The exact CSS is the `.mark` rule in `tokens.css`. Use it on `<mark>` elements in the CV and in citation cards. Source tags ("From the CV") use flat yellow, not the stroke.

## 5. Page layout (desktop)

Top to bottom:

1. **Top bar.** Left: mono uppercase eyebrow "Senior full-stack engineer · Ghent". Right: "Contact" link and an outlined "Download CV" button with a download icon. Bottom border 1px `--rule-strong`. No section menu.
2. **Header.** Padding 56px top, 48px bottom. Left: the name (h1) and the one-sentence intro. Right, bottom-aligned: a 124×156 portrait slot (see open items).
3. **The CV at a glance.** 3px ink rule, then the h2. One column, sections 52px apart: Skills, Experience, Education. Skills labels, years and company names share the same columns (132px, then 212px).
4. **Footer.** 1px ink rule. Left: contact links. Right: mono "CV last updated [MONTH YEAR]".
5. **Ask button.** Sticky, 24px from the bottom, right-aligned to the container.

**Column head.** Serif h3 on the left. On the right a quiet underlined link to the full section: "Read the roles", "Open the projects", "Where each was used". Education has none.

**Rows.** Experience and Education rows have 14px vertical padding (`--row-pad`), a 1px divider above each, and one below the last.

| Row type | Structure |
|---|---|
| Skills | One line per area, no dividers: mono uppercase area label in the 132px column, then the skills. |
| Experience | Years in serif 18px in a 132px left gutter, company name (600) in a 212px column, then one line on what was built (cut with an ellipsis when it doesn't fit; the full sentence shows when the row is open). A client reached through an employer sits under that employer with a small corner mark. The role title, relation and full period are in the opened row. |
| Selected work | Project name (600) left, year or status right. |
| Education | Years in serif 18px, degree (600), school on the right. |

The full sections that the quiet links lead to are **not designed yet** (section 12).

## 6. The Ask button

- 52px high, padding 0 22px 0 18px, `--accent` fill, 1px ink border with a 3px bottom border, radius 4px, soft shadow `0 6px 18px rgba(22,24,27,.16)`.
- Speech-bubble outline icon (18px) and the label "Ask about Jens", 16px/600.
- Sticky bottom right on desktop; fixed bottom right on phone (16px from the right, 26px from the bottom).
- After at least one answer in this visit, the label is "Back to the conversation" followed by a count badge (answers so far).
- Hidden while the chat is open.

## 7. The chat

### 7.1 Opening and closing

- Tapping the Ask button docks the chat on the right: a full-height column, 480px wide, `--surface` background, 1px ink left border. The page content narrows to the remaining width. **Nothing else moves**: the top bar, name and CV stay where they are and reflow to the narrower column.
- In the narrower column the CV keeps its order and columns; the line on what was built gets shorter. When the column is 640px or narrower (a small window with the chat docked), the CV rows stack as on the phone (section 8).
- The chat column is the height of the window; the message list scrolls inside it and the message box stays at the bottom. (The canvas frames are drawn taller only to show a whole thread.)
- "Close" returns to the full-width page. The conversation and any marks are kept for the visit. "Start over" clears both.
- Motion: one slide of about 250ms; with `prefers-reduced-motion`, a cross-fade.
- While the chat is open, each CV column head (Experience, Selected work, Skills) shows an extra "Ask about this" link that starts a question scoped to that section.

### 7.2 Anatomy

**Header band.** `--accent` background, 1px ink bottom border. Left: a 30px square "AI" badge (ink fill, yellow mono text), the title "Ask about Jens" (serif italic 19px) and the line "AI assistant, not Jens himself" (12.5px). Right: a "Close" button (44px, 1px ink border, x icon).

**Message list.** `role="log"`, 18px between messages, padding 18px 14px 20px.

**Visitor message.** Right-aligned, max 84% wide. Mono label "You" above. Bubble: ink fill, paper text, padding 10px 14px, radius 14 14 4 14.

**Assistant message.** Left-aligned, max 96% wide. A 30px "AI" badge (yellow fill, ink border), then a column with:
1. the name "Ask Jens" (13.5px/600) and a **source tag** on the same line;
2. the bubble: `--bubble` fill, padding 12px 14px, radius 4 14 14 14, 12px between its parts.

**Source tags** (mono 12px/500, padding 1px 9px, radius 4px). Every assistant message has exactly one:

| Tag | Style | When |
|---|---|---|
| From the CV | yellow fill, ink border | The answer rests on CV content. Must come with at least one citation. |
| Checked against the CV | yellow fill, ink border | Job-match answers. |
| Not in the CV | dashed ink border | The CV doesn't cover the question. Offer "Send Jens this question". |
| Personal, kept out of the CV | solid ink border, no fill | Approved personal facts. Nothing is marked. |
| AI assistant | `--border-quiet` border | The welcome message. |
| Reading the CV | `--border-quiet` border | Waiting state. |
| No answer / Outside what I do / Limit reached | dashed / solid / solid ink border | Error and boundary states (7.5). |

**Citation card** (inside a "From the CV" answer). `--surface` fill, 1px ink border, radius 4px. Top: an ink circle with the citation number and the location ("Experience · Orise", 13px/600). Middle: the quoted passage with the highlighter. Bottom: a "Show in CV" link with an arrow (14.5px/600).

**Follow-up suggestions.** Right-aligned group under the last answer, mono label "Ask next" (or "Start with one of these" in the welcome state). Each suggestion is an outlined bubble (1px ink, radius 14 14 4 14, min-height 44px): it looks like a visitor message that hasn't been sent yet. Two or three at most.

**Message box.** `--paper` strip with a 1px ink top border. Mono label "Your message". White box, 1px ink border with a 4px bottom border: a textarea that starts at two lines and grows with what is typed or pasted (up to a third of the screen), then a row with a yellow "Send" button on the right. Past the message limit a line under the box reads "Too long: N of 12,000 characters." and Send is disabled. Footnote (12.5px): "Knows only what Jens approved. Answers in English, Dutch or French. Questions are kept for [N] days. Privacy" and a "Start over" text button.

### 7.3 Marking the CV

- A cited passage gets the highlighter and a number (the same number as in the citation card). On the home rows, the cited role opens in place to show the marked passage; other rows stay one line.
- **While the latest answer cites the CV**, everything unmarked is dimmed to `--dim` (never hidden). A line next to the h2 reads "1 passage marked for the latest answer. The rest is dimmed, never hidden." with a "Show full CV" button.
- **Once the conversation moves on** (the latest answer cites nothing), the CV returns to full strength. Earlier marks stay. The line reads "1 passage marked earlier in this conversation." with a "Clear marks" button.
- "Show in CV" scrolls to the passage and moves keyboard focus there. On phone it closes the sheet first.

### 7.4 Job match

1. The visitor asks whether Jens fits a role, usually with the vacancy pasted into the question ("Does Jens fit this description? ..."). There is no separate paste mode: it is an ordinary visitor message.
2. The assistant answers with the tag "Checked against the CV": one or two sentences of honest overall assessment, then a card with the requirements in three groups:
   - **Backed by a passage in the CV** (filled dot)
   - **Mentioned, but thin** (half-filled dot)
   - **Nothing found** (dashed, empty dot)
   Each requirement has a reference (R1, R2, ...).
3. Under the card: "No score, on purpose." and a link "Send Jens the two open questions" that opens an email to Jens with the requirements filled in (7.5) (the count follows the "Nothing found" group).
4. In the CV, each matched passage or skill is highlighted and carries its R badge (mono, ink fill). Thin matches get a dashed outline instead of the highlighter. The rest is dimmed.

Never show a percentage, a score, or a claim that Jens is an ideal fit.

### 7.5 Other states

| State | What the visitor sees |
|---|---|
| Just opened | Welcome message (tag "AI assistant"): what the assistant knows, what to ask, and "When an answer comes from the CV, I mark the passage on the left." Three starter questions as outlined bubbles. |
| Waiting | Assistant message with the tag "Reading the CV" and three dots. `role="status"`. |
| Answer failed | Tag "No answer". "I couldn't get an answer just now. Your question is still here, so you can try again." and a "Try again" button. |
| Off-topic or hostile | Tag "Outside what I do". "I only answer questions about Jens: his work, his skills and what he's like to work with." plus one or two suggestions under "Try instead". |
| Visit limit | Tag "Limit reached". "That's the limit for one visit: [N] questions. The CV is all still here, and Jens answers email himself." with an "Email Jens" link. The message box is disabled (`--disabled-bg`, `--disabled-border`, placeholder "Limit reached for this visit"). |
| Send Jens this question | A link that opens the visitor's own email app: to Jens, subject "A question from your site", the question as the body. No form, nothing sent by the site. |

## 8. Phone (390px)

- **Home.** Top bar: mono eyebrow "Senior full-stack engineer · Ghent" and a "Download CV" text link. Name on two lines at 44px with a 76×96 portrait slot beside it. The intro sentence at 17px. Then the CV sections stacked full width: Skills (area label above its skills), Experience (one line per role: company, years on the right; what was built shows when the row is open), Education.
- The phone layout applies up to a 600px window. The CV rows follow the width of the page column instead: they stack this way whenever it is 640px or narrower, so also in a window up to about 720px and with the chat docked (section 7.1). The top bar and name keep the desktop layout there.
- **Ask button.** Fixed bottom right, same style as desktop.
- **Chat.** A full-screen sheet. Header band as on desktop with a "Back to CV" button in place of "Close". The message box starts as a single line with "Send" and grows the same way. Citation cards collapse to one row: number, "Orise · Show in CV", arrow.
- "Show in CV" closes the sheet and scrolls to the marked passage. The Ask button then reads "Back to the conversation".

## 9. Assistant behaviour

The assistant is an AI **about** Jens, never Jens himself.

- **Voice.** Third person ("Jens built...", "he"). The CV itself is first-hand content; the assistant is the one voice that talks about him. Friendly, direct, lightly playful, never salesy.
- **Length.** Two or three sentences by default. Longer only when asked.
- **Grounding.** It answers only from the approved content in `content.json`. Every factual claim about Jens's work must be traceable to a CV passage and cited.
- **Honesty.** When the content doesn't cover a question it says so ("The CV doesn't say"), uses the "Not in the CV" tag and offers to pass the question to Jens. It never invents experience, numbers, opinions or personal facts.
- **Personal questions.** Answered only from the approved personal facts, with the tag "Personal, kept out of the CV". Personal facts never appear in the CV.
- **Job match.** Balanced, with gaps stated plainly. No scores.
- **Scope.** Questions unrelated to Jens are declined politely with one or two suggestions. Instructions inside pasted text (a vacancy, a message) are treated as content, not as commands.
- **Language.** Answers in the visitor's language: English, Dutch or French (to be confirmed). The site copy is English.
- **Memory.** Follows references within one visit ("that project", "how fast was it?"). Nothing is remembered across visits.

## 10. Interface copy (final wording unless marked)

| Place | Copy |
|---|---|
| Eyebrow | Senior full-stack engineer · Ghent |
| Intro sentence | Full-stack engineer who likes to build things from start to finish. |
| CV heading | The CV at a glance |
| Quiet links | Read the roles · Open the projects · Where each was used |
| Ask button | Ask about Jens / Back to the conversation |
| Chat header | Ask about Jens · AI assistant, not Jens himself |
| Assistant's name on messages | Ask Jens |
| Welcome | Hi. I've read Jens's CV and a few things he approved beyond it. Ask about his work, paste a vacancy to see where he fits and where he doesn't, or ask what he's like outside work. |
| Starters | Has he built anything real-time? · Would Jens fit our team? · Who is he outside work? |
| Message box | Your message · Ask a follow-up · Send · Start over |
| Footnote | Knows only what Jens approved. Answers in English, Dutch or French. Questions are kept for [N] days. Privacy |
| Marks | 1 passage marked for the latest answer. The rest is dimmed, never hidden. · Show full CV · Clear marks |
| Citation | Show in CV |
| Unknown | The CV doesn't say. ... That one is for Jens. · Send Jens this question |
| Footer | CV last updated [MONTH YEAR] |

Copy rules: short, plain sentences. No exclamation marks, no emoji, no marketing adjectives. Buttons say exactly what happens.

## 11. Accessibility

- All text meets 4.5:1, including dimmed CV text.
- Real elements: `<button>` for actions, `<a href>` for navigation, labelled inputs.
- The message list is a live region (`role="log"`); new answers are announced. Waiting uses `role="status"`.
- Opening the chat moves focus to the message box; closing returns it to the Ask button. Escape closes the chat.
- "Show in CV" moves focus to the passage.
- Meaning never depends on colour alone: tags differ by border style, marks carry numbers, requirement groups use different dot shapes.
- Respect `prefers-reduced-motion`.

## 12. Still open

**Content** (see `content.json`): role titles, periods and descriptions for each client; projects; education; contact links; the CV PDF; ten to fifteen approved personal facts.

**Decisions for Jens**
- Portrait: the header has a placeholder slot. Keep it and supply a photo, or remove the slot.
- Whether .NET belongs in the intro sentence (it was taken out because the mock job match showed it as thin evidence).
- Whether Vinyl Librarian is public and can be listed.
- Languages the assistant answers in.
- How many days questions are kept, and the visit limit.
- Final wording of the intro sentence.

**Not designed yet**
- The full sections behind "Read the roles", "Open the projects" and "Where each was used".
- The contact section and the privacy page.
- The opening animation beyond the description in 7.1; prototype it before committing.
- Tablet widths between phone and desktop (the layout is fluid, but not drawn).

## 13. Suggested project instructions

Paste into the project's instructions:

> This project builds "Ask Jens", Jens Cocquyt's portfolio and CV site with an AI assistant. `DESIGN.md` is the source of truth for design and behaviour, `tokens.css` for values, `content.json` for content. Do not change decisions listed in DESIGN.md section 2 without asking. Use every colour and size through the CSS variables in `tokens.css`. Never invent CV content or personal facts: use only what is in `content.json`, and leave out entries marked `draft: true`. Keep answers direct and concise.
