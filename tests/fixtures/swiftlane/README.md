# Swiftlane fixtures (reduced from the live API)

Swiftlane publishes no API reference. These files keep the real answer shapes
seen on 2026-12-05 in a read-only check against one community's account
(docs/spec-connections.md, "Open: live checks"): every key, its type, the
envelope and the enum values seen. Every value that could identify a person
or a building is invented: names ("Resident A"), emails (`@example.com`),
units, addresses, ids (`1000000000000000…`) and the S3 signatures. No photo
bytes were kept.

The envelope of every list is
`{ data: { <name>: [...] }, metadata: { has_next, has_prev, total_count } }`.
Ids are 18–19-digit integers (past JavaScript's safe range), so the adapter
reads the `*_id_str` strings only.

- `event-feed.page1.json`: `GET event-feed/?page=1&per_page=…`. One row for
  each `access_status` / `access_type` pair seen: Granted, completed (a
  visitor), Unrecognized Face, Incorrect Pin, Denied and Motion Detected;
  FACE_ONLY, Pin Unlock, MOBILE_ONLY, Remote Unlock, REX Unlock,
  VISITOR_ACCESS and Motion Detection. `created_at` is RFC 1123 in GMT.
  `photo_path` is a signed S3 URL or `""`. `pass_name` appears on some PIN rows
  only.
- `users.page1.json`: `GET users/?page=1&per_page=50`. `status` is one of
  active, Invite Sent or Deactivated. Users carry no unit.
- `tenants.json`: `GET tenants/?page=1&per_page=100`. Each tenant lists its
  `users`; `display_name` is "<unit>: <name>".
- `sites.json`: `GET sites/?page=1&per_page=100`. The doors are each site's
  `access_points` (`access-points/` wants a `user_id`).

There is no single-event endpoint: `event-feed/<id>/` answers 500.
