const Joi = require('joi');

function validateContactData(req, res, next) {
  try {
    const schema = Joi.object({
      name: Joi.string().trim().min(1).max(120).required(),
      email: Joi.string().trim().email().max(254).required(),
      subj: Joi.string().trim().min(1).max(200).required(),
      msg: Joi.string().trim().min(1).max(5000).required(),
      isLoggedIn: Joi.boolean().valid(false).required(),
    }).unknown(false);
    const { error, value } = schema.validate(req.body, { abortEarly: true });

    if (error) {
      return res.status(400).json({
        successful: false,
        msg: error.details[0].message,
      });
    }

    req.body = value;
  } catch (error) {
    return res.status(500).json({
      successful: false,
      msg: error.message,
    });
  }
  return next();
}

module.exports = validateContactData;
