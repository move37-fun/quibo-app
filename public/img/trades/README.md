# Trade hero photos

Drop a **real** trade photo here per trade, named `<trade-id>.jpg`, e.g.:

- `electrician.jpg`
- `plumber.jpg`
- `roofer.jpg`
- `brickie.jpg`
- `groundworker.jpg`
- `other.jpg`

These back the hero image on the programmatic-SEO trade/town pages
(`components/pseo/Hero.tsx` → `heroPhotoUrl` = `/img/trades/<trade-id>.jpg`).

**Real photographs only.** Never AI-generated "builder" imagery. Until a real
photo is added, the hero `<img>` will 404 (the page still renders); swap in the
real asset before that trade goes public.
