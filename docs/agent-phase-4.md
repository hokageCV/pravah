# Read-only coach: bounded execution

## Choose a habit locally

Clients that already have a selected habit ID can skip discovery. Otherwise,
send an authenticated `POST /agent/matches` with JSON `{"name":"workout"}`.
The server looks for a literal substring in active habits owned by the caller.
SQLite's built-in `lower` folds ASCII case; use the original spelling for
other scripts. The trimmed name must contain 1–500 characters and the entire
body must fit in 2,048 bytes.

```json
{
  "matches": [
    {"id":10,"name":"Morning workout"},
    {"id":12,"name":"Weekend workout"}
  ],
  "hasMore":false,
  "clarification":"Which habit did you mean?"
}
```

Show the names as plain text. Ask the user to choose when several match,
or refine the search for zero or more than five matches. The response contains
at most five choices in ID order. Search never contacts OpenAI. It grants no
permission to read a summary or send the user's question.

Fetch `GET /agent/disclosure`, show it and obtain fresh consent. Submit the
chosen `habitId`, `question`, `consent: true` and current `disclosureVersion`
to `POST /agent/analysis`. Ownership is checked again. Keep the search string
and candidate list out of the question; the question itself goes to OpenAI.
For 3 recent and 6 prior logged days, the grounded comparison is
“3 fewer logged days in the recent window (3 vs. 6).”
