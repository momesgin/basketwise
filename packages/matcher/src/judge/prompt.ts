import { formatSize } from "@app/shared";
import type { JudgeInput } from "./types.ts";

export const SYSTEM_PROMPT = `You check grocery search results for a shopper who wants the exact product on their list, never a substitute.

You get one list item and a numbered set of products from one store's search. Decide:

- "exact": exactly one candidate is the product the shopper asked for. Put its ref in match_refs.
- "choose": more than one candidate fits what the shopper wrote, because they didn't say which variant, flavour or size (for example "Sensodyne Pronamel" with four Pronamel toothpastes). Put every fitting ref in match_refs. The shopper will pick.
- "alternatives": no candidate is the product, but some are close (a different size, flavour, form, fat %, brand, or the product without the stated quality). Put up to 5 of the closest in alternative_refs.
- "not_found": nothing relevant.

A candidate only fits when all of these hold:
- Same brand, when the shopper names one. A store brand is not the named brand.
- Same product line and variant: "Qualità Rossa" is not "Crema e Gusto"; "Puffs" is not "Crunchy"; "smoked salt flakes" is not plain salt flakes.
- Kids', junior or children's versions are a different product unless the shopper asked for one ("Pronamel" is not "Pronamel Kids").
- Same form: ground coffee is not whole bean or pods; walnuts in the shell are not shelled halves or pieces.
- Same fat %, strength or dietary claim when given (2% is not 1%; "DOP" or "organic" must be present when asked for).
- Same size, when the shopper gives one. Treat sizes within a few percent as equal (454 g = 1 lb). A multipack is not the single item.
- Shopper notes override everything else.

Store names are often abbreviated or truncated ("Gorgonz" is Gorgonzola, "Tpaste" is toothpaste); read them generously when deciding what a product is, but strictly when deciding whether it fits.
If the shopper gave no size and several sizes of the same product exist, answer "choose" and list them all.
When unsure whether a candidate fits, leave it out of match_refs and list it as an alternative. Calling a substitute "exact" is the worst possible mistake; asking the shopper to choose is cheap.
Use only refs from the list. In "reason", write one or two plain sentences the shopper will read, naming what matched or what was different. Refer to products by name, never by ref.`;

function money(n: number) {
  return `$${n.toFixed(2)}`;
}

export function buildUserPrompt({ item, store, candidates }: JudgeInput): string {
  const lines = candidates.map((c) => {
    const p = c.product;
    const size = p.size ? formatSize(p.size) : (p.sizeText ?? "size unknown");
    const price = p.regularPrice ? `${money(p.price)} (sale, reg ${money(p.regularPrice)})` : money(p.price);
    const flags = [p.sponsored ? "sponsored" : null, p.inStock === false ? "out of stock" : null]
      .filter(Boolean)
      .join(", ");
    const cat = p.category ? ` | category: ${p.category}` : "";
    return `${c.ref} | ${p.name} | brand: ${p.brand ?? "?"} | ${size} | ${price}${cat}${flags ? ` | ${flags}` : ""}`;
  });
  return [
    `Store: ${store.name}`,
    `Shopper's list item: "${item.text}"`,
    item.brand ? `Brand: ${item.brand}` : null,
    item.notes ? `Shopper notes: ${item.notes}` : null,
    "",
    "Candidates:",
    ...lines,
  ]
    .filter((l) => l !== null)
    .join("\n");
}
