export function applyDiscount(price, percent) {
  if (!price || !percent) return price;
  return price - percent;
}
