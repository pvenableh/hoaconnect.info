# Verkada fixtures (hand-written)

Written by hand from the samples in Verkada's public API docs (v2), read
2026-12-04. Names, sites, serials, MAC and IP addresses are invented or from
documentation ranges (192.0.2.0/24, 00:00:5E:00:53:xx). No file was recorded
from a live Verkada account; the step 6 live check confirms them.

- `token.json` — `POST /token` (header `x-api-key`): https://apidocs.verkada.com/reference/postloginapikeyviewv2
- `cameras.page1.json`, `cameras.page2.json` — `GET /v2/cameras?limit=&cursor=`: the sample in
  https://apidocs.verkada.com/reference/quick-start-guide, split over two pages to exercise `cursor`.
  "Offline" is a GUESS: the docs give no status values but "Live".
- `footage-link.json` — `GET /v2/cameras/footage/link?camera_id=` (no timestamp = live):
  https://apidocs.verkada.com/reference/gethistoryurlviewv2
- `error-401.json` — the documented 401 body: https://apidocs.verkada.com/reference/quick-start-guide

The thumbnail (`GET /v2/cameras/footage/thumbnails`) has no documented sample
or content type; the tests serve a few JPEG bytes.
