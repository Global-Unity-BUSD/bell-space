# Route review

`generate.cjs` turns the Building 1 route data into a checklist to confirm at
school, plus overlay images for reviewing it. It reads only
`apps/src/navigation/data/building1.ts` (door network) and
`apps/src/navigation/data/building1Walkable.ts` (open areas, obstacles, room
entrances, ramp proposal). It changes no data.

## Usage

Needs Node 22.18 or newer (it loads the `.ts` files with Node's type stripping).
From the repository root:

```bash
node tools/route-review/generate.cjs <path to page_d.png> <out dir for the overlay SVGs>
```

It writes:

| Output | What it is |
| --- | --- |
| `docs/route-review.md` | The checklist, always rewritten. Do not edit it by hand. |
| `<out dir>/building1-network.svg` | Doors, walkways and stairs over the campus page, colored by status (blue `checked`, orange `proposed`, red `unknown`) |
| `<out dir>/entrances.svg` | Room entrances over the campus page |

`page_d.png` is the straightened campus page from `tools/campus-trace` (step 2 of
its [README](../campus-trace/README.md)). Without an out dir, only the checklist
is written. Render each SVG with `qlmanage -t -s 2000 -o <dir> <svg>` and save
them as `reference/proposals/building1-network.jpg` and
`reference/review/entrances.jpg`.

After an item is confirmed at school, set its `status` to `'checked'` in the data
and run the script again.
