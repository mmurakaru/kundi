import { GRAPHICS_PREFIX, STRING_TERMINATOR, moveCursor } from "./terminal-sequences.ts";

const CORNER_COLUMNS = 2;
const TILE_WIDTH = 20;
const TILE_HEIGHT = 36;
const RADIUS = TILE_WIDTH;
const TILES = ["left", "center", "right"] as const;
const SIDES = ["top", "bottom"] as const;
const IMAGE_COUNT = SIDES.length * TILES.length;
const FIRST_IMAGE = process.pid * IMAGE_COUNT + 1;

type Side = (typeof SIDES)[number];
type Tile = (typeof TILES)[number];
export type PromptRow = { offset: number; width: number } & ({ side: Side } | { text: string });

function firstImage(side: Side) {
  return FIRST_IMAGE + SIDES.indexOf(side) * TILES.length;
}

function command(parameters: string, data = "") {
  return GRAPHICS_PREFIX + parameters + ",q=2;" + data + STRING_TERMINATOR;
}

function cornerAlpha(part: Tile, x: number, y: number) {
  if (part === "center") return 255;

  const inset = part === "right" ? TILE_WIDTH - x - 0.5 : x + 0.5;
  const distance = Math.cbrt((RADIUS - inset) ** 3 + (y + 0.5) ** 3);
  const coverage = Math.min(1, Math.max(0, RADIUS + 0.5 - distance));

  return Math.round(255 * coverage);
}

function uploadTile(side: Side, part: Tile, color: number[]) {
  const id = firstImage(side) + TILES.indexOf(part);
  const width = part === "center" ? 1 : TILE_WIDTH;
  const pixels = Buffer.alloc(width * TILE_HEIGHT * 4, Buffer.from([...color, 0]));

  const columns = Array.from({ length: width }, (_, index) => index);
  const rows = Array.from({ length: RADIUS }, (_, index) => index);

  for (const y of rows) {
    const row = side === "bottom" ? y : TILE_HEIGHT - 1 - y;

    for (const x of columns) {
      const offset = (row * width + x) * 4;

      pixels[offset + 3] = cornerAlpha(part, x, y);
    }
  }

  return command(`a=t,i=${id},f=32,s=${width},v=${TILE_HEIGHT}`, pixels.toString("base64"));
}

function uploadTiles(color: number[]) {
  let output = "";

  for (const side of SIDES) {
    for (const part of TILES) output += uploadTile(side, part, color);
  }

  return output;
}

function removeTiles(free: boolean) {
  return Array.from({ length: IMAGE_COUNT }, (_, index) =>
    command(`a=d,d=${free ? "I" : "i"},i=${FIRST_IMAGE + index}`),
  ).join("");
}

export function placePromptRow(prompt: PromptRow, row: number, margin: number) {
  const left = margin + prompt.offset + 1;

  if ("text" in prompt) {
    const center = firstImage("bottom") + 1;

    return moveCursor(row, left) + command(`a=p,i=${center},h=1,c=${prompt.width},r=1,C=1,z=-1`);
  }

  const first = firstImage(prompt.side);

  function place(id: number, column: number, width: number) {
    return moveCursor(row, column) + command(`a=p,i=${id},c=${width},r=1,C=1`);
  }

  const center = prompt.width - 2 * CORNER_COLUMNS;
  const right = left + prompt.width - CORNER_COLUMNS;

  return (
    place(first, left, CORNER_COLUMNS) +
    (center > 0 ? place(first + 1, left + CORNER_COLUMNS, center) : "") +
    place(first + 2, right, CORNER_COLUMNS)
  );
}

export function createPromptGraphics() {
  let placements = "";
  let uploadedColor = "";

  function clear() {
    const output = uploadedColor ? removeTiles(true) : "";

    placements = "";
    uploadedColor = "";

    return output;
  }

  function draw(next: string, color: number[]) {
    if (!placements && !next) return "";

    const key = color.join(",");
    let output = uploadedColor && key !== uploadedColor ? clear() : "";

    if (placements === next) return output;

    if (placements) output += removeTiles(false);

    if (next && !uploadedColor) {
      output += uploadTiles(color);
      uploadedColor = key;
    }

    placements = next;

    return output + next;
  }

  return { draw, clear };
}
