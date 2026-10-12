const fs = require('fs').promises;
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const mongoose = require('mongoose');
const Categories = require('../models/Categories');
const Products = require('../models/Products');
const { deleteUnusedImages, isSupportedImage, uploadImage } = require('../services/imageStorage');
const { isImageReferenced } = require('../services/imageReferences');

const uploadsDirectory = path.resolve(__dirname, '..', 'uploads');
const mimeTypes = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

function getLocalUploadPath(imageUrl) {
  if (typeof imageUrl !== 'string') return null;

  let imagePath = imageUrl;
  if (/^https?:\/\//i.test(imageUrl)) {
    try {
      imagePath = new URL(imageUrl).pathname;
    } catch {
      return null;
    }
  }

  const match = imagePath.match(/^\/?uploads\/([^/\\]+)$/);
  if (!match) return null;

  const filePath = path.resolve(uploadsDirectory, match[1]);
  return filePath.startsWith(`${uploadsDirectory}${path.sep}`) ? filePath : null;
}

async function uploadLegacyImage(imageUrl, folder, uploadOptions = {}) {
  const filePath = getLocalUploadPath(imageUrl);
  if (!filePath) return null;

  const extension = path.extname(filePath).toLowerCase();
  const mimetype = mimeTypes[extension];
  if (!mimetype) {
    throw new Error(`Unsupported legacy image extension: ${extension || '(none)'}`);
  }

  const buffer = await fs.readFile(filePath);
  if (!isSupportedImage(buffer, mimetype)) {
    throw new Error(`Legacy image content does not match ${mimetype}`);
  }

  return uploadImage({ buffer, mimetype }, folder, uploadOptions);
}

function getMigrationPublicId(type, recordId, imageIndex) {
  return `legacy-${type}-${recordId}-${imageIndex + 1}`;
}

async function migrateProducts({
  productModel = Products,
  upload = uploadLegacyImage,
  deleteImages = deleteUnusedImages,
  isReferenced = isImageReferenced,
} = {}) {
  const products = await productModel.find({ images: { $exists: true, $ne: [] } });
  let migrated = 0;
  let failures = 0;

  for (const product of products) {
    const images = Array.from(product.images || []);
    const publicIds = Array.from(
      { length: images.length },
      (_, index) => product.imagePublicIds?.[index] || null
    );

    for (let index = 0; index < images.length; index += 1) {
      if (publicIds[index]) continue;

      const originalImage = images[index];
      const originalPublicId = publicIds[index];
      let uploadedImage;
      try {
        uploadedImage = await upload(
          images[index],
          'elhoda/products',
          {
            public_id: getMigrationPublicId('product', product._id, index),
            overwrite: true,
            unique_filename: false,
          }
        );
        if (!uploadedImage) continue;

        images[index] = uploadedImage.url;
        publicIds[index] = uploadedImage.publicId;
        product.images = images;
        product.imagePublicIds = publicIds;
        try {
          await product.save();
        } catch (error) {
          await deleteImages(
            [uploadedImage.publicId],
            isReferenced,
            'product migration rollback'
          );
          images[index] = originalImage;
          publicIds[index] = originalPublicId;
          product.images = images;
          product.imagePublicIds = publicIds;
          throw error;
        }
        migrated += 1;
        console.log(`Migrated product ${product._id} image ${index + 1}`);
      } catch (error) {
        failures += 1;
        console.error(`Failed to migrate product ${product._id} image ${index + 1}:`, error.message);
      }
    }
  }

  return { migrated, failures };
}

async function migrateCategories({
  categoryModel = Categories,
  upload = uploadLegacyImage,
  deleteImages = deleteUnusedImages,
  isReferenced = isImageReferenced,
} = {}) {
  const categories = await categoryModel.find({ imgUrl: { $exists: true, $ne: '' } });
  let migrated = 0;
  let failures = 0;

  for (const category of categories) {
    if (category.imgPublicId) continue;

    let uploadedImage;
    try {
      uploadedImage = await upload(
        category.imgUrl,
        'elhoda/categories',
        {
          public_id: getMigrationPublicId('category', category._id, 0),
          overwrite: true,
          unique_filename: false,
        }
      );
      if (!uploadedImage) continue;

      const previousUrl = category.imgUrl;
      category.imgUrl = uploadedImage.url;
      category.imgPublicId = uploadedImage.publicId;
      try {
        await category.save();
      } catch (error) {
        await deleteImages(
          [uploadedImage.publicId],
          isReferenced,
          'category migration rollback'
        );
        category.imgUrl = previousUrl;
        throw error;
      }
      migrated += 1;
      console.log(`Migrated category ${category._id}`);
    } catch (error) {
      failures += 1;
      console.error(`Failed to migrate category ${category._id}:`, error.message);
    }
  }

  return { migrated, failures };
}

async function main() {
  if (!process.env.DATABASE_CONNECTION_STRING) {
    throw new Error('DATABASE_CONNECTION_STRING is required');
  }
  await mongoose.connect(process.env.DATABASE_CONNECTION_STRING);

  const products = await migrateProducts();
  const categories = await migrateCategories();
  console.log(
    `Image migration complete: ${products.migrated} product images, ` +
    `${categories.migrated} category images migrated; ` +
    `${products.failures + categories.failures} failures. Legacy files were retained.`
  );

  return { products, categories };
}

if (require.main === module) {
  main()
    .then(({ products, categories }) => {
      if (products.failures + categories.failures > 0) process.exitCode = 1;
    })
    .catch((error) => {
      console.error('Image migration failed:', error.message);
      process.exitCode = 1;
    })
    .finally(async () => {
      if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
    });
}

module.exports = {
  getLocalUploadPath,
  getMigrationPublicId,
  main,
  migrateCategories,
  migrateProducts,
  uploadLegacyImage,
};
