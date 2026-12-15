function getProductPrice(product, size) {
  const sizePrices = Array.isArray(product?.sizePrices) ? product.sizePrices : [];
  const selectedSize = size || product?.defaultSize || product?.size?.[0];
  const sizePrice = sizePrices.find((item) => item.size === selectedSize);
  if (sizePrice) return Number(sizePrice.price);
  if (sizePrices.length) return Number.NaN;

  const price = product?.salePrice ?? product?.price;
  return Number(price);
}

module.exports = { getProductPrice };
