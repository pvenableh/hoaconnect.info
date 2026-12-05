# Swiftlane fixtures (hand-written)

Swiftlane publishes no API reference (searched 2026-12-04), so every file here
is a GUESS at the answer shape, written by hand from the paths the 1033 project
called (`event-feed/?page=&per_page=`, `users/`, `tenants/`) and the common
Django REST Framework envelope (`count`, `next`, `previous`, `results`).

Every name, email and id is invented. No file was recorded from the live API,
and none may be: the step 6 live check replaces these with the real shapes,
with personal data removed.

- `event-feed.page1.json` — `GET event-feed/?page=1&per_page=3`
- `event-feed.event.json` — `GET event-feed/<id>/` (the event read again for its photo; the path is a guess)
- `users.page1.json` — `GET users/?page=1&per_page=50`
- `tenants.json` — `GET tenants/?page=1&per_page=100`
- `access-points.json` — `GET access-points/` (the doors path is a guess; `doors/` is tried after a 404)
