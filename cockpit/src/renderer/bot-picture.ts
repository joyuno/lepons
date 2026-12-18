import { botColor, pictureLook } from "../agent/bot-pictures.ts";
import { mentionPieces } from "./bots-model.ts";

/** A bot's picture. A recoloured one lays a hue-rotated copy over the body only, so the antenna and cap keep their colours. */
export function botPicture(picture: string, px: number): HTMLElement {
  const look = pictureLook(picture) ?? pictureLook("pic:01")!;
  const box = document.createElement("span");
  box.className = "botPic";
  box.style.width = box.style.height = `${px}px`;
  const img = (src: string) => Object.assign(document.createElement("img"), { src, alt: "" });
  box.append(img(look.file));
  if (look.hueRotate !== 0) {
    const body = img(look.file);
    body.className = "botPicBody";
    body.style.filter = `hue-rotate(${look.hueRotate}deg)`;
    body.style.clipPath = `inset(${look.top}% 0 0 0)`;
    box.append(body);
  }
  return box;
}

/** `text` with each "@handle" naming one of `bots` in that bot's colour (mentionPieces); the rest as it is. */
export function mentionNodes(text: string, bots: readonly { handle: string; picture: string }[]): Array<string | HTMLElement> {
  return mentionPieces(text, bots).map((piece) => {
    if (typeof piece === "string") return piece;
    const span = document.createElement("span");
    span.style.color = botColor(piece.bot.picture);
    span.textContent = piece.at;
    return span;
  });
}
