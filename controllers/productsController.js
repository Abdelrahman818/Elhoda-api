const Products = require('../models/Products');
const Categories = require('../models/Categories');
const { deleteUnusedImages, uploadImages } = require('../services/imageStorage');
const { isImageReferenced, removeLegacyUpload } = require('../services/imageReferences');
const {
  parsePagination,
  applyPagination,
  createPage,
  escapeSearchTerm,
} = require('../utils/pagination');

const MAX_PRODUCT_IMAGES = 10;

function parseArray(value, fieldName) {
  if (value === undefined || value === '') return [];
  try {
    const parsed = Array.isArray(value) ? value : JSON.parse(value);
    if (!Array.isArray(parsed)) throw new Error();
    return parsed;
  } catch {
    const error = new Error(`${fieldName} must be a JSON array`);
    error.statusCode = 400;
    throw error;
  }
}

function parseOptionalArray(value) {
  if (!value) return undefined;
  try {
    const parsed = Array.isArray(value) ? value : JSON.parse(value);
    return Array.isArray(parsed) ? parsed : String(value).split(',').map((item) => item.trim());
  } catch {
    return String(value).split(',').map((item) => item.trim());
  }
}

function parseSizePricing(sizes, sizePrices, defaultSize, basePrice) {
  if (!sizes.length) return { sizePrices: [], defaultSize: undefined };

  const parsedPrices = sizePrices === undefined || sizePrices === ''
    ? sizes.map((size) => ({ size, price: Number(basePrice) }))
    : parseArray(sizePrices, 'sizePrices');
  const bySize = new Map();
  for (const item of parsedPrices) {
    if (
      !item ||
      typeof item.size !== 'string' ||
      !sizes.includes(item.size) ||
      bySize.has(item.size) ||
      typeof item.price !== 'number' ||
      !Number.isFinite(item.price) ||
      item.price < 0
    ) {
      const error = new Error('Each size must have exactly one valid non-negative price');
      error.statusCode = 400;
      throw error;
    }
    bySize.set(item.size, Number(item.price));
  }
  if (bySize.size !== sizes.length) {
    const error = new Error('A price is required for every product size');
    error.statusCode = 400;
    throw error;
  }

  const selectedDefault = defaultSize || (
    sizePrices === undefined || sizePrices === '' || sizes.length === 1
      ? sizes[0]
      : undefined
  );
  if (!selectedDefault || !sizes.includes(selectedDefault)) {
    const error = new Error('Select a valid default size');
    error.statusCode = 400;
    throw error;
  }

  return {
    sizePrices: sizes.map((size) => ({ size, price: bySize.get(size) })),
    defaultSize: selectedDefault,
  };
}

function getAlignedPublicIds(product) {
  const imageCount = product.images?.length || 0;
  return Array.from({ length: imageCount }, (_, index) => product.imagePublicIds?.[index] || null);
}

function sendError(res, error) {
  return res.status(error.statusCode || 500).json({
    successful: false,
    msg: error.message,
  });
}

async function getActiveCategoryNames() {
  return Categories.find({ isActive: { $ne: false } }).distinct('name');
}

function parseBoolean(value, fieldName) {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  const error = new Error(`${fieldName} must be a boolean`);
  error.statusCode = 400;
  throw error;
}

/**
 * @method GET
 * @description Get all products
 * @access Public
 */
async function getAllProducts(req, res) {
  try {
    const pagination = parsePagination(req.query);
    const filter = req.isAdmin === true
      ? {}
      : {
        isActive: { $ne: false },
        category: { $in: await getActiveCategoryNames() },
      };
    if (req.query.search !== undefined) {
      const search = escapeSearchTerm(req.query.search);
      filter.$or = [
        { category: { $regex: search, $options: 'i' } },
        { title: { $regex: search, $options: 'i' } },
        { desc: { $regex: search, $options: 'i' } },
      ];
    }
    const products = await applyPagination(
      Products.find(filter),
      pagination,
      { createdAt: -1, _id: -1 }
    );
    return res.status(200).json({
      successful: true,
      ...createPage(products, pagination),
    });
  } catch (error) {
    return sendError(res, error);
  }
}

/**
 * @method GET
 * @description This method searches for an ite
 */
async function getProductById(req, res) {
  try {
    const { id } = req.params;
    let product;
    try {
      product = await Products.findById({ _id: id });
    } catch (error) {
      return res.status(404).json({
        successful: false,
        msg: 'Item not found',
      });
    }

    if (!product || product.isActive === false) {
      return res.status(404).json({
        successful: false,
        msg: 'Item not found',
      });
    }

    const activeCategories = await getActiveCategoryNames();
    if (!activeCategories.includes(product.category)) {
      return res.status(404).json({
        successful: false,
        msg: 'Item not found',
      });
    }

    return res.status(200).json({
      successful: true,
      data: product,
    });
  } catch (error) {
    return sendError(res, error);
  }
}

/**
 * @method POST
 * @description Add a new product with images
 * @access Admin
 */
async function addProduct(req, res) {
  let uploadedImages = [];
  try {
    const {
      title, desc, category, price, sizes, sizePrices, defaultSize, colors, isFeatured,
    } = req.body;
    const sizesArr = parseArray(sizes, 'sizes');
    const colorsArr = parseArray(colors, 'colors');
    const pricing = parseSizePricing(sizesArr, sizePrices, defaultSize, price);
    const defaultPrice = pricing.defaultSize
      ? pricing.sizePrices.find((item) => item.size === pricing.defaultSize).price
      : Number(price);

    uploadedImages = await uploadImages(req.files || [], 'elhoda/products');
    const newProduct = new Products({
      title,
      desc,
      category,
      price: defaultPrice,
      salePrice: defaultPrice,
      size: sizesArr,
      ...pricing,
      colors: colorsArr,
      images: uploadedImages.map((image) => image.url),
      imagePublicIds: uploadedImages.map((image) => image.publicId),
      isFeatured: isFeatured === 'true' || isFeatured === true,
      isActive: true,
    });

    try {
      await newProduct.save();
    } catch (error) {
      await deleteUnusedImages(
        uploadedImages.map((image) => image.publicId),
        isImageReferenced,
        'product creation rollback'
      );
      uploadedImages = [];
      throw error;
    }

    return res.status(201).json({
      successful: true,
      data: uploadedImages.map((image) => image.url),
    });
  } catch (error) {
    return sendError(res, error);
  }
}

/**
 * @method PATCH
 * @description Update a product and optionally append or replace its images
 * @access Admin
 */
async function updateProduct(req, res) {
  let uploadedImages = [];
  try {
    const { id } = req.params;
    const {
      stock, isActive, title, desc, category, price, sizes, sizePrices, defaultSize,
      colors, isFeatured,
    } = req.body;
    const product = await Products.findById(id);

    if (!product) {
      return res.status(404).json({
        successful: false,
        msg: 'Product not found',
      });
    }

    const incomingFiles = req.files || [];
    const hasReplacementIndex = req.body.replaceImageIndex !== undefined;
    const replacementIndex = hasReplacementIndex ? Number(req.body.replaceImageIndex) : -1;
    if (hasReplacementIndex && (
      !Number.isInteger(replacementIndex) ||
      replacementIndex < 0 ||
      replacementIndex >= (product.images?.length || 0) ||
      incomingFiles.length === 0
    )) {
      return res.status(400).json({
        successful: false,
        msg: 'A valid image index and replacement image are required',
      });
    }

    const finalImageCount = (product.images?.length || 0) + incomingFiles.length -
      (hasReplacementIndex ? 1 : 0);
    if (finalImageCount > MAX_PRODUCT_IMAGES) {
      return res.status(400).json({
        successful: false,
        msg: `A product can have at most ${MAX_PRODUCT_IMAGES} images`,
      });
    }

    const previousImages = Array.from(product.images || []);
    const previousPublicIds = getAlignedPublicIds(product);
    const updatePublicIds = [];

    if (typeof stock !== 'undefined') product.stock = parseBoolean(stock, 'stock');
    if (typeof isActive !== 'undefined') {
      product.isActive = parseBoolean(isActive, 'isActive');
    }
    if (title) product.title = title;
    if (desc) product.desc = desc;
    if (category) product.category = category;
    if (price !== undefined) product.price = Number(price);
    if (isFeatured !== undefined) product.isFeatured = isFeatured === 'true' || isFeatured === true;

    const parsedSizes = parseOptionalArray(sizes);
    const parsedColors = parseOptionalArray(colors);
    if (parsedSizes) {
      const pricing = parseSizePricing(
        parsedSizes,
        sizePrices,
        defaultSize,
        price !== undefined ? price : product.price
      );
      product.size = parsedSizes;
      product.sizePrices = pricing.sizePrices;
      product.defaultSize = pricing.defaultSize;
      if (pricing.defaultSize) {
        product.price = pricing.sizePrices.find(
          (item) => item.size === pricing.defaultSize
        ).price;
        product.salePrice = product.price;
      }
    } else if (sizePrices !== undefined || defaultSize !== undefined) {
      const error = new Error('Sizes are required to update size pricing');
      error.statusCode = 400;
      throw error;
    }
    if (parsedColors) product.colors = parsedColors;

    if (incomingFiles.length > 0) {
      uploadedImages = await uploadImages(incomingFiles, 'elhoda/products');
      const nextImages = [...previousImages];
      const nextPublicIds = [...previousPublicIds];
      let appendFrom = 0;

      if (hasReplacementIndex) {
        nextImages[replacementIndex] = uploadedImages[0].url;
        nextPublicIds[replacementIndex] = uploadedImages[0].publicId;
        if (previousPublicIds[replacementIndex]) {
          updatePublicIds.push(previousPublicIds[replacementIndex]);
        }
        appendFrom = 1;
      }

      for (const image of uploadedImages.slice(appendFrom)) {
        nextImages.push(image.url);
        nextPublicIds.push(image.publicId);
      }
      product.images = nextImages;
      product.imagePublicIds = nextPublicIds;
    }

    let updatedProduct;
    try {
      updatedProduct = await product.save();
    } catch (error) {
      await deleteUnusedImages(
        uploadedImages.map((image) => image.publicId),
        isImageReferenced,
        'product update rollback'
      );
      uploadedImages = [];
      throw error;
    }

    const cleanupPending = await deleteUnusedImages(
      updatePublicIds,
      isImageReferenced,
      'replaced product image'
    );

    return res.status(200).json({
      successful: true,
      data: updatedProduct,
      cleanupPending: cleanupPending > 0,
    });
  } catch (error) {
    return sendError(res, error);
  }
}

/**
 * @method DELETE
 * @description Remove one image from a product
 * @access Admin
 */
async function deleteProductImage(req, res) {
  try {
    const index = Number(req.params.index);
    if (!Number.isInteger(index) || index < 0) {
      return res.status(400).json({
        successful: false,
        msg: 'Image index must be a non-negative integer',
      });
    }

    const product = await Products.findById(req.params.id);
    if (!product || index >= (product.images?.length || 0)) {
      return res.status(404).json({
        successful: false,
        msg: 'Product image not found',
      });
    }

    const imageUrl = product.images[index];
    const publicId = getAlignedPublicIds(product)[index];
    const images = Array.from(product.images);
    const publicIds = getAlignedPublicIds(product);
    images.splice(index, 1);
    publicIds.splice(index, 1);
    product.images = images;
    product.imagePublicIds = publicIds;
    const updatedProduct = await product.save();

    const cleanupPending = await deleteUnusedImages(
      publicId ? [publicId] : [],
      isImageReferenced,
      'deleted product image'
    );
    await removeLegacyUpload(imageUrl);

    return res.status(200).json({
      successful: true,
      data: updatedProduct,
      cleanupPending: cleanupPending > 0,
    });
  } catch (error) {
    return sendError(res, error);
  }
}

/**
 * @method DELETE
 * @description Delete a product
 * @access Admin
 */
async function deleteProduct(req, res) {
  try {
    const product = await Products.findById(req.params.id);
    if (!product) {
      return res.status(404).json({
        successful: false,
        msg: 'Product not found',
      });
    }

    const images = Array.from(product.images || []);
    const publicIds = getAlignedPublicIds(product);
    const deletedProduct = await Products.findByIdAndDelete(req.params.id);
    if (!deletedProduct) {
      return res.status(404).json({
        successful: false,
        msg: 'Product not found',
      });
    }

    const cleanupPending = await deleteUnusedImages(
      publicIds,
      isImageReferenced,
      'deleted product'
    );
    for (const imageUrl of images) {
      await removeLegacyUpload(imageUrl);
    }

    return res.status(200).json({
      successful: true,
      msg: 'Product deleted successfully',
      cleanupPending: cleanupPending > 0,
    });
  } catch (error) {
    return sendError(res, error);
  }
}

/**
 * @method GET
 * @description Match products with target (category, title, disc)
 * @access Public
 */
async function matchWithTarget(req, res) {
  try {
    const { target } = req.params;
    const pagination = parsePagination(req.query);
    const search = escapeSearchTerm(target);

    const activeCategories = await getActiveCategoryNames();
    const matched = await applyPagination(Products.find({
      isActive: { $ne: false },
      category: { $in: activeCategories },
      $or: [
        { category: { $regex: search, $options: 'i' } },
        { title: { $regex: search, $options: 'i' } },
        { desc: { $regex: search, $options: 'i' } },
      ]
    }), pagination, { createdAt: -1, _id: -1 });

    return res.status(200).json({
      successful: true,
      ...createPage(matched, pagination),
    });
  } catch (error) {
    return sendError(res, error);
  }
}

/**
 * @method GET
 * @description Get products by category
 * @access Public
 */
async function getProductsByCategory(req, res) {
  try {
    const category = decodeURI(req.params.category);
    const pagination = parsePagination(req.query);
    const activeCategories = await getActiveCategoryNames();
    const filter = {
      category: { $in: activeCategories },
      isActive: { $ne: false },
    };
    if (!activeCategories.includes(category)) {
      return res.status(404).json({
        successful: false,
        msg: 'Category not found',
      });
    }
    filter.category = category;
    if (req.query.search !== undefined) {
      const search = escapeSearchTerm(req.query.search);
      filter.$and = [{
        $or: [
          { title: { $regex: search, $options: 'i' } },
          { desc: { $regex: search, $options: 'i' } },
        ],
      }];
    }

    const products = await applyPagination(
      Products.find(filter),
      pagination,
      { createdAt: -1, _id: -1 }
    );

    return res.status(200).json({
      successful: true,
      ...createPage(products, pagination),
    });

  } catch (error) {
    return sendError(res, error);
  }
}

/**
 * @method GET
 * @description This method getts only the featured products
 * @access Public
 */
async function getFeatured(req, res) {
  try {
    const pagination = parsePagination(req.query);
    const products = await applyPagination(
      Products.find({
        isFeatured: true,
        isActive: { $ne: false },
        category: { $in: await getActiveCategoryNames() },
      }),
      pagination,
      { createdAt: -1, _id: -1 }
    );
    return res.status(200).json({
      successful: true,
      ...createPage(products, pagination),
    });
  } catch (error) {
    return sendError(res, error);
  }
}

module.exports = {
  getAllProducts,
  getProductById,
  addProduct,
  updateProduct,
  deleteProduct,
  deleteProductImage,
  matchWithTarget,
  getProductsByCategory,
  getFeatured,
};
