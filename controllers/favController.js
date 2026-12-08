const Fav = require('../models/Fav');
const Products = require('../models/Products');

/**
 * @method GET
 * @description This method gets all favorite items saved by user
 * @access Private
 */
async function getUserFavs(req, res) {
  try {
    if (!req.userId)
      return res.status(401).json({
        successful: false,
        msg: 'Unauthorized',
      });

    const favDocs = await Fav.find({ userId: req.userId }).populate('productId');

    // If no favorites, return empty array
    if (!favDocs || favDocs.length === 0)
      return res.status(200).json({
        successful: true,
        msg: 'No favorites found',
        data: [],
      });

    return res.status(200).json({
      successful: true,
      data: favDocs,
    });

  } catch (error) {
    return res.status(500).json({
      successful: false,
      msg: error.message,
    });
  }
}

/**
 * @method POST
 * @description This method adds a product to user's favorites
 * @access Private
 */
async function addToFav(req, res) {
  try {
    if (!req.userId)
      return res.status(401).json({
        successful: false,
        msg: 'Unauthorized',
      });

    const { productId } = req.body;

    if (!productId)
      return res.status(400).json({
        successful: false,
        msg: 'productId is required',
      });

    // Check if product exists
    const product = await Products.findById(productId);
    if (!product)
      return res.status(404).json({
        successful: false,
        msg: 'Product not found',
      });

    // Check if favorite already exists
    const existingFav = await Fav.findOne({ userId: req.userId, productId });
    if (existingFav)
      return res.status(400).json({
        successful: false,
        msg: 'Product already in favorites',
      });

    // Create new favorite
    const newFav = new Fav({ userId: req.userId, productId });
    await newFav.save();

    return res.status(201).json({
      successful: true,
      msg: 'Product added to favorites',
      data: newFav,
    });
  } catch (error) {
    return res.status(500).json({
      successful: false,
      msg: error.message,
    });
  }
}

/**
 * @method DELETE
 * @description This method removes a product from user's favorites
 * @access Private
 */
async function removeFromFav(req, res) {
  try {
    if (!req.userId)
      return res.status(401).json({
        successful: false,
        msg: 'Unauthorized',
      });

    const { productId } = req.params;

    if (!productId)
      return res.status(400).json({
        successful: false,
        msg: 'productId is required',
      });

    // Find and delete the favorite
    const deletedFav = await Fav.findOneAndDelete({ userId: req.userId, productId });

    if (!deletedFav)
      return res.status(404).json({
        successful: false,
        msg: 'Favorite not found',
      });

    return res.status(200).json({
      successful: true,
      msg: 'Product removed from favorites',
    });
  } catch (error) {
    return res.status(500).json({
      successful: false,
      msg: error.message,
    });
  }
}

module.exports = {
  getUserFavs,
  addToFav,
  removeFromFav,
};

