# The active Church lives in the URL, not in the session

Every Church-scoped screen carries the Church's slug in its path (`/<church-slug>/schedules`) and every Church-scoped
API route carries its id (`/api/v1/churches/{churchId}/...`). We chose this over keeping the active Church in the
session behind a switcher because it makes links shareable (notifications, bookmarks), lets one person work on two
Churches in two tabs, and makes the scope of every API call explicit for integrations. Changing it later would move
every route and break every published link, so it is decided up front.
