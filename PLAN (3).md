# ClassRescue: detailed build plan

## 1. What it does
ClassRescue helps a timetable coordinator fix today's timetable when something goes wrong.
1. Shows today's timetable.
2. Reads a message in everyday language.
3. Lists the affected classes.
4. Suggests a fix and explains why it is possible.
5. Highlights the changes in the updated timetable.
6. Writes a short notice for students.

A reply with advice only is not enough: the timetable must actually change.

## 2. Tech stack
| Layer | Choice | Why |
|---|---|---|
| Frontend | HTML, CSS, vanilla JavaScript (no build step) | Fast to build and debug |
| Font | Archivo (Google Fonts) | One family, several weights |
| AI | Gemini API, model `gemini-flash-latest` | Turns messages into JSON |
| Backend | One Netlify Function (Node) | Keeps the API key secret |
| State | `localStorage` + `storage` event | Shares updates between tabs |
| Hosting | Netlify, deployed from GitHub | Extra points for not using Vercel |
| Tools | Antigravity, Git, GitHub | Build and version control |

## 3. Architecture
```
message -> /api/parse (Gemini) -> validate -> engine.js -> clash check
        -> preview -> Admin approves -> save -> all views update
```
| File | Job |
|---|---|
| `public/index.html` | Page structure and role switcher |
| `public/styles.css` | Look and layout |
| `public/data.js` | Timetable and free periods |
| `public/engine.js` | Affected classes, replacements, clash check |
| `public/app.js` | Views, state, events |
| `netlify/functions/parse.mjs` | Calls Gemini, keeps the key secret |
| `netlify.toml` | `publish = "public"`, `functions = "netlify/functions"` |

## 4. Data
| Time | Class | Subject | Faculty | Room |
|---|---|---|---|---|
| 10–11 | SY-A | DSA | Patil | 301 |
| 11–12 | SY-A | DBMS Lab | Kulkarni | Lab 2 |
| 11–12 | SY-B | DSA | Patil | 302 |
| 12–1 | SY-B | Maths | Joshi | 302 |

| Resource | Free period |
|---|---|
| Joshi | 10–12 |
| Deshmukh | 11–1 |
| Kulkarni | 12–1 |
| Room 303 | 10–1 |
| Lab 1 | 12–1 |

Use 24-hour numbers in code: 10, 11, 12, 13 (13 = 1 pm).

## 5. Message understanding
Gemini returns only this:
```json
{"items":[{"type":"teacher","name":"Patil","from":11,"to":13}],"question":""}
```
- "after 11", "post 11", "from 11" mean 11 to 13.
- "today" or "whole day" means 10 to 13.
- Missing or unknown person, room or time: empty `items` and one question.
- Reject names not in the data and impossible times.
- Join the user's answer to the earlier message.
- If the API fails, use the keyword parser and say so on screen.

## 6. Scheduling rules
1. Apply every disruption so far to the current timetable.
2. For each affected class, try the same period first: keep what still works and replace the rest.
3. Otherwise try another period when the class, teacher and room are all free.
4. A teacher or room takes a new booking only in its listed free period.
5. Labs need a lab; theory classes need a classroom.
6. Any free teacher may cover any subject (an assumption, as no subject expertise is given).
7. Check before saving: no teacher, class or room twice in one period.
8. No valid option: mark the class "Not fixed". Never invent resources.
9. If an earlier fix breaks, say so and repair it.

## 7. Screens (demo roles, no login)
**Admin:** timetable, message box, preview with reasons, Approve and Reject, pending faculty requests, notice with Copy, Reset day.

**Faculty:** name dropdown, own classes, report a disruption, see Pending, Approved or Rejected.

**Student:** SY-A or SY-B dropdown, that class's timetable, highlighted changes, approved notices.

Only approved changes alter the shared timetable. Recheck clashes at approval. `localStorage` syncs tabs in one browser only, not across devices.

## 8. UI design
A clean departure board: changes should be obvious at a glance.

### Colours and type
| Token | Value | Use |
|---|---|---|
| `--bg` | `#EEF2F0` | Page |
| `--ink` | `#14302A` | Text, board, primary buttons |
| `--card` | `#FFFFFF` | Panels |
| `--changed` | `#FFD84D` | Changed rows |
| `--bad` | `#B3261E` | Not fixed rows, Reject |

Archivo: title 38px/800, section headings 18px/800, body 16px/400, buttons 16px/600.
Spacing in steps of 8px, corner radius 6px.

### Admin layout
```
+------------------------------------------------------+
| ClassRescue              [Admin] [Faculty] [Student] |
+------------------------------------------------------+
| Today's timetable                        [Reset day] |
| Time    Class  Subject   Faculty          Room       |
| 11-12   SY-B   DSA       ~Patil~ Joshi    302 Changed|
+--------------------------+---------------------------+
| What happened?           | Suggested fix             |
| [ message box          ] | 1 class affected + reason |
| [Fix timetable]          | [Approve] [Reject]        |
| Faculty requests         | Student notice  [Copy]    |
+--------------------------+---------------------------+
```

### Faculty layout
Name dropdown, own classes, message box, "Send to Admin", request status.

### Student layout
SY-A / SY-B dropdown, division timetable, notice cards.

### Components and states
- Role switcher: the active role is filled with `--ink`.
- Timetable: dark board, light text, old values struck through.
- Empty suggestion panel: "Describe what went wrong to see a fix."
- Loading: button disabled, "Reading your message…".
- Clarifying question: shown under the message box.
- No solution: red row, class named, "Needs a manual decision."
- Under 700px: one column, table scrolls sideways.
- Visible keyboard focus and labels on all inputs.

Notice example:
```
Timetable update for today
SY-B DSA, 11–12: Joshi will take the class in Room 302.
```

## 9. Build order (commit and push after each)
1. Static timetable and styling.
2. Engine and keyword parser.
3. Reasons, highlights and notice.
4. Deploy to Netlify.
5. Gemini function; add the key; redeploy.
6. Admin approval.
7. Student view.
8. Faculty view (drop first if short of time).

## 10. Test cases
Click **Reset day** before each test in 10.1 to 10.3. Approve each fix.

### 10.1 Single disruptions
| ID | Message | Expected |
|---|---|---|
| T1 | Patil sir is on leave after 11 | SY-B DSA: Joshi, Room 302 |
| T2 | Patil sir won't be there post 11 | Same as T1 |
| T3 | Patil sir is on leave today | Joshi takes SY-A DSA and SY-B DSA |
| T4 | Lab 2 PCs are down today | DBMS Lab moves to 12–1, Lab 1, Kulkarni |
| T5 | Lab 1 is down today | No classes affected |
| T6 | Kulkarni mam is absent today | DBMS Lab: Joshi, Lab 2 |
| T7 | Joshi sir is absent today | SY-B Maths: Kulkarni, Room 302 |
| T8 | Deshmukh sir is absent today | No classes affected |
| T9 | Room 302 is needed for a meeting today | SY-B DSA and Maths move to Room 303 |
| T10 | Room 301 is unavailable today | SY-A DSA moves to Room 303 |

### 10.2 Unclear or invalid input
In each case the timetable must not change.

| ID | Message | Expected |
|---|---|---|
| U1 | Sir is not coming | Asks who and from when |
| U2 | Patil sir is on leave | Asks from what time |
| U3 | The lab is not working | Asks which lab |
| U4 | Sharma sir is absent today | Says the name is not in the timetable |
| U5 | hello | Asks what is unavailable |
| U6 | (empty) | Nothing happens |
| U7 | U2, then answer "after 11" | Same as T1 |

### 10.3 No solution
| ID | Messages in order | Expected |
|---|---|---|
| N1 | Lab 2 is down today, then Lab 1 is down today | DBMS Lab is Not fixed; says the earlier fix no longer works |

### 10.4 Chain (do not reset between steps)
| Step | Message | Expected |
|---|---|---|
| C1 | Patil sir is on leave after 11 | Joshi takes SY-B DSA |
| C2 | Lab 2 PCs are down today | Lab moves to 12–1 in Lab 1; C1 stays |
| C3 | Joshi is absent today | Deshmukh takes SY-B DSA and Maths |
| C4 | Deshmukh is absent today | SY-B DSA and Maths are Not fixed |

### 10.5 App behaviour
| ID | Action | Expected |
|---|---|---|
| A1 | Reject a preview | No change |
| A2 | Approve, then open Student SY-B | Change and notice visible |
| A3 | Open Student SY-A after T1 | No change shown |
| A4 | Faculty sends a request | Appears as pending in Admin |
| A5 | Refresh the page | Approved changes remain |
| A6 | Press Reset day | Original timetable returns |
| A7 | Press Copy | Full notice is copied |
| A8 | Turn off the API key and redeploy | Keyword parser works and says so |
| A9 | Open on a phone | Readable, table scrolls |

## 11. Before submitting
- [ ] T1, T4, U1 and C1 to C4 pass on the live site
- [ ] AI parsing works on the live site
- [ ] No API key in GitHub
- [ ] Live URL opens in a private window
- [ ] URL added to the Drive link
