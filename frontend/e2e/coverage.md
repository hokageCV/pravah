# Browser E2E coverage

The app has five API modules (auth, habits, goals, habit logs, groups) and
routes for account, habit, goal, group, profile, and informational views.
This checklist tracks user-visible workflows, not every possible input
combination or every backend endpoint in isolation.

| Feature | User-visible behavior | Coverage |
| --- | --- | --- |
| Auth | Sign up, sign in, invalid credentials, log out, change accounts | `smoke.spec.ts`, `sessions.spec.ts` |
| Auth | Password reset link, invalid link, new password | Excluded at request; requires local mail capture |
| Habits | Create, edit, list, delete, separate users' data | `smoke.spec.ts`, `habits-goals.spec.ts`, `sessions.spec.ts`, `lifecycle.spec.ts` |
| Goals | Create, edit, three levels, remove, limit of three | `habits-goals.spec.ts`, `lifecycle.spec.ts` |
| Progress | Record a level/date, view history after fresh login, reject duplicate day | `smoke.spec.ts`, `habits-goals.spec.ts`, `lifecycle.spec.ts` |
| Calendar | Previous-year and current-year entries across December/January, previous-month entry, two-day streak | `calendar.spec.ts` (test-only older habit fixture) |
| Groups | Create, invite/search members, share habits, fresh member login, outsider excluded | `groups.spec.ts` |
| Groups | Three members (owner + two members), cross-user progress, remove shared habit, delete group | `group-lifecycle.spec.ts` |
| Profile | Account details | `profile.spec.ts` |
| Appearance | Dark/light toggle | `profile.spec.ts` |
| Notifications/PWA | Reminder time preference persists | `profile.spec.ts` when browser support exists; permission prompt, background periodic sync, installation, offline behavior need browser/device-specific testing |
| Info routes | About, anonymous welcome | `profile.spec.ts`; share/clipboard and unknown-route fallback not yet covered |

The tests use real API calls only to arrange unrelated prerequisites. They do
not cover every security/validation permutation, individual log deletion
(the `LogList` component is not routed), backend-only endpoints, PWA
installation, or performance/load behavior. This is a feature inventory and
coverage map, not a claim that every possible behavior is tested.
