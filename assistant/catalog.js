const { getAllBeverages, getAllMeals, getAllSnacks, getCombos } = require('../queries');

const normalize = (value) => value.normalize('NFKC').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const categoryKey = (value) => normalize(value).replace(/s$/, '');
const itemLabel = (item) => `${item.name} (${item.category})`;

async function getCatalog() {
  const [beverages, meals, snacks, combos] = await Promise.all([
    getAllBeverages(), getAllMeals(), getAllSnacks(), getCombos(),
  ]);
  return [
    ...[...beverages, ...meals, ...snacks].map((item) => ({
      id: item.id, category: item.item_type, name: item.name, availability: item.availability,
      selling_price: item.selling_price, image_url: item.image_url,
    })),
    ...combos.map((combo) => ({
      id: combo.combo_id, category: 'combo', name: combo.combo_name, availability: combo.availability,
      selling_price: combo.discounted_price, image_url: combo.item1_image,
    })),
  ];
}

function matchItems(items, name, category) {
  const query = normalize(name);
  if (!query) return [];
  const candidates = category
    ? items.filter((item) => categoryKey(item.category) === categoryKey(category))
    : items;
  const exact = candidates.filter((item) => normalize(item.name) === query);
  return exact.length ? exact : candidates.filter(
    (item) => ` ${normalize(item.name)} `.includes(` ${query} `),
  );
}

module.exports = { getCatalog, matchItems, itemLabel };
