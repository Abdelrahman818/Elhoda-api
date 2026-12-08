const Joi = require('joi');

function cartValidation(req, res, next) {
  try {
    const schema = Joi.object({
      productId: Joi.string().hex().length(24).required(),
      quantity: Joi.number().integer().min(1).max(99).required(),
      color: Joi.string().max(80).optional().allow(null),
      size: Joi.string().max(80).optional().allow(null),
    }).unknown(false);

    const { error } = schema.validate(req.body);

    if (error)
      return res.status(400).json({
        successful: false,
        msg: error.details[0].message,
      });

  } catch (error) {
    return res.status(500).json({
      successful: false,
      msg: error.message,
    });
  }
  next();
}

module.exports = cartValidation;
