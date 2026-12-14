// The wiki's junk page (wiki.bindertowngame.com/items/drop, built from the game code): NPC price of every monster's drop item.
// Since the 10 Dec patch a kill gives no Gold: the Gold is in this item, so these prices are most of what farming earns.
// Shared by tools/update-game-data.js (the copy shipped in src/drop-prices.js) and the app's daily refresh (features/gamedata.js).
const decode = (t) => t.replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
// rows link to /item/drop_<monster id> (used first); else "<Thai junk name> · <Monster>" or the junk's own name; prices "7 G" / "1,300 G"
function parseDropPage(html, mobs, dropNames) {
  const byName = Object.fromEntries((mobs || []).map((m) => [m.name, m.id]));
  const ids = new Set((mobs || []).map((m) => m.id));
  const inv = {}; for (const [k, v] of Object.entries(dropNames || {})) (inv[v] = inv[v] || []).push(k);
  const prices = {}; const lost = [];
  for (const row of String(html).split(/<tr/).slice(1)) {
    const cells = [...row.matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((c) => decode(c[1].replace(/<[^>]+>/g, '').trim()));
    const price = cells.map((c) => /^([\d,]+) G$/.exec(c)).find(Boolean); if (!price || !cells[0]) continue;
    const label = cells[0]; const nm = label.includes(' · ') ? label.split(' · ').pop().trim() : null;
    const href = /href="\/item\/drop_([\w-]+)"/.exec(row); const hid = href && ids.has(href[1]) ? href[1] : null;
    const id = hid || (nm && byName[nm]) || (inv[label] && inv[label].length === 1 ? inv[label][0] : null);
    if (id) prices[id] = +price[1].replace(/,/g, ''); else lost.push(label);
  }
  return { prices, lost };
}
module.exports = { parseDropPage };
