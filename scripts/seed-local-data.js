require('dotenv').config();

const mongoose = require('mongoose');
const Categories = require('../models/Categories');
const Products = require('../models/Products');
const ShippingRates = require('../models/ShippingRates');

const databaseUri = process.env.DATABASE_CONNECTION_STRING;
const allowedDatabaseName = 'elhoda_local_test';
const demoImage = (label) =>
  `https://placehold.co/640x480?text=${encodeURIComponent(label)}`;

const categories = [
  {
    name: 'Test Home & Living',
    isActive: true,
    imgUrl: demoImage('Test Home and Living'),
  },
  {
    name: 'Test Accessories',
    isActive: true,
    imgUrl: demoImage('Test Accessories'),
  },
  {
    name: 'Test Home Decor',
    isActive: true,
    imgUrl: demoImage('Test Home Decor'),
  },
  {
    name: 'Test Bags',
    isActive: true,
    imgUrl: demoImage('Test Bags'),
  },
  {
    name: 'Test Jewelry',
    isActive: true,
    imgUrl: demoImage('Test Jewelry'),
  },
];

const products = [
  {
    title: '[TEST] Ceramic Vase',
    desc: 'Seeded local demo product for frontend and API testing.',
    category: 'Test Home & Living',
    price: 24.99,
    salePrice: 19.99,
    stock: true,
    isFeatured: true,
    size: ['Small', 'Medium'],
    colors: ['Sand', 'Olive'],
    images: [demoImage('Test Ceramic Vase')],
    imagePublicIds: [],
  },
  {
    title: '[TEST] Woven Basket',
    desc: 'Seeded local demo product for frontend and API testing.',
    category: 'Test Home & Living',
    price: 34.5,
    salePrice: 34.5,
    stock: true,
    isFeatured: false,
    size: ['Medium', 'Large'],
    colors: ['Natural'],
    images: [demoImage('Test Woven Basket')],
    imagePublicIds: [],
  },
  {
    title: '[TEST] Minimal Watch',
    desc: 'Seeded local demo product for frontend and API testing.',
    category: 'Test Accessories',
    price: 79,
    salePrice: 69,
    stock: true,
    isFeatured: true,
    size: ['One size'],
    colors: ['Black', 'Silver'],
    images: [demoImage('Test Minimal Watch')],
    imagePublicIds: [],
  },
  {
    title: '[TEST] Canvas Tote',
    desc: 'Seeded local demo product for frontend and API testing.',
    category: 'Test Accessories',
    price: 18,
    salePrice: 18,
    stock: true,
    isFeatured: false,
    size: ['One size'],
    colors: ['Natural', 'Blue'],
    images: [demoImage('Test Canvas Tote')],
    imagePublicIds: [],
  },
  {
    title: '[TEST] Linen Cushion Cover',
    desc: 'Local demo cushion cover with a single size and color for variant testing.',
    category: 'Test Home & Living',
    price: 22,
    salePrice: 22,
    stock: true,
    isFeatured: true,
    size: ['Standard'],
    colors: ['Ivory'],
    images: [demoImage('Test Linen Cushion Cover')],
    imagePublicIds: [],
  },
  {
    title: '[TEST] Oak Serving Tray',
    desc: 'Local demo product without variants for quick add-to-cart testing.',
    category: 'Test Home & Living',
    price: 42,
    salePrice: 38,
    stock: true,
    isFeatured: false,
    size: [],
    colors: [],
    images: [demoImage('Test Oak Serving Tray')],
    imagePublicIds: [],
  },
  {
    title: '[TEST] Brass Desk Lamp',
    desc: 'Local demo decor product with multiple finish options.',
    category: 'Test Home Decor',
    price: 95,
    salePrice: 89,
    stock: true,
    isFeatured: true,
    size: ['Small', 'Large'],
    colors: ['Brass', 'Matte Black'],
    images: [demoImage('Test Brass Desk Lamp')],
    imagePublicIds: [],
  },
  {
    title: '[TEST] Ceramic Planter',
    desc: 'Local demo planter product for category, search, and related-item testing.',
    category: 'Test Home Decor',
    price: 31,
    salePrice: 31,
    stock: true,
    isFeatured: false,
    size: ['Small', 'Medium'],
    colors: ['White', 'Terracotta'],
    images: [demoImage('Test Ceramic Planter')],
    imagePublicIds: [],
  },
  {
    title: '[TEST] Everyday Backpack',
    desc: 'Local demo backpack with a single available color and size.',
    category: 'Test Bags',
    price: 68,
    salePrice: 62,
    stock: true,
    isFeatured: true,
    size: ['One size'],
    colors: ['Navy'],
    images: [demoImage('Test Everyday Backpack')],
    imagePublicIds: [],
  },
  {
    title: '[TEST] Leather Card Holder',
    desc: 'Local demo accessory available in multiple colors.',
    category: 'Test Bags',
    price: 27,
    salePrice: 27,
    stock: true,
    isFeatured: false,
    size: ['One size'],
    colors: ['Tan', 'Black'],
    images: [demoImage('Test Leather Card Holder')],
    imagePublicIds: [],
  },
  {
    title: '[TEST] Pearl Pendant',
    desc: 'Local demo jewelry item used to test category-specific product lists.',
    category: 'Test Jewelry',
    price: 54,
    salePrice: 49,
    stock: true,
    isFeatured: true,
    size: ['One size'],
    colors: ['Gold'],
    images: [demoImage('Test Pearl Pendant')],
    imagePublicIds: [],
  },
  {
    title: '[TEST] Enamel Hoop Earrings',
    desc: 'Local demo jewelry item with multiple color variants.',
    category: 'Test Jewelry',
    price: 36,
    salePrice: 36,
    stock: false,
    isFeatured: false,
    size: ['One size'],
    colors: ['Green', 'Blue'],
    images: [demoImage('Test Enamel Hoop Earrings')],
    imagePublicIds: [],
  },
];

const shippingRates = [
  { governorate: 'اختبار - القاهرة', fee: 50 },
  { governorate: 'اختبار - الجيزة', fee: 60 },
  { governorate: 'اختبار - الإسكندرية', fee: 80 },
  { governorate: 'اختبار - القليوبية', fee: 65 },
  { governorate: 'اختبار - السويس', fee: 75 },
];

async function seedLocalData() {
  if (!databaseUri) {
    throw new Error('DATABASE_CONNECTION_STRING is required');
  }

  const parsedUri = new URL(databaseUri);
  const databaseName = decodeURIComponent(parsedUri.pathname.slice(1));
  if (
    !['localhost', '127.0.0.1'].includes(parsedUri.hostname) ||
    databaseName !== allowedDatabaseName
  ) {
    throw new Error(
      `Refusing to seed; use a local MongoDB URI for database "${allowedDatabaseName}"`
    );
  }

  await mongoose.connect(databaseUri, { serverSelectionTimeoutMS: 10000 });

  for (const category of categories) {
    await Categories.updateOne(
      { name: category.name },
      { $set: category },
      { upsert: true }
    );
  }

  for (const product of products) {
    await Products.updateOne(
      { title: product.title },
      { $set: product },
      { upsert: true }
    );
  }

  await ShippingRates.updateOne(
    { key: 'default' },
    { $set: { rates: shippingRates } },
    { upsert: true }
  );

  console.log(
    `Seeded ${categories.length} test categories, ${products.length} test products, and ${shippingRates.length} test shipping areas into ${databaseName}.`
  );
}

seedLocalData()
  .catch((error) => {
    console.error('Local demo data seeding failed', {
      error: error.name || 'Error',
      message: error.message,
    });
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
