// Price rules: a list price per category, then the first matching discount.
const LIST = { books: 12, games: 40, music: 9 };
const DISCOUNTS = [
  { when: (item) => item.quantity >= 10, percent: 10 },
  { when: (item) => item.category === "music", percent: 5 },
];

export function priceFor(productId, category = "books") {
  return { productId, amount: LIST[category] ?? 20, currency: "GBP" };
}

export function quote(items) {
  const lines = items.map((item) => {
    const { amount } = priceFor(item.productId, item.category);
    const d = DISCOUNTS.find((x) => x.when(item));
    return { ...item, amount: amount * item.quantity * (1 - (d?.percent ?? 0) / 100) };
  });
  return { lines, total: lines.reduce((n, l) => n + l.amount, 0), currency: "GBP" };
}
