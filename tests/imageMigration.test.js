const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getLocalUploadPath,
  getMigrationPublicId,
  migrateCategories,
  migrateProducts,
} = require('../scripts/migrate-images-to-cloudinary');

test('migration asset IDs remain stable across retries and skip committed images', async () => {
  const product = {
    _id: '507f1f77bcf86cd799439011',
    images: ['/uploads/product.jpg'],
    imagePublicIds: [],
    saveCalls: 0,
    async save() {
      this.saveCalls += 1;
      if (this.saveCalls === 1) throw new Error('temporary database failure');
    },
  };
  const uploadOptions = [];
  const cleanupRequests = [];
  const dependencies = {
    productModel: {
      async find() {
        return [product];
      },
    },
    async upload(imageUrl, folder, options) {
      assert.equal(imageUrl, '/uploads/product.jpg');
      assert.equal(folder, 'elhoda/products');
      uploadOptions.push(options);
      return {
        url: 'https://res.cloudinary.com/test/image/upload/legacy.jpg',
        publicId: `elhoda/products/${options.public_id}`,
      };
    },
    async deleteImages(...args) {
      cleanupRequests.push(args);
      return 0;
    },
    async isReferenced() {
      return false;
    },
  };

  const firstRun = await migrateProducts(dependencies);
  assert.deepEqual(firstRun, { migrated: 0, failures: 1 });
  assert.deepEqual(product.images, ['/uploads/product.jpg']);
  assert.deepEqual(product.imagePublicIds, [null]);

  const secondRun = await migrateProducts(dependencies);
  assert.deepEqual(secondRun, { migrated: 1, failures: 0 });
  assert.equal(product.images[0], 'https://res.cloudinary.com/test/image/upload/legacy.jpg');
  assert.deepEqual(product.imagePublicIds, [
    `elhoda/products/${getMigrationPublicId('product', product._id, 0)}`,
  ]);

  const thirdRun = await migrateProducts(dependencies);
  assert.deepEqual(thirdRun, { migrated: 0, failures: 0 });
  assert.equal(uploadOptions.length, 2);
  assert.equal(uploadOptions[0].public_id, uploadOptions[1].public_id);
  assert.equal(uploadOptions[0].overwrite, true);
  assert.equal(cleanupRequests.length, 1);
  assert.equal(cleanupRequests[0][2], 'product migration rollback');
});

test('category migration uses a deterministic Cloudinary ID and skips completed records', async () => {
  const category = {
    _id: '507f1f77bcf86cd799439012',
    imgUrl: '/uploads/category.webp',
    imgPublicId: '',
    async save() {},
  };
  const optionsSeen = [];

  const firstRun = await migrateCategories({
    categoryModel: {
      async find() {
        return [category];
      },
    },
    async upload(_imageUrl, _folder, options) {
      optionsSeen.push(options);
      return { url: 'https://res.cloudinary.test/category.webp', publicId: options.public_id };
    },
  });
  const secondRun = await migrateCategories({
    categoryModel: {
      async find() {
        return [category];
      },
    },
    async upload() {
      assert.fail('completed category should not be uploaded again');
    },
  });

  assert.deepEqual(firstRun, { migrated: 1, failures: 0 });
  assert.deepEqual(secondRun, { migrated: 0, failures: 0 });
  assert.equal(category.imgPublicId, getMigrationPublicId('category', category._id, 0));
  assert.equal(optionsSeen[0].overwrite, true);
});

test('legacy path parsing rejects traversal and non-upload paths', () => {
  assert.equal(getLocalUploadPath('/uploads/../.env'), null);
  assert.equal(getLocalUploadPath('/images/product.jpg'), null);
  assert.equal(getLocalUploadPath('https://example.com/uploads/product.jpg')?.endsWith('product.jpg'), true);
});
