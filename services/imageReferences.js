const Categories = require('../models/Categories');
const Products = require('../models/Products');

async function isImageReferenced(publicId) {
  const [productReference, categoryReference] = await Promise.all([
    Products.exists({ imagePublicIds: publicId }),
    Categories.exists({ imgPublicId: publicId }),
  ]);

  return Boolean(productReference || categoryReference);
}

async function removeLegacyUpload(imageUrl) {
  const match = typeof imageUrl === 'string' && imageUrl.match(/^\/?uploads\/([^/\\]+)$/);
  if (!match) return false;

  try {
    const [productReference, categoryReference] = await Promise.all([
      Products.exists({ images: imageUrl }),
      Categories.exists({ imgUrl: imageUrl }),
    ]);
    if (productReference || categoryReference) return false;

    const fs = require('fs').promises;
    const path = require('path');
    const uploadsDirectory = path.resolve(__dirname, '..', 'uploads');
    const filePath = path.resolve(uploadsDirectory, match[1]);
    if (!filePath.startsWith(`${uploadsDirectory}${path.sep}`)) return false;

    try {
      await fs.unlink(filePath);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    return true;
  } catch (error) {
    console.error(`Legacy image cleanup pending for ${imageUrl}:`, error.message);
    return false;
  }
}

module.exports = {
  isImageReferenced,
  removeLegacyUpload,
};
