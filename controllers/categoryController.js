const Cat = require('../models/Categories');
const Products = require('../models/Products');
const { deleteUnusedImages, uploadImage } = require('../services/imageStorage');
const { isImageReferenced, removeLegacyUpload } = require('../services/imageReferences');

function sendError(res, error) {
  return res.status(error.statusCode || 500).json({
    successful: false,
    msg: error.message,
  });
}

async function deleteCategoryImage(publicId, imageUrl, context) {
  const cleanupPending = await deleteUnusedImages(
    publicId ? [publicId] : [],
    isImageReferenced,
    context
  );
  await removeLegacyUpload(imageUrl);
  return cleanupPending;
}

/**
 * @method GET
 * @description This method gets all categories in the database
 * @access Public
 */
async function getAllCategories(req, res) {
  try {
    const categories = await Cat.find(
      req.isAdmin === true ? {} : { isActive: { $ne: false } }
    );
    const payload = await Promise.all(
      categories.map(async (cat) => {
        const productsCount = await Products.countDocuments({
          category: cat.name,
        });

        return {
          _id: cat._id,
          name: cat.name,
          status: cat.isActive ? 'active' : 'inactive',
          isActive: cat.isActive,
          imgUrl: cat.imgUrl,
          productsCount,
        };
      })
    );
    return res.status(200).json({
      successful: true,
      data: payload,
    });
  } catch (error) {
    return sendError(res, error);
  }
}

/**
 * @method POST
 * @description This method creates a new category and add it into the database
 * @access Private
 */
async function addNewCategory(req, res) {
  let uploadedImage;
  try {
    const { name, status } = req.body;
    if (!req.file) {
      return res.status(400).json({
        successful: false,
        msg: 'Image is required',
      });
    }

    uploadedImage = await uploadImage(req.file, 'elhoda/categories');
    const isActive = status === 'active' || status === 'true' || status === true;
    const newCategory = new Cat({
      name,
      imgUrl: uploadedImage.url,
      imgPublicId: uploadedImage.publicId,
      isActive,
    });

    try {
      await newCategory.save();
    } catch (error) {
      await deleteUnusedImages(
        [uploadedImage.publicId],
        isImageReferenced,
        'category creation rollback'
      );
      uploadedImage = null;
      throw error;
    }

    return res.status(201).json({
      successful: true,
      data: newCategory,
    });
  } catch (error) {
    return sendError(res, error);
  }
}

/**
 * @method PATCH
 * @description This method updates a category's data
 * @access Private
 */
async function modifyCategory(req, res) {
  let uploadedImage;
  try {
    const { id } = req.params;
    const category = await Cat.findById(id);
    if (!category) {
      return res.status(404).json({
        successful: false,
        msg: 'Category not found',
      });
    }

    const previousPublicId = category.imgPublicId;
    const previousImageUrl = category.imgUrl;
    if (req.file) {
      uploadedImage = await uploadImage(req.file, 'elhoda/categories');
      category.imgUrl = uploadedImage.url;
      category.imgPublicId = uploadedImage.publicId;
    }

    if (req.body.name !== undefined) category.name = req.body.name;
    if (req.body.status !== undefined) {
      category.isActive = req.body.status === 'active' || req.body.status === 'true';
    }

    let updatedCategory;
    try {
      updatedCategory = await category.save();
    } catch (error) {
      if (uploadedImage) {
        await deleteUnusedImages(
          [uploadedImage.publicId],
          isImageReferenced,
          'category update rollback'
        );
        uploadedImage = null;
      }
      throw error;
    }

    const cleanupPending = uploadedImage
      ? await deleteCategoryImage(previousPublicId, previousImageUrl, 'replaced category image')
      : 0;

    return res.status(200).json({
      successful: true,
      data: updatedCategory,
      cleanupPending: cleanupPending > 0,
    });
  } catch (error) {
    return sendError(res, error);
  }
}

/**
 * @method DELETE
 * @description This method deletes a category completely
 * @access Private
 */
async function removeCategory(req, res) {
  try {
    const category = await Cat.findById(req.params.id);
    if (!category) {
      return res.status(404).json({
        successful: false,
        msg: 'Category not found',
      });
    }

    const imageUrl = category.imgUrl;
    const publicId = category.imgPublicId;
    const deletedCategory = await Cat.findByIdAndDelete(req.params.id);
    if (!deletedCategory) {
      return res.status(404).json({
        successful: false,
        msg: 'Category not found',
      });
    }

    const cleanupPending = await deleteCategoryImage(publicId, imageUrl, 'deleted category');
    return res.status(200).json({
      successful: true,
      msg: 'Category is deleted successfully!',
      cleanupPending: cleanupPending > 0,
    });
  } catch (error) {
    return sendError(res, error);
  }
}

module.exports = {
  getAllCategories,
  addNewCategory,
  modifyCategory,
  removeCategory,
};
