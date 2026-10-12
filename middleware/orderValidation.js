const Joi = require('joi');

function orderValidation(req, res, next) {
  try {
    const idempotencyKey = req.get?.('Idempotency-Key');
    const { error: idempotencyError } = Joi.string()
      .guid({ version: 'uuidv4' })
      .required()
      .validate(idempotencyKey);
    if (idempotencyError) {
      return res.status(400).json({
        successful: false,
        msg: 'A valid Idempotency-Key header is required',
      });
    }

    const schema = Joi.object({
      products: Joi.array().items(Joi.object({
        product: Joi.string().hex().length(24).required(),
        quantity: Joi.number().integer().min(1).max(99).required(),
        color: Joi.string().max(80).optional().allow(null),
        size: Joi.string().max(80).optional().allow(null),
      }).unknown(false)).min(1).max(50).required(),
      name: Joi.string().trim().min(1).max(120).required(),
      phone: Joi.string().trim().min(1).max(40).required(),
      address: Joi.string().trim().min(1).max(1000).required(),
      governorate: Joi.string().trim().min(1).max(80).required(),
      notes: Joi.string().trim().max(1000).allow('').optional(),
    }).unknown(false);

    const { error } = schema.validate(req.body);

    if (error) {
      return res.status(400).json({
        successful: false,
        msg: error.details[0].message,
      });
    }
    req.idempotencyKey = idempotencyKey;

  } catch (error) {
    return res.status(500).json({
      successful: false,
      msg: 'Unable to validate order',
    });
  }
  next();
}

module.exports = orderValidation;
